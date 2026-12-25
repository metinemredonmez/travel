// Grup planının kişi başı maliyet tahmini için tesis bazlı fiyat dökümü (GRP-09 AC2, AC3; 43-openapi
// getCostEstimate). trips modülü tesis fiyatını yalnız bu arayüzden alır (40 §4.2: trips → radar); kişi sayısına
// bölme ve manuel kalemler trips'tedir.
// - Konaklama: kişi sayısına yeten ünite kombinasyonu, Radar'ın `allocate` kuralıyla iki öneri (en düşük toplam ve en
//   az ünite); o tarihlerde kapalı ünite girmez. Elle kombinasyon tesisin açık ünitelerinden; kapasitesi kişi sayısına
//   yetmezse ya da ünite artık yoksa öneriye dönülür ve nedeni döner (AC2).
// - Aktivite: aktivite tesisinde ilk deneyim varsayılan olarak bütün gelenlerle; organizatörün girdiği katılımcı
//   sayısı (en çok senaryonun kişi sayısı) önce gelir. Konaklama tesisindeki deneyim yalnız sayı girilince.
// - Evcil hayvan ücreti: hayvanı olan gelenlerin hayvan sayısıyla, tesisin ücret kuralıyla (kişiye özel; AC3).
// - Fiyat Radar'daki kuralla: 90 günü geçen gözlem tutar vermez (gizli), 45 günü geçen bayat (Ek A.6).
import { Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { holidayPeriodDays } from '../../platform/holidays.js';
import { CatalogRadarReads, type RadarCategory, type RadarPrice } from '../catalog/index.js';
import { PET_POLICY_STALE_DAYS, PRICE_STALE_DAYS } from './compose.js';
import { allocate, experiencePrice, nightDates, opening, type PriceRange, type UnitOption, type UnitPick, unitStayPrice } from './filters.js';
import type { PetSize } from './query.js';
import { daysBetween } from './time-window.js';

const DAY_MS = 86_400_000;
const PLACE_CATEGORIES: RadarCategory[] = ['accommodation', 'activity', 'poi'];

export type AllocationMode = 'cheapest' | 'fewest_units' | 'manual';

export interface CostScenario {
  /** Kişi sayısı: "Geliyorum" (ya da Belki senaryosunda Geliyorum + Belki). */
  headcount: number;
  pets: { count: number; size: PetSize | null };
}

export interface ManualUnit {
  unitId: string;
  count: number;
  nights: number;
}

export interface CostQuoteInput {
  placeId: string;
  dates: { startDate: string; endDate: string };
  scenarios: CostScenario[];
  mode: AllocationMode;
  /** Elle kombinasyon; yalnız `manual` kipte ve bu tesis için girildiyse. */
  manual: ManualUnit[] | null;
  /** Organizatörün girdiği aktivite katılımcı sayıları (deneyim → kişi). */
  activityCounts: ReadonlyMap<string, number>;
}

/** Elle kombinasyon neden uygulanmadı: kapasite yetmiyor ya da ünite artık yok (AC2). */
export type ManualFallback = 'too_small' | 'unavailable' | null;

export interface ScenarioQuote {
  headcount: number;
  /** İki öneri; konaklama yoksa ya da kapasite yetmiyorsa null. */
  options: { cheapest: Schemas['UnitAllocationItem'][]; fewestUnits: Schemas['UnitAllocationItem'][] } | null;
  allocation: Schemas['UnitAllocationItem'][];
  /** Uygulanan kip: elle kombinasyon yetmezse öneriye (`cheapest`) döner. */
  mode: AllocationMode;
  manualFallback: ManualFallback;
  /** Gecelemeli planda kişilere yeten kombinasyon yok. */
  capacityShort: boolean;
  /** Ortak: konaklama satırları (ünite × gece). */
  shared: Schemas['CostComponent'][];
  /** Kişiye özel: evcil hayvan ücreti ve aktiviteler. */
  personal: Schemas['CostComponent'][];
  activityParticipants: { experienceId: string; count: number }[];
}

export interface CostQuote {
  placeName: string;
  overnight: boolean;
  nights: number;
  /** Seçilen tarihlerde açık üniteler (elle kombinasyon doğrulaması; AZ-04). */
  units: { id: string; name: string; count: number; capacityAdults: number }[];
  experiences: { id: string; name: string }[];
  scenarios: ScenarioQuote[];
  /** Tarihler tatile denk geliyor ve tesisin tatil fiyatı girilmemiş (RAD-13). */
  holidayPriceUnknown: boolean;
}

function money(min: number, max: number): Schemas['MoneyRange'] {
  return { minKurus: min, maxKurus: max, currency: 'TRY' };
}

function oldest(observations: RadarPrice[]): RadarPrice | null {
  return observations.reduce<RadarPrice | null>((o, p) => (o === null || p.observedAt < o.observedAt ? p : o), null);
}

/** Fiyatlı bileşen; fiyat bilinmiyorsa tutar ve kaynak boş, tazelik `hidden`. */
function priced(
  kind: 'accommodation' | 'activity',
  label: string,
  subjectId: string,
  range: PriceRange | null,
  basis: Schemas['CostComponent']['basis'],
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
    freshness: range === null ? 'hidden' : range.observations.some((p) => p.ageDays >= PRICE_STALE_DAYS) ? 'stale' : 'fresh',
  };
}

function scale(range: PriceRange | null, k: number): PriceRange | null {
  return range ? { ...range, min: range.min * k, max: range.max * k } : null;
}

@Injectable()
export class RadarCostQuotes {
  constructor(private readonly catalog: CatalogRadarReads) {}

  /** Yayındaki tesisin dökümü; tesis yayında değilse null. */
  async quote(input: CostQuoteInput, now = Date.now()): Promise<CostQuote | null> {
    const place = await this.catalog.placeById(input.placeId, PLACE_CATEGORIES);
    if (!place) return null;
    const d = (await this.catalog.details([place])).get(place.id);
    if (!d) return null;
    const holidayDays = holidayPeriodDays(await this.catalog.holidays());
    let holidayPriceUnknown = false;
    const { startDate, endDate } = input.dates;
    const nights = Math.max(0, daysBetween(startDate, endDate));
    const overnight = place.category === 'accommodation' && nights >= 1;
    const days = nightDates(startDate, nights);
    const open = overnight ? d.units.filter((u) => opening(d.seasons, days, u.id) !== 'closed') : [];
    const stay = (unitId: string, n: number): PriceRange | null => {
      const p = unitStayPrice(d.prices, unitId, nightDates(startDate, n), holidayDays);
      return p.ok ? p.range : null;
    };
    const options: UnitOption[] = open.map((unit) => ({ unit, price: stay(unit.id, nights) }));
    const line = (p: UnitPick, n: number): { item: Schemas['UnitAllocationItem']; component: Schemas['CostComponent']; guess: boolean } => {
      const price = n === nights && p.price !== null ? p.price : stay(p.unit.id, n);
      const total = scale(price, p.count);
      const item: Schemas['UnitAllocationItem'] = { unitId: p.unit.id, unitName: p.unit.name, count: p.count, nights: n };
      if (total) item.range = money(total.min, total.max);
      return { item, component: priced('accommodation', `${p.count} × ${p.unit.name}, ${n} gece`, p.unit.id, total, 'per_unit_night'), guess: total?.holidayGuess === true };
    };
    const items = (picks: UnitPick[]) => picks.map((p) => line(p, nights).item);

    // Elle kombinasyon: açık ünite, stoktan fazla değil, gece sayısı planı aşmıyor.
    const byId = new Map(open.map((u) => [u.id, u]));
    const manual =
      overnight && input.mode === 'manual' && input.manual !== null
        ? input.manual.every((m) => {
            const u = byId.get(m.unitId);
            return u !== undefined && m.count >= 1 && m.count <= u.count && m.nights >= 1 && m.nights <= nights;
          }) && new Set(input.manual.map((m) => m.unitId)).size === input.manual.length
          ? input.manual
          : null
        : null;

    const scenarios = input.scenarios.map((s): ScenarioQuote => {
      const out: ScenarioQuote = {
        headcount: s.headcount,
        options: null,
        allocation: [],
        mode: input.mode,
        manualFallback: null,
        capacityShort: false,
        shared: [],
        personal: [],
        activityParticipants: [],
      };
      if (s.headcount === 0) return out;
      if (overnight) {
        const found = allocate(options, s.headcount, 0);
        if (found === null) {
          out.capacityShort = true;
        } else {
          out.options = { cheapest: items(found.cheapest), fewestUnits: items(found.fewestUnits) };
          let picks: { pick: UnitPick; nights: number }[];
          if (input.mode === 'manual') {
            const capacity = (manual ?? []).reduce((sum, m) => sum + m.count * (byId.get(m.unitId)?.capacityAdults ?? 0), 0);
            if (manual === null) out.manualFallback = 'unavailable';
            else if (capacity < s.headcount) out.manualFallback = 'too_small';
            picks =
              out.manualFallback === null && manual !== null
                ? manual.map((m) => {
                    const unit = byId.get(m.unitId);
                    if (!unit) throw new Error('elle kombinasyon ünitesi doğrulanmadı');
                    return { pick: { unit, count: m.count, price: null }, nights: m.nights };
                  })
                : found.cheapest.map((pick) => ({ pick, nights }));
            if (out.manualFallback !== null) out.mode = 'cheapest';
          } else {
            picks = (input.mode === 'fewest_units' ? found.fewestUnits : found.cheapest).map((pick) => ({ pick, nights }));
          }
          for (const { pick, nights: n } of picks) {
            const l = line(pick, n);
            out.allocation.push(l.item);
            out.shared.push(l.component);
            holidayPriceUnknown ||= l.guess;
          }
        }
        // Evcil hayvan ücreti: tesisin kuralıyla, hayvanı olan gelenlere (kişiye özel).
        const fee = place.pet.feeKurus;
        const basis = place.pet.feeBasis;
        if (s.pets.count > 0 && fee !== null && basis !== null) {
          const amount = basis === 'per_pet_night' ? fee * s.pets.count * nights : basis === 'per_pet_stay' ? fee * s.pets.count : fee;
          const observed = place.pet.observedAt;
          out.personal.push({
            kind: 'pet_fee',
            label: `Evcil hayvan ücreti (${s.pets.count} hayvan)`,
            subjectId: null,
            range: money(amount, amount),
            basis: basis === 'per_stay' ? 'per_group' : 'total',
            observedAt: observed?.toISOString() ?? null,
            source: null,
            freshness: observed === null || now - observed.getTime() >= PET_POLICY_STALE_DAYS * DAY_MS ? 'stale' : 'fresh',
          });
        }
      }
      // Aktiviteler: varsayılan deneyim ve organizatörün sayı girdiği deneyimler.
      const defaults = place.category === 'activity' && d.experiences[0] ? [d.experiences[0].id] : [];
      const entered = d.experiences.filter((e) => input.activityCounts.has(e.id)).map((e) => e.id);
      for (const id of [...new Set([...defaults, ...entered])]) {
        const experience = d.experiences.find((e) => e.id === id);
        if (!experience) continue;
        const explicit = input.activityCounts.get(id);
        const count = explicit === undefined ? s.headcount : Math.min(explicit, s.headcount);
        out.activityParticipants.push({ experienceId: id, count });
        if (count === 0) continue;
        const price = experiencePrice(d.prices, id, startDate, count, holidayDays);
        const range = price.ok ? price.range : null;
        holidayPriceUnknown ||= range?.holidayGuess === true;
        const basis = range?.observations[0]?.basis === 'per_group' ? 'per_group' : 'per_person';
        out.personal.push(priced('activity', `${experience.name} × ${count} kişi`, id, range, basis));
      }
      return out;
    });

    return {
      placeName: place.name,
      overnight,
      nights,
      units: open.map((u) => ({ id: u.id, name: u.name, count: u.count, capacityAdults: u.capacityAdults })),
      experiences: d.experiences.map((e) => ({ id: e.id, name: e.name })),
      scenarios,
      holidayPriceUnknown,
    };
  }
}
