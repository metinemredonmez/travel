// Denetim kaydı (41 §14; ADM-07, LOG-01, LOG-05). Kayıt asıl işlemle AYNI transaction'da yazılır:
// denetim yazılamazsa işlem de geri alınır. Bu yüzden `record` yalnız transaction kabul eder.
import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { Database } from './database.js';
import { mask, scrubPersonal } from './redaction.js';
import { currentRequest } from './request-context.js';

export interface AuditEntry {
  actor: { kind: 'admin' | 'user' | 'guest' | 'system' | 'worker'; id?: string; roles?: string[] };
  /** `modül.nesne.eylem`; ör. `catalog.place.publish`. */
  action: string;
  object: { type: string; id?: string };
  tripId?: string;
  outcome: 'success' | 'denied' | 'failed';
  /** Gerekçe (rol değişikliği, maskesiz görüntüleme); en fazla 500 karakter. */
  reason?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

const ACTION = /^[a-z_]+\.[a-z_]+\.[a-z_]+$/;

@Injectable()
export class AuditRecorder {
  async record(trx: Transaction<Database>, entry: AuditEntry): Promise<void> {
    if (!ACTION.test(entry.action)) throw new Error(`Geçersiz denetim eylemi: ${entry.action}`);
    const meta = currentRequest();
    await trx
      .insertInto('platform.audit_log')
      .values({
        actor_kind: entry.actor.kind,
        actor_id: entry.actor.id ?? null,
        actor_roles: entry.actor.roles ?? null,
        action: entry.action,
        object_type: entry.object.type,
        object_id: entry.object.id ?? null,
        trip_id: entry.tripId ?? null,
        outcome: entry.outcome,
        // Serbest metin: kayıt değiştirilemediği için e-posta ve telefon yazılmadan önce maskelenir (LOG-02).
        reason: entry.reason === undefined ? null : scrubPersonal(entry.reason),
        before: entry.before === undefined ? null : JSON.stringify(mask(entry.before)),
        after: entry.after === undefined ? null : JSON.stringify(mask(entry.after)),
        request_id: meta?.requestId ?? null,
        // IP yalnız admin işlemlerinde tutulur (41 §3 audit_log.peer_ip): bağlantı adresi ve güvenilen vekilin bildirdiği
        // istemci adresi ayrı (NET-03, client-ip.ts).
        peer_ip: entry.actor.kind === 'admin' ? (meta?.peerIp ?? null) : null,
        declared_ip: entry.actor.kind === 'admin' ? (meta?.declaredIp ?? null) : null,
      })
      .execute();
  }
}
