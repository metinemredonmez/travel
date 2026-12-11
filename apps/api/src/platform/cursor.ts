// İmleç tabanlı sayfalama (43-api §Sayfalama; PRD Ek A.8). İmleç opaktır, sunucu tarafında HMAC ile
// imzalanır ve üretildiği sorgunun parametrelerine bağlıdır: başka sorguda ya da değiştirilmiş imleç 422 alır.
// İmleç yalnız sıralama anahtarını taşır; yetki ya da filtre bilgisi taşımaz (filtre her istekte yeniden uygulanır).
import { createHmac, timingSafeEqual } from 'node:crypto';

const VERSION = 1;
const MAC_BYTES = 16;
const MAX_LENGTH = 512;

export class CursorCodec {
  private readonly key: string;

  constructor(key: string) {
    this.key = key;
  }

  /**
   * @param scope Uç adı (ör. `listPlaces`); başka uca ait imleç kabul edilmez.
   * @param binding Sorgu parametrelerinin kanonik metni (sıralanmış, `limit` hariç).
   */
  encode(scope: string, binding: string, keys: readonly (string | number)[]): string {
    const body = Buffer.from(JSON.stringify({ v: VERSION, k: keys })).toString('base64url');
    const cursor = `${body}.${this.mac(scope, binding, body).toString('base64url')}`;
    if (cursor.length > MAX_LENGTH) throw new Error('İmleç en fazla 512 karakter olabilir');
    return cursor;
  }

  /** Geçersiz, değiştirilmiş ya da başka sorguya ait imleçte `null`. */
  decode(scope: string, binding: string, cursor: string): (string | number)[] | null {
    if (cursor.length > MAX_LENGTH) return null;
    const parts = cursor.split('.');
    if (parts.length !== 2) return null;
    const [body, mac] = parts as [string, string];
    if (!/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(mac)) return null;
    const given = Buffer.from(mac, 'base64url');
    const expected = this.mac(scope, binding, body);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { v, k } = parsed as { v?: unknown; k?: unknown };
    if (v !== VERSION || !Array.isArray(k)) return null;
    if (!k.every((x) => typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x)))) return null;
    return k as (string | number)[];
  }

  private mac(scope: string, binding: string, body: string): Buffer {
    // Ayırıcı içeren değerler başka bir bağlamla çakışamasın: alanlar uzunluk önekiyle birleştirilir.
    const input = [scope, binding, body].map((x) => `${x.length}:${x}`).join('|');
    return createHmac('sha256', this.key).update(`travel.cursor.v1|${input}`).digest().subarray(0, MAC_BYTES);
  }
}
