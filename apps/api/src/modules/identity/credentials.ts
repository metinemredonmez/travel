// Kimlik modülünün gizli değer yardımcıları. Ham OTP kodu, beta kodu, oturum token'ı ve IP saklanmaz;
// yalnız anahtarlı özetleri (HMAC) ya da SHA-256'sı tutulur (AUT-03, SES-01, 41 §13).
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';

/** Anahtar sürümü; pepper döndürülünce artar ve eski challenge'lar süresi dolana kadar eski sürümle doğrulanır. */
export const PEPPER_VERSION = 1;

/** Tek anahtar, amaç etiketiyle ayrılmış alanlar: bir alandaki özet başka alanda kullanılamaz. */
export function identityHmac(
  pepper: string,
  purpose:
    | 'otp:v1'
    | 'otp-link:v1'
    | 'beta:v1'
    | 'ip:v1'
    | 'email:v1'
    | 'device-link:v1'
    | 'refresh-next:v1'
    | 'waitlist-confirm:v1',
  value: string,
): Buffer {
  return createHmac('sha256', pepper).update(`${purpose}|${value}`).digest();
}

export function otpCodeHmac(pepper: string, challengeId: string, code: string): Buffer {
  return identityHmac(pepper, 'otp:v1', `${challengeId}:${code}`);
}

/** E-postadaki giriş bağlantısı (D2-01): 32 bayt CSPRNG, base64url (43 karakter). Satırda yalnız HMAC'i durur. */
export function newLinkToken(): string {
  return randomBytes(32).toString('base64url');
}

export const LINK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function otpLinkHmac(pepper: string, token: string): Buffer {
  return identityHmac(pepper, 'otp-link:v1', token);
}

/** Bekleme listesi pazarlama onayı bağlantısı (0056, D4-04): giriş bağlantısıyla aynı biçim, ayrı amaç etiketi. */
export function waitlistConfirmHmac(pepper: string, token: string): Buffer {
  return identityHmac(pepper, 'waitlist-confirm:v1', token);
}

export function betaCodeHmac(pepper: string, code: string): Buffer {
  return identityHmac(pepper, 'beta:v1', code);
}

/** 6 haneli, eşit dağılımlı kod (CSPRNG). */
export function newOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

// Crockford base32: karışan harfler (I, L, O, U) yok.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** `BETA-XXXX-XXXX-XXXX-XXXX` (80 bit). Spec deseni: `^[A-Z0-9-]+$`. */
export function newBetaCode(): string {
  const bytes = randomBytes(16);
  const chars = [...bytes].map((b) => ALPHABET[b & 31]).join('');
  return `BETA-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

/** Cihaz bağlama kodu: 8 karakter, aynı alfabe (40 bit, eşit dağılımlı; 256 = 8 × 32). Spec: `^[0-9A-HJKMNP-TV-Z]{8}$`. */
export function newDeviceLinkCode(): string {
  return [...randomBytes(8)].map((b) => ALPHABET[b & 31]).join('');
}

/** Kullanıcının yazdığı kod: büyük harf, boşluk ve tire atılır; alfabe dışı karakter ya da yanlış uzunluk geçersiz. */
export function normalizeDeviceLinkCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(code) ? code : null;
}

/** HMAC(pepper, plan ‖ kod): aynı kod başka planda geçmez (41 §3.2). */
export function deviceLinkCodeHmac(pepper: string, tripId: string, code: string): Buffer {
  return identityHmac(pepper, 'device-link:v1', `${tripId}:${code}`);
}

/** 256 bit oturum token'ı; tarayıcıya ham değer, veritabanına SHA-256'sı gider. */
export function newSessionToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sessionTokenHash(token) };
}

export function sessionTokenHash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

export const SESSION_TOKEN = /^[A-Za-z0-9_-]{43}$/;
