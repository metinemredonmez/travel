// Site haritası (U-45; W-9): yalnız arama motorlarına açık sayfalar. Bayrak kapalıyken yoktur (404).
import { sitemapXml } from '../../lib/seo';
import { fetchPlaces, fetchRegions, fetchSite } from '../api-client';

export const dynamic = 'force-dynamic';

/** Okunan en çok sayfa (her biri 100 yer): tek istek API'yi sınırsız dolaştırmaz (RES-01). */
const MAX_PAGES = 20;

export async function GET(): Promise<Response> {
  const site = await fetchSite();
  if (!site?.searchIndex) return new Response(null, { status: 404 });
  const paths = ['/', '/nasil-calisir', '/bolgeler', '/tesisler', ...(await fetchRegions()).map((r) => `/bolgeler/${r.slug}`)];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await fetchPlaces(new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) }));
    if (!result.ok) break;
    paths.push(...result.data.items.filter((p) => p.category !== 'accommodation' || p.license).map((p) => `/tesisler/${p.id}`));
    cursor = result.data.page.nextCursor ?? null;
    if (cursor === null) break;
  }
  return new Response(sitemapXml(site.siteOrigin, paths), { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}
