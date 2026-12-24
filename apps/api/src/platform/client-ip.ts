// İstemci adresi (G-101; NET-03, P0). Üretimde api ve api-admin nginx arkasındadır: soketin karşı ucu nginx'tir
// (127.0.0.1) ve adres başına bütün sınırlar (hız sınırı, CAPTCHA bütçesi, giriş denemeleri) tek kovaya düşer. nginx
// istemcinin gönderdiği `X-Forwarded-For`'u atar, yerine bağlantının gerçek adresini (`$remote_addr`) yazar
// (infra/prod/setup.sh). Bu yüzden başlığa YALNIZ bağlantı güvenilen vekillerden birinden geliyorsa ve başlıkta TAM
// OLARAK bir geçerli IP varsa güvenilir; aksi hâlde bağlantı adresi kullanılır.
//
// - `TRUSTED_PROXY_ADDRESSES` (virgüllü IP listesi; varsayılan boş = hiçbir vekile güvenilmez). Geçersiz değerde süreç
//   başlamaz; staging/prod'da boşsa başlangıçta uyarı (durdurma yok).
// - Birden çok değer, geçersiz değer ya da başlık yoksa (güvenilen bağlantıdan): bağlantı adresi; istek bağlamına
//   `forwardedRejected` işareti konur. Başlığın değeri hiçbir yere yazılmaz (LOG-02).
// - Bağlantı adresi listede değilse başlık her zaman yok sayılır (sahte başlıkla sınır atlatılamaz).
// - Uygulamada `req.socket.remoteAddress` yalnız bu dosyada okunur (test/unit/client-ip.unit.test.ts bunu korur).
import { isIP } from 'node:net';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** `clientAddress` ara katmanının çözdüğü adres (yoksa yalnız bağlantı adresi kullanılır). */
      clientAddress?: ClientAddress;
    }
  }
}

export interface ClientAddress {
  /** Soketin karşı ucu (vekil arkasında vekilin adresi). */
  peer: string | undefined;
  /** Güvenilen vekilin bildirdiği tek `X-Forwarded-For` değeri; yoksa undefined. */
  forwarded: string | undefined;
  /** Bağlantı güvenilen vekilden geldi ama başlık yok, birden çok ya da geçersiz değer taşıyor: bağlantı adresi kullanıldı. */
  forwardedRejected: boolean;
}

const NONE: ReadonlySet<string> = new Set();

/** IPv4-mapped IPv6 (`::ffff:1.2.3.4`) adresini IPv4'e indirger. */
export function normalizeIp(ip: string | undefined): string | undefined {
  if (!ip) return undefined;
  return ip.startsWith('::ffff:') && ip.includes('.') ? ip.slice(7) : ip;
}

/** Karşılaştırma ve kayıt biçimi: IPv6 küçük harf, IPv4-mapped (`::FFFF:` dahil) IPv4'e indirgenir. */
function canonical(ip: string): string {
  const lower = ip.toLowerCase();
  return normalizeIp(lower) ?? lower;
}

/**
 * `TRUSTED_PROXY_ADDRESSES`: virgüllü IP listesi (CIDR yok; vekil adresleri tek tek). Boş ya da tanımsız: boş küme.
 * Geçersiz değer varsa süreç başlamaz (değer hata metnine yazılmaz, yalnız sırası).
 */
export function parseTrustedProxies(raw: string | undefined): ReadonlySet<string> {
  const out = new Set<string>();
  const items = (raw ?? '').split(',').map((s) => s.trim());
  if (items.every((s) => s === '')) return out;
  items.forEach((item, i) => {
    if (isIP(item) === 0) throw new Error(`Geçersiz TRUSTED_PROXY_ADDRESSES: ${i + 1}. değer IP adresi değil`);
    out.add(canonical(item));
  });
  return out;
}

/** Saf çözüm (birim testleri ve ara katman için). */
export function resolveClientAddress(
  peerRaw: string | undefined,
  header: string | string[] | undefined,
  trusted: ReadonlySet<string>,
): ClientAddress {
  const peer = normalizeIp(peerRaw);
  if (peer === undefined || !trusted.has(canonical(peer))) return { peer, forwarded: undefined, forwardedRejected: false };
  // Node aynı başlığın tekrarlarını virgülle birleştirir; dizi gelirse de tek değer sayılmaz.
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (raw === undefined) return { peer, forwarded: undefined, forwardedRejected: true };
  const parts = raw.split(',');
  const value = parts.length === 1 ? (parts[0] ?? '').trim() : '';
  // Bölge ekli IPv6 (`fe80::1%eth0`) Node'da geçerli, veritabanının `inet` türünde değil: kabul edilmez.
  if (value === '' || isIP(value) === 0 || value.includes('%')) return { peer, forwarded: undefined, forwardedRejected: true };
  return { peer, forwarded: canonical(value), forwardedRejected: false };
}

/** İstek başına bir kez çözer (api ve api-admin; `requestContext`'ten sonra, rotalardan önce). */
export function clientAddress(trusted: ReadonlySet<string>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    req.clientAddress = resolveClientAddress(req.socket.remoteAddress, req.headers['x-forwarded-for'], trusted);
    next();
  };
}

/** Ara katman yoksa (ör. birim testinde kurulan istek) yalnız bağlantı adresi: hiçbir vekile güvenilmez. */
function addressOf(req: Request): ClientAddress {
  return req.clientAddress ?? resolveClientAddress(req.socket.remoteAddress, undefined, NONE);
}

/** İstemci adresi: güvenilen vekilden gelen tek `X-Forwarded-For` değeri, yoksa bağlantı adresi. */
export function clientIp(req: Request): string | undefined {
  const a = addressOf(req);
  return a.forwarded ?? a.peer;
}

/** İstek bağlamı ve kayıtlar için ayrıntı (peer, forwarded, forwardedRejected). */
export function clientAddressOf(req: Request): ClientAddress {
  return addressOf(req);
}

/**
 * staging/prod'da liste boşsa uyarı (süreç durmaz): nginx arkasında bütün istekler vekilin adresinden gelir ve adres
 * başına sınırlar tek kovaya düşer. Yerel ve CI'da vekil yok, uyarı yok.
 */
export function warnIfNoTrustedProxy(profile: string, trusted: ReadonlySet<string>, service: string): void {
  if ((profile === 'staging' || profile === 'prod') && trusted.size === 0) {
    new Logger('ClientIp').warn({
      event: 'trusted_proxy.missing',
      service,
      msg: 'TRUSTED_PROXY_ADDRESSES boş: X-Forwarded-For kullanılmaz, istemci adresi bağlantı adresidir (vekil arkasında hız sınırları tek kovaya düşer)',
    });
  }
}
