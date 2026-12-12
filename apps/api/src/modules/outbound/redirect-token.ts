// İç dosya: `/r/{token}` yönlendirme token'ı (OUT-02 AC1, EXT-01). Saf; veritabanı ve HTTP bilmez.
//
// Token hedef URL taşımaz; yalnız kayıtlı bağlantının kimliğini, tıklamanın geldiği yüzeyi ve isteğe bağlı
// WhatsApp hazır mesaj bilgisini (tarih, gece, kişi, evcil hayvan; PLC-03 AC2) imzalı biçimde taşır.
// Hedef her zaman veritabanındaki kayıttan okunur; kurcalanmış token MAC denetiminde düşer.
//
// Biçim: base64url(gövde) + "." + base64url(MAC). MAC = HMAC-SHA256(anahtar, amaç etiketi ‖ gövde) ilk 16 bayt.
// Gövde (ikili, sabit düzen; ayrıştırıcı farkı yok — PRS-01):
//   [0]      sürüm (1)
//   [1..16]  bağlantı kimliği (UUID, 16 bayt)
//   [17]     yüzey kodu
//   [18]     bayraklar: bit0 tarih, bit1 kişi, bit2 evcil hayvan bilinir, bit3 evcil hayvan var; diğer bitler 0
//   tarih varsa: 2 bayt giriş günü (2020-01-01'den gün, big-endian) + 1 bayt gece (1..60)
//   kişi varsa:  1 bayt kişi sayısı (1..50)
// Fazla ya da eksik bayt, tanımsız bayrak ve sınır dışı değer geçersizdir.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SURFACES = ['plan_card', 'plan_detail', 'place_page', 'trip_decision', 'share_page'] as const;
export type Surface = (typeof SURFACES)[number];

/** WhatsApp hazır mesajının girdileri. Ad, telefon ya da e-posta alanı yoktur (PLC-03 AC2). */
export interface Prefill {
  /** Giriş tarihi (YYYY-MM-DD) ve gece sayısı. */
  stay?: { checkIn: string; nights: number };
  guests?: number;
  pets?: boolean;
}

export interface RedirectClaims {
  linkId: string;
  surface: Surface;
  prefill: Prefill;
}

const VERSION = 1;
const PURPOSE = 'travel/outbound-redirect/v1';
const MAC_BYTES = 16;
const EPOCH_MS = Date.UTC(2020, 0, 1);
const DAY_MS = 86_400_000;
export const MAX_NIGHTS = 60;
export const MAX_GUESTS = 50;
const TOKEN_RE = /^[A-Za-z0-9_-]{24,60}\.[A-Za-z0-9_-]{22}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const F_STAY = 1;
const F_GUESTS = 2;
const F_PETS_KNOWN = 4;
const F_PETS = 8;

function dayNumber(date: string): number | null {
  const m = DATE_RE.exec(date);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Takvimde olmayan gün (31 Şubat) geri dönüşte farklı tarih verir.
  if (new Date(ms).toISOString().slice(0, 10) !== date) return null;
  const day = (ms - EPOCH_MS) / DAY_MS;
  return day >= 0 && day <= 0xffff ? day : null;
}

function dateOf(day: number): string {
  return new Date(EPOCH_MS + day * DAY_MS).toISOString().slice(0, 10);
}

export class RedirectTokenCodec {
  private readonly key: Buffer;

  constructor(key: string) {
    if (key.length < 32) throw new Error('Yönlendirme anahtarı en az 32 karakter olmalı');
    this.key = Buffer.from(key, 'utf8');
  }

  encode(claims: RedirectClaims): string {
    if (!UUID_RE.test(claims.linkId)) throw new Error('Geçersiz bağlantı kimliği');
    const surface = SURFACES.indexOf(claims.surface);
    if (surface < 0) throw new Error('Geçersiz yüzey');
    const { stay, guests, pets } = claims.prefill;
    let flags = 0;
    const tail: number[] = [];
    if (stay !== undefined) {
      const day = dayNumber(stay.checkIn);
      if (day === null || !Number.isInteger(stay.nights) || stay.nights < 1 || stay.nights > MAX_NIGHTS) {
        throw new Error('Geçersiz konaklama tarihi');
      }
      flags |= F_STAY;
      tail.push(day >> 8, day & 0xff, stay.nights);
    }
    if (guests !== undefined) {
      if (!Number.isInteger(guests) || guests < 1 || guests > MAX_GUESTS) throw new Error('Geçersiz kişi sayısı');
      flags |= F_GUESTS;
      tail.push(guests);
    }
    if (pets !== undefined) flags |= F_PETS_KNOWN | (pets ? F_PETS : 0);
    const body = Buffer.concat([
      Buffer.from([VERSION]),
      Buffer.from(claims.linkId.replaceAll('-', ''), 'hex'),
      Buffer.from([surface, flags, ...tail]),
    ]);
    return `${body.toString('base64url')}.${this.mac(body).toString('base64url')}`;
  }

  /** Geçersiz, kurcalanmış ya da tanımsız biçimdeki token için `null`; neden ayırt edilmez (404 tek yanıt). */
  decode(token: string): RedirectClaims | null {
    if (!TOKEN_RE.test(token)) return null;
    const [bodyPart, macPart] = token.split('.') as [string, string];
    const body = Buffer.from(bodyPart, 'base64url');
    const mac = Buffer.from(macPart, 'base64url');
    // base64url'in kanonik olmayan yazımı (son karakterdeki artık bitler) aynı baytlara çözülebilir; tek yazım kabul.
    if (body.toString('base64url') !== bodyPart || mac.length !== MAC_BYTES || mac.toString('base64url') !== macPart) {
      return null;
    }
    if (!timingSafeEqual(mac, this.mac(body))) return null;
    return parseBody(body);
  }

  private mac(body: Buffer): Buffer {
    return createHmac('sha256', this.key).update(PURPOSE).update('\0').update(body).digest().subarray(0, MAC_BYTES);
  }
}

function parseBody(body: Buffer): RedirectClaims | null {
  if (body.length < 19 || body[0] !== VERSION) return null;
  const hex = body.subarray(1, 17).toString('hex');
  const linkId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const surface = SURFACES[body[17] as number];
  const flags = body[18] as number;
  if (surface === undefined || (flags & ~0x0f) !== 0) return null;
  if ((flags & F_PETS) !== 0 && (flags & F_PETS_KNOWN) === 0) return null;
  let at = 19;
  const prefill: Prefill = {};
  if ((flags & F_STAY) !== 0) {
    if (body.length < at + 3) return null;
    const day = ((body[at] as number) << 8) | (body[at + 1] as number);
    const nights = body[at + 2] as number;
    if (nights < 1 || nights > MAX_NIGHTS) return null;
    prefill.stay = { checkIn: dateOf(day), nights };
    at += 3;
  }
  if ((flags & F_GUESTS) !== 0) {
    if (body.length < at + 1) return null;
    const guests = body[at] as number;
    if (guests < 1 || guests > MAX_GUESTS) return null;
    prefill.guests = guests;
    at += 1;
  }
  if ((flags & F_PETS_KNOWN) !== 0) prefill.pets = (flags & F_PETS) !== 0;
  if (at !== body.length) return null;
  return { linkId, surface, prefill };
}
