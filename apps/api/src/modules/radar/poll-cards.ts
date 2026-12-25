// Plan oylaması seçenek kartı (GRP-07 AC1, AC2, AC5; 43-openapi createPoll, addPollOption). trips modülü plan ve
// tesis seçeneğinin anlık görüntüsünü yalnız bu arayüzden alır (40 §4.2: trips → radar).
// - Plan seçeneğinin kaynağı isteyenin okuyabildiği bir arama olmalı (AZ-04): kendi kullanıcı araması, anonim arama
//   ya da bu planın grup araması. Başka planın grup araması, süresi geçen arama, olmayan plan ve yayından kalkan
//   tesis aynı null'u döner; çağıran bunu tek alan hatasına eşler.
// - Kart, kaynağı ne olursa olsun grubun katılımcılarıyla yeniden hesaplanır: kaynak planın tutarı ve yolu aramayı
//   yapanın kişi sayısına ve çıkışına göredir, kopyalanmaz. Seçenekler böylece aynı ölçüyle karşılaştırılır.
// - Uyarı yalnız sayı taşır; üye kimliği, bütçe tutarı ve çıkış noktası yanıta girmez (API-02).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql, type Transaction } from 'kysely';
import type { Principal } from '../../platform/access.js';
import type { Database } from '../../platform/database.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { localDate } from '../weather/index.js';
import { type AlternativesInput, type PlaceConflict, type PlaceEvaluation, type PlaceEvaluationInput, RADAR_ENGINE, type RadarEngine } from './engine.js';

export type PollCardInput = PlaceEvaluationInput;

/**
 * Radar planının zaman çizelgesi ve aramanın ilk günü (GRP-10 AC2). Seçenek eklenirken saklanır; arama 30 günde
 * silindiği için karar anında yeniden okunmaz. Karardan aktarım günleri `baseDate`'e göre kaydırır.
 */
export interface PlanTimeline {
  baseDate: string;
  entries: Schemas['TimelineEntry'][];
}

const MAX_TIMELINE_ENTRIES = 40;

/** Kayıtlı plan gövdesinden zaman çizelgesi; biçimi tutmuyorsa boş. */
export function timelineOf(plan: unknown, windowStart: Date): PlanTimeline {
  const raw = (plan as { timeline?: unknown } | null)?.timeline;
  const entries = Array.isArray(raw) ? (raw as Schemas['TimelineEntry'][]).slice(0, MAX_TIMELINE_ENTRIES) : [];
  return { baseDate: localDate(windowStart.getTime()), entries };
}
export type PollOptionWarning = Schemas['PollOptionWarning'];

export interface PollCard {
  snapshot: Schemas['PlanSnapshot'];
  warnings: PollOptionWarning[];
}

/** Uyarının ekrandaki metni (GRP-07 AC5 örneği: "Köpek kabul etmiyor: 1 üye"). */
export function warningMessage(c: PlaceConflict, tagLabel: string | null): string {
  const n = c.memberCount ?? 0;
  switch (c.code) {
    case 'pets':
      return `Evcil hayvanı kabul etmiyor: ${n} üye`;
    case 'tag':
      return `"${tagLabel ?? c.tag ?? 'etiket'}" şartı karşılanmıyor: ${n} üye`;
    case 'range':
      return `Menzil dışında: ${n} üye`;
    case 'budget':
      return `Sıkı bütçeyi aşıyor: ${n} üye`;
    case 'closed':
      return 'Seçili tarihlerde kapalı';
    case 'capacity':
      return 'Grup ünitelere sığmıyor';
  }
}

@Injectable()
export class RadarPollCards {
  constructor(
    @Inject(RADAR_ENGINE) private readonly engine: RadarEngine,
    private readonly catalog: CatalogRadarReads,
  ) {}

  /**
   * Plan seçeneğinin tesisi. `trx` aktör bağlamı kurulmuş transaction'dır; satır politikası aramayı aktöre göre
   * süzer, burada ikinci bariyer olarak kaynak ve sahiplik yeniden denetlenir (AZ-02).
   */
  async planPlace(
    trx: Transaction<Database>,
    principal: Principal,
    tripId: string,
    searchId: string,
    planId: string,
  ): Promise<{ placeId: string; planId: string; timeline: PlanTimeline } | null> {
    if (!UUID_V7_PATTERN.test(searchId) || !UUID_V7_PATTERN.test(planId)) return null;
    const search = await trx
      .selectFrom('radar.radar_search')
      .select(['id', 'actor_kind', 'user_id', 'source', 'trip_id', sql<Date>`lower(time_window)`.as('window_start')])
      .where('id', '=', searchId)
      .where('expires_at', '>', sql<Date>`now()`)
      .executeTakeFirst();
    if (!search) return null;
    if (search.source === 'group') {
      if (search.trip_id !== tripId) return null;
    } else if (search.actor_kind !== 'anonymous') {
      const owner = search.actor_kind === 'user' && principal.kind === 'user' && search.user_id === principal.userId;
      if (!owner) return null;
    }
    const plan = await trx
      .selectFrom('radar.plan_suggestion')
      .select(['id', 'place_id', 'plan'])
      .where('search_id', '=', search.id)
      .where('id', '=', planId)
      .executeTakeFirst();
    if (!plan) return null;
    return { placeId: plan.place_id, planId: plan.id, timeline: timelineOf(plan.plan, search.window_start) };
  }

  /** Grubun katılımcılarıyla kart; tesis yayında değilse ya da kartı kurulamıyorsa null. */
  async card(input: PollCardInput): Promise<PollCard | null> {
    const e = await this.engine.evaluatePlace(input);
    return e ? this.toCard(e) : null;
  }

  /** B planı seçenekleri (GRP-15): karardaki tesisin yerine aynı günler için en çok `limit` tesis, kartlarıyla. */
  async alternatives(input: AlternativesInput): Promise<(PollCard & { distanceKm: number })[]> {
    const found = await this.engine.alternatives(input);
    return Promise.all(found.map(async (a) => ({ ...(await this.toCard(a.evaluation)), distanceKm: a.distanceKm })));
  }

  private async toCard(e: PlaceEvaluation): Promise<PollCard> {
    const labels = e.conflicts.some((c) => c.code === 'tag') ? await this.catalog.tagLabels() : new Map<string, string>();
    return {
      snapshot: {
        placeId: e.placeId,
        placeName: e.placeName,
        districtName: e.districtName,
        licenseNumber: e.licenseNumber,
        perPerson: e.perPerson,
        longestDriveMinutes: e.longestDriveMinutes,
        weather: e.weather,
      },
      warnings: e.conflicts.map((c) => ({
        code: c.code,
        tag: c.tag,
        memberCount: c.memberCount,
        message: warningMessage(c, c.tag === null ? null : (labels.get(c.tag) ?? null)),
      })),
    };
  }
}
