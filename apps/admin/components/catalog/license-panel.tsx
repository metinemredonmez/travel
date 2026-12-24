'use client';
// A-05 ve A-03 Belge (ADM-02; İL-01): bilgiyi editör girer, Bakanlık sorgusunu doğrulayıcı elle yapar ve ekran
// görüntüsünü kanıt olarak ekler. Bilgiyi giren kişi doğrulayamaz (dört göz; BUS-01); kural sunucudadır.
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Card, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { type AdminLicense, api, type LicenseVerification } from '@/lib/api';
import { type FormGroup, fromIstanbulMinute, istanbulMinute, type Issues, LICENSE_INFO_URL, LICENSE_QUERY_URL } from '@/lib/catalog';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { useCatalog, useDraft, useLoad, useReport, useWrite } from './hooks';
import { ItemForm } from './items-tab';
import { ConfirmDialog, FailureText, LicensePill, Loading, Locked, LoadError, RoleNote, SelectField, TextArea, TextField } from './ui';
import { EvidenceView, FilePick, UploadStatus, useUpload } from './upload';

/** `active`: panel ekranda; gizlenip yeniden açılınca bilgi sessizce tazelenir, yazılanlar durur. `onUnsaved` sabit olmalı. */
export function LicensePanel({ placeId, placeName, archived, active = true, onChanged, onUnsaved }: { placeId: string; placeName: string; archived: boolean; active?: boolean; onChanged: () => unknown; onUnsaved?: (v: boolean) => void }) {
  const { t, c, me, day, allowed } = useCatalog();
  const p = t.licensePanel;
  const load = useCallback(async () => ({ license: await api.license(placeId) }), [placeId]);
  const { data, error, reload } = useLoad(load);
  const canSeeHistory = allowed('adminListLicenseVerifications');
  const loadHistory = useCallback(() => api.licenseVerifications(placeId), [placeId]);
  const history = useLoad(canSeeHistory ? loadHistory : null);
  const refresh = () => Promise.all([reload(true), history.reload(true), onChanged()]);
  const [entry, setEntry] = useState(false);
  const [check, setCheck] = useState(false);
  useReport(entry || check, onUnsaved);
  const shown = useRef(active);
  useLayoutEffect(() => {
    if (active && !shown.current) void reload(true);
    shown.current = active;
  }, [active, reload]);
  if (error !== null && data === null) return <LoadError error={error} onRetry={() => void reload()} />;
  if (data === null) return <Loading />;
  const { license } = data;
  const editor = allowed('adminPutLicense') && !archived;
  const verifier = allowed('adminVerifyLicense') && !archived;
  const ownEntry = license !== null && me !== null && license.editorIds.includes(me.id);

  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
      <div className="flex flex-col gap-4">
        <Card title={p.current} action={<LicensePill status={license?.verificationStatus ?? 'missing'} />}>
          {license === null ? (
            <p className="max-w-prose text-sm text-fu-body">{editor ? p.missing : p.missingReader}</p>
          ) : (
            <>
              <FieldRow label={p.type} value={codeText(c.licenseType, license.licenseType)} />
              <FieldRow label={p.number} value={license.licenseNumber} />
              <FieldRow label={p.holder} value={license.holderName} />
              <FieldRow label={p.enteredBy} value={license.enteredByName ?? ''} />
              <FieldRow label={p.verifiedAt} value={license.verifiedAt ? `${day(license.verifiedAt)}${license.verifiedByName ? ` · ${license.verifiedByName}` : ''}` : p.never} />
              {license.nextDueAt && <FieldRow label={p.nextDue} value={day(license.nextDueAt)} />}
              {license.expiresAt && <FieldRow label={p.expires} value={day(license.expiresAt)} />}
              <p className="ig-muted mt-3 text-xs">{p.rule}</p>
              {license.live && (
                <p role="note" className="mt-3 text-sm text-fu-body">
                  {p.live(codeText(c.licenseType, license.live.licenseType), license.live.licenseNumber, license.live.expiresAt ? day(license.live.expiresAt) : '')}
                </p>
              )}
            </>
          )}
        </Card>
        {editor && <Card title={license === null ? p.enter : p.edit} sub={license === null ? undefined : p.editSub}><LicenseForm placeId={placeId} license={license} onSaved={refresh} onConflict={() => reload(true)} onUnsaved={setEntry} /></Card>}
      </div>
      <div className="flex flex-col gap-4">
        {verifier && license !== null && (
          <Card title={p.verify} sub={p.verifySub}>
            {ownEntry ? <RoleNote>{p.ownEntry}</RoleNote> : <VerifyForm placeId={placeId} placeName={placeName} license={license} onDone={refresh} onUnsaved={setCheck} />}
          </Card>
        )}
        {!verifier && !archived && <RoleNote>{t.roleNotes.verify}</RoleNote>}
        {canSeeHistory && (
          <Card title={p.history}>
            {history.error !== null ? <LoadError error={history.error} onRetry={() => void history.reload()} />
              : history.data === null ? <Loading />
              : history.data.length === 0 ? <p className="text-sm text-fu-body">{p.historyEmpty}</p>
              : <ul className="flex flex-col">{history.data.map((v) => <HistoryRow key={v.id} v={v} />)}</ul>}
          </Card>
        )}
      </div>
    </div>
  );
}

const KEYS = ['licenseType', 'licenseNumber', 'holderName'];
const NUMBER = /^[0-9A-Za-zÇĞİÖŞÜçğıöşü/ .-]+$/;

type LicenseInputs = Record<'licenseType' | 'licenseNumber' | 'holderName', string>;
const licenseForm = (x: AdminLicense | null): LicenseInputs => ({ licenseType: x?.licenseType ?? '', licenseNumber: x?.licenseNumber ?? '', holderName: x?.holderName ?? '' });
/** Tür, numara ve unvan tek belgeyi anlatır. */
const GROUPS: readonly FormGroup<LicenseInputs>[] = [{ id: 'license', keys: ['licenseType', 'licenseNumber', 'holderName'] }];

function LicenseForm({ placeId, license, onSaved, onConflict, onUnsaved }: { placeId: string; license: AdminLicense | null; onSaved: () => unknown; onConflict: () => unknown; onUnsaved: (v: boolean) => void }) {
  const { t, c, issueTexts } = useCatalog();
  const p = t.licensePanel;
  const toast = useToast();
  const write = useWrite(onConflict);
  const [issues, setIssues] = useState<Issues>({});
  const draft = useDraft(licenseForm(license), GROUPS);
  const { form: f, set, current } = draft;
  const same = f.licenseType === current.licenseType && f.licenseNumber.trim() === current.licenseNumber && f.holderName.trim() === current.holderName;
  useReport(write.busy || !same, onUnsaved);
  const submit = () => {
    const found: Issues = {};
    const licenseNumber = f.licenseNumber.trim();
    const holderName = f.holderName.trim();
    if (f.licenseType === '') found.licenseType = { code: 'required' };
    if (licenseNumber === '') found.licenseNumber = { code: 'required' };
    if (holderName === '') found.holderName = { code: 'required' };
    setIssues(found);
    if (Object.keys(found).length > 0) return;
    void write.run(async () => {
      draft.reset(licenseForm(await api.saveLicense(placeId, { licenseType: f.licenseType as AdminLicense['licenseType'], licenseNumber, holderName, ...(license === null ? {} : { version: license.version }) })));
      toast(t.saved);
      await onSaved();
    });
  };
  const badNumber = f.licenseNumber.trim() !== '' && !NUMBER.test(f.licenseNumber.trim());
  const errors: Record<string, string> = { ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [k.slice(1), v])), ...issueTexts(issues), ...(badNumber ? { licenseNumber: p.numberChars } : {}) };
  return (
    <ItemForm onSubmit={submit} busy={write.busy} blocked={(license !== null && same) || badNumber} failure={write.failure} known={(x) => KEYS.includes(x.slice(1))} draft={draft}>
      <SelectField label={p.type} required value={f.licenseType} onChange={(licenseType) => set({ licenseType })} options={codeOptions(c.licenseType)} error={errors.licenseType} />
      <TextField label={p.number} required maxLength={60} value={f.licenseNumber} onChange={(licenseNumber) => set({ licenseNumber })} error={errors.licenseNumber} hint={p.numberHint} />
      <TextField label={p.holder} required maxLength={200} value={f.holderName} onChange={(holderName) => set({ holderName })} error={errors.holderName} hint={p.holderHint} />
    </ItemForm>
  );
}

const DAY_MS = 86_400_000;

const blankVerification = () => ({ outcome: '', titleMatch: '', queriedAt: istanbulMinute(new Date()), notes: '' });

function VerifyForm({ placeId, placeName, license, onDone, onUnsaved }: { placeId: string; placeName: string; license: AdminLicense; onDone: () => unknown; onUnsaved: (v: boolean) => void }) {
  const { t, c } = useCatalog();
  const p = t.licensePanel;
  const toast = useToast();
  const write = useWrite(onDone);
  const [file, setFile] = useState<File | null>(null);
  const upload = useUpload();
  const [f, setF] = useState(blankVerification);
  const [asking, setAsking] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const started = file !== null || f.outcome !== '' || f.titleMatch !== '' || f.notes !== '';
  useReport(write.busy || started, onUnsaved);
  // Sorgu ve ekran görüntüsü tek belgeye aittir: bu sırada belge bilgisi değiştiyse yeni belgenin kanıtı sayılmaz (BUS-01).
  const subject = JSON.stringify(licenseForm(license));
  const [seen, setSeen] = useState({ subject, dropped: false });
  if (seen.subject !== subject) {
    setSeen({ subject, dropped: started });
    setFile(null);
    setF(blankVerification());
    setAsking(false);
  }
  const { reset: resetUpload } = upload;
  const uploadFor = useRef(subject);
  useLayoutEffect(() => {
    if (uploadFor.current === subject) return;
    uploadFor.current = subject;
    resetUpload();
    // "Yeniden kaydedin" uyarısı burada geçmez: önce yeni belge sorgulanmalı.
    write.clear();
  });
  const evidence = upload.media?.scanState === 'clean' ? upload.media : null;
  const queriedAt = fromIstanbulMinute(f.queriedAt);
  // Bir dakikalık pay: alan dakikaya yuvarlanır, sunucu gelecekteki anı reddeder.
  const at = queriedAt === null ? Number.NaN : Date.parse(queriedAt);
  const timeError = Number.isNaN(at) ? t.issues.date : at > Date.now() + 60_000 ? t.issues.future : at < Date.now() - 7 * DAY_MS ? p.queriedTooOld : undefined;
  const contradiction = f.outcome === 'verified' && f.titleMatch === 'mismatch';
  const server = Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [k.slice(1), v]));
  const ready = evidence !== null && f.outcome !== '' && f.titleMatch !== '' && timeError === undefined && !contradiction;
  const picked = file !== null && upload.media === null;

  const submit = () => {
    if (!ready || queriedAt === null) return;
    const notes = f.notes.trim();
    void write
      .run(() =>
        api.verifyLicense(placeId, {
          outcome: f.outcome as LicenseVerification['outcome'], licenseType: license.licenseType, licenseNumber: license.licenseNumber, titleMatch: f.titleMatch as 'exact' | 'partial' | 'mismatch',
          queriedAt, evidenceMediaId: evidence.id, licenseVersion: license.version, ...(notes === '' ? {} : { notes }),
        }),
      )
      .then((ok) => {
        setAsking(false);
        if (!ok) return;
        toast(f.outcome === 'verified' ? p.doneVerified : p.doneInvalid);
        upload.reset();
        setFile(null);
        setF(blankVerification());
        setSeen({ subject, dropped: false });
        void onDone();
      });
  };

  return (
    <Locked busy={write.busy}>
      {seen.dropped && <p role="alert" className="mb-4 text-sm text-fu-negative-text">{p.changedMeanwhile}</p>}
    <ol className="flex flex-col gap-5 text-sm text-fu-body">
      <li className="flex flex-col gap-2">
        <span className="text-fu-ink">{p.step1}</span>
        <span>{p.step1Text(license.licenseNumber, license.holderName || placeName)}</span>
        <span className="flex flex-wrap gap-2">
          <a className="ig-btn" href={LICENSE_QUERY_URL} target="_blank" rel="noopener noreferrer"><Icons.Link size={16} />{p.openQuery}</a>
          <a className="ig-btn" href={LICENSE_INFO_URL} target="_blank" rel="noopener noreferrer">{p.openInfo}</a>
        </span>
        <span className="ig-muted text-xs">{p.queryNote}</span>
      </li>
      <li className="flex flex-col gap-3">
        <span className="text-fu-ink">{p.step2}</span>
        {upload.media === null || upload.media.scanState === 'rejected' ? (
          <>
            <FilePick file={file} disabled={upload.busy} onFile={(x) => { if (upload.media !== null) upload.reset(); setFile(x); }} />
            <UploadStatus upload={upload} />
            <FailureText failure={upload.failure} />
            {picked && !upload.busy && <button type="button" className="ig-btn self-start" onClick={() => { if (file !== null) void upload.start({ kind: 'license_evidence', placeId }, file); }}><Icons.ArrowUp size={16} />{p.uploadEvidence}</button>}
          </>
        ) : (
          <UploadStatus upload={upload} ready={p.evidenceReady(file?.name ?? '')} />
        )}
        {server.evidenceMediaId !== undefined && <span role="alert" className="text-xs text-fu-negative-text">{server.evidenceMediaId}</span>}
      </li>
      <li className="flex flex-col gap-3">
        <span className="text-fu-ink">{p.step3}</span>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <SelectField label={p.outcome} required value={f.outcome} onChange={(outcome) => set({ outcome })} options={codeOptions(c.outcome)} error={server.outcome} hint={f.outcome === '' ? undefined : f.outcome === 'verified' ? p.verifiedHint : p.invalidHint} />
          <SelectField label={p.titleMatch} required value={f.titleMatch} onChange={(titleMatch) => set({ titleMatch })} options={codeOptions(c.titleMatch)} error={contradiction ? p.mismatchError : server.titleMatch} />
          <TextField label={p.queriedAt} required type="datetime-local" max={istanbulMinute(new Date())} value={f.queriedAt} onChange={(v) => set({ queriedAt: v })} error={timeError ?? server.queriedAt} />
        </div>
        <TextArea label={p.notes} maxLength={1000} value={f.notes} onChange={(notes) => set({ notes })} error={server.notes} />
        <FailureText failure={write.failure} known={(x) => ['/outcome', '/titleMatch', '/queriedAt', '/notes', '/evidenceMediaId'].includes(x)} />
        {evidence === null && <span className="ig-muted text-xs">{p.needEvidence}</span>}
        <button type="button" className={f.outcome === 'invalid' ? 'ig-btn ig-danger self-start' : 'ig-primary self-start'} disabled={!ready || write.busy} onClick={() => (f.outcome === 'invalid' ? setAsking(true) : submit())}>
          <Icons.Certificate size={16} />
          {f.outcome === 'invalid' ? p.saveInvalid : p.save}
        </button>
      </li>
    </ol>
      {asking && <ConfirmDialog title={p.saveInvalid} body={<p>{p.invalidBody(placeName)}</p>} confirm={p.saveInvalid} danger busy={write.busy} failure={null} onClose={() => setAsking(false)} onConfirm={submit} />}
    </Locked>
  );
}

function HistoryRow({ v }: { v: LicenseVerification }) {
  const { t, c, time, day } = useCatalog();
  const p = t.licensePanel;
  return (
    <li className="flex flex-col gap-2 border-t border-fu-line py-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-2 text-sm text-fu-ink">
        <Pill tone={v.outcome === 'verified' ? 'pos' : 'neg'}>{codeText(c.outcome, v.outcome)}</Pill>
        {time(v.queriedAt)}
        <span className="ig-muted">{v.verifiedByName}</span>
      </div>
      <p className="text-sm text-fu-body">
        {codeText(c.licenseType, v.licenseType)} · {v.licenseNumber}
        {v.titleMatch && ` · ${p.titleMatch}: ${codeText(c.titleMatch, v.titleMatch)}`}
        {v.expiresAt && ` · ${p.expires}: ${day(v.expiresAt)}`}
      </p>
      {v.notes && <p className="text-sm text-fu-body">{v.notes}</p>}
      <EvidenceView mediaId={v.evidenceMediaId} kind="license_evidence" label={t.media.openEvidence} />
    </li>
  );
}
