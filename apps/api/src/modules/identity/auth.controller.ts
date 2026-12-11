// /v1/auth/* — operationId: requestOtp, verifyOtp, logout (43-openapi.yaml).
// Gövde şeması, kimlik gereksinimi, Origin/CSRF ve hız sınırı platform guard'larında spec'ten uygulanır.
import { Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { OtpLogin } from './otp.js';
import { Sessions } from './sessions.js';

@Controller('v1/auth')
export class AuthController {
  constructor(
    private readonly otp: OtpLogin,
    private readonly sessions: Sessions,
  ) {}

  @Post('otp/request')
  @HttpCode(202)
  @AllowedQuery()
  async requestOtp(@Req() req: Request): Promise<Schemas['OtpChallenge']> {
    return this.otp.request(req.body as Schemas['OtpRequestInput'], req);
  }

  @Post('otp/verify')
  @HttpCode(200)
  @AllowedQuery()
  async verifyOtp(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['AuthResult']> {
    return this.otp.verify(req.body as Schemas['OtpVerifyInput'], req, res);
  }

  @Post('logout')
  @HttpCode(204)
  @AllowedQuery()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const p = req.principal;
    // AccessGuard oturumu zorunlu kılar; burada tür daraltması için tekrar bakılır.
    if (p.kind !== 'user') return;
    const body = req.body as Schemas['LogoutInput'] | undefined;
    if (body?.scope === 'all') await this.sessions.revokeAllForUser(p.userId);
    else await this.sessions.revoke(p.sessionId);
    this.sessions.clearCookies(res);
  }
}
