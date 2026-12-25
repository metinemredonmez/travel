// Doğa uyarıları (WX-02; EXT-01, INP-01, RES-01): EMSC yanıtının doğrulanması, etki kuralı, istek adresi, hata kodları; sıralama; hava
// eşiği ve B planı nedeni (GRP-15); yapılandırma. Sağlayıcı yerine 127.0.0.1 üzerindeki taklit sunucu.
import assert from 'node:assert/strict';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { sourceUrlError } from '../../src/modules/backoffice/catalog/nature-alerts.controller.js';
import { EarthquakeSourceError, earthquakeUrl, fetchEarthquakes, impact, parseEarthquakes } from '../../src/modules/catalog/earthquakes.js';
import { MAX_NATURE_ALERTS, type NatureAlert, sortNatureAlerts } from '../../src/modules/catalog/nature-alerts.js';
import { TEXTS } from '../../src/modules/notifications/notice-text.js';
import type { PollCard } from '../../src/modules/radar/index.js';
import { assess } from '../../src/modules/trips/backup-plans.js';
import { loadWorkerConfig } from '../../src/platform/config.js';
import { weatherBreach } from '../../src/platform/trip-weather.js';

const NOW = new Date('2027-05-10T09:00:00Z');
const quake = (o: Record<string, unknown> = {}) => ({
  type: 'Feature',
  properties: { unid: '20270510_0000051', lat: 40.8, lon: 30.4, mag: 5.84, time: '2027-05-10T07:12:09.4Z', evtype: 'ke', flynn_region: 'WESTERN TURKEY', ...o },
});
const parse = (...features: unknown[]) => parseEarthquakes({ type: 'FeatureCollection', features }, NOW);

test('deprem: doğrulanan alanlar alınır; başlık burada kurulur, sağlayıcının metni taşınmaz', () => {
  assert.deepEqual(parse(quake()), [
    { id: '20270510_0000051', title: '5,8 büyüklüğünde deprem', severity: 'warning', radiusKm: 100, days: 7, lat: 40.8, lon: 30.4, magnitude: 5.8, at: '2027-05-10T07:12:09.400Z' },
  ]);
  assert.deepEqual([4.5, 5.4, 5.5, 6.4, 6.5, 7.8].map((m) => impact(m).severity), ['info', 'info', 'warning', 'warning', 'critical', 'critical']);
  assert.equal(parse(quake(), quake({ mag: 6.6 })).length, 1, 'aynı kimlik bir kez');
  assert.equal(parse(quake(), quake({ mag: 6.6 }))[0]?.severity, 'critical', 'son değer geçerli');
});

test('deprem: bozuk ya da kapsam dışı olay atlanır, gövde biçimi bozuksa hata (INP-01)', () => {
  const bad: Record<string, unknown>[] = [
    { unid: 'a b' }, { unid: 7 }, { unid: 'x'.repeat(65) }, { lat: '40' }, { lat: 34.9 }, { lon: 46 }, { mag: 4.4 }, { mag: null }, { mag: 11 }, { evtype: 'kx' },
    { time: 'dün' }, { time: '2027-05-10T11:00:00Z' }, { time: '2027-05-01T00:00:00Z' }, { time: 1 },
  ];
  for (const o of bad) assert.deepEqual(parse(quake(o)), [], JSON.stringify(o));
  assert.deepEqual(parse(null, 3, {}, { properties: null }), []);
  for (const body of [null, [], {}, { features: 'x' }, { features: Array.from({ length: 201 }, () => quake()) }]) {
    assert.throws(() => parseEarthquakes(body, NOW), (e: unknown) => e instanceof EarthquakeSourceError && e.code === 'bad_response');
  }
});

async function serve(handler: RequestListener): Promise<{ server: Server; url: string }> {
  const server = createServer(handler);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test('istek: sabit yol ve parametreler; 204 boş; yönlendirme, büyük gövde, süre ve hata kodları', async () => {
  const seen: string[] = [];
  let mode = 'ok';
  const { server, url } = await serve((req, res) => {
    seen.push(req.url ?? '');
    if (mode === 'ok') res.setHeader('content-type', 'application/json').end(JSON.stringify({ features: [quake()] }));
    else if (mode === '204') res.writeHead(204).end();
    else if (mode === '500') res.writeHead(500).end('x');
    else if (mode === 'redirect') res.writeHead(302, { location: '/baska' }).end();
    else if (mode === 'html') res.end('<html>');
    else if (mode === 'big') res.end('x'.repeat(600 * 1024));
    else res.write('{'); // yanıt bitmez
  });
  const config = { provider: 'emsc' as const, baseUrl: url };
  const run = (timeoutMs = 2000) => fetchEarthquakes(config, { timeoutMs, now: NOW });
  const code = async (m: string, timeoutMs?: number) => {
    mode = m;
    return run(timeoutMs).then(() => 'ok', (e: unknown) => (e as EarthquakeSourceError).code);
  };
  try {
    assert.equal((await run()).length, 1);
    const sent = new URL(seen[0] ?? '', url);
    assert.equal(sent.pathname, '/fdsnws/event/1/query');
    assert.deepEqual(Object.fromEntries(sent.searchParams), {
      format: 'json', limit: '200', orderby: 'time', minmag: '4.5', minlat: '35.5', maxlat: '42.5', minlon: '25.5', maxlon: '45', start: '2027-05-07T09:00:00',
    });
    mode = '204';
    assert.deepEqual(await run(), []);
    assert.deepEqual([await code('500'), await code('redirect'), await code('html'), await code('big'), await code('slow', 150)], ['http_status', 'network', 'bad_response', 'too_large', 'timeout']);
    assert.ok(!seen.includes('/baska'), 'yönlendirme izlenmez');
  } finally {
    server.closeAllConnections();
    server.close();
  }
  assert.equal(earthquakeUrl({ provider: 'emsc', baseUrl: 'https://www.seismicportal.eu' }, NOW).host, 'www.seismicportal.eu');
});

test('yapılandırma: varsayılan kapalı; yalnız EMSC adresi, yerel taklit yalnız local/ci (EXT-01)', () => {
  const env = {
    EMAIL_SECRET_KEK: 'k'.repeat(32), EMAIL_SECRET_KEK_VERSION: '1', EMAIL_ADDRESS_HMAC_KEY: 'h'.repeat(32), APP_PROFILE: 'local', DATABASE_URL_WORKER: 'postgres://w@127.0.0.1/travel', VALKEY_URL: 'redis://127.0.0.1:6379', APP_PUBLIC_ORIGIN: 'http://127.0.0.1:3000', MAIL_TRANSPORT: 'file', MAIL_FILE_DIR: '/tmp/x', MAIL_FROM: 'a <a@b.invalid>',
  };
  const load = (o: Record<string, string>) => loadWorkerConfig({ ...env, ...o }).earthquakes;
  assert.deepEqual(load({}), { provider: 'disabled', baseUrl: '' });
  assert.deepEqual(load({ EARTHQUAKE_PROVIDER: 'emsc' }), { provider: 'emsc', baseUrl: 'https://www.seismicportal.eu' });
  assert.equal(load({ EARTHQUAKE_PROVIDER: 'emsc', EMSC_BASE_URL: 'http://127.0.0.1:9' }).baseUrl, 'http://127.0.0.1:9');
  assert.throws(() => load({ EARTHQUAKE_PROVIDER: 'afad' }), /Desteklenmeyen/);
  assert.throws(() => load({ EARTHQUAKE_PROVIDER: 'emsc', EMSC_BASE_URL: 'https://example.com' }), /EMSC_BASE_URL/);
});

const alert = (id: string, severity: NatureAlert['severity'], startsOn = '2027-05-01'): NatureAlert => ({
  id, kind: 'forest_ban', severity, title: 'Ormana giriş yasağı', detail: null, startsOn, endsOn: '2027-10-31', source: 'Valilik', sourceUrl: null, magnitude: null, occurredAt: null,
});

test('sıralama: önem, sonra başlangıç; sınırda en önemsizler düşer', () => {
  const list = [alert('c', 'info'), alert('b', 'critical', '2027-05-02'), alert('a', 'critical', '2027-05-01'), alert('d', 'warning')];
  assert.deepEqual(sortNatureAlerts(list).map((x) => x.id), ['a', 'b', 'd', 'c']);
  const many = [...Array.from({ length: 25 }, (_, i) => alert(`i${i}`, 'info')), alert('z', 'critical')];
  assert.deepEqual([sortNatureAlerts(many).length, sortNatureAlerts(many)[0]?.id], [MAX_NATURE_ALERTS, 'z']);
});

test('kaynak bağlantısı: yalnız https, kullanıcı bilgisi yok (WEB-07)', () => {
  assert.equal(sourceUrlError(null), null);
  assert.equal(sourceUrlError('https://www.ogm.gov.tr/duyuru?id=1'), null);
  for (const url of ['http://ogm.gov.tr', 'javascript:alert(1)', 'https://a:b@ogm.gov.tr', 'https://yerel', 'ogm.gov.tr']) assert.equal(sourceUrlError(url)?.pointer, '/sourceUrl', url);
});

test('B planı nedeni: tesis yok, hava, doğa uyarısı; bilgi düzeyi neden sayılmaz; eşik hava uyarısıyla aynı', () => {
  assert.deepEqual([weatherBreach(49.9, 69), weatherBreach(50, 69), weatherBreach(null, 70), weatherBreach(null, null)], [null, { windKmh: 50, precipPct: null }, { windKmh: null, precipPct: 70 }, null]);
  const card = (windKph: number | null, precip: number | null) =>
    ({ snapshot: { weather: { days: [{ date: '2027-05-15', windKph, precipProbabilityPct: precip }, { date: '2027-05-16', windKph: 10, precipProbabilityPct: 10 }] } } }) as unknown as PollCard;
  assert.deepEqual(assess(card(20, 85), true, []), { listed: true, reasons: ['weather'], weatherDays: [{ date: '2027-05-15', windKmh: null, precipPct: 85 }], natureAlerts: [] });
  assert.deepEqual(assess(card(60, 85), false, [alert('a', 'critical')]).reasons, ['place_unlisted', 'weather', 'nature']);
  assert.deepEqual(assess(card(null, null), true, [alert('a', 'info')]).reasons, []);
  assert.deepEqual(assess(null, false, []), { listed: false, reasons: ['place_unlisted'], weatherDays: [], natureAlerts: [] });
});

test('bildirim metni: B planı nedeni ve doğa uyarısı; kaynak yazılır, adres yazılmaz', () => {
  assert.equal(TEXTS.pollOpened('plan'), 'Plan oylaması açıldı. Oyunu ver.');
  assert.equal(TEXTS.pollOpened('plan', 'weather'), 'Plan günlerinde hava bozuyor: aynı günler için B planı oylaması açıldı. Oyunu ver.');
  assert.equal(TEXTS.natureAlert('Ormana giriş yasağı', 'Kırklareli Valiliği', 'Göl Kampı'), 'Göl Kampı: Ormana giriş yasağı. Kaynak: Kırklareli Valiliği. Gitmeden önce resmî duyuruyu kontrol et.');
  assert.ok(TEXTS.natureAlert('x'.repeat(120), 'y'.repeat(200), 'z'.repeat(200)).length <= 280);
});
