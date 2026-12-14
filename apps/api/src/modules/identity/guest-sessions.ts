// Plana bağlı misafir oturumu (GRP-03 AC2–AC3; 41 §3.2; SES-01, SES-02, SES-04).
// Hesapsız katılımcı yalnız bir planın bir üyeliğine bağlanır: oturum satırında plan ve üye kimliği değişmez
// (veritabanı tetikleyicisi). Token 256 bit; çerezde ham değer (`__Host-gsid`, HttpOnly, Lax), veritabanında
// SHA-256. Boşta 30 gün (kullanıldıkça uzar), mutlak 180 gün (Varsayım; 43-api GRP-03 notu). CSRF aynı çift
// çerez düzeniyle misafir oturum kimliğine bağlanır. Bir misafir üyenin en çok 3 etkin oturumu olur: yenisi
// açılırken en eskileri `rotated` olarak kapanır; sınır veritabanında da zorlanır (eşzamanlı açılışta da).
import { Injectable, Inject } from '@nestjs/common';
import type { Response } from 'express';
import { sql, type Transaction } from 'kysely';
import { GUEST_COOKIE } from '../../platform/access.js';
import type { ApiConfig } from '../../platform/config.js';
import { appendCookie, clearCookie } from '../../platform/cookies.js';
import { CSRF_COOKIE, issueCsrfToken } from '../../platform/csrf.js';
import type { Database, Db } from '../../platform/database.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { newSessionToken } from './credentials.js';
import type { IssuedSession } from './sessions.js';

/** Yeni oturumla birlikte en çok bu kadar eski oturum açık kalır (toplam 3). */
const KEEP_PREVIOUS = 2;

/** `security`: e-posta doğrulamasından önce açılmış oturumlar (ACC-04 dönüş); `rotated`: yerini başka oturum aldı. */
export type GuestRevokeReason = 'logout' | 'rotated' | 'member_removed' | 'security';

@Injectable()
export class GuestSessions {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  /**
   * Çağıranın transaction'ında misafir oturumu açar. Üyeliğin etkin bir misafir üyeliği olduğunu tetikleyici
   * denetler (değilse kısıt hatası). Aynı üyeye eşzamanlı iki açılış danışma kilidiyle sıraya girer.
   */
  async issue(trx: Transaction<Database>, tripId: string, memberId: string): Promise<IssuedSession> {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`guest-session:${memberId}`}, 0))`.execute(trx);
    await sql`UPDATE identity.session SET revoked_at = now(), revoke_reason = 'rotated'
               WHERE id IN (SELECT id FROM identity.session
                             WHERE kind = 'guest' AND guest_member_id = ${memberId} AND revoked_at IS NULL
                               AND idle_expires_at > now() AND absolute_expires_at > now()
                             ORDER BY created_at DESC, id DESC OFFSET ${KEEP_PREVIOUS})`.execute(trx);
    const { token, hash } = newSessionToken();
    const row = await trx
      .insertInto('identity.session')
      .values({
        token_hash: hash,
        kind: 'guest',
        user_id: null,
        guest_trip_id: tripId,
        guest_member_id: memberId,
        idle_expires_at: sql<Date>`now() + interval '30 days'`,
        absolute_expires_at: sql<Date>`now() + interval '180 days'`,
        rotated_from_id: null,
        revoked_at: null,
        revoke_reason: null,
        user_agent_family: null,
      })
      .returning(['id', 'created_at', 'idle_expires_at', 'absolute_expires_at'])
      .executeTakeFirstOrThrow();
    return {
      id: row.id,
      token,
      createdAt: row.created_at,
      idleExpiresAt: row.idle_expires_at,
      absoluteExpiresAt: row.absolute_expires_at,
    };
  }

  /** Tek oturumu kapatır (çağıranın transaction'ında ya da kendi bağlantısıyla). */
  async revoke(sessionId: string, reason: GuestRevokeReason, trx?: Transaction<Database>): Promise<void> {
    await (trx ?? this.db)
      .updateTable('identity.session')
      .set({ revoked_at: sql<Date>`now()`, revoke_reason: reason })
      .where('id', '=', sessionId)
      .where('kind', '=', 'guest')
      .where('revoked_at', 'is', null)
      .execute();
  }

  /** Misafir üyenin bütün oturumları (çıkış `scope=all`, hesaba yükseltme, ilk e-posta doğrulaması). */
  async revokeAllForMember(memberId: string, reason: GuestRevokeReason, trx?: Transaction<Database>): Promise<void> {
    await (trx ?? this.db)
      .updateTable('identity.session')
      .set({ revoked_at: sql<Date>`now()`, revoke_reason: reason })
      .where('kind', '=', 'guest')
      .where('guest_member_id', '=', memberId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  /** `__Host-gsid` (HttpOnly, Lax) ve `__Host-csrf` (JS okur, Strict). Döner: istemciye verilecek CSRF değeri. */
  writeCookies(res: Response, session: IssuedSession): string {
    const maxAge = Math.max(0, Math.floor((session.absoluteExpiresAt.getTime() - Date.now()) / 1000));
    appendCookie(res, GUEST_COOKIE, session.token, { httpOnly: true, sameSite: 'Lax', maxAgeSeconds: maxAge });
    return this.writeCsrf(res, session.id, maxAge);
  }

  /** CSRF çerezini misafir oturumuna bağlar (ör. aynı tarayıcıda kullanıcı çıkış yaptığında). */
  writeCsrf(res: Response, sessionId: string, maxAgeSeconds = 30 * 24 * 3600): string {
    const csrf = issueCsrfToken(this.config.csrfKey, sessionId);
    appendCookie(res, CSRF_COOKIE, csrf, { httpOnly: false, sameSite: 'Strict', maxAgeSeconds });
    return csrf;
  }

  clearCookies(res: Response): void {
    this.clearSessionCookie(res);
    clearCookie(res, CSRF_COOKIE, { httpOnly: false, sameSite: 'Strict' });
  }

  /** Yalnız misafir oturum çerezi; CSRF çerezi aynı yanıtta kullanıcı oturumuna bağlanıyorsa (ACC-04) dokunulmaz. */
  clearSessionCookie(res: Response): void {
    clearCookie(res, GUEST_COOKIE, { httpOnly: true, sameSite: 'Lax' });
  }
}
