// GET /v1/places/{placeId}/weather sorgusu (43-openapi getPlaceWeather; INP-01). `from` ve `to` Türkiye takvim
// günü (YYYY-MM-DD). Varsayılan: bugünden başlayan 7 gün. Geçmiş gün ve 16 günden ileri tarih 422; 16. gün
// kabul edilir ama tahmin ufkunun dışındadır (`out_of_range`).
import type { FieldError } from '../../platform/problem.js';
import { addDays, daysBetween, isDate } from './days.js';

/** `to` için en uzak gün: bugün + 16 (43-openapi: "en fazla 16 gün ileri"). */
export const MAX_LEAD = 16;
const DEFAULT_SPAN = 6;

export interface WeatherWindowQuery {
  from: string;
  to: string;
}

function err(name: string, code: string, detail: string): FieldError {
  return { pointer: `#/query/${name}`, code, detail };
}

function date(name: string, value: unknown, errors: FieldError[]): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !isDate(value)) {
    errors.push(err(name, 'format', 'Tarih YYYY-AA-GG biçiminde geçerli bir gün olmalıdır.'));
    return null;
  }
  return value;
}

export function parseWeatherWindow(query: Record<string, unknown>, today: string): { window: WeatherWindowQuery | null; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const rawFrom = date('from', query.from, errors);
  const rawTo = date('to', query.to, errors);
  if (errors.length > 0) return { window: null, errors };
  const last = addDays(today, MAX_LEAD);
  const from = rawFrom ?? today;
  if (from < today) errors.push(err('from', 'min', 'Başlangıç bugünden önce olamaz.'));
  else if (from > last) errors.push(err('from', 'max', 'Başlangıç en fazla 16 gün ileri olabilir.'));
  const to = rawTo ?? (addDays(from, DEFAULT_SPAN) > last ? last : addDays(from, DEFAULT_SPAN));
  if (to > last) errors.push(err('to', 'max', 'Bitiş en fazla 16 gün ileri olabilir.'));
  // Başlangıç zaten geçersizse türetilmiş bitiş için ikinci bir hata üretilmez.
  else if (errors.length === 0 && daysBetween(from, to) < 0) errors.push(err('to', 'invariant', 'Bitiş başlangıçtan önce olamaz.'));
  return errors.length > 0 ? { window: null, errors } : { window: { from, to }, errors };
}
