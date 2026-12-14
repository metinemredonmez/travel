// Üye listesi, RSVP, kısıtlar, rol ve üyelik yönetimi (GRP-04 AC1, AC4; GRP-05 AC1–AC2; GRP-14 AC1–AC3; PRD §6.2;
// 43-openapi listMembers, putMyRsvp, putMyConstraints, updateMember, removeMember; AZ-01, AZ-02, AZ-04, AZ-05, API-02,
// BUS-02, INP-01, SES-04).
// - Karar sırası (43-api §5): üyelik (404) → rol (403) → durum (409 invalid-state) → yazma. Gövde şeması, CSRF ve hız
//   sınırı platform kapılarında.
// - Projeksiyon bakan üyeye göre (API-02): e-posta ve hesap kimliği hiç dönmez. Kısıtların tamamı yalnız üyenin
//   kendisine döner (`v_member_constraint_self`); diğer üyelere ilçe adı, menzil, "bütçe kısıtı var" ve şart
//   etiketleri gider (`v_member_constraint_peer`). Koordinat hücresi ve bütçe tutarı başkasına hiç okunmaz.
// - RSVP yalnız kendi satırına yazılır: sorgu üye kimliğiyle, satır politikası aktörün üyelikleriyle sınırlar (iki
//   bariyer, AZ-02). Plan satırı kilitli; durum geçişiyle yarışmaz (BUS-02).
// - Gövdede olmayan alan değişmez, `null` temizler. Değer değişmezse satır yazılmaz ve sürüm artmaz: aynı PUT'un
//   tekrarı yan etkisizdir (43-api GRP-04 notu). Kısıtlar da aynı kuralla yazılır (GRP-05 AC1): çıkış noktası H3 r8
//   hücresine yuvarlanır, ham koordinat saklanmaz (İL-10); kayıtlı çıkış noktası yalnız sahibine çözülür.
// - Rol ve sahiplik devri yalnız `trips.set_member_role`, üyeliği sonlandırma yalnız `trips.end_membership` ile
//   (veritabanı kuralı yeniden denetler; iki bariyer). Rol yalnız organizatörün, ad yalnız üyenin kendisinin.
//   Sıra: hedef üye (404) → yetki (403) → sürüm (409) → alan kuralları (422) → sınır (409) → yazma.
// - Çıkarılan ya da ayrılan misafirin bütün oturumları aynı transaction'da kapanır (SES-04); kayıtlı üyenin plan
//   erişimi her istekteki üyelik denetimiyle anında biter.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { Db, TripRole } from '../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { GeoOrigins } from '../geo/index.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { GuestSessions, SavedOrigins } from '../identity/index.js';
import { DISPLAY_NAME } from './join.js';
import { checkGate } from './policy.js';
import { auditActor, gateProblem, inTrip, type Me, type TripActor, type Trx } from './scope.js';
import { normalizeText } from './text.js';

type TripMember = Schemas['TripMember'];
type RsvpInput = Schemas['RsvpInput'];
type MemberPatch = Schemas['MemberPatch'];
type ConstraintsInput = Schemas['ConstraintsInput'];
type PetSize = 'small' | 'medium' | 'large';
const MAX_VERSION = 2_147_483_647;

/** Kaldırma isteği: `version` zorunlu tam sayı (43-openapi VersionQuery). */
export function parseVersionQuery(raw: Record<string, unknown>): number {
  const v = raw.version;
  const error = (code: string, detail: string): ProblemException =>
    new ProblemException(Problems.validationFailed([{ pointer: '#/query/version', code, detail }]));
  if (v === undefined) throw error('required', 'Beklenen sürüm (version) zorunludur.');
  if (typeof v !== 'string' || !/^[0-9]{1,10}$/.test(v)) throw error('format', 'Sürüm pozitif tam sayı olmalıdır.');
  const n = Number(v);
  if (n < 1 || n > MAX_VERSION) throw error('min', 'Sürüm 1 ile 2147483647 arasında olmalıdır.');
  return n;
}

function invariant(pointer: string, detail: string): FieldError {
  return { pointer, code: 'invariant', detail };
}

/** Liste sırası: rol, sonra katılım zamanı (Varsayım; 43-api GRP-04 notu). */
const ROLE_ORDER: Record<TripRole, number> = { organizer: 0, co_organizer: 1, member: 2, guest: 3 };

interface MemberRow {
  id: string;
  display_name: string;
  role: TripRole;
  rsvp: 'pending' | 'going' | 'maybe' | 'not_going';
  pets_count: number;
  pets_size: PetSize | null;
  car_seats: number | null;
  joined_at: Date;
  version: number;
}

interface PeerRow {
  member_id: string;
  district_name: string | null;
  max_drive_minutes: number | null;
  has_budget: boolean;
  required_tags: string[];
}

interface SelfRow {
  origin_cell_id: string | null;
  district_id: string | null;
  district_name: string | null;
  max_drive_minutes: number | null;
  budget_pp_max_kurus: string | null;
  budget_mode: 'strict' | 'flexible' | null;
  required_tags: string[];
}

const SELF_COLUMNS = [
  'origin_cell_id',
  'district_id',
  'district_name',
  'max_drive_minutes',
  'budget_pp_max_kurus',
  'budget_mode',
  'required_tags',
] as const;

/** Çıkış noktası hataları Radar aramasıyla aynı kodlarla (43-openapi OriginInput). */
function originError(reason: 'outside_coverage' | 'district_not_found' | 'saved_not_found'): FieldError {
  if (reason === 'district_not_found') return { pointer: '/origin/districtId', code: 'reference_not_found', detail: 'İlçe bulunamadı.' };
  if (reason === 'saved_not_found') {
    return { pointer: '/origin/savedOriginId', code: 'reference_not_found', detail: 'Kayıtlı çıkış noktası bulunamadı.' };
  }
  return { pointer: '/origin', code: 'origin_outside_tr', detail: 'Bu konum hizmet verilen bölgenin dışında.' };
}

const sameTags = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((t, i) => t === b[i]);

interface Snapshot {
  meId: string;
  rows: MemberRow[];
  peers: Map<string, PeerRow>;
  self: SelfRow | undefined;
}

const MEMBER_COLUMNS = ['id', 'display_name', 'role', 'rsvp', 'pets_count', 'pets_size', 'car_seats', 'joined_at', 'version'] as const;

function pets(count: number, size: PetSize | null): TripMember['pets'] {
  if (count === 0) return null;
  return size === null ? { count } : { count, size };
}

function summary(peer: PeerRow | undefined): Schemas['ConstraintsSummary'] {
  if (!peer) return { districtName: null, maxDriveMinutes: null, hasBudgetConstraint: false, requiredTags: [] };
  return {
    districtName: peer.district_name,
    maxDriveMinutes: peer.max_drive_minutes,
    hasBudgetConstraint: peer.has_budget,
    requiredTags: peer.required_tags as Schemas['ConstraintsSummary']['requiredTags'],
  };
}

@Injectable()
export class TripMembers {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly origins: GeoOrigins,
    private readonly guests: GuestSessions,
    private readonly audit: AuditRecorder,
    private readonly savedOrigins: SavedOrigins,
    private readonly catalog: CatalogRadarReads,
  ) {}

  async list(principal: Principal, tripId: string): Promise<{ items: TripMember[] }> {
    const snap = await inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('listMembers', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      return this.snapshot(trx, tripId, me.memberId, null);
    });
    const ordered = [...snap.rows].sort(
      (a, b) =>
        ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
        a.joined_at.getTime() - b.joined_at.getTime() ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    const mine = await this.constraints(snap);
    return { items: ordered.map((r) => this.view(r, snap, mine)) };
  }

  async putMyRsvp(principal: Principal, tripId: string, input: RsvpInput): Promise<TripMember> {
    const snap = await inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('putMyRsvp', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const cur = await trx
        .selectFrom('trips.trip_member')
        .select(MEMBER_COLUMNS)
        .where('id', '=', me.memberId)
        .where('trip_id', '=', tripId)
        .where('removed_at', 'is', null)
        .executeTakeFirstOrThrow();
      const next = {
        rsvp: input.rsvp,
        pets_count: input.pets === undefined ? cur.pets_count : (input.pets?.count ?? 0),
        pets_size: input.pets === undefined ? cur.pets_size : input.pets && input.pets.count > 0 ? (input.pets.size ?? null) : null,
        car_seats: input.carSeats === undefined ? cur.car_seats : input.carSeats,
      };
      const changed =
        next.rsvp !== cur.rsvp ||
        next.pets_count !== cur.pets_count ||
        next.pets_size !== cur.pets_size ||
        next.car_seats !== cur.car_seats;
      // Her gönderim (aynı değerle de) RSVP teyidi sayılır (GRP-04 AC3); sürüm yalnız değer değişince artar.
      const updated = await trx
        .updateTable('trips.trip_member')
        .set(
          changed
            ? { ...next, rsvp_updated_at: sql<Date>`now()`, updated_at: sql<Date>`now()`, version: sql<number>`version + 1` }
            : { rsvp_updated_at: sql<Date>`now()` },
        )
        .where('id', '=', me.memberId)
        .where('trip_id', '=', tripId)
        .where('removed_at', 'is', null)
        .executeTakeFirst();
      // Politika satırı göstermezse (olmamalı) yazılmış saymayız.
      if (Number(updated.numUpdatedRows) !== 1) throw new Error('RSVP satırı güncellenemedi');
      return this.snapshot(trx, tripId, me.memberId, me.memberId);
    });
    const row = snap.rows[0];
    if (!row) throw new Error('RSVP sonrası üyelik okunamadı');
    return this.view(row, snap, await this.constraints(snap));
  }

  /** GRP-05 AC1: yalnız kendi kısıtları; gövdede olmayan alan değişmez, `null` temizler. */
  async putMyConstraints(principal: Principal, tripId: string, input: ConstraintsInput): Promise<TripMember> {
    const snap = await inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('putMyConstraints', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const cur = await trx
        .selectFrom('trips.v_member_constraint_self')
        .select(SELF_COLUMNS)
        .where('member_id', '=', me.memberId)
        .where('trip_id', '=', tripId)
        .executeTakeFirst();
      const errors: FieldError[] = [];

      let origin = { cell: cur?.origin_cell_id ?? null, districtId: cur?.district_id ?? null, districtName: cur?.district_name ?? null };
      if (input.origin === null) origin = { cell: null, districtId: null, districtName: null };
      else if (input.origin !== undefined) {
        const resolved = await this.resolveOrigin(principal, input.origin);
        if (resolved.ok) origin = resolved.origin;
        else errors.push(originError(resolved.reason));
      }

      const budget =
        input.budgetPerPersonKurus === undefined
          ? (cur?.budget_pp_max_kurus ?? null)
          : input.budgetPerPersonKurus === null
            ? null
            : String(input.budgetPerPersonKurus);
      if (budget === null && input.budgetMode !== undefined && input.budgetMode !== null) {
        errors.push(invariant('/budgetMode', 'Bütçe yoksa bütçe kipi seçilmez.'));
      }
      const budgetMode = budget === null ? null : (input.budgetMode ?? cur?.budget_mode ?? 'flexible');

      const requiredTags = input.requiredTags ?? cur?.required_tags ?? [];
      if (input.requiredTags !== undefined && input.requiredTags.length > 0) {
        const vocabulary = await this.catalog.publishedTagCodes();
        input.requiredTags.forEach((t, i) => {
          if (!vocabulary.has(t)) errors.push({ pointer: `/requiredTags/${i}`, code: 'reference_not_found', detail: 'Etiket sözlükte yok.' });
        });
      }
      if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));

      const next = {
        origin_cell_id: origin.cell,
        district_id: origin.districtId,
        district_name: origin.districtName,
        max_drive_minutes: input.maxDriveMinutes,
        budget_pp_max_kurus: budget,
        budget_mode: budgetMode,
        required_tags: requiredTags,
      };
      if (!cur) {
        await trx
          .insertInto('trips.member_constraint')
          .values({ member_id: me.memberId, trip_id: tripId, preferred_tags: [], ...next })
          .execute();
      } else if (
        next.origin_cell_id !== cur.origin_cell_id ||
        next.district_id !== cur.district_id ||
        next.district_name !== cur.district_name ||
        next.max_drive_minutes !== cur.max_drive_minutes ||
        next.budget_pp_max_kurus !== cur.budget_pp_max_kurus ||
        next.budget_mode !== cur.budget_mode ||
        !sameTags(next.required_tags, cur.required_tags)
      ) {
        const updated = await trx
          .updateTable('trips.member_constraint')
          .set({ ...next, updated_at: sql<Date>`now()`, version: sql<number>`version + 1` })
          .where('member_id', '=', me.memberId)
          .executeTakeFirst();
        // Politika satırı göstermezse (olmamalı) yazılmış saymayız.
        if (Number(updated.numUpdatedRows) !== 1) throw new Error('kısıt satırı güncellenemedi');
      }
      return this.snapshot(trx, tripId, me.memberId, me.memberId);
    });
    const row = snap.rows[0];
    if (!row) throw new Error('kısıt sonrası üyelik okunamadı');
    return this.view(row, snap, await this.constraints(snap));
  }

  /** Ham koordinat bu çağrıdan sonra kullanılmaz: yalnız hücre ve ilçe devam eder (İL-10). */
  private async resolveOrigin(
    principal: Principal,
    input: Schemas['OriginInput'],
  ): Promise<
    | { ok: true; origin: { cell: string; districtId: string | null; districtName: string | null } }
    | { ok: false; reason: 'outside_coverage' | 'district_not_found' | 'saved_not_found' }
  > {
    if ('savedOriginId' in input) {
      const saved = await this.savedOrigins.locate(principal, input.savedOriginId);
      if (!saved) return { ok: false, reason: 'saved_not_found' };
      const [described] = await this.origins.describe([saved]);
      if (!described) throw new Error('kayıtlı çıkış noktası çözülemedi');
      return { ok: true, origin: { cell: described.cellStored, districtId: described.districtId, districtName: described.districtName } };
    }
    const resolved =
      'districtId' in input ? await this.origins.fromDistrict(input.districtId) : await this.origins.fromPoint(input.lat, input.lon);
    if (!resolved.ok) return { ok: false, reason: resolved.reason };
    const o = resolved.origin;
    return { ok: true, origin: { cell: o.cellStored, districtId: o.districtId, districtName: o.districtName } };
  }

  /**
   * Rol (yalnız organizatör; `organizer` sahiplik devridir) ya da görünen ad (yalnız üyenin kendisi). Gövdede
   * `version` zorunlu; hedef üyenin sürümüyle eşleşmeli.
   */
  async update(principal: Principal, tripId: string, memberId: string, patch: MemberPatch): Promise<TripMember> {
    const snap = await inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('updateMember', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const target = await this.target(trx, tripId, memberId);
      const isSelf = target.id === me.memberId;
      if (patch.role !== undefined && me.role !== 'organizer') throw new ProblemException(Problems.forbidden());
      if (patch.displayName !== undefined && !isSelf) throw new ProblemException(Problems.forbidden());
      if (patch.version !== target.version) await this.conflict(trx, tripId, me.memberId, target);

      const errors: FieldError[] = [];
      let displayName: string | null = null;
      if (patch.displayName !== undefined) {
        const name = normalizeText(patch.displayName, DISPLAY_NAME);
        if (!name.ok) errors.push(name.error);
        else if (name.value === null) errors.push({ pointer: '/displayName', code: 'required', detail: 'Görünen ad gerekli.' });
        else displayName = name.value;
      }
      if (patch.role !== undefined) {
        if (isSelf) errors.push(invariant('/role', 'Kendi rolünüzü değiştiremezsiniz; sahipliği başka bir kayıtlı üyeye devredin.'));
        else if (target.role === 'guest') {
          errors.push(invariant('/role', 'Misafire rol verilemez ve sahiplik devredilemez; önce hesap açması gerekir.'));
        }
      }
      if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));

      if (displayName !== null && displayName !== target.display_name) {
        await trx
          .updateTable('trips.trip_member')
          .set({ display_name: displayName, updated_at: sql<Date>`now()`, version: sql<number>`version + 1` })
          .where('id', '=', target.id)
          .where('trip_id', '=', tripId)
          .where('removed_at', 'is', null)
          .executeTakeFirstOrThrow();
      }
      if (patch.role !== undefined) await this.setRole(trx, principal as TripActor, tripId, me, target, patch.role);
      return this.snapshot(trx, tripId, me.memberId, target.id);
    });
    const row = snap.rows[0];
    if (!row) throw new Error('güncellenen üye okunamadı');
    return this.view(row, snap, row.id === snap.meId ? await this.constraints(snap) : null);
  }

  /**
   * Üye kendi kaydını silerse ayrılır; organizatör önce sahipliği devreder (409). Organizatör ve ortak organizatör
   * başka üyeyi çıkarır; ortak organizatör organizatörü çıkaramaz (403). Döner: aktör kendisi ayrıldıysa ve misafirse
   * true (istemcinin misafir çerezi silinir).
   */
  async remove(principal: Principal, tripId: string, memberId: string, version: number): Promise<{ selfGuestLeft: boolean }> {
    return inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('removeMember', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const target = await this.target(trx, tripId, memberId);
      const isSelf = target.id === me.memberId;
      if (!isSelf && (!['organizer', 'co_organizer'].includes(me.role) || target.role === 'organizer')) {
        throw new ProblemException(Problems.forbidden());
      }
      if (version !== target.version) await this.conflict(trx, tripId, me.memberId, target);
      if (isSelf && me.role === 'organizer') {
        throw new ProblemException(Problems.invalidState('Plandan ayrılmadan önce sahipliği bir kayıtlı üyeye devredin.'));
      }
      const { rows } = await sql<{ outcome: string; removal_kind: string | null; target_role: string | null }>`
        SELECT outcome, removal_kind, target_role FROM trips.end_membership(${target.id})`.execute(trx);
      const out = rows[0];
      // Uygulama kuralları veritabanıyla aynı; farklı sonuç programlama hatasıdır.
      if (!out || (out.outcome !== 'left' && out.outcome !== 'removed')) throw new Error(`üyelik sonlandırılamadı: ${out?.outcome}`);
      if (target.role === 'guest') await this.guests.revokeAllForMember(target.id, 'member_removed', trx);
      await this.audit.record(trx, {
        actor: auditActor(principal as TripActor, me.role),
        action: out.outcome === 'left' ? 'trips.member.leave' : 'trips.member.remove',
        object: { type: 'trip_member', id: target.id },
        tripId,
        outcome: 'success',
        before: { role: target.role, active: true },
        after: { active: false, removalKind: out.removal_kind },
      });
      return { selfGuestLeft: isSelf && target.role === 'guest' };
    });
  }

  private async target(trx: Trx, tripId: string, memberId: string): Promise<MemberRow> {
    if (!UUID_V7_PATTERN.test(memberId)) throw new ProblemException(Problems.notFound());
    const row = await trx
      .selectFrom('trips.trip_member')
      .select(MEMBER_COLUMNS)
      .where('id', '=', memberId)
      .where('trip_id', '=', tripId)
      .where('removed_at', 'is', null)
      .executeTakeFirst();
    if (!row) throw new ProblemException(Problems.notFound());
    return row;
  }

  /** 409 version-conflict: gövdede bakan üyenin göreceği güncel hâl (43-api §8). */
  private async conflict(trx: Trx, tripId: string, meId: string, target: MemberRow): Promise<never> {
    const snap = await this.snapshot(trx, tripId, meId, target.id);
    const current = this.view(target, snap, target.id === meId ? await this.constraints(snap) : null);
    throw new ProblemException(Problems.versionConflict(target.version, current));
  }

  private async setRole(trx: Trx, actor: TripActor, tripId: string, me: Me, target: MemberRow, role: NonNullable<MemberPatch['role']>): Promise<void> {
    const { rows } = await sql<{ outcome: string; demoted_member_id: string | null }>`
      SELECT outcome, demoted_member_id FROM trips.set_member_role(${target.id}, ${role})`.execute(trx);
    const out = rows[0];
    if (out?.outcome === 'unchanged') return;
    if (out?.outcome === 'limit') {
      throw new ProblemException(
        Problems.resourceLimitReached('co_organizers', 'Bir planda en çok 3 ortak organizatör olabilir. Önce birinin rolünü üyeye çevirin.'),
      );
    }
    if (out?.outcome !== 'changed' && out?.outcome !== 'transferred') throw new Error(`rol değiştirilemedi: ${out?.outcome}`);
    const transferred = out.outcome === 'transferred';
    await this.audit.record(trx, {
      actor: auditActor(actor, me.role),
      action: transferred ? 'trips.ownership.transfer' : 'trips.member.role',
      object: { type: 'trip_member', id: target.id },
      tripId,
      outcome: 'success',
      before: { role: target.role },
      after: transferred ? { role: 'organizer', previousOrganizerMemberId: out.demoted_member_id, previousOrganizerRole: 'co_organizer' } : { role },
    });
  }

  /** Projeksiyon için gereken satırlar; `only` verilirse yalnız o üye. */
  private async snapshot(trx: Trx, tripId: string, meId: string, only: string | null): Promise<Snapshot> {
    let members = trx.selectFrom('trips.trip_member').select(MEMBER_COLUMNS).where('trip_id', '=', tripId).where('removed_at', 'is', null);
    let peers = trx
      .selectFrom('trips.v_member_constraint_peer')
      .select(['member_id', 'district_name', 'max_drive_minutes', 'has_budget', 'required_tags'])
      .where('trip_id', '=', tripId);
    if (only !== null) {
      members = members.where('id', '=', only);
      peers = peers.where('member_id', '=', only);
    }
    const self = await trx
      .selectFrom('trips.v_member_constraint_self')
      .select(SELF_COLUMNS)
      .where('member_id', '=', meId)
      .where('trip_id', '=', tripId)
      .executeTakeFirst();
    const [rows, peerRows] = await Promise.all([members.execute(), peers.execute()]);
    return { meId, rows, peers: new Map(peerRows.map((p) => [p.member_id, p])), self };
  }

  /** Aktörün kendi kısıtları (MemberConstraints); kaydı yoksa null. Hücre merkezi yuvarlanmış noktadır. */
  private async constraints(snap: Snapshot): Promise<Schemas['MemberConstraints'] | null> {
    const self = snap.self;
    if (!self) return null;
    const me = snap.rows.find((r) => r.id === snap.meId);
    let origin: Schemas['MemberConstraints']['origin'] = null;
    if (self.origin_cell_id !== null) {
      const [cell] = await this.origins.describe([{ cellStored: self.origin_cell_id, districtId: null }]);
      if (cell) origin = { cellId: cell.cellId, lat: cell.lat, lon: cell.lon, districtName: self.district_name };
    }
    return {
      origin,
      maxDriveMinutes: self.max_drive_minutes,
      budgetPerPersonKurus: self.budget_pp_max_kurus === null ? null : Number(self.budget_pp_max_kurus),
      budgetMode: self.budget_mode,
      pets: me ? pets(me.pets_count, me.pets_size) : null,
      requiredTags: self.required_tags as Schemas['MemberConstraints']['requiredTags'],
    };
  }

  private view(row: MemberRow, snap: Snapshot, mine: Schemas['MemberConstraints'] | null): TripMember {
    const isMe = row.id === snap.meId;
    return {
      id: row.id,
      displayName: row.display_name,
      role: row.role,
      rsvp: row.rsvp,
      isGuest: row.role === 'guest',
      isMe,
      pets: pets(row.pets_count, row.pets_size),
      carSeats: row.car_seats,
      constraintsSummary: summary(snap.peers.get(row.id)),
      constraints: isMe ? mine : null,
      joinedAt: row.joined_at.toISOString(),
      version: row.version,
    };
  }
}
