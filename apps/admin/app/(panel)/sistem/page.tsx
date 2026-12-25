'use client';
// A-14 Sistem durumu (ADM-10; G-07): sunucular, kuyruklar, iş geçmişi, komutlar ve saklama temizliği. Panel kuyruk
// deposuna bağlanmaz: sayılar arka plan işçisinin yazdığı tablolardan gelir, komut tabloya yazılır ve işçi uygular.
// Eski bilgiyle "çalışıyor" denmez (EXC-01): karar sunucudadır, burada yalnız gösterilir.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, type Column, DataTable, Drawer, FieldRow, Icons, PageHeader, Pill, type RowAction, Tabs, type Tone } from '@/components/ingot/shell/kit';
import { CommandDialog, type CommandTarget, FilterSelect, LoadFailed, PagedList } from '@/components/ops-ui';
import { api, type JobCommand, type JobCommandKind, type JobRun, type RetentionStep, type SystemQueue, type SystemService, type SystemStatus } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { useI18n } from '@/lib/i18n';
import { described, label, reasonText, scheduleText } from '@/lib/ops-codes';
import { useSession } from '@/lib/session';
import { useHash } from '@/lib/use-hash';
import { usePages } from '@/lib/use-pages';
import { useAutoRefresh, usePolling } from '@/lib/use-refresh';

const TABS = ['kuyruklar', 'gecmis', 'komutlar', 'saklama'] as const;
type TabId = (typeof TABS)[number];

const HEALTH_TONE: Record<SystemQueue['health'], Tone> = { ok: 'pos', paused: 'warn', failing: 'neg', late: 'neg', no_consumer: 'neg', stale: 'warn', unknown: 'neutral' };
const HEALTH_ORDER: readonly SystemQueue['health'][] = ['failing', 'late', 'no_consumer', 'stale', 'paused', 'unknown', 'ok'];
const SERVICE_TONE: Record<SystemService['state'], Tone> = { up: 'pos', degraded: 'warn', down: 'neg', unknown: 'neutral', not_configured: 'neutral' };
const OUTCOME_TONE: Record<JobRun['outcome'], Tone> = { ok: 'pos', retry: 'warn', dead: 'neg' };
const COMMAND_TONE: Record<JobCommand['status'], Tone> = { pending: 'warn', running: 'warn', done: 'pos', failed: 'neg', expired: 'neutral' };
const RANGES = { '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 } as const;
type Range = keyof typeof RANGES;
/** Olay kutusunda en eski olay bu kadar beklediyse bakılmalı (genel bakıştaki eşikle aynı). */
const OUTBOX_SLOW_SECONDS = 300;

type QueueRow = SystemQueue & { id: string };

export default function SystemPage() {
  const { m, time } = useI18n();
  const t = m.systemPage;
  const { me, handle } = useSession();
  const [hash, go] = useHash();
  const tab: TabId = TABS.find((x) => x === hash[0]) ?? 'kuyruklar';
  const arg = hash[1] ?? '';
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<CommandTarget | null>(null);
  const [tick, setTick] = useState(0);
  const isAdmin = me?.roles.includes('admin') === true;

  const load = useCallback(async (auto: boolean) => {
    try {
      setStatus(await api.systemStatus(auto));
      setFailed(false);
    } catch (err) {
      handle(err);
      setFailed(true);
    }
  }, [handle]);

  // Bekleyen komut varken sık, yoksa 15 saniyede bir; sekme arka plandayken istek atılmaz.
  const waiting = status?.queues.some((q) => q.openCommand !== null) === true;
  useAutoRefresh(load, waiting ? 3_000 : 15_000, isAdmin, tick);

  if (!isAdmin) return null;
  const queues: QueueRow[] = (status?.queues ?? []).map((q) => ({ ...q, id: q.queue }));
  const problems = queues.filter((q) => q.health !== 'ok' && q.health !== 'paused').length;
  const refresh = () => setTick((n) => n + 1);

  return (
    <>
      <PageHeader
        title={t.title}
        sub={t.sub}
        actions={
          <>
            {status && <span className="ig-muted text-xs">{m.ops.updated(time(status.generatedAt))}</span>}
            <button className="ig-btn" onClick={refresh}>
              <Icons.Refresh size={16} />
              {m.overview.refresh}
            </button>
          </>
        }
      />
      {failed && status !== null && <p role="alert" className="mb-3 text-sm text-fu-negative-text">{m.common.error}</p>}
      {failed && status === null && <LoadFailed onRetry={refresh} />}
      {!failed && status === null && <p className="ig-muted text-sm">{m.common.loading}</p>}
      {status !== null && (
        <>
          <Services status={status} />
          <div className="my-4 flex flex-wrap items-center justify-between gap-3">
            <Tabs<TabId>
              label={t.title}
              value={tab}
              onChange={(id) => go(id)}
              items={TABS.map((id) => ({ id, label: t.tabs[id], ...(id === 'kuyruklar' ? { count: queues.length } : {}) }))}
            />
            <Pill tone={problems > 0 ? 'warn' : 'pos'}>{problems > 0 ? t.problems(problems) : t.allGood}</Pill>
          </div>
          {tab === 'kuyruklar' && (
            <Queues queues={queues} now={status.generatedAt} open={arg} onOpen={(q) => go('kuyruklar', q)} onHistory={(q) => go('gecmis', q)} onCommand={setTarget} />
          )}
          {tab === 'gecmis' && <Runs queues={queues} queue={queues.some((q) => q.queue === arg) ? arg : ''} onQueue={(q) => go('gecmis', q)} onCommand={setTarget} tick={tick} />}
          {tab === 'komutlar' && <Commands queues={queues} tick={tick} />}
          {tab === 'saklama' && <Retention tick={tick} />}
        </>
      )}
      {target !== null && <CommandDialog target={target} onClose={() => setTarget(null)} onSent={refresh} />}
    </>
  );
}

function Services({ status }: { status: SystemStatus }) {
  const { m, number, time } = useI18n();
  const t = m.systemPage;
  const seconds = (iso: string) => Math.max(0, Math.round((Date.parse(status.generatedAt) - Date.parse(iso)) / 1000));
  const slow = status.outbox.oldestSeconds > OUTBOX_SLOW_SECONDS;
  return (
    <section aria-label={t.services} className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-7">
      {status.services.map((s) => (
        <Card key={s.service}>
          <p className="mb-2 text-sm text-fu-ink">{label(m.codes.services, s.service)}</p>
          <Pill tone={SERVICE_TONE[s.state]}>{label(m.codes.serviceState, s.state)}</Pill>
          <p className="ig-muted mt-2 text-xs">
            {s.startedAt !== null && s.state !== 'down' ? `${t.since}: ${m.ops.duration(seconds(s.startedAt))}` : s.lastSeenAt !== null ? `${t.lastSeen}: ${time(s.lastSeenAt)}` : ' '}
          </p>
          {s.instances > 1 && <p className="ig-muted text-xs">{t.instances(s.instances)}</p>}
        </Card>
      ))}
      <Card>
        <p className="mb-2 text-sm text-fu-ink">{t.outbox}</p>
        <Pill tone={slow ? 'warn' : 'pos'}>{status.outbox.pending > 0 ? t.outboxPending(number(status.outbox.pending)) : t.outboxEmpty}</Pill>
        <p className="ig-muted mt-2 text-xs">{status.outbox.pending > 0 ? t.outboxOldest(m.ops.duration(status.outbox.oldestSeconds)) : ' '}</p>
      </Card>
    </section>
  );
}

function Queues({ queues, now, open, onOpen, onHistory, onCommand }: {
  queues: QueueRow[];
  now: string;
  open: string;
  onOpen: (queue: string) => void;
  onHistory: (queue: string) => void;
  onCommand: (t: CommandTarget) => void;
}) {
  const { m, number, time } = useI18n();
  const t = m.systemPage;
  const c = m.codes;
  // Süreler sunucunun saatine göre hesaplanır (bilgisayarın saati yanlış olabilir).
  const relative = (iso: string | null) => {
    if (iso === null) return m.ops.none;
    const s = Math.round((Date.parse(now) - Date.parse(iso)) / 1000);
    if (Math.abs(s) < 5) return m.ops.justNow;
    return s > 0 ? m.ops.ago(m.ops.duration(s)) : m.ops.later(m.ops.duration(-s));
  };
  const name = (q: SystemQueue) => described(c.queues, q.queue).name;
  const group = (q: SystemQueue) => (q.health === 'ok' ? c.health.ok?.name : q.health === 'paused' ? c.health.paused?.name : m.overview.needsAttention) ?? '';
  const rows = useMemo(
    () => [...queues].sort((a, b) => HEALTH_ORDER.indexOf(a.health) - HEALTH_ORDER.indexOf(b.health) || described(c.queues, a.queue).name.localeCompare(described(c.queues, b.queue).name, 'tr')),
    [queues, c.queues],
  );
  const actions = (q: SystemQueue): RowAction[] => {
    const blocked = q.openCommand !== null;
    const act = (kind: JobCommandKind, icon: RowAction['icon'], hidden: boolean, danger = false): RowAction => ({
      label: c.commandKind[kind] ?? kind, icon, danger, hidden: hidden || blocked, onClick: () => onCommand({ queue: q.queue, kind }),
    });
    return [
      act('run_now', Icons.Play, q.schedule === null),
      // Gönderilemeyen SMS yeniden denenmez (kodun süresi geçmiştir); sunucu da reddeder.
      act('retry_failed', Icons.Refresh, q.failed === 0 || q.queue === 'sms-send'),
      act('resume', Icons.Play, !q.paused),
      act('pause', Icons.Pause, q.paused, true),
    ];
  };
  const schedule = (q: SystemQueue) => (q.schedule === null ? t.onEvent : scheduleText(c, q.schedule.pattern));

  const columns: Column<QueueRow>[] = [
    {
      key: 'name', label: m.ops.queue, sort: (q) => name(q),
      render: (q) => (
        <span className="flex flex-col">
          <span className="ig-cell-main">{name(q)}</span>
          <span className="ig-muted text-xs">{schedule(q)}</span>
        </span>
      ),
    },
    {
      key: 'health', label: m.ops.status, sort: (q) => HEALTH_ORDER.indexOf(q.health),
      render: (q) => (
        <span className="flex items-center gap-2">
          <Pill tone={HEALTH_TONE[q.health]}>{described(c.health, q.health).name}</Pill>
          {q.openCommand !== null && <Pill tone="info">{label(c.commandKind, q.openCommand)}…</Pill>}
        </span>
      ),
    },
    { key: 'ok', label: t.lastOk, sort: (q) => q.lastOkAt ?? '', render: (q) => (q.lastOkAt === null ? m.ops.never : <span title={time(q.lastOkAt)}>{relative(q.lastOkAt)}</span>) },
    { key: 'next', label: t.nextRun, sort: (q) => q.nextRunAt ?? '~', render: (q) => (q.nextRunAt === null ? m.ops.none : <span title={time(q.nextRunAt)}>{q.nextRunAt <= now ? m.ops.justNow : relative(q.nextRunAt)}</span>) },
    { key: 'waiting', label: t.waiting, sort: (q) => q.waiting + q.active + q.delayed, render: (q) => number(q.waiting + q.active + q.delayed) },
    { key: 'failed', label: t.failed, sort: (q) => q.failed, render: (q) => <span className={q.failed > 0 ? 'text-fu-negative-text' : undefined}>{number(q.failed)}</span> },
    { key: 'day', label: t.day, sort: (q) => q.last24h.dead * 1e6 + q.last24h.retry, render: (q) => t.dayText(number(q.last24h.ok), number(q.last24h.retry), number(q.last24h.dead)) },
  ];

  const exportCsv = () =>
    downloadCsv('kuyruklar.csv', [t.code, m.ops.queue, m.ops.status, t.schedule, t.lastOk, t.nextRun, t.waiting, t.active, t.delayed, t.failed, ...(['ok', 'retry', 'dead'] as const).map((o) => `${t.day}: ${c.outcome[o]}`)],
      rows.map((q) => [q.queue, name(q), described(c.health, q.health).name, schedule(q), q.lastOkAt, q.nextRunAt, q.waiting, q.active, q.delayed, q.failed, q.last24h.ok, q.last24h.retry, q.last24h.dead]));

  const shown = queues.find((q) => q.queue === open);
  const fields = shown && actions(shown).filter((a) => !a.hidden);
  return (
    <>
      <DataTable<QueueRow>
        title={t.tabs.kuyruklar}
        rows={rows}
        columns={columns}
        tabs={{ label: m.ops.status, value: group, options: [m.overview.needsAttention, c.health.ok?.name ?? '', c.health.paused?.name ?? ''] }}
        searchText={(q) => `${name(q)} ${q.queue} ${described(c.queues, q.queue).what}`}
        pageSize={25}
        actions={actions}
        onRowClick={(q) => onOpen(q.queue)}
        empty={t.emptyQueues}
        toolbar={
          <button className="ig-btn" onClick={exportCsv}>
            <Icons.Download size={16} />
            {m.ops.exportCsv}
          </button>
        }
      />
      {shown && (
        <Drawer
          title={name(shown)}
          sub={described(c.queues, shown.queue).what}
          onClose={() => onOpen('')}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <button className="ig-btn" onClick={() => onHistory(shown.queue)}>
                <Icons.Clock size={16} />
                {t.openHistory}
              </button>
              {fields?.map((a) => (
                <button key={a.label} className={a.danger ? 'ig-btn ig-danger' : 'ig-btn'} onClick={a.onClick}>
                  <a.icon size={16} />
                  {a.label}
                </button>
              ))}
            </div>
          }
        >
          <div className="flex flex-col gap-2">
            <span><Pill tone={HEALTH_TONE[shown.health]}>{described(c.health, shown.health).name}</Pill></span>
            <p className="ig-muted text-sm">{described(c.health, shown.health).what}</p>
          </div>
          {shown.openCommand !== null && <FieldRow label={t.openCommand} value={label(c.commandKind, shown.openCommand)} />}
          <FieldRow label={t.schedule} value={schedule(shown)} />
          <FieldRow label={t.nextRun} value={shown.nextRunAt === null ? m.ops.none : time(shown.nextRunAt)} />
          <FieldRow label={t.lastOk} value={shown.lastOkAt === null ? m.ops.never : time(shown.lastOkAt)} />
          <FieldRow label={t.lastFailure} value={shown.lastFailure === null ? m.ops.none : time(shown.lastFailure.at)} />
          {shown.lastFailure?.errorCode && (
            <FieldRow label={m.ops.reasonCode} value={<span className="flex flex-col items-end">{reasonText(c, shown.lastFailure.errorCode)}<code className="ig-muted text-xs">{shown.lastFailure.errorCode}</code></span>} />
          )}
          <FieldRow label={t.waiting} value={number(shown.waiting)} />
          <FieldRow label={t.active} value={number(shown.active)} />
          <FieldRow label={t.delayed} value={number(shown.delayed)} />
          <FieldRow label={t.failed} value={number(shown.failed)} />
          <FieldRow label={t.day} value={t.dayText(number(shown.last24h.ok), number(shown.last24h.retry), number(shown.last24h.dead))} />
          <FieldRow label={t.avgDuration} value={shown.last24h.avgDurationMs === null ? m.ops.none : m.ops.ms(shown.last24h.avgDurationMs)} />
          <FieldRow label={m.ops.attempts} value={number(shown.attempts)} />
          <FieldRow label={t.concurrency} value={number(shown.concurrency)} />
          <FieldRow label={t.timeout} value={m.ops.duration(shown.timeoutSeconds)} />
          <FieldRow label={t.captured} value={shown.capturedAt === null ? m.ops.never : time(shown.capturedAt)} />
          <FieldRow label={t.code} value={<code className="text-xs">{shown.queue}</code>} />
        </Drawer>
      )}
    </>
  );
}

function Runs({ queues, queue, onQueue, onCommand, tick }: { queues: QueueRow[]; queue: string; onQueue: (q: string) => void; onCommand: (t: CommandTarget) => void; tick: number }) {
  const { m, number, time } = useI18n();
  const t = m.systemPage;
  const c = m.codes;
  const { handle } = useSession();
  const [outcome, setOutcome] = useState('');
  const [trigger, setTrigger] = useState('');
  const [range, setRange] = useState<Range>('24h');
  const [open, setOpen] = useState<JobRun | null>(null);
  const fetcher = useMemo(() => {
    // Başlangıç anı süzgeçle birlikte bir kez hesaplanır: imleç aynı aralığa bağlıdır.
    const from = new Date(Date.now() - RANGES[range]).toISOString();
    return (cursor?: string) => api.jobRuns({ queue, outcome, trigger, from, cursor });
    // `tick`: Yenile düğmesi başlangıç anını yeniden hesaplatır.
  }, [queue, outcome, trigger, range, tick]);
  const pages = usePages(fetcher, handle);
  const name = (q: string) => described(c.queues, q).name;
  const retry = (r: JobRun) => {
    setOpen(null);
    onCommand({ queue: r.queue, kind: 'retry_job', jobRunId: r.id, detail: `${t.started}: ${time(r.startedAt)}` });
  };

  const columns: Column<JobRun>[] = [
    { key: 'at', label: t.started, sort: (r) => r.startedAt, render: (r) => time(r.startedAt) },
    { key: 'queue', label: m.ops.queue, sort: (r) => name(r.queue), render: (r) => <span className="ig-cell-main">{name(r.queue)}</span> },
    { key: 'outcome', label: t.outcome, sort: (r) => r.outcome, render: (r) => <Pill tone={OUTCOME_TONE[r.outcome]}>{label(c.outcome, r.outcome)}</Pill> },
    { key: 'reason', label: m.ops.reasonCode, render: (r) => <span className="block max-w-[280px] truncate" title={r.errorCode ?? undefined}>{r.errorCode === null ? m.ops.none : reasonText(c, r.errorCode)}</span> },
    { key: 'trigger', label: t.trigger, sort: (r) => r.trigger, render: (r) => label(c.trigger, r.trigger) },
    { key: 'attempt', label: t.attempt, sort: (r) => r.attempt, render: (r) => number(r.attempt) },
    { key: 'took', label: t.took, sort: (r) => r.durationMs, render: (r) => m.ops.ms(r.durationMs) },
  ];
  const exportCsv = (rows: JobRun[]) =>
    downloadCsv('is-gecmisi.csv', [t.started, t.finished, t.code, m.ops.queue, t.outcome, m.ops.reasonCode, t.trigger, t.attempt, `${t.took} (ms)`, t.jobId], rows.map((r) => [
      r.startedAt, r.finishedAt, r.queue, name(r.queue), label(c.outcome, r.outcome), r.errorCode, label(c.trigger, r.trigger), r.attempt, r.durationMs, r.jobId,
    ]));

  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={m.ops.queue} value={queue} onChange={onQueue} options={queues.map((q) => ({ id: q.queue, label: name(q.queue) })).sort((a, b) => a.label.localeCompare(b.label, 'tr'))} />
        <FilterSelect label={t.outcome} value={outcome} onChange={setOutcome} options={Object.entries(c.outcome).map(([id, l]) => ({ id, label: l }))} />
        <FilterSelect label={t.trigger} value={trigger} onChange={setTrigger} options={Object.entries(c.trigger).map(([id, l]) => ({ id, label: l }))} />
        <label className="ig-label min-w-36">
          {m.ops.range}
          <select className="ig-field" value={range} onChange={(e) => setRange(e.target.value as Range)}>
            <option value="24h">{m.ops.last24h}</option>
            <option value="7d">{m.ops.last7d}</option>
            <option value="30d">{m.ops.last30d}</option>
          </select>
        </label>
      </div>
      <PagedList pages={pages}>
        {(rows) => (
          <DataTable<JobRun>
            title={t.tabs.gecmis}
            rows={rows}
            columns={columns}
            searchText={(r) => `${name(r.queue)} ${r.queue} ${r.errorCode ?? ''} ${r.jobId}`}
            pageSize={20}
            actions={(r) => [{ label: label(c.commandKind, 'retry_job'), icon: Icons.Refresh, hidden: !r.retryable, onClick: () => retry(r) }]}
            onRowClick={setOpen}
            empty={t.emptyRuns}
            toolbar={
              <button className="ig-btn" disabled={rows.length === 0} onClick={() => exportCsv(rows)}>
                <Icons.Download size={16} />
                {m.ops.exportCsv}
              </button>
            }
          />
        )}
      </PagedList>
      <p className="ig-muted mt-3 text-xs">{t.runsNote}</p>
      {open !== null && (
        <Drawer
          title={name(open.queue)}
          sub={described(c.queues, open.queue).what}
          onClose={() => setOpen(null)}
          footer={open.retryable ? (
            <button className="ig-primary" onClick={() => retry(open)}>
              <Icons.Refresh size={16} />
              {label(c.commandKind, 'retry_job')}
            </button>
          ) : undefined}
        >
          <FieldRow label={t.outcome} value={<Pill tone={OUTCOME_TONE[open.outcome]}>{label(c.outcome, open.outcome)}</Pill>} />
          {open.errorCode !== null && <FieldRow label={m.ops.reasonCode} value={<span className="flex flex-col items-end">{reasonText(c, open.errorCode)}<code className="ig-muted text-xs">{open.errorCode}</code></span>} />}
          <FieldRow label={t.trigger} value={label(c.trigger, open.trigger)} />
          <FieldRow label={t.attempt} value={number(open.attempt)} />
          <FieldRow label={t.started} value={time(open.startedAt)} />
          <FieldRow label={t.finished} value={time(open.finishedAt)} />
          <FieldRow label={t.took} value={m.ops.ms(open.durationMs)} />
          <FieldRow label={t.jobId} value={<code className="text-xs break-all">{open.jobId}</code>} />
          <FieldRow label={t.code} value={<code className="text-xs">{open.queue}</code>} />
        </Drawer>
      )}
    </>
  );
}

function Commands({ queues, tick }: { queues: QueueRow[]; tick: number }) {
  const { m, number, time } = useI18n();
  const t = m.systemPage;
  const c = m.codes;
  const { handle } = useSession();
  const [queue, setQueue] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<JobCommand | null>(null);
  const fetcher = useCallback((cursor?: string, auto?: boolean) => api.jobCommands({ queue, status, cursor }, auto), [queue, status]);
  const pages = usePages(fetcher, handle);
  const { reload, rows } = pages;
  const name = (q: string) => described(c.queues, q).name;
  const running = rows?.some((r) => r.status === 'pending' || r.status === 'running') === true;

  useEffect(() => {
    if (tick > 0) void reload(true);
  }, [tick, reload]);
  const poll = useCallback((auto: boolean) => reload(true, auto), [reload]);
  usePolling(poll, 3_000, running);

  const result = (r: JobCommand) => (r.resultCode === null ? m.ops.none : label(c.commandResult, r.resultCode));
  const columns: Column<JobCommand>[] = [
    { key: 'at', label: t.requestedAt, sort: (r) => r.requestedAt, render: (r) => time(r.requestedAt) },
    { key: 'queue', label: m.ops.queue, sort: (r) => name(r.queue), render: (r) => <span className="ig-cell-main">{name(r.queue)}</span> },
    { key: 'kind', label: t.command, sort: (r) => r.kind, render: (r) => label(c.commandKind, r.kind) },
    { key: 'status', label: m.ops.status, sort: (r) => r.status, render: (r) => <Pill tone={COMMAND_TONE[r.status]}>{label(c.commandStatus, r.status)}</Pill> },
    { key: 'result', label: t.result, render: result },
    { key: 'by', label: t.requestedBy, sort: (r) => r.requestedBy.displayName, render: (r) => r.requestedBy.displayName },
    { key: 'reason', label: t.reason, render: (r) => <span className="block max-w-[260px] truncate" title={r.reason}>{r.reason}</span> },
  ];
  const exportCsv = (list: JobCommand[]) =>
    downloadCsv('kuyruk-komutlari.csv', [t.requestedAt, t.code, m.ops.queue, t.command, m.ops.status, t.result, t.affected, t.requestedBy, t.reason, t.closedAt], list.map((r) => [
      r.requestedAt, r.queue, name(r.queue), label(c.commandKind, r.kind), label(c.commandStatus, r.status), r.resultCode, r.affected, r.requestedBy.displayName, r.reason, r.finishedAt,
    ]));

  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={m.ops.queue} value={queue} onChange={setQueue} options={queues.map((q) => ({ id: q.queue, label: name(q.queue) })).sort((a, b) => a.label.localeCompare(b.label, 'tr'))} />
        <FilterSelect label={m.ops.status} value={status} onChange={setStatus} options={Object.entries(c.commandStatus).map(([id, l]) => ({ id, label: l }))} />
      </div>
      <PagedList pages={pages}>
        {(list) => (
          <DataTable<JobCommand>
            title={t.tabs.komutlar}
            rows={list}
            columns={columns}
            searchText={(r) => `${name(r.queue)} ${r.queue} ${r.reason} ${r.requestedBy.displayName}`}
            pageSize={20}
            onRowClick={setOpen}
            empty={t.emptyCommands}
            toolbar={
              <button className="ig-btn" disabled={list.length === 0} onClick={() => exportCsv(list)}>
                <Icons.Download size={16} />
                {m.ops.exportCsv}
              </button>
            }
          />
        )}
      </PagedList>
      {open !== null && (
        <Drawer title={label(c.commandKind, open.kind)} sub={name(open.queue)} onClose={() => setOpen(null)}>
          <FieldRow label={m.ops.status} value={<Pill tone={COMMAND_TONE[open.status]}>{label(c.commandStatus, open.status)}</Pill>} />
          <FieldRow label={t.result} value={result(open)} />
          {open.affected !== null && <FieldRow label={t.affected} value={number(open.affected)} />}
          <FieldRow label={t.requestedBy} value={open.requestedBy.displayName} />
          <FieldRow label={t.requestedAt} value={time(open.requestedAt)} />
          <FieldRow label={t.closedAt} value={open.finishedAt === null ? m.ops.none : time(open.finishedAt)} />
          {open.jobId !== null && <FieldRow label={t.jobId} value={<code className="text-xs break-all">{open.jobId}</code>} />}
          <div className="flex flex-col gap-1">
            <span className="ig-label">{t.reason}</span>
            <p className="text-sm break-words whitespace-pre-wrap text-fu-body">{open.reason}</p>
          </div>
        </Drawer>
      )}
    </>
  );
}

type StepRow = RetentionStep & { id: string };

function Retention({ tick }: { tick: number }) {
  const { m, number, time } = useI18n();
  const t = m.systemPage;
  const { handle } = useSession();
  const [rows, setRows] = useState<StepRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    try {
      setRows((await api.retentionSteps()).map((r) => ({ ...r, id: r.step })));
    } catch (err) {
      handle(err);
      setFailed(true);
    }
  }, [handle]);
  // `tick`: Yenile düğmesi.
  useEffect(() => void load(), [load, tick]);

  if (failed) return <LoadFailed onRetry={() => void load()} />;
  if (rows === null) return <p className="ig-muted text-sm">{m.common.loading}</p>;
  const name = (r: RetentionStep) => label(m.codes.retention, r.step);
  const result = (r: RetentionStep) => (r.lastResult === 'ok' ? t.resultOk : t.resultError);
  const columns: Column<StepRow>[] = [
    { key: 'step', label: t.step, sort: name, render: (r) => <span className="ig-cell-main">{name(r)}</span> },
    { key: 'result', label: t.lastResult, sort: (r) => r.lastResult, render: (r) => <Pill tone={r.lastResult === 'ok' ? 'pos' : 'neg'}>{result(r)}</Pill> },
    { key: 'last', label: t.lastRun, sort: (r) => r.lastRunAt, render: (r) => time(r.lastRunAt) },
    { key: 'ok', label: t.lastOk, sort: (r) => r.lastOkAt ?? '', render: (r) => (r.lastOkAt === null ? m.ops.never : time(r.lastOkAt)) },
    { key: 'n', label: t.lastAffected, sort: (r) => r.lastAffected, render: (r) => number(r.lastAffected) },
    { key: 'week', label: t.affected7d, sort: (r) => r.affected7d, render: (r) => number(r.affected7d) },
    { key: 'err', label: t.errors7d, sort: (r) => r.errors7d, render: (r) => <span className={r.errors7d > 0 ? 'text-fu-negative-text' : undefined}>{number(r.errors7d)}</span> },
  ];
  return (
    <>
      <DataTable<StepRow>
        title={t.tabs.saklama}
        rows={rows}
        columns={columns}
        tabs={{ label: t.lastResult, value: result, options: [t.resultOk, t.resultError] }}
        searchText={(r) => `${name(r)} ${r.step}`}
        pageSize={30}
        empty={t.emptyRetention}
        toolbar={
          <button
            className="ig-btn"
            disabled={rows.length === 0}
            onClick={() => downloadCsv('saklama.csv', [t.code, t.step, t.lastResult, t.lastRun, t.lastOk, t.lastAffected, t.affected7d, t.errors7d], rows.map((r) => [r.step, name(r), result(r), r.lastRunAt, r.lastOkAt, r.lastAffected, r.affected7d, r.errors7d]))}
          >
            <Icons.Download size={16} />
            {m.ops.exportCsv}
          </button>
        }
      />
      <p className="ig-muted mt-3 text-xs">{t.retentionNote}</p>
    </>
  );
}
