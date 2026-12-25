// /v1/auth/* — operationId: requestOtp, verifyOtp, verifyOtpLink, loginWithPassword, startOidc, completeOidc, refreshSession, logout (43-openapi.yaml).
// Gövde şeması, kimlik gereksinimi, Origin/CSRF ve hız sınırı platform guard'larında spec'ten uygulanır.
import { Controller, Header, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { GuestSessions } from './guest-sessions.js';
import { MobileSessions } from './mobile-sessions.js';
import { OidcLogin } from './oidc.js';
import { OtpLogin } from './otp.js';
import { Passwords } from './passwords.js';
import { Sessions } from './sessions.js';

@Controller('v1/auth')
export class AuthController {
  constructor(
    private readonly otp: OtpLogin,
    private readonly oidc: OidcLogin,
    private readonly sessions: Sessions,
    private readonly guests: GuestSessions,
    private readonly mobile: MobileSessions,
    private readonly passwords: Passwords,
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

  /** D2-01: e-postadaki tek kullanımlık giriş bağlantısı (web sayfası yalnız tıklamayla gönderir). */
  @Post('otp/link')
  @HttpCode(200)
  @AllowedQuery()
  async verifyOtpLink(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['AuthResult']> {
    return this.otp.verifyLink(req.body as Schemas['OtpLinkInput'], req, res);
  }

  /** G-69: e-posta ve şifreyle giriş; yalnız web oturumu (passwords.ts). */
  @Post('password/login')
  @HttpCode(200)
  @AllowedQuery()
  @Header('Cache-Control', 'private, no-store')
  async loginWithPassword(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['AuthResult']> {
    return this.passwords.login(req.body as Schemas['PasswordLoginInput'], req, res);
  }

  @Post('oidc/:provider/start')
  @HttpCode(201)
  @AllowedQuery()
  @Header('Cache-Control', 'private, no-store')
  async startOidc(
    @Param('provider') provider: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['OidcStartResult']> {
    return this.oidc.start(provider, req.body as Schemas['OidcStartInput'], req, res);
  }

  @Post('oidc/:provider/callback')
  @HttpCode(200)
  @AllowedQuery()
  @Header('Cache-Control', 'private, no-store')
  async completeOidc(
    @Param('provider') provider: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['AuthResult']> {
    return this.oidc.complete(provider, req.body as Schemas['OidcCallbackInput'], req, res);
  }

  /** Mobil token çifti yenileme (SES-05; mobile-sessions.ts). Kimlik gövdedeki refresh token'dır. */
  @Post('refresh')
  @HttpCode(200)
  @AllowedQuery()
  @Header('Cache-Control', 'private, no-store')
  async refreshSession(@Req() req: Request): Promise<Schemas['TokenPair']> {
    return this.mobile.refresh((req.body as Schemas['RefreshInput']).refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  @AllowedQuery()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const p = req.principal;
    const body = req.body as Schemas['LogoutInput'] | undefined;
    // Misafir çıkışı (43 logout): misafir oturumu iptal edilir, üyelik kalır.
    if (p.kind === 'guest') {
      if (body?.scope === 'all') await this.guests.revokeAllForMember(p.memberId, 'logout');
      else await this.guests.revoke(p.sessionId, 'logout');
      this.guests.clearCookies(res);
      return;
    }
    // AccessGuard oturumu zorunlu kılar; burada tür daraltması için tekrar bakılır.
    if (p.kind !== 'user') return;
    // SES-04: `all` web oturumlarını ve mobil aileleri birlikte kapatır. Mobil çıkışta çerez yoktur.
    if (body?.scope === 'all') {
      await this.sessions.revokeAllForUser(p.userId);
      await this.mobile.revokeAllForUser(p.userId, 'logout');
    } else if (p.bearer === true) {
      await this.mobile.revoke(p.sessionId, 'logout', undefined, p.userId);
    } else {
      await this.sessions.revoke(p.sessionId);
    }
    if (p.bearer === true) return;
    // Aynı tarayıcıda geçerli misafir oturumu varsa (hesaba yükseltme öncesi) CSRF ona bağlanır; misafir sürer.
    const guest = await this.sessions.resolveGuest(req);
    this.sessions.clearCookies(res, guest.kind === 'guest');
    if (guest.kind === 'guest') this.guests.writeCsrf(res, guest.sessionId);
  }
}
