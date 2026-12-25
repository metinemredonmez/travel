'use client';
// Rezervasyon durumu (GRP-08): üyelerin beyanı. Mesajdan okuma yalnız formu doldurur; kaydı kişi onaylar (AI-05).
import type { Schemas } from '@travel/contract';
import { type FormEvent, useState } from 'react';
import { api } from '../../../../../lib/api';
import { formatDay, formatKurus } from '../../../../../lib/places';
import { BOOKING_LABELS, BOOKING_WARNINGS, untilDay } from '../../../../../lib/trips';
import { Failure, fieldsOf, useAction } from '../../../../site/async';
import { Choice } from '../../../../site/fields';
import { useTrip } from '../trip-frame';

type Status = Schemas['TripBookingStatus'];

export function Booking({ booking, onChange }: { booking: Schemas['TripBooking']; onChange: () => Promise<void> }) {
  const { trip, nameOf } = useTrip();
  const { busy, error, run } = useAction(onChange);
  const [status, setStatus] = useState<Status>(booking.status);
  const [due, setDue] = useState(booking.depositDueOn ?? '');
  const [cancel, setCancel] = useState(booking.freeCancelUntil ?? '');
  const [draft, setDraft] = useState<Schemas['BookingDraft'] | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if ((await run(() => api.putBooking(trip.id, { status, depositDueOn: due || null, freeCancelUntil: cancel || null, version: booking.version }))).ok) await onChange();
  };
  const read = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const r = await run(() => api.parseBooking(trip.id, fieldsOf(e.currentTarget)('text')));
    if (!r.ok) return;
    setDraft(r.data);
    if (r.data.status) setStatus(r.data.status);
    if (r.data.depositDueOn) setDue(r.data.depositDueOn);
    if (r.data.freeCancelUntil) setCancel(r.data.freeCancelUntil);
  };
  const now = Date.now();
  const found: [string, string | null][] = draft === null ? [] : [
    ['Giriş', draft.checkIn && formatDay(draft.checkIn)], ['Çıkış', draft.checkOut && formatDay(draft.checkOut)],
    ['Kişi', draft.guests === null ? null : String(draft.guests)], ['Toplam', draft.totalKurus === null ? null : formatKurus(draft.totalKurus)],
    ['Kapora', draft.depositKurus === null ? null : formatKurus(draft.depositKurus)], ['Rezervasyon no', draft.reference],
  ];
  return (
    <section className="st-card" aria-labelledby="rezervasyon">
      <h2 id="rezervasyon">Rezervasyon</h2>
      <p>{BOOKING_LABELS[booking.status]}{trip.bookingOwnerMemberId ? ` · ${nameOf(trip.bookingOwnerMemberId)} ilgileniyor` : ''}</p>
      <ul className="st-small">
        {booking.depositPercent === null ? null : <li>Tesis %{booking.depositPercent} kapora istiyor.</li>}
        {booking.depositDueOn ? <li>Kapora için son gün {formatDay(booking.depositDueOn)} ({untilDay(booking.depositDueOn, now)}).</li> : null}
        {booking.freeCancelUntil ? <li>Ücretsiz iptal için son gün {formatDay(booking.freeCancelUntil)} ({untilDay(booking.freeCancelUntil, now)}).</li> : null}
      </ul>
      <p className="st-small st-muted">Rezervasyon doğrudan tesisle yapılır; biz para almayız.</p>
      {booking.canEdit ? (
        <details className="st-details" open={booking.status === 'not_started'}>
          <summary>Durumu güncelle</summary>
          <div className="st-tight">
            <form className="st-tight" onSubmit={(e) => void read(e)}>
              <label className="st-field"><span className="st-label">Tesisten gelen mesajı yapıştır (isteğe bağlı)</span><textarea name="text" rows={3} required minLength={10} maxLength={4000} /></label>
              <p><button type="submit" className="st-btn st-quiet" disabled={busy}>Mesajdan doldur</button></p>
            </form>
            {draft ? (
              <div className="st-note st-tight" role="status">
                {found.some(([, v]) => v) ? <dl className="st-facts st-small">{found.map(([k, v]) => (v ? <div key={k}><dt>{k}</dt><dd>{v}</dd></div> : null))}</dl> : null}
                {draft.warnings.map((w) => <p key={w}>{BOOKING_WARNINGS[w]}</p>)}
                <p className="st-small">Mesajdan okuduklarımız. Mesajı saklamıyoruz; aşağıyı kontrol edip kaydet.</p>
              </div>
            ) : null}
            <form className="st-tight" onSubmit={(e) => void save(e)}>
              <Choice<Status> name="durum" value={status} options={Object.entries(BOOKING_LABELS) as [Status, string][]} onChange={setStatus} />
              <div className="st-cols">
                <label className="st-field"><span className="st-label">Kapora için son gün</span><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
                <label className="st-field"><span className="st-label">Ücretsiz iptal için son gün</span><input type="date" value={cancel} onChange={(e) => setCancel(e.target.value)} /></label>
              </div>
              <p className="st-small st-muted">Son günler yaklaşınca sorumluya hatırlatırız.</p>
              <Failure text={error} />
              <p><button type="submit" className="st-btn" disabled={busy}>Kaydet</button></p>
            </form>
          </div>
        </details>
      ) : null}
    </section>
  );
}
