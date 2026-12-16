// Plan hava uyarısı (NOT-J; PRD §11 "Tarih geldi, hava uyarısı"). Saf fonksiyonlar.
// - Eşikler PRD'deki başlangıç değerleridir (ürün varsayımı, betada ayarlanır; admin ayarı admin aşamasında): günün en
//   yüksek saatlik rüzgârı ≥ 50 km/sa ya da en yüksek saatlik yağış olasılığı ≥ %70. Resmî meteorolojik uyarı kaynağı
//   doğrulanmadı; kullanılmıyor.
// - Uyarı kümesi imzası gün ve türlerden (değerlerden değil) üretilir: aynı günler ve türler ertesi gün tekrar
//   gönderilmez; yeni bir gün ya da tür eklenirse yeniden gönderilir.
import { createHash } from 'node:crypto';
import type { WeatherAlertDay } from '../../platform/events.js';

export const WEATHER_ALERT_WIND_KMH = 50;
export const WEATHER_ALERT_PRECIP_PCT = 70;
/** Olay yükündeki en çok gün (tahmin ufku 16 gün). */
const MAX_DAYS = 16;

export interface WeatherWatchRow {
  trip_id: string;
  decision_id: string;
  day: string;
  wind_kmh: number | null;
  precip_pct: number | null;
}

export interface TripWeatherAlert {
  tripId: string;
  decisionId: string;
  days: WeatherAlertDay[];
  signature: string;
}

/** Plan başına eşiği aşan günler ve küme imzası; eşik altı gün yük dışı. */
export function weatherAlerts(rows: readonly WeatherWatchRow[]): TripWeatherAlert[] {
  const byTrip = new Map<string, TripWeatherAlert>();
  for (const r of rows) {
    const day: WeatherAlertDay = { date: r.day };
    if (r.wind_kmh !== null && r.wind_kmh >= WEATHER_ALERT_WIND_KMH) day.windKmh = Math.min(400, Math.round(r.wind_kmh));
    if (r.precip_pct !== null && r.precip_pct >= WEATHER_ALERT_PRECIP_PCT) day.precipPct = Math.min(100, Math.round(r.precip_pct));
    if (day.windKmh === undefined && day.precipPct === undefined) continue;
    const key = `${r.trip_id}:${r.decision_id}`;
    const alert = byTrip.get(key) ?? { tripId: r.trip_id, decisionId: r.decision_id, days: [], signature: '' };
    alert.days.push(day);
    byTrip.set(key, alert);
  }
  const out: TripWeatherAlert[] = [];
  for (const alert of byTrip.values()) {
    alert.days.sort((a, b) => a.date.localeCompare(b.date));
    alert.days = alert.days.slice(0, MAX_DAYS);
    const canonical = alert.days.map((d) => `${d.date}:${d.windKmh !== undefined ? 'w' : ''}${d.precipPct !== undefined ? 'r' : ''}`).join('|');
    alert.signature = createHash('sha256').update(canonical).digest('hex').slice(0, 32);
    out.push(alert);
  }
  return out;
}
