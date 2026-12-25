'use client';
// A-15 AI yönetimi (ADM-11): durum, kullanım, çağrı kaydı, bütçe ve model fiyatı. Bölüm ve süzgeç adreste durur.
import { useCatalog } from '@/components/catalog/hooks';
import { Loading } from '@/components/catalog/ui';
import { Budget } from '@/components/ai/budget';
import { Calls } from '@/components/ai/calls';
import { Prices } from '@/components/ai/prices';
import { Status } from '@/components/ai/status';
import { Usage } from '@/components/ai/usage';
import { PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { AI_TABS, type AiTab } from '@/lib/ai';
import { useHash } from '@/lib/use-hash';

export default function AiPage() {
  const { m, t } = useCatalog();
  const p = t.ai;
  const [hash, go, ready] = useHash();
  if (!ready) return <Loading />;
  const tab: AiTab = AI_TABS.find((x) => x === hash[0]) ?? 'durum';
  const rest = hash.slice(1);
  return (
    <>
      <PageHeader title={m.nav.ai} sub={p.sub} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      <div className="mb-4 overflow-x-auto">
        <Tabs<AiTab> label={p.tabsLabel} value={tab} onChange={(x) => go(x)} items={AI_TABS.map((id) => ({ id, label: p.tabs[id] }))} />
      </div>
      {tab === 'durum' && <Status onGo={go} />}
      {tab === 'kullanim' && <Usage onGo={go} />}
      {tab === 'istekler' && <Calls filter={rest} onGo={go} />}
      {tab === 'butce' && <Budget />}
      {tab === 'fiyatlar' && <Prices item={rest} onItem={(...parts) => go('fiyatlar', ...parts)} />}
    </>
  );
}
