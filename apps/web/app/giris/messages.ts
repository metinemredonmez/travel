// Giriş adımlarının hata metinleri (TR ve EN). İstemci `code` alanına göre ayrılır (43-api §5); alan hatasında sunucunun
// kendi açıklaması gösterilir.
import type { useCopy } from '../auth-page';
import type { Problem } from '../../lib/login-form';

const TR: Record<string, string> = {
  'otp-invalid': 'Kod uymadı. E-postadaki son kodu yazdığından emin ol. Beş yanlış denemeden ya da 10 dakikadan sonra kod geçersiz olur; o zaman yeni kod iste.',
  'login-invalid': 'E-posta ya da şifre yanlış. Şifre belirlemediysen e-posta koduyla gir.',
  'captcha-required': 'Çok fazla deneme yapıldı. Bir süre sonra yeniden dene.',
  'rate-limited': 'Çok fazla deneme. Bir süre sonra yeniden dene ya da e-posta koduyla gir.',
  'beta-invite-required': 'Kapalı beta süresince yeni hesap için davet kodu gerekir.',
  'beta-invite-wrong': 'Bu davet kodu geçerli değil. Yazımını kontrol et; süresi dolmuş ya da kullanılmış da olabilir.',
  'csrf-failed': 'Oturum doğrulanamadı. Sayfayı yenileyip yeniden dene.',
  'oidc-failed': 'Giriş tamamlanamadı. Baştan dene ya da e-posta koduyla gir.',
  'not-found': 'Bu giriş yolu şu anda kapalı. E-posta koduyla girebilirsin.',
  'service-unavailable': 'Şu anda çok yoğunuz. Birkaç saniye sonra yeniden dene.',
  offline: 'Bağlantı kurulamadı. İnternetini kontrol edip yeniden dene.',
};

const EN: Record<string, string> = {
  'otp-invalid': 'That code did not match. Use the latest code in your email. A code stops working after five wrong tries or 10 minutes; then request a new one.',
  'login-invalid': 'Wrong email or password. If you have not set a password, sign in with an email code.',
  'captcha-required': 'Too many attempts. Try again later.',
  'rate-limited': 'Too many attempts. Try again later or sign in with an email code.',
  'beta-invite-required': 'New accounts require an invitation code during the closed beta.',
  'beta-invite-wrong': 'That invitation code is not valid. Check the spelling; it may also have expired or been used.',
  'csrf-failed': 'Session verification failed. Refresh and try again.',
  'oidc-failed': 'Sign-in was not completed. Start again or use an email code.',
  'not-found': 'This sign-in method is closed right now. You can use an email code.',
  'service-unavailable': 'We are very busy right now. Try again in a few seconds.',
  offline: 'Could not connect. Check your internet connection and try again.',
};

export function loginMessage(problem: Problem, t: ReturnType<typeof useCopy>): string {
  const field = problem.errors?.[0];
  if (field) return t(field.detail, 'Please check the information you entered.');
  return t(TR[problem.code ?? ''] ?? 'Beklenmeyen bir hata oluştu.', EN[problem.code ?? ''] ?? 'Something went wrong. Please try again.');
}
