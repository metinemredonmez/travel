// Radar plan hattının saf kuralları (RAD-B; PRD §4.2–4.5; RAD-03…RAD-07): sıralama sürümü, açıklık, evcil hayvan,
// etiket durumu, fiyat seçimi, ünite kombinasyonu, menzil, skor ve çeşitlilik, maliyet, zaman çizelgesi, uyarılar,
// nedenler ve kapsam mesajı. Veritabanı ve ağ yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RadarPlace, RadarPlaceDetails, RadarPrice, RadarSeason, RadarUnit } from '../../src/modules/catalog/index.js';
import { aggregateWeather, planMode, profileFor } from '../../src/modules/radar/catalog-engine.js';
import {
  buildCost,
  buildReasons,
  buildTimeline,
  buildWarnings,
  COST_NOTICE,
  formatDuration,
  type NearbyPick,
  pickNearby,
  reasonText,
} from '../../src/modules/radar/compose.js';
import {
  allocate,
  experiencePrice,
  isHolidayNight,
  nightDayType,
  opening,
  petFit,
  tagState,
  type UnitOption,
  unitStayPrice,
  withinDrive,
} from '../../src/modules/radar/filters.js';
import { holidayPeriodDays } from '../../src/platform/holidays.js';
import type { NormalizedQuery } from '../../src/modules/radar/query.js';
import { parseRanking, type Ranking, type RankingRow } from '../../src/platform/ranking.js';
import { baseScore, breakdown, type Rankable, rerank, type ScoreInput } from '../../src/modules/radar/scoring.js';
import { coverageMessage } from '../../src/modules/radar/searches.js';
import { zonedToUtc } from '../../src/modules/radar/time-window.js';
import type { WeatherWindow } from '../../src/modules/weather/index.js';

const ROW: RankingRow = {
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
};
const RANKING = parseRanking(ROW) as Ranking;
const NOW = Date.parse('2026-12-14T09:00:00Z');
const DAY = 86_400_000;
const NO_HOLIDAY: ReadonlySet<string> = new Set();
const FORBIDDEN = /paket|her şey dahil|en ucuz/i;

function place(over: Partial<RadarPlace> = {}): RadarPlace {
  return {
    id: '00000000-0000-7000-8000-000000000001',
    regionId: 'r1',
    districtId: 'd1',
    category: 'accommodation',
    subtype: 'bungalow',
    name: 'Göl Evi',
    lat: 40.7,
    lon: 30.3,
    weatherCell: { latE1: 407, lonE1: 303 },
    crowM: 1000,
    pet: { allowed: true, maxCount: 1, maxWeightKg: 15, feeKurus: 10_000, feeBasis: 'per_pet_night', observedAt: new Date(NOW - 10 * DAY) },
    licenseVerifiedAt: new Date(NOW - 10 * DAY),
    ...over,
  };
}

function unit(id: string, adults: number, children: number, count: number, tags: string[] = []): RadarUnit {
  return { id, name: `Ünite ${id}`, unitType: 'bungalow', capacityAdults: adults, capacityChildren: children, count, tags };
}

function price(over: Partial<RadarPrice>): RadarPrice {
  return {
    subjectType: 'unit',
    unitId: 'u1',
    experienceId: null,
    amountKurus: 100_000,
    basis: 'per_unit_night',
    dayType: 'any',
    validFrom: '2026-01-01',
    validTo: '2027-12-31',
    minNights: null,
    observedAt: new Date(NOW - 10 * DAY),
    source: 'onsite',
    ageDays: 10,
    ...over,
  };
}

function season(over: Partial<RadarSeason>): RadarSeason {
  return { subjectType: 'place', unitId: null, startsOn: '2026-05-01', endsOn: '2026-10-31', recurring: true, state: 'open', observedAt: new Date(NOW - 10 * DAY), ...over };
}

function details(over: Partial<RadarPlaceDetails> = {}): RadarPlaceDetails {
  return {
    card: {} as RadarPlaceDetails['card'],
    tags: new Set(),
    falseTags: new Set(),
    units: [],
    experiences: [],
    prices: [],
    seasons: [],
    contactVerifiedAt: new Date(NOW - 10 * DAY),
    ...over,
  };
}

function scoreInput(over: Partial<ScoreInput> = {}): ScoreInput {
  return {
    vibe: { preferred: [], planTags: new Set(), unknownRequired: 0 },
    weather: { component: 0.5, weightFactor: 1, storm: false },
    budget: { perPersonMaxKurus: null, estimatePerPersonKurus: null },
    drive: { minutes: 60, maxMinutes: 120 },
    freshness: { staleFields: 0 },
    ...over,
  };
}

test('sıralama sürümü: geçerli satır okunur; toplam ≠ 1, eksik parametre, hava ufku uyuşmazlığı reddedilir', () => {
  assert.deepEqual(RANKING.weights, { vibe: 0.3, weather: 0.25, budget: 0.15, drive: 0.15, freshness: 0.1, diversity: 0.05 });
  assert.equal(RANKING.params.driveExponent, 1.5);
  const params = ROW.params as Record<string, unknown>;
  assert.equal(parseRanking({ ...ROW, w_vibe: '0.400' }), null);
  assert.equal(parseRanking({ ...ROW, w_vibe: 'x' }), null);
  assert.equal(parseRanking({ ...ROW, params: { ...params, weatherHorizonLastLead: 16 } }), null);
  assert.equal(parseRanking({ ...ROW, params: { ...params, driveExponent: undefined } }), null);
  assert.equal(parseRanking({ ...ROW, params: { ...params, budgetFullRatio: 1.3 } }), null);
  assert.equal(parseRanking({ ...ROW, params: [] }), null);
});

test('konaklama kipi: açık seçim, "fark etmez" + gece → konaklamalı (en çok 3 gece), gecesiz pencere günübirlik', () => {
  const q = (stay: NormalizedQuery['stay'], nights: number) => ({ stay, window: { start: 0, end: 1, nights } }) as NormalizedQuery;
  assert.deepEqual(planMode(q({ type: 'overnight', nights: 2, accommodationTypes: [] }, 3)), { overnight: true, nights: 2 });
  assert.deepEqual(planMode(q({ type: 'day_trip', nights: 0, accommodationTypes: [] }, 2)), { overnight: false, nights: 0 });
  assert.deepEqual(planMode(q(null, 5)), { overnight: true, nights: 3 });
  assert.deepEqual(planMode(q(null, 0)), { overnight: false, nights: 0 });
  assert.equal(profileFor(place({ subtype: 'campsite' })), 'camping');
  assert.equal(profileFor(place({ category: 'activity', subtype: 'boat_tour' })), 'water_sports');
  assert.equal(profileFor(place({ category: 'poi', subtype: 'viewpoint' })), 'hiking');
});

test('açıklık: kapalı kaydı eler; açık dönem dışı kapalı; kayıt yoksa bilinmiyor; yıllık dönem yıl sonunu sarar', () => {
  const summer = [season({})];
  assert.equal(opening(summer, ['2026-07-04']), 'open');
  assert.equal(opening(summer, ['2026-12-19']), 'closed');
  assert.equal(opening([], ['2026-12-19']), 'unknown');
  assert.equal(opening([season({ startsOn: '2026-01-01', endsOn: '2026-12-31' })], ['2027-03-01']), 'open', 'tüm yıl, sonraki yıl da');
  assert.equal(opening([season({ startsOn: '2025-11-01', endsOn: '2026-03-31' })], ['2026-12-20', '2027-01-02']), 'open', 'yıl sonu sarması');
  assert.equal(opening([season({ startsOn: '2026-12-01', endsOn: '2026-12-31', recurring: false })], ['2027-12-10']), 'closed');
  const withClosure = [season({ startsOn: '2026-01-01', endsOn: '2026-12-31' }), season({ startsOn: '2026-12-20', endsOn: '2026-12-20', recurring: false, state: 'closed' })];
  assert.equal(opening(withClosure, ['2026-12-19', '2026-12-20']), 'closed');
  assert.equal(opening([season({ state: 'closed', startsOn: '2026-01-01', endsOn: '2026-01-31', recurring: false })], ['2026-12-19']), 'unknown');
  // Ünite düzeyi kayıt yalnız o üniteye uygulanır.
  assert.equal(opening([season({ subjectType: 'unit', unitId: 'u1' })], ['2026-12-19'], 'u1'), 'closed');
  assert.equal(opening([season({ subjectType: 'unit', unitId: 'u1' })], ['2026-12-19']), 'unknown');
});

test('evcil hayvan (RAD-04): kapalı politika, sayı ve boyut sınırı eler; politika yoksa bilinmiyor', () => {
  const p = place();
  assert.equal(petFit(p, { count: 0, size: null }), 'not_applicable');
  assert.equal(petFit(p, { count: 1, size: 'small' }), 'ok');
  assert.equal(petFit(p, { count: 1, size: 'medium' }), 'rejected', '25 kg > 15 kg');
  assert.equal(petFit(p, { count: 2, size: 'small' }), 'rejected');
  assert.equal(petFit(place({ pet: { ...p.pet, allowed: false } }), { count: 1, size: 'small' }), 'rejected');
  assert.equal(petFit(place({ pet: { ...p.pet, allowed: null } }), { count: 1, size: 'small' }), 'unknown');
});

test('etiket durumu: tesiste var, yalnız ünitede, "yok" doğrulanmış, bilinmiyor; konaklamada evcil hayvan politikadan', () => {
  const d = details({ tags: new Set(['lakeside']), falseTags: new Set(['quiet']), units: [unit('u1', 2, 0, 1, ['hot_tub'])] });
  assert.equal(tagState(place(), d, 'lakeside'), 'place');
  assert.equal(tagState(place(), d, 'hot_tub'), 'unit');
  assert.equal(tagState(place(), d, 'quiet'), 'false');
  assert.equal(tagState(place(), d, 'forest'), 'unknown');
  assert.equal(tagState(place(), d, 'pet_friendly'), 'place');
  assert.equal(tagState(place({ pet: { ...place().pet, allowed: false } }), details({ tags: new Set(['pet_friendly']) }), 'pet_friendly'), 'false');
});

test('fiyat: Cuma ve Cumartesi gecesi hafta sonu; yoksa "her gün"; asgari gece ve geçerlilik; gizli tutar bilinmiyor', () => {
  assert.equal(nightDayType('2026-12-18'), 'weekend');
  assert.equal(nightDayType('2026-12-19'), 'weekend');
  assert.equal(nightDayType('2026-12-20'), 'weekday');
  const prices = [price({ dayType: 'weekday', amountKurus: 300_000 }), price({ dayType: 'weekend', amountKurus: 400_000 }), price({ dayType: 'any', amountKurus: 350_000 })];
  const two = unitStayPrice(prices, 'u1', ['2026-12-19', '2026-12-20'], NO_HOLIDAY);
  assert.ok(two.ok);
  assert.equal(two.range.min, 700_000);
  assert.equal(unitStayPrice([price({ dayType: 'any' })], 'u1', ['2026-12-19'], NO_HOLIDAY).ok, true, '"her gün" yedeği');
  assert.equal(unitStayPrice([price({ minNights: 2 })], 'u1', ['2026-12-19'], NO_HOLIDAY).ok, false, 'asgari 2 gece');
  assert.equal(unitStayPrice([price({ validTo: '2026-12-18' })], 'u1', ['2026-12-19'], NO_HOLIDAY).ok, false);
  assert.deepEqual(unitStayPrice([price({ amountKurus: null })], 'u1', ['2026-12-19'], NO_HOLIDAY), { ok: false, hidden: true });
  const exp = [price({ subjectType: 'experience', unitId: null, experienceId: 'e1', basis: 'per_person', amountKurus: 50_000 })];
  const group = experiencePrice(exp, 'e1', '2026-12-19', 4, NO_HOLIDAY);
  assert.ok(group.ok);
  assert.equal(group.range.min, 200_000);
});

test('bayram fiyatı (RAD-13): tatil gecesinde tatil fiyatı; girilmemişse günün fiyatı ve işaret; "her gün" fiyatı işaretsiz', () => {
  // Ramazan Bayramı salı–perşembe (9–11 Mart 2027): pazartesi, salı ve çarşamba geceleri; cuma izin günü sayılmaz.
  const days = holidayPeriodDays([{ id: 'r', nameTr: 'Ramazan Bayramı', startsOn: '2027-03-09', endsOn: '2027-03-11', eveHalfDay: true }]);
  assert.deepEqual([...days], ['2027-03-09', '2027-03-10', '2027-03-11']);
  assert.deepEqual(['2027-03-07', '2027-03-08', '2027-03-10', '2027-03-11'].map((d) => isHolidayNight(d, days)), [false, true, true, false]);
  const wide = { validFrom: '2026-01-01', validTo: '2027-12-31' };
  const weekday = price({ ...wide, dayType: 'weekday', amountKurus: 300_000 });
  const own = unitStayPrice([weekday, price({ ...wide, dayType: 'holiday', amountKurus: 900_000 })], 'u1', ['2027-03-07', '2027-03-08'], days);
  assert.ok(own.ok);
  assert.deepEqual([own.range.min, own.range.holidayGuess], [1_200_000, undefined]);
  const guess = unitStayPrice([weekday], 'u1', ['2027-03-07', '2027-03-08'], days);
  assert.ok(guess.ok);
  assert.deepEqual([guess.range.min, guess.range.holidayGuess], [600_000, true]);
  const any = unitStayPrice([price({ ...wide, dayType: 'any' })], 'u1', ['2027-03-08'], days);
  assert.ok(any.ok && any.range.holidayGuess === undefined, 'her gün geçerli fiyat tatili de kapsar');
  const exp = [price({ ...wide, subjectType: 'experience', unitId: null, experienceId: 'e1', basis: 'per_person', dayType: 'weekday' })];
  const tour = experiencePrice(exp, 'e1', '2027-03-10', 2, days);
  assert.ok(tour.ok && tour.range.holidayGuess === true);
  // Uyarı tutarın hemen ardından; işaret kombinasyondan maliyete taşınır.
  const u1 = unit('u1', 2, 0, 1);
  const allocation = allocate([{ unit: u1, price: guess.range }], 2, 0);
  assert.ok(allocation);
  const cost = buildCost({ anchor: place(), overnight: { allocation, hidden: false, nights: 2 }, activities: [], activityDate: '2027-03-07', holidayDays: days, headcount: 2, pets: { count: 0, size: null }, now: NOW });
  assert.equal(cost.holidayGuess, true);
  const weather: WeatherWindow = { status: 'available', lowConfidence: false, weightFactor: 1, issuedAt: null, days: [] };
  const w = buildWarnings({ petUnverified: true, openingUnverified: false, cost, weather, driveApproximate: false, overBudgetPct: null, firstLead: 0, horizonLastLead: 15 });
  assert.deepEqual(w.map((x) => x.code), ['price_holiday_unknown', 'pet_policy_unverified']);
});

test('ünite kombinasyonu: kişilere yeten en düşük tutar ve en az ünite; çocuk yetişkin yatağına; yetmiyorsa null', () => {
  const big = unit('a-big', 4, 1, 3);
  const small = unit('b-small', 2, 0, 2);
  const opts = (bigPrice: number | null, smallPrice: number | null): UnitOption[] => [
    { unit: big, price: bigPrice === null ? null : { min: bigPrice, max: bigPrice, observations: [] } },
    { unit: small, price: smallPrice === null ? null : { min: smallPrice, max: smallPrice, observations: [] } },
  ];
  const four = allocate(opts(400_000, 150_000), 4, 0);
  assert.ok(four);
  assert.deepEqual(four.cheapest.map((p) => [p.unit.id, p.count]), [['b-small', 2]], '2 × 150 < 400');
  assert.deepEqual(four.fewestUnits.map((p) => [p.unit.id, p.count]), [['a-big', 1]]);
  // 3 yetişkin + 2 çocuk: çocuk yatağı (1) yetmez, ikinci çocuk yetişkin yatağına.
  const kids = allocate(opts(400_000, 150_000), 3, 2);
  assert.ok(kids);
  assert.deepEqual(kids.fewestUnits.map((p) => [p.unit.id, p.count]), [['a-big', 1]]);
  // Fiyatı bilinmeyen ünite yalnız gerekirse seçilir.
  const unknown = allocate(opts(400_000, null), 2, 0);
  assert.deepEqual(unknown?.cheapest.map((p) => p.unit.id), ['a-big']);
  assert.equal(allocate(opts(1, 1), 17, 0), null, '3×4 + 2×2 = 16 yetişkin yatağı');
  assert.equal(allocate([], 1, 0), null);
});

test('menzil (RAD-05 AC1): 90 dk menzilde 90 dk geçer, 95 dk elenir; yaklaşık süre × 1,2; yol yoksa elenir', () => {
  assert.equal(withinDrive({ durationS: 90 * 60, approximate: false }, 90, 1.2), true);
  assert.equal(withinDrive({ durationS: 95 * 60, approximate: false }, 90, 1.2), false);
  assert.equal(withinDrive({ durationS: 95 * 60, approximate: true }, 90, 1.2), true);
  assert.equal(withinDrive({ durationS: 109 * 60, approximate: true }, 90, 1.2), false);
  assert.equal(withinDrive({ durationS: null, approximate: false }, 90, 1.2), false);
  assert.equal(withinDrive(undefined, 90, 1.2), false);
});

test('skor (RAD-06, RAD-08 AC1): döküm toplamı skora eşit; bütçe ve sürüş eğrisi; bilinmeyen şart ve fırtına cezası', () => {
  const s = baseScore(RANKING, scoreInput({ vibe: { preferred: ['lakeside', 'quiet'], planTags: new Set(['lakeside']), unknownRequired: 0 } }));
  assert.equal(s.values.vibe, 0.5);
  assert.equal(s.values.budget, 0.5, 'bütçe yoksa nötr');
  assert.equal(s.values.drive, Math.round((1 - 0.5 ** 1.5) * 1000) / 1000);
  const budget = (estimate: number) => baseScore(RANKING, scoreInput({ budget: { perPersonMaxKurus: 100_000, estimatePerPersonKurus: estimate } })).values.budget;
  assert.equal(budget(80_000), 1);
  assert.equal(budget(100_000), 0.5);
  assert.equal(budget(120_000), 0);
  // Bilinmeyen şart etiketi his puanını aşamaz; fırtına 40 puan.
  const pen = baseScore(RANKING, scoreInput({ vibe: { preferred: [], planTags: new Set(), unknownRequired: 3 }, weather: { component: 0.2, weightFactor: 0.5, storm: true } }));
  assert.deepEqual(pen.penalties.map((p) => [p.code, p.pointsH]), [['unknown_required_tag', 1350], ['storm', 4000]]);
  assert.equal(pen.weatherWeight, 0.125, 'düşük güven ağırlığı yarıya iner');

  const items: Rankable[] = [{ placeId: 'p1', regionId: 'r1', districtId: 'd1', subtype: 'bungalow', base: s }, { placeId: 'p2', regionId: 'r1', districtId: 'd1', subtype: 'campsite', base: pen }];
  for (const r of rerank(RANKING, items, 5)) {
    const b = breakdown(RANKING, r);
    const parts = [b.vibe, b.weather, b.budget, b.drive, b.freshness, b.diversity].reduce((sum, c) => sum + c.points, 0);
    const penalties = b.penalties.reduce((sum, p) => sum + p.points, 0);
    assert.equal(Math.round((parts - penalties) * 100) / 100, b.total, 'Σ puan − Σ ceza = toplam');
    assert.ok(b.total >= 0 && b.total <= 100);
  }
});

test('çeşitlilik: önceki plandan farklı bölge/tip bonus; aynı ilçeden art arda en çok 2; eşitlikte kimlik sırası', () => {
  const flat = baseScore(RANKING, scoreInput());
  const item = (id: string, district: string, region = 'r1', subtype = 'bungalow'): Rankable => ({ placeId: id, regionId: region, districtId: district, subtype, base: flat });
  const order = rerank(RANKING, [item('a', 'd1'), item('b', 'd1'), item('c', 'd1'), item('d', 'd2')], 4).map((r) => r.item.placeId);
  // Eşit puanda kimlik sırası: a, b (d1 iki kez); üçüncü d1 (c) engellenir, d araya girer.
  assert.deepEqual(order, ['a', 'b', 'd', 'c']);
  const diverse = rerank(RANKING, [item('a', 'd1'), item('b', 'd1'), item('c', 'd3', 'r2', 'campsite')], 3);
  assert.deepEqual(diverse.map((r) => [r.item.placeId, r.diversity]), [['a', 1], ['c', 1], ['b', 1]]);
});

test('yakındakiler: süre sınırı, "yok" doğrulanmış şart ve evcil hayvan yasağı eler; tercih eşleşmesi öne', () => {
  const anchor = place();
  const near = (id: string, lat: number, tags: string[], over: Partial<RadarPlace> = {}) => ({
    place: place({ id, category: 'activity', subtype: 'atv', lat, ...over }),
    details: details({ tags: new Set(tags), falseTags: new Set(id === 'veg-no' ? ['vegetarian'] : []) }),
  });
  const pool = [near('far', 41.2, ['forest']), near('a', 40.71, []), near('b', 40.72, ['forest']), near('nopet', 40.705, ['forest'], { pet: { ...anchor.pet, allowed: false } })];
  const picked = pickNearby({ anchor, pool, categories: new Set(['activity']), maxMinutes: 30, limit: 3, preferred: ['forest'], required: [], pets: 1, badWeather: false, exclude: new Set() });
  assert.deepEqual(picked.map((p) => p.place.id), ['b', 'a']);
  const food = [near('veg-no', 40.701, [], { category: 'food', subtype: 'cafe' }), near('veg-yes', 40.702, [], { category: 'food', subtype: 'cafe' })];
  const meals = pickNearby({ anchor, pool: food, categories: new Set(['food']), maxMinutes: 20, limit: 3, preferred: [], required: ['vegetarian'], pets: 0, badWeather: false, exclude: new Set() });
  assert.deepEqual(meals.map((p) => p.place.id), ['veg-yes']);
});

test('maliyet (İL-04): aralık, evcil hayvan ücreti, kişi başı alt yuvarlama; yol masrafı hariç; tek fiyat yok', () => {
  const allocation = { cheapest: [{ unit: unit('u1', 2, 0, 1), count: 1, price: { min: 400_000, max: 450_000, observations: [price({ ageDays: 50, observedAt: new Date(NOW - 50 * DAY) })] } }], fewestUnits: [] };
  const atv = place({ id: 'atv', category: 'activity', subtype: 'atv' });
  const act: NearbyPick = {
    place: atv,
    details: details({ experiences: [{ id: 'e1', name: 'ATV turu', durationMin: 60 }], prices: [price({ subjectType: 'experience', unitId: null, experienceId: 'e1', basis: 'per_person', amountKurus: 55_500 })] }),
    minutes: 10,
    experience: { id: 'e1', name: 'ATV turu', durationMin: 60 },
    indoor: false,
  };
  const c = buildCost({ anchor: place(), overnight: { allocation, hidden: false, nights: 1 }, activities: [act], activityDate: '2026-12-19', holidayDays: NO_HOLIDAY, headcount: 3, pets: { count: 1, size: 'small' }, now: NOW });
  assert.deepEqual(c.cost.total, { minKurus: 400_000 + 10_000 + 166_500, maxKurus: 450_000 + 10_000 + 166_500, currency: 'TRY' });
  assert.deepEqual(c.cost.perPerson, { minKurus: Math.floor(576_500 / 3), maxKurus: Math.ceil(626_500 / 3), currency: 'TRY' });
  assert.deepEqual(c.cost.components.map((x) => [x.kind, x.freshness]), [['accommodation', 'stale'], ['pet_fee', 'fresh'], ['activity', 'fresh']]);
  assert.deepEqual(c.cost.excludes, ['road_costs']);
  assert.equal(c.cost.notice, COST_NOTICE);
  assert.equal(c.anchorPrice, 'stale');
  // Konaklama tutarı bilinmiyorsa toplam yok (eksik toplam gösterilmez).
  const hidden = buildCost({ anchor: place(), overnight: { allocation: { cheapest: [{ ...allocation.cheapest[0], price: null } as never], fewestUnits: [] }, hidden: true, nights: 1 }, activities: [], activityDate: '2026-12-19', holidayDays: NO_HOLIDAY, headcount: 2, pets: { count: 0, size: null }, now: NOW });
  assert.equal(hidden.cost.total, null);
  assert.equal(hidden.anchorPrice, 'hidden');
});

test('zaman çizelgesi: varış = başlangıç + yol (15 dk yukarı), aktivite ve yemek dilimleri, dönüş = bitiş − yol', () => {
  const start = zonedToUtc('2026-12-19', 9);
  const end = zonedToUtc('2026-12-20', 19);
  const act: NearbyPick = { place: place({ id: 'atv', name: 'ATV Parkuru', category: 'activity' }), details: details(), minutes: 10, experience: { id: 'e1', name: 'ATV turu', durationMin: 60 }, indoor: false };
  const cafe: NearbyPick = { place: place({ id: 'cafe', name: 'Göl Kafe', category: 'food' }), details: details(), minutes: 5, experience: null, indoor: false };
  const t = buildTimeline({ windowStart: start, windowEnd: end, driveMinutes: 92, anchor: place(), overnight: true, activities: [act], food: [cafe], hours: [] });
  assert.deepEqual(
    t.map((e) => [e.day, e.time, e.kind]),
    [
      ['2026-12-19', '10:45', 'arrival'],
      ['2026-12-19', '13:00', 'meal'],
      ['2026-12-19', '15:00', 'activity'],
      ['2026-12-20', '17:15', 'departure'],
    ],
  );
  assert.ok(t.every((e) => e.title.length <= 80 && !FORBIDDEN.test(e.title)));
});

test('uyarılar ve nedenler: hava ufku, bütçe aşımı, yaklaşık süre; metinlerde "paket/her şey dahil/en ucuz" yok', () => {
  const weather: WeatherWindow = { status: 'out_of_range', lowConfidence: false, weightFactor: 1, issuedAt: null, days: [{ date: '2027-01-30', lead: 20, hours: null }] };
  const cost = buildCost({ anchor: place(), overnight: null, activities: [], activityDate: '2027-01-30', holidayDays: NO_HOLIDAY, headcount: 2, pets: { count: 0, size: null }, now: NOW });
  const w = buildWarnings({ petUnverified: true, openingUnverified: true, cost, weather, driveApproximate: true, overBudgetPct: 12, firstLead: 20, horizonLastLead: 15 });
  assert.deepEqual(w.map((x) => x.code), ['weather_unknown', 'over_budget', 'pet_policy_unverified', 'opening_unverified', 'drive_time_approximate']);
  assert.match(w[0]?.message ?? '', /5 gün sonra/);
  assert.equal(w[1]?.message, 'Bütçenin %12 üstünde.');
  // Grup radarı (GRP-05 AC4, AC2): menzil dışı uyarısı başta; bütçe aşımı oransız (grup sınırı sızmasın).
  const g = buildWarnings({
    petUnverified: false, openingUnverified: false, cost, weather, driveApproximate: false, overBudgetPct: 12, firstLead: 20, horizonLastLead: 15,
    outOfRangeMembers: 2, groupBudget: true,
  });
  assert.deepEqual(g.map((x) => [x.code, x.message]), [
    ['out_of_range_for_members', '2 kişi için menzil dışında.'],
    ['weather_unknown', g[1]?.message],
    ['over_budget', 'Grubun bütçe sınırının üstünde.'],
  ]);
  const reasons = buildReasons({
    points: { vibe: 3000, weather: 1250, budget: 1500, drive: 900, freshness: 1000 },
    values: { vibe: 1, weather: 0.5, budget: 1, drive: 0.6, freshness: 1 },
    matchedLabels: ['göl kenarı', 'sessiz'],
    weather: { status: 'unavailable', lowConfidence: false, days: [], forecastIssuedAt: null, note: '' },
    driveMinutes: 95,
    driveApproximate: false,
    withinBudget: true,
  });
  assert.deepEqual(reasons.map((r) => r.code), ['tags_matched', 'within_budget', 'fresh_data']);
  assert.equal(reasonText({ component: 'drive', code: 'drive_time', params: { minutes: 95, approximate: true } }), 'Yol: 1 sa 35 dk (yaklaşık)');
  assert.equal(formatDuration(60), '1 sa');
  for (const text of [...w.map((x) => x.message), ...reasons.map(reasonText), COST_NOTICE]) {
    assert.ok(!FORBIDDEN.test(text), text);
    assert.ok(text.length > 0 && text.length <= 120, text);
  }
});

test('kapsam mesajı ve hava özeti: kapsam dışında bölge adları; durumların birleşimi', () => {
  assert.equal(coverageMessage(true, [{ name: 'A' }]), null);
  assert.equal(coverageMessage(false, [{ name: 'İğneada' }, { name: 'Sapanca–Kartepe' }]), 'Şu an yalnız İğneada ve Sapanca–Kartepe bölgelerinde doğrulanmış veri var.');
  assert.equal(coverageMessage(false, [{ name: 'A' }]), 'Şu an yalnız A bölgesinde doğrulanmış veri var.');
  assert.equal(coverageMessage(false, [{ name: 'A' }, { name: 'B' }, { name: 'C' }]), 'Şu an yalnız A, B ve C bölgelerinde doğrulanmış veri var.');
  assert.equal(aggregateWeather([]), 'unavailable');
  assert.equal(aggregateWeather(['available', 'available']), 'available');
  assert.equal(aggregateWeather(['available', 'stale']), 'stale');
  assert.equal(aggregateWeather(['available', 'out_of_range']), 'partial');
  assert.equal(aggregateWeather(['unavailable', 'out_of_range']), 'unavailable');
});
