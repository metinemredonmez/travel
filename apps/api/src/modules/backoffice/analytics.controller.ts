// /admin/v1/analytics/* — operationId adminGetAnalyticsSummary, adminGetSearchDemand, adminGetPlaceQuestions (A-20 Raporlar; ADM-10, PLT-01,
// G-16). Yalnız toplu sayı: migrator sahipli fonksiyonlar (0071) kişi, plan, takma kimlik ve konum hücresi döndürmez;
// talep haritasında üçten az araması olan satır tek başına görünmez (DAT-01).
import { Controller, Get, Inject, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { sql } from 'kysely';
import { ANALYTICS_EVENTS } from '../../platform/analytics-events.js';
import type { Db } from '../../platform/database.js';
import type { FieldError } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { DATABASE } from '../../platform/tokens.js';
import { fail, intQuery } from './admin-paging.js';

/** Bundan az araması olan değer `other` satırında toplanır. */
export const DEMAND_MIN_GROUP = 3;

export interface AnalyticsSummaryView {
  generatedAt: string;
  weeks: number;
  days: number;
  firstDay: string;
  northStar: { weekStart: string; decidedTrips: number }[];
  events: {
    name: string;
    total: number;
    daily: number[];
    byDimension: { dimension: string; count: number }[];
    consentedEvents: number;
    consentedActors: number;
  }[];
}

export interface DemandRowView {
  key: string;
  label: string;
  searches: number;
  empty: number;
  uncovered: number;
}

export interface SearchDemandView {
  generatedAt: string;
  days: number;
  minGroupSize: number;
  totals: { searches: number; empty: number; uncovered: number; group: number; savedSearches: number };
  daily: { day: string; searches: number; empty: number }[];
  origins: DemandRowView[];
  regions: DemandRowView[];
  vibes: DemandRowView[];
  accommodation: DemandRowView[];
  drive: DemandRowView[];
}

export interface PlaceQuestionReportView {
  generatedAt: string;
  days: number;
  totals: { asked: number; answered: number; unanswered: number };
  topics: { topic: string; asked: number; unanswered: number }[];
  places: { placeId: string; placeName: string; topic: string; asked: number; unanswered: number }[];
}

interface QuestionRow {
  place_id: string | null;
  place_name: string | null;
  topic: string;
  asked: number;
  unanswered: number;
}

interface CounterRow {
  event_name: string;
  day: string;
  dimension: string;
  total: string;
}

interface DemandDbRow {
  dim: string;
  key: string;
  label: string;
  searches: number;
  empty: number;
  uncovered: number;
  extra: number;
}

const LAST = new Set(['other', 'unknown']);

/** Çoktan aza; toplama satırları (`other`, `unknown`) sonda. Sürüş süresi büyüklük sırasıyla. */
function rowsOf(rows: DemandDbRow[], dim: string): DemandRowView[] {
  return rows
    .filter((r) => r.dim === dim)
    .map((r) => ({ key: r.key, label: r.label, searches: r.searches, empty: r.empty, uncovered: r.uncovered }))
    .sort((a, b) => {
      const last = Number(LAST.has(a.key)) - Number(LAST.has(b.key));
      if (last !== 0) return last;
      if (dim === 'drive') return Number(a.key) - Number(b.key);
      return b.searches - a.searches || a.label.localeCompare(b.label, 'tr');
    });
}

@Controller('admin/v1/analytics')
export class AnalyticsController {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  @Get('summary')
  @AllowedQuery('weeks', 'days')
  async summary(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<AnalyticsSummaryView> {
    const errors: FieldError[] = [];
    const weeks = intQuery(raw, 'weeks', 1, 104, 8, errors);
    const days = intQuery(raw, 'days', 1, 90, 28, errors);
    if (errors.length > 0) throw fail(errors);
    const [north, counters, consented, dayList] = await Promise.all([
      sql<{ week_start: string; decided_trips: number }>`
        SELECT to_char(week_start, 'YYYY-MM-DD') AS week_start, decided_trips FROM platform.admin_north_star(${weeks}::int) ORDER BY 1`.execute(this.db),
      sql<CounterRow>`
        SELECT event_name, to_char(day, 'YYYY-MM-DD') AS day, dimension, total::text AS total
          FROM platform.admin_analytics_counters(${days}::int)`.execute(this.db),
      sql<{ event_name: string; events: string; actors: string }>`
        SELECT event_name, events::text AS events, actors::text AS actors FROM platform.admin_analytics_consented(${days}::int)`.execute(this.db),
      sql<{ day: string }>`
        SELECT to_char((now() AT TIME ZONE 'Europe/Istanbul')::date - n, 'YYYY-MM-DD') AS day
          FROM generate_series(${days}::int - 1, 0, -1) AS n`.execute(this.db),
    ]);
    const index = new Map(dayList.rows.map((d, i) => [d.day, i]));
    const events = ANALYTICS_EVENTS.map((name) => {
      const daily = dayList.rows.map(() => 0);
      const dims = new Map<string, number>();
      for (const c of counters.rows) {
        if (c.event_name !== name) continue;
        const i = index.get(c.day);
        // Gün dönümünde iki sorgu arasında kalan satır listenin dışına düşer; toplam ile günlük seri hep aynı kalır.
        if (i === undefined) continue;
        const n = Number(c.total);
        daily[i] = (daily[i] ?? 0) + n;
        if (c.dimension !== '') dims.set(c.dimension, (dims.get(c.dimension) ?? 0) + n);
      }
      const k = consented.rows.find((r) => r.event_name === name);
      return {
        name,
        total: daily.reduce((sum, n) => sum + n, 0),
        daily,
        byDimension: [...dims].map(([dimension, count]) => ({ dimension, count })).sort((a, b) => b.count - a.count || a.dimension.localeCompare(b.dimension)),
        consentedEvents: Number(k?.events ?? 0),
        consentedActors: Number(k?.actors ?? 0),
      };
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      generatedAt: new Date().toISOString(),
      weeks,
      days,
      firstDay: dayList.rows[0]?.day ?? '',
      northStar: north.rows.map((r) => ({ weekStart: r.week_start, decidedTrips: r.decided_trips })),
      events,
    };
  }

  @Get('demand')
  @AllowedQuery('days')
  async demand(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<SearchDemandView> {
    const errors: FieldError[] = [];
    const days = intQuery(raw, 'days', 1, 30, 30, errors);
    if (errors.length > 0) throw fail(errors);
    const [{ rows }, saved] = await Promise.all([
      sql<DemandDbRow>`SELECT * FROM platform.admin_search_demand(${days}::int, ${DEMAND_MIN_GROUP}::int)`.execute(this.db),
      sql<{ n: number }>`SELECT platform.admin_saved_search_count() AS n`.execute(this.db),
    ]);
    const total = rows.find((r) => r.dim === 'total');
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      generatedAt: new Date().toISOString(),
      days,
      minGroupSize: DEMAND_MIN_GROUP,
      totals: {
        searches: total?.searches ?? 0,
        empty: total?.empty ?? 0,
        uncovered: total?.uncovered ?? 0,
        group: total?.extra ?? 0,
        savedSearches: saved.rows[0]?.n ?? 0,
      },
      daily: rows
        .filter((r) => r.dim === 'day')
        .map((r) => ({ day: r.key, searches: r.searches, empty: r.empty }))
        .sort((a, b) => a.day.localeCompare(b.day)),
      origins: rowsOf(rows, 'origin'),
      regions: rowsOf(rows, 'region'),
      vibes: rowsOf(rows, 'vibe'),
      accommodation: rowsOf(rows, 'accommodation'),
      drive: rowsOf(rows, 'drive'),
    };
  }

  /** Tesis sorularının konuları (AI-06): hangi bilgi soruluyor, hangisi kayıtta yok. Soru metni hiçbir yerde yok. */
  @Get('place-questions')
  @AllowedQuery('days')
  async placeQuestions(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<PlaceQuestionReportView> {
    const errors: FieldError[] = [];
    const days = intQuery(raw, 'days', 1, 90, 30, errors);
    if (errors.length > 0) throw fail(errors);
    const { rows } = await sql<QuestionRow>`SELECT * FROM platform.admin_place_questions(${days}::int)`.execute(this.db);
    const topics = rows
      .filter((r) => r.place_id === null)
      .map((r) => ({ topic: r.topic, asked: r.asked, unanswered: r.unanswered }))
      .sort((a, b) => b.asked - a.asked || a.topic.localeCompare(b.topic));
    const sum = (key: 'asked' | 'unanswered'): number => topics.reduce((n, t) => n + t[key], 0);
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      generatedAt: new Date().toISOString(),
      days,
      totals: { asked: sum('asked'), answered: sum('asked') - sum('unanswered'), unanswered: sum('unanswered') },
      topics,
      places: rows
        .flatMap((r) => (r.place_id === null || r.place_name === null ? [] : [{ placeId: r.place_id, placeName: r.place_name, topic: r.topic, asked: r.asked, unanswered: r.unanswered }]))
        .sort((a, b) => b.unanswered - a.unanswered || b.asked - a.asked || a.placeName.localeCompare(b.placeName, 'tr')),
    };
  }
}
