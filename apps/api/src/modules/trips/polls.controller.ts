// /v1/trips/{tripId}/polls — operationId createPoll, listPolls, updatePoll, addPollOption, putMyVotes (GRP-06).
// Kimlik (kullanıcı ya da plana bağlı misafir), hız sınırı (`write`, `read`, `vote`), CSRF, kapalı gövde şeması ve
// isteğe bağlı Idempotency-Key platform kapılarında; iş kuralları TripPolls'ta. Yanıtlar kişiye özeldir.
import { Controller, Get, HttpCode, Param, Patch, Post, Put, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripPolls } from './polls.js';
import { Analytics } from '../../platform/analytics.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId/polls')
export class TripPollsController {
  constructor(
    private readonly polls: TripPolls,
    private readonly analytics: Analytics,
  ) {}

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['Poll']> {
    const { poll, replayed } = await this.polls.create(req.principal, tripId, req.body as Schemas['PollCreateInput'], req.idempotencyKey);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    res.setHeader('Cache-Control', PRIVATE);
    return poll;
  }

  @Get()
  @AllowedQuery()
  async list(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ items: Schemas['Poll'][] }> {
    const out = await this.polls.list(req.principal, tripId);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Patch(':pollId')
  @HttpCode(200)
  @AllowedQuery()
  async update(
    @Param('tripId') tripId: string,
    @Param('pollId') pollId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['Poll']> {
    const poll = await this.polls.update(req.principal, tripId, pollId, req.body as Schemas['PollPatch']);
    res.setHeader('Cache-Control', PRIVATE);
    return poll;
  }

  @Post(':pollId/options')
  @HttpCode(201)
  @AllowedQuery()
  async addOption(
    @Param('tripId') tripId: string,
    @Param('pollId') pollId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['PollOption']> {
    const { option, replayed } = await this.polls.addOption(req.principal, tripId, pollId, req.body as Schemas['PollOptionInput'], req.idempotencyKey);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    res.setHeader('Cache-Control', PRIVATE);
    return option;
  }

  @Put(':pollId/votes/me')
  @HttpCode(200)
  @AllowedQuery()
  async putMyVotes(
    @Param('tripId') tripId: string,
    @Param('pollId') pollId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['Poll']> {
    const poll = await this.polls.putMyVotes(req.principal, tripId, pollId, req.body as Schemas['VotesInput']);
    this.analytics.track('vote_cast', { tripId, dimension: `poll=${poll.type}` });
    res.setHeader('Cache-Control', PRIVATE);
    return poll;
  }
}
