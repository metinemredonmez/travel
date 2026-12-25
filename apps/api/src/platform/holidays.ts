// Resmî tatil takvimi hesapları (RAD-13, G-13). Saf fonksiyonlar: kullanıcı API'si (radar), AI eşlemesi ve yönetim paneli aynı
// sonucu üretir. Satırlar catalog.v_holiday'den gelir; "bugün" çağırandan.
// - Tatil bloğu: art arda gelen hafta sonu, resmî tatil ve yarım günler. Uzun hafta sonu: içinde resmî tatil olan ve en az
//   3 tam tatil günü taşıyan blok; bir iş günü izinle başka bir bloğa bağlanıyorsa birleştirilir (en çok 1 izin günü).
// - Bayram fiyatı: hafta içine denk gelen tatili taşıyan bloğun günleri `holiday` sayılır.

/** Etkin resmî tatil; `eveHalfDay`: başlangıçtan önceki gün 13.00'ten sonra tatil. */
export interface PublishedHoliday {
  id: string;
  nameTr: string;
  startsOn: string;
  endsOn: string;
  eveHalfDay: boolean;
}

const DAY_MS = 86_400_000;

function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Takvimin ileriye bakışı: bir yıl ve bir ay, gelecek yılın aynı bayramı da görünsün. */
export const CALENDAR_HORIZON_DAYS = 400;
export const MAX_LONG_WEEKENDS = 20;
const MIN_FULL_DAYS = 3;

export interface LongWeekend {
  startsOn: string;
  endsOn: string;
  days: number;
  halfDays: string[];
  leaveDays: string[];
  holidays: PublishedHoliday[];
}

type Day = 'full' | 'half' | 'work';

const isWeekend = (date: string): boolean => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 || d === 6;
};

export class HolidayCalendar {
  private readonly byDay = new Map<string, PublishedHoliday[]>();
  private readonly halves = new Set<string>();

  constructor(holidays: readonly PublishedHoliday[]) {
    for (const h of holidays) {
      for (let d = h.startsOn; d <= h.endsOn; d = addDays(d, 1)) this.byDay.set(d, [...(this.byDay.get(d) ?? []), h]);
      if (h.eveHalfDay) this.halves.add(addDays(h.startsOn, -1));
    }
  }

  kind(date: string): Day {
    if (isWeekend(date) || this.byDay.has(date)) return 'full';
    return this.halves.has(date) ? 'half' : 'work';
  }

  on(date: string): PublishedHoliday[] {
    return this.byDay.get(date) ?? [];
  }

  holidayDays(): string[] {
    return [...this.byDay.keys()].sort();
  }

  /** `date` gününü taşıyan izinsiz blok; yarım günler de sayılır (`fullOnly` değilse). */
  block(date: string, fullOnly = false): { first: string; last: string } {
    const off = (d: string): boolean => (fullOnly ? this.kind(d) === 'full' : this.kind(d) !== 'work');
    let first = date;
    let last = date;
    while (off(addDays(first, -1))) first = addDays(first, -1);
    while (off(addDays(last, 1))) last = addDays(last, 1);
    return { first, last };
  }
}

/** İki gün arası, ikisi de dahil. */
export const dayRange = (first: string, last: string): string[] => Array.from({ length: daysBetween(first, last) + 1 }, (_, i) => addDays(first, i));

/** Bitişi `today` ya da sonrası olan uzun hafta sonları, başlangıca göre. */
export function longWeekends(holidays: readonly PublishedHoliday[], today: string): LongWeekend[] {
  const cal = new HolidayCalendar(holidays);
  const horizon = addDays(today, CALENDAR_HORIZON_DAYS);
  const out: LongWeekend[] = [];
  let coveredUntil = '';
  for (const day of cal.holidayDays()) {
    if (day <= coveredUntil || day > horizon) continue;
    const block = cal.block(day);
    coveredUntil = block.last;
    // İzinle birleşme: bloktan bir iş günü sonra ya da önce yeniden tatil varsa. Daha uzun olan yan; eşitse sonraki.
    const options = [{ ...block, leave: [] as string[] }];
    const after = addDays(block.last, 1);
    if (cal.kind(addDays(after, 1)) === 'full') options.push({ first: block.first, last: cal.block(addDays(after, 1)).last, leave: [after] });
    const before = addDays(block.first, -1);
    if (cal.kind(addDays(before, -1)) === 'full') options.push({ first: cal.block(addDays(before, -1)).first, last: block.last, leave: [before] });
    const best = options.reduce((a, b) => (daysBetween(b.first, b.last) > daysBetween(a.first, a.last) ? b : a));
    const days = dayRange(best.first, best.last);
    if (days.filter((d) => cal.kind(d) === 'full').length < MIN_FULL_DAYS || best.last < today) continue;
    const names = new Map(days.flatMap((d) => cal.on(d).map((h) => [h.id, h])));
    const entry: LongWeekend = {
      startsOn: best.first,
      endsOn: best.last,
      days: days.length,
      halfDays: days.filter((d) => cal.kind(d) === 'half'),
      leaveDays: best.leave,
      holidays: [...names.values()].sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.nameTr.localeCompare(b.nameTr, 'tr')),
    };
    // İzinle birleşen iki tatil aynı aralığı iki kez üretmesin.
    if (!out.some((w) => w.startsOn <= entry.startsOn && entry.endsOn <= w.endsOn)) out.push(entry);
  }
  return out.sort((a, b) => a.startsOn.localeCompare(b.startsOn)).slice(0, MAX_LONG_WEEKENDS);
}

/**
 * Bayram fiyatının sayıldığı günler: hafta içi bir güne denk gelen tatil ve ona bitişik tam tatil günleri (yarım gün ve izin
 * günü değil). Yalnız hafta sonuna denk gelen tatil sıradan hafta sonudur.
 */
export function holidayPeriodDays(holidays: readonly PublishedHoliday[]): Set<string> {
  const cal = new HolidayCalendar(holidays);
  const out = new Set<string>();
  for (const day of cal.holidayDays()) {
    if (isWeekend(day) || out.has(day)) continue;
    const b = cal.block(day, true);
    for (const d of dayRange(b.first, b.last)) out.add(d);
  }
  return out;
}
