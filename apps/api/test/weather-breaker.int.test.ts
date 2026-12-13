// Hava sağlayıcısı devre kesicisi uçtan uca (WX-01; 40 §11.2, ARC-05, RES-01). Ayrı dosya: süreç başına taze
// devre. Ardışık 5 hatadan sonra sağlayıcıya istek gitmez; yanıt yine 200 ve `unavailable` (RAD-06 AC3).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { WeatherForecasts } from '../src/modules/weather/forecasts.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { OpenMeteoStub } from './support/open-meteo-stub.js';

const stub = new OpenMeteoStub();
let app: NestExpressApplication;
let base = '';

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  await asOwner('DELETE FROM weather.forecast_cache');
  const stubUrl = await stub.start();
  useTestEnv({ WEATHER_PROVIDER: 'open_meteo', OPEN_METEO_BASE_URL: stubUrl });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
  await stub.close();
});

test('devre kesici: ardışık 5 sağlayıcı hatasından sonra istek gitmez; yanıt 200 ve unavailable', async () => {
  stub.mode = 'http500';
  const statuses: unknown[] = [];
  for (let i = 0; i < 7; i++) {
    const res = await fetch(`${base}/v1/places/${S.placeBungalow}/weather`);
    assert.equal(res.status, 200);
    statuses.push(((await res.json()) as { status: string }).status);
  }
  assert.deepEqual(statuses, Array(7).fill('unavailable'));
  assert.equal(stub.requests.length, 5);
  assert.equal(app.get(WeatherForecasts).breaker.state(), 'open');
  // Sağlayıcı düzelse de açık devre süresi (60 sn) dolmadan çağrı yapılmaz.
  stub.mode = 'ok';
  const res = await fetch(`${base}/v1/places/${S.placeCamp}/weather`);
  assert.equal(((await res.json()) as { status: string }).status, 'unavailable');
  assert.equal(stub.requests.length, 5);
});
