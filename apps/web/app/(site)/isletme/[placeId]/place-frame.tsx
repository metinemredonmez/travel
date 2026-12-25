'use client';
// Tesisin çerçevesi: başlık, durum, bölümler ve ortak veri. Üye olmayan için tesis, olmayan tesisle aynı görünür (AZ-04).
import { createContext, type ReactNode, useCallback, useContext, useEffect } from 'react';
import { api } from '../../../../lib/api';
import { PLACE_ROLES, PLACE_STATUS } from '../../../../lib/business';
import { type Change, type PlaceDetail, waitingFile } from '../../../../lib/business-info';
import { Pending, useLoad } from '../../../site/async';
import { Crumbs } from '../../../site/crumbs';
import { Tabs } from '../../../site/tabs';
import { Gate } from '../gate';

const SECTIONS = [['', 'Özet'], ['/bilgiler', 'Bilgiler'], ['/fotograflar', 'Fotoğraflar'], ['/belgeler', 'Belgeler']] as const;
/** Dosya birkaç saniyede kontrol edilir; bitene kadar durum kendiliğinden yenilenir. */
const POLL_MS = 3_000;

interface PlaceView { place: PlaceDetail; changes: Change[]; refresh: () => Promise<void> }
const Context = createContext<PlaceView | null>(null);
export function usePlace(): PlaceView {
  const view = useContext(Context);
  if (view === null) throw new Error('usePlace tesis çerçevesinin dışında kullanıldı');
  return view;
}

export function PlaceFrame({ id, children }: { id: string; children: ReactNode }) {
  return <Gate>{() => <Loader id={id}>{children}</Loader>}</Gate>;
}

function Loader({ id, children }: { id: string; children: ReactNode }) {
  const all = useLoad(useCallback(async () => {
    const [place, changes] = await Promise.all([api.businessPlace(id), api.businessChanges(id)]);
    if (!place.ok) return place;
    return changes.ok ? { ...changes, data: { place: place.data, changes: changes.data.items } } : changes;
  }, [id]));
  const { data, reload } = all;
  const waiting = data?.changes.some(waitingFile) === true;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, reload]);
  return (
    <Pending of={all}>{({ place, changes }) => (
      <Context.Provider value={{ place, changes, refresh: reload }}>
        <div className="st-stack">
          <div className="st-tight">
            <Crumbs trail={[{ name: 'İşletme paneli', href: '/isletme' }, { name: place.name }]} />
            <h1>{place.name}</h1>
            <p className="st-row">
              <span className="st-tag">{PLACE_STATUS[place.status]}</span>
              <span className="st-muted">{[[place.districtName, place.provinceName].filter(Boolean).join(', '), PLACE_ROLES[place.role]].filter(Boolean).join(' · ')}</span>
            </p>
          </div>
          <Tabs label="Tesis bölümleri" base={`/isletme/${place.placeId}`} sections={SECTIONS} />
          {children}
        </div>
      </Context.Provider>
    )}</Pending>
  );
}
