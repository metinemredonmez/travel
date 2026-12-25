'use client';
// A-26 İşletme önerileri kuyruğu (G-107; docs/58 §5): bilgi, fotoğraf ve belge. Sıra sunucudan gelir (yeniden eskiye).
import { useCallback } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { EmptyState } from '@/components/catalog/ui';
import { type Column, DataTable, Pill } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api } from '@/lib/api';
import { type BusinessChangeSummary, CHANGE_FIELDS, CHANGE_KINDS, CHANGE_STATUSES, CHANGE_TONE } from '@/lib/business';
import { usePages } from '@/lib/use-pages';
import { usePolling } from '@/lib/use-refresh';

const PAGE = 50;
const REFRESH_MS = 60_000;

export interface ChangeFilter { status: string; kind: string }

export function ChangeQueue({ filter, setFilter, onOpen }: { filter: ChangeFilter; setFilter: (f: ChangeFilter) => void; onOpen: (id: string) => void }) {
  const { t, time, handle } = useCatalog();
  const p = t.business;
  const l = p.changes;
  const { status, kind } = filter;
  const fetcher = useCallback((cursor?: string, auto = false) => api.businessChanges({ status, kind, cursor }, auto), [status, kind]);
  const pages = usePages(fetcher, handle);
  const { reload, rows } = pages;
  const tick = useCallback(() => reload(true, true), [reload]);
  usePolling(tick, REFRESH_MS, rows !== null && rows.length <= PAGE);
  const what = (x: BusinessChangeSummary) =>
    x.kind === 'info' ? CHANGE_FIELDS.filter((f) => x.fieldNames.includes(f)).map((f) => l.fields[f]).join(', ') : x.kind === 'photo' ? x.alt : x.docType === null ? l.kinds[x.kind] : p.documents[x.docType];
  const columns: Column<BusinessChangeSummary>[] = [
    { key: 'place', label: l.place, sort: (x) => x.placeName, render: (x) => <span className="ig-cell-main">{x.placeName}</span> },
    { key: 'kind', label: l.kind, sort: (x) => l.kinds[x.kind], render: (x) => l.kinds[x.kind] },
    { key: 'what', label: l.what, render: (x) => <span className="ig-muted">{what(x)}</span> },
    { key: 'status', label: l.status, sort: (x) => x.status, render: (x) => <Pill tone={CHANGE_TONE[x.status]}>{x.live && x.kind !== 'document' ? l.live : l.statuses[x.status]}</Pill> },
    { key: 'sent', label: l.sent, sort: (x) => x.createdAt, render: (x) => time(x.createdAt) },
  ];
  return (
    <>
      <p className="mb-3 text-sm text-fu-body">{l.lead}</p>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={l.status} value={status} onChange={(x) => setFilter({ ...filter, status: x })} options={CHANGE_STATUSES.map((id) => ({ id, label: l.statuses[id] }))} />
        <FilterSelect label={l.kind} value={kind} onChange={(x) => setFilter({ ...filter, kind: x })} options={CHANGE_KINDS.map((id) => ({ id, label: l.kinds[id] }))} />
      </div>
      <PagedList pages={pages}>
        {(all) =>
          all.length > 0 ? <DataTable<BusinessChangeSummary> title={l.title} rows={all} columns={columns} pageSize={20} onRowClick={(x) => onOpen(x.id)} />
          : kind === '' && (status === 'pending' || status === '') ? <EmptyState title={l.emptyTitle} text={l.emptyText} />
          : <EmptyState title={l.noMatchTitle} text={l.noMatchText} />
        }
      </PagedList>
    </>
  );
}
