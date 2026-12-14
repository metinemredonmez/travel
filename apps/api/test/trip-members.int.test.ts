// Üye listesi ve RSVP uçtan uca (GRP-04 AC1, AC4; GRP-05 AC2'nin okuma yarısı; PRD §6.2; 43-openapi listMembers,
// putMyRsvp; AZ-01, AZ-02, AZ-04, API-02, BUS-02, INP-01, WEB-03).
// Gerçek PostgreSQL + Valkey, sentetik katalog; dışarıya istek yok. Her istemci kendi çerez kavanozunu taşır.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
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
async function party(tag: string): Promise<{ trip: Trip; org: Client; deniz: Client; denizId: string; guest: Client; guestId: string }> {
  const org = await newUser(`${tag}-org`, 'Ece');
  const deniz = await newUser(`${tag}-deniz`, 'Deniz');
  const trip = await newTrip(org);
  const inv = await invited(org, trip.id, { maxUses: 10 });
  const g = await joinedAsGuest(inv.token, 'Mert');
  const d = await join(deniz, inv.token, { privacyNoticeVersion: notice });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  return { trip, org, deniz, denizId: d.body.memberId, guest: g.client, guestId: g.result.memberId };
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
  for (const secret of [cell.id, cell.stored, '345000', 'example.test', 'userId', 'email', 'preferred', 'quiet', 'budgetMode']) {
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
    pets: { count: 1, size: 'small' },
    requiredTags: [],
  });

  // RSVP yanıtı da aynı projeksiyon: organizatörün kendi kısıtı tam döner.
  const own = await rsvp(org, trip.id, { rsvp: 'going', carSeats: 3 });
  memberValid(own.body);
  assert.equal(own.body.constraints?.budgetPerPersonKurus, 345000);
  assert.equal(own.body.constraintsSummary.districtName, 'Kadıköy');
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
