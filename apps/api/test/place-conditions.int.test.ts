// Hava kalitesi, deniz ve gökyüzü uçtan uca (WX-03; G-19, G-20; ARC-05, AZ-04, EXC-01, EXT-01, INP-01). Gerçek PostgreSQL + Valkey; sağlayıcı
// yerine 127.0.0.1'deki taklit. Bir bölümün sağlayıcısı düşünce öbürleri ve gökyüzü yine döner.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { addDays, istanbulDate, OpenMeteoStub } from './support/open-meteo-stub.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Conditions = Schemas['PlaceConditions'];
const validate = responseValidator(loadSpec('43-openapi.yaml'));
const stub = new OpenMeteoStub();
let app: NestExpressApplication;
let base = '';
let valkey: Redis;

async function get(placeId: string, query = '', headers: Record<string, string> = {}) {
  const res = await fetch(`${base}/v1/places/${placeId}/conditions${query}`, { headers });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Conditions & { code: string; errors?: { pointer: string; code: string }[] }, headers: res.headers };
}
const paths = () => stub.surroundingCalls.map((u) => u.pathname).sort();

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  valkey = new Redis(url);
  useTestEnv({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: await stub.start() });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

beforeEach(async () => {
  await valkey.flushdb();
  await asOwner('DELETE FROM weather.forecast_cache');
  stub.surroundingCalls.length = 0;
  stub.surroundings = 'ok';
  stub.mode = 'ok';
});

after(async () => {
  await app.close();
  await stub.close();
  valkey.disconnect();
});

test('deniz kenarındaki tesis: yedi günün gökyüzü, hava kalitesi, polen ve deniz; ikinci istek önbellekten; ETag 304', async () => {
  const today = istanbulDate(Date.now());
  const r = await get(S.placeGlamping);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/PlaceConditions', r.body), []);
  const c = r.body;
  assert.deepEqual([c.from, c.to, c.sky.length], [today, addDays(today, 6), 7]);
  for (const d of c.sky) {
    const order = [d.sunrise, d.goldenHourFrom, d.sunset, d.darkFrom, d.darkUntil].map((x) => Date.parse(x ?? ''));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), d.date);
    assert.equal(istanbulDate(Date.parse(d.sunset)), d.date);
    assert.notEqual(d.stargazing, 'unknown', 'yedi günün tahmini var');
  }
  assert.deepEqual([c.air.status, c.air.days.length, c.air.days[0]], ['available', 5, { date: today, europeanAqi: 43, category: 'moderate', pollen: [{ type: 'grass', maxGrainsPerM3: 12.5 }] }]);
  assert.deepEqual([c.sea.status, c.sea.days.length, c.sea.days[0]], ['available', 7, { date: today, waveHeightMaxM: 0.8, waterTempC: 21.4 }]);
  assert.equal(c.attribution.length, 3);
  assert.match(c.note, /resmî/u);
  assert.match(r.headers.get('cache-control') ?? '', /^public, max-age=300/u);
  // Sağlayıcıya yalnız hücre merkezi gider; tesisin koordinatı ve kimliği gitmez (İL-10).
  assert.deepEqual(paths(), ['/v1/air-quality', '/v1/marine']);
  assert.deepEqual([...new Set(stub.surroundingCalls.map((u) => `${u.searchParams.get('latitude')},${u.searchParams.get('longitude')}`))], ['41.9,28.0']);

  const etag = r.headers.get('etag') ?? '';
  assert.equal((await get(S.placeGlamping, '', { 'if-none-match': etag })).status, 304);
  assert.equal(stub.surroundingCalls.length, 2, 'önbellekten');
});

test('deniz kenarında olmayan tesiste deniz sorulmaz; uzak pencere sağlayıcıya gitmeden "ufuk dışı"', async () => {
  const r = await get(S.placeBungalow);
  assert.deepEqual([r.status, r.body.sea, paths()], [200, { status: 'not_applicable', fetchedAt: null, days: [] }, ['/v1/air-quality']]);
  stub.surroundingCalls.length = 0;
  const day = (n: number) => addDays(istanbulDate(Date.now()), n);
  const far = await get(S.placeGlamping, `?from=${day(12)}&to=${day(13)}`);
  assert.deepEqual([far.status, far.body.air.status, far.body.sea.status, far.body.sky.length, paths()], [200, 'out_of_range', 'out_of_range', 2, []]);
});

test('sağlayıcı düşünce: gökyüzü yine döner, bölüm "yok"; eski değer varsa yaşıyla verilir (EXC-01)', async () => {
  stub.surroundings = 'http500';
  const down = await get(S.placeGlamping);
  assert.deepEqual([down.status, down.body.air.status, down.body.sea.status, down.body.sky.length], [200, 'unavailable', 'unavailable', 7]);
  assert.ok(!down.body.attribution.some((a) => a.includes('Copernicus')));

  stub.surroundings = 'ok';
  await get(S.placeGlamping);
  // Dört saat önce alınmış gibi: tazeliği geçti, 12 saati geçmedi.
  for (const key of await valkey.keys('wx[as]:*')) {
    const v = JSON.parse((await valkey.get(key)) ?? '{}') as { f: number };
    await valkey.set(key, JSON.stringify({ ...v, f: v.f - 4 * 3_600_000 }));
  }
  stub.surroundings = 'http500';
  const stale = await get(S.placeGlamping);
  assert.deepEqual([stale.body.air.status, stale.body.sea.status, stale.body.air.days.length], ['stale', 'stale', 5]);
  assert.ok(Date.now() - Date.parse(stale.body.air.fetchedAt ?? '') > 3 * 3_600_000);
});

test('yayında olmayan, olmayan ve biçimsiz kimlik aynı 404; bozuk pencere 422 (AZ-04, INP-01)', async () => {
  for (const id of [S.placeDraft, uuidv7(), 'x']) assert.deepEqual([(await get(id)).status, (await get(id)).body.code], [404, 'not-found'], id);
  const day = (n: number) => addDays(istanbulDate(Date.now()), n);
  for (const q of ['?from=2027-02-30', `?from=${day(3)}&to=${day(2)}`, `?from=${day(0)}&to=${day(30)}`, '?gun=1']) assert.ok([400, 422].includes((await get(S.placeGlamping, q)).status), q);
  assert.equal(stub.surroundingCalls.length, 0);
});
