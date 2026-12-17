// /v1/trips/{tripId}/cost-estimate — operationId getCostEstimate, putCostAllocation, createCostManualItem,
// updateCostManualItem, deleteCostManualItem (GRP-09). Kimlik (kullanıcı ya da plana bağlı misafir), hız sınırı,
// CSRF, kapalı gövde şeması ve Idempotency-Key platform kapılarında; iş kuralları TripCostEstimates'te. Yanıtlar
// kişiye özeldir.
import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripCostEstimates } from './cost-estimate.js';
import { parseVersionQuery } from './members.js';
import { Analytics } from '../../platform/analytics.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId/cost-estimate')
export class TripCostEstimatesController {
  constructor(
    private readonly costs: TripCostEstimates,
    private readonly analytics: Analytics,
  ) {}

  @Get()
  @AllowedQuery('basis', 'planOptionId')
  async get(
    @Param('tripId') tripId: string,
    @Query() query: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['CostEstimate']> {
    const out = await this.costs.get(req.principal, tripId, { basis: query.basis, planOptionId: query.planOptionId });
    // Okuma: alan olayı yok; yanıttan sonra yazılır, kaybı kabul edilir (41 §12.4).
    this.analytics.track('cost_estimate_viewed', { tripId, dimension: `basis=${query.basis === 'decision' ? 'decision' : 'live'}` });
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Put('allocation')
  @AllowedQuery()
  async putAllocation(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['CostEstimate']> {
    const out = await this.costs.putAllocation(req.principal, tripId, req.body as Schemas['AllocationInput']);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post('manual-items')
  @HttpCode(201)
  @AllowedQuery()
  async create(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['ManualItem']> {
    if (req.idempotencyKey === undefined) throw new ProblemException(Problems.idempotencyKeyMissing());
    const { item, replayed } = await this.costs.createItem(req.principal, tripId, req.body as Schemas['ManualItemInput'], req.idempotencyKey);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    res.setHeader('Cache-Control', PRIVATE);
    return item;
  }

  @Patch('manual-items/:itemId')
  @AllowedQuery()
  async update(
    @Param('tripId') tripId: string,
    @Param('itemId') itemId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['ManualItem']> {
    const out = await this.costs.updateItem(req.principal, tripId, itemId, req.body as Schemas['ManualItemPatch']);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Delete('manual-items/:itemId')
  @HttpCode(204)
  @AllowedQuery('version')
  async remove(
    @Param('tripId') tripId: string,
    @Param('itemId') itemId: string,
    @Query() raw: Record<string, unknown>,
    @Req() req: Request,
  ): Promise<void> {
    await this.costs.deleteItem(req.principal, tripId, itemId, parseVersionQuery(raw));
  }
}
