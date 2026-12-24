// Katalog okumaları (ADM-01, ADM-02): tesis, belge ve revizyon görünümleri. Bütün listeler ve ayrıntılar bu sınıftan
// geçer; yazma sonrası yanıt da aynı transaction'da buradan okunur. Değerler taslaktan, durum yayın satırından gelir.
import { Inject, Injectable } from '@nestjs/common';
import { sql, type RawBuilder } from 'kysely';
import type { AdminPrincipal } from '../../../platform/admin-access.js';
import type { Db } from '../../../platform/database.js';
import { DATABASE } from '../../../platform/tokens.js';
import {
  type Category,
  type DiffEntry,
  diffDocuments,
  type FieldSource,
  type LicenseState,
  type PlaceBlocker,
  placeBlockers,
  type PlaceDocument,
  readDocument,
} from './place-document.js';

export type PlaceStatus = 'draft' | 'in_review' | 'published' | 'suspended' | 'archived';
export type LicenseType = 'tourism_operation' | 'simple_accommodation' | 'rental_residence_permit' | 'other';
export type Freshness = 'fresh' | 'due_soon' | 'overdue';

export interface AdminLicenseView {
  placeId: string;
  licenseType: LicenseType;
  licenseNumber: string;
  holderName: string;
  verificationStatus: Exclude<LicenseState, 'missing'>;
  verifiedAt: string | null;
  verifiedBy: string | null;
  verifiedByName: string | null;
  evidenceMediaId: string | null;
  nextDueAt: string | null;
  expiresAt: string | null;
  enteredBy: string;
  enteredByName: string;
  /** Son olumlu sorgudan bu yana bilgiyi yazan herkes; hiçbiri doğrulayamaz (BUS-01). */
  editorIds: string[];
  live: { licenseType: LicenseType; licenseNumber: string; expiresAt: string | null } | null;
  version: number;
}

export interface AdminPlaceView {
  id: string;
  regionId: string;
  regionName: string;
  category: Category;
  subtype: string;
  name: string;
  slug: string;
  description: string | null;
  location: { lat: number; lon: number };
  districtId: string;
  district: string;
  province: string;
  addressText: string | null;
  status: PlaceStatus;
  tags: string[];
  petPolicy: PlaceDocument['petPolicy'];
  water: PlaceDocument['water'];
  bookingPolicy: PlaceDocument['bookingPolicy'];
  capacityTotal: number | null;
  sources: Record<string, FieldSource>;
  license: AdminLicenseView | null;
  publishedAt: string | null;
  publishedRevisionId: string | null;
  pendingRevisionId: string | null;
  suspendedAt: string | null;
  suspensionReason: string | null;
  archivedAt: string | null;
  freshness: Freshness;
  hasUnpublishedChanges: boolean;
  blockers: PlaceBlocker[];
  createdBy: string;
  createdByName: string;
  updatedBy: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface RevisionView {
  id: string;
  placeId: string;
  placeName: string;
  placeStatus: PlaceStatus;
  placeVersion: number;
  kind: 'publish' | 'update' | 'republish';
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'stale';
  basePlaceVersion: number;
  snapshotHash: string;
  note: string | null;
  submittedBy: string;
  submittedByName: string;
  submittedAt: string;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  decision: { allowed: boolean; reason: 'own_submission' | 'own_edit' | 'role' | 'not_pending' | null };
  blockers: PlaceBlocker[];
  diff: DiffEntry[];
  version: number;
}

/** Taslağı ve belge durumuyla tek tesis satırı. */
export interface PlaceRow {
  id: string;
  region_id: string;
  region_name: string;
  category: Category;
  status: PlaceStatus;
  document: unknown;
  live_document: unknown;
  published_at: Date | null;
  suspended_at: Date | null;
  suspension_reason: string | null;
  archived_at: Date | null;
  created_at: Date;
  updated_at: Date;
  updated_key: string;
  name_key: string;
  draft_version: number;
  created_by: string;
  created_by_name: string;
  updated_by: string;
  updated_by_name: string;
  pending_revision_id: string | null;
  published_revision_id: string | null;
  freshness: Freshness;
  license: { licenseType: LicenseType; licenseNumber: string; holderName: string } | null;
  license_state: LicenseState;
  license_live: boolean;
  license_version: number;
  license_entered_by: string | null;
  license_entered_by_name: string | null;
  license_editor_ids: string[] | null;
  license_due_soon: boolean;
  m_verified_at: Date | null;
  m_verified_by: string | null;
  m_verified_by_name: string | null;
  m_evidence_media_id: string | null;
  m_next_due_at: Date | null;
  m_expires_at: Date | null;
  l_matches: boolean | null;
  l_license_type: LicenseType | null;
  l_license_number: string | null;
  l_expires_at: Date | null;
}

interface RevisionRow {
  id: string;
  place_id: string;
  kind: RevisionView['kind'];
  status: RevisionView['status'];
  base_version: number;
  payload: unknown;
  payload_hex: string;
  live_document: unknown;
  note: string | null;
  submitted_by_admin_id: string;
  submitted_by_name: string;
  submitted_at: Date;
  submitted_key: string;
  editor_ids: string[];
  decided_by_admin_id: string | null;
  decided_by_name: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  version: number;
}

/** Arama metni katlaması: `foldSearch` ile aynı kural (Türkçe harf ve büyük-küçük farkı yok). */
export const FOLD_SQL = (value: RawBuilder<unknown>): RawBuilder<string> =>
  sql<string>`translate(lower(translate(${value}, 'İIı', 'iii')), 'çğöşüâîû', 'cgosuaiu')`;

// Taslağın dokümanı; satırı henüz yoksa (betikle eklenmiş tesis) yayındaki içerik.
const DOC = sql`coalesce(d.document, catalog.place_document(p.id))`;
// Bilginin son değiştiği an ve değiştiren kişi (`updated_by`) aynı satırdan okunur: onay, askı ya da belge doğrulaması
// editörün adına yeni saat yazdırmaz (LOG-01).
export const PLACE_UPDATED = sql`coalesce(d.updated_at, p.updated_at)`;
export const PLACE_NAME_KEY = FOLD_SQL(sql`coalesce(d.document ->> 'name', p.name)`);

/**
 * Belge durumu. `m`: taslaktaki belge bilgisiyle (tür, no, unvan) aynı en yeni doğrulama satırı; `l`: tesisin güncel
 * (yayında kullanılan) belgesi. Eskiden doğrulanıp yerine başkası gelen no yeniden girilirse "doğrulanmadı" sayılır.
 */
export const LICENSE_STATE = sql<LicenseState>`CASE
  WHEN d.license IS NULL THEN 'missing'
  WHEN m.id IS NULL THEN 'unverified'
  WHEN m.superseded_at IS NULL AND m.verification_status = 'verified' AND m.expires_at <= now() THEN 'expired'
  WHEN m.superseded_at IS NULL THEN m.verification_status
  WHEN m.verification_status = 'invalid' THEN 'invalid'
  ELSE 'unverified' END`;
export const LICENSE_DUE_SOON = sql<boolean>`coalesce(m.superseded_at IS NULL AND m.verification_status = 'verified'
  AND m.expires_at > now() AND (m.next_due_at <= now() OR m.expires_at <= now() + interval '30 days'), false)`;

/** En erken yeniden doğrulama anı (PRD Ek A.6: belge 150, fiyat 45, sezon 90, evcil hayvan ve iletişim 180 gün). */
const DUE_AT = sql`least(
  CASE WHEN l.verification_status = 'verified' THEN l.next_due_at END,
  (SELECT max(o.observed_at) FROM catalog.price_observation o WHERE o.root_place_id = p.id AND o.superseded_at IS NULL) + interval '45 days',
  (SELECT min((s ->> 'observedAt')::timestamptz) FROM jsonb_array_elements(${DOC} -> 'seasons') s) + interval '90 days',
  (${DOC} -> 'sources' -> '/petPolicy' ->> 'observedAt')::timestamptz + interval '180 days',
  (SELECT min((c ->> 'verifiedAt')::timestamptz) FROM jsonb_array_elements(${DOC} -> 'contactChannels') c) + interval '180 days')`;
export const FRESHNESS = sql<Freshness>`CASE WHEN p.status = 'archived' THEN 'fresh' WHEN ${DUE_AT} <= now() THEN 'overdue'
  WHEN ${DUE_AT} <= now() + interval '14 days' THEN 'due_soon' ELSE 'fresh' END`;

export const PLACE_FROM = sql`catalog.place p
  JOIN catalog.v_admin_region g ON g.id = p.region_id
  LEFT JOIN catalog.place_draft d ON d.place_id = p.id
  LEFT JOIN catalog.license l ON l.place_id = p.id AND l.superseded_at IS NULL
  LEFT JOIN LATERAL (SELECT x.* FROM catalog.license x
     WHERE x.place_id = p.id AND x.license_type = d.license ->> 'licenseType'
       AND x.license_number_normalized = d.license ->> 'normalized' AND x.holder_name = d.license ->> 'holderName'
     ORDER BY (x.superseded_at IS NULL) DESC, x.created_at DESC, x.id DESC LIMIT 1) m ON true`;

const US = (at: RawBuilder<unknown>): RawBuilder<string> => sql<string>`to_char(${at} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const nameOf = (id: RawBuilder<unknown>): RawBuilder<string> =>
  sql<string>`(SELECT a.display_name FROM identity.admin_user a WHERE a.id = ${id})`;

const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

@Injectable()
export class CatalogReads {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  async placeRows(where: RawBuilder<unknown>, order: RawBuilder<unknown>, limit: number, db: Db = this.db): Promise<PlaceRow[]> {
    const updatedBy = sql`CASE WHEN d.place_id IS NOT NULL THEN d.updated_by_admin_id ELSE coalesce(p.updated_by_admin_id, p.created_by_admin_id) END`;
    const r = await sql<PlaceRow>`
      SELECT p.id, p.region_id, g.name AS region_name, p.category, p.status, ${DOC} AS document,
             CASE WHEN p.published_at IS NOT NULL THEN catalog.place_document(p.id) END AS live_document,
             p.published_at, p.suspended_at, p.suspension_reason, p.archived_at, p.created_at, ${PLACE_UPDATED} AS updated_at,
             ${US(PLACE_UPDATED)} AS updated_key, ${PLACE_NAME_KEY} AS name_key, coalesce(d.version, 1) AS draft_version,
             p.created_by_admin_id AS created_by, ${nameOf(sql`p.created_by_admin_id`)} AS created_by_name,
             ${updatedBy} AS updated_by, ${nameOf(updatedBy)} AS updated_by_name,
             (SELECT r.id FROM catalog.revision r WHERE r.place_id = p.id AND r.status = 'pending') AS pending_revision_id,
             (SELECT r.id FROM catalog.revision r WHERE r.place_id = p.id AND r.status = 'approved'
               ORDER BY r.decided_at DESC, r.id DESC LIMIT 1) AS published_revision_id,
             ${FRESHNESS} AS freshness,
             d.license, ${LICENSE_STATE} AS license_state, ${LICENSE_DUE_SOON} AS license_due_soon,
             coalesce(l.verification_status = 'verified' AND l.expires_at > now(), false) AS license_live,
             coalesce(d.license_version, 1) AS license_version, d.license_entered_by_admin_id AS license_entered_by,
             ${nameOf(sql`d.license_entered_by_admin_id`)} AS license_entered_by_name, d.license_editor_ids,
             m.verified_at AS m_verified_at, m.verified_by_admin_id AS m_verified_by, ${nameOf(sql`m.verified_by_admin_id`)} AS m_verified_by_name,
             m.evidence_media_id AS m_evidence_media_id, m.next_due_at AS m_next_due_at, m.expires_at AS m_expires_at,
             l.id = m.id AS l_matches, l.license_type AS l_license_type, l.license_number AS l_license_number, l.expires_at AS l_expires_at
        FROM ${PLACE_FROM}
       WHERE ${where} ORDER BY ${order} LIMIT ${limit}`.execute(db);
    return r.rows;
  }

  async placeRow(id: string, db: Db = this.db): Promise<PlaceRow | null> {
    const rows = await this.placeRows(sql`p.id = ${id}::uuid`, sql`p.id`, 1, db);
    return rows[0] ?? null;
  }

  async place(id: string, db: Db = this.db): Promise<AdminPlaceView | null> {
    const row = await this.placeRow(id, db);
    return row === null ? null : ((await this.placeViews([row], db))[0] ?? null);
  }

  /** İlçe adları ve temiz fotoğraflar bütün sayfa için birer sorguyla. */
  async placeViews(rows: readonly PlaceRow[], db: Db = this.db): Promise<AdminPlaceView[]> {
    const docs = rows.map((r) => ({ row: r, doc: readDocument(r.document) }));
    const [districts, clean] = await Promise.all([
      this.districts(docs.map((d) => d.doc.districtId), db),
      this.cleanPhotos(docs.flatMap((d) => d.doc.photos.map((p) => p.mediaId)), db),
    ]);
    return docs.map(({ row, doc }) => {
      const d = districts.get(doc.districtId);
      const changed =
        row.live_document === null || diffDocuments(readDocument(row.live_document), { ...doc, slug: (row.live_document as PlaceDocument).slug }, { districts: new Map() }).length > 0;
      return {
        id: row.id,
        regionId: row.region_id,
        regionName: row.region_name,
        category: row.category,
        subtype: doc.subtype,
        name: doc.name,
        slug: doc.slug,
        description: doc.description,
        location: doc.location,
        districtId: doc.districtId,
        district: d?.name ?? '',
        province: d?.province ?? '',
        addressText: doc.addressText,
        status: row.status,
        tags: doc.tags,
        petPolicy: doc.petPolicy,
        water: doc.water,
        bookingPolicy: doc.bookingPolicy,
        capacityTotal: doc.capacityTotal,
        sources: doc.sources,
        license: licenseView(row),
        publishedAt: iso(row.published_at),
        publishedRevisionId: row.published_revision_id,
        pendingRevisionId: row.pending_revision_id,
        suspendedAt: row.status === 'suspended' ? iso(row.suspended_at) : null,
        suspensionReason: row.status === 'suspended' ? row.suspension_reason : null,
        archivedAt: iso(row.archived_at),
        freshness: row.freshness,
        hasUnpublishedChanges: changed,
        blockers: row.status === 'archived' ? [] : blockersOf(row, doc, clean),
        createdBy: row.created_by,
        createdByName: row.created_by_name,
        updatedBy: row.updated_by,
        updatedByName: row.updated_by_name,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        version: row.draft_version,
      };
    });
  }

  async districts(ids: readonly string[], db: Db = this.db): Promise<Map<string, { name: string; province: string }>> {
    if (ids.length === 0) return new Map();
    const r = await sql<{ id: string; district_name: string; province_name: string }>`
      SELECT id, district_name, province_name FROM geo.v_district WHERE id = ANY (${[...new Set(ids)]}::uuid[])`.execute(db);
    return new Map(r.rows.map((d) => [d.id, { name: d.district_name, province: d.province_name }]));
  }

  async cleanPhotos(ids: readonly string[], db: Db = this.db): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const r = await sql<{ id: string }>`SELECT id FROM media.media WHERE id = ANY (${[...new Set(ids)]}::uuid[])
      AND kind = 'place_photo' AND state = 'clean' AND deleted_at IS NULL`.execute(db);
    return new Set(r.rows.map((m) => m.id));
  }

  // ---- Revizyon ----

  async revisionRows(where: RawBuilder<unknown>, limit: number, db: Db = this.db): Promise<RevisionRow[]> {
    const r = await sql<RevisionRow>`
      SELECT r.id, r.place_id, r.kind, r.status, r.base_version, r.payload, encode(r.payload_sha256, 'hex') AS payload_hex,
             r.live_document, r.note, r.submitted_by_admin_id, ${nameOf(sql`r.submitted_by_admin_id`)} AS submitted_by_name, r.submitted_at,
             ${US(sql`r.submitted_at`)} AS submitted_key, r.editor_ids, r.decided_by_admin_id,
             ${nameOf(sql`r.decided_by_admin_id`)} AS decided_by_name, r.decided_at, r.decision_note, r.version
        FROM catalog.revision r WHERE ${where} ORDER BY r.submitted_at DESC, r.id DESC LIMIT ${limit}`.execute(db);
    return r.rows;
  }

  async revision(id: string, viewer: AdminPrincipal, db: Db = this.db): Promise<RevisionView | null> {
    const rows = await this.revisionRows(sql`r.id = ${id}::uuid`, 1, db);
    return (await this.revisionViews(rows, viewer, db))[0] ?? null;
  }

  async revisionViews(rows: readonly RevisionRow[], viewer: AdminPrincipal, db: Db = this.db): Promise<RevisionView[]> {
    if (rows.length === 0) return [];
    const docs = rows.map((r) => ({ r, after: readDocument(r.payload), before: r.live_document === null ? null : readDocument(r.live_document) }));
    const placeIds = [...new Set(rows.map((r) => r.place_id))];
    const [places, districts, clean] = await Promise.all([
      this.placeRows(sql`p.id = ANY (${placeIds}::uuid[])`, sql`p.id`, placeIds.length, db),
      this.districts(docs.flatMap((d) => [d.after.districtId, ...(d.before === null ? [] : [d.before.districtId])]), db),
      this.cleanPhotos(docs.flatMap((d) => d.after.photos.map((p) => p.mediaId)), db),
    ]);
    const byId = new Map(places.map((p) => [p.id, p]));
    const names = new Map([...districts].map(([id, d]) => [id, `${d.name}, ${d.province}`]));
    return docs.map(({ r, before, after }) => {
      const p = byId.get(r.place_id);
      if (p === undefined) throw new Error('Revizyonun tesisi okunamadı');
      return {
        id: r.id,
        placeId: r.place_id,
        placeName: after.name,
        placeStatus: p.status,
        placeVersion: p.draft_version,
        kind: r.kind,
        status: r.status,
        basePlaceVersion: r.base_version,
        snapshotHash: r.payload_hex,
        note: r.note,
        submittedBy: r.submitted_by_admin_id,
        submittedByName: r.submitted_by_name,
        submittedAt: r.submitted_at.toISOString(),
        decidedBy: r.decided_by_admin_id,
        decidedByName: r.decided_by_name,
        decidedAt: iso(r.decided_at),
        decisionNote: r.decision_note,
        decision: decisionFor(r, viewer),
        blockers: r.status === 'pending' ? blockersOf(p, after, clean) : [],
        diff: diffDocuments(before, after, { districts: names }),
        version: r.version,
      };
    });
  }
}

/** Bu kişi bu revizyona karar verebilir mi (ekranda düğme; kural veritabanında yeniden denetlenir). */
export function decisionFor(
  r: { status: string; submitted_by_admin_id: string; editor_ids: string[] },
  viewer: { adminId: string; roles: readonly string[] },
): RevisionView['decision'] {
  if (r.status !== 'pending') return { allowed: false, reason: 'not_pending' };
  if (!viewer.roles.includes('ops_verifier')) return { allowed: false, reason: 'role' };
  if (r.submitted_by_admin_id === viewer.adminId) return { allowed: false, reason: 'own_submission' };
  if (r.editor_ids.includes(viewer.adminId)) return { allowed: false, reason: 'own_edit' };
  return { allowed: true, reason: null };
}

function blockersOf(row: PlaceRow, doc: PlaceDocument, clean: ReadonlySet<string>): PlaceBlocker[] {
  return placeBlockers(row.category, doc, { state: row.license_state, live: row.license_live }, clean);
}

export function licenseView(r: PlaceRow): AdminLicenseView | null {
  if (r.license === null || r.license_entered_by === null || r.license_state === 'missing') return null;
  const known = r.license_state !== 'unverified';
  return {
    placeId: r.id,
    licenseType: r.license.licenseType,
    licenseNumber: r.license.licenseNumber,
    holderName: r.license.holderName,
    verificationStatus: r.license_state,
    verifiedAt: known ? iso(r.m_verified_at) : null,
    verifiedBy: known ? r.m_verified_by : null,
    verifiedByName: known ? r.m_verified_by_name : null,
    evidenceMediaId: known ? r.m_evidence_media_id : null,
    nextDueAt: known ? iso(r.m_next_due_at) : null,
    expiresAt: known ? iso(r.m_expires_at) : null,
    enteredBy: r.license_entered_by,
    enteredByName: r.license_entered_by_name ?? '',
    editorIds: [...new Set([...(r.license_editor_ids ?? []), r.license_entered_by])],
    live:
      r.license_live && r.l_matches !== true && r.l_license_type !== null && r.l_license_number !== null
        ? { licenseType: r.l_license_type, licenseNumber: r.l_license_number, expiresAt: iso(r.l_expires_at) }
        : null,
    version: r.license_version,
  };
}
