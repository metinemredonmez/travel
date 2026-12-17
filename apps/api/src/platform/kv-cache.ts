// Modüllere açılan dar Valkey önbellek yüzeyi: anahtar okuma, süreli yazma, kısa kilit ve sayaç. Ham istemci (VALKEY)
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
    checkTtl(ttlMs);
    await this.redis.set(key, value, 'PX', ttlMs);
  }

  /** Anahtar yoksa yazar; yazdıysa true (kısa süreli kilit, ör. oturum başına tek akış). */
  async setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean> {
    check(key);
    checkTtl(ttlMs);
    return (await this.redis.set(key, value, 'PX', ttlMs, 'NX')) === 'OK';
  }

  /**
   * Süresiz yazım: yalnız elle kapatılan durumlar için (ör. anlatım devre kesicisi; 42 §14 "kendiliğinden kapanmaz").
   * Silme `delete` ya da operatör komutuyla.
   */
  async setPersistent(key: string, value: string): Promise<void> {
    check(key);
    await this.redis.set(key, value);
  }

  async delete(key: string): Promise<void> {
    check(key);
    await this.redis.del(key);
  }

  /** Sayaç artırır; ilk artışta süre konur. */
  async increment(key: string, ttlMs: number): Promise<number> {
    check(key);
    checkTtl(ttlMs);
    const res = await this.redis.multi().incr(key).pexpire(key, ttlMs, 'NX').exec();
    const value = res?.[0]?.[1];
    if (typeof value !== 'number') throw new Error('Sayaç artırılamadı');
    return value;
  }

  async getMany(keys: readonly string[]): Promise<(string | null)[]> {
    if (keys.length === 0) return [];
    if (keys.length > 100) throw new Error('Çok fazla anahtar');
    keys.forEach(check);
    return this.redis.mget(...keys);
  }
}

function checkTtl(ttlMs: number): void {
  if (!Number.isInteger(ttlMs) || ttlMs < 1 || ttlMs > 24 * 3_600_000) throw new Error('Geçersiz önbellek süresi');
}
