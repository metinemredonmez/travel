import { Module } from '@nestjs/common';
import { DistrictsController } from './districts.controller.js';
import { DistrictRepository } from './districts.js';
import { GeoOrigins } from './origins.js';
import { ReachAreas } from './reach.js';
import { TravelTimeRepository } from './travel-time-repository.js';
import { TravelTimes } from './travel-times.js';

/**
 * Kullanıcı API'sinin (`/v1`) geo modülü: ilçe sözlüğü araması ve çıkış noktası çözümleme (H3 r8).
 * Yalnız platforma bağlıdır (40 §4.2). Çıkış noktasına ihtiyaç duyan modüller (identity: kayıtlı çıkış noktası)
 * geo'yu içe aktarmaz; kendi portunu tanımlar, süreç bileşimi GeoOrigins'i o porta bağlar.
 * Sürüş süresi (`TravelTimes`, GEO-02) radar ve grup radarı için dışa açılır (40 §4.2: radar → geo izinli);
 * ön hesap ve saklama yalnız worker'da (worker.ts). Menzil alanını (`ReachAreas`, RAD-10) yalnız radar kullanır.
 */
@Module({
  controllers: [DistrictsController],
  providers: [DistrictRepository, GeoOrigins, TravelTimeRepository, TravelTimes, ReachAreas],
  exports: [GeoOrigins, TravelTimes, ReachAreas],
})
export class GeoPublicModule {}
