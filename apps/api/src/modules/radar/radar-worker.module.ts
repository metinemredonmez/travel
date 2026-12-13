import { Module } from '@nestjs/common';
import { RadarRetentionHandler } from './retention.handler.js';

/** worker sürecindeki radar (41 §15): arama kayıtlarının saklama süresi. */
@Module({
  providers: [RadarRetentionHandler],
})
export class RadarWorkerModule {}
