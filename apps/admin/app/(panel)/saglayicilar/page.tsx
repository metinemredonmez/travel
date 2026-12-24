'use client';
// A-23 Sağlayıcılar (ADM-18): bağlantı ve anahtar, ürün arama, bağlı ürünler, satış bildirimleri ve çağrı kaydı. Bölüm ve
// açık kayıt adreste durur: `#urunler/<id>`. Şimdilik tek sağlayıcı var (Viator).
import { useCatalog, useLoad } from '@/components/catalog/hooks';
import { LoadError, Loading } from '@/components/catalog/ui';
import { PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { Bookings } from '@/components/providers/bookings';
import { Calls } from '@/components/providers/calls';
import { Connection } from '@/components/providers/connection';
import { Products } from '@/components/providers/products';
import { Search } from '@/components/providers/search';
import { api } from '@/lib/api';
import { PROVIDER_TABS, type ProviderTab } from '@/lib/providers';
import { useHash } from '@/lib/use-hash';

export default function ProvidersPage() {
  const { m, t } = useCatalog();
  const p = t.providers;
  const [hash, go, ready] = useHash();
  const { data, error, reload } = useLoad(api.offerProviders);
  if (!ready) return <Loading />;
  const tab: ProviderTab = PROVIDER_TABS.find((x) => x === hash[0]) ?? 'baglanti';
  const onItem = (item?: string) => go(tab, item ?? '');
  const provider = data?.[0];
  const changed = () => reload(true);
  return (
    <>
      <PageHeader title={m.nav.providers} sub={p.sub} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      <div className="mb-4 overflow-x-auto">
        <Tabs<ProviderTab> label={p.tabsLabel} value={tab} onChange={(x) => go(x)} items={PROVIDER_TABS.map((id) => ({ id, label: p.tabs[id] }))} />
      </div>
      {error !== null && provider === undefined ? <LoadError error={error} onRetry={() => void reload()} />
      : provider === undefined ? <Loading />
      : (
        <>
          {tab === 'baglanti' && <Connection provider={provider} onChanged={changed} />}
          {/* Aramanın sonucu sekme değişince kaybolmasın diye gizlenir, kaldırılmaz. */}
          <div hidden={tab !== 'urun-bul'}><Search provider={provider} onLinked={() => void changed()} onConnection={() => go('baglanti')} /></div>
          {tab === 'urunler' && <Products provider={provider} item={hash[1]} onItem={onItem} onFind={() => go('urun-bul')} onChanged={() => void changed()} />}
          {tab === 'satislar' && <Bookings item={hash[1]} onItem={onItem} />}
          {tab === 'cagrilar' && <Calls item={hash[1]} onItem={onItem} />}
        </>
      )}
    </>
  );
}
