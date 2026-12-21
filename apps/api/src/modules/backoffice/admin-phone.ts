// Yönetim panelinde telefonla giriş (ADM-15; G-104, Karar 31; 0066; 43-api §10). Telefon şifrenin yerine geçen BİRİNCİ
// adımdır: doğru SMS kodu yalnız şifreli girişin biletini verir (admin-password.ts `openTicket`); oturum yine doğrulayıcı
// uygulamadaki kodla açılır, ilk girişte doğrulayıcı kaydı istenir (AUT-01: telefon ikinci adımın yerine geçmez).
//
// - AUT-02: kod isteği numara bağlı olsun olmasın aynı 202 ve aynı biçimde `challenge` döner; bilinmeyen ya da devre dışı
//   hesapta da kod üretilir, özetlenir ve şifrelenir, SMS gitmez. Doğrulamada bütün hatalar (bilinmeyen, bitmiş, süresi
//   geçmiş girişim; yanlış kod; devre dışı hesap) şifreli girişle aynı 401 `unauthenticated`. 5. yanlış kod girişimi
//   bitirir. Kalıcı kilit yok.
// - RES-01 (SMS pompalama): IP, numara ve genel sayaçlar veritabanından ve SMS'ten önce artar; numara izinli ülke
//   kodlarından biriyle başlamalı (`ADMIN_PHONE_COUNTRIES`). SMS yalnız operatörün bağladığı numaraya gider (0066).
// - Kod 6 hane, 5 dakika, tek kullanımlık; yalnız HMAC'i saklanır (anahtar admin pepper'ından ayrı etiketle, girişim
//   kimliğine bağlı). Yeni istek eskisini geçersiz kılar. SMS'teki kod zarf şifreli kuyruğa yazılır (e-postayla aynı
//   anahtar, ayrı amaç); alıcı numarayı veritabanı fonksiyonu hesaptan okur.
// - LOG-01, LOG-02: istek ve başarısızlık sabit kodla güvenlik olayına (numara yalnız HMAC); giriş, oturum açılınca
//   denetim kaydına (`method: phone`). Numara ve kod hiçbir log'a, olaya ya da hata iletisine girmez.
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql } from 'kysely';
import { ADMIN_LOCAL_ISSUER, adminActor } from '../../platform/admin-access.js';
import type { AdminConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { EnvelopeKey } from '../../platform/envelope.js';
import { b64url, sha256 } from '../../platform/oidc-protocol.js';
import { maskPhone, normalizePhone, phoneCountryAllowed, SMS_SECRET_PURPOSE, smsSecretAad } from '../../platform/phone.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { currentRequest, currentTrace } from '../../platform/request-context.js';
import { clientIp } from '../../platform/client-ip.js';
import { SecurityEvents, type Severity } from '../../platform/security-events.js';
import { ADMIN_CONFIG, DATABASE } from '../../platform/tokens.js';
import { childSpan, formatTraceparent } from '../../platform/trace-context.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { AdminPassword, type AdminPasswordLoginResult } from './admin-password.js';
import { LoginProviders } from './login-providers.js';

export interface AdminPhoneStartInput {
  phone: string;
}

export interface AdminPhoneStartResult {
  /** 43 karakterlik base64url; yalnız bu yanıtta görünür, sunucuda özeti durur. */
  challenge: string;
}

export interface AdminPhoneVerifyInput {
  challenge: string;
  code: string;
}

/** Kodun geçerlilik süresi (0066 tablo kısıtı üst sınırdır). */
export const PHONE_CODE_MINUTES = 5;
export const SMS_TEMPLATE = 'admin_login_code';
const MAX_WRONG_CODES = 5;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const CODE = /^[0-9]{6}$/;
const FAILED = 'auth.admin_phone.failed';
const SEVERITY: Record<string, Severity> = { disabled: 'medium', code_limit: 'medium', phone_unbound: 'medium' };

type VerifyOutcome =
  | { kind: 'ok'; adminId: string; ticket: { cookie: string; result: AdminPasswordLoginResult } }
  | { kind: 'wrong'; adminId: string; dead: boolean }
  | { kind: 'dead'; adminId: string; reason: string };

@Injectable()
export class AdminPhoneLogin {
  private readonly logger = new Logger('AdminPhoneLogin');
  /** Kod özetinin anahtarı: admin pepper'ından ayrı etiketle (yeni ortam değişkeni yok). */
  private readonly codeKey: Buffer;
  /** Olaydaki kimlik HMAC'i: şifreli girişle aynı anahtar (aynı kişiye yapılan girişimler ilişkilenir). */
  private readonly subjectKey: Buffer;
  private readonly envelope: EnvelopeKey | null;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CONFIG) private readonly config: AdminConfig,
    private readonly security: SecurityEvents,
    private readonly limiter: RateLimiter,
    private readonly tickets: AdminPassword,
    private readonly providers: LoginProviders,
  ) {
    this.codeKey = createHmac('sha256', config.pepper).update('travel/admin-phone-code/v1').digest();
    this.subjectKey = createHmac('sha256', config.pepper).update('travel/admin-login-subject/v1').digest();
    this.envelope = config.emailKeys === null ? null : new EnvelopeKey(config.emailKeys.secretKek, SMS_SECRET_PURPOSE, config.emailKeys.secretKekVersion);
  }

  /**
   * Giriş sayfasındaki telefon düğmesi (ADM-16): `ADMIN_PHONE_LOGIN` false değil, kodu şifreleyecek anahtar var ve SMS
   * sağlayıcısı panelde açık ve hazır (local/ci'de dosya taşıyıcısı yeter).
   */
  available(): Promise<boolean> {
    return this.providers.phoneAvailable();
  }

  /** Kod ister. Numara bağlı olsun olmasın aynı 202 ve `challenge`; SMS yalnız etkin hesabın bağlı numarasına. */
  async start(input: AdminPhoneStartInput, req: Request, res: Response): Promise<AdminPhoneStartResult> {
    const envelope = this.requireEnabled();
    // Sağlayıcı hazır değilken kod istenmez (kod gitmeyecek; giriş sayfası düğmeyi zaten göstermez).
    if (!(await this.providers.phoneAvailable())) throw new ProblemException(Problems.phoneLoginDisabled());
    const ip = clientIp(req) ?? 'unknown';
    // RES-01: IP sayacı biçim denetiminden önce (biçimsiz isteklerle de bütçe harcanır), numara ve genel sayaç sonra.
    await this.limiter.enforce('admin-phone-ip', `ip:${ip}`, adminActor(null), res);
    const phone = this.parse(input.phone);
    await this.limiter.enforce('admin-phone-number', phone, adminActor(null), res);
    await this.limiter.enforce('admin-phone-global', 'all', adminActor(null), res);
    const account = await this.db
      .selectFrom('identity.admin_phone as p')
      .innerJoin('identity.admin_user as u', 'u.id', 'p.admin_user_id')
      .select(['u.id', 'u.status'])
      .where('p.phone_e164', '=', phone)
      .where('u.idp_issuer', '=', ADMIN_LOCAL_ISSUER)
      .executeTakeFirst();
    const challenge = b64url(randomBytes(32));
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    // İki dalda da kod özetlenir ve şifrelenir: yanıt süresi numaranın bağlı olup olmadığını ele vermesin. Kalan fark
    // yalnız girişim ve kuyruk satırının yazılmasıdır (43-api §10 açık soru, kayıt ve yenilemeyle aynı).
    if (!account || account.status !== 'active') {
      this.codeHash(uuidv7(), code);
      this.seal(envelope, uuidv7(), code);
      this.emit(!account ? 'unknown_number' : 'disabled', { phone, adminId: account?.id });
      return { challenge };
    }
    const queued = await this.db.transaction().execute(async (trx) => {
      // Hesap satırı kilitlenir: aynı hesabın eşzamanlı istekleri ve doğrulamaları sıraya girer.
      await trx.selectFrom('identity.admin_user').select('id').where('id', '=', account.id).forUpdate().executeTakeFirst();
      await trx
        .updateTable('identity.admin_phone_challenge')
        .set({ status: 'superseded', finished_at: sql<Date>`now()` })
        .where('admin_user_id', '=', account.id)
        .where('status', '=', 'pending')
        .execute();
      const id = uuidv7();
      await trx
        .insertInto('identity.admin_phone_challenge')
        .values({
          id,
          admin_user_id: account.id,
          challenge_hash: sha256(challenge),
          code_hash: this.codeHash(id, code),
          expires_at: sql<Date>`now() + make_interval(mins => ${PHONE_CODE_MINUTES})`,
        })
        .execute();
      const smsId = uuidv7();
      const sealed = this.seal(envelope, smsId, code);
      const trace = currentTrace();
      await sql`
        SELECT identity.admin_enqueue_sms(
          ${smsId}::uuid, ${id}::uuid, ${sealed.ciphertext}::bytea, ${sealed.wrappedDek}::bytea, ${sealed.keyVersion}::integer,
          ${currentRequest()?.requestId ?? null}::text,
          ${trace === undefined ? null : formatTraceparent(childSpan(trace))}::text)`.execute(trx);
      return true;
    }).catch((err: unknown) => {
      // Numara bu arada kaldırıldı ya da hesap kapatıldı (veritabanı 55000): yanıt yine aynı 202 (AUT-02).
      if ((err as { code?: string }).code === '55000') return false;
      throw err;
    });
    if (!queued) {
      this.emit('phone_unbound', { phone, adminId: account.id });
      return { challenge };
    }
    void this.security.emit({
      type: 'auth.admin_phone.requested',
      severity: 'info',
      decision: 'allow',
      actor: { kind: 'admin', id: account.id },
      subjectHmac: this.subjectHmac(phone),
    });
    return { challenge };
  }

  /**
   * Kodu doğrular. Doğruysa şifreli girişin 1. adımıyla AYNI yanıt ve bilet çerezi (`__Host-apwd`): sıradaki adım
   * doğrulayıcı kodu (`totp`) ya da ilk girişte doğrulayıcı kaydı (`enroll`). Oturum açmaz.
   */
  async verify(input: AdminPhoneVerifyInput, req: Request, res: Response): Promise<AdminPasswordLoginResult> {
    this.requireEnabled();
    const ip = clientIp(req) ?? 'unknown';
    await this.limiter.enforce('admin-phone-verify-ip', `ip:${ip}`, adminActor(null), res);
    await this.limiter.enforce('admin-phone-verify-challenge', input.challenge, adminActor(null), res);
    if (!CHALLENGE.test(input.challenge) || !CODE.test(input.code)) throw this.failed('challenge_unknown', {});
    const row = await this.db
      .selectFrom('identity.admin_phone_challenge')
      .select(['id', 'admin_user_id'])
      .where('challenge_hash', '=', sha256(input.challenge))
      .executeTakeFirst();
    if (!row) throw this.failed('challenge_unknown', {});

    const outcome = await this.db.transaction().execute(async (trx): Promise<VerifyOutcome> => {
      const adminId = row.admin_user_id;
      // Hesap satırı kilitlenir (şifreli girişle aynı sıra): kod bir kez, bilet bir kez.
      const admin = await trx
        .selectFrom('identity.admin_user')
        .select(['id', 'status'])
        .where('id', '=', adminId)
        .where('idp_issuer', '=', ADMIN_LOCAL_ISSUER)
        .forUpdate()
        .executeTakeFirst();
      const locked = await trx
        .selectFrom('identity.admin_phone_challenge')
        .select(['status', 'failed_count', 'code_hash', sql<boolean>`expires_at > now()`.as('live')])
        .where('id', '=', row.id)
        .forUpdate()
        .executeTakeFirst();
      if (!locked || locked.status !== 'pending') return { kind: 'dead', adminId, reason: 'challenge_finished' };
      // Süresi geçen girişim bekleyen kalır (saklama siler); kod kabul edilmez.
      if (!locked.live) return { kind: 'dead', adminId, reason: 'challenge_expired' };
      const close = async (reason: string): Promise<VerifyOutcome> => {
        await trx
          .updateTable('identity.admin_phone_challenge')
          .set({ status: 'failed', finished_at: sql<Date>`now()` })
          .where('id', '=', row.id)
          .execute();
        return { kind: 'dead', adminId, reason };
      };
      if (!admin || admin.status !== 'active') return close('disabled');
      const credential = await trx
        .selectFrom('identity.admin_local_credential as c')
        .innerJoin('identity.admin_phone as p', 'p.admin_user_id', 'c.admin_user_id')
        .select('c.username')
        .where('c.admin_user_id', '=', admin.id)
        .executeTakeFirst();
      // Numara bu arada kaldırıldıysa girişim zaten kapanmıştır (0066 tetikleyicisi); savunma derinliği.
      if (!credential) return close('phone_unbound');

      if (!this.sameCode(locked.code_hash, row.id, input.code)) {
        const failed = locked.failed_count + 1;
        const dead = failed >= MAX_WRONG_CODES;
        await trx
          .updateTable('identity.admin_phone_challenge')
          .set({ failed_count: failed, ...(dead ? { status: 'failed', finished_at: sql<Date>`now()` } : {}) })
          .where('id', '=', row.id)
          .execute();
        return { kind: 'wrong', adminId, dead };
      }
      await trx
        .updateTable('identity.admin_phone_challenge')
        .set({ status: 'completed', finished_at: sql<Date>`now()` })
        .where('id', '=', row.id)
        .execute();
      const ticket = await this.tickets.openTicket(trx, { id: admin.id, username: credential.username }, 'sms');
      return { kind: 'ok', adminId, ticket };
    });

    if (outcome.kind === 'ok') {
      this.tickets.writeTicket(res, outcome.ticket.cookie);
      return outcome.ticket.result;
    }
    if (outcome.kind === 'wrong') throw this.failed(outcome.dead ? 'code_limit' : 'wrong_code', { adminId: outcome.adminId });
    throw this.failed(outcome.reason, { adminId: outcome.adminId });
  }

  /** `GET /admin/v1/me` için maskeli numara (`+90 5** *** ** 00`); bağlı numara yoksa null. */
  async maskedPhone(adminId: string): Promise<string | null> {
    const row = await this.db.selectFrom('identity.admin_phone').select('phone_e164').where('admin_user_id', '=', adminId).executeTakeFirst();
    return row ? maskPhone(row.phone_e164) : null;
  }

  private requireEnabled(): EnvelopeKey {
    if (!this.config.phone.enabled) throw new ProblemException(Problems.phoneLoginDisabled());
    if (this.envelope === null) {
      // Kod şifrelenmeden kuyruğa yazılmaz (fail-closed); e-posta anahtarları worker ile aynı değerlerdir.
      this.logger.error({ event: 'admin_phone.keys_missing' });
      throw new ProblemException(Problems.serviceUnavailable(60));
    }
    return this.envelope;
  }

  /** E.164 ve izinli ülke kodu; biçim dışı `422 /phone format`, ülke dışı `422 /phone phone-country`. */
  private parse(raw: string): string {
    const phone = normalizePhone(raw);
    if (phone === undefined) {
      throw new ProblemException(
        Problems.validationFailed([{ pointer: '/phone', code: 'format', detail: 'Numarayı ülke koduyla yazın, ör. +90 555 000 00 00.' }]),
      );
    }
    if (!phoneCountryAllowed(phone, this.config.phone.countries)) {
      throw new ProblemException(
        Problems.validationFailed([{ pointer: '/phone', code: 'phone-country', detail: 'Bu ülke koduyla giriş kodu gönderilmiyor.' }]),
      );
    }
    return phone;
  }

  private codeHash(challengeId: string, code: string): Buffer {
    return createHmac('sha256', this.codeKey).update(`${challengeId}|${code}`, 'utf8').digest();
  }

  private sameCode(stored: Buffer, challengeId: string, code: string): boolean {
    const got = this.codeHash(challengeId, code);
    return stored.length === got.length && timingSafeEqual(stored, got);
  }

  private seal(envelope: EnvelopeKey, id: string, code: string): { ciphertext: Buffer; wrappedDek: Buffer; keyVersion: number } {
    return envelope.seal(Buffer.from(JSON.stringify({ code }), 'utf8'), smsSecretAad(id, SMS_TEMPLATE));
  }

  private subjectHmac(phone: string): Buffer {
    return createHmac('sha256', this.subjectKey).update(`phone:${phone}`).digest();
  }

  private emit(reason: string, ctx: { phone?: string; adminId?: string | undefined }): void {
    void this.security.emit({
      type: FAILED,
      severity: SEVERITY[reason] ?? 'low',
      decision: 'deny',
      reasonCode: reason,
      actor: ctx.adminId === undefined ? { kind: 'anonymous' } : { kind: 'admin', id: ctx.adminId },
      ...(ctx.phone === undefined ? {} : { subjectHmac: this.subjectHmac(ctx.phone) }),
    });
  }

  private failed(reason: string, ctx: { adminId?: string }): ProblemException {
    this.emit(reason, ctx);
    return new ProblemException(Problems.adminPasswordFailed());
  }
}
