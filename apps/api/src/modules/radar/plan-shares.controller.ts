// Plan paylaşımı — operationId createPlanShare, getSharedPlan (PLC-06).
// Oluşturma: kimlik (misafir / kullanıcı), hız sınırı (`write`), CSRF ve isteğe bağlı Idempotency-Key platform
// kapılarında; yanıt token taşır: `private, no-store`. Okuma kimliksizdir (`read`); yanıt kişisel veri taşımaz ve
// kısa süre önbelleğe alınabilir: `public, max-age=60`, paylaşımın kalan ömrü daha kısaysa o kadar ve
// `must-revalidate` (denetim D-06). Token yolun parçasıdır; istek logu yalnız rota şablonunu yazar (LOG-02).
import { Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { PlanShares } from './plan-shares.js';

@Controller('v1/radar/searches/:searchId/plans/:planId/shares')
export class PlanSharesController {
  constructor(private readonly shares: PlanShares) {}

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(
    @Param('searchId') searchId: string,
    @Param('planId') planId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['PlanShare']> {
    const { share, replayed } = await this.shares.create(req.principal, searchId, planId, req.idempotencyKey);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    res.setHeader('Cache-Control', 'private, no-store');
    return share;
  }
}

@Controller('v1/share/plans')
export class SharedPlansController {
  constructor(private readonly shares: PlanShares) {}

  @Get(':shareId')
  @AllowedQuery()
  async get(@Param('shareId') shareId: string, @Res({ passthrough: true }) res: Response): Promise<Schemas['SharedPlan']> {
    const { shared, cacheControl } = await this.shares.get(shareId);
    res.setHeader('Cache-Control', cacheControl);
    return shared;
  }
}
