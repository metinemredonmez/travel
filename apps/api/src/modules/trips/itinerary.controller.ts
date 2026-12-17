// /v1/trips/{tripId}/itinerary-items — operationId listItineraryItems, createItineraryItem, updateItineraryItem,
// deleteItineraryItem (GRP-10). Kimlik (kullanıcı ya da plana bağlı misafir), hız sınırı, CSRF, kapalı gövde şeması ve
// isteğe bağlı Idempotency-Key platform kapılarında; iş kuralları TripItinerary'de. Yanıtlar kişiye özeldir.
import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripItinerary } from './itinerary.js';
import { parseVersionQuery } from './members.js';
import { Analytics } from '../../platform/analytics.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId/itinerary-items')
export class TripItineraryController {
  constructor(
    private readonly itinerary: TripItinerary,
    private readonly analytics: Analytics,
  ) {}

  @Get()
  @AllowedQuery()
  async list(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ items: Schemas['ItineraryItem'][] }> {
    const out = await this.itinerary.list(req.principal, tripId);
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
  ): Promise<{ items: Schemas['ItineraryItem'][] }> {
    const { result, replayed } = await this.itinerary.create(req.principal, tripId, req.body as Schemas['ItineraryCreateInput'], req.idempotencyKey);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    this.analytics.track('itinerary_item_added', { tripId });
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
  ): Promise<Schemas['ItineraryItem']> {
    const out = await this.itinerary.update(req.principal, tripId, itemId, req.body as Schemas['ItineraryPatch']);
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
    await this.itinerary.remove(req.principal, tripId, itemId, parseVersionQuery(raw));
  }
}
