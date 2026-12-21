'use client';
// Giriş, kayıt, şifremi unuttum ve IdP dönüş ekranlarının ortak çerçevesi: kartlı kalıp (fotoğraf TEK tarafta: geniş
// ekranda solda, dar ekranda üstte; form öbür tarafta bir kartta; sahip isteği, 21.12.2026), marka, tema ve dil
// araçları. Renkler panelle aynı palettir (Gece mavisi; travel.css).
// Sade görünüm (sahip, 20.12.2026): kalın yazı yok; düğme ve alan geniş ekranda 40 px, dar ekranda 44 px.
// Fotoğrafın üstünde yarı saydam bir katmanda uygulamanın ne yaptığını anlatan kısa yazı durur (sahip, 21.12.2026);
// marka kartın başındadır.
import { AuthCardLayout, type PhotoName, Preferences, VIDEOS } from '@travel/auth-layout';
import type { ReactNode } from 'react';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';

export const authButton = 'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-fu-md bg-fu-accent px-4 py-2 text-sm font-normal text-fu-accent-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent disabled:cursor-not-allowed disabled:opacity-60 lg:min-h-10';

/** Her ekranın kendi fotoğrafı var; hepsi sahibin ilettiği fotoğraflardan (21.12.2026). Fotoğraf bir videonun poster
 *  karesiyse geniş ekranda o video oynar. */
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
      title={m.login.photoTitle}
      lead={m.login.photoLead}
      tools={<Preferences lang={lang} onLanguage={() => setLang(lang === 'tr' ? 'en' : 'tr')}
        labels={{ theme: theme === 'dark' ? m.common.themeLight : m.common.themeDark, language: m.common.switchLanguage }}
        dark={theme === 'dark'} onTheme={toggle} />}
      brand={<><span className="ap-mark" aria-hidden>b</span>{m.brand}</>}
    >
      {children}
    </AuthCardLayout>
  );
}
