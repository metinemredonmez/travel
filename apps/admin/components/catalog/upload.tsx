'use client';
// Dosya yükleme (ADM-03; FIL-01 – FIL-04): özet tarayıcıda hesaplanır, bilet alınır, dosya ham gövdeyle karantinaya gider
// ve tarama bitene kadar durumu izlenir. Tarama bitmeden dosya hiçbir yerde kullanılmaz ve önizlenmez.
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Icons, Pill } from '@/components/ingot/shell/kit';
import { type AdminMedia, api, type UploadRequest } from '@/lib/api';
import { canOpenEvidence, fileIssue, type MediaKind, type UploadKind, UPLOAD_TYPES } from '@/lib/catalog';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { usePolling } from '@/lib/use-refresh';
import { useCatalog, useLoad, useWrite, type WriteFailure } from './hooks';
import { type PickedPlace, PlacePicker } from './place-picker';
import { FailureText, Form, SelectField, TextArea, TextField } from './ui';

const POLL_MS = 2_000;
/** İki dakika sonra kendiliğinden sormayı bırakır; kişi düğmeyle yeniden bakar. */
const POLL_LIMIT = 60;

async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface Upload {
  media: AdminMedia | null;
  busy: boolean;
  scanning: boolean;
  /** Tarama beklenenden uzun sürdü; kendiliğinden sorma durdu. */
  slow: boolean;
  failure: WriteFailure | null;
  start: (input: Omit<UploadRequest, 'contentType' | 'sizeBytes' | 'sha256'>, file: File) => Promise<boolean>;
  check: () => void;
  reset: () => void;
}

/** `onClean`: dosya taramadan geçti (bir kez çağrılır). */
export function useUpload(onClean?: (m: AdminMedia) => void): Upload {
  const { handle } = useCatalog();
  const write = useWrite();
  const [media, setMedia] = useState<AdminMedia | null>(null);
  const [tries, setTries] = useState(0);
  const done = useRef(onClean);
  useEffect(() => {
    done.current = onClean;
  }, [onClean]);
  const id = media?.id ?? null;
  const waiting = media !== null && (media.scanState === 'pending' || media.scanState === 'awaiting_upload');

  const look = useCallback(
    async (auto: boolean) => {
      if (id === null) return;
      setTries((n) => n + 1);
      try {
        const next = await api.mediaItem(id, auto);
        setMedia((cur) => (cur?.id === next.id ? next : cur));
      } catch (err) {
        handle(err);
      }
    },
    [id, handle],
  );
  usePolling(look, POLL_MS, waiting && tries < POLL_LIMIT);

  const clean = media?.scanState === 'clean' ? media : null;
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (clean === null || told.current === clean.id) return;
    told.current = clean.id;
    done.current?.(clean);
  }, [clean]);

  return {
    media,
    busy: write.busy,
    scanning: waiting,
    slow: waiting && tries >= POLL_LIMIT,
    failure: write.failure,
    start: (input, file) =>
      write.run(async () => {
        const ticket = await api.requestUpload({ ...input, contentType: file.type as UploadRequest['contentType'], sizeBytes: file.size, sha256: await sha256Hex(file) });
        await api.putUpload(ticket, file);
        const next = await api.completeUpload(ticket.mediaId);
        setTries(0);
        setMedia(next);
      }),
    check: () => {
      setTries(0);
      void look(false);
    },
    reset: () => {
      write.clear();
      setMedia(null);
      setTries(0);
    },
  };
}

/** Dosya seçimi: tür ve boyut gönderilmeden denetlenir. */
export function FilePick({ file, onFile, disabled, error, optional = false }: { file: File | null; onFile: (f: File | null) => void; disabled: boolean; error?: string | undefined; optional?: boolean }) {
  const { t, number } = useCatalog();
  const u = t.upload;
  const bad = file === null ? null : fileIssue(file);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="ig-label"><span>{u.file}{!optional && <span className="ig-muted"> ({t.required})</span>}</span></span>
      <div className="flex flex-wrap items-center gap-3">
        <label className={`ig-btn has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-fu-accent ${disabled ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
          <Icons.Photo size={16} />
          {file === null ? u.choose : u.change}
          <input type="file" className="sr-only" accept={UPLOAD_TYPES.join(',')} disabled={disabled} aria-invalid={bad !== null || error !== undefined ? true : undefined} onChange={(e) => { onFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
        </label>
        {file !== null && <span className="min-w-0 truncate text-sm text-fu-body">{file.name} · {u.megabytes(number(Math.max(0.1, Math.round(file.size / 104_857.6) / 10)))}</span>}
      </div>
      <span className="ig-muted text-xs">{u.rules}</span>
      {(bad !== null || error !== undefined) && <span role="alert" className="text-xs text-fu-negative-text">{bad === null ? error : u.issues[bad]}</span>}
    </div>
  );
}

/** Yüklemenin durumu: gönderiliyor, taranıyor, hazır ya da reddedildi (nedeniyle). */
export function UploadStatus({ upload, ready }: { upload: Upload; ready?: ReactNode }) {
  const { t, c } = useCatalog();
  const u = t.upload;
  const { media } = upload;
  if (upload.busy) return <p role="status" className="text-sm text-fu-body">{u.sending}</p>;
  if (media === null) return null;
  if (upload.slow) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 text-sm text-fu-body">
        {u.slow}
        <button type="button" className="ig-btn" onClick={upload.check}><Icons.Refresh size={16} />{u.lookAgain}</button>
      </div>
    );
  }
  if (upload.scanning) return <p role="status" className="text-sm text-fu-body">{u.scanning}</p>;
  if (media.scanState === 'rejected') {
    return (
      <div role="alert" className="text-sm text-fu-negative-text">
        <p>{u.rejected} {codeText(c.rejection, media.rejectionReason)}.</p>
        <button type="button" className="ig-btn mt-2" onClick={upload.reset}>{u.tryAnother}</button>
      </div>
    );
  }
  return <p role="status" className="flex items-center gap-2 text-sm text-fu-body"><Pill tone="pos">{codeText(c.scanState, 'clean')}</Pill>{ready ?? u.ready}</p>;
}

/**
 * Yükleme formu. Tesis fotoğrafında kullanım hakkı zorunludur; kendi çekimimiz değilse izin belgesi önce aynı tesise
 * yüklenir. Fotoğrafın açıklaması burada yazılırsa tarama bitince kaydedilir.
 */
export function UploadForm({ kinds, place: fixed, onUploaded }: { kinds: readonly UploadKind[]; place: PickedPlace | null; onUploaded: (m: AdminMedia) => void }) {
  const { t, c, day } = useCatalog();
  const u = t.upload;
  const [kind, setKind] = useState<UploadKind | ''>(kinds.length === 1 ? (kinds[0] ?? '') : '');
  const [picked, setPicked] = useState<PickedPlace | null>(fixed);
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState({ rights: '', document: '', credit: '', alt: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const alt = useWrite();
  const [saved, setSaved] = useState<AdminMedia | null>(null);
  const photo = kind === 'place_photo';
  const needsDocument = photo && (f.rights === 'owner_written_permission' || f.rights === 'licensed');

  const placeId = picked?.id ?? null;
  const loadDocuments = useCallback(async () => (placeId === null ? [] : (await api.placeMedia(placeId)).filter((x) => x.kind === 'rights_document' && x.scanState === 'clean')), [placeId]);
  const documents = useLoad(needsDocument && placeId !== null ? loadDocuments : null);

  const finish = (m: AdminMedia) => {
    if (m.kind !== 'place_photo' || f.alt.trim() === '') {
      setSaved(m);
      onUploaded(m);
      return;
    }
    void alt.run(async () => {
      const next = await api.updateMedia(m.id, { alt: f.alt.trim(), version: m.version });
      setSaved(next);
      onUploaded(next);
    });
  };
  const upload = useUpload(finish);

  const submit = () => {
    const e: Record<string, string> = {};
    if (picked === null) e.place = t.issues.required;
    if (kind === '') e.kind = t.issues.required;
    if (file === null) e.file = u.fileRequired;
    if (photo && f.rights === '') e.rights = t.issues.required;
    if (needsDocument && f.document === '') e.document = u.documentRequired;
    setErrors(e);
    if (Object.keys(e).length > 0 || picked === null || kind === '' || file === null || fileIssue(file) !== null) return;
    const credit = f.credit.trim();
    void upload.start(
      {
        kind, placeId: picked.id,
        ...(photo ? { rights: { source: f.rights as 'own' | 'owner_written_permission' | 'licensed', ...(needsDocument ? { permissionDocumentMediaId: f.document } : {}), ...(credit === '' ? {} : { credit }) } } : {}),
      },
      file,
    );
  };
  const locked = upload.busy || (upload.media !== null && upload.media.scanState !== 'rejected');
  if (locked && !upload.busy) {
    return (
      <div className="flex flex-col gap-3">
        <UploadStatus upload={upload} ready={saved?.alt || !photo ? undefined : u.readyNoAlt} />
        {alt.failure !== null && <><FailureText failure={alt.failure} /><p className="text-sm text-fu-body">{u.altLater}</p></>}
        {!upload.scanning && (
          <button
            type="button" className="ig-btn self-start"
            onClick={() => { upload.reset(); alt.clear(); setSaved(null); setFile(null); setF({ ...f, alt: '' }); }}
          >
            {u.another}
          </button>
        )}
      </div>
    );
  }
  return (
    <Form onSubmit={submit} busy={upload.busy} failure={alt.failure} className="flex flex-col gap-4">
      {fixed === null && <PlacePicker value={picked} required onChange={(p) => { setPicked(p); setF({ ...f, document: '' }); }} error={errors.place} />}
      {kinds.length > 1 && <SelectField label={u.kind} required value={kind} onChange={(v) => setKind(v as UploadKind)} options={codeOptions(c.mediaKind, kinds)} error={errors.kind} hint={kind === '' ? undefined : u.kindHints[kind]} />}
      {kinds.length === 1 && kind !== '' && <p className="text-sm text-fu-body">{u.kindHints[kind]}</p>}
      <FilePick file={file} disabled={locked} onFile={setFile} error={errors.file} />
      {photo && (
        <>
          <SelectField label={u.rights} required value={f.rights} onChange={(rights) => setF({ ...f, rights })} options={codeOptions(c.rights).filter((x) => x.id !== 'business_declaration')} error={errors.rights} hint={u.rightsHint} />
          {needsDocument && (documents.data?.length === 0 ? (
            <p role="note" className="text-sm text-fu-body">{picked === null ? u.pickPlaceFirst : u.noDocument}</p>
          ) : (
            <SelectField label={u.document} required value={f.document} onChange={(document) => setF({ ...f, document })} options={(documents.data ?? []).map((x) => ({ id: x.id, label: u.documentName(day(x.createdAt), x.uploadedByName ?? '') }))} error={errors.document} hint={picked === null ? u.pickPlaceFirst : undefined} />
          ))}
          <TextField label={c.field.credit ?? ''} maxLength={120} value={f.credit} onChange={(credit) => setF({ ...f, credit })} hint={u.creditHint} />
          <TextArea label={c.field.alt ?? ''} maxLength={200} value={f.alt} onChange={(v) => setF({ ...f, alt: v })} hint={u.altHint} />
        </>
      )}
      <UploadStatus upload={upload} />
      <FailureText failure={upload.failure} />
      <button type="submit" className="ig-primary self-start" disabled={locked}>
        <Icons.ArrowUp size={16} />
        {u.send}
      </button>
    </Form>
  );
}

/** Kanıtı açar: 60 saniyelik adres alınır ve görsel aynı sayfada çizilir. Her açılış denetim kaydına yazılır. */
export function EvidenceView({ mediaId, kind, label }: { mediaId: string; kind: MediaKind; label: string }) {
  const { t, roles } = useCatalog();
  const u = t.upload;
  const write = useWrite();
  const [url, setUrl] = useState<string | null>(null);
  if (!canOpenEvidence(kind, roles)) return <span className="ig-muted text-xs">{t.roleNotes.evidence}</span>;
  return (
    <div className="flex flex-col items-start gap-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="ig-btn" disabled={write.busy} onClick={() => void write.run(async () => setUrl(await api.evidenceUrl(mediaId)))}>
          <Icons.Eye size={16} />
          {url === null ? label : u.openAgain}
        </button>
        {url !== null && <button type="button" className="ig-btn" onClick={() => setUrl(null)}>{u.hide}</button>}
      </div>
      <FailureText failure={write.failure} />
      {url !== null && (
        <figure className="flex w-full flex-col gap-1.5">
          <img src={url} alt={label} className="max-h-[480px] w-full rounded-fu-md border border-fu-line object-contain" />
          <figcaption className="ig-muted text-xs">{u.evidenceNote}</figcaption>
        </figure>
      )}
    </div>
  );
}
