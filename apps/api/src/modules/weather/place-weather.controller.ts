// GET /v1/places/{placeId}/weather (getPlaceWeather; RAD-06, PLC-05; ARC-05, EXC-01). Kimlikten bağımsız,
// herkese aynı yanıt. Yalnız yayındaki tesis; olmayan, yayında olmayan ve biçimsiz kimlik aynı 404 (AZ-04).
// Hava servisi yoksa yine 200 ve `status = unavailable` (RAD-06 AC3).
import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sendCacheableJson } from '../../platform/http-cache.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { daysBetween, HORIZON_LAST_LEAD, localDate, summarizeDay } from './days.js';
import { ForecastRepository } from './forecast-repository.js';
import { WeatherForecasts } from './forecasts.js';
import { assessWindow } from './score.js';
import { parseWeatherWindow } from './weather-query.js';

const CACHE = 'public, max-age=300, stale-while-revalidate=60';
/** PRD §4.6: MGM'nin açık API'si yok; uyarılar resmî değildir. */
export const WEATHER_NOTE = 'Resmî meteorolojik uyarı değildir; MGM uyarılarını kontrol edin.';

const round1 = (v: number): number => Math.round(v * 10) / 10;

@Controller('v1/places')
export class PlaceWeatherController {
  constructor(
    private readonly repository: ForecastRepository,
    private readonly forecasts: WeatherForecasts,
  ) {}

  @Get(':placeId/weather')
  @AllowedQuery('from', 'to')
  async get(
    @Param('placeId') placeId: string,
    @Query() raw: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const today = localDate(Date.now());
    const { window, errors } = parseWeatherWindow(raw, today);
    if (window === null) throw new ProblemException(Problems.validationFailed(errors));
    if (!UUID_V7_PATTERN.test(placeId)) throw new ProblemException(Problems.notFound());
    const cell = await this.repository.cellOfPlace(placeId);
    if (cell === null) throw new ProblemException(Problems.notFound());
    // Pencerenin tamamı ufuk dışındaysa sağlayıcıya gidilmez.
    const cf = daysBetween(today, window.from) > HORIZON_LAST_LEAD ? null : await this.forecasts.forCell(cell);
    const w = assessWindow(cf, window.from, window.to, today);
    const covered = w.days.filter((d) => d.hours !== null);
    const body: Schemas['PlaceWeather'] = {
      placeId,
      status: w.status,
      lowConfidence: w.lowConfidence,
      days: covered.map((d) => summarizeDay(d.date, d.hours ?? [])),
      hourly: covered.flatMap((d) =>
        (d.hours ?? []).map((h) => {
          const hour: Schemas['WeatherHour'] = { time: new Date(h.t).toISOString(), tempC: round1(h.tempC) };
          if (h.precipProb !== null) hour.precipProbabilityPct = h.precipProb;
          if (h.precipMm !== null) hour.precipMm = round1(h.precipMm);
          if (h.windKmh !== null) hour.windKph = round1(h.windKmh);
          if (h.code !== null) hour.conditionCode = h.code;
          return hour;
        }),
      ),
      forecastIssuedAt: w.issuedAt ? w.issuedAt.toISOString() : null,
      note: WEATHER_NOTE,
    };
    sendCacheableJson(req, res, body, CACHE);
  }
}
