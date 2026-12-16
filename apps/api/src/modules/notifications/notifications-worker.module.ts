import { Module } from '@nestjs/common';
import type { WorkerConfig } from '../../platform/config.js';
import { WORKER_CONFIG } from '../../platform/tokens.js';
import { EmailSendHandler } from './email-send.handler.js';
import { EmailSweepHandler } from './email-sweep.handler.js';
import { FileMailTransport, MAIL_TRANSPORT } from './mail-transport.js';
import { NotificationDigestHandler } from './digest.handler.js';
import { NoticeMailer } from './notice-mailer.js';
import { NotifyFanoutHandler } from './notify-fanout.handler.js';

/** worker sürecindeki notifications: e-posta gönderimi, takılan satır taraması, bildirim dağıtımı ve günlük özet (40 §12.2). */
@Module({
  providers: [
    { provide: MAIL_TRANSPORT, inject: [WORKER_CONFIG], useFactory: (c: WorkerConfig) => new FileMailTransport(c.mail) },
    EmailSendHandler,
    EmailSweepHandler,
    NoticeMailer,
    NotifyFanoutHandler,
    NotificationDigestHandler,
  ],
})
export class NotificationsWorkerModule {}
