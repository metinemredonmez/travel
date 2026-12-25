// Karardaki rezervasyonun durumu ve tarihleri (G-12) — 43-openapi putTripBooking, parseBookingText; `Trip.booking`.
// Platform rezervasyon yapmaz ve para almaz (PLC-05, İL-03): durum üyelerin beyanı, tarihler tesisin kuralından gelen ve
// kişinin düzeltebildiği hatırlatma günleridir. Satır kararla birlikte veritabanında açılır (0085 tetikleyicisi).
// - Yazma: organizatörler ya da planın rezervasyon sorumlusu (rolü ne olursa olsun); başka üye 403. Kural hem burada hem
//   satır politikasındadır (AZ-01, AZ-04).
// - Sürüm satırındır (BUS-02); sürüm ve zaman veritabanından.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import type { Db } from '../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { isDay } from '../../platform/text.js';
import { DATABASE } from '../../platform/tokens.js';
import { checkGate } from './policy.js';
import { istanbulDate } from './poll-rules.js';
import { parseBookingText } from './booking-text.js';
import { gateProblem, inTrip, type Me, type Trx } from './scope.js';

type TripBooking = Schemas['TripBooking'];

interface BookingRow {
  status: TripBooking['status'];
  deposit_percent: number | null;
  deposit_due_on: string | null;
  free_cancel_until: string | null;
  version: number;
  updated_at: Date;
}

export interface BookingScope {
  /** Güncel karar; yoksa rezervasyon da yok. */
  decisionId: string | null;
  status: string;
  bookingOwnerMemberId: string | null;
}

/** Kim yazar: karar kilitliyken organizatörler ve rezervasyon sorumlusu. */
export function canEditBooking(me: Pick<Me, 'memberId' | 'role'>, scope: BookingScope): boolean {
  if (scope.status !== 'decided') return false;
  return me.role === 'organizer' || me.role === 'co_organizer' || me.memberId === scope.bookingOwnerMemberId;
}

export async function bookingView(trx: Trx, me: Pick<Me, 'memberId' | 'role'>, scope: BookingScope): Promise<TripBooking | null> {
  if (scope.decisionId === null) return null;
  const row: BookingRow | undefined = await trx
    .selectFrom('trips.trip_booking')
    .select(['status', 'deposit_percent', 'version', 'updated_at'])
    .select([sql<string | null>`deposit_due_on::text`.as('deposit_due_on'), sql<string | null>`free_cancel_until::text`.as('free_cancel_until')])
    .where('decision_id', '=', scope.decisionId)
    .executeTakeFirst();
  if (!row) return null;
  return {
    decisionId: scope.decisionId,
    status: row.status,
    depositPercent: row.deposit_percent,
    depositDueOn: row.deposit_due_on,
    freeCancelUntil: row.free_cancel_until,
    canEdit: canEditBooking(me, scope),
    updatedAt: row.updated_at.toISOString(),
    version: row.version,
  };
}

function dateErrors(input: Schemas['TripBookingInput'], startDate: string): FieldError[] {
  const check = (pointer: string, value: string | null): FieldError[] => {
    if (value === null) return [];
    if (!isDay(value)) return [{ pointer, code: 'format', detail: 'Geçerli bir tarih girin.' }];
    return value > startDate ? [{ pointer, code: 'invariant', detail: 'Tarih giriş gününden sonra olamaz.' }] : [];
  };
  return [...check('/depositDueOn', input.depositDueOn), ...check('/freeCancelUntil', input.freeCancelUntil)];
}

@Injectable()
export class TripBookings {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  async put(principal: Principal, tripId: string, input: Schemas['TripBookingInput']): Promise<TripBooking> {
    return inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('putTripBooking', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const decision = await trx
        .selectFrom('trips.trip as t')
        .innerJoin('trips.trip_decision as d', 'd.id', 't.current_decision_id')
        .select(['d.id', sql<string>`d.start_date::text`.as('start_date')])
        .where('t.id', '=', tripId)
        .executeTakeFirst();
      if (!decision) throw new ProblemException(Problems.invalidState('Planın kilitli bir kararı yok.'));
      const scope: BookingScope = { decisionId: decision.id, status: trip.status, bookingOwnerMemberId: trip.booking_owner_member_id };
      if (!canEditBooking(me, scope)) throw new ProblemException(Problems.forbidden());
      const current = await bookingView(trx, me, scope);
      if (current === null) throw new ProblemException(Problems.notFound());
      if (current.version !== input.version) throw new ProblemException(Problems.versionConflict(current.version, current));
      const errors = dateErrors(input, decision.start_date);
      if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
      const done = await trx
        .updateTable('trips.trip_booking')
        .set({ status: input.status, deposit_due_on: input.depositDueOn, free_cancel_until: input.freeCancelUntil })
        .where('decision_id', '=', decision.id)
        .executeTakeFirst();
      if (done.numUpdatedRows !== 1n) throw new ProblemException(Problems.forbidden());
      const next = await bookingView(trx, me, scope);
      if (next === null) throw new Error('Rezervasyon yazıldıktan sonra okunamadı');
      return next;
    });
  }

  /** Yapıştırılan mesajdan taslak (AI-05). Hiçbir şey yazmaz; metin bu çağrıdan sonra yoktur (LOG-02). Yetki `put` ile aynıdır. */
  async parse(principal: Principal, tripId: string, text: string): Promise<Schemas['BookingDraft']> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('parseBookingText', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const decision = await trx
        .selectFrom('trips.trip as t')
        .innerJoin('trips.trip_decision as d', 'd.id', 't.current_decision_id')
        .select(['d.id', sql<string>`d.start_date::text`.as('start_date'), sql<string>`d.end_date::text`.as('end_date')])
        .select(sql<string | null>`d.plan_snapshot ->> 'placeName'`.as('place_name'))
        .select((eb) =>
          eb
            .selectFrom('trips.trip_member as m')
            .select(sql<number>`count(*)::integer`.as('n'))
            .whereRef('m.trip_id', '=', 't.id')
            .where('m.rsvp', '=', 'going')
            .where('m.removed_at', 'is', null)
            .as('going'),
        )
        .where('t.id', '=', tripId)
        .executeTakeFirst();
      if (!decision) throw new ProblemException(Problems.invalidState('Planın kilitli bir kararı yok.'));
      if (!canEditBooking(me, { decisionId: decision.id, status: trip.status, bookingOwnerMemberId: trip.booking_owner_member_id })) {
        throw new ProblemException(Problems.forbidden());
      }
      return parseBookingText(text, {
        today: istanbulDate(Date.now()),
        startDate: decision.start_date,
        endDate: decision.end_date,
        going: decision.going ?? 0,
        placeName: decision.place_name ?? '',
      });
    });
  }
}
