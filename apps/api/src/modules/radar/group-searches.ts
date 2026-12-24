// Grup radarı araması (GRP-05 AC3–AC7; 43-openapi runGroupRadar; 40 §6.1). Plan kapsamı, rol ve durum kapısı,
// katılımcıların ve tarih seçeneğinin okunması trips modülündedir (TripGroupRadar); bu sınıf sorguyu kurar, motoru
// çalıştırır ve aramayı kaydeder.
// - Kayıt aktörün gerçek bağlamıyla (kullanıcı ya da misafir) ve planına yazılır; satır politikası aynı koşulu
//   denetler (0021). Bu arada plandan ayrılan üyenin kaydı politikadan geçmez: 404.
// - Sonuç önbelleği yok (üye kısıtları kişisel veri; 40 §6.1); süre ve hava önbellekleri ortak.
// - Yanıtta çıkış noktası, üye kimliği ve bütçe tutarı yok (AC2, API-02); grup özeti yalnız sayılar ve kip.
// - Gevşetme önerisi üretilmez: menzil ve bütçe üyelerin kendi kısıtıdır, aramayı açan değiştiremez (Varsayım).
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import type { Db } from '../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { RuntimeSettings } from '../../platform/runtime-settings.js';
import { DATABASE } from '../../platform/tokens.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { type EngineInput, RADAR_ENGINE, type RadarEngine } from './engine.js';
import { buildGroupQuery, type GroupRadarRequest } from './group-query.js';
import { RankingVersions } from './ranking-versions.js';
import { planRow, type SearchRecord, view } from './searches.js';

/** Satır politikası reddi (PostgreSQL `insufficient_privilege` / RLS ihlali). */
function isPolicyViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '42501';
}

@Injectable()
export class GroupRadarSearches {
  private readonly logger = new Logger('GroupRadar');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly catalog: CatalogRadarReads,
    @Inject(RADAR_ENGINE) private readonly engine: RadarEngine,
    private readonly rankings: RankingVersions,
    private readonly settings: RuntimeSettings,
  ) {}

  async run(principal: Principal, req: GroupRadarRequest, requestId: string): Promise<Schemas['RadarSearch']> {
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.notFound());
    const built = buildGroupQuery(req, Date.now(), (await this.settings.get('radar.result_limits')).defaultLimit);
    const errors: FieldError[] = built.ok ? [] : [...built.errors];
    const tags = req.vibe?.tags ?? [];
    if (tags.length > 0) {
      const vocabulary = await this.catalog.publishedTagCodes();
      tags.forEach((t, i) => {
        if (!vocabulary.has(t.tag)) errors.push({ pointer: `/vibe/tags/${i}/tag`, code: 'reference_not_found', detail: 'Etiket sözlükte yok.' });
      });
    }
    if (!built.ok || errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    const { query, group, summary } = built;

    const ranking = await this.rankings.active();
    const engineInput: EngineInput = { query, origin: null, group, resultLimit: query.limit, ranking };
    const out = await this.engine.run(engineInput);
    const plans = out.plans.slice(0, query.limit);

    const row = await withActor(this.db, principal, async (trx) => {
      const search = await trx
        .insertInto('radar.radar_search')
        .values({
          actor_kind: principal.kind === 'user' ? 'user' : 'guest',
          user_id: principal.kind === 'user' ? principal.userId : null,
          trip_id: req.tripId,
          source: 'group',
          origin_cell_id: null,
          origin_district_id: null,
          time_window: sql<string>`tstzrange(${new Date(query.window.start)}::timestamptz, ${new Date(query.window.end)}::timestamptz, '[)')`,
          stay_type: query.stay?.type ?? null,
          stay_nights: query.stay ? query.stay.nights : null,
          max_drive_minutes: query.maxDriveMinutes,
          adults: query.party.adults,
          children: query.party.children,
          pets_count: query.party.pets.count,
          pets_size: query.party.pets.size,
          budget_pp_max_kurus: query.budget ? String(query.budget.perPersonMaxKurus) : null,
          budget_mode: query.budget?.mode ?? null,
          accommodation_types: query.stay?.accommodationTypes ?? [],
          vibe_tags: JSON.stringify(query.vibe),
          region_ids: query.regionIds,
          result_limit: query.limit,
          ranking_version: ranking.version,
          weather_status: out.weatherStatus,
          forecast_issued_at: out.forecastIssuedAt,
          routing_status: out.routingStatus,
          in_coverage: out.coverage.inCoverage,
          coverage_region_ids: out.coverage.regions.map((r) => r.id),
          candidate_count: out.candidateCount,
          result_count: plans.length,
          relaxations: null,
          data_as_of: out.dataAsOf,
          request_id: requestId,
          group_summary: JSON.stringify(summary),
        })
        .returning(['id', 'created_at', 'expires_at'])
        .executeTakeFirstOrThrow();
      if (plans.length > 0) {
        await trx
          .insertInto('radar.plan_suggestion')
          .values(plans.map((p) => planRow(search.id, p)))
          .execute();
      }
      return search;
    }).catch((err: unknown) => {
      if (isPolicyViolation(err)) throw new ProblemException(Problems.notFound());
      throw err;
    });
    // Sayaç olayı: kişisel veri, hücre, plan ve üye kimliği yok.
    this.logger.log({
      event: 'radar.group_search.completed',
      members: summary.memberCount,
      constrained: summary.memberCount - summary.unconstrainedCount,
      candidates: out.candidateCount,
      results: plans.length,
      fitsAll: plans.every((p) => p.suggestion.memberFit?.fitsAll === true),
      weatherStatus: out.weatherStatus,
      routingStatus: out.routingStatus,
    });
    const record: SearchRecord = {
      id: row.id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      resultCap: null,
      query,
      rankingVersion: ranking.version,
      weatherStatus: out.weatherStatus,
      forecastIssuedAt: out.forecastIssuedAt,
      routingStatus: out.routingStatus,
      inCoverage: out.coverage.inCoverage,
      tripId: req.tripId,
      groupSummary: summary,
    };
    return view(
      record,
      null,
      out.coverage.regions,
      plans.map((p) => p.suggestion),
      [],
    );
  }
}
