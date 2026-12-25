// Girişten sonra dönülecek sayfa (G-52). Yalnız bu sitenin kendi yolu kabul edilir: açık yönlendirme yok (EXT).
const BASE = 'https://site.invalid';

/** Geçersiz, başka siteye giden ya da giriş sayfasının kendisi olan değer yok sayılır. */
export function safeNext(value: string | null | undefined): string | null {
  if (!value || value.length > 512 || !value.startsWith('/')) return null;
  // Tarayıcılar `/\` ve `/\t/` gibi yazımları `//` sayar.
  // eslint-disable-next-line no-control-regex -- amaç denetim karakterlerini yakalamak
  if (/[\\\u0000-\u0020\u007f]/.test(value) || value.startsWith('//')) return null;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE || url.pathname.startsWith('//')) return null;
  if (/^\/(giris|isletme\/giris|v1|r|og)(\/|$)/.test(url.pathname)) return null;
  return `${url.pathname}${url.search}`;
}

/** İşletme paneli kendi giriş sayfasını kullanır (Karar 34); hesap aynıdır. */
export const businessLoginHref = (path: string): string => {
  const next = safeNext(path);
  return next === null || next === '/isletme' ? '/isletme/giris' : `/isletme/giris?next=${encodeURIComponent(next)}`;
};

/** Girişten sonra açılacak yol: adresteki `next`, yoksa işletme girişinde panelin kendisi. */
export const afterLogin = (at: { pathname: string; search: string }): string | null =>
  safeNext(new URLSearchParams(at.search).get('next')) ?? (at.pathname.startsWith('/isletme/') ? '/isletme' : null);

export const loginHref = (path: string): string => {
  const next = safeNext(path);
  return next === null || next === '/' ? '/giris' : `/giris?next=${encodeURIComponent(next)}`;
};
