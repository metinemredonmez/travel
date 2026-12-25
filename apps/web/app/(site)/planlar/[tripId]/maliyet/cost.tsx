'use client';
// Tahmini maliyet (GRP-09): bütün tutarlar aralık ve tahmindir; kesin fiyatı tesis söyler. Harcama defteri ayrıdır.
import type { Schemas } from '@travel/contract';
import { type FormEvent, type ReactNode, useCallback, useState } from 'react';
import { api, type Result } from '../../../../../lib/api';
import { formatKurus, formatRange } from '../../../../../lib/places';
import { currentPoll, may, moneyInput, parseMoney } from '../../../../../lib/trips';
import { Confirm, Failure, fieldsOf, Pending, useAction, useLoad } from '../../../../site/async';
import { Choice, Stepper } from '../../../../site/fields';
import { useTrip } from '../trip-frame';

type Cost = Schemas['CostEstimate'];
type Mode = NonNullable<Cost['allocationMode']>;
const range = (min: number | null, max: number | null): string => (min === null || max === null ? '—' : formatRange({ minKurus: min, maxKurus: max, currency: 'TRY' }));

export function CostPage() {
  const { trip } = useTrip();
  const decided = trip.currentDecisionId !== null;
  const [basis, setBasis] = useState<'live' | 'decision'>('live');
  const [option, setOption] = useState<string | null>(null);
  const polls = useLoad(useCallback(() => api.polls(trip.id), [trip.id]));
  const cost = useLoad(useCallback(() => api.cost(trip.id, basis, option), [trip.id, basis, option]));
  const choices = decided ? [] : (currentPoll(polls.data?.items ?? [], 'plan')?.options ?? []);
  return (
    <div className="st-stack">
      {decided ? (
        <div role="radiogroup" aria-label="Hangi hesap?"><Choice name="hesap" value={basis} options={[['live', 'Güncel'], ['decision', 'Karar günü']]} onChange={setBasis} /></div>
      ) : choices.length > 0 ? (
        <label className="st-field st-narrow"><span className="st-label">Hangi yer için?</span>
          <select value={option ?? cost.data?.planOptionId ?? ''} onChange={(e) => setOption(e.target.value)}>{choices.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
        </label>
      ) : null}
      <Pending of={cost}>{(c) => (
        <div className="st-aside">
          <div className="st-stack">
            <section className="st-card" aria-labelledby="kisi-basi">
              <h2 id="kisi-basi">Kişi başı (tahmini)</h2>
              <p className="st-big">{range(c.perPersonMinKurus, c.perPersonMaxKurus)}</p>
              <dl className="st-facts">
                <div><dt>Gelen</dt><dd>{c.headcountGoing} kişi</dd></div>
                <div><dt>Toplam</dt><dd>{c.total ? formatRange(c.total) : '—'}</dd></div>
                <div><dt>Ortak pay</dt><dd>{range(c.sharedPerPersonMinKurus, c.sharedPerPersonMaxKurus)}</dd></div>
                {c.withMaybe ? <div><dt>“Belki” diyenler de gelirse ({c.withMaybe.headcount} kişi)</dt><dd>{range(c.withMaybe.perPersonMinKurus, c.withMaybe.perPersonMaxKurus)}</dd></div> : null}
              </dl>
              {c.differsFromDecision ? <p className="st-note">Karar gününden bu yana hesap değişti.</p> : null}
              {(c.warnings ?? []).length > 0 ? <ul className="st-notes">{(c.warnings ?? []).map((w) => <li key={w.code} className="st-note st-warning">{w.message}</li>)}</ul> : null}
              <p className="st-small st-muted">{c.notice}</p>
            </section>
            <Breakdown cost={c} />
          </div>
          <aside className="st-stack" aria-label="Hesabı düzenle">
            <ManualItems cost={c} editable={basis === 'live' && may(trip, 'createCostManualItem')} reload={cost.reload} />
            {basis === 'live' && may(trip, 'putCostAllocation') ? <Allocation key={`${c.allocationVersion}-${c.planOptionId}`} cost={c} polls={polls.data?.items ?? []} reload={cost.reload} /> : null}
          </aside>
        </div>
      )}</Pending>
    </div>
  );
}

function Breakdown({ cost }: { cost: Cost }) {
  const parts = cost.components ?? [];
  if (parts.length === 0 && cost.unitAllocation.length === 0) return null;
  return (
    <section className="st-tight" aria-labelledby="dokum">
      <h2 id="dokum">Neyin parası?</h2>
      <ul className="st-list st-divided">
        {parts.map((p, i) => <li key={i} className="st-row st-between"><span>{p.label}{p.freshness === 'stale' ? <span className="st-small st-muted"> · fiyat güncel olmayabilir</span> : null}</span><span>{p.range ? formatRange(p.range) : 'Fiyatı tesisten sor'}</span></li>)}
      </ul>
      {cost.unitAllocation.length > 0 ? <p className="st-small st-muted">Yerleşim: {cost.unitAllocation.map((u) => `${u.count} × ${u.unitName ?? 'ünite'}, ${u.nights} gece`).join('; ')}</p> : null}
    </section>
  );
}

/** Tahmini kalemler (yakıt, market). Harcama defterine kendiliğinden geçmez (GRP-09 AC4). */
function ManualItems({ cost, editable, reload }: { cost: Cost; editable: boolean; reload: () => Promise<void> }) {
  const { trip } = useTrip();
  const { busy, error, run } = useAction(reload);
  const [editing, setEditing] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const remove = async (item: Schemas['ManualItem']) => {
    if ((await run(() => api.deleteCostItem(trip.id, item.id, item.version))).ok) await reload();
  };
  const add = async (body: Schemas['ManualItemInput']) => {
    if (!(await run((key) => api.addCostItem(trip.id, body, key))).ok) return;
    setTurn((n) => n + 1);
    await reload();
  };
  const change = async (item: Schemas['ManualItem'], body: Schemas['ManualItemInput']) => {
    if (!(await run(() => api.updateCostItem(trip.id, item.id, { ...body, participantCount: body.participantCount ?? null, version: item.version }))).ok) return;
    setEditing(null);
    await reload();
  };
  return (
    <section className="st-card" aria-labelledby="kalemler">
      <h2 id="kalemler">Diğer giderler</h2>
      <p className="st-small st-muted">Yakıt, market gibi tahmini tutarlar. Yapılan harcamalar buraya yazılmaz.</p>
      <ul className="st-list st-divided">
        {cost.manualItems.map((m) => (
          <li key={m.id} className="st-tight">
            {editing === m.id ? <ItemForm item={m} busy={busy} onSend={(b) => void change(m, b)}><button type="button" className="st-link" onClick={() => setEditing(null)}>Vazgeç</button></ItemForm> : (
              <>
                <div className="st-row st-between"><span>{m.label}</span><span>{formatKurus(m.amountKurus)}</span></div>
                <p className="st-small st-muted">{m.scope === 'shared' ? 'Herkese bölünür' : `${m.participantCount} kişiye bölünür`}</p>
                {editable ? <div className="st-row"><button type="button" className="st-link" aria-label={`${m.label}: düzenle`} onClick={() => setEditing(m.id)}>Düzenle</button><Confirm label="Sil" name={`${m.label}: sil`} question="Silinsin mi?" yes="Sil" busy={busy} onYes={() => void remove(m)} /></div> : null}
              </>
            )}
          </li>
        ))}
      </ul>
      <Failure text={error} />
      {editable && cost.manualItems.length < 20 ? <details className="st-details"><summary>Gider ekle</summary><ItemForm key={turn} busy={busy} onSend={(b) => void add(b)} /></details> : null}
    </section>
  );
}

function ItemForm({ item, busy, onSend, children }: { item?: Schemas['ManualItem']; busy: boolean; onSend: (body: Schemas['ManualItemInput']) => void; children?: ReactNode }) {
  const [scope, setScope] = useState<'shared' | 'per_participant'>(item?.scope ?? 'shared');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    const amountKurus = parseMoney(form('amount'));
    if (amountKurus === null || amountKurus > 100_000_000) return setError('Tutarı TL olarak yaz, örneğin 1.250,50.');
    setError(null);
    onSend({ label: form('label'), amountKurus, scope, ...(scope === 'per_participant' ? { participantCount: Number(form('count')) } : {}) });
  };
  return (
    <form className="st-tight" onSubmit={submit}>
      <label className="st-field"><span className="st-label">Ne için?</span><input name="label" required maxLength={80} defaultValue={item?.label} /></label>
      <label className="st-field"><span className="st-label">Toplam tutar, TL</span><input name="amount" required inputMode="decimal" autoComplete="off" maxLength={14} defaultValue={item ? moneyInput(item.amountKurus) : undefined} /></label>
      <Choice name={`kime-${item?.id ?? 'yeni'}`} value={scope} options={[['shared', 'Herkese böl'], ['per_participant', 'Bazılarına böl']]} onChange={setScope} />
      {scope === 'per_participant' ? <label className="st-field"><span className="st-label">Kaç kişiye?</span><input name="count" type="number" inputMode="numeric" required min={1} max={30} defaultValue={item?.participantCount ?? undefined} /></label> : null}
      <Failure text={error} />
      <p className="st-row"><button type="submit" className="st-btn st-quiet" disabled={busy}>{item ? 'Kaydet' : 'Ekle'}</button>{children}</p>
    </form>
  );
}

const nightsOf = (trip: Schemas['Trip']): number =>
  trip.dateRange ? Math.min(3, Math.max(1, Math.round((Date.parse(trip.dateRange.end) - Date.parse(trip.dateRange.start)) / 86_400_000))) : 1;

/** Yerleşim ve aktivite katılımı (GRP-09 AC2, AC3). Elle seçimde üniteler tesisin kendi listesinden gelir. */
function Allocation({ cost, polls, reload }: { cost: Cost; polls: Schemas['Poll'][]; reload: () => Promise<void> }) {
  const { trip } = useTrip();
  const { busy, error, run } = useAction(reload);
  const placeId = polls.flatMap((p) => p.options).find((o) => o.id === cost.planOptionId)?.planSnapshot?.placeId ?? null;
  const [mode, setMode] = useState<Mode>(cost.allocationMode ?? 'cheapest');
  const [counts, setCounts] = useState<Record<string, number>>(() => Object.fromEntries(cost.unitAllocation.map((u) => [u.unitId, u.count])));
  const [people, setPeople] = useState<Record<string, number>>(() => Object.fromEntries(cost.activityParticipants.map((a) => [a.experienceId, a.count])));
  const place = useLoad(useCallback(async (): Promise<Result<Schemas['PlaceDetail'] | null>> => (placeId === null ? { ok: true, status: 200, data: null } : api.place(placeId)), [placeId]));
  if (cost.planOptionId === null || cost.planOptionId === undefined || placeId === null) return null;
  const units = place.data?.units ?? [];
  const activities = place.data?.experiences ?? [];
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const nights = cost.unitAllocation[0]?.nights ?? nightsOf(trip);
    const body: Schemas['AllocationInput'] = {
      planOptionId: cost.planOptionId as string, mode, version: cost.allocationVersion ?? 1,
      ...(mode === 'manual' ? { unitAllocation: units.flatMap((u) => { const count = counts[u.id] ?? 0; return count > 0 ? [{ unitId: u.id, count, nights }] : []; }) } : {}),
      activityParticipants: activities.map((a) => ({ experienceId: a.id, count: Math.min(people[a.id] ?? cost.headcountGoing, cost.headcountGoing) })),
    };
    if ((await run(() => api.putAllocation(trip.id, body))).ok) await reload();
  };
  return (
    <section className="st-card" aria-labelledby="yerlesim">
      <h2 id="yerlesim">Yerleşim</h2>
      <form className="st-tight" onSubmit={(e) => void save(e)}>
        <Choice<Mode> name="yerlesim" value={mode} options={[['cheapest', 'En ucuz'], ['fewest_units', 'En az oda'], ['manual', 'Kendim seçeyim']]} onChange={setMode} />
        {mode === 'manual' ? (units.length === 0 ? <p className="st-small st-muted">Bu tesisin oda bilgisi yok.</p> : units.map((u) => <Stepper key={u.id} label={`${u.name} (${u.capacityAdults} kişilik)`} value={counts[u.id] ?? 0} min={0} max={u.count} onChange={(n) => setCounts((c) => ({ ...c, [u.id]: n }))} />)) : null}
        {activities.map((a) => <Stepper key={a.id} label={`${a.name}: kaç kişi katılacak?`} value={Math.min(people[a.id] ?? cost.headcountGoing, cost.headcountGoing)} min={0} max={cost.headcountGoing} onChange={(n) => setPeople((p) => ({ ...p, [a.id]: n }))} />)}
        <Failure text={error} />
        <p><button type="submit" className="st-btn st-quiet" disabled={busy}>Hesabı güncelle</button></p>
      </form>
    </section>
  );
}
