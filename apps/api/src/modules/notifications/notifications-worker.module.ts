import { Module } from '@nestjs/common';
import type { WorkerConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { DATABASE, WORKER_CONFIG } from '../../platform/tokens.js';
import { AccountDeletionNoticeHandler } from './account-deletion-notice.js';
import { EmailSendHandler } from './email-send.handler.js';
import { EmailSweepHandler } from './email-sweep.handler.js';
import { FileMailTransport, MAIL_TRANSPORT, type MailTransport } from './mail-transport.js';
import { NotificationDigestHandler } from './digest.handler.js';
import { FreshnessDigestHandler } from './freshness-digest.handler.js';
import { NoticeMailer } from './notice-mailer.js';
import { NotifyFanoutHandler } from './notify-fanout.handler.js';
import { PushDispatcher } from './push-dispatcher.js';
import { PushSendHandler } from './push-send.handler.js';
import { PUSH_TRANSPORT, pushTransport } from './push-transport.js';
import { ReportAlertHandler, ReportAlerts, ReportSlaWatchHandler } from './report-alerts.js';
import { SendmailMailTransport } from './sendmail-mail-transport.js';
import { SmsSendHandler } from './sms-send.handler.js';
import { createSmsTransport } from './sms-providers.js';
import { SMS_TRANSPORT } from './sms-transport.js';
import { SmtpMailTransport } from './smtp-mail-transport.js';
import { WaitlistInviteHandler } from './waitlist-invite.js';

/**
 * worker sürecindeki notifications: e-posta gönderimi, takılan satır taraması, bildirim dağıtımı, günlük özet, haftalık
 * tazelik özeti, bildirim kuyruğunun uyarıları, bekleme listesi daveti, destekten silinen hesabın haberi, mobil push ve panel giriş kodu SMS'i (40 §12.2).
 */
@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [WORKER_CONFIG],
      useFactory: (c: WorkerConfig): MailTransport => {
        if (c.mail.transport === 'sendmail') return new SendmailMailTransport(c.mail);
        if (c.mail.transport === 'smtp') return new SmtpMailTransport(c.mail);
        return new FileMailTransport(c.mail);
      },
    },
    EmailSendHandler,
    EmailSweepHandler,
    NoticeMailer,
    NotifyFanoutHandler,
    NotificationDigestHandler,
    FreshnessDigestHandler,
    ReportAlerts,
    ReportAlertHandler,
    ReportSlaWatchHandler,
    WaitlistInviteHandler,
    AccountDeletionNoticeHandler,
    { provide: PUSH_TRANSPORT, inject: [WORKER_CONFIG], useFactory: (c: WorkerConfig) => pushTransport(c.push) },
    PushDispatcher,
    PushSendHandler,
    // Panel giriş kodu SMS'i (ADM-15): sağlayıcı seçilene kadar `none` (K9), yerel/CI'de dosya.
    // ADM-16: `configured` taşıyıcı sağlayıcıyı panelden girilen ayardan okur (platform.sms_provider_config()).
    { provide: SMS_TRANSPORT, inject: [WORKER_CONFIG, DATABASE], useFactory: (c: WorkerConfig, db: Db) => createSmsTransport(c, db) },
    SmsSendHandler,
  ],
})
export class NotificationsWorkerModule {}
