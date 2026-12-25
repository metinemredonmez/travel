// Arama motorlarına hangi sayfa açık (W-9; G-65, ACC-03 AC4). İki koşul birlikte aranır: panelde `web.search_index.enabled`
// açık ve sayfa aşağıdaki herkese açık listede. Liste kapalı listedir: yeni sayfa, yazılmadıkça açılmaz. Süzgeçli adres
// (sorgu parametresi) açılmaz; kalıcı adresi listeyi gösterir.
import type { Metadata } from 'next';

const OPEN = /^\/(?:nasil-calisir|bolgeler(?:\/[a-z0-9-]{1,60})?|tesisler(?:\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})?)?$/;

export const isOpenPath = (path: string, query = ''): boolean => query.replace(/^\?/, '') === '' && OPEN.test(path);

/**
 * `robots.txt` sayfaları kapatmaz: tarayıcı kapatılan sayfadaki `noindex`i okuyamaz ve adres yine listelenebilir
 * (https://developers.google.com/search/docs/crawling-indexing/block-indexing, erişim 25.12.2026). Yalnız sayfa olmayan
 * yollar kapanır: API ve tıklama sayan dış bağlantı yönlendirmesi.
 */
export const robotsText = (origin: string | null): string =>
  ['User-agent: *', 'Disallow: /v1/', 'Disallow: /r/', ...(origin === null ? [] : ['', `Sitemap: ${origin}/sitemap.xml`]), ''].join('\n');

const escapeXml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const sitemapXml = (origin: string, paths: readonly string[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `<url><loc>${escapeXml(origin + p)}</loc></url>`).join('\n')}\n</urlset>\n`;

/** Herkese açık sayfanın başlık, özet, kalıcı adres ve paylaşım bilgisi. Bilgi alınamadıysa sayfa kapalı sayılır. */
export function openPage(site: { searchIndex: boolean; siteOrigin: string } | null, page: { path: string; title: string; description: string; image?: string | null; query?: boolean }): Metadata {
  const title = page.title.includes('birezerve') ? page.title : `${page.title} — birezerve`;
  const description = page.description.length > 160 ? `${page.description.slice(0, 157).trimEnd()}…` : page.description;
  const open = site?.searchIndex === true && page.query !== true;
  const share = { title, description, siteName: 'birezerve', locale: 'tr_TR', type: 'website' as const };
  return {
    title,
    description,
    robots: { index: open, follow: open },
    openGraph: site ? { ...share, url: site.siteOrigin + page.path, images: [site.siteOrigin + (page.image ?? '/kapak.png')] } : share,
    ...(site ? { alternates: { canonical: site.siteOrigin + page.path } } : {}),
  };
}

/** schema.org türü (Microdata): konaklama, kamp, yeme içme, gezilecek yer. */
export function placeType(place: { category: string; subtype?: string | null }): string {
  const type = place.category === 'accommodation' ? (place.subtype === 'campsite' ? 'Campground' : 'LodgingBusiness') : place.category === 'food' ? 'FoodEstablishment' : 'TouristAttraction';
  return `https://schema.org/${type}`;
}
