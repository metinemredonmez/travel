// api-admin panelden kayıt ve e-postayla şifre yenileme uçtan uca (ADM-14; 0065; 43-openapi-admin.yaml): aynı yanıt
// (AUT-02), bağlantı tek kullanımlık ve süreli, yeni istek eskisini kapatır, amaçlar karışmaz (AUT-04), bağlantı panelin
// sabit origin'inden (MAIL-01), şifre politikası (PWD-01, PWD-03), oturumlar kapanır ve TOTP kalır (SES-04, AUT-01),
// rolsüz hesap (AZ-05), kayıt (LOG-01, LOG-02), hız sınırları (AUT-02, RES-01).
// Gerçek PostgreSQL + Valkey; e-posta gönderilmez, kuyruktaki satır worker'ın şablon ve yapılandırma koduyla okunur.
// Hız sayaçlarının anahtarı her koşuda yenidir: önceki koşuların sayaçları bu koşuyu etkilemez.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { renderEmail } from '../src/modules/notifications/templates.js';
import { loadWorkerConfig } from '../src/platform/config.js';
import { SECRET_PURPOSE, secretAad } from '../src/platform/email-address.js';
import { EnvelopeKey } from '../src/platform/envelope.js';
import { type Account, ADMIN_ORIGIN, adminHttp, browser, createAccount, type Me, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { OidcStub } from './support/oidc-stub.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const CLIENT_ID = 'travel-admin-rc';
const CLIENT_SECRET = 'test-only-admin-oidc-secret-0123456789abcdef';
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const NEW_PASSWORD = 'akşam dokuzda çam ormanında';
/** Testler sırayla kayıt açar; genel tavan en son testte sınanır. */
const GLOBAL_CEILING = 40;
const stub = new OidcStub({
  google: { clientId: 'unused-google', secret: 'unused-google-secret-0123' },
  apple: { clientId: 'unused-apple' },
  admin: { clientId: CLIENT_ID, secret: CLIENT_SECRET },
});
let app: NestExpressApplication;
let base = '';
const { call, rawPost, login, signIn } = adminHttp(() => base);

interface Mail {
  id: string;
  template: string;
  version: string;
  category: string;
  payload: Record<string, unknown>;
  /** E-postanın mühürlü kısmı, açılmış hâliyle. */
  sealed: Record<string, unknown> | null;
  notAfter: Date | null;
}

/** Adrese kuyruğa yazılan e-postalar, en yenisi önce; gizli yük worker'ın anahtarıyla açılır. */
async function mails(address: string, template?: string): Promise<Mail[]> {
  const rows = await asOwner<{
    id: string; template: string; version: string; category: string; payload: Record<string, unknown>;
    ct: Buffer | null; dek: Buffer | null; kv: number | null; not_after: Date | null;
  }>(
    `SELECT id::text, template_code AS template, template_version AS version, category, payload,
            secret_payload_ciphertext AS ct, secret_wrapped_dek AS dek, secret_key_version AS kv, not_after
       FROM notifications.email_outbox WHERE to_address = $1 AND ($2::text IS NULL OR template_code = $2) ORDER BY id DESC`,
    [address, template ?? null],
  );
  const key = new EnvelopeKey(process.env.EMAIL_SECRET_KEK ?? '', SECRET_PURPOSE, Number(process.env.EMAIL_SECRET_KEK_VERSION));
  return rows.map((r) => ({
    id: r.id,
    template: r.template,
    version: r.version,
    category: r.category,
    payload: r.payload,
    notAfter: r.not_after,
    sealed:
      r.ct === null || r.dek === null || r.kv === null
        ? null
        : (JSON.parse(key.open({ ciphertext: r.ct, wrappedDek: r.dek, keyVersion: r.kv }, secretAad(r.id, r.template)).toString('utf8')) as Record<string, unknown>),
  }));
}

async function linkFor(address: string, template: 'admin_password_reset' | 'admin_register_verify'): Promise<string> {
  const [mail] = await mails(address, template);
  assert.ok(mail?.sealed, `${template} e-postası kuyrukta yok`);
  return mail.sealed.link as string;
}

const dbNow = async (): Promise<Date> => ((await asOwner<{ now: Date }>(`SELECT clock_timestamp() AS now`))[0] as { now: Date }).now;

async function events(since: Date, type: string): Promise<Array<{ reason_code: string | null; actor_kind: string; row: string }>> {
  await sleep(150);
  return asOwner(
    `SELECT reason_code, actor_kind, row_to_json(e)::text AS row FROM platform.security_event e
      WHERE event_type = $1 AND occurred_at >= $2 ORDER BY occurred_at`,
    [type, since],
  );
}

const adminIdOf = async (username: string): Promise<string> =>
  ((await asOwner<{ id: string }>(`SELECT admin_user_id::text AS id FROM identity.admin_local_credential WHERE username = $1`, [username]))[0] as { id: string }).id;
const resetRows = async (adminId: string) =>
  asOwner<{ status: string }>(`SELECT status FROM identity.admin_password_reset WHERE admin_user_id = $1 ORDER BY id`, [adminId]);

const forgot = (identifier: string) => call<Problem>('POST', '/admin/v1/auth/password/forgot', browser(), { identifier });
const reset = (token: string, password: string) => call<Problem>('POST', '/admin/v1/auth/password/reset', browser(), { token, password });
const register = (body: { username: string; email: string; name: string; password: string }) =>
  call<Problem>('POST', '/admin/v1/auth/password/register', browser(), body);
const confirm = (token: string, password = PASSWORD) => call<Problem>('POST', '/admin/v1/auth/password/register/confirm', browser(), { token, password });
const newcomer = (label: string) => ({ username: `${label}-${run}`, email: `rg.${label}.${run}@example.test`, name: 'Ece', password: PASSWORD });

/** Hata yanıtı spec'e uyar ve beklenen kodu taşır. */
function problem(res: { status: number; body: Problem }, status: number, code: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  const schema = res.body.errors === undefined ? '#/components/schemas/Problem' : '#/components/schemas/ValidationProblem';
  // 429 gövdesindeki `limitClass` uzantısı spec örneğinde var, şemada yok (Problem: tanınmayan uzantı yok sayılır).
  const body: Record<string, unknown> = { ...res.body };
  if (status === 429) delete body.limitClass;
  assert.deepEqual(validate(schema, body), []);
}

before(async () => {
  await migrateTestDb();
  await stub.start();
  useTestEnv();
  Object.assign(process.env, {
    // ADM-16: telefon girişi SMS taşıyıcısına bağlı; local/ci'de dosya taşıyıcısı panel ayarı olmadan açar.
    SMS_TRANSPORT: 'file',
    SMS_FILE_DIR: join(tmpdir(), 'travel-test-sms'),
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    ADMIN_OIDC_ISSUER: stub.issuer('admin'),
    ADMIN_OIDC_CLIENT_ID: CLIENT_ID,
    ADMIN_OIDC_CLIENT_SECRET: CLIENT_SECRET,
    ADMIN_OIDC_AUTHORIZATION_ENDPOINT: `${stub.issuer('admin')}/authorize`,
    ADMIN_OIDC_TOKEN_ENDPOINT: `${stub.issuer('admin')}/token`,
    ADMIN_OIDC_JWKS_URI: `${stub.issuer('admin')}/jwks`,
    // Test adresleri bu alan adında; başka alan adı `email-domain` ile reddedilir.
    ADMIN_REGISTER_EMAIL_DOMAINS: 'example.test',
    // Tek adresten çok istek: IP sınıfları yükseltilir. Kimlik ve adres sayaçları varsayılan değerleriyle kalır ve
    // aşağıda sınanır; genel kayıt tavanı son testte ulaşılabilecek bir değere indirilir.
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      'admin-auth': [{ limit: 1000, windowSeconds: 60 }],
      'admin-read': [{ limit: 1000, windowSeconds: 60 }],
      'admin-write': [{ limit: 1000, windowSeconds: 60 }],
      'admin-recovery-reset': [{ limit: 1000, windowSeconds: 60 }],
      'admin-register-ip': [{ limit: 1000, windowSeconds: 60 }],
      'admin-register-confirm': [{ limit: 1000, windowSeconds: 60 }],
      'admin-register-global': [{ limit: GLOBAL_CEILING, windowSeconds: 86_400 }],
    }),
  });
  delete process.env.ADMIN_STATIC_DIR;
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app?.close();
  await stub.stop();
  delete process.env.ADMIN_REGISTER_EMAIL_DOMAINS;
});

test('giriş yolları: SSO, kayıt ve telefon açık; hesap verisi yok, önbelleğe alınmaz (ADM-14)', async () => {
  const res = await call<{ sso: boolean; register: boolean; phone: boolean }>('GET', '/admin/v1/auth/methods', null, undefined, { origin: null });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { sso: true, register: true, phone: true, google: false, apple: false });
  assert.deepEqual(validate('#/components/schemas/AdminAuthMethods', res.body), []);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.equal(res.cookies.length, 0);
});

test('şifre yenileme: bağlantı e-postayla gelir, şifre değişir, oturumlar kapanır, TOTP yine sorulur, bildirim gider; oturum açılmaz (AUT-04, SES-04, AUT-01, LOG-01)', async () => {
  const account = createAccount('yenile', run, PASSWORD);
  const adminId = await adminIdOf(account.username);
  const { client: old } = await signIn(account, PASSWORD);
  assert.equal((await call('GET', '/admin/v1/me', old)).status, 200);
  const since = await dbNow();

  // 1. İstek: büyük harfle de aynı hesap; 202, gövde yok, çerez yok; bağlantı 30 dakika, `security` kategorisi.
  const asked = await forgot(account.username.toUpperCase());
  assert.equal(asked.status, 202, JSON.stringify(asked.body));
  assert.deepEqual(asked.body, {});
  assert.equal(asked.headers.get('cache-control'), 'private, no-store');
  assert.equal(asked.cookies.length, 0);
  const [mail] = await mails(account.email, 'admin_password_reset');
  assert.ok(mail?.sealed);
  assert.deepEqual({ category: mail.category, version: mail.version, payload: mail.payload }, { category: 'security', version: '1', payload: { validMinutes: 30 } });
  assert.match(mail.sealed.link as string, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(Object.keys(mail.sealed), ['link']);
  // Token'ın kendisi saklanmaz, yalnız SHA-256 özeti. Özet veritabanında karşılaştırılır: testte bağlantı kodunu
  // JavaScript'te özetlemek CodeQL'in js/insufficient-password-hash kuralına takılıyordu (kod şifre değil, 256 bit rastgele).
  const [row] = await asOwner<{ expires: Date; status: string; hashed: boolean; plain: boolean }>(
    `SELECT expires_at AS expires, status, token_hash = sha256(convert_to($2, 'UTF8')) AS hashed,
            token_hash = convert_to($2, 'UTF8') AS plain
       FROM identity.admin_password_reset WHERE admin_user_id = $1`, [adminId, mail.sealed.link]);
  assert.equal(row?.status, 'pending');
  assert.equal(mail.notAfter?.getTime(), row?.expires.getTime(), 'e-posta bağlantıdan uzun yaşamaz');
  assert.equal(row?.hashed, true, 'saklanan değer bağlantı kodunun SHA-256 özeti');
  assert.equal(row?.plain, false, 'bağlantı kodu düz saklanmaz');

  // 2. Yeni şifre: 204, çerez yok; eski oturum kapandı; eski şifre geçmez; yeni şifre doğrulayıcıyı yeniden sorar.
  const done = await reset(mail.sealed.link as string, NEW_PASSWORD);
  assert.equal(done.status, 204, JSON.stringify(done.body));
  assert.equal(done.headers.get('cache-control'), 'private, no-store');
  assert.equal(done.cookies.length, 0, 'yenileme oturum açmaz');
  assert.equal((await call('GET', '/admin/v1/me', old)).status, 401);
  assert.equal((await login(browser(), account.username, PASSWORD)).status, 401);
  const again = await signIn(account, NEW_PASSWORD);
  assert.equal(again.next, 'totp', 'doğrulayıcı uygulama değişmedi');
  assert.equal(again.me.id, adminId);
  assert.deepEqual(await resetRows(adminId), [{ status: 'used' }]);

  // 3. Hesap sahibine bağlantısız bildirim; denetim ve güvenlik kaydı; kayıtlarda token, şifre ve adres yok.
  const [notice] = await mails(account.email, 'admin_password_changed');
  assert.ok(notice);
  assert.equal(notice.sealed, null);
  assert.deepEqual(notice.payload, {});
  const audit = await asOwner<{ actor: string; after: Record<string, unknown>; row: string }>(
    `SELECT actor_id::text AS actor, after, row_to_json(a)::text AS row FROM platform.audit_log a
      WHERE action = 'backoffice.admin_password.reset' AND object_id = $1`, [adminId]);
  assert.equal(audit.length, 1);
  assert.deepEqual(audit[0]?.after, { via: 'email_link', sessionsRevoked: true });
  const requested = await events(since, 'auth.admin_recovery.requested');
  const changed = await events(since, 'auth.admin_password.reset');
  assert.equal(requested.length, 1);
  assert.equal(changed.length, 1);
  for (const text of [audit[0]?.row ?? '', ...requested.map((e) => e.row), ...changed.map((e) => e.row)]) {
    assert.ok(!text.includes(mail.sealed.link as string) && !text.includes(NEW_PASSWORD) && !text.includes(account.email) && !text.includes(account.username));
  }
});

test('bağlantı tek kullanımlık; eşzamanlı iki tüketimden yalnız biri kazanır; süresi geçen ve yenisiyle geçersizleşen bağlantı geçmez; neden ayırt edilmez (AUT-04)', async () => {
  const account = createAccount('tek', run, PASSWORD);
  const adminId = await adminIdOf(account.username);

  // 1. Yeni istek eskisini geçersiz kılar.
  assert.equal((await forgot(account.username)).status, 202);
  const first = await linkFor(account.email, 'admin_password_reset');
  assert.equal((await forgot(account.email)).status, 202);
  const second = await linkFor(account.email, 'admin_password_reset');
  assert.notEqual(first, second);
  assert.deepEqual(await resetRows(adminId), [{ status: 'superseded' }, { status: 'pending' }]);
  problem(await reset(first, NEW_PASSWORD), 400, 'invalid-token');

  // 2. Aynı bağlantıyla iki eşzamanlı istek: biri 204, öteki 400; şifre bir kez değişir.
  const both = await Promise.all([reset(second, NEW_PASSWORD), reset(second, 'gece yarısı deniz feneri')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [204, 400]);
  problem(both.find((r) => r.status === 400) as { status: number; body: Problem }, 400, 'invalid-token');
  const winner = both[0]?.status === 204 ? NEW_PASSWORD : 'gece yarısı deniz feneri';
  assert.equal((await login(browser(), account.username, winner)).status, 200);
  assert.equal((await asOwner(`SELECT 1 FROM platform.audit_log WHERE action = 'backoffice.admin_password.reset' AND object_id = $1`, [adminId])).length, 1);

  // 3. Kullanılmış bağlantı ikinci kez geçmez.
  problem(await reset(second, 'üçüncü bir uzun şifre cümlesi'), 400, 'invalid-token');

  // 4. Süresi geçmiş bağlantı (veritabanında geçmiş tarihle açılmış): aynı yanıt.
  const expired = randomBytes(32).toString('base64url');
  await asOwner(
    `INSERT INTO identity.admin_password_reset (id, admin_user_id, token_hash, created_at, expires_at)
     VALUES (uuidv7(), $1, $2, now() - interval '31 minutes', now() - interval '1 minute')`,
    [adminId, createHash('sha256').update(expired).digest()],
  );
  const late = await reset(expired, 'dördüncü bir uzun şifre cümlesi');
  problem(late, 400, 'invalid-token');
  // 5. Biçimsiz ve bilinmeyen bağlantı.
  problem(await reset('kisa', NEW_PASSWORD), 422, 'validation-failed');
  assert.deepEqual((await reset('kisa', NEW_PASSWORD)).body.errors?.map((e) => [e.pointer, e.code]), [['/token', 'format']]);
  const unknown = await reset(randomBytes(32).toString('base64url'), NEW_PASSWORD);
  assert.deepEqual({ status: unknown.status, code: unknown.body.code, title: unknown.body.title, detail: unknown.body.detail },
    { status: late.status, code: late.body.code, title: late.body.title, detail: late.body.detail });
});

test('zayıf şifre bağlantıyı tüketmez; politika alan koduyla döner (PWD-01, PWD-03)', async () => {
  const account = createAccount('zayif', run, PASSWORD);
  assert.equal((await forgot(account.username)).status, 202);
  const link = await linkFor(account.email, 'admin_password_reset');
  const cases: Array<[string, string]> = [
    ['kısa şifre', 'too-short'],
    ['a'.repeat(129), 'too-long'],
    ['passwordpassword', 'common'],
    [`${account.username} uzun şifre`, 'context'],
  ];
  for (const [password, code] of cases) {
    const res = await reset(link, password);
    problem(res, 422, 'validation-failed');
    assert.deepEqual(res.body.errors?.map((e) => [e.pointer, e.code]), [['/password', code]], code);
  }
  assert.equal((await reset(link, NEW_PASSWORD)).status, 204, 'bağlantı hâlâ geçerli');
});

test('bilinmeyen, devre dışı ve yalnız SSO hesabı: aynı 202, bağlantı ve e-posta yok; neden yalnız güvenlik olayında (AUT-02, AUT-04, LOG-02)', async () => {
  const known = createAccount('bilinen', run, PASSWORD);
  const disabled = createAccount('kapali', run, PASSWORD);
  const disabledId = await adminIdOf(disabled.username);
  await asOwner(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now() WHERE id = $1`, [disabledId]);
  // SSO ile açılmış hesap (IdP taklidi): şifresi yok, bu yoldan şifre eklenmez.
  const ssoEmail = `rc.sso.${run}@example.test`;
  const ssoClient = browser();
  const start = await call<{ attemptId: string; authorizationUrl: string }>('POST', '/admin/v1/auth/oidc/start', ssoClient);
  const code = stub.issue('admin', { authorizationUrl: start.body.authorizationUrl, sub: `rc-sso-${run}`, email: ssoEmail, claims: { name: 'Can', amr: ['pwd', 'otp', 'mfa'] } });
  const state = new URL(start.body.authorizationUrl).searchParams.get('state') ?? '';
  const sso = await call<Me>('POST', '/admin/v1/auth/oidc/callback', ssoClient, { attemptId: start.body.attemptId, code, state });
  assert.equal(sso.status, 200);
  const since = await dbNow();

  const answers = [];
  for (const identifier of [known.username, `yok-${run}`, `yok.${run}@example.test`, disabled.username, disabled.email, ssoEmail]) {
    const res = await forgot(identifier);
    answers.push({ status: res.status, body: res.body, cookies: res.cookies.length });
  }
  for (const a of answers) assert.deepEqual(a, answers[0]);
  assert.deepEqual(answers[0], { status: 202, body: {}, cookies: 0 });
  assert.equal((await mails(known.email, 'admin_password_reset')).length, 1);
  for (const address of [disabled.email, ssoEmail, `yok.${run}@example.test`]) assert.equal((await mails(address)).length, 0, address);
  assert.equal((await resetRows(disabledId)).length, 0);
  assert.equal((await resetRows(sso.body.id)).length, 0);
  const failed = await events(since, 'auth.admin_recovery.failed');
  assert.deepEqual(failed.map((e) => e.reason_code).sort(), ['disabled', 'disabled', 'unknown_account', 'unknown_account', 'unknown_account']);
  for (const e of failed) assert.ok(!e.row.includes(run), 'olayda kimlik yalnız HMAC');
});

test('bağlantı panelin sabit origin\'inden; Host ve vekil başlıkları e-postaya girmez (MAIL-01)', async () => {
  const account = createAccount('host', run, PASSWORD);
  const status = await rawPost('/admin/v1/auth/password/forgot', { identifier: account.username }, {
    host: 'saldirgan.example:3100',
    'x-forwarded-host': 'saldirgan.example',
    'x-forwarded-proto': 'https',
    forwarded: 'host=saldirgan.example;proto=https',
  });
  assert.equal(status, 202);
  const [mail] = await mails(account.email, 'admin_password_reset');
  assert.ok(mail?.sealed);
  assert.ok(!JSON.stringify(mail).includes('saldirgan'));
  // Worker'ın kendi yapılandırması ve şablonuyla: bağlantı yalnız ADMIN_PUBLIC_ORIGIN'den kurulur.
  const worker = loadWorkerConfig({ ...process.env, ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN });
  const rendered = renderEmail(mail.template, mail.version, mail.payload, mail.sealed, {
    appPublicOrigin: worker.appPublicOrigin,
    adminPublicOrigin: worker.adminPublicOrigin,
  });
  assert.ok(rendered.text.includes(`${ADMIN_ORIGIN}/giris/sifre-yenile#${mail.sealed.link as string}\r\n`));
  assert.doesNotMatch(rendered.text, /saldirgan/);
  // Panel origin'i yapılandırılmamış worker bağlantı uydurmaz.
  assert.throws(() => renderEmail(mail.template, mail.version, mail.payload, mail.sealed ?? {}, { appPublicOrigin: worker.appPublicOrigin }), /template_origin_missing/);
});

test('kayıt: istek → doğrulama → rolsüz hesap → ilk girişte doğrulayıcı; oturum açılmaz (AZ-05, AUT-01, LOG-01)', async () => {
  const body = newcomer('yeni');
  const res = await register({ ...body, username: body.username.toUpperCase(), name: '  Ece  ' });
  assert.equal(res.status, 202, JSON.stringify(res.body));
  assert.deepEqual(res.body, {});
  assert.equal(res.cookies.length, 0);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  const [mail] = await mails(body.email, 'admin_register_verify');
  assert.ok(mail?.sealed);
  assert.deepEqual(mail.payload, { validMinutes: 60 });
  const [pending] = await asOwner<{ username: string; name: string; status: string; hashed: boolean }>(
    `SELECT username, display_name AS name, status, password_hash LIKE '$argon2id$%' AS hashed FROM identity.admin_registration WHERE email = $1`,
    [body.email],
  );
  assert.deepEqual(pending, { username: body.username, name: 'Ece', status: 'pending', hashed: true });
  // Hesap doğrulamadan önce yok; şifreyle giriş yapılamaz.
  assert.equal((await login(browser(), body.username, PASSWORD)).status, 401);

  // Kayıt bağlantısı şifre yenileme ucunda geçmez (amaçlar ayrı).
  problem(await reset(mail.sealed.link as string, NEW_PASSWORD), 400, 'invalid-token');

  const ok = await confirm(mail.sealed.link as string);
  assert.equal(ok.status, 204, JSON.stringify(ok.body));
  assert.equal(ok.cookies.length, 0, 'doğrulama oturum açmaz');
  problem(await confirm(mail.sealed.link as string), 400, 'invalid-token');
  const adminId = await adminIdOf(body.username);
  const [account] = await asOwner<{ email: string; name: string; roles: number; reg: string; reg_hash: string | null }>(
    `SELECT u.email, u.display_name AS name,
            (SELECT count(*)::int FROM identity.admin_role_assignment a WHERE a.admin_user_id = u.id) AS roles,
            (SELECT status FROM identity.admin_registration r WHERE r.admin_user_id = u.id) AS reg,
            (SELECT password_hash FROM identity.admin_registration r WHERE r.admin_user_id = u.id) AS reg_hash
       FROM identity.admin_user u WHERE u.id = $1`,
    [adminId],
  );
  assert.deepEqual(account, { email: body.email, name: 'Ece', roles: 0, reg: 'completed', reg_hash: null });
  const audit = await asOwner<{ after: Record<string, unknown> }>(`SELECT after FROM platform.audit_log WHERE action = 'backoffice.admin_user.create' AND object_id = $1`, [adminId]);
  assert.deepEqual(audit.map((a) => a.after), [{ method: 'password', roles: [], via: 'register' }]);

  const user: Account = { username: body.username, email: body.email, lastStep: 0 };
  const first = await signIn(user, PASSWORD);
  assert.equal(first.next, 'enroll');
  assert.deepEqual(first.me.roles, []);
  assert.equal(first.me.authMethod, 'password');
  // Rolsüz hesap yalnız kendi oturum uçlarını kullanır.
  assert.equal((await call('GET', '/admin/v1/overview', first.client)).status, 403);
  const again = await signIn(user, PASSWORD);
  assert.equal(again.next, 'totp');
});

test('kayıtlı adres: aynı 202, kayıt yazılmaz, adrese bağlantısız bildirim; alınmış kullanıcı adı doğrulamada 409 (AUT-02, AZ-05)', async () => {
  const existing = createAccount('var', run, PASSWORD);
  const since = await dbNow();
  const fresh = await register(newcomer('karsilastir'));
  const taken = await register({ ...newcomer('ikinci'), email: existing.email });
  assert.deepEqual({ status: taken.status, body: taken.body, cookies: taken.cookies.length }, { status: fresh.status, body: fresh.body, cookies: fresh.cookies.length });
  assert.equal(taken.status, 202);
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_registration WHERE email = $1`, [existing.email])).length, 0);
  const [notice] = await mails(existing.email, 'admin_register_exists');
  assert.ok(notice);
  assert.equal(notice.sealed, null);
  assert.equal((await mails(existing.email, 'admin_register_verify')).length, 0);
  assert.deepEqual((await events(since, 'auth.admin_register.failed')).map((e) => [e.reason_code, e.actor_kind]), [['existing_email', 'anonymous']]);

  // Kullanıcı adı alınmış: kayıt yazılır ve e-posta gider (istekte ayırt edilmez); doğrulama hesap açmaz.
  const clash = { ...newcomer('cakisma'), username: existing.username };
  assert.equal((await register(clash)).status, 202);
  const link = await linkFor(clash.email, 'admin_register_verify');
  problem(await confirm(link), 409, 'conflict');
  const [row] = await asOwner<{ status: string; hash: string | null }>(`SELECT status, password_hash AS hash FROM identity.admin_registration WHERE email = $1`, [clash.email]);
  assert.deepEqual(row, { status: 'conflict', hash: null });
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_user WHERE email = $1`, [clash.email])).length, 0);
  problem(await confirm(link), 400, 'invalid-token');
});

test('kayıt onayı şifre ister: bağlantı tek başına hesap açmaz, yanlış şifre bağlantıyı harcamaz, deneme sayılıdır (G-112; AUT-04, RES-01)', async () => {
  const body = newcomer('onay');
  assert.equal((await register(body)).status, 202);
  const link = await linkFor(body.email, 'admin_register_verify');
  const since = await dbNow();
  // Yalnız bağlantı: şema reddeder, hesap yok.
  problem(await call<Problem>('POST', '/admin/v1/auth/password/register/confirm', browser(), { token: link }), 422, 'validation-failed');
  // Bağlantıyı bulan ama şifreyi bilmeyen kişi.
  const wrong = await confirm(link, 'baskasinin-tahmini-uzun');
  problem(wrong, 422, 'validation-failed');
  assert.deepEqual((wrong.body as unknown as { errors: Array<{ pointer: string; code: string }> }).errors.map((e) => [e.pointer, e.code]), [['/password', 'mismatch']]);
  assert.equal(JSON.stringify(wrong.body).includes('tahmini'), false);
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_user WHERE email = $1`, [body.email])).length, 0);
  assert.deepEqual((await events(since, 'auth.admin_register.failed')).map((e) => [e.reason_code, e.actor_kind]), [['wrong_password', 'anonymous']]);
  // Bağlantı hâlâ başvuranındır.
  assert.equal((await confirm(link)).status, 204);

  // Bağlantı başına sayaç: doğru şifre bile pencere dolunca beklemek zorundadır.
  const other = newcomer('deneme');
  assert.equal((await register(other)).status, 202);
  const second = await linkFor(other.email, 'admin_register_verify');
  for (let i = 0; i < 5; i += 1) problem(await confirm(second, `yanlis-uzun-sifre-${i}`), 422, 'validation-failed');
  problem(await confirm(second), 429, 'rate-limited');
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_user WHERE email = $1`, [other.email])).length, 0);
});

test('kayıt: yeni istek eskisini geçersiz kılar; yenileme bağlantısı doğrulama ucunda geçmez; alan doğrulaması (AUT-04)', async () => {
  const body = newcomer('tekrar');
  assert.equal((await register(body)).status, 202);
  const first = await linkFor(body.email, 'admin_register_verify');
  assert.equal((await register({ ...body, name: 'Zeynep' })).status, 202);
  const second = await linkFor(body.email, 'admin_register_verify');
  problem(await confirm(first), 400, 'invalid-token');
  // Şifre yenileme bağlantısı kayıt doğrulamasında geçmez.
  const account = createAccount('amac', run, PASSWORD);
  assert.equal((await forgot(account.username)).status, 202);
  problem(await confirm(await linkFor(account.email, 'admin_password_reset')), 400, 'invalid-token');
  assert.equal((await confirm(second)).status, 204);
  assert.equal((await asOwner<{ name: string }>(`SELECT display_name AS name FROM identity.admin_user WHERE email = $1`, [body.email]))[0]?.name, 'Zeynep');

  // Alan kodları sözleşmedeki gibi; geçersiz istekte kayıt ve e-posta yok.
  const invalid: Array<[Record<string, string>, Array<[string, string]>]> = [
    [{ username: 'Ab' }, [['/username', 'format']]],
    [{ username: 'ada@x' }, [['/username', 'format']]],
    [{ email: 'adres-degil' }, [['/email', 'format']]],
    [{ email: `rg.alan.${run}@example.com` }, [['/email', 'email-domain']]],
    [{ name: '   ' }, [['/name', 'format']]],
    [{ name: 'Ada\u202Enimda' }, [['/name', 'format']]],
    [{ password: 'kısa' }, [['/password', 'too-short']]],
    [{ password: 'galatasaray1905' }, [['/password', 'common']]],
    [{ password: `alan-${run} uzun bir şifre` }, [['/password', 'context']]],
    [{ username: '-x', password: 'kısa' }, [['/username', 'format'], ['/password', 'too-short']]],
  ];
  for (const [over, expected] of invalid) {
    const res = await register({ ...newcomer('alan'), ...over });
    problem(res, 422, 'validation-failed');
    assert.deepEqual(res.body.errors?.map((e) => [e.pointer, e.code]), expected, JSON.stringify(over));
  }
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_registration WHERE username = $1`, [`alan-${run}`])).length, 0);
  // Gövde şeması (kapıda): fazla alan ve eksik alan.
  problem(await register({ ...newcomer('alan'), role: 'admin' } as never), 422, 'validation-failed');
  problem(await call<Problem>('POST', '/admin/v1/auth/password/register', browser(), { username: 'x' }), 422, 'validation-failed');
});

test('giriş öncesi yazma uçları: Origin zorunlu, siteler arası istek ret (WEB-03)', async () => {
  for (const [path, body] of [
    ['/admin/v1/auth/password/forgot', { identifier: 'ada' }],
    ['/admin/v1/auth/password/reset', { token: 'A'.repeat(43), password: NEW_PASSWORD }],
    ['/admin/v1/auth/password/register', newcomer('origin')],
    ['/admin/v1/auth/password/register/confirm', { token: 'A'.repeat(43), password: PASSWORD }],
  ] as const) {
    assert.equal((await call('POST', path, browser(), body, { origin: null })).status, 403, path);
    assert.equal((await call('POST', path, browser(), body, { origin: 'https://saldirgan.example' })).status, 403, path);
    assert.equal((await call('POST', path, browser(), body, { 'sec-fetch-site': 'cross-site' })).status, 403, path);
  }
  assert.equal((await asOwner(`SELECT 1 FROM identity.admin_registration WHERE username = $1`, [`origin-${run}`])).length, 0);
});

test('hız sınırı: kimlik başına saatte 3 yenileme isteği, hesap var olsun olmasın; aşınca e-posta yok; adres başına günde 3 kayıt (AUT-02, RES-01)', async () => {
  await roomInWindow();
  const account = createAccount('sayac', run, PASSWORD);
  for (const identifier of [account.username, `sayac-yok-${run}`]) {
    for (let i = 0; i < 3; i += 1) assert.equal((await forgot(i === 1 ? identifier.toUpperCase() : identifier)).status, 202, identifier);
    const limited = await forgot(identifier);
    problem(limited, 429, 'rate-limited');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
  }
  assert.equal((await mails(account.email, 'admin_password_reset')).length, 3);
  // Başka bir kimliğin bütçesi ayrıdır.
  assert.equal((await forgot(`sayac-baska-${run}`)).status, 202);

  const body = newcomer('adres');
  for (let i = 0; i < 3; i += 1) assert.equal((await register({ ...body, username: `adres${i}-${run}` })).status, 202);
  problem(await register({ ...body, username: `adres3-${run}` }), 429, 'rate-limited');
  assert.equal((await mails(body.email, 'admin_register_verify')).length, 3);
});

test('hız sınırı: bütün kayıtların genel tavanı; aşınca kayıt ve e-posta yok (RES-01) — en son çalışır', async () => {
  await roomInWindow();
  let limitedAt = -1;
  for (let i = 0; i <= GLOBAL_CEILING; i += 1) {
    const body = newcomer(`tavan${i}`);
    const res = await register(body);
    if (res.status === 429) {
      problem(res, 429, 'rate-limited');
      assert.equal((await mails(body.email)).length, 0);
      assert.equal((await asOwner(`SELECT 1 FROM identity.admin_registration WHERE email = $1`, [body.email])).length, 0);
      limitedAt = i;
      break;
    }
    assert.equal(res.status, 202, JSON.stringify(res.body));
  }
  assert.ok(limitedAt > 0, 'genel tavan uygulanmadı');
  // Şifre yenileme bu tavandan etkilenmez.
  const account = createAccount('tavan', run, PASSWORD);
  assert.equal((await forgot(account.username)).status, 202);
});
