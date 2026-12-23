// Admin oturumu (ADM-S; 43-api §10, 41 §3 admin_session). SES-01, SES-02, SES-04.
// Token 256 bit; çerezde ham değer, veritabanında SHA-256. Boşta 30 dk (kayan), mutlak 8 saat (veritabanı kısıtı).
// Her istekte sunucu tarafında: iptal, süre, admin durumu ve güncel roller (SES-02, AZ-05). Admin devre dışı kalınca ya
// da rolü düşünce oturum veritabanı tetikleyicisiyle aynı transaction'da iptal olur (0060).
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AdminRoleName } from '@travel/contract/operations';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import {
  ADMIN_CSRF_COOKIE,
  ADMIN_LOCAL_ISSUER,
  ADMIN_SESSION_COOKIE,
  type AdminPrincipal,
  type AdminPrincipalResolver,
} from '../../platform/admin-access.js';
import type { AdminConfig } from '../../platform/config.js';
import { appendCookie, clearCookie, singleCookie } from '../../platform/cookies.js';
import { issueCsrfToken } from '../../platform/csrf.js';
import type { Database, Db } from '../../platform/database.js';
import { ADMIN_CONFIG, DATABASE } from '../../platform/tokens.js';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** Kayan süre en çok dakikada bir yazılır (30 dakikalık pencerede yeterli; yazma yükü). */
const TOUCH_INTERVAL_MS = 60_000;
const IDLE_MINUTES = 30;
/** Panelin kendiliğinden yenilediği istek (kimse bir şey yapmadı): oturumun boşta kalma süresini uzatmaz (SES-03). */
const BACKGROUND_HEADER = 'x-background-refresh';
const ABSOLUTE_HOURS = 8;
const ROLES: readonly AdminRoleName[] = ['ops_editor', 'ops_verifier', 'moderator', 'support', 'admin'];

export function adminTokenHash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

interface SessionRow {
  id: string;
  admin_user_id: string;
  amr: string[];
  authenticated_at: Date;
  last_reauth_at: Date | null;
  idle_expires_at: Date;
  absolute_expires_at: Date;
  email: string;
  display_name: string;
  idp_issuer: string;
  roles: string[];
}

function principalOf(row: SessionRow): AdminPrincipal {
  return {
    kind: 'admin',
    adminId: row.admin_user_id,
    sessionId: row.id,
    email: row.email,
    displayName: row.display_name,
    roles: row.roles.filter((r): r is AdminRoleName => (ROLES as readonly string[]).includes(r)),
    amr: row.amr,
    authMethod: row.idp_issuer === ADMIN_LOCAL_ISSUER ? 'password' : 'sso',
    mfaAt: row.last_reauth_at !== null && row.last_reauth_at > row.authenticated_at ? row.last_reauth_at : row.authenticated_at,
    lastReauthAt: row.last_reauth_at,
    idleExpiresAt: row.idle_expires_at,
    absoluteExpiresAt: row.absolute_expires_at,
  };
}

export interface IssuedAdminSession {
  id: string;
  token: string;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

@Injectable()
export class AdminSessions implements AdminPrincipalResolver {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CONFIG) private readonly config: AdminConfig,
  ) {}

  async resolve(req: Request): Promise<AdminPrincipal | null> {
    const token = singleCookie(req, ADMIN_SESSION_COOKIE);
    if (token === undefined || !TOKEN.test(token)) return null;
    const row = await this.query(this.db).where('s.token_hash', '=', adminTokenHash(token)).executeTakeFirst();
    if (!row) return null;
    let idleExpiresAt = row.idle_expires_at;
    if (req.headers[BACKGROUND_HEADER] === undefined && Date.now() - row.last_seen_at.getTime() > TOUCH_INTERVAL_MS) {
      const touched = await this.db
        .updateTable('identity.admin_session')
        .set({
          last_seen_at: sql<Date>`now()`,
          idle_expires_at: sql<Date>`least(now() + make_interval(mins => ${IDLE_MINUTES}), absolute_expires_at)`,
        })
        .where('id', '=', row.id)
        .where('revoked_at', 'is', null)
        .returning('idle_expires_at')
        .executeTakeFirst();
      // Bu arada iptal edildiyse (çıkış, devre dışı bırakma) istek kimliksiz sayılır.
      if (!touched) return null;
      idleExpiresAt = touched.idle_expires_at;
    }
    return principalOf({ ...row, idle_expires_at: idleExpiresAt });
  }

  /** Açık oturumu kimliğiyle okur (giriş ve yeniden doğrulama yanıtı; aynı kurallar). */
  async load(db: Db | Transaction<Database>, sessionId: string): Promise<AdminPrincipal | null> {
    const row = await this.query(db).where('s.id', '=', sessionId).executeTakeFirst();
    return row ? principalOf(row) : null;
  }

  private query(db: Db | Transaction<Database>) {
    return db
      .selectFrom('identity.admin_session as s')
      .innerJoin('identity.admin_user as u', 'u.id', 's.admin_user_id')
      .select([
        's.id',
        's.admin_user_id',
        's.amr',
        's.authenticated_at',
        's.last_seen_at',
        's.last_reauth_at',
        's.idle_expires_at',
        's.absolute_expires_at',
        'u.email',
        'u.display_name',
        'u.idp_issuer',
      ])
      .select(
        sql<string[]>`coalesce((SELECT array_agg(r.role ORDER BY r.role) FROM identity.admin_role_assignment r
          WHERE r.admin_user_id = s.admin_user_id AND r.revoked_at IS NULL), '{}')`.as('roles'),
      )
      .where('s.revoked_at', 'is', null)
      .where('s.idle_expires_at', '>', sql<Date>`now()`)
      .where('s.absolute_expires_at', '>', sql<Date>`now()`)
      .where('u.status', '=', 'active');
  }

  /** Yeni oturum (SES-02: girişte her zaman yeni token; eskisi varsa aynı transaction'da iptal edilir). */
  async issue(
    trx: Transaction<Database>,
    p: { adminId: string; amr: string[]; acr: string | null; authenticatedAt: Date; replaces: string | null },
  ): Promise<IssuedAdminSession> {
    if (p.replaces !== null) await this.revokeIn(trx, p.replaces, 'logout');
    const token = randomBytes(32).toString('base64url');
    const row = await trx
      .insertInto('identity.admin_session')
      .values({
        token_hash: adminTokenHash(token),
        admin_user_id: p.adminId,
        amr: p.amr,
        acr: p.acr,
        authenticated_at: p.authenticatedAt,
        idle_expires_at: sql<Date>`now() + make_interval(mins => ${IDLE_MINUTES})`,
        absolute_expires_at: sql<Date>`now() + make_interval(hours => ${ABSOLUTE_HOURS})`,
      })
      .returning(['id', 'idle_expires_at', 'absolute_expires_at'])
      .executeTakeFirstOrThrow();
    return { id: row.id, token, idleExpiresAt: row.idle_expires_at, absoluteExpiresAt: row.absolute_expires_at };
  }

  /** Yeniden doğrulama anı (ADM-07 AC2): yalnız açık oturumda ve IdP'deki doğrulama anıyla (geleceğe yazılamaz; 0060). */
  async markReauth(trx: Transaction<Database>, sessionId: string, at: Date): Promise<boolean> {
    // Geri gitmez ve oturumdan önceye düşmez (0060 tetikleyicisi ve kısıtı); `at` çağıranda şimdiye kırpılır.
    const r = await trx
      .updateTable('identity.admin_session')
      .set({ last_reauth_at: sql<Date>`greatest(${at}::timestamptz, created_at, coalesce(last_reauth_at, created_at))` })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .where('absolute_expires_at', '>', sql<Date>`now()`)
      .executeTakeFirst();
    return Number(r.numUpdatedRows) === 1;
  }

  async revoke(sessionId: string, reason: 'logout' | 'security'): Promise<void> {
    await this.db.transaction().execute((trx) => this.revokeIn(trx, sessionId, reason));
  }

  private async revokeIn(trx: Transaction<Database>, sessionId: string, reason: 'logout' | 'security'): Promise<void> {
    await trx
      .updateTable('identity.admin_session')
      .set({ revoked_at: sql<Date>`now()`, revoke_reason: reason })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  /** Oturum ve CSRF çerezi; ömür mutlak süreye kadar (çerez tarayıcıda kalsa da sunucu süreyi denetler). */
  writeCookies(res: Response, session: IssuedAdminSession): string {
    const maxAge = Math.max(1, Math.floor((session.absoluteExpiresAt.getTime() - Date.now()) / 1000));
    appendCookie(res, ADMIN_SESSION_COOKIE, session.token, { httpOnly: true, sameSite: 'Strict', maxAgeSeconds: maxAge });
    return this.writeCsrf(res, session.id, maxAge);
  }

  writeCsrf(res: Response, sessionId: string, maxAgeSeconds: number): string {
    const csrf = issueCsrfToken(this.config.csrfKey, sessionId);
    appendCookie(res, ADMIN_CSRF_COOKIE, csrf, { httpOnly: true, sameSite: 'Strict', maxAgeSeconds });
    return csrf;
  }

  clearCookies(res: Response): void {
    clearCookie(res, ADMIN_SESSION_COOKIE, { httpOnly: true, sameSite: 'Strict' });
    clearCookie(res, ADMIN_CSRF_COOKIE, { httpOnly: true, sameSite: 'Strict' });
  }
}
