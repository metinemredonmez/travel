import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import { logFormat } from './platform/config.js';
import { JsonLogger } from './platform/json-logger.js';
import { WorkerModule } from './worker.module.js';

/** HTTP sunucusu olmayan uygulama bağlamı; testler ve worker.ts ortak kullanır. */
export async function createWorkerApp(): Promise<INestApplicationContext> {
  // Log biçimi Nest kurulmadan seçilir: kurulum satırları da aynı biçimde çıkar (P-08).
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: logFormat() === 'json' ? new JsonLogger({ service: 'worker', env: process.env.APP_PROFILE ?? 'unknown' }) : ['error', 'warn', 'log'],
  });
  app.enableShutdownHooks();
  return app;
}
