// POST /v1/me/guest-memberships/claim — operationId claimGuestMembership (ACC-04).
// Kimlik (kullanıcı oturumu), CSRF, hız sınırı (`guest-claim`), kapalı gövde şeması ve Idempotency-Key varlığı platform
// kapılarında; misafir çerezi, bağlama ve oturum yenileme GuestClaims'te. Yanıt kişiye özeldir.
import { Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { GuestClaims } from './guest-claims.js';
import { Analytics } from '../../platform/analytics.js';

@Controller('v1/me/guest-memberships')
export class GuestMembershipsController {
  constructor(
    private readonly claims: GuestClaims,
    private readonly analytics: Analytics,
  ) {}

  @Post('claim')
  @HttpCode(200)
  @AllowedQuery()
  async claim(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['GuestClaimResult']> {
    if (req.idempotencyKey === undefined) throw new ProblemException(Problems.idempotencyKeyMissing());
    const { result, replayed } = await this.claims.claim(
      req.principal,
      req.body as Schemas['GuestClaimInput'],
      req.idempotencyKey,
      req,
      res,
    );
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    this.analytics.track('guest_upgraded', { tripId: result.tripId, dimension: `outcome=${result.outcome}` });
    res.setHeader('Cache-Control', 'private, no-store');
    return result;
  }
}
