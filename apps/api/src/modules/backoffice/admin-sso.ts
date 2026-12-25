// Admin SSO (ADM-S; 43-api §10, 40 §8.7). Kurumsal IdP ile OIDC code + PKCE S256 + state + nonce.
//
// - TOK-03: girişim tarayıcı çerezine (`__Host-aoidc`, bağlama değeri) ve `state`'e bağlı; PKCE doğrulayıcısı saklanmaz,
//   girişim kimliği ve çerezdeki bağlama değerinden admin pepper'ıyla türetilir. Kod tek kez değiştirilir.
// - TOK-01, TOK-02: ID token RS256, `iss`/`aud`/`exp`/`iat`/`nonce` sunucuda (platform/oidc-protocol.ts).
// - AUT-01: MFA IdP'de zorunlu ve burada `amr`/`acr` ile doğrulanır; kanıt yoksa 401 `mfa-required`, oturum açılmaz.
// - G-27 (Google Workspace): `amr` ve `auth_time` yetki isteğinde `claims` ile istenir; gelmezse yukarıdaki kural reddeder.
//   Alan adı kısıtı varsa imzalı `hd` eşleşmeden kayıt açılmaz: yoksa MFA'lı her Google hesabı rolsüz kayıt açardı.
// - AZ-05: admin kaydı yoksa rolsüz oluşturulur (JIT); rolü yalnız ilk kurulum komutu ya da (ADM-07) ikinci admin onayı
//   verir. IdP grubu yalnız kapıdır; rol uygulamada tutulur.
// - SES-02: girişte her zaman yeni oturum; eskisi aynı transaction'da iptal.
// - SES-03 (P1), ADM-07 AC2: yeniden doğrulama `prompt=login` + `max_age=0`; dönüşte `auth_time` girişimden sonra olmalı,
//   aynı kişi ve aynı oturum.
// - LOG-01: giriş, JIT kaydı, yeniden doğrulama ve çıkış denetim kaydına; başarısızlık güvenlik olayına (neden kodu).
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import { ADMIN_OIDC_COOKIE, type AdminPrincipal, adminActor, reauthValidUntil } from '../../platform/admin-access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { AdminConfig, AdminOidcConfig } from '../../platform/config.js';
import { appendCookie, clearCookie, singleCookie } from '../../platform/cookies.js';
import type { Database, Db } from '../../platform/database.js';
import {
  authorizationUrl,
  b64url,
  exchangeCode,
  type IdTokenClaims,
  inHostedDomain,
  JwksCache,
  OidcError,
  pkceChallenge,
  pkceVerifier,
  sha256,
  verifyIdToken,
} from '../../platform/oidc-protocol.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { ADMIN_CONFIG, DATABASE } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { AdminSessions } from './admin-sessions.js';

export interface AdminMe {
  id: string;
  email: string;
  displayName: string;
  roles: string[];
  mfaAt: string;
  amr: string[];
  authMethod: 'sso' | 'password';
  reauthValidUntil: string | null;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
}

export interface AdminOidcStartResult {
  attemptId: string;
  authorizationUrl: string;
  expiresAt: string;
}

export interface AdminOidcCallbackInput {
  attemptId: string;
  code: string;
  state: string;
}

const COOKIE_MAX_AGE_SEC = 10 * 60;
const COOKIE_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
/** IdP saatiyle küçük kayma payı. */
const SKEW_MS = 60_000;

export function adminMe(p: AdminPrincipal): AdminMe {
  const until = reauthValidUntil(p);
  return {
    id: p.adminId,
    email: p.email,
    displayName: p.displayName,
    roles: [...p.roles],
    mfaAt: p.mfaAt.toISOString(),
    amr: [...p.amr],
    authMethod: p.authMethod,
    reauthValidUntil: until !== null && until.getTime() > Date.now() ? until.toISOString() : null,
    idleExpiresAt: p.idleExpiresAt.toISOString(),
    absoluteExpiresAt: p.absoluteExpiresAt.toISOString(),
  };
}

/** IdP dönüş adresi: sabit origin'den, tam eşleşir (istekteki Host kullanılmaz). Panelin `/giris/donus` sayfası. */
export function adminRedirectUri(publicOrigin: string): string {
  return `${publicOrigin}/giris/donus`;
}

/** AUT-01: `amr` yapılandırılmış MFA yöntemlerinden birini içermeli ya da `acr` kabul edilenlerden biri olmalı. */
export function hasMfa(claims: Pick<IdTokenClaims, 'amr' | 'acr'>, config: Pick<AdminOidcConfig, 'mfaAmr' | 'mfaAcr'>): boolean {
  if (claims.amr.some((m) => config.mfaAmr.includes(m))) return true;
  return claims.acr !== null && config.mfaAcr.includes(claims.acr);
}

function sameHash(stored: Buffer, value: string): boolean {
  const got = sha256(value);
  return stored.length === got.length && timingSafeEqual(stored, got);
}

function displayNameOf(claims: IdTokenClaims, email: string): string {
  const name = claims.name ?? email.split('@')[0] ?? email;
  return name.slice(0, 80) || 'Admin';
}

type Claim =
  | { kind: 'fail'; reason: string }
  | { kind: 'exchange'; purpose: 'login' | 'reauth'; sessionId: string | null; nonceHash: Buffer; createdAt: Date };

@Injectable()
export class AdminSso {
  private readonly keys = new JwksCache();

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CONFIG) private readonly config: AdminConfig,
    private readonly sessions: AdminSessions,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
    private readonly integrations: IntegrationMonitor,
  ) {}

  /** SSO kapalıysa (OIDC ayarı yok; Karar 30) her SSO ucu aynı yanıtı verir; girişim yazılmaz, IdP'ye istek gitmez. */
  private provider(): AdminOidcConfig {
    if (this.config.oidc === null) throw new ProblemException(Problems.ssoDisabled());
    return this.config.oidc;
  }

  /**
   * Giriş ya da yeniden doğrulama girişimi (43-api §10). Yeniden doğrulama açık oturuma bağlıdır.
   * `loginHint` (yalnız giriş): giriş sayfasındaki e-posta; IdP'ye `login_hint` olarak gider, saklanmaz ve yetki
   * kararına girmez (AUT-01: kimlik IdP'nin imzalı belirtecinden). Yeniden doğrulamada oturumun kendi hesabı kullanılır.
   */
  async start(purpose: 'login' | 'reauth', admin: AdminPrincipal | null, res: Response, loginHint?: string): Promise<AdminOidcStartResult> {
    const provider = this.provider();
    if (purpose === 'reauth' && admin === null) throw new ProblemException(Problems.unauthenticated());
    const attemptId = uuidv7();
    const state = b64url(randomBytes(32));
    const binding = b64url(randomBytes(32));
    const nonce = b64url(randomBytes(32));
    const row = await this.db
      .insertInto('identity.admin_oidc_attempt')
      .values({
        id: attemptId,
        purpose,
        session_id: purpose === 'reauth' && admin !== null ? admin.sessionId : null,
        state_hash: sha256(state),
        binding_hash: sha256(binding),
        nonce_hash: sha256(nonce),
        expires_at: sql<Date>`now() + interval '10 minutes'`,
      })
      .returning('expires_at')
      .executeTakeFirstOrThrow();
    appendCookie(res, ADMIN_OIDC_COOKIE, `${attemptId}.${binding}`, { httpOnly: true, sameSite: 'Lax', maxAgeSeconds: COOKIE_MAX_AGE_SEC });
    const verifier = pkceVerifier(this.config.pepper, attemptId, binding);
    return {
      attemptId,
      authorizationUrl: authorizationUrl(provider, {
        redirectUri: adminRedirectUri(this.config.publicOrigin),
        state,
        nonce,
        codeChallenge: pkceChallenge(verifier),
        scope: provider.scope,
        forceLogin: purpose === 'reauth',
        essentialClaims: provider.essentialClaims,
        ...(provider.hostedDomain === null ? {} : { hostedDomain: provider.hostedDomain }),
        ...(purpose === 'login' && loginHint !== undefined ? { loginHint } : {}),
      }),
      expiresAt: row.expires_at.toISOString(),
    };
  }

  async complete(input: AdminOidcCallbackInput, req: Request, res: Response): Promise<AdminMe> {
    const provider = this.provider();
    const m = COOKIE_PATTERN.exec(singleCookie(req, ADMIN_OIDC_COOKIE) ?? '');
    const cookie = m ? { attemptId: m[1] as string, binding: m[2] as string } : undefined;
    // Girişim çerezi her sonuçta silinir: aynı girişim ikinci kez denenemez.
    clearCookie(res, ADMIN_OIDC_COOKIE, { httpOnly: true, sameSite: 'Lax' });

    // 1. Girişimi al: çerez ve `state` eşleşmeli; `started` girişim kod değişimi için tek kez alınır (TOK-03).
    const claim: Claim = await this.db.transaction().execute(async (trx) => {
      if (!cookie || cookie.attemptId !== input.attemptId) return { kind: 'fail', reason: 'binding' } as const;
      const a = await trx
        .selectFrom('identity.admin_oidc_attempt')
        .select(['id', 'purpose', 'session_id', 'status', 'state_hash', 'binding_hash', 'nonce_hash', 'created_at'])
        .select(sql<boolean>`expires_at > now()`.as('live'))
        .where('id', '=', input.attemptId)
        .forUpdate()
        .executeTakeFirst();
      if (!a) return { kind: 'fail', reason: 'unknown_attempt' } as const;
      if (!sameHash(a.binding_hash, cookie.binding)) return { kind: 'fail', reason: 'binding' } as const;
      if (!sameHash(a.state_hash, input.state)) return { kind: 'fail', reason: 'state' } as const;
      if (!a.live) return { kind: 'fail', reason: 'expired' } as const;
      if (a.status !== 'started') return { kind: 'fail', reason: `status_${a.status}` } as const;
      await trx.updateTable('identity.admin_oidc_attempt').set({ status: 'exchanged' }).where('id', '=', a.id).execute();
      const purpose = a.purpose === 'reauth' ? 'reauth' : 'login';
      return { kind: 'exchange', purpose, sessionId: a.session_id, nonceHash: a.nonce_hash, createdAt: a.created_at } as const;
    });
    if (claim.kind === 'fail') throw this.failed(claim.reason, req.admin ?? null);

    // 2. Kod değişimi ve ID token doğrulaması (transaction dışında; dış istek kilit tutmaz).
    let claims: IdTokenClaims;
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const idToken = await exchangeCode(provider, {
        code: input.code,
        redirectUri: adminRedirectUri(this.config.publicOrigin),
        verifier: pkceVerifier(this.config.pepper, input.attemptId, cookie?.binding ?? ''),
        nowSec,
      });
      claims = await verifyIdToken(idToken, { provider, keys: this.keys, nonceHash: claim.nonceHash, nowSec });
      this.integrations.ok('admin_sso');
    } catch (err) {
      if (!(err instanceof OidcError)) throw err;
      this.integrations.settle('admin_sso', err.fault);
      await this.finish(this.db, input.attemptId, 'failed');
      throw this.failed(err.reason, req.admin ?? null);
    }

    // 3. MFA kanıtı (AUT-01) ve e-posta (görünen kimlik; eşleştirme yalnız `iss + sub`).
    if (!hasMfa(claims, provider)) {
      await this.finish(this.db, input.attemptId, 'failed');
      void this.security.emit({ type: 'auth.admin_sso.failed', severity: 'medium', decision: 'deny', reasonCode: 'mfa_missing' });
      throw new ProblemException(Problems.mfaRequired());
    }
    if (provider.hostedDomain !== null && !inHostedDomain(claims, provider.hostedDomain)) {
      await this.finish(this.db, input.attemptId, 'failed');
      throw this.failed('hosted_domain', req.admin ?? null);
    }
    const email = claims.email?.trim().toLowerCase() ?? '';
    if (email.length < 3 || email.length > 254 || !email.includes('@')) {
      await this.finish(this.db, input.attemptId, 'failed');
      throw this.failed('email_missing', null);
    }

    const out = claim.purpose === 'login'
      ? await this.login(input.attemptId, claims, email, req, res)
      : await this.reauth(input.attemptId, claim, claims, req);
    return out;
  }

  private async login(attemptId: string, claims: IdTokenClaims, email: string, req: Request, res: Response): Promise<AdminMe> {
    const authenticatedAt = this.authTime(claims) ?? new Date();
    const result = await this.db.transaction().execute(async (trx) => {
      let admin = await trx
        .selectFrom('identity.admin_user')
        .select(['id', 'status', 'email', 'display_name'])
        .where('idp_issuer', '=', claims.issuer)
        .where('idp_subject', '=', claims.subject)
        .forUpdate()
        .executeTakeFirst();
      let created = false;
      if (!admin) {
        // JIT (AZ-05): rolsüz kayıt. Rolü olmayan admin yalnız kendi oturumunu görür.
        admin = await trx
          .insertInto('identity.admin_user')
          .values({ idp_issuer: claims.issuer, idp_subject: claims.subject, email, display_name: displayNameOf(claims, email) })
          .returning(['id', 'status', 'email', 'display_name'])
          .executeTakeFirstOrThrow();
        created = true;
        await this.audit.record(trx, {
          actor: { kind: 'admin', id: admin.id, roles: [] },
          action: 'backoffice.admin_user.create',
          object: { type: 'admin_user', id: admin.id },
          outcome: 'success',
          after: { via: 'sso_jit', roles: [] },
        });
      }
      if (admin.status !== 'active') {
        await this.finish(trx, attemptId, 'failed');
        return { kind: 'disabled', adminId: admin.id } as const;
      }
      const displayName = displayNameOf(claims, email);
      await trx
        .updateTable('identity.admin_user')
        .set({
          last_login_at: sql<Date>`now()`,
          ...(admin.email !== email ? { email } : {}),
          ...(claims.name !== null && admin.display_name !== displayName ? { display_name: displayName } : {}),
        })
        .where('id', '=', admin.id)
        .execute();
      const session = await this.sessions.issue(trx, {
        adminId: admin.id,
        amr: claims.amr,
        acr: claims.acr,
        authenticatedAt,
        replaces: req.admin?.sessionId ?? null,
      });
      await this.finish(trx, attemptId, 'completed');
      const principal = await this.sessions.load(trx, session.id);
      if (!principal) throw new Error('Yeni admin oturumu okunamadı');
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: admin.id, roles: principal.roles },
        action: 'backoffice.admin_session.login',
        object: { type: 'admin_session', id: session.id },
        outcome: 'success',
        after: { amr: claims.amr, acr: claims.acr, jit: created },
      });
      return { kind: 'ok', session, principal } as const;
    });
    if (result.kind === 'disabled') {
      void this.security.emit({
        type: 'auth.admin_sso.failed',
        severity: 'medium',
        decision: 'deny',
        reasonCode: 'disabled',
        actor: { kind: 'admin', id: result.adminId },
      });
      throw new ProblemException(Problems.adminSsoFailed());
    }
    this.sessions.writeCookies(res, result.session);
    return adminMe(result.principal);
  }

  private async reauth(
    attemptId: string,
    claim: Extract<Claim, { kind: 'exchange' }>,
    claims: IdTokenClaims,
    req: Request,
  ): Promise<AdminMe> {
    const admin = req.admin ?? null;
    // Aynı tarayıcı oturumu ve aynı kişi; IdP'de bu girişimden sonra kimlik doğrulanmış olmalı (`max_age=0`).
    const authAt = this.authTime(claims);
    let reason: string | null = null;
    if (admin === null || admin.sessionId !== claim.sessionId) reason = 'session_mismatch';
    else if (authAt === null || authAt.getTime() < claim.createdAt.getTime() - SKEW_MS) reason = 'stale_auth';
    const principal = await this.db.transaction().execute(async (trx) => {
      if (reason !== null || admin === null || authAt === null) {
        await this.finish(trx, attemptId, 'failed');
        return null;
      }
      const same = await trx
        .selectFrom('identity.admin_user')
        .select('id')
        .where('id', '=', admin.adminId)
        .where('idp_issuer', '=', claims.issuer)
        .where('idp_subject', '=', claims.subject)
        .executeTakeFirst();
      if (!same) {
        reason = 'identity_mismatch';
        await this.finish(trx, attemptId, 'failed');
        return null;
      }
      if (!(await this.sessions.markReauth(trx, admin.sessionId, authAt))) {
        reason = 'session_closed';
        await this.finish(trx, attemptId, 'failed');
        return null;
      }
      await this.finish(trx, attemptId, 'completed');
      const p = await this.sessions.load(trx, admin.sessionId);
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: admin.adminId, roles: admin.roles },
        action: 'backoffice.admin_session.reauth',
        object: { type: 'admin_session', id: admin.sessionId },
        outcome: 'success',
        after: { amr: claims.amr, acr: claims.acr },
      });
      return p;
    });
    if (principal === null) throw this.failed(reason ?? 'session_closed', admin);
    return adminMe(principal);
  }

  async logout(admin: AdminPrincipal, res: Response): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('identity.admin_session')
        .set({ revoked_at: sql<Date>`now()`, revoke_reason: 'logout' })
        .where('id', '=', admin.sessionId)
        .where('revoked_at', 'is', null)
        .execute();
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: admin.adminId, roles: admin.roles },
        action: 'backoffice.admin_session.logout',
        object: { type: 'admin_session', id: admin.sessionId },
        outcome: 'success',
      });
    });
    this.sessions.clearCookies(res);
  }

  /** IdP kimlik doğrulama anı; gelecekteyse şimdiye kırpılır (saat kayması; 0060 kısıtı). */
  private authTime(claims: IdTokenClaims): Date | null {
    if (claims.authTime === null) return null;
    return new Date(Math.min(claims.authTime * 1000, Date.now()));
  }

  private async finish(db: Db | Transaction<Database>, attemptId: string, status: 'completed' | 'failed'): Promise<void> {
    await db
      .updateTable('identity.admin_oidc_attempt')
      .set({ status, finished_at: sql<Date>`now()` })
      .where('id', '=', attemptId)
      .where('status', 'in', ['started', 'exchanged'])
      .execute();
  }

  /** Neden istemciye ayrıştırılmaz (aynı 401); güvenlik olayında sabit kodla. */
  private failed(reason: string, admin: AdminPrincipal | null): ProblemException {
    void this.security.emit({
      type: 'auth.admin_sso.failed',
      severity: reason.startsWith('id_token') || reason === 'identity_mismatch' ? 'medium' : 'low',
      decision: 'deny',
      reasonCode: reason.slice(0, 40),
      actor: adminActor(admin),
    });
    return new ProblemException(Problems.adminSsoFailed());
  }
}
