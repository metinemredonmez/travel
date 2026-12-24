// /admin/v1/import-sources*, /admin/v1/import-rules*, /admin/v1/import-runs — operationId adminListImportSources,
// adminListImportSourceCodes, adminListImportRules, adminCreateImportRule, adminUpdateImportRule, adminDeleteImportRule,
// adminRunImportRule, adminListImportRuns (A-22 Kurallar ve Çalışmalar; ADM-17).
//
// Kural dış ağa çıkmaz: yüklü kaynağın içinden seçer (0076). Zamanı geleni worker çalıştırır (`candidate-import`).
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql, type RawBuilder } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, limitQuery, pathId, queryError, uuidQuery } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta } from '../catalog/catalog-drafts.js';
import { FOLD_SQL } from '../catalog/catalog-reads.js';
import { versionQuery } from '../catalog/children.controller.js';
import { requiredText } from '../catalog/place-document.js';
import { ISO_US, UUID } from '../outbound/outbound-command.js';
import { type Command, runCommand } from '../run-command.js';
import { oneSpace, researchFailure, wordList } from './research-command.js';

type RuleView = Schemas['ImportRule'];
type RunView = Schemas['ImportRun'];

interface SourceRow {
  code: string;
  name: string;
  license: string;
  license_url: string;
  release: string | null;
  loaded_at: Date | null;
  place_count: number;
}
interface RunRow {
  id: string;
  rule_id: string;
  rule_name: string;
  trigger: RunView['trigger'];
  status: RunView['status'];
  matched: number;
  added: number;
  duplicates: number;
  release: string | null;
  error_code: string | null;
  started_at: Date;
  finished_at: Date;
  started_key: string;
}
interface RuleRow {
  id: string;
  name: string;
  source: string;
  source_name: string;
  region_id: string;
  region_name: string;
  radius_km: number | null;
  category: RuleView['category'];
  codes: string[];
  min_confidence: number;
  require_contact: boolean;
  required_words: string[];
  banned_words: string[];
  max_per_run: number;
  every_hours: number;
  active: boolean;
  next_run_at: Date | null;
  new_count: number;
  candidate_count: number;
  updated_by_name: string;
  updated_at: Date;
  version: number;
  name_key: string;
}

const runView = (r: RunRow): RunView => ({
  id: r.id,
  ruleId: r.rule_id,
  ruleName: r.rule_name,
  trigger: r.trigger,
  status: r.status,
  matched: r.matched,
  added: r.added,
  duplicates: r.duplicates,
  release: r.release,
  errorCode: r.error_code,
  startedAt: r.started_at.toISOString(),
  finishedAt: r.finished_at.toISOString(),
});
const NAME_KEY = FOLD_SQL(sql`i.name`);

@Controller('admin/v1')
export class ImportRulesController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get('import-sources')
  @AllowedQuery()
  async sources(@Res({ passthrough: true }) res: Response) {
    const { rows } = await sql<SourceRow>`SELECT code, name, license, license_url, release, loaded_at, place_count FROM research.source ORDER BY code`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    const items: Schemas['ImportSource'][] = rows.map((r) => ({
      code: r.code,
      name: r.name,
      license: r.license,
      licenseUrl: r.license_url,
      release: r.release,
      loadedAt: r.loaded_at?.toISOString() ?? null,
      placeCount: r.place_count,
    }));
    return { items };
  }

  @Get('import-sources/:sourceCode/codes')
  @AllowedQuery('regionId')
  async codes(@Param('sourceCode') source: string, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const regionId = uuidQuery(raw, 'regionId', errors);
    if (regionId === undefined && errors.length === 0) errors.push(queryError('regionId', 'required', 'Zorunlu.'));
    if (errors.length > 0) throw fail(errors);
    if (!/^[a-z][a-z0-9_]{1,29}$/.test(source)) throw new ProblemException(Problems.notFound());
    const { rows } = await sql<Schemas['ImportSourceCode']>`SELECT code, places FROM research.source_codes(${source}, ${regionId}::uuid)`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: rows };
  }

  @Get('import-rules')
  @AllowedQuery('cursor', 'limit')
  async rules(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    let after = sql`TRUE`;
    if (cursor !== undefined) {
      const [key, id, extra] = this.cursors.decode('adminListImportRules', '', cursor) ?? [];
      if (typeof key !== 'string' || typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      after = sql`(${NAME_KEY}, i.id) > (${key}, ${id}::uuid)`;
    }
    const { items, last, more } = await this.ruleRows(after, limit, this.db);
    const nextCursor = more && last !== undefined ? this.cursors.encode('adminListImportRules', '', [last.name_key, last.id]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items, page: { nextCursor, limit } };
  }

  @Post('import-rules')
  @HttpCode(201)
  @AllowedQuery()
  create(@Req() req: Request, @Body() body: Schemas['ImportRuleInput'], @Res({ passthrough: true }) res: Response): Promise<RuleView> {
    const p = principal(req);
    const document = ruleDocument(body);
    const m = requestMeta();
    return this.run(req, res, 'create', null, async (trx) => {
      const r = await sql<{ id: string }>`SELECT research.admin_save_rule(${p.sessionId}::uuid, NULL, NULL, ${JSON.stringify(document)}::jsonb, ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
      return this.required(r.rows[0]?.id ?? '', trx);
    });
  }

  @Patch('import-rules/:ruleId')
  @AllowedQuery()
  update(@Req() req: Request, @Param('ruleId') rawId: string, @Body() body: Schemas['ImportRulePatch'], @Res({ passthrough: true }) res: Response): Promise<RuleView> {
    const p = principal(req);
    const id = pathId(rawId);
    const { version, ...fields } = body;
    const document = ruleDocument(fields);
    const m = requestMeta();
    return this.run(req, res, 'update', id, async (trx) => {
      await sql`SELECT research.admin_save_rule(${p.sessionId}::uuid, ${id}::uuid, ${version}::int, ${JSON.stringify(document)}::jsonb, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
      return this.required(id, trx);
    });
  }

  @Delete('import-rules/:ruleId')
  @HttpCode(204)
  @AllowedQuery('version')
  async remove(@Req() req: Request, @Param('ruleId') rawId: string, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<void> {
    const p = principal(req);
    const id = pathId(rawId);
    const version = versionQuery(raw);
    const m = requestMeta();
    await this.run(req, res, 'delete', id, async (trx) => {
      await sql`SELECT research.admin_delete_rule(${p.sessionId}::uuid, ${id}::uuid, ${version}::int, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
    });
  }

  @Post('import-rules/:ruleId/run')
  @HttpCode(200)
  @AllowedQuery()
  runNow(@Req() req: Request, @Param('ruleId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<RunView> {
    const p = principal(req);
    const id = pathId(rawId);
    const m = requestMeta();
    return this.run(req, res, 'run', id, async (trx) => {
      const r = await sql<{ id: string }>`SELECT research.admin_run_rule(${p.sessionId}::uuid, ${id}::uuid, ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
      const [row] = await this.runRows(sql`u.id = ${r.rows[0]?.id ?? null}::uuid`, 1, trx);
      if (row === undefined) throw new Error('Çalışma okunamadı');
      return runView(row);
    });
  }

  @Get('import-runs')
  @AllowedQuery('ruleId', 'status', 'cursor', 'limit')
  async runs(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const ruleId = uuidQuery(raw, 'ruleId', errors);
    const status = enumQuery(raw, 'status', ['ok', 'nochange', 'no_source', 'failed'] as const, errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([ruleId ?? null, status ?? null]);
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (ruleId !== undefined) conds.push(sql`u.rule_id = ${ruleId}::uuid`);
    if (status !== undefined) conds.push(sql`u.status = ${status}`);
    if (cursor !== undefined) {
      const [at, id, extra] = this.cursors.decode('adminListImportRuns', bind, cursor) ?? [];
      if (typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      conds.push(sql`(u.started_at, u.id) < (${at}::timestamptz, ${id}::uuid)`);
    }
    const rows = await this.runRows(sql.join(conds, sql` AND `), limit + 1, this.db);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode('adminListImportRuns', bind, [last.started_key, last.id]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: page.map(runView), page: { nextCursor, limit } };
  }

  private run<T>(req: Request, res: Response, action: 'create' | 'update' | 'delete' | 'run', id: string | null, work: Command<T>['work']): Promise<T> {
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: principal(req),
        action: `research.rule.${action}`,
        object: { type: 'import_rule', ...(id === null ? {} : { id }) },
        failure: researchFailure,
        current: async () => (id === null ? null : ((await this.ruleRows(sql`i.id = ${id}::uuid`, 1, this.db)).items[0] ?? null)),
        work,
      },
      res,
    );
  }

  private async runRows(where: RawBuilder<unknown>, limit: number, db: Db): Promise<RunRow[]> {
    const { rows } = await sql<RunRow>`
      SELECT u.id, u.rule_id, i.name AS rule_name, u.trigger, u.status, u.matched, u.added, u.duplicates, u.release, u.error_code, u.started_at, u.finished_at,
             to_char(u.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_key
        FROM research.import_run u JOIN research.import_rule i ON i.id = u.rule_id
       WHERE ${where} ORDER BY u.started_at DESC, u.id DESC LIMIT ${limit}`.execute(db);
    return rows;
  }

  private async ruleRows(where: RawBuilder<unknown>, limit: number, db: Db): Promise<{ items: RuleView[]; last: RuleRow | undefined; more: boolean }> {
    const { rows } = await sql<RuleRow>`
      SELECT i.id, i.name, i.source, s.name AS source_name, i.region_id, g.name AS region_name, i.radius_km, i.category, i.codes,
             round(i.min_confidence::numeric, 2)::float8 AS min_confidence, i.require_contact, i.required_words, i.banned_words, i.max_per_run, i.every_hours,
             i.active, i.next_run_at, n.new_count, n.candidate_count, a.display_name AS updated_by_name, i.updated_at, i.version, ${NAME_KEY} AS name_key
        FROM research.import_rule i
        JOIN research.source s ON s.code = i.source
        JOIN catalog.v_admin_region g ON g.id = i.region_id
        JOIN identity.admin_user a ON a.id = i.updated_by_admin_id
        CROSS JOIN LATERAL (SELECT count(*)::integer AS candidate_count, (count(*) FILTER (WHERE c.status = 'new'))::integer AS new_count
                              FROM research.v_candidate c WHERE c.rule_id = i.id) n
       WHERE ${where} ORDER BY ${NAME_KEY}, i.id LIMIT ${limit + 1}`.execute(db);
    const page = rows.slice(0, limit);
    const ids = page.map((r) => r.id);
    const runs = ids.length === 0 ? [] : await this.runRows(sql`u.id IN (SELECT DISTINCT ON (x.rule_id) x.id FROM research.import_run x WHERE x.rule_id = ANY(${ids}::uuid[]) ORDER BY x.rule_id, x.started_at DESC, x.id DESC)`, ids.length, db);
    const lastRun = new Map(runs.map((r) => [r.rule_id, runView(r)]));
    const items = page.map((r): RuleView => ({
      id: r.id,
      name: r.name,
      source: r.source,
      sourceName: r.source_name,
      regionId: r.region_id,
      regionName: r.region_name,
      radiusKm: r.radius_km,
      category: r.category,
      codes: r.codes,
      minConfidence: r.min_confidence,
      requireContact: r.require_contact,
      requiredWords: r.required_words,
      bannedWords: r.banned_words,
      maxPerRun: r.max_per_run,
      everyHours: r.every_hours,
      active: r.active,
      nextRunAt: r.next_run_at?.toISOString() ?? null,
      lastRun: lastRun.get(r.id) ?? null,
      newCount: r.new_count,
      candidateCount: r.candidate_count,
      updatedByName: r.updated_by_name,
      updatedAt: r.updated_at.toISOString(),
      version: r.version,
    }));
    return { items, last: page.at(-1), more: rows.length > limit };
  }

  private async required(id: string, db: Db): Promise<RuleView> {
    const [rule] = (await this.ruleRows(sql`i.id = ${id}::uuid`, 1, db)).items;
    if (rule === undefined) throw new Error('Kural okunamadı');
    return rule;
  }
}

/** Gövde → 0076'nın kural belgesi: metinler temizlenir, güven iki basamağa yuvarlanır. Gönderilmeyen alan yazılmaz. */
export function ruleDocument(body: Partial<Schemas['ImportRuleInput']>): Partial<Schemas['ImportRuleInput']> {
  const errors: FieldError[] = [];
  const document = { ...body };
  if (body.name !== undefined) document.name = oneSpace(requiredText(body.name, '/name', 'Kural adı', 2, 80, errors));
  if (body.requiredWords !== undefined) document.requiredWords = wordList(body.requiredWords, '/requiredWords', errors);
  if (body.bannedWords !== undefined) document.bannedWords = wordList(body.bannedWords, '/bannedWords', errors);
  if (body.minConfidence !== undefined) document.minConfidence = Math.round(body.minConfidence * 100) / 100;
  if (errors.length > 0) throw fail(errors);
  return document;
}
