'use client';
// Açık ve koyu tema (Loopo belirteçleri `[data-theme="dark"]` ile; styles/ingot/loopo.css, travel.css).
// Varsayılan her zaman açık (sahip 21.12.2026: Loopo gibi sade ve açık yüzeyler). Sistem koyu modda olsa da panel açık
// açılır; koyu tema yalnız kullanıcı düğmeden seçerse. Anahtar yeni: eski sürümün kaydettiği seçim taşınmaz.
// Kayıtlı seçimi sayfa çizilmeden önce public/theme.js <html data-theme> üstüne yazar; burası onu okur ve
// düğmeyle değiştirir. Depolama kapalıysa seçim bu sayfada kalır.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';
const THEME_KEY = 'birezerve.panel.theme';
const ThemeContext = createContext<{ theme: Theme; toggle: () => void } | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>('light');
  useEffect(() => {
    if (document.documentElement.dataset.theme === 'dark') setTheme('dark');
  }, []);
  const toggle = useCallback(() => {
    const next: Theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch { /* Seçim bu sayfada kalır. */ }
    setTheme(next);
  }, []);
  return <ThemeContext.Provider value={{ theme, toggle }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const v = useContext(ThemeContext);
  if (v === null) throw new Error('ThemeProvider yok');
  return v;
}
