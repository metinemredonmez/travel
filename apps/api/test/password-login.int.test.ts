// Şifreyle giriş ve şifre belirleme uçtan uca (G-69; Karar 30; PWD-01, PWD-03, PWD-04, AUT-02, AUT-05, SES-02, SES-04, RES-01,
// LOG-01, LOG-02). Gerçek PostgreSQL + Valkey; dışarıya istek yok. Bütün şifreler sentetik.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { renderEmail } from '../src/modules/notifications/templates.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { PasswordHasher } from '../src/platform/password-hash.js';
import { DATABASE } from '../src/platform/tokens.js';
import { asOwner, dbNow, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type User = Schemas['User'];
type Auth = Schemas['AuthResult'];
interface Problem {
  code: string;
  title: string;
  detail: string;
  errors?: { pointer: string; code: string }[];
}
interface Client {
  jar: Map<string, string>;
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
const GOOD = 'example mor zeytin iskele 42';
const OTHER = 'example sakin koyda uzun yol';
let app: NestExpressApplication;
let base = '';
let redis: Redis;

const email = (label: string): string => `sifre.${label}.${run}@example.test`;
const client = (): Client => ({ jar: new Map() });

async function person(label: string, displayName = 'Ece'): Promise<{ id: string; client: Client }> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
    [email(label), displayName],
  );
  assert.ok(u);
  return { id: u.id, client: await codeSession(u.id) };
}

/** E-posta koduyla yeni açılmış oturumla aynı durum: doğrulama anı şimdi, yalnız şifreli değil. */
async function codeSession(userId: string): Promise<Client> {
  const s = await app.get<Db>(DATABASE).transaction().execute((trx) => app.get(Sessions).issue(trx, userId, undefined, { authenticated: true }));
  return { jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, issueCsrfToken(process.env.CSRF_KEY as string, s.id)]]) };
}

async function call<T>(method: string, path: string, c: Client, body?: unknown): Promise<{ status: number; body: T; text: string; headers: Headers }> {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (c.jar.size > 0) headers.cookie = [...c.jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const csrf = c.jar.get(CSRF_COOKIE);
  if (method !== 'GET' && csrf !== undefined) headers[CSRF_HEADER] = csrf;
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  for (const line of res.headers.getSetCookie()) {
    const pair = line.slice(0, line.indexOf(';'));
    const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
    if (value === '' || /Max-Age=0(;|$)/.test(line)) c.jar.delete(name);
    else c.jar.set(name, value);
  }
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, text, headers: res.headers };
}

const login = (c: Client, address: string, password: string) => call<Auth & Problem>('POST', '/v1/auth/password/login', c, { email: address, password });
const put = (c: Client, newPassword: string) => call<User & Problem>('PUT', '/v1/me/password', c, { newPassword });
const remove = (c: Client) => call<User & Problem>('DELETE', '/v1/me/password', c);
const me = (c: Client) => call<User & Problem>('GET', '/v1/me', c);
const mails = (label: string) =>
  asOwner<{ category: string; payload: { change: string } }>(
    "SELECT category, payload FROM notifications.email_outbox WHERE to_address = $1 AND template_code = 'password_changed' ORDER BY created_at, id",
    [email(label)],
  );
const events = (type: string, extra = 'true', params: unknown[] = []) =>
  asOwner<{ reason_code: string | null; actor_id: string | null; details: unknown }>(
    `SELECT reason_code, actor_id::text, details FROM platform.security_event WHERE event_type = '${type}' AND ${extra} ORDER BY occurred_at`,
    params,
  );
const setFlag = async (on: boolean): Promise<void> => {
  await asOwner("UPDATE platform.feature_flag SET enabled = $1 WHERE key = 'auth.password.enabled'", [on]);
  app.get(FeatureFlags).invalidate();
};

test('belirle, gir, değiştir: kodla girilmiş oturum ister; öbür oturumlar kapanır; e-posta, denetim ve olay yazılır; şifre hiçbir kayıtta yok', async () => {
  const ece = await person('ana');
  const phone = await codeSession(ece.id);
  assert.deepEqual((await me(ece.client)).body.authMethods, ['email_otp']);

  const set = await put(ece.client, GOOD);
  assert.equal(set.status, 200, set.text);
  assert.deepEqual(validate('#/components/schemas/User', set.body), []);
  assert.deepEqual(set.body.authMethods, ['email_otp', 'password']);
  assert.equal(set.headers.get('cache-control'), 'private, no-store');
  assert.equal((await me(ece.client)).status, 200, 'şifreyi belirleyen oturum sürer');
  assert.equal((await me(phone)).status, 401, 'öbür oturum kapanır (SES-04)');

  // Şifreyle giriş: yeni oturum kimliği, hesap ve misafir alanları; adres büyük harfle de aynı hesap (PRS-01).
  const web = client();
  const ok = await login(web, email('ana').toUpperCase(), GOOD);
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(validate('#/components/schemas/AuthResult', ok.body), []);
  assert.deepEqual([ok.body.user?.id, ok.body.isNewUser, ok.body.tokens, ok.body.claimableGuestMembership], [ece.id, false, null, null]);
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.equal((await me(web)).status, 200);

  // Yalnız şifreyle açılan oturum hassas işlemi açmaz (AUT-05): şifre, silme, döküm ve kaldırma e-posta kodu ister.
  for (const r of [await put(web, OTHER), await remove(web), await call<Problem>('DELETE', '/v1/me', web), await call<Problem>('POST', '/v1/me/export', web)]) {
    assert.deepEqual([r.status, r.body.code], [401, 'reauth-required']);
  }
  // İkinci şifreli giriş eski oturumu kapatır (SES-02).
  const before = new Map(web.jar);
  assert.equal((await login(web, email('ana'), GOOD)).status, 200);
  assert.notEqual(web.jar.get(SESSION_COOKIE), before.get(SESSION_COOKIE));
  assert.equal((await me({ jar: before })).status, 401);

  // Değiştirme: eski şifre artık geçmez, şifreli oturum da kapanır.
  assert.equal((await put(ece.client, OTHER)).status, 200);
  assert.equal((await me(web)).status, 401);
  assert.equal((await login(client(), email('ana'), GOOD)).status, 400);
  assert.equal((await login(client(), email('ana'), OTHER)).status, 200);
  assert.deepEqual((await mails('ana')).map((m) => [m.category, m.payload]), [['security', { change: 'set' }], ['security', { change: 'changed' }]]);

  // Kaldırma: şifre yolu kapanır; ikinci kaldırma aynı yanıt, yeni e-posta yok.
  const gone = await remove(ece.client);
  assert.deepEqual([gone.status, gone.body.authMethods], [200, ['email_otp']]);
  assert.deepEqual(validate('#/components/schemas/User', gone.body), []);
  assert.equal((await remove(ece.client)).status, 200);
  assert.equal((await login(client(), email('ana'), OTHER)).status, 400);
  assert.deepEqual((await mails('ana')).map((m) => m.payload.change), ['set', 'changed', 'removed']);

  const audit = await asOwner<{ action: string; after: Record<string, unknown> }>(
    "SELECT action, after FROM platform.audit_log WHERE actor_id = $1 AND action LIKE 'identity.user.password%' ORDER BY occurred_at", [ece.id]);
  assert.deepEqual(audit.map((a) => [a.action, a.after['change']]), [
    ['identity.user.password_set', 'set'], ['identity.user.password_set', 'changed'], ['identity.user.password_remove', 'removed'],
  ]);
  const own = await events('account.password.changed', 'actor_id = $1', [ece.id]);
  assert.equal(own.length, 2);
  assert.equal((await events('account.password.removed', 'actor_id = $1', [ece.id])).length, 1);
  const [stored] = await asOwner<{ dump: string }>(
    `SELECT string_agg(x::text, ' ') AS dump FROM (
       SELECT to_jsonb(a) AS x FROM platform.audit_log a WHERE a.actor_id = $1
       UNION ALL SELECT to_jsonb(e) FROM platform.security_event e WHERE e.actor_id = $1
       UNION ALL SELECT to_jsonb(o) FROM notifications.email_outbox o WHERE o.to_address = $2) s`, [ece.id, email('ana')]);
  for (const secret of [GOOD, OTHER, 'argon2id']) assert.ok(!stored?.dump.includes(secret), 'şifre ya da özeti kayda girdi');
});

test('başarısız giriş ayırt edilmez (AUT-02): bilinmeyen adres, şifresiz hesap, yanlış şifre ve askıdaki hesap aynı yanıt; olayda adres yok, neden var; silinmeyi bekleyen hesap girebilir', async () => {
  await person('sifresiz');
  const wrong = await person('yanlis');
  const held = await person('askida');
  const leaving = await person('gidiyor');
  for (const p of [wrong, held, leaving]) assert.equal((await put(p.client, GOOD)).status, 200);
  await asOwner("UPDATE identity.app_user SET status = 'suspended' WHERE id = $1", [held.id]);
  await asOwner("UPDATE identity.app_user SET status = 'pending_deletion', deletion_requested_at = now(), deletion_effective_at = now() + interval '14 days' WHERE id = $1", [leaving.id]);

  const since = await dbNow();
  const tries = [
    await login(client(), email('yok'), GOOD), await login(client(), email('sifresiz'), GOOD),
    await login(client(), email('yanlis'), OTHER), await login(client(), email('askida'), GOOD),
  ];
  for (const r of tries) {
    assert.deepEqual([r.status, r.body.code, r.body.title, r.body.detail], [400, 'login-invalid', 'Giriş yapılamadı', tries[0]?.body.detail]);
    assert.deepEqual(validate('#/components/schemas/Problem', r.body), []);
    assert.equal(r.headers.getSetCookie().length, 0);
  }
  const seen = await events('auth.password.failed', 'occurred_at >= $1', [since]);
  assert.deepEqual(seen.map((e) => [e.reason_code, e.actor_id]).sort(), [['no_password', null], ['suspended', null], ['unknown_account', null], ['wrong_password', null]]);
  assert.ok(!JSON.stringify(seen).includes('example.test'));

  // Silinmeyi bekleyen hesap girer; yalnız profil, geri alma ve çıkış açıktır (ACC-05 AC1).
  const c = client();
  const back = await login(c, email('gidiyor'), GOOD);
  assert.deepEqual([back.status, back.body.user?.status], [200, 'pending_deletion']);
  const blocked = await put(c, OTHER);
  assert.deepEqual([blocked.status, blocked.body.code], [403, 'account-pending-deletion']);
  assert.equal((await call('POST', '/v1/me/restore', c)).status, 200);
});

test('şifre kuralı (PWD-01, PWD-03): 15 karakter alt sınırı, yaygın ve kişisel şifre 422; uzun cümle, boşluk ve Türkçe karakter serbest; gövde kapalı', async () => {
  const p = await person('kural', 'Zeynep');
  const cases: [string, string][] = [
    ['kisa bir sifre', 'min_length'], ['qwertyuiop12345', 'password_common'], ['aaaaaaaaaaaaaaaa', 'password_common'],
    ['Zeynep uzun bir cumle', 'password_context'], ['my travel password yes', 'password_context'],
  ];
  for (const [value, code] of cases) {
    const r = await put(p.client, value);
    assert.deepEqual([r.status, r.body.errors?.map((e) => [e.pointer, e.code])], [422, [['/newPassword', code]]], value);
    assert.ok(!r.text.includes(value), 'şifre yanıtta geri dönmez');
  }
  assert.equal((await call('PUT', '/v1/me/password', p.client, { newPassword: 'x'.repeat(129) })).status, 422);
  assert.equal((await call('PUT', '/v1/me/password', p.client, { newPassword: GOOD, userId: p.id })).status, 422);
  assert.equal((await asOwner('SELECT 1 FROM identity.user_password WHERE user_id = $1', [p.id])).length, 0);
  assert.equal((await put(p.client, 'ışıklı göl kıyısında çay')).status, 200);
  // Aynı şifrenin ayrışık Unicode biçimi de geçer (NFKC).
  assert.equal((await login(client(), email('kural'), 'ışıklı göl kıyısında çay'.normalize('NFD'))).status, 200);
});

test('kapı: kimliksiz ve eski oturum reddedilir; CSRF ve Origin denetlenir; bayrak kapalıyken giriş ve belirleme 404, kaldırma sürer', async () => {
  const p = await person('kapi');
  assert.equal((await put(client(), GOOD)).status, 401);
  assert.equal((await put(p.client, GOOD)).status, 200);

  await asOwner("UPDATE identity.session SET authenticated_at = now() - interval '11 minutes' WHERE user_id = $1", [p.id]);
  assert.deepEqual((({ status, body }) => [status, body.code])(await put(p.client, OTHER)), [401, 'reauth-required']);
  await asOwner('UPDATE identity.session SET authenticated_at = now() WHERE user_id = $1', [p.id]);

  const noCsrf: Client = { jar: new Map([[SESSION_COOKIE, p.client.jar.get(SESSION_COOKIE) as string]]) };
  assert.deepEqual((({ status, body }) => [status, body.code])(await put(noCsrf, OTHER)), [403, 'csrf-failed']);
  const cross = await fetch(`${base}/v1/auth/password/login`, {
    method: 'POST', headers: { origin: 'https://baska.example', 'content-type': 'application/json' }, body: JSON.stringify({ email: email('kapi'), password: GOOD }),
  });
  assert.equal(cross.status, 403);

  await setFlag(false);
  try {
    assert.equal((await login(client(), email('kapi'), GOOD)).status, 404);
    assert.equal((await put(p.client, OTHER)).status, 404);
    const config = await call<Schemas['ClientConfig']>('GET', '/v1/client-config', client());
    assert.equal(config.body.signIn.password, false);
    assert.deepEqual((await remove(p.client)).body.authMethods, ['email_otp']);
  } finally {
    await setFlag(true);
  }
});

test('yarış ve maliyet: doğrulama sürerken şifre değişirse eski şifre oturum açmaz (SES-04); zayıf maliyetli özet girişte yenilenir (PWD-04)', async () => {
  const p = await person('yaris');
  const light = await new PasswordHasher({ cost: { memory: 8192, passes: 1, parallelism: 1 } }).hash(GOOD);
  await asOwner('INSERT INTO identity.user_password (user_id, password_hash) VALUES ($1, $2)', [p.id, light]);
  assert.equal((await login(client(), email('yaris'), GOOD)).status, 200);
  const [row] = await asOwner<{ password_hash: string; same: boolean }>('SELECT password_hash, changed_at = created_at AS same FROM identity.user_password WHERE user_id = $1', [p.id]);
  assert.match(row?.password_hash ?? '', /m=19456,t=2,p=1/);
  assert.equal(row?.same, true, 'maliyet yenilemesi şifre değişikliği sayılmaz');

  // Aynı anda gelen girişler ve değiştirme: sonunda yalnız değiştiren oturum ile yeni şifreyle açılanlar kalır.
  const attempts = Array.from({ length: 6 }, () => client());
  await Promise.all([...attempts.map((c) => login(c, email('yaris'), GOOD)), put(p.client, OTHER)]);
  for (const c of attempts) if (c.jar.has(SESSION_COOKIE)) assert.equal((await me(c)).status, 401, 'eski şifreyle açılan oturum kaldı');
  assert.equal((await me(p.client)).status, 200);
});

test('sınır (AUT-02, RES-01): aynı adres ve IP çifti 15 dakikada 10 denemede durur; var olmayan adreste de aynı; kod yolu etkilenmez', async () => {
  const p = await person('sinir');
  assert.equal((await put(p.client, GOOD)).status, 200);
  for (const address of [email('sinir'), email('hic-yok')]) {
    await redis.flushdb();
    for (let i = 0; i < 10; i++) assert.equal((await login(client(), address, OTHER)).status, 400);
    const over = await login(client(), address, GOOD);
    assert.deepEqual([over.status, over.body.code], [429, 'rate-limited'], address);
  }
  const code = await call('POST', '/v1/auth/otp/request', client(), { email: email('sinir'), purpose: 'login' });
  assert.equal(code.status, 202);
});

test('bildirim e-postası (MAIL-01): üç durumun metni; bağlantı yalnız yapılandırılmış siteye; bozuk yük üretilmez', () => {
  const ctx = { appPublicOrigin: 'https://site.example' };
  for (const [change, subject] of [['set', 'Hesabına şifre eklendi'], ['changed', 'Şifren değişti'], ['removed', 'Şifren kaldırıldı']] as const) {
    const m = renderEmail('password_changed', '1', { change }, {}, ctx);
    assert.equal(m.subject, subject);
    assert.match(m.text, /Giriş sayfası: https:\/\/site\.example\/giris/);
  }
  for (const bad of [{}, { change: 'toString' }, { change: 1 }]) assert.throws(() => renderEmail('password_changed', '1', bad, {}, ctx), /template_data_invalid/);
});

before(async () => {
  await migrateTestDb();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  redis = new Redis(url);
  useTestEnv({ RATE_LIMIT_OVERRIDES: JSON.stringify({ 'auth-password': [{ limit: 500, windowSeconds: 600 }], 'password-change': [{ limit: 500, windowSeconds: 3_600 }] }) });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

beforeEach(async () => {
  await redis.flushdb();
});

after(async () => {
  await app.close();
  redis.disconnect();
  const users = 'SELECT id FROM identity.app_user WHERE email_normalized LIKE $1';
  const pattern = [`sifre.%.${run}@example.test`];
  await asOwner(`DELETE FROM identity.session WHERE user_id IN (${users})`, pattern);
  await asOwner('DELETE FROM notifications.email_outbox WHERE to_address LIKE $1', pattern);
  await asOwner(`DELETE FROM identity.deletion_request WHERE subject_id IN (${users})`, pattern);
  await asOwner('DELETE FROM identity.app_user WHERE email_normalized LIKE $1', pattern);
});
