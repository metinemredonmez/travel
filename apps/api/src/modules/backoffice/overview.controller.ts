// /admin/v1/overview — operationId adminGetOverview (A-01 Genel bakış; ADM-S). Yalnız sayı döner: migrator sahipli
// fonksiyon (`platform.admin_overview`, 0060) bu tabloları okur; admin rolü tabloların kendisine erişemez.
import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { sql } from 'kysely';
import { AI_BUDGET_CLOSED, parseSetting } from '../../platform/runtime-settings.js';
import type { AiServiceState } from '../../platform/ai-status.js';
import type { Db } from '../../platform/database.js';
import { HEARTBEAT_FRESH_SECONDS } from '../../platform/heartbeat.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { DATABASE } from '../../platform/tokens.js';
import { aiServiceFacts } from './ai/ai-status.js';
import { failingCount, integrationStatuses } from './integrations/integration-status.js';
import { LoginProviders } from './login-providers.js';

export interface AdminOverview {
  generatedAt: string;
  reports: { open: number; slaBreached: number; slaDueIn24h: number };
  revisions: { pending: number; oldestSubmittedAt: string | null };
  licenses: { expiringIn30Days: number };
  freshness: { overdue: number };
  outbox: { pending: number; oldestSeconds: number };
  email: { failed: number };
  retention: { errorsLast24h: number; lastOkAt: string | null };
  ai: { costTodayMicros: number; dayLimitMicros: number; enabled: boolean; service: AiServiceState; breakerOpen: boolean };
  jobs: { deadLast24h: number; pausedQueues: number; workerUp: boolean };
  integrations: { failing: number };
  security: { importantLast24h: number };
  business: { claims: number; changes: number };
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
}

interface AiRow {
  spent: string;
  budget: unknown;
  enabled: boolean;
  breaker_open: boolean;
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
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly login: LoginProviders,
  ) {}

  @Get()
  @AllowedQuery()
  async get(@Res({ passthrough: true }) res: Response): Promise<AdminOverview> {
    // İş ve revizyon tabloları kişisel veri içermez; app_admin doğrudan okur (0063 ve 0072 yetkileri).
    const now = new Date();
    const [r, j, v, a, service, integrations, s, b] = await Promise.all([
      sql<Row>`SELECT * FROM platform.admin_overview()`.execute(this.db),
      sql<JobsRow>`
        SELECT (SELECT count(*) FROM platform.job_run WHERE outcome = 'dead' AND finished_at > now() - interval '24 hours')::int AS dead_24h,
               (SELECT count(*) FROM platform.queue_state WHERE paused)::int AS paused,
               EXISTS (SELECT 1 FROM platform.service_heartbeat
                        WHERE service = 'worker' AND last_seen_at > now() - make_interval(secs => ${HEARTBEAT_FRESH_SECONDS})) AS worker_up`.execute(this.db),
      sql<RevisionRow>`SELECT count(*)::int AS pending, min(submitted_at) AS oldest FROM catalog.revision WHERE status = 'pending'`.execute(this.db),
      // Süren çağrılar için ayrılan tutar da sınıra sayılır (AI-03).
      sql<AiRow>`
        SELECT coalesce((SELECT cost_micros + reserved_micros FROM assistant.v_admin_ai_spend WHERE day = (now() AT TIME ZONE 'Europe/Istanbul')::date), 0)::text AS spent,
               (SELECT value FROM platform.setting WHERE key = 'ai.budget') AS budget,
               coalesce((SELECT enabled FROM platform.feature_flag WHERE key = 'ai.enabled'), false) AS enabled,
               coalesce((SELECT open FROM assistant.narration_breaker), true) AS breaker_open`.execute(this.db),
      aiServiceFacts(this.db, now),
      integrationStatuses(this.db, this.login, now),
      sql<{ important: number }>`
        SELECT count(*)::int AS important FROM platform.v_admin_security_event
         WHERE severity IN ('high', 'critical') AND occurred_at > now() - interval '24 hours'`.execute(this.db),
      sql<{ claims: number; changes: number }>`SELECT claims, changes FROM catalog.admin_business_queue()`.execute(this.db),
    ]);
    const row = r.rows[0];
    const jobs = j.rows[0];
    const revisions = v.rows[0];
    const ai = a.rows[0];
    if (!row || !jobs || !revisions || !ai) throw new Error('Genel bakış okunamadı');
    const budget = parseSetting('ai.budget', ai.budget);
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
      ai: {
        costTodayMicros: Number(ai.spent),
        dayLimitMicros: (budget.ok ? budget.value : AI_BUDGET_CLOSED).globalDayMicros,
        enabled: ai.enabled,
        service: service.state,
        breakerOpen: ai.breaker_open,
      },
      jobs: { deadLast24h: jobs.dead_24h, pausedQueues: jobs.paused, workerUp: jobs.worker_up },
      integrations: { failing: failingCount(integrations) },
      security: { importantLast24h: s.rows[0]?.important ?? 0 },
      business: { claims: b.rows[0]?.claims ?? 0, changes: b.rows[0]?.changes ?? 0 },
    };
  }
}
