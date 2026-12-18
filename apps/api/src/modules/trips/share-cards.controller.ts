// GET /og/invites/{inviteId}.{sig}.png (getInviteOgImage) ve GET /og/trips/{tripId}.png?sig= (getTripOgImage).
// Kenar rotaları: kimliksiz, hız sınıfı `edge` (IP başına). Başarılı yanıt `public, no-cache` ve görsel özetinden
// güçlü ETag: paylaşılan önbellek kopyayı her kullanımda origin'e sorar (koşullu istek, eşleşirse 304). Plan silinince
// ya da davet iptal edilince origin 404 verir; önbellekteki eski kart bir sonraki kullanımda düşer (denetim D4-06,
// AZ-03). Her ret aynı 404 ve `no-store` (problem filtresi). Sorgu parametreleri platform kuralıyla kapalı listedir:
// `sig` dışında ya da yinelenen parametre 422 (INP-01).
import { createHash } from 'node:crypto';
import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { type ShareImage, ShareCards } from './share-cards.js';

export const OG_CACHE_CONTROL = 'public, no-cache';

/** `If-None-Match` listesinde bu ETag (ya da `*`) var mı; zayıf karşılaştırma (RFC 9110 §13.1.2). */
function matches(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  return header.split(',').some((t) => {
    const v = t.trim();
    return v === '*' || v.replace(/^W\//, '') === etag;
  });
}

function send(req: Request, res: Response, image: ShareImage | null): void {
  if (image === null) throw new ProblemException(Problems.notFound());
  const etag = `"${createHash('sha256').update(image.png).digest('base64url').slice(0, 32)}"`;
  res.setHeader('Cache-Control', OG_CACHE_CONTROL);
  res.setHeader('ETag', etag);
  if (matches(req.headers['if-none-match'], etag)) {
    res.status(304).end();
    return;
  }
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Content-Length', String(image.png.length));
  res.status(200).end(image.png);
}

@Controller('og')
export class ShareCardsController {
  constructor(private readonly cards: ShareCards) {}

  @Get('invites/:inviteId.:sig.png')
  @AllowedQuery()
  async invite(@Param('inviteId') inviteId: string, @Param('sig') sig: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    send(req, res, await this.cards.inviteImage(inviteId, sig));
  }

  @Get('trips/:tripId.png')
  @AllowedQuery('sig')
  async trip(@Param('tripId') tripId: string, @Query('sig') sig: unknown, @Req() req: Request, @Res() res: Response): Promise<void> {
    send(req, res, typeof sig === 'string' ? await this.cards.tripImage(tripId, sig) : null);
  }
}
