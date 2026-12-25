// `push-send` kuyruğu (NOT-03; 40 §12.2: `notificationId` + cihaz, 3 deneme). İş yalnız kimlik taşır; token ve
// metin iş anında okunur (Redis'e kişisel veri yazılmaz). Adımlar:
// 1. Bildirim ve cihaz birlikte okunur: cihaz hâlâ bildirimin alıcısına bağlı ve iptal edilmemiş olmalı (cihazda
//    hesap değişti ya da kullanıcı cihazı sildiyse gönderilmez). Bildirim okunmuş ya da süresi geçmişse gönderilmez.
//    Plan bildiriminde alıcı o planda hâlâ etkin üye olmalı (D2-02, BUS-05): kuyrukta beklerken çıkarılan üyeye
//    gönderilmez. Kontrol taşıyıcı çağrısından hemen önceki sorguda.
// 2. Metin türden sabit (PUSH_TEXTS): kişisel veri yok. Ek veri yalnız bildirim ve plan kimliği ile tür.
// 3. Sağlayıcı cihazın kayıtlı olmadığını söylerse cihaz iptal edilir ve yeniden denenmez; diğer hatada BullMQ sınırlı
//    yeniden dener, sonra bırakılır (bildirim uygulama içinde ve e-postada kalır).
// 4. Sonuç panelde görünsün diye bildirim ve cihaz başına tek satıra yazılır (`notifications.record_push`, 0087; G-07).
// Log'a token ve metin yazılmaz (LOG-02).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry, PermanentJobError } from '../../platform/worker/jobs.js';
import { PUSH_TEXTS, type NoticeType } from './notice-text.js';
import { PUSH_TRANSPORT, type PushOutcome, type PushTransport, PushTransportError } from './push-transport.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type PushResult = 'sent' | 'duplicate' | 'skipped' | 'revoked' | 'disabled';

@Injectable()
export class PushSendHandler implements JobHandler<'push-send'>, OnModuleInit {
  readonly queue = 'push-send' as const;

  private readonly logger = new Logger('PushSend');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly registry: JobRegistry,
    @Inject(PUSH_TRANSPORT) private readonly transport: PushTransport,
    private readonly integrations: IntegrationMonitor,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(data: { notificationId: string; deviceId: string }): Promise<void> {
    await this.send(data);
  }

  /** Bir bildirimi bir cihaza gönderir; sonuç testte ve logda kullanılır. */
  async send(data: { notificationId: string; deviceId: string }): Promise<PushResult> {
    if (!UUID_PATTERN.test(data.notificationId ?? '') || !UUID_PATTERN.test(data.deviceId ?? '')) throw new PermanentJobError('invalid_job_data');
    if (!this.transport.enabled) return 'disabled';
    const { rows } = await sql<{ type: string; trip_id: string | null; provider: 'expo' | 'fcm' | 'apns'; token: string }>`
      SELECT n.type, n.trip_id, d.provider, d.token
        FROM notifications.notification n
        JOIN notifications.device_token d ON d.user_id = n.recipient_user_id
       WHERE n.id = ${data.notificationId}::uuid AND d.id = ${data.deviceId}::uuid
         AND d.revoked_at IS NULL AND n.read_at IS NULL AND n.expires_at > now()
         AND (n.trip_id IS NULL
              OR cardinality(notifications.recipient_active_trips(n.recipient_user_id, n.recipient_member_id, ARRAY[n.trip_id])) = 1)`.execute(
      this.db,
    );
    const row = rows[0];
    const text = row ? PUSH_TEXTS[row.type as NoticeType] : undefined;
    if (!row || !text) {
      this.logger.log({ event: 'push.skipped', notificationId: data.notificationId });
      await this.record(data, 'skipped');
      return 'skipped';
    }
    let result: { outcome: PushOutcome; duplicate: boolean };
    try {
      result = await this.transport.send({
        id: `${data.notificationId}-${data.deviceId}`,
        provider: row.provider,
        token: row.token,
        title: text.title,
        body: text.body,
        data: { notificationId: data.notificationId, tripId: row.trip_id, type: row.type },
      });
    } catch (err) {
      const code = err instanceof PushTransportError ? err.code : 'send_failed';
      this.integrations.fail('push', code);
      await this.record(data, 'failed', code);
      throw err;
    }
    this.integrations.ok('push');
    if (result.outcome === 'invalid_token') {
      await sql`UPDATE notifications.device_token SET revoked_at = now() WHERE id = ${data.deviceId}::uuid AND revoked_at IS NULL`.execute(this.db);
      this.logger.warn({ event: 'push.device_revoked', deviceId: data.deviceId, provider: row.provider });
      await this.record(data, 'revoked');
      return 'revoked';
    }
    this.logger.log({ event: 'push.sent', notificationType: row.type, provider: row.provider, duplicate: result.duplicate });
    await this.record(data, 'sent');
    return result.duplicate ? 'duplicate' : 'sent';
  }

  /** Panel kaydı gönderimi bozmaz: yazılamazsa iş düşmez (yeniden deneme ikinci bildirim demektir). */
  private async record(data: { notificationId: string; deviceId: string }, status: 'sent' | 'skipped' | 'revoked' | 'failed', code: string | null = null): Promise<void> {
    try {
      await sql`SELECT notifications.record_push(${data.notificationId}::uuid, ${data.deviceId}::uuid, ${status}, ${code})`.execute(this.db);
    } catch (err) {
      this.logger.warn({ event: 'push.record_failed', error: (err as Error).name });
    }
  }
}
