import { Module } from '@nestjs/common';
import { PlaceListingHandler } from './place-listing.handler.js';
import { PollCloseHandler } from './poll-close.handler.js';

/**
 * worker sürecindeki trips: son tarihi gelen oylamaların kapatılması (GRP-06 AC4) ve karardaki tesis yayından kalkınca
 * ya da geri gelince organizatör bildirimi olayı (GRP-08 AC3). HTTP arayüzü yok.
 */
@Module({
  providers: [PollCloseHandler, PlaceListingHandler],
})
export class TripsWorkerModule {}
