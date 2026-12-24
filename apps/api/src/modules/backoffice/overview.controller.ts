// /admin/v1/overview — operationId adminGetOverview (A-01 Genel bakış; ADM-S). Yalnız sayı döner: migrator sahipli
// fonksiyon (`platform.admin_overview`, 0060) bu tabloları okur; admin rolü tabloların kendisine erişemez.
import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { DATABASE } from '../../platform/tokens.js';
import { HEARTBEAT_FRESH_SECONDS } from './system-health.js';

export interface AdminOverview {
  generatedAt: string;
  reports: { open: number; slaBreached: number; slaDueIn24h: number };
  revisions: { pending: number; oldestSubmittedAt: string | null };
  licenses: { expiringIn30Days: number };
  freshness: { overdue: number };
  outbox: { pending: number; oldestSeconds: number };
  email: { failed: number };
  retention: { errorsLast24h: number; lastOkAt: string | null };
  ai: { costTodayMicros: number };
  jobs: { deadLast24h: number; pausedQueues: number; workerUp: boolean };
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

interface RevisionRow {
  pending: number;
  oldest: Date | null;
}

interface JobsRow {
  dead_24h: number;
  paused: number;
  worker_up: boolean;
}

@Controller('admin/v1/overview')
export class OverviewController {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  @Get()
  @AllowedQuery()
  async get(@Res({ passthrough: true }) res: Response): Promise<AdminOverview> {
    // İş ve revizyon tabloları kişisel veri içermez; app_admin doğrudan okur (0063 ve 0072 yetkileri).
    const [r, j, v] = await Promise.all([
      sql<Row>`SELECT * FROM platform.admin_overview()`.execute(this.db),
      sql<JobsRow>`
        SELECT (SELECT count(*) FROM platform.job_run WHERE outcome = 'dead' AND finished_at > now() - interval '24 hours')::int AS dead_24h,
               (SELECT count(*) FROM platform.queue_state WHERE paused)::int AS paused,
               EXISTS (SELECT 1 FROM platform.service_heartbeat
                        WHERE service = 'worker' AND last_seen_at > now() - make_interval(secs => ${HEARTBEAT_FRESH_SECONDS})) AS worker_up`.execute(this.db),
      sql<RevisionRow>`SELECT count(*)::int AS pending, min(submitted_at) AS oldest FROM catalog.revision WHERE status = 'pending'`.execute(this.db),
    ]);
    const row = r.rows[0];
    const jobs = j.rows[0];
    const revisions = v.rows[0];
    if (!row || !jobs || !revisions) throw new Error('Genel bakış okunamadı');
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      generatedAt: new Date().toISOString(),
      reports: { open: row.reports_open, slaBreached: row.reports_sla_breached, slaDueIn24h: row.reports_sla_due_24h },
      revisions: { pending: revisions.pending, oldestSubmittedAt: revisions.oldest?.toISOString() ?? null },
      licenses: { expiringIn30Days: row.licenses_expiring_30d },
      freshness: { overdue: row.freshness_overdue },
      outbox: { pending: row.outbox_pending, oldestSeconds: row.outbox_oldest_seconds },
      email: { failed: row.email_failed },
      retention: { errorsLast24h: row.retention_errors_24h, lastOkAt: row.retention_last_ok_at?.toISOString() ?? null },
      // bigint pg'den metin döner; günlük harcama mikro birimde güvenli tamsayı aralığında.
      ai: { costTodayMicros: Number(row.ai_cost_today_micros) },
      jobs: { deadLast24h: jobs.dead_24h, pausedQueues: jobs.paused, workerUp: jobs.worker_up },
    };
  }
}
