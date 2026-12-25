import { Module } from '@nestjs/common';
import type { WorkerConfig } from '../../platform/config.js';
import { WORKER_CONFIG } from '../../platform/tokens.js';
import { MediaImageProcessor } from './image-processor.js';
import { MediaProcessHandler } from './media-process.handler.js';
import { FileMediaStore, MEDIA_STORE, type MediaStore } from './media-store.js';
import { MediaSweepHandler } from './media-sweep.handler.js';

/** worker sürecindeki media (ADM-03): karantina taraması, yeniden kodlama ve depo süpürmesi. */
@Module({
  providers: [
    { provide: MEDIA_STORE, inject: [WORKER_CONFIG], useFactory: (c: WorkerConfig): MediaStore => new FileMediaStore(c.mediaStoreDir) },
    { provide: MediaImageProcessor, inject: [WORKER_CONFIG], useFactory: (c: WorkerConfig) => new MediaImageProcessor(c.mediaImageSocket) },
    MediaProcessHandler,
    MediaSweepHandler,
  ],
})
export class MediaWorkerModule {}
