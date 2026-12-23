import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/lib/i18n';
import { ThemeProvider } from '@/lib/theme';
import './globals.css';

export const metadata: Metadata = {
  title: 'birezerve',
  // Panel arama motorlarına kapalı; adres yalnız özel ağdan açılır (40 §8.7).
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

// Tema betiği (public/theme.js) ilk çizimden önce çalışsın diye <head> içinde; panelin kendi dosyasıdır (script-src 'self').
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="tr" data-system="loopo" suppressHydrationWarning>
      <head>
        <script src="/theme.js" />
      </head>
      <body>
        <ThemeProvider>
          <I18nProvider>{children}</I18nProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
