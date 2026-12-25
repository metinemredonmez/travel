// `trip-booking-reminder` (her gün 09:05, Europe/Istanbul; G-12). Son güne 0–2 gün kalan kapora (rezervasyon başlamadıysa) ve
// ücretsiz iptal tarihleri için `trip.booking_deadline` olayını yazar; alıcı (rezervasyon sorumlusu, yoksa organizatörler)
// bildirim işinde o anda hesaplanır. worker'ın plan tablolarına yetkisi yoktur: `trips.due_booking_reminders` tarihi bir kez
// seçer ve kaydeder; olay aynı transaction'da. Tarih düzeltilirse yeni tarih için yeniden hatırlatılır.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

const BATCH = 200;
const MAX_BATCHES = 20;

@Injectable()
export class BookingReminderHandler implements JobHandler<'trip-booking-reminder'>, OnModuleInit {
  readonly queue = 'trip-booking-reminder' as const;

  private readonly logger = new Logger('BookingReminder');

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
    if (n > 0) this.logger.log({ event: 'trip.booking_deadline', reminders: n });
  }

  async run(batch = BATCH, maxBatches = MAX_BATCHES): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const n = await this.db.transaction().execute(async (trx) => {
        const { rows } = await sql<{ trip_id: string; decision_id: string; kind: 'deposit' | 'cancellation'; due_on: string }>`
          SELECT trip_id, decision_id, kind, due_on::text AS due_on FROM trips.due_booking_reminders(${batch}::integer)`.execute(trx);
        for (const r of rows) {
          await this.outbox.add(trx, 'trip.booking_deadline', r.trip_id, { tripId: r.trip_id, decisionId: r.decision_id, kind: r.kind, dueOn: r.due_on });
        }
        return rows.length;
      });
      total += n;
      if (n < batch) break;
    }
    return total;
  }
}
