// Destek görünümü uçtan uca (ADM-08; A-08; 0080; 43-openapi-admin.yaml): tam adresle arama, maskeli kart ve plan, gerekçeli maske
// kaldırma, misafir birleştirme, destekten hesap silme → worker e-postası → geri alma. Rol ve yeniden doğrulama (AZ-01, AZ-05, SES-03),
// fazla alan (API-02), tekrar ve yarış (BUS-02, BUS-04), oturum iptali (SES-04), kayıt ve sızıntı (LOG-01, LOG-02).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AdminSchemas } from '@travel/contract';
import { Redis } from 'ioredis';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { GuestSessions } from '../src/modules/identity/guest-sessions.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SupportDeletionCleanup } from '../src/modules/identity/support-deletion-cleanup.js';
import { AccountDeletionNoticeHandler } from '../src/modules/notifications/account-deletion-notice.js';
import { GUEST_COOKIE, SESSION_COOKIE } from '../src/platform/access.js';
import { Analytics } from '../src/platform/analytics.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Card = AdminSchemas['SupportUserMasked'];
type User = AdminSchemas['SupportUser'];
type Trip = AdminSchemas['SupportTripMasked'];
type Deletion = AdminSchemas['DeletionRequest'];

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let site: NestExpressApplication;
let worker: INestApplicationContext | undefined;
let base = '';
let siteBase = '';
let mailDir = '';
interface Who { client: Client; id: string }
let boss: Who;
let support: Who;
/** Yetkili ama son beş dakikada doğrulanmamış. */
let staleBoss: Who;
let staleSupport: Who;
let editor: Who;

async function person(label: string, role: string): Promise<Who> {
  const { client, me } = await signIn(createAccount(label, run, PASSWORD), PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { client, id: me.id };
}
const key = (): Record<string, string> => ({ 'idempotency-key': randomUUID() });
const send = <T = Problem>(who: Who, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => call<T>(method, `/admin/v1/support/${path}`, who.client, body, extra);
function problem(res: { status: number; body: Problem }, status: number, code: string, pointer?: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  if (pointer !== undefined) assert.ok(res.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(res.body));
}
async function ok<T>(who: Who, method: string, path: string, body?: unknown, status = 200, extra: Record<string, string> = {}): Promise<T> {
  const r = await send<T & Problem>(who, method, path, body, extra);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body;
}
const audits = (action: string, id: string) =>
  asOwner<{ outcome: string; actor_id: string; reason: string | null; after: Record<string, unknown> | null }>('SELECT outcome, actor_id, reason, after FROM platform.audit_log WHERE action = $1 AND object_id = $2 ORDER BY id', [action, id]);
const events = async (type: string, id: string) =>
  (await asOwner<{ n: number }>(`SELECT count(*)::integer AS n FROM platform.security_event WHERE event_type = $1 AND details::text LIKE $2`, [type, `%${id}%`]))[0]?.n;
/** Olay ayrı bağlantıda, yanıttan sonra yazılır. */
async function eventually(check: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(what);
}

// ---- Örnek hesaplar ve plan ----

const address = (label: string) => `destek.${label}.${run}@example.test`;
async function account(label: string, name: string): Promise<string> {
  const [u] = await asOwner<{ id: string }>(`INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id`, [address(label), name]);
  return u?.id ?? '';
}
interface Plan { id: string; organizer: string; can: string; canK: string; owner: string }
async function plan(label: string): Promise<Plan> {
  const owner = await account(label, 'Şule Işık');
  const [t] = await asOwner<{ id: string }>(`INSERT INTO trips.trip (id, title, status, created_by_user_id, active_member_count) VALUES (uuidv7(), 'Göl kenarı', 'planning', $1, 3) RETURNING id`, [owner]);
  const id = t?.id ?? '';
  const add = async (user: string | null, name: string, role: string) =>
    (await asOwner<{ id: string }>(`INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), $1, $2, $3, $4) RETURNING id`, [id, user, name, role]))[0]?.id ?? '';
  return { id, owner, organizer: await add(owner, 'Şule Işık', 'organizer'), can: await add(null, 'Can', 'guest'), canK: await add(null, 'Can K.', 'guest') };
}
const merge = (p: Plan, over: Record<string, unknown> = {}) => ({
  sourceMemberId: p.canK, targetMemberId: p.can, sourceDisplayName: 'Can K.', targetDisplayName: 'Can', reason: 'Misafir iki cihazdan katılmış, onayı kayıtta', ticketRef: 'DSK-1042', tripVersion: 1, ...over,
});

// ---- Site tarafı ----

async function visit(method: string, path: string, cookie: string, token?: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await fetch(`${siteBase}${path}`, { method, headers: { origin: 'http://127.0.0.1:3000', cookie: token === undefined ? cookie : `${cookie}; ${CSRF_COOKIE}=${token}`, ...(token === undefined ? {} : { [CSRF_HEADER]: token }) } });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}
async function siteLogin(userId: string): Promise<{ cookie: string; token: string }> {
  const s = await site.get<Db>(DATABASE).transaction().execute((trx) => site.get(Sessions).issue(trx, userId, undefined, { authenticated: true }));
  return { cookie: `${SESSION_COOKIE}=${s.token}`, token: issueCsrfToken(process.env.CSRF_KEY as string, s.id) };
}
async function mails(to: string): Promise<string[]> {
  const all = await Promise.all((await readdir(mailDir)).filter((f) => f.endsWith('.eml')).map((f) => readFile(join(mailDir, f), 'utf8')));
  return all.filter((t) => t.includes(`To: ${to}\r\n`));
}

before(async () => {
  await migrateTestDb();
  mailDir = await mkdtemp(join(tmpdir(), 'travel-support-mail-'));
  useTestEnv({ MAIL_FILE_DIR: mailDir });
  for (const k of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[k];
  for (const k of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${k}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-dsk-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 600 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  const r = new Redis(process.env.VALKEY_URL as string);
  await r.flushdb();
  r.disconnect();
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const { createApiApp } = await import('../src/bootstrap.js');
  site = await createApiApp();
  await site.listen(0, '127.0.0.1');
  siteBase = `http://127.0.0.1:${(site.getHttpServer().address() as AddressInfo).port}`;
  const { createWorkerApp } = await import('../src/worker-app.js');
  worker = await createWorkerApp();
  boss = await person('dsa', 'admin');
  support = await person('dss', 'support');
  staleBoss = await person('dsb', 'admin');
  staleSupport = await person('dst', 'support');
  editor = await person('dse', 'ops_editor');
  await asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = ANY($1::uuid[]) AND revoked_at IS NULL', [[boss.id, support.id]]);
});

after(async () => {
  await app?.close();
  await site.close();
  await worker?.close();
});

test('arama: yalnız tam adres, gövdede; sonuç maskeli ve her deneme kayıtlı (AZ-05, API-02, PRS-01, LOG-01, LOG-02)', async () => {
  const p = await plan('arama');
  const email = address('arama');
  problem(await send(editor, 'POST', 'users/search', { email }), 403, 'forbidden');
  // Adres satırında e-posta kabul edilmez: eski uç yok, yeni uç sorgu almaz (LOG-02).
  assert.equal((await send(support, 'GET', `users?email=${encodeURIComponent(email)}`)).status, 404);
  problem(await send(support, 'POST', `users/search?email=${encodeURIComponent(email)}`, { email }), 422, 'validation-failed');
  for (const bad of ['destek', 'destek.%@example.test,', `*@example.test`.repeat(2), 'a@b']) problem(await send(support, 'POST', 'users/search', { email: bad }), 422, 'validation-failed', '/email');
  problem(await send(support, 'POST', 'users/search', { email, displayName: 'Şule' }), 422, 'validation-failed', '/displayName');

  for (const [who, typed] of [[support, `  ${email.toUpperCase()} `], [staleSupport, email], [boss, email.replace('@', '＠')]] as const) {
    const found = await ok<{ items: Card[] }>(who, 'POST', 'users/search', { email: typed });
    assert.equal(found.items.length, 1, typed);
    assert.deepEqual(validate('#/components/schemas/SupportUserMasked', { ...(found.items[0] as Card) }), []);
    assert.deepEqual([found.items[0]?.id, found.items[0]?.emailMasked, found.items[0]?.activeTripCount], [p.owner, 'd***@e***.test', 1]);
    assert.ok(!JSON.stringify(found).includes(run), 'adres yanıtta açık değil');
  }
  assert.deepEqual(await ok(support, 'POST', 'users/search', { email: `yok.${email}` }), { items: [] });
  // `%` geçerli bir adres karakteridir ama arama işareti olarak çalışmaz.
  assert.deepEqual(await ok(support, 'POST', 'users/search', { email: `destek.%.${run}@example.test` }), { items: [] });
  const log = await asOwner<{ object_id: string | null; after: Record<string, unknown> }>(`SELECT object_id, after FROM platform.audit_log WHERE action = 'identity.user.support_search' AND actor_id = $1 AND outcome = 'success' ORDER BY id`, [support.id]);
  assert.deepEqual(log, [
    { object_id: p.owner, after: { found: true, emailMasked: 'd***@e***.test' } }, { object_id: null, after: { found: false, emailMasked: 'y***@e***.test' } }, { object_id: null, after: { found: false, emailMasked: 'd***@e***.test' } }]);
});

test('kart ve plan: yalnız maskeli alanlar; tutar, oy, IBAN ve üye adı yok; silinmiş plan görünmez (AZ-04, API-02)', async () => {
  const p = await plan('kart');
  problem(await send(editor, 'GET', `users/${p.owner}`), 403, 'forbidden');
  problem(await send(editor, 'GET', `trips/${p.id}`), 403, 'forbidden');
  for (const path of [`users/${randomUUID()}`, `trips/${randomUUID()}`]) problem(await send(support, 'GET', path), 404, 'not-found');
  assert.equal((await send(support, 'GET', 'users/1')).status, 404);

  const user = await ok<User>(support, 'GET', `users/${p.owner}`);
  assert.deepEqual(validate('#/components/schemas/SupportUser', { ...user }), []);
  assert.deepEqual(user.trips.map((t) => [t.id, t.title, t.status, t.role, t.memberCount]), [[p.id, 'Göl kenarı', 'planning', 'organizer', 3]]);
  assert.ok(!JSON.stringify(user).includes(run));

  const trip = await ok<Trip>(boss, 'GET', `trips/${p.id}`);
  assert.deepEqual(validate('#/components/schemas/SupportTripMasked', { ...trip }), []);
  assert.deepEqual(trip.members.map((m) => [m.id, m.displayNameMasked, m.isGuest]), [[p.organizer, 'Ş***', false], [p.can, 'C***', true], [p.canK, 'C***', true]]);
  assert.ok(!/Can|Şule|Işık|kurus|vote|iban/i.test(JSON.stringify(trip)));
  assert.deepEqual((await audits('trips.trip.support_view', p.id)).map((a) => a.actor_id), [boss.id]);
  assert.deepEqual((await audits('identity.user.support_view', p.owner)).map((a) => a.actor_id), [support.id]);

  await asOwner(`UPDATE trips.trip SET deleted_at = now(), purge_after = now() + interval '1 day' WHERE id = $1`, [p.id]);
  problem(await send(support, 'GET', `trips/${p.id}`), 404, 'not-found');
  assert.deepEqual((await ok<User>(support, 'GET', `users/${p.owner}`)).trips, []);
});

test('maske kaldırma: yalnız yeniden doğrulamış admin, gerekçe ve kayıt numarasıyla; yanıt denetim kaydını gösterir (ADM-08 AC1; SES-03, LOG-01)', async () => {
  const id = await account('maske', 'Derya');
  const email = address('maske');
  const body = { fields: ['email'], reason: 'Kullanıcıya kayıtlı adresinden yanıt yazılacak', ticketRef: 'DSK-1042' };
  const refused = await send(support, 'POST', `users/${id}/unmask`, body);
  problem(refused, 403, 'forbidden');
  problem(await send(staleBoss, 'POST', `users/${id}/unmask`, body), 401, 'reauth-required');
  problem(await send(boss, 'POST', `users/${id}/unmask`, { ...body, reason: 'kısa' }), 422, 'validation-failed', '/reason');
  problem(await send(boss, 'POST', `users/${id}/unmask`, { ...body, reason: '           ' }), 422, 'validation-failed', '/reason');
  problem(await send(boss, 'POST', `users/${id}/unmask`, { ...body, ticketRef: email }), 422, 'validation-failed', '/ticketRef');
  problem(await send(boss, 'POST', `users/${id}/unmask`, { ...body, fields: ['iban'] }), 422, 'validation-failed');
  problem(await send(boss, 'POST', `users/${randomUUID()}/unmask`, body), 404, 'not-found');
  assert.equal((await audits('identity.user.support_unmask', id)).filter((a) => a.outcome === 'success').length, 0);

  const out = await ok<AdminSchemas['UnmaskResult']>(boss, 'POST', `users/${id}/unmask`, { ...body, reason: `Yanıt ${email} adresine yazılacak` });
  assert.deepEqual(validate('#/components/schemas/UnmaskResult', { ...out }), []);
  assert.deepEqual([out.userId, out.email], [id, email]);
  const [row] = await asOwner<Record<string, unknown>>('SELECT action, actor_id, object_id, reason, after FROM platform.audit_log WHERE id = $1', [out.auditLogId]);
  assert.deepEqual(row, { action: 'identity.user.support_unmask', actor_id: boss.id, object_id: id, reason: 'Yanıt [REDACTED] adresine yazılacak', after: { fields: ['email'], ticketRef: 'DSK-1042' } });
  await eventually(async () => (await events('support.user.unmasked', id)) === 1, 'güvenlik olayı yazılmadı');
  // Kişi adresinin açıldığını bildirim kutusunda görür; kimin baktığı ve talep numarası yazmaz (G-120).
  const notes = await asOwner<{ title: string; body: string }>("SELECT title, body FROM notifications.notification WHERE recipient_user_id = $1 AND type = 'support_access'", [id]);
  assert.equal(notes.length, 1, 'reddedilen denemeler bildirim yazmaz');
  assert.doesNotMatch(JSON.stringify(notes), /DSK-1042|@/);
});

test('birleştirme: adlar destek kaydından; yanlış ad kayda girer, kaynak oturumu kapanır, yinelenen istek ikinci kez çalışmaz (BUS-02, BUS-04, SES-04)', async () => {
  const p = await plan('birlesme');
  const path = `trips/${p.id}/member-merges`;
  const db = site.get<Db>(DATABASE);
  const guest = await db.transaction().execute((trx) => site.get(GuestSessions).issue(trx, p.id, p.canK));
  const stays = await db.transaction().execute((trx) => site.get(GuestSessions).issue(trx, p.id, p.can));
  assert.equal((await visit('GET', `/v1/trips/${p.id}`, `${GUEST_COOKIE}=${guest.token}`)).status, 200);

  problem(await send(support, 'POST', path, merge(p)), 400, 'idempotency-key-missing');
  problem(await send(boss, 'POST', path, merge(p), key()), 403, 'forbidden');
  problem(await send(staleSupport, 'POST', path, merge(p), key()), 401, 'reauth-required');
  problem(await send(support, 'POST', path, merge(p, { targetMemberId: p.canK, targetDisplayName: 'Can K.' }), key()), 422, 'validation-failed', '/targetMemberId');
  problem(await send(support, 'POST', path, merge(p, { sourceMemberId: p.organizer, sourceDisplayName: 'Şule Işık' }), key()), 422, 'validation-failed', '/sourceMemberId');
  problem(await send(support, 'POST', path, merge(p, { sourceMemberId: randomUUID() }), key()), 422, 'validation-failed', '/sourceMemberId');
  problem(await send(support, 'POST', `trips/${randomUUID()}/member-merges`, merge(p), key()), 404, 'not-found');
  // Hangi adın tutmadığı söylenmez; iki yanlış da aynı yanıtı verir.
  const wrong = [await send(support, 'POST', path, merge(p, { sourceDisplayName: 'Cem' }), key()), await send(support, 'POST', path, merge(p, { targetDisplayName: 'Cem' }), key())];
  for (const r of wrong) problem(r, 422, 'validation-failed', '/sourceDisplayName');
  assert.deepEqual(wrong[0]?.body.errors, wrong[1]?.body.errors);
  assert.deepEqual((await audits('trips.member.support_merge', p.id)).map((a) => [a.outcome, a.reason]), [['denied', 'validation-failed'], ['denied', 'validation-failed']]);

  const stale = await send<Problem & { currentVersion: number; current: Trip }>(support, 'POST', path, merge(p, { tripVersion: 7 }), key());
  problem(stale, 409, 'version-conflict');
  assert.equal(stale.body.currentVersion, 1);
  assert.deepEqual(validate('#/components/schemas/SupportTripMasked', { ...stale.body.current }), []);

  const k = key();
  const first = await send(support, 'POST', path, merge(p, { sourceDisplayName: ' can  k. ' }), k);
  assert.equal(first.status, 204, JSON.stringify(first.body));
  assert.equal((await send(support, 'POST', path, merge(p, { sourceDisplayName: ' can  k. ' }), k)).status, 204, 'aynı anahtar ilk yanıtı alır');
  problem(await send(support, 'POST', path, merge(p), k), 422, 'idempotency-key-reused');
  problem(await send(support, 'POST', path, merge(p, { tripVersion: 2 }), key()), 422, 'validation-failed', '/sourceMemberId');
  const done = (await audits('trips.member.support_merge', p.id)).filter((a) => a.outcome === 'success');
  assert.deepEqual(done.map((a) => [a.actor_id, a.after?.targetMemberId, a.after?.revokedSessions, a.after?.ticketRef]), [[support.id, p.can, 1, 'DSK-1042']]);
  const after_ = await ok<Trip>(support, 'GET', `trips/${p.id}`);
  assert.deepEqual([after_.version, after_.members.map((m) => m.id)], [2, [p.organizer, p.can]]);
  assert.equal((await visit('GET', `/v1/trips/${p.id}`, `${GUEST_COOKIE}=${guest.token}`)).status, 401, 'kaldırılan kaydın cihazı çıkar');
  assert.equal((await visit('GET', `/v1/trips/${p.id}`, `${GUEST_COOKIE}=${stays.token}`)).status, 200);

  // İki kişi aynı anda birleştirirse yalnız biri geçer.
  const race = await plan('yaris');
  const both = await Promise.all([send(support, 'POST', `trips/${race.id}/member-merges`, merge(race), key()), send(support, 'POST', `trips/${race.id}/member-merges`, merge(race, { targetMemberId: race.organizer, targetDisplayName: 'ŞULE IŞIK' }), key())]);
  assert.deepEqual(both.map((r) => r.status).sort(), [204, 409]);
  await asOwner(`UPDATE trips.trip SET status = 'cancelled' WHERE id = $1`, [race.id]);
  problem(await send(support, 'POST', `trips/${race.id}/member-merges`, merge(race, { tripVersion: 3 }), key()), 409, 'invalid-state');
});

test('destekten hesap silme: 14 gün, oturumlar hemen biter, e-posta bir kez gider, analitik satırları silinir, kişi geri alabilir (ACC-05, SES-04, BUS-04, PLT-01)', async () => {
  const id = await account('silme', 'Mert');
  const email = address('silme');
  const { cookie } = await siteLogin(id);
  assert.equal((await visit('GET', '/v1/me', cookie)).status, 200);
  const ref = site.get(Analytics).actorRef(id);
  await asOwner(`INSERT INTO platform.analytics_event (event_name, actor_ref) VALUES ('radar_search_submitted', $1)`, [ref]);
  const body = { userId: id, channel: 'email', reason: 'Hesap sahibi kayıtlı adresinden silme istedi', ticketRef: 'DSK-1043' };
  problem(await send(support, 'POST', 'deletion-requests', body), 400, 'idempotency-key-missing');
  problem(await send(boss, 'POST', 'deletion-requests', body, key()), 403, 'forbidden');
  problem(await send(staleSupport, 'POST', 'deletion-requests', body, key()), 401, 'reauth-required');
  problem(await send(support, 'POST', 'deletion-requests', { ...body, channel: 'self' }, key()), 422, 'validation-failed', '/channel');
  problem(await send(support, 'POST', 'deletion-requests', { ...body, userId: randomUUID() }, key()), 422, 'validation-failed', '/userId');
  assert.equal((await visit('GET', '/v1/me', cookie)).status, 200, 'reddedilen istek oturuma dokunmaz');

  const k = key();
  const made = await ok<Deletion>(support, 'POST', 'deletion-requests', body, 202, k);
  assert.deepEqual(validate('#/components/schemas/DeletionRequest', { ...made }), []);
  assert.deepEqual([made.userId, made.requestedBy, Math.round((Date.parse(made.deletionScheduledAt) - Date.parse(made.createdAt)) / 86_400_000)], [id, support.id, 14]);
  assert.deepEqual(await ok(support, 'POST', 'deletion-requests', body, 202, k), made);
  problem(await send(support, 'POST', 'deletion-requests', body, key()), 409, 'invalid-state');
  assert.equal((await visit('GET', '/v1/me', cookie)).status, 401);
  assert.deepEqual((await audits('identity.user.support_delete_request', id)).map((a) => [a.outcome, a.after?.channel, a.after?.ticketRef]), [['success', 'email', 'DSK-1043']]);
  await eventually(async () => (await events('support.user.deletion_requested', id)) === 1, 'güvenlik olayı yazılmadı');
  const card = await ok<User>(support, 'GET', `users/${id}`);
  assert.deepEqual([card.status, card.deletionScheduledAt], ['pending_deletion', made.deletionScheduledAt]);

  await eventually(async () => (await mails(email)).length === 1, 'bilgilendirme e-postası gelmedi');
  assert.match((await mails(email))[0] ?? '', /Hesab/);
  const notice = worker?.get(AccountDeletionNoticeHandler, { strict: false });
  await notice?.handle({ deletionRequestId: made.id });
  assert.equal((await asOwner(`SELECT 1 FROM notifications.email_outbox WHERE dedupe_key = $1`, [`account-deletion-${made.id}`])).length, 1, 'yinelenen iş ikinci ileti yazmaz');

  const sweeper = site.get(SupportDeletionCleanup);
  assert.ok((await sweeper.sweep()) >= 1);
  assert.equal(await sweeper.sweep(), 0);
  assert.equal((await asOwner('SELECT 1 FROM platform.analytics_event WHERE actor_ref = $1', [ref])).length, 0);

  const back = await siteLogin(id);
  assert.equal((await visit('POST', '/v1/me/restore', back.cookie, back.token)).status, 200);
  assert.equal((await ok<User>(support, 'GET', `users/${id}`)).status, 'active');

  // Geri alınan talebin gecikmiş işi ileti yazmaz.
  const lateUser = await account('gec', 'Ece');
  const late = await ok<Deletion>(support, 'POST', 'deletion-requests', { ...body, userId: lateUser }, 202, key());
  await eventually(async () => (await mails(address('gec'))).length === 1, 'ikinci e-posta gelmedi');
  const again = await siteLogin(lateUser);
  assert.equal((await visit('POST', '/v1/me/restore', again.cookie, again.token)).status, 200);
  await asOwner(`DELETE FROM notifications.email_outbox WHERE dedupe_key = $1`, [`account-deletion-${late.id}`]);
  await notice?.handle({ deletionRequestId: late.id });
  assert.equal((await asOwner(`SELECT 1 FROM notifications.email_outbox WHERE dedupe_key = $1`, [`account-deletion-${late.id}`])).length, 0);
});

test('destek işlemlerinin hiçbir kaydında açık adres ya da üye adı yok (LOG-02)', async () => {
  const [r] = await asOwner<{ n: number }>(
    `SELECT (SELECT count(*) FROM platform.audit_log a WHERE a.actor_id = ANY($1::uuid[]) AND (a::text LIKE $2 OR a::text LIKE '%Can K.%'))
          + (SELECT count(*) FROM platform.security_event e WHERE e.actor_id = ANY($1::uuid[]) AND e::text LIKE $2)
          + (SELECT count(*) FROM platform.idempotency_key k WHERE k.actor_id = ANY($1::uuid[]) AND (k::text LIKE $2 OR k::text LIKE '%Can K.%'))
          + (SELECT count(*) FROM platform.outbox o WHERE o.event_type = 'account.deletion_scheduled' AND o::text LIKE $2) AS n`,
    [[boss.id, support.id, staleBoss.id, staleSupport.id], `%destek.%${run}%`],
  );
  assert.equal(Number(r?.n), 0);
});
