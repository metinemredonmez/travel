// /admin/v1/reports*, /admin/v1/takedowns/bulk — operationId adminListReports, adminCreateOfficialNotice,
// adminListReportAssignees, adminGetReport, adminUpdateReport, adminBulkTakedown (A-09 Bildirimler; ADM-06; 0078).
//
// Kurallar 0078 fonksiyonlarındadır: rol, sürüm, sonuç ve süre orada denetlenir ve denetim kaydına yazılır (AZ-01, BUS-01,
// LOG-01). Acil kaldırmayı tek kişi yapar ve yeniden doğrulama ister; tesisin yeniden yayını dört göz ister (ADM-06 AC2).
// Bildirenin e-postası, adı ve IP'si hiçbir yanıtta yoktur, yalnız takma ad (DAT-01).
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql, type RawBuilder } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { REPORT_REASONS, type UNPUBLISH_REASONS } from '../../../platform/events.js';
import { Outbox } from '../../../platform/outbox.js';
import { type FieldError, ProblemException, type ProblemInit, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { uuidv7 } from '../../../platform/uuidv7.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, likePrefix, limitQuery, pathId, uuidQuery } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta, type Trx } from '../catalog/catalog-drafts.js';
import { FOLD_SQL } from '../catalog/catalog-reads.js';
import { foldSearch, observedAt, plainText, requiredText } from '../catalog/place-document.js';
import { searchQuery } from '../catalog/places.controller.js';
import { type Failure, type PgError, runCommand } from '../run-command.js';

type View = Schemas['AdminReport'];
type Outcome = Schemas['BulkTakedownResult']['results'][number];

interface ReportRow {
  id: string;
  kind: View['kind'];
  place_id: string;
  place_name: string;
  place_status: View['placeStatus'];
  reason: View['reason'];
  description: string | null;
  reporter_kind: View['reporterKind'];
  reporter_ref: string | null;
  priority: View['priority'];
  status: View['status'];
  received_at: Date;
  sla_due_at: Date;
  sla_state: View['slaState'];
  official_ref: string | null;
  official_evidence_media_id: string | null;
  assigned_admin_id: string | null;
  assigned_name: string | null;
  resolution: View['resolution'];
  resolution_note: string | null;
  resolved_at: Date | null;
  resolved_by_name: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
  other_open_reports: number;
  alerts: View['alerts'];
  takedowns: View['takedowns'];
  queue_rank: number;
  queue_order: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ORDER_KEY = /^-?\d{1,18}$/;
/** Panelin nedeni → tesisin askı nedeni (tek tesis kaldırmadakiyle aynı eşleme). */
const TAKEDOWN_REASON: Record<Schemas['BulkTakedownInput']['reason'], (typeof UNPUBLISH_REASONS)[number]> = {
  official_notice: 'official_notice',
  license_issue: 'license_invalid',
  other: 'ops',
};
const STATE: Record<string, string> = {
  report_closed: 'Bu bildirim sonuçlandı; yeniden açılmaz.',
  report_in_progress: 'Bu bildirimi biri zaten üstlendi.',
};
const FIELD: Record<string, FieldError> = {
  place_unknown: { pointer: '/placeId', code: 'invariant', detail: 'Tesis bulunamadı.' },
  received_range: { pointer: '/receivedAt', code: 'invariant', detail: 'Yazının geldiği an 90 günden eski olamaz.' },
  evidence_not_ready: { pointer: '/attachmentMediaId', code: 'invariant', detail: 'Belge bu tesise yüklenmiş ve taramadan geçmiş bir resmî yazı olmalı.' },
  assignee_unknown: { pointer: '/assigneeAdminId', code: 'invariant', detail: 'Bildirimi yalnız etkin bir moderatör ya da admin üstlenir.' },
  resolution_mismatch: { pointer: '/resolution', code: 'invariant', detail: 'Bu karar için uygun bir sonuç seçin.' },
  resolution_open: { pointer: '/resolution', code: 'invariant', detail: 'Sonuç ve not yalnız bildirim kapatılırken yazılır.' },
  note_required: { pointer: '/resolutionNote', code: 'required', detail: 'Resmî yazıda ve "değişiklik gerekmedi" sonucunda not zorunlu.' },
  place_still_published: { pointer: '/resolution', code: 'invariant', detail: 'Tesis hâlâ yayında. Önce yayından kaldırın.' },
  place_count: { pointer: '/placeIds', code: 'invariant', detail: '1–100 tesis seçin.' },
  report_missing: { pointer: '/reportId', code: 'invariant', detail: 'Bildirim bulunamadı.' },
};

/** 0078 fonksiyonlarının hatası. */
function reportFailure(err: unknown): Failure {
  const e = err as PgError;
  const msg = e.message ?? '';
  const problem = (init: ProblemInit, denied = false): Failure => ({ kind: 'problem', init, denied });
  if (e.code === '42501') {
    if (msg === 'reauth-required') return problem(Problems.adminReauthRequired());
    if (msg === 'not-admin') return problem(Problems.forbidden(), true);
  }
  if (e.code === '55000') {
    if (msg === 'version-conflict') return { kind: 'version' };
    if (msg.startsWith('invalid-state:')) return problem(Problems.invalidState(STATE[msg.slice(14)] ?? 'Bu işlem şu anki durumda yapılamaz.'));
  }
  if (e.code === '22023' && msg.startsWith('precondition:')) {
    const field = FIELD[msg.slice(13)];
    if (field !== undefined) return problem(Problems.validationFailed([field]));
  }
  if (e.code === 'P0002') return problem(Problems.notFound());
  if (e.code === '23505' && e.constraint === 'report_official_uq') return problem(Problems.invalidState('Bu yazı bu tesis için zaten kayıtlı.'));
  return { kind: 'unknown' };
}

const iso = <T extends { at: string }>(items: T[]): T[] => items.map((x) => ({ ...x, at: new Date(x.at).toISOString() }));

const view = (r: ReportRow): View => ({
  id: r.id,
  kind: r.kind,
  placeId: r.place_id,
  placeName: r.place_name,
  placeStatus: r.place_status,
  reason: r.reason,
  description: r.description,
  reporterKind: r.reporter_kind,
  reporterRef: r.reporter_ref,
  priority: r.priority,
  status: r.status,
  receivedAt: r.received_at.toISOString(),
  slaDueAt: r.sla_due_at.toISOString(),
  slaState: r.sla_state,
  assigneeAdminId: r.assigned_admin_id,
  assigneeName: r.assigned_name,
  officialReference: r.official_ref,
  attachmentMediaId: r.official_evidence_media_id,
  resolution: r.resolution,
  resolutionNote: r.resolution_note,
  resolvedAt: r.resolved_at?.toISOString() ?? null,
  resolvedByName: r.resolved_by_name,
  otherOpenReports: r.other_open_reports,
  alerts: iso(r.alerts),
  takedowns: iso(r.takedowns),
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
  version: r.version,
});

@Controller('admin/v1')
export class ReportsController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
    private readonly outbox: Outbox,
  ) {}

  @Get('reports')
  @AllowedQuery('status', 'priority', 'kind', 'closed', 'slaBreached', 'reason', 'placeId', 'assignee', 'q', 'cursor', 'limit')
  async list(@Req() req: Request, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const errors: FieldError[] = [];
    const flag = (name: string) => enumQuery(raw, name, ['true', 'false'] as const, errors);
    const f = {
      status: enumQuery(raw, 'status', ['open', 'in_progress', 'resolved', 'rejected'] as const, errors),
      priority: enumQuery(raw, 'priority', ['p0', 'p1', 'p2'] as const, errors),
      kind: enumQuery(raw, 'kind', ['user_report', 'official_notice'] as const, errors),
      closed: flag('closed'),
      breached: flag('slaBreached'),
      reason: enumQuery(raw, 'reason', REPORT_REASONS, errors),
      placeId: uuidQuery(raw, 'placeId', errors),
      assignee: enumQuery(raw, 'assignee', ['me', 'none'] as const, errors),
      q: searchQuery(raw, errors),
    };
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);

    const bind = JSON.stringify([f.status, f.priority, f.kind, f.closed, f.breached, f.reason, f.placeId, f.assignee, f.q].map((x) => x ?? null).concat(f.assignee === 'me' ? p.adminId : null));
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (f.status !== undefined) conds.push(sql`v.status = ${f.status}`);
    if (f.priority !== undefined) conds.push(sql`v.priority = ${f.priority}`);
    if (f.kind !== undefined) conds.push(sql`v.kind = ${f.kind}`);
    if (f.closed !== undefined) conds.push(f.closed === 'true' ? sql`v.resolved_at IS NOT NULL` : sql`v.resolved_at IS NULL`);
    if (f.breached !== undefined) conds.push(sql`(v.sla_state = 'breached') = ${f.breached === 'true'}`);
    if (f.reason !== undefined) conds.push(sql`v.reason = ${f.reason}`);
    if (f.placeId !== undefined) conds.push(sql`v.place_id = ${f.placeId}::uuid`);
    if (f.assignee === 'me') conds.push(sql`v.assigned_admin_id = ${p.adminId}::uuid`);
    if (f.assignee === 'none') conds.push(sql`v.assigned_admin_id IS NULL`);
    if (f.q !== undefined) {
      const like = `%${likePrefix(foldSearch(f.q))}`;
      conds.push(sql`(${FOLD_SQL(sql`v.place_name`)} LIKE ${like} OR ${FOLD_SQL(sql`coalesce(v.official_ref, '')`)} LIKE ${like})`);
    }
    if (cursor !== undefined) {
      const [rank, order, id, extra] = this.cursors.decode('adminListReports', bind, cursor) ?? [];
      if (typeof rank !== 'number' || typeof order !== 'string' || !ORDER_KEY.test(order) || typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      conds.push(sql`(v.queue_rank, v.queue_order, v.id) > (${rank}::int, ${order}::bigint, ${id}::uuid)`);
    }
    const rows = await this.rows(sql.join(conds, sql` AND `), limit + 1, this.db);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor =
      rows.length > limit && last !== undefined ? this.cursors.encode('adminListReports', bind, [last.queue_rank, String(last.queue_order), last.id]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: page.map(view), page: { nextCursor, limit } };
  }

  @Post('reports')
  @HttpCode(201)
  @AllowedQuery()
  async official(@Req() req: Request, @Body() body: Schemas['OfficialNoticeInput'], @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const errors: FieldError[] = [];
    const reference = requiredText(body.reference, '/reference', 'Yazı numarası', 1, 120, errors);
    const summary = plainText(body.summary, '/summary', 'Özet', 1, 1000, true, errors);
    const receivedAt = observedAt(body.receivedAt, '/receivedAt', errors);
    if (errors.length > 0) throw fail(errors);
    const id = uuidv7();
    const m = requestMeta();
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'catalog.report.official_notice',
        object: { type: 'report' },
        failure: reportFailure,
        transact: (work) => this.once(req, '/admin/v1/reports', body, { status: 201, type: 'report', id }, work),
        work: async (trx) => {
          await sql`SELECT catalog.admin_create_official_notice(${p.sessionId}::uuid, ${id}::uuid, ${body.placeId}::uuid, ${receivedAt}::timestamptz,
                ${reference}, ${summary}, ${body.attachmentMediaId ?? null}::uuid, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return this.byId(id, trx);
        },
      },
      res,
    );
  }

  @Get('reports/assignees')
  @AllowedQuery()
  async assignees(@Res({ passthrough: true }) res: Response) {
    const { rows } = await sql<Schemas['ReportAssignee']>`
      SELECT u.id, u.display_name AS "displayName" FROM identity.admin_user u
       WHERE u.status = 'active' AND EXISTS (SELECT 1 FROM identity.admin_role_assignment x
             WHERE x.admin_user_id = u.id AND x.revoked_at IS NULL AND x.role IN ('moderator', 'admin'))
       ORDER BY u.display_name, u.id LIMIT 200`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: rows };
  }

  @Get('reports/:reportId')
  @AllowedQuery()
  async get(@Param('reportId') rawId: string, @Res({ passthrough: true }) res: Response) {
    const out = await this.byId(pathId(rawId), this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  @Patch('reports/:reportId')
  @AllowedQuery()
  async update(@Req() req: Request, @Param('reportId') rawId: string, @Body() body: Schemas['ReportPatch'], @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const note = plainText(body.resolutionNote, '/resolutionNote', 'Not', 0, 1000, true, errors);
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    const closing = body.status === 'resolved' || body.status === 'rejected';
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: `catalog.report.${closing ? 'close' : body.status === undefined ? 'assign' : 'start'}`,
        object: { type: 'report', id },
        failure: reportFailure,
        current: () => this.byId(id, this.db),
        work: async (trx) => {
          await sql`SELECT catalog.admin_update_report(${p.sessionId}::uuid, ${id}::uuid, ${body.version}::int, ${body.status ?? null}::text,
                ${body.assigneeAdminId !== undefined}, ${body.assigneeAdminId ?? null}::uuid, ${body.resolution ?? null}::text, ${note}::text,
                ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return this.byId(id, trx);
        },
      },
      res,
    );
  }

  @Post('takedowns/bulk')
  @HttpCode(200)
  @AllowedQuery()
  async bulk(@Req() req: Request, @Body() body: Schemas['BulkTakedownInput'], @Res({ passthrough: true }) res: Response): Promise<Schemas['BulkTakedownResult']> {
    const p = principal(req);
    const errors: FieldError[] = [];
    const note = plainText(body.note, '/note', 'Not', 1, 1000, true, errors);
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    const reason = TAKEDOWN_REASON[body.reason];
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'catalog.place.suspend',
        object: { type: 'place' },
        failure: reportFailure,
        transact: (work) => this.once(req, '/admin/v1/takedowns/bulk', body, { status: 200, type: 'takedown', id: uuidv7() }, work),
        work: async (trx) => {
          const { rows } = await sql<{ r: Outcome[] }>`SELECT catalog.admin_bulk_takedown(${p.sessionId}::uuid, ${body.placeIds}::uuid[], ${reason}, ${note},
                ${body.reportId ?? null}::uuid, ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
          const results = rows[0]?.r ?? [];
          // Aynı transaction'da olay: arama, harita, plan ve paylaşım kartı güncellenir (ADM-06 AC2, GRP-08 AC3).
          for (const x of results) {
            if (x.outcome === 'suspended') await this.outbox.add(trx, 'place.unpublished', x.placeId, { placeId: x.placeId, reason });
          }
          return { results };
        },
      },
      res,
    );
  }

  /** Aynı `Idempotency-Key` ile yinelenen istek ilk yanıtı alır (BUS-04). */
  private async once<T>(
    req: Request,
    template: string,
    body: unknown,
    result: { status: number; type: string; id: string },
    work: (trx: Trx) => Promise<T>,
  ): Promise<T> {
    const out = await this.drafts.once(req, { method: 'POST', template, params: {}, body }, async (trx) => ({
      status: result.status,
      body: await work(trx),
      resourceType: result.type,
      resourceId: result.id,
    }));
    return out.body as T;
  }

  private async rows(where: RawBuilder<unknown>, limit: number, db: Db): Promise<ReportRow[]> {
    const { rows } = await sql<ReportRow>`SELECT v.* FROM catalog.v_admin_report v WHERE ${where} ORDER BY v.queue_rank, v.queue_order, v.id LIMIT ${limit}`.execute(db);
    return rows;
  }

  private async byId(id: string, db: Db): Promise<View> {
    const [row] = await this.rows(sql`v.id = ${id}::uuid`, 1, db);
    if (row === undefined) throw new ProblemException(Problems.notFound());
    return view(row);
  }
}
