// Sıralama sürümlerinin okunması (41 radar.ranking_version; PRD §4.3; RAD-08 AC2).
// - Arama etkin sürümle yapılır. Sürüm yoksa ya da biçimi bozuksa 503: varsayılan ağırlıkla sessizce devam edilmez
//   (EXC-01). Ağırlıklar ve parametreler her istekte okunur; yönetici onayıyla değişir.
// - Herkese açık görünüm ("Nasıl sıralıyoruz?") yalnız etkin ve emekli sürümleri gösterir. Taslak görünmez:
//   onaylanmamış ağırlık yayımlanmaz. Yönetici kimlikleri ve gerekçe metni yanıta girmez (API-02).
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { parseRanking, type Ranking } from '../../platform/ranking.js';

export interface PublishedRanking {
  ranking: Ranking;
  activeFrom: Date;
}

const COLUMNS = ['version', 'w_vibe', 'w_weather', 'w_budget', 'w_drive', 'w_freshness', 'w_diversity', 'params'] as const;

@Injectable()
export class RankingVersions {
  private readonly logger = new Logger('RankingVersions');

  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /** Etkin sürüm; yoksa ya da bozuksa 503. */
  async active(): Promise<Ranking> {
    const found = await this.published(null);
    if (!found) {
      this.logger.error({ event: 'radar.ranking_missing' });
      throw new ProblemException(Problems.serviceUnavailable(60));
    }
    return found.ranking;
  }

  /**
   * `version` null ise etkin sürüm. Bulunamayan ya da taslak sürüm null. Kayıtlı sürümün biçimi bozuksa 503: veri
   * bütünlüğü hatasıdır, yanıt üretilmez.
   */
  async published(version: number | null): Promise<PublishedRanking | null> {
    let query = this.db.selectFrom('radar.ranking_version').select([...COLUMNS, 'status', 'activated_at']);
    query = version === null ? query.where('status', '=', 'active') : query.where('version', '=', version).where('status', 'in', ['active', 'retired']);
    const row = await query.executeTakeFirst();
    if (!row || row.activated_at === null) return null;
    const ranking = parseRanking(row);
    if (!ranking) {
      this.logger.error({ event: 'radar.ranking_invalid', version: row.version });
      throw new ProblemException(Problems.serviceUnavailable(60));
    }
    return { ranking, activeFrom: row.activated_at };
  }
}
