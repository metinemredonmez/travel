import { Module } from '@nestjs/common';
import { RadarPublicModule } from '../radar/index.js';
import { AiServiceClient } from './ai-client.js';
import { AssistantController } from './assistant.controller.js';
import { Assistant } from './assistant.js';

/**
 * Kullanıcı API'sinin (`/v1`) assistant modülü (40 §4.1, 42 §3). Radar'dan yalnız anlatım kaynağını
 * (RadarNarrationSource) okur. ai servisine yalnız AiServiceClient portundan gider (AI-S: servis JWT'si, maskeleme);
 * ayrıştırma ve anlatım çağrıları AI-01/AI-02'de, bütçe ve maliyet defteri AI-03'te.
 */
@Module({
  imports: [RadarPublicModule],
  controllers: [AssistantController],
  providers: [Assistant, AiServiceClient],
})
export class AssistantPublicModule {}
