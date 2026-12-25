// Yönetim panelinde Google ve Apple ile giriş (ADM-16 Faz B; 0068; 43-api §10). Google ya da Apple, şifrenin yerine geçen
// BİRİNCİ adımdır: doğrulanmış kimlik yalnız şifreli girişin biletini verir (admin-password.ts `openTicket`); oturum yine
// doğrulayıcı uygulamadaki kodla açılır, ilk girişte doğrulayıcı kaydı istenir (AUT-01). Sağlayıcının istemci kimliği ve
// sırrı panelden girilir (0067, login-providers.ts); uç adresleri kodda sabit (platform/config.ts `OIDC_PROVIDERS`).
//
// - TOK-03: `state`, `nonce` ve tarayıcı bağlama değeri yalnız SHA-256 özetiyle, 10 dakika, tek yönlü durum. Google'da
//   PKCE S256 (doğrulayıcı saklanmaz; girişim kimliği ve çerezdeki bağlama değerinden admin pepper'ıyla türetilir). Kod
//   bir kez değiştirilir.
// - Apple dönüşü Apple'dan gelen siteler arası `form_post`'tur: çerez gelmez, Origin denetimi bu uçta yoktur; girişim
//   `state` ile bulunur ve `nonce` ID token'da doğrulanır. Doğrulanan kimlik girişime 2 dakikalık tek kullanımlık bir
//   devir koduyla (yalnız özeti) yazılır; panel devir kodunu girişim çereziyle birlikte gönderince sonuçlanır (bağlama
//   orada denetlenir: başka tarayıcıda devir kodu işe yaramaz). Yanıt yalnız 303; neden yazılmaz.
// - TOK-01, TOK-02: ID token yalnız RS256, JWKS sağlayıcının sabit adresinden (önbellekli), `iss` (Google'da iki biçim),
//   `aud`, `exp`, `iat`, `nonce`; Google'da alan adı kısıtı doluysa `hd`. Apple istemci sırrı her takasta yeni ES256 JWT
//   (5 dakika).
// - AZ-05 (hesap eşleme): (1) `identity.admin_external_identity` bağı (`provider`, `issuer`, `subject`); (2) yoksa
//   `email_verified` true ve e-posta tek bir etkin yerel hesabın e-postasıyla aynıysa (büyük/küçük harf duyarsız) bağ
//   kurulur ve denetime yazılır; Apple gizli aktarım adresi hesabın adresi olmadığı için eşleşmez; (3) yoksa aynı 401.
//   Hesap AÇILMAZ (JIT yok). Devre dışı hesap aynı 401.
// - AUT-02: bütün başarısızlıklar şifreli girişle aynı 401 `unauthenticated`; neden yalnız güvenlik olayında (sabit kod).
//   Hız sınırı IP başına ve genel tavan; dış istekten önce.
// - LOG-01, LOG-02: bağ kurma ve silme denetim kaydına; e-posta olayda ve denetimde yok (yalnız `/me`'de maskeli).
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import { ADMIN_LOCAL_ISSUER, ADMIN_SOCIAL_COOKIE, type AdminPrincipal, adminActor } from '../../platform/admin-access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { AdminConfig } from '../../platform/config.js';
import { appendCookie, clearCookie, singleCookie } from '../../platform/cookies.js';
import type { Database, Db } from '../../platform/database.js';
import {
  authorizationUrl,
  b64url,
  exchangeCode,
  type IdTokenClaims,
  JwksCache,
  OidcError,
  pkceChallenge,
  pkceVerifier,
  sha256,
  verifyIdToken,
} from '../../platform/oidc-protocol.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { maskEmail } from '../../platform/redaction.js';
import { clientIp } from '../../platform/client-ip.js';
import { SecurityEvents, type Severity } from '../../platform/security-events.js';
import { ADMIN_CONFIG, DATABASE } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { AdminPassword, type AdminPasswordLoginResult } from './admin-password.js';
import { LoginProviders, type SocialLoginProvider } from './login-providers.js';

export type { SocialLoginProvider } from './login-providers.js';

export interface SocialStartResult {
  authorizationUrl: string;
}

export interface GoogleCallbackInput {
  code: string;
  state: string;
}

export interface AppleFinishInput {
  handoff: string;
}

export interface AdminIdentityView {
  provider: SocialLoginProvider;
  /** Bağ kurulurken sağlayıcının bildirdiği adres, maskeli; yoksa null. */
  email: string | null;
  linkedAt: string;
}

export const SOCIAL_PROVIDERS: readonly SocialLoginProvider[] = ['google', 'apple'];
const ATTEMPT_MINUTES = 10;
const HANDOFF_SECONDS = 120;
const COOKIE_MAX_AGE_SEC = ATTEMPT_MINUTES * 60;
const COOKIE_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** Apple dönüşü: form gövdesinin üst sınırı (kod, `state`, ID token ve ilk girişteki `user`). */
const FORM_MAX_BYTES = 16 * 1024;
const FAILED = 'auth.admin_social.failed';
const SEVERITY: Record<string, Severity> = { disabled: 'medium', other_identity_linked: 'medium', ambiguous: 'medium', hosted_domain: 'medium' };

type Identity = { issuer: string; subject: string; email: string | null; emailVerified: boolean };
type Outcome =
  | { kind: 'ok'; adminId: string; linked: boolean; ticket: { cookie: string; result: AdminPasswordLoginResult } }
  | { kind: 'fail'; reason: string; adminId?: string };

function sameHash(stored: Buffer | null, value: string): boolean {
  if (stored === null) return false;
  const got = sha256(value);
  return stored.length === got.length && timingSafeEqual(stored, got);
}

function normalizeEmail(email: string | null): string | null {
  const e = email?.trim().toLowerCase() ?? '';
  return e.length >= 3 && e.length <= 254 && e.includes('@') ? e : null;
}

@Injectable()
export class AdminSocialLogin {
  private readonly keys = new JwksCache();

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CONFIG) private readonly config: AdminConfig,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
    private readonly limiter: RateLimiter,
    private readonly tickets: AdminPassword,
    private readonly providers: LoginProviders,
    private readonly integrations: IntegrationMonitor,
  ) {}

  /** Giriş sayfasındaki düğme: sağlayıcı panelde açık ve hazır (login-providers.ts `socialAvailable`). */
  available(provider: SocialLoginProvider): Promise<boolean> {
    return this.providers.socialAvailable(provider);
  }

  /** Sağlayıcının dönüş adresi: sabit origin'den, tam eşleşir (istekteki Host kullanılmaz). Panelde gösterilenle aynı. */
  redirectUri(provider: SocialLoginProvider): string {
    return provider === 'google' ? `${this.config.publicOrigin}/giris/google` : `${this.config.publicOrigin}/admin/v1/auth/apple/callback`;
  }

  /** Apple dönüşünün gideceği panel sayfası: başarıda `#<devir kodu>`, her hatada `#hata` (neden yazılmaz). */
  appleReturn(handoff: string | null): string {
    return `${this.config.publicOrigin}/giris/apple#${handoff ?? 'hata'}`;
  }

  async start(provider: SocialLoginProvider, req: Request, res: Response): Promise<SocialStartResult> {
    const start = await this.providers.socialStart(provider);
    if (start === null) throw new ProblemException(Problems.providerDisabled());
    await this.limit(req, res);
    const attemptId = uuidv7();
    const state = b64url(randomBytes(32));
    const binding = b64url(randomBytes(32));
    const nonce = b64url(randomBytes(32));
    await this.db
      .insertInto('identity.admin_social_attempt')
      .values({
        id: attemptId,
        provider,
        state_hash: sha256(state),
        binding_hash: sha256(binding),
        nonce_hash: sha256(nonce),
        expires_at: sql<Date>`now() + make_interval(mins => ${ATTEMPT_MINUTES})`,
      })
      .execute();
    appendCookie(res, ADMIN_SOCIAL_COOKIE, `${attemptId}.${binding}`, { httpOnly: true, sameSite: 'Lax', maxAgeSeconds: COOKIE_MAX_AGE_SEC });
    const url =
      provider === 'google'
        ? authorizationUrl(start.client, {
            redirectUri: this.redirectUri('google'),
            state,
            nonce,
            codeChallenge: pkceChallenge(pkceVerifier(this.config.pepper, attemptId, binding)),
            scope: 'openid email profile',
            prompt: 'select_account',
            ...(start.hostedDomain === null ? {} : { hostedDomain: start.hostedDomain }),
          })
        : authorizationUrl(start.client, { redirectUri: this.redirectUri('apple'), state, nonce, scope: 'name email' });
    return { authorizationUrl: url };
  }

  /** Google dönüşü: panelin `/giris/google` sayfası kodu ve `state`'i aynı-site isteğiyle iletir (girişim çereziyle). */
  async googleCallback(input: GoogleCallbackInput, req: Request, res: Response): Promise<AdminPasswordLoginResult> {
    await this.limit(req, res);
    const cookie = this.takeCookie(req, res);
    if (cookie === null) throw this.failed('google', 'binding');
    const claim = await this.db.transaction().execute(async (trx) => {
      const a = await trx
        .selectFrom('identity.admin_social_attempt')
        .select(['id', 'provider', 'status', 'state_hash', 'binding_hash', 'nonce_hash'])
        .select(sql<boolean>`expires_at > now()`.as('live'))
        .where('id', '=', cookie.attemptId)
        .forUpdate()
        .executeTakeFirst();
      if (!a || a.provider !== 'google') return { ok: false, reason: 'unknown_attempt' } as const;
      if (!sameHash(a.binding_hash, cookie.binding)) return { ok: false, reason: 'binding' } as const;
      if (!sameHash(a.state_hash, input.state)) return { ok: false, reason: 'state' } as const;
      if (!a.live) return { ok: false, reason: 'expired' } as const;
      if (a.status !== 'started') return { ok: false, reason: `status_${a.status}` } as const;
      await trx.updateTable('identity.admin_social_attempt').set({ status: 'exchanged' }).where('id', '=', a.id).execute();
      return { ok: true, nonceHash: a.nonce_hash } as const;
    });
    if (!claim.ok) throw this.failed('google', claim.reason);

    const configured = await this.providers.socialClient('google').catch(async (err: unknown) => {
      await this.close(this.db, cookie.attemptId);
      throw err;
    });
    if (configured === null) {
      await this.close(this.db, cookie.attemptId);
      this.emit('google', 'provider_disabled');
      throw new ProblemException(Problems.providerDisabled());
    }
    let claims: IdTokenClaims;
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const idToken = await exchangeCode(configured.client, {
        code: input.code,
        redirectUri: this.redirectUri('google'),
        verifier: pkceVerifier(this.config.pepper, cookie.attemptId, cookie.binding),
        nowSec,
      });
      claims = await verifyIdToken(idToken, { provider: configured.client, keys: this.keys, nonceHash: claim.nonceHash, nowSec });
      this.integrations.ok('admin_google');
    } catch (err) {
      if (!(err instanceof OidcError)) throw err;
      this.integrations.settle('admin_google', err.fault);
      await this.close(this.db, cookie.attemptId);
      throw this.failed('google', err.reason);
    }
    // Google `hd`: yalnız ID token'daki iddia kapı sayılır (istekteki `hd` arayüz ipucudur).
    const domain = configured.hostedDomain;
    if (domain !== null && claims.hostedDomain?.toLowerCase() !== domain.toLowerCase()) {
      await this.close(this.db, cookie.attemptId);
      throw this.failed('google', 'hosted_domain');
    }
    const identity: Identity = { issuer: claims.issuer, subject: claims.subject, email: normalizeEmail(claims.email), emailVerified: claims.emailVerified };
    const outcome = await this.db.transaction().execute((trx) => this.conclude(trx, cookie.attemptId, 'google', 'exchanged', identity));
    return this.deliver('google', outcome, res);
  }

  /**
   * Apple dönüşü (`form_post`): Apple'dan gelen siteler arası POST. Çerez gelmez; girişim `state` ile bulunur. Sonuç
   * yalnız panelin `/giris/apple` sayfasına yönlendirmedir: devir kodu ya da `#hata`.
   */
  async appleCallback(req: Request, res: Response): Promise<string> {
    await this.limit(req, res);
    const form = await readForm(req);
    const state = form?.get('state') ?? '';
    const code = form?.get('code') ?? '';
    if (form === null || form.get('error') !== null || !TOKEN.test(state) || code.length < 1 || code.length > 2048) {
      this.emit('apple', form === null ? 'malformed' : form.get('error') !== null ? 'provider_error' : 'malformed');
      return this.appleReturn(null);
    }
    const claim = await this.db.transaction().execute(async (trx) => {
      const a = await trx
        .selectFrom('identity.admin_social_attempt')
        .select(['id', 'provider', 'status', 'nonce_hash'])
        .select(sql<boolean>`expires_at > now()`.as('live'))
        .where('state_hash', '=', sha256(state))
        .forUpdate()
        .executeTakeFirst();
      if (!a || a.provider !== 'apple') return { ok: false, reason: 'state' } as const;
      if (!a.live) return { ok: false, reason: 'expired' } as const;
      if (a.status !== 'started') return { ok: false, reason: `status_${a.status}` } as const;
      await trx.updateTable('identity.admin_social_attempt').set({ status: 'exchanged' }).where('id', '=', a.id).execute();
      return { ok: true, id: a.id, nonceHash: a.nonce_hash } as const;
    });
    if (!claim.ok) {
      this.emit('apple', claim.reason);
      return this.appleReturn(null);
    }
    let claims: IdTokenClaims;
    try {
      const configured = await this.providers.socialClient('apple');
      if (configured === null) {
        await this.close(this.db, claim.id);
        this.emit('apple', 'provider_disabled');
        return this.appleReturn(null);
      }
      const nowSec = Math.floor(Date.now() / 1000);
      // Apple belgesinde PKCE yok (doğrulanamadı): bağlama `state`, `nonce` ve her takasta yeni istemci sırrı.
      const idToken = await exchangeCode(configured.client, { code, redirectUri: this.redirectUri('apple'), nowSec });
      claims = await verifyIdToken(idToken, { provider: configured.client, keys: this.keys, nonceHash: claim.nonceHash, nowSec });
      this.integrations.ok('admin_apple');
    } catch (err) {
      if (err instanceof OidcError) this.integrations.settle('admin_apple', err.fault);
      await this.close(this.db, claim.id);
      this.emit('apple', err instanceof OidcError ? err.reason : 'unavailable');
      return this.appleReturn(null);
    }
    const handoff = b64url(randomBytes(32));
    await this.db
      .updateTable('identity.admin_social_attempt')
      .set({
        status: 'verified',
        issuer: claims.issuer,
        subject: claims.subject,
        email: normalizeEmail(claims.email),
        email_verified: claims.emailVerified,
        handoff_hash: sha256(handoff),
        handoff_expires_at: sql<Date>`now() + make_interval(secs => ${HANDOFF_SECONDS})`,
      })
      .where('id', '=', claim.id)
      .execute();
    return this.appleReturn(handoff);
  }

  /** Apple devri: panel devir kodunu girişim çereziyle gönderir. Tek kullanımlık, 2 dakika; başka tarayıcıda geçmez. */
  async appleFinish(input: AppleFinishInput, req: Request, res: Response): Promise<AdminPasswordLoginResult> {
    await this.limit(req, res);
    const cookie = this.takeCookie(req, res);
    if (cookie === null) throw this.failed('apple', 'binding');
    const outcome = await this.db.transaction().execute(async (trx): Promise<Outcome> => {
      const a = await trx
        .selectFrom('identity.admin_social_attempt')
        .select(['id', 'provider', 'status', 'binding_hash', 'handoff_hash', 'issuer', 'subject', 'email', 'email_verified'])
        .select(sql<boolean>`coalesce(handoff_expires_at > now(), false)`.as('live'))
        .where('id', '=', cookie.attemptId)
        .forUpdate()
        .executeTakeFirst();
      if (!a || a.provider !== 'apple' || !sameHash(a.binding_hash, cookie.binding)) return { kind: 'fail', reason: 'binding' };
      if (a.status !== 'verified') return { kind: 'fail', reason: `status_${a.status}` };
      // Yanlış ya da süresi geçmiş devir kodu girişimi bitirir (tek deneme).
      if (!sameHash(a.handoff_hash, input.handoff) || !a.live || a.issuer === null || a.subject === null) {
        await this.close(trx, a.id);
        return { kind: 'fail', reason: a.live ? 'handoff' : 'handoff_expired' };
      }
      return this.conclude(trx, a.id, 'apple', 'verified', {
        issuer: a.issuer,
        subject: a.subject,
        email: a.email,
        emailVerified: a.email_verified === true,
      });
    });
    return this.deliver('apple', outcome, res);
  }

  /** `GET /admin/v1/me`: hesaba bağlı sağlayıcı kimlikleri (e-posta maskeli). */
  async identities(adminId: string): Promise<AdminIdentityView[]> {
    const rows = await this.db
      .selectFrom('identity.admin_external_identity')
      .select(['provider', 'email', 'linked_at'])
      .where('admin_user_id', '=', adminId)
      .orderBy('provider')
      .execute();
    return rows.map((r) => ({
      provider: r.provider as SocialLoginProvider,
      email: r.email === null ? null : maskEmail(r.email),
      linkedAt: r.linked_at.toISOString(),
    }));
  }

  /** Kişi kendi bağını siler (yeniden doğrulama kapıda). Bağ yoksa 404. */
  async unlink(provider: SocialLoginProvider, p: AdminPrincipal): Promise<void> {
    const removed = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .deleteFrom('identity.admin_external_identity')
        .where('admin_user_id', '=', p.adminId)
        .where('provider', '=', provider)
        .returning('provider')
        .executeTakeFirst();
      if (!row) return false;
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: p.adminId, roles: p.roles },
        action: 'backoffice.admin_identity.unlink',
        object: { type: 'admin_user', id: p.adminId },
        outcome: 'success',
        before: { provider },
      });
      return true;
    });
    if (!removed) throw new ProblemException(Problems.notFound());
    void this.security.emit({
      type: 'admin.external_identity.changed',
      severity: 'medium',
      decision: 'allow',
      reasonCode: 'unlink',
      actor: adminActor(p),
      details: { provider },
    });
  }

  /**
   * Hesap eşleme ve bilet (aynı transaction). Bağ yoksa yalnız doğrulanmış ve tek bir etkin yerel hesabın adresine eşit
   * e-postayla bağ kurulur; hesap açılmaz. Girişim her sonuçta biter.
   */
  private async conclude(
    trx: Transaction<Database>,
    attemptId: string,
    provider: SocialLoginProvider,
    from: 'exchanged' | 'verified',
    identity: Identity,
  ): Promise<Outcome> {
    const finish = async (status: 'completed' | 'failed'): Promise<void> => {
      await trx
        .updateTable('identity.admin_social_attempt')
        .set({
          status,
          finished_at: sql<Date>`now()`,
          ...(from === 'verified'
            ? { issuer: null, subject: null, email: null, email_verified: null, handoff_hash: null, handoff_expires_at: null }
            : {}),
        })
        .where('id', '=', attemptId)
        .where('status', '=', from)
        .execute();
    };
    const fail = async (reason: string, adminId?: string): Promise<Outcome> => {
      await finish('failed');
      return { kind: 'fail', reason, ...(adminId === undefined ? {} : { adminId }) };
    };

    const link = await trx
      .selectFrom('identity.admin_external_identity')
      .select('admin_user_id')
      .where('provider', '=', provider)
      .where('issuer', '=', identity.issuer)
      .where('subject', '=', identity.subject)
      .executeTakeFirst();
    let adminId = link?.admin_user_id;
    if (adminId === undefined) {
      if (!identity.emailVerified) return fail('email_unverified');
      if (identity.email === null) return fail('email_missing');
      const candidates = await trx
        .selectFrom('identity.admin_user as u')
        .innerJoin('identity.admin_local_credential as c', 'c.admin_user_id', 'u.id')
        .select('u.id')
        .where(sql<string>`lower(u.email)`, '=', identity.email)
        .where('u.idp_issuer', '=', ADMIN_LOCAL_ISSUER)
        .limit(2)
        .execute();
      if (candidates.length !== 1) return fail(candidates.length === 0 ? 'no_match' : 'ambiguous');
      adminId = (candidates[0] as { id: string }).id;
    }
    // Hesap satırı kilitlenir: aynı hesabın eşzamanlı bağ kurma ve girişleri sıraya girer.
    const account = await trx
      .selectFrom('identity.admin_user as u')
      .innerJoin('identity.admin_local_credential as c', 'c.admin_user_id', 'u.id')
      .select(['u.id', 'u.status', 'c.username'])
      .where('u.id', '=', adminId)
      .forUpdate('u')
      .executeTakeFirst();
    if (!account || account.status !== 'active') return fail('disabled', adminId);
    let linked = false;
    if (link === undefined) {
      // Hesabın bu sağlayıcıda başka bir kimliği bağlıysa yeni bağ kurulmaz (önce kişi eskisini siler).
      const other = await trx
        .selectFrom('identity.admin_external_identity')
        .select('subject')
        .where('admin_user_id', '=', account.id)
        .where('provider', '=', provider)
        .executeTakeFirst();
      if (other) return fail('other_identity_linked', account.id);
      await trx
        .insertInto('identity.admin_external_identity')
        .values({ provider, issuer: identity.issuer, subject: identity.subject, admin_user_id: account.id, email: identity.email })
        .execute();
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: account.id, roles: [] },
        action: 'backoffice.admin_identity.link',
        object: { type: 'admin_user', id: account.id },
        outcome: 'success',
        after: { provider, via: 'verified_email' },
      });
      linked = true;
    }
    await trx
      .updateTable('identity.admin_external_identity')
      .set({ last_login_at: sql<Date>`now()` })
      .where('provider', '=', provider)
      .where('issuer', '=', identity.issuer)
      .where('subject', '=', identity.subject)
      .execute();
    await finish('completed');
    const ticket = await this.tickets.openTicket(trx, { id: account.id, username: account.username }, provider);
    return { kind: 'ok', adminId: account.id, linked, ticket };
  }

  private deliver(provider: SocialLoginProvider, outcome: Outcome, res: Response): AdminPasswordLoginResult {
    if (outcome.kind === 'fail') throw this.failed(provider, outcome.reason, outcome.adminId);
    if (outcome.linked) {
      void this.security.emit({
        type: 'admin.external_identity.changed',
        severity: 'medium',
        decision: 'allow',
        reasonCode: 'link',
        actor: { kind: 'admin', id: outcome.adminId },
        details: { provider },
      });
    }
    this.tickets.writeTicket(res, outcome.ticket.cookie);
    return outcome.ticket.result;
  }

  /** Girişim çerezi okunur ve her sonuçta silinir: aynı girişim ikinci kez denenemez. */
  private takeCookie(req: Request, res: Response): { attemptId: string; binding: string } | null {
    const m = COOKIE_PATTERN.exec(singleCookie(req, ADMIN_SOCIAL_COOKIE) ?? '');
    clearCookie(res, ADMIN_SOCIAL_COOKIE, { httpOnly: true, sameSite: 'Lax' });
    return m ? { attemptId: m[1] as string, binding: m[2] as string } : null;
  }

  private async close(executor: Db | Transaction<Database>, attemptId: string): Promise<void> {
    await executor
      .updateTable('identity.admin_social_attempt')
      .set({ status: 'failed', finished_at: sql<Date>`now()` })
      .where('id', '=', attemptId)
      .where('status', '=', 'exchanged')
      .execute();
    await executor
      .updateTable('identity.admin_social_attempt')
      .set({
        status: 'failed',
        finished_at: sql<Date>`now()`,
        issuer: null,
        subject: null,
        email: null,
        email_verified: null,
        handoff_hash: null,
        handoff_expires_at: null,
      })
      .where('id', '=', attemptId)
      .where('status', '=', 'verified')
      .execute();
  }

  /** IP başına ve genel tavan (AUT-02); dış istekten ve veritabanından önce. */
  private async limit(req: Request, res: Response): Promise<void> {
    const ip = clientIp(req) ?? 'unknown';
    await this.limiter.enforce('admin-social-ip', `ip:${ip}`, adminActor(null), res);
    await this.limiter.enforce('admin-social-global', 'all', adminActor(null), res);
  }

  private emit(provider: SocialLoginProvider, reason: string, adminId?: string): void {
    void this.security.emit({
      type: FAILED,
      severity: SEVERITY[reason] ?? 'low',
      decision: 'deny',
      reasonCode: reason,
      actor: adminId === undefined ? { kind: 'anonymous' } : { kind: 'admin', id: adminId },
      details: { provider },
    });
  }

  private failed(provider: SocialLoginProvider, reason: string, adminId?: string): ProblemException {
    this.emit(provider, reason, adminId);
    return new ProblemException(Problems.adminPasswordFailed());
  }
}

/**
 * Apple'ın `application/x-www-form-urlencoded` gövdesi (yalnız bu uç; api-admin genelde yalnız JSON ayrıştırır). Biçim ya da
 * boyut dışıysa null.
 */
async function readForm(req: Request): Promise<URLSearchParams | null> {
  const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') return null;
  const declared = Number(req.headers['content-length'] ?? NaN);
  if (Number.isFinite(declared) && declared > FORM_MAX_BYTES) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of req as AsyncIterable<Buffer | string>) {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += buf.byteLength;
      if (size > FORM_MAX_BYTES) return null;
      chunks.push(buf);
    }
  } catch {
    return null;
  }
  const text = Buffer.concat(chunks).toString('utf8');
  const form = new URLSearchParams(text);
  // Aynı alan iki kez gelmez (belirsiz gövde reddedilir).
  for (const key of ['code', 'state', 'error']) if (form.getAll(key).length > 1) return null;
  return form;
}
