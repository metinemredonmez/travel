// /v1/radar/searches — operationId createRadarSearch, getRadarSearch, getRadarPlan (RAD-01…04, RAD-07, PLC-05).
// Kimlik (isteğe bağlı), hız sınırı (`radar` / anonim `radar-anon`), CSRF ve gövde şeması platform kapılarında;
// iş kuralları RadarSearches'te. Yanıt kişiye özeldir: `private, no-store`.
import { Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { RadarSearches } from './searches.js';
import { Analytics } from '../../platform/analytics.js';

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
