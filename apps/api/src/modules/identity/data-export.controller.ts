// GET /v1/data-exports/{exportToken} (downloadDataExport) — ACC-07. Kimliksizdir (bağlantı yetkidir; `read` sınıfı);
// her ret aynı 404 ve `no-store`. Belge indirme olarak döner, saklanmaz.
import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { DataExports } from './data-export.js';

@Controller('v1/data-exports')
export class DataExportDownloadController {
  constructor(private readonly exports: DataExports) {}

  @Get(':exportToken')
  @AllowedQuery()
  async download(@Param('exportToken') token: string, @Res() res: Response): Promise<void> {
    const { json, filename } = await this.exports.download(token);
    const body = Buffer.from(json, 'utf8');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Length', String(body.length));
    res.status(200).end(body);
  }
}
