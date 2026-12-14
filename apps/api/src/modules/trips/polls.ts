// Tarih oylaması ve oylar (GRP-06 AC1–AC5; GRP-07 AC3 oy biçimi; PRD §6.2; 43-openapi createPoll, listPolls,
// updatePoll, addPollOption, putMyVotes; AZ-01, AZ-04, BUS-01, BUS-02, API-02, INP-01).
// - Karar sırası (43-api §5): plan kapsamı (404) → rol ve durum kapısı (403, 409) → nesne (oylama yok 404, kapalı
//   409) → gövde (422). Seçenek eklemede üye ve misafir yalnız plan ayarı açıksa (`membersCanAddOptions`).
// - Anonim oylamada (AC5) başkasının oyu iki bariyerle gizlenir: satır politikası okutmaz, görünüm de `ballots`
//   alanını null döner. Sayımlar `trips.poll_tallies` ile; üye kimliği taşımaz.
// - Son tarihi geçmiş açık oylama, worker kapatana kadar da kapalı gösterilir ve oy almaz (veritabanı da reddeder).
// - Oy PUT'u tam yerine koymadır: oylama satırı kilitlenir, üyenin bu oylamadaki oyları silinip yeniden yazılır; aynı
//   üyenin iki cihazdan eşzamanlı isteği sırayla işlenir (BUS-02).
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
import { checkGate } from './policy.js';
import {
  closesAtError,
  type DateValue,
  dateLabel,
  dateOptionErrors,
  dateVoteErrors,
  istanbulDate,
  MAX_DATE_OPTIONS,
  planVoteErrors,
  rankDateResults,
  rankPlanResults,
  type Tally,
} from './poll-rules.js';
import { gateProblem, idempotencyActor, inTrip, type Loaded, loadTrip, type Trx } from './scope.js';

type Poll = Schemas['Poll'];
type PollOption = Schemas['PollOption'];
type Ballot = Schemas['Ballot'];

const CREATE_ROUTE = '/v1/trips/{tripId}/polls';
const OPTION_ROUTE = '/v1/trips/{tripId}/polls/{pollId}/options';

interface PollRow {
  id: string;
  type: 'date' | 'plan';
  status: 'open' | 'closed';
  anonymous: boolean;
  closes_at: Date | null;
  created_at: Date;
  version: number;
}

interface OptionRow {
  id: string;
  poll_id: string;
  poll_type: 'date' | 'plan';
  start_date: string | null;
  end_date: string | null;
  plan_snapshot: unknown;
  info_changed_at: Date | null;
  added_by_member_id: string;
  created_at: Date;
}

interface VoteRow {
  poll_id: string;
  option_id: string;
  member_id: string;
  date_value: DateValue | null;
  plan_rank: number | null;
}

/** Grup radarının varsayılan penceresi (GRP-05 AC5): öndeki tarih seçeneği. */
export interface LeadingDateOption {
  optionId: string;
  startDate: string;
  endDate: string;
}

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

function fail(errors: FieldError[]): ProblemException {
  return new ProblemException(Problems.validationFailed(errors));
}

/** Son tarihi geçmiş açık oylama kapalı sayılır (AC4; worker gecikse de). */
function effectiveStatus(p: PollRow, now: number): 'open' | 'closed' {
  return p.status === 'open' && (p.closes_at === null || p.closes_at.getTime() > now) ? 'open' : 'closed';
}

function optionView(o: OptionRow): PollOption {
  const snapshot = (o.plan_snapshot ?? null) as Schemas['PlanSnapshot'] | null;
  return {
    id: o.id,
    label: o.poll_type === 'date' ? dateLabel(o.start_date ?? '', o.end_date ?? '') : (snapshot?.placeName ?? 'Plan'),
    startDate: o.start_date,
    endDate: o.end_date,
    planSnapshot: snapshot,
    infoChanged: o.info_changed_at !== null,
    addedByMemberId: o.added_by_member_id,
    createdAt: o.created_at.toISOString(),
  };
}

function ballot(v: VoteRow): Ballot {
  return { memberId: v.member_id, optionId: v.option_id, value: v.date_value, rank: v.plan_rank };
}

function results(type: 'date' | 'plan', options: readonly OptionRow[], tallies: ReadonlyMap<string, Tally>): Schemas['PollOptionResult'][] {
  return type === 'date'
    ? rankDateResults(
        options.map((o) => ({ id: o.id, startDate: o.start_date ?? '', endDate: o.end_date ?? '' })),
        tallies,
      )
    : rankPlanResults(
        options.map((o) => ({ id: o.id, createdAt: o.created_at.getTime() })),
        tallies,
      );
}

async function tallyMap(trx: Trx, tripId: string): Promise<Map<string, Tally>> {
  const { rows } = await sql<{
    option_id: string;
    yes_count: number;
    maybe_count: number;
    no_count: number;
    points: number;
    first_choices: number;
  }>`SELECT option_id, yes_count, maybe_count, no_count, points, first_choices FROM trips.poll_tallies(${tripId}::uuid)`.execute(trx);
  return new Map(
    rows.map((r) => [r.option_id, { yes: r.yes_count, maybe: r.maybe_count, no: r.no_count, points: r.points, firstChoices: r.first_choices }]),
  );
}

async function activeOptions(trx: Trx, tripId: string, pollId?: string): Promise<OptionRow[]> {
  let q = trx
    .selectFrom('trips.poll_option')
    .select(['id', 'poll_id', 'poll_type', 'plan_snapshot', 'info_changed_at', 'added_by_member_id', 'created_at'])
    .select([sql<string | null>`start_date::text`.as('start_date'), sql<string | null>`end_date::text`.as('end_date')])
    .where('trip_id', '=', tripId)
    .where('removed_at', 'is', null);
  if (pollId !== undefined) q = q.where('poll_id', '=', pollId);
  const rows = (await q.execute()) as OptionRow[];
  return rows.sort(
    (x, y) =>
      (x.start_date ?? '').localeCompare(y.start_date ?? '') ||
      (x.end_date ?? '').localeCompare(y.end_date ?? '') ||
      x.created_at.getTime() - y.created_at.getTime() ||
      (x.id < y.id ? -1 : 1),
  );
}

const POLL_COLUMNS = ['id', 'type', 'status', 'anonymous', 'closes_at', 'created_at', 'version'] as const;

/** Planın oylamaları; `pollId` verilirse yalnız o. Oylar satır politikasından geçenlerdir. */
async function pollViews(trx: Trx, tripId: string, memberId: string, now: number, pollId?: string): Promise<Poll[]> {
  let q = trx.selectFrom('trips.poll').select(POLL_COLUMNS).where('trip_id', '=', tripId);
  if (pollId !== undefined) q = q.where('id', '=', pollId);
  const polls = (await q.orderBy('created_at').orderBy('id').execute()) as PollRow[];
  if (polls.length === 0) return [];
  const options = await activeOptions(trx, tripId, pollId);
  const tallies = await tallyMap(trx, tripId);
  let vq = trx.selectFrom('trips.vote').select(['poll_id', 'option_id', 'member_id', 'date_value', 'plan_rank']).where('trip_id', '=', tripId);
  if (pollId !== undefined) vq = vq.where('poll_id', '=', pollId);
  const votes = (await vq.orderBy('member_id').orderBy('option_id').execute()) as VoteRow[];
  return polls.map((p) => {
    const own = options.filter((o) => o.poll_id === p.id);
    const ids = new Set(own.map((o) => o.id));
    const mine = votes.filter((v) => v.poll_id === p.id && ids.has(v.option_id));
    return {
      id: p.id,
      type: p.type,
      status: effectiveStatus(p, now),
      closesAt: p.closes_at?.toISOString() ?? null,
      anonymous: p.anonymous,
      options: own.map(optionView),
      results: results(p.type, own, tallies),
      // İkinci bariyer (API-02): politika zaten okutmaz; anonim oylamada eşleşme hiç dönmez.
      ballots: p.anonymous ? null : mine.map(ballot),
      myBallots: mine.filter((v) => v.member_id === memberId).map(ballot),
      createdAt: p.created_at.toISOString(),
      version: p.version,
    };
  });
}

/**
 * Öndeki tarih seçeneği (GRP-05 AC5): açık tarih oylaması, yoksa en son açılan tarih oylaması; sonuç sırasında ilk
 * seçenek. Seçenek yoksa null.
 */
export async function leadingDateOption(trx: Trx, tripId: string): Promise<LeadingDateOption | null> {
  const polls = await trx
    .selectFrom('trips.poll')
    .select(['id', 'status'])
    .where('trip_id', '=', tripId)
    .where('type', '=', 'date')
    .orderBy(sql`(status = 'open')`, 'desc')
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const tallies = polls.length > 0 ? await tallyMap(trx, tripId) : new Map<string, Tally>();
  for (const p of polls) {
    const options = await activeOptions(trx, tripId, p.id);
    const first = results('date', options, tallies)[0];
    const option = first && options.find((o) => o.id === first.optionId);
    if (option?.start_date && option.end_date) return { optionId: option.id, startDate: option.start_date, endDate: option.end_date };
  }
  return null;
}

@Injectable()
export class TripPolls {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly idempotency: Idempotency,
    private readonly outbox: Outbox,
  ) {}

  /** listPolls: planın bütün oylamaları; anonim oylamada yalnız toplamlar ve kendi oyu (AC5). */
  async list(principal: Principal, tripId: string): Promise<{ items: Poll[] }> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('listPolls', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      return { items: await pollViews(trx, tripId, me.memberId, Date.now()) };
    });
  }

  /** createPoll (AC1, AC4, AC5): bu dilimde tarih oylaması; plan oylaması seçenekleriyle GRP-07'de. */
  async create(
    principal: Principal,
    tripId: string,
    input: Schemas['PollCreateInput'],
    idempotencyKey: string | undefined,
  ): Promise<{ poll: Poll; replayed: boolean }> {
    const work = async (trx: Trx, { trip, me }: Loaded): Promise<Poll> => {
      const gate = checkGate('createPoll', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const now = Date.now();
      if (input.type !== 'date') {
        throw fail([{ pointer: '/type', code: 'unsupported_combination', detail: 'Plan oylaması henüz açılamıyor; tarih oylaması açın.' }]);
      }
      const options = (input.options ?? []) as { startDate?: string; endDate?: string }[];
      const errors: FieldError[] = [];
      const closesError = closesAtError(input.closesAt, now);
      if (closesError) errors.push(closesError);
      if (options.length === 0) errors.push({ pointer: '/options', code: 'min', detail: 'En az bir tarih seçeneği ekleyin.' });
      const today = istanbulDate(now);
      const seen = new Set<string>();
      options.forEach((o, i) => {
        if (o.startDate === undefined || o.endDate === undefined) {
          errors.push({ pointer: `/options/${i}`, code: 'unsupported_combination', detail: 'Tarih oylamasına yalnız tarih aralığı eklenir.' });
          return;
        }
        const own = dateOptionErrors({ startDate: o.startDate, endDate: o.endDate }, today, `/options/${i}`);
        errors.push(...own);
        const key = `${o.startDate}/${o.endDate}`;
        if (own.length === 0 && seen.has(key)) errors.push({ pointer: `/options/${i}`, code: 'invariant', detail: 'Aynı tarih aralığı iki kez eklenemez.' });
        seen.add(key);
      });
      if (errors.length > 0) throw fail(errors);
      const open = await trx
        .selectFrom('trips.poll')
        .select('id')
        .where('trip_id', '=', tripId)
        .where('type', '=', 'date')
        .where('status', '=', 'open')
        .executeTakeFirst();
      if (open) throw new ProblemException(Problems.invalidState('Planda açık bir tarih oylaması var; yeni seçenekleri ona ekleyin ya da önce kapatın.'));
      const pollId = uuidv7(now);
      await trx
        .insertInto('trips.poll')
        .values({
          id: pollId,
          trip_id: tripId,
          type: 'date',
          // AC5: plan ayarı açıksa her yeni oylama anonimdir; anonimlik sonradan kapanmaz.
          anonymous: input.anonymous === true || trip.anonymous_votes,
          closes_at: input.closesAt ? new Date(input.closesAt) : null,
          created_by_member_id: me.memberId,
        })
        .execute();
      await trx
        .insertInto('trips.poll_option')
        .values(
          options.map((o) => ({
            poll_id: pollId,
            trip_id: tripId,
            poll_type: 'date' as const,
            start_date: o.startDate ?? null,
            end_date: o.endDate ?? null,
            place_id: null,
            plan_snapshot: null,
            snapshot_taken_at: null,
            source_plan_suggestion_id: null,
            added_by_member_id: me.memberId,
          })),
        )
        .execute();
      const [poll] = await pollViews(trx, tripId, me.memberId, now, pollId);
      if (!poll) throw new Error('Açılan oylama okunamadı');
      return poll;
    };
    try {
      if (idempotencyKey === undefined) {
        return { poll: await inTrip(this.db, principal, tripId, true, work), replayed: false };
      }
      if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
      if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
      const out = await this.idempotency.run(
        {
          ...idempotencyActor(principal),
          key: idempotencyKey,
          method: 'POST',
          routeTemplate: CREATE_ROUTE,
          pathParams: { tripId },
          body: input,
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const poll = await work(trx, await loadTrip(trx, principal, tripId, true));
          return { status: 201, body: poll, resourceType: 'poll', resourceId: poll.id };
        },
      );
      return { poll: out.body as Poll, replayed: out.replayed };
    } catch (err) {
      if (violates(err, 'poll_open_type_uq')) {
        throw new ProblemException(Problems.invalidState('Planda açık bir tarih oylaması var; yeni seçenekleri ona ekleyin ya da önce kapatın.'));
      }
      throw err;
    }
  }

  /** updatePoll (AC4): kapatma ya da son tarih değişikliği; sürümle (BUS-02). Kapanan oylama yeniden açılmaz. */
  async update(principal: Principal, tripId: string, pollId: string, input: Schemas['PollPatch']): Promise<Poll> {
    return inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('updatePoll', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const now = Date.now();
      const poll = await this.lockPoll(trx, tripId, pollId);
      const current = async () => (await pollViews(trx, tripId, me.memberId, now, pollId))[0] as Poll;
      if (effectiveStatus(poll, now) === 'closed') throw new ProblemException(Problems.invalidState('Oylama kapandı.'));
      if (input.version !== poll.version) throw new ProblemException(Problems.versionConflict(poll.version, await current()));
      if (input.status === 'closed' && input.closesAt !== undefined) {
        throw fail([{ pointer: '/closesAt', code: 'invariant', detail: 'Kapatılan oylamanın son tarihi değiştirilmez.' }]);
      }
      const closesError = closesAtError(input.closesAt, now);
      if (closesError) throw fail([closesError]);
      if (input.status === 'closed') {
        await trx
          .updateTable('trips.poll')
          .set({ status: 'closed', closed_at: sql<Date>`now()`, closed_by: 'member', closed_by_member_id: me.memberId, version: sql<number>`version + 1` })
          .where('id', '=', pollId)
          .execute();
        await this.outbox.add(trx, 'poll.closed', pollId, { tripId, pollId, closedBy: 'member' });
      } else if (input.closesAt !== undefined) {
        const next = input.closesAt === null ? null : new Date(input.closesAt);
        if ((next?.getTime() ?? null) !== (poll.closes_at?.getTime() ?? null)) {
          await trx.updateTable('trips.poll').set({ closes_at: next, version: sql<number>`version + 1` }).where('id', '=', pollId).execute();
        }
      }
      return current();
    });
  }

  /** addPollOption (AC1): tarih seçeneği; üye ve misafir yalnız plan ayarı açıksa. Plan ve tesis seçeneği GRP-07'de. */
  async addOption(
    principal: Principal,
    tripId: string,
    pollId: string,
    input: Schemas['PollOptionInput'],
    idempotencyKey: string | undefined,
  ): Promise<{ option: PollOption; replayed: boolean }> {
    const work = async (trx: Trx, { trip, me }: Loaded): Promise<PollOption> => {
      const gate = checkGate('addPollOption', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      if ((me.role === 'member' || me.role === 'guest') && !trip.members_can_add_options) {
        throw new ProblemException(Problems.forbidden());
      }
      const now = Date.now();
      const poll = await this.lockPoll(trx, tripId, pollId);
      if (effectiveStatus(poll, now) === 'closed') throw new ProblemException(Problems.invalidState('Oylama kapandı.'));
      const date = input as { startDate?: string; endDate?: string };
      if (poll.type !== 'date' || date.startDate === undefined || date.endDate === undefined) {
        throw fail([{ pointer: '', code: 'unsupported_combination', detail: 'Bu oylamaya yalnız tarih aralığı eklenebilir.' }]);
      }
      const range = { startDate: date.startDate, endDate: date.endDate };
      const errors = dateOptionErrors(range, istanbulDate(now), '');
      if (errors.length > 0) throw fail(errors);
      const existing = await activeOptions(trx, tripId, pollId);
      if (existing.some((o) => o.start_date === range.startDate && o.end_date === range.endDate)) {
        throw fail([{ pointer: '', code: 'invariant', detail: 'Bu tarih aralığı zaten seçenek.' }]);
      }
      if (existing.length >= MAX_DATE_OPTIONS) {
        throw new ProblemException(
          Problems.resourceLimitReached('poll_options', `Bir tarih oylamasında en çok ${MAX_DATE_OPTIONS} seçenek olabilir.`),
        );
      }
      const row = await trx
        .insertInto('trips.poll_option')
        .values({
          poll_id: pollId,
          trip_id: tripId,
          poll_type: 'date',
          start_date: range.startDate,
          end_date: range.endDate,
          place_id: null,
          plan_snapshot: null,
          snapshot_taken_at: null,
          source_plan_suggestion_id: null,
          added_by_member_id: me.memberId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx.updateTable('trips.poll').set({ version: sql<number>`version + 1` }).where('id', '=', pollId).execute();
      const option = (await activeOptions(trx, tripId, pollId)).find((o) => o.id === row.id);
      if (!option) throw new Error('Eklenen seçenek okunamadı');
      return optionView(option);
    };
    try {
      if (idempotencyKey === undefined) {
        return { option: await inTrip(this.db, principal, tripId, false, work), replayed: false };
      }
      if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
      if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
      const out = await this.idempotency.run(
        {
          ...idempotencyActor(principal),
          key: idempotencyKey,
          method: 'POST',
          routeTemplate: OPTION_ROUTE,
          pathParams: { tripId, pollId },
          body: input,
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const option = await work(trx, await loadTrip(trx, principal, tripId, false));
          return { status: 201, body: option, resourceType: 'poll_option', resourceId: option.id };
        },
      );
      return { option: out.body as PollOption, replayed: out.replayed };
    } catch (err) {
      if (violates(err, 'poll_option_limit_ck')) {
        throw new ProblemException(
          Problems.resourceLimitReached('poll_options', `Bir tarih oylamasında en çok ${MAX_DATE_OPTIONS} seçenek olabilir.`),
        );
      }
      if (violates(err, 'poll_option_dates_uq')) throw fail([{ pointer: '', code: 'invariant', detail: 'Bu tarih aralığı zaten seçenek.' }]);
      throw err;
    }
  }

  /** putMyVotes (AC2; GRP-07 AC3): tam yerine koyma; boş dizi oyları geri çeker. Yalnız `planning` ve açık oylama. */
  async putMyVotes(principal: Principal, tripId: string, pollId: string, input: Schemas['VotesInput']): Promise<Poll> {
    try {
      return await inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
        const gate = checkGate('putMyVotes', me.role, trip.status);
        if (!gate.ok) throw gateProblem(gate);
        const now = Date.now();
        const poll = await this.lockPoll(trx, tripId, pollId);
        if (effectiveStatus(poll, now) === 'closed') throw new ProblemException(Problems.invalidState('Oylama kapandı; oy değiştirilemez.'));
        const optionIds = new Set((await activeOptions(trx, tripId, pollId)).map((o) => o.id));
        const dateVotes = 'votes' in input ? input.votes : undefined;
        const planVotes = 'rankings' in input ? input.rankings : undefined;
        let rows: { option_id: string; date_value: DateValue | null; plan_rank: number | null }[];
        if (poll.type === 'date') {
          if (dateVotes === undefined) throw fail([{ pointer: '/votes', code: 'required', detail: 'Tarih oylamasında her seçenek için oy verin.' }]);
          const errors = dateVoteErrors(dateVotes, optionIds);
          if (errors.length > 0) throw fail(errors);
          rows = dateVotes.map((v) => ({ option_id: v.optionId, date_value: v.value, plan_rank: null }));
        } else {
          if (planVotes === undefined) throw fail([{ pointer: '/rankings', code: 'required', detail: 'Plan oylamasında seçenekleri sıralayın.' }]);
          const errors = planVoteErrors(planVotes, optionIds);
          if (errors.length > 0) throw fail(errors);
          rows = planVotes.map((r) => ({ option_id: r.optionId, date_value: null, plan_rank: r.rank }));
        }
        await trx.deleteFrom('trips.vote').where('poll_id', '=', pollId).where('member_id', '=', me.memberId).execute();
        if (rows.length > 0) {
          await trx
            .insertInto('trips.vote')
            .values(rows.map((r) => ({ ...r, member_id: me.memberId, poll_id: pollId, trip_id: tripId, poll_type: poll.type })))
            .execute();
        }
        return (await pollViews(trx, tripId, me.memberId, now, pollId))[0] as Poll;
      });
    } catch (err) {
      if (violates(err, 'vote_poll_open_ck')) throw new ProblemException(Problems.invalidState('Oylama kapandı; oy değiştirilemez.'));
      if (violates(err, 'vote_option_active_ck')) throw fail([{ pointer: '', code: 'reference_not_found', detail: 'Seçenek bu oylamada bulunamadı.' }]);
      throw err;
    }
  }

  /** Oylama bu planın değilse ya da kimlik bozuksa 404 (AZ-04). Satır işlem sonuna kadar kilitli. */
  private async lockPoll(trx: Trx, tripId: string, pollId: string): Promise<PollRow> {
    if (!UUID_V7_PATTERN.test(pollId)) throw new ProblemException(Problems.notFound());
    const row = await trx
      .selectFrom('trips.poll')
      .select(POLL_COLUMNS)
      .where('id', '=', pollId)
      .where('trip_id', '=', tripId)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw new ProblemException(Problems.notFound());
    return row;
  }
}
