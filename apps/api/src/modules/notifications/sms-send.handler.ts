// `sms-send` kuyruğu (ADM-15; 0066). İş yalnız smsOutboxId taşır; numara ve kod iş anında veritabanından okunur (Redis'e
// kişisel veri yazılmaz). Adımlar:
// 1. Satır kilitlenir; son durumdaysa iş biter (tekrar teslim çift gönderim üretmez). Son geçerlilik geçmişse gönderilmez
//    (`expired`). Taşıyıcı yoksa (`SMS_TRANSPORT=none`, sağlayıcı seçilmedi: K9) gönderilmez: `failed` /
//    `provider_missing`, iş kalıcı hatayla biter (yeniden denenmez; panelde başarısız iş olarak görünür). Üç durumda da
//    gizli yük aynı transaction'da silinir.
// 2. `sending` yazılır, deneme sayısı artar; kilit bırakılır.
// 3. Gizli yük açılır, metin işlenir, taşıyıcı satır kimliğiyle gönderir (idempotent).
// 4. `sent` yazılır, gizli yük silinir. Gönderim hatasında satır `queued`'a döner (son denemede `failed`), BullMQ
//    sınırlı yeniden dener.
// Log'a numara yalnız maskeli, kod hiç yazılmaz (LOG-02).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { EmailKeys } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { EnvelopeError, EnvelopeKey } from '../../platform/envelope.js';
import { maskPhone, SMS_SECRET_PURPOSE, smsSecretAad } from '../../platform/phone.js';
import { DATABASE, EMAIL_KEYS } from '../../platform/tokens.js';
import { type JobContext, type JobHandler, JobRegistry, PermanentJobError } from '../../platform/worker/jobs.js';
import { renderSms, SMS_TRANSPORT, type SmsTransport, SmsTransportError } from './sms-transport.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TERMINAL = ['sent', 'failed', 'expired'] as const;

export type SmsResult = 'sent' | 'duplicate' | 'skipped' | 'expired' | 'provider_missing' | 'secret_unreadable';

interface ClaimedSms {
  id: string;
  to: string;
  template: string;
  version: string;
  payload: Record<string, unknown>;
  sealed: { ciphertext: Buffer; wrappedDek: Buffer; keyVersion: number } | null;
}

@Injectable()
export class SmsSendHandler implements JobHandler<'sms-send'>, OnModuleInit {
  readonly queue = 'sms-send' as const;

  private readonly logger = new Logger('SmsSend');

  private readonly key: EnvelopeKey;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(EMAIL_KEYS) keys: EmailKeys,
    @Inject(SMS_TRANSPORT) private readonly transport: SmsTransport,
    private readonly registry: JobRegistry,
  ) {
    this.key = new EnvelopeKey(keys.secretKek, SMS_SECRET_PURPOSE, keys.secretKekVersion);
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(data: { smsOutboxId: string }, ctx: JobContext): Promise<void> {
    const result = await this.send(data, ctx);
    // Sağlayıcı yok: satır kapandı; iş başarısız biter ama yeniden denenmez (iş geçmişinde görünür).
    if (result === 'provider_missing') throw new PermanentJobError('sms_provider_missing');
  }

  /** Bir SMS satırını gönderir; sonuç testte ve logda kullanılır. */
  async send(data: { smsOutboxId: string }, ctx: Pick<JobContext, 'isFinalAttempt'> = { isFinalAttempt: true }): Promise<SmsResult> {
    if (!UUID_PATTERN.test(data.smsOutboxId ?? '')) throw new PermanentJobError('invalid_job_data');
    const claim = await this.claim(data.smsOutboxId);
    if (typeof claim === 'string') {
      if (claim === 'provider_missing') {
        this.logger.warn({ event: 'sms.provider_missing', smsOutboxId: data.smsOutboxId });
      } else if (claim === 'expired') {
        this.logger.log({ event: 'sms.expired', smsOutboxId: data.smsOutboxId });
      }
      return claim;
    }
    let text: string;
    try {
      const sealed = claim.sealed;
      if (sealed === null) throw new EnvelopeError('invalid_ciphertext');
      const secret = JSON.parse(this.key.open(sealed, smsSecretAad(claim.id, claim.template)).toString('utf8')) as Record<string, unknown>;
      text = renderSms(claim.template, claim.version, claim.payload, secret);
    } catch (err) {
      // Anahtar döndürüldü, veri bozuk ya da şablon verisi geçersiz: gönderilemez, kalıcı (yeniden denenmez).
      const code = err instanceof EnvelopeError ? 'secret_unreadable' : (err as Error).message === 'template_data_invalid' ? 'template_data_invalid' : 'secret_unreadable';
      await this.close(claim.id, 'failed', code);
      this.logger.error({ event: 'sms.unreadable', smsOutboxId: claim.id, code });
      return 'secret_unreadable';
    }
    try {
      const sent = await this.transport.send({ id: claim.id, to: claim.to, text });
      await this.db
        .updateTable('notifications.sms_outbox')
        .set({
          status: 'sent',
          sent_at: sql<Date>`now()`,
          finished_at: sql<Date>`now()`,
          provider_message_id: sent.providerMessageId,
          last_error_code: null,
          secret_payload_ciphertext: null,
          secret_wrapped_dek: null,
          secret_key_version: null,
        })
        .where('id', '=', claim.id)
        .where('status', 'not in', TERMINAL)
        .execute();
      this.logger.log({ event: 'sms.sent', smsOutboxId: claim.id, to: maskPhone(claim.to), duplicate: sent.duplicate });
      return sent.duplicate ? 'duplicate' : 'sent';
    } catch (err) {
      const code = err instanceof SmsTransportError ? err.code : 'send_failed';
      if (ctx.isFinalAttempt) {
        await this.close(claim.id, 'failed', code);
      } else {
        await this.db
          .updateTable('notifications.sms_outbox')
          .set({ status: 'queued', last_error_code: code })
          .where('id', '=', claim.id)
          .where('status', 'not in', TERMINAL)
          .execute();
      }
      throw err;
    }
  }

  /** 1–2. adım: satır kilitlenir, kapılar uygulanır, `sending` yazılır (kendi transaction'ı). */
  private claim(id: string): Promise<ClaimedSms | 'skipped' | 'expired' | 'provider_missing'> {
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('notifications.sms_outbox')
        .select([
          'id',
          'status',
          'to_number',
          'template_code',
          'template_version',
          'payload',
          'secret_payload_ciphertext',
          'secret_wrapped_dek',
          'secret_key_version',
        ])
        .select(sql<boolean>`not_after <= now()`.as('expired'))
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!row || (TERMINAL as readonly string[]).includes(row.status)) return 'skipped';
      const finish = async (status: 'expired' | 'failed', code: string | null) => {
        await trx
          .updateTable('notifications.sms_outbox')
          .set({
            status,
            finished_at: sql<Date>`now()`,
            last_error_code: code,
            secret_payload_ciphertext: null,
            secret_wrapped_dek: null,
            secret_key_version: null,
          })
          .where('id', '=', row.id)
          .execute();
      };
      // Geç kalan giriş kodu gönderilmez (kod zaten geçersiz).
      if (row.expired) {
        await finish('expired', null);
        return 'expired';
      }
      if (!this.transport.enabled) {
        await finish('failed', 'provider_missing');
        return 'provider_missing';
      }
      await trx
        .updateTable('notifications.sms_outbox')
        .set({ status: 'sending', attempts: sql<number>`least(attempts + 1, 10)` })
        .where('id', '=', row.id)
        .execute();
      return {
        id: row.id,
        to: row.to_number,
        template: row.template_code,
        version: row.template_version,
        payload: row.payload as Record<string, unknown>,
        sealed:
          row.secret_payload_ciphertext && row.secret_wrapped_dek && row.secret_key_version !== null
            ? { ciphertext: row.secret_payload_ciphertext, wrappedDek: row.secret_wrapped_dek, keyVersion: row.secret_key_version }
            : null,
      };
    });
  }

  private async close(id: string, status: 'failed', code: string): Promise<void> {
    await this.db
      .updateTable('notifications.sms_outbox')
      .set({
        status,
        finished_at: sql<Date>`now()`,
        last_error_code: code,
        secret_payload_ciphertext: null,
        secret_wrapped_dek: null,
        secret_key_version: null,
      })
      .where('id', '=', id)
      .where('status', 'not in', TERMINAL)
      .execute();
  }
}
