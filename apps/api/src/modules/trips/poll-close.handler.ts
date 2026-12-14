// `poll-close` (her dakika; GRP-06 AC4). Son tarihi gelen açık oylamaları sistem kapatmasıyla kapatır ve aynı
// transaction'da `poll.closed` olayını yazar; organizatör bildirimi olayın tüketicisi (NOT-01). worker'ın oylama
// tablolarına doğrudan yetkisi yoktur: migrator sahipli SECURITY DEFINER `trips.close_due_polls` yalnız süresi
// geçen açık oylamaları, kilitli olanları atlayarak, gruplar hâlinde kapatır ve kimlikleri döner.
// Planlanan gecikmeli iş yerine süpürme seçildi (43-api GRP-06 notu): son tarih değişince iptal edilecek iş yok,
// worker düşse de bir sonraki dakikada telafi edilir; API son tarihi geçen oylamayı zaten kapalı gösterir.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

export const POLL_CLOSE_BATCH = 200;
/** Tek çalışmada en fazla parti; kalan oylamalar bir sonraki dakikaya kalır. */
export const POLL_CLOSE_MAX_BATCHES = 20;

@Injectable()
export class PollCloseHandler implements JobHandler<'poll-close'>, OnModuleInit {
  readonly queue = 'poll-close' as const;

  private readonly logger = new Logger('PollClose');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly outbox: Outbox,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const closed = await this.run();
    if (closed > 0) this.logger.log({ event: 'poll.closed_by_deadline', closed });
  }

  async run(batch = POLL_CLOSE_BATCH, maxBatches = POLL_CLOSE_MAX_BATCHES): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const n = await this.db.transaction().execute(async (trx) => {
        const { rows } = await sql<{ poll_id: string; trip_id: string }>`
          SELECT poll_id, trip_id FROM trips.close_due_polls(${batch}::integer)`.execute(trx);
        for (const row of rows) {
          await this.outbox.add(trx, 'poll.closed', row.poll_id, { tripId: row.trip_id, pollId: row.poll_id, closedBy: 'system' });
        }
        return rows.length;
      });
      total += n;
      if (n < batch) break;
    }
    return total;
  }
}
