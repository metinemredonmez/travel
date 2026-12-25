// Hesap sayfasının saf kuralları (ACC-05…07, LED-04; U-26).
import type { Schemas } from '@travel/contract';

export const METHOD_LABELS: Record<Schemas['User']['authMethods'][number], string> = {
  email_otp: 'E-posta kodu', password: 'Şifre', google: 'Google', apple: 'Apple',
};

/** Yazılırken konan boşluk ve küçük harf sunucuya gitmez. */
export const cleanIban = (text: string): string => text.replace(/[\s-]/g, '').toUpperCase();

/**
 * TR IBAN biçimi ve kontrol basamağı (mod 97). Sunucu da denetler; burada, yanlış yazan kişi boşuna doğrulama kodu istemesin
 * diye önceden bakılır.
 */
export function ibanLooksRight(iban: string): boolean {
  if (!/^TR\d{7}0[0-9A-Z]{16}$/.test(iban)) return false;
  // İlk dört karakter sona alınır, harfler sayıya çevrilir (A = 10 … Z = 35).
  const digits = `${iban.slice(4)}${iban.slice(0, 4)}`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  return [...digits].reduce((rest, d) => (rest * 10 + Number(d)) % 97, 0) === 1;
}

/**
 * Analitik izni sorulsun mu: yalnız girişli kişiye, izin vermemişse ve bu tarayıcıda daha önce yanıtlamadıysa. Girişsiz
 * ziyaretçide izin isteyen çerez ya da kayıt yoktur, bu yüzden ona sorulmaz (ACC-06 AC2).
 */
export const CONSENT_KEY = 'travel-web.consent';
export const asksConsent = (user: Pick<Schemas['User'], 'id' | 'status' | 'consents'> | null, answered: string | null): boolean =>
  user !== null && user.status === 'active' && !user.consents.analytics && answered !== user.id;
