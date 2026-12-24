'use client';
// A-06 Resmî yazı ekleme (ADM-06 AC3): `#resmi-yazi`. Süre yazının ulaştığı andan başlar. Görüntü tesise bağlı yüklenir ve
// taramadan geçince eklenir (FIL-01); tesis değişirse görüntü düşer.
import { useState } from 'react';
import { useAttemptKey, useCatalog, useWrite } from '@/components/catalog/hooks';
import { LeaveGuard } from '@/components/catalog/leave-guard';
import { type PickedPlace, PlacePicker } from '@/components/catalog/place-picker';
import { FailureText, Form, RoleNote, TextArea, TextField } from '@/components/catalog/ui';
import { FilePick, UploadStatus, useUpload } from '@/components/catalog/upload';
import { Card, Icons, PageHeader, useToast } from '@/components/ingot/shell/kit';
import { type AdminReport, api } from '@/lib/api';
import { fileIssue, fromIstanbulMinute, istanbulMinute } from '@/lib/catalog';
import { allowLeave } from '@/lib/leave';
import { NOTICE_MAX_DAYS, noticeTimeIssue, REFERENCE_MAX, TEXT_MAX } from '@/lib/reports';

const KNOWN = ['/placeId', '/receivedAt', '/reference', '/summary', '/attachmentMediaId'];

export function NoticeForm({ back, onSaved }: { back: () => void; onSaved: (r: AdminReport) => void }) {
  const { t, allowed } = useCatalog();
  const p = t.reports.notice;
  const toast = useToast();
  const write = useWrite();
  const keyFor = useAttemptKey();
  const upload = useUpload();
  const [place, setPlace] = useState<PickedPlace | null>(null);
  const [f, setF] = useState(() => ({ receivedAt: istanbulMinute(new Date()), reference: '', summary: '' }));
  const [file, setFile] = useState<File | null>(null);
  const [checked, setChecked] = useState(false);
  const server = write.failure?.fields ?? {};
  const receivedAt = fromIstanbulMinute(f.receivedAt);
  const timeIssue = noticeTimeIssue(receivedAt, Date.now());
  const reference = f.reference.trim();
  const summary = f.summary.trim();
  const clean = upload.media?.scanState === 'clean' ? upload.media : null;
  const waitingFile = file !== null && clean === null;
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const dropFile = () => {
    upload.reset();
    setFile(null);
  };
  const submit = () => {
    setChecked(true);
    if (place === null || receivedAt === null || timeIssue !== null || reference === '' || summary === '' || waitingFile) return;
    const body = { placeId: place.id, receivedAt, reference, summary, ...(clean === null ? {} : { attachmentMediaId: clean.id }) };
    let created: AdminReport | null = null;
    void write.run(async () => { created = await api.createOfficialNotice(body, keyFor(body)); }).then((ok) => {
      if (!ok || created === null) return;
      allowLeave();
      toast(p.saved);
      onSaved(created);
    });
  };
  const button = <button type="button" className="ig-btn" onClick={back}><Icons.ChevronsLeft size={16} />{t.reports.back}</button>;
  if (!allowed('adminCreateOfficialNotice')) return <><PageHeader title={p.title} actions={button} /><RoleNote>{t.reports.readOnly}</RoleNote></>;
  return (
    <>
      <PageHeader title={p.title} actions={button} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      <div className="max-w-2xl">
        <Card>
          <Form onSubmit={submit} busy={write.busy} failure={write.failure} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <PlacePicker value={place} required onChange={(x) => { setPlace(x); dropFile(); }} error={server['/placeId'] ?? (checked && place === null ? t.issues.required : undefined)} />
              <span className="ig-muted text-xs">{p.placeHint}</span>
            </div>
            <TextField
              label={p.received} required type="datetime-local" max={istanbulMinute(new Date())} min={istanbulMinute(new Date(Date.now() - NOTICE_MAX_DAYS * 86_400_000))} value={f.receivedAt} onChange={(v) => set({ receivedAt: v })}
              error={server['/receivedAt'] ?? (checked && timeIssue !== null ? p.receivedIssues[timeIssue] : undefined)} hint={p.receivedHint}
            />
            <TextField label={p.reference} required maxLength={REFERENCE_MAX} value={f.reference} onChange={(v) => set({ reference: v })} error={server['/reference'] ?? (checked && reference === '' ? t.issues.required : undefined)} hint={p.referenceHint} />
            <TextArea label={p.summary} required maxLength={TEXT_MAX} value={f.summary} onChange={(v) => set({ summary: v })} error={server['/summary'] ?? (checked && summary === '' ? t.issues.required : undefined)} hint={`${p.summaryHint} (${summary.length}/${TEXT_MAX})`} />
            <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
              <legend className="ig-label mb-1.5 p-0">{p.file}</legend>
              <span className="ig-muted text-xs">{place === null ? p.filePlace : p.fileHint}</span>
              {place !== null && (upload.media === null || upload.media.scanState === 'rejected') && (
                <>
                  <FilePick optional file={file} disabled={upload.busy} onFile={(x) => { if (upload.media !== null) upload.reset(); setFile(x); }} />
                  <UploadStatus upload={upload} />
                  <FailureText failure={upload.failure} />
                  {file !== null && !upload.busy && (
                    <span className="flex flex-wrap gap-2">
                      {fileIssue(file) === null && <button type="button" className="ig-btn" onClick={() => void upload.start({ kind: 'official_notice_evidence', placeId: place.id }, file)}><Icons.ArrowUp size={16} />{p.upload}</button>}
                      <button type="button" className="ig-btn" onClick={dropFile}>{p.removeFile}</button>
                    </span>
                  )}
                </>
              )}
              {place !== null && upload.media !== null && upload.media.scanState !== 'rejected' && (
                <>
                  <UploadStatus upload={upload} ready={p.ready(file?.name ?? '')} />
                  {!upload.scanning && <button type="button" className="ig-btn self-start" onClick={dropFile}>{p.removeFile}</button>}
                </>
              )}
              {(server['/attachmentMediaId'] !== undefined || (checked && waitingFile)) && <span role="alert" className="text-xs text-fu-negative-text">{server['/attachmentMediaId'] ?? p.pending}</span>}
            </fieldset>
            <FailureText failure={write.failure} known={(x) => KNOWN.includes(x)} />
            <button type="submit" className="ig-primary self-start" disabled={write.busy}><Icons.Check size={16} />{p.save}</button>
          </Form>
        </Card>
      </div>
      <LeaveGuard unsaved={place !== null || reference !== '' || summary !== '' || file !== null} />
    </>
  );
}
