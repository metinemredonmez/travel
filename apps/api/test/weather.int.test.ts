// Tesis hava durumu uçtan uca (WX-01; RAD-06 AC1–AC3, 40 §11; INP-01, AZ-04, EXC-01, RES-01). Gerçek PostgreSQL +
// Valkey; Open-Meteo yerine 127.0.0.1 üzerindeki taklit sunucu. Önce meşru akış, sonra her testte tek değişken;
// HTTP yanıtı, taklit sunucuya giden istek sayısı, veritabanı satırı ve Valkey anahtarı birlikte kontrol edilir.
// Devre kesici ayrı dosyada (weather-breaker.int.test.ts). Buradaki hata testleri eşiğe ulaşmamalı: ardışık en çok
// 3 hata (araya gerçek başarılı çağrı girer) ve 30 sn'de 10'dan az örnek; hata testinin sonunda devrenin kapalı
// olduğu denetlenir.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { cacheKey, toRow } from '../src/modules/weather/forecast.js';
import { ForecastRepository } from '../src/modules/weather/forecast-repository.js';
import { WeatherForecasts } from '../src/modules/weather/forecasts.js';
import { parseOpenMeteo } from '../src/modules/weather/open-meteo.js';
import { WeatherPrewarmHandler } from '../src/modules/weather/prewarm.handler.js';
import { loadWorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { type JobContext, JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { addDays, forecastBody, istanbulDate, OpenMeteoStub } from './support/open-meteo-stub.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { testMonitor } from './support/integrations.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const NOTE = 'Resmî meteorolojik uyarı değildir; MGM uyarılarını kontrol edin.';
const BUNGALOW_CELL = { latE1: 407, lonE1: 303 };
const stub = new OpenMeteoStub();
let app: NestExpressApplication;
let base = '';
let valkey: Redis;
let stubUrl = '';
let today = '';

interface Res {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
  ms: number;
}

async function get(path: string, headers: Record<string, string> = {}): Promise<Res> {
  const started = Date.now();
  const res = await fetch(`${base}${path}`, { headers: { origin: 'http://127.0.0.1:3000', ...headers } });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {}, headers: res.headers, ms: Date.now() - started };
}

const weather = (placeId: string, query = '') => get(`/v1/places/${placeId}/weather${query}`);
const errorsOf = (r: Res) => (r.body.errors as { pointer: string; code: string }[]).map((e) => [e.pointer, e.code]);
const rows = () =>
  asOwner<{ lat_e1: number; lon_e1: number; status: string; model: string; n: number; ttl_min: number }>(
    `SELECT lat_e1, lon_e1, status, model, jsonb_array_length(hourly) AS n,
            round(extract(epoch FROM expires_at - fetched_at) / 60)::int AS ttl_min
       FROM weather.forecast_cache ORDER BY lat_e1, lon_e1`,
  );

/** Her test temiz önbellekle başlar: Valkey hava anahtarları ve tablo boş, taklit sunucu normal. */
async function reset(): Promise<void> {
  const keys = await valkey.keys('wx:*');
  if (keys.length > 0) await valkey.del(...keys);
  await asOwner('DELETE FROM weather.forecast_cache');
  stub.requests.length = 0;
  stub.special.clear();
  stub.mode = 'ok';
}

/** Sahip rolle, `ageMs` önce alınmış (taklit biçiminde) bir önbellek satırı yazar. */
async function storeRow(ageMs: number, cell = BUNGALOW_CELL): Promise<Date> {
  const fetchedAt = new Date(Date.now() - ageMs);
  const f = parseOpenMeteo(forecastBody(cell.latE1 / 10, cell.lonE1 / 10), cell, fetchedAt);
  const last = f.hours[f.hours.length - 1]?.t ?? 0;
  await asOwner(
    `INSERT INTO weather.forecast_cache (lat_e1, lon_e1, provider, model, fetched_at, expires_at, forecast_start, forecast_end,
       hourly, daily, status, attribution)
     VALUES ($1, $2, 'open_meteo', 'best_match', $3, $3::timestamptz + interval '3 hours', $4, $5, $6::jsonb, NULL, 'ok',
       'Weather data by Open-Meteo.com')`,
    [cell.latE1, cell.lonE1, fetchedAt, new Date(f.hours[0]?.t ?? 0), new Date(last + 3_600_000), JSON.stringify(f.hours.map(toRow))],
  );
  return fetchedAt;
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  valkey = new Redis(url);
  await valkey.flushdb();
  stubUrl = await stub.start();
  useTestEnv({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: stubUrl });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  today = istanbulDate(Date.now());
});

after(async () => {
  await app.close();
  await stub.close();
  valkey.disconnect();
});

test('tesis hava durumu: 7 günlük özet ve saatlik veri; fırtına ve yağış uyarısı; spec yanıtı; önbellek başlıkları ve ETag', async () => {
  await reset();
  stub.special.set('40.7,30.3', [
    { lead: 2, code: 95, precipMm: 3 },
    { lead: 3, code: 63, precipMm: 9 },
  ]);
  const r = await weather(S.placeBungalow);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/PlaceWeather', r.body), []);
  assert.equal(r.body.placeId, S.placeBungalow);
  assert.equal(r.body.status, 'available');
  assert.equal(r.body.lowConfidence, false);
  assert.equal(r.body.note, NOTE);
  const days = r.body.days as { date: string; alerts: string[]; conditionCode?: number; tempMaxC: number }[];
  assert.deepEqual(
    days.map((d) => d.date),
    Array.from({ length: 7 }, (_, i) => addDays(today, i)),
  );
  assert.deepEqual(days[0]?.alerts, []);
  assert.deepEqual(days[2]?.alerts, ['thunderstorm']);
  assert.equal(days[2]?.conditionCode, 95);
  assert.deepEqual(days[3]?.alerts, ['heavy_rain']);
  const hourly = r.body.hourly as { time: string }[];
  assert.equal(hourly.length, 7 * 24);
  assert.equal(hourly[0]?.time, new Date(`${today}T00:00:00+03:00`).toISOString());
  const issued = Date.parse(r.body.forecastIssuedAt as string);
  assert.ok(Math.abs(Date.now() - issued) < 60_000, 'tahmin zamanı alım zamanı');
  assert.equal(r.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=60');
  assert.equal(r.headers.get('ratelimit-limit'), '300');
  const etag = r.headers.get('etag');
  assert.ok(etag);
  assert.equal((await get(`/v1/places/${S.placeBungalow}/weather`, { 'if-none-match': etag })).status, 304);

  // Sağlayıcıya yalnız hücre merkezi gider; anahtar yapılandırılmadıysa `apikey` yok.
  assert.equal(stub.requests.length, 1, 'ikinci istek Valkey önbelleğinden');
  const q = stub.requests[0];
  assert.equal(q?.get('latitude'), '40.7');
  assert.equal(q?.get('longitude'), '30.3');
  assert.equal(q?.get('forecast_days'), '16');
  assert.equal(q?.get('timezone'), 'Europe/Istanbul');
  assert.equal(q?.has('apikey'), false);
  assert.deepEqual(await rows(), [{ lat_e1: 407, lon_e1: 303, status: 'ok', model: 'best_match', n: 384, ttl_min: 180 }]);
  assert.ok(await valkey.pttl(cacheKey(BUNGALOW_CELL)) > 3 * 3_600_000 - 120_000);

  // Aynı hücredeki başka tesis sağlayıcıya gitmez.
  const cafe = await weather(S.placeCafe);
  assert.equal(cafe.status, 200);
  assert.equal(cafe.body.status, 'available');
  assert.equal(stub.requests.length, 1);
});

test('önbellek: Valkey boşsa taze veritabanı satırı kullanılır, Valkey yeniden dolar; sağlayıcıya gidilmez', async () => {
  await valkey.del(cacheKey(BUNGALOW_CELL));
  stub.requests.length = 0;
  const r = await weather(S.placeBungalow);
  assert.equal(r.body.status, 'available');
  assert.equal(stub.requests.length, 0);
  assert.equal(await valkey.exists(cacheKey(BUNGALOW_CELL)), 1);
});

test('tek uçuş: aynı hücreye eşzamanlı istekler sağlayıcıya tek çağrı yapar', async () => {
  await reset();
  stub.mode = 'slow';
  stub.slowMs = 300;
  const all = await Promise.all([weather(S.placeBungalow), weather(S.placeCafe), weather(S.placeBungalow, `?from=${addDays(today, 1)}`)]);
  assert.deepEqual(
    all.map((r) => r.body.status),
    ['available', 'available', 'available'],
  );
  assert.equal(stub.requests.length, 1);
});

test('sağlayıcı yoksa: 12 saate kadar eski tahmin `stale` ve tahmin zamanıyla; daha eskisi ve hiç yoksa `unavailable`', async () => {
  await reset();
  const fetchedAt = await storeRow(5 * 3_600_000);
  stub.mode = 'http500';
  const stale = await weather(S.placeBungalow);
  assert.equal(stale.status, 200);
  assert.deepEqual(validate('#/components/schemas/PlaceWeather', stale.body), []);
  assert.equal(stale.body.status, 'stale');
  assert.equal(stale.body.forecastIssuedAt, fetchedAt.toISOString());
  assert.equal((stale.body.days as unknown[]).length, 7);
  assert.equal(stub.requests.length, 1, 'süresi geçen satır için sağlayıcı bir kez denenir');
  assert.equal(await valkey.exists(cacheKey(BUNGALOW_CELL)), 0, 'eski tahmin Valkey önbelleğine yazılmaz');

  await reset();
  await storeRow(13 * 3_600_000);
  stub.mode = 'http500';
  const old = await weather(S.placeBungalow);
  assert.equal(old.body.status, 'unavailable');

  await reset();
  stub.mode = 'http500';
  const none = await weather(S.placeBungalow);
  assert.equal(none.status, 200);
  assert.deepEqual(validate('#/components/schemas/PlaceWeather', none.body), []);
  assert.deepEqual([none.body.status, none.body.days, none.body.hourly, none.body.forecastIssuedAt], ['unavailable', [], [], null]);
  assert.equal(none.body.note, NOTE);
  assert.deepEqual(await rows(), []);

  // Sağlayıcı düzelince ilk istek tahmini alır (ardışık hata sayacı sıfırlanır).
  await reset();
  assert.equal((await weather(S.placeBungalow)).body.status, 'available');
});

test('yavaş, biçimsiz ve JSON olmayan sağlayıcı yanıtı: isteği bekletmez, `unavailable`; hiçbir önbelleğe yazılmaz', async () => {
  await reset();
  stub.mode = 'slow';
  stub.slowMs = 2_500;
  const slow = await weather(S.placeBungalow);
  assert.equal(slow.body.status, 'unavailable');
  assert.ok(slow.ms < 2_300, `yanıt ${slow.ms} ms sürdü`);

  for (const mode of ['invalid', 'html'] as const) {
    await reset();
    stub.mode = mode;
    const r = await weather(S.placeBungalow);
    assert.equal(r.body.status, 'unavailable', mode);
    assert.equal(stub.requests.length, 1);
    assert.deepEqual(await rows(), [], mode);
    assert.equal(await valkey.exists(cacheKey(BUNGALOW_CELL)), 0, mode);
  }
  // Sağlayıcı düzelince bir sonraki istek tahmini alır.
  await reset();
  assert.equal((await weather(S.placeBungalow)).body.status, 'available');
  assert.equal(app.get(WeatherForecasts).breaker.state(), 'closed', 'bu dosyadaki hata sayısı devreyi açmamalı');
});

test('tahmin ufku: 8. günden sonrası düşük güvenli; 16. gün kısmi; yalnız 16. gün ufuk dışı ve sağlayıcıya gidilmez', async () => {
  await reset();
  const low = await weather(S.placeBungalow, `?from=${addDays(today, 8)}&to=${addDays(today, 9)}`);
  assert.deepEqual([low.body.status, low.body.lowConfidence, (low.body.days as unknown[]).length], ['available', true, 2]);
  const partial = await weather(S.placeBungalow, `?from=${addDays(today, 14)}&to=${addDays(today, 16)}`);
  assert.deepEqual(validate('#/components/schemas/PlaceWeather', partial.body), []);
  assert.deepEqual(
    [partial.body.status, partial.body.lowConfidence, (partial.body.days as { date: string }[]).map((d) => d.date)],
    ['partial', true, [addDays(today, 14), addDays(today, 15)]],
  );
  await reset();
  const out = await weather(S.placeBungalow, `?from=${addDays(today, 16)}&to=${addDays(today, 16)}`);
  assert.equal(out.status, 200);
  assert.deepEqual([out.body.status, out.body.days, out.body.forecastIssuedAt], ['out_of_range', [], null]);
  assert.equal(stub.requests.length, 0);
});

test('404: olmayan, yayında olmayan ve biçimsiz kimlik aynı yanıt; sağlayıcıya gidilmez', async () => {
  await reset();
  for (const id of [uuidv7(), S.placeDraft, 'abc', '3f1c2a4e-9b7d-4c3e-8a1f-2b3c4d5e6f70']) {
    const r = await weather(id);
    assert.equal(r.status, 404, id);
    assert.deepEqual(validate('#/components/schemas/Problem', r.body), [], id);
  }
  assert.equal(stub.requests.length, 0);
});

test('422: geçmiş gün, 16 günden ileri bitiş, ters aralık, biçimsiz tarih, bilinmeyen ve tekrarlanan parametre', async () => {
  const cases: [string, string[][]][] = [
    [`?from=${addDays(today, -1)}`, [['#/query/from', 'min']]],
    [`?from=${addDays(today, 17)}`, [['#/query/from', 'max']]],
    [`?to=${addDays(today, 17)}`, [['#/query/to', 'max']]],
    [`?from=${addDays(today, 3)}&to=${addDays(today, 2)}`, [['#/query/to', 'invariant']]],
    ['?from=2027-02-30', [['#/query/from', 'format']]],
  ];
  for (const [query, expected] of cases) {
    const r = await weather(S.placeBungalow, query);
    assert.equal(r.status, 422, query);
    assert.deepEqual(validate('#/components/schemas/ValidationProblem', r.body), [], query);
    assert.deepEqual(errorsOf(r), expected, query);
  }
  assert.equal((await weather(S.placeBungalow, '?days=3')).status, 422);
  assert.equal((await weather(S.placeBungalow, `?from=${today}&from=${today}`)).status, 422);
  // Sorgu hatası kimlik denetiminden önce: biçimsiz kimlik + biçimsiz tarih yine 422.
  assert.equal((await weather('abc', '?from=dun')).status, 422);
});

test('ön ısıtma (worker rolü): yayındaki her hücreyi bir kez alır; tekrar çalışma atlar; eskiyi yeniler; 48 saatten eskiyi siler', async () => {
  await reset();
  const worker = createDatabase(process.env.DATABASE_URL_WORKER_TEST ?? '', 'worker');
  try {
    const config = loadWorkerConfig(process.env);
    const handler = new WeatherPrewarmHandler(config, new ForecastRepository(worker.db), new JobRegistry(), testMonitor());
    const ctx: JobContext = { jobId: 't', attemptsMade: 0, isFinalAttempt: false, signal: new AbortController().signal, deadline: Date.now() + 3_600_000 };

    assert.deepEqual(await handler.run(), { cells: 3, fetched: 3, skipped: 0, failed: 0, purged: 0 });
    assert.deepEqual(
      stub.requests.map((q) => `${q.get('latitude')},${q.get('longitude')}`).sort(),
      ['40.7,30.1', '40.7,30.3', '41.9,28.0'],
    );
    assert.deepEqual(
      (await rows()).map((r) => [r.lat_e1, r.lon_e1, r.status, r.n]),
      [
        [407, 301, 'ok', 384],
        [407, 303, 'ok', 384],
        [419, 280, 'ok', 384],
      ],
    );
    // Yeniden çalışma (çift tetik, yeniden deneme) sağlayıcıya gitmez.
    assert.deepEqual(await handler.run(), { cells: 3, fetched: 0, skipped: 3, failed: 0, purged: 0 });
    assert.equal(stub.requests.length, 3);

    // 2,5 saatten eski hücre yenilenir; 48 saatten eski satır silinir.
    await asOwner(
      "UPDATE weather.forecast_cache SET fetched_at = now() - interval '3 hours', expires_at = now() WHERE lat_e1 = 419",
    );
    await asOwner(
      `INSERT INTO weather.forecast_cache (lat_e1, lon_e1, provider, model, fetched_at, expires_at, forecast_start, forecast_end,
         hourly, status, attribution)
       VALUES (300, 300, 'open_meteo', 'best_match', now() - interval '49 hours', now() - interval '46 hours', now() - interval '49 hours',
         now(), '[{"t":"2027-01-01T00:00:00.000Z","tempC":1}]', 'ok', 'Weather data by Open-Meteo.com')`,
    );
    assert.deepEqual(await handler.run(), { cells: 3, fetched: 1, skipped: 2, failed: 0, purged: 1 });
    assert.equal((await rows()).length, 3);
    assert.ok(Date.now() - (await asOwner<{ t: Date }>('SELECT fetched_at AS t FROM weather.forecast_cache WHERE lat_e1 = 419'))[0]!.t.getTime() < 60_000);

    // Bütçe bitince yeni çağrı başlatılmaz; kalan hücreler sonraki çalışmaya kalır.
    await reset();
    assert.deepEqual(await handler.run(undefined, 0), { cells: 3, fetched: 0, skipped: 3, failed: 0, purged: 0 });
    assert.equal(stub.requests.length, 0);

    // Hiçbir hücre alınamazsa iş yeniden denenmek üzere hata verir; kısmi başarı yeterli.
    await reset();
    stub.mode = 'http500';
    await assert.rejects(handler.handle({}, ctx), /weather_prewarm_failed/);
    assert.equal(stub.requests.length, 3);
    assert.deepEqual(await rows(), []);

    // Sağlayıcı kapalıysa hiçbir çağrı yapılmaz; saklama yine çalışır.
    await reset();
    const disabled = new WeatherPrewarmHandler(
      { ...config, weather: { provider: 'disabled', baseUrl: '', apiKey: null } },
      new ForecastRepository(worker.db),
      new JobRegistry(),
      testMonitor(),
    );
    assert.deepEqual(await disabled.run(), { cells: 3, fetched: 0, skipped: 3, failed: 0, purged: 0 });
    assert.equal(stub.requests.length, 0);
  } finally {
    await worker.db.destroy();
  }
});
