import { Module } from '@nestjs/common';
import type { WorkerConfig } from '../../platform/config.js';
import { WORKER_CONFIG } from '../../platform/tokens.js';
import { EmailSendHandler } from './email-send.handler.js';
import { EmailSweepHandler } from './email-sweep.handler.js';
import { FileMailTransport, MAIL_TRANSPORT } from './mail-transport.js';
import { NotifyFanoutHandler } from './notify-fanout.handler.js';

/** worker sürecindeki notifications: e-posta gönderimi, takılan satır taraması ve bildirim dağıtımı (40 §12.2). */
@Module({
  providers: [
    { provide: MAIL_TRANSPORT, inject: [WORKER_CONFIG], useFactory: (c: WorkerConfig) => new FileMailTransport(c.mail) },
    EmailSendHandler,
    EmailSweepHandler,
    NotifyFanoutHandler,
  ],
})
export class NotificationsWorkerModule {}
