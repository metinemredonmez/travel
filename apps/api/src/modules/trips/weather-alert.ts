// Plan hava uyarısı (NOT-J; PRD §11 "Tarih geldi, hava uyarısı"). Saf fonksiyonlar.
// - Eşikler platform/trip-weather.ts'te (B planıyla ortak): günün en yüksek saatlik rüzgârı ≥ 50 km/sa ya da en yüksek
//   saatlik yağış olasılığı ≥ %70. Resmî meteorolojik uyarı kaynağı doğrulanmadı; kullanılmıyor.
// - Uyarı kümesi imzası gün ve türlerden (değerlerden değil) üretilir: aynı günler ve türler ertesi gün tekrar
//   gönderilmez; yeni bir gün ya da tür eklenirse yeniden gönderilir.
import { createHash } from 'node:crypto';
import type { WeatherAlertDay } from '../../platform/events.js';
import { weatherBreach } from '../../platform/trip-weather.js';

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
    const over = weatherBreach(r.wind_kmh, r.precip_pct);
    if (over === null) continue;
    const day: WeatherAlertDay = { date: r.day };
    if (over.windKmh !== null) day.windKmh = over.windKmh;
    if (over.precipPct !== null) day.precipPct = over.precipPct;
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
