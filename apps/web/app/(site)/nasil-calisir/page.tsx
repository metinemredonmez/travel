// Nasıl çalışır (U-40): aramadan gruba kadar akış ve veriyi nereden aldığımız. Yalnız bugün çalışan işler anlatılır.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { openPage } from '../../../lib/seo';
import { fetchClientConfig, fetchSite } from '../../api-client';
import { Crumbs } from '../../site/crumbs';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return openPage(await fetchSite(), { path: '/nasil-calisir', title: 'Nasıl çalışır', description: 'Hafta sonu planı nasıl çıkar: yol, hava, bütçe ve isteklerin; doğrulanmış tesisler; grup oylaması ve masraf paylaşımı.' });
}

export default async function HowPage(): Promise<ReactNode> {
  const config = await fetchClientConfig();
  const steps = [
    { title: 'Ne istediğini söyle', text: `Nereden çıkıyorsun, kaç kişisiniz, en çok kaç saat yol, ne kadar bütçe. ${config.search.freeText ? 'İstersen tek cümle yaz; biz forma çeviririz, sen kontrol edersin.' : 'Hazır seçimlerle birkaç dokunuş yeter.'}` },
    { title: 'Hazır planlara bak', text: 'Yol süresi, hava tahmini, fiyat ve isteklerin birlikte puanlanır. Her planın yanında neden o sırada olduğu yazar; sıralama satılmaz.' },
    { title: 'Grubunla karar ver', text: 'Planı bağlantıyla paylaş. Arkadaşların üye olmadan tarih ve yer için oy verir, bütçesini ve kısıtlarını yazar.' },
    { title: 'Masrafı paylaş', text: 'Kim ne ödedi yaz; kimin kime ne kadar borcu var, en az ödemeyle çıkar.' },
  ];
  const sources = [
    { term: 'Tesis bilgisi', text: 'Elle toplanır ve tesisle doğrulanır. Konaklama belgesini doğrulamadığımız yer yayınlanmaz.' },
    { term: 'Fiyat', text: 'Alındığı tarih ve kaynağıyla yazar. 45 günü geçince uyarır, 90 günü geçince göstermeyiz.' },
    { term: 'Hava', text: 'Open-Meteo tahmini. Uzak tarihlerde güven düşer, sıralamadaki etkisi azalır.' },
    { term: 'Yol ve harita', text: 'OpenStreetMap verisiyle hesaplanır. Trafik hesapta yoktur.' },
    { term: 'Rezervasyon', text: 'Tesisin ya da iş ortağının kendi kanalından yaparsın. Ödeme almayız. Bağlantıdan komisyon alıyorsak yanında yazar.' },
  ];
  return (
    <article className="st-stack">
      <div className="st-tight">
        <Crumbs trail={[{ name: 'Ana sayfa', href: '/' }, { name: 'Nasıl çalışır' }]} />
        <h1>Nasıl çalışır</h1>
      </div>
      <ol className="st-grid">
        {steps.map((s, i) => <li key={s.title} className="st-card"><h2>{i + 1}. {s.title}</h2><p className="st-muted">{s.text}</p></li>)}
      </ol>
      <section className="st-tight" aria-labelledby="kaynak">
        <h2 id="kaynak">Bilgiyi nereden alıyoruz</h2>
        <dl className="st-list st-divided">{sources.map((s) => <div key={s.term} className="st-tight"><dt>{s.term}</dt><dd className="st-muted">{s.text}</dd></div>)}</dl>
      </section>
      <p className="st-row"><a className="st-btn" href="/radar">Plan bul</a><a className="st-btn st-quiet" href="/bolgeler">Bölgelere bak</a></p>
    </article>
  );
}
