// `email-send` kuyruğu (40 §12.2–12.3; BUS-05). İş yalnız emailOutboxId taşır; adres ve kod iş anında
// veritabanından okunur. Adımlar:
// 1. Satır kilitlenir; son durumdaysa iş biter (tekrar teslim çift gönderim üretmez).
//    Son geçerlilik geçmişse gönderilmez (`expired`), adres bastırma listesindeyse `suppressed`;
//    ikisinde de gizli yük aynı transaction'da silinir.
// 2. `sending` olarak işaretlenir, deneme sayısı artar; kilit bırakılır.
// 3. Gizli yük açılır, şablon işlenir, taşıyıcı satır kimliğiyle gönderir (idempotent).
// 4. `sent` yazılır, gizli yük silinir. Gönderim hatasında `failed` + sonraki deneme zamanı; BullMQ yeniden dener.
// Log'a adres yalnız maskeli, kod hiç yazılmaz (LOG-02).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { EmailKeys, WorkerConfig } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { EnvelopeError, EnvelopeKey } from '../../platform/envelope.js';
import { QUEUES } from '../../platform/queues.js';
import { maskEmail } from '../../platform/redaction.js';
import { DATABASE, EMAIL_KEYS, WORKER_CONFIG } from '../../platform/tokens.js';
import { type JobContext, type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { SECRET_PURPOSE, secretAad } from './address.js';
import { MAIL_TRANSPORT, type MailTransport, MailTransportError } from './mail-transport.js';
import { renderEmail } from './templates.js';

const TERMINAL = ['sent', 'suppressed', 'expired'] as const;

type Claim =
  | { kind: 'skip'; reason: 'gone' | 'terminal' | 'expired' | 'suppressed' }
  | {
      kind: 'send';
      row: {
        id: string;
        to: string;
        template: string;
        version: string;
        payload: Record<string, unknown>;
        sealed: { ciphertext: Buffer; wrappedDek: Buffer; keyVersion: number } | undefined;
      };
    };

@Injectable()
export class EmailSendHandler implements JobHandler<'email-send'>, OnModuleInit {
  readonly queue = 'email-send' as const;

  private readonly logger = new Logger('EmailSend');

  private readonly key: EnvelopeKey;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(EMAIL_KEYS) keys: EmailKeys,
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    private readonly registry: JobRegistry,
  ) {
    this.key = new EnvelopeKey(keys.secretKek, SECRET_PURPOSE, keys.secretKekVersion);
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle({ emailOutboxId }: { emailOutboxId: string }, ctx: JobContext): Promise<void> {
    const claim = await this.db.transaction().execute((trx) => this.claim(trx, emailOutboxId));
    if (claim.kind === 'skip') {
      if (claim.reason === 'expired' || claim.reason === 'suppressed') {
        this.logger.log({ event: `email.${claim.reason}`, emailOutboxId });
      }
      return;
    }
    const { row } = claim;

    let secret: Record<string, unknown> = {};
    if (row.sealed) {
      try {
        secret = JSON.parse(this.key.open(row.sealed, secretAad(row.id, row.template)).toString('utf8')) as Record<string, unknown>;
      } catch (err) {
        // Anahtar döndürüldü ya da veri bozuk: gönderilemez; gizli yük silinir (kalıcı, yeniden denenmez).
        await this.close(row.id, 'expired', err instanceof EnvelopeError ? err.code : 'secret_unreadable');
        this.logger.error({ event: 'email.secret_unreadable', emailOutboxId: row.id });
        return;
      }
    }

    try {
      const rendered = renderEmail(row.template, row.version, row.payload, secret, { appPublicOrigin: this.config.appPublicOrigin });
      const sent = await this.transport.send({ id: row.id, to: row.to, subject: rendered.subject, text: rendered.text });
      await this.db
        .updateTable('notifications.email_outbox')
        .set({
          status: 'sent',
          sent_at: sql<Date>`now()`,
          provider_message_id: sent.providerMessageId,
          last_error_code: null,
          secret_payload_ciphertext: null,
          secret_wrapped_dek: null,
          secret_key_version: null,
        })
        .where('id', '=', row.id)
        .where('status', 'not in', TERMINAL)
        .execute();
      this.logger.log({ event: 'email.sent', emailOutboxId: row.id, template: row.template, to: maskEmail(row.to), duplicate: sent.duplicate });
    } catch (err) {
      const code = err instanceof MailTransportError ? err.code : (err as Error).message === 'template_data_invalid' ? 'template_data_invalid' : 'send_failed';
      const base = this.config.retryBaseMs ?? QUEUES['email-send'].backoffMs;
      const waitSec = Math.ceil((base * 2 ** ctx.attemptsMade) / 1000);
      await this.db
        .updateTable('notifications.email_outbox')
        .set({ status: 'failed', last_error_code: code, next_attempt_at: sql<Date>`now() + make_interval(secs => ${waitSec})` })
        .where('id', '=', row.id)
        .where('status', 'not in', TERMINAL)
        .execute();
      throw err;
    }
  }

  private async claim(trx: Transaction<Database>, id: string): Promise<Claim> {
    const row = await trx
      .selectFrom('notifications.email_outbox')
      .select([
        'id',
        'category',
        'status',
        'to_address',
        'to_address_hmac',
        'template_code',
        'template_version',
        'payload',
        'secret_payload_ciphertext',
        'secret_wrapped_dek',
        'secret_key_version',
      ])
      .select(sql<boolean>`not_after IS NOT NULL AND not_after <= now()`.as('expired'))
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!row) return { kind: 'skip', reason: 'gone' };
    if ((TERMINAL as readonly string[]).includes(row.status)) return { kind: 'skip', reason: 'terminal' };
    // Geç kalan giriş kodu gönderilmez (40 §12.2 yeniden kontrol); adresi silinmiş satır da gönderilmez.
    if (row.expired || row.to_address === null) {
      await this.closeIn(trx, row.id, 'expired', null);
      return { kind: 'skip', reason: 'expired' };
    }
    // ACC-06 AC3: pazarlama iletisi yalnız güncel pazarlama rızası olan etkin hesaba gider. Onay hiç verilmediyse ya da
    // geri alındıysa gönderilmez (ret anında uygulanır). worker rıza tablosunu okuyamaz; kontrol fonksiyonla.
    if (row.category === 'marketing') {
      const { rows: consent } = await sql<{ ok: boolean }>`SELECT identity.marketing_email_allowed(${row.to_address}) AS ok`.execute(trx);
      if (consent[0]?.ok !== true) {
        await this.closeIn(trx, row.id, 'suppressed', null);
        return { kind: 'skip', reason: 'suppressed' };
      }
    }
    const scopes = row.category === 'marketing' ? ['all', 'marketing'] : ['all'];
    const suppressed = await trx
      .selectFrom('notifications.email_suppression')
      .select('scope')
      .where('address_hmac', '=', row.to_address_hmac)
      .where('scope', 'in', scopes)
      .executeTakeFirst();
    if (suppressed) {
      await this.closeIn(trx, row.id, 'suppressed', null);
      return { kind: 'skip', reason: 'suppressed' };
    }
    await trx
      .updateTable('notifications.email_outbox')
      .set({ status: 'sending', attempts: sql<number>`least(attempts + 1, 10)` })
      .where('id', '=', row.id)
      .execute();
    const sealed =
      row.secret_payload_ciphertext && row.secret_wrapped_dek && row.secret_key_version !== null
        ? { ciphertext: row.secret_payload_ciphertext, wrappedDek: row.secret_wrapped_dek, keyVersion: row.secret_key_version }
        : undefined;
    return {
      kind: 'send',
      row: {
        id: row.id,
        to: row.to_address,
        template: row.template_code,
        version: row.template_version,
        payload: row.payload as Record<string, unknown>,
        sealed,
      },
    };
  }

  private async close(id: string, status: 'expired' | 'suppressed', code: string | null): Promise<void> {
    await this.db.transaction().execute((trx) => this.closeIn(trx, id, status, code));
  }

  private async closeIn(trx: Transaction<Database>, id: string, status: 'expired' | 'suppressed', code: string | null): Promise<void> {
    await trx
      .updateTable('notifications.email_outbox')
      .set({ status, last_error_code: code, secret_payload_ciphertext: null, secret_wrapped_dek: null, secret_key_version: null })
      .where('id', '=', id)
      .where('status', 'not in', TERMINAL)
      .execute();
  }
}
