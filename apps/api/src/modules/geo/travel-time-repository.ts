// İç dosya: sürüş süresi önbelleği ve rotalama veri sürümü (GEO-02; 41 §3.3, §6.4; 40 §10.2, §10.5).
// api ve worker ortak kullanır; yetkiler grants.sql'de (api SIU, worker SIUD; veri sürümü yalnız S).
// - Geçerli satır: `expires_at > now()` ve `routing_dataset` = etkin sürüm (41 §6.4).
// - Menzil alanı (geo.isochrone_cache, RAD-10) aynı kuralla: api SIU, worker SD.
// - Satır başka modülün tesis kimliğini taşır (yabancı anahtar yok); koordinat saklanmaz.
// - Önbellek dışarı toplu sunulmaz (40 §10.5, İL-11 [HUKUK-UZMAN]): okuma her zaman tek hücre + verilen tesisler.
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import type { Cell } from './cells.js';
import type { AreaCoordinates } from './valhalla.js';

/** Gerçek (motor) sonuçlarının saklama süresi (PRD §4.2 madde 6). */
export const TRAVEL_TTL_MS = 7 * 24 * 3600 * 1000;

export type StoredStatus = 'ok' | 'unreachable';

export interface StoredTravel {
  placeId: string;
  durationS: number | null;
  distanceM: number | null;
  status: StoredStatus;
}

export interface ActiveDataset {
  version: string;
  attribution: string;
}

export interface PrecomputeOrigin {
  /** int8 metin. */
  cellStored: string;
  districtId: string | null;
}

export interface PlacePoint {
  placeId: string;
  lat: number;
  lon: number;
}

@Injectable()
export class TravelTimeRepository {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /** Etkin veri sürümü; yoksa null (rotalama yaklaşık süreye düşer). */
  async activeDataset(): Promise<ActiveDataset | null> {
    const row = await this.db
      .selectFrom('geo.routing_dataset')
      .select(['version', 'attribution'])
      .where('activated_at', 'is not', null)
      .where('retired_at', 'is', null)
      .executeTakeFirst();
    return row ?? null;
  }

  /**
   * Çıkış hücresini kaydeder ya da `last_used_at`'i ilerletir. Yazma yükü için son kullanım bir saatten yeniyse
   * satır değişmez. `markUsed = false` (worker ön hesabı): yalnız eksikse eklenir, kullanım zamanı ilerlemez.
   */
  async touchCell(cell: Cell, districtId: string | null, markUsed = true): Promise<void> {
    const point = sql`ext.ST_SetSRID(ext.ST_MakePoint(${cell.lon}::float8, ${cell.lat}::float8), 4326)::ext.geography`;
    if (markUsed) {
      await sql`
        INSERT INTO geo.grid_cell (cell_id, center, district_id) VALUES (${cell.stored}::int8, ${point}, ${districtId}::uuid)
        ON CONFLICT (cell_id) DO UPDATE SET last_used_at = now(),
          district_id = coalesce(geo.grid_cell.district_id, EXCLUDED.district_id)
        WHERE geo.grid_cell.last_used_at < now() - interval '1 hour'`.execute(this.db);
    } else {
      await sql`
        INSERT INTO geo.grid_cell (cell_id, center, district_id) VALUES (${cell.stored}::int8, ${point}, ${districtId}::uuid)
        ON CONFLICT (cell_id) DO NOTHING`.execute(this.db);
    }
  }

  /** Hücre ve tesisler için geçerli satırlar. `minRemainingMs`: en az bu kadar daha geçerli olanlar (ön hesap). */
  async read(originStored: string, placeIds: string[], dataset: string, minRemainingMs = 0): Promise<Map<string, StoredTravel>> {
    const out = new Map<string, StoredTravel>();
    if (placeIds.length === 0) return out;
    const rows = await this.db
      .selectFrom('geo.travel_time_cache')
      .select(['place_id', 'duration_s', 'distance_m', 'status'])
      .where('origin_cell_id', '=', originStored)
      .where('profile', '=', 'auto')
      .where('place_id', '=', sql<string>`ANY(${placeIds}::uuid[])`)
      .where('routing_dataset', '=', dataset)
      .where('status', 'in', ['ok', 'unreachable'])
      .where('expires_at', '>', sql<Date>`now() + make_interval(secs => ${minRemainingMs / 1000})`)
      .execute();
    for (const r of rows) {
      out.set(r.place_id, {
        placeId: r.place_id,
        durationS: r.duration_s,
        distanceM: r.distance_m,
        status: r.status === 'ok' ? 'ok' : 'unreachable',
      });
    }
    return out;
  }

  /**
   * Motor sonuçlarını yazar (INSERT … ON CONFLICT DO UPDATE; 41 §6.4). Hücre satırı önceden olmalı (touchCell).
   * Yaklaşık süreler yazılmaz: hesabı ucuzdur ve motor dönünce hemen gerçek değer kullanılmalıdır.
   */
  async upsert(originStored: string, dataset: string, rows: StoredTravel[]): Promise<void> {
    if (rows.length === 0) return;
    await this.db
      .insertInto('geo.travel_time_cache')
      .values(
        rows.map((r) => ({
          origin_cell_id: originStored,
          place_id: r.placeId,
          routing_dataset: dataset,
          duration_s: r.durationS,
          distance_m: r.distanceM,
          status: r.status,
          expires_at: sql<Date>`now() + interval '7 days'`,
        })),
      )
      .onConflict((oc) =>
        oc.columns(['origin_cell_id', 'place_id', 'profile']).doUpdateSet({
          routing_dataset: (eb) => eb.ref('excluded.routing_dataset'),
          duration_s: (eb) => eb.ref('excluded.duration_s'),
          distance_m: (eb) => eb.ref('excluded.distance_m'),
          status: (eb) => eb.ref('excluded.status'),
          computed_at: sql<Date>`now()`,
          expires_at: (eb) => eb.ref('excluded.expires_at'),
        }),
      )
      .execute();
  }

  /** Menzil alanı (RAD-10): etkin sürümün geçerli satırı; yoksa null. */
  async readArea(originStored: string, minutes: number, dataset: string): Promise<AreaCoordinates | null> {
    const row = await this.db
      .selectFrom('geo.isochrone_cache')
      .select('area')
      .where('origin_cell_id', '=', originStored)
      .where('minutes', '=', minutes)
      .where('profile', '=', 'auto')
      .where('routing_dataset', '=', dataset)
      .where('expires_at', '>', sql<Date>`now()`)
      .executeTakeFirst();
    return (row?.area as AreaCoordinates | undefined) ?? null;
  }

  /** Motorun çizdiği alanı yazar. Hücre satırı önceden olmalı (touchCell). */
  async storeArea(originStored: string, minutes: number, dataset: string, area: AreaCoordinates): Promise<void> {
    await sql`
      INSERT INTO geo.isochrone_cache (origin_cell_id, minutes, routing_dataset, area, expires_at)
      VALUES (${originStored}::int8, ${minutes}::int2, ${dataset}, ${JSON.stringify(area)}::jsonb, now() + interval '7 days')
      ON CONFLICT (origin_cell_id, minutes, profile) DO UPDATE
        SET routing_dataset = EXCLUDED.routing_dataset, area = EXCLUDED.area, computed_at = now(), expires_at = EXCLUDED.expires_at`.execute(this.db);
  }

  // ---- worker ----

  /**
   * Ön hesap çıkışları (40 §10.2): İstanbul ilçe merkez hücreleri + son 30 günde kullanılan en yeni `limit` hücre.
   * Sıklık sayımı radar arama kaydıyla (RAD-B) gelir; o zamana kadar son kullanım sırası.
   */
  async precomputeOrigins(limit: number): Promise<PrecomputeOrigin[]> {
    const { rows } = await sql<{ cell: string; district_id: string | null }>`
      SELECT cell, district_id FROM (
        SELECT d.centroid_cell_id::text AS cell, d.id AS district_id, 0 AS grp, NULL::timestamptz AS used
          FROM geo.v_district d
         WHERE d.province_name = 'İstanbul' AND d.centroid_cell_id IS NOT NULL
        UNION ALL
        SELECT * FROM (
          SELECT g.cell_id::text, g.district_id, 1, g.last_used_at
            FROM geo.grid_cell g
           WHERE g.last_used_at > now() - interval '30 days'
           ORDER BY g.last_used_at DESC, g.cell_id
           LIMIT ${limit}) recent
      ) o
      ORDER BY grp, used DESC NULLS LAST, cell`.execute(this.db);
    const seen = new Set<string>();
    const out: PrecomputeOrigin[] = [];
    for (const r of rows) {
      if (seen.has(r.cell)) continue;
      seen.add(r.cell);
      out.push({ cellStored: r.cell, districtId: r.district_id });
    }
    return out;
  }

  /** Yayındaki konaklamaların noktası (ön hesap hedefleri). */
  async publishedAccommodations(limit: number): Promise<PlacePoint[]> {
    const rows = await this.db
      .selectFrom('catalog.v_published_place_point')
      .select(['place_id', 'lat', 'lon'])
      .where('category', '=', 'accommodation')
      .orderBy('place_id')
      .limit(limit)
      .execute();
    return rows.map((r) => ({ placeId: r.place_id, lat: r.lat, lon: r.lon }));
  }

  /** Saklama (41 §17 `retention.geo`): süresi geçen ve etkin olmayan sürüme ait süreler ve menzil alanları. */
  async purge(activeVersion: string | null): Promise<number> {
    let deleted = 0;
    for (const table of ['geo.travel_time_cache', 'geo.isochrone_cache'] as const) {
      const res = await this.db
        .deleteFrom(table)
        .where((eb) =>
          activeVersion === null
            ? eb('expires_at', '<=', sql<Date>`now()`)
            : eb.or([eb('expires_at', '<=', sql<Date>`now()`), eb('routing_dataset', '<>', activeVersion)]),
        )
        .executeTakeFirst();
      deleted += Number(res.numDeletedRows);
    }
    return deleted;
  }

  /**
   * Hücre saklaması (İL-10, veri en aza indirme): 30 gündür kullanılmayan ve süre satırı kalmamış hücre silinir.
   * Radar arama kaydının 30 günlük saklamasıyla (NFR-10) aynı ufuk; ön hesap da yalnız 30 günlük hücreleri kullanır.
   */
  async purgeCells(): Promise<number> {
    const res = await sql`
      DELETE FROM geo.grid_cell g
       WHERE g.last_used_at < now() - interval '30 days'
         AND NOT EXISTS (SELECT 1 FROM geo.travel_time_cache t WHERE t.origin_cell_id = g.cell_id)`.execute(this.db);
    return Number(res.numAffectedRows ?? 0n);
  }

  /** Tesis konumu değişti (41 §6.4): o tesisin bütün satırları. */
  async deletePlace(placeId: string): Promise<number> {
    const res = await this.db.deleteFrom('geo.travel_time_cache').where('place_id', '=', placeId).executeTakeFirst();
    return Number(res.numDeletedRows);
  }
}
