// Karar kilidi uçtan uca (GRP-08 AC1, AC2; GRP-04 AC3; PRD §6.3; 43-openapi lockDecision, listDecisions, transitionTrip;
// AZ-01, BUS-01, BUS-02). Gerçek PostgreSQL + Valkey ve sentetik katalog; dışarıya istek yok.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { PlaceListingHandler } from '../src/modules/trips/place-listing.handler.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import { Outbox } from '../src/platform/outbox.js';
import { Analytics } from '../src/platform/analytics.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { analyticsCount, asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Poll = Schemas['Poll'];
type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type Result = Schemas['DecisionResult'];
type Decision = Schemas['TripDecision'];
interface ProblemBody {
  code: string;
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
    [`decisions.${label}.${run}@example.test`, displayName],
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
const vote = (client: Client, tripId: string, pollId: string, body: unknown) =>
  call<Poll & ProblemBody>('PUT', `/v1/trips/${tripId}/polls/${pollId}/votes/me`, client, body);
const lock = (client: Client, tripId: string, body: unknown, extra: Record<string, string> = {}) =>
  call<Result & ProblemBody>('POST', `/v1/trips/${tripId}/decision`, client, body, extra);
const history = (client: Client, tripId: string) => call<{ items: Decision[] } & ProblemBody>('GET', `/v1/trips/${tripId}/decisions`, client);

interface Polls {
  datePoll: Poll;
  planPoll: Poll;
  early: string;
  late: string;
  bungalow: string;
  glamping: string;
}

/**
 * Tarih oylaması (erken aralık kazanır: Deniz "Olabilir", Mert "Uygun değil" geç aralığa) ve plan oylaması (bungalov
 * kazanır).
 */
async function voted(p: Party): Promise<Polls> {
  const d = await create(p.org, p.trip.id, {
    type: 'date',
    options: [
      { startDate: localDay(10), endDate: localDay(11) },
      { startDate: localDay(17), endDate: localDay(18) },
    ],
  });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  const early = d.body.options.find((o) => o.startDate === localDay(10))?.id ?? '';
  const late = d.body.options.find((o) => o.startDate === localDay(17))?.id ?? '';
  const pl = await create(p.org, p.trip.id, { type: 'plan', options: [{ placeId: S.placeBungalow }, { placeId: S.placeGlamping }] });
  assert.equal(pl.status, 201, JSON.stringify(pl.body));
  const bungalow = pl.body.options.find((o) => o.planSnapshot?.placeId === S.placeBungalow)?.id ?? '';
  const glamping = pl.body.options.find((o) => o.planSnapshot?.placeId === S.placeGlamping)?.id ?? '';
  for (const [client, votes] of [
    [p.org, [{ optionId: early, value: 'yes' }, { optionId: late, value: 'yes' }]],
    [p.deniz, [{ optionId: early, value: 'maybe' }, { optionId: late, value: 'no' }]],
    [p.guest, [{ optionId: early, value: 'no' }, { optionId: late, value: 'yes' }]],
  ] as const) {
    assert.equal((await vote(client, p.trip.id, d.body.id, { votes })).status, 200);
  }
  // Erken: 1 hayır, 1 evet; geç: 1 hayır, 2 evet → geç kazanır. Deniz'in "Olabilir"i erken aralıkta.
  assert.equal((await vote(p.org, p.trip.id, pl.body.id, { rankings: [{ optionId: bungalow, rank: 1 }, { optionId: glamping, rank: 2 }] })).status, 200);
  assert.equal((await vote(p.deniz, p.trip.id, pl.body.id, { rankings: [{ optionId: bungalow, rank: 1 }] })).status, 200);
  return { datePoll: d.body, planPoll: pl.body, early, late, bungalow, glamping };
}

test('karar kilidi (AC1, AC2): kazanan sunucuda; farklı seçimde gerekçe; kart karar tarihleriyle; oylamalar kapanır; rezervasyon sorumlusu', async () => {
  const p = await party('lock');
  const o = await voted(p);
  const v = (await getTrip(p.org, p.trip.id)).version;

  // Kapılar: üye ve misafir kilitleyemez; plana üye olmayan görmez (404).
  const body = { dateOptionId: o.late, planOptionId: o.bungalow, tripVersion: v };
  assert.deepEqual([(await lock(p.deniz, p.trip.id, body)).status, (await lock(p.guest, p.trip.id, body)).status], [403, 403]);
  assert.equal((await lock(p.outsider, p.trip.id, body)).status, 404);
  assert.equal((await history(p.outsider, p.trip.id)).status, 404);

  // Sürüm çakışması güncel planı döner.
  const stale = await lock(p.org, p.trip.id, { ...body, tripVersion: v - 1 });
  assert.deepEqual([stale.status, codeOf(stale.body)], [409, 'version-conflict']);

  // Girdi: başka türde ya da bulunmayan seçenek; üye olmayan rezervasyon sorumlusu; kazanandan farklıysa gerekçe.
  const cases: [unknown, string[]][] = [
    [{ ...body, dateOptionId: o.bungalow }, ['/dateOptionId reference_not_found']],
    [{ ...body, planOptionId: o.late }, ['/planOptionId reference_not_found']],
    [{ ...body, dateOptionId: uuidv7(), planOptionId: uuidv7() }, ['/dateOptionId reference_not_found', '/planOptionId reference_not_found']],
    [{ ...body, bookingOwnerMemberId: uuidv7() }, ['/bookingOwnerMemberId reference_not_found']],
    [{ ...body, dateOptionId: o.early }, ['/reason required']],
    [{ ...body, planOptionId: o.glamping }, ['/reason required']],
    [{ ...body, dateOptionId: o.early, reason: '   ' }, ['/reason min_length']],
  ];
  for (const [b, want] of cases) {
    const bad = await lock(p.org, p.trip.id, b);
    assert.deepEqual([bad.status, errorsOf(bad.body)], [422, want], JSON.stringify(b));
  }
  assert.equal((await getTrip(p.org, p.trip.id)).status, 'planning', 'reddedilen istek yazmaz');

  // Kazanan seçim: gerekçe gerekmez; rezervasyon sorumlusu atanır; kart karar tarihleriyle.
  const ok = await lock(p.org, p.trip.id, { ...body, bookingOwnerMemberId: p.denizId });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/DecisionResult', ok.body), [], JSON.stringify(ok.body).slice(0, 2000));
  const { decision, trip } = ok.body;
  assert.deepEqual(
    [decision.sequence, decision.differsFromWinner, decision.reason, decision.supersededAt, decision.dateRange, decision.plan.placeId],
    [1, false, null, null, { start: localDay(17), end: localDay(18) }, S.placeBungalow],
  );
  assert.deepEqual(
    [trip.status, trip.currentDecisionId, trip.bookingOwnerMemberId, trip.dateRange, trip.version],
    ['decided', decision.id, p.denizId, { start: localDay(17), end: localDay(18) }, v + 1],
  );
  assert.ok((decision.plan.perPerson?.minKurus ?? 0) > 0, 'kişi başı tahmin kararla sabitlenir');

  // Açık oylamalar `decision` olarak kapanır; olaylar aynı transaction'da.
  const polls = await asOwner<{ status: string; closed_by: string }>('SELECT status, closed_by FROM trips.poll WHERE trip_id = $1', [p.trip.id]);
  assert.deepEqual(polls, [
    { status: 'closed', closed_by: 'decision' },
    { status: 'closed', closed_by: 'decision' },
  ]);
  const events = await asOwner<{ event_type: string; payload: Record<string, unknown> }>(
    `SELECT event_type, payload FROM platform.outbox WHERE event_type IN ('trip.decided', 'poll.closed') AND payload->>'tripId' = $1 ORDER BY event_type`,
    [p.trip.id],
  );
  assert.deepEqual(
    events.map((e) => [e.event_type, e.payload.closedBy ?? e.payload.decisionId]),
    [
      ['poll.closed', 'decision'],
      ['poll.closed', 'decision'],
      ['trip.decided', decision.id],
    ],
  );
  const [transition] = await asOwner<{ from_status: string; to_status: string }>(
    "SELECT from_status, to_status FROM trips.trip_status_transition WHERE trip_id = $1 AND to_status = 'decided'",
    [p.trip.id],
  );
  assert.deepEqual(transition, { from_status: 'planning', to_status: 'decided' });

  // Kilitli planda ikinci karar 409; oy da yazılmaz.
  const again = await lock(p.org, p.trip.id, { ...body, tripVersion: trip.version });
  assert.deepEqual([again.status, codeOf(again.body)], [409, 'invalid-state']);

  // Geçmiş: bütün üyeler ve misafir okur.
  const seen = await history(p.guest, p.trip.id);
  assert.equal(seen.status, 200, JSON.stringify(seen.body));
  assert.deepEqual(validate('#/components/schemas/TripDecision', seen.body.items[0]), []);
  assert.deepEqual(seen.body.items.map((d) => d.id), [decision.id]);
});

test('RSVP teyidi (GRP-04 AC3): seçilen tarihe "Olabilir"/"Uygun değil" diyen üyeden istenir; RSVP göndermek teyittir', async () => {
  const p = await party('rsvp');
  const o = await voted(p);
  // Karardan önce gönderilen RSVP teyit sayılmaz.
  const rsvp = (c: Client, value: string) => call<Schemas['TripMember']>('PUT', `/v1/trips/${p.trip.id}/members/me/rsvp`, c, { rsvp: value });
  assert.equal((await rsvp(p.guest, 'not_going')).status, 200);
  const v = (await getTrip(p.org, p.trip.id)).version;
  // Organizatör kazanandan farklı (erken) tarihi gerekçeyle seçer: Deniz "Olabilir", Mert "Uygun değil" demişti.
  const ok = await lock(p.org, p.trip.id, { dateOptionId: o.early, planOptionId: o.bungalow, tripVersion: v, reason: 'Geç hafta sonu tesis dolu.' });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.deepEqual([ok.body.decision.differsFromWinner, ok.body.decision.reason], [true, 'Geç hafta sonu tesis dolu.']);
  assert.equal(ok.body.trip.me.rsvpConfirmationRequested, false, 'organizatör "Evet" demişti');
  const asked = async (c: Client) => (await getTrip(c, p.trip.id)).me.rsvpConfirmationRequested;
  assert.deepEqual([await asked(p.deniz), await asked(p.guest)], [true, true]);
  const going = await rsvp(p.deniz, 'going');
  assert.equal(going.status, 200, JSON.stringify(going.body));
  assert.deepEqual([await asked(p.deniz), await asked(p.guest)], [false, true]);
  // Aynı değerle de olsa RSVP göndermek teyit sayılır; değer değişmediği için sürüm artmaz.
  const same = await rsvp(p.guest, 'not_going');
  assert.equal(same.status, 200, JSON.stringify(same.body));
  assert.equal(await asked(p.guest), false);
  const [row] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [p.guestId]);
  assert.equal(row?.version, same.body.version);
});

test('yeniden açma (PRD §6.3): gerekçeyle; eski karar saklanır; yeni karar ikinci sürüm; eşzamanlı kilitte tek kazanan; idempotent tekrar', async () => {
  const p = await party('reopen');
  const o = await voted(p);
  const v = (await getTrip(p.org, p.trip.id)).version;
  const body = { dateOptionId: o.late, planOptionId: o.bungalow, tripVersion: v };

  // Eşzamanlı iki kilitleme: biri 201, diğeri 409 (BUS-01).
  const [a, b] = await Promise.all([lock(p.org, p.trip.id, body), lock(p.org, p.trip.id, body)]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409], JSON.stringify([a.body, b.body]));
  const first = (a.status === 201 ? a : b).body;
  assert.deepEqual((await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM trips.trip_decision WHERE trip_id = $1', [p.trip.id]))[0], { n: '1' });

  // Gerekçesiz yeniden açma 422; gerekçeyle plan `planning`e döner, güncel karar boşalır, eski karar saklanır.
  // Sayaç yanıttan sonra yazılır; başlangıç değeri kilitlemenin yazımı bitince okunur (CI'da yarışıyordu).
  await app.get(Analytics).idle();
  const reopened0 = await analyticsCount('trip_reopened');
  const decided0 = await analyticsCount('trip_decided');
  const noReason = await call<Trip & ProblemBody>('POST', `/v1/trips/${p.trip.id}/status`, p.org, { to: 'planning', version: first.trip.version });
  assert.equal(noReason.status, 422);
  const reopened = await call<Trip>('POST', `/v1/trips/${p.trip.id}/status`, p.org, {
    to: 'planning',
    reason: 'Tesis o hafta sonu dolu çıktı.',
    version: first.trip.version,
  });
  assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
  assert.deepEqual([reopened.body.status, reopened.body.currentDecisionId, reopened.body.dateRange], ['planning', null, null]);
  // Analitik (PLT-01): yeniden açma bir kez sayılır; gerekçesiz (422) istek sayılmaz.
  await app.get(Analytics).idle();
  assert.equal(await analyticsCount('trip_reopened'), reopened0 + 1);
  assert.equal(await analyticsCount('trip_decided'), decided0);
  const kept = await history(p.deniz, p.trip.id);
  assert.deepEqual(
    kept.body.items.map((d) => [d.sequence, d.supersededAt !== null, d.supersedeReason]),
    [[1, true, 'Tesis o hafta sonu dolu çıktı.']],
  );
  const [reopenEvent] = await asOwner<{ payload: Record<string, unknown> }>(
    "SELECT payload FROM platform.outbox WHERE event_type = 'trip.reopened' AND payload->>'tripId' = $1",
    [p.trip.id],
  );
  assert.deepEqual(reopenEvent?.payload, { tripId: p.trip.id, decisionId: first.decision.id });

  // Oylamalar kapalı kalır; kapalı oylamanın seçeneğiyle yeni karar ikinci sürüm. Aynı anahtarla tekrar aynı yanıt.
  const idem = { 'idempotency-key': key() };
  const second = { dateOptionId: o.early, planOptionId: o.glamping, tripVersion: reopened.body.version, reason: 'Glamping daha uygun.' };
  const relock = await lock(p.org, p.trip.id, second, idem);
  assert.equal(relock.status, 201, JSON.stringify(relock.body));
  assert.deepEqual([relock.body.decision.sequence, relock.body.decision.differsFromWinner], [2, true]);
  const replay = await lock(p.org, p.trip.id, second, idem);
  assert.deepEqual([replay.status, replay.headers.get('idempotent-replayed'), replay.body.decision.id], [201, 'true', relock.body.decision.id]);
  const list = await history(p.guest, p.trip.id);
  assert.deepEqual(
    list.body.items.map((d) => [d.sequence, d.supersededAt === null]),
    [
      [2, true],
      [1, false],
    ],
  );
});

test('yayından kalkan tesis (GRP-08 AC3): üyeye yalnız ad ve ilçe; "artık listelenmiyor"; organizatör olayı bir kez; geri gelince tam kart ve olay', async () => {
  const p = await party('unlisted');
  const o = await voted(p);
  const v = (await getTrip(p.org, p.trip.id)).version;
  const ok = await lock(p.org, p.trip.id, { dateOptionId: o.late, planOptionId: o.glamping, tripVersion: v, reason: 'Glamping daha uygun.' });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const full = ok.body.decision.plan;
  assert.deepEqual([full.licenseNumber !== null, typeof full.districtName, full.noLongerListed], [true, 'string', undefined]);
  assert.equal(ok.body.trip.placeNoLongerListed, false);

  const place = S.placeGlamping;
  const { db, pool } = createDatabase(process.env.DATABASE_URL_WORKER_TEST as string, 'worker');
  const handler = new PlaceListingHandler(db, new Outbox(), { register: () => undefined } as unknown as JobRegistry);
  const events = (type: string) =>
    asOwner<{ payload: Record<string, unknown> }>('SELECT payload FROM platform.outbox WHERE event_type = $1 AND aggregate_id = $2', [type, p.trip.id]);
  try {
    await asOwner("UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'ops' WHERE id = $1", [place]);
    // Üye (misafir dahil) yalnız salt okunur özeti görür; uyarı planda.
    const trip = await getTrip(p.guest, p.trip.id);
    assert.equal(trip.placeNoLongerListed, true);
    const seen = await history(p.guest, p.trip.id);
    assert.equal(seen.status, 200, JSON.stringify(seen.body));
    assert.deepEqual(validate('#/components/schemas/TripDecision', seen.body.items[0]), []);
    assert.deepEqual(seen.body.items[0]?.plan, {
      placeId: place,
      placeName: full.placeName,
      districtName: full.districtName,
      licenseNumber: null,
      perPerson: null,
      longestDriveMinutes: null,
      weather: null,
      noLongerListed: true,
    });
    // Kapanan oylamadaki kart da özete iner, uyarılar düşer.
    const polls = await call<{ items: Poll[] }>('GET', `/v1/trips/${p.trip.id}/polls`, p.deniz);
    const card = polls.body.items.find((x) => x.id === o.planPoll.id)?.options.find((x) => x.id === o.glamping);
    assert.deepEqual([card?.planSnapshot?.noLongerListed, card?.planSnapshot?.licenseNumber, card?.warnings], [true, null, []]);
    const other = polls.body.items.find((x) => x.id === o.planPoll.id)?.options.find((x) => x.id === o.bungalow);
    assert.equal(other?.planSnapshot?.noLongerListed, undefined, 'yayındaki tesis tam kart');

    // Organizatör bildirimi olayı bir kez (olay tekrar gelse de).
    await handler.handle({ placeId: place });
    await handler.handle({ placeId: place });
    assert.deepEqual((await events('trip.place_unlisted')).map((e) => e.payload), [
      { tripId: p.trip.id, decisionId: ok.body.decision.id, placeId: place },
    ]);
    assert.deepEqual(await events('trip.place_relisted'), []);

    // Tesis geri gelince tam kart ve bir kez "yeniden yayında" olayı.
    await asOwner("UPDATE catalog.place SET status = 'published', suspended_at = NULL, suspension_reason = NULL WHERE id = $1", [place]);
    assert.equal((await getTrip(p.org, p.trip.id)).placeNoLongerListed, false);
    assert.deepEqual((await history(p.deniz, p.trip.id)).body.items[0]?.plan, full);
    await handler.handle({ placeId: place });
    await handler.handle({ placeId: place });
    assert.deepEqual((await events('trip.place_relisted')).map((e) => e.payload), [
      { tripId: p.trip.id, decisionId: ok.body.decision.id, placeId: place },
    ]);
  } finally {
    await asOwner(
      "UPDATE catalog.place SET status = 'published', suspended_at = NULL, suspension_reason = NULL WHERE id = $1 AND status <> 'published'",
      [place],
    );
    await pool.end();
  }
});

test('rezervasyon durumu (G-12; AZ-01, AZ-04, BUS-02): tarihler tesisin kuralından; organizatör ve sorumlu yazar; üye 403, dışarıdaki 404; bayat sürüm 409; yeniden açılınca kapanır', async () => {
  const p = await party('booking');
  const o = await voted(p);
  const booking = (c: Client) => getTrip(c, p.trip.id).then((t) => t.booking);
  const put = (c: Client | null, body: unknown) => call<Schemas['TripBooking'] & ProblemBody>('PUT', `/v1/trips/${p.trip.id}/booking`, c, body);
  assert.equal(await booking(p.org), null, 'karar yokken rezervasyon yok');
  const input = { status: 'deposit_paid', depositDueOn: localDay(12), freeCancelUntil: localDay(17), version: 1 };
  assert.deepEqual([(await put(p.org, input)).status, codeOf((await put(p.org, input)).body)], [409, 'invalid-state']);

  const [policy] = await asOwner<{ a: number | null; b: number | null; c: number | null }>('SELECT deposit_percent AS a, deposit_due_days AS b, free_cancellation_days AS c FROM catalog.place WHERE id = $1', [S.placeBungalow]);
  const setPolicy = (a: unknown, b: unknown, c: unknown) => asOwner('UPDATE catalog.place SET deposit_percent = $2, deposit_due_days = $3, free_cancellation_days = $4 WHERE id = $1', [S.placeBungalow, a, b, c]);
  await setPolicy(30, 7, 3);
  try {
    // Tesis ayrıntısı aynı kuralı gösterir.
    const place = await call<Schemas['PlaceDetail']>('GET', `/v1/places/${S.placeBungalow}`, null);
    assert.deepEqual(place.body.bookingPolicy, { depositPercent: 30, depositDueDays: 7, freeCancellationDays: 3 });
    const ok = await lock(p.org, p.trip.id, { dateOptionId: o.late, planOptionId: o.bungalow, tripVersion: (await getTrip(p.org, p.trip.id)).version, bookingOwnerMemberId: p.denizId });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const first = await booking(p.org);
    assert.deepEqual({ ...first, updatedAt: '' }, {
      decisionId: ok.body.decision.id, status: 'not_started', depositPercent: 30, depositDueOn: localDay(10), freeCancelUntil: localDay(14), canEdit: true, updatedAt: '', version: 1,
    });
  } finally {
    await setPolicy(policy?.a, policy?.b, policy?.c);
  }
  // Sorumlu misafir değilse de yazar; öteki üyeler okur ama yazamaz.
  assert.deepEqual([(await booking(p.deniz))?.canEdit, (await booking(p.guest))?.canEdit], [true, false]);
  assert.deepEqual([(await put(p.guest, input)).status, (await put(p.outsider, input)).status, (await put(null, input)).status], [403, 404, 401]);
  // Yapıştırılan mesaj (AI-05, G-21): aynı yetki; yalnız taslak döner, hiçbir şey yazılmaz ve metin saklanmaz.
  const parse = (c: Client | null, text: unknown) => call<Schemas['BookingDraft'] & ProblemBody>('POST', `/v1/trips/${p.trip.id}/booking/parse`, c, { text });
  const [start, end] = [localDay(17), localDay(18)];
  const message = `Rezervasyonunuz onaylandı. Giriş: ${start} Çıkış: ${end}. Toplam: 12.000 TL. Rezervasyon no: GZL-778812`;
  const draft = await parse(p.deniz, message);
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.deepEqual(validate('#/components/schemas/BookingDraft', draft.body), []);
  assert.equal(draft.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual([draft.body.status, draft.body.checkIn, draft.body.checkOut, draft.body.totalKurus, draft.body.reference], ['confirmed', start, end, 1_200_000, 'GZL-778812']);
  assert.deepEqual(draft.body.warnings, ['place_not_mentioned']);
  assert.deepEqual([(await parse(p.guest, message)).status, (await parse(p.outsider, message)).status, (await parse(null, message)).status], [403, 404, 401]);
  assert.deepEqual([(await parse(p.org, 'kısa')).status, (await parse(p.org, 'x'.repeat(4_001))).status], [422, 422]);
  assert.deepEqual([(await booking(p.org))?.version, (await booking(p.org))?.status], [1, 'not_started']);
  const bad: [unknown, string[]][] = [
    [{ ...input, depositDueOn: localDay(18), freeCancelUntil: localDay(19) }, ['/depositDueOn invariant', '/freeCancelUntil invariant']],
    [{ ...input, status: 'paid' }, ['/status enum']],
    [{ ...input, depositDueOn: '2027-02-30' }, ['/depositDueOn format']],
    [{ ...input, amountKurus: 1 }, ['/amountKurus unknown_field']],
  ];
  for (const [body, want] of bad) {
    const res = await put(p.deniz, body);
    assert.deepEqual([res.status, errorsOf(res.body)], [422, want], JSON.stringify(body));
  }
  const done = await put(p.deniz, input);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/TripBooking', done.body), []);
  assert.deepEqual([done.body.status, done.body.depositDueOn, done.body.freeCancelUntil, done.body.version], ['deposit_paid', localDay(12), localDay(17), 2]);
  const stale = await put(p.org, input);
  assert.deepEqual([stale.status, codeOf(stale.body)], [409, 'version-conflict']);
  assert.equal((await put(p.org, { ...input, status: 'confirmed', version: 2 })).body.status, 'confirmed');
  const trip = await getTrip(p.org, p.trip.id);
  assert.deepEqual(validate('#/components/schemas/Trip', trip), []);
  assert.equal((await call('POST', `/v1/trips/${p.trip.id}/status`, p.org, { to: 'planning', reason: 'Tesis dolu çıktı.', version: trip.version })).status, 200);
  assert.equal(await booking(p.org), null);
  assert.deepEqual([(await put(p.org, { ...input, version: 3 })).status, (await parse(p.org, message)).status], [409, 409]);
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
      vote: [{ limit: 1000, windowSeconds: 60 }],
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
    [`decisions.%.${run}@example.test`],
  );
});
