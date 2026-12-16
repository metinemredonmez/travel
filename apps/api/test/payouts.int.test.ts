// IBAN paylaşımı uçtan uca (LED-04 AC1–AC5; 43-openapi getPayoutInfo, putPayoutInfo, deletePayoutInfo,
// getMemberPayoutInfo; hesaplaşmada payoutInfoAvailable; KEY-02, AZ-04, LOG-01, LOG-02, AUT-05). Gerçek PostgreSQL +
// Valkey; dışarıya istek yok. Örnek IBAN, IBAN kayıt kuruluşunun Türkiye biçim örneğidir (gerçek kişiye ait değil).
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
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type Settlement = Schemas['Settlement'];
interface ProblemBody {
  code: string;
  limit?: string;
  errors?: { pointer: string; code: string }[];
}

const IBAN = 'TR330006100519786457841326';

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
    [`iban.${label}.${run}@example.test`, displayName],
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



type Payout = Schemas['PayoutInfo'] & ProblemBody;
type MemberPayout = Schemas['MemberPayoutInfo'] & ProblemBody;
const mine = (c: Client | null) => call<Payout>('GET', '/v1/me/payout-info', c);
const save = (c: Client | null, iban: unknown) => call<Payout>('PUT', '/v1/me/payout-info', c, { iban });
const drop = (c: Client | null) => call<ProblemBody>('DELETE', '/v1/me/payout-info', c);
const ofMember = (c: Client | null, tripId: string, memberId: string) =>
  call<MemberPayout>('GET', `/v1/trips/${tripId}/members/${memberId}/payout-info`, c);

async function flag(enabled: boolean): Promise<void> {
  await asOwner("UPDATE platform.feature_flag SET enabled = $1, updated_at = now() WHERE key = 'ledger.payout_info.enabled'", [enabled]);
  app.get(FeatureFlags).invalidate();
}

async function settled(c: Client, tripId: string): Promise<Settlement> {
  const r = await call<Settlement>('GET', `/v1/trips/${tripId}/settlement`, c);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

const available = (s: Settlement) => s.suggestedTransfers.map((x) => [x.fromMemberId, x.toMemberId, x.payoutInfoAvailable]);
const viewEvents = (tripId: string) =>
  asOwner<{ decision: string; reason_code: string | null; details: Record<string, unknown> | null }>(
    "SELECT decision, reason_code, details FROM platform.security_event WHERE event_type = 'ledger.payout_info.viewed' AND details->>'tripId' = $1 ORDER BY occurred_at, id",
    [tripId],
  );

/** Organizatör 900 kuruşu üçe böler: Deniz ve misafir organizatöre 300'er borçlu. */
async function withDebt(tag: string): Promise<Party> {
  const p = await party(tag);
  const e = await call('POST', `/v1/trips/${p.trip.id}/expenses`, p.org, {
    payerMemberId: p.orgId, amountKurus: 900, description: 'Odun', category: 'other', spentOn: '2027-05-15', splitType: 'equal',
    shares: [{ memberId: p.orgId }, { memberId: p.denizId }, { memberId: p.guestId }],
  }, { 'idempotency-key': key() });
  assert.equal(e.status, 201, JSON.stringify(e.body));
  return p;
}

test('bayrak kapalıyken (S-04) dört uç 404, hesaplaşmada IBAN yok', async () => {
  await flag(false);
  const p = await withDebt('off');
  assert.deepEqual(
    [(await mine(p.org)).status, (await save(p.org, IBAN)).status, (await drop(p.org)).status, (await ofMember(p.deniz, p.trip.id, p.orgId)).status],
    [404, 404, 404, 404],
  );
  assert.ok(available(await settled(p.deniz, p.trip.id)).every(([, , a]) => a === false));
});

test('kaydetme (AC1, AC2, AC5): mod-97, şifreli saklama, maskeli okuma; yeniden doğrulama; misafir ve kimliksiz yazamaz; silme anında (AC3)', async () => {
  await flag(true);
  const p = await withDebt('save');
  assert.equal((await mine(p.org)).status, 404, 'kayıt yok');
  // Biçim ve kontrol basamağı.
  const bad = await save(p.org, IBAN.replace('5197', '5198'));
  assert.deepEqual([bad.status, errorsOf(bad.body)], [422, ['/iban invariant']]);
  for (const v of [IBAN.toLowerCase(), 'TR33 0006 1005 1978 6457 8413 26', `${IBAN}1`, 'DE89370400440532013000']) {
    assert.equal((await save(p.org, v)).status, 422, v);
  }
  assert.equal((await call('PUT', '/v1/me/payout-info', p.org, { iban: IBAN, owner: 'x' })).status, 422);
  // Misafir ve kimliksiz 401; son 10 dakikada giriş yoksa 401 `reauth-required`.
  assert.equal((await save(p.guest, IBAN)).status, 401);
  assert.equal((await save(null, IBAN)).status, 401);
  const stale = await newUser('save-stale', 'Eski');
  await asOwner(
    "UPDATE identity.session SET authenticated_at = now() - interval '11 minutes' WHERE user_id = (SELECT id FROM identity.app_user WHERE email_normalized = $1)",
    [`iban.save-stale.${run}@example.test`],
  );
  const reauth = await save(stale, IBAN);
  assert.deepEqual([reauth.status, reauth.body.code], [401, 'reauth-required']);

  const saved = await save(p.org, IBAN);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/PayoutInfo', saved.body), []);
  assert.deepEqual([saved.body.ibanMasked, saved.body.last4], ['TR** **** **** **** **** **13 26', '1326']);
  assert.ok(!JSON.stringify(saved.body).includes('0006100519786457'), 'yanıtta tam IBAN yok');
  const read = await mine(p.org);
  assert.deepEqual([read.status, read.body.ibanMasked], [200, 'TR** **** **** **** **** **13 26']);
  // Veritabanında düz IBAN yok; şifreli metin satıra bağlı (başka kullanıcıya kopyalanırsa açılmaz).
  const [row] = await asOwner<{ c: Buffer; version: number }>(
    'SELECT p.iban_ciphertext AS c, p.version FROM ledger.payout_info p JOIN identity.app_user u ON u.id = p.user_id WHERE u.email_normalized = $1',
    [`iban.save-org.${run}@example.test`],
  );
  assert.ok(row && !row.c.includes(Buffer.from(IBAN)) && !row.c.includes(Buffer.from(IBAN.slice(4, 20))));
  // Yeniden kaydetme yerine geçer (sürüm artar); silme 204, sonra yok; ikinci silme de 204.
  const other = 'TR' + '00' + '0006100519786457841326'.slice(0); // aynı gövde, kontrol hanesi hesaplanır
  const digits = `${other.slice(4)}TR00`.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  const second = `TR${String(98 - Number(BigInt(digits) % 97n)).padStart(2, '0')}${other.slice(4)}`;
  assert.equal((await save(p.org, second)).status, 200);
  const [after2] = await asOwner<{ version: number }>(
    'SELECT p.version FROM ledger.payout_info p JOIN identity.app_user u ON u.id = p.user_id WHERE u.email_normalized = $1',
    [`iban.save-org.${run}@example.test`],
  );
  assert.equal(after2?.version, 2);
  assert.equal((await drop(p.org)).status, 204);
  assert.equal((await mine(p.org)).status, 404);
  assert.equal((await drop(p.org)).status, 204);
  // AC5: güvenlik olaylarında IBAN yok.
  const events = await asOwner<{ details: unknown }>(
    "SELECT details FROM platform.security_event WHERE event_type LIKE 'ledger.payout_info.%' AND actor_id IS NOT NULL",
  );
  assert.ok(!JSON.stringify(events).includes('0006100519'));
});

test('borçluya gösterme (AC2, AC4; AZ-04): yalnız alacaklıya borcu olan üye tam IBAN alır; her deneme kaydedilir; borç kapanınca 404', async () => {
  await flag(true);
  const p = await withDebt('view');
  const tripId = p.trip.id;
  assert.equal((await save(p.org, IBAN)).status, 200);

  // Hesaplaşma: yalnız isteyenin borçlu olduğu öneride ve alacaklı IBAN paylaştıysa true.
  assert.deepEqual(
    available(await settled(p.deniz, tripId)).filter(([from]) => from === p.denizId),
    [[p.denizId, p.orgId, true]],
  );
  assert.ok(available(await settled(p.deniz, tripId)).filter(([from]) => from !== p.denizId).every(([, , a]) => a === false));
  assert.ok(available(await settled(p.org, tripId)).every(([, , a]) => a === false), 'alacaklının kendi görünümünde false');

  // Borçlu (kayıtlı üye ve misafir) tam IBAN'ı alır.
  for (const debtor of [p.deniz, p.guest]) {
    const r = await ofMember(debtor, tripId, p.orgId);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(validate('#/components/schemas/MemberPayoutInfo', r.body), []);
    assert.deepEqual([r.body.memberId, r.body.iban, r.body.ibanFormatted], [p.orgId, IBAN, 'TR33 0006 1005 1978 6457 8413 26']);
  }
  // Ret (aynı 404): alacaklı kendini, borcu olmayanın IBAN'ı yok, plan dışı, olmayan üye; kimliksiz 401.
  assert.equal((await ofMember(p.org, tripId, p.orgId)).status, 404);
  assert.equal((await ofMember(p.org, tripId, p.denizId)).status, 404);
  assert.equal((await ofMember(p.outsider, tripId, p.orgId)).status, 404);
  assert.equal((await ofMember(p.deniz, tripId, uuidv7())).status, 404);
  assert.equal((await ofMember(null, tripId, p.orgId)).status, 401);

  // "Gönderdim" açıkken hâlâ görülür; alacaklı onaylayınca borç kapanır ve IBAN artık 404.
  const t = await call<Schemas['Transfer']>('POST', `/v1/trips/${tripId}/transfers`, p.deniz, { toMemberId: p.orgId, amountKurus: 300 }, { 'idempotency-key': key() });
  assert.equal(t.status, 201);
  assert.equal((await ofMember(p.deniz, tripId, p.orgId)).status, 200, 'açık transfer');
  assert.equal((await call('POST', `/v1/trips/${tripId}/transfers/${t.body.id}/confirm`, p.org, { version: 1 }, { 'idempotency-key': key() })).status, 200);
  assert.equal((await ofMember(p.deniz, tripId, p.orgId)).status, 404, 'borç kapandı');

  // Alacaklı IBAN'ı silince anında görünmez (AC3).
  assert.equal((await drop(p.org)).status, 204);
  assert.equal((await ofMember(p.guest, tripId, p.orgId)).status, 404);
  assert.ok(available(await settled(p.guest, tripId)).every(([, , a]) => a === false));

  // LOG-01: her deneme kayıtlı; ret nedenleri sabit kod; olayda IBAN yok. Olay ayrı bağlantıda, en iyi çabayla yazılır.
  let events = await viewEvents(tripId);
  for (let i = 0; i < 40 && events.length < 8; i++) {
    await new Promise((r) => setTimeout(r, 50));
    events = await viewEvents(tripId);
  }
  // Olaylar ayrı bağlantıda yazıldığı için sıra garanti değil: küme olarak karşılaştırılır. Plan dışı istek üyelik
  // kapısında düşer (olay yok).
  assert.deepEqual(
    events.map((e) => `${e.decision} ${e.reason_code ?? '-'}`).sort(),
    ['allow -', 'allow -', 'allow -', 'deny no_payout_info', 'deny no_payout_info', 'deny no_payout_info', 'deny not_creditor', 'deny not_debtor'],
  );
  assert.ok(!JSON.stringify(events).includes('0006100519'));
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
      'payout-view': [{ limit: 1000, windowSeconds: 60 }],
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
  await flag(false);
  await app.close();
  const users = 'SELECT id FROM identity.app_user WHERE email_normalized LIKE $1';
  const trips = `SELECT id FROM trips.trip WHERE created_by_user_id IN (${users})`;
  await asOwner(`DELETE FROM ledger.payout_info WHERE user_id IN (${users})`, [`iban.%.${run}@example.test`]);
  await asOwner(`DELETE FROM ledger.transfer WHERE trip_id IN (${trips})`, [`iban.%.${run}@example.test`]);
  await asOwner(`DELETE FROM ledger.expense WHERE trip_id IN (${trips})`, [`iban.%.${run}@example.test`]);
  await asOwner(`DELETE FROM trips.trip WHERE id IN (${trips})`, [`iban.%.${run}@example.test`]);
});
