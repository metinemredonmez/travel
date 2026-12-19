// /admin/v1/overview — operationId adminGetOverview (A-01 Genel bakış; ADM-S). Yalnız sayı döner: migrator sahipli
// fonksiyon (`platform.admin_overview`, 0060) bu tabloları okur; admin rolü tabloların kendisine erişemez.
import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { DATABASE } from '../../platform/tokens.js';

export interface AdminOverview {
  generatedAt: string;
  reports: { open: number; slaBreached: number; slaDueIn24h: number };
  licenses: { expiringIn30Days: number };
  freshness: { overdue: number };
  outbox: { pending: number; oldestSeconds: number };
  email: { failed: number };
  retention: { errorsLast24h: number; lastOkAt: string | null };
  ai: { costTodayMicros: number };
}

interface Row {
  reports_open: number;
  reports_sla_breached: number;
  reports_sla_due_24h: number;
  licenses_expiring_30d: number;
  freshness_overdue: number;
  outbox_pending: number;
  outbox_oldest_seconds: number;
  email_failed: number;
  retention_errors_24h: number;
  retention_last_ok_at: Date | null;
  ai_cost_today_micros: string;
}

@Controller('admin/v1/overview')
export class OverviewController {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  @Get()
  @AllowedQuery()
  async get(@Res({ passthrough: true }) res: Response): Promise<AdminOverview> {
    const r = await sql<Row>`SELECT * FROM platform.admin_overview()`.execute(this.db);
    const row = r.rows[0];
    if (!row) throw new Error('Genel bakış okunamadı');
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      generatedAt: new Date().toISOString(),
      reports: { open: row.reports_open, slaBreached: row.reports_sla_breached, slaDueIn24h: row.reports_sla_due_24h },
      licenses: { expiringIn30Days: row.licenses_expiring_30d },
      freshness: { overdue: row.freshness_overdue },
      outbox: { pending: row.outbox_pending, oldestSeconds: row.outbox_oldest_seconds },
      email: { failed: row.email_failed },
      retention: { errorsLast24h: row.retention_errors_24h, lastOkAt: row.retention_last_ok_at?.toISOString() ?? null },
      // bigint pg'den metin döner; günlük harcama mikro birimde güvenli tamsayı aralığında.
      ai: { costTodayMicros: Number(row.ai_cost_today_micros) },
    };
  }
}
