// `trip-purge` (günlük 03:50; ACC-05, PRD §6.5; 41 §15). Silme zamanı (`purge_after`) gelen planları siler: defter
// (transfer, harcama, pay, değişiklik kaydı), misafir oturumları ve giriş kodları, bildirimler, grup aramaları ve plan
// (üyeler, oylamalar, karar, program, liste CASCADE). worker'ın tablolara yetkisi yoktur: SECURITY DEFINER
// `trips.purge_due_trips` her çağrıda en çok BATCH plan siler, silme kaydını (`identity.deletion_request`) yazar.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

export const TRIP_PURGE_BATCH = 20;
const MAX_BATCHES = 10;

@Injectable()
export class TripPurgeHandler implements JobHandler<'trip-purge'>, OnModuleInit {
  readonly queue = 'trip-purge' as const;

  private readonly logger = new Logger('TripPurge');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const n = await this.run();
    if (n > 0) this.logger.log({ event: 'trips.purged', removed: n });
  }

  async run(batch = TRIP_PURGE_BATCH, maxBatches = MAX_BATCHES): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const { rows } = await sql<{ n: number }>`SELECT trips.purge_due_trips(${batch}::integer) AS n`.execute(this.db);
      const n = rows[0]?.n ?? 0;
      total += n;
      if (n < batch) break;
    }
    return total;
  }
}
