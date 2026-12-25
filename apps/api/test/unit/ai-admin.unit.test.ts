// AI yönetiminin saf kuralları (ADM-11): AI servisinin bildirimi kapalı küme olarak okunur (EXT-01), eski bilgiyle "çalışıyor"
// denmez (EXC-01), fiyat yalnız kaynağıyla yazılır (BUS-02), gün aralığı takvimle denetlenir (INP-01).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dayRangeQuery } from '../../src/modules/backoffice/admin-paging.js';
import { priceErrors } from '../../src/modules/backoffice/ai/ai.controller.js';
import { aiServiceState, readAiReport } from '../../src/platform/ai-status.js';
import { HEARTBEAT_FRESH_SECONDS } from '../../src/platform/heartbeat.js';
import type { FieldError } from '../../src/platform/problem.js';

const evaluation = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../ai/travel_ai/evals/result.json', import.meta.url)), 'utf8')) as Record<string, unknown>;
const report = () => ({
  ready: true,
  llm: { configured: false, model: 'none' },
  reference: { version: 'ref-1', generatedAt: '2026-12-25T10:00:00Z', tagVocabularyVersion: 1, maskingVersion: 1 },
  promptVersions: { parse: 'parse-v1', narrate: 'narrate-v1', summary: 'summary-v1' },
  termsVersion: 1,
  eval: structuredClone(evaluation) as Record<string, unknown> | null,
});

test('bildirim: depodaki gerçek değerlendirme sonucu okunur, bilinmeyen alan taşınmaz', () => {
  const ok = readAiReport({ ...report(), prompt: 'gizli metin' });
  assert.ok(ok !== null);
  assert.equal(ok.evaluation?.passed, true);
  assert.equal(ok.evaluation?.metrics.length, (evaluation['metrics'] as unknown[]).length);
  assert.doesNotMatch(JSON.stringify(ok), /gizli/);
  assert.equal(readAiReport({ ...report(), reference: null, eval: null })?.reference, null);
});

test('bildirim: biçime uymayan yanıt bütünüyle reddedilir', () => {
  const base = report();
  const bad: [string, unknown][] = [
    ['boş', null], ['dizi', []], ['metin', 'ok'],
    ['ready', { ...base, ready: 'true' }],
    ['model adı', { ...base, llm: { configured: true, model: '<b>x</b>' } }],
    ['eksik istem', { ...base, promptVersions: { parse: 'a', narrate: 'b' } }],
    ['uzun sürüm', { ...base, promptVersions: { ...base.promptVersions, parse: 'a'.repeat(61) } }],
    ['paket tarihi', { ...base, reference: { ...base.reference, generatedAt: 'dün' } }],
    ['kip', { ...base, eval: { ...evaluation, mode: 'elle' } }],
    ['ölçüm değeri', { ...base, eval: { ...evaluation, metrics: [{ code: 'x', value: '1', op: '==', limit: 1, hard: true }] } }],
    ['ölçüm kodu', { ...base, eval: { ...evaluation, metrics: [{ code: 'X Y', value: 1, op: '==', limit: 1, hard: true }] } }],
    ['çok ölçüm', { ...base, eval: { ...evaluation, metrics: Array(41).fill({ code: 'x', value: 1, op: '==', limit: 1, hard: true }) } }],
    ['küme sayısı', { ...base, eval: { ...evaluation, sets: { 'EV-P1': -1 } } }],
  ];
  for (const [what, raw] of bad) assert.equal(readAiReport(raw), null, what);
});

test('durum: taze kayıt çevrilir; kayıt yoksa ya da eskiyse bilinmiyordur', () => {
  const now = new Date('2026-12-25T10:00:00Z');
  const at = (seconds: number) => new Date(now.getTime() - seconds * 1000);
  assert.equal(aiServiceState(null, now), 'unknown');
  assert.deepEqual((['ready', 'not_ready', 'unreachable', 'not_configured'] as const).map((state) => aiServiceState({ state, checkedAt: at(1) }, now)), ['up', 'degraded', 'down', 'not_configured']);
  assert.equal(aiServiceState({ state: 'ready', checkedAt: at(HEARTBEAT_FRESH_SECONDS) }, now), 'up');
  assert.equal(aiServiceState({ state: 'ready', checkedAt: at(HEARTBEAT_FRESH_SECONDS + 1) }, now), 'unknown');
});

test('fiyat: kaynak https olmalı, tarih geleceğe ve otuz günden eskiye yazılamaz', () => {
  const ok = { sourceUrl: 'https://ornek.example/fiyat', verifiedOn: '2026-12-25', regionMultiplier: 1.1 };
  const pointers = (over: Partial<typeof ok>) => priceErrors({ ...ok, ...over }, '2026-12-25').map((e) => `${e.pointer} ${e.code}`);
  assert.deepEqual(pointers({}), []);
  for (const sourceUrl of ['http://ornek.example/', 'https://ali:gizli@ornek.example/', 'https://localhost/', 'https://ornek.example/a b', 'metin']) assert.deepEqual(pointers({ sourceUrl }), ['/sourceUrl format'], sourceUrl);
  assert.deepEqual(pointers({ verifiedOn: '2026-12-26' }), ['/verifiedOn max']);
  assert.deepEqual(pointers({ verifiedOn: '2026-11-25' }), []);
  assert.deepEqual(pointers({ verifiedOn: '2026-11-24' }), ['/verifiedOn min']);
  assert.deepEqual(pointers({ regionMultiplier: 1.0001 }), ['/regionMultiplier pattern']);
});

test('gün aralığı: iki uç da zorunlu, takvimde olmayan gün ve uzun aralık kabul edilmez', () => {
  const run = (q: Record<string, unknown>) => {
    const errors: FieldError[] = [];
    const value = dayRangeQuery(q, 92, errors);
    return { value, codes: errors.map((e) => e.code) };
  };
  assert.deepEqual(run({ from: '2026-10-01', to: '2026-12-31' }), { value: { from: '2026-10-01', to: '2026-12-31' }, codes: [] });
  assert.deepEqual(run({ from: '2026-09-30', to: '2026-12-31' }).codes, ['max']);
  assert.deepEqual(run({ from: '2026-12-25', to: '2026-12-24' }).codes, ['invariant']);
  assert.deepEqual(run({}).codes, ['required', 'required']);
  for (const from of ['2026-02-30', '2026-2-3', '25.12.2026', '']) assert.ok(run({ from, to: '2026-12-31' }).codes.length > 0, from);
  assert.equal(run({ from: ['2026-12-01', '2026-12-02'], to: '2026-12-31' }).value, undefined);
});
