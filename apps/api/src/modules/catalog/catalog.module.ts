import { Module } from '@nestjs/common';
import { PlaceRepository } from './place.repository.js';
import { PlacesController } from './places.controller.js';
import { RegionsController } from './regions.controller.js';
import { TagRepository } from './tag.repository.js';
import { TagsController } from './tags.controller.js';

/** Kullanıcı API'sinin (`/v1`) katalog denetleyicileri. Yazma arayüzleri yalnız api-admin'de kayıtlı olacak. */
@Module({
  controllers: [TagsController, RegionsController, PlacesController],
  providers: [TagRepository, PlaceRepository],
})
export class CatalogPublicModule {}
