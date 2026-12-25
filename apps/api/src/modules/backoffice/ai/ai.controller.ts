// /admin/v1/ai/* — operationId adminGetAiStatus, adminCloseAiBreaker, adminGetAiBudget, adminPutAiBudget, adminListAiPrices,
// adminCreateAiPrice, adminGetAiUsage, adminListAiCalls (A-15 AI yönetimi; ADM-11, PRD AI-03 AC3–AC4; 0081).
//
// - Panel süreci AI servisine bağlanmaz ve anahtarını taşımaz: durum, api'nin yazdığı satırdan okunur (KEY-01, ARC-05).
// - Defter kişisiz görünümden okunur (`v_admin_ai_call`); kullanıcı metni ve model yanıtı hiçbir yerde saklanmaz (API-02, LOG-02).
// - Bütçe `ai.budget` ayarıdır: değer api'nin okurken kullandığı kuralla denetlenir (INP-01); sürüm ve geçmiş 0079'dan. Yazan
//   fonksiyonlar aktörü oturumdan çözer, yeniden doğrulama ister ve denetim kaydı yazar (AZ-05, SES-03, LOG-01).
import { Body, Controller, Get, HttpCode, Inject, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql, type RawBuilder } from 'kysely';
import { AI_PURPOSES, BREAKER } from '../../../platform/ai-status.js';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { isDay } from '../../../platform/text.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { AI_BUDGET_CLOSED, parseSetting, SETTING_DEFAULTS } from '../../../platform/runtime-settings.js';
import { DATABASE } from '../../../platform/tokens.js';
import { uuidv7 } from '../../../platform/uuidv7.js';
import { ADMIN_CURSORS, cursorQuery, dayRangeQuery, enumQuery, fail, invalidCursor, limitQuery, patternQuery, reasonText } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta, type Trx } from '../catalog/catalog-drafts.js';
import { type Command, commandFailure, runCommand } from '../run-command.js';
import { aiServiceFacts } from './ai-status.js';

type Price = Schemas['AiPrice'];
type Call = Schemas['AiCall'];
type Outcome = Schemas['AiUsage']['outcomes'][number];

interface BreakerRow {
  open: boolean;
  epoch: number;
  opened_at: Date | null;
  sample_count: number | null;
  rejected_count: number | null;
  closed_at: Date | null;
  closed_name: string | null;
  close_reason: string | null;
}
interface PriceRow {
  id: string;
  provider: string;
  model_id: string;
  model_version: string | null;
  input_micros_per_mtok: string;
  output_micros_per_mtok: string;
  cache_read_micros_per_mtok: string | null;
  cache_write_micros_per_mtok: string | null;
  region_multiplier: string;
  source_url: string;
  verified_at: Date;
  valid_from: Date;
  valid_to: Date | null;
  reason: string | null;
  created_by_admin_id: string | null;
  created_name: string | null;
}
interface CallRow {
  id: string;
  created_at: string;
  purpose: Call['purpose'];
  status: Call['status'];
  code: string | null;
  actor_kind: Call['actorKind'];
  provider: string;
  model_id: string;
  prompt_version: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  llm_calls: number | null;
  latency_ms: number | null;
  reserved_cost_micros: string;
  cost_micros: string;
  settled_at: Date | null;
}
interface DayRow {
  date: string;
  purpose: Call['purpose'];
  calls: number;
  succeeded: number;
  rejected: number;
  failed: number;
  denied: number;
  input_tokens: string;
  output_tokens: string;
  cost_micros: string;
}

const STATUSES = ['reserved', 'ok', 'error', 'timeout', 'rejected_output', 'budget_denied', 'unknown'] as const;
const CODE = /^[a-z0-9_]{1,60}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const MAX_DAYS = 92;
/** Fiyatın kaynakta görüldüğü gün en çok bu kadar eski olabilir (Varsayım). */
const MAX_PRICE_AGE_DAYS = 30;
const DAY_MS = 24 * 3_600_000;
const REASON = { pointer: '/reason', label: 'Gerekçe', min: 10 };
const TODAY = sql`(now() AT TIME ZONE 'Europe/Istanbul')::date`;

/** pg bigint metin döner; tutarlar güvenli tam sayı aralığındadır (en çok 10.000 USD = 10^10 mikro). */
const micros = (v: string): number => Number(v);

const breakerView = (r: BreakerRow): Schemas['AiBreaker'] => ({
  open: r.open,
  epoch: r.epoch,
  minSamples: BREAKER.minSamples,
  maxRejectRate: BREAKER.maxRejectRate,
  openedAt: r.opened_at?.toISOString() ?? null,
  sampleCount: r.sample_count,
  rejectedCount: r.rejected_count,
  closedAt: r.closed_at?.toISOString() ?? null,
  closedByName: r.closed_name,
  closeReason: r.close_reason,
});
const priceView = (r: PriceRow): Price => ({
  id: r.id,
  provider: r.provider,
  model: r.model_id,
  modelVersion: r.model_version,
  inputMicrosPerMtok: micros(r.input_micros_per_mtok),
  outputMicrosPerMtok: micros(r.output_micros_per_mtok),
  cacheReadMicrosPerMtok: r.cache_read_micros_per_mtok === null ? null : micros(r.cache_read_micros_per_mtok),
  cacheWriteMicrosPerMtok: r.cache_write_micros_per_mtok === null ? null : micros(r.cache_write_micros_per_mtok),
  regionMultiplier: Number(r.region_multiplier),
  currency: 'USD',
  sourceUrl: r.source_url,
  verifiedAt: r.verified_at.toISOString(),
  validFrom: r.valid_from.toISOString(),
  validTo: r.valid_to?.toISOString() ?? null,
  reason: r.reason,
  createdBy: r.created_by_admin_id,
  createdByName: r.created_name,
});
const callView = (r: CallRow): Call => ({
  id: r.id,
  createdAt: r.created_at,
  purpose: r.purpose,
  status: r.status,
  code: r.code,
  actorKind: r.actor_kind,
  provider: r.provider,
  model: r.model_id,
  promptVersion: r.prompt_version,
  inputTokens: r.input_tokens,
  outputTokens: r.output_tokens,
  cacheReadTokens: r.cache_read_tokens,
  cacheWriteTokens: r.cache_write_tokens,
  llmCalls: r.llm_calls,
  latencyMs: r.latency_ms,
  reservedCostMicros: micros(r.reserved_cost_micros),
  costMicros: micros(r.cost_micros),
  settledAt: r.settled_at?.toISOString() ?? null,
});

/** İstanbul gün aralığı (iki uç dahil) defterin bölüm anahtarına çevrilir: yalnız gereken bölümler okunur. */
const inRange = (from: string, to: string): RawBuilder<unknown> => sql`
  c.created_at >= (${from}::date::timestamp AT TIME ZONE 'Europe/Istanbul') AND c.created_at < ((${to}::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul')`;

/** Şemanın söyleyemediği fiyat kuralları (INP-01): kaynak adresi, doğrulama günü ve bölge katsayısının ondalığı. */
export function priceErrors(b: Pick<Schemas['AiPriceInput'], 'sourceUrl' | 'verifiedOn' | 'regionMultiplier'>, today: string): FieldError[] {
  const errors: FieldError[] = [];
  const url = URL.canParse(b.sourceUrl) ? new URL(b.sourceUrl) : null;
  if (url === null || url.protocol !== 'https:' || url.username !== '' || url.password !== '' || !url.hostname.includes('.') || /\s/.test(b.sourceUrl)) {
    errors.push({ pointer: '/sourceUrl', code: 'format', detail: 'Fiyatın görüldüğü https adresi yazılmalıdır; kullanıcı adı ve parola içeremez.' });
  }
  if (!isDay(b.verifiedOn)) {
    errors.push({ pointer: '/verifiedOn', code: 'format', detail: 'Takvimde olan bir gün yazılmalıdır.' });
    return errors;
  }
  const age = (Date.parse(today) - Date.parse(b.verifiedOn)) / DAY_MS;
  if (age < 0) errors.push({ pointer: '/verifiedOn', code: 'max', detail: 'Gelecekteki bir gün yazılamaz.' });
  else if (!(age <= MAX_PRICE_AGE_DAYS)) errors.push({ pointer: '/verifiedOn', code: 'min', detail: `Fiyat en çok ${MAX_PRICE_AGE_DAYS} gün önce doğrulanmış olabilir; kaynağa yeniden bakın.` });
  if (Math.abs(b.regionMultiplier * 1000 - Math.round(b.regionMultiplier * 1000)) > 1e-6) {
    errors.push({ pointer: '/regionMultiplier', code: 'pattern', detail: 'En çok üç ondalık yazılabilir.' });
  }
  return errors;
}

@Controller('admin/v1/ai')
export class AiController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get('status')
  @AllowedQuery()
  async status(@Res({ passthrough: true }) res: Response): Promise<Schemas['AiStatus']> {
    const now = new Date();
    const [ai, breaker] = await Promise.all([aiServiceFacts(this.db, now), this.breaker(this.db)]);
    const priced = await sql`SELECT 1 FROM assistant.model_price WHERE model_id = ${ai.expectedModel} AND valid_to IS NULL AND valid_from <= now()`.execute(this.db);
    const r = ai.report;
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      generatedAt: now.toISOString(),
      service: { state: ai.state, errorCode: ai.errorCode, checkedAt: ai.checkedAt?.toISOString() ?? null, lastReportAt: ai.lastReportAt?.toISOString() ?? null },
      model: { connected: r?.llm.configured ?? null, reported: r?.llm.model ?? null, expected: ai.expectedModel, priced: priced.rows.length > 0 },
      reference: r?.reference ?? null,
      promptVersions: r?.promptVersions ?? null,
      termsVersion: r?.termsVersion ?? null,
      evaluation: r?.evaluation == null ? null : evaluationView(r.evaluation, r.promptVersions),
      breaker,
    };
  }

  @Post('narration-breaker/close')
  @HttpCode(200)
  @AllowedQuery()
  closeBreaker(@Req() req: Request, @Body() body: Schemas['AiBreakerCloseInput'], @Res({ passthrough: true }) res: Response): Promise<Schemas['AiBreaker']> {
    const reason = reasonText(body.reason, REASON);
    return this.command(
      req,
      {
        action: 'assistant.narration_breaker.close',
        object: { type: 'ai_breaker' },
        failure: (err) => commandFailure(err, { state: { breaker_closed: 'Devre kesici zaten kapalı.' } }),
        current: async () => {
          const b = await this.breaker(this.db);
          return { version: b.epoch, ...b };
        },
        work: async (trx, session, m) => {
          await sql`SELECT assistant.admin_close_breaker(${session}::uuid, ${body.expectedEpoch}::int, ${reason}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return this.breaker(trx);
        },
      },
      res,
    );
  }

  @Get('budget')
  @AllowedQuery()
  async budget(@Res({ passthrough: true }) res: Response): Promise<Schemas['AiBudget']> {
    const out = await this.readBudget(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  @Put('budget')
  @AllowedQuery()
  putBudget(@Req() req: Request, @Body() body: Schemas['AiBudgetInput'], @Res({ passthrough: true }) res: Response): Promise<Schemas['AiBudget']> {
    const parsed = parseSetting('ai.budget', body.limits);
    if (!parsed.ok) throw fail(parsed.errors.map((e) => ({ ...e, pointer: e.pointer.replace(/^\/value/, '/limits') })));
    const reason = reasonText(body.reason, REASON);
    return this.command(
      req,
      {
        action: 'platform.setting.update',
        object: { type: 'setting' },
        failure: (err) => commandFailure(err, { field: { unchanged: { pointer: '/limits', code: 'invariant', detail: 'Sınırlar zaten böyle.' } } }),
        current: () => this.readBudget(this.db),
        work: async (trx, session, m) => {
          await sql`SELECT platform.admin_set_config(${session}::uuid, 'setting', 'ai.budget', ${JSON.stringify(parsed.value)}::jsonb, ${reason}, ${body.version}::int,
                ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return this.readBudget(trx);
        },
      },
      res,
    );
  }

  @Get('prices')
  @AllowedQuery()
  async prices(@Res({ passthrough: true }) res: Response): Promise<{ items: Price[] }> {
    const items = await this.readPrices(null, this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items };
  }

  @Post('prices')
  @HttpCode(201)
  @AllowedQuery()
  async addPrice(@Req() req: Request, @Body() body: Schemas['AiPriceInput'], @Res({ passthrough: true }) res: Response): Promise<Price> {
    const { rows } = await sql<{ today: string }>`SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS today`.execute(this.db);
    const errors = priceErrors(body, rows[0]?.today ?? '');
    if (errors.length > 0) throw fail(errors);
    const reason = reasonText(body.reason, REASON);
    const id = uuidv7();
    return this.command(
      req,
      {
        action: 'assistant.model_price.create',
        object: { type: 'ai_model_price' },
        failure: (err) => commandFailure(err, { state: { price_changed: 'Bu modelin fiyatı siz ekrandayken değişti. Listeyi yenileyip yeniden deneyin.' } }),
        work: async (trx, session, m) => {
          await sql`SELECT assistant.admin_add_price(${session}::uuid, ${id}::uuid, ${body.provider}, ${body.model}, ${body.modelVersion}, ${body.inputMicrosPerMtok}::bigint,
                ${body.outputMicrosPerMtok}::bigint, ${body.cacheReadMicrosPerMtok}::bigint, ${body.cacheWriteMicrosPerMtok}::bigint, ${body.regionMultiplier}::numeric,
                ${new URL(body.sourceUrl).href}, ${body.verifiedOn}::date::timestamp AT TIME ZONE 'Europe/Istanbul', ${body.replacesPriceId}::uuid, ${reason},
                ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          const [price] = await this.readPrices(id, trx);
          if (price === undefined) throw new ProblemException(Problems.notFound());
          return price;
        },
      },
      res,
    );
  }

  @Get('usage')
  @AllowedQuery('from', 'to')
  async usage(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<Schemas['AiUsage']> {
    const errors: FieldError[] = [];
    const range = dayRangeQuery(raw, MAX_DAYS, errors);
    if (errors.length > 0 || range === undefined) throw fail(errors);
    const where = inRange(range.from, range.to);
    const [days, latency, outcomes] = await Promise.all([
      sql<DayRow>`
        SELECT to_char(c.created_at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') AS date, c.purpose,
               count(*) FILTER (WHERE c.status <> 'budget_denied')::int AS calls, count(*) FILTER (WHERE c.status = 'ok')::int AS succeeded,
               count(*) FILTER (WHERE c.status = 'rejected_output')::int AS rejected,
               count(*) FILTER (WHERE c.status IN ('error', 'timeout', 'unknown'))::int AS failed,
               count(*) FILTER (WHERE c.status = 'budget_denied')::int AS denied,
               coalesce(sum(c.input_tokens), 0)::text AS input_tokens, coalesce(sum(c.output_tokens), 0)::text AS output_tokens,
               coalesce(sum(c.cost_micros), 0)::text AS cost_micros
          FROM assistant.v_admin_ai_call c WHERE ${where} GROUP BY 1, 2 ORDER BY 1, 2`.execute(this.db),
      sql<{ purpose: Call['purpose']; calls: number; p50: number; p95: number }>`
        SELECT c.purpose, count(*)::int AS calls, round(percentile_cont(0.5) WITHIN GROUP (ORDER BY c.latency_ms))::int AS p50,
               round(percentile_cont(0.95) WITHIN GROUP (ORDER BY c.latency_ms))::int AS p95
          FROM assistant.v_admin_ai_call c WHERE ${where} AND c.latency_ms IS NOT NULL GROUP BY 1 ORDER BY 1`.execute(this.db),
      sql<Outcome>`
        SELECT c.purpose, c.status, c.code, count(*)::int AS calls
          FROM assistant.v_admin_ai_call c WHERE ${where} AND (c.status <> 'ok' OR c.code IS NOT NULL)
         GROUP BY 1, 2, 3 ORDER BY 4 DESC, 1, 2, 3 LIMIT 200`.execute(this.db),
    ]);
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      ...range,
      days: days.rows.map((r) => ({
        date: r.date,
        purpose: r.purpose,
        calls: r.calls,
        succeeded: r.succeeded,
        rejected: r.rejected,
        failed: r.failed,
        denied: r.denied,
        inputTokens: Number(r.input_tokens),
        outputTokens: Number(r.output_tokens),
        costMicros: micros(r.cost_micros),
      })),
      latency: latency.rows.map((r) => ({ purpose: r.purpose, calls: r.calls, p50Ms: r.p50, p95Ms: r.p95 })),
      outcomes: outcomes.rows,
    };
  }

  @Get('calls')
  @AllowedQuery('from', 'to', 'purpose', 'status', 'code', 'cursor', 'limit')
  async calls(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<{ items: Call[]; page: Schemas['PageInfo'] }> {
    const errors: FieldError[] = [];
    const range = dayRangeQuery(raw, MAX_DAYS, errors);
    const purpose = enumQuery(raw, 'purpose', AI_PURPOSES, errors);
    const status = enumQuery(raw, 'status', STATUSES, errors);
    const code = patternQuery(raw, 'code', CODE, errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0 || range === undefined) throw fail(errors);
    const bind = JSON.stringify([range.from, range.to, purpose ?? null, status ?? null, code ?? null]);
    const where: RawBuilder<unknown>[] = [inRange(range.from, range.to)];
    if (purpose !== undefined) where.push(sql`c.purpose = ${purpose}`);
    if (status !== undefined) where.push(sql`c.status = ${status}`);
    if (code !== undefined) where.push(sql`c.code = ${code}`);
    if (cursor !== undefined) {
      const keys = this.cursors.decode('adminListAiCalls', bind, cursor);
      const [at, id] = keys ?? [];
      if (keys?.length !== 2 || typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor();
      where.push(sql`(c.created_at, c.id) < (${at}::timestamptz, ${id}::uuid)`);
    }
    const { rows } = await sql<CallRow>`
      SELECT c.id, c.purpose, c.status, c.code, c.actor_kind, c.provider, c.model_id, c.prompt_version, c.input_tokens, c.output_tokens,
             c.cache_read_tokens, c.cache_write_tokens, c.llm_calls, c.latency_ms, c.reserved_cost_micros, c.cost_micros, c.settled_at, to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
        FROM assistant.v_admin_ai_call c WHERE ${sql.join(where, sql` AND `)}
       ORDER BY c.created_at DESC, c.id DESC LIMIT ${limit + 1}`.execute(this.db);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      items: page.map(callView),
      page: { nextCursor: rows.length > limit && last !== undefined ? this.cursors.encode('adminListAiCalls', bind, [last.created_at, last.id]) : null, limit },
    };
  }

  private command<T>(
    req: Request,
    c: Pick<Command<T>, 'action' | 'object' | 'failure' | 'current'> & { work: (trx: Trx, sessionId: string, m: ReturnType<typeof requestMeta>) => Promise<T> },
    res: Response,
  ): Promise<T> {
    const p = principal(req);
    const m = requestMeta();
    return runCommand({ ...c, db: this.db, drafts: this.drafts, principal: p, work: (trx) => c.work(trx, p.sessionId, m) }, res);
  }

  private async breaker(db: Db | Trx): Promise<Schemas['AiBreaker']> {
    const { rows } = await sql<BreakerRow>`
      SELECT b.open, b.epoch, b.opened_at, b.sample_count, b.rejected_count, b.closed_at, u.display_name AS closed_name, b.close_reason
        FROM assistant.narration_breaker b LEFT JOIN identity.admin_user u ON u.id = b.closed_by_admin_id`.execute(db);
    const row = rows[0];
    if (row === undefined) throw new Error('Devre kesici satırı yok');
    return breakerView(row);
  }

  private async readBudget(db: Db | Trx): Promise<Schemas['AiBudget']> {
    const [setting, spend] = [
      await sql<{ value: unknown; reason: string; version: number; updated_by_admin_id: string | null; updated_name: string | null; updated_at: Date }>`
        SELECT s.value, s.reason, s.version, s.updated_by_admin_id, u.display_name AS updated_name, s.updated_at
          FROM platform.setting s LEFT JOIN identity.admin_user u ON u.id = s.updated_by_admin_id WHERE s.key = 'ai.budget'`.execute(db),
      await sql<{ today: string; day_cost: string; day_reserved: string; pool_cost: string; pool_reserved: string; month_cost: string; month_reserved: string }>`
        SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS today,
               coalesce(sum(s.cost_micros) FILTER (WHERE s.day = ${TODAY}), 0)::text AS day_cost,
               coalesce(sum(s.reserved_micros) FILTER (WHERE s.day = ${TODAY}), 0)::text AS day_reserved,
               coalesce(sum(s.pool_cost_micros) FILTER (WHERE s.day = ${TODAY}), 0)::text AS pool_cost,
               coalesce(sum(s.pool_reserved_micros) FILTER (WHERE s.day = ${TODAY}), 0)::text AS pool_reserved,
               coalesce(sum(s.cost_micros), 0)::text AS month_cost, coalesce(sum(s.reserved_micros), 0)::text AS month_reserved
          FROM assistant.v_admin_ai_spend s WHERE s.day >= date_trunc('month', ${TODAY})::date AND s.day <= ${TODAY}`.execute(db),
    ];
    const s = setting.rows[0];
    const m = spend.rows[0];
    if (s === undefined || m === undefined) throw new Error('AI bütçesi okunamadı');
    const parsed = parseSetting('ai.budget', s.value);
    return {
      limits: parsed.ok ? parsed.value : AI_BUDGET_CLOSED,
      readable: parsed.ok,
      defaults: SETTING_DEFAULTS['ai.budget'],
      version: s.version,
      reason: s.reason,
      updatedBy: s.updated_by_admin_id,
      updatedByName: s.updated_name,
      updatedAt: s.updated_at.toISOString(),
      today: {
        date: m.today,
        costMicros: micros(m.day_cost),
        reservedMicros: micros(m.day_reserved),
        anonymousCostMicros: micros(m.pool_cost),
        anonymousReservedMicros: micros(m.pool_reserved),
      },
      month: { month: m.today.slice(0, 7), costMicros: micros(m.month_cost), reservedMicros: micros(m.month_reserved) },
    };
  }

  private async readPrices(id: string | null, db: Db | Trx): Promise<Price[]> {
    const { rows } = await sql<PriceRow>`
      SELECT p.*, u.display_name AS created_name
        FROM assistant.model_price p LEFT JOIN identity.admin_user u ON u.id = p.created_by_admin_id
       WHERE ${id}::uuid IS NULL OR p.id = ${id}::uuid
       ORDER BY (p.valid_to IS NULL) DESC, p.valid_from DESC, p.id DESC LIMIT 100`.execute(db);
    return rows.map(priceView);
  }
}

function evaluationView(e: NonNullable<Awaited<ReturnType<typeof aiServiceFacts>>['report']>['evaluation'] & object, running: Schemas['AiPromptVersions']): Schemas['AiEvaluation'] {
  const { promptVersions, ...rest } = e;
  return { ...rest, current: AI_PURPOSES.every((p) => promptVersions[p] === running[p]) };
}
