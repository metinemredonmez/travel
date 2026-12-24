// /admin/v1/catalog/options, /admin/v1/places* — operationId adminGetCatalogOptions, adminListPlaces, adminCreatePlace,
// adminGetPlace, adminUpdatePlace, adminSuspendPlace, adminArchivePlace (A-02, A-03; ADM-01, ADM-06 AC2).
//
// Rol, Origin/CSRF, gövde şeması ve hız sınıfı admin kapılarında spec'ten uygulanır (AZ-05). Taslak dışında hiçbir tablo
// doğrudan yazılmaz; oluşturma, yayından kaldırma ve arşiv veritabanı fonksiyonlarıyla (0072), aktör oturumdan.
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type RawBuilder } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import type { UNPUBLISH_REASONS } from '../../../platform/events.js';
import { Outbox } from '../../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, likePrefix, limitQuery, pathId, single, uuidQuery, queryError } from '../admin-paging.js';
import { researchFailure } from '../research/research-command.js';
import { CatalogDrafts, catalogFailure, principal, requestMeta, type Trx } from './catalog-drafts.js';
import { type AdminPlaceView, CatalogReads, FRESHNESS, LICENSE_STATE, PLACE_NAME_KEY, PLACE_UPDATED } from './catalog-reads.js';
import {
  type BookingPolicy,
  bookingPolicy,
  type Category,
  type FieldSource,
  foldSearch,
  givenSources,
  type PetPolicy,
  petPolicy,
  type PlaceDocument,
  placeSlug,
  plainText,
  reconcileSources,
  requiredText,
  sortedTags,
} from './place-document.js';

interface PlaceFields {
  subtype?: string;
  name?: string;
  description?: string | null;
  location?: { lat: number; lon: number };
  districtId?: string;
  tags?: string[];
  petPolicy?: Partial<PetPolicy> | null;
  addressText?: string | null;
  water?: PlaceDocument['water'];
  bookingPolicy?: BookingPolicy | null;
  capacityTotal?: number | null;
  sources?: Record<string, FieldSource>;
}
interface PlaceCreateInput extends PlaceFields {
  regionId: string;
  category: Category;
  subtype: string;
  name: string;
  location: { lat: number; lon: number };
  districtId: string;
  /** Aday tesis (ADM-17): taslak açılınca aday buna bağlanır. */
  candidate?: { id: string; version: number };
}
interface PlacePatch extends PlaceFields {
  version: number;
}
interface SuspendInput {
  reason: 'official_notice' | 'license_issue' | 'user_report' | 'closed' | 'other';
  note?: string;
  reportId?: string;
}
interface ArchiveInput {
  reason: string;
  placeVersion: number;
}

const STATUSES = ['draft', 'in_review', 'published', 'suspended', 'archived'] as const;
const CATEGORIES = ['accommodation', 'activity', 'food', 'poi'] as const;
const LICENSES = ['missing', 'unverified', 'verified', 'expired', 'invalid'] as const;
/** Panelin nedeni → tesisin askı nedeni (41 §3.2) ve olay yükü. */
const SUSPEND_REASON: Record<SuspendInput['reason'], (typeof UNPUBLISH_REASONS)[number]> = {
  official_notice: 'official_notice',
  license_issue: 'license_invalid',
  user_report: 'report',
  closed: 'closed',
  other: 'ops',
};
const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

@Controller('admin/v1')
export class PlacesController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly reads: CatalogReads,
    private readonly drafts: CatalogDrafts,
    private readonly outbox: Outbox,
  ) {}

  @Get('catalog/options')
  @AllowedQuery()
  async options(@Res({ passthrough: true }) res: Response) {
    const [regions, districts, subtypes, tags] = await Promise.all([
      sql<{ id: string; name: string; status: string; lat: number; lon: number }>`
        SELECT id, name, status, lat, lon FROM catalog.v_admin_region ORDER BY name`.execute(this.db),
      sql<{ id: string; name: string; province: string }>`
        SELECT id, district_name AS name, province_name AS province FROM geo.v_district ORDER BY province_name, district_name`.execute(this.db),
      sql<{ category: Category; code: string; label: string }>`
        SELECT category, code, label_tr AS label FROM catalog.subtype WHERE status = 'active' ORDER BY category, label_tr`.execute(this.db),
      sql<{ code: string; label: string }>`SELECT code, label_tr AS label FROM catalog.tag WHERE retired_in IS NULL ORDER BY sort_order, code`.execute(this.db),
    ]);
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      regions: regions.rows.map((r) => ({ id: r.id, name: r.name, active: r.status === 'active', center: { lat: r.lat, lon: r.lon } })),
      districts: districts.rows,
      subtypes: subtypes.rows,
      tags: tags.rows,
    };
  }

  @Get('places')
  @AllowedQuery('status', 'regionId', 'category', 'q', 'freshness', 'license', 'sort', 'cursor', 'limit')
  async list(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', STATUSES, errors);
    const regionId = uuidQuery(raw, 'regionId', errors);
    const category = enumQuery(raw, 'category', CATEGORIES, errors);
    const q = searchQuery(raw, errors);
    const freshness = enumQuery(raw, 'freshness', ['due_soon', 'overdue'] as const, errors);
    const license = enumQuery(raw, 'license', LICENSES, errors);
    const sort = enumQuery(raw, 'sort', ['updated', 'name'] as const, errors) ?? 'updated';
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);

    const bind = JSON.stringify([status ?? null, regionId ?? null, category ?? null, q ?? null, freshness ?? null, license ?? null, sort]);
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (status !== undefined) conds.push(sql`p.status = ${status}`);
    // Arşivlenenler yalnız istenince görünür.
    else conds.push(sql`p.status <> 'archived'`);
    if (regionId !== undefined) conds.push(sql`p.region_id = ${regionId}::uuid`);
    if (category !== undefined) conds.push(sql`p.category = ${category}`);
    if (q !== undefined) conds.push(sql`${PLACE_NAME_KEY} LIKE ${`%${likePrefix(foldSearch(q))}`}`);
    if (freshness !== undefined) conds.push(sql`${FRESHNESS} = ${freshness}`);
    if (license !== undefined) conds.push(sql`p.category = 'accommodation' AND ${LICENSE_STATE} = ${license}`);
    if (cursor !== undefined) {
      const [key, id, extra] = this.cursors.decode('adminListPlaces', bind, cursor) ?? [];
      if (typeof key !== 'string' || typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      if (sort === 'updated' && !ISO_US.test(key)) throw invalidCursor();
      conds.push(sort === 'name' ? sql`(${PLACE_NAME_KEY}, p.id) > (${key}, ${id}::uuid)` : sql`(${PLACE_UPDATED}, p.id) < (${key}::timestamptz, ${id}::uuid)`);
    }
    const order = sort === 'name' ? sql`${PLACE_NAME_KEY} ASC, p.id ASC` : sql`${PLACE_UPDATED} DESC, p.id DESC`;
    const rows = await this.reads.placeRows(sql.join(conds, sql` AND `), order, limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor =
      rows.length > limit && last !== undefined
        ? this.cursors.encode('adminListPlaces', bind, [sort === 'name' ? last.name_key : last.updated_key, last.id])
        : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: await this.reads.placeViews(page), page: { nextCursor, limit } };
  }

  @Post('places')
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Body() body: PlaceCreateInput, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const errors: FieldError[] = [];
    const sources = givenSources(body.sources, errors);
    const empty: PlaceDocument = {
      name: '',
      slug: '',
      subtype: body.subtype,
      districtId: body.districtId,
      description: null,
      addressText: null,
      location: body.location,
      tags: [],
      petPolicy: null,
      capacityTotal: null,
      water: null,
      bookingPolicy: null,
      sources: {},
      units: [],
      experiences: [],
      seasons: [],
      contactChannels: [],
      photos: [],
    };
    const document = applyFields(empty, body, errors);
    document.sources = reconcileSources(null, document, sources);
    if (errors.length > 0) throw fail(errors);
    await this.checkReferences(body.regionId, body.category, document, errors);
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    try {
      const out = await this.drafts.once(req, { method: 'POST', template: '/admin/v1/places', params: {}, body }, async (trx) => {
        document.slug = await this.freeSlug(trx, document.name, null);
        const r = await sql<{ id: string }>`SELECT catalog.admin_create_place(${p.sessionId}::uuid, ${body.regionId}::uuid, ${body.category},
              ${JSON.stringify(document)}::jsonb, ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
        const id = r.rows[0]?.id ?? '';
        if (body.candidate !== undefined) {
          await sql`SELECT research.admin_convert_candidate(${p.sessionId}::uuid, ${body.candidate.id}::uuid, ${body.candidate.version}::int, ${id}::uuid,
                ${m.requestId}, ${m.peerIp}::inet)`.execute(trx).catch((err: unknown) => {
            throw candidateFailure(err);
          });
        }
        return { status: 201, body: await this.view(id, trx), resourceType: 'place', resourceId: id };
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return out.body;
    } catch (err) {
      throw await this.failure(err, req, 'catalog.place.create', null);
    }
  }

  @Get('places/:placeId')
  @AllowedQuery()
  async get(@Param('placeId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<AdminPlaceView> {
    const view = await this.view(pathId(rawId));
    res.setHeader('Cache-Control', 'private, no-store');
    return view;
  }

  @Patch('places/:placeId')
  @AllowedQuery()
  async update(@Req() req: Request, @Param('placeId') rawId: string, @Body() body: PlacePatch, @Res({ passthrough: true }) res: Response): Promise<AdminPlaceView> {
    const p = principal(req);
    const id = pathId(rawId);
    const view = await this.db.transaction().execute(async (trx) => {
      await this.drafts.change(
        p,
        id,
        'catalog.place.update',
        async (draft, errors) => {
          if (draft.version !== body.version) throw new ProblemException(Problems.versionConflict(draft.version, await this.view(id, trx)));
          const before = draft.document;
          const sources = givenSources(body.sources, errors);
          const document = applyFields(before, body, errors);
          document.sources = reconcileSources(before, document, sources);
          if (errors.length === 0) await this.checkReferences(draft.regionId, draft.category, document, errors, trx);
          if (errors.length === 0 && document.name !== before.name && !draft.published) document.slug = await this.freeSlug(trx, document.name, id);
          return { document, result: null };
        },
        trx,
      );
      return this.view(id, trx);
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return view;
  }

  @Post('places/:placeId/suspend')
  @HttpCode(200)
  @AllowedQuery()
  async suspend(@Req() req: Request, @Param('placeId') rawId: string, @Body() body: SuspendInput, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const note = plainText(body.note, '/note', 'Not', 0, 1000, true, errors);
    if (errors.length > 0) throw fail(errors);
    const reason = SUSPEND_REASON[body.reason];
    try {
      const out = await this.drafts.once(
        req,
        { method: 'POST', template: '/admin/v1/places/{placeId}/suspend', params: { placeId: id }, body },
        async (trx) => {
          await this.unpublish(trx, p.sessionId, id, 'suspend', reason, note, 0, body.reportId ?? null);
          return { status: 200, body: await this.view(id, trx), resourceType: 'place', resourceId: id };
        },
      );
      res.setHeader('Cache-Control', 'private, no-store');
      return out.body;
    } catch (err) {
      throw await this.failure(err, req, 'catalog.place.suspend', id);
    }
  }

  @Post('places/:placeId/archive')
  @HttpCode(200)
  @AllowedQuery()
  async archive(@Req() req: Request, @Param('placeId') rawId: string, @Body() body: ArchiveInput, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const reason = requiredText(body.reason, '/reason', 'Gerekçe', 1, 500, errors);
    if (errors.length > 0) throw fail(errors);
    try {
      const view = await this.db.transaction().execute(async (trx) => {
        await this.unpublish(trx, p.sessionId, id, 'archive', reason, null, body.placeVersion, null);
        return this.view(id, trx);
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return view;
    } catch (err) {
      throw await this.failure(err, req, 'catalog.place.archive', id);
    }
  }

  // ---- Ortak ----

  private async unpublish(trx: Trx, session: string, id: string, action: 'suspend' | 'archive', reason: string, note: string | null, version: number, reportId: string | null) {
    const m = requestMeta();
    const r = await sql<{ r: { unpublished: boolean } }>`SELECT catalog.admin_unpublish_place(${session}::uuid, ${id}::uuid, ${action}, ${reason}, ${note},
          ${version}::int, ${reportId}::uuid, ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
    // Yayından düştüyse aynı transaction'da olay: arama, harita, plan ve paylaşım kartı güncellenir (ADM-06 AC2, GRP-08 AC3).
    if (r.rows[0]?.r.unpublished === true) {
      await this.outbox.add(trx, 'place.unpublished', id, {
        placeId: id,
        reason: action === 'archive' ? 'archived' : (reason as (typeof UNPUBLISH_REASONS)[number]),
      });
    }
  }

  private async view(id: string, db: Db = this.db): Promise<AdminPlaceView> {
    const view = await this.reads.place(id, db);
    if (view === null) throw new ProblemException(Problems.notFound());
    return view;
  }

  private async checkReferences(regionId: string, category: Category, doc: PlaceDocument, errors: FieldError[], db: Db = this.db): Promise<void> {
    const r = await sql<{ region: boolean; covers: boolean; district: boolean; subtype: boolean }>`
      SELECT EXISTS (SELECT 1 FROM catalog.v_admin_region WHERE id = ${regionId}::uuid) AS region,
             catalog.region_covers(${regionId}::uuid, ${doc.location.lat}::float8, ${doc.location.lon}::float8) AS covers,
             EXISTS (SELECT 1 FROM geo.v_district WHERE id = ${doc.districtId}::uuid) AS district,
             EXISTS (SELECT 1 FROM catalog.subtype WHERE category = ${category} AND code = ${doc.subtype} AND status = 'active') AS subtype`.execute(db);
    const c = r.rows[0];
    const bad = (pointer: string, detail: string): void => void errors.push({ pointer, code: 'invariant', detail });
    if (c?.region !== true) bad('/regionId', 'Bölge bulunamadı.');
    else if (!c.covers) bad('/location', 'Konum, seçilen bölgenin sınırı içinde olmalıdır.');
    if (c?.district !== true) bad('/districtId', 'İlçe bulunamadı.');
    if (c?.subtype !== true) bad('/subtype', 'Alt tür bu türe ait değil.');
  }

  /** Boştaki adres: ad çakışırsa kısa bir ek alır. Aynı anda açılan ikinci kayıt benzersiz indekste kalır (422). */
  private async freeSlug(trx: Trx, name: string, self: string | null): Promise<string> {
    const base = placeSlug(name);
    const r = await sql<{ slug: string }>`
      SELECT p.slug FROM catalog.place p WHERE p.id IS DISTINCT FROM ${self}::uuid AND (p.slug = ${base} OR p.slug LIKE ${`${base}-%`})
      UNION SELECT d.document ->> 'slug' FROM catalog.place_draft d WHERE d.place_id IS DISTINCT FROM ${self}::uuid
        AND (d.document ->> 'slug' = ${base} OR d.document ->> 'slug' LIKE ${`${base}-%`})`.execute(trx);
    const taken = new Set(r.rows.map((x) => x.slug));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }

  private async failure(err: unknown, req: Request, action: string, id: string | null): Promise<unknown> {
    const f = catalogFailure(err);
    if (f.kind === 'unknown') return err;
    if (f.kind === 'version') {
      const current = id === null ? null : await this.reads.place(id);
      return new ProblemException(current === null ? Problems.notFound() : Problems.versionConflict(current.version, current));
    }
    if (f.denied) await this.drafts.denied(principal(req), action, { type: 'place', ...(id === null ? {} : { id }) }, f.init.code);
    return new ProblemException(f.init);
  }
}

/** Adayın bağlanamaması tesisin hatası gibi görünmesin: taslak geri alınır, neden aday alanında ya da 409'da yazar. */
function candidateFailure(err: unknown): unknown {
  const f = researchFailure(err);
  if (f.kind === 'version') return new ProblemException(Problems.invalidState('Bu aday siz formu doldururken değişti; listeden yeniden açın.'));
  if (f.kind === 'unknown' || f.denied) return err;
  if (f.init.status !== 404) return new ProblemException(f.init);
  return fail([{ pointer: '/candidate/id', code: 'invariant', detail: 'Aday bulunamadı.' }]);
}

/** `q`: 2–60 karakter; aramada Türkçe harf ve büyük-küçük farkı yok. */
export function searchQuery(raw: Record<string, unknown>, errors: FieldError[]): string | undefined {
  const v = single(raw, 'q', errors)?.trim();
  if (v === undefined) return undefined;
  if (v.length < 2 || v.length > 60) {
    errors.push(queryError('q', v.length < 2 ? 'min_length' : 'max_length', 'Arama 2–60 karakter olmalıdır.'));
    return undefined;
  }
  return v;
}

/** Gönderilen alanları belgeye işler; gönderilmeyen alan değişmez (`null` boşaltır). */
function applyFields(before: PlaceDocument, f: PlaceFields, errors: FieldError[]): PlaceDocument {
  const doc: PlaceDocument = { ...before };
  if (f.name !== undefined) doc.name = requiredText(f.name, '/name', 'Ad', 2, 120, errors);
  if (f.subtype !== undefined) doc.subtype = f.subtype;
  if (f.description !== undefined) doc.description = plainText(f.description, '/description', 'Açıklama', 0, 4000, true, errors);
  if (f.addressText !== undefined) doc.addressText = plainText(f.addressText, '/addressText', 'Adres', 0, 200, false, errors);
  if (f.location !== undefined) doc.location = { lat: round6(f.location.lat), lon: round6(f.location.lon) };
  if (f.districtId !== undefined) {
    if (!UUID.test(f.districtId)) errors.push({ pointer: '/districtId', code: 'format', detail: 'Geçerli bir kimlik olmalıdır.' });
    doc.districtId = f.districtId;
  }
  if (f.tags !== undefined) doc.tags = sortedTags(f.tags);
  if (f.petPolicy !== undefined) doc.petPolicy = petPolicy(f.petPolicy, errors);
  if (f.water !== undefined) doc.water = f.water === null ? null : { body: f.water.body, distanceM: f.water.distanceM };
  if (f.bookingPolicy !== undefined) doc.bookingPolicy = bookingPolicy(f.bookingPolicy);
  if (f.capacityTotal !== undefined) doc.capacityTotal = f.capacityTotal;
  return doc;
}

/** Konum altı ondalık basamak (yaklaşık 0,1 m): elle girilen değerde fazlası ölçü değildir. */
function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

