// POST /v1/marketing-unsubscribe/{unsubscribeToken} (unsubscribeMarketing) — 0058, ACC-06 AC3. Kimliksizdir: bağlantı
// yetkidir, oturuma bakılmaz (posta sağlayıcısının RFC 8058 tek tıkla ret isteği çerezsiz gelir ve gövdesi
// `List-Unsubscribe=One-Click`tır; gövde okunmaz). Web sayfası `/eposta/cik` aynı ucu kişinin tıklamasıyla çağırır.
// Başarıda 204 ve `no-store`; bilinmeyen ya da süresi geçmiş bağlantı 400 `unsubscribe-invalid`.
import { Controller, HttpCode, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { ConsentPreferences } from './consents.js';

@Controller('v1/marketing-unsubscribe')
export class MarketingUnsubscribeController {
  constructor(private readonly consents: ConsentPreferences) {}

  @Post(':unsubscribeToken')
  @HttpCode(204)
  @AllowedQuery()
  async unsubscribe(@Param('unsubscribeToken') token: string, @Res({ passthrough: true }) res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    await this.consents.unsubscribe(token);
  }
}
