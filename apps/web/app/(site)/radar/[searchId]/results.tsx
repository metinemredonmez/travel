'use client';
import type { Schemas } from '@travel/contract';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api } from '../../../../lib/api';
import { loginHref } from '../../../../lib/next-path';
import { formatRange, petSummary, subtypeLabel } from '../../../../lib/places';
import { problemText } from '../../../../lib/problems';
import {
  applyDraft, buildQuery, describeQuery, EMPTY_FORM, forecastTime, fromPlace, hours, mergePatch, type Plan, planTitle, type RadarQuery, weatherLabel,
} from '../../../../lib/radar';
import { useSession } from '../../../site/me';
import { Photo } from '../../../site/photos';
import { PlanMap } from './plan-map';
import { PlanFacts, ScoreTable, Warnings } from '../plan-parts';
import { runSearch, sentQuery } from '../run-search';

const MAX_COMPARE = 3;
type Labels = Record<string, string>;

function StatusNotes({ search }: { search: Schemas['RadarSearch'] }) {
  const notes: string[] = [];
  if (search.weatherStatus === 'stale' && search.forecastIssuedAt) notes.push(`Hava tahmini ${forecastTime(search.forecastIssuedAt)} tarihli; yenisi alınamadı.`);
  if (search.weatherStatus === 'partial') notes.push('Hava tahmini bazı günler ya da yerler için yok.');
  if (search.weatherStatus === 'out_of_range') notes.push('Tarih uzak olduğu için hava tahmini henüz yok; sıralamada hava etkisiz.');
  if (search.weatherStatus === 'unavailable') notes.push('Hava tahmini şu an alınamıyor; sıralamada hava etkisiz.');
  if (search.routingStatus === 'approximate') notes.push('Yol süreleri kuş uçuşundan yaklaşık hesaplandı.');
  if (search.coverage.message) notes.push(search.coverage.message);
  return notes.length === 0 ? null : <ul className="st-notes">{notes.map((n) => <li key={n} className="st-note">{n}</li>)}</ul>;
}

function PlanCard({ plan, search, picked, compared, full, onCompare }: {
  plan: Plan; search: Schemas['RadarSearch']; picked: boolean; compared: boolean; full: boolean; onCompare: () => void;
}) {
  const stay = plan.accommodation;
  return (
    <li id={`plan-${plan.id}`} tabIndex={-1} className={picked ? 'st-card st-pick' : 'st-card'}>
      <div className="st-split">
        <Photo media={(stay ?? plan.activities[0])?.place.heroMedia} eager={plan.rank === 1} sizes="(min-width: 48rem) 30rem, 92vw" />
        <div className="st-tight">
          <div className="st-row st-between">
            <h2>{plan.rank}. {planTitle(plan)}</h2>
            <span className="st-tag">{Math.round(plan.score)} puan</span>
          </div>
          <p className="st-muted">{[plan.region.name, stay ? (subtypeLabel(stay.place.subtype) ?? 'Konaklama') : 'Günübirlik', stay?.place.district].filter(Boolean).join(' · ')}</p>
          {plan.reasons.length > 0 ? <ul className="st-chips" aria-label="Öne çıkanlar">{plan.reasons.map((r) => <li key={r.component} className="st-tag">{r.text}</li>)}</ul> : null}
          <PlanFacts plan={plan} />
          <Warnings items={plan.warnings} />
          <div className="st-row">
            <a className="st-btn" href={`/radar/${search.id}/${plan.id}`}>Planı aç<span className="st-hidden">: {planTitle(plan)}</span></a>
            <label className="st-chip"><input type="checkbox" checked={compared} disabled={full && !compared} onChange={onCompare} />Kıyasla<span className="st-hidden">: {planTitle(plan)}</span></label>
          </div>
          <ScoreTable plan={plan} version={search.rankingVersion} />
        </div>
      </div>
    </li>
  );
}

/** Yan yana kıyas (G-23): en çok üç plan, aynı satırlar. */
function Compare({ plans, labels, onClose }: { plans: Plan[]; labels: Labels; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const rows: [string, (p: Plan) => string][] = [
    ['Bölge', (p) => p.region.name],
    ['Kişi başı (tahmini)', (p) => (p.cost.perPerson ? formatRange(p.cost.perPerson) : 'Fiyatı tesisten sor')],
    ['Toplam (tahmini)', (p) => (p.cost.total ? formatRange(p.cost.total) : '—')],
    ['Yol', (p) => `${p.travel.approximate ? 'yaklaşık ' : ''}${hours(p.travel.driveMinutes)}`],
    ['Hava', (p) => p.weather.days.map((d) => `${weatherLabel(d.conditionCode) ?? 'Tahmin var'} ${Math.round(d.tempMinC)}–${Math.round(d.tempMaxC)}°`).join(', ') || 'Tahmin yok'],
    ['Konaklama', (p) => (p.accommodation ? (subtypeLabel(p.accommodation.place.subtype) ?? 'Var') : 'Günübirlik')],
    ['Evcil hayvan', (p) => (p.accommodation ? petSummary(p.accommodation.place.petPolicy) : '—')],
    ['Özellikler', (p) => p.accommodation?.place.tags.map((t) => labels[t] ?? t).join(', ') || '—'],
    ['Yapılacaklar', (p) => p.activities.map((a) => a.place.name).join(', ') || '—'],
    ['Uyarılar', (p) => p.warnings.filter((w) => w.severity !== 'info').map((w) => w.message).join(' ') || 'Yok'],
    ['Puan', (p) => `${Math.round(p.score)} / 100`],
  ];
  return (
    <section className="st-card" aria-labelledby="kiyas">
      <div className="st-row st-between">
        <h2 id="kiyas" ref={heading} tabIndex={-1}>Yan yana</h2>
        <button type="button" className="st-link" onClick={onClose}>Kapat</button>
      </div>
      <div className="st-scroll" role="region" aria-labelledby="kiyas" tabIndex={0}>
        <table className="st-compare">
          <thead><tr><td />{plans.map((p) => <th key={p.id} scope="col">{p.rank}. {planTitle(p)}</th>)}</tr></thead>
          <tbody>{rows.map(([label, cell]) => <tr key={label}><th scope="row">{label}</th>{plans.map((p) => <td key={p.id}>{cell(p)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </section>
  );
}

function SaveSearch({ searchId, suggestion }: { searchId: string; suggestion: string }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = new FormData(e.currentTarget).get('name');
    if (typeof name !== 'string' || name.trim() === '') return;
    const r = await api.saveSearch({ searchId, name: name.trim() });
    setNote(r.ok ? 'Arama kaydedildi; “Plan bul” sayfasında duruyor.' : problemText(r.problem, r.retryAfter));
    if (r.ok) setOpen(false);
  };
  return (
    <>
      {open ? (
        <form className="st-row" onSubmit={(e) => void submit(e)}>
          <input name="name" className="st-grow" aria-label="Aramanın adı" maxLength={60} required defaultValue={suggestion} />
          <button type="submit" className="st-btn st-quiet">Kaydet</button>
          <button type="button" className="st-link" onClick={() => setOpen(false)}>Vazgeç</button>
        </form>
      ) : <button type="button" className="st-btn st-quiet" onClick={() => { setOpen(true); setNote(null); }}>Aramayı kaydet</button>}
      {note ? <span role="status" className="st-small st-muted">{note}</span> : null}
    </>
  );
}

export function Results({ searchId, config, tagLabels }: { searchId: string; config: Schemas['ClientConfig']; tagLabels: Labels }) {
  const router = useRouter();
  const { me } = useSession();
  const [search, setSearch] = useState<Schemas['RadarSearch'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [compare, setCompare] = useState<string[]>([]);
  const [showCompare, setShowCompare] = useState(false);
  const [surprise, setSurprise] = useState<{ shown: string[]; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Görünüm adreste durur (#harita): plandan geri dönünce harita açık kalır.
  const [asMap, setAsMap] = useState(false);
  useEffect(() => setAsMap(window.location.hash === '#harita'), []);
  const show = (map: boolean) => {
    setAsMap(map);
    window.history.replaceState(null, '', map ? '#harita' : window.location.pathname);
  };

  // Oturum belli olmadan istenmez: aramanın sahibi oturumla anlaşılır, çıkış noktası yalnız ona döner.
  useEffect(() => {
    if (me.status === 'loading') return;
    let live = true;
    void api.getSearch(searchId).then((r) => {
      if (!live) return;
      if (r.ok) setSearch(r.data);
      else setError(r.status === 404 ? 'Bu arama bulunamadı ya da süresi doldu. Aramalar 30 gün saklanır.' : problemText(r.problem, r.retryAfter));
    });
    return () => { live = false; };
  }, [searchId, me.status]);

  if (error) {
    return (
      <section className="st-stack st-narrow">
        <h1>Sonuç açılamadı</h1>
        <p role="alert">{error}</p>
        <p><a className="st-btn" href="/radar">Yeni arama yap</a></p>
      </section>
    );
  }
  if (!search) return <section className="st-stack"><h1>Planlar</h1><p role="status">Planlar yükleniyor…</p></section>;

  const plans = search.plans;
  // Misafirin aramasında çıkış noktası sunucudan dönmez; sekmede saklanan ad yazılır.
  const from = search.query.origin === null ? sentQuery(searchId)?.originLabel : undefined;
  const summary = [...(from ? [fromPlace(from)] : []), ...describeQuery(search.query, tagLabels)];
  const last = surprise?.shown.at(-1);
  const relax = async (patch: Schemas['Relaxation']['patch']) => {
    setNote(null);
    const sent = sentQuery(searchId);
    let query: RadarQuery | null = sent?.query ?? null;
    if (query === null) {
      const built = buildQuery(applyDraft(EMPTY_FORM, search.query, null), Date.now());
      if (built.ok) query = built.query;
    }
    if (query === null) return router.push(`/radar?duzenle=${searchId}`);
    setBusy(true);
    const r = await runSearch(mergePatch(query, patch) as RadarQuery, sent?.originLabel ?? search.query.origin?.districtName ?? '');
    setBusy(false);
    if (r.ok) router.push(r.data);
    else setNote(problemText(r.problem, r.retryAfter));
  };
  const pick = async () => {
    setBusy(true);
    const r = await api.surprise(searchId, surprise?.shown ?? []);
    setBusy(false);
    if (!r.ok) return setNote(problemText(r.problem, r.retryAfter));
    const plan = r.data.plan;
    if (!plan) {
      return setSurprise({
        shown: [],
        text: r.data.eligibleCount === 0 ? `Bu aramada ${r.data.minScore} puanın üstünde plan yok; sürpriz yapmıyoruz.` : 'Önerecek başka plan kalmadı; baştan başlayabilirsin.',
      });
    }
    setSurprise({ shown: [...(surprise?.shown ?? []), plan.id], text: `Senin için bunu seçtik: ${planTitle(plan)}` });
    if (asMap) return;
    document.getElementById(`plan-${plan.id}`)?.focus();
    document.getElementById(`plan-${plan.id}`)?.scrollIntoView({ block: 'start' });
  };
  const toggle = (id: string) => {
    setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
    if (compare.length === 2 && compare.includes(id)) setShowCompare(false);
  };
  const compared = plans.filter((p) => compare.includes(p.id));

  return (
    <>
      <div className="st-tight">
        <h1>{plans.length === 0 ? 'Bu koşullara uyan plan yok' : `${plans.length} plan bulduk`}</h1>
        <p className="st-muted">{summary.join(' · ')}</p>
        <div className="st-row">
          <a className="st-btn st-quiet" href={`/radar?duzenle=${searchId}`}>Aramayı düzenle</a>
          {plans.length > 1 ? <button type="button" className="st-btn st-quiet" disabled={busy} onClick={() => void pick()}>{last ? 'Başka bir tane' : 'Sürpriz yap'}</button> : null}
          {me.status === 'user' ? <SaveSearch searchId={searchId} suggestion={summary.slice(1, 3).join(', ').slice(0, 60)} /> : null}
        </div>
        <p role="status" className={surprise ? 'st-note' : 'st-hidden'}>{surprise?.text ?? ''}</p>
        {note ? <p role="alert" className="st-error">{note}</p> : null}
      </div>
      <StatusNotes search={search} />

      {showCompare && compared.length > 1 ? <Compare plans={compared} labels={tagLabels} onClose={() => setShowCompare(false)} /> : null}

      {search.relaxations.length > 0 ? (
        <section className="st-card st-flat" aria-labelledby="gevset">
          <h2 id="gevset">{plans.length === 0 ? 'Şunları deneyebilirsin' : 'Daha çok seçenek için'}</h2>
          <div className="st-chips">
            {search.relaxations.map((r) => (
              <button key={r.kind} type="button" className="st-chip" disabled={busy} onClick={() => void relax(r.patch)}>{r.description} <span className="st-muted">({r.resultCount} plan)</span></button>
            ))}
          </div>
        </section>
      ) : null}

      {plans.length > 0 ? (
        <div className="st-chips" role="group" aria-label="Görünüm">
          <button type="button" className="st-chip" aria-pressed={!asMap} onClick={() => show(false)}>Liste</button>
          <button type="button" className="st-chip" aria-pressed={asMap} onClick={() => show(true)}>Harita</button>
        </div>
      ) : null}
      {plans.length > 0 && asMap ? <PlanMap search={search} suggested={last ?? null} /> : null}
      {plans.length > 0 && !asMap ? (
        <ol className="st-stack st-plans">
          {plans.map((p) => (
            <PlanCard key={p.id} plan={p} search={search} picked={p.id === last} compared={compare.includes(p.id)} full={compare.length >= MAX_COMPARE} onCompare={() => toggle(p.id)} />
          ))}
        </ol>
      ) : null}
      {me.status === 'guest' && search.resultLimitApplied != null && plans.length >= search.resultLimitApplied ? (
        <p className="st-note">Üye olmadan ilk {config.search.guestResultLimit} plan gösterilir. <a href={loginHref(`/radar/${searchId}`)}>Giriş yap</a> ve yeniden arayınca hepsini görürsün.</p>
      ) : null}

      {compared.length > 0 ? (
        <div className="st-bar st-row st-between">
          <span>{compared.length} plan seçildi (en çok {MAX_COMPARE})</span>
          <span className="st-row">
            <button type="button" className="st-link" onClick={() => { setCompare([]); setShowCompare(false); }}>Temizle</button>
            <button type="button" className="st-btn" disabled={compared.length < 2} onClick={() => setShowCompare(true)}>Yan yana kıyasla</button>
          </span>
        </div>
      ) : null}
    </>
  );
}
