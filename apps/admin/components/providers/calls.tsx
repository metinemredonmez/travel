'use client';
// A-23 Çağrı kaydı (ADM-18): her çağrının sonucu, süresi ve kalan hak. Anahtar ve yanıt gövdesi kaydedilmez (KEY-01).
import { useCallback, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { CsvButton, EmptyState } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Pill } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api, type ProviderCall } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { OPERATIONS, OUTCOMES, outcomeTone } from '@/lib/providers';
import { usePages } from '@/lib/use-pages';

export function Calls({ item, onItem }: { item: string | undefined; onItem: (item?: string) => void }) {
  const { t, number, time, handle } = useCatalog();
  const p = t.providers.calls;
  const environments = t.providers.connection.environments;
  const [filters, setFilters] = useState({ operation: '', outcome: '' });
  const { operation, outcome } = filters;
  const fetcher = useCallback((cursor?: string) => api.providerCalls({ operation, outcome, cursor }), [operation, outcome]);
  const pages = usePages(fetcher, handle);
  const open = pages.rows?.find((x) => x.id === item) ?? null;
  const filtered = operation !== '' || outcome !== '';
  const clear = <button type="button" className="ig-btn" onClick={() => setFilters({ operation: '', outcome: '' })}>{t.clearFilters}</button>;
  const quota = (x: ProviderCall) => (x.limitRemaining === null || x.limitTotal === null ? '—' : p.quotaValue(number(x.limitRemaining), number(x.limitTotal)));
  const columns: Column<ProviderCall>[] = [
    { key: 'at', label: p.at, sort: (x) => x.startedAt, render: (x) => time(x.startedAt) },
    { key: 'operation', label: p.operation, sort: (x) => x.operation, render: (x) => <span className="ig-cell-main">{p.operations[x.operation]}</span> },
    { key: 'outcome', label: p.outcome, sort: (x) => x.outcome, render: (x) => <Pill tone={outcomeTone(x.outcome)}>{p.outcomes[x.outcome]}</Pill> },
    { key: 'environment', label: p.environment, sort: (x) => x.environment, render: (x) => environments[x.environment] },
    { key: 'duration', label: p.duration, sort: (x) => x.durationMs, render: (x) => p.ms(number(x.durationMs)) },
    { key: 'quota', label: p.quota, sort: (x) => x.limitRemaining ?? -1, render: quota },
  ];
  const exportCsv = (rows: ProviderCall[]) =>
    downloadCsv('saglayici-cagrilari.csv', [p.at, p.operation, p.outcome, p.environment, p.duration, p.http, p.items, p.quota, p.tracking], rows.map((x) => [
      x.startedAt, p.operations[x.operation], p.outcomes[x.outcome], environments[x.environment], x.durationMs, x.httpStatus, x.items, x.limitRemaining, x.trackingId ?? '',
    ]));
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={p.operation} value={operation} onChange={(v) => setFilters({ ...filters, operation: v })} options={OPERATIONS.map((id) => ({ id, label: p.operations[id] }))} />
        <FilterSelect label={p.outcome} value={outcome} onChange={(v) => setFilters({ ...filters, outcome: v })} options={OUTCOMES.map((id) => ({ id, label: p.outcomes[id] }))} />
        {filtered && clear}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <DataTable<ProviderCall> title={p.title} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => onItem(x.id)} toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />} />
          : filtered ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={clear} />
          : <EmptyState title={p.emptyTitle} text={p.emptyText} />
        }
      </PagedList>
      {open !== null && (
        <Drawer title={p.operations[open.operation]} sub={time(open.startedAt)} onClose={() => onItem()}>
          <div>
            <div className="mb-2 flex flex-col items-start gap-1.5">
              <Pill tone={outcomeTone(open.outcome)}>{p.outcomes[open.outcome]}</Pill>
              {open.outcome !== 'ok' && <p className="text-sm text-fu-body">{t.providers.errors[open.outcome]}</p>}
            </div>
            <FieldRow label={p.environment} value={environments[open.environment]} />
            <FieldRow label={p.duration} value={p.ms(number(open.durationMs))} />
            <FieldRow label={p.http} value={open.httpStatus ?? '—'} />
            <FieldRow label={p.items} value={open.items === null ? '—' : number(open.items)} />
            <FieldRow label={p.quota} value={quota(open)} />
            {open.trackingId !== null && <FieldRow label={p.tracking} value={<span className="break-all">{open.trackingId}</span>} />}
          </div>
          {open.trackingId !== null && <p className="ig-muted text-sm">{p.trackingHint}</p>}
        </Drawer>
      )}
    </>
  );
}
