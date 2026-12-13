// Zaman penceresi kuralları (PRD §4.1, Ek A.4; RAD-01 AC2). Saf fonksiyonlar; "şimdi" çağırandan gelir.
// - Takvim Europe/Istanbul'a göredir. Yerel saat → mutlak an dönüşümü, o andaki ofseti Intl'den okur (Türkiye
//   2016'dan beri UTC+3, ama kural koda gömülmez).
// - Hazır seçim: Cumartesi 09:00 – Pazar 19:00. "Bu hafta sonu" hafta içinde gelen hafta sonudur; hafta sonu
//   başladıysa başlangıç bir sonraki tam saate çekilir, 4 saatten az kaldıysa 422 `window_passed`.
//   "Gelecek hafta sonu" bundan 7 gün sonrasıdır.
// - Açık aralık: başlangıç ≥ şimdi (5 dk saat farkı payı), başlangıç günü ≤ bugün + 60, süre ≥ 4 saat, en çok
//   3 takvim gecesi. Saniyeler atılır (aynı dakikadaki aramalar aynı pencereyi üretir).
import type { FieldError } from '../../platform/problem.js';

export const RADAR_TZ = 'Europe/Istanbul';
export const MIN_WINDOW_MS = 4 * 3_600_000;
export const MAX_LEAD_DAYS = 60;
export const MAX_NIGHTS = 3;
export const CLOCK_SKEW_MS = 5 * 60_000;
export const PRESET_START_HOUR = 9;
export const PRESET_END_HOUR = 19;

const PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: RADAR_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
});
const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
// RFC 3339 tarih-saat; saniye zorunlu, kesir en çok 3 hane, saat dilimi zorunlu.
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

export interface LocalParts {
  date: string;
  /** 1 = Pazartesi … 7 = Pazar. */
  weekday: number;
  hour: number;
  minute: number;
  offsetMinutes: number;
}

export function localParts(ms: number): LocalParts {
  const p = Object.fromEntries(PARTS.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const offset = /GMT([+-])(\d{2}):(\d{2})/.exec(p.timeZoneName ?? '');
  const offsetMinutes = offset ? (offset[1] === '-' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) : 0;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    weekday: WEEKDAYS[p.weekday ?? ''] ?? 0,
    hour: Number(p.hour),
    minute: Number(p.minute),
    offsetMinutes,
  };
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** İstanbul duvar saatini mutlak ana çevirir. */
export function zonedToUtc(date: string, hour: number, minute = 0): number {
  const wall = Date.parse(`${date}T00:00:00Z`) + (hour * 60 + minute) * 60_000;
  let ms = wall - localParts(wall).offsetMinutes * 60_000;
  // Ofset değişim gününde ilk tahmin yanlış ofseti okumuş olabilir; ikinci okuma düzeltir.
  ms = wall - localParts(ms).offsetMinutes * 60_000;
  return ms;
}

/** Pencerenin kapsadığı takvim gecesi: bitiş anı tam gece yarısıysa o gece sayılmaz. */
export function nightsIn(startMs: number, endMs: number): number {
  return daysBetween(localParts(startMs).date, localParts(endMs - 1).date);
}

export interface ResolvedWindow {
  start: number;
  end: number;
  nights: number;
}

export type WindowInput = { preset: 'this_weekend' | 'next_weekend' } | { start: string; end: string };
export type WindowResult = { ok: true; window: ResolvedWindow } | { ok: false; errors: FieldError[] };

function fail(pointer: string, code: string, detail: string): WindowResult {
  return { ok: false, errors: [{ pointer, code, detail }] };
}

function ceilToHour(ms: number): number {
  return Math.ceil(ms / 3_600_000) * 3_600_000;
}

function presetWindow(preset: 'this_weekend' | 'next_weekend', now: number): WindowResult {
  const today = localParts(now);
  // Pazar günü "bu hafta sonu" dünkü Cumartesi'den başlar.
  const saturday = addDays(today.date, today.weekday === 7 ? -1 : 6 - today.weekday);
  const sat = preset === 'next_weekend' ? addDays(saturday, 7) : saturday;
  let start = zonedToUtc(sat, PRESET_START_HOUR);
  const end = zonedToUtc(addDays(sat, 1), PRESET_END_HOUR);
  if (start < now) start = ceilToHour(now);
  if (end - start < MIN_WINDOW_MS) {
    return fail('/timeWindow/preset', 'window_passed', 'Bu hafta sonu bitmek üzere; "Gelecek hafta sonu"nu ya da tarih seçin.');
  }
  return { ok: true, window: { start, end, nights: nightsIn(start, end) } };
}

function parseInstant(value: string): number | null {
  if (!RFC3339.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : Math.floor(ms / 60_000) * 60_000;
}

export function resolveTimeWindow(input: WindowInput, now: number): WindowResult {
  if ('preset' in input) return presetWindow(input.preset, now);
  const errors: FieldError[] = [];
  const start = parseInstant(input.start);
  const end = parseInstant(input.end);
  if (start === null) errors.push({ pointer: '/timeWindow/start', code: 'format', detail: 'Tarih-saat beklenen biçimde değil.' });
  if (end === null) errors.push({ pointer: '/timeWindow/end', code: 'format', detail: 'Tarih-saat beklenen biçimde değil.' });
  if (start === null || end === null) return { ok: false, errors };

  if (start < now - CLOCK_SKEW_MS) {
    errors.push({ pointer: '/timeWindow/start', code: 'min', detail: 'Başlangıç geçmişte olamaz.' });
  }
  if (daysBetween(localParts(now).date, localParts(start).date) > MAX_LEAD_DAYS) {
    errors.push({ pointer: '/timeWindow/start', code: 'max', detail: 'En çok 60 gün sonrası için arama yapılabilir.' });
  }
  if (end <= start) {
    errors.push({ pointer: '/timeWindow/end', code: 'invariant', detail: 'Bitiş başlangıçtan sonra olmalı.' });
  } else if (end - start < MIN_WINDOW_MS) {
    errors.push({ pointer: '/timeWindow/end', code: 'min', detail: 'En az 4 saatlik bir aralık seçin.' });
  } else if (nightsIn(start, end) > MAX_NIGHTS) {
    errors.push({ pointer: '/timeWindow/end', code: 'max', detail: 'En çok 3 gecelik bir aralık seçilebilir.' });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, window: { start, end, nights: nightsIn(start, end) } };
}
