// Borç durumu ve hesaplaşma uçtan uca (LED-02 AC1–AC3; 43-openapi getSettlement; 31 §12.7–12.8 örneği; AZ-01, API-02).
// Gerçek PostgreSQL + Valkey; dışarıya istek yok.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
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

type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type Expense = Schemas['Expense'];
type Settlement = Schemas['Settlement'];
interface ProblemBody {
  code: string;
  currentVersion?: number;
  current?: Expense;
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
    [`settle.${label}.${run}@example.test`, displayName],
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

interface Party {
  trip: Trip;
  org: Client;
  deniz: Client;
  guest: Client;
  outsider: Client;
  orgId: string;
  denizId: string;
  guestId: string;
}

/** Plan (`planning`), organizatör, kayıtlı üye, misafir ve plana üye olmayan bir kullanıcı. */
async function party(tag: string): Promise<Party> {
  const org = await newUser(`${tag}-org`, 'Barış');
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
  const [o] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [t.body.id]);
  return { trip: t.body, org, deniz, guest, outsider, orgId: o?.id ?? '', denizId: d.body.memberId, guestId: g.body.memberId };
}



const settlement = (client: Client | null, tripId: string) => call<Settlement & ProblemBody>('GET', `/v1/trips/${tripId}/settlement`, client);
const create = (client: Client, tripId: string, body: unknown) =>
  call<Expense & ProblemBody>('POST', `/v1/trips/${tripId}/expenses`, client, body, { 'idempotency-key': key() });

async function settled(client: Client, tripId: string): Promise<Settlement> {
  const r = await settlement(client, tripId);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/Settlement', r.body), []);
  assert.equal(r.body.balances.reduce((n, b) => n + b.netKurus, 0), 0, 'Σ net = 0 (AC1)');
  for (const b of r.body.balances) assert.equal(b.netKurus, b.paidKurus - b.owedKurus + b.sentKurus - b.receivedKurus);
  assert.equal(r.body.notice, 'Transfer kendi bankanız üzerinden yapılır; platform para tutmaz ve aktarmaz.');
  // AC3 / İL-03: yanıtta "bakiye", "cüzdan", "öde" dili yok.
  assert.doesNotMatch(JSON.stringify(r.body), /bakiye|cüzdan|\böde\b/i);
  return r.body;
}

async function made(client: Client, tripId: string, body: unknown): Promise<Expense> {
  const r = await create(client, tripId, body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

test('31 §12.7–12.8 örneği uçtan uca: 7 harcama (biri silinmiş mükerrer), net durumlar kuruşu kuruşuna, 10 transferlik öneri', async () => {
  const org = await newUser('journey-org', 'Ece');
  const t = await call<Trip>('POST', '/v1/trips', org, { title: 'İğneada kampı' }, { 'idempotency-key': key() });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  const tripId = t.body.id;
  const [ece] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [tripId]);
  // Üye kimlikleri örnekteki sırayla (m01 < m02 < … < m14): kuruş kalanı bu sırayla dağıtılır (LED-01 AC3).
  const prefix = `f${Date.now().toString(16).slice(-7)}`;
  const m = (n: number) => `${prefix}-0000-7000-8000-${String(n).padStart(12, '0')}`;
  const names: [number, string][] = [[2, 'Barış'], [3, 'Zeynep'], [4, 'Mert'], [5, 'Elif'], [6, 'Can'], [7, 'Defne'], [10, 'Ozan'], [11, 'Tolga'], [12, 'Burcu'], [14, 'Deniz']];
  for (const [n, name] of names) {
    await asOwner("INSERT INTO trips.trip_member (id, trip_id, display_name, role, rsvp) VALUES ($1, $2, $3, 'guest', 'going')", [m(n), tripId, name]);
  }
  await asOwner('UPDATE trips.trip SET active_member_count = 11 WHERE id = $1', [tripId]);
  const id: Record<string, string> = { Ece: ece?.id ?? '', ...Object.fromEntries(names.map(([n, name]) => [name, m(n)])) };
  const everyone = Object.values(id);
  const exp = (payer: string, amount: number, category: string, split: Record<string, unknown>, spentOn = '2027-05-15') => ({
    payerMemberId: id[payer],
    amountKurus: amount,
    description: 'Örnek harcama',
    category,
    spentOn,
    ...split,
  });
  const equal = (members: string[]) => ({ splitType: 'equal', shares: members.map((memberId) => ({ memberId })) });

  // E1–E7 (31 §12.7); hepsini organizatör girer, ödeyen ayrı.
  await made(org, tripId, exp('Ece', 600000, 'accommodation', equal(everyone)));
  await made(org, tripId, exp('Barış', 2140000, 'accommodation', {
    splitType: 'shares',
    shares: everyone.map((memberId) => ({ memberId, weight: memberId === id.Barış || memberId === id.Burcu ? 1 : 3 })),
  }));
  await made(org, tripId, exp('Barış', 50000, 'other', equal([id.Zeynep ?? '', id.Can ?? ''])));
  await made(org, tripId, exp('Tolga', 587460, 'groceries', equal(everyone)));
  await made(org, tripId, exp('Elif', 760000, 'activity', equal(['Ece', 'Barış', 'Mert', 'Elif', 'Ozan', 'Tolga', 'Burcu', 'Deniz'].map((n) => id[n] ?? ''))));
  const e6: [string, number][] = [
    ['Ece', 52000], ['Barış', 61050], ['Zeynep', 48000], ['Mert', 59000], ['Elif', 50500], ['Can', 54500],
    ['Defne', 43000], ['Ozan', 56000], ['Tolga', 61550], ['Burcu', 47000], ['Deniz', 54000],
  ];
  // İlk deneme: Tolga 651,50 yazıldı; toplam tutmuyor → 422 (31 §12.7 E6).
  const typo = await create(org, tripId, exp('Ozan', 586600, 'food', { splitType: 'exact', shares: e6.map(([n, v]) => ({ memberId: id[n], amountKurus: n === 'Tolga' ? 65150 : v })) }, '2027-05-16'));
  assert.deepEqual([typo.status, typo.body.errors?.map((e) => e.code)], [422, ['shares_sum_mismatch']]);
  await made(org, tripId, exp('Ozan', 586600, 'food', { splitType: 'exact', shares: e6.map(([n, v]) => ({ memberId: id[n], amountKurus: v })) }, '2027-05-16'));
  const e7 = await made(org, tripId, exp('Mert', 363000, 'food', equal(everyone), '2027-05-17'));
  // E8: aynı kahvaltı ikinci kez (olası mükerrer); silinir ve hesaba girmez.
  const e8 = await made(org, tripId, exp('Burcu', 363000, 'food', equal(everyone), '2027-05-17'));
  assert.deepEqual([e7.possibleDuplicate, e8.possibleDuplicate], [false, true]);
  assert.equal((await call('DELETE', `/v1/trips/${tripId}/expenses/${e8.id}?version=1`, org)).status, 204);

  const s = await settled(org, tripId);
  const net = Object.fromEntries(s.balances.map((b) => [b.displayName, b.netKurus]));
  assert.deepEqual(net, {
    Ece: 90668, Barış: 1819204, Zeynep: -435332, Mert: -153331, Elif: 252169, Can: -441829, Defne: -405329,
    Ozan: 73271, Tolga: 68581, Burcu: -356743, Deniz: -511329,
  });
  assert.equal(s.balances.reduce((n, b) => n + b.paidKurus, 0), 5087060);
  assert.deepEqual(s.balances.map((b) => b.displayName).slice(0, 2), ['Barış', 'Elif'], 'alacaklılar önce, büyükten küçüğe');
  const name = Object.fromEntries(Object.entries(id).map(([k, v]) => [v, k]));
  assert.deepEqual(
    s.suggestedTransfers.map((x) => [name[x.fromMemberId], name[x.toMemberId], x.amountKurus, x.payoutInfoAvailable]),
    [
      ['Deniz', 'Barış', 511329, false],
      ['Can', 'Barış', 441829, false],
      ['Zeynep', 'Barış', 435332, false],
      ['Defne', 'Barış', 405329, false],
      ['Burcu', 'Elif', 252169, false],
      ['Mert', 'Ece', 90668, false],
      ['Burcu', 'Ozan', 73271, false],
      ['Mert', 'Tolga', 62663, false],
      ['Burcu', 'Barış', 25385, false],
      ['Burcu', 'Tolga', 5918, false],
    ],
  );
  assert.deepEqual(s.transfers, []);
});

test('erişim ve ayrılan üye: misafir dahil üyeler görür; plan dışı 404, kimliksiz 401; ayrılan üye "Ayrılan üye" adıyla kalır; boş defter', async () => {
  const p = await party('access');
  const tripId = p.trip.id;
  // Boş defter: etkin üyeler sıfır netle, öneri yok.
  const empty = await settled(p.guest, tripId);
  assert.deepEqual(empty.balances.map((b) => [b.netKurus, b.paidKurus, b.owedKurus]), [[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  assert.deepEqual(empty.suggestedTransfers, []);
  assert.equal((await settlement(p.outsider, tripId)).status, 404);
  assert.equal((await settlement(null, tripId)).status, 401);
  assert.equal((await call('GET', `/v1/trips/${tripId}/settlement?x=1`, p.org)).status, 422);

  // Misafir 900 öder, üçe bölünür; misafir plandan çıkarılır: alacağı "Ayrılan üye" adıyla kalır, toplam yine sıfır.
  await made(p.guest, tripId, { payerMemberId: p.guestId, amountKurus: 900, description: 'Odun', category: 'other', spentOn: '2027-05-15', splitType: 'equal', shares: [{ memberId: p.orgId }, { memberId: p.denizId }, { memberId: p.guestId }] });
  const [mv] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [p.guestId]);
  assert.equal((await call('DELETE', `/v1/trips/${tripId}/members/${p.guestId}?version=${mv?.version ?? 0}`, p.org)).status, 204);
  const after = await settled(p.deniz, tripId);
  assert.deepEqual(after.balances.map((b) => [b.memberId, b.displayName, b.netKurus]), [
    [p.guestId, 'Ayrılan üye', 600],
    ...[[p.orgId, -300], [p.denizId, -300]].sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)).map(([m, v]) => [m, m === p.orgId ? 'Barış' : 'Deniz', v]),
  ]);
  assert.deepEqual(after.suggestedTransfers.map((x) => [x.toMemberId, x.amountKurus]), [[p.guestId, 300], [p.guestId, 300]]);

  // İptal edilen planda da okunur.
  const v = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  assert.equal((await call('POST', `/v1/trips/${tripId}/status`, p.org, { to: 'cancelled', version: v })).status, 200);
  await settled(p.org, tripId);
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
      expense: [{ limit: 1000, windowSeconds: 60 }],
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
  const trips = `SELECT id FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`;
  await asOwner(`DELETE FROM ledger.expense WHERE trip_id IN (${trips})`, [`settle.%.${run}@example.test`]);
  await asOwner(`DELETE FROM trips.trip WHERE id IN (${trips})`, [`settle.%.${run}@example.test`]);
});
