// /v1/radar/searches — operationId createRadarSearch, getRadarSearch, getRadarReach, getSurprisePlan, getRadarPlan
// (RAD-01…04, RAD-07, RAD-10, RAD-12, PLC-05).
// Kimlik (isteğe bağlı), hız sınırı (`radar` / anonim `radar-anon`), CSRF ve gövde şeması platform kapılarında;
// iş kuralları RadarSearches'te. Yanıt kişiye özeldir: `private, no-store`.
import { Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { RadarSearches } from './searches.js';
import { Analytics } from '../../platform/analytics.js';

const MAX_EXCLUDE = 20;

/** `exclude=a,b`: en çok 20 plan kimliği; tekrarlanan parametre ve geçersiz kimlik 422 (INP-01). */
export function parseExclude(raw: unknown): string[] {
  if (raw === undefined) return [];
  const ids = typeof raw === 'string' ? raw.split(',') : [];
  if (ids.length === 0 || ids.length > MAX_EXCLUDE || !ids.every((id) => UUID_V7_PATTERN.test(id))) {
    throw new ProblemException(
      Problems.validationFailed([{ pointer: '#/query/exclude', code: 'format', detail: 'En çok 20 plan kimliği, virgülle ayrılmış.' }]),
    );
  }
  return ids;
}

@Controller('v1/radar/searches')
export class RadarSearchesController {
  constructor(
    private readonly searches: RadarSearches,
    private readonly analytics: Analytics,
  ) {}

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['RadarSearch']> {
    const search = await this.searches.create(req.principal, req.body as Schemas['RadarQuery'], req.requestId);
    this.analytics.track('radar_search_submitted');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Location', `/v1/radar/searches/${search.id}`);
    return search;
  }

  @Get(':searchId')
  @AllowedQuery()
  async get(
    @Param('searchId') searchId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['RadarSearch']> {
    const search = await this.searches.get(req.principal, searchId);
    res.setHeader('Cache-Control', 'private, no-store');
    return search;
  }

  @Get(':searchId/reach')
  @AllowedQuery()
  async reach(
    @Param('searchId') searchId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['RadarReach']> {
    const reach = await this.searches.reach(req.principal, searchId);
    res.setHeader('Cache-Control', 'private, no-store');
    return reach;
  }

  @Get(':searchId/surprise')
  @AllowedQuery('exclude')
  async surprise(
    @Param('searchId') searchId: string,
    @Query() raw: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['SurprisePlan']> {
    const out = await this.searches.surprise(req.principal, searchId, parseExclude(raw.exclude));
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  @Get(':searchId/plans/:planId')
  @AllowedQuery()
  async plan(
    @Param('searchId') searchId: string,
    @Param('planId') planId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['PlanSuggestion']> {
    const plan = await this.searches.getPlan(req.principal, searchId, planId);
    this.analytics.track('plan_viewed');
    res.setHeader('Cache-Control', 'private, no-store');
    return plan;
  }
}
