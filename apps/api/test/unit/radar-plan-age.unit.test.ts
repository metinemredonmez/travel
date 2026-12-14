// Plan ayrıntısı (PLC-05): saklanan planın fiyatlarının okuma anına göre yaşlandırılması (PLC-02 AC2) ve plan
// bağlantılarının birleştirilmesi. Saf fonksiyonlar; veritabanı yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Schemas } from '@travel/contract';
import { agePlanPrices, mergePlanLinks } from '../../src/modules/radar/compose.js';

type Plan = Schemas['PlanSuggestion'];
type Warning = Schemas['Warning'];

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-14T09:00:00Z');
/** `days` gün (ve bir saat) önce: gün sayısı tam `days` çıkar. */
const ago = (days: number) => new Date(NOW - days * DAY - 3_600_000).toISOString();
const money = (min: number, max: number): Schemas['MoneyRange'] => ({ minKurus: min, maxKurus: max, currency: 'TRY' });

const STAY_PLACE = '01938a10-0000-7000-8000-000000000001';
const UNIT = '01938a10-0000-7000-8000-000000000002';
const ATV_PLACE = '01938a10-0000-7000-8000-000000000003';
const ATV_EXPERIENCE = '01938a10-0000-7000-8000-000000000004';

function card(id: string, category: string, observedAt: string | null): Schemas['PlaceCard'] {
  return {
    id,
    name: `Tesis ${id.slice(-1)}`,
    category,
    regionId: '01938a00-0000-7000-8000-000000000001',
    district: 'Sapanca',
    location: { lat: 40.69, lon: 30.27 },
    tags: [],
    license: null,
    priceRange: observedAt === null ? null : money(400_000, 500_000),
    priceObservedAt: observedAt,
  } as Schemas['PlaceCard'];
}

const weatherWarnings: Warning[] = [
  { code: 'heavy_rain', severity: 'warning', message: 'Kuvvetli yağış bekleniyor.' },
  { code: 'over_budget', severity: 'warning', message: 'Bütçenin %10 üstünde.' },
];
const pet: Warning = { code: 'pet_policy_unverified', severity: 'info', message: 'Evcil hayvan politikası doğrulanmadı.' };

function overnight(o: { stayDays: number; activityDays: number; stayFreshness?: 'fresh' | 'stale'; warnings?: Warning[] }): Plan {
  const stayObserved = ago(o.stayDays);
  const activityObserved = ago(o.activityDays);
  return {
    id: '01938a20-0000-7000-8000-000000000001',
    rank: 1,
    score: 80,
    scoreBreakdown: {} as Schemas['ScoreBreakdown'],
    reasons: [],
    region: { id: '01938a00-0000-7000-8000-000000000001', name: 'Sapanca–Kartepe' },
    accommodation: {
      place: card(STAY_PLACE, 'accommodation', stayObserved),
      nights: 1,
      unitOptions: {
        cheapest: [{ unitId: UNIT, unitName: '4 kişilik', count: 1, nights: 1, range: money(400_000, 500_000) }],
        fewestUnits: [{ unitId: UNIT, unitName: '4 kişilik', count: 1, nights: 1, range: money(400_000, 500_000) }],
      },
    },
    activities: [{ place: card(ATV_PLACE, 'activity', activityObserved), experienceId: ATV_EXPERIENCE, driveMinutesFromStay: 10 }],
    food: [],
    travel: { driveMinutes: 95, approximate: false, note: 'Trafiksiz tahmini süre' },
    timeline: [{ day: '2026-12-19', time: '11:00', kind: 'arrival', title: 'Varış', placeId: STAY_PLACE }],
    weather: {} as Schemas['WeatherSummary'],
    cost: {
      headcount: 4,
      perPerson: money(Math.floor(650_000 / 4), Math.ceil(750_000 / 4)),
      total: money(650_000, 750_000),
      components: [
        {
          kind: 'accommodation',
          label: 'Konaklama: Tesis 1',
          subjectId: STAY_PLACE,
          range: money(400_000, 500_000),
          basis: 'total',
          observedAt: stayObserved,
          source: 'phone',
          freshness: o.stayFreshness ?? 'fresh',
        },
        {
          kind: 'pet_fee',
          label: 'Evcil hayvan ücreti',
          subjectId: STAY_PLACE,
          range: money(50_000, 50_000),
          basis: 'total',
          observedAt: ago(200),
          source: null,
          freshness: 'stale',
        },
        {
          kind: 'activity',
          label: 'Aktivite: ATV',
          subjectId: ATV_EXPERIENCE,
          range: money(200_000, 200_000),
          basis: 'per_person',
          observedAt: activityObserved,
          source: 'website',
          freshness: 'fresh',
        },
      ],
      excludes: ['road_costs'],
      notice: 'Tahmini; rezervasyon her sağlayıcıyla ayrı yapılır.',
    },
    warnings: o.warnings ?? [...weatherWarnings, pet],
    outboundLinks: [],
    memberFit: null,
    disclaimer: 'Bu plan bir öneridir.',
  };
}

const codes = (p: Plan) => p.warnings.map((w) => w.code);

test('fiyat eşikleri aşılmadıysa plan aynen döner', () => {
  const fresh = overnight({ stayDays: 10, activityDays: 5 });
  assert.equal(agePlanPrices(fresh, NOW), fresh);
  // Kayıtta "50 gün" yazan uyarı okuma anında da 50 gün ise değişiklik yok.
  const stale = overnight({
    stayDays: 50,
    activityDays: 5,
    stayFreshness: 'stale',
    warnings: [...weatherWarnings, { code: 'price_stale', severity: 'warning', message: 'Fiyat 50 gün önce doğrulandı; güncel olmayabilir.' }, pet],
  });
  assert.equal(agePlanPrices(stale, NOW), stale);
});

test('45 günü geçen kalem "güncel olmayabilir" olur; uyarı güncel gün sayısıyla hava ve bütçeden sonra gelir', () => {
  const plan = overnight({ stayDays: 40, activityDays: 5 });
  const aged = agePlanPrices(plan, NOW + 6 * DAY);
  const stay = aged.cost.components.find((c) => c.kind === 'accommodation');
  assert.equal(stay?.freshness, 'stale');
  assert.deepEqual(stay?.range, money(400_000, 500_000));
  assert.deepEqual(codes(aged), ['heavy_rain', 'over_budget', 'price_stale', 'pet_policy_unverified']);
  assert.equal(aged.warnings[2]?.message, 'Fiyat 46 gün önce doğrulandı; güncel olmayabilir.');
  assert.deepEqual(aged.cost.total, plan.cost.total);
  assert.equal(plan.cost.components[0]?.freshness, 'fresh', 'girdi değişmez');

  // Kayıttaki gün sayısı eskidiyse yalnız mesaj güncellenir.
  const later = agePlanPrices(aged, NOW + 9 * DAY);
  assert.equal(later.warnings[2]?.message, 'Fiyat 49 gün önce doğrulandı; güncel olmayabilir.');
  assert.equal(later.warnings.length, aged.warnings.length);
});

test('90 günü geçen konaklama fiyatı gizlenir: kalem, ünite tutarları, kart aralığı ve toplam kalkar', () => {
  const plan = overnight({
    stayDays: 60,
    activityDays: 5,
    stayFreshness: 'stale',
    warnings: [...weatherWarnings, { code: 'price_stale', severity: 'warning', message: 'Fiyat 60 gün önce doğrulandı; güncel olmayabilir.' }, pet],
  });
  const aged = agePlanPrices(plan, NOW + 31 * DAY);
  const stay = aged.cost.components.find((c) => c.kind === 'accommodation');
  assert.equal(stay?.range, null);
  assert.equal(stay?.basis, null);
  assert.equal(stay?.freshness, 'hidden');
  assert.ok(aged.accommodation?.unitOptions.cheapest.every((u) => u.range === undefined && u.count === 1));
  assert.ok(aged.accommodation?.unitOptions.fewestUnits.every((u) => u.range === undefined));
  assert.equal(aged.accommodation?.place.priceRange, null);
  assert.equal(aged.accommodation?.place.priceObservedAt, null);
  assert.equal(aged.cost.total, null, 'konaklama tutarı yoksa toplam yok');
  assert.equal(aged.cost.perPerson, null);
  assert.deepEqual(codes(aged), ['heavy_rain', 'over_budget', 'price_hidden', 'pet_policy_unverified']);
  assert.equal(aged.warnings[2]?.message, 'Fiyatı tesisten sorun.');
  // Evcil hayvan ücreti politikadan gelir; fiyat gözlemi gibi gizlenmez.
  assert.deepEqual(aged.cost.components.find((c) => c.kind === 'pet_fee'), plan.cost.components[1]);
});

test('90 günü geçen aktivite fiyatı gizlenir; toplam kalan kalemlerden yeniden hesaplanır', () => {
  const plan = overnight({ stayDays: 10, activityDays: 85, warnings: [] });
  const aged = agePlanPrices(plan, NOW + 5 * DAY);
  const atv = aged.cost.components.find((c) => c.kind === 'activity');
  assert.equal(atv?.range, null);
  assert.equal(atv?.freshness, 'hidden');
  assert.deepEqual(aged.cost.total, money(450_000, 550_000));
  assert.deepEqual(aged.cost.perPerson, money(112_500, 137_500));
  assert.equal(aged.activities[0]?.place.priceRange, null);
  assert.deepEqual(codes(aged), [], 'ana bileşen konaklama ve taze');
});

test('günübirlikte ana bileşen varış kaydındaki tesisin deneyimidir', () => {
  const base = overnight({ stayDays: 10, activityDays: 80, warnings: [] });
  const dayTrip: Plan = {
    ...base,
    accommodation: null,
    timeline: [{ day: '2026-12-19', time: '10:00', kind: 'arrival', title: 'Varış', placeId: ATV_PLACE }],
    cost: { ...base.cost, components: base.cost.components.filter((c) => c.kind === 'activity'), total: money(200_000, 200_000) },
  };
  const stale = agePlanPrices(dayTrip, NOW);
  assert.deepEqual(codes(stale), ['price_stale']);
  assert.equal(stale.cost.components[0]?.freshness, 'stale');
  const hidden = agePlanPrices(dayTrip, NOW + 10 * DAY);
  assert.deepEqual(codes(hidden), ['price_hidden']);
  assert.equal(hidden.cost.total, null);
  assert.equal(hidden.cost.perPerson, null);
});

test('plan bağlantıları: bileşen sırası korunur, aynı bağlantı bir kez, affiliate en sonda', () => {
  const link = (id: string, kind: 'direct' | 'affiliate', placeId: string): Schemas['OutboundLinkPublic'] => ({
    id,
    kind,
    partner: kind === 'affiliate' ? 'Partner' : null,
    label: id,
    redirectUrl: `/r/${id}`,
    disclosure: kind === 'affiliate' ? 'Bu bağlantıdan komisyon alabiliriz' : null,
    placeId,
  });
  const stay = [link('wa', 'direct', STAY_PLACE), link('aff', 'affiliate', STAY_PLACE), link('web', 'direct', STAY_PLACE)];
  const atv = [link('atv-web', 'direct', ATV_PLACE), link('wa', 'direct', STAY_PLACE)];
  assert.deepEqual(
    mergePlanLinks([stay, atv]).map((l) => l.id),
    ['wa', 'web', 'atv-web', 'aff'],
  );
  assert.deepEqual(mergePlanLinks([]), []);
});
