// robots.txt (U-45). Bayrak kapalıyken de sayfaları kapatmaz: `noindex` ancak okunabilirse işler (lib/seo.ts).
import { robotsText } from '../../lib/seo';
import { fetchSite } from '../api-client';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const site = await fetchSite();
  return new Response(robotsText(site?.searchIndex ? site.siteOrigin : null), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}
