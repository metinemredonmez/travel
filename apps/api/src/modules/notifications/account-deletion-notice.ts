// Destekten planlanan hesap silmenin bilgilendirme e-postası (ADM-08; ACC-05, SES-04, LOG-02). Kullanıcının kendi isteğinde ileti api'de,
// aynı transaction'da yazılır; destek isteğini alan panel süreci e-posta kutusuna yazamaz, o yüzden olaydan bu iş yazar.
// - Olayda yalnız talebin kimliği vardır; adres burada, yalnız talep hâlâ bekliyorsa okunur. Geri alınan talepte ileti yazılmaz.
// - Aynı talep için ikinci ileti oluşmaz: tekilleştirme anahtarı kullanıcı akışıyla aynıdır.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { EmailKeys } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE, EMAIL_KEYS } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { addressHmac } from './address.js';
import { ACCOUNT_DELETION_TEMPLATE } from './templates.js';

@Injectable()
export class AccountDeletionNoticeHandler implements JobHandler<'account-deletion-notice'>, OnModuleInit {
  readonly queue = 'account-deletion-notice' as const;

  private readonly logger = new Logger('AccountDeletionNotice');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(EMAIL_KEYS) private readonly keys: EmailKeys,
    private readonly outbox: Outbox,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle({ deletionRequestId }: { deletionRequestId: string }): Promise<void> {
    const written = await this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ email: string; effective_at: Date }>`SELECT * FROM identity.support_deletion_recipient(${deletionRequestId}::uuid)`.execute(trx);
      const to = rows[0];
      if (to === undefined) return false;
      const id = uuidv7();
      const inserted = await trx
        .insertInto('notifications.email_outbox')
        .values({
          id,
          category: 'security',
          to_address: to.email,
          to_address_hmac: addressHmac(this.keys.addressHmacKey, to.email),
          template_code: ACCOUNT_DELETION_TEMPLATE,
          template_version: '1',
          payload: JSON.stringify({ effectiveAt: to.effective_at.toISOString(), requestId: deletionRequestId }),
          not_after: to.effective_at,
          dedupe_key: `account-deletion-${deletionRequestId}`,
        })
        .onConflict((oc) => oc.doNothing())
        .executeTakeFirst();
      if (Number(inserted.numInsertedOrUpdatedRows ?? 0) === 0) return false;
      await this.outbox.add(trx, 'email.queued', id, { emailOutboxId: id, category: 'security' });
      return true;
    });
    this.logger.log({ event: 'account.deletion_notice', deletionRequestId, written });
  }
}
