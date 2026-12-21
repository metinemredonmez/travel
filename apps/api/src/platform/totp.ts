// TOTP (AUT-01): RFC 6238 zaman tabanlı tek kullanımlık kod; HOTP çekirdeği RFC 4226. HMAC-SHA-1, 6 hane, 30 saniye,
// ±1 adım pay. Bu değerler doğrulayıcı uygulamaların ortak varsayılanıdır (`otpauth://` anahtar biçimi); başka
// algoritma ya da hane sayısı birçok uygulamada sessizce yok sayılır.
//
// - Kod yeniden kullanılamaz: doğrulama kabul edilen adımı döndürür, çağıran onu saklar ve bir sonraki doğrulamada
//   `afterStep` ile verir (aynı ya da daha eski adım reddedilir).
// - Karşılaştırma sabit zamanlı; penceredeki bütün adımlar her seferinde hesaplanır.
// - Sır veritabanına AES-256-GCM ile şifreli yazılır (KEY-01): anahtar, sürecin ana sırrından HKDF-SHA-256 ve ayrı bir
//   etiketle türetilir; şifreli metin sahibinin kimliğine bağlıdır (AAD), başka bir satıra taşınamaz.
// - Sır ve kod hiçbir kayda yazılmaz.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
/** Kabul edilen saat kayması: bir adım geri, bir adım ileri. */
export const TOTP_WINDOW = 1;
/** RFC 4226 §4: paylaşılan sır en az 128 bit, önerilen 160 bit. */
export const TOTP_SECRET_BYTES = 20;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32, dolgusuz (doğrulayıcı uygulamaların beklediği biçim). */
export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Boşluk, tire, küçük harf ve dolgu kabul edilir; alfabe dışı karakter hata verir. */
export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const index = ALPHABET.indexOf(ch);
    if (index < 0) throw new RangeError('base32 dışı karakter');
    value = ((value << 5) | index) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): Buffer {
  return randomBytes(TOTP_SECRET_BYTES);
}

/** RFC 4226 §5.3: sayaç 8 bayt büyük uçlu, dinamik kırpma, 10^hane mod. */
export function hotp(secret: Buffer, counter: number, digits: number = TOTP_DIGITS): string {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new RangeError('geçersiz sayaç');
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(message).digest();
  const offset = (mac[mac.length - 1] as number) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export function totpStep(nowMs: number, periodSeconds: number = TOTP_PERIOD_SECONDS): number {
  return Math.floor(nowMs / 1000 / periodSeconds);
}

export interface TotpVerifyOptions {
  nowMs?: number;
  /** Daha önce kabul edilen son adım: bu adım ve öncesi reddedilir (kod yeniden kullanılamaz). */
  afterStep?: number | null;
  digits?: number;
  periodSeconds?: number;
  window?: number;
}

/** Kod penceredeki bir adımla eşleşirse o adımı, eşleşmezse null döndürür. */
export function verifyTotp(secret: Buffer, code: string, options: TotpVerifyOptions = {}): number | null {
  const digits = options.digits ?? TOTP_DIGITS;
  const window = options.window ?? TOTP_WINDOW;
  const current = totpStep(options.nowMs ?? Date.now(), options.periodSeconds ?? TOTP_PERIOD_SECONDS);
  const given = Buffer.from(code, 'utf8');
  let matched: number | null = null;
  // Erken çıkış yok: her adım hesaplanır ve karşılaştırılır.
  for (let step = current - window; step <= current + window; step += 1) {
    if (step < 0) continue;
    const expected = Buffer.from(hotp(secret, step, digits), 'utf8');
    const same = given.length === expected.length && timingSafeEqual(given, expected);
    const fresh = options.afterStep === undefined || options.afterStep === null || step > options.afterStep;
    if (same && fresh && matched === null) matched = step;
  }
  return matched;
}

/** Doğrulayıcı uygulamaya elle ya da QR ile verilen adres (Key Uri Format). */
export function otpauthUri(input: { issuer: string; account: string; secret: Buffer }): string {
  const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.account)}`;
  const query = new URLSearchParams({
    secret: base32Encode(input.secret),
    issuer: input.issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

const SEAL_VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Ana sırdan, etikete özgü 256 bit anahtar (HKDF-SHA-256). Etiket değişirse anahtar değişir. */
export function deriveSealKey(master: string, label: string): Buffer {
  if (master.length < 32) throw new RangeError('ana sır çok kısa');
  return Buffer.from(hkdfSync('sha256', Buffer.from(master, 'utf8'), Buffer.alloc(0), Buffer.from(label, 'utf8'), 32));
}

/** `sürüm (1) | IV (12) | etiket (16) | şifreli metin`. `owner` (ör. hesap kimliği) AAD'dir. */
export function sealSecret(key: Buffer, owner: string, secret: Buffer): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(owner, 'utf8'));
  const body = Buffer.concat([cipher.update(secret), cipher.final()]);
  return Buffer.concat([Buffer.from([SEAL_VERSION]), iv, cipher.getAuthTag(), body]);
}

/** Bozuk, başka sahibe ait ya da başka anahtarla şifrelenmiş veri için null (hata ayrıntısı verilmez). */
export function openSecret(key: Buffer, owner: string, sealed: Buffer): Buffer | null {
  if (sealed.length <= 1 + IV_BYTES + TAG_BYTES || sealed[0] !== SEAL_VERSION) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 1 + IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(owner, 'utf8'));
    decipher.setAuthTag(sealed.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(sealed.subarray(1 + IV_BYTES + TAG_BYTES)), decipher.final()]);
  } catch {
    return null;
  }
}
