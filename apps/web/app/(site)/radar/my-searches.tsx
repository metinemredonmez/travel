'use client';
// Kayıtlı ve son aramalar (RAD-11, G-18): yalnız girişli kullanıcı. Kayıtlı aramanın geçmiş tarihi sunucuda ileri alınır.
import type { Schemas } from '@travel/contract';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { problemText } from '../../../lib/problems';
import { applyDraft, buildQuery, describeQuery, EMPTY_FORM } from '../../../lib/radar';
import { useSession } from '../../site/me';
import { runSearch } from './run-search';

export function MySearches({ tagLabels }: { tagLabels: Record<string, string> }) {
  const { me } = useSession();
  const router = useRouter();
  const [saved, setSaved] = useState<Schemas['SavedSearch'][]>([]);
  const [recent, setRecent] = useState<Schemas['RecentSearch'][]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (me.status !== 'user') return;
    void Promise.all([api.savedSearches(), api.recentSearches()]).then(([s, r]) => {
      if (s.ok) setSaved(s.data.items);
      if (r.ok) setRecent(r.data.items);
      if (location.hash === '#aramalarim') document.getElementById('aramalarim')?.scrollIntoView();
    });
  }, [me.status]);
  if (me.status !== 'user' || (saved.length === 0 && recent.length === 0)) return null;

  const again = async (s: Schemas['SavedSearch']) => {
    const built = buildQuery(applyDraft(EMPTY_FORM, s.query, s.query.origin?.districtName ?? null), Date.now());
    if (!built.ok) return setNote(built.error.message);
    setBusy(true);
    const r = await runSearch(built.query, s.query.origin?.districtName ?? s.name);
    setBusy(false);
    if (r.ok) router.push(r.data);
    else setNote(problemText(r.problem, r.retryAfter));
  };
  const remove = async (id: string) => {
    const r = await api.deleteSavedSearch(id);
    if (r.ok) setSaved((all) => all.filter((x) => x.id !== id));
    else setNote(problemText(r.problem, r.retryAfter));
  };

  return (
    <section className="st-stack" id="aramalarim" aria-labelledby="aramalarim-baslik">
      <h2 id="aramalarim-baslik">Aramalarım</h2>
      <p role="status" className={note ? 'st-error' : 'st-hidden'}>{note}</p>
      {saved.length > 0 ? (
        <ul className="st-grid">
          {saved.map((s) => (
            <li key={s.id} className="st-card">
              <h3>{s.name}</h3>
              <p className="st-muted st-small">{describeQuery(s.query, tagLabels).join(' · ')}{s.dateShifted ? ' · tarih ileri alındı' : ''}</p>
              <p className="st-row">
                <button type="button" className="st-btn st-quiet" disabled={busy} onClick={() => void again(s)} aria-label={`${s.name}: yeniden ara`}>Yeniden ara</button>
                <button type="button" className="st-link" onClick={() => void remove(s.id)} aria-label={`${s.name}: sil`}>Sil</button>
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      {recent.length > 0 ? (
        <div className="st-tight">
          <h3>Son aramalar</h3>
          <ul className="st-list st-divided">
            {recent.slice(0, 5).map((r) => (
              <li key={r.id}><a href={`/radar/${r.id}`}>{describeQuery(r.query, tagLabels).join(' · ')}</a> <span className="st-muted st-small">({r.resultCount} plan)</span></li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
