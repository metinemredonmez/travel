// Tesis ayrıntısı (PLC-01, PLC-02): GET /v1/places/{placeId}. Biçimsiz, bilinmeyen ya da yayında olmayan
// kimlik aynı 404 sayfasını alır. İletişim kanalları ve fotoğraflar sonraki dilimlerde (PLC-03, ADM-03).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { formatDate, formatDay, petSummary, unitTypeLabel } from '../../../../lib/places';
import { fetchPlace, fetchRegions, fetchTagDictionary } from '../../../api-client';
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
    <article className="st-stack">
      <div className="st-tight">
        <p><a href="/tesisler">Tüm tesisler</a></p>
        <h1>{place.name}</h1>
        <KindLine place={place} regionName={regionName} />
      </div>
      {place.license ? <LicenseBox license={place.license} /> : null}

      {place.warnings.length > 0 ? (
        <ul className="st-notes" aria-label="Uyarılar">
          {place.warnings.map((w) => (
            <li key={w.code} className={`st-note st-${w.severity}`}>
              {w.message}
            </li>
          ))}
        </ul>
      ) : null}

      {place.description ? <p className="st-pre">{place.description}</p> : null}
      <CardPrice place={place} />
      <TagList tags={place.tags} labels={tagLabels} />

      {place.category === 'accommodation' ? (
        <section className="st-tight">
          <h2>Konaklama bilgileri</h2>
          {place.capacityTotal != null ? <p>Toplam kapasite: {place.capacityTotal} kişi</p> : null}
          <p>
            {petSummary(place.petPolicy)}
            {place.petPolicy?.notes ? <> {place.petPolicy.notes}</> : null}
            {place.petPolicy?.verifiedAt ? <span className="st-muted"> · Doğrulama: {formatDate(place.petPolicy.verifiedAt)}</span> : null}
          </p>
        </section>
      ) : null}

      {place.units.length > 0 ? (
        <section className="st-tight">
          <h2>Üniteler ve fiyatlar</h2>
          {place.units.map((u) => (
            <article key={u.id} className="st-card">
              <h3>{u.name}</h3>
              <p className="st-muted">
                {unitTypeLabel(u.unitType)} · {u.capacityAdults} yetişkin
                {u.capacityChildren > 0 ? ` + ${u.capacityChildren} çocuk` : ''} · {u.count} adet
              </p>
              <TagList tags={u.tags} labels={tagLabels} />
              {u.prices.length > 0 ? (
                <ul className="st-list">
                  {u.prices.map((p) => (
                    <PriceLine key={`${p.dayType}-${p.observedAt}`} price={p} />
                  ))}
                </ul>
              ) : (
                <p className="st-muted">Fiyat gözlemi yok; fiyatı tesisten sor.</p>
              )}
            </article>
          ))}
        </section>
      ) : null}

      {place.experiences.length > 0 ? (
        <section className="st-tight">
          <h2>Deneyimler ve fiyatlar</h2>
          {place.experiences.map((x) => (
            <article key={x.id} className="st-card">
              <h3>{x.name}</h3>
              <p className="st-muted">
                {[x.durationMin != null ? `${x.durationMin} dakika` : null, x.minAge != null ? `en az ${x.minAge} yaş` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <TagList tags={x.tags} labels={tagLabels} />
              {x.prices.length > 0 ? (
                <ul className="st-list">
                  {x.prices.map((p) => (
                    <PriceLine key={`${p.dayType}-${p.observedAt}`} price={p} />
                  ))}
                </ul>
              ) : (
                <p className="st-muted">Fiyat gözlemi yok; fiyatı tesisten sor.</p>
              )}
            </article>
          ))}
        </section>
      ) : null}

      {place.category !== 'poi' ? (
        <section className="st-tight">
          <h2>Açık olduğu dönemler</h2>
          {place.seasons.length > 0 ? (
            <ul>
              {place.seasons.map((s) => (
                <li key={`${s.from}-${s.to}-${s.state}`}>
                  {s.state === 'open' ? 'Açık' : 'Kapalı'}: {formatDay(s.from)} – {formatDay(s.to)}
                  {s.recurring ? ' (her yıl)' : ''}
                  <span className="st-muted"> · Gözlem: {formatDate(s.observedAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="st-muted">Açıklık bilgisi yok; gitmeden önce tesise sor.</p>
          )}
        </section>
      ) : null}

      {place.category !== 'poi' ? (
        <section className="st-tight">
          <h2>İletişim</h2>
          <p className="st-muted">İletişim kanalları bu sürümde henüz gösterilmiyor.</p>
        </section>
      ) : null}

      <p className="st-muted st-small">{place.disclaimer}</p>
    </article>
  );
}
