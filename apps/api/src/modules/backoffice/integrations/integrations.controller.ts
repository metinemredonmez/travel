// /admin/v1/integrations/status — operationId adminGetIntegrationStatus (A-16 Bağlantılar; ADM-12; AZ-01, KEY-01). Yalnız admin.
import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { Db } from '../../../platform/database.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { LoginProviders } from '../login-providers.js';
import { type IntegrationStatus, integrationStatuses } from './integration-status.js';

@Controller('admin/v1/integrations')
export class IntegrationsController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly login: LoginProviders,
  ) {}

  @Get('status')
  @AllowedQuery()
  async status(@Res({ passthrough: true }) res: Response): Promise<{ generatedAt: string; items: IntegrationStatus[] }> {
    const now = new Date();
    const items = await integrationStatuses(this.db, this.login, now);
    res.setHeader('Cache-Control', 'private, no-store');
    return { generatedAt: now.toISOString(), items };
  }
}
