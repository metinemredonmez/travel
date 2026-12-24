'use client';
// A-12 Kapalı beta (ADM-09, ACC-03): davet kodları ve bekleme listesi. Bölüm ve açık kayıt adreste durur:
// `#davet-kodlari/<kimlik>`, `#davet-kodlari/yeni`. Üretilen kod adrese yazılmaz.
import { Codes } from '@/components/beta/codes';
import { Waitlist } from '@/components/beta/waitlist';
import { useCatalog, useLoad } from '@/components/catalog/hooks';
import { GuardedLink } from '@/components/catalog/leave-guard';
import { Loading } from '@/components/catalog/ui';
import { Icons, PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { api } from '@/lib/api';
import { BETA_TABS, type BetaTab } from '@/lib/beta';
import { useHash } from '@/lib/use-hash';

const NEW = 'yeni';

export default function BetaPage() {
  const { m, t } = useCatalog();
  const p = t.beta;
  const [hash, go, ready] = useHash();
  const { data: flags } = useLoad(api.flags);
  if (!ready) return <Loading />;
  const tab: BetaTab = BETA_TABS.find((x) => x === hash[0]) ?? 'davet-kodlari';
  const onItem = (item?: string) => go(tab, item ?? '');
  return (
    <>
      <PageHeader title={m.nav.beta} sub={p.sub} actions={tab === 'davet-kodlari' ? <button type="button" className="ig-primary" onClick={() => go(tab, NEW)}><Icons.Plus size={16} />{p.codes.add}</button> : undefined} />
      {flags?.find((f) => f.key === 'beta.invite_required')?.enabled === false && (
        <p role="status" className="mb-4 max-w-prose text-sm text-fu-negative-text">
          {p.open} <GuardedLink className="text-fu-accent-text hover:underline" href="/ayarlar">{p.openLink}</GuardedLink>
        </p>
      )}
      <div className="mb-4 overflow-x-auto">
        <Tabs<BetaTab> label={p.tabsLabel} value={tab} onChange={(x) => go(x)} items={BETA_TABS.map((id) => ({ id, label: p.tabs[id] }))} />
      </div>
      {tab === 'davet-kodlari' && <Codes item={hash[1] === NEW ? undefined : hash[1]} onItem={onItem} adding={hash[1] === NEW} onAdding={(on) => onItem(on ? NEW : undefined)} />}
      {tab === 'bekleme-listesi' && <Waitlist item={hash[1]} onItem={onItem} />}
    </>
  );
}
