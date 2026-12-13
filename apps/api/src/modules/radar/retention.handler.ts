// `radar-retention` (günlük 03:45; 41 §15, NFR-10). 30 günü geçen radar aramalarını siler. worker'ın tabloya
// yetkisi yoktur: migrator sahipli SECURITY DEFINER fonksiyon yalnız süresi geçen satırları, gruplar hâlinde
// siler ve sayıyı döner. Bir çalışma en çok MAX_BATCHES grup siler; kalanı sonraki çalışmaya kalır.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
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
    const removed = await this.run();
    if (removed > 0) this.logger.log({ event: 'retention.radar_search', removed });
  }

  async run(batch = RETENTION_BATCH, maxBatches = MAX_BATCHES): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const { rows } = await sql<{ n: number }>`SELECT radar.purge_expired_searches(${batch}::integer) AS n`.execute(this.db);
      const n = rows[0]?.n ?? 0;
      total += n;
      if (n < batch) break;
    }
    return total;
  }
}
