// /v1/trips/{tripId}/checklist-items — operationId listChecklistItems, createChecklistItem, updateChecklistItem,
// deleteChecklistItem (GRP-11). Kimlik (kullanıcı ya da plana bağlı misafir), hız sınırı, CSRF, kapalı gövde şeması ve
// isteğe bağlı Idempotency-Key platform kapılarında; iş kuralları TripChecklist'te. Yanıtlar kişiye özeldir.
import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripChecklist } from './checklist.js';
import { parseVersionQuery } from './members.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId/checklist-items')
export class TripChecklistController {
  constructor(private readonly checklist: TripChecklist) {}

  @Get()
  @AllowedQuery()
  async list(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ items: Schemas['ChecklistItem'][] }> {
    const out = await this.checklist.list(req.principal, tripId);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ items: Schemas['ChecklistItem'][] }> {
    const { result, replayed } = await this.checklist.create(req.principal, tripId, req.body as Schemas['ChecklistCreateInput'], req.idempotencyKey);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    res.setHeader('Cache-Control', PRIVATE);
    return result;
  }

  @Patch(':itemId')
  @AllowedQuery()
  async update(
    @Param('tripId') tripId: string,
    @Param('itemId') itemId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['ChecklistItem']> {
    const out = await this.checklist.update(req.principal, tripId, itemId, req.body as Schemas['ChecklistPatch']);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Delete(':itemId')
  @HttpCode(204)
  @AllowedQuery('version')
  async remove(
    @Param('tripId') tripId: string,
    @Param('itemId') itemId: string,
    @Query() raw: Record<string, unknown>,
    @Req() req: Request,
  ): Promise<void> {
    await this.checklist.remove(req.principal, tripId, itemId, parseVersionQuery(raw));
  }
}
