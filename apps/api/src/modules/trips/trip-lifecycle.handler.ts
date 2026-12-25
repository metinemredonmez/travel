// `trip-lifecycle` (saatlik; NOT-J; PRD §6.3 durum makinesi; 40 §12.2). Dört sistem işi, her biri kendi
// SECURITY DEFINER fonksiyonuyla (worker plan tablolarına doğrudan erişmez):
// - `decided → completed`: kararın bitiş gününün 23:59'u (Europe/Istanbul) + 24 saat geçti; `trip.completed` olayı
//   (üyelere masraf defteri hatırlatması) aynı transaction'da.
// - `completed → archived`: tamamlanmanın üzerinden 90 gün geçti; plan ve defter salt okunur (durum kapıları).
// - "Tarih adayları geçti, karar yok": taslak ya da planlamadaki planın son tarih adayı 7 günden eski;
//   `trip.dates_passed` olayı (organizatörlere hatırlatma), aday başına bir kez.
// - Eski plan (41 §15.1; 0093): biteli ya da son kullanılalı 23 ay olan plana 30 gün sonrası için silme zamanı yazılır;
//   `trip.purge_scheduled` olayı üyelere haber verir. Silen iş `trip-purge`; arada kullanılan planın zamanı geri alınır.
// Geçişler durum tetikleyicisinden geçer ve `system` olarak kaydedilir. Kilitli satır atlanır (SKIP LOCKED); kalan iş
// bir sonraki saate kalır.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { Database, Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

const BATCH = 200;
const MAX_BATCHES = 20;

export interface LifecycleResult {
  completed: number;
  archived: number;
  datesPassed: number;
  purgeScheduled: number;
}

@Injectable()
export class TripLifecycleHandler implements JobHandler<'trip-lifecycle'>, OnModuleInit {
  readonly queue = 'trip-lifecycle' as const;

  private readonly logger = new Logger('TripLifecycle');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly outbox: Outbox,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const r = await this.run();
    if (r.completed + r.archived + r.datesPassed + r.purgeScheduled > 0) this.logger.log({ event: 'trips.lifecycle', ...r });
  }

  async run(batch = BATCH, maxBatches = MAX_BATCHES): Promise<LifecycleResult> {
    const completed = await this.drain(batch, maxBatches, async (trx) => {
      const { rows } = await sql<{ trip_id: string; decision_id: string }>`
        SELECT trip_id, decision_id FROM trips.complete_due_trips(${batch}::integer)`.execute(trx);
      for (const r of rows) await this.outbox.add(trx, 'trip.completed', r.trip_id, { tripId: r.trip_id, decisionId: r.decision_id });
      return rows.length;
    });
    const archived = await this.drain(batch, maxBatches, async (trx) => {
      const { rows } = await sql<{ trip_id: string }>`SELECT trip_id FROM trips.archive_due_trips(${batch}::integer)`.execute(trx);
      return rows.length;
    });
    const datesPassed = await this.drain(batch, maxBatches, async (trx) => {
      const { rows } = await sql<{ trip_id: string; last_date: string }>`
        SELECT trip_id, last_date::text AS last_date FROM trips.due_dates_passed(${batch}::integer)`.execute(trx);
      for (const r of rows) await this.outbox.add(trx, 'trip.dates_passed', r.trip_id, { tripId: r.trip_id, lastDate: r.last_date });
      return rows.length;
    });
    const purgeScheduled = await this.drain(batch, maxBatches, async (trx) => {
      const { rows } = await sql<{ trip_id: string; purge_on: string }>`
        SELECT trip_id, purge_on::text AS purge_on FROM trips.schedule_idle_purges(${batch}::integer)`.execute(trx);
      for (const r of rows) await this.outbox.add(trx, 'trip.purge_scheduled', r.trip_id, { tripId: r.trip_id, purgeOn: r.purge_on });
      return rows.length;
    });
    return { completed, archived, datesPassed, purgeScheduled };
  }

  private async drain(batch: number, maxBatches: number, step: (trx: Transaction<Database>) => Promise<number>): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const n = await this.db.transaction().execute(step);
      total += n;
      if (n < batch) break;
    }
    return total;
  }
}
