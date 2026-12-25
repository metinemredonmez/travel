'use client';
// "Grupla planla" (GRP-01 AC1, GRP-07 AC1): radar planından ya da tesisten yeni grup planı açar ya da var olan planın yer
// oylamasına ekler. Açık yer oylaması yoksa ilk seçenekle açılır.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type FormEvent, useCallback, useState } from 'react';
import { api, type Result } from '../../../lib/api';
import { loginHref } from '../../../lib/next-path';
import { currentPoll, STATUS_LABELS } from '../../../lib/trips';
import { Failure, fieldsOf, useAction, useLoad } from '../../site/async';
import { useSession } from '../../site/me';
import { OwnName, useSaveName } from '../../site/own-name';

type Option = { searchId: string; planId: string } | { placeId: string };

async function addTo(tripId: string, option: Option): Promise<Result<unknown>> {
  const polls = await api.polls(tripId);
  if (!polls.ok) return polls;
  const open = currentPoll(polls.data.items, 'plan');
  return open?.status === 'open' ? api.addOption(tripId, open.id, option) : api.createPoll(tripId, { type: 'plan', anonymous: false, options: [option] });
}

export function GroupPlan({ option, title }: { option: Option; title: string }) {
  const { me } = useSession();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  if (me.status === 'loading') return null;
  if (me.status === 'guest') return <p><a className="st-btn" href={loginHref(path)}>Grupla planlamak için giriş yap</a></p>;
  if (!open) return <p><button type="button" className="st-btn" onClick={() => setOpen(true)}>Grupla planla</button></p>;
  return <Panel option={option} title={title} onClose={() => setOpen(false)} />;
}

function Panel({ option, title, onClose }: { option: Option; title: string; onClose: () => void }) {
  const router = useRouter();
  const trips = useLoad(useCallback(() => api.trips('draft,planning', 20), []));
  const { busy, error, run } = useAction();
  const saveName = useSaveName();
  const [created, setCreated] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    if (!(await run(() => saveName(form))).ok) return;
    let id = created;
    if (id === null) {
      const body: Schemas['TripCreateInput'] = { title: form('title'), ...('planId' in option ? { fromPlan: option } : {}) };
      const r = await run((key) => api.createTrip(body, key));
      if (!r.ok) return;
      id = r.data.id;
      setCreated(id);
    }
    const trip = id;
    // Radar planı planla birlikte ilk seçenek olur; tesis ayrıca eklenir. Yarıda kalırsa yeniden deneme ikinci plan açmaz.
    if ('placeId' in option && !(await run(() => addTo(trip, option))).ok) return;
    router.push(`/planlar/${trip}`);
  };
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const id = fieldsOf(e.currentTarget)('trip');
    if ((await run(() => addTo(id, option))).ok) setAdded(id);
  };
  const items = trips.data?.items ?? [];
  return (
    <section className="st-card st-flat" aria-labelledby="grupla">
      <div className="st-row st-between"><h2 id="grupla">Grupla planla</h2><button type="button" className="st-link" onClick={onClose}>Kapat</button></div>
      <form className="st-row" onSubmit={(e) => void create(e)}>
        <label className="st-field st-grow"><span className="st-label">Yeni planın adı</span><input name="title" required minLength={3} maxLength={80} defaultValue={title.slice(0, 80)} /></label>
        <OwnName />
        <button type="submit" className="st-btn" disabled={busy}>Yeni plan aç</button>
      </form>
      {items.length > 0 ? (
        <form className="st-row" onSubmit={(e) => void add(e)}>
          <label className="st-field st-grow"><span className="st-label">Ya da var olan planın oylamasına ekle</span>
            <select name="trip">{items.map((t) => <option key={t.id} value={t.id}>{t.title} ({STATUS_LABELS[t.status]})</option>)}</select>
          </label>
          <button type="submit" className="st-btn st-quiet" disabled={busy}>Ekle</button>
        </form>
      ) : null}
      <Failure text={error} />
      {added ? <p role="status">Oylamaya eklendi. <Link href={`/planlar/${added}/oylama`}>Oylamayı aç</Link></p> : null}
    </section>
  );
}
