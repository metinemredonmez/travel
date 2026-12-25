// Ana ekrana ekleme bilgisi (U-45). Çevrimdışı çalışma yoktur; yalnız ad, renk ve ikon.
import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'birezerve',
    short_name: 'birezerve',
    description: 'Hafta sonu ve grup planı',
    lang: 'tr',
    start_url: '/',
    display: 'standalone',
    background_color: '#fff8f5',
    theme_color: '#fff8f5',
    icons: [
      { src: '/ikon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/ikon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/ikon-512-tam.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
