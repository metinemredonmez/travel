// /v1/trips/{tripId}/members — operationId listMembers, putMyRsvp, putMyConstraints, updateMember, removeMember, proposeMemberMerge,
// acceptMemberMerge, createDeviceLinkCode (GRP-04, GRP-05 AC2, GRP-14). Kimliksiz cihaz bağlama ucu
// (`/v1/trips/{tripId}/device-links`) DeviceLinksController'da.
// Kimlik, hız sınırı (`read`/`write`), CSRF ve kapalı gövde şeması platform kapılarında; üyelik, rol, durum ve
// projeksiyon TripMembers'ta. Yanıt kişiye özeldir: `private, no-store`.
import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { normalizeIp } from '../../platform/request-context.js';
import { GuestSessions } from '../identity/index.js';
import { DeviceLinking } from './device-linking.js';
import { parseVersionQuery, TripMembers } from './members.js';
import { MemberMerges } from './merges.js';
import { Analytics } from '../../platform/analytics.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId/members')
export class TripMembersController {
  constructor(
    private readonly members: TripMembers,
    private readonly guests: GuestSessions,
    private readonly merges: MemberMerges,
    private readonly devices: DeviceLinking,
    private readonly analytics: Analytics,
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
    this.analytics.track('rsvp_set', { tripId, dimension: `rsvp=${member.rsvp}` });
    res.setHeader('Cache-Control', PRIVATE);
    return member;
  }
  @Put('me/constraints')
  @HttpCode(200)
  @AllowedQuery()
  async constraints(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['TripMember']> {
    const member = await this.members.putMyConstraints(req.principal, tripId, req.body as Schemas['ConstraintsInput']);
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

  /** 202 öneri (`organizer_proposal`) ya da 200 birleştirildi (`self_email`): durum koda göre seçilir. */
  @Post('merge')
  @AllowedQuery()
  async propose(@Param('tripId') tripId: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const out = await this.merges.propose(req.principal, tripId, req.body as Schemas['MergeInput'], res);
    res.setHeader('Cache-Control', PRIVATE);
    res.status(out.status).json(out.body);
  }

  @Post('merge-requests/:requestId/accept')
  @HttpCode(200)
  @AllowedQuery()
  async accept(
    @Param('tripId') tripId: string,
    @Param('requestId') requestId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['MergeAcceptResult']> {
    const body = req.body as Schemas['MergeAcceptInput'];
    const out = await this.merges.accept(req.principal, tripId, requestId, body.version, res);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post('me/device-link-codes')
  @HttpCode(201)
  @AllowedQuery()
  async createDeviceLinkCode(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['DeviceLinkCode']> {
    const code = await this.devices.createCode(req.principal, tripId);
    res.setHeader('Cache-Control', PRIVATE);
    return code;
  }
}

/** Kimliksiz uç: diğer cihaz, hedef üyenin cihazında üretilen kodla bağlanır (operationId linkDeviceWithCode). */
@Controller('v1/trips/:tripId/device-links')
export class DeviceLinksController {
  constructor(private readonly devices: DeviceLinking) {}

  @Post()
  @HttpCode(200)
  @AllowedQuery()
  async link(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['DeviceLinkResult']> {
    const body = req.body as Schemas['DeviceLinkInput'];
    const out = await this.devices.link(tripId, body.code, normalizeIp(req.socket.remoteAddress) ?? 'unknown', res);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }
}
