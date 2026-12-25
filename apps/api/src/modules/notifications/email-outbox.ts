// E-posta kutusu üreticisi (40 §4.2: identity → notifications yalnız bu arayüzle; 41 §12.2, §13.1).
// Satır ve `email.queued` olayı çağıranın transaction'ında yazılır: iş geri alınırsa e-posta da yoktur.
// Giriş kodu satırda yalnız zarf şifreli durur; api bu tabloyu okuyamaz (yalnız INSERT yetkisi).
import { Inject, Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { EmailKeys } from '../../platform/config.js';
import type { Database } from '../../platform/database.js';
import { EnvelopeKey } from '../../platform/envelope.js';
import { Outbox } from '../../platform/outbox.js';
import { EMAIL_KEYS } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { addressHmac, SECRET_PURPOSE, secretAad } from './address.js';
import { ACCOUNT_DELETION_TEMPLATE, hasTemplate, PASSWORD_CHANGED_TEMPLATE } from './templates.js';
import { newUnsubscribeToken, unsubscribeMessageRef, unsubscribeTokenHash } from './unsubscribe.js';

/**
 * Kodun amacı şablonu seçer (AUT-03): giriş, misafirin hesap açması, başka cihazdan plana dönmesi, kayıt birleştirmesi,
 * hesaba Apple/Google kimliği bağlama (ACC-02).
 */
export type CodePurpose = 'login' | 'guest_upgrade' | 'guest_rejoin' | 'guest_merge' | 'link_identity';

const CODE_TEMPLATES: Record<CodePurpose, string> = {
  login: 'login_code',
  guest_upgrade: 'guest_upgrade_code',
  guest_rejoin: 'guest_rejoin_code',
  guest_merge: 'guest_merge_code',
  link_identity: 'link_identity_code',
};

/** Hesap silme planlandı bilgisi (ACC-05). Gizli yük yok; adres ve tarih. */
export interface AccountDeletionEmail {
  to: string;
  effectiveAt: Date;
  /** Silme kaydı kimliği: aynı talep için ikinci e-posta oluşmaz. */
  requestId: string;
}

export interface LoginCodeEmail {
  /** Normalize edilmiş adres. */
  to: string;
  /** Yoksa giriş kodu. */
  purpose?: CodePurpose;
  code: string;
  validMinutes: number;
  /** Tekilleştirme: aynı challenge için ikinci satır oluşmaz. */
  challengeId: string;
  /** Yalnız giriş kodu (D2-01): e-postadaki tek kullanımlık bağlantı. Kodla aynı zarfta şifreli durur. */
  linkToken?: string;
}

/** Bekleme listesi pazarlama onayı (0056, D4-04): tek kullanımlık bağlantı zarf şifreli durur. */
export interface WaitlistConfirmationEmail {
  to: string;
  token: string;
  validDays: number;
}

/** Pazarlama iletisinin geçerlilik süresi (gün; Varsayım): geç kalan kampanya gönderilmez. */
export const MARKETING_VALID_DAYS = 7;

/**
 * Pazarlama iletisi (0058; ACC-06 AC3). Konu, çıkma bağlantısının kime uygulanacağıdır: hesap ya da bekleme listesi
 * kaydı. İzin gönderim anında yeniden sorulur (`marketing_email_allowed`); burada yazılan satır izin değildir.
 */
export interface MarketingEmail {
  /** Normalize edilmiş adres. */
  to: string;
  subject: { type: 'user' | 'waitlist'; id: string };
  template: string;
  version: string;
  /** Gizli olmayan şablon değişkenleri. */
  payload: Record<string, unknown>;
  /** Tekilleştirme: aynı kampanya aynı konuya iki kez yazılmaz. */
  dedupeKey: string;
}

@Injectable()
export class EmailOutbox {
  private readonly key: EnvelopeKey;

  constructor(
    @Inject(EMAIL_KEYS) private readonly keys: EmailKeys,
    private readonly outbox: Outbox,
  ) {
    this.key = new EnvelopeKey(keys.secretKek, SECRET_PURPOSE, keys.secretKekVersion);
  }

  async enqueueLoginCode(trx: Transaction<Database>, mail: LoginCodeEmail): Promise<void> {
    const id = uuidv7();
    const template = CODE_TEMPLATES[mail.purpose ?? 'login'];
    // Bağlantılı giriş kodu şablonun 2. sürümüyle gider; eski satırlar 1. sürümle gönderilmeye devam eder.
    const secret = mail.linkToken !== undefined ? { code: mail.code, link: mail.linkToken } : { code: mail.code };
    const version = mail.linkToken !== undefined ? '2' : '1';
    const sealed = this.key.seal(Buffer.from(JSON.stringify(secret), 'utf8'), secretAad(id, template));
    await trx
      .insertInto('notifications.email_outbox')
      .values({
        id,
        category: 'security',
        to_address: mail.to,
        to_address_hmac: addressHmac(this.keys.addressHmacKey, mail.to),
        template_code: template,
        template_version: version,
        payload: JSON.stringify({ validMinutes: mail.validMinutes }),
        secret_payload_ciphertext: sealed.ciphertext,
        secret_wrapped_dek: sealed.wrappedDek,
        secret_key_version: sealed.keyVersion,
        // Aynı transaction'daki now(): giriş kodunun expires_at değeriyle birebir aynı an.
        not_after: sql<Date>`now() + make_interval(mins => ${mail.validMinutes})`,
        dedupe_key: `otp-${mail.challengeId}`,
      })
      .execute();
    await this.outbox.add(trx, 'email.queued', id, { emailOutboxId: id, category: 'security' });
  }

  /**
   * Bekleme listesi pazarlama onayı. İşlem e-postasıdır (pazarlama değil): kişinin kendi isteğine yanıttır ve tam
   * engelli (`all`) adrese gitmez. Bağlantı gizli yükte; süresi geçince gönderilmez.
   */
  async enqueueWaitlistConfirmation(trx: Transaction<Database>, mail: WaitlistConfirmationEmail): Promise<void> {
    const id = uuidv7();
    const template = 'waitlist_marketing_confirm';
    const sealed = this.key.seal(Buffer.from(JSON.stringify({ link: mail.token }), 'utf8'), secretAad(id, template));
    await trx
      .insertInto('notifications.email_outbox')
      .values({
        id,
        category: 'transactional',
        to_address: mail.to,
        to_address_hmac: addressHmac(this.keys.addressHmacKey, mail.to),
        template_code: template,
        template_version: '1',
        payload: JSON.stringify({ validDays: mail.validDays }),
        secret_payload_ciphertext: sealed.ciphertext,
        secret_wrapped_dek: sealed.wrappedDek,
        secret_key_version: sealed.keyVersion,
        not_after: sql<Date>`now() + make_interval(days => ${mail.validDays})`,
        dedupe_key: `waitlist-confirm-${id}`,
      })
      .execute();
    await this.outbox.add(trx, 'email.queued', id, { emailOutboxId: id, category: 'transactional' });
  }

  /**
   * Pazarlama iletisi (0058): her iletiye kendi çıkma bağlantısı üretilir ve kaydedilir; token zarf şifreli durur,
   * gönderimden sonra silinir. worker bağlantısız pazarlama iletisini göndermez (fail-closed). Tekilleştirme anahtarı
   * çakışırsa ekleme `email_outbox_dedupe_uq` ile düşer ve transaction'la birlikte bağlantı da yazılmaz. `ON CONFLICT`
   * kullanılmaz: hedef sütunda SELECT yetkisi ister, api ise kutuyu okuyamaz.
   * 0059 (D5-07): bağlantı önce, teslim adresiyle kaydedilir; adres konunun doğrulanmış adresi değilse veritabanı
   * reddeder ve ileti hiç yazılmaz (transaction düşer: bağlantı, ileti ve olay yok).
   */
  async enqueueMarketing(trx: Transaction<Database>, mail: MarketingEmail): Promise<void> {
    if (!hasTemplate(mail.template, mail.version)) throw new Error('template_unknown');
    const id = uuidv7();
    const token = newUnsubscribeToken();
    await sql`SELECT identity.issue_marketing_unsubscribe(${mail.subject.type}, ${mail.subject.id}::uuid, ${mail.to}, ${unsubscribeTokenHash(token)},
      ${unsubscribeMessageRef(mail.template)})`.execute(trx);
    const sealed = this.key.seal(Buffer.from(JSON.stringify({ unsubscribe: token }), 'utf8'), secretAad(id, mail.template));
    await trx
      .insertInto('notifications.email_outbox')
      .values({
        id,
        category: 'marketing',
        to_address: mail.to,
        to_address_hmac: addressHmac(this.keys.addressHmacKey, mail.to),
        template_code: mail.template,
        template_version: mail.version,
        payload: JSON.stringify(mail.payload),
        secret_payload_ciphertext: sealed.ciphertext,
        secret_wrapped_dek: sealed.wrappedDek,
        secret_key_version: sealed.keyVersion,
        not_after: sql<Date>`now() + make_interval(days => ${MARKETING_VALID_DAYS})`,
        dedupe_key: mail.dedupeKey,
      })
      .execute();
    await this.outbox.add(trx, 'email.queued', id, { emailOutboxId: id, category: 'marketing' });
  }

  /** Site şifresi değişti bilgisi (G-69). Şifrenin kendisi iletide ve yükte yok. */
  async enqueuePasswordChanged(trx: Transaction<Database>, mail: { to: string; change: 'set' | 'changed' | 'removed' }): Promise<void> {
    const id = uuidv7();
    await trx
      .insertInto('notifications.email_outbox')
      .values({
        id,
        category: 'security',
        to_address: mail.to,
        to_address_hmac: addressHmac(this.keys.addressHmacKey, mail.to),
        template_code: PASSWORD_CHANGED_TEMPLATE,
        template_version: '1',
        payload: JSON.stringify({ change: mail.change }),
        not_after: sql<Date>`now() + interval '3 days'`,
        dedupe_key: `password-changed-${id}`,
      })
      .execute();
    await this.outbox.add(trx, 'email.queued', id, { emailOutboxId: id, category: 'security' });
  }

  async enqueueAccountDeletionScheduled(trx: Transaction<Database>, mail: AccountDeletionEmail): Promise<void> {
    const id = uuidv7();
    await trx
      .insertInto('notifications.email_outbox')
      .values({
        id,
        category: 'security',
        to_address: mail.to,
        to_address_hmac: addressHmac(this.keys.addressHmacKey, mail.to),
        template_code: ACCOUNT_DELETION_TEMPLATE,
        template_version: '1',
        // Talep kimliği gönderimden hemen önce sorulur: kişi hesabını geri aldıysa ileti çıkmaz (BUS-05).
        payload: JSON.stringify({ effectiveAt: mail.effectiveAt.toISOString(), requestId: mail.requestId }),
        not_after: mail.effectiveAt,
        dedupe_key: `account-deletion-${mail.requestId}`,
      })
      .execute();
    await this.outbox.add(trx, 'email.queued', id, { emailOutboxId: id, category: 'security' });
  }
}
