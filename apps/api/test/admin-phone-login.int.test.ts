// api-admin telefonla giriş uçtan uca (ADM-15; 0066; 43-openapi-admin.yaml): numara bağlı olsun olmasın aynı 202
// (AUT-02), SMS yalnız operatörün bağladığı etkin hesabın numarasına, kod 6 hane ve 5 dakika, tek kullanımlık, 5 yanlışta
// biter, yeni istek eskisini kapatır; doğru kod şifreli girişle aynı bileti verir, oturum doğrulayıcı koduyla açılır
// (AUT-01, `amr: sms otp`); hız sınırları veritabanından ve SMS'ten önce (RES-01); ülke kodu listesi; kapalı kurulum;
// kayıtlarda numara ve kod yok (LOG-01, LOG-02).
// Gerçek PostgreSQL + Valkey; SMS gönderilmez: worker işleyicisi doğrudan çağrılır, dosya taşıyıcısı geçici dizine yazar.
// Hız sayaçlarının anahtarı her koşuda yenidir: önceki koşuların sayaçları bu koşuyu etkilemez.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { SmsSendHandler } from '../src/modules/notifications/sms-send.handler.js';
import { DisabledSmsTransport, FileSmsTransport, type SmsTransport } from '../src/modules/notifications/sms-transport.js';
import { loadWorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { base32Decode } from '../src/platform/totp.js';
import { type Account, ADMIN_ORIGIN, adminHttp, browser, type Client, createAccount, type Me, nextCode, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { testMonitor } from './support/integrations.js';
import { roomInWindow } from './support/rate-window.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const CLI = fileURLToPath(new URL('../src/cli/admin-local.js', import.meta.url));
const OIDC_KEYS = [
  'ADMIN_OIDC_ISSUER',
  'ADMIN_OIDC_CLIENT_ID',
  'ADMIN_OIDC_CLIENT_SECRET',
  'ADMIN_OIDC_AUTHORIZATION_ENDPOINT',
  'ADMIN_OIDC_TOKEN_ENDPOINT',
  'ADMIN_OIDC_JWKS_URI',
];
/** Testler sırayla kod ister; genel tavan en son testte sınanır. */
const GLOBAL_CEILING = 40;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
let app: NestExpressApplication;
let base = '';
let smsDir = '';
let worker: ReturnType<typeof createDatabase>;
const main = adminHttp(() => base);
const { call } = main;
type Http = ReturnType<typeof adminHttp>;

// Her koşuda başka numara aralığı (numara başına tek hesap ve kalıcı test veritabanı).
const firstNumber = 5_000_000_000 + (Date.now() % 900_000_000);
let seq = 0;
const newNumber = (): string => `+90${firstNumber + seq++}`;

type StartRes = { challenge: string } & Problem & { limitClass?: string };
const start = (phone: string, client: Client = browser(), h: Http = main) =>
  h.call<StartRes>('POST', '/admin/v1/auth/phone/start', client, { phone });
const verify = (challenge: string, code: string, client: Client = browser()) =>
  call<{ next: 'totp' | 'enroll'; expiresAt: string; enrollment?: { secret: string; otpauthUri: string } } & Problem & { limitClass?: string }>(
    'POST',
    '/admin/v1/auth/phone/verify',
    client,
    { challenge, code },
  );

function problem(res: { status: number; body: Problem }, status: number, code: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  const schema = res.body.errors === undefined ? '#/components/schemas/Problem' : '#/components/schemas/ValidationProblem';
  const body: Record<string, unknown> = { ...res.body };
  if (status === 429) delete body.limitClass;
  assert.deepEqual(validate(schema, body), []);
}

/** Operatör komutu (`set-phone` / `clear-phone`); migrator rolüyle. */
function cli(args: string[], env: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string } {
  const out = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL_MIGRATOR: testUrls().migrator, ...env },
  });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

function bindPhone(account: Account, phone: string): void {
  const out = cli(['set-phone', '--username', account.username, '--phone', phone]);
  assert.equal(out.status, 0, out.stderr);
  // Ekrana yalnız maskeli numara.
  assert.ok(!out.stdout.includes(phone.slice(3)), out.stdout);
}

const registry = { register: () => undefined } as unknown as JobRegistry;

function handler(transport: SmsTransport): SmsSendHandler {
  const keys = loadWorkerConfig({ ...process.env, SMS_TRANSPORT: 'none', ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN }).emailKeys;
  return new SmsSendHandler(worker.db, keys, transport, registry, testMonitor());
}

/** Numaraya kuyruğa yazılan SMS satırları, en yenisi önce. */
const smsRows = (phone: string) =>
  asOwner<{ id: string; status: string; last_error_code: string | null; sealed: boolean; payload: Record<string, unknown> }>(
    `SELECT id::text, status, last_error_code, secret_payload_ciphertext IS NOT NULL AS sealed, payload
       FROM notifications.sms_outbox WHERE to_number = $1 ORDER BY id DESC`,
    [phone],
  );

/** Worker'ın SMS işini doğrudan çalıştırır ve dosya taşıyıcısının yazdığı koddan okur (gerçek gönderim yok). */
async function deliver(phone: string): Promise<string> {
  const [row] = await smsRows(phone);
  assert.ok(row, 'SMS kuyrukta yok');
  assert.equal(row.status, 'queued');
  assert.equal(await handler(new FileSmsTransport(smsDir)).send({ smsOutboxId: row.id }), 'sent');
  const text = await readFile(join(smsDir, `${row.id}.txt`), 'utf8');
  const [to, body] = text.split('\n');
  assert.equal(to, phone);
  const match = /^birezerve giris kodun: ([0-9]{6})\. 5 dakika gecerli\. Kimseyle paylasma\.$/.exec(body ?? '');
  assert.ok(match, body);
  return match[1] as string;
}

const otherCode = (code: string, n = 1): string => String((Number(code) + n) % 1_000_000).padStart(6, '0');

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
const challengeRows = (adminId: string) =>
  asOwner<{ status: string; failed_count: number }>(`SELECT status, failed_count FROM identity.admin_phone_challenge WHERE admin_user_id = $1 ORDER BY id`, [adminId]);

function adminEnv(over: Record<string, string> = {}): Record<string, string> {
  return {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    // Tek adresten çok istek: IP sınıfları yükseltilir. Numara ve girişim sayaçları varsayılan değerleriyle kalır ve
    // aşağıda sınanır; genel tavan son testte ulaşılabilecek bir değere indirilir.
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      'admin-auth': [{ limit: 1000, windowSeconds: 60 }],
      'admin-read': [{ limit: 1000, windowSeconds: 60 }],
      'admin-write': [{ limit: 1000, windowSeconds: 60 }],
      'admin-phone-ip': [{ limit: 1000, windowSeconds: 60 }],
      'admin-phone-verify-ip': [{ limit: 1000, windowSeconds: 60 }],
      'admin-phone-global': [{ limit: GLOBAL_CEILING, windowSeconds: 3600 }],
    }),
    ...over,
  };
}

/** Farklı ayarla ikinci bir panel süreci; bitince ortam geri gelir. */
async function withApp(over: Record<string, string>, fn: (h: Http) => Promise<void>): Promise<void> {
  const saved = { ...process.env };
  Object.assign(process.env, adminEnv(over));
  const other = await createAdminApp();
  try {
    await other.listen(0, '127.0.0.1');
    const origin = `http://127.0.0.1:${(other.getHttpServer().address() as AddressInfo).port}`;
    await fn(adminHttp(() => origin));
  } finally {
    await other.close();
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

before(async () => {
  await migrateTestDb();
  useTestEnv();
  for (const key of [...OIDC_KEYS, 'ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  Object.assign(process.env, adminEnv());
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  if (!process.env.DATABASE_URL_WORKER_TEST) throw new Error('DATABASE_URL_WORKER_TEST gerekli');
  worker = createDatabase(process.env.DATABASE_URL_WORKER_TEST, 'worker');
  smsDir = await mkdtemp(join(tmpdir(), 'travel-sms-int-'));
  // ADM-16: telefon girişi SMS taşıyıcısına bağlı; local/ci'de dosya taşıyıcısı panel ayarı olmadan açar (worker
  // işleyicisi testte doğrudan dosya taşıyıcısıyla çağrılır).
  process.env.SMS_TRANSPORT = 'file';
  process.env.SMS_FILE_DIR = smsDir;
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app?.close();
  await worker?.pool.end();
  if (smsDir) await rm(smsDir, { recursive: true, force: true });
});

test('giriş yolları: telefon local/ci\'de dosya taşıyıcısıyla açık; hesap verisi yok', async () => {
  const res = await call<{ sso: boolean; register: boolean; phone: boolean }>('GET', '/admin/v1/auth/methods', null, undefined, { origin: null });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { sso: false, register: true, phone: true, google: false, apple: false });
  assert.deepEqual(validate('#/components/schemas/AdminAuthMethods', res.body), []);
});

test('operatör komutu: numara yalnız yerel hesaba, E.164 ve izinli ülke; numara tek hesaba; değişim ve kaldırma denetim kaydında maskeli', async () => {
  const ece = createAccount('ph-ece', run, PASSWORD);
  const can = createAccount('ph-can', run, PASSWORD);
  const phone = newNumber();
  // Boşluklu yazım kabul edilir, E.164 saklanır.
  const spaced = `${phone.slice(0, 3)} ${phone.slice(3, 6)} ${phone.slice(6, 9)} ${phone.slice(9)}`;
  assert.equal(cli(['set-phone', '--username', ece.username, '--phone', spaced]).status, 0);
  const id = await adminIdOf(ece.username);
  assert.deepEqual(await asOwner(`SELECT phone_e164 FROM identity.admin_phone WHERE admin_user_id = $1`, [id]), [{ phone_e164: phone }]);
  // Başka hesaba aynı numara bağlanmaz; biçim dışı ve ülke dışı numara; olmayan hesap.
  const taken = cli(['set-phone', '--username', can.username, '--phone', phone]);
  assert.notEqual(taken.status, 0);
  assert.match(taken.stderr, /başka bir hesaba bağlı/);
  assert.notEqual(cli(['set-phone', '--username', can.username, '--phone', '05550000000']).status, 0);
  const foreign = `+447${String(firstNumber).slice(-9)}`;
  assert.match(cli(['set-phone', '--username', can.username, '--phone', foreign]).stderr, /izinli ülke/);
  assert.equal(cli(['set-phone', '--username', can.username, '--phone', foreign], { ADMIN_PHONE_COUNTRIES: '90,44' }).status, 0);
  assert.notEqual(cli(['set-phone', '--username', `yok-${run}`, '--phone', newNumber()]).status, 0);
  // Kaldırma; bağlı numara yoksa ret.
  assert.equal(cli(['clear-phone', '--username', can.username]).status, 0);
  assert.notEqual(cli(['clear-phone', '--username', can.username]).status, 0);
  const audit = await asOwner<{ action: string; after: Record<string, unknown> | null; row: string }>(
    `SELECT action, after, row_to_json(l)::text AS row FROM platform.audit_log l
      WHERE action LIKE 'backoffice.admin_phone.%' AND object_id IN ($1::uuid, $2::uuid) ORDER BY occurred_at, id`,
    [id, await adminIdOf(can.username)],
  );
  assert.deepEqual(audit.map((a) => a.action), ['backoffice.admin_phone.set', 'backoffice.admin_phone.set', 'backoffice.admin_phone.clear']);
  assert.equal(audit[0]?.after?.phone, `+90 5** *** ** ${phone.slice(-2)}`);
  for (const a of audit) assert.ok(!a.row.includes(phone.slice(3)) && !a.row.includes(foreign.slice(3)), a.row);
});

test('kod isteği: bağlı, bilinmeyen ve devre dışı numara aynı 202 ve aynı biçimde challenge; SMS yalnız etkin hesabın bağlı numarasına; kayıtta numara yok (AUT-02, LOG-02)', async () => {
  const since = await dbNow();
  const mert = createAccount('ph-mert', run, PASSWORD);
  const kerem = createAccount('ph-kerem', run, PASSWORD);
  const bound = newNumber();
  const off = newNumber();
  const unknown = newNumber();
  bindPhone(mert, bound);
  bindPhone(kerem, off);
  const keremId = await adminIdOf(kerem.username);
  await asOwner(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'test' WHERE id = $1`, [keremId]);

  const answers = [];
  for (const phone of [bound, unknown, off]) {
    const res = await start(phone);
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(Object.keys(res.body), ['challenge']);
    assert.match(res.body.challenge, CHALLENGE);
    assert.deepEqual(validate('#/components/schemas/AdminPhoneStartResult', res.body), []);
    // Bilet çerezi ya da başka çerez yazılmaz.
    assert.deepEqual(res.cookies, []);
    answers.push(res);
  }
  assert.equal(new Set(answers.map((a) => a.body.challenge)).size, 3);
  // Yalnız bağlı ve etkin hesapta girişim ve SMS satırı; devre dışı hesapta ve bilinmeyen numarada hiçbiri.
  assert.equal((await challengeRows(await adminIdOf(mert.username))).length, 1);
  assert.equal((await challengeRows(keremId)).length, 0);
  const sent = await smsRows(bound);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0]?.status, sent[0]?.sealed, sent[0]?.payload], ['queued', true, { validMinutes: 5 }]);
  assert.equal((await smsRows(off)).length, 0);
  assert.equal((await smsRows(unknown)).length, 0);
  // Olay kutusunda yalnız satır kimliği.
  const [queued] = await asOwner<{ payload: Record<string, unknown> }>(
    `SELECT payload FROM platform.outbox WHERE event_type = 'sms.queued' AND aggregate_id = $1::uuid`,
    [sent[0]?.id],
  );
  assert.deepEqual(queued?.payload, { smsOutboxId: sent[0]?.id });
  // Güvenlik olayları: istek ve başarısızlık sabit kodla; numara yalnız HMAC.
  const requested = await events(since, 'auth.admin_phone.requested');
  const failed = await events(since, 'auth.admin_phone.failed');
  assert.ok(requested.length >= 1);
  assert.deepEqual(failed.map((e) => e.reason_code).sort(), ['disabled', 'unknown_number']);
  for (const e of [...requested, ...failed]) {
    for (const n of [bound, off, unknown]) assert.ok(!e.row.includes(n.slice(3)), e.row);
  }
});

test('uçtan uca: SMS kodu → şifreli girişle aynı bilet → ilk girişte doğrulayıcı kaydı → oturum (amr sms+otp); ikinci girişte doğrulayıcı kodu; /me maskeli numara (AUT-01, LOG-01)', async () => {
  const ada = createAccount('ph-ada', run, PASSWORD);
  const phone = newNumber();
  bindPhone(ada, phone);
  const client = browser();
  const first = await start(phone, client);
  assert.equal(first.status, 202);
  const code = await deliver(phone);
  // SMS gönderildi: satır kapandı, gizli yük silindi; ikinci iş çift gönderim üretmez.
  const [row] = await smsRows(phone);
  assert.deepEqual([row?.status, row?.sealed], ['sent', false]);
  assert.equal(await handler(new FileSmsTransport(smsDir)).send({ smsOutboxId: row?.id as string }), 'skipped');

  const ok = await verify(first.body.challenge, code, client);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/AdminPasswordLoginResult', ok.body), []);
  assert.equal(ok.body.next, 'enroll');
  assert.ok(ok.body.enrollment);
  const ticket = ok.cookies.find((c) => c.startsWith('__Host-apwd='));
  assert.ok(ticket, 'bilet çerezi yok');
  assert.match(ticket, /HttpOnly/i);
  assert.match(ticket, /SameSite=Strict/i);
  assert.match(ticket, /Path=\//);
  assert.doesNotMatch(ticket, /Domain=/i);
  // Bilet oturum değildir: panel uçları kapalı (AUT-01).
  assert.equal((await call('GET', '/admin/v1/me', client)).status, 401);
  // Aynı kod ikinci kez geçmez (tek kullanımlık).
  problem(await verify(first.body.challenge, code), 401, 'unauthenticated');

  ada.secret = base32Decode(ok.body.enrollment.secret);
  ada.lastStep = 0;
  const done = await call<Me & Problem>('POST', '/admin/v1/auth/password/verify', client, { code: await nextCode(ada) });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.amr, ['sms', 'otp']);
  assert.equal(done.body.authMethod, 'password');
  const me = await call<Me & { phone: string | null }>('GET', '/admin/v1/me', client);
  assert.equal(me.status, 200);
  assert.equal(me.body.phone, `+90 5** *** ** ${phone.slice(-2)}`);
  assert.deepEqual(validate('#/components/schemas/AdminMe', me.body), []);
  const adminId = await adminIdOf(ada.username);
  const [login] = await asOwner<{ after: Record<string, unknown> }>(
    `SELECT after FROM platform.audit_log WHERE actor_id = $1 AND action = 'backoffice.admin_session.login' ORDER BY occurred_at DESC LIMIT 1`,
    [adminId],
  );
  assert.equal(login?.after.method, 'phone');
  assert.deepEqual(login?.after.amr, ['sms', 'otp']);

  // İkinci giriş: doğrulayıcı kayıtlı, sıradaki adım kod.
  const again = browser();
  const second = await start(phone, again);
  const code2 = await deliver(phone);
  const ok2 = await verify(second.body.challenge, code2, again);
  assert.equal(ok2.status, 200);
  assert.deepEqual(Object.keys(ok2.body).sort(), ['expiresAt', 'next']);
  assert.equal(ok2.body.next, 'totp');
  const done2 = await call<Me & Problem>('POST', '/admin/v1/auth/password/verify', again, { code: await nextCode(ada) });
  assert.equal(done2.status, 200, JSON.stringify(done2.body));
  assert.deepEqual(done2.body.amr, ['sms', 'otp']);
  // Numarası olmayan hesapta /me numara null.
  const deniz = createAccount('ph-noph', run, PASSWORD);
  const plain = await main.signIn(deniz, PASSWORD);
  assert.equal((await call<{ phone: string | null }>('GET', '/admin/v1/me', plain.client)).body.phone, null);
});

test('yanlış kod, 5 deneme, yeni istek eskisini kapatır, süresi geçen kod; hepsi aynı 401; numara sayacı 429 ve Retry-After (AUT-02, RES-01)', async () => {
  await roomInWindow();
  const since = await dbNow();
  const deniz = createAccount('ph-deniz', run, PASSWORD);
  const phone = newNumber();
  bindPhone(deniz, phone);
  const adminId = await adminIdOf(deniz.username);

  // Yeni istek eskisini geçersiz kılar: eski girişimin doğru kodu bile geçmez.
  const a = await start(phone);
  const codeA = await deliver(phone);
  const b = await start(phone);
  const codeB = await deliver(phone);
  problem(await verify(a.body.challenge, codeA), 401, 'unauthenticated');
  // 4 yanlış kod girişimi açık bırakır; 5. bitirir; ardından doğru kod da geçmez.
  for (let i = 1; i <= 4; i++) problem(await verify(b.body.challenge, otherCode(codeB, i)), 401, 'unauthenticated');
  assert.deepEqual((await challengeRows(adminId)).map((r) => [r.status, r.failed_count]), [['superseded', 0], ['pending', 4]]);
  problem(await verify(b.body.challenge, otherCode(codeB, 5)), 401, 'unauthenticated');
  problem(await verify(b.body.challenge, codeB), 401, 'unauthenticated');
  assert.deepEqual((await challengeRows(adminId)).map((r) => [r.status, r.failed_count]), [['superseded', 0], ['failed', 5]]);

  // Süresi geçen kod: girişim ve SMS satırı geriye alınır; geç kalan SMS gönderilmez, kod kabul edilmez.
  const c = await start(phone);
  await asOwner(
    `BEGIN;
     ALTER TABLE identity.admin_phone_challenge DISABLE TRIGGER admin_phone_challenge_guard;
     UPDATE identity.admin_phone_challenge SET created_at = created_at - interval '6 minutes', expires_at = expires_at - interval '6 minutes'
      WHERE admin_user_id = '${adminId}' AND status = 'pending';
     ALTER TABLE identity.admin_phone_challenge ENABLE TRIGGER admin_phone_challenge_guard;
     UPDATE notifications.sms_outbox SET created_at = created_at - interval '6 minutes', not_after = not_after - interval '6 minutes'
      WHERE to_number = '${phone}' AND status = 'queued';
     COMMIT;`,
  );
  const [late] = await smsRows(phone);
  assert.equal(await handler(new FileSmsTransport(smsDir)).send({ smsOutboxId: late?.id as string }), 'expired');
  assert.deepEqual(((await smsRows(phone))[0] ?? {}).status, 'expired');
  for (const guess of ['000000', '123456', '999999']) problem(await verify(c.body.challenge, guess), 401, 'unauthenticated');
  // Bilinmeyen ve biçimsiz girişim de aynı yanıt (gövde şeması dışı kod 422 kapıda).
  problem(await verify('A'.repeat(43), '123456'), 401, 'unauthenticated');
  problem(await verify('kısa', '123456'), 401, 'unauthenticated');
  problem(await verify(c.body.challenge, '12345'), 422, 'validation-failed');

  // Numara sayacı (3 / 15 dk): dördüncü istek veritabanına ve SMS'e gitmeden 429.
  const before = (await smsRows(phone)).length;
  const limited = await start(phone);
  problem(limited, 429, 'rate-limited');
  assert.equal(limited.body.limitClass, 'admin-phone-number');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await smsRows(phone)).length, before);
  // Biçim farkı sayacı atlatmaz (aynı E.164).
  problem(await start(`${phone.slice(0, 3)} ${phone.slice(3)}`), 429, 'rate-limited');

  const failed = await events(since, 'auth.admin_phone.failed');
  const reasons = new Set(failed.map((e) => e.reason_code));
  for (const r of ['challenge_finished', 'wrong_code', 'code_limit', 'challenge_expired', 'challenge_unknown']) assert.ok(reasons.has(r), r);
  for (const e of failed) assert.ok(!e.row.includes(phone.slice(3)) && !e.row.includes(codeB), e.row);
});

test('girişim sayacı: aynı challenge ile 10 denemeden sonra 429 ve Retry-After (girişim bitse de)', async () => {
  await roomInWindow();
  const zeynep = createAccount('ph-zeynep', run, PASSWORD);
  const phone = newNumber();
  bindPhone(zeynep, phone);
  const res = await start(phone);
  const code = await deliver(phone);
  for (let i = 1; i <= 10; i++) assert.equal((await verify(res.body.challenge, otherCode(code, i))).status, 401);
  const limited = await verify(res.body.challenge, code);
  problem(limited, 429, 'rate-limited');
  assert.equal(limited.body.limitClass, 'admin-phone-verify-challenge');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

test('numara biçimi ve ülke: biçim dışı 422 /phone format, izinli ülke dışı 422 /phone phone-country; veritabanına gitmez', async () => {
  const bad = await start('0555 000 00 00');
  problem(bad, 422, 'validation-failed');
  assert.deepEqual(bad.body.errors?.map((e) => [e.pointer, e.code]), [['/phone', 'format']]);
  const foreign = await start('+44 7700 900123');
  problem(foreign, 422, 'validation-failed');
  assert.deepEqual(foreign.body.errors?.map((e) => [e.pointer, e.code]), [['/phone', 'phone-country']]);
  assert.equal((await smsRows('+447700900123')).length, 0);
  // Gövde şeması: fazla alan ve çok uzun değer kapıda.
  assert.equal((await call('POST', '/admin/v1/auth/phone/start', browser(), { phone: '+905550000000', username: 'x' })).status, 422);
  assert.equal((await call('POST', '/admin/v1/auth/phone/start', browser(), { phone: '+9'.padEnd(33, '5') })).status, 422);
});

test('Origin: telefon uçları da öteki giriş uçları gibi Origin ister (WEB-03)', async () => {
  for (const [path, body] of [
    ['/admin/v1/auth/phone/start', { phone: newNumber() }],
    ['/admin/v1/auth/phone/verify', { challenge: 'A'.repeat(43), code: '123456' }],
  ] as const) {
    problem(await call<Problem>('POST', path, browser(), body, { origin: null }), 403, 'csrf-failed');
    problem(await call<Problem>('POST', path, browser(), body, { origin: 'https://saldirgan.example' }), 403, 'csrf-failed');
    problem(await call<Problem>('POST', path, browser(), body, { 'sec-fetch-site': 'cross-site' }), 403, 'csrf-failed');
  }
});

test('sağlayıcı hazır değil (SMS_TRANSPORT=none ya da panelde SMS kapalı): satır gönderilmeden failed / provider_missing, gizli yük silinir, iş kalıcı hatayla biter', async () => {
  const ayla = createAccount('ph-ayla', run, PASSWORD);
  const phone = newNumber();
  bindPhone(ayla, phone);
  assert.equal((await start(phone)).status, 202);
  const [row] = await smsRows(phone);
  const none = handler(new DisabledSmsTransport());
  await assert.rejects(
    none.handle({ smsOutboxId: row?.id as string }, { jobId: 'j', attemptsMade: 0, isFinalAttempt: false, signal: new AbortController().signal, deadline: Date.now() + 30_000 }),
    (err: unknown) => (err as { code?: string }).code === 'sms_provider_missing',
  );
  const [closed] = await smsRows(phone);
  assert.deepEqual([closed?.status, closed?.last_error_code, closed?.sealed], ['failed', 'provider_missing', false]);
});

test('IP sayaçları: kod isteği ve doğrulama IP başına sınırlı; 429 ve Retry-After', async () => {
  await roomInWindow();
  await withApp(
    {
      ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-ip-${run}-0123456789`,
      RATE_LIMIT_OVERRIDES: JSON.stringify({
        'admin-auth': [{ limit: 1000, windowSeconds: 60 }],
        'admin-phone-ip': [{ limit: 2, windowSeconds: 60 }],
        'admin-phone-verify-ip': [{ limit: 2, windowSeconds: 60 }],
      }),
    },
    async (h) => {
      for (let i = 0; i < 2; i++) assert.equal((await start(newNumber(), browser(), h)).status, 202);
      const limited = await start(newNumber(), browser(), h);
      problem(limited, 429, 'rate-limited');
      assert.equal(limited.body.limitClass, 'admin-phone-ip');
      assert.ok(Number(limited.headers.get('retry-after')) > 0);
      // Biçim dışı istek de IP bütçesinden harcar (sayaç biçim denetiminden önce).
      assert.equal((await start('x', browser(), h)).status, 429);
      const v = (n: number) => h.call<Problem & { limitClass?: string }>('POST', '/admin/v1/auth/phone/verify', browser(), { challenge: `${'B'.repeat(42)}${n}`, code: '123456' });
      assert.equal((await v(1)).status, 401);
      assert.equal((await v(2)).status, 401);
      const vl = await v(3);
      problem(vl, 429, 'rate-limited');
      assert.equal(vl.body.limitClass, 'admin-phone-verify-ip');
    },
  );
});

test('kapalı kurulum (ADMIN_PHONE_LOGIN=false): giriş yolları phone: false; iki uç 403 phone-disabled; girişim ve SMS yazılmaz', async () => {
  const selin = createAccount('ph-selin', run, PASSWORD);
  const phone = newNumber();
  bindPhone(selin, phone);
  await withApp({ ADMIN_PHONE_LOGIN: 'false' }, async (h) => {
    const methods = await h.call<{ phone: boolean }>('GET', '/admin/v1/auth/methods', null, undefined, { origin: null });
    assert.equal(methods.body.phone, false);
    problem(await start(phone, browser(), h), 403, 'phone-disabled');
    problem(await h.call<Problem>('POST', '/admin/v1/auth/phone/verify', browser(), { challenge: 'A'.repeat(43), code: '123456' }), 403, 'phone-disabled');
  });
  assert.equal((await challengeRows(await adminIdOf(selin.username))).length, 0);
  assert.equal((await smsRows(phone)).length, 0);
});

test('genel saatlik tavan: veritabanından ve SMS den önce, numara ve IP farklı olsa da 429 (RES-01)', async () => {
  await roomInWindow();
  let limited: Awaited<ReturnType<typeof start>> | undefined;
  for (let i = 0; i <= GLOBAL_CEILING; i++) {
    const res = await start(newNumber());
    if (res.status === 429) {
      limited = res;
      break;
    }
    assert.equal(res.status, 202);
  }
  assert.ok(limited, 'genel tavana ulaşılmadı');
  problem(limited, 429, 'rate-limited');
  assert.equal(limited.body.limitClass, 'admin-phone-global');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});
