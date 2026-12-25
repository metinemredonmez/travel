'use client';
// A-26 İşletmeler (G-107; docs/58): başvurular `/isletmeler`, başvurunun kalıcı adresi `#<başvuru>`, öneriler `#oneriler`, önerinin
// adresi `#oneriler/<öneri>`, tesis üyeleri `#uyeler`. Editör yalnız önerileri görür: başvuru ve üyelik doğrulayıcının işidir (AZ-05).
import { useState } from 'react';
import { ChangeDetail } from '@/components/business/change-detail';
import { type ChangeFilter, ChangeQueue } from '@/components/business/changes';
import { ClaimDetail } from '@/components/business/claim-detail';
import { ClaimQueue } from '@/components/business/claims';
import { MemberList } from '@/components/business/members';
import { useCatalog } from '@/components/catalog/hooks';
import { Loading } from '@/components/catalog/ui';
import { PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { isId } from '@/lib/catalog';
import { useHash } from '@/lib/use-hash';

type Tab = 'basvurular' | 'oneriler' | 'uyeler';

export default function BusinessPage() {
  const { m, t, allowed } = useCatalog();
  const p = t.business;
  const [hash, go, ready] = useHash();
  const [status, setStatus] = useState('submitted');
  const [filter, setFilter] = useState<ChangeFilter>({ status: 'pending', kind: '' });
  if (!ready) return <Loading />;
  const tabs: Tab[] = allowed('adminListBusinessClaims') ? ['basvurular', 'oneriler', 'uyeler'] : ['oneriler'];
  if (hash[0] === 'oneriler' && isId(hash[1])) return <ChangeDetail key={hash[1]} id={hash[1]} back={() => go('oneriler')} />;
  if (isId(hash[0]) && tabs.includes('basvurular')) return <ClaimDetail key={hash[0]} id={hash[0]} back={() => go()} />;
  const tab = tabs.find((x) => x === hash[0]) ?? tabs[0];
  return (
    <>
      <PageHeader title={m.nav.business} sub={p.sub} />
      {tabs.length > 1 && (
        <div className="mb-4 overflow-x-auto">
          <Tabs<Tab> label={p.tabsLabel} value={tab ?? 'oneriler'} onChange={(x) => go(x === 'basvurular' ? '' : x)} items={tabs.map((id) => ({ id, label: p.tabs[id] }))} />
        </div>
      )}
      {tab === 'uyeler' ? <MemberList onClaim={(id) => go(id)} /> : tab === 'oneriler' ? <ChangeQueue filter={filter} setFilter={setFilter} onOpen={(id) => go('oneriler', id)} /> : <ClaimQueue status={status} setStatus={setStatus} onOpen={(id) => go(id)} />}
    </>
  );
}
