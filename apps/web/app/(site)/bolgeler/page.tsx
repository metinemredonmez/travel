// Bölgeler (U-41): tesis topladığımız yerlerin listesi.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { openPage } from '../../../lib/seo';
import { fetchRegions, fetchSite } from '../../api-client';
import { Crumbs } from '../../site/crumbs';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const [site, regions] = await Promise.all([fetchSite(), fetchRegions()]);
  return openPage(site, { path: '/bolgeler', title: 'Hafta sonu bölgeleri', description: `Tesislerini elle topladığımız ve doğruladığımız bölgeler: ${regions.map((r) => r.name).join(', ')}.` });
}

export default async function RegionsPage(): Promise<ReactNode> {
  const regions = await fetchRegions();
  return (
    <section className="st-stack">
      <div className="st-tight">
        <Crumbs trail={[{ name: 'Ana sayfa', href: '/' }, { name: 'Bölgeler' }]} />
        <h1>Bölgeler</h1>
        <p className="st-muted">Şimdilik yalnız bu bölgelerde tesis topluyoruz. Her konaklamanın belgesini kayıtlardan doğruluyoruz.</p>
      </div>
      <ul className="st-grid">
        {regions.map((r) => (
          <li key={r.id} className="st-card">
            <h2><a href={`/bolgeler/${r.slug}`}>{r.name}</a></h2>
            {r.coverageNote ? <p className="st-muted">{r.coverageNote}</p> : null}
            <p className="st-row"><a className="st-btn st-quiet" href={`/radar?bolge=${r.id}`} aria-label={`${r.name} için plan bul`}>Plan bul</a></p>
          </li>
        ))}
      </ul>
    </section>
  );
}
