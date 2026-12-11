// İmzalı çift gönderim CSRF token'ı (WEB-03; 40 §8.4, 43-api §3).
// Değer = rastgele.HMAC(anahtar, oturum kimliği ‖ rastgele). Sunucu bir şey saklamaz; token yalnız kendi
// oturumunda geçerlidir. Başlık ve çerez aynı olmalı ve imza oturuma bağlı doğrulanmalı.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const CSRF_COOKIE = '__Host-csrf';
export const CSRF_HEADER = 'x-csrf-token';

function sign(key: string, sessionId: string, nonce: string): string {
  return createHmac('sha256', key).update(`csrf|${sessionId}|${nonce}`).digest('base64url');
}

export function issueCsrfToken(key: string, sessionId: string): string {
  const nonce = randomBytes(18).toString('base64url');
  return `${nonce}.${sign(key, sessionId, nonce)}`;
}

export function verifyCsrfToken(key: string, sessionId: string, token: string | undefined): boolean {
  if (token === undefined || token.length > 256) return false;
  const [nonce, mac, extra] = token.split('.');
  if (!nonce || !mac || extra !== undefined) return false;
  const expected = Buffer.from(sign(key, sessionId, nonce));
  const given = Buffer.from(mac);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
