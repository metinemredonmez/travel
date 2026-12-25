// Sert filtreler ve konaklama hesabı (PRD §4.2 madde 3–5 ve 7, §4.4; RAD-03, RAD-04). Saf fonksiyonlar: veritabanı
// ve saat bilmez; aynı girdi aynı sonucu verir (PRD §4.3 deterministik sıralama).
import type { RadarPlace, RadarPlaceDetails, RadarPrice, RadarSeason, RadarUnit } from '../catalog/index.js';
import type { PetSize } from './query.js';
import { addDays, daysBetween } from './time-window.js';

// --- Takvim ---------------------------------------------------------------------------------------------------

/** 0 = Pazar … 6 = Cumartesi (takvim günü; saat dilimi yok). */
function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Konaklama gecelerinin giriş günleri. */
export function nightDates(firstDay: string, nights: number): string[] {
  return Array.from({ length: nights }, (_, i) => addDays(firstDay, i));
}

export function dateSpan(from: string, to: string): string[] {
  const n = daysBetween(from, to);
  return Array.from({ length: n + 1 }, (_, i) => addDays(from, i));
}

/**
 * Gecenin fiyat günü türü: Cuma ve Cumartesi geceleri hafta sonu (Varsayım: tesislerin "hafta sonu fiyatı" bu
 * iki geceye uygulanır). Tatil gecesi ayrı sorulur (`isHolidayNight`).
 */
export function nightDayType(date: string): 'weekend' | 'weekday' {
  const d = weekdayOf(date);
  return d === 5 || d === 6 ? 'weekend' : 'weekday';
}

/** Tatil gecesi: ertesi günü tatil bloğunda olan gece (hafta sonu gecesiyle aynı kural; calendar.ts `holidayPeriodDays`). */
export function isHolidayNight(date: string, holidayDays: ReadonlySet<string>): boolean {
  return holidayDays.has(addDays(date, 1));
}

/** Gündüz etkinliğinin günü: Cumartesi ve Pazar hafta sonu. */
export function dayDayType(date: string): 'weekend' | 'weekday' {
  const d = weekdayOf(date);
  return d === 0 || d === 6 ? 'weekend' : 'weekday';
}

// --- Sürüş süresi (PRD §4.2 madde 6, RAD-05 AC1) ----------------------------------------------------------------

/**
 * Menzil filtresi: süre yoksa (yol yok) elenir; rotalama süresi menzili aşarsa elenir; kuş uçuşundan türetilen
 * yaklaşık süre menzil × `slack` içinde kalırsa geçer (PRD §4.7).
 */
export function withinDrive(t: { durationS: number | null; approximate: boolean } | undefined, maxMinutes: number, slack: number): boolean {
  if (!t || t.durationS === null) return false;
  return t.durationS <= maxMinutes * 60 * (t.approximate ? slack : 1);
}

// --- Açıklık (PRD §4.2 madde 3) --------------------------------------------------------------------------------

export type Opening = 'open' | 'closed' | 'unknown';

function covers(s: RadarSeason, date: string): boolean {
  if (!s.recurring) return s.startsOn <= date && date <= s.endsOn;
  if (daysBetween(s.startsOn, s.endsOn) >= 364) return true;
  const md = date.slice(5);
  const a = s.startsOn.slice(5);
  const b = s.endsOn.slice(5);
  return a <= b ? a <= md && md <= b : md >= a || md <= b;
}

/**
 * Konunun (tesis ya da ünite) verilen günlerde açıklığı. Kapalı kaydı olan gün kapalı; açık kaydı olan gün açık.
 * Konunun açık dönemleri kayıtlıysa bunların dışındaki gün kapalı sayılır (sezonluk işletme; Varsayım). Hiç kayıt
 * yoksa bilinmiyor: aday kalır, "açıklık doğrulanmadı" uyarısı çıkar.
 */
export function opening(seasons: RadarSeason[], dates: string[], unitId: string | null = null): Opening {
  const own = seasons.filter((s) => (unitId === null ? s.subjectType === 'place' : s.subjectType === 'unit' && s.unitId === unitId));
  if (own.length === 0) return 'unknown';
  const hasOpenPeriods = own.some((s) => s.state === 'open');
  let allOpen = true;
  for (const date of dates) {
    const matching = own.filter((s) => covers(s, date));
    if (matching.some((s) => s.state === 'closed')) return 'closed';
    if (matching.some((s) => s.state === 'open')) continue;
    if (hasOpenPeriods) return 'closed';
    allOpen = false;
  }
  return allOpen ? 'open' : 'unknown';
}

/** Tesis düzeyi açıklık kaydının en yeni gözlem anı (Ek A.6: 90. gün uyarı). */
export function openingObservedAt(seasons: RadarSeason[]): Date | null {
  const own = seasons.filter((s) => s.subjectType === 'place');
  if (own.length === 0) return null;
  return new Date(Math.max(...own.map((s) => s.observedAt.getTime())));
}

// --- Evcil hayvan ve his etiketleri (PRD §4.2 madde 5, RAD-04) ---------------------------------------------------

/** Boyutun üst ağırlığı (kg). Varsayım: küçük ≤ 10, orta ≤ 25, büyük ≤ 45. */
export const PET_SIZE_MAX_KG: Record<PetSize, number> = { small: 10, medium: 25, large: 45 };

export type PetFit = 'not_applicable' | 'ok' | 'unknown' | 'rejected';

export function petFit(place: RadarPlace, pets: { count: number; size: PetSize | null }): PetFit {
  if (pets.count === 0) return 'not_applicable';
  if (place.pet.allowed === false) return 'rejected';
  if (place.pet.allowed === null) return 'unknown';
  if (place.pet.maxCount !== null && pets.count > place.pet.maxCount) return 'rejected';
  if (place.pet.maxWeightKg !== null && pets.size !== null && PET_SIZE_MAX_KG[pets.size] > place.pet.maxWeightKg) return 'rejected';
  return 'ok';
}

/** Etiket tesiste var, yalnız bazı ünitelerde var, doğrulanmış olarak yok ya da bilinmiyor. */
export type TagState = 'place' | 'unit' | 'false' | 'unknown';

export function tagState(place: RadarPlace, details: RadarPlaceDetails, tag: string): TagState {
  // Konaklamada evcil hayvan etiketi önce politika alanından okunur (PRD Ek A.2 `petPolicy.allowed`).
  if (tag === 'pet_friendly' && place.category === 'accommodation' && place.pet.allowed !== null) {
    return place.pet.allowed ? 'place' : 'false';
  }
  if (details.tags.has(tag)) return 'place';
  if (details.falseTags.has(tag)) return 'false';
  if (details.units.some((u) => u.tags.includes(tag))) return 'unit';
  return 'unknown';
}

// --- Fiyat -------------------------------------------------------------------------------------------------------

export interface PriceRange {
  min: number;
  max: number;
  /** Aralığa giren gözlemler (en eski gözlem tarihi ve kaynağı kartta gösterilir). */
  observations: RadarPrice[];
  /** Tatil gününe denk geliyor ama tesisin tatil fiyatı girilmemiş; tutar sıradan gün fiyatından. */
  holidayGuess?: boolean;
}

export type PriceLookup = { ok: true; range: PriceRange } | { ok: false; hidden: boolean };

/** Tatilde önce tatil fiyatı; yoksa günün kendi fiyatı (tahmin olarak işaretli), o da yoksa her gün geçerli fiyat. */
function pick(candidates: RadarPrice[], dayType: string, holiday: boolean): { chosen: RadarPrice[]; guess: boolean } {
  if (holiday) {
    const own = candidates.filter((p) => p.dayType === 'holiday');
    if (own.length > 0) return { chosen: own, guess: false };
  }
  const exact = candidates.filter((p) => p.dayType === dayType);
  if (exact.length > 0) return { chosen: exact, guess: holiday };
  return { chosen: candidates.filter((p) => p.dayType === 'any'), guess: false };
}

/** Ünitenin konaklama boyunca gece fiyatı toplamı. Bir gece bile bilinmiyorsa toplam bilinmiyor. */
export function unitStayPrice(prices: RadarPrice[], unitId: string, nights: string[], holidayDays: ReadonlySet<string>): PriceLookup {
  let min = 0;
  let max = 0;
  const used: RadarPrice[] = [];
  let hidden = false;
  let guessed = false;
  for (const night of nights) {
    const valid = prices.filter(
      (p) =>
        p.subjectType === 'unit' &&
        p.unitId === unitId &&
        p.basis === 'per_unit_night' &&
        p.validFrom <= night &&
        night <= p.validTo &&
        (p.minNights === null || p.minNights <= nights.length),
    );
    const { chosen, guess } = pick(valid, nightDayType(night), isHolidayNight(night, holidayDays));
    const known = chosen.filter((p) => p.amountKurus !== null);
    if (known.length === 0) {
      hidden ||= chosen.length > 0 || valid.some((p) => p.amountKurus === null);
      return { ok: false, hidden };
    }
    const amounts = known.map((p) => p.amountKurus as number);
    min += Math.min(...amounts);
    max += Math.max(...amounts);
    used.push(...known);
    guessed ||= guess;
  }
  return { ok: true, range: priceRange(min, max, dedupe(used), guessed) };
}

/** Deneyimin grup için tutarı: kişi başı fiyat × kişi sayısı ya da grup fiyatı. */
export function experiencePrice(
  prices: RadarPrice[],
  experienceId: string,
  date: string,
  headcount: number,
  holidayDays: ReadonlySet<string>,
): PriceLookup {
  const valid = prices.filter(
    (p) =>
      p.subjectType === 'experience' &&
      p.experienceId === experienceId &&
      (p.basis === 'per_person' || p.basis === 'per_group') &&
      p.validFrom <= date &&
      date <= p.validTo,
  );
  const { chosen, guess } = pick(valid, dayDayType(date), holidayDays.has(date));
  const known = chosen.filter((p) => p.amountKurus !== null);
  if (known.length === 0) return { ok: false, hidden: chosen.length > 0 };
  const totals = known.map((p) => (p.amountKurus as number) * (p.basis === 'per_person' ? headcount : 1));
  return { ok: true, range: priceRange(Math.min(...totals), Math.max(...totals), known, guess) };
}

export function priceRange(min: number, max: number, observations: RadarPrice[], holidayGuess: boolean): PriceRange {
  return holidayGuess ? { min, max, observations, holidayGuess } : { min, max, observations };
}

function dedupe(rows: RadarPrice[]): RadarPrice[] {
  return [...new Set(rows)];
}

// --- Ünite kombinasyonu (PRD §4.2 madde 4, §4.4) ----------------------------------------------------------------

export interface UnitOption {
  unit: RadarUnit;
  /** Konaklama boyunca ünite başına fiyat; bilinmiyorsa null. */
  price: PriceRange | null;
}

export interface UnitPick {
  unit: RadarUnit;
  count: number;
  price: PriceRange | null;
}

export interface Allocations {
  cheapest: UnitPick[];
  fewestUnits: UnitPick[];
}

interface Node {
  unknown: number;
  cost: number;
  units: number;
  counts: number[];
}

type Better = (a: Node, b: Node) => boolean;

const cheaper: Better = (a, b) => a.unknown < b.unknown || (a.unknown === b.unknown && (a.cost < b.cost || (a.cost === b.cost && a.units < b.units)));
const fewer: Better = (a, b) => a.units < b.units || (a.units === b.units && (a.unknown < b.unknown || (a.unknown === b.unknown && a.cost < b.cost)));

/**
 * Kişilere yeten ünite kombinasyonu. Yetişkin yalnız yetişkin yatağına, çocuk her yatağa yerleşir. İki seçenek:
 * fiyatı bilinen en düşük toplam (fiyatı bilinmeyen ünite yalnız gerekiyorsa) ve en az ünite. Sınırlı sırt çantası
 * (durum: kapsanan yetişkin ve toplam yatak, kişi sayısında kesilir; ≤ 21 × 21). Yetmiyorsa null.
 */
export function allocate(options: UnitOption[], adults: number, children: number): Allocations | null {
  const list = [...options].filter((o) => o.unit.count > 0 && o.unit.capacityAdults + o.unit.capacityChildren > 0);
  list.sort((a, b) => a.unit.id.localeCompare(b.unit.id));
  const A = adults;
  const T = adults + children;
  const solve = (better: Better): UnitPick[] | null => {
    let dp = new Map<number, Node>([[0, { unknown: 0, cost: 0, units: 0, counts: list.map(() => 0) }]]);
    list.forEach((o, i) => {
      const next = new Map(dp);
      const seats = o.unit.capacityAdults + o.unit.capacityChildren;
      const maxK = Math.min(o.unit.count, T);
      for (const [key, node] of dp) {
        const a0 = Math.floor(key / (T + 1));
        const t0 = key % (T + 1);
        for (let k = 1; k <= maxK; k++) {
          const a = Math.min(A, a0 + k * o.unit.capacityAdults);
          const t = Math.min(T, t0 + k * seats);
          const counts = [...node.counts];
          counts[i] = k;
          const cand: Node = {
            unknown: node.unknown + (o.price ? 0 : k),
            cost: node.cost + k * (o.price?.min ?? 0),
            units: node.units + k,
            counts,
          };
          const nk = a * (T + 1) + t;
          const cur = next.get(nk);
          if (!cur || better(cand, cur)) next.set(nk, cand);
          if (a === A && t === T) break;
        }
      }
      dp = next;
    });
    const done = dp.get(A * (T + 1) + T);
    if (!done) return null;
    return list.flatMap((o, i) => ((done.counts[i] ?? 0) > 0 ? [{ unit: o.unit, count: done.counts[i] as number, price: o.price }] : []));
  };
  const cheapest = solve(cheaper);
  const fewestUnits = solve(fewer);
  if (cheapest === null || fewestUnits === null) return null;
  return { cheapest, fewestUnits };
}

/** Kombinasyonun konaklama toplamı; bir ünitenin fiyatı bilinmiyorsa null. */
export function picksTotal(picks: UnitPick[]): PriceRange | null {
  if (picks.some((p) => p.price === null)) return null;
  return priceRange(
    picks.reduce((s, p) => s + p.count * (p.price as PriceRange).min, 0),
    picks.reduce((s, p) => s + p.count * (p.price as PriceRange).max, 0),
    dedupe(picks.flatMap((p) => (p.price as PriceRange).observations)),
    picks.some((p) => p.price?.holidayGuess === true),
  );
}
