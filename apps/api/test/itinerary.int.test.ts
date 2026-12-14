// Ortak program uçtan uca (GRP-10 AC1–AC3; PRD §6.2; 43-openapi listItineraryItems, createItineraryItem,
// updateItineraryItem, deleteItineraryItem; AZ-01, AZ-04, BUS-02, INP-01, RES-01, WEB-01). Gerçek PostgreSQL + Valkey
// ve sentetik katalog; dışarıya istek yok.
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
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Poll = Schemas['Poll'];
type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type Item = Schemas['ItineraryItem'];
interface ProblemBody {
  code: string;
  currentVersion?: number;
  current?: Item;
  limit?: string;
  errors?: { pointer: string; code: string }[];
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';
let notice = '';

interface Client {
  jar: Map<string, string>;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
}

async function newUser(label: string, displayName: string): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
    [`itinerary.${label}.${run}@example.test`, displayName],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, csrf]]) };
}

function absorb(client: Client, setCookies: string[]): void {
  for (const line of setCookies) {
    const [pair] = line.split(';');
    const eq = (pair ?? '').indexOf('=');
    const name = (pair ?? '').slice(0, eq);
    const value = (pair ?? '').slice(eq + 1);
    if (/Max-Age=0(;|$)/.test(line) || value === '') client.jar.delete(name);
    else client.jar.set(name, value);
  }
}

async function call<T>(method: string, path: string, client: Client | null, body?: unknown, extra: Record<string, string> = {}): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (client && client.jar.size > 0) {
    headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const csrf = client.jar.get(CSRF_COOKIE);
    if (method !== 'GET' && csrf !== undefined) headers[CSRF_HEADER] = csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (client) absorb(client, res.headers.getSetCookie());
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

const key = (): string => `k-${uuidv7()}`;
const errorsOf = (b: unknown) => ((b as ProblemBody).errors ?? []).map((e) => `${e.pointer} ${e.code}`);
const codeOf = (b: unknown) => (b as ProblemBody).code;

/** Yerel (Europe/Istanbul) takvimde bugünden `days` gün sonrası. */
function localDay(days: number): string {
  return new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

interface Party {
  trip: Trip;
  org: Client;
  deniz: Client;
  guest: Client;
  outsider: Client;
  denizId: string;
  guestId: string;
}

/** Plan (`planning`), organizatör, kayıtlı üye, misafir ve plana üye olmayan bir kullanıcı. */
async function party(tag: string): Promise<Party> {
  const org = await newUser(`${tag}-org`, 'Ece');
  const deniz = await newUser(`${tag}-deniz`, 'Deniz');
  const outsider = await newUser(`${tag}-out`, 'Can');
  const t = await call<Trip>('POST', '/v1/trips', org, { title: 'İğneada kampı' }, { 'idempotency-key': key() });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  const inv = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${t.body.id}/invites`, org, { maxUses: 10 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const guest: Client = { jar: new Map() };
  const g = await call<Join>('POST', `/v1/invites/${inv.body.token}/join`, guest, { displayName: 'Mert', privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  const d = await call<Join>('POST', `/v1/invites/${inv.body.token}/join`, deniz, { privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  return { trip: t.body, org, deniz, guest, outsider, denizId: d.body.memberId, guestId: g.body.memberId };
}

const getTrip = async (client: Client, tripId: string): Promise<Trip> => {
  const r = await call<Trip>('GET', `/v1/trips/${tripId}`, client);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const create = (client: Client, tripId: string, body: unknown) => call<Poll & ProblemBody>('POST', `/v1/trips/${tripId}/polls`, client, body);

const createPoll = create;
const items = (client: Client | null, tripId: string) => call<{ items: Item[] } & ProblemBody>('GET', `/v1/trips/${tripId}/itinerary-items`, client);
const add = (client: Client, tripId: string, body: unknown, extra: Record<string, string> = {}) =>
  call<{ items: Item[] } & ProblemBody>('POST', `/v1/trips/${tripId}/itinerary-items`, client, body, extra);
const edit = (client: Client, tripId: string, itemId: string, body: unknown) =>
  call<Item & ProblemBody>('PATCH', `/v1/trips/${tripId}/itinerary-items/${itemId}`, client, body);
const drop = (client: Client, tripId: string, itemId: string, version: number) =>
  call<ProblemBody>('DELETE', `/v1/trips/${tripId}/itinerary-items/${itemId}?version=${version}`, client);

function added(r: Res<{ items: Item[] } & ProblemBody>): Item[] {
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  for (const i of r.body.items) assert.deepEqual(validate('#/components/schemas/ItineraryItem', i), []);
  return r.body.items;
}

async function listed(client: Client, tripId: string): Promise<Item[]> {
  const r = await items(client, tripId);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  for (const i of r.body.items) assert.deepEqual(validate('#/components/schemas/ItineraryItem', i), []);
  return r.body.items;
}

async function organizerId(tripId: string): Promise<string> {
  const [m] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [tripId]);
  return m?.id ?? '';
}

async function lockFirst(client: Client, tripId: string, planOptionId?: string): Promise<Schemas['DecisionResult']> {
  const polls = (await call<{ items: Poll[] }>('GET', `/v1/trips/${tripId}/polls`, client)).body.items;
  const dateOptionId = polls.find((x) => x.type === 'date')?.options[0]?.id;
  const plan = planOptionId ?? polls.find((x) => x.type === 'plan')?.options[0]?.id;
  const version = (await getTrip(client, tripId)).version;
  const r = await call<Schemas['DecisionResult']>('POST', `/v1/trips/${tripId}/decision`, client, { dateOptionId, planOptionId: plan, tripVersion: version });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

test('tek öğe (AC1, AC3): misafir dahil her üye ekler ve düzenler; doğrulama; sıralama; sürüm çakışması; silme kuralı', async () => {
  const p = await party('items');
  const day = localDay(10);
  const next = localDay(11);

  // Kapılar: plana üye olmayan 404, kimliksiz 401.
  assert.equal((await items(p.outsider, p.trip.id)).status, 404);
  assert.equal((await items(null, p.trip.id)).status, 401);
  assert.equal((await add(p.outsider, p.trip.id, { day, title: 'Yürüyüş' })).status, 404);

  // Misafir ekler (anahtarsız): başlık kırpılır, not düz metin ve satır sonu normalleşir, sorumlu Deniz.
  const [walk] = added(
    await add(p.guest, p.trip.id, { day, startTime: '09:00', title: '  Longoz yürüyüşü ', note: 'Su\r\nsinek kovucu', responsibleMemberId: p.denizId }),
  );
  assert.ok(walk);
  assert.deepEqual(
    [walk.title, walk.note, walk.startTime, walk.responsibleMemberId, walk.createdByMemberId, walk.source, walk.version],
    ['Longoz yürüyüşü', 'Su\nsinek kovucu', '09:00', p.denizId, p.guestId, 'manual', 1],
  );

  // Deniz saatsiz bir öğe ve ertesi gün deneyim ekler; aynı anahtar aynı yanıtı döner, ikinci öğe oluşmaz.
  const [breakfast] = added(await add(p.deniz, p.trip.id, { day, title: 'Kahvaltı' }));
  const k = key();
  const body = { day: next, startTime: '08:30', title: 'ATV turu', placeId: S.placeAtv, experienceId: S.experienceAtv };
  const [atv] = added(await add(p.deniz, p.trip.id, body, { 'idempotency-key': k }));
  const again = await add(p.deniz, p.trip.id, body, { 'idempotency-key': k });
  assert.deepEqual([again.status, again.headers.get('idempotent-replayed'), again.body.items[0]?.id], [201, 'true', atv?.id]);

  // Doğrulama: biçim, uzunluk, satır sonu, yayında olmayan tesis, tesisle uyumsuz deneyim, üye olmayan sorumlu.
  const cases: [unknown, string][] = [
    [{ day: '2027-02-30', title: 'x' }, '/day format'],
    [{ day, title: '   ' }, '/title min_length'],
    [{ day, title: 'bir\niki' }, '/title format'],
    [{ day, title: 'x', note: 'a'.repeat(501) }, '/note max_length'],
    [{ day, title: 'x', placeId: S.placeDraft }, '/placeId reference_not_found'],
    [{ day, title: 'x', placeId: S.placeBungalow, experienceId: S.experienceAtv }, '/experienceId invariant'],
    [{ day, title: 'x', experienceId: uuidv7() }, '/experienceId reference_not_found'],
    [{ day, title: 'x', responsibleMemberId: uuidv7() }, '/responsibleMemberId reference_not_found'],
  ];
  for (const [input, expected] of cases) {
    const r = await add(p.org, p.trip.id, input);
    assert.equal(r.status, 422, `${JSON.stringify(input)} → ${JSON.stringify(r.body)}`);
    assert.ok(errorsOf(r.body).includes(expected), `${expected} ← ${JSON.stringify(r.body)}`);
  }

  // Sıra: gün, saatsiz öğe günün başında, saat.
  assert.deepEqual((await listed(p.guest, p.trip.id)).map((i) => i.title), ['Kahvaltı', 'Longoz yürüyüşü', 'ATV turu']);

  // Deniz misafirin öğesini düzenler; misafirin eski sürümle yazması 409 ve güncel öğe (AC3).
  const moved = await edit(p.deniz, p.trip.id, walk.id, { startTime: '10:00', responsibleMemberId: null, version: 1 });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.deepEqual(validate('#/components/schemas/ItineraryItem', moved.body), []);
  assert.deepEqual([moved.body.startTime, moved.body.responsibleMemberId, moved.body.title, moved.body.version], ['10:00', null, 'Longoz yürüyüşü', 2]);
  const stale = await edit(p.guest, p.trip.id, walk.id, { title: 'Yürüyüş', version: 1 });
  assert.deepEqual([stale.status, codeOf(stale.body), stale.body.currentVersion, stale.body.current?.startTime], [409, 'version-conflict', 2, '10:00']);
  const bad = await edit(p.guest, p.trip.id, walk.id, { experienceId: S.experienceAtv, placeId: S.placeBungalow, version: 2 });
  assert.deepEqual([bad.status, errorsOf(bad.body)], [422, ['/experienceId invariant']]);
  assert.equal((await edit(p.outsider, p.trip.id, walk.id, { title: 'x', version: 2 })).status, 404);
  assert.equal((await edit(p.guest, p.trip.id, uuidv7(), { title: 'x', version: 1 })).status, 404);

  // Silme: üye başkasının öğesini silemez (403, öğe kalır); kendi öğesini eski sürümle silemez; organizatör siler.
  const denied = await drop(p.deniz, p.trip.id, walk.id, 2);
  assert.deepEqual([denied.status, codeOf(denied.body)], [403, 'forbidden']);
  assert.equal((await drop(p.deniz, p.trip.id, breakfast?.id ?? '', 2)).status, 409);
  assert.equal((await drop(p.deniz, p.trip.id, breakfast?.id ?? '', 1)).status, 204);
  assert.equal((await drop(p.org, p.trip.id, walk.id, 2)).status, 204);
  assert.equal((await drop(p.org, p.trip.id, walk.id, 3)).status, 404);
  assert.deepEqual((await listed(p.deniz, p.trip.id)).map((i) => i.id), [atv?.id]);
  const [row] = await asOwner<{ deleted: boolean; version: number }>(
    'SELECT deleted_at IS NOT NULL AS deleted, version FROM trips.itinerary_item WHERE id = $1',
    [walk.id],
  );
  assert.deepEqual(row, { deleted: true, version: 3 });
});

test('karardan aktarım (AC2): Radar planının zaman çizelgesi karar tarihlerine; tek aktarım; kararsız 409; karar içinde gün', async () => {
  const org = await newUser('import-org', 'Ece');
  const s = await call<Schemas['RadarSearch']>('POST', '/v1/radar/searches', org, {
    timeWindow: { preset: 'next_weekend' },
    origin: { lat: 40.99, lon: 29.03 },
    maxDriveMinutes: 120,
    party: { adults: 2 },
    stay: { type: 'overnight', nights: 1 },
    regionIds: [S.regionSapancaKartepe],
  });
  assert.equal(s.status, 201, JSON.stringify(s.body));
  const plan = s.body.plans[0] as Schemas['PlanSuggestion'];
  assert.ok(plan.timeline.length > 0, 'sentetik planda zaman çizelgesi yok');
  const t = await call<Trip>('POST', '/v1/trips', org, { title: 'Sapanca', fromPlan: { searchId: s.body.id, planId: plan.id } }, { 'idempotency-key': key() });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  const tripId = t.body.id;

  // Zaman çizelgesi seçenekle saklanır (arama silinse de aktarım çalışır).
  const [stored] = await asOwner<{ plan_timeline: { baseDate: string; entries: Schemas['TimelineEntry'][] } }>(
    "SELECT plan_timeline FROM trips.poll_option WHERE trip_id = $1 AND poll_type = 'plan'",
    [tripId],
  );
  assert.deepEqual(stored?.plan_timeline.entries, plan.timeline);
  assert.equal(stored?.plan_timeline.baseDate, t.body.dateRange?.start);

  const before = await add(org, tripId, { importFromDecision: true });
  assert.deepEqual([before.status, codeOf(before.body)], [409, 'invalid-state']);

  // Radar'dan açılan plan taslaktır; organizatör planlamaya geçirir.
  const planning = await call<Trip>('POST', `/v1/trips/${tripId}/status`, org, { to: 'planning', version: (await getTrip(org, tripId)).version });
  assert.equal(planning.status, 200, JSON.stringify(planning.body));
  const decided = await lockFirst(org, tripId);
  const start = decided.decision.dateRange.start;
  const end = decided.decision.dateRange.end;
  await asOwner('DELETE FROM radar.radar_search WHERE id = $1', [s.body.id]);

  const k = key();
  const imported = added(await add(org, tripId, { importFromDecision: true }, { 'idempotency-key': k }));
  const lastOffset = (Date.parse(end) - Date.parse(start)) / 86_400_000;
  const expected = plan.timeline
    .map((e) => {
      const offset = e.kind === 'departure' ? lastOffset : e.kind === 'arrival' ? 0 : (Date.parse(e.day) - Date.parse(stored?.plan_timeline.baseDate ?? '')) / 86_400_000;
      return { e, offset };
    })
    .filter((x) => x.offset >= 0 && x.offset <= lastOffset)
    .map(({ e, offset }): (string | null)[] => [new Date(Date.parse(start) + offset * 86_400_000).toISOString().slice(0, 10), e.time ?? null, e.title, e.placeId ?? null, e.experienceId ?? null]);
  const sortKey = (x: (string | null)[]) => `${x[0] ?? ''} ${x[1] ?? ''}`;
  assert.deepEqual(
    imported.map((i) => [i.day, i.startTime, i.title, i.placeId, i.experienceId]),
    [...expected].sort((a, b) => sortKey(a).localeCompare(sortKey(b))),
  );
  const me = await organizerId(tripId);
  assert.ok(imported.every((i) => i.source === 'decision_import' && i.createdByMemberId === me && i.responsibleMemberId === null && i.version === 1));
  assert.ok(imported.every((i) => i.day >= start && i.day <= end));

  // Aynı anahtar aynı yanıtı döner; yeni anahtarla ikinci aktarım 409; bir öğe silinse de diğerleri etkin.
  const replay = await add(org, tripId, { importFromDecision: true }, { 'idempotency-key': k });
  assert.deepEqual([replay.status, replay.headers.get('idempotent-replayed'), replay.body.items.map((i) => i.id)], [201, 'true', imported.map((i) => i.id)]);
  const twice = await add(org, tripId, { importFromDecision: true });
  assert.deepEqual([twice.status, codeOf(twice.body)], [409, 'invalid-state']);
  const first = imported[0];
  assert.ok(first);
  assert.equal((await drop(org, tripId, first.id, 1)).status, 204);
  assert.equal((await add(org, tripId, { importFromDecision: true })).status, 409);

  // Aktarılan öğe düzenlenebilir; kaynağı değişmez. Karar kilitliyken gün karar tarihleri içinde olmalı.
  const second = imported[1] ?? imported[0];
  const edited = await edit(org, tripId, second?.id ?? '', { title: 'Göl kenarı kahvaltı', version: 1 });
  assert.deepEqual([edited.status, edited.body.source], [200, 'decision_import']);
  const outside = await add(org, tripId, { day: localDay(60), title: 'Başka gün' });
  assert.deepEqual([outside.status, errorsOf(outside.body)], [422, ['/day invariant']]);
  const moveOut = await edit(org, tripId, second?.id ?? '', { day: localDay(60), version: 2 });
  assert.deepEqual([moveOut.status, errorsOf(moveOut.body)], [422, ['/day invariant']]);
  added(await add(org, tripId, { day: end, title: 'Toplanma' }));
  assert.equal((await add(org, tripId, { importFromDecision: false })).status, 422);
});

test('karardan aktarım: tesisten eklenen seçenekte varış ve dönüş; sınır 100 öğe (RES-01)', async () => {
  const p = await party('fallback');
  const start = localDay(12);
  const end = localDay(14);
  assert.equal((await createPoll(p.org, p.trip.id, { type: 'date', options: [{ startDate: start, endDate: end }] })).status, 201);
  const pl = await createPoll(p.org, p.trip.id, { type: 'plan', options: [{ placeId: S.placeBungalow }] });
  assert.equal(pl.status, 201, JSON.stringify(pl.body));
  const decided = await lockFirst(p.org, p.trip.id);
  const placeName = decided.decision.plan.placeName;

  // Üye de aktarabilir (program düzenleme herkese açık).
  const imported = added(await add(p.deniz, p.trip.id, { importFromDecision: true }));
  assert.deepEqual(
    imported.map((i) => [i.day, i.startTime, i.title, i.placeId, i.createdByMemberId]),
    [
      [start, null, `Varış: ${placeName}`, S.placeBungalow, p.denizId],
      [end, null, 'Dönüş', null, p.denizId],
    ],
  );

  // Sınır: 100 etkin öğe; 101. öğe 409 `itinerary_items`. Silinen öğe sayılmaz.
  const me = await organizerId(p.trip.id);
  await asOwner(
    `INSERT INTO trips.itinerary_item (trip_id, day, title, created_by_member_id)
       SELECT $1, $2::date, 'Öğe ' || g, $3 FROM generate_series(1, 97) g`,
    [p.trip.id, start, me],
  );
  const [last] = added(await add(p.guest, p.trip.id, { day: start, title: 'Yüzüncü' }));
  const over = await add(p.guest, p.trip.id, { day: start, title: 'Fazla' });
  assert.deepEqual([over.status, codeOf(over.body), over.body.limit], [409, 'resource-limit-reached', 'itinerary_items']);
  assert.equal((await drop(p.guest, p.trip.id, last?.id ?? '', 1)).status, 204);
  added(await add(p.guest, p.trip.id, { day: start, title: 'Yeniden' }));
});

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv({
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      read: [{ limit: 1000, windowSeconds: 60 }],
      write: [{ limit: 1000, windowSeconds: 60 }],
      radar: [{ limit: 200, windowSeconds: 60 }],
      'invite-preview': [{ limit: 500, windowSeconds: 3_600 }],
      'invite-join': [{ limit: 500, windowSeconds: 3_600 }],
      'invite-join-token': [{ limit: 500, windowSeconds: 3_600 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  notice = process.env.PRIVACY_NOTICE_VERSION ?? '';
});

after(async () => {
  await app.close();
  await asOwner(
    `DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`,
    [`itinerary.%.${run}@example.test`],
  );
});
