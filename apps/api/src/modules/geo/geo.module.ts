import { Module } from '@nestjs/common';
import { DistrictsController } from './districts.controller.js';
import { DistrictRepository } from './districts.js';
import { GeoOrigins } from './origins.js';

/**
 * Kullanıcı API'sinin (`/v1`) geo modülü: ilçe sözlüğü araması ve çıkış noktası çözümleme (H3 r8).
 * Yalnız platforma bağlıdır (40 §4.2). Çıkış noktasına ihtiyaç duyan modüller (identity: kayıtlı çıkış noktası)
 * geo'yu içe aktarmaz; kendi portunu tanımlar, süreç bileşimi GeoOrigins'i o porta bağlar.
 */
@Module({
  controllers: [DistrictsController],
  providers: [DistrictRepository, GeoOrigins],
  exports: [GeoOrigins],
})
export class GeoPublicModule {}
