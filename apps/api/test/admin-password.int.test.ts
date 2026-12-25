// api-admin şifreli giriş uçtan uca (ADM-S dilim A; 0064; 43-openapi-admin.yaml): kullanıcı adı ya da e-posta + şifre,
// zorunlu TOTP (AUT-01), hesap anahtarlı sayaçlar (AUT-02), operatör komutu (AUT-04), Argon2id ve maliyet yükseltme
// (PWD-04), politika (PWD-01, PWD-03), oturum yenileme (SES-02), Origin ve CSRF (WEB-03), kayıt (LOG-01, LOG-02),
// bilinen cihaz sayacı (AUT-02, G-105).
// Gerçek PostgreSQL + Valkey; SSO hesabı için IdP yerel taklit. Hesaplar gerçek operatör komutuyla açılır.
// Her istemci kendi çerez kavanozunu taşır. Meşru akış önce aynı kurulumda çalıştırılır, sonra tek değişken bozulur.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { ADMIN_CSRF_COOKIE, ADMIN_DEVICE_COOKIE, ADMIN_PASSWORD_COOKIE, ADMIN_SESSION_COOKIE, adminActor } from '../src/platform/admin-access.js';
import { CSRF_HEADER } from '../src/platform/csrf.js';
import { PasswordHasher } from '../src/platform/password-hash.js';
import { RateLimiter } from '../src/platform/rate-limit.js';
import { base32Decode, hotp, totpStep } from '../src/platform/totp.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { OidcStub } from './support/oidc-stub.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const ORIGIN = 'http://127.0.0.1:3100';
const CLIENT_ID = 'travel-admin-int';
const CLIENT_SECRET = 'test-only-admin-oidc-secret-0123456789abcdef';
const CLI = fileURLToPath(new URL('../src/cli/admin-local.js', import.meta.url));
const run = Date.now().toString(36);
/** Politikadan geçen deneme şifreleri (hesap adını içermez). */
const PASSWORD = 'sabah yedide göl kenarında';
const OTHER_PASSWORD = 'akşam dokuzda çam ormanında';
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
  authMethod: string;
  reauthValidUntil?: string | null;
}
interface LoginResult {
  next: 'totp' | 'enroll';
  expiresAt: string;
  enrollment?: { secret: string; otpauthUri: string };
}
interface Problem {
  code: string;
  status: number;
  title: string;
  detail?: string;
}
interface Account {
  username: string;
  email: string;
  /** İlk girişte öğrenilen sır; doğrulayıcı uygulamanın yerine test hesaplar. */
  secret?: Buffer;
  lastStep: number;
}

const browser = (): Client => ({ jar: new Map() });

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

/** Operatör komutu: şifre argümanla değil standart girdiyle verilir. */
function cli(args: string[], input = ''): { status: number | null; stdout: string; stderr: string } {
  const out = spawnSync(process.execPath, [CLI, ...args], {
    input,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL_MIGRATOR: testUrls().migrator, ADMIN_PUBLIC_ORIGIN: ORIGIN },
  });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

function createAccount(label: string, password = PASSWORD): Account {
  const account: Account = { username: `${label}-${run}`, email: `pw.${label}.${run}@example.test`, lastStep: 0 };
  const out = cli(['create', '--username', account.username, '--email', account.email, '--name', `Deneme ${label}`], `${password}\n${password}\n`);
  assert.equal(out.status, 0, out.stderr);
  return account;
}

/**
 * Doğrulayıcı uygulamanın yerine: henüz kullanılmamış, geçerli pencerenin içindeki en eski adımın kodu. Pencerede
 * kullanılmamış adım kalmadıysa sıradaki adım geçerli olana kadar bekler (kod yeniden kullanılamaz).
 */
async function nextCode(account: Account): Promise<string> {
  assert.ok(account.secret, 'hesap doğrulayıcıya kaydedilmemiş');
  // İstek sunucuya varana kadar adım değişebilir: iki saniye sonra da pencerede kalacak en eski adım.
  const oldest = totpStep(Date.now() + 2000) - 1;
  const step = Math.max(oldest, account.lastStep + 1);
  const validFrom = (step - 1) * 30_000;
  if (Date.now() < validFrom) await sleep(validFrom - Date.now() + 50);
  account.lastStep = step;
  return hotp(account.secret, step);
}

/** Geçerli pencerenin hiçbir adımıyla eşleşmeyen 6 haneli kod. */
function wrongCode(account: Account): string {
  assert.ok(account.secret);
  const now = totpStep(Date.now());
  const valid = new Set([-2, -1, 0, 1, 2].map((d) => hotp(account.secret as Buffer, now + d)));
  for (let n = 0; ; n += 1) {
    const candidate = String(n).padStart(6, '0');
    if (!valid.has(candidate)) return candidate;
  }
}

const login = (client: Client, identifier: string, password = PASSWORD): Promise<Res<LoginResult & Problem>> =>
  call<LoginResult & Problem>('POST', '/admin/v1/auth/password/login', client, { identifier, password });
const verify = (client: Client, code: string): Promise<Res<Me & Problem>> =>
  call<Me & Problem>('POST', '/admin/v1/auth/password/verify', client, { code });

/** Meşru akış: şifre, (ilk girişte kayıt), kod. */
async function signIn(account: Account, client: Client = browser(), password = PASSWORD): Promise<{ client: Client; me: Me }> {
  const first = await login(client, account.username, password);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  if (first.body.next === 'enroll') {
    assert.ok(first.body.enrollment);
    account.secret = base32Decode(first.body.enrollment.secret);
    account.lastStep = 0;
  }
  const done = await verify(client, await nextCode(account));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return { client, me: done.body };
}

/** SSO ile açılmış hesap (IdP taklidi): şifreli yolun bu hesaba kapalı olduğunu sınamak için. */
async function ssoLogin(label: string): Promise<{ client: Client; me: Me; email: string }> {
  const client = browser();
  const email = `pw.${label}.${run}@example.test`;
  const start = await call<{ attemptId: string; authorizationUrl: string }>('POST', '/admin/v1/auth/oidc/start', client);
  assert.equal(start.status, 201, JSON.stringify(start.body));
  const code = stub.issue('admin', {
    authorizationUrl: start.body.authorizationUrl,
    sub: `pw-${label}-${run}`,
    email,
    claims: { name: label, amr: ['pwd', 'otp', 'mfa'] },
  });
  const state = new URL(start.body.authorizationUrl).searchParams.get('state') ?? '';
  const res = await call<Me>('POST', '/admin/v1/auth/oidc/callback', client, { attemptId: start.body.attemptId, code, state });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { client, me: res.body, email };
}

async function csrf(client: Client): Promise<void> {
  const r = await call<{ csrfToken: string }>('GET', '/admin/v1/auth/csrf', client);
  assert.equal(r.status, 200);
  client.csrf = r.body.csrfToken;
}

/** Olayların başlangıç anı veritabanı saatinden alınır (test süreciyle veritabanı saati birkaç milisaniye ayrışabilir). */
const dbNow = async (): Promise<Date> => ((await asOwner<{ now: Date }>(`SELECT clock_timestamp() AS now`))[0] as { now: Date }).now;

async function events(since: Date): Promise<Array<{ reason_code: string; severity: string; actor_id: string | null; hmac_bytes: number | null; row: string }>> {
  // Olaylar isteği bekletmeden yazılır; okumadan önce kısa bir pay.
  await sleep(150);
  return asOwner(
    `SELECT reason_code, severity, actor_id::text, octet_length(subject_hmac) AS hmac_bytes, row_to_json(e)::text AS row
       FROM platform.security_event e WHERE event_type = 'auth.admin_password.failed' AND occurred_at >= $1 ORDER BY occurred_at`,
    [since],
  );
}

const adminIdOf = async (account: Account): Promise<string> =>
  ((await asOwner<{ id: string }>(`SELECT admin_user_id AS id FROM identity.admin_local_credential WHERE username = $1`, [account.username]))[0] as { id: string }).id;
const failure = (r: Res<Problem>): Pick<Problem, 'status' | 'code' | 'title' | 'detail'> => ({
  status: r.status,
  code: r.body.code,
  title: r.body.title,
  detail: r.body.detail,
});

before(async () => {
  await migrateTestDb();
  await stub.start();
  useTestEnv();
  const staticDir = mkdtempSync(join(tmpdir(), 'adm-pw-static-'));
  writeFileSync(join(staticDir, 'index.html'), '<!DOCTYPE html><html><head></head><body>panel</body></html>');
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
    // Yalnız IP sınıfı yükseltilir (testler tek adresten çok giriş yapar). Hesap anahtarlı şifre sınıfları varsayılan
    // değerleriyle kalır ve aşağıda sınanır; her test kendi hesabını kullanır.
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
  await stub.stop();
});

test('ilk giriş doğrulayıcıyı kaydeder, sonraki giriş kod ister; şifre adımı oturum açmaz (AUT-01, SES-02, LOG-01)', async () => {
  const account = createAccount('ilk');
  const adminId = await adminIdOf(account);
  const client = browser();

  // 1. Şifre adımı: bilet çerezi ve kayıt bilgisi; oturum çerezi yok.
  const first = await login(client, account.username);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(validate('#/components/schemas/AdminPasswordLoginResult', first.body), []);
  assert.equal(first.body.next, 'enroll');
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  const ticket = first.cookies.find((c) => c.startsWith(`${ADMIN_PASSWORD_COOKIE}=`)) ?? '';
  for (const attr of [/; HttpOnly/i, /; Secure/i, /; Path=\//i, /; SameSite=Strict/i, /; Max-Age=600/i]) assert.match(ticket, attr);
  assert.doesNotMatch(ticket, /Domain=/i);
  assert.ok(!first.cookies.some((c) => c.startsWith(`${ADMIN_SESSION_COOKIE}=`) || c.startsWith(`${ADMIN_CSRF_COOKIE}=`)), 'şifre adımı oturum açmaz');
  const enrollment = first.body.enrollment;
  assert.ok(enrollment);
  const uri = new URL(enrollment.otpauthUri);
  assert.equal(uri.searchParams.get('secret'), enrollment.secret);
  assert.equal(uri.searchParams.get('issuer'), '127.0.0.1', 'düzenleyen panelin alan adı');
  assert.equal(decodeURIComponent(uri.pathname), `/127.0.0.1:${account.username}`);
  account.secret = base32Decode(enrollment.secret);
  assert.equal(account.secret.length, 20);

  // 2. AUT-01: yalnız biletle hiçbir oturumlu uca erişilmez.
  for (const path of ['/admin/v1/me', '/admin/v1/auth/csrf', '/admin/v1/overview', '/admin/v1/audit-logs']) {
    assert.equal((await call('GET', path, client)).status, 401, path);
  }
  assert.equal((await call('POST', '/admin/v1/auth/logout', client)).status, 401);
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_session WHERE admin_user_id = $1`, [adminId])).length, 0);

  // 3. Kod: oturum açılır, bilet çerezi silinir.
  const done = await verify(client, await nextCode(account));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(validate('#/components/schemas/AdminMe', done.body), []);
  assert.equal(done.body.id, adminId);
  assert.deepEqual(done.body.amr, ['pwd', 'otp']);
  assert.equal(done.body.authMethod, 'password');
  assert.deepEqual(done.body.roles, []);
  assert.equal(done.headers.get('cache-control'), 'private, no-store');
  const session = done.cookies.find((c) => c.startsWith(`${ADMIN_SESSION_COOKIE}=`)) ?? '';
  for (const attr of [/; HttpOnly/i, /; Secure/i, /; Path=\//i, /; SameSite=Strict/i]) assert.match(session, attr);
  assert.ok(!client.jar.has(ADMIN_PASSWORD_COOKIE), 'bilet çerezi silinir');
  const me = await call<Me>('GET', '/admin/v1/me', client);
  assert.equal(me.status, 200);
  assert.equal(me.body.authMethod, 'password');

  // 4. Veritabanı: sır şifreli, bilet tamamlandı ve bekleyen sır silindi, şifre özeti Argon2id.
  const [stored] = await asOwner<{ plain: boolean; bytes: number; hash: string; ticket_status: string; pending: boolean }>(
    `SELECT position($2::bytea in t.secret_enc) > 0 AS plain, octet_length(t.secret_enc) AS bytes, c.password_hash AS hash,
            (SELECT status FROM identity.admin_password_attempt a WHERE a.admin_user_id = t.admin_user_id) AS ticket_status,
            (SELECT pending_secret_enc IS NOT NULL FROM identity.admin_password_attempt a WHERE a.admin_user_id = t.admin_user_id) AS pending
       FROM identity.admin_totp t JOIN identity.admin_local_credential c USING (admin_user_id) WHERE t.admin_user_id = $1`,
    [adminId, account.secret],
  );
  assert.deepEqual({ plain: stored?.plain, bytes: stored?.bytes, ticket: stored?.ticket_status, pending: stored?.pending }, { plain: false, bytes: 49, ticket: 'completed', pending: false });
  assert.match(stored?.hash ?? '', /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.ok(!(stored?.hash ?? '').includes(PASSWORD));

  // 5. Denetim kaydı: hesap (komut), doğrulayıcı kaydı, giriş. Şifre, kod ve sır kayıtta yok.
  const audit = await asOwner<{ action: string; actor_kind: string; after: Record<string, unknown>; row: string }>(
    `SELECT action, actor_kind, after, row_to_json(l)::text AS row FROM platform.audit_log l
      WHERE object_id = $1 OR actor_id = $1 ORDER BY occurred_at, action`,
    [adminId],
  );
  assert.deepEqual(audit.map((a) => `${a.actor_kind}:${a.action}`).sort(), [
    'admin:backoffice.admin_session.login',
    'admin:backoffice.admin_totp.enroll',
    'system:backoffice.admin_user.create',
  ]);
  const loginAudit = audit.find((a) => a.action === 'backoffice.admin_session.login');
  assert.deepEqual(loginAudit?.after, { amr: ['pwd', 'otp'], acr: null, method: 'password', enrolled: true });
  for (const a of audit) for (const secret of [PASSWORD, enrollment.secret]) assert.ok(!a.row.includes(secret), a.action);

  // 6. Sonraki giriş (başka tarayıcı, e-postayla, büyük harfle): kayıt bilgisi dönmez, kod istenir.
  const again = browser();
  const second = await login(again, account.email.toUpperCase());
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.deepEqual(validate('#/components/schemas/AdminPasswordLoginResult', second.body), []);
  assert.equal(second.body.next, 'totp');
  assert.equal(second.body.enrollment, undefined);
  const secondDone = await verify(again, await nextCode(account));
  assert.equal(secondDone.status, 200, JSON.stringify(secondDone.body));
  // İlk tarayıcının oturumu ayrı oturumdur; o da açık kalır (aynı tarayıcıda yeni giriş eskisini kapatır: aşağıda).
  assert.equal((await call('GET', '/admin/v1/me', client)).status, 200);

  // 7. SES-02: aynı tarayıcıda yeniden giriş yeni oturum kimliği verir, eskisi iptal olur.
  const oldToken = again.jar.get(ADMIN_SESSION_COOKIE);
  await signIn(account, again);
  assert.notEqual(again.jar.get(ADMIN_SESSION_COOKIE), oldToken);
  const stale = browser();
  stale.jar.set(ADMIN_SESSION_COOKIE, oldToken ?? '');
  assert.equal((await call('GET', '/admin/v1/me', stale)).status, 401);
});

test('hesap yok, şifre yanlış, hesap devre dışı, SSO hesabı: aynı 401, bilet yok; neden yalnız güvenlik olayında (AUT-02, LOG-02)', async () => {
  const account = createAccount('ayni');
  const disabled = createAccount('kapali');
  await signIn(disabled);
  await asOwner(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'test' WHERE id = $1`, [await adminIdOf(disabled)]);
  // SSO ile açılmış hesap: aynı e-postayla şifreli giriş yolu yok.
  const ssoMail = (await ssoLogin('sso')).email;

  const since = await dbNow();
  const wrong = await login(browser(), account.username, 'yanlış bir şifre cümlesi');
  const unknown = await login(browser(), `yok-${run}`);
  const unknownMail = await login(browser(), `yok.${run}@example.test`);
  const off = await login(browser(), disabled.username);
  const sso = await login(browser(), ssoMail);
  const tooLong = await login(browser(), account.username, 'ş'.repeat(200));
  for (const r of [wrong, unknown, unknownMail, off, sso, tooLong]) {
    assert.deepEqual(failure(r), { status: 401, code: 'unauthenticated', title: 'Giriş yapılamadı', detail: 'Bilgileri kontrol edip yeniden deneyin.' });
    assert.deepEqual(validate('#/components/schemas/Problem', r.body), []);
    assert.equal(r.cookies.length, 0, 'bilet ya da oturum çerezi yazılmaz');
  }

  const logged = await events(since);
  assert.deepEqual(logged.map((e) => e.reason_code), ['wrong_password', 'unknown_account', 'unknown_account', 'disabled', 'unknown_account', 'wrong_password']);
  assert.deepEqual(logged.map((e) => e.severity), ['low', 'low', 'low', 'medium', 'low', 'low']);
  assert.equal(logged[0]?.actor_id, await adminIdOf(account));
  assert.equal(logged[1]?.actor_id, null);
  // Kimlik düz yazılmaz (yalnız HMAC); şifre hiçbir alanda yok.
  for (const e of logged) {
    assert.equal(e.hmac_bytes, 32);
    for (const leak of [account.username, disabled.username, `yok-${run}`, ssoMail, 'yanlış bir şifre', PASSWORD]) assert.ok(!e.row.includes(leak), `${e.reason_code}: ${leak}`);
  }
  // Devre dışı hesabın açık oturumu ve bileti de çalışmaz (0060 tetikleyicisi; bilet doğrulamada hesap durumu).
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_session WHERE admin_user_id = $1 AND revoked_at IS NULL`, [await adminIdOf(disabled)])).length, 0);
});

test('kod bir kez kabul edilir; yanlış kodda bilet açık kalır, 5. yanlışta biter (AUT-01, AUT-02)', async () => {
  const account = createAccount('kod');
  const adminId = await adminIdOf(account);
  await signIn(account);
  const used = hotp(account.secret as Buffer, account.lastStep);

  // 1. Az önce kabul edilen kod yeni bilette yeniden kullanılamaz; sıradaki kod kabul edilir.
  const since = await dbNow();
  const client = browser();
  assert.equal((await login(client, account.username)).status, 200);
  const replay = await verify(client, used);
  assert.deepEqual(failure(replay), { status: 401, code: 'mfa-required', title: 'Kod doğrulanamadı', detail: 'Doğrulama kodunu kontrol edip yeniden girin.' });
  assert.deepEqual(validate('#/components/schemas/Problem', replay.body), []);
  assert.ok(client.jar.has(ADMIN_PASSWORD_COOKIE), 'bilet açık kalır');
  assert.equal(replay.cookies.length, 0);
  assert.equal((await verify(client, await nextCode(account))).status, 200);
  assert.deepEqual((await events(since)).map((e) => e.reason_code), ['wrong_code']);

  // 2. Beş yanlış kod: dördü `mfa-required`, beşincisi bileti bitirir; doğru kod artık kabul edilmez.
  const second = browser();
  assert.equal((await login(second, account.username)).status, 200);
  const cookie = second.jar.get(ADMIN_PASSWORD_COOKIE) ?? '';
  for (let i = 1; i <= 4; i += 1) assert.equal((await verify(second, wrongCode(account))).body.code, 'mfa-required', `yanlış ${i}`);
  const fifth = await verify(second, wrongCode(account));
  assert.deepEqual(failure(fifth), { status: 401, code: 'unauthenticated', title: 'Giriş yapılamadı', detail: 'Bilgileri kontrol edip yeniden deneyin.' });
  assert.ok(!second.jar.has(ADMIN_PASSWORD_COOKIE), 'bilet çerezi silinir');
  second.jar.set(ADMIN_PASSWORD_COOKIE, cookie);
  assert.equal((await verify(second, hotp(account.secret as Buffer, totpStep(Date.now()) + 1))).body.code, 'unauthenticated');
  const [row] = await asOwner<{ status: string; failed_count: number }>(
    `SELECT status, failed_count FROM identity.admin_password_attempt WHERE id = $1`,
    [cookie.split('.')[0]],
  );
  assert.deepEqual(row, { status: 'failed', failed_count: 5 });
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_session WHERE admin_user_id = $1 AND revoked_at IS NULL`, [adminId])).length, 2, 'yalnız iki meşru giriş');
});

test('bilet: çerezsiz, başka tarayıcıya ait, süresi geçmiş ya da kullanılmış bilet oturum açmaz', async () => {
  const account = createAccount('bilet');
  const adminId = await adminIdOf(account);
  await signIn(account);
  const since = await dbNow();

  // 1. Çerez yok ya da biçimi bozuk.
  assert.equal((await verify(browser(), '123456')).body.code, 'unauthenticated');
  const malformed = browser();
  malformed.jar.set(ADMIN_PASSWORD_COOKIE, 'bozuk');
  assert.equal((await verify(malformed, '123456')).body.code, 'unauthenticated');

  // 2. Bağlama: bilet kimliği doğru, tarayıcı değeri başka. Bilet yanmaz; gerçek sahibi girişi tamamlar.
  const owner = browser();
  assert.equal((await login(owner, account.username)).status, 200);
  const ownerCookie = owner.jar.get(ADMIN_PASSWORD_COOKIE) ?? '';
  const [ticketId] = ownerCookie.split('.');
  const thief = browser();
  thief.jar.set(ADMIN_PASSWORD_COOKIE, `${ticketId}.${randomBytes(32).toString('base64url')}`);
  assert.equal((await verify(thief, hotp(account.secret as Buffer, totpStep(Date.now()) + 1))).body.code, 'unauthenticated');
  assert.equal((await verify(owner, await nextCode(account))).status, 200);

  // 3. Kullanılmış bilet ikinci kez oturum açmaz.
  const spent = browser();
  spent.jar.set(ADMIN_PASSWORD_COOKIE, ownerCookie);
  assert.equal((await verify(spent, hotp(account.secret as Buffer, totpStep(Date.now()) + 1))).body.code, 'unauthenticated');

  // 4. Süresi geçmiş bilet (10 dakika): doğru kodla da açılmaz.
  const binding = randomBytes(32).toString('base64url');
  const expiredId = randomUUID();
  await asOwner(
    `INSERT INTO identity.admin_password_attempt (id, admin_user_id, binding_hash, stage, created_at, expires_at)
     VALUES ($1, $2, $3, 'totp', now() - interval '11 minutes', now() - interval '1 minute')`,
    [expiredId, adminId, createHash('sha256').update(binding).digest()],
  );
  const late = browser();
  late.jar.set(ADMIN_PASSWORD_COOKIE, `${expiredId}.${binding}`);
  const expired = await verify(late, hotp(account.secret as Buffer, totpStep(Date.now()) + 1));
  assert.deepEqual(failure(expired), { status: 401, code: 'unauthenticated', title: 'Giriş yapılamadı', detail: 'Bilgileri kontrol edip yeniden deneyin.' });
  assert.ok(expired.cookies.some((c) => c.startsWith(`${ADMIN_PASSWORD_COOKIE}=;`) || /Max-Age=0/.test(c)), 'bilet çerezi silinir');

  assert.deepEqual((await events(since)).map((e) => e.reason_code), ['ticket_missing', 'ticket_missing', 'ticket_unknown', 'ticket_finished', 'ticket_expired']);
});

test('yeniden doğrulama: yerel hesapta şifre + kod; yanlışta oturum açık kalır; SSO hesabı kullanamaz; CSRF ve Origin (ADM-07 AC2, WEB-03)', async () => {
  const account = createAccount('tekrar');
  const { client, me } = await signIn(account);
  await csrf(client);
  // Rolsüz hesap yeniden doğrulama yapamaz (SSO'daki `auth/reauth` ile aynı kapı); oturumu açık kalır.
  const roleless = await call<Problem>('POST', '/admin/v1/auth/password/reauth', client, { password: PASSWORD, code: '123456' });
  assert.equal(roleless.status, 403, JSON.stringify(roleless.body));
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, 'support', 'bootstrap')`, [me.id]);
  assert.equal((await call<Me>('GET', '/admin/v1/me', client)).body.reauthValidUntil, null);
  const since = await dbNow();

  // 1. Yanlış şifre ve yanlış kod aynı yanıtı verir; oturum kapanmaz, pencere açılmaz.
  const badPassword = await call<Problem>('POST', '/admin/v1/auth/password/reauth', client, { password: 'yanlış bir şifre cümlesi', code: hotp(account.secret as Buffer, totpStep(Date.now()) + 1) });
  const badCode = await call<Problem>('POST', '/admin/v1/auth/password/reauth', client, { password: PASSWORD, code: wrongCode(account) });
  const replay = await call<Problem>('POST', '/admin/v1/auth/password/reauth', client, { password: PASSWORD, code: hotp(account.secret as Buffer, account.lastStep) });
  for (const r of [badPassword, badCode, replay]) {
    assert.deepEqual(failure(r), {
      status: 401,
      code: 'reauth-required',
      title: 'Yeniden doğrulama başarısız',
      detail: 'Şifreyi ve doğrulama kodunu kontrol edip yeniden deneyin.',
    });
  }
  const still = await call<Me>('GET', '/admin/v1/me', client);
  assert.equal(still.status, 200);
  assert.equal(still.body.reauthValidUntil, null);

  // 2. Doğru şifre + yeni kod: pencere 5 dakika.
  const ok = await call<Me & Problem>('POST', '/admin/v1/auth/password/reauth', client, { password: PASSWORD, code: await nextCode(account) });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(validate('#/components/schemas/AdminMe', ok.body), []);
  const until = Date.parse(ok.body.reauthValidUntil ?? '');
  assert.ok(until > Date.now() + 4 * 60_000 && until <= Date.now() + 5 * 60_000 + 5_000, String(ok.body.reauthValidUntil));
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  const audit = await asOwner<{ after: Record<string, unknown> }>(
    `SELECT after FROM platform.audit_log WHERE actor_id = $1 AND action = 'backoffice.admin_session.reauth'`,
    [me.id],
  );
  assert.deepEqual(audit.map((a) => a.after), [{ amr: ['pwd', 'otp'], acr: null, method: 'password' }]);

  // 3. CSRF token'ı ve Origin zorunlu; oturumsuz çağrı 401.
  const body = { password: PASSWORD, code: '123456' };
  assert.equal((await call<Problem>('POST', '/admin/v1/auth/password/reauth', client, body, { [CSRF_HEADER]: null })).body.code, 'csrf-failed');
  assert.equal((await call<Problem>('POST', '/admin/v1/auth/password/reauth', client, body, { origin: 'https://evil.example' })).body.code, 'csrf-failed');
  assert.equal((await call<Problem>('POST', '/admin/v1/auth/password/reauth', browser(), body)).status, 401);

  // 4. SSO hesabı şifreli yeniden doğrulamayı kullanamaz; oturumu açık kalır.
  const { client: ssoClient, me: ssoMe } = await ssoLogin('re');
  assert.equal(ssoMe.authMethod, 'sso');
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, 'support', 'bootstrap')`, [ssoMe.id]);
  await csrf(ssoClient);
  const refused = await call<Problem>('POST', '/admin/v1/auth/password/reauth', ssoClient, { password: PASSWORD, code: '123456' });
  assert.equal(refused.body.code, 'reauth-required');
  assert.equal((await call<Me>('GET', '/admin/v1/me', ssoClient)).body.reauthValidUntil, null);

  assert.deepEqual((await events(since)).map((e) => e.reason_code), ['wrong_password', 'wrong_code', 'wrong_code', 'not_local']);
});

test('giriş uçları: Origin zorunlu, siteler arası istek ret; gövde şeması (WEB-03, INP-01)', async () => {
  const account = createAccount('kapi');
  const body = { identifier: account.username, password: PASSWORD };
  assert.equal((await call<Problem>('POST', '/admin/v1/auth/password/login', browser(), body, { origin: null })).body.code, 'csrf-failed');
  assert.equal((await call<Problem>('POST', '/admin/v1/auth/password/login', browser(), body, { origin: 'https://evil.example' })).body.code, 'csrf-failed');
  assert.equal((await call<Problem>('POST', '/admin/v1/auth/password/login', browser(), body, { 'sec-fetch-site': 'cross-site' })).body.code, 'csrf-failed');
  assert.equal((await call<Problem>('POST', '/admin/v1/auth/password/verify', browser(), { code: '123456' }, { origin: 'https://evil.example' })).body.code, 'csrf-failed');
  // Authorization başlığı bu süreçte kimlik değildir (SES-01).
  assert.equal((await call<Problem>('POST', '/admin/v1/auth/password/login', browser(), body, { authorization: 'Bearer x' })).body.code, 'ambiguous-credentials');

  for (const bad of [{}, { identifier: account.username }, { ...body, remember: true }, { identifier: 'ab', password: PASSWORD }, { identifier: account.username, password: '' }]) {
    assert.equal((await call<Problem>('POST', '/admin/v1/auth/password/login', browser(), bad)).status, 422, JSON.stringify(bad));
  }
  for (const bad of [{}, { code: '12345' }, { code: '1234567' }, { code: 'abcdef' }, { code: 123456 }, { code: '123456', trust: true }]) {
    assert.equal((await call<Problem>('POST', '/admin/v1/auth/password/verify', browser(), bad)).status, 422, JSON.stringify(bad));
  }
  assert.equal((await call('GET', '/admin/v1/auth/password/login', browser())).status, 404);
});

test('hesap sayaçları: kimlik + IP çifti 15 dakikada 10; hesap var olsun olmasın aynı; doğru şifre de sayaca takılır (AUT-02)', async () => {
  await roomInWindow();
  const account = createAccount('sayac');
  const ghost = `hayalet-${run}`;
  for (const identifier of [account.username, ghost]) {
    for (let i = 1; i <= 10; i += 1) {
      const r = await login(browser(), identifier, 'yanlış bir şifre cümlesi');
      assert.equal(r.status, 401, `${identifier} ${i}`);
    }
    const limited = await login(browser(), identifier, PASSWORD);
    assert.equal(limited.status, 429, identifier);
    assert.equal(limited.body.code, 'rate-limited');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal(limited.cookies.length, 0);
  }
  // Sayaç kimliğe özeldir: başka hesap etkilenmez; aynı hesabın e-postası ayrı kimliktir (kalıcı kilit yok).
  const other = createAccount('sayac2');
  assert.equal((await login(browser(), other.username)).status, 200);
});

test('kod sayacı hesap başınadır: birden çok biletle bölünemez; 10 dakikada 8 (AUT-02)', async () => {
  await roomInWindow();
  const account = createAccount('kodsayac');
  await signIn(account); // 1. deneme (kayıt)
  const first = browser();
  assert.equal((await login(first, account.username)).status, 200);
  for (let i = 0; i < 4; i += 1) assert.equal((await verify(first, wrongCode(account))).body.code, 'mfa-required'); // 2–5
  const second = browser();
  assert.equal((await login(second, account.username)).status, 200);
  for (let i = 0; i < 3; i += 1) assert.equal((await verify(second, wrongCode(account))).body.code, 'mfa-required'); // 6–8
  // 9. deneme doğru kodla da reddedilir; bilet yanmaz.
  const limited = await verify(second, hotp(account.secret as Buffer, totpStep(Date.now()) + 1));
  assert.equal(limited.status, 429);
  assert.equal(limited.body.code, 'rate-limited');
  assert.ok(second.jar.has(ADMIN_PASSWORD_COOKIE));
  const [row] = await asOwner<{ status: string; failed_count: number }>(
    `SELECT status, failed_count FROM identity.admin_password_attempt WHERE id = $1`,
    [(second.jar.get(ADMIN_PASSWORD_COOKIE) ?? '').split('.')[0]],
  );
  assert.deepEqual(row, { status: 'pending', failed_count: 3 });
});

test('kod sayacı dolu hesapta: bilinen cihaz girer, açık oturum yeniden doğrulanır; ikisinin de kendi sınırı var (AUT-02, RES-01, G-110)', async () => {
  await roomInWindow(45); // dördüncü kod yeni adımı 30 saniyeye kadar bekler
  const account = createAccount('kodkilit');
  const { client: own, me } = await signIn(account);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, 'support', 'bootstrap')`, [me.id]);
  await csrf(own);
  const device = own.jar.get(ADMIN_DEVICE_COOKIE) ?? '';
  // Şifreyi bilen ama doğrulayıcısı olmayan biri hesabın kod sayacını doldurur (10 dakikada 8; ilk giriş 1 tüketti).
  for (let i = 0; i < 2; i += 1) {
    const stranger = browser();
    assert.equal((await login(stranger, account.username)).status, 200);
    for (let k = 0; k < 4; k += 1) await verify(stranger, wrongCode(account));
  }
  const locked = browser();
  assert.equal((await login(locked, account.username)).status, 200);
  assert.equal((await verify(locked, await nextCode(account))).status, 429, 'bilinmeyen tarayıcı hesabın sayacına takılır');

  // Hesabın sahibi içeride kalır: açık oturumunda yeniden doğrular, kapattıysa bilinen tarayıcısından girer.
  const again = await call<Problem>('POST', '/admin/v1/auth/password/reauth', own, { password: PASSWORD, code: await nextCode(account) });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  const known = browser();
  known.jar.set(ADMIN_DEVICE_COOKIE, device);
  assert.equal((await login(known, account.username)).status, 200);
  assert.equal((await verify(known, await nextCode(account))).status, 200);

  // Çalınan cihaz çerezi ya da oturum sınırsız kod denemesi vermez: ikisi de 10 dakikada 8.
  let refused = 0;
  for (let i = 0; i < 9 && refused === 0; i += 1) {
    const thief = browser();
    thief.jar.set(ADMIN_DEVICE_COOKIE, device);
    assert.equal((await login(thief, account.username)).status, 200);
    if ((await verify(thief, wrongCode(account))).status === 429) refused = i + 1;
  }
  assert.equal(refused, 8, 'cihazın sayacı: 1 doğru + 7 yanlış denemeden sonra durur');
  const statuses: number[] = [];
  for (let i = 0; i < 8; i += 1) statuses.push((await call<Problem>('POST', '/admin/v1/auth/password/reauth', own, { password: PASSWORD, code: wrongCode(account) })).status);
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 401, 401, 429]);
});

/** Başka kaynaklardan gelen denemeleri taklit eder: kimliğin genel bütçesi dolana kadar sayaç doğrudan tüketilir. */
async function exhaustAccountBudget(identifier: string): Promise<number> {
  const limiter = app.get(RateLimiter);
  for (let consumed = 0; consumed < 500; consumed += 1) {
    try {
      await limiter.enforce('admin-password-account', identifier, adminActor(null));
    } catch {
      return consumed;
    }
  }
  throw new Error('kimlik bütçesi dolmadı');
}

test('bilinen cihaz: hesabın bütçesini başkası doldursa da daha önce giriş yapmış tarayıcı girer, yeni tarayıcı 429; çerez başka hesapta, bozukken ve şifre değişince geçmez; cihazın kendi sayacı var (AUT-02, G-105)', async () => {
  await roomInWindow(45); // dördüncü kod yeni adımı 30 saniyeye kadar bekler
  const account = createAccount('cihaz');
  const { client: own } = await signIn(account);
  const device = own.jar.get(ADMIN_DEVICE_COOKIE) ?? '';
  assert.match(device, /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/, 'giriş tamamlanınca bilinen cihaz çerezi yazılır');
  const withDevice = (value: string): Client => {
    const client = browser();
    client.jar.set(ADMIN_DEVICE_COOKIE, value);
    return client;
  };

  // 1. Başkaları kimliğin genel bütçesini doldurur (saatte 50; ilk giriş 1 tüketti).
  assert.ok((await exhaustAccountBudget(account.username)) >= 40);

  // 2. Yeni tarayıcı doğru şifreyle de giremez; bilet yazılmaz.
  const stranger = await login(browser(), account.username);
  assert.equal(stranger.status, 429, JSON.stringify(stranger.body));
  assert.equal(stranger.body.code, 'rate-limited');
  assert.equal(stranger.cookies.length, 0);

  // 3. Bilinen tarayıcı (oturumu kapalı, yalnız cihaz çerezi var) girer. Çerez hiçbir adımı atlatmaz: kod yine istenir.
  const known = withDevice(device);
  const first = await login(known, account.username);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.next, 'totp');
  assert.ok(!known.jar.has(ADMIN_SESSION_COOKIE), 'cihaz çerezi oturum açmaz');
  const done = await verify(known, await nextCode(account));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const renewed = done.cookies.find((c) => c.startsWith(`${ADMIN_DEVICE_COOKIE}=`)) ?? '';
  assert.ok(renewed.startsWith(`${ADMIN_DEVICE_COOKIE}=${device};`), 'aynı cihaz kimliği kalır, süresi uzar');
  for (const attribute of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict', `Max-Age=${90 * 86_400}`]) {
    assert.ok(renewed.split('; ').includes(attribute), `${attribute}: ${renewed.replace(device, '…')}`);
  }

  // 4. Çerez yalnız kendi hesabında geçer: başka hesabın (bütçesi dolu) kimliğiyle aynı çerez genel sayaca düşer.
  const other = createAccount('cihaz2');
  await exhaustAccountBudget(other.username);
  assert.equal((await login(withDevice(device), other.username)).status, 429);

  // 5. İmzası bozuk ya da uydurma çerez bilinmeyen tarayıcıdır.
  const [deviceId, mac] = device.split('.') as [string, string];
  // İlk karakter değişir: son karakterin alt bitleri base64url dolgusudur, A↔B değişimi aynı baytları verir ve
  // her 16 koşudan birinde "sahte" imza gerçeğiyle aynı çıkıyordu (CI 50786528325).
  const flipped = `${mac.startsWith('A') ? 'B' : 'A'}${mac.slice(1)}`;
  assert.notDeepEqual(Buffer.from(flipped, 'base64url'), Buffer.from(mac, 'base64url'));
  for (const forged of [`${deviceId}.${flipped}`, `${'A'.repeat(22)}.${mac}`, 'bozuk']) {
    assert.equal((await login(withDevice(forged), account.username)).status, 429, forged === 'bozuk' ? forged : 'sahte imza');
  }

  // 6. Cihazın kendi sayacı: 15 dakikada 10 (3. adım 1 tüketti). Çalınan çerez sınırsız deneme vermez.
  for (let i = 2; i <= 10; i += 1) {
    const r = await login(withDevice(device), account.username, 'yanlış bir şifre cümlesi');
    assert.equal(r.status, 401, `cihaz denemesi ${i}`);
  }
  const limited = await login(withDevice(device), account.username);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.code, 'rate-limited');

  // 7. Şifre değişince eski çerez geçmez (imza şifrenin değişim anına bağlı): yeni şifreyle de genel sayaca düşer.
  const fresh = createAccount('cihaz3');
  const { client: freshClient } = await signIn(fresh);
  const freshDevice = freshClient.jar.get(ADMIN_DEVICE_COOKIE) ?? '';
  await exhaustAccountBudget(fresh.username);
  assert.equal((await login(withDevice(freshDevice), fresh.username)).status, 200, 'değişimden önce bilinen cihaz girer');
  const changed = cli(['set-password', '--username', fresh.username], `${OTHER_PASSWORD}\n${OTHER_PASSWORD}\n`);
  assert.equal(changed.status, 0, changed.stderr);
  assert.equal((await login(withDevice(freshDevice), fresh.username, OTHER_PASSWORD)).status, 429);
});

test('maliyet sürümü eski özet başarılı girişte yenilenir; yanlış şifrede yenilenmez (PWD-04)', async () => {
  const account = createAccount('maliyet');
  const adminId = await adminIdOf(account);
  const light = await new PasswordHasher({ cost: { memory: 8192, passes: 1, parallelism: 1 } }).hash(PASSWORD);
  await asOwner(`UPDATE identity.admin_local_credential SET password_hash = $2 WHERE admin_user_id = $1`, [adminId, light]);
  const hashOf = async (): Promise<string> =>
    ((await asOwner<{ h: string }>(`SELECT password_hash AS h FROM identity.admin_local_credential WHERE admin_user_id = $1`, [adminId]))[0] as { h: string }).h;

  assert.equal((await login(browser(), account.username, 'yanlış bir şifre cümlesi')).status, 401);
  assert.equal(await hashOf(), light);
  const { client } = await signIn(account);
  const renewed = await hashOf();
  assert.match(renewed, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.notEqual(renewed, light);
  // Maliyet yükseltme şifre değişimi değildir: oturum kapanmaz, şifre aynı kalır.
  assert.equal((await call('GET', '/admin/v1/me', client)).status, 200);
  assert.equal((await login(browser(), account.username)).status, 200);
});

test('operatör komutu: şifre argüman değil; politika uygulanır; şifre değişimi ve doğrulayıcı sıfırlama oturumları kapatır (AUT-04, PWD-01, PWD-03)', async () => {
  // 1. Şifre argümanla verilemez; zayıf, yaygın ya da hesap adını içeren şifre reddedilir ve hesap açılmaz.
  const name = `komut-${run}`;
  const args = ['create', '--username', name, '--email', `pw.komut.${run}@example.test`, '--name', 'Deneme komut'];
  assert.notEqual(cli([...args, '--password', PASSWORD]).status, 0);
  for (const [bad, reason] of [
    ['kisa-sifre', /en az 12/],
    ['Password2026!', /yaygın/],
    [`${name} icin sifre`, /kullanıcı adınızı/],
    ['travel yonetim kapisi', /ürün adını/],
  ] as const) {
    const out = cli(args, `${bad}\n${bad}\n`);
    assert.equal(out.status, 1, bad);
    assert.match(out.stderr, reason);
    assert.ok(!out.stdout.includes(bad) && !out.stderr.includes(bad), 'şifre ekrana basılmaz');
  }
  assert.match(cli(args, `${PASSWORD}\nbaşka bir şey yazdım\n`).stderr, /aynı değil/);
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_local_credential WHERE username = $1`, [name])).length, 0);

  // 2. Hesap açılır: hedef veritabanı basılır, bağlantı parolası ve şifre basılmaz. Aynı ad ya da e-posta ikinci kez olmaz.
  const made = cli(args, `${PASSWORD}\n${PASSWORD}\n`);
  assert.equal(made.status, 0, made.stderr);
  const target = new URL(testUrls().migrator);
  assert.match(made.stdout, new RegExp(`Hedef veritabanı: ${target.hostname}:${target.port || '5432'}${target.pathname} \\(rol: `));
  assert.ok(!made.stdout.includes(PASSWORD) && (target.password === '' || !made.stdout.includes(target.password)));
  assert.match(cli(args, `${PASSWORD}\n`).stderr, /zaten kayıtlı/);
  assert.match(cli(['create', '--username', `${name}-2`, '--email', `pw.komut.${run}@example.test`, '--name', 'x'], `${PASSWORD}\n`).stderr, /zaten kayıtlı/);
  // Kullanıcı adı çakışırsa hesap satırı da geri alınır (yarım hesap kalmaz).
  assert.match(cli(['create', '--username', name, '--email', `pw.komut2.${run}@example.test`, '--name', 'x'], `${PASSWORD}\n`).stderr, /zaten kayıtlı/);
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_user WHERE email = $1`, [`pw.komut2.${run}@example.test`])).length, 0);
  assert.match(cli(['set-password', '--username', `yok-${run}`], `${PASSWORD}\n`).stderr, /yerel hesap yok/);
  const account: Account = { username: name, email: `pw.komut.${run}@example.test`, lastStep: 0 };
  const adminId = await adminIdOf(account);

  // 3. Şifre değişimi: açık oturum ve bekleyen bilet kapanır; eski şifre girmez, yenisi girer; doğrulayıcı kalır.
  const { client } = await signIn(account);
  const waiting = browser();
  assert.equal((await login(waiting, account.username)).status, 200);
  const changed = cli(['set-password', '--username', name], `${OTHER_PASSWORD}\n${OTHER_PASSWORD}\n`);
  assert.equal(changed.status, 0, changed.stderr);
  assert.match(changed.stdout, /Kapatılan açık oturum: 1\./);
  assert.equal((await call('GET', '/admin/v1/me', client)).status, 401);
  assert.equal((await verify(waiting, await nextCode(account))).body.code, 'unauthenticated');
  assert.equal((await login(browser(), account.username, PASSWORD)).status, 401);
  const after = await login(browser(), account.username, OTHER_PASSWORD);
  assert.equal(after.body.next, 'totp');

  // 4. Doğrulayıcı sıfırlama: oturum kapanır; sonraki giriş yeni sırla kayıt ister, eski sır geçmez.
  const session = await signIn(account, browser(), OTHER_PASSWORD);
  const oldSecret = account.secret as Buffer;
  const reset = cli(['reset-mfa', '--username', name]);
  assert.equal(reset.status, 0, reset.stderr);
  assert.equal((await call('GET', '/admin/v1/me', session.client)).status, 401);
  assert.match(cli(['reset-mfa', '--username', name]).stderr, /doğrulayıcı kaydı yok/);
  const fresh = browser();
  const enroll = await login(fresh, account.username, OTHER_PASSWORD);
  assert.equal(enroll.body.next, 'enroll');
  assert.notDeepEqual(base32Decode(enroll.body.enrollment?.secret ?? ''), oldSecret);
  assert.equal((await verify(fresh, hotp(oldSecret, totpStep(Date.now())))).body.code, 'mfa-required');

  // 5. Denetim kaydı: komutun her işi yazılı; şifre ve özet kayıtta yok.
  const audit = await asOwner<{ action: string; after: Record<string, unknown>; row: string }>(
    `SELECT action, after, row_to_json(l)::text AS row FROM platform.audit_log l
      WHERE object_id = $1 AND actor_kind = 'system' ORDER BY occurred_at`,
    [adminId],
  );
  assert.deepEqual(audit.map((a) => a.action), ['backoffice.admin_user.create', 'backoffice.admin_password.set', 'backoffice.admin_totp.reset']);
  assert.deepEqual(audit.map((a) => a.after), [
    { method: 'password', roles: [], via: 'cli' },
    { sessionsRevoked: 1, via: 'cli' },
    { sessionsRevoked: 1, via: 'cli' },
  ]);
  for (const a of audit) for (const leak of [PASSWORD, OTHER_PASSWORD, '$argon2id$']) assert.ok(!a.row.includes(leak), a.action);
});
