'use client';
// A-07 Medya (ADM-03): bütün tesislerin dosyaları. Süzgeç sunucuda; ayrıntının kalıcı adresi `#<medya>`, yükleme `#yeni`.
import { useCallback, useEffect, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { MediaDrawer, MediaTable } from '@/components/catalog/media-list';
import { type PickedPlace, PlacePicker } from '@/components/catalog/place-picker';
import { EmptyState, RoleNote } from '@/components/catalog/ui';
import { UploadForm } from '@/components/catalog/upload';
import { Drawer, Icons, PageHeader } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { type AdminMedia, ApiError, api } from '@/lib/api';
import { isId, uploadKinds } from '@/lib/catalog';
import { codeOptions } from '@/lib/catalog-codes';
import { useHash } from '@/lib/use-hash';
import { usePages } from '@/lib/use-pages';

export default function MediaPage() {
  const { m, t, c, roles, handle } = useCatalog();
  const p = t.media;
  const [hash, go] = useHash();
  const [kind, setKind] = useState('');
  const [scanState, setScanState] = useState('');
  const [place, setPlace] = useState<PickedPlace | null>(null);
  const placeId = place?.id ?? '';
  const fetcher = useCallback((cursor?: string) => api.media({ kind, scanState, placeId, cursor }), [kind, scanState, placeId]);
  const pages = usePages(fetcher, handle);
  const kinds = uploadKinds(roles);
  const filtered = kind !== '' || scanState !== '' || place !== null;
  const clear = () => {
    setKind('');
    setScanState('');
    setPlace(null);
  };
  const wanted = hash[0];
  const { open, missing, set } = useOpenMedia(isId(wanted) ? wanted : null, pages.rows, handle);
  const add = kinds.length > 0 && (
    <button type="button" className="ig-primary" onClick={() => go('yeni')}>
      <Icons.Plus size={16} />
      {p.upload}
    </button>
  );

  return (
    <>
      <PageHeader
        title={m.nav.media} sub={p.sub}
        actions={
          <>
            <button type="button" className="ig-btn" onClick={() => void pages.reload()}>
              <Icons.Refresh size={16} />
              {m.overview.refresh}
            </button>
            {add}
          </>
        }
      />
      {kinds.length === 0 && <div className="mb-3"><RoleNote>{t.roleNotes.media}</RoleNote></div>}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={p.kind} value={kind} onChange={setKind} options={codeOptions(c.mediaKind)} />
        <FilterSelect label={p.state} value={scanState} onChange={setScanState} options={codeOptions(c.scanState)} />
        <PlacePicker value={place} onChange={setPlace} />
        {filtered && <button type="button" className="ig-btn" onClick={clear}>{t.clearFilters}</button>}
      </div>
      {missing && <p role="alert" className="mb-3 text-sm text-fu-negative-text">{t.errors.notFound}</p>}
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <MediaTable rows={rows} showPlace onOpen={(id) => go(id)} />
          : filtered ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={<button type="button" className="ig-btn" onClick={clear}>{t.clearFilters}</button>} />
          : <EmptyState title={p.emptyTitle} text={p.emptyText} action={add} />
        }
      </PagedList>
      {wanted === 'yeni' && kinds.length > 0 && (
        <Drawer title={p.upload} onClose={() => { go(); void pages.reload(true); }}>
          <UploadForm kinds={kinds} place={null} onUploaded={() => void pages.reload(true)} />
        </Drawer>
      )}
      {open !== null && (
        <MediaDrawer
          key={open.id} media={open} linkPlace onClose={() => go()}
          onChanged={(next) => {
            set(next);
            return pages.reload(true);
          }}
        />
      )}
    </>
  );
}

/** Adresteki dosya: listede varsa oradan, yoksa (süzgeç dışında ya da başka ekrandan gelindi) tek başına okunur. */
function useOpenMedia(id: string | null, rows: AdminMedia[] | null, handle: (err: unknown) => void): { open: AdminMedia | null; missing: boolean; set: (m: AdminMedia | null) => void } {
  const [own, setOwn] = useState<AdminMedia | null>(null);
  const [missing, setMissing] = useState(false);
  const listed = id === null ? null : (rows?.find((x) => x.id === id) ?? null);
  const fetchNeeded = id !== null && rows !== null && listed === null && own?.id !== id;
  useEffect(() => {
    setMissing(false);
    if (!fetchNeeded || id === null) return;
    let live = true;
    api.mediaItem(id).then(
      (m) => {
        if (live) setOwn(m);
      },
      (err: unknown) => {
        handle(err);
        if (live) setMissing(err instanceof ApiError);
      },
    );
    return () => {
      live = false;
    };
  }, [fetchNeeded, id, handle]);
  // Az önce kaydedilen hâli listedekinden yenidir.
  const mine = own?.id === id && id !== null ? own : null;
  const open = mine !== null && (listed === null || mine.version >= listed.version) ? mine : listed;
  return { open, missing, set: setOwn };
}
