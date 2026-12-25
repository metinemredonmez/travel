// Giriş sağlayıcılarının panelden yönetimi uçtan uca (ADM-16 Faz A; 0067; 43-openapi-admin.yaml): yalnız admin rolü
// (AZ-05), yazmalar yeniden doğrulamayla; sır yanıtta, denetim kaydında, güvenlik olayında, hata gövdesinde ve logda yok
// (KEY-01, LOG-02); sürüm çakışması 409; `null` siler, verilmeyen korunur; SMS sağlayıcı değişince eski sırlar gider;
// AAD satıra ve sürüme bağlı; worker yalnız SMS satırını okur ve panelin yazdığı sırla sahte sağlayıcıya gönderir;
// deneme SMS'i yalnız bağlı numaraya ve sınırlı; `auth/methods.phone` panel ayarını izler.
// Gerçek PostgreSQL + Valkey; dış servise gidilmez: SMS sağlayıcısı süreç içi http sunucusu.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { SmsSendHandler } from '../src/modules/notifications/sms-send.handler.js';
import { ConfiguredSmsTransport, NETGSM_OTP_PATH, smsProviderSource } from '../src/modules/notifications/sms-providers.js';
import { SMS_TEST_TEXT } from '../src/modules/notifications/sms-transport.js';
import { loadWorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { type Account, ADMIN_ORIGIN, adminHttp, type Client, createAccount, nextCode, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { testMonitor } from './support/integrations.js';
import { roomInWindow } from './support/rate-window.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const CLI = fileURLToPath(new URL('../src/cli/admin-local.js', import.meta.url));
const BASE = '/admin/v1/integrations/login-providers';
const OIDC_KEYS = [
  'ADMIN_OIDC_ISSUER',
  'ADMIN_OIDC_CLIENT_ID',
  'ADMIN_OIDC_CLIENT_SECRET',
  'ADMIN_OIDC_AUTHORIZATION_ENDPOINT',
  'ADMIN_OIDC_TOKEN_ENDPOINT',
  'ADMIN_OIDC_JWKS_URI',
];
// Test sırları: her biri yanıtta, kayıtta ve logda aranır.
const GOOGLE_SECRET = `GOCSPX-gizli-${run}-google`;
const NETGSM_PASSWORD = `netgsm-gizli-${run}`;
const ILETI_KEY = `a1b2c3d4e5f6${Buffer.from(run).toString('hex')}`;
const ILETI_HASH = `f0e1d2c3b4a5${Buffer.from(run).toString('hex')}`;
const SECRETS = [GOOGLE_SECRET, NETGSM_PASSWORD, ILETI_KEY, ILETI_HASH];
const GOOGLE_ID = '123456789012-abcdefghijklmnop.apps.googleusercontent.com';

let app: NestExpressApplication;
let base = '';
let worker: ReturnType<typeof createDatabase>;
const { call, signIn, csrf } = adminHttp(() => base);
const logs: string[] = [];
const restore: Array<() => void> = [];

// Sahte SMS sağlayıcısı (Netgsm ve İleti Merkezi aynı sunucuda; yol ayırır).
let provider: Server;
let providerBase = '';
const received: Array<{ path: string; auth: string | undefined; body: Record<string, unknown> }> = [];

interface View {
  provider: string;
  enabled: boolean;
  ready: boolean;
  settings: Record<string, string>;
  secrets: Record<string, { set: boolean; hint: string | null }>;
  callbackUrl: string | null;
  domain: string | null;
  version: number;
  updatedBy: { id: string; displayName: string } | null;
}

const resetRows = () =>
  asOwner(
    `UPDATE platform.login_provider SET enabled = false, settings = '{}', secret_ciphertext = NULL, secret_wrapped_dek = NULL,
            secret_key_version = NULL, secret_hints = '{}', version = version + 1, updated_by = NULL, updated_at = NULL`,
  );

function cli(args: string[]): void {
  const out = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, DATABASE_URL_MIGRATOR: testUrls().migrator } });
  assert.equal(out.status, 0, out.stderr);
}

async function adminWith(label: string, roles: string[]): Promise<{ account: Account; client: Client; id: string }> {
  const account = createAccount(label, run, PASSWORD);
  const { client, me } = await signIn(account, PASSWORD);
  for (const role of roles) {
    await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  }
  await csrf(client);
  return { account, client, id: me.id };
}

async function reauth(a: { account: Account; client: Client }): Promise<void> {
  const r = await call<Problem>('POST', '/admin/v1/auth/password/reauth', a.client, { password: PASSWORD, code: await nextCode(a.account) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

const list = async (c: Client) => {
  const r = await call<{ items: View[] } & Problem>('GET', BASE, c);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.items;
};
const get = async (c: Client, p: string): Promise<View> => (await list(c)).find((v) => v.provider === p) as View;
const put = (c: Client, p: string, body: unknown) => call<View & Problem>('PUT', `${BASE}/${p}`, c, body);

function problem(res: { status: number; body: Problem }, status: number, code: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  const schema = res.body.errors === undefined ? (status === 409 ? '#/components/schemas/ConflictProblem' : '#/components/schemas/Problem') : '#/components/schemas/ValidationProblem';
  assert.deepEqual(validate(schema, { ...res.body }), []);
}

function noSecret(text: string, where: string): void {
  for (const s of SECRETS) assert.ok(!text.includes(s), `${where}: sır görünüyor`);
}

const registry = { register: () => undefined } as unknown as JobRegistry;

function captureOutput(): void {
  for (const stream of [process.stdout, process.stderr]) {
    const original = stream.write.bind(stream);
    stream.write = ((chunk: unknown, ...rest: unknown[]) => {
      logs.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8'));
      return (original as (...a: unknown[]) => boolean)(chunk, ...rest);
    });
    restore.push(() => {
      stream.write = original;
    });
  }
}

before(async () => {
  await migrateTestDb();
  useTestEnv();
  for (const key of [...OIDC_KEYS, 'ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES', 'SMS_TRANSPORT', 'SMS_FILE_DIR']) {
    delete process.env[key];
  }
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-lp-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      'admin-auth': [{ limit: 1000, windowSeconds: 60 }],
      'admin-read': [{ limit: 1000, windowSeconds: 60 }],
      'admin-write': [{ limit: 1000, windowSeconds: 60 }],
      'admin-sensitive': [{ limit: 1000, windowSeconds: 60 }],
      'admin-phone-ip': [{ limit: 1000, windowSeconds: 60 }],
      'admin-sms-test': [{ limit: 2, windowSeconds: 3600 }],
    }),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  if (!process.env.DATABASE_URL_WORKER_TEST) throw new Error('DATABASE_URL_WORKER_TEST gerekli');
  worker = createDatabase(process.env.DATABASE_URL_WORKER_TEST, 'worker');
  provider = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
      received.push({ path: req.url ?? '', auth: req.headers.authorization, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(
          req.url === NETGSM_OTP_PATH
            ? { code: '00', jobid: `job${received.length}`, description: 'success' }
            : { response: { status: { code: 200, message: 'ok' }, order: { id: String(received.length) } } },
        ),
      );
    });
  });
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
  providerBase = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  await resetRows();
  captureOutput();
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  for (const r of restore) r();
  await app?.close();
  await worker?.pool.end();
  provider?.closeAllConnections();
  await new Promise<void>((resolve) => (provider ? provider.close(() => resolve()) : resolve()));
  // Kalıcı test veritabanı: sonraki test dosyaları panel ayarı olmadan başlar.
  await resetRows();
});

/** Worker'ın gördüğü SMS ayarı (önbelleksiz, her çağrıda yeni kaynak; app_worker bağlantısı). */
const workerView = () => smsProviderSource(worker.db, loadWorkerConfig({ ...process.env, ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN }).integrationKeys)();

test('yetki: rolsüz ve destek rolü 403; admin rolü üç sağlayıcıyı görür, sır yok; tanımsız sağlayıcı 404', async () => {
  const roleless = await adminWith('lp-rolsuz', []);
  problem(await call<Problem>('GET', BASE, roleless.client), 403, 'forbidden');
  const support = await adminWith('lp-destek', ['support']);
  problem(await call<Problem>('GET', BASE, support.client), 403, 'forbidden');
  await reauth(support);
  problem(await put(support.client, 'google', { version: 1, enabled: false, settings: {} }), 403, 'forbidden');
  const admin = await adminWith('lp-ada', ['admin']);
  const res = await call<{ items: View[] }>('GET', BASE, admin.client);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/LoginProviderList', res.body), []);
  assert.deepEqual(res.body.items.map((v) => [v.provider, v.enabled, v.ready]), [
    ['google', false, false],
    ['apple', false, false],
    ['sms', false, false],
  ]);
  const [google, apple, sms] = res.body.items;
  assert.equal(google?.callbackUrl, `${ADMIN_ORIGIN}/giris/google`);
  assert.equal(apple?.callbackUrl, `${ADMIN_ORIGIN}/admin/v1/auth/apple/callback`);
  assert.equal(apple?.domain, new URL(ADMIN_ORIGIN).host);
  assert.deepEqual(google?.secrets, { clientSecret: { set: false, hint: null } });
  assert.deepEqual(sms?.secrets, {});
  await reauth(admin);
  problem(await put(admin.client, 'facebook', { version: 1, enabled: false, settings: {} }), 404, 'not-found');
});

test('yazma: yeniden doğrulama ve CSRF; sır yanıtta, denetim kaydında ve güvenlik olayında yok; verilmeyen sır korunur, null siler; sürüm çakışması 409', async () => {
  const admin = await adminWith('lp-deniz', ['admin']);
  const google = await get(admin.client, 'google');
  const body = { version: google.version, enabled: true, settings: { clientId: GOOGLE_ID }, secrets: { clientSecret: GOOGLE_SECRET } };
  problem(await put(admin.client, 'google', body), 401, 'reauth-required');
  await reauth(admin);
  problem(await call<Problem>('PUT', `${BASE}/google`, { ...admin.client, csrf: 'x'.repeat(43) }, body), 403, 'csrf-failed');
  const since = (await asOwner<{ now: Date }>('SELECT clock_timestamp() AS now'))[0]?.now as Date;
  const saved = await put(admin.client, 'google', body);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(validate('#/components/schemas/LoginProvider', saved.body), []);
  noSecret(JSON.stringify(saved.body), 'yanıt');
  assert.deepEqual([saved.body.enabled, saved.body.ready, saved.body.version], [true, true, google.version + 1]);
  assert.deepEqual(saved.body.secrets, { clientSecret: { set: true, hint: GOOGLE_SECRET.slice(-4) } });
  assert.equal(saved.body.updatedBy?.id, admin.id);
  // Veritabanında düz metin yok (zarf).
  const [raw] = await asOwner<{ c: Buffer; hints: unknown }>(`SELECT secret_ciphertext AS c, secret_hints AS hints FROM platform.login_provider WHERE provider = 'google'`);
  assert.ok(raw && !raw.c.toString('latin1').includes(GOOGLE_SECRET));
  // Denetim ve güvenlik olayı: yalnız alan adları.
  await sleep(150);
  const audit = await asOwner<{ row: string }>(
    `SELECT row_to_json(a)::text AS row FROM platform.audit_log a WHERE action = 'backoffice.login_provider.update' AND occurred_at >= $1`,
    [since],
  );
  assert.equal(audit.length, 1);
  noSecret(audit[0]?.row ?? '', 'denetim');
  assert.match(audit[0]?.row ?? '', /clientSecret/);
  const events = await asOwner<{ row: string }>(
    `SELECT row_to_json(e)::text AS row FROM platform.security_event e WHERE event_type = 'admin.login_provider.changed' AND occurred_at >= $1`,
    [since],
  );
  assert.ok(events.length >= 1);
  for (const e of events) noSecret(e.row, 'güvenlik olayı');

  // Sır verilmeden kaydetmek eskisini korur; aynı sürümle ikinci yazma 409.
  const keep = await put(admin.client, 'google', { version: saved.body.version, enabled: true, settings: { clientId: GOOGLE_ID, hostedDomain: 'ornek.com.tr' } });
  assert.equal(keep.status, 200, JSON.stringify(keep.body));
  assert.deepEqual(keep.body.secrets, { clientSecret: { set: true, hint: GOOGLE_SECRET.slice(-4) } });
  assert.equal(keep.body.settings.hostedDomain, 'ornek.com.tr');
  problem(await put(admin.client, 'google', { version: saved.body.version, enabled: true, settings: { clientId: GOOGLE_ID } }), 409, 'conflict');
  // null siler; açıkken silinemez (eksik), kapalıyken silinir.
  const missing = await put(admin.client, 'google', { version: keep.body.version, enabled: true, settings: { clientId: GOOGLE_ID }, secrets: { clientSecret: null } });
  problem(missing, 422, 'provider-incomplete');
  assert.deepEqual(missing.body.errors?.map((e) => [e.pointer, e.code]), [['/secrets/clientSecret', 'required']]);
  const cleared = await put(admin.client, 'google', { version: keep.body.version, enabled: false, settings: { clientId: GOOGLE_ID }, secrets: { clientSecret: null } });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.deepEqual([cleared.body.enabled, cleared.body.ready, cleared.body.secrets.clientSecret?.set], [false, false, false]);
});

test('doğrulama: bilinmeyen alan, biçim, boş sır, eksik alan; hata gövdesi değeri taşımaz', async () => {
  const admin = await adminWith('lp-ece', ['admin']);
  await reauth(admin);
  const sms = await get(admin.client, 'sms');
  const unknown = await put(admin.client, 'sms', { version: sms.version, enabled: false, settings: { provider: 'netgsm', region: 'tr' } });
  problem(unknown, 422, 'validation-failed');
  assert.deepEqual(unknown.body.errors?.map((e) => [e.pointer, e.code]), [['/settings/region', 'unknown_field']]);
  const top = await put(admin.client, 'sms', { version: sms.version, enabled: false, settings: {}, extra: true });
  problem(top, 422, 'validation-failed');
  const bad = await put(admin.client, 'sms', {
    version: sms.version,
    enabled: false,
    settings: { provider: 'netgsm', sender: 'BİREZERVE', username: NETGSM_PASSWORD },
    secrets: { password: '' },
  });
  problem(bad, 422, 'validation-failed');
  assert.deepEqual(bad.body.errors?.map((e) => [e.pointer, e.code]), [
    ['/settings/sender', 'pattern'],
    ['/settings/username', 'pattern'],
    ['/secrets/password', 'min_length'],
  ]);
  noSecret(JSON.stringify(bad.body), 'hata gövdesi');
  const incomplete = await put(admin.client, 'sms', { version: sms.version, enabled: true, settings: { provider: 'netgsm', sender: 'BIREZERVE' } });
  problem(incomplete, 422, 'provider-incomplete');
  assert.deepEqual(incomplete.body.errors?.map((e) => e.pointer), ['/settings/username', '/secrets/password']);
  assert.equal((await get(admin.client, 'sms')).version, sms.version, 'reddedilen istek sürümü artırmaz');
});

test('SMS: Netgsm kaydı worker\'a ulaşır (aynı anahtar); İleti Merkezi\'ne geçince eski sır gider; telefon girişi panel ayarını izler; satır kopyası ve eski sürüm açılmaz', async () => {
  const admin = await adminWith('lp-kerem', ['admin']);
  await reauth(admin);
  const methods = async () => (await call<{ phone: boolean }>('GET', '/admin/v1/auth/methods', null, undefined, { origin: null })).body.phone;
  assert.equal(await methods(), false, 'sağlayıcı yokken telefon girişi kapalı');
  problem(await call<Problem>('POST', '/admin/v1/auth/phone/start', null, { phone: '+905550000001' }), 403, 'phone-disabled');
  assert.equal(await workerView(), null);

  const sms = await get(admin.client, 'sms');
  const netgsm = await put(admin.client, 'sms', {
    version: sms.version,
    enabled: true,
    settings: { provider: 'netgsm', sender: 'BIREZERVE', username: '8500000000' },
    secrets: { password: NETGSM_PASSWORD },
  });
  assert.equal(netgsm.status, 200, JSON.stringify(netgsm.body));
  assert.deepEqual(netgsm.body.secrets, { password: { set: true, hint: NETGSM_PASSWORD.slice(-4) } });
  assert.equal(await methods(), true, 'panelde açık ve hazır SMS: telefon girişi görünür');
  assert.deepEqual(await workerView(), { kind: 'netgsm', sender: 'BIREZERVE', username: '8500000000', password: NETGSM_PASSWORD });

  const switched = await put(admin.client, 'sms', {
    version: netgsm.body.version,
    enabled: true,
    settings: { provider: 'iletimerkezi', sender: 'APITEST', username: '' },
    secrets: { apiKey: ILETI_KEY, apiHash: ILETI_HASH },
  });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.deepEqual(Object.keys(switched.body.secrets).sort(), ['apiHash', 'apiKey']);
  assert.deepEqual(switched.body.settings, { provider: 'iletimerkezi', sender: 'APITEST' });
  const [hints] = await asOwner<{ h: Record<string, unknown> }>(`SELECT secret_hints AS h FROM platform.login_provider WHERE provider = 'sms'`);
  assert.deepEqual(Object.keys(hints?.h ?? {}).sort(), ['apiHash', 'apiKey'], 'Netgsm şifresi silindi');
  const view = await workerView();
  assert.deepEqual(view, { kind: 'iletimerkezi', sender: 'APITEST', apiKey: ILETI_KEY, apiHash: ILETI_HASH });

  // worker Google ve Apple satırlarını göremez.
  await assert.rejects(worker.pool.query(`SELECT secret_ciphertext FROM platform.login_provider WHERE provider = 'google'`), /permission denied/);

  // AAD: satırın sürümü elle artarsa (zarf eski sürüme bağlı) worker açamaz, panel de kayıtlı sırrı açamaz (503).
  await asOwner(`UPDATE platform.login_provider SET version = version + 1 WHERE provider = 'sms'`);
  assert.equal(await workerView(), null);
  const bumped = await get(admin.client, 'sms');
  problem(await put(admin.client, 'sms', { version: bumped.version, enabled: true, settings: { provider: 'iletimerkezi', sender: 'APITEST' } }), 503, 'service-unavailable');
  // Başka satıra kopyalanan zarf da açılmaz.
  await asOwner(
    `UPDATE platform.login_provider g SET secret_ciphertext = s.secret_ciphertext, secret_wrapped_dek = s.secret_wrapped_dek,
            secret_key_version = s.secret_key_version, secret_hints = '{"clientSecret": null}', version = g.version + 1
       FROM platform.login_provider s WHERE g.provider = 'google' AND s.provider = 'sms'`,
  );
  const copied = await get(admin.client, 'google');
  problem(await put(admin.client, 'google', { version: copied.version, enabled: true, settings: { clientId: GOOGLE_ID } }), 503, 'service-unavailable');
  // Silme zarfı açmaz: bozuk satır da temizlenir.
  const del = await call<Problem>('DELETE', `${BASE}/google`, admin.client);
  assert.equal(del.status, 204, JSON.stringify(del.body));
  assert.deepEqual((await get(admin.client, 'google')).secrets, { clientSecret: { set: false, hint: null } });
  // Sırları yeniden girmek satırı onarır.
  const fixed = await put(admin.client, 'sms', {
    version: bumped.version,
    enabled: true,
    settings: { provider: 'iletimerkezi', sender: 'APITEST' },
    secrets: { apiKey: ILETI_KEY, apiHash: ILETI_HASH },
  });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.equal((await workerView())?.kind, 'iletimerkezi');

  // Silme: sağlayıcı kapanır, telefon girişi gizlenir.
  const removed = await call<Problem>('DELETE', `${BASE}/sms`, admin.client);
  assert.equal(removed.status, 204);
  const after = await get(admin.client, 'sms');
  assert.deepEqual([after.enabled, after.settings, after.secrets], [false, {}, {}]);
  assert.equal(await methods(), false);
  assert.equal(await workerView(), null);
});

test('deneme SMS\'i: sağlayıcı kapalıysa 422 provider-incomplete (/enabled); numara yoksa 422 phone-missing; bağlı numaraya gider, sahte Netgsm\'e ulaşır; admin başına sınırlı (429)', async () => {
  await roomInWindow();
  const admin = await adminWith('lp-ayla', ['admin']);
  await reauth(admin);
  const test = () => call<{ to: string } & Problem>('POST', `${BASE}/sms/test`, admin.client);
  const off = await test();
  problem(off, 422, 'provider-incomplete');
  assert.ok(off.body.errors?.some((e) => e.pointer === '/enabled'));
  const sms = await get(admin.client, 'sms');
  const on = await put(admin.client, 'sms', {
    version: sms.version,
    enabled: true,
    settings: { provider: 'netgsm', sender: 'BIREZERVE', username: '8500000000' },
    secrets: { password: NETGSM_PASSWORD },
  });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  problem(await test(), 422, 'phone-missing');
  const phone = `+90${5_100_000_000 + (Date.now() % 800_000_000)}`;
  cli(['set-phone', '--username', admin.account.username, '--phone', phone]);
  const since = (await asOwner<{ now: Date }>('SELECT clock_timestamp() AS now'))[0]?.now as Date;
  const sent = await test();
  assert.equal(sent.status, 202, JSON.stringify(sent.body));
  assert.deepEqual(validate('#/components/schemas/SmsTestResult', sent.body), []);
  assert.equal(sent.body.to, `+90 5** *** ** ${phone.slice(-2)}`);
  const [row] = await asOwner<{ id: string; template_code: string; sealed: boolean; to_number: string }>(
    `SELECT id::text, template_code, secret_payload_ciphertext IS NOT NULL AS sealed, to_number FROM notifications.sms_outbox
      WHERE to_number = $1 ORDER BY id DESC LIMIT 1`,
    [phone],
  );
  assert.deepEqual([row?.template_code, row?.sealed], ['admin_provider_test', false]);
  const audit = await asOwner<{ n: number }>(`SELECT count(*)::int AS n FROM platform.audit_log WHERE action = 'backoffice.login_provider.test_sms' AND occurred_at >= $1`, [since]);
  assert.equal(audit[0]?.n, 1);

  // worker: panelin yazdığı ayarla sahte Netgsm'e gönderir (Basic kimlik, 10 haneli numara, ASCII metin).
  const keys = loadWorkerConfig({ ...process.env, ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN });
  const transport = new ConfiguredSmsTransport(smsProviderSource(worker.db, keys.integrationKeys), providerBase);
  const handler = new SmsSendHandler(worker.db, keys.emailKeys, transport, registry, testMonitor());
  received.length = 0;
  assert.equal(await handler.send({ smsOutboxId: row?.id as string }), 'sent');
  assert.equal(received.length, 1);
  assert.equal(received[0]?.path, NETGSM_OTP_PATH);
  assert.equal(Buffer.from((received[0]?.auth ?? '').slice(6), 'base64').toString('utf8'), `8500000000:${NETGSM_PASSWORD}`);
  assert.deepEqual(received[0]?.body, { msgheader: 'BIREZERVE', msg: SMS_TEST_TEXT, no: phone.slice(3) });
  const [done] = await asOwner<{ status: string; provider_message_id: string }>(`SELECT status, provider_message_id FROM notifications.sms_outbox WHERE id = $1`, [row?.id]);
  assert.deepEqual([done?.status, done?.provider_message_id], ['sent', 'netgsm:job1']);

  // Sınır: ikinci istek geçer, üçüncüsü 429 (testte saatte 2).
  assert.equal((await test()).status, 202);
  const limited = await test();
  assert.equal(limited.status, 429, JSON.stringify(limited.body));
  assert.equal((limited.body as Problem & { limitClass?: string }).limitClass, 'admin-sms-test');

  // Yeniden doğrulaması olmayan yeni oturum: 401.
  const fresh = await signIn(admin.account, PASSWORD);
  await csrf(fresh.client);
  problem(await call<Problem>('POST', `${BASE}/sms/test`, fresh.client), 401, 'reauth-required');
  cli(['clear-phone', '--username', admin.account.username]);
});

test('log: hiçbir sır süreç çıktısına yazılmadı', () => {
  noSecret(logs.join(''), 'log');
});
