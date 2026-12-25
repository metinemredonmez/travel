'use client';
// Masraflar (LED-01, LED-05, LED-06): yapılan harcamalar. Payları sunucu hesaplar; ekran yalnız sonucu yazar.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { api } from '../../../../../lib/api';
import { CATEGORY_LABELS, type Expense } from '../../../../../lib/ledger';
import { formatDay, formatKurus } from '../../../../../lib/places';
import { may, mayDelete } from '../../../../../lib/trips';
import { Confirm, Failure, Pending, useAction, useLoad } from '../../../../site/async';
import { useTrip } from '../trip-frame';
import { ExpenseForm } from './expense-form';

type Page = { items: Expense[]; page: Schemas['PageInfo'] };

export function Expenses() {
  const { trip } = useTrip();
  const [deleted, setDeleted] = useState(false);
  // "Daha eskiler" ile gelen sayfalar listenin sonuna eklenir; işlemden sonra liste baştan okunur.
  const [older, setOlder] = useState<Page | null>(null);
  const [turn, setTurn] = useState(0);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const load = useAction();
  const first = useLoad(useCallback(() => api.expenses(trip.id, deleted), [trip.id, deleted]));
  const reload = async () => {
    setOlder(null);
    await first.reload();
  };
  const items = [...(first.data?.items ?? []), ...(older?.items ?? [])];
  const next = (older ?? first.data)?.page.nextCursor ?? null;
  const save = useAction(reload);
  const writable = may(trip, 'createExpense');

  const add = async (body: Schemas['ExpenseInput']) => {
    if (!(await save.run((key) => api.addExpense(trip.id, body, key))).ok) return;
    setTurn((n) => n + 1);
    setAdding(false);
    await reload();
  };
  const change = async (e: Expense, body: Schemas['ExpenseInput']) => {
    if (!(await save.run(() => api.updateExpense(trip.id, e.id, { ...body, version: e.version }))).ok) return;
    setEditing(null);
    await reload();
  };
  const remove = async (e: Expense) => {
    if ((await save.run(() => api.deleteExpense(trip.id, e.id, e.version))).ok) await reload();
  };
  const more = async () => {
    const r = await load.run(() => api.expenses(trip.id, deleted, next ?? undefined));
    if (r.ok) setOlder((o) => ({ items: [...(o?.items ?? []), ...r.data.items], page: r.data.page }));
  };
  const download = async () => {
    const r = await save.run(() => api.exportLedger(trip.id));
    if (r.ok) window.location.assign(r.data.downloadUrl);
  };
  return (
    <div className="st-stack">
      {writable ? adding || (first.data !== null && items.length === 0) ? (
        <section className="st-card" aria-labelledby="masraf-ekle">
          <h2 id="masraf-ekle">Masraf ekle</h2>
          <ExpenseForm key={turn} busy={save.busy} onSend={(b) => void add(b)}>{adding ? <button type="button" className="st-link" onClick={() => setAdding(false)}>Vazgeç</button> : null}</ExpenseForm>
        </section>
      ) : <p><button type="button" className="st-btn" onClick={() => setAdding(true)}>Masraf ekle</button></p> : <p className="st-note">Bu plana artık masraf eklenemez.</p>}
      <Failure text={save.error ?? load.error} />
      <section className="st-tight" aria-labelledby="masraflar">
        <div className="st-row st-between">
          <h2 id="masraflar">Masraflar</h2>
          <Link href={`/planlar/${trip.id}/hesaplasma`}>Kim kime borçlu?</Link>
        </div>
        <Pending of={first}>{() => items.length === 0 ? (
          <p className="st-muted">Henüz masraf yok. İlkini ekle; paylar kendiliğinden hesaplanır.</p>
        ) : (
          <ul className="st-list st-divided">
            {items.map((e) => (
              <li key={e.id} className="st-tight">
                {editing === e.id ? (
                  <ExpenseForm of={e} busy={save.busy} onSend={(b) => void change(e, b)}><button type="button" className="st-link" onClick={() => setEditing(null)}>Vazgeç</button></ExpenseForm>
                ) : <Row expense={e} busy={save.busy} onEdit={() => setEditing(e.id)} onRemove={() => void remove(e)} />}
              </li>
            ))}
          </ul>
        )}</Pending>
        {next !== null ? <p><button type="button" className="st-btn st-quiet" disabled={load.busy} onClick={() => void more()}>Daha eskiler</button></p> : null}
        <div className="st-row">
          <label className="st-check"><input type="checkbox" checked={deleted} onChange={(e) => { setOlder(null); setDeleted(e.target.checked); }} /> Silinenleri de göster</label>
          {may(trip, 'createLedgerExport') ? <button type="button" className="st-link" disabled={save.busy} onClick={() => void download()}>Tablo olarak indir (CSV)</button> : null}
        </div>
      </section>
    </div>
  );
}

function Row({ expense: e, busy, onEdit, onRemove }: { expense: Expense; busy: boolean; onEdit: () => void; onRemove: () => void }) {
  const { trip, nameOf } = useTrip();
  const mine = e.shares.find((s) => s.memberId === trip.me.memberId)?.amountKurus ?? 0;
  const paid = e.payers.length === 1 ? nameOf(e.payers[0]?.memberId) : e.payers.map((p) => `${nameOf(p.memberId)} ${formatKurus(p.amountKurus)}`).join(', ');
  const editable = !e.deletedAt && mayDelete(trip, e.createdByMemberId, 'createExpense');
  return (
    <>
      <div className="st-row">
        <span className={e.deletedAt ? 'st-grow st-done' : 'st-grow'}>{e.description}</span>
        <span>{formatKurus(e.amountKurus)}</span>
      </div>
      <p className="st-small st-muted">{formatDay(e.spentOn)} · {CATEGORY_LABELS[e.category]} · {paid} ödedi · {mine > 0 ? `senin payın ${formatKurus(mine)}` : 'sana pay yok'}</p>
      {e.deletedAt ? <p className="st-small st-muted">Silindi; hesaba katılmıyor.</p> : null}
      {e.possibleDuplicate && !e.deletedAt ? <p className="st-note st-warning">Aynı gün, aynı tutar ve türde başka bir masraf var. İki kez eklenmiş olabilir.</p> : null}
      <div className="st-row st-small">
        <details className="st-details">
          <summary>Paylar ({e.shares.length} kişi)</summary>
          <ul>{e.shares.map((s) => <li key={s.memberId}>{nameOf(s.memberId)}: {formatKurus(s.amountKurus)}{s.weight ? ` (${s.weight} pay)` : ''}</li>)}</ul>
        </details>
        {editable ? <button type="button" className="st-link" aria-label={`${e.description}: düzenle`} onClick={onEdit}>Düzenle</button> : null}
        {editable ? <Confirm label="Sil" name={`${e.description}: sil`} question="Silinsin mi? Borçlar yeniden hesaplanır." yes="Sil" busy={busy} onYes={onRemove} /> : null}
      </div>
    </>
  );
}
