// Grup planının Radar kaynağı (GRP-01 AC1): "Grupla planla" ile açılan planın ilk plan ve tarih seçeneği ile
// organizatörün kısıtları. trips modülü Radar verisini yalnız bu arayüzden okur (40 §4.2: trips → radar).
// - Erişim kuralı plan ayrıntısıyla aynı (PLC-05): kullanıcı araması yalnız sahibine, anonim arama kimliği bilen
//   herkese. Süresi geçen arama, başkasının araması, olmayan plan ve yayından kalkan tesis aynı `null`'u döner;
//   çağıran bunu tek bir alan hatasına eşler (AZ-04).
// - Çıkış noktası (H3 r8 hücresi ve ilçe) yalnız aramanın sahibine kopyalanır: anonim aramanın konumu, plan
//   ayrıntısında olduğu gibi başkasına açılmaz (API-02). Bütçe, menzil, evcil hayvan ve his etiketleri anonim
//   aramanın okuma projeksiyonunda zaten görünür; onlar kopyalanır.
// - Plan özeti okuma anına göre yaşlandırılmış fiyatla kurulur (PLC-02 AC2): 90 günü geçen tutar özete girmez.
import { Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql, type Transaction } from 'kysely';
import type { Principal } from '../../platform/access.js';
import type { Database } from '../../platform/database.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { GeoOrigins } from '../geo/index.js';
import { localDate } from '../weather/index.js';
import { agePlanPrices } from './compose.js';
import { type PlanTimeline, timelineOf } from './poll-cards.js';
import { fromRow } from './searches.js';

export interface RadarPlanForTrip {
  planId: string;
  placeId: string;
  regionId: string;
  /** Aramanın zaman penceresinin İstanbul takvim günleri; ilk tarih seçeneği (31 Y-06). */
  window: { startDate: string; endDate: string };
  snapshot: Schemas['PlanSnapshot'];
  /** Planın zaman çizelgesi (GRP-10 AC2); seçenekle birlikte saklanır. */
  timeline: PlanTimeline;
  /** Yalnız aramanın sahibine; aksi `null`. */
  origin: { cellStored: string; districtId: string | null; districtName: string | null } | null;
  maxDriveMinutes: number | null;
  budget: { perPersonMaxKurus: string; mode: 'strict' | 'flexible' } | null;
  pets: { count: number; size: 'small' | 'medium' | 'large' | null };
  requiredTags: string[];
  preferredTags: string[];
}

const MAX_SNAPSHOT_DRIVE = 600;

@Injectable()
export class RadarTripSources {
  constructor(
    private readonly catalog: CatalogRadarReads,
    private readonly geo: GeoOrigins,
  ) {}

  /** `trx` aktör bağlamı kurulmuş transaction'dır (satır politikası aramayı aktöre göre süzer). */
  async planForTrip(
    trx: Transaction<Database>,
    principal: Principal,
    searchId: string,
    planId: string,
    now: number,
  ): Promise<RadarPlanForTrip | null> {
    if (!UUID_V7_PATTERN.test(searchId) || !UUID_V7_PATTERN.test(planId)) return null;
    const search = await trx
      .selectFrom('radar.radar_search')
      .select([
        'id',
        'actor_kind',
        'user_id',
        'source',
        'origin_cell_id',
        'origin_district_id',
        'max_drive_minutes',
        'budget_pp_max_kurus',
        'budget_mode',
        'pets_count',
        'pets_size',
        'vibe_tags',
        sql<Date>`lower(time_window)`.as('window_start'),
        sql<Date>`upper(time_window)`.as('window_end'),
      ])
      .where('id', '=', searchId)
      .where('expires_at', '>', sql<Date>`now()`)
      .executeTakeFirst();
    if (!search) return null;
    // Grup araması yeni plana kaynak olamaz: bütçe grubun en düşük sınırıdır, açana kopyalanmaz (GRP-05 AC2).
    if (search.source === 'group') return null;
    const owner = search.actor_kind === 'user' && principal.kind === 'user' && search.user_id === principal.userId;
    // İkinci bariyer: politika satırı döndürse bile sahibi olmayan kullanıcı kaydı kullanılamaz (AZ-02).
    if (search.actor_kind !== 'anonymous' && !owner) return null;

    const stored = await trx
      .selectFrom('radar.plan_suggestion')
      .select(['id', 'rank', 'place_id', 'region_id', 'score', 'score_components', 'reasons', 'weather_summary', 'plan'])
      .where('search_id', '=', search.id)
      .where('id', '=', planId)
      .executeTakeFirst();
    if (!stored) return null;
    const listed = await this.catalog.publishedPlaceIds([stored.place_id]);
    if (!listed.has(stored.place_id)) return null;
    const plan = agePlanPrices(fromRow(stored, true), now);

    let origin: RadarPlanForTrip['origin'] = null;
    if (owner && search.origin_cell_id !== null) {
      const [described] = await this.geo.describe([
        { cellStored: search.origin_cell_id, districtId: search.origin_district_id },
      ]);
      origin = {
        cellStored: search.origin_cell_id,
        districtId: search.origin_district_id,
        districtName: described?.districtName ?? null,
      };
    }
    const vibe = (search.vibe_tags ?? []) as { tag: string; required: boolean }[];
    return {
      planId: stored.id,
      placeId: stored.place_id,
      regionId: stored.region_id,
      window: {
        startDate: localDate(search.window_start.getTime()),
        endDate: localDate(search.window_end.getTime() - 1),
      },
      snapshot: snapshotOf(plan, stored.place_id),
      timeline: timelineOf(stored.plan, search.window_start),
      origin,
      maxDriveMinutes: search.max_drive_minutes,
      budget:
        search.budget_mode !== null && search.budget_pp_max_kurus !== null
          ? { perPersonMaxKurus: search.budget_pp_max_kurus, mode: search.budget_mode }
          : null,
      pets: { count: search.pets_count, size: search.pets_size },
      requiredTags: vibe.filter((v) => v.required).map((v) => v.tag),
      preferredTags: vibe.filter((v) => !v.required).map((v) => v.tag),
    };
  }
}

/** Oylama kartı özeti (43-openapi PlanSnapshot; GRP-07 AC3): ad, belge no, kişi başı tahmin, yol, hava. */
function snapshotOf(plan: Schemas['PlanSuggestion'], placeId: string): Schemas['PlanSnapshot'] {
  const cards = [plan.accommodation?.place, ...plan.activities.map((a) => a.place), ...plan.food.map((f) => f.place)];
  const card = cards.find((c) => c?.id === placeId) ?? plan.accommodation?.place ?? plan.activities[0]?.place;
  const drive = plan.travel.driveMinutes;
  return {
    placeId,
    placeName: card?.name ?? plan.region.name,
    licenseNumber: card?.license?.licenseNumber ?? null,
    perPerson: plan.cost.perPerson,
    longestDriveMinutes: typeof drive === 'number' ? Math.min(Math.max(drive, 0), MAX_SNAPSHOT_DRIVE) : null,
    weather: plan.weather,
  };
}
