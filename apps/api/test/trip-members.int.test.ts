// Üye listesi ve RSVP uçtan uca (GRP-04 AC1, AC4; GRP-05 AC2'nin okuma yarısı; PRD §6.2; 43-openapi listMembers,
// putMyRsvp; GRP-14 AC1–AC3: updateMember, removeMember; AZ-01, AZ-02, AZ-04, AZ-05, API-02, BUS-02, INP-01, SES-04,
// WEB-03).
// Gerçek PostgreSQL + Valkey, sentetik katalog; dışarıya istek yok. Her istemci kendi çerez kavanozunu taşır.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { cellFromPoint } from '../src/modules/geo/cells.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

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
    [`members.${label}.${run}@example.test`, displayName],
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
const members = (client: Client | null, tripId: string) => call<{ items: Member[] }>('GET', `/v1/trips/${tripId}/members`, client);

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

function memberValid(m: Member): void {
  assert.deepEqual(validate('#/components/schemas/TripMember', m), [], JSON.stringify(m));
}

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
    [`members.%.${run}@example.test`],
  );
});

test('RSVP: kendi kaydı; alan yoksa değişmez, null temizler; aynı değer sürüm artırmaz; plan sayıları (AC1)', async () => {
  const { trip, org, guest, guestId } = await party('rsvp');
  const maybe = await rsvp(guest, trip.id, { rsvp: 'maybe' });
  assert.equal(maybe.status, 200, JSON.stringify(maybe.body));
  assert.equal(maybe.headers.get('cache-control'), 'private, no-store');
  memberValid(maybe.body);
  assert.deepEqual(
    [maybe.body.id, maybe.body.isMe, maybe.body.isGuest, maybe.body.role, maybe.body.rsvp, maybe.body.pets, maybe.body.carSeats, maybe.body.constraints],
    [guestId, true, true, 'guest', 'maybe', null, null, null],
  );
  assert.deepEqual(maybe.body.constraintsSummary, { districtName: null, maxDriveMinutes: null, hasBudgetConstraint: false, requiredTags: [] });
  const v1 = maybe.body.version;

  const full = await rsvp(guest, trip.id, { rsvp: 'going', pets: { count: 1, size: 'medium' }, carSeats: 3 });
  assert.equal(full.status, 200, JSON.stringify(full.body));
  assert.deepEqual([full.body.rsvp, full.body.pets, full.body.carSeats, full.body.version], ['going', { count: 1, size: 'medium' }, 3, v1 + 1]);

  // Alan yoksa değişmez; değer aynıysa satır yazılmaz, sürüm artmaz.
  const same = await rsvp(guest, trip.id, { rsvp: 'going' });
  assert.deepEqual([same.body.pets, same.body.carSeats, same.body.version], [{ count: 1, size: 'medium' }, 3, v1 + 1]);
  const again = await rsvp(guest, trip.id, { rsvp: 'going', pets: { count: 1, size: 'medium' }, carSeats: 3 });
  assert.equal(again.body.version, v1 + 1, 'aynı PUT tekrarı yan etkisiz');

  // null temizler; sayısı 0 olan evcil hayvanın boyutu saklanmaz; boyut verilmeyebilir.
  const cleared = await rsvp(guest, trip.id, { rsvp: 'going', pets: null, carSeats: null });
  assert.deepEqual([cleared.body.pets, cleared.body.carSeats, cleared.body.version], [null, null, v1 + 2]);
  const zero = await rsvp(guest, trip.id, { rsvp: 'going', pets: { count: 0, size: 'large' }, carSeats: 0 });
  assert.deepEqual([zero.body.pets, zero.body.carSeats, zero.body.version], [null, 0, v1 + 3]);
  const [stored] = await asOwner<{ pets_count: number; pets_size: string | null }>(
    'SELECT pets_count, pets_size FROM trips.trip_member WHERE id = $1',
    [guestId],
  );
  assert.deepEqual(stored, { pets_count: 0, pets_size: null });
  const sizeless = await rsvp(guest, trip.id, { rsvp: 'not_going', pets: { count: 2 } });
  assert.deepEqual([sizeless.body.rsvp, sizeless.body.pets, sizeless.body.carSeats], ['not_going', { count: 2 }, 0]);
  memberValid(sizeless.body);

  // Plan sayıları etkin üyelerden; organizatör oluştururken "geliyorum".
  const t = await call<Trip>('GET', `/v1/trips/${trip.id}`, org);
  assert.deepEqual(t.body.rsvpCounts, { going: 1, maybe: 0, notGoing: 1, pending: 1 });
  const mine = await rsvp(org, trip.id, { rsvp: 'maybe' });
  assert.deepEqual([mine.body.role, mine.body.isGuest, mine.body.rsvp], ['organizer', false, 'maybe']);
  const t2 = await call<Trip>('GET', `/v1/trips/${trip.id}`, guest);
  assert.equal(t2.body.me.rsvp, 'not_going');
  assert.deepEqual(t2.body.rsvpCounts, { going: 0, maybe: 1, notGoing: 1, pending: 1 });
  assert.equal(t2.body.version, t.body.version, 'RSVP plan sürümünü değiştirmez');

  // Aynı kişinin iki cihazı aynı anda yazar: plan kilidi sıraya koyar; iki yazma da sayılır (BUS-02).
  const before = (await rsvp(guest, trip.id, { rsvp: 'going' })).body.version;
  const both = await Promise.all([
    rsvp(guest, trip.id, { rsvp: 'maybe', carSeats: 1 }),
    rsvp(guest, trip.id, { rsvp: 'going', carSeats: 2 }),
  ]);
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  const [row] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [guestId]);
  assert.equal(row?.version, before + 2);
});

test('koltuk özeti (GRP-04 AC4): yalnız "Geliyorum" diyenler; araç, boş koltuk, araçsız ve açık; ayrılan üye düşer', async () => {
  const { trip, org, deniz, denizId, guest } = await party('seats');
  const summary = async (client: Client): Promise<Trip['seatSummary']> => {
    const t = await call<Trip>('GET', `/v1/trips/${trip.id}`, client);
    assert.equal(t.status, 200, JSON.stringify(t.body));
    assert.deepEqual(validate('#/components/schemas/Trip', t.body), []);
    return t.body.seatSummary;
  };
  const ok = async (client: Client, body: unknown): Promise<void> => {
    const r = await rsvp(client, trip.id, body);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };

  // Başlangıç: yalnız organizatör geliyor, araçsız.
  assert.deepEqual(await summary(org), { cars: 0, freeSeats: 0, withoutCar: 1, seatGap: 1 });
  // Deniz 3 boş koltukla geliyor; misafir araçsız geliyor: koltuk yetiyor.
  await ok(deniz, { rsvp: 'going', carSeats: 3 });
  await ok(guest, { rsvp: 'going' });
  assert.deepEqual(await summary(org), { cars: 1, freeSeats: 3, withoutCar: 2, seatGap: 0 });
  // "Belki" diyenin aracı sayılmaz.
  await ok(guest, { rsvp: 'maybe', carSeats: 4 });
  assert.deepEqual(await summary(guest), { cars: 1, freeSeats: 3, withoutCar: 1, seatGap: 0 });
  // Dolu araç (0 boş koltuk) araç sayılır ama koltuk vermez: açık oluşur. Herkes aynı özeti görür.
  await ok(deniz, { rsvp: 'going', carSeats: 0 });
  await ok(guest, { rsvp: 'going', carSeats: null });
  const full = { cars: 1, freeSeats: 0, withoutCar: 2, seatGap: 2 };
  assert.deepEqual(await summary(org), full);
  assert.deepEqual(await summary(deniz), full);
  assert.deepEqual(await summary(guest), full);
  // Plandan çıkarılan üyenin aracı özetten düşer.
  const removed = await removeMember(org, trip.id, denizId, await versionOf(denizId));
  assert.equal(removed.status, 204, JSON.stringify(removed.body));
  assert.deepEqual(await summary(org), { cars: 0, freeSeats: 0, withoutCar: 2, seatGap: 2 });
});

test('liste: rol sırası; başkasının kısıtından yalnız özet; e-posta, hesap kimliği, hücre ve tutar sızmaz (AC4, GRP-05 AC2)', async () => {
  const { trip, org, deniz, denizId, guest, guestId } = await party('list');
  const cell = cellFromPoint(40.99, 29.03);
  assert.ok(cell);
  const orgList = await members(org, trip.id);
  const orgId = orgList.body.items.find((m) => m.isMe)?.id ?? '';
  await asOwner(
    `INSERT INTO trips.member_constraint (member_id, trip_id, origin_cell_id, district_name, max_drive_minutes,
                                          budget_pp_max_kurus, budget_mode, required_tags, preferred_tags)
     VALUES ($1, $2, $3, 'Kadıköy', 120, 345000, 'strict', '{lakeside}', '{quiet}'),
            ($4, $2, NULL, 'Beşiktaş', 180, NULL, NULL, '{}', '{}')`,
    [orgId, trip.id, cell.stored, guestId],
  );
  await rsvp(guest, trip.id, { rsvp: 'going', pets: { count: 1, size: 'small' }, carSeats: 2 });
  await rsvp(deniz, trip.id, { rsvp: 'maybe' });

  const r = await members(org, trip.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Object.keys(r.body), ['items']);
  for (const m of r.body.items) memberValid(m);
  assert.deepEqual(
    r.body.items.map((m) => [m.id, m.role, m.rsvp, m.isMe, m.isGuest]),
    [
      [orgId, 'organizer', 'going', true, false],
      [denizId, 'member', 'maybe', false, false],
      [guestId, 'guest', 'going', false, true],
    ],
  );
  const [me, , g] = r.body.items;
  assert.deepEqual(me?.constraints, {
    origin: { cellId: cell.id, lat: cell.lat, lon: cell.lon, districtName: 'Kadıköy' },
    maxDriveMinutes: 120,
    budgetPerPersonKurus: 345000,
    budgetMode: 'strict',
    pets: null,
    requiredTags: ['lakeside'],
  });
  assert.deepEqual(me?.constraintsSummary, { districtName: 'Kadıköy', maxDriveMinutes: 120, hasBudgetConstraint: true, requiredTags: ['lakeside'] });
  assert.deepEqual([g?.pets, g?.carSeats, g?.constraints], [{ count: 1, size: 'small' }, 2, null]);
  assert.deepEqual(g?.constraintsSummary, { districtName: 'Beşiktaş', maxDriveMinutes: 180, hasBudgetConstraint: false, requiredTags: [] });

  // Misafirin gözünden: kendi kısıtı tam, organizatörünki yalnız özet; gizli alanlar metinde de yok.
  const seen = await members(guest, trip.id);
  assert.equal(seen.status, 200);
  const raw = JSON.stringify(seen.body);
  for (const secret of [cell.id, cell.stored, '345000', 'example.test', 'userId', 'email', 'preferred', 'quiet', '"strict"']) {
    assert.ok(!raw.includes(secret), `misafir listesinde "${secret}" görünmemeli`);
  }
  const orgSeen = seen.body.items.find((m) => m.id === orgId);
  assert.deepEqual([orgSeen?.isMe, orgSeen?.constraints], [false, null]);
  assert.equal(orgSeen?.constraintsSummary.hasBudgetConstraint, true);
  const guestSelf = seen.body.items.find((m) => m.isMe);
  assert.equal(guestSelf?.id, guestId);
  assert.deepEqual(guestSelf?.constraints, {
    origin: null,
    maxDriveMinutes: 180,
    budgetPerPersonKurus: null,
    budgetMode: null,
    pets: { count: 1, size: 'small' },
    requiredTags: [],
  });

  // RSVP yanıtı da aynı projeksiyon: organizatörün kendi kısıtı tam döner.
  const own = await rsvp(org, trip.id, { rsvp: 'going', carSeats: 3 });
  memberValid(own.body);
  assert.equal(own.body.constraints?.budgetPerPersonKurus, 345000);
  assert.equal(own.body.constraintsSummary.districtName, 'Kadıköy');
});

const putConstraints = (client: Client | null, tripId: string, body: unknown, opts: { csrf?: boolean } = {}) =>
  call<Member & ProblemBody>('PUT', `/v1/trips/${tripId}/members/me/constraints`, client, body, {}, opts);

async function constraintRow(memberId: string): Promise<Record<string, unknown> | undefined> {
  const [row] = await asOwner<Record<string, unknown>>(
    `SELECT origin_cell_id::text AS cell, district_id, district_name, max_drive_minutes, budget_pp_max_kurus::int AS budget,
            budget_mode, required_tags, preferred_tags, version
       FROM trips.member_constraint WHERE member_id = $1`,
    [memberId],
  );
  return row;
}

test('kısıtlar (GRP-05 AC1–AC2): yalnız kendi kaydı; yuvarlanmış çıkış; alan yoksa değişmez, null temizler; özet', async () => {
  const { trip, org, deniz, guest, guestId } = await party('cons');
  await rsvp(guest, trip.id, { rsvp: 'going', pets: { count: 1, size: 'medium' } });

  // İlk kayıt: ilçe merkezi hücresi; bütçe kipi verilmezse esnek.
  const first = await putConstraints(guest, trip.id, {
    origin: { districtId: S.districtBesiktas },
    maxDriveMinutes: 180,
    budgetPerPersonKurus: 250000,
    requiredTags: ['lakeside'],
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  memberValid(first.body);
  const center = cellFromPoint(41.043, 29.007);
  assert.ok(center);
  assert.deepEqual(first.body.constraints, {
    origin: { cellId: center.id, lat: center.lat, lon: center.lon, districtName: 'Beşiktaş' },
    maxDriveMinutes: 180,
    budgetPerPersonKurus: 250000,
    budgetMode: 'flexible',
    pets: { count: 1, size: 'medium' },
    requiredTags: ['lakeside'],
  });
  assert.deepEqual(first.body.constraintsSummary, { districtName: 'Beşiktaş', maxDriveMinutes: 180, hasBudgetConstraint: true, requiredTags: ['lakeside'] });
  assert.deepEqual(await constraintRow(guestId), {
    cell: center.stored,
    district_id: S.districtBesiktas,
    district_name: 'Beşiktaş',
    max_drive_minutes: 180,
    budget: 250000,
    budget_mode: 'flexible',
    required_tags: ['lakeside'],
    preferred_tags: [],
    version: 1,
  });

  // Aynı değer yazılmaz; yalnız menzil değişir, diğerleri kalır; kip verilir.
  await putConstraints(guest, trip.id, { maxDriveMinutes: 180 });
  assert.equal((await constraintRow(guestId))?.version, 1, 'değişmeyen kayıt sürüm artırmaz');
  const strict = await putConstraints(guest, trip.id, { maxDriveMinutes: 120, budgetMode: 'strict' });
  assert.equal(strict.status, 200, JSON.stringify(strict.body));
  assert.deepEqual(
    [strict.body.constraints?.maxDriveMinutes, strict.body.constraints?.budgetPerPersonKurus, strict.body.constraints?.budgetMode, strict.body.constraints?.origin?.districtName],
    [120, 250000, 'strict', 'Beşiktaş'],
  );
  assert.equal((await constraintRow(guestId))?.version, 2);

  // Ham nokta hücreye yuvarlanır; ham değer saklanmaz ve dönmez (İL-10).
  const point = await putConstraints(guest, trip.id, { origin: { lat: 40.9912345, lon: 29.0298765 }, maxDriveMinutes: 120 });
  assert.equal(point.status, 200, JSON.stringify(point.body));
  const rounded = cellFromPoint(40.9912345, 29.0298765);
  assert.ok(rounded);
  assert.deepEqual(point.body.constraints?.origin, { cellId: rounded.id, lat: rounded.lat, lon: rounded.lon, districtName: 'Kadıköy' });
  assert.ok(!JSON.stringify(point.body).includes('40.9912345'));
  assert.equal((await constraintRow(guestId))?.cell, rounded.stored);

  // null temizler: bütçe kipiyle birlikte silinir; kipi bütçesiz vermek 422.
  const cleared = await putConstraints(guest, trip.id, { origin: null, maxDriveMinutes: 90, budgetPerPersonKurus: null, requiredTags: [] });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.deepEqual(
    [cleared.body.constraints?.origin, cleared.body.constraints?.budgetPerPersonKurus, cleared.body.constraints?.budgetMode, cleared.body.constraints?.requiredTags],
    [null, null, null, []],
  );
  assert.deepEqual(cleared.body.constraintsSummary, { districtName: null, maxDriveMinutes: 90, hasBudgetConstraint: false, requiredTags: [] });
  const modeOnly = await putConstraints(guest, trip.id, { maxDriveMinutes: 90, budgetMode: 'strict' });
  assert.deepEqual([modeOnly.status, errorsOf(modeOnly.body)], [422, ['/budgetMode invariant']]);

  // Çıkış noktası referansları: bilinmeyen ilçe, kapsam dışı nokta, misafirin kayıtlı noktası yok.
  const refs = await putConstraints(guest, trip.id, { origin: { districtId: uuidv7() }, maxDriveMinutes: 90 });
  assert.deepEqual(errorsOf(refs.body), ['/origin/districtId reference_not_found']);
  const outside = await putConstraints(guest, trip.id, { origin: { lat: 36.2, lon: 44.8 }, maxDriveMinutes: 90 });
  assert.deepEqual(errorsOf(outside.body), ['/origin origin_outside_tr']);
  const guestSaved = await putConstraints(guest, trip.id, { origin: { savedOriginId: uuidv7() }, maxDriveMinutes: 90 });
  assert.deepEqual(errorsOf(guestSaved.body), ['/origin/savedOriginId reference_not_found']);
  for (const body of [{}, { maxDriveMinutes: 100 }, { maxDriveMinutes: 15 }, { maxDriveMinutes: 90, requiredTags: ['nope'] }, { maxDriveMinutes: 90, pets: 1 }]) {
    assert.equal((await putConstraints(guest, trip.id, body)).status, 422, JSON.stringify(body));
  }
  assert.equal((await constraintRow(guestId))?.max_drive_minutes, 90, 'reddedilen istekler yazmaz');

  // Kayıtlı kullanıcı kendi kayıtlı çıkış noktasını kullanır; başkasınınki aynı 422.
  const saved = await call<{ id: string }>('POST', '/v1/me/saved-origins', deniz, { label: 'Ev', origin: { districtId: S.districtKadikoy } });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const own = await putConstraints(deniz, trip.id, { origin: { savedOriginId: saved.body.id }, maxDriveMinutes: 150 });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.equal(own.body.constraints?.origin?.districtName, 'Kadıköy');
  const foreign = await putConstraints(org, trip.id, { origin: { savedOriginId: saved.body.id }, maxDriveMinutes: 150 });
  assert.deepEqual(errorsOf(foreign.body), ['/origin/savedOriginId reference_not_found']);

  // AC2: organizatör bile yalnız özeti görür; hücre ve tutar sızmaz.
  await putConstraints(guest, trip.id, { origin: { districtId: S.districtBesiktas }, maxDriveMinutes: 90, budgetPerPersonKurus: 123400 });
  const seen = await members(org, trip.id);
  const g = seen.body.items.find((m) => m.id === guestId);
  assert.deepEqual([g?.constraints, g?.constraintsSummary], [
    null,
    { districtName: 'Beşiktaş', maxDriveMinutes: 90, hasBudgetConstraint: true, requiredTags: [] },
  ]);
  const raw = JSON.stringify(seen.body);
  for (const secret of [center.id, center.stored, '123400']) assert.ok(!raw.includes(secret), secret);

  // Yetki ve durum: üye olmayan 404, kimliksiz 401, CSRF yok 403, kapanan plan 409.
  const stranger = await newUser('cons-stranger');
  assert.equal((await putConstraints(stranger, trip.id, { maxDriveMinutes: 90 })).status, 404);
  assert.equal((await putConstraints(null, trip.id, { maxDriveMinutes: 90 })).status, 401);
  assert.equal((await putConstraints(guest, trip.id, { maxDriveMinutes: 60 }, { csrf: false })).status, 403);
  await asOwner("UPDATE trips.trip SET status = 'cancelled' WHERE id = $1", [trip.id]);
  const closed = await putConstraints(guest, trip.id, { maxDriveMinutes: 60 });
  assert.deepEqual([closed.status, closed.body.code], [409, 'invalid-state']);
  assert.equal((await constraintRow(guestId))?.max_drive_minutes, 90);
});

test('yetki, durum ve girdi: üye olmayan ve başka planın misafiri 404; ayrılan üye 404; kapanan planda RSVP 409; şema 422; CSRF 403', async () => {
  const { trip, org, deniz, denizId, guest } = await party('rules');
  const other = await party('rules-b');
  const outsider = await newUser('rules-out');

  for (const [who, client] of [['dışarıdan', outsider], ['başka planın misafiri', other.guest], ['başka planın üyesi', other.deniz]] as const) {
    const l = await members(client, trip.id);
    const p = await rsvp(client, trip.id, { rsvp: 'going' });
    assert.deepEqual([l.status, p.status], [404, 404], who);
    assert.equal((l.body as unknown as ProblemBody).code, 'not-found', who);
  }
  assert.equal((await members(null, trip.id)).status, 401);
  assert.equal((await rsvp(null, trip.id, { rsvp: 'going' })).status, 401);
  assert.equal((await members(org, 'bozuk-kimlik')).status, 404);
  assert.equal((await members(org, uuidv7())).status, 404);
  assert.equal((await call('GET', `/v1/trips/${trip.id}/members?x=1`, org)).status, 422);

  // CSRF yoksa yazma yok; satır değişmez.
  const noCsrf = await rsvp(guest, trip.id, { rsvp: 'not_going' }, { csrf: false });
  assert.equal(noCsrf.status, 403);
  const cases: [unknown, string][] = [
    [{}, '/rsvp required'],
    [{ rsvp: 'pending' }, '/rsvp enum'],
    [{ rsvp: 'going', carSeats: 9 }, '/carSeats max'],
    [{ rsvp: 'going', carSeats: -1 }, '/carSeats min'],
    [{ rsvp: 'going', pets: { count: 6 } }, '/pets/count max'],
    [{ rsvp: 'going', pets: { size: 'small' } }, '/pets/count required'],
    [{ rsvp: 'going', pets: { count: 1, size: 'huge' } }, '/pets/size enum'],
    [{ rsvp: 'going', role: 'organizer' }, '/role unknown_field'],
    [{ rsvp: 'going', memberId: denizId }, '/memberId unknown_field'],
  ];
  for (const [body, expected] of cases) {
    const r = await rsvp(guest, trip.id, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.ok(errorsOf(r.body).includes(expected), `${JSON.stringify(body)} → ${JSON.stringify(errorsOf(r.body))}`);
  }
  const [g] = await asOwner<{ rsvp: string; version: number }>(
    "SELECT rsvp, version FROM trips.trip_member WHERE trip_id = $1 AND role = 'guest'",
    [trip.id],
  );
  assert.deepEqual(g, { rsvp: 'pending', version: 1 }, 'reddedilen istekler satırı değiştirmez');

  // Ayrılan üye: plan ona yok sayılır.
  await asOwner("UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = $1", [denizId]);
  assert.equal((await rsvp(deniz, trip.id, { rsvp: 'going' })).status, 404);
  assert.equal((await members(deniz, trip.id)).status, 404);
  const left = await members(org, trip.id);
  assert.ok(!left.body.items.some((m) => m.id === denizId), 'ayrılan üye listede yok');

  // İptal edilen plan: liste okunur, RSVP 409 (PRD §6.3).
  await asOwner("UPDATE trips.trip SET status = 'cancelled' WHERE id = $1", [trip.id]);
  const closed = await rsvp(guest, trip.id, { rsvp: 'going' });
  assert.equal(closed.status, 409);
  assert.equal((closed.body as unknown as ProblemBody).code, 'invalid-state');
  assert.equal((await members(guest, trip.id)).status, 200);
});

const patchMember = (client: Client | null, tripId: string, memberId: string, body: unknown) =>
  call<Member>('PATCH', `/v1/trips/${tripId}/members/${memberId}`, client, body);
const removeMember = (client: Client | null, tripId: string, memberId: string, version: number | string | null) =>
  call<Record<string, never>>('DELETE', `/v1/trips/${tripId}/members/${memberId}${version === null ? '' : `?version=${version}`}`, client);

async function joinUser(token: string, tag: string, name: string): Promise<{ client: Client; memberId: string }> {
  const client = await newUser(tag, name);
  const r = await join(client, token, { privacyNoticeVersion: notice });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { client, memberId: r.body.memberId };
}

async function versionOf(memberId: string): Promise<number> {
  const [row] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [memberId]);
  return row?.version ?? 0;
}

async function auditCount(tripId: string, action: string): Promise<number> {
  const [row] = await asOwner<{ n: number }>('SELECT count(*)::int AS n FROM platform.audit_log WHERE trip_id = $1 AND action = $2', [tripId, action]);
  return row?.n ?? 0;
}

test('rol (AC1): yalnız organizatör; en çok 3 ortak organizatör; misafire ve kendine rol yok; sürüm; ad yalnız kendisi', async () => {
  const { trip, org, deniz, denizId, guest, guestId, token } = await party('role');
  const extra = await Promise.all([joinUser(token, 'role-x', 'Ali'), joinUser(token, 'role-y', 'Banu'), joinUser(token, 'role-z', 'Can')]);
  const orgId = (await members(org, trip.id)).body.items.find((m) => m.isMe)?.id ?? '';

  const v = await versionOf(denizId);
  const co = await patchMember(org, trip.id, denizId, { role: 'co_organizer', version: v });
  assert.equal(co.status, 200, JSON.stringify(co.body));
  assert.equal(co.headers.get('cache-control'), 'private, no-store');
  memberValid(co.body);
  assert.deepEqual([co.body.id, co.body.role, co.body.isMe, co.body.constraints, co.body.version], [denizId, 'co_organizer', false, null, v + 1]);
  const seen = await call<Trip>('GET', `/v1/trips/${trip.id}`, deniz);
  assert.equal(seen.body.me.role, 'co_organizer');
  const inv = await call('POST', `/v1/trips/${trip.id}/invites`, deniz, {}, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, 'ortak organizatör davet üretir');
  assert.equal(await auditCount(trip.id, 'trips.member.role'), 1);

  // Yetki: ortak organizatör ve misafir rol veremez; ad yalnız kendisinin.
  const [ali, banu, can] = extra as [{ client: Client; memberId: string }, { client: Client; memberId: string }, { client: Client; memberId: string }];
  for (const [who, client] of [['ortak organizatör', deniz], ['misafir', guest], ['üye', ali.client]] as const) {
    const r = await patchMember(client, trip.id, banu.memberId, { role: 'co_organizer', version: await versionOf(banu.memberId) });
    assert.equal(r.status, 403, who);
  }
  assert.equal((await patchMember(org, trip.id, guestId, { displayName: 'Başka', version: await versionOf(guestId) })).status, 403);
  // Alan kuralları: kendi rolü ve misafir 422; şema dışı değer 422.
  const self = await patchMember(org, trip.id, orgId, { role: 'member', version: await versionOf(orgId) });
  assert.equal(self.status, 422);
  assert.deepEqual(errorsOf(self.body), ['/role invariant']);
  for (const role of ['co_organizer', 'organizer', 'member']) {
    const g = await patchMember(org, trip.id, guestId, { role, version: await versionOf(guestId) });
    assert.equal(g.status, 422, role);
    assert.deepEqual(errorsOf(g.body), ['/role invariant'], 'misafire rol ve devir yok (AC2)');
  }
  for (const [body, expected] of [
    [{ role: 'guest', version: 1 }, '/role enum'],
    [{ role: 'member' }, '/version required'],
    [{ role: 'member', version: 1, rsvp: 'going' }, '/rsvp unknown_field'],
  ] as const) {
    const r = await patchMember(org, trip.id, ali.memberId, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.ok(errorsOf(r.body).includes(expected), `${JSON.stringify(body)} → ${JSON.stringify(errorsOf(r.body))}`);
  }
  // Sürüm: eski sürüm 409; gövdede güncel hâl.
  const stale = await patchMember(org, trip.id, denizId, { role: 'member', version: v });
  assert.equal(stale.status, 409);
  const conflict = stale.body as unknown as { code: string; currentVersion: number; current: Member };
  assert.deepEqual([conflict.code, conflict.currentVersion, conflict.current.id, conflict.current.role], ['version-conflict', v + 1, denizId, 'co_organizer']);
  // Hedef: bilinmeyen, bozuk ve başka planın üyesi aynı 404.
  const otherTrip = await party('role-b');
  for (const id of [uuidv7(), 'bozuk', otherTrip.guestId, otherTrip.denizId]) {
    assert.equal((await patchMember(org, trip.id, id, { role: 'member', version: 1 })).status, 404, id);
  }
  // Sınır: dördüncü ortak organizatör 409 resource-limit-reached; satır değişmez.
  assert.equal((await patchMember(org, trip.id, ali.memberId, { role: 'co_organizer', version: await versionOf(ali.memberId) })).status, 200);
  assert.equal((await patchMember(org, trip.id, banu.memberId, { role: 'co_organizer', version: await versionOf(banu.memberId) })).status, 200);
  const canV = await versionOf(can.memberId);
  const full = await patchMember(org, trip.id, can.memberId, { role: 'co_organizer', version: canV });
  assert.equal(full.status, 409);
  assert.deepEqual([(full.body as unknown as { code: string; limit: string }).code, (full.body as unknown as { limit: string }).limit], [
    'resource-limit-reached',
    'co_organizers',
  ]);
  assert.equal(await versionOf(can.memberId), canV);
  // Aynı rol: değişiklik yok, sürüm artmaz.
  const aliV = await versionOf(ali.memberId);
  const same = await patchMember(org, trip.id, ali.memberId, { role: 'co_organizer', version: aliV });
  assert.deepEqual([same.status, same.body.version], [200, aliV]);
  // Üyeye çevirme sınırı açar.
  assert.equal((await patchMember(org, trip.id, ali.memberId, { role: 'member', version: aliV })).body.role, 'member');
  assert.equal((await patchMember(org, trip.id, can.memberId, { role: 'co_organizer', version: canV })).status, 200);

  // Görünen ad: yalnız kendisi; NFC, kırpılır; kurallar.
  const gv = await versionOf(guestId);
  const renamed = await patchMember(guest, trip.id, guestId, { displayName: '  Mert Can  ', version: gv });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.deepEqual([renamed.body.displayName, renamed.body.isMe, renamed.body.version], ['Mert Can', true, gv + 1]);
  for (const [displayName, expected] of [[' a ', '/displayName min_length'], ['Mert‮', '/displayName format']] as const) {
    const r = await patchMember(guest, trip.id, guestId, { displayName, version: gv + 1 });
    assert.equal(r.status, 422, displayName);
    assert.ok(errorsOf(r.body).includes(expected), JSON.stringify(errorsOf(r.body)));
  }
  assert.equal((await patchMember(guest, trip.id, guestId, { displayName: 'Mert Can', version: gv + 1 })).body.version, gv + 1, 'aynı ad sürümü artırmaz');
  assert.equal((await patchMember(null, trip.id, guestId, { displayName: 'X Y', version: 1 })).status, 401);
});

test('sahiplik devri (AC2): yalnız kayıtlı üyeye; eski organizatör ortak organizatör; organizatör önce devreder, sonra ayrılır', async () => {
  const { trip, org, deniz, denizId } = await party('owner');
  const orgId = (await members(org, trip.id)).body.items.find((m) => m.isMe)?.id ?? '';
  const leave = await removeMember(org, trip.id, orgId, await versionOf(orgId));
  assert.equal(leave.status, 409);
  assert.equal((leave.body as unknown as ProblemBody).code, 'invalid-state', 'organizatör önce devreder');

  const t = await call<Trip>('GET', `/v1/trips/${trip.id}`, org);
  const moved = await patchMember(org, trip.id, denizId, { role: 'organizer', version: await versionOf(denizId) });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.role, 'organizer');
  const after = await call<Trip>('GET', `/v1/trips/${trip.id}`, org);
  assert.equal(after.body.me.role, 'co_organizer');
  assert.ok(after.body.version > t.body.version, 'plan sürümü artar');
  assert.equal((await call<Trip>('GET', `/v1/trips/${trip.id}`, deniz)).body.me.role, 'organizer');
  assert.equal(await auditCount(trip.id, 'trips.ownership.transfer'), 1);
  const [audit] = await asOwner<{ before: unknown; after: { previousOrganizerMemberId: string } }>(
    "SELECT before, after FROM platform.audit_log WHERE trip_id = $1 AND action = 'trips.ownership.transfer'",
    [trip.id],
  );
  assert.equal(audit?.after.previousOrganizerMemberId, orgId);
  // Eski organizatör artık rol veremez; ama ortak organizatör olarak ayrılabilir.
  assert.equal((await patchMember(org, trip.id, denizId, { role: 'member', version: await versionOf(denizId) })).status, 403);
  assert.equal((await removeMember(org, trip.id, orgId, await versionOf(orgId))).status, 204);
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, org)).status, 404, 'ayrılan için plan yok');
  const [counts] = await asOwner<{ co: number; active: number }>(
    'SELECT co_organizer_count AS co, active_member_count AS active FROM trips.trip WHERE id = $1',
    [trip.id],
  );
  assert.deepEqual(counts, { co: 0, active: 2 });
});

test('çıkarma ve ayrılma (AC3): misafir oturumu anında kapanır; ortak organizatör organizatörü çıkaramaz; sürüm; durum', async () => {
  const { trip, org, deniz, denizId, guest, guestId, token } = await party('remove');
  const orgId = (await members(org, trip.id)).body.items.find((m) => m.isMe)?.id ?? '';
  const second = await joinedAsGuest(token, 'Selin');
  const ali = await joinUser(token, 'remove-ali', 'Ali');
  await patchMember(org, trip.id, denizId, { role: 'co_organizer', version: await versionOf(denizId) });

  // Yetki: üye ve misafir başkasını çıkaramaz; ortak organizatör organizatörü çıkaramaz.
  assert.equal((await removeMember(ali.client, trip.id, guestId, await versionOf(guestId))).status, 403);
  assert.equal((await removeMember(guest, trip.id, ali.memberId, await versionOf(ali.memberId))).status, 403);
  assert.equal((await removeMember(deniz, trip.id, orgId, await versionOf(orgId))).status, 403);
  // Sorgu ve sürüm.
  const missing = await removeMember(deniz, trip.id, guestId, null);
  assert.equal(missing.status, 422);
  assert.deepEqual(errorsOf(missing.body), ['#/query/version required']);
  assert.deepEqual(errorsOf((await removeMember(deniz, trip.id, guestId, 'abc')).body), ['#/query/version format']);
  assert.equal((await call('DELETE', `/v1/trips/${trip.id}/members/${guestId}?version=1&x=1`, deniz)).status, 422);
  const stale = await removeMember(deniz, trip.id, guestId, (await versionOf(guestId)) + 5);
  assert.equal(stale.status, 409);
  assert.equal((stale.body as unknown as ProblemBody).code, 'version-conflict');

  // Ortak organizatör misafiri çıkarır: misafir oturumu aynı anda kapanır, plan ona yok.
  await rsvp(guest, trip.id, { rsvp: 'going', carSeats: 2 });
  const out = await removeMember(deniz, trip.id, guestId, await versionOf(guestId));
  assert.equal(out.status, 204, JSON.stringify(out.body));
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, guest)).status, 401, 'çıkarılan misafirin oturumu geçersiz (SES-04)');
  const [sess] = await asOwner<{ open: number; reason: string | null }>(
    "SELECT count(*) FILTER (WHERE revoked_at IS NULL)::int AS open, max(revoke_reason) AS reason FROM identity.session WHERE kind = 'guest' AND guest_member_id = $1",
    [guestId],
  );
  assert.deepEqual(sess, { open: 0, reason: 'member_removed' });
  const list = await members(org, trip.id);
  assert.ok(!list.body.items.some((m) => m.id === guestId), 'çıkarılan listede yok');
  assert.equal(await auditCount(trip.id, 'trips.member.remove'), 1);
  assert.equal((await removeMember(deniz, trip.id, guestId, 1)).status, 404, 'ikinci çıkarma 404');

  // Misafir kendisi ayrılır: oturum kapanır ve çerezi silinir.
  const self = await removeMember(second.client, trip.id, second.result.memberId, await versionOf(second.result.memberId));
  assert.equal(self.status, 204);
  assert.ok(self.setCookies.some((c) => c.startsWith('__Host-gsid=') && /Max-Age=0/.test(c)), 'misafir çerezi silinir');
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, second.client)).status, 401);
  // Kayıtlı üye ayrılır; aynı davetle yeniden katılabilir (yeni üyelik).
  assert.equal((await removeMember(ali.client, trip.id, ali.memberId, await versionOf(ali.memberId))).status, 204);
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, ali.client)).status, 404);
  const back = await join(ali.client, token, { privacyNoticeVersion: notice });
  assert.equal(back.status, 201);
  assert.notEqual(back.body.memberId, ali.memberId);
  assert.equal(await auditCount(trip.id, 'trips.member.leave'), 2);
  const t = await call<Trip>('GET', `/v1/trips/${trip.id}`, org);
  assert.deepEqual(t.body.rsvpCounts, { going: 1, maybe: 0, notGoing: 0, pending: 2 });

  // Kapanan plan: çıkarma 409 (PRD §6.3).
  await asOwner("UPDATE trips.trip SET status = 'cancelled' WHERE id = $1", [trip.id]);
  const closed = await removeMember(deniz, trip.id, back.body.memberId, await versionOf(back.body.memberId));
  assert.equal(closed.status, 409);
  assert.equal((closed.body as unknown as ProblemBody).code, 'invalid-state');
});
