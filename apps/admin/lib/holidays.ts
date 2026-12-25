// A-24 Tatil takvimi (G-13; RAD-13): formun okunması ve süzme. Kural sunucudadır (backoffice/catalog/holidays.controller.ts);
// burada yanlış gün gönderilmeden yakalanır. lib/holidays.test.ts denetler.
import type { Holiday, HolidayInput } from './api';

export const HOLIDAY_KINDS = ['national', 'religious', 'administrative'] as const satisfies readonly Holiday['kind'][];
export const HOLIDAY_MAX_DAYS = 14;
export const HOLIDAY_NAME = { min: 3, max: 80 } as const;
export const HOLIDAY_SOURCE = { min: 3, max: 300 } as const;
const DAY = 86_400_000;

export interface HolidayForm {
  nameTr: string;
  nameEn: string;
  kind: Holiday['kind'];
  startsOn: string;
  endsOn: string;
  eveHalfDay: boolean;
  source: string;
}
export type HolidayIssue = 'name' | 'date' | 'order' | 'long' | 'source';
export type HolidayIssues = Partial<Record<keyof HolidayForm, HolidayIssue>>;

export const holidayForm = (x: Holiday | null, kind: Holiday['kind'] = 'national'): HolidayForm => ({
  nameTr: x?.nameTr ?? '', nameEn: x?.nameEn ?? '', kind: x?.kind ?? kind, startsOn: x?.startsOn ?? '', endsOn: x?.endsOn ?? '', eveHalfDay: x?.eveHalfDay ?? false, source: x?.source ?? '',
});

/** Başlangıç ve son gün dahil. */
export const dayCount = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;

/** İlk gün seçilince son gün de o güne gelir (tek günlük tatil en sık durum); sonradan ileri alınan son gün korunur. */
export function withStart(f: Pick<HolidayForm, 'startsOn' | 'endsOn'>, startsOn: string): Pick<HolidayForm, 'startsOn' | 'endsOn'> {
  return { startsOn, endsOn: f.endsOn === '' || f.endsOn === f.startsOn || (startsOn !== '' && f.endsOn < startsOn) ? startsOn : f.endsOn };
}

export function readHoliday(f: HolidayForm): { value: HolidayInput; issues: HolidayIssues } {
  const value: HolidayInput = { ...f, nameTr: f.nameTr.trim(), nameEn: f.nameEn.trim(), source: f.source.trim() };
  const issues: HolidayIssues = {};
  for (const k of ['nameTr', 'nameEn'] as const) if (value[k].length < HOLIDAY_NAME.min) issues[k] = 'name';
  if (f.startsOn === '') issues.startsOn = 'date';
  if (f.endsOn === '') issues.endsOn = 'date';
  else if (f.startsOn !== '' && f.endsOn < f.startsOn) issues.endsOn = 'order';
  else if (f.startsOn !== '' && dayCount(f.startsOn, f.endsOn) > HOLIDAY_MAX_DAYS) issues.endsOn = 'long';
  if (value.source.length < HOLIDAY_SOURCE.min) issues.source = 'source';
  return { value, issues };
}

/** Listedeki yıllar; birden çok yıla yayılan tatil başladığı yılda sayılır. */
export const holidayYears = (items: readonly Pick<Holiday, 'startsOn'>[]): string[] => [...new Set(items.map((x) => x.startsOn.slice(0, 4)))].sort();

export function filterHolidays<T extends Pick<Holiday, 'startsOn' | 'kind' | 'status'>>(items: readonly T[], f: { year: string; kind: string; status: string }): T[] {
  return items.filter((x) => (f.year === '' || x.startsOn.startsWith(`${f.year}-`)) && (f.kind === '' || x.kind === f.kind) && (f.status === '' || x.status === f.status));
}
