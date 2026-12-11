// GET /v1/me — operationId getMe. Yalnız kullanıcı oturumu (x-identity: kullanıcı).
import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { UserViews } from './users.js';

@Controller('v1/me')
export class MeController {
  constructor(private readonly users: UserViews) {}

  @Get()
  @AllowedQuery()
  async getMe(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['User']> {
    const p = req.principal;
    if (p.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    const user = await this.users.load(p.userId);
    if (!user) throw new ProblemException(Problems.unauthenticated());
    res.setHeader('Cache-Control', 'private, no-store');
    return user;
  }
}
