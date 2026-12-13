// api süreci bileşimi: yalnız /v1, /r, /og denetleyicileri. backoffice ve /admin/v1 burada yüklenmez (40 §4.2).
import { Global, Module } from '@nestjs/common';
import { CatalogPublicModule } from './modules/catalog/index.js';
import { GeoOrigins, GeoPublicModule } from './modules/geo/index.js';
import { IdentityPublicModule, SAVED_ORIGIN_GEO, type SavedOriginGeo } from './modules/identity/index.js';
import { OutboundPublicModule } from './modules/outbound/index.js';
import { WeatherPublicModule } from './modules/weather/index.js';
import { PlatformModule } from './platform/platform.module.js';

/**
 * Port bağlamaları: bağımlılık yönü izin vermeyen iki modül arasındaki tek bağlantı burada kurulur.
 * identity'nin kayıtlı çıkış noktası portu geo'nun çözümleyicisine bağlanır; fabrika dönüş tipi uyumu derleme
 * anında denetler (iki modül birbirini içe aktarmaz).
 */
@Global()
@Module({
  imports: [GeoPublicModule],
  providers: [{ provide: SAVED_ORIGIN_GEO, useFactory: (geo: GeoOrigins): SavedOriginGeo => geo, inject: [GeoOrigins] }],
  exports: [SAVED_ORIGIN_GEO],
})
class PortBindingsModule {}

@Module({
  imports: [
    PlatformModule,
    PortBindingsModule,
    IdentityPublicModule,
    GeoPublicModule,
    CatalogPublicModule,
    OutboundPublicModule,
    WeatherPublicModule,
  ],
})
export class ApiModule {}
