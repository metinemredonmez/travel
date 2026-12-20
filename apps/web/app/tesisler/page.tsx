// Tesis listesi (PLC-01, PLC-02): GET /v1/places, imleçle sayfalama. Filtre formu düz HTML GET formudur;
// istemci betiği gerekmez. Sayfa adresindeki parametreler beyaz listeden geçirilip API'ye aktarılır.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { buildPlacesQuery, CATEGORY_LABELS, type Category, nextPageHref, petSummary, SORT_LABELS } from '../../lib/places';
import { fetchPlaces, fetchRegions, fetchTagDictionary } from '../api-client';
import { CardPrice, KindLine, LicenseBox, type TagLabels, TagList } from './place-parts';

export const metadata: Metadata = { title: 'Tesisler — birezerve' };

// Nonce'lu CSP her istekte yeni üretilir (proxy.ts).
export const dynamic = 'force-dynamic';

// `PageProps` yardımcı tipi .next/types üretimine bağlı; CI'daki tip denetimi derlemeden önce çalışır.
interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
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

  return (
    <main className="wide">
      <p>
        <a href="/">Ana sayfa</a>
      </p>
      <h1>Tesisler</h1>
      <p className="note">
        Pilot bölgelerdeki tesisler elle toplanır ve doğrulanır. Fiyatlar tesisten alındığı tarihle gösterilir;
        rezervasyon tesisin kendi kanalından yapılır.
      </p>

      <form method="get" action="/tesisler" className="filters">
        <label>
          Bölge
          <select name="regionId" defaultValue={query.selected.regionId}>
            <option value="">Tümü</option>
            {regions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Tür
          <select name="category" defaultValue={query.selected.category}>
            <option value="">Tümü</option>
            {(Object.keys(CATEGORY_LABELS) as Category[]).map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sıralama
          <select name="sort" defaultValue={query.selected.sort}>
            <option value="">{SORT_LABELS.name}</option>
            <option value="-verifiedAt">{SORT_LABELS['-verifiedAt']}</option>
          </select>
        </label>
        <details open={query.selected.tags.length > 0}>
          <summary>His etiketleri (en fazla 8)</summary>
          <div className="tag-options">
            {dictionary.items.map((t) => (
              <label key={t.code}>
                <input type="checkbox" name="tag" value={t.code} defaultChecked={query.selected.tags.includes(t.code)} /> {t.label}
              </label>
            ))}
          </div>
        </details>
        <button type="submit">Filtrele</button>
      </form>

      {result === null || !result.ok ? (
        <p className="error" role="alert">
          Filtreler ya da sayfa bağlantısı geçersiz. <a href="/tesisler">Filtreleri sıfırla</a>
        </p>
      ) : result.data.items.length === 0 ? (
        <p>Bu filtrelere uyan tesis yok.</p>
      ) : (
        <>
          <ul className="cards">
            {result.data.items.map((place) =>
              // PLC-01 AC1: belgesi eksik konaklama kartı basılmaz (API zaten yayından düşürür; ikinci kontrol).
              place.category === 'accommodation' && !place.license ? null : (
                <li key={place.id} className="card">
                  <h2>
                    <a href={`/tesisler/${place.id}`}>{place.name}</a>
                  </h2>
                  <KindLine place={place} regionName={regionNames.get(place.regionId)} />
                  {place.license ? <LicenseBox license={place.license} /> : null}
                  <CardPrice place={place} />
                  {place.category === 'accommodation' ? <p>{petSummary(place.petPolicy)}</p> : null}
                  <TagList tags={place.tags} labels={tagLabels} />
                </li>
              ),
            )}
          </ul>
          {result.data.page.nextCursor ? (
            <p>
              <a href={nextPageHref(query, result.data.page.nextCursor)}>Sonraki sayfa</a>
            </p>
          ) : null}
        </>
      )}
    </main>
  );
}
