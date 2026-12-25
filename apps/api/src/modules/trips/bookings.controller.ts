// PUT /v1/trips/{tripId}/booking — operationId putTripBooking (G-12). Kimlik, hız sınırı, CSRF ve kapalı gövde şeması platform
// kapılarında; iş kuralları TripBookings'te. Yanıt kişiye özeldir (`canEdit`).
import { Controller, Param, Put, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { TripBookings } from './bookings.js';

@Controller('v1/trips/:tripId/booking')
export class TripBookingsController {
  constructor(private readonly bookings: TripBookings) {}

  @Put()
  @AllowedQuery()
  async put(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['TripBooking']> {
    const out = await this.bookings.put(req.principal, tripId, req.body as Schemas['TripBookingInput']);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }
}
