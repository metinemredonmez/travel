'use client';
// A-22 Çalışmalar (ADM-17): kuralların çalışma kaydı; sonuç, sayılar ve hata kodu. Kayıtlar 90 gün saklanır.
import { useCallback, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { CsvButton, EmptyState } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api, type ImportRule, type ImportRun } from '@/lib/api';
import { RUN_STATUSES, RUN_TONE } from '@/lib/candidates';
import { downloadCsv } from '@/lib/csv';
import { usePages } from '@/lib/use-pages';

export function Runs({ rules, item, onItem, onRule }: { rules: readonly ImportRule[]; item: string | undefined; onItem: (item?: string) => void; onRule: (id: string) => void }) {
  const { t, number, time, handle } = useCatalog();
  const p = t.candidates.runs;
  const [filters, setFilters] = useState({ ruleId: '', status: '' });
  const { ruleId, status } = filters;
  const fetcher = useCallback((cursor?: string) => api.importRuns({ ruleId, status, cursor }), [ruleId, status]);
  const pages = usePages(fetcher, handle);
  const open = pages.rows?.find((x) => x.id === item) ?? null;
  const filtered = ruleId !== '' || status !== '';
  const clearButton = <button type="button" className="ig-btn" onClick={() => setFilters({ ruleId: '', status: '' })}>{t.clearFilters}</button>;
  const columns: Column<ImportRun>[] = [
    { key: 'at', label: p.at, sort: (x) => x.startedAt, render: (x) => time(x.startedAt) },
    { key: 'rule', label: p.rule, sort: (x) => x.ruleName, render: (x) => <span className="ig-cell-main">{x.ruleName}</span> },
    { key: 'trigger', label: p.trigger, sort: (x) => x.trigger, render: (x) => p.triggers[x.trigger] },
    { key: 'status', label: p.status, sort: (x) => x.status, render: (x) => <Pill tone={RUN_TONE[x.status]}>{p.statuses[x.status]}</Pill> },
    { key: 'added', label: p.added, sort: (x) => x.added, render: (x) => number(x.added) },
    { key: 'duplicates', label: p.duplicates, sort: (x) => x.duplicates, render: (x) => number(x.duplicates) },
    { key: 'matched', label: p.matched, sort: (x) => x.matched, render: (x) => number(x.matched) },
  ];
  const exportCsv = (rows: ImportRun[]) =>
    downloadCsv('aday-calismalari.csv', [p.at, p.rule, p.trigger, p.status, p.added, p.duplicates, p.matched, p.release, p.error], rows.map((x) => [
      x.startedAt, x.ruleName, p.triggers[x.trigger], p.statuses[x.status], x.added, x.duplicates, x.matched, x.release ?? '', x.errorCode ?? '',
    ]));
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={p.rule} value={ruleId} onChange={(v) => setFilters({ ...filters, ruleId: v })} options={rules.map((r) => ({ id: r.id, label: r.name }))} />
        <FilterSelect label={p.status} value={status} onChange={(v) => setFilters({ ...filters, status: v })} options={RUN_STATUSES.map((id) => ({ id, label: p.statuses[id] }))} />
        {filtered && clearButton}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <DataTable<ImportRun> title={p.title} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => onItem(x.id)} toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />} />
          : filtered ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={clearButton} />
          : <EmptyState title={p.emptyTitle} text={p.emptyText} />
        }
      </PagedList>
      {open !== null && (
        <Drawer title={open.ruleName} sub={time(open.startedAt)} onClose={() => onItem()} footer={<button type="button" className="ig-btn" onClick={() => onRule(open.ruleId)}>{p.openRule}<Icons.ChevronRight size={15} /></button>}>
          <div>
            <div className="mb-2 flex flex-col items-start gap-1.5">
              <Pill tone={RUN_TONE[open.status]}>{p.statuses[open.status]}</Pill>
              <p className="text-sm text-fu-body">{p.help[open.status]}</p>
            </div>
            <FieldRow label={p.trigger} value={p.triggers[open.trigger]} />
            <FieldRow label={p.matched} value={number(open.matched)} />
            <FieldRow label={p.added} value={number(open.added)} />
            <FieldRow label={p.duplicates} value={number(open.duplicates)} />
            {open.matched > open.added + open.duplicates && <FieldRow label={p.left} value={number(open.matched - open.added - open.duplicates)} />}
            <FieldRow label={p.duration} value={p.ms(number(Math.max(0, Date.parse(open.finishedAt) - Date.parse(open.startedAt))))} />
            {open.release !== null && <FieldRow label={p.release} value={open.release} />}
            {open.errorCode !== null && <FieldRow label={p.error} value={open.errorCode} />}
          </div>
        </Drawer>
      )}
    </>
  );
}
