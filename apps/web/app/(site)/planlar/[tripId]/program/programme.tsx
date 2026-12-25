'use client';
// Ortak program (GRP-10): günlere bölünmüş işler. Üye herkesin kaydını düzenler, yalnız kendi eklediğini siler.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { type FormEvent, type ReactNode, useCallback, useState } from 'react';
import { api } from '../../../../../lib/api';
import { formatDay } from '../../../../../lib/places';
import { daysOf, may, mayDelete } from '../../../../../lib/trips';
import { Confirm, Failure, fieldsOf, Pending, useAction, useLoad } from '../../../../site/async';
import { weekday } from '../../../radar/plan-parts';
import { useTrip } from '../trip-frame';

type Item = Schemas['ItineraryItem'];

export function Programme() {
  const { trip, nameOf } = useTrip();
  const list = useLoad(useCallback(() => api.itinerary(trip.id), [trip.id]));
  const { busy, error, run } = useAction(list.reload);
  const [editing, setEditing] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const writable = may(trip, 'createItineraryItem');
  const add = async (body: Schemas['ItineraryCreateInput']) => {
    if (!(await run((key) => api.addItinerary(trip.id, body, key))).ok) return;
    setTurn((n) => n + 1);
    await list.reload();
  };
  const change = async (item: Item, body: Fields) => {
    if (!(await run(() => api.updateItinerary(trip.id, item.id, { ...body, version: item.version }))).ok) return;
    setEditing(null);
    await list.reload();
  };
  const remove = async (item: Item) => {
    if ((await run(() => api.deleteItinerary(trip.id, item.id, item.version))).ok) await list.reload();
  };
  return (
    <Pending of={list}>{({ items }) => {
      const days = [...new Set([...(trip.dateRange ? daysOf(trip.dateRange.start, trip.dateRange.end) : []), ...items.map((i) => i.day)])].sort();
      return (
        <div className="st-stack">
          <Failure text={error} />
          {items.length === 0 ? (
            <div className="st-card st-flat">
              <p>Programda henüz bir şey yok.</p>
              {writable && trip.status === 'decided' ? <p><button type="button" className="st-btn" disabled={busy} onClick={() => void add({ importFromDecision: true })}>Seçilen planın programını getir</button></p> : null}
            </div>
          ) : null}
          {days.filter((d) => items.some((i) => i.day === d)).map((day) => (
            <section key={day} className="st-tight" aria-labelledby={`gun-${day}`}>
              <h2 id={`gun-${day}`}>{formatDay(day)}, {weekday(day)}</h2>
              <ul className="st-list st-divided">
                {items.filter((i) => i.day === day).map((i) => (
                  <li key={i.id} className="st-tight">
                    {editing === i.id ? <ItemForm item={i} days={days} busy={busy} onSend={(b) => void change(i, b)}><button type="button" className="st-link" onClick={() => setEditing(null)}>Vazgeç</button></ItemForm> : (
                      <>
                        <p>{i.startTime ? <span className="st-muted">{i.startTime} · </span> : null}{i.placeId ? <Link href={`/tesisler/${i.placeId}`}>{i.title}</Link> : i.title}</p>
                        {i.note ? <p className="st-small st-pre">{i.note}</p> : null}
                        <div className="st-row st-small st-muted">
                          <span>{[i.responsibleMemberId ? `${nameOf(i.responsibleMemberId)} ilgileniyor` : null, i.source === 'decision_import' ? 'plandan geldi' : null].filter(Boolean).join(' · ')}</span>
                          {writable ? <button type="button" className="st-link" aria-label={`${i.title}: düzenle`} onClick={() => setEditing(i.id)}>Düzenle</button> : null}
                          {mayDelete(trip, i.createdByMemberId) ? <Confirm label="Sil" name={`${i.title}: sil`} question="Silinsin mi?" yes="Sil" busy={busy} onYes={() => void remove(i)} /> : null}
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {writable ? (
            <section className="st-card" aria-labelledby="program-ekle">
              <h2 id="program-ekle">Programa ekle</h2>
              <ItemForm key={turn} days={days} busy={busy} onSend={(b) => void add(b)} />
            </section>
          ) : null}
        </div>
      );
    }}</Pending>
  );
}

interface Fields { day: string; startTime: string | null; title: string; note: string | null; responsibleMemberId: string | null }

function ItemForm({ item, days, busy, onSend, children }: { item?: Item; days: string[]; busy: boolean; onSend: (body: Fields) => void; children?: ReactNode }) {
  const { members } = useTrip();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    const text = (name: string) => form(name);
    onSend({ day: text('day'), startTime: text('time') || null, title: text('title'), note: text('note') || null, responsibleMemberId: text('who') || null });
  };
  return (
    <form className="st-tight" onSubmit={submit}>
      <label className="st-field"><span className="st-label">Ne yapılacak?</span><input name="title" required maxLength={80} defaultValue={item?.title} /></label>
      <div className="st-cols">
        <label className="st-field"><span className="st-label">Gün</span><input name="day" type="date" required defaultValue={item?.day ?? days[0]} /></label>
        <label className="st-field"><span className="st-label">Saat (isteğe bağlı)</span><input name="time" type="time" defaultValue={item?.startTime ?? undefined} /></label>
        <label className="st-field"><span className="st-label">Kim ilgilenecek?</span>
          <select name="who" defaultValue={item?.responsibleMemberId ?? ''}><option value="">Belli değil</option>{members.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</select>
        </label>
      </div>
      <label className="st-field"><span className="st-label">Not (isteğe bağlı)</span><textarea name="note" rows={2} maxLength={500} defaultValue={item?.note ?? undefined} /></label>
      <p className="st-row"><button type="submit" className={item ? 'st-btn st-quiet' : 'st-btn'} disabled={busy}>{item ? 'Kaydet' : 'Ekle'}</button>{children}</p>
    </form>
  );
}
