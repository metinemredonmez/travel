import type { NextConfig } from 'next';

// Panel statik dışa aktarılır (40 §3.1): `next build` → out/; api-admin bu dizini aynı origin'den sunar ve her HTML
// dosyasına özetli CSP verir (apps/api/src/admin-bootstrap.ts). SSR, Server Action, proxy yok.
// Yerelde `next dev` kolaylık içindir: /admin/v1 istekleri api-admin'e aktarılır (dışa aktarımda rewrite yoktur).
const dev = process.env.NODE_ENV !== 'production';
const adminInternalUrl = process.env.ADMIN_INTERNAL_URL ?? 'http://127.0.0.1:3100';

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  ...(dev
    ? { rewrites: () => Promise.resolve([{ source: '/admin/v1/:path*', destination: `${adminInternalUrl}/admin/v1/:path*` }]) }
    : { output: 'export' as const }),
  images: { unoptimized: true },
  // Ortak fotoğraflı giriş kalıbı TypeScript kaynağı olarak gelir; fotoğraflar /_next/static/media/ altına, videolar
  // derleme öncesi public/auth-media/ altına kopyalanır (sync-media.mjs); api-admin onları out/ içinden sunar.
  transpilePackages: ['@travel/auth-layout'],
};

export default config;
