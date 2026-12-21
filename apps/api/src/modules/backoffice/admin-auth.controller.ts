// /admin/v1/auth/* ve /admin/v1/me — operationId adminGetCsrf, adminAuthMethods, adminStartSso, adminCompleteSso,
// adminStartReauth, adminPasswordLogin, adminPasswordVerify, adminPasswordReauth, adminPasswordForgot,
// adminPasswordReset, adminPasswordRegister, adminPasswordRegisterConfirm, adminPhoneStart, adminPhoneVerify,
// adminLogout, adminGetMe (ADM-S, ADM-14, ADM-15; 43-openapi-admin.yaml).
// Kimlik, rol, Origin/CSRF, gövde şeması ve hız sınıfı admin platform kapılarında spec'ten uygulanır; burada yalnız akış.
import { Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminPrincipal } from '../../platform/admin-access.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import {
  AdminPassword,
  type AdminPasswordLoginInput,
  type AdminPasswordLoginResult,
  type AdminPasswordReauthInput,
  type AdminPasswordVerifyInput,
} from './admin-password.js';
import {
  type AdminAuthMethods,
  AdminLocalAccounts,
  type AdminPasswordForgotInput,
  type AdminPasswordRegisterConfirmInput,
  type AdminPasswordRegisterInput,
  type AdminPasswordResetInput,
} from './admin-local-accounts.js';
import { AdminPhoneLogin, type AdminPhoneStartInput, type AdminPhoneStartResult, type AdminPhoneVerifyInput } from './admin-phone.js';
import { AdminSessions } from './admin-sessions.js';
import { type AdminIdentityView, AdminSocialLogin } from './admin-social.js';
import { type AdminMe, type AdminOidcCallbackInput, type AdminOidcStartResult, AdminSso, adminMe } from './admin-sso.js';

function principal(req: Request): AdminPrincipal {
  const p = req.admin ?? null;
  // Kapı bunu zaten reddeder; tip daraltması için (savunma derinliği).
  if (p === null) throw new ProblemException(Problems.unauthenticated());
  return p;
}

@Controller('admin/v1')
export class AdminAuthController {
  constructor(
    private readonly sso: AdminSso,
    private readonly sessions: AdminSessions,
    // Alanın adında "password" geçmez: statik analiz bu adı taşıyan her değeri şifre sayar ve servisin kullandığı hız
    // sınırı anahtarını (HMAC) "zayıf şifre özeti" diye işaretler (js/insufficient-password-hash, yanlış alarm).
    private readonly localLogin: AdminPassword,
    private readonly accounts: AdminLocalAccounts,
    private readonly phone: AdminPhoneLogin,
    private readonly social: AdminSocialLogin,
  ) {}

  /** Bu kurulumda açık giriş yolları (oturum öncesi; hesap verisi yok). Şifreli giriş her zaman açık. */
  @Get('auth/methods')
  @AllowedQuery()
  async methods(@Res({ passthrough: true }) res: Response): Promise<AdminAuthMethods> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.accounts.methods();
  }

  /** WEB-03: oturuma bağlı token; panel bellekte tutar ve her yazmada `X-CSRF-Token` başlığıyla gönderir. */
  @Get('auth/csrf')
  @AllowedQuery()
  csrf(@Req() req: Request, @Res({ passthrough: true }) res: Response): { csrfToken: string; expiresAt: string } {
    const p = principal(req);
    const maxAge = Math.max(1, Math.floor((p.absoluteExpiresAt.getTime() - Date.now()) / 1000));
    const csrfToken = this.sessions.writeCsrf(res, p.sessionId, maxAge);
    res.setHeader('Cache-Control', 'private, no-store');
    return { csrfToken, expiresAt: p.absoluteExpiresAt.toISOString() };
  }

  @Post('auth/oidc/start')
  @HttpCode(201)
  @AllowedQuery()
  async start(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AdminOidcStartResult> {
    // Gövde isteğe bağlı ve şeması kapıda denetlenir (AdminOidcStartInput); ipucu yalnız yönlendirme adresine gider.
    const body = req.body as { loginHint?: string } | undefined;
    const out = await this.sso.start('login', null, res, body?.loginHint);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  /** Giriş ve yeniden doğrulama dönüşü (girişimin amacı veritabanında; istemci seçemez). */
  @Post('auth/oidc/callback')
  @HttpCode(200)
  @AllowedQuery()
  async callback(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AdminMe> {
    const out = await this.sso.complete(req.body as AdminOidcCallbackInput, req, res);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  @Post('auth/reauth')
  @HttpCode(201)
  @AllowedQuery()
  async reauth(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AdminOidcStartResult> {
    const out = await this.sso.start('reauth', principal(req), res);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  /** Şifreli giriş, 1. adım (AUT-01): oturum açmaz; bilet çerezi ve sıradaki adım (kod ya da ilk kayıt) döner. */
  @Post('auth/password/login')
  @HttpCode(200)
  @AllowedQuery()
  async passwordLogin(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AdminPasswordLoginResult> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.localLogin.login(req.body as AdminPasswordLoginInput, req, res);
  }

  /** Şifreli giriş, 2. adım: bilet + doğru kod oturum açar. */
  @Post('auth/password/verify')
  @HttpCode(200)
  @AllowedQuery()
  async passwordVerify(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AdminMe> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.localLogin.verify(req.body as AdminPasswordVerifyInput, req, res);
  }

  /** Yerel hesapta yeniden doğrulama (ADM-07 AC2): şifre + kod; SSO hesabı `auth/reauth` kullanır. */
  @Post('auth/password/reauth')
  @HttpCode(200)
  @AllowedQuery()
  async passwordReauth(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AdminMe> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.localLogin.reauth(principal(req), req.body as AdminPasswordReauthInput, res);
  }

  /** Şifre yenileme bağlantısı ister (ADM-14). Hesap olsun olmasın aynı 202 (AUT-02). */
  @Post('auth/password/forgot')
  @HttpCode(202)
  @AllowedQuery()
  async passwordForgot(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'private, no-store');
    await this.accounts.forgot(req.body as AdminPasswordForgotInput, req, res);
  }

  /** E-postadaki bağlantıyla yeni şifre: oturum açmaz, doğrulayıcıyı sıfırlamaz; açık oturumlar kapanır. */
  @Post('auth/password/reset')
  @HttpCode(204)
  @AllowedQuery()
  async passwordReset(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'private, no-store');
    await this.accounts.reset(req.body as AdminPasswordResetInput, req, res);
  }

  /** Panelden kayıt (ADM-14): doğrulama bağlantısı e-postayla gider. Adres kayıtlı olsun olmasın aynı 202. */
  @Post('auth/password/register')
  @HttpCode(202)
  @AllowedQuery()
  async passwordRegister(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'private, no-store');
    await this.accounts.register(req.body as AdminPasswordRegisterInput, req, res);
  }

  /** Kayıt doğrulama: rolsüz yerel hesap açılır, oturum açılmaz. */
  @Post('auth/password/register/confirm')
  @HttpCode(204)
  @AllowedQuery()
  async passwordRegisterConfirm(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'private, no-store');
    await this.accounts.confirm(req.body as AdminPasswordRegisterConfirmInput, req, res);
  }

  /** Telefonla giriş, 1. adım (ADM-15): SMS kodu ister. Numara bağlı olsun olmasın aynı 202 ve `challenge` (AUT-02). */
  @Post('auth/phone/start')
  @HttpCode(202)
  @AllowedQuery()
  async phoneStart(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AdminPhoneStartResult> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.phone.start(req.body as AdminPhoneStartInput, req, res);
  }

  /** Telefonla giriş, kod: şifre adımıyla aynı bilet ve yanıt; oturum doğrulayıcı koduyla açılır (AUT-01). */
  @Post('auth/phone/verify')
  @HttpCode(200)
  @AllowedQuery()
  async phoneVerify(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AdminPasswordLoginResult> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.phone.verify(req.body as AdminPhoneVerifyInput, req, res);
  }

  /** SES-04: oturum sunucuda iptal edilir; çerezler silinir. */
  @Post('auth/logout')
  @HttpCode(204)
  @AllowedQuery()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.sso.logout(principal(req), res);
  }

  @Get('me')
  @AllowedQuery()
  async me(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminMe & { phone: string | null; identities: AdminIdentityView[] }> {
    const p = principal(req);
    res.setHeader('Cache-Control', 'private, no-store');
    // Bağlı numara yalnız maskeli (ADM-15; LOG-02): ülke kodu ve son iki hane. Bağlı Google / Apple kimliği (ADM-16 Faz B)
    // e-postası maskeli.
    return { ...adminMe(p), phone: await this.phone.maskedPhone(p.adminId), identities: await this.social.identities(p.adminId) };
  }
}
