import { Module } from '@nestjs/common';
import { TravelTimeInvalidateHandler } from './invalidate.handler.js';
import { TravelMatrixPrewarmHandler } from './prewarm.handler.js';
import { TravelTimeRepository } from './travel-time-repository.js';

/** worker sürecindeki geo (40 §10.2, §12.2): gece süre ön hesabı, saklama, konum değişikliğinde silme. */
@Module({
  providers: [TravelTimeRepository, TravelMatrixPrewarmHandler, TravelTimeInvalidateHandler],
})
export class GeoWorkerModule {}
