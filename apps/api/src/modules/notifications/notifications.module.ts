import { Module } from '@nestjs/common';
import { EmailOutbox } from './email-outbox.js';

/**
 * api sürecindeki notifications: yalnız e-posta kutusuna yazma (40 §4.2 `email.enqueueTransactional`).
 * Gönderim, kuyruk ve taşıyıcı burada YOK; onlar worker.ts'teki NotificationsWorkerModule'de.
 */
@Module({
  providers: [EmailOutbox],
  exports: [EmailOutbox],
})
export class NotificationsPublicModule {}
