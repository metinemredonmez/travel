import { Module } from '@nestjs/common';
import { CatalogPublicModule } from '../catalog/index.js';
import { RadarPublicModule } from '../radar/index.js';
import { TripsController } from './trips.controller.js';
import { Trips } from './trips.js';

/**
 * Kullanıcı API'sinin (`/v1`) grup planı modülü (40 §4.1). Radar'dan yalnız plan kaynağını (RadarTripSources),
 * katalogdan yalnız yayındaki bölge adını, identity'den (global) yalnız hesabın görünen adını kullanır. Yetki
 * politikası ve durum makinesi policy.ts'te; spec'in rol ve durum kapılarından beslenir.
 */
@Module({
  imports: [CatalogPublicModule, RadarPublicModule],
  controllers: [TripsController],
  providers: [Trips],
})
export class TripsPublicModule {}
