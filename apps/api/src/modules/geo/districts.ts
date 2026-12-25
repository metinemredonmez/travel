// İç dosya: ilçe sözlüğü sorguları. Yalnız geo.v_district görünümünden okur (app_api temel tabloyu ve kaynak
// izini göremez). Koordinat parametresi olarak yalnız hücre merkezi gelir; ham konum veritabanına gitmez (İL-10).
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { escapeLike } from '../../platform/search-text.js';

/**
 * Kapsama yarıçapı. Sınır poligonu olmayan ilçede nokta, ilçe merkezine bu kadar yakınsa o ilçede sayılır;
 * poligonu olan ilçede poligon kesin karar verir (41 §6.6: MVP yalnız merkez noktasıyla çalışır).
 * Varsayım: Türkiye'nin tam ilçe listesiyle yerleşik alanların neredeyse tamamı 40 km içinde kalır.
 */
export const COVERAGE_RADIUS_M = 40_000;

/**
 * Yazım hatası eşiği (pg_trgm word_similarity). Varsayılan 0,6 kısa adlarda tek harf eksiğini kaçırır
 * ("sapnca" → Sapanca 0,57; "uskdar" → Üsküdar 0,50). Varsayım: gerçek ilçe listesiyle yeniden ayarlanır.
 */
export const FUZZY_MIN = 0.45;

export interface DistrictRow {
  id: string;
  district_name: string;
  province_name: string;
  lat: number;
  lon: number;
}

export interface DistrictCellRow extends DistrictRow {
  /** int8 metin. */
  centroid_cell_id: string;
}

/** Arama metnini name_search sütunuyla aynı kuralla katlar (0006: İ/I/ı → i, Türkçe harfler ASCII'ye). */
function fold(value: string) {
  return sql<string>`translate(lower(translate(${value}::text, 'İIı', 'iii')), 'çğöşüâîû', 'cgosuaiu')`;
}

@Injectable()
export class DistrictRepository {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /**
   * Ad araması (pg_trgm). Önce ilçe ya da il adı aranan metinle başlayanlar, sonra kelime benzerliği.
   * Alt dize eşleşmesi LIKE ile (joker karakterler kaçırılır); yazım hatası kelime benzerliğiyle (FUZZY_MIN).
   */
  async search(q: string, limit: number): Promise<DistrictRow[]> {
    const { rows } = await sql<DistrictRow>`
      WITH q AS (SELECT ${fold(q)} AS f, ${fold(escapeLike(q))} AS p)
      SELECT d.id, d.district_name, d.province_name, d.lat, d.lon
        FROM geo.v_district d, q
       WHERE d.name_search LIKE '%' || q.p || '%' ESCAPE '\\'
          OR ext.word_similarity(q.f, d.name_search) >= ${FUZZY_MIN}
       ORDER BY (d.name_search LIKE q.p || '%' ESCAPE '\\') DESC,
                ext.word_similarity(q.f, d.name_search) DESC,
                d.district_name, d.province_name, d.id
       LIMIT ${limit}`.execute(this.db);
    return rows;
  }

  async byId(id: string): Promise<DistrictCellRow | null> {
    const { rows } = await sql<DistrictCellRow>`
      SELECT d.id, d.district_name, d.province_name, d.lat, d.lon, d.centroid_cell_id::text AS centroid_cell_id
        FROM geo.v_district d WHERE d.id = ${id}::uuid`.execute(this.db);
    return rows[0] ?? null;
  }

  /** Hücre merkezini kapsayan ilçe; yoksa (kapsama dışı) `null`. */
  async locate(cellLat: number, cellLon: number): Promise<{ id: string; district_name: string } | null> {
    const { rows } = await sql<{ id: string; district_name: string }>`
      WITH p AS (SELECT ext.ST_SetSRID(ext.ST_MakePoint(${cellLon}::float8, ${cellLat}::float8), 4326)::ext.geography AS g)
      SELECT d.id, d.district_name
        FROM geo.v_district d, p
       WHERE (d.boundary IS NOT NULL AND ext.ST_Covers(d.boundary, p.g))
          OR (d.boundary IS NULL AND ext.ST_DWithin(d.centroid, p.g, ${COVERAGE_RADIUS_M}))
       ORDER BY (d.boundary IS NOT NULL) DESC, ext.ST_Distance(d.centroid, p.g), d.id
       LIMIT 1`.execute(this.db);
    return rows[0] ?? null;
  }

  async names(ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const { rows } = await sql<{ id: string; district_name: string }>`
      SELECT d.id, d.district_name FROM geo.v_district d WHERE d.id = ANY(${[...ids]}::uuid[])`.execute(this.db);
    return new Map(rows.map((r) => [r.id, r.district_name]));
  }
}
