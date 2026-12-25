import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'birezerve — hafta sonu planı',
  // Varsayılan kapalıdır; açık sayfalar kendi bilgisini lib/seo.ts ile verir (NFR-05, ACC-03 AC4).
  robots: { index: false, follow: false },
};

// Tema betiği (public/theme.js) ilk çizimden önce çalışsın diye <head> içinde ve bekletmeden yüklenir; isteğin nonce'uyla
// çalışır (proxy.ts), CSP'ye izin eklenmez. Tarayıcı nonce'u DOM'dan gizlediği ve betik <html> özniteliğini React'ten
// önce yazdığı için bu iki öğede uyuşmazlık uyarısı kapalıdır.
export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="tr" suppressHydrationWarning>
      <head>
        <script src="/theme.js" nonce={nonce} suppressHydrationWarning />
      </head>
      <body>{children}</body>
    </html>
  );
}
