'use client';
// A-26 İşletme başvuruları kuyruğu (G-107). Sıra sunucudan gelir (yeniden eskiye); bekleyenler dakikada bir sessizce yenilenir.
import { useCallback } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { EmptyState } from '@/components/catalog/ui';
import { type Column, DataTable, Pill } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api } from '@/lib/api';
import { type BusinessClaimSummary, CLAIM_STATUSES, CLAIM_TONE } from '@/lib/business';
import { usePages } from '@/lib/use-pages';
import { usePolling } from '@/lib/use-refresh';

const PAGE = 50;
const REFRESH_MS = 60_000;

export function ClaimQueue({ status, setStatus, onOpen }: { status: string; setStatus: (s: string) => void; onOpen: (id: string) => void }) {
  const { t, time, number, handle } = useCatalog();
  const p = t.business;
  const l = p.list;
  const fetcher = useCallback((cursor?: string, auto = false) => api.businessClaims({ status, cursor }, auto), [status]);
  const pages = usePages(fetcher, handle);
  const { reload, rows } = pages;
  const tick = useCallback(() => reload(true, true), [reload]);
  usePolling(tick, REFRESH_MS, rows !== null && rows.length <= PAGE);
  const signals = (c: BusinessClaimSummary) => {
    const s = c.signals;
    const all = [...(s.cleanDocuments > 0 ? [l.signal.documents(number(s.cleanDocuments))] : []), ...(s.licenseMatch ? [l.signal.licenseMatch] : []), ...(s.emailDomain ? [l.signal.emailDomain] : []), ...(s.phoneListed ? [l.signal.phoneListed] : [])];
    return all.length > 0 ? all.join(', ') : l.none;
  };
  const columns: Column<BusinessClaimSummary>[] = [
    { key: 'place', label: l.place, sort: (x) => x.placeName ?? '', render: (x) => <span className="flex flex-col"><span className="ig-cell-main">{x.placeName}</span>{x.isNewPlace && <span className="ig-muted text-xs">{l.newPlace}</span>}</span> },
    { key: 'business', label: l.business, sort: (x) => x.businessName, render: (x) => x.businessName },
    {
      key: 'status', label: l.status, sort: (x) => x.status,
      render: (x) => <span className="flex flex-wrap gap-1.5"><Pill tone={CLAIM_TONE[x.status]}>{p.statuses[x.status]}</Pill>{x.disputed && <Pill tone="warn">{l.disputed}</Pill>}{x.appealed && <Pill>{l.appealed}</Pill>}</span>,
    },
    { key: 'signals', label: l.signals, render: (x) => <span className="ig-muted">{signals(x)}</span> },
    { key: 'submitted', label: l.submitted, sort: (x) => x.submittedAt ?? x.createdAt, render: (x) => time(x.submittedAt ?? x.createdAt) },
  ];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={l.status} value={status} onChange={setStatus} options={CLAIM_STATUSES.map((id) => ({ id, label: p.statuses[id] }))} />
      </div>
      <PagedList pages={pages}>
        {(all) =>
          all.length > 0 ? <DataTable<BusinessClaimSummary> title={l.title} rows={all} columns={columns} pageSize={20} onRowClick={(x) => onOpen(x.id)} />
          : status === 'submitted' || status === '' ? <EmptyState title={l.emptyTitle} text={l.emptyText} />
          : <EmptyState title={l.noMatchTitle} text={l.noMatchText} />
        }
      </PagedList>
    </>
  );
}
