// Rotalamanın saf parçaları (GEO-02; RAD-05, PRD §4.7, 40 §10.2): yapılandırma kuralları, matris isteği ve
// yanıtının doğrulanması, parçalama, yaklaşık süre, eşzamanlılık kapısı.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APPROX_SPEED_KMH, approxTravel, DETOUR_FACTOR, haversineM, MATRIX_MAX_CROW_M } from '../../src/modules/geo/approx.js';
import { ConcurrencyGate } from '../../src/modules/geo/gate.js';
import { reachCircle } from '../../src/modules/geo/reach.js';
import {
  isochroneBody,
  type LatLon,
  MAX_MATRIX_PAIRS,
  type MatrixOutcome,
  matrixBody,
  parseIsochrone,
  parseMatrix,
  RoutingProviderError,
  type SolveStats,
  solveMatrix,
  targetChunks,
} from '../../src/modules/geo/valhalla.js';
import { loadConfig, loadWorkerConfig } from '../../src/platform/config.js';
import { productionUrls } from '../support/env.js';

const API_ENV = {
  APP_PROFILE: 'local',
  DATABASE_URL_API: 'x',
  VALKEY_URL: 'redis://x',
  RATE_LIMIT_KEY: 'x'.repeat(32),
  CSRF_KEY: 'c'.repeat(32),
  IDENTITY_PEPPER: 'p'.repeat(32),
  CURSOR_KEY: 'u'.repeat(32),
  REDIRECT_KEY: 'r'.repeat(32),
  WEB_ORIGINS: 'http://127.0.0.1:3000',
  APP_PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
  PRIVACY_NOTICE_VERSION: 'v1',
  EMAIL_SECRET_KEK: 'k'.repeat(32),
  EMAIL_SECRET_KEK_VERSION: '1',
  EMAIL_ADDRESS_HMAC_KEY: 'h'.repeat(32),
  PAYOUT_KEK: 'i'.repeat(32),
  PAYOUT_KEK_VERSION: '1',
};

const KADIKOY = { lat: 40.99, lon: 29.03 };
const SAPANCA = { lat: 40.688, lon: 30.305 };

test('yapılandırma: varsayılan kapalı; local/ci yalnız loopback; staging/prod açık seçim ve https', () => {
  const routing = (env: Record<string, string>) => loadConfig({ ...API_ENV, ...env }).routing;
  assert.deepEqual(routing({}), { provider: 'disabled', baseUrl: '' });
  assert.deepEqual(routing({ ROUTING_PROVIDER: 'disabled', VALHALLA_BASE_URL: 'http://127.0.0.1:8002' }), { provider: 'disabled', baseUrl: '' });
  assert.deepEqual(routing({ ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: 'http://127.0.0.1:8002' }), {
    provider: 'valhalla',
    baseUrl: 'http://127.0.0.1:8002',
  });
  assert.throws(() => routing({ ROUTING_PROVIDER: 'osrm' }), /Desteklenmeyen ROUTING_PROVIDER/);
  assert.throws(() => routing({ ROUTING_PROVIDER: 'valhalla' }), /VALHALLA_BASE_URL/);
  // Yerelde dış adres yok (SSRF/EXT-01): motor bizim altyapımızda.
  assert.throws(() => routing({ ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: 'https://valhalla.example' }), /yalnız yerel adres/);
  assert.throws(() => routing({ ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: 'http://169.254.169.254' }), /yalnız yerel adres/);
  // Yol, sorgu ve kimlik bilgisi taşıyan adres origin değildir.
  assert.throws(() => routing({ ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: 'http://127.0.0.1:8002/route' }), /Origin yol/);
  assert.throws(() => routing({ ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: 'http://u:p@127.0.0.1:8002' }), /Origin yol/);
  const ci = (env: Record<string, string>) => loadConfig({ ...API_ENV, APP_PROFILE: 'ci', ...env }).routing;
  assert.throws(() => ci({ ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: 'http://10.0.0.5:8002' }), /yalnız yerel adres/);
  const prod = { ...API_ENV, ...productionUrls(), APP_PROFILE: 'prod', WEB_ORIGINS: 'https://ornek.app', APP_PUBLIC_ORIGIN: 'https://ornek.app', WEATHER_PROVIDER: 'disabled' };
  assert.throws(() => loadConfig(prod), /ROUTING_PROVIDER/);
  assert.equal(loadConfig({ ...prod, ROUTING_PROVIDER: 'disabled' }).routing.provider, 'disabled');
  assert.throws(() => loadConfig({ ...prod, ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: 'http://routing.internal:8002' }), /https/);
  assert.equal(
    loadConfig({ ...prod, ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: 'https://routing.internal' }).routing.baseUrl,
    'https://routing.internal',
  );
  // worker aynı kuralla.
  const worker = {
    APP_PROFILE: 'local',
    DATABASE_URL_WORKER: 'w',
    VALKEY_URL: 'redis://x',
    APP_PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
    MAIL_TRANSPORT: 'file',
    MAIL_FILE_DIR: '/tmp/x',
    MAIL_FROM: 'a <a@b.invalid>',
    EMAIL_SECRET_KEK: 'k'.repeat(32),
    EMAIL_SECRET_KEK_VERSION: '1',
    EMAIL_ADDRESS_HMAC_KEY: 'h'.repeat(32),
    PAYOUT_KEK: 'i'.repeat(32),
    PAYOUT_KEK_VERSION: '1',
  };
  assert.equal(loadWorkerConfig({ ...worker, ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: 'http://127.0.0.1:8002' }).routing.provider, 'valhalla');
  assert.throws(() => loadWorkerConfig({ ...worker, ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: 'https://x.example' }), /yalnız yerel/);
});

test('matris isteği: sabit alanlar, auto profili, trafiksiz (date_time yok), koordinat 6 basamak, çift sınırı', () => {
  const body = JSON.parse(matrixBody([{ lat: 40.9912345678, lon: 29.0301 }], [SAPANCA])) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), ['costing', 'sources', 'targets', 'units']);
  assert.equal(body.costing, 'auto');
  assert.equal(body.units, 'kilometers');
  assert.deepEqual(body.sources, [{ lat: 40.991235, lon: 29.0301 }]);
  assert.throws(() => matrixBody([], [SAPANCA]), RangeError);
  assert.throws(() => matrixBody([KADIKOY], [{ lat: Number.NaN, lon: 30 }]), RangeError);
  assert.throws(() => matrixBody([KADIKOY], [{ lat: 91, lon: 30 }]), RangeError);
  const many = Array.from({ length: MAX_MATRIX_PAIRS + 1 }, () => SAPANCA);
  assert.throws(() => matrixBody([KADIKOY], many), /çift sınırı/);
  assert.doesNotThrow(() => matrixBody([KADIKOY], many.slice(1)));
});

test('matris yanıtı: süre saniye, mesafe metre; bağlantısız çift null; biçim dışı her şey bad_response', () => {
  const ok = {
    sources_to_targets: [
      [
        { from_index: 0, to_index: 0, time: 5700.4, distance: 140.25 },
        { from_index: 0, to_index: 1, time: null, distance: null },
      ],
    ],
    units: 'kilometers',
  };
  assert.deepEqual(parseMatrix(ok, 1, 2), [
    [
      { durationS: 5700, distanceM: 140250 },
      { durationS: null, distanceM: null },
    ],
  ]);
  // Alanı hiç olmayan çift de bağlantısız sayılır.
  assert.deepEqual(parseMatrix({ sources_to_targets: [[{ from_index: 0, to_index: 0 }]] }, 1, 1), [[{ durationS: null, distanceM: null }]]);
  const bad = (body: unknown, s = 1, t = 2) =>
    assert.throws(
      () => parseMatrix(body, s, t),
      (e: unknown) => e instanceof RoutingProviderError && e.code === 'bad_response',
    );
  bad(null);
  bad([]);
  bad({ ...ok, units: 'miles' });
  bad(ok, 2, 2);
  bad(ok, 1, 3);
  const row = (cells: unknown[]) => ({ sources_to_targets: [cells] });
  bad(row([{ from_index: 0, to_index: 1, time: 1, distance: 1 }, { from_index: 0, to_index: 0, time: 1, distance: 1 }]));
  bad(row([{ from_index: 0, to_index: 0, time: -1, distance: 1 }, { from_index: 0, to_index: 1, time: 1, distance: 1 }]));
  bad(row([{ from_index: 0, to_index: 0, time: 1, distance: null }, { from_index: 0, to_index: 1, time: 1, distance: 1 }]));
  bad(row([{ from_index: 0, to_index: 0, time: '1', distance: 1 }, { from_index: 0, to_index: 1, time: 1, distance: 1 }]));
  bad(row([{ from_index: 0, to_index: 0, time: 172_801, distance: 1 }, { from_index: 0, to_index: 1, time: 1, distance: 1 }]));
  bad(row([{ from_index: 0, to_index: 0, time: 1, distance: 3001 }, { from_index: 0, to_index: 1, time: 1, distance: 1 }]));
  bad(row([{ from_index: 0, to_index: 0, time: Number.POSITIVE_INFINITY, distance: 1 }, null]));
});

test('M×N parçalama: her istekte bütün kaynaklar, hedefler ⌊2.500 / M⌋ parçada; sıra korunur', () => {
  const targets = Array.from({ length: 300 }, (_, i) => i);
  assert.deepEqual(targetChunks(1, targets), [targets]);
  const group = targetChunks(24, targets);
  assert.deepEqual(
    group.map((c) => c.length),
    [104, 104, 92],
  );
  assert.deepEqual(group.flat(), targets);
  for (const c of group) assert.ok(c.length * 24 <= MAX_MATRIX_PAIRS);
  assert.deepEqual(targetChunks(3, []), []);
  // Arama yolu küçük paralel parçalar kullanır: parça boyu çift sınırının altında kalır.
  assert.deepEqual(
    targetChunks(1, targets, 30).map((c) => c.length),
    [30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  );
  assert.deepEqual(
    targetChunks(100, targets, 30).map((c) => c.length),
    [25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25],
  );
  assert.throws(() => targetChunks(1, targets, 0), RangeError);
  assert.throws(() => targetChunks(0, targets), RangeError);
  assert.throws(() => targetChunks(MAX_MATRIX_PAIRS + 1, targets), RangeError);
});

test('yaklaşık süre: kuş uçuşu × dolambaç / ortalama hız; matris sınırı PRD kaba filtresiyle aynı', () => {
  const crow = haversineM(KADIKOY, SAPANCA);
  assert.ok(crow > 105_000 && crow < 115_000, `Kadıköy–Sapanca kuş uçuşu ${crow}`);
  const a = approxTravel(KADIKOY, SAPANCA);
  assert.equal(a.distanceM, Math.round(crow * DETOUR_FACTOR));
  assert.equal(a.durationS, Math.round((a.distanceM / 1000 / APPROX_SPEED_KMH) * 3600));
  assert.deepEqual(approxTravel(SAPANCA, SAPANCA), { durationS: 0, distanceM: 0 });
  assert.equal(MATRIX_MAX_CROW_M, 240 * 1_600);
});

test('eşzamanlılık kapısı: sınır kadar geçiş, sınırlı kuyruk, süre dolunca null, bırakma sırayla devreder', async () => {
  const gate = new ConcurrencyGate(2, 1);
  const r1 = await gate.acquire(0);
  const r2 = await gate.acquire(0);
  assert.ok(r1 && r2);
  assert.equal(gate.inFlight, 2);
  // Bekleme süresi 0: kuyruğa girmeden reddedilir.
  assert.equal(await gate.acquire(0), null);
  const waiting = gate.acquire(1_000);
  // Kuyruk dolu (1): üçüncü bekleyen hemen null.
  assert.equal(await gate.acquire(1_000), null);
  r1();
  r1(); // ikinci bırakma etkisiz
  const r3 = await waiting;
  assert.ok(r3);
  assert.equal(gate.inFlight, 2);
  const timedOut = await gate.acquire(20);
  assert.equal(timedOut, null);
  assert.equal(gate.queued, 0);
  r2();
  r3();
  assert.equal(gate.inFlight, 0);
  assert.throws(() => new ConcurrencyGate(0, 1), RangeError);
});

// Gerçek motorda tek kötü konum bütün isteği 170 ile düşürür (3.9.3, 13.12.2026). Sahte çağrı aynısını yapar.
function fakeEngine(bad: Set<number>, fail?: (n: number) => MatrixOutcome | undefined) {
  const calls: { s: number[]; t: number[] }[] = [];
  const call = (s: (LatLon & { id: number })[], t: (LatLon & { id: number })[]): Promise<MatrixOutcome> => {
    calls.push({ s: s.map((x) => x.id), t: t.map((x) => x.id) });
    const forced = fail?.(calls.length);
    if (forced) return Promise.resolve(forced);
    if ([...s, ...t].some((x) => bad.has(x.id))) return Promise.resolve({ kind: 'rejected', engineCode: 170 });
    return Promise.resolve({ kind: 'ok', matrix: s.map((a) => t.map((b) => ({ durationS: a.id * 1000 + b.id, distanceM: 1 }))) });
  };
  return { calls, call };
}
const pts = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: from + i, lat: 40, lon: 29 }));

test('bölerek ayırma: tek kötü hedef ≈ 1 + 2·⌈log₂N⌉ çağrıda bulunur; diğerleri gerçek değer, kötü çift yolsuz', async () => {
  const sources = pts(1, 1);
  const targets = pts(100, 100);
  const engine = fakeEngine(new Set([137]));
  const stats: SolveStats = { calls: 0, isolated: 0 };
  const m = await solveMatrix(sources, targets, engine.call, 24, stats);
  assert.equal(stats.isolated, 1);
  assert.ok(stats.calls <= 1 + 2 * Math.ceil(Math.log2(100)), `çağrı ${stats.calls}`);
  assert.equal(engine.calls.length, stats.calls);
  targets.forEach((t, j) => {
    if (t.id === 137) assert.deepEqual(m[0]?.[j], { durationS: null, distanceM: null });
    else assert.deepEqual(m[0]?.[j], { durationS: 1000 + t.id, distanceM: 1 });
  });
  // Sorunsuz matris tek çağrı.
  const clean = fakeEngine(new Set());
  await solveMatrix(sources, targets, clean.call, 24);
  assert.equal(clean.calls.length, 1);
});

test('bölerek ayırma: grupta kötü kaynak; iyi kaynağın değerleri gelir, kötü kaynağın bütün çiftleri yolsuz', async () => {
  const sources = pts(1, 3);
  const targets = pts(100, 3);
  const stats: SolveStats = { calls: 0, isolated: 0 };
  const m = await solveMatrix(sources, targets, fakeEngine(new Set([2])).call, 48, stats);
  assert.equal(stats.isolated, 3);
  sources.forEach((s, i) =>
    targets.forEach((t, j) => assert.deepEqual(m[i]?.[j], s.id === 2 ? { durationS: null, distanceM: null } : { durationS: s.id * 1000 + t.id, distanceM: 1 })),
  );
});

test('bölerek ayırma sınırlı: bütçe biterse kalan bilinmiyor; motor hatası ve bölünemeyen red bölünmez', async () => {
  const sources = pts(1, 1);
  const targets = pts(100, 64);
  // Bütün hedefler kötü: bütçe olmasa ~2N çağrı.
  const all = fakeEngine(new Set(targets.map((t) => t.id)));
  const m = await solveMatrix(sources, targets, all.call, 10);
  assert.equal(all.calls.length, 10);
  assert.ok(m[0]?.some((c) => c === undefined));
  assert.equal(m[0]?.length, 64);

  const failed = fakeEngine(new Set([101]), () => ({ kind: 'failed' }));
  const f = await solveMatrix(sources, targets, failed.call, 24);
  assert.equal(failed.calls.length, 1);
  assert.ok(f[0]?.every((c) => c === undefined));

  for (const engineCode of [154, null]) {
    const other = fakeEngine(new Set(), () => ({ kind: 'rejected', engineCode }));
    const o = await solveMatrix(sources, targets, other.call, 24);
    assert.equal(other.calls.length, 1, `kod ${engineCode}`);
    assert.ok(o[0]?.every((c) => c === undefined));
  }

  // Bölme sırasında bir parça başarısız: yalnız o parça bilinmiyor, diğerleri gerçek.
  const partial = fakeEngine(new Set([100]), (n) => (n === 3 ? { kind: 'failed' } : undefined));
  const p = await solveMatrix(sources, pts(100, 4), partial.call, 24);
  assert.equal(p[0]?.filter((c) => c === undefined).length, 2);
  assert.equal(p[0]?.filter((c) => c?.durationS === null).length, 1);
});

test('menzil alanı (RAD-10): istek motorun belgesine uyar; yanıt doğrulanır, 100 m\'ye yuvarlanır, bozuk yanıt reddedilir', () => {
  assert.deepEqual(JSON.parse(isochroneBody({ lat: 40.98999999, lon: 29.03 }, 120)), {
    locations: [{ lat: 40.99, lon: 29.03 }],
    costing: 'auto',
    contours: [{ time: 120 }],
    polygons: true,
    denoise: 0.3,
    generalize: 1500,
  });
  const answer = (geometry: unknown) => ({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry }] });
  const ring = [[29.00012, 41.00012], [29.00013, 41.00013], [30.5, 40.7], [29.7, 40.2], [29.00012, 41.00012]];
  const area = [[[[29, 41], [30.5, 40.7], [29.7, 40.2], [29, 41]]]];
  assert.deepEqual(parseIsochrone(answer({ type: 'Polygon', coordinates: [ring] })), area, 'yuvarlanınca aynı olan nokta bir kez');
  assert.deepEqual(parseIsochrone(answer({ type: 'MultiPolygon', coordinates: [[ring]] })), area);
  // Yuvarlanınca noktaya dönen küçük halka düşer; alan kalmazsa yanıt geçersizdir.
  const dust = [[29, 41], [29.0001, 41], [29, 41.0001], [29, 41]];
  assert.deepEqual(parseIsochrone(answer({ type: 'Polygon', coordinates: [ring, dust] })), area);
  for (const body of [
    null,
    {},
    { features: [] },
    { features: [null] },
    answer({ type: 'LineString', coordinates: ring }),
    answer({ type: 'Polygon', coordinates: [] }),
    answer({ type: 'Polygon', coordinates: [dust] }),
    answer({ type: 'Polygon', coordinates: [[[29, '41'], [30, 40], [29, 40], [29, 41]]] }),
    answer({ type: 'Polygon', coordinates: [[[29, 91], [30, 40], [29, 40], [29, 91]]] }),
    answer({ type: 'Polygon', coordinates: [Array.from({ length: 6001 }, (_, i) => [29 + i / 1000, 41])] }),
    answer({ type: 'MultiPolygon', coordinates: Array.from({ length: 51 }, () => [ring]) }),
  ]) {
    assert.throws(() => parseIsochrone(body), (e: unknown) => e instanceof RoutingProviderError && e.code === 'bad_response', JSON.stringify(body)?.slice(0, 80));
  }
});

test('menzil alanı: yaklaşık daire, yaklaşık sürenin tersidir ve kapalıdır', () => {
  const at = { lat: 40.99, lon: 29.03 };
  const ring = reachCircle(at, 120)[0]?.[0] ?? [];
  assert.equal(ring.length, 49);
  assert.deepEqual(ring[0], ring.at(-1));
  for (const [lon, lat] of ring) {
    const minutes = approxTravel(at, { lat, lon }).durationS / 60;
    assert.ok(Math.abs(minutes - 120) < 1.5, `${minutes} dk`);
  }
});
