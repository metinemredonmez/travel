// GET /v1/calendar/long-weekends — operationId listLongWeekends (RAD-13, G-13). Kimlikten bağımsız, herkese aynı yanıt (AZ-03).
import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { type LongWeekend, longWeekends } from '../../platform/holidays.js';
import { sendCacheableJson } from '../../platform/http-cache.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { isSearchable, searchWindow } from './calendar.js';
import { localParts } from './time-window.js';

const iso = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z');

export function longWeekendView(w: LongWeekend, now: number): Schemas['LongWeekend'] {
  const window = searchWindow(w);
  return {
    startsOn: w.startsOn,
    endsOn: w.endsOn,
    days: w.days,
    halfDays: w.halfDays,
    leaveDays: w.leaveDays,
    holidays: w.holidays.map((h) => ({ id: h.id, name: h.nameTr, startsOn: h.startsOn, endsOn: h.endsOn })),
    searchWindow: { start: iso(window.start), end: iso(window.end) },
    searchable: isSearchable(window, now),
  };
}

@Controller('v1/calendar')
export class CalendarController {
  constructor(private readonly catalog: CatalogRadarReads) {}

  @Get('long-weekends')
  @AllowedQuery()
  async list(@Req() req: Request, @Res() res: Response): Promise<void> {
    const now = Date.now();
    const items = longWeekends(await this.catalog.holidays(), localParts(now).date).map((w) => longWeekendView(w, now));
    sendCacheableJson(req, res, { items }, 'public, max-age=300, stale-while-revalidate=60');
  }
}
