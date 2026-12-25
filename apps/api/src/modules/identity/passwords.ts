// Şifreyle giriş ve şifre belirleme (G-69; Karar 30; 43-api §3). E-posta koduyla giriş her hesapta açık kalır.
//
// - Şifre isteğe bağlı ikinci yoldur ve yalnız yeni doğrulanmış oturumda belirlenir (AUT-05): kayıt ve "şifremi unuttum" önce
//   e-posta koduyla (ya da bağlı Apple/Google ile) girer, sonra şifre yazar. Ayrı sıfırlama belirteci yoktur; adresin sahibi
//   olduğunu kod kanıtlar (AUT-03).
// - Giriş yanıtı bilinmeyen adreste, şifresi olmayan hesapta, askıdaki hesapta ve yanlış şifrede aynıdır; hesap yoksa da aynı
//   maliyetle sahte özet hesaplanır (AUT-02). Sayaçlar özetten önce artar.
// - Şifreyle açılan oturum hassas işlem için yeterli sayılmaz (`passwordOnly`; access.ts requireRecentAuth): IBAN, veri dökümü,
//   hesap silme ve şifre değiştirme e-posta kodu ister.
// - Şifre belirlenince, değişince ya da kaldırılınca öbür bütün web ve mobil oturumlar kapanır (SES-04) ve hesaba e-posta gider.
// - Şifre hiçbir kayda, olaya ya da yanıta yazılmaz (PWD-04, LOG-02).
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import { type Principal, requireRecentAuth } from '../../platform/access.js';
import { AuditRecorder } from '../../platform/audit.js';
import { clientIp } from '../../platform/client-ip.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { PasswordHashBusyError, PasswordHasher } from '../../platform/password-hash.js';
import { passwordContext, PasswordPolicyChecker, type PasswordRejection, USER_PASSWORD_POLICY } from '../../platform/password-policy.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { EmailOutbox } from '../notifications/index.js';
import { identityHmac } from './credentials.js';
import { normalizeEmail } from './email.js';
import { MobileSessions } from './mobile-sessions.js';
import { type IssuedSession, Sessions } from './sessions.js';
import { UserViews } from './users.js';

const REJECTION_TEXT: Record<PasswordRejection, string> = {
  too_short: `Şifre en az ${USER_PASSWORD_POLICY.minLength} karakter olmalı.`,
  too_long: `Şifre en çok ${USER_PASSWORD_POLICY.maxLength} karakter olabilir.`,
  common: 'Bu şifre çok yaygın ya da kolay tahmin edilir. Başka bir şifre seç.',
  context: 'Şifrede adın, e-posta adresin ya da site adı geçmesin.',
  blocklist_unavailable: 'Şifre şu anda denetlenemiyor. Biraz sonra yeniden dene.',
};
const REJECTION_CODE: Record<PasswordRejection, string> = {
  too_short: 'min_length',
  too_long: 'max_length',
  common: 'password_common',
  context: 'password_context',
  blocklist_unavailable: 'password_check_unavailable',
};

/** Panelde A-15; sitenin hangi giriş yollarını göstereceğini `client-config` de buradan okur. */
export const SITE_LOGIN_FLAG = 'auth.password.enabled';

type FailReason = 'unknown_account' | 'no_password' | 'wrong_password' | 'suspended' | 'password_changed';

@Injectable()
export class Passwords {
  private readonly logger = new Logger(Passwords.name);
  private readonly checker = new PasswordPolicyChecker();

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly flags: FeatureFlags,
    private readonly limiter: RateLimiter,
    private readonly hasher: PasswordHasher,
    private readonly sessions: Sessions,
    private readonly mobile: MobileSessions,
    private readonly users: UserViews,
    private readonly emails: EmailOutbox,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
  ) {}

  /** `POST /v1/auth/password/login`. Yalnız web oturumu açar; mobil uygulama e-posta kodu kullanır. */
  async login(input: Schemas['PasswordLoginInput'], req: Request, res: Response): Promise<Schemas['AuthResult']> {
    await this.requireEnabled();
    const email = normalizeEmail(input.email);
    if (email === undefined) {
      throw new ProblemException(Problems.validationFailed([{ pointer: '/email', code: 'format', detail: 'Geçerli bir e-posta adresi gir.' }]));
    }
    // AUT-02: önce çift (tek IP hesabın genel bütçesini tüketemesin), sonra adresin genel bütçesi. Hesap var olsun olmasın aynı
    // anahtar. Bütçeyi başkası doldurursa hesabın sahibi e-posta koduyla girer.
    const ip = clientIp(req) ?? 'unknown';
    await this.limiter.enforce('auth-password-pair', `ip:${ip}|${email}`, { kind: 'anonymous' }, res);
    await this.limiter.enforce('auth-password-account', `email:${email}`, { kind: 'anonymous' }, res);

    const account = await this.db
      .selectFrom('identity.app_user as u')
      .leftJoin('identity.user_password as w', 'w.user_id', 'u.id')
      .select(['u.id', 'u.status', 'w.password_hash'])
      .where('u.email_normalized', '=', email)
      .executeTakeFirst();
    const stored = account?.password_hash ?? null;
    const verdict = await this.busyAware(() => this.hasher.verify(input.password, stored));
    if (!account || stored === null || !verdict.ok || account.status === 'suspended') {
      const reason = !account ? 'unknown_account' : stored === null ? 'no_password' : !verdict.ok ? 'wrong_password' : 'suspended';
      throw this.failed(reason, email);
    }
    const rehashed = verdict.needsRehash ? await this.busyAware(() => this.hasher.hash(input.password)) : undefined;

    const p = req.principal;
    const previous = p.kind === 'user' && p.bearer !== true ? p.sessionId : undefined;
    const session = await this.db.transaction().execute(async (trx): Promise<IssuedSession | null> => {
      // Doğrulama ile oturum açma arasında şifre değiştiyse eski şifreyle oturum açılmaz (SES-04, BUS-02).
      const current = await trx
        .selectFrom('identity.user_password')
        .select('password_hash')
        .where('user_id', '=', account.id)
        .forUpdate()
        .executeTakeFirst();
      if (current?.password_hash !== stored) return null;
      if (rehashed !== undefined) {
        await trx.updateTable('identity.user_password').set({ password_hash: rehashed }).where('user_id', '=', account.id).execute();
      }
      const seen = await trx
        .updateTable('identity.app_user')
        .set({ last_login_at: sql<Date>`now()` })
        .where('id', '=', account.id)
        .where('status', '<>', 'suspended')
        .executeTakeFirst();
      if (seen.numUpdatedRows !== 1n) return null;
      return this.sessions.issue(trx, account.id, previous, { authenticated: true, passwordOnly: true });
    });
    if (session === null) throw this.failed('password_changed', email);

    const csrfToken = this.sessions.writeCookies(res, session);
    void this.security.emit({
      type: 'auth.login.succeeded',
      severity: 'info',
      decision: 'allow',
      reasonCode: 'password',
      actor: { kind: 'user', id: account.id },
      details: { client: 'web', via: 'password' },
    });
    // Tarayıcıdaki misafir üyelik kodla girişteki gibi bildirilir; bağlama kullanıcı onayıyla ayrı uçtadır (ACC-04).
    const guest = p.kind === 'guest' ? p : await this.sessions.resolveGuest(req);
    return {
      session: {
        type: 'user',
        idleExpiresAt: session.idleExpiresAt.toISOString(),
        absoluteExpiresAt: session.absoluteExpiresAt.toISOString(),
        authenticatedAt: session.createdAt.toISOString(),
      },
      user: (await this.users.load(account.id)) ?? null,
      guestMembership: null,
      isNewUser: false,
      claimableGuestMembership: guest.kind === 'guest' ? { tripId: guest.tripId, memberId: guest.memberId } : null,
      tokens: null,
      csrfToken,
    };
  }

  /** `PUT /v1/me/password`: belirler ya da değiştirir. Eski şifre sorulmaz; e-posta kodu daha güçlü kanıttır (AUT-05). */
  async set(principal: Principal, input: Schemas['PasswordInput']): Promise<Schemas['User']> {
    await this.requireEnabled();
    requireRecentAuth(principal);
    const user = await this.profile(principal.userId);
    const rejection = this.checker.check(
      input.newPassword,
      USER_PASSWORD_POLICY,
      passwordContext({ email: user.email_normalized, displayName: user.display_name, origin: this.config.appPublicOrigin }),
    );
    if (rejection !== null) {
      throw new ProblemException(
        Problems.validationFailed([{ pointer: '/newPassword', code: REJECTION_CODE[rejection], detail: REJECTION_TEXT[rejection] }]),
      );
    }
    const hash = await this.busyAware(() => this.hasher.hash(input.newPassword));
    await this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ created: boolean }>`
        INSERT INTO identity.user_password (user_id, password_hash) VALUES (${principal.userId}::uuid, ${hash})
        ON CONFLICT (user_id) DO UPDATE SET password_hash = excluded.password_hash, changed_at = now()
        RETURNING created_at = changed_at AS created`.execute(trx);
      await this.afterChange(trx, principal, user.email_normalized, rows[0]?.created === true ? 'set' : 'changed');
    });
    this.report(principal, 'account.password.changed');
    return this.view(principal.userId);
  }

  /** `DELETE /v1/me/password`: şifre yolu kapanır, kodla giriş sürer. Şifre yoksa sonuç aynıdır. */
  async remove(principal: Principal): Promise<Schemas['User']> {
    requireRecentAuth(principal);
    const user = await this.profile(principal.userId);
    const removed = await this.db.transaction().execute(async (trx) => {
      const out = await trx.deleteFrom('identity.user_password').where('user_id', '=', principal.userId).executeTakeFirst();
      if (out.numDeletedRows === 0n) return false;
      await this.afterChange(trx, principal, user.email_normalized, 'removed');
      return true;
    });
    if (removed) this.report(principal, 'account.password.removed');
    return this.view(principal.userId);
  }

  private async requireEnabled(): Promise<void> {
    if (!(await this.flags.enabled(SITE_LOGIN_FLAG))) throw new ProblemException(Problems.notFound());
  }

  private async profile(userId: string): Promise<{ email_normalized: string; display_name: string | null }> {
    const user = await this.db
      .selectFrom('identity.app_user')
      .select(['email_normalized', 'display_name'])
      .where('id', '=', userId)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (!user?.email_normalized) throw new ProblemException(Problems.unauthenticated());
    return { email_normalized: user.email_normalized, display_name: user.display_name };
  }

  private async view(userId: string): Promise<Schemas['User']> {
    const user = await this.users.load(userId);
    if (!user) throw new ProblemException(Problems.unauthenticated());
    return user;
  }

  /** Şifre satırıyla aynı transaction: öbür oturumlar kapanır, denetim kaydı ve bildirim e-postası yazılır. */
  private async afterChange(
    trx: Transaction<Database>,
    principal: Extract<Principal, { kind: 'user' }>,
    email: string,
    change: 'set' | 'changed' | 'removed',
  ): Promise<void> {
    await this.sessions.revokeOthers(trx, principal.userId, principal.sessionId);
    await this.mobile.revokeAllForUser(principal.userId, 'security', trx, principal.bearer === true ? principal.sessionId : undefined);
    await this.audit.record(trx, {
      actor: { kind: 'user', id: principal.userId },
      action: change === 'removed' ? 'identity.user.password_remove' : 'identity.user.password_set',
      object: { type: 'user', id: principal.userId },
      outcome: 'success',
      after: { change, policyVersion: USER_PASSWORD_POLICY.version },
    });
    await this.emails.enqueuePasswordChanged(trx, { to: email, change });
  }

  private report(principal: Extract<Principal, { kind: 'user' }>, type: 'account.password.changed' | 'account.password.removed'): void {
    void this.security.emit({ type, severity: 'medium', decision: 'allow', actor: { kind: 'user', id: principal.userId } });
  }

  /** Olayda adres yok, yalnız özeti (LOG-02); yanıt nedeni söylemez. */
  private failed(reason: FailReason, email: string): ProblemException {
    void this.security.emit({
      type: 'auth.password.failed',
      severity: 'low',
      decision: 'deny',
      reasonCode: reason,
      actor: { kind: 'anonymous' },
      subjectHmac: identityHmac(this.config.identityPepper, 'email:v1', email),
    });
    return new ProblemException(Problems.loginInvalid());
  }

  private async busyAware<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (!(err instanceof PasswordHashBusyError)) throw err;
      // RES-01: özet kapasitesi dolu; giriş sessizce geçmez, istemci kısa süre sonra yeniden dener.
      this.logger.warn({ event: 'user_password.hash_busy' });
      throw new ProblemException(Problems.serviceUnavailable(5));
    }
  }
}
