// Grup planı uçtan uca (GRP-01 AC1–AC3, GRP-C; PRD §6.2–6.3; AZ-01, AZ-02, AZ-04, API-02, BUS-01, BUS-02).
// Gerçek PostgreSQL + Valkey, sentetik katalog; rotalama ve hava kapalı (dışarıya istek yok). İkinci üye davet
// akışı (GRP-02) gelene kadar sahip bağlantısıyla eklenir; rol ve durum kapıları gerçek uçlardan sınanır.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { Analytics } from '../src/platform/analytics.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { analyticsCount, asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Trip = Schemas['Trip'];
type Search = Schemas['RadarSearch'];
interface Page {
  items: Schemas['TripSummary'][];
  page: Schemas['PageInfo'];
}
interface ProblemBody {
  code: string;
  status: number;
  errors?: { pointer: string; code: string }[];
  limit?: string;
  currentVersion?: number;
  current?: Trip;
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';

interface Actor {
  userId: string;
  cookie: string;
  csrf: string;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
}

async function newActor(label: string, displayName: string | null = null): Promise<Actor> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
    [`trip.${label}.${run}@example.test`, displayName],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { userId: u.id, cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
}

async function call<T>(
  method: string,
  path: string,
  actor: Actor | null,
  body?: unknown,
  extra: Record<string, string> = {},
): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (actor) {
    headers.cookie = actor.cookie;
    if (method !== 'GET') headers[CSRF_HEADER] = actor.csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

const key = (): string => `k-${uuidv7()}`;
const create = (actor: Actor | null, body: unknown, idemKey = key()) =>
  call<Trip>('POST', '/v1/trips', actor, body, { 'idempotency-key': idemKey });
const get = (actor: Actor | null, id: string) => call<Trip>('GET', `/v1/trips/${id}`, actor);
const patch = (actor: Actor, id: string, body: unknown) => call<Trip>('PATCH', `/v1/trips/${id}`, actor, body);
const transition = (actor: Actor, id: string, body: unknown) => call<Trip>('POST', `/v1/trips/${id}/status`, actor, body);

/**
 * Sahip bağlantısıyla gerçek karar satırı (kapalı tarih ve plan oylaması, birer seçenek); plan `planning` olmalı.
 * Kilitleme ucu decisions.int.test.ts'te; burada durum geçişleri sınanır.
 */
async function ownerDecision(tripId: string): Promise<string> {
  const [m] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [tripId]);
  const member = m?.id ?? '';
  const poll = async (type: string) =>
    (
      await asOwner<{ id: string }>(
        `INSERT INTO trips.poll (id, trip_id, type, status, closed_at, closed_by, created_by_member_id)
         VALUES ($1, $2, $3, 'closed', now(), 'decision', $4) RETURNING id`,
        [uuidv7(), tripId, type, member],
      )
    )[0]?.id ?? '';
  const [d] = await asOwner<{ id: string }>(
    `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
     VALUES ($1, $2, 'date', '2027-05-15', '2027-05-16', $3) RETURNING id`,
    [await poll('date'), tripId, member],
  );
  const [p] = await asOwner<{ id: string }>(
    `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, place_id, plan_snapshot, snapshot_taken_at, added_by_member_id)
     VALUES ($1, $2, 'plan', $3, $4, now(), $5) RETURNING id`,
    [await poll('plan'), tripId, S.placeBungalow, JSON.stringify({ placeId: S.placeBungalow, placeName: 'Bungalov' }), member],
  );
  const [dec] = await asOwner<{ id: string }>(
    `INSERT INTO trips.trip_decision (trip_id, decision_no, date_option_id, plan_option_id, start_date, end_date, place_id,
                                      plan_snapshot, decided_by_member_id, differs_from_winner)
     SELECT $1, coalesce(max(decision_no), 0) + 1, $2, $3, '2027-05-15', '2027-05-16', $4, $5, $6, false
       FROM trips.trip_decision WHERE trip_id = $1 RETURNING id`,
    [tripId, d?.id, p?.id, S.placeBungalow, JSON.stringify({ placeId: S.placeBungalow, placeName: 'Bungalov' }), member],
  );
  return dec?.id ?? '';
}

async function created(actor: Actor, body: unknown): Promise<Trip> {
  const r = await create(actor, body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/Trip', r.body), []);
  return r.body;
}

const errorsOf = (b: unknown) => ((b as ProblemBody).errors ?? []).map((e) => `${e.pointer} ${e.code}`);

/** Davet akışı (GRP-02) gelene kadar ikinci üye sahip bağlantısıyla eklenir. */
async function addMember(tripId: string, actor: Actor, role: 'co_organizer' | 'member'): Promise<string> {
  const id = uuidv7();
  await asOwner(
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES ($1, $2, $3, 'Üye', $4)`,
    [id, tripId, actor.userId, role],
  );
  await asOwner('UPDATE trips.trip SET active_member_count = active_member_count + 1 WHERE id = $1', [tripId]);
  return id;
}

const overnight = () => ({
  timeWindow: { preset: 'next_weekend' },
  origin: { lat: 40.99, lon: 29.03 },
  maxDriveMinutes: 120,
  party: { adults: 2, pets: { count: 1, size: 'small' } },
  stay: { type: 'overnight', nights: 1 },
  regionIds: [S.regionSapancaKartepe],
  vibe: { tags: [{ tag: 'lakeside', required: false }] },
});

async function search(actor: Actor | null): Promise<Search> {
  const r = await call<Search>('POST', '/v1/radar/searches', actor, overnight());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.plans.length > 0, 'sentetik katalogda plan yok');
  return r.body;
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await asOwner("UPDATE platform.feature_flag SET enabled = true WHERE key = 'radar.anonymous.enabled'");
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv({
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      'radar-anon': [{ limit: 200, windowSeconds: 60 }],
      radar: [{ limit: 200, windowSeconds: 60 }],
      read: [{ limit: 500, windowSeconds: 60 }],
      write: [{ limit: 500, windowSeconds: 60 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
  // Bu çalıştırmanın planları silinir (üyelik, oylama, seçenek ve geçiş kaydı CASCADE ile).
  await asOwner(
    `DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`,
    [`trip.%.${run}@example.test`],
  );
});

test('boş plan: isteyen organizatör ve "geliyorum"; taslak, sürüm 1, kişisel yanıt (GRP-01)', async () => {
  const ece = await newActor('blank', 'Ece');
  const idemKey = key();
  const body = { title: '  İğneada kampı – Mayıs  ', description: 'Longoz yürüyüşü.\r\nKamp.' };
  const r = await create(ece, body, idemKey);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/Trip', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.equal(r.headers.get('location'), `/v1/trips/${r.body.id}`);
  const trip = r.body;
  assert.equal(trip.title, 'İğneada kampı – Mayıs');
  assert.equal(trip.description, 'Longoz yürüyüşü.\nKamp.');
  assert.equal(trip.status, 'draft');
  assert.equal(trip.version, 1);
  assert.deepEqual(trip.settings, { membersCanAddOptions: false, anonymousVotes: false, aiEnabled: true });
  assert.deepEqual(trip.me.role, 'organizer');
  assert.deepEqual(trip.me.rsvp, 'going');
  assert.deepEqual(trip.rsvpCounts, { going: 1, maybe: 0, notGoing: 0, pending: 0 });
  assert.equal(trip.dateRange, null);
  assert.equal(trip.regionName, null);
  assert.equal(trip.currentDecisionId, null);
  const [member] = await asOwner<{ display_name: string; role: string }>(
    'SELECT display_name, role FROM trips.trip_member WHERE trip_id = $1',
    [trip.id],
  );
  assert.deepEqual(member, { display_name: 'Ece', role: 'organizer' });
  const polls = await asOwner('SELECT 1 FROM trips.poll WHERE trip_id = $1', [trip.id]);
  assert.equal(polls.length, 0, 'boş planda oylama açılmaz');

  // Aynı anahtar + aynı gövde: aynı yanıt, ikinci plan yok. Aynı anahtar + farklı gövde: 422.
  const replay = await create(ece, body, idemKey);
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.equal(replay.body.id, trip.id);
  const reused = await create(ece, { ...body, title: 'Başka plan' }, idemKey);
  assert.equal(reused.status, 422);
  assert.equal((reused.body as unknown as ProblemBody).code, 'idempotency-key-reused');
  const [n] = await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM trips.trip WHERE created_by_user_id = $1', [ece.userId]);
  assert.equal(n?.n, '1');

  // Görünen adı olmayan hesap: varsayılan organizatör adı.
  const anon = await newActor('noname');
  const t2 = await created(anon, { title: 'Hafta sonu' });
  const [m2] = await asOwner<{ display_name: string }>('SELECT display_name FROM trips.trip_member WHERE trip_id = $1', [t2.id]);
  assert.equal(m2?.display_name, 'Organizatör');
});

test('girdi: düz metin kuralları, kapalı şema, anahtar ve kimlik zorunlu (GRP-01 AC2, WEB-01, INP-01)', async () => {
  const u = await newActor('input');
  const cases: [unknown, string][] = [
    [{ title: '  ab  ' }, '/title min_length'],
    [{ title: 'Kamp\u202Eatik' }, '/title format'],
    [{ title: 'Kamp\nyeri' }, '/title format'],
    [{ title: 'Kamp', description: 'a\u0007b' }, '/description format'],
    [{ title: 'Kamp', status: 'decided' }, '/status unknown_field'],
    [{ title: 'Kamp', settings: { anonymousVotes: true, extra: 1 } }, '/settings/extra unknown_field'],
  ];
  for (const [body, expected] of cases) {
    const r = await create(u, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.ok(errorsOf(r.body).includes(expected), `${JSON.stringify(body)} → ${JSON.stringify(errorsOf(r.body))}`);
  }
  // HTML çalıştırılmaz; olduğu gibi saklanır ve düz metin olarak döner.
  const html = await created(u, { title: '<b>Kamp</b>', settings: { membersCanAddOptions: true } });
  assert.equal(html.title, '<b>Kamp</b>');
  assert.deepEqual(html.settings, { membersCanAddOptions: true, anonymousVotes: false, aiEnabled: true });
  // Plan için AI anahtarı (BE-A G-02) oluştururken kapatılabilir; kapanış denetime değil oluşturma kaydına düşer.
  const quiet = await created(u, { title: 'AI kapalı kamp', settings: { aiEnabled: false } });
  assert.deepEqual(quiet.settings, { membersCanAddOptions: false, anonymousVotes: false, aiEnabled: false });
  const [stored] = await asOwner<{ ai_enabled: boolean }>('SELECT ai_enabled FROM trips.trip WHERE id = $1', [quiet.id]);
  assert.equal(stored?.ai_enabled, false);

  const noKey = await call<ProblemBody>('POST', '/v1/trips', u, { title: 'Kamp yeri' });
  assert.equal(noKey.status, 400);
  assert.equal(noKey.body.code, 'idempotency-key-missing');
  const anonymous = await create(null, { title: 'Kamp yeri' });
  assert.equal(anonymous.status, 401);
});

test('Radar planından: ilk tarih ve plan seçeneği, organizatör kısıtları (GRP-01 AC1; 31 Y-06)', async () => {
  const ece = await newActor('fromplan', 'Ece');
  const s = await search(ece);
  const plan = s.plans[0] as Schemas['PlanSuggestion'];
  const trip = await created(ece, { title: 'Sapanca – Mayıs', fromPlan: { searchId: s.id, planId: plan.id } });

  const [region] = await asOwner<{ name: string }>('SELECT name FROM catalog.region WHERE id = $1', [plan.region.id]);
  assert.equal(trip.regionName, region?.name);
  const [win] = await asOwner<{ start: string; end: string }>(
    `SELECT (lower(time_window) AT TIME ZONE 'Europe/Istanbul')::date::text AS start,
            ((upper(time_window) - interval '1 microsecond') AT TIME ZONE 'Europe/Istanbul')::date::text AS end
       FROM radar.radar_search WHERE id = $1`,
    [s.id],
  );
  assert.deepEqual(trip.dateRange, { start: win?.start, end: win?.end });

  const polls = await asOwner<{ type: string; status: string; anonymous: boolean }>(
    'SELECT type, status, anonymous FROM trips.poll WHERE trip_id = $1 ORDER BY type',
    [trip.id],
  );
  assert.deepEqual(polls, [
    { type: 'date', status: 'open', anonymous: false },
    { type: 'plan', status: 'open', anonymous: false },
  ]);
  const options = await asOwner<{
    poll_type: string;
    start_date: string | null;
    end_date: string | null;
    place_id: string | null;
    plan_snapshot: Schemas['PlanSnapshot'] | null;
    source_plan_suggestion_id: string | null;
  }>(
    `SELECT poll_type, start_date::text, end_date::text, place_id, plan_snapshot, source_plan_suggestion_id
       FROM trips.poll_option WHERE trip_id = $1 ORDER BY poll_type`,
    [trip.id],
  );
  assert.equal(options.length, 2);
  const [dateOption, planOption] = options;
  assert.deepEqual([dateOption?.start_date, dateOption?.end_date], [win?.start, win?.end]);
  const anchor = plan.accommodation?.place ?? plan.activities[0]?.place;
  assert.equal(planOption?.place_id, anchor?.id);
  assert.equal(planOption?.source_plan_suggestion_id, plan.id);
  assert.deepEqual(validate('#/components/schemas/PlanSnapshot', planOption?.plan_snapshot), []);
  assert.equal(planOption?.plan_snapshot?.placeName, anchor?.name);
  assert.equal(planOption?.plan_snapshot?.licenseNumber, anchor?.license?.licenseNumber ?? null);
  assert.deepEqual(planOption?.plan_snapshot?.perPerson, plan.cost.perPerson);

  const [c] = await asOwner<{
    origin_cell_id: string | null;
    district_id: string | null;
    district_name: string | null;
    max_drive_minutes: number;
    required_tags: string[];
    preferred_tags: string[];
  }>(
    `SELECT origin_cell_id::text, district_id, district_name, max_drive_minutes, required_tags, preferred_tags
       FROM trips.member_constraint WHERE trip_id = $1`,
    [trip.id],
  );
  const [stored] = await asOwner<{ origin_cell_id: string; origin_district_id: string }>(
    'SELECT origin_cell_id::text, origin_district_id FROM radar.radar_search WHERE id = $1',
    [s.id],
  );
  assert.equal(c?.origin_cell_id, stored?.origin_cell_id);
  assert.equal(c?.district_id, stored?.origin_district_id);
  assert.ok(c?.district_name, 'ilçe adı kopyalanır');
  assert.equal(c?.max_drive_minutes, 120);
  assert.deepEqual(c?.required_tags, []);
  assert.deepEqual(c?.preferred_tags, ['lakeside']);
  const [m] = await asOwner<{ pets_count: number; pets_size: string }>(
    'SELECT pets_count, pets_size FROM trips.trip_member WHERE trip_id = $1',
    [trip.id],
  );
  assert.deepEqual(m, { pets_count: 1, pets_size: 'small' });
});

test('Radar kaynağı kapsamlanır: başkasının araması ve olmayan plan aynı 422; anonim aramanın konumu kopyalanmaz (AZ-04)', async () => {
  const owner = await newActor('src-owner');
  const other = await newActor('src-other');
  const s = await search(owner);
  const planId = (s.plans[0] as Schemas['PlanSuggestion']).id;
  for (const fromPlan of [
    { searchId: s.id, planId },
    { searchId: s.id, planId: uuidv7() },
    { searchId: uuidv7(), planId },
  ]) {
    const r = await create(other, { title: 'Kopya plan', fromPlan });
    assert.equal(r.status, 422, JSON.stringify(fromPlan));
    assert.deepEqual(errorsOf(r.body), ['/fromPlan reference_not_found']);
  }
  const [n] = await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM trips.trip WHERE created_by_user_id = $1', [other.userId]);
  assert.equal(n?.n, '0', 'başarısız istek yarım plan bırakmaz');

  const anon = await search(null);
  const trip = await created(other, {
    title: 'Anonim aramadan',
    fromPlan: { searchId: anon.id, planId: (anon.plans[0] as Schemas['PlanSuggestion']).id },
  });
  const [c] = await asOwner<{ origin_cell_id: string | null; district_id: string | null; max_drive_minutes: number }>(
    'SELECT origin_cell_id::text, district_id, max_drive_minutes FROM trips.member_constraint WHERE trip_id = $1',
    [trip.id],
  );
  assert.deepEqual(c, { origin_cell_id: null, district_id: null, max_drive_minutes: 120 });
});

test('aktif plan sınırı 20; eşzamanlı oluşturmada da aşılmaz; iptal yer açar (GRP-01 AC3, BUS-02)', async () => {
  const u = await newActor('limit');
  const ids: string[] = [];
  for (let i = 0; i < 19; i += 1) ids.push((await created(u, { title: `Plan ${i + 1}` })).id);
  const race = await Promise.all([create(u, { title: 'Yarış A' }), create(u, { title: 'Yarış B' })]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  const loser = race.find((r) => r.status === 409)?.body as unknown as ProblemBody;
  assert.equal(loser.code, 'resource-limit-reached');
  assert.equal(loser.limit, 'active_trips');
  const over = await create(u, { title: 'Yirmi birinci' });
  assert.equal(over.status, 409);

  const first = ids[0] as string;
  const cancelled = await transition(u, first, { to: 'cancelled', version: 1 });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal((await create(u, { title: 'Yer açıldı' })).status, 201);
});

test('okuma: yalnız üyeler; üye olmayan, olmayan ve biçimsiz kimlik aynı 404 (AZ-01, AZ-04)', async () => {
  const a = await newActor('read-a');
  const b = await newActor('read-b');
  const trip = await created(a, { title: 'Gizli plan' });
  const own = await get(a, trip.id);
  assert.equal(own.status, 200);
  assert.deepEqual(validate('#/components/schemas/Trip', own.body), []);
  assert.equal(own.headers.get('cache-control'), 'private, no-store');
  const notFound = await get(b, trip.id);
  const missing = await get(b, uuidv7());
  const malformed = await get(b, 'abc');
  for (const r of [notFound, missing, malformed]) assert.equal(r.status, 404);
  const strip = (x: object) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'requestId' && k !== 'instance'));
  assert.deepEqual(strip(notFound.body), strip(missing.body));
  assert.equal((await get(null, trip.id)).status, 401);
  assert.equal((await call('GET', `/v1/trips/${trip.id}?x=1`, a)).status, 422);

  // Ayrılan üye artık göremez.
  const memberId = await addMember(trip.id, b, 'member');
  const asMember = await get(b, trip.id);
  assert.equal(asMember.status, 200);
  assert.deepEqual(asMember.body.me, { memberId, role: 'member', rsvp: 'pending', rsvpConfirmationRequested: false });
  assert.deepEqual(asMember.body.rsvpCounts, { going: 1, maybe: 0, notGoing: 0, pending: 1 });
  await asOwner("UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = $1", [memberId]);
  assert.equal((await get(b, trip.id)).status, 404);
});

test('liste: yalnız kendi planları, durum filtresi, imleçli sayfa; başkasının imleci geçmez (AZ-02)', async () => {
  const a = await newActor('list-a');
  const b = await newActor('list-b');
  const t1 = await created(a, { title: 'Liste bir' });
  const t2 = await created(a, { title: 'Liste iki' });
  const t3 = await created(a, { title: 'Liste üç' });
  await created(b, { title: 'B planı' });
  const shared = await created(b, { title: 'B paylaşılan' });
  await addMember(shared.id, a, 'member');
  assert.equal((await transition(a, t2.id, { to: 'planning', version: 1 })).status, 200);

  const all = await call<Page>('GET', '/v1/trips', a);
  assert.equal(all.status, 200);
  assert.equal(all.headers.get('cache-control'), 'private, no-store');
  for (const item of all.body.items) assert.deepEqual(validate('#/components/schemas/TripSummary', item), []);
  const ids = all.body.items.map((i) => i.id);
  assert.deepEqual(new Set(ids), new Set([t1.id, t2.id, t3.id, shared.id]));
  assert.equal(ids[0], t2.id, 'son güncellenen önce');
  assert.equal(all.body.items.find((i) => i.id === shared.id)?.role, 'member');

  const planning = await call<Page>('GET', '/v1/trips?status=planning,decided', a);
  assert.deepEqual(planning.body.items.map((i) => i.id), [t2.id]);

  const first = await call<Page>('GET', '/v1/trips?limit=2', a);
  assert.equal(first.body.items.length, 2);
  assert.ok(first.body.page.nextCursor);
  const cursor = encodeURIComponent(first.body.page.nextCursor ?? '');
  const second = await call<Page>('GET', `/v1/trips?limit=2&cursor=${cursor}`, a);
  assert.deepEqual([...first.body.items, ...second.body.items].map((i) => i.id), ids);
  assert.equal(second.body.page.nextCursor, null);

  const foreign = await call<ProblemBody>('GET', `/v1/trips?limit=2&cursor=${cursor}`, b);
  assert.equal(foreign.status, 422);
  assert.deepEqual(errorsOf(foreign.body), ['#/query/cursor invariant']);
  const otherFilter = await call<ProblemBody>('GET', `/v1/trips?limit=2&status=draft&cursor=${cursor}`, a);
  assert.equal(otherFilter.status, 422);
  const badStatus = await call<ProblemBody>('GET', '/v1/trips?status=open', a);
  assert.deepEqual(errorsOf(badStatus.body), ['#/query/status pattern']);
  assert.equal((await call('GET', '/v1/trips?sort=title', a)).status, 422);
  assert.equal((await call('GET', '/v1/trips', null)).status, 401);
});

test('düzenleme: rol, durum ve sürüm kapıları; alan kuralları; değişiklik yoksa sürüm artmaz (AZ-01, BUS-02)', async () => {
  const org = await newActor('edit-org');
  const co = await newActor('edit-co');
  const mem = await newActor('edit-mem');
  const stranger = await newActor('edit-x');
  const trip = await created(org, { title: 'Düzenlenecek' });
  const coId = await addMember(trip.id, co, 'co_organizer');
  await addMember(trip.id, mem, 'member');

  const renamed = await patch(org, trip.id, { title: 'Yeni ad', version: 1 });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.deepEqual(validate('#/components/schemas/Trip', renamed.body), []);
  assert.equal(renamed.body.version, 2);

  // Eski sürüm: 409, güncel sürüm ve güncel hâl gövdede.
  const stale = await patch(co, trip.id, { title: 'Eski sürümle', version: 1 });
  assert.equal(stale.status, 409);
  const conflict = stale.body as unknown as ProblemBody;
  assert.equal(conflict.code, 'version-conflict');
  assert.equal(conflict.currentVersion, 2);
  assert.equal(conflict.current?.title, 'Yeni ad');
  assert.equal(conflict.current?.me.role, 'co_organizer');

  const byCo = await patch(co, trip.id, { description: 'Ortak organizatör yazdı', bookingOwnerMemberId: coId, version: 2 });
  assert.equal(byCo.status, 200, JSON.stringify(byCo.body));
  assert.equal(byCo.body.bookingOwnerMemberId, coId);
  assert.equal(byCo.body.version, 3);

  const same = await patch(org, trip.id, { title: 'Yeni ad', description: 'Ortak organizatör yazdı', version: 3 });
  assert.equal(same.body.version, 3, 'değişiklik yok, sürüm aynı');

  const byMember = await patch(mem, trip.id, { title: 'Üye yazdı', version: 3 });
  assert.equal(byMember.status, 403);
  assert.equal((byMember.body as unknown as ProblemBody).code, 'forbidden');
  assert.equal((await patch(stranger, trip.id, { title: 'Yabancı', version: 3 })).status, 404);

  const bad = await patch(org, trip.id, {
    title: 'a\u202Eb c',
    bookingOwnerMemberId: uuidv7(),
    version: 3,
  });
  assert.equal(bad.status, 422);
  assert.deepEqual(errorsOf(bad.body).sort(), ['/bookingOwnerMemberId reference_not_found', '/title format']);
  const statusField = await patch(org, trip.id, { status: 'decided', version: 3 });
  assert.equal(statusField.status, 422, 'durum PATCH ile değişmez (BUS-01)');
  assert.deepEqual(errorsOf(statusField.body), ['/status unknown_field']);
  const cleared = await patch(org, trip.id, { description: null, bookingOwnerMemberId: null, version: 3 });
  assert.equal(cleared.body.description, null);
  assert.equal(cleared.body.bookingOwnerMemberId, null);

  // İptal edilmiş plan düzenlenemez: 409 invalid-state.
  const cancel = await transition(org, trip.id, { to: 'cancelled', reason: 'Vazgeçtik.', version: 4 });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  const afterCancel = await patch(org, trip.id, { title: 'İptalden sonra', version: 5 });
  assert.equal(afterCancel.status, 409);
  assert.equal((afterCancel.body as unknown as ProblemBody).code, 'invalid-state');
  // Rol kapısı durumdan önce: üye iptal edilmiş planda da 403 alır.
  assert.equal((await patch(mem, trip.id, { title: 'Üye', version: 5 })).status, 403);
});

test('anonim oylama açılınca açık oylamalar da anonim olur; bir daha kapanmaz (GRP-06 AC5)', async () => {
  const u = await newActor('anon-votes');
  const s = await search(u);
  const trip = await created(u, { title: 'Anonim oy', fromPlan: { searchId: s.id, planId: (s.plans[0] as Schemas['PlanSuggestion']).id } });
  const on = await patch(u, trip.id, { settings: { anonymousVotes: true }, version: 1 });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(on.body.settings.anonymousVotes, true);
  const polls = await asOwner<{ anonymous: boolean; version: number }>(
    'SELECT anonymous, version FROM trips.poll WHERE trip_id = $1',
    [trip.id],
  );
  assert.deepEqual(polls, [
    { anonymous: true, version: 2 },
    { anonymous: true, version: 2 },
  ]);
  const off = await patch(u, trip.id, { settings: { anonymousVotes: false }, version: 2 });
  assert.equal(off.status, 422);
  assert.deepEqual(errorsOf(off.body), ['/settings/anonymousVotes invariant']);
});

test('durum geçişi: kural tablosu, gerekçe, kayıt, eşzamanlı istekte tek kazanan (PRD §6.3, BUS-01, BUS-02)', async () => {
  const org = await newActor('st-org');
  const co = await newActor('st-co');
  const mem = await newActor('st-mem');
  const trip = await created(org, { title: 'Durumlar' });
  await addMember(trip.id, co, 'co_organizer');
  await addMember(trip.id, mem, 'member');

  // draft → planning yalnız organizatör.
  assert.equal((await transition(co, trip.id, { to: 'planning', version: 1 })).status, 403);
  assert.equal((await transition(mem, trip.id, { to: 'planning', version: 1 })).status, 403);
  const archive = await transition(org, trip.id, { to: 'archived', version: 1 });
  assert.equal(archive.status, 409);
  assert.equal((archive.body as unknown as ProblemBody).code, 'invalid-state');
  const toPlanning = await transition(org, trip.id, { to: 'planning', version: 1 });
  assert.equal(toPlanning.status, 200, JSON.stringify(toPlanning.body));
  assert.deepEqual(validate('#/components/schemas/Trip', toPlanning.body), []);
  assert.equal(toPlanning.body.status, 'planning');
  assert.equal(toPlanning.body.version, 2);
  assert.equal((await transition(org, trip.id, { to: 'planning', version: 2 })).status, 409, 'aynı duruma geçiş yok');
  const stale = await transition(org, trip.id, { to: 'cancelled', version: 1 });
  assert.equal((stale.body as unknown as ProblemBody).code, 'version-conflict');

  // `decided` sahip bağlantısıyla gerçek karar satırından kurulur (kilitleme ucu decisions.int.test.ts'te).
  await asOwner("UPDATE trips.trip SET status = 'decided', current_decision_id = $2, version = version + 1 WHERE id = $1", [
    trip.id,
    await ownerDecision(trip.id),
  ]);
  const noReason = await transition(co, trip.id, { to: 'planning', version: 3 });
  assert.equal(noReason.status, 422);
  assert.deepEqual(errorsOf(noReason.body), ['/reason required']);
  const reopened = await transition(co, trip.id, { to: 'planning', reason: '  Tesis o hafta sonu dolu çıktı.  ', version: 3 });
  assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
  assert.equal(reopened.body.status, 'planning');
  assert.equal(reopened.body.currentDecisionId, null, 'güncel karar boşalır, karar satırı kalır');
  const [kept] = await asOwner<{ superseded: boolean; supersede_reason: string }>(
    'SELECT superseded_at IS NOT NULL AS superseded, supersede_reason FROM trips.trip_decision WHERE trip_id = $1',
    [trip.id],
  );
  assert.deepEqual(kept, { superseded: true, supersede_reason: 'Tesis o hafta sonu dolu çıktı.' });
  const log = await asOwner<{ from_status: string; to_status: string; actor_kind: string; reason: string | null }>(
    'SELECT from_status, to_status, actor_kind, reason FROM trips.trip_status_transition WHERE trip_id = $1 ORDER BY created_at',
    [trip.id],
  );
  assert.deepEqual(log, [
    { from_status: 'draft', to_status: 'planning', actor_kind: 'member', reason: null },
    { from_status: 'decided', to_status: 'planning', actor_kind: 'member', reason: 'Tesis o hafta sonu dolu çıktı.' },
  ]);

  // İptal yalnız organizatör; eşzamanlı iki iptalden biri kazanır.
  assert.equal((await transition(co, trip.id, { to: 'cancelled', version: 4 })).status, 403);
  const race = await Promise.all([
    transition(org, trip.id, { to: 'cancelled', reason: 'Hava bozuk.', version: 4 }),
    transition(org, trip.id, { to: 'cancelled', reason: 'Hava bozuk.', version: 4 }),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const [row] = await asOwner<{ status: string; cancel_reason: string; cancelled_at: Date | null }>(
    'SELECT status, cancel_reason, cancelled_at FROM trips.trip WHERE id = $1',
    [trip.id],
  );
  assert.equal(row?.status, 'cancelled');
  assert.equal(row?.cancel_reason, 'Hava bozuk.');
  assert.ok(row?.cancelled_at);
  const cancelledLog = await asOwner('SELECT 1 FROM trips.trip_status_transition WHERE trip_id = $1 AND to_status = $2', [
    trip.id,
    'cancelled',
  ]);
  assert.equal(cancelledLog.length, 1, 'kaybeden istek kayıt bırakmaz');
  // İptal edilmiş planda durum ucu kapalı (409; rol kapısını geçen organizatör için).
  assert.equal((await transition(org, trip.id, { to: 'planning', version: 5 })).status, 409);

  // completed → archived yalnız organizatör.
  const done = await created(org, { title: 'Tamamlanan' });
  await addMember(done.id, co, 'co_organizer');
  await asOwner("UPDATE trips.trip SET status = 'planning' WHERE id = $1", [done.id]);
  await asOwner("UPDATE trips.trip SET status = 'decided', current_decision_id = $2 WHERE id = $1", [done.id, await ownerDecision(done.id)]);
  await asOwner("UPDATE trips.trip SET status = 'completed' WHERE id = $1", [done.id]);
  const [{ version } = { version: 0 }] = await asOwner<{ version: number }>('SELECT version FROM trips.trip WHERE id = $1', [done.id]);
  const archived0 = await analyticsCount('trip_archived');
  assert.equal((await transition(co, done.id, { to: 'archived', version })).status, 403);
  const archived = await transition(org, done.id, { to: 'archived', version });
  assert.equal(archived.status, 200, JSON.stringify(archived.body));
  assert.equal(archived.body.status, 'archived');
  // Analitik (PLT-01): yalnız başarılı arşivleme sayılır (403 sayılmaz).
  await app.get(Analytics).idle();
  assert.equal(await analyticsCount('trip_archived'), archived0 + 1);
  // Arşivde okuma açık, düzenleme kapalı.
  assert.equal((await get(co, done.id)).status, 200);
  assert.equal((await patch(org, done.id, { title: 'Arşivde', version: version + 1 })).status, 409);
});
