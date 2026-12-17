// Basit North Star panosu (PLT-01 A kapsamı; 30-prd §13). Admin paneli gelene kadar operatör komutuyla okunur
// (`cli/analytics-report.ts`). Yalnız toplu sayılar: kişi, plan, ad ya da takma kimlik dökülmez. Sahip rolle bağlanır;
// uygulama rolleri analitik tablolarını ve North Star görünümünü okuyamaz.
import type pg from 'pg';
import { ANALYTICS_EVENTS, type AnalyticsEvent } from './analytics.js';

export interface AnalyticsReport {
  generatedAt: string;
  weeks: number;
  days: number;
  /** Haftalık karar verilmiş grup planı (karar kilitli ve en az 3 "Geliyorum"); hafta pazartesi, Europe/Istanbul. */
  northStar: { weekStart: string; decidedTrips: number }[];
  /** Son `days` günün sayaçları (herkes; kişiye bağlanmaz). Sözlükteki her olay, sıfır da olsa listelenir. */
  events: { name: AnalyticsEvent; total: number; byDimension: { dimension: string; count: number }[]; consentedEvents: number; consentedActors: number }[];
}

export async function buildAnalyticsReport(client: pg.ClientBase, opts: { weeks: number; days: number }): Promise<AnalyticsReport> {
  const { weeks, days } = opts;
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 104) throw new Error('weeks 1–104 olmalı');
  if (!Number.isInteger(days) || days < 1 || days > 400) throw new Error('days 1–400 olmalı');
  const northStar = await client.query<{ week_start: string; decided_trips: number }>(
    `SELECT to_char(w.week_start, 'YYYY-MM-DD') AS week_start, coalesce(n.decided_trips, 0)::integer AS decided_trips
       FROM generate_series(
              date_trunc('week', now() AT TIME ZONE 'Europe/Istanbul') - make_interval(weeks => $1::integer - 1),
              date_trunc('week', now() AT TIME ZONE 'Europe/Istanbul'),
              interval '7 days') AS w(week_start)
       LEFT JOIN platform.v_north_star_weekly n ON n.week_start = w.week_start::date
      ORDER BY w.week_start`,
    [weeks],
  );
  const counters = await client.query<{ event_name: string; dimension: string; n: string }>(
    `SELECT event_name, dimension, sum(count)::text AS n FROM platform.analytics_counter
      WHERE day > (now() AT TIME ZONE 'Europe/Istanbul')::date - $1::integer
      GROUP BY 1, 2 ORDER BY 1, 2`,
    [days],
  );
  const consented = await client.query<{ event_name: string; events: string; actors: string }>(
    `SELECT event_name, count(*)::text AS events, count(DISTINCT actor_ref)::text AS actors FROM platform.analytics_event
      WHERE occurred_at > now() - make_interval(days => $1::integer)
      GROUP BY 1 ORDER BY 1`,
    [days],
  );
  const events = ANALYTICS_EVENTS.map((name) => {
    const dims = counters.rows.filter((r) => r.event_name === name).map((r) => ({ dimension: r.dimension, count: Number(r.n) }));
    const c = consented.rows.find((r) => r.event_name === name);
    return {
      name,
      total: dims.reduce((sum, d) => sum + d.count, 0),
      byDimension: dims.filter((d) => d.dimension !== ''),
      consentedEvents: Number(c?.events ?? 0),
      consentedActors: Number(c?.actors ?? 0),
    };
  });
  return {
    generatedAt: new Date().toISOString(),
    weeks,
    days,
    northStar: northStar.rows.map((r) => ({ weekStart: r.week_start, decidedTrips: r.decided_trips })),
    events,
  };
}

export function formatAnalyticsReport(r: AnalyticsReport): string {
  const out: string[] = [];
  out.push(`North Star — haftalık karar verilmiş grup planı (son ${r.weeks} hafta, hafta başı pazartesi)`);
  for (const w of r.northStar) out.push(`  ${w.weekStart}  ${String(w.decidedTrips).padStart(6)}`);
  out.push('');
  out.push(`Olaylar — son ${r.days} gün (toplam: herkes, kişiye bağlanmaz; rızalı: olay satırı / farklı kişi)`);
  const width = Math.max(...r.events.map((e) => e.name.length));
  for (const e of r.events) {
    out.push(`  ${e.name.padEnd(width)}  ${String(e.total).padStart(8)}  rızalı ${String(e.consentedEvents).padStart(6)} / ${String(e.consentedActors).padStart(5)}`);
    for (const d of e.byDimension) out.push(`    ${d.dimension.padEnd(width - 2)}  ${String(d.count).padStart(8)}`);
  }
  out.push('');
  out.push(`Üretildi: ${r.generatedAt}`);
  return `${out.join('\n')}\n`;
}
