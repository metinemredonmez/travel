import type { NextConfig } from 'next';

const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:8080';

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Ortak fotoğraflı giriş kalıbı TypeScript kaynağı olarak gelir; fotoğraflar /_next/static/media/ altına, videolar
  // derleme öncesi public/auth-media/ altına kopyalanır (sync-media.mjs).
  transpilePackages: ['@travel/auth-layout'],
  // Web ve API aynı origin'de (ADR-008). Yerelde /v1, /r, /og istekleri api'ye aktarılır;
  // staging ve üretimde bu yönlendirmeyi yük dengeleyici yapar. CORS hiç açılmaz.
  rewrites() {
    return Promise.resolve([
      { source: '/v1/:path*', destination: `${apiInternalUrl}/v1/:path*` },
      { source: '/r/:path*', destination: `${apiInternalUrl}/r/:path*` },
      { source: '/og/:path*', destination: `${apiInternalUrl}/og/:path*` },
    ]);
  },
  // Sayfa başlıkları (40 §14.2). CSP, HSTS ve arama motoru başlığı proxy.ts'te. API yolları kendi başlıklarıyla döner.
  headers() {
    return Promise.resolve([
      {
        source: '/((?!v1/|r/|og/).*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'geolocation=(self), camera=(), microphone=(), payment=(), usb=()' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
        ],
      },
      // Davet adresi gizli kod taşır: başka hiçbir siteye, kendi sayfalarımızın adresine bile gitmez (WEB-04).
      { source: '/j/:token', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
      { source: '/borc', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
      // Giriş videoları: adları sürümlü (-v1), içerik değişince ad da değişir; uzun süreli önbellek güvenli.
      {
        source: '/auth-media/:file',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      // Harita altlığı: dosya adı sürümlü (marmara-1), yeni üretimde ad değişir.
      {
        source: '/harita/:file',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ]);
  },
};

export default config;
