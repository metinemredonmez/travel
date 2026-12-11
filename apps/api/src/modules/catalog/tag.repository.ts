// İç dosya: başka modüller içe aktaramaz (yalnız modules/catalog/index.ts açıktır).
import { Inject, Injectable } from '@nestjs/common';
import type { TagDictionary } from '@travel/contract';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';

@Injectable()
export class TagRepository {
  private readonly db: Db;

  constructor(@Inject(DATABASE) db: Db) {
    this.db = db;
  }

  async publishedDictionary(): Promise<TagDictionary | null> {
    const rows = await this.db
      .selectFrom('catalog.v_published_tag')
      .select(['code', 'tag_group', 'label_tr', 'vocabulary_version'])
      .orderBy('sort_order')
      .execute();
    const first = rows[0];
    if (first === undefined) return null;
    return {
      version: first.vocabulary_version,
      items: rows.map((r) => ({
        code: r.code as TagDictionary['items'][number]['code'],
        label: r.label_tr,
        group: r.tag_group as TagDictionary['items'][number]['group'],
      })),
    };
  }
}
