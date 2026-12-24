'use client';
// A-09 Tazelik panosu (ADM-04; İL-07; PRD Ek A.6): yeniden doğrulama günü geçen ve 14 gün içinde gelecek bilgiler.
// Satırı kimse kapatmaz: bilgi yenilenince sunucu listeden düşürür. Satır, bilginin yenilendiği tesis sekmesini açar.
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useCatalog, useLoad, useOptions } from '@/components/catalog/hooks';
import { useSearchText } from '@/components/catalog/place-list';
import { CsvButton, EmptyState, FreshnessPill, Loading, LoadError, RoleNote, StatusPill } from '@/components/catalog/ui';
import { type Column, DataTable, Icons, PageHeader } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api, type FreshnessSummary, type FreshnessTask } from '@/lib/api';
import { dayGap, FRESHNESS_FIELDS, FRESHNESS_TAB, type FreshnessField, freshnessMatrix } from '@/lib/catalog';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { downloadCsv } from '@/lib/csv';
import { usePages } from '@/lib/use-pages';

type Row = FreshnessTask & { id: string };
interface Filters {
  q: string;
  state: string;
  field: string;
  regionId: string;
}
const NONE: Filters = { q: '', state: '', field: '', regionId: '' };

export default function FreshnessPage() {
  const { m, t, allowed } = useCatalog();
  const p = t.freshnessBoard;
  const [filters, setFilters] = useState(NONE);
  const [tick, setTick] = useState(0);
  const { data: summary, error, reload } = useLoad(api.freshnessSummary);
  const refresh = () => {
    void reload(true);
    setTick((n) => n + 1);
  };
  return (
    <>
      <PageHeader
        title={m.nav.freshness} sub={p.sub}
        actions={
          <button type="button" className="ig-btn" onClick={refresh}>
            <Icons.Refresh size={16} />
            {m.overview.refresh}
          </button>
        }
      />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {!allowed('adminReviewPlacePhotos') && <div className="mb-4"><RoleNote>{t.roleNotes.freshness}</RoleNote></div>}
      {summary !== null ? <Matrix summary={summary} filters={filters} onPick={(regionId, field) => setFilters({ ...NONE, regionId, field })} />
        : error !== null ? <div className="mb-6"><LoadError error={error} onRetry={() => void reload()} /></div> : <Loading />}
      <Tasks filters={filters} setFilters={setFilters} tick={tick} />
    </>
  );
}

/** Bölge × alan sayıları; hücre listeyi süzer. Hiç satır yoksa çizilmez: boş durumu liste anlatır. */
function Matrix({ summary, filters, onPick }: { summary: FreshnessSummary; filters: Filters; onPick: (regionId: string, field: string) => void }) {
  const { t, c, number } = useCatalog();
  const p = t.freshnessBoard;
  const rows = useMemo(() => freshnessMatrix(summary.items), [summary]);
  if (rows.length === 0) return null;
  const cell = (n: { overdue: number; dueSoon: number }, regionId: string, field: FreshnessField | '', name: string) => {
    if (n.overdue + n.dueSoon === 0) return <span className="ig-muted" aria-label={p.none}>–</span>;
    const on = filters.regionId === regionId && filters.field === field;
    return (
      <button type="button" aria-pressed={on} aria-label={`${name}: ${p.counts(number(n.overdue), number(n.dueSoon))}`} className={`-ml-2 flex flex-col items-start rounded-fu-md px-2 py-1 text-left hover:bg-fu-hover${on ? ' bg-fu-hover' : ''}`} onClick={() => onPick(on ? '' : regionId, on ? '' : field)}>
        {n.overdue > 0 && <span className="text-fu-negative-text">{p.overdueCount(number(n.overdue))}</span>}
        {n.dueSoon > 0 && <span className={n.overdue > 0 ? 'ig-muted text-xs' : ''}>{p.dueSoonCount(number(n.dueSoon))}</span>}
      </button>
    );
  };
  return (
    <section aria-label={p.matrix} className="mb-6">
      <div className="ig-card-head" style={{ marginBottom: 10 }}>
        <div>
          <h2 className="ig-card-title">{p.matrix}</h2>
          <p className="ig-card-sub">{p.counts(number(summary.overdue), number(summary.dueSoon))}</p>
        </div>
      </div>
      <div className="ig-table-wrap">
        <div className="ig-table-scroll">
          <table className="ig-table">
            <thead>
              <tr>
                <th>{p.region}</th>
                {FRESHNESS_FIELDS.map((f) => <th key={f}>{codeText(c.freshnessField, f)}</th>)}
                <th>{p.total}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.regionId}>
                  <td><span className="ig-cell-main">{r.regionName}</span></td>
                  {FRESHNESS_FIELDS.map((f) => <td key={f}>{cell(r.fields[f], r.regionId, f, `${r.regionName}, ${codeText(c.freshnessField, f)}`)}</td>)}
                  <td>{cell(r.total, r.regionId, '', r.regionName)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function Tasks({ filters, setFilters, tick }: { filters: Filters; setFilters: (f: Filters) => void; tick: number }) {
  const { t, c, day, number, handle } = useCatalog();
  const p = t.freshnessBoard;
  const router = useRouter();
  const { options } = useOptions();
  const q = useSearchText(filters.q);
  const { state, field, regionId } = filters;
  const fetcher = useCallback(
    async (cursor?: string) => {
      const page = await api.freshnessTasks({ q, state, field, regionId, cursor });
      return { ...page, items: page.items.map((x): Row => ({ ...x, id: `${x.placeId}/${x.field}` })) };
    },
    [q, state, field, regionId],
  );
  const pages = usePages(fetcher, handle);
  const { reload } = pages;
  useEffect(() => {
    if (tick > 0) void reload(true);
  }, [tick, reload]);
  const now = new Date();
  const filtered = q !== '' || state !== '' || field !== '' || regionId !== '';
  const clear = () => setFilters(NONE);
  const gap = (x: Row) => {
    const days = dayGap(x.dueAt, now);
    return days === 0 ? p.today : days < 0 ? p.late(number(-days)) : p.left(number(days));
  };
  const effect = (x: Row) => (x.hardDeadlineAt === null ? '' : x.field === 'license' ? p.licenseEffect(day(x.hardDeadlineAt), dayGap(x.hardDeadlineAt, now) < 0) : p.priceEffect(day(x.hardDeadlineAt), dayGap(x.hardDeadlineAt, now) < 0));
  const columns: Column<Row>[] = [
    { key: 'place', label: p.place, sort: (x) => x.placeName, render: (x) => <span className="flex flex-col"><span className="ig-cell-main">{x.placeName}</span><span className="ig-muted text-xs">{x.regionName}</span></span> },
    {
      key: 'field', label: p.field, sort: (x) => codeText(c.freshnessField, x.field),
      render: (x) => <span className="flex flex-col"><span>{codeText(c.freshnessField, x.field)}</span>{x.recordCount > 1 && <span className="ig-muted text-xs">{p.records(number(x.recordCount))}</span>}</span>,
    },
    {
      key: 'state', label: p.state, sort: (x) => x.state,
      render: (x) => <span className="flex flex-col items-start gap-1"><FreshnessPill freshness={x.state} />{x.refreshedInDraft && <span className="ig-muted text-xs">{p.inDraft}</span>}</span>,
    },
    { key: 'verified', label: p.verified, sort: (x) => x.lastVerifiedAt, render: (x) => day(x.lastVerifiedAt) },
    { key: 'due', label: p.due, sort: (x) => x.dueAt, render: (x) => <span className="flex flex-col"><span>{day(x.dueAt)}</span><span className="ig-muted text-xs">{gap(x)}</span></span> },
    { key: 'effect', label: p.effect, sort: (x) => x.hardDeadlineAt ?? '9999', render: (x) => (effect(x) === '' ? <span className="ig-muted">{p.noEffect}</span> : effect(x)) },
    { key: 'live', label: p.placeStatus, sort: (x) => x.placeStatus, render: (x) => <StatusPill status={x.placeStatus} /> },
  ];
  const exportCsv = (rows: Row[]) =>
    downloadCsv('tazelik.csv', [p.place, p.region, p.field, p.recordsCsv, p.state, p.inDraftCsv, p.verified, p.due, p.effect, p.placeStatus], rows.map((x) => [
      x.placeName, x.regionName, codeText(c.freshnessField, x.field), x.recordCount, codeText(c.freshness, x.state), x.refreshedInDraft ? t.yes : t.no, x.lastVerifiedAt, x.dueAt, effect(x), codeText(c.placeStatus, x.placeStatus),
    ]));
  const set = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="ig-label min-w-60">
          {p.search}
          <input className="ig-field" type="search" value={filters.q} maxLength={60} placeholder={p.searchHint} onChange={(e) => set({ q: e.target.value })} />
        </label>
        <FilterSelect label={p.state} value={state} onChange={(v) => set({ state: v })} options={codeOptions(c.freshness).filter((o) => o.id !== 'fresh')} />
        <FilterSelect label={p.field} value={field} onChange={(v) => set({ field: v })} options={codeOptions(c.freshnessField)} />
        <FilterSelect label={p.region} value={regionId} onChange={(v) => set({ regionId: v })} options={(options?.regions ?? []).map((r) => ({ id: r.id, label: r.active ? r.name : `${r.name} (${t.inactive})` }))} />
        {(filtered || filters.q !== '') && <button type="button" className="ig-btn" onClick={clear}>{t.clearFilters}</button>}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <DataTable<Row> title={p.table} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => router.push(`/tesisler#${x.placeId}/${FRESHNESS_TAB[x.field]}`)} toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />} />
          : filtered ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={<button type="button" className="ig-btn" onClick={clear}>{t.clearFilters}</button>} />
          : <EmptyState title={p.emptyTitle} text={p.emptyText} />
        }
      </PagedList>
    </>
  );
}
