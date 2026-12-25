// /admin/v1/system/* — operationId adminGetSystemStatus, adminListJobRuns, adminListJobCommands, adminCreateJobCommand,
// adminListRetentionSteps (A-14 Sistem durumu; ADM-10).
//
// Panel kuyruklara (Valkey) bağlanmaz (sahip kararı, 20.12.2026): kuyruk durumu ve iş geçmişi worker'ın yazdığı
// tablolardan okunur (0063), komut tabloya yazılır ve worker uygular. Kuyruk listesi koddadır (platform/queues.ts):
// worker hiç çalışmamışsa bile bütün kuyruklar `unknown` olarak görünür.
//
// Komut yalnız migrator sahipli fonksiyonla açılır: aktör oturumdan, yeniden doğrulama, tek açık komut ve denetim kaydı
// veritabanında (AZ-05, SES-02, BUS-02, LOG-01). Rol, CSRF, gövde şeması ve hız sınıfı admin kapılarında spec'ten.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type RawBuilder } from 'kysely';
import type { AdminPrincipal } from '../../platform/admin-access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { CursorCodec } from '../../platform/cursor.js';
import type { Db } from '../../platform/database.js';
import { HEARTBEAT_FRESH_SECONDS } from '../../platform/heartbeat.js';
import type { FieldError } from '../../platform/problem.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { QUEUES, type QueueName, SCHEDULE_TZ, SCHEDULES } from '../../platform/queues.js';
import { currentRequest } from '../../platform/request-context.js';
import { DATABASE, VALKEY_READY } from '../../platform/tokens.js';
import { type AiServiceFacts, aiServiceFacts } from './ai/ai-status.js';
import { ADMIN_CURSORS, cursorQuery, dateTimeQuery, enumQuery, fail, invalidCursor, limitQuery, patternQuery, queryError, reasonText, roleFailure } from './admin-paging.js';
import { queueHealth, type QueueHealth, serviceState, type ServiceState } from './system-health.js';

type CommandKind = 'pause' | 'resume' | 'run_now' | 'retry_failed' | 'retry_job';
type CommandStatus = 'pending' | 'running' | 'done' | 'failed' | 'expired';
type Outcome = 'ok' | 'retry' | 'dead';
type Trigger = 'schedule' | 'event' | 'manual';

export interface SystemServiceView {
  service: 'api' | 'worker' | 'ai' | 'admin' | 'database' | 'valkey';
  state: ServiceState;
  instances: number;
  lastSeenAt: string | null;
  startedAt: string | null;
}

export interface SystemQueueView {
  queue: string;
  health: QueueHealth;
  schedule: { pattern: string; timezone: string } | null;
  attempts: number;
  concurrency: number;
  timeoutSeconds: number;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  paused: boolean;
  nextRunAt: string | null;
  capturedAt: string | null;
  lastOkAt: string | null;
  lastFailure: { at: string; outcome: 'retry' | 'dead'; errorCode: string | null } | null;
  last24h: { ok: number; retry: number; dead: number; avgDurationMs: number | null };
  openCommand: CommandKind | null;
}

export interface SystemStatusView {
  generatedAt: string;
  services: SystemServiceView[];
  outbox: { pending: number; oldestSeconds: number };
  queues: SystemQueueView[];
}

export interface JobRunView {
  id: string;
  queue: string;
  jobId: string;
  trigger: Trigger;
  attempt: number;
  outcome: Outcome;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  retryable: boolean;
}

export interface JobCommandView {
  id: string;
  queue: string;
  kind: CommandKind;
  jobRunId: string | null;
  jobId: string | null;
  reason: string;
  status: CommandStatus;
  resultCode: string | null;
  affected: number | null;
  requestedBy: { id: string; displayName: string };
  requestedAt: string;
  claimedAt: string | null;
  finishedAt: string | null;
}

interface JobCommandInput {
  kind: CommandKind;
  jobRunId?: string;
  reason: string;
}

interface HeartbeatRow {
  service: 'api' | 'worker';
  fresh: number;
  ready: number;
  last_seen_at: Date;
  started_at: Date;
}

interface QueueRow {
  queue: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  paused: boolean;
  next_run_at: Date | null;
  has_consumer: boolean;
  captured_at: Date;
}

interface RunFactsRow {
  queue: string;
  last_ok_at: Date | null;
  fail_at: Date | null;
  fail_outcome: 'retry' | 'dead' | null;
  fail_code: string | null;
}

interface RunCountsRow {
  queue: string;
  ok: number;
  retry: number;
  dead: number;
  avg_ms: number | null;
}

interface RunRow {
  id: string;
  queue: string;
  job_id: string;
  trigger: Trigger;
  attempt: number;
  outcome: Outcome;
  error_code: string | null;
  started_at: Date;
  finished_at: Date;
  key: string;
  duration_ms: number;
  retryable: boolean;
}

interface CommandRow {
  id: string;
  queue: string;
  kind: CommandKind;
  job_run_id: string | null;
  job_id: string | null;
  reason: string;
  status: CommandStatus;
  result_code: string | null;
  affected: number | null;
  requested_by: string;
  requested_name: string;
  created_at: Date;
  key: string;
  claimed_at: Date | null;
  finished_at: Date | null;
}

interface RetentionRow {
  step: string;
  last_run_at: Date;
  last_result: 'ok' | 'error';
  last_affected: number;
  last_ok_at: Date | null;
  affected_7d: string;
  errors_7d: number;
}

/** Son denemesi düşen satırı kendisi kapatan kuyruk: işi yeniden denemek hiçbir şey göndermez (sms-send.handler.ts). */
const CLOSED_ON_FAILURE: readonly string[] = ['sms-send'];
const QUEUE_NAME = /^[a-z][a-z0-9-]{1,39}$/;
const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEY = (col: 'r.finished_at' | 'c.created_at') => sql`to_char(${sql.ref(col)} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

// Süresi geçen komut ilk yazma dokunuşuna kadar açık görünür (0063 `job_commands_expire`); okumada sonucu yazılır.
const LOST = sql`(c.status = 'running' AND c.claimed_at < now() - interval '5 minutes')`;
const UNCLAIMED = sql`(c.status = 'pending' AND c.created_at < now() - interval '10 minutes')`;
const STATUS = sql`CASE WHEN ${UNCLAIMED} THEN 'expired' WHEN ${LOST} THEN 'failed' ELSE c.status END`;

function principal(req: Request): AdminPrincipal {
  const p = req.admin ?? null;
  if (p === null) throw new ProblemException(Problems.unauthenticated());
  return p;
}

function runView(r: RunRow): JobRunView {
  return {
    id: r.id,
    queue: r.queue,
    jobId: r.job_id,
    trigger: r.trigger,
    attempt: r.attempt,
    outcome: r.outcome,
    errorCode: r.error_code,
    startedAt: r.started_at.toISOString(),
    finishedAt: r.finished_at.toISOString(),
    durationMs: r.duration_ms,
    retryable: r.retryable,
  };
}

function commandView(r: CommandRow): JobCommandView {
  return {
    id: r.id,
    queue: r.queue,
    kind: r.kind,
    jobRunId: r.job_run_id,
    jobId: r.job_id,
    reason: r.reason,
    status: r.status,
    resultCode: r.result_code,
    affected: r.affected,
    requestedBy: { id: r.requested_by, displayName: r.requested_name },
    requestedAt: r.created_at.toISOString(),
    claimedAt: r.claimed_at?.toISOString() ?? null,
    finishedAt: r.finished_at?.toISOString() ?? null,
  };
}

@Controller('admin/v1/system')
export class SystemController {
  private readonly startedAt = new Date(Date.now() - process.uptime() * 1000);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(VALKEY_READY) private readonly valkeyReady: () => boolean,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly audit: AuditRecorder,
  ) {}

  @Get('status')
  @AllowedQuery()
  async status(@Res({ passthrough: true }) res: Response): Promise<SystemStatusView> {
    const names = Object.keys(QUEUES);
    const [beats, states, facts, counts, open, outbox, ai] = await Promise.all([
      sql<HeartbeatRow>`
        SELECT service, count(*) FILTER (WHERE fresh)::int AS fresh, count(*) FILTER (WHERE fresh AND ready)::int AS ready,
               max(last_seen_at) AS last_seen_at,
               coalesce(min(started_at) FILTER (WHERE fresh), max(started_at)) AS started_at
          FROM (SELECT h.*, h.last_seen_at > now() - make_interval(secs => ${HEARTBEAT_FRESH_SECONDS}) AS fresh
                  FROM platform.service_heartbeat h WHERE h.last_seen_at > now() - interval '1 day') x
         GROUP BY service`.execute(this.db),
      sql<QueueRow>`SELECT queue, waiting, active, delayed, failed, paused, next_run_at, has_consumer, captured_at FROM platform.queue_state`.execute(this.db),
      sql<RunFactsRow>`
        SELECT q.name AS queue, k.finished_at AS last_ok_at, f.finished_at AS fail_at, f.outcome AS fail_outcome, f.error_code AS fail_code
          FROM unnest(${names}::text[]) AS q(name)
          LEFT JOIN LATERAL (SELECT r.finished_at FROM platform.job_run r WHERE r.queue = q.name AND r.outcome = 'ok'
                              ORDER BY r.finished_at DESC, r.id DESC LIMIT 1) k ON true
          LEFT JOIN LATERAL (SELECT r.finished_at, r.outcome, r.error_code FROM platform.job_run r WHERE r.queue = q.name AND r.outcome <> 'ok'
                              ORDER BY r.finished_at DESC, r.id DESC LIMIT 1) f ON true`.execute(this.db),
      sql<RunCountsRow>`
        SELECT queue, count(*) FILTER (WHERE outcome = 'ok')::int AS ok, count(*) FILTER (WHERE outcome = 'retry')::int AS retry,
               count(*) FILTER (WHERE outcome = 'dead')::int AS dead, round(avg(duration_ms))::int AS avg_ms
          FROM platform.job_run WHERE finished_at > now() - interval '24 hours' GROUP BY queue`.execute(this.db),
      sql<{ queue: string; kind: CommandKind }>`
        SELECT DISTINCT ON (c.queue) c.queue, c.kind FROM platform.job_command c
         WHERE c.status IN ('pending', 'running') AND NOT ${UNCLAIMED} AND NOT ${LOST}
         ORDER BY c.queue, c.created_at DESC`.execute(this.db),
      sql<{ outbox_pending: number; outbox_oldest_seconds: number }>`SELECT outbox_pending, outbox_oldest_seconds FROM platform.admin_overview()`.execute(this.db),
      aiServiceFacts(this.db, new Date()),
    ]);
    const now = new Date();
    const queues = (names as QueueName[]).map((name): SystemQueueView => {
      const def = QUEUES[name];
      const schedule = SCHEDULES.find((s) => s.queue === name);
      const s = states.rows.find((x) => x.queue === name);
      const f = facts.rows.find((x) => x.queue === name);
      const c = counts.rows.find((x) => x.queue === name);
      const lastRunFailed = f?.fail_at != null && (f.last_ok_at === null || f.fail_at > f.last_ok_at);
      return {
        queue: name,
        health: queueHealth(
          {
            capturedAt: s?.captured_at ?? null,
            hasConsumer: s?.has_consumer ?? false,
            paused: s?.paused ?? false,
            scheduled: schedule !== undefined,
            nextRunAt: s?.next_run_at ?? null,
            lastRunFailed,
          },
          now,
        ),
        schedule: schedule === undefined ? null : { pattern: schedule.pattern, timezone: SCHEDULE_TZ },
        attempts: def.attempts,
        concurrency: def.concurrency,
        timeoutSeconds: Math.round(def.timeoutMs / 1000),
        waiting: s?.waiting ?? 0,
        active: s?.active ?? 0,
        delayed: s?.delayed ?? 0,
        failed: s?.failed ?? 0,
        paused: s?.paused ?? false,
        nextRunAt: s?.next_run_at?.toISOString() ?? null,
        capturedAt: s?.captured_at.toISOString() ?? null,
        lastOkAt: f?.last_ok_at?.toISOString() ?? null,
        lastFailure: f?.fail_at == null || f.fail_outcome === null ? null : { at: f.fail_at.toISOString(), outcome: f.fail_outcome, errorCode: f.fail_code },
        last24h: { ok: c?.ok ?? 0, retry: c?.retry ?? 0, dead: c?.dead ?? 0, avgDurationMs: c?.avg_ms ?? null },
        openCommand: open.rows.find((x) => x.queue === name)?.kind ?? null,
      };
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      generatedAt: now.toISOString(),
      services: this.services(beats.rows, ai, now),
      outbox: { pending: outbox.rows[0]?.outbox_pending ?? 0, oldestSeconds: outbox.rows[0]?.outbox_oldest_seconds ?? 0 },
      queues,
    };
  }

  /** api ve worker nabızdan; AI servisi api'nin yazdığı satırdan (0081); panel, veritabanı ve Valkey bu sürecin kendi bağlantısından (yanıt veriyorsa veritabanı çalışıyor). */
  private services(rows: HeartbeatRow[], ai: AiServiceFacts, now: Date): SystemServiceView[] {
    const beat = (service: 'api' | 'worker'): SystemServiceView => {
      const r = rows.find((x) => x.service === service);
      return {
        service,
        state: serviceState({ readyInstances: r?.ready ?? 0, freshInstances: r?.fresh ?? 0, lastSeenAt: r?.last_seen_at ?? null }),
        instances: r?.fresh ?? 0,
        lastSeenAt: r?.last_seen_at.toISOString() ?? null,
        startedAt: r?.started_at.toISOString() ?? null,
      };
    };
    const valkeyUp = this.valkeyReady();
    const at = now.toISOString();
    return [
      beat('api'),
      beat('worker'),
      { service: 'ai', state: ai.state, instances: ai.state === 'up' || ai.state === 'degraded' ? 1 : 0, lastSeenAt: ai.lastReportAt?.toISOString() ?? null, startedAt: null },
      { service: 'admin', state: 'up', instances: 1, lastSeenAt: at, startedAt: this.startedAt.toISOString() },
      { service: 'database', state: 'up', instances: 1, lastSeenAt: at, startedAt: null },
      { service: 'valkey', state: valkeyUp ? 'up' : 'down', instances: valkeyUp ? 1 : 0, lastSeenAt: valkeyUp ? at : null, startedAt: null },
    ];
  }

  @Get('job-runs')
  @AllowedQuery('queue', 'outcome', 'trigger', 'from', 'to', 'cursor', 'limit')
  async runs(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const queue = patternQuery(raw, 'queue', QUEUE_NAME, errors);
    const outcome = enumQuery(raw, 'outcome', ['ok', 'retry', 'dead'] as const, errors);
    const trigger = enumQuery(raw, 'trigger', ['schedule', 'event', 'manual'] as const, errors);
    const from = dateTimeQuery(raw, 'from', false, errors);
    const to = dateTimeQuery(raw, 'to', false, errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (from !== undefined && to !== undefined && to.getTime() <= from.getTime()) {
      errors.push(queryError('to', 'invariant', 'Bitiş başlangıçtan sonra olmalıdır.'));
    }
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([queue ?? null, outcome ?? null, trigger ?? null, from?.toISOString() ?? null, to?.toISOString() ?? null]);
    const after = this.after('adminListJobRuns', bind, cursor);
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (queue !== undefined) conds.push(sql`r.queue = ${queue}`);
    if (outcome !== undefined) conds.push(sql`r.outcome = ${outcome}`);
    if (trigger !== undefined) conds.push(sql`r.trigger = ${trigger}`);
    if (from !== undefined) conds.push(sql`r.finished_at >= ${from}`);
    if (to !== undefined) conds.push(sql`r.finished_at < ${to}`);
    if (after !== null) conds.push(sql`(r.finished_at, r.id) < (${after[0]}::timestamptz, ${after[1]}::uuid)`);
    // `retryable` 0063 `admin_job_command` kurallarıyla aynı (ölü, 7 günden yeni) ve işin daha yeni denemesi yok.
    const r = await sql<RunRow>`
      SELECT p.*, p.outcome = 'dead' AND p.finished_at > now() - interval '7 days' AND p.queue <> ALL (${CLOSED_ON_FAILURE}::text[])
               AND NOT EXISTS (SELECT 1 FROM platform.job_run n
                                WHERE n.queue = p.queue AND n.job_id = p.job_id AND n.finished_at > p.finished_at) AS retryable
        FROM (SELECT r.id, r.queue, r.job_id, r.trigger, r.attempt, r.outcome, r.error_code, r.started_at, r.finished_at,
                     ${KEY('r.finished_at')} AS key, r.duration_ms
                FROM platform.job_run r WHERE ${sql.join(conds, sql` AND `)}
               ORDER BY r.finished_at DESC, r.id DESC LIMIT ${limit + 1}) p
       ORDER BY p.finished_at DESC, p.id DESC`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return this.paged('adminListJobRuns', bind, r.rows, limit, runView);
  }

  @Get('job-commands')
  @AllowedQuery('queue', 'status', 'cursor', 'limit')
  async commands(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const queue = patternQuery(raw, 'queue', QUEUE_NAME, errors);
    const status = enumQuery(raw, 'status', ['pending', 'running', 'done', 'failed', 'expired'] as const, errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([queue ?? null, status ?? null]);
    const after = this.after('adminListJobCommands', bind, cursor);
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (queue !== undefined) conds.push(sql`c.queue = ${queue}`);
    if (status !== undefined) conds.push(sql`${STATUS} = ${status}`);
    if (after !== null) conds.push(sql`(c.created_at, c.id) < (${after[0]}::timestamptz, ${after[1]}::uuid)`);
    const rows = await this.commandRows(sql.join(conds, sql` AND `), limit + 1);
    res.setHeader('Cache-Control', 'private, no-store');
    return this.paged('adminListJobCommands', bind, rows, limit, commandView);
  }

  @Post('queues/:queue/commands')
  @HttpCode(202)
  @AllowedQuery()
  async command(
    @Req() req: Request,
    @Param('queue') queue: string,
    @Body() body: JobCommandInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobCommandView> {
    const p = principal(req);
    if (!QUEUE_NAME.test(queue)) throw new ProblemException(Problems.notFound());
    if (body.kind === 'retry_job' && body.jobRunId === undefined) {
      throw fail([{ pointer: '#/jobRunId', code: 'required', detail: 'Tek iş yeniden denemesi için iş kaydı seçilmeli.' }]);
    }
    if (body.kind !== 'retry_job' && body.jobRunId !== undefined) {
      throw fail([{ pointer: '#/jobRunId', code: 'invariant', detail: 'İş kaydı yalnız tek iş yeniden denemesinde verilir.' }]);
    }
    if ((body.kind === 'retry_job' || body.kind === 'retry_failed') && CLOSED_ON_FAILURE.includes(queue)) {
      throw new ProblemException(Problems.invalidState('Gönderilemeyen SMS yeniden gönderilmez: kodun süresi geçmiştir, kişi yeni kod ister.'));
    }
    // Olayla gelen işin gövdesi panelden uydurulamaz: worker da reddeder, burada baştan söylenir.
    if (body.kind === 'run_now' && Object.hasOwn(QUEUES, queue) && !SCHEDULES.some((s) => s.queue === queue)) {
      throw new ProblemException(Problems.invalidState('Bu kuyruk olayla çalışır; elle çalıştırılacak zamanlanmış işi yok.'));
    }
    const reason = reasonText(body.reason, { pointer: '/reason', label: 'Gerekçe', min: 10 });
    const m = currentRequest();
    let id: string;
    try {
      const r = await this.db.transaction().execute((trx) =>
        sql<{ id: string }>`SELECT platform.admin_job_command(${p.sessionId}::uuid, ${queue}, ${body.kind}, ${body.jobRunId ?? null}::uuid,
              ${reason}, ${m?.requestId ?? null}, ${m?.peerIp ?? null}::inet) AS id`.execute(trx),
      );
      id = r.rows[0]?.id ?? '';
    } catch (err) {
      throw await this.mapFailure(err, p, body.kind);
    }
    const row = (await this.commandRows(sql`c.id = ${id}::uuid`, 1))[0];
    if (row === undefined) throw new Error('Kuyruk komutu okunamadı');
    res.setHeader('Cache-Control', 'private, no-store');
    return commandView(row);
  }

  @Get('retention')
  @AllowedQuery()
  async retention(@Res({ passthrough: true }) res: Response) {
    const r = await sql<RetentionRow>`
      SELECT step, max(finished_at) AS last_run_at, (array_agg(result ORDER BY finished_at DESC, id DESC))[1] AS last_result,
             (array_agg(affected ORDER BY finished_at DESC, id DESC))[1]::int AS last_affected,
             max(finished_at) FILTER (WHERE result = 'ok') AS last_ok_at, sum(affected)::text AS affected_7d,
             count(*) FILTER (WHERE result = 'error')::int AS errors_7d
        FROM platform.retention_run WHERE finished_at > now() - interval '7 days' GROUP BY step ORDER BY step`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      items: r.rows.map((x) => ({
        step: x.step,
        lastRunAt: x.last_run_at.toISOString(),
        lastResult: x.last_result,
        lastAffected: x.last_affected,
        lastOkAt: x.last_ok_at?.toISOString() ?? null,
        affected7d: Number(x.affected_7d),
        errors7d: x.errors_7d,
      })),
    };
  }

  // ---- Ortak ----

  private async commandRows(where: RawBuilder<unknown>, limit: number): Promise<CommandRow[]> {
    const r = await sql<CommandRow>`
      SELECT c.id, c.queue, c.kind, c.job_run_id, c.job_id, c.reason, ${STATUS} AS status,
             CASE WHEN ${UNCLAIMED} THEN 'not_claimed' WHEN ${LOST} THEN 'worker_lost' ELSE c.result_code END AS result_code, c.affected,
             c.requested_by_admin_id AS requested_by, u.display_name AS requested_name, c.created_at, ${KEY('c.created_at')} AS key,
             c.claimed_at,
             CASE WHEN ${UNCLAIMED} THEN c.created_at + interval '10 minutes' WHEN ${LOST} THEN c.claimed_at + interval '5 minutes'
                  ELSE c.finished_at END AS finished_at
        FROM platform.job_command c JOIN identity.admin_user u ON u.id = c.requested_by_admin_id
       WHERE ${where} ORDER BY c.created_at DESC, c.id DESC LIMIT ${limit}`.execute(this.db);
    return r.rows;
  }

  private after(scope: string, bind: string, cursor: string | undefined): [string, string] | null {
    if (cursor === undefined) return null;
    const keys = this.cursors.decode(scope, bind, cursor);
    const [at, id] = keys ?? [];
    if (keys?.length !== 2 || typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor();
    return [at, id];
  }

  private paged<R extends { id: string; key: string }, V>(scope: string, bind: string, rows: R[], limit: number, view: (r: R) => V) {
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode(scope, bind, [last.key, last.id]) : null;
    return { items: page.map(view), page: { nextCursor, limit } };
  }

  /** Fonksiyon hatasını probleme çevirir; yetki reddi ayrı transaction'da `denied` olarak denetim kaydına yazılır. */
  private async mapFailure(err: unknown, p: AdminPrincipal, kind: CommandKind): Promise<unknown> {
    const f = roleFailure(err);
    if (f.kind !== 'problem') return err;
    if (f.denied) {
      await this.db.transaction().execute((trx) =>
        this.audit.record(trx, {
          actor: { kind: 'admin', id: p.adminId, roles: p.roles },
          action: `admin.job.${kind}`,
          object: { type: 'job_command' },
          outcome: 'denied',
          reason: f.init.code,
        }),
      );
    }
    return new ProblemException(f.init);
  }
}
