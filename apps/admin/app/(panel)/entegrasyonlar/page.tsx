'use client';
// A-16 Entegrasyonlar ve güvenlik: dış bağlantıların durumu ve güvenlik olayları (ADM-12), giriş yollarının anahtarları (ADM-16).
// Bölüm ve süzgeç adreste durur.
import { useCatalog } from '@/components/catalog/hooks';
import { Loading } from '@/components/catalog/ui';
import { PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { Connections } from '@/components/integrations/connections';
import { LoginMethods } from '@/components/integrations/login-methods';
import { Security } from '@/components/integrations/security';
import { INTEGRATION_TABS, type IntegrationTab } from '@/lib/integrations';
import { useHash } from '@/lib/use-hash';

export default function IntegrationsPage() {
  const { m, t } = useCatalog();
  const p = t.integrations;
  const [hash, go, ready] = useHash();
  if (!ready) return <Loading />;
  const tab: IntegrationTab = INTEGRATION_TABS.find((x) => x === hash[0]) ?? 'durum';
  return (
    <>
      <PageHeader title={m.nav.integrations} sub={p.sub} />
      <div className="mb-4 overflow-x-auto">
        <Tabs<IntegrationTab> label={p.tabsLabel} value={tab} onChange={(x) => go(x)} items={INTEGRATION_TABS.map((id) => ({ id, label: p.tabs[id] }))} />
      </div>
      {tab === 'durum' && <Connections />}
      {tab === 'giris' && <LoginMethods />}
      {tab === 'guvenlik' && <Security filter={hash.slice(1)} onGo={(...parts) => go('guvenlik', ...parts)} />}
    </>
  );
}
