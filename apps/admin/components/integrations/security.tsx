'use client';
// A-16 Güvenlik olayları (ADM-12; LOG-01, LOG-02): özet sayılar, gün gün grafik, süzgeçli liste ve tek olay. Süzgeç ve açık olay adreste
// durur (lib/integrations.ts); adrese yalnız sabit kod ve kimlik yazılır. Sorgu ve açılan olay denetim kaydına geçer (sunucuda).
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { useCatalog, useLoad } from '@/components/catalog/hooks';
import { CsvButton, EmptyState, LoadError, Loading } from '@/components/catalog/ui';
import { type ChartPoint, ColumnChart } from '@/components/charts';
import { Card, type Column, DataTable, Drawer, FieldRow, Icons, Pill } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { istanbulDay, lastDays } from '@/lib/ai';
import { ApiError, api, type SecurityEvent, type SecurityEventDetail, type SecuritySummary } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import {
  CATEGORIES, DECISIONS, eventName, eventReason, HEADLINES, NO_FILTER, type Only, readSecurityHash, SECURITY_RANGES, securityHash, type SecurityFilter, securityQuery, SEVERITIES, SEVERITY_TONE,
} from '@/lib/integrations';
import { usePages } from '@/lib/use-pages';

export function Security({ filter: parts, onGo }: { filter: readonly string[]; onGo: (...parts: string[]) => void }) {
  const { m, t, number, time, me, handle } = useCatalog();
  const p = t.integrations;
  const s = p.security;
  const f = readSecurityHash(parts);
  const { days, category, minSeverity, decision, open } = f;
  const only = f.only === null ? '' : `${f.only.kind}:${f.only.value}`;
  const [tick, setTick] = useState(0);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const set = (change: Partial<SecurityFilter>) => onGo(...securityHash({ ...f, open: null, ...change }));

  useEffect(() => {
    api.adminUsers().then((all) => setNames(new Map(all.map((u) => [u.id, u.displayName]))), handle);
  }, [handle]);

  const loadSummary = useCallback(() => {
    void tick;
    return api.securitySummary(days);
  }, [days, tick]);
  const summary = useLoad(loadSummary);
  // Aralık süzgeç değişince bir kez hesaplanır: imleç aynı aralığa bağlıdır.
  const query = useMemo(() => {
    void tick;
    const now = new Date();
    const [kind, value = ''] = only.split(':');
    return securityQuery({ days, category, minSeverity, decision, only: only === '' ? null : { kind: kind as Only['kind'], value } }, lastDays(days, istanbulDay(now)).from, now);
  }, [days, category, minSeverity, decision, only, tick]);
  const fetcher = useCallback((cursor?: string) => api.securityEvents(query, cursor), [query]);
  const pages = usePages(fetcher, handle);

  const who = (e: SecurityEvent) =>
    e.actor.kind === 'admin' && e.actor.id !== null ? (e.actor.id === me?.id ? me.displayName : (names.get(e.actor.id) ?? p.actors.admin)) : e.actor.kind === null ? p.noActor : p.actors[e.actor.kind];
  const why = (e: SecurityEvent) => eventReason(p, e);
  const columns: Column<SecurityEvent>[] = [
    { key: 'when', label: s.when, sort: (e) => e.occurredAt, render: (e) => time(e.occurredAt) },
    { key: 'event', label: s.event, sort: (e) => eventName(p, e.type), render: (e) => <span className="flex flex-col"><span className="ig-cell-main whitespace-normal">{eventName(p, e.type)}</span><span className="ig-muted text-xs">{p.categories[e.category].name}</span></span> },
    { key: 'severity', label: s.severity, sort: (e) => SEVERITIES.indexOf(e.severity), render: (e) => <Pill tone={SEVERITY_TONE[e.severity]}>{p.severities[e.severity]}</Pill> },
    { key: 'decision', label: s.decision, sort: (e) => e.decision ?? '', render: (e) => (e.decision === null ? '—' : p.decisions[e.decision]) },
    { key: 'reason', label: s.reason, sort: (e) => why(e) ?? '', render: (e) => <span className="block max-w-[240px] whitespace-normal">{why(e) ?? '—'}</span> },
    { key: 'who', label: s.who, sort: who, render: who },
    { key: 'ip', label: s.ip, render: (e) => <code className="text-xs">{e.declaredIpMasked ?? e.peerIpMasked ?? '—'}</code> },
  ];
  const exportCsv = (rows: SecurityEvent[]) =>
    downloadCsv('guvenlik-olaylari.csv', [s.when, s.code, s.event, s.category, s.severity, s.decision, s.reason, s.who, s.route, s.request, s.peerIp, s.declaredIp], rows.map((e) => [
      e.occurredAt, e.type, eventName(p, e.type), p.categories[e.category].name, p.severities[e.severity], e.decision === null ? '' : p.decisions[e.decision], why(e) ?? '', who(e), e.route ?? '', e.requestId ?? '', e.peerIpMasked ?? '', e.declaredIpMasked ?? '',
    ]));
  const filtered = category !== '' || minSeverity !== '' || decision !== '' || f.only !== null;
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-prose text-sm text-fu-body">{s.lead}</p>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="ig-label min-w-36">
          {s.range}
          <select className="ig-field" value={days} onChange={(e) => set({ days: Number(e.target.value) })}>{SECURITY_RANGES.map((n) => <option key={n} value={n}>{n === 1 ? s.today : s.days(number(n))}</option>)}</select>
        </label>
        <button type="button" className="ig-btn" onClick={() => setTick((n) => n + 1)}><Icons.Refresh size={16} />{m.overview.refresh}</button>
      </div>
      {summary.data === null ? (summary.error !== null ? <LoadError error={summary.error} onRetry={() => void summary.reload()} /> : <Loading />) : <Summary data={summary.data} category={category} onPick={(c) => set({ category: c, only: null })} />}
      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect label={s.category} value={category} onChange={(v) => set({ category: v as SecurityFilter['category'] })} options={CATEGORIES.map((id) => ({ id, label: p.categories[id].name }))} />
        <FilterSelect label={s.minSeverity} value={minSeverity} onChange={(v) => set({ minSeverity: v as SecurityFilter['minSeverity'] })} options={SEVERITIES.map((id) => ({ id, label: p.severities[id] }))} />
        <FilterSelect label={s.decision} value={decision} onChange={(v) => set({ decision: v as SecurityFilter['decision'] })} options={DECISIONS.map((id) => ({ id, label: p.decisions[id] }))} />
        {f.only !== null && <span className="self-center text-sm text-fu-ink">{s.only[f.only.kind]}</span>}
        {filtered && <button type="button" className="ig-btn" onClick={() => onGo(...securityHash({ ...NO_FILTER, days }))}>{s.clear}</button>}
      </div>
      <PagedList pages={pages}>
        {(rows) => (rows.length > 0 ? <DataTable<SecurityEvent> title={s.title} rows={rows} columns={columns} pageSize={20} onRowClick={(e) => set({ open: e.id })} toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />} /> : <EmptyState title={s.emptyTitle} text={s.emptyText} />)}
      </PagedList>
      {open !== null && <Detail key={open} id={open} who={who} onClose={() => set({})} onOnly={(x) => onGo(...securityHash({ ...NO_FILTER, days, only: x }))} />}
    </div>
  );
}

function Summary({ data, category, onPick }: { data: SecuritySummary; category: string; onPick: (c: SecurityFilter['category']) => void }) {
  const { t, lang, number } = useCatalog();
  const p = t.integrations;
  const s = p.security;
  const locale = lang === 'tr' ? 'tr-TR' : 'en-GB';
  const short = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const long = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const points: ChartPoint[] = data.byDay.map((d) => {
    const at = new Date(`${d.day}T00:00:00Z`);
    return { key: d.day, label: long.format(at), short: short.format(at), value: d.total, part: d.important };
  });
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {HEADLINES.map((id) => {
          const n = data.byCategory.find((c) => c.category === id);
          return (
            <button key={id} type="button" className="text-left" aria-pressed={category === id} title={p.categories[id].what} onClick={() => onPick(category === id ? '' : id)}>
              <Card>
                <span className="block text-sm text-fu-muted">{p.categories[id].name}</span>
                <span className="block text-3xl tracking-tight text-fu-ink">{number(n?.total ?? 0)}</span>
                <span className="ig-muted block text-xs">{s.last24h(number(n?.last24h ?? 0))}</span>
              </Card>
            </button>
          );
        })}
      </div>
      {data.days > 1 && data.total > 0 && (
        <Card title={s.chart} sub={s.chartNote}>
          <ColumnChart points={points} title={s.chart} valueName={s.events.toLocaleLowerCase(lang)} partName={s.important} restName={s.rest} first={s.day} />
        </Card>
      )}
    </>
  );
}

function Detail({ id, who, onClose, onOnly }: { id: string; who: (e: SecurityEvent) => ReactNode; onClose: () => void; onOnly: (only: Only) => void }) {
  const { m, t, number, time, handle } = useCatalog();
  const p = t.integrations;
  const s = p.security;
  const [data, setData] = useState<SecurityEventDetail | null>(null);
  const [error, setError] = useState<'missing' | 'failed' | null>(null);
  useEffect(() => {
    let live = true;
    api.securityEvent(id).then(
      (d) => {
        if (live) setData(d);
      },
      (err: unknown) => {
        handle(err);
        if (live) setError(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed');
      },
    );
    return () => {
      live = false;
    };
  }, [id, handle]);
  if (data === null) {
    return (
      <Drawer title={s.detail} onClose={onClose}>
        {error === null ? <p className="ig-muted text-sm" role="status">{m.common.loading}</p> : <p role="alert" className="text-sm text-fu-negative-text">{error === 'missing' ? s.notFound : m.common.error}</p>}
      </Drawer>
    );
  }
  const { event: e, related } = data;
  const reason = eventReason(p, e);
  const code = (v: string | null) => (v === null ? s.none : <code className="block break-all text-right text-xs">{v}</code>);
  const links: { key: string; label: string; count: number; only: Only | null }[] = [
    { key: 'actor', label: s.sameActor, count: related.sameActor, only: e.actor.id === null ? null : { kind: 'actor', value: e.actor.id } },
    { key: 'subject', label: s.sameSubject, count: related.sameSubject, only: e.subjectKey === null ? null : { kind: 'subject', value: e.subjectKey } },
    { key: 'request', label: s.sameRequest, count: related.sameRequest, only: e.requestId === null ? null : { kind: 'request', value: e.requestId } },
  ];
  return (
    <Drawer title={eventName(p, e.type)} sub={time(e.occurredAt)} onClose={onClose}>
      <div className="flex flex-col gap-1 text-sm">
        <span className="flex flex-wrap gap-2"><Pill tone={SEVERITY_TONE[e.severity]}>{p.severities[e.severity]}</Pill>{e.decision !== null && <Pill>{p.decisions[e.decision]}</Pill>}</span>
        <span className="text-fu-body">{p.categories[e.category].what}</span>
      </div>
      <div>
        <FieldRow label={s.category} value={p.categories[e.category].name} />
        <FieldRow label={s.reason} value={<span className="block text-right">{reason ?? s.none}</span>} />
        <FieldRow label={s.who} value={who(e)} />
        <FieldRow label={s.peerIp} value={code(e.peerIpMasked)} />
        {e.declaredIpMasked !== null && <FieldRow label={s.declaredIp} value={code(e.declaredIpMasked)} />}
        <FieldRow label={s.route} value={code(e.route)} />
        <FieldRow label={s.request} value={code(e.requestId)} />
        <FieldRow label={s.code} value={code(e.type)} />
      </div>
      <div>
        <p className="mb-1 text-sm text-fu-ink">{s.related}</p>
        {links.filter((x) => x.only !== null).map((x) => (
          <FieldRow key={x.key} label={x.label} value={<span className="flex items-center gap-3">{number(x.count)}{x.count > 0 && x.only !== null && <button type="button" className="text-fu-accent-text hover:underline" aria-label={`${s.show}: ${x.label}`} onClick={() => onOnly(x.only as Only)}>{s.show}</button>}</span>} />
        ))}
      </div>
      {e.details !== null && Object.keys(e.details).length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="ig-label">{s.details}</span>
          <pre className="max-h-60 overflow-auto rounded-fu-md bg-fu-sunken p-3 text-xs text-fu-body">{JSON.stringify(e.details, null, 2)}</pre>
        </div>
      )}
      {e.actor.kind === 'user' && e.actor.id !== null && <Link href={`/destek#kullanici/${e.actor.id}`} className="ig-btn self-start">{s.openAccount}</Link>}
    </Drawer>
  );
}
