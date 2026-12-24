import { Module } from '@nestjs/common';
import { ProviderGateway } from './providers/gateway.js';
import { ProviderRequestHandler } from './providers/request.handler.js';
import { ProviderStore } from './providers/store.js';
import { ProviderSyncHandler } from './providers/sync.handler.js';

/** worker sürecindeki outbound (ADM-18): dış ürün sağlayıcısına çıkan tek yer. HTTP denetleyicisi yok. */
@Module({
  providers: [ProviderGateway, ProviderStore, ProviderRequestHandler, ProviderSyncHandler],
})
export class OutboundWorkerModule {}
