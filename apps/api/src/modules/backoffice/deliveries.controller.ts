// /admin/v1/deliveries/* — operationId adminGetDeliverySummary, adminListEmailDeliveries, adminListSmsDeliveries,
// adminListIysDeliveries (A-19 Gönderimler; ADM-10). Salt okunur. Gönderim tablolarına yetki yok: satırlar migrator
// sahipli fonksiyonlardan alıcısı maskeli gelir (0070; LOG-02), içerik hiç gelmez. Push gönderimi ayrı tabloda
// tutulmaz; sayısı ve denemeleri iş geçmişindedir (`push-send`). Yeniden deneme sistem komutuyla (system.controller.ts).
import { Controller, Get, Inject, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { sql } from 'kysely';
import type { CursorCodec } from '../../platform/cursor.js';
import type { Db } from '../../platform/database.js';
import type { FieldError } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { DATABASE } from '../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, limitQuery, patternQuery } from './admin-paging.js';

export interface DeliverySummaryView {
  generatedAt: string;
  email: { waiting: number; retrying: number; failed: number; sent24h: number; suppressed24h: number; expired24h: number; oldestWaitingSeconds: number };
  sms: { waiting: number; sent24h: number; failed24h: number; expired24h: number };
  push: { sent24h: number; retry24h: number; failed24h: number };
  iys: { pending: number; failed: number; synced24h: number; oldestPendingSeconds: number };
  digestLastOkAt: string | null;
}

interface SummaryRow {
  email_waiting: number;
  email_retrying: number;
  email_failed: number;
  email_sent_24h: number;
  email_suppressed_24h: number;
  email_expired_24h: number;
  email_oldest_seconds: number;
  sms_waiting: number;
  sms_sent_24h: number;
  sms_failed_24h: number;
  sms_expired_24h: number;
  iys_pending: number;
  iys_failed: number;
  iys_synced_24h: number;
  iys_oldest_seconds: number;
}

interface JobsRow {
  push_ok: number;
  push_retry: number;
  push_dead: number;
  digest_ok_at: Date | null;
}

interface EmailRow {
  id: string;
  category: 'security' | 'transactional' | 'marketing';
  template_code: string;
  to_masked: string | null;
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'suppressed' | 'expired';
  attempts: number;
  reason_code: string | null;
  created_at: Date;
  next_attempt_at: Date | null;
  not_after: Date | null;
  sent_at: Date | null;
  closed_at: Date | null;
  retry_job_run_id: string | null;
}

interface SmsRow {
  id: string;
  template_code: string;
  to_masked: string;
  status: 'queued' | 'sending' | 'sent' | 'failed' | 'expired';
  attempts: number;
  reason_code: string | null;
  created_at: Date;
  not_after: Date;
  sent_at: Date | null;
  finished_at: Date | null;
}

interface IysRow {
  id: string;
  decision_seq: string;
  decision: 'granted' | 'withdrawn';
  source: 'account' | 'waitlist' | 'link';
  channel: 'web' | 'mobile';
  to_masked: string | null;
  iys_status: 'pending' | 'synced' | 'failed' | 'not_applicable';
  decided_at: Date;
  synced_at: Date | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SEQ = /^[0-9]{1,18}$/;
const TEMPLATE = /^[a-z_]{1,40}$/;
const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

@Controller('admin/v1/deliveries')
export class DeliveriesController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
  ) {}

  @Get('summary')
  @AllowedQuery()
  async summary(@Res({ passthrough: true }) res: Response): Promise<DeliverySummaryView> {
    const [s, j] = await Promise.all([
      sql<SummaryRow>`SELECT * FROM platform.admin_delivery_summary()`.execute(this.db),
      sql<JobsRow>`
        SELECT count(*) FILTER (WHERE outcome = 'ok')::int AS push_ok, count(*) FILTER (WHERE outcome = 'retry')::int AS push_retry,
               count(*) FILTER (WHERE outcome = 'dead')::int AS push_dead,
               (SELECT max(d.finished_at) FROM platform.job_run d WHERE d.queue = 'notification-digest' AND d.outcome = 'ok') AS digest_ok_at
          FROM platform.job_run WHERE queue = 'push-send' AND finished_at > now() - interval '24 hours'`.execute(this.db),
    ]);
    const r = s.rows[0];
    const jobs = j.rows[0];
    if (!r || !jobs) throw new Error('Gönderim özeti okunamadı');
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      generatedAt: new Date().toISOString(),
      email: {
        waiting: r.email_waiting,
        retrying: r.email_retrying,
        failed: r.email_failed,
        sent24h: r.email_sent_24h,
        suppressed24h: r.email_suppressed_24h,
        expired24h: r.email_expired_24h,
        oldestWaitingSeconds: r.email_oldest_seconds,
      },
      sms: { waiting: r.sms_waiting, sent24h: r.sms_sent_24h, failed24h: r.sms_failed_24h, expired24h: r.sms_expired_24h },
      push: { sent24h: jobs.push_ok, retry24h: jobs.push_retry, failed24h: jobs.push_dead },
      iys: { pending: r.iys_pending, failed: r.iys_failed, synced24h: r.iys_synced_24h, oldestPendingSeconds: r.iys_oldest_seconds },
      digestLastOkAt: iso(jobs.digest_ok_at),
    };
  }

  @Get('emails')
  @AllowedQuery('status', 'category', 'template', 'cursor', 'limit')
  async emails(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', ['pending', 'sending', 'sent', 'failed', 'suppressed', 'expired'] as const, errors);
    const category = enumQuery(raw, 'category', ['security', 'transactional', 'marketing'] as const, errors);
    const template = patternQuery(raw, 'template', TEMPLATE, errors);
    const { limit, cursor } = this.pageQuery(raw, errors);
    const bind = JSON.stringify([status ?? null, category ?? null, template ?? null]);
    const before = this.before('adminListEmailDeliveries', bind, cursor, UUID);
    const r = await sql<EmailRow>`SELECT * FROM platform.admin_email_deliveries(${status ?? null}, ${category ?? null}, ${template ?? null},
      ${before}::uuid, ${limit + 1}::int)`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return this.paged('adminListEmailDeliveries', bind, r.rows, limit, (x) => x.id, (x) => ({
      id: x.id,
      category: x.category,
      template: x.template_code,
      toMasked: x.to_masked,
      status: x.status,
      attempts: x.attempts,
      reasonCode: x.reason_code,
      createdAt: x.created_at.toISOString(),
      nextAttemptAt: iso(x.next_attempt_at),
      validUntil: iso(x.not_after),
      sentAt: iso(x.sent_at),
      closedAt: iso(x.closed_at),
      retryJobRunId: x.retry_job_run_id,
    }));
  }

  @Get('sms')
  @AllowedQuery('status', 'cursor', 'limit')
  async sms(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', ['queued', 'sending', 'sent', 'failed', 'expired'] as const, errors);
    const { limit, cursor } = this.pageQuery(raw, errors);
    const bind = JSON.stringify([status ?? null]);
    const before = this.before('adminListSmsDeliveries', bind, cursor, UUID);
    const r = await sql<SmsRow>`SELECT * FROM platform.admin_sms_deliveries(${status ?? null}, ${before}::uuid, ${limit + 1}::int)`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return this.paged('adminListSmsDeliveries', bind, r.rows, limit, (x) => x.id, (x) => ({
      id: x.id,
      template: x.template_code,
      toMasked: x.to_masked,
      status: x.status,
      attempts: x.attempts,
      reasonCode: x.reason_code,
      createdAt: x.created_at.toISOString(),
      validUntil: x.not_after.toISOString(),
      sentAt: iso(x.sent_at),
      finishedAt: iso(x.finished_at),
    }));
  }

  @Get('iys')
  @AllowedQuery('status', 'cursor', 'limit')
  async iys(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', ['pending', 'synced', 'failed', 'not_applicable'] as const, errors);
    const { limit, cursor } = this.pageQuery(raw, errors);
    const bind = JSON.stringify([status ?? null]);
    const before = this.before('adminListIysDeliveries', bind, cursor, SEQ);
    const r = await sql<IysRow>`SELECT * FROM platform.admin_iys_deliveries(${status ?? null}, ${before}::bigint, ${limit + 1}::int)`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return this.paged('adminListIysDeliveries', bind, r.rows, limit, (x) => x.decision_seq, (x) => ({
      id: x.id,
      decision: x.decision,
      source: x.source,
      channel: x.channel,
      toMasked: x.to_masked,
      status: x.iys_status,
      decidedAt: x.decided_at.toISOString(),
      syncedAt: iso(x.synced_at),
    }));
  }

  // ---- Ortak ----

  private pageQuery(raw: Record<string, unknown>, errors: FieldError[]): { limit: number; cursor: string | undefined } {
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    return { limit, cursor };
  }

  private before(scope: string, bind: string, cursor: string | undefined, format: RegExp): string | null {
    if (cursor === undefined) return null;
    const keys = this.cursors.decode(scope, bind, cursor);
    const [key] = keys ?? [];
    if (keys?.length !== 1 || typeof key !== 'string' || !format.test(key)) throw invalidCursor();
    return key;
  }

  private paged<R, V>(scope: string, bind: string, rows: R[], limit: number, key: (r: R) => string, view: (r: R) => V) {
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode(scope, bind, [key(last)]) : null;
    return { items: page.map(view), page: { nextCursor, limit } };
  }
}
