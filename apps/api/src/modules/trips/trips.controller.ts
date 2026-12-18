// /v1/trips — operationId createTrip, listTrips, getTrip, updateTrip, transitionTrip, deleteTrip (GRP-01, GRP-C, GRP-14;
// PRD §6.2–6.3).
// Kimlik, hız sınırı (`write`/`read`), CSRF, kapalı gövde şeması ve Idempotency-Key varlığı platform kapılarında;
// üyelik, rol, durum, sürüm ve iş kuralları Trips'te. Yanıt kişiye özeldir: `private, no-store`.
import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { parseVersionQuery } from './members.js';
import { Trips } from './trips.js';
import { Analytics } from '../../platform/analytics.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips')
export class TripsController {
  constructor(
    private readonly trips: Trips,
    private readonly analytics: Analytics,
  ) {}

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['Trip']> {
    // Kapı anahtarsız isteği 400'le durdurur; buraya anahtarsız gelmek programlama hatasıdır.
    if (req.idempotencyKey === undefined) throw new ProblemException(Problems.idempotencyKeyMissing());
    const body = req.body as Schemas['TripCreateInput'];
    const { trip, replayed } = await this.trips.create(req.principal, body, req.idempotencyKey);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    this.analytics.track('trip_created', { tripId: trip.id });
    res.setHeader('Cache-Control', PRIVATE);
    res.setHeader('Location', `/v1/trips/${trip.id}`);
    return trip;
  }

  @Get()
  @AllowedQuery('status', 'cursor', 'limit')
  async list(
    @Query() raw: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ items: Schemas['TripSummary'][]; page: Schemas['PageInfo'] }> {
    const page = await this.trips.list(req.principal, raw);
    res.setHeader('Cache-Control', PRIVATE);
    return page;
  }

  @Get(':tripId')
  @AllowedQuery()
  async get(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['Trip']> {
    const trip = await this.trips.get(req.principal, tripId);
    res.setHeader('Cache-Control', PRIVATE);
    return trip;
  }

  @Patch(':tripId')
  @AllowedQuery()
  async update(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['Trip']> {
    const trip = await this.trips.update(req.principal, tripId, req.body as Schemas['TripPatch']);
    res.setHeader('Cache-Control', PRIVATE);
    return trip;
  }

  /** GRP-14: yalnız organizatör; geri alınamaz. Gövdesiz 204. */
  @Delete(':tripId')
  @HttpCode(204)
  @AllowedQuery('version')
  async remove(@Param('tripId') tripId: string, @Query() raw: Record<string, unknown>, @Req() req: Request): Promise<void> {
    await this.trips.remove(req.principal, tripId, parseVersionQuery(raw));
  }

  @Post(':tripId/status')
  @HttpCode(200)
  @AllowedQuery()
  async transition(
    @Param('tripId') tripId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['Trip']> {
    const trip = await this.trips.transition(req.principal, tripId, req.body as Schemas['TripTransitionInput']);
    res.setHeader('Cache-Control', PRIVATE);
    return trip;
  }
}
