import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sendCacheableJson } from '../../platform/http-cache.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { PlaceRepository } from './place.repository.js';

// GET /v1/regions — operationId listRegions; kimlikten bağımsız, herkese aynı yanıt (AZ-03). Yalnız etkin bölgeler.
@Controller('v1/regions')
export class RegionsController {
  private readonly places: PlaceRepository;

  constructor(places: PlaceRepository) {
    this.places = places;
  }

  @Get()
  @AllowedQuery()
  async list(@Req() req: Request, @Res() res: Response): Promise<void> {
    const rows = await this.places.regions();
    const items: Schemas['Region'][] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      center: { lat: r.lat, lon: r.lon },
      coverageNote: null,
    }));
    sendCacheableJson(req, res, { items }, 'public, max-age=300, stale-while-revalidate=60');
  }
}
