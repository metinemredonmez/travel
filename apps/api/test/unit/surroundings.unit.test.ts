// Hava kalitesi, polen ve deniz yanıtının doğrulanması ve adresi (WX-03; EXT-01). Dışarıya istek yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WeatherProviderError } from '../../src/modules/weather/open-meteo.js';
import { AIR, airCategory, parseSurrounding, POLLEN, SEA, surroundingUrl } from '../../src/modules/weather/surroundings.js';
import { OPEN_METEO_COMMERCIAL, OPEN_METEO_FREE } from '../../src/platform/config.js';

const cell = { latE1: 419, lonE1: 280 };
const T0 = Date.parse('2027-05-15T00:00:00+03:00') / 1_000;
const time = Array.from({ length: 48 }, (_, i) => T0 + i * 3_600);
const column = (v: (i: number) => number | null) => time.map((_, i) => v(i));

test('adres yalnız sağlayıcının kendi hostu; anahtar yalnız ticari planda; hücre merkezi gider', () => {
  const air = surroundingUrl({ provider: 'open_meteo', baseUrl: OPEN_METEO_COMMERCIAL, apiKey: 'example-key' }, AIR, cell);
  assert.equal(air.origin, 'https://customer-air-quality-api.open-meteo.com');
  assert.equal(air.pathname, '/v1/air-quality');
  assert.equal(air.searchParams.get('apikey'), 'example-key');
  assert.deepEqual([air.searchParams.get('latitude'), air.searchParams.get('longitude'), air.searchParams.get('forecast_days')], ['41.9', '28.0', '5']);
  const sea = surroundingUrl({ provider: 'open_meteo', baseUrl: OPEN_METEO_FREE, apiKey: null }, SEA, cell);
  assert.equal(sea.origin, 'https://marine-api.open-meteo.com');
  assert.equal(sea.searchParams.get('apikey'), null);
  assert.equal(surroundingUrl({ provider: 'open_meteo', baseUrl: 'http://127.0.0.1:9', apiKey: null }, SEA, cell).origin, 'http://127.0.0.1:9');
});

test('hava: günün en yüksek değeri, endeks aralığı, yalnız sıfırdan büyük polen', () => {
  const hourly: Record<string, unknown> = { time, european_aqi: column((i) => (i < 24 ? 10 + i : 61)) };
  for (const p of POLLEN) hourly[`${p}_pollen`] = column((i) => (p === 'grass' && i < 24 ? i / 2 : p === 'birch' ? null : 0));
  const days = parseSurrounding(AIR, { latitude: 41.9, longitude: 28.05, hourly }, cell);
  assert.deepEqual(days, [
    { date: '2027-05-15', europeanAqi: 33, category: 'fair', pollen: [{ type: 'grass', maxGrainsPerM3: 11.5 }] },
    { date: '2027-05-16', europeanAqi: 61, category: 'poor', pollen: [] },
  ]);
  assert.deepEqual([20, 21, 40, 60, 80, 100, 101].map(airCategory), ['good', 'fair', 'fair', 'moderate', 'poor', 'very_poor', 'extremely_poor']);
});

test('deniz: en yüksek dalga, ortalama sıcaklık; verisi olmayan ve uzak yer boş liste', () => {
  const body = (over: object = {}) => ({
    latitude: 41.9, longitude: 28.1, hourly: { time, wave_height: column((i) => (i === 5 ? 1.26 : 0.4)), sea_surface_temperature: column(() => 18.24) }, ...over,
  });
  assert.deepEqual(parseSurrounding(SEA, body(), cell)[0], { date: '2027-05-15', waveHeightMaxM: 1.3, waterTempC: 18.2 });
  assert.deepEqual(parseSurrounding(SEA, body({ longitude: 28.4 }), cell), []);
  assert.deepEqual(parseSurrounding(SEA, body({ hourly: { time, wave_height: column(() => null), sea_surface_temperature: column(() => null) } }), cell), []);
});

test('bozuk ya da sınır dışı yanıt bütünüyle reddedilir', () => {
  const ok = { time, wave_height: column(() => 1), sea_surface_temperature: column(() => 18) };
  for (const body of [
    null, [], {}, { error: true, reason: 'x' }, { latitude: '41', longitude: 28, hourly: ok }, { latitude: 41.9, longitude: 28, hourly: { ...ok, wave_height: [1] } },
    { latitude: 41.9, longitude: 28, hourly: { ...ok, wave_height: column(() => 99) } }, { latitude: 41.9, longitude: 28, hourly: { ...ok, wave_height: column(() => '1' as unknown as number) } },
    { latitude: 41.9, longitude: 28, hourly: { ...ok, time: [] } }, { latitude: 41.9, longitude: 28, hourly: { ...ok, time: time.map((t) => t * 1e6) } },
  ]) {
    assert.throws(() => parseSurrounding(SEA, body, cell), (e: unknown) => e instanceof WeatherProviderError && e.code === 'bad_response', JSON.stringify(body)?.slice(0, 80));
  }
});
