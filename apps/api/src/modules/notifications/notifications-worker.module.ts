import { Module } from '@nestjs/common';
import type { WorkerConfig } from '../../platform/config.js';
import { WORKER_CONFIG } from '../../platform/tokens.js';
import { EmailSendHandler } from './email-send.handler.js';
import { EmailSweepHandler } from './email-sweep.handler.js';
import { FileMailTransport, MAIL_TRANSPORT, type MailTransport } from './mail-transport.js';
import { NotificationDigestHandler } from './digest.handler.js';
import { NoticeMailer } from './notice-mailer.js';
import { NotifyFanoutHandler } from './notify-fanout.handler.js';
import { PushDispatcher } from './push-dispatcher.js';
import { PushSendHandler } from './push-send.handler.js';
import { PUSH_TRANSPORT, pushTransport } from './push-transport.js';
import { SendmailMailTransport } from './sendmail-mail-transport.js';
import { SmtpMailTransport } from './smtp-mail-transport.js';

/**
 * worker sürecindeki notifications: e-posta gönderimi, takılan satır taraması, bildirim dağıtımı, günlük özet ve mobil
 * push (40 §12.2).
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
    { provide: PUSH_TRANSPORT, inject: [WORKER_CONFIG], useFactory: (c: WorkerConfig) => pushTransport(c.push) },
    PushDispatcher,
    PushSendHandler,
  ],
})
export class NotificationsWorkerModule {}
