'use client';
// A-15 Çağrılar (ADM-11): her çağrının sonucu, nedeni, süresi ve maliyeti. Yazılan metin ve yanıt hiçbir yerde saklanmaz
// (LOG-02). Süzgeç adreste durur: `#istekler/<kullanım yeri>/<sonuç>/<neden>`; yalnız sabit kodlar yazılır.
import { useCallback, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { CsvButton, EmptyState } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Pill } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { CALL_STATUSES, CALL_TONE, istanbulDay, lastDays, PURPOSES, USAGE_RANGES } from '@/lib/ai';
import { type AiCall, api } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { usePages } from '@/lib/use-pages';
import { useAiText } from './shared';

const ANY = '-';

export function Calls({ filter, onGo }: { filter: readonly string[]; onGo: (...parts: string[]) => void }) {
  const { t: c, number, time, handle } = useCatalog();
  const { p, usd, code, duration } = useAiText();
  const t = p.calls;
  const [range, setRange] = useState<number>(28);
  const [open, setOpen] = useState<AiCall | null>(null);
  const purpose = PURPOSES.find((x) => x === filter[0]) ?? '';
  const status = CALL_STATUSES.find((x) => x === filter[1]) ?? '';
  const only = /^[a-z0-9_]{1,60}$/.test(filter[2] ?? '') ? (filter[2] ?? '') : '';
  const go = (next: { purpose?: string; status?: string; only?: string }) => {
    const [a, b, d] = [next.purpose ?? purpose, next.status ?? status, next.only ?? only];
    onGo('istekler', ...(a === '' && b === '' && d === '' ? [] : [a || ANY, b || ANY, d]));
  };
  const fetcher = useCallback((cursor?: string) => api.aiCalls({ ...lastDays(range, istanbulDay(new Date())), purpose, status, code: only, cursor }), [range, purpose, status, only]);
  const pages = usePages(fetcher, handle);
  const why = (x: AiCall) => (x.code === null ? null : code(x.code));
  const columns: Column<AiCall>[] = [
    { key: 'when', label: t.when, sort: (x) => x.createdAt, render: (x) => time(x.createdAt) },
    { key: 'purpose', label: t.purpose, sort: (x) => p.purposes[x.purpose].name, render: (x) => <span className="ig-cell-main">{p.purposes[x.purpose].name}</span> },
    { key: 'status', label: t.status, sort: (x) => p.statuses[x.status], render: (x) => <Pill tone={CALL_TONE[x.status]}>{p.statuses[x.status]}</Pill> },
    { key: 'code', label: t.code, sort: (x) => why(x)?.name ?? '', render: (x) => <span className="block max-w-[260px] truncate" title={why(x)?.what}>{why(x)?.name ?? '—'}</span> },
    { key: 'actor', label: t.actor, sort: (x) => p.actors[x.actorKind], render: (x) => p.actors[x.actorKind] },
    { key: 'duration', label: t.duration, sort: (x) => x.latencyMs ?? -1, render: (x) => duration(x.latencyMs) },
    { key: 'cost', label: t.cost, sort: (x) => x.costMicros, render: (x) => usd(x.costMicros) },
  ];
  const exportCsv = (rows: AiCall[]) =>
    downloadCsv('ai-cagrilari.csv', [t.when, t.purpose, t.status, t.code, t.actor, p.prices.provider, t.model, t.prompt, t.input, t.output, `${t.duration} (ms)`, `${t.cost} (USD)`], rows.map((x) => [
      x.createdAt, p.purposes[x.purpose].name, p.statuses[x.status], why(x)?.name ?? '', p.actors[x.actorKind], x.provider, x.model, x.promptVersion, x.inputTokens, x.outputTokens, x.latencyMs, (x.costMicros / 1_000_000).toFixed(6),
    ]));
  const count = (n: number | null) => (n === null ? '—' : number(n));
  const reason = open === null ? null : why(open);
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{t.note}</p>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="ig-label min-w-36">
          {p.usage.range}
          <select className="ig-field" value={range} onChange={(e) => setRange(Number(e.target.value))}>{USAGE_RANGES.map((n) => <option key={n} value={n}>{p.usage.days(number(n))}</option>)}</select>
        </label>
        <FilterSelect label={t.purpose} value={purpose} onChange={(v) => go({ purpose: v, only: '' })} options={PURPOSES.map((id) => ({ id, label: p.purposes[id].name }))} />
        <FilterSelect label={t.status} value={status} onChange={(v) => go({ status: v, only: '' })} options={CALL_STATUSES.map((id) => ({ id, label: p.statuses[id] }))} />
        {only !== '' && <span className="self-center text-sm text-fu-ink">{t.onlyCode(code(only).name)}</span>}
        {(purpose !== '' || status !== '' || only !== '') && <button type="button" className="ig-btn" onClick={() => onGo('istekler')}>{c.clearFilters}</button>}
      </div>
      <PagedList pages={pages}>
        {(rows) => (rows.length > 0 ? <DataTable<AiCall> title={t.title} rows={rows} columns={columns} pageSize={20} onRowClick={setOpen} toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />} /> : <EmptyState title={t.emptyTitle} text={t.emptyText} />)}
      </PagedList>
      {open !== null && (
        <Drawer title={p.purposes[open.purpose].name} sub={time(open.createdAt)} onClose={() => setOpen(null)}>
          <div className="flex flex-col gap-1 text-sm">
            <span><Pill tone={CALL_TONE[open.status]}>{p.statuses[open.status]}</Pill></span>
            <span className="text-fu-body">{p.statusHelp[open.status]}</span>
          </div>
          {reason !== null && <div className="flex flex-col gap-1 text-sm"><span className="ig-muted">{t.code}</span><span className="text-fu-ink">{reason.name}</span>{reason.what !== '' && <span className="text-fu-body">{reason.what}</span>}</div>}
          <div>
            <FieldRow label={t.actor} value={p.actors[open.actorKind]} />
            <FieldRow label={t.duration} value={duration(open.latencyMs)} />
            <FieldRow label={t.cost} value={usd(open.costMicros, true)} />
            <FieldRow label={t.reserved} value={usd(open.reservedCostMicros, true)} />
            <FieldRow label={t.input} value={count(open.inputTokens)} />
            <FieldRow label={t.output} value={count(open.outputTokens)} />
            {open.cacheReadTokens !== null && open.cacheReadTokens > 0 && <FieldRow label={t.cacheRead} value={count(open.cacheReadTokens)} />}
            {open.cacheWriteTokens !== null && open.cacheWriteTokens > 0 && <FieldRow label={t.cacheWrite} value={count(open.cacheWriteTokens)} />}
            <FieldRow label={t.llmCalls} value={count(open.llmCalls)} />
            <FieldRow label={t.model} value={<span className="block break-all text-right">{open.provider} / {open.model}</span>} />
            <FieldRow label={t.prompt} value={<span className="block break-all text-right">{open.promptVersion ?? '—'}</span>} />
            <FieldRow label={t.settled} value={open.settledAt === null ? '—' : time(open.settledAt)} />
          </div>
        </Drawer>
      )}
    </>
  );
}
