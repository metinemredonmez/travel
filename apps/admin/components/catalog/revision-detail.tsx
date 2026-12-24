'use client';
// A-04 Revizyon ayrıntısı (ADM-02 AC4): alan alan önce ve sonra, yayın engelleri ve karar. Gönderen ya da veriyi giren
// kişi onaylayamaz (dört göz; BUS-01); düğmenin kapalı olma nedeni açık yazılır, kararı sunucu verir.
import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';
import { Card, FieldRow, Icons, PageHeader, useToast } from '@/components/ingot/shell/kit';
import { api, type DiffEntry, mediaContentUrl, type Revision } from '@/lib/api';
import { blockerTarget, blockerText, diffKey, diffPhoto, diffTitle, splitBlockers, valueLines } from '@/lib/catalog';
import { codeText } from '@/lib/catalog-codes';
import { foldText } from '@/lib/fold';
import { useCatalog, useLoad, useWrite } from './hooks';
import { RevisionPill } from './revision-list';
import { ConfirmDialog, LoadError, Loading, StatusPill } from './ui';

type Decision = 'approve' | 'reject' | 'withdraw';

export function RevisionDetail({ id, back }: { id: string; back: () => void }) {
  const { m, t, c, me, time, number, allowed } = useCatalog();
  const p = t.revisions;
  const load = useCallback(() => api.revision(id), [id]);
  const { data: r, error, reload, set } = useLoad(load);
  const [dialog, setDialog] = useState<Decision | null>(null);
  const button = <button type="button" className="ig-btn" onClick={back}><Icons.ChevronsLeft size={16} />{p.back}</button>;
  if (error !== null && r === null) return <><PageHeader title={m.nav.revisions} actions={button} /><LoadError error={error} onRetry={() => void reload()} /></>;
  if (r === null) return <Loading />;

  const pending = r.status === 'pending';
  const decider = allowed('adminApproveRevision');
  const mine = r.submittedBy === me?.id;
  const { submit, approve } = splitBlockers(r.blockers);
  const blockers = [...submit, ...approve];
  const stale = pending && r.placeVersion !== r.basePlaceVersion;
  const why = !pending ? null : !r.decision.allowed ? codeText(c.decision, r.decision.reason ?? 'role') : stale ? p.staleNote : blockers.length > 0 ? p.blocked : null;
  return (
    <>
      <PageHeader
        title={r.placeName}
        sub={`${codeText(c.revisionKind, r.kind)} · ${time(r.submittedAt)} · ${r.submittedByName ?? ''}`}
        actions={
          <>
            {button}
            <Link className="ig-btn" href={`/tesisler#${r.placeId}`}>{t.openPlace}<Icons.ChevronRight size={16} /></Link>
            {pending && mine && allowed('adminWithdrawRevision') && <button type="button" className="ig-btn" onClick={() => setDialog('withdraw')}>{p.withdraw}</button>}
            {pending && decider && <button type="button" className="ig-btn ig-danger" disabled={!r.decision.allowed} aria-describedby="karar-nedeni" onClick={() => setDialog('reject')}><Icons.X size={16} />{p.reject}</button>}
            {pending && decider && <button type="button" className="ig-primary" disabled={!r.decision.allowed || stale || blockers.length > 0} aria-describedby="karar-nedeni" onClick={() => setDialog('approve')}><Icons.Check size={16} />{p.approve}</button>}
          </>
        }
      />
      <section className="ig-card" aria-label={p.summary}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="ig-muted text-xs">{p.revision}</span>
          <RevisionPill status={r.status} />
          <span className="ig-muted text-xs">{p.place}</span>
          <StatusPill status={r.placeStatus} />
          <span className="ig-muted text-xs">{p.changeCount(number(r.diff.length))}</span>
        </div>
        <p id="karar-nedeni" className="mt-3 text-sm text-fu-ink">{why ?? (pending ? p.readyToDecide : p.closed)}</p>
        {r.note && <div className="mt-2"><FieldRow label={p.note} value={r.note} /></div>}
        {r.decidedAt && <FieldRow label={p.decided} value={`${time(r.decidedAt)}${r.decidedByName ? ` · ${r.decidedByName}` : ''}`} />}
        {r.decisionNote && <FieldRow label={p.decisionNote} value={r.decisionNote} />}
        {pending && blockers.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2">
            {blockers.map((b) => {
              const to = blockerTarget(b.pointer);
              return <li key={`${b.pointer}|${b.code}`}><Link className="inline-block rounded-fu-md border border-fu-line px-2.5 py-1 text-xs text-fu-accent-text hover:bg-fu-hover" href={`/tesisler#${[r.placeId, to.tab, to.item].filter(Boolean).join('/')}`}>{blockerText(c, b)}</Link></li>;
            })}
          </ul>
        )}
      </section>
      <div className="mt-4"><DiffCard diff={r.diff} first={r.kind === 'publish'} /></div>
      {dialog !== null && <DecisionDialog decision={dialog} revision={r} onClose={() => setDialog(null)} onDone={set} onConflict={() => reload(true)} />}
    </>
  );
}

function DecisionDialog({ decision, revision, onClose, onDone, onConflict }: { decision: Decision; revision: Revision; onClose: () => void; onDone: (r: Revision) => void; onConflict: () => unknown }) {
  const { t } = useCatalog();
  const p = t.revisions;
  const toast = useToast();
  const write = useWrite(onConflict);
  const send = async (text: string) => {
    const note = text === '' ? {} : { note: text };
    const revisionVersion = revision.version;
    return decision === 'approve' ? api.approveRevision(revision.id, { ...note, revisionVersion })
      : decision === 'withdraw' ? api.withdrawRevision(revision.id, { ...note, revisionVersion })
      : api.rejectRevision(revision.id, { reason: text, revisionVersion });
  };
  return (
    <ConfirmDialog
      title={p[decision]} body={<p>{p.confirm[decision](revision.placeName)}</p>} confirm={p[decision]} danger={decision === 'reject'} busy={write.busy} failure={write.failure} onClose={onClose}
      reason={decision === 'reject' ? { label: p.rejectReason, hint: p.rejectHint, required: true, max: 500 } : { label: p.optionalNote, required: false, max: 500 }}
      onConfirm={(text) => {
        void write.run(async () => onDone(await send(text))).then((ok) => {
          if (!ok) return;
          toast(p.done[decision]);
          onClose();
        });
      }}
    />
  );
}

/** Fark tablosu; denetim kaydının önce/sonra değerleri de aynı parçayla çizilir. */
export function DiffTable({ diff, first = false, photos = false }: { diff: readonly DiffEntry[]; first?: boolean; photos?: boolean }) {
  const { t, c, values, day } = useCatalog();
  const p = t.revisions;
  const cell = (key: string, v: unknown, empty: string) => {
    const lines = valueLines(values, key, v);
    return lines.length === 0 ? <span className="ig-muted">{empty}</span> : lines.map((l, i) => <p key={`${i}-${l}`} className="whitespace-pre-line break-words">{l}</p>);
  };
  return (
    <div className="ig-table-wrap">
      <div className="ig-table-scroll">
        <table className="ig-table">
          <thead><tr><th>{p.field}</th>{!first && <th>{p.before}</th>}<th>{first ? p.value : p.after}</th></tr></thead>
          <tbody>
            {diff.map((e) => {
              const photo = photos ? diffPhoto(e) : null;
              return (
                <tr key={e.pointer}>
                  <td className="w-1/4 align-top"><span className="ig-cell-main">{diffTitle(c, e, day)}</span></td>
                  {!first && <td className="w-3/8 align-top">{cell(diffKey(e.pointer), e.before, e.after === null || e.after === undefined ? p.empty : p.added)}</td>}
                  <td className="align-top">
                    {/* Onaylayan, yayına çıkacak fotoğrafı görür; yalnız açıklamasını okumakla kalmaz. */}
                    {photo !== null && <a href={`/medya#${photo}`} className="mb-2 block w-fit"><img src={mediaContentUrl(photo)} alt={e.label ?? ''} loading="lazy" onError={(ev) => { ev.currentTarget.hidden = true; }} className="h-28 w-40 rounded-fu-md border border-fu-line object-cover" /></a>}
                    {cell(diffKey(e.pointer), e.after, p.removed)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DiffCard({ diff, first }: { diff: DiffEntry[]; first: boolean }) {
  const { t, c, values, day } = useCatalog();
  const p = t.revisions;
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const text = foldText(q.trim());
    if (text === '') return diff;
    return diff.filter((e) => foldText([diffTitle(c, e, day), ...valueLines(values, diffKey(e.pointer), e.before), ...valueLines(values, diffKey(e.pointer), e.after)].join(' ')).includes(text));
  }, [diff, q, c, values, day]);
  if (diff.length === 0) return <Card title={p.diffTitle}><p className="text-sm text-fu-body">{p.noDiff}</p></Card>;
  return (
    <section aria-label={p.diffTitle}>
      <div className="ig-card-head">
        <div>
          <h2 className="ig-card-title">{p.diffTitle}</h2>
          <p className="ig-card-sub">{first ? p.firstSub : p.diffSub}</p>
        </div>
        <label className="ig-mini-search"><Icons.Search size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={p.searchDiff} aria-label={p.searchDiff} /></label>
      </div>
      {shown.length === 0 ? <p className="ig-muted text-sm">{p.noMatchDiff}</p> : <DiffTable diff={shown} first={first} photos />}
    </section>
  );
}
