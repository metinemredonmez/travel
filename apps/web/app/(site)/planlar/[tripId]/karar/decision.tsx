'use client';
// Karar (GRP-08): organizatör tarihi ve yeri kilitler; kilit anındaki kart değişmez. Rezervasyonu kişi tesisle yapar,
// burada yalnız durumu yazılır.
import Link from 'next/link';
import { type FormEvent, useCallback, useState } from 'react';
import { api } from '../../../../../lib/api';
import { formatDate } from '../../../../../lib/places';
import { currentPoll, isLeading, isManager, may, type Poll, rangeLabel, rankedOptions } from '../../../../../lib/trips';
import { Confirm, Failure, fieldsOf, Pending, useAction, useLoad } from '../../../../site/async';
import { SnapshotFacts } from '../oylama/polls';
import { useTrip } from '../trip-frame';
import { BackupPlan } from './backup-plan';
import { Booking } from './booking';
import { Summary } from './summary';

export function DecisionPage() {
  const { trip, nameOf, refresh } = useTrip();
  const decisions = useLoad(useCallback(() => api.decisions(trip.id), [trip.id]));
  const polls = useLoad(useCallback(() => api.polls(trip.id), [trip.id]));
  const changed = async () => { await Promise.all([decisions.reload(), polls.reload(), refresh()]); };
  return (
    <Pending of={decisions}>{({ items }) => {
      const now = trip.currentDecisionId === null ? null : (items.find((d) => d.id === trip.currentDecisionId) ?? null);
      const old = items.filter((d) => d !== now);
      return (
        <div className="st-stack">
          {now ? (
            <section className="st-card" aria-labelledby="karar">
              <h2 id="karar">{now.plan.placeName}, {rangeLabel(now.dateRange.start, now.dateRange.end)}</h2>
              <SnapshotFacts snapshot={{ ...now.plan, noLongerListed: trip.placeNoLongerListed }} />
              <p className="st-small st-muted">{formatDate(now.createdAt)} · {nameOf(now.decidedByMemberId)} kilitledi. Tutar o günkü tahmindir; kesin fiyatı tesis söyler.</p>
              {now.reason ? <p>Neden: {now.reason}</p> : null}
              <p className="st-row">
                <Link className="st-btn st-quiet" href={`/tesisler/${now.plan.placeId}`}>Tesisin sayfası</Link>
                <Link className="st-link" href={`/planlar/${trip.id}/maliyet`}>Kişi başı maliyet</Link>
                {may(trip, 'getTripCalendar') ? <a className="st-link" href={`/v1/trips/${trip.id}/calendar.ics`} download>Takvime ekle</a> : null}
              </p>
              {trip.status === 'decided' && isManager(trip.me.role) ? <Reopen onChange={changed} /> : null}
            </section>
          ) : may(trip, 'lockDecision') ? (
            <Pending of={polls}>{(list) => <LockDecision polls={list.items} onChange={changed} />}</Pending>
          ) : <p className="st-note">{trip.status === 'draft' || trip.status === 'planning' ? 'Karar henüz verilmedi. Oylama bitince organizatör tarihi ve yeri kilitler.' : 'Bu planda karar yok.'}</p>}
          <Summary />
          {now && trip.booking ? <Booking key={trip.booking.version} booking={trip.booking} onChange={changed} /> : null}
          {may(trip, 'getBackupPlan') ? <BackupPlan onChange={changed} /> : null}
          {old.length > 0 ? (
            <details className="st-details">
              <summary>Önceki kararlar ({old.length})</summary>
              <ul className="st-list st-divided">{old.map((d) => <li key={d.id}>{d.plan.placeName}, {rangeLabel(d.dateRange.start, d.dateRange.end)}<br /><span className="st-small st-muted">{d.supersededAt ? `${formatDate(d.supersededAt)} yeniden açıldı` : ''}{d.supersedeReason ? `: ${d.supersedeReason}` : ''}</span></li>)}</ul>
            </details>
          ) : null}
        </div>
      );
    }}</Pending>
  );
}

function LockDecision({ polls, onChange }: { polls: Poll[]; onChange: () => Promise<void> }) {
  const { trip, members } = useTrip();
  const { busy, error, run } = useAction(onChange);
  const [dates, plans] = [currentPoll(polls, 'date'), currentPoll(polls, 'plan')].map((p) => (p ? rankedOptions(p) : []));
  const [date, setDate] = useState(dates?.[0]?.option.id ?? '');
  const [plan, setPlan] = useState(plans?.[0]?.option.id ?? '');
  if (!dates?.length || !plans?.length) {
    return <p className="st-note">Karar için en az bir tarih ve bir yer seçeneği gerekir. <Link href={`/planlar/${trip.id}/oylama`}>Oylamaya git</Link></p>;
  }
  const differs = dates.find((x) => x.option.id === date)?.result?.rank !== 1 || plans.find((x) => x.option.id === plan)?.result?.rank !== 1;
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    const reason = form('reason');
    const owner = form('owner');
    const r = await run((key) => api.lockDecision(trip.id, { dateOptionId: date, planOptionId: plan, tripVersion: trip.version, ...(reason ? { reason } : {}), ...(owner ? { bookingOwnerMemberId: owner } : {}) }, key));
    if (r.ok) await onChange();
  };
  const row = ({ option, result }: ReturnType<typeof rankedOptions>[number]) => <option key={option.id} value={option.id}>{option.label}{isLeading(result) ? ' (önde)' : ''}</option>;
  return (
    <section className="st-card" aria-labelledby="kilit">
      <h2 id="kilit">Kararı ver</h2>
      <p className="st-muted">Karar açık oylamaları kapatır ve herkese bildirilir. Sonra gerekçe yazarak yeniden açabilirsin.</p>
      <form className="st-tight" onSubmit={(e) => void submit(e)}>
        <div className="st-cols">
          <label className="st-field"><span className="st-label">Tarih</span><select value={date} onChange={(e) => setDate(e.target.value)}>{dates.map(row)}</select></label>
          <label className="st-field"><span className="st-label">Yer</span><select value={plan} onChange={(e) => setPlan(e.target.value)}>{plans.map(row)}</select></label>
          <label className="st-field"><span className="st-label">Rezervasyonu kim yapacak?</span>
            <select name="owner" defaultValue=""><option value="">Sonra seçilir</option>{members.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</select>
          </label>
        </div>
        {differs ? <label className="st-field"><span className="st-label">Oylamada önde olanı seçmedin; nedenini yaz (herkes görür)</span><input name="reason" required maxLength={280} /></label> : null}
        <Failure text={error} />
        <p><button type="submit" className="st-btn" disabled={busy}>Kararı kilitle</button></p>
      </form>
    </section>
  );
}

function Reopen({ onChange }: { onChange: () => Promise<void> }) {
  const { trip } = useTrip();
  const { busy, error, run } = useAction(onChange);
  const [reason, setReason] = useState('');
  const reopen = async () => {
    if ((await run(() => api.moveTrip(trip.id, { to: 'planning', reason: reason.trim(), version: trip.version }))).ok) await onChange();
  };
  return (
    <details className="st-details">
      <summary>Kararı yeniden aç</summary>
      <div className="st-tight">
        <label className="st-field"><span className="st-label">Neden? (herkes görür)</span><input value={reason} maxLength={280} onChange={(e) => setReason(e.target.value)} /></label>
        <Failure text={error} />
        {reason.trim() ? <div><Confirm label="Yeniden aç" question="Karar kalksın mı? Tarih ve yer yeniden oylanır." yes="Yeniden aç" busy={busy} onYes={() => void reopen()} /></div> : null}
      </div>
    </details>
  );
}
