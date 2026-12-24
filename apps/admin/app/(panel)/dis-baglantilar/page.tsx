'use client';
// A-13 Dış bağlantılar (ADM-05): bağlantılar, affiliate partnerler ve izinli alan adları. Bölüm ve açık kayıt adreste durur:
// `#partnerler/<id>`. Onay bekleyen alan adı sayısı sekmede yazar.
import { useCallback } from 'react';
import { useCatalog, useLoad } from '@/components/catalog/hooks';
import { Loading } from '@/components/catalog/ui';
import { PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { Domains } from '@/components/outbound/domains';
import { LinkTable } from '@/components/outbound/links';
import { Partners } from '@/components/outbound/partners';
import { api } from '@/lib/api';
import { OUTBOUND_TABS, type OutboundTab } from '@/lib/outbound';
import { useHash } from '@/lib/use-hash';

export default function OutboundPage() {
  const { m, t } = useCatalog();
  const o = t.outbound;
  const [hash, go, ready] = useHash();
  const load = useCallback(() => api.domainRequests({ status: 'pending' }), []);
  const { data: pending, reload } = useLoad(load);
  if (!ready) return <Loading />;
  const tab: OutboundTab = OUTBOUND_TABS.find((x) => x === hash[0]) ?? 'baglantilar';
  const onItem = (item?: string) => go(tab, item ?? '');
  const waiting = pending?.items.length ?? 0;
  const changed = () => void reload(true);
  return (
    <>
      <PageHeader title={m.nav.outbound} sub={o.sub} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{o.lead}</p>
      <div className="mb-4 overflow-x-auto">
        <Tabs<OutboundTab> label={o.tabsLabel} value={tab} onChange={(x) => go(x)} items={OUTBOUND_TABS.map((id) => ({ id, label: o.tabs[id], ...(id === 'alan-adlari' && waiting > 0 ? { count: waiting } : {}) }))} />
      </div>
      {tab === 'baglantilar' && <LinkTable item={hash[1]} onItem={onItem} />}
      {tab === 'partnerler' && <Partners item={hash[1]} onItem={onItem} onChanged={changed} />}
      {tab === 'alan-adlari' && <Domains item={hash[1]} onItem={onItem} onChanged={changed} />}
    </>
  );
}
