// /v1/trips/{tripId}/radar — operationId runGroupRadar (GRP-05). Kimlik (kullanıcı ya da plana bağlı misafir),
// hız sınırı (`radar`), CSRF ve gövde şeması platform kapılarında; iş kuralları TripGroupRadar'da. Yanıt kişiye
// özeldir: `private, no-store`.
import { Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripGroupRadar } from './group-radar.js';

@Controller('v1/trips/:tripId/radar')
export class TripGroupRadarController {
  constructor(private readonly radar: TripGroupRadar) {}

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async run(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['RadarSearch']> {
    const search = await this.radar.run(req.principal, tripId, req.body as Schemas['GroupRadarInput'], req.requestId);
    res.setHeader('Cache-Control', 'private, no-store');
    return search;
  }
}
