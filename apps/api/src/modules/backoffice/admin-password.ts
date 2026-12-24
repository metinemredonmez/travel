// Yönetim panelinde şifreli giriş (ADM-S, dilim A; 0064; 43-api §10). Kullanıcı adı ya da e-posta + şifre, ardından
// zorunlu TOTP. SSO akışı (admin-sso.ts) olduğu gibi kalır; iki yol aynı oturum tablosuna ve aynı kapılara bağlanır.
//
// - AUT-01: şifre adımı OTURUM AÇMAZ. Yalnız 10 dakikalık bir bilet verir (`__Host-apwd`; tarayıcıya bağlı, veritabanında
//   özetle). Oturum, kod doğrulanınca açılır (amr `pwd` + `otp`). İlk girişte doğrulayıcı kaydı aynı adımda tamamlanır.
//   Kod yeniden kullanılamaz (kabul edilen adım saklanır); 5 yanlış kod bileti bitirir. Telefonla giriş (admin-phone.ts,
//   ADM-15) şifre adımının yerine SMS kodunu koyar ve aynı bileti `openTicket` ile açar (`first_factor = sms`; amr
//   `sms` + `otp`); kod adımı ve oturum aynıdır.
// - AUT-02: IP sınıfına (`admin-auth`, kapıda) ek olarak kimlik + IP çifti, kimlik başına genel bütçe ve hesap başına
//   kod sayacı. Sayaç deposu yoksa giriş reddedilir. Hesap yok, devre dışı ya da şifre yanlış: aynı 401 ve aynı iş
//   (hesap yoksa sahte özet hesabı). Kalıcı kilit yok. Bilinen cihaz (G-105): bu hesapla daha önce giriş tamamlamış
//   tarayıcı (`__Host-adev`) kendi sayacına yazılır; başkası hesabın bütçesini doldursa da sahibi girebilir. Çerez
//   hiçbir adımı atlatmaz (şifre ve kod yine zorunlu) ve şifre değişince geçersizleşir.
// - PWD-04: Argon2id; başarılı girişte maliyet sürümü eskiyse özet yenilenir.
// - AUT-04: şifre ve TOTP'yi yalnız operatör komutu değiştirir (cli/admin-local.ts); değişince oturumlar ve biletler
//   veritabanı tetikleyicisiyle kapanır.
// - SES-02: girişte her zaman yeni oturum; eskisi aynı transaction'da iptal.
// - LOG-01, LOG-02: giriş, doğrulayıcı kaydı ve yeniden doğrulama denetim kaydına; başarısızlık sabit neden koduyla
//   güvenlik olayına. Şifre, kod ve sır hiçbir kayda, olaya ya da hata iletisine girmez; kimlik (kullanıcı adı,
//   e-posta) olayda yalnız HMAC olarak durur.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import {
  ADMIN_DEVICE_COOKIE,
  ADMIN_LOCAL_ISSUER,
  ADMIN_PASSWORD_COOKIE,
  type AdminPrincipal,
  adminActor,
} from '../../platform/admin-access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { AdminConfig } from '../../platform/config.js';
import { appendCookie, clearCookie, singleCookie } from '../../platform/cookies.js';
import type { Database, Db } from '../../platform/database.js';
import { b64url, sha256 } from '../../platform/oidc-protocol.js';
import { PasswordHashBusyError, PasswordHasher, type PasswordVerdict } from '../../platform/password-hash.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { type RateActor, RateLimiter } from '../../platform/rate-limit.js';
import { clientIp } from '../../platform/client-ip.js';
import { SecurityEvents, type Severity } from '../../platform/security-events.js';
import { ADMIN_CONFIG, DATABASE } from '../../platform/tokens.js';
import { base32Encode, deriveSealKey, generateTotpSecret, openSecret, otpauthUri, sealSecret, verifyTotp } from '../../platform/totp.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { AdminSessions, type IssuedAdminSession } from './admin-sessions.js';
import { type AdminMe, adminMe } from './admin-sso.js';

export interface AdminPasswordLoginInput {
  identifier: string;
  password: string;
}

export interface AdminPasswordLoginResult {
  next: 'totp' | 'enroll';
  expiresAt: string;
  /** Yalnız ilk girişte (`enroll`): doğrulayıcı uygulamaya girilecek sır. Yanıt önbelleğe alınmaz. */
  enrollment?: { secret: string; otpauthUri: string };
}

/** Biletin birinci adımı (0066 `first_factor`; 0068 `google`, `apple`). */
export type FirstFactor = 'pwd' | 'sms' | 'google' | 'apple';

export interface AdminPasswordVerifyInput {
  code: string;
}

export interface AdminPasswordReauthInput {
  password: string;
  code: string;
}

const TICKET_MINUTES = 10;
const MAX_WRONG_CODES = 5;
/** Oturumdaki kanıt (RFC 8176): şifre ve tek kullanımlık kod. */
const AMR = ['pwd', 'otp'];
/**
 * Birinci adıma göre oturumun kanıtı: şifre (`pwd`), SMS kodu (0066, `sms`) ya da Google / Apple kimliği (0068; sözleşmedeki
 * değerler, RFC 8176 kaydında yok), ardından doğrulayıcı kodu (`otp`). Denetim kaydındaki `method` da buradan.
 */
const FACTOR: Record<FirstFactor, { amr: string[]; method: string }> = {
  pwd: { amr: AMR, method: 'password' },
  sms: { amr: ['sms', 'otp'], method: 'phone' },
  google: { amr: ['google', 'otp'], method: 'google' },
  apple: { amr: ['apple', 'otp'], method: 'apple' },
};
const factorOf = (value: string): { amr: string[]; method: string } => FACTOR[value as FirstFactor] ?? FACTOR.pwd;
const COOKIE_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
const DEVICE_DAYS = 90;
/** Bilinen cihaz çerezi: 16 baytlık rastgele kimlik + HMAC-SHA-256 (ikisi de base64url). */
const DEVICE_PATTERN = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;
const EVENT = 'auth.admin_password.failed';
const SEVERITY: Record<string, Severity> = {
  disabled: 'medium',
  code_limit: 'medium',
  not_local: 'medium',
  already_enrolled: 'medium',
  secret_unreadable: 'high',
};

function sameHash(stored: Buffer, value: string): boolean {
  const got = sha256(value);
  return stored.length === got.length && timingSafeEqual(stored, got);
}

type VerifyOutcome =
  | { kind: 'ok'; session: IssuedAdminSession; principal: AdminPrincipal; passwordChangedAt: Date | null }
  | { kind: 'wrong'; dead: boolean }
  | { kind: 'dead'; reason: string };

type ReauthOutcome = { kind: 'ok'; principal: AdminPrincipal } | { kind: 'fail'; reason: string };

@Injectable()
export class AdminPassword {
  private readonly logger = new Logger('AdminPassword');
  /** TOTP sırrının şifreleme anahtarı: admin pepper'ından ayrı etiketle (yeni ortam değişkeni yok). */
  private readonly sealKey: Buffer;
  private readonly subjectKey: Buffer;
  /** Bilinen cihaz çerezinin imza anahtarı: pepper'dan ayrı etiketle. */
  private readonly deviceKey: Buffer;
  /** Doğrulayıcı uygulamada görünen ad: panelin alan adı (marka adı koda yazılmaz). */
  private readonly issuer: string;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CONFIG) config: AdminConfig,
    private readonly sessions: AdminSessions,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
    private readonly limiter: RateLimiter,
    private readonly hasher: PasswordHasher,
  ) {
    this.sealKey = deriveSealKey(config.pepper, 'travel/admin-totp/v1');
    this.subjectKey = createHmac('sha256', config.pepper).update('travel/admin-login-subject/v1').digest();
    this.deviceKey = createHmac('sha256', config.pepper).update('travel/admin-known-device/v1').digest();
    this.issuer = new URL(config.publicOrigin).hostname;
  }

  /** 1. adım: şifre. Oturum açmaz; bilet çerezi ve sıradaki adım döner. */
  async login(input: AdminPasswordLoginInput, req: Request, res: Response): Promise<AdminPasswordLoginResult> {
    const identifier = input.identifier.normalize('NFKC').trim().toLowerCase();
    const ip = clientIp(req) ?? 'unknown';
    const account = await this.db
      .selectFrom('identity.admin_local_credential as c')
      .innerJoin('identity.admin_user as u', 'u.id', 'c.admin_user_id')
      .select(['u.id', 'u.status', 'c.username', 'c.password_hash', 'c.password_changed_at'])
      .where('u.idp_issuer', '=', ADMIN_LOCAL_ISSUER)
      // Kullanıcı adında `@` olamaz (0064 kısıtı): `@` içeren kimlik e-postadır.
      .where(identifier.includes('@') ? 'u.email' : 'c.username', '=', identifier)
      .executeTakeFirst();
    // AUT-02: sayaç şifre doğrulanmadan önce artar; aşımda 429, depo yoksa 503.
    //  - Bilinen cihaz (bu hesapla daha önce giriş tamamlamış tarayıcı): yalnız cihazın kendi sayacı. Hesabın genel
    //    bütçesini başkası doldurmuş olsa da sahibi girebilir.
    //  - Öbür her istek: önce çift (tek IP hesabın genel bütçesini tüketemesin), sonra kimliğin genel bütçesi. Hesap
    //    var olsun olmasın aynı anahtarla sayılır; çerezi olmayan biri hesabın varlığını bu yoldan öğrenemez.
    const device = account ? this.knownDevice(req, account.id, account.password_changed_at) : null;
    if (device !== null) {
      await this.limiter.enforce('admin-password-device', `device:${device}`, adminActor(null), res);
    } else {
      await this.limiter.enforce('admin-password-pair', `ip:${ip}|${identifier}`, adminActor(null), res);
      await this.limiter.enforce('admin-password-account', identifier, adminActor(null), res);
    }
    // Hesap yoksa da aynı maliyetle özet hesaplanır; devre dışı hesap şifre doğrulandıktan sonra reddedilir.
    const verdict = await this.check(input.password, account?.password_hash ?? null);
    if (!account || !verdict.ok || account.status !== 'active') {
      const reason = !account ? 'unknown_account' : !verdict.ok ? 'wrong_password' : 'disabled';
      throw this.failed(reason, { identifier, adminId: account?.id });
    }
    if (verdict.needsRehash) await this.rehash(account.id, account.password_hash, input.password);

    const ticket = await this.openTicket(this.db, { id: account.id, username: account.username }, 'pwd');
    this.writeTicket(res, ticket.cookie);
    return ticket.result;
  }

  /**
   * Giriş bileti açar (birinci adım geçildi; oturum DEĞİL). Şifre adımı ve telefon kodu (admin-phone.ts) aynı bileti
   * kullanır: ikinci adım (TOTP ya da ilk girişte doğrulayıcı kaydı) ikisinde de zorunlu (AUT-01). Çerez çağıran
   * transaction'ı bitirince `writeTicket` ile yazılır.
   */
  async openTicket(
    executor: Db | Transaction<Database>,
    account: { id: string; username: string },
    firstFactor: FirstFactor,
  ): Promise<{ cookie: string; result: AdminPasswordLoginResult }> {
    const enrolled = await executor
      .selectFrom('identity.admin_totp')
      .select('admin_user_id')
      .where('admin_user_id', '=', account.id)
      .executeTakeFirst();
    const secret = enrolled ? null : generateTotpSecret();
    const id = uuidv7();
    const binding = b64url(randomBytes(32));
    const ticket = await executor
      .insertInto('identity.admin_password_attempt')
      .values({
        id,
        admin_user_id: account.id,
        binding_hash: sha256(binding),
        stage: secret === null ? 'totp' : 'enroll',
        first_factor: firstFactor,
        pending_secret_enc: secret === null ? null : sealSecret(this.sealKey, account.id, secret),
        expires_at: sql<Date>`now() + make_interval(mins => ${TICKET_MINUTES})`,
      })
      .returning('expires_at')
      .executeTakeFirstOrThrow();
    return {
      cookie: `${id}.${binding}`,
      result: {
        next: secret === null ? 'totp' : 'enroll',
        expiresAt: ticket.expires_at.toISOString(),
        ...(secret === null
          ? {}
          : { enrollment: { secret: base32Encode(secret), otpauthUri: otpauthUri({ issuer: this.issuer, account: account.username, secret }) } }),
      },
    };
  }

  /** Bilet çerezi (`__Host-apwd`; HttpOnly, SameSite=Strict, biletin ömrü kadar). */
  writeTicket(res: Response, cookie: string): void {
    appendCookie(res, ADMIN_PASSWORD_COOKIE, cookie, {
      httpOnly: true,
      sameSite: 'Strict',
      maxAgeSeconds: TICKET_MINUTES * 60,
    });
  }

  /** 2. adım: kod. Bilet + doğru kod oturum açar; ilk girişte doğrulayıcı kaydı da burada tamamlanır. */
  async verify(input: AdminPasswordVerifyInput, req: Request, res: Response): Promise<AdminMe> {
    const cookie = COOKIE_PATTERN.exec(singleCookie(req, ADMIN_PASSWORD_COOKIE) ?? '');
    if (!cookie) throw this.failed('ticket_missing', {});
    const ticketId = cookie[1] as string;
    const ticket = await this.db
      .selectFrom('identity.admin_password_attempt')
      .select(['id', 'admin_user_id', 'binding_hash', 'status', sql<boolean>`expires_at > now()`.as('live')])
      .where('id', '=', ticketId)
      .executeTakeFirst();
    if (!ticket || !sameHash(ticket.binding_hash, cookie[2] as string)) {
      this.clearTicket(res);
      throw this.failed('ticket_unknown', {});
    }
    const adminId = ticket.admin_user_id;
    if (ticket.status !== 'pending' || !ticket.live) {
      this.clearTicket(res);
      throw this.failed(ticket.status !== 'pending' ? 'ticket_finished' : 'ticket_expired', { adminId });
    }
    // AUT-02: kod denemesi hesap başına sayılır (birden çok biletle bölünemez). Bilinen cihaz kendi sayacına yazılır:
    // şifreyi bilen biri hesabın sayacını doldurup sahibini dışarıda bırakamaz. Şifre değişince hesap sayacı yenilenir.
    const credential = await this.db
      .selectFrom('identity.admin_local_credential')
      .select('password_changed_at')
      .where('admin_user_id', '=', adminId)
      .executeTakeFirst();
    const device = credential ? this.knownDevice(req, adminId, credential.password_changed_at) : null;
    const actor: RateActor = { kind: 'admin', id: adminId };
    if (device !== null) await this.limiter.enforce('admin-password-code-device', `device:${device}`, actor, res);
    else await this.limiter.enforce('admin-password-code', `admin:${adminId}:${credential?.password_changed_at.getTime() ?? 0}`, actor, res);

    const nowMs = Date.now();
    const outcome = await this.db.transaction().execute(async (trx): Promise<VerifyOutcome> => {
      // Hesap satırı kilitlenir: aynı hesabın eşzamanlı doğrulamaları sıraya girer (kod tek kez, kayıt tek kez).
      const admin = await trx
        .selectFrom('identity.admin_user')
        .select(['id', 'status'])
        .where('id', '=', adminId)
        .where('idp_issuer', '=', ADMIN_LOCAL_ISSUER)
        .forUpdate()
        .executeTakeFirst();
      const locked = await trx
        .selectFrom('identity.admin_password_attempt')
        .select(['stage', 'first_factor', 'status', 'failed_count', 'pending_secret_enc', sql<boolean>`expires_at > now()`.as('live')])
        .where('id', '=', ticket.id)
        .forUpdate()
        .executeTakeFirst();
      if (!locked || locked.status !== 'pending' || !locked.live) return { kind: 'dead', reason: 'ticket_finished' };
      const close = async (reason: string): Promise<VerifyOutcome> => {
        await trx
          .updateTable('identity.admin_password_attempt')
          .set({ status: 'failed', finished_at: sql<Date>`now()`, pending_secret_enc: null })
          .where('id', '=', ticket.id)
          .execute();
        return { kind: 'dead', reason };
      };
      if (!admin || admin.status !== 'active') return close('disabled');
      const totp = await trx
        .selectFrom('identity.admin_totp')
        .select(['secret_enc', 'last_step'])
        .where('admin_user_id', '=', admin.id)
        .forUpdate()
        .executeTakeFirst();
      const enrolling = locked.stage === 'enroll';
      // Kayıt bileti açıkken başka bir biletle kayıt tamamlandıysa bu bilet geçersizdir (ikinci sır yazılamaz).
      if (enrolling && totp) return close('already_enrolled');
      if (!enrolling && !totp) return close('totp_missing');
      const sealed = enrolling ? locked.pending_secret_enc : (totp?.secret_enc ?? null);
      const secret = sealed === null ? null : openSecret(this.sealKey, admin.id, sealed);
      if (sealed === null || secret === null) return close('secret_unreadable');

      const step = verifyTotp(secret, input.code, { nowMs, afterStep: totp ? Number(totp.last_step) : null });
      if (step === null) {
        const failed = locked.failed_count + 1;
        const dead = failed >= MAX_WRONG_CODES;
        await trx
          .updateTable('identity.admin_password_attempt')
          .set({
            failed_count: failed,
            ...(dead ? { status: 'failed', finished_at: sql<Date>`now()`, pending_secret_enc: null } : {}),
          })
          .where('id', '=', ticket.id)
          .execute();
        return { kind: 'wrong', dead };
      }

      if (enrolling) {
        await trx
          .insertInto('identity.admin_totp')
          .values({ admin_user_id: admin.id, secret_enc: sealed, last_step: String(step) })
          .execute();
        await this.audit.record(trx, {
          actor: { kind: 'admin', id: admin.id, roles: [] },
          action: 'backoffice.admin_totp.enroll',
          object: { type: 'admin_user', id: admin.id },
          outcome: 'success',
          after: { via: 'first_login' },
        });
      } else {
        await trx.updateTable('identity.admin_totp').set({ last_step: String(step) }).where('admin_user_id', '=', admin.id).execute();
      }
      await trx.updateTable('identity.admin_user').set({ last_login_at: sql<Date>`now()` }).where('id', '=', admin.id).execute();
      await trx
        .updateTable('identity.admin_password_attempt')
        .set({ status: 'completed', finished_at: sql<Date>`now()`, pending_secret_enc: null })
        .where('id', '=', ticket.id)
        .execute();
      // Oturumun kanıtı biletin birinci adımından (RFC 8176): şifre ya da SMS kodu, ardından doğrulayıcı kodu.
      const factor = factorOf(locked.first_factor);
      const amr = factor.amr;
      const session = await this.sessions.issue(trx, {
        adminId: admin.id,
        amr,
        acr: null,
        authenticatedAt: new Date(),
        replaces: req.admin?.sessionId ?? null,
      });
      const principal = await this.sessions.load(trx, session.id);
      if (!principal) throw new Error('Yeni admin oturumu okunamadı');
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: admin.id, roles: principal.roles },
        action: 'backoffice.admin_session.login',
        object: { type: 'admin_session', id: session.id },
        outcome: 'success',
        after: { amr, acr: null, method: factor.method, enrolled: enrolling },
      });
      const credential = await trx
        .selectFrom('identity.admin_local_credential')
        .select('password_changed_at')
        .where('admin_user_id', '=', admin.id)
        .executeTakeFirst();
      return { kind: 'ok', session, principal, passwordChangedAt: credential?.password_changed_at ?? null };
    });

    if (outcome.kind === 'ok') {
      this.clearTicket(res);
      this.sessions.writeCookies(res, outcome.session);
      if (outcome.passwordChangedAt !== null) this.rememberDevice(req, res, adminId, outcome.passwordChangedAt);
      return adminMe(outcome.principal);
    }
    if (outcome.kind === 'wrong' && !outcome.dead) {
      // Bilet açık: istemci kodu yeniden sorar (`mfa-required`). Şifre adımına dönülmez.
      this.emit('wrong_code', { adminId });
      throw new ProblemException(Problems.adminCodeInvalid());
    }
    this.clearTicket(res);
    throw this.failed(outcome.kind === 'wrong' ? 'code_limit' : outcome.reason, { adminId });
  }

  /**
   * Açık oturumda yeniden doğrulama (ADM-07 AC2): şifre + kod. Yalnız yerel hesap; SSO hesabı kendi yolunu kullanır.
   * Başarısızlık oturumu kapatmaz; yanıt şifre mi kod mu yanlış ayırt etmez.
   */
  async reauth(admin: AdminPrincipal, input: AdminPasswordReauthInput, res: Response): Promise<AdminMe> {
    if (admin.authMethod !== 'password') throw this.reauthFailed('not_local', admin);
    // Oturum başına: hesabın kod sayacını başkası doldurmuş olsa da sahibi açık oturumunda yetkili işlem yapabilir.
    await this.limiter.enforce('admin-password-reauth', `session:${admin.sessionId}`, adminActor(admin), res);
    const credential = await this.db
      .selectFrom('identity.admin_local_credential')
      .select('password_hash')
      .where('admin_user_id', '=', admin.adminId)
      .executeTakeFirst();
    const verdict = await this.check(input.password, credential?.password_hash ?? null);
    const nowMs = Date.now();
    const outcome = await this.db.transaction().execute(async (trx): Promise<ReauthOutcome> => {
      const user = await trx
        .selectFrom('identity.admin_user')
        .select('id')
        .where('id', '=', admin.adminId)
        .where('status', '=', 'active')
        .forUpdate()
        .executeTakeFirst();
      const totp = await trx
        .selectFrom('identity.admin_totp')
        .select(['secret_enc', 'last_step'])
        .where('admin_user_id', '=', admin.adminId)
        .forUpdate()
        .executeTakeFirst();
      // Şifre yanlışken de kod hesaplanır: yanıt süresi hangisinin yanlış olduğunu göstermez.
      const secret = totp ? openSecret(this.sealKey, admin.adminId, totp.secret_enc) : null;
      const step = secret && totp ? verifyTotp(secret, input.code, { nowMs, afterStep: Number(totp.last_step) }) : null;
      if (!user || !verdict.ok) return { kind: 'fail', reason: 'wrong_password' };
      if (step === null) return { kind: 'fail', reason: secret ? 'wrong_code' : 'secret_unreadable' };
      await trx.updateTable('identity.admin_totp').set({ last_step: String(step) }).where('admin_user_id', '=', admin.adminId).execute();
      if (!(await this.sessions.markReauth(trx, admin.sessionId, new Date()))) return { kind: 'fail', reason: 'session_closed' };
      const principal = await this.sessions.load(trx, admin.sessionId);
      if (!principal) return { kind: 'fail', reason: 'session_closed' };
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: admin.adminId, roles: admin.roles },
        action: 'backoffice.admin_session.reauth',
        object: { type: 'admin_session', id: admin.sessionId },
        outcome: 'success',
        after: { amr: AMR, acr: null, method: 'password' },
      });
      return { kind: 'ok', principal };
    });
    if (outcome.kind !== 'ok') throw this.reauthFailed(outcome.reason, admin);
    return adminMe(outcome.principal);
  }

  private async check(password: string, stored: string | null): Promise<PasswordVerdict> {
    try {
      return await this.hasher.verify(password, stored);
    } catch (err) {
      if (!(err instanceof PasswordHashBusyError)) throw err;
      // RES-01: özet kapasitesi dolu; giriş sessizce geçmez, istemci kısa süre sonra yeniden dener.
      this.logger.warn({ event: 'admin_password.hash_busy' });
      throw new ProblemException(Problems.serviceUnavailable(5));
    }
  }

  /** PWD-04: maliyet sürümü eskiyse özet yenilenir. Yenileme düşerse giriş sürer; bir sonraki girişte yeniden denenir. */
  private async rehash(adminId: string, old: string, password: string): Promise<void> {
    try {
      const next = await this.hasher.hash(password);
      await this.db
        .updateTable('identity.admin_local_credential')
        .set({ password_hash: next })
        .where('admin_user_id', '=', adminId)
        .where('password_hash', '=', old)
        .execute();
    } catch (err) {
      this.logger.warn({ event: 'admin_password.rehash_failed', err: (err as Error).name });
    }
  }

  private clearTicket(res: Response): void {
    clearCookie(res, ADMIN_PASSWORD_COOKIE, { httpOnly: true, sameSite: 'Strict' });
  }

  /** Çerezin imzası hesaba ve şifrenin son değişim anına bağlıdır: başka hesapta ve şifre değişince geçmez. */
  private deviceMac(adminId: string, deviceId: string, passwordChangedAt: Date): Buffer {
    return createHmac('sha256', this.deviceKey).update(`${adminId}.${deviceId}.${passwordChangedAt.getTime()}`).digest();
  }

  /** İstekte bu hesaba ait geçerli bilinen cihaz çerezi varsa cihaz kimliği; yoksa null. */
  private knownDevice(req: Request, adminId: string, passwordChangedAt: Date): string | null {
    const cookie = DEVICE_PATTERN.exec(singleCookie(req, ADMIN_DEVICE_COOKIE) ?? '');
    if (!cookie) return null;
    const got = Buffer.from(cookie[2] as string, 'base64url');
    const want = this.deviceMac(adminId, cookie[1] as string, passwordChangedAt);
    return got.length === want.length && timingSafeEqual(got, want) ? (cookie[1] as string) : null;
  }

  /** Giriş tamamlanınca: var olan geçerli çerezin süresi uzar, yoksa yeni cihaz kimliği yazılır. */
  private rememberDevice(req: Request, res: Response, adminId: string, passwordChangedAt: Date): void {
    const deviceId = this.knownDevice(req, adminId, passwordChangedAt) ?? b64url(randomBytes(16));
    appendCookie(res, ADMIN_DEVICE_COOKIE, `${deviceId}.${b64url(this.deviceMac(adminId, deviceId, passwordChangedAt))}`, {
      httpOnly: true,
      sameSite: 'Strict',
      maxAgeSeconds: DEVICE_DAYS * 86_400,
    });
  }

  private emit(reason: string, ctx: { identifier?: string; adminId?: string | undefined }): void {
    void this.security.emit({
      type: EVENT,
      severity: SEVERITY[reason] ?? 'low',
      decision: 'deny',
      reasonCode: reason.slice(0, 40),
      actor: ctx.adminId === undefined ? { kind: 'anonymous' } : { kind: 'admin', id: ctx.adminId },
      // Kimlik düz yazılmaz: aynı kimliğe yapılan denemeler HMAC ile ilişkilendirilir.
      ...(ctx.identifier === undefined ? {} : { subjectHmac: createHmac('sha256', this.subjectKey).update(ctx.identifier).digest() }),
    });
  }

  /** Neden istemciye ayrıştırılmaz (aynı 401); güvenlik olayında sabit kodla. */
  private failed(reason: string, ctx: { identifier?: string; adminId?: string | undefined }): ProblemException {
    this.emit(reason, ctx);
    return new ProblemException(Problems.adminPasswordFailed());
  }

  private reauthFailed(reason: string, admin: AdminPrincipal): ProblemException {
    this.emit(reason, { adminId: admin.adminId });
    return new ProblemException(Problems.adminPasswordReauthFailed());
  }
}
