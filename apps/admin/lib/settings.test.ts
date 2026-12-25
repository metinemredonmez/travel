// A-10 Ayarlar ve A-11 Sıralama (ADM-09): bayrak uyarıları, ayar formlarının okunması, geri dönüş ve ağırlık kuralları; kod
// listelerinin ve sınırların sözleşmeyle, istek sınıflarının sunucuyla eşliği.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import type { FeatureFlag, RateLimitClass, Setting } from './api';
import { rankingEn, rankingTr, settingsEn, settingsTr } from './i18n-settings.ts';
import {
  CONTROLLER_FIELDS, controllerForm, controllerMissing, currentOf, FLAG_KEYS, heldByMaster, HISTORY_KEYS, legalWarning, percent, pointDiff, raisesMinimum, rateForm, readController, readRates, readWeights, REASON_MAX, REASON_MIN, RESULT_LIMITS, resultForm, sameValue, sameWeights,
  SETTING_KEYS, versionValue, weightForm, WEIGHTS, windowUnit,
} from './settings.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const yaml = createRequire(join(ROOT, 'packages', 'contract', 'package.json'))('yaml') as { parse: (s: string) => unknown };
const W = { vibe: 0.3, weather: 0.25, budget: 0.2, drive: 0.15, freshness: 0.05, diversity: 0.05 };
const CLASSES: RateLimitClass[] = [
  { name: 'read', windows: [{ windowSeconds: 60, defaultLimit: 120, minLimit: 24, maxLimit: 600 }] },
  { name: 'radar', windows: [{ windowSeconds: 60, defaultLimit: 10, minLimit: 2, maxLimit: 50 }, { windowSeconds: 86_400, defaultLimit: 100, minLimit: 20, maxLimit: 500 }] },
];

test('hukuk görüşü bekleyen bayrak yalnız açılırken uyarır', () => {
  assert.equal(legalWarning('ai.enabled', true), 'ai');
  assert.equal(legalWarning('ai.summary.enabled', true), 'ai');
  assert.equal(legalWarning('ledger.payout_info.enabled', true), 'payout');
  assert.equal(legalWarning('ai.enabled', false), null);
  assert.equal(legalWarning('beta.invite_required', true), null);
});

test('ana anahtar kapalıyken açık görünen özellik çalışmıyor sayılır', () => {
  const flags = (master: boolean) => [{ key: 'ai.enabled' as const, enabled: master }];
  assert.equal(heldByMaster({ key: 'ai.narration.enabled', enabled: true }, flags(false)), true);
  assert.equal(heldByMaster({ key: 'ai.narration.enabled', enabled: true }, flags(true)), false);
  assert.equal(heldByMaster({ key: 'ai.narration.enabled', enabled: false }, flags(false)), false);
  assert.equal(heldByMaster({ key: 'ai.enabled', enabled: false }, flags(false)), false);
  assert.equal(heldByMaster({ key: 'radar.anonymous.enabled', enabled: true }, flags(false)), false);
});

test('istek sınırları: varsayılanla dolar, yalnız değişen sınıf gönderilir', () => {
  const usual = rateForm({}, CLASSES);
  assert.deepEqual(usual, { 'read.0': '120', 'radar.0': '10', 'radar.1': '100' });
  assert.deepEqual(readRates(usual, CLASSES), { value: {}, issues: {} });
  assert.deepEqual(rateForm({ radar: [20, 200] }, CLASSES), { 'read.0': '120', 'radar.0': '20', 'radar.1': '200' });
  assert.deepEqual(readRates({ ...usual, 'radar.0': '20' }, CLASSES), { value: { radar: [20, 100] }, issues: {} });
  // Sınırın dışı, sayı olmayan ve uzun sürede daha küçük sınır.
  assert.deepEqual(readRates({ ...usual, 'read.0': '601' }, CLASSES).issues, { 'read.0': { code: 'range', min: 24, max: 600 } });
  assert.deepEqual(readRates({ ...usual, 'read.0': 'çok' }, CLASSES).issues, { 'read.0': { code: 'range', min: 24, max: 600 } });
  assert.deepEqual(readRates({ ...usual, 'radar.0': '40', 'radar.1': '30' }, CLASSES).issues, { 'radar.1': { code: 'order' } });
  assert.deepEqual([60, 3600, 86_400, 30].map(windowUnit), ['minute', 'hour', 'day', null]);
});

test('en eski mobil sürüm: boş sınır yok demektir; kısa yazım tamamlanır, bozuk yazım okunmaz', () => {
  assert.deepEqual(['', ' ', '1.4.0', '1.4', '2', '01.4.0'].map(versionValue), [null, null, '1.4.0', '1.4.0', '2.0.0', '1.4.0']);
  assert.deepEqual(['1.4.0-beta', '1.4.0.1', 'v1', '12345.0.0', '1..0'].map(versionValue), [undefined, undefined, undefined, undefined, undefined]);
  assert.equal(raisesMinimum(null, '1.0.0'), true);
  assert.equal(raisesMinimum('1.9.0', '1.10.0'), true);
  assert.equal(raisesMinimum('1.10.0', '1.9.0'), false);
  assert.equal(raisesMinimum('1.2.0', '1.2.0'), false);
  assert.equal(raisesMinimum('1.2.0', null), false);
});

test('geri dönüş bugünkü değerin sürümüyle istenir; aynı değer yeniden yazılmaz', () => {
  const flags = [{ key: 'ai.enabled', enabled: false, version: 4 }] as FeatureFlag[];
  const settings = [{ key: 'radar.result_limits', value: { anonymousMax: 5, defaultLimit: 8 }, version: 2 }] as unknown as Setting[];
  assert.deepEqual(currentOf({ kind: 'flag', key: 'ai.enabled' }, flags, settings), { value: false, version: 4 });
  assert.deepEqual(currentOf({ kind: 'setting', key: 'radar.result_limits' }, flags, settings), { value: { anonymousMax: 5, defaultLimit: 8 }, version: 2 });
  assert.equal(currentOf({ kind: 'setting', key: 'ai.enabled' }, flags, settings), null);
  assert.equal(currentOf({ kind: 'flag', key: 'kalkan.bayrak' }, flags, settings), null);
  assert.equal(sameValue({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 }), true);
  assert.equal(sameValue({ a: 1 }, { a: 1, b: undefined }), false);
  assert.equal(sameValue([1, 2], [2, 1]), false);
  assert.equal(sameValue(null, {}), false);
  assert.deepEqual(resultForm({ anonymousMax: 5, defaultLimit: 8 }), { anonymousMax: '5', defaultLimit: '8' });
});

test('ağırlıklar: yüzde yazılır, toplam 100 olmalı, sunucuya 0–1 arası gider', () => {
  const form = weightForm(W);
  assert.deepEqual(form, { vibe: '30', weather: '25', budget: '20', drive: '15', freshness: '5', diversity: '5' });
  const ok = readWeights(form);
  assert.deepEqual([ok.total, ok.bad], [100, []]);
  assert.equal(sameWeights(ok.weights, W), true);
  assert.equal(Math.round(WEIGHTS.reduce((n, k) => n + ok.weights[k], 0) * 1e6), 1e6);
  assert.equal(readWeights({ ...form, vibe: '31' }).total, 101);
  assert.deepEqual(readWeights({ ...form, vibe: '101', drive: '' }).bad, ['vibe', 'drive']);
  assert.equal(sameWeights(readWeights({ ...form, vibe: '29', drive: '16' }).weights, W), false);
  assert.deepEqual([percent(0.285), pointDiff(0.3, 0.25), pointDiff(0.1, 0.3), pointDiff(0.2, 0.2)], [28.5, -5, 20, 0]);
});

test('kod listeleri ve sınırlar sözleşmeyle, istek sınıflarının adı sunucuyla aynı', () => {
  type Prop = { enum?: string[]; minimum?: number; maximum?: number; minLength?: number; maxLength?: number };
  const { components: { schemas } } = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: Record<string, { properties: Record<string, Prop> }> } };
  assert.deepEqual([...FLAG_KEYS].sort(), schemas['FeatureFlag']?.properties['key']?.enum?.sort());
  // AI bütçesi A-15'te düzenlenir, geçmişi A-10'da da görünür (ADM-11).
  assert.deepEqual([...SETTING_KEYS, 'ai.budget'].sort(), schemas['Setting']?.properties['key']?.enum?.sort());
  assert.deepEqual([...HISTORY_KEYS].sort(), [...FLAG_KEYS, ...SETTING_KEYS, 'ai.budget'].sort());
  for (const p of [settingsTr, settingsEn]) for (const key of HISTORY_KEYS) assert.ok(Object.hasOwn(p.flags, key) || Object.hasOwn(p.names, key), key);
  assert.deepEqual([...WEIGHTS].sort(), Object.keys(schemas['RankingWeights']?.properties ?? {}).sort());
  for (const [key, { min, max }] of Object.entries(RESULT_LIMITS)) {
    const p = schemas['RadarResultLimits']?.properties[key];
    assert.deepEqual([p?.minimum, p?.maximum], [min, max], key);
  }
  for (const input of ['FlagUpdateInput', 'SettingUpdateInput', 'RollbackInput', 'RankingVersionInput', 'RankingActivateInput']) {
    const p = schemas[input]?.properties['reason'];
    assert.deepEqual([p?.minLength, p?.maxLength], [REASON_MIN, REASON_MAX], input);
  }
  const server = readFileSync(join(ROOT, 'apps', 'api', 'src', 'platform', 'runtime-settings.ts'), 'utf8').match(/TUNABLE_RATE_CLASSES = \[([^\]]+)\]/)?.[1] ?? '';
  const names = [...server.matchAll(/'([^']+)'/g)].map((x) => x[1] ?? '').sort();
  assert.ok(names.length > 5);
  for (const p of [settingsTr, settingsEn]) {
    assert.deepEqual(Object.keys(p.rates.classes).sort(), names);
    assert.deepEqual(Object.keys(p.flags).sort(), [...FLAG_KEYS].sort());
  }
  for (const p of [rankingTr, rankingEn]) assert.deepEqual(Object.keys(p.weights), [...WEIGHTS]);
});

test('veri sorumlusu formu (G-60; INP-01): boş alan null, boşluklar temizlenir, bozuk alan işaretlenir; alanlar sözleşmeyle aynı', () => {
  const spec = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: { LegalController: { required: string[] } } } };
  assert.deepEqual([...CONTROLLER_FIELDS], spec.components.schemas.LegalController.required);
  const empty = controllerForm({});
  assert.deepEqual(readController(empty), { value: Object.fromEntries(CONTROLLER_FIELDS.map((k) => [k, null])), bad: [] });
  const good = readController({ ...empty, name: '  Örnek   Ltd. ', address: 'Örnek Mah. 1. Sokak No: 1', email: 'kvkk@example.test', phone: '+90 212 000 00 00', mersis: '0123 4567 8901 2345' });
  assert.deepEqual([good.bad, good.value.name, good.value.phone, good.value.mersis], [[], 'Örnek Ltd.', '+902120000000', '0123456789012345']);
  assert.deepEqual(readController({ ...empty, address: 'kısa', email: 'adres', kep: 'x', phone: '0212', mersis: '12', hosting: 'x' }).bad, ['address', 'email', 'kep', 'phone', 'mersis', 'hosting']);
  assert.deepEqual(controllerMissing(readController(empty).value), ['name', 'address', 'email', 'hosting']);
  assert.deepEqual(controllerMissing({ ...good.value, hosting: 'Örnek, Türkiye' }), []);
  for (const m of [settingsTr, settingsEn]) for (const k of CONTROLLER_FIELDS) assert.ok(m.controller.fields[k] && m.controller.hints[k] && m.controller.bad[k], k);
});
