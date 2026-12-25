// Tesis ayrıntısı (U-07; PLC-01…04, WX-01…03, G-22, G-54). Biçimsiz, bilinmeyen ya da yayında olmayan kimlik aynı 404
// sayfasını alır. Hava, gökyüzü ve uyarılar ayrı akar; sayfa onları beklemez.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { type ReactNode, Suspense } from 'react';
import { policyLines } from '../../../../lib/conditions';
import { CATEGORY_LABELS, formatDate, formatDay, openOn, petSummary, subtypeLabel, unitTypeLabel, weekendDays } from '../../../../lib/places';
import { openPage, placeType } from '../../../../lib/seo';
import { apiHealth } from '../../../../lib/api-health';
import { fetchPlace, fetchRegions, fetchSite, fetchTagDictionary } from '../../../api-client';
import { inMap } from '../../../../lib/map';
import { SiteMap } from '../../../site/map';
import { Crumbs } from '../../../site/crumbs';
import { Gallery } from '../../../site/photos';
import { OutboundLinks } from '../../radar/plan-parts';
import { CardPrice, ContactList, LicenseBox, PriceLine, type TagLabels, TagList } from '../place-parts';
import { AskPlace } from './ask-place';
import { LiveConditions, LiveWeather, NatureAlerts } from './place-live';
import { GroupPlan } from '../../planlar/group-plan';
import { ReportPlace } from './report-place';

export const dynamic = 'force-dynamic';

interface Props {
  params: Promise<{ placeId: string }>;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  // Aynı istek içinde aynı fetch bir kez yapılır (istek belleği); sayfa gövdesi bunu yeniden kullanır.
  const place = await fetchPlace((await props.params).placeId);
  if (!place) return { title: 'Tesis bulunamadı — birezerve' };
  const [site, regions] = await Promise.all([fetchSite(), fetchRegions()]);
  const kind = [subtypeLabel(place.subtype) ?? CATEGORY_LABELS[place.category], place.district, regions.find((r) => r.id === place.regionId)?.name].filter(Boolean).join(', ');
  return openPage(site, { path: `/tesisler/${place.id}`, title: `${place.name}, ${place.district}`, description: place.description ?? `${place.name}: ${kind}. Belge, fiyat tarihi, hava ve yol bilgisi.`, image: (place.heroMedia ?? place.media[0])?.url ?? null });
}

export default async function PlacePage(props: Props): Promise<ReactNode> {
  const { placeId } = await props.params;
  const place = await fetchPlace(placeId);
  // PLC-01 AC1: belgesi eksik konaklama gösterilmez.
  if (!place || (place.category === 'accommodation' && !place.license)) notFound();
  const [regions, dictionary, { businessPanel }] = await Promise.all([fetchRegions(), fetchTagDictionary(), apiHealth()]);
  const region = regions.find((r) => r.id === place.regionId);
  const regionName = region?.name;
  const tagLabels: TagLabels = Object.fromEntries(dictionary.items.map((t) => [t.code, t.label]));
  const policy = policyLines(place.bookingPolicy);
  const affiliate = place.outboundLinks.filter((l) => l.kind === 'affiliate');
  const direct = place.outboundLinks.filter((l) => l.kind === 'direct');
  const open = openOn(place.seasons, weekendDays(Date.now()));
  const { lat, lon } = place.location;
  const side = place.category !== 'poi' || affiliate.length > 0;

  return (
    <article className="st-stack" itemScope itemType={placeType(place)}>
      <div className="st-tight">
        <Crumbs trail={[{ name: 'Tesisler', href: '/tesisler' }, ...(region ? [{ name: region.name, href: `/bolgeler/${region.slug}` }] : []), { name: place.name }]} />
        <h1 itemProp="name">{place.name}</h1>
        <p className="st-muted" itemProp="address" itemScope itemType="https://schema.org/PostalAddress">{[CATEGORY_LABELS[place.category], subtypeLabel(place.subtype)].filter(Boolean).join(' · ')} · <span itemProp="addressLocality">{place.district}</span>{regionName ? ` · ${regionName}` : ''}</p>
        {open === null ? null : <p><span className="st-tag">{open ? 'Bu hafta sonu açık' : 'Bu hafta sonu kapalı'}</span></p>}
        <div className="st-row st-acts">
          <a className="st-btn st-quiet" href={`https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`} target="_blank" rel="noopener noreferrer">Yol tarifi<span className="st-hidden"> (Google Haritalar, yeni sekmede açılır)</span></a>
          <a className="st-btn st-quiet" href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=14/${lat}/${lon}`} target="_blank" rel="noopener noreferrer">Haritada gör<span className="st-hidden"> (OpenStreetMap, yeni sekmede açılır)</span></a>
          {place.category === 'accommodation' || place.category === 'activity' ? <GroupPlan option={{ placeId: place.id }} title={place.name} /> : null}
        </div>
      </div>
      {place.media.length > 0 ? <Gallery items={place.media} name={place.name} /> : null}
      {place.license ? <LicenseBox license={place.license} /> : null}
      <Suspense fallback={null}><NatureAlerts placeId={place.id} /></Suspense>

      <div className={side ? 'st-aside' : 'st-stack'}>
        {side ? (
          <aside className="st-stack st-side" aria-label="Fiyat ve iletişim">
            {place.category !== 'poi' ? (
              <section className="st-card">
                <h2>İletişim ve rezervasyon</h2>
                <CardPrice place={place} />
                {place.contactChannels.length > 0 ? <ContactList items={place.contactChannels} /> : <p className="st-muted">Doğrulanmış iletişim bilgisi yok.</p>}
                <OutboundLinks links={direct} />
                {policy.map((line) => <p key={line}>{line}</p>)}
                {policy.length > 0 ? <p className="st-small st-muted">Kuralı tesis bildirdi; rezervasyonda teyit et.</p> : null}
                <p className="st-small st-muted">Rezervasyonu ve ödemeyi doğrudan tesisle yaparsın; birezerve ödeme almaz.</p>
              </section>
            ) : null}
            {affiliate.length > 0 ? (
              <section className="st-card">
                <h2>İş ortağında ayırt</h2>
                <OutboundLinks links={affiliate} />
              </section>
            ) : null}
          </aside>
        ) : null}
        <div className="st-stack">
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

          {inMap(place.location) ? (
            <section className="st-tight">
              <h2>Nerede</h2>
              <SiteMap label={`${place.name} haritada`} pins={[{ id: place.id, at: { lat, lon }, mark: '', label: place.name }]} />
            </section>
          ) : null}

          <section className="st-tight">
            <h2>Hava</h2>
            <Suspense fallback={<p className="st-muted">Hava tahmini yükleniyor…</p>}><LiveWeather placeId={place.id} /></Suspense>
          </section>
          <section className="st-tight">
            <h2>Gökyüzü ve çevre</h2>
            <Suspense fallback={<p className="st-muted">Gökyüzü bilgisi yükleniyor…</p>}><LiveConditions placeId={place.id} /></Suspense>
          </section>

          <section className="st-tight">
            <h2>Aklına takılan var mı?</h2>
            <AskPlace placeId={place.id} />
          </section>
          <ReportPlace placeId={place.id} />
          {businessPanel && place.category !== 'poi' ? <p className="st-small">Bu tesis senin mi? <Link href={`/isletme/basvuru?tesis=${place.id}`}>Yönetmek için başvur</Link></p> : null}
        </div>
      </div>

      <p className="st-muted st-small">{place.disclaimer}</p>
    </article>
  );
}
