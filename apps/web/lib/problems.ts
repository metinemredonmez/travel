// Sunucu hatasının ekrandaki karşılığı. İstemci yalnız `code` alanına göre ayrılır (43-api §5); doğrulama hatasında
// sunucunun alan açıklaması gösterilir. Düz metin olarak basılır.
import type { Problem } from './api.ts';

const TEXT: Record<string, string> = {
  offline: 'Bağlantı kurulamadı. İnternetini kontrol edip yeniden dene.',
  unauthenticated: 'Bunun için giriş yapman gerekiyor.',
  forbidden: 'Bu işlem için yetkin yok.',
  'reauth-required': 'Bu işlem için önce e-postana gelen kodu yazman gerekiyor.',
  'otp-invalid': 'Kod uymadı. E-postadaki son kodu yazdığından emin ol ya da yeni kod iste.',
  'account-pending-deletion': 'Hesabın silinmek üzere. Devam etmek için Hesabım sayfasından silmeyi geri al.',
  'not-found': 'Aradığın kayıt bulunamadı ya da süresi doldu.',
  'csrf-failed': 'Oturumun doğrulanamadı. Sayfayı yenileyip yeniden dene.',
  'captcha-required': 'Çok fazla deneme yapıldı. Bir süre sonra yeniden dene.',
  'resource-limit-reached': 'Kayıt sınırına ulaştın. Yeni kayıt için birini sil.',
  'version-conflict': 'Bu kayıt başka biri tarafından değiştirildi. Sayfayı yenileyip yeniden dene.',
  'invalid-state': 'Bu işlem şu anki durumda yapılamıyor. Sayfayı yenileyip yeniden dene.',
  'internal-error': 'Bir sorun oluştu. Biraz sonra yeniden dene.',
  'service-unavailable': 'Servis şu anda yanıt vermiyor. Biraz sonra yeniden dene.',
};

export function problemText(problem: Problem, retryAfter: number | null = null): string {
  const field = problem.errors?.[0]?.detail;
  if (field) return field;
  if (problem.code === 'rate-limited') {
    if (retryAfter === null) return 'Çok sık denedin. Biraz sonra yeniden dene.';
    return retryAfter < 90 ? `Çok sık denedin. ${retryAfter} saniye sonra yeniden dene.` : `Çok sık denedin. ${Math.ceil(retryAfter / 60)} dakika sonra yeniden dene.`;
  }
  return TEXT[problem.code ?? ''] ?? 'Bir sorun oluştu. Biraz sonra yeniden dene.';
}
