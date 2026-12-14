// Oylamanın saf kuralları (GRP-06 AC1–AC4, GRP-07 AC3; PRD §6.2; 43-openapi Poll, PollCreateInput, VotesInput).
// Veritabanı ve saat yok: "bugün" ve "şimdi" çağırandan gelir. Takvim Europe/Istanbul'a göredir.
import type { Schemas } from '@travel/contract';
import type { FieldError } from '../../platform/problem.js';

export const POLL_TZ = 'Europe/Istanbul';
/** GRP-06 AC1: tarih oylamasında 1–10 seçenek. */
export const MAX_DATE_OPTIONS = 10;
/** GRP-07 AC1: plan oylamasında en çok 8 seçenek. */
export const MAX_PLAN_OPTIONS = 8;
/** Seçenek en çok bir yıl ileride başlar (Varsayım; 43-api GRP-06 notu). */
export const MAX_OPTION_LEAD_DAYS = 365;
/** Seçenek en çok 31 gün sürer (veritabanında `poll_option_kind_ck`). */
export const MAX_OPTION_SPAN_DAYS = 31;
/** Son tarih en çok 90 gün ileride (Varsayım). */
export const MAX_CLOSE_DAYS = 90;

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const DAY_FORMAT = new Intl.DateTimeFormat('en-CA', { timeZone: POLL_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

export type DateValue = 'yes' | 'maybe' | 'no';

function fieldError(pointer: string, code: string, detail: string): FieldError {
  return { pointer, code, detail };
}

/** İstanbul takvimindeki gün (YYYY-AA-GG). */
export function istanbulDate(ms: number): string {
  return DAY_FORMAT.format(new Date(ms));
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** "15–16 Mayıs", "30 Mayıs – 1 Haziran", "15 Mayıs"; yıl yalnız aralık yıl değiştiriyorsa yazılır. */
export function dateLabel(start: string, end: string): string {
  const [sy, sm, sd] = start.split('-').map(Number) as [number, number, number];
  const [ey, em, ed] = end.split('-').map(Number) as [number, number, number];
  const month = (m: number) => MONTHS[m - 1] ?? '';
  if (start === end) return `${sd} ${month(sm)}`;
  if (sy !== ey) return `${sd} ${month(sm)} ${sy} – ${ed} ${month(em)} ${ey}`;
  if (sm === em) return `${sd}–${ed} ${month(sm)}`;
  return `${sd} ${month(sm)} – ${ed} ${month(em)}`;
}

/** Tarih seçeneği (AC1): başlangıç bugün ya da sonrası, en çok bir yıl ileride; bitiş başlangıçtan önce değil. */
export function dateOptionErrors(input: { startDate: string; endDate: string }, today: string, pointer: string): FieldError[] {
  const errors: FieldError[] = [];
  if (!validDate(input.startDate)) errors.push(fieldError(`${pointer}/startDate`, 'format', 'Geçerli bir tarih girin.'));
  if (!validDate(input.endDate)) errors.push(fieldError(`${pointer}/endDate`, 'format', 'Geçerli bir tarih girin.'));
  if (errors.length > 0) return errors;
  if (input.startDate < today) errors.push(fieldError(`${pointer}/startDate`, 'min', 'Başlangıç tarihi geçmişte olamaz.'));
  else if (daysBetween(today, input.startDate) > MAX_OPTION_LEAD_DAYS) {
    errors.push(fieldError(`${pointer}/startDate`, 'max', 'Başlangıç tarihi en çok bir yıl ileride olabilir.'));
  }
  if (input.endDate < input.startDate) errors.push(fieldError(`${pointer}/endDate`, 'invariant', 'Bitiş tarihi başlangıçtan önce olamaz.'));
  else if (daysBetween(input.startDate, input.endDate) > MAX_OPTION_SPAN_DAYS) {
    errors.push(fieldError(`${pointer}/endDate`, 'max', `Bir seçenek en çok ${MAX_OPTION_SPAN_DAYS} gün sürebilir.`));
  }
  return errors;
}

/** Son tarih (AC4): gelecekte ve en çok 90 gün ileride. `null` son tarihi kaldırır. */
export function closesAtError(value: string | null | undefined, now: number, pointer = '/closesAt'): FieldError | null {
  if (value === undefined || value === null) return null;
  const ms = RFC3339.test(value) ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(ms)) return fieldError(pointer, 'format', 'Geçerli bir tarih ve saat girin.');
  if (ms <= now) return fieldError(pointer, 'min', 'Son tarih gelecekte olmalıdır.');
  if (ms > now + MAX_CLOSE_DAYS * 86_400_000) return fieldError(pointer, 'max', `Son tarih en çok ${MAX_CLOSE_DAYS} gün ileride olabilir.`);
  return null;
}

export interface Tally {
  yes: number;
  maybe: number;
  no: number;
  points: number;
  firstChoices: number;
}

export const EMPTY_TALLY: Tally = { yes: 0, maybe: 0, no: 0, points: 0, firstChoices: 0 };

export interface RankableDateOption {
  id: string;
  startDate: string;
  endDate: string;
}

export interface RankablePlanOption {
  id: string;
  createdAt: number;
}

/**
 * Tarih sonucu (AC3): önce az "Uygun değil", sonra çok "Uygun"; eşitlikte erken tarih önde. İkisi de eşit
 * seçenekler aynı sırayı paylaşır (1, 1, 3 …); dizinin ilk elemanı öndeki seçenektir.
 */
export function rankDateResults(options: readonly RankableDateOption[], tallies: ReadonlyMap<string, Tally>): Schemas['PollOptionResult'][] {
  const rows = options.map((o) => ({ o, t: tallies.get(o.id) ?? EMPTY_TALLY }));
  rows.sort(
    (x, y) =>
      x.t.no - y.t.no ||
      y.t.yes - x.t.yes ||
      (x.o.startDate < y.o.startDate ? -1 : x.o.startDate > y.o.startDate ? 1 : 0) ||
      (x.o.endDate < y.o.endDate ? -1 : x.o.endDate > y.o.endDate ? 1 : 0) ||
      (x.o.id < y.o.id ? -1 : 1),
  );
  return rows.map(({ o, t }) => ({
    optionId: o.id,
    rank: 1 + rows.filter((r) => r.t.no < t.no || (r.t.no === t.no && r.t.yes > t.yes)).length,
    yes: t.yes,
    maybe: t.maybe,
    no: t.no,
  }));
}

/** Plan sonucu (GRP-07 AC3): puan toplamı (3/2/1), eşitlikte daha çok birinci tercih; sonra eklenme sırası. */
export function rankPlanResults(options: readonly RankablePlanOption[], tallies: ReadonlyMap<string, Tally>): Schemas['PollOptionResult'][] {
  const rows = options.map((o) => ({ o, t: tallies.get(o.id) ?? EMPTY_TALLY }));
  rows.sort((x, y) => y.t.points - x.t.points || y.t.firstChoices - x.t.firstChoices || x.o.createdAt - y.o.createdAt || (x.o.id < y.o.id ? -1 : 1));
  return rows.map(({ o, t }) => ({
    optionId: o.id,
    rank: 1 + rows.filter((r) => r.t.points > t.points || (r.t.points === t.points && r.t.firstChoices > t.firstChoices)).length,
    points: t.points,
    firstChoices: t.firstChoices,
  }));
}

/** Tarih oyu (AC2): her seçenekte en çok bir oy; seçenek bu oylamanın etkin seçeneği olmalı. */
export function dateVoteErrors(votes: readonly { optionId: string; value: DateValue }[], optionIds: ReadonlySet<string>): FieldError[] {
  const errors: FieldError[] = [];
  const seen = new Set<string>();
  votes.forEach((v, i) => {
    if (seen.has(v.optionId)) errors.push(fieldError(`/votes/${i}/optionId`, 'invariant', 'Bir seçeneğe tek oy verilir.'));
    else if (!optionIds.has(v.optionId)) errors.push(fieldError(`/votes/${i}/optionId`, 'reference_not_found', 'Seçenek bu oylamada bulunamadı.'));
    seen.add(v.optionId);
  });
  return errors;
}

/** Plan oyu (GRP-07 AC3): en çok 3 seçenek, sıralar ve seçenekler tekrarsız. */
export function planVoteErrors(rankings: readonly { optionId: string; rank: number }[], optionIds: ReadonlySet<string>): FieldError[] {
  const errors: FieldError[] = [];
  const options = new Set<string>();
  const ranks = new Set<number>();
  rankings.forEach((r, i) => {
    if (options.has(r.optionId)) errors.push(fieldError(`/rankings/${i}/optionId`, 'invariant', 'Bir seçenek bir kez sıralanır.'));
    else if (!optionIds.has(r.optionId)) errors.push(fieldError(`/rankings/${i}/optionId`, 'reference_not_found', 'Seçenek bu oylamada bulunamadı.'));
    if (ranks.has(r.rank)) errors.push(fieldError(`/rankings/${i}/rank`, 'invariant', 'Her sıra bir kez kullanılır.'));
    options.add(r.optionId);
    ranks.add(r.rank);
  });
  return errors;
}
