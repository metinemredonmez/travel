// GET /v1/trips/{tripId}/settlement — operationId getSettlement (LED-02). Kimlik (kullanıcı ya da plana bağlı misafir)
// ve hız sınırı (`read`) platform kapılarında; hesap Settlements'ta. Yanıt kişiye özeldir ve saklanmaz.
import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { Settlements } from './settlement.js';

@Controller('v1/trips/:tripId/settlement')
export class SettlementController {
  constructor(private readonly settlements: Settlements) {}

  @Get()
  @AllowedQuery()
  async get(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['Settlement']> {
    const out = await this.settlements.get(req.principal, tripId);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }
}
