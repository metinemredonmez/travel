import { Module } from '@nestjs/common';
import { AiLedgerSweepHandler } from './ledger-sweep.handler.js';
import { AiReferenceHandler } from './reference.handler.js';

/** worker sürecindeki assistant (AI-S, AI-03; 42 §2, §10): ai servisinin imzalı referans paketi ve defter süpürmesi. */
@Module({
  providers: [AiReferenceHandler, AiLedgerSweepHandler],
})
export class AssistantWorkerModule {}
