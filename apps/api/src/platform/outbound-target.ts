// Dış bağlantı hedefinin tek ayrıştırıcısı (EXT-01, PRS-01) ve partnerin takip parametresi (0075). Saf; yönlendirme
// (`/r/{token}`) ve panel (ADM-05) aynı kuralı kullanır. api-admin istemci modüllerini yüklemediği için platformda durur.
//
// Hedef URL veritabanında zaten kısıtlıdır (yalnız https, kullanıcı bilgisi/port yok, izinli alan adı). Aynı kural WHATWG URL
// ile yeniden denetlenir: kayıt kurcalanmışsa ya da veritabanı kısıtı ile tarayıcının URL'yi okuma biçimi ayrışırsa
// yönlendirme yapılmaz.
const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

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

/**
 * Partnerin takip parametreleri (affiliate kimliği) hedefe yönlendirme anında eklenir (0075); aynı adlı parametre bağlantıda
 * varsa partnerinki geçerlidir. Host, yol ve şema değişmez; izinli alan adı kararı etkilenmez (EXT-01).
 */
export function withTracking(url: URL, trackingQuery: string | null): URL {
  if (trackingQuery === null) return url;
  const out = new URL(url.href);
  for (const [name, value] of new URLSearchParams(trackingQuery)) out.searchParams.set(name, value);
  return out;
}
