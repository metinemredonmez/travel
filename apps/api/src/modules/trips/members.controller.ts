// /v1/trips/{tripId}/members — operationId listMembers, putMyRsvp (GRP-04, GRP-05 AC2).
// Kimlik, hız sınırı (`read`/`write`), CSRF ve kapalı gövde şeması platform kapılarında; üyelik, rol, durum ve
// projeksiyon TripMembers'ta. Yanıt kişiye özeldir: `private, no-store`.
import { Controller, Get, HttpCode, Param, Put, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripMembers } from './members.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId/members')
export class TripMembersController {
  constructor(private readonly members: TripMembers) {}

  @Get()
  @AllowedQuery()
  async list(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ items: Schemas['TripMember'][] }> {
    const out = await this.members.list(req.principal, tripId);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Put('me/rsvp')
  @HttpCode(200)
  @AllowedQuery()
  async rsvp(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['TripMember']> {
    const member = await this.members.putMyRsvp(req.principal, tripId, req.body as Schemas['RsvpInput']);
    res.setHeader('Cache-Control', PRIVATE);
    return member;
  }
}
