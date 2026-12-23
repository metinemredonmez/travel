'use client';

import { AuthPhotoLayout, Preferences, type Lang, type PhotoName, type VideoName } from '@travel/auth-layout';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import './auth-tokens.css';

const THEME_KEY = 'travel-web.theme';

const Language = createContext<Lang>('tr');
export function useCopy() {
  const language = useContext(Language);
  return (tr: string, en: string) => language === 'en' ? en : tr;
}

// Tercihler tarayıcıda saklanır. Depolama kapalıysa (gizli pencere, engellenmiş çerezler) sayfa varsayılanla açılır.
// Tema <html data-theme> üstündedir: kayıtlı seçimi sayfa çizilmeden önce public/theme.js yazar; seçim yoksa CSS
// işletim sistemini izler (globals.css). Böylece koyu temada açık sayfa bir an bile görünmez.
function readPref(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writePref(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* Tercih bu sayfada kalır. */ }
}

const titles = {
  login: ['Giriş yap veya kaydol', 'Sign in or sign up'],
  link: ['Giriş bağlantısı', 'Sign-in link'],
  confirm: ['Kampanya e-postası izni', 'Confirm marketing emails'],
  unsubscribe: ['Kampanya e-postalarından çık', 'Unsubscribe from marketing emails'],
  privacy: ['Gizlilik', 'Privacy'],
  terms: ['Hizmet sözleşmesi', 'Terms of service'],
} as const;

export function AuthPage({ photo, video, page, children }: {
  photo: PhotoName;
  video?: VideoName;
  page: keyof typeof titles;
  children: ReactNode;
}) {
  const [lang, setLang] = useState<Lang>('tr');
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => {
      const theme = document.documentElement.dataset.theme;
      setDark(theme ? theme === 'dark' : media.matches);
    };
    sync();
    media.addEventListener('change', sync);
    if (readPref('travel-web.lang') === 'en') setLang('en');
    return () => media.removeEventListener('change', sync);
  }, []);
  const english = lang === 'en';
  const title = titles[page][english ? 1 : 0];
  // İngilizcede belgenin dili ve sekme başlığı da İngilizce (WCAG 3.1.1, 2.4.2); sunucu Türkçe gönderir. Next başlığı
  // sayfa açıldıktan sonra yeniden yazabildiği için değişiklik izlenir; Türkçeye dönünce ya da sayfadan ayrılırken
  // Next'in son yazdığı başlık geri gelir.
  useEffect(() => {
    if (!english) return;
    const mine = `${titles[page][1]} — birezerve`;
    let original = document.title;
    const apply = () => {
      if (document.title === mine) return;
      original = document.title;
      document.title = mine;
    };
    apply();
    const watch = new MutationObserver(apply);
    watch.observe(document.head, { childList: true, subtree: true, characterData: true });
    document.documentElement.lang = 'en';
    return () => {
      watch.disconnect();
      if (document.title === mine) document.title = original;
      document.documentElement.lang = 'tr';
    };
  }, [english, page]);
  const onLanguage = () => {
    const next = english ? 'tr' : 'en';
    setLang(next);
    writePref('travel-web.lang', next);
  };
  const onTheme = () => {
    const next = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    setDark(!dark);
    writePref(THEME_KEY, next);
  };
  return (
    <Language.Provider value={lang}>
      <AuthPhotoLayout
        photo={photo}
        {...(video === undefined ? {} : { video })}
        lang={lang}
        className="tr-auth"
        tools={<Preferences lang={lang} dark={dark} onLanguage={onLanguage} onTheme={onTheme} />}
        brand={<><span className="ap-mark" aria-hidden>b</span>birezerve</>}
      >
        <h1>{title}</h1>
        {children}
      </AuthPhotoLayout>
    </Language.Provider>
  );
}
