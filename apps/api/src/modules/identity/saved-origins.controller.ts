// /v1/me/saved-origins — operationId listSavedOrigins, createSavedOrigin, deleteSavedOrigin (RAD-02 AC3).
// Kimlik (kullanıcı), CSRF ve gövde şeması platform kapılarında; iş kuralları SavedOrigins'te.
import { Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { SavedOrigins } from './saved-origins.js';

@Controller('v1/me/saved-origins')
export class SavedOriginsController {
  constructor(private readonly origins: SavedOrigins) {}

  @Get()
  @AllowedQuery()
  async list(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ items: Schemas['SavedOrigin'][] }> {
    const items = await this.origins.list(req.principal);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items };
  }

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['SavedOrigin']> {
    const created = await this.origins.create(req.principal, req.body as Schemas['SavedOriginInput']);
    res.setHeader('Cache-Control', 'private, no-store');
    return created;
  }

  @Delete(':savedOriginId')
  @HttpCode(204)
  @AllowedQuery()
  async remove(@Req() req: Request, @Param('savedOriginId') savedOriginId: string): Promise<void> {
    await this.origins.remove(req.principal, savedOriginId);
  }
}
