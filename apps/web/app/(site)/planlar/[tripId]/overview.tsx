'use client';
// Özet (U-15): sıradaki adım, katılım yanıtı, kısıtlar, karar ve grubun durumu.
import Link from 'next/link';
import { type FormEvent, useCallback, useState } from 'react';
import { api } from '../../../../lib/api';
import { formatKurus } from '../../../../lib/places';
import { DRIVE, hours, type Origin, parseLira, PET_SIZE_LABELS, type TagCode } from '../../../../lib/radar';
import { BOOKING_LABELS, may, nextStep, rangeLabel, type Rsvp, untilDay } from '../../../../lib/trips';
import { Failure, useAction, useLoad } from '../../../site/async';
import { Choice, Stepper } from '../../../site/fields';
import { OriginField } from '../../radar/origin-field';
import { NatureNotes } from './nature-notes';
import { useTrip } from './trip-frame';

type Answer = Exclude<Rsvp, 'pending'>;
interface TagChoice { code: TagCode; label: string }

export function Overview({ tags }: { tags: TagChoice[] }) {
  const { trip, nameOf } = useTrip();
  const { data: polls } = useLoad(useCallback(() => api.polls(trip.id), [trip.id]));
  const step = polls === null ? null : nextStep(trip, polls.items);
  const { rsvpCounts: c, seatSummary: seats, booking } = trip;
  return (
    <div className="st-aside">
      <div className="st-stack">
        {step ? (
          <section className="st-card st-flat" aria-labelledby="adim">
            <h2 id="adim">Sıradaki adım</h2>
            <p>{step.text}</p>
            <p><Link className="st-btn" href={step.href}>{step.label}</Link></p>
          </section>
        ) : null}
        {trip.description ? <p className="st-pre">{trip.description}</p> : null}
        <NatureNotes alerts={trip.natureAlerts} />
        <MyAnswer />
        <MyLimits tags={tags} />
      </div>
      <aside className="st-stack" aria-label="Planın durumu">
        {trip.currentDecisionId && trip.dateRange ? (
          <section className="st-card" aria-labelledby="karar-ozeti">
            <h2 id="karar-ozeti">Karar</h2>
            <p>{rangeLabel(trip.dateRange.start, trip.dateRange.end)}</p>
            {trip.placeNoLongerListed ? <p className="st-note st-warning">Seçilen tesis artık listelenmiyor.</p> : null}
            {booking ? (
              <ul className="st-list st-small">
                <li>Rezervasyon: {BOOKING_LABELS[booking.status]}{trip.bookingOwnerMemberId ? ` · ${nameOf(trip.bookingOwnerMemberId)}` : ''}</li>
                {booking.status === 'not_started' && booking.depositDueOn ? <li>Kapora: {untilDay(booking.depositDueOn, Date.now())}</li> : null}
                {booking.freeCancelUntil ? <li>Ücretsiz iptal: {untilDay(booking.freeCancelUntil, Date.now())}</li> : null}
              </ul>
            ) : null}
            <p className="st-row">
              <Link className="st-btn st-quiet" href={`/planlar/${trip.id}/karar`}>Ayrıntı</Link>
              {may(trip, 'getTripCalendar') ? <a className="st-link" href={`/v1/trips/${trip.id}/calendar.ics`} download>Takvime ekle</a> : null}
            </p>
          </section>
        ) : null}
        <section className="st-card" aria-labelledby="kimler">
          <h2 id="kimler">Kimler geliyor?</h2>
          <dl className="st-facts">
            <div><dt>Geliyor</dt><dd>{c.going}</dd></div>
            <div><dt>Belki</dt><dd>{c.maybe}</dd></div>
            <div><dt>Gelemiyor</dt><dd>{c.notGoing}</dd></div>
            <div><dt>Yanıt bekleniyor</dt><dd>{c.pending}</dd></div>
          </dl>
          {seats.cars > 0 ? (
            <p className="st-small">{seats.cars} araç, {seats.freeSeats} boş koltuk; aracı olmayan {seats.withoutCar} kişi.{seats.seatGap > 0 ? ` ${seats.seatGap} koltuk eksik.` : ''}</p>
          ) : c.going > 0 ? <p className="st-small st-muted">Henüz araçla gelen yok.</p> : null}
          <p><Link className="st-btn st-quiet" href={`/planlar/${trip.id}/uyeler`}>Üyeler</Link></p>
        </section>
      </aside>
    </div>
  );
}

function MyAnswer() {
  const { trip, members, refresh } = useTrip();
  const mine = members.find((m) => m.isMe);
  const { busy, error, run } = useAction(refresh);
  const [pets, setPets] = useState(mine?.pets?.count ?? 0);
  const [size, setSize] = useState(mine?.pets?.size ?? 'medium');
  const [car, setCar] = useState((mine?.carSeats ?? null) !== null);
  const [seats, setSeats] = useState(mine?.carSeats ?? 3);
  const [saved, setSaved] = useState(false);
  if (!may(trip, 'putMyRsvp') || !mine) return null;
  const send = async (rsvp: Answer, extras: boolean) => {
    setSaved(false);
    const r = await run(() => api.rsvp(trip.id, { rsvp, ...(extras ? { pets: pets > 0 ? { count: pets, size } : { count: 0 }, carSeats: car ? seats : null } : {}) }));
    if (!r.ok) return;
    setSaved(extras);
    await refresh();
  };
  const answer = mine.rsvp === 'pending' ? null : mine.rsvp;
  return (
    <section className="st-card" aria-labelledby="katilim">
      <h2 id="katilim">Geliyor musun?</h2>
      {trip.me.rsvpConfirmationRequested ? <p className="st-note st-warning">Seçilen tarihe “Olabilir” ya da “Uygun değil” demiştin. Yanıtını teyit et.</p> : null}
      <Choice<Answer> name="rsvp" value={answer} disabled={busy} options={[['going', 'Geliyorum'], ['maybe', 'Belki'], ['not_going', 'Gelemiyorum']]} onChange={(v) => void send(v, false)} />
      {trip.me.rsvpConfirmationRequested && answer ? <p><button type="button" className="st-btn" disabled={busy} onClick={() => void send(answer, false)}>Yanıtım aynı, teyit ediyorum</button></p> : null}
      {answer === 'going' || answer === 'maybe' ? (
        <form className="st-tight" onSubmit={(e) => { e.preventDefault(); void send(answer, true); }}>
          <div className="st-cols">
            <Stepper label="Evcil hayvan" value={pets} min={0} max={5} onChange={setPets} />
            {pets > 0 ? (
              <fieldset className="st-field"><legend className="st-label">Boyu</legend>
                <Choice name="pet" value={size} options={[['small', PET_SIZE_LABELS.small], ['medium', PET_SIZE_LABELS.medium], ['large', PET_SIZE_LABELS.large]]} onChange={setSize} />
              </fieldset>
            ) : null}
            <div className="st-field">
              <label className="st-check"><input type="checkbox" checked={car} onChange={(e) => setCar(e.target.checked)} /> Arabayla geliyorum</label>
              {car ? <Stepper label="Boş koltuk (sen hariç)" value={seats} min={0} max={8} onChange={setSeats} /> : null}
            </div>
          </div>
          <p className="st-row"><button type="submit" className="st-btn st-quiet" disabled={busy}>Kaydet</button>{saved ? <span role="status" className="st-muted">Kaydedildi.</span> : null}</p>
        </form>
      ) : null}
      <Failure text={error} />
    </section>
  );
}

/** Kısıtlar (GRP-05): grup araması bunlarla yapılır. Bütçe tutarı ve konum başka üyelere gösterilmez. */
function MyLimits({ tags }: { tags: TagChoice[] }) {
  const { trip, members, refresh } = useTrip();
  const mine = members.find((m) => m.isMe);
  const own = mine?.constraints ?? null;
  const { busy, error, setError, run } = useAction(refresh);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [changing, setChanging] = useState(!own?.origin);
  const [drive, setDrive] = useState(own?.maxDriveMinutes ?? 150);
  const [budget, setBudget] = useState(own?.budgetPerPersonKurus ? String(Math.round(own.budgetPerPersonKurus / 100)) : '');
  const [strict, setStrict] = useState(own?.budgetMode === 'strict');
  const [required, setRequired] = useState<TagCode[]>(own?.requiredTags ?? []);
  const [saved, setSaved] = useState(false);
  if (!may(trip, 'putMyConstraints') || !mine) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    const lira = budget.trim() === '' ? null : parseLira(budget);
    if (budget.trim() !== '' && (lira === null || lira > 100_000)) return setError('Bütçeyi TL olarak, 100.000 TL’ye kadar tam sayı yaz.');
    const r = await run(() => api.constraints(trip.id, {
      maxDriveMinutes: drive,
      ...(origin ? { origin: origin.kind === 'district' ? { districtId: origin.id } : origin.kind === 'saved' ? { savedOriginId: origin.id } : { lat: origin.lat, lon: origin.lon } } : {}),
      budgetPerPersonKurus: lira === null ? null : lira * 100,
      ...(lira === null ? {} : { budgetMode: strict ? 'strict' : 'flexible' }),
      requiredTags: required,
    }));
    if (!r.ok) return;
    setSaved(true);
    setChanging(false);
    setOrigin(null);
    await refresh();
  };
  const summary = [own?.origin?.districtName, own?.maxDriveMinutes ? `en çok ${hours(own.maxDriveMinutes)} yol` : null, own?.budgetPerPersonKurus ? `kişi başı ${formatKurus(own.budgetPerPersonKurus)}` : null].filter(Boolean).join(' · ');
  return (
    <section className="st-card" aria-labelledby="kisit">
      <h2 id="kisit">Sana ne uyar?</h2>
      <p className="st-muted">{summary || 'Nereden geleceğini ve en çok ne kadar yol yapacağını yaz; grup araması buna göre yer bulsun.'}</p>
      <details className="st-details">
        <summary>{summary ? 'Değiştir' : 'Yaz'}</summary>
        <form className="st-form" onSubmit={(e) => void submit(e)}>
          {changing ? <OriginField value={origin} onChange={setOrigin} error={null} /> : (
            <p className="st-row"><span className="st-chip st-on">{own?.origin?.districtName ?? 'Kayıtlı çıkış yerin'}</span><button type="button" className="st-link" onClick={() => setChanging(true)}>Değiştir</button></p>
          )}
          <div className="st-cols">
            <div className="st-field">
              <label htmlFor="kisit-yol">En çok ne kadar yol? <strong>{hours(drive)}</strong></label>
              <input id="kisit-yol" type="range" min={DRIVE.min} max={DRIVE.max} step={DRIVE.step} value={drive} aria-valuetext={hours(drive)} onChange={(e) => setDrive(Number(e.target.value))} />
            </div>
            <div className="st-field">
              <label htmlFor="kisit-butce">Kişi başı bütçe, TL (isteğe bağlı)</label>
              <input id="kisit-butce" inputMode="numeric" autoComplete="off" maxLength={10} placeholder="3.000" value={budget} onChange={(e) => setBudget(e.target.value)} />
              {budget.trim() ? <label className="st-check"><input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} /> Üstüne çıkan yeri gösterme</label> : null}
            </div>
          </div>
          <details className="st-details" open={required.length > 0}>
            <summary>Olmazsa olmazların ({required.length})</summary>
            <div className="st-chips">
              {tags.map((t) => (
                <label key={t.code} className="st-chip"><input type="checkbox" checked={required.includes(t.code)} onChange={() => setRequired((r) => (r.includes(t.code) ? r.filter((x) => x !== t.code) : [...r, t.code]))} />{t.label}</label>
              ))}
            </div>
          </details>
          <p className="st-small st-muted">Grup yalnız ilçeni, yol sınırını ve olmazsa olmazlarını görür. Bütçe tutarını organizatör de görmez.</p>
          <Failure text={error} />
          <p className="st-row"><button type="submit" className="st-btn" disabled={busy}>Kaydet</button>{saved ? <span role="status" className="st-muted">Kaydedildi.</span> : null}</p>
        </form>
      </details>
    </section>
  );
}
