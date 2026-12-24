'use client';
// A-06 Bildirimler (ADM-06). Kuyruk `/bildirimler`, sonuçlananlar `#sonuclanan`, bildirimin kalıcı adresi `#<bildirim>` (uyarı
// e-postası buraya gelir), resmî yazı `#resmi-yazi`, toplu kaldırma `#acil-kaldirma[/<bildirim>]`.
import { useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { Loading, RoleNote } from '@/components/catalog/ui';
import { PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { ReportDetail } from '@/components/reports/detail';
import { NoticeForm } from '@/components/reports/notice-form';
import { NO_REPORT_FILTERS, QueueActions, ReportQueue } from '@/components/reports/queue';
import { Takedown } from '@/components/reports/takedown';
import { isId } from '@/lib/catalog';
import { useHash } from '@/lib/use-hash';

type Tab = 'bekleyen' | 'sonuclanan';

export default function ReportsPage() {
  const { m, t, allowed } = useCatalog();
  const p = t.reports;
  const [hash, go, ready] = useHash();
  const [filters, setFilters] = useState(NO_REPORT_FILTERS);
  if (!ready) return <Loading />;
  if (hash[0] === 'resmi-yazi') return <NoticeForm back={() => go()} onSaved={(r) => go(r.id)} />;
  if (hash[0] === 'acil-kaldirma') return <Takedown key={hash[1] ?? 'bos'} reportId={isId(hash[1]) ? hash[1] : undefined} back={() => go()} openReport={(id) => go(id)} />;
  if (isId(hash[0])) return <ReportDetail key={hash[0]} id={hash[0]} back={() => go()} onTakedown={() => go('acil-kaldirma', hash[0] ?? '')} />;
  const tab: Tab = hash[0] === 'sonuclanan' ? 'sonuclanan' : 'bekleyen';
  return (
    <>
      <PageHeader title={m.nav.reports} sub={p.sub} actions={<QueueActions onNotice={() => go('resmi-yazi')} onTakedown={() => go('acil-kaldirma')} />} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {allowed('adminListReports') && !allowed('adminUpdateReport') && <div className="mb-3"><RoleNote>{p.readOnly}</RoleNote></div>}
      <div className="mb-4 overflow-x-auto">
        <Tabs<Tab> label={p.tabsLabel} value={tab} onChange={(x) => { setFilters({ ...filters, status: '', assignee: '', late: '' }); go(x === 'bekleyen' ? '' : x); }} items={(['bekleyen', 'sonuclanan'] as const).map((id) => ({ id, label: p.tabs[id] }))} />
      </div>
      <ReportQueue key={tab} closed={tab === 'sonuclanan'} filters={filters} setFilters={setFilters} onOpen={(id) => go(id)} />
    </>
  );
}
