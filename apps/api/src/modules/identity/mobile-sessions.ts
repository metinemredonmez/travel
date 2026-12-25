// Mobil oturum (SES-M; 43-api §3 Akış 3; 41 §10.5; 40 ADR-005; SES-01, SES-02, SES-04, SES-05, TOK-01, LOG-01).
//
// Giriş: yeni refresh ailesi + kök token; aynı istemcinin önceki ailesi `rotated` olarak kapanır (SES-02).
// Erişim JWT'si 15 dakika, imza çevrimdışı doğrulanır; yine de her istekte aile ve hesap durumu veritabanında denetlenir:
// çıkış, hesap silme ve tekrar kullanım tespiti erişimi HEMEN keser (SES-04), 15 dakika beklenmez.
//
// Yenileme (SES-05): token satırı ve ailesi kilitlenir.
// - Kullanılmamış token: kullanılmış işaretlenir, ardılı yazılır (tekil ardıllık: `UNIQUE (parent_id)`).
// - Kullanılmış token, ardılı henüz kullanılmamış ve kullanım 10 saniye içinde: eşzamanlı ikinci yenileme ya da yanıtı
//   kaybolan yenileme. Aynı ardıl yeniden verilir (ardıl türetilmiş değerdir, saklanmaz); yeni token doğmaz.
// - Diğer her tekrar: ailenin tamamı iptal (`reuse_detected`), yüksek önemli güvenlik olayı, 401.
// Tolerans penceresi sınırlıdır ve ardıl kullanıldığı anda kapanır: sınırsız tekrar toleransı yoktur.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request } from 'express';
import { sql, type Transaction } from 'kysely';
import { ANONYMOUS, type Principal } from '../../platform/access.js';
import type { ApiConfig, MobileAuthConfig } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import {
  ACCESS_TTL_SEC,
  AccessTokenError,
  bearerToken,
  newRefreshToken,
  REFRESH_TOKEN,
  refreshTokenHash,
  signAccessToken,
  successorRefreshToken,
  verifyAccessToken,
} from './mobile-tokens.js';

/** Eşzamanlı ya da yanıtı kaybolan yenilemenin aynı ardılı alabildiği süre (43-api §3 Varsayım: 10 sn). */
const REUSE_GRACE_SEC = 10;

export type MobileClient = 'ios' | 'android';
export type FamilyRevokeReason = 'logout' | 'rotated' | 'reuse_detected' | 'account_deleted' | 'security';

export interface MobileGrant {
  familyId: string;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  authenticatedAt: Date;
}

type RefreshOutcome =
  | { kind: 'ok'; grant: MobileGrant; userId: string; replayed: boolean }
  | { kind: 'fail'; reason: string; userId?: string }
  | { kind: 'reuse'; userId: string; familyId: string };

/** Yanıt gövdesindeki token çifti (43-openapi TokenPair). */
export function tokenPair(g: MobileGrant, nowMs = Date.now()): Schemas['TokenPair'] {
  return {
    tokenType: 'Bearer',
    accessToken: g.accessToken,
    expiresIn: ACCESS_TTL_SEC,
    refreshToken: g.refreshToken,
    refreshExpiresIn: Math.max(1, Math.floor((g.refreshExpiresAt.getTime() - nowMs) / 1000)),
  };
}

@Injectable()
export class MobileSessions {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly limiter: RateLimiter,
    private readonly security: SecurityEvents,
  ) {}

  get enabled(): boolean {
    return this.config.mobile !== null;
  }

  private cfg(): MobileAuthConfig {
    if (!this.config.mobile) throw new Error('mobil oturum yapılandırılmamış');
    return this.config.mobile;
  }

  /** Girişte, kimliği doğrulayan transaction'da: yeni aile ve kök refresh token. Önceki aile (verildiyse) kapanır. */
  async issue(
    trx: Transaction<Database>,
    userId: string,
    o: { client: MobileClient; deviceLabel: string | null; previousFamilyId?: string },
  ): Promise<MobileGrant> {
    const cfg = this.cfg();
    if (o.previousFamilyId !== undefined) await this.revoke(o.previousFamilyId, 'rotated', trx, userId);
    const family = await trx
      .insertInto('identity.refresh_token_family')
      .values({ user_id: userId, client: o.client, device_label: o.deviceLabel })
      .returning(['id', 'authenticated_at'])
      .executeTakeFirstOrThrow();
    const refreshToken = newRefreshToken();
    const row = await trx
      .insertInto('identity.refresh_token')
      .values({
        family_id: family.id,
        token_hash: refreshTokenHash(refreshToken),
        parent_id: null,
        expires_at: sql<Date>`now() + interval '30 days'`,
      })
      .returning('expires_at')
      .executeTakeFirstOrThrow();
    return {
      familyId: family.id,
      accessToken: this.access(cfg, userId, family.id, family.authenticated_at),
      refreshToken,
      refreshExpiresAt: row.expires_at,
      authenticatedAt: family.authenticated_at,
    };
  }

  private access(cfg: MobileAuthConfig, userId: string, familyId: string, authenticatedAt: Date): string {
    return signAccessToken(cfg, { userId, familyId, authTime: Math.floor(authenticatedAt.getTime() / 1000) }, Math.floor(Date.now() / 1000));
  }

  /** `POST /v1/auth/refresh` (SES-05). Başarısızlıkların hepsi aynı 401'dir; neden yalnız güvenlik olayında. */
  async refresh(token: string): Promise<Schemas['TokenPair']> {
    if (!this.config.mobile || !REFRESH_TOKEN.test(token)) return this.reject({ kind: 'fail', reason: 'malformed' });
    const cfg = this.config.mobile;
    const out = await this.db.transaction().execute(async (trx): Promise<RefreshOutcome> => {
      const t = await trx
        .selectFrom('identity.refresh_token as t')
        .innerJoin('identity.refresh_token_family as f', 'f.id', 't.family_id')
        .innerJoin('identity.app_user as u', 'u.id', 'f.user_id')
        .select(['t.id', 't.family_id', 't.used_at', 'f.user_id', 'f.revoked_at', 'f.authenticated_at', 'u.status'])
        .select(sql<boolean>`t.expires_at > now()`.as('live'))
        .select(sql<boolean>`f.absolute_expires_at IS NULL OR f.absolute_expires_at > now()`.as('family_live'))
        .select(sql<boolean>`t.used_at > now() - make_interval(secs => ${REUSE_GRACE_SEC})`.as('in_grace'))
        .where('t.token_hash', '=', refreshTokenHash(token))
        .forUpdate(['t', 'f'])
        .executeTakeFirst();
      if (!t) return { kind: 'fail', reason: 'unknown' };
      if (t.revoked_at !== null) return { kind: 'fail', reason: 'family_revoked', userId: t.user_id };
      if (t.status === 'suspended') return { kind: 'fail', reason: 'suspended', userId: t.user_id };
      // RES-01 ikinci boyut: aile başına dakikada 10 (43-api §7). Depo yoksa ret (fail-closed).
      await this.limiter.enforce('auth-refresh-family', `family:${t.family_id}`, { kind: 'user', id: t.user_id });
      if (!t.live || !t.family_live) return { kind: 'fail', reason: 'expired', userId: t.user_id };
      const successor = successorRefreshToken(this.config.identityPepper, t.family_id, token);

      if (t.used_at !== null) {
        const next = await trx
          .selectFrom('identity.refresh_token')
          .select(['used_at', 'expires_at'])
          .where('parent_id', '=', t.id)
          .executeTakeFirst();
        if (t.in_grace && next && next.used_at === null) {
          return {
            kind: 'ok',
            userId: t.user_id,
            replayed: true,
            grant: {
              familyId: t.family_id,
              accessToken: this.access(cfg, t.user_id, t.family_id, t.authenticated_at),
              refreshToken: successor,
              refreshExpiresAt: next.expires_at,
              authenticatedAt: t.authenticated_at,
            },
          };
        }
        await this.revoke(t.family_id, 'reuse_detected', trx);
        return { kind: 'reuse', userId: t.user_id, familyId: t.family_id };
      }

      await trx.updateTable('identity.refresh_token').set({ used_at: sql<Date>`now()` }).where('id', '=', t.id).execute();
      const row = await trx
        .insertInto('identity.refresh_token')
        .values({
          family_id: t.family_id,
          token_hash: refreshTokenHash(successor),
          parent_id: t.id,
          expires_at: sql<Date>`now() + interval '30 days'`,
        })
        .returning('expires_at')
        .executeTakeFirstOrThrow();
      return {
        kind: 'ok',
        userId: t.user_id,
        replayed: false,
        grant: {
          familyId: t.family_id,
          accessToken: this.access(cfg, t.user_id, t.family_id, t.authenticated_at),
          refreshToken: successor,
          refreshExpiresAt: row.expires_at,
          authenticatedAt: t.authenticated_at,
        },
      };
    });
    if (out.kind !== 'ok') return this.reject(out);
    if (out.replayed) {
      void this.security.emit({
        type: 'auth.refresh.replayed',
        severity: 'low',
        decision: 'allow',
        reasonCode: 'grace_window',
        actor: { kind: 'user', id: out.userId },
        details: { familyId: out.grant.familyId },
      });
    }
    return tokenPair(out.grant);
  }

  private reject(out: Exclude<RefreshOutcome, { kind: 'ok' }>): never {
    if (out.kind === 'reuse') {
      // SES-05: eski token aile döndükten sonra yeniden geldi; çalınmış olabilir. Aile kapandı.
      void this.security.emit({
        type: 'auth.refresh.reuse_detected',
        severity: 'high',
        decision: 'deny',
        reasonCode: 'reuse_detected',
        actor: { kind: 'user', id: out.userId },
        details: { familyId: out.familyId },
      });
    } else {
      void this.security.emit({
        type: 'auth.refresh.failed',
        severity: 'low',
        decision: 'deny',
        reasonCode: out.reason,
        actor: out.userId === undefined ? { kind: 'anonymous' } : { kind: 'user', id: out.userId },
      });
    }
    throw new ProblemException(Problems.unauthenticated(true));
  }

  /**
   * Bearer kimliği (SES-01): imza ve iddialar çevrimdışı, aile ve hesap durumu veritabanında. Geçersizse anonim; korunan
   * uçta erişim kapısı 401 + `WWW-Authenticate: Bearer error="invalid_token"` döner. Süresi dolmuş token olağandır (olay
   * yazılmaz); diğer doğrulama hatalarında neden isteğe yazılır, düşük önemli olayı hız sınırından sonra RateLimitGuard yazar.
   */
  async resolveBearer(req: Request): Promise<Principal> {
    const cfg = this.config.mobile;
    const token = bearerToken(req.headers.authorization);
    if (!cfg || token === undefined) return ANONYMOUS;
    let claims;
    try {
      claims = verifyAccessToken(cfg, token, Math.floor(Date.now() / 1000));
    } catch (err) {
      if (!(err instanceof AccessTokenError)) throw err;
      if (err.reason !== 'expired') req.bearerRejected = err.reason;
      return ANONYMOUS;
    }
    const row = await this.db
      .selectFrom('identity.refresh_token_family as f')
      .innerJoin('identity.app_user as u', 'u.id', 'f.user_id')
      .select(['u.status'])
      .where('f.id', '=', claims.familyId)
      .where('f.user_id', '=', claims.userId)
      .where('f.revoked_at', 'is', null)
      .where((eb) => eb.or([eb('f.absolute_expires_at', 'is', null), eb('f.absolute_expires_at', '>', sql<Date>`now()`)]))
      .where('u.status', '<>', 'suspended')
      .executeTakeFirst();
    if (!row) return ANONYMOUS;
    return {
      kind: 'user',
      userId: claims.userId,
      sessionId: claims.familyId,
      authenticatedAt: new Date(claims.authTime * 1000),
      bearer: true,
      ...(row.status === 'pending_deletion' ? { pendingDeletion: true } : {}),
    };
  }

  /** Aileyi kapatır (çıkış, döndürme, tekrar kullanım). `userId` verilirse yalnız o hesabın ailesi. */
  async revoke(familyId: string, reason: FamilyRevokeReason, trx: Db | Transaction<Database> = this.db, userId?: string): Promise<void> {
    let q = trx
      .updateTable('identity.refresh_token_family')
      .set({ revoked_at: sql<Date>`now()`, revoke_reason: reason })
      .where('id', '=', familyId)
      .where('revoked_at', 'is', null);
    if (userId !== undefined) q = q.where('user_id', '=', userId);
    await q.execute();
  }

  /** Hesabın bütün mobil oturumları (tüm cihazlardan çıkış, hesap silme; SES-04). */
  async revokeAllForUser(
    userId: string,
    reason: FamilyRevokeReason,
    trx: Db | Transaction<Database> = this.db,
    keepFamilyId?: string,
  ): Promise<void> {
    await trx
      .updateTable('identity.refresh_token_family')
      .set({ revoked_at: sql<Date>`now()`, revoke_reason: reason })
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .$if(keepFamilyId !== undefined, (q) => q.where('id', '<>', keepFamilyId as string))
      .execute();
  }
}

/** `X-Client-Version: ios/1.4.2` → `ios`. Mobil giriş platformu bu başlıktan alınır (43-openapi ClientVersion). */
export function mobileClientOf(req: Request): MobileClient | undefined {
  const v = req.headers['x-client-version'];
  if (typeof v !== 'string') return undefined;
  const m = /^(ios|android)\/[0-9A-Za-z.+-]{1,32}$/.exec(v);
  return m ? (m[1] as MobileClient) : undefined;
}
