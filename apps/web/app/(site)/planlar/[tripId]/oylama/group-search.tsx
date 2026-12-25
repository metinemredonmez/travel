'use client';
// Grup araması (GRP-05): herkesin çıkış yeri, yol sınırı ve bütçesiyle uyan yerler. Kimin neye uymadığı adla yazılmaz.
import type { Schemas } from '@travel/contract';
import { type FormEvent, useState } from 'react';
import { api } from '../../../../../lib/api';
import { hours, type Plan, planTitle } from '../../../../../lib/radar';
import { may, type Poll } from '../../../../../lib/trips';
import { Failure, fieldsOf, useAction } from '../../../../site/async';
import { Photo } from '../../../../site/photos';
import { PlanFacts, Warnings } from '../../../radar/plan-parts';
import { useTrip } from '../trip-frame';

const MAX_OPTIONS = 8;

export function GroupSearch({ dates, plans, onChange }: { dates: Poll | null; plans: Poll | null; onChange: () => Promise<void> }) {
  const { trip } = useTrip();
  const { busy, error, run } = useAction();
  const [search, setSearch] = useState<Schemas['RadarSearch'] | null>(null);
  const options = dates?.options ?? [];
  const open = plans?.status === 'open' ? plans : null;
  const canAdd = open ? may(trip, 'addPollOption') && open.options.length < MAX_OPTIONS : may(trip, 'createPoll');

  const find = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const date = fieldsOf(e.currentTarget)('date');
    const body: Schemas['GroupRadarInput'] = date === 'this_weekend' || date === 'next_weekend' ? { timeWindow: { preset: date } } : date ? { dateOptionId: date } : {};
    const r = await run(() => api.groupRadar(trip.id, body));
    if (r.ok) setSearch(r.data);
  };
  const add = async (plan: Plan) => {
    if (search === null) return;
    const option = { searchId: search.id, planId: plan.id };
    const r = await run<unknown>(() => (open ? api.addOption(trip.id, open.id, option) : api.createPoll(trip.id, { type: 'plan', options: [option], anonymous: trip.settings.anonymousVotes })));
    if (r.ok) await onChange();
  };
  const g = search?.groupSummary;
  const inPoll = new Set(open?.options.map((o) => o.planSnapshot?.placeId));
  const isIn = (p: Plan) => inPoll.has((p.accommodation ?? p.activities[0])?.place.id);
  return (
    <section className="st-tight" aria-labelledby="grup-aramasi">
      <h2 id="grup-aramasi">Gruba uyan yerler</h2>
      <p className="st-muted">Gelenlerin çıkış yeri, yol sınırı, bütçesi ve olmazsa olmazlarıyla ararız.</p>
      <form className="st-row" onSubmit={(e) => void find(e)}>
        <label className="st-field"><span className="st-label">Tarih</span>
          <select key={options.map((o) => o.id).join()} name="date" defaultValue={options[0]?.id ?? (trip.dateRange ? '' : 'this_weekend')}>
            {trip.dateRange && options.length === 0 ? <option value="">Planın tarihi</option> : null}
            {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            <option value="this_weekend">Bu hafta sonu</option>
            <option value="next_weekend">Gelecek hafta sonu</option>
          </select>
        </label>
        <button type="submit" className="st-btn" disabled={busy}>{busy && search === null ? 'Aranıyor…' : 'Yer ara'}</button>
      </form>
      <Failure text={error} />
      {search && g ? (
        <div className="st-tight">
          <p role="status">{search.plans.length === 0 ? 'Gruba uyan yer bulamadık. Tarihi değiştir ya da yol sınırlarını genişletin.' : `${g.memberCount} kişi için ${search.plans.length} yer bulundu.`}
            {g.unconstrainedCount > 0 ? ` ${g.unconstrainedCount} kişi nereden geleceğini yazmadı; onların yolu hesaba katılmadı.` : ''}</p>
          {search.coverage.message ? <p className="st-note">{search.coverage.message}</p> : null}
          {search.relaxations.length > 0 ? <ul className="st-notes">{search.relaxations.map((r) => <li key={r.kind} className="st-note">{r.description}</li>)}</ul> : null}
          <ul className="st-grid">
            {search.plans.map((p) => (
              <li key={p.id} className="st-card">
                <Photo media={(p.accommodation ?? p.activities[0])?.place.heroMedia} sizes="(min-width: 48rem) 20rem, 92vw" />
                <h3>{planTitle(p)}</h3>
                <p className="st-small st-muted">{p.region.name}</p>
                <PlanFacts plan={p} />
                {p.memberFit ? <p className="st-small">{p.memberFit.fitsAll ? `Herkesin yol sınırına uyuyor; en uzun yol ${hours(p.memberFit.longestDriveMinutes)}.` : `${p.memberFit.outOfRangeCount} kişinin yol sınırını aşıyor; en uzun yol ${hours(p.memberFit.longestDriveMinutes)}.`}</p> : null}
                <Warnings items={p.warnings} />
                <div className="st-row">
                  {isIn(p) ? <span role="status" className="st-tag">Oylamada</span> : canAdd ? <button type="button" className="st-btn st-quiet" disabled={busy} onClick={() => void add(p)}>Oylamaya ekle<span className="st-hidden">: {planTitle(p)}</span></button> : null}
                  <a className="st-link" href={`/radar/${search.id}/${p.id}`} target="_blank" rel="noopener">Ayrıntı<span className="st-hidden">: {planTitle(p)} (yeni sekmede açılır)</span></a>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
