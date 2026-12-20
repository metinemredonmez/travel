'use client';

import { AuthPhotoLayout, Preferences, type Lang, type PhotoName, type VideoName } from '@travel/auth-layout';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import './auth-tokens.css';

const Language = createContext<Lang>('tr');
export function useCopy() {
  const language = useContext(Language);
  return (tr: string, en: string) => language === 'en' ? en : tr;
}

// Tercihler tarayıcıda saklanır. Depolama kapalıysa (gizli pencere, engellenmiş çerezler) sayfa varsayılanla açılır.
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
      const theme = readPref('travel-web.theme');
      setDark(theme ? theme === 'dark' : media.matches);
    };
    sync();
    media.addEventListener('change', sync);
    if (readPref('travel-web.lang') === 'en') setLang('en');
    return () => media.removeEventListener('change', sync);
  }, []);
  const english = lang === 'en';
  const title = titles[page][english ? 1 : 0];
  const onLanguage = () => {
    const next = english ? 'tr' : 'en';
    setLang(next);
    writePref('travel-web.lang', next);
  };
  const onTheme = () => {
    setDark(!dark);
    writePref('travel-web.theme', dark ? 'light' : 'dark');
  };
  return (
    <Language.Provider value={lang}>
      <AuthPhotoLayout
        photo={photo}
        {...(video === undefined ? {} : { video })}
        lang={lang}
        className={dark ? 'tr-auth dark' : 'tr-auth'}
        tools={<Preferences lang={lang} dark={dark} onLanguage={onLanguage} onTheme={onTheme} />}
        brand={<><span className="ap-mark" aria-hidden>b</span>birezerve</>}
      >
        <h1>{title}</h1>
        {page === 'login' && <p className="auth-lead">{english
          ? 'Enter your email to get a six-digit sign-in code. New accounts need an invitation.'
          : 'E-postanı yaz, sana 6 haneli bir giriş kodu gönderelim. Yeni hesap davetle açılır.'}</p>}
        {children}
      </AuthPhotoLayout>
    </Language.Provider>
  );
}
