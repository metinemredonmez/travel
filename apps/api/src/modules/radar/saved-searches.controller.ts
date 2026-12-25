// /v1/me/searches ve /v1/me/saved-searches — operationId listRecentSearches, listSavedSearches, createSavedSearch,
// deleteSavedSearch (RAD-11). Kimlik (kullanıcı), hız sınırı, CSRF ve kapalı gövde şeması platform kapılarında; iş kuralları
// SavedSearches'te. Yanıtlar kişiye özeldir.
import { Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { SavedSearches } from './saved-searches.js';

@Controller('v1/me')
export class SavedSearchesController {
  constructor(private readonly saved: SavedSearches) {}

  @Get('searches')
  @AllowedQuery()
  async recent(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ items: Schemas['RecentSearch'][] }> {
    const items = await this.saved.recent(req.principal);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items };
  }

  @Get('saved-searches')
  @AllowedQuery()
  async list(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ items: Schemas['SavedSearch'][] }> {
    const items = await this.saved.list(req.principal);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items };
  }

  @Post('saved-searches')
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['SavedSearch']> {
    const saved = await this.saved.create(req.principal, req.body as Schemas['SavedSearchInput']);
    res.setHeader('Cache-Control', 'private, no-store');
    return saved;
  }

  @Delete('saved-searches/:savedSearchId')
  @HttpCode(204)
  @AllowedQuery()
  async remove(@Param('savedSearchId') savedSearchId: string, @Req() req: Request): Promise<void> {
    await this.saved.remove(req.principal, savedSearchId);
  }
}
