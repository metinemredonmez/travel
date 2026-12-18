// Giriş bağlantısı (D2-01, D3-01; AUT-02, MAIL-01). E-postadaki `/giris/baglanti#<token>` adresinin parçası.
// Token yalnız `#` sonrasında durur: sunucuya, vekile ve e-posta tarayıcılarının ön yüklemesine gitmez. Sayfa
// tokeni kendiliğinden göndermez; yalnız kişinin "Giriş yap" tıklamasıyla `POST /v1/auth/otp/link` çağrılır.

export const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Adresin `#` parçasından token; biçim dışı, boş ya da fazladan karakterli parça null. */
export function linkToken(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  return LINK_TOKEN.test(raw) ? raw : null;
}

export type LinkOutcome = 'signedIn' | 'invalid' | 'betaRequired' | 'rateLimited' | 'retry';

/** API yanıtı → sayfa durumu. Bilinmeyen hata "tekrar dene"dir; hiçbir hata oturum açılmış sayılmaz. */
export function linkOutcome(status: number, code: string | undefined): LinkOutcome {
  if (status === 200) return 'signedIn';
  if (code === 'beta-invite-required') return 'betaRequired';
  if (code === 'rate-limited' || code === 'captcha-required' || status === 429) return 'rateLimited';
  if (code === 'otp-invalid' || status === 400 || status === 422) return 'invalid';
  return 'retry';
}

export const LINK_MESSAGES: Record<Exclude<LinkOutcome, 'signedIn'>, string> = {
  invalid: 'Bağlantı geçersiz, süresi geçmiş ya da daha önce kullanılmış. Giriş sayfasından yeni kod isteyin.',
  betaRequired: 'Kapalı beta süresince yeni hesap için davet kodu gerekir.',
  rateLimited: 'Çok fazla deneme yapıldı. Bir süre sonra tekrar deneyin.',
  retry: 'Giriş tamamlanamadı. Bir süre sonra tekrar deneyin.',
};
