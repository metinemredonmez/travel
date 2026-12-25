// Güvenlik olayları (40 §14.7, 41 platform.security_event; LOG-01, LOG-02).
// Olay yazımı asıl işlemi bozmaz: ayrı bağlantıda, en iyi çabayla yazılır; yazılamazsa yapılandırılmış
// log'a düşer. Olay şekli learning-eng/apps/api/src/security/security-events.ts'ten uyarlandı.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Db } from './database.js';
import { mask } from './redaction.js';
import { currentRequest, currentTrace } from './request-context.js';
import type { SecurityEventType } from './security-event-types.js';
import { DATABASE } from './tokens.js';

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';
export type ActorKind = 'user' | 'guest' | 'admin' | 'service' | 'anonymous';

export interface SecurityEventInput {
  /** Kapalı listeden (security-event-types.ts); panel adı ve grubu oradan gelir. */
  type: SecurityEventType;
  severity: Severity;
  decision?: 'allow' | 'deny' | 'error';
  /** Sabit kod; serbest metin değil. */
  reasonCode?: string;
  /** Yalnız sunucunun doğruladığı aktör; istek gövdesinden gelen kimlik değil. */
  actor?: { kind: ActorKind; id?: string };
  /** Ham e-posta yerine HMAC (41 §3). */
  subjectHmac?: Buffer;
  /** Maskelenerek yazılır. */
  details?: Record<string, unknown>;
}

const TYPE = /^[a-z_]+(\.[a-z_]+)+$/;

@Injectable()
export class SecurityEvents {
  private readonly logger = new Logger('SecurityEvent');

  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /** Asla hata fırlatmaz; çağıran `void` ile bekletmeden bırakabilir. */
  async emit(event: SecurityEventInput): Promise<void> {
    const meta = currentRequest();
    const details = event.details === undefined ? null : (mask(event.details) as Record<string, unknown>);
    const entry = {
      eventType: event.type,
      severity: event.severity,
      decision: event.decision,
      reasonCode: event.reasonCode,
      actor: event.actor,
      requestId: meta?.requestId,
      // API → worker → SIEM korelasyonu (LOG-01; P-08).
      traceId: currentTrace()?.traceId,
      method: meta?.method,
      route: meta?.route,
      details,
    };
    if (event.severity === 'high' || event.severity === 'critical') this.logger.warn(entry);
    else this.logger.log(entry);
    if (!TYPE.test(event.type)) {
      this.logger.error({ event: 'security_event.invalid_type', requestId: meta?.requestId });
      return;
    }
    try {
      await this.db
        .insertInto('platform.security_event')
        .values({
          event_type: event.type,
          severity: event.severity,
          decision: event.decision ?? null,
          reason_code: event.reasonCode ?? null,
          actor_kind: event.actor?.kind ?? null,
          actor_id: event.actor?.id ?? null,
          subject_hmac: event.subjectHmac ?? null,
          peer_ip: meta?.peerIp ?? null,
          declared_ip: meta?.declaredIp ?? null,
          route: meta?.route ?? null,
          request_id: meta?.requestId ?? null,
          details: details === null ? null : JSON.stringify(details),
        })
        .execute();
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      this.logger.error({ event: 'security_event.write_failed', requestId: meta?.requestId, code });
    }
  }
}
