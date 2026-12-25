'use client';
// Hesaplaşmanın ortak parçaları (LED-02, LED-03): öneri satırındaki "Gönderdim" formu ve gönderim kaydı. Planın içinde ve
// borç bağlantısında aynıdır. Platform para aktarmaz; burada yalnız kişilerin söylediği işaretlenir.
import { type FormEvent, type ReactNode, useState } from 'react';
import { TRANSFER_ACTS, TRANSFER_LABELS, type TransferAct, type TransferStatus } from '../../lib/ledger';
import { formatKurus } from '../../lib/places';
import { formatMoment, moneyInput, parseMoney } from '../../lib/trips';
import { Confirm, Failure, fieldsOf } from './async';

/** Tutar öneriden gelir; bir kısmını gönderen değiştirebilir. `amountKurus` 0 ise hepsi gönderilmiş, onay beklenir. */
export function SendForm({ to, amountKurus, disputed, busy, onSend }: { to: string; amountKurus: number; disputed: boolean; busy: boolean; onSend: (amountKurus: number, note: string) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (amountKurus === 0) return <span className="st-small st-muted">{disputed ? `${to} “Almadım” dedi. Aşağıdaki gönderimden yeniden işaretle ya da geri al.` : `Gönderdin; ${to} “Aldım” deyince kapanır.`}</span>;
  if (!open) return <button type="button" className="st-btn st-quiet" aria-label={`${to}: gönderdim`} onClick={() => setOpen(true)}>Gönderdim</button>;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = fieldsOf(e.currentTarget);
    const amount = parseMoney(f('amount'));
    setError(amount === null ? 'Tutarı 1.250,50 biçiminde yaz.' : null);
    if (amount !== null) onSend(amount, f('note'));
  };
  return (
    <form className="st-tight st-full" onSubmit={submit}>
      <div className="st-cols">
        <label className="st-field"><span className="st-label">Gönderdiğin tutar, TL</span><input name="amount" required autoFocus inputMode="decimal" autoComplete="off" defaultValue={moneyInput(amountKurus)} /></label>
        <label className="st-field"><span className="st-label">Not (isteğe bağlı)</span><input name="note" maxLength={200} autoComplete="off" /></label>
      </div>
      <Failure text={error} />
      <p className="st-row"><button type="submit" className="st-btn" disabled={busy}>Gönderdim, işaretle</button><button type="button" className="st-link" onClick={() => setOpen(false)}>Vazgeç</button></p>
    </form>
  );
}

const QUESTIONS: Record<TransferAct, string | null> = {
  confirm: 'Para hesabına geçti mi? Bu geri alınamaz.', dispute: 'Para gelmedi mi? Gönderene bildirilir.', cancel: 'Gönderdim işareti geri alınsın mı?', 'mark-sent': null,
};

export function TransferLine({ title, amountKurus, status, note, updatedAt, acts, busy, onAct, children }: {
  title: string; amountKurus: number; status: TransferStatus; note: string | null | undefined; updatedAt: string; acts: TransferAct[]; busy: boolean;
  onAct: (act: TransferAct) => void; children?: ReactNode;
}) {
  return (
    <li className="st-tight">
      <div className="st-row"><span className="st-grow">{title}</span><span>{formatKurus(amountKurus)}</span></div>
      <p className="st-small st-muted">{TRANSFER_LABELS[status]} · {formatMoment(updatedAt)}{note ? ` · “${note}”` : ''}</p>
      {children}
      {acts.length > 0 ? (
        <div className="st-row">
          {acts.map((act) => {
            const question = QUESTIONS[act];
            return question === null
              ? <button key={act} type="button" className="st-btn st-quiet" disabled={busy} onClick={() => onAct(act)}>{TRANSFER_ACTS[act]}</button>
              : <Confirm key={act} label={TRANSFER_ACTS[act]} name={`${title}: ${TRANSFER_ACTS[act]}`} question={question} yes={`Evet, ${TRANSFER_ACTS[act].toLocaleLowerCase('tr-TR')}`} busy={busy} button={act !== 'cancel'} onYes={() => onAct(act)} />;
          })}
        </div>
      ) : null}
    </li>
  );
}
