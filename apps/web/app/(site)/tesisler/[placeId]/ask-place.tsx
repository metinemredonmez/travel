'use client';
// Tesise dair soru (AI-06, G-22): yanıt yalnız kayıttan, kuralla gelir; kayıtta yoksa "yok" değil "bilmiyoruz" denir.
import type { Schemas } from '@travel/contract';
import { type FormEvent, useState } from 'react';
import { api } from '../../../../lib/api';
import { formatDate } from '../../../../lib/places';
import { problemText } from '../../../../lib/problems';

const EXAMPLES = ['Köpek kabul ediyor mu?', 'Kahvaltı var mı?', 'Otopark var mı?', 'İptal kuralı nedir?'];
const SOURCES: Record<NonNullable<Schemas['PlaceAnswer']['source']>, string> = {
  place_record: 'doğrulanmış tesis bilgisi', price_observation: 'fiyat gözlemi', license_registry: 'Bakanlık belge kaydı',
};

export function AskPlace({ placeId }: { placeId: string }) {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<Schemas['PlaceAnswers'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = async (text: string) => {
    setQuestion(text);
    setBusy(true);
    const r = await api.askPlace(placeId, text);
    setBusy(false);
    setError(r.ok ? null : problemText(r.problem, r.retryAfter));
    setResult(r.ok ? r.data : null);
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (question.trim().length >= 3) void ask(question.trim());
  };
  const chips = result ? result.suggestions.map((s) => s.label) : EXAMPLES;
  return (
    <div className="st-tight">
      <form className="st-row" onSubmit={submit}>
        <input className="st-grow" aria-label="Sorun" value={question} onChange={(e) => setQuestion(e.target.value)} minLength={3} maxLength={300} required placeholder="Ör. Çocuklu aileye uygun mu?" />
        <button type="submit" className="st-btn st-quiet" disabled={busy}>Sor</button>
      </form>
      <div role="status" className="st-tight">
        {busy ? <p className="st-muted">Bakıyoruz…</p> : null}
        {result && !busy ? (
          <>
            {result.answers.length === 0 ? <p>Bu soruya kayıtlarımızdan yanıt veremiyoruz. Tesise sor ya da aşağıdaki konulardan birini seç.</p> : (
              <ul className="st-list">
                {result.answers.map((a) => (
                  <li key={a.topic} className="st-note">
                    <strong>{a.label}:</strong> {a.text}
                    {a.source ? <><br /><span className="st-small">Kaynak: {SOURCES[a.source]}{a.verifiedAt ? `, ${formatDate(a.verifiedAt)}` : ''}</span></> : null}
                  </li>
                ))}
              </ul>
            )}
            <p className="st-small st-muted">{result.note}</p>
          </>
        ) : null}
      </div>
      {error ? <p role="alert" className="st-error">{error}</p> : null}
      {chips.length > 0 ? <div className="st-chips">{chips.map((c) => <button key={c} type="button" className="st-chip" disabled={busy} onClick={() => void ask(c)}>{c}</button>)}</div> : null}
    </div>
  );
}
