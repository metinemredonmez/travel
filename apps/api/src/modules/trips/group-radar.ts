// Grup radarı ucu (GRP-05 AC3–AC7; 43-openapi runGroupRadar; AZ-01, API-02, INP-01, RES-01).
// - Karar sırası: plan kapsamı (404) → rol ve durum kapısı (403, 409) → gövde (422) → arama (43-api §5).
// - Katılımcılar `trips.group_radar_members` ile okunur: RSVP'si "Geliyorum" ya da "Belki" olan etkin üyeler ve her
//   zaman organizatör. api kısıt tablosunu okuyamaz; değerler yalnız motor girdisine gider, yanıta girmez (AC2).
// - Tarih seçeneği yalnız bu planın tarih oylamasından ve kaldırılmamışsa (AC5); başka planınki "bulunamadı". İkisi de
//   verilmezse tarih oylamasında öndeki seçenek (GRP-06 AC3 sırası), oylama yoksa planın tarih aralığı kullanılır.
// - Arama radar modülünde koşar ve kaydedilir (GroupRadarSearches); okuma transaction'ı motor çağrısından önce kapanır.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import type { Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { type GroupParticipant, type GroupRadarRequest, GroupRadarSearches } from '../radar/index.js';
import { checkGate } from './policy.js';
import { leadingDateOption } from './polls.js';
import { gateProblem, inTrip } from './scope.js';

interface ParticipantRow {
  pets_count: number;
  pets_size: 'small' | 'medium' | 'large' | null;
  /** int8: ondalık metin. */
  origin_cell_id: string | null;
  district_id: string | null;
  max_drive_minutes: number | null;
  /** int8: ondalık metin. */
  budget_pp_max_kurus: string | null;
  budget_mode: 'strict' | 'flexible' | null;
  required_tags: string[];
  preferred_tags: string[];
}

function participant(r: ParticipantRow): GroupParticipant {
  return {
    origin: r.origin_cell_id === null ? null : { cellStored: r.origin_cell_id, districtId: r.district_id },
    maxDriveMinutes: r.max_drive_minutes,
    budgetPerPersonKurus: r.budget_pp_max_kurus === null ? null : Number(r.budget_pp_max_kurus),
    budgetMode: r.budget_mode,
    requiredTags: r.required_tags,
    preferredTags: r.preferred_tags,
    pets: { count: r.pets_count, size: r.pets_count > 0 ? r.pets_size : null },
  };
}

@Injectable()
export class TripGroupRadar {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly searches: GroupRadarSearches,
  ) {}

  async run(principal: Principal, tripId: string, input: Schemas['GroupRadarInput'], requestId: string): Promise<Schemas['RadarSearch']> {
    const prepared = await inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('runGroupRadar', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);

      const hasDate = input.dateOptionId !== undefined;
      const hasWindow = input.timeWindow !== undefined;
      if (hasDate && hasWindow) {
        throw new ProblemException(
          Problems.validationFailed([{ pointer: '/timeWindow', code: 'invariant', detail: 'Tarih seçeneği ya da zaman aralığından yalnız biri verilir.' }]),
        );
      }
      let window: GroupRadarRequest['window'];
      if (input.timeWindow !== undefined) window = { timeWindow: input.timeWindow };
      else if (input.dateOptionId !== undefined) {
        const id = input.dateOptionId;
        const option = UUID_V7_PATTERN.test(id)
          ? await trx
              .selectFrom('trips.poll_option')
              .select([sql<string>`start_date::text`.as('start_date'), sql<string>`end_date::text`.as('end_date')])
              .where('id', '=', id)
              .where('trip_id', '=', tripId)
              .where('poll_type', '=', 'date')
              .where('removed_at', 'is', null)
              .executeTakeFirst()
          : undefined;
        if (!option) {
          throw new ProblemException(
            Problems.validationFailed([{ pointer: '/dateOptionId', code: 'reference_not_found', detail: 'Tarih seçeneği bulunamadı.' }]),
          );
        }
        window = { dateOption: { startDate: option.start_date, endDate: option.end_date } };
      } else {
        // AC5: öndeki tarih seçeneği; yoksa planın tarih aralığı (`date_window` üst sınırı hariç).
        const leading = await leadingDateOption(trx, tripId);
        const range =
          leading ??
          (await trx
            .selectFrom('trips.trip')
            .select([sql<string>`lower(date_window)::text`.as('startDate'), sql<string>`(upper(date_window) - 1)::text`.as('endDate')])
            .where('id', '=', tripId)
            .where('date_window', 'is not', null)
            .executeTakeFirst());
        if (!range) {
          throw new ProblemException(
            Problems.validationFailed([{ pointer: '/dateOptionId', code: 'required', detail: 'Tarih seçeneği ya da zaman aralığı seçin.' }]),
          );
        }
        window = { dateOption: { startDate: range.startDate, endDate: range.endDate } };
      }

      const rows = await sql<ParticipantRow>`
        SELECT pets_count, pets_size, origin_cell_id::text AS origin_cell_id, district_id, max_drive_minutes,
               budget_pp_max_kurus::text AS budget_pp_max_kurus, budget_mode, required_tags, preferred_tags
          FROM trips.group_radar_members(${tripId}::uuid)`.execute(trx);
      return { window, participants: rows.rows.map(participant) };
    });

    return this.searches.run(
      principal,
      {
        tripId,
        window: prepared.window,
        participants: prepared.participants,
        ...(input.stay ? { stay: input.stay } : {}),
        ...(input.vibe ? { vibe: input.vibe } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      },
      requestId,
    );
  }
}
