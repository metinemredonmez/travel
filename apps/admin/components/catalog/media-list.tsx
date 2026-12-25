'use client';
// A-07 ve A-03 Medya: tablo ve ayrıntı çekmecesi. Önizleme yalnız taramadan geçmiş tesis fotoğrafında; kanıt ve izin
// belgesi 60 saniyelik adresle açılır (FIL-04).
import { type ReactNode, useState } from 'react';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill, type Tone, useToast } from '@/components/ingot/shell/kit';
import { SecureDialog } from '@/components/secure-dialog';
import { type AdminMedia, api, mediaContentUrl } from '@/lib/api';
import { type FormGroup, hasPreview, isIssue, type Issues, wholeNumber } from '@/lib/catalog';
import { codeText } from '@/lib/catalog-codes';
import { downloadCsv } from '@/lib/csv';
import { leave } from '@/lib/leave';
import { REASON_MAX, REASON_MIN } from '@/lib/settings';
import { useCatalog, useDraft, useWrite } from './hooks';
import { ItemForm } from './items-tab';
import { GuardedLink } from './leave-guard';
import { ConfirmDialog, CsvButton, TextArea, TextField } from './ui';
import { EvidenceView } from './upload';

const SCAN_TONE: Record<AdminMedia['scanState'], Tone> = { awaiting_upload: 'neutral', pending: 'warn', clean: 'pos', rejected: 'neg' };

export function ScanPill({ state }: { state: AdminMedia['scanState'] }) {
  const { c } = useCatalog();
  return <Pill tone={SCAN_TONE[state]}>{codeText(c.scanState, state)}</Pill>;
}

export function MediaTable({ rows, onOpen, showPlace, toolbar }: { rows: AdminMedia[]; onOpen: (id: string) => void; showPlace: boolean; toolbar?: ReactNode }) {
  const { t, c, time, number } = useCatalog();
  const p = t.media;
  const credit = (x: AdminMedia) => x.rights?.credit ?? '';
  const columns: Column<AdminMedia>[] = [
    {
      key: 'preview', label: p.preview, width: 96,
      render: (x) =>
        hasPreview(x) ? <img src={mediaContentUrl(x.id)} alt={x.alt ?? p.noAlt} loading="lazy" className="h-12 w-16 rounded-fu-md object-cover" />
        : <span className="flex h-12 w-16 items-center justify-center rounded-fu-md bg-fu-sunken text-fu-muted" title={p.noPreview}>{x.kind === 'place_photo' ? <Icons.Photo size={18} /> : <Icons.FileShield size={18} />}</span>,
    },
    ...(showPlace ? [{ key: 'place', label: p.place, sort: (x: AdminMedia) => x.placeName ?? '', render: (x: AdminMedia) => <span className="ig-cell-main">{x.placeName}</span> }] : []),
    { key: 'kind', label: p.kind, sort: (x) => x.kind, render: (x) => codeText(c.mediaKind, x.kind) },
    { key: 'scan', label: p.state, sort: (x) => x.scanState, render: (x) => <span className="flex flex-col items-start gap-1"><ScanPill state={x.scanState} />{x.published && <span className="ig-muted text-xs">{p.published}</span>}</span> },
    { key: 'alt', label: c.field.alt ?? '', render: (x) => (x.kind !== 'place_photo' || x.scanState === 'rejected' ? <span className="ig-muted">{p.notNeeded}</span> : x.alt ? <span className="block max-w-[260px] truncate" title={x.alt}>{x.alt}</span> : <span className="text-fu-negative-text">{p.altMissing}</span>) },
    { key: 'order', label: c.field.sortOrder ?? '', sort: (x) => x.sortOrder ?? 0, render: (x) => (x.kind === 'place_photo' ? number(x.sortOrder ?? 0) : '') },
    { key: 'created', label: p.uploaded, sort: (x) => x.createdAt, render: (x) => <span className="flex flex-col"><span>{time(x.createdAt)}</span><span className="ig-muted text-xs">{x.uploadedByName}</span></span> },
  ];
  const exportCsv = () =>
    downloadCsv('medya.csv', [p.place, p.kind, p.state, c.field.alt ?? '', p.rights, c.field.credit ?? '', c.field.sortOrder ?? '', p.published, p.uploaded, p.uploadedBy], rows.map((x) => [
      x.placeName ?? '', codeText(c.mediaKind, x.kind), codeText(c.scanState, x.scanState), x.alt ?? '', codeText(c.rights, x.rights?.source), credit(x), x.sortOrder ?? '', x.published ? t.yes : t.no, x.createdAt, x.uploadedByName ?? '',
    ]));
  return (
    <DataTable<AdminMedia>
      title={p.table} rows={rows} columns={columns} pageSize={20} searchText={(x) => `${x.placeName ?? ''} ${x.alt ?? ''} ${credit(x)} ${x.uploadedByName ?? ''}`} onRowClick={(x) => onOpen(x.id)}
      toolbar={<><CsvButton disabled={rows.length === 0} onClick={exportCsv} />{toolbar}</>}
    />
  );
}

export function MediaDrawer({ media, onClose, onChanged, linkPlace }: { media: AdminMedia; onClose: () => void; onChanged: (next: AdminMedia | null) => unknown; linkPlace: boolean }) {
  const { m, t, c, time, day, number, allowed } = useCatalog();
  const p = t.media;
  const toast = useToast();
  const remove = useWrite(async () => onChanged(await api.mediaItem(media.id)));
  const [asking, setAsking] = useState(false);
  const photo = media.kind === 'place_photo';
  const editable = photo && allowed('adminUpdateMedia') && media.scanState !== 'rejected';
  const deletable = photo && allowed('adminDeleteMedia');
  // Kanıt ve izin belgesini yalnız yönetici, gerekçeyle siler (G-113); kullanımda olanı sunucu reddeder.
  const erasable = !photo && media.scanState !== 'awaiting_upload' && allowed('adminEraseMediaDocument');
  const [erasing, setErasing] = useState(false);
  return (
    <>
      <Drawer
        title={codeText(c.mediaKind, media.kind)} sub={media.placeName} onClose={() => leave(onClose)} covered={asking || erasing}
        footer={
          deletable ? <button type="button" className="ig-btn ig-danger" onClick={() => { remove.clear(); setAsking(true); }}><Icons.Trash size={15} />{t.remove}</button>
          : erasable && <button type="button" className="ig-btn ig-danger" onClick={() => setErasing(true)}><Icons.Trash size={15} />{p.erase}</button>
        }
      >
        {hasPreview(media) && <img src={mediaContentUrl(media.id)} alt={media.alt ?? p.noAlt} className="max-h-72 w-full rounded-fu-md border border-fu-line object-contain" />}
        {!photo && media.scanState === 'clean' && <EvidenceView mediaId={media.id} kind={media.kind} label={p.openEvidence} />}
        <div>
          <FieldRow label={p.state} value={<ScanPill state={media.scanState} />} />
          {media.scanState === 'rejected' && <FieldRow label={p.rejection} value={codeText(c.rejection, media.rejectionReason) || m.ops.none} />}
          {photo && <FieldRow label={p.published} value={media.published ? t.yes : t.no} />}
          {photo && <FieldRow label={p.rights} value={codeText(c.rights, media.rights?.source) || m.ops.none} />}
          {photo && !editable && <FieldRow label={c.field.credit ?? ''} value={media.rights?.credit ?? m.ops.none} />}
          {photo && !editable && <FieldRow label={c.field.alt ?? ''} value={media.alt ?? p.altMissing} />}
          {photo && !editable && <FieldRow label={c.field.sortOrder ?? ''} value={number(media.sortOrder ?? 0)} />}
          <FieldRow label={p.size} value={`${t.upload.megabytes(number(Math.max(0.1, Math.round(media.sizeBytes / 104_857.6) / 10)))}${media.width && media.height ? ` · ${number(media.width)} × ${number(media.height)}` : ''}`} />
          {photo && media.reviewDueAt && <FieldRow label={p.reviewDue} value={day(media.reviewDueAt)} />}
          {media.exifStripped === true && <FieldRow label={p.exif} value={p.exifDone} />}
          <FieldRow label={p.uploaded} value={time(media.createdAt)} />
          <FieldRow label={p.uploadedBy} value={media.uploadedByName ?? m.ops.none} />
        </div>
        {photo && media.rights?.permissionDocumentMediaId && <EvidenceView mediaId={media.rights.permissionDocumentMediaId} kind="rights_document" label={p.openDocument} />}
        {linkPlace && media.placeId !== null && <GuardedLink className="inline-flex items-center gap-1 text-sm text-fu-accent-text hover:underline" href={`/tesisler#${media.placeId}/medya/${media.id}`}>{t.openPlace}<Icons.ChevronRight size={14} /></GuardedLink>}
        {editable && <MediaForm media={media} onSaved={(next) => { toast(t.saved); return onChanged(next); }} onConflict={async () => onChanged(await api.mediaItem(media.id))} />}
      </Drawer>
      {erasing && (
        <SecureDialog<void>
          title={p.eraseTitle} body={<p>{p.eraseBody}</p>} confirm={t.remove} danger
          reason={{ label: p.eraseReason, hint: p.eraseHint, required: true, min: REASON_MIN, max: REASON_MAX }}
          work={(reason) => api.eraseMediaDocument(media.id, { version: media.version, reason })}
          onDone={() => { setErasing(false); toast(t.removed); onChanged(null); onClose(); }}
          onConflict={() => { setErasing(false); void api.mediaItem(media.id).then(onChanged, () => onChanged(null)); }}
          onClose={() => setErasing(false)}
        />
      )}
      {asking && (
        <ConfirmDialog
          title={p.removeTitle} body={<p>{media.published ? p.removePublished : p.removeBody}</p>} confirm={t.remove} danger busy={remove.busy} failure={remove.failure} onClose={() => setAsking(false)}
          onConfirm={() => {
            void remove.run(() => api.deleteMedia(media.id, media.version)).then((ok) => {
              if (!ok) return;
              toast(t.removed);
              onChanged(null);
              onClose();
            });
          }}
        />
      )}
    </>
  );
}

const KEYS = ['alt', 'credit', 'sortOrder'];
const mediaForm = (x: AdminMedia) => ({ alt: x.alt ?? '', credit: x.rights?.credit ?? '', sortOrder: String(x.sortOrder ?? 0) });
const GROUPS: readonly FormGroup<ReturnType<typeof mediaForm>>[] = [];

function MediaForm({ media, onSaved, onConflict }: { media: AdminMedia; onSaved: (m: AdminMedia) => unknown; onConflict: () => unknown }) {
  const { t, c, issueTexts } = useCatalog();
  const write = useWrite(onConflict);
  const draft = useDraft(mediaForm(media), GROUPS);
  const { form: f, set } = draft;
  const [issues, setIssues] = useState<Issues>({});
  const submit = () => {
    const order = wholeNumber(f.sortOrder, 0, 1000);
    const found: Issues = isIssue(order) ? { sortOrder: order } : f.alt.trim() === '' ? { alt: { code: 'required' } } : {};
    setIssues(found);
    if (Object.keys(found).length > 0) return;
    void write.run(async () => {
      const next = await api.updateMedia(media.id, { alt: f.alt.trim(), credit: f.credit.trim(), sortOrder: typeof order === 'number' ? order : 0, version: media.version });
      draft.reset(mediaForm(next));
      await onSaved(next);
    });
  };
  const errors: Record<string, string> = { ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [k.slice(1), v])), ...issueTexts(issues) };
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(p) => KEYS.includes(p.slice(1))} draft={draft}>
      <TextArea label={c.field.alt ?? ''} required maxLength={200} value={f.alt} onChange={(alt) => set({ alt })} error={errors.alt} hint={t.upload.altHint} />
      <TextField label={c.field.credit ?? ''} maxLength={120} value={f.credit} onChange={(credit) => set({ credit })} error={errors.credit} hint={t.upload.creditHint} />
      <TextField label={c.field.sortOrder ?? ''} inputMode="numeric" maxLength={4} value={f.sortOrder} onChange={(sortOrder) => set({ sortOrder })} error={errors.sortOrder} hint={t.media.orderHint} />
    </ItemForm>
  );
}
