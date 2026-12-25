// /v1/trips/{tripId}/transfers — operationId createTransfer ("Gönderdim"), confirmTransfer ("Aldım"), disputeTransfer
// ("Almadım"), cancelTransfer (geri al), remarkTransferSent (itirazdan sonra yeniden "Gönderdim") (LED-03).
// Kimlik, hız sınırı (`expense`), CSRF, kapalı gövde şeması ve zorunlu Idempotency-Key platform kapılarında;
// kurallar Transfers'ta. Yanıtlar kişiye özeldir.
import { Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { type TransferAction, Transfers } from './transfers.js';
import { Analytics, type AnalyticsEvent } from '../../platform/analytics.js';

const PRIVATE = 'private, no-store';

export function keyOf(req: Request): string {
  if (req.idempotencyKey === undefined) throw new ProblemException(Problems.idempotencyKeyMissing());
  return req.idempotencyKey;
}

export const TRANSFER_EVENTS: Partial<Record<TransferAction, AnalyticsEvent>> = {
  'mark-sent': 'transfer_marked_sent',
  confirm: 'transfer_confirmed',
  dispute: 'transfer_disputed',
};

@Controller('v1/trips/:tripId/transfers')
export class TransfersController {
  constructor(
    private readonly transfers: Transfers,
    private readonly analytics: Analytics,
  ) {}

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['Transfer']> {
    const { result, replayed } = await this.transfers.create(req.principal, tripId, req.body as Schemas['TransferInput'], keyOf(req));
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    this.analytics.track('transfer_marked_sent', { tripId });
    res.setHeader('Cache-Control', PRIVATE);
    return result;
  }

  @Post(':transferId/confirm')
  @HttpCode(200)
  @AllowedQuery()
  confirm(@Param('tripId') tripId: string, @Param('transferId') transferId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.act(tripId, transferId, 'confirm', req, res);
  }

  @Post(':transferId/dispute')
  @HttpCode(200)
  @AllowedQuery()
  dispute(@Param('tripId') tripId: string, @Param('transferId') transferId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.act(tripId, transferId, 'dispute', req, res);
  }

  @Post(':transferId/cancel')
  @HttpCode(200)
  @AllowedQuery()
  cancel(@Param('tripId') tripId: string, @Param('transferId') transferId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.act(tripId, transferId, 'cancel', req, res);
  }

  @Post(':transferId/mark-sent')
  @HttpCode(200)
  @AllowedQuery()
  markSent(@Param('tripId') tripId: string, @Param('transferId') transferId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.act(tripId, transferId, 'mark-sent', req, res);
  }

  private async act(tripId: string, transferId: string, action: TransferAction, req: Request, res: Response): Promise<Schemas['Transfer']> {
    const { result, replayed } = await this.transfers.act(
      req.principal,
      tripId,
      transferId,
      action,
      req.body as Schemas['TransferActionInput'],
      keyOf(req),
    );
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    const event = TRANSFER_EVENTS[action];
    if (event !== undefined) this.analytics.track(event, { tripId });
    res.setHeader('Cache-Control', PRIVATE);
    return result;
  }
}
