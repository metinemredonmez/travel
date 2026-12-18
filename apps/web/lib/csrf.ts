// İmzalı çift gönderim CSRF değeri (WEB-03; 43-api §3). Oturum çerezi HttpOnly'dir; JS yalnız `__Host-csrf` değerini
// okur ve oturumlu durum değiştiren isteğe `x-csrf-token` olarak ekler. Oturum yoksa değer de yoktur.
const NAME = '__Host-csrf=';

export function csrfFromCookie(cookie: string): string | undefined {
  const value = cookie
    .split(/;\s*/)
    .find((c) => c.startsWith(NAME))
    ?.slice(NAME.length);
  return value === undefined || value === '' ? undefined : value;
}
