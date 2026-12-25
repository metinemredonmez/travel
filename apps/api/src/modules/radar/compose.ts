// Hazır plan bileşimi (PRD §4.4–4.7; RAD-06, RAD-07). Saf fonksiyonlar: yakındaki aktivite ve yeme-içme seçimi,
// maliyet aralığı, zaman çizelgesi, uyarılar ve kart nedenleri. Metinlerde "paket", "her şey dahil" ve "en ucuz"
// geçmez (RAD-07 AC2; İL-04, İL-07); tek toplam fiyat yoktur, her tutar aralıktır.
import type { Schemas } from '@travel/contract';
import type { RadarExperience, RadarPlace, RadarPlaceDetails, RadarPrice } from '../catalog/index.js';
import { approxTravel } from '../geo/index.js';
import { type ForecastHour, summarizeDay, WEATHER_NOTE, type WeatherWindow } from '../weather/index.js';
import { type Allocations, experiencePrice, type PriceRange, picksTotal, type UnitPick } from './filters.js';
import type { PetSize } from './query.js';
import { localParts, zonedToUtc } from './time-window.js';

const DAY_MS = 86_400_000;

/** PRD §4.4: aktivite konaklamadan ≤ 30 dk, yeme-içme ≤ 20 dk; en çok 3'er. */
export const NEARBY_ACTIVITY_MAX_MIN = 30;
export const NEARBY_FOOD_MAX_MIN = 20;
export const MAX_ACTIVITIES = 3;
export const MAX_FOOD = 3;
/**
 * Kapalı mekân alt türleri: hava kötüyse öne alınır (PRD §4.4). Sözlükte henüz kapalı mekân alt türü yok; liste
 * katalogla birlikte genişler (Açık soru).
 */
export const INDOOR_SUBTYPES: ReadonlySet<string> = new Set<string>();
/** Hava bileşeni bunun altındaysa "kötü hava" sayılır (Varsayım). */
export const BAD_WEATHER_BELOW = 0.4;

/** Ek A.6 eşikleri (gün). */
export const LICENSE_RECHECK_DAYS = 150;
export const PRICE_STALE_DAYS = 45;
/** PLC-02 AC2: 90 günü geçen fiyat gözlemi gösterilmez ("Fiyatı tesisten sorun"). */
export const PRICE_HIDDEN_DAYS = 90;
export const OPENING_STALE_DAYS = 90;
export const PET_POLICY_STALE_DAYS = 180;
export const CONTACT_STALE_DAYS = 180;

/** Tatil fiyatı girilmemiş tesiste sıradan gün fiyatı gösterilirken (RAD-13). */
export const HOLIDAY_PRICE_TEXT = 'Tarihler resmî tatile denk geliyor; tesisin tatil fiyatı bilinmiyor, tutar farklı olabilir.';

export const COST_NOTICE = 'Tahmini; rezervasyon her sağlayıcıyla ayrı yapılır.';
/** RAD-05 AC2. */
export const TRAVEL_NOTE = 'Trafiksiz tahmini süre';

// --- Yakındakiler ------------------------------------------------------------------------------------------------

export interface NearbyPlace {
  place: RadarPlace;
  details: RadarPlaceDetails;
}

export interface NearbyPick extends NearbyPlace {
  minutes: number;
  experience: RadarExperience | null;
  indoor: boolean;
}

/** Konaklamadan (günübirlikte ana yerden) yaklaşık süre; tesisler arası süre aramada motora sorulmaz (40 §6.1). */
export function minutesBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return Math.ceil(approxTravel(a, b).durationS / 60);
}

export function pickNearby(o: {
  anchor: RadarPlace;
  pool: NearbyPlace[];
  categories: ReadonlySet<string>;
  maxMinutes: number;
  limit: number;
  preferred: string[];
  required: string[];
  pets: number;
  badWeather: boolean;
  exclude: ReadonlySet<string>;
}): NearbyPick[] {
  const picks: { pick: NearbyPick; matches: number }[] = [];
  for (const n of o.pool) {
    if (!o.categories.has(n.place.category) || o.exclude.has(n.place.id) || n.place.id === o.anchor.id) continue;
    // Yalnız "yok" olarak doğrulanmış şart etiketi ve kapalı evcil hayvan politikası eler (bilinmeyen kalır).
    if (o.required.some((t) => n.details.falseTags.has(t))) continue;
    if (o.pets > 0 && n.place.pet.allowed === false) continue;
    const minutes = minutesBetween(o.anchor, n.place);
    if (minutes > o.maxMinutes) continue;
    picks.push({
      pick: { ...n, minutes, experience: n.details.experiences[0] ?? null, indoor: INDOOR_SUBTYPES.has(n.place.subtype) },
      matches: o.preferred.filter((t) => n.details.tags.has(t)).length,
    });
  }
  picks.sort(
    (a, b) =>
      (o.badWeather ? Number(b.pick.indoor) - Number(a.pick.indoor) : 0) ||
      b.matches - a.matches ||
      a.pick.minutes - b.pick.minutes ||
      a.pick.place.id.localeCompare(b.pick.place.id),
  );
  return picks.slice(0, o.limit).map((x) => x.pick);
}

// --- Maliyet (PRD §4.4 "Maliyet"; İL-04) ---------------------------------------------------------------------------

export interface CostResult {
  cost: Schemas['PlanCost'];
  /** Ana bileşenin (konaklama ya da günübirlikte ana aktivite) fiyat tazeliği. */
  anchorPrice: 'fresh' | 'stale' | 'hidden' | 'none';
  /** Kullanılan en eski fiyat gözleminin yaşı (gün). */
  oldestPriceDays: number | null;
  /** Tutarın bir bölümü tatil gününe denk geliyor ama tatil fiyatı girilmemiş (RAD-13). */
  holidayGuess: boolean;
}

function money(min: number, max: number): Schemas['MoneyRange'] {
  return { minKurus: min, maxKurus: max, currency: 'TRY' };
}

function oldest(observations: RadarPrice[]): RadarPrice | null {
  return observations.reduce<RadarPrice | null>((o, p) => (o === null || p.observedAt < o.observedAt ? p : o), null);
}

function priceFreshness(range: PriceRange | null, hidden: boolean): Schemas['CostComponent']['freshness'] {
  if (range === null) return 'hidden';
  if (hidden) return 'hidden';
  return range.observations.some((p) => p.ageDays >= PRICE_STALE_DAYS) ? 'stale' : 'fresh';
}

function component(
  kind: Schemas['CostComponent']['kind'],
  label: string,
  subjectId: string,
  range: PriceRange | null,
  basis: Schemas['CostComponent']['basis'],
  hidden: boolean,
): Schemas['CostComponent'] {
  const first = range ? oldest(range.observations) : null;
  return {
    kind,
    label,
    subjectId,
    range: range ? money(range.min, range.max) : null,
    basis: range ? basis : null,
    observedAt: first?.observedAt.toISOString() ?? null,
    source: first?.source ?? null,
    freshness: priceFreshness(range, hidden),
  };
}

export function buildCost(o: {
  anchor: RadarPlace;
  overnight: { allocation: Allocations; hidden: boolean; nights: number } | null;
  activities: NearbyPick[];
  activityDate: string;
  holidayDays: ReadonlySet<string>;
  headcount: number;
  pets: { count: number; size: PetSize | null };
  now: number;
}): CostResult {
  const components: Schemas['CostComponent'][] = [];
  const ranges: PriceRange[] = [];
  let coreKnown = true;
  let anchorPrice: CostResult['anchorPrice'] = 'none';

  if (o.overnight) {
    const total = picksTotal(o.overnight.allocation.cheapest);
    const c = component('accommodation', `Konaklama: ${o.anchor.name}`, o.anchor.id, total, 'total', o.overnight.hidden);
    components.push(c);
    anchorPrice = c.freshness === 'estimate' ? 'none' : c.freshness;
    if (total) ranges.push(total);
    else coreKnown = false;

    const fee = o.anchor.pet.feeKurus;
    const basis = o.anchor.pet.feeBasis;
    if (o.pets.count > 0 && fee !== null && basis !== null) {
      const amount = basis === 'per_pet_night' ? fee * o.pets.count * o.overnight.nights : basis === 'per_pet_stay' ? fee * o.pets.count : fee;
      const observed = o.anchor.pet.observedAt;
      const stale = observed === null || o.now - observed.getTime() >= PET_POLICY_STALE_DAYS * DAY_MS;
      components.push({
        kind: 'pet_fee',
        label: 'Evcil hayvan ücreti',
        subjectId: o.anchor.id,
        range: money(amount, amount),
        basis: 'total',
        observedAt: observed?.toISOString() ?? null,
        source: null,
        freshness: stale ? 'stale' : 'fresh',
      });
      ranges.push({ min: amount, max: amount, observations: [] });
    }
  }

  for (const a of o.activities) {
    if (!a.experience) continue;
    const price = experiencePrice(a.details.prices, a.experience.id, o.activityDate, o.headcount, o.holidayDays);
    const range = price.ok ? price.range : null;
    const basis = range?.observations[0]?.basis === 'per_group' ? 'per_group' : 'per_person';
    const c = component('activity', `Aktivite: ${a.experience.name}`, a.experience.id, range, basis, !price.ok && price.hidden);
    components.push(c);
    if (range) ranges.push(range);
    if (!o.overnight && a.place.id === o.anchor.id) anchorPrice = c.freshness === 'estimate' ? 'none' : c.freshness;
  }

  const known = coreKnown && ranges.length > 0;
  const total = known ? money(ranges.reduce((s, r) => s + r.min, 0), ranges.reduce((s, r) => s + r.max, 0)) : null;
  const perPerson = total ? money(Math.floor(total.minKurus / o.headcount), Math.ceil(total.maxKurus / o.headcount)) : null;
  const ages = ranges.flatMap((r) => r.observations.map((p) => p.ageDays));
  return {
    cost: { headcount: o.headcount, perPerson, total, components, excludes: ['road_costs'], notice: COST_NOTICE },
    anchorPrice,
    oldestPriceDays: ages.length > 0 ? Math.max(...ages) : null,
    holidayGuess: ranges.some((r) => r.holidayGuess === true),
  };
}

export function allocationItems(picks: UnitPick[], nights: number): Schemas['UnitAllocationItem'][] {
  return picks.map((p) => {
    const item: Schemas['UnitAllocationItem'] = { unitId: p.unit.id, unitName: p.unit.name, count: p.count, nights };
    if (p.price) item.range = money(p.count * p.price.min, p.count * p.price.max);
    return item;
  });
}

// --- Tazelik (PRD §4.3 "tazelik", Ek A.6) ------------------------------------------------------------------------

export function staleFields(o: {
  place: RadarPlace;
  details: RadarPlaceDetails;
  anchorPrice: CostResult['anchorPrice'];
  openingObservedAt: Date | null;
  pets: number;
  now: number;
}): number {
  const old = (d: Date | null, days: number) => d === null || o.now - d.getTime() >= days * DAY_MS;
  let n = 0;
  const cat = o.place.category;
  if (cat === 'accommodation' && old(o.place.licenseVerifiedAt, LICENSE_RECHECK_DAYS)) n += 1;
  if ((cat === 'accommodation' || cat === 'activity') && o.anchorPrice !== 'fresh') n += 1;
  if (cat !== 'poi' && old(o.openingObservedAt, OPENING_STALE_DAYS)) n += 1;
  if (cat === 'accommodation' && o.pets > 0 && old(o.place.pet.observedAt, PET_POLICY_STALE_DAYS)) n += 1;
  if (cat !== 'poi' && old(o.details.contactVerifiedAt, CONTACT_STALE_DAYS)) n += 1;
  return n;
}

// --- Hava özeti ---------------------------------------------------------------------------------------------------

export function weatherSummary(w: WeatherWindow): Schemas['WeatherSummary'] {
  return {
    status: w.status,
    lowConfidence: w.lowConfidence,
    days: w.days.filter((d) => d.hours !== null).map((d) => summarizeDay(d.date, d.hours ?? [])),
    forecastIssuedAt: w.issuedAt?.toISOString() ?? null,
    note: WEATHER_NOTE,
  };
}

// --- Zaman çizelgesi (PRD §4.4) ----------------------------------------------------------------------------------

const QUARTER_MS = 15 * 60_000;

function hhmm(ms: number): string {
  const p = localParts(ms);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Saat aralığının yağış riski (0–100); tahmin yoksa 50. */
function rainRisk(hours: ForecastHour[], from: number, to: number): number {
  const inSlot = hours.filter((h) => h.t >= from && h.t < to && h.precipProb !== null);
  if (inSlot.length === 0) return 50;
  return inSlot.reduce((s, h) => s + (h.precipProb as number), 0) / inSlot.length;
}

const ACTIVITY_SLOTS = [10, 15];
const MEAL_SLOTS: [number, number, string][] = [
  [13, 0, 'Öğle yemeği'],
  [19, 30, 'Akşam yemeği'],
];
const SLOT_MS = 2 * 3_600_000;

export function buildTimeline(o: {
  windowStart: number;
  windowEnd: number;
  driveMinutes: number;
  anchor: RadarPlace;
  overnight: boolean;
  activities: NearbyPick[];
  food: NearbyPick[];
  hours: ForecastHour[];
}): Schemas['TimelineEntry'][] {
  const drive = o.driveMinutes * 60_000;
  const arrival = Math.ceil((o.windowStart + drive) / QUARTER_MS) * QUARTER_MS;
  const departure = Math.max(arrival, Math.floor((o.windowEnd - drive) / QUARTER_MS) * QUARTER_MS);
  const entries: { at: number; e: Schemas['TimelineEntry'] }[] = [];
  const entry = (at: number, kind: Schemas['TimelineEntry']['kind'], title: string, extra: Partial<Schemas['TimelineEntry']> = {}) =>
    entries.push({ at, e: { day: localParts(at).date, time: hhmm(at), kind, title: clip(title, 80), placeId: null, experienceId: null, note: null, ...extra } });

  entry(arrival, 'arrival', `Varış: ${o.anchor.name}`, { placeId: o.anchor.id });

  const firstDay = localParts(arrival).date;
  const lastDay = localParts(departure).date;
  const days: string[] = [];
  for (let d = firstDay; d <= lastDay; d = localParts(zonedToUtc(d, 12) + DAY_MS).date) days.push(d);

  const free = days.flatMap((d) => ACTIVITY_SLOTS.map((h) => zonedToUtc(d, h))).filter((t) => t >= arrival + 30 * 60_000 && t + SLOT_MS <= departure);
  for (const a of o.activities) {
    if (free.length === 0) break;
    // Açık havada yağış riski en düşük boş saat; eşitlikte en erken (PRD §4.4: hava durumuna göre).
    const best = a.indoor ? free[0] : [...free].sort((x, y) => rainRisk(o.hours, x, x + SLOT_MS) - rainRisk(o.hours, y, y + SLOT_MS) || x - y)[0];
    if (best === undefined) break;
    free.splice(free.indexOf(best), 1);
    const title = a.experience ? a.experience.name : a.place.name;
    entry(best, 'activity', title, { placeId: a.place.id, experienceId: a.experience?.id ?? null });
  }

  const meals = days.flatMap((d) => MEAL_SLOTS.map(([h, m, label]) => ({ at: zonedToUtc(d, h, m), label }))).filter((s) => s.at > arrival && s.at < departure);
  o.food.forEach((f, i) => {
    const slot = meals[i];
    if (slot) entry(slot.at, 'meal', `${slot.label}: ${f.place.name}`, { placeId: f.place.id });
  });

  if (o.overnight || departure > arrival) entry(departure, 'departure', 'Dönüş');
  return entries.sort((a, b) => a.at - b.at).map((x) => x.e);
}

// --- Uyarılar ------------------------------------------------------------------------------------------------------

type Warning = Schemas['Warning'];

export function buildWarnings(o: {
  petUnverified: boolean;
  openingUnverified: boolean;
  cost: CostResult;
  weather: WeatherWindow;
  driveApproximate: boolean;
  overBudgetPct: number | null;
  firstLead: number;
  horizonLastLead: number;
  /** Plan günlerinde tesisin yerini ilgilendiren doğa uyarıları (WX-02). */
  natureAlerts?: readonly Pick<Schemas['NatureAlert'], 'severity' | 'title' | 'source'>[];
  /** Grup radarı: menzili dışında kalan katılımcı sayısı (GRP-05 AC4). */
  outOfRangeMembers?: number;
  /** Grup radarı: bütçe grubun en düşük sınırıdır; aşım oranı yazılmaz (tutar sızmasın; GRP-05 AC2). */
  groupBudget?: boolean;
}): Warning[] {
  const out: Warning[] = [];
  const add = (code: Warning['code'], severity: Warning['severity'], message: string) => out.push({ code, severity, message });
  if (o.outOfRangeMembers) add('out_of_range_for_members', 'warning', `${o.outOfRangeMembers} kişi için menzil dışında.`);
  const alerts = new Set(o.weather.days.flatMap((d) => (d.hours ? summarizeDay(d.date, d.hours).alerts : [])));
  // Doğa uyarısı (WX-02): başlık ve kaynak uyarının kendisinden; plan elenmez, karar kişinindir.
  for (const a of o.natureAlerts ?? []) add('nature_alert', a.severity, `${a.title} (${a.source}).`);
  if (alerts.has('thunderstorm')) add('storm', 'critical', 'Gök gürültülü fırtına bekleniyor.');
  if (alerts.has('heavy_rain')) add('heavy_rain', 'warning', 'Kuvvetli yağış bekleniyor.');
  if (alerts.has('strong_wind')) add('strong_wind', 'warning', 'Kuvvetli rüzgâr bekleniyor.');
  if (o.weather.status === 'out_of_range') {
    add('weather_unknown', 'info', `Hava henüz bilinmiyor; tahmin ${Math.max(1, o.firstLead - o.horizonLastLead)} gün sonra netleşir.`);
  } else if (o.weather.status === 'unavailable') {
    add('weather_unavailable', 'info', 'Hava verisi şu an alınamıyor.');
  } else if (o.weather.lowConfidence) {
    add('weather_low_confidence', 'info', 'Hava tahmini 8 günden ileri için; düşük güven.');
  }
  if (o.overBudgetPct !== null) {
    add('over_budget', 'warning', o.groupBudget ? 'Grubun bütçe sınırının üstünde.' : `Bütçenin %${o.overBudgetPct} üstünde.`);
  }
  const price = priceWarning(o.cost.anchorPrice === 'hidden', o.cost.oldestPriceDays);
  if (price) out.push(price);
  if (o.cost.holidayGuess) add('price_holiday_unknown', 'warning', HOLIDAY_PRICE_TEXT);
  if (o.petUnverified) add('pet_policy_unverified', 'info', 'Evcil hayvan politikası doğrulanmadı.');
  if (o.openingUnverified) add('opening_unverified', 'warning', 'Açıklık doğrulanmadı; gitmeden önce tesise sorun.');
  if (o.driveApproximate) add('drive_time_approximate', 'info', 'Sürüş süresi yaklaşık: kuş uçuşu mesafeden hesaplandı.');
  return out;
}

/** Fiyat uyarısı: ana bileşenin fiyatı gizliyse "sorun", değilse en eski gözlem 45 günü geçtiyse gün sayısıyla. */
function priceWarning(anchorHidden: boolean, oldestDays: number | null): Warning | null {
  if (anchorHidden) return { code: 'price_hidden', severity: 'warning', message: 'Fiyatı tesisten sorun.' };
  if (oldestDays !== null && oldestDays >= PRICE_STALE_DAYS) {
    return { code: 'price_stale', severity: 'warning', message: `Fiyat ${oldestDays} gün önce doğrulandı; güncel olmayabilir.` };
  }
  return null;
}

/** Fiyat uyarısının listedeki yeri: hava ve bütçe uyarılarından sonra (buildWarnings sırası). */
const BEFORE_PRICE: ReadonlySet<Warning['code']> = new Set([
  'out_of_range_for_members',
  'nature_alert',
  'storm',
  'heavy_rain',
  'strong_wind',
  'weather_unknown',
  'weather_unavailable',
  'weather_low_confidence',
  'over_budget',
]);

type Plan = Schemas['PlanSuggestion'];
type Card = Schemas['PlaceCard'];

/**
 * Saklanan planın fiyatlarını okuma anına göre yaşlandırır (PLC-02 AC2; arama 30 gün saklanır, bu sürede gözlem
 * 90 günü aşabilir). Kalemin en eski gözlemi 45 günü geçtiyse "güncel olmayabilir"; 90 günü geçtiyse kalemin tutarı,
 * konaklamada ünite tutarları ve kart aralığı kalkar. Toplam, kalan kalemlerden plan kurulurken kullanılan kuralla
 * yeniden hesaplanır (konaklama tutarı yoksa toplam yok). Fiyat uyarısı güncel gün sayısıyla yeniden yazılır.
 * Hiçbir eşik aşılmadıysa plan aynen döner.
 */
/** Yaşlandırmanın okuduğu alanlar; paylaşılan plan gövdesi de (PLC-06) bu alanları taşır. */
export type AgeablePlan = Pick<Plan, 'accommodation' | 'activities' | 'food' | 'timeline' | 'cost' | 'warnings'>;

export function agePlanPrices<P extends AgeablePlan>(plan: P, now: number): P {
  const age = (iso: string) => Math.floor((now - Date.parse(iso)) / DAY_MS);
  let changed = false;
  const components = plan.cost.components.map((c): Schemas['CostComponent'] => {
    // Evcil hayvan ücreti politikadan gelir; fiyat gözlemi değildir.
    if (c.kind === 'pet_fee' || c.range === null || !c.observedAt || !c.source) return c;
    const days = age(c.observedAt);
    if (days >= PRICE_HIDDEN_DAYS) {
      changed = true;
      return { ...c, range: null, basis: null, freshness: 'hidden' };
    }
    if (days >= PRICE_STALE_DAYS && c.freshness === 'fresh') {
      changed = true;
      return { ...c, freshness: 'stale' };
    }
    return c;
  });
  const agedCard = (card: Card): Card => {
    if (!card.priceObservedAt || age(card.priceObservedAt) < PRICE_HIDDEN_DAYS) return card;
    changed = true;
    return { ...card, priceRange: null, priceObservedAt: null };
  };
  const accommodationCost = components.find((c) => c.kind === 'accommodation');
  let accommodation = plan.accommodation;
  if (accommodation) {
    const options = accommodation.unitOptions;
    const strip = accommodationCost?.freshness === 'hidden' && [...options.cheapest, ...options.fewestUnits].some((u) => u.range !== undefined);
    if (strip) changed = true;
    const bare = (items: Schemas['UnitAllocationItem'][]) =>
      items.map((u) => {
        const copy = { ...u };
        delete copy.range;
        return copy;
      });
    accommodation = {
      ...accommodation,
      place: agedCard(accommodation.place),
      unitOptions: strip ? { cheapest: bare(options.cheapest), fewestUnits: bare(options.fewestUnits) } : options,
    };
  }
  const activities = plan.activities.map((a) => ({ ...a, place: agedCard(a.place) }));
  const food = plan.food.map((f) => ({ ...f, place: agedCard(f.place) }));

  // Fiyat uyarısı her okumada güncel gün sayısıyla kurulur. Ana bileşen: konaklama; günübirlikte varış kaydındaki
  // tesisin deneyimi (buildCost ile aynı kural).
  const priced = components.filter((c) => c.range !== null);
  const arrival = plan.timeline.find((t) => t.kind === 'arrival')?.placeId ?? null;
  const anchorExperience = plan.accommodation === null ? (plan.activities.find((a) => a.place.id === arrival)?.experienceId ?? null) : null;
  const anchor = accommodationCost ?? components.find((c) => c.kind === 'activity' && anchorExperience !== null && c.subjectId === anchorExperience);
  const ages = priced.filter((c) => c.kind !== 'pet_fee' && !!c.observedAt).map((c) => age(c.observedAt as string));
  const price = priceWarning(anchor?.freshness === 'hidden', ages.length > 0 ? Math.max(...ages) : null);
  const isPrice = (w: Warning) => w.code === 'price_hidden' || w.code === 'price_stale';
  const current = plan.warnings.find(isPrice) ?? null;
  if (price?.code !== current?.code || price?.message !== current?.message) changed = true;
  if (!changed) return plan;

  const coreKnown = accommodationCost === undefined || accommodationCost.range !== null;
  const sum = (pick: (r: Schemas['MoneyRange']) => number) => priced.reduce((s, c) => s + pick(c.range as Schemas['MoneyRange']), 0);
  const total: Schemas['MoneyRange'] | null =
    coreKnown && priced.length > 0 ? { minKurus: sum((r) => r.minKurus), maxKurus: sum((r) => r.maxKurus), currency: 'TRY' } : null;
  const headcount = plan.cost.headcount;
  const perPerson: Schemas['MoneyRange'] | null = total
    ? { minKurus: Math.floor(total.minKurus / headcount), maxKurus: Math.ceil(total.maxKurus / headcount), currency: 'TRY' }
    : null;
  const warnings = plan.warnings.filter((w) => !isPrice(w));
  if (price) {
    let at = 0;
    warnings.forEach((w, i) => {
      if (BEFORE_PRICE.has(w.code)) at = i + 1;
    });
    warnings.splice(at, 0, price);
  }
  return { ...plan, accommodation, activities, food, cost: { ...plan.cost, components, total, perPerson }, warnings };
}

/**
 * Plan bağlantılarını birleştirir: bileşen sırasıyla (konaklama, sonra aktiviteler), aynı bağlantı bir kez; doğrudan
 * bağlantılar önce, affiliate en sonda (İL-11).
 */
export function mergePlanLinks(lists: Schemas['OutboundLinkPublic'][][]): Schemas['OutboundLinkPublic'][] {
  const seen = new Set<string>();
  const unique = lists.flat().filter((l) => !seen.has(l.id) && seen.add(l.id));
  return [...unique.filter((l) => l.kind !== 'affiliate'), ...unique.filter((l) => l.kind === 'affiliate')];
}

// --- Nedenler (PRD §4.5, RAD-07 AC1) -------------------------------------------------------------------------------

export interface StoredReason {
  component: 'vibe' | 'weather' | 'budget' | 'drive' | 'freshness';
  code: string;
  params: Record<string, string | number | boolean | string[]>;
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} dk`;
  return m === 0 ? `${h} sa` : `${h} sa ${m} dk`;
}

export function reasonText(r: StoredReason): string {
  switch (r.code) {
    case 'tags_matched':
      return clip((r.params.labels as string[]).join(', '), 120);
    case 'weather_good':
      return `Hava uygun: en yüksek ${Number(r.params.maxTempC)}°C, yağış olasılığı %${Number(r.params.precipPct)}${r.params.lowConfidence ? ' (düşük güven)' : ''}`;
    case 'drive_time':
      return `Yol: ${formatDuration(r.params.minutes as number)}${r.params.approximate ? ' (yaklaşık)' : ''}`;
    case 'within_budget':
      return 'Kişi başı tahmini tutar bütçe içinde';
    case 'fresh_data':
      return 'Belge, fiyat ve açıklık bilgisi güncel';
    default:
      return '';
  }
}

/** En çok puan getiren bileşenlerden, anlatılabilir olan en çok 3'ü (eşitlikte bileşen sırası). */
export function buildReasons(o: {
  points: Record<StoredReason['component'], number>;
  values: Record<StoredReason['component'], number>;
  matchedLabels: string[];
  weather: Schemas['WeatherSummary'];
  driveMinutes: number;
  driveApproximate: boolean;
  withinBudget: boolean;
}): StoredReason[] {
  const order: StoredReason['component'][] = ['vibe', 'weather', 'budget', 'drive', 'freshness'];
  const candidates: StoredReason[] = [];
  if (o.matchedLabels.length > 0) candidates.push({ component: 'vibe', code: 'tags_matched', params: { labels: o.matchedLabels.slice(0, 3) } });
  const day = o.weather.days[0];
  if (day && o.values.weather >= 0.6 && o.weather.status !== 'unavailable' && o.weather.status !== 'out_of_range') {
    candidates.push({
      component: 'weather',
      code: 'weather_good',
      params: { maxTempC: Math.round(day.tempMaxC), precipPct: day.precipProbabilityPct, lowConfidence: o.weather.lowConfidence },
    });
  }
  if (o.withinBudget) candidates.push({ component: 'budget', code: 'within_budget', params: {} });
  candidates.push({ component: 'drive', code: 'drive_time', params: { minutes: o.driveMinutes, approximate: o.driveApproximate } });
  if (o.values.freshness === 1) candidates.push({ component: 'freshness', code: 'fresh_data', params: {} });
  return candidates
    .sort((a, b) => o.points[b.component] - o.points[a.component] || order.indexOf(a.component) - order.indexOf(b.component))
    .slice(0, 3);
}
