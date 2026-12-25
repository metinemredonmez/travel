// PUT /v1/trips/{tripId}/booking ve POST …/booking/parse — operationId putTripBooking, parseBookingText (G-12, G-21). Kimlik, hız sınırı, CSRF ve kapalı gövde şeması platform
// kapılarında; iş kuralları TripBookings'te. Yanıt kişiye özeldir (`canEdit`).
import { Controller, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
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

  @Post('parse')
  @HttpCode(200)
  @AllowedQuery()
  async parse(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['BookingDraft']> {
    const out = await this.bookings.parse(req.principal, tripId, (req.body as Schemas['BookingTextInput']).text);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }
}
