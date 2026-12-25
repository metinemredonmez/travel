'use client';
// Masraf formu (LED-01, LED-06): tek ya da birden fazla ödeyen; eşit, paya göre ya da tutarla bölüşüm; herkes ya da
// seçilenler. Plandan ayrılmış kişinin eski payı düzenlemede kaybolmaz: listede "Ayrılan üye" olarak kalır.
import type { Schemas } from '@travel/contract';
import { type FormEvent, type ReactNode, useState } from 'react';
import { CATEGORY_LABELS, type Expense, readExpense, SPLIT_LABELS, type SplitType } from '../../../../../lib/ledger';
import { localDay } from '../../../../../lib/radar';
import { moneyInput } from '../../../../../lib/trips';
import { Failure, fieldsOf } from '../../../../site/async';
import { Choice } from '../../../../site/fields';
import { useTrip } from '../trip-frame';

const SPLITS = Object.entries(SPLIT_LABELS) as [SplitType, string][];

export function ExpenseForm({ of, busy, onSend, children }: { of?: Expense; busy: boolean; onSend: (body: Schemas['ExpenseInput']) => void; children?: ReactNode }) {
  const { trip, members, nameOf } = useTrip();
  const [split, setSplit] = useState<SplitType>(of?.splitType ?? 'equal');
  const [inside, setInside] = useState<readonly string[]>(() => of?.shares.map((s) => s.memberId) ?? members.filter((m) => m.rsvp !== 'not_going').map((m) => m.id));
  const [many, setMany] = useState((of?.payers.length ?? 1) > 1);
  const [error, setError] = useState<string | null>(null);
  const people = [...new Set([...members.map((m) => m.id), ...(of ? [...of.shares, ...of.payers].map((s) => s.memberId) : [])])];
  const everyone = members.every((m) => inside.includes(m.id));

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = fieldsOf(e.currentTarget);
    const r = readExpense({
      description: f('description'), amount: f('amount'), category: f('category'), spentOn: f('spentOn'), splitType: split,
      shares: inside.map((id) => ({ memberId: id, value: f(`pay-${id}`) })),
      payers: many ? people.map((id) => ({ memberId: id, value: f(`odeyen-${id}`) })).filter((p) => p.value !== '') : [{ memberId: f('payer'), value: '' }],
    });
    setError(r.ok ? null : r.error);
    if (r.ok) onSend(r.body);
  };
  const shareOf = (id: string) => of?.shares.find((s) => s.memberId === id);
  const startValue = (id: string) => {
    const s = shareOf(id);
    if (split === 'shares') return String(of?.splitType === 'shares' ? (s?.weight ?? 1) : 1);
    return s ? (s.amountKurus === 0 ? '0' : moneyInput(s.amountKurus)) : '';
  };
  return (
    <form className="st-tight" onSubmit={submit}>
      <div className="st-cols">
        <label className="st-field"><span className="st-label">Ne için?</span><input name="description" required maxLength={120} defaultValue={of?.description} /></label>
        <label className="st-field"><span className="st-label">Tutar, TL</span><input name="amount" required inputMode="decimal" autoComplete="off" defaultValue={of ? moneyInput(of.amountKurus) : undefined} /></label>
        <label className="st-field"><span className="st-label">Tür</span>
          <select name="category" required defaultValue={of?.category ?? 'food'}>{Object.entries(CATEGORY_LABELS).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
        </label>
        <label className="st-field"><span className="st-label">Hangi gün?</span><input name="spentOn" type="date" required defaultValue={of?.spentOn ?? localDay(Date.now())} /></label>
      </div>

      <fieldset className="st-tight">
        <legend>Kim ödedi?</legend>
        {many ? (
          <div className="st-cols">
            {people.map((id) => (
              <label key={id} className="st-field"><span className="st-label">{nameOf(id)}, TL</span>
                <input name={`odeyen-${id}`} inputMode="decimal" autoComplete="off" placeholder="Ödemedi" defaultValue={amountOf(of, id)} />
              </label>
            ))}
          </div>
        ) : (
          <select name="payer" aria-label="Ödeyen" required defaultValue={of?.payers[0]?.memberId ?? trip.me.memberId}>{people.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}</select>
        )}
        <label className="st-check"><input type="checkbox" checked={many} onChange={(e) => setMany(e.target.checked)} /> Birden fazla kişi ödedi</label>
      </fieldset>

      <fieldset className="st-tight">
        <legend>Kimler paylaşıyor?</legend>
        <Choice name="splitType" value={split} options={SPLITS} onChange={setSplit} />
        <ul className="st-list">
          {people.map((id) => (
            <li key={id} className="st-row">
              <label className="st-check st-grow"><input type="checkbox" checked={inside.includes(id)} onChange={(e) => setInside((ids) => (e.target.checked ? [...ids, id] : ids.filter((x) => x !== id)))} /> {nameOf(id)}</label>
              {split !== 'equal' && inside.includes(id) ? (
                <input key={split} name={`pay-${id}`} className="st-amount" aria-label={split === 'shares' ? `${nameOf(id)}: pay` : `${nameOf(id)}: tutar, TL`} inputMode={split === 'shares' ? 'numeric' : 'decimal'} autoComplete="off" defaultValue={startValue(id)} />
              ) : null}
            </li>
          ))}
        </ul>
        <p className="st-row st-small">
          <button type="button" className="st-link" onClick={() => setInside(everyone ? [] : people)}>{everyone ? 'Hiçbirini seçme' : 'Herkesi seç'}</button>
          {split === 'shares' ? <span className="st-muted">Çift için 2, çocuk için 1 gibi. Tutar paylara göre bölünür.</span> : null}
        </p>
      </fieldset>
      <Failure text={error} />
      <p className="st-row"><button type="submit" className={of ? 'st-btn st-quiet' : 'st-btn'} disabled={busy}>{of ? 'Kaydet' : 'Ekle'}</button>{children}</p>
    </form>
  );
}

function amountOf(of: Expense | undefined, id: string): string | undefined {
  const p = of?.payers.find((x) => x.memberId === id);
  return p ? moneyInput(p.amountKurus) : undefined;
}
