// Plan kapsamlı işin ortak girişi (GRP-C; 43-api §5 karar sırası; AZ-02, AZ-04, BUS-02).
// Kimlik biçimi bozuk, plan yok, silinmiş ya da aktör etkin üye değilse aynı 404. Satır politikası yalnız aktörün
// planlarını gösterir; sorgu koşulu ayrıca aktörün etkin üyeliğini ister (iki bariyer). `lock`: plan satırı
// transaction sonuna kadar kilitli; eşzamanlı iki yazmadan ikincisi güncel hâli görür.
import { sql, type Transaction } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext, withActor } from '../../platform/actor-context.js';
import type { Database, Db, TripRole, TripStatus } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { type GateResult, tripGate } from './policy.js';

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
  /** Plan için AI anahtarı (BE-A G-02). */
  ai_enabled: boolean;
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

/** Plan kapsamlı işe girebilen aktör: hesap ya da plana bağlı misafir. */
export type TripActor = Exclude<Principal, { kind: 'anonymous' }>;

/**
 * Misafir yalnız oturumunun bağlı olduğu plana girer (GRP-03 AC3): başka plan kimliği, var olmayan planla aynı 404.
 * Üyelik koşulu misafirde üye kimliği ve plan kimliğiyle birlikte aranır; hesap kimliği misafirde boştur.
 */
function tripActor(principal: Principal, tripId: string): TripActor {
  if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
  if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
  if (principal.kind === 'guest' && principal.tripId !== tripId) throw new ProblemException(Problems.notFound());
  return principal;
}

/** Idempotency kapsamı (41 §9.1): hesapta kullanıcı, misafirde üye. */
export function idempotencyActor(actor: TripActor): { actorKind: 'user' | 'guest'; actorId: string } {
  return actor.kind === 'user' ? { actorKind: 'user', actorId: actor.userId } : { actorKind: 'guest', actorId: actor.memberId };
}

/** Denetim kaydının aktörü: rol, kararın verildiği üyelikten. */
export function auditActor(actor: TripActor, role: TripRole): { kind: 'user' | 'guest'; id: string; roles: string[] } {
  return actor.kind === 'user' ? { kind: 'user', id: actor.userId, roles: [role] } : { kind: 'guest', id: actor.memberId, roles: [role] };
}

/** Aktör bağlamı kurulmuş transaction içinde planı ve aktörün üyeliğini okur. */
export async function loadTrip(trx: Trx, principal: Principal, tripId: string, lock: boolean): Promise<Loaded> {
  const actor = tripActor(principal, tripId);
  if (lock) await sql`SELECT 1 FROM trips.trip WHERE id = ${tripId} FOR UPDATE`.execute(trx);
  let query = trx
    .selectFrom('trips.trip as t')
    .innerJoin('trips.trip_member as m', 'm.trip_id', 't.id')
    .select(['t.id', 't.status', 't.title', 't.description', 't.members_can_add_options', 't.anonymous_votes'])
    .select(['t.booking_owner_member_id', 't.ai_enabled', 't.version', 'm.id as member_id', 'm.role', 'm.rsvp'])
    .where('t.id', '=', tripId)
    .where('t.deleted_at', 'is', null)
    .where('m.removed_at', 'is', null);
  query =
    actor.kind === 'user'
      ? query.where('m.user_id', '=', actor.userId)
      : query.where('m.id', '=', actor.memberId).where('m.role', '=', 'guest').where('m.user_id', 'is', null);
  const row = await query.executeTakeFirst();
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
  const actor = tripActor(principal, tripId);
  return withActor(db, actor, async (trx) => work(trx, await loadTrip(trx, actor, tripId, lock)));
}

/**
 * Idempotent tekrarın erişim kapısı (denetim D-01; AZ-01, AZ-04): saklı yanıt dönmeden önce aktörün plandaki güncel
 * üyeliği ve uçun rol kapısı. Üyelik yoksa tek tip 404, rol düşmüşse 403. Durum denetlenmez: ilk çalıştırma durumu
 * değiştirmiş olabilir (ör. karar kilidi planı `decided` yapar) ve meşru tekrar aynı yanıtı almalıdır.
 * `tripId` verilmezse saklı kaynağın kimliği plan kimliğidir (plan oluşturma).
 */
export function replayAccess(
  principal: Principal,
  operationId: string,
  tripId?: string,
): (trx: Trx, stored: { resourceId?: string }) => Promise<void> {
  return async (trx, stored) => {
    const id = tripId ?? stored.resourceId ?? '';
    await setActorContext(trx, principal);
    const { me } = await loadTrip(trx, principal, id, false);
    if (!(tripGate(operationId).roles as readonly string[]).includes(me.role)) throw new ProblemException(Problems.forbidden());
  };
}
