// Tesisin gökyüzü, hava kalitesi, deniz ve doğa uyarısı bilgilerinin ekrandaki karşılığı (WX-02, WX-03). Saf işlevler.
import type { Schemas } from '@travel/contract';

export type Conditions = Schemas['PlaceConditions'];
export type NatureAlert = Schemas['NatureAlert'];
type Sky = Conditions['sky'][number];
type Air = Conditions['air']['days'][number];
type Sea = Conditions['sea']['days'][number];

const CLOCK = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
const NUMBER = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
export const clock = (iso: string): string => CLOCK.format(new Date(iso));

const STARS: Record<Sky['stargazing'], string> = { good: 'Uygun', fair: 'Kısmen uygun', poor: 'Uygun değil', unknown: 'Belli değil' };
const STARS_WHY: Record<Sky['stargazingReason'], string> = {
  clear_dark: 'açık ve karanlık', moonlight: 'ay ışığı var', cloudy: 'bulutlu', no_forecast: 'bulut tahmini yok', no_darkness: 'tam karanlık olmuyor',
};
const AIR: Record<NonNullable<Air['category']>, string> = {
  good: 'İyi', fair: 'Makul', moderate: 'Orta', poor: 'Kötü', very_poor: 'Çok kötü', extremely_poor: 'Aşırı kötü',
};
const POLLEN: Record<Air['pollen'][number]['type'], string> = {
  alder: 'kızılağaç', birch: 'huş', grass: 'çimen', mugwort: 'pelin', olive: 'zeytin', ragweed: 'ambrosya',
};

export const starsText = (s: Sky): string => `${STARS[s.stargazing]} (${STARS_WHY[s.stargazingReason]})`;
export const darkText = (s: Sky): string => (s.darkFrom && s.darkUntil ? `${clock(s.darkFrom)}–${clock(s.darkUntil)}` : '—');
export const airText = (a: Air | undefined): string => (a?.category ? AIR[a.category] : '—');
export const pollenText = (a: Air | undefined): string => a?.pollen.map((p) => POLLEN[p.type]).join(', ') || '—';
export const waveText = (s: Sea | undefined): string => (s?.waveHeightMaxM == null ? '—' : `${NUMBER.format(s.waveHeightMaxM)} m`);
export const waterText = (s: Sea | undefined): string => (s?.waterTempC == null ? '—' : `${NUMBER.format(s.waterTempC)}°`);

const STATUS: Partial<Record<Conditions['air']['status'], string>> = {
  stale: 'eski; yenisi alınamadı', out_of_range: 'bu günler için henüz yok', unavailable: 'şu an alınamıyor',
};

/** Bölümlerin durumu, yalnız söylenecek bir şey varsa. */
export function conditionNotes(c: Conditions): string[] {
  const out: string[] = [];
  const air = STATUS[c.air.status];
  const sea = STATUS[c.sea.status];
  if (air) out.push(`Hava kalitesi ${air}.`);
  if (sea) out.push(`Deniz bilgisi ${sea}.`);
  return out;
}

const HOUR_STEP = 3;
/** Saatlik tahmin, güne göre ve üç saatte bir. */
export function hoursByDay(hourly: Schemas['PlaceWeather']['hourly']): { day: string; hours: Schemas['PlaceWeather']['hourly'] }[] {
  const days = new Map<string, Schemas['PlaceWeather']['hourly']>();
  for (const h of hourly) {
    const local = new Date(Date.parse(h.time) + 3 * 3_600_000).toISOString();
    if (Number(local.slice(11, 13)) % HOUR_STEP !== 0) continue;
    const day = local.slice(0, 10);
    days.set(day, [...(days.get(day) ?? []), h]);
  }
  return [...days].map(([day, hours]) => ({ day, hours }));
}

/** Yalnız http(s) adresi bağlantı olur; kaynak adresi panelden girilir. */
export function httpUrl(value: string | null | undefined): string | null {
  return value && /^https?:\/\//i.test(value) ? value : null;
}

/** Tesisin bildirdiği kapora ve iptal kuralı (PLC-03). */
export function policyLines(p: Schemas['BookingPolicy'] | null | undefined): string[] {
  if (!p) return [];
  const out: string[] = [];
  if (p.depositPercent === 0) out.push('Kapora istenmiyor.');
  else if (p.depositPercent !== null) out.push(`Kapora: %${p.depositPercent}${p.depositDueDays === null ? '' : p.depositDueDays === 0 ? ', giriş gününe kadar gönderilir' : `, girişten en geç ${p.depositDueDays} gün önce gönderilir`}.`);
  if (p.freeCancellationDays !== null) out.push(p.freeCancellationDays === 0 ? 'Giriş gününe kadar ücretsiz iptal.' : `Girişten ${p.freeCancellationDays} gün öncesine kadar ücretsiz iptal.`);
  return out;
}
