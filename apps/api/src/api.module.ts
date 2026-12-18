// api süreci bileşimi: yalnız /v1, /r, /og denetleyicileri. backoffice ve /admin/v1 burada yüklenmez (40 §4.2).
import { Global, Module } from '@nestjs/common';
import {
  ASSISTANT_ACTOR_REFS,
  ASSISTANT_SAVED_ORIGINS,
  ASSISTANT_TRIP_DECISIONS,
  type AssistantActorRefs,
  AssistantPublicModule,
  type AssistantSavedOrigins,
  type AssistantTripDecisions,
} from './modules/assistant/index.js';
import { CatalogPublicModule } from './modules/catalog/index.js';
import { GeoOrigins, GeoPublicModule } from './modules/geo/index.js';
import { AccountNames, IdentityPublicModule, SAVED_ORIGIN_GEO, type SavedOriginGeo, SavedOrigins } from './modules/identity/index.js';
import { LedgerPublicModule } from './modules/ledger/index.js';
import { OutboundPublicModule } from './modules/outbound/index.js';
import { RADAR_SAVED_ORIGINS, RadarPublicModule, type RadarSavedOrigins } from './modules/radar/index.js';
import { TripAiActions, TripDecisionDigests, TripsPublicModule } from './modules/trips/index.js';
import { WeatherPublicModule } from './modules/weather/index.js';
import { AuditRecorder } from './platform/audit.js';
import type { Db } from './platform/database.js';
import { PlatformModule } from './platform/platform.module.js';
import { DATABASE } from './platform/tokens.js';

/**
 * Port bağlamaları: bağımlılık yönü izin vermeyen iki modül arasındaki tek bağlantı burada kurulur.
 * identity'nin kayıtlı çıkış noktası portu geo'nun çözümleyicisine, radar'ın kayıtlı çıkış noktası portu identity'nin
 * sahiplik kapsamlı okumasına bağlanır; assistant'ın kayıtlı çıkış noktası listesi de identity'nin sahiplik kapsamlı
 * listesine (yalnız kimlik ve etiket); AI defter kimliği ve kişisel AI anahtarı identity'nin hesap okumasına (AI-03,
 * BE-A G-02); karar özetinin oylama toplamları ve AI işlem kaydı trips'in plan okuma yetkili okumasına (AI-04, G-02;
 * yalnız veritabanına ve denetim kaydına bağlı, trips modülünü yüklemez). Fabrika dönüş tipi uyumu derleme anında denetler (modüller birbirini içe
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
      useFactory: (accounts: AccountNames): AssistantActorRefs => ({
        forUser: (id) => accounts.aiActorRef(id),
        aiEnabled: (id) => accounts.aiEnabled(id),
      }),
      inject: [AccountNames],
    },
    {
      provide: ASSISTANT_TRIP_DECISIONS,
      useFactory: (db: Db, audit: AuditRecorder): AssistantTripDecisions => {
        const digests = new TripDecisionDigests(db);
        const actions = new TripAiActions(db, audit);
        return {
          digest: (p, id) => digests.digest(p, id),
          recorded: (p, id, feature, factsDigest) => actions.recorded(p, id, feature, factsDigest),
          record: (p, id, action) => actions.record(p, id, action),
        };
      },
      inject: [DATABASE, AuditRecorder],
    },
  ],
  exports: [SAVED_ORIGIN_GEO, RADAR_SAVED_ORIGINS, ASSISTANT_SAVED_ORIGINS, ASSISTANT_ACTOR_REFS, ASSISTANT_TRIP_DECISIONS],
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
