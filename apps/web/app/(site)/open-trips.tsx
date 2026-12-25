'use client';
// Ana sayfada "Devam eden planın" (G-51): yalnız oturumu olana, en çok üç plan. Oturum yoksa istek atılmaz.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { csrfFromCookie } from '../../lib/csrf';
import { useSession } from '../site/me';
import { TripRow } from './planlar/my-trips';

export function OpenTrips() {
  const { me } = useSession();
  const [trips, setTrips] = useState<Schemas['TripSummary'][]>([]);
  useEffect(() => {
    if (me.status === 'loading') return;
    if (me.status === 'guest' && csrfFromCookie(document.cookie) === undefined) return setTrips([]);
    void api.trips('draft,planning,decided', 3).then((r) => setTrips(r.ok ? r.data.items : []));
  }, [me.status]);
  if (trips.length === 0) return null;
  return (
    <section className="st-stack" aria-labelledby="devam">
      <div className="st-row st-between"><h2 id="devam">Devam eden planların</h2><Link href="/planlar">Bütün planlarım</Link></div>
      <ul className="st-grid">{trips.map((t) => <TripRow key={t.id} trip={t} />)}</ul>
    </section>
  );
}
