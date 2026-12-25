import { Module } from '@nestjs/common';
import { NatureAlertsController } from './nature-alerts.controller.js';
import { PlaceReports } from './place-reports.js';
import { CatalogRadarReads } from './radar-reads.js';
import { PlaceRepository } from './place.repository.js';
import { PlacesController } from './places.controller.js';
import { RegionsController } from './regions.controller.js';
import { PlaceReportsController } from './reports.controller.js';
import { TagRepository } from './tag.repository.js';
import { TagsController } from './tags.controller.js';

/**
 * Kullanıcı API'sinin (`/v1`) katalog denetleyicileri. Kullanıcı tarafında tek yazma "Bu bilgi yanlış"
 * bildirimidir (yalnız ekleme); katalog verisini değiştiren arayüzler yalnız api-admin'de kayıtlı olacak.
 * Radar'a yalnız yayın görünümlerini okuyan arayüz açılır (CatalogRadarReads).
 */
@Module({
  controllers: [TagsController, RegionsController, PlacesController, NatureAlertsController, PlaceReportsController],
  providers: [TagRepository, PlaceRepository, PlaceReports, CatalogRadarReads],
  exports: [CatalogRadarReads],
})
export class CatalogPublicModule {}
