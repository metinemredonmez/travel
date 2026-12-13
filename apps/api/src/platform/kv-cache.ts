// Modüllere açılan dar Valkey önbellek yüzeyi: yalnız anahtar okuma ve süreli yazma. Ham istemci (VALKEY)
// platform dışına verilmez; modül KEYS, FLUSHDB ya da hız sınırı anahtarlarına dokunamaz (ARC-05, en az yetki).
// Anahtar, modülün kendi önekiyle başlamalıdır; önek denetimi çağıranın önekine bağlıdır (ör. `wx:`).
// Hata yutulmaz: önbellek kritik değilse çağıran yakalar ve devam eder.
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { VALKEY } from './tokens.js';

const KEY = /^[a-z][a-z0-9]{0,15}:[A-Za-z0-9:_-]{1,200}$/;
/** Hız sınırı ve oturum anahtarları modül önbelleğinden yazılamaz. */
const RESERVED = new Set(['rl', 'rate', 'sess', 'idem', 'bull']);

function check(key: string): void {
  const prefix = key.slice(0, key.indexOf(':'));
  if (!KEY.test(key) || RESERVED.has(prefix)) throw new Error('Geçersiz önbellek anahtarı');
}

@Injectable()
export class KvCache {
  constructor(@Inject(VALKEY) private readonly redis: Redis) {}

  get(key: string): Promise<string | null> {
    check(key);
    return this.redis.get(key);
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    check(key);
    if (!Number.isInteger(ttlMs) || ttlMs < 1 || ttlMs > 24 * 3_600_000) throw new Error('Geçersiz önbellek süresi');
    await this.redis.set(key, value, 'PX', ttlMs);
  }
}
