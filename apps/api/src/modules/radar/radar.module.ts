import { Module } from '@nestjs/common';
import { CatalogPublicModule } from '../catalog/index.js';
import { GeoPublicModule } from '../geo/index.js';
import { WeatherPublicModule } from '../weather/index.js';
import { CatalogRadarEngine } from './catalog-engine.js';
import { RADAR_ENGINE } from './engine.js';
import { RadarSearchesController } from './searches.controller.js';
import { RadarSearches } from './searches.js';

/**
 * Kullanıcı API'sinin (`/v1`) radar modülü (40 §4.1). Katalogdan yalnız yayın okuma arayüzünü, geo'dan çıkış
 * noktası ve sürüş süresini, weather'dan tahmini, outbound'dan plan kartı bağlantılarını (global modül) kullanır.
 * Kayıtlı çıkış noktası portunu (RADAR_SAVED_ORIGINS) süreç bileşimi bağlar. Plan üretim hattı RADAR_ENGINE
 * arkasındadır (RAD-B: katalog motoru).
 */
@Module({
  imports: [GeoPublicModule, CatalogPublicModule, WeatherPublicModule],
  controllers: [RadarSearchesController],
  providers: [RadarSearches, CatalogRadarEngine, { provide: RADAR_ENGINE, useExisting: CatalogRadarEngine }],
})
export class RadarPublicModule {}
