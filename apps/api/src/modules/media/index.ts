// media modülünün dışa açık yüzü (40 §4.2): depo, bilet ve türler. Görüntü çözen kod (image-processor) ve kuyruk
// işleyicileri burada yoktur; yalnız worker sürecinde yüklenir (worker.ts; FIL-02).
import { Module } from '@nestjs/common';
import type { AdminConfig, ApiConfig } from '../../platform/config.js';
import { ADMIN_CONFIG, API_CONFIG } from '../../platform/tokens.js';
import { FileMediaStore, MEDIA_STORE, type MediaStore } from './media-store.js';
import { MediaTickets, mediaTicketKey } from './media-tickets.js';
import { PublicPhotos } from './public-photos.js';
import { UserUploads } from './user-uploads.js';

export { extensionOf, MEDIA_STORE, type MediaStore, MediaStoreFullError, MediaTooLargeError, newQuarantineKey } from './media-store.js';
export { DOWNLOAD_TICKET_SECONDS, MediaTickets, UPLOAD_TICKET_SECONDS } from './media-tickets.js';
export { MAX_BUSINESS_DOCUMENT_BYTES, MAX_MEDIA_BYTES, MEDIA_KINDS, MEDIA_MIMES, type MediaKind, type MediaMime, PHOTO_SIZES, type PhotoSize, type RejectReason } from './media-types.js';
export { PublicPhotos } from './public-photos.js';
export { declaredImage, receiveFile } from './receive.js';
export { UserUploads } from './user-uploads.js';

/** api-admin sürecinde medya deposu ve biletler (ADM-03). */
@Module({
  providers: [
    { provide: MEDIA_STORE, inject: [ADMIN_CONFIG], useFactory: (c: AdminConfig): MediaStore => new FileMediaStore(c.mediaStoreDir) },
    { provide: MediaTickets, inject: [ADMIN_CONFIG], useFactory: (c: AdminConfig) => new MediaTickets(mediaTicketKey(c.pepper)) },
  ],
  exports: [MEDIA_STORE, MediaTickets],
})
export class MediaStorageModule {}

/** api sürecinde yayındaki fotoğrafların salt okunur yüzü (PLC-01 AC3). */
@Module({
  providers: [{ provide: PublicPhotos, inject: [API_CONFIG], useFactory: (c: ApiConfig) => new PublicPhotos(c) }],
  exports: [PublicPhotos],
})
export class PublicPhotoModule {}

/** api sürecinde işletme belgesinin karantinaya yazma yüzü (G-107). */
@Module({
  providers: [{ provide: UserUploads, inject: [API_CONFIG], useFactory: (c: ApiConfig) => new UserUploads(c) }],
  exports: [UserUploads],
})
export class UserUploadModule {}
