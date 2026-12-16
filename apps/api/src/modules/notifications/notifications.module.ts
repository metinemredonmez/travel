import { Module } from '@nestjs/common';
import { EmailOutbox } from './email-outbox.js';
import { InboxController } from './inbox.controller.js';
import { Inbox } from './inbox.js';

/**
 * api sürecindeki notifications: e-posta kutusuna yazma (40 §4.2 `email.enqueueTransactional`) ve uygulama içi
 * bildirim kutusu (NOT-01: listeleme, okundu işareti). Bildirimleri worker'daki `notify-fanout` yazar.
 * Gönderim, kuyruk ve taşıyıcı burada YOK; onlar worker.ts'teki NotificationsWorkerModule'de.
 */
@Module({
  controllers: [InboxController],
  providers: [EmailOutbox, Inbox],
  exports: [EmailOutbox],
})
export class NotificationsPublicModule {}
