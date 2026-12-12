// İç dosya: yönlendirme hedefi politikası ve WhatsApp hazır mesajı (EXT-01, PLC-03 AC2). Saf.
//
// Hedef URL veritabanında zaten kısıtlıdır (yalnız https, kullanıcı bilgisi/port yok, izinli alan adı). Yönlendirme
// anında aynı kural tek ayrıştırıcıyla (WHATWG URL) yeniden denetlenir: kayıt kurcalanmışsa ya da veritabanı
// kısıtı ile tarayıcının URL'yi okuma biçimi ayrışırsa yönlendirme yapılmaz (EXT-01 "tek ayrıştırıcı").
import type { Prefill } from './redirect-token.js';

const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const WHATSAPP_RE = /^\/[1-9][0-9]{7,14}$/;

export type TargetDecision = { ok: true; url: URL } | { ok: false; reason: string };

/**
 * Kayıtlı hedefi izinli alan adına karşı denetler. `allowedDomain` kaydın bağlı olduğu alan adıdır; hedef ya
 * kendisi ya da alt alan adı olmalıdır. IP adresi, port, kullanıcı bilgisi ve https dışı şema reddedilir.
 */
export function checkTarget(raw: string, allowedDomain: string): TargetDecision {
  if (raw.length > 2048 || /[\s\\]/.test(raw)) return { ok: false, reason: 'characters' };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'unparsable' };
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  if (url.username !== '' || url.password !== '') return { ok: false, reason: 'userinfo' };
  if (url.port !== '') return { ok: false, reason: 'port' };
  const host = url.hostname;
  if (!HOST_RE.test(host)) return { ok: false, reason: 'host' };
  // Ayrıştırıcının gördüğü host, kayıttaki metnin host'uyla aynı olmalı (ayrıştırıcı farkı; PRS-01).
  const declared = /^https:\/\/([^/?#]+)/i.exec(raw)?.[1]?.toLowerCase();
  if (declared !== host) return { ok: false, reason: 'host-mismatch' };
  if (!HOST_RE.test(allowedDomain)) return { ok: false, reason: 'allowed-domain' };
  if (host !== allowedDomain && !host.endsWith(`.${allowedDomain}`)) return { ok: false, reason: 'domain' };
  return { ok: true, url };
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

function trDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * WhatsApp hazır mesajı (PLC-03 AC1–AC2). Yalnız tesis adı ve tarih, gece, kişi, evcil hayvan bilgisi girer;
 * kullanıcının adı ya da iletişim bilgisi için alan yoktur. Metni kullanıcı WhatsApp'ta göndermeden önce görür.
 */
export function whatsappMessage(placeName: string, prefill: Prefill): string {
  const name = placeName.replace(/[\r\n]+/g, ' ').trim();
  const lines = [`Merhaba, ${name} için müsaitlik ve fiyat bilgisi almak istiyorum.`];
  if (prefill.stay) {
    const { checkIn, nights } = prefill.stay;
    lines.push(`Tarih: ${trDate(checkIn)} – ${trDate(addDays(checkIn, nights))} (${nights} gece)`);
  }
  if (prefill.guests !== undefined) lines.push(`Kişi sayısı: ${prefill.guests}`);
  if (prefill.pets !== undefined) lines.push(`Evcil hayvan: ${prefill.pets ? 'var' : 'yok'}`);
  return lines.join('\n');
}

/**
 * Hazır mesajlı WhatsApp hedefi: kayıttaki `https://wa.me/<numara>` adresine yalnız `text` parametresi eklenir.
 * Kayıt bu biçimde değilse `null` (veritabanı kısıtı da aynı biçimi zorlar).
 */
export function whatsappTarget(url: URL, placeName: string, prefill: Prefill): URL | null {
  if (url.hostname !== 'wa.me' || !WHATSAPP_RE.test(url.pathname) || url.search !== '' || url.hash !== '') return null;
  const out = new URL(url.href);
  out.searchParams.set('text', whatsappMessage(placeName, prefill));
  return out;
}
