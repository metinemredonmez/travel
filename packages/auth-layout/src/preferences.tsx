'use client';
// Giriş sayfalarının sağ üstündeki araçlar: açık/koyu tema ve dil. Renk paleti sabittir (sahip kararı, 20.12.2026:
// panelde Gece mavisi, sitede Okyanus); renkler uygulamanın belirteç dosyasındadır, burada seçenek yoktur.
import type { Lang } from './catalog.ts';

export function Preferences({ lang, onLanguage, dark, onTheme, labels }: {
  labels?: { theme: string; language: string };
  lang: Lang;
  onLanguage: () => void;
  dark: boolean;
  onTheme: () => void;
}) {
  const theme = labels?.theme ?? (lang === 'tr' ? (dark ? 'Açık tema' : 'Koyu tema') : (dark ? 'Light mode' : 'Dark mode'));
  return (
    <div className="ap-tools">
      <button type="button" onClick={onTheme} aria-label={theme} title={theme}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
          {dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></> :
            <path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z" />}
        </svg>
      </button>
      <button type="button" onClick={onLanguage} aria-label={labels?.language ?? (lang === 'tr' ? 'English' : 'Türkçe')}>{lang === 'tr' ? 'EN' : 'TR'}</button>
    </div>
  );
}
