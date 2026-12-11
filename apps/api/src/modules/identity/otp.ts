// E-posta koduyla giriş (ACC-01, ACC-03; 43-api §3 Akış 1; 41 §10.2).
//
// İstek: yanıt hesabın varlığından bağımsızdır (ACC-01 AC4). Kod CSPRNG ile üretilir, yalnız HMAC'i saklanır,
// e-posta transaction dışında ve beklenmeden gönderilir (yanıt süresi hesap varlığını sızdırmaz).
// Doğrulama: challenge satırı kilitlenir; yanlış, süresi geçmiş ya da kullanılmış kod aynı yanıtı alır;
// 5. yanlışta challenge yanar. Doğru kod atomik tüketilir, oturum yenilenir (SES-02).
import { timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sql } from 'kysely';
import { AuditRecorder } from '../../platform/audit.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { normalizeIp } from '../../platform/request-context.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { betaCodeHmac, identityHmac, newOtpCode, otpCodeHmac, PEPPER_VERSION } from './credentials.js';
import { normalizeEmail } from './email.js';
import { OtpMailer } from './mailer.js';
import { Sessions } from './sessions.js';
import { UserViews } from './users.js';

const VALID_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const RESEND_AFTER_SEC = 60;

function unsupported(pointer: string, detail: string): ProblemException {
  const error: FieldError = { pointer, code: 'unsupported_combination', detail };
  return new ProblemException(Problems.validationFailed([error]));
}

type VerifyOutcome =
  | { kind: 'invalid' }
  | { kind: 'wrong'; locked: boolean; emailHmac: Buffer }
  | { kind: 'ok'; userId: string; isNew: boolean; session: Awaited<ReturnType<Sessions['issue']>> };

@Injectable()
export class OtpLogin {
  private readonly logger = new Logger('OtpLogin');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly limiter: RateLimiter,
    private readonly mailer: OtpMailer,
    private readonly sessions: Sessions,
    private readonly users: UserViews,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
  ) {}

  async request(input: Schemas['OtpRequestInput'], req: Request): Promise<Schemas['OtpChallenge']> {
    // Misafir amaçları misafir akışıyla gelir; o zamana kadar açıkça reddedilir.
    if (input.purpose !== 'login') throw unsupported('/purpose', 'Bu sürümde yalnız giriş (login) desteklenir.');
    const email = normalizeEmail(input.email);
    if (email === undefined) {
      throw new ProblemException(Problems.validationFailed([{ pointer: '/email', code: 'format', detail: 'Geçerli bir e-posta adresi girin.' }]));
    }
    // ACC-01 AC2: e-posta başına saatte 5 (IP boyutu guard'da). `captchaToken` sağlayıcı seçilene kadar sınırı aşmaz.
    await this.limiter.enforce('auth-otp-email', `email:${email}`, { kind: 'anonymous' });

    const id = uuidv7();
    const code = newOtpCode();
    const ip = normalizeIp(req.socket.remoteAddress);
    await this.db
      .insertInto('identity.otp_challenge')
      .values({
        id,
        email_normalized: email,
        purpose: 'login',
        code_hmac: otpCodeHmac(this.config.identityPepper, id, code),
        pepper_version: PEPPER_VERSION,
        trip_member_id: null,
        // Süre veritabanı saatinden: uygulama ve DB saat farkı kısıtı bozmasın.
        expires_at: sql<Date>`now() + make_interval(mins => ${VALID_MINUTES})`,
        consumed_at: null,
        request_ip_hmac: ip === undefined ? null : identityHmac(this.config.identityPepper, 'ip:v1', ip),
      })
      .execute();
    // Beklenmez: gönderim süresi yanıt süresine yansımaz. Hata yalnız log'a düşer (kod içermez).
    void this.mailer.sendLoginCode(email, code, VALID_MINUTES).catch((err: unknown) => {
      this.logger.error({ event: 'mail.login_code.failed', requestId: req.requestId, err: (err as Error).name });
    });
    return { challengeId: id, expiresInSec: VALID_MINUTES * 60, resendAfterSec: RESEND_AFTER_SEC, codeLength: 6 };
  }

  async verify(input: Schemas['OtpVerifyInput'], req: Request, res: Response): Promise<Schemas['AuthResult']> {
    if (input.client !== 'web') throw unsupported('/client', 'Mobil giriş bu sürümde desteklenmiyor.');
    if (input.tripInviteToken !== undefined) throw unsupported('/tripInviteToken', 'Davetle hesap açma bu sürümde desteklenmiyor.');
    const previous = req.principal.kind === 'user' ? req.principal.sessionId : undefined;

    const outcome = await this.db.transaction().execute(async (trx): Promise<VerifyOutcome> => {
      const ch = await trx
        .selectFrom('identity.otp_challenge')
        .select(['id', 'email_normalized', 'purpose', 'code_hmac', 'pepper_version', 'attempts', 'consumed_at'])
        .select(sql<boolean>`expires_at > now()`.as('live'))
        .where('id', '=', input.challengeId)
        .forUpdate()
        .executeTakeFirst();
      if (!ch || ch.consumed_at !== null || !ch.live || ch.attempts >= MAX_ATTEMPTS || ch.purpose !== 'login') {
        return { kind: 'invalid' };
      }
      if (ch.pepper_version !== PEPPER_VERSION) return { kind: 'invalid' };
      const expected = otpCodeHmac(this.config.identityPepper, ch.id, input.code);
      if (!timingSafeEqual(expected, ch.code_hmac)) {
        const attempts = ch.attempts + 1;
        await trx.updateTable('identity.otp_challenge').set({ attempts }).where('id', '=', ch.id).execute();
        return { kind: 'wrong', locked: attempts >= MAX_ATTEMPTS, emailHmac: identityHmac(this.config.identityPepper, 'email:v1', ch.email_normalized) };
      }
      // AUT-03: tüketim koşullu; aynı kodla eşzamanlı ikinci istek 0 satır görür.
      const consumed = await trx
        .updateTable('identity.otp_challenge')
        .set({ consumed_at: sql<Date>`now()` })
        .where('id', '=', ch.id)
        .where('consumed_at', 'is', null)
        .executeTakeFirst();
      if (consumed.numUpdatedRows !== 1n) return { kind: 'invalid' };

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
        user = await trx
          .insertInto('identity.app_user')
          .values({
            email_normalized: ch.email_normalized,
            email_verified_at: sql<Date>`now()`,
            display_name: null,
            status: 'active',
            signup_via: 'beta_invite',
            deletion_requested_at: null,
            deletion_effective_at: null,
            last_login_at: sql<Date>`now()`,
          })
          .returning(['id', 'status'])
          .executeTakeFirstOrThrow();
        await trx.insertInto('identity.beta_invite_redemption').values({ beta_invite_id: invite.id, user_id: user.id }).execute();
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
            channel: 'web',
            iys_status: null,
            iys_synced_at: null,
          })
          .execute();
        await this.audit.record(trx, {
          actor: { kind: 'user', id: user.id },
          action: 'identity.user.create',
          object: { type: 'user', id: user.id },
          outcome: 'success',
          after: { signupVia: 'beta_invite', betaInviteId: invite.id },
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
      const session = await this.sessions.issue(trx, user.id, previous);
      return { kind: 'ok', userId: user.id, isNew, session };
    });

    if (outcome.kind !== 'ok') {
      void this.security.emit({
        type: outcome.kind === 'wrong' && outcome.locked ? 'auth.otp.locked' : 'auth.otp.failed',
        severity: outcome.kind === 'wrong' && outcome.locked ? 'medium' : 'low',
        decision: 'deny',
        reasonCode: outcome.kind,
        actor: { kind: 'anonymous' },
        ...(outcome.kind === 'wrong' ? { subjectHmac: outcome.emailHmac } : {}),
      });
      throw new ProblemException(Problems.otpInvalid());
    }

    const csrfToken = this.sessions.writeCookies(res, outcome.session);
    void this.security.emit({
      type: 'auth.login.succeeded',
      severity: 'info',
      decision: 'allow',
      reasonCode: outcome.isNew ? 'signup' : 'login',
      actor: { kind: 'user', id: outcome.userId },
    });
    const user = await this.users.load(outcome.userId);
    return {
      session: {
        type: 'user',
        idleExpiresAt: outcome.session.idleExpiresAt.toISOString(),
        absoluteExpiresAt: outcome.session.absoluteExpiresAt.toISOString(),
        authenticatedAt: outcome.session.createdAt.toISOString(),
      },
      user: user ?? null,
      guestMembership: null,
      isNewUser: outcome.isNew,
      claimableGuestMembership: null,
      tokens: null,
      csrfToken,
    };
  }
}
