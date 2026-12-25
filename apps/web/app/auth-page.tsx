'use client';

import { AuthCardLayout, Preferences, type Lang, type PhotoName, type VideoName } from '@travel/auth-layout';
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
  business: ['İşletme girişi', 'Business sign-in'],
  link: ['Giriş bağlantısı', 'Sign-in link'],
  oidc: ['Giriş tamamlanıyor', 'Completing sign-in'],
  confirm: ['Kampanya e-postası izni', 'Confirm marketing emails'],
  unsubscribe: ['Kampanya e-postalarından çık', 'Unsubscribe from marketing emails'],
  privacy: ['Gizlilik', 'Privacy'],
  notice: ['Aydınlatma metni', 'Privacy notice'],
  cookies: ['Çerezler', 'Cookies'],
  terms: ['Hizmet sözleşmesi', 'Terms of service'],
  contact: ['İletişim', 'Contact'],
} as const;

// Giriş sayfasında sahibin üç fotoğrafı yavaşça birbirine geçer; her birinin üstünde sitenin bugün gerçekten yaptığı
// işi anlatan kısa bir yazı var. Öbür sayfalarda yalnız sayfanın kendi fotoğrafı durur, üstünde yazı yoktur.
const LOGIN_PHOTOS: readonly PhotoName[] = ['kapida-bavul', 'sade-yemek-odasi', 'sade-masa'];
const LOGIN_CAPTIONS: Record<Lang, { title: string; lead: string }[]> = {
  tr: [
    { title: 'Hafta sonu planların tek yerde', lead: 'Kamp, bungalov ve aktiviteler doğrulanmış veriyle bir arada.' },
    { title: 'Yola çıkmadan önce bak', lead: 'Tesis bilgisinin ne zaman doğrulandığı sayfasında yazar.' },
    { title: 'Rezervasyon tesisin kendi kanalından', lead: 'Bu sitede ödeme alınmaz.' },
  ],
  en: [
    { title: 'Your weekend plans in one place', lead: 'Camps, bungalows and activities, together with verified data.' },
    { title: 'Check before you set off', lead: 'Each place shows when its details were last verified.' },
    { title: 'Book through the place itself', lead: 'This site takes no payments.' },
  ],
};
/** İşletme girişi: panelin bugün gerçekten yaptığı işler (docs/58 §1). */
const BUSINESS_CAPTIONS: Record<Lang, { title: string; lead: string }[]> = {
  tr: [
    { title: 'Tesisini kendin yönet', lead: 'Başvurunu gönder, belgeni yükle, sonucu buradan izle.' },
    { title: 'Bilgiler doğrulanmış kalır', lead: 'Her değişiklik yayımlanmadan önce ekibimizin onayından geçer.' },
    { title: 'Başvuru ücretsiz', lead: 'Senden e-postayla şifre, kod ya da belge istemeyiz.' },
  ],
  en: [
    { title: 'Manage your own place', lead: 'Apply, upload your document and follow the result here.' },
    { title: 'Details stay verified', lead: 'Our team approves every change before it is published.' },
    { title: 'Applying is free', lead: 'We never ask for a password, code or document by email.' },
  ],
};
const MOTION: Record<Lang, { pause: string; play: string }> = {
  tr: { pause: 'Fotoğraf geçişini durdur', play: 'Fotoğraf geçişini sürdür' },
  en: { pause: 'Pause the photos', play: 'Play the photos' },
};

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
      <AuthCardLayout
        photo={photo}
        {...(video === undefined ? {} : { video })}
        {...(page === 'login' || page === 'business' ? { photos: LOGIN_PHOTOS, captions: (page === 'login' ? LOGIN_CAPTIONS : BUSINESS_CAPTIONS)[lang], motionLabels: MOTION[lang] } : {})}
        lang={lang}
        className="tr-auth"
        tools={<Preferences lang={lang} dark={dark} onLanguage={onLanguage} onTheme={onTheme} />}
        brand={<a className="ac-home" href="/"><span className="ap-mark" aria-hidden>b</span>birezerve</a>}
      >
        {/* Giriş formunun başlığı adımına göre değişir; başlığı kendisi yazar. */}
        {page === 'login' || page === 'business' || page === 'oidc' ? null : <h1>{title}</h1>}
        {children}
      </AuthCardLayout>
    </Language.Provider>
  );
}
