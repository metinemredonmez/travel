'use client';
// A-03 Medya: bu tesisin fotoğrafları ve izin belgeleri. Yükleyen görür; önizleme taramadan sonra açılır. Fotoğrafların
// yıllık gözden geçirmesi de buradan yazılır (ADM-04).
import { useCallback, useState } from 'react';
import { Drawer, Icons, useToast } from '@/components/ingot/shell/kit';
import { api } from '@/lib/api';
import { dayGap, uploadKinds } from '@/lib/catalog';
import { type PlaceTabProps, useCatalog, useLoad, useWrite } from './hooks';
import { MediaDrawer, MediaTable } from './media-list';
import { ConfirmDialog, EmptyState, Loading, LoadError, RoleNote } from './ui';
import { UploadForm } from './upload';

export function PlaceMedia({ place, item, onItem, onChanged }: PlaceTabProps) {
  const { t, roles, day, number, allowed } = useCatalog();
  const p = t.media;
  const toast = useToast();
  const review = useWrite();
  const [asking, setAsking] = useState(false);
  const load = useCallback(() => api.placeMedia(place.id), [place.id]);
  const { data: rows, error, reload } = useLoad(load);
  // Belge kanıtı Belge sekmesinde, sorgunun yanında yüklenir.
  const kinds = uploadKinds(roles).filter((k) => k !== 'license_evidence');
  const writable = kinds.length > 0 && place.status !== 'archived';
  const open = rows?.find((x) => x.id === item) ?? null;
  const refresh = () => Promise.all([reload(true), onChanged()]);
  const add = writable && (
    <button type="button" className="ig-primary" onClick={() => onItem('yeni')}>
      <Icons.Plus size={16} />
      {p.add}
    </button>
  );
  if (error !== null && rows === null) return <LoadError error={error} onRetry={() => void reload()} />;
  if (rows === null) return <Loading />;
  // En erken tarih: tek fotoğrafın günü geçse de tesis gözden geçirilir.
  const reviewDue = rows.flatMap((x) => (x.reviewDueAt ? [x.reviewDueAt] : [])).sort()[0];
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {reviewDue !== undefined && (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <p className={`text-sm ${dayGap(reviewDue, new Date()) < 0 ? 'text-fu-negative-text' : 'text-fu-body'}`}>{p.reviewDay(day(reviewDue), dayGap(reviewDue, new Date()) < 0)}</p>
          {allowed('adminReviewPlacePhotos') && place.status !== 'archived' && (
            <button type="button" className="ig-btn" onClick={() => { review.clear(); setAsking(true); }}>
              <Icons.Check size={16} />
              {p.review}
            </button>
          )}
        </div>
      )}
      {!writable && place.status !== 'archived' && <div className="mb-3"><RoleNote>{t.roleNotes.media}</RoleNote></div>}
      {rows.length === 0 ? <EmptyState title={p.emptyPlaceTitle} text={p.emptyPlaceText} action={add} /> : <MediaTable rows={rows} showPlace={false} onOpen={(id) => onItem(id)} toolbar={add} />}
      {asking && (
        <ConfirmDialog
          title={p.review} body={<p>{p.reviewBody}</p>} confirm={p.review} busy={review.busy} failure={review.failure} onClose={() => setAsking(false)}
          onConfirm={() => {
            let reviewed = 0;
            void review.run(async () => { reviewed = (await api.reviewPlacePhotos(place.id)).reviewed; }).then((ok) => {
              if (!ok) return;
              setAsking(false);
              toast(p.reviewDone(number(reviewed)));
              void refresh();
            });
          }}
        />
      )}
      {item === 'yeni' && writable && (
        <Drawer title={p.add} sub={place.name} onClose={() => { onItem(); void refresh(); }}>
          <UploadForm kinds={kinds} place={{ id: place.id, name: place.name }} onUploaded={() => void refresh()} />
        </Drawer>
      )}
      {open !== null && <MediaDrawer key={open.id} media={open} linkPlace={false} onClose={() => onItem()} onChanged={refresh} />}
    </>
  );
}
