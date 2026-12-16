// /v1/me/payout-info — operationId getPayoutInfo, putPayoutInfo, deletePayoutInfo; /v1/trips/{tripId}/members/
// {memberId}/payout-info — getMemberPayoutInfo (LED-04). Kimlik, hız sınırı (`read`, `write`, `payout-view`), CSRF ve
// kapalı gövde şeması platform kapılarında; kurallar Payouts'ta. Yanıtlar kişiye özeldir ve saklanmaz.
import { Controller, Delete, Get, HttpCode, Param, Put, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { Payouts } from './payouts.js';

const PRIVATE = 'private, no-store';

@Controller()
export class PayoutsController {
  constructor(private readonly payouts: Payouts) {}

  @Get('v1/me/payout-info')
  @AllowedQuery()
  async mine(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['PayoutInfo']> {
    const out = await this.payouts.mine(req.principal);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Put('v1/me/payout-info')
  @AllowedQuery()
  async save(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['PayoutInfo']> {
    const out = await this.payouts.save(req.principal, req.body as Schemas['PayoutInfoInput']);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Delete('v1/me/payout-info')
  @HttpCode(204)
  @AllowedQuery()
  async remove(@Req() req: Request): Promise<void> {
    await this.payouts.remove(req.principal);
  }

  @Get('v1/trips/:tripId/members/:memberId/payout-info')
  @AllowedQuery()
  async ofMember(
    @Param('tripId') tripId: string,
    @Param('memberId') memberId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['MemberPayoutInfo']> {
    const out = await this.payouts.ofMember(req.principal, tripId, memberId);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }
}
