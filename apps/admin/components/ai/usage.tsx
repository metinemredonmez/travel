'use client';
// A-15 Kullanım (ADM-11): günlük harcama ve çağrı, ret oranı, süre ve nedenler. Yalnız toplam; kim olduğu yoktur (DAT-01).
import { useCallback, useState } from 'react';
import { useCatalog, useLoad } from '@/components/catalog/hooks';
import { CsvButton, EmptyState, LoadError, Loading } from '@/components/catalog/ui';
import { type ChartPoint, ColumnChart } from '@/components/charts';
import { Card, type Column, DataTable, Pill } from '@/components/ingot/shell/kit';
import { FilterSelect } from '@/components/ops-ui';
import { CALL_TONE, istanbulDay, lastDays, perDay, PURPOSES, rejectShare, totals, USAGE_RANGES } from '@/lib/ai';
import { type AiUsage, api } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { useAiText } from './shared';

type Outcome = AiUsage['outcomes'][number] & { id: string };
const MEASURES = ['cost', 'calls'] as const;
type Measure = (typeof MEASURES)[number];

export function Usage({ onGo }: { onGo: (...parts: string[]) => void }) {
  const { lang, number } = useCatalog();
  const { p, usd, code, duration } = useAiText();
  const t = p.usage;
  const [range, setRange] = useState<number>(28);
  const [purpose, setPurpose] = useState('');
  const [measure, setMeasure] = useState<Measure>('cost');
  const load = useCallback(() => api.aiUsage(lastDays(range, istanbulDay(new Date()))), [range]);
  const { data, error, reload } = useLoad(load);
  const short = new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const long = new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const filters = (
    <div className="flex flex-wrap items-end gap-3">
      <label className="ig-label min-w-36">
        {t.range}
        <select className="ig-field" value={range} onChange={(e) => setRange(Number(e.target.value))}>{USAGE_RANGES.map((n) => <option key={n} value={n}>{t.days(number(n))}</option>)}</select>
      </label>
      <FilterSelect label={t.purpose} value={purpose} onChange={setPurpose} options={PURPOSES.map((id) => ({ id, label: p.purposes[id].name }))} />
      <label className="ig-label min-w-36">
        {t.measure}
        <select className="ig-field" value={measure} onChange={(e) => setMeasure(e.target.value as Measure)}>{MEASURES.map((id) => <option key={id} value={id}>{t.measures[id]}</option>)}</select>
      </label>
    </div>
  );
  if (data === null) return <><div className="mb-4">{filters}</div>{error !== null ? <LoadError error={error} onRetry={() => void reload()} /> : <Loading />}</>;

  const days = perDay(data, purpose);
  const sum = totals(days.map((d) => ({ ...d, purpose: 'parse' as const })));
  const answered = sum.succeeded + sum.rejected;
  const rate = rejectShare(sum);
  const at = (date: string) => new Date(`${date}T00:00:00Z`);
  const points: ChartPoint[] = days.map((d) => ({
    key: d.date, label: long.format(at(d.date)), short: short.format(at(d.date)),
    ...(measure === 'cost' ? { value: d.costMicros } : { value: d.calls, part: d.failed + d.rejected }),
  }));
  const rows = PURPOSES.filter((x) => purpose === '' || x === purpose).map((x) => ({ id: x, ...totals(data.days.filter((d) => d.purpose === x)), latency: data.latency.find((l) => l.purpose === x) }));
  const outcomes: Outcome[] = data.outcomes.filter((o) => purpose === '' || o.purpose === purpose).map((o) => ({ ...o, id: `${o.purpose}/${o.status}/${o.code ?? ''}` }));
  const why = (o: Outcome) => (o.code === null ? { name: p.noCode, what: '' } : code(o.code));
  const columns: Column<Outcome>[] = [
    {
      key: 'code', label: t.code, sort: (o) => why(o).name,
      render: (o) => <span className="flex flex-col"><span className="ig-cell-main">{why(o).name}</span>{why(o).what !== '' && <span className="ig-muted whitespace-normal text-xs">{why(o).what}</span>}</span>,
    },
    { key: 'status', label: t.status, sort: (o) => p.statuses[o.status], render: (o) => <Pill tone={CALL_TONE[o.status]}>{p.statuses[o.status]}</Pill> },
    { key: 'purpose', label: t.purpose, sort: (o) => p.purposes[o.purpose].name, render: (o) => p.purposes[o.purpose].name },
    { key: 'calls', label: t.count, sort: (o) => o.calls, render: (o) => number(o.calls) },
  ];
  // Gün × kullanım yeri bir satır: tablo programında özetlenebilir.
  const exportCsv = () =>
    downloadCsv('ai-kullanimi.csv', [t.day, t.purpose, t.calls, t.ok, t.rejected, t.failed, t.denied, p.calls.input, p.calls.output, `${t.cost} (USD)`], data.days.filter((d) => purpose === '' || d.purpose === purpose).map((d) => [
      d.date, p.purposes[d.purpose].name, d.calls, d.succeeded, d.rejected, d.failed, d.denied, d.inputTokens, d.outputTokens, (d.costMicros / 1_000_000).toFixed(6),
    ]));
  const empty = sum.calls + sum.denied === 0;
  const facts = [
    { key: 'cost', label: t.cost, value: usd(sum.costMicros), note: sum.calls > 0 ? t.perCall(usd(Math.round(sum.costMicros / sum.calls))) : '' },
    { key: 'calls', label: t.calls, value: number(sum.calls), note: t.tokens(number(sum.inputTokens), number(sum.outputTokens)) },
    { key: 'rate', label: t.rejectRate, value: rate === null ? '—' : p.budget.percent(number(rate)), note: `${t.rejectNote(number(sum.rejected), number(answered))}, ${t.failedNote(number(sum.failed))}` },
    { key: 'denied', label: t.denied, value: number(sum.denied), note: t.deniedNote },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">{filters}<CsvButton disabled={empty} onClick={exportCsv} /></div>
      {empty ? <EmptyState title={t.emptyTitle} text={t.emptyText} /> : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {facts.map((f) => (
              <Card key={f.key}>
                <p className="text-sm text-fu-muted">{f.label}</p>
                <p className="text-3xl tracking-tight text-fu-ink">{f.value}</p>
                <p className="ig-muted text-xs">{f.note}</p>
              </Card>
            ))}
          </div>
          <Card title={measure === 'cost' ? t.chartCost : t.chartCalls} {...(measure === 'calls' ? { sub: t.problemNote } : {})}>
            {measure === 'cost'
              ? <ColumnChart points={points} title={t.chartCost} valueName={t.cost.toLocaleLowerCase(lang)} first={t.day} format={(n) => usd(n)} />
              : <ColumnChart points={points} title={t.chartCalls} valueName={t.calls.toLocaleLowerCase(lang)} partName={t.problem} restName={t.fine} first={t.day} />}
          </Card>
          <Card title={t.byPurpose}>
            <div className="ig-table-wrap">
              <div className="ig-table-scroll">
                <table className="ig-table">
                  <thead><tr><th>{t.purpose}</th><th>{t.calls}</th><th>{t.ok}</th><th>{t.rejected}</th><th>{t.failed}</th><th>{t.denied}</th><th>{t.median}</th><th>{t.slow}</th><th>{t.cost}</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td><span className="ig-cell-main" title={p.purposes[r.id].what}>{p.purposes[r.id].name}</span></td>
                        <td>{number(r.calls)}</td><td>{number(r.succeeded)}</td><td>{number(r.rejected)}</td><td>{number(r.failed)}</td><td>{number(r.denied)}</td>
                        <td>{duration(r.latency?.p50Ms ?? null)}</td><td>{duration(r.latency?.p95Ms ?? null)}</td><td>{usd(r.costMicros)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </Card>
          {outcomes.length === 0 ? <p className="ig-muted text-sm">{t.noOutcomes}</p> : (
            <div>
              <DataTable<Outcome> title={t.outcomes} rows={outcomes} columns={columns} pageSize={10} onRowClick={(o) => onGo('istekler', o.purpose, o.status, o.code ?? '')} />
              <p className="ig-muted mt-2 text-xs">{t.outcomesSub}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
