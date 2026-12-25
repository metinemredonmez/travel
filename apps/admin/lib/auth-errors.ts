// Kayıt, şifre yenileme ve doğrulama formlarının saf yardımcıları (ADM-14): sunucunun alan hatalarını (JSON Pointer +
// kod) kullanıcı metnine çevirir ve e-posta bağlantısındaki token'ın biçimini denetler. Sunucunun Türkçe `detail`
// metni gösterilmez (dil ve ton panelin kendi metinlerinden gelir). Yanıt güvenilmez girdidir: biçimi tutmayan öğe atlanır.
import type { Messages } from './i18n';

export function fieldErrorText(pointer: string, code: string, m: Messages): string {
  const L = m.login;
  if (code === 'required') return L.fieldRequired;
  if (pointer === '/username') return L.usernameFormat;
  if (pointer === '/email') return code === 'email-domain' ? L.emailDomain : L.emailInvalid;
  if (pointer === '/name') return L.nameFormat;
  if (pointer === '/identifier') return L.identifierMissing;
  if (pointer === '/password') {
    if (code === 'too-short' || code === 'min_length') return L.passwordShort;
    if (code === 'too-long' || code === 'max_length') return L.passwordLong;
    if (code === 'common') return L.passwordCommon;
    if (code === 'context') return L.passwordContext;
    if (code === 'mismatch') return L.verifyMismatch;
  }
  return L.fieldInvalid;
}

/** `errors[]` → alan → metin (her alanın ilk hatası); geçerli öğe yoksa null. */
export function fieldErrorsFromList(raw: unknown, m: Messages): Record<string, string> | null {
  if (!Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { pointer, code } = item as { pointer?: unknown; code?: unknown };
    if (typeof pointer !== 'string' || typeof code !== 'string') continue;
    out[pointer] ??= fieldErrorText(pointer, code, m);
  }
  return Object.keys(out).length === 0 ? null : out;
}

/**
 * Şirket hesabı düğmesi (Karar 30 ve 39): yalnız kurumsal kimlik sağlayıcı bağlı kurulumda. Panel bu bilgisayarda
 * çalışırken bağlı olan deneme kimlik sağlayıcısıdır; giriş ekranında görünmez (sahip, 21.12.2026).
 */
export const showCompanyLogin = (methods: { sso: boolean } | null, hostname: string) =>
  methods?.sso === true && !/^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(hostname);

/** E-postadaki bağlantının token'ı: 43 karakter base64url (256 bit). */
export const isLinkToken = (v: string) => /^[A-Za-z0-9_-]{43}$/.test(v);
