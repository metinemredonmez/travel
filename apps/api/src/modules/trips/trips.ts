// Grup planı: oluşturma, listeleme, okuma, düzenleme, durum geçişi, silme (GRP-01, GRP-C, GRP-14; PRD §6.1–6.3;
// 43-openapi createTrip, listTrips, getTrip, updateTrip, transitionTrip, deleteTrip).
// - Kimlik, hız sınırı, CSRF, gövde şeması ve Idempotency-Key varlığı platform kapılarında.
// - Karar sırası (43-api §5): üyelik (404) → rol (403) → durum (409 invalid-state) → sürüm (409 version-conflict)
//   → alan ve iç içe kimlik hataları (422, birlikte) → yazma. Üye olmayan ve olmayan plan aynı 404 (AZ-04).
// - İki bariyer (AZ-02): her sorgu aktör bağlamlı transaction'da; satır politikası yalnız aktörün planlarını
//   gösterir, sorgu koşulu ayrıca aktörün etkin üyeliğini ister.
// - Kontrol ve yazma aynı transaction'da, plan satırı kilitli (BUS-02). Durum yalnız durum ucunda değişir; PATCH
//   gövdesinde durum alanı yoktur (BUS-01, API-02). Geçiş kuralı veritabanında da denetlenir.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext, withActor } from '../../platform/actor-context.js';
import { CursorCodec } from '../../platform/cursor.js';
import type { Db, TripStatus } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { AuditRecorder } from '../../platform/audit.js';
import { Outbox } from '../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN, uuidv7 } from '../../platform/uuidv7.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { AccountNames } from '../identity/index.js';
import { type RadarPlanForTrip, RadarTripSources } from '../radar/index.js';
import { bookingView } from './bookings.js';
import { ACTIVE_TRIP_LIMIT, checkGate, findTransition, TRIP_STATUSES } from './policy.js';
import { auditActor, gateProblem, inTrip, type Me, replayAccess, type TripActor, type Trx } from './scope.js';
import { TripShareLinks } from './share-links.js';
import { DESCRIPTION, normalizeText, REASON, TITLE } from './text.js';
import { Analytics } from '../../platform/analytics.js';

type Trip = Schemas['Trip'];
type TripSummary = Schemas['TripSummary'];

/** Hesapta görünen ad yoksa organizatör satırının adı (Varsayım; 43-api GRP-01 notu). */
export const DEFAULT_ORGANIZER_NAME = 'Organizatör';
const LIST_SCOPE = 'listTrips';
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const STATUS_LIST = /^(draft|planning|decided|completed|archived|cancelled)(,(draft|planning|decided|completed|archived|cancelled)){0,5}$/;
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

function fieldError(pointer: string, code: string, detail: string): FieldError {
  return { pointer, code, detail };
}

function queryError(name: string, code: string, detail: string): FieldError {
  return { pointer: `#/query/${name}`, code, detail };
}

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

/**
 * Güncel kararı gerekçesiyle "yeniden açıldı" işaretler ve kimliğini döner (PRD §6.3); karar satırı saklanır. Plan satırının `planning`
 * durumuna geçirilmesi çağırana aittir: veritabanı iki adımı birlikte zorlar (0023 `trip_reopen_ck`).
 */
export async function supersedeDecision(trx: Trx, tripId: string, memberId: string, reason: string): Promise<string | null> {
  const row = await trx
    .updateTable('trips.trip_decision')
    .set({ superseded_at: sql<Date>`now()`, superseded_by_member_id: memberId, supersede_reason: reason })
    .where('trip_id', '=', tripId)
    .where('superseded_at', 'is', null)
    .returning('id')
    .executeTakeFirst();
  return row?.id ?? null;
}

export interface TripListQuery {
  statuses: TripStatus[];
  cursor: string | null;
  limit: number;
}

/** listTrips sorgusu; hatalar alan bazında birlikte (43-api §6). */
export function parseTripListQuery(raw: Record<string, unknown>): { query: TripListQuery; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const single = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
  let statuses: TripStatus[] = [];
  const rawStatus = single(raw.status);
  if (rawStatus !== undefined) {
    if (rawStatus.length < 1 || rawStatus.length > 80 || !STATUS_LIST.test(rawStatus)) {
      errors.push(queryError('status', 'pattern', 'Durum filtresi virgülle ayrılmış plan durumlarından oluşur.'));
    } else {
      const set = new Set(rawStatus.split(','));
      statuses = TRIP_STATUSES.filter((s) => set.has(s));
    }
  }
  let cursor: string | null = null;
  const rawCursor = single(raw.cursor);
  if (rawCursor !== undefined) {
    if (rawCursor.length < 1) errors.push(queryError('cursor', 'min_length', 'İmleç boş olamaz.'));
    else if (rawCursor.length > 512) errors.push(queryError('cursor', 'max_length', 'İmleç en fazla 512 karakter olabilir.'));
    else cursor = rawCursor;
  }
  let limit = DEFAULT_LIMIT;
  const rawLimit = single(raw.limit);
  if (rawLimit !== undefined) {
    if (!/^[0-9]{1,4}$/.test(rawLimit)) errors.push(queryError('limit', 'type', 'Sayfa boyutu tam sayı olmalıdır.'));
    else {
      limit = Number(rawLimit);
      if (limit < 1) errors.push(queryError('limit', 'min', 'Sayfa boyutu en az 1 olabilir.'));
      else if (limit > MAX_LIMIT) errors.push(queryError('limit', 'max', 'Sayfa boyutu en fazla 100 olabilir.'));
    }
  }
  return { query: { statuses, cursor, limit }, errors };
}

@Injectable()
export class Trips {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly idempotency: Idempotency,
    private readonly cursors: CursorCodec,
    private readonly names: AccountNames,
    private readonly radar: RadarTripSources,
    private readonly catalog: CatalogRadarReads,
    private readonly outbox: Outbox,
    private readonly links: TripShareLinks,
    private readonly analytics: Analytics,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * GRP-01. İsteyen organizatör olur ("geliyorum"). Radar planından açılışta plan ilk plan seçeneği, aramanın
   * tarihleri ilk tarih seçeneği olur; Radar girdileri organizatörün kısıtına kopyalanır (AC1). Kullanıcının en
   * çok 20 aktif planı olabilir (AC3; sayım veritabanı tetikleyicisinde, eşzamanlı istekte de).
   */
  async create(
    principal: Principal,
    input: Schemas['TripCreateInput'],
    idempotencyKey: string,
  ): Promise<{ trip: Trip; replayed: boolean }> {
    if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    const errors: FieldError[] = [];
    const title = normalizeText(input.title, TITLE);
    if (!title.ok) errors.push(title.error);
    else if (title.value === null) errors.push(fieldError('/title', 'min_length', 'Plan adı en az 3 karakter olmalıdır.'));
    const description = normalizeText(input.description, DESCRIPTION);
    if (!description.ok) errors.push(description.error);
    if (errors.length > 0 || !title.ok || title.value === null || !description.ok) {
      throw new ProblemException(Problems.validationFailed(errors));
    }
    const titleValue = title.value;
    const descriptionValue = description.value;
    const displayName = (await this.names.displayName(principal.userId)) ?? DEFAULT_ORGANIZER_NAME;
    const now = Date.now();

    try {
      const out = await this.idempotency.run(
        {
          actorKind: 'user',
          actorId: principal.userId,
          key: idempotencyKey,
          method: 'POST',
          routeTemplate: '/v1/trips',
          pathParams: {},
          body: input,
          // Saklı kaynak yeni planın kimliği: kişi plandan ayrıldıysa ya da plan silindiyse tekrar 404.
          onReplay: replayAccess(principal, 'getTrip'),
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const tripId = uuidv7(now);
          const memberId = uuidv7(now);
          // Aktör henüz üye değil: politika yalnız bu yeni kimliğe ve organizatör satırına izin verir (41 §5.4).
          await sql`SELECT set_config('app.creating_trip_id', ${tripId}, true)`.execute(trx);
          let source: RadarPlanForTrip | null = null;
          if (input.fromPlan) {
            source = await this.radar.planForTrip(trx, principal, input.fromPlan.searchId, input.fromPlan.planId, now);
            if (source === null) {
              throw new ProblemException(
                Problems.validationFailed([
                  fieldError('/fromPlan', 'reference_not_found', 'Radar planı bulunamadı ya da artık kullanılamıyor.'),
                ]),
              );
            }
          }
          const anonymous = input.settings?.anonymousVotes ?? false;
          // Satırlar geri okunmadan yazılır: plan, üyelik eklenene kadar okuma politikasına girmez.
          await trx
            .insertInto('trips.trip')
            .values({
              id: tripId,
              title: titleValue,
              description: descriptionValue,
              members_can_add_options: input.settings?.membersCanAddOptions ?? false,
              anonymous_votes: anonymous,
              ai_enabled: input.settings?.aiEnabled ?? true,
              region_hint_id: source?.regionId ?? null,
              date_window: source ? `[${source.window.startDate},${source.window.endDate}]` : null,
              created_by_user_id: principal.userId,
              active_member_count: 1,
            })
            .execute();
          await trx
            .insertInto('trips.trip_member')
            .values({
              id: memberId,
              trip_id: tripId,
              user_id: principal.userId,
              display_name: displayName,
              role: 'organizer',
              rsvp: 'going',
              pets_count: source?.pets.count ?? 0,
              pets_size: source && source.pets.count > 0 ? source.pets.size : null,
            })
            .execute();
          if (source) await this.seedFromPlan(trx, tripId, memberId, anonymous, source, now);
          const trip = await this.view(trx, tripId, { memberId, role: 'organizer', rsvp: 'going' });
          return { status: 201, body: trip, location: `/v1/trips/${tripId}`, resourceType: 'trip', resourceId: tripId };
        },
      );
      return { trip: out.body as Trip, replayed: out.replayed };
    } catch (err) {
      if (violates(err, 'trip_active_limit_ck')) {
        throw new ProblemException(
          Problems.resourceLimitReached(
            'active_trips',
            `En çok ${ACTIVE_TRIP_LIMIT} aktif planınız olabilir. Yeni plan için eski bir planı tamamlayın ya da iptal edin.`,
          ),
        );
      }
      throw err;
    }
  }

  /** Radar planından açılışın ilk seçenekleri ve organizatör kısıtı (GRP-01 AC1; 31 Y-06). */
  private async seedFromPlan(
    trx: Trx,
    tripId: string,
    memberId: string,
    anonymous: boolean,
    source: RadarPlanForTrip,
    now: number,
  ): Promise<void> {
    await trx
      .insertInto('trips.member_constraint')
      .values({
        member_id: memberId,
        trip_id: tripId,
        origin_cell_id: source.origin?.cellStored ?? null,
        district_id: source.origin?.districtId ?? null,
        district_name: source.origin?.districtName ?? null,
        max_drive_minutes: source.maxDriveMinutes,
        budget_pp_max_kurus: source.budget?.perPersonMaxKurus ?? null,
        budget_mode: source.budget?.mode ?? null,
        required_tags: source.requiredTags,
        preferred_tags: source.preferredTags,
      })
      .execute();
    const datePollId = uuidv7(now);
    const planPollId = uuidv7(now);
    await trx
      .insertInto('trips.poll')
      .values([
        { id: datePollId, trip_id: tripId, type: 'date', anonymous, created_by_member_id: memberId },
        { id: planPollId, trip_id: tripId, type: 'plan', anonymous, created_by_member_id: memberId },
      ])
      .execute();
    await trx
      .insertInto('trips.poll_option')
      .values([
        {
          poll_id: datePollId,
          trip_id: tripId,
          poll_type: 'date',
          start_date: source.window.startDate,
          end_date: source.window.endDate,
          place_id: null,
          plan_snapshot: null,
          snapshot_taken_at: null,
          source_plan_suggestion_id: null,
          plan_timeline: null,
          added_by_member_id: memberId,
        },
        {
          poll_id: planPollId,
          trip_id: tripId,
          poll_type: 'plan',
          start_date: null,
          end_date: null,
          place_id: source.placeId,
          plan_snapshot: JSON.stringify(source.snapshot),
          snapshot_taken_at: new Date(now),
          source_plan_suggestion_id: source.planId,
          plan_timeline: JSON.stringify(source.timeline),
          added_by_member_id: memberId,
        },
      ])
      .execute();
  }

  /** Planlarım: aktörün etkin üyesi olduğu, silinmemiş planlar; son güncellenen önce (imleçli). */
  async list(principal: Principal, raw: Record<string, unknown>): Promise<{ items: TripSummary[]; page: Schemas['PageInfo'] }> {
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
    const actor = principal;
    const { query, errors } = parseTripListQuery(raw);
    if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    // İmleç aktöre ve filtreye bağlı: başka kullanıcının, misafirin ya da başka filtrenin imleci geçmez.
    const binding = JSON.stringify([actor.kind === 'user' ? actor.userId : `guest:${actor.memberId}`, query.statuses]);
    let after: [string, string] | null = null;
    if (query.cursor !== null) {
      const keys = this.cursors.decode(LIST_SCOPE, binding, query.cursor);
      const [time, id] = keys ?? [];
      if (keys?.length !== 2 || typeof time !== 'string' || !CURSOR_TIME.test(time) || typeof id !== 'string' || !UUID_V7_PATTERN.test(id)) {
        throw new ProblemException(
          Problems.validationFailed([
            queryError('cursor', 'invariant', 'İmleç geçersiz ya da başka bir sorguya ait; ilk sayfadan başlayın.'),
          ]),
        );
      }
      after = [time, id];
    }
    // Misafir yalnız oturumunun bağlı olduğu planı görür (GRP-03 AC3); satır politikası da aynı kapsamı uygular.
    const rows = await withActor(this.db, actor, (trx) =>
      trx
        .selectFrom('trips.trip as t')
        .innerJoin('trips.trip_member as m', 'm.trip_id', 't.id')
        .select([
          't.id',
          't.title',
          't.status',
          't.updated_at',
          'm.role',
          sql<string | null>`lower(t.date_window)::text`.as('window_start'),
          sql<string | null>`(upper(t.date_window) - 1)::text`.as('window_end'),
          sql<string>`to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as('cursor_time'),
        ])
        .$if(actor.kind === 'user', (qb) => qb.where('m.user_id', '=', (actor as { userId: string }).userId))
        .$if(actor.kind === 'guest', (qb) =>
          qb
            .where('m.id', '=', (actor as { memberId: string }).memberId)
            .where('t.id', '=', (actor as { tripId: string }).tripId)
            .where('m.role', '=', 'guest'),
        )
        .where('m.removed_at', 'is', null)
        .where('t.deleted_at', 'is', null)
        .$if(query.statuses.length > 0, (qb) => qb.where('t.status', 'in', query.statuses))
        .$if(after !== null, (qb) =>
          qb.where(
            sql<boolean>`(t.updated_at, t.id) < (${(after as [string, string])[0]}::timestamptz, ${(after as [string, string])[1]}::uuid)`,
          ),
        )
        .orderBy('t.updated_at', 'desc')
        .orderBy('t.id', 'desc')
        .limit(query.limit + 1)
        .execute(),
    );
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const nextCursor =
      rows.length > query.limit && last !== undefined ? this.cursors.encode(LIST_SCOPE, binding, [last.cursor_time, last.id]) : null;
    return {
      items: page.map((r) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        role: r.role,
        dateRange: r.window_start !== null && r.window_end !== null ? { start: r.window_start, end: r.window_end } : null,
        updatedAt: r.updated_at.toISOString(),
      })),
      page: { nextCursor, limit: query.limit },
    };
  }

  async get(principal: Principal, tripId: string): Promise<Trip> {
    return inTrip(this.db, principal, tripId, false, async (trx, loaded) => {
      const gate = checkGate('getTrip', loaded.me.role, loaded.trip.status);
      if (!gate.ok) throw gateProblem(gate);
      return this.view(trx, tripId, loaded.me);
    });
  }

  /** Ad, açıklama, ayarlar, rezervasyon sorumlusu (GRP-01, GRP-08 AC2). Değişiklik yoksa sürüm artmaz. */
  async update(principal: Principal, tripId: string, patch: Schemas['TripPatch']): Promise<Trip> {
    return inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('updateTrip', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      if (patch.version !== trip.version) {
        throw new ProblemException(Problems.versionConflict(trip.version, await this.view(trx, tripId, me)));
      }
      const errors: FieldError[] = [];
      const changes: {
        title?: string;
        description?: string | null;
        members_can_add_options?: boolean;
        anonymous_votes?: boolean;
        ai_enabled?: boolean;
        booking_owner_member_id?: string | null;
      } = {};
      if (patch.title !== undefined) {
        const t = normalizeText(patch.title, TITLE);
        if (!t.ok) errors.push(t.error);
        else if (t.value === null) errors.push(fieldError('/title', 'min_length', 'Plan adı en az 3 karakter olmalıdır.'));
        else if (t.value !== trip.title) changes.title = t.value;
      }
      if (patch.description !== undefined) {
        const d = normalizeText(patch.description, DESCRIPTION);
        if (!d.ok) errors.push(d.error);
        else if (d.value !== trip.description) changes.description = d.value;
      }
      const settings = patch.settings;
      if (settings?.membersCanAddOptions !== undefined && settings.membersCanAddOptions !== trip.members_can_add_options) {
        changes.members_can_add_options = settings.membersCanAddOptions;
      }
      if (settings?.anonymousVotes !== undefined && settings.anonymousVotes !== trip.anonymous_votes) {
        // Anonimlik açıldıktan sonra kapanmaz (GRP-06 AC5): verilmiş oyların kimliği sonradan açılamaz.
        if (!settings.anonymousVotes) {
          errors.push(fieldError('/settings/anonymousVotes', 'invariant', 'Anonim oylama açıldıktan sonra kapatılamaz.'));
        } else changes.anonymous_votes = true;
      }
      // Plan için AI anahtarı (BE-A G-02): kapalıyken plandaki AI özellikleri şablona döner; açıp kapatma denetimde.
      if (settings?.aiEnabled !== undefined && settings.aiEnabled !== trip.ai_enabled) changes.ai_enabled = settings.aiEnabled;
      if (patch.bookingOwnerMemberId !== undefined && patch.bookingOwnerMemberId !== trip.booking_owner_member_id) {
        const ownerId = patch.bookingOwnerMemberId;
        if (ownerId !== null && !(await this.isActiveMember(trx, tripId, ownerId))) {
          errors.push(fieldError('/bookingOwnerMemberId', 'reference_not_found', 'Üye bu planda bulunamadı.'));
        } else changes.booking_owner_member_id = ownerId;
      }
      if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
      if (Object.keys(changes).length === 0) return this.view(trx, tripId, me);
      await trx
        .updateTable('trips.trip')
        .set({ ...changes, version: sql<number>`version + 1` })
        .where('id', '=', tripId)
        .execute();
      if (changes.ai_enabled !== undefined) {
        await this.audit.record(trx, {
          actor: auditActor(principal as TripActor, me.role),
          action: 'trips.trip.ai_setting',
          object: { type: 'trip', id: tripId },
          tripId,
          outcome: 'success',
          before: { aiEnabled: trip.ai_enabled },
          after: { aiEnabled: changes.ai_enabled },
        });
      }
      if (changes.anonymous_votes === true) {
        await trx
          .updateTable('trips.poll')
          .set({ anonymous: true, version: sql<number>`version + 1` })
          .where('trip_id', '=', tripId)
          .where('status', '=', 'open')
          .where('anonymous', '=', false)
          .execute();
      }
      return this.view(trx, tripId, me);
    });
  }

  /** Durum geçişi (PRD §6.3, BUS-01). Geçiş kaydı aynı transaction'da yazılır. */
  async transition(principal: Principal, tripId: string, input: Schemas['TripTransitionInput']): Promise<Trip> {
    return inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('transitionTrip', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const found = findTransition(me.role, trip.status, input.to);
      if (!found.ok && found.reason === 'forbidden') throw new ProblemException(Problems.forbidden());
      if (!found.ok) throw new ProblemException(Problems.invalidState('Plan bu duruma geçemez.'));
      if (input.version !== trip.version) {
        throw new ProblemException(Problems.versionConflict(trip.version, await this.view(trx, tripId, me)));
      }
      const reason = normalizeText(input.reason, REASON);
      if (!reason.ok) throw new ProblemException(Problems.validationFailed([reason.error]));
      if (found.rule.reasonRequired && reason.value === null) {
        throw new ProblemException(
          Problems.validationFailed([fieldError('/reason', 'required', 'Kararı yeniden açmak için gerekçe yazın.')]),
        );
      }
      // Analitik (PLT-01): yanıt başarılı gönderilince yazılır; transaction geri alınırsa hata yanıtı olay üretmez.
      if (trip.status === 'decided' && input.to === 'planning') this.analytics.track('trip_reopened', { tripId });
      if (input.to === 'archived') this.analytics.track('trip_archived', { tripId });
      // Kararı yeniden açmak (PRD §6.3): güncel karar gerekçesiyle "yeniden açıldı" işaretlenir ve saklanır; plan
      // satırındaki güncel karar tetikleyiciyle boşalır (0023 `trip_reopen_ck` iki adımı birlikte zorlar).
      let reopened: string | null = null;
      if (trip.status === 'decided' && input.to === 'planning') {
        reopened = await supersedeDecision(trx, tripId, me.memberId, reason.value ?? '');
      }
      await trx
        .updateTable('trips.trip')
        .set({
          status: input.to,
          version: sql<number>`version + 1`,
          ...(input.to === 'cancelled' ? { cancel_reason: reason.value } : {}),
        })
        .where('id', '=', tripId)
        .execute();
      if (reopened !== null) await this.outbox.add(trx, 'trip.reopened', tripId, { tripId, decisionId: reopened });
      await trx
        .insertInto('trips.trip_status_transition')
        .values({
          trip_id: tripId,
          from_status: trip.status,
          to_status: input.to,
          actor_kind: 'member',
          actor_member_id: me.memberId,
          reason: reason.value,
        })
        .execute();
      return this.view(trx, tripId, me);
    });
  }

  /**
   * GRP-14 `deleteTrip` (NFR-10): yalnız organizatör, her durumda; geri alınamaz. Plan aynı transaction'da kapanır
   * (`deleted_at`; bütün okuma yolları onu ister) ve silme zamanı şimdiye kurulur: plan, misafir verisi ve defter
   * `trip-purge`'ün sonraki çalışmasında silinir. Kuyruktaki plan e-postası ve push'u teslim kapısı keser (D3-02).
   * Kayıtlı üyelere plana bağlı olmayan bir bildirim gider (`trip.deleted`); silen organizatöre gitmez. Alıcılar silme
   * anında plandan bağımsız bir kayda yazılır; temizlik dağıtımdan önce çalışsa da kaybolmaz (0055, D4-05).
   * Veritabanı ayrıca organizatör aktörü ve geri alınamazlığı denetler, temizlik zamanını kendisi kurar ve api'nin bu
   * zamanı silme dışında değiştirmesini reddeder (0052, 0055 `trip_delete_guard`; D4-01). Silinen planın grup Radar
   * araması ve diğer türevleri aynı commit'te kapanır (0055 aktör yardımcıları; D4-02).
   */
  async remove(principal: Principal, tripId: string, version: number): Promise<void> {
    await inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('deleteTrip', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      if (version !== trip.version) {
        throw new ProblemException(Problems.versionConflict(trip.version, await this.view(trx, tripId, me)));
      }
      await trx
        .updateTable('trips.trip')
        .set({ deleted_at: sql<Date>`now()`, purge_after: sql<Date>`now()`, version: sql<number>`version + 1` })
        .where('id', '=', tripId)
        .executeTakeFirstOrThrow();
      await this.outbox.add(trx, 'trip.deleted', tripId, { tripId, deletedByMemberId: me.memberId });
      await this.audit.record(trx, {
        actor: auditActor(principal as TripActor, me.role),
        action: 'trips.trip.delete',
        object: { type: 'trip', id: tripId },
        tripId,
        outcome: 'success',
        before: { status: trip.status, version: trip.version },
        after: { deleted: true },
      });
    });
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

  private view(trx: Trx, tripId: string, me: Me): Promise<Trip> {
    return tripView(trx, this.catalog, this.links, tripId, me);
  }
}

/**
 * Yanıt modeli (43-openapi Trip). Üye, kendi üyeliğini ve RSVP sayılarını görür; bütçe ve konum yok (API-02). Karar
 * kilitliyken tarih aralığı kararın tarihleridir (GRP-08 AC2); değilse organizatörün ön aralığı.
 */
export async function tripView(trx: Trx, catalog: CatalogRadarReads, links: TripShareLinks, tripId: string, me: Me): Promise<Trip> {
  const trip = await trx
    .selectFrom('trips.trip')
    .select([
      'id',
      'title',
      'description',
      'status',
      'members_can_add_options',
      'anonymous_votes',
      'ai_enabled',
      'region_hint_id',
      'current_decision_id',
      'booking_owner_member_id',
      'created_at',
      'updated_at',
      'version',
      sql<string | null>`lower(date_window)::text`.as('window_start'),
      sql<string | null>`(upper(date_window) - 1)::text`.as('window_end'),
      // Paylaşım görseli imzası (denetim D-02): yalnız plan üyesinin bağlamında üretilir.
      sql<string | null>`trips.trip_card_sig(id)`.as('og_sig'),
    ])
    .where('id', '=', tripId)
    .executeTakeFirstOrThrow();
  if (trip.og_sig === null) throw new Error('Paylaşım görseli imzası üretilemedi');
  const counts = await trx
    .selectFrom('trips.trip_member')
    .select(['rsvp', sql<string>`count(*)::text`.as('n')])
    .where('trip_id', '=', tripId)
    .where('removed_at', 'is', null)
    .groupBy('rsvp')
    .execute();
  const count = (rsvp: string): number => Number(counts.find((c) => c.rsvp === rsvp)?.n ?? 0);
  const seats = await trx
    .selectFrom('trips.trip_member')
    .select([
      sql<string>`count(*) FILTER (WHERE car_seats IS NOT NULL)::text`.as('cars'),
      sql<string>`coalesce(sum(car_seats), 0)::text`.as('free_seats'),
      sql<string>`count(*) FILTER (WHERE car_seats IS NULL)::text`.as('without_car'),
    ])
    .where('trip_id', '=', tripId)
    .where('removed_at', 'is', null)
    .where('rsvp', '=', 'going')
    .executeTakeFirstOrThrow();
  const region = trip.region_hint_id === null ? undefined : (await catalog.publishedRegions([trip.region_hint_id]))[0];
  const decision =
    trip.current_decision_id === null
      ? undefined
      : await trx
          .selectFrom('trips.trip_decision')
          .select(['place_id', sql<string>`start_date::text`.as('start'), sql<string>`end_date::text`.as('end')])
          .where('id', '=', trip.current_decision_id)
          .executeTakeFirst();
  // Karardaki tesis yayından kalktıysa (GRP-08 AC3): istemci "Tesis artık listelenmiyor" uyarısını gösterir.
  const unlisted = decision !== undefined && !(await catalog.publishedPlaceIds([decision.place_id])).has(decision.place_id);
  const windowRange = trip.window_start !== null && trip.window_end !== null ? { start: trip.window_start, end: trip.window_end } : null;
  return {
    id: trip.id,
    title: trip.title,
    description: trip.description,
    status: trip.status,
    settings: { membersCanAddOptions: trip.members_can_add_options, anonymousVotes: trip.anonymous_votes, aiEnabled: trip.ai_enabled },
    regionName: region?.name ?? null,
    dateRange: decision ? { start: decision.start, end: decision.end } : windowRange,
    currentDecisionId: trip.current_decision_id,
    bookingOwnerMemberId: trip.booking_owner_member_id,
    me: {
      ...me,
      rsvpConfirmationRequested: trip.status === 'decided' && (await rsvpConfirmationRequested(trx, me.memberId, trip.current_decision_id)),
    },
    rsvpCounts: { going: count('going'), maybe: count('maybe'), notGoing: count('not_going'), pending: count('pending') },
    seatSummary: seatSummary(Number(seats.cars), Number(seats.free_seats), Number(seats.without_car)),
    placeNoLongerListed: unlisted,
    booking: await bookingView(trx, me, { decisionId: trip.current_decision_id, status: trip.status, bookingOwnerMemberId: trip.booking_owner_member_id }),
    natureAlerts: decision ? ((await catalog.natureAlerts([decision.place_id], { from: decision.start, to: decision.end })).get(decision.place_id) ?? []) : [],
    ogImageUrl: links.tripImageUrl(trip.id, trip.og_sig),
    createdAt: trip.created_at.toISOString(),
    updatedAt: trip.updated_at.toISOString(),
    version: trip.version,
  };
}

/**
 * RSVP teyidi (GRP-04 AC3): karar kilitliyken üye seçilen tarihe "Olabilir" ya da "Uygun değil" demişse ve karardan
 * sonra RSVP göndermemişse istenir. Saklanmaz, türetilir: yalnız üyenin kendisine döner (anonim oylamada oy sızmaz).
 */
/**
 * Araç ve boş koltuk özeti (GRP-04 AC4). Yalnız "Geliyorum" diyen etkin üyeler (misafir dahil) sayılır. `carSeats`
 * sürücü dışındaki boş koltuktur; `null` araçla gelmiyor demektir. Koltuk açığı: boş koltuklar araçsız gelenlerin
 * hepsine yetmiyorsa eksik kalan kişi sayısı. Araç eşleştirme yok (PRD AC4); özet yalnız sayılardır, kim kimin
 * aracında gibi bir bilgi taşımaz (API-02).
 */
export function seatSummary(cars: number, freeSeats: number, withoutCar: number): Schemas['Trip']['seatSummary'] {
  return { cars, freeSeats, withoutCar, seatGap: Math.max(0, withoutCar - freeSeats) };
}

async function rsvpConfirmationRequested(trx: Trx, memberId: string, decisionId: string | null): Promise<boolean> {
  if (decisionId === null) return false;
  const row = await trx
    .selectFrom('trips.trip_decision as d')
    .innerJoin('trips.vote as v', (j) => j.onRef('v.option_id', '=', 'd.date_option_id').on('v.member_id', '=', memberId))
    .innerJoin('trips.trip_member as m', (j) => j.onRef('m.id', '=', 'v.member_id'))
    .select('d.id')
    .where('d.id', '=', decisionId)
    .where('v.date_value', 'in', ['maybe', 'no'])
    .where((eb) => eb.or([eb('m.rsvp_updated_at', 'is', null), eb('m.rsvp_updated_at', '<', eb.ref('d.created_at'))]))
    .executeTakeFirst();
  return row !== undefined;
}
