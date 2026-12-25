// Uygulamasız üyenin borç bağlantısı uçtan uca (LED-07 AC1–AC4; 43-openapi listSettlementLinks, createSettlementLink,
// revokeSettlementLink, viewSettlementLink, createSettlementLinkTransfer, actOnSettlementLinkTransfer; AZ-01, AZ-03, AZ-04,
// BUS-01, BUS-02, DAT-02, KEY-01, LOG-01, RES-01, WEB-01). Gerçek PostgreSQL + Valkey; dışarıya istek yok.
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
import { roomInWindow } from './support/rate-window.js';

type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type Transfer = Schemas['Transfer'];
interface ProblemBody {
  code: string;
  currentVersion?: number;
  current?: Transfer;
  limit?: string;
  errors?: { pointer: string; code: string }[];
}

/** Deneme sınırı: bağlantı başına istek. */
const TOKEN_LIMIT = 25;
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
    [`link.${label}.${run}@example.test`, displayName],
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



type Reply = Transfer & ProblemBody;
type Link = Schemas['SettlementLinkCreated'];
type View = Schemas['SettlementLinkView'];

const FLAG = 'ledger.settlement_link.enabled';
const open = (client: Client | null, tripId: string, memberId: string) =>
  call<Link & ProblemBody>('POST', `/v1/trips/${tripId}/settlement-links`, client, { memberId });
const listed = (client: Client | null, tripId: string) =>
  call<{ items: Schemas['SettlementLink'][] } & ProblemBody>('GET', `/v1/trips/${tripId}/settlement-links`, client);
const view = (token: string, client: Client | null = null) => call<View & ProblemBody>('POST', '/v1/settlement-links/view', client, { token });
const send = (token: string, body: Record<string, unknown>, k: string = key()) =>
  call<Reply>('POST', '/v1/settlement-links/transfers', null, { token, ...body }, { 'idempotency-key': k });
const act = (token: string, id: string, body: Record<string, unknown>, k: string = key()) =>
  call<Reply>('POST', `/v1/settlement-links/transfers/${id}/action`, null, { token, ...body }, { 'idempotency-key': k });
const inTripMark = (client: Client, tripId: string, body: unknown) => call<Reply>('POST', `/v1/trips/${tripId}/transfers`, client, body, { 'idempotency-key': key() });

function token(r: Res<Link & ProblemBody>): string {
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/SettlementLinkCreated', r.body), []);
  const url = new URL(r.body.url);
  // Token `#` sonrasında: sunucu kaydına ve Referer başlığına gitmez.
  assert.deepEqual([url.pathname, url.search], ['/borc', '']);
  assert.match(url.hash, /^#[A-Za-z0-9_-]{43}$/);
  return url.hash.slice(1);
}

function seen(r: Res<View & ProblemBody>): View {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.headers.get('cache-control'), r.headers.get('referrer-policy')], ['no-store', 'no-referrer']);
  assert.deepEqual(validate('#/components/schemas/SettlementLinkView', r.body), []);
  return r.body;
}

/** Deniz 900 kuruşluk harcamayı ödedi; organizatör ve misafir ona 300'er borçlu. */
async function withDebt(tag: string, payer: 'org' | 'deniz' | 'guest' = 'deniz'): Promise<Party> {
  const p = await party(tag);
  const payerMemberId = { org: p.orgId, deniz: p.denizId, guest: p.guestId }[payer];
  const e = await call('POST', `/v1/trips/${p.trip.id}/expenses`, p.org, {
    payerMemberId, amountKurus: 900, description: 'Odun', category: 'other', spentOn: '2027-05-15', splitType: 'equal',
    shares: [{ memberId: p.orgId }, { memberId: p.denizId }, { memberId: p.guestId }],
  }, { 'idempotency-key': key() });
  assert.equal(e.status, 201, JSON.stringify(e.body));
  return p;
}

const securityRows = async (tripId: string) =>
  (await asOwner<{ event_type: string; decision: string; reason_code: string | null }>(
    "SELECT event_type, decision, reason_code FROM platform.security_event WHERE event_type LIKE 'ledger.settlement_link.%' AND details->>'tripId' = $1 ORDER BY id", [tripId],
  )).map((r) => [r.event_type.split('.').at(-1), r.decision, r.reason_code]);

test('akış (AC1–AC3): alacaklı borçlu misafir için açar; bağlantı yalnız o üyenin borcunu gösterir; "Gönderdim" onun adına, tekrar aynı yanıt; onay alacaklıda', async () => {
  const p = await withDebt('flow');
  const tripId = p.trip.id;
  const t = token(await open(p.deniz, tripId, p.guestId));

  const v = seen(await view(t));
  assert.deepEqual([v.tripTitle, v.memberName, v.netKurus, v.canAct], ['İğneada kampı', 'Mert', -300, true]);
  assert.deepEqual([v.toSend, v.toReceive, v.transfers], [[{ memberId: p.denizId, displayName: 'Deniz', amountKurus: 300 }], [], []]);
  // AC2: başkasının borcu, IBAN ve iletişim bilgisi yok.
  const text = JSON.stringify(v);
  assert.ok(!text.includes('Barış') && !text.includes('example.test') && !/iban/i.test(text), text);

  const k = key();
  const sent = await send(t, { toMemberId: p.denizId, amountKurus: 300, note: ' EFT ' }, k);
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.deepEqual(validate('#/components/schemas/Transfer', sent.body), []);
  assert.deepEqual([sent.body.fromMemberId, sent.body.toMemberId, sent.body.status, sent.body.note], [p.guestId, p.denizId, 'marked_sent', 'EFT']);
  const again = await send(t, { toMemberId: p.denizId, amountKurus: 300, note: ' EFT ' }, k);
  assert.deepEqual([again.status, again.headers.get('idempotent-replayed'), again.body.id], [201, 'true', sent.body.id]);
  assert.equal((await asOwner('SELECT 1 FROM ledger.transfer WHERE trip_id = $1', [tripId])).length, 1);
  assert.deepEqual(seen(await view(t)).transfers.map((x) => [x.id, x.direction, x.otherMemberId, x.otherName, x.status, x.confirmBlocked]), [[sent.body.id, 'sent', p.denizId, 'Deniz', 'marked_sent', false]]);

  // Borçlunun bağlantısı alacaklının işini yapamaz; geri alma ve yeniden gönderme kendi işidir.
  assert.equal((await act(t, sent.body.id, { action: 'confirm', version: 1 })).status, 403);
  assert.equal((await act(t, sent.body.id, { action: 'dispute', version: 1 })).status, 403);
  assert.equal((await act(t, sent.body.id, { action: 'cancel', version: 7 })).body.code, 'version-conflict');
  assert.equal((await act(t, sent.body.id, { action: 'cancel', version: 1 })).body.status, 'cancelled');
  assert.deepEqual(seen(await view(t)).transfers, [], 'geri alınan transfer listede yok');

  // Başkasının transferi görünmez ve ona işlem yapılamaz.
  const other = await inTripMark(p.org, tripId, { toMemberId: p.denizId, amountKurus: 300 });
  assert.equal(other.status, 201);
  assert.equal((await act(t, other.body.id, { action: 'cancel', version: 1 })).status, 403);
  assert.deepEqual(seen(await view(t)).transfers, []);
  assert.deepEqual(await securityRows(tripId), [['created', 'allow', null], ['used', 'allow', null], ['used', 'allow', null], ['used', 'allow', null]]);
});

test('BUS-01: bağlantıyı açan kişinin gönderdiği transfer o bağlantıdan onaylanamaz; başkasının açtığı bağlantıdan onaylanır', async () => {
  const p = await withDebt('self', 'guest');
  const tripId = p.trip.id;
  // Organizatör misafire borçlu: misafirin bağlantısını kendisi açar, "Gönderdim" der ve misafirin yerine onaylamayı dener.
  const mine = token(await open(p.org, tripId, p.guestId));
  const sent = await inTripMark(p.org, tripId, { toMemberId: p.guestId, amountKurus: 300 });
  assert.equal(sent.status, 201);
  assert.deepEqual(seen(await view(mine)).transfers.map((x) => [x.direction, x.confirmBlocked]), [['received', true]]);
  const tried = await act(mine, sent.body.id, { action: 'confirm', version: 1 });
  assert.deepEqual([tried.status, tried.body.code], [403, 'forbidden']);
  const [row] = await asOwner<{ status: string }>('SELECT status FROM ledger.transfer WHERE id = $1', [sent.body.id]);
  assert.equal(row?.status, 'marked_sent', 'yan etki yok');
  // "Almadım" serbest; misafirin kendi açtığı bağlantıdan onay geçer.
  const own = token(await open(p.guest, tripId, p.guestId));
  assert.deepEqual(seen(await view(own)).transfers.map((x) => x.confirmBlocked), [false]);
  assert.equal((await act(own, sent.body.id, { action: 'confirm', version: 1 })).body.status, 'confirmed');
  assert.deepEqual((await securityRows(tripId)).filter((e) => e[1] === 'deny'), [['used', 'deny', 'creator_is_sender']]);
});

test('kim açar (AC1, AZ-01): organizatör herkese; üye kendine ve kendisine borçluya; borcu olmayana 403; plan dışı 404; kimliksiz 401', async () => {
  const p = await withDebt('who');
  const tripId = p.trip.id;
  for (const [who, member, status] of [
    [p.org, p.denizId, 201], [p.org, p.guestId, 201], [p.deniz, p.orgId, 201], [p.guest, p.guestId, 201],
    [p.guest, p.denizId, 403], [p.guest, p.orgId, 403], [p.outsider, p.guestId, 404], [null, p.guestId, 401],
  ] as const) {
    assert.equal((await open(who, tripId, member)).status, status, `${member} ${status}`);
  }
  assert.deepEqual(errorsOf((await open(p.org, tripId, uuidv7())).body), ['/memberId reference_not_found']);
  const other = await party('who-other');
  assert.deepEqual(errorsOf((await open(p.org, tripId, other.denizId)).body), ['/memberId reference_not_found']);

  // Liste: organizatör hepsini; üye kendi açtığını ve kendisi için açılanı; adres listede yok.
  const members = async (c: Client) => {
    const r = await listed(c, tripId);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.items.flatMap((i) => validate('#/components/schemas/SettlementLink', i)), []);
    assert.ok(!JSON.stringify(r.body).includes('#'));
    return r.body.items.map((i) => i.memberId).sort();
  };
  assert.deepEqual(await members(p.org), [p.denizId, p.guestId, p.orgId, p.guestId].sort());
  assert.deepEqual(await members(p.guest), [p.guestId, p.guestId]);
  assert.deepEqual(await members(p.deniz), [p.denizId, p.orgId].sort());
  assert.deepEqual([(await listed(p.outsider, tripId)).status, (await listed(null, tripId)).status], [404, 401]);
});

test('geçersiz bağlantı (AC4, AZ-03): bilinmeyen, kapatılmış, süresi geçmiş, ayrılan üye ve kapalı özellik aynı 404; kapatma yalnız görebilen; sınır 5', async () => {
  const p = await withDebt('dead');
  const tripId = p.trip.id;
  const gone = async (t: string, label: string) => {
    const r = await view(t);
    assert.deepEqual([r.status, r.body.code], [404, 'not-found'], label);
    assert.equal((await send(t, { toMemberId: p.denizId, amountKurus: 1 })).status, 404, label);
    assert.equal((await act(t, uuidv7(), { action: 'cancel', version: 1 })).status, 404, label);
  };
  await gone('A'.repeat(43), 'bilinmeyen');
  assert.equal((await view('kısa')).status, 422, 'biçimsiz token sözleşmede reddedilir');

  // Kapatma: misafir, organizatörün başka üye için açtığını göremez (404); kendisi için açılanı kapatır; ikinci kez 404.
  const drop = (c: Client | null, id: string) => call<ProblemBody>('DELETE', `/v1/trips/${tripId}/settlement-links/${id}`, c);
  const forDeniz = await open(p.org, tripId, p.denizId);
  const forGuest = await open(p.org, tripId, p.guestId);
  const [td, tg] = [token(forDeniz), token(forGuest)];
  assert.deepEqual([(await drop(p.guest, forDeniz.body.id)).status, (await drop(p.outsider, forGuest.body.id)).status, (await drop(null, forGuest.body.id)).status], [404, 404, 401]);
  seen(await view(td));
  assert.equal((await drop(p.guest, forGuest.body.id)).status, 204);
  assert.equal((await drop(p.guest, forGuest.body.id)).status, 404);
  await gone(tg, 'kapatılmış');

  // Süre: 14 gün; geçince çalışmaz.
  assert.equal(new Date(forDeniz.body.expiresAt).getTime() - new Date(forDeniz.body.createdAt).getTime(), 14 * 86_400_000);
  await asOwner('ALTER TABLE ledger.settlement_link DISABLE TRIGGER settlement_link_guard');
  await asOwner("UPDATE ledger.settlement_link SET created_at = now() - interval '15 days', expires_at = now() - interval '1 day' WHERE id = $1", [forDeniz.body.id]);
  await asOwner('ALTER TABLE ledger.settlement_link ENABLE TRIGGER settlement_link_guard');
  await gone(td, 'süresi geçmiş');

  // Özellik kapatılınca açık bağlantı da çalışmaz, yenisi açılmaz; kapatma serbest kalır.
  const alive = await open(p.guest, tripId, p.guestId);
  const ta = token(alive);
  seen(await view(ta));
  await asOwner('UPDATE platform.feature_flag SET enabled = false WHERE key = $1', [FLAG]);
  try {
    app.get(FeatureFlags, { strict: false }).invalidate();
    await gone(ta, 'özellik kapalı');
    assert.deepEqual([(await open(p.org, tripId, p.guestId)).status, (await listed(p.org, tripId)).status], [404, 404]);
  } finally {
    await asOwner('UPDATE platform.feature_flag SET enabled = true WHERE key = $1', [FLAG]);
    app.get(FeatureFlags, { strict: false }).invalidate();
  }
  seen(await view(ta));

  // Üye başına en çok 5 açık bağlantı.
  for (let i = 0; i < 4; i++) assert.equal((await open(p.org, tripId, p.guestId)).status, 201);
  const over = await open(p.org, tripId, p.guestId);
  assert.deepEqual([over.status, over.body.code, over.body.limit], [409, 'resource-limit-reached', 'settlement_links']);

  // Üye plandan çıkarılınca bağlantısı biter.
  const [g] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [p.guestId]);
  assert.ok(g);
  await asOwner("UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'removed', version = version + 1 WHERE id = $1", [p.guestId]);
  await gone(ta, 'ayrılan üye');
});

test('kimliksiz uç (WEB-01, SES): gönderilen oturum yok sayılır; yabancı kaynak 403; hesaplı üye için de çalışır; iptal edilen planda yalnız görünür', async () => {
  const p = await withDebt('anon');
  const tripId = p.trip.id;
  const t = token(await open(p.org, tripId, p.denizId));
  // Bağlantı Deniz'in: başka birinin oturumuyla açılsa da Deniz'in bilgisi döner, oturuma dokunulmaz.
  const v = seen(await view(t, p.outsider));
  assert.deepEqual([v.memberName, v.netKurus, v.toReceive.length], ['Deniz', 600, 2]);
  assert.equal((await call('GET', '/v1/me', p.outsider)).status, 200);
  const cross = await call<ProblemBody>('POST', '/v1/settlement-links/view', null, { token: t }, { origin: 'https://kotu.example' });
  assert.equal(cross.status, 403, JSON.stringify(cross.body));

  const ver = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  assert.equal((await call('POST', `/v1/trips/${tripId}/status`, p.org, { to: 'cancelled', version: ver })).status, 200);
  assert.equal(seen(await view(t)).canAct, false);
  assert.equal((await send(t, { toMemberId: p.orgId, amountKurus: 1 })).status, 409);
});

test('hız sınırı (RES-01): bağlantı başına sayaç; başka bağlantı etkilenmez', async () => {
  const p = await withDebt('rate');
  const [a, b] = [token(await open(p.org, p.trip.id, p.guestId)), token(await open(p.org, p.trip.id, p.denizId))];
  await roomInWindow();
  let last = 200;
  for (let i = 0; i < TOKEN_LIMIT + 1; i++) last = (await view(a)).status;
  assert.equal(last, 429);
  assert.equal((await view(b)).status, 200);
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
      'settlement-link': [{ limit: 1000, windowSeconds: 600 }],
      'settlement-link-token': [{ limit: TOKEN_LIMIT, windowSeconds: 3_600 }],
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
  await asOwner(`DELETE FROM ledger.settlement_link WHERE trip_id IN (${trips})`, [`link.%.${run}@example.test`]);
  await asOwner(`DELETE FROM ledger.transfer WHERE trip_id IN (${trips})`, [`link.%.${run}@example.test`]);
  await asOwner(`DELETE FROM ledger.expense WHERE trip_id IN (${trips})`, [`link.%.${run}@example.test`]);
  await asOwner(`DELETE FROM trips.trip WHERE id IN (${trips})`, [`link.%.${run}@example.test`]);
});
