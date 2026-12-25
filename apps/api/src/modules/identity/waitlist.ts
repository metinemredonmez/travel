// Kapalı beta bekleme listesi (operationId joinWaitlist; ACC-03 AC3, ACC-06). Kimlik gerekmez; hız sınıfı `waitlist`
// (saatte 5, sayaç deposu yoksa kapalı; RES-01). Yanıt her durumda aynıdır: adresin listede olup olmadığı ya da bir
// hesaba ait olduğu sızmaz (AZ-04, PRS-01). api tabloyu okuyamaz; tek giriş `identity.join_waitlist` (0052).
// - E-posta hesapla aynı kuralla normalize edilir (NFKC + küçük harf; PRS-01). Şehir düz metindir (WEB-01).
// - Aydınlatma metninin güncel sürümü gösterilmiş olmalıdır; değilse 422 (ACC-06, rıza kaydı sürümle).
// - Pazarlama isteği ayrı ve varsayılan kapalıdır. İstek rıza kaydı değildir: adresin sahibi doğrulanmadan İYS'ye gitmez
//   (denetim D4-04, DAT-01). Kayıtta `marketing_requested_at` olarak durur.
// - Çift onay (sahip kararı 18.12.2026, 0056): istek gelince adrese tek kullanımlık onay bağlantısı gider (256 bit;
//   satırda HMAC'i; 7 gün). Listedeki adrese yeni bağlantı yalnız onaylanmamış istekte ve 24 saatte bir gider
//   (posta kutusu doldurulamaz). E-posta aynı transaction'da kutuya yazılır; HTTP yanıtı gönderimden bağımsızdır.
// - Onay (`confirm`): bağlantı tek kullanımlık; geçerliyse pazarlama rızası yazılır ve İYS kuyruğuna girer. Geçersiz,
//   kullanılmış ya da süresi geçmiş bağlantı aynı 400'ü alır. Sayfa token'ı `#` sonrasından okur ve yalnız tıklamayla
//   gönderir (e-posta tarayıcısının ön yüklemesi onay vermez).
// - Yeni ve listedeki adres aynı biçimde ve en az aynı sürede yanıtlanır (`RESPONSE_FLOOR_MS`): ek yazmaların ve
//   e-postanın süresi yanıttan okunmaz (D4-04, AZ-04).
import { setTimeout as delay } from 'node:timers/promises';
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { normalizeText, type TextRule } from '../../platform/text.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { EmailOutbox } from '../notifications/index.js';
import { LINK_TOKEN_PATTERN, newLinkToken, waitlistConfirmHmac } from './credentials.js';
import { normalizeEmail } from './email.js';

const CITY: TextRule = { pointer: '/city', label: 'Şehir', min: 1, max: 60, multiline: false };
/** Başarılı yanıtın en kısa süresi; veritabanı işi bu sürenin altında kalır. */
export const RESPONSE_FLOOR_MS = 250;
/** Onay bağlantısının geçerlilik süresi (gün; Varsayım). Veritabanı fonksiyonu aynı süreyi kurar (0056). */
export const CONFIRM_VALID_DAYS = 7;

@Injectable()
export class Waitlist {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly emails: EmailOutbox,
  ) {}

  async join(p: Principal, input: Schemas['WaitlistInput']): Promise<void> {
    const started = performance.now();
    const errors: FieldError[] = [];
    const email = normalizeEmail(input.email);
    if (email === undefined) errors.push({ pointer: '/email', code: 'format', detail: 'Geçerli bir e-posta adresi yaz.' });
    const city = normalizeText(input.city, CITY);
    if (!city.ok) errors.push(city.error);
    if (input.privacyNoticeVersion !== this.config.privacyNoticeVersion) {
      errors.push({
        pointer: '/privacyNoticeVersion',
        code: 'invariant',
        detail: 'Aydınlatma metninin güncel sürümü gösterilmedi; sayfayı yenileyip metni yeniden okuyun.',
      });
    }
    if (errors.length > 0 || email === undefined || !city.ok) throw new ProblemException(Problems.validationFailed(errors));
    const source = p.kind === 'user' && p.bearer === true ? 'mobile' : 'web';
    const marketing = input.marketingEmailConsent === true;
    const token = marketing ? newLinkToken() : null;
    const hmac = token === null ? null : waitlistConfirmHmac(this.config.identityPepper, token);
    await this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ send: boolean }>`SELECT identity.join_waitlist(${email}, ${city.value}, ${source},
        ${marketing}, ${this.config.privacyNoticeVersion}, ${hmac}) AS send`.execute(trx);
      if (rows[0]?.send === true && token !== null) {
        await this.emails.enqueueWaitlistConfirmation(trx, { to: email, token, validDays: CONFIRM_VALID_DAYS });
      }
    });
    // Zamanlayıcı kesirli süreyi aşağı yuvarlar ve 1–2 ms erken uyanabilir: taban gerçekten dolana kadar beklenir.
    const left = (): number => RESPONSE_FLOOR_MS - (performance.now() - started);
    for (let wait = left(); wait > 0; wait = left()) await delay(Math.ceil(wait));
  }

  /** E-postadaki onay bağlantısı (0056). Geçersiz bağlantı ile kullanılmış ya da süresi geçmiş bağlantı ayırt edilmez. */
  // Rıza kaydının belge sürümü istek anında formda gösterilen metnin sürümüdür (satırda saklı); onay yalnız adresin
  // sahibini kanıtlar.
  async confirm(p: Principal, input: Schemas['WaitlistConfirmationInput']): Promise<void> {
    if (!LINK_TOKEN_PATTERN.test(input.token)) throw new ProblemException(Problems.waitlistConfirmationInvalid());
    const channel = p.kind === 'user' && p.bearer === true ? 'mobile' : 'web';
    const hmac = waitlistConfirmHmac(this.config.identityPepper, input.token);
    const { rows } = await sql<{ ok: boolean }>`SELECT identity.confirm_waitlist_marketing(${hmac}, ${channel}) AS ok`.execute(
      this.db,
    );
    if (rows[0]?.ok !== true) throw new ProblemException(Problems.waitlistConfirmationInvalid());
  }
}
