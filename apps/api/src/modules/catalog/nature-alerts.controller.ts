// GET /v1/places/{placeId}/nature-alerts (listPlaceNatureAlerts; WX-02; AZ-02, AZ-04). Kimlikten bağımsız, herkese aynı yanıt.
// Yalnız yayındaki tesis; olmayan, yayında olmayan ve biçimsiz kimlik aynı 404.
import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sendCacheableJson } from '../../platform/http-cache.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { CatalogRadarReads } from './radar-reads.js';

const CACHE = 'public, max-age=300, stale-while-revalidate=60';

@Controller('v1/places')
export class NatureAlertsController {
  constructor(private readonly catalog: CatalogRadarReads) {}

  @Get(':placeId/nature-alerts')
  @AllowedQuery()
  async list(@Param('placeId') placeId: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    if (!UUID_V7_PATTERN.test(placeId) || !(await this.catalog.publishedPlaceIds([placeId])).has(placeId)) {
      throw new ProblemException(Problems.notFound());
    }
    const alerts = await this.catalog.natureAlerts([placeId]);
    sendCacheableJson(req, res, { items: alerts.get(placeId) ?? [] }, CACHE);
  }
}
