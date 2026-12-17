// E-posta koduyla giriş (ACC-01, ACC-03; 43-api §3 Akış 1; 41 §10.2).
//
// İstek: yanıt hesabın varlığından bağımsızdır (ACC-01 AC4). Kod CSPRNG ile üretilir; challenge tablosunda
// yalnız HMAC'i saklanır. Kod, challenge ile AYNI transaction'da e-posta kutusuna zarf şifreli yazılır ve
// worker tarafından gönderilir (40 §12.2): api e-posta göndermez, yanıt süresi gönderime bağlı değildir.
// Doğrulama: challenge satırı kilitlenir; yanlış, süresi geçmiş ya da kullanılmış kod aynı yanıtı alır;
// 5. yanlışta challenge yanar. Doğru kod atomik tüketilir, oturum yenilenir (SES-02).
//
// Amaçlar (AUT-03; 43-api §3 OTP amaçları). Kod yalnız istendiği amaçla kullanılır:
// - `login`: giriş ya da yeni hesap (beta kodu).
// - `guest_upgrade` (ACC-04): bu tarayıcıda misafir olan kişi hesap açar ya da hesabına girer. Challenge misafir
//   çerezindeki üyeye bağlanır. Yeni hesapta beta kodu yerine misafir üyelik geçer (ACC-03 AC2; bayrak
//   `trips.guest_upgrade_bypasses_invite`), yalnız doğrulama aynı misafir oturumundan yapılırsa. Üyelik bu uçta
//   bağlanmaz: yanıt `claimableGuestMembership` döner, bağlama kullanıcı onayıyla ayrı uçtadır.
// - `guest_rejoin` (GRP-03 AC4): misafir başka cihazdan davet linki ve katılırken verdiği adresle plana döner.
//   Adres bu planda misafir değilse yanıt aynıdır ama kod üretilmez ve e-posta gitmez (varlık sızmaz). Kod doğrulanınca
//   adres doğrulanmış sayılır; İLK doğrulamada üyenin önceki bütün misafir oturumları kapanır: adres doğrulanmadan
//   açılmış bir oturum (başkasının adresiyle katılan biri) doğrulanmış kişinin üyeliğini paylaşamaz (Varsayım,
//   43-api ACC-04 notu).
// - `guest_merge` (GRP-14, PRD §6.5): misafir iki kaydını kendisi birleştirir. Challenge misafir çerezindeki üyeye
//   bağlanır; kod yalnız adres planda başka bir etkin üyenin doğrulanmış misafir adresi ya da hesap adresiyse gönderilir
//   (yanıt aynı). Bu kod giriş ucunda doğrulanmaz: birleştirme ucu `GuestMergeCodes.consume` ile kendi transaction'ında
//   tüketir.
// - `link_identity` (ACC-02 AC1): Apple/Google girişinde sağlayıcının doğruladığı adres mevcut bir hesaba aitse
//   otomatik bağlama yapılmaz. Kod yalnız bu tarayıcının OIDC girişimi bağlama bekliyorsa ve adres girişimdeki hesap
//   adresiyse gönderilir (yanıt aynı); challenge girişime bağlanır. Doğrulama aynı tarayıcıdan (girişim çerezi) yapılır;
//   kimlik hesaba eklenir ve hesap oturumu açılır.
//
// Giriş bağlantısı (D2-01; AUT-02, RES-01; sahip kararı 17.12.2026): `login` amaçlı her kod e-postası ayrıca tek
// kullanımlık bir bağlantı taşır (256 bit; satırda HMAC'i). Bağlantı girişim kimliği gerektirmez ve yanlış kod
// sayacından bağımsızdır: başkası bu adrese kod isteyip kotayı ve kilidi doldursa da posta kutusunun sahibi gelen
// e-postadaki bağlantıyla girer. Kodla aynı challenge'dır (biri kullanılınca ikisi de geçersiz, süre aynı). Bağlantı
// web sayfasında `#` sonrasında durur (sunucuya ve tarama ön yüklemesine gitmez); sayfa yalnız tıklamayla
// `POST /v1/auth/otp/link` çağırır. Misafir amaçları ve bağlama kodu bağlantı taşımaz (tarayıcıya bağlıdır).
//
// İstemci (SES-M): `client = web` çerez oturumu, `client = mobile` token çifti (login-channel.ts). Mobilde yalnız `login`
// amaçlı kod doğrulanır; misafir amaçları ve bağlama kodu tarayıcıya bağlıdır (NFR-13; ACC-02 AC1).
import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import { ANONYMOUS, type Principal } from '../../platform/access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { CaptchaGate } from '../../platform/captcha.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { normalizeIp } from '../../platform/request-context.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import {
  betaCodeHmac,
  identityHmac,
  LINK_TOKEN_PATTERN,
  newLinkToken,
  newOtpCode,
  otpCodeHmac,
  otpLinkHmac,
  PEPPER_VERSION,
} from './credentials.js';
import { EmailOutbox } from '../notifications/index.js';
import { normalizeEmail } from './email.js';
import { GuestSessions } from './guest-sessions.js';
import { consentChannel, type LoginGrant, LoginIssuer } from './login-channel.js';
import { OidcLogin } from './oidc.js';
import { type IssuedSession, Sessions } from './sessions.js';
import { UserViews } from './users.js';

const VALID_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const RESEND_AFTER_SEC = 60;
type CodePurpose = 'login' | 'guest_upgrade' | 'guest_rejoin' | 'guest_merge' | 'link_identity';
const SUPPORTED: ReadonlySet<string> = new Set<CodePurpose>(['login', 'guest_upgrade', 'guest_rejoin', 'guest_merge', 'link_identity']);
/** Giriş ucunda doğrulanabilen amaçlar; `guest_merge` yalnız birleştirme ucunda tüketilir (AUT-03). */
const VERIFIABLE: ReadonlySet<string> = new Set<CodePurpose>(['login', 'guest_upgrade', 'guest_rejoin', 'link_identity']);

/** Davet token'ının hash'i; tanım trips/invite-token.ts ile aynıdır (token metninin SHA-256'sı). */
function inviteTokenHash(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

function unsupported(pointer: string, detail: string): ProblemException {
  const error: FieldError = { pointer, code: 'unsupported_combination', detail };
  return new ProblemException(Problems.validationFailed([error]));
}

/** Challenge'ı kanıtlayan: girişim kimliği + kod ya da e-postadaki bağlantı (D2-01). */
type Proof = { kind: 'code'; challengeId: string; code: string } | { kind: 'link'; token: string };

/** Kod ve bağlantı doğrulamasında ortak oturum seçenekleri. */
interface LoginOptions {
  client: Schemas['OtpVerifyInput']['client'];
  betaInviteCode?: string;
  deviceName?: string;
}

type VerifyOutcome =
  | { kind: 'invalid' }
  | { kind: 'wrong'; locked: boolean; emailHmac: Buffer }
  | { kind: 'ok'; userId: string; isNew: boolean; login: LoginGrant; linkedProvider?: string }
  | { kind: 'guest'; tripId: string; memberId: string; firstVerification: boolean; session: IssuedSession };

@Injectable()
export class OtpLogin {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly limiter: RateLimiter,
    private readonly captcha: CaptchaGate,
    private readonly emails: EmailOutbox,
    private readonly sessions: Sessions,
    private readonly guests: GuestSessions,
    private readonly users: UserViews,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
    private readonly flags: FeatureFlags,
    private readonly oidc: OidcLogin,
    private readonly login: LoginIssuer,
  ) {}

  async request(input: Schemas['OtpRequestInput'], req: Request): Promise<Schemas['OtpChallenge']> {
    if (!SUPPORTED.has(input.purpose)) throw unsupported('/purpose', 'Bu kod amacı bu sürümde desteklenmiyor.');
    const purpose: CodePurpose = input.purpose;
    const p = req.principal;
    if (purpose !== 'guest_rejoin' && input.inviteToken !== undefined) {
      throw unsupported('/inviteToken', 'Davet linki yalnız plana dönüş kodunda (guest_rejoin) gönderilir.');
    }
    if (purpose === 'guest_upgrade' && p.kind !== 'guest') {
      throw unsupported('/purpose', 'Hesaba yükseltme için bu tarayıcıda plana misafir olarak katılmış olmalısınız.');
    }
    if (purpose === 'guest_merge' && p.kind !== 'guest') {
      throw unsupported('/purpose', 'Kayıt birleştirme için bu tarayıcıda plana misafir olarak katılmış olmalısınız.');
    }
    if (purpose === 'guest_rejoin') {
      if (p.kind === 'user') throw unsupported('/purpose', 'Hesabınızla giriş yaptınız; plana hesabınızla katılın.');
      if (input.inviteToken === undefined) {
        throw new ProblemException(
          Problems.validationFailed([{ pointer: '/inviteToken', code: 'required', detail: 'Plana dönüş için davet linki gerekli.' }]),
        );
      }
    }
    const email = normalizeEmail(input.email);
    if (email === undefined) {
      throw new ProblemException(Problems.validationFailed([{ pointer: '/email', code: 'format', detail: 'Geçerli bir e-posta adresi girin.' }]));
    }
    // ACC-01 AC2: e-posta başına saatte 5 (IP boyutu guard'da). AUT-02: aşımda geçerli `captchaToken` geçirir
    // (tavan `auth-otp-email-captcha`); başkası bu adresin kotasını doldurarak sahibini kilitleyemez.
    await this.limiter.enforce('auth-otp-email', `email:${email}`, { kind: 'anonymous' }, undefined, {
      run: (action) => this.captcha.check(req, input.captchaToken, action),
    });
    const challenge: Schemas['OtpChallenge'] = { challengeId: uuidv7(), expiresInSec: VALID_MINUTES * 60, resendAfterSec: RESEND_AFTER_SEC, codeLength: 6 };

    let memberId: string | null = p.kind === 'guest' && (purpose === 'guest_upgrade' || purpose === 'guest_merge') ? p.memberId : null;
    if (purpose === 'guest_merge') {
      const { rows } = await sql<{ ok: boolean }>`
        SELECT trips.guest_merge_email_matches(${memberId}::uuid, ${email}) AS ok`.execute(this.db);
      // Adres planda birleştirilecek bir kayda ait değilse kod üretilmez; yanıt aynı (varlık sızmaz).
      if (rows[0]?.ok !== true) return challenge;
    }
    if (purpose === 'guest_rejoin') {
      const { rows } = await sql<{ id: string | null }>`
        SELECT trips.find_rejoin_guest(${inviteTokenHash(input.inviteToken as string)}, ${email}) AS id`.execute(this.db);
      memberId = rows[0]?.id ?? null;
      // ACC-01 AC4 ile aynı ilke: davet geçersizse ya da adres bu planda misafir değilse yanıt değişmez.
      if (memberId === null) return challenge;
    }
    let oidcAttemptId: string | null = null;
    if (purpose === 'link_identity') {
      // Bağlama bekleyen girişim yoksa, başka tarayıcınınsa ya da adres girişimdeki hesabın adresi değilse yanıt aynı.
      oidcAttemptId = (await this.oidc.linkAttemptFor(req, email)) ?? null;
      if (oidcAttemptId === null) return challenge;
    }

    const id = challenge.challengeId;
    const code = newOtpCode();
    // D2-01: yalnız giriş kodu bağlantı taşır; misafir amaçları ve bağlama tarayıcıya bağlıdır.
    const linkToken = purpose === 'login' ? newLinkToken() : undefined;
    const ip = normalizeIp(req.socket.remoteAddress);
    await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('identity.otp_challenge')
        .values({
          id,
          email_normalized: email,
          purpose,
          code_hmac: otpCodeHmac(this.config.identityPepper, id, code),
          pepper_version: PEPPER_VERSION,
          trip_member_id: memberId,
          // Süre veritabanı saatinden: uygulama ve DB saat farkı kısıtı bozmasın.
          expires_at: sql<Date>`now() + make_interval(mins => ${VALID_MINUTES})`,
          consumed_at: null,
          request_ip_hmac: ip === undefined ? null : identityHmac(this.config.identityPepper, 'ip:v1', ip),
          oidc_attempt_id: oidcAttemptId,
          link_hmac: linkToken === undefined ? null : otpLinkHmac(this.config.identityPepper, linkToken),
        })
        .execute();
      await this.emails.enqueueLoginCode(trx, {
        to: email,
        purpose,
        code,
        validMinutes: VALID_MINUTES,
        challengeId: id,
        ...(linkToken !== undefined ? { linkToken } : {}),
      });
    });
    return challenge;
  }

  async verify(input: Schemas['OtpVerifyInput'], req: Request, res: Response): Promise<Schemas['AuthResult']> {
    if (input.tripInviteToken !== undefined) throw unsupported('/tripInviteToken', 'Davetle hesap açma bu sürümde desteklenmiyor.');
    return this.complete({ kind: 'code', challengeId: input.challengeId, code: input.code }, input, req, res);
  }

  /**
   * E-postadaki bağlantıyla giriş (D2-01). Yalnız `login` amaçlı, süresi geçmemiş ve kullanılmamış challenge; yanlış
   * kod sayacına bakılmaz. Geçersiz, kullanılmış ya da süresi geçmiş bağlantı kodla aynı 400 `otp-invalid` yanıtını alır.
   */
  async verifyLink(input: Schemas['OtpLinkInput'], req: Request, res: Response): Promise<Schemas['AuthResult']> {
    return this.complete({ kind: 'link', token: input.token }, input, req, res);
  }

  private async complete(proof: Proof, input: LoginOptions, req: Request, res: Response): Promise<Schemas['AuthResult']> {
    // Web: çerez oturumu; mobil (SES-M): token çifti. Mobilde misafir yoktur (NFR-13).
    const channel = this.login.channel(req, input.client, input.deviceName);
    const p = req.principal;
    // Tarayıcıdaki misafir oturumu. İki çerez birlikte gelirse kullanıcı kazanır; misafir çerezi yine okunur (ACC-04).
    const guest: Principal =
      channel.kind === 'mobile' ? ANONYMOUS : p.kind === 'guest' ? p : p.kind === 'user' ? await this.sessions.resolveGuest(req) : ANONYMOUS;
    const guestBypass = guest.kind === 'guest' && (await this.flags.enabled('trips.guest_upgrade_bypasses_invite'));

    const outcome = await this.db.transaction().execute(async (trx): Promise<VerifyOutcome> => {
      const query = trx
        .selectFrom('identity.otp_challenge')
        .select(['id', 'email_normalized', 'purpose', 'code_hmac', 'pepper_version', 'attempts', 'consumed_at', 'trip_member_id', 'oidc_attempt_id'])
        .select(sql<boolean>`expires_at > now()`.as('live'))
        .forUpdate();
      const ch =
        proof.kind === 'code'
          ? await query.where('id', '=', proof.challengeId).executeTakeFirst()
          : LINK_TOKEN_PATTERN.test(proof.token)
            ? await query
                .where('link_hmac', '=', otpLinkHmac(this.config.identityPepper, proof.token))
                .where('purpose', '=', 'login')
                .executeTakeFirst()
            : undefined;
      if (!ch || ch.consumed_at !== null || !ch.live || !VERIFIABLE.has(ch.purpose)) return { kind: 'invalid' };
      if (ch.pepper_version !== PEPPER_VERSION) return { kind: 'invalid' };
      if (proof.kind === 'code') {
        // Kod denemesi sayılır; bağlantı bu sayaçtan bağımsızdır (D2-01).
        if (ch.attempts >= MAX_ATTEMPTS) return { kind: 'invalid' };
        const expected = otpCodeHmac(this.config.identityPepper, ch.id, proof.code);
        if (!timingSafeEqual(expected, ch.code_hmac)) {
          const attempts = ch.attempts + 1;
          await trx.updateTable('identity.otp_challenge').set({ attempts }).where('id', '=', ch.id).execute();
          return { kind: 'wrong', locked: attempts >= MAX_ATTEMPTS, emailHmac: identityHmac(this.config.identityPepper, 'email:v1', ch.email_normalized) };
        }
      }
      // Misafir amaçları ve bağlama kodu tarayıcıya bağlıdır (NFR-13; ACC-02 bağlama aynı tarayıcıda): mobilde yalnız
      // giriş. Hata transaction'ı geri alır, kod tüketilmez.
      if (channel.kind === 'mobile' && ch.purpose !== 'login') {
        throw unsupported('/challengeId', 'Bu kod yalnız web\'de kullanılabilir.');
      }
      // Kayıtlı kullanıcının tarayıcısına misafir çerezi yazılmaz (CSRF kullanıcı oturumuna bağlı kalır). Hata
      // transaction'ı geri alır: kod tüketilmez, çıkış yapıp aynı kodla tekrar denenebilir.
      if (ch.purpose === 'guest_rejoin' && p.kind === 'user') {
        throw unsupported('/challengeId', 'Hesabınızla giriş yaptınız; plana hesabınızla katılın.');
      }
      // AUT-03: tüketim koşullu; aynı kodla eşzamanlı ikinci istek 0 satır görür.
      const consumed = await trx
        .updateTable('identity.otp_challenge')
        .set({ consumed_at: sql<Date>`now()` })
        .where('id', '=', ch.id)
        .where('consumed_at', 'is', null)
        .executeTakeFirst();
      if (consumed.numUpdatedRows !== 1n) return { kind: 'invalid' };

      if (ch.purpose === 'guest_rejoin') return this.rejoin(trx, ch.trip_member_id, ch.email_normalized, guest);
      if (ch.purpose === 'link_identity') {
        // Kod tüketilmiş kalır: girişim çerezi yoksa ya da girişim artık geçerli değilse aynı geçersiz yanıt.
        const linked = await this.oidc.completeLink(trx, ch.oidc_attempt_id, ch.email_normalized, req);
        if (!linked) return { kind: 'invalid' };
        await trx.updateTable('identity.app_user').set({ last_login_at: sql<Date>`now()` }).where('id', '=', linked.userId).execute();
        const login = await this.login.issue(trx, linked.userId, channel);
        return { kind: 'ok', userId: linked.userId, isNew: false, login, linkedProvider: linked.provider };
      }

      let user = await trx
        .selectFrom('identity.app_user')
        .select(['id', 'status'])
        .where('email_normalized', '=', ch.email_normalized)
        .executeTakeFirst();
      let isNew = false;
      if (!user) {
        // ACC-03: kapalı betada yeni hesap yalnız geçerli davet koduyla. Kod yok, bilinmiyor, süresi geçmiş ya da
        // dolmuşsa aynı yanıt (kod durumu sızdırılmaz). Hata transaction'ı geri alır: challenge tüketilmemiş kalır,
        // kullanıcı aynı kodla davet kodunu ekleyerek tekrar deneyebilir.
        // ACC-03 AC2 / ACC-04: misafir yükseltmesinde beta kodu yerine misafir üyelik geçer; challenge'ın bağlandığı
        // üye bu tarayıcının etkin misafir oturumu olmalı. Beta kodu verilmiş olsa da tüketilmez.
        const viaGuest = ch.purpose === 'guest_upgrade' && guestBypass && guest.kind === 'guest' && guest.memberId === ch.trip_member_id;
        let inviteId: string | null = null;
        if (!viaGuest) {
          if (input.betaInviteCode === undefined) throw new ProblemException(Problems.betaInviteRequired());
          const invite = await trx
            .updateTable('identity.beta_invite')
            .set({ use_count: sql<number>`use_count + 1` })
            .where('code_hmac', '=', betaCodeHmac(this.config.identityPepper, input.betaInviteCode))
            .where('revoked_at', 'is', null)
            .where((eb) => eb.or([eb('expires_at', 'is', null), eb('expires_at', '>', sql<Date>`now()`)]))
            .where('use_count', '<', sql<number>`max_uses`)
            .returning('id')
            .executeTakeFirst();
          if (!invite) throw new ProblemException(Problems.betaInviteRequired());
          inviteId = invite.id;
        }
        user = await trx
          .insertInto('identity.app_user')
          .values({
            email_normalized: ch.email_normalized,
            email_verified_at: sql<Date>`now()`,
            display_name: null,
            status: 'active',
            signup_via: viaGuest ? 'guest_upgrade' : 'beta_invite',
            deletion_requested_at: null,
            deletion_effective_at: null,
            last_login_at: sql<Date>`now()`,
          })
          .returning(['id', 'status'])
          .executeTakeFirstOrThrow();
        if (inviteId !== null) {
          await trx.insertInto('identity.beta_invite_redemption').values({ beta_invite_id: inviteId, user_id: user.id }).execute();
        }
        // ACC-06: giriş ekranında gösterilen aydınlatma metni sürümü kaydedilir ([HUKUK-UZMAN]: "gösterildi" kaydının
        // yeterliliği ve metin içeriği).
        await trx
          .insertInto('identity.consent_record')
          .values({
            subject_type: 'user',
            subject_id: user.id,
            purpose: 'privacy_notice',
            action: 'shown',
            document_code: 'aydinlatma',
            document_version: this.config.privacyNoticeVersion,
            channel: consentChannel(channel),
            iys_status: null,
            iys_synced_at: null,
          })
          .execute();
        await this.audit.record(trx, {
          actor: { kind: 'user', id: user.id },
          action: 'identity.user.create',
          object: { type: 'user', id: user.id },
          outcome: 'success',
          after: viaGuest ? { signupVia: 'guest_upgrade', guestMemberId: ch.trip_member_id } : { signupVia: 'beta_invite', betaInviteId: inviteId },
        });
        isNew = true;
      } else {
        // Askıdaki hesap kod doğrulansa da giriş yapamaz; kod tüketilmiş kalır.
        if (user.status === 'suspended') return { kind: 'invalid' };
        await trx
          .updateTable('identity.app_user')
          .set({ last_login_at: sql<Date>`now()`, email_verified_at: sql<Date>`coalesce(email_verified_at, now())` })
          .where('id', '=', user.id)
          .execute();
      }
      const login = await this.login.issue(trx, user.id, channel);
      return { kind: 'ok', userId: user.id, isNew, login };
    });

    if (outcome.kind === 'invalid' || outcome.kind === 'wrong') {
      void this.security.emit({
        type: outcome.kind === 'wrong' && outcome.locked ? 'auth.otp.locked' : 'auth.otp.failed',
        severity: outcome.kind === 'wrong' && outcome.locked ? 'medium' : 'low',
        decision: 'deny',
        reasonCode: proof.kind === 'link' ? 'link_invalid' : outcome.kind,
        actor: { kind: 'anonymous' },
        ...(outcome.kind === 'wrong' ? { subjectHmac: outcome.emailHmac } : {}),
      });
      throw new ProblemException(Problems.otpInvalid());
    }

    if (outcome.kind === 'guest') {
      const csrfToken = this.guests.writeCookies(res, outcome.session);
      void this.security.emit({
        type: 'auth.guest.rejoined',
        severity: 'info',
        decision: 'allow',
        reasonCode: outcome.firstVerification ? 'first_verification' : 'verified',
        actor: { kind: 'guest', id: outcome.memberId },
        details: { tripId: outcome.tripId },
      });
      return {
        session: {
          type: 'guest',
          idleExpiresAt: outcome.session.idleExpiresAt.toISOString(),
          absoluteExpiresAt: outcome.session.absoluteExpiresAt.toISOString(),
          authenticatedAt: outcome.session.createdAt.toISOString(),
        },
        user: null,
        guestMembership: { tripId: outcome.tripId, memberId: outcome.memberId },
        isNewUser: false,
        claimableGuestMembership: null,
        tokens: null,
        csrfToken,
      };
    }

    const out = this.login.respond(res, outcome.login);
    if (outcome.linkedProvider !== undefined) {
      this.oidc.clearCookie(res);
      void this.security.emit({
        type: 'auth.oidc.linked',
        severity: 'medium',
        decision: 'allow',
        reasonCode: 'email_code',
        actor: { kind: 'user', id: outcome.userId },
        details: { provider: outcome.linkedProvider },
      });
    }
    void this.security.emit({
      type: 'auth.login.succeeded',
      severity: 'info',
      decision: 'allow',
      reasonCode: outcome.linkedProvider !== undefined ? 'oidc_link' : outcome.isNew ? 'signup' : 'login',
      actor: { kind: 'user', id: outcome.userId },
      details: { client: channel.kind === 'mobile' ? channel.client : 'web', via: proof.kind },
    });
    const user = await this.users.load(outcome.userId);
    return {
      session: out.session,
      user: user ?? null,
      guestMembership: null,
      isNewUser: outcome.isNew,
      // Misafir oturumu sürer; bağlama kullanıcı onayıyla `POST /v1/me/guest-memberships/claim` ile (ACC-04).
      claimableGuestMembership: guest.kind === 'guest' ? { tripId: guest.tripId, memberId: guest.memberId } : null,
      tokens: out.tokens,
      csrfToken: out.csrfToken,
    };
  }

  /**
   * GRP-03 AC4: adres misafir üyede hâlâ kayıtlı ve üyelik etkinse doğrulanmış sayılır ve bu tarayıcıya yeni misafir
   * oturumu açılır. İlk doğrulamada üyenin önceki oturumları kapanır; tarayıcının eski misafir oturumu yerini yenisine
   * bırakır. Üyelik artık etkin değilse kod tüketilmiş olarak aynı geçersiz yanıt döner.
   */
  private async rejoin(trx: Transaction<Database>, memberId: string | null, email: string, browserGuest: Principal): Promise<VerifyOutcome> {
    if (memberId === null) return { kind: 'invalid' };
    const { rows } = await sql<{ trip_id: string; first_verification: boolean }>`
      SELECT trip_id, first_verification FROM trips.confirm_guest_email(${memberId}::uuid, ${email})`.execute(trx);
    const confirmed = rows[0];
    if (!confirmed) return { kind: 'invalid' };
    if (confirmed.first_verification) await this.guests.revokeAllForMember(memberId, 'security', trx);
    if (browserGuest.kind === 'guest') await this.guests.revoke(browserGuest.sessionId, 'rotated', trx);
    const session = await this.guests.issue(trx, confirmed.trip_id, memberId);
    await this.audit.record(trx, {
      actor: { kind: 'guest', id: memberId, roles: ['guest'] },
      action: 'identity.guest.rejoin',
      object: { type: 'trip_member', id: memberId },
      tripId: confirmed.trip_id,
      outcome: 'success',
      after: { firstVerification: confirmed.first_verification },
    });
    return { kind: 'guest', tripId: confirmed.trip_id, memberId, firstVerification: confirmed.first_verification, session };
  }
}

export type MergeCodeOutcome = { kind: 'ok' } | { kind: 'invalid' } | { kind: 'wrong'; locked: boolean; emailHmac: Buffer };

/**
 * Kayıt birleştirme kodu (GRP-14; 43-openapi proposeMemberMerge `self_email`; AUT-03). Çağıranın transaction'ında
 * tüketilir; challenge çağıran misafir üyeye bağlı ve `guest_merge` amaçlı olmalı. Yanlış kod deneme sayısını artırır
 * (5. yanlışta yanar); çağıran bu sonucu transaction'ı geri almadan döndürmeli ki sayaç kalıcı olsun.
 */
@Injectable()
export class GuestMergeCodes {
  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly security: SecurityEvents,
  ) {}

  async consume(trx: Transaction<Database>, challengeId: string, code: string, memberId: string): Promise<MergeCodeOutcome> {
    const ch = await trx
      .selectFrom('identity.otp_challenge')
      .select(['id', 'email_normalized', 'purpose', 'code_hmac', 'pepper_version', 'attempts', 'consumed_at', 'trip_member_id'])
      .select(sql<boolean>`expires_at > now()`.as('live'))
      .where('id', '=', challengeId)
      .forUpdate()
      .executeTakeFirst();
    // Başka üyenin ya da başka amacın challenge'ı denemeyi de saymaz: yalnız sahibi tüketebilir.
    if (!ch || ch.purpose !== 'guest_merge' || ch.trip_member_id !== memberId) return { kind: 'invalid' };
    if (ch.consumed_at !== null || !ch.live || ch.attempts >= MAX_ATTEMPTS || ch.pepper_version !== PEPPER_VERSION) {
      return { kind: 'invalid' };
    }
    if (!timingSafeEqual(otpCodeHmac(this.config.identityPepper, ch.id, code), ch.code_hmac)) {
      const attempts = ch.attempts + 1;
      await trx.updateTable('identity.otp_challenge').set({ attempts }).where('id', '=', ch.id).execute();
      return { kind: 'wrong', locked: attempts >= MAX_ATTEMPTS, emailHmac: identityHmac(this.config.identityPepper, 'email:v1', ch.email_normalized) };
    }
    const consumed = await trx
      .updateTable('identity.otp_challenge')
      .set({ consumed_at: sql<Date>`now()` })
      .where('id', '=', ch.id)
      .where('consumed_at', 'is', null)
      .executeTakeFirst();
    return consumed.numUpdatedRows === 1n ? { kind: 'ok' } : { kind: 'invalid' };
  }

  /** Başarısız denemenin güvenlik olayı (giriş koduyla aynı türler). */
  reportFailure(outcome: Exclude<MergeCodeOutcome, { kind: 'ok' }>, memberId: string): void {
    const locked = outcome.kind === 'wrong' && outcome.locked;
    void this.security.emit({
      type: locked ? 'auth.otp.locked' : 'auth.otp.failed',
      severity: locked ? 'medium' : 'low',
      decision: 'deny',
      reasonCode: `guest_merge_${outcome.kind}`,
      actor: { kind: 'guest', id: memberId },
      ...(outcome.kind === 'wrong' ? { subjectHmac: outcome.emailHmac } : {}),
    });
  }
}
