import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImportRule, PlaceCandidate } from './api.ts';
import { CANDIDATE_STATUSES, CANDIDATE_TONE, candidateHead, candidatePlaceForm, codeValue, convertible, mainCodes, REJECT_REASONS, ruleBody, ruleForm, rulePatch, RUN_STATUSES, RUN_TONE, webAddress, wholeNumber, wordItems } from './candidates.ts';
import { candidatesEn, candidatesTr } from './i18n-candidates.ts';

const rule: ImportRule = {
  id: '01900000-0000-7000-8000-000000000001', name: 'Sapanca kamp', source: 'overture', sourceName: 'Overture', regionId: '01900000-0000-7000-8000-000000000002', regionName: 'Sapanca', radiusKm: 25, category: 'accommodation', codes: ['campground'],
  minConfidence: 0.6, requireContact: false, requiredWords: [], bannedWords: ['yurt'], maxPerRun: 20, everyHours: 24, active: true, nextRunAt: null, lastRun: null, newCount: 0, candidateCount: 0, updatedByName: 'Deneme', updatedAt: '2026-12-24T10:00:00Z', version: 3,
};

test('tür kodu: boşluk ve tire alt çizgi olur; Türkçe harf ve kısa metin kod değil', () => {
  assert.equal(codeValue(' Camp-Ground '), 'camp_ground');
  for (const raw of ['', 'a', 'göl', 'x'.repeat(61), 'a.b', '../x']) assert.equal(codeValue(raw), null, raw);
});

test('listede üst başlık görünmez; yalnız üst başlık varsa o yazılır', () => {
  assert.deepEqual(mainCodes(['travel_and_transportation', 'accommodation', 'campground']), ['campground']);
  assert.deepEqual(mainCodes(['travel_and_transportation', 'accommodation']), ['accommodation']);
});

test('kelime listesi: virgül ve satır ayırır, tekrarı atar, harf içermeyen ya da uzun parçayı söyler', () => {
  assert.deepEqual(wordItems(' yurt, Lojman\nYURT ; misafir  evi,'), { words: ['yurt', 'Lojman', 'misafir evi'], bad: null });
  assert.deepEqual(wordItems('yurt, ??'), { words: ['yurt'], bad: '??' });
  assert.equal(wordItems('x'.repeat(41)).bad, 'x'.repeat(41));
  assert.deepEqual(wordItems(''), { words: [], bad: null });
});

test('sayı girişi: tam sayı ve aralık', () => {
  assert.equal(wholeNumber(' 25 ', 1, 100), 25);
  for (const raw of ['', '0', '101', '2.5', '-3', '1e2', 'on']) assert.equal(wholeNumber(raw, 1, 100), null, raw);
});

test('kural formu: kayıt forma, form gövdeye kayıpsız döner; değişmeyen kural için istek yok', () => {
  const { body, issues } = ruleBody(ruleForm(rule));
  assert.deepEqual(issues, {});
  assert.ok(body);
  assert.equal(rulePatch(rule, body), null);
  assert.deepEqual(rulePatch(rule, { ...body, radiusKm: null, active: false }), { radiusKm: null, active: false, version: 3 });
  const blank = ruleBody(ruleForm(null, 'overture'));
  assert.equal(blank.body, null);
  assert.deepEqual(blank.issues, { name: 'name', regionId: 'required', category: 'required', codes: 'codes' });
  const bad = ruleBody({ ...ruleForm(rule), codes: Array.from({ length: 21 }, (_, i) => `kod_${i}`), radiusKm: '0', minConfidence: '101', maxPerRun: '', requiredWords: '?', bannedWords: 'aa,bb,cc,dd,ee,ff,gg,hh,ii,jj,kk' });
  assert.deepEqual(bad.issues, { codes: 'codesMany', radiusKm: 'radius', minConfidence: 'percent', maxPerRun: 'max', requiredWords: 'word', bannedWords: 'wordsMany' });
});

test('dış verideki adres: yalnız http(s) bağlantı olur (WEB-01)', () => {
  assert.equal(webAddress('https://kamp.test/yol'), 'https://kamp.test/yol');
  for (const raw of [null, '', 'kamp.test', 'javascript:alert(1)', 'data:text/html,x', 'https://a:b@kamp.test/']) assert.equal(webAddress(raw), null, String(raw));
});

test('adaydan tesis formu: ad, konum ve adres dolu; alt tür boş; karar verilmiş aday dönüşmez', () => {
  const c = { name: 'Göl Kampı', location: { lat: 40.7, lon: 30.25 }, address: 'Sahil Yolu 1', regionId: rule.regionId, category: 'accommodation', status: 'duplicate' } as PlaceCandidate;
  const f = candidatePlaceForm(c);
  assert.deepEqual([f.name, f.lat, f.lon, f.addressText, f.subtype], ['Göl Kampı', '40.7', '30.25', 'Sahil Yolu 1', '']);
  assert.deepEqual(candidateHead(c), { regionId: rule.regionId, category: 'accommodation' });
  assert.deepEqual(CANDIDATE_STATUSES.filter((status) => convertible({ ...c, status })), ['new', 'duplicate']);
});

test('her durum, neden ve sonuç iki dilde de yazılı', () => {
  for (const t of [candidatesTr, candidatesEn]) {
    for (const s of CANDIDATE_STATUSES) assert.ok(t.statuses[s] && CANDIDATE_TONE[s]);
    for (const s of RUN_STATUSES) assert.ok(t.runs.statuses[s] && t.runs.help[s] && RUN_TONE[s]);
    for (const r of REJECT_REASONS) assert.ok(t.reasons[r]);
    assert.deepEqual([6, 24, 72, 168].map(t.rules.everyText).filter((x) => x === ''), []);
  }
});
