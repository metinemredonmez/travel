'use client';
import type { Schemas } from '@travel/contract';
import { useEffect, useState } from 'react';
import { api } from '../../../../../lib/api';
import type { Conditions } from '../../../../../lib/conditions';
import { problemText } from '../../../../../lib/problems';
import { type Plan, planTitle } from '../../../../../lib/radar';
import { ConditionTable, HourlyWeather } from '../../../../site/conditions';
import { useSession } from '../../../../site/me';
import { CostList, Nearby, PlanFacts, PlanPlacesMap, ScoreTable, Stay, Timeline, Warnings, WeatherDays } from '../../plan-parts';
import { Narration } from './narration';
import { SharePlan } from './share-plan';
import { GroupPlan } from '../../../planlar/group-plan';

/** Planın geçtiği günler; hava ve gökyüzü yalnız bu günler için istenir. */
function planDays(plan: Plan): { from: string; to: string } | null {
  const days = [...plan.timeline.map((t) => t.day), ...plan.weather.days.map((d) => d.date)].sort();
  const from = days[0];
  const to = days.at(-1);
  return from && to ? { from, to } : null;
}

export function PlanDetail({ searchId, planId, narration, tagLabels }: { searchId: string; planId: string; narration: boolean; tagLabels: Record<string, string> }) {
  const { me } = useSession();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [weather, setWeather] = useState<Schemas['PlaceWeather'] | null>(null);
  const [conditions, setConditions] = useState<Conditions | null>(null);

  useEffect(() => {
    if (me.status === 'loading') return;
    let live = true;
    const load = async () => {
      const r = await api.plan(searchId, planId);
      if (!live) return;
      if (!r.ok) return setError(r.status === 404 ? 'Bu plan bulunamadı ya da süresi doldu. Aramalar 30 gün saklanır.' : problemText(r.problem, r.retryAfter));
      setError(null);
      setPlan(r.data);
      const place = (r.data.accommodation ?? r.data.activities[0])?.place;
      const days = planDays(r.data);
      // Ek bilgiler alınamazsa plan yine tam görünür.
      const [search, w, c] = await Promise.all([
        api.getSearch(searchId),
        place && days ? api.placeWeather(place.id, days.from, days.to) : null,
        place && days ? api.placeConditions(place.id, days.from, days.to) : null,
      ]);
      if (!live) return;
      if (search.ok) setVersion(search.data.rankingVersion);
      if (w?.ok) setWeather(w.data);
      if (c?.ok) setConditions(c.data);
    };
    void load();
    return () => { live = false; };
  }, [searchId, planId, me.status]);

  if (error) {
    return (
      <section className="st-stack st-narrow">
        <h1>Plan açılamadı</h1>
        <p role="alert">{error}</p>
        <p><a className="st-btn" href="/radar">Yeni arama yap</a></p>
      </section>
    );
  }
  if (!plan) return <section className="st-stack"><h1>Plan</h1><p role="status">Plan yükleniyor…</p></section>;
  const stay = plan.accommodation;
  const tags = stay?.place.tags ?? [];
  return (
    <article className="st-stack">
      <div className="st-tight">
        <p><a href={`/radar/${searchId}`}>Bütün planlar</a></p>
        <h1>{planTitle(plan)}</h1>
        <p className="st-muted">{[plan.region.name, stay ? null : 'Günübirlik', stay?.place.district].filter(Boolean).join(' · ')}</p>
        {plan.reasons.length > 0 ? <ul className="st-chips" aria-label="Öne çıkanlar">{plan.reasons.map((r) => <li key={r.component} className="st-tag">{r.text}</li>)}</ul> : null}
        <PlanFacts plan={plan} />
        <GroupPlan option={{ searchId, planId }} title={planTitle(plan)} />
        <SharePlan searchId={searchId} planId={planId} title={planTitle(plan)} />
      </div>
      <Warnings items={plan.warnings} info />
      {narration ? <Narration searchId={searchId} planId={planId} /> : null}
      {stay ? <Stay stay={stay} links={plan.outboundLinks} /> : null}
      {tags.length > 0 ? <ul className="st-chips" aria-label="Tesisin özellikleri">{tags.map((t) => <li key={t} className="st-tag">{tagLabels[t] ?? t}</li>)}</ul> : null}
      <section className="st-tight" aria-labelledby="program">
        <h2 id="program">Program</h2>
        <Timeline plan={plan} />
        <p className="st-small st-muted">{plan.travel.note}.</p>
      </section>
      <PlanPlacesMap plan={plan} />
      <Nearby id="yapilacaklar" title="Yapılacaklar" items={plan.activities} links={plan.outboundLinks} />
      <Nearby id="yeme-icme" title="Yeme içme" items={plan.food} links={plan.outboundLinks} />
      <section className="st-tight" aria-labelledby="hava">
        <h2 id="hava">Hava ve gökyüzü</h2>
        <WeatherDays weather={plan.weather} />
        {weather ? <HourlyWeather weather={weather} /> : null}
        {conditions ? <ConditionTable conditions={conditions} /> : null}
      </section>
      <section className="st-tight" aria-labelledby="maliyet">
        <h2 id="maliyet">Maliyet</h2>
        <CostList cost={plan.cost} />
      </section>
      {version === null ? null : <ScoreTable plan={plan} version={version} />}
      <p className="st-small st-muted">{plan.disclaimer}</p>
    </article>
  );
}
