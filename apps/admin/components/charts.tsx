'use client';
// Panel grafikleri (A-20): sütun grafik, küçük çizgi ve çubuklu tablo. Dış kütüphane yok. Her grafiğin tablo hâli de
// vardır; renk tek başına bilgi taşımaz (açıklama, sayı ve klavyeyle gezilen ipucu).
import { type KeyboardEvent, type PointerEvent, useId, useRef, useState } from 'react';
import { niceMax, sparkPath } from '@/lib/chart-math';
import { useI18n } from '@/lib/i18n';

export interface ChartPoint {
  key: string;
  /** İpucunda ve tabloda yazan tam ad. */
  label: string;
  /** Eksen altında yazan kısa ad. */
  short: string;
  value: number;
  /** `value` içinde vurgulanan pay (ör. boş sonuç). */
  part?: number;
}

export function ColumnChart({ points, title, valueName, partName, restName, height = 168, first, format }: {
  points: readonly ChartPoint[];
  title: string;
  valueName: string;
  partName?: string;
  restName?: string;
  height?: number;
  /** Tabloda ilk sütunun başlığı, ipucunda adın önü (gün, hafta). */
  first: string;
  /** Sayı değilse (ör. para) değerin yazılışı. */
  format?: (n: number) => string;
}) {
  const { m, number: plain } = useI18n();
  const number = format ?? plain;
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const plot = useRef<HTMLDivElement>(null);
  const hint = useId();
  const stacked = partName !== undefined;
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const peak = points.reduce((b, p, i) => (p.value > (points[b]?.value ?? 0) ? i : b), 0);
  const now = active === null ? undefined : points[active];
  const text = (p: ChartPoint) => `${first} ${p.label}: ${number(p.value)} ${valueName}${stacked ? `, ${number(p.part ?? 0)} ${partName}` : ''}`;

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = plot.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const i = Math.floor(((e.clientX - box.left) / box.width) * points.length);
    setActive(i >= 0 && i < points.length ? i : null);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = points.length - 1;
    const to = { ArrowLeft: Math.max(0, (active ?? points.length) - 1), ArrowRight: Math.min(last, (active ?? -1) + 1), Home: 0, End: last }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      setActive(to);
    } else if (e.key === 'Escape' && active !== null) {
      e.stopPropagation();
      setActive(null);
    }
  };
  // Eksen adı kendi sütununun altında; sığmayacak kadar çoksa aralıklı, son sütun hep yazılı.
  const every = Math.ceil(points.length / 8);
  const at = active === null ? 0 : ((active + 0.5) / Math.max(1, points.length)) * 100;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        {stacked ? (
          <div className="tr-chart-legend">
            <span className="tr-chart-key">{restName}</span>
            <span className="tr-chart-key" data-tone="strong">{partName}</span>
          </div>
        ) : <span />}
        <button type="button" className="ig-ghost text-xs" aria-pressed={table} onClick={() => setTable((t) => !t)}>
          {table ? m.ops.showChart : m.ops.showTable}
        </button>
      </div>
      {table ? (
        <div className="max-h-72 overflow-auto">
          <table className="ig-table">
            <thead>
              <tr>
                <th>{first}</th>
                <th>{valueName}</th>
                {stacked && <th>{partName}</th>}
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.key}>
                  <td>{p.label}</td>
                  <td>{number(p.value)}</td>
                  {stacked && <td>{number(p.part ?? 0)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="tr-chart" {...(format === undefined ? {} : { style: { paddingLeft: 62 } })} role="group" tabIndex={0} aria-label={title} aria-describedby={hint} onKeyDown={key} onBlur={() => setActive(null)}>
          <span id={hint} className="sr-only">{m.ops.chartHint}</span>
          <div ref={plot} className="tr-chart-plot" style={{ height }} onPointerMove={point} onPointerLeave={() => setActive(null)} aria-hidden>
            {[max, max / 2, 0].map((v) => (
              <span key={v} className="tr-chart-grid" style={{ top: `${(1 - v / max) * 100}%` }}>
                <span className="tr-chart-tick">{number(v)}</span>
              </span>
            ))}
            {points.map((p, i) => {
              const part = Math.min(p.part ?? 0, p.value);
              const rest = stacked ? p.value - part : 0;
              const strong = stacked ? part : p.value;
              // Değer etiketi seçilidir: yalnız en yüksek ve son sütun, sütunlar etiketi taşıyacak kadar genişse.
              const cap = points.length <= 14 && p.value > 0 && (i === peak || i === points.length - 1);
              return (
                <div key={p.key} className="tr-chart-band" data-on={active === i}>
                  {cap && <span className="tr-chart-cap">{number(p.value)}</span>}
                  {rest > 0 && <span className="tr-chart-bar" data-end="true" style={{ height: `${(rest / max) * 100}%` }} />}
                  {rest > 0 && strong > 0 && <span className="tr-chart-gap" />}
                  {strong > 0 && <span className="tr-chart-bar" data-tone="strong" data-end={rest === 0} style={{ height: `${(strong / max) * 100}%` }} />}
                  {(points.length - 1 - i) % every === 0 && <span className="tr-chart-x">{p.short}</span>}
                </div>
              );
            })}
            {now && (
              <div className="tr-chart-tip" style={{ left: `${at}%`, transform: `translateX(${at > 66 ? '-100%' : at < 33 ? '0' : '-50%'})` }}>
                <p className="text-fu-ink">{first}: {now.label}</p>
                <p>{number(now.value)} {valueName}</p>
                {stacked && <p>{number(now.part ?? 0)} {partName}</p>}
              </div>
            )}
          </div>
          <span className="sr-only" aria-live="polite">{now ? text(now) : ''}</span>
        </div>
      )}
    </div>
  );
}

/** Tablo hücresinde günlük gidiş. Toplam sayı yanındadır; ekran okuyucuya ayrıca okunmaz. */
export function Spark({ values }: { values: readonly number[] }) {
  return (
    <svg className="tr-spark" viewBox="0 0 110 24" preserveAspectRatio="none" aria-hidden focusable="false">
      <path d={sparkPath(values, 110, 24)} />
    </svg>
  );
}

export interface BarRow {
  key: string;
  label: string;
  value: number;
  part?: number;
  extra?: number;
}

/** Çubuklu tablo: ad, çubuk ve sayılar tek satırda. `part` çubuğun vurgulanan payıdır. */
export function BarTable({ rows, name, hideName = false, valueName, partName, extraName }: { rows: readonly BarRow[]; name: string; /** Kartın başlığı aynı adı taşıyorsa: yalnız ekran okuyucuya. */ hideName?: boolean; valueName: string; partName?: string; extraName?: string }) {
  const { number } = useI18n();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <table className="tr-bars">
      <thead>
        <tr>
          <th scope="col">{hideName ? <span className="sr-only">{name}</span> : name}</th>
          <th aria-hidden />
          <th scope="col">{valueName}</th>
          {partName !== undefined && <th scope="col">{partName}</th>}
          {extraName !== undefined && <th scope="col">{extraName}</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const part = partName === undefined ? r.value : Math.min(r.part ?? 0, r.value);
          const rest = r.value - part;
          return (
            <tr key={r.key}>
              <td>{r.label}</td>
              <td className="tr-bars-track" aria-hidden>
                <span className="tr-bars-line">
                  {part > 0 && <span data-tone="strong" style={{ width: `${(part / max) * 100}%` }} />}
                  {rest > 0 && <span style={{ width: `${(rest / max) * 100}%` }} />}
                </span>
              </td>
              <td>{number(r.value)}</td>
              {partName !== undefined && <td>{number(r.part ?? 0)}</td>}
              {extraName !== undefined && <td>{number(r.extra ?? 0)}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
