'use client';
// Başvurunun kendisi (docs/58 §4): durum, bilgiler, belgeler, gönderme, geri çekme ve bir kez itiraz.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, type Result } from '../../../../../lib/api';
import {
  APPLICANT_ROLES, type Claim, CLAIM_STATUS, claimName, claimNote, claimPlace, DOCUMENT_STATES, DOCUMENT_TYPES, documentReject, type DocumentType,
  editable, fileProblem, IMAGE_TYPES, MAX_DOCUMENTS, sizeLabel, submitBlock, withdrawable,
} from '../../../../../lib/business';
import { formatMoment } from '../../../../../lib/trips';
import { Confirm, Failure, fieldsOf, Pending, useAction, useLoad } from '../../../../site/async';
import { Crumbs } from '../../../../site/crumbs';
import { useReauth } from '../../../../site/reauth';
import { Gate } from '../../gate';
import { Steps } from '../../steps';
import { ClaimFields, NewPlaceFields, readFields, readNewPlace, useDistrict } from '../claim-fields';

/** Belge birkaç saniyede kontrol edilir; bitene kadar durum kendiliğinden yenilenir. */
const POLL_MS = 3_000;

export function ClaimView({ id }: { id: string }) {
  return <Gate>{(user) => <Loader id={id} user={user} />}</Gate>;
}

function Loader({ id, user }: { id: string; user: Schemas['User'] }) {
  const claim = useLoad(useCallback(() => api.claim(id), [id]));
  const { data, reload } = claim;
  const waiting = data?.documents.some((d) => d.state === 'pending' || d.state === 'uploading') === true;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, reload]);
  return <Pending of={claim}>{(c) => <View claim={c} user={user} reload={reload} />}</Pending>;
}

function View({ claim, user, reload }: { claim: Claim; user: Schemas['User']; reload: () => Promise<void> }) {
  const { busy, error, run } = useAction(reload);
  const { confirm, dialog } = useReauth(user.email);
  const open = editable(claim);
  const act = async (work: () => Promise<Result<unknown>>) => { if ((await run(work)).ok) await reload(); };
  return (
    <>
      <div className="st-tight">
        <Crumbs trail={[{ name: 'İşletme paneli', href: '/isletme' }, { name: 'Başvuru' }]} />
        <h1>{claimName(claim)}</h1>
        <p className="st-row"><span className="st-tag">{CLAIM_STATUS[claim.status]}</span><span className="st-muted">{claimPlace(claim)}</span></p>
      </div>
      <div className="st-aside">
        <div className="st-stack st-side">
          <div className={claim.status === 'info_requested' || claim.status === 'rejected' ? 'st-note st-warning st-tight' : 'st-note st-tight'} role="status">
            <p>{claimNote(claim)}</p>
            {claim.message === null || !['info_requested', 'rejected', 'approved'].includes(claim.status) ? null : <p className="st-pre">{claim.message}</p>}
            {claim.decidedAt === null ? null : <p className="st-small">{formatMoment(claim.decidedAt)}</p>}
          </div>
          {claim.status === 'withdrawn' || claim.status === 'rejected' ? null : <Steps at={claim.status === 'approved' ? 3 : claim.status === 'submitted' ? 2 : 1} />}
        </div>
        <div className="st-stack">
          {claim.status === 'approved' ? <p><Link className="st-btn" href={claim.placeId === null ? '/isletme' : `/isletme/${claim.placeId}`}>Tesisini yönet</Link></p> : null}
          {claim.canAppeal ? <Appeal claim={claim} busy={busy} onSend={(text) => act(() => confirm(() => api.appealClaim(claim.id, { text, version: claim.version })))} /> : null}
          {/* Sürüm değişince form sunucudaki hâliyle yeniden kurulur. */}
          {open ? <Editor key={claim.version} claim={claim} reload={reload} confirm={confirm} /> : <Summary claim={claim} />}
          <Failure text={error} />
          {withdrawable(claim) ? (
            <p><Confirm label="Başvuruyu geri çek" question="Başvuru geri çekilsin mi? Belgelerin 90 gün sonra silinir." yes="Geri çek" busy={busy} onYes={() => void act(() => api.withdrawClaim(claim.id, claim.version))} /></p>
          ) : null}
        </div>
      </div>
      {dialog}
    </>
  );
}

function Editor({ claim, reload, confirm }: { claim: Claim; reload: () => Promise<void>; confirm: <T>(act: () => Promise<Result<T>>) => Promise<Result<T>> }) {
  const { busy, error, setError, run } = useAction(reload);
  const form = useRef<HTMLFormElement>(null);
  const [district, setDistrict] = useDistrict(claim);
  const block = submitBlock(claim);

  /** Formdaki değişiklik kaydedilir; değişmediyse başvuru olduğu gibi döner. */
  const save = async (): Promise<Result<Claim>> => {
    const read = fieldsOf(form.current as HTMLFormElement);
    const fields = { ...readFields(read), ...(claim.placeId === null && district !== null ? { proposed: readNewPlace(read, district.id) } : {}) };
    const before = {
      businessName: claim.businessName, applicantName: claim.applicantName, applicantRole: claim.applicantRole, phone: claim.phone,
      ...(claim.licenseNumber ? { licenseNumber: claim.licenseNumber } : {}), ...(claim.statement ? { statement: claim.statement } : {}),
      ...(claim.placeId === null && claim.proposed ? { proposed: claim.proposed } : {}),
    };
    const same = (Object.keys({ ...before, ...fields }) as (keyof typeof fields)[]).every((k) => JSON.stringify(sorted(before[k])) === JSON.stringify(sorted(fields[k])));
    return same ? { ok: true, status: 200, data: claim } : api.updateClaim(claim.id, { ...fields, version: claim.version });
  };
  const send = async (e: FormEvent<HTMLFormElement>, alsoSubmit: boolean) => {
    e.preventDefault();
    if (claim.placeId === null && district === null) return setError('İlçeyi seç.');
    const r = await run(async () => {
      const saved = await save();
      return !saved.ok || !alsoSubmit ? saved : confirm(() => api.submitClaim(claim.id, saved.data.version));
    });
    if (r.ok) await reload();
  };
  return (
    <>
      <Documents claim={claim} reload={reload} />
      <form ref={form} className="st-card" onSubmit={(e) => void send(e, e.nativeEvent.submitter?.getAttribute('value') === 'gonder')}>
        <h2>Bilgilerin</h2>
        {claim.placeId === null ? <NewPlaceFields {...(claim.proposed ? { proposed: claim.proposed } : {})} district={district} onDistrict={setDistrict} /> : null}
        <ClaimFields claim={claim} />
        <Failure text={error} />
        {block === null ? null : <p className="st-small st-muted" id="gonderme">{block}</p>}
        <p className="st-row">
          <button type="submit" className="st-btn" value="gonder" disabled={busy || block !== null} aria-describedby={block === null ? undefined : 'gonderme'}>{claim.status === 'draft' ? 'Başvuruyu gönder' : 'Yeniden gönder'}</button>
          <button type="submit" className="st-btn st-quiet" value="kaydet" disabled={busy}>Yalnız kaydet</button>
        </p>
      </form>
    </>
  );
}

/** Nesnenin alan sırası karşılaştırmayı bozmasın. */
const sorted = (v: unknown): unknown => (typeof v === 'object' && v !== null ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)) : v);

function Documents({ claim, reload }: { claim: Claim; reload: () => Promise<void> }) {
  const { busy, error, setError, run } = useAction(reload);
  const [type, setType] = useState<DocumentType>('license');
  const file = useRef<HTMLInputElement>(null);
  const upload = async () => {
    const chosen = file.current?.files?.[0];
    if (chosen === undefined) return;
    const problem = fileProblem(chosen);
    if (problem !== null) setError(problem);
    else if ((await run(() => api.addClaimDocument(claim.id, type, chosen))).ok) await reload();
    if (file.current) file.current.value = '';
  };
  const remove = async (id: string) => { if ((await run(() => api.removeClaimDocument(claim.id, id))).ok) await reload(); };
  return (
    <section className="st-card" aria-labelledby="belgeler">
      <h2 id="belgeler">Belgelerin</h2>
      <p className="st-small st-muted">Tesis adına yetkini gösteren bir belgenin fotoğrafı yeter. T.C. kimlik numarasını kapat. Belgeyi yalnız doğrulama ekibimiz görür. JPEG, PNG ya da WebP; en çok 10 MB.</p>
      <DocumentList claim={claim} {...(busy ? {} : { onRemove: (id: string) => void remove(id) })} />
      {claim.documents.length >= MAX_DOCUMENTS ? <p className="st-small st-muted">En çok {MAX_DOCUMENTS} belge yüklenir. Yenisi için birini sil.</p> : (
        <div className="st-fields">
          <label className="st-field"><span className="st-label">Belgenin türü</span>
            <select value={type} onChange={(e) => setType(e.target.value as DocumentType)}>{(Object.keys(DOCUMENT_TYPES) as DocumentType[]).map((t) => <option key={t} value={t}>{DOCUMENT_TYPES[t]}</option>)}</select>
          </label>
          <label className="st-field"><span className="st-label">Belgenin fotoğrafı</span>
            <input ref={file} type="file" accept={IMAGE_TYPES.join(',')} disabled={busy} onChange={() => void upload()} />
          </label>
        </div>
      )}
      {busy ? <p role="status" className="st-small st-muted">Yükleniyor…</p> : null}
      <Failure text={error} />
    </section>
  );
}

function DocumentList({ claim, onRemove }: { claim: Claim; onRemove?: (id: string) => void }) {
  if (claim.documents.length === 0) return onRemove === undefined ? <p className="st-muted">Belge yok.</p> : null;
  return (
    <ul className="st-list st-divided">
      {claim.documents.map((d) => (
        <li key={d.id} className="st-row st-between">
          <span className="st-tight">
            <span>{DOCUMENT_TYPES[d.type]}</span>
            <span className="st-small st-muted">{sizeLabel(d.sizeBytes)} · {d.state === 'rejected' ? <span className="st-error">{documentReject(d)}</span> : DOCUMENT_STATES[d.state]}</span>
          </span>
          {onRemove === undefined ? null : <button type="button" className="st-link" aria-label={`${DOCUMENT_TYPES[d.type]}: sil`} onClick={() => onRemove(d.id)}>Sil</button>}
        </li>
      ))}
    </ul>
  );
}

function Summary({ claim }: { claim: Claim }) {
  const facts: [string, string | null][] = [
    ['İşletme', claim.businessName], ['Başvuran', claim.applicantName], ['Görev', APPLICANT_ROLES[claim.applicantRole]], ['Telefon', claim.phone],
    ['Belge numarası', claim.licenseNumber], ['Gönderildi', claim.submittedAt === null ? null : formatMoment(claim.submittedAt)],
  ];
  return (
    <section className="st-card" aria-labelledby="gonderilen">
      <h2 id="gonderilen">Gönderdiğin bilgiler</h2>
      <dl className="st-facts">{facts.flatMap(([k, v]) => (v ? [<div key={k}><dt>{k}</dt><dd>{v}</dd></div>] : []))}</dl>
      {claim.statement === null ? null : <p className="st-pre">{claim.statement}</p>}
      {claim.appealText === null ? null : <p className="st-pre"><span className="st-muted">İtirazın: </span>{claim.appealText}</p>}
      <DocumentList claim={claim} />
    </section>
  );
}

function Appeal({ claim, busy, onSend }: { claim: Claim; busy: boolean; onSend: (text: string) => Promise<void> }) {
  return (
    <form className="st-card" onSubmit={(e) => { e.preventDefault(); void onSend(fieldsOf(e.currentTarget)('text')); }}>
      <h2>Karara itiraz et</h2>
      <p className="st-small st-muted">Bir kez itiraz edebilirsin. İtirazına {claimName(claim)} için karar veren kişiden başkası bakar.</p>
      <label className="st-field"><span className="st-label">Neden yanlış olduğunu yaz</span><textarea name="text" rows={4} required minLength={10} maxLength={1000} /></label>
      <p><button type="submit" className="st-btn" disabled={busy}>İtirazı gönder</button></p>
    </form>
  );
}
