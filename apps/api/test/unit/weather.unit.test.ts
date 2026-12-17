// Hava katmanının saf parçaları (WX-01; RAD-06, 40 §11): yapılandırma kuralları, sağlayıcı yanıtının
// doğrulanması, devre kesici, takvim günü, günlük özet, uyarılar, skor ve pencere durumu.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CircuitBreaker, DEFAULT_BREAKER } from '../../src/platform/circuit-breaker.js';
import { addDays as add, dateRange, isDate, localDate, summarizeDay } from '../../src/modules/weather/days.js';
import { cacheKey, type CellForecast, decodeCached, encodeCached, type ForecastHour, fromRows, toRow } from '../../src/modules/weather/forecast.js';
import { forecastUrl, parseOpenMeteo, WeatherProviderError } from '../../src/modules/weather/open-meteo.js';
import { assessWindow, dayScore, hourComfort, scoreWindow, STORM_PENALTY_POINTS } from '../../src/modules/weather/score.js';
import { parseWeatherWindow } from '../../src/modules/weather/weather-query.js';
import { loadConfig, loadWorkerConfig } from '../../src/platform/config.js';
import { productionUrls } from '../support/env.js';
import { addDays, forecastBody, istanbulDate } from '../support/open-meteo-stub.js';

const CELL = { latE1: 407, lonE1: 303 };
const FETCHED = new Date('2027-05-14T06:00:00Z');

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

test('yapılandırma: ücretsiz host yalnız yerelde ve anahtarsız; CI yalnız yerel adres; üretim ticari host ve anahtar', () => {
  const weather = (env: Record<string, string | undefined>) => loadConfig({ ...API_ENV, ...env }).weather;
  assert.deepEqual(weather({}), { provider: 'disabled', baseUrl: '', apiKey: null });
  assert.deepEqual(weather({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'https://api.open-meteo.com' }), {
    provider: 'open_meteo',
    baseUrl: 'https://api.open-meteo.com',
    apiKey: null,
  });
  assert.throws(() => weather({ WEATHER_PROVIDER: 'openweather' }), /Desteklenmeyen WEATHER_PROVIDER/);
  assert.throws(() => weather({ WEATHER_PROVIDER: 'open_meteo' }), /OPEN_METEO_BASE_URL/);
  assert.throws(() => weather({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'https://evil.example' }), /Geçersiz OPEN_METEO_BASE_URL/);
  assert.throws(
    () => weather({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'https://api.open-meteo.com/v1' }),
    /yol ya da sorgu/,
  );
  assert.throws(
    () => weather({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'https://api.open-meteo.com', OPEN_METEO_API_KEY: 'abcdefgh123' }),
    /ücretsiz host/,
  );
  assert.throws(
    () => weather({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'https://customer-api.open-meteo.com' }),
    /OPEN_METEO_API_KEY/,
  );
  assert.throws(
    () => weather({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'https://customer-api.open-meteo.com', OPEN_METEO_API_KEY: 'a b&c=d' }),
    /Geçersiz OPEN_METEO_API_KEY/,
  );
  // CI dışarı istek atmaz.
  const ci = (env: Record<string, string>) => loadConfig({ ...API_ENV, APP_PROFILE: 'ci', ...env }).weather;
  assert.throws(() => ci({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'https://api.open-meteo.com' }), /yalnız yerel adres/);
  assert.equal(ci({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'http://127.0.0.1:4010' }).baseUrl, 'http://127.0.0.1:4010');
  // Üretim: açık seçim zorunlu; yalnız ticari host ve gerçek anahtar.
  const prod = { ...API_ENV, ...productionUrls(), APP_PROFILE: 'prod', WEB_ORIGINS: 'https://ornek.app', APP_PUBLIC_ORIGIN: 'https://ornek.app', ROUTING_PROVIDER: 'disabled' };
  assert.throws(() => loadConfig(prod), /WEATHER_PROVIDER/);
  assert.equal(loadConfig({ ...prod, WEATHER_PROVIDER: 'disabled' }).weather.provider, 'disabled');
  assert.throws(
    () => loadConfig({ ...prod, WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'https://api.open-meteo.com' }),
    /customer-api/,
  );
  assert.throws(
    () =>
      loadConfig({
        ...prod,
        WEATHER_PROVIDER: 'open_meteo',
        OPEN_METEO_BASE_URL: 'https://customer-api.open-meteo.com',
        OPEN_METEO_API_KEY: 'local-only-weather-key',
      }),
    /Yerel örnek sır/,
  );
  assert.equal(
    loadConfig({ ...prod, WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'https://customer-api.open-meteo.com', OPEN_METEO_API_KEY: 'Abc_123-xyz' })
      .weather.apiKey,
    'Abc_123-xyz',
  );
  // worker aynı kuralları uygular.
  const workerEnv = {
    APP_PROFILE: 'local',
    DATABASE_URL_WORKER: 'postgres://app_worker@x/db',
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
  assert.equal(loadWorkerConfig(workerEnv).weather.provider, 'disabled');
  assert.throws(() => loadWorkerConfig({ ...workerEnv, WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: 'http://10.0.0.5' }), /Geçersiz/);
});

test('istek adresi: yalnız hücre merkezi, sabit değişkenler; anahtar yalnız verildiyse', () => {
  const url = forecastUrl({ provider: 'open_meteo', baseUrl: 'http://127.0.0.1:4010', apiKey: null }, CELL);
  assert.equal(url.origin + url.pathname, 'http://127.0.0.1:4010/v1/forecast');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    latitude: '40.7',
    longitude: '30.3',
    hourly: 'temperature_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m,wind_gusts_10m',
    forecast_days: '16',
    timezone: 'Europe/Istanbul',
    timeformat: 'unixtime',
  });
  const keyed = forecastUrl({ provider: 'open_meteo', baseUrl: 'https://customer-api.open-meteo.com', apiKey: 'Abc_123-xyz' }, { latE1: -5, lonE1: 1800 });
  assert.equal(keyed.searchParams.get('apikey'), 'Abc_123-xyz');
  assert.equal(keyed.searchParams.get('latitude'), '-0.5');
  assert.equal(keyed.searchParams.get('longitude'), '180.0');
  assert.equal(cacheKey(CELL), 'wx:v1:407:303:bm');
});

test('yanıt doğrulama: belgedeki biçim kabul; eksik/uyumsuz/sınır dışı/uzak ızgara reddedilir; boş sıcaklık saati atlanır', () => {
  const ok = parseOpenMeteo(forecastBody(40.7, 30.3), CELL, FETCHED);
  assert.equal(ok.hours.length, 384);
  assert.equal(ok.model, 'best_match');
  assert.equal(ok.hours[1]?.t ?? 0 - (ok.hours[0]?.t ?? 0), (ok.hours[0]?.t ?? 0) + 3_600_000);
  const bad = (mutate: (b: Record<string, unknown>, h: Record<string, unknown[]>) => void) => {
    const body = forecastBody(40.7, 30.3);
    mutate(body, body.hourly as Record<string, unknown[]>);
    assert.throws(() => parseOpenMeteo(body, CELL, FETCHED), (e: unknown) => e instanceof WeatherProviderError && e.code === 'bad_response');
  };
  bad((b) => (b.error = true));
  bad((b) => (b.latitude = 41.5));
  bad((b) => delete b.hourly);
  bad((_, h) => h.wind_gusts_10m?.pop());
  bad((_, h) => (h.temperature_2m = (h.temperature_2m ?? []).map(() => 'x')));
  bad((_, h) => ((h.precipitation as unknown[])[3] = -1));
  bad((_, h) => ((h.precipitation_probability as unknown[])[3] = 101));
  bad((_, h) => ((h.weather_code as unknown[])[3] = 3.5));
  bad((_, h) => ((h.time as unknown[])[3] = (h.time as number[])[2]));
  bad((_, h) => ((h.time as unknown[])[3] = 'dün'));
  assert.throws(() => parseOpenMeteo([forecastBody(40.7, 30.3)], CELL, FETCHED), WeatherProviderError);
  const nulls = forecastBody(40.7, 30.3);
  const h = nulls.hourly as Record<string, unknown[]>;
  (h.temperature_2m as unknown[])[0] = null;
  (h.precipitation_probability as unknown[])[1] = null;
  const parsed = parseOpenMeteo(nulls, CELL, FETCHED);
  assert.equal(parsed.hours.length, 383);
  assert.equal(parsed.hours[0]?.precipProb, null);
});

test('önbellek biçimleri: Valkey değeri ve jsonb satırı aynı tahmini geri verir; bozuk değer kullanılmaz', () => {
  const f = parseOpenMeteo(forecastBody(40.7, 30.3, { days: 2 }), CELL, FETCHED);
  assert.deepEqual(decodeCached(CELL, encodeCached(f)), f);
  assert.deepEqual(fromRows(JSON.parse(JSON.stringify(f.hours.map(toRow)))), f.hours);
  assert.equal(decodeCached(CELL, '{bozuk'), null);
  assert.equal(decodeCached(CELL, JSON.stringify({ v: 2, f: 1, m: 'x', h: [] })), null);
  assert.equal(decodeCached(CELL, JSON.stringify({ v: 1, f: 1, m: 'Kötü Model', h: [[0, 1, 0, 0, 0, 0, 0]] })), null);
  assert.equal(fromRows([{ t: 'dün', tempC: 1 }]), null);
  assert.equal(fromRows({}), null);
});

test('devre kesici: ardışık 5 hata ya da 30 sn\'de %50 → 60 sn açık; tek deneme; başarı kapatır, hata yeniden açar', () => {
  let now = 0;
  const states: string[] = [];
  const b = new CircuitBreaker(DEFAULT_BREAKER, () => now, (s) => states.push(s));
  for (let i = 0; i < 4; i++) {
    assert.ok(b.tryAcquire());
    b.failure();
  }
  assert.equal(b.state(), 'closed');
  b.success();
  for (let i = 0; i < 4; i++) b.failure();
  assert.equal(b.state(), 'closed', 'başarı ardışık sayacı sıfırlar');
  b.failure();
  assert.equal(b.state(), 'open');
  assert.equal(b.tryAcquire(), false);
  now += 59_999;
  assert.equal(b.tryAcquire(), false);
  now += 1;
  assert.equal(b.tryAcquire(), true, 'yarı açık: tek deneme');
  assert.equal(b.tryAcquire(), false, 'ikinci eşzamanlı deneme yok');
  b.failure();
  assert.equal(b.state(), 'open');
  now += 60_000;
  assert.ok(b.tryAcquire());
  b.success();
  assert.equal(b.state(), 'closed');
  assert.deepEqual(states, ['open', 'half_open', 'open', 'half_open', 'closed']);

  // Oran kuralı: 30 sn'de 10 denemenin 5'i hata (ardışık değil).
  const r = new CircuitBreaker(DEFAULT_BREAKER, () => now);
  for (let i = 0; i < 9; i++) {
    if (i % 2 === 0) r.success();
    else r.failure();
  }
  assert.equal(r.state(), 'closed', '10 denemeden az');
  r.failure();
  assert.equal(r.state(), 'open');
  // Pencere dışına düşen eski hatalar sayılmaz.
  const w = new CircuitBreaker(DEFAULT_BREAKER, () => now);
  for (let i = 0; i < 4; i++) w.failure();
  w.success();
  now += 31_000;
  for (let i = 0; i < 4; i++) w.success();
  for (let i = 0; i < 4; i++) w.failure();
  assert.equal(w.state(), 'closed');
});

test('takvim günü: Türkiye saatine göre; geçerli gün denetimi; aralık', () => {
  assert.equal(localDate(Date.parse('2027-05-14T20:59:00Z')), '2027-05-14');
  assert.equal(localDate(Date.parse('2027-05-14T21:00:00Z')), '2027-05-15');
  assert.equal(isDate('2027-02-28'), true);
  assert.equal(isDate('2027-02-29'), false);
  assert.equal(isDate('2027-5-1'), false);
  assert.equal(add('2027-12-31', 1), '2028-01-01');
  assert.deepEqual(dateRange('2027-05-30', '2027-06-02'), ['2027-05-30', '2027-05-31', '2027-06-01', '2027-06-02']);
});

function hours(date: string, over: (hour: number) => Partial<ForecastHour> = () => ({})): ForecastHour[] {
  const start = Date.parse(`${date}T00:00:00+03:00`);
  return Array.from({ length: 24 }, (_, i) => ({
    t: start + i * 3_600_000,
    tempC: 20,
    precipMm: 0,
    precipProb: 5,
    windKmh: 8,
    gustKmh: 14,
    code: 1,
    ...over(i),
  }));
}

test('günlük özet ve uyarılar: fırtına, kuvvetli yağış (saatlik ya da günlük toplam), kuvvetli rüzgâr', () => {
  const calm = summarizeDay('2027-05-15', hours('2027-05-15', (i) => ({ tempC: 10 + i / 2 })));
  assert.deepEqual(calm, {
    date: '2027-05-15',
    tempMinC: 10,
    tempMaxC: 21.5,
    precipProbabilityPct: 5,
    precipMm: 0,
    windKph: 8,
    conditionCode: 1,
    alerts: [],
  });
  const storm = summarizeDay('2027-05-15', hours('2027-05-15', (i) => (i === 15 ? { code: 95, precipMm: 3 } : {})));
  assert.deepEqual(storm.alerts, ['thunderstorm']);
  assert.equal(storm.conditionCode, 95);
  assert.deepEqual(summarizeDay('d', hours('2027-05-15', (i) => (i === 3 ? { precipMm: 8 } : {}))).alerts, ['heavy_rain']);
  assert.deepEqual(summarizeDay('d', hours('2027-05-15', () => ({ precipMm: 1.1 }))).alerts, ['heavy_rain'], 'günlük ≥ 25 mm');
  assert.deepEqual(summarizeDay('d', hours('2027-05-15', (i) => (i === 3 ? { gustKmh: 62 } : {}))).alerts, ['strong_wind']);
  const unknown = summarizeDay('d', hours('2027-05-15', () => ({ precipProb: null, code: null, windKmh: null })));
  assert.equal(unknown.precipProbabilityPct, 0);
  assert.equal(unknown.conditionCode, undefined);
});

test('skor: fırtına saati 0 ve 40 puan ceza; rüzgâr kampta ağır, kapalı mekânda etkisiz; aynı girdi aynı sonuç', () => {
  const nice = hours('2027-05-15');
  assert.ok(dayScore(nice, 'camping') > 0.95);
  const windy = hours('2027-05-15', () => ({ windKmh: 45, gustKmh: 70 }));
  assert.ok(dayScore(windy, 'camping') < dayScore(windy, 'hiking'), 'rüzgâr kampı yürüyüşten çok etkiler');
  assert.ok(dayScore(windy, 'water_sports') < dayScore(windy, 'hiking'));
  assert.ok(dayScore(windy, 'indoor') >= 0.99);
  const rainy = hours('2027-05-15', () => ({ precipProb: 90, precipMm: 4 }));
  assert.ok(dayScore(rainy, 'hiking') < 0.6);
  assert.ok(dayScore(rainy, 'indoor') >= 0.8);
  assert.equal(hourComfort({ t: 0, tempC: 20, precipMm: 0, precipProb: 0, windKmh: 0, gustKmh: 0, code: 97 }, 'indoor'), 0);

  const today = '2027-05-14';
  const forecast: CellForecast = {
    freshness: 'fresh',
    forecast: { cell: CELL, provider: 'open_meteo', model: 'best_match', fetchedAt: FETCHED, hours: [...hours('2027-05-15'), ...hours('2027-05-16', (i) => (i === 16 ? { code: 95 } : {}))] },
  };
  const w = assessWindow(forecast, '2027-05-15', '2027-05-16', today);
  const s = scoreWindow(w, 'camping');
  assert.equal(s.penaltyPoints, STORM_PENALTY_POINTS);
  assert.ok(s.component < scoreWindow(assessWindow(forecast, '2027-05-15', '2027-05-15', today), 'camping').component);
  assert.deepEqual(scoreWindow(w, 'camping'), s);
  assert.equal(s.version, 'wx-1');
});

test('pencere durumu: available/stale, 8–15. gün düşük güven, kısmi, ufuk dışı ve tahminsiz; ufuk dışı gün nötr', () => {
  const today = '2027-05-14';
  const all = Array.from({ length: 16 }, (_, i) => hours(add(today, i))).flat();
  const fresh: CellForecast = { freshness: 'fresh', forecast: { cell: CELL, provider: 'open_meteo', model: 'best_match', fetchedAt: FETCHED, hours: all } };
  const a = assessWindow(fresh, today, add(today, 6), today);
  assert.deepEqual([a.status, a.lowConfidence, a.weightFactor, a.issuedAt], ['available', false, 1, FETCHED]);
  assert.equal(a.days.filter((d) => d.hours !== null).length, 7);
  assert.equal(assessWindow({ ...fresh, freshness: 'stale' }, today, add(today, 2), today).status, 'stale');
  const low = assessWindow(fresh, add(today, 7), add(today, 8), today);
  assert.deepEqual([low.status, low.lowConfidence, low.weightFactor], ['available', true, 0.5]);
  const partial = assessWindow(fresh, add(today, 14), add(today, 16), today);
  assert.deepEqual([partial.status, partial.lowConfidence, partial.days.map((d) => d.hours !== null)], ['partial', true, [true, true, false]]);
  const out = assessWindow(fresh, add(today, 16), add(today, 16), today);
  assert.deepEqual([out.status, out.issuedAt, scoreWindow(out, 'camping').component], ['out_of_range', null, 0.5]);
  assert.deepEqual([assessWindow(null, today, today, today).status, scoreWindow(assessWindow(null, today, today, today), 'hiking').component], ['unavailable', 0.5]);
  assert.equal(assessWindow(null, add(today, 16), add(today, 16), today).status, 'out_of_range');
  // Ufuk dışı gün bileşeni nötre çeker.
  const mixed = scoreWindow(partial, 'camping').component;
  const inside = scoreWindow(assessWindow(fresh, add(today, 14), add(today, 15), today), 'camping').component;
  assert.ok(Math.abs(mixed - (2 * inside + 0.5) / 3) < 0.002);
  // Eksik gün (12 saatten az) kapsanmış sayılmaz.
  const short: CellForecast = { ...fresh, forecast: { ...fresh.forecast, hours: hours(today).slice(0, 11) } };
  assert.equal(assessWindow(short, today, today, today).status, 'unavailable');
});

test('sorgu: varsayılan 7 gün; geçmiş, 16 günden ileri, ters aralık ve biçimsiz tarih 422', () => {
  const today = istanbulDate(Date.parse('2027-05-14T10:00:00Z'));
  assert.deepEqual(parseWeatherWindow({}, today).window, { from: today, to: addDays(today, 6) });
  assert.deepEqual(parseWeatherWindow({ from: addDays(today, 14) }, today).window, { from: addDays(today, 14), to: addDays(today, 16) });
  assert.deepEqual(parseWeatherWindow({ to: addDays(today, 16) }, today).window, { from: today, to: addDays(today, 16) });
  const errors = (q: Record<string, unknown>) => parseWeatherWindow(q, today).errors.map((e) => [e.pointer, e.code]);
  assert.deepEqual(errors({ from: addDays(today, -1) }), [['#/query/from', 'min']]);
  assert.deepEqual(errors({ from: addDays(today, 17) }), [['#/query/from', 'max']]);
  assert.deepEqual(errors({ to: addDays(today, 17) }), [['#/query/to', 'max']]);
  assert.deepEqual(errors({ from: addDays(today, 3), to: addDays(today, 2) }), [['#/query/to', 'invariant']]);
  assert.deepEqual(errors({ from: '2027-02-30', to: 'yarın' }), [
    ['#/query/from', 'format'],
    ['#/query/to', 'format'],
  ]);
  assert.deepEqual(errors({ from: ['2027-05-14'] }), [['#/query/from', 'format']]);
});
