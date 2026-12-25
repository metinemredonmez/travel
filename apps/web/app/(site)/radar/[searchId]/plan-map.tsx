'use client';
// Sonuçların haritası (RAD-10 AC1, U-03): planlar sıra numaralı işaret, çıkış noktasının menzili yarı saydam alan. Menzil ve
// çıkış noktası yalnız aramanın sahibine gelir (İL-10); misafirde ve grup aramasında yalnız planlar görünür.
import type { Schemas } from '@travel/contract';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../../../lib/api';
import { inMap } from '../../../../lib/map';
import { type Plan, hours, planTitle } from '../../../../lib/radar';
import { type MapPin, SiteMap } from '../../../site/map';
import { PlanFacts, Warnings } from '../plan-parts';

const place = (p: Plan) => (p.accommodation ?? p.activities[0])?.place;

export function PlanMap({ search, suggested }: { search: Schemas['RadarSearch']; suggested: string | null }) {
  const { plans, query } = search;
  const [picked, setPicked] = useState(plans[0]?.id ?? null);
  const [reach, setReach] = useState<Schemas['RadarReach'] | null>(null);
  const owned = query.origin !== null;
  useEffect(() => { if (suggested) setPicked(suggested); }, [suggested]);
  useEffect(() => {
    if (!owned) return;
    let live = true;
    // Alan alınamazsa harita yine tam çalışır; yalnız alan çizilmez.
    void api.reach(search.id).then((r) => { if (live && r.ok) setReach(r.data); });
    return () => { live = false; };
  }, [search.id, owned]);

  const pins = useMemo<MapPin[]>(() => plans.flatMap((p) => {
    const at = place(p)?.location;
    return at && inMap(at) ? [{ id: p.id, at, mark: String(p.rank), label: `${p.rank}. ${planTitle(p)}` }] : [];
  }), [plans]);
  const plan = plans.find((p) => p.id === picked) ?? plans[0];
  const outside = plans.length - pins.length;
  return (
    <section className="st-mapview" aria-label="Harita">
      <div className="st-tight">
        <SiteMap main label="Planların haritası" pins={pins} origin={query.origin} area={reach?.area.coordinates ?? null} selected={plan?.id ?? null} onSelect={setPicked} />
        {reach ? <p className="st-small st-muted">Boyalı alan: çıkış noktandan arabayla {reach.routingStatus === 'approximate' ? 'yaklaşık ' : ''}{hours(reach.minutes)} içinde gidilen yerler. Trafik hesapta yok.</p> : null}
        {outside > 0 ? <p className="st-small st-muted">{outside} plan bu haritanın kapsadığı alanın dışında; listede görünür.</p> : null}
      </div>
      {plan ? (
        <article className="st-card" aria-live="polite">
          <h2>{plan.rank}. {planTitle(plan)}</h2>
          <p className="st-muted">{[plan.region.name, place(plan)?.district].filter(Boolean).join(' · ')}</p>
          <PlanFacts plan={plan} />
          <Warnings items={plan.warnings} />
          <p><a className="st-btn" href={`/radar/${search.id}/${plan.id}`}>Planı aç<span className="st-hidden">: {planTitle(plan)}</span></a></p>
        </article>
      ) : null}
    </section>
  );
}
