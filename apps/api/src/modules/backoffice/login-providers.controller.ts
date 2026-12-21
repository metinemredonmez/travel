// /admin/v1/integrations/login-providers* — operationId adminListLoginProviders, adminUpdateLoginProvider,
// adminDeleteLoginProvider, adminTestSmsProvider (A-16 Entegrasyonlar → Giriş yolları; ADM-16 Faz A; 0067).
//
// Rol (`admin`), Origin/CSRF, yeniden doğrulama (yazmalar), gövde şeması ve hız sınıfı admin kapılarında spec'ten
// uygulanır. Sağlayıcıya özgü alan kuralları ve sırların saklanması login-providers.ts'te.
import { Controller, Delete, Get, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminPrincipal } from '../../platform/admin-access.js';
import { isLoginProvider, type LoginProviderName } from '../../platform/login-providers.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { LoginProviders, type LoginProviderUpdateInput, type LoginProviderView } from './login-providers.js';

function principal(req: Request): AdminPrincipal {
  const p = req.admin ?? null;
  // Kapı bunu zaten reddeder; tip daraltması için (savunma derinliği).
  if (p === null) throw new ProblemException(Problems.unauthenticated());
  return p;
}

/** Tanımsız sağlayıcı adı 404 (yol şablonundaki değer kapıda doğrulanmaz). */
function providerParam(raw: string): LoginProviderName {
  if (!isLoginProvider(raw)) throw new ProblemException(Problems.notFound());
  return raw;
}

@Controller('admin/v1/integrations/login-providers')
export class LoginProvidersController {
  constructor(private readonly providers: LoginProviders) {}

  @Get()
  @AllowedQuery()
  async list(@Res({ passthrough: true }) res: Response): Promise<{ items: LoginProviderView[] }> {
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: await this.providers.list() };
  }

  /** Panelden deneme SMS'i (yalnız çağıranın bağlı numarasına). Rota `:provider` rotalarından önce tanımlı. */
  @Post('sms/test')
  @HttpCode(202)
  @AllowedQuery()
  async testSms(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ to: string }> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.providers.testSms(principal(req), res);
  }

  @Put(':provider')
  @AllowedQuery()
  async update(@Param('provider') raw: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<LoginProviderView> {
    const provider = providerParam(raw);
    res.setHeader('Cache-Control', 'private, no-store');
    return this.providers.update(provider, req.body as LoginProviderUpdateInput, principal(req));
  }

  @Delete(':provider')
  @HttpCode(204)
  @AllowedQuery()
  async remove(@Param('provider') raw: string, @Req() req: Request): Promise<void> {
    await this.providers.remove(providerParam(raw), principal(req));
  }
}
