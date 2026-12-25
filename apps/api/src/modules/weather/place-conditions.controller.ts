// GET /v1/places/{placeId}/conditions (getPlaceConditions; WX-03; ARC-05, EXC-01). Kimlikten bağımsız, herkese aynı yanıt. Yalnız
// yayındaki tesis; olmayan, yayında olmayan ve biçimsiz kimlik aynı 404 (AZ-04). Gökyüzü sunucuda hesaplanır; hava kalitesi ve deniz
// sağlayıcısı yoksa yine 200 ve o bölüm `unavailable`.
import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sendCacheableJson } from '../../platform/http-cache.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { dateRange, daysBetween, HORIZON_LAST_LEAD, localDate } from './days.js';
import { cellCenter, OPEN_METEO_ATTRIBUTION } from './forecast.js';
import { ForecastRepository } from './forecast-repository.js';
import { WeatherForecasts } from './forecasts.js';
import { skyOf, stargazing } from './sky.js';
import { CAMS_ATTRIBUTION, MARINE_ATTRIBUTION, type SeaDay, type Surrounding, Surroundings } from './surroundings.js';
import { parseWeatherWindow } from './weather-query.js';

const CACHE = 'public, max-age=300, stale-while-revalidate=60';
export const CONDITIONS_NOTE = 'Bilgi amaçlıdır. Saatler düz ufka göredir; sağlık ya da denize girme kararı için resmî kaynaklara bakın.';
const INLAND: Surrounding<SeaDay> = { status: 'not_applicable', fetchedAt: null, days: [] };

const iso = (ms: number): string => new Date(ms).toISOString();
const pct = (v: number): number => Math.round(v * 100);
/** Yerel gün başlangıcı; Türkiye sabit UTC+3 (forecast.ts `WEATHER_TZ`). */
const midnight = (date: string): number => Date.parse(`${date}T00:00:00+03:00`);

@Controller('v1/places')
export class PlaceConditionsController {
  constructor(
    private readonly repository: ForecastRepository,
    private readonly forecasts: WeatherForecasts,
    private readonly surroundings: Surroundings,
  ) {}

  @Get(':placeId/conditions')
  @AllowedQuery('from', 'to')
  async get(@Param('placeId') placeId: string, @Query() raw: Record<string, unknown>, @Req() req: Request, @Res() res: Response): Promise<void> {
    const today = localDate(Date.now());
    const { window, errors } = parseWeatherWindow(raw, today);
    if (window === null) throw new ProblemException(Problems.validationFailed(errors));
    if (!UUID_V7_PATTERN.test(placeId)) throw new ProblemException(Problems.notFound());
    const [cell, seaside] = await Promise.all([this.repository.cellOfPlace(placeId), this.repository.isSeaside(placeId)]);
    if (cell === null) throw new ProblemException(Problems.notFound());
    const { from, to } = window;
    const [forecast, air, sea] = await Promise.all([
      daysBetween(today, from) > HORIZON_LAST_LEAD ? null : this.forecasts.forCell(cell),
      this.surroundings.air.days(cell, from, to),
      seaside ? this.surroundings.sea.days(cell, from, to) : INLAND,
    ]);
    const at = cellCenter(cell);
    const hours = forecast?.forecast.hours ?? [];
    const sky: Schemas['SkyDay'][] = dateRange(from, to).map((date) => {
      const night = skyOf(date, midnight(date), at.lat, at.lon);
      const { rating, reason } = stargazing(night, hours);
      return {
        date,
        sunrise: iso(night.sunrise),
        goldenHourFrom: iso(night.goldenHourFrom),
        sunset: iso(night.sunset),
        darkFrom: night.dark === null ? null : iso(night.dark.from),
        darkUntil: night.dark === null ? null : iso(night.dark.until),
        moonIlluminationPct: pct(night.moonIllumination),
        moonUpPct: pct(night.moonUp),
        stargazing: rating,
        stargazingReason: reason,
      };
    });
    const attribution = [
      ...(hours.length > 0 || air.days.length > 0 || sea.days.length > 0 ? [OPEN_METEO_ATTRIBUTION] : []),
      ...(air.days.length > 0 ? [CAMS_ATTRIBUTION] : []),
      ...(sea.days.length > 0 ? [MARINE_ATTRIBUTION] : []),
    ];
    const body: Schemas['PlaceConditions'] = { placeId, from, to, sky, air, sea, note: CONDITIONS_NOTE, attribution };
    sendCacheableJson(req, res, body, CACHE);
  }
}
