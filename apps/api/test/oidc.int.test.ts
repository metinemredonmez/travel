// Apple ve Google ile giriş uçtan uca (ACC-02 AC1, ACC-03, ACC-04; 43-api Akış 2; TOK-01, TOK-02, TOK-03, AUT-03,
// SES-02, WEB-03). Gerçek PostgreSQL + Valkey; sağlayıcılar yerel taklit (oidc-stub.ts): dışarıya istek yok.
// Her istemci kendi çerez kavanozunu taşır; Set-Cookie başlıkları tarayıcı gibi işlenir (Max-Age=0 siler).
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { betaCodeHmac } from '../src/modules/identity/credentials.js';
import { OIDC_COOKIE } from '../src/modules/identity/oidc.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { GUEST_COOKIE, SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, dbNow, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { appleTestKey, OidcStub, type StubProvider } from './support/oidc-stub.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Auth = Schemas['AuthResult'];
type Start = Schemas['OidcStartResult'];
interface ProblemBody {
  code: string;
  status: number;
  errors?: { pointer: string; code: string }[];
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const PEPPER = 'test-only-identity-pepper-0123456789ab';
const run = Date.now().toString(36);
const appleKey = appleTestKey();
const stub = new OidcStub({
  google: { clientId: 'google-client.apps', secret: 'test-only-google-secret-0123' },
  apple: { clientId: 'app.travel.web', apple: { teamId: 'TEAM123456', keyId: 'KEY1234567', publicKey: appleKey.publicKey } },
});
let app: NestExpressApplication;
let worker: INestApplicationContext;
let base = '';
let mailDir = '';
let notice = '';

interface Client {
  jar: Map<string, string>;
  userId?: string;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
}

const browser = (): Client => ({ jar: new Map() });
const mail = (label: string): string => `oidc.${label}.${run}@example.test`;
const sub = (label: string): string => `sub-${label}-${run}`;
const key = (): string => `k-${uuidv7()}`;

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
    if (method !== 'GET' && csrf !== undefined && extra[CSRF_HEADER] === undefined) headers[CSRF_HEADER] = csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (client) absorb(client, res.headers.getSetCookie());
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

async function newUser(label: string, into: Client = browser()): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed') RETURNING id",
    [mail(label)],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  into.jar.set(SESSION_COOKIE, s.token);
  into.jar.set(CSRF_COOKIE, issueCsrfToken(process.env.CSRF_KEY as string, s.id));
  into.userId = u.id;
  return into;
}

async function betaInvite(): Promise<string> {
  const code = `BETA-OIDC-${run.toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  await asOwner('INSERT INTO identity.beta_invite (code_hmac, max_uses) VALUES ($1, 1)', [betaCodeHmac(PEPPER, code)]);
  return code;
}

async function start(provider: StubProvider, client: Client): Promise<Start> {
  const r = await call<Start & ProblemBody>('POST', `/v1/auth/oidc/${provider}/start`, client, { client: 'web' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/OidcStartResult', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.ok(client.jar.get(OIDC_COOKIE)?.startsWith(`${r.body.attemptId}.`), 'girişim çerezi');
  return r.body;
}

const stateOf = (s: Start): string => new URL(s.authorizationUrl as string).searchParams.get('state') as string;

function callback(provider: StubProvider, client: Client, body: Record<string, unknown>) {
  return call<Auth & ProblemBody>('POST', `/v1/auth/oidc/${provider}/callback`, client, body);
}

/** Başlat, sağlayıcıda onayla (taklit), callback'e gönderilecek gövdeyi döner. */
async function authorize(provider: StubProvider, client: Client, input: Omit<Parameters<OidcStub['issue']>[1], 'authorizationUrl'>) {
  const s = await start(provider, client);
  const code = stub.issue(provider, { ...input, authorizationUrl: s.authorizationUrl as string });
  return { s, body: { attemptId: s.attemptId, code, state: stateOf(s) } };
}

async function attempt(id: string): Promise<{ status: string; id_subject: string | null; id_email: string | null; link_user_id: string | null }> {
  const [row] = await asOwner<{ status: string; id_subject: string | null; id_email: string | null; link_user_id: string | null }>(
    'SELECT status, id_subject, id_email, link_user_id FROM identity.oidc_attempt WHERE id = $1',
    [id],
  );
  if (!row) throw new Error('girişim yok');
  return row;
}

async function identities(userId: string): Promise<{ provider: string; subject: string; used: boolean }[]> {
  return asOwner(
    'SELECT provider, subject, last_used_at IS NOT NULL AS used FROM identity.auth_identity WHERE user_id = $1 ORDER BY provider',
    [userId],
  );
}

async function userByEmail(email: string): Promise<{ id: string; signup_via: string } | undefined> {
  const [u] = await asOwner<{ id: string; signup_via: string }>('SELECT id, signup_via FROM identity.app_user WHERE email_normalized = $1', [email]);
  return u;
}

async function events(type: string, since: Date): Promise<{ reason_code: string | null; actor_id: string | null; provider: string | null }[]> {
  for (let i = 0; i < 100; i++) {
    const rows = await asOwner<{ reason_code: string | null; actor_id: string | null; provider: string | null }>(
      "SELECT reason_code, actor_id, details->>'provider' AS provider FROM platform.security_event WHERE event_type = $1 AND occurred_at >= $2 ORDER BY occurred_at",
      [type, since],
    );
    if (rows.length > 0) return rows;
    await new Promise((r) => setTimeout(r, 20));
  }
  return [];
}

const seen = new Set<string>();
async function readCode(email: string, label: string): Promise<string> {
  const pattern = new RegExp(`${label}: ([0-9]{6})`);
  for (let i = 0; i < 300; i++) {
    const files = (await readdir(mailDir)).filter((f) => f.endsWith('.eml'));
    for (const f of files.sort().reverse()) {
      if (seen.has(f)) continue;
      const text = await readFile(join(mailDir, f), 'utf8');
      const m = pattern.exec(text);
      if (text.includes(`To: ${email}\r\n`) && m?.[1]) {
        seen.add(f);
        return m[1];
      }
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Kod e-postası bulunamadı: ${email}`);
}

async function challengesFor(email: string): Promise<{ id: string; oidc_attempt_id: string | null }[]> {
  return asOwner("SELECT id, oidc_attempt_id FROM identity.otp_challenge WHERE email_normalized = $1 AND purpose = 'link_identity'", [email]);
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  mailDir = await mkdtemp(join(tmpdir(), 'travel-mail-'));
  await stub.start();
  useTestEnv({
    MAIL_FILE_DIR: mailDir,
    OIDC_STUB_BASE_URL: stub.base,
    OIDC_GOOGLE_CLIENT_ID: 'google-client.apps',
    OIDC_GOOGLE_CLIENT_SECRET: 'test-only-google-secret-0123',
    OIDC_APPLE_CLIENT_ID: 'app.travel.web',
    OIDC_APPLE_TEAM_ID: 'TEAM123456',
    OIDC_APPLE_KEY_ID: 'KEY1234567',
    OIDC_APPLE_PRIVATE_KEY: appleKey.pem,
    OIDC_APPLE_BUNDLE_ID: 'app.travel.ios',
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      read: [{ limit: 1000, windowSeconds: 60 }],
      write: [{ limit: 1000, windowSeconds: 60 }],
      'auth-otp-request': [{ limit: 1000, windowSeconds: 3600 }],
      'auth-otp-verify': [{ limit: 1000, windowSeconds: 600 }],
      'auth-oidc': [{ limit: 1000, windowSeconds: 600 }],
      'invite-join': [{ limit: 500, windowSeconds: 3_600 }],
      'invite-join-token': [{ limit: 500, windowSeconds: 3_600 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  const { createWorkerApp } = await import('../src/worker-app.js');
  worker = await createWorkerApp();
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  notice = process.env.PRIVACY_NOTICE_VERSION ?? '';
});

after(async () => {
  await app.close();
  await worker.close();
  await stub.stop();
  await asOwner(
    `DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`,
    [`oidc.%.${run}@example.test`],
  );
});

test('Google ile yeni hesap: davet kodu yoksa girişim bekler, aynı girişim kodla tamamlanır; sonraki giriş iss + sub ile', async () => {
  const since = await dbNow();
  const email = mail('g-new');
  const b = browser();
  const shown = (await (await fetch(`${base}/v1/client-config`)).json()) as { signIn: Record<string, boolean> };
  assert.deepEqual(shown.signIn, { google: true, apple: true, password: true, inviteRequired: true });
  const { s, body } = await authorize('google', b, { sub: sub('g-new'), email: email.toUpperCase() });
  const url = new URL(s.authorizationUrl as string);
  assert.equal(`${url.origin}${url.pathname}`, `${stub.base}/google/authorize`);
  assert.equal(url.searchParams.get('redirect_uri'), `${ORIGIN}/giris/oidc/google`);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('nonce'), s.nonce);
  assert.equal(url.searchParams.get('response_mode'), null);

  // ACC-03: kapalı betada davet kodu yok → 403; kimlik girişimde bekler (sağlayıcı e-postayı bir kez verebilir).
  const tokenCalls = stub.tokenRequests.length;
  const noInvite = await callback('google', b, body);
  assert.equal(noInvite.status, 403, JSON.stringify(noInvite.body));
  assert.equal(noInvite.body.code, 'beta-invite-required');
  assert.deepEqual(await attempt(s.attemptId), { status: 'signup_pending', id_subject: sub('g-new'), id_email: email, link_user_id: null });
  assert.equal(await userByEmail(email), undefined);
  const wrongInvite = await callback('google', b, { ...body, betaInviteCode: 'BETA-YOK-0000' });
  assert.equal(wrongInvite.status, 403);

  const invite = await betaInvite();
  const ok = await callback('google', b, { ...body, betaInviteCode: invite });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(validate('#/components/schemas/AuthResult', ok.body), []);
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.equal(ok.body.isNewUser, true);
  assert.equal(ok.body.user?.email, email);
  assert.deepEqual(ok.body.user?.authMethods, ['email_otp', 'google']);
  assert.equal(stub.tokenRequests.length - tokenCalls, 1, 'kod sağlayıcıda bir kez değiş tokuş edildi');
  assert.ok(b.jar.has(SESSION_COOKIE) && !b.jar.has(OIDC_COOKIE), 'oturum açıldı, girişim çerezi silindi');
  const user = await userByEmail(email);
  assert.ok(user);
  assert.equal(user.signup_via, 'beta_invite');
  assert.deepEqual(await identities(user.id), [{ provider: 'google', subject: sub('g-new'), used: false }]);
  assert.deepEqual(await attempt(s.attemptId), { status: 'completed', id_subject: null, id_email: null, link_user_id: null });
  const [consent] = await asOwner<{ n: number }>(
    "SELECT count(*)::int AS n FROM identity.consent_record WHERE subject_id = $1 AND purpose = 'privacy_notice' AND document_version = $2",
    [user.id, notice],
  );
  assert.equal(consent?.n, 1);
  const me = await call<Schemas['User']>('GET', '/v1/me', b);
  assert.deepEqual(me.body.authMethods, ['email_otp', 'google']);

  // Sonraki giriş: e-posta değişse de (ya da hiç gelmese de) eşleştirme `iss + sub`.
  const b2 = browser();
  const again = await authorize('google', b2, { sub: sub('g-new'), email: null });
  const login = await callback('google', b2, again.body);
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.isNewUser, false);
  assert.equal(login.body.user?.id, user.id);
  assert.deepEqual(await identities(user.id), [{ provider: 'google', subject: sub('g-new'), used: true }]);
  const logins = await events('auth.login.succeeded', since);
  assert.ok(logins.some((e) => e.reason_code === 'oidc_signup' && e.actor_id === user.id && e.provider === 'google'));
});

test('TOK-03: state, girişim çerezi, kod tekrarı ve aynı anda iki callback; hepsi aynı 400', async () => {
  const since = await dbNow();
  // Yanlış state: sağlayıcıya gidilmez, girişim yanmaz (state 256 bit; tahmin edilemez).
  const a = browser();
  const { s, body } = await authorize('google', a, { sub: sub('tok3'), email: mail('tok3') });
  const tokenCalls = stub.tokenRequests.length;
  const badState = await callback('google', a, { ...body, state: 'x'.repeat(43) });
  assert.equal(badState.status, 400);
  assert.equal(badState.body.code, 'oidc-failed');
  assert.equal(stub.tokenRequests.length, tokenCalls);
  assert.equal((await attempt(s.attemptId)).status, 'started');

  // Başka tarayıcı: kod ve state ele geçirilse de girişim çerezi olmadan tamamlanamaz (login CSRF).
  const other = browser();
  const stolen = await callback('google', other, body);
  assert.equal(stolen.status, 400);
  // Başka tarayıcının kendi girişim çerezi de başka girişime geçmez.
  await start('google', other);
  assert.equal((await callback('google', other, body)).status, 400);
  // Sağlayıcı yolu: yanlış sağlayıcı ucuna gönderilen girişim.
  assert.equal((await callback('apple', a, body)).status, 400);
  assert.equal(stub.tokenRequests.length, tokenCalls);

  // Doğru tarayıcı tamamlar (davet kodu yok → bekleme), aynı gövde tekrar 400.
  const invite = await betaInvite();
  const ok = await callback('google', a, { ...body, betaInviteCode: invite });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const replayBrowser: Client = { jar: new Map([[OIDC_COOKIE, `${s.attemptId}.${'A'.repeat(43)}`]]) };
  assert.equal((await callback('google', replayBrowser, body)).status, 400, 'tamamlanan girişim');

  // Aynı anda iki callback: yalnız biri kodu değiş tokuş eder.
  const c = browser();
  const second = await authorize('google', c, { sub: sub('tok3'), email: mail('tok3') });
  const before = stub.tokenRequests.length;
  const [r1, r2] = await Promise.all([callback('google', c, second.body), callback('google', c, second.body)]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 400]);
  assert.equal(stub.tokenRequests.length - before, 1);
  assert.equal((await callback('google', c, second.body)).status, 400, 'tekrar');

  const failed = await events('auth.oidc.failed', since);
  assert.ok(failed.some((e) => e.reason_code === 'state'));
  assert.ok(failed.some((e) => e.reason_code === 'binding'));
  assert.ok(failed.some((e) => e.reason_code === 'status_exchanged' || e.reason_code === 'status_completed'));
});

test('TOK-01 uçtan uca: nonce, aud ve imza uyuşmazlığında girişim yanar; sağlayıcı hatası; doğrulanmamış e-posta hesap açmaz', async () => {
  const since = await dbNow();
  const cases: [string, Omit<Parameters<OidcStub['issue']>[1], 'authorizationUrl'>][] = [
    ['id_token_nonce', { sub: sub('t1'), email: mail('t1'), claims: { nonce: 'baska' } }],
    ['id_token_audience', { sub: sub('t1'), email: mail('t1'), claims: { aud: 'baska-istemci' } }],
    ['id_token_issuer', { sub: sub('t1'), email: mail('t1'), claims: { iss: 'https://accounts.google.com' } }],
    ['id_token_alg', { sub: sub('t1'), email: mail('t1'), header: { alg: 'HS256' } }],
    ['id_token_kid', { sub: sub('t1'), email: mail('t1'), header: { kid: 'bilinmeyen' } }],
    ['id_token_signature', { sub: sub('t1'), email: mail('t1'), signWith: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey }],
  ];
  for (const [reason, input] of cases) {
    const b = browser();
    const { s, body } = await authorize('google', b, input);
    const r = await callback('google', b, body);
    assert.equal(r.status, 400, reason);
    assert.equal(r.body.code, 'oidc-failed');
    assert.equal((await attempt(s.attemptId)).status, 'failed', reason);
    assert.equal((await callback('google', b, body)).status, 400, `${reason}: yanan girişim tekrar denenemez`);
  }
  // Sağlayıcı token ucu hata verir ya da JSON dönmez.
  for (const mode of ['token_500', 'token_html'] as const) {
    const b = browser();
    const { s, body } = await authorize('google', b, { sub: sub('t1'), email: mail('t1') });
    stub.mode = mode;
    const r = await callback('google', b, body);
    stub.mode = 'ok';
    assert.equal(r.status, 400, mode);
    assert.equal((await attempt(s.attemptId)).status, 'failed');
  }
  // Sağlayıcı e-postayı doğrulamadıysa (ya da hiç vermediyse) yeni hesap açılmaz.
  for (const [label, verified] of [['unv1', false], ['unv2', 'false']] as const) {
    const b = browser();
    const { s, body } = await authorize('google', b, { sub: sub(label), email: mail(label), emailVerified: verified });
    const r = await callback('google', b, { ...body, betaInviteCode: await betaInvite() });
    assert.equal(r.status, 400, label);
    assert.equal(r.body.code, 'oidc-failed');
    assert.equal(await userByEmail(mail(label)), undefined);
    assert.equal((await attempt(s.attemptId)).status, 'failed');
  }
  const failed = await events('auth.oidc.failed', since);
  for (const reason of ['id_token_nonce', 'id_token_audience', 'id_token_issuer', 'id_token_alg', 'id_token_kid', 'id_token_signature', 'token_exchange', 'token_response', 'email_unverified']) {
    assert.ok(failed.some((e) => e.reason_code === reason), reason);
  }
});

test('ACC-02 AC1: e-postası mevcut hesap otomatik bağlanmaz; 409, aynı tarayıcıdan e-posta koduyla bağlanır', async () => {
  const since = await dbNow();
  const owner = await newUser('link');
  const email = mail('link');
  const b = browser();
  const { s, body } = await authorize('google', b, { sub: sub('link'), email });
  const r = await callback('google', b, body);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, 'account-link-required');
  assert.ok(!b.jar.has(SESSION_COOKIE), 'oturum açılmadı');
  assert.deepEqual(await identities(owner.userId as string), []);
  assert.deepEqual(await attempt(s.attemptId), { status: 'link_pending', id_subject: sub('link'), id_email: email, link_user_id: owner.userId });

  // Başka tarayıcı ya da başka adres kod almaz; yanıt aynı (varlık sızmaz).
  for (const [client, to] of [[browser(), email], [b, mail('baska')]] as const) {
    const req = await call<Schemas['OtpChallenge']>('POST', '/v1/auth/otp/request', client, { email: to, purpose: 'link_identity' });
    assert.equal(req.status, 202, JSON.stringify(req.body));
    assert.deepEqual(validate('#/components/schemas/OtpChallenge', req.body), []);
  }
  assert.deepEqual(await challengesFor(email), []);
  assert.deepEqual(await challengesFor(mail('baska')), []);

  // Doğru tarayıcı: kod hesabın adresine gider ve girişime bağlanır.
  const req = await call<Schemas['OtpChallenge']>('POST', '/v1/auth/otp/request', b, { email, purpose: 'link_identity' });
  assert.equal(req.status, 202);
  assert.deepEqual(await challengesFor(email), [{ id: req.body.challengeId, oidc_attempt_id: s.attemptId }]);
  const code = await readCode(email, 'Hesap bağlama kodun');

  // Kod başka tarayıcıda doğrulanamaz (girişim çerezi yok); kod yanar, kimlik bağlanmaz.
  const wrongBrowser = await call<ProblemBody>('POST', '/v1/auth/otp/verify', browser(), { challengeId: req.body.challengeId, code, client: 'web' });
  assert.equal(wrongBrowser.status, 400);
  assert.equal(wrongBrowser.body.code, 'otp-invalid');
  assert.deepEqual(await identities(owner.userId as string), []);

  const req2 = await call<Schemas['OtpChallenge']>('POST', '/v1/auth/otp/request', b, { email, purpose: 'link_identity' });
  const code2 = await readCode(email, 'Hesap bağlama kodun');
  const v = await call<Auth & ProblemBody>('POST', '/v1/auth/otp/verify', b, { challengeId: req2.body.challengeId, code: code2, client: 'web' });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assert.deepEqual(validate('#/components/schemas/AuthResult', v.body), []);
  assert.equal(v.body.isNewUser, false);
  assert.equal(v.body.user?.id, owner.userId);
  assert.deepEqual(v.body.user?.authMethods, ['email_otp', 'google']);
  assert.ok(b.jar.has(SESSION_COOKIE) && !b.jar.has(OIDC_COOKIE));
  assert.deepEqual(await identities(owner.userId as string), [{ provider: 'google', subject: sub('link'), used: false }]);
  assert.deepEqual(await attempt(s.attemptId), { status: 'completed', id_subject: null, id_email: null, link_user_id: null });
  const [audit] = await asOwner<{ n: number }>(
    "SELECT count(*)::int AS n FROM platform.audit_log WHERE action = 'identity.auth_identity.link' AND actor_id = $1",
    [owner.userId],
  );
  assert.equal(audit?.n, 1);
  const linked = await events('auth.oidc.linked', since);
  assert.deepEqual(linked.map((e) => [e.actor_id, e.provider]), [[owner.userId, 'google']]);

  // Bağlandıktan sonra Google ile doğrudan giriş.
  const b2 = browser();
  const again = await authorize('google', b2, { sub: sub('link'), email });
  const login = await callback('google', b2, again.body);
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.user?.id, owner.userId);

  // Bağlama süresi geçen girişim kod almaz.
  const other = await newUser('link-exp');
  const b3 = browser();
  const pending = await authorize('google', b3, { sub: sub('link-exp'), email: mail('link-exp') });
  assert.equal((await callback('google', b3, pending.body)).status, 409);
  await asOwner("UPDATE identity.oidc_attempt SET expires_at = now() - interval '1 second' WHERE id = $1", [pending.s.attemptId]);
  await call('POST', '/v1/auth/otp/request', b3, { email: mail('link-exp'), purpose: 'link_identity' });
  assert.deepEqual(await challengesFor(mail('link-exp')), []);
  assert.deepEqual(await identities(other.userId as string), []);
});

test('Apple: form_post ve ES256 istemci sırrı; misafir tarayıcıda davet kodu yerine misafir üyelik (ACC-04)', async () => {
  const ece = await newUser('apple-org');
  const trip = await call<Schemas['Trip']>('POST', '/v1/trips', ece, { title: 'Sapanca' }, { 'idempotency-key': key() });
  assert.equal(trip.status, 201, JSON.stringify(trip.body));
  const inv = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${trip.body.id}/invites`, ece, { maxUses: 5 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201);
  const guest = browser();
  const joined = await call<Schemas['JoinResult']>(
    'POST',
    `/v1/invites/${inv.body.token}/join`,
    guest,
    { displayName: 'Mert', privacyNoticeVersion: notice },
    { 'idempotency-key': key() },
  );
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  assert.ok(guest.jar.has(GUEST_COOKIE));

  const email = mail('apple-guest');
  const { s, body } = await authorize('apple', guest, { sub: sub('apple'), email, emailVerified: 'true', claims: { is_private_email: 'false' } });
  assert.equal(new URL(s.authorizationUrl as string).searchParams.get('response_mode'), 'form_post');
  const [row] = await asOwner<{ guest_member_id: string }>('SELECT guest_member_id FROM identity.oidc_attempt WHERE id = $1', [s.attemptId]);
  assert.equal(row?.guest_member_id, joined.body.memberId);
  const before = stub.tokenRequests.length;
  const r = await callback('apple', guest, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(stub.tokenRequests.slice(before), [{ provider: 'apple', ok: true }], 'ES256 istemci sırrı ve PKCE kabul edildi');
  assert.equal(r.body.isNewUser, true);
  assert.deepEqual(r.body.user?.authMethods, ['email_otp', 'apple']);
  assert.deepEqual(r.body.claimableGuestMembership, { tripId: trip.body.id, memberId: joined.body.memberId });
  assert.equal((await userByEmail(email))?.signup_via, 'guest_upgrade');

  // Misafir çerezi başka tarayıcıda başlatılmış girişime davet yerine geçmez.
  const plain = browser();
  const other = await authorize('apple', plain, { sub: sub('apple-2'), email: mail('apple-2') });
  const noBypass = await callback('apple', plain, other.body);
  assert.equal(noBypass.status, 403);
});

test('desteklenmeyen girdi: platform başlığı olmayan mobil istemci ve davetle hesap açma 422; askıdaki hesap giremez', async () => {
  const b = browser();
  const mobile = await call<ProblemBody>('POST', '/v1/auth/oidc/google/start', b, { client: 'mobile' });
  assert.equal(mobile.status, 422);
  assert.equal(mobile.body.errors?.[0]?.pointer, '/client');
  const s = await start('google', b);
  const idToken = await call<ProblemBody>('POST', '/v1/auth/oidc/google/callback', b, { attemptId: s.attemptId, idToken: 'x.y.z' });
  assert.equal(idToken.status, 422);
  const trip = await call<ProblemBody>('POST', '/v1/auth/oidc/google/callback', b, {
    attemptId: s.attemptId,
    code: 'c',
    state: stateOf(s),
    tripInviteToken: 'A'.repeat(22),
  });
  assert.equal(trip.status, 422);
  assert.equal((await attempt(s.attemptId)).status, 'started');

  // Askıdaki hesabın bağlı kimliği giriş yapamaz.
  const u = await newUser('susp');
  await asOwner(
    "INSERT INTO identity.auth_identity (user_id, provider, issuer, subject) VALUES ($1, 'google', $2, $3)",
    [u.userId, stub.issuer('google'), sub('susp')],
  );
  await asOwner("UPDATE identity.app_user SET status = 'suspended' WHERE id = $1", [u.userId]);
  const c = browser();
  const { s: s2, body } = await authorize('google', c, { sub: sub('susp'), email: mail('susp') });
  const r = await callback('google', c, body);
  assert.equal(r.status, 400);
  assert.equal((await attempt(s2.attemptId)).status, 'failed');
  assert.ok(!c.jar.has(SESSION_COOKIE));
});

test('mobil Apple/Google (SES-M): başlatma yalnız nonce, çerez yok; ID token mobil kimliğe; girişim tek kullanımlık; davet bekleyen girişim yalnız aynı kimlikle; mevcut e-posta 409', async () => {
  const IOS = { 'x-client-version': 'ios/1.0.0' };
  const startMobile = async (provider: StubProvider): Promise<Start> => {
    const r = await call<Start & ProblemBody>('POST', `/v1/auth/oidc/${provider}/start`, null, { client: 'mobile' }, IOS);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(validate('#/components/schemas/OidcStartResult', r.body), []);
    assert.equal(r.body.authorizationUrl, null);
    assert.match(r.body.nonce, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(r.headers.getSetCookie(), []);
    return r.body;
  };
  const mobileCallback = (provider: StubProvider, body: Record<string, unknown>) =>
    call<Auth & ProblemBody>('POST', `/v1/auth/oidc/${provider}/callback`, null, body, IOS);
  const google = (label: string, nonce: string, over: Record<string, unknown> = {}) =>
    stub.idToken('google', stub.baseClaims('google', { sub: sub(label), email: mail(label), email_verified: true, nonce, azp: 'android-client.apps', ...over }));

  // Google, yeni hesap: davet beklenir; aynı girişim aynı ID token ve davet koduyla tamamlanır; yanıt token çifti.
  const s1 = await startMobile('google');
  const t1 = google('m-new', s1.nonce);
  const pending = await mobileCallback('google', { attemptId: s1.attemptId, idToken: t1 });
  assert.deepEqual([pending.status, pending.body.code], [403, 'beta-invite-required']);
  assert.equal((await attempt(s1.attemptId)).status, 'signup_pending');
  const ok = await mobileCallback('google', { attemptId: s1.attemptId, idToken: t1, betaInviteCode: await betaInvite(), deviceName: 'Deniz iPhone' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(validate('#/components/schemas/AuthResult', ok.body), []);
  assert.deepEqual(ok.headers.getSetCookie(), []);
  assert.equal(ok.body.csrfToken, null);
  assert.ok(ok.body.tokens);
  assert.equal(ok.body.isNewUser, true);
  const userId = ok.body.user?.id ?? '';
  assert.deepEqual(await identities(userId), [{ provider: 'google', subject: sub('m-new'), used: false }]);
  const [fam] = await asOwner<{ client: string; device_label: string }>('SELECT client, device_label FROM identity.refresh_token_family WHERE user_id = $1', [userId]);
  assert.deepEqual(fam, { client: 'ios', device_label: 'Deniz iPhone' });
  const [privacy] = await asOwner<{ channel: string }>("SELECT channel FROM identity.consent_record WHERE subject_id = $1 AND purpose = 'privacy_notice'", [userId]);
  assert.equal(privacy?.channel, 'mobile');
  const me = await fetch(`${base}/v1/me`, { headers: { authorization: `Bearer ${ok.body.tokens.accessToken}` } });
  assert.equal(me.status, 200);
  // Girişim tek kullanımlık: aynı token ve girişim tekrar 400.
  assert.equal((await mobileCallback('google', { attemptId: s1.attemptId, idToken: t1 })).status, 400);

  // Bekleyen girişimi başka bir kimliğin token'ı tamamlayamaz; girişim yanar.
  const s2 = await startMobile('google');
  assert.equal((await mobileCallback('google', { attemptId: s2.attemptId, idToken: google('m-wait', s2.nonce) })).status, 403);
  const intruder = await mobileCallback('google', { attemptId: s2.attemptId, idToken: google('m-intruder', s2.nonce), betaInviteCode: await betaInvite() });
  assert.equal(intruder.status, 400);
  assert.equal((await attempt(s2.attemptId)).status, 'failed');
  assert.equal(await userByEmail(mail('m-intruder')), undefined);

  // TOK-03: nonce başka girişimin; TOK-01: web istemci kimliğine verilmiş Apple token'ı mobilde geçmez.
  const s3 = await startMobile('google');
  assert.equal((await mobileCallback('google', { attemptId: s3.attemptId, idToken: google('m-nonce', s1.nonce) })).status, 400);
  assert.equal((await attempt(s3.attemptId)).status, 'failed');
  const known = await newUser('m-apple');
  await asOwner("INSERT INTO identity.auth_identity (user_id, provider, issuer, subject) VALUES ($1, 'apple', $2, $3)", [known.userId, stub.issuer('apple'), sub('m-apple')]);
  const s4 = await startMobile('apple');
  const webAud = stub.idToken('apple', stub.baseClaims('apple', { sub: sub('m-apple'), nonce: s4.nonce }));
  assert.equal((await mobileCallback('apple', { attemptId: s4.attemptId, idToken: webAud })).status, 400);
  const s5 = await startMobile('apple');
  const bundleAud = stub.idToken('apple', stub.baseClaims('apple', { sub: sub('m-apple'), nonce: s5.nonce, aud: 'app.travel.ios' }));
  const apple = await mobileCallback('apple', { attemptId: s5.attemptId, idToken: bundleAud, authorizationCode: 'c' });
  assert.equal(apple.status, 200, JSON.stringify(apple.body));
  assert.deepEqual([apple.body.isNewUser, apple.body.user?.id], [false, known.userId]);

  // E-postası mevcut hesapta olan yeni kimlik mobilde bağlanmaz: 409, girişim biter, kimlik eklenmez.
  const owner = await newUser('m-owner');
  const s6 = await startMobile('google');
  const link = await mobileCallback('google', { attemptId: s6.attemptId, idToken: google('m-owner', s6.nonce) });
  assert.deepEqual([link.status, link.body.code], [409, 'account-link-required']);
  assert.deepEqual(await attempt(s6.attemptId), { status: 'failed', id_subject: null, id_email: null, link_user_id: null });
  assert.deepEqual(await identities(owner.userId ?? ''), []);

  // Web girişimi mobil gövdeyle, mobil girişim web gövdesiyle tamamlanamaz.
  const b = browser();
  const web = await start('google', b);
  assert.equal((await mobileCallback('google', { attemptId: web.attemptId, idToken: google('m-cross', web.nonce) })).status, 400);
  assert.equal((await attempt(web.attemptId)).status, 'started');
  const s7 = await startMobile('google');
  const asWeb = await callback('google', b, { attemptId: s7.attemptId, code: 'c', state: 'A'.repeat(43) });
  assert.equal(asWeb.status, 400);
  assert.equal((await attempt(s7.attemptId)).status, 'started');
});
