// `email-send` kuyruğu (40 §12.2–12.3; BUS-05). İş yalnız emailOutboxId taşır; adres ve kod iş anında
// veritabanından okunur. Adımlar:
// 1. Satır kilitlenir; son durumdaysa iş biter (tekrar teslim çift gönderim üretmez).
//    Son geçerlilik geçmişse gönderilmez (`expired`), adres bastırma listesindeyse `suppressed`;
//    ikisinde de gizli yük aynı transaction'da silinir.
//    Plan kapsamlı satırda (D2-02, BUS-05) alıcının plandaki etkin üyeliği yeniden sorulur: üyeliği kalmayan plan
//    bildirimi gönderilmez (`expired`, `scope_lost`); günlük özetten yalnız üyeliği kalmayan planların bölümü çıkar.
//    Plan şablonunda kapsam yoksa (0049 öncesi kuyruk satırı; D3-02) ileti kapalı kabul edilir (`expired`, `scope_missing`).
//    Haftalık tazelik özeti (0074) panoyu görme yetkisi kalmayan yöneticiye gitmez (`expired`, `scope_lost`; AZ-05).
//    Bildirim uyarısı (0078) karar yetkisi kalmayana gitmez; iletiden, bu arada sonuçlanan bildirimler çıkar.
// 2. `sending` olarak işaretlenir, deneme sayısı artar; kilit bırakılır.
// 3. Gizli yük açılır, şablon işlenir, taşıyıcı satır kimliğiyle gönderir (idempotent).
//    Pazarlama iletisi (0058) gizli yükteki çıkma bağlantısıyla gider: metnin sonuna ret yolu, başlığa RFC 8058 tek
//    tıkla ret. Bağlantısı olmayan pazarlama satırı gönderilmez (`suppressed`, `unsubscribe_missing`).
//    Taşıyıcıya vermeden hemen önce (0059; D5-07, D5-09, BUS-02) bağlantının bu alıcıya ait olduğu ve adresin güncel
//    kararı yeniden sorulur. Sıralama kuralı: bu denetimden önce tamamlanmış ret iletiyi durdurur (`suppressed`,
//    `consent_withdrawn`); bağlantı alıcıya ait değilse ileti gitmez (`suppressed`, `unsubscribe_invalid`). Denetimden
//    sonraki ret bir sonraki iletiden itibaren geçerlidir; taşıyıcıya verilmiş ileti geri çağrılamaz.
// 4. `sent` yazılır, gizli yük silinir. Gönderim hatasında `failed` + sonraki deneme zamanı; BullMQ yeniden dener.
// Log'a adres yalnız maskeli, kod hiç yazılmaz (LOG-02).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { EmailKeys, WorkerConfig } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { EnvelopeError, EnvelopeKey } from '../../platform/envelope.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { QUEUES } from '../../platform/queues.js';
import { maskEmail } from '../../platform/redaction.js';
import { DATABASE, EMAIL_KEYS, WORKER_CONFIG } from '../../platform/tokens.js';
import { type JobContext, type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { SECRET_PURPOSE, secretAad } from './address.js';
import { ADMIN_DIGEST_TEMPLATE } from './freshness-digest.handler.js';
import { isMessageFault, MAIL_TRANSPORT, type MailTransport, MailTransportError } from './mail-transport.js';
import { REPORT_ALERT_TEMPLATE } from './report-alerts.js';
import { WAITLIST_INVITE_TEMPLATE } from './waitlist-invite.js';
import { ACCOUNT_DELETION_TEMPLATE, renderEmail } from './templates.js';
import { UNSUBSCRIBE_TOKEN_PATTERN, unsubscribeLinks, unsubscribeTokenHash, withUnsubscribeFooter } from './unsubscribe.js';

const TERMINAL = ['sent', 'suppressed', 'expired'] as const;

/** İçeriği plandan gelen şablonlar: kapsamsız satırı gönderilmez (D3-02; 0051 CHECK ile aynı liste). */
export const PLAN_SCOPED_TEMPLATES: ReadonlySet<string> = new Set(['trip_notice', 'daily_digest']);

export interface ClaimedEmail {
  id: string;
  category: string;
  to: string;
  template: string;
  version: string;
  payload: Record<string, unknown>;
  sealed: { ciphertext: Buffer; wrappedDek: Buffer; keyVersion: number } | undefined;
}

export type Claim =
  | { kind: 'skip'; reason: 'gone' | 'terminal' | 'expired' | 'suppressed' | 'scope_lost' | 'scope_missing' }
  | { kind: 'send'; row: ClaimedEmail };

/**
 * Kapsamlı iletinin teslim anındaki içeriği: üyeliği kalmayan plan yoksa aynı nesne, günlük özette yalnız etkin
 * planların bölümleri, gönderilecek bir şey kalmadıysa `null`. Bilinmeyen kapsamlı şablon gönderilmez (fail-closed).
 */
export function scopedPayload(template: string, payload: Record<string, unknown>, active: ReadonlySet<string>): Record<string, unknown> | null {
  if (template === 'trip_notice') return typeof payload.tripId === 'string' && active.has(payload.tripId) ? payload : null;
  if (template === 'daily_digest') {
    const groups = Array.isArray(payload.groups) ? (payload.groups as { tripId?: unknown }[]) : [];
    const kept = groups.filter((g) => typeof g.tripId === 'string' && active.has(g.tripId));
    if (kept.length === 0) return null;
    return kept.length === groups.length ? payload : { ...payload, groups: kept };
  }
  return null;
}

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
    private readonly integrations: IntegrationMonitor,
  ) {
    this.key = new EnvelopeKey(keys.secretKek, SECRET_PURPOSE, keys.secretKekVersion);
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle({ emailOutboxId }: { emailOutboxId: string }, ctx: JobContext): Promise<void> {
    const claim = await this.claimJob(emailOutboxId);
    if (claim.kind === 'skip') {
      if (claim.reason === 'expired' || claim.reason === 'suppressed' || claim.reason === 'scope_lost' || claim.reason === 'scope_missing') {
        this.logger.log({ event: `email.${claim.reason}`, emailOutboxId });
      }
      return;
    }
    await this.deliver(claim.row, ctx);
  }

  /** 1–2. adım: satır kilitlenir, kapılar uygulanır, `sending` yazılır (kendi transaction'ı). */
  claimJob(emailOutboxId: string): Promise<Claim> {
    return this.db.transaction().execute((trx) => this.claim(trx, emailOutboxId));
  }

  /** 3–4. adım: gizli yük açılır, ileti hazırlanır, pazarlamada devir öncesi denetimden sonra taşıyıcıya verilir. */
  async deliver(row: ClaimedEmail, ctx: Pick<JobContext, 'attemptsMade'>): Promise<void> {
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

    // 0058 (ACC-06 AC3): pazarlama iletisi çıkma bağlantısı olmadan gönderilmez; bağlantısız satır kalıcı olarak kapanır.
    const unsubscribe = row.category === 'marketing' ? secret.unsubscribe : undefined;
    if (row.category === 'marketing' && (typeof unsubscribe !== 'string' || !UNSUBSCRIBE_TOKEN_PATTERN.test(unsubscribe))) {
      await this.close(row.id, 'suppressed', 'unsubscribe_missing');
      this.logger.error({ event: 'email.unsubscribe_missing', emailOutboxId: row.id });
      return;
    }

    try {
      let rendered = renderEmail(row.template, row.version, row.payload, secret, {
        appPublicOrigin: this.config.appPublicOrigin,
        adminPublicOrigin: this.config.adminPublicOrigin,
      });
      let listUnsubscribe: string | undefined;
      if (typeof unsubscribe === 'string') {
        const links = unsubscribeLinks(this.config.appPublicOrigin, unsubscribe);
        rendered = withUnsubscribeFooter(rendered, links);
        listUnsubscribe = links.oneClick;
        // Devir öncesi son denetim (0059): bağlantı bu alıcının mı, adresin güncel kararı izin mi.
        const { rows } = await sql<{ r: string }>`SELECT identity.marketing_delivery_check(${row.to}, ${unsubscribeTokenHash(unsubscribe)}) AS r`.execute(this.db);
        const verdict = rows[0]?.r;
        if (verdict !== 'ok') {
          const code = verdict === 'withdrawn' ? 'consent_withdrawn' : 'unsubscribe_invalid';
          await this.close(row.id, 'suppressed', code);
          this.logger.log({ event: `email.${code}`, emailOutboxId: row.id });
          return;
        }
      }
      const sent = await this.transport.send({ id: row.id, to: row.to, subject: rendered.subject, text: rendered.text, listUnsubscribe });
      this.integrations.ok('email');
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
      const message = (err as Error).message;
      // Admin e-postası ve panelin origin'i yapılandırılmamış (`ADMIN_PUBLIC_ORIGIN`): bağlantı uydurulmaz (MAIL-01).
      const code =
        err instanceof MailTransportError
          ? err.code
          : message === 'template_data_invalid' || message === 'template_origin_missing'
            ? message
            : 'send_failed';
      if (err instanceof MailTransportError) {
        if (isMessageFault(code)) this.integrations.ok('email');
        else this.integrations.fail('email', code);
      }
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
        'scope_user_id',
        'scope_member_id',
        'scope_trip_ids',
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
    let payload = row.payload as Record<string, unknown>;
    if (row.scope_trip_ids === null && PLAN_SCOPED_TEMPLATES.has(row.template_code)) {
      await this.closeIn(trx, row.id, 'expired', 'scope_missing');
      return { kind: 'skip', reason: 'scope_missing' };
    }
    if (row.scope_trip_ids !== null) {
      const { rows: active } = await sql<{ trips: string[] }>`
        SELECT notifications.recipient_active_trips(${row.scope_user_id}::uuid, ${row.scope_member_id}::uuid, ${row.scope_trip_ids}::uuid[]) AS trips`.execute(trx);
      const kept = scopedPayload(row.template_code, payload, new Set(active[0]?.trips ?? []));
      if (kept === null) {
        await this.closeIn(trx, row.id, 'expired', 'scope_lost');
        return { kind: 'skip', reason: 'scope_lost' };
      }
      if (kept !== payload) {
        payload = kept;
        await trx.updateTable('notifications.email_outbox').set({ payload: JSON.stringify(kept) }).where('id', '=', row.id).execute();
      }
    }
    if (row.template_code === ADMIN_DIGEST_TEMPLATE) {
      const { rows: allowed } = await sql<{ ok: boolean }>`
        SELECT EXISTS (SELECT 1 FROM identity.admin_digest_recipients() r WHERE r.email = ${row.to_address}) AS ok`.execute(trx);
      if (allowed[0]?.ok !== true) {
        await this.closeIn(trx, row.id, 'expired', 'scope_lost');
        return { kind: 'skip', reason: 'scope_lost' };
      }
    }
    if (row.template_code === REPORT_ALERT_TEMPLATE) {
      const { rows: allowed } = await sql<{ ok: boolean }>`
        SELECT EXISTS (SELECT 1 FROM identity.admin_report_recipients() r WHERE r.email = ${row.to_address}) AS ok`.execute(trx);
      const alerts = Array.isArray(payload.alerts) ? (payload.alerts as { reportId: string }[]) : [];
      const { rows: open } = await sql<{ id: string }>`
        SELECT x AS id FROM unnest(${alerts.map((a) => a.reportId)}::uuid[]) x WHERE catalog.report_is_open(x)`.execute(trx);
      const kept = alerts.filter((a) => open.some((o) => o.id === a.reportId));
      if (allowed[0]?.ok !== true || kept.length === 0) {
        await this.closeIn(trx, row.id, 'expired', 'scope_lost');
        return { kind: 'skip', reason: 'scope_lost' };
      }
      payload = { ...payload, alerts: kept };
    }
    // Davet e-postası beklerken kişi listeden çıkarılmış, kod iptal edilmiş ya da kullanılmış, daveti gönderen yönetici
    // yetkisini kaybetmiş olabilir (ADM-09; 0084: son durumda kişi listeye geri döner).
    if (row.template_code === WAITLIST_INVITE_TEMPLATE) {
      const { rows: live } = await sql<{ ok: boolean }>`
        SELECT identity.confirm_waitlist_invite(${typeof payload.inviteId === 'string' ? payload.inviteId : null}::uuid) AS ok`.execute(trx);
      if (live[0]?.ok !== true) {
        await this.closeIn(trx, row.id, 'expired', 'scope_lost');
        return { kind: 'skip', reason: 'scope_lost' };
      }
    }
    // Silme bildirimi beklerken kişi hesabını geri almış olabilir (ACC-05). Talep kimliği taşımayan eski satır gönderilir.
    if (row.template_code === ACCOUNT_DELETION_TEMPLATE && typeof payload.requestId === 'string') {
      const { rows: live } = await sql<{ ok: boolean }>`SELECT identity.deletion_notice_is_live(${payload.requestId}::uuid) AS ok`.execute(trx);
      if (live[0]?.ok !== true) {
        await this.closeIn(trx, row.id, 'expired', 'scope_lost');
        return { kind: 'skip', reason: 'scope_lost' };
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
        category: row.category,
        to: row.to_address,
        template: row.template_code,
        version: row.template_version,
        payload,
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
