// Weekend Radar arama formu (U-02; RAD-01…04, AI-01). Sözlükler sunucuda okunur; arama tarayıcıdan yapılır, böylece hız
// sınırı ve oturum kişinin kendisine işler.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { fetchClientConfig, fetchLongWeekends, fetchRegions, fetchTagDictionary } from '../../api-client';
import { isPlaceId } from '../../../lib/places';
import { MySearches } from './my-searches';
import { RadarForm } from './radar-form';

export const metadata: Metadata = { title: 'Plan bul — birezerve' };
export const dynamic = 'force-dynamic';

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function RadarPage(props: Props): Promise<ReactNode> {
  const [params, config, regions, dictionary, weekends] = await Promise.all([
    props.searchParams, fetchClientConfig(), fetchRegions(), fetchTagDictionary(), fetchLongWeekends(),
  ]);
  const one = (name: string): string => (typeof params[name] === 'string' ? params[name] : '');
  const edit = one('duzenle');
  return (
    <>
      <div className="st-tight">
        <h1>Hafta sonu planı bul</h1>
        <p className="st-muted">Yalnız çıkış noktasını seçmen yeter; geri kalanı istersen değiştir.</p>
      </div>
      <RadarForm
        regions={regions.map((r) => ({ id: r.id, name: r.name }))}
        tags={dictionary.items.map((t) => ({ code: t.code, label: t.label, group: t.group }))}
        weekends={weekends.filter((w) => w.searchable).slice(0, 3)}
        config={config}
        start={{ when: one('zaman'), tag: one('istek'), region: one('bolge'), edit: isPlaceId(edit) ? edit : '' }}
      />
      <MySearches tagLabels={Object.fromEntries(dictionary.items.map((t) => [t.code, t.label]))} />
    </>
  );
}
