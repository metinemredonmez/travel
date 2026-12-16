import { Module } from '@nestjs/common';
import { DevicesController } from './devices.controller.js';
import { Devices } from './devices.js';
import { EmailOutbox } from './email-outbox.js';
import { InboxController } from './inbox.controller.js';
import { Inbox } from './inbox.js';

/**
 * api sürecindeki notifications: e-posta kutusuna yazma (40 §4.2 `email.enqueueTransactional`) ve uygulama içi
 * bildirim kutusu (NOT-01: listeleme, okundu işareti) ve mobil push cihaz kaydı (NOT-03). Bildirimleri worker'daki
 * `notify-fanout`, push'u `push-send` üretir.
 * Gönderim, kuyruk ve taşıyıcı burada YOK; onlar worker.ts'teki NotificationsWorkerModule'de.
 */
@Module({
  controllers: [InboxController, DevicesController],
  providers: [Devices, EmailOutbox, Inbox],
  exports: [EmailOutbox],
})
export class NotificationsPublicModule {}
