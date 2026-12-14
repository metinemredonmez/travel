import { Module } from '@nestjs/common';
import { CatalogPublicModule } from '../catalog/index.js';
import { RadarPublicModule } from '../radar/index.js';
import { InvitesController, TripInvitesController } from './invites.controller.js';
import { TripInvites } from './invites.js';
import { TripJoins } from './join.js';
import { TripsController } from './trips.controller.js';
import { Trips } from './trips.js';

/**
 * Kullanıcı API'sinin (`/v1`) grup planı modülü (40 §4.1). Radar'dan yalnız plan kaynağını (RadarTripSources),
 * katalogdan yalnız yayındaki bölge adını, identity'den (global) yalnız hesabın görünen adını kullanır. Yetki
 * politikası ve durum makinesi policy.ts'te; spec'in rol ve durum kapılarından beslenir. Davet linki (GRP-02)
 * invites.ts'te; davetle katılım ve misafir oturumu (GRP-03) join.ts'te, oturumu identity'nin GuestSessions'ı açar.
 */
@Module({
  imports: [CatalogPublicModule, RadarPublicModule],
  controllers: [TripsController, TripInvitesController, InvitesController],
  providers: [Trips, TripInvites, TripJoins],
})
export class TripsPublicModule {}
