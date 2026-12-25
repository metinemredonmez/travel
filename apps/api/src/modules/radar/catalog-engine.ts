// Weekend Radar plan üretim hattı (RAD-B; PRD §4.2–4.4; 40 §6.1). Sıra:
// 1. Kaba coğrafi aday (kuş uçuşu ≤ menzil × CROW_KM_PER_DRIVE_MINUTE) ve bölge kısıtı.
// 2. Bellekte sert filtreler: konaklama türü, açıklık, evcil hayvan, "şart" etiketleri, kapasite (ünite kombinasyonu).
// 3. Sürüş süresi (rotalama ya da yaklaşık; yaklaşıkta menzil × 1,2) ve menzil filtresi.
// 4. Hava (hücre başına bir okuma), yakındaki aktivite ve yeme-içme, maliyet; katı bütçede bütçe filtresi.
// 5. Skor, çeşitlilik yeniden sıralaması, plan bileşimi ve yönlendirme bağlantıları.
// Hatada sessiz varsayılan yok: hava okunamazsa "unavailable" (nötr), rotalama yoksa yaklaşık süre (PRD §4.7).
// Kişisel veri girmez: girdi normalize sorgu ve yuvarlanmış çıkış hücresidir (İL-10).
// Grup radarı (GRP-05 AC3–AC4; PRD §4.3): adaylar katılımcı hücrelerinin kaba çemberlerinden (çoğunluğa yetişen),
// süreler M×N matristen; her katılımcının menzili sert filtre. Herkese uyan varsa yalnız onlar; yoksa çoğunluğa
// (yarıdan fazlasına) uyan en iyi 3 aday "X kişi için menzil dışında" uyarısıyla. Yol değeri katılımcı bazında
// hesaplanıp `groupDriveValue` ile birleşir; plan kartındaki süre en uzun (menzil içindeki) yoldur.
import { Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { holidayPeriodDays } from '../../platform/holidays.js';
import { weatherBreach } from '../../platform/trip-weather.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { CatalogRadarReads, DISCLAIMER, type NatureAlert, type RadarCategory, type RadarPlace, type RadarPlaceDetails } from '../catalog/index.js';
import { APPROX_FILTER_SLACK, cellFromStored, haversineM, TravelTimes, type TravelTimesResult } from '../geo/index.js';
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
  mergePlanLinks,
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
import type {
  Alternative,
  AlternativesInput,
  EngineInput,
  EngineOutput,
  EnginePlan,
  GroupEngineInput,
  PlaceConflict,
  PlaceEvaluation,
  PlaceEvaluationInput,
  PlaceMember,
  RadarEngine,
} from './engine.js';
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
import type { NormalizedQuery, PetSize } from './query.js';
import type { Ranking } from '../../platform/ranking.js';
import { type BaseScore, baseScore, breakdown, driveValue, groupDriveValue, type Rankable, rerank } from './scoring.js';
import { MAX_NIGHTS, PRESET_END_HOUR, zonedToUtc } from './time-window.js';

/**
 * Kaba coğrafi filtre: bir dakikalık sürüşe düşen en uzun kuş uçuşu (km). Rotalamada otoyol hızı ve düşük dolambaç
 * oranıyla ulaşılabilecek mesafeyi kapsar (Varsayım: 120 km/sa ÷ 1,25). Asıl filtre sürüş süresidir.
 */
export const CROW_KM_PER_DRIVE_MINUTE = 1.6;
/** Bir aramada değerlendirilen en çok ana yer (RES-01: rotalama hedef sınırı 1000'in altında). */
export const MAX_ANCHORS = 300;
/** B planı araması (GRP-15; Varsayım): karardaki tesisten kuş uçuşu uzaklık, okunan ve kartı hesaplanan en çok tesis (RES-01). */
export const BACKUP_RADIUS_KM = 200;
const BACKUP_POOL = 100;
const BACKUP_EVALUATIONS = 8;
/** Kimseye tam uymayan grup aramasında dönen en çok aday (GRP-05 AC4). */
export const MAJORITY_RESULT_LIMIT = 3;
/** `memberFit` süre alanlarının üst sınırı (43-openapi MemberFit). */
const MEMBER_FIT_MAX_MINUTES = 600;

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
  /** Grup radarı: etiket oyları; yoksa tercihler eşit ağırlıkta. */
  votes: ReadonlyMap<string, number> | undefined;
  group: GroupEngineInput | null;
  /** Tatil fiyatının sayıldığı günler (RAD-13). */
  holidayDays: ReadonlySet<string>;
}

type MemberFit = Schemas['MemberFit'];

/** B planında elenen gün: plan uyarı eşiğini aşan ya da kartta uyarı veren hava. */
const isBadWeather = (d: Schemas['WeatherDay']): boolean => d.alerts.length > 0 || weatherBreach(d.windKph, d.precipProbabilityPct) !== null;

/** Yarıdan fazlası ya da herkes (tek katılımcıda ikisi aynı). */
const majority = (fit: number, total: number): boolean => fit === total || fit * 2 > total;

interface Reachable {
  s: Survivor;
  drive: { minutes: number; approximate: boolean };
  /** Grup radarı: birleşik yol değeri ve katılımcı uyumu. */
  group: { value: number; fit: MemberFit } | null;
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
  fit: MemberFit | null;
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
    const ctx = context(input, await this.holidayDays());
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
    const { evaluated, anchorRegions, timesStatus, majorityOnly } = stage;
    const coverage = {
      inCoverage: true,
      regions: regions.filter((r) => anchorRegions.includes(r.id)).map((r) => ({ id: r.id, name: r.name })),
    };

    // 5. Sıralama ve bileşim.
    const ranked = rerank(ctx.ranking, evaluated, majorityOnly ? Math.min(MAJORITY_RESULT_LIMIT, input.resultLimit) : input.resultLimit);
    const linkEntries = ranked.flatMap((r, i) => this.linkEntries(ctx, i, r.item));
    const [links, alerts] = await Promise.all([
      this.links.forPlans(linkEntries),
      this.catalog.natureAlerts(ranked.map((r) => r.item.s.place.id), { from: ctx.startDay, to: ctx.endDay }),
    ]);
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
        natureAlerts: alerts.get(e.s.place.id) ?? [],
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
    const stage = await this.evaluateAll(input, context(input, await this.holidayDays()));
    // Yeniden sıralama aday düşürmez: dönen plan sayısı min(aday, sınır).
    if (stage === null) return 0;
    return Math.min(stage.evaluated.length, stage.majorityOnly ? Math.min(MAJORITY_RESULT_LIMIT, input.resultLimit) : input.resultLimit);
  }

  /**
   * Oylama seçeneği kartı (GRP-07 AC2, AC5): tek tesis, grubun katılımcılarıyla. Radar'ın sert filtreleri burada
   * elemez; çelişen katılımcılar sayılır ve seçenek yine eklenir. Kişi başı tahmin yalnız ana tesisindir (konaklama
   * ve evcil hayvan ücreti ya da aktivitenin kendi deneyimi); yakındaki isteğe bağlı aktiviteler girmez (Varsayım).
   */
  async evaluatePlace(input: PlaceEvaluationInput): Promise<PlaceEvaluation | null> {
    const place = await this.catalog.placeById(input.placeId, POLL_PLACE_CATEGORIES);
    if (!place) return null;
    const d = (await this.catalog.details([place])).get(place.id);
    if (!d) return null;
    const now = Date.now();
    const members = input.members;
    const conflicts: PlaceConflict[] = [];
    const add = (code: PlaceConflict['code'], memberCount: number, tag: string | null = null) => {
      if (memberCount > 0) conflicts.push({ code, tag, memberCount });
    };

    // Evcil hayvan: her sahibin kendi hayvanları (sayı ve boyut) tesisin politikasıyla.
    add('pets', members.filter((m) => petFit(place, m.pets) === 'rejected').length);
    // "Şart" etiketleri: yalnız doğrulanmış "yok" çelişkidir. Hayvanlı üyede evcil hayvan etiketini politika belirler.
    for (const tag of [...new Set(members.flatMap((m) => m.requiredTags))].sort()) {
      if (tagState(place, d, tag) !== 'false') continue;
      add('tag', members.filter((m) => m.requiredTags.includes(tag) && !(tag === 'pet_friendly' && m.pets.count > 0)).length, tag);
    }

    // Yol: çıkış noktası olan herkesin süresi; menzili olanlarda menzil (yaklaşık sürede Radar'la aynı pay).
    let longestDriveMinutes: number | null = null;
    const located = members.flatMap((m) => (m.origin === null ? [] : [{ m, origin: m.origin }]));
    if (located.length > 0) {
      const times = await this.travel.fromOrigins(
        located.map((x) => x.origin),
        [{ placeId: place.id, lat: place.lat, lon: place.lon }],
      );
      const per = located.map((x) => ({ m: x.m, t: times.byOrigin.get(cellFromStored(x.origin.cellStored).stored)?.times.get(place.id) }));
      const known = per.flatMap((x) => (x.t && x.t.durationS !== null ? [Math.ceil(x.t.durationS / 60)] : []));
      if (known.length > 0) longestDriveMinutes = Math.min(MEMBER_FIT_MAX_MINUTES, Math.max(...known));
      add('range', per.filter((x) => x.m.maxDriveMinutes !== null && !withinDrive(x.t, x.m.maxDriveMinutes, APPROX_FILTER_SLACK)).length);
    }

    let perPerson: PlaceEvaluation['perPerson'] = null;
    let weather: PlaceEvaluation['weather'] = null;
    if (input.dates) {
      const { startDate, endDate } = input.dates;
      const nights = Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / DAY_MS);
      const overnight = place.category === 'accommodation' && nights >= 1;
      // Aktivite ilk gün yapılır (maliyetteki deneyim tarihiyle aynı); konaklamada geceler.
      const days = overnight ? nightDates(startDate, nights) : [startDate];
      if (place.category !== 'poi' && opening(d.seasons, days) === 'closed') conflicts.push({ code: 'closed', tag: null, memberCount: null });
      const pets = petTotal(members);
      const holidayDays = await this.holidayDays();
      const headcount = Math.max(1, input.headcount);
      if (overnight) {
        const hidden = new Set<string>();
        const options: UnitOption[] = d.units
          .filter((u) => opening(d.seasons, days, u.id) !== 'closed')
          .map((unit) => {
            const price = unitStayPrice(d.prices, unit.id, days, holidayDays);
            if (!price.ok && price.hidden) hidden.add(unit.id);
            return { unit, price: price.ok ? price.range : null };
          });
        const allocation = allocate(options, headcount, 0);
        if (allocation === null) {
          conflicts.push({ code: 'capacity', tag: null, memberCount: null });
        } else {
          const stay = { allocation, hidden: allocation.cheapest.some((p) => hidden.has(p.unit.id)), nights };
          perPerson = buildCost({ anchor: place, overnight: stay, activities: [], activityDate: startDate, holidayDays, headcount, pets, now }).cost.perPerson;
        }
      } else if (place.category !== 'accommodation') {
        const self: NearbyPick[] = [
          { place, details: d, minutes: 0, experience: d.experiences[0] ?? null, indoor: INDOOR_SUBTYPES.has(place.subtype) },
        ];
        perPerson = buildCost({ anchor: place, overnight: null, activities: self, activityDate: startDate, holidayDays, headcount, pets, now }).cost.perPerson;
      }
      const forecast = await this.forecasts.forCell(place.weatherCell).catch((err: unknown) => {
        this.logger.error({ event: 'radar.weather_failed', code: (err as { code?: string }).code ?? (err as Error).name });
        return null;
      });
      weather = weatherSummary(assessWindow(forecast, startDate, endDate, localDate(now)));
    }
    // Sıkı bütçe: tahminin alt sınırı bile aşıyorsa (Radar'ın katı bütçe kuralı). Tutarı bilinmeyen tesis çelişmez.
    const floor = perPerson?.minKurus ?? null;
    if (floor !== null) add('budget', members.filter((m) => m.strictBudgetKurus !== null && floor > m.strictBudgetKurus).length);

    return {
      placeId: place.id,
      regionId: place.regionId,
      placeName: place.name,
      districtName: d.card.district,
      licenseNumber: d.card.license?.licenseNumber ?? null,
      perPerson,
      longestDriveMinutes,
      weather,
      conflicts,
    };
  }

  async alternatives(input: AlternativesInput): Promise<Alternative[]> {
    const { startDate, endDate } = input.dates;
    const current = await this.catalog.placeById(input.placeId, POLL_PLACE_CATEGORIES);
    const origin = input.members.find((m) => m.origin !== null)?.origin ?? null;
    const center = current ? { lat: current.lat, lon: current.lon } : origin ? cellFromStored(origin.cellStored) : null;
    if (center === null) return [];
    const overnight = startDate !== endDate;
    const category: RadarCategory = current?.category ?? (overnight ? 'accommodation' : 'activity');
    const near = (
      await this.catalog.placesWithin({ ...center, radiusM: BACKUP_RADIUS_KM * 1000, categories: [category], regionIds: [], limit: BACKUP_POOL })
    ).filter((p) => p.id !== input.placeId);
    if (near.length === 0) return [];
    const alerts = await this.catalog.natureAlerts(near.map((p) => p.id), { from: startDate, to: endDate });
    const calm = near.filter((p) => !(alerts.get(p.id) ?? []).some((a) => a.severity !== 'info'));

    const evaluated: { a: Alternative; order: number }[] = [];
    const today = localDate(Date.now());
    const cells = new Map<string, boolean>();
    for (const place of calm) {
      if (evaluated.length >= BACKUP_EVALUATIONS) break;
      // Hava hücre başına bir kez okunur. Tahmin yoksa tesis elenmez: bilinmeyen hava kötü hava değildir, kartta yazar.
      const cell = `${place.weatherCell.latE1}:${place.weatherCell.lonE1}`;
      let bad = cells.get(cell);
      if (bad === undefined) {
        const forecast = await this.forecasts.forCell(place.weatherCell).catch(() => null);
        bad = weatherSummary(assessWindow(forecast, startDate, endDate, today)).days.some(isBadWeather);
        cells.set(cell, bad);
      }
      if (bad) continue;
      const evaluation = await this.evaluatePlace({ placeId: place.id, members: input.members, dates: input.dates, headcount: input.headcount });
      if (!evaluation || evaluation.conflicts.some((c) => c.code === 'closed' || c.code === 'capacity')) continue;
      evaluated.push({ a: { evaluation, distanceKm: Math.round((place.crowM ?? 0) / 1000) }, order: evaluated.length });
    }
    const against = (e: PlaceEvaluation) => e.conflicts.reduce((n, c) => n + (c.memberCount ?? 0), 0);
    return evaluated
      .sort((x, y) => against(x.a.evaluation) - against(y.a.evaluation) || x.order - y.order)
      .slice(0, input.limit)
      .map((x) => x.a);
  }

  private async holidayDays(): Promise<Set<string>> {
    return holidayPeriodDays(await this.catalog.holidays());
  }

  /** Adım 1–4. Menzilde hiç ana yer yoksa null (kapsam dışı). */
  private async evaluateAll(
    input: EngineInput,
    ctx: Context,
  ): Promise<{
    evaluated: Evaluated[];
    anchorRegions: string[];
    timesStatus: 'available' | 'approximate';
    majorityOnly: boolean;
  } | null> {
    const q = ctx.q;
    const categories: RadarCategory[] = ctx.mode.overnight ? ['accommodation'] : ['activity', 'poi'];
    const origin = input.origin;
    const group = input.group;
    if (!origin && !group) throw new Error('motor girdisinde çıkış noktası yok');
    const anchors = group
      ? await this.groupAnchors(group, categories, q.regionIds)
      : await this.catalog.placesWithin({
          lat: (origin as NonNullable<typeof origin>).lat,
          lon: (origin as NonNullable<typeof origin>).lon,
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
    const targets = survivors.map((s) => ({ placeId: s.place.id, lat: s.place.lat, lon: s.place.lon }));
    let reachable: Reachable[];
    let timesStatus: 'available' | 'approximate';
    if (group) {
      const times = await this.travel.fromOrigins(
        group.members.map((m) => ({ cellStored: m.cellStored, districtId: m.districtId })),
        targets,
      );
      timesStatus = times.status;
      reachable = survivors.flatMap((s) => {
        const r = groupReach(ctx, group, times, s);
        return r ? [r] : [];
      });
    } else {
      const o = origin as NonNullable<typeof origin>;
      const times = await this.travel.fromOrigin({ cellStored: o.cellStored, districtId: o.districtId }, targets);
      timesStatus = times.status;
      reachable = survivors.flatMap((s) => {
        const t = times.times.get(s.place.id);
        if (!t || t.durationS === null || !withinDrive(t, q.maxDriveMinutes, APPROX_FILTER_SLACK)) return [];
        return [{ s, drive: { minutes: Math.ceil(t.durationS / 60), approximate: t.approximate }, group: null }];
      });
    }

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
    let evaluated = (
      await Promise.all(
        reachable.map(async (r) => {
          const weather = assessWindow(await forecastFor(r.s.place), ctx.startDay, ctx.endDay, ctx.today);
          return this.evaluate(ctx, r, weather, scoreWindow(weather, profileFor(r.s.place)), pool);
        }),
      )
    ).filter((e): e is Evaluated => e !== null);
    // GRP-05 AC4: herkese uyan aday varsa yalnız onlar; yoksa çoğunluğa uyanlar (en çok 3).
    let majorityOnly = false;
    if (group) {
      const all = evaluated.filter((e) => e.fit?.fitsAll === true);
      if (all.length > 0) evaluated = all;
      else majorityOnly = evaluated.length > 0;
    }
    return { evaluated, anchorRegions, timesStatus, majorityOnly };
  }

  /**
   * Grup adayları: her katılımcı hücresinin en geniş menziliyle kaba çember; birleşimden, kuş uçuşu erişimi
   * çoğunluğa yeten yerler (erişen sayısı çoktan aza). Kaba sınır sürüş süresinin üst sınırıdır (tek kişilik yol gibi).
   */
  private async groupAnchors(group: GroupEngineInput, categories: RadarCategory[], regionIds: readonly string[]): Promise<RadarPlace[]> {
    const radiusM = (minutes: number) => minutes * CROW_KM_PER_DRIVE_MINUTE * 1000;
    const cells = new Map<string, { lat: number; lon: number; maxDrive: number }>();
    for (const m of group.members) {
      const c = cells.get(m.cellStored);
      if (!c || c.maxDrive < m.maxDriveMinutes) cells.set(m.cellStored, { lat: m.lat, lon: m.lon, maxDrive: m.maxDriveMinutes });
    }
    const lists = await Promise.all(
      [...cells.values()].map((c) =>
        this.catalog.placesWithin({ lat: c.lat, lon: c.lon, radiusM: radiusM(c.maxDrive), categories, regionIds, limit: MAX_ANCHORS }),
      ),
    );
    const union = new Map<string, RadarPlace>();
    for (const list of lists) for (const p of list) union.set(p.id, p);
    const total = group.members.length;
    return [...union.values()]
      .map((p) => ({ p, reach: group.members.filter((m) => haversineM(m, p) <= radiusM(m.maxDriveMinutes)).length }))
      .filter((x) => majority(x.reach, total))
      .sort((a, b) => b.reach - a.reach || a.p.id.localeCompare(b.p.id))
      .slice(0, MAX_ANCHORS)
      .map((x) => x.p);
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
          const price = unitStayPrice(d.prices, unit.id, nights, ctx.holidayDays);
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
    { s, drive, group }: Reachable,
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
        holidayDays: ctx.holidayDays,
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
      vibe: { preferred: ctx.preferred, planTags, unknownRequired: s.unknownRequired, votes: ctx.votes },
      weather: {
        component,
        weightFactor: weather.lowConfidence ? ranking.params.weatherLowConfidenceFactor : 1,
        storm: wx.penaltyPoints > 0,
      },
      budget: {
        perPersonMaxKurus: q.budget?.perPersonMaxKurus ?? null,
        estimatePerPersonKurus: perPerson ? Math.round((perPerson.minKurus + perPerson.maxKurus) / 2) : null,
      },
      drive: { minutes: drive.minutes, maxMinutes: q.maxDriveMinutes, value: group?.value },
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
      fit: group?.fit ?? null,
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
    given: Pick<Schemas['PlanSuggestion'], 'id' | 'rank' | 'score' | 'scoreBreakdown' | 'reasons' | 'region' | 'outboundLinks'> & {
      natureAlerts: readonly NatureAlert[];
    },
  ): Schemas['PlanSuggestion'] {
    const { q } = ctx;
    const { natureAlerts, ...head } = given;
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
        natureAlerts,
        petUnverified: e.s.petUnverified,
        openingUnverified: e.s.openingUnverified,
        cost: e.cost,
        weather: e.weather,
        driveApproximate: e.drive.approximate,
        overBudgetPct,
        firstLead,
        horizonLastLead: HORIZON_LAST_LEAD,
        outOfRangeMembers: e.fit?.outOfRangeCount ?? 0,
        groupBudget: ctx.group !== null,
      }),
      memberFit: e.fit,
      disclaimer: DISCLAIMER,
    };
  }
}

function context(input: EngineInput, holidayDays: ReadonlySet<string>): Context {
  const now = Date.now();
  const q = input.query;
  const mode = planMode(q);
  const end = tripEnd(q, mode);
  const group = input.group;
  const required: string[] = q.vibe.filter((v) => v.required).map((v) => v.tag);
  for (const t of group?.requiredTags ?? []) if (!required.includes(t)) required.push(t);
  // Grup: tercihler oy sırasıyla (çoktan aza, eşitlikte kod); tek kişide sorgudaki sıra.
  const votes = group ? new Map(group.tagVotes.filter((v) => v.votes > 0).map((v) => [v.tag, v.votes])) : undefined;
  const preferred = votes
    ? [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t).filter((t) => !required.includes(t))
    : q.vibe.filter((v) => !v.required).map((v) => v.tag);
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
    required,
    preferred,
    votes,
    group,
    holidayDays,
  };
}

/**
 * Katılımcı bazında süre ve menzil (GRP-05 AC3): menzili aşan katılımcının yol değeri 0. Çoğunluğa yetmeyen aday
 * elenir. Kart süresi menzil içindeki en uzun yol; `memberFit` süreleri süresi bilinen herkes üzerinden.
 */
function groupReach(ctx: Context, group: GroupEngineInput, times: TravelTimesResult, s: Survivor): Reachable | null {
  const per = group.members.map((m) => {
    const t = times.byOrigin.get(cellFromStored(m.cellStored).stored)?.times.get(s.place.id);
    const minutes = t && t.durationS !== null ? Math.ceil(t.durationS / 60) : null;
    const fits = minutes !== null && withinDrive(t, m.maxDriveMinutes, APPROX_FILTER_SLACK);
    return { minutes, fits, approximate: t?.approximate ?? false, value: fits && minutes !== null ? driveValue(ctx.ranking, minutes, m.maxDriveMinutes) : 0 };
  });
  const fitting = per.filter((p) => p.fits);
  if (fitting.length === 0 || !majority(fitting.length, per.length)) return null;
  const known = per.flatMap((p) => (p.minutes === null ? [] : [p.minutes]));
  const cap = (v: number) => Math.min(MEMBER_FIT_MAX_MINUTES, v);
  return {
    s,
    drive: { minutes: Math.max(...fitting.map((p) => p.minutes as number)), approximate: fitting.some((p) => p.approximate) },
    group: {
      value: groupDriveValue(ctx.ranking, per.map((p) => p.value)),
      fit: {
        fitsAll: fitting.length === per.length,
        outOfRangeCount: per.length - fitting.length,
        longestDriveMinutes: cap(Math.max(...known)),
        averageDriveMinutes: cap(Math.round(known.reduce((a, b) => a + b, 0) / known.length)),
      },
    },
  };
}

/** Oylama seçeneği olabilecek tesisler: Radar'ın ana yer kategorileri (yeme-içme plan ana yeri değildir). */
const POLL_PLACE_CATEGORIES: RadarCategory[] = ['accommodation', 'activity', 'poi'];

const PET_RANK: Record<PetSize, number> = { small: 1, medium: 2, large: 3 };

/** Katılımcıların hayvanları: sayı toplanır, boyut en büyüğü (grup radarıyla aynı; ücret hesabı). */
function petTotal(members: readonly PlaceMember[]): { count: number; size: PetSize | null } {
  const count = members.reduce((n, m) => n + m.pets.count, 0);
  const sizes = members.flatMap((m) => (m.pets.count > 0 && m.pets.size !== null ? [m.pets.size] : []));
  const size = sizes.sort((a, b) => PET_RANK[b] - PET_RANK[a])[0] ?? null;
  return { count, size: count > 0 ? size : null };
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
  const p = experiencePrice(a.details.prices, a.experience.id, ctx.startDay, ctx.headcount, ctx.holidayDays);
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
  return mergePlanLinks(keys.map((k) => links.get(k) ?? []));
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
