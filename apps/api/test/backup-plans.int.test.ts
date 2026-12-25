// Hava bozulunca B planı ve grup oylaması uçtan uca (GRP-15, G-14; WX-02; 43-openapi getBackupPlan, openBackupPoll,
// listPlaceNatureAlerts; AZ-01, AZ-04, BUS-01, BUS-02, INP-01). Gerçek PostgreSQL + Valkey, sentetik katalog; Open-Meteo yerine yerel taklit.
// Sentetik katalogda karardaki bungalova (Sapanca) 200 km içindeki tek başka konaklama Orman Kampı'dır (Kartepe, 16 km).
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
import { OpenMeteoStub } from './support/open-meteo-stub.js';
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
const stub = new OpenMeteoStub();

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
    [`backup.${label}.${run}@example.test`, displayName],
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

type Backup = Schemas['BackupPlan'];
type Opened = Schemas['BackupPollResult'];

/** Kilitli plan: `place` tesisi, bugünden `from`–`to` gün sonrası. */
async function decided(tag: string, place: string, from = 3, to = 4): Promise<Party & { decisionId: string; dateOption: string; version: number }> {
  const p = await party(tag);
  const date = await create(p.org, p.trip.id, { type: 'date', options: [{ startDate: localDay(from), endDate: localDay(to) }] });
  assert.equal(date.status, 201, JSON.stringify(date.body));
  const dateOption = date.body.options[0]?.id ?? '';
  assert.equal((await vote(p.org, p.trip.id, date.body.id, { votes: [{ optionId: dateOption, value: 'yes' }] })).status, 200);
  const plan = await create(p.org, p.trip.id, { type: 'plan', options: [{ placeId: place }] });
  assert.equal(plan.status, 201, JSON.stringify(plan.body));
  assert.equal(plan.body.backup, null);
  const ok = await lock(p.org, p.trip.id, { dateOptionId: dateOption, planOptionId: plan.body.options[0]?.id, tripVersion: (await getTrip(p.org, p.trip.id)).version });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  return { ...p, decisionId: ok.body.decision.id, dateOption, version: ok.body.trip.version };
}

const backup = (c: Client | null, tripId: string) => call<Backup & ProblemBody>('GET', `/v1/trips/${tripId}/backup-plan`, c);
const open = (c: Client | null, tripId: string, body: unknown) => call<Opened & ProblemBody>('POST', `/v1/trips/${tripId}/backup-poll`, c, body);
const events = (tripId: string, type: string) =>
  asOwner<{ payload: Record<string, unknown> }>("SELECT payload FROM platform.outbox WHERE event_type = $1 AND payload ->> 'tripId' = $2", [type, tripId]);
const siteAlerts = async (placeId: string) => {
  const res = await fetch(`${base}/v1/places/${placeId}/nature-alerts`);
  return { status: res.status, cache: res.headers.get('cache-control'), etag: res.headers.get('etag'), body: (await res.json()) as { items: Schemas['NatureAlert'][] } };
};

/** Panelin yazacağı uyarı; testin sonunda silinir. */
async function natureAlert(district: string, severity: string, from: number, to: number, title = 'Ormana giriş yasağı'): Promise<string> {
  const [a] = await asOwner<{ id: string }>(
    `INSERT INTO catalog.nature_alert (kind, severity, title, starts_on, ends_on, source, source_url) VALUES ('forest_ban', $1, $2, $3, $4, 'Valilik duyurusu', 'https://example.test/duyuru') RETURNING id`,
    [severity, title, localDay(from), localDay(to)],
  );
  await asOwner('INSERT INTO catalog.nature_alert_district (alert_id, district_id) VALUES ($1, $2)', [a?.id, district]);
  return a?.id ?? '';
}
const clearAlerts = () => asOwner('DELETE FROM catalog.nature_alert');

test('B planı önerisi: bozuk hava günleri ve yakındaki açık tesis; yalnız organizatör; karar yokken 409', async () => {
  const p = await decided('oneri', S.placeBungalow);
  const res = await backup(p.org, p.trip.id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/BackupPlan', { ...res.body }), []);
  assert.deepEqual([res.body.decisionId, res.body.dateRange, res.body.reasons], [p.decisionId, { start: localDay(3), end: localDay(4) }, ['weather']]);
  assert.deepEqual(res.body.weatherDays, [{ date: localDay(3), windKmh: 60, precipPct: 90 }]);
  assert.deepEqual([res.body.current.placeId, res.body.current.listed, res.body.natureAlerts], [S.placeBungalow, true, []]);
  assert.deepEqual(res.body.candidates.map((c) => [c.plan.placeId, c.distanceKm]), [[S.placeCamp, 16]]);
  assert.deepEqual((await getTrip(p.org, p.trip.id)).status, 'decided', 'okuma hiçbir şeyi değiştirmez');
  assert.deepEqual([(await backup(p.deniz, p.trip.id)).status, (await backup(p.guest, p.trip.id)).status, (await backup(p.outsider, p.trip.id)).status, (await backup(null, p.trip.id)).status], [403, 403, 404, 401]);
  const early = await party('erken');
  assert.deepEqual([(await backup(early.org, early.trip.id)).status, codeOf((await backup(early.org, early.trip.id)).body)], [409, 'invalid-state']);
  // 200 km içinde başka konaklama yoksa öneri uydurulmaz.
  const far = await decided('uzak', S.placeGlamping);
  assert.deepEqual([(await backup(far.org, far.trip.id)).body.reasons, (await backup(far.org, far.trip.id)).body.candidates], [[], []]);
});

test('doğa uyarısı (WX-02): tesis ucu, plan ve B planı aynı uyarıyı gösterir; uyarılı tesis önerilmez; bilgi düzeyi neden sayılmaz', async () => {
  const p = await decided('doga', S.placeBungalow);
  try {
    const critical = await natureAlert(S.districtSapanca, 'critical', 0, 30);
    const info = await natureAlert(S.districtSapanca, 'info', 4, 6, 'Yürüyüş yolu dar');
    await natureAlert(S.districtSapanca, 'warning', 10, 12, 'Plan günlerinden sonra');
    const site = await siteAlerts(S.placeBungalow);
    assert.deepEqual([site.status, site.cache], [200, 'public, max-age=300, stale-while-revalidate=60']);
    for (const a of site.body.items) assert.deepEqual(validate('#/components/schemas/NatureAlert', a), []);
    assert.deepEqual(site.body.items.map((a) => a.severity), ['critical', 'warning', 'info'], 'önem sırası');
    assert.equal((await fetch(`${base}/v1/places/${S.placeBungalow}/nature-alerts`, { headers: { 'if-none-match': site.etag ?? '' } })).status, 304);
    // Yayında olmayan, olmayan ve biçimsiz kimlik aynı 404 (AZ-04).
    for (const id of [S.placeDraft, uuidv7(), 'x']) assert.equal((await siteAlerts(id)).status, 404, id);
    assert.equal((await fetch(`${base}/v1/places/${S.placeBungalow}/nature-alerts?a=1`)).status, 422);

    const trip = await getTrip(p.guest, p.trip.id);
    assert.deepEqual(validate('#/components/schemas/Trip', trip), []);
    assert.deepEqual(trip.natureAlerts.map((a) => a.id), [critical, info], 'yalnız karar günleriyle çakışan');
    const got = (await backup(p.org, p.trip.id)).body;
    assert.deepEqual([got.reasons, got.natureAlerts.map((a) => a.id), got.candidates.length], [['weather', 'nature'], [critical, info], 1]);
    await natureAlert(S.districtKartepe, 'warning', 3, 3, 'Yangın riski yüksek');
    assert.deepEqual((await backup(p.org, p.trip.id)).body.candidates, [], 'uyarılı tesis önerilmez');
    // Süresi geçen ve kaldırılan uyarı görünmez.
    await asOwner("UPDATE catalog.nature_alert SET status = 'cancelled' WHERE severity = 'critical'");
    assert.deepEqual((await backup(p.org, p.trip.id)).body.reasons, ['weather']);
    await asOwner('UPDATE catalog.nature_alert SET starts_on = $1, ends_on = $1', [localDay(-1)]);
    assert.deepEqual((await siteAlerts(S.placeBungalow)).body.items, []);
  } finally {
    await clearAlerts();
  }
});

test('Radar planı doğa uyarısını yazar, planı elemez', async () => {
  try {
    await natureAlert(S.districtKartepe, 'warning', 0, 30, 'Yangın riski yüksek');
    const res = await call<Schemas['RadarSearch'] & ProblemBody>('POST', '/v1/radar/searches', await newUser('radar', 'Ece'), {
      timeWindow: { start: `${localDay(3)}T09:00:00+03:00`, end: `${localDay(4)}T19:00:00+03:00` }, origin: { lat: 40.99, lon: 29.03 }, maxDriveMinutes: 240, party: { adults: 2 }, stay: { type: 'overnight', nights: 1 }, regionIds: [S.regionSapancaKartepe],
    });
    assert.ok(res.status === 200 || res.status === 201, JSON.stringify(res.body));
    const plans = res.body.plans ?? [];
    const camp = plans.find((x) => x.accommodation?.place.id === S.placeCamp);
    const other = plans.find((x) => x.accommodation?.place.id === S.placeBungalow);
    assert.deepEqual(camp?.warnings.filter((w) => w.code === 'nature_alert'), [{ code: 'nature_alert', severity: 'warning', message: 'Yangın riski yüksek (Valilik duyurusu).' }], JSON.stringify(plans.map((x) => x.warnings)));
    assert.equal(other?.warnings.some((w) => w.code === 'nature_alert') ?? false, false);
  } finally {
    await clearAlerts();
  }
});

test('B planı oylaması: karar yeniden açılır, aynı günler için eski ve yeni tesis oylanır; tek bildirim olayı; sonra yeniden kilitlenir', async () => {
  const p = await decided('oylama', S.placeBungalow);
  const input = { tripVersion: p.version, placeIds: [S.placeCamp] };
  assert.deepEqual([(await open(p.deniz, p.trip.id, input)).status, (await open(p.guest, p.trip.id, input)).status, (await open(p.outsider, p.trip.id, input)).status, (await open(null, p.trip.id, input)).status], [403, 403, 404, 401]);
  const bad: [Record<string, unknown>, string[]][] = [
    [{ placeIds: [] }, ['/placeIds min']],
    [{ placeIds: [S.placeCamp, S.placeCamp] }, ['/placeIds invariant']],
    [{ placeIds: [S.placeDraft] }, ['/placeIds/0 reference_not_found']],
    [{ placeIds: [S.placeCamp, S.placeCafe] }, ['/placeIds/1 reference_not_found']],
    [{ placeIds: [S.placeBungalow] }, ['/placeIds/0 invariant']],
    [{ closesAt: new Date(Date.now() - 60_000).toISOString() }, ['/closesAt min']],
    [{ closesAt: new Date(Date.now() + 5 * 86_400_000).toISOString() }, ['/closesAt max']],
    [{ winner: true }, ['/winner unknown_field']],
  ];
  for (const [patch, want] of bad) {
    const res = await open(p.org, p.trip.id, { ...input, ...patch });
    assert.deepEqual([res.status, errorsOf(res.body)], [422, want], JSON.stringify(patch));
  }
  const stale = await open(p.org, p.trip.id, { ...input, tripVersion: p.version - 1 });
  assert.deepEqual([stale.status, codeOf(stale.body)], [409, 'version-conflict']);
  assert.equal((await getTrip(p.org, p.trip.id)).status, 'decided', 'reddedilen istek kararı açmaz');

  await asOwner("UPDATE trips.trip_booking SET status = 'deposit_paid' WHERE decision_id = $1", [p.decisionId]);
  // Aynı anda iki istek: biri kazanır, ikinci oylama açılmaz (BUS-02).
  const both = await Promise.all([open(p.org, p.trip.id, input), open(p.org, p.trip.id, input)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], JSON.stringify(both.map((r) => r.body)));
  const done = both.find((r) => r.status === 201) as Res<Opened>;
  assert.equal(done.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/BackupPollResult', done.body), []);
  const { poll, trip } = done.body;
  assert.deepEqual([trip.status, trip.currentDecisionId, trip.natureAlerts], ['planning', null, []]);
  assert.deepEqual([poll.type, poll.status, poll.backup], ['plan', 'open', { decisionId: p.decisionId, reason: 'weather' }]);
  assert.deepEqual(poll.options.map((o) => o.planSnapshot?.placeId).sort(), [S.placeBungalow, S.placeCamp].sort());
  const left = Date.parse(poll.closesAt ?? '') - Date.now();
  assert.ok(left > 23.9 * 3_600_000 && left <= 24 * 3_600_000, 'son tarih 24 saat');
  // Kart bozulan günlerle hesaplanır: bungalovda hava uyarılı.
  assert.equal(poll.options.find((o) => o.planSnapshot?.placeId === S.placeBungalow)?.planSnapshot?.weather?.days[0]?.date, localDay(3));

  assert.deepEqual((await events(p.trip.id, 'poll.opened')).map((e) => e.payload).filter((x) => x.pollId === poll.id), [{ tripId: p.trip.id, pollId: poll.id, pollType: 'plan', backupReason: 'weather' }]);
  assert.deepEqual(await events(p.trip.id, 'trip.reopened'), [], 'üyeye iki bildirim gitmez');
  const [old] = (await history(p.deniz, p.trip.id)).body.items;
  assert.deepEqual([old?.id, old?.supersedeReason], [p.decisionId, 'Plan günlerinde hava bozuyor; aynı günler için B planı oylanıyor.']);
  const moves = await asOwner<{ from_status: string; to_status: string }>('SELECT from_status, to_status FROM trips.trip_status_transition WHERE trip_id = $1 ORDER BY id DESC LIMIT 1', [p.trip.id]);
  assert.deepEqual(moves, [{ from_status: 'decided', to_status: 'planning' }]);

  // Üye oy verir; organizatör aynı günlerle eski tesisi yeniden kilitler: rezervasyonun durumu kaybolmaz.
  const kept = poll.options.find((o) => o.planSnapshot?.placeId === S.placeBungalow)?.id;
  assert.equal((await vote(p.deniz, p.trip.id, poll.id, { rankings: [{ optionId: kept, rank: 1 }] })).status, 200);
  const again = await lock(p.org, p.trip.id, { dateOptionId: p.dateOption, planOptionId: kept, tripVersion: (await getTrip(p.org, p.trip.id)).version });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.deepEqual([again.body.decision.sequence, again.body.trip.booking?.status], [2, 'deposit_paid']);
});

test('nedensiz B planı gerekçe ister; gezi günü başladıysa açılmaz; yayından kalkan tesis oylamaya girmez', async () => {
  const p = await decided('neden', S.placeGlamping, 6, 7);
  const input = { tripVersion: p.version, placeIds: [S.placeCamp] };
  const missing = await open(p.org, p.trip.id, input);
  assert.deepEqual([missing.status, errorsOf(missing.body)], [422, ['/reason required']]);
  const ok = await open(p.org, p.trip.id, { ...input, reason: '  Tesis aradı, tarih değişmiş.  ' });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.poll.backup?.reason, 'other');
  assert.equal((await history(p.org, p.trip.id)).body.items[0]?.supersedeReason, 'Tesis aradı, tarih değişmiş.');

  const now = await decided('bugun', S.placeBungalow, 0, 1);
  const late = await open(now.org, now.trip.id, { tripVersion: now.version, placeIds: [S.placeCamp], reason: 'Yağmur var.' });
  assert.deepEqual([late.status, codeOf(late.body)], [409, 'invalid-state']);

  const gone = await decided('kalkti', S.placeGlamping, 6, 7);
  await asOwner("UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'ops' WHERE id = $1", [S.placeGlamping]);
  try {
    const res = await backup(gone.org, gone.trip.id);
    // Kimse çıkış noktası girmedi: yakınlık bilinmiyor, öneri boş.
    assert.deepEqual([res.body.reasons, res.body.current.listed, res.body.candidates], [['place_unlisted'], false, []]);
    const opened = await open(gone.org, gone.trip.id, { tripVersion: gone.version, placeIds: [S.placeCamp] });
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    assert.deepEqual([opened.body.poll.backup?.reason, opened.body.poll.options.map((o) => o.planSnapshot?.placeId)], ['place_unlisted', [S.placeCamp]]);
  } finally {
    await asOwner("UPDATE catalog.place SET status = 'published', suspended_at = NULL, suspension_reason = NULL WHERE id = $1", [S.placeGlamping]);
  }
});

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  // Karardaki bungalovun hücresinde 3. gün fırtına ve 60 km/sa rüzgâr; öteki hücreler sakin.
  stub.special.set('40.7,30.3', [{ lead: 3, code: 95, precipMm: 3, windKmh: 60 }]);
  useTestEnv({
    WEATHER_PROVIDER: 'open_meteo',
    OPEN_METEO_BASE_URL: await stub.start(),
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
  await stub.close();
  await asOwner(
    `DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`,
    [`backup.%.${run}@example.test`],
  );
});
