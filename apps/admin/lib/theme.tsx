'use client';
// Açık ve koyu tema (Loopo belirteçleri `[data-theme="dark"]` ile; styles/ingot/loopo.css, travel.css).
// Varsayılan her zaman açık (sahip 21.12.2026: Loopo gibi sade ve açık yüzeyler). Sistem koyu modda olsa da panel açık
// açılır; koyu tema yalnız kullanıcı düğmeden seçerse. Anahtar yeni: eski sürümün kaydettiği seçim taşınmaz.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';
const KEY = 'birezerve.panel.theme';
const ThemeContext = createContext<{ theme: Theme; toggle: () => void } | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>('light');
  useEffect(() => {
    const saved = localStorage.getItem(KEY);
    if (saved === 'dark' || saved === 'light') setTheme(saved);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const toggle = useCallback(() => {
    setTheme((t) => {
      const next = t === 'dark' ? 'light' : 'dark';
      localStorage.setItem(KEY, next);
      return next;
    });
  }, []);
  return <ThemeContext.Provider value={{ theme, toggle }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const v = useContext(ThemeContext);
  if (v === null) throw new Error('ThemeProvider yok');
  return v;
}
