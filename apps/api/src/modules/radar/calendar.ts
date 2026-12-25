// Tatil takviminin arama pencereleri (RAD-13, G-13). Uzun hafta sonu hesabı platform/holidays.ts'te (panelle ortak); burada yalnız
// Radar sınırlarına uyan pencere: 09:00 – 19:00 (Europe/Istanbul), en çok 3 gece, en çok 60 gün sonrası.
import { dayRange, HolidayCalendar, type LongWeekend, type PublishedHoliday } from '../../platform/holidays.js';
import { addDays, daysBetween, localParts, MAX_LEAD_DAYS, MAX_NIGHTS, MIN_WINDOW_MS, PRESET_END_HOUR, PRESET_START_HOUR, zonedToUtc } from './time-window.js';

export interface SearchWindow {
  start: number;
  end: number;
}

/** Uzun hafta sonunun aramaya hazır penceresi: ilk tam günden en çok 3 gece. */
export function searchWindow(w: LongWeekend): SearchWindow {
  const first = w.halfDays[0] === w.startsOn ? addDays(w.startsOn, 1) : w.startsOn;
  const last = daysBetween(first, w.endsOn) > MAX_NIGHTS ? addDays(first, MAX_NIGHTS) : w.endsOn;
  return { start: zonedToUtc(first, PRESET_START_HOUR), end: zonedToUtc(last, PRESET_END_HOUR) };
}

/** Pencere aranabilir mi: başlamadı ve 60 gün sınırının içinde. */
export function isSearchable(w: SearchWindow, now: number): boolean {
  return w.start > now && daysBetween(localParts(now).date, localParts(w.start).date) <= MAX_LEAD_DAYS;
}

/**
 * Adı söylenen tatilin arama penceresi (42 §5 `holiday`): birkaç günlük bayramda bayramın kendi günleri (en çok 3 gece); tek
 * günlük tatilde bitişik hafta sonuyla birlikte. İstenen gece sayısı daha fazlaysa pencere önce öne, bugüne dayanırsa arkaya
 * uzar ("yılbaşında 3 gece": 31 Aralık – 3 Ocak). Başladıysa sıradaki tam saatten; 4 saatten az kaldıysa ya da 60 günden
 * uzaksa null.
 */
export function holidayWindow(holidayId: string, holidays: readonly PublishedHoliday[], now: number, nights: number | null = null): (SearchWindow & { name: string }) | null {
  const h = holidays.find((x) => x.id === holidayId);
  if (!h) return null;
  let first = h.startsOn;
  let last = h.endsOn;
  if (first === last) {
    const cal = new HolidayCalendar(holidays);
    const block = cal.block(first);
    const full = dayRange(block.first, block.last).filter((d) => cal.kind(d) === 'full');
    const start = full[0] ?? first;
    // Uzun blokta tatilin kendisi pencerenin dışında kalmasın.
    first = daysBetween(start, h.startsOn) > MAX_NIGHTS ? addDays(h.startsOn, -MAX_NIGHTS) : start;
    last = block.last;
  }
  if (daysBetween(first, last) > MAX_NIGHTS) last = addDays(first, MAX_NIGHTS);
  const today = localParts(now).date;
  for (const want = Math.min(nights ?? 0, MAX_NIGHTS); daysBetween(first, last) < want; ) {
    if (first > today) first = addDays(first, -1);
    else last = addDays(last, 1);
  }
  const end = zonedToUtc(last, PRESET_END_HOUR);
  const start = Math.max(zonedToUtc(first, PRESET_START_HOUR), Math.ceil(now / 3_600_000) * 3_600_000);
  if (end - start < MIN_WINDOW_MS || daysBetween(today, localParts(start).date) > MAX_LEAD_DAYS) return null;
  return { start, end, name: h.nameTr };
}
