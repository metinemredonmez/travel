// POST /v1/trips/{tripId}/ledger-exports (createLedgerExport) ve GET /v1/ledger-exports/{exportToken}
// (downloadLedgerExport) — LED-05. İstek: kimlik, hız sınırı (`write`), CSRF platform kapılarında. İndirme kimliksizdir
// (bağlantı yetkidir; `read` sınıfı); her ret aynı 404 ve `no-store`. Dosya indirme olarak döner, saklanmaz.
import { Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { LedgerExports } from './exports.js';

@Controller()
export class LedgerExportsController {
  constructor(private readonly exports: LedgerExports) {}

  @Post('v1/trips/:tripId/ledger-exports')
  @HttpCode(201)
  @AllowedQuery()
  async create(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ downloadUrl: string; expiresAt: string }> {
    const out = await this.exports.create(req.principal, tripId);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  @Get('v1/ledger-exports/:exportToken')
  @AllowedQuery()
  async download(@Param('exportToken') token: string, @Res() res: Response): Promise<void> {
    const { csv, filename } = await this.exports.download(token);
    const body = Buffer.from(csv, 'utf8');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Length', String(body.length));
    res.status(200).end(body);
  }
}
