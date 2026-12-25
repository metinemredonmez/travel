// api-admin SSO ve e-posta anahtarları olmadan (Karar 30; ADM-14): altı `ADMIN_OIDC_*` değeri yokken süreç başlar,
// giriş yolları `sso: false` der, SSO uçları IdP'ye gitmeden `403 sso-disabled` döner; şifreli giriş, doğrulama kodu
// ve şifreyle yeniden doğrulama uçtan uca çalışır; SSO ile açılmış hesap şifreyle giremez. E-posta anahtarları yoksa
// kayıt ve şifre yenileme 503 verir (fail-closed), panelin geri kalanı çalışır (EXC-01, AUT-01, AUT-02).
// Gerçek PostgreSQL + Valkey; IdP yok, dışarıya istek yok.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { ADMIN_ORIGIN, adminHttp, browser, createAccount, type Me, nextCode, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const OIDC_KEYS = [
  'ADMIN_OIDC_ISSUER',
  'ADMIN_OIDC_CLIENT_ID',
  'ADMIN_OIDC_CLIENT_SECRET',
  'ADMIN_OIDC_AUTHORIZATION_ENDPOINT',
  'ADMIN_OIDC_TOKEN_ENDPOINT',
  'ADMIN_OIDC_JWKS_URI',
];
let app: NestExpressApplication;
let base = '';
const { call, login, signIn, csrf } = adminHttp(() => base);

function problem(res: { status: number; body: Problem }, status: number, code: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  assert.deepEqual(validate('#/components/schemas/Problem', res.body), []);
}

before(async () => {
  await migrateTestDb();
  useTestEnv();
  for (const key of [...OIDC_KEYS, 'EMAIL_SECRET_KEK', 'EMAIL_SECRET_KEK_VERSION', 'EMAIL_ADDRESS_HMAC_KEY', 'ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS']) {
    delete process.env[key];
  }
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      'admin-auth': [{ limit: 1000, windowSeconds: 60 }],
      'admin-read': [{ limit: 1000, windowSeconds: 60 }],
      'admin-write': [{ limit: 1000, windowSeconds: 60 }],
    }),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app?.close();
});

test('SSO ayarı yokken süreç başlar; giriş yolları sso: false, register: false, phone: false (e-posta anahtarı yok) (Karar 30)', async () => {
  const res = await call<{ sso: boolean; register: boolean; phone: boolean }>('GET', '/admin/v1/auth/methods', null);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { sso: false, register: false, phone: false, google: false, apple: false });
  assert.deepEqual(validate('#/components/schemas/AdminAuthMethods', res.body), []);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
});

test('SSO kapalı: başlatma, dönüş ve SSO ile yeniden doğrulama 403 sso-disabled; girişim yazılmaz; şifreli giriş ve şifreyle yeniden doğrulama çalışır (AUT-01)', async () => {
  const attempts = async () => Number((await asOwner<{ n: string }>(`SELECT count(*) AS n FROM identity.admin_oidc_attempt`))[0]?.n);
  const before = await attempts();
  problem(await call<Problem>('POST', '/admin/v1/auth/oidc/start', browser()), 403, 'sso-disabled');
  problem(await call<Problem>('POST', '/admin/v1/auth/oidc/start', browser(), { loginHint: 'deniz@example.test' }), 403, 'sso-disabled');
  problem(
    await call<Problem>('POST', '/admin/v1/auth/oidc/callback', browser(), {
      attemptId: '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10',
      code: 'c.0a1b2c',
      state: 'st-6tY0-uzun-deger-0123456789',
    }),
    403,
    'sso-disabled',
  );
  assert.equal(await attempts(), before);

  // Şifreli giriş uçtan uca: ilk girişte doğrulayıcı, sonra kod.
  const account = createAccount('ssosuz', run, PASSWORD);
  const { client, me, next } = await signIn(account, PASSWORD);
  assert.equal(next, 'enroll');
  assert.equal(me.authMethod, 'password');
  assert.equal((await call<Me>('GET', '/admin/v1/me', client)).status, 200);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, 'support', 'bootstrap')`, [me.id]);
  await csrf(client);

  // SSO ile yeniden doğrulama kapalı; şifre + kodla yeniden doğrulama açık.
  problem(await call<Problem>('POST', '/admin/v1/auth/reauth', client), 403, 'sso-disabled');
  const reauth = await call<Me & Problem>('POST', '/admin/v1/auth/password/reauth', client, { password: PASSWORD, code: await nextCode(account) });
  assert.equal(reauth.status, 200, JSON.stringify(reauth.body));
  assert.ok(reauth.body.reauthValidUntil);
  assert.equal((await call('POST', '/admin/v1/auth/logout', client)).status, 204);
});

test('SSO ile açılmış hesap SSO kapalıyken şifreyle giremez: bilinmeyen hesapla aynı 401 (AUT-02)', async () => {
  const email = `off.sso.${run}@example.test`;
  await asOwner(
    `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name) VALUES ('https://idp.example.test', $1, $2, 'Barış')`,
    [`off-sso-${run}`, email],
  );
  const sso = await login(browser(), email, PASSWORD);
  const unknown = await login(browser(), `off.yok.${run}@example.test`, PASSWORD);
  assert.equal(sso.status, 401);
  assert.deepEqual({ code: sso.body.code, title: sso.body.title, detail: sso.body.detail }, { code: unknown.body.code, title: unknown.body.title, detail: unknown.body.detail });
});

test('e-posta anahtarları yokken kayıt ve şifre yenileme 503 (fail-closed); kayıt ve e-posta yazılmaz; bilinmeyen doğrulama bağlantısı 400', async () => {
  const account = createAccount('anahtarsiz', run, PASSWORD);
  const cases = [
    await call<Problem>('POST', '/admin/v1/auth/password/forgot', browser(), { identifier: account.username }),
    await call<Problem>('POST', '/admin/v1/auth/password/reset', browser(), { token: 'A'.repeat(43), password: 'akşam dokuzda çam ormanında' }),
    await call<Problem>('POST', '/admin/v1/auth/password/register', browser(), {
      username: `off-${run}`,
      email: `off.yeni.${run}@example.test`,
      name: 'Mert',
      password: PASSWORD,
    }),
  ];
  for (const res of cases) {
    problem(res, 503, 'service-unavailable');
    assert.ok(Number(res.headers.get('retry-after')) > 0);
  }
  assert.equal((await asOwner(`SELECT 1 FROM notifications.email_outbox WHERE to_address IN ($1, $2)`, [account.email, `off.yeni.${run}@example.test`])).length, 0);
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_registration WHERE username = $1`, [`off-${run}`])).length, 0);
  // Doğrulama e-posta göndermez: anahtar gerekmez; bilinmeyen bağlantı her kurulumda aynı yanıtı verir.
  problem(await call<Problem>('POST', '/admin/v1/auth/password/register/confirm', browser(), { token: 'A'.repeat(43), password: 'uzun-bir-deneme-sifresi' }), 400, 'invalid-token');
});
