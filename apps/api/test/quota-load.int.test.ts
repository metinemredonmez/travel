// RES-01: kota tavanları eşzamanlı yükte ölçülür. Sıralı istekte tutan bir sayaç yarışta aşılabilir; burada istekler
// birlikte gider ve geçen istek sayısı tavana tam eşit olmalıdır. Adresler güvenilen vekil arkasından gelir
// (`X-Forwarded-For`; NET-03), yani birden çok kaynaktan gelen saldırı da denenir. Gerçek Valkey + PostgreSQL.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { roomInWindow } from './support/rate-window.js';

const run = Date.now().toString(36);
const hour = (limit: number): { limit: number; windowSeconds: number }[] => [{ limit, windowSeconds: 3_600 }];
const LIMITS = { read: hour(40), 'auth-password': hour(30), 'auth-password-pair': hour(10), 'auth-password-account': hour(25) };
let app: NestExpressApplication;
let base = '';

/** Aynı anda açık istek sayısı; daha fazlası işletim sisteminin bağlantı kuyruğunu ölçer, kotayı değil. */
const LANES = 40;
/** Birlikte gönderilen istekler: kotadan geçen, 429 alan ve toplam süre. Bağlantı hatası testi düşürür. */
async function burst(n: number, send: (i: number) => Promise<Response>): Promise<{ passed: number; limited: number; ms: number }> {
  const t0 = performance.now();
  const statuses: number[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: LANES }, async () => {
    while (next < n) {
      const r = await send(next++);
      await r.arrayBuffer();
      statuses.push(r.status);
    }
  }));
  const limited = statuses.filter((s) => s === 429).length;
  return { passed: n - limited, limited, ms: performance.now() - t0 };
}
const ip = (block: number, i: number): string => `10.${block}.${Math.floor(i / 250)}.${(i % 250) + 1}`;
const read = (from: string): Promise<Response> => fetch(`${base}/v1/tags`, { headers: { 'x-forwarded-for': from } });
const mine = (from: string, cookie = ''): Promise<Response> => fetch(`${base}/v1/me`, { headers: { 'x-forwarded-for': from, cookie } });
const login = (from: string, email: string): Promise<Response> => fetch(`${base}/v1/auth/password/login`, {
  method: 'POST', headers: { 'x-forwarded-for': from, origin: 'http://127.0.0.1:3000', 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'example yanlis sifre 1' }),
});

before(async () => {
  await migrateTestDb();
  useTestEnv({ RATE_LIMIT_KEY: `test-only-rate-limit-key-load-${run}-0123456789`, RATE_LIMIT_OVERRIDES: JSON.stringify(LIMITS) });
  process.env.TRUSTED_PROXY_ADDRESSES = '127.0.0.1,::1';
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});
after(async () => {
  await app.close();
  delete process.env.TRUSTED_PROXY_ADDRESSES;
});

test('aynı adres: 200 eşzamanlı istekte tam tavan kadarı geçer; başka adresler etkilenmez', async () => {
  await roomInWindow();
  const flood = await burst(200, () => read(ip(1, 0)));
  assert.deepEqual([flood.passed, flood.limited], [40, 160]);
  const others = await burst(200, (i) => read(ip(2, i)));
  assert.equal(others.limited, 0, 'saldıran adres başkasının kotasını tüketti');
  assert.ok(flood.ms < 10_000 && others.ms < 10_000, `yük altında yavaş: ${flood.ms} / ${others.ms} ms`);
});

test('aynı hesap, 100 ayrı adres: hesabın genel tavanı dağıtık denemeyi durdurur (AUT-02)', async () => {
  await roomInWindow();
  const spread = await burst(100, (i) => login(ip(3, i), `hedef.${run}@example.test`));
  assert.deepEqual([spread.passed, spread.limited], [25, 75]);
});

test('aynı adres, 100 ayrı hesap: adresin tavanı durdurur', async () => {
  await roomInWindow();
  const spray = await burst(100, (i) => login(ip(4, 0), `liste${i}.${run}@example.test`));
  assert.deepEqual([spray.passed, spray.limited], [30, 70]);
});

test('ortak adres (NAT): girişli kişiler kendi kotasını kullanır, birbirini kilitlemez', async () => {
  await roomInWindow();
  const cookies: string[] = [];
  for (let i = 0; i < 12; i++) {
    const [u] = await asOwner<{ id: string }>("INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, 'Ece', 'admin_seed') RETURNING id", [`nat${i}.${run}@example.test`]);
    const s = await app.get<Db>(DATABASE).transaction().execute((trx) => app.get(Sessions).issue(trx, u?.id ?? '', undefined, { authenticated: true }));
    cookies.push(`${SESSION_COOKIE}=${s.token}`);
  }
  // Herkese açık okuma oturuma bakmaz ve adres başına sayılır; kişisel uçlar kişi başına.
  // Aynı adresten 12 kişi, kişi başına 30 istek: 360 istek adres tavanının (40) dokuz katı, kişi tavanının altında.
  const office = await burst(360, (i) => mine(ip(5, 0), cookies[i % cookies.length]));
  assert.equal(office.limited, 0);
  // Kişilerden biri sınırını doldurunca yalnız o durur.
  const greedy = await burst(40, () => mine(ip(5, 0), cookies[0]));
  assert.deepEqual([greedy.passed, greedy.limited], [10, 30]);
  assert.equal((await burst(5, () => mine(ip(5, 0), cookies[1]))).limited, 0);
});
