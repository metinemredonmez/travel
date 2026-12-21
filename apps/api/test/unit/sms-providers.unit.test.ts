// SMS sağlayıcıları (ADM-16 Faz A; 0067): Netgsm OTP ve İleti Merkezi istek biçimi, hata kodlarının kalıcı / geçici
// ayrımı, zaman aşımı, yönlendirme, büyük yanıt; worker yapılandırması (varsayılan taşıyıcı, sahte adresin yalnız
// local/ci'de olması, entegrasyon anahtarı). Dış servise gidilmez: sağlayıcılar süreç içi http sunucusu.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import {
  ConfiguredSmsTransport,
  createSmsTransport,
  ILETIMERKEZI_SEND_PATH,
  NETGSM_OTP_PATH,
  sendIletimerkezi,
  sendNetgsm,
  type SmsProviderConfig,
} from '../../src/modules/notifications/sms-providers.js';
import { SMS_TEST_TEXT, SmsTransportError } from '../../src/modules/notifications/sms-transport.js';
import { loadWorkerConfig } from '../../src/platform/config.js';
import { productionSecrets, productionUrls, useTestEnv } from '../support/env.js';

interface Seen {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: unknown;
}

type Reply = (res: ServerResponse) => void;
const json = (status: number, body: unknown): Reply => (res) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

let server: Server;
let base = '';
const seen: Seen[] = [];
let reply: Reply = json(200, {});

before(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      seen.push({ method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: text === '' ? null : (JSON.parse(text) as unknown) });
      reply(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const NETGSM: Extract<SmsProviderConfig, { kind: 'netgsm' }> = { kind: 'netgsm', sender: 'BIREZERVE', username: '8500000000', password: 'api-kullanici-sifresi' };
const ILETI: Extract<SmsProviderConfig, { kind: 'iletimerkezi' }> = { kind: 'iletimerkezi', sender: 'APITEST', apiKey: 'a1b2c3d4e5f60718', apiHash: 'f0e1d2c3b4a59687' };
const MESSAGE = { id: '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10', to: '+905551234567', text: SMS_TEST_TEXT };

async function failure(p: Promise<unknown>): Promise<{ code: string; permanent: boolean }> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof SmsTransportError, String(err));
    // Hata kodu sır, numara ya da metin içermez.
    for (const s of [NETGSM.password, ILETI.apiKey, ILETI.apiHash, '5551234567', 'deneme']) assert.ok(!err.code.includes(s), err.code);
    return { code: err.code, permanent: err.permanent };
  }
  assert.fail('hata bekleniyordu');
}

test('Netgsm OTP: POST /sms/rest/v2/otp, Basic kimlik (abone numarası : şifre), gövde {msgheader, msg, no}; no ülke kodu olmadan 10 hane', async () => {
  seen.length = 0;
  reply = json(200, { jobid: '17377215342605050417149344', code: '00', description: 'success' });
  const out = await sendNetgsm(base, NETGSM, MESSAGE);
  assert.deepEqual(out, { providerMessageId: 'netgsm:17377215342605050417149344', duplicate: false });
  const [req] = seen;
  assert.ok(req);
  assert.equal(req.method, 'POST');
  assert.equal(req.path, NETGSM_OTP_PATH);
  assert.equal(req.headers['content-type'], 'application/json');
  const auth = String(req.headers.authorization ?? '');
  assert.ok(auth.startsWith('Basic '));
  assert.equal(Buffer.from(auth.slice(6), 'base64').toString('utf8'), '8500000000:api-kullanici-sifresi');
  assert.deepEqual(req.body, { msgheader: 'BIREZERVE', msg: SMS_TEST_TEXT, no: '5551234567' });
});

test('Netgsm hata kodları: kimlik, başlık, numara, paket ve parametre kalıcı; 100 (sistem hatası) ve bilinmeyen kod geçici; yurt dışı numara hiç gönderilmez', async () => {
  for (const code of ['20', '30', '40', '41', '50', '51', '52', '60', '70']) {
    reply = json(200, { code, description: 'x' });
    assert.deepEqual(await failure(sendNetgsm(base, NETGSM, MESSAGE)), { code: `netgsm_${code}`, permanent: true }, code);
  }
  reply = json(200, { code: '100', description: 'system error' });
  assert.deepEqual(await failure(sendNetgsm(base, NETGSM, MESSAGE)), { code: 'netgsm_100', permanent: false });
  reply = json(200, { code: '85', description: 'x' });
  assert.deepEqual(await failure(sendNetgsm(base, NETGSM, MESSAGE)), { code: 'netgsm_85', permanent: false });
  seen.length = 0;
  assert.deepEqual(await failure(sendNetgsm(base, NETGSM, { ...MESSAGE, to: '+447700900123' })), { code: 'netgsm_number_unsupported', permanent: true });
  assert.deepEqual(await failure(sendNetgsm(base, NETGSM, { ...MESSAGE, to: '+902125550000' })), { code: 'netgsm_number_unsupported', permanent: true });
  assert.equal(seen.length, 0, 'desteklenmeyen numara için istek yok');
});

test('İleti Merkezi: POST /v1/send-sms/json; kimlik gövdede, iys "0", alıcı receipents.number[] 90 ile', async () => {
  seen.length = 0;
  reply = json(200, { response: { status: { code: 200, message: 'İşlem başarılı' }, order: { id: '312891245' } } });
  const out = await sendIletimerkezi(base, ILETI, MESSAGE);
  assert.deepEqual(out, { providerMessageId: 'iletimerkezi:312891245', duplicate: false });
  const [req] = seen;
  assert.ok(req);
  assert.equal(req.method, 'POST');
  assert.equal(req.path, ILETIMERKEZI_SEND_PATH);
  assert.equal(req.headers.authorization, undefined);
  assert.deepEqual(req.body, {
    request: {
      authentication: { key: ILETI.apiKey, hash: ILETI.apiHash },
      order: { sender: 'APITEST', iys: '0', message: { text: SMS_TEST_TEXT, receipents: { number: ['905551234567'] } } },
    },
  });
});

test('İleti Merkezi hata kodları: 4xx ve 450–475 kalıcı, 5xx geçici', async () => {
  for (const code of [400, 401, 402, 404, 422, 450, 452, 460, 466, 470, 475]) {
    reply = json(code < 450 ? code : 200, { response: { status: { code, message: 'x' } } });
    assert.deepEqual(await failure(sendIletimerkezi(base, ILETI, MESSAGE)), { code: `iletimerkezi_${code}`, permanent: true }, String(code));
  }
  reply = json(503, { response: { status: { code: 503, message: 'x' } } });
  assert.deepEqual(await failure(sendIletimerkezi(base, ILETI, MESSAGE)), { code: 'iletimerkezi_503', permanent: false });
});

test('HTTP düzeyi: gövdesiz 5xx ve 429 geçici, 4xx kalıcı; okunamayan 2xx geçici; yönlendirme izlenmez; 64 KB üstü yanıt okunmaz', async () => {
  const text = (status: number, body: string): Reply => (res) => {
    res.writeHead(status, { 'content-type': 'text/html' });
    res.end(body);
  };
  reply = text(500, '<html>');
  assert.deepEqual(await failure(sendNetgsm(base, NETGSM, MESSAGE)), { code: 'netgsm_http_500', permanent: false });
  reply = text(429, '');
  assert.deepEqual(await failure(sendNetgsm(base, NETGSM, MESSAGE)), { code: 'netgsm_http_429', permanent: false });
  reply = text(401, '<html>');
  assert.deepEqual(await failure(sendIletimerkezi(base, ILETI, MESSAGE)), { code: 'iletimerkezi_http_401', permanent: true });
  reply = text(200, 'tamam');
  assert.deepEqual(await failure(sendNetgsm(base, NETGSM, MESSAGE)), { code: 'netgsm_bad_response', permanent: false });
  reply = (res) => {
    res.writeHead(302, { location: 'http://127.0.0.1:1/baska' });
    res.end();
  };
  assert.deepEqual(await failure(sendNetgsm(base, NETGSM, MESSAGE)), { code: 'network', permanent: false });
  reply = json(200, { code: '00', jobid: '1', pad: 'x'.repeat(70_000) });
  assert.deepEqual(await failure(sendNetgsm(base, NETGSM, MESSAGE)), { code: 'netgsm_bad_response', permanent: false });
});

test('zaman aşımı: yanıt gelmezse istek kesilir, geçici `timeout`', async () => {
  reply = () => undefined;
  const started = Date.now();
  assert.deepEqual(await failure(sendNetgsm(base, NETGSM, MESSAGE, 200)), { code: 'timeout', permanent: false });
  assert.ok(Date.now() - started < 5_000);
  server.closeAllConnections();
});

test('panelden ayarlı taşıyıcı: ayar yoksa hazır değil ve gönderim kalıcı provider_missing; ayar varsa seçili sağlayıcıya, sahte taban adresine gider', async () => {
  let cfg: SmsProviderConfig | null = null;
  const transport = new ConfiguredSmsTransport(() => Promise.resolve(cfg), base);
  assert.equal(await transport.ready(), false);
  assert.deepEqual(await failure(transport.send(MESSAGE)), { code: 'provider_missing', permanent: true });
  cfg = ILETI;
  assert.equal(await transport.ready(), true);
  seen.length = 0;
  reply = json(200, { response: { status: { code: 200, message: 'ok' }, order: { id: '9' } } });
  assert.equal((await transport.send(MESSAGE)).providerMessageId, 'iletimerkezi:9');
  assert.equal(seen[0]?.path, ILETIMERKEZI_SEND_PATH);
});

test('worker yapılandırması: local/ci varsayılanı none, staging/prod configured; sahte sağlayıcı adresi yalnız local/ci ve yalnız loopback origin; file yalnız local/ci', () => {
  useTestEnv();
  const env: NodeJS.ProcessEnv = { ...process.env, SMS_TRANSPORT: undefined, SMS_FILE_DIR: undefined };
  assert.deepEqual(loadWorkerConfig(env).sms, { transport: 'none' });
  assert.deepEqual(loadWorkerConfig({ ...env, SMS_TRANSPORT: 'configured' }).sms, { transport: 'configured', testBaseUrl: null });
  assert.deepEqual(loadWorkerConfig({ ...env, SMS_TRANSPORT: 'configured', SMS_PROVIDER_TEST_BASE_URL: 'http://127.0.0.1:3199' }).sms, {
    transport: 'configured',
    testBaseUrl: 'http://127.0.0.1:3199',
  });
  for (const bad of ['http://10.0.0.5:3199', 'https://api.netgsm.com.tr', 'http://127.0.0.1:3199/sms', 'yerel']) {
    assert.throws(() => loadWorkerConfig({ ...env, SMS_TRANSPORT: 'configured', SMS_PROVIDER_TEST_BASE_URL: bad }), /SMS_PROVIDER_TEST_BASE_URL/, bad);
  }
  assert.throws(() => loadWorkerConfig({ ...env, SMS_TRANSPORT: 'netgsm' }), /SMS_TRANSPORT/);
  const prod: NodeJS.ProcessEnv = {
    ...env,
    ...productionSecrets(),
    ...productionUrls(),
    APP_PROFILE: 'prod',
    WEB_ORIGINS: 'https://ornek.app',
    APP_PUBLIC_ORIGIN: 'https://ornek.app',
    MAIL_TRANSPORT: 'sendmail',
    MAIL_FROM: 'birezerve <no-reply@ornek.app>',
    // Yalnız local/ci'de izinli test ayarları.
    OUTBOX_POLL_MS: undefined,
    WORKER_RETRY_BASE_MS: undefined,
  };
  const worker = loadWorkerConfig(prod);
  assert.deepEqual(worker.sms, { transport: 'configured', testBaseUrl: null });
  assert.equal(worker.integrationKeys?.kekVersion, 1);
  assert.throws(() => loadWorkerConfig({ ...prod, SMS_PROVIDER_TEST_BASE_URL: 'http://127.0.0.1:3199' }), /local\/ci/);
  assert.throws(() => loadWorkerConfig({ ...prod, SMS_TRANSPORT: 'file', SMS_FILE_DIR: '/tmp/x' }), /local\/ci/);
  assert.throws(() => loadWorkerConfig({ ...prod, INTEGRATION_SECRET_KEK: 'test-only-integration-secret-kek-0123456789' }), /INTEGRATION_SECRET_KEK/);
});

test('entegrasyon anahtarı: isteğe bağlı; yarım ayar süreci durdurur; en az 32 karakter; başka sırla aynı olamaz', () => {
  useTestEnv();
  const env: NodeJS.ProcessEnv = { ...process.env, SMS_TRANSPORT: undefined, SMS_FILE_DIR: undefined };
  assert.equal(loadWorkerConfig({ ...env, INTEGRATION_SECRET_KEK: undefined, INTEGRATION_SECRET_KEK_VERSION: undefined }).integrationKeys, null);
  assert.throws(() => loadWorkerConfig({ ...env, INTEGRATION_SECRET_KEK_VERSION: undefined }), /yarım/);
  assert.throws(() => loadWorkerConfig({ ...env, INTEGRATION_SECRET_KEK: undefined }), /yarım/);
  assert.throws(() => loadWorkerConfig({ ...env, INTEGRATION_SECRET_KEK: 'kisa' }), /INTEGRATION_SECRET_KEK/);
  assert.throws(() => loadWorkerConfig({ ...env, INTEGRATION_SECRET_KEK_VERSION: '0' }), /INTEGRATION_SECRET_KEK_VERSION/);
  assert.throws(() => loadWorkerConfig({ ...env, INTEGRATION_SECRET_KEK: env.EMAIL_SECRET_KEK }), /aynı olamaz|INTEGRATION_SECRET_KEK/);
  // Taşıyıcı: ayar yoksa (veritabanı okunmadan) none taşıyıcısı.
  const never = new Proxy({}, { get: (_t, name) => () => assert.fail(`beklenmeyen çağrı: ${String(name)}`) });
  assert.ok(!(createSmsTransport({ sms: { transport: 'none' }, integrationKeys: null }, never as never) instanceof ConfiguredSmsTransport));
});
