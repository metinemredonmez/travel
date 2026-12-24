'use client';
// Revizyon tablosu: A-04 kuyruğu ve A-03 Revizyonlar sekmesi aynı parçayı kullanır. Satır kalıcı adresi açar.
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { type Column, DataTable, Pill, type Tone } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api, type Revision } from '@/lib/api';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { downloadCsv } from '@/lib/csv';
import { leave } from '@/lib/leave';
import { usePages } from '@/lib/use-pages';
import { useCatalog } from './hooks';
import { CsvButton, EmptyState, RoleNote } from './ui';

const TONE: Record<Revision['status'], Tone> = { pending: 'warn', approved: 'pos', rejected: 'neg', withdrawn: 'neutral', stale: 'neutral' };

export function RevisionPill({ status }: { status: Revision['status'] }) {
  const { c } = useCatalog();
  return <Pill tone={TONE[status]}>{codeText(c.revisionStatus, status)}</Pill>;
}

/** `placeId` verilirse tesisin bütün revizyonları, verilmezse kuyruk (varsayılan: onay bekleyenler). */
export function RevisionTable({ placeId, status: controlled, onStatus }: { placeId?: string; status?: string; onStatus?: (s: string) => void }) {
  const { m, t, c, me, time, number, handle, allowed } = useCatalog();
  const p = t.revisions;
  const router = useRouter();
  const [own, setOwn] = useState('');
  const status = controlled ?? own;
  const setStatus = onStatus ?? setOwn;
  const visible = allowed('adminListRevisions');
  const fetcher = useCallback((cursor?: string) => api.revisions({ status, placeId, cursor }), [status, placeId]);
  const pages = usePages(visible ? fetcher : null, handle);
  if (!visible) return <RoleNote>{t.roleNotes.revisions}</RoleNote>;

  const waiting = (r: Revision) => (r.submittedBy === me?.id ? p.yours : r.decision.allowed ? p.yourTurn : r.status === 'pending' ? p.others : '');
  const columns: Column<Revision>[] = [
    ...(placeId === undefined ? [{ key: 'place', label: p.place, sort: (r: Revision) => r.placeName, render: (r: Revision) => <span className="ig-cell-main">{r.placeName}</span> }] : []),
    { key: 'kind', label: p.kind, sort: (r) => r.kind, render: (r) => codeText(c.revisionKind, r.kind) },
    { key: 'status', label: m.ops.status, sort: (r) => r.status, render: (r) => <span className="flex flex-col items-start gap-1"><RevisionPill status={r.status} />{waiting(r) !== '' && r.status === 'pending' && <span className="ig-muted text-xs">{waiting(r)}</span>}</span> },
    { key: 'changes', label: p.changes, sort: (r) => r.diff.length, render: (r) => number(r.diff.length) },
    { key: 'submitted', label: p.submitted, sort: (r) => r.submittedAt, render: (r) => <span className="flex flex-col"><span>{time(r.submittedAt)}</span><span className="ig-muted text-xs">{r.submittedByName}</span></span> },
    { key: 'decided', label: p.decided, sort: (r) => r.decidedAt ?? '', render: (r) => (r.decidedAt ? <span className="flex flex-col"><span>{time(r.decidedAt)}</span><span className="ig-muted text-xs">{r.decidedByName}</span></span> : <span className="ig-muted">{m.ops.none}</span>) },
  ];
  const exportCsv = (rows: Revision[]) =>
    downloadCsv('revizyonlar.csv', [p.place, p.kind, m.ops.status, p.changes, p.submitted, p.submittedBy, p.decided, p.decidedBy, p.note, p.decisionNote], rows.map((r) => [
      r.placeName, codeText(c.revisionKind, r.kind), codeText(c.revisionStatus, r.status), r.diff.length, r.submittedAt, r.submittedByName ?? '', r.decidedAt ?? '', r.decidedByName ?? '', r.note ?? '', r.decisionNote ?? '',
    ]));
  // Kuyrukta aynı sayfadayız: adresin `#` parçası değişir; tesis ekranından kuyruğa geçilir.
  const open = (r: Revision) => {
    if (placeId === undefined) window.location.hash = r.id;
    else leave(() => router.push(`/dogrulama#${r.id}`));
  };
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={m.ops.status} value={status} onChange={setStatus} options={codeOptions(c.revisionStatus)} />
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? (
            <DataTable<Revision>
              title={p.table} rows={rows} columns={columns} pageSize={20} searchText={(r) => `${r.placeName} ${r.submittedByName ?? ''} ${r.decidedByName ?? ''}`} onRowClick={open}
              toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />}
            />
          ) : status === 'pending' ? <EmptyState title={p.emptyPendingTitle} text={p.emptyPendingText} action={<button type="button" className="ig-btn" onClick={() => setStatus('')}>{p.showAll}</button>} />
          : status !== '' ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={<button type="button" className="ig-btn" onClick={() => setStatus('')}>{p.showAll}</button>} />
          : <EmptyState title={p.emptyTitle} text={placeId === undefined ? p.emptyText : p.emptyPlaceText} />
        }
      </PagedList>
    </>
  );
}
