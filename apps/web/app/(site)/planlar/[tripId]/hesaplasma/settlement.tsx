'use client';
// Hesaplaşma (LED-02, LED-03, LED-04, LED-07): net durum, en az gönderimle kapatma önerisi, gönderim işaretleri ve
// siteyi kullanmayan üyenin borç bağlantısı. Para kişilerin kendi bankasından gider.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { type FormEvent, useCallback, useState } from 'react';
import { api } from '../../../../../lib/api';
import { leftToSend, netText, type Transfer, type TransferAct, transferActs } from '../../../../../lib/ledger';
import { formatKurus } from '../../../../../lib/places';
import { formatMoment, isManager, may } from '../../../../../lib/trips';
import { type Action, Confirm, Failure, fieldsOf, Pending, useAction, useLoad } from '../../../../site/async';
import { LinkBox } from '../../../../site/link-box';
import { SendForm, TransferLine } from '../../../../site/transfers';
import { useTrip } from '../trip-frame';

type Settlement = Schemas['Settlement'];

export function SettlementPage() {
  const { trip } = useTrip();
  const settlement = useLoad(useCallback(() => api.settlement(trip.id), [trip.id]));
  return <Pending of={settlement}>{(data) => <View data={data} reload={settlement.reload} />}</Pending>;
}

function View({ data, reload }: { data: Settlement; reload: () => Promise<void> }) {
  const { trip, nameOf } = useTrip();
  const action = useAction(reload);
  const { busy, error, run } = action;
  const me = trip.me.memberId;
  const writable = may(trip, 'createTransfer');
  const mine = data.balances.find((b) => b.memberId === me);
  const empty = data.balances.every((b) => b.paidKurus === 0 && b.owedKurus === 0);

  const send = async (toMemberId: string, amountKurus: number, note: string) => {
    if ((await run((key) => api.markSent(trip.id, { toMemberId, amountKurus, ...(note ? { note } : {}) }, key))).ok) await reload();
  };
  const act = async (t: Transfer, kind: TransferAct) => {
    const by = { confirm: api.confirmTransfer, dispute: api.disputeTransfer, cancel: api.cancelTransfer, 'mark-sent': api.resendTransfer }[kind];
    if ((await run((key) => by(trip.id, t.id, { version: t.version }, key))).ok) await reload();
  };
  if (empty) return <p className="st-muted">Henüz masraf yok. <Link href={`/planlar/${trip.id}/masraflar`}>İlk masrafı ekle</Link>; kimin kime ne göndereceği burada çıkar.</p>;
  return (
    <div className="st-stack">
      <section className="st-tight" aria-labelledby="durumun">
        <h2 id="durumun">{netText(mine?.netKurus ?? 0)}</h2>
        <p className="st-muted">{data.notice}</p>
      </section>
      <Failure text={error} />

      <section className="st-card" aria-labelledby="oneri">
        <h2 id="oneri">Kim kime göndersin?</h2>
        {data.suggestedTransfers.length === 0 ? <p className="st-muted">Gönderilecek bir şey yok.</p> : (
          <ul className="st-list st-divided">
            {data.suggestedTransfers.map((s) => {
              const sent = data.transfers.filter((t) => t.fromMemberId === s.fromMemberId && t.toMemberId === s.toMemberId);
              const left = leftToSend(s.amountKurus, sent);
              const disputed = sent.some((t) => t.status === 'disputed');
              return (
              <li key={`${s.fromMemberId}-${s.toMemberId}`} className="st-tight">
                <div className="st-row">
                  <span className="st-grow">{nameOf(s.fromMemberId)} → {nameOf(s.toMemberId)}</span>
                  <span>{formatKurus(s.amountKurus)}</span>
                </div>
                {s.fromMemberId === me && writable ? (
                  <div className="st-row">
                    {s.payoutInfoAvailable ? <Iban tripId={trip.id} memberId={s.toMemberId} /> : null}
                    <SendForm key={left} to={nameOf(s.toMemberId)} amountKurus={left} disputed={disputed} busy={busy} onSend={(a, n) => void send(s.toMemberId, a, n)} />
                  </div>
                ) : left < s.amountKurus ? <p className="st-small st-muted">{disputed ? 'Alınmadı denildi.' : 'Gönderildi denildi, onay bekliyor.'}</p> : null}
              </li>
              );
            })}
          </ul>
        )}
      </section>

      {data.transfers.length > 0 ? (
        <section className="st-tight" aria-labelledby="gonderimler">
          <h2 id="gonderimler">Gönderimler</h2>
          <ul className="st-list st-divided">
            {data.transfers.map((t) => (
              <TransferLine key={t.id} title={`${nameOf(t.fromMemberId)} → ${nameOf(t.toMemberId)}`} amountKurus={t.amountKurus} status={t.status} note={t.note} updatedAt={t.updatedAt} busy={busy}
                acts={writable ? transferActs(t.status, t.fromMemberId === me ? 'sent' : t.toMemberId === me ? 'received' : null) : []} onAct={(kind) => void act(t, kind)} />
            ))}
          </ul>
        </section>
      ) : null}

      <details className="st-details">
        <summary>Kişi kişi hesap</summary>
        <div className="st-scroll" role="region" aria-label="Kişi kişi hesap" tabIndex={0}>
          <table className="st-table">
            <thead><tr><th scope="col">Kişi</th><th scope="col">Ödediği</th><th scope="col">Payı</th><th scope="col">Gönderdiği</th><th scope="col">Aldığı</th><th scope="col">Sonuç</th></tr></thead>
            <tbody>
              {data.balances.map((b) => (
                <tr key={b.memberId}>
                  <th scope="row">{b.displayName}</th><td>{formatKurus(b.paidKurus)}</td><td>{formatKurus(b.owedKurus)}</td><td>{formatKurus(b.sentKurus)}</td><td>{formatKurus(b.receivedKurus)}</td>
                  <td>{b.netKurus === 0 ? 'Kapalı' : b.netKurus < 0 ? `${formatKurus(-b.netKurus)} borçlu` : `${formatKurus(b.netKurus)} alacaklı`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {writable ? <DebtLinks data={data} action={action} /> : null}
    </div>
  );
}

/** Alacaklının IBAN'ı yalnız borçlusuna, istediğinde gösterilir; her bakış kaydedilir (LED-04 AC2). */
function Iban({ tripId, memberId }: { tripId: string; memberId: string }) {
  const { busy, error, run } = useAction();
  const [iban, setIban] = useState<Schemas['MemberPayoutInfo'] | null>(null);
  const [copied, setCopied] = useState(false);
  const show = async () => {
    const r = await run(() => api.memberIban(tripId, memberId));
    if (r.ok) setIban(r.data);
  };
  if (iban === null) return <><button type="button" className="st-link" disabled={busy} onClick={() => void show()}>IBAN’ı göster</button><Failure text={error} /></>;
  return (
    <span className="st-row">
      <span className="st-iban">{iban.ibanFormatted}</span>
      <button type="button" className="st-link" onClick={() => void navigator.clipboard.writeText(iban.iban).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Kopyalandı' : 'Kopyala'}</button>
    </span>
  );
}

/** Borç bağlantısı (LED-07): organizatör herkes için, diğerleri kendisi ve kendisine borçlu olan için açar. */
function DebtLinks({ data, action }: { data: Settlement; action: Action }) {
  const { trip, members, nameOf } = useTrip();
  const { busy, run } = action;
  const links = useLoad(useCallback(() => api.debtLinks(trip.id), [trip.id]));
  const [made, setMade] = useState<{ url: string; memberId: string } | null>(null);
  const me = trip.me.memberId;
  const debtors = new Set(data.suggestedTransfers.filter((s) => s.toMemberId === me).map((s) => s.fromMemberId));
  const targets = members.filter((m) => isManager(trip.me.role) || m.id === me || debtors.has(m.id));
  const first = targets.find((m) => debtors.has(m.id)) ?? targets.find((m) => m.id !== me) ?? targets[0];

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const memberId = fieldsOf(e.currentTarget)('member');
    const r = await run(() => api.createDebtLink(trip.id, memberId));
    if (!r.ok) return;
    setMade({ url: r.data.url, memberId });
    await links.reload();
  };
  const revoke = async (id: string) => {
    if (!(await run(() => api.revokeDebtLink(trip.id, id))).ok) return;
    setMade(null);
    await links.reload();
  };
  // Özellik kapalıysa liste 404 döner; bölüm hiç görünmez.
  if (links.data === null) return null;
  return (
    <section className="st-card" aria-labelledby="borc-baglantisi">
      <h2 id="borc-baglantisi">Siteye girmeyen biri mi var?</h2>
      <p className="st-muted">Ona yalnız kendi hesabını gösteren bir bağlantı ver. Giriş yapmadan borcunu görür, “Gönderdim” ya da “Aldım” der. Bağlantıyı gören herkes aynısını yapabilir; yalnız ona gönder.</p>
      <form className="st-row" onSubmit={(e) => void create(e)}>
        <label className="st-field st-grow"><span className="st-label">Kimin için?</span>
          <select name="member" defaultValue={first?.id}>{targets.map((m) => <option key={m.id} value={m.id}>{nameOf(m.id)}</option>)}</select>
        </label>
        <button type="submit" className="st-btn" disabled={busy}>Bağlantı oluştur</button>
      </form>
      {made ? (
        <div className="st-tight" role="group" aria-label="Yeni bağlantı">
          <p>{nameOf(made.memberId)} için bağlantı hazır. Bir daha gösterilmez; şimdi kopyala.</p>
          <LinkBox url={made.url} text={`${trip.title}: hesabın burada.`} />
        </div>
      ) : null}
      {links.data.items.length > 0 ? (
        <ul className="st-list st-divided st-small">
          {links.data.items.map((l) => (
            <li key={l.id} className="st-row">
              <span className="st-grow">{nameOf(l.memberId)} · {formatMoment(l.expiresAt)} tarihine kadar · {l.lastUsedAt ? `son açılış ${formatMoment(l.lastUsedAt)}` : 'henüz açılmadı'}</span>
              <Confirm label="Kapat" name={`${nameOf(l.memberId)}: bağlantıyı kapat`} question="Bağlantı çalışmaz olur. Kapatılsın mı?" yes="Kapat" busy={busy} onYes={() => void revoke(l.id)} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
