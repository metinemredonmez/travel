// Cihaz bağlama (GRP-14; PRD §6.5; 43-api Akış 5; 43-openapi createDeviceLinkCode, linkDeviceWithCode;
// AUT-02, AUT-03, BUS-02, LOG-01, RES-01, SES-01, SES-02, SES-04, WEB-03).
// - Kod üretimi: yalnız misafir üye, kendi geçerli oturumundan; kayıtlı üye diğer cihazında hesabıyla girer (403).
//   Kod yanıtta bir kez görünür; yeni kod öncekini iptal eder.
// - Bağlama kimliksizdir: plan yoksa, kod yanlışsa, süresi dolmuş, kullanılmış ya da iptal edilmişse, kodu üreten
//   oturum kapandıysa ya da üye plandan çıktıysa aynı 400 `device-link-code-invalid` (plan varlığı sızdırılmaz).
//   Başarısız deneme plan + IP başına sayılır; 10 dakikada 5. başarısızlıkta plandaki bütün açık kodlar iptal olur ve
//   `device_link.bruteforce` güvenlik olayı yazılır. Kapıda IP başına ayrıca 10 dakikada 20 (`device-link`). Origin
//   denetimi platform kapısında (WEB-03).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Response } from 'express';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { DeviceLinks, GuestSessions, type IssuedSession, normalizeDeviceLinkCode } from '../identity/index.js';
import { checkGate } from './policy.js';
import { auditActor, gateProblem, inTrip } from './scope.js';

@Injectable()
export class DeviceLinking {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly links: DeviceLinks,
    private readonly guests: GuestSessions,
    private readonly limiter: RateLimiter,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
  ) {}

  async createCode(principal: Principal, tripId: string): Promise<Schemas['DeviceLinkCode']> {
    const issued = await inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('createDeviceLinkCode', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      if (principal.kind !== 'guest') throw new ProblemException(Problems.forbidden());
      const code = await this.links.create(trx, tripId, me.memberId, principal.sessionId);
      await this.audit.record(trx, {
        actor: auditActor(principal, me.role),
        action: 'trips.device_link.create',
        object: { type: 'trip_member', id: me.memberId },
        tripId,
        outcome: 'success',
      });
      return code;
    });
    return { code: issued.code, expiresAt: issued.expiresAt.toISOString(), createdAt: issued.createdAt.toISOString() };
  }

  async link(tripId: string, rawCode: string, ip: string, res: Response): Promise<Schemas['DeviceLinkResult']> {
    const code = normalizeDeviceLinkCode(rawCode);
    const linked =
      code === null || !UUID_V7_PATTERN.test(tripId)
        ? null
        : await this.db.transaction().execute(async (trx): Promise<{ memberId: string; session: IssuedSession } | null> => {
            const open = await this.links.findOpen(trx, tripId, code);
            if (!open) return null;
            const { rows } = await sql<{ ok: boolean }>`
              SELECT trips.device_link_target_ok(${tripId}::uuid, ${open.memberId}::uuid) AS ok`.execute(trx);
            if (rows[0]?.ok !== true) return null;
            const session = await this.links.complete(trx, open, tripId);
            await this.audit.record(trx, {
              actor: { kind: 'guest', id: open.memberId, roles: ['guest'] },
              action: 'trips.device_link.consume',
              object: { type: 'trip_member', id: open.memberId },
              tripId,
              outcome: 'success',
            });
            return { memberId: open.memberId, session };
          });
    if (linked === null) {
      await this.failed(tripId, ip);
      throw new ProblemException(Problems.deviceLinkCodeInvalid());
    }
    const csrfToken = this.guests.writeCookies(res, linked.session);
    void this.security.emit({
      type: 'device_link.linked',
      severity: 'info',
      decision: 'allow',
      actor: { kind: 'guest', id: linked.memberId },
      details: { tripId },
    });
    return { tripId, memberId: linked.memberId, role: 'guest', sessionType: 'guest', csrfToken };
  }

  /** Başarısız deneme plan + IP başına sayılır; sınırda plandaki açık kodlar iptal (AUT-02, RES-01). */
  private async failed(tripId: string, ip: string): Promise<void> {
    const valid = UUID_V7_PATTERN.test(tripId);
    // Bozuk kimlik anahtara ham girmez (uzunluk sınırsız olabilir); hepsi tek kovada sayılır.
    let decision;
    try {
      decision = await this.limiter.consume('device-link-fail', `trip:${valid ? tripId : 'invalid'}|ip:${ip}`);
    } catch {
      // Sayaç yoksa deneme sınırlanamaz: kapalı kal (fail-closed).
      throw new ProblemException(Problems.serviceUnavailable(5));
    }
    if (decision.remaining > 0) return;
    const revoked = valid ? await this.links.revokeOpenInTrip(tripId) : 0;
    if (decision.allowed) {
      void this.security.emit({
        type: 'device_link.bruteforce',
        severity: 'medium',
        decision: 'deny',
        reasonCode: 'failed_attempts',
        actor: { kind: 'anonymous' },
        details: { tripId: valid ? tripId : null, revokedCodes: revoked },
      });
    }
  }
}
