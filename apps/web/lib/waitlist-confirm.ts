// Bekleme listesi pazarlama izni onayı (0056, D4-04; çift onay). E-postadaki `/bekleme/onay#<token>` adresinin parçası.
// Token yalnız `#` sonrasında durur; sayfa onu kendiliğinden göndermez, yalnız kişinin "Onaylıyorum" tıklamasıyla
// `POST /v1/waitlist/marketing-confirmation` çağrılır. Biçim giriş bağlantısıyla aynıdır (256 bit, base64url).

const CONFIRM_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Adresin `#` parçasından token; biçim dışı, boş ya da fazladan karakterli parça null. */
export function confirmToken(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  return CONFIRM_TOKEN.test(raw) ? raw : null;
}

export type ConfirmOutcome = 'confirmed' | 'invalid' | 'rateLimited' | 'retry';

/** API yanıtı → sayfa durumu. Bilinmeyen hata "tekrar dene"dir; hiçbir hata onay sayılmaz. */
export function confirmOutcome(status: number, code: string | undefined): ConfirmOutcome {
  if (status === 204) return 'confirmed';
  if (code === 'rate-limited' || status === 429) return 'rateLimited';
  if (code === 'confirmation-invalid' || status === 400 || status === 422) return 'invalid';
  return 'retry';
}

export const CONFIRM_MESSAGES: Record<Exclude<ConfirmOutcome, 'confirmed'>, string> = {
  invalid: 'Bağlantı geçersiz, süresi geçmiş ya da daha önce kullanılmış. Bekleme listesi formundan yeniden isteyebilirsiniz.',
  rateLimited: 'Çok fazla deneme yapıldı. Bir süre sonra tekrar deneyin.',
  retry: 'Onay tamamlanamadı. Bir süre sonra tekrar deneyin.',
};
