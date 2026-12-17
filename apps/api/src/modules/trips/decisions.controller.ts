// /v1/trips/{tripId}/decision ve /decisions — operationId lockDecision, listDecisions (GRP-08).
// Kimlik (kullanıcı ya da plana bağlı misafir), hız sınırı (`write`, `read`), CSRF, kapalı gövde şeması ve isteğe bağlı
// Idempotency-Key platform kapılarında; iş kuralları TripDecisions'ta. Yanıtlar kişiye özeldir.
import { Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripDecisions } from './decisions.js';
import { Analytics } from '../../platform/analytics.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId')
export class TripDecisionsController {
  constructor(
    private readonly decisions: TripDecisions,
    private readonly analytics: Analytics,
  ) {}

  @Post('decision')
  @HttpCode(201)
  @AllowedQuery()
  async lock(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['DecisionResult']> {
    const { result, replayed } = await this.decisions.lock(req.principal, tripId, req.body as Schemas['DecisionInput'], req.idempotencyKey);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    this.analytics.track('trip_decided', { tripId });
    res.setHeader('Cache-Control', PRIVATE);
    return result;
  }

  @Get('decisions')
  @AllowedQuery()
  async list(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ items: Schemas['TripDecision'][] }> {
    const out = await this.decisions.list(req.principal, tripId);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }
}
