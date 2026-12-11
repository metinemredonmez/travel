// `email-sweep` (her dakika; 40 §12.2 yeniden kontrol, 41 §3.10). İki iş:
// 1. Son geçerliliği geçmiş ve gönderilmemiş satırları `expired` yapar, gizli yükü siler: giriş kodu
//    şifreli bile olsa süresinden sonra veritabanında kalmaz.
// 2. Kuyrukta kaybolmuş satırları (Redis verisi gitti, röle yayımladı ama iş yok) yeniden kuyruğa ekler.
//    Ekleme satır kimliğiyle yapılır: iş hâlâ kuyruktaysa BullMQ yok sayar, çift gönderim olmaz.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { QUEUES } from '../../platform/queues.js';
import { DATABASE } from '../../platform/tokens.js';
import { JOB_PUBLISHER, type JobPublisher } from '../../platform/worker/bull.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

const REQUEUE_LIMIT = 500;

@Injectable()
export class EmailSweepHandler implements JobHandler<'email-sweep'>, OnModuleInit {
  readonly queue = 'email-sweep' as const;

  private readonly logger = new Logger('EmailSweep');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(JOB_PUBLISHER) private readonly publisher: JobPublisher,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const expired = await this.db
      .updateTable('notifications.email_outbox')
      .set({ status: 'expired', secret_payload_ciphertext: null, secret_wrapped_dek: null, secret_key_version: null })
      .where('status', 'in', ['pending', 'failed', 'sending'])
      .where('not_after', '<=', sql<Date>`now()`)
      .executeTakeFirst();

    const stuck = await this.db
      .selectFrom('notifications.email_outbox')
      .select(['id', 'category'])
      .where((eb) =>
        eb.or([
          eb.and([eb('status', '=', 'pending'), eb('created_at', '<', sql<Date>`now() - interval '1 minute'`)]),
          eb.and([
            eb('status', 'in', ['failed', 'sending']),
            eb('next_attempt_at', '<', sql<Date>`now() - interval '5 minutes'`),
            eb('attempts', '<', QUEUES['email-send'].attempts),
          ]),
        ]),
      )
      .orderBy('created_at')
      .limit(REQUEUE_LIMIT)
      .execute();
    for (const row of stuck) {
      await this.publisher.add('email-send', 'email.requeue', { emailOutboxId: row.id }, {
        jobId: row.id,
        priority: row.category === 'security' ? 1 : 10,
      });
    }
    const expiredCount = Number(expired.numUpdatedRows);
    if (expiredCount > 0 || stuck.length > 0) {
      this.logger.log({ event: 'email.sweep', expired: expiredCount, requeued: stuck.length });
    }
  }
}
