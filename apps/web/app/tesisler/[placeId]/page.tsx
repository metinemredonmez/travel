// Tesis ayrıntısı (PLC-01, PLC-02): GET /v1/places/{placeId}. Biçimsiz, bilinmeyen ya da yayında olmayan
// kimlik aynı 404 sayfasını alır. İletişim kanalları ve fotoğraflar sonraki dilimlerde (PLC-03, ADM-03).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { formatDate, formatDay, petSummary, unitTypeLabel } from '../../../lib/places';
import { fetchPlace, fetchRegions, fetchTagDictionary } from '../../api-client';
import { CardPrice, KindLine, LicenseBox, PriceLine, type TagLabels, TagList } from '../place-parts';

export const dynamic = 'force-dynamic';

interface Props {
  params: Promise<{ placeId: string }>;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  // Aynı istek içinde aynı fetch bir kez yapılır (istek belleği); sayfa gövdesi bunu yeniden kullanır.
  const place = await fetchPlace((await props.params).placeId);
  return { title: place ? `${place.name} — birezerve` : 'Tesis bulunamadı — birezerve' };
}

export default async function PlacePage(props: Props): Promise<ReactNode> {
  const { placeId } = await props.params;
  const place = await fetchPlace(placeId);
  // PLC-01 AC1: belgesi eksik konaklama gösterilmez.
  if (!place || (place.category === 'accommodation' && !place.license)) notFound();
  const [regions, dictionary] = await Promise.all([fetchRegions(), fetchTagDictionary()]);
  const regionName = regions.find((r) => r.id === place.regionId)?.name;
  const tagLabels: TagLabels = Object.fromEntries(dictionary.items.map((t) => [t.code, t.label]));

  return (
    <main className="wide">
      <p>
        <a href="/tesisler">Tüm tesisler</a>
      </p>
      <h1>{place.name}</h1>
      <KindLine place={place} regionName={regionName} />
      {place.license ? <LicenseBox license={place.license} /> : null}

      {place.warnings.length > 0 ? (
        <ul className="warnings" aria-label="Uyarılar">
          {place.warnings.map((w) => (
            <li key={w.code} className={w.severity}>
              {w.message}
            </li>
          ))}
        </ul>
      ) : null}

      {place.description ? <p className="pre-line">{place.description}</p> : null}
      <CardPrice place={place} />
      <TagList tags={place.tags} labels={tagLabels} />

      {place.category === 'accommodation' ? (
        <section>
          <h2>Konaklama bilgileri</h2>
          {place.capacityTotal != null ? <p>Toplam kapasite: {place.capacityTotal} kişi</p> : null}
          <p>
            {petSummary(place.petPolicy)}
            {place.petPolicy?.notes ? <> {place.petPolicy.notes}</> : null}
            {place.petPolicy?.verifiedAt ? <span className="note"> · Doğrulama: {formatDate(place.petPolicy.verifiedAt)}</span> : null}
          </p>
        </section>
      ) : null}

      {place.units.length > 0 ? (
        <section>
          <h2>Üniteler ve fiyatlar</h2>
          {place.units.map((u) => (
            <article key={u.id} className="card">
              <h3>{u.name}</h3>
              <p className="kind">
                {unitTypeLabel(u.unitType)} · {u.capacityAdults} yetişkin
                {u.capacityChildren > 0 ? ` + ${u.capacityChildren} çocuk` : ''} · {u.count} adet
              </p>
              <TagList tags={u.tags} labels={tagLabels} />
              {u.prices.length > 0 ? (
                <ul className="prices">
                  {u.prices.map((p) => (
                    <PriceLine key={`${p.dayType}-${p.observedAt}`} price={p} />
                  ))}
                </ul>
              ) : (
                <p className="note">Fiyat gözlemi yok; fiyatı tesisten sorun.</p>
              )}
            </article>
          ))}
        </section>
      ) : null}

      {place.experiences.length > 0 ? (
        <section>
          <h2>Deneyimler ve fiyatlar</h2>
          {place.experiences.map((x) => (
            <article key={x.id} className="card">
              <h3>{x.name}</h3>
              <p className="kind">
                {[x.durationMin != null ? `${x.durationMin} dakika` : null, x.minAge != null ? `en az ${x.minAge} yaş` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <TagList tags={x.tags} labels={tagLabels} />
              {x.prices.length > 0 ? (
                <ul className="prices">
                  {x.prices.map((p) => (
                    <PriceLine key={`${p.dayType}-${p.observedAt}`} price={p} />
                  ))}
                </ul>
              ) : (
                <p className="note">Fiyat gözlemi yok; fiyatı tesisten sorun.</p>
              )}
            </article>
          ))}
        </section>
      ) : null}

      {place.category !== 'poi' ? (
        <section>
          <h2>Açık olduğu dönemler</h2>
          {place.seasons.length > 0 ? (
            <ul>
              {place.seasons.map((s) => (
                <li key={`${s.from}-${s.to}-${s.state}`}>
                  {s.state === 'open' ? 'Açık' : 'Kapalı'}: {formatDay(s.from)} – {formatDay(s.to)}
                  {s.recurring ? ' (her yıl)' : ''}
                  <span className="note"> · Gözlem: {formatDate(s.observedAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="note">Açıklık bilgisi yok; gitmeden önce tesise sorun.</p>
          )}
        </section>
      ) : null}

      {place.category !== 'poi' ? (
        <section>
          <h2>İletişim</h2>
          <p className="note">İletişim kanalları bu sürümde henüz gösterilmiyor.</p>
        </section>
      ) : null}

      <footer>
        <p className="note">{place.disclaimer}</p>
      </footer>
    </main>
  );
}
