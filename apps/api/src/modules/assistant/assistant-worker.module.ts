import { Module } from '@nestjs/common';
import { AiReferenceHandler } from './reference.handler.js';

/** worker sürecindeki assistant (AI-S; 42 §2): ai servisinin imzalı referans paketi. */
@Module({
  providers: [AiReferenceHandler],
})
export class AssistantWorkerModule {}
