// Bekleme listesi daveti (ADM-09; ACC-03, AUT-03, BUS-05, LOG-02). Panel davet eder, bu iş kodu üretir ve e-postasını yazar.
// - Kod yalnız burada, bellekte vardır: satırda özeti, iletide zarf şifreli hâli durur; loga ve panele yazılmaz.
// - Davet `claim_waitlist_invite` ile bir kez alınır; kod ve ileti aynı transaction'dadır. Tekrar çalışan iş boş döner.
// - Kişi listeden çıkarılırsa ya da kod iptal edilirse ileti gönderilmez (email-send yeniden sorar).
// [HUKUK-UZMAN] İleti kişinin kendi başvurusuna yanıttır ve tanıtım içermez; ticari ileti sayılıp sayılmadığı teyit edilecek.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import { betaCodeHmacV2, newBetaCode } from '../../platform/beta-code.js';
import type { EmailKeys } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { EnvelopeKey } from '../../platform/envelope.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE, EMAIL_KEYS } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { addressHmac, SECRET_PURPOSE, secretAad } from './address.js';

export const WAITLIST_INVITE_TEMPLATE = 'waitlist_invite';

@Injectable()
export class WaitlistInviteHandler implements JobHandler<'waitlist-invite'>, OnModuleInit {
  readonly queue = 'waitlist-invite' as const;

  private readonly logger = new Logger('WaitlistInvite');

  private readonly key: EnvelopeKey;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(EMAIL_KEYS) private readonly keys: EmailKeys,
    private readonly outbox: Outbox,
    private readonly registry: JobRegistry,
  ) {
    this.key = new EnvelopeKey(keys.secretKek, SECRET_PURPOSE, keys.secretKekVersion);
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle({ waitlistEntryId }: { waitlistEntryId: string }): Promise<void> {
    const { code, prefix } = newBetaCode();
    const written = await this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ invite_id: string; email: string; expires_at: Date }>`
        SELECT * FROM identity.claim_waitlist_invite(${waitlistEntryId}::uuid, ${betaCodeHmacV2(this.keys.addressHmacKey, code)}, ${prefix})`.execute(trx);
      const invite = rows[0];
      if (invite === undefined) return false;
      const id = uuidv7();
      const sealed = this.key.seal(Buffer.from(JSON.stringify({ code }), 'utf8'), secretAad(id, WAITLIST_INVITE_TEMPLATE));
      await trx
        .insertInto('notifications.email_outbox')
        .values({
          id,
          category: 'transactional',
          to_address: invite.email,
          to_address_hmac: addressHmac(this.keys.addressHmacKey, invite.email),
          template_code: WAITLIST_INVITE_TEMPLATE,
          template_version: '1',
          payload: JSON.stringify({ inviteId: invite.invite_id, expiresAt: invite.expires_at.toISOString() }),
          secret_payload_ciphertext: sealed.ciphertext,
          secret_wrapped_dek: sealed.wrappedDek,
          secret_key_version: sealed.keyVersion,
          not_after: invite.expires_at,
          dedupe_key: `waitlist-invite-${invite.invite_id}`,
        })
        .execute();
      await this.outbox.add(trx, 'email.queued', id, { emailOutboxId: id, category: 'transactional' });
      return true;
    });
    this.logger.log({ event: 'waitlist.invite', waitlistEntryId, written });
  }
}
