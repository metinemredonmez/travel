// Push işi üretimi (NOT-03; 40 §12.2 `notify-fanout` → `push-send`). `notify-fanout`'un transaction'ında çalışır:
// yeni yazılan her bildirim için, tür push alıyorsa (PUSH_TEXTS) ve alıcı kayıtlı kullanıcıysa, kullanıcının etkin
// her cihazına bir `push.queued` olayı. Bildirim zaten varsa (yeniden deneme) satır dönmez, olay da yazılmaz: bildirim
// × cihaz başına bir kez. Misafirin cihazı yok. Push kapalıysa (sağlayıcı seçilmedi) hiçbir şey yazılmaz.
import { Inject, Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { PUSH_TEXTS, type NoticeType } from './notice-text.js';
import { PUSH_TRANSPORT, type PushTransport } from './push-transport.js';

export interface WrittenNotice {
  id: string;
  recipient_user_id: string | null;
  type: string;
}

@Injectable()
export class PushDispatcher {
  constructor(
    @Inject(PUSH_TRANSPORT) private readonly transport: PushTransport,
    private readonly outbox: Outbox,
  ) {}

  /** Yazılan push olayı sayısı. */
  async enqueue(trx: Transaction<Database>, written: readonly WrittenNotice[]): Promise<number> {
    if (!this.transport.enabled) return 0;
    const pushable = written.filter((n) => n.recipient_user_id !== null && PUSH_TEXTS[n.type as NoticeType] !== undefined);
    const users = [...new Set(pushable.map((n) => n.recipient_user_id as string))];
    if (users.length === 0) return 0;
    const { rows: devices } = await sql<{ id: string; user_id: string }>`
      SELECT id, user_id FROM notifications.device_token
       WHERE user_id = ANY(${users}::uuid[]) AND revoked_at IS NULL
       ORDER BY id`.execute(trx);
    let count = 0;
    for (const n of pushable) {
      for (const d of devices) {
        if (d.user_id !== n.recipient_user_id) continue;
        await this.outbox.add(trx, 'push.queued', n.id, { notificationId: n.id, deviceId: d.id });
        count += 1;
      }
    }
    return count;
  }
}
