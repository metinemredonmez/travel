// api süreci bileşimi: yalnız /v1, /r, /og denetleyicileri. backoffice ve /admin/v1 burada yüklenmez (40 §4.2).
import { Global, Module } from '@nestjs/common';
import {
  ASSISTANT_ACTOR_REFS,
  ASSISTANT_SAVED_ORIGINS,
  type AssistantActorRefs,
  AssistantPublicModule,
  type AssistantSavedOrigins,
} from './modules/assistant/index.js';
import { CatalogPublicModule } from './modules/catalog/index.js';
import { GeoOrigins, GeoPublicModule } from './modules/geo/index.js';
import { AccountNames, IdentityPublicModule, SAVED_ORIGIN_GEO, type SavedOriginGeo, SavedOrigins } from './modules/identity/index.js';
import { LedgerPublicModule } from './modules/ledger/index.js';
import { OutboundPublicModule } from './modules/outbound/index.js';
import { RADAR_SAVED_ORIGINS, RadarPublicModule, type RadarSavedOrigins } from './modules/radar/index.js';
import { TripsPublicModule } from './modules/trips/index.js';
import { WeatherPublicModule } from './modules/weather/index.js';
import { PlatformModule } from './platform/platform.module.js';

/**
 * Port bağlamaları: bağımlılık yönü izin vermeyen iki modül arasındaki tek bağlantı burada kurulur.
 * identity'nin kayıtlı çıkış noktası portu geo'nun çözümleyicisine, radar'ın kayıtlı çıkış noktası portu identity'nin
 * sahiplik kapsamlı okumasına bağlanır; assistant'ın kayıtlı çıkış noktası listesi de identity'nin sahiplik kapsamlı
 * listesine (yalnız kimlik ve etiket); AI defter kimliği identity'nin hesap okumasına (AI-03). Fabrika dönüş tipi uyumu derleme anında denetler (modüller birbirini içe
 * aktarmaz).
 */
@Global()
@Module({
  imports: [GeoPublicModule, IdentityPublicModule],
  providers: [
    { provide: SAVED_ORIGIN_GEO, useFactory: (geo: GeoOrigins): SavedOriginGeo => geo, inject: [GeoOrigins] },
    {
      provide: RADAR_SAVED_ORIGINS,
      useFactory: (origins: SavedOrigins): RadarSavedOrigins => ({ locate: (p, id) => origins.locate(p, id) }),
      inject: [SavedOrigins],
    },
    {
      provide: ASSISTANT_SAVED_ORIGINS,
      useFactory: (origins: SavedOrigins): AssistantSavedOrigins => ({
        list: async (p) => (p.kind === 'user' ? (await origins.list(p)).map((o) => ({ id: o.id, label: o.label })) : []),
      }),
      inject: [SavedOrigins],
    },
    {
      provide: ASSISTANT_ACTOR_REFS,
      useFactory: (accounts: AccountNames): AssistantActorRefs => ({ forUser: (id) => accounts.aiActorRef(id) }),
      inject: [AccountNames],
    },
  ],
  exports: [SAVED_ORIGIN_GEO, RADAR_SAVED_ORIGINS, ASSISTANT_SAVED_ORIGINS, ASSISTANT_ACTOR_REFS],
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
    RadarPublicModule,
    TripsPublicModule,
    LedgerPublicModule,
    AssistantPublicModule,
  ],
})
export class ApiModule {}
