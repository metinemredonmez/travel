// Çıkış noktası çözümleme (GEO-01; PRD RAD-02 AC2, İL-10; 40 §4.1 `cells.fromPoint`, ADR-010).
// Girdi nokta ya da ilçe; çıktı her zaman H3 çözünürlük 8 hücresi ve merkezi ("yuvarlanmış nokta").
// - Ham koordinat yalnız bu fonksiyonun yerel değişkenindedir: hücreye çevrilir, sonra kullanılmaz. Veritabanına,
//   loga ve yanıta yalnız hücre ve hücre merkezi gider.
// - Kapsama: hücre merkezi bir ilçenin sınırında ya da (sınırı olmayan ilçede) merkezine yakın olmalı.
//   Kapsama dışı nokta 422 `origin_outside_tr` olur (çağıran eşler).
import { Injectable } from '@nestjs/common';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { cellFromPoint, cellFromStored } from './cells.js';
import { DistrictRepository } from './districts.js';

export interface ResolvedOrigin {
  /** 15 haneli onaltılık H3 r8 (43-openapi RoundedOrigin.cellId). */
  cellId: string;
  /** Saklama biçimi: `bigint` ondalık metni. */
  cellStored: string;
  lat: number;
  lon: number;
  districtId: string | null;
  districtName: string | null;
}

export type OriginResult =
  | { ok: true; origin: ResolvedOrigin }
  | { ok: false; reason: 'outside_coverage' | 'district_not_found' };

@Injectable()
export class GeoOrigins {
  constructor(private readonly districts: DistrictRepository) {}

  async fromPoint(lat: number, lon: number): Promise<OriginResult> {
    const cell = cellFromPoint(lat, lon);
    if (!cell) return { ok: false, reason: 'outside_coverage' };
    const district = await this.districts.locate(cell.lat, cell.lon);
    if (!district) return { ok: false, reason: 'outside_coverage' };
    return {
      ok: true,
      origin: { cellId: cell.id, cellStored: cell.stored, lat: cell.lat, lon: cell.lon, districtId: district.id, districtName: district.district_name },
    };
  }

  /** İlçe adından çıkış noktası: ilçe merkezinin hücresi. */
  async fromDistrict(districtId: string): Promise<OriginResult> {
    if (!UUID_V7_PATTERN.test(districtId)) return { ok: false, reason: 'district_not_found' };
    const district = await this.districts.byId(districtId);
    if (!district) return { ok: false, reason: 'district_not_found' };
    const cell = cellFromStored(district.centroid_cell_id);
    return {
      ok: true,
      origin: { cellId: cell.id, cellStored: cell.stored, lat: cell.lat, lon: cell.lon, districtId: district.id, districtName: district.district_name },
    };
  }

  /** Saklanmış hücreleri yanıta çevirir (ilçe adları tek sorguda). */
  async describe(items: readonly { cellStored: string; districtId: string | null }[]): Promise<ResolvedOrigin[]> {
    const ids = [...new Set(items.map((i) => i.districtId).filter((id): id is string => id !== null))];
    const names = await this.districts.names(ids);
    return items.map((i) => {
      const cell = cellFromStored(i.cellStored);
      const districtName = i.districtId === null ? null : (names.get(i.districtId) ?? null);
      return { cellId: cell.id, cellStored: cell.stored, lat: cell.lat, lon: cell.lon, districtId: i.districtId, districtName };
    });
  }
}
