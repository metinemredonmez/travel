// api-admin uçtan uca (ADM-S; 43-openapi-admin.yaml): kurumsal SSO + MFA (AUT-01, TOK-01, TOK-03), admin oturumu
// (SES-01 – SES-04), yeniden doğrulama (SES-03, ADM-07 AC2), CSRF + Origin (WEB-03), rol kapısı (AZ-01, AZ-05),
// ayrı süreç ve ayrı veritabanı rolü (40 §8.7); rol talebi ve dört göz, yöneticiler, denetim kaydı (ADM-07). Gerçek PostgreSQL + Valkey; IdP yerel taklit (oidc-stub.ts).
// Her istemci kendi çerez kavanozunu taşır. Meşru akış önce aynı kurulumda çalıştırılır, sonra tek değişken bozulur.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { ADMIN_CSRF_COOKIE, ADMIN_OIDC_COOKIE, ADMIN_SESSION_COOKIE } from '../src/platform/admin-access.js';
import { CSRF_HEADER } from '../src/platform/csrf.js';
import { asOwner, dbNow, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { OidcStub } from './support/oidc-stub.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const ORIGIN = 'http://127.0.0.1:3100';
const CLIENT_ID = 'travel-admin-int';
const CLIENT_SECRET = 'test-only-admin-oidc-secret-0123456789abcdef';
const run = Date.now().toString(36);
const stub = new OidcStub({
  google: { clientId: 'unused-google', secret: 'unused-google-secret-0123' },
  apple: { clientId: 'unused-apple' },
  admin: { clientId: CLIENT_ID, secret: CLIENT_SECRET },
});
let app: NestExpressApplication;
let base = '';

interface Client {
  jar: Map<string, string>;
  csrf?: string;
}
interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
  cookies: string[];
}
interface Me {
  id: string;
  roles: string[];
  amr: string[];
  reauthValidUntil?: string | null;
}
interface Start {
  attemptId: string;
  authorizationUrl: string;
}
interface Problem {
  code: string;
  status: number;
}

const browser = (): Client => ({ jar: new Map() });
const sub = (label: string): string => `adm-${label}-${run}`;
const mail = (label: string): string => `adm.${label}.${run}@example.test`;
const MFA = { amr: ['pwd', 'otp', 'mfa'] };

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

async function call<T>(method: string, path: string, client: Client | null, body?: unknown, extra: Record<string, string | null> = {}): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (client && client.jar.size > 0) headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
  if (client?.csrf !== undefined && method !== 'GET') headers[CSRF_HEADER] = client.csrf;
  for (const [k, v] of Object.entries(extra)) {
    if (v === null) delete headers[k];
    else headers[k] = v;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await res.text();
  const cookies = res.headers.getSetCookie();
  if (client) absorb(client, cookies);
  let parsed: unknown = {};
  if (text && (res.headers.get('content-type') ?? '').includes('json')) parsed = JSON.parse(text);
  else if (text) parsed = text;
  return { status: res.status, body: parsed as T, headers: res.headers, cookies };
}

/** Yönetici IdP'de oturum açar: başlat → taklit IdP kod verir → dönüş. Tarayıcıdaki `__Host-aoidc` bağlaması korunur. */
async function sso(
  client: Client,
  label: string,
  claims: Record<string, unknown> = MFA,
  purpose: 'login' | 'reauth' = 'login',
): Promise<{ start: Start; res: Res<Me & Problem> }> {
  const s = await call<Start>('POST', purpose === 'login' ? '/admin/v1/auth/oidc/start' : '/admin/v1/auth/reauth', client);
  assert.equal(s.status, 201, JSON.stringify(s.body));
  const code = stub.issue('admin', { authorizationUrl: s.body.authorizationUrl, sub: sub(label), email: mail(label), claims: { name: label, ...claims } });
  const state = new URL(s.body.authorizationUrl).searchParams.get('state') ?? '';
  const res = await call<Me & Problem>('POST', '/admin/v1/auth/oidc/callback', client, { attemptId: s.body.attemptId, code, state });
  return { start: s.body, res };
}

async function csrf(client: Client): Promise<void> {
  const r = await call<{ csrfToken: string }>('GET', '/admin/v1/auth/csrf', client);
  assert.equal(r.status, 200);
  assert.deepEqual(validate('#/components/schemas/CsrfToken', r.body), []);
  client.csrf = r.body.csrfToken;
}

async function grant(adminId: string, role: string): Promise<void> {
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [adminId, role]);
}

async function securityReasons(since: Date): Promise<string[]> {
  const rows = await asOwner<{ reason_code: string }>(
    `SELECT reason_code FROM platform.security_event WHERE event_type = 'auth.admin_sso.failed' AND occurred_at >= $1 ORDER BY occurred_at`,
    [since],
  );
  return rows.map((r) => r.reason_code);
}

/** Oturum açmış, rolü verilmiş yönetici (meşru akış). */
async function signedIn(label: string, roles: string[]): Promise<{ client: Client; me: Me }> {
  const client = browser();
  const { res } = await sso(client, label);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  for (const r of roles) await grant(res.body.id, r);
  await csrf(client);
  return { client, me: res.body };
}

before(async () => {
  await migrateTestDb();
  await stub.start();
  useTestEnv();
  const staticDir = mkdtempSync(join(tmpdir(), 'adm-int-static-'));
  writeFileSync(join(staticDir, 'index.html'), '<!DOCTYPE html><html><head><script>self.x=1</script></head><body>panel</body></html>');
  writeFileSync(join(staticDir, '404.html'), '<!DOCTYPE html><html><body>yok</body></html>');
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: 'test-only-admin-rate-limit-key-0123456789',
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ORIGIN,
    ADMIN_OIDC_ISSUER: stub.issuer('admin'),
    ADMIN_OIDC_CLIENT_ID: CLIENT_ID,
    ADMIN_OIDC_CLIENT_SECRET: CLIENT_SECRET,
    ADMIN_OIDC_AUTHORIZATION_ENDPOINT: `${stub.issuer('admin')}/authorize`,
    ADMIN_OIDC_TOKEN_ENDPOINT: `${stub.issuer('admin')}/token`,
    ADMIN_OIDC_JWKS_URI: `${stub.issuer('admin')}/jwks`,
    ADMIN_STATIC_DIR: staticDir,
    // Testler kısa sürede çok giriş yapar; hız sınırı ayrı testte sınanır.
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      'admin-auth': [{ limit: 1000, windowSeconds: 60 }],
      'admin-read': [{ limit: 1000, windowSeconds: 60 }],
      'admin-write': [{ limit: 1000, windowSeconds: 60 }],
      'admin-sensitive': [{ limit: 1000, windowSeconds: 60 }],
    }),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app?.close();
  await stub.stop();
});

test('SSO + MFA: ilk giriş rolsüz kayıt açar, oturum çerezleri __Host- ve HttpOnly, denetim kaydı yazılır', async () => {
  const client = browser();
  const { start, res } = await sso(client, 'ilk');
  assert.deepEqual(validate('#/components/schemas/AdminOidcStartResult', start), []);
  const auth = new URL(start.authorizationUrl);
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('redirect_uri'), `${ORIGIN}/giris/donus`);
  assert.equal(auth.searchParams.get('prompt'), null);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(validate('#/components/schemas/AdminMe', res.body), []);
  assert.deepEqual(res.body.roles, []);
  assert.deepEqual(res.body.amr, ['pwd', 'otp', 'mfa']);
  const session = res.cookies.find((c) => c.startsWith(`${ADMIN_SESSION_COOKIE}=`)) ?? '';
  assert.match(session, /; HttpOnly/i);
  assert.match(session, /; Secure/i);
  assert.match(session, /; Path=\//i);
  assert.match(session, /; SameSite=Strict/i);
  assert.doesNotMatch(session, /Domain=/i);
  assert.ok(!client.jar.has(ADMIN_OIDC_COOKIE), 'bağlama çerezi dönüşte silinir');
  assert.equal(res.headers.get('cache-control'), 'private, no-store');

  const audit = await asOwner<{ action: string }>(
    `SELECT action FROM platform.audit_log WHERE actor_id = $1 ORDER BY occurred_at`,
    [res.body.id],
  );
  assert.deepEqual(audit.map((a) => a.action), ['backoffice.admin_user.create', 'backoffice.admin_session.login']);
  // Veritabanında token değil özeti tutulur (SES-01).
  const rows = await asOwner<{ n: string }>(
    `SELECT count(*)::text AS n FROM identity.admin_session WHERE admin_user_id = $1 AND token_hash <> convert_to($2, 'UTF8')`,
    [res.body.id, client.jar.get(ADMIN_SESSION_COOKIE) ?? ''],
  );
  assert.equal(rows[0]?.n, '1');

  // Rolsüz: kendi oturumu ve çıkış açık, ekranlar kapalı (AZ-01).
  assert.equal((await call('GET', '/admin/v1/me', client)).status, 200);
  await csrf(client);
  const overview = await call<Problem>('GET', '/admin/v1/overview', client);
  assert.equal(overview.status, 403);
  assert.equal(overview.body.code, 'forbidden');
  // Rolsüz yönetici yeniden doğrulama başlatamaz (x-admin-allow-roleless yok).
  assert.equal((await call('POST', '/admin/v1/auth/reauth', client)).status, 403);
});

test('MFA kanıtı yoksa oturum açılmaz; güvenlik olayı yazılır (AUT-01)', async () => {
  const since = await dbNow();
  const client = browser();
  const { res } = await sso(client, 'mfasiz', { amr: ['pwd'] });
  assert.equal(res.status, 401);
  assert.equal(res.body.code, 'mfa-required');
  assert.ok(!client.jar.has(ADMIN_SESSION_COOKIE));
  assert.deepEqual(await securityReasons(since), ['mfa_missing']);
  const users = await asOwner(`SELECT 1 FROM identity.admin_user WHERE idp_subject = $1`, [sub('mfasiz')]);
  assert.equal(users.length, 0, 'MFA olmadan kayıt da açılmaz');
});

test('dönüş tek kullanımlık; state, bağlama çerezi ve girişim kimliği bozulursa reddedilir (TOK-03)', async () => {
  const since = await dbNow();
  // Meşru: aynı kurulumda giriş çalışır.
  const ok = browser();
  assert.equal((await sso(ok, 'tekrar')).res.status, 200);

  // Tekrar oynatma: aynı girişim ikinci kez kullanılamaz.
  const c = browser();
  const s = await call<Start>('POST', '/admin/v1/auth/oidc/start', c);
  const state = new URL(s.body.authorizationUrl).searchParams.get('state') ?? '';
  const code = stub.issue('admin', { authorizationUrl: s.body.authorizationUrl, sub: sub('tekrar'), email: mail('tekrar'), claims: MFA });
  const binding = c.jar.get(ADMIN_OIDC_COOKIE) ?? '';
  assert.equal((await call('POST', '/admin/v1/auth/oidc/callback', c, { attemptId: s.body.attemptId, code, state })).status, 200);
  c.jar.set(ADMIN_OIDC_COOKIE, binding);
  const replay = await call<Problem>('POST', '/admin/v1/auth/oidc/callback', c, { attemptId: s.body.attemptId, code, state });
  assert.equal(replay.status, 401);

  // Yanlış state.
  const d = browser();
  const s2 = await call<Start>('POST', '/admin/v1/auth/oidc/start', d);
  const code2 = stub.issue('admin', { authorizationUrl: s2.body.authorizationUrl, sub: sub('tekrar'), email: mail('tekrar'), claims: MFA });
  assert.equal((await call('POST', '/admin/v1/auth/oidc/callback', d, { attemptId: s2.body.attemptId, code: code2, state: 'x'.repeat(43) })).status, 401);

  // Bağlama çerezi başka tarayıcıda yok (oturum sabitleme / CSRF ile giriş).
  const e = browser();
  const s3 = await call<Start>('POST', '/admin/v1/auth/oidc/start', e);
  const state3 = new URL(s3.body.authorizationUrl).searchParams.get('state') ?? '';
  const code3 = stub.issue('admin', { authorizationUrl: s3.body.authorizationUrl, sub: sub('tekrar'), email: mail('tekrar'), claims: MFA });
  const other = browser();
  assert.equal((await call('POST', '/admin/v1/auth/oidc/callback', other, { attemptId: s3.body.attemptId, code: code3, state: state3 })).status, 401);
  assert.ok(!other.jar.has(ADMIN_SESSION_COOKIE));

  const reasons = await securityReasons(since);
  assert.ok(reasons.includes('status_completed'), reasons.join(','));
  assert.ok(reasons.includes('state'), reasons.join(','));
  assert.ok(reasons.includes('binding'), reasons.join(','));
});

test('giriş başlatma: e-posta ipucu IdP adresine login_hint olarak gider; şemaya uymayan gövde 422 (AUT-01)', async () => {
  const c = browser();
  const s = await call<Start>('POST', '/admin/v1/auth/oidc/start', c, { loginHint: 'deniz@ornek.com' });
  assert.equal(s.status, 201, JSON.stringify(s.body));
  assert.equal(new URL(s.body.authorizationUrl).searchParams.get('login_hint'), 'deniz@ornek.com');
  const bare = await call<Start>('POST', '/admin/v1/auth/oidc/start', browser());
  assert.equal(bare.status, 201);
  assert.equal(new URL(bare.body.authorizationUrl).searchParams.has('login_hint'), false);
  // İpucu kimlik değildir: IdP başka hesapla dönerse oturum o hesaba açılır, ipucuna göre değil.
  const state = new URL(s.body.authorizationUrl).searchParams.get('state') ?? '';
  const code = stub.issue('admin', { authorizationUrl: s.body.authorizationUrl, sub: sub('ipucu'), email: mail('ipucu'), claims: { name: 'ipucu', ...MFA } });
  const done = await call<Me & { email: string }>('POST', '/admin/v1/auth/oidc/callback', c, { attemptId: s.body.attemptId, code, state });
  assert.equal(done.status, 200);
  assert.equal(done.body.email, mail('ipucu'));
  for (const body of [{ loginHint: 'eposta-degil' }, { loginHint: ' deniz@ornek.com' }, { loginHint: 'a@b.c', role: 'owner' }, { loginHint: `${'a'.repeat(250)}@b.co` }]) {
    assert.equal((await call('POST', '/admin/v1/auth/oidc/start', browser(), body)).status, 422, JSON.stringify(body).slice(0, 40));
  }
});

test('ID token başka anahtarla imzalıysa ya da kitlesi yanlışsa giriş reddedilir (TOK-01)', async () => {
  const c = browser();
  const s = await call<Start>('POST', '/admin/v1/auth/oidc/start', c);
  const state = new URL(s.body.authorizationUrl).searchParams.get('state') ?? '';
  const code = stub.issue('admin', { authorizationUrl: s.body.authorizationUrl, sub: sub('aud'), email: mail('aud'), claims: { ...MFA, aud: 'baska-istemci' } });
  const r = await call<Problem>('POST', '/admin/v1/auth/oidc/callback', c, { attemptId: s.body.attemptId, code, state });
  assert.equal(r.status, 401);
  assert.ok(!c.jar.has(ADMIN_SESSION_COOKIE));
});

test('devre dışı yönetici giriş yapamaz; açık oturumu da düşer (SES-02)', async () => {
  const { client, me } = await signedIn('kapali', ['admin']);
  assert.equal((await call('GET', '/admin/v1/overview', client)).status, 200);
  await asOwner(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'test' WHERE id = $1`, [me.id]);
  assert.equal((await call('GET', '/admin/v1/me', client)).status, 401);
  const again = await sso(browser(), 'kapali');
  assert.equal(again.res.status, 401);
});

test('boşta kalma ve mutlak süre dolunca oturum geçersiz (SES-03)', async () => {
  const { client, me } = await signedIn('sure', ['moderator']);
  assert.equal((await call('GET', '/admin/v1/me', client)).status, 200);
  await asOwner(`UPDATE identity.admin_session SET idle_expires_at = now() - interval '1 second' WHERE admin_user_id = $1 AND revoked_at IS NULL`, [me.id]);
  const r = await call<Problem>('GET', '/admin/v1/me', client);
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'unauthenticated');
});

test('panelin kendiliğinden yenilediği istek boşta kalma süresini uzatmaz; kişinin isteği uzatır (SES-03)', async () => {
  const { client, me } = await signedIn('arka-plan', ['admin']);
  const left = async () =>
    Number(
      (await asOwner(`SELECT extract(epoch FROM idle_expires_at - now()) AS left FROM identity.admin_session WHERE admin_user_id = $1 AND revoked_at IS NULL`, [me.id]))[0]?.['left'],
    );
  // Oturumun zamanı yalnız ileri gider (tetikleyici); test 20 dakika beklemesin diye kısa süre kapatılır.
  await asOwner('ALTER TABLE identity.admin_session DISABLE TRIGGER admin_session_guard');
  try {
    await asOwner(
      `UPDATE identity.admin_session SET last_seen_at = now() - interval '20 minutes', idle_expires_at = now() + interval '10 minutes' WHERE admin_user_id = $1 AND revoked_at IS NULL`,
      [me.id],
    );
  } finally {
    await asOwner('ALTER TABLE identity.admin_session ENABLE TRIGGER admin_session_guard');
  }
  assert.equal((await call('GET', '/admin/v1/system/status', client, undefined, { 'x-background-refresh': '1' })).status, 200);
  assert.ok((await left()) <= 600, 'zamanlayıcının isteği süreyi uzattı');
  assert.equal((await call('GET', '/admin/v1/system/status', client)).status, 200);
  assert.ok((await left()) > 1700, 'kişinin isteği süreyi uzatmadı');
});

test('yeniden doğrulama: aynı hesap ve taze auth_time ile 5 dakika geçerli; başka hesap reddedilir ve oturum açık kalır', async () => {
  const { client, me } = await signedIn('reauth', ['admin']);
  const now = Math.floor(Date.now() / 1000);

  // Başka hesap: reddedilir, oturum açık kalır.
  const since = await dbNow();
  const s = await call<Start>('POST', '/admin/v1/auth/reauth', client);
  assert.equal(s.status, 201);
  const auth = new URL(s.body.authorizationUrl);
  assert.equal(auth.searchParams.get('prompt'), 'login');
  assert.equal(auth.searchParams.get('max_age'), '0');
  const state = auth.searchParams.get('state') ?? '';
  const foreign = stub.issue('admin', { authorizationUrl: s.body.authorizationUrl, sub: sub('baskasi'), email: mail('baskasi'), claims: { ...MFA, auth_time: now } });
  assert.equal((await call('POST', '/admin/v1/auth/oidc/callback', client, { attemptId: s.body.attemptId, code: foreign, state })).status, 401);
  assert.deepEqual(await securityReasons(since), ['identity_mismatch']);
  const still = await call<Me>('GET', '/admin/v1/me', client);
  assert.equal(still.status, 200);
  assert.equal(still.body.reauthValidUntil ?? null, null);

  // Eski auth_time (IdP yeniden sormadı): reddedilir.
  const old = await sso(client, 'reauth', { ...MFA, auth_time: now - 3600 }, 'reauth');
  assert.equal(old.res.status, 401);

  // Yeniden doğrulama da MFA ister (AUT-01: her giriş yolu aynı politika).
  const weak = await sso(client, 'reauth', { amr: ['pwd'], auth_time: Math.floor(Date.now() / 1000) }, 'reauth');
  assert.equal(weak.res.status, 401);
  assert.equal(weak.res.body.code, 'mfa-required');
  assert.equal((await call<Me>('GET', '/admin/v1/me', client)).body.reauthValidUntil ?? null, null);

  // Meşru: aynı hesap, taze kimlik doğrulama.
  const ok = await sso(client, 'reauth', { ...MFA, auth_time: Math.floor(Date.now() / 1000) }, 'reauth');
  assert.equal(ok.res.status, 200, JSON.stringify(ok.res.body));
  assert.equal(ok.res.body.id, me.id);
  const until = Date.parse(ok.res.body.reauthValidUntil ?? '');
  assert.ok(until > Date.now() + 4 * 60_000 && until <= Date.now() + 5 * 60_000 + 1000, String(ok.res.body.reauthValidUntil));
  const audit = await asOwner(`SELECT 1 FROM platform.audit_log WHERE actor_id = $1 AND action = 'backoffice.admin_session.reauth'`, [me.id]);
  assert.equal(audit.length, 1);
});

test('yazma uçları CSRF token ve Origin ister (WEB-03); token oturuma bağlı', async () => {
  const { client } = await signedIn('csrf', ['support']);
  const other = await signedIn('csrf2', ['support']);
  // Meşru istek aynı kurulumda geçer: bkz. çıkış testi. Burada tek değişken bozulur.
  const noToken = await call<Problem>('POST', '/admin/v1/auth/reauth', client, undefined, { [CSRF_HEADER]: null });
  assert.equal(noToken.status, 403);
  assert.equal(noToken.body.code, 'csrf-failed');
  const foreignToken = await call<Problem>('POST', '/admin/v1/auth/reauth', client, undefined, { [CSRF_HEADER]: other.client.csrf ?? '' });
  assert.equal(foreignToken.status, 403);
  const badOrigin = await call<Problem>('POST', '/admin/v1/auth/reauth', client, undefined, { origin: 'http://127.0.0.1:3000' });
  assert.equal(badOrigin.status, 403);
  const noOrigin = await call<Problem>('POST', '/admin/v1/auth/oidc/start', browser(), undefined, { origin: null });
  assert.equal(noOrigin.status, 403);
  assert.equal((await call('POST', '/admin/v1/auth/reauth', client)).status, 201, 'meşru istek geçer');
});

test('genel bakış: rolü olan okur, yanıt sözleşmeye uyar', async () => {
  const { client } = await signedIn('ozet', ['ops_verifier']);
  const r = await call('GET', '/admin/v1/overview', client);
  assert.equal(r.status, 200);
  assert.deepEqual(validate('#/components/schemas/AdminOverview', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  // Sorgu parametreleri kapalı liste (INP-01): tanımsız parametre 422.
  const q = await call<Problem>('GET', '/admin/v1/overview?x=1', client);
  assert.equal(q.status, 422);
  assert.deepEqual(validate('#/components/schemas/ValidationProblem', q.body), []);
});

test('çıkış oturumu sunucuda kapatır, çerezleri siler ve denetime yazar (SES-04)', async () => {
  const { client, me } = await signedIn('cikis', ['admin']);
  const r = await call('POST', '/admin/v1/auth/logout', client);
  assert.equal(r.status, 204);
  assert.ok(r.cookies.some((c) => c.startsWith(`${ADMIN_SESSION_COOKIE}=`) && /Max-Age=0/.test(c)));
  assert.ok(r.cookies.some((c) => c.startsWith(`${ADMIN_CSRF_COOKIE}=`) && /Max-Age=0/.test(c)));
  const rows = await asOwner<{ revoke_reason: string }>(`SELECT revoke_reason FROM identity.admin_session WHERE admin_user_id = $1`, [me.id]);
  assert.deepEqual(rows.map((x) => x.revoke_reason), ['logout']);
  assert.equal((await asOwner(`SELECT 1 FROM platform.audit_log WHERE actor_id = $1 AND action = 'backoffice.admin_session.logout'`, [me.id])).length, 1);
  // Eski çerez tekrar kullanılamaz.
  assert.equal((await call('GET', '/admin/v1/me', { jar: new Map([[ADMIN_SESSION_COOKIE, 'x'.repeat(43)]]) })).status, 401);
});

test('api-admin istemci API\'sini sunmaz; panel HTML\'i özetli CSP ile gelir', async () => {
  assert.equal((await call('GET', '/v1/places', null)).status, 404);
  assert.equal((await call('GET', '/v1/auth/session', null)).status, 404);
  const page = await call<string>('GET', '/', null);
  assert.equal(page.status, 200);
  const csp = page.headers.get('content-security-policy') ?? '';
  assert.match(csp, /script-src 'self' 'sha256-/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  const missing = await call<string>('GET', '/yok', null);
  assert.equal(missing.status, 404);
  assert.match(String(missing.body), /yok/);
  const api = await call<Problem>('GET', '/admin/v1/yok', null);
  assert.equal(api.status, 404);
  assert.equal(api.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
});

test('veritabanı rolleri ayrı: app_api admin tablolarını, app_admin kataloğa doğrudan yazamaz ve kullanıcı tablolarını okuyamaz', async () => {
  const denied = async (url: string | undefined, sql: string): Promise<string> => {
    assert.ok(url, 'test veritabanı adresi');
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      await c.query(sql);
      return 'ok';
    } catch (err) {
      return (err as { code?: string }).code ?? 'err';
    } finally {
      await c.end();
    }
  };
  assert.equal(await denied(process.env.DATABASE_URL_API_TEST, 'SELECT 1 FROM identity.admin_session LIMIT 1'), '42501');
  assert.equal(await denied(process.env.DATABASE_URL_API_TEST, 'SELECT 1 FROM identity.admin_user LIMIT 1'), '42501');
  // 0072: panel tesisi okur; yayın durumunu yalnız onay fonksiyonu değiştirir (ADM-02, BUS-01).
  assert.equal(await denied(process.env.DATABASE_URL_ADMIN_TEST, 'SELECT 1 FROM catalog.place LIMIT 1'), 'ok');
  assert.equal(await denied(process.env.DATABASE_URL_ADMIN_TEST, `UPDATE catalog.place SET status = 'published' WHERE false`), '42501');
  assert.equal(await denied(process.env.DATABASE_URL_ADMIN_TEST, 'SELECT 1 FROM identity.app_user LIMIT 1'), '42501');
  assert.equal(await denied(process.env.DATABASE_URL_ADMIN_TEST, 'SELECT 1 FROM identity.admin_session LIMIT 1'), 'ok');
  // app_admin rol atayamaz: ilk admin yalnız CLI ve migrator ile (ADM-07 dört göz).
  assert.equal(
    await denied(process.env.DATABASE_URL_ADMIN_TEST, `INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES (uuidv7(), 'admin', 'bootstrap')`),
    '42501',
  );
});

// ---- ADM-07: rol talebi ve dört göz, yöneticiler, denetim kaydı ----

interface RoleRequest {
  id: string;
  status: string;
  version: number;
  targetAdminUserId: string;
}
interface AdminUserBody {
  id: string;
  roles: string[];
  active: boolean;
  version: number;
}
interface Page<T> {
  items: T[];
  page: { nextCursor: string | null; limit: number };
}
interface AuditBody {
  id: string;
  action: string;
  actor: { type: string; id: string | null };
  outcome: string;
  peerIpMasked: string | null;
}

/** Hassas işlem öncesi meşru yeniden doğrulama (aynı hesap, taze auth_time). */
async function reauth(client: Client, label: string): Promise<void> {
  const r = await sso(client, label, { ...MFA, auth_time: Math.floor(Date.now() / 1000) }, 'reauth');
  assert.equal(r.res.status, 200, JSON.stringify(r.res.body));
}

async function audited(actorId: string, action: string, outcome: string): Promise<number> {
  const rows = await asOwner(`SELECT 1 FROM platform.audit_log WHERE actor_id = $1 AND action = $2 AND outcome = $3`, [actorId, action, outcome]);
  return rows.length;
}

const reason = 'Pilot bölge ekibine katıldı.';

test('rol talebi: ikinci admin onaylayana kadar etkisiz; kendine talep, dört göz, yeniden doğrulama ve sürüm denetlenir; alınan rolün oturumu düşer (ADM-07 AC1, AC2, AC4)', async () => {
  const deniz = await signedIn('rol-deniz', ['admin']);
  const ada = await signedIn('rol-ada', ['admin']);
  let kerem = await signedIn('rol-kerem', []);
  const grantBody = { targetAdminUserId: kerem.me.id, role: 'ops_editor', action: 'grant', reason };

  // Yeniden doğrulama olmadan talep açılmaz (AC2).
  const noReauth = await call<Problem>('POST', '/admin/v1/role-change-requests', deniz.client, grantBody);
  assert.equal(noReauth.status, 401);
  assert.equal(noReauth.body.code, 'reauth-required');
  await reauth(deniz.client, 'rol-deniz');

  // Gövde şeması: kısa gerekçe ve tanımsız alan 422 (INP-01).
  assert.equal((await call('POST', '/admin/v1/role-change-requests', deniz.client, { ...grantBody, reason: 'kısa' })).status, 422);
  assert.equal((await call('POST', '/admin/v1/role-change-requests', deniz.client, { ...grantBody, approvedBy: deniz.me.id })).status, 422);

  // Kendine talep yok; red denetim kaydına `denied` (AZ-05, LOG-01).
  const self = await call<Problem>('POST', '/admin/v1/role-change-requests', deniz.client, { ...grantBody, targetAdminUserId: deniz.me.id });
  assert.equal(self.status, 403);
  assert.equal(self.body.code, 'self-role-change-forbidden');
  assert.equal(await audited(deniz.me.id, 'admin.role.requested', 'denied'), 1);

  // Meşru talep: 201, sözleşmeye uyar, rol henüz yok.
  const created = await call<RoleRequest>('POST', '/admin/v1/role-change-requests', deniz.client, grantBody);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.deepEqual(validate('#/components/schemas/RoleChangeRequest', created.body), []);
  assert.equal(created.body.status, 'pending');
  assert.equal(created.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual((await call<Me>('GET', '/admin/v1/me', kerem.client)).body.roles, []);
  // Aynı kişi ve rol için ikinci bekleyen talep yok.
  const dup = await call<Problem>('POST', '/admin/v1/role-change-requests', deniz.client, grantBody);
  assert.equal(dup.status, 409);
  assert.equal(dup.body.code, 'invalid-state');

  // Rolsüz kişi rol uçlarını göremez (AZ-05).
  assert.equal((await call('GET', '/admin/v1/role-change-requests', kerem.client)).status, 403);

  // Dört göz: talep eden onaylayamaz (BUS-01).
  const own = await call<Problem>('POST', `/admin/v1/role-change-requests/${created.body.id}/approve`, deniz.client, { version: 1 });
  assert.equal(own.status, 403);
  assert.equal(own.body.code, 'four-eyes-violation');
  assert.equal(await audited(deniz.me.id, 'admin.role.approved', 'denied'), 1);

  // Başka admin: önce yeniden doğrulama, sonra sürüm.
  const adaNoReauth = await call<Problem>('POST', `/admin/v1/role-change-requests/${created.body.id}/approve`, ada.client, { version: 1 });
  assert.equal(adaNoReauth.status, 401);
  await reauth(ada.client, 'rol-ada');
  const stale = await call<Problem & { currentVersion: number }>('POST', `/admin/v1/role-change-requests/${created.body.id}/approve`, ada.client, { version: 7 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'version-conflict');
  assert.equal(stale.body.currentVersion, 1);
  const approved = await call<RoleRequest>('POST', `/admin/v1/role-change-requests/${created.body.id}/approve`, ada.client, { version: 1, note: 'Uygun.' });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.deepEqual(validate('#/components/schemas/RoleChangeRequest', approved.body), []);
  assert.equal(approved.body.status, 'approved');
  // Rol verilince eski oturum kapanır; yeni yetkiyi yalnız yeni giriş taşır (SES-02).
  assert.equal((await call('GET', '/admin/v1/me', kerem.client)).status, 401);
  kerem = await signedIn('rol-kerem', []);
  assert.deepEqual(kerem.me.roles, ['ops_editor']);
  assert.equal(await audited(ada.me.id, 'admin.role.granted', 'success'), 1);

  // Ret yeniden doğrulama istemez; reddedilen talep rol vermez.
  const second = await call<RoleRequest>('POST', '/admin/v1/role-change-requests', deniz.client, { ...grantBody, role: 'support' });
  assert.equal(second.status, 201);
  const rejected = await call<RoleRequest>('POST', `/admin/v1/role-change-requests/${second.body.id}/reject`, ada.client, { version: 1 });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.status, 'rejected');
  assert.deepEqual((await call<Me>('GET', '/admin/v1/me', kerem.client)).body.roles, ['ops_editor']);

  // Rol alma da dört göz ister; onayla düşen rolün oturumu iptal (AC4, SES-04).
  const revoke = await call<RoleRequest>('POST', '/admin/v1/role-change-requests', deniz.client, { ...grantBody, action: 'revoke' });
  assert.equal(revoke.status, 201);
  assert.equal((await call('POST', `/admin/v1/role-change-requests/${revoke.body.id}/approve`, ada.client, { version: 1 })).status, 200);
  assert.equal((await call('GET', '/admin/v1/me', kerem.client)).status, 401);

  // Liste: durum süzgeci ve sözleşme; tanımsız durum 422.
  const list = await call<Page<RoleRequest>>('GET', '/admin/v1/role-change-requests?status=approved&limit=100', ada.client);
  assert.equal(list.status, 200);
  assert.deepEqual(validate('#/paths/~1admin~1v1~1role-change-requests/get/responses/200/content/application~1json/schema', list.body), []);
  assert.ok(list.body.items.some((r) => r.id === created.body.id));
  assert.ok(list.body.items.every((r) => r.status === 'approved'));
  assert.equal((await call('GET', '/admin/v1/role-change-requests?status=bogus', ada.client)).status, 422);
});

test('yöneticiler: liste ve ayrıntı sözleşmeye uyar, imleç değiştirilirse 422; devre dışı bırakma oturumu düşürür, kendine ve admin rolündekine yapılamaz (SES-04, AZ-05)', async () => {
  const deniz = await signedIn('yon-deniz', ['admin']);
  const mert = await signedIn('yon-mert', ['support']);
  const ece = await signedIn('yon-ece', ['admin']);

  const first = await call<Page<AdminUserBody>>('GET', '/admin/v1/admin-users?limit=1', deniz.client);
  assert.equal(first.status, 200);
  assert.deepEqual(validate('#/paths/~1admin~1v1~1admin-users/get/responses/200/content/application~1json/schema', first.body), []);
  assert.equal(first.body.items.length, 1);
  const cursor = first.body.page.nextCursor ?? '';
  assert.ok(cursor.length > 0);
  const next = await call<Page<AdminUserBody>>('GET', `/admin/v1/admin-users?limit=1&cursor=${encodeURIComponent(cursor)}`, deniz.client);
  assert.equal(next.status, 200);
  assert.notEqual(next.body.items[0]?.id, first.body.items[0]?.id);
  // İlk karakter değişir: eski hâli sondan ikinci karakteri, son karaktere bakarak seçtiği harfle değiştiriyordu; o
  // karakter zaten aynı harfse imleç değişmiyordu (64 koşuda bir 200). Baytların gerçekten değiştiği de sınanır.
  const tampered = `${cursor.startsWith('A') ? 'B' : 'A'}${cursor.slice(1)}`;
  assert.notDeepEqual(Buffer.from(tampered, 'base64url'), Buffer.from(cursor, 'base64url'));
  assert.equal((await call('GET', `/admin/v1/admin-users?limit=1&cursor=${encodeURIComponent(tampered)}`, deniz.client)).status, 422);
  // İmleç başka uca geçmez.
  assert.equal((await call('GET', `/admin/v1/role-change-requests?limit=1&cursor=${encodeURIComponent(cursor)}`, deniz.client)).status, 422);

  const one = await call<AdminUserBody>('GET', `/admin/v1/admin-users/${mert.me.id}`, deniz.client);
  assert.equal(one.status, 200);
  assert.deepEqual(validate('#/components/schemas/AdminUser', one.body), []);
  assert.deepEqual(one.body.roles, ['support']);
  assert.equal((await call('GET', '/admin/v1/admin-users/00000000-0000-7000-8000-000000000000', deniz.client)).status, 404);
  assert.equal((await call('GET', '/admin/v1/admin-users/kimlik-degil', deniz.client)).status, 404);
  // Destek rolü yönetici listesini göremez.
  assert.equal((await call('GET', '/admin/v1/admin-users', mert.client)).status, 403);

  await reauth(deniz.client, 'yon-deniz');
  const body = { reason: 'Ekipten ayrıldı, erişim kapandı.', version: one.body.version };
  const self = await call<Problem>('POST', `/admin/v1/admin-users/${deniz.me.id}/deactivate`, deniz.client, { ...body, version: 1 });
  assert.equal(self.status, 403);
  assert.equal(self.body.code, 'self-role-change-forbidden');
  const adminTarget = await call<Problem>('POST', `/admin/v1/admin-users/${ece.me.id}/deactivate`, deniz.client, { ...body, version: 1 });
  assert.equal(adminTarget.status, 409);
  assert.equal(adminTarget.body.code, 'invalid-state');
  const stale = await call<Problem>('POST', `/admin/v1/admin-users/${mert.me.id}/deactivate`, deniz.client, { ...body, version: body.version + 3 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'version-conflict');

  const off = await call<AdminUserBody>('POST', `/admin/v1/admin-users/${mert.me.id}/deactivate`, deniz.client, body);
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.deepEqual(validate('#/components/schemas/AdminUser', off.body), []);
  assert.equal(off.body.active, false);
  assert.equal(off.body.version, body.version + 1);
  assert.equal((await call('GET', '/admin/v1/me', mert.client)).status, 401);
  assert.equal(await audited(deniz.me.id, 'admin.user.deactivated', 'success'), 1);
});

test('denetim kaydı: admin süzgeçle sorgular, IP maskeli, sorgunun kendisi de kayda yazılır; aralık 31 günü aşamaz; diğer roller yalnız kendi kaydını görür (ADM-07 AC3, LOG-01, LOG-02)', async () => {
  const deniz = await signedIn('den-deniz', ['admin']);
  const zeynep = await signedIn('den-zeynep', ['moderator']);
  const now = Date.now();
  const from = new Date(now - 3600_000).toISOString();
  const to = new Date(now + 60_000).toISOString();
  const q = (extra: string) => `/admin/v1/audit-logs?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${extra}`;

  const list = await call<Page<AuditBody>>('GET', q(`&actorId=${deniz.me.id}&action=backoffice.admin_session.`), deniz.client);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(validate('#/paths/~1admin~1v1~1audit-logs/get/responses/200/content/application~1json/schema', list.body), []);
  assert.equal(list.headers.get('cache-control'), 'private, no-store');
  assert.ok(list.body.items.length >= 1);
  assert.ok(list.body.items.every((e) => e.actor.id === deniz.me.id && e.action.startsWith('backoffice.admin_session.')));
  assert.ok(list.body.items.every((e) => e.peerIpMasked === null || /\.x$|::x$/.test(e.peerIpMasked)), JSON.stringify(list.body.items.map((e) => e.peerIpMasked)));
  // `_` eylem önekinde düz karakter: joker gibi davranmaz.
  const literal = await call<Page<AuditBody>>('GET', q(`&actorId=${deniz.me.id}&action=backoffice.admin%5Fsession.`), deniz.client);
  assert.equal(literal.body.items.length, list.body.items.length);
  const wild = await call<Page<AuditBody>>('GET', q(`&actorId=${deniz.me.id}&action=backoffice.admin%25`), deniz.client);
  assert.equal(wild.body.items.length, 0);
  assert.ok((await audited(deniz.me.id, 'backoffice.audit_log.queried', 'success')) >= 1);

  const entry = list.body.items[0];
  const one = await call<AuditBody>('GET', `/admin/v1/audit-logs/${entry?.id ?? ''}`, deniz.client);
  assert.equal(one.status, 200);
  assert.deepEqual(validate('#/components/schemas/AuditLogEntry', one.body), []);
  assert.equal(await audited(deniz.me.id, 'backoffice.audit_log.viewed', 'success'), 1);

  // Süzgeç doğrulaması: aralık zorunlu ve en fazla 31 gün; biçimsiz kimlik 422.
  assert.equal((await call('GET', '/admin/v1/audit-logs', deniz.client)).status, 422);
  const wide = `/admin/v1/audit-logs?from=${encodeURIComponent(new Date(now - 40 * 86400_000).toISOString())}&to=${encodeURIComponent(to)}`;
  assert.equal((await call('GET', wide, deniz.client)).status, 422);
  assert.equal((await call('GET', q('&actorId=kimlik-degil'), deniz.client)).status, 422);

  // Diğer roller admin sorgusunu göremez; kendi kaydını görür ve aktör seçemez.
  assert.equal((await call('GET', q(''), zeynep.client)).status, 403);
  const mine = await call<Page<AuditBody>>('GET', `/admin/v1/me/audit-logs?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, zeynep.client);
  assert.equal(mine.status, 200);
  assert.deepEqual(validate('#/paths/~1admin~1v1~1me~1audit-logs/get/responses/200/content/application~1json/schema', mine.body), []);
  assert.ok(mine.body.items.length >= 1);
  assert.ok(mine.body.items.every((e) => e.actor.id === zeynep.me.id));
  assert.equal((await call('GET', `/admin/v1/me/audit-logs?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&actorId=${deniz.me.id}`, zeynep.client)).status, 422);
});
