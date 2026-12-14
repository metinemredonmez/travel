// Karar kilidi (GRP-08 AC1, AC2; GRP-04 AC3; PRD §6.3; 41 §10.3) — 43-openapi lockDecision, listDecisions.
// - Kilitleme sırası: kapı (organizatörler, `planning`) → sürüm (409) → girdi (422: seçenekler bu planın etkin tarih ve
//   plan seçenekleri, tarih geçmemiş, rezervasyon sorumlusu etkin üye) → kart → kilit.
// - Kart karar tarihleri ve o anki grup bağlamıyla ("Geliyorum" sayısı, katılımcı kısıtları) yeniden hesaplanır ve
//   kararla sabitlenir (AC2). Kart dış servislere gidebildiği için plan satırı kilitlenmeden hesaplanır; sonra plan
//   ve açık oylamalar kilitlenir (sıra trip → poll; 41 §10.3), durum ve sürüm yeniden denetlenir, kazanan oylardan
//   yeniden hesaplanır (oy yolu oylamayı FOR SHARE kilitlediği için kilitten sonra oy yazılamaz).
// - Kazanan: seçenek kendi oylamasında birinci sırada değilse gerekçe zorunlu (AC1). Eşit birinciler kazananı paylaşır;
//   oysuz oylamada bütün seçenekler birincidir.
// - Aynı transaction'da: karar satırı, açık oylamaların `decision` kapanışı, plan `decided` (güncel karar, sürüm,
//   isteğe bağlı rezervasyon sorumlusu), geçiş kaydı ve olaylar (`poll.closed`, `trip.decided`). Eşzamanlı iki
//   kilitlemenin ikincisi plan kilidini bekler, sonra durumu `decided` görür → 409; veritabanı da tek güncel kararı
//   zorlar (`trip_decision_current_uq`).
// - Platform rezervasyon yapmaz (PLC-05); "Rezervasyonu kim yapıyor?" yalnız bir üye atamasıdır.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext } from '../../platform/actor-context.js';
import type { Db } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { Outbox } from '../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN, uuidv7 } from '../../platform/uuidv7.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { RadarPollCards } from '../radar/index.js';
import { TripCostEstimates } from './cost-estimate.js';
import { unlistedSummary } from './listing.js';
import { checkGate } from './policy.js';
import { istanbulDate } from './poll-rules.js';
import { cardContext, type OptionStanding, optionStanding } from './polls.js';
import { gateProblem, idempotencyActor, inTrip, type Loaded, loadTrip, type Me, replayAccess, type Trx } from './scope.js';
import { normalizeText, REASON } from './text.js';
import { TripShareLinks } from './share-links.js';
import { tripView } from './trips.js';

type TripDecision = Schemas['TripDecision'];
type DecisionResult = Schemas['DecisionResult'];

const LOCK_ROUTE = '/v1/trips/{tripId}/decision';

interface DecisionRow {
  id: string;
  decision_no: number;
  place_id: string;
  start_date: string;
  end_date: string;
  plan_snapshot: unknown;
  decided_by_member_id: string;
  differs_from_winner: boolean;
  reason: string | null;
  created_at: Date;
  superseded_at: Date | null;
  supersede_reason: string | null;
}

function fail(errors: FieldError[]): ProblemException {
  return new ProblemException(Problems.validationFailed(errors));
}

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

/** `listed`: kararın tesisi hâlâ yayında; değilse kart salt okunur özete iner (GRP-08 AC3). */
function decisionView(r: DecisionRow, listed: boolean): TripDecision {
  const plan = r.plan_snapshot as Schemas['PlanSnapshot'];
  return {
    id: r.id,
    sequence: r.decision_no,
    dateRange: { start: r.start_date, end: r.end_date },
    plan: listed ? plan : unlistedSummary(plan),
    decidedByMemberId: r.decided_by_member_id,
    reason: r.reason,
    differsFromWinner: r.differs_from_winner,
    createdAt: r.created_at.toISOString(),
    supersededAt: r.superseded_at?.toISOString() ?? null,
    supersedeReason: r.supersede_reason,
  };
}

async function decisionRows(trx: Trx, tripId: string, id?: string): Promise<DecisionRow[]> {
  let q = trx
    .selectFrom('trips.trip_decision')
    .select(['id', 'decision_no', 'place_id', 'plan_snapshot', 'decided_by_member_id', 'differs_from_winner', 'reason', 'created_at'])
    .select(['superseded_at', 'supersede_reason'])
    .select([sql<string>`start_date::text`.as('start_date'), sql<string>`end_date::text`.as('end_date')])
    .where('trip_id', '=', tripId);
  if (id !== undefined) q = q.where('id', '=', id);
  return q.orderBy('decision_no', 'desc').execute();
}

/** Seçilen tarih ve plan seçeneği; ikisi de etkin ve doğru türde değilse alan hataları. */
function optionErrors(date: OptionStanding | null, plan: OptionStanding | null, today: string): FieldError[] {
  const errors: FieldError[] = [];
  if (date?.type !== 'date') {
    errors.push({ pointer: '/dateOptionId', code: 'reference_not_found', detail: 'Tarih seçeneği bu planda bulunamadı.' });
  } else if ((date.startDate ?? '') < today) {
    errors.push({ pointer: '/dateOptionId', code: 'invariant', detail: 'Seçilen tarih geçmiş; başka bir tarih seçin.' });
  }
  if (plan?.type !== 'plan' || plan.placeId === null) {
    errors.push({ pointer: '/planOptionId', code: 'reference_not_found', detail: 'Plan seçeneği bu planda bulunamadı.' });
  }
  return errors;
}

@Injectable()
export class TripDecisions {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly idempotency: Idempotency,
    private readonly outbox: Outbox,
    private readonly cards: RadarPollCards,
    private readonly catalog: CatalogRadarReads,
    private readonly costs: TripCostEstimates,
    private readonly links: TripShareLinks,
  ) {}

  /** listDecisions: kararlar, yeniden eskiye; yeniden açılanlar gerekçesiyle (PRD §6.3). */
  async list(principal: Principal, tripId: string): Promise<{ items: TripDecision[] }> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('listDecisions', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const rows = await decisionRows(trx, tripId);
      const published = await this.catalog.publishedPlaceIds([...new Set(rows.map((r) => r.place_id))]);
      return { items: rows.map((r) => decisionView(r, published.has(r.place_id))) };
    });
  }

  /** lockDecision (GRP-08 AC1, AC2): `planning → decided`. */
  async lock(
    principal: Principal,
    tripId: string,
    input: Schemas['DecisionInput'],
    idempotencyKey: string | undefined,
  ): Promise<{ result: DecisionResult; replayed: boolean }> {
    const work = async (trx: Trx, { trip, me }: Loaded): Promise<DecisionResult> => {
      const gate = checkGate('lockDecision', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      if (input.tripVersion !== trip.version) throw await this.versionConflict(trx, tripId, me, trip.version);
      const now = Date.now();
      const errors: FieldError[] = [];
      const reason = normalizeText(input.reason, REASON);
      if (!reason.ok) errors.push(reason.error);
      const date = await optionStanding(trx, tripId, input.dateOptionId);
      const plan = await optionStanding(trx, tripId, input.planOptionId);
      errors.push(...optionErrors(date, plan, istanbulDate(now)));
      const owner = input.bookingOwnerMemberId;
      if (owner !== undefined && owner !== null && !(await this.isActiveMember(trx, tripId, owner))) {
        errors.push({ pointer: '/bookingOwnerMemberId', code: 'reference_not_found', detail: 'Üye bu planda bulunamadı.' });
      }
      if (errors.length > 0 || date === null || plan === null || plan.placeId === null) throw fail(errors);
      const dates = { startDate: date.startDate ?? '', endDate: date.endDate ?? '' };
      if ((date.rank !== 1 || plan.rank !== 1) && reason.ok && reason.value === null) throw this.reasonRequired();

      // Kart (AC2): karar tarihleri, o anki "Geliyorum" sayısı ve katılımcı kısıtları; tesis yayında olmalı.
      const card = await this.cards.card({ placeId: plan.placeId, ...(await cardContext(trx, tripId)), dates });
      if (card === null) {
        throw fail([{ pointer: '/planOptionId', code: 'reference_not_found', detail: 'Tesis artık listelenmiyor; başka bir seçenek seçin.' }]);
      }

      // Kilit: plan, sonra açık oylamalar (41 §10.3). Durum, sürüm ve kazanan kilitten sonra yeniden.
      const { rows: locked } = await sql<{ status: string; version: number }>`
        SELECT status, version FROM trips.trip WHERE id = ${tripId} FOR UPDATE`.execute(trx);
      const current = locked[0];
      if (current?.status !== 'planning') throw new ProblemException(Problems.invalidState('Plan için karar zaten kilitlendi ya da plan değişti.'));
      if (current.version !== input.tripVersion) throw await this.versionConflict(trx, tripId, me, current.version);
      const openPolls = await trx
        .selectFrom('trips.poll')
        .select('id')
        .where('trip_id', '=', tripId)
        .where('status', '=', 'open')
        .orderBy('id')
        .forUpdate()
        .execute();
      const dateNow = await optionStanding(trx, tripId, date.id);
      const planNow = await optionStanding(trx, tripId, plan.id);
      if (dateNow === null || planNow === null) throw fail(optionErrors(dateNow, planNow, istanbulDate(now)));
      const differs = dateNow.rank !== 1 || planNow.rank !== 1;
      if (differs && reason.ok && reason.value === null) throw this.reasonRequired();

      const last = await trx
        .selectFrom('trips.trip_decision')
        .select(sql<number>`coalesce(max(decision_no), 0)`.as('n'))
        .where('trip_id', '=', tripId)
        .executeTakeFirst();
      const decisionId = uuidv7(now);
      await trx
        .insertInto('trips.trip_decision')
        .values({
          id: decisionId,
          trip_id: tripId,
          decision_no: Number(last?.n ?? 0) + 1,
          date_option_id: date.id,
          plan_option_id: plan.id,
          start_date: dates.startDate,
          end_date: dates.endDate,
          place_id: plan.placeId,
          plan_snapshot: JSON.stringify(card.snapshot),
          decided_by_member_id: me.memberId,
          differs_from_winner: differs,
          reason: reason.ok ? reason.value : null,
        })
        .execute();
      for (const p of openPolls) {
        await trx
          .updateTable('trips.poll')
          .set({ status: 'closed', closed_at: sql<Date>`now()`, closed_by: 'decision', version: sql<number>`version + 1` })
          .where('id', '=', p.id)
          .execute();
        await this.outbox.add(trx, 'poll.closed', p.id, { tripId, pollId: p.id, closedBy: 'decision' });
      }
      await trx
        .updateTable('trips.trip')
        .set({
          status: 'decided',
          current_decision_id: decisionId,
          version: sql<number>`version + 1`,
          ...(owner !== undefined ? { booking_owner_member_id: owner } : {}),
        })
        .where('id', '=', tripId)
        .execute();
      await trx
        .insertInto('trips.trip_status_transition')
        .values({ trip_id: tripId, from_status: 'planning', to_status: 'decided', actor_kind: 'member', actor_member_id: me.memberId, reason: null })
        .execute();
      // Karar anı maliyet görüntüsü (GRP-09 AC7): aynı işlemde, kilitteki RSVP, kombinasyon ve kalemlerle.
      await this.costs.snapshot(trx, tripId, { id: decisionId, planOptionId: plan.id, placeId: plan.placeId, dates });
      await this.outbox.add(trx, 'trip.decided', tripId, { tripId, decisionId, differsFromWinner: differs });
      const [row] = await decisionRows(trx, tripId, decisionId);
      if (!row) throw new Error('Karar yazıldıktan sonra okunamadı');
      // Kart az önce yayındaki tesisle hesaplandı; yanıt tam kartı döner.
      return { decision: decisionView(row, true), trip: await tripView(trx, this.catalog, this.links, tripId, me) };
    };

    try {
      if (idempotencyKey === undefined) {
        return { result: await inTrip(this.db, principal, tripId, false, work), replayed: false };
      }
      if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
      if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
      const out = await this.idempotency.run(
        {
          ...idempotencyActor(principal),
          key: idempotencyKey,
          method: 'POST',
          routeTemplate: LOCK_ROUTE,
          pathParams: { tripId },
          body: input,
          onReplay: replayAccess(principal, 'lockDecision', tripId),
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const result = await work(trx, await loadTrip(trx, principal, tripId, false));
          return { status: 201, body: result, resourceType: 'trip_decision', resourceId: result.decision.id };
        },
      );
      return { result: out.body as DecisionResult, replayed: out.replayed };
    } catch (err) {
      // İkinci bariyer: eşzamanlı kilitleme ya da plan durumu (0023).
      if (violates(err, 'trip_decision_current_uq') || violates(err, 'trip_decision_state_ck')) {
        throw new ProblemException(Problems.invalidState('Plan için karar zaten kilitlendi.'));
      }
      throw err;
    }
  }

  private reasonRequired(): ProblemException {
    return fail([{ pointer: '/reason', code: 'required', detail: 'Oylama kazananından farklı seçim için gerekçe yazın; üyelere gösterilir.' }]);
  }

  private async versionConflict(trx: Trx, tripId: string, me: Me, version: number): Promise<ProblemException> {
    return new ProblemException(Problems.versionConflict(version, await tripView(trx, this.catalog, this.links, tripId, me)));
  }

  private async isActiveMember(trx: Trx, tripId: string, memberId: string): Promise<boolean> {
    if (!UUID_V7_PATTERN.test(memberId)) return false;
    const row = await trx
      .selectFrom('trips.trip_member')
      .select('id')
      .where('trip_id', '=', tripId)
      .where('id', '=', memberId)
      .where('removed_at', 'is', null)
      .executeTakeFirst();
    return row !== undefined;
  }
}
