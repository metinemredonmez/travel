'use client';
// Plan ayarları (GRP-01, GRP-13): ad, açıklama, oylama ve AI ayarları; arşiv, iptal ve silme.
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { api } from '../../../../../lib/api';
import { isManager, may } from '../../../../../lib/trips';
import { Confirm, Failure, fieldsOf, useAction } from '../../../../site/async';
import { useTrip } from '../trip-frame';

export function TripSettings() {
  const { trip, members, refresh } = useTrip();
  const router = useRouter();
  const { busy, error, run } = useAction(refresh);
  const [saved, setSaved] = useState(false);
  const editable = may(trip, 'updateTrip');
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaved(false);
    const form = fieldsOf(e.currentTarget);
    const r = await run(() => api.updateTrip(trip.id, {
      title: form('title'),
      description: form('description') || null,
      settings: { membersCanAddOptions: form('add') === 'on', anonymousVotes: form('anonymous') === 'on', aiEnabled: form('ai') === 'on' },
      ...(trip.status === 'decided' ? { bookingOwnerMemberId: form('owner') || null } : {}),
      version: trip.version,
    }));
    if (!r.ok) return;
    setSaved(true);
    await refresh();
  };
  const move = async (to: 'archived' | 'cancelled') => {
    if ((await run(() => api.moveTrip(trip.id, { to, version: trip.version }))).ok) await refresh();
  };
  const remove = async () => {
    if ((await run(() => api.deleteTrip(trip.id, trip.version))).ok) router.replace('/planlar');
  };
  // Durum geçişleri (PRD §6.3): arşiv yalnız biten plandan; arşiv, iptal ve silme yalnız organizatörde.
  const owner = trip.me.role === 'organizer';
  const live = trip.status === 'draft' || trip.status === 'planning' || trip.status === 'decided';
  return (
    <div className="st-stack st-narrow">
      {editable ? (
        <form key={trip.version} className="st-card" onSubmit={(e) => void save(e)}>
          <h2>Plan bilgileri</h2>
          <label className="st-field"><span className="st-label">Planın adı</span><input name="title" required minLength={3} maxLength={80} defaultValue={trip.title} /></label>
          <label className="st-field"><span className="st-label">Açıklama (isteğe bağlı)</span><textarea name="description" rows={3} maxLength={1000} defaultValue={trip.description ?? ''} /></label>
          {trip.status === 'decided' ? (
            <label className="st-field"><span className="st-label">Rezervasyonla kim ilgileniyor?</span>
              <select name="owner" defaultValue={trip.bookingOwnerMemberId ?? ''}><option value="">Belli değil</option>{members.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</select>
            </label>
          ) : null}
          <label className="st-check"><input name="add" type="checkbox" defaultChecked={trip.settings.membersCanAddOptions} /> Herkes tarih ve yer önerebilsin</label>
          <label className="st-check"><input name="anonymous" type="checkbox" defaultChecked={trip.settings.anonymousVotes} /> Yeni oylamalarda kimin ne oy verdiği görünmesin</label>
          <label className="st-check"><input name="ai" type="checkbox" defaultChecked={trip.settings.aiEnabled} /> Oy özetini yapay zekâ yazabilsin</label>
          <Failure text={error} />
          <p className="st-row"><button type="submit" className="st-btn" disabled={busy}>Kaydet</button>{saved ? <span role="status" className="st-muted">Kaydedildi.</span> : null}</p>
        </form>
      ) : <><p className="st-muted">{isManager(trip.me.role) ? 'Bu planın bilgileri artık değiştirilemez.' : 'Planın bilgilerini organizatörler değiştirir.'}</p><Failure text={error} /></>}
      {owner ? (
        <section className="st-card" aria-labelledby="kapat">
          <h2 id="kapat">Planı kapat</h2>
          {trip.status === 'completed' ? <div><Confirm label="Arşivle" question="Plan arşivlensin mi? Herkes okuyabilir, kimse değiştiremez." yes="Arşivle" busy={busy} onYes={() => void move('archived')} /></div> : null}
          {live ? <div><Confirm label="Planı iptal et" question="Plan iptal edilsin mi? Bu geri alınamaz." yes="İptal et" busy={busy} onYes={() => void move('cancelled')} /></div> : null}
          <div><Confirm label="Planı sil" question="Plan herkes için silinsin mi? Oylar, program ve masraflar da silinir." yes="Sil" busy={busy} onYes={() => void remove()} /></div>
        </section>
      ) : null}
    </div>
  );
}
