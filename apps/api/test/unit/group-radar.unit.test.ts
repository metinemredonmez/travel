// Grup radarının saf kuralları (GRP-05 AC3, AC5–AC7; PRD §4.3): katılımcılardan sorgu, bütçe, etiket oyları,
// evcil hayvan, tarih seçeneği penceresi; grup yol değeri ve oylu his değeri. Veritabanı ve ağ yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellFromPoint } from '../../src/modules/geo/cells.js';
import { buildGroupQuery, type GroupParticipant, type GroupRadarRequest } from '../../src/modules/radar/group-query.js';
import { parseRanking, type Ranking } from '../../src/modules/radar/ranking.js';
import { driveValue, groupDriveValue, vibeValue } from '../../src/modules/radar/scoring.js';

const RANKING = parseRanking({
  version: 1,
  w_vibe: '0.300',
  w_weather: '0.250',
  w_budget: '0.150',
  w_drive: '0.150',
  w_freshness: '0.100',
  w_diversity: '0.050',
  params: {
    weatherFullConfidenceLastLead: 7,
    weatherHorizonLastLead: 15,
    weatherLowConfidenceFactor: 0.5,
    weatherNeutral: 0.5,
    stormPenaltyPoints: 40,
    unknownRequiredTagPenalty: 0.15,
    budgetFullRatio: 0.8,
    budgetZeroRatio: 1.2,
    budgetNeutral: 0.5,
    driveExponent: 1.5,
    groupDriveMinWeight: 0.5,
    semanticBlendMax: 0.3,
  },
}) as Ranking;
/** Pazartesi 12:00 (Europe/Istanbul). */
const NOW = Date.parse('2026-12-14T09:00:00Z');
const KADIKOY = cellFromPoint(40.99, 29.03);
const BESIKTAS = cellFromPoint(41.043, 29.007);

function person(over: Partial<GroupParticipant> = {}): GroupParticipant {
  return {
    origin: null,
    maxDriveMinutes: null,
    budgetPerPersonKurus: null,
    budgetMode: null,
    requiredTags: [],
    preferredTags: [],
    pets: { count: 0, size: null },
    ...over,
  };
}

const request = (participants: GroupParticipant[], over: Partial<GroupRadarRequest> = {}): GroupRadarRequest => ({
  tripId: '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10',
  window: { timeWindow: { preset: 'next_weekend' } },
  participants,
  ...over,
});

test('grup yol değeri (PRD §4.3): 0,5 · en düşük + 0,5 · ortalama; menzil dışı 0; boşsa 0', () => {
  assert.equal(groupDriveValue(RANKING, [1, 0.5, 0]), 0.25);
  assert.equal(groupDriveValue(RANKING, [0.8, 0.8]), 0.8);
  assert.equal(groupDriveValue(RANKING, [0.6]), 0.6);
  assert.equal(groupDriveValue(RANKING, []), 0);
  // Üye bazında: 60/120 dk → 1 − 0,5^1,5.
  const a = driveValue(RANKING, 60, 120);
  const b = driveValue(RANKING, 90, 90);
  assert.equal(b, 0);
  assert.ok(Math.abs(groupDriveValue(RANKING, [a, b]) - 0.25 * a) < 1e-12);
});

test('oylu his (AC3): karşılanan oy / toplam oy; oy yoksa eşit ağırlık; tercih yoksa 1', () => {
  const plan = new Set(['lakeside']);
  assert.equal(vibeValue(['lakeside', 'quiet'], plan, new Map([['lakeside', 3], ['quiet', 1]])), 0.75);
  assert.equal(vibeValue(['lakeside', 'quiet'], plan), 0.5);
  assert.equal(vibeValue([], plan, new Map()), 1);
});

test('grup sorgusu (AC3, AC6, AC7): sert filtre yalnız çıkışı olanlar; en düşük bütçe, biri sıkıysa sıkı; etiket oyları; evcil hayvan toplamı', () => {
  assert.ok(KADIKOY && BESIKTAS);
  const r = buildGroupQuery(
    request(
      [
        person({ origin: { cellStored: KADIKOY.stored, districtId: null }, maxDriveMinutes: 120, budgetPerPersonKurus: 300_000, budgetMode: 'flexible', requiredTags: ['parking'], preferredTags: ['lakeside'], pets: { count: 1, size: 'small' } }),
        person({ origin: { cellStored: BESIKTAS.stored, districtId: null }, maxDriveMinutes: 90, budgetPerPersonKurus: 200_000, budgetMode: 'strict', preferredTags: ['lakeside', 'quiet', 'lakeside'], pets: { count: 1, size: 'large' } }),
        person({ budgetPerPersonKurus: null, preferredTags: [] }),
      ],
      { vibe: { tags: [{ tag: 'lakeside', required: false }, { tag: 'forest', required: true }] }, limit: 5 },
    ),
    NOW,
  );
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.query.party, { adults: 3, children: 0, pets: { count: 2, size: 'large' } });
  assert.deepEqual(r.query.budget, { perPersonMaxKurus: 200_000, mode: 'strict' });
  assert.equal(r.query.maxDriveMinutes, 120);
  assert.equal(r.query.limit, 5);
  assert.deepEqual(r.query.vibe, [{ tag: 'lakeside', required: false }, { tag: 'forest', required: true }]);
  assert.deepEqual(r.group.members.map((m) => [m.cellStored, m.maxDriveMinutes, m.lat]), [
    [KADIKOY.stored, 120, KADIKOY.lat],
    [BESIKTAS.stored, 90, BESIKTAS.lat],
  ]);
  assert.deepEqual(r.group.requiredTags, ['parking']);
  assert.deepEqual(r.group.tagVotes, [{ tag: 'lakeside', votes: 3 }, { tag: 'quiet', votes: 1 }], 'aynı üyenin tekrarı bir oy; istek bir oy');
  assert.deepEqual(r.summary, { memberCount: 3, unconstrainedCount: 1, budgetApplied: true, budgetMode: 'strict' });

  const flexible = buildGroupQuery(
    request([person({ origin: { cellStored: KADIKOY.stored, districtId: null }, maxDriveMinutes: 60, budgetPerPersonKurus: 100_000, budgetMode: 'flexible' })]),
    NOW,
  );
  assert.ok(flexible.ok);
  assert.deepEqual([flexible.query.budget?.mode, flexible.summary.budgetMode, flexible.query.party.pets], ['flexible', 'flexible', { count: 0, size: null }]);
  const noBudget = buildGroupQuery(request([person({ origin: { cellStored: KADIKOY.stored, districtId: null }, maxDriveMinutes: 60 })]), NOW);
  assert.ok(noBudget.ok);
  assert.deepEqual([noBudget.query.budget, noBudget.summary.budgetApplied, noBudget.summary.budgetMode], [null, false, null]);
});

test('grup sorgusu sınırları: çıkışı olan yoksa, 20 kişiyi ya da 5 evcil hayvanı aşarsa kök 422', () => {
  const k = KADIKOY?.stored ?? '';
  const errors = (ps: GroupParticipant[]) => {
    const r = buildGroupQuery(request(ps), NOW);
    return r.ok ? [] : r.errors.map((e) => `${e.pointer} ${e.code}`);
  };
  assert.deepEqual(errors([person({ maxDriveMinutes: 120 }), person({ origin: { cellStored: k, districtId: null } })]), [' invariant']);
  const someone = person({ origin: { cellStored: k, districtId: null }, maxDriveMinutes: 120 });
  assert.deepEqual(errors([someone, ...Array.from({ length: 20 }, () => person())]), [' invariant']);
  assert.deepEqual(errors([someone, ...Array.from({ length: 20 }, () => person())].slice(0, 20)), []);
  assert.deepEqual(errors([someone, person({ pets: { count: 3, size: 'small' } }), person({ pets: { count: 3, size: 'small' } })]), [' invariant']);
});

test('tarih seçeneği (AC5): ilk gün 09:00 – son gün 19:00; geçmiş başlangıç sonraki tam saat; hatalar seçeneğe yazılır', () => {
  const k = KADIKOY?.stored ?? '';
  const ps = [person({ origin: { cellStored: k, districtId: null }, maxDriveMinutes: 120 })];
  const window = (startDate: string, endDate: string) => {
    const r = buildGroupQuery(request(ps, { window: { dateOption: { startDate, endDate } } }), NOW);
    return r.ok ? { start: new Date(r.query.window.start).toISOString(), end: new Date(r.query.window.end).toISOString(), nights: r.query.window.nights } : r.errors.map((e) => `${e.pointer} ${e.code}`);
  };
  assert.deepEqual(window('2026-12-19', '2026-12-20'), { start: '2026-12-19T06:00:00.000Z', end: '2026-12-20T16:00:00.000Z', nights: 1 });
  assert.deepEqual(window('2026-12-14', '2026-12-14'), { start: '2026-12-14T09:00:00.000Z', end: '2026-12-14T16:00:00.000Z', nights: 0 }, 'bugün: şimdiden');
  assert.deepEqual(window('2027-02-20', '2027-02-21'), ['/dateOptionId max']);
  assert.deepEqual(window('2026-12-19', '2026-12-26'), ['/dateOptionId max'], 'en çok 3 gece');
  // İstekteki pencerenin hatası kendi alanında kalır.
  const own = buildGroupQuery(request(ps, { window: { timeWindow: { start: '2026-12-13T09:00:00Z', end: '2026-12-13T19:00:00Z' } } }), NOW);
  assert.deepEqual(own.ok ? [] : own.errors.map((e) => e.pointer), ['/timeWindow/start']);
});
