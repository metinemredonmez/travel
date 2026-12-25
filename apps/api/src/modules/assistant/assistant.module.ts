import { Module } from '@nestjs/common';
import { CatalogPublicModule } from '../catalog/index.js';
import { GeoPublicModule } from '../geo/index.js';
import { RadarPublicModule } from '../radar/index.js';
import { AiServiceClient } from './ai-client.js';
import { AiStateReporter } from './ai-state-reporter.js';
import { AssistantController } from './assistant.controller.js';
import { AiBudget } from './budget.js';
import { Assistant } from './assistant.js';
import { DecisionSummaryController } from './decision-summary.controller.js';
import { DecisionSummarizer } from './decision-summarizer.js';
import { NarrationBreaker } from './narration-breaker.js';
import { PlanNarrator } from './narrator.js';

/**
 * Kullanıcı API'sinin (`/v1`) assistant modülü (40 §4.1, 42 §3). Radar'dan anlatım kaynağını ve sorgu kurallarını,
 * katalogdan yayımlanmış bölge ve etiketleri, geo'dan ilçe adını okur; kayıtlı çıkış noktaları portla gelir
 * (ASSISTANT_SAVED_ORIGINS). ai servisine yalnız AiServiceClient portundan gider (servis JWT'si, maskeleme,
 * ayrıştırma, anlatım, karar özeti); bütçe ve maliyet defteri AI-03'te. Anlatım SSE olarak PlanNarrator'dan akar.
 * AiStateReporter servisin durumunu ve sürümlerini panel için yazar (ADM-11).
 * Grup kararı özeti (AI-04) DecisionSummarizer'da; oylama toplamları portla gelir (ASSISTANT_TRIP_DECISIONS).
 */
@Module({
  imports: [RadarPublicModule, CatalogPublicModule, GeoPublicModule],
  controllers: [AssistantController, DecisionSummaryController],
  providers: [Assistant, PlanNarrator, DecisionSummarizer, NarrationBreaker, AiServiceClient, AiBudget, AiStateReporter],
})
export class AssistantPublicModule {}
