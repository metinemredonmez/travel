// Arama formunun kuralları (RAD-01…04, RAD-09, AI-01): pencere, bütçe, taslak, yama ve metinler.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays, applyDraft, buildQuery, describeQuery, EMPTY_FORM, fromPlace, hours, localDay, longWeekendLabel, mergePatch, parseLira, partyLabel, queryStorageKey,
  type RadarForm, type RadarQueryEcho, readSent, roughly, weatherLabel,
} from './radar.ts';

// 25 Aralık 2026 Cuma 14:20 (İstanbul).
const NOW = Date.parse('2026-12-25T14:20:00+03:00');
const ORIGIN = { kind: 'district', id: 'd1', label: 'Kadıköy' } as const;
const form = (part: Partial<RadarForm> = {}): RadarForm => ({ ...EMPTY_FORM, origin: ORIGIN, ...part });
const built = (part: Partial<RadarForm> = {}) => {
  const r = buildQuery(form(part), NOW);
  assert.ok(r.ok, r.ok ? '' : r.error.message);
  return r.query;
};
const failed = (part: Partial<RadarForm>) => {
  const r = buildQuery(form(part), NOW);
  assert.equal(r.ok, false);
  return r.ok ? null : r.error.field;
};

test('yalnız çıkış noktası yeter; boş alanlar sorguya yazılmaz', () => {
  assert.deepEqual(built(), { timeWindow: { preset: 'this_weekend' }, origin: { districtId: 'd1' }, maxDriveMinutes: 150, party: { adults: 2, children: 0 } });
  assert.equal(buildQuery(EMPTY_FORM, NOW).ok, false);
  assert.equal(failed({ origin: null }), 'origin');
});

test('tarih: ilk gün 09:00, son gün 19:00; bugün seçilirse sonraki saat başı', () => {
  assert.deepEqual(built({ when: { kind: 'dates', from: '2026-12-26', to: '2026-12-27' } }).timeWindow, { start: '2026-12-26T06:00:00.000Z', end: '2026-12-27T16:00:00.000Z' });
  assert.deepEqual(built({ when: { kind: 'dates', from: '2026-12-25', to: '2026-12-25' } }).timeWindow, { start: '2026-12-25T12:00:00.000Z', end: '2026-12-25T16:00:00.000Z' });
  const bad: [string, string][] = [['', ''], ['2026-12-24', '2026-12-25'], ['2026-12-27', '2026-12-26'], ['2026-12-26', '2026-12-30'], ['2027-02-24', '2027-02-25']];
  for (const [from, to] of bad) assert.equal(failed({ when: { kind: 'dates', from, to } }), 'when', `${from}..${to}`);
  assert.equal(failed({ when: { kind: 'window', start: '2026-12-25T06:00:00Z', end: '2026-12-26T06:00:00Z', label: '' } }), 'when');
  assert.equal(localDay(Date.parse('2026-12-25T21:30:00Z')), '2026-12-26');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('bütçe: 3.000 ve 3000 aynı; kuruş, harf ve üst sınır üstü reddedilir', () => {
  assert.equal(parseLira('3.000 ₺'), 3000);
  assert.equal(parseLira('3000'), 3000);
  assert.equal(parseLira('3,5'), null);
  assert.deepEqual(built({ budget: '3.000', strictBudget: true }).budget, { perPersonMaxKurus: 300_000, mode: 'strict' });
  assert.equal(failed({ budget: 'çok' }), 'budget');
  assert.equal(failed({ budget: '100001' }), 'budget');
});

test('kişi, hayvan, kalış ve istekler', () => {
  assert.deepEqual(built({ pets: 1, petSize: 'large' }).party, { adults: 2, children: 0, pets: { count: 1, size: 'large' } });
  assert.deepEqual(built({ stay: 'overnight', nights: 2, stayTypes: ['bungalow'] }).stay, { type: 'overnight', nights: 2, accommodationTypes: ['bungalow'] });
  assert.deepEqual(built({ stay: 'day_trip', nights: 2 }).stay, { type: 'day_trip' });
  assert.equal(failed({ adults: 15, children: 6 }), 'party');
  assert.equal(failed({ tags: Array.from({ length: 9 }, () => ({ tag: 'quiet' as const, required: false })) }), 'tags');
});

test('taslak formun üstüne yazılır, taslakta olmayan alan kalır; sorgu gidiş dönüş aynıdır', () => {
  const next = applyDraft(form({ budget: '500', maxDriveMinutes: 60 }), { maxDriveMinutes: 120, vibe: { tags: [{ tag: 'quiet', required: true }] } }, null);
  assert.equal(next.budget, '500');
  assert.equal(next.maxDriveMinutes, 120);
  assert.deepEqual(next.origin, ORIGIN);
  const query = built({ budget: '2500', stay: 'overnight', nights: 2, pets: 2, tags: [{ tag: 'quiet', required: true }], regionIds: ['r1'], when: { kind: 'next_weekend' } });
  const again = buildQuery(applyDraft(EMPTY_FORM, query, 'Kadıköy'), NOW);
  assert.deepEqual(again.ok && again.query, query);
});

test('gevşetme yaması (RFC 7386): null kaldırır, nesne birleşir, dizi yerine yazılır; girdi değişmez', () => {
  const query = { maxDriveMinutes: 60, budget: { perPersonMaxKurus: 100, mode: 'strict' }, vibe: { tags: [1, 2] } };
  assert.deepEqual(mergePatch(query, { maxDriveMinutes: 90, budget: { mode: 'flexible' }, vibe: null }), { maxDriveMinutes: 90, budget: { perPersonMaxKurus: 100, mode: 'flexible' } });
  assert.deepEqual(mergePatch(query, { vibe: { tags: [1] } }), { ...query, vibe: { tags: [1] } });
  assert.equal(query.maxDriveMinutes, 60);
  mergePatch({}, JSON.parse('{"__proto__":{"x":1}}'));
  assert.equal(({} as { x?: number }).x, undefined);
});

test('metinler: ayrılma eki, süre, kişi, hava, uzun hafta sonu, özet', () => {
  assert.deepEqual(['Kadıköy', 'Beşiktaş', 'Sapanca', 'Üsküdar', 'Lüleburgaz', 'Kartepe'].map(fromPlace), ["Kadıköy'den", "Beşiktaş'tan", "Sapanca'dan", "Üsküdar'dan", "Lüleburgaz'dan", "Kartepe'den"]);
  assert.equal(hours(150), '2 sa 30 dk');
  assert.equal(hours(45), '45 dk');
  assert.match(partyLabel({ adults: 2, children: 1 }), /2.*1 çocuk/);
  assert.deepEqual([0, 3, 61, 75, 95, 99, 4, undefined].map(weatherLabel), ['Açık', 'Bulutlu', 'Yağmurlu', 'Karlı', 'Fırtınalı', 'Fırtınalı', null, null]);
  assert.equal(longWeekendLabel({ startsOn: '2027-01-01', endsOn: '2027-01-03', holidays: [{ name: 'Yılbaşı' }] } as never), 'Yılbaşı · 1 Ocak – 3 Ocak');
  const echo = { timeWindow: { start: '2026-12-26T06:00:00Z', end: '2026-12-27T16:00:00Z' }, origin: { districtName: 'Kadıköy' }, maxDriveMinutes: 150, party: { adults: 2, children: 0 },
    budget: { perPersonMaxKurus: 300_000, mode: 'flexible' }, vibe: { tags: [{ tag: 'forest', required: true }] } } as unknown as RadarQueryEcho;
  assert.deepEqual(describeQuery(echo, { forest: 'orman' }).slice(1), ["Kadıköy'den", 'en çok 2 sa 30 dk yol', '2 kişi', 'kişi başı en çok ₺3.000', 'orman (şart)']);
});

test('sekmede saklanan sorgu: bozuk değer yok sayılır; konum iki basamağa yuvarlanır', () => {
  const sent = { query: built(), originLabel: 'Kadıköy' };
  assert.deepEqual(readSent(JSON.stringify(sent)), sent);
  for (const raw of [null, '', '{', 'null', '{"query":{}}', '{"query":{"origin":{}}}']) assert.equal(readSent(raw), null, String(raw));
  assert.equal(queryStorageKey('x'), 'travel-web.search.x');
  assert.equal(roughly(40.98765), 40.99);
});
