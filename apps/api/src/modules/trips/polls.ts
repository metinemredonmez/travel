// Tarih ve plan oylaması, oylar (GRP-06 AC1–AC5; GRP-07 AC1–AC3, AC5; PRD §6.2; 43-openapi createPoll, listPolls,
// updatePoll, addPollOption, putMyVotes; AZ-01, AZ-04, BUS-01, BUS-02, API-02, INP-01).
// - Karar sırası (43-api §5): plan kapsamı (404) → rol ve durum kapısı (403, 409) → nesne (oylama yok 404, kapalı
//   409) → gövde (422). Seçenek eklemede üye ve misafir yalnız plan ayarı açıksa (`membersCanAddOptions`).
// - Anonim oylamada (AC5) başkasının oyu iki bariyerle gizlenir: satır politikası okutmaz, görünüm de `ballots`
//   alanını null döner. Sayımlar `trips.poll_tallies` ile; üye kimliği taşımaz.
// - Son tarihi geçmiş açık oylama, worker kapatana kadar da kapalı gösterilir ve oy almaz (veritabanı da reddeder).
// - Oy PUT'u tam yerine koymadır: oylama satırı kilitlenir, üyenin bu oylamadaki oyları silinip yeniden yazılır; aynı
//   üyenin iki cihazdan eşzamanlı isteği sırayla işlenir (BUS-02).
// - Plan seçeneği (GRP-07): Radar planından (isteyenin okuyabildiği arama; AZ-04) ya da yayındaki tesisten. Kart
//   radar modülünde grubun katılımcılarıyla hesaplanır (RadarPollCards); çelişkiler kartla birlikte `plan_snapshot`
//   içinde `warnings` anahtarıyla saklanır. Kart, oylama kilidi alınmadan hesaplanır; kilit yalnız yazmada tutulur ve
//   oylamanın durumu kilitten sonra yeniden denetlenir. Sınır ve aynı tesis yarışını veritabanı da keser.
// - Kart yenileme (GRP-07 AC4): kart, hesaplandığı bağlamın parmak iziyle (öndeki tarih, kişi sayısı, katılımcı
//   kısıtları) saklanır. Oylama listesi okunurken açık oylamalardaki kartların izi güncel bağlamla karşılaştırılır;
//   farklıysa kart yeniden hesaplanır, oylar korunur ve değerler değiştiyse "Bilgiler değişti" rozeti
//   (`info_changed_at`) yanar. İzi olmayan ilk kart (Radar'dan plan açılışı) rozetsiz yenilenir. Eşzamanlı iki okuma
//   aynı kartı iki kez yazmaz (koşullu güncelleme).
import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext } from '../../platform/actor-context.js';
import type { Db } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { Outbox } from '../../platform/outbox.js';
import type { BackupReason } from '../../platform/events.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN, uuidv7 } from '../../platform/uuidv7.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { type PlaceMember, type PlanTimeline, type PollCardInput, RadarPollCards } from '../radar/index.js';
import { unlistedSummary } from './listing.js';
import { checkGate } from './policy.js';
import {
  closesAtError,
  type DateValue,
  EMPTY_TALLY,
  dateLabel,
  dateOptionErrors,
  dateVoteErrors,
  istanbulDate,
  MAX_DATE_OPTIONS,
  MAX_PLAN_OPTIONS,
  planVoteErrors,
  rankDateResults,
  rankPlanResults,
  type Tally,
} from './poll-rules.js';
import { gateProblem, idempotencyActor, inTrip, type Loaded, loadTrip, replayAccess, type Trx } from './scope.js';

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
  /** B planı oylaması (GRP-15): yeniden açılan karar ve neden; değilse ikisi de null. */
  backup_decision_id: string | null;
  backup_reason: BackupReason | null;
}

interface OptionRow {
  id: string;
  poll_id: string;
  poll_type: 'date' | 'plan';
  place_id: string | null;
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

/**
 * Saklanan kart: 43-openapi PlanSnapshot, kart hesaplanırkenki çelişkiler (GRP-07 AC5) ve hesaplandığı bağlamın izi
 * (AC4; yanıta girmez).
 */
type StoredSnapshot = Schemas['PlanSnapshot'] & { warnings?: Schemas['PollOptionWarning'][]; basis?: string };

/** Kartın grup bağlamı: katılımcılar, tarihler ve kişi sayısı (tesis kimliği hariç). */
export type CardContext = Omit<PollCardInput, 'placeId'>;

interface ParticipantRow {
  rsvp: string;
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
}

/** Seçenek girdisinin üç biçimi (43-openapi PollOptionInput; gövde şeması biçimi zaten denetler). */
interface OptionInput {
  startDate?: string;
  endDate?: string;
  searchId?: string;
  planId?: string;
  placeId?: string;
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

/** `unlisted`: tesis artık yayında değil (GRP-08 AC3) — kart salt okunur özete iner, uyarılar düşer. */
function optionView(o: OptionRow, unlisted = false): PollOption {
  const stored = (o.plan_snapshot ?? null) as StoredSnapshot | null;
  let snapshot: Schemas['PlanSnapshot'] | null = null;
  let warnings: Schemas['PollOptionWarning'][] = [];
  if (stored !== null) {
    const { warnings: saved, ...rest } = stored;
    delete rest.basis; // iz yanıta girmez
    snapshot = unlisted ? unlistedSummary(rest) : rest;
    warnings = unlisted ? [] : (saved ?? []);
  }
  return {
    id: o.id,
    label: o.poll_type === 'date' ? dateLabel(o.start_date ?? '', o.end_date ?? '') : (snapshot?.placeName ?? 'Plan'),
    startDate: o.start_date,
    endDate: o.end_date,
    planSnapshot: snapshot,
    infoChanged: o.info_changed_at !== null,
    warnings,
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
    .select(['id', 'poll_id', 'poll_type', 'place_id', 'plan_snapshot', 'info_changed_at', 'added_by_member_id', 'created_at'])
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

const POLL_COLUMNS = ['id', 'type', 'status', 'anonymous', 'closes_at', 'created_at', 'version', 'backup_decision_id', 'backup_reason'] as const;

/** Planın oylamaları; `pollId` verilirse yalnız o. Oylar satır politikasından geçenlerdir. */
/** Verilen tesislerden yayında olanlar (katalog; GRP-08 AC3). */
type ListedPlaces = (ids: readonly string[]) => Promise<Set<string>>;

async function pollViews(
  trx: Trx,
  listed: ListedPlaces,
  tripId: string,
  memberId: string,
  now: number,
  pollId?: string,
): Promise<Poll[]> {
  let q = trx.selectFrom('trips.poll').select(POLL_COLUMNS).where('trip_id', '=', tripId);
  if (pollId !== undefined) q = q.where('id', '=', pollId);
  const polls = (await q.orderBy('created_at').orderBy('id').execute()) as PollRow[];
  if (polls.length === 0) return [];
  const options = await activeOptions(trx, tripId, pollId);
  const tallies = await tallyMap(trx, tripId);
  let vq = trx.selectFrom('trips.vote').select(['poll_id', 'option_id', 'member_id', 'date_value', 'plan_rank']).where('trip_id', '=', tripId);
  if (pollId !== undefined) vq = vq.where('poll_id', '=', pollId);
  const votes = (await vq.orderBy('member_id').orderBy('option_id').execute()) as VoteRow[];
  const places = [...new Set(options.flatMap((o) => (o.place_id === null ? [] : [o.place_id])))];
  const published = await listed(places);
  const view = (o: OptionRow) => optionView(o, o.place_id !== null && !published.has(o.place_id));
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
      backup: p.backup_decision_id !== null && p.backup_reason !== null ? { decisionId: p.backup_decision_id, reason: p.backup_reason } : null,
      options: own.map(view),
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

/**
 * Planın tarihleri (GRP-05 AC5, GRP-07 AC2): öndeki tarih seçeneği; yoksa planın tarih aralığı (`date_window` üst
 * sınırı hariç); ikisi de yoksa null. B planı oylaması (GRP-15) kararın günleri içindir: ondan sonra tarih oylaması açılmadıysa
 * o günler geçerlidir (karar öndeki seçenekten farklı bir tarihi seçmiş olabilir).
 */
export async function planningDates(trx: Trx, tripId: string): Promise<{ startDate: string; endDate: string } | null> {
  const last = await trx
    .selectFrom('trips.poll as p')
    .leftJoin('trips.trip_decision as d', 'd.id', 'p.backup_decision_id')
    .select([sql<string | null>`d.start_date::text`.as('startDate'), sql<string | null>`d.end_date::text`.as('endDate')])
    .where('p.trip_id', '=', tripId)
    .where((eb) => eb.or([eb('p.backup_decision_id', 'is not', null), eb('p.type', '=', 'date')]))
    .orderBy('p.created_at', 'desc')
    .orderBy('p.id', 'desc')
    .executeTakeFirst();
  if (last && last.startDate !== null && last.endDate !== null) return { startDate: last.startDate, endDate: last.endDate };
  const leading = await leadingDateOption(trx, tripId);
  if (leading) return { startDate: leading.startDate, endDate: leading.endDate };
  const row = await trx
    .selectFrom('trips.trip')
    .select([sql<string>`lower(date_window)::text`.as('startDate'), sql<string>`(upper(date_window) - 1)::text`.as('endDate')])
    .where('id', '=', tripId)
    .where('date_window', 'is not', null)
    .executeTakeFirst();
  return row ?? null;
}

/** Karar özeti için oylama durumu (AI-04): sıralı sonuçlar, etiket ve sayımlar. Üye kimliği ve oy içermez. */
export interface PollStanding {
  status: 'open' | 'closed';
  results: { optionId: string; rank: number; label: string; yes: number; maybe: number; no: number; points: number; firstChoices: number }[];
}

/**
 * Türünün güncel oylaması (açık olan; yoksa en son açılan) ve sonuçları; oylama yoksa null. Sayımlar
 * `trips.poll_tallies` ile (anonim oylamada da yalnız toplam). Sıralama oylama ekranıyla aynıdır.
 */
export async function currentPollStanding(trx: Trx, tripId: string, type: 'date' | 'plan', now: number): Promise<PollStanding | null> {
  const poll = await trx
    .selectFrom('trips.poll')
    .select(['id', 'status', 'closes_at'])
    .where('trip_id', '=', tripId)
    .where('type', '=', type)
    .orderBy(sql`(status = 'open')`, 'desc')
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (!poll) return null;
  const options = await activeOptions(trx, tripId, poll.id);
  const tallies = await tallyMap(trx, tripId);
  const byId = new Map(options.map((o) => [o.id, o]));
  return {
    status: effectiveStatus(poll as PollRow, now),
    results: results(type, options, tallies).map((r) => {
      const o = byId.get(r.optionId)!;
      const snapshot = (o.plan_snapshot ?? null) as StoredSnapshot | null;
      const t = tallies.get(r.optionId) ?? EMPTY_TALLY;
      return {
        optionId: r.optionId,
        rank: r.rank,
        label: type === 'date' ? dateLabel(o.start_date ?? '', o.end_date ?? '') : (snapshot?.placeName ?? 'Plan'),
        ...t,
      };
    }),
  };
}

/** Karar için seçenek (GRP-08 AC1): kendi oylamasındaki sırası. Sıra 1 kazanandır; eşit sonuçlar kazananı paylaşır. */
export interface OptionStanding {
  id: string;
  pollId: string;
  type: 'date' | 'plan';
  startDate: string | null;
  endDate: string | null;
  placeId: string | null;
  rank: number;
}

/**
 * Planın etkin seçeneği ve oylamasındaki sırası; yoksa (başka plan, kaldırılmış ya da biçimsiz kimlik) null. Sıra oy
 * sayımından sunucuda hesaplanır; istemcinin kazanan bilgisine güvenilmez (41 §10.3).
 */
export async function optionStanding(trx: Trx, tripId: string, optionId: string): Promise<OptionStanding | null> {
  if (!UUID_V7_PATTERN.test(optionId)) return null;
  const own = await trx
    .selectFrom('trips.poll_option')
    .select(['poll_id', 'place_id'])
    .where('trip_id', '=', tripId)
    .where('id', '=', optionId)
    .where('removed_at', 'is', null)
    .executeTakeFirst();
  if (!own) return null;
  const options = await activeOptions(trx, tripId, own.poll_id);
  const option = options.find((o) => o.id === optionId);
  if (!option) return null;
  const ranked = results(option.poll_type, options, await tallyMap(trx, tripId));
  return {
    id: option.id,
    pollId: option.poll_id,
    type: option.poll_type,
    startDate: option.start_date,
    endDate: option.end_date,
    placeId: own.place_id,
    rank: ranked.find((r) => r.optionId === optionId)?.rank ?? 1,
  };
}

/**
 * Kartın grup bağlamı (GRP-07 AC2, AC5). Katılımcılar `trips.group_radar_members` ile (Geliyorum ya da Belki ve her
 * zaman organizatör); kısıt değerleri yalnız motora gider. Kişi sayısı "Geliyorum" diyenlerdir (GRP-09 AC1); kimse
 * yoksa katılımcı sayısı (Varsayım). Yalnız sıkı bütçe sert kısıttır (GRP-05 AC7).
 */
export async function cardContext(trx: Trx, tripId: string): Promise<CardContext> {
  const { rows } = await sql<ParticipantRow>`
    SELECT rsvp, pets_count, pets_size, origin_cell_id::text AS origin_cell_id, district_id, max_drive_minutes,
           budget_pp_max_kurus::text AS budget_pp_max_kurus, budget_mode, required_tags
      FROM trips.group_radar_members(${tripId}::uuid)`.execute(trx);
  const members: PlaceMember[] = rows.map((r) => ({
    origin: r.origin_cell_id === null ? null : { cellStored: r.origin_cell_id, districtId: r.district_id },
    maxDriveMinutes: r.max_drive_minutes,
    pets: { count: r.pets_count, size: r.pets_count > 0 ? r.pets_size : null },
    requiredTags: r.required_tags,
    strictBudgetKurus: r.budget_mode === 'strict' && r.budget_pp_max_kurus !== null ? Number(r.budget_pp_max_kurus) : null,
  }));
  const going = rows.filter((r) => r.rsvp === 'going').length;
  return { members, dates: await planningDates(trx, tripId), headcount: Math.max(1, going > 0 ? going : rows.length) };
}

interface NewOptionRow {
  poll_id: string;
  trip_id: string;
  poll_type: 'date' | 'plan';
  start_date: string | null;
  end_date: string | null;
  place_id: string | null;
  plan_snapshot: string | null;
  snapshot_taken_at: Date | null;
  source_plan_suggestion_id: string | null;
  plan_timeline: string | null;
  added_by_member_id: string;
}

function dateRow(pollId: string, tripId: string, memberId: string, startDate: string, endDate: string): NewOptionRow {
  return {
    poll_id: pollId,
    trip_id: tripId,
    poll_type: 'date',
    start_date: startDate,
    end_date: endDate,
    place_id: null,
    plan_snapshot: null,
    snapshot_taken_at: null,
    source_plan_suggestion_id: null,
    plan_timeline: null,
    added_by_member_id: memberId,
  };
}

/**
 * Kartın hesaplandığı bağlamın izi (AC4): tarih, kişi sayısı ve katılımcıların kısıtları. Değerler değil yalnız SHA-256
 * özeti saklanır; yanıta girmez. Katılımcı sırası izi etkilemez.
 */
function contextBasis(c: CardContext): string {
  const members = c.members
    .map((m) =>
      JSON.stringify([
        m.origin?.cellStored ?? null,
        m.origin?.districtId ?? null,
        m.maxDriveMinutes,
        m.pets.count,
        m.pets.size,
        [...m.requiredTags].sort(),
        m.strictBudgetKurus,
      ]),
    )
    .sort();
  return createHash('sha256')
    .update(JSON.stringify([c.dates?.startDate ?? null, c.dates?.endDate ?? null, c.headcount, members]))
    .digest('base64url');
}

/** Rozet için karşılaştırılan kart içeriği (iz hariç). */
function cardContent(s: StoredSnapshot): string {
  return JSON.stringify([s.placeName, s.licenseNumber ?? null, s.perPerson ?? null, s.longestDriveMinutes ?? null, s.weather ?? null, s.warnings ?? []]);
}

function isPlaceInput(o: OptionInput): boolean {
  return (o.searchId !== undefined && o.planId !== undefined) || o.placeId !== undefined;
}

function openPollProblem(type: 'date' | 'plan'): ProblemException {
  return new ProblemException(
    Problems.invalidState(
      type === 'date'
        ? 'Planda açık bir tarih oylaması var; yeni seçenekleri ona ekleyin ya da önce kapatın.'
        : 'Planda açık bir plan oylaması var; yeni seçenekleri ona ekleyin ya da önce kapatın.',
    ),
  );
}

function optionLimitProblem(type: 'date' | 'plan'): ProblemException {
  return new ProblemException(
    type === 'date'
      ? Problems.resourceLimitReached('poll_options', `Bir tarih oylamasında en çok ${MAX_DATE_OPTIONS} seçenek olabilir.`)
      : Problems.resourceLimitReached('poll_options', `Bir plan oylamasında en çok ${MAX_PLAN_OPTIONS} seçenek olabilir.`),
  );
}

interface ResolvedPlace {
  placeId: string;
  /** Radar planından geldiyse plan önerisinin kimliği (`source_plan_suggestion_id`). */
  planId: string | null;
  /** Radar planının zaman çizelgesi (GRP-10 AC2); tesis seçeneğinde null. */
  timeline: PlanTimeline | null;
  pointer: string;
}

@Injectable()
export class TripPolls {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly idempotency: Idempotency,
    private readonly outbox: Outbox,
    private readonly cards: RadarPollCards,
    private readonly catalog: CatalogRadarReads,
  ) {}

  private readonly listed: ListedPlaces = (ids) => this.catalog.publishedPlaceIds(ids);

  /**
   * listPolls: planın bütün oylamaları; anonim oylamada yalnız toplamlar ve kendi oyu (GRP-06 AC5). Açık plan
   * oylamalarının kartları bağlam değiştiyse önce yenilenir (GRP-07 AC4).
   */
  async list(principal: Principal, tripId: string): Promise<{ items: Poll[] }> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('listPolls', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const now = Date.now();
      await this.refreshCards(trx, tripId, now);
      return { items: await pollViews(trx, this.listed, tripId, me.memberId, now) };
    });
  }

  /**
   * GRP-07 AC4: açık plan oylamalarında izi güncel bağlamla tutmayan kartları yeniden hesaplar. Oylar korunur.
   * Değerler değiştiyse rozet yanar; izi olmayan ilk kart rozetsiz yenilenir. Tesis yayından kalktıysa kart
   * olduğu gibi kalır, yalnız iz güncellenir (her okumada yeniden denenmez). Koşullu güncelleme: eşzamanlı başka
   * okuma kartı yenilediyse bu yazma bir şey yapmaz.
   */
  private async refreshCards(trx: Trx, tripId: string, now: number): Promise<void> {
    const rows = await trx
      .selectFrom('trips.poll_option as o')
      .innerJoin('trips.poll as p', 'p.id', 'o.poll_id')
      .select(['o.id', 'o.place_id', 'o.plan_snapshot'])
      .where('o.trip_id', '=', tripId)
      .where('o.poll_type', '=', 'plan')
      .where('o.removed_at', 'is', null)
      .where('p.status', '=', 'open')
      .where((eb) => eb.or([eb('p.closes_at', 'is', null), eb('p.closes_at', '>', new Date(now))]))
      .orderBy('o.id')
      .execute();
    if (rows.length === 0) return;
    const context = await cardContext(trx, tripId);
    const basis = contextBasis(context);
    for (const row of rows) {
      const old = (row.plan_snapshot ?? null) as StoredSnapshot | null;
      if (old === null || row.place_id === null || old.basis === basis) continue;
      const card = await this.cards.card({ placeId: row.place_id, ...context });
      const next: StoredSnapshot = card ? { ...card.snapshot, warnings: card.warnings, basis } : { ...old, basis };
      const changed = card !== null && old.basis !== undefined && cardContent(old) !== cardContent(next);
      await trx
        .updateTable('trips.poll_option')
        .set({
          plan_snapshot: JSON.stringify(next),
          ...(card ? { snapshot_taken_at: new Date(now) } : {}),
          ...(changed ? { info_changed_at: new Date(now) } : {}),
        })
        .where('id', '=', row.id)
        .where(sql<boolean>`plan_snapshot->>'basis' IS NOT DISTINCT FROM ${old.basis ?? null}::text`)
        .execute();
    }
  }

  /** createPoll (GRP-06 AC1, AC4, AC5; GRP-07 AC1): tarih oylaması tarih aralıklarıyla, plan oylaması plan ve tesislerle. */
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
      const options = (input.options ?? []) as OptionInput[];
      const errors: FieldError[] = [];
      const closesError = closesAtError(input.closesAt, now);
      if (closesError) errors.push(closesError);
      const pollId = uuidv7(now);
      let rows: NewOptionRow[];
      if (input.type === 'date') {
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
        await this.ensureNoOpenPoll(trx, tripId, 'date');
        rows = options.map((o) => dateRow(pollId, tripId, me.memberId, o.startDate ?? '', o.endDate ?? ''));
      } else {
        if (options.length === 0) errors.push({ pointer: '/options', code: 'min', detail: 'En az bir plan ya da tesis seçeneği ekleyin.' });
        if (options.length > MAX_PLAN_OPTIONS) {
          errors.push({ pointer: '/options', code: 'max', detail: `Plan oylamasında en çok ${MAX_PLAN_OPTIONS} seçenek olabilir.` });
        }
        options.forEach((o, i) => {
          if (!isPlaceInput(o)) {
            errors.push({ pointer: `/options/${i}`, code: 'unsupported_combination', detail: 'Plan oylamasına bir Radar planı ya da tesis eklenir.' });
          }
        });
        if (errors.length > 0) throw fail(errors);
        // 409 kartlar hesaplanmadan önce (43-api §5 sırası: durum, sonra gövdenin başvuruları).
        await this.ensureNoOpenPoll(trx, tripId, 'plan');
        const resolved: ResolvedPlace[] = [];
        const seen = new Set<string>();
        for (const [i, o] of options.entries()) {
          const r = await this.resolvePlace(trx, principal, tripId, o, `/options/${i}`);
          if ('code' in r) errors.push(r);
          else if (seen.has(r.placeId)) errors.push({ pointer: `/options/${i}`, code: 'invariant', detail: 'Aynı tesis iki kez eklenemez.' });
          else {
            seen.add(r.placeId);
            resolved.push(r);
          }
        }
        if (errors.length > 0) throw fail(errors);
        const context = await cardContext(trx, tripId);
        rows = [];
        for (const r of resolved) {
          const row = await this.planRow(pollId, tripId, me.memberId, r, context, now);
          if ('code' in row) errors.push(row);
          else rows.push(row);
        }
        if (errors.length > 0) throw fail(errors);
      }
      await trx
        .insertInto('trips.poll')
        .values({
          id: pollId,
          trip_id: tripId,
          type: input.type,
          // AC5: plan ayarı açıksa her yeni oylama anonimdir; anonimlik sonradan kapanmaz.
          anonymous: input.anonymous === true || trip.anonymous_votes,
          closes_at: input.closesAt ? new Date(input.closesAt) : null,
          created_by_member_id: me.memberId,
        })
        .execute();
      await trx.insertInto('trips.poll_option').values(rows).execute();
      // NOT-01: oylama açıldı bildirimi (alıcılar dağıtımda hesaplanır; açan hariç).
      await this.outbox.add(trx, 'poll.opened', pollId, { tripId, pollId, pollType: input.type });
      const [poll] = await pollViews(trx, this.listed, tripId, me.memberId, now, pollId);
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
          onReplay: replayAccess(principal, 'createPoll', tripId),
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const poll = await work(trx, await loadTrip(trx, principal, tripId, true));
          return { status: 201, body: poll, resourceType: 'poll', resourceId: poll.id };
        },
      );
      return { poll: out.body as Poll, replayed: out.replayed };
    } catch (err) {
      if (violates(err, 'poll_open_type_uq')) throw openPollProblem(input.type);
      if (violates(err, 'poll_option_place_uq')) throw fail([{ pointer: '/options', code: 'invariant', detail: 'Aynı tesis iki kez eklenemez.' }]);
      throw err;
    }
  }

  /**
   * B planı oylaması (GRP-15): çağıran kararı aynı transaction'da yeniden açmıştır. Kartlar kararın günleriyle hesaplanır. Yayında
   * olmayan ya da tekrar eden seçenek alan hatasıdır (`/placeIds/{i}`); karardaki tesis yayında değilse sessizce atlanır.
   */
  async openBackup(
    trx: Trx,
    { trip, me }: Loaded,
    decision: { id: string; placeId: string; planOptionId: string; startDate: string; endDate: string },
    input: { placeIds: readonly string[]; closesAt: Date; reason: BackupReason },
    now: number,
  ): Promise<{ pollId: string; view: () => Promise<Poll> }> {
    const pollId = uuidv7(now);
    const context: CardContext = { ...(await cardContext(trx, trip.id)), dates: { startDate: decision.startDate, endDate: decision.endDate } };
    const errors: FieldError[] = [];
    const rows: NewOptionRow[] = [];
    const kept = await trx.selectFrom('trips.poll_option').select('plan_timeline').where('id', '=', decision.planOptionId).executeTakeFirst();
    const current = await this.planRow(pollId, trip.id, me.memberId, { placeId: decision.placeId, planId: null, timeline: null, pointer: '' }, context, now);
    // Eski plan yeniden seçilirse Radar zaman çizelgesi kaybolmasın (GRP-10 AC2).
    if (!('code' in current)) rows.push({ ...current, plan_timeline: kept?.plan_timeline ? JSON.stringify(kept.plan_timeline) : null });
    for (const [i, placeId] of input.placeIds.entries()) {
      const pointer = `/placeIds/${i}`;
      if (placeId === decision.placeId) {
        errors.push({ pointer, code: 'invariant', detail: 'Karardaki tesis oylamaya zaten eklenir.' });
        continue;
      }
      const row = await this.planRow(pollId, trip.id, me.memberId, { placeId, planId: null, timeline: null, pointer }, context, now);
      if ('code' in row) errors.push({ ...row, pointer });
      else rows.push(row);
    }
    if (errors.length > 0) throw fail(errors);
    await trx
      .insertInto('trips.poll')
      .values({
        id: pollId,
        trip_id: trip.id,
        type: 'plan',
        anonymous: trip.anonymous_votes,
        closes_at: input.closesAt,
        created_by_member_id: me.memberId,
        backup_decision_id: decision.id,
        backup_reason: input.reason,
      })
      .execute();
    await trx.insertInto('trips.poll_option').values(rows).execute();
    await this.outbox.add(trx, 'poll.opened', pollId, { tripId: trip.id, pollId, pollType: 'plan', backupReason: input.reason });
    return { pollId, view: async () => (await pollViews(trx, this.listed, trip.id, me.memberId, now, pollId))[0] as Poll };
  }

  /** updatePoll (AC4): kapatma ya da son tarih değişikliği; sürümle (BUS-02). Kapanan oylama yeniden açılmaz. */
  async update(principal: Principal, tripId: string, pollId: string, input: Schemas['PollPatch']): Promise<Poll> {
    return inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('updatePoll', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const now = Date.now();
      const poll = await this.readPoll(trx, tripId, pollId, true);
      const current = async () => (await pollViews(trx, this.listed, tripId, me.memberId, now, pollId))[0] as Poll;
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

  /**
   * addPollOption (GRP-06 AC1, GRP-07 AC1): tarih oylamasına tarih aralığı, plan oylamasına Radar planı ya da tesis;
   * üye ve misafir yalnız plan ayarı açıksa. Çelişen seçenek eklenir, kartında uyarı taşır (GRP-07 AC5).
   */
  async addOption(
    principal: Principal,
    tripId: string,
    pollId: string,
    input: Schemas['PollOptionInput'],
    idempotencyKey: string | undefined,
  ): Promise<{ option: PollOption; replayed: boolean }> {
    let pollType: 'date' | 'plan' = 'date';
    const work = async (trx: Trx, { trip, me }: Loaded): Promise<PollOption> => {
      const gate = checkGate('addPollOption', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      if ((me.role === 'member' || me.role === 'guest') && !trip.members_can_add_options) {
        throw new ProblemException(Problems.forbidden());
      }
      const now = Date.now();
      const o = input as OptionInput;
      const peek = await this.readPoll(trx, tripId, pollId, false);
      pollType = peek.type;
      if (effectiveStatus(peek, now) === 'closed') throw new ProblemException(Problems.invalidState('Oylama kapandı.'));
      let row: NewOptionRow;
      if (peek.type === 'date') {
        await this.readPoll(trx, tripId, pollId, true);
        if (o.startDate === undefined || o.endDate === undefined) {
          throw fail([{ pointer: '', code: 'unsupported_combination', detail: 'Bu oylamaya yalnız tarih aralığı eklenebilir.' }]);
        }
        const range = { startDate: o.startDate, endDate: o.endDate };
        const errors = dateOptionErrors(range, istanbulDate(now), '');
        if (errors.length > 0) throw fail(errors);
        const existing = await activeOptions(trx, tripId, pollId);
        if (existing.some((x) => x.start_date === range.startDate && x.end_date === range.endDate)) {
          throw fail([{ pointer: '', code: 'invariant', detail: 'Bu tarih aralığı zaten seçenek.' }]);
        }
        if (existing.length >= MAX_DATE_OPTIONS) throw optionLimitProblem('date');
        row = dateRow(pollId, tripId, me.memberId, range.startDate, range.endDate);
      } else {
        if (!isPlaceInput(o)) {
          throw fail([{ pointer: '', code: 'unsupported_combination', detail: 'Plan oylamasına bir Radar planı ya da tesis eklenir.' }]);
        }
        const resolved = await this.resolvePlace(trx, principal, tripId, o, '');
        if ('code' in resolved) throw fail([resolved]);
        const existing = await activeOptions(trx, tripId, pollId);
        if (existing.some((x) => (x.plan_snapshot as StoredSnapshot | null)?.placeId === resolved.placeId)) {
          throw fail([{ pointer: '', code: 'invariant', detail: 'Bu tesis zaten seçenek.' }]);
        }
        if (existing.length >= MAX_PLAN_OPTIONS) throw optionLimitProblem('plan');
        // Kart kilitsiz hesaplanır; oylamanın durumu kilitten sonra yeniden denetlenir.
        const built = await this.planRow(pollId, tripId, me.memberId, resolved, await cardContext(trx, tripId), now);
        if ('code' in built) throw fail([built]);
        row = built;
        const locked = await this.readPoll(trx, tripId, pollId, true);
        if (effectiveStatus(locked, Date.now()) === 'closed') throw new ProblemException(Problems.invalidState('Oylama kapandı.'));
      }
      const inserted = await trx.insertInto('trips.poll_option').values(row).returning('id').executeTakeFirstOrThrow();
      // Üye oylama satırını yazamaz (denetim D-03); sürüm yalnız dar fonksiyonla artar. Oylama kilitli ve açık.
      const { rows: touched } = await sql<{ v: number | null }>`SELECT trips.touch_poll(${pollId}::uuid) AS v`.execute(trx);
      if (typeof touched[0]?.v !== 'number') throw new ProblemException(Problems.invalidState('Oylama kapandı.'));
      const option = (await activeOptions(trx, tripId, pollId)).find((x) => x.id === inserted.id);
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
          onReplay: replayAccess(principal, 'addPollOption', tripId),
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const option = await work(trx, await loadTrip(trx, principal, tripId, false));
          return { status: 201, body: option, resourceType: 'poll_option', resourceId: option.id };
        },
      );
      return { option: out.body as PollOption, replayed: out.replayed };
    } catch (err) {
      if (violates(err, 'poll_option_limit_ck')) throw optionLimitProblem(pollType);
      if (violates(err, 'poll_option_dates_uq')) throw fail([{ pointer: '', code: 'invariant', detail: 'Bu tarih aralığı zaten seçenek.' }]);
      if (violates(err, 'poll_option_place_uq')) throw fail([{ pointer: '', code: 'invariant', detail: 'Bu tesis zaten seçenek.' }]);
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
        const poll = await this.readPoll(trx, tripId, pollId, true);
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
        return (await pollViews(trx, this.listed, tripId, me.memberId, now, pollId))[0] as Poll;
      });
    } catch (err) {
      if (violates(err, 'vote_poll_open_ck')) throw new ProblemException(Problems.invalidState('Oylama kapandı; oy değiştirilemez.'));
      if (violates(err, 'vote_option_active_ck')) throw fail([{ pointer: '', code: 'reference_not_found', detail: 'Seçenek bu oylamada bulunamadı.' }]);
      throw err;
    }
  }

  /** Aynı türden açık oylama varsa 409 (GRP-06 AC1; veritabanında `poll_open_type_uq`). */
  private async ensureNoOpenPoll(trx: Trx, tripId: string, type: 'date' | 'plan'): Promise<void> {
    const open = await trx
      .selectFrom('trips.poll')
      .select('id')
      .where('trip_id', '=', tripId)
      .where('type', '=', type)
      .where('status', '=', 'open')
      .executeTakeFirst();
    if (open) throw openPollProblem(type);
  }

  /**
   * Plan ya da tesis seçeneğinin tesisi (AZ-04): okunamayan arama, olmayan plan ve biçimi bozuk kimlik aynı alan
   * hatasını alır (var/yok ayrımı yok). Tesisin yayında olduğu kart hesaplanırken denetlenir.
   */
  private async resolvePlace(trx: Trx, principal: Principal, tripId: string, o: OptionInput, pointer: string): Promise<ResolvedPlace | FieldError> {
    if (o.searchId !== undefined && o.planId !== undefined) {
      const found = await this.cards.planPlace(trx, principal, tripId, o.searchId, o.planId);
      if (!found) return { pointer: `${pointer}/searchId`, code: 'reference_not_found', detail: 'Radar planı bulunamadı.' };
      return { placeId: found.placeId, planId: found.planId, timeline: found.timeline, pointer };
    }
    const placeId = o.placeId ?? '';
    if (!UUID_V7_PATTERN.test(placeId)) return { pointer: `${pointer}/placeId`, code: 'reference_not_found', detail: 'Tesis bulunamadı.' };
    return { placeId, planId: null, timeline: null, pointer };
  }

  /** Kartı grubun bağlamıyla hesaplar (GRP-07 AC2, AC5); tesis yayında değilse alan hatası. */
  private async planRow(
    pollId: string,
    tripId: string,
    memberId: string,
    r: ResolvedPlace,
    context: CardContext,
    now: number,
  ): Promise<NewOptionRow | FieldError> {
    const card = await this.cards.card({ placeId: r.placeId, ...context });
    if (!card) {
      return r.planId === null
        ? { pointer: `${r.pointer}/placeId`, code: 'reference_not_found', detail: 'Tesis bulunamadı.' }
        : { pointer: `${r.pointer}/searchId`, code: 'reference_not_found', detail: 'Radar planının tesisi artık yayında değil.' };
    }
    const stored: StoredSnapshot = { ...card.snapshot, warnings: card.warnings, basis: contextBasis(context) };
    return {
      poll_id: pollId,
      trip_id: tripId,
      poll_type: 'plan',
      start_date: null,
      end_date: null,
      place_id: r.placeId,
      plan_snapshot: JSON.stringify(stored),
      snapshot_taken_at: new Date(now),
      source_plan_suggestion_id: r.planId,
      plan_timeline: r.timeline === null ? null : JSON.stringify(r.timeline),
      added_by_member_id: memberId,
    };
  }

  /** Oylama bu planın değilse ya da kimlik bozuksa 404 (AZ-04). `lock` ile satır işlem sonuna kadar kilitli. */
  private async readPoll(trx: Trx, tripId: string, pollId: string, lock: boolean): Promise<PollRow> {
    if (!UUID_V7_PATTERN.test(pollId)) throw new ProblemException(Problems.notFound());
    let q = trx.selectFrom('trips.poll').select(POLL_COLUMNS).where('id', '=', pollId).where('trip_id', '=', tripId);
    if (lock) q = q.forUpdate();
    const row = await q.executeTakeFirst();
    if (!row) throw new ProblemException(Problems.notFound());
    return row;
  }
}
