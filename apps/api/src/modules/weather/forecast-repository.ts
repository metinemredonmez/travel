// weather.forecast_cache okuma/yazma (41 §3.4) ve tesis → hava hücresi eşlemesi (catalog.v_published_place_cell;
// 40 §4.2: başka modülün yalnız yayın görünümü okunur). api ve worker ortak kullanır; yetkiler grants.sql'de.
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import {
  completeness,
  FRESH_MS,
  type Forecast,
  fromRows,
  KEEP_MS,
  OPEN_METEO_ATTRIBUTION,
  toRow,
  type WeatherCell,
} from './forecast.js';

export interface StoredForecast {
  forecast: Forecast;
  expiresAt: Date;
}

@Injectable()
export class ForecastRepository {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /** Yayındaki tesisin hücresi; yayında olmayan ya da olmayan tesis için null. */
  async cellOfPlace(placeId: string): Promise<WeatherCell | null> {
    const row = await this.db
      .selectFrom('catalog.v_published_place_cell')
      .select(['lat_e1', 'lon_e1'])
      .where('place_id', '=', placeId)
      .executeTakeFirst();
    return row ? { latE1: row.lat_e1, lonE1: row.lon_e1 } : null;
  }

  /** Yayındaki tesis deniz kenarında mı (doğrulanmış "deniz kenarı" etiketi ya da denize en çok 1 km); deniz bölümü yalnız böyle tesiste (WX-03). */
  async isSeaside(placeId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('catalog.v_published_place_tag')
      .select('place_id')
      .where('place_id', '=', placeId)
      .where('tag_code', '=', 'seaside')
      .executeTakeFirst();
    if (row !== undefined) return true;
    const near = await this.db
      .selectFrom('catalog.v_published_place')
      .select('id')
      .where('id', '=', placeId)
      .where('water_body', '=', 'sea')
      .where('distance_to_water_m', '<=', 1_000)
      .executeTakeFirst();
    return near !== undefined;
  }

  /** Ön ısıtma girdisi: yayındaki tesislerin farklı hücreleri. */
  async publishedCells(limit: number): Promise<WeatherCell[]> {
    const rows = await this.db
      .selectFrom('catalog.v_published_place_cell')
      .select(['lat_e1', 'lon_e1'])
      .distinct()
      .orderBy('lat_e1')
      .orderBy('lon_e1')
      .limit(limit)
      .execute();
    return rows.map((r) => ({ latE1: r.lat_e1, lonE1: r.lon_e1 }));
  }

  async read(cell: WeatherCell): Promise<StoredForecast | null> {
    const row = await this.db
      .selectFrom('weather.forecast_cache')
      .select(['model', 'fetched_at', 'expires_at', 'hourly'])
      .where('lat_e1', '=', cell.latE1)
      .where('lon_e1', '=', cell.lonE1)
      .where('provider', '=', 'open_meteo')
      .executeTakeFirst();
    if (!row) return null;
    const hours = fromRows(row.hourly);
    // Bozuk satır kullanılmaz; bir sonraki başarılı çağrı üzerine yazar.
    if (hours === null) return null;
    return {
      forecast: { cell, provider: 'open_meteo', model: row.model ?? 'unknown', fetchedAt: row.fetched_at, hours },
      expiresAt: row.expires_at,
    };
  }

  /** Son `withinMs` içinde alınmış hücreler (ön ısıtmada yeniden çağrılmaz). */
  async recentlyFetched(withinMs: number): Promise<Set<string>> {
    const rows = await this.db
      .selectFrom('weather.forecast_cache')
      .select(['lat_e1', 'lon_e1'])
      .where('provider', '=', 'open_meteo')
      .where('fetched_at', '>', new Date(Date.now() - withinMs))
      .execute();
    return new Set(rows.map((r) => `${r.lat_e1}:${r.lon_e1}`));
  }

  /** Son tahmin üzerine yazılır; daha yeni bir tahmini eskisi ezemez (api ile worker yarışı). */
  async upsert(f: Forecast): Promise<void> {
    const first = f.hours[0];
    const last = f.hours.at(-1);
    if (!first || !last) return;
    const hourly = JSON.stringify(f.hours.map(toRow));
    await sql`
      INSERT INTO weather.forecast_cache
        (lat_e1, lon_e1, provider, model, fetched_at, expires_at, forecast_start, forecast_end, hourly, daily, status, attribution)
      VALUES (${f.cell.latE1}, ${f.cell.lonE1}, ${f.provider}, ${f.model}, ${f.fetchedAt},
              ${new Date(f.fetchedAt.getTime() + FRESH_MS)}, ${new Date(first.t)}, ${new Date(last.t + 3_600_000)},
              ${hourly}::jsonb, NULL, ${completeness(f.hours)}, ${OPEN_METEO_ATTRIBUTION})
      ON CONFLICT (lat_e1, lon_e1, provider) DO UPDATE
        SET model = EXCLUDED.model, fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at,
            forecast_start = EXCLUDED.forecast_start, forecast_end = EXCLUDED.forecast_end, hourly = EXCLUDED.hourly,
            daily = EXCLUDED.daily, status = EXCLUDED.status, attribution = EXCLUDED.attribution
      WHERE weather.forecast_cache.fetched_at < EXCLUDED.fetched_at`.execute(this.db);
  }

  /** Saklama (41 §17; 40 §11.1): 48 saatten eski hücre satırı ve süresi geçen yedek sağlayıcı satırı. */
  async purge(): Promise<number> {
    const res = await this.db
      .deleteFrom('weather.forecast_cache')
      .where((eb) =>
        eb.or([
          eb('fetched_at', '<', new Date(Date.now() - KEEP_MS)),
          eb.and([eb('provider', '=', 'openweather'), eb('expires_at', '<', new Date())]),
        ]),
      )
      .executeTakeFirst();
    return Number(res.numDeletedRows);
  }
}
