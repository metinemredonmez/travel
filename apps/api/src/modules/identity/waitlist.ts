// Kapalı beta bekleme listesi (operationId joinWaitlist; ACC-03 AC3, ACC-06). Kimlik gerekmez; hız sınıfı `waitlist`
// (saatte 5, sayaç deposu yoksa kapalı; RES-01). Yanıt her durumda aynıdır: adresin listede olup olmadığı ya da bir
// hesaba ait olduğu sızmaz (AZ-04, PRS-01). api tabloyu okuyamaz; tek giriş `identity.join_waitlist` (0052).
// - E-posta hesapla aynı kuralla normalize edilir (NFKC + küçük harf; PRS-01). Şehir düz metindir (WEB-01).
// - Aydınlatma metninin güncel sürümü gösterilmiş olmalıdır; değilse 422 (ACC-06, rıza kaydı sürümle).
// - Pazarlama isteği ayrı ve varsayılan kapalıdır. İstek rıza kaydı değildir: adresin sahibi doğrulanmadan İYS'ye gitmez
//   (denetim D4-04, DAT-01). Kayıtta `marketing_requested_at` olarak durur; rıza kaydını doğrulama adımı yazar.
// - Yeni ve listedeki adres aynı biçimde ve en az aynı sürede yanıtlanır (`RESPONSE_FLOOR_MS`): ek yazmaların süresi
//   yanıttan okunmaz (D4-04, AZ-04).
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
import { normalizeEmail } from './email.js';

const CITY: TextRule = { pointer: '/city', label: 'Şehir', min: 1, max: 60, multiline: false };
/** Başarılı yanıtın en kısa süresi; veritabanı işi bu sürenin altında kalır. */
export const RESPONSE_FLOOR_MS = 250;

@Injectable()
export class Waitlist {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  async join(p: Principal, input: Schemas['WaitlistInput']): Promise<void> {
    const started = performance.now();
    const errors: FieldError[] = [];
    const email = normalizeEmail(input.email);
    if (email === undefined) errors.push({ pointer: '/email', code: 'format', detail: 'Geçerli bir e-posta adresi yazın.' });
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
    await sql`SELECT identity.join_waitlist(${email}, ${city.value}, ${source}, ${input.marketingEmailConsent === true},
      ${this.config.privacyNoticeVersion})`.execute(this.db);
    const wait = RESPONSE_FLOOR_MS - (performance.now() - started);
    if (wait > 0) await delay(wait);
  }
}
