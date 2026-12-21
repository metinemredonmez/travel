'use client';
// Giriş, kayıt, şifremi unuttum ve IdP dönüş ekranlarının ortak çerçevesi: kartlı kalıp (fotoğraf TEK tarafta ve o
// yarıyı tam kaplar: geniş ekranda solda, dar ekranda üstte; form öbür tarafta renkli bir kartta; sahip isteği,
// 21.12.2026), marka, tema ve dil araçları. Renkler panelle aynı palettir (airbnb yönetim paleti; travel.css).
// Sade görünüm: kalın yazı yok; düğme ve alan geniş ekranda 40 px, dar ekranda 44 px. Marka yalnız "birezerve".
// Fotoğraf tarafında sahibin üç fotoğrafı yavaşça birbirine geçer; her birinin üstünde uygulamanın ne yaptığını
// anlatan kısa, kutusuz bir yazı belirir (sahip, 21.12.2026). Sayfanın kendi fotoğrafı ilk sıradadır.
import { AuthCardLayout, type PhotoName, Preferences, VIDEOS } from '@travel/auth-layout';
import type { ReactNode } from 'react';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';

export const authButton = 'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-fu-md bg-fu-accent px-4 py-2 text-sm font-normal text-fu-accent-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent disabled:cursor-not-allowed disabled:opacity-60 lg:min-h-10';

/** Sahibin 21.12.2026'da ilettiği üç fotoğraf; her ekran kendi fotoğrafıyla başlar, sonra öbürleri geçer. */
const COLLECTION: readonly PhotoName[] = ['kapida-bavul', 'sade-yemek-odasi', 'sade-masa'];
export function AuthFrame({ children, photo = 'kapida-bavul' }: { children: ReactNode; photo?: PhotoName }) {
  const { m, lang, setLang } = useI18n();
  const { theme, toggle } = useTheme();
  const video = Object.values(VIDEOS).find((v) => v.poster === photo)?.name;
  return (
    <AuthCardLayout
      photo={photo}
      {...(video === undefined ? {} : { video })}
      lang={lang}
      className="tr-auth"
      photos={COLLECTION}
      captions={m.login.photoSlides}
      motionLabels={{ pause: m.login.photoPause, play: m.login.photoPlay }}
      tools={<Preferences lang={lang} onLanguage={() => setLang(lang === 'tr' ? 'en' : 'tr')}
        labels={{ theme: theme === 'dark' ? m.common.themeLight : m.common.themeDark, language: m.common.switchLanguage }}
        dark={theme === 'dark'} onTheme={toggle} />}
      brand={<><span className="ap-mark" aria-hidden>b</span>{m.brand}</>}
    >
      {children}
    </AuthCardLayout>
  );
}
