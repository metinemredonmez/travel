// Tesis listesi (PLC-01, PLC-02; U-06, G-64): GET /v1/places, imleçle sayfalama. Sayfa adresindeki parametreler beyaz
// listeden geçirilip API'ye aktarılır.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { inMap } from '../../../lib/map';
import { buildPlacesQuery, nextPageHref, petSummary, viewHref } from '../../../lib/places';
import { Photo } from '../../site/photos';
import { openPage } from '../../../lib/seo';
import { fetchPlaces, fetchRegions, fetchSite, fetchTagDictionary } from '../../api-client';
import { PlaceFilters } from './place-filters';
import { CardPrice, KindLine, LicenseBox, type TagLabels, TagList } from './place-parts';
import { PlacesMap } from './places-map';
import { PreviousPage } from './previous-page';

// Nonce'lu CSP her istekte yeni üretilir (proxy.ts).
export const dynamic = 'force-dynamic';

// `PageProps` yardımcı tipi .next/types üretimine bağlı; CI'daki tip denetimi derlemeden önce çalışır.
interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  // Süzgeçli ve sayfalı adresler arama motorlarına açılmaz; kalıcı adresleri listenin kendisidir.
  const query = Object.keys(await props.searchParams).length > 0;
  return openPage(await fetchSite(), { path: '/tesisler', title: 'Tesisler: bungalov, kamp ve aktivite', description: 'Belgesi doğrulanmış konaklama, aktivite ve yeme içme yerleri. Her fiyatın yanında ne zaman alındığı yazar.', query });
}

export default async function PlacesPage(props: Props): Promise<ReactNode> {
  const query = buildPlacesQuery(await props.searchParams);
  const [regions, dictionary, result] = await Promise.all([
    fetchRegions(),
    fetchTagDictionary(),
    query.invalid ? Promise.resolve(null) : fetchPlaces(query.api),
  ]);
  const regionNames = new Map(regions.map((r) => [r.id, r.name]));
  const tagLabels: TagLabels = Object.fromEntries(dictionary.items.map((t) => [t.code, t.label]));
  const later = query.api.has('cursor');
  // PLC-01 AC1: belgesi eksik konaklama kartı basılmaz (API zaten yayından düşürür; ikinci kontrol).
  const places = result?.ok ? result.data.items.filter((p) => p.category !== 'accommodation' || p.license) : [];
  const mapped = places.filter((p) => inMap(p.location));

  return (
    <>
      <div className="st-tight">
        <h1>Tesisler</h1>
        <p className="st-muted">Elle topladığımız ve doğruladığımız yerler. Fiyatın yanında alındığı tarih yazar; rezervasyonu tesisin kendi kanalından yaparsın.</p>
      </div>
      <PlaceFilters
        key={query.api.toString()}
        regions={regions.map((r) => ({ id: r.id, name: r.name }))}
        tags={dictionary.items.map((t) => ({ code: t.code, label: t.label, group: t.group }))}
        selected={query.selected}
        map={query.map}
      />

      {result === null || !result.ok ? (
        <p className="st-error" role="alert">
          Süzgeç ya da sayfa bağlantısı geçersiz. <a href="/tesisler">Süzgeci temizle</a>
        </p>
      ) : result.data.items.length === 0 ? (
        <section className="st-card">
          <h2>Bu süzgece uyan tesis yok</h2>
          <p>Bir özelliği ya da bölgeyi kaldırmayı dene. Seçtiğin bütün özellikler aynı tesiste aranır.</p>
          <p className="st-row"><a className="st-btn" href="/tesisler">Süzgeci temizle</a> <a className="st-btn st-quiet" href="/radar">Plan bul</a></p>
        </section>
      ) : (
        <>
          <nav className="st-chips" aria-label="Görünüm">
            <a className={query.map ? 'st-chip' : 'st-chip st-on'} href={viewHref(query, false)} aria-current={query.map ? undefined : 'true'}>Liste</a>
            <a className={query.map ? 'st-chip st-on' : 'st-chip'} href={viewHref(query, true)} aria-current={query.map ? 'true' : undefined}>Harita</a>
          </nav>
          {query.map ? (
            <PlacesMap
              outside={places.length - mapped.length}
              places={mapped.map((p) => ({
                id: p.id, name: p.name, at: p.location,
                body: <><h2><a href={`/tesisler/${p.id}`}>{p.name}</a></h2><KindLine place={p} regionName={regionNames.get(p.regionId)} /><CardPrice place={p} />{p.license ? <LicenseBox license={p.license} /> : null}</>,
              }))}
            />
          ) : (
          <ul className="st-grid">
            {places.map((place) => (
                <li key={place.id} className="st-card">
                  <Photo media={place.heroMedia} sizes="(min-width: 44rem) 21rem, 92vw" />
                  <h2>
                    <a href={`/tesisler/${place.id}`}>{place.name}</a>
                  </h2>
                  <KindLine place={place} regionName={regionNames.get(place.regionId)} />
                  <CardPrice place={place} />
                  {place.category === 'accommodation' ? <p>{petSummary(place.petPolicy)}</p> : null}
                  <TagList tags={place.tags} labels={tagLabels} />
                  {place.license ? <LicenseBox license={place.license} /> : null}
                </li>
            ))}
          </ul>
          )}
          {later || result.data.page.nextCursor ? (
            <nav className="st-row" aria-label="Sayfalar">
              {later ? <PreviousPage /> : null}
              {result.data.page.nextCursor ? <a className="st-btn st-quiet" href={nextPageHref(query, result.data.page.nextCursor)}>Sonraki sayfa</a> : null}
            </nav>
          ) : null}
        </>
      )}
    </>
  );
}
