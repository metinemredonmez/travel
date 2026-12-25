'use client';
// Açık/koyu tema düğmesi; kayıt ve <html data-theme> giriş ekranlarıyla ortak (public/theme.js, auth-page.tsx).
import { useEffect, useState } from 'react';

export function ThemeButton() {
  const [dark, setDark] = useState<boolean | null>(null);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => {
      const chosen = document.documentElement.dataset.theme;
      setDark(chosen ? chosen === 'dark' : media.matches);
    };
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  const toggle = () => {
    const next = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    setDark(!dark);
    try {
      localStorage.setItem('travel-web.theme', next);
    } catch {
      // Depolama kapalı: seçim bu sayfada kalır.
    }
  };
  return (
    <button type="button" className="st-link" onClick={toggle} disabled={dark === null}>
      {dark ? 'Açık tema' : 'Koyu tema'}
    </button>
  );
}
