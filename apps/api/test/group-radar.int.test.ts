// Grup radarı uçtan uca (GRP-05 AC3–AC7; PRD §4.3; 43-openapi runGroupRadar, getRadarSearch, getRadarPlan;
// AZ-01, AZ-02, API-02, INP-01, RES-01, WEB-03).
// Gerçek PostgreSQL + Valkey, sentetik katalog; rotalama yaklaşık (kuş uçuşu), hava yok: dışarıya istek yok.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { cellFromPoint } from '../src/modules/geo/cells.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { RadarNarrationSource } from '../src/modules/radar/index.js';
import { type Principal, SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Search = Schemas['RadarSearch'];
type Plan = Schemas['PlanSuggestion'];

type Trip = Schemas['Trip'];
type Created = Schemas['TripInviteCreated'];
type Join = Schemas['JoinResult'];
type Member = Schemas['TripMember'];
interface ProblemBody {
  code: string;
  status: number;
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
    [`group-radar.${label}.${run}@example.test`, displayName],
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
const rsvp = (client: Client | null, tripId: string, body: unknown, opts: { csrf?: boolean } = {}) =>
  call<Member>('PUT', `/v1/trips/${tripId}/members/me/rsvp`, client, body, {}, opts);

/** Plan, organizatör, bir kayıtlı üye ve bir misafir. */
async function party(
  tag: string,
): Promise<{ trip: Trip; org: Client; deniz: Client; denizId: string; guest: Client; guestId: string; token: string }> {
  const org = await newUser(`${tag}-org`, 'Ece');
  const deniz = await newUser(`${tag}-deniz`, 'Deniz');
  const trip = await newTrip(org);
  const inv = await invited(org, trip.id, { maxUses: 10 });
  const g = await joinedAsGuest(inv.token, 'Mert');
  const d = await join(deniz, inv.token, { privacyNoticeVersion: notice });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  return { trip, org, deniz, denizId: d.body.memberId, guest: g.client, guestId: g.result.memberId, token: inv.token };
}


const radar = (client: Client | null, tripId: string, body: unknown, opts: { csrf?: boolean } = {}) =>
  call<Search & ProblemBody>('POST', `/v1/trips/${tripId}/radar`, client, body, {}, opts);
const constraints = (client: Client, tripId: string, body: unknown) =>
  call<Member>('PUT', `/v1/trips/${tripId}/members/me/constraints`, client, body);
const readSearch = (client: Client | null, id: string) => call<Search & ProblemBody>('GET', `/v1/radar/searches/${id}`, client);

async function setConstraints(client: Client, tripId: string, body: Record<string, unknown>): Promise<void> {
  const r = await constraints(client, tripId, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

function searchValid(s: Search): void {
  assert.deepEqual(validate('#/components/schemas/RadarSearch', s), [], JSON.stringify(s).slice(0, 2000));
}

const overnight = { timeWindow: { preset: 'next_weekend' }, stay: { type: 'overnight', nights: 1 }, limit: 8 };
const anchorOf = (p: Plan) => p.accommodation?.place.id ?? p.activities[0]?.place.id;
const codes = (p: Plan) => p.warnings.map((w) => w.code);

/** Yerel (Europe/Istanbul) takvimde bugünden `days` gün sonrası. */
function localDay(days: number): string {
  return new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

/** Bu planın tarih oylamasına seçenek ekler (oylama dilimi GRP-06 gelene kadar doğrudan). */
async function dateOption(tripId: string, startDays: number, endDays: number): Promise<string> {
  const [m] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [tripId]);
  let [poll] = await asOwner<{ id: string }>("SELECT id FROM trips.poll WHERE trip_id = $1 AND type = 'date' AND status = 'open'", [tripId]);
  if (!poll) {
    [poll] = await asOwner<{ id: string }>(
      "INSERT INTO trips.poll (id, trip_id, type, created_by_member_id) VALUES (uuidv7(), $1, 'date', $2) RETURNING id",
      [tripId, m?.id],
    );
  }
  const [o] = await asOwner<{ id: string }>(
    `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
     VALUES ($1, $2, 'date', $3::date, $4::date, $5) RETURNING id`,
    [poll?.id, tripId, localDay(startDays), localDay(endDays), m?.id],
  );
  return o?.id ?? '';
}

test('herkese uyan (AC3, AC6): menzil herkese sert filtre; katılımcılar going/maybe + organizatör; özet yalnız sayılar; okuma yalnız üyelere', async () => {
  const { trip, org, deniz, denizId, guest } = await party('all');
  const ada = await newUser('all-ada', 'Ada');
  const inv = await invited(org, trip.id, { maxUses: 5 });
  assert.equal((await join(ada, inv.token, { privacyNoticeVersion: notice })).status, 201);
  await rsvp(deniz, trip.id, { rsvp: 'maybe' });
  await rsvp(guest, trip.id, { rsvp: 'going' });
  await rsvp(ada, trip.id, { rsvp: 'not_going' });
  await setConstraints(org, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 120, requiredTags: [] });
  await setConstraints(deniz, trip.id, { origin: { districtId: S.districtBesiktas }, maxDriveMinutes: 150 });
  // Gelmeyen üyenin dar menzili sonucu etkilemez.
  await setConstraints(ada, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 30 });

  const r = await radar(guest, trip.id, overnight);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  searchValid(r.body);
  const s = r.body;
  assert.equal(s.tripId, trip.id);
  assert.deepEqual([s.query.origin, s.query.budget, s.query.maxDriveMinutes, s.query.party], [null, null, 150, { adults: 3, children: 0 }]);
  assert.deepEqual(s.groupSummary, { memberCount: 3, unconstrainedCount: 1, budgetApplied: false, budgetMode: null });
  assert.deepEqual(s.relaxations, []);
  assert.ok(s.plans.length >= 2, JSON.stringify(s.plans.map(anchorOf)));
  assert.ok(s.plans.some((p) => anchorOf(p) === S.placeBungalow));
  for (const p of s.plans) {
    assert.equal(p.memberFit?.fitsAll, true);
    assert.equal(p.memberFit?.outOfRangeCount, 0);
    assert.ok(!codes(p).includes('out_of_range_for_members'));
    assert.ok((p.memberFit?.longestDriveMinutes ?? 0) >= (p.memberFit?.averageDriveMinutes ?? 0));
    assert.equal(p.travel.driveMinutes, p.memberFit?.longestDriveMinutes, 'kart süresi en uzun yol');
    assert.ok(p.travel.driveMinutes <= 150 * 1.2);
  }
  // Gizlilik: çıkış hücresi, üye ilçesi ve kimliği yanıtta yok.
  const kadikoy = cellFromPoint(40.99, 29.03);
  const raw = JSON.stringify(s);
  for (const secret of [kadikoy?.id ?? '-', kadikoy?.stored ?? '-', 'Kadıköy', 'Beşiktaş', 'Deniz', 'Mert', 'Ada', 'memberId']) {
    assert.ok(!raw.includes(secret), `yanıtta "${secret}" olmamalı`);
  }

  // Okuma: planın üyeleri (misafir dahil) aynı kaydı görür; plan dışı ve kimliksiz 404.
  for (const who of [org, deniz, guest]) {
    const again = await readSearch(who, s.id);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    searchValid(again.body);
    assert.deepEqual(again.body.plans.map((p) => [p.id, p.memberFit]), s.plans.map((p) => [p.id, p.memberFit]));
    assert.deepEqual([again.body.tripId, again.body.groupSummary, again.body.query.origin, again.body.query.budget], [trip.id, s.groupSummary, null, null]);
  }
  const first = s.plans[0] as Plan;
  const plan = await call<Plan>('GET', `/v1/radar/searches/${s.id}/plans/${first.id}`, deniz);
  assert.equal(plan.status, 200);
  assert.deepEqual(plan.body.memberFit, first.memberFit);
  const outsider = await newUser('all-out');
  assert.equal((await readSearch(outsider, s.id)).status, 404);
  assert.equal((await readSearch(null, s.id)).status, 404);
  assert.equal((await call('GET', `/v1/radar/searches/${s.id}/plans/${first.id}`, outsider)).status, 404);
  // Anlatım teslim kapısı (D2-04): üye için plan görünür, plan dışı kullanıcı için görünmez.
  const visible = (c: Client) =>
    app.get(RadarNarrationSource).visible({ kind: 'user', userId: c.userId, sessionId: 'x' } as unknown as Principal, s.id, first.id);
  assert.equal(await visible(deniz), true);
  assert.equal(await visible(outsider), false);
  // Ayrılan üye artık göremez; teslim kapısı da kapanır.
  const [dv] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [denizId]);
  assert.equal((await call('DELETE', `/v1/trips/${trip.id}/members/${denizId}?version=${dv?.version}`, deniz)).status, 204);
  assert.equal((await readSearch(deniz, s.id)).status, 404);
  assert.equal(await visible(deniz), false);
  assert.equal(await visible(org), true);

  // Grup planı yeni plana kaynak olamaz (bütçe ve katılım açana kopyalanmaz).
  const fromPlan = await call<ProblemBody>('POST', '/v1/trips', org, { title: 'Kopya', fromPlan: { searchId: s.id, planId: first.id } }, { 'idempotency-key': key() });
  assert.deepEqual([fromPlan.status, errorsOf(fromPlan.body)], [422, ['/fromPlan reference_not_found']]);

  const [row] = await asOwner<{ actor_kind: string; user_id: string | null; origin_cell_id: string | null; adults: number }>(
    'SELECT actor_kind, user_id, origin_cell_id::text, adults FROM radar.radar_search WHERE id = $1',
    [s.id],
  );
  assert.deepEqual(row, { actor_kind: 'guest', user_id: null, origin_cell_id: null, adults: 3 });
});

test('çoğunluk (AC4): kimseye tam uymuyorsa çoğunluğa uyan en çok 3 aday, "X kişi için menzil dışında"; yol değeri en düşüğü de sayar', async () => {
  const { trip, org, deniz, guest } = await party('major');
  await rsvp(deniz, trip.id, { rsvp: 'going' });
  await rsvp(guest, trip.id, { rsvp: 'going' });
  await setConstraints(org, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 120 });
  await setConstraints(deniz, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 120 });
  await setConstraints(guest, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 30 });

  const r = await radar(org, trip.id, overnight);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  searchValid(r.body);
  assert.ok(r.body.plans.length >= 1 && r.body.plans.length <= 3, String(r.body.plans.length));
  for (const p of r.body.plans) {
    assert.deepEqual([p.memberFit?.fitsAll, p.memberFit?.outOfRangeCount], [false, 1]);
    const w = p.warnings.find((x) => x.code === 'out_of_range_for_members');
    assert.deepEqual([w?.severity, w?.message], ['warning', '1 kişi için menzil dışında.']);
    // Bir katılımcının değeri 0: grup değeri 0,5 · ortalama ≤ 0,5 · (2/3).
    assert.ok(p.scoreBreakdown.drive.value <= 0.34, String(p.scoreBreakdown.drive.value));
  }
  // Aynı kişiler geniş menzille: herkese uyar, uyarı yok, yol değeri daha yüksek.
  await setConstraints(guest, trip.id, { maxDriveMinutes: 120 });
  const wide = await radar(org, trip.id, overnight);
  assert.equal(wide.status, 201);
  assert.ok(wide.body.plans.length > 0 && wide.body.plans.every((p) => p.memberFit?.fitsAll === true));
  const same = wide.body.plans.find((p) => anchorOf(p) === anchorOf(r.body.plans[0] as Plan));
  assert.ok(same && same.scoreBreakdown.drive.value > (r.body.plans[0] as Plan).scoreBreakdown.drive.value);
  // Kimseye yetişmeyen menzil: sonuç yok, gevşetme önerisi de yok.
  for (const c of [org, deniz, guest]) await setConstraints(c, trip.id, { maxDriveMinutes: 30 });
  const none = await radar(org, trip.id, overnight);
  assert.equal(none.status, 201);
  assert.deepEqual([none.body.plans, none.body.relaxations], [[], []]);
});

test('bütçe (AC3, AC7, AC2): en düşük sınır, biri sıkıysa sıkı; tutar ve aşım oranı yanıtta yok; kayıtta var', async () => {
  const { trip, org, deniz, guest } = await party('budget');
  await rsvp(deniz, trip.id, { rsvp: 'going' });
  await rsvp(guest, trip.id, { rsvp: 'maybe' });
  await setConstraints(org, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 150, budgetPerPersonKurus: 900_000 });
  await setConstraints(deniz, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 150, budgetPerPersonKurus: 150_000 });
  await setConstraints(guest, trip.id, { maxDriveMinutes: 150, budgetPerPersonKurus: 600_000, budgetMode: 'strict' });

  const r = await radar(deniz, trip.id, overnight);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  searchValid(r.body);
  assert.deepEqual(r.body.groupSummary, { memberCount: 3, unconstrainedCount: 1, budgetApplied: true, budgetMode: 'strict' });
  assert.equal(r.body.query.budget, null);
  assert.ok(!JSON.stringify(r.body).includes('perPersonMaxKurus'));
  for (const p of r.body.plans) {
    // Sıkı bütçe: kişi başı en az tutar sınırı aşan plan yok.
    assert.ok(p.cost.perPerson === null || p.cost.perPerson.minKurus <= 150_000, JSON.stringify(p.cost.perPerson));
    for (const w of p.warnings) assert.ok(!w.message.includes('%'), w.message);
  }
  const [row] = await asOwner<{ budget: string; mode: string; summary: unknown }>(
    'SELECT budget_pp_max_kurus::text AS budget, budget_mode AS mode, group_summary AS summary FROM radar.radar_search WHERE id = $1',
    [r.body.id],
  );
  assert.deepEqual([row?.budget, row?.mode], ['150000', 'strict']);

  // Esnek bütçe: aşan plan kalır, uyarı oransız.
  await setConstraints(guest, trip.id, { maxDriveMinutes: 150, budgetPerPersonKurus: null });
  await setConstraints(deniz, trip.id, { maxDriveMinutes: 150, budgetPerPersonKurus: 150_000, budgetMode: 'flexible' });
  const flex = await radar(deniz, trip.id, overnight);
  assert.equal(flex.status, 201);
  assert.deepEqual(flex.body.groupSummary?.budgetMode, 'flexible');
  const over = flex.body.plans.flatMap((p) => p.warnings).filter((w) => w.code === 'over_budget');
  assert.ok(over.length > 0, 'en az bir plan sınırı aşar');
  assert.ok(over.every((w) => w.message === 'Grubun bütçe sınırının üstünde.'));
});

test('zaman penceresi (AC5): tarih seçeneği 09:00–19:00; yalnız bu planın seçeneği; verilmezse öndeki seçenek, o da yoksa planın tarihleri; ikisi birden olmaz', async () => {
  const { trip, org, guest } = await party('dates');
  await rsvp(guest, trip.id, { rsvp: 'going' });
  await setConstraints(org, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 120 });
  const option = await dateOption(trip.id, 5, 6);
  const r = await radar(guest, trip.id, { dateOptionId: option, stay: { type: 'overnight', nights: 1 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  searchValid(r.body);
  assert.deepEqual(r.body.query.timeWindow, { start: `${localDay(5)}T06:00:00.000Z`, end: `${localDay(6)}T16:00:00.000Z` });

  const other = await party('dates-other');
  const foreign = await dateOption(other.trip.id, 5, 6);
  const far = await dateOption(trip.id, 70, 71);
  const cases: [unknown, string[]][] = [
    [{ dateOptionId: uuidv7() }, ['/dateOptionId reference_not_found']],
    [{ dateOptionId: foreign }, ['/dateOptionId reference_not_found']],
    [{ dateOptionId: far }, ['/dateOptionId max']],
    [{ dateOptionId: option, timeWindow: { preset: 'next_weekend' } }, ['/timeWindow invariant']],
    [{ timeWindow: { preset: 'next_weekend' }, vibe: { tags: [{ tag: 'lakeside', required: true }, { tag: 'lakeside', required: false }] } }, ['/vibe/tags/1/tag invariant']],
  ];
  for (const [body, want] of cases) {
    const bad = await radar(guest, trip.id, body);
    assert.deepEqual([bad.status, errorsOf(bad.body)], [422, want], JSON.stringify(body));
  }
  // Tarih verilmezse oylamada öndeki seçenek (GRP-06 AC3): oy yokken erken tarih; "Uygun değil" alan geriye düşer.
  const lead = await radar(guest, trip.id, { stay: { type: 'overnight', nights: 1 } });
  assert.equal(lead.status, 201, JSON.stringify(lead.body));
  assert.deepEqual(lead.body.query.timeWindow, { start: `${localDay(5)}T06:00:00.000Z`, end: `${localDay(6)}T16:00:00.000Z` });
  const [poll] = await asOwner<{ id: string }>("SELECT poll_id AS id FROM trips.poll_option WHERE id = $1", [option]);
  const [orgMember] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [trip.id]);
  const near = await dateOption(trip.id, 8, 9);
  await asOwner(
    `INSERT INTO trips.vote (option_id, member_id, poll_id, trip_id, poll_type, date_value) VALUES ($1, $2, $3, $4, 'date', 'no')`,
    [option, orgMember?.id, poll?.id, trip.id],
  );
  const moved = await radar(guest, trip.id, { stay: { type: 'overnight', nights: 1 } });
  assert.deepEqual(moved.body.query.timeWindow, { start: `${localDay(8)}T06:00:00.000Z`, end: `${localDay(9)}T16:00:00.000Z` });
  await asOwner("UPDATE trips.poll_option SET removed_at = now() WHERE id = ANY($1::uuid[])", [[option, near]]);
  assert.deepEqual(errorsOf((await radar(guest, trip.id, { dateOptionId: option })).body), ['/dateOptionId reference_not_found']);
  // Öndeki seçenek artık 70. gün: motorun ufku dışında.
  assert.deepEqual(errorsOf((await radar(guest, trip.id, { stay: { type: 'overnight', nights: 1 } })).body), ['/dateOptionId max']);

  // Oylama yoksa planın tarih aralığı (üst sınır hariç); o da yoksa tarih zorunlu.
  const bare = await party('dates-bare');
  await setConstraints(bare.org, bare.trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 120 });
  assert.deepEqual(errorsOf((await radar(bare.org, bare.trip.id, { stay: { type: 'day_trip' } })).body), ['/dateOptionId required']);
  await asOwner("UPDATE trips.trip SET date_window = daterange($2::date, $3::date, '[)') WHERE id = $1", [bare.trip.id, localDay(10), localDay(12)]);
  const fromTrip = await radar(bare.org, bare.trip.id, { stay: { type: 'overnight', nights: 1 } });
  assert.equal(fromTrip.status, 201, JSON.stringify(fromTrip.body));
  assert.deepEqual(fromTrip.body.query.timeWindow, { start: `${localDay(10)}T06:00:00.000Z`, end: `${localDay(11)}T16:00:00.000Z` });
});

test('yetki, durum ve girdi: üye olmayan 404, kimliksiz 401, CSRF 403, kapanan planda 409; çıkış noktası yoksa 422; arama kaydı yazılmaz', async () => {
  const { trip, org, guest } = await party('gate');
  const count = async () => Number((await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM radar.radar_search WHERE trip_id = $1', [trip.id]))[0]?.n);
  // Kimsenin çıkış noktası yok: kök 422.
  await setConstraints(org, trip.id, { maxDriveMinutes: 120 });
  const empty = await radar(org, trip.id, overnight);
  assert.deepEqual([empty.status, errorsOf(empty.body)], [422, [' invariant']]);
  await setConstraints(org, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 120 });

  const stranger = await newUser('gate-stranger');
  assert.equal((await radar(stranger, trip.id, overnight)).status, 404);
  assert.equal((await radar(org, uuidv7(), overnight)).status, 404);
  assert.equal((await radar(org, 'bozuk', overnight)).status, 404);
  assert.equal((await radar(null, trip.id, overnight)).status, 401);
  assert.equal((await radar(guest, trip.id, overnight, { csrf: false })).status, 403);
  for (const body of [{ ...overnight, limit: 2 }, { ...overnight, origin: { districtId: S.districtKadikoy } }, { ...overnight, vibe: { tags: [{ tag: 'nope', required: false }] } }]) {
    assert.equal((await radar(org, trip.id, body)).status, 422, JSON.stringify(body));
  }
  assert.equal((await call('POST', `/v1/trips/${trip.id}/radar?x=1`, org, overnight)).status, 422);
  await asOwner("UPDATE trips.trip SET status = 'cancelled' WHERE id = $1", [trip.id]);
  const closed = await radar(org, trip.id, overnight);
  assert.deepEqual([closed.status, closed.body.code], [409, 'invalid-state']);
  assert.equal(await count(), 0, 'reddedilen isteklerin kaydı yok');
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
  await asOwner('DELETE FROM radar.radar_search WHERE source = $1', ['group']);
  await asOwner(
    `DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`,
    [`group-radar.%.${run}@example.test`],
  );
});

test('silinen plan (Codex 4 D4-02; AZ-01, AZ-02, AZ-04): grup araması, planı, paylaşım oluşturma ve anlatım kapısı silme anında kapanır; temizlik beklenmez', async () => {
  const { trip, org, deniz } = await party('deleted');
  await setConstraints(org, trip.id, { origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 120, requiredTags: [] });
  await setConstraints(deniz, trip.id, { origin: { districtId: S.districtBesiktas }, maxDriveMinutes: 150 });
  const r = await radar(org, trip.id, overnight);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const s = r.body;
  const first = s.plans[0] as Plan;
  const planPath = `/v1/radar/searches/${s.id}/plans/${first.id}`;
  const share = (c: Client) => call<ProblemBody>('POST', `${planPath}/shares`, c, undefined, { 'idempotency-key': key() });
  const visible = (c: Client) =>
    app.get(RadarNarrationSource).visible({ kind: 'user', userId: c.userId, sessionId: 'x' } as unknown as Principal, s.id, first.id);
  const shares = async () =>
    (await asOwner<{ n: number }>('SELECT count(*)::int AS n FROM radar.plan_share WHERE plan_id = $1', [first.id]))[0]?.n;

  // Silmeden önce: üye okur, paylaşır, anlatım kapısı açık.
  assert.equal((await readSearch(deniz, s.id)).status, 200);
  assert.equal((await call('GET', planPath, deniz)).status, 200);
  const shared = await share(deniz);
  assert.equal(shared.status, 201, JSON.stringify(shared.body));
  assert.equal(await shares(), 1);
  assert.equal(await visible(deniz), true);

  const v = (await call<Trip>('GET', `/v1/trips/${trip.id}`, org)).body.version;
  assert.equal((await call('DELETE', `/v1/trips/${trip.id}?version=${v}`, org)).status, 204);

  // Silme commit'inden hemen sonra (temizlik çalışmadan): okuma, plan, paylaşım ve anlatım herkes için kapalı.
  for (const c of [org, deniz]) {
    assert.equal((await readSearch(c, s.id)).status, 404);
    assert.equal((await call('GET', planPath, c)).status, 404);
    assert.equal((await share(c)).status, 404);
    assert.equal(await visible(c), false);
  }
  assert.equal(await shares(), 1, 'yeni paylaşım kopyası yazılmadı');
  const [kept] = await asOwner<{ searches: number; trips: number }>(
    `SELECT (SELECT count(*)::int FROM radar.radar_search WHERE id = $1) AS searches,
            (SELECT count(*)::int FROM trips.trip WHERE id = $2 AND deleted_at IS NOT NULL) AS trips`,
    [s.id, trip.id],
  );
  assert.deepEqual(kept, { searches: 1, trips: 1 }, 'kapanma satır politikasından; kayıtlar temizliğe kadar yerinde');
});
