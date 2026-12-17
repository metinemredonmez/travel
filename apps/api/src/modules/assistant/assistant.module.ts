import { Module } from '@nestjs/common';
import { RadarPublicModule } from '../radar/index.js';
import { AssistantController } from './assistant.controller.js';
import { Assistant } from './assistant.js';

/**
 * Kullanıcı API'sinin (`/v1`) assistant modülü (40 §4.1, 42 §3). Radar'dan yalnız anlatım kaynağını
 * (RadarNarrationSource) okur. AI servisi istemcisi, bütçe ve maliyet defteri sonraki dilimlerde (AI-S, AI-03).
 */
@Module({
  imports: [RadarPublicModule],
  controllers: [AssistantController],
  providers: [Assistant],
})
export class AssistantPublicModule {}
