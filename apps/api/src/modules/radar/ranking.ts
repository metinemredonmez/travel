// Sıralama sürümünün okunması (PRD §4.3; 41 radar.ranking_version). Ağırlıklar ve parametreler veritabanındaki
// etkin sürümden gelir; kod yalnız biçimi doğrular. Bozuk ya da hava modülüyle uyuşmayan sürümle arama yapılmaz
// (EXC-01: varsayılan değerle sessizce devam edilmez; çağıran 503 döner).
import { FULL_CONFIDENCE_LAST_LEAD, HORIZON_LAST_LEAD } from '../weather/index.js';

export interface Weights {
  vibe: number;
  weather: number;
  budget: number;
  drive: number;
  freshness: number;
  diversity: number;
}

export interface RankingParams {
  weatherLowConfidenceFactor: number;
  weatherNeutral: number;
  stormPenaltyPoints: number;
  unknownRequiredTagPenalty: number;
  budgetFullRatio: number;
  budgetZeroRatio: number;
  budgetNeutral: number;
  driveExponent: number;
  groupDriveMinWeight: number;
  semanticBlendMax: number;
}

export interface Ranking {
  version: number;
  weights: Weights;
  params: RankingParams;
}

export interface RankingRow {
  version: number;
  w_vibe: string;
  w_weather: string;
  w_budget: string;
  w_drive: string;
  w_freshness: string;
  w_diversity: string;
  params: unknown;
}

/** Parametre adı → [alt, üst] sınır (kapalı aralık). */
const PARAM_RANGES: Record<keyof RankingParams, [number, number]> = {
  weatherLowConfidenceFactor: [0, 1],
  weatherNeutral: [0, 1],
  stormPenaltyPoints: [0, 100],
  unknownRequiredTagPenalty: [0, 1],
  budgetFullRatio: [0, 10],
  budgetZeroRatio: [0, 10],
  budgetNeutral: [0, 1],
  driveExponent: [0.1, 10],
  groupDriveMinWeight: [0, 1],
  semanticBlendMax: [0, 1],
};

function weight(v: string): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
}

/** Geçersizse null. Ufuk parametreleri hava modülünün sabitleriyle aynı olmalı (tek doğruluk kaynağı). */
export function parseRanking(row: RankingRow): Ranking | null {
  const w = {
    vibe: weight(row.w_vibe),
    weather: weight(row.w_weather),
    budget: weight(row.w_budget),
    drive: weight(row.w_drive),
    freshness: weight(row.w_freshness),
    diversity: weight(row.w_diversity),
  };
  const values = Object.values(w);
  if (values.some((v) => v === null)) return null;
  const sum = (values as number[]).reduce((s, v) => s + v, 0);
  if (Math.abs(sum - 1) > 1e-9) return null;

  if (typeof row.params !== 'object' || row.params === null || Array.isArray(row.params)) return null;
  const raw = row.params as Record<string, unknown>;
  if (raw.weatherFullConfidenceLastLead !== FULL_CONFIDENCE_LAST_LEAD || raw.weatherHorizonLastLead !== HORIZON_LAST_LEAD) return null;
  const params = {} as RankingParams;
  for (const [key, [lo, hi]] of Object.entries(PARAM_RANGES) as [keyof RankingParams, [number, number]][]) {
    const v = raw[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return null;
    params[key] = v;
  }
  if (params.budgetFullRatio >= params.budgetZeroRatio) return null;
  return { version: row.version, weights: w as Weights, params };
}
