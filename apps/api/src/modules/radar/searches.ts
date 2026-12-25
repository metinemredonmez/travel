// Weekend Radar araması: girdi, kayıt, okuma (RAD-A; PRD RAD-01…04; 43-openapi createRadarSearch,
// getRadarSearch; 41 radar.radar_search).
// - Kimlik, hız sınırı (kullanıcı `radar`, anonim `radar-anon`), CSRF ve gövde şeması platform kapılarında.
//   Burada: anonim erişim bayrağı, iş kuralları, gövde referansları, kayıt ve okuma yetkisi.
// - Anonim ziyaretçi `radar.anonymous.enabled` kapalıysa 401; açıksa en çok 5 sonuç (RAD-01 AC3).
// - Gövdedeki her referans kapsamlanır (AZ-04): kayıtlı çıkış noktası yalnız sahibine, bölge yalnız yayımlanmışsa,
//   etiket yalnız yayındaki sözlükteyse. Hatalar alan bazında birlikte 422 döner.
// - Ham koordinat yalnız çözümleme çağrısına gider; kayda, loga ve olaya yalnız H3 r8 hücresi girer (İL-10).
// - Okuma: kullanıcı araması yalnız sahibine (başkasına 404); anonim arama kimliği bilen herkese çıkış noktası
//   gizlenmiş projeksiyonla (API-02); grup araması (GRP-05) yalnız planın etkin üyelerine, çıkış noktası ve bütçe
//   tutarı olmadan. Süresi geçen kayıt silinmeyi beklese de 404. İki bariyer: sorgu koşulu ve satır düzeyi
//   güvenlik (AZ-02).
// - Planlar (RAD-B) aramayla aynı işlemde yazılır; satır politikası başka işlemden plan eklemeyi reddeder. Okumada
//   planın görünürlüğü aramanınkini izler; artık yayında olmayan tesise uyarı eklenir.
// - Sonuç 0 ise gevşetme önerileri (RAD-09) gerçek sorguyla sayılır ve aramayla saklanır; okuma aynılarını döner.
import { randomInt } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import { ANONYMOUS, type Principal } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import type { Db } from '../../platform/database.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { RuntimeSettings, SETTING_DEFAULTS } from '../../platform/runtime-settings.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { CatalogRadarReads, DISCLAIMER } from '../catalog/index.js';
import { GeoOrigins, ReachAreas, type ResolvedOrigin, ROUTING_ATTRIBUTION } from '../geo/index.js';
import { OutboundLinks, type Prefill } from '../outbound/index.js';
import { localDate, WEATHER_SCORING_VERSION } from '../weather/index.js';
import { agePlanPrices, mergePlanLinks, reasonText, type StoredReason } from './compose.js';
import { type EngineInput, type EngineOutput, type EnginePlan, RADAR_ENGINE, type RadarEngine } from './engine.js';
import { RADAR_SAVED_ORIGINS, type RadarSavedOrigins } from './ports.js';
import { type AccommodationType, type NormalizedQuery, normalizeQuery, resultCap } from './query.js';
import { RankingVersions } from './ranking-versions.js';
import { RelaxationAdvisor } from './relaxations.js';
import { RADAR_SCORING_VERSION } from './scoring.js';
import { nightsIn } from './time-window.js';

type RadarSearch = Schemas['RadarSearch'];
type Plan = Schemas['PlanSuggestion'];

/** Kayıtlı plan gövdesinin biçimi (41 plan_suggestion.plan). */
export const PLAN_SCHEMA_VERSION = 1;

type StoredPlanBody = Omit<Plan, 'id' | 'rank' | 'score' | 'scoreBreakdown' | 'reasons' | 'weather' | 'memberFit'> & {
  schemaVersion: number;
  scoringVersion: string;
  weatherScoringVersion: string;
  /** Yalnız grup aramasında (GRP-05 AC4). */
  memberFit?: Schemas['MemberFit'];
};

/** PRD §4.7: kapsam dışında hangi bölgelerde doğrulanmış veri olduğu söylenir. */
export function coverageMessage(inCoverage: boolean, regions: { name: string }[]): string | null {
  if (inCoverage) return null;
  const names = regions.map((r) => r.name);
  if (names.length === 0) return 'Şu an doğrulanmış veri olan bölge yok.';
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} ve ${names[names.length - 1]}`;
  return `Şu an yalnız ${list} ${names.length === 1 ? 'bölgesinde' : 'bölgelerinde'} doğrulanmış veri var.`;
}

function weatherConfidence(w: Schemas['WeatherSummary']): 'full' | 'low' | 'none' {
  if (w.status === 'unavailable' || w.status === 'out_of_range') return 'none';
  return w.lowConfidence ? 'low' : 'full';
}

function kurus(v: number | undefined): string | null {
  return v === undefined ? null : String(v);
}

export function planRow(searchId: string, p: EnginePlan) {
  const { id, rank, score, scoreBreakdown, weather } = p.suggestion;
  const rest = p.suggestion;
  // Döküm, nedenler ve hava ayrı sütunlarda; gövdeye yalnız bileşim girer.
  const body: StoredPlanBody = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    scoringVersion: RADAR_SCORING_VERSION,
    weatherScoringVersion: WEATHER_SCORING_VERSION,
    region: rest.region,
    accommodation: rest.accommodation,
    activities: rest.activities,
    food: rest.food,
    travel: rest.travel,
    timeline: rest.timeline,
    cost: rest.cost,
    warnings: rest.warnings,
    outboundLinks: rest.outboundLinks,
    disclaimer: rest.disclaimer,
    ...(rest.memberFit ? { memberFit: rest.memberFit } : {}),
  };
  return {
    id,
    search_id: searchId,
    rank,
    place_id: p.placeId,
    region_id: rest.region.id,
    district_id: p.districtId,
    score: score.toFixed(2),
    score_components: JSON.stringify(scoreBreakdown),
    reasons: JSON.stringify(p.reasons),
    drive_minutes: rest.travel.driveMinutes,
    drive_is_approx: rest.travel.approximate,
    cost_pp_min_kurus: kurus(rest.cost.perPerson?.minKurus),
    cost_pp_max_kurus: kurus(rest.cost.perPerson?.maxKurus),
    cost_total_min_kurus: kurus(rest.cost.total?.minKurus),
    cost_total_max_kurus: kurus(rest.cost.total?.maxKurus),
    weather_confidence: weatherConfidence(weather),
    weather_summary: JSON.stringify(weather),
    plan: JSON.stringify(body),
  };
}

export interface PlanRow {
  id: string;
  rank: number;
  place_id: string;
  score: string;
  score_components: unknown;
  reasons: unknown;
  weather_summary: unknown;
  plan: unknown;
}

export const NO_LONGER_LISTED: Schemas['Warning'] = {
  code: 'place_no_longer_listed',
  severity: 'warning',
  message: 'Bu tesis artık listelenmiyor.',
};

export function fromRow(r: PlanRow, listed: boolean): Plan {
  const body = r.plan as StoredPlanBody;
  return {
    id: r.id,
    rank: r.rank,
    score: Number(r.score),
    scoreBreakdown: r.score_components as Schemas['ScoreBreakdown'],
    reasons: (r.reasons as StoredReason[]).map((x) => ({ component: x.component, text: reasonText(x) })),
    region: body.region,
    accommodation: body.accommodation,
    activities: body.activities,
    food: body.food,
    travel: body.travel,
    timeline: body.timeline,
    weather: r.weather_summary as Schemas['WeatherSummary'],
    cost: body.cost,
    warnings: listed ? body.warnings : [...body.warnings, NO_LONGER_LISTED],
    outboundLinks: body.outboundLinks,
    memberFit: body.memberFit ?? null,
    disclaimer: body.disclaimer,
  };
}

/** "Sürpriz yap" eşiği (PRD RAD-12). */
export const SURPRISE_MIN_SCORE = 70;

/** Kayıtlı aramadaki sorgu sütunları; pencere sınırları sorguda ayrı okunur. */
export interface StoredQueryRow {
  window_start: Date;
  window_end: Date;
  max_drive_minutes: number | null;
  adults: number;
  children: number;
  pets_count: number;
  pets_size: 'small' | 'medium' | 'large' | null;
  budget_mode: 'strict' | 'flexible' | null;
  budget_pp_max_kurus: string | null;
  stay_type: 'day_trip' | 'overnight' | null;
  stay_nights: number | null;
  accommodation_types: string[];
  vibe_tags: unknown;
  region_ids: string[];
  result_limit: number;
}

export function storedQuery(row: StoredQueryRow): NormalizedQuery {
  const start = row.window_start.getTime();
  const end = row.window_end.getTime();
  return {
    window: { start, end, nights: nightsIn(start, end) },
    maxDriveMinutes: row.max_drive_minutes ?? 0,
    party: { adults: row.adults, children: row.children, pets: { count: row.pets_count, size: row.pets_size } },
    budget:
      row.budget_mode !== null && row.budget_pp_max_kurus !== null
        ? { perPersonMaxKurus: Number(row.budget_pp_max_kurus), mode: row.budget_mode }
        : null,
    stay:
      row.stay_type === null
        ? null
        : { type: row.stay_type, nights: row.stay_nights ?? 0, accommodationTypes: row.accommodation_types as AccommodationType[] },
    vibe: row.vibe_tags as NormalizedQuery['vibe'],
    regionIds: row.region_ids,
    limit: row.result_limit,
  };
}

/** Paylaşımın kaynağı (PLC-06): saklandığı gibi plan ve hazır mesajın sorgudan gelen bilgisi. */
export interface ShareSource {
  planId: string;
  placeId: string;
  regionId: string;
  listed: boolean;
  /** Yaşlandırılmamış; yaşlandırma paylaşım okunurken yapılır. */
  plan: Plan;
  /** Yalnız konaklamalı planda: giriş günü (yerel) ve gece. */
  stay: { checkIn: string; nights: number } | null;
  guests: number;
  pets: boolean;
}

/** Yanıtı kurmak için gereken kayıt alanları (yeni kayıt ya da okunan satır). */
export interface SearchRecord {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  /** Üye olmayana o an uygulanan üst sınır; üyede null. */
  resultCap: number | null;
  query: NormalizedQuery;
  rankingVersion: number;
  weatherStatus: Schemas['WeatherStatus'];
  forecastIssuedAt: Date | null;
  routingStatus: 'available' | 'approximate';
  inCoverage: boolean;
  /** Grup araması (GRP-05): plan ve grup özeti; tek kişilik aramada null. */
  tripId: string | null;
  groupSummary: Schemas['GroupRadarSummary'] | null;
}

function originError(reason: 'outside_coverage' | 'district_not_found'): FieldError {
  return reason === 'district_not_found'
    ? { pointer: '/origin/districtId', code: 'reference_not_found', detail: 'İlçe bulunamadı.' }
    : { pointer: '/origin', code: 'origin_outside_tr', detail: 'Bu konum hizmet verilen bölgenin dışında.' };
}

export function echo(q: NormalizedQuery, origin: ResolvedOrigin | null, group: boolean): RadarSearch['query'] {
  const party: Schemas['Party'] = { adults: q.party.adults, children: q.party.children };
  if (q.party.pets.count > 0 && q.party.pets.size !== null) party.pets = { count: q.party.pets.count, size: q.party.pets.size };
  let stay: Schemas['Stay'] | null = null;
  if (q.stay?.type === 'overnight') {
    stay = { type: 'overnight', nights: q.stay.nights, accommodationTypes: q.stay.accommodationTypes };
  } else if (q.stay) {
    stay = { type: 'day_trip', accommodationTypes: [] };
  }
  return {
    timeWindow: { start: new Date(q.window.start).toISOString(), end: new Date(q.window.end).toISOString() },
    maxDriveMinutes: q.maxDriveMinutes,
    party,
    // Grup bütçesi en düşük üye sınırıdır; tutar üyelere gösterilmez (GRP-05 AC2), yalnız `groupSummary`.
    budget: group ? null : q.budget,
    stay,
    vibe: q.vibe.length > 0 ? { tags: q.vibe } : null,
    limit: q.limit,
    regionIds: q.regionIds,
    origin: origin
      ? { cellId: origin.cellId, lat: origin.lat, lon: origin.lon, districtName: origin.districtName }
      : null,
  };
}

export function view(
  r: SearchRecord,
  origin: ResolvedOrigin | null,
  regions: { id: string; name: string }[],
  plans: Schemas['PlanSuggestion'][],
  relaxations: Schemas['Relaxation'][],
): RadarSearch {
  return {
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    rankingVersion: r.rankingVersion,
    query: echo(r.query, origin, r.tripId !== null),
    weatherStatus: r.weatherStatus,
    forecastIssuedAt: r.forecastIssuedAt?.toISOString() ?? null,
    routingStatus: r.routingStatus,
    coverage: { inCoverage: r.inCoverage, regions, message: coverageMessage(r.inCoverage, regions) },
    resultLimitApplied: resultCap(r.query.limit, r.resultCap).applied,
    plans,
    relaxations,
    tripId: r.tripId,
    ...(r.groupSummary ? { groupSummary: r.groupSummary } : {}),
    expiresAt: r.expiresAt.toISOString(),
  };
}

/**
 * Form araması plana bağlı misafiri hesapsız kişi gibi işler (GRP-03): kayıt anonimdir, plan üyeliği aramaya
 * taşınmaz; form aramasında satır politikası yalnız `anonymous` ya da `user` bağlamını kabul eder (0012). Grup
 * araması ve okuma gerçek bağlamla çalışır (0021: grup araması planın üyelerine).
 */
function radarActor(principal: Principal): Principal {
  return principal.kind === 'guest' ? ANONYMOUS : principal;
}

@Injectable()
export class RadarSearches {
  private readonly logger = new Logger('RadarSearches');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly flags: FeatureFlags,
    private readonly settings: RuntimeSettings,
    private readonly geo: GeoOrigins,
    private readonly catalog: CatalogRadarReads,
    @Inject(RADAR_SAVED_ORIGINS) private readonly savedOrigins: RadarSavedOrigins,
    @Inject(RADAR_ENGINE) private readonly engine: RadarEngine,
    private readonly rankings: RankingVersions,
    private readonly relaxation: RelaxationAdvisor,
    private readonly links: OutboundLinks,
    private readonly reachAreas: ReachAreas,
  ) {}

  async create(principal: Principal, input: Schemas['RadarQuery'], requestId: string): Promise<RadarSearch> {
    const anonymous = principal.kind !== 'user';
    if (anonymous && !(await this.flags.enabled('radar.anonymous.enabled'))) {
      throw new ProblemException(Problems.unauthenticated());
    }

    const limits = await this.settings.get('radar.result_limits');
    const normalized = normalizeQuery(input, Date.now(), limits.defaultLimit);
    const errors: FieldError[] = normalized.ok ? [] : [...normalized.errors];
    const regionIds = input.regionIds ?? [];
    const tags = input.vibe?.tags ?? [];
    const [origin, regions, vocabulary] = await Promise.all([
      this.resolveOrigin(principal, input.origin),
      this.catalog.publishedRegions(regionIds),
      tags.length > 0 ? this.catalog.publishedTagCodes() : Promise.resolve(null),
    ]);
    if (!origin.ok) errors.push(origin.error);
    const published = new Set(regions.map((r) => r.id));
    regionIds.forEach((id, i) => {
      if (!published.has(id)) errors.push({ pointer: `/regionIds/${i}`, code: 'reference_not_found', detail: 'Bölge bulunamadı.' });
    });
    if (vocabulary) {
      tags.forEach((t, i) => {
        if (!vocabulary.has(t.tag)) {
          errors.push({ pointer: `/vibe/tags/${i}/tag`, code: 'reference_not_found', detail: 'Etiket sözlükte yok.' });
        }
      });
    }
    if (!normalized.ok || !origin.ok || errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    const query = normalized.query;

    const ranking = await this.rankings.active();
    const rankingVersion = ranking.version;
    const anonymousCap = anonymous ? limits.anonymousMax : null;
    const cap = resultCap(query.limit, anonymousCap);
    const engineInput: EngineInput = {
      query,
      origin: {
        cellStored: origin.origin.cellStored,
        districtId: origin.origin.districtId,
        lat: origin.origin.lat,
        lon: origin.origin.lon,
      },
      group: null,
      resultLimit: cap.effective,
      ranking,
    };
    const out = await this.engine.run(engineInput);
    const plans = out.plans.slice(0, cap.effective);
    // RAD-09 AC1: yalnız sonuç 0 iken; her sayı değiştirilmiş sorgunun gerçek sonucudur.
    const relaxations = plans.length === 0 ? await this.relaxation.suggest(engineInput, Date.now()) : [];

    const row = await withActor(this.db, radarActor(principal), async (trx) => {
      const search = await trx
        .insertInto('radar.radar_search')
        .values({ ...this.insertValues(principal, query, origin.origin, rankingVersion, out, plans.length, relaxations, requestId), result_cap: anonymousCap })
        .returning(['id', 'created_at', 'expires_at'])
        .executeTakeFirstOrThrow();
      if (plans.length > 0) {
        await trx
          .insertInto('radar.plan_suggestion')
          .values(plans.map((p) => planRow(search.id, p)))
          .execute();
      }
      return search;
    });
    // Sayaç olayı (40 §4.1 radar.search.completed): kişisel veri, hücre ve kimlik yok.
    this.logger.log({
      event: 'radar.search.completed',
      audience: anonymous ? 'anonymous' : 'user',
      candidates: out.candidateCount,
      results: plans.length,
      relaxations: relaxations.length,
      weatherStatus: out.weatherStatus,
      routingStatus: out.routingStatus,
    });
    const record: SearchRecord = {
      id: row.id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      resultCap: anonymousCap,
      query,
      rankingVersion,
      weatherStatus: out.weatherStatus,
      forecastIssuedAt: out.forecastIssuedAt,
      routingStatus: out.routingStatus,
      inCoverage: out.coverage.inCoverage,
      tripId: null,
      groupSummary: null,
    };
    return view(
      record,
      origin.origin,
      out.coverage.regions,
      plans.map((p) => p.suggestion),
      relaxations,
    );
  }

  /**
   * Aramayı ve planlarını yetki kuralıyla yükler. Olmayan, süresi geçmiş ve başkasının kaydı aynı 404'tür (AZ-02).
   * `planId` verilirse yalnız bu aramanın o planı okunur: başka aramanın planı bu aramanın altından açılmaz (AZ-04).
   */
  private async load(principal: Principal, searchId: string, planId: string | null) {
    if (!UUID_V7_PATTERN.test(searchId)) throw new ProblemException(Problems.notFound());
    if (planId !== null && !UUID_V7_PATTERN.test(planId)) throw new ProblemException(Problems.notFound());
    const found = await withActor(this.db, principal, async (trx) => {
      const search = await trx
        .selectFrom('radar.radar_search')
        .selectAll()
        .select([
          sql<Date>`lower(time_window)`.as('window_start'),
          sql<Date>`upper(time_window)`.as('window_end'),
        ])
        .where('id', '=', searchId)
        .where('expires_at', '>', sql<Date>`now()`)
        // Grup araması: sorgu koşulu da aktörün etkin üyelikleriyle ve canlı planla sınırlar (satır politikasından ayrı
        // bariyer). Silinen planın araması `trip-purge` çalışmadan önce de görünmez (denetim D4-02).
        .where((eb) =>
          eb.or([
            eb('source', '<>', 'group'),
            eb.and([
              eb('trip_id', '=', sql<string>`ANY (trips.actor_trip_ids())`),
              eb.exists(
                eb
                  .selectFrom('trips.trip as t')
                  .select('t.id')
                  .whereRef('t.id', '=', 'radar.radar_search.trip_id')
                  .where('t.deleted_at', 'is', null),
              ),
            ]),
          ]),
        )
        .executeTakeFirst();
      if (!search) return null;
      const plans = await trx
        .selectFrom('radar.plan_suggestion')
        .select(['id', 'rank', 'place_id', 'score', 'score_components', 'reasons', 'weather_summary', 'plan'])
        .where('search_id', '=', search.id)
        .$if(planId !== null, (qb) => qb.where('id', '=', planId as string))
        .orderBy('rank')
        .execute();
      return { search, plans };
    });
    if (!found) throw new ProblemException(Problems.notFound());
    const row = found.search;
    const group = row.source === 'group';
    const owner = !group && row.actor_kind === 'user' && principal.kind === 'user' && row.user_id === principal.userId;
    // İkinci bariyer: politika satırı döndürse bile sahibi olmayan kullanıcı kaydı görünmez (AZ-02).
    if (!group && row.actor_kind !== 'anonymous' && !owner) throw new ProblemException(Problems.notFound());
    return { row, plans: found.plans, owner };
  }

  /**
   * Plan ayrıntısı (PLC-05). Yetki kuralı aramayla aynı. Saklanan plan okuma anına göre yaşlandırılır (PLC-02 AC2).
   * Bağlantılar her okumada yayındaki kayıtlardan `plan_detail` yüzeyiyle yeniden kurulur: yayından kalkan bağlantı
   * görünmez, tıklama yüzeyi doğru yazılır (OUT-02). Hazır mesaj yalnız sorgudaki tarih, kişi ve evcil hayvan
   * bilgisini taşır (PLC-03 AC2). Beyan metni güncel sabittir (PLC-05 AC2). Saatlik hava tesis hava ucundadır.
   */
  async getPlan(principal: Principal, searchId: string, planId: string): Promise<Plan> {
    const { row, plans } = await this.load(principal, searchId, planId);
    const stored = plans[0];
    if (!stored) throw new ProblemException(Problems.notFound());
    const listed = await this.catalog.publishedPlaceIds([stored.place_id]);
    const plan = agePlanPrices(fromRow(stored, listed.has(stored.place_id)), Date.now());
    const party: Prefill = { guests: row.adults + row.children };
    if (row.pets_count > 0) party.pets = true;
    const entries: { key: string; placeId: string; prefill: Prefill }[] = [];
    if (plan.accommodation) {
      const stay = { checkIn: localDate(row.window_start.getTime()), nights: plan.accommodation.nights };
      entries.push({ key: 'stay', placeId: plan.accommodation.place.id, prefill: { ...party, stay } });
    }
    for (const a of plan.activities) entries.push({ key: `activity:${a.place.id}`, placeId: a.place.id, prefill: party });
    const links = await this.links.forPlans(entries, 'plan_detail');
    return { ...plan, outboundLinks: mergePlanLinks(entries.map((e) => links.get(e.key) ?? [])), disclaimer: DISCLAIMER };
  }

  /**
   * "Sürpriz yap" (RAD-12): aramanın kendi planlarından skoru eşiği geçen, tesisi hâlâ yayında olan birini rastgele seçer.
   * Yeni arama ya da plan üretmez. `exclude` yalnız seçimi daraltır; `eligibleCount` elemeden önceki sayıdır.
   */
  async surprise(principal: Principal, searchId: string, exclude: readonly string[]): Promise<Schemas['SurprisePlan']> {
    const { plans } = await this.load(principal, searchId, null);
    const listed = await this.catalog.publishedPlaceIds(plans.map((p) => p.place_id));
    const eligible = plans.filter((p) => Number(p.score) >= SURPRISE_MIN_SCORE && listed.has(p.place_id));
    const skip = new Set(exclude);
    const left = eligible.filter((p) => !skip.has(p.id));
    const pick = left.length === 0 ? undefined : left[randomInt(left.length)];
    return {
      plan: pick === undefined ? null : agePlanPrices(fromRow(pick, true), Date.now()),
      eligibleCount: eligible.length,
      minScore: SURPRISE_MIN_SCORE,
    };
  }

  /**
   * Plan hâlâ görünür mü (D2-04; API-04, AZ-01, AZ-03): akışın teslim anında plan ayrıntısıyla aynı yetki kuralı
   * yeniden sorulur (grup planında güncel üyelik). Görünmüyorsa false; diğer hatalar fırlatılır (EXC-01).
   */
  async planVisible(principal: Principal, searchId: string, planId: string): Promise<boolean> {
    try {
      const { plans } = await this.load(principal, searchId, planId);
      return plans.length > 0;
    } catch (err) {
      if (err instanceof ProblemException && err.init.status === 404) return false;
      throw err;
    }
  }

  /**
   * Paylaşımın kaynağı (PLC-06). Yetki kuralı plan ayrıntısıyla aynı (AZ-01, AZ-02, AZ-04): görünmeyen ya da süresi
   * geçen arama 404. Plan saklandığı gibi döner; kopyadan arayana bağlı alanları paylaşım modülü çıkarır.
   */
  async shareSource(principal: Principal, searchId: string, planId: string): Promise<ShareSource> {
    const { row, plans } = await this.load(principal, searchId, planId);
    const stored = plans[0];
    if (!stored) throw new ProblemException(Problems.notFound());
    const listed = await this.catalog.publishedPlaceIds([stored.place_id]);
    const plan = fromRow(stored, true);
    return {
      planId: stored.id,
      placeId: stored.place_id,
      regionId: plan.region.id,
      listed: listed.has(stored.place_id),
      plan,
      stay: plan.accommodation ? { checkIn: localDate(row.window_start.getTime()), nights: plan.accommodation.nights } : null,
      guests: row.adults + row.children,
      pets: row.pets_count > 0,
    };
  }

  /**
   * Menzil alanı (RAD-10): aramanın çıkış noktasından, aramadaki süreyle araçla gidilebilen yer. Alan çıkış noktasını ele
   * verir; bu yüzden yalnız sahibine açıktır. Anonim aramada, grup aramasında ve başkasında 404 (AZ-02, İL-10).
   * Her hesap var olan bir aramaya bağlıdır; hesap sayısını arama sınırı tutar (RES-01).
   */
  async reach(principal: Principal, searchId: string): Promise<Schemas['RadarReach']> {
    const { row, owner } = await this.load(principal, searchId, null);
    if (!owner || row.origin_cell_id === null || row.max_drive_minutes === null) throw new ProblemException(Problems.notFound());
    const reach = await this.reachAreas.from({ cellStored: row.origin_cell_id, districtId: row.origin_district_id }, row.max_drive_minutes);
    return {
      minutes: row.max_drive_minutes,
      routingStatus: reach.status,
      area: { type: 'MultiPolygon', coordinates: reach.area },
      attribution: ROUTING_ATTRIBUTION,
    };
  }

  async get(principal: Principal, searchId: string): Promise<RadarSearch> {
    const found = await this.load(principal, searchId, null);
    const row = found.row;
    const owner = found.owner;

    const [origins, regions, listed] = await Promise.all([
      owner && row.origin_cell_id !== null
        ? this.geo.describe([{ cellStored: row.origin_cell_id, districtId: row.origin_district_id }])
        : Promise.resolve([]),
      this.catalog.publishedRegions(row.coverage_region_ids),
      this.catalog.publishedPlaceIds(found.plans.map((p) => p.place_id)),
    ]);
    const now = Date.now();
    const query = storedQuery(row);
    const record: SearchRecord = {
      id: row.id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      // Sınır ayara taşınmadan (0079) önceki kayıtta sütun boştur; o günkü sınır koddaki varsayılandı.
      resultCap: row.actor_kind === 'anonymous' ? (row.result_cap ?? SETTING_DEFAULTS['radar.result_limits'].anonymousMax) : null,
      query,
      rankingVersion: row.ranking_version,
      weatherStatus: row.weather_status,
      forecastIssuedAt: row.forecast_issued_at,
      routingStatus: row.routing_status,
      inCoverage: row.in_coverage,
      tripId: row.trip_id,
      groupSummary: (row.group_summary ?? null) as Schemas['GroupRadarSummary'] | null,
    };
    return view(
      record,
      origins[0] ?? null,
      regions,
      found.plans.map((p) => agePlanPrices(fromRow(p, listed.has(p.place_id)), now)),
      (row.relaxations ?? []) as Schemas['Relaxation'][],
    );
  }

  private async resolveOrigin(
    principal: Principal,
    origin: Schemas['OriginInput'],
  ): Promise<{ ok: true; origin: ResolvedOrigin } | { ok: false; error: FieldError }> {
    if ('savedOriginId' in origin) {
      const saved = await this.savedOrigins.locate(principal, origin.savedOriginId);
      if (!saved) {
        return {
          ok: false,
          error: { pointer: '/origin/savedOriginId', code: 'reference_not_found', detail: 'Kayıtlı çıkış noktası bulunamadı.' },
        };
      }
      const [resolved] = await this.geo.describe([saved]);
      if (!resolved) throw new Error('kayıtlı çıkış noktası çözülemedi');
      return { ok: true, origin: resolved };
    }
    // Ham koordinat bu çağrıdan sonra kullanılmaz: yalnız hücre ve hücre merkezi devam eder.
    const resolved =
      'districtId' in origin ? await this.geo.fromDistrict(origin.districtId) : await this.geo.fromPoint(origin.lat, origin.lon);
    return resolved.ok ? { ok: true, origin: resolved.origin } : { ok: false, error: originError(resolved.reason) };
  }

  private insertValues(
    principal: Principal,
    q: NormalizedQuery,
    origin: ResolvedOrigin,
    rankingVersion: number,
    out: EngineOutput,
    resultCount: number,
    relaxations: Schemas['Relaxation'][],
    requestId: string,
  ) {
    return {
      actor_kind: principal.kind === 'user' ? ('user' as const) : ('anonymous' as const),
      user_id: principal.kind === 'user' ? principal.userId : null,
      trip_id: null,
      source: 'form' as const,
      origin_cell_id: origin.cellStored,
      origin_district_id: origin.districtId,
      time_window: sql<string>`tstzrange(${new Date(q.window.start)}::timestamptz, ${new Date(q.window.end)}::timestamptz, '[)')`,
      stay_type: q.stay?.type ?? null,
      stay_nights: q.stay ? q.stay.nights : null,
      max_drive_minutes: q.maxDriveMinutes,
      adults: q.party.adults,
      children: q.party.children,
      pets_count: q.party.pets.count,
      pets_size: q.party.pets.size,
      budget_pp_max_kurus: q.budget ? String(q.budget.perPersonMaxKurus) : null,
      budget_mode: q.budget?.mode ?? null,
      accommodation_types: q.stay?.accommodationTypes ?? [],
      vibe_tags: JSON.stringify(q.vibe),
      region_ids: q.regionIds,
      result_limit: q.limit,
      ranking_version: rankingVersion,
      weather_status: out.weatherStatus,
      forecast_issued_at: out.forecastIssuedAt,
      routing_status: out.routingStatus,
      in_coverage: out.coverage.inCoverage,
      coverage_region_ids: out.coverage.regions.map((r) => r.id),
      candidate_count: out.candidateCount,
      result_count: resultCount,
      relaxations: relaxations.length > 0 ? JSON.stringify(relaxations) : null,
      data_as_of: out.dataAsOf,
      request_id: requestId,
    };
  }
}
