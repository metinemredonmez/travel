'use client';
// Getirilecekler (GRP-11): herkes işaretler ve üstlenir; siler yalnız ekleyen ya da organizatör.
import type { Schemas } from '@travel/contract';
import { type FormEvent, useCallback, useState } from 'react';
import { api } from '../../../../../lib/api';
import { may, mayDelete } from '../../../../../lib/trips';
import { Confirm, Failure, fieldsOf, Pending, useAction, useLoad } from '../../../../site/async';
import { useTrip } from '../trip-frame';

type Item = Schemas['ChecklistItem'];

export function Checklist() {
  const { trip, members, nameOf } = useTrip();
  const list = useLoad(useCallback(() => api.checklist(trip.id), [trip.id]));
  const { busy, error, run } = useAction(list.reload);
  const [turn, setTurn] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const writable = may(trip, 'createChecklistItem');
  const add = async (body: Schemas['ChecklistCreateInput']) => {
    if (!(await run((key) => api.addChecklist(trip.id, body, key))).ok) return;
    setTurn((n) => n + 1);
    await list.reload();
  };
  const patch = async (item: Item, body: Omit<Schemas['ChecklistPatch'], 'version'>) => {
    if (!(await run(() => api.updateChecklist(trip.id, item.id, { ...body, version: item.version }))).ok) return;
    setEditing(null);
    await list.reload();
  };
  const remove = async (item: Item) => {
    if ((await run(() => api.deleteChecklist(trip.id, item.id, item.version))).ok) await list.reload();
  };
  const fields = (form: HTMLFormElement) => {
    const data = fieldsOf(form);
    return { name: data('name'), quantity: Number(data('quantity')), assigneeMemberId: data('who') || null };
  };
  const submitNew = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); void add(fields(e.currentTarget)); };
  const inputs = (item?: Item) => (
    <div className="st-cols">
      <label className="st-field"><span className="st-label">Ne?</span><input name="name" required maxLength={80} defaultValue={item?.name} /></label>
      <label className="st-field"><span className="st-label">Kaç tane?</span><input name="quantity" type="number" inputMode="numeric" required min={1} max={99} defaultValue={item?.quantity ?? 1} /></label>
      <label className="st-field"><span className="st-label">Kim getirecek?</span>
        <select name="who" defaultValue={item?.assigneeMemberId ?? ''}><option value="">Belli değil</option>{members.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</select>
      </label>
    </div>
  );
  return (
    <Pending of={list}>{({ items }) => (
      <div className="st-stack">
        <Failure text={error} />
        {items.length === 0 ? (
          <div className="st-card st-flat">
            <p>Liste boş. Kim ne getiriyor, buraya yazın.</p>
            {writable ? <p><button type="button" className="st-btn" disabled={busy} onClick={() => void add({ template: 'camping' })}>Kamp listesiyle başla</button></p> : null}
          </div>
        ) : (
          <>
            <p role="status" className="st-muted">{items.filter((i) => i.done).length}/{items.length} hazır · {items.filter((i) => !i.assigneeMemberId).length} tanesini kimse üstlenmedi</p>
            <ul className="st-list st-divided">
              {items.map((i) => (
                <li key={i.id} className="st-tight">
                  {editing === i.id ? (
                    <form className="st-tight" onSubmit={(e) => { e.preventDefault(); void patch(i, fields(e.currentTarget)); }}>
                      {inputs(i)}
                      <p className="st-row"><button type="submit" className="st-btn st-quiet" disabled={busy}>Kaydet</button><button type="button" className="st-link" onClick={() => setEditing(null)}>Vazgeç</button></p>
                    </form>
                  ) : (
                    <div className="st-row">
                      <label className="st-check st-grow"><input type="checkbox" checked={i.done} disabled={!writable || busy} onChange={(e) => void patch(i, { done: e.target.checked })} /><span className={i.done ? 'st-done' : undefined}>{i.quantity > 1 ? `${i.quantity} × ` : ''}{i.name}</span></label>
                      {i.assigneeMemberId ? <span className="st-tag">{nameOf(i.assigneeMemberId)}</span> : writable ? <button type="button" className="st-link" aria-label={`${i.name}: ben getiririm`} disabled={busy} onClick={() => void patch(i, { assigneeMemberId: trip.me.memberId })}>Ben getiririm</button> : <span className="st-muted st-small">Üstlenen yok</span>}
                      {writable ? <button type="button" className="st-link" aria-label={`${i.name}: düzenle`} onClick={() => setEditing(i.id)}>Düzenle</button> : null}
                      {mayDelete(trip, i.createdByMemberId) ? <Confirm label="Sil" name={`${i.name}: sil`} question="Silinsin mi?" yes="Sil" busy={busy} onYes={() => void remove(i)} /> : null}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {writable ? (
          <form key={turn} className="st-card" aria-label="Listeye ekle" onSubmit={submitNew}>
            <h2>Listeye ekle</h2>
            {inputs()}
            <p><button type="submit" className="st-btn st-quiet" disabled={busy}>Ekle</button></p>
          </form>
        ) : null}
      </div>
    )}</Pending>
  );
}
