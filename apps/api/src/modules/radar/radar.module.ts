import { Module } from '@nestjs/common';
import { CatalogPublicModule } from '../catalog/index.js';
import { GeoPublicModule } from '../geo/index.js';
import { PendingRadarEngine, RADAR_ENGINE } from './engine.js';
import { RadarSearchesController } from './searches.controller.js';
import { RadarSearches } from './searches.js';

/**
 * Kullanıcı API'sinin (`/v1`) radar modülü (40 §4.1). Katalogdan yalnız yayın okuma arayüzünü, geo'dan çıkış
 * noktası çözümlemesini kullanır. Kayıtlı çıkış noktası portunu (RADAR_SAVED_ORIGINS) süreç bileşimi bağlar.
 * Plan üretim hattı RADAR_ENGINE arkasındadır; aday üretimi (RAD-B) gelene kadar yer tutucu plan üretmez.
 */
@Module({
  imports: [GeoPublicModule, CatalogPublicModule],
  controllers: [RadarSearchesController],
  providers: [RadarSearches, { provide: RADAR_ENGINE, useClass: PendingRadarEngine }],
})
export class RadarPublicModule {}
