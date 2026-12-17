// POST /v1/places/{placeId}/reports (createPlaceReport; PLC-04). Kimlik, CSRF, gövde şeması ve isteğe bağlı
// Idempotency-Key platform kapılarında; burada yalnız alan kuralları.
import { Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { PlaceReports } from './place-reports.js';
import { Analytics } from '../../platform/analytics.js';

@Controller('v1/places')
export class PlaceReportsController {
  constructor(
    private readonly reports: PlaceReports,
    private readonly analytics: Analytics,
  ) {}

  @Post(':placeId/reports')
  @HttpCode(201)
  @AllowedQuery()
  async create(
    @Param('placeId') placeId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['ReportReceipt']> {
    const body = req.body as Schemas['ReportInput'];
    const receipt = await this.reports.create(req.principal, placeId, body, req.idempotencyKey, res);
    this.analytics.track('report_submitted', { dimension: `reason=${body.reason}` });
    return receipt;
  }
}
