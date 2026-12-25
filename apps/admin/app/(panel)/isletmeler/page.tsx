'use client';
// A-26 İşletmeler (G-107; docs/58): başvurular `/isletmeler`, başvurunun kalıcı adresi `#<başvuru>`, tesis üyeleri `#uyeler`.
import { useState } from 'react';
import { ClaimDetail } from '@/components/business/claim-detail';
import { ClaimQueue } from '@/components/business/claims';
import { MemberList } from '@/components/business/members';
import { useCatalog } from '@/components/catalog/hooks';
import { Loading } from '@/components/catalog/ui';
import { PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { isId } from '@/lib/catalog';
import { useHash } from '@/lib/use-hash';

type Tab = 'basvurular' | 'uyeler';

export default function BusinessPage() {
  const { m, t } = useCatalog();
  const p = t.business;
  const [hash, go, ready] = useHash();
  const [status, setStatus] = useState('submitted');
  if (!ready) return <Loading />;
  if (isId(hash[0])) return <ClaimDetail key={hash[0]} id={hash[0]} back={() => go()} />;
  const tab: Tab = hash[0] === 'uyeler' ? 'uyeler' : 'basvurular';
  return (
    <>
      <PageHeader title={m.nav.business} sub={p.sub} />
      <div className="mb-4 overflow-x-auto">
        <Tabs<Tab> label={p.tabsLabel} value={tab} onChange={(x) => go(x === 'basvurular' ? '' : x)} items={(['basvurular', 'uyeler'] as const).map((id) => ({ id, label: p.tabs[id] }))} />
      </div>
      {tab === 'uyeler' ? <MemberList onClaim={(id) => go(id)} /> : <ClaimQueue status={status} setStatus={setStatus} onOpen={(id) => go(id)} />}
    </>
  );
}
