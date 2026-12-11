// Her sayfa isteğinde yeni nonce ile CSP (WEB-01, WEB-02; 40 §14.2). Next kendi betik ve stillerine
// nonce'u koyar; başka satır içi betik çalışmaz. Yalnız başlık koyar, erişim kararı api'dedir.
// Desen: sightline/apps/web/proxy.ts; politika travel'ın başlık tablosuna göre.
// Henüz eklenmeyenler: medya CDN'i, harita karoları, CAPTCHA host'u ve `report-to` uç noktası.
import { type NextRequest, NextResponse } from 'next/server';

export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const dev = process.env.NODE_ENV === 'development';
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    // Geliştirmede Next'in hata katmanı nonce'suz satır içi stil ekler; nonce varken 'unsafe-inline' yok
    // sayıldığı için geliştirmede nonce stilden çıkarılır. Üretim derlemesinde yalnız nonce.
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  // HSTS yalnız TLS arkasında; yerel HTTP geliştirmede tarayıcıyı kilitlemesin.
  if (process.env.APP_PROFILE === 'staging' || process.env.APP_PROFILE === 'prod') {
    response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  }
  return response;
}

export const config = {
  matcher: [
    {
      // API yolları (/v1, /r, /og) kendi başlıklarıyla döner; statik dosyalar nonce gerektirmez.
      source: '/((?!v1/|r/|og/|_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
