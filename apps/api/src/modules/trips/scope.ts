// Plan kapsamlı işin ortak girişi (GRP-C; 43-api §5 karar sırası; AZ-02, AZ-04, BUS-02).
// Kimlik biçimi bozuk, plan yok, silinmiş ya da aktör etkin üye değilse aynı 404. Satır politikası yalnız aktörün
// planlarını gösterir; sorgu koşulu ayrıca aktörün etkin üyeliğini ister (iki bariyer). `lock`: plan satırı
// transaction sonuna kadar kilitli; eşzamanlı iki yazmadan ikincisi güncel hâli görür.
import { sql, type Transaction } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import type { Database, Db, TripRole, TripStatus } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import type { GateResult } from './policy.js';

export type Trx = Transaction<Database>;

/** Kilitli okunan güncel hâl: yetki, durum, sürüm ve düzenlenebilir alanlar. */
export interface TripRow {
  id: string;
  status: TripStatus;
  title: string;
  description: string | null;
  members_can_add_options: boolean;
  anonymous_votes: boolean;
  booking_owner_member_id: string | null;
  version: number;
}

export interface Me {
  memberId: string;
  role: TripRole;
  rsvp: 'pending' | 'going' | 'maybe' | 'not_going';
}

export interface Loaded {
  trip: TripRow;
  me: Me;
}

export function gateProblem(result: Exclude<GateResult, { ok: true }>): ProblemException {
  return new ProblemException(
    result.reason === 'forbidden'
      ? Problems.forbidden()
      : Problems.invalidState('Planın şu anki durumunda bu işlem yapılamaz.'),
  );
}

/** Aktör bağlamı kurulmuş transaction içinde planı ve aktörün üyeliğini okur. */
export async function loadTrip(trx: Trx, principal: Principal, tripId: string, lock: boolean): Promise<Loaded> {
  if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
  if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
  if (lock) await sql`SELECT 1 FROM trips.trip WHERE id = ${tripId} FOR UPDATE`.execute(trx);
  const row = await trx
    .selectFrom('trips.trip as t')
    .innerJoin('trips.trip_member as m', 'm.trip_id', 't.id')
    .select(['t.id', 't.status', 't.title', 't.description', 't.members_can_add_options', 't.anonymous_votes'])
    .select(['t.booking_owner_member_id', 't.version', 'm.id as member_id', 'm.role', 'm.rsvp'])
    .where('t.id', '=', tripId)
    .where('t.deleted_at', 'is', null)
    .where('m.user_id', '=', principal.userId)
    .where('m.removed_at', 'is', null)
    .executeTakeFirst();
  if (!row) throw new ProblemException(Problems.notFound());
  const { member_id: memberId, role, rsvp, ...trip } = row;
  return { trip, me: { memberId, role, rsvp } };
}

/** Kendi transaction'ını açan plan kapsamlı iş. */
export async function inTrip<T>(
  db: Db,
  principal: Principal,
  tripId: string,
  lock: boolean,
  work: (trx: Trx, loaded: Loaded) => Promise<T>,
): Promise<T> {
  if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
  if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
  return withActor(db, principal, async (trx) => work(trx, await loadTrip(trx, principal, tripId, lock)));
}
