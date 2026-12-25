// Web oturumu (43-api §3 kimlik bilgisi matrisi; SES-01, SES-02, SES-04).
// Token 256 bit; çerezde ham değer, veritabanında SHA-256. Boşta 7 gün (kayan), mutlak 30 gün.
// Her istekte sunucu tarafında kontrol edilir: iptal, süre ve hesap durumu.
// İki çerez birlikte gelirse geçerli kullanıcı oturumu kazanır; yoksa plana bağlı misafir oturumu denenir
// (GRP-03; misafir oturumu üretimi guest-sessions.ts).
import { Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import { ANONYMOUS, GUEST_COOKIE, type Principal, type PrincipalResolver, SESSION_COOKIE } from '../../platform/access.js';
import type { ApiConfig } from '../../platform/config.js';
import { appendCookie, clearCookie, singleCookie } from '../../platform/cookies.js';
import { CSRF_COOKIE, issueCsrfToken } from '../../platform/csrf.js';
import type { Database, Db } from '../../platform/database.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { newSessionToken, SESSION_TOKEN, sessionTokenHash } from './credentials.js';
import { MobileSessions } from './mobile-sessions.js';

/** Kayan süre her istekte değil, en çok 5 dakikada bir yazılır (yazma yükü). */
const TOUCH_INTERVAL_MS = 5 * 60_000;

export interface IssuedSession {
  id: string;
  token: string;
  createdAt: Date;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

@Injectable()
export class Sessions implements PrincipalResolver {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly mobile: MobileSessions,
  ) {}

  async resolve(req: Request): Promise<Principal> {
    const user = await this.resolveUser(req);
    return user.kind === 'user' ? user : this.resolveGuest(req);
  }

  /** Mobil Bearer (SES-M; mobile-sessions.ts). */
  resolveBearer(req: Request): Promise<Principal> {
    return this.mobile.resolveBearer(req);
  }

  /**
   * Misafir oturumu (GRP-03 AC2): iptal edilmemiş, süresi geçmemiş ve üyelik hâlâ etkin (çıkarılmamış, plan
   * silinmemiş). Üyelik her istekte denetlenir; çıkarılan misafirin çerezi bir sonraki istekte anonim sayılır.
   * Boşta 30 gün (kayan), mutlak tavan oturum satırında (en çok 180 gün; veritabanı kısıtı).
   */
  async resolveGuest(req: Request): Promise<Principal> {
    const token = singleCookie(req, GUEST_COOKIE);
    if (token === undefined || !SESSION_TOKEN.test(token)) return ANONYMOUS;
    const row = await this.db
      .selectFrom('identity.session as s')
      .select(['s.id', 's.guest_trip_id', 's.guest_member_id', 's.last_seen_at'])
      .select(sql<boolean>`trips.guest_member_is_active(s.guest_trip_id, s.guest_member_id)`.as('active'))
      .where('s.token_hash', '=', sessionTokenHash(token))
      .where('s.kind', '=', 'guest')
      .where('s.revoked_at', 'is', null)
      .where('s.idle_expires_at', '>', sql<Date>`now()`)
      .where('s.absolute_expires_at', '>', sql<Date>`now()`)
      .executeTakeFirst();
    if (!row?.active || row.guest_trip_id === null || row.guest_member_id === null) return ANONYMOUS;
    if (Date.now() - row.last_seen_at.getTime() > TOUCH_INTERVAL_MS) {
      await this.db
        .updateTable('identity.session')
        .set({
          last_seen_at: sql<Date>`now()`,
          idle_expires_at: sql<Date>`least(now() + interval '30 days', absolute_expires_at)`,
        })
        .where('id', '=', row.id)
        .execute();
    }
    return { kind: 'guest', memberId: row.guest_member_id, tripId: row.guest_trip_id, sessionId: row.id };
  }

  private async resolveUser(req: Request): Promise<Principal> {
    const token = singleCookie(req, SESSION_COOKIE);
    if (token === undefined || !SESSION_TOKEN.test(token)) return ANONYMOUS;
    const row = await this.db
      .selectFrom('identity.session as s')
      .innerJoin('identity.app_user as u', 'u.id', 's.user_id')
      .select(['s.id', 's.user_id', 's.last_seen_at', 's.authenticated_at', 's.password_only', 'u.status'])
      .where('s.token_hash', '=', sessionTokenHash(token))
      .where('s.kind', '=', 'user')
      .where('s.revoked_at', 'is', null)
      .where('s.idle_expires_at', '>', sql<Date>`now()`)
      .where('s.absolute_expires_at', '>', sql<Date>`now()`)
      // Askıya alınmış hesabın oturumu geçersizdir (SES-04).
      .where('u.status', '<>', 'suspended')
      .executeTakeFirst();
    if (!row?.user_id) return ANONYMOUS;
    if (Date.now() - row.last_seen_at.getTime() > TOUCH_INTERVAL_MS) {
      await this.db
        .updateTable('identity.session')
        .set({
          last_seen_at: sql<Date>`now()`,
          idle_expires_at: sql<Date>`least(now() + interval '7 days', absolute_expires_at)`,
        })
        .where('id', '=', row.id)
        .execute();
    }
    return {
      kind: 'user',
      userId: row.user_id,
      sessionId: row.id,
      authenticatedAt: row.authenticated_at,
      ...(row.password_only ? { passwordOnly: true as const } : {}),
      ...(row.status === 'pending_deletion' ? { pendingDeletion: true } : {}),
    };
  }

  /**
   * Yeni oturum açar; varsa önceki oturum aynı transaction'da `rotated` olarak iptal edilir (SES-02).
   * `authenticated`: bu istekte kimlik doğrulandı (kod ile giriş); doğrulama anı şimdi. Değilse (ör. misafir
   * üyeliğini bağlarken döndürme) önceki oturumun doğrulama anı taşınır: döndürme yeniden doğrulama sayılmaz.
   * `passwordOnly`: kimlik yalnız şifreyle doğrulandı (G-69); döndürmede o da taşınır.
   */
  async issue(
    trx: Transaction<Database>,
    userId: string,
    previousSessionId: string | undefined,
    opts: { authenticated?: boolean; passwordOnly?: boolean } = {},
  ): Promise<IssuedSession> {
    let authenticatedAt: Date | undefined;
    let passwordOnly = opts.authenticated === true && opts.passwordOnly === true;
    if (!opts.authenticated && previousSessionId !== undefined) {
      const prev = await trx
        .selectFrom('identity.session')
        .select(['authenticated_at', 'password_only'])
        .where('id', '=', previousSessionId)
        .executeTakeFirst();
      authenticatedAt = prev?.authenticated_at;
      passwordOnly = prev?.password_only ?? false;
    }
    if (previousSessionId !== undefined) {
      await trx
        .updateTable('identity.session')
        .set({ revoked_at: sql<Date>`now()`, revoke_reason: 'rotated' })
        .where('id', '=', previousSessionId)
        .where('revoked_at', 'is', null)
        .execute();
    }
    const { token, hash } = newSessionToken();
    const row = await trx
      .insertInto('identity.session')
      .values({
        token_hash: hash,
        kind: 'user',
        user_id: userId,
        guest_trip_id: null,
        guest_member_id: null,
        idle_expires_at: sql<Date>`now() + interval '7 days'`,
        absolute_expires_at: sql<Date>`now() + interval '30 days'`,
        rotated_from_id: previousSessionId ?? null,
        revoked_at: null,
        revoke_reason: null,
        user_agent_family: null,
        ...(authenticatedAt === undefined ? {} : { authenticated_at: authenticatedAt }),
        password_only: passwordOnly,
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

  async revoke(sessionId: string): Promise<void> {
    await this.db
      .updateTable('identity.session')
      .set({ revoked_at: sql<Date>`now()`, revoke_reason: 'logout' })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.db
      .updateTable('identity.session')
      .set({ revoked_at: sql<Date>`now()`, revoke_reason: 'logout' })
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  /** Şifre değişince (SES-04; G-69) bu oturum dışındaki bütün web oturumları kapanır. */
  async revokeOthers(trx: Transaction<Database>, userId: string, keepSessionId: string): Promise<void> {
    await trx
      .updateTable('identity.session')
      .set({ revoked_at: sql<Date>`now()`, revoke_reason: 'security' })
      .where('user_id', '=', userId)
      .where('id', '<>', keepSessionId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  /** `__Host-sid` (HttpOnly, Lax) ve `__Host-csrf` (JS okur, Strict). Döner: istemciye verilecek CSRF değeri. */
  writeCookies(res: Response, session: IssuedSession): string {
    const maxAge = Math.max(0, Math.floor((session.absoluteExpiresAt.getTime() - Date.now()) / 1000));
    const csrf = issueCsrfToken(this.config.csrfKey, session.id);
    appendCookie(res, SESSION_COOKIE, session.token, { httpOnly: true, sameSite: 'Lax', maxAgeSeconds: maxAge });
    appendCookie(res, CSRF_COOKIE, csrf, { httpOnly: false, sameSite: 'Strict', maxAgeSeconds: maxAge });
    return csrf;
  }

  /** CSRF çerezini mevcut kullanıcı oturumuna yeniden bağlar (ör. idempotent tekrar; çerez kaybolmuş olabilir). */
  writeCsrf(res: Response, sessionId: string, maxAgeSeconds = 7 * 24 * 3600): string {
    const csrf = issueCsrfToken(this.config.csrfKey, sessionId);
    appendCookie(res, CSRF_COOKIE, csrf, { httpOnly: false, sameSite: 'Strict', maxAgeSeconds });
    return csrf;
  }

  /** `keepCsrf`: tarayıcıda geçerli misafir oturumu kalıyorsa CSRF çerezi silinmez, ona bağlanarak yeniden yazılır. */
  clearCookies(res: Response, keepCsrf = false): void {
    clearCookie(res, SESSION_COOKIE, { httpOnly: true, sameSite: 'Lax' });
    if (!keepCsrf) clearCookie(res, CSRF_COOKIE, { httpOnly: false, sameSite: 'Strict' });
  }
}
