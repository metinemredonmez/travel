'use client';
// Oyların kısa özeti (AI-04). AI metni önce taslaktır; organizatör onaylarsa bütün grup görür, geri de alınabilir.
import type { Schemas } from '@travel/contract';
import { useCallback, useState } from 'react';
import { api } from '../../../../../lib/api';
import { AI_STATUS_LABELS, formatMoment, may } from '../../../../../lib/trips';
import { Failure, useAction, useLoad } from '../../../../site/async';
import { useTrip } from '../trip-frame';

export function Summary() {
  const { trip, nameOf } = useTrip();
  const { data, reload } = useLoad(useCallback(() => api.aiActions(trip.id), [trip.id]));
  const { busy, error, run } = useAction(reload);
  const [made, setMade] = useState<Schemas['DecisionSummary'] | null>(null);
  const manager = may(trip, 'approveTripAiAction');
  const actions = (data?.items ?? []).filter((a) => a.feature === 'decision_summary');
  const published = actions.find((a) => a.status === 'published') ?? null;
  const draft = manager ? (actions.find((a) => a.status === 'draft') ?? null) : null;
  const create = async () => {
    const r = await run(() => api.summarize(trip.id));
    if (!r.ok) return;
    setMade(r.data);
    await reload();
  };
  const act = async (go: typeof api.approveAi, a: Schemas['AiAction']) => {
    if ((await run(() => go(trip.id, a.id, a.version))).ok) { setMade(null); await reload(); }
  };
  const shown = made && made.actionId !== published?.id && made.actionId !== draft?.id ? made : null;
  return (
    <section className="st-card" aria-labelledby="ozet">
      <h2 id="ozet">Oyların özeti</h2>
      {published ? (
        <div className="st-tight">
          <p className="st-pre">{published.text}</p>
          <p className="st-small st-muted">Yapay zekâ yazdı · {nameOf(published.approvedByMemberId)} yayımladı{published.approvedAt ? `, ${formatMoment(published.approvedAt)}` : ''}</p>
          {manager ? <p><button type="button" className="st-link" disabled={busy} onClick={() => void act(api.undoAi, published)}>Yayından kaldır</button></p> : null}
        </div>
      ) : null}
      {draft ? (
        <div className="st-note st-tight">
          <p className="st-pre">{draft.text}</p>
          <p className="st-small">Yapay zekâ yazdı · taslak, yalnız organizatörler görüyor</p>
          <p className="st-row">
            <button type="button" className="st-btn" disabled={busy} onClick={() => void act(api.approveAi, draft)}>Grupla paylaş</button>
            <button type="button" className="st-link" disabled={busy} onClick={() => void act(api.undoAi, draft)}>Taslağı sil</button>
          </p>
        </div>
      ) : null}
      {shown ? <div className="st-tight" role="status"><p className="st-pre">{shown.text}</p><p className="st-small st-muted">{shown.source === 'ai' ? 'Yapay zekâ yazdı.' : 'Oy sayılarından otomatik yazıldı.'}</p></div> : null}
      <Failure text={error} />
      <p><button type="button" className="st-btn st-quiet" disabled={busy} onClick={() => void create()}>{busy ? 'Yazılıyor…' : published || draft || shown ? 'Yeniden özetle' : 'Özetle'}</button></p>
      {actions.length > 0 ? (
        <details className="st-details st-small">
          <summary>Yapay zekânın bu planda yaptıkları ({actions.length})</summary>
          <ul className="st-list st-divided">
            {actions.map((a) => (
              <li key={a.id}>
                {formatMoment(a.createdAt)} · {nameOf(a.requestedByMemberId)} oy özeti istedi · {AI_STATUS_LABELS[a.status]}
                {a.withdrawnAt ? ` (${nameOf(a.withdrawnByMemberId)}, ${formatMoment(a.withdrawnAt)})` : ''}
                <br /><span className="st-muted">Gönderilen bilgi: {a.inputSummary}</span>
              </li>
            ))}
          </ul>
          <p className="st-muted">Yapay zekâ yalnız istenince yazar; plan ayarlarından kapatılabilir.</p>
        </details>
      ) : null}
    </section>
  );
}
