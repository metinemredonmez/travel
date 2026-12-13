// GET /v1/districts — operationId searchDistricts. Kimlikten bağımsız; herkese aynı yanıt (AZ-03), güçlü ETag.
// Kapalı parametre listesi (q, limit) QueryParamsGuard'da; değer kuralları burada (INP-01).
import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sendCacheableJson } from '../../platform/http-cache.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { parseDistrictSearch } from './district-query.js';
import { DistrictRepository } from './districts.js';

const CENTER_DECIMALS = 1e5;

@Controller('v1/districts')
export class DistrictsController {
  constructor(private readonly districts: DistrictRepository) {}

  @Get()
  @AllowedQuery('q', 'limit')
  async search(@Req() req: Request, @Res() res: Response): Promise<void> {
    const { search, errors } = parseDistrictSearch(req.query);
    if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    const rows = await this.districts.search(search.q, search.limit);
    const items: Schemas['District'][] = rows.map((d) => ({
      id: d.id,
      name: d.district_name,
      province: d.province_name,
      center: { lat: Math.round(d.lat * CENTER_DECIMALS) / CENTER_DECIMALS, lon: Math.round(d.lon * CENTER_DECIMALS) / CENTER_DECIMALS },
    }));
    sendCacheableJson(req, res, { items }, 'public, max-age=300, stale-while-revalidate=60');
  }
}
