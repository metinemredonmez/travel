// Gevşetme önerileri ve "Nasıl sıralıyoruz?" metninin saf kuralları (RAD-08 AC2, RAD-09 AC1). Veritabanı ve ağ yok;
// sayımın gerçek sorguyla yapıldığı uçtan uca testte (radar-relaxations.int.test.ts) denetlenir.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NormalizedQuery } from '../../src/modules/radar/query.js';
import { parseVersion } from '../../src/modules/radar/ranking.controller.js';
import { explainRanking, parseRanking, type Ranking } from '../../src/modules/radar/ranking.js';
import {
  formatDays,
  pickRelaxations,
  type Probed,
  probeGroup,
  type RelaxationCandidate,
  type RelaxationGroup,
  relaxationGroups,
} from '../../src/modules/radar/relaxations.js';
import { zonedToUtc } from '../../src/modules/radar/time-window.js';

// Pazartesi 14 Aralık 2026, 12:00 (İstanbul).
const NOW = Date.parse('2026-12-14T09:00:00Z');
const FORBIDDEN = /paket|her şey dahil|en ucuz/i;
const LABELS = new Map([
  ['lakeside', 'Göl kenarı'],
  ['quiet', 'Sakin'],
  ['pet_friendly', 'Evcil hayvan dostu'],
]);

function query(over: Partial<NormalizedQuery> = {}): NormalizedQuery {
  return {
    window: { start: zonedToUtc('2026-12-19', 9), end: zonedToUtc('2026-12-20', 19), nights: 1 },
    maxDriveMinutes: 120,
    party: { adults: 2, children: 0, pets: { count: 0, size: null } },
    budget: null,
    stay: { type: 'overnight', nights: 1, accommodationTypes: [] },
    vibe: [],
    regionIds: [],
    limit: 8,
    ...over,
  };
}

const kindOf = (groups: RelaxationGroup[]) => groups.map((g) => g.kind);
const group = (groups: RelaxationGroup[], kind: RelaxationGroup['kind']) => groups.find((g) => g.kind === kind) as RelaxationGroup;

test('gevşetme adayları: menzil adımları 240 dakikada kesilir; tavandaysa menzil önerisi yok', () => {
  const g = group(relaxationGroups(query(), LABELS, NOW), 'increase_range');
  assert.equal(g.pick, 'first');
  assert.deepEqual(g.candidates.map((c) => c.patch), [{ maxDriveMinutes: 150 }, { maxDriveMinutes: 180 }, { maxDriveMinutes: 210 }]);
  assert.deepEqual(g.candidates.map((c) => c.query.maxDriveMinutes), [150, 180, 210]);
  assert.equal(g.candidates[0]?.description, 'Menzili 150 dakikaya çıkar.');

  assert.deepEqual(group(relaxationGroups(query({ maxDriveMinutes: 195 }), LABELS, NOW), 'increase_range').candidates.map((c) => c.patch), [
    { maxDriveMinutes: 225 },
    { maxDriveMinutes: 240 },
  ]);
  assert.ok(!kindOf(relaxationGroups(query({ maxDriveMinutes: 240 }), LABELS, NOW)).includes('increase_range'));
});

test('gevşetme adayları: şart tek tek tercihe çevrilir (en çok 3), ikiden fazlaysa hepsi birlikte de denenir', () => {
  const vibe: NormalizedQuery['vibe'] = [
    { tag: 'lakeside', required: true },
    { tag: 'forest', required: false },
    { tag: 'quiet', required: true },
  ];
  const g = group(relaxationGroups(query({ vibe }), LABELS, NOW), 'required_to_preferred');
  assert.equal(g.pick, 'best');
  assert.deepEqual(g.candidates.map((c) => c.description), ['"Göl kenarı" şartını tercihe çevir.', '"Sakin" şartını tercihe çevir.']);
  // Dizi Merge Patch'te bütünüyle değişir: bütün etiketler aynı sırayla, yalnız biri tercihe döner.
  assert.deepEqual(g.candidates[0]?.patch, {
    vibe: {
      tags: [
        { tag: 'lakeside', required: false },
        { tag: 'forest', required: false },
        { tag: 'quiet', required: true },
      ],
    },
  });
  assert.deepEqual(g.candidates[0]?.query.vibe, (g.candidates[0]?.patch as { vibe: { tags: unknown } }).vibe.tags);
  assert.equal(g.fallback?.description, 'Şart etiketlerinin hepsini tercihe çevir.');
  assert.ok(g.fallback?.query.vibe.every((v) => !v.required));

  const single = group(relaxationGroups(query({ vibe: [{ tag: 'lakeside', required: true }] }), LABELS, NOW), 'required_to_preferred');
  assert.equal(single.fallback, null);
  const many = ['lakeside', 'quiet', 'forest', 'atv'].map((tag) => ({ tag: tag as NormalizedQuery['vibe'][number]['tag'], required: true }));
  assert.equal(group(relaxationGroups(query({ vibe: many }), LABELS, NOW), 'required_to_preferred').candidates.length, 3);
  // Sözlükte adı yoksa kod yazılır (uydurma ad yok).
  assert.equal(group(relaxationGroups(query({ vibe: [{ tag: 'atv', required: true }] }), LABELS, NOW), 'required_to_preferred').candidates[0]?.description, '"atv" şartını tercihe çevir.');

  // Evcil hayvanla aramada köpek kabulü politikadan süzülür; etiketi gevşetmek bir şey değiştirmez.
  const pets = query({
    party: { adults: 2, children: 0, pets: { count: 1, size: 'small' } },
    vibe: [{ tag: 'pet_friendly', required: true }],
  });
  assert.ok(!kindOf(relaxationGroups(pets, LABELS, NOW)).includes('required_to_preferred'));
  assert.ok(!kindOf(relaxationGroups(query({ vibe: [{ tag: 'lakeside', required: false }] }), LABELS, NOW)).includes('required_to_preferred'));
});

test('gevşetme adayları: tarih bir gün sonra, bir gün önce, bir hafta sonra; hazır seçim açık aralığa çevrilir', () => {
  const g = group(relaxationGroups(query(), LABELS, NOW), 'shift_dates');
  assert.equal(g.pick, 'best');
  assert.deepEqual(g.candidates.map((c) => c.description), [
    'Tarihi 20–21 Aralık (Pazar–Pazartesi) olarak değiştir.',
    'Tarihi 18–19 Aralık (Cuma–Cumartesi) olarak değiştir.',
    'Tarihi 26–27 Aralık (Cumartesi–Pazar) olarak değiştir.',
  ]);
  assert.deepEqual(g.candidates[0]?.patch, {
    timeWindow: { preset: null, start: '2026-12-20T06:00:00.000Z', end: '2026-12-21T16:00:00.000Z' },
  });
  assert.deepEqual(g.candidates[0]?.query.window, { start: Date.parse('2026-12-20T06:00:00Z'), end: Date.parse('2026-12-21T16:00:00Z'), nights: 1 });

  // Geçmişe düşen ve 60 günlük sınırı aşan kaydırma önerilmez.
  const today = query({ window: { start: zonedToUtc('2026-12-14', 13), end: zonedToUtc('2026-12-14', 19), nights: 0 }, stay: null });
  assert.deepEqual(group(relaxationGroups(today, LABELS, NOW), 'shift_dates').candidates.map((c) => c.description), [
    'Tarihi 15 Aralık (Salı) olarak değiştir.',
    'Tarihi 21 Aralık (Pazartesi) olarak değiştir.',
  ]);
  const far = query({ window: { start: zonedToUtc('2027-02-12', 9), end: zonedToUtc('2027-02-13', 19), nights: 1 } });
  assert.deepEqual(group(relaxationGroups(far, LABELS, NOW), 'shift_dates').candidates.map((c) => (c.patch.timeWindow as { start: string }).start), [
    '2027-02-11T06:00:00.000Z',
  ]);
});

test('gevşetme adayları: bütçe yalnız katıysa esnetilir; tutar korunur', () => {
  assert.ok(!kindOf(relaxationGroups(query(), LABELS, NOW)).includes('budget_flexible'));
  assert.ok(!kindOf(relaxationGroups(query({ budget: { perPersonMaxKurus: 100_000, mode: 'flexible' } }), LABELS, NOW)).includes('budget_flexible'));
  const g = group(relaxationGroups(query({ budget: { perPersonMaxKurus: 100_000, mode: 'strict' } }), LABELS, NOW), 'budget_flexible');
  assert.deepEqual(g.candidates[0]?.patch, { budget: { mode: 'flexible' } });
  assert.deepEqual(g.candidates[0]?.query.budget, { perPersonMaxKurus: 100_000, mode: 'flexible' });
  for (const c of relaxationGroups(query({ budget: { perPersonMaxKurus: 1, mode: 'strict' }, vibe: [{ tag: 'quiet', required: true }] }), LABELS, NOW).flatMap((x) => x.candidates)) {
    assert.ok(!FORBIDDEN.test(c.description), c.description);
  }
});

test('sayım: "first" ilk sonuç veren adayda durur; "best" en çoğu seçer; hiçbiri vermezse birleşik değişiklik denenir', async () => {
  const cand = (n: number): RelaxationCandidate => ({ kind: 'increase_range', description: `${n}`, patch: { n }, query: query({ maxDriveMinutes: n }) });
  const counts = new Map([
    [150, 0],
    [180, 2],
    [210, 5],
    [240, 0],
  ]);
  const asked: number[] = [];
  const count = (q: NormalizedQuery) => {
    asked.push(q.maxDriveMinutes);
    return Promise.resolve(counts.get(q.maxDriveMinutes) ?? 0);
  };
  const first: RelaxationGroup = { kind: 'increase_range', pick: 'first', candidates: [cand(150), cand(180), cand(210)], fallback: null };
  assert.deepEqual(await probeGroup(first, count), { candidate: first.candidates[1], count: 2 });
  assert.deepEqual(asked, [150, 180], 'ilk sonuçta durur');

  asked.length = 0;
  const best: RelaxationGroup = { ...first, pick: 'best' };
  assert.equal((await probeGroup(best, count))?.count, 5);
  assert.deepEqual(asked, [150, 180, 210]);

  const none: RelaxationGroup = { kind: 'required_to_preferred', pick: 'best', candidates: [cand(150), cand(240)], fallback: cand(180) };
  assert.deepEqual(await probeGroup(none, count), { candidate: none.fallback, count: 2 });
  assert.equal(await probeGroup({ ...none, fallback: null }, count), null);
});

test('öneri seçimi: en çok 3; çok plan getiren önce, eşitlikte tür sırası; sayı aynen yazılır', () => {
  const p = (kind: RelaxationCandidate['kind'], count: number): Probed => ({
    candidate: { kind, description: kind, patch: { k: kind }, query: query() },
    count,
  });
  const picked = pickRelaxations([p('budget_flexible', 2), p('shift_dates', 4), p('increase_range', 2), p('required_to_preferred', 1)]);
  assert.deepEqual(
    picked.map((r) => [r.kind, r.resultCount]),
    [
      ['shift_dates', 4],
      ['increase_range', 2],
      ['budget_flexible', 2],
    ],
  );
  assert.deepEqual(picked[0], { kind: 'shift_dates', description: 'shift_dates', patch: { k: 'shift_dates' }, resultCount: 4 });
  assert.deepEqual(pickRelaxations([]), []);
});

test('tarih metni: aynı ay, ay aşımı ve tek gün', () => {
  assert.equal(formatDays(zonedToUtc('2026-12-19', 9), zonedToUtc('2026-12-20', 19)), '19–20 Aralık (Cumartesi–Pazar)');
  assert.equal(formatDays(zonedToUtc('2026-12-31', 9), zonedToUtc('2027-01-01', 19)), '31 Aralık – 1 Ocak (Perşembe–Cuma)');
  assert.equal(formatDays(zonedToUtc('2026-12-19', 9), zonedToUtc('2026-12-19', 19)), '19 Aralık (Cumartesi)');
  // Gece yarısında biten pencere o günü kapsamaz.
  assert.equal(formatDays(zonedToUtc('2026-12-19', 9), zonedToUtc('2026-12-20', 0)), '19 Aralık (Cumartesi)');
});

test('"Nasıl sıralıyoruz?" (RAD-08 AC2): metin sürümün ağırlık ve parametrelerinden; ücretli sıralama yok', () => {
  const ranking = parseRanking({
    version: 3,
    w_vibe: '0.250',
    w_weather: '0.250',
    w_budget: '0.200',
    w_drive: '0.125',
    w_freshness: '0.125',
    w_diversity: '0.050',
    params: {
      weatherFullConfidenceLastLead: 7,
      weatherHorizonLastLead: 15,
      weatherLowConfidenceFactor: 0.4,
      weatherNeutral: 0.5,
      stormPenaltyPoints: 45,
      unknownRequiredTagPenalty: 0.2,
      budgetFullRatio: 0.9,
      budgetZeroRatio: 1.3,
      budgetNeutral: 0.5,
      driveExponent: 1.5,
      groupDriveMinWeight: 0.5,
      semanticBlendMax: 0.3,
    },
  }) as Ranking;
  const text = explainRanking(ranking);
  for (const part of ['his uyumu %25', 'hava %25', 'bütçe %20', 'yol süresi %12,5', 'verinin tazeliği %12,5', 'çeşitlilik %5']) {
    assert.ok(text.includes(part), part);
  }
  assert.ok(text.includes('8–15. günlerde ağırlık 0,4 ile çarpılır'));
  assert.ok(text.includes('en çok 0,9 iken tamdır ve oran 1,3 olduğunda sıfıra iner'));
  assert.ok(text.includes('45 puan düşülür'));
  assert.ok(text.includes('her "şart" etiketi için 5 puan düşülür'), '0,2 × 0,25 × 100');
  assert.ok(text.includes('Ücretli sıralama yoktur'));
  assert.ok(!FORBIDDEN.test(text));
});

test('sürüm parametresi (INP-01): pozitif tam sayı; sıfır, eksi, ondalık, metin ve tekrar 422', () => {
  assert.deepEqual(parseVersion(undefined), { version: null, error: null });
  assert.deepEqual(parseVersion('1'), { version: 1, error: null });
  assert.deepEqual(parseVersion('123456789'), { version: 123_456_789, error: null });
  for (const bad of ['0', '-1', '1.5', '01', 'abc', '', '1234567890', ['1', '2']]) {
    const r = parseVersion(bad);
    assert.equal(r.version, null, String(bad));
    assert.equal(r.error?.pointer, '#/query/version');
  }
});
