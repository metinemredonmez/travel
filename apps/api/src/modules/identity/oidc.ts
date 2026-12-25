// Apple ve Google ile giriş, web (ACC-02 AC1, ACC-03, ACC-04; 43-api Akış 2; 41 §3 auth_identity; 0043).
//
// Başlatma: girişim satırı açılır; `state`, `nonce` ve girişim çerezindeki bağlama değeri yalnız özetle saklanır.
// `__Host-oidc` çerezi (HttpOnly, SameSite=Lax) girişim kimliği + bağlama değeridir: callback yalnız girişimi
// başlatan tarayıcıdan tamamlanır (TOK-03; aynı tarayıcıda yeni başlatma eskisini geçersiz kılar).
//
// Callback: girişim kilitlenir, `state` ve çerez eşleşmeli; `started` → `exchanged` geçişi kodu tek kullanımlık yapar
// (tekrar ya da paralel ikinci istek aynı geçersiz yanıtı alır). Kod sağlayıcıda PKCE doğrulayıcısıyla değiş tokuş
// edilir, ID token doğrulanır (platform/oidc-protocol.ts). Karar:
// - `iss + sub` bağlı bir hesaptaysa giriş (askıdaki hesap giremez).
// - Değilse ve sağlayıcının DOĞRULADIĞI e-posta mevcut bir hesabın adresiyse otomatik bağlama YOK (ACC-02 AC1):
//   girişim `link_pending` olur, 409 `account-link-required`. Bağlama, aynı tarayıcıdan `link_identity` amaçlı e-posta
//   koduyla yapılır (otp.ts): kod hesabın adresine gider, girişime bağlanır.
// - Değilse yeni hesap: doğrulanmış e-posta zorunlu (hesap e-postasız olamaz; doğrulanmamış adres başkasının adresi
//   olabilir). Kapalı betada davet kodu ya da (bayrak açıksa) başlatırken bu tarayıcıda olan misafir üyelik gerekir;
//   kod yoksa girişim `signup_pending` olur ve aynı girişim kodla tamamlanabilir (sağlayıcıya yeniden gidilmez).
// Oturum kimliği her girişte yenilenir (SES-02).
//
// Mobil (SES-M; yerel SDK): başlatma yalnız girişim ve `nonce` üretir (çerez, `state`, PKCE yok). Uygulama `nonce`
// değerini DEĞİŞTİRMEDEN SDK'ya verir; callback ID token'ı aynı kurallarla doğrular, `aud` mobil kimliktir (Google:
// sunucu istemci kimliği, Apple: paket kimliği). Girişim tek kullanımlıktır; bağlama `nonce` ile (TOK-03). Davet kodu
// bekleyen girişim aynı ID token'la (aynı `iss + sub`) tamamlanır. E-postası mevcut hesapta olan yeni kimlik mobilde
// bağlanamaz (bağlama kodu tarayıcıya bağlı): 409 döner, girişim biter. Yanıt token çiftidir (login-channel.ts).
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import { ANONYMOUS, type Principal } from '../../platform/access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { ApiConfig, OidcProviderConfig } from '../../platform/config.js';
import { appendCookie, clearCookie, singleCookie } from '../../platform/cookies.js';
import type { Database, Db } from '../../platform/database.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { grantSignup } from './beta-codes.js';
import { normalizeEmail } from './email.js';
import { consentChannel, type LoginChannel, type LoginGrant, LoginIssuer, unsupported } from './login-channel.js';
import {
  authorizationUrl,
  b64url,
  exchangeCode,
  JwksCache,
  OidcError,
  pkceChallenge,
  pkceVerifier,
  redirectUri,
  sha256,
  verifyIdToken,
  type IdTokenClaims,
} from '../../platform/oidc-protocol.js';
import { Sessions } from './sessions.js';
import { UserViews } from './users.js';

export const OIDC_COOKIE = '__Host-oidc';
/** Çerez en uzun girişim ömrü kadar yaşar (başlatma 10 dk + bekleme en çok 10 dk; 0043 kısıtı). */
const COOKIE_MAX_AGE_SEC = 20 * 60;
const COOKIE_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

interface AttemptCookie {
  attemptId: string;
  binding: string;
}

function readCookie(req: Request): AttemptCookie | undefined {
  const m = COOKIE_PATTERN.exec(singleCookie(req, OIDC_COOKIE) ?? '');
  return m ? { attemptId: m[1] as string, binding: m[2] as string } : undefined;
}

/** Bekleyen girişimde saklanan doğrulanmış kimlik (MFA alanları kullanıcı girişinde kullanılmaz). */
function pendingClaims(issuer: string, subject: string, email: string | null): IdTokenClaims {
  return { issuer, subject, email, emailVerified: email !== null, amr: [], acr: null, authTime: null, name: null, hostedDomain: null };
}

function sameHash(stored: Buffer, value: string): boolean {
  const got = sha256(value);
  return stored.length === got.length && timingSafeEqual(stored, got);
}

/** Başarısız ya da kullanılmış girişim (neden istemciye ayrıştırılmaz; güvenlik olayında). */
type Fail = { kind: 'fail'; reason: string };
type Decision =
  | Fail
  | { kind: 'login'; userId: string; isNew: boolean; login: LoginGrant }
  | { kind: 'link_required' }
  | { kind: 'invite_required' }
  | { kind: 'email_required' };

class Rollback extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

@Injectable()
export class OidcLogin {
  private readonly keys = new JwksCache();

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly sessions: Sessions,
    private readonly users: UserViews,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
    private readonly flags: FeatureFlags,
    private readonly login: LoginIssuer,
    private readonly integrations: IntegrationMonitor,
  ) {}

  /** Yapılandırılmamış sağlayıcı yok sayılır (404; hangi sağlayıcının açık olduğu ayrıca sızmaz). */
  private provider(name: string): OidcProviderConfig {
    const p = name === 'google' || name === 'apple' ? this.config.oidc[name] : null;
    if (!p) throw new ProblemException(Problems.notFound());
    return p;
  }

  async start(name: string, input: Schemas['OidcStartInput'], req: Request, res: Response): Promise<Schemas['OidcStartResult']> {
    const provider = this.provider(name);
    if (input.client === 'mobile') return this.startMobile(provider, req);
    const p = req.principal;
    const attemptId = uuidv7();
    const state = b64url(randomBytes(32));
    const binding = b64url(randomBytes(32));
    const nonce = b64url(randomBytes(32));
    const row = await this.db
      .insertInto('identity.oidc_attempt')
      .values({
        id: attemptId,
        provider: provider.name,
        client: 'web',
        state_hash: sha256(state),
        binding_hash: sha256(binding),
        nonce_hash: sha256(nonce),
        guest_member_id: p.kind === 'guest' ? p.memberId : null,
        expires_at: sql<Date>`now() + interval '10 minutes'`,
      })
      .returning('expires_at')
      .executeTakeFirstOrThrow();
    appendCookie(res, OIDC_COOKIE, `${attemptId}.${binding}`, { httpOnly: true, sameSite: 'Lax', maxAgeSeconds: COOKIE_MAX_AGE_SEC });
    const verifier = pkceVerifier(this.config.identityPepper, attemptId, binding);
    return {
      attemptId,
      authorizationUrl: authorizationUrl(provider, {
        redirectUri: redirectUri(this.config.appPublicOrigin, provider.name),
        state,
        nonce,
        codeChallenge: pkceChallenge(verifier),
      }),
      nonce,
      expiresAt: row.expires_at.toISOString(),
    };
  }

  /** Mobil başlatma (SES-M): yalnız girişim ve `nonce`. Mobil kapalıysa 422; sağlayıcının mobil kimliği yoksa 404. */
  private async startMobile(provider: OidcProviderConfig, req: Request): Promise<Schemas['OidcStartResult']> {
    this.login.channel(req, 'mobile');
    if (provider.mobileAudience === null) throw new ProblemException(Problems.notFound());
    const attemptId = uuidv7();
    const nonce = b64url(randomBytes(32));
    const row = await this.db
      .insertInto('identity.oidc_attempt')
      .values({
        id: attemptId,
        provider: provider.name,
        client: 'mobile',
        state_hash: null,
        binding_hash: null,
        nonce_hash: sha256(nonce),
        guest_member_id: null,
        expires_at: sql<Date>`now() + interval '10 minutes'`,
      })
      .returning('expires_at')
      .executeTakeFirstOrThrow();
    return { attemptId, authorizationUrl: null, nonce, expiresAt: row.expires_at.toISOString() };
  }

  async complete(name: string, input: Schemas['OidcCallbackInput'], req: Request, res: Response): Promise<Schemas['AuthResult']> {
    const provider = this.provider(name);
    if ('idToken' in input) return this.completeMobile(provider, input, req, res);
    const web = input;
    if (web.tripInviteToken !== undefined) throw unsupported('/tripInviteToken', 'Davetle hesap açma bu sürümde desteklenmiyor.');
    const channel = this.login.channel(req, 'web');
    const cookie = readCookie(req);
    const p = req.principal;
    const guest: Principal = p.kind === 'guest' ? p : p.kind === 'user' ? await this.sessions.resolveGuest(req) : ANONYMOUS;

    // 1. Girişimi al: çerez ve state eşleşmeli; `started` girişim kod değişimi için tek kez alınır.
    const claim = await this.db.transaction().execute(async (trx) => {
      if (!cookie || cookie.attemptId !== web.attemptId) return { kind: 'fail', reason: 'binding' } as const;
      const a = await trx
        .selectFrom('identity.oidc_attempt')
        .select(['id', 'provider', 'status', 'state_hash', 'binding_hash', 'nonce_hash', 'guest_member_id', 'id_issuer', 'id_subject', 'id_email'])
        .select(sql<boolean>`expires_at > now()`.as('live'))
        .where('id', '=', web.attemptId)
        .where('client', '=', 'web')
        .forUpdate()
        .executeTakeFirst();
      if (!a || a.provider !== provider.name) return { kind: 'fail', reason: 'unknown_attempt' } as const;
      if (a.binding_hash === null || !sameHash(a.binding_hash, cookie.binding)) return { kind: 'fail', reason: 'binding' } as const;
      if (a.state_hash === null || !sameHash(a.state_hash, web.state)) return { kind: 'fail', reason: 'state' } as const;
      if (!a.live) return { kind: 'fail', reason: 'expired' } as const;
      if (a.status === 'started') {
        await trx.updateTable('identity.oidc_attempt').set({ status: 'exchanged' }).where('id', '=', a.id).execute();
        return { kind: 'exchange', nonceHash: a.nonce_hash, guestMemberId: a.guest_member_id } as const;
      }
      if (a.status === 'signup_pending' && a.id_issuer !== null && a.id_subject !== null) {
        const claims = pendingClaims(a.id_issuer, a.id_subject, a.id_email);
        return { kind: 'resume', claims, guestMemberId: a.guest_member_id } as const;
      }
      // Kullanılmış, değişim sürüyor, bağlama bekliyor ya da bitmiş: kod tekrarı (TOK-03).
      return { kind: 'fail', reason: `status_${a.status}` } as const;
    });
    if (claim.kind === 'fail') throw this.failed(provider.name, claim.reason);

    // 2. Kod değişimi ve ID token doğrulaması (transaction dışında; dış istek kilit tutmaz).
    let claims: IdTokenClaims;
    if (claim.kind === 'exchange') {
      try {
        const verifier = pkceVerifier(this.config.identityPepper, web.attemptId, cookie?.binding ?? '');
        const nowSec = Math.floor(Date.now() / 1000);
        const idToken = await exchangeCode(provider, {
          code: web.code,
          redirectUri: redirectUri(this.config.appPublicOrigin, provider.name),
          verifier,
          nowSec,
        });
        claims = await verifyIdToken(idToken, { provider, keys: this.keys, nonceHash: claim.nonceHash, nowSec });
        this.integrations.ok(`site_${provider.name}`);
      } catch (err) {
        if (!(err instanceof OidcError)) throw err;
        this.integrations.settle(`site_${provider.name}`, err.fault);
        await this.finish(this.db, web.attemptId, 'failed');
        throw this.failed(provider.name, err.reason);
      }
    } else {
      claims = claim.claims;
    }

    // 3. Karar.
    const guestBypass = guest.kind === 'guest' && (await this.flags.enabled('trips.guest_upgrade_bypasses_invite'));
    const inviteRequired = await this.flags.enabled('beta.invite_required');
    const viaGuest = guestBypass && guest.kind === 'guest' && claim.guestMemberId !== null && guest.memberId === claim.guestMemberId;
    let decision: Decision;
    try {
      decision = await this.db.transaction().execute((trx) =>
        this.decide(trx, provider, web.attemptId, claims, { channel, viaGuest, inviteRequired, betaInviteCode: web.betaInviteCode }),
      );
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
      decision = { kind: 'fail', reason: err.reason };
    }
    const login = this.settle(provider.name, decision);

    clearCookie(res, OIDC_COOKIE, { httpOnly: true, sameSite: 'Lax' });
    const out = this.login.respond(res, login.login);
    this.loginSucceeded(provider.name, login, 'web');
    const user = await this.users.load(login.userId);
    return {
      session: out.session,
      user: user ?? null,
      guestMembership: null,
      isNewUser: login.isNew,
      // Misafir oturumu sürer; bağlama kullanıcı onayıyla ayrı uçta (ACC-04; OTP ile aynı).
      claimableGuestMembership: guest.kind === 'guest' ? { tripId: guest.tripId, memberId: guest.memberId } : null,
      tokens: out.tokens,
      csrfToken: out.csrfToken,
    };
  }

  /**
   * Mobil callback (SES-M): girişim `nonce` ile bağlıdır (çerez yok). ID token her çağrıda doğrulanır; davet kodu
   * bekleyen girişimde aynı `iss + sub` olmalıdır (girişim kimliği yalnız ID token sahibince tamamlanır).
   */
  private async completeMobile(
    provider: OidcProviderConfig,
    input: Extract<Schemas['OidcCallbackInput'], { idToken: string }>,
    req: Request,
    res: Response,
  ): Promise<Schemas['AuthResult']> {
    const channel = this.login.channel(req, 'mobile', input.deviceName);
    if (input.tripInviteToken !== undefined) throw unsupported('/tripInviteToken', 'Davetle hesap açma bu sürümde desteklenmiyor.');
    const audience = provider.mobileAudience;
    if (audience === null) throw new ProblemException(Problems.notFound());

    const claim = await this.db.transaction().execute(async (trx) => {
      const a = await trx
        .selectFrom('identity.oidc_attempt')
        .select(['id', 'provider', 'status', 'nonce_hash', 'id_issuer', 'id_subject', 'id_email'])
        .select(sql<boolean>`expires_at > now()`.as('live'))
        .where('id', '=', input.attemptId)
        .where('client', '=', 'mobile')
        .forUpdate()
        .executeTakeFirst();
      if (!a || a.provider !== provider.name) return { kind: 'fail', reason: 'unknown_attempt' } as const;
      if (!a.live) return { kind: 'fail', reason: 'expired' } as const;
      if (a.status === 'started') {
        await trx.updateTable('identity.oidc_attempt').set({ status: 'exchanged' }).where('id', '=', a.id).execute();
        return { kind: 'verify', nonceHash: a.nonce_hash, pending: null } as const;
      }
      if (a.status === 'signup_pending' && a.id_issuer !== null && a.id_subject !== null) {
        const pending = pendingClaims(a.id_issuer, a.id_subject, a.id_email);
        return { kind: 'verify', nonceHash: a.nonce_hash, pending } as const;
      }
      return { kind: 'fail', reason: `status_${a.status}` } as const;
    });
    if (claim.kind === 'fail') throw this.failed(provider.name, claim.reason);

    let claims: IdTokenClaims;
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      claims = await verifyIdToken(input.idToken, { provider, keys: this.keys, nonceHash: claim.nonceHash, nowSec, audience });
      this.integrations.ok(`site_${provider.name}`);
    } catch (err) {
      if (!(err instanceof OidcError)) throw err;
      // Burada kod değişimi yok: bozuk token sağlayıcıya hiç gitmeden reddedilir, başarı sayılmaz.
      if (err.fault !== null) this.integrations.fail(`site_${provider.name}`, err.fault);
      await this.finish(this.db, input.attemptId, 'failed');
      throw this.failed(provider.name, err.reason);
    }
    if (claim.pending !== null) {
      if (claims.issuer !== claim.pending.issuer || claims.subject !== claim.pending.subject) {
        await this.finish(this.db, input.attemptId, 'failed');
        throw this.failed(provider.name, 'identity_mismatch');
      }
      // Sağlayıcı e-postayı yalnız ilk yetkilendirmede verebilir; beklemedeki doğrulanmış adres esastır.
      claims = claim.pending;
    }

    const inviteRequired = await this.flags.enabled('beta.invite_required');
    let decision: Decision;
    try {
      decision = await this.db.transaction().execute((trx) =>
        this.decide(trx, provider, input.attemptId, claims, { channel, viaGuest: false, inviteRequired, betaInviteCode: input.betaInviteCode }),
      );
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
      decision = { kind: 'fail', reason: err.reason };
    }
    const login = this.settle(provider.name, decision);
    const out = this.login.respond(res, login.login);
    this.loginSucceeded(provider.name, login, channel.kind === 'mobile' ? channel.client : 'web');
    const user = await this.users.load(login.userId);
    return {
      session: out.session,
      user: user ?? null,
      guestMembership: null,
      isNewUser: login.isNew,
      claimableGuestMembership: null,
      tokens: out.tokens,
      csrfToken: out.csrfToken,
    };
  }

  /** Karar giriş değilse uygun problemi fırlatır (web ve mobil aynı). */
  private settle(provider: string, decision: Decision): Extract<Decision, { kind: 'login' }> {
    switch (decision.kind) {
      case 'fail':
        throw this.failed(provider, decision.reason);
      case 'email_required':
        void this.security.emit({ type: 'auth.oidc.failed', severity: 'low', decision: 'deny', reasonCode: 'email_unverified', actor: { kind: 'anonymous' }, details: { provider } });
        throw new ProblemException(Problems.oidcEmailRequired());
      case 'invite_required':
        throw new ProblemException(Problems.betaInviteRequired());
      case 'link_required':
        void this.security.emit({
          type: 'auth.oidc.link_required',
          severity: 'info',
          decision: 'deny',
          reasonCode: 'email_in_use',
          actor: { kind: 'anonymous' },
          details: { provider },
        });
        throw new ProblemException(Problems.accountLinkRequired());
      case 'login':
        return decision;
    }
  }

  private loginSucceeded(provider: string, login: Extract<Decision, { kind: 'login' }>, client: string): void {
    void this.security.emit({
      type: 'auth.login.succeeded',
      severity: 'info',
      decision: 'allow',
      reasonCode: login.isNew ? 'oidc_signup' : 'oidc_login',
      actor: { kind: 'user', id: login.userId },
      details: { provider, client },
    });
  }

  private async decide(
    trx: Transaction<Database>,
    provider: OidcProviderConfig,
    attemptId: string,
    claims: IdTokenClaims,
    o: { channel: LoginChannel; viaGuest: boolean; inviteRequired: boolean; betaInviteCode: string | undefined },
  ): Promise<Decision> {
    const a = await trx
      .selectFrom('identity.oidc_attempt')
      .select(['status'])
      .select(sql<boolean>`expires_at > now()`.as('live'))
      .where('id', '=', attemptId)
      .forUpdate()
      .executeTakeFirst();
    if (!a || (a.status !== 'exchanged' && a.status !== 'signup_pending')) return { kind: 'fail', reason: 'status_changed' };
    if (a.status === 'signup_pending' && !a.live) return { kind: 'fail', reason: 'expired' };

    // Bağlı kimlik: giriş.
    const known = await trx
      .selectFrom('identity.auth_identity as i')
      .innerJoin('identity.app_user as u', 'u.id', 'i.user_id')
      .select(['i.id as identityId', 'u.id as userId', 'u.status'])
      .where('i.issuer', '=', claims.issuer)
      .where('i.subject', '=', claims.subject)
      .executeTakeFirst();
    if (known) {
      if (known.status === 'suspended') {
        await this.finish(trx, attemptId, 'failed');
        return { kind: 'fail', reason: 'suspended' };
      }
      await trx.updateTable('identity.auth_identity').set({ last_used_at: sql<Date>`now()` }).where('id', '=', known.identityId).execute();
      await trx.updateTable('identity.app_user').set({ last_login_at: sql<Date>`now()` }).where('id', '=', known.userId).execute();
      await this.finish(trx, attemptId, 'completed');
      const login = await this.login.issue(trx, known.userId, o.channel);
      return { kind: 'login', userId: known.userId, isNew: false, login };
    }

    const email = claims.emailVerified && claims.email !== null ? normalizeEmail(claims.email) : undefined;
    if (email === undefined) {
      await this.finish(trx, attemptId, 'failed');
      return { kind: 'email_required' };
    }
    const owner = await trx.selectFrom('identity.app_user').select('id').where('email_normalized', '=', email).executeTakeFirst();
    if (owner) {
      // Mobilde bağlama kodu doğrulanamaz (tarayıcıya bağlı): girişim biter, 409 döner (kimlik saklanmaz).
      if (o.channel.kind === 'mobile') {
        await this.finish(trx, attemptId, 'failed');
        return { kind: 'link_required' };
      }
      return this.pend(trx, attemptId, claims, email, owner.id);
    }

    // Yeni hesap (ACC-03): davet kodu ya da başlatırken bağlanan misafir üyelik.
    const grant = await grantSignup(trx, this.config, { viaGuest: o.viaGuest, inviteRequired: o.inviteRequired, code: o.betaInviteCode });
    // Kod durumu sızdırılmaz; girişim davet beklemeye devam eder.
    if (grant === null) return this.pend(trx, attemptId, claims, email, null);
    const user = await trx
      .insertInto('identity.app_user')
      .values({
        email_normalized: email,
        email_verified_at: sql<Date>`now()`,
        display_name: null,
        status: 'active',
        signup_via: grant.via,
        deletion_requested_at: null,
        deletion_effective_at: null,
        last_login_at: sql<Date>`now()`,
      })
      .onConflict((oc) => oc.column('email_normalized').where('email_normalized', 'is not', null).doNothing())
      .returning('id')
      .executeTakeFirst();
    // Aynı anda aynı adresle hesap açıldı: hiçbir şey yazılmadan geri alınır (girişim `exchanged` kalır ve süresi biter).
    if (!user) throw new Rollback('email_race');
    const identity = await trx
      .insertInto('identity.auth_identity')
      .values({ user_id: user.id, provider: provider.name, issuer: claims.issuer, subject: claims.subject, email_at_link: email })
      .onConflict((oc) => oc.columns(['issuer', 'subject']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (!identity) throw new Rollback('identity_race');
    if (grant.inviteId !== null) {
      await trx.insertInto('identity.beta_invite_redemption').values({ beta_invite_id: grant.inviteId, user_id: user.id }).execute();
    }
    // ACC-06: giriş ekranındaki aydınlatma metni sürümü (OTP ile aynı; [HUKUK-UZMAN]).
    await trx
      .insertInto('identity.consent_record')
      .values({
        subject_type: 'user',
        subject_id: user.id,
        purpose: 'privacy_notice',
        action: 'shown',
        document_code: 'aydinlatma',
        document_version: this.config.privacyNoticeVersion,
        channel: consentChannel(o.channel),
        iys_status: null,
        iys_synced_at: null,
      })
      .execute();
    await this.audit.record(trx, {
      actor: { kind: 'user', id: user.id },
      action: 'identity.user.create',
      object: { type: 'user', id: user.id },
      outcome: 'success',
      after: { signupVia: grant.via, method: provider.name, ...(grant.inviteId === null ? {} : { betaInviteId: grant.inviteId }) },
    });
    await this.finish(trx, attemptId, 'completed');
    const login = await this.login.issue(trx, user.id, o.channel);
    return { kind: 'login', userId: user.id, isNew: true, login };
  }

  /** Bekleme: bağlama (`linkUserId` dolu) ya da davet kodu. Süre en çok 10 dakika uzar (0043 kısıtı 20 dk). */
  private async pend(trx: Transaction<Database>, attemptId: string, claims: IdTokenClaims, email: string, linkUserId: string | null): Promise<Decision> {
    await trx
      .updateTable('identity.oidc_attempt')
      .set({
        status: linkUserId === null ? 'signup_pending' : 'link_pending',
        id_issuer: claims.issuer,
        id_subject: claims.subject,
        id_email: email,
        link_user_id: linkUserId,
        expires_at: sql<Date>`least(now() + interval '10 minutes', created_at + interval '20 minutes')`,
      })
      .where('id', '=', attemptId)
      .execute();
    return linkUserId === null ? { kind: 'invite_required' } : { kind: 'link_required' };
  }

  /** Girişimi bitirir; doğrulanan kimlik satırda kalmaz. */
  private async finish(db: Db | Transaction<Database>, attemptId: string, status: 'completed' | 'failed'): Promise<void> {
    await db
      .updateTable('identity.oidc_attempt')
      .set({ status, id_issuer: null, id_subject: null, id_email: null, link_user_id: null, finished_at: sql<Date>`now()` })
      .where('id', '=', attemptId)
      .where('status', 'not in', ['completed', 'failed'])
      .execute();
  }

  private failed(provider: string, reason: string): ProblemException {
    void this.security.emit({
      type: 'auth.oidc.failed',
      severity: reason === 'binding' || reason === 'state' || reason.startsWith('id_token') ? 'medium' : 'low',
      decision: 'deny',
      reasonCode: reason,
      actor: { kind: 'anonymous' },
      details: { provider },
    });
    return new ProblemException(Problems.oidcFailed());
  }

  // ---- `link_identity` e-posta kodu (otp.ts) ----

  /**
   * Bağlama kodu istenebilecek girişim: bu tarayıcının girişim çerezi, `link_pending`, süresi geçmemiş ve adres
   * girişimdeki (hesabın) adresi. Değilse undefined; çağıran aynı yanıtı döner ve kod üretmez (varlık sızmaz).
   */
  async linkAttemptFor(req: Request, email: string): Promise<string | undefined> {
    const cookie = readCookie(req);
    if (!cookie) return undefined;
    const a = await this.db
      .selectFrom('identity.oidc_attempt')
      .select(['id', 'binding_hash', 'id_email'])
      .where('id', '=', cookie.attemptId)
      .where('status', '=', 'link_pending')
      .where('client', '=', 'web')
      .where('expires_at', '>', sql<Date>`now()`)
      .executeTakeFirst();
    if (!a || a.binding_hash === null || !sameHash(a.binding_hash, cookie.binding) || a.id_email !== email) return undefined;
    return a.id;
  }

  /**
   * Kod doğrulandıktan sonra, kodun transaction'ında: kimliği girişimdeki hesaba bağlar ve girişimi bitirir. Aynı
   * tarayıcı (çerez) zorunlu; hesap adresi değişmiş, hesap askıda ya da kimlik bu arada başka hesaba bağlanmışsa
   * bağlanmaz. Döner: hesap ve sağlayıcı ya da undefined.
   */
  async completeLink(
    trx: Transaction<Database>,
    attemptId: string | null,
    email: string,
    req: Request,
  ): Promise<{ userId: string; provider: string } | undefined> {
    const cookie = readCookie(req);
    if (attemptId === null || !cookie || cookie.attemptId !== attemptId) return undefined;
    const a = await trx
      .selectFrom('identity.oidc_attempt')
      .select(['id', 'provider', 'status', 'binding_hash', 'id_issuer', 'id_subject', 'id_email', 'link_user_id'])
      .select(sql<boolean>`expires_at > now()`.as('live'))
      .where('id', '=', attemptId)
      .forUpdate()
      .executeTakeFirst();
    if (!a || a.status !== 'link_pending' || !a.live || a.binding_hash === null || !sameHash(a.binding_hash, cookie.binding)) return undefined;
    if (a.id_email !== email || a.link_user_id === null || a.id_issuer === null || a.id_subject === null) return undefined;
    const user = await trx
      .selectFrom('identity.app_user')
      .select(['id', 'status', 'email_normalized'])
      .where('id', '=', a.link_user_id)
      .forUpdate()
      .executeTakeFirst();
    if (!user || user.status === 'suspended' || user.email_normalized !== email) return undefined;
    const linked = await trx
      .insertInto('identity.auth_identity')
      .values({ user_id: user.id, provider: a.provider, issuer: a.id_issuer, subject: a.id_subject, email_at_link: email })
      .onConflict((oc) => oc.doNothing())
      .returning('id')
      .executeTakeFirst();
    if (!linked) return undefined;
    await this.finish(trx, a.id, 'completed');
    await this.audit.record(trx, {
      actor: { kind: 'user', id: user.id },
      action: 'identity.auth_identity.link',
      object: { type: 'user', id: user.id },
      outcome: 'success',
      after: { provider: a.provider, identityId: linked.id },
    });
    return { userId: user.id, provider: a.provider };
  }

  clearCookie(res: Response): void {
    clearCookie(res, OIDC_COOKIE, { httpOnly: true, sameSite: 'Lax' });
  }
}
