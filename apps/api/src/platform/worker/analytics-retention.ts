// `analytics-retention` (günlük 03:55; PLT-01, 41 §15). 13 aydan eski analitik olay satırlarını ve 25 aydan eski günlük
// sayaçları siler. worker'ın analitik tablolarına yetkisi yoktur: migrator sahipli SECURITY DEFINER fonksiyon yalnız
// süresi geçen satırları, gruplar hâlinde siler ve sayıyı döner. Bir çalışma en çok MAX_BATCHES grup siler.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../database.js';
import { DATABASE } from '../tokens.js';
import { databaseNow, recordRetentionRun } from './data-retention.js';
import { type JobHandler, JobRegistry } from './jobs.js';

export const ANALYTICS_RETENTION_BATCH = 1_000;
export const ANALYTICS_MAX_BATCHES = 50;

@Injectable()
export class AnalyticsRetentionHandler implements JobHandler<'analytics-retention'>, OnModuleInit {
  readonly queue = 'analytics-retention' as const;

  private readonly logger = new Logger('AnalyticsRetention');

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
      this.logger.log({ event: 'retention.analytics', removed });
      await recordRetentionRun(this.db, 'analytics', startedAt, removed, true);
    }
  }

  /** Bir grup, sayılan satırların (olay + sayaç) toplamı batch'ten azsa son grup sayılır. */
  async run(batch = ANALYTICS_RETENTION_BATCH, maxBatches = ANALYTICS_MAX_BATCHES): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const { rows } = await sql<{ n: number }>`SELECT platform.purge_analytics(${batch}::integer) AS n`.execute(this.db);
      const n = rows[0]?.n ?? 0;
      total += n;
      if (n < batch) break;
    }
    return total;
  }
}
