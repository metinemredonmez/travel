import { Module } from '@nestjs/common';
import { CatalogPublicModule } from '../catalog/index.js';
import { GeoPublicModule } from '../geo/index.js';
import { RadarPublicModule } from '../radar/index.js';
import { AiServiceClient } from './ai-client.js';
import { AssistantController } from './assistant.controller.js';
import { Assistant } from './assistant.js';

/**
 * Kullanıcı API'sinin (`/v1`) assistant modülü (40 §4.1, 42 §3). Radar'dan anlatım kaynağını ve sorgu kurallarını,
 * katalogdan yayımlanmış bölge ve etiketleri, geo'dan ilçe adını okur; kayıtlı çıkış noktaları portla gelir
 * (ASSISTANT_SAVED_ORIGINS). ai servisine yalnız AiServiceClient portundan gider (servis JWT'si, maskeleme,
 * ayrıştırma); anlatım AI-02'de, bütçe ve maliyet defteri AI-03'te.
 */
@Module({
  imports: [RadarPublicModule, CatalogPublicModule, GeoPublicModule],
  controllers: [AssistantController],
  providers: [Assistant, AiServiceClient],
})
export class AssistantPublicModule {}
