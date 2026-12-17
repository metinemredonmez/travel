import { Module } from '@nestjs/common';
import { CatalogPublicModule } from '../catalog/index.js';
import { GeoPublicModule } from '../geo/index.js';
import { RadarPublicModule } from '../radar/index.js';
import { AiServiceClient } from './ai-client.js';
import { AssistantController } from './assistant.controller.js';
import { AiBudget } from './budget.js';
import { Assistant } from './assistant.js';
import { PlanNarrator } from './narrator.js';

/**
 * Kullanıcı API'sinin (`/v1`) assistant modülü (40 §4.1, 42 §3). Radar'dan anlatım kaynağını ve sorgu kurallarını,
 * katalogdan yayımlanmış bölge ve etiketleri, geo'dan ilçe adını okur; kayıtlı çıkış noktaları portla gelir
 * (ASSISTANT_SAVED_ORIGINS). ai servisine yalnız AiServiceClient portundan gider (servis JWT'si, maskeleme,
 * ayrıştırma, anlatım); bütçe ve maliyet defteri AI-03'te. Anlatım SSE olarak PlanNarrator'dan akar.
 */
@Module({
  imports: [RadarPublicModule, CatalogPublicModule, GeoPublicModule],
  controllers: [AssistantController],
  providers: [Assistant, PlanNarrator, AiServiceClient, AiBudget],
})
export class AssistantPublicModule {}
