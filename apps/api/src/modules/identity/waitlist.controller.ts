// /v1/waitlist — operationId joinWaitlist (ACC-03). Kimlik isteğe bağlı; hız sınıfı, CSRF ve kapalı gövde şeması
// platform kapılarında. Yanıt her durumda 202 ve gövdesiz (adresin durumu sızmaz).
// /v1/waitlist/marketing-confirmation — operationId confirmWaitlistMarketing (0056, D4-04): e-postadaki onay
// bağlantısı; başarıda 204.
import { Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { Waitlist } from './waitlist.js';

@Controller('v1/waitlist')
export class WaitlistController {
  constructor(private readonly waitlist: Waitlist) {}

  @Post()
  @HttpCode(202)
  @AllowedQuery()
  async join(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.waitlist.join(req.principal, req.body as Schemas['WaitlistInput']);
    res.setHeader('Cache-Control', 'no-store');
  }

  @Post('marketing-confirmation')
  @HttpCode(204)
  @AllowedQuery()
  async confirm(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    await this.waitlist.confirm(req.principal, req.body as Schemas['WaitlistConfirmationInput']);
  }
}
