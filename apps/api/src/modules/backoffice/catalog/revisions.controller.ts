// /admin/v1/places/{placeId}/revisions, /admin/v1/revisions* — operationId adminSubmitRevision, adminListRevisions,
// adminGetRevision, adminApproveRevision, adminRejectRevision, adminWithdrawRevision (A-04, A-03; ADM-02).
//
// Dört göz (BUS-01), gönderilen sürümün aynen onaylanması (BUS-02, ADM-02 AC4) ve yayın 0072 fonksiyonlarında. Gönderim
// anında taslak yayın tablolarına deneme amaçlı uygulanır; onayda çıkacak hata gönderene görünür.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type RawBuilder } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { Outbox } from '../../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, limitQuery, pathId, uuidQuery } from '../admin-paging.js';
import { CatalogDrafts, catalogFailure, principal, requestMeta } from './catalog-drafts.js';
import { CatalogReads, type RevisionView } from './catalog-reads.js';
import { blockerErrors, plainText, requiredText } from './place-document.js';

interface SubmitInput {
  kind: 'publish' | 'update' | 'republish';
  note?: string;
  placeVersion: number;
}
interface DecisionInput {
  note?: string;
  revisionVersion: number;
}
interface RejectInput {
  reason: string;
  revisionVersion: number;
}
interface DecisionResult {
  outcome: 'approved' | 'rejected' | 'withdrawn' | 'stale';
  placeId: string;
  regionId: string;
  placeVersion: number;
  published: boolean;
  moved: boolean;
}

const STATUSES = ['pending', 'approved', 'rejected', 'withdrawn', 'stale'] as const;
const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

@Controller('admin/v1')
export class RevisionsController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly reads: CatalogReads,
    private readonly drafts: CatalogDrafts,
    private readonly outbox: Outbox,
  ) {}

  @Post('places/:placeId/revisions')
  @HttpCode(201)
  @AllowedQuery()
  async submit(@Req() req: Request, @Param('placeId') rawId: string, @Body() body: SubmitInput, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const note = plainText(body.note, '/note', 'Not', 0, 500, true, errors);
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    try {
      const out = await this.drafts.once(
        req,
        { method: 'POST', template: '/admin/v1/places/{placeId}/revisions', params: { placeId: id }, body },
        async (trx) => {
          await sql`SELECT catalog.ensure_place_draft(${id}::uuid)`.execute(trx);
          const place = await this.reads.place(id, trx);
          if (place === null) throw new ProblemException(Problems.notFound());
          if (place.version !== body.placeVersion) throw new ProblemException(Problems.versionConflict(place.version, place));
          const missing = place.blockers.filter((b) => b.stage === 'submit');
          if (missing.length > 0) throw new ProblemException(Problems.publishPreconditionsFailed(blockerErrors(missing)));
          // Araya giren taslak değişikliği sürümü artırır; fonksiyon sürümü kilit altında yeniden denetler (BUS-04).
          const r = await sql<{ id: string }>`SELECT catalog.admin_submit_revision(${p.sessionId}::uuid, ${id}::uuid, ${body.kind},
                ${body.placeVersion}::int, ${note}, ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
          const revisionId = r.rows[0]?.id ?? '';
          const view = await this.reads.revision(revisionId, p, trx);
          if (view === null) throw new Error('Revizyon okunamadı');
          return { status: 201, body: view, resourceType: 'revision', resourceId: revisionId };
        },
      );
      res.setHeader('Cache-Control', 'private, no-store');
      return out.body;
    } catch (err) {
      const f = catalogFailure(err);
      if (f.kind === 'unknown') throw err;
      if (f.kind === 'version') {
        const place = await this.reads.place(id);
        throw new ProblemException(place === null ? Problems.notFound() : Problems.versionConflict(place.version, place));
      }
      if (f.denied) await this.drafts.denied(p, 'catalog.revision.submit', { type: 'place', id }, f.init.code);
      throw new ProblemException(f.init);
    }
  }

  @Get('revisions')
  @AllowedQuery('status', 'placeId', 'cursor', 'limit')
  async list(@Req() req: Request, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', STATUSES, errors);
    const placeId = uuidQuery(raw, 'placeId', errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([status ?? null, placeId ?? null]);
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (status !== undefined) conds.push(sql`r.status = ${status}`);
    if (placeId !== undefined) conds.push(sql`r.place_id = ${placeId}::uuid`);
    if (cursor !== undefined) {
      const keys = this.cursors.decode('adminListRevisions', bind, cursor);
      const [at, id] = keys ?? [];
      if (keys?.length !== 2 || typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor();
      conds.push(sql`(r.submitted_at, r.id) < (${at}::timestamptz, ${id}::uuid)`);
    }
    const rows = await this.reads.revisionRows(sql.join(conds, sql` AND `), limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode('adminListRevisions', bind, [last.submitted_key, last.id]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: await this.reads.revisionViews(page, principal(req)), page: { nextCursor, limit } };
  }

  @Get('revisions/:revisionId')
  @AllowedQuery()
  async get(@Req() req: Request, @Param('revisionId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<RevisionView> {
    const view = await this.reads.revision(pathId(rawId), principal(req));
    if (view === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return view;
  }

  @Post('revisions/:revisionId/approve')
  @HttpCode(200)
  @AllowedQuery()
  approve(@Req() req: Request, @Param('revisionId') rawId: string, @Body() body: DecisionInput, @Res({ passthrough: true }) res: Response) {
    return this.decide(req, res, rawId, 'approve', body);
  }

  @Post('revisions/:revisionId/reject')
  @HttpCode(200)
  @AllowedQuery()
  reject(@Req() req: Request, @Param('revisionId') rawId: string, @Body() body: RejectInput, @Res({ passthrough: true }) res: Response) {
    return this.decide(req, res, rawId, 'reject', { note: body.reason, revisionVersion: body.revisionVersion });
  }

  @Post('revisions/:revisionId/withdraw')
  @HttpCode(200)
  @AllowedQuery()
  withdraw(@Req() req: Request, @Param('revisionId') rawId: string, @Body() body: DecisionInput, @Res({ passthrough: true }) res: Response) {
    return this.decide(req, res, rawId, 'withdraw', body);
  }

  private async decide(req: Request, res: Response, rawId: string, action: 'approve' | 'reject' | 'withdraw', body: DecisionInput): Promise<RevisionView> {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const note = action === 'reject' ? requiredText(body.note ?? '', '/reason', 'Gerekçe', 1, 500, errors) : plainText(body.note, '/note', 'Not', 0, 500, true, errors);
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    let result: { outcome: DecisionResult['outcome']; view: RevisionView };
    try {
      result = await this.db.transaction().execute(async (trx) => {
        if (action === 'approve') {
          const before = await this.reads.revision(id, p, trx);
          if (before === null) throw new ProblemException(Problems.notFound());
          // Yetki ve durum kuralı fonksiyonda; burada yalnız yayın koşullarının tam listesi (alan alan) verilir.
          if (before.decision.allowed && before.blockers.length > 0 && before.placeVersion === before.basePlaceVersion) {
            throw new ProblemException(Problems.publishPreconditionsFailed(blockerErrors(before.blockers)));
          }
        }
        const r = await sql<{ r: DecisionResult }>`SELECT catalog.admin_decide_revision(${p.sessionId}::uuid, ${id}::uuid, ${action},
              ${body.revisionVersion}::int, ${note}, ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
        const out = r.rows[0]?.r;
        if (out === undefined) throw new Error('Karar sonucu okunamadı');
        if (out.published) {
          await this.outbox.add(trx, 'place.published', out.placeId, { placeId: out.placeId, regionId: out.regionId, version: out.placeVersion });
        }
        if (out.outcome === 'approved' && out.moved) await this.outbox.add(trx, 'place.location_changed', out.placeId, { placeId: out.placeId });
        const view = await this.reads.revision(id, p, trx);
        if (view === null) throw new Error('Revizyon okunamadı');
        return { outcome: out.outcome, view };
      });
    } catch (err) {
      const f = catalogFailure(err);
      if (f.kind === 'unknown') throw err;
      if (f.kind === 'version') {
        const view = await this.reads.revision(id, p);
        throw new ProblemException(view === null ? Problems.notFound() : Problems.versionConflict(view.version, view));
      }
      if (f.denied) await this.drafts.denied(p, `catalog.revision.${action}`, { type: 'revision', id }, f.init.code);
      throw new ProblemException(f.init);
    }
    // Taslak gönderimden sonra değişmiş: revizyon geçersiz olarak kaydedildi, onay reddedilir (ADM-02 AC4).
    if (result.outcome === 'stale') throw new ProblemException(Problems.versionConflict(result.view.version, result.view));
    res.setHeader('Cache-Control', 'private, no-store');
    return result.view;
  }
}
