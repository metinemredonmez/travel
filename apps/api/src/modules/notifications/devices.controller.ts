// POST /v1/devices (registerDevice) ve DELETE /v1/devices/{deviceId} (deleteDevice) — NOT-03. Kimlik (yalnız
// hesap), hız sınırı, CSRF ve kapalı gövde şeması platform kapılarında; kurallar Devices'ta.
import { Controller, Delete, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { Devices } from './devices.js';

@Controller('v1/devices')
export class DevicesController {
  constructor(private readonly devices: Devices) {}

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async register(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['Device']> {
    const out = await this.devices.register(req.principal, req.body as Schemas['DeviceInput']);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  @Delete(':deviceId')
  @HttpCode(204)
  @AllowedQuery()
  async remove(@Param('deviceId') deviceId: string, @Req() req: Request): Promise<void> {
    await this.devices.remove(req.principal, deviceId);
  }
}
