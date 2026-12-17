// Hesap silme talebi ve geri alma (ACC-05; 41 §15.2; 43-openapi deleteMe, restoreMe; SES-04, AUT-05, LOG-01).
// Kimlik parametreyle gelmez: SQL fonksiyonları aktör bağlamını (`withActor`) okur. Talep, oturum iptali, bilgilendirme
// e-postası ve denetim kaydı aynı transaction'dadır. Kalıcı silme worker'dadır (account-purge.handler).
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { withActor } from '../../platform/actor-context.js';
import { Analytics } from '../../platform/analytics.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { Db } from '../../platform/database.js';
import type { Principal } from '../../platform/principal.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { DATABASE } from '../../platform/tokens.js';
import { EmailOutbox } from '../notifications/index.js';
import { MobileSessions } from './mobile-sessions.js';

type UserPrincipal = Extract<Principal, { kind: 'user' }>;

@Injectable()
export class AccountDeletion {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly emails: EmailOutbox,
    private readonly audit: AuditRecorder,
    private readonly security: SecurityEvents,
    private readonly mobile: MobileSessions,
    private readonly analytics: Analytics,
  ) {}

  /** Silmeyi 14 gün sonraya planlar; döner: kalıcı silme anı. Bekleyen hesapta aynı anı döner. */
  async request(p: UserPrincipal): Promise<Date> {
    const out = await withActor(this.db, p, async (trx) => {
      const { rows } = await sql<{ outcome: string; scheduled_at: Date | null; request_id: string | null }>`
        SELECT * FROM identity.request_account_deletion()`.execute(trx);
      const row = rows[0];
      if (!row || row.outcome === 'unavailable' || row.scheduled_at === null) throw new ProblemException(Problems.unauthenticated());
      // AC3, SES-04: web oturumları SQL'de kapandı; mobil aileler de aynı transaction'da (bu istekteki dahil).
      await this.mobile.revokeAllForUser(p.userId, 'account_deleted', trx);
      // PLT-01: analitik olay satırları silme talebinde gider (bekleyen hesapta yenisi yazılmaz).
      await this.analytics.forget(trx, p.userId);
      if (row.outcome === 'scheduled' && row.request_id !== null) {
        const user = await trx.selectFrom('identity.app_user').select('email_normalized').where('id', '=', p.userId).executeTakeFirst();
        // Hesap sahibine haber (yetkisiz silmeye karşı da): tarih ve geri alma yolu. Adres yoksa e-posta yok.
        if (user?.email_normalized) {
          await this.emails.enqueueAccountDeletionScheduled(trx, {
            to: user.email_normalized,
            effectiveAt: row.scheduled_at,
            requestId: row.request_id,
          });
        }
        await this.audit.record(trx, {
          actor: { kind: 'user', id: p.userId },
          action: 'identity.user.delete_request',
          object: { type: 'deletion_request', id: row.request_id },
          outcome: 'success',
          after: { effectiveAt: row.scheduled_at.toISOString() },
        });
      }
      return row;
    });
    if (out.outcome === 'scheduled') {
      void this.security.emit({
        type: 'account.deletion.requested',
        severity: 'info',
        decision: 'allow',
        actor: { kind: 'user', id: p.userId },
      });
    }
    return out.scheduled_at as Date;
  }

  /** 14 gün dolmadan silmeyi geri alır. Bekleyen talep yoksa ya da süre dolduysa 409 `invalid-state`. */
  async restore(p: UserPrincipal): Promise<void> {
    await withActor(this.db, p, async (trx) => {
      const { rows } = await sql<{ r: string }>`SELECT identity.restore_account() AS r`.execute(trx);
      const result = rows[0]?.r;
      if (result === 'expired') throw new ProblemException(Problems.invalidState('Bekleme süresi doldu; hesap silme geri alınamaz.'));
      if (result !== 'restored') throw new ProblemException(Problems.invalidState('Silinmek üzere bekleyen bir hesap yok.'));
      await this.audit.record(trx, {
        actor: { kind: 'user', id: p.userId },
        action: 'identity.user.restore',
        object: { type: 'user', id: p.userId },
        outcome: 'success',
      });
    });
    void this.security.emit({
      type: 'account.deletion.cancelled',
      severity: 'info',
      decision: 'allow',
      actor: { kind: 'user', id: p.userId },
    });
  }
}
