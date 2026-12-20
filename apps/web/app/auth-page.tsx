'use client';

import { AuthPhotoLayout, Preferences, usePalette, type Lang, type PhotoName, type VideoName } from '@travel/auth-layout';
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
} as const;

export function AuthPage({ photo, video, page, children }: {
  photo: PhotoName;
  video?: VideoName;
  page: keyof typeof titles;
  children: ReactNode;
}) {
  const [lang, setLang] = useState<Lang>('tr');
  const [dark, setDark] = useState(false);
  const selection = usePalette('web');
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
        palette={selection.palette}
        tools={<Preferences platform="web" lang={lang} dark={dark} onLanguage={onLanguage} onTheme={onTheme} {...selection} />}
        brand={<><span className="ap-mark" aria-hidden>b</span>birezerve</>}
        title={english ? 'A weekend in nature' : 'Doğada bir hafta sonu'}
        lead={english ? 'New accounts require an invitation during the closed beta.' : 'Kapalı betada yeni hesaplar davetle açılır.'}
      >
        <h1>{title}</h1>
        {page === 'login' && <p className="auth-lead">{english
          ? 'Enter your email to get a six-digit sign-in code.'
          : 'E-postanı yaz, sana 6 haneli bir giriş kodu gönderelim.'}</p>}
        {children}
      </AuthPhotoLayout>
    </Language.Provider>
  );
}
