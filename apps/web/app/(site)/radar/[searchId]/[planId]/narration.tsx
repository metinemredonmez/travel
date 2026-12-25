'use client';
// Yapay zekâ anlatımı (AI-02): yalnız istenince yazılır, etiketlidir ve planın verisi dışına çıkmaz. Kapalıysa ya da
// yarıda kalırsa plan sayfası eksiksiz çalışır (AI-03).
import { useEffect, useRef, useState } from 'react';
import { api, read } from '../../../../../lib/api';
import { type Narration as State, NARRATION_START, readEvents, reduceNarration } from '../../../../../lib/narration';
import { problemText } from '../../../../../lib/problems';

const FAILED = 'Anlatım şu an yazılamadı. Planın bütün bilgileri aşağıda.';

export function Narration({ searchId, planId }: { searchId: string; planId: string }) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const start = async () => {
    setError(null);
    setState(NARRATION_START);
    // Aynı anahtarla yeniden denemede dil modeli ikinci kez çağrılmaz.
    key.current ??= crypto.randomUUID();
    const control = new AbortController();
    abort.current = control;
    const res = await api.narrate({ searchId, planId }, key.current, control.signal);
    if (control.signal.aborted) return;
    if (!res?.ok || !res.body) {
      const r = await read<never>(res);
      setState(null);
      setError(!r.ok && r.problem.code !== 'ai-unavailable' ? problemText(r.problem, r.retryAfter) : FAILED);
      return;
    }
    let current: State = NARRATION_START;
    try {
      for await (const e of readEvents(res.body)) setState((current = reduceNarration(current, e)));
    } catch {
      if (control.signal.aborted) return;
    }
    // Kapanış olayı gelmeden biten akış tamamlanmış sayılmaz.
    if (current.status === 'writing' || current.status === 'failed') {
      setState(null);
      setError(FAILED);
    }
  };

  return (
    <section className="st-card st-flat" aria-labelledby="anlatim">
      <h2 id="anlatim">Planı anlat</h2>
      {state ? (
        <>
          <div aria-live="polite" aria-busy={state.status === 'writing'}>
            {state.sentences.length > 0 ? <p>{state.sentences.join(' ')}</p> : <p className="st-muted">Yazılıyor…</p>}
          </div>
          <p className="st-small st-muted">{state.status === 'template' ? 'Bu metin planın bilgilerinden hazır kalıpla yazıldı.' : 'Bu metni yapay zekâ planın bilgilerinden yazdı; sayılar plandaki kayıtlarla denetlenir.'}</p>
        </>
      ) : (
        <div className="st-row">
          <button type="button" className="st-btn st-quiet" onClick={() => void start()}>{error ? 'Yeniden dene' : 'Bana kısaca anlat'}</button>
          <span className="st-small st-muted">Yapay zekâ yazar.</span>
        </div>
      )}
      {error ? <p role="alert" className="st-error">{error}</p> : null}
    </section>
  );
}
