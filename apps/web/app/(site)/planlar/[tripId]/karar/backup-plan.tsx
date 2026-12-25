'use client';
// B planı (GRP-15): karar günlerinde bir şey bozulursa aynı tarihe başka yer oylaması açılır. Tarih değişmez.
import { type FormEvent, useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '../../../../../lib/api';
import { formatDay } from '../../../../../lib/places';
import { BACKUP_LABELS, localToIso } from '../../../../../lib/trips';
import { Failure, fieldsOf, Pending, useAction, useLoad } from '../../../../site/async';
import { SnapshotFacts } from '../oylama/polls';
import { useTrip } from '../trip-frame';
import { NatureNotes } from '../nature-notes';

const MAX = 3;

export function BackupPlan({ onChange }: { onChange: () => Promise<void> }) {
  const { trip } = useTrip();
  const router = useRouter();
  const plan = useLoad(useCallback(() => api.backupPlan(trip.id), [trip.id]));
  const { busy, error, run } = useAction(onChange);
  const [picked, setPicked] = useState<string[]>([]);
  const open = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    const reason = form('reason');
    const closes = localToIso(form('closes'));
    const r = await run(() => api.backupPoll(trip.id, { tripVersion: trip.version, placeIds: picked, ...(reason ? { reason } : {}), ...(closes ? { closesAt: closes } : {}) }));
    if (!r.ok) return;
    await onChange();
    router.push(`/planlar/${trip.id}/oylama`);
  };
  return (
    <section className="st-card" aria-labelledby="b-plani">
      <h2 id="b-plani">B planı</h2>
      <Pending of={plan}>{(p) => (
        <div className="st-tight">
          {p.reasons.length === 0 ? <p className="st-muted">Karar günleri için bir sorun görünmüyor.</p> : <ul className="st-notes">{p.reasons.map((r) => <li key={r} className="st-note st-warning">{BACKUP_LABELS[r]}.</li>)}</ul>}
          {p.weatherDays.length > 0 ? <ul className="st-small">{p.weatherDays.map((d) => <li key={d.date}>{formatDay(d.date)}: {[d.windKmh === null ? null : `rüzgâr ${d.windKmh} km/sa`, d.precipPct === null ? null : `yağış %${d.precipPct}`].filter(Boolean).join(', ')}</li>)}</ul> : null}
          <NatureNotes alerts={p.natureAlerts} />
          <details className="st-details" open={p.reasons.length > 0}>
            <summary>Başka yer oylaması aç</summary>
            {p.candidates.length === 0 ? <p className="st-muted">Yakında uygun başka yer bulamadık.</p> : (
              <form className="st-tight" onSubmit={(e) => void open(e)}>
                <p className="st-small st-muted">En çok {MAX} yer seç. Karar açılır, tarih aynı kalır; grup 24 saat içinde oylar.</p>
                <ul className="st-list st-divided">
                  {p.candidates.map((c) => (
                    <li key={c.plan.placeId} className="st-tight">
                      <label className="st-check"><input type="checkbox" checked={picked.includes(c.plan.placeId)} disabled={picked.length >= MAX && !picked.includes(c.plan.placeId)} onChange={(e) => setPicked((ids) => (e.target.checked ? [...ids, c.plan.placeId] : ids.filter((id) => id !== c.plan.placeId)))} /> {c.plan.placeName} <span className="st-small st-muted">· {c.distanceKm} km uzakta</span></label>
                      <SnapshotFacts snapshot={c.plan} />
                      {c.warnings.map((w, i) => <p key={i} className="st-note st-warning">{w.message}</p>)}
                    </li>
                  ))}
                </ul>
                <div className="st-cols">
                  <label className="st-field"><span className="st-label">Neden?{p.reasons.length > 0 ? ' (isteğe bağlı)' : ''} Herkes görür</span><input name="reason" maxLength={280} required={p.reasons.length === 0} /></label>
                  <label className="st-field"><span className="st-label">Son oy zamanı (isteğe bağlı)</span><input name="closes" type="datetime-local" /></label>
                </div>
                <Failure text={error} />
                <p><button type="submit" className="st-btn" disabled={busy || picked.length === 0}>Oylamayı aç</button></p>
              </form>
            )}
          </details>
        </div>
      )}</Pending>
    </section>
  );
}
