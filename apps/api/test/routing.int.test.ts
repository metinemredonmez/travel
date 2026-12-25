// Sürüş süresi uçtan uca (GEO-02; RAD-05, PRD §4.2 madde 6, §4.7; 40 §10.2, §18; ARC-05, EXC-01, RES-01, EXT-01).
// Gerçek PostgreSQL; Valhalla yerine 127.0.0.1 üzerindeki taklit sunucu. Önce meşru akış, sonra her testte tek
// değişken; dönen süre, taklide giden istek sayısı ve veritabanı satırı birlikte kontrol edilir. Her test yeni bir
// servis örneği kullanır (devre kesici, kapı ve sürüm önbelleği süreç içi durumdur).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { type Cell, cellFromPoint } from '../src/modules/geo/cells.js';
import { TravelTimeInvalidateHandler } from '../src/modules/geo/invalidate.handler.js';
import { TravelMatrixPrewarmHandler } from '../src/modules/geo/prewarm.handler.js';
import { ReachAreas, reachCircle } from '../src/modules/geo/reach.js';
import { TravelTimeRepository } from '../src/modules/geo/travel-time-repository.js';
import { GATE_MAX, GATE_QUEUE, ROUTING_ATTRIBUTION, type TravelTarget, TravelTimes } from '../src/modules/geo/travel-times.js';
import { loadConfig, loadWorkerConfig } from '../src/platform/config.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import { type JobContext, JobRegistry, PermanentJobError } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { stubKey, stubPair, ValhallaStub } from './support/valhalla-stub.js';
import { testMonitor } from './support/integrations.js';

const DS1 = 'osm-tr-2026-12-12/valhalla-3.9.3';
const DS2 = 'osm-tr-2027-01-09/valhalla-3.9.3';
const stub = new ValhallaStub();
let stubUrl = '';
let api: { db: Db; pool: { end(): Promise<void> } };
let worker: { db: Db; pool: { end(): Promise<void> } };

const KADIKOY = cellFromPoint(40.99, 29.03) as Cell;
const USKUDAR = cellFromPoint(41.023, 29.015) as Cell;
const IZMIT = cellFromPoint(40.765, 29.94) as Cell;
const BUNGALOW: TravelTarget = { placeId: S.placeBungalow, lat: 40.688, lon: 30.305 };
const CAMP: TravelTarget = { placeId: S.placeCamp, lat: 40.68, lon: 30.12 };
const GLAMPING: TravelTarget = { placeId: S.placeGlamping, lat: 41.885, lon: 27.98 };
/** Kuş uçuşu > 384 km (Hakkari): motora gönderilmez. */
const FAR: TravelTarget = { placeId: '0190a000-0000-7000-8000-00000000fa00', lat: 37.58, lon: 43.74 };
const TARGETS = [BUNGALOW, CAMP, GLAMPING];
const kadikoy = { cellStored: KADIKOY.stored, districtId: S.districtKadikoy };

function service(): TravelTimes {
  return new TravelTimes(loadConfig(process.env), new TravelTimeRepository(api.db), testMonitor());
}

async function activate(version: string | null): Promise<void> {
  await asOwner('UPDATE geo.routing_dataset SET retired_at = now() WHERE activated_at IS NOT NULL AND retired_at IS NULL');
  if (version) await asOwner('UPDATE geo.routing_dataset SET activated_at = now(), retired_at = NULL WHERE version = $1', [version]);
}

const cacheRows = () =>
  asOwner<{ origin: string; place_id: string; routing_dataset: string; duration_s: number | null; distance_m: number | null; status: string; ttl_h: number }>(
    `SELECT origin_cell_id::text AS origin, place_id, routing_dataset, duration_s, distance_m, status,
            round(extract(epoch FROM expires_at - computed_at) / 3600)::int AS ttl_h
       FROM geo.travel_time_cache ORDER BY origin_cell_id, place_id`,
  );

const expected = (cell: Cell, t: TravelTarget) => {
  const p = stubPair(cell, t);
  return { durationS: p.time, distanceM: Math.round(p.distance * 1000), approximate: false };
};

const ctx = (): JobContext => ({ jobId: 'test', attemptsMade: 0, isFinalAttempt: true, signal: new AbortController().signal, deadline: Date.now() + 3_600_000 });

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await asOwner('DELETE FROM geo.travel_time_cache');
  await asOwner('DELETE FROM geo.grid_cell');
  await asOwner('DELETE FROM geo.routing_dataset');
  await asOwner(
    `INSERT INTO geo.routing_dataset (version, osm_extract_date, engine, engine_version, attribution)
     VALUES ($1, '2026-12-12', 'valhalla', '3.9.3', '© OpenStreetMap katkıcıları (ODbL)'),
            ($2, '2027-01-09', 'valhalla', '3.9.3', '© OpenStreetMap katkıcıları (ODbL)')`,
    [DS1, DS2],
  );
  stubUrl = await stub.start();
  useTestEnv({ ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: stubUrl });
  api = createDatabase(testUrls().api, 'api');
  worker = createDatabase(process.env.DATABASE_URL_WORKER_TEST ?? '', 'worker');
});

beforeEach(async () => {
  await asOwner('DELETE FROM geo.travel_time_cache');
  await asOwner('DELETE FROM geo.grid_cell');
  await activate(DS1);
  stub.reset();
  useTestEnv({ ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: stubUrl });
});

after(async () => {
  await stub.close();
  await api.pool.end();
  await worker.pool.end();
});

test('1×N: hücre merkezinden tek istek; süre ve mesafe motordan; 7 gün önbellek; ikinci arama motora gitmez', async () => {
  const tt = service();
  const r = await tt.fromOrigin(kadikoy, TARGETS);
  assert.equal(r.status, 'available');
  assert.equal(r.dataset, DS1);
  assert.equal(r.attribution, ROUTING_ATTRIBUTION);
  for (const t of TARGETS) assert.deepEqual(r.times.get(t.placeId), expected(KADIKOY, t));
  assert.equal(stub.requests.length, 1);
  const req = stub.requests[0];
  assert.deepEqual(req?.sources, [{ lat: KADIKOY.lat, lon: KADIKOY.lon }], 'kaynak hücre merkezi');
  assert.equal(req?.costing, 'auto');
  assert.equal(req?.date_time, undefined, 'trafiksiz');
  assert.equal(req?.targets.length, 3);
  const rows = await cacheRows();
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal(row.origin, KADIKOY.stored);
    assert.equal(row.routing_dataset, DS1);
    assert.equal(row.status, 'ok');
    assert.equal(row.ttl_h, 168);
  }
  const cells = await asOwner<{ cell_id: string; district_id: string; lat: number }>(
    'SELECT cell_id::text, district_id, ext.ST_Y(center::ext.geometry) AS lat FROM geo.grid_cell',
  );
  assert.deepEqual(cells, [{ cell_id: KADIKOY.stored, district_id: S.districtKadikoy, lat: KADIKOY.lat }]);

  // Aynı hücre, yeni süreç örneği: önbellekten; motora istek yok.
  const again = await service().fromOrigin(kadikoy, TARGETS);
  assert.equal(again.status, 'available');
  assert.deepEqual([...again.times.entries()].sort(), [...r.times.entries()].sort());
  assert.equal(stub.requests.length, 1);

  // Kısmi ısabet: yalnız eksik tesis sorulur.
  await asOwner('DELETE FROM geo.travel_time_cache WHERE place_id = $1', [S.placeCamp]);
  const partial = await service().fromOrigin(kadikoy, TARGETS);
  assert.deepEqual(partial.times.get(S.placeCamp), expected(KADIKOY, CAMP));
  assert.equal(stub.requests.length, 2);
  assert.equal(stub.requests[1]?.targets.length, 1);
});

test('bağlantısız çift null ve önbelleğe "unreachable"; kuş uçuşu sınırının ötesi motora gitmez, önbelleğe yazılmaz', async () => {
  stub.unreachable.add(stubKey(GLAMPING));
  const r = await service().fromOrigin(kadikoy, [...TARGETS, FAR]);
  assert.equal(r.status, 'available');
  assert.deepEqual(r.times.get(S.placeGlamping), { durationS: null, distanceM: null, approximate: false });
  assert.deepEqual(r.times.get(FAR.placeId), { durationS: null, distanceM: null, approximate: false });
  assert.equal(stub.requests.length, 1);
  assert.equal(stub.requests[0]?.targets.length, 3, 'uzak hedef istekte yok');
  const rows = await cacheRows();
  assert.deepEqual(
    rows.map((x) => [x.place_id, x.status, x.duration_s]).sort(),
    [
      [S.placeBungalow, 'ok', expected(KADIKOY, BUNGALOW).durationS],
      [S.placeCamp, 'ok', expected(KADIKOY, CAMP).durationS],
      [S.placeGlamping, 'unreachable', null],
    ].sort(),
  );
  // Bağlantısızlık da önbellekten gelir.
  stub.unreachable.clear();
  const again = await service().fromOrigin(kadikoy, TARGETS);
  assert.equal(again.times.get(S.placeGlamping)?.durationS, null);
  assert.equal(stub.requests.length, 1);
});

test('yol ağına bağlanamayan tek tesis bütün isteği düşürür (170): bölünerek ayrılır, diğerleri gerçek değer; ikinci arama motora gitmez', async () => {
  stub.unconnected.add(stubKey(GLAMPING));
  const r = await service().fromOrigin(kadikoy, TARGETS);
  assert.equal(r.status, 'available');
  assert.deepEqual(r.times.get(S.placeBungalow), expected(KADIKOY, BUNGALOW));
  assert.deepEqual(r.times.get(S.placeCamp), expected(KADIKOY, CAMP));
  assert.deepEqual(r.times.get(S.placeGlamping), { durationS: null, distanceM: null, approximate: false });
  assert.ok(stub.requests.length >= 3 && stub.requests.length <= 5, `çağrı ${stub.requests.length}`);
  const rows = await cacheRows();
  assert.equal(rows.find((x) => x.place_id === S.placeGlamping)?.status, 'unreachable');
  assert.equal(rows.filter((x) => x.status === 'ok').length, 2);
  stub.requests.length = 0;
  await service().fromOrigin(kadikoy, TARGETS);
  assert.equal(stub.requests.length, 0);

  // Grupta bağlanamayan çıkış hücresi: diğer üyenin süreleri gerçek, o hücrenin bütün çiftleri yolsuz.
  stub.reset();
  await asOwner('DELETE FROM geo.travel_time_cache');
  stub.unconnected.add(stubKey(USKUDAR));
  const g = await service().fromOrigins([kadikoy, { cellStored: USKUDAR.stored, districtId: S.districtUskudar }], TARGETS);
  assert.equal(g.status, 'available');
  for (const t of TARGETS) {
    assert.deepEqual(g.byOrigin.get(KADIKOY.stored)?.times.get(t.placeId), expected(KADIKOY, t));
    assert.deepEqual(g.byOrigin.get(USKUDAR.stored)?.times.get(t.placeId), { durationS: null, distanceM: null, approximate: false });
  }
});

test('çok hedef: 30\'luk paralel parçalar; her parçada bütün kaynaklar; sonuçlar ve önbellek eksiksiz', async () => {
  const many: TravelTarget[] = Array.from({ length: 70 }, (_, i) => ({
    placeId: `0190a000-0000-7000-8000-${(0x100 + i).toString(16).padStart(12, '0')}`,
    lat: 40.6 + (i % 10) * 0.02,
    lon: 30.0 + Math.floor(i / 10) * 0.03,
  }));
  const r = await service().fromOrigin(kadikoy, many);
  assert.equal(r.status, 'available');
  assert.deepEqual(
    stub.requests.map((q) => q.targets.length).sort((a, b) => b - a),
    [30, 30, 10],
  );
  for (const t of many) assert.deepEqual(r.times.get(t.placeId), expected(KADIKOY, t));
  assert.equal((await cacheRows()).length, 70);
});

test('M×N grup: aynı hücredeki üyeler birleşir; tek istekte bütün kaynaklar; sonuç hücre başına', async () => {
  const r = await service().fromOrigins(
    [kadikoy, { cellStored: USKUDAR.stored, districtId: S.districtUskudar }, { cellStored: KADIKOY.stored, districtId: S.districtKadikoy }],
    TARGETS,
  );
  assert.equal(r.status, 'available');
  assert.equal(r.byOrigin.size, 2);
  assert.equal(stub.requests.length, 1);
  assert.equal(stub.requests[0]?.sources.length, 2);
  for (const cell of [KADIKOY, USKUDAR]) {
    const o = r.byOrigin.get(cell.stored);
    assert.equal(o?.status, 'available');
    for (const t of TARGETS) assert.deepEqual(o?.times.get(t.placeId), expected(cell, t));
  }
  assert.equal((await cacheRows()).length, 6);
});

test('veri sürümü değişince eski satır bayat: yeniden hesaplanır ve yeni sürümle yazılır', async () => {
  await service().fromOrigin(kadikoy, TARGETS);
  assert.equal(stub.requests.length, 1);
  await activate(DS2);
  const r = await service().fromOrigin(kadikoy, TARGETS);
  assert.equal(r.dataset, DS2);
  assert.equal(stub.requests.length, 2);
  assert.deepEqual(
    [...new Set((await cacheRows()).map((x) => x.routing_dataset))],
    [DS2],
  );
});

test('rotalama kapalı ya da etkin sürüm yok: motora istek yok, süreler yaklaşık, önbelleğe yazılmaz, hücre yine kaydedilir', async () => {
  useTestEnv({ ROUTING_PROVIDER: 'disabled' });
  const off = await service().fromOrigin(kadikoy, TARGETS);
  assert.equal(off.status, 'approximate');
  for (const t of TARGETS) assert.equal(off.times.get(t.placeId)?.approximate, true);
  useTestEnv({ ROUTING_PROVIDER: 'valhalla', VALHALLA_BASE_URL: stubUrl });
  await activate(null);
  const none = await service().fromOrigin(kadikoy, TARGETS);
  assert.equal(none.status, 'approximate');
  assert.equal(none.dataset, null);
  assert.equal(stub.requests.length, 0);
  assert.deepEqual(await cacheRows(), []);
  assert.equal((await asOwner('SELECT 1 FROM geo.grid_cell')).length, 1);
  const bungalow = none.times.get(S.placeBungalow);
  // Yaklaşık süre makul aralıkta: Kadıköy–Sapanca kuş uçuşu ~110 km.
  assert.ok(bungalow?.durationS && bungalow.durationS > 5_000 && bungalow.durationS < 12_000, String(bungalow?.durationS));
});

test('motor hatası (500, zaman aşımı, biçim dışı, HTML, aşırı büyük): yaklaşık süre, önbelleğe yazılmaz; motor dönünce gerçek değer', async () => {
  const tt = service();
  for (const mode of ['http500', 'invalid', 'html', 'huge', 'slow'] as const) {
    stub.mode = mode;
    const started = Date.now();
    const r = await tt.fromOrigin(kadikoy, TARGETS);
    assert.equal(r.status, 'approximate', mode);
    for (const t of TARGETS) assert.equal(r.times.get(t.placeId)?.approximate, true, mode);
    if (mode === 'slow') assert.ok(Date.now() - started < 2_400, 'zaman aşımı 1,5 sn');
  }
  assert.deepEqual(await cacheRows(), []);
  // 5 ardışık hata devreyi açar; açıkken motora istek gitmez.
  assert.equal(tt.breaker.state(), 'open');
  stub.mode = 'ok';
  const sent = stub.requests.length;
  const r = await tt.fromOrigin(kadikoy, TARGETS);
  assert.equal(r.status, 'approximate');
  assert.equal(stub.requests.length, sent, 'açık devrede istek yok');
  // Yeni süreç (kapalı devre): gerçek değer ve önbellek.
  const fresh = await service().fromOrigin(kadikoy, TARGETS);
  assert.equal(fresh.status, 'available');
  assert.equal((await cacheRows()).length, 3);
});

test('motorun bölünemeyen reddi (400, hata 154) devre kesiciye sayılmaz ve bölünmez: yaklaşık süre, devre kapalı kalır', async () => {
  stub.mode = 'rejected';
  const tt = service();
  for (let i = 0; i < 6; i++) {
    const r = await tt.fromOrigin(kadikoy, TARGETS);
    assert.equal(r.status, 'approximate');
  }
  assert.equal(tt.breaker.state(), 'closed');
  assert.equal(stub.requests.length, 6);
  assert.deepEqual(await cacheRows(), []);
});

test('eşzamanlılık: süreç başına en çok 8 matris çağrısı; kuyruk dolunca beklemeden yaklaşık; aynı istek tek çağrı', async () => {
  stub.mode = 'slow';
  stub.slowMs = 700;
  const tt = service();
  // Farklı hücreler: tekilleştirme devreye girmez. 8 çalışır, 16 bekler (≤ 250 ms), kalanlar hemen yaklaşık.
  const lats = Array.from({ length: GATE_MAX + GATE_QUEUE + 6 }, (_, i) => 40.9 + i * 0.01);
  const results = await Promise.all(
    lats.map((lat) => tt.fromOrigin({ cellStored: (cellFromPoint(lat, 29.1) as Cell).stored, districtId: null }, [BUNGALOW])),
  );
  assert.ok(stub.maxInFlight <= GATE_MAX, `eşzamanlı ${stub.maxInFlight}`);
  assert.equal(stub.requests.length, GATE_MAX, 'bekleyenler 250 ms içinde yer bulamaz');
  assert.equal(results.filter((r) => r.status === 'available').length, GATE_MAX);
  assert.equal(results.filter((r) => r.status === 'approximate').length, lats.length - GATE_MAX);
  assert.equal(tt.breaker.state(), 'closed', 'kapı reddi motor hatası değildir');

  // Aynı anda aynı istek: tek motor çağrısı.
  stub.reset();
  stub.mode = 'slow';
  const same = await Promise.all([1, 2].map(() => tt.fromOrigin({ cellStored: IZMIT.stored, districtId: S.districtIzmit }, TARGETS)));
  assert.equal(stub.requests.length, 1);
  assert.deepEqual(same[0]?.times, same[1]?.times);
  stub.slowMs = 2_500;
});

test('geçersiz girdi programlama hatasıdır: hücre, tesis kimliği, konum ve sınırlar', async () => {
  const tt = service();
  await assert.rejects(tt.fromOrigin({ cellStored: '123', districtId: null }, TARGETS), /H3/);
  await assert.rejects(tt.fromOrigin({ cellStored: KADIKOY.stored, districtId: 'x' }, TARGETS), RangeError);
  await assert.rejects(tt.fromOrigin(kadikoy, [{ ...BUNGALOW, placeId: "x' OR 1=1" }]), RangeError);
  await assert.rejects(tt.fromOrigin(kadikoy, [{ ...BUNGALOW, lat: Number.NaN }]), RangeError);
  await assert.rejects(tt.fromOrigins([], TARGETS), RangeError);
  assert.equal(stub.requests.length, 0);
});

test('ön hesap (worker): İstanbul ilçe merkezleri + son 30 günün hücreleri × yayındaki konaklamalar; tekrar çalışma çağrı üretmez', async () => {
  const config = loadWorkerConfig(process.env);
  const repo = new TravelTimeRepository(worker.db);
  // Son 30 günde kullanılmış bir hücre (İzmit) ve 40 gün önce kullanılmış biri (Üsküdar sayılmaz: zaten ilçe merkezi).
  await service().fromOrigin({ cellStored: IZMIT.stored, districtId: S.districtIzmit }, [BUNGALOW]);
  const old = cellFromPoint(40.5, 29.5) as Cell;
  await asOwner(
    `INSERT INTO geo.grid_cell (cell_id, center, district_id, first_seen_at, last_used_at)
     VALUES ($1::int8, ext.ST_SetSRID(ext.ST_MakePoint($2, $3), 4326)::ext.geography, NULL, now() - interval '40 days', now() - interval '40 days')`,
    [old.stored, old.lon, old.lat],
  );
  stub.reset();
  const handler = new TravelMatrixPrewarmHandler(config, repo, new JobRegistry(), testMonitor());
  const r = await handler.run();
  // Kadıköy, Üsküdar, Beşiktaş (ilçe merkezi) + İzmit (son 30 gün); 40 günlük hücre ön hesaba girmez ve silinir.
  assert.equal(r.origins, 4);
  assert.equal(r.targets, 3, 'yalnız yayındaki konaklamalar (taslak yok)');
  assert.equal(r.failed, 0);
  assert.equal(r.computed, 4 * 3 - 1, 'İzmit–bungalov zaten geçerli');
  assert.equal(stub.requests.length, 4);
  assert.ok(stub.requests.every((q) => q.sources.length === 1 && q.targets.length <= 3));
  assert.equal(r.purgedCells, 1);
  const origins = await asOwner<{ origin: string }>('SELECT DISTINCT origin_cell_id::text AS origin FROM geo.travel_time_cache');
  assert.equal(origins.length, 4);
  // Ön hesap hücrenin kullanım zamanını ilerletmez (yalnız eksikse ekler).
  const used = await asOwner<{ n: string }>(
    `SELECT count(*)::text AS n FROM geo.grid_cell WHERE cell_id = $1::int8 AND last_used_at > now() - interval '1 minute'`,
    [IZMIT.stored],
  );
  assert.equal(used[0]?.n, '1');

  // Aynı gece ikinci çalışma: hepsi taze.
  stub.reset();
  const again = await handler.run();
  assert.equal(again.computed, 0);
  assert.equal(again.fresh, 4);
  assert.equal(stub.requests.length, 0);

  // Yeni sürüm: bütün çiftler yeniden hesaplanır; satırlar yerinde yeni sürümle güncellenir, eski sürüm kalmaz.
  await activate(DS2);
  const next = await handler.run();
  assert.equal(next.computed, 12);
  assert.equal(next.purged, 0);
  assert.deepEqual([...new Set((await cacheRows()).map((x) => x.routing_dataset))], [DS2]);

  // Bağlanamayan tesis: gece bölünerek ayrılır ve "unreachable" yazılır; diğer çiftler hesaplanır.
  await asOwner('DELETE FROM geo.travel_time_cache');
  stub.reset();
  stub.unconnected.add(stubKey(CAMP));
  const isolated = await handler.run();
  assert.equal(isolated.failed, 0);
  assert.equal(isolated.computed, 12);
  const camp = await asOwner<{ status: string; n: string }>(
    'SELECT status, count(*)::text AS n FROM geo.travel_time_cache WHERE place_id = $1 GROUP BY status',
    [S.placeCamp],
  );
  assert.deepEqual(camp, [{ status: 'unreachable', n: '4' }]);
  stub.reset();

  // Motor kapalıyken: hiçbir hücre hesaplanamazsa iş yeniden denenir.
  await asOwner('DELETE FROM geo.travel_time_cache');
  stub.mode = 'http500';
  const failing = new TravelMatrixPrewarmHandler(config, repo, new JobRegistry(), testMonitor());
  await assert.rejects(failing.handle({}, ctx()), /travel_prewarm_failed/);
});

test('ön hesap bütçesi ve devre: bütçe bitince kalan hücreler atlanır; rotalama kapalıyken yalnız saklama', async () => {
  const config = loadWorkerConfig(process.env);
  const repo = new TravelTimeRepository(worker.db);
  const handler = new TravelMatrixPrewarmHandler(config, repo, new JobRegistry(), testMonitor());
  const r = await handler.run(undefined, 0);
  assert.equal(r.computed, 0);
  assert.equal(r.skipped, r.origins);
  assert.equal(stub.requests.length, 0);

  // Süresi geçmiş satır saklama işiyle silinir.
  await service().fromOrigin(kadikoy, [BUNGALOW]);
  await asOwner(`UPDATE geo.travel_time_cache SET computed_at = now() - interval '8 days', expires_at = now() - interval '1 day'`);
  useTestEnv({ ROUTING_PROVIDER: 'disabled' });
  const off = new TravelMatrixPrewarmHandler(loadWorkerConfig(process.env), repo, new JobRegistry(), testMonitor());
  stub.reset();
  const o = await off.run();
  assert.equal(o.origins, 0);
  assert.equal(o.purged, 1);
  assert.equal(stub.requests.length, 0);
});

test('tesis konumu değişti: o tesisin bütün satırları silinir; geçersiz iş verisi kalıcı hata', async () => {
  await service().fromOrigins([kadikoy, { cellStored: USKUDAR.stored, districtId: S.districtUskudar }], TARGETS);
  assert.equal((await cacheRows()).length, 6);
  const handler = new TravelTimeInvalidateHandler(new TravelTimeRepository(worker.db), new JobRegistry());
  await handler.handle({ placeId: S.placeBungalow });
  await handler.handle({ placeId: S.placeBungalow }); // idempotent
  const rows = await cacheRows();
  assert.equal(rows.length, 4);
  assert.ok(!rows.some((x) => x.place_id === S.placeBungalow));
  await assert.rejects(handler.handle({ placeId: 'yok' }), (e: unknown) => e instanceof PermanentJobError);
});

const CLI = fileURLToPath(new URL('../src/cli/routing-dataset.js', import.meta.url));
const SMOKE_CLI = fileURLToPath(new URL('../src/cli/routing-smoke.js', import.meta.url));
async function cli(args: string[], env: Record<string, string> = {}, script = CLI): Promise<{ code: number; out: string }> {
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [script, ...args], {
      env: { PATH: process.env.PATH ?? '', DATABASE_URL_MIGRATOR: testUrls().migrator, ...env },
      timeout: 30_000,
    });
    return { code: 0, out: stdout };
  } catch (err) {
    const e = err as { code?: number; stderr?: string; stdout?: string };
    return { code: e.code ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}
const smokeCli = (args: string[]) => cli(args, {}, SMOKE_CLI);
const active = async () =>
  (await asOwner<{ version: string }>('SELECT version FROM geo.routing_dataset WHERE activated_at IS NOT NULL AND retired_at IS NULL'))[0]?.version;

test('operatör komutu: kaydeder, etkinleştirir, öncekini emekliye ayırır, denetime yazar; motor sürümü uyuşmazsa ve geçersiz girdide değişiklik yok; geri dönüş', async () => {
  const DS3 = 'osm-tr-2027-02-06/valhalla-3.9.3';
  const audits = () =>
    asOwner<{ n: string }>("SELECT count(*)::text AS n FROM platform.audit_log WHERE action = 'geo.routing_dataset.activate'");
  const auditBefore = Number((await audits())[0]?.n);

  // Etkinleştirmeden kayıt.
  const reg = await cli(['--extract-date', '2027-02-06', '--engine-version', '3.9.3']);
  assert.equal(reg.code, 0, reg.out);
  assert.equal(await active(), DS1);

  // Çalışan motor başka sürüm: etkinleşmez.
  stub.statusVersion = '3.9.4';
  const mismatch = await cli(['--extract-date', '2027-02-06', '--engine-version', '3.9.3', '--activate'], { VALHALLA_BASE_URL: stubUrl });
  assert.notEqual(mismatch.code, 0);
  assert.match(mismatch.out, /Çalışan motor 3\.9\.4/);
  assert.equal(await active(), DS1);
  stub.statusVersion = '3.9.3';

  // Loopback/https olmayan motor adresi reddedilir.
  const remote = await cli(['--extract-date', '2027-02-06', '--engine-version', '3.9.3', '--activate'], { VALHALLA_BASE_URL: 'http://10.0.0.5:8002' });
  assert.notEqual(remote.code, 0);
  assert.equal(await active(), DS1);

  for (const bad of [
    ['--extract-date', '2027-02-30x', '--engine-version', '3.9.3'],
    ['--extract-date', '2027-02-06', '--engine-version', '3.9'],
    ['--extract-date', "2027-02-06'; DROP TABLE geo.routing_dataset; --", '--engine-version', '3.9.3'],
  ]) {
    assert.notEqual((await cli(bad)).code, 0, bad.join(' '));
  }

  // Etkin sürüm varken yeni sürüm duman testi raporu ister (GEO-03).
  const noSmoke = await cli(['--extract-date', '2027-02-06', '--engine-version', '3.9.3', '--activate'], { VALHALLA_BASE_URL: stubUrl });
  assert.notEqual(noSmoke.code, 0);
  assert.match(noSmoke.out, /duman testi raporu ister/);
  assert.equal(await active(), DS1);
  // Başka sürümün raporu kabul edilmez.
  const dir = await mkdtemp(join(tmpdir(), 'travel-smoke-'));
  const report = join(dir, 'smoke.json');
  const candidate = new ValhallaStub();
  const candidateUrl = await candidate.start();
  try {
    const other = join(dir, 'other.json');
    assert.equal((await smokeCli(['--candidate', candidateUrl, '--candidate-version', 'osm-tr-2027-02-13/valhalla-3.9.3', '--current', stubUrl, '--out', other])).code, 0);
    const wrong = await cli(['--extract-date', '2027-02-06', '--engine-version', '3.9.3', '--activate', '--smoke', other], { VALHALLA_BASE_URL: stubUrl });
    assert.notEqual(wrong.code, 0);
    assert.match(wrong.out, /başka sürüm için/);
    assert.equal(await active(), DS1);
    const smoke = await smokeCli(['--candidate', candidateUrl, '--candidate-version', DS3, '--current', stubUrl, '--out', report]);
    assert.equal(smoke.code, 0, smoke.out);
  } finally {
    await candidate.close();
  }

  const act = await cli(['--extract-date', '2027-02-06', '--engine-version', '3.9.3', '--activate', '--smoke', report], { VALHALLA_BASE_URL: stubUrl });
  assert.equal(act.code, 0, act.out);
  assert.match(act.out, /Etkin rotalama verisi: osm-tr-2027-02-06\/valhalla-3\.9\.3 \(önceki: osm-tr-2026-12-12\/valhalla-3\.9\.3\)/);
  assert.equal(await active(), DS3);
  const retired = await asOwner<{ retired: boolean }>('SELECT retired_at IS NOT NULL AS retired FROM geo.routing_dataset WHERE version = $1', [DS1]);
  assert.deepEqual(retired, [{ retired: true }]);
  // api süreci yeni sürümü görür (yeni örnek; süreç içi önbellek 30 sn).
  assert.equal((await service().fromOrigin(kadikoy, [BUNGALOW])).dataset, DS3);

  // Aynı sürüm ikinci kez: değişiklik ve denetim kaydı yok.
  const again = await cli(['--extract-date', '2027-02-06', '--engine-version', '3.9.3', '--activate']);
  assert.equal(again.code, 0);
  assert.match(again.out, /Zaten etkin/);

  // Geri dönüş: emekli sürüm yeniden etkinleşir.
  const back = await cli(['--extract-date', '2026-12-12', '--engine-version', '3.9.3', '--activate']);
  assert.equal(back.code, 0, back.out);
  assert.equal(await active(), DS1);
  const audit = await asOwner<{ actor_kind: string; object_type: string; before: { version: string }; after: { version: string; via: string } }>(
    `SELECT actor_kind, object_type, before, after FROM platform.audit_log
      WHERE action = 'geo.routing_dataset.activate' ORDER BY occurred_at DESC LIMIT 2`,
  );
  assert.equal(Number((await audits())[0]?.n) - auditBefore, 2);
  assert.deepEqual(audit[0], { actor_kind: 'system', object_type: 'routing_dataset', before: { version: DS3 }, after: { version: DS1, via: 'cli', rollback: true } });
  // Yeni sürümün etkinleşmesi raporun özetini denetime yazar (gerekçe metni değil).
  assert.deepEqual(audit[1]?.after, {
    version: DS3,
    via: 'cli',
    rollback: false,
    smoke: { createdAt: (JSON.parse(await readFile(report, 'utf8')) as { createdAt: string }).createdAt, maxDeviation: 0, failures: 0, accepted: false },
  });
});

test('OSM duman testi: 20 sabit çift iki motorda; %15 üstü sapma çıkış 3 ve gerekçeyle onay; kaybolan bağlantı; ilk kurulum; geçersiz girdi', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'travel-smoke-'));
  const candidate = new ValhallaStub();
  const candidateUrl = await candidate.start();
  const DS = 'osm-tr-2027-03-06/valhalla-3.9.3';
  const read = async (f: string) =>
    JSON.parse(await readFile(f, 'utf8')) as { passed: boolean; failures: number; maxDeviation: number | null; acceptedReason: string | null; pairs: { flag: string; origin: string; target: string }[] };
  try {
    // Meşru: aynı süreler, sapma 0; her motora tek matris isteği (5 × 4).
    const ok = join(dir, 'ok.json');
    assert.equal((await smokeCli(['--candidate', candidateUrl, '--candidate-version', DS, '--current', stubUrl, '--out', ok])).code, 0);
    assert.equal(candidate.requests.length, 1);
    assert.equal(candidate.requests[0]?.sources.length, 5);
    assert.equal(candidate.requests[0]?.targets.length, 4);
    const okReport = await read(ok);
    assert.deepEqual([okReport.passed, okReport.failures, okReport.maxDeviation, okReport.pairs.length], [true, 0, 0, 20]);
    // Rapor koordinat taşımaz.
    assert.doesNotMatch(await readFile(ok, 'utf8'), /"lat"|"lon"|40\.99/);

    // Tek değişken: aday %20 yavaş → eşik aşılır, çıkış 3, onaysız rapor etkinleştirmeye yaramaz.
    candidate.timeScale = 1.2;
    const slow = join(dir, 'slow.json');
    const r = await smokeCli(['--candidate', candidateUrl, '--candidate-version', DS, '--current', stubUrl, '--out', slow]);
    assert.equal(r.code, 3, r.out);
    const slowReport = await read(slow);
    assert.equal(slowReport.failures, 20);
    assert.ok(Math.abs((slowReport.maxDeviation ?? 0) - 0.2) < 0.002, String(slowReport.maxDeviation));
    assert.equal(slowReport.acceptedReason, null);
    const refused = await cli(['--extract-date', '2027-03-06', '--engine-version', '3.9.3', '--activate', '--smoke', slow], { VALHALLA_BASE_URL: stubUrl });
    assert.notEqual(refused.code, 0);
    assert.match(refused.out, /onay gerekçesi yok/);
    // Gerekçeyle onay: rapor kabul edilir.
    const accepted = join(dir, 'accepted.json');
    assert.equal((await smokeCli(['--candidate', candidateUrl, '--candidate-version', DS, '--current', stubUrl, '--out', accepted, '--accept', 'Yeni otoyol bağlantısı açıldı'])).code, 0);
    assert.equal((await read(accepted)).acceptedReason, 'Yeni otoyol bağlantısı açıldı');
    // Elle değiştirilmiş rapor (hata sayısı sıfırlanmış) reddedilir.
    const forged = join(dir, 'forged.json');
    await writeFile(forged, JSON.stringify({ ...slowReport, failures: 0, passed: true }));
    const forgedRun = await cli(['--extract-date', '2027-03-06', '--engine-version', '3.9.3', '--activate', '--smoke', forged], { VALHALLA_BASE_URL: stubUrl });
    assert.notEqual(forgedRun.code, 0);
    assert.match(forgedRun.out, /hata sayısı/);

    // Kaybolan bağlantı: etkin sürümde var, adayda yok.
    candidate.timeScale = 1;
    candidate.unreachable.add(stubKey({ lat: 41.8737, lon: 27.9853 }));
    const lost = join(dir, 'lost.json');
    assert.equal((await smokeCli(['--candidate', candidateUrl, '--candidate-version', DS, '--current', stubUrl, '--out', lost])).code, 3);
    const lostReport = await read(lost);
    assert.equal(lostReport.failures, 5);
    assert.ok(lostReport.pairs.filter((p) => p.flag === 'lost').every((p) => p.target === 'igneada'));

    // İlk kurulum (etkin motor yok): bağlantısız çift hata.
    const first = join(dir, 'first.json');
    assert.equal((await smokeCli(['--candidate', candidateUrl, '--candidate-version', DS, '--out', first])).code, 3);
    assert.ok((await read(first)).pairs.some((p) => p.flag === 'unreachable'));
    candidate.unreachable.clear();

    // Geçersiz girdi: motor sürümü ad ile uyuşmaz, uzak http adresi, aynı motor, kısa gerekçe.
    for (const bad of [
      ['--candidate', candidateUrl, '--candidate-version', 'osm-tr-2027-03-06/valhalla-3.9.4', '--out', first],
      ['--candidate', 'http://10.0.0.5:8002', '--candidate-version', DS, '--out', first],
      ['--candidate', candidateUrl, '--candidate-version', DS, '--current', candidateUrl, '--out', first],
      ['--candidate', candidateUrl, '--candidate-version', DS, '--out', first, '--accept', 'kısa'],
      ['--candidate', candidateUrl, '--candidate-version', 'osm-tr-2027-03-06', '--out', first],
    ]) {
      assert.notEqual((await smokeCli(bad)).code, 0, bad.join(' '));
    }
  } finally {
    await candidate.close();
  }
});

test('menzil alanı (RAD-10): motordan bir kez, 7 gün önbellek; sürüm değişince yeniden; motor yoksa daire ve saklanmaz; saklama işi siler', async () => {
  const reach = () => new ReachAreas(loadConfig(process.env), new TravelTimeRepository(api.db), testMonitor());
  const rows = () =>
    asOwner<{ minutes: number; routing_dataset: string; ttl_h: number }>(
      'SELECT minutes, routing_dataset, round(extract(epoch FROM expires_at - computed_at) / 3600)::int AS ttl_h FROM geo.isochrone_cache ORDER BY minutes',
    );
  const r3 = (n: number) => Math.round(n * 1e3) / 1e3, { lat, lon } = KADIKOY;
  const expectedArea = [[[[r3(lon - 0.6), r3(lat)], [r3(lon), r3(lat + 0.6)], [r3(lon + 0.6), r3(lat)], [r3(lon), r3(lat - 0.6)], [r3(lon - 0.6), r3(lat)]]]];

  // Hücre satırı yokken de yazılır (eski arama, saklamayla silinmiş hücre); kaynak hücre merkezidir.
  const service = reach();
  const [a, b] = await Promise.all([service.from(kadikoy, 120), service.from(kadikoy, 120)]);
  assert.deepEqual(a, { status: 'available', area: expectedArea });
  assert.deepEqual(b, a);
  assert.equal(stub.isochrones.length, 1, 'aynı anda aynı alan bir kez hesaplanır');
  assert.deepEqual([stub.isochrones[0]?.locations, stub.isochrones[0]?.contours], [[{ lat, lon }], [{ time: 120 }]]);
  assert.deepEqual(await rows(), [{ minutes: 120, routing_dataset: DS1, ttl_h: 168 }]);

  assert.deepEqual(await reach().from(kadikoy, 120), a, 'yeni süreç önbellekten okur');
  assert.equal(stub.isochrones.length, 1);
  await reach().from(kadikoy, 60);
  assert.equal(stub.isochrones.length, 2, 'başka süre ayrı alandır');
  await activate(DS2);
  await reach().from(kadikoy, 120);
  assert.equal(stub.isochrones.length, 3, 'yeni veri sürümünde yeniden');
  assert.deepEqual((await rows()).map((x) => [x.minutes, x.routing_dataset]), [[60, DS1], [120, DS2]]);

  // Motor hatası, bozuk yanıt ve yola uzak hücre: yaklaşık daire; saklanmaz.
  const circle = { status: 'approximate' as const, area: reachCircle(IZMIT, 90) };
  for (const mode of ['http500', 'invalid'] as const) {
    stub.mode = mode;
    assert.deepEqual(await reach().from({ cellStored: IZMIT.stored, districtId: null }, 90), circle, mode);
  }
  stub.mode = 'ok';
  stub.unconnected.add(stubKey(IZMIT));
  const rejected = reach();
  for (let i = 0; i < 8; i += 1) assert.deepEqual(await rejected.from({ cellStored: IZMIT.stored, districtId: null }, 90), circle);
  assert.equal(rejected.breaker.state(), 'closed', 'motorun reddi devreyi açmaz');
  assert.equal((await rows()).length, 2);

  // Rotalama kapalı ya da etkin sürüm yok: motora istek yok.
  const before = stub.isochrones.length;
  await activate(null);
  assert.equal((await reach().from(kadikoy, 120)).status, 'approximate');
  useTestEnv({ ROUTING_PROVIDER: 'disabled' });
  assert.deepEqual(await reach().from(kadikoy, 120), { status: 'approximate', area: reachCircle(KADIKOY, 120) });
  assert.equal(stub.isochrones.length, before);

  // Saklama: eski sürüm ve süresi geçen alan silinir.
  await activate(DS2);
  const repo = new TravelTimeRepository(worker.db);
  assert.equal(await repo.purge(DS2), 1);
  assert.deepEqual((await rows()).map((x) => x.minutes), [120]);
  await asOwner("UPDATE geo.isochrone_cache SET computed_at = now() - interval '8 days', expires_at = now() - interval '1 day'");
  assert.equal(await repo.purge(null), 1);
  assert.deepEqual(await rows(), []);
});
