// Bildirim e-postasını kutuya yazar (NOT-02; 41 §12.2, §13.1; MAIL-01, LOG-02). worker sürecinde, çağıranın
// transaction'ında: bildirim satırları geri alınırsa e-posta da yoktur.
// - Adres yalnız `notifications.notice_recipient_email` fonksiyonundan gelir: kayıtlı kullanıcıda etkin hesabın,
//   misafirde plandan ayrılmamış üyenin doğrulanmış adresi. Doğrulanmış adres yoksa e-posta yazılmaz.
// - Kategori işlem iletisi (`transactional`); pazarlama değildir, İYS onayı gerektirmez. Bastırma listesi gönderim
//   anında denetlenir (email-send).
// - Tekil anahtar: aynı olay ve alıcı için ikinci satır yok; `email.queued` olayı yalnız yeni satırda yazılır.
// - Alıcı kapsamı (D2-02, BUS-05): satır alıcıyı ve planları taşır; email-send gönderimden hemen önce alıcının bu
//   planlarda hâlâ etkin üye olduğunu sorar (kuyrukta beklerken çıkarılan üyeye gitmez).
import { Inject, Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { EmailKeys } from '../../platform/config.js';
import type { Database } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { EMAIL_KEYS } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { addressHmac } from './address.js';

/** Plan bildirimi ve günlük özet bu süreden sonra bayattır. */
const VALID_HOURS = 48;

export interface NoticeMail {
  /** Kayıtlı alıcı; yoksa misafir üye. */
  userId: string | null;
  memberId: string;
  template: 'trip_notice' | 'daily_digest' | 'business_notice';
  payload: Record<string, unknown>;
  dedupeKey: string;
  /** İletinin içeriğinin geldiği planlar; teslim anında alıcının etkin üyeliği bunlar için yeniden denetlenir. Plana bağlı olmayan iletide boş. */
  tripIds: readonly string[];
}

@Injectable()
export class NoticeMailer {
  constructor(
    @Inject(EMAIL_KEYS) private readonly keys: EmailKeys,
    private readonly outbox: Outbox,
  ) {}

  /** Yazıldıysa true; doğrulanmış adres yoksa ya da daha önce yazılmışsa false. */
  async enqueue(trx: Transaction<Database>, mail: NoticeMail): Promise<boolean> {
    const { rows } = await sql<{ email: string | null }>`
      SELECT notifications.notice_recipient_email(${mail.userId}::uuid, ${mail.userId === null ? mail.memberId : null}::uuid) AS email`.execute(trx);
    const address = rows[0]?.email ?? null;
    if (address === null) return false;
    const id = uuidv7();
    const inserted = await trx
      .insertInto('notifications.email_outbox')
      .values({
        id,
        category: 'transactional',
        to_address: address,
        to_address_hmac: addressHmac(this.keys.addressHmacKey, address),
        template_code: mail.template,
        template_version: '1',
        payload: JSON.stringify(mail.payload),
        dedupe_key: mail.dedupeKey,
        scope_user_id: mail.userId,
        scope_member_id: mail.userId === null ? mail.memberId : null,
        scope_trip_ids: mail.tripIds.length === 0 ? null : [...new Set(mail.tripIds)],
        // Kuyrukta takılıp günler sonra yeniden denenen bildirim gönderilmez (email-send `expired`; BUS-05).
        not_after: sql<Date>`now() + make_interval(hours => ${VALID_HOURS})`,
      })
      .onConflict((oc) => oc.doNothing())
      .executeTakeFirst();
    if (Number(inserted.numInsertedOrUpdatedRows ?? 0) === 0) return false;
    await this.outbox.add(trx, 'email.queued', id, { emailOutboxId: id, category: 'transactional' });
    return true;
  }
}
