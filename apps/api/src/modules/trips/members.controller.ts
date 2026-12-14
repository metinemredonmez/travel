// /v1/trips/{tripId}/members — operationId listMembers, putMyRsvp, updateMember, removeMember (GRP-04, GRP-05 AC2,
// GRP-14).
// Kimlik, hız sınırı (`read`/`write`), CSRF ve kapalı gövde şeması platform kapılarında; üyelik, rol, durum ve
// projeksiyon TripMembers'ta. Yanıt kişiye özeldir: `private, no-store`.
import { Controller, Delete, Get, HttpCode, Param, Patch, Put, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { GuestSessions } from '../identity/index.js';
import { parseVersionQuery, TripMembers } from './members.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId/members')
export class TripMembersController {
  constructor(
    private readonly members: TripMembers,
    private readonly guests: GuestSessions,
  ) {}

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

  @Patch(':memberId')
  @AllowedQuery()
  async update(
    @Param('tripId') tripId: string,
    @Param('memberId') memberId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['TripMember']> {
    const member = await this.members.update(req.principal, tripId, memberId, req.body as Schemas['MemberPatch']);
    res.setHeader('Cache-Control', PRIVATE);
    return member;
  }

  @Delete(':memberId')
  @HttpCode(204)
  @AllowedQuery('version')
  async remove(
    @Param('tripId') tripId: string,
    @Param('memberId') memberId: string,
    @Query() raw: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { selfGuestLeft } = await this.members.remove(req.principal, tripId, memberId, parseVersionQuery(raw));
    // Misafir plandan ayrıldıysa bu tarayıcıdaki misafir çerezi de silinir; oturum zaten kapandı.
    if (selfGuestLeft) this.guests.clearSessionCookie(res);
  }
}
