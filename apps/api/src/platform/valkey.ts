// Valkey bağlantısı (Redis protokolü). Komutlar kuyrukta beklemez: bağlantı yoksa hemen hata verir,
// karar çağırana kalır (hız sınırında sınıfa göre fail-open/closed). Bağlantı başlangıçta beklenir;
// kurulamazsa arka planda yeniden denenir.
import { Logger } from '@nestjs/common';
import { Redis } from 'ioredis';

const logger = new Logger('Valkey');

export function createValkey(url: string): Redis {
  const redis = new Redis(url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2_000,
    commandTimeout: 500,
    connectionName: 'travel-api',
    retryStrategy: (times) => Math.min(times * 200, 5_000),
  });
  let lastLog = 0;
  redis.on('error', (err: Error & { code?: string }) => {
    // Bağlantı koptuğunda her yeniden denemede log yağmuru olmasın.
    if (Date.now() - lastLog < 30_000) return;
    lastLog = Date.now();
    logger.error({ event: 'valkey.error', code: err.code ?? err.name });
  });
  return redis;
}

/** Başlangıçta bağlantıyı bekler; başarısızsa süreci durdurmaz (arka planda yeniden dener). */
export async function connectValkey(redis: Redis): Promise<void> {
  try {
    await redis.connect();
  } catch {
    logger.error({ event: 'valkey.unavailable_at_startup' });
  }
}
