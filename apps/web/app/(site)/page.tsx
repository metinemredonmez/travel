// Ana sayfa (U-01, G-51): ne işe yaradığı, cümleyle ya da hazır seçimlerle arama, bölgeler, güven satırı. Katalog
// yanıtları sunucuda okunur; kişiye özel hiçbir şey sunucuda çizilmez.
import { LocalPicture } from '@travel/auth-layout';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { longWeekendLabel } from '../../lib/radar';
import { openPage } from '../../lib/seo';
import { fetchClientConfig, fetchLongWeekends, fetchRegions, fetchSite, fetchTagDictionary } from '../api-client';
import { OpenTrips } from './open-trips';
import { SentenceBox } from './sentence-box';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return openPage(await fetchSite(), { path: '/', title: 'birezerve — hafta sonu planı', description: 'Nereden, kaç kişi, ne kadar yol: hava, yol ve doğrulanmış tesis bilgisiyle hazır hafta sonu planları. Grubunla oyla, masrafı paylaş.' });
}

/** Ana sayfada gösterilen istekler; hepsi arama formunda var. */
const VIBES = ['lakeside', 'seaside', 'forest', 'pet_friendly', 'campfire', 'hot_tub', 'quiet', 'family'] as const;

const TRUST = [
  { title: 'Belgesi doğrulanmış tesis', text: 'Konaklama belgesini kayıtlardan doğrulamadığımız tesisi yayınlamıyoruz.' },
  { title: 'Fiyatın tarihi yanında', text: 'Her fiyatta ne zaman ve nereden alındığı yazar. Eskiyen fiyatı göstermeyiz.' },
  { title: 'Ödeme burada değil', text: 'Rezervasyonu tesisin ya da iş ortağının kendi kanalından yaparsın.' },
] as const;

export default async function HomePage(): Promise<ReactNode> {
  const [config, regions, dictionary, weekends] = await Promise.all([fetchClientConfig(), fetchRegions(), fetchTagDictionary(), fetchLongWeekends()]);
  const labels = new Map<string, string>(dictionary.items.map((t) => [t.code, t.label]));
  const next = weekends.filter((w) => w.searchable).slice(0, 2);
  return (
    <>
      <div>
        <div className="st-hero">
          <LocalPicture photo="sisli-kamp-sabahi" lang="tr" sizes="(min-width: 72rem) 68rem, 100vw" />
          <h1>Bu hafta sonu nereye?</h1>
          <p>Nereden, kaç kişi, ne kadar yol; hava, yol ve doğrulanmış tesis bilgisiyle hazır planlar çıkaralım.</p>
        </div>
        <section className="st-card st-over" aria-labelledby="ara">
          <h2 id="ara">Plan bul</h2>
          {config.search.freeText ? <SentenceBox /> : null}
          <div className="st-chips">
            <a className="st-chip" href="/radar?zaman=bu">Bu hafta sonu</a>
            <a className="st-chip" href="/radar?zaman=gelecek">Gelecek hafta sonu</a>
            {next.map((w) => <a key={w.startsOn} className="st-chip" href={`/radar?zaman=${w.startsOn}`}>{longWeekendLabel(w)}</a>)}
          </div>
          <p className="st-row"><a className={config.search.freeText ? 'st-btn st-quiet' : 'st-btn'} href="/radar">Ayrıntılı ara</a></p>
        </section>
      </div>

      <OpenTrips />

      <section className="st-stack" aria-labelledby="istek">
        <h2 id="istek">Canın ne istiyor?</h2>
        <div className="st-chips">
          {VIBES.filter((v) => labels.has(v)).map((v) => <a key={v} className="st-chip" href={`/radar?istek=${v}`}>{labels.get(v)}</a>)}
        </div>
      </section>

      <section className="st-stack" aria-labelledby="bolgeler">
        <h2 id="bolgeler">Bölgeler</h2>
        <ul className="st-grid">
          {regions.map((r) => (
            <li key={r.id} className="st-card">
              <h3><a href={`/bolgeler/${r.slug}`}>{r.name}</a></h3>
              {r.coverageNote ? <p className="st-muted">{r.coverageNote}</p> : null}
              <p className="st-row">
                <a className="st-btn st-quiet" href={`/radar?bolge=${r.id}`} aria-label={`${r.name} için plan bul`}>Plan bul</a>
                <a className="st-btn st-quiet" href={`/tesisler?regionId=${r.id}`} aria-label={`${r.name} tesisleri`}>Tesisler</a>
              </p>
            </li>
          ))}
        </ul>
        <p className="st-muted st-small">Şimdilik yalnız bu bölgelerde tesis topluyoruz.</p>
      </section>

      <section aria-labelledby="guven">
        <h2 id="guven" className="st-hidden">Neden birezerve</h2>
        <ul className="st-grid">
          {TRUST.map((t) => (
            <li key={t.title} className="st-card st-flat">
              <h3>{t.title}</h3>
              <p className="st-muted">{t.text}</p>
            </li>
          ))}
        </ul>
      </section>

      {config.signIn.inviteRequired ? (
        <p className="st-note">Kapalı betadayız: hesap açmak için davet gerekiyor. <a href="/bekleme-listesi">Bekleme listesine katıl</a></p>
      ) : null}
    </>
  );
}
