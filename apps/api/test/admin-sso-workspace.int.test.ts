// Google Workspace benzeri kurumsal giriş (G-27; AUT-01, TOK-03): `amr` ve `auth_time` yalnız istenince gelir, alan adı
// imzalı `hd` ile denetlenir. Ayrı süreç ayarı gerektiği için admin.int.test.ts'ten ayrı dosyadadır.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { asOwner, dbNow, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { OidcStub } from './support/oidc-stub.js';

const ORIGIN = 'http://127.0.0.1:3100';
const DOMAIN = 'sirket.example.com';
const CLIENT_SECRET = 'test-only-admin-oidc-secret-0123456789abcdef';
const run = Date.now().toString(36);
const stub = new OidcStub({
  google: { clientId: 'unused-google', secret: 'unused-google-secret-0123' },
  apple: { clientId: 'unused-apple' },
  admin: { clientId: 'travel-admin-ws', secret: CLIENT_SECRET },
});
stub.claimsOnRequest.add('admin');
let app: NestExpressApplication;
let base = '';

interface Start {
  attemptId: string;
  authorizationUrl: string;
}

before(async () => {
  await migrateTestDb();
  await stub.start();
  useTestEnv();
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: 'test-only-admin-rate-limit-key-0123456789',
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ORIGIN,
    ADMIN_OIDC_ISSUER: stub.issuer('admin'),
    ADMIN_OIDC_CLIENT_ID: 'travel-admin-ws',
    ADMIN_OIDC_CLIENT_SECRET: CLIENT_SECRET,
    ADMIN_OIDC_AUTHORIZATION_ENDPOINT: `${stub.issuer('admin')}/authorize`,
    ADMIN_OIDC_TOKEN_ENDPOINT: `${stub.issuer('admin')}/token`,
    ADMIN_OIDC_JWKS_URI: `${stub.issuer('admin')}/jwks`,
    ADMIN_OIDC_ESSENTIAL_CLAIMS: 'amr,auth_time',
    ADMIN_OIDC_HOSTED_DOMAIN: DOMAIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify({ 'admin-auth': [{ limit: 1000, windowSeconds: 60 }] }),
  });
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app?.close();
  await stub.stop();
});

const post = (path: string, body?: unknown, cookie?: string): Promise<Response> =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { origin: ORIGIN, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie === undefined ? {} : { cookie }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function login(label: string, claims: Record<string, unknown>, tamper: (url: URL) => void = () => undefined): Promise<{ status: number; code: string | undefined; url: URL }> {
  const res = await post('/admin/v1/auth/oidc/start');
  assert.equal(res.status, 201);
  const start = (await res.json()) as Start;
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const url = new URL(start.authorizationUrl);
  const asked = new URL(url);
  tamper(asked);
  const code = stub.issue('admin', { authorizationUrl: asked.toString(), sub: `ws-${label}-${run}`, email: `${label}.${run}@${DOMAIN}`, claims });
  const back = await post('/admin/v1/auth/oidc/callback', { attemptId: start.attemptId, code, state: url.searchParams.get('state') ?? '' }, cookie);
  return { status: back.status, code: ((await back.json()) as { code?: string }).code, url };
}

const accounts = async (label: string): Promise<number> =>
  (await asOwner<{ n: number }>(`SELECT count(*)::int AS n FROM identity.admin_user WHERE idp_subject = $1`, [`ws-${label}-${run}`]))[0]?.n ?? -1;

const now = (): number => Math.floor(Date.now() / 1000);

test('Workspace hesabı: iddialar istenir, imzalı `hd` eşleşir, giriş açılır', async () => {
  const ok = await login('uye', { amr: ['pwd', 'mfa'], auth_time: now(), hd: DOMAIN });
  assert.equal(ok.status, 200, String(ok.code));
  assert.equal(ok.url.searchParams.get('hd'), DOMAIN);
  assert.deepEqual(Object.keys((JSON.parse(ok.url.searchParams.get('claims') ?? '{}') as { id_token: object }).id_token), ['amr', 'auth_time']);
  assert.equal(await accounts('uye'), 1);
});

test('alan adı dışındaki hesap MFA yapsa da giremez ve kayıt açılmaz; e-posta alan adı kanıt sayılmaz', async () => {
  const since = await dbNow();
  for (const [label, hd] of [['bireysel', undefined], ['yabanci', 'baska.example.com']] as const) {
    const r = await login(label, { amr: ['mfa'], auth_time: now(), hd });
    assert.equal(r.status, 401, label);
    assert.equal(await accounts(label), 0, label);
  }
  const events = await asOwner<{ reason_code: string }>(
    `SELECT reason_code FROM platform.security_event WHERE event_type = 'auth.admin_sso.failed' AND occurred_at >= $1`,
    [since],
  );
  assert.deepEqual(events.map((e) => e.reason_code), ['hosted_domain', 'hosted_domain']);
});

test('sağlayıcı `amr` döndürmezse giriş kapalı kalır (fail-closed)', async () => {
  // Kişi adresteki `claims` değerini silerse ya da sağlayıcıda ayar kapalıysa iddia gelmez.
  const r = await login('kanitsiz', { amr: ['mfa'], auth_time: now(), hd: DOMAIN }, (u) => u.searchParams.delete('claims'));
  assert.deepEqual([r.status, r.code], [401, 'mfa-required']);
  assert.equal(await accounts('kanitsiz'), 0);
});
