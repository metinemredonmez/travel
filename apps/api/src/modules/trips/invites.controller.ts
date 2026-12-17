// Davet linki uçları (GRP-02, GRP-03): operationId createInvite, listInvites, revokeInvite, previewInvite, joinInvite.
// Kimlik, hız sınırı (`write`/`read`/`invite-preview`), CSRF, kapalı gövde şeması ve Idempotency-Key varlığı
// platform kapılarında; üyelik, rol, durum, sınır ve token kuralları TripInvites'ta. Yanıtlar kişiye özeldir.
import { Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { normalizeIp } from '../../platform/request-context.js';
import { TripInvites } from './invites.js';
import { TripJoins } from './join.js';
import { Analytics } from '../../platform/analytics.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId/invites')
export class TripInvitesController {
  constructor(
    private readonly invites: TripInvites,
    private readonly analytics: Analytics,
  ) {}

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['TripInviteCreated']> {
    if (req.idempotencyKey === undefined) throw new ProblemException(Problems.idempotencyKeyMissing());
    const { invite, replayed } = await this.invites.create(
      req.principal,
      tripId,
      req.body as Schemas['InviteCreateInput'],
      req.idempotencyKey,
    );
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    this.analytics.track('invite_link_created', { tripId });
    res.setHeader('Cache-Control', PRIVATE);
    return invite;
  }

  @Get()
  @AllowedQuery()
  async list(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ items: Schemas['TripInvite'][] }> {
    const out = await this.invites.list(req.principal, tripId);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Delete(':inviteId')
  @HttpCode(204)
  @AllowedQuery()
  async revoke(@Param('tripId') tripId: string, @Param('inviteId') inviteId: string, @Req() req: Request): Promise<void> {
    await this.invites.revoke(req.principal, tripId, inviteId);
  }
}

@Controller('v1/invites')
export class InvitesController {
  constructor(
    private readonly invites: TripInvites,
    private readonly joins: TripJoins,
    private readonly analytics: Analytics,
  ) {}

  /** Token yolun parçasıdır; istek logu yalnız rota şablonunu yazar (LOG-02). */
  @Get(':token')
  @AllowedQuery()
  async preview(
    @Param('token') token: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['InvitePreview']> {
    const preview = await this.invites.preview(req.principal, token);
    this.analytics.track('invite_opened');
    res.setHeader('Cache-Control', PRIVATE);
    return preview;
  }

  /** Token yolun parçasıdır; istek logu yalnız rota şablonunu yazar (LOG-02). Misafirde çerez yanıtta kurulur. */
  @Post(':token/join')
  @HttpCode(201)
  @AllowedQuery()
  async join(
    @Param('token') token: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['JoinResult']> {
    if (req.idempotencyKey === undefined) throw new ProblemException(Problems.idempotencyKeyMissing());
    // NET-02/03: istemcinin X-Forwarded-For'u kullanılmaz; güvenilir vekil zinciri tanımlanana kadar soket ucu.
    const ip = normalizeIp(req.socket.remoteAddress) ?? 'unknown';
    const { result, replayed } = await this.joins.join(
      req.principal,
      token,
      req.body as Schemas['JoinInput'],
      req.idempotencyKey,
      ip,
      res,
    );
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    // Zaten üye olan için katılım sayılmaz. Misafir katılımında aktör isteğin başındaki anonim kimliktir: yalnız sayaç.
    if (!result.alreadyMember) this.analytics.track('trip_joined', { tripId: result.tripId, dimension: `as=${result.sessionType}` });
    res.setHeader('Cache-Control', PRIVATE);
    return result;
  }
}
