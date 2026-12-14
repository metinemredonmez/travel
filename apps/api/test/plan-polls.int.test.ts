// Plan oylaması uçtan uca (GRP-07 AC1–AC3, AC5; PRD §6.2; 43-openapi createPoll, addPollOption, putMyVotes;
// AZ-04, API-02, BUS-02, INP-01). Gerçek PostgreSQL + Valkey ve sentetik katalog; dışarıya istek yok.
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
type Option = Schemas['PollOption'];
type Search = Schemas['RadarSearch'];
type Plan = Schemas['PlanSuggestion'];
type Trip = Schemas['Trip'];
type Created = Schemas['TripInviteCreated'];
type Join = Schemas['JoinResult'];
type Member = Schemas['TripMember'];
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

/** Tarayıcı benzeri istemci: çerez kavanozu ve (kullanıcıysa) hesap kimliği. */
interface Client {
  jar: Map<string, string>;
  userId?: string;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
  setCookies: string[];
}

const browser = (): Client => ({ jar: new Map() });

async function newUser(label: string, displayName: string | null = null): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
    [`plan-polls.${label}.${run}@example.test`, displayName],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { userId: u.id, jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, csrf]]) };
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

async function call<T>(
  method: string,
  path: string,
  client: Client | null,
  body?: unknown,
  extra: Record<string, string> = {},
  opts: { csrf?: boolean } = {},
): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (client && client.jar.size > 0) {
    headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const csrf = client.jar.get(CSRF_COOKIE);
    if (method !== 'GET' && csrf !== undefined && opts.csrf !== false) headers[CSRF_HEADER] = csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const setCookies = res.headers.getSetCookie();
  if (client) absorb(client, setCookies);
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers, setCookies };
}

const key = (): string => `k-${uuidv7()}`;
const join = (client: Client | null, token: string, body: Record<string, unknown>, idemKey = key()) =>
  call<Join>('POST', `/v1/invites/${token}/join`, client, body, { 'idempotency-key': idemKey });
const guestBody = (displayName = 'Mert', extra: Record<string, unknown> = {}) => ({ displayName, privacyNoticeVersion: notice, ...extra });

async function newTrip(owner: Client, title = 'İğneada kampı'): Promise<Trip> {
  const r = await call<Trip>('POST', '/v1/trips', owner, { title }, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

async function invited(owner: Client, tripId: string, body: unknown = {}): Promise<Created> {
  const r = await call<Created>('POST', `/v1/trips/${tripId}/invites`, owner, body, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

async function joinedAsGuest(token: string, name = 'Mert'): Promise<{ client: Client; result: Join }> {
  const client = browser();
  const r = await join(client, token, guestBody(name));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { client, result: r.body };
}


const errorsOf = (b: unknown) => ((b as ProblemBody).errors ?? []).map((e) => `${e.pointer} ${e.code}`);
const codeOf = (b: unknown) => (b as ProblemBody).code;
const rsvp = (client: Client, tripId: string, body: unknown) => call<Member>('PUT', `/v1/trips/${tripId}/members/me/rsvp`, client, body);

async function setConstraints(client: Client, tripId: string, body: Record<string, unknown>): Promise<void> {
  const r = await call<Member>('PUT', `/v1/trips/${tripId}/members/me/constraints`, client, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

/** Plan, organizatör, bir kayıtlı üye ve bir misafir. */
async function party(tag: string): Promise<{ trip: Trip; org: Client; deniz: Client; guest: Client }> {
  const org = await newUser(`${tag}-org`, 'Ece');
  const deniz = await newUser(`${tag}-deniz`, 'Deniz');
  const trip = await newTrip(org);
  const inv = await invited(org, trip.id, { maxUses: 10 });
  const g = await joinedAsGuest(inv.token, 'Mert');
  const d = await join(deniz, inv.token, { privacyNoticeVersion: notice });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  return { trip, org, deniz, guest: g.client };
}

const create = (client: Client, tripId: string, body: unknown, extra: Record<string, string> = {}) =>
  call<Poll & ProblemBody>('POST', `/v1/trips/${tripId}/polls`, client, body, extra);
const addOption = (client: Client, tripId: string, pollId: string, body: unknown, extra: Record<string, string> = {}) =>
  call<Option & ProblemBody>('POST', `/v1/trips/${tripId}/polls/${pollId}/options`, client, body, extra);
const list = (client: Client, tripId: string) => call<{ items: Poll[] } & ProblemBody>('GET', `/v1/trips/${tripId}/polls`, client);
const vote = (client: Client, tripId: string, pollId: string, body: unknown) =>
  call<Poll & ProblemBody>('PUT', `/v1/trips/${tripId}/polls/${pollId}/votes/me`, client, body);
const groupRadar = (client: Client, tripId: string) =>
  call<Search & ProblemBody>('POST', `/v1/trips/${tripId}/radar`, client, { timeWindow: { preset: 'next_weekend' }, stay: { type: 'overnight', nights: 1 }, limit: 8 });

/** Kullanıcının kendi Radar araması (form; GRP-07 AC1 plan kaynağı). */
async function ownSearch(client: Client): Promise<Search> {
  const r = await call<Search>('POST', '/v1/radar/searches', client, {
    timeWindow: { preset: 'next_weekend' },
    origin: { lat: 40.99, lon: 29.03 },
    maxDriveMinutes: 180,
    party: { adults: 2 },
    stay: { type: 'overnight', nights: 1 },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.plans.length > 0, 'sentetik katalogda plan yok');
  return r.body;
}

function pollValid(p: Poll): void {
  assert.deepEqual(validate('#/components/schemas/Poll', p), [], JSON.stringify(p).slice(0, 2000));
}

/** Yerel (Europe/Istanbul) takvimde bugünden `days` gün sonrası. */
function localDay(days: number): string {
  return new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

const anchorOf = (p: Plan) => p.accommodation?.place.id ?? p.activities[0]?.place.id;
const byPlace = (p: Poll, placeId: string) => p.options.find((o) => o.planSnapshot?.placeId === placeId);
const codes = (o: Option | undefined) => (o?.warnings ?? []).map((w) => w.code);

test('plan oylaması (AC1–AC3, AC5): tesis ve grup araması planı; kart grubun katılımcılarıyla; çelişki uyarısı yalnız sayı; puanla sıralama', async () => {
  const { trip, org, deniz, guest } = await party('cards');
  await rsvp(deniz, trip.id, { rsvp: 'going', pets: { count: 1, size: 'small' } });
  await rsvp(guest, trip.id, { rsvp: 'going' });
  await setConstraints(org, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 180 });
  await setConstraints(deniz, trip.id, { origin: { districtId: S.districtBesiktas }, maxDriveMinutes: 240 });
  // Grup araması kısıtlar daralmadan; kamp planı kaynak olur.
  const s = await groupRadar(org, trip.id);
  assert.equal(s.status, 201, JSON.stringify(s.body));
  const camp = s.body.plans.find((p) => anchorOf(p) === S.placeCamp);
  assert.ok(camp, JSON.stringify(s.body.plans.map(anchorOf)));
  // Organizatörün menzili daralır ve evcil hayvan dostu yer şart olur (hayvanı yok); Deniz'in bütçesi sıkı ve düşük.
  await setConstraints(org, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 30, requiredTags: ['pet_friendly'] });
  await setConstraints(deniz, trip.id, { origin: { districtId: S.districtBesiktas }, maxDriveMinutes: 240, budgetPerPersonKurus: 10_000, budgetMode: 'strict' });
  const dates = await create(org, trip.id, { type: 'date', options: [{ startDate: localDay(5), endDate: localDay(6) }] });
  assert.equal(dates.status, 201, JSON.stringify(dates.body));

  const r = await create(org, trip.id, {
    type: 'plan',
    options: [{ placeId: S.placeBungalow }, { placeId: S.placeGlamping }, { searchId: s.body.id, planId: camp.id }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  pollValid(r.body);
  const poll = r.body;
  assert.deepEqual([poll.type, poll.status, poll.options.length], ['plan', 'open', 3]);
  const bungalow = byPlace(poll, S.placeBungalow);
  const glamping = byPlace(poll, S.placeGlamping);
  const campOption = byPlace(poll, S.placeCamp);
  assert.ok(bungalow && glamping && campOption);
  assert.deepEqual(
    [bungalow.label, glamping.label, campOption.label],
    ['[TEST] Göl Kenarı Bungalov', '[TEST] Deniz Kenarı Glamping', '[TEST] Orman Kampı'],
  );
  for (const o of poll.options) {
    assert.deepEqual([o.startDate, o.endDate, o.infoChanged], [null, null, false]);
    // Kart: tarih öndeki seçenekten, yol katılımcıların çıkışından (en uzun, 600 sınırlı).
    assert.ok(o.planSnapshot?.weather, 'seçili tarihler için hava özeti');
    assert.ok((o.planSnapshot?.longestDriveMinutes ?? -1) > 30, JSON.stringify(o.planSnapshot));
  }
  assert.equal(bungalow.planSnapshot?.licenseNumber, 'SYN-000001');
  assert.equal(campOption.planSnapshot?.licenseNumber, 'SYN-000002');
  // Kişi başı: "Geliyorum" diyen 3 kişi; kamp tek çadır alanı (44.400 TL ÷ 3).
  assert.deepEqual(campOption.planSnapshot?.perPerson, { minKurus: 14_800, maxKurus: 14_800, currency: 'TRY' });
  assert.ok((bungalow.planSnapshot?.perPerson?.minKurus ?? 0) > 0, JSON.stringify(bungalow.planSnapshot?.perPerson));

  // AC5: çelişki ekleme engellemez; yalnız kod, etiket ve sayı.
  assert.deepEqual(codes(bungalow), ['range', 'budget'], JSON.stringify(bungalow.warnings));
  assert.deepEqual(
    bungalow.warnings.map((w) => [w.memberCount, w.message]),
    [
      [1, 'Menzil dışında: 1 üye'],
      [1, 'Sıkı bütçeyi aşıyor: 1 üye'],
    ],
  );
  assert.deepEqual(codes(campOption), ['range', 'budget'], JSON.stringify(campOption.warnings));
  const g: string[] = codes(glamping);
  for (const c of ['pets', 'tag', 'range', 'closed']) assert.ok(g.includes(c), `${c}: ${JSON.stringify(glamping.warnings)}`);
  assert.deepEqual(glamping.warnings.find((w) => w.code === 'pets'), {
    code: 'pets',
    tag: null,
    memberCount: 1,
    message: 'Evcil hayvanı kabul etmiyor: 1 üye',
  });
  assert.deepEqual(glamping.warnings.find((w) => w.code === 'tag'), {
    code: 'tag',
    tag: 'pet_friendly',
    memberCount: 1,
    message: '"evcil hayvan kabul" şartı karşılanmıyor: 1 üye',
  });
  assert.deepEqual(glamping.warnings.find((w) => w.code === 'closed'), { code: 'closed', tag: null, memberCount: null, message: 'Seçili tarihlerde kapalı' });
  // Gizlilik (API-02): üye adı, ilçesi ve bütçe tutarı yanıtta yok.
  const raw = JSON.stringify(poll.options);
  for (const secret of ['Kadıköy', 'Beşiktaş', 'Mert', '10000', 'cellStored', 'budgetPerPersonKurus', deniz.userId ?? '-']) {
    assert.ok(!raw.includes(secret), `yanıtta "${secret}" olmamalı`);
  }
  // Kaynak plan önerisi saklanır (api okuyamaz); kart grubun ölçüsüyle yeniden hesaplanır.
  const [src] = await asOwner<{ source: string | null; taken: Date | null }>(
    'SELECT source_plan_suggestion_id AS source, snapshot_taken_at AS taken FROM trips.poll_option WHERE id = $1',
    [campOption.id],
  );
  assert.equal(src?.source, camp.id);
  assert.ok(src?.taken instanceof Date);

  // AC3: en çok 3 sıralama (3/2/1 puan); sonuç puana göre.
  const o1 = await vote(org, trip.id, poll.id, { rankings: [{ optionId: campOption.id, rank: 1 }, { optionId: bungalow.id, rank: 2 }] });
  assert.equal(o1.status, 200, JSON.stringify(o1.body));
  const o2 = await vote(deniz, trip.id, poll.id, { rankings: [{ optionId: bungalow.id, rank: 1 }] });
  assert.equal(o2.status, 200, JSON.stringify(o2.body));
  pollValid(o2.body);
  assert.deepEqual(
    o2.body.results.map((x) => [x.optionId, x.rank, x.points, x.firstChoices]),
    [
      [bungalow.id, 1, 5, 1],
      [campOption.id, 2, 3, 1],
      [glamping.id, 3, 0, 0],
    ],
  );
  // Planda tek açık plan oylaması.
  const again = await create(org, trip.id, { type: 'plan', options: [{ placeId: S.placeAtv }] });
  assert.deepEqual([again.status, codeOf(again.body)], [409, 'invalid-state']);
});

test('seçenek ekleme (AC1, AZ-04): kendi araması ve planın grup araması kaynak; başkasınınki, yayında olmayan ve yeme-içme 422; tekrar ve tür uyumsuzluğu', async () => {
  const { trip, org, deniz, guest } = await party('add');
  await setConstraints(org, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 180 });
  // Tarih yoksa kartta maliyet ve hava yok; yol yine hesaplanır.
  const r = await create(org, trip.id, { type: 'plan', options: [{ placeId: S.placeAtv }] }, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  pollValid(r.body);
  const atv = r.body.options[0];
  assert.deepEqual([atv?.label, atv?.planSnapshot?.perPerson, atv?.planSnapshot?.weather, atv?.planSnapshot?.licenseNumber], ['[TEST] ATV Parkuru', null, null, null]);
  assert.ok((atv?.planSnapshot?.longestDriveMinutes ?? -1) > 0);
  const pollId = r.body.id;

  // Kendi araması: plan kaynağı; idempotent tekrar aynı seçeneği döner.
  const own = await ownSearch(org);
  const ownPlan = own.plans[0] as Plan;
  const idem = key();
  const added = await addOption(org, trip.id, pollId, { searchId: own.id, planId: ownPlan.id }, { 'idempotency-key': idem });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.deepEqual(validate('#/components/schemas/PollOption', added.body), []);
  assert.equal(added.body.planSnapshot?.placeId, anchorOf(ownPlan));
  const replay = await addOption(org, trip.id, pollId, { searchId: own.id, planId: ownPlan.id }, { 'idempotency-key': idem });
  assert.deepEqual([replay.status, replay.headers.get('idempotent-replayed'), replay.body.id], [201, 'true', added.body.id]);
  // Aynı tesis ikinci kez eklenmez (başka kaynaktan da).
  const dup = await addOption(org, trip.id, pollId, { placeId: anchorOf(ownPlan) });
  assert.deepEqual([dup.status, errorsOf(dup.body)], [422, [' invariant']]);

  // Bu planın grup araması kaynak olur; başka planınki ve başkasının kullanıcı araması olmaz (AZ-04).
  const group = await groupRadar(org, trip.id);
  assert.equal(group.status, 201, JSON.stringify(group.body));
  const other = await party('add-other');
  await setConstraints(other.org, other.trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 180 });
  const foreign = await groupRadar(other.org, other.trip.id);
  assert.equal(foreign.status, 201, JSON.stringify(foreign.body));
  const denizSearch = await ownSearch(deniz);
  const refs: [unknown, string][] = [
    [{ searchId: foreign.body.id, planId: (foreign.body.plans[0] as Plan).id }, '/searchId reference_not_found'],
    [{ searchId: denizSearch.id, planId: (denizSearch.plans[0] as Plan).id }, '/searchId reference_not_found'],
    [{ searchId: own.id, planId: (denizSearch.plans[0] as Plan).id }, '/searchId reference_not_found'],
    [{ searchId: uuidv7(), planId: uuidv7() }, '/searchId reference_not_found'],
    [{ placeId: S.placeDraft }, '/placeId reference_not_found'],
    [{ placeId: S.placeCafe }, '/placeId reference_not_found'],
    [{ placeId: uuidv7() }, '/placeId reference_not_found'],
    [{ startDate: localDay(5), endDate: localDay(6) }, ' unsupported_combination'],
  ];
  for (const [b, want] of refs) {
    const bad = await addOption(org, trip.id, pollId, b);
    assert.deepEqual([bad.status, errorsOf(bad.body)], [422, [want]], JSON.stringify(b));
  }
  const fromGroup = group.body.plans.find((p) => anchorOf(p) !== anchorOf(ownPlan));
  assert.ok(fromGroup, JSON.stringify(group.body.plans.map(anchorOf)));
  const g = await addOption(org, trip.id, pollId, { searchId: group.body.id, planId: fromGroup.id });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  // Üye ve misafir yalnız plan ayarı açıksa ekler.
  const denied = await addOption(guest, trip.id, pollId, { placeId: S.placeTrail });
  assert.deepEqual([denied.status, codeOf(denied.body)], [403, 'forbidden']);
  const t = await call<Trip>('GET', `/v1/trips/${trip.id}`, org);
  assert.equal((await call('PATCH', `/v1/trips/${trip.id}`, org, { settings: { membersCanAddOptions: true }, version: t.body.version })).status, 200);
  const trail = await addOption(guest, trip.id, pollId, { placeId: S.placeTrail });
  assert.equal(trail.status, 201, JSON.stringify(trail.body));

  // Tarih oylamasına tesis eklenmez; açılışta da tür uyumu, sınır ve tekrar denetlenir.
  const datePoll = await create(org, trip.id, { type: 'date', options: [{ startDate: localDay(5), endDate: localDay(6) }] });
  assert.equal(datePoll.status, 201);
  const wrong = await addOption(org, trip.id, datePoll.body.id, { placeId: S.placeTrail });
  assert.deepEqual([wrong.status, errorsOf(wrong.body)], [422, [' unsupported_combination']]);
  const fresh = await party('add-fresh');
  const nine = Array.from({ length: 9 }, () => ({ placeId: S.placeTrail }));
  const cases: [unknown, string[]][] = [
    [{ type: 'plan', options: [] }, ['/options min']],
    [{ type: 'plan', options: nine }, ['/options max']],
    [{ type: 'plan', options: [{ placeId: S.placeTrail }, { placeId: S.placeTrail }] }, ['/options/1 invariant']],
    [{ type: 'plan', options: [{ placeId: S.placeTrail }, { placeId: S.placeCafe }] }, ['/options/1/placeId reference_not_found']],
  ];
  for (const [b, want] of cases) {
    const bad = await create(fresh.org, fresh.trip.id, b);
    assert.deepEqual([bad.status, errorsOf(bad.body)], [422, want], JSON.stringify(b).slice(0, 200));
  }
  const [count] = await asOwner<{ n: string }>("SELECT count(*)::text AS n FROM trips.poll WHERE trip_id = $1 AND type = 'plan'", [fresh.trip.id]);
  assert.equal(count?.n, '0', 'reddedilen açılış kayıt bırakmaz');
});

test('bilgiler değişti (AC4): öndeki tarih ya da kişi sayısı değişince kart okunurken yenilenir; oylar korunur, rozet yanar; ilk kart rozetsiz', async () => {
  const { trip, org, deniz, guest } = await party('info');
  await rsvp(deniz, trip.id, { rsvp: 'going' });
  await rsvp(guest, trip.id, { rsvp: 'going' });
  await setConstraints(org, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 180 });
  const dates = await create(org, trip.id, {
    type: 'date',
    options: [
      { startDate: localDay(5), endDate: localDay(6) },
      { startDate: localDay(12), endDate: localDay(14) },
    ],
  });
  assert.equal(dates.status, 201, JSON.stringify(dates.body));
  const short = dates.body.options.find((o) => o.startDate === localDay(5));
  const long = dates.body.options.find((o) => o.startDate === localDay(12));
  assert.ok(short && long);
  const r = await create(org, trip.id, { type: 'plan', options: [{ placeId: S.placeCamp }, { placeId: S.placeAtv }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const pollId = r.body.id;
  const camp = byPlace(r.body, S.placeCamp);
  assert.ok(camp);
  // Bir gece, "Geliyorum" 3 kişi: tek çadır alanı 44.400 ÷ 3.
  assert.deepEqual([camp.planSnapshot?.perPerson?.minKurus, camp.infoChanged], [14_800, false]);
  assert.equal((await vote(deniz, trip.id, pollId, { rankings: [{ optionId: camp.id, rank: 1 }] })).status, 200);
  const takenAt = async () => {
    const [row] = await asOwner<{ taken: Date; changed: Date | null }>(
      'SELECT snapshot_taken_at AS taken, info_changed_at AS changed FROM trips.poll_option WHERE id = $1',
      [camp.id],
    );
    return row;
  };
  const before0 = await takenAt();
  const planOf = (b: { items: Poll[] }) => b.items.find((p) => p.id === pollId) as Poll;

  // Bağlam değişmeden okuma kartı yeniden yazmaz.
  const l0 = await list(guest, trip.id);
  assert.equal(l0.status, 200, JSON.stringify(l0.body));
  assert.equal(byPlace(planOf(l0.body), S.placeCamp)?.infoChanged, false);
  assert.deepEqual(await takenAt(), before0);

  // Öndeki tarih değişir (kısa aralığa "Uygun değil"): kart iki geceyle yeniden hesaplanır, oy kalır, rozet yanar.
  const dv = await vote(org, trip.id, dates.body.id, { votes: [{ optionId: short.id, value: 'no' }, { optionId: long.id, value: 'yes' }] });
  assert.equal(dv.status, 200, JSON.stringify(dv.body));
  assert.equal(dv.body.results[0]?.optionId, long.id);
  const l1 = await list(guest, trip.id);
  assert.equal(l1.status, 200);
  for (const p of l1.body.items) pollValid(p);
  const plan1 = planOf(l1.body);
  const camp1 = byPlace(plan1, S.placeCamp);
  assert.deepEqual([camp1?.infoChanged, camp1?.planSnapshot?.perPerson?.minKurus], [true, 29_600]);
  assert.deepEqual(plan1.results.map((x) => [x.optionId, x.points]).filter(([id]) => id === camp.id), [[camp.id, 3]]);
  assert.ok(!JSON.stringify(plan1).includes('basis'), 'bağlam izi yanıta girmez');
  const after1 = await takenAt();
  assert.ok(after1 && before0 && after1.taken > before0.taken && after1.changed !== null);
  // İkinci okuma yeniden hesaplamaz.
  await list(org, trip.id);
  assert.deepEqual(await takenAt(), after1);

  // Kişi sayısı değişir: misafir gelemiyor → 2 kişi.
  await rsvp(guest, trip.id, { rsvp: 'not_going' });
  const l2 = await list(org, trip.id);
  assert.equal(byPlace(planOf(l2.body), S.placeCamp)?.planSnapshot?.perPerson?.minKurus, 44_400);

  // İzi olmayan kart (Radar'dan plan açılışındaki ilk kart gibi) rozetsiz yenilenir.
  await asOwner(
    "UPDATE trips.poll_option SET plan_snapshot = plan_snapshot - 'basis', info_changed_at = NULL WHERE poll_id = $1",
    [pollId],
  );
  const l3 = await list(org, trip.id);
  for (const o of planOf(l3.body).options) assert.equal(o.infoChanged, false, o.label);
  const [stored] = await asOwner<{ has: boolean }>("SELECT bool_and(plan_snapshot ? 'basis') AS has FROM trips.poll_option WHERE poll_id = $1", [pollId]);
  assert.equal(stored?.has, true);

  // Kapanan oylamanın kartı yenilenmez.
  const cur = planOf(l3.body);
  assert.equal((await call('PATCH', `/v1/trips/${trip.id}/polls/${pollId}`, org, { status: 'closed', version: cur.version })).status, 200);
  await rsvp(guest, trip.id, { rsvp: 'going' });
  const frozen = await takenAt();
  await list(org, trip.id);
  assert.deepEqual(await takenAt(), frozen);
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
      radar: [{ limit: 200, windowSeconds: 60 }],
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
    `DELETE FROM radar.radar_search WHERE source = 'group' AND trip_id IN (SELECT id FROM trips.trip WHERE created_by_user_id IN
       (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1))`,
    [`plan-polls.%.${run}@example.test`],
  );
  await asOwner(
    `DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`,
    [`plan-polls.%.${run}@example.test`],
  );
});
