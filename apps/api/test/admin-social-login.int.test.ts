// Yönetim panelinde Google ve Apple ile giriş uçtan uca (ADM-16 Faz B; 0068; 43-openapi-admin.yaml). Sağlayıcı panelden
// açılır (0067); kapalıyken gidiş 403 `provider-disabled`. Google: PKCE S256, `prompt=select_account`, ID token RS256 ve
// `iss`/`aud`/`exp`/`nonce` (TOK-01, TOK-03). Apple: siteler arası `form_post` dönüşü yalnız 303, ES256 istemci sırrı,
// 2 dakikalık tek kullanımlık devir kodu ve tarayıcı bağı. Hesap eşleme: bağ ya da doğrulanmış ve eşit e-posta; hesap
// açılmaz, devre dışı hesap aynı 401 (AZ-05, AUT-02); oturum yine doğrulayıcı koduyla (AUT-01, `amr` google/apple + otp).
// Gerçek PostgreSQL + Valkey; dış servise gidilmez: Google ve Apple süreç içi taklit sunucusu (oidc-stub.ts).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { base32Decode } from '../src/platform/totp.js';
import { type Account, ADMIN_ORIGIN, adminHttp, browser, type Client, createAccount, type Me, nextCode, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { appleTestKey, OidcStub } from './support/oidc-stub.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const BASE = '/admin/v1/integrations/login-providers';
const OIDC_KEYS = [
  'ADMIN_OIDC_ISSUER',
  'ADMIN_OIDC_CLIENT_ID',
  'ADMIN_OIDC_CLIENT_SECRET',
  'ADMIN_OIDC_AUTHORIZATION_ENDPOINT',
  'ADMIN_OIDC_TOKEN_ENDPOINT',
  'ADMIN_OIDC_JWKS_URI',
];
const GOOGLE_ID = '123456789012-socialloginpanel.apps.googleusercontent.com';
const GOOGLE_SECRET = `GOCSPX-gizli-${run}-sosyal`;
const SERVICES_ID = 'com.ornek.panel';
const TEAM_ID = 'TEAM123456';
const KEY_ID = 'KEY1234567';
const appleKey = appleTestKey();
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const HANDOFF_URL = new RegExp(`^${escapeRegExp(ADMIN_ORIGIN)}/giris/apple#([A-Za-z0-9_-]{43})$`);
const APPLE_ERROR = `${ADMIN_ORIGIN}/giris/apple#hata`;

let app: NestExpressApplication;
let base = '';
const stub = new OidcStub({
  google: { clientId: GOOGLE_ID, secret: GOOGLE_SECRET },
  apple: { clientId: SERVICES_ID, apple: { teamId: TEAM_ID, keyId: KEY_ID, publicKey: appleKey.publicKey } },
});
stub.pkceOptional.add('apple');
const { call, signIn, csrf } = adminHttp(() => base);
let operator: { account: Account; client: Client } | undefined;

const resetRows = () =>
  asOwner(
    `UPDATE platform.login_provider SET enabled = false, settings = '{}', secret_ciphertext = NULL, secret_wrapped_dek = NULL,
            secret_key_version = NULL, secret_hints = '{}', version = version + 1, updated_by = NULL, updated_at = NULL`,
  );

function problem(res: { status: number; body: Problem }, status: number, code: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  const body: Record<string, unknown> = { ...res.body };
  if (status === 429) delete body.limitClass;
  assert.deepEqual(validate('#/components/schemas/Problem', body), []);
}

const dbNow = async (): Promise<Date> => ((await asOwner<{ now: Date }>(`SELECT clock_timestamp() AS now`))[0] as { now: Date }).now;

async function failures(since: Date): Promise<string[]> {
  await sleep(150);
  const rows = await asOwner<{ reason_code: string }>(
    `SELECT reason_code FROM platform.security_event WHERE event_type = 'auth.admin_social.failed' AND occurred_at >= $1 ORDER BY occurred_at`,
    [since],
  );
  return rows.map((r) => r.reason_code);
}

const adminIdOf = async (username: string): Promise<string> =>
  ((await asOwner<{ id: string }>(`SELECT admin_user_id::text AS id FROM identity.admin_local_credential WHERE username = $1`, [username]))[0] as { id: string }).id;
const links = (adminId: string) =>
  asOwner<{ provider: string; subject: string; email: string | null }>(
    `SELECT provider, subject, email FROM identity.admin_external_identity WHERE admin_user_id = $1 ORDER BY provider`,
    [adminId],
  );
const attemptStatus = async (state: string): Promise<string | undefined> =>
  (
    await asOwner<{ status: string }>(`SELECT status FROM identity.admin_social_attempt WHERE state_hash = sha256(convert_to($1, 'UTF8'))`, [state])
  )[0]?.status;

/** Panelden sağlayıcı ayarı (admin rolü, yeniden doğrulama). */
async function configure(provider: 'google' | 'apple', body: Record<string, unknown>): Promise<void> {
  const op = operator as { account: Account; client: Client };
  const r = await call<{ items: Array<{ provider: string; version: number }> }>('GET', BASE, op.client);
  const version = r.body.items.find((v) => v.provider === provider)?.version;
  let res = await call<Problem & { ready: boolean }>('PUT', `${BASE}/${provider}`, op.client, { version, ...body });
  if (res.status === 401 && res.body.code === 'reauth-required') {
    const re = await call<Problem>('POST', '/admin/v1/auth/password/reauth', op.client, { password: PASSWORD, code: await nextCode(op.account) });
    assert.equal(re.status, 200, JSON.stringify(re.body));
    res = await call<Problem & { ready: boolean }>('PUT', `${BASE}/${provider}`, op.client, { version, ...body });
  }
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

const googleOn = (settings: Record<string, string> = {}) =>
  configure('google', { enabled: true, settings: { clientId: GOOGLE_ID, ...settings }, secrets: { clientSecret: GOOGLE_SECRET } });
const appleOn = () =>
  configure('apple', { enabled: true, settings: { servicesId: SERVICES_ID, teamId: TEAM_ID, keyId: KEY_ID }, secrets: { privateKey: appleKey.pem.trim() } });

type StartRes = { authorizationUrl: string } & Problem;
const startSocial = (provider: string, client: Client) => call<StartRes>('POST', `/admin/v1/auth/social/${provider}/start`, client);
type LoginRes = { next: 'totp' | 'enroll'; expiresAt: string; enrollment?: { secret: string } } & Problem;
const googleCallback = (client: Client, code: string, state: string) =>
  call<LoginRes>('POST', '/admin/v1/auth/social/google/callback', client, { code, state });
const appleFinish = (client: Client, handoff: string) => call<LoginRes>('POST', '/admin/v1/auth/social/apple/finish', client, { handoff });

/** Apple'ın tarayıcıyı panelin dönüş ucuna POST ettirmesi: siteler arası, çerezsiz, form gövdesi. */
async function appleCallback(
  form: Record<string, string>,
  type = 'application/x-www-form-urlencoded',
): Promise<{ status: number; location: string | null; headers: Headers; text: string }> {
  const res = await fetch(`${base}/admin/v1/auth/apple/callback`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': type, origin: 'https://appleid.apple.com', 'sec-fetch-site': 'cross-site' },
    body: type === 'application/json' ? JSON.stringify(form) : new URLSearchParams(form).toString(),
  });
  return { status: res.status, location: res.headers.get('location'), headers: res.headers, text: await res.text() };
}

async function begin(provider: 'google' | 'apple', client: Client = browser()): Promise<{ client: Client; url: string; state: string; cookie: string }> {
  const res = await startSocial(provider, client);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const state = new URL(res.body.authorizationUrl).searchParams.get('state') ?? '';
  const cookie = client.jar.get('__Host-asoc') ?? '';
  assert.ok(cookie, 'girişim çerezi yok');
  return { client, url: res.body.authorizationUrl, state, cookie };
}

/** Bilet → doğrulayıcı kodu (ilk girişte kayıt) → oturum. */
async function complete(account: Account, client: Client, first: LoginRes): Promise<Me> {
  if (first.next === 'enroll') {
    assert.ok(first.enrollment);
    account.secret = base32Decode(first.enrollment.secret);
    account.lastStep = 0;
  }
  const done = await call<Me & Problem>('POST', '/admin/v1/auth/password/verify', client, { code: await nextCode(account) });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return done.body;
}

async function appleHandoff(sub: string, email: string | null, extra: Record<string, unknown> = {}) {
  const flow = await begin('apple');
  const code = stub.issue('apple', { authorizationUrl: flow.url, sub, email, emailVerified: 'true', claims: extra });
  const back = await appleCallback({ code, state: flow.state, user: '{"name":{"firstName":"Ada"}}' });
  return { ...flow, back };
}

before(async () => {
  await migrateTestDb();
  useTestEnv();
  for (const key of [...OIDC_KEYS, 'ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'SMS_TRANSPORT', 'SMS_FILE_DIR']) {
    delete process.env[key];
  }
  await stub.start();
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-soc-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    SOCIAL_LOGIN_STUB_BASE_URL: stub.base,
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      'admin-auth': [{ limit: 1000, windowSeconds: 60 }],
      'admin-read': [{ limit: 1000, windowSeconds: 60 }],
      'admin-write': [{ limit: 1000, windowSeconds: 60 }],
      'admin-sensitive': [{ limit: 1000, windowSeconds: 60 }],
      'admin-social-ip': [{ limit: 1000, windowSeconds: 60 }],
    }),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  await resetRows();
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const account = createAccount('so-op', run, PASSWORD);
  const { client, me } = await signIn(account, PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, 'admin', 'bootstrap')`, [me.id]);
  await csrf(client);
  operator = { account, client };
});

after(async () => {
  await app?.close();
  await stub.stop();
  // Kalıcı test veritabanı: sonraki test dosyaları panel ayarı olmadan başlar.
  await resetRows();
});

test('panel ayarı kapalıyken: giriş yollarında google/apple false, gidiş 403 provider-disabled, sağlayıcıya gidilmez; tanımsız sağlayıcı 404', async () => {
  const methods = await call<Record<string, boolean>>('GET', '/admin/v1/auth/methods', null, undefined, { origin: null });
  assert.equal(methods.status, 200);
  assert.equal(methods.body.google, false);
  assert.equal(methods.body.apple, false);
  assert.deepEqual(validate('#/components/schemas/AdminAuthMethods', methods.body), []);
  for (const p of ['google', 'apple']) {
    const client = browser();
    const res = await startSocial(p, client);
    problem(res, 403, 'provider-disabled');
    assert.equal(client.jar.size, 0);
  }
  problem(await startSocial('facebook', browser()), 404, 'not-found');
  assert.equal(stub.tokenRequests.length, 0);
  // Kapalıyken Apple dönüşü de yalnız #hata.
  const back = await appleCallback({ code: 'x', state: 'a'.repeat(43) });
  assert.equal(back.status, 303);
  assert.equal(back.location, APPLE_ERROR);
});

test('Google uçtan uca: PKCE S256 ve select_account; doğrulanmış eşit e-posta bağ kurar (denetimde); bilet → doğrulayıcı → oturum amr google+otp; /me identities maskeli; bağla ikinci giriş e-postaya bakmaz', async () => {
  await googleOn();
  const methods = await call<Record<string, boolean>>('GET', '/admin/v1/auth/methods', null, undefined, { origin: null });
  assert.equal(methods.body.google, true);

  const deniz = createAccount('so-deniz', run, PASSWORD);
  const res = await startSocial('google', browser());
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/AdminSocialStartResult', res.body), []);
  const set = res.cookies.find((c) => c.startsWith('__Host-asoc='));
  assert.ok(set);
  assert.match(set, /HttpOnly/i);
  assert.match(set, /SameSite=Lax/i);
  assert.match(set, /Secure/);
  assert.match(set, /Max-Age=600/);
  assert.doesNotMatch(set, /Domain=/i);
  const q = new URL(res.body.authorizationUrl).searchParams;
  assert.equal(new URL(res.body.authorizationUrl).origin + new URL(res.body.authorizationUrl).pathname, `${stub.issuer('google')}/authorize`);
  assert.equal(q.get('client_id'), GOOGLE_ID);
  assert.equal(q.get('redirect_uri'), `${ADMIN_ORIGIN}/giris/google`);
  assert.equal(q.get('response_type'), 'code');
  assert.equal(q.get('scope'), 'openid email profile');
  assert.equal(q.get('prompt'), 'select_account');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.match(q.get('code_challenge') ?? '', /^[A-Za-z0-9_-]{43}$/);
  assert.match(q.get('state') ?? '', /^[A-Za-z0-9_-]{43}$/);
  assert.match(q.get('nonce') ?? '', /^[A-Za-z0-9_-]{43}$/);
  assert.equal(q.get('hd'), null);

  const client = browser();
  const flow = await begin('google', client);
  const sub = `g-deniz-${run}`;
  const code = stub.issue('google', { authorizationUrl: flow.url, sub, email: deniz.email.toUpperCase() });
  const ok = await googleCallback(client, code, flow.state);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/AdminPasswordLoginResult', ok.body), []);
  assert.equal(ok.body.next, 'enroll');
  assert.ok(ok.cookies.some((c) => c.startsWith('__Host-apwd=') && /SameSite=Strict/i.test(c)));
  assert.ok(ok.cookies.some((c) => c.startsWith('__Host-asoc=;') && /Max-Age=0/.test(c)));
  assert.equal(await attemptStatus(flow.state), 'completed');
  // Bilet oturum değildir (AUT-01).
  assert.equal((await call('GET', '/admin/v1/me', client)).status, 401);
  const me = await complete(deniz, client, ok.body);
  assert.deepEqual(me.amr, ['google', 'otp']);
  assert.equal(me.authMethod, 'password');

  const id = await adminIdOf(deniz.username);
  assert.deepEqual(await links(id), [{ provider: 'google', subject: sub, email: deniz.email }]);
  const [audit] = await asOwner<{ after: Record<string, unknown>; row: string }>(
    `SELECT after, row_to_json(l)::text AS row FROM platform.audit_log l WHERE action = 'backoffice.admin_identity.link' AND object_id = $1::uuid`,
    [id],
  );
  assert.deepEqual(audit?.after, { provider: 'google', via: 'verified_email' });
  assert.ok(!audit?.row.includes(deniz.email), 'denetim kaydında e-posta');
  const [login] = await asOwner<{ after: Record<string, unknown> }>(
    `SELECT after FROM platform.audit_log WHERE action = 'backoffice.admin_session.login' AND actor_id = $1 ORDER BY occurred_at DESC LIMIT 1`,
    [id],
  );
  assert.deepEqual(login?.after?.amr, ['google', 'otp']);
  assert.equal(login?.after?.method, 'google');
  const view = await call<Me & { identities: Array<{ provider: string; email: string | null; linkedAt: string }> }>('GET', '/admin/v1/me', client);
  assert.equal(view.status, 200);
  assert.deepEqual(validate('#/components/schemas/AdminMe', view.body), []);
  assert.equal(view.body.identities.length, 1);
  assert.equal(view.body.identities[0]?.provider, 'google');
  assert.equal(view.body.identities[0]?.email, `r***@e***.test`);

  // Bağ kuruldu: ikinci girişte sağlayıcıdaki e-posta değişmiş ve doğrulanmamış olsa da bağ geçerli.
  const again = await begin('google');
  const code2 = stub.issue('google', { authorizationUrl: again.url, sub, email: `baska.${run}@example.test`, emailVerified: false });
  const second = await googleCallback(again.client, code2, again.state);
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.next, 'totp');
  assert.deepEqual(await links(id), [{ provider: 'google', subject: sub, email: deniz.email }]);
});

test('Google olumsuz: yanlış state, çerezsiz, tekrar, yanlış nonce/aud, süresi geçmiş, alg none/HS256, email_verified false, eşleşmeyen e-posta (hesap açılmaz), devre dışı hesap: hepsi aynı 401', async () => {
  await googleOn();
  const since = await dbNow();
  const ece = createAccount('so-ece', run, PASSWORD);
  const sub = `g-ece-${run}`;
  const now = Math.floor(Date.now() / 1000);

  // Yanlış state: çerez silinir, girişim dokunulmadan kalır; doğru state'le ama çerezsiz ikinci deneme de 401.
  const a = await begin('google');
  const codeA = stub.issue('google', { authorizationUrl: a.url, sub, email: ece.email });
  problem(await googleCallback(a.client, codeA, 'Z'.repeat(43)), 401, 'unauthenticated');
  assert.equal(a.client.jar.has('__Host-asoc'), false);
  assert.equal(await attemptStatus(a.state), 'started');
  problem(await googleCallback(a.client, codeA, a.state), 401, 'unauthenticated');

  // Tekrar: aynı çerez ve state ikinci kez geçmez.
  const r = await begin('google');
  const codeR = stub.issue('google', { authorizationUrl: r.url, sub: `g-yok-${run}`, email: `yok.${run}@example.test` });
  problem(await googleCallback(r.client, codeR, r.state), 401, 'unauthenticated');
  r.client.jar.set('__Host-asoc', r.cookie);
  problem(await googleCallback(r.client, codeR, r.state), 401, 'unauthenticated');
  assert.equal(await attemptStatus(r.state), 'failed');

  const bad = async (over: { claims?: Record<string, unknown>; header?: Record<string, unknown>; email?: string; emailVerified?: boolean | 'false' }) => {
    const f = await begin('google');
    const code = stub.issue('google', { authorizationUrl: f.url, sub, email: over.email ?? ece.email, emailVerified: over.emailVerified, claims: over.claims, header: over.header });
    problem(await googleCallback(f.client, code, f.state), 401, 'unauthenticated');
    assert.equal(await attemptStatus(f.state), 'failed');
  };
  await bad({ claims: { nonce: 'baska-bir-nonce' } });
  await bad({ claims: { aud: '999999999999-baska.apps.googleusercontent.com' } });
  await bad({ claims: { iat: now - 1200, exp: now - 600 } });
  await bad({ header: { alg: 'none' } });
  await bad({ header: { alg: 'HS256' } });
  await bad({ emailVerified: false });
  await bad({ emailVerified: 'false' });
  // Eşleşmeyen e-posta: hesap açılmaz, bağ kurulmaz.
  const stranger = `yabanci.${run}@example.test`;
  await bad({ email: stranger });
  assert.deepEqual(await asOwner(`SELECT id FROM identity.admin_user WHERE lower(email) = $1`, [stranger]), []);
  assert.deepEqual(await links(await adminIdOf(ece.username)), []);
  // Devre dışı hesap.
  const kerem = createAccount('so-kerem', run, PASSWORD);
  const keremId = await adminIdOf(kerem.username);
  await asOwner(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'test' WHERE id = $1`, [keremId]);
  const d = await begin('google');
  const codeD = stub.issue('google', { authorizationUrl: d.url, sub: `g-kerem-${run}`, email: kerem.email });
  problem(await googleCallback(d.client, codeD, d.state), 401, 'unauthenticated');
  assert.deepEqual(await links(keremId), []);

  const reasons = await failures(since);
  for (const reason of ['state', 'binding', 'status_failed', 'id_token_nonce', 'id_token_audience', 'id_token_expired', 'id_token_alg', 'email_unverified', 'no_match', 'disabled']) {
    assert.ok(reasons.includes(reason), `${reason} yok: ${reasons.join(',')}`);
  }
  // Olay satırlarında e-posta ya da kod yok.
  const rows = await asOwner<{ row: string }>(
    `SELECT row_to_json(e)::text AS row FROM platform.security_event e WHERE event_type = 'auth.admin_social.failed' AND occurred_at >= $1`,
    [since],
  );
  for (const row of rows) assert.ok(!row.row.includes(ece.email) && !row.row.includes(stranger) && !row.row.includes('code-google-'), row.row);
});

test('Google alan adı kısıtı: hd ipucu gider; ID token hd farklıysa ya da yoksa 401', async () => {
  await googleOn({ hostedDomain: 'ornek.com.tr' });
  const ayla = createAccount('so-ayla', run, PASSWORD);
  const f = await begin('google');
  assert.equal(new URL(f.url).searchParams.get('hd'), 'ornek.com.tr');
  const code = stub.issue('google', { authorizationUrl: f.url, sub: `g-ayla-${run}`, email: ayla.email });
  problem(await googleCallback(f.client, code, f.state), 401, 'unauthenticated');
  const g = await begin('google');
  const ok = stub.issue('google', { authorizationUrl: g.url, sub: `g-ayla-${run}`, email: ayla.email, claims: { hd: 'ornek.com.tr' } });
  const res = await googleCallback(g.client, ok, g.state);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  await googleOn();
});

test('Apple uçtan uca: form_post dönüşü yalnız 303 (no-referrer, no-store, gövde yok), ES256 istemci sırrı, devir kodu çerezle; amr apple+otp; devir kodu tek kullanımlık', async () => {
  await appleOn();
  const methods = await call<Record<string, boolean>>('GET', '/admin/v1/auth/methods', null, undefined, { origin: null });
  assert.equal(methods.body.apple, true);
  const ada = createAccount('so-ada', run, PASSWORD);
  const sub = `000123.apple-ada-${run}`;
  const before = stub.tokenRequests.length;
  const flow = await appleHandoff(sub, ada.email);
  const q = new URL(flow.url).searchParams;
  assert.equal(q.get('response_mode'), 'form_post');
  assert.equal(q.get('scope'), 'name email');
  assert.equal(q.get('redirect_uri'), `${ADMIN_ORIGIN}/admin/v1/auth/apple/callback`);
  assert.equal(q.get('client_id'), SERVICES_ID);
  assert.equal(q.get('code_challenge'), null);

  assert.equal(flow.back.status, 303);
  assert.equal(flow.back.headers.get('cache-control'), 'no-store');
  assert.equal(flow.back.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(flow.back.text, '');
  assert.deepEqual(flow.back.headers.getSetCookie(), []);
  const handoff = HANDOFF_URL.exec(flow.back.location ?? '')?.[1];
  assert.ok(handoff, flow.back.location ?? '');
  // Sahte token ucu ES256 istemci sırrını (kid, iss=Team ID, sub=Services ID, aud, 5 dk) doğruladı.
  assert.deepEqual(stub.tokenRequests.slice(before), [{ provider: 'apple', ok: true }]);
  assert.equal(await attemptStatus(flow.state), 'verified');

  const ok = await appleFinish(flow.client, handoff);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(validate('#/components/schemas/AdminPasswordLoginResult', ok.body), []);
  assert.equal(await attemptStatus(flow.state), 'completed');
  const me = await complete(ada, flow.client, ok.body);
  assert.deepEqual(me.amr, ['apple', 'otp']);
  assert.equal(me.authMethod, 'password');
  assert.deepEqual(await links(await adminIdOf(ada.username)), [{ provider: 'apple', subject: sub, email: ada.email }]);
  // Tek kullanımlık: aynı çerez ve devir koduyla ikinci kez geçmez.
  flow.client.jar.set('__Host-asoc', flow.cookie);
  problem(await appleFinish(flow.client, handoff), 401, 'unauthenticated');
});

test('Apple olumsuz: başka tarayıcıda devir kodu geçmez; yanlış devir kodu girişimi bitirir; iptal, bilinmeyen state, JSON gövde, yanlış nonce: #hata; gizli aktarım adresi eşleşmez', async () => {
  await appleOn();
  const since = await dbNow();
  const ayse = createAccount('so-ayse', run, PASSWORD);
  const sub = `000123.apple-ayse-${run}`;

  // Başka tarayıcı: kendi girişim çereziyle de, çerezsiz de geçmez; asıl tarayıcı sonra geçer.
  const flow = await appleHandoff(sub, ayse.email);
  const handoff = HANDOFF_URL.exec(flow.back.location ?? '')?.[1] as string;
  assert.ok(handoff);
  problem(await appleFinish(browser(), handoff), 401, 'unauthenticated');
  const other = await begin('apple');
  problem(await appleFinish(other.client, handoff), 401, 'unauthenticated');
  assert.equal(await attemptStatus(flow.state), 'verified');
  const ok = await appleFinish(flow.client, handoff);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));

  // Yanlış devir kodu doğru çerezle: girişim biter, doğru kod da artık geçmez.
  const f2 = await appleHandoff(sub, ayse.email);
  const h2 = HANDOFF_URL.exec(f2.back.location ?? '')?.[1] as string;
  problem(await appleFinish(f2.client, `${h2.startsWith('A') ? 'B' : 'A'}${h2.slice(1)}`), 401, 'unauthenticated');
  assert.equal(await attemptStatus(f2.state), 'failed');
  f2.client.jar.set('__Host-asoc', f2.cookie);
  problem(await appleFinish(f2.client, h2), 401, 'unauthenticated');

  // Apple'da iptal, bilinmeyen state, JSON gövde ve yanlış nonce: hepsi yalnız #hata; neden yazılmaz.
  const c = await begin('apple');
  const cancelled = await appleCallback({ error: 'user_cancelled_authorize', state: c.state });
  assert.deepEqual([cancelled.status, cancelled.location], [303, APPLE_ERROR]);
  const unknown = await appleCallback({ code: 'kod', state: 'Q'.repeat(43) });
  assert.deepEqual([unknown.status, unknown.location], [303, APPLE_ERROR]);
  const json = await appleCallback({ code: 'kod', state: c.state }, 'application/json');
  assert.deepEqual([json.status, json.location], [303, APPLE_ERROR]);
  const n = await appleHandoff(sub, ayse.email, { nonce: 'baska-nonce' });
  assert.deepEqual([n.back.status, n.back.location], [303, APPLE_ERROR]);
  assert.equal(await attemptStatus(n.state), 'failed');

  // Gizli aktarım adresi hesabın adresi değildir: eşleşmez (bağ yok, hesap açılmaz).
  const relay = await appleHandoff(`000123.apple-relay-${run}`, `x${run}@privaterelay.appleid.com`);
  const hr = HANDOFF_URL.exec(relay.back.location ?? '')?.[1] as string;
  problem(await appleFinish(relay.client, hr), 401, 'unauthenticated');

  const reasons = await failures(since);
  for (const reason of ['binding', 'status_started', 'handoff', 'status_failed', 'provider_error', 'state', 'malformed', 'id_token_nonce', 'no_match']) {
    assert.ok(reasons.includes(reason), `${reason} yok: ${reasons.join(',')}`);
  }
});

test('bağ kaldırma: rol ve yeniden doğrulama ister, 204, denetimde; ikinci kez 404; bağ gidince eski kimlik eşleşmeyen e-postayla girmez', async () => {
  await googleOn();
  const kaan = createAccount('so-kaan', run, PASSWORD);
  // Yeniden doğrulama rol ister (rolsüz hesap hassas işlem yapamaz); en düşük yetkili rol yeter.
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, 'support', 'bootstrap')`, [await adminIdOf(kaan.username)]);
  const sub = `g-kaan-${run}`;
  const f = await begin('google');
  const first = await googleCallback(f.client, stub.issue('google', { authorizationUrl: f.url, sub, email: kaan.email }), f.state);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  await complete(kaan, f.client, first.body);
  await csrf(f.client);
  problem(await call<Problem>('DELETE', '/admin/v1/me/identities/google', f.client), 401, 'reauth-required');
  const re = await call<Problem>('POST', '/admin/v1/auth/password/reauth', f.client, { password: PASSWORD, code: await nextCode(kaan) });
  assert.equal(re.status, 200, JSON.stringify(re.body));
  problem(await call<Problem>('DELETE', '/admin/v1/me/identities/facebook', f.client), 404, 'not-found');
  const del = await call('DELETE', '/admin/v1/me/identities/google', f.client);
  assert.equal(del.status, 204);
  problem(await call<Problem>('DELETE', '/admin/v1/me/identities/google', f.client), 404, 'not-found');
  const id = await adminIdOf(kaan.username);
  assert.deepEqual(await links(id), []);
  const audit = await asOwner<{ before: Record<string, unknown> }>(
    `SELECT before FROM platform.audit_log WHERE action = 'backoffice.admin_identity.unlink' AND object_id = $1::uuid`,
    [id],
  );
  assert.deepEqual(audit.map((a) => a.before), [{ provider: 'google' }]);
  const me = await call<{ identities: unknown[] }>('GET', '/admin/v1/me', f.client);
  assert.deepEqual(me.body.identities, []);
  // Bağ yok: aynı Google kimliği, hesabın adresine eşit olmayan e-postayla 401.
  const g = await begin('google');
  problem(await googleCallback(g.client, stub.issue('google', { authorizationUrl: g.url, sub, email: `eski.${run}@example.test` }), g.state), 401, 'unauthenticated');
});

test('sağlayıcı akış sırasında kapatılırsa: Google dönüşü 403 provider-disabled, Apple dönüşü #hata; giriş yolları false', async () => {
  await googleOn();
  await appleOn();
  const g = await begin('google');
  const a = await begin('apple');
  const codeG = stub.issue('google', { authorizationUrl: g.url, sub: `g-kapali-${run}`, email: `kapali.${run}@example.test` });
  const codeA = stub.issue('apple', { authorizationUrl: a.url, sub: `a-kapali-${run}`, email: `kapali.${run}@example.test` });
  await configure('google', { enabled: false, settings: { clientId: GOOGLE_ID } });
  await configure('apple', { enabled: false, settings: { servicesId: SERVICES_ID, teamId: TEAM_ID, keyId: KEY_ID } });
  problem(await googleCallback(g.client, codeG, g.state), 403, 'provider-disabled');
  const back = await appleCallback({ code: codeA, state: a.state });
  assert.deepEqual([back.status, back.location], [303, APPLE_ERROR]);
  assert.equal(await attemptStatus(g.state), 'failed');
  assert.equal(await attemptStatus(a.state), 'failed');
  const methods = await call<Record<string, boolean>>('GET', '/admin/v1/auth/methods', null, undefined, { origin: null });
  assert.deepEqual([methods.body.google, methods.body.apple], [false, false]);
  problem(await startSocial('google', browser()), 403, 'provider-disabled');
});
