// media modülünün dışa açık yüzü (40 §4.2): depo, bilet ve türler. Görüntü çözen kod (image-processor) ve kuyruk
// işleyicileri burada yoktur; yalnız worker sürecinde yüklenir (worker.ts; FIL-02).
import { Module } from '@nestjs/common';
import type { AdminConfig } from '../../platform/config.js';
import { ADMIN_CONFIG } from '../../platform/tokens.js';
import { FileMediaStore, MEDIA_STORE, type MediaStore } from './media-store.js';
import { MediaTickets, mediaTicketKey } from './media-tickets.js';

export { extensionOf, MEDIA_STORE, type MediaStore, MediaStoreFullError, MediaTooLargeError, newQuarantineKey } from './media-store.js';
export { DOWNLOAD_TICKET_SECONDS, MediaTickets, UPLOAD_TICKET_SECONDS } from './media-tickets.js';
export { MAX_MEDIA_BYTES, MEDIA_KINDS, MEDIA_MIMES, type MediaKind, type MediaMime, type RejectReason } from './media-types.js';

/** api-admin sürecinde medya deposu ve biletler (ADM-03). */
@Module({
  providers: [
    { provide: MEDIA_STORE, inject: [ADMIN_CONFIG], useFactory: (c: AdminConfig): MediaStore => new FileMediaStore(c.mediaStoreDir) },
    { provide: MediaTickets, inject: [ADMIN_CONFIG], useFactory: (c: AdminConfig) => new MediaTickets(mediaTicketKey(c.pepper)) },
  ],
  exports: [MEDIA_STORE, MediaTickets],
})
export class MediaStorageModule {}
