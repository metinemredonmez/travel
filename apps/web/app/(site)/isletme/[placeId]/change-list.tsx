'use client';
// Tesisin önerileri: ne gönderildi, ne oldu, geri çekme. Her bölüm aynı satırı kullanır.
import { useState } from 'react';
import { api } from '../../../../lib/api';
import { type Change, changeState, changeTitle, type Field, FIELD_LABELS, fieldLines, FIELDS } from '../../../../lib/business-info';
import { formatMoment } from '../../../../lib/trips';
import { Confirm, Failure, useAction } from '../../../site/async';
import { usePlace } from './place-frame';

export function ChangeList({ items, tags }: { items: readonly Change[]; tags?: Readonly<Record<string, string>> }) {
  return <ul className="st-list st-divided">{items.map((c) => <ChangeRow key={c.id} change={c} {...(tags ? { tags } : {})} />)}</ul>;
}

function ChangeRow({ change, tags }: { change: Change; tags?: Readonly<Record<string, string>> }) {
  const state = changeState(change);
  return (
    <li className="st-tight">
      <span className="st-row st-between st-top">
        <span className="st-tight">
          <span>{changeTitle(change)}</span>
          <span className="st-small st-muted">{formatMoment(change.createdAt)}</span>
        </span>
        <span className="st-tag">{state.label}</span>
      </span>
      <Outcome change={change} />
      {tags && change.kind === 'info' ? <Compare change={change} tags={tags} /> : null}
      <Withdraw change={change} />
    </li>
  );
}

/** Kararın nedeni ve yönetimin açıklaması. */
export function Outcome({ change }: { change: Change }) {
  const { note, bad } = changeState(change);
  const kept = change.status === 'accepted' && change.acceptedFields !== null && change.fields !== null
    ? FIELDS.filter((f) => f in (change.fields as object) && !change.acceptedFields?.includes(f)).map((f) => FIELD_LABELS[f]) : [];
  if (note === null && change.message === null && kept.length === 0) return null;
  return (
    <span className="st-tight st-small">
      {note === null ? null : <span className={bad ? 'st-error' : 'st-muted'}>{note}</span>}
      {kept.length === 0 ? null : <span className="st-muted">Alınmayan: {kept.join(', ')}</span>}
      {change.message === null ? null : <span className="st-pre">{change.message}</span>}
    </span>
  );
}

/** Önceki ve önerilen değer yan yana; dar ekranda alt alta. */
export function Compare({ change, tags, open = false }: { change: Change; tags: Readonly<Record<string, string>>; open?: boolean }) {
  const fields = FIELDS.filter((f) => change.fields !== null && f in change.fields);
  return (
    <details className="st-details" open={open}>
      <summary>Değişiklikler ({fields.length})</summary>
      <dl className="st-list st-divided">
        {fields.map((f) => (
          <div key={f} className="st-tight">
            <dt className="st-muted">{FIELD_LABELS[f]}</dt>
            <dd className="st-pair"><Value title="Önce" lines={fieldLines(f, change.before?.[f], tags)} /><Value title="Önerin" lines={fieldLines(f, (change.fields as Record<Field, unknown>)[f], tags)} /></dd>
          </div>
        ))}
        {change.note ? <div className="st-tight"><dt className="st-muted">Notun</dt><dd className="st-pre">{change.note}</dd></div> : null}
      </dl>
    </details>
  );
}
const Value = ({ title, lines }: { title: string; lines: string[] }) => (
  <span className="st-tight"><span className="st-small st-muted">{title}</span>{lines.map((l) => <span key={l} className="st-pre">{l}</span>)}</span>
);

export function Withdraw({ change }: { change: Change }) {
  const { refresh } = usePlace();
  const { busy, error, run } = useAction(refresh);
  const [done, setDone] = useState(false);
  if (!change.canWithdraw || done) return null;
  const act = async () => { if ((await run(() => api.withdrawChange(change.id, change.version))).ok) { setDone(true); await refresh(); } };
  return (
    <>
      <span className="st-row"><Confirm label={change.kind === 'info' ? 'Öneriyi geri çek' : 'Kaldır'} name={`${changeTitle(change)}: ${change.kind === 'info' ? 'öneriyi geri çek' : 'kaldır'}`} question="Öneri geri çekilsin mi?" yes="Geri çek" busy={busy} onYes={() => void act()} /></span>
      <Failure text={error} />
    </>
  );
}
