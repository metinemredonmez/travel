'use client';
// A-06 Bildirim kuyruğu ve A-03 "Bildirimler" sekmesi (ADM-06 AC1): tek tablo; sıra sunucudan gelir (önem, son an).
// Bekleyenler dakikada bir sessizce yenilenir; kişi eski kayıtlara indiyse yenileme durur, liste elinden kaymaz.
import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useCatalog } from '@/components/catalog/hooks';
import { useSearchText } from '@/components/catalog/place-list';
import { CsvButton, EmptyState, RoleNote } from '@/components/catalog/ui';
import { type Column, DataTable, Icons } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { type AdminReport, api } from '@/lib/api';
import { codeText } from '@/lib/catalog-codes';
import { downloadCsv } from '@/lib/csv';
import { CLOSED_STATUSES, OPEN_STATUSES, REPORT_PRIORITIES, REPORT_REASONS, subjectQuery } from '@/lib/reports';
import { usePages } from '@/lib/use-pages';
import { usePolling } from '@/lib/use-refresh';
import { PriorityPill, ReportStatusPill, SlaPill, useReportText } from './shared';

const PAGE = 50;
const REFRESH_MS = 60_000;

export interface ReportFilters {
  q: string;
  status: string;
  priority: string;
  subject: string;
  assignee: string;
  late: string;
}
export const NO_REPORT_FILTERS: ReportFilters = { q: '', status: '', priority: '', subject: '', assignee: '', late: '' };

export function ReportQueue({ closed, filters, setFilters, onOpen }: { closed: boolean; filters: ReportFilters; setFilters: (f: ReportFilters) => void; onOpen: (id: string) => void }) {
  const { t, handle } = useCatalog();
  const { p } = useReportText();
  const q = useSearchText(filters.q);
  const { status, priority, subject, assignee, late } = filters;
  const fetcher = useCallback(
    (cursor?: string, auto = false) => api.reports({ q, status, priority, assignee, slaBreached: closed ? '' : late, closed: String(closed), ...subjectQuery(subject), cursor }, auto),
    [q, status, priority, subject, assignee, late, closed],
  );
  const pages = usePages(fetcher, handle);
  const { reload, rows } = pages;
  const tick = useCallback(() => reload(true, true), [reload]);
  usePolling(tick, REFRESH_MS, !closed && rows !== null && rows.length <= PAGE);
  const set = (patch: Partial<ReportFilters>) => setFilters({ ...filters, ...patch });
  const filtered = Object.values(filters).some((x) => x !== '');
  const clear = <button type="button" className="ig-btn" onClick={() => setFilters(NO_REPORT_FILTERS)}>{t.clearFilters}</button>;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="ig-label min-w-60">
          {p.list.search}
          <input className="ig-field" type="search" value={filters.q} maxLength={60} placeholder={p.list.searchHint} onChange={(e) => set({ q: e.target.value })} />
        </label>
        <FilterSelect label={p.list.priority} value={priority} onChange={(v) => set({ priority: v })} options={REPORT_PRIORITIES.map((id) => ({ id, label: `${p.priorities[id]} · ${p.priorityHelp[id]}` }))} />
        <FilterSelect label={p.list.subject} value={subject} onChange={(v) => set({ subject: v })} options={(['official_notice', ...REPORT_REASONS] as const).map((id) => ({ id, label: p.subjects[id] }))} />
        <FilterSelect label={p.list.status} value={status} onChange={(v) => set({ status: v })} options={(closed ? CLOSED_STATUSES : OPEN_STATUSES).map((id) => ({ id, label: p.statuses[id] }))} />
        <FilterSelect label={p.list.assignee} value={assignee} onChange={(v) => set({ assignee: v })} options={[{ id: 'me', label: p.list.mine }, ...(closed ? [] : [{ id: 'none', label: p.list.unassigned }])]} />
        {!closed && <FilterSelect label={p.list.lateOnly} value={late} onChange={(v) => set({ late: v })} options={[{ id: 'true', label: p.list.late }]} />}
        {filtered && clear}
      </div>
      <PagedList pages={pages}>
        {(all) =>
          all.length > 0 ? <ReportTable rows={all} closed={closed} showPlace onOpen={onOpen} />
          : filtered ? <EmptyState title={p.list.noMatchTitle} text={p.list.noMatchText} action={clear} />
          : closed ? <EmptyState title={p.list.emptyClosedTitle} text={p.list.emptyClosedText} />
          : <EmptyState title={p.list.emptyOpenTitle} text={p.list.emptyOpenText} />
        }
      </PagedList>
    </>
  );
}

function ReportTable({ rows, closed, showPlace, onOpen }: { rows: AdminReport[]; closed: boolean | null; showPlace: boolean; onOpen: (id: string) => void }) {
  const { m, c, time } = useCatalog();
  const { p, subject, sla, status } = useReportText();
  const l = p.list;
  const columns: Column<AdminReport>[] = [
    ...(showPlace ? [{ key: 'place', label: l.place, sort: (x: AdminReport) => x.placeName, render: (x: AdminReport) => <span className="flex flex-col"><span className="ig-cell-main">{x.placeName}</span><span className="ig-muted text-xs">{codeText(c.placeStatus, x.placeStatus)}</span></span> }] : []),
    { key: 'subject', label: l.subject, sort: subject, render: (x) => <span className="flex max-w-[230px] flex-col"><span className={showPlace ? '' : 'ig-cell-main'}>{subject(x)}</span>{(x.officialReference ?? x.description) !== null && <span className="ig-muted truncate text-xs">{x.officialReference ?? x.description}</span>}</span> },
    { key: 'priority', label: l.priority, sort: (x) => x.priority, render: (x) => <PriorityPill priority={x.priority} /> },
    { key: 'sla', label: closed === true ? l.closedSla : l.sla, sort: (x) => x.slaDueAt, render: (x) => <SlaPill report={x} /> },
    { key: 'status', label: closed === true ? l.resolution : l.status, sort: (x) => x.status, render: (x) => (closed === true && x.resolution !== null ? p.resolutions[x.resolution] : <ReportStatusPill report={x} />) },
    { key: 'assignee', label: l.assignee, sort: (x) => x.assigneeName ?? '', render: (x) => x.assigneeName ?? <span className="ig-muted">{l.unassigned}</span> },
    closed === true
      ? { key: 'resolved', label: l.resolved, sort: (x) => x.resolvedAt ?? '', render: (x) => (x.resolvedAt === null ? m.ops.none : time(x.resolvedAt)) }
      : { key: 'received', label: l.received, sort: (x) => x.receivedAt, render: (x) => time(x.receivedAt) },
  ];
  const exportCsv = () =>
    downloadCsv('bildirimler.csv', [l.place, l.subject, l.priority, l.status, l.sla, l.received, l.due, l.assignee, l.reference, l.description, l.reporter, l.resolution, l.resolved], rows.map((x) => [
      x.placeName, subject(x), p.priorities[x.priority], status(x), sla(x), x.receivedAt, x.slaDueAt, x.assigneeName ?? '', x.officialReference ?? '', x.description ?? '',
      x.reporterKind === null ? '' : p.reporters[x.reporterKind], x.resolution === null ? '' : p.resolutions[x.resolution], x.resolvedAt ?? '',
    ]));
  return <DataTable<AdminReport> title={l.title} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => onOpen(x.id)} toolbar={<CsvButton disabled={false} onClick={exportCsv} />} />;
}

/** Tesis ayrıntısındaki sekme: bekleyen ve sonuçlanan birlikte. */
export function PlaceReports({ placeId }: { placeId: string }) {
  const { handle, allowed } = useCatalog();
  const { p } = useReportText();
  const router = useRouter();
  const visible = allowed('adminListReports');
  const fetcher = useCallback((cursor?: string) => api.reports({ placeId, cursor }), [placeId]);
  const pages = usePages(visible ? fetcher : null, handle);
  if (!visible) return <RoleNote>{p.noAccess}</RoleNote>;
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.list.placeLead}</p>
      <PagedList pages={pages}>
        {(rows) => (rows.length > 0 ? <ReportTable rows={rows} closed={null} showPlace={false} onOpen={(id) => router.push(`/bildirimler#${id}`)} /> : <EmptyState title={p.list.placeEmptyTitle} text={p.list.placeEmptyText} />)}
      </PagedList>
    </>
  );
}

/** Kuyruğun üst düğmeleri; rolü yazmaya yetmeyen kişi görmez. */
export function QueueActions({ onNotice, onTakedown }: { onNotice: () => void; onTakedown: () => void }) {
  const { t, allowed } = useCatalog();
  const p = t.reports;
  return (
    <>
      {allowed('adminBulkTakedown') && <button type="button" className="ig-btn ig-danger" onClick={onTakedown}>{p.takedown}</button>}
      {allowed('adminCreateOfficialNotice') && <button type="button" className="ig-primary" onClick={onNotice}><Icons.Plus size={16} />{p.addNotice}</button>}
    </>
  );
}
