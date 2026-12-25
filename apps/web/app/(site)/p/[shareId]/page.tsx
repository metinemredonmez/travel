// Paylaşılan plan (U-05; PLC-06): salt okunur, giriş istemez. Paylaşanın kimliği, çıkış noktası, bütçesi ve puan yoktur;
// bilinmeyen ve süresi geçen bağlantı aynı 404 sayfasını alır (AZ-04).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { formatDate, formatRange } from '../../../../lib/places';
import { planTitle } from '../../../../lib/radar';
import { fetchSharedPlan } from '../../../api-client';
import { CostList, Nearby, PlanPlacesMap, Stay, Timeline, Warnings, WeatherDays } from '../../radar/plan-parts';

export const dynamic = 'force-dynamic';

interface Props { params: Promise<{ shareId: string }> }

export async function generateMetadata(props: Props): Promise<Metadata> {
  const share = await fetchSharedPlan((await props.params).shareId);
  // Paylaşım adresi arama motoruna kapalıdır; başlık ve özet mesajlaşma uygulamalarındaki önizleme içindir.
  const robots = { index: false, follow: false };
  if (!share) return { title: 'Plan bulunamadı — birezerve', robots };
  const { plan } = share;
  const title = `${planTitle(plan)} — birezerve`;
  const nights = plan.accommodation?.nights;
  const description = [plan.region.name, nights ? `${nights} gece` : 'günübirlik', plan.cost.perPerson ? `kişi başı tahmini ${formatRange(plan.cost.perPerson)}` : null].filter(Boolean).join(' · ');
  return { title, description, robots, openGraph: { title, description, siteName: 'birezerve', locale: 'tr_TR', type: 'website' } };
}

export default async function SharedPlanPage(props: Props): Promise<ReactNode> {
  const share = await fetchSharedPlan((await props.params).shareId);
  if (!share) notFound();
  const { plan } = share;
  const stay = plan.accommodation;
  return (
    <article className="st-stack">
      <div className="st-tight">
        <p className="st-muted">Seninle bir plan paylaşıldı</p>
        <h1>{planTitle(plan)}</h1>
        <p className="st-muted">{[plan.region.name, stay ? `${stay.nights} gece` : 'Günübirlik', stay?.place.district].filter(Boolean).join(' · ')}</p>
        {plan.cost.perPerson ? <p>Kişi başı (tahmini) <strong>{formatRange(plan.cost.perPerson)}</strong></p> : null}
        <p className="st-row"><a className="st-btn" href={`/radar?bolge=${plan.region.id}`}>Kendi planını bul</a></p>
      </div>
      <Warnings items={plan.warnings} info />
      {stay ? <Stay stay={stay} links={plan.outboundLinks} /> : null}
      <section className="st-tight" aria-labelledby="program">
        <h2 id="program">Program</h2>
        <Timeline plan={plan} />
        <p className="st-small st-muted">Yol süresi çıkış yerine göre değişir; burada yazmaz.</p>
      </section>
      <PlanPlacesMap plan={{ accommodation: plan.accommodation, activities: plan.activities, food: plan.food }} />
      <Nearby id="yapilacaklar" title="Yapılacaklar" items={plan.activities} links={plan.outboundLinks} />
      <Nearby id="yeme-icme" title="Yeme içme" items={plan.food} links={plan.outboundLinks} />
      <section className="st-tight" aria-labelledby="hava"><h2 id="hava">Hava</h2><WeatherDays weather={plan.weather} /></section>
      <section className="st-tight" aria-labelledby="maliyet"><h2 id="maliyet">Maliyet</h2><CostList cost={plan.cost} /></section>
      <p className="st-small st-muted">Paylaşım tarihi: {formatDate(share.createdAt)}. Bağlantı {formatDate(share.expiresAt)} tarihine kadar açık. {plan.disclaimer}</p>
    </article>
  );
}
