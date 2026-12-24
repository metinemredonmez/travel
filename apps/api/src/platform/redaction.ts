// Denetim kaydı ve log için maskeleme (41 §14.2, 40 §14.8; LOG-02). Maskeleme yazmadan önce yapılır;
// veritabanına maskesiz veri girmez. Anahtar normalizasyonu ve "her derinlikte tarama" yaklaşımı
// yoga/src/utils/sensitiveData.ts'ten uyarlandı; kurallar travel'ın veri modeline göre yazıldı.
import { createHash } from 'node:crypto';

export const REDACTED = '[REDACTED]';
const MAX_DEPTH = 8;

/** "bank_details", "bankDetails" ve "Bank-Details" aynı anahtardır. */
const keyForm = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/g, '');

// Değeri hiç yazılmaz.
const NEVER = new Set(
  [
    'password', 'passwordHash', 'secret', 'token', 'accessToken', 'refreshToken', 'idToken', 'apiKey',
    'authorization', 'cookie', 'setCookie', 'code', 'otp', 'otpCode', 'captchaToken', 'hash', 'tokenHash',
    'codeHash', 'phone', 'phoneNumber', 'taxId', 'tckn', 'inviteToken', 'sessionId', 'sid',
  ].map(keyForm),
);
const IBAN = new Set(['iban', 'payoutIban'].map(keyForm));
const EMAIL = new Set(['email', 'emailAddress', 'contactEmail', 'billingEmail'].map(keyForm));
const NAME = new Set(['displayName', 'holderName', 'accountHolderName', 'ownerName', 'legalName', 'fullName'].map(keyForm));
const COORD = new Set(['lat', 'lon', 'lng', 'latitude', 'longitude', 'location', 'geom', 'coordinates', 'point'].map(keyForm));
const FREE_TEXT = new Set(['description', 'note', 'notes', 'comment', 'body', 'message', 'freeText', 'text'].map(keyForm));

const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const TR_IBAN_IN_TEXT = /TR(?:[\s.-]{0,3}\d){22,30}/gi;
const JWT_IN_TEXT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g;
// Uluslararası biçim (`+90 …`), Türkiye cep ve alan kodlu sabit hat. Uzun sayının ortasındaki parça telefon sayılmaz.
// 0073 `platform.scrub_reason` aynı deseni kullanır.
const PHONE_IN_TEXT =
  /(?<![\w-])(?:\+\d(?:[ ().-]{0,2}\d){7,14}|(?:90[ .-]?)?(?:0[ ]?)?\(?5\d{2}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2}|0[ ]?\(?[2-4]\d{2}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2})(?![\w-])/g;
const LONG_SECRET_IN_TEXT = /\b[A-Za-z0-9_-]{32,}\b/g;

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return REDACTED;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  if (dot < 1) return REDACTED;
  return `${local[0]}***@${domain[0]}***${domain.slice(dot)}`;
}

function maskIban(value: unknown): string {
  const digits = typeof value === 'string' ? value.replace(/\s/g, '') : '';
  return digits.length >= 4 ? `****${digits.slice(-4)}` : REDACTED;
}

function maskName(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? `${[...value][0]}***` : REDACTED;
}

function summarizeText(value: unknown): unknown {
  if (typeof value !== 'string') return REDACTED;
  return { length: [...value].length, sha256: createHash('sha256').update(value, 'utf8').digest('hex') };
}

/** Serbest metindeki e-posta, TR IBAN, JWT ve uzun gizli değer biçimlerini temizler. */
export function scrubText(text: string): string {
  return text
    .replace(JWT_IN_TEXT, REDACTED)
    .replace(TR_IBAN_IN_TEXT, REDACTED)
    .replace(EMAIL_IN_TEXT, (m) => maskEmail(m))
    .replace(LONG_SECRET_IN_TEXT, (m) => (/^[0-9a-f-]{36}$/i.test(m) ? m : REDACTED));
}

/** Denetim kaydı ve log değerleri: `scrubText` kurallarına telefon numarası eklenir (LOG-02). */
export function scrubPersonal(text: string): string {
  return scrubText(text).replace(PHONE_IN_TEXT, REDACTED);
}

function maskValue(key: string | undefined, value: unknown, depth: number): unknown {
  if (key !== undefined) {
    const form = keyForm(key);
    if (NEVER.has(form)) return REDACTED;
    if (IBAN.has(form)) return maskIban(value);
    if (EMAIL.has(form)) return typeof value === 'string' ? maskEmail(value) : REDACTED;
    if (NAME.has(form)) return maskName(value);
    if (COORD.has(form)) return '[COORDINATE]';
    if (FREE_TEXT.has(form)) return summarizeText(value);
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return scrubPersonal(value);
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return '[TRUNCATED]';
  if (Array.isArray(value)) return value.map((v) => maskValue(undefined, v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = maskValue(k, v, depth + 1);
    return out;
  }
  return REDACTED;
}

/** Nesneyi her derinlikte maskeler. Girdi değiştirilmez. */
export function mask<T>(value: T): unknown {
  return maskValue(undefined, value, 0);
}
