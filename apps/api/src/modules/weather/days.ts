// Takvim günü yardımcıları ve günlük özet (PRD §4.6; 40 §11). Gün sınırları Europe/Istanbul'a göre; tahmin
// saatleri mutlak zamandır. Günlük özet sağlayıcıdan istenmez, saatlik veriden hesaplanır (tek kaynak).
import { type ForecastHour, WEATHER_TZ } from './forecast.js';

const DATE_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: WEATHER_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const HOUR_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: WEATHER_TZ, hour: '2-digit', hourCycle: 'h23' });

/** Saatin Türkiye takvim günü (YYYY-MM-DD). */
export function localDate(ms: number): string {
  return DATE_FMT.format(new Date(ms));
}

export function localHour(ms: number): number {
  return Number(HOUR_FMT.format(new Date(ms)));
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Geçerli takvim günü mü (ör. 2027-02-30 değil). */
export function isDate(v: string): boolean {
  const m = ISO_DATE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === v;
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** `to - from` gün farkı. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Tahmin ufku (RAD-06 AC1): bugün (0) dahil 16 gün; 0–7 tam güven, 8–15 düşük güven. */
export const HORIZON_LAST_LEAD = 15;
export const FULL_CONFIDENCE_LAST_LEAD = 7;

// Uyarı eşikleri. Varsayım (MGM eşikleri açık değil; 10-api-feasibility B1.2): kuvvetli yağış saatlik ≥ 7,6 mm
// (WMO "heavy rain" alt sınırı), günlük ≥ 25 mm ya da yoğun yağış kodu; kuvvetli rüzgâr ortalama ≥ 40 km/sa ya da
// hamle ≥ 60 km/sa; fırtına WMO 95–99 (gök gürültülü fırtına; 96/99 dolu).
export const STORM_CODES = new Set([95, 96, 97, 99]);
const HEAVY_RAIN_CODES = new Set([65, 67, 82]);
const HEAVY_RAIN_HOURLY_MM = 7.6;
const HEAVY_RAIN_DAILY_MM = 25;
const STRONG_WIND_KMH = 40;
const STRONG_GUST_KMH = 60;

export type DayAlert = 'heavy_rain' | 'strong_wind' | 'thunderstorm';

export interface DaySummary {
  date: string;
  tempMinC: number;
  tempMaxC: number;
  /** En yüksek saatlik yağış olasılığı; bilinmiyorsa 0 (spec alanı zorunlu). */
  precipProbabilityPct: number;
  precipMm: number;
  windKph: number;
  /** Günün en ağır WMO kodu (kodlar ağırlığa göre artar); yoksa alan boş. */
  conditionCode?: number;
  alerts: DayAlert[];
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

export function hourAlerts(h: ForecastHour): DayAlert[] {
  const out: DayAlert[] = [];
  if ((h.precipMm ?? 0) >= HEAVY_RAIN_HOURLY_MM || (h.code !== null && HEAVY_RAIN_CODES.has(h.code))) out.push('heavy_rain');
  if ((h.windKmh ?? 0) >= STRONG_WIND_KMH || (h.gustKmh ?? 0) >= STRONG_GUST_KMH) out.push('strong_wind');
  if (h.code !== null && STORM_CODES.has(h.code)) out.push('thunderstorm');
  return out;
}

export function summarizeDay(date: string, hours: ForecastHour[]): DaySummary {
  const temps = hours.map((h) => h.tempC);
  const precip = hours.reduce((s, h) => s + (h.precipMm ?? 0), 0);
  const probs = hours.map((h) => h.precipProb).filter((v): v is number => v !== null);
  const winds = hours.map((h) => h.windKmh).filter((v): v is number => v !== null);
  const codes = hours.map((h) => h.code).filter((v): v is number => v !== null);
  const alerts = new Set<DayAlert>(hours.flatMap(hourAlerts));
  if (precip >= HEAVY_RAIN_DAILY_MM) alerts.add('heavy_rain');
  const day: DaySummary = {
    date,
    tempMinC: round1(Math.min(...temps)),
    tempMaxC: round1(Math.max(...temps)),
    precipProbabilityPct: probs.length > 0 ? Math.max(...probs) : 0,
    precipMm: round1(precip),
    windKph: winds.length > 0 ? round1(Math.max(...winds)) : 0,
    alerts: (['heavy_rain', 'strong_wind', 'thunderstorm'] as const).filter((a) => alerts.has(a)),
  };
  if (codes.length > 0) day.conditionCode = Math.max(...codes);
  return day;
}

/** Saatleri Türkiye takvim gününe göre gruplar. */
export function hoursByDate(hours: ForecastHour[]): Map<string, ForecastHour[]> {
  const out = new Map<string, ForecastHour[]>();
  for (const h of hours) {
    const d = localDate(h.t);
    const list = out.get(d);
    if (list) list.push(h);
    else out.set(d, [h]);
  }
  return out;
}
