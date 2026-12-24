'use client';
// A-02 Tesis listesi (ADM-01): arama, süzgeç ve sıralama sunucuda; satır tesisin kalıcı adresini açar.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { type Column, DataTable, Icons, PageHeader } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { type AdminPlace, api } from '@/lib/api';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { downloadCsv } from '@/lib/csv';
import { usePages } from '@/lib/use-pages';
import { optionText, useCatalog, useOptions } from './hooks';
import { CsvButton, EmptyState, FreshnessPill, LicensePill, RoleNote, StatusPill } from './ui';

export interface PlaceFilters {
  q: string;
  status: string;
  regionId: string;
  category: string;
  license: string;
  freshness: string;
  sort: string;
}
export const NO_FILTERS: PlaceFilters = { q: '', status: '', regionId: '', category: '', license: '', freshness: '', sort: 'updated' };

/** Yazarken her harfte istek atılmaz; iki harften kısa arama gönderilmez (sözleşme: 2–60). */
export function useSearchText(q: string): string {
  const [text, setText] = useState(q.trim().length >= 2 ? q.trim() : '');
  useEffect(() => {
    const next = q.trim().length >= 2 ? q.trim() : '';
    const timer = setTimeout(() => setText(next), 300);
    return () => clearTimeout(timer);
  }, [q]);
  return text;
}

export function PlaceList({ filters, setFilters, open }: { filters: PlaceFilters; setFilters: (f: PlaceFilters) => void; open: (id: string) => void }) {
  const { m, t, c, number, time, handle, allowed } = useCatalog();
  const p = t.places;
  const { options } = useOptions();
  const q = useSearchText(filters.q);
  const { status, regionId, category, license, freshness, sort } = filters;
  const fetcher = useCallback(
    (cursor?: string) => api.places({ q, status, regionId, category, license, freshness, sort, cursor }),
    [q, status, regionId, category, license, freshness, sort],
  );
  const pages = usePages(fetcher, handle);
  const set = (patch: Partial<PlaceFilters>) => setFilters({ ...filters, ...patch });
  const filtered = q !== '' || [status, regionId, category, license, freshness].some((v) => v !== '');
  const canCreate = allowed('adminCreatePlace');
  const missing = (x: AdminPlace) => x.blockers.filter((b) => b.stage === 'submit').length;
  const subtype = useCallback((x: AdminPlace) => optionText(c.subtype, options?.subtypes, x.subtype), [c, options]);
  const licenseOf = (x: AdminPlace) => (x.category !== 'accommodation' ? null : (x.license?.verificationStatus ?? 'missing'));

  const columns = useMemo<Column<AdminPlace>[]>(
    () => [
      {
        key: 'name', label: p.name, sort: (x) => x.name,
        render: (x) => (
          <span className="flex flex-col">
            <span className="ig-cell-main">{x.name}</span>
            <span className="ig-muted text-xs">{codeText(c.category, x.category)} · {subtype(x)}</span>
          </span>
        ),
      },
      {
        key: 'region', label: p.region, sort: (x) => `${x.regionName} ${x.district}`,
        render: (x) => <span className="flex flex-col"><span>{x.regionName}</span><span className="ig-muted text-xs">{x.district}, {x.province}</span></span>,
      },
      {
        key: 'status', label: m.ops.status, sort: (x) => x.status,
        render: (x) => (
          <span className="flex flex-col items-start gap-1">
            <StatusPill status={x.status} />
            {x.hasUnpublishedChanges && x.status === 'published' && <span className="ig-muted text-xs">{p.unpublished}</span>}
          </span>
        ),
      },
      { key: 'license', label: p.license, render: (x) => { const s = licenseOf(x); return s === null ? <span className="ig-muted">{p.notNeeded}</span> : <LicensePill status={s} />; } },
      { key: 'freshness', label: p.freshness, sort: (x) => x.freshness ?? '', render: (x) => <FreshnessPill freshness={x.freshness} /> },
      { key: 'missing', label: p.missing, sort: missing, render: (x) => (missing(x) === 0 ? <span className="ig-muted">{p.complete}</span> : p.missingCount(number(missing(x)))) },
      { key: 'updated', label: p.updated, sort: (x) => x.updatedAt, render: (x) => <span className="flex flex-col"><span>{time(x.updatedAt)}</span><span className="ig-muted text-xs">{x.updatedByName}</span></span> },
    ],
    [c, m, p, number, time, subtype],
  );

  const exportCsv = (rows: AdminPlace[]) =>
    downloadCsv('tesisler.csv', [p.name, p.category, p.subtype, p.region, p.district, m.ops.status, p.license, p.freshness, p.missing, p.updated], rows.map((x) => [
      x.name, codeText(c.category, x.category), subtype(x), x.regionName, `${x.district}, ${x.province}`, codeText(c.placeStatus, x.status),
      licenseOf(x) === null ? p.notNeeded : codeText(c.license, licenseOf(x)), codeText(c.freshness, x.freshness), missing(x), x.updatedAt,
    ]));

  return (
    <>
      <PageHeader
        title={m.nav.places}
        sub={p.sub}
        actions={
          <>
            <button type="button" className="ig-btn" onClick={() => void pages.reload()}>
              <Icons.Refresh size={16} />
              {m.overview.refresh}
            </button>
            {canCreate && (
              <button type="button" className="ig-primary" onClick={() => open('yeni')}>
                <Icons.Plus size={16} />
                {p.create}
              </button>
            )}
          </>
        }
      />
      {!canCreate && <div className="mb-3"><RoleNote>{t.roleNotes.edit}</RoleNote></div>}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="ig-label min-w-60">
          {p.search}
          <input className="ig-field" type="search" value={filters.q} maxLength={60} placeholder={p.searchHint} onChange={(e) => set({ q: e.target.value })} />
        </label>
        <FilterSelect label={m.ops.status} value={status} onChange={(v) => set({ status: v })} options={codeOptions(c.placeStatus)} />
        <FilterSelect label={p.region} value={regionId} onChange={(v) => set({ regionId: v })} options={(options?.regions ?? []).map((r) => ({ id: r.id, label: r.active ? r.name : `${r.name} (${t.inactive})` }))} />
        <FilterSelect label={p.category} value={category} onChange={(v) => set({ category: v })} options={codeOptions(c.category)} />
        <FilterSelect label={p.license} value={license} onChange={(v) => set({ license: v })} options={codeOptions(c.license, ['missing', 'unverified', 'verified', 'expired', 'invalid'])} />
        <FilterSelect label={p.freshness} value={freshness} onChange={(v) => set({ freshness: v })} options={codeOptions(c.freshness, ['due_soon', 'overdue'])} />
        <label className="ig-label min-w-44">
          {p.sort}
          <select className="ig-field" value={sort} onChange={(e) => set({ sort: e.target.value })}>
            <option value="updated">{p.sortUpdated}</option>
            <option value="name">{p.sortName}</option>
          </select>
        </label>
        {filtered && <button type="button" className="ig-btn" onClick={() => setFilters({ ...NO_FILTERS, sort })}>{t.clearFilters}</button>}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length === 0 ? (
            filtered ? (
              <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={<button type="button" className="ig-btn" onClick={() => setFilters({ ...NO_FILTERS, sort })}>{t.clearFilters}</button>} />
            ) : (
              <EmptyState
                title={p.emptyTitle} text={canCreate ? p.emptyText : p.emptyTextReader}
                action={canCreate && <button type="button" className="ig-primary" onClick={() => open('yeni')}><Icons.Plus size={16} />{p.create}</button>}
              />
            )
          ) : (
            <DataTable<AdminPlace>
              title={p.table} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => open(x.id)}
              toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />}
            />
          )
        }
      </PagedList>
    </>
  );
}
