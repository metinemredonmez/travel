import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ApiModule } from './api.module.js';
import { type ApiConfig, logFormat } from './platform/config.js';
import { httpObserver } from './platform/http-observer.js';
import { JsonLogger } from './platform/json-logger.js';
import { hsts, requestContext } from './platform/request-context.js';
import { API_CONFIG } from './platform/tokens.js';

/** Uygulamayı kurar ama dinlemeye başlamaz; testler ve main.ts ortak kullanır. */
export async function createApiApp(): Promise<NestExpressApplication> {
  // Log biçimi Nest kurulmadan seçilir: kurulum sırasındaki satırlar da aynı biçimde çıkar (P-08).
  const json = logFormat() === 'json';
  const app = await NestFactory.create<NestExpressApplication>(ApiModule, {
    bodyParser: false,
    logger: json ? new JsonLogger({ service: 'api', env: process.env.APP_PROFILE ?? 'unknown' }) : ['error', 'warn', 'log'],
  });
  app.disable('x-powered-by');
  app.set('etag', false);
  // Yalnız CDN/LB arkasında ve kendi altyapımızda; istemciden gelen X-Forwarded-For'a güvenilmez (NET-02).
  app.set('trust proxy', false);
  app.use(requestContext);
  app.use(httpObserver({ accessLog: json }));
  // HSTS yalnız TLS arkasındaki ortamlarda (40 §14.2); yerel HTTP'de tarayıcıyı kilitlemesin.
  const { profile } = app.get<ApiConfig>(API_CONFIG);
  if (profile === 'staging' || profile === 'prod') app.use(hsts);
  // JSON gövde sınırı 64 KiB (43-api §5).
  app.useBodyParser('json', { limit: '64kb' });
  app.enableShutdownHooks();
  return app;
}
