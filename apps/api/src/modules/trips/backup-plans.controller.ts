// GET /v1/trips/{tripId}/backup-plan ve POST /v1/trips/{tripId}/backup-poll — operationId getBackupPlan, openBackupPoll (GRP-15).
// Kimlik, hız sınırı, CSRF ve kapalı gövde şeması platform kapılarında; iş kuralları TripBackupPlans'ta. Yanıtlar kişiye özeldir.
import { Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripBackupPlans } from './backup-plans.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId')
export class TripBackupPlansController {
  constructor(private readonly backups: TripBackupPlans) {}

  @Get('backup-plan')
  @AllowedQuery()
  async get(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['BackupPlan']> {
    const out = await this.backups.get(req.principal, tripId);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post('backup-poll')
  @HttpCode(201)
  @AllowedQuery()
  async open(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['BackupPollResult']> {
    const out = await this.backups.open(req.principal, tripId, req.body as Schemas['BackupPollInput']);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }
}
