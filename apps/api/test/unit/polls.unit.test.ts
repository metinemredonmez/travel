// Oylamanın saf kuralları (GRP-06 AC1–AC4; GRP-07 AC3): Türkçe tarih etiketi, seçenek ve son tarih denetimi,
// tarih ve plan sonucu sırası, oy tekilliği. Veritabanı ve saat yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  closesAtError,
  dateLabel,
  dateOptionErrors,
  dateVoteErrors,
  EMPTY_TALLY,
  istanbulDate,
  planVoteErrors,
  rankDateResults,
  rankPlanResults,
  type Tally,
} from '../../src/modules/trips/poll-rules.js';

const tally = (t: Partial<Tally>): Tally => ({ ...EMPTY_TALLY, ...t });
const codes = (errors: { pointer: string; code: string }[]) => errors.map((e) => `${e.pointer} ${e.code}`);

test('etiket: aynı ay "15–16 Mayıs", ay geçişi "30 Mayıs – 1 Haziran", tek gün, yıl yalnız yıl değişince', () => {
  assert.equal(dateLabel('2027-05-15', '2027-05-16'), '15–16 Mayıs');
  assert.equal(dateLabel('2027-05-30', '2027-06-01'), '30 Mayıs – 1 Haziran');
  assert.equal(dateLabel('2027-08-14', '2027-08-14'), '14 Ağustos');
  assert.equal(dateLabel('2026-12-31', '2027-01-02'), '31 Aralık 2026 – 2 Ocak 2027');
});

test('İstanbul takvimi: UTC 21:30 ertesi gündür', () => {
  assert.equal(istanbulDate(Date.parse('2027-05-14T21:30:00Z')), '2027-05-15');
  assert.equal(istanbulDate(Date.parse('2027-05-14T20:59:00Z')), '2027-05-14');
});

test('seçenek (AC1): geçmiş, ters, 31 günden uzun, bir yıldan ileri ve geçersiz tarih reddedilir', () => {
  const today = '2027-05-10';
  assert.deepEqual(dateOptionErrors({ startDate: '2027-05-10', endDate: '2027-05-10' }, today, ''), []);
  assert.deepEqual(dateOptionErrors({ startDate: '2027-05-15', endDate: '2027-06-15' }, today, ''), [], 'tam 31 gün');
  const cases: [string, string, string[]][] = [
    ['2027-05-09', '2027-05-10', ['/startDate min']],
    ['2027-05-20', '2027-05-19', ['/endDate invariant']],
    ['2027-05-15', '2027-06-16', ['/endDate max']],
    ['2028-05-11', '2028-05-12', ['/startDate max']],
    ['2027-02-30', '2027-03-01', ['/startDate format']],
    ['2027-5-15', '2027-05-16', ['/startDate format']],
  ];
  for (const [startDate, endDate, want] of cases) {
    assert.deepEqual(codes(dateOptionErrors({ startDate, endDate }, today, '')), want, `${startDate}–${endDate}`);
  }
  assert.deepEqual(codes(dateOptionErrors({ startDate: '2027-05-09', endDate: '2027-05-08' }, today, '/options/2')), [
    '/options/2/startDate min',
    '/options/2/endDate invariant',
  ]);
});

test('son tarih (AC4): gelecekte ve en çok 90 gün; null ve verilmemiş serbest', () => {
  const now = Date.parse('2027-05-10T12:00:00Z');
  assert.equal(closesAtError(undefined, now), null);
  assert.equal(closesAtError(null, now), null);
  assert.equal(closesAtError('2027-05-11T12:00:00Z', now), null);
  assert.equal(closesAtError('2027-05-11T15:00:00+03:00', now), null);
  assert.equal(closesAtError('2027-05-10T12:00:00Z', now)?.code, 'min');
  assert.equal(closesAtError('2027-08-09T12:00:01Z', now)?.code, 'max');
  assert.equal(closesAtError('2027-05-11', now)?.code, 'format');
});

test('tarih sonucu (AC3): az "Uygun değil" önde, sonra çok "Uygun"; eşitlikte erken tarih ve paylaşılan sıra', () => {
  const options = [
    { id: 'c', startDate: '2027-05-29', endDate: '2027-05-30' },
    { id: 'a', startDate: '2027-05-15', endDate: '2027-05-16' },
    { id: 'b', startDate: '2027-05-22', endDate: '2027-05-23' },
    { id: 'd', startDate: '2027-05-15', endDate: '2027-05-17' },
  ];
  const tallies = new Map([
    ['a', tally({ yes: 3, no: 1 })],
    ['b', tally({ yes: 1, maybe: 4, no: 0 })],
    ['c', tally({ yes: 5, no: 1 })],
    ['d', tally({ yes: 3, no: 1 })],
  ]);
  const r = rankDateResults(options, tallies);
  // b hiç "Uygun değil" almadı → 1. c, a ve d birer "Uygun değil"; c'de en çok "Uygun" → 2. a ile d eşit → 3, erken bitiş önde.
  assert.deepEqual(
    r.map((x) => [x.optionId, x.rank]),
    [
      ['b', 1],
      ['c', 2],
      ['a', 3],
      ['d', 3],
    ],
  );
  assert.deepEqual(r[0], { optionId: 'b', rank: 1, yes: 1, maybe: 4, no: 0 });
  // Oy yoksa hepsi 1. sırada, tarih sırasıyla.
  assert.deepEqual(
    rankDateResults(options, new Map()).map((x) => [x.optionId, x.rank]),
    [
      ['a', 1],
      ['d', 1],
      ['b', 1],
      ['c', 1],
    ],
  );
});

test('plan sonucu (GRP-07 AC3): puan, eşitlikte birinci tercih, sonra eklenme sırası', () => {
  const options = [
    { id: 'x', createdAt: 3 },
    { id: 'y', createdAt: 1 },
    { id: 'z', createdAt: 2 },
  ];
  const tallies = new Map([
    ['x', tally({ points: 6, firstChoices: 2 })],
    ['y', tally({ points: 6, firstChoices: 1 })],
    ['z', tally({ points: 6, firstChoices: 2 })],
  ]);
  assert.deepEqual(
    rankPlanResults(options, tallies).map((x) => [x.optionId, x.rank, x.points, x.firstChoices]),
    [
      ['z', 1, 6, 2],
      ['x', 1, 6, 2],
      ['y', 3, 6, 1],
    ],
  );
});

test('oy tekilliği (AC2, BUS-02): aynı seçeneğe iki oy ve bilinmeyen seçenek; plan sırası tekrarsız', () => {
  const ids = new Set(['a', 'b', 'c']);
  assert.deepEqual(dateVoteErrors([{ optionId: 'a', value: 'yes' }, { optionId: 'b', value: 'no' }], ids), []);
  assert.deepEqual(codes(dateVoteErrors([{ optionId: 'a', value: 'yes' }, { optionId: 'a', value: 'no' }, { optionId: 'q', value: 'maybe' }], ids)), [
    '/votes/1/optionId invariant',
    '/votes/2/optionId reference_not_found',
  ]);
  assert.deepEqual(planVoteErrors([{ optionId: 'a', rank: 1 }, { optionId: 'b', rank: 2 }], ids), []);
  assert.deepEqual(codes(planVoteErrors([{ optionId: 'a', rank: 1 }, { optionId: 'a', rank: 2 }, { optionId: 'b', rank: 1 }], ids)), [
    '/rankings/1/optionId invariant',
    '/rankings/2/rank invariant',
  ]);
});
