// `radar-retention` (günlük 03:45; 41 §15, NFR-10). 30 günü geçen radar aramalarını ve süresi geçen plan
// paylaşımlarını (PLC-06) siler. worker'ın tablolara yetkisi yoktur: migrator sahipli SECURITY DEFINER fonksiyonlar
// yalnız süresi geçen satırları, gruplar hâlinde siler ve sayıyı döner. Bir çalışma her tablo için en çok
// MAX_BATCHES grup siler; kalanı sonraki çalışmaya kalır.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { databaseNow, recordRetentionRun } from '../../platform/worker/data-retention.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

export const RETENTION_BATCH = 1_000;
export const MAX_BATCHES = 50;

@Injectable()
export class RadarRetentionHandler implements JobHandler<'radar-retention'>, OnModuleInit {
  readonly queue = 'radar-retention' as const;

  private readonly logger = new Logger('RadarRetention');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const startedAt = await databaseNow(this.db);
    const removed = await this.run();
    if (removed > 0) {
      this.logger.log({ event: 'retention.radar_search', removed });
      await recordRetentionRun(this.db, 'radar_search', startedAt, removed, true);
    }
    const sharesStartedAt = await databaseNow(this.db);
    const shares = await this.runShares();
    if (shares > 0) {
      this.logger.log({ event: 'retention.plan_share', removed: shares });
      await recordRetentionRun(this.db, 'plan_share', sharesStartedAt, shares, true);
    }
  }

  run(batch = RETENTION_BATCH, maxBatches = MAX_BATCHES): Promise<number> {
    return this.purge('searches', batch, maxBatches);
  }

  runShares(batch = RETENTION_BATCH, maxBatches = MAX_BATCHES): Promise<number> {
    return this.purge('shares', batch, maxBatches);
  }

  private async purge(what: 'searches' | 'shares', batch: number, maxBatches: number): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const { rows } =
        what === 'searches'
          ? await sql<{ n: number }>`SELECT radar.purge_expired_searches(${batch}::integer) AS n`.execute(this.db)
          : await sql<{ n: number }>`SELECT radar.purge_expired_shares(${batch}::integer) AS n`.execute(this.db);
      const n = rows[0]?.n ?? 0;
      total += n;
      if (n < batch) break;
    }
    return total;
  }
}
