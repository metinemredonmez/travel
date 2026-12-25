import { Module } from '@nestjs/common';
import { PublicPhotoModule } from '../media/index.js';
import { NatureAlertsController } from './nature-alerts.controller.js';
import { PhotosController } from './photos.controller.js';
import { PlaceDetails } from './place-details.js';
import { PlaceQuestionsController } from './place-questions.controller.js';
import { PlaceReports } from './place-reports.js';
import { CatalogRadarReads } from './radar-reads.js';
import { PlaceRepository } from './place.repository.js';
import { PlacesController } from './places.controller.js';
import { RegionsController } from './regions.controller.js';
import { PlaceReportsController } from './reports.controller.js';
import { TagRepository } from './tag.repository.js';
import { TagsController } from './tags.controller.js';

/**
 * Kullanıcı API'sinin (`/v1`) katalog denetleyicileri. Kullanıcı tarafında yazma yalnız "Bu bilgi yanlış"
 * bildirimi (yalnız ekleme) ve soru-cevabın konu sayacıdır; katalog verisini değiştiren arayüzler yalnız api-admin'de kayıtlı olacak.
 * Radar'a yalnız yayın görünümlerini okuyan arayüz açılır (CatalogRadarReads).
 */
@Module({
  imports: [PublicPhotoModule],
  controllers: [TagsController, RegionsController, PlacesController, PhotosController, NatureAlertsController, PlaceReportsController, PlaceQuestionsController],
  providers: [TagRepository, PlaceRepository, PlaceDetails, PlaceReports, CatalogRadarReads],
  exports: [CatalogRadarReads],
})
export class CatalogPublicModule {}
