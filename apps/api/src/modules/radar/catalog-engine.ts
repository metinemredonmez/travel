// Weekend Radar plan üretim hattı (RAD-B; PRD §4.2–4.4; 40 §6.1). Sıra:
// 1. Kaba coğrafi aday (kuş uçuşu ≤ menzil × CROW_KM_PER_DRIVE_MINUTE) ve bölge kısıtı.
// 2. Bellekte sert filtreler: konaklama türü, açıklık, evcil hayvan, "şart" etiketleri, kapasite (ünite kombinasyonu).
// 3. Sürüş süresi (rotalama ya da yaklaşık; yaklaşıkta menzil × 1,2) ve menzil filtresi.
// 4. Hava (hücre başına bir okuma), yakındaki aktivite ve yeme-içme, maliyet; katı bütçede bütçe filtresi.
// 5. Skor, çeşitlilik yeniden sıralaması, plan bileşimi ve yönlendirme bağlantıları.
// Hatada sessiz varsayılan yok: hava okunamazsa "unavailable" (nötr), rotalama yoksa yaklaşık süre (PRD §4.7).
// Kişisel veri girmez: girdi normalize sorgu ve yuvarlanmış çıkış hücresidir (İL-10).
import { Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { uuidv7 } from '../../platform/uuidv7.js';
import { CatalogRadarReads, DISCLAIMER, type RadarCategory, type RadarPlace, type RadarPlaceDetails } from '../catalog/index.js';
import { APPROX_FILTER_SLACK, TravelTimes } from '../geo/index.js';
import { OutboundLinks, type Prefill } from '../outbound/index.js';
import {
  type ActivityProfile,
  assessWindow,
  type CellForecast,
  HORIZON_LAST_LEAD,
  localDate,
  scoreWindow,
  type WeatherScore,
  WeatherForecasts,
  type WeatherWindow,
} from '../weather/index.js';
import {
  allocationItems,
  BAD_WEATHER_BELOW,
  buildCost,
  buildReasons,
  buildTimeline,
  buildWarnings,
  type CostResult,
  INDOOR_SUBTYPES,
  MAX_ACTIVITIES,
  MAX_FOOD,
  NEARBY_ACTIVITY_MAX_MIN,
  NEARBY_FOOD_MAX_MIN,
  type NearbyPick,
  type NearbyPlace,
  pickNearby,
  reasonText,
  staleFields,
  TRAVEL_NOTE,
  weatherSummary,
} from './compose.js';
import type { EngineInput, EngineOutput, EnginePlan, RadarEngine } from './engine.js';
import {
  type Allocations,
  allocate,
  experiencePrice,
  nightDates,
  opening,
  openingObservedAt,
  petFit,
  tagState,
  type UnitOption,
  unitStayPrice,
  withinDrive,
} from './filters.js';
import type { NormalizedQuery } from './query.js';
import type { Ranking } from './ranking.js';
import { type BaseScore, baseScore, breakdown, type Rankable, rerank } from './scoring.js';
import { MAX_NIGHTS, PRESET_END_HOUR, zonedToUtc } from './time-window.js';

/**
 * Kaba coğrafi filtre: bir dakikalık sürüşe düşen en uzun kuş uçuşu (km). Rotalamada otoyol hızı ve düşük dolambaç
 * oranıyla ulaşılabilecek mesafeyi kapsar (Varsayım: 120 km/sa ÷ 1,25). Asıl filtre sürüş süresidir.
 */
export const CROW_KM_PER_DRIVE_MINUTE = 1.6;
/** Bir aramada değerlendirilen en çok ana yer (RES-01: rotalama hedef sınırı 1000'in altında). */
export const MAX_ANCHORS = 300;

const DAY_MS = 86_400_000;

interface Mode {
  overnight: boolean;
  nights: number;
}

/** Konaklamalı mı? "Fark etmez" (stay yok) ve pencere en az bir gece kapsıyorsa konaklamalı (Varsayım). */
export function planMode(q: NormalizedQuery): Mode {
  if (q.stay?.type === 'overnight') return { overnight: true, nights: q.stay.nights };
  if (q.stay?.type === 'day_trip') return { overnight: false, nights: 0 };
  return q.window.nights >= 1 ? { overnight: true, nights: Math.min(q.window.nights, MAX_NIGHTS) } : { overnight: false, nights: 0 };
}

/**
 * Planın bittiği an. Günübirlik plan pencerenin ilk gününde biter: dönüş en geç 19:00 (hazır hafta sonu seçimiyle
 * aynı saat; Varsayım). Pencere o saatten önce bitiyorsa ya da o saatten sonra başlıyorsa pencere sonu.
 */
export function tripEnd(q: NormalizedQuery, mode: Mode): number {
  if (mode.overnight) return q.window.end;
  const evening = zonedToUtc(localDate(q.window.start), PRESET_END_HOUR);
  return evening > q.window.start ? Math.min(q.window.end, evening) : q.window.end;
}

export function profileFor(p: RadarPlace): ActivityProfile {
  if (p.category === 'accommodation') return p.subtype === 'campsite' || p.subtype === 'glamping' ? 'camping' : 'hiking';
  if (p.subtype === 'watersports' || p.subtype === 'boat_tour') return 'water_sports';
  return INDOOR_SUBTYPES.has(p.subtype) ? 'indoor' : 'hiking';
}

/** Arama boyunca sabit bağlam. */
interface Context {
  q: NormalizedQuery;
  ranking: Ranking;
  mode: Mode;
  now: number;
  /** Planın bitişi (günübirlikte ilk günün akşamı). */
  end: number;
  startDay: string;
  endDay: string;
  today: string;
  headcount: number;
  required: string[];
  preferred: string[];
}

/** Bellek filtrelerinden geçen aday. */
interface Survivor {
  place: RadarPlace;
  details: RadarPlaceDetails;
  stay: { allocation: Allocations; hidden: boolean; nights: number } | null;
  unknownRequired: number;
  petUnverified: boolean;
  openingUnverified: boolean;
  openingObservedAt: Date | null;
}

interface Evaluated extends Rankable {
  s: Survivor;
  drive: { minutes: number; approximate: boolean };
  weather: WeatherWindow;
  activities: NearbyPick[];
  food: NearbyPick[];
  cost: CostResult;
  planTags: Set<string>;
  base: BaseScore;
}

@Injectable()
export class CatalogRadarEngine implements RadarEngine {
  private readonly logger = new Logger('RadarEngine');

  constructor(
    private readonly catalog: CatalogRadarReads,
    private readonly travel: TravelTimes,
    private readonly forecasts: WeatherForecasts,
    private readonly links: OutboundLinks,
  ) {}

  async run(input: EngineInput): Promise<EngineOutput> {
    const ctx = context(input);
    const [stage, regions, labels] = await Promise.all([
      this.evaluateAll(input, ctx),
      this.catalog.allRegions(),
      this.catalog.tagLabels(),
    ]);
    const dataAsOf = new Date();
    const regionName = new Map(regions.map((r) => [r.id, r.name]));
    if (stage === null) {
      // PRD §4.7: kapsam dışında hangi bölgelerde doğrulanmış veri olduğu söylenir.
      return {
        dataAsOf,
        plans: [],
        candidateCount: 0,
        weatherStatus: 'unavailable',
        forecastIssuedAt: null,
        routingStatus: 'available',
        coverage: { inCoverage: false, regions: regions.map((r) => ({ id: r.id, name: r.name })) },
      };
    }
    const { evaluated, anchorRegions, timesStatus } = stage;
    const coverage = {
      inCoverage: true,
      regions: regions.filter((r) => anchorRegions.includes(r.id)).map((r) => ({ id: r.id, name: r.name })),
    };

    // 5. Sıralama ve bileşim.
    const ranked = rerank(ctx.ranking, evaluated, input.resultLimit);
    const linkEntries = ranked.flatMap((r, i) => this.linkEntries(ctx, i, r.item));
    const links = await this.links.forPlans(linkEntries);
    const plans: EnginePlan[] = ranked.map((r, i) => {
      const e = r.item;
      const reasons = buildReasons({
        points: {
          vibe: e.base.pointsH.vibe,
          weather: e.base.pointsH.weather,
          budget: e.base.pointsH.budget,
          drive: e.base.pointsH.drive,
          freshness: e.base.pointsH.freshness,
        },
        values: e.base.values,
        matchedLabels: ctx.preferred.filter((t) => e.planTags.has(t)).map((t) => labels.get(t) ?? t),
        weather: weatherSummary(e.weather),
        driveMinutes: e.drive.minutes,
        driveApproximate: e.drive.approximate,
        withinBudget: withinBudget(ctx, e.cost),
      });
      const suggestion = this.compose(ctx, e, {
        id: uuidv7(ctx.now),
        rank: i + 1,
        score: r.totalH / 100,
        scoreBreakdown: breakdown(ctx.ranking, r),
        reasons: reasons.map((x) => ({ component: x.component, text: reasonText(x) })),
        region: { id: e.s.place.regionId, name: regionName.get(e.s.place.regionId) ?? '' },
        outboundLinks: mergeLinks(i, e, links),
      });
      return { suggestion, placeId: e.s.place.id, districtId: e.s.place.districtId, reasons };
    });

    const used = ranked.map((r) => r.item.weather);
    const issued = used.map((w) => w.issuedAt).filter((d): d is Date => d !== null);
    return {
      dataAsOf,
      plans,
      candidateCount: evaluated.length,
      weatherStatus: aggregateWeather(used.map((w) => w.status)),
      forecastIssuedAt: issued.length > 0 ? new Date(Math.min(...issued.map((d) => d.getTime()))) : null,
      routingStatus: plans.some((p) => p.suggestion.travel.approximate) ? 'approximate' : timesStatus,
      coverage,
    };
  }

  async count(input: EngineInput): Promise<number> {
    const stage = await this.evaluateAll(input, context(input));
    // Yeniden sıralama aday düşürmez: dönen plan sayısı min(aday, sınır).
    return stage === null ? 0 : Math.min(stage.evaluated.length, input.resultLimit);
  }

  /** Adım 1–4. Menzilde hiç ana yer yoksa null (kapsam dışı). */
  private async evaluateAll(
    input: EngineInput,
    ctx: Context,
  ): Promise<{ evaluated: Evaluated[]; anchorRegions: string[]; timesStatus: 'available' | 'approximate' } | null> {
    const q = ctx.q;
    const categories: RadarCategory[] = ctx.mode.overnight ? ['accommodation'] : ['activity', 'poi'];
    const anchors = await this.catalog.placesWithin({
      lat: input.origin.lat,
      lon: input.origin.lon,
      radiusM: q.maxDriveMinutes * CROW_KM_PER_DRIVE_MINUTE * 1000,
      categories,
      regionIds: q.regionIds,
      limit: MAX_ANCHORS,
    });
    if (anchors.length === 0) return null;
    const anchorRegions = [...new Set(anchors.map((a) => a.regionId))];

    const anchorIds = new Set(anchors.map((a) => a.id));
    const nearbyRaw = await this.catalog.placesInRegions(anchorRegions, ['activity', 'poi', 'food']);
    const details = await this.catalog.details([...anchors, ...nearbyRaw.filter((p) => !anchorIds.has(p.id))]);
    const pool: NearbyPlace[] = nearbyRaw.flatMap((place) => {
      const d = details.get(place.id);
      return d ? [{ place, details: d }] : [];
    });

    // 2. Bellek filtreleri.
    const survivors = anchors.flatMap((place) => {
      const d = details.get(place.id);
      const s = d ? this.hardFilter(ctx, place, d) : null;
      return s ? [s] : [];
    });

    // 3. Sürüş süresi.
    const times = await this.travel.fromOrigin(
      { cellStored: input.origin.cellStored, districtId: input.origin.districtId },
      survivors.map((s) => ({ placeId: s.place.id, lat: s.place.lat, lon: s.place.lon })),
    );
    const reachable = survivors.flatMap((s) => {
      const t = times.times.get(s.place.id);
      if (!t || t.durationS === null || !withinDrive(t, q.maxDriveMinutes, APPROX_FILTER_SLACK)) return [];
      return [{ s, drive: { minutes: Math.ceil(t.durationS / 60), approximate: t.approximate } }];
    });

    // 4. Hava (hücre başına tek okuma), yakındakiler, maliyet ve bütçe.
    const cells = new Map<string, Promise<CellForecast | null>>();
    const forecastFor = (p: RadarPlace): Promise<CellForecast | null> => {
      const key = `${p.weatherCell.latE1}:${p.weatherCell.lonE1}`;
      let f = cells.get(key);
      if (!f) {
        f = this.forecasts.forCell(p.weatherCell).catch((err: unknown) => {
          this.logger.error({ event: 'radar.weather_failed', code: (err as { code?: string }).code ?? (err as Error).name });
          return null;
        });
        cells.set(key, f);
      }
      return f;
    };
    const evaluated = (
      await Promise.all(
        reachable.map(async ({ s, drive }) => {
          const weather = assessWindow(await forecastFor(s.place), ctx.startDay, ctx.endDay, ctx.today);
          return this.evaluate(ctx, s, drive, weather, scoreWindow(weather, profileFor(s.place)), pool);
        }),
      )
    ).filter((e): e is Evaluated => e !== null);
    return { evaluated, anchorRegions, timesStatus: times.status };
  }

  /** PRD §4.2 madde 3–5: geçmeyen aday null. */
  private hardFilter(ctx: Context, place: RadarPlace, d: RadarPlaceDetails): Survivor | null {
    const { q, mode } = ctx;
    if (mode.overnight && q.stay?.accommodationTypes.length && !(q.stay.accommodationTypes as string[]).includes(place.subtype)) {
      return null;
    }
    const dates = mode.overnight ? nightDates(ctx.startDay, mode.nights) : dateList(ctx.startDay, ctx.endDay);
    const open = opening(d.seasons, dates);
    if (open === 'closed') return null;
    const observedAt = openingObservedAt(d.seasons);
    // Ek A.6: 90 günü geçen açıklık gözlemi de doğrulanmamış sayılır. Doğal noktada (poi) açıklık beklenmez.
    const openingUnverified =
      place.category !== 'poi' && (open === 'unknown' || observedAt === null || ctx.now - observedAt.getTime() >= 90 * DAY_MS);

    let unknownRequired = 0;
    const pets = petFit(place, q.party.pets);
    if (pets === 'rejected') return null;
    if (pets === 'unknown') unknownRequired += 1;

    let units = d.units;
    for (const tag of ctx.required) {
      // Evcil hayvanla aramada politika alanı karar verir; etiket ikinci kez sayılmaz.
      if (tag === 'pet_friendly' && q.party.pets.count > 0) continue;
      const state = tagState(place, d, tag);
      if (state === 'false') return null;
      if (state === 'unknown') unknownRequired += 1;
      if (state === 'unit') units = units.filter((u) => u.tags.includes(tag));
    }

    let stay: Survivor['stay'] = null;
    if (mode.overnight) {
      const nights = nightDates(ctx.startDay, mode.nights);
      const hidden = new Set<string>();
      const options: UnitOption[] = units
        .filter((u) => opening(d.seasons, nights, u.id) !== 'closed')
        .map((unit) => {
          const price = unitStayPrice(d.prices, unit.id, nights);
          if (!price.ok && price.hidden) hidden.add(unit.id);
          return { unit, price: price.ok ? price.range : null };
        });
      const allocation = allocate(options, q.party.adults, q.party.children);
      if (allocation === null) return null;
      stay = { allocation, hidden: allocation.cheapest.some((p) => hidden.has(p.unit.id)), nights: mode.nights };
    }
    return {
      place,
      details: d,
      stay,
      unknownRequired,
      petUnverified: pets === 'unknown' || (pets === 'ok' && stalePet(ctx, place)),
      openingUnverified,
      openingObservedAt: observedAt,
    };
  }

  private evaluate(
    ctx: Context,
    s: Survivor,
    drive: Evaluated['drive'],
    weather: WeatherWindow,
    wx: WeatherScore,
    pool: NearbyPlace[],
  ): Evaluated | null {
    const { q, ranking } = ctx;
    const covered = weather.days.some((d) => d.hours !== null);
    const component = covered ? wx.component : ranking.params.weatherNeutral;
    const badWeather = covered && component < BAD_WEATHER_BELOW;
    const pets = q.party.pets.count;
    const exclude = new Set<string>([s.place.id]);
    const self: NearbyPick[] = ctx.mode.overnight
      ? []
      : [{ place: s.place, details: s.details, minutes: 0, experience: s.details.experiences[0] ?? null, indoor: INDOOR_SUBTYPES.has(s.place.subtype) }];
    let activities = [
      ...self,
      ...pickNearby({
        anchor: s.place,
        pool,
        categories: new Set(['activity', 'poi']),
        maxMinutes: NEARBY_ACTIVITY_MAX_MIN,
        limit: MAX_ACTIVITIES - self.length,
        preferred: ctx.preferred,
        required: [],
        pets,
        badWeather,
        exclude,
      }),
    ];
    const food = pickNearby({
      anchor: s.place,
      pool,
      categories: new Set(['food']),
      maxMinutes: NEARBY_FOOD_MAX_MIN,
      limit: MAX_FOOD,
      preferred: ctx.preferred,
      // Yeme-içmede yalnız vejetaryen seçenek "şart" ise eler (PRD Ek A.5 erişim etiketi).
      required: ctx.required.filter((t) => t === 'vegetarian'),
      pets,
      badWeather,
      exclude,
    });

    const costOf = (acts: NearbyPick[]) =>
      buildCost({
        anchor: s.place,
        overnight: s.stay,
        activities: acts,
        activityDate: ctx.startDay,
        headcount: ctx.headcount,
        pets: q.party.pets,
        now: ctx.now,
      });
    let cost = costOf(activities);
    if (q.budget?.mode === 'strict') {
      // PRD §4.2 madde 7: katı bütçede önce isteğe bağlı ücretli aktiviteler (pahalıdan ucuza) çıkarılır; ana bileşen
      // bütçeyi yine aşıyorsa aday elenir. Tutarı bilinmeyen plan elenmez (bütçe aşımı kanıtlanamaz).
      const limit = q.budget.perPersonMaxKurus;
      while (cost.cost.perPerson !== null && cost.cost.perPerson.minKurus > limit) {
        const optional = activities
          .filter((a) => !(self.length > 0 && a.place.id === s.place.id) && a.experience !== null)
          .map((a) => ({ a, min: activityMin(ctx, a) }))
          .filter((x) => x.min > 0)
          .sort((x, y) => y.min - x.min || x.a.place.id.localeCompare(y.a.place.id));
        const drop = optional[0];
        if (!drop) return null;
        activities = activities.filter((a) => a !== drop.a);
        cost = costOf(activities);
      }
    }

    const planTags = new Set<string>(s.details.tags);
    if (s.place.pet.allowed === true) planTags.add('pet_friendly');
    for (const p of s.stay?.allocation.cheapest ?? []) for (const t of p.unit.tags) planTags.add(t);
    for (const a of activities) for (const t of a.details.tags) planTags.add(t);

    const perPerson = cost.cost.perPerson;
    const score = baseScore(ranking, {
      vibe: { preferred: ctx.preferred, planTags, unknownRequired: s.unknownRequired },
      weather: {
        component,
        weightFactor: weather.lowConfidence ? ranking.params.weatherLowConfidenceFactor : 1,
        storm: wx.penaltyPoints > 0,
      },
      budget: {
        perPersonMaxKurus: q.budget?.perPersonMaxKurus ?? null,
        estimatePerPersonKurus: perPerson ? Math.round((perPerson.minKurus + perPerson.maxKurus) / 2) : null,
      },
      drive: { minutes: drive.minutes, maxMinutes: q.maxDriveMinutes },
      freshness: {
        staleFields: staleFields({
          place: s.place,
          details: s.details,
          anchorPrice: cost.anchorPrice,
          openingObservedAt: s.openingObservedAt,
          pets,
          now: ctx.now,
        }),
      },
    });
    return {
      placeId: s.place.id,
      regionId: s.place.regionId,
      districtId: s.place.districtId,
      subtype: s.place.subtype,
      base: score,
      s,
      drive,
      weather,
      activities,
      food,
      cost,
      planTags,
    };
  }

  private linkEntries(ctx: Context, index: number, e: Evaluated): { key: string; placeId: string; prefill: Prefill }[] {
    const party: Prefill = { guests: ctx.headcount };
    if (ctx.q.party.pets.count > 0) party.pets = true;
    const out: { key: string; placeId: string; prefill: Prefill }[] = [];
    if (e.s.stay) {
      out.push({ key: `${index}:stay`, placeId: e.s.place.id, prefill: { ...party, stay: { checkIn: ctx.startDay, nights: e.s.stay.nights } } });
    }
    for (const a of e.activities) out.push({ key: `${index}:${a.place.id}`, placeId: a.place.id, prefill: party });
    return out;
  }

  private compose(
    ctx: Context,
    e: Evaluated,
    head: Pick<Schemas['PlanSuggestion'], 'id' | 'rank' | 'score' | 'scoreBreakdown' | 'reasons' | 'region' | 'outboundLinks'>,
  ): Schemas['PlanSuggestion'] {
    const { q } = ctx;
    const stay = e.s.stay;
    const nearby = (n: NearbyPick): Schemas['NearbyComponent'] => ({
      place: n.details.card,
      experienceId: n.experience?.id ?? null,
      driveMinutesFromStay: n.minutes,
      indoor: n.indoor,
    });
    const perPerson = e.cost.cost.perPerson;
    const overBudgetPct =
      q.budget && perPerson && perPerson.minKurus > q.budget.perPersonMaxKurus && q.budget.perPersonMaxKurus > 0
        ? Math.ceil((perPerson.minKurus / q.budget.perPersonMaxKurus - 1) * 100)
        : null;
    const firstLead = e.weather.days[0]?.lead ?? 0;
    return {
      ...head,
      accommodation: stay
        ? {
            place: e.s.details.card,
            nights: stay.nights,
            unitOptions: {
              cheapest: allocationItems(stay.allocation.cheapest, stay.nights),
              fewestUnits: allocationItems(stay.allocation.fewestUnits, stay.nights),
            },
          }
        : null,
      activities: e.activities.map(nearby),
      food: e.food.map(nearby),
      travel: { driveMinutes: e.drive.minutes, approximate: e.drive.approximate, note: TRAVEL_NOTE },
      timeline: buildTimeline({
        windowStart: q.window.start,
        windowEnd: ctx.end,
        driveMinutes: e.drive.minutes,
        anchor: e.s.place,
        overnight: stay !== null,
        activities: e.activities,
        food: e.food,
        hours: e.weather.days.flatMap((d) => d.hours ?? []),
      }),
      weather: weatherSummary(e.weather),
      cost: e.cost.cost,
      warnings: buildWarnings({
        petUnverified: e.s.petUnverified,
        openingUnverified: e.s.openingUnverified,
        cost: e.cost,
        weather: e.weather,
        driveApproximate: e.drive.approximate,
        overBudgetPct,
        firstLead,
        horizonLastLead: HORIZON_LAST_LEAD,
      }),
      memberFit: null,
      disclaimer: DISCLAIMER,
    };
  }
}

function context(input: EngineInput): Context {
  const now = Date.now();
  const q = input.query;
  const mode = planMode(q);
  const end = tripEnd(q, mode);
  return {
    q,
    ranking: input.ranking,
    mode,
    now,
    end,
    startDay: localDate(q.window.start),
    endDay: localDate(end - 1),
    today: localDate(now),
    headcount: q.party.adults + q.party.children,
    required: q.vibe.filter((v) => v.required).map((v) => v.tag),
    preferred: q.vibe.filter((v) => !v.required).map((v) => v.tag),
  };
}

function dateList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = new Date(Date.parse(`${d}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)) out.push(d);
  return out;
}

function stalePet(ctx: Context, place: RadarPlace): boolean {
  const at = place.pet.observedAt;
  return at === null || ctx.now - at.getTime() >= 180 * DAY_MS;
}

function activityMin(ctx: Context, a: NearbyPick): number {
  if (!a.experience) return 0;
  const p = experiencePrice(a.details.prices, a.experience.id, ctx.startDay, ctx.headcount);
  return p.ok ? p.range.min : 0;
}

function withinBudget(ctx: Context, cost: CostResult): boolean {
  const b = ctx.q.budget;
  const pp = cost.cost.perPerson;
  return b !== null && pp !== null && pp.maxKurus <= b.perPersonMaxKurus;
}

/** Konaklama bağlantıları, aktivite bağlantıları, en sonda affiliate (İL-11); aynı bağlantı bir kez. */
function mergeLinks(index: number, e: Evaluated, links: Map<string, Schemas['OutboundLinkPublic'][]>): Schemas['OutboundLinkPublic'][] {
  const keys = [...(e.s.stay ? [`${index}:stay`] : []), ...e.activities.map((a) => `${index}:${a.place.id}`)];
  const all = keys.flatMap((k) => links.get(k) ?? []);
  const seen = new Set<string>();
  const unique = all.filter((l) => !seen.has(l.id) && seen.add(l.id));
  return [...unique.filter((l) => l.kind !== 'affiliate'), ...unique.filter((l) => l.kind === 'affiliate')];
}

/** Planlardaki hava durumlarının özeti (43-openapi WeatherStatus). */
export function aggregateWeather(statuses: Schemas['WeatherStatus'][]): Schemas['WeatherStatus'] {
  const s = new Set(statuses);
  if (s.size === 0) return 'unavailable';
  if (s.size === 1) return statuses[0] as Schemas['WeatherStatus'];
  if ([...s].every((x) => x === 'available' || x === 'stale')) return 'stale';
  if ([...s].every((x) => x === 'out_of_range' || x === 'unavailable')) return 'unavailable';
  return 'partial';
}
