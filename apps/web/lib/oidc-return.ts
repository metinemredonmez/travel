// Google ve Apple'dan dönüş (ACC-02; TOK-03, WEB-04). Sağlayıcı `/giris/oidc/{sağlayıcı}` adresine döner: Google GET ile,
// Apple siteler arası POST ile. Sunucu yolu yalnız `code` ve `state` değerini kısa ömürlü bir çereze yazar ve temiz adrese
// yönlendirir: değerler adres çubuğunda ve geçmişte kalmaz. Sayfa çerezi bir kez okur, siler ve `/v1/auth/oidc/.../callback`
// ucuna aynı siteden gönderir. Yetkiyi API verir: girişim çerezi ve `state` tutmazsa oturum açılmaz.
export const RETURN_COOKIE = '__Host-oidc-return';
export const PENDING_KEY = 'travel-web.oidc';
export const RETURN_SECONDS = 120;
/** Apple'ın form gövdesi (ad ve e-posta da taşır; okunmaz). */
export const MAX_BODY = 16_384;

const PROVIDERS = ['google', 'apple'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const isProvider = (v: unknown): v is Provider => PROVIDERS.includes(v as Provider);

export interface OidcReturn { provider: Provider; code: string; state: string }
/** Dönüş okunamadı ya da kişi sağlayıcıda vazgeçti. */
export interface OidcCancelled { provider: Provider; cancelled: true }

/** Sınırlar API'nin gövde şemasıyla aynı (43-openapi OidcCallbackInput). */
export function readReturn(provider: string, params: URLSearchParams): OidcReturn | OidcCancelled | null {
  if (!isProvider(provider)) return null;
  const [code, state] = [params.get('code'), params.get('state')];
  if (params.has('error') || code === null || state === null) return { provider, cancelled: true };
  if (code.length < 1 || code.length > 2048 || state.length < 16 || state.length > 256) return { provider, cancelled: true };
  return { provider, code, state };
}

const toBase64Url = (text: string): string =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const encodeReturn = (value: OidcReturn | OidcCancelled): string => toBase64Url(JSON.stringify(value));

export function decodeReturn(raw: string | undefined): OidcReturn | OidcCancelled | null {
  if (raw === undefined || !/^[A-Za-z0-9_-]{1,4000}$/.test(raw)) return null;
  try {
    const bytes = Uint8Array.from(atob(raw.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const v = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (!isProvider(v['provider'])) return null;
    if (v['cancelled'] === true) return { provider: v['provider'], cancelled: true };
    return typeof v['code'] === 'string' && typeof v['state'] === 'string' ? { provider: v['provider'], code: v['code'], state: v['state'] } : null;
  } catch {
    return null;
  }
}

export function returnCookie(cookies: string): string | undefined {
  const found = cookies.split('; ').find((c) => c.startsWith(`${RETURN_COOKIE}=`));
  return found?.slice(RETURN_COOKIE.length + 1);
}

/** Başlatırken sekmede saklanan girişim; başka sekmeden ya da sağlayıcıdan dönüş eşleşmezse kullanılmaz. */
export interface Pending { attemptId: string; provider: Provider; next: string | null }

export function readPending(raw: string | null): Pending | null {
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (typeof v['attemptId'] !== 'string' || !/^[0-9a-f-]{36}$/.test(v['attemptId']) || !isProvider(v['provider'])) return null;
    return { attemptId: v['attemptId'], provider: v['provider'], next: typeof v['next'] === 'string' ? v['next'] : null };
  } catch {
    return null;
  }
}
