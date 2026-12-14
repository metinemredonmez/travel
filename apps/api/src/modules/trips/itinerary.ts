// Ortak program (GRP-10 AC1–AC3; PRD §6.2; 43-openapi listItineraryItems, createItineraryItem, updateItineraryItem,
// deleteItineraryItem).
// - Her etkin üye (misafir dahil) öğe ekler ve düzenler; başkasının öğesini yalnız organizatör ve ortak organizatör
//   siler (kapı + nesne koşulu; satır politikası ikinci bariyer, 0027). Not düz metindir; istemci HTML olarak
//   yorumlamaz (WEB-01).
// - Gün: karar kilitliyken karar tarihleri içinde olmalı; karar yokken tarih biçimi yeter (tarihler oylamayla değişir).
// - Bağlı tesis ve deneyim yayında olmalı; ikisi birlikteyse deneyim o tesisin olmalı. Sorumlu üye planın etkin üyesi.
// - Sürüm birer artar; eski sürüme yazma 409 ve güncel öğe (AC3, BUS-02). Silme yumuşaktır ve kesindir.
// - Karardan aktarım (AC2): seçilen plan seçeneğine eklenirken saklanan Radar zaman çizelgesi karar tarihlerine
//   kaydırılır (varış ilk güne, dönüş son güne, diğerleri gün farkıyla; pencere dışı düşer). Çizelge yoksa (tesis
//   seçeneği ya da eski seçenek) varış ve dönüş öğeleri. Öğeler `decision_import` kaynaklı taslaktır; aynı karar için
//   etkin aktarım varken ikinci aktarım 409. Yayından kalkan tesis/deneyim bağlantısı düşer, başlık kalır.
// - Plan başına en çok 100 etkin öğe (RES-01; veritabanında da).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext } from '../../platform/actor-context.js';
import type { Db } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN, uuidv7 } from '../../platform/uuidv7.js';
import { CatalogRadarReads } from '../catalog/index.js';
import type { PlanTimeline } from '../radar/index.js';
import { actionRoles, checkGate } from './policy.js';
import { gateProblem, idempotencyActor, inTrip, type Loaded, loadTrip, replayAccess, type Trx } from './scope.js';
import { normalizeText, type TextRule } from './text.js';

type Item = Schemas['ItineraryItem'];
type ItemInput = Schemas['ItineraryItemInput'];
type ItemPatch = Schemas['ItineraryPatch'];

export const MAX_ITINERARY_ITEMS = 100;
const ROUTE = '/v1/trips/{tripId}/itinerary-items';
const TITLE: TextRule = { pointer: '/title', label: 'Başlık', min: 1, max: 80, multiline: false };
const NOTE: TextRule = { pointer: '/note', label: 'Not', min: 0, max: 500, multiline: true };
const DAY_MS = 86_400_000;
const COLUMNS = [
  'id',
  sql<string>`day::text`.as('day'),
  'start_time',
  'title',
  'note',
  'place_id',
  'experience_id',
  'responsible_member_id',
  'created_by_member_id',
  'source',
  'updated_at',
  'version',
] as const;

interface ItemRow {
  id: string;
  day: string;
  start_time: string | null;
  title: string;
  note: string | null;
  place_id: string | null;
  experience_id: string | null;
  responsible_member_id: string | null;
  created_by_member_id: string;
  source: 'manual' | 'decision_import';
  updated_at: Date;
  version: number;
}

interface Decision {
  id: string;
  planOptionId: string;
  placeId: string;
  startDate: string;
  endDate: string;
  placeName: string | null;
}

interface NewItem {
  day: string;
  start_time: string | null;
  title: string;
  note: string | null;
  place_id: string | null;
  experience_id: string | null;
  responsible_member_id: string | null;
}

function view(r: ItemRow): Item {
  return {
    id: r.id,
    day: r.day,
    startTime: r.start_time === null ? null : r.start_time.slice(0, 5),
    title: r.title,
    note: r.note,
    placeId: r.place_id,
    experienceId: r.experience_id,
    responsibleMemberId: r.responsible_member_id,
    createdByMemberId: r.created_by_member_id,
    source: r.source,
    updatedAt: r.updated_at.toISOString(),
    version: r.version,
  };
}

function fail(errors: FieldError[]): ProblemException {
  return new ProblemException(Problems.validationFailed(errors));
}

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

/** `YYYY-MM-DD` gerçek bir takvim günü mü (ör. 2027-02-30 değil). */
function realDate(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function limitProblem(): ProblemException {
  return new ProblemException(
    Problems.resourceLimitReached('itinerary_items', `Bir planın programında en çok ${MAX_ITINERARY_ITEMS} öğe olabilir. Kullanılmayan öğeleri silin.`),
  );
}

@Injectable()
export class TripItinerary {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly idempotency: Idempotency,
    private readonly catalog: CatalogRadarReads,
  ) {}

  /** listItineraryItems: gün, saat (saatsiz öğeler günün başında) ve ekleme sırasıyla. */
  async list(principal: Principal, tripId: string): Promise<{ items: Item[] }> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('listItineraryItems', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      return { items: (await this.rows(trx, tripId)).map(view) };
    });
  }

  /** createItineraryItem: tek öğe ya da karardan aktarım. Idempotency-Key isteğe bağlı. */
  async create(
    principal: Principal,
    tripId: string,
    input: Schemas['ItineraryCreateInput'],
    idempotencyKey: string | undefined,
  ): Promise<{ result: { items: Item[] }; replayed: boolean }> {
    const importing = 'importFromDecision' in input;
    const work = async (trx: Trx, loaded: Loaded): Promise<{ items: Item[] }> => {
      const gate = checkGate('createItineraryItem', loaded.me.role, loaded.trip.status);
      if (!gate.ok) throw gateProblem(gate);
      return importing
        ? this.importFromDecision(trx, tripId, loaded, input)
        : { items: [await this.insertOne(trx, tripId, loaded, input)] };
    };
    try {
      if (idempotencyKey === undefined) {
        return { result: await inTrip(this.db, principal, tripId, importing, work), replayed: false };
      }
      if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
      if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
      const out = await this.idempotency.run(
        {
          ...idempotencyActor(principal),
          key: idempotencyKey,
          method: 'POST',
          routeTemplate: ROUTE,
          pathParams: { tripId },
          body: input,
          onReplay: replayAccess(principal, 'createItineraryItem', tripId),
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const result = await work(trx, await loadTrip(trx, principal, tripId, importing));
          return { status: 201, body: result, resourceType: 'itinerary_item', resourceId: result.items[0]?.id ?? tripId };
        },
      );
      return { result: out.body as { items: Item[] }, replayed: out.replayed };
    } catch (err) {
      // İkinci bariyer: eşzamanlı eklemede sınır (0027).
      if (violates(err, 'itinerary_item_limit_ck')) throw limitProblem();
      throw err;
    }
  }

  /** updateItineraryItem (AC3): her üye; eski sürüm 409 ve güncel öğe. */
  async update(principal: Principal, tripId: string, itemId: string, patch: ItemPatch): Promise<Item> {
    return inTrip(this.db, principal, tripId, false, async (trx, loaded) => {
      const gate = checkGate('updateItineraryItem', loaded.me.role, loaded.trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const row = await this.lockedRow(trx, tripId, itemId);
      if (patch.version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, view(row)));
      const merged: ItemInput = {
        day: patch.day ?? row.day,
        startTime: patch.startTime !== undefined ? patch.startTime : row.start_time === null ? null : row.start_time.slice(0, 5),
        title: patch.title ?? row.title,
        note: patch.note !== undefined ? patch.note : row.note,
        placeId: patch.placeId !== undefined ? patch.placeId : row.place_id,
        experienceId: patch.experienceId !== undefined ? patch.experienceId : row.experience_id,
        responsibleMemberId: patch.responsibleMemberId !== undefined ? patch.responsibleMemberId : row.responsible_member_id,
      };
      const values = await this.validated(trx, tripId, merged, {
        day: patch.day !== undefined,
        place: patch.placeId !== undefined || patch.experienceId !== undefined,
        responsible: patch.responsibleMemberId !== undefined,
      });
      const updated = await trx
        .updateTable('trips.itinerary_item')
        .set({ ...values, version: sql<number>`version + 1` })
        .where('id', '=', itemId)
        .returning(COLUMNS)
        .executeTakeFirstOrThrow();
      return view(updated);
    });
  }

  /** deleteItineraryItem: kendi öğesini herkes, başkasınınkini yalnız organizatörler (PRD §6.2). */
  async remove(principal: Principal, tripId: string, itemId: string, version: number): Promise<void> {
    await inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('deleteItineraryItem', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const row = await this.lockedRow(trx, tripId, itemId);
      if (row.created_by_member_id !== me.memberId && !actionRoles('itinerary.delete_others').includes(me.role)) {
        throw new ProblemException(Problems.forbidden());
      }
      if (version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, view(row)));
      await trx
        .updateTable('trips.itinerary_item')
        .set({ deleted_at: sql<Date>`now()`, version: sql<number>`version + 1` })
        .where('id', '=', itemId)
        .execute();
    });
  }

  private async insertOne(trx: Trx, tripId: string, { me }: Loaded, input: ItemInput): Promise<Item> {
    const values = await this.validated(trx, tripId, input, { day: true, place: true, responsible: true });
    if ((await this.activeCount(trx, tripId)) >= MAX_ITINERARY_ITEMS) throw limitProblem();
    const row = await trx
      .insertInto('trips.itinerary_item')
      .values({ id: uuidv7(), trip_id: tripId, ...values, created_by_member_id: me.memberId })
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
    return view(row);
  }

  private async importFromDecision(trx: Trx, tripId: string, { me }: Loaded, input: Schemas['ItineraryImportInput']): Promise<{ items: Item[] }> {
    if (!input.importFromDecision) {
      throw fail([{ pointer: '/importFromDecision', code: 'invariant', detail: 'Aktarım için `true` gönderin.' }]);
    }
    const decision = await this.currentDecision(trx, tripId);
    if (!decision) throw new ProblemException(Problems.invalidState('Karar kilitli değil; plandan aktarım kararla açılır.'));
    const already = await trx
      .selectFrom('trips.itinerary_item')
      .select('id')
      .where('trip_id', '=', tripId)
      .where('source_decision_id', '=', decision.id)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    if (already) throw new ProblemException(Problems.invalidState('Bu kararın programı zaten aktarıldı.'));

    const drafts = await this.draftsFor(trx, tripId, decision);
    if ((await this.activeCount(trx, tripId)) + drafts.length > MAX_ITINERARY_ITEMS) throw limitProblem();
    const rows = await trx
      .insertInto('trips.itinerary_item')
      .values(
        drafts.map((d) => ({
          id: uuidv7(),
          trip_id: tripId,
          ...d,
          created_by_member_id: me.memberId,
          source: 'decision_import' as const,
          source_decision_id: decision.id,
        })),
      )
      .returning(COLUMNS)
      .execute();
    return { items: sortRows(rows).map(view) };
  }

  /** Kararın plan seçeneğindeki zaman çizelgesi, karar tarihlerine kaydırılmış; çizelge yoksa varış ve dönüş. */
  private async draftsFor(trx: Trx, tripId: string, d: Decision): Promise<NewItem[]> {
    const option = await trx
      .selectFrom('trips.poll_option')
      .select('plan_timeline')
      .where('trip_id', '=', tripId)
      .where('id', '=', d.planOptionId)
      .executeTakeFirst();
    const timeline = (option?.plan_timeline ?? null) as PlanTimeline | null;
    const base = timeline !== null && typeof timeline.baseDate === 'string' && realDate(timeline.baseDate) ? timeline.baseDate : null;
    const entries = base !== null && Array.isArray(timeline?.entries) ? (timeline?.entries ?? []) : [];
    const last = dayDiff(d.startDate, d.endDate);
    const places = await this.catalog.publishedPlaceIds([...new Set([d.placeId, ...entries.flatMap((e) => (e.placeId ? [e.placeId] : []))])]);
    const experiences = await this.catalog.publishedExperiencePlaces([...new Set(entries.flatMap((e) => (e.experienceId ? [e.experienceId] : [])))]);
    const out: NewItem[] = [];
    for (const e of entries) {
      if (typeof e.day !== 'string' || !realDate(e.day)) continue;
      const offset = e.kind === 'departure' ? last : e.kind === 'arrival' ? 0 : dayDiff(base ?? d.startDate, e.day);
      if (offset < 0 || offset > last) continue;
      const title = normalizeText(e.title, TITLE);
      if (!title.ok || title.value === null) continue;
      const note = normalizeText(e.note ?? null, NOTE);
      const placeId = e.placeId && places.has(e.placeId) ? e.placeId : null;
      const experienceId = e.experienceId && experiences.has(e.experienceId) ? e.experienceId : null;
      out.push({
        day: addDays(d.startDate, offset),
        start_time: typeof e.time === 'string' && TIME.test(e.time) ? e.time : null,
        title: title.value,
        note: note.ok ? note.value : null,
        place_id: experienceId !== null ? (experiences.get(experienceId) ?? placeId) : placeId,
        experience_id: experienceId,
        responsible_member_id: null,
      });
    }
    if (out.length > 0) return out.slice(0, MAX_ITINERARY_ITEMS);
    // Çizelge yok ya da hiçbir öğesi kullanılamadı: varış ve dönüş.
    const blank = { start_time: null, note: null, place_id: null, experience_id: null, responsible_member_id: null };
    const arrival = normalizeText(d.placeName === null ? 'Varış' : `Varış: ${d.placeName}`.slice(0, 80), TITLE);
    return [
      { ...blank, day: d.startDate, title: arrival.ok && arrival.value !== null ? arrival.value : 'Varış', place_id: places.has(d.placeId) ? d.placeId : null },
      { ...blank, day: d.endDate, title: 'Dönüş' },
    ];
  }

  /**
   * Girdiyi denetler ve satır değerlerine çevirir. `check` bayrakları düzenlemede yalnız değişen referansların yeniden
   * denetlenmesini sağlar: sonradan yayından kalkan tesis ya da çıkarılan sorumlu, başka alan düzenlenirken engel olmaz.
   */
  private async validated(
    trx: Trx,
    tripId: string,
    input: ItemInput,
    check: { day: boolean; place: boolean; responsible: boolean },
  ): Promise<NewItem> {
    const errors: FieldError[] = [];
    const title = normalizeText(input.title, TITLE);
    if (!title.ok) errors.push(title.error);
    const note = normalizeText(input.note ?? null, NOTE);
    if (!note.ok) errors.push(note.error);
    if (!realDate(input.day)) errors.push({ pointer: '/day', code: 'format', detail: 'Geçerli bir gün girin.' });
    else if (check.day) {
      const decision = await this.currentDecision(trx, tripId);
      if (decision && (input.day < decision.startDate || input.day > decision.endDate)) {
        errors.push({ pointer: '/day', code: 'invariant', detail: 'Gün kararın tarihleri içinde olmalı.' });
      }
    }
    const placeId = input.placeId ?? null;
    const experienceId = input.experienceId ?? null;
    if (check.place) {
      if (placeId !== null && !(await this.catalog.publishedPlaceIds([placeId])).has(placeId)) {
        errors.push({ pointer: '/placeId', code: 'reference_not_found', detail: 'Tesis bulunamadı.' });
      }
      if (experienceId !== null) {
        const owner = (await this.catalog.publishedExperiencePlaces([experienceId])).get(experienceId);
        if (owner === undefined) errors.push({ pointer: '/experienceId', code: 'reference_not_found', detail: 'Deneyim bulunamadı.' });
        else if (placeId !== null && owner !== placeId) {
          errors.push({ pointer: '/experienceId', code: 'invariant', detail: 'Deneyim seçilen tesisin olmalı.' });
        }
      }
    }
    const responsible = input.responsibleMemberId ?? null;
    if (check.responsible && responsible !== null) {
      const member = UUID_V7_PATTERN.test(responsible)
        ? await trx
            .selectFrom('trips.trip_member')
            .select('id')
            .where('trip_id', '=', tripId)
            .where('id', '=', responsible)
            .where('removed_at', 'is', null)
            .executeTakeFirst()
        : undefined;
      if (!member) errors.push({ pointer: '/responsibleMemberId', code: 'reference_not_found', detail: 'Üye bulunamadı.' });
    }
    if (errors.length > 0) throw fail(errors);
    return {
      day: input.day,
      start_time: input.startTime ?? null,
      title: title.ok ? (title.value ?? '') : '',
      note: note.ok ? note.value : null,
      place_id: placeId,
      experience_id: experienceId,
      responsible_member_id: responsible,
    };
  }

  private async currentDecision(trx: Trx, tripId: string): Promise<Decision | null> {
    const row = await trx
      .selectFrom('trips.trip as t')
      .innerJoin('trips.trip_decision as d', 'd.id', 't.current_decision_id')
      .select(['d.id', 'd.plan_option_id', 'd.place_id', 'd.plan_snapshot'])
      .select([sql<string>`d.start_date::text`.as('start'), sql<string>`d.end_date::text`.as('end')])
      .where('t.id', '=', tripId)
      .where('d.superseded_at', 'is', null)
      .executeTakeFirst();
    if (!row) return null;
    const name = (row.plan_snapshot as { placeName?: unknown } | null)?.placeName;
    return {
      id: row.id,
      planOptionId: row.plan_option_id,
      placeId: row.place_id,
      startDate: row.start,
      endDate: row.end,
      placeName: typeof name === 'string' ? name : null,
    };
  }

  private async activeCount(trx: Trx, tripId: string): Promise<number> {
    const r = await trx
      .selectFrom('trips.itinerary_item')
      .select(sql<string>`count(*)`.as('n'))
      .where('trip_id', '=', tripId)
      .where('deleted_at', 'is', null)
      .executeTakeFirstOrThrow();
    return Number(r.n);
  }

  private async rows(trx: Trx, tripId: string): Promise<ItemRow[]> {
    return trx
      .selectFrom('trips.itinerary_item')
      .select(COLUMNS)
      .where('trip_id', '=', tripId)
      .where('deleted_at', 'is', null)
      .orderBy('day')
      .orderBy(sql`start_time NULLS FIRST`)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
  }

  /** Öğe yoldaki plana ait ve silinmemiş olmalı (AZ-04: başka planın öğesi 404). */
  private async lockedRow(trx: Trx, tripId: string, itemId: string): Promise<ItemRow> {
    if (!UUID_V7_PATTERN.test(itemId)) throw new ProblemException(Problems.notFound());
    const row = await trx
      .selectFrom('trips.itinerary_item')
      .select(COLUMNS)
      .where('id', '=', itemId)
      .where('trip_id', '=', tripId)
      .where('deleted_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw new ProblemException(Problems.notFound());
    return row;
  }
}

/** Aktarılan öğeler aynı sırayla (gün, saatsiz önce, saat); kimlikler UUIDv7 olduğundan eklenme sırası korunur. */
function sortRows(rows: ItemRow[]): ItemRow[] {
  return [...rows].sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      (a.start_time === null ? (b.start_time === null ? 0 : -1) : b.start_time === null ? 1 : a.start_time.localeCompare(b.start_time)) ||
      a.id.localeCompare(b.id),
  );
}
