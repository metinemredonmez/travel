// Bildirim kuyruğunun uyarıları (ADM-06 AC3; LOG-01, BUS-05; 40 §12.2):
// - `report-alert`: resmî yazı kaydedilince ve belge sorunu (p1) bildirilince hemen.
// - `report-sla-watch`: 15 dakikada bir; resmî yazıda 12. saatte uyarı, 20. saatte alarm, süre dolunca bir ileti daha.
//   Birden çok eşik geçilmişse yalnız en ilerisi gönderilir.
// - Belge sorunu bildirimi herkese açıktır: 15 dakikada en çok bir ileti yazılır, aradakiler sonraki süpürmede tek iletide
//   birleşir. Uyarının iletilerinden hiçbiri gidemediyse süpürme uyarıyı yeniden yazar (0084; RES-01, LOG-03).
// Uyarının kaydı ile iletiler aynı transaction'da: aynı uyarı ikinci kez gönderilmez, kaydı olmayan ileti çıkmaz. Alıcı yoksa
// uyarı işaretlenmez; kişi atanınca bir sonraki çalışmada gönderilir. İletide tesis adı, bildirim metni ve kişi yok (DAT-01):
// yalnız tür, süre ve panel adresi. Alıcının yetkisi ve bildirimin açık olduğu gönderimden hemen önce yeniden sorulur
// (email-send).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { EmailKeys } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE, EMAIL_KEYS } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { addressHmac } from './address.js';

export const REPORT_ALERT_TEMPLATE = 'admin_report_alert';
export const REPORT_ALERTS = ['received', 'warning', 'alarm', 'breached'] as const;
/** Bu süreden sonra ileti bayattır: bir sonraki eşik zaten yeni ileti yazar. */
const VALID_HOURS = 4;
/** E-posta kutusunun yükü 4 KB; kalanlar sayıyla yazılır. */
const MAX_ALERTS = 15;

export interface ReportAlert {
  reportId: string;
  alert: (typeof REPORT_ALERTS)[number];
  official: boolean;
  receivedAt: string;
  dueAt: string;
}

interface AlertRow {
  report: string;
  alert: ReportAlert['alert'];
  official: boolean;
  received_at: Date;
  due_at: Date;
}

@Injectable()
export class ReportAlerts {
  private readonly logger = new Logger('ReportAlerts');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(EMAIL_KEYS) private readonly keys: EmailKeys,
    private readonly outbox: Outbox,
  ) {}

  /** `reportId`: yeni gelen bildirimin ilk haberi. Boşsa süpürme: süreler, bekleyen ilk haberler, gidemeyenler. Dönen: yazılan ileti sayısı. */
  async send(reportId: string | null): Promise<number> {
    const out = await this.db.transaction().execute(async (trx) => {
      const { rows: admins } = await sql<{ admin_user_id: string; email: string }>`SELECT * FROM identity.admin_report_recipients()`.execute(trx);
      if (admins.length === 0) return { alerts: 0, mails: 0 };
      const mails = admins.map(() => uuidv7());
      const { rows } = await sql<AlertRow>`SELECT * FROM catalog.claim_report_alerts(${reportId}::uuid, ${mails}::uuid[])`.execute(trx);
      if (rows.length === 0) return { alerts: 0, mails: 0 };
      const alerts: ReportAlert[] = rows.map((r) => ({
        reportId: r.report,
        alert: r.alert,
        official: r.official,
        receivedAt: r.received_at.toISOString(),
        dueAt: r.due_at.toISOString(),
      }));
      const payload = JSON.stringify({ alerts: alerts.slice(0, MAX_ALERTS), more: Math.max(0, alerts.length - MAX_ALERTS) });
      const batch = uuidv7();
      for (const [i, admin] of admins.entries()) {
        const id = mails[i] as string;
        await trx
          .insertInto('notifications.email_outbox')
          .values({
            id,
            category: 'transactional',
            to_address: admin.email,
            to_address_hmac: addressHmac(this.keys.addressHmacKey, admin.email),
            template_code: REPORT_ALERT_TEMPLATE,
            template_version: '1',
            payload,
            dedupe_key: `report-alert:${batch}:${admin.admin_user_id}`,
            not_after: sql<Date>`now() + make_interval(hours => ${VALID_HOURS})`,
          })
          .execute();
        await this.outbox.add(trx, 'email.queued', id, { emailOutboxId: id, category: 'transactional' });
      }
      return { alerts: alerts.length, mails: admins.length };
    });
    if (out.alerts > 0) this.logger.log({ event: 'report.alerts', alerts: out.alerts, recipients: out.mails });
    return out.mails;
  }
}

@Injectable()
export class ReportAlertHandler implements JobHandler<'report-alert'>, OnModuleInit {
  readonly queue = 'report-alert' as const;

  constructor(
    private readonly alerts: ReportAlerts,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle({ reportId }: { reportId: string }): Promise<void> {
    await this.alerts.send(reportId);
  }
}

@Injectable()
export class ReportSlaWatchHandler implements JobHandler<'report-sla-watch'>, OnModuleInit {
  readonly queue = 'report-sla-watch' as const;

  constructor(
    private readonly alerts: ReportAlerts,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    await this.alerts.send(null);
  }
}
