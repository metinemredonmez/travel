'use client';
// A-19 İYS sekmesi (ADM-10, G-26): pazarlama kararları ve aktarımı. İYS'nin beş kez geri çevirdiği karar burada çözülür: yeniden dene ya da
// iki yöneticiyle geçersiz say. Karar sunucudadır; pencere gerekçe ve yeniden doğrulama ister (AZ-05, SES-03).
import { useCallback, useEffect, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { CsvButton } from '@/components/deliveries/shared';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill, type Tone, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { SecureDialog } from '@/components/secure-dialog';
import { api, type IysDelivery } from '@/lib/api';
import { iysActions, type IysCommandKind, messageRef } from '@/lib/consents';
import { downloadCsv } from '@/lib/csv';
import { label } from '@/lib/ops-codes';
import { useSession } from '@/lib/session';
import { usePages } from '@/lib/use-pages';

const TONE: Record<IysDelivery['status'], Tone> = { pending: 'warn', synced: 'pos', failed: 'neg', not_applicable: 'neutral' };

export function Iys({ tick, onChanged }: { tick: number; onChanged: () => void }) {
  const { m, t: cat, time, day, number } = useCatalog();
  const t = m.deliveriesPage;
  const p = cat.consents;
  const c = m.codes;
  const { me, handle } = useSession();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<IysDelivery | null>(null);
  const [asking, setAsking] = useState<{ row: IysDelivery; kind: IysCommandKind } | null>(null);
  const fetcher = useCallback((cursor?: string) => api.iysDeliveries({ status, cursor }), [status]);
  const pages = usePages(fetcher, handle);
  const { reload } = pages;
  useEffect(() => {
    if (tick > 0) void reload(true);
  }, [tick, reload]);

  const text: Record<IysCommandKind, { title: string; body: string }> = {
    retry: { title: p.retry, body: p.retryBody },
    request_void: { title: p.requestVoid, body: p.requestVoidBody },
    approve_void: { title: p.approveVoid, body: p.approveVoidBody },
    reject_void: { title: p.rejectVoid, body: p.rejectVoidBody },
  };
  const to = (i: IysDelivery) => i.toMasked ?? t.addressDeleted;
  const state = (i: IysDelivery) => (i.needsDecision ? p.held : label(c.iysStatus, i.status));
  const actions = (i: IysDelivery) => iysActions(i, me?.id ?? null);
  const ask = (row: IysDelivery, kind: IysCommandKind) => {
    setOpen(null);
    setAsking({ row, kind });
  };
  const message = (i: IysDelivery) => {
    const ref = messageRef(i.messageRef);
    return ref === null ? null : `${label(c.templates, ref.template)} · ${day(ref.day)}`;
  };
  const columns: Column<IysDelivery>[] = [
    { key: 'at', label: t.decidedAt, sort: (i) => i.decidedAt, render: (i) => time(i.decidedAt) },
    { key: 'to', label: t.recipient, render: (i) => <span className="ig-cell-main">{to(i)}</span> },
    { key: 'decision', label: t.decision, sort: (i) => i.decision, render: (i) => label(c.iysDecision, i.decision) },
    { key: 'source', label: t.source, sort: (i) => i.source, render: (i) => label(c.iysSource, i.source) },
    { key: 'status', label: m.ops.status, sort: (i) => `${i.needsDecision ? 0 : 1}${i.status}`, render: (i) => <Pill tone={TONE[i.status]}>{state(i)}</Pill> },
    { key: 'synced', label: t.syncedAt, sort: (i) => i.syncedAt ?? '', render: (i) => (i.syncedAt === null ? m.ops.none : time(i.syncedAt)) },
  ];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={m.ops.status} value={status} onChange={setStatus} options={[{ id: 'held', label: p.heldFilter }, ...Object.entries(c.iysStatus).map(([id, l]) => ({ id, label: l }))]} />
      </div>
      <PagedList pages={pages}>
        {(rows) => (
          <DataTable<IysDelivery>
            title={t.tabs.iys} rows={rows} columns={columns} pageSize={20} empty={t.emptyIys} onRowClick={setOpen}
            searchText={(i) => `${i.toMasked ?? ''} ${label(c.iysDecision, i.decision)} ${label(c.iysSource, i.source)} ${state(i)}`}
            actions={(i) => actions(i).map((kind) => ({ label: text[kind].title, icon: kind === 'retry' ? Icons.Refresh : kind === 'approve_void' ? Icons.Check : Icons.X, onClick: () => ask(i, kind) }))}
            toolbar={
              <CsvButton rows={rows} onClick={() => downloadCsv('iys.csv', [t.decidedAt, t.recipient, t.decision, t.source, p.message, t.channel, m.ops.status, p.attempts, t.syncedAt], rows.map((i) => [
                i.decidedAt, to(i), label(c.iysDecision, i.decision), label(c.iysSource, i.source), message(i), label(c.channel, i.channel), state(i), i.attempts, i.syncedAt,
              ]))} />
            }
          />
        )}
      </PagedList>
      {open !== null && (
        <Drawer
          title={label(c.iysDecision, open.decision)} sub={to(open)} onClose={() => setOpen(null)}
          footer={actions(open).length === 0 ? undefined : (
            <>
              {actions(open).map((kind, n) => <button key={kind} className={n === 0 ? 'ig-primary' : 'ig-btn'} onClick={() => ask(open, kind)}>{text[kind].title}</button>)}
            </>
          )}
        >
          {open.needsDecision && <p className="text-sm text-fu-body">{p.heldText}</p>}
          <FieldRow label={m.ops.status} value={<Pill tone={TONE[open.status]}>{state(open)}</Pill>} />
          <FieldRow label={t.source} value={label(c.iysSource, open.source)} />
          {message(open) !== null && <FieldRow label={p.message} value={message(open)} />}
          <FieldRow label={t.channel} value={label(c.channel, open.channel)} />
          <FieldRow label={t.decidedAt} value={time(open.decidedAt)} />
          <FieldRow label={t.syncedAt} value={open.syncedAt === null ? m.ops.none : time(open.syncedAt)} />
          {open.attempts > 0 && <FieldRow label={p.attempts} value={number(open.attempts)} />}
          {open.needsDecision && <FieldRow label={p.waiting} value={number(open.waitingBehind)} />}
          {open.voidRequest !== null && (
            <>
              <FieldRow label={p.voidOpen} value={<span className="flex flex-col items-end text-right">{p.voidBy(open.voidRequest.requestedByName)}<span className="ig-muted text-xs">{time(open.voidRequest.requestedAt)}</span></span>} />
              <FieldRow label={p.reason} value={open.voidRequest.reason} />
              {open.voidRequest.requestedBy === me?.id && <p className="ig-muted text-xs">{p.voidMine}</p>}
            </>
          )}
        </Drawer>
      )}
      {asking !== null && (
        <SecureDialog
          title={text[asking.kind].title} confirm={text[asking.kind].title} danger={asking.kind === 'approve_void'}
          body={<div className="flex flex-col gap-2"><p className="text-fu-ink">{to(asking.row)} · {label(c.iysDecision, asking.row.decision)}</p><p>{text[asking.kind].body}</p></div>}
          reason={{ label: p.reason, hint: p.reasonHint, required: true, min: 10, max: 500 }}
          work={(reason) => api.iysCommand(asking.row.id, { kind: asking.kind, reason })}
          onDone={() => {
            toast(p.done[asking.kind]);
            setAsking(null);
            onChanged();
          }}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
}
