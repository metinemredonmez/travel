// GET /og/invites/{inviteId}.{sig}.png (getInviteOgImage) ve GET /og/trips/{tripId}.png?sig= (getTripOgImage).
// Kenar rotaları: kimliksiz, hız sınıfı `edge` (IP başına). Başarılı yanıt `public, max-age=300` (varsayılan kart
// 60 sn, çizim düzelince kısa sürede yenilensin); her ret aynı 404 ve `no-store` (problem filtresi). Sorgu
// parametreleri platform kuralıyla kapalı listedir: `sig` dışında ya da yinelenen parametre 422 (INP-01).
import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { type ShareImage, ShareCards } from './share-cards.js';

function send(res: Response, image: ShareImage | null): void {
  if (image === null) throw new ProblemException(Problems.notFound());
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', image.fallback ? 'public, max-age=60' : 'public, max-age=300');
  res.setHeader('Content-Length', String(image.png.length));
  res.status(200).end(image.png);
}

@Controller('og')
export class ShareCardsController {
  constructor(private readonly cards: ShareCards) {}

  @Get('invites/:inviteId.:sig.png')
  @AllowedQuery()
  async invite(@Param('inviteId') inviteId: string, @Param('sig') sig: string, @Res() res: Response): Promise<void> {
    send(res, await this.cards.inviteImage(inviteId, sig));
  }

  @Get('trips/:tripId.png')
  @AllowedQuery('sig')
  async trip(@Param('tripId') tripId: string, @Query('sig') sig: unknown, @Res() res: Response): Promise<void> {
    send(res, typeof sig === 'string' ? await this.cards.tripImage(tripId, sig) : null);
  }
}
