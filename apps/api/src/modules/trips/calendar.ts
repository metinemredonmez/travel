// Takvime ekle (GRP-13 AC1; 43-openapi getTripCalendar). Karar sonrası tek etkinlikli iCalendar dosyası (RFC 5545).
// - Etkinlik tüm gündür: başlangıç kararın ilk günü, bitiş kararın son gününden sonraki gün (DTEND dahil değildir).
// - Başlık plan adı; konum tesis adı ve ilçe (karardaki kart görüntüsünden). Üye adı, sayısı, rolü ya da başka kişisel
//   veri dosyaya girmez (API-02). Tesis yayından kalksa da ad ve ilçe üyelere görünür kalır (GRP-08 AC3, aynı özet).
// - Metin alanları RFC 5545 §3.3.11'e göre kaçışlanır; denetim karakterleri atılır (INP-03: satır ve özellik enjeksiyonu
//   yok). Satırlar 75 baytta katlanır, çok baytlı karakter bölünmez (§3.1).
// - UID plan başına sabittir; SEQUENCE karar sırasıyla artar: yeniden kilitlenen karar aynı etkinliği günceller.
// - Okuma yalnız planın etkin üyelerine (misafir dahil) ve yalnız `decided` ya da `completed` durumunda (x-trip-states).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import type { Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { checkGate } from './policy.js';
import { gateProblem, inTrip } from './scope.js';

export const CALENDAR_PRODID = '-//travel//tr';
/** Takvim kaydı rezervasyon değildir (PLC-05 beyanıyla aynı dil). */
export const CALENDAR_NOTE = 'Grup planının kararı. Bu takvim kaydı rezervasyon değildir; yeri ve fiyatı tesisle teyit edin.';
const MAX_LINE_OCTETS = 75;

export interface CalendarEvent {
  tripId: string;
  /** Karar sırası (1'den başlar); SEQUENCE = sıra − 1. */
  decisionNo: number;
  title: string;
  /** Kararın ilk ve son günü, `YYYY-MM-DD` (son gün dahil). */
  start: string;
  end: string;
  placeName: string;
  districtName: string | null;
  /** Kararın kilitlendiği an (DTSTAMP): aynı karar için dosya baytları değişmez. */
  decidedAt: Date;
}

/** Satır sonu dışındaki denetim karakterleri (C0, DEL, C1) ve Unicode satır/paragraf ayırıcıları. */
function isControl(code: number): boolean {
  return (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
}

/** RFC 5545 TEXT değeri: ters bölü, noktalı virgül ve virgül kaçışlanır; satır sonu `\n` olur; diğer denetim karakterleri atılır. */
export function icsText(value: string): string {
  let out = '';
  for (const ch of value.replace(/\r\n|\r/g, '\n')) {
    const code = ch.codePointAt(0) ?? 0;
    if (isControl(code)) continue;
    out += ch === '\n' ? '\\n' : ch === '\\' || ch === ';' || ch === ',' ? `\\${ch}` : ch;
  }
  return out;
}

/** İçerik satırını 75 baytlık parçalara katlar (devam satırı tek boşlukla başlar); kod noktası bölünmez. */
export function foldLine(line: string): string[] {
  const out: string[] = [];
  let current = '';
  let octets = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    const limit = out.length === 0 ? MAX_LINE_OCTETS : MAX_LINE_OCTETS - 1;
    if (octets + size > limit) {
      out.push(current);
      current = '';
      octets = 0;
    }
    current += ch;
    octets += size;
  }
  out.push(current);
  return out.map((part, i) => (i === 0 ? part : ` ${part}`));
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function icsDate(isoDate: string, plusDays = 0): string {
  const m = DATE_PATTERN.exec(isoDate);
  if (!m) throw new Error(`Geçersiz tarih: ${isoDate}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + plusDays));
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function icsStamp(at: Date): string {
  return `${at.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
}

/** Tek etkinlikli takvim dosyası; satırlar CRLF ile biter. */
export function calendarDocument(e: CalendarEvent): string {
  const location = e.districtName ? `${e.placeName}, ${e.districtName}` : e.placeName;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${CALENDAR_PRODID}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:trip-${e.tripId}@travel`,
    `SEQUENCE:${Math.max(0, e.decisionNo - 1)}`,
    `DTSTAMP:${icsStamp(e.decidedAt)}`,
    `DTSTART;VALUE=DATE:${icsDate(e.start)}`,
    `DTEND;VALUE=DATE:${icsDate(e.end, 1)}`,
    `SUMMARY:${icsText(e.title)}`,
    `LOCATION:${icsText(location)}`,
    `DESCRIPTION:${icsText(CALENDAR_NOTE)}`,
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.flatMap(foldLine).join('\r\n')}\r\n`;
}

@Injectable()
export class TripCalendar {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /** getTripCalendar: güncel kararın takvim dosyası. */
  async get(principal: Principal, tripId: string): Promise<string> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('getTripCalendar', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const row = await trx
        .selectFrom('trips.trip as t')
        .innerJoin('trips.trip_decision as d', 'd.id', 't.current_decision_id')
        .select(['d.decision_no', 'd.plan_snapshot', 'd.created_at'])
        .select([sql<string>`d.start_date::text`.as('start_date'), sql<string>`d.end_date::text`.as('end_date')])
        .where('t.id', '=', tripId)
        .executeTakeFirst();
      // Karar kilidi planı güncel kararla birlikte `decided` yapar (0023 trip_status_guard); yine de yoksa aynı durum hatası.
      if (!row) throw new ProblemException(Problems.invalidState('Planın şu anki durumunda bu işlem yapılamaz.'));
      const plan = row.plan_snapshot as Schemas['PlanSnapshot'];
      return calendarDocument({
        tripId,
        decisionNo: row.decision_no,
        title: trip.title,
        start: row.start_date,
        end: row.end_date,
        placeName: plan.placeName,
        districtName: plan.districtName ?? null,
        decidedAt: row.created_at,
      });
    });
  }
}
