// `trip-nature-alert` (gündüz saatte bir; WX-02, G-15). Girişine en çok 7 gün kalan ya da süren kilitli planlarda karar günleriyle çakışan
// doğa uyarısı (`warning`, `critical`) için `trip.nature_alert` olayını yazar; alıcı ve metin bildirim işinde o anda okunur. worker'ın plan
// tablolarına yetkisi yoktur: `trips.due_nature_alerts` her karar ve uyarı çiftini bir kez seçer ve kaydeder; olay aynı transaction'da.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

const BATCH = 200;
const MAX_BATCHES = 20;

@Injectable()
export class TripNatureAlertHandler implements JobHandler<'trip-nature-alert'>, OnModuleInit {
  readonly queue = 'trip-nature-alert' as const;

  private readonly logger = new Logger('TripNatureAlert');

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
    if (n > 0) this.logger.log({ event: 'trip.nature_alert', alerts: n });
  }

  async run(batch = BATCH, maxBatches = MAX_BATCHES): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const n = await this.db.transaction().execute(async (trx) => {
        const { rows } = await sql<{ trip_id: string; decision_id: string; alert_id: string }>`
          SELECT trip_id, decision_id, alert_id FROM trips.due_nature_alerts(${batch}::integer)`.execute(trx);
        for (const r of rows) {
          await this.outbox.add(trx, 'trip.nature_alert', r.trip_id, { tripId: r.trip_id, decisionId: r.decision_id, alertId: r.alert_id });
        }
        return rows.length;
      });
      total += n;
      if (n < batch) break;
    }
    return total;
  }
}
