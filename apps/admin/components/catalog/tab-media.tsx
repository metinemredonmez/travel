'use client';
// A-03 Medya: bu tesisin fotoğrafları ve izin belgeleri. Yükleyen görür; önizleme taramadan sonra açılır.
import { useCallback } from 'react';
import { Drawer, Icons } from '@/components/ingot/shell/kit';
import { api } from '@/lib/api';
import { uploadKinds } from '@/lib/catalog';
import { type PlaceTabProps, useCatalog, useLoad } from './hooks';
import { MediaDrawer, MediaTable } from './media-list';
import { EmptyState, Loading, LoadError, RoleNote } from './ui';
import { UploadForm } from './upload';

export function PlaceMedia({ place, item, onItem, onChanged }: PlaceTabProps) {
  const { t, roles } = useCatalog();
  const p = t.media;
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
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {!writable && place.status !== 'archived' && <div className="mb-3"><RoleNote>{t.roleNotes.media}</RoleNote></div>}
      {rows.length === 0 ? <EmptyState title={p.emptyPlaceTitle} text={p.emptyPlaceText} action={add} /> : <MediaTable rows={rows} showPlace={false} onOpen={(id) => onItem(id)} toolbar={add} />}
      {item === 'yeni' && writable && (
        <Drawer title={p.add} sub={place.name} onClose={() => { onItem(); void refresh(); }}>
          <UploadForm kinds={kinds} place={{ id: place.id, name: place.name }} onUploaded={() => void refresh()} />
        </Drawer>
      )}
      {open !== null && <MediaDrawer key={open.id} media={open} linkPlace={false} onClose={() => onItem()} onChanged={refresh} />}
    </>
  );
}
