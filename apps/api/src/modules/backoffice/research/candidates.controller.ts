// /admin/v1/place-candidates* — operationId adminListCandidates, adminGetCandidate, adminRejectCandidate, adminRestoreCandidate
// (A-22 Adaylar; ADM-17).
//
// Aday araştırma ipucudur (İL-11): sitede görünmez, taslağı bir editör kendi doğruladığı kaynakla açar (`POST /places`,
// `candidate`). Ret iletişim bilgisini siler (DAT-05). Yazma 0076 fonksiyonlarıyla, aktör oturumdan (AZ-05).
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql, type RawBuilder } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, likePrefix, limitQuery, pathId, uuidQuery } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta } from '../catalog/catalog-drafts.js';
import { FOLD_SQL } from '../catalog/catalog-reads.js';
import { foldSearch } from '../catalog/place-document.js';
import { searchQuery } from '../catalog/places.controller.js';
import { ISO_US, UUID } from '../outbound/outbound-command.js';
import { runCommand } from '../run-command.js';
import { candidateRows, candidateView, type CandidateView, findCandidate, researchFailure } from './research-command.js';

const CONFIDENCE = /^(0|1|0\.\d{1,12}|\d(\.\d{1,12})?e-\d{1,2})$/;

@Controller('admin/v1/place-candidates')
export class CandidatesController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get()
  @AllowedQuery('status', 'regionId', 'category', 'ruleId', 'q', 'sort', 'cursor', 'limit')
  async list(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', ['new', 'duplicate', 'converted', 'rejected'] as const, errors);
    const regionId = uuidQuery(raw, 'regionId', errors);
    const category = enumQuery(raw, 'category', ['accommodation', 'activity', 'food', 'poi'] as const, errors);
    const ruleId = uuidQuery(raw, 'ruleId', errors);
    const q = searchQuery(raw, errors);
    const sort = enumQuery(raw, 'sort', ['newest', 'confidence'] as const, errors) ?? 'newest';
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([status ?? null, regionId ?? null, category ?? null, ruleId ?? null, q ?? null, sort]);
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (status !== undefined) conds.push(sql`c.status = ${status}`);
    if (regionId !== undefined) conds.push(sql`c.region_id = ${regionId}::uuid`);
    if (category !== undefined) conds.push(sql`c.category = ${category}`);
    if (ruleId !== undefined) conds.push(sql`c.rule_id = ${ruleId}::uuid`);
    if (q !== undefined) {
      const like = `%${likePrefix(foldSearch(q))}`;
      conds.push(sql`(${FOLD_SQL(sql`c.name`)} LIKE ${like} OR ${FOLD_SQL(sql`coalesce(c.address, '')`)} LIKE ${like} OR array_to_string(c.codes, ' ') LIKE ${like})`);
    }
    if (cursor !== undefined) {
      const [key, id, extra] = this.cursors.decode('adminListCandidates', bind, cursor) ?? [];
      if (typeof key !== 'string' || typeof id !== 'string' || !UUID.test(id) || extra !== undefined || !(sort === 'newest' ? ISO_US : CONFIDENCE).test(key)) throw invalidCursor();
      conds.push(sort === 'newest' ? sql`(c.created_at, c.id) < (${key}::timestamptz, ${id}::uuid)` : sql`(c.confidence, c.id) < (${key}::real, ${id}::uuid)`);
    }
    const rows = await candidateRows(sql.join(conds, sql` AND `), sort === 'newest' ? sql`c.created_at DESC, c.id DESC` : sql`c.confidence DESC, c.id DESC`, limit + 1, this.db);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor =
      rows.length > limit && last !== undefined ? this.cursors.encode('adminListCandidates', bind, [sort === 'newest' ? last.created_key : last.confidence_key, last.id]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: page.map(candidateView), page: { nextCursor, limit } };
  }

  @Get(':candidateId')
  @AllowedQuery()
  async get(@Param('candidateId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<CandidateView> {
    const found = await findCandidate(pathId(rawId), this.db);
    if (found === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return found;
  }

  @Post(':candidateId/reject')
  @HttpCode(200)
  @AllowedQuery()
  reject(@Req() req: Request, @Param('candidateId') rawId: string, @Body() body: Schemas['CandidateRejectInput'], @Res({ passthrough: true }) res: Response) {
    return this.decide(req, res, pathId(rawId), body.version, 'reject', body.reason);
  }

  @Post(':candidateId/restore')
  @HttpCode(200)
  @AllowedQuery()
  restore(@Req() req: Request, @Param('candidateId') rawId: string, @Body() body: Schemas['CandidateVersionInput'], @Res({ passthrough: true }) res: Response) {
    return this.decide(req, res, pathId(rawId), body.version, 'restore', null);
  }

  private decide(req: Request, res: Response, id: string, version: number, action: 'reject' | 'restore', reason: string | null): Promise<CandidateView> {
    const p = principal(req);
    const m = requestMeta();
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: `research.candidate.${action}`,
        object: { type: 'candidate', id },
        failure: researchFailure,
        current: () => findCandidate(id, this.db),
        work: async (trx) => {
          await sql`SELECT research.admin_decide_candidate(${p.sessionId}::uuid, ${id}::uuid, ${version}::int, ${action}, ${reason}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          const found = await findCandidate(id, trx);
          if (found === null) throw new Error('Aday okunamadı');
          return found;
        },
      },
      res,
    );
  }
}
