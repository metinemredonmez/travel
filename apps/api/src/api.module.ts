// api süreci bileşimi: yalnız /v1, /r, /og denetleyicileri. backoffice ve /admin/v1 burada yüklenmez (40 §4.2).
import { Module } from '@nestjs/common';
import { CatalogPublicModule } from './modules/catalog/index.js';
import { IdentityPublicModule } from './modules/identity/index.js';
import { OutboundPublicModule } from './modules/outbound/index.js';
import { PlatformModule } from './platform/platform.module.js';

@Module({
  imports: [PlatformModule, IdentityPublicModule, CatalogPublicModule, OutboundPublicModule],
})
export class ApiModule {}
