// Borç bağlantısı uçları (LED-07). Üyelik uçları `/v1/trips/{tripId}/settlement-links`; kimliksiz uçlar
// `/v1/settlement-links/…` (bağlantı yetkidir, token gövdede). Hız sınırı, Origin ve gövde denetimi platform kapılarında.
import { Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { Analytics, type AnalyticsEvent } from '../../platform/analytics.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { SettlementLinks } from './settlement-links.js';
import { keyOf, TRANSFER_EVENTS } from './transfers.controller.js';

const PRIVATE = 'private, no-store';

@Controller()
export class SettlementLinksController {
  constructor(
    private readonly links: SettlementLinks,
    private readonly analytics: Analytics,
  ) {}

  @Get('v1/trips/:tripId/settlement-links')
  @AllowedQuery()
  async list(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ items: Schemas['SettlementLink'][] }> {
    const out = await this.links.list(req.principal, tripId);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post('v1/trips/:tripId/settlement-links')
  @HttpCode(201)
  @AllowedQuery()
  async create(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['SettlementLinkCreated']> {
    const out = await this.links.create(req.principal, tripId, (req.body as Schemas['SettlementLinkInput']).memberId);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Delete('v1/trips/:tripId/settlement-links/:linkId')
  @HttpCode(204)
  @AllowedQuery()
  async revoke(@Param('tripId') tripId: string, @Param('linkId') linkId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.links.revoke(req.principal, tripId, linkId);
    res.setHeader('Cache-Control', PRIVATE);
  }

  @Post('v1/settlement-links/view')
  @HttpCode(200)
  @AllowedQuery()
  async view(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['SettlementLinkView']> {
    const out = await this.links.view((req.body as Schemas['SettlementLinkToken']).token);
    this.publicHeaders(res);
    return out;
  }

  @Post('v1/settlement-links/transfers')
  @HttpCode(201)
  @AllowedQuery()
  async send(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['Transfer']> {
    const { result, replayed, tripId } = await this.links.send(req.body as Schemas['SettlementLinkTransferInput'], keyOf(req));
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    this.analytics.track('transfer_marked_sent', { tripId });
    this.publicHeaders(res);
    return result;
  }

  @Post('v1/settlement-links/transfers/:transferId/action')
  @HttpCode(200)
  @AllowedQuery()
  async act(@Param('transferId') transferId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['Transfer']> {
    const input = req.body as Schemas['SettlementLinkActionInput'];
    const { result, replayed, tripId } = await this.links.act(transferId, input, keyOf(req));
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    const event: AnalyticsEvent | undefined = TRANSFER_EVENTS[input.action];
    if (event !== undefined) this.analytics.track(event, { tripId });
    this.publicHeaders(res);
    return result;
  }

  private publicHeaders(res: Response): void {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }
}
