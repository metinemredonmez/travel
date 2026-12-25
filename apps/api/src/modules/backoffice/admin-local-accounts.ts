// Yönetim panelinde kayıt ve e-postayla şifre yenileme (ADM-14; 0065; 43-api §10). Şifreli giriş (admin-password.ts)
// ve TOTP olduğu gibi kalır; bu dosya yalnız hesabı açar ve şifreyi değiştirir, oturum açmaz.
//
// - AUT-02: istek uçları (yenileme ve kayıt) hesap var olsun olmasın aynı 202'yi verir ve iki dalda benzer iş yapar
//   (bilinmeyen hesapta da token üretilir ve şifrelenir; kayıtlı adreste şifre yerine aynı maliyetli sahte özet).
//   Sayaçlar Argon2 işinden ve e-postadan önce artar; depo yoksa ret (fail-closed).
// - AUT-04: yenileme yalnız yerel hesapta; SSO hesabına bu yoldan şifre eklenmez. Yenileme TOTP'ye dokunmaz ve oturum
//   açmaz; hesabın açık oturumları ve bekleyen giriş biletleri veritabanı tetikleyicisiyle aynı transaction'da kapanır.
//   Hesap sahibine "şifreniz değişti" bildirimi aynı transaction'da kuyruğa yazılır.
// - MAIL-01: bağlantı token'ı e-postaya zarf şifreli gider; bağlantıyı worker panelin yapılandırılmış origin'inden
//   kurar. İstekteki Host ya da X-Forwarded-Host hiçbir yere yazılmaz.
// - Token 256 bit, yalnız SHA-256 özeti saklanır; tek kullanımlık; yeni istek eskisini geçersiz kılar. Kayıt token'ı
//   yenileme ucunda, yenileme token'ı kayıt ucunda geçmez (ayrı tablolar).
// - PWD-01, PWD-03, PWD-04: şifre politikası (bağlam: kullanıcı adı, e-posta, ad, panelin alan adı) ve Argon2id. Zayıf
//   şifre token'ı tüketmez.
// - AZ-05: kayıt rolsüz hesap açar; rol yalnız ikinci admin onayıyla (ADM-07).
// - LOG-01, LOG-02: hesap açma ve şifre değişimi denetim kaydına; istekler ve başarısızlıklar sabit kodla güvenlik
//   olayına. Şifre, token ve adres hiçbir kayda girmez; kimlik olayda yalnız HMAC olarak durur.
import { createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import { ADMIN_LOCAL_ISSUER, adminActor } from '../../platform/admin-access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { AdminConfig, EmailKeys } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { addressHmac, normalizeEmail, SECRET_PURPOSE, secretAad } from '../../platform/email-address.js';
import { EnvelopeKey } from '../../platform/envelope.js';
import { b64url, sha256 } from '../../platform/oidc-protocol.js';
import { PasswordHashBusyError, PasswordHasher } from '../../platform/password-hash.js';
import {
  ADMIN_PASSWORD_POLICY,
  passwordContext,
  PasswordPolicyChecker,
  type PasswordRejection,
  passwordRejectionText,
} from '../../platform/password-policy.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { currentRequest, currentTrace } from '../../platform/request-context.js';
import { clientIp } from '../../platform/client-ip.js';
import type { SecurityEventType } from '../../platform/security-event-types.js';
import { SecurityEvents, type Severity } from '../../platform/security-events.js';
import { ADMIN_CONFIG, DATABASE } from '../../platform/tokens.js';
import { childSpan, formatTraceparent } from '../../platform/trace-context.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { LoginProviders } from './login-providers.js';

export interface AdminPasswordForgotInput {
  identifier: string;
}

export interface AdminPasswordResetInput {
  token: string;
  password: string;
}

export interface AdminPasswordRegisterInput {
  username: string;
  email: string;
  name: string;
  password: string;
}

export interface AdminPasswordRegisterConfirmInput {
  token: string;
  password: string;
}

export interface AdminAuthMethods {
  sso: boolean;
  register: boolean;
  /**
   * Telefonla giriş (0066, 0067): `ADMIN_PHONE_LOGIN` false değil, kodu şifreleyecek e-posta anahtarları var ve SMS
   * sağlayıcısı panelde açık ve hazır (local/ci'de `SMS_TRANSPORT=file` yeter).
   */
  phone: boolean;
  /** Google ve Apple ile giriş (0068; ADM-16 Faz B): sağlayıcı panelde açık ve hazır. */
  google: boolean;
  apple: boolean;
}

/** Bağlantı süreleri (Varsayım; 0065 tablo kısıtları üst sınırdır). */
export const RESET_MINUTES = 30;
export const REGISTER_MINUTES = 60;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** 0064 `admin_local_credential_username_ck` ile aynı. */
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
/** Görünen adda denetim ve yön karakteri yok (WEB-01: düz metin). */
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

const REJECTION_CODE: Record<Exclude<PasswordRejection, 'blocklist_unavailable'>, string> = {
  too_short: 'too-short',
  too_long: 'too-long',
  common: 'common',
  context: 'context',
};

/** Devre dışı hesaba yapılan istek bilinmeyen hesaptan daha dikkat çekicidir (LOG-02). */
const SEVERITY: Record<string, Severity> = { disabled: 'medium', conflict: 'medium' };

type AdminMail =
  | { template: 'admin_register_verify' | 'admin_password_reset'; to: string; link: string; minutes: number; dedupe: string }
  | { template: 'admin_register_exists' | 'admin_password_changed'; to: string; dedupe: string };

type ConfirmOutcome = { kind: 'completed'; adminId: string } | { kind: 'invalid' } | { kind: 'conflict' };

const isUniqueViolation = (err: unknown, constraint: string): boolean =>
  (err as { code?: unknown }).code === '23505' && (err as { constraint?: unknown }).constraint === constraint;

@Injectable()
export class AdminLocalAccounts {
  private readonly logger = new Logger('AdminLocalAccounts');
  private readonly checker = new PasswordPolicyChecker();
  private readonly subjectKey: Buffer;
  private readonly keys: EmailKeys | null;
  private readonly envelope: EnvelopeKey | null;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CONFIG) private readonly config: AdminConfig,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
    private readonly limiter: RateLimiter,
    private readonly hasher: PasswordHasher,
    private readonly providers: LoginProviders,
  ) {
    // Olaydaki kimlik HMAC'i: giriş denemeleriyle aynı anahtar (aynı kimliğe yapılan girişim ve yenileme ilişkilenir).
    this.subjectKey = createHmac('sha256', config.pepper).update('travel/admin-login-subject/v1').digest();
    this.keys = config.emailKeys;
    this.envelope = config.emailKeys === null ? null : new EnvelopeKey(config.emailKeys.secretKek, SECRET_PURPOSE, config.emailKeys.secretKekVersion);
  }

  /** Bu kurulumda açık giriş yolları. Hesap verisi ve sır yok; şifreli giriş her zaman açıktır. */
  async methods(): Promise<AdminAuthMethods> {
    return {
      sso: this.config.oidc !== null,
      register: this.config.registration.open && this.keys !== null,
      // ADM-16: admin-phone.ts `available()` ile aynı kural (anahtar ve panelde açık, hazır SMS sağlayıcısı).
      phone: await this.providers.phoneAvailable(),
      google: await this.providers.socialAvailable('google'),
      apple: await this.providers.socialAvailable('apple'),
    };
  }

  /** Şifre yenileme bağlantısı ister. Hesap yok, devre dışı ya da yalnız SSO: aynı 202, e-posta yok. */
  async forgot(input: AdminPasswordForgotInput, req: Request, res: Response): Promise<void> {
    const keys = this.requireKeys();
    const identifier = input.identifier.normalize('NFKC').trim().toLowerCase();
    const ip = clientIp(req) ?? 'unknown';
    // AUT-02: önce çift (tek IP kimliğin genel bütçesini tüketemesin), sonra kimliğin genel bütçesi.
    await this.limiter.enforce('admin-recovery-pair', `ip:${ip}|${identifier}`, adminActor(null), res);
    await this.limiter.enforce('admin-recovery-account', identifier, adminActor(null), res);
    const account = await this.db
      .selectFrom('identity.admin_local_credential as c')
      .innerJoin('identity.admin_user as u', 'u.id', 'c.admin_user_id')
      .select(['u.id', 'u.status', 'u.email'])
      .where('u.idp_issuer', '=', ADMIN_LOCAL_ISSUER)
      // Kullanıcı adında `@` olamaz (0064 kısıtı): `@` içeren kimlik e-postadır.
      .where(identifier.includes('@') ? 'u.email' : 'c.username', '=', identifier)
      .executeTakeFirst();
    // İki dalda da token üretilir ve şifrelenir (gerçek dalda `enqueue` içinde): yanıt süresi hesabın varlığını ele
    // vermesin. Kalan fark yalnız iki satırlık yazmadır (43-api §10 açık soru).
    const token = b64url(randomBytes(32));
    if (!account || account.status !== 'active') {
      this.seal(keys, uuidv7(), 'admin_password_reset', token);
      this.emit('auth.admin_recovery.failed', !account ? 'unknown_account' : 'disabled', { identifier, adminId: account?.id });
      return;
    }
    await this.db.transaction().execute(async (trx) => {
      // Hesap satırı kilitlenir: aynı hesabın eşzamanlı istekleri ve bağlantı tüketimi sıraya girer.
      await trx.selectFrom('identity.admin_user').select('id').where('id', '=', account.id).forUpdate().executeTakeFirst();
      await trx
        .updateTable('identity.admin_password_reset')
        .set({ status: 'superseded', finished_at: sql<Date>`now()` })
        .where('admin_user_id', '=', account.id)
        .where('status', '=', 'pending')
        .execute();
      const id = uuidv7();
      await trx
        .insertInto('identity.admin_password_reset')
        .values({
          id,
          admin_user_id: account.id,
          token_hash: sha256(token),
          expires_at: sql<Date>`now() + make_interval(mins => ${RESET_MINUTES})`,
        })
        .execute();
      await this.enqueue(trx, { template: 'admin_password_reset', to: account.email, link: token, minutes: RESET_MINUTES, dedupe: `admin-reset-${id}` });
    });
    void this.security.emit({
      type: 'auth.admin_recovery.requested',
      severity: 'info',
      decision: 'allow',
      actor: { kind: 'admin', id: account.id },
      subjectHmac: this.subjectHmac(identifier),
    });
  }

  /** E-postadaki bağlantıyla yeni şifre. Oturum açmaz, TOTP'ye dokunmaz; açık oturumlar kapanır. */
  async reset(input: AdminPasswordResetInput, req: Request, res: Response): Promise<void> {
    // Bildirim e-postası aynı transaction'da yazılır; anahtar yoksa şifre değişmez (fail-closed).
    this.requireKeys();
    await this.limiter.enforce('admin-recovery-reset', `ip:${clientIp(req) ?? 'unknown'}`, adminActor(null), res);
    const tokenHash = this.tokenHash(input.token);
    // Önce bağlantı canlı mı (tüketmeden): zayıf şifre bağlantıyı harcamaz.
    const target = await this.db
      .selectFrom('identity.admin_password_reset as r')
      .innerJoin('identity.admin_user as u', 'u.id', 'r.admin_user_id')
      .innerJoin('identity.admin_local_credential as c', 'c.admin_user_id', 'r.admin_user_id')
      .select(['u.id', 'u.email', 'u.display_name', 'c.username'])
      .where('r.token_hash', '=', tokenHash)
      .where('r.status', '=', 'pending')
      .where(sql<boolean>`r.expires_at > now()`)
      .where('u.status', '=', 'active')
      .where('u.idp_issuer', '=', ADMIN_LOCAL_ISSUER)
      .executeTakeFirst();
    if (!target) throw this.invalidToken('auth.admin_recovery.failed', 'token_invalid');
    const rejection = this.policy(input.password, { username: target.username, email: target.email, displayName: target.display_name });
    if (rejection !== null) throw new ProblemException(Problems.validationFailed([rejection]));
    const hash = await this.costly(() => this.hasher.hash(input.password));
    const adminId = await this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ id: string | null }>`SELECT identity.admin_reset_password(${tokenHash}, ${hash}) AS id`.execute(trx);
      const id = rows[0]?.id ?? null;
      // Eşzamanlı başka bir istek bağlantıyı az önce tüketti ya da hesap bu arada kapandı.
      if (id === null) return null;
      await this.audit.record(trx, {
        actor: { kind: 'admin', id },
        action: 'backoffice.admin_password.reset',
        object: { type: 'admin_user', id },
        outcome: 'success',
        after: { via: 'email_link', sessionsRevoked: true },
      });
      await this.enqueue(trx, { template: 'admin_password_changed', to: target.email, dedupe: `admin-changed-${uuidv7()}` });
      return id;
    });
    if (adminId === null) throw this.invalidToken('auth.admin_recovery.failed', 'token_raced');
    void this.security.emit({ type: 'auth.admin_password.reset', severity: 'medium', decision: 'allow', actor: { kind: 'admin', id: adminId } });
  }

  /**
   * Kayıt ister. Adres bir admin hesabındaysa kayıt satırı yazılmaz, adrese "hesabınız zaten var" bildirimi gider;
   * kullanıcı adı alınmışsa kayıt yine yazılır ve doğrulama 409 verir. İstemciye her durumda aynı 202.
   */
  async register(input: AdminPasswordRegisterInput, req: Request, res: Response): Promise<void> {
    const registration = this.config.registration;
    if (!registration.open) throw new ProblemException(Problems.registrationClosed());
    const keys = this.requireKeys();
    const ip = clientIp(req) ?? 'unknown';
    await this.limiter.enforce('admin-register-ip', `ip:${ip}`, adminActor(null), res);

    const errors: FieldError[] = [];
    const username = input.username.normalize('NFKC').trim().toLowerCase();
    if (!USERNAME.test(username)) {
      errors.push({ pointer: '/username', code: 'format', detail: 'Kullanıcı adı 3–32 karakter olmalı: küçük harf, rakam, nokta, tire ya da alt çizgi.' });
    }
    const email = normalizeEmail(input.email.trim());
    if (email === undefined) {
      errors.push({ pointer: '/email', code: 'format', detail: 'Geçerli bir e-posta adresi girin.' });
    } else if (registration.domains !== null && !registration.domains.includes(email.slice(email.indexOf('@') + 1))) {
      errors.push({ pointer: '/email', code: 'email-domain', detail: 'Bu e-posta alan adıyla kayıt olunamaz.' });
    }
    const name = input.name.normalize('NFKC').trim();
    if ([...name].length < 1 || [...name].length > 80 || UNSAFE_TEXT.test(name)) {
      errors.push({ pointer: '/name', code: 'format', detail: 'Ad 1–80 karakter olmalı; denetim ya da yön karakteri içeremez.' });
    }
    const rejection = this.policy(input.password, { username, email: email ?? null, displayName: name });
    if (rejection !== null) errors.push(rejection);
    if (errors.length > 0 || email === undefined) throw new ProblemException(Problems.validationFailed(errors));

    // AUT-02, RES-01: adres başına ve genel tavan, Argon2 işinden önce.
    await this.limiter.enforce('admin-register-email', email, adminActor(null), res);
    await this.limiter.enforce('admin-register-global', 'all', adminActor(null), res);

    // Kişi başına tek hesap (0006): adres herhangi bir admin hesabındaysa (yerel ya da SSO) yeni hesap açılmaz.
    const existing = await this.db.selectFrom('identity.admin_user').select('id').where('email', '=', email).executeTakeFirst();
    const token = b64url(randomBytes(32));
    if (existing) {
      // Gerçek daldaki özetle aynı maliyet: yanıt süresi adresin kayıtlı olduğunu ele vermesin.
      await this.costly(() => this.hasher.verify(input.password, null));
      this.seal(keys, uuidv7(), 'admin_register_verify', token);
      await this.db.transaction().execute((trx) => this.enqueue(trx, { template: 'admin_register_exists', to: email, dedupe: `admin-exists-${uuidv7()}` }));
      // İsteyen kişi o hesabın sahibi olmayabilir: aktör anonim, adres yalnız HMAC.
      this.emit('auth.admin_register.failed', 'existing_email', { identifier: email });
      return;
    }
    const hash = await this.costly(() => this.hasher.hash(input.password));
    const id = uuidv7();
    try {
      await this.db.transaction().execute(async (trx) => {
        // Adres başına tek bekleyen kayıt: yeni istek eskisinin bağlantısını geçersiz kılar.
        await trx
          .updateTable('identity.admin_registration')
          .set({ status: 'superseded', finished_at: sql<Date>`now()` })
          .where('email', '=', email)
          .where('status', '=', 'pending')
          .execute();
        await trx
          .insertInto('identity.admin_registration')
          .values({
            id,
            token_hash: sha256(token),
            username,
            email,
            display_name: name,
            password_hash: hash,
            expires_at: sql<Date>`now() + make_interval(mins => ${REGISTER_MINUTES})`,
          })
          .execute();
        await this.enqueue(trx, { template: 'admin_register_verify', to: email, link: token, minutes: REGISTER_MINUTES, dedupe: `admin-verify-${id}` });
      });
    } catch (err) {
      // Aynı adresle eşzamanlı ikinci kayıt: ilkinin bağlantısı gider; istemciye yine aynı yanıt.
      if (!isUniqueViolation(err, 'admin_registration_pending_email_uq')) throw err;
      this.logger.warn({ event: 'admin_register.concurrent' });
      return;
    }
    void this.security.emit({
      type: 'auth.admin_register.requested',
      severity: 'info',
      decision: 'allow',
      actor: { kind: 'anonymous' },
      subjectHmac: this.subjectHmac(email),
    });
  }

  /**
   * E-postadaki bağlantı ve kayıtta seçilen şifreyle kaydı tamamlar: rolsüz yerel hesap açılır, oturum açılmaz. Şifre
   * AUT-04 içindir (G-112): bağlantı tek başına hesap açmaz, hesabı yalnız başvuran etkinleştirir. Yanlış şifre
   * bağlantıyı harcamaz; deneme bağlantı başına sayılır (Argon2 işinden önce, RES-01).
   */
  async confirm(input: AdminPasswordRegisterConfirmInput, req: Request, res: Response): Promise<void> {
    await this.limiter.enforce('admin-register-confirm', `ip:${clientIp(req) ?? 'unknown'}`, adminActor(null), res);
    const tokenHash = this.tokenHash(input.token);
    await this.limiter.enforce('admin-register-confirm-link', tokenHash.toString('hex'), adminActor(null), res);
    const { rows: stored } = await sql<{ hash: string | null }>`SELECT identity.admin_registration_password(${tokenHash}) AS hash`.execute(this.db);
    const hash = stored[0]?.hash ?? null;
    if (hash === null) throw this.invalidToken('auth.admin_register.failed', 'token_invalid');
    if (!(await this.costly(() => this.hasher.verify(input.password, hash))).ok) {
      this.emit('auth.admin_register.failed', 'wrong_password', {});
      throw new ProblemException(Problems.validationFailed([{ pointer: '/password', code: 'mismatch', detail: 'Şifre, kayıt olurken seçtiğinizle aynı değil.' }]));
    }
    // Çakışma da transaction'la birlikte yazılır (kayıt kapanır); hata yanıtı commit'ten sonra verilir.
    const outcome = await this.db.transaction().execute(async (trx): Promise<ConfirmOutcome> => {
      const { rows } = await sql<{ outcome: string; admin_id: string | null }>`
        SELECT outcome, admin_id FROM identity.admin_complete_registration(${tokenHash})`.execute(trx);
      const row = rows[0];
      if (row?.outcome === 'completed' && row.admin_id !== null) {
        await this.audit.record(trx, {
          actor: { kind: 'admin', id: row.admin_id, roles: [] },
          action: 'backoffice.admin_user.create',
          object: { type: 'admin_user', id: row.admin_id },
          outcome: 'success',
          after: { method: 'password', roles: [], via: 'register' },
        });
        return { kind: 'completed', adminId: row.admin_id };
      }
      return row?.outcome === 'conflict' ? { kind: 'conflict' } : { kind: 'invalid' };
    });
    if (outcome.kind === 'invalid') throw this.invalidToken('auth.admin_register.failed', 'token_invalid');
    if (outcome.kind === 'conflict') {
      this.emit('auth.admin_register.failed', 'conflict', {});
      throw new ProblemException(Problems.adminAccountConflict());
    }
    void this.security.emit({ type: 'auth.admin_register.completed', severity: 'medium', decision: 'allow', actor: { kind: 'admin', id: outcome.adminId } });
  }

  /** E-posta anahtarları yoksa bağlantı üretilmez (fail-closed): 503, panelin geri kalanı çalışır. */
  private requireKeys(): EmailKeys {
    if (this.keys === null) {
      this.logger.warn({ event: 'admin_local_accounts.email_keys_missing' });
      throw new ProblemException(Problems.serviceUnavailable(60));
    }
    return this.keys;
  }

  private tokenHash(token: string): Buffer {
    if (!TOKEN.test(token)) {
      throw new ProblemException(Problems.validationFailed([{ pointer: '/token', code: 'format', detail: 'Bağlantı biçimi geçersiz.' }]));
    }
    return sha256(token);
  }

  /** Politika reddi alan hatasına çevrilir; yasaklı liste yüklenemediyse 503 (şifre kabul edilmez). */
  private policy(password: string, ctx: { username: string; email: string | null; displayName: string }): FieldError | null {
    const rejection = this.checker.check(
      password,
      ADMIN_PASSWORD_POLICY,
      passwordContext({ ...ctx, origin: this.config.publicOrigin }),
    );
    if (rejection === null) return null;
    if (rejection === 'blocklist_unavailable') {
      this.logger.error({ event: 'admin_local_accounts.blocklist_unavailable' });
      throw new ProblemException(Problems.serviceUnavailable(60));
    }
    return { pointer: '/password', code: REJECTION_CODE[rejection], detail: passwordRejectionText(rejection, ADMIN_PASSWORD_POLICY) };
  }

  private async costly<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (!(err instanceof PasswordHashBusyError)) throw err;
      // RES-01: özet kapasitesi dolu; istek sessizce geçmez, istemci kısa süre sonra yeniden dener.
      this.logger.warn({ event: 'admin_local_accounts.hash_busy' });
      throw new ProblemException(Problems.serviceUnavailable(5));
    }
  }

  private seal(keys: EmailKeys, id: string, template: string, link: string): { ciphertext: Buffer; wrappedDek: Buffer; keyVersion: number } {
    const envelope = this.envelope ?? new EnvelopeKey(keys.secretKek, SECRET_PURPOSE, keys.secretKekVersion);
    return envelope.seal(Buffer.from(JSON.stringify({ link }), 'utf8'), secretAad(id, template));
  }

  /**
   * Güvenlik e-postası (0065 `identity.admin_enqueue_email`): satır ve `email.queued` olayı aynı transaction'da. Gizli
   * yük EmailOutbox ile aynı zarfla ve aynı bağlamla şifrelenir; worker aynı anahtarla açar.
   */
  private async enqueue(trx: Transaction<Database>, mail: AdminMail): Promise<void> {
    const keys = this.requireKeys();
    const id = uuidv7();
    const sealed = 'link' in mail ? this.seal(keys, id, mail.template, mail.link) : null;
    const trace = currentTrace();
    const { rows } = await sql<{ queued: boolean }>`
      SELECT identity.admin_enqueue_email(
        ${id}::uuid, ${mail.template}, ${mail.to}, ${addressHmac(keys.addressHmacKey, mail.to)},
        ${'minutes' in mail ? mail.minutes : null}::integer,
        ${sealed?.ciphertext ?? null}::bytea, ${sealed?.wrappedDek ?? null}::bytea, ${sealed?.keyVersion ?? null}::integer,
        ${mail.dedupe}, ${currentRequest()?.requestId ?? null}::text,
        ${trace === undefined ? null : formatTraceparent(childSpan(trace))}::text) AS queued`.execute(trx);
    if (rows[0]?.queued !== true) this.logger.warn({ event: 'admin_local_accounts.email_deduplicated', template: mail.template });
  }

  private subjectHmac(identifier: string): Buffer {
    return createHmac('sha256', this.subjectKey).update(identifier).digest();
  }

  private emit(type: SecurityEventType, reason: string, ctx: { identifier?: string; adminId?: string | undefined }): void {
    void this.security.emit({
      type,
      severity: SEVERITY[reason] ?? 'low',
      decision: 'deny',
      reasonCode: reason,
      actor: ctx.adminId === undefined ? { kind: 'anonymous' } : { kind: 'admin', id: ctx.adminId },
      ...(ctx.identifier === undefined ? {} : { subjectHmac: this.subjectHmac(ctx.identifier) }),
    });
  }

  private invalidToken(type: SecurityEventType, reason: string): ProblemException {
    this.emit(type, reason, {});
    return new ProblemException(Problems.invalidToken());
  }
}
