// GET /v1/trips/{tripId}/calendar.ics — operationId getTripCalendar (GRP-13). Kimlik (kullanıcı ya da plana bağlı
// misafir) ve hız sınırı (`read`) platform kapılarında; kural ve içerik TripCalendar'da. Yanıt kişiye özeldir ve
// saklanmaz; dosya indirme olarak döner (tarayıcı satır içinde yorumlamaz).
import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripCalendar } from './calendar.js';

@Controller('v1/trips/:tripId')
export class TripCalendarController {
  constructor(private readonly calendar: TripCalendar) {}

  @Get('calendar.ics')
  @AllowedQuery()
  async get(@Param('tripId') tripId: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const body = Buffer.from(await this.calendar.get(req.principal, tripId), 'utf8');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="plan.ics"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', String(body.length));
    res.status(200).end(body);
  }
}
