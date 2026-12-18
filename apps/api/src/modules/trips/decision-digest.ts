// Karar özeti için oylama toplamları (PRD AI-04 AC1; 42 §3 UC-3). Plan okuma yetkisiyle (oylamaları listeleme ile aynı
// rol ve durum kapısı, `summarizeTripDecisions`); plan dışı ve kimliksiz istek tek tip 404 (AZ-01). Yalnız toplamlar
// ve etiketler döner: üye kimliği, adı, oyu, yorumu ya da notu yoktur. Uygulayıcı assistant'ın portuna süreç
// bileşiminde bağlanır (40 §4.2: assistant → trips bağımlılığı yok).
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import type { Principal } from '../../platform/access.js';
import { checkGate } from './policy.js';
import { currentPollStanding, type PollStanding } from './polls.js';
import { gateProblem, inTrip } from './scope.js';

/** Öndeki en çok seçenek sayısı (eşitlikte). */
export const MAX_LEADERS = 3;

export interface DecisionDigestPoll<T> {
  status: 'open' | 'closed';
  /** Sıra 1'deki seçenekler; oy yoksa boş. */
  leaders: T[];
}

export interface DecisionDigest {
  /** Plan için AI anahtarı (BE-A G-02): kapalıysa özet şablondur ve kayıt yazılmaz. */
  aiEnabled: boolean;
  /** Plandaki etkin üye sayısı (ayrılan ve çıkarılan hariç). */
  members: number;
  date: DecisionDigestPoll<{ label: string; yes: number; maybe: number; no: number }> | null;
  plan: DecisionDigestPoll<{ label: string; points: number; firstChoices: number }> | null;
}

function leaders(standing: PollStanding, type: 'date' | 'plan'): PollStanding['results'] {
  const voted = standing.results.some((r) => (type === 'date' ? r.yes + r.maybe + r.no > 0 : r.points > 0));
  return voted ? standing.results.filter((r) => r.rank === 1).slice(0, MAX_LEADERS) : [];
}

export class TripDecisionDigests {
  constructor(private readonly db: Db) {}

  async digest(principal: Principal, tripId: string): Promise<DecisionDigest> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('summarizeTripDecisions', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const now = Date.now();
      const { members } = await trx
        .selectFrom('trips.trip_member')
        .select(sql<number>`count(*)::int`.as('members'))
        .where('trip_id', '=', tripId)
        .where('removed_at', 'is', null)
        .executeTakeFirstOrThrow();
      const date = await currentPollStanding(trx, tripId, 'date', now);
      const plan = await currentPollStanding(trx, tripId, 'plan', now);
      return {
        aiEnabled: trip.ai_enabled,
        members,
        date: date && {
          status: date.status,
          leaders: leaders(date, 'date').map((r) => ({ label: r.label, yes: r.yes, maybe: r.maybe, no: r.no })),
        },
        plan: plan && {
          status: plan.status,
          leaders: leaders(plan, 'plan').map((r) => ({ label: r.label, points: r.points, firstChoices: r.firstChoices })),
        },
      };
    });
  }
}
