import { Module } from '@nestjs/common';
import { PublicPhotoModule, UserUploadModule } from '../media/index.js';
import { BusinessChanges } from './business/business-changes.js';
import { BusinessClaims } from './business/business-claims.js';
import { BusinessController } from './business/business.controller.js';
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
 * bildirimi (yalnız ekleme), soru-cevabın konu sayacı ile işletme başvurusu ve önerisidir (G-107; kendi tabloları, hiçbiri kendiliğinden yayımlanmaz); katalog verisini değiştiren arayüzler yalnız api-admin'de kayıtlı olacak.
 * Radar'a yalnız yayın görünümlerini okuyan arayüz açılır (CatalogRadarReads).
 */
@Module({
  imports: [PublicPhotoModule, UserUploadModule],
  controllers: [TagsController, RegionsController, PlacesController, PhotosController, NatureAlertsController, PlaceReportsController, PlaceQuestionsController, BusinessController],
  providers: [TagRepository, PlaceRepository, PlaceDetails, PlaceReports, CatalogRadarReads, BusinessClaims, BusinessChanges],
  exports: [CatalogRadarReads],
})
export class CatalogPublicModule {}
