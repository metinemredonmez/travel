// /admin/v1/freshness-tasks*, /admin/v1/places/{placeId}/photo-review — operationId adminListFreshnessTasks,
// adminGetFreshnessSummary, adminReviewPlacePhotos (A-09; ADM-04; PRD Ek A.6).
//
// Satırlar `catalog.v_freshness` görünümünden hesaplanır (0074): bilgi yenilenince satır kendiliğinden düşer. Fotoğraf
// dışındaki alanların yenilenmesi tesis ekranındaki kendi akışındadır (fiyat gözlemi, belge sorgusu, taslak ve onay).
import { Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type RawBuilder } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { type FieldError, ProblemException } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, likePrefix, limitQuery, pathId, uuidQuery } from '../admin-paging.js';
import { CatalogDrafts, catalogFailure, principal, requestMeta } from './catalog-drafts.js';
import { PLACE_NAME_KEY } from './catalog-reads.js';
import { foldSearch } from './place-document.js';
import { searchQuery } from './places.controller.js';

const FIELDS = ['license', 'price', 'season', 'pet_policy', 'contact', 'photo'] as const;
type Field = (typeof FIELDS)[number];
type State = 'due_soon' | 'overdue';
/** Süresi geçince yayını kendiliğinden etkileyen alanlar: belge (yayından düşme) ve fiyat (gizleme). */
const HARD_RULES: ReadonlySet<Field> = new Set(['license', 'price']);

interface TaskRow {
  place_id: string;
  place_name: string;
  place_status: string;
  region_id: string;
  region_name: string;
  field: Field;
  last_verified_at: Date;
  due_at: Date;
  due_key: string;
  hard_deadline_at: Date | null;
  state: State;
  record_count: number;
  refreshed_in_draft: boolean;
}

const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

@Controller('admin/v1')
export class FreshnessController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get('freshness-tasks')
  @AllowedQuery('field', 'state', 'regionId', 'q', 'cursor', 'limit')
  async list(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const field = enumQuery(raw, 'field', FIELDS, errors);
    const state = enumQuery(raw, 'state', ['due_soon', 'overdue'] as const, errors);
    const regionId = uuidQuery(raw, 'regionId', errors);
    const q = searchQuery(raw, errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);

    const bind = JSON.stringify([field ?? null, state ?? null, regionId ?? null, q ?? null]);
    const conds: RawBuilder<unknown>[] = [state === undefined ? sql`f.state <> 'fresh'` : sql`f.state = ${state}`];
    if (field !== undefined) conds.push(sql`f.field = ${field}`);
    if (regionId !== undefined) conds.push(sql`f.region_id = ${regionId}::uuid`);
    if (q !== undefined) conds.push(sql`${PLACE_NAME_KEY} LIKE ${`%${likePrefix(foldSearch(q))}`}`);
    if (cursor !== undefined) {
      const [at, id, last, extra] = this.cursors.decode('adminListFreshnessTasks', bind, cursor) ?? [];
      if (typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id) || typeof last !== 'string' || extra !== undefined) throw invalidCursor();
      conds.push(sql`(f.due_at, f.place_id, f.field) > (${at}::timestamptz, ${id}::uuid, ${last})`);
    }
    const { rows } = await sql<TaskRow>`
      SELECT f.place_id, coalesce(d.document ->> 'name', p.name) AS place_name, f.place_status, f.region_id, g.name AS region_name, f.field,
             f.last_verified_at, f.due_at, to_char(f.due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS due_key,
             f.hard_deadline_at, f.state, f.record_count, f.refreshed_in_draft
        FROM catalog.v_freshness f
        JOIN catalog.place p ON p.id = f.place_id
        JOIN catalog.v_admin_region g ON g.id = f.region_id
        LEFT JOIN catalog.place_draft d ON d.place_id = f.place_id
       WHERE ${sql.join(conds, sql` AND `)}
       ORDER BY f.due_at, f.place_id, f.field LIMIT ${limit + 1}`.execute(this.db);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode('adminListFreshnessTasks', bind, [last.due_key, last.place_id, last.field]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      items: page.map((r) => ({
        placeId: r.place_id,
        placeName: r.place_name,
        placeStatus: r.place_status,
        regionId: r.region_id,
        regionName: r.region_name,
        field: r.field,
        lastVerifiedAt: r.last_verified_at.toISOString(),
        dueAt: r.due_at.toISOString(),
        hardDeadlineAt: r.hard_deadline_at?.toISOString() ?? null,
        state: r.state,
        hardRule: HARD_RULES.has(r.field),
        recordCount: r.record_count,
        refreshedInDraft: r.refreshed_in_draft,
      })),
      page: { nextCursor, limit },
    };
  }

  @Get('freshness-tasks/summary')
  @AllowedQuery()
  async summary(@Res({ passthrough: true }) res: Response) {
    const { rows } = await sql<{ region_id: string; region_name: string; field: Field; overdue: number; due_soon: number }>`
      SELECT f.region_id, g.name AS region_name, f.field, (count(*) FILTER (WHERE f.state = 'overdue'))::int AS overdue,
             (count(*) FILTER (WHERE f.state = 'due_soon'))::int AS due_soon
        FROM catalog.v_freshness f JOIN catalog.v_admin_region g ON g.id = f.region_id
       WHERE f.state <> 'fresh'
       GROUP BY f.region_id, g.name, f.field ORDER BY g.name, f.region_id, f.field`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      overdue: rows.reduce((sum, r) => sum + r.overdue, 0),
      dueSoon: rows.reduce((sum, r) => sum + r.due_soon, 0),
      items: rows.map((r) => ({ regionId: r.region_id, regionName: r.region_name, field: r.field, overdue: r.overdue, dueSoon: r.due_soon })),
    };
  }

  /** Tesisin bütün temiz fotoğrafları gözden geçirildi sayılır; süre bir yıl uzar. Kişi denetim kaydındadır (LOG-01). */
  @Post('places/:placeId/photo-review')
  @HttpCode(200)
  @AllowedQuery()
  async reviewPhotos(@Req() req: Request, @Param('placeId') rawId: string, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const id = pathId(rawId);
    const m = requestMeta();
    try {
      const { rows } = await this.db.transaction().execute((trx) =>
        sql<{ n: number }>`SELECT catalog.admin_review_photos(${p.sessionId}::uuid, ${id}::uuid, ${m.requestId}, ${m.peerIp}::inet) AS n`.execute(trx),
      );
      res.setHeader('Cache-Control', 'private, no-store');
      return { reviewed: rows[0]?.n ?? 0 };
    } catch (err) {
      const f = catalogFailure(err);
      if (f.kind !== 'problem') throw err;
      if (f.denied) await this.drafts.denied(p, 'catalog.photo.review', { type: 'place', id }, f.init.code);
      throw new ProblemException(f.init);
    }
  }
}
