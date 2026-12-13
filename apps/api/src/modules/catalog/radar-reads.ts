// Radar'ın katalog okuma arayüzü (40 §4.2: radar → catalog yalnız yayınlanmış okuma). Yalnız yayın görünümleri;
// taslak, gizli bölge ve kullanımdan kalkmış etiket görünmez (AZ-02 veri katmanında ikinci bariyer).
import { Inject, Injectable } from '@nestjs/common';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';

export interface PublishedRegion {
  id: string;
  name: string;
}

@Injectable()
export class CatalogRadarReads {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /** Verilen kimliklerden yayımlanmış (etkin) bölgeler; girdi sırası korunmaz, ada göre sıralı. */
  async publishedRegions(ids: readonly string[]): Promise<PublishedRegion[]> {
    if (ids.length === 0) return [];
    return this.db
      .selectFrom('catalog.v_published_region')
      .select(['id', 'name'])
      .where('id', 'in', [...ids])
      .orderBy('name')
      .orderBy('id')
      .execute();
  }

  /** Yayındaki his etiketi sözlüğünün kodları (PRD Ek A.5). */
  async publishedTagCodes(): Promise<Set<string>> {
    const rows = await this.db.selectFrom('catalog.v_published_tag').select('code').execute();
    return new Set(rows.map((r) => r.code));
  }
}
