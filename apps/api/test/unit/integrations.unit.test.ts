// Dış bağlantı durumu (ADM-12; A-16; ARC-05, EXC-01, KEY-01, LOG-02): sürecin bildirdiği bağlantılar, izleyicinin sayımı, durum kuralı ve
// hangi hatanın sağlayıcıya yazıldığı. Kod adlarının panelle eşliği: contract/panel-labels.unit.test.ts.
import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { FAILING_AFTER, failingCount, type IntegrationRow, integrationStatus, type PanelSetting } from '../../src/modules/backoffice/integrations/integration-status.js';
import { isMessageFault } from '../../src/modules/notifications/mail-transport.js';
import { isSmsProviderFault } from '../../src/modules/notifications/sms-transport.js';
import { adminIntegrations, apiIntegrations, workerIntegrations } from '../../src/platform/integration-declarations.js';
import { errorCode, INTEGRATIONS, IntegrationMonitor } from '../../src/platform/integration-monitor.js';
import { exchangeCode, OidcError, type OidcClient } from '../../src/platform/oidc-protocol.js';
import { SECURITY_CATEGORIES, SECURITY_EVENT_TYPES, securityCategory, securityTypesOf } from '../../src/platform/security-event-types.js';

const NOW = new Date('2026-12-25T10:00:00Z');
const ago = (seconds: number): Date => new Date(NOW.getTime() - seconds * 1000);
const row = (o: Partial<IntegrationRow> = {}): IntegrationRow => ({
  integration: 'weather', service: 'api', provider: 'open_meteo', mode: 'live', breaker: 'closed', failures: 0, lastOkAt: null, lastErrorAt: null, lastErrorCode: null, reportedAt: ago(10), ...o,
});
const status = (rows: IntegrationRow[], panel: PanelSetting | null = null) => integrationStatus('weather', rows, panel, NOW);
const failed = (seconds: number, failures: number, code = 'timeout'): Partial<IntegrationRow> => ({ failures, lastErrorAt: ago(seconds), lastErrorCode: code });

test('durum: hiç bildirim yoksa ve bildirim eskidiyse bilinmiyor; çalışıyor denmez (EXC-01)', () => {
  assert.deepEqual(status([]), { integration: 'weather', provider: null, mode: null, state: 'unknown', offReason: null, lastOkAt: null, lastErrorAt: null, lastErrorCode: null, reportedAt: null, processes: [] });
  const stale = status([row({ reportedAt: ago(91), lastOkAt: ago(100) })]);
  assert.deepEqual([stale.state, stale.mode, stale.provider, stale.lastOkAt, stale.processes[0]?.instances], ['unknown', 'live', 'open_meteo', ago(100).toISOString(), 0], 'son bilinen görünür');
  assert.equal(status([row({ reportedAt: ago(90), lastOkAt: ago(100) })]).state, 'ok');
});

test('durum: çağrı yoksa kullanılmadı, tek hata durumu değiştirmez, arka arkaya hata ve hiç başarı olmaması değiştirir', () => {
  assert.equal(status([row()]).state, 'idle');
  assert.equal(status([row({ lastOkAt: ago(50) })]).state, 'ok');
  assert.equal(status([row({ lastOkAt: ago(50), ...failed(20, FAILING_AFTER - 1) })]).state, 'ok');
  const bad = status([row({ lastOkAt: ago(50), ...failed(20, FAILING_AFTER) })]);
  assert.deepEqual([bad.state, bad.lastErrorCode], ['failing', 'timeout']);
  assert.equal(status([row({ lastOkAt: ago(10), ...failed(20, 0) })]).state, 'ok', 'düzelen bağlantı');
  assert.equal(status([row(failed(20, 1))]).state, 'failing', 'hiç başarı yok');
  assert.equal(status([row({ breaker: 'open', lastOkAt: ago(50), ...failed(20, 5) })]).state, 'down');
  assert.equal(status([row({ breaker: 'half_open', lastOkAt: ago(50), ...failed(20, 1) })]).state, 'ok');
});

test('durum: kopyalar ve süreçler birleşir; eski kopyanın kesicisi sayılmaz, eski sağlayıcının sonucu taşınmaz', () => {
  const two = status([row({ breaker: 'open', failures: 5 }), row({ lastOkAt: ago(5) }), row({ service: 'worker', breaker: null, lastOkAt: ago(300) })]);
  assert.equal(two.state, 'down');
  assert.deepEqual(two.processes.map((p) => [p.service, p.instances, p.breaker, p.failures]), [['api', 2, 'open', 5], ['worker', 1, null, 0]]);
  const old = status([row({ reportedAt: ago(500), breaker: 'open', failures: 9 }), row({ lastOkAt: ago(5) })]);
  assert.deepEqual([old.state, old.processes[0]?.instances, old.processes[0]?.breaker], ['ok', 1, 'closed']);
  const changed = status([row({ reportedAt: ago(400), provider: 'eski', ...failed(410, 7) }), row()]);
  assert.deepEqual([changed.state, changed.provider, changed.lastErrorCode], ['idle', 'open_meteo', null]);
  assert.deepEqual([status([row({ mode: 'off', provider: 'none', breaker: null }), row({ service: 'worker', lastOkAt: ago(9), reportedAt: ago(40) })])].map((s) => [s.state, s.mode]), [['ok', 'live']], 'bir süreçte açık olan esas');
});

test('durum: kapalı bağlantının nedeni; panelden ayarlananda açık mı ve hangi sağlayıcı panel satırından (KEY-01)', () => {
  const off = status([row({ mode: 'off', provider: 'none', breaker: null })]);
  assert.deepEqual([off.state, off.mode, off.provider, off.offReason], ['off', 'off', null, 'server']);
  const at = (panel: PanelSetting | null, provider = 'panel') => {
    const s = status([row({ mode: 'panel', provider, breaker: null })], panel);
    return [s.state, s.mode, s.provider, s.offReason];
  };
  const on: PanelSetting = { enabled: true, ready: true, provider: 'netgsm', test: false };
  assert.deepEqual(at(null), ['off', 'off', null, 'panel']);
  assert.deepEqual(at({ ...on, enabled: false }), ['off', 'off', 'netgsm', 'panel']);
  assert.deepEqual(at({ ...on, ready: false }), ['off', 'off', 'netgsm', 'incomplete']);
  assert.deepEqual(at(on), ['idle', 'live', 'netgsm', null]);
  assert.deepEqual(at({ ...on, test: true }), ['idle', 'test', 'netgsm', null]);
  assert.deepEqual(at(on, 'stub'), ['idle', 'test', 'netgsm', null], 'yerel taklit gerçek sayılmaz');
  assert.equal(failingCount([status([]), status([row(failed(20, 3))]), status([row({ breaker: 'open' })]), off]), 2, 'bilinmeyen ve kapalı sayılmaz');
});

test('izleyici: sayım, kesici ve kapalı bağlantı; kod dışında metin tutulmaz (LOG-02)', () => {
  let now = 1000;
  const m = new IntegrationMonitor(null as never, 'worker', [{ integration: 'weather', provider: 'open_meteo', mode: 'live' }, { integration: 'push', provider: 'none', mode: 'off' }], () => now);
  let breaker: 'closed' | 'open' = 'closed';
  m.watch('weather', () => breaker);
  m.watch('push', () => 'open');
  m.fail('weather', 'http-status');
  now = 2000;
  m.settle('weather', 'timeout');
  breaker = 'open';
  m.ok('email'); // bildirilmeyen bağlantı rapora girmez
  assert.deepEqual(m.snapshot(), [
    { integration: 'weather', provider: 'open_meteo', mode: 'live', breaker: 'open', failures: 2, lastOkMs: null, lastErrorMs: 2000, lastErrorCode: 'timeout' },
    { integration: 'push', provider: 'none', mode: 'off', breaker: null, failures: 0, lastOkMs: null, lastErrorMs: null, lastErrorCode: null }]);
  now = 3000;
  m.settle('weather', null);
  assert.deepEqual([m.snapshot()[0]?.failures, m.snapshot()[0]?.lastOkMs, m.snapshot()[0]?.lastErrorCode], [0, 3000, 'timeout']);
  assert.deepEqual(['invalid-input-secret', 'HTTP 500', 'a@b.com', '', 'x'.repeat(61), 'https://api.example.com/?key=1'].map(errorCode), ['invalid_input_secret', 'other', 'other', 'other', 'other', 'other']);
});

test('izleyici: veritabanı yazılamazsa süreç etkilenmez', async () => {
  const m = new IntegrationMonitor({} as never, 'api', [{ integration: 'weather', provider: 'open_meteo', mode: 'live' }]);
  await assert.doesNotReject(m.report());
  await assert.doesNotReject(m.beforeApplicationShutdown());
});

test('bildirilen bağlantılar: her biri en az bir süreçte; yerel taklit ve dosya deneme sayılır; anahtar ve adres çıkmaz (KEY-01)', () => {
  const secret = 'cok-gizli-anahtar';
  const oidc = (tokenEndpoint: string) => ({ tokenEndpoint, clientSecret: secret });
  const api = (o: object = {}) => apiIntegrations({
    weather: { provider: 'open_meteo', baseUrl: 'https://api.open-meteo.com' }, routing: { provider: 'valhalla', baseUrl: 'http://127.0.0.1:8002' },
    captcha: { provider: 'turnstile', verifyUrl: 'https://challenges.cloudflare.com/turnstile/v0/siteverify', secret, siteKeys: null, hostnames: [] },
    oidc: { google: oidc('https://oauth2.googleapis.com/token'), apple: null }, ...o,
  } as unknown as Parameters<typeof apiIntegrations>[0]);
  const worker = (o: object = {}) => workerIntegrations({
    weather: { provider: 'disabled' }, earthquakes: { provider: 'emsc', baseUrl: 'https://www.seismicportal.eu' }, routing: { provider: 'valhalla', baseUrl: 'https://yol.example.com' }, offerProviderTestBaseUrl: null, mail: { transport: 'sendmail' },
    sms: { transport: 'configured', testBaseUrl: null }, push: { transport: 'none' }, iys: { transport: 'file' }, ...o,
  } as unknown as Parameters<typeof workerIntegrations>[0]);
  const admin = adminIntegrations({ oidc: null, socialEndpoints: { google: oidc('https://oauth2.googleapis.com/token'), apple: oidc('http://127.0.0.1:4555/apple/token') } } as unknown as Parameters<typeof adminIntegrations>[0]);
  const flat = (rows: ReturnType<typeof api>) => rows.map((r) => `${r.integration}:${r.provider}:${r.mode}`);
  assert.deepEqual(flat(api()), ['weather:open_meteo:live', 'air_quality:open_meteo:live', 'marine:open_meteo:live', 'routing:valhalla:test', 'captcha:turnstile:live', 'site_google:google:live', 'site_apple:none:off']);
  assert.deepEqual(flat(api({ captcha: { provider: 'disabled' } }))[4], 'captcha:none:off');
  assert.deepEqual(flat(api({ captcha: { provider: 'turnstile', verifyUrl: 'http://127.0.0.1:9/x', secret } }))[4], 'captcha:turnstile:test');
  assert.deepEqual(flat(worker()), ['weather:none:off', 'earthquakes:emsc:live', 'routing:valhalla:live', 'offers:panel:panel', 'email:sendmail:live', 'sms:panel:panel', 'push:none:off', 'iys:file:test']);
  assert.deepEqual(flat(worker({ offerProviderTestBaseUrl: 'http://127.0.0.1:1', mail: { transport: 'file' }, sms: { transport: 'file' } })).slice(3, 6), ['offers:stub:panel', 'email:file:test', 'sms:file:test']);
  assert.deepEqual(flat(worker({ earthquakes: { provider: 'disabled', baseUrl: '' } }))[1], 'earthquakes:none:off');
  assert.deepEqual(flat(worker({ earthquakes: { provider: 'emsc', baseUrl: 'http://127.0.0.1:9' } }))[1], 'earthquakes:emsc:test');
  assert.deepEqual(flat(admin), ['admin_google:panel:panel', 'admin_apple:stub:panel', 'admin_sso:none:off']);
  const everywhere = [...api(), ...worker(), ...admin];
  assert.deepEqual([...new Set(everywhere.map((r) => r.integration))].sort(), [...INTEGRATIONS].sort());
  assert.ok(!JSON.stringify(everywhere).includes(secret) && !JSON.stringify(everywhere).includes('http'));
});

test('hangi hata sağlayıcının: iletinin ya da kişinin verisinden doğan ret bağlantıyı bozuk göstermez', () => {
  assert.deepEqual(['smtp_rcpt_550', 'sendmail_exit_67', 'header_injection', 'address_unsupported'].map(isMessageFault), [true, true, true, true]);
  assert.deepEqual(['smtp_rcpt_451', 'smtp_auth_535', 'smtp_timeout', 'sendmail_exit_75', 'sendmail_missing'].map(isMessageFault), [false, false, false, false, false]);
  assert.deepEqual(['provider_missing', 'invalid_message_id', 'netgsm_number_unsupported', 'netgsm_50'].map(isSmsProviderFault), [false, false, false, false]);
  assert.deepEqual(['timeout', 'network', 'netgsm_30', 'iletimerkezi_401', 'netgsm_http_503'].map(isSmsProviderFault), [true, true, true, true, true]);
});

test('kod değişimi: ayar ve sağlayıcı hatası sayılır, kişinin gönderdiği bozuk kod sayılmaz; yanıttaki serbest kod kayda geçmez', async () => {
  let handler: RequestListener = (_req, res) => res.end();
  const server = createServer((req, res) => handler(req, res));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const client: OidcClient = { name: 'google', clientId: 'x', secret: { kind: 'static', value: 'y' }, authorizationEndpoint: `${origin}/auth`, tokenEndpoint: `${origin}/token`, jwksUri: `${origin}/jwks`, issuers: [origin] };
  const fault = async (code: number, body: string, type = 'application/json'): Promise<[string, string | null]> => {
    handler = (_req, res) => res.writeHead(code, { 'content-type': type }).end(body);
    const err = await exchangeCode(client, { code: 'c', redirectUri: 'https://x.example/geri', nowSec: 1 }).then(() => null, (e: unknown) => e);
    assert.ok(err instanceof OidcError, `${String(code)} ${body}`);
    return [err.reason, err.fault];
  };
  try {
    assert.deepEqual(await fault(400, '{"error":"invalid_grant"}'), ['token_exchange', null]);
    assert.deepEqual(await fault(400, '{"error":"uydurma_kod"}'), ['token_exchange', null]);
    assert.deepEqual(await fault(401, '{"error":"invalid_client"}'), ['token_exchange', 'invalid_client']);
    assert.deepEqual(await fault(400, '{"error":"redirect_uri_mismatch"}'), ['token_exchange', 'redirect_uri_mismatch']);
    assert.deepEqual(await fault(503, 'bakım', 'text/plain'), ['token_exchange', 'http_503']);
    assert.deepEqual(await fault(429, ''), ['token_exchange', 'http_429']);
    assert.deepEqual(await fault(200, 'x', 'text/html'), ['token_response', 'bad_response']);
    assert.deepEqual(await fault(200, '{}'), ['token_response', 'bad_response']);
  } finally {
    await new Promise((done) => server.close(done));
  }
  const down = await exchangeCode(client, { code: 'c', redirectUri: 'https://x.example/geri', nowSec: 1 }).then(() => null, (e: unknown) => e);
  assert.ok(down instanceof OidcError && down.fault === 'network');
});

test('güvenlik olayları: her tür tek grupta, ad biçimi tablonun kabul ettiği; bilinmeyen tür "other" (LOG-01)', () => {
  const types = Object.keys(SECURITY_EVENT_TYPES);
  for (const t of types) assert.match(t, /^[a-z_]+(\.[a-z_]+)+$/);
  assert.deepEqual(SECURITY_CATEGORIES.flatMap(securityTypesOf).sort(), [...types].sort());
  assert.deepEqual([securityCategory('ledger.payout_info.viewed'), securityCategory('support.user.unmasked'), securityCategory('eski.kayit'), securityCategory('constructor')], ['payout', 'unmask', 'other', 'other']);
});
