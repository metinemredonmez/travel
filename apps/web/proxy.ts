// Her sayfa isteğinde yeni nonce ile CSP (WEB-01, WEB-02; 40 §14.2). Next kendi betik ve stillerine
// nonce'u koyar; başka satır içi betik çalışmaz. Yalnız başlık koyar, erişim kararı api'dedir.
// Politika travel'ın başlık tablosuna göre.
// Harita altlığı kendi dosyamızdır (public/harita); karo sunucusu izni gerekmez.
// Henüz eklenmeyenler: medya CDN'i, CAPTCHA host'u ve `report-to` uç noktası.
import { type NextRequest, NextResponse } from 'next/server';
import { apiHealth } from './lib/api-health';
import { isOpenPath } from './lib/seo';

/** Sunucuda API'den veri okuyan sayfalar; API yoksa 500 yerine 503 ve Retry-After (D-04). */
const NEEDS_API = /^\/($|tesisler(\/|$)|bolgeler(\/|$)|nasil-calisir$|sitemap\.xml$|radar(\/|$)|planlar(\/|$)|p\/|j\/|hesap(\/|$)|bildirimler$|borc$|bekleme-listesi$|giris(\/oidc)?$|isletme(\/|$))/;

/**
 * Kesinti sayfası 503 ile. Next, `rewrite` yanıtında verilen durumu yok sayar (200 döner); bu yüzden sayfa sürecin
 * kendisinden alınır. Adres sabittir, isteğin Host değeri kullanılmaz (EXT). Sayfa kendi nonce'u ve CSP'siyle gelir.
 */
async function unavailable(): Promise<NextResponse> {
  const page = await fetch(`http://127.0.0.1:${process.env.PORT ?? '3000'}/hizmet-disi`, { cache: 'no-store', signal: AbortSignal.timeout(3_000) }).catch(() => null);
  const csp = page?.ok ? page.headers.get('content-security-policy') : null;
  const html = page?.ok && csp ? await page.text() : null;
  return new NextResponse(html ?? 'Şu an hizmet veremiyoruz. Biraz sonra yeniden dene.', {
    status: 503,
    headers: {
      'content-type': html === null ? 'text/plain; charset=utf-8' : 'text/html; charset=utf-8',
      'content-security-policy': csp ?? "default-src 'none'",
      'retry-after': '30',
      'cache-control': 'no-store',
    },
  });
}

function withHsts(response: NextResponse): NextResponse {
  // HSTS yalnız TLS arkasında; yerel HTTP geliştirmede tarayıcıyı kilitlemesin.
  if (process.env.APP_PROFILE === 'staging' || process.env.APP_PROFILE === 'prod') {
    response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  }
  return response;
}

/** Arama motorlarına kapalı (ACC-03 AC4): bayrak açılana kadar her yol, açıldıktan sonra kapalı listede olmayan her yol. */
function closed(response: NextResponse): NextResponse {
  response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const asked = NEEDS_API.test(pathname) ? await apiHealth() : null;
  if (asked?.up === false) return withHsts(closed(await unavailable()));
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
  return withHsts(asked?.searchIndex && isOpenPath(pathname, search) ? response : closed(response));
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
