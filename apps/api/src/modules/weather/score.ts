// Hava bileşeni ve durum (PRD §4.3, §4.6, RAD-06; 40 §11.1–11.2). Saf fonksiyonlar: aynı girdi aynı sonucu
// verir (PRD §4.3 deterministik sıralama). Radar (RAD-A) ve tesis hava sayfası aynı hesabı kullanır.
//
// Durum (RAD-06 AC3; 43-openapi WeatherStatus):
// - available: penceredeki her gün taze tahminle kapsanmış; stale: aynısı ama ≤ 12 saatlik eski tahminle;
// - partial: günlerin bir kısmı kapsanmış (ufuk dışı ya da veri eksik); out_of_range: hiçbir gün 16 günlük ufukta
//   değil; unavailable: tahmin yok (servis yok ya da kapalı).
// Ağırlık (RAD-06 AC1): kapsanan günlerin hepsi 0–7 gün içindeyse 1; 8–15. günden biri varsa 0,5 ve "düşük güven".
// Bileşen: kapsanan günün skoru, kapsanmayan gün nötr 0,5; pencerenin ortalaması.
// Fırtına (RAD-06 AC2): penceredeki herhangi bir saatte WMO 95–99 → toplam skordan en az 40 puan ceza.
import { dateRange, daysBetween, FULL_CONFIDENCE_LAST_LEAD, HORIZON_LAST_LEAD, hoursByDate, localHour, STORM_CODES } from './days.js';
import type { CellForecast, ForecastHour } from './forecast.js';

export type WeatherStatus = 'available' | 'stale' | 'partial' | 'out_of_range' | 'unavailable';
export type ActivityProfile = 'camping' | 'water_sports' | 'hiking' | 'indoor';

/** Skor kurallarının sürümü; radar `ranking_version` ile birlikte kaydeder (40 §11.1). */
export const WEATHER_SCORING_VERSION = 'wx-1';
export const NEUTRAL = 0.5;
export const STORM_PENALTY_POINTS = 40;
/** Bir günün kapsanmış sayılması için gereken en az saatlik nokta (Varsayım). */
const MIN_HOURS_PER_DAY = 12;
/** Gündüz saatleri (yerel): konfor skoru bu saatlerden hesaplanır (Varsayım). */
const DAY_START = 8;
const DAY_END = 20;

export interface WindowDay {
  date: string;
  /** Bugünden uzaklık (gün). */
  lead: number;
  /** Kapsanan günün saatleri; kapsanmayan gün için null. */
  hours: ForecastHour[] | null;
}

export interface WeatherWindow {
  status: WeatherStatus;
  lowConfidence: boolean;
  /** 1 (0–7 gün) ya da 0,5 (8–16 gün); bileşen ağırlığına radar uygular. */
  weightFactor: number;
  /** Kullanılan tahminin alındığı an; out_of_range ve unavailable'da null. */
  issuedAt: Date | null;
  days: WindowDay[];
}

export function assessWindow(cf: CellForecast | null, from: string, to: string, today: string): WeatherWindow {
  const byDate = cf ? hoursByDate(cf.forecast.hours) : new Map<string, ForecastHour[]>();
  const days: WindowDay[] = dateRange(from, to).map((date) => {
    const lead = daysBetween(today, date);
    const hours = byDate.get(date);
    const covered = lead >= 0 && lead <= HORIZON_LAST_LEAD && hours !== undefined && hours.length >= MIN_HOURS_PER_DAY;
    return { date, lead, hours: covered ? hours : null };
  });
  const covered = days.filter((d) => d.hours !== null);
  const anyInHorizon = days.some((d) => d.lead <= HORIZON_LAST_LEAD);
  const lowConfidence = covered.some((d) => d.lead > FULL_CONFIDENCE_LAST_LEAD);
  let status: WeatherStatus;
  if (covered.length === 0) status = !anyInHorizon ? 'out_of_range' : 'unavailable';
  else if (covered.length < days.length) status = 'partial';
  else status = cf?.freshness === 'stale' ? 'stale' : 'available';
  return {
    status,
    lowConfidence,
    weightFactor: lowConfidence ? 0.5 : 1,
    issuedAt: covered.length > 0 && cf ? cf.forecast.fetchedAt : null,
    days,
  };
}

interface Profile {
  /** Konforlu sıcaklık aralığı (°C); dışında 10 °C'de sıfıra iner. */
  temp: [number, number];
  /** Rüzgâr: altında tam konfor, üstünde sıfır (km/sa). */
  wind: [number, number];
  weights: { rain: number; temp: number; wind: number };
  /** Hava etkisinden bağımsız taban (kapalı mekân). */
  base: number;
}

// Varsayım (PRD §4.3: "rüzgâr kamp ve su sporları için ağır"); kapalı betada tıklama verisiyle ayarlanacak.
const PROFILES: Record<ActivityProfile, Profile> = {
  camping: { temp: [15, 27], wind: [20, 50], weights: { rain: 0.45, temp: 0.3, wind: 0.25 }, base: 0 },
  water_sports: { temp: [22, 32], wind: [15, 40], weights: { rain: 0.3, temp: 0.35, wind: 0.35 }, base: 0 },
  hiking: { temp: [10, 24], wind: [30, 60], weights: { rain: 0.5, temp: 0.3, wind: 0.2 }, base: 0 },
  indoor: { temp: [-90, 60], wind: [500, 500], weights: { rain: 0.2, temp: 0, wind: 0 }, base: 0.8 },
};

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** Saatlik konfor (0–1). Fırtına saati 0. */
export function hourComfort(h: ForecastHour, profileName: ActivityProfile): number {
  if (h.code !== null && STORM_CODES.has(h.code)) return 0;
  const p = PROFILES[profileName];
  const risk = h.precipProb !== null ? h.precipProb / 100 : (h.precipMm ?? 0) > 0.1 ? 1 : 0;
  const rain = h.precipMm !== null ? 0.6 * risk + 0.4 * Math.min(1, h.precipMm / 5) : risk;
  const [lo, hi] = p.temp;
  const tempOff = h.tempC < lo ? lo - h.tempC : h.tempC > hi ? h.tempC - hi : 0;
  const wind = Math.max(h.windKmh ?? 0, (h.gustKmh ?? 0) * 0.6);
  const [calm, max] = p.wind;
  const windComfort = wind <= calm ? 1 : clamp01(1 - (wind - calm) / (max - calm));
  return clamp01(p.base + p.weights.rain * (1 - rain) + p.weights.temp * clamp01(1 - tempOff / 10) + p.weights.wind * windComfort);
}

export function dayScore(hours: ForecastHour[], profile: ActivityProfile): number {
  const daytime = hours.filter((h) => {
    const hr = localHour(h.t);
    return hr >= DAY_START && hr <= DAY_END;
  });
  const used = daytime.length > 0 ? daytime : hours;
  return used.reduce((s, h) => s + hourComfort(h, profile), 0) / used.length;
}

export interface WeatherScore {
  /** Hava bileşeni 0–1 (nötr 0,5). */
  component: number;
  weightFactor: number;
  /** Toplam skordan düşülecek puan (RAD-06 AC2). */
  penaltyPoints: number;
  version: string;
}

export function scoreWindow(w: WeatherWindow, profile: ActivityProfile): WeatherScore {
  const values = w.days.map((d) => (d.hours === null ? NEUTRAL : dayScore(d.hours, profile)));
  const component = values.length > 0 ? values.reduce((s, v) => s + v, 0) / values.length : NEUTRAL;
  const storm = w.days.some((d) => d.hours?.some((h) => h.code !== null && STORM_CODES.has(h.code)) ?? false);
  return {
    component: Math.round(component * 1000) / 1000,
    weightFactor: w.weightFactor,
    penaltyPoints: storm ? STORM_PENALTY_POINTS : 0,
    version: WEATHER_SCORING_VERSION,
  };
}
