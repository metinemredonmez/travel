// Bölge sayfası (U-41; W-9): bölgenin yayındaki tesisleri, haritası ve onlardan çıkan kısa bilgiler. Bütün sayılar ve
// fiyatlar o anki doğrulanmış veriden gelir; elle yazılmış tanıtım cümlesi yoktur.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { inMap } from '../../../../lib/map';
import { CATEGORY_LABELS, type Category, type PlaceCard } from '../../../../lib/places';
import { regionFacts, regionTags } from '../../../../lib/region';
import { openPage } from '../../../../lib/seo';
import { fetchPlaces, fetchRegions, fetchSite, fetchTagDictionary } from '../../../api-client';
import { Crumbs } from '../../../site/crumbs';
import { Photo } from '../../../site/photos';
import { PlacesMap } from '../../tesisler/places-map';
import { CardPrice, KindLine, LicenseBox } from '../../tesisler/place-parts';

export const dynamic = 'force-dynamic';

interface Props { params: Promise<{ slug: string }> }
/** Bir türden sayfada gösterilen en çok yer; kalanı tesis listesinde. */
const SHOWN = 6;
const ORDER = ['accommodation', 'activity', 'food', 'poi'] as const satisfies readonly Category[];

async function load(props: Props) {
  const { slug } = await props.params;
  const region = (await fetchRegions()).find((r) => r.slug === slug);
  if (!region) return null;
  const result = await fetchPlaces(new URLSearchParams({ regionId: region.id, limit: '100' }));
  // PLC-01 AC1: belgesi eksik konaklama gösterilmez.
  const places: PlaceCard[] = result.ok ? result.data.items.filter((p) => p.category !== 'accommodation' || p.license) : [];
  return { region, places };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const [site, data] = await Promise.all([fetchSite(), load(props)]);
  if (!data) return { title: 'Bölge bulunamadı — birezerve' };
  const { region, places } = data;
  const photo = places.find((p) => p.heroMedia)?.heroMedia?.url ?? null;
  return openPage(site, { path: `/bolgeler/${region.slug}`, title: `${region.name} hafta sonu planı`, description: regionFacts(region.name, places).summary, image: photo });
}

export default async function RegionPage(props: Props): Promise<ReactNode> {
  const data = await load(props);
  if (!data) notFound();
  const { region, places } = data;
  const labels = new Map<string, string>((await fetchTagDictionary()).items.map((t) => [t.code, t.label]));
  const { lines, summary } = regionFacts(region.name, places);
  const mapped = places.filter((p) => inMap(p.location));
  return (
    <article className="st-stack">
      <div className="st-tight">
        <Crumbs trail={[{ name: 'Ana sayfa', href: '/' }, { name: 'Bölgeler', href: '/bolgeler' }, { name: region.name }]} />
        <h1>{region.name}</h1>
        <p className="st-muted">{summary}</p>
        {region.coverageNote ? <p className="st-muted">{region.coverageNote}</p> : null}
        <p className="st-row"><a className="st-btn" href={`/radar?bolge=${region.id}`}>Bu bölge için plan bul</a></p>
      </div>
      {lines.length > 0 ? (
        <section className="st-tight" aria-labelledby="kisaca">
          <h2 id="kisaca">Kısaca</h2>
          <dl className="st-facts">{lines.map((l) => <div key={l.term}><dt>{l.term}</dt><dd>{l.text}</dd></div>)}</dl>
        </section>
      ) : null}
      {places.length > 0 ? (
        <section className="st-tight" aria-labelledby="ozellikler">
          <h2 id="ozellikler">Ne arıyorsun?</h2>
          <ul className="st-chips">
            {regionTags(places).filter((t) => labels.has(t.code)).map((t) => <li key={t.code}><a className="st-chip" href={`/tesisler?regionId=${region.id}&tag=${t.code}`}>{labels.get(t.code)} ({t.n})</a></li>)}
          </ul>
        </section>
      ) : <p className="st-note">Bu bölgede yayında tesis yok.</p>}
      {mapped.length > 0 ? (
        <section className="st-tight" aria-labelledby="harita">
          <h2 id="harita">Haritada</h2>
          <PlacesMap
            outside={places.length - mapped.length}
            places={mapped.map((p) => ({ id: p.id, name: p.name, at: p.location, body: <><h3><a href={`/tesisler/${p.id}`}>{p.name}</a></h3><KindLine place={p} regionName={undefined} /><CardPrice place={p} />{p.license ? <LicenseBox license={p.license} /> : null}</> }))}
          />
        </section>
      ) : null}
      {ORDER.map((category) => {
        const items = places.filter((p) => p.category === category);
        if (items.length === 0) return null;
        return (
          <section key={category} className="st-stack" aria-labelledby={category}>
            <h2 id={category}>{CATEGORY_LABELS[category]}</h2>
            <ul className="st-grid">
              {items.slice(0, SHOWN).map((p) => (
                <li key={p.id} className="st-card">
                  <Photo media={p.heroMedia} sizes="(min-width: 44rem) 21rem, 92vw" />
                  <h3><a href={`/tesisler/${p.id}`}>{p.name}</a></h3>
                  <KindLine place={p} regionName={undefined} />
                  <CardPrice place={p} />
                </li>
              ))}
            </ul>
            {items.length > SHOWN ? <p><a href={`/tesisler?regionId=${region.id}&category=${category}`}>{items.length} yerin hepsini gör</a></p> : null}
          </section>
        );
      })}
    </article>
  );
}
