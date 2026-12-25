// Panelden değişen ayarların kuralı ve okuyucusu (ADM-09): sınırlar, varsayılana eşit değer, okunamayan depo (EXC-01),
// hız sınırına uygulanışı (RES-01), sıralama ağırlıkları (INP-01).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutionContext } from '@nestjs/common';
import { weightList } from '../../src/modules/backoffice/settings/ranking.controller.js';
import type { Db } from '../../src/platform/database.js';
import { ProblemException } from '../../src/platform/problem.js';
import { DEFAULT_POLICIES } from '../../src/platform/rate-limit.js';
import { AI_BUDGET_CLOSED, AI_BUDGET_MAX, ClientVersionGuard, parseSetting, rateClassBounds, RuntimeSettings, SETTING_DEFAULTS, SETTING_KEYS, SETTING_TTL_MS, TUNABLE_RATE_CLASSES } from '../../src/platform/runtime-settings.js';

/** `rows` her okumada çağrılır; hata atarsa depo okunamamıştır. */
const fakeDb = (rows: () => { key: string; value: unknown }[]) =>
  ({ selectFrom: () => ({ select: () => ({ execute: () => Promise.resolve().then(rows) }) }) }) as unknown as Db;

test('varsayılanlar kendi kurallarından geçer; panelden değişen her sınıf hız politikasında var', () => {
  for (const key of SETTING_KEYS) assert.deepEqual(parseSetting(key, SETTING_DEFAULTS[key]), { ok: true, value: SETTING_DEFAULTS[key] }, key);
  for (const name of TUNABLE_RATE_CLASSES) {
    assert.ok(DEFAULT_POLICIES[name], name);
    for (const b of rateClassBounds(name)) assert.ok(b.minLimit >= 1 && b.minLimit <= b.defaultLimit && b.defaultLimit <= b.maxLimit, name);
  }
});

test('istek sınırı: varsayılana eşit sınıf saklanmaz; miras alınan ad ve eksik pencere kabul edilmez', () => {
  const all = Object.fromEntries(TUNABLE_RATE_CLASSES.map((n) => [n, rateClassBounds(n).map((b) => b.defaultLimit)]));
  assert.deepEqual(parseSetting('rate_limits', all), { ok: true, value: {} });
  for (const raw of [JSON.parse('{"__proto__": [1]}'), { constructor: [1] }, { read: [] }, { read: [null] }, { read: [60.5] }, [], null, 'x']) {
    assert.equal(parseSetting('rate_limits', raw).ok, false, JSON.stringify(raw));
  }
});

test('okuyucu: 30 sn tutar; depo okunamazsa bilinen son değer, hiç okunmadıysa varsayılan; geçersiz kayıt varsayılana döner (EXC-01)', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let reads = 0;
  let mode: 'ok' | 'fail' | 'bad' = 'fail';
  const s = new RuntimeSettings(fakeDb(() => {
    reads++;
    if (mode === 'fail') throw new Error('bağlantı yok');
    return [{ key: 'radar.result_limits', value: mode === 'bad' ? { anonymousMax: 900 } : { anonymousMax: 4, defaultLimit: 9 } }, { key: 'rate_limits', value: {} }, { key: 'client.min_versions', value: { ios: null, android: null } }];
  }));
  assert.deepEqual(await s.get('radar.result_limits'), SETTING_DEFAULTS['radar.result_limits']);
  await s.get('radar.result_limits');
  assert.equal(reads, 1, 'okunamayan depo her istekte denenmez (RES-01)');
  mode = 'ok';
  t.mock.timers.tick(5_000);
  // Aynı anda gelen istekler tek okumayı bekler.
  await Promise.all([1, 2, 3].map(() => s.get('rate_limits')));
  assert.deepEqual([await s.get('radar.result_limits'), reads], [{ anonymousMax: 4, defaultLimit: 9 }, 2]);
  mode = 'fail';
  t.mock.timers.tick(SETTING_TTL_MS);
  assert.deepEqual([await s.get('radar.result_limits'), reads], [{ anonymousMax: 4, defaultLimit: 9 }, 3]);
  mode = 'bad';
  t.mock.timers.tick(5_000);
  assert.deepEqual(await s.get('radar.result_limits'), SETTING_DEFAULTS['radar.result_limits']);
});

test('AI bütçesi (AI-03): üst sınır, toplam sırası ve bilinmeyen alan; okunamayan ya da bozuk değer sıfır sınırdır (EXC-01)', async (t) => {
  const d = SETTING_DEFAULTS['ai.budget'];
  const at = (raw: unknown): string[] => {
    const r = parseSetting('ai.budget', raw);
    return r.ok ? [] : r.errors.map((e) => e.pointer);
  };
  assert.deepEqual(at(AI_BUDGET_CLOSED), [], 'sıfır sınır yazılabilir: harcama tümüyle kapanır');
  assert.deepEqual(at({ ...d, user: { ...d.user, parse: AI_BUDGET_MAX.calls + 1 } }), ['/value/user/parse']);
  assert.deepEqual(at({ ...d, guest: { ...d.guest, costMicros: 1.5 } }), ['/value/guest/costMicros']);
  assert.deepEqual(at({ ...d, globalDayMicros: d.globalMonthMicros + 1 }).length > 0, true, 'gün ayı aşamaz');
  assert.ok(at({ ...d, user: { ...d.user, costMicros: AI_BUDGET_MAX.actorCostMicros }, globalDayMicros: 1_000 }).length > 0, 'kişisel sınır günü aşamaz');
  assert.ok(at({ ...d, anonymousPoolMicros: d.globalDayMicros + 1 }).length > 0, 'ortak pay günü aşamaz');
  for (const raw of [null, [], {}, 'x', { ...d, extra: 1 }, { ...d, user: { ...d.user, extra: 1 } }, { ...d, user: null }]) assert.ok(at(raw).length > 0, JSON.stringify(raw));

  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let rows: () => { key: string; value: unknown }[] = () => {
    throw new Error('bağlantı yok');
  };
  const s = new RuntimeSettings(fakeDb(() => rows()));
  assert.deepEqual(await s.get('ai.budget'), AI_BUDGET_CLOSED, 'hiç okunmadı');
  for (const [value, expected] of [[d, d], [{ ...d, globalDayMicros: -1 }, AI_BUDGET_CLOSED]] as const) {
    rows = () => [{ key: 'ai.budget', value }];
    t.mock.timers.tick(SETTING_TTL_MS);
    assert.deepEqual(await s.get('ai.budget'), expected);
  }
});

test('en eski sürüm kapısı: yalnız okunabilen ve gerçekten eski mobil sürüm durur', async () => {
  const guard = new ClientVersionGuard({ get: () => Promise.resolve({ ios: '1.10.0', android: null }) } as unknown as RuntimeSettings);
  const run = (v: unknown) => guard.canActivate({ switchToHttp: () => ({ getRequest: () => ({ headers: { 'x-client-version': v } }) }) } as unknown as ExecutionContext);
  for (const v of [undefined, 'web/1.0.0', 'android/0.0.1', 'ios/1.10.0', 'ios/1.10', 'ios/2.0.0-beta.1', 'ios/', 'ios/1.9.0 OR 1=1', ['ios/1.0.0']]) assert.equal(await run(v), true, String(v));
  for (const v of ['ios/1.9.99', 'ios/0.9.0', 'ios/1.9']) await assert.rejects(run(v), (e) => e instanceof ProblemException && e.init.code === 'client-version-unsupported', v);
});

test('ağırlıklar: toplam tam 1,00 ve en çok iki ondalık; kayan nokta toplamı yanıltmaz', () => {
  const w = { vibe: 0.3, weather: 0.25, budget: 0.15, drive: 0.15, freshness: 0.1, diversity: 0.05 };
  assert.deepEqual(weightList(w), { values: ['0.30', '0.25', '0.15', '0.15', '0.10', '0.05'], errors: [] });
  assert.equal(weightList({ ...w, vibe: 0.29 }).errors[0]?.detail, 'Ağırlıkların toplamı 1,00 olmalıdır; şu an 0,99.');
  assert.deepEqual(weightList({ ...w, vibe: 0.305 }).errors.map((e) => e.pointer), ['/weights/vibe']);
});
