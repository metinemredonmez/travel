'use client';
// Bağlantının sahibi yalnız kendi hesabını görür ve işaretler (LED-07 AC2, AC3). Geçersiz, süresi dolmuş ve kapatılmış
// bağlantı aynı sayfayı alır.
import type { Schemas } from '@travel/contract';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { leftToSend, linkToken, netText, type TransferAct, transferActs } from '../../../lib/ledger';
import { formatKurus } from '../../../lib/places';
import { tripProblem, formatMoment } from '../../../lib/trips';
import { Failure, useAction } from '../../site/async';
import { SendForm, TransferLine } from '../../site/transfers';

type View = Schemas['SettlementLinkView'];
type State = { kind: 'loading' } | { kind: 'gone' } | { kind: 'failed'; text: string } | { kind: 'ready'; token: string; view: View };

export function Debt() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const load = useCallback(async () => {
    const token = linkToken(window.location.hash);
    if (token === null) return setState({ kind: 'gone' });
    const r = await api.viewDebt(token);
    if (r.ok) setState({ kind: 'ready', token, view: r.data });
    else setState(r.status === 404 || r.status === 422 ? { kind: 'gone' } : { kind: 'failed', text: tripProblem(r.problem, r.retryAfter) });
  }, []);
  useEffect(() => {
    void load();
    const changed = () => void load();
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, [load]);
  if (state.kind === 'loading') return <p role="status" className="st-muted">Yükleniyor…</p>;
  if (state.kind === 'ready') return <Account token={state.token} view={state.view} reload={load} />;
  return (
    <div className="st-stack st-narrow">
      <h1>{state.kind === 'gone' ? 'Bu bağlantı geçerli değil' : 'Hesabın yüklenemedi'}</h1>
      {state.kind === 'gone' ? <p>Süresi dolmuş, kapatılmış ya da eksik kopyalanmış olabilir. Sana gönderenden yenisini iste.</p> : (
        <><Failure text={state.text} /><p><button type="button" className="st-btn" onClick={() => void load()}>Yeniden dene</button></p></>
      )}
    </div>
  );
}

function Account({ token, view, reload }: { token: string; view: View; reload: () => Promise<void> }) {
  const { busy, error, run } = useAction(reload);
  const send = async (toMemberId: string, amountKurus: number, note: string) => {
    if ((await run((key) => api.sendFromDebt({ token, toMemberId, amountKurus, ...(note ? { note } : {}) }, key))).ok) await reload();
  };
  const act = async (t: View['transfers'][number], action: TransferAct) => {
    if ((await run((key) => api.actOnDebt(t.id, { token, action, version: t.version }, key))).ok) await reload();
  };
  return (
    <div className="st-stack st-narrow">
      <div className="st-tight">
        <p className="st-muted">{view.tripTitle} · {view.memberName}</p>
        <h1>{netText(view.netKurus)}</h1>
        <p className="st-muted">{view.notice}</p>
      </div>
      <Failure text={error} />
      {view.canAct ? null : <p className="st-note">Plan kapandığı için bu sayfada artık işaretleme yapılamaz.</p>}
      {view.toSend.length > 0 ? (
        <section className="st-card" aria-labelledby="gonder">
          <h2 id="gonder">Göndereceklerin</h2>
          <ul className="st-list st-divided">
            {view.toSend.map((p) => {
              const sent = view.transfers.filter((t) => t.direction === 'sent' && t.otherMemberId === p.memberId);
              const left = leftToSend(p.amountKurus, sent);
              return (
              <li key={p.memberId} className="st-tight">
                <div className="st-row"><span className="st-grow">{p.displayName}</span><span>{formatKurus(p.amountKurus)}</span></div>
                {view.canAct ? <div className="st-row"><SendForm key={left} to={p.displayName} amountKurus={left} disputed={sent.some((t) => t.status === 'disputed')} busy={busy} onSend={(a, n) => void send(p.memberId, a, n)} /></div> : null}
              </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {view.toReceive.length > 0 ? (
        <section className="st-card" aria-labelledby="alacak">
          <h2 id="alacak">Alacakların</h2>
          <ul className="st-list">{view.toReceive.map((p) => <li key={p.memberId} className="st-row"><span className="st-grow">{p.displayName}</span><span>{formatKurus(p.amountKurus)}</span></li>)}</ul>
        </section>
      ) : null}
      {view.transfers.length > 0 ? (
        <section className="st-tight" aria-labelledby="gonderimler">
          <h2 id="gonderimler">Gönderimler</h2>
          <ul className="st-list st-divided">
            {view.transfers.map((t) => (
              <TransferLine key={t.id} title={t.direction === 'sent' ? `${t.otherName} kişisine gönderdin` : `${t.otherName} sana gönderdi`} amountKurus={t.amountKurus} status={t.status} note={t.note} updatedAt={t.updatedAt} busy={busy}
                acts={view.canAct ? transferActs(t.status, t.direction).filter((a) => a !== 'confirm' || !t.confirmBlocked) : []} onAct={(kind) => void act(t, kind)}>
                {t.confirmBlocked && t.status === 'marked_sent' ? <p className="st-small st-muted">Bu bağlantıyı gönderen kişi aynı zamanda parayı gönderen. “Aldım” demek için plana katıl.</p> : null}
              </TransferLine>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="st-small st-muted">Bu sayfa {formatMoment(view.expiresAt)} tarihine kadar açılır ve yalnız senin hesabını gösterir. Bağlantıyı başkasına gönderme: gören kişi senin adına işaretleyebilir.</p>
    </div>
  );
}
