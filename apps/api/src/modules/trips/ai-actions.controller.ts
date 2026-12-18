// /v1/trips/{tripId}/ai-actions — operationId listTripAiActions, approveTripAiAction, undoTripAiAction (BE-A G-02;
// A-09). Kimlik (kullanıcı ya da plana bağlı misafir), hız sınırı, CSRF ve kapalı gövde şeması platform kapılarında;
// iş kuralları TripAiActions'ta. Yanıtlar kişiye özeldir.
import { Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripAiActions } from './ai-actions.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId/ai-actions')
export class TripAiActionsController {
  constructor(private readonly actions: TripAiActions) {}

  @Get()
  @AllowedQuery()
  async list(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['AiActionList']> {
    const out = await this.actions.list(req.principal, tripId);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post(':actionId/approve')
  @HttpCode(200)
  @AllowedQuery()
  async approve(
    @Param('tripId') tripId: string,
    @Param('actionId') actionId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['AiAction']> {
    const { version } = req.body as Schemas['AiActionTransitionInput'];
    const out = await this.actions.approve(req.principal, tripId, actionId, version);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post(':actionId/undo')
  @HttpCode(200)
  @AllowedQuery()
  async undo(
    @Param('tripId') tripId: string,
    @Param('actionId') actionId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['AiAction']> {
    const { version } = req.body as Schemas['AiActionTransitionInput'];
    const out = await this.actions.undo(req.principal, tripId, actionId, version);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }
}
