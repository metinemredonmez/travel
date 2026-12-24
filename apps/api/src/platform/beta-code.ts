// Kapalı beta davet kodu (ACC-03; AUT-03, KEY-01). Tek kaynak: api kodu harcar, panel ve worker kod üretir.
// - 80 bit rastgele; ham kod saklanmaz, yalnız anahtarlı özeti ve ilk dört karakteri (listede tanımak için) tutulur.
// - `beta:v1` özeti yalnız api'nin sırrıyla kurulur (sunucu komutu). Panel ve worker o sırrı bilmez: onların kodu e-posta adres
//   özeti anahtarından ayrı amaç etiketiyle kurulan `beta:v2` özetini taşır (0079).
import { createHmac, randomBytes } from 'node:crypto';

// Crockford base32: karışan harfler (I, L, O, U) yok.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export interface BetaCode {
  code: string;
  prefix: string;
}

/** `BETA-XXXX-XXXX-XXXX-XXXX`. Spec deseni: `^[A-Z0-9-]+$`. */
export function newBetaCode(): BetaCode {
  const chars = [...randomBytes(16)].map((b) => ALPHABET[b & 31]).join('');
  return { code: `BETA-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`, prefix: chars.slice(0, 4) };
}

/** `key`: `EMAIL_ADDRESS_HMAC_KEY` (api, worker ve panelde ortak). */
export function betaCodeHmacV2(key: string, code: string): Buffer {
  return createHmac('sha256', key).update(`beta:v2|${code}`).digest();
}
