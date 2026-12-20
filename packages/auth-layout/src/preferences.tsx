'use client';

import { useEffect, useState } from 'react';
import type { Lang } from './catalog.ts';
import { adminPalettes } from './admin-palettes.ts';
import { webPalettes } from './web-palettes.ts';
import { DEFAULT_PALETTE } from './palette-defaults.ts';

const choices = { admin: adminPalettes, web: webPalettes };
type Platform = keyof typeof choices;

export function usePalette(platform: Platform) {
  const key = 'travel-' + platform + '.auth-palette';
  const [palette, setPalette] = useState<string>(DEFAULT_PALETTE[platform]);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved && choices[platform].some((_, i) => String(i) === saved)) setPalette(saved);
    } catch { /* Depolama kapalıysa varsayılanı kullan. */ }
  }, [key, platform]);
  function change(value: string) {
    setPalette(value);
    try { localStorage.setItem(key, value); } catch { /* Tercih bu sayfada kalır. */ }
  }
  return { palette, change };
}

export function Preferences({ platform, lang, onLanguage, dark, onTheme, palette, change, labels }: {
  labels?: { palette: string; theme: string; language: string };
  platform: Platform;
  lang: Lang;
  onLanguage: () => void;
  dark: boolean;
  onTheme: () => void;
  palette: string;
  change: (value: string) => void;
}) {
  const theme = labels?.theme ?? (lang === 'tr' ? (dark ? 'Açık tema' : 'Koyu tema') : (dark ? 'Light mode' : 'Dark mode'));
  return (
    <div className="ap-tools">
      <label>
        <span className="ap-sample" aria-hidden />
        <select aria-label={labels?.palette ?? (lang === 'tr' ? 'Renk paleti' : 'Colour palette')} value={palette} onChange={e => change(e.target.value)}>
          {choices[platform].map((item, index) => <option key={index} value={index}>{item[lang]}</option>)}
        </select>
      </label>
      <button type="button" onClick={onTheme} aria-label={theme} title={theme}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
          {dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></> :
            <path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z" />}
        </svg>
      </button>
      <button type="button" onClick={onLanguage} aria-label={labels?.language ?? (lang === 'tr' ? 'English' : 'Türkçe')}>{lang === 'tr' ? 'EN' : 'TR'}</button>
    </div>
  );
}
