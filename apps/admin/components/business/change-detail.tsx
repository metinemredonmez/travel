'use client';
// A-26 Önerinin sayfası (G-107; ADM-02, AZ-05, BUS-02): bugünkü ve önerilen değer yan yana, alan alan seçim ve karar. Kabul yayımlamaz;
// taslağa yazar. Kimin karar verebileceğini ve taslağın bugünkü değerini sunucu söyler.
import { type ReactNode, useCallback, useState } from 'react';
import { useCatalog, useLoad, useWrite } from '@/components/catalog/hooks';
import { GuardedLink } from '@/components/catalog/leave-guard';
import { ConfirmDialog, LoadError, Loading, RoleNote, SelectField, TextArea } from '@/components/catalog/ui';
import { EvidenceView } from '@/components/catalog/upload';
import { Card, FieldRow, Icons, PageHeader, Pill, useToast } from '@/components/ingot/shell/kit';
import { api, mediaContentUrl } from '@/lib/api';
import { type BusinessChange, CHANGE_REJECTS, CHANGE_TONE, type ChangeField, type ChangeRejectCode, type ChangeRow, changeRows, changeStep, MESSAGE_MAX, NOTE_MAX, NOTE_MIN } from '@/lib/business';
import { codeText } from '@/lib/catalog-codes';

const LINK = 'text-fu-accent-text hover:underline';

export function ChangeDetail({ id, back }: { id: string; back: () => void }) {
  const { m, t, number, values } = useCatalog();
  const p = t.business.changes;
  const toast = useToast();
  const load = useCallback(() => api.businessChange(id), [id]);
  const { data: c, error, reload, set } = useLoad(load);
  // Baştan hepsi seçilidir: kabul edilmeyecek alanın işareti kaldırılır.
  const [left, setLeft] = useState<readonly ChangeField[]>([]);
  const [dialog, setDialog] = useState<'accept' | 'reject' | null>(null);
  const button = <button type="button" className="ig-btn" onClick={back}><Icons.ChevronsLeft size={16} />{t.business.back}</button>;
  if (error !== null && c === null) return <><PageHeader title={m.nav.business} actions={button} /><LoadError error={error} onRetry={() => void reload()} /></>;
  if (c === null) return <Loading />;

  const rows = changeRows(values, c, p.everyYear);
  const picked = rows.map((r) => r.field).filter((f) => !left.includes(f));
  const close = () => setDialog(null);
  const done = (text: string) => (next: BusinessChange) => {
    set(next);
    toast(text);
    close();
  };
  const conflict = () => {
    close();
    void reload(true);
  };
  return (
    <>
      <PageHeader
        title={c.placeName} sub={`${p.kinds[c.kind]} · ${[c.districtName, c.provinceName].filter(Boolean).join(', ')}`}
        actions={
          <>
            {button}
            {c.canDecide && <button type="button" className="ig-btn ig-danger" onClick={() => setDialog('reject')}>{p.reject.action}</button>}
            {c.canDecide && <button type="button" className="ig-primary" disabled={c.kind === 'info' && picked.length === 0} onClick={() => setDialog('accept')}><Icons.Check size={16} />{c.kind === 'info' && rows.length > 1 ? p.accept.count(number(picked.length)) : p.accept.action}</button>}
          </>
        }
      />
      <section className="ig-card" aria-label={p.status}>
        <Pill tone={CHANGE_TONE[c.status]}>{c.live && c.kind !== 'document' ? p.live : p.statuses[c.status]}</Pill>
        <p className="mt-3 text-sm text-fu-ink">{p.step[changeStep(c)]}</p>
      </section>
      {c.status === 'pending' && !c.canDecide && <div className="mt-3"><RoleNote>{p.readOnly[c.kind]}</RoleNote></div>}
      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          {c.kind === 'info' && <Values rows={rows} was={c.status === 'pending' ? p.before : p.past} picked={picked} choose={c.canDecide ? (f, on) => setLeft(on ? left.filter((x) => x !== f) : [...left, f]) : null} />}
          {c.kind === 'photo' && <Photo change={c} />}
          {c.kind === 'document' && <Document change={c} />}
        </div>
        <div className="flex flex-col gap-4">
          <About change={c} />
          {c.status !== 'pending' && <Result change={c} />}
        </div>
      </div>
      {dialog === 'accept' && <AcceptDialog change={c} fields={picked} all={picked.length === rows.length} onClose={close} onDone={done(p.accept.done)} onConflict={conflict} />}
      {dialog === 'reject' && <RejectDialog change={c} onClose={close} onDone={done(p.reject.done)} onConflict={conflict} />}
    </>
  );
}

function Text({ label, children }: { label: string; children: ReactNode }) {
  return <div className="mt-3"><p className="ig-muted text-xs">{label}</p><p className="whitespace-pre-line break-words text-sm text-fu-ink">{children}</p></div>;
}

function Values({ rows, was, picked, choose }: { rows: ChangeRow[]; was: string; picked: readonly ChangeField[]; choose: ((f: ChangeField, on: boolean) => void) | null }) {
  const { t } = useCatalog();
  const p = t.business.changes;
  const lines = (all: string[]) => (all.length === 0 ? <span className="ig-muted">{p.empty}</span> : all.map((x, i) => <span key={i} className="whitespace-pre-line break-words">{x}</span>));
  return (
    <Card title={p.values}>
      <ul className="flex flex-col">
        {rows.map((r) => (
          <li key={r.field} className="border-t border-fu-line py-3 first:border-t-0 first:pt-0">
            {choose === null ? <p className="mb-2 text-sm text-fu-ink">{p.fields[r.field]}</p> : (
              <label className="mb-2 inline-flex items-center gap-2 text-sm text-fu-ink">
                <input type="checkbox" aria-label={p.take(p.fields[r.field])} checked={picked.includes(r.field)} onChange={(e) => choose(r.field, e.target.checked)} />{p.fields[r.field]}
              </label>
            )}
            <dl className="grid grid-cols-1 gap-3 text-sm text-fu-ink sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1"><dt className="ig-muted text-xs">{was}</dt><dd className="m-0 flex flex-col gap-1">{lines(r.current)}</dd></div>
              <div className="flex min-w-0 flex-col gap-1"><dt className="ig-muted text-xs">{p.proposed}</dt><dd className="m-0 flex flex-col gap-1">{lines(r.proposed)}</dd></div>
            </dl>
            {r.then !== null && <p className="mt-2 text-xs text-fu-warning-text">{p.moved} {r.then.length === 0 ? p.empty : r.then.join(' · ')}</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Photo({ change: c }: { change: BusinessChange }) {
  const { t, number } = useCatalog();
  const p = t.business.changes;
  return (
    <Card title={p.photo}>
      {c.media?.available === true ? <img src={mediaContentUrl(c.media.id)} alt={c.alt ?? p.photo} className="max-h-[520px] w-full rounded-fu-md bg-fu-sunken object-contain" /> : <p className="text-sm text-fu-body">{p.noFile}</p>}
      <div className="mt-3">
        <FieldRow label={p.alt} value={c.alt} />
        {c.media?.width != null && c.media.height !== null && <FieldRow label={p.size} value={`${number(c.media.width)} × ${number(c.media.height)}`} />}
      </div>
    </Card>
  );
}

function Document({ change: c }: { change: BusinessChange }) {
  const { t, c: codes, day } = useCatalog();
  const b = t.business;
  const p = b.changes;
  return (
    <Card title={c.docType === null ? p.document : b.documents[c.docType]}>
      {c.media?.available === true ? <EvidenceView mediaId={c.media.id} kind="business_document" label={p.openDocument} /> : <p className="text-sm text-fu-body">{p.noFile}</p>}
      <div className="mt-3">
        <FieldRow label={b.detail.official} value={c.license === null ? <span className="ig-muted">{b.detail.officialNone}</span> : <span className="flex flex-col items-end"><span>{c.license.number}</span><span className="ig-muted text-xs">{[c.license.holderName, codeText(codes.license, c.license.status), c.license.expiresAt === null ? null : day(c.license.expiresAt)].filter(Boolean).join(' · ')}</span></span>} />
      </div>
    </Card>
  );
}

function About({ change: c }: { change: BusinessChange }) {
  const { m, t, c: codes, time } = useCatalog();
  const b = t.business;
  const p = b.changes;
  return (
    <Card title={p.about} action={<GuardedLink className={`text-sm ${LINK}`} href={`/tesisler#${c.placeId}`}>{p.openPlace}</GuardedLink>}>
      <FieldRow label={p.place} value={codeText(codes.placeStatus, c.placeStatus)} />
      <FieldRow label={p.by} value={<span className="flex flex-col items-end"><span className="break-all">{c.proposer?.email ?? m.ops.none}</span><span className="ig-muted text-xs">{c.proposer?.role == null ? p.gone : b.memberRoles[c.proposer.role]}</span></span>} />
      <FieldRow label={p.sent} value={time(c.createdAt)} />
      {c.note !== null && <Text label={p.note}>{c.note}</Text>}
    </Card>
  );
}

function Result({ change: c }: { change: BusinessChange }) {
  const { t, time } = useCatalog();
  const b = t.business;
  const p = b.changes;
  return (
    <Card title={b.detail.result}>
      {c.rejectCode !== null && <FieldRow label={b.detail.reason} value={p.rejects[c.rejectCode]} />}
      {c.acceptedFields !== null && <FieldRow label={p.acceptedFields} value={c.acceptedFields.map((f) => p.fields[f as ChangeField]).join(', ')} />}
      {c.message !== null && <Text label={p.message}>{c.message}</Text>}
      {c.internalNote !== null && <Text label={b.detail.note}>{c.internalNote}</Text>}
      {c.closedAt !== null && <p className="ig-muted mt-3 text-xs">{b.detail.decidedBy(c.decidedBy ?? '', time(c.closedAt))}</p>}
    </Card>
  );
}

interface DialogProps { change: BusinessChange; onClose: () => void; onDone: (c: BusinessChange) => void; onConflict: () => void }

function Texts({ message, setMessage, note, setNote, fields }: { message: string; setMessage: (v: string) => void; note: string; setNote: (v: string) => void; fields: Record<string, string> | undefined }) {
  const { t } = useCatalog();
  const b = t.business;
  return (
    <>
      <TextArea label={b.changes.messageLabel} maxLength={MESSAGE_MAX} value={message} onChange={setMessage} error={fields?.['/message']} hint={`${b.changes.messageHint} (${message.trim().length}/${MESSAGE_MAX})`} />
      <TextArea label={b.noteLabel} required maxLength={NOTE_MAX} value={note} onChange={setNote} error={fields?.['/note']} hint={`${b.noteHint} (${note.trim().length}/${NOTE_MAX})`} />
    </>
  );
}

function AcceptDialog({ change: c, fields, all, onClose, onDone, onConflict }: DialogProps & { fields: ChangeField[]; all: boolean }) {
  const { t } = useCatalog();
  const p = t.business.changes;
  const write = useWrite(onConflict);
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const send = () => {
    const text = message.trim();
    void write.run(async () => onDone(await api.decideBusinessChange(c.id, { version: c.version, action: 'accept', note: note.trim(), ...(c.kind === 'info' ? { fields } : {}), ...(text === '' ? {} : { message: text }) })));
  };
  const body = c.kind === 'info' ? p.accept.info(fields.map((f) => p.fields[f]).join(', '), c.placeName) : c.kind === 'photo' ? p.accept.photo(c.placeName) : p.accept.document;
  return (
    <ConfirmDialog title={p.accept.title} body={<><p>{body}</p>{c.kind === 'info' && !all && <p className="mt-2">{p.accept.rest}</p>}</>} confirm={p.accept.action} busy={write.busy} failure={write.failure} disabled={note.trim().length < NOTE_MIN} onClose={onClose} onConfirm={send}>
      <Texts message={message} setMessage={setMessage} note={note} setNote={setNote} fields={write.failure?.fields} />
    </ConfirmDialog>
  );
}

function RejectDialog({ change: c, onClose, onDone, onConflict }: DialogProps) {
  const { t } = useCatalog();
  const p = t.business.changes;
  const write = useWrite(onConflict);
  const [code, setCode] = useState<ChangeRejectCode | ''>('');
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const send = () => {
    if (code === '') return;
    const text = message.trim();
    void write.run(async () => onDone(await api.decideBusinessChange(c.id, { version: c.version, action: 'reject', rejectCode: code, note: note.trim(), ...(text === '' ? {} : { message: text }) })));
  };
  return (
    <ConfirmDialog title={p.reject.title} body={<p>{p.reject.body}{c.media === null ? '' : ` ${p.reject.file}`}</p>} confirm={p.reject.action} danger busy={write.busy} failure={write.failure} disabled={code === '' || note.trim().length < NOTE_MIN} onClose={onClose} onConfirm={send}>
      <SelectField label={p.reject.code} required value={code} onChange={(v) => setCode(v as ChangeRejectCode | '')} options={CHANGE_REJECTS[c.kind].map((id) => ({ id, label: p.rejects[id] }))} error={write.failure?.fields['/rejectCode']} />
      <Texts message={message} setMessage={setMessage} note={note} setNote={setNote} fields={write.failure?.fields} />
    </ConfirmDialog>
  );
}
