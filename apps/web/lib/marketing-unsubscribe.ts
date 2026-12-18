// Pazarlama e-postasından çıkma sayfası yardımcıları (0058; ACC-06 AC3). E-postadaki `/eposta/cik#<token>` adresinin
// parçası. Token yalnız `#` sonrasında durur; sayfa onu kendiliğinden göndermez, yalnız kişinin tıklamasıyla
// `POST /v1/marketing-unsubscribe/<token>` çağrılır. Biçim: 256 bit, base64url (43 karakter).

const UNSUBSCRIBE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Adresin `#` parçasından token; biçim dışı, boş ya da fazladan karakterli parça null. */
export function unsubscribeToken(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  return UNSUBSCRIBE_TOKEN.test(raw) ? raw : null;
}

export type UnsubscribeOutcome = 'done' | 'invalid' | 'rateLimited' | 'retry';

/** API yanıtı → sayfa durumu. Bilinmeyen hata "tekrar dene"dir; hiçbir hata ret sayılmaz. */
export function unsubscribeOutcome(status: number, code: string | undefined): UnsubscribeOutcome {
  if (status === 204) return 'done';
  if (code === 'rate-limited' || status === 429) return 'rateLimited';
  if (code === 'unsubscribe-invalid' || status === 400) return 'invalid';
  return 'retry';
}

export const UNSUBSCRIBE_MESSAGES: Record<Exclude<UnsubscribeOutcome, 'done'>, string> = {
  invalid:
    'Bağlantı geçersiz ya da süresi geçmiş. Hesabınız varsa ayarlardan, yoksa İYS (iys.org.tr) üzerinden ret bildirebilirsiniz.',
  rateLimited: 'Çok fazla deneme yapıldı. Bir süre sonra tekrar deneyin.',
  retry: 'Ret kaydedilemedi. Bir süre sonra tekrar deneyin.',
};
