// `poll-reminder` (5 dakikada bir; NOT-J; PRD §11 "Oylama açıldı / son 24 saat"; 40 §12.2). Son tarihine 24 saatten az
// kalmış açık oylamalar için `poll.closing_soon` olayını yazar; alıcılar (o anda oy vermemiş üyeler) bildirim işinde
// hesaplanır. worker'ın oylama tablolarına doğrudan yetkisi yoktur: migrator sahipli `trips.due_poll_reminders` oylamayı
// bir kez seçer ve kaydeder; olay aynı transaction'da. Planlanan gecikmeli iş yerine süpürme (son tarih değişince iptal
// edilecek iş yok). Açılış bildirimiyle üst üste binmesin diye yalnız en az 36 saat açık kalacak oylamalar.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

const BATCH = 200;
const MAX_BATCHES = 20;

@Injectable()
export class PollReminderHandler implements JobHandler<'poll-reminder'>, OnModuleInit {
  readonly queue = 'poll-reminder' as const;

  private readonly logger = new Logger('PollReminder');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly outbox: Outbox,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const n = await this.run();
    if (n > 0) this.logger.log({ event: 'poll.closing_soon', polls: n });
  }

  async run(batch = BATCH, maxBatches = MAX_BATCHES): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const n = await this.db.transaction().execute(async (trx) => {
        const { rows } = await sql<{ poll_id: string; trip_id: string; poll_type: 'date' | 'plan' }>`
          SELECT poll_id, trip_id, poll_type FROM trips.due_poll_reminders(${batch}::integer)`.execute(trx);
        for (const r of rows) {
          await this.outbox.add(trx, 'poll.closing_soon', r.poll_id, { tripId: r.trip_id, pollId: r.poll_id, pollType: r.poll_type });
        }
        return rows.length;
      });
      total += n;
      if (n < batch) break;
    }
    return total;
  }
}
