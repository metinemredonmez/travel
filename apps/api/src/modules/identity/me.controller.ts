// /v1/me — operationId getMe, updateMe, deleteMe, restoreMe, putConsents, putMyPassword, deleteMyPassword, requestDataExport, getDataExport. Yalnız kullanıcı oturumu (x-identity: kullanıcı).
import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { requireRecentAuth } from '../../platform/access.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { AccountDeletion } from './account-deletion.js';
import { ConsentPreferences } from './consents.js';
import { DataExports } from './data-export.js';
import { GuestSessions } from './guest-sessions.js';
import { Passwords } from './passwords.js';
import { ProfileUpdates } from './profile.js';
import { Sessions } from './sessions.js';
import { UserViews } from './users.js';

@Controller('v1/me')
export class MeController {
  constructor(
    private readonly users: UserViews,
    private readonly deletion: AccountDeletion,
    private readonly sessions: Sessions,
    private readonly guests: GuestSessions,
    private readonly consents: ConsentPreferences,
    private readonly exports: DataExports,
    private readonly profiles: ProfileUpdates,
    private readonly passwords: Passwords,
  ) {}

  /** ACC-07: 24 saat geçerli dışa aktarma kaydı; bağlantı `getDataExport` ile. Son 10 dakikada giriş gerekir. */
  @Post('export')
  @HttpCode(202)
  @AllowedQuery()
  async requestDataExport(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['ExportJob']> {
    const out = await this.exports.request(req.principal);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  @Get('exports/:exportId')
  @AllowedQuery()
  async getDataExport(@Param('exportId') exportId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['ExportJob']> {
    const out = await this.exports.get(req.principal, exportId);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  /** ACC-06: analitik ve pazarlama rızası ayrı ayrı; aydınlatma sürümü okundu kaydı. Kapalı gövde şeması platformda. */
  @Put('consents')
  @AllowedQuery()
  async putConsents(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['Consents']> {
    const out = await this.consents.put(req.principal, req.body as Schemas['ConsentsInput']);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  /** G-69: şifre belirler ya da değiştirir; son 10 dakikada kodla giriş gerekir, öbür oturumlar kapanır (passwords.ts). */
  @Put('password')
  @AllowedQuery()
  async putMyPassword(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['User']> {
    const user = await this.passwords.set(req.principal, req.body as Schemas['PasswordInput']);
    res.setHeader('Cache-Control', 'private, no-store');
    return user;
  }

  @Delete('password')
  @AllowedQuery()
  async deleteMyPassword(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['User']> {
    const user = await this.passwords.remove(req.principal);
    res.setHeader('Cache-Control', 'private, no-store');
    return user;
  }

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

  /** Profil adı (ACC-05): yalnız `displayName`; kapalı gövde şeması platformda. */
  @Patch()
  @AllowedQuery()
  async updateMe(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['User']> {
    const user = await this.profiles.update(req.principal, req.body as Schemas['MePatch']);
    res.setHeader('Cache-Control', 'private, no-store');
    return user;
  }

  /**
   * ACC-05: silme 14 gün sonraya planlanır, bütün oturumlar (bu dahil) hemen biter (SES-04). Son 10 dakikada kodla
   * giriş gerekir (AUT-05). Kullanıcı 14 gün içinde yeniden giriş yapıp `restoreMe` ile geri alabilir.
   */
  @Delete()
  @HttpCode(202)
  @AllowedQuery()
  async deleteMe(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['DeletionScheduled']> {
    const p = req.principal;
    if (p.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    requireRecentAuth(p);
    const at = await this.deletion.request(p);
    // Oturum iptal edildi; çerezler de silinir. Aynı tarayıcıda geçerli misafir oturumu varsa CSRF ona bağlanır.
    const guest = await this.sessions.resolveGuest(req);
    this.sessions.clearCookies(res, guest.kind === 'guest');
    if (guest.kind === 'guest') this.guests.writeCsrf(res, guest.sessionId);
    res.setHeader('Cache-Control', 'private, no-store');
    return { status: 'pending_deletion', deletionScheduledAt: at.toISOString() };
  }

  /** ACC-05 AC1: 14 gün dolmadan silmeyi geri alır; hesap etkin olur. */
  @Post('restore')
  @HttpCode(200)
  @AllowedQuery()
  async restoreMe(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['User']> {
    const p = req.principal;
    if (p.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    await this.deletion.restore(p);
    const user = await this.users.load(p.userId);
    if (!user) throw new ProblemException(Problems.unauthenticated());
    res.setHeader('Cache-Control', 'private, no-store');
    return user;
  }
}
