// Kimlik modülünün gizli değer yardımcıları. Ham OTP kodu, beta kodu, oturum token'ı ve IP saklanmaz;
// yalnız anahtarlı özetleri (HMAC) ya da SHA-256'sı tutulur (AUT-03, SES-01, 41 §13).
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';

/** Anahtar sürümü; pepper döndürülünce artar ve eski challenge'lar süresi dolana kadar eski sürümle doğrulanır. */
export const PEPPER_VERSION = 1;

/** Tek anahtar, amaç etiketiyle ayrılmış alanlar: bir alandaki özet başka alanda kullanılamaz. */
export function identityHmac(pepper: string, purpose: 'otp:v1' | 'beta:v1' | 'ip:v1' | 'email:v1', value: string): Buffer {
  return createHmac('sha256', pepper).update(`${purpose}|${value}`).digest();
}

export function otpCodeHmac(pepper: string, challengeId: string, code: string): Buffer {
  return identityHmac(pepper, 'otp:v1', `${challengeId}:${code}`);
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

/** 256 bit oturum token'ı; tarayıcıya ham değer, veritabanına SHA-256'sı gider. */
export function newSessionToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sessionTokenHash(token) };
}

export function sessionTokenHash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

export const SESSION_TOKEN = /^[A-Za-z0-9_-]{43}$/;
