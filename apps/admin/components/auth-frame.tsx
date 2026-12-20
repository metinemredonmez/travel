'use client';
// Giriş, kayıt, şifremi unuttum ve IdP dönüş ekranlarının ortak çerçevesi: fotoğraflı kalıp, marka, palet/tema/dil
// araçları. Palet seçimi yalnız giriş ekranlarını boyar; panelin içi kendi belirteçlerini (travel.css) kullanır.
import { AuthPhotoLayout, Preferences, usePalette } from '@travel/auth-layout';
import type { ReactNode } from 'react';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';

export const authButton = 'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-fu-lg bg-fu-accent px-4 py-2 text-base font-semibold text-fu-accent-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent disabled:cursor-not-allowed disabled:opacity-60';

export function AuthFrame({ children }: { children: ReactNode }) {
  const { m, lang, setLang } = useI18n();
  const { theme, toggle } = useTheme();
  const selection = usePalette('admin');
  return (
    <AuthPhotoLayout
      photo="sisli-gol"
      video="sisli-gol"
      lang={lang}
      className="tr-auth"
      palette={selection.palette}
      tools={<Preferences platform="admin" lang={lang} onLanguage={() => setLang(lang === 'tr' ? 'en' : 'tr')}
        labels={{ palette: m.login.palette, theme: theme === 'dark' ? m.common.themeLight : m.common.themeDark, language: m.common.switchLanguage }}
        dark={theme === 'dark'} onTheme={toggle} {...selection} />}
      brand={<><span className="ap-mark" aria-hidden>b</span>{m.brand}</>}
      title={m.login.panelTitle}
      lead={m.login.panelLead}
    >
      {children}
    </AuthPhotoLayout>
  );
}
