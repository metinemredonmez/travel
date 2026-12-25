'use client';
// Plan kartı ve plan ayrıntısının ortak parçaları (RAD-05…08, PLC-05). Bütün metinler düz metin olarak basılır; fiyat
// her yerde aralık ve tahmindir, tek "paket fiyatı" gösterilmez (İL-04).
import type { Schemas } from '@travel/contract';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { formatDate, formatDay, formatRange, subtypeLabel } from '../../../lib/places';
import { COMPONENT_LABELS, forecastTime, hours, PENALTY_LABELS, type Plan, weatherLabel } from '../../../lib/radar';

const DAY = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' });
export const weekday = (day: string): string => DAY.format(new Date(`${day}T00:00:00Z`));

export function PlanFacts({ plan }: { plan: Plan }) {
  const first = plan.weather.days[0];
  const cost = plan.cost.perPerson;
  return (
    <dl className="st-facts">
      <div><dt>Yol</dt><dd>{plan.travel.approximate ? 'yaklaşık ' : ''}{hours(plan.travel.driveMinutes)}</dd></div>
      <div><dt>Hava</dt><dd>{first ? `${weatherLabel(first.conditionCode) ?? 'Tahmin var'}, ${Math.round(first.tempMinC)}–${Math.round(first.tempMaxC)}°` : 'Tahmin yok'}{plan.weather.lowConfidence ? ' (düşük güven)' : ''}</dd></div>
      <div><dt>Kişi başı (tahmini)</dt><dd>{cost ? formatRange(cost) : 'Fiyatı tesisten sor'}</dd></div>
      {plan.accommodation ? <div><dt>Kalış</dt><dd>{plan.accommodation.nights} gece</dd></div> : <div><dt>Kalış</dt><dd>Günübirlik</dd></div>}
    </dl>
  );
}

export function Warnings({ items, info = false }: { items: Plan['warnings']; info?: boolean }) {
  const shown = items.filter((w) => info || w.severity !== 'info');
  if (shown.length === 0) return null;
  return (
    <ul className="st-notes" aria-label="Uyarılar">
      {shown.map((w, i) => <li key={`${w.code}-${i}`} className={`st-note st-${w.severity}`}>{w.message}</li>)}
    </ul>
  );
}

const PARTS = Object.keys(COMPONENT_LABELS) as (keyof typeof COMPONENT_LABELS)[];
const POINTS = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });

/** "Neden bu sırada?" (RAD-08): puanın bileşenleri ve kesintiler; toplam plan puanına eşittir. */
export function ScoreTable({ plan, version }: { plan: Plan; version: number }) {
  const b = plan.scoreBreakdown;
  const [text, setText] = useState<string | null>(null);
  const explain = () => {
    if (text === null) void api.ranking(version).then((r) => setText(r.ok ? r.data.explanation : 'Açıklama şu an yüklenemedi.'));
  };
  return (
    <details className="st-details" onToggle={(e) => { if (e.currentTarget.open) explain(); }}>
      <summary>Neden bu sırada?</summary>
      <table className="st-score">
        <caption className="st-hidden">Puanın bileşenleri</caption>
        <thead><tr><th scope="col">Bileşen</th><th scope="col">Uyum</th><td>Puan</td></tr></thead>
        <tbody>
          {PARTS.map((k) => (
            <tr key={k}>
              <th scope="row">{COMPONENT_LABELS[k]}</th>
              <td><progress className="st-meter" max={1} value={b[k].value} aria-label={`${COMPONENT_LABELS[k]} uyumu`} /></td>
              <td>{POINTS.format(b[k].points)} / {POINTS.format(b[k].weight * 100)}</td>
            </tr>
          ))}
          {b.penalties.map((p) => <tr key={p.code}><th scope="row">{PENALTY_LABELS[p.code]}</th><td /><td>−{POINTS.format(p.points)}</td></tr>)}
          <tr><th scope="row">Toplam</th><td /><td>{POINTS.format(b.total)} / 100</td></tr>
        </tbody>
      </table>
      {b.weatherWeightFactor < 1 ? <p className="st-small st-muted">Tarih uzak olduğu için hava daha az etkiledi.</p> : null}
      {text ? <p className="st-small st-muted">{text}</p> : null}
    </details>
  );
}

export function WeatherDays({ weather }: { weather: Plan['weather'] }) {
  return (
    <div className="st-tight">
      {weather.days.length > 0 ? (
        <ul className="st-days">
          {weather.days.map((d) => (
            <li key={d.date}>
              <strong>{weekday(d.date)}</strong><br />
              {weatherLabel(d.conditionCode) ?? 'Tahmin var'}<br />
              {Math.round(d.tempMinC)}–{Math.round(d.tempMaxC)}°
              <span className="st-small st-muted"> · yağış %{d.precipProbabilityPct} · rüzgâr {Math.round(d.windKph)} km/sa</span>
            </li>
          ))}
        </ul>
      ) : <p className="st-muted">Bu tarih için hava tahmini yok.</p>}
      <p className="st-small st-muted">{weather.forecastIssuedAt ? `Tahmin: ${forecastTime(weather.forecastIssuedAt)}. ` : ''}{weather.note}</p>
    </div>
  );
}

const FRESHNESS: Record<Schemas['CostComponent']['freshness'], string> = {
  fresh: '', stale: 'fiyat güncel olmayabilir', hidden: 'fiyatı tesisten sor', estimate: 'tahmin',
};

export function CostList({ cost }: { cost: Plan['cost'] }) {
  return (
    <div className="st-tight">
      <ul className="st-list st-divided">
        {cost.components.map((c, i) => (
          <li key={i} className="st-row st-between">
            <span>{c.label}{c.observedAt ? <span className="st-small st-muted"> · {formatDate(c.observedAt)}</span> : null}{FRESHNESS[c.freshness] && c.range ? <span className="st-small st-muted"> · {FRESHNESS[c.freshness]}</span> : null}</span>
            <span>{c.range ? formatRange(c.range) : 'Fiyatı tesisten sor'}</span>
          </li>
        ))}
        {cost.total ? <li className="st-row st-between"><span>{cost.headcount} kişi için toplam (tahmini)</span><strong>{formatRange(cost.total)}</strong></li> : null}
      </ul>
      <p className="st-small st-muted">{cost.notice}{cost.excludes.includes('road_costs') ? ' Yol masrafı dahil değildir.' : ''}</p>
    </div>
  );
}

export function Timeline({ plan }: { plan: Plan }) {
  const days = [...new Set(plan.timeline.map((t) => t.day))];
  return (
    <div className="st-list">
      {days.map((day) => (
        <div key={day} className="st-tight">
          <h4 className="st-muted">{formatDay(day)}, {weekday(day)}</h4>
          <ol className="st-list">
            {plan.timeline.filter((t) => t.day === day).map((t, i) => (
              <li key={i}>{t.time ? <span className="st-muted">{t.time} · </span> : null}{t.placeId ? <a href={`/tesisler/${t.placeId}`}>{t.title}</a> : t.title}{t.note ? <span className="st-small st-muted"> · {t.note}</span> : null}</li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

export function Nearby({ title, items }: { title: string; items: Plan['activities'] }) {
  if (items.length === 0) return null;
  return (
    <div className="st-tight">
      <h4>{title}</h4>
      <ul className="st-list">
        {items.map((a) => (
          <li key={`${a.place.id}-${a.experienceId ?? ''}`}>
            <a href={`/tesisler/${a.place.id}`}>{a.place.name}</a>
            <span className="st-small st-muted"> · {[subtypeLabel(a.place.subtype), `${hours(a.driveMinutesFromStay)} uzakta`, a.indoor ? 'kapalı alan' : null].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Dış bağlantılar (PLC-03, OUT-01): hedef adres gösterilmez, iş ortağı ve komisyon bilgisi yanında yazar. */
export function OutboundLinks({ links }: { links: Plan['outboundLinks'] }) {
  if (links.length === 0) return null;
  return (
    <ul className="st-list st-links">
      {links.map((l) => (
        <li key={l.id} className="st-tight">
          <a className="st-btn st-quiet" href={l.redirectUrl} target="_blank" rel={l.kind === 'affiliate' ? 'noopener sponsored nofollow' : 'noopener nofollow'}>{l.label}<span className="st-hidden"> (yeni sekmede açılır)</span></a>
          {l.disclosure ? <span className="st-small st-muted">{l.disclosure}</span> : null}
        </li>
      ))}
    </ul>
  );
}
