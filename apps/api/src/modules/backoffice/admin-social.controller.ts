// /admin/v1/auth/social/* , /admin/v1/auth/apple/callback ve /admin/v1/me/identities/* — operationId adminSocialStart,
// adminGoogleCallback, adminAppleFinish, adminAppleCallback, adminUnlinkIdentity (ADM-16 Faz B; 43-openapi-admin.yaml).
// Kimlik, rol, Origin/CSRF (Apple dönüşünde yok: `x-cross-site-callback`), gövde şeması ve hız sınıfı admin platform
// kapılarında spec'ten uygulanır; burada yalnız akış.
import {
  type ArgumentsHost,
  Catch,
  Controller,
  Delete,
  type ExceptionFilter,
  HttpCode,
  Inject,
  Logger,
  Param,
  Post,
  Req,
  Res,
  UseFilters,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminPrincipal } from '../../platform/admin-access.js';
import type { AdminConfig } from '../../platform/config.js';
import { errorLogFields } from '../../platform/problem.filter.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { ADMIN_CONFIG } from '../../platform/tokens.js';
import type { AdminPasswordLoginResult } from './admin-password.js';
import { type AppleFinishInput, AdminSocialLogin, type GoogleCallbackInput, SOCIAL_PROVIDERS, type SocialLoginProvider, type SocialStartResult } from './admin-social.js';

function providerParam(value: string): SocialLoginProvider {
  if (!(SOCIAL_PROVIDERS as readonly string[]).includes(value)) throw new ProblemException(Problems.notFound());
  return value as SocialLoginProvider;
}

function principal(req: Request): AdminPrincipal {
  const p = req.admin ?? null;
  if (p === null) throw new ProblemException(Problems.unauthenticated());
  return p;
}

/** Apple dönüşü yalnız 303 verir: kapılardaki (hız sınırı dahil) ya da servisteki her hata `#hata`'ya yönlenir. */
function redirect(res: Response, location: string): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.status(303).setHeader('Location', location);
  res.end();
}

@Catch()
export class AppleCallbackFilter implements ExceptionFilter {
  private readonly logger = new Logger('AppleCallback');

  constructor(@Inject(ADMIN_CONFIG) private readonly config: AdminConfig) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (!(exception instanceof ProblemException)) this.logger.error({ event: 'apple_callback.error', ...errorLogFields(exception) });
    if (res.headersSent) return;
    redirect(res, `${this.config.publicOrigin}/giris/apple#hata`);
  }
}

@Controller('admin/v1')
export class AdminSocialController {
  constructor(private readonly social: AdminSocialLogin) {}

  @Post('auth/social/:provider/start')
  @HttpCode(200)
  @AllowedQuery()
  async start(@Param('provider') provider: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<SocialStartResult> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.social.start(providerParam(provider), req, res);
  }

  @Post('auth/social/google/callback')
  @HttpCode(200)
  @AllowedQuery()
  async googleCallback(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AdminPasswordLoginResult> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.social.googleCallback(req.body as GoogleCallbackInput, req, res);
  }

  @Post('auth/social/apple/finish')
  @HttpCode(200)
  @AllowedQuery()
  async appleFinish(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AdminPasswordLoginResult> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.social.appleFinish(req.body as AppleFinishInput, req, res);
  }

  /** Apple'ın `form_post` dönüşü (siteler arası POST). Gövde ve JSON yanıt yok; yalnız 303. */
  @Post('auth/apple/callback')
  @UseFilters(AppleCallbackFilter)
  @AllowedQuery()
  async appleCallback(@Req() req: Request, @Res() res: Response): Promise<void> {
    redirect(res, await this.social.appleCallback(req, res));
  }

  /** Kişi kendi bağlı Google ya da Apple kimliğini kaldırır (yeniden doğrulama kapıda). */
  @Delete('me/identities/:provider')
  @HttpCode(204)
  @AllowedQuery()
  async unlink(@Param('provider') provider: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'private, no-store');
    await this.social.unlink(providerParam(provider), principal(req));
  }
}
