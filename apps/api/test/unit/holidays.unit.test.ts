// Resmî tatil takvimi (RAD-13, G-13): uzun hafta sonu blokları, izin günüyle birleşme, arama penceresi ve adı söylenen tatil.
// Tarihler 0085'in ilk kayıtları (2027 ve 2028).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missingReligiousYears } from '../../src/modules/backoffice/catalog/holidays.controller.js';
import { longWeekendView } from '../../src/modules/radar/calendar.controller.js';
import { holidayWindow, isSearchable, searchWindow } from '../../src/modules/radar/calendar.js';
import { type LongWeekend, longWeekends, type PublishedHoliday } from '../../src/platform/holidays.js';

const h = (id: string, startsOn: string, endsOn = startsOn, eveHalfDay = false): PublishedHoliday => ({ id, nameTr: id, startsOn, endsOn, eveHalfDay });
const YEAR = [
  h('Yılbaşı', '2027-01-01'),
  h('Ramazan', '2027-03-09', '2027-03-11', true),
  h('23 Nisan', '2027-04-23'),
  h('1 Mayıs', '2027-05-01'),
  h('Kurban', '2027-05-16', '2027-05-19', true),
  h('19 Mayıs', '2027-05-19'),
  h('15 Temmuz', '2027-07-15'),
  h('30 Ağustos', '2027-08-30'),
  h('29 Ekim', '2027-10-29', '2027-10-29', true),
];
const brief = (w: LongWeekend) => [w.startsOn, w.endsOn, w.days, w.halfDays, w.leaveDays, w.holidays.map((x) => x.id)];
const at = (iso: string) => Date.parse(iso);

test('2027 uzun hafta sonları: yarım gün, izin köprüsü ve üst üste binen tatiller; cumartesi 1 Mayıs üretmez', () => {
  assert.deepEqual(longWeekends(YEAR, '2026-12-25').map(brief), [
    ['2027-01-01', '2027-01-03', 3, [], [], ['Yılbaşı']],
    // Cumartesi–pazar + arife (yarım) + bayram + izinli cuma + hafta sonu.
    ['2027-03-06', '2027-03-14', 9, ['2027-03-08'], ['2027-03-12'], ['Ramazan']],
    ['2027-04-23', '2027-04-25', 3, [], [], ['23 Nisan']],
    ['2027-05-15', '2027-05-19', 5, [], [], ['Kurban', '19 Mayıs']],
    ['2027-07-15', '2027-07-18', 4, [], ['2027-07-16'], ['15 Temmuz']],
    ['2027-08-28', '2027-08-30', 3, [], [], ['30 Ağustos']],
    ['2027-10-28', '2027-10-31', 4, ['2027-10-28'], [], ['29 Ekim']],
  ]);
});

test('salı tatili pazartesi izniyle, çarşamba tatili hiç bağlanmaz; süren blok görünür, biten görünmez', () => {
  assert.deepEqual(longWeekends([h('salı', '2027-02-09')], '2027-01-01').map(brief), [['2027-02-06', '2027-02-09', 4, [], ['2027-02-08'], ['salı']]]);
  assert.deepEqual(longWeekends([h('çarşamba', '2027-02-10')], '2027-01-01'), []);
  assert.equal(longWeekends(YEAR, '2027-01-03')[0]?.startsOn, '2027-01-01');
  assert.equal(longWeekends(YEAR, '2027-01-04')[0]?.startsOn, '2027-03-06');
  assert.deepEqual(longWeekends([], '2027-01-01'), []);
  // Ufuk: 400 günden uzak tatil listelenmez.
  assert.deepEqual(longWeekends([h('uzak', '2028-04-28')], '2027-01-01'), []);
});

test('bir izin gününün iki yanındaki tatiller tek uzun hafta sonu üretir', () => {
  // Perşembe ve salı tatil; cuma ya da pazartesi izniyle iki aralık da mümkün, her tatil bir kez.
  const out = longWeekends([h('per', '2027-02-04'), h('sal', '2027-02-09')], '2027-01-01').map(brief);
  assert.deepEqual(out, [
    ['2027-02-04', '2027-02-07', 4, [], ['2027-02-05'], ['per']],
    ['2027-02-06', '2027-02-09', 4, [], ['2027-02-08'], ['sal']],
  ]);
});

test('arama penceresi: ilk tam gün 09:00, en çok 3 gece; başlamış ya da 60 günden uzak aranamaz', () => {
  const [newYear, ramazan, , , , , republic] = longWeekends(YEAR, '2026-12-25') as [LongWeekend, LongWeekend, ...LongWeekend[]];
  const iso = (w: LongWeekend) => {
    const x = searchWindow(w);
    return [new Date(x.start).toISOString(), new Date(x.end).toISOString()];
  };
  assert.deepEqual(iso(newYear), ['2027-01-01T06:00:00.000Z', '2027-01-03T16:00:00.000Z']);
  assert.deepEqual(iso(ramazan), ['2027-03-06T06:00:00.000Z', '2027-03-09T16:00:00.000Z']);
  assert.deepEqual(iso(republic as LongWeekend), ['2027-10-29T06:00:00.000Z', '2027-10-31T16:00:00.000Z'], 'yarım gün pencereye girmez');
  assert.equal(isSearchable(searchWindow(newYear), at('2026-12-25T09:00:00Z')), true);
  assert.equal(isSearchable(searchWindow(newYear), at('2027-01-01T06:00:00Z')), false);
  assert.equal(isSearchable(searchWindow(ramazan), at('2027-01-04T21:00:00Z')), true, '5 Ocak: 60 gün');
  assert.equal(isSearchable(searchWindow(ramazan), at('2027-01-04T20:59:00Z')), false, '4 Ocak: 61 gün');
  const view = longWeekendView(newYear, at('2026-12-25T09:00:00Z'));
  assert.deepEqual([view.searchWindow, view.searchable], [{ start: '2027-01-01T06:00:00Z', end: '2027-01-03T16:00:00Z' }, true]);
});

test('adı söylenen tatil: bayramın kendi günleri, tek günlükte hafta sonu, istenen gece sayısı, başlamış ve bitmek üzere olan', () => {
  const win = (id: string, now: string, nights: number | null = null) => {
    const w = holidayWindow(id, YEAR, at(now), nights);
    return w && [new Date(w.start).toISOString(), new Date(w.end).toISOString(), w.name];
  };
  assert.deepEqual(win('Ramazan', '2027-02-10T09:00:00Z'), ['2027-03-09T06:00:00.000Z', '2027-03-11T16:00:00.000Z', 'Ramazan']);
  assert.deepEqual(win('Yılbaşı', '2026-12-17T09:00:00Z'), ['2027-01-01T06:00:00.000Z', '2027-01-03T16:00:00.000Z', 'Yılbaşı']);
  // "Yılbaşında 3 gece": pencere 31 Aralık'a uzar; tatil bugünse arkaya uzar.
  assert.deepEqual(win('Yılbaşı', '2026-12-17T09:00:00Z', 3)?.slice(0, 2), ['2026-12-31T06:00:00.000Z', '2027-01-03T16:00:00.000Z']);
  assert.deepEqual(win('Yılbaşı', '2027-01-01T04:00:00Z', 3)?.slice(0, 2), ['2027-01-01T06:00:00.000Z', '2027-01-04T16:00:00.000Z']);
  // Perşembe tatili: hafta sonuna bağlanmaz, günübirlik pencere.
  assert.deepEqual(win('15 Temmuz', '2027-06-20T09:00:00Z')?.slice(0, 2), ['2027-07-15T06:00:00.000Z', '2027-07-15T16:00:00.000Z']);
  // Sürerken sıradaki tam saatten; 4 saatten az kaldıysa, bittiyse, 60 günden uzaksa ya da kimlik yoksa pencere yok.
  assert.equal(win('Ramazan', '2027-03-10T09:20:00Z')?.[0], '2027-03-10T10:00:00.000Z');
  for (const now of ['2027-03-11T13:00:00Z', '2027-03-12T09:00:00Z', '2027-01-05T09:00:00Z']) assert.equal(win('Ramazan', now), null, now);
  assert.equal(win('yok', '2027-02-10T09:00:00Z'), null);
});

test('eksik dinî bayram uyarısı: gelecek yıl her zaman, bu yıl haziran sonuna kadar; iptal edilen sayılmaz (A-24)', () => {
  const rel = (startsOn: string, status: 'active' | 'cancelled' = 'active') => ({ kind: 'religious' as const, status, startsOn });
  const y27 = [rel('2027-03-09'), rel('2027-05-16')];
  assert.deepEqual(missingReligiousYears(y27, '2026-12-25'), []);
  assert.deepEqual(missingReligiousYears(y27, '2027-06-30'), [2028]);
  assert.deepEqual(missingReligiousYears([rel('2027-03-09'), rel('2027-05-16', 'cancelled')], '2027-01-10'), [2027, 2028]);
  assert.deepEqual(missingReligiousYears([], '2027-07-01'), [2028]);
});
