'use client';
// Oylama (GRP-06, GRP-07): tarihte her seçeneğe yanıt, yerde ilk üç tercih. Sıra ve puan sunucudan gelir.
import Link from 'next/link';
import { type FormEvent, useCallback, useState } from 'react';
import { api } from '../../../../../lib/api';
import { formatRange } from '../../../../../lib/places';
import { hours, localDay } from '../../../../../lib/radar';
import {
  BACKUP_LABELS, currentPoll, type DateVote, formatMoment, isLeading, localToIso, may, type Poll, type PollOption, toggleRank, VOTE_LABELS,
} from '../../../../../lib/trips';
import { Confirm, Failure, fieldsOf, Pending, useAction, useLoad } from '../../../../site/async';
import { Choice } from '../../../../site/fields';
import { useTrip } from '../trip-frame';
import { GroupSearch } from './group-search';

export function Polls() {
  const { trip, refresh } = useTrip();
  const polls = useLoad(useCallback(() => api.polls(trip.id), [trip.id]));
  const changed = async () => { await Promise.all([polls.reload(), refresh()]); };
  return (
    <Pending of={polls}>{({ items }) => {
      const dates = currentPoll(items, 'date');
      const plans = currentPoll(items, 'plan');
      return (
        <div className="st-stack">
          {trip.status === 'draft' ? <p className="st-note">Oy verme, ilk davet bağlantısı oluşturulunca başlar. Seçenekleri şimdiden ekleyebilirsin. <Link href={`/planlar/${trip.id}/uyeler`}>Davet et</Link></p> : null}
          <PollSection key={dates?.id ?? 'date'} type="date" poll={dates} onChange={changed} />
          <PollSection key={plans?.id ?? 'plan'} type="plan" poll={plans} onChange={changed} />
          {may(trip, 'runGroupRadar') ? <GroupSearch dates={dates} plans={plans} onChange={changed} /> : null}
        </div>
      );
    }}</Pending>
  );
}

const TITLES = { date: 'Hangi tarih?', plan: 'Nereye?' } as const;

function PollSection({ type, poll, onChange }: { type: Poll['type']; poll: Poll | null; onChange: () => Promise<void> }) {
  const { trip } = useTrip();
  const open = poll?.status === 'open';
  return (
    <section className="st-card" aria-labelledby={`oylama-${type}`}>
      <div className="st-row st-between">
        <h2 id={`oylama-${type}`}>{TITLES[type]}</h2>
        {poll ? <span className="st-small st-muted">{open ? (poll.closesAt ? `${formatMoment(poll.closesAt)} tarihine kadar açık` : 'Açık') : 'Kapandı'}{poll.anonymous ? ' · oylar gizli' : ''}</span> : null}
      </div>
      {poll?.backup ? <p className="st-note st-warning">B planı oylaması: {BACKUP_LABELS[poll.backup.reason]}. Tarih aynı kalıyor.</p> : null}
      {poll === null ? <p className="st-muted">{type === 'date' ? 'Henüz tarih önerilmedi.' : 'Henüz yer önerilmedi. Aşağıdan gruba uyan yerleri ara ya da bir tesisin sayfasında “Grupla planla”ya bas.'}</p> : (
        type === 'date' ? <DateBallot key={poll.version} poll={poll} onChange={onChange} /> : <PlanBallot key={poll.version} poll={poll} onChange={onChange} />
      )}
      {type === 'date' && (poll === null || !open ? may(trip, 'createPoll') : may(trip, 'addPollOption') && poll.options.length < 10) ? <AddDate poll={open ? poll : null} again={poll !== null && !open} onChange={onChange} /> : null}
      {open && may(trip, 'updatePoll') ? <ManagePoll poll={poll} onChange={onChange} /> : null}
    </section>
  );
}

function Voters({ poll, option, text }: { poll: Poll; option: PollOption; text: (b: NonNullable<Poll['ballots']>[number]) => string }) {
  const { nameOf } = useTrip();
  const ballots = poll.ballots?.filter((b) => b.optionId === option.id) ?? [];
  if (ballots.length === 0) return null;
  return (
    <details className="st-details st-small">
      <summary>Kim ne dedi?</summary>
      <ul>{ballots.map((b) => <li key={b.memberId}>{nameOf(b.memberId)}: {text(b)}</li>)}</ul>
    </details>
  );
}

function DateBallot({ poll, onChange }: { poll: Poll; onChange: () => Promise<void> }) {
  const { trip } = useTrip();
  const { busy, error, run } = useAction(onChange);
  const [votes, setVotes] = useState<Record<string, DateVote>>(() => Object.fromEntries(poll.myBallots.flatMap((b) => (b.value ? [[b.optionId, b.value]] : []))));
  const votable = poll.status === 'open' && may(trip, 'putMyVotes');
  const missing = poll.options.filter((o) => !votes[o.id]).length;
  const send = async (withdraw: boolean) => {
    const body = { votes: withdraw ? [] : poll.options.flatMap((o) => { const value = votes[o.id]; return value ? [{ optionId: o.id, value }] : []; }) };
    if ((await run(() => api.vote(trip.id, poll.id, body))).ok) await onChange();
  };
  return (
    <form className="st-tight" onSubmit={(e) => { e.preventDefault(); void send(false); }}>
      <ul className="st-list st-divided">
        {poll.options.map((o) => {
          const r = poll.results.find((x) => x.optionId === o.id) ?? null;
          return (
            <li key={o.id} className="st-tight">
              <div className="st-row"><h3>{o.label}</h3>{isLeading(r) ? <span className="st-tag">Önde</span> : null}</div>
              {votable ? (
                <div role="radiogroup" aria-label={o.label}>
                  <Choice<DateVote> name={`oy-${o.id}`} value={votes[o.id] ?? null} disabled={busy} options={[['yes', VOTE_LABELS.yes], ['maybe', VOTE_LABELS.maybe], ['no', VOTE_LABELS.no]]} onChange={(v) => setVotes((s) => ({ ...s, [o.id]: v }))} />
                </div>
              ) : null}
              <p className="st-small st-muted">{r?.yes ?? 0} uygun · {r?.maybe ?? 0} olabilir · {r?.no ?? 0} uygun değil</p>
              <Voters poll={poll} option={o} text={(b) => (b.value ? VOTE_LABELS[b.value] : '')} />
            </li>
          );
        })}
      </ul>
      <Failure text={error} />
      {votable && poll.options.length > 0 ? (
        <p className="st-row">
          <button type="submit" className="st-btn" disabled={busy || missing > 0}>{poll.myBallots.length > 0 ? 'Oyumu güncelle' : 'Oyumu ver'}</button>
          {poll.myBallots.length > 0 ? <button type="button" className="st-link" disabled={busy} onClick={() => void send(true)}>Oyumu geri çek</button> : null}
          {missing > 0 ? <span className="st-small st-muted">{poll.myBallots.length > 0 ? 'Yeni seçeneğe de yanıt ver.' : 'Her tarihe bir yanıt ver.'}</span> : null}
        </p>
      ) : null}
    </form>
  );
}

function PlanBallot({ poll, onChange }: { poll: Poll; onChange: () => Promise<void> }) {
  const { trip } = useTrip();
  const { busy, error, run } = useAction(onChange);
  const [ranks, setRanks] = useState<Record<string, number>>(() => Object.fromEntries(poll.myBallots.flatMap((b) => (b.rank ? [[b.optionId, b.rank]] : []))));
  const votable = poll.status === 'open' && may(trip, 'putMyVotes');
  const top = Math.min(3, poll.options.length);
  const send = async (rankings: { optionId: string; rank: number }[]) => {
    if ((await run(() => api.vote(trip.id, poll.id, { rankings }))).ok) await onChange();
  };
  return (
    <form className="st-tight" onSubmit={(e) => { e.preventDefault(); void send(Object.entries(ranks).map(([optionId, rank]) => ({ optionId, rank }))); }}>
      {votable && poll.options.length > 1 ? <p className="st-small st-muted">En çok {top} yeri tercih sırana koy; 1 en çok istediğin.</p> : null}
      <ul className="st-list st-divided">
        {poll.options.map((o) => {
          const r = poll.results.find((x) => x.optionId === o.id) ?? null;
          return (
            <li key={o.id} className="st-tight">
              <div className="st-row">
                <h3>{o.planSnapshot ? <Link href={`/tesisler/${o.planSnapshot.placeId}`}>{o.label}</Link> : o.label}</h3>
                {isLeading(r) ? <span className="st-tag">Önde</span> : null}
                {o.infoChanged ? <span className="st-tag">Bilgiler değişti</span> : null}
              </div>
              <SnapshotFacts snapshot={o.planSnapshot ?? null} />
              {o.warnings.length > 0 ? <ul className="st-notes">{o.warnings.map((w, i) => <li key={i} className="st-note st-warning">{w.message}</li>)}</ul> : null}
              {votable ? (
                <div className="st-row" role="group" aria-label={`${o.label}: tercih sıram`}>
                  {Array.from({ length: top }, (_, i) => i + 1).map((n) => (
                    <button key={n} type="button" className={ranks[o.id] === n ? 'st-chip st-on' : 'st-chip'} aria-pressed={ranks[o.id] === n} disabled={busy} onClick={() => setRanks((s) => toggleRank(s, o.id, n))}>{n}. tercih</button>
                  ))}
                </div>
              ) : null}
              <p className="st-small st-muted">{r?.points ?? 0} puan · {r?.firstChoices ?? 0} kişinin ilk tercihi</p>
              <Voters poll={poll} option={o} text={(b) => `${b.rank}. tercih`} />
            </li>
          );
        })}
      </ul>
      <Failure text={error} />
      {votable && poll.options.length > 0 ? (
        <p className="st-row">
          <button type="submit" className="st-btn" disabled={busy || Object.keys(ranks).length === 0}>{poll.myBallots.length > 0 ? 'Oyumu güncelle' : 'Oyumu ver'}</button>
          {poll.myBallots.length > 0 ? <button type="button" className="st-link" disabled={busy} onClick={() => void send([])}>Oyumu geri çek</button> : null}
        </p>
      ) : null}
    </form>
  );
}

export function SnapshotFacts({ snapshot: s }: { snapshot: PollOption['planSnapshot'] }) {
  if (!s) return null;
  const day = s.weather?.days[0];
  return (
    <>
      <dl className="st-facts st-small">
        {s.districtName ? <div><dt>Yer</dt><dd>{s.districtName}</dd></div> : null}
        <div><dt>Kişi başı (tahmini)</dt><dd>{s.perPerson ? formatRange(s.perPerson) : 'Fiyatı tesisten sor'}</dd></div>
        {s.longestDriveMinutes === null || s.longestDriveMinutes === undefined ? null : <div><dt>En uzun yol</dt><dd>{hours(s.longestDriveMinutes)}</dd></div>}
        {day ? <div><dt>Hava</dt><dd>{Math.round(day.tempMinC)}–{Math.round(day.tempMaxC)}°, yağış %{day.precipProbabilityPct}</dd></div> : null}
      </dl>
      {s.noLongerListed ? <p className="st-note st-warning">Bu tesis artık listelenmiyor.</p> : null}
    </>
  );
}

function AddDate({ poll, again, onChange }: { poll: Poll | null; again: boolean; onChange: () => Promise<void> }) {
  const { trip } = useTrip();
  const { busy, error, setError, run } = useAction(onChange);
  const [start, setStart] = useState('');
  const today = localDay(Date.now());
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = fieldsOf(form);
    const option = { startDate: data('start'), endDate: data('end') };
    if (option.endDate < option.startDate) return setError('Dönüş günü gidişten önce olamaz.');
    const closes = data('closes');
    const r = poll
      ? await run(() => api.addOption(trip.id, poll.id, option))
      : await run(() => api.createPoll(trip.id, { type: 'date', options: [option], anonymous: data('anonymous') === 'on', ...(closes ? { closesAt: localToIso(closes) } : {}) }));
    if (!r.ok) return;
    form.reset();
    setStart('');
    await onChange();
  };
  return (
    <details className="st-details" open={!again && (poll === null || poll.options.length === 0)}>
      <summary>{poll ? 'Tarih ekle' : again ? 'Yeniden tarih oyla' : 'Tarih öner'}</summary>
      <form className="st-tight" onSubmit={(e) => void add(e)}>
        <div className="st-cols">
          <label className="st-field"><span className="st-label">Gidiş</span><input name="start" type="date" required min={today} value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="st-field"><span className="st-label">Dönüş</span><input name="end" type="date" required min={start || today} /></label>
        </div>
        {poll ? null : <PollOptions />}
        <Failure text={error} />
        <p><button type="submit" className="st-btn st-quiet" disabled={busy}>{poll ? 'Ekle' : 'Oylamayı aç'}</button></p>
      </form>
    </details>
  );
}

/** Oylama açılırken: gizli oy sonradan değişmez, son tarih değişir. */
export function PollOptions() {
  const { trip } = useTrip();
  return (
    <div className="st-cols">
      <label className="st-field"><span className="st-label">Son oy zamanı (isteğe bağlı)</span><input name="closes" type="datetime-local" /></label>
      <label className="st-check"><input name="anonymous" type="checkbox" defaultChecked={trip.settings.anonymousVotes} /> Kimin ne oy verdiği görünmesin</label>
    </div>
  );
}

function ManagePoll({ poll, onChange }: { poll: Poll; onChange: () => Promise<void> }) {
  const { trip } = useTrip();
  const { busy, error, run } = useAction(onChange);
  const patch = async (body: { status: 'closed' } | { closesAt: string | null }) => {
    if ((await run(() => api.updatePoll(trip.id, poll.id, { ...body, version: poll.version }))).ok) await onChange();
  };
  const move = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void patch({ closesAt: localToIso(fieldsOf(e.currentTarget)('closes')) });
  };
  return (
    <details className="st-details">
      <summary>Oylamayı yönet</summary>
      <div className="st-tight">
        <form className="st-row" onSubmit={move}>
          <label className="st-field"><span className="st-label">Son oy zamanı</span><input name="closes" type="datetime-local" /></label>
          <button type="submit" className="st-btn st-quiet" disabled={busy}>{poll.closesAt ? 'Değiştir' : 'Kaydet'}</button>
        </form>
        <p className="st-small st-muted">Boş bırakıp kaydedersen oylama sen kapatana kadar açık kalır.</p>
        <Failure text={error} />
        <div><Confirm label="Oylamayı kapat" question="Oylama kapansın mı? Kapanan oylama yeniden açılmaz." yes="Kapat" busy={busy} onYes={() => void patch({ status: 'closed' })} /></div>
      </div>
    </details>
  );
}
