// İç dosya: WhatsApp hazır mesajı (PLC-03 AC2). Saf. Hedef adresin denetimi platform/outbound-target.ts'te.
import type { Prefill } from './redirect-token.js';

const WHATSAPP_RE = /^\/[1-9][0-9]{7,14}$/;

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
