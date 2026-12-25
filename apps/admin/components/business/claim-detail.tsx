'use client';
// A-26 Başvurunun sayfası (G-107; BUS-05, AUT-05): durum ve sıradaki adım; altında başvuran, tesis, belgeler, kanıtlar ve sonuç.
// Belge 60 saniyelik kişiye bağlı adresle açılır (FIL-04); telefonla doğrulama ve karar ayrı pencerelerdedir.
import { type ReactNode, useCallback, useState } from 'react';
import { useCatalog, useLoad, useWrite } from '@/components/catalog/hooks';
import { GuardedLink } from '@/components/catalog/leave-guard';
import { type PickedPlace, PlacePicker } from '@/components/catalog/place-picker';
import { ConfirmDialog, LoadError, Loading, RoleNote, SelectField, TextArea } from '@/components/catalog/ui';
import { EvidenceView } from '@/components/catalog/upload';
import { Card, FieldRow, Icons, PageHeader, Pill, useToast } from '@/components/ingot/shell/kit';
import { SecureDialog } from '@/components/secure-dialog';
import { api } from '@/lib/api';
import { codeText } from '@/lib/catalog-codes';
import {
  availableProofs, type BusinessClaim, CLAIM_TONE, claimPlaceName, claimStep, type ClaimRejectCode, CONTACT_PROOFS, DOCUMENT_PROOFS, enoughProofs, MESSAGE_MAX, needsPlace, NOTE_MAX, NOTE_MIN,
  PHONE_RESULTS, PHONE_SOURCES, PHONE_TONE, type PhoneResult, type PhoneSource, type Proof, REJECT_CODES,
} from '@/lib/business';

const LINK = 'text-fu-accent-text hover:underline';
type Dialog = 'phone' | 'approve' | 'info' | 'reject';

export function ClaimDetail({ id, back }: { id: string; back: () => void }) {
  const { m, t, time, allowed } = useCatalog();
  const p = t.business;
  const toast = useToast();
  const load = useCallback(() => api.businessClaim(id), [id]);
  const { data: c, error, reload, set } = useLoad(load);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const button = <button type="button" className="ig-btn" onClick={back}><Icons.ChevronsLeft size={16} />{p.back}</button>;
  if (error !== null && c === null) return <><PageHeader title={m.nav.business} actions={button} /><LoadError error={error} onRetry={() => void reload()} /></>;
  if (c === null) return <Loading />;

  const step = claimStep(c, Date.now());
  const verifier = allowed('adminDecideBusinessClaim');
  const open = verifier && c.canDecide;
  const close = () => setDialog(null);
  const done = (text: string) => (next: BusinessClaim) => {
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
        title={claimPlaceName(c)} sub={c.businessName}
        actions={
          <>
            {button}
            {open && <button type="button" className="ig-btn" onClick={() => setDialog('info')}>{p.info.action}</button>}
            {open && <button type="button" className="ig-btn ig-danger" onClick={() => setDialog('reject')}>{p.reject.action}</button>}
            {open && step === 'ready' && <button type="button" className="ig-primary" onClick={() => setDialog('approve')}><Icons.Check size={16} />{p.approve.action}</button>}
          </>
        }
      />
      <section className="ig-card" aria-label={p.detail.status}>
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={CLAIM_TONE[c.status]}>{p.statuses[c.status]}</Pill>
          {c.currentOwner !== null && !c.currentOwner.isApplicant && <Pill tone="warn">{p.list.disputed}</Pill>}
          {c.appealedAt !== null && <Pill>{p.list.appealed}</Pill>}
          {needsPlace(c) && <Pill>{p.list.newPlace}</Pill>}
        </div>
        {(verifier || step !== 'other_person') && <p className="mt-3 text-sm text-fu-ink">{step === 'wait_owner' ? p.step.wait_owner(time(c.decidableAt ?? '')) : p.step[step]}</p>}
      </section>
      {!verifier && <div className="mt-3"><RoleNote>{p.readOnly}</RoleNote></div>}
      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <Applicant claim={c} />
          <Documents claim={c} />
        </div>
        <div className="flex flex-col gap-4">
          {c.decidedAt !== null && <Result claim={c} />}
          <PlaceFacts claim={c} />
          <Proofs claim={c} action={open ? <button type="button" className="ig-btn" onClick={() => setDialog('phone')}>{p.detail.phoneSave}</button> : undefined} />
        </div>
      </div>
      {dialog === 'phone' && <PhoneDialog claim={c} onClose={close} onDone={done(p.phone.saved)} onConflict={conflict} />}
      {dialog === 'approve' && <ApproveDialog claim={c} onClose={close} onDone={done(p.approve.done)} onConflict={conflict} />}
      {dialog === 'info' && <InfoDialog claim={c} onClose={close} onDone={done(p.info.done)} onConflict={conflict} />}
      {dialog === 'reject' && <RejectDialog claim={c} onClose={close} onDone={done(p.reject.done)} onConflict={conflict} />}
    </>
  );
}

function Text({ label, children }: { label: string; children: ReactNode }) {
  return <div className="mt-3"><p className="ig-muted text-xs">{label}</p><p className="whitespace-pre-line break-words text-sm text-fu-ink">{children}</p></div>;
}

function Applicant({ claim: c }: { claim: BusinessClaim }) {
  const { m, t, time, number } = useCatalog();
  const p = t.business;
  const d = p.detail;
  return (
    <Card title={d.applicant}>
      <FieldRow label={d.business} value={c.businessName} />
      <FieldRow label={d.name} value={c.applicantName} />
      <FieldRow label={d.role} value={p.roles[c.applicantRole]} />
      <FieldRow label={d.phone} value={c.phone} />
      <FieldRow label={d.email} value={<span className="break-all">{c.applicantEmail ?? m.ops.none}</span>} />
      <FieldRow label={d.accountSince} value={c.applicantActive ? time(c.accountCreatedAt) : <span className="text-fu-negative-text">{d.inactive}</span>} />
      {c.licenseNumber !== null && <FieldRow label={d.license} value={c.licenseNumber} />}
      {c.submittedAt !== null && <FieldRow label={d.submitted} value={time(c.submittedAt)} />}
      {c.otherClaims > 0 && <FieldRow label={d.others} value={number(c.otherClaims)} />}
      {c.statement !== null && <Text label={d.statement}>{c.statement}</Text>}
      {c.appealText !== null && <Text label={d.appeal}>{c.appealText}</Text>}
    </Card>
  );
}

function PlaceFacts({ claim: c }: { claim: BusinessClaim }) {
  const { t, c: codes, day, time } = useCatalog();
  const d = t.business.detail;
  if (c.placeId === null) {
    return (
      <Card title={d.proposed}>
        <FieldRow label={d.place} value={c.proposed?.name} />
        <FieldRow label={d.where} value={[c.districtName, c.provinceName].filter(Boolean).join(', ')} />
        {c.proposed?.note != null && c.proposed.note !== '' && <Text label={d.proposedNote}>{c.proposed.note}</Text>}
        <p className="ig-muted mt-3 text-xs">{d.proposedHint} <GuardedLink className={LINK} href="/tesisler#yeni">{d.createPlace}</GuardedLink></p>
      </Card>
    );
  }
  return (
    <Card title={d.place} action={<GuardedLink className={`text-sm ${LINK}`} href={`/tesisler#${c.placeId}`}>{d.openPlace}</GuardedLink>}>
      <FieldRow label={d.where} value={[c.districtName, c.provinceName].filter(Boolean).join(', ')} />
      <FieldRow label={t.business.list.status} value={codeText(codes.placeStatus, c.placeStatus ?? '')} />
      <FieldRow label={d.listed} value={c.listedContacts.length === 0 ? <span className="ig-muted">{d.listedNone}</span> : <span className="flex flex-col items-end">{c.listedContacts.map((x) => <span key={`${x.type}${x.value}`} className="break-all">{x.value}</span>)}</span>} />
      <FieldRow label={d.official} value={c.license === null ? <span className="ig-muted">{d.officialNone}</span> : <span className="flex flex-col items-end"><span>{c.license.number}</span><span className="ig-muted text-xs">{[c.license.holderName, codeText(codes.license, c.license.status), c.license.expiresAt === null ? null : day(c.license.expiresAt)].filter(Boolean).join(' · ')}</span></span>} />
      <FieldRow label={d.owner} value={c.currentOwner === null ? <span className="ig-muted">{d.ownerNone}</span> : <span className="flex flex-col items-end"><span className="break-all">{c.currentOwner.email}</span><span className="ig-muted text-xs">{d.ownerSince(day(c.currentOwner.since))}</span></span>} />
      {c.ownerNotifiedAt !== null && <FieldRow label={d.ownerNotified} value={time(c.ownerNotifiedAt)} />}
    </Card>
  );
}

function Documents({ claim: c }: { claim: BusinessClaim }) {
  const { t, time } = useCatalog();
  const p = t.business;
  return (
    <Card title={p.detail.documents}>
      {c.documents.length === 0 ? <p className="text-sm text-fu-body">{p.detail.documentsNone}</p> : (
        <ul className="flex flex-col">
          {c.documents.map((x) => (
            <li key={x.id} className="flex flex-col gap-2 border-t border-fu-line py-3 first:border-t-0 first:pt-0">
              <span className="flex flex-wrap items-center justify-between gap-2 text-sm text-fu-ink">{p.documents[x.type]}<span className="ig-muted text-xs">{p.documentStates[x.state]} · {time(x.createdAt)}</span></span>
              {x.state === 'clean' && <EvidenceView mediaId={x.id} kind="business_document" label={p.detail.openDocument} />}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Proofs({ claim: c, action }: { claim: BusinessClaim; action: ReactNode }) {
  const { t, time } = useCatalog();
  const p = t.business;
  const d = p.detail;
  const seen = availableProofs(c);
  return (
    <Card title={d.proofs}>
      <p className="mb-2 text-sm text-fu-body">{d.proofsLead}</p>
      {[...DOCUMENT_PROOFS, ...CONTACT_PROOFS].map((x) => <FieldRow key={x} label={p.proofs[x]} value={<Pill tone={seen.includes(x) ? 'pos' : 'neutral'}>{seen.includes(x) ? d.seen : d.notSeen}</Pill>} />)}
      <div className="mt-4 flex flex-col items-start gap-2">
        <span className="ig-muted text-xs">{d.phoneCheck}</span>
        {c.phoneCheck === null ? <p className="text-sm text-fu-body">{d.phoneNone}</p> : (
          <div className="flex flex-col gap-1 text-sm text-fu-ink">
            <span className="flex flex-wrap items-center gap-2"><Pill tone={PHONE_TONE[c.phoneCheck.result]}>{p.phone.results[c.phoneCheck.result]}</Pill><span className="ig-muted text-xs">{p.phone.sources[c.phoneCheck.source]}</span></span>
            {c.phoneCheck.note !== null && <span className="whitespace-pre-line break-words">{c.phoneCheck.note}</span>}
            <span className="ig-muted text-xs">{d.phoneBy(c.phoneCheck.by ?? '', time(c.phoneCheck.at))}</span>
          </div>
        )}
        {action}
      </div>
    </Card>
  );
}

function Result({ claim: c }: { claim: BusinessClaim }) {
  const { t, time } = useCatalog();
  const p = t.business;
  const d = p.detail;
  return (
    <Card title={d.result}>
      {c.rejectCode !== null && <FieldRow label={d.reason} value={p.rejects[c.rejectCode]} />}
      {c.proofs !== null && <FieldRow label={d.usedProofs} value={<span className="flex flex-col items-end">{c.proofs.map((x) => <span key={x}>{p.proofs[x]}</span>)}</span>} />}
      {c.message !== null && <Text label={d.message}>{c.message}</Text>}
      {c.note !== null && <Text label={d.note}>{c.note}</Text>}
      {c.decidedAt !== null && <p className="ig-muted mt-3 text-xs">{d.decidedBy(c.decidedBy ?? '', time(c.decidedAt))}</p>}
    </Card>
  );
}

interface DialogProps {
  claim: BusinessClaim;
  onClose: () => void;
  onDone: (c: BusinessClaim) => void;
  onConflict: () => void;
}

function Note({ value, onChange, error, label, hint }: { value: string; onChange: (v: string) => void; error: string | undefined; label?: string; hint?: string }) {
  const { t } = useCatalog();
  const p = t.business;
  return <TextArea label={label ?? p.noteLabel} required maxLength={NOTE_MAX} value={value} onChange={onChange} error={error} hint={`${hint ?? p.noteHint} (${value.trim().length}/${NOTE_MAX})`} />;
}

function PhoneDialog({ claim: c, onClose, onDone, onConflict }: DialogProps) {
  const { t } = useCatalog();
  const p = t.business.phone;
  const write = useWrite(onConflict);
  const [result, setResult] = useState<PhoneResult | ''>('');
  const [source, setSource] = useState<PhoneSource | ''>('');
  const [note, setNote] = useState('');
  const send = () => {
    if (result === '' || source === '') return;
    void write.run(async () => onDone(await api.checkClaimPhone(c.id, { result, source, note: note.trim(), version: c.version })));
  };
  return (
    <ConfirmDialog title={p.title} body={<p>{p.lead}</p>} confirm={p.save} busy={write.busy} failure={write.failure} disabled={result === '' || source === '' || note.trim().length < NOTE_MIN} onClose={onClose} onConfirm={send}>
      <SelectField label={p.source} required value={source} onChange={(v) => setSource(v as PhoneSource | '')} options={PHONE_SOURCES.map((id) => ({ id, label: p.sources[id] }))} />
      <SelectField label={p.result} required value={result} onChange={(v) => setResult(v as PhoneResult | '')} options={PHONE_RESULTS.map((id) => ({ id, label: p.results[id] }))} />
      <Note value={note} onChange={setNote} error={write.failure?.fields['/note']} label={p.note} />
    </ConfirmDialog>
  );
}

function ApproveDialog({ claim: c, onClose, onDone, onConflict }: DialogProps) {
  const { t } = useCatalog();
  const p = t.business;
  const seen = availableProofs(c);
  // Belge kanıtı kişinin kendi beyanıdır: işaretlemeden seçili gelmez. Sistemin gördükleri seçili gelir.
  const [proofs, setProofs] = useState<readonly Proof[]>(seen.filter((x) => x !== 'document_reviewed'));
  const [place, setPlace] = useState<PickedPlace | null>(null);
  const [note, setNote] = useState('');
  const missing = !enoughProofs(proofs) || note.trim().length < NOTE_MIN || (needsPlace(c) && place === null);
  const work = () => api.decideClaim(c.id, { action: 'approve', proofs: [...proofs], note: note.trim(), version: c.version, ...(place === null ? {} : { placeId: place.id }) });
  return (
    <SecureDialog
      title={p.approve.title} confirm={p.approve.action} disabled={missing} work={work} onDone={onDone} onConflict={onConflict} onClose={onClose}
      body={<><p>{p.approve.body(c.applicantName, claimPlaceName(c))}</p>{c.currentOwner !== null && !c.currentOwner.isApplicant && <p className="mt-2 text-fu-negative-text">{p.approve.replaces}</p>}</>}
    >
      {needsPlace(c) && <PlacePicker value={place} onChange={setPlace} required />}
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="ig-label mb-1">{p.approve.proofs}</legend>
        {seen.map((x) => (
          <label key={x} className="flex items-start gap-2 text-sm text-fu-ink">
            <input type="checkbox" className="mt-1" checked={proofs.includes(x)} onChange={(e) => setProofs(e.target.checked ? [...proofs, x] : proofs.filter((y) => y !== x))} />
            {p.proofs[x]}
          </label>
        ))}
        <span className="ig-muted text-xs">{p.detail.proofsLead}</span>
      </fieldset>
      <Note value={note} onChange={setNote} error={undefined} />
    </SecureDialog>
  );
}

function InfoDialog({ claim: c, onClose, onDone, onConflict }: DialogProps) {
  const { t } = useCatalog();
  const p = t.business.info;
  const write = useWrite(onConflict);
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const send = () => void write.run(async () => onDone(await api.decideClaim(c.id, { action: 'request_info', message: message.trim(), note: note.trim(), version: c.version })));
  return (
    <ConfirmDialog title={p.title} body={<p>{p.body}</p>} confirm={p.action} busy={write.busy} failure={write.failure} disabled={message.trim() === '' || note.trim().length < NOTE_MIN} onClose={onClose} onConfirm={send}>
      <TextArea label={p.message} required maxLength={MESSAGE_MAX} value={message} onChange={setMessage} error={write.failure?.fields['/message']} hint={`${p.messageHint} (${message.trim().length}/${MESSAGE_MAX})`} />
      <Note value={note} onChange={setNote} error={write.failure?.fields['/note']} />
    </ConfirmDialog>
  );
}

function RejectDialog({ claim: c, onClose, onDone, onConflict }: DialogProps) {
  const { t } = useCatalog();
  const all = t.business;
  const p = all.reject;
  const write = useWrite(onConflict);
  const [code, setCode] = useState<ClaimRejectCode | ''>('');
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const send = () => {
    if (code === '') return;
    const text = message.trim();
    void write.run(async () => onDone(await api.decideClaim(c.id, { action: 'reject', rejectCode: code, note: note.trim(), version: c.version, ...(text === '' ? {} : { message: text }) })));
  };
  return (
    <ConfirmDialog title={p.title} body={<p>{c.appealedAt === null ? p.body : p.bodyFinal}</p>} confirm={p.action} danger busy={write.busy} failure={write.failure} disabled={code === '' || note.trim().length < NOTE_MIN} onClose={onClose} onConfirm={send}>
      <SelectField label={p.code} required value={code} onChange={(v) => setCode(v as ClaimRejectCode | '')} options={REJECT_CODES.map((id) => ({ id, label: all.rejects[id] }))} error={write.failure?.fields['/rejectCode']} />
      <TextArea label={p.message} maxLength={MESSAGE_MAX} value={message} onChange={setMessage} error={write.failure?.fields['/message']} hint={`${p.messageHint} (${message.trim().length}/${MESSAGE_MAX})`} />
      <Note value={note} onChange={setNote} error={write.failure?.fields['/note']} />
    </ConfirmDialog>
  );
}
