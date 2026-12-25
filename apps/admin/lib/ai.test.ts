// A-15 AI yönetimi (ADM-11): tutarın okunması ve yazılması, bütçe ve fiyat kuralları, kullanım toplamları, engeller ve kod
// adları; listelerin ve sınırların sözleşmeyle eşliği. Çağrı kodlarının sunucu ve AI servisiyle eşliği:
// apps/api/test/contract/panel-labels.unit.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  addDays, AI_SERVICE_TONE, aiAlerts, aiBlockers, BUDGET_FIELDS, BUDGET_MAX, budgetChanges, type BudgetField, budgetForm, CALL_STATUSES, CALL_TONE, isMoney, istanbulDay, lastDays, limitOf, meter, meterText,
  parseUsd, perDay, priceForm, priceJump, PURPOSES, raisesSpend, readBudget, readCode, readPrice, rejectShare, share, totals, usdInput, usdText,
} from './ai.ts';
import type { AiBudgetLimits, AiPrice, AiStatus, AiUsage } from './api';
import { attentionItems } from './attention.ts';
import { aiEn, aiTr } from './i18n-ai.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const yaml = createRequire(join(ROOT, 'packages', 'contract', 'package.json'))('yaml') as { parse: (s: string) => unknown };
const LIMITS: AiBudgetLimits = {
  user: { parse: 30, narrate: 20, summary: 5, costMicros: 50_000 }, guest: { parse: 10, narrate: 10, summary: 0, costMicros: 20_000 },
  anonymousPoolMicros: 2_000_000, globalDayMicros: 10_000_000, globalMonthMicros: 300_000_000,
};
const PRICE: AiPrice = {
  id: '01900000-0000-7000-8000-000000000001', provider: 'ornek', model: 'ornek-kucuk-1', modelVersion: null, inputMicrosPerMtok: 250_000, outputMicrosPerMtok: 1_500_000,
  cacheReadMicrosPerMtok: null, cacheWriteMicrosPerMtok: null, regionMultiplier: 1.1, currency: 'USD', sourceUrl: 'https://ornek.example/fiyat', verifiedAt: '2026-12-01T00:00:00Z',
  validFrom: '2026-12-01T00:00:00Z', validTo: null, reason: null, createdBy: null, createdByName: null,
};

test('tutar: küçük harcama sıfır görünmez, sınır ve fiyat yuvarlanmaz', () => {
  const tr = (n: number, exact = false) => usdText(n, 'tr', exact).replaceAll(/\s/g, '');
  assert.equal(tr(0), '$0,00');
  assert.equal(tr(312), '$0,000312');
  assert.equal(tr(6_402), '$0,0064');
  assert.equal(tr(123_456), '$0,1235');
  assert.equal(tr(12_345_678), '$12,35');
  assert.equal(tr(1_234_567, true), '$1,234567');
  assert.equal(usdText(2_500_000, 'en').replaceAll(/\s/g, ''), '$2.50');
});

test('tutar okuma: virgül ve nokta aynıdır; iki anlama gelen yazım tahmin edilmez', () => {
  assert.deepEqual(['0,10', '1.5', '$300', '300 $', 'USD 2', '0,125', '0.000001'].map(parseUsd), [100_000, 1_500_000, 300_000_000, 300_000_000, 2_000_000, 125_000, 1]);
  assert.deepEqual(['1.500', '12,345'].map(parseUsd), ['ambiguous', 'ambiguous']);
  assert.deepEqual(['', '-1', '1e3', '1.000,50', '1,1234567', 'on', '١'].map(parseUsd), Array(7).fill('amount'));
  // Alana yazılan değer aynen geri okunur.
  for (const n of [0, 1, 50_000, 125_000, 1_500_000, 1_250_000, 3_125_000, 999_999_999, 10_000_000_000]) for (const lang of ['tr', 'en'] as const) assert.equal(parseUsd(usdInput(n, lang)), n, `${n} ${lang}`);
  assert.equal(usdInput(3_125_000, 'tr'), '3,1250');
  assert.equal(usdInput(null, 'tr'), '');
});

test('bütçe formu: kayıtlı sınır aynen döner; taşan, belirsiz ve sırası bozuk değer söylenir', () => {
  const form = budgetForm(LIMITS, 'tr');
  assert.equal(form['user.costMicros'], '0,05');
  assert.deepEqual(readBudget(form), { limits: LIMITS, issues: {} });
  const issue = (f: BudgetField, v: string) => readBudget({ ...form, [f]: v }).issues;
  assert.deepEqual(issue('user.parse', '501'), { 'user.parse': { code: 'calls', max: 500 } });
  assert.deepEqual(issue('user.parse', '1,5'), { 'user.parse': { code: 'calls', max: 500 } });
  assert.deepEqual(issue('user.costMicros', '5,01'), { 'user.costMicros': { code: 'money', max: BUDGET_MAX.actor } });
  assert.deepEqual(issue('globalMonthMicros', '1.500'), { globalMonthMicros: { code: 'ambiguous' } });
  assert.deepEqual(issue('anonymousPoolMicros', '11'), { anonymousPoolMicros: { code: 'over_day' } });
  assert.deepEqual(issue('globalDayMicros', '301'), { globalDayMicros: { code: 'over_month' } });
  // Bütçeyi kapatmak: gün 0 yazılınca kişisel sınırlar da sığmalı.
  assert.deepEqual(Object.keys(issue('globalDayMicros', '0')).sort(), ['anonymousPoolMicros', 'guest.costMicros', 'user.costMicros']);
});

test('bütçe onayı yalnız değişeni yazar; toplam yükselince uyarır', () => {
  const next = { ...LIMITS, user: { ...LIMITS.user, parse: 40 }, globalDayMicros: 12_000_000 };
  assert.deepEqual(budgetChanges(LIMITS, next), [{ field: 'user.parse', from: 30, to: 40 }, { field: 'globalDayMicros', from: 10_000_000, to: 12_000_000 }]);
  assert.equal(raisesSpend(LIMITS, next), true);
  assert.equal(raisesSpend(next, LIMITS), false);
  assert.equal(raisesSpend(LIMITS, { ...LIMITS, user: { ...LIMITS.user, parse: 40 } }), false);
});

test('doluluk: süren çağrıya ayrılan tutar sayılır; sınır 0 ise kapalıdır', () => {
  assert.deepEqual(meter(100, 79), { percent: 79, tone: 'pos' });
  assert.deepEqual(meter(100, 70, 10), { percent: 80, tone: 'warn' });
  assert.deepEqual(meter(100, 99.9), { percent: 99, tone: 'warn' });
  assert.deepEqual(meter(100, 120), { percent: 120, tone: 'neg' });
  assert.deepEqual(meter(0, 50), { percent: 0, tone: 'off' });
});

test('doluluk metni çubukla aynı tutarı söyler (D8-04)', () => {
  const usd = (n: number) => `$${n}`;
  for (const [t, held, off] of [
    [aiTr.budget, '$100 / $100: harcanan $20, süren çağrılara ayrılan $80', 'Sınır 0: çağrı yok'],
    [aiEn.budget, '$100 / $100: $20 spent, $80 reserved for running calls', 'Limit is 0: no calls'],
  ] as const) {
    assert.equal(meter(100, 20, 80).percent, 100);
    assert.equal(meterText(t, usd, 100, 20, 80), held);
    // Ayrılan yokken tutar iki kez sayılmaz; sınır sıfırken açık bir bütçe duyurulmaz.
    assert.equal(meterText(t, usd, 100, 20), '$20 / $100');
    assert.equal(meterText(t, usd, 0, 20, 80), off);
  }
});

test('fiyat formu: kaynağa bakılan gün boş gelir; adres, tarih ve tutar denetlenir', () => {
  const today = '2026-12-25';
  const form = { ...priceForm(PRICE, 'baska-model', 'tr'), verifiedOn: today };
  assert.equal(priceForm(PRICE, null, 'tr').verifiedOn, '');
  assert.equal(priceForm(null, 'beklenen-model', 'tr').model, 'beklenen-model');
  assert.deepEqual(readPrice(form, today), {
    issues: {},
    value: {
      provider: 'ornek', model: 'ornek-kucuk-1', modelVersion: null, inputMicrosPerMtok: 250_000, outputMicrosPerMtok: 1_500_000, cacheReadMicrosPerMtok: null, cacheWriteMicrosPerMtok: null,
      regionMultiplier: 1.1, sourceUrl: 'https://ornek.example/fiyat', verifiedOn: today,
    },
  });
  const issues = (over: Partial<typeof form>) => readPrice({ ...form, ...over }, today).issues;
  for (const sourceUrl of ['http://ornek.example/fiyat', 'https://ali:gizli@ornek.example/', 'https://localhost/', 'javascript:alert(1)', 'ornek.example']) assert.deepEqual(issues({ sourceUrl }), { sourceUrl: 'url' }, sourceUrl);
  assert.deepEqual([issues({ verifiedOn: '' }), issues({ verifiedOn: '2026-12-26' }), issues({ verifiedOn: '2026-11-24' }), issues({ verifiedOn: '2026-11-25' })], [{ verifiedOn: 'day' }, { verifiedOn: 'future' }, { verifiedOn: 'old' }, {}]);
  assert.deepEqual([issues({ input: '0' }), issues({ output: '1001' }), issues({ cacheRead: '3.125' })], [{ input: 'price' }, { output: 'price' }, { cacheRead: 'ambiguous' }]);
  assert.deepEqual([issues({ region: '0,4' }), issues({ region: '1,1234' }), issues({ region: '5' })], [{ region: 'region' }, { region: 'region' }, {}]);
  assert.deepEqual([issues({ provider: 'Örnek' }), issues({ model: 'a b' }), issues({ modelVersion: 'v/1' })], [{ provider: 'provider' }, { model: 'model' }, { modelVersion: 'version' }]);
  const value = readPrice(form, today).value;
  assert.ok(value !== null);
  assert.equal(priceJump(PRICE, value), false);
  assert.equal(priceJump(PRICE, { ...value, inputMicrosPerMtok: 2_500_000 }), true);
  assert.equal(priceJump(PRICE, { ...value, outputMicrosPerMtok: 150_000 }), true);
  assert.equal(priceJump(null, value), false);
});

test('kullanım: çağrısız gün de listede; ret oranı yalnız yanıtlardan hesaplanır', () => {
  const day = (date: string, purpose: 'parse' | 'narrate', calls: number, rejected: number) => ({ date, purpose, calls, succeeded: calls - rejected, rejected, failed: 0, denied: 1, inputTokens: 10, outputTokens: 5, costMicros: 100 });
  const usage: Pick<AiUsage, 'from' | 'to' | 'days'> = { from: '2026-12-30', to: '2027-01-02', days: [day('2026-12-30', 'parse', 4, 0), day('2026-12-30', 'narrate', 6, 3), day('2027-01-02', 'parse', 2, 1)] };
  assert.deepEqual(perDay(usage, '').map((d) => [d.date, d.calls, d.costMicros]), [['2026-12-30', 10, 200], ['2026-12-31', 0, 0], ['2027-01-01', 0, 0], ['2027-01-02', 2, 100]]);
  assert.deepEqual(perDay(usage, 'narrate').map((d) => d.calls), [6, 0, 0, 0]);
  const sum = totals(usage.days);
  assert.deepEqual([sum.calls, sum.denied, rejectShare(sum)], [12, 3, 33.3]);
  assert.equal(share(0, 0), null);
  assert.deepEqual(lastDays(7, '2027-01-03'), { from: '2026-12-28', to: '2027-01-03' });
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  // Gün İstanbul saatiyle döner (UTC+3).
  assert.equal(istanbulDay(new Date('2026-12-24T21:30:00Z')), '2026-12-25');
});

const status = (over: { state?: AiStatus['service']['state']; model?: Partial<AiStatus['model']> }): AiStatus => ({
  generatedAt: '2026-12-25T10:00:00Z', service: { state: over.state ?? 'up', errorCode: null, checkedAt: null, lastReportAt: null },
  model: { connected: true, reported: 'm-1', expected: 'm-1', priced: true, ...over.model }, reference: null, promptVersions: null, termsVersion: null, evaluation: null,
  breaker: { open: false, epoch: 0, minSamples: 50, maxRejectRate: 0.05, openedAt: null, sampleCount: null, rejectedCount: null, closedAt: null, closedByName: null, closeReason: null },
});

test('engeller: her eksik ayrı söylenir; hepsi tamamsa liste boştur', () => {
  const budget = { limits: LIMITS, readable: true };
  const on = [{ key: 'ai.enabled' as const, enabled: true }];
  assert.deepEqual(aiBlockers(status({}), budget, on), []);
  assert.deepEqual(aiBlockers(status({ state: 'not_configured', model: { connected: null, reported: null, expected: null, priced: false } }), budget, []), ['service_missing', 'flag']);
  assert.deepEqual(aiBlockers(status({ state: 'unknown', model: { connected: false } }), budget, on), ['service_unknown', 'llm']);
  assert.deepEqual(aiBlockers(status({ state: 'degraded', model: { reported: 'm-2' } }), budget, on), ['service_down', 'model_mismatch']);
  assert.deepEqual(aiBlockers(status({ model: { expected: null, priced: false } }), budget, on), ['model_unset']);
  assert.deepEqual(aiBlockers(status({ model: { priced: false } }), budget, on), ['price']);
  assert.deepEqual(aiBlockers(status({}), { ...budget, readable: false }, on), ['budget_unreadable']);
  assert.deepEqual(aiBlockers(status({}), { ...budget, limits: { ...LIMITS, globalMonthMicros: 0 } }, on), ['budget_zero']);
});

test('uyarılar: AI kapalıyken hiçbiri çıkmaz; açıkken bütçe, servis ve devre kesici ayrı görünür', () => {
  const ai = { costTodayMicros: 0, dayLimitMicros: 1_000, enabled: true, service: 'up' as const, breakerOpen: false };
  assert.deepEqual(aiAlerts(ai), { service: false, breaker: false, budget: null, closed: false });
  assert.deepEqual(aiAlerts({ ...ai, costTodayMicros: 850 }).budget, { percent: 85, full: false });
  assert.deepEqual(aiAlerts({ ...ai, costTodayMicros: 1_000 }).budget, { percent: 100, full: true });
  assert.deepEqual(aiAlerts({ ...ai, dayLimitMicros: 0 }), { service: false, breaker: false, budget: null, closed: true });
  assert.deepEqual(aiAlerts({ costTodayMicros: 5_000, dayLimitMicros: 0, enabled: false, service: 'down', breakerOpen: true }), { service: false, breaker: false, budget: null, closed: false });
  assert.equal(typeof attentionItems, 'function');
});

test('kod okuma: http, ret ve sabit kod', () => {
  assert.deepEqual(readCode('http_503'), { kind: 'http', status: '503' });
  assert.deepEqual(readCode('v4_numeric_in_text'), { kind: 'reject', by: 'ai', reason: 'numeric_in_text' });
  assert.deepEqual(readCode('s3_language'), { kind: 'reject', by: 'ai', reason: 'language' });
  assert.deepEqual(readCode('r_length'), { kind: 'reject', by: 'api', reason: 'length' });
  for (const c of ['schema', 'refusal', 'response_shape', 'budget_month', 'http_5']) assert.deepEqual(readCode(c), { kind: 'code' }, c);
});

test('listeler ve sınırlar sözleşmeyle aynı', () => {
  interface Prop { enum?: string[]; minimum?: number; maximum?: number; maxLength?: number; $ref?: string; properties?: Record<string, Prop> }
  const { schemas } = (yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: Record<string, Prop> } }).components;
  const same = (a: readonly string[], b: readonly string[] | undefined, what: string) => assert.deepEqual([...a].sort(), [...(b ?? [])].sort(), what);
  same(PURPOSES, schemas['AiPurpose']?.enum, 'AiPurpose');
  same(CALL_STATUSES, schemas['AiCall']?.properties?.['status']?.enum ?? schemas['AiCallStatus']?.enum, 'AiCall.status');
  same(Object.keys(CALL_TONE), CALL_STATUSES, 'CALL_TONE');
  const states = schemas['AiStatus']?.properties?.['service']?.properties?.['state']?.enum ?? schemas['AiServiceState']?.enum;
  same(Object.keys(AI_SERVICE_TONE), states, 'AiStatus.service.state');
  for (const p of [aiTr, aiEn]) {
    same(Object.keys(p.purposes), PURPOSES, 'purposes');
    same(Object.keys(p.statuses), CALL_STATUSES, 'statuses');
    same(Object.keys(p.statusHelp), CALL_STATUSES, 'statusHelp');
    same(Object.keys(p.states), states, 'states');
    same(Object.keys(p.actors), schemas['AiCall']?.properties?.['actorKind']?.enum, 'actors');
  }
  const limits = schemas['AiBudgetLimits']?.properties;
  const actor = schemas['AiActorLimits']?.properties;
  for (const f of BUDGET_FIELDS) {
    const [head, tail] = f.split('.') as [string, string | undefined];
    const p = tail === undefined ? limits?.[head] : actor?.[tail];
    const max = !isMoney(f) ? BUDGET_MAX.calls : tail !== undefined ? BUDGET_MAX.actor : f === 'globalMonthMicros' ? BUDGET_MAX.month : BUDGET_MAX.day;
    assert.deepEqual([p?.minimum, p?.maximum], [0, max], f);
    assert.equal(typeof limitOf(LIMITS, f), 'number');
  }
});
