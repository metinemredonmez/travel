// Üye listesi ve RSVP (GRP-04 AC1, AC4; GRP-05 AC2'nin okuma yarısı; PRD §6.2; 43-openapi listMembers, putMyRsvp;
// AZ-01, AZ-02, API-02, BUS-02).
// - Karar sırası (43-api §5): üyelik (404) → rol (403) → durum (409 invalid-state) → yazma. Gövde şeması, CSRF ve hız
//   sınırı platform kapılarında.
// - Projeksiyon bakan üyeye göre (API-02): e-posta ve hesap kimliği hiç dönmez. Kısıtların tamamı yalnız üyenin
//   kendisine döner (`v_member_constraint_self`); diğer üyelere ilçe adı, menzil, "bütçe kısıtı var" ve şart
//   etiketleri gider (`v_member_constraint_peer`). Koordinat hücresi ve bütçe tutarı başkasına hiç okunmaz.
// - RSVP yalnız kendi satırına yazılır: sorgu üye kimliğiyle, satır politikası aktörün üyelikleriyle sınırlar (iki
//   bariyer, AZ-02). Plan satırı kilitli; durum geçişiyle yarışmaz (BUS-02).
// - Gövdede olmayan alan değişmez, `null` temizler. Değer değişmezse satır yazılmaz ve sürüm artmaz: aynı PUT'un
//   tekrarı yan etkisizdir (43-api GRP-04 notu).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import type { Db, TripRole } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { GeoOrigins } from '../geo/index.js';
import { checkGate } from './policy.js';
import { gateProblem, inTrip, type Trx } from './scope.js';

type TripMember = Schemas['TripMember'];
type RsvpInput = Schemas['RsvpInput'];
type PetSize = 'small' | 'medium' | 'large';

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
  district_name: string | null;
  max_drive_minutes: number | null;
  budget_pp_max_kurus: string | null;
  required_tags: string[];
}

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
      if (changed) {
        const updated = await trx
          .updateTable('trips.trip_member')
          .set({ ...next, updated_at: sql<Date>`now()`, version: sql<number>`version + 1` })
          .where('id', '=', me.memberId)
          .where('trip_id', '=', tripId)
          .where('removed_at', 'is', null)
          .executeTakeFirst();
        // Politika satırı göstermezse (olmamalı) yazılmış saymayız.
        if (Number(updated.numUpdatedRows) !== 1) throw new Error('RSVP satırı güncellenemedi');
      }
      return this.snapshot(trx, tripId, me.memberId, me.memberId);
    });
    const row = snap.rows[0];
    if (!row) throw new Error('RSVP sonrası üyelik okunamadı');
    return this.view(row, snap, await this.constraints(snap));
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
      .select(['origin_cell_id', 'district_name', 'max_drive_minutes', 'budget_pp_max_kurus', 'required_tags'])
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
