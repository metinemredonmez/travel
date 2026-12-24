'use client';
// A-05 Belge doğrulama (ADM-02; İL-01): konaklamaların belge durumu, süresi en yakın olan önce. Satır, tesisin belge
// ekranını kalıcı adresle açar (`#<tesis>`); doğrulama ve geçmiş orada.
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { useCatalog, useLoad } from '@/components/catalog/hooks';
import { GuardedLink, LeaveGuard } from '@/components/catalog/leave-guard';
import { LicensePanel } from '@/components/catalog/license-panel';
import { useSearchText } from '@/components/catalog/place-list';
import { CsvButton, EmptyState, LicensePill, Loading, LoadError, RoleNote, StatusPill } from '@/components/catalog/ui';
import { type Column, DataTable, Icons, PageHeader } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api, type LicenseListItem } from '@/lib/api';
import { isId } from '@/lib/catalog';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { downloadCsv } from '@/lib/csv';
import { useHash } from '@/lib/use-hash';
import { usePages } from '@/lib/use-pages';

type Row = LicenseListItem & { id: string };

export default function LicensesPage() {
  const [hash, go, ready] = useHash();
  const [filters, setFilters] = useState({ q: '', status: '' });
  if (!ready) return <Loading />;
  if (isId(hash[0])) return <LicenseDetail key={hash[0]} id={hash[0]} back={() => go()} />;
  return <LicenseList filters={filters} setFilters={setFilters} open={(id) => go(id)} />;
}

function LicenseList({ filters, setFilters, open }: { filters: { q: string; status: string }; setFilters: (f: { q: string; status: string }) => void; open: (id: string) => void }) {
  const { m, t, c, day, handle, allowed } = useCatalog();
  const p = t.licenses;
  const q = useSearchText(filters.q);
  const { status } = filters;
  const fetcher = useCallback(
    async (cursor?: string) => {
      const page = await api.licenses({ q, status, cursor });
      return { ...page, items: page.items.map((x): Row => ({ ...x, id: x.placeId })) };
    },
    [q, status],
  );
  const pages = usePages(fetcher, handle);
  const filtered = q !== '' || status !== '';
  const clear = () => setFilters({ q: '', status: '' });
  const columns: Column<Row>[] = [
    { key: 'place', label: p.place, sort: (x) => x.placeName, render: (x) => <span className="flex flex-col"><span className="ig-cell-main">{x.placeName}</span><span className="ig-muted text-xs">{x.regionName}</span></span> },
    { key: 'status', label: p.status, sort: (x) => x.status, render: (x) => <LicensePill status={x.status} /> },
    { key: 'type', label: t.licensePanel.type, sort: (x) => x.license?.licenseType ?? '', render: (x) => (x.license ? codeText(c.licenseType, x.license.licenseType) : <span className="ig-muted">{m.ops.none}</span>) },
    { key: 'number', label: t.licensePanel.number, render: (x) => x.license?.licenseNumber ?? <span className="ig-muted">{m.ops.none}</span> },
    { key: 'expires', label: t.licensePanel.expires, sort: (x) => x.license?.expiresAt ?? '9999', render: (x) => (x.license?.expiresAt ? day(x.license.expiresAt) : <span className="ig-muted">{m.ops.none}</span>) },
    { key: 'live', label: p.placeStatus, sort: (x) => x.placeStatus, render: (x) => <StatusPill status={x.placeStatus} /> },
  ];
  const exportCsv = (rows: Row[]) =>
    downloadCsv('belgeler.csv', [p.place, p.region, p.status, t.licensePanel.type, t.licensePanel.number, t.licensePanel.holder, t.licensePanel.verifiedAt, t.licensePanel.nextDue, t.licensePanel.expires, p.placeStatus], rows.map((x) => [
      x.placeName, x.regionName, codeText(c.license, x.status), codeText(c.licenseType, x.license?.licenseType), x.license?.licenseNumber ?? '', x.license?.holderName ?? '', x.license?.verifiedAt ?? '', x.license?.nextDueAt ?? '', x.license?.expiresAt ?? '', codeText(c.placeStatus, x.placeStatus),
    ]));

  return (
    <>
      <PageHeader
        title={m.nav.licenses} sub={p.sub}
        actions={
          <button type="button" className="ig-btn" onClick={() => void pages.reload()}>
            <Icons.Refresh size={16} />
            {m.overview.refresh}
          </button>
        }
      />
      {!allowed('adminVerifyLicense') && <div className="mb-3"><RoleNote>{t.roleNotes.verify}</RoleNote></div>}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="ig-label min-w-60">
          {p.search}
          <input className="ig-field" type="search" value={filters.q} maxLength={60} placeholder={p.searchHint} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
        </label>
        <FilterSelect label={p.status} value={status} onChange={(v) => setFilters({ ...filters, status: v })} options={codeOptions(c.license)} />
        {filtered && <button type="button" className="ig-btn" onClick={clear}>{t.clearFilters}</button>}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <DataTable<Row> title={p.table} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => open(x.id)} toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />} />
          : filtered ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={<button type="button" className="ig-btn" onClick={clear}>{t.clearFilters}</button>} />
          : <EmptyState title={p.emptyTitle} text={p.emptyText} action={<Link className="ig-btn" href="/tesisler">{t.goToPlaces}</Link>} />
        }
      </PagedList>
    </>
  );
}

function LicenseDetail({ id, back }: { id: string; back: () => void }) {
  const { m, t } = useCatalog();
  const load = useCallback(() => api.place(id), [id]);
  const { data: place, error, reload } = useLoad(load);
  const [unsaved, setUnsaved] = useState(false);
  const button = <button type="button" className="ig-btn" onClick={back}><Icons.ChevronsLeft size={16} />{t.licenses.back}</button>;
  if (error !== null && place === null) return <><PageHeader title={m.nav.licenses} actions={button} /><LoadError error={error} onRetry={() => void reload()} /></>;
  if (place === null) return <Loading />;
  return (
    <>
      <PageHeader
        title={place.name} sub={`${place.district}, ${place.province} · ${place.regionName}`}
        actions={<>{button}<GuardedLink className="ig-btn" href={`/tesisler#${place.id}/belge`}>{t.openPlace}<Icons.ChevronRight size={16} /></GuardedLink></>}
      />
      <LeaveGuard unsaved={unsaved} />
      <div className="mb-4 flex items-center gap-2"><StatusPill status={place.status} /></div>
      {place.category === 'accommodation' ? <LicensePanel placeId={place.id} placeName={place.name} archived={place.status === 'archived'} onChanged={() => reload(true)} onUnsaved={setUnsaved} /> : <RoleNote>{t.licenses.onlyAccommodation}</RoleNote>}
    </>
  );
}
