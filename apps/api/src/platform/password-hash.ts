// Şifre özeti (PWD-04): Argon2id, Node'un yerleşik `crypto.argon2` işleviyle (Node 26; ek bağımlılık yok).
//
// - Maliyet: güvenlik kataloğu PWD-04 kartındaki OWASP tabanı (Argon2id, m = 19 MiB, t = 2, p = 1). Geliştirme
//   makinesinde tek özet yaklaşık 18 ms sürdü (Node 26.15.0, 21.12.2026); üretim sunucusunda ölçülmedi (Doğrulanacak).
// - Biçim: PHC metni `$argon2id$v=19$m=…,t=…,p=…$<tuz>$<özet>`; maliyet metnin içindedir. Maliyet sürümü
//   (`PASSWORD_COST_VERSION`) değişince eski özetler başarılı girişte yeniden hesaplanır (`needsRehash`).
// - Karşılaştırma sabit zamanlı. Hesap yoksa aynı maliyetle sahte doğrulama yapılır: yanıt süresi hesabın varlığını
//   ele vermez (AUT-02).
// - Kapasite (RES-01): özet bellek ve iş parçacığı tüketir; eşzamanlı hesap ve bekleyen istek sayısı sınırlıdır.
//   Sınır dolunca `PasswordHashBusyError`; çağıran 503 döner (sessizce atlanmaz).
// - Girdi: Unicode NFKC ile normalleştirilir (aynı şifre her klavyede aynı özeti verir), en çok 256 bayt. Şifre hiçbir
//   kayda yazılmaz.
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

export interface Argon2Cost {
  /** KiB. */
  memory: number;
  passes: number;
  parallelism: number;
}

/** Maliyet sürümü: değeri değiştiren her güncellemede artar; belgeler ve kanıt bu sürüme atıf yapar. */
export const PASSWORD_COST_VERSION = 1;
export const PASSWORD_COST: Argon2Cost = { memory: 19_456, passes: 2, parallelism: 1 };
export const PASSWORD_MAX_BYTES = 256;

const SALT_BYTES = 16;
const TAG_BYTES = 32;
const PHC = /^\$argon2id\$v=19\$m=(\d{4,8}),t=(\d{1,3}),p=(\d{1,3})\$([A-Za-z0-9+/]{22,86})\$([A-Za-z0-9+/]{43,86})$/;
// Saklanan özetin parametreleri de sınırlı: bozuk ya da kötü niyetli bir satır süreci belleğe boğamaz.
const MAX_MEMORY = 262_144;
const MAX_PASSES = 10;
const MAX_PARALLELISM = 4;

export class PasswordHashBusyError extends Error {
  constructor() {
    super('password hashing capacity exhausted');
    this.name = 'PasswordHashBusyError';
  }
}

export function normalizePassword(password: string): string {
  return password.normalize('NFKC');
}

const b64 = (buf: Buffer): string => buf.toString('base64').replace(/=+$/, '');

interface Parsed {
  cost: Argon2Cost;
  salt: Buffer;
  tag: Buffer;
}

function parse(phc: string): Parsed | null {
  const m = PHC.exec(phc);
  if (!m) return null;
  const cost = { memory: Number(m[1]), passes: Number(m[2]), parallelism: Number(m[3]) };
  if (cost.memory > MAX_MEMORY || cost.passes < 1 || cost.passes > MAX_PASSES || cost.parallelism < 1 || cost.parallelism > MAX_PARALLELISM) {
    return null;
  }
  // RFC 9106: bellek en az 8 × p KiB.
  if (cost.memory < 8 * cost.parallelism) return null;
  const salt = Buffer.from(m[4] as string, 'base64');
  const tag = Buffer.from(m[5] as string, 'base64');
  if (salt.length < SALT_BYTES || tag.length < TAG_BYTES) return null;
  return { cost, salt, tag };
}

function derive(message: Buffer, salt: Buffer, cost: Argon2Cost, tagLength: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      { message, nonce: salt, parallelism: cost.parallelism, tagLength, memory: cost.memory, passes: cost.passes },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

/** Saklanan özet güncel maliyetle mi üretilmiş? Okunamayan özet de yenilenmeli sayılır. */
export function needsRehash(phc: string, cost: Argon2Cost = PASSWORD_COST): boolean {
  const p = parse(phc);
  if (!p) return true;
  return (
    p.cost.memory !== cost.memory ||
    p.cost.passes !== cost.passes ||
    p.cost.parallelism !== cost.parallelism ||
    p.salt.length !== SALT_BYTES ||
    p.tag.length !== TAG_BYTES
  );
}

export interface PasswordVerdict {
  ok: boolean;
  /** Yalnız `ok` iken anlamlı: özet güncel maliyetle yeniden hesaplanmalı. */
  needsRehash: boolean;
}

export interface PasswordHasherOptions {
  cost?: Argon2Cost;
  /** Aynı anda hesaplanan özet sayısı (her biri `memory` KiB ve bir iş parçacığı). */
  maxConcurrent?: number;
  /** Sırada bekleyebilecek istek sayısı; aşılırsa `PasswordHashBusyError`. */
  maxQueued?: number;
}

export class PasswordHasher {
  private readonly cost: Argon2Cost;
  private readonly maxConcurrent: number;
  private readonly maxQueued: number;
  private active = 0;
  private readonly waiters: Array<() => void> = [];
  /** Hesap yokken kullanılan sahte tuz ve özet; süreç başına rastgele, hiçbir şifreyle eşleşmez. */
  private readonly dummySalt = randomBytes(SALT_BYTES);
  private readonly dummyTag = randomBytes(TAG_BYTES);

  constructor(options: PasswordHasherOptions = {}) {
    this.cost = options.cost ?? PASSWORD_COST;
    // libuv iş parçacığı havuzu varsayılan 4: yarısı dosya ve DNS işlerine kalır.
    this.maxConcurrent = options.maxConcurrent ?? 2;
    this.maxQueued = options.maxQueued ?? 16;
    if (this.maxConcurrent < 1 || this.maxQueued < 0) throw new RangeError('geçersiz özet kapasitesi');
  }

  /** Yeni özet (PHC metni). Boş ya da 256 bayttan uzun girdi reddedilir; politika ayrıca `password-policy.ts`'te. */
  async hash(password: string): Promise<string> {
    const message = Buffer.from(normalizePassword(password), 'utf8');
    if (message.length < 1 || message.length > PASSWORD_MAX_BYTES) throw new RangeError('şifre uzunluğu sınır dışı');
    const salt = randomBytes(SALT_BYTES);
    const tag = await this.limited(() => derive(message, salt, this.cost, TAG_BYTES));
    return `$argon2id$v=19$m=${this.cost.memory},t=${this.cost.passes},p=${this.cost.parallelism}$${b64(salt)}$${b64(tag)}`;
  }

  /**
   * Şifreyi saklanan özetle karşılaştırır. `stored` null ise (hesap yok, devre dışı, özet okunamıyor) aynı maliyetle
   * sahte hesap yapılır ve sonuç her zaman olumsuzdur.
   */
  async verify(password: string, stored: string | null): Promise<PasswordVerdict> {
    const raw = Buffer.from(normalizePassword(password), 'utf8');
    const tooLong = raw.length < 1 || raw.length > PASSWORD_MAX_BYTES;
    // Sınır dışı girdi de aynı işi yapar (süre farkı olmasın); sonuç olumsuzdur.
    const message = tooLong ? raw.subarray(0, PASSWORD_MAX_BYTES) : raw;
    const parsed = stored === null ? null : parse(stored);
    if (parsed === null || tooLong) {
      const tag = await this.limited(() => derive(message.length > 0 ? message : Buffer.from([0]), this.dummySalt, this.cost, TAG_BYTES));
      timingSafeEqual(tag, this.dummyTag);
      return { ok: false, needsRehash: false };
    }
    const tag = await this.limited(() => derive(message, parsed.salt, parsed.cost, parsed.tag.length));
    const ok = tag.length === parsed.tag.length && timingSafeEqual(tag, parsed.tag);
    return { ok, needsRehash: ok && needsRehash(stored as string, this.cost) };
  }

  private async limited<T>(work: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      if (this.waiters.length >= this.maxQueued) throw new PasswordHashBusyError();
      // Sıra devredilir: uyanan istek, bitenin yerini alır (`active` değişmez).
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    } else {
      this.active += 1;
    }
    try {
      return await work();
    } finally {
      const next = this.waiters.shift();
      if (next) next();
      else this.active -= 1;
    }
  }
}
