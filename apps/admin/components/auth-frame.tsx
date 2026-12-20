'use client';
// Giriş, kayıt, şifremi unuttum ve IdP dönüş ekranlarının ortak çerçevesi: kartlı kalıp (ortada kart, geniş ekranda
// iki yanında birer fotoğraf; sahip isteği, 20.12.2026), marka, tema ve dil araçları. Renkler panelle aynı palettir
// (Gece mavisi; travel.css).
// Sade görünüm (sahip, 20.12.2026): kalın yazı yok; düğme ve alan geniş ekranda 40 px, dar ekranda 44 px.
// Fotoğrafların üstünde yazı yok; marka kartın başında durur.
import { AuthCardLayout, type PhotoName, Preferences, VIDEOS } from '@travel/auth-layout';
import type { ReactNode } from 'react';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';

export const authButton = 'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-fu-md bg-fu-accent px-4 py-2 text-sm font-normal text-fu-accent-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent disabled:cursor-not-allowed disabled:opacity-60 lg:min-h-10';

/** Her ekranın kendi fotoğraf çifti var: soldaki ve sağdaki (sahip kararı, 20.12.2026). Soldaki fotoğraf bir videonun
 *  poster karesiyse geniş ekranda o video oynar (giriş: sisli göl). */
export function AuthFrame({ children, photos = ['sisli-gol', 'kiyi-kampi'] }: {
  children: ReactNode;
  photos?: readonly [PhotoName, PhotoName];
}) {
  const { m, lang, setLang } = useI18n();
  const { theme, toggle } = useTheme();
  const [photo, photoEnd] = photos;
  const video = Object.values(VIDEOS).find((v) => v.poster === photo)?.name;
  return (
    <AuthCardLayout
      photo={photo}
      photoEnd={photoEnd}
      {...(video === undefined ? {} : { video })}
      lang={lang}
      className="tr-auth"
      tools={<Preferences lang={lang} onLanguage={() => setLang(lang === 'tr' ? 'en' : 'tr')}
        labels={{ theme: theme === 'dark' ? m.common.themeLight : m.common.themeDark, language: m.common.switchLanguage }}
        dark={theme === 'dark'} onTheme={toggle} />}
      brand={<><span className="ap-mark" aria-hidden>b</span>{m.brand}</>}
    >
      {children}
    </AuthCardLayout>
  );
}
