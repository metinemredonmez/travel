// POST /v1/places/{placeId}/reports (createPlaceReport; PLC-04). Kimlik, CSRF, gövde şeması ve isteğe bağlı
// Idempotency-Key platform kapılarında; burada yalnız alan kuralları.
import { Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { PlaceReports } from './place-reports.js';

@Controller('v1/places')
export class PlaceReportsController {
  constructor(private readonly reports: PlaceReports) {}

  @Post(':placeId/reports')
  @HttpCode(201)
  @AllowedQuery()
  async create(
    @Param('placeId') placeId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['ReportReceipt']> {
    return this.reports.create(req.principal, placeId, req.body as Schemas['ReportInput'], req.idempotencyKey, res);
  }
}
