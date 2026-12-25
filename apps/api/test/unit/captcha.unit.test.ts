// CAPTCHA kapısının ağsız birim davranışı (AUT-05, EXC-01, RES-01): depo yoksa ya da bütçe dolduysa sağlayıcıya
// gidilmez ve istek geçmez; aynı istekte token bir kez değerlendirilir; kapalı sağlayıcı ve biçimsiz token geçmez.
// Sağlayıcıyla konuşan yol entegrasyon testinde (captcha.int, yerel taklit).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request } from 'express';
import type { Redis } from 'ioredis';
import { CaptchaGate } from '../../src/platform/captcha.js';
import type { ApiConfig } from '../../src/platform/config.js';
import type { RateLimiter } from '../../src/platform/rate-limit.js';
import type { SecurityEvents } from '../../src/platform/security-events.js';
import { testMonitor } from '../support/integrations.js';

const enabled = {
  rateLimitKey: 'test-only-rate-limit-key-0123456789abcdef',
  captcha: { provider: 'turnstile', verifyUrl: 'http://127.0.0.1:9/turnstile/siteverify', secret: 'x'.repeat(32), siteKeys: null, hostnames: ['127.0.0.1'] },
} as unknown as ApiConfig;

function gate(opts: { config?: ApiConfig; set?: () => Promise<string | null>; allowed?: boolean; consumeThrows?: boolean }) {
  const calls = { set: 0, consume: 0, events: [] as string[] };
  const redis = {
    set: () => {
      calls.set += 1;
      return (opts.set ?? (() => Promise.resolve('OK')))();
    },
  } as unknown as Redis;
  const limiter = {
    consume: () => {
      calls.consume += 1;
      if (opts.consumeThrows) return Promise.reject(new Error('down'));
      return Promise.resolve({ allowed: opts.allowed ?? true, limit: 60, remaining: 0, resetSeconds: 1, firstExceed: false });
    },
  } as unknown as RateLimiter;
  const security = {
    emit: (e: { reasonCode?: string }) => {
      calls.events.push(e.reasonCode ?? '');
      return Promise.resolve();
    },
  } as unknown as SecurityEvents;
  return { g: new CaptchaGate(opts.config ?? enabled, redis, limiter, security, testMonitor()), calls };
}

const req = (): Request => ({ socket: { remoteAddress: '127.0.0.1' } }) as unknown as Request;

test('AUT-05 depo arızası: tüketim kaydı yazılamazsa unavailable; sağlayıcıya gidilmez', async () => {
  const { g, calls } = gate({ set: () => Promise.reject(new Error('valkey down')) });
  assert.equal(await g.check(req(), 'ok-1', 'otp_request'), 'unavailable');
  assert.equal(calls.set, 1);
  assert.deepEqual(calls.events, ['store_error']);
});

test('AUT-05 tekrar: tüketim kaydı zaten varsa replay; sağlayıcıya gidilmez', async () => {
  const { g, calls } = gate({ set: () => Promise.resolve(null) });
  assert.equal(await g.check(req(), 'ok-1', 'otp_request'), 'replay');
  assert.deepEqual(calls.events, ['replay']);
});

test('RES-01: doğrulama bütçesi dolunca fail, sayaç deposu yoksa unavailable; ikisinde de token tüketilmez', async () => {
  const over = gate({ allowed: false });
  assert.equal(await over.g.check(req(), 'ok-1', 'otp_request'), 'fail');
  assert.equal(over.calls.set, 0);
  const down = gate({ consumeThrows: true });
  assert.equal(await down.g.check(req(), 'ok-1', 'otp_request'), 'unavailable');
  assert.equal(down.calls.set, 0);
});

test('aynı istekte ikinci çağrı ilk sonucu döner (iki boyut aşılınca token bir kez değerlendirilir)', async () => {
  const { g, calls } = gate({ set: () => Promise.resolve(null) });
  const r = req();
  assert.equal(await g.check(r, 'ok-1', 'otp_request'), 'replay');
  assert.equal(await g.check(r, 'ok-1', 'otp_request'), 'replay');
  assert.equal(calls.set, 1);
  assert.equal(calls.consume, 1);
});

test('kapalı sağlayıcı ve biçimsiz token geçmez; depoya ve sağlayıcıya gidilmez', async () => {
  const off = gate({ config: { ...enabled, captcha: { provider: 'disabled' } } });
  assert.equal(await off.g.check(req(), 'ok-1', 'otp_request'), 'disabled');
  const on = gate({});
  for (const token of [undefined, 42, '', 'x'.repeat(2049)]) assert.equal(await on.g.check(req(), token, 'otp_request'), 'fail');
  assert.equal(off.calls.set + on.calls.set + on.calls.consume, 0);
});
