// Weekend Radar araması: girdi, kayıt, okuma (RAD-A; PRD RAD-01…04; 43-openapi createRadarSearch,
// getRadarSearch; 41 radar.radar_search).
// - Kimlik, hız sınırı (kullanıcı `radar`, anonim `radar-anon`), CSRF ve gövde şeması platform kapılarında.
//   Burada: anonim erişim bayrağı, iş kuralları, gövde referansları, kayıt ve okuma yetkisi.
// - Anonim ziyaretçi `radar.anonymous.enabled` kapalıysa 401; açıksa en çok 5 sonuç (RAD-01 AC3).
// - Gövdedeki her referans kapsamlanır (AZ-04): kayıtlı çıkış noktası yalnız sahibine, bölge yalnız yayımlanmışsa,
//   etiket yalnız yayındaki sözlükteyse. Hatalar alan bazında birlikte 422 döner.
// - Ham koordinat yalnız çözümleme çağrısına gider; kayda, loga ve olaya yalnız H3 r8 hücresi girer (İL-10).
// - Okuma: kullanıcı araması yalnız sahibine (başkasına 404); anonim arama kimliği bilen herkese çıkış noktası
//   gizlenmiş projeksiyonla (API-02). Süresi geçen kayıt silinmeyi beklese de 404. İki bariyer: sorgu koşulu ve
//   satır düzeyi güvenlik (AZ-02).
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import type { Db } from '../../platform/database.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { GeoOrigins, type ResolvedOrigin } from '../geo/index.js';
import { type EngineOutput, RADAR_ENGINE, type RadarEngine } from './engine.js';
import { RADAR_SAVED_ORIGINS, type RadarSavedOrigins } from './ports.js';
import { type AccommodationType, ANONYMOUS_RESULT_CAP, type NormalizedQuery, normalizeQuery, resultCap } from './query.js';
import { nightsIn } from './time-window.js';

type RadarSearch = Schemas['RadarSearch'];

/** Yanıtı kurmak için gereken kayıt alanları (yeni kayıt ya da okunan satır). */
interface SearchRecord {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  anonymous: boolean;
  query: NormalizedQuery;
  rankingVersion: number;
  weatherStatus: Schemas['WeatherStatus'];
  forecastIssuedAt: Date | null;
  routingStatus: 'available' | 'approximate';
  inCoverage: boolean;
}

function originError(reason: 'outside_coverage' | 'district_not_found'): FieldError {
  return reason === 'district_not_found'
    ? { pointer: '/origin/districtId', code: 'reference_not_found', detail: 'İlçe bulunamadı.' }
    : { pointer: '/origin', code: 'origin_outside_tr', detail: 'Bu konum hizmet verilen bölgenin dışında.' };
}

function echo(q: NormalizedQuery, origin: ResolvedOrigin | null): RadarSearch['query'] {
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
    budget: q.budget,
    stay,
    vibe: q.vibe.length > 0 ? { tags: q.vibe } : null,
    limit: q.limit,
    regionIds: q.regionIds,
    origin: origin
      ? { cellId: origin.cellId, lat: origin.lat, lon: origin.lon, districtName: origin.districtName }
      : null,
  };
}

function view(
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
    query: echo(r.query, origin),
    weatherStatus: r.weatherStatus,
    forecastIssuedAt: r.forecastIssuedAt?.toISOString() ?? null,
    routingStatus: r.routingStatus,
    coverage: { inCoverage: r.inCoverage, regions, message: null },
    resultLimitApplied: r.anonymous && r.query.limit > ANONYMOUS_RESULT_CAP ? ANONYMOUS_RESULT_CAP : null,
    plans,
    relaxations,
    tripId: null,
    expiresAt: r.expiresAt.toISOString(),
  };
}

@Injectable()
export class RadarSearches {
  private readonly logger = new Logger('RadarSearches');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly flags: FeatureFlags,
    private readonly geo: GeoOrigins,
    private readonly catalog: CatalogRadarReads,
    @Inject(RADAR_SAVED_ORIGINS) private readonly savedOrigins: RadarSavedOrigins,
    @Inject(RADAR_ENGINE) private readonly engine: RadarEngine,
  ) {}

  async create(principal: Principal, input: Schemas['RadarQuery'], requestId: string): Promise<RadarSearch> {
    const anonymous = principal.kind !== 'user';
    if (anonymous && !(await this.flags.enabled('radar.anonymous.enabled'))) {
      throw new ProblemException(Problems.unauthenticated());
    }

    const normalized = normalizeQuery(input, Date.now());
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

    const rankingVersion = await this.activeRankingVersion();
    const cap = resultCap(query.limit, anonymous);
    const out = await this.engine.run({
      query,
      origin: { cellStored: origin.origin.cellStored, lat: origin.origin.lat, lon: origin.origin.lon },
      resultLimit: cap.effective,
      rankingVersion,
    });
    const plans = out.plans.slice(0, cap.effective);

    const row = await withActor(this.db, principal, (trx) =>
      trx
        .insertInto('radar.radar_search')
        .values(this.insertValues(principal, query, origin.origin, rankingVersion, out, plans.length, requestId))
        .returning(['id', 'created_at', 'expires_at'])
        .executeTakeFirstOrThrow(),
    );
    // Sayaç olayı (40 §4.1 radar.search.completed): kişisel veri, hücre ve kimlik yok.
    this.logger.log({
      event: 'radar.search.completed',
      audience: anonymous ? 'anonymous' : 'user',
      candidates: out.candidateCount,
      results: plans.length,
      weatherStatus: out.weatherStatus,
      routingStatus: out.routingStatus,
    });
    const record: SearchRecord = {
      id: row.id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      anonymous,
      query,
      rankingVersion,
      weatherStatus: out.weatherStatus,
      forecastIssuedAt: out.forecastIssuedAt,
      routingStatus: out.routingStatus,
      inCoverage: out.coverage.inCoverage,
    };
    return view(record, origin.origin, out.coverage.regions, plans, out.relaxations);
  }

  async get(principal: Principal, searchId: string): Promise<RadarSearch> {
    if (!UUID_V7_PATTERN.test(searchId)) throw new ProblemException(Problems.notFound());
    const row = await withActor(this.db, principal, (trx) =>
      trx
        .selectFrom('radar.radar_search')
        .selectAll()
        .select([
          sql<Date>`lower(time_window)`.as('window_start'),
          sql<Date>`upper(time_window)`.as('window_end'),
        ])
        .where('id', '=', searchId)
        .where('expires_at', '>', sql<Date>`now()`)
        .executeTakeFirst(),
    );
    if (!row) throw new ProblemException(Problems.notFound());
    const owner = row.actor_kind === 'user' && principal.kind === 'user' && row.user_id === principal.userId;
    // İkinci bariyer: politika satırı döndürse bile sahibi olmayan kullanıcı kaydı görünmez (AZ-02).
    if (row.actor_kind !== 'anonymous' && !owner) throw new ProblemException(Problems.notFound());

    const [origins, regions] = await Promise.all([
      owner && row.origin_cell_id !== null
        ? this.geo.describe([{ cellStored: row.origin_cell_id, districtId: row.origin_district_id }])
        : Promise.resolve([]),
      this.catalog.publishedRegions(row.coverage_region_ids),
    ]);
    const start = row.window_start.getTime();
    const end = row.window_end.getTime();
    const query: NormalizedQuery = {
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
          : {
              type: row.stay_type,
              nights: row.stay_nights ?? 0,
              accommodationTypes: row.accommodation_types as AccommodationType[],
            },
      vibe: row.vibe_tags as NormalizedQuery['vibe'],
      regionIds: row.region_ids,
      limit: row.result_limit,
    };
    const record: SearchRecord = {
      id: row.id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      anonymous: row.actor_kind === 'anonymous',
      query,
      rankingVersion: row.ranking_version,
      weatherStatus: row.weather_status,
      forecastIssuedAt: row.forecast_issued_at,
      routingStatus: row.routing_status,
      inCoverage: row.in_coverage,
    };
    return view(record, origins[0] ?? null, regions, [], (row.relaxations ?? []) as Schemas['Relaxation'][]);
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

  /** Etkin sıralama sürümü; yoksa arama yapılamaz (EXC-01: varsayılan ağırlıkla sessizce devam edilmez). */
  private async activeRankingVersion(): Promise<number> {
    const row = await this.db
      .selectFrom('radar.ranking_version')
      .select('version')
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (!row) {
      this.logger.error({ event: 'radar.ranking_missing' });
      throw new ProblemException(Problems.serviceUnavailable(60));
    }
    return row.version;
  }

  private insertValues(
    principal: Principal,
    q: NormalizedQuery,
    origin: ResolvedOrigin,
    rankingVersion: number,
    out: EngineOutput,
    resultCount: number,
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
      relaxations: out.relaxations.length > 0 ? JSON.stringify(out.relaxations) : null,
      data_as_of: out.dataAsOf,
      request_id: requestId,
    };
  }
}
