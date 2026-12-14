import { Module } from '@nestjs/common';
import { PollCloseHandler } from './poll-close.handler.js';

/** worker sürecindeki trips: son tarihi gelen oylamaların kapatılması (GRP-06 AC4). HTTP arayüzü yok. */
@Module({
  providers: [PollCloseHandler],
})
export class TripsWorkerModule {}
