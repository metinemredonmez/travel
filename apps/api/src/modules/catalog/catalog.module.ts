import { Module } from '@nestjs/common';
import { TagRepository } from './tag.repository.js';
import { TagsController } from './tags.controller.js';

/** Kullanıcı API'sinin (`/v1`) katalog denetleyicileri. Yazma arayüzleri yalnız api-admin'de kayıtlı olacak. */
@Module({
  controllers: [TagsController],
  providers: [TagRepository],
})
export class CatalogPublicModule {}
