// `partition-maintenance` (günlük 03:15; 41 §14.4, §16.2). Aylık bölümlü tablolarda bu ay ve önümüzdeki 3 ayın
// bölümünü açar. DDL yetkisi worker rolüne verilmez: migrator sahipli SECURITY DEFINER fonksiyon yalnız izinli
// tablolarda (denetim kaydı, güvenlik olayı, dış tıklama) çalışır. İdempotenttir; var olan bölüme dokunmaz.
// Saklama süresi dolan bölümleri `data-retention` işi düşürür (`platform.drop_expired_partitions`, migration 0057).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../database.js';
import { DATABASE } from '../tokens.js';
import { type JobHandler, JobRegistry } from './jobs.js';

export const MONTHS_AHEAD = 3;

@Injectable()
export class PartitionMaintenanceHandler implements JobHandler<'partition-maintenance'>, OnModuleInit {
  readonly queue = 'partition-maintenance' as const;

  private readonly logger = new Logger('PartitionMaintenance');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const created = await this.run();
    if (created > 0) this.logger.log({ event: 'partition.created', count: created });
  }

  async run(): Promise<number> {
    const { rows } = await sql<{ n: number }>`SELECT platform.ensure_monthly_partitions(${MONTHS_AHEAD}) AS n`.execute(this.db);
    return rows[0]?.n ?? 0;
  }
}
