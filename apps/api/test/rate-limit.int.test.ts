// Hız sınırı uçtan uca: gerçek Valkey (test mantıksal veritabanı) + PostgreSQL. RES-01, 43-api §7.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DEFAULT_POLICIES, rateSubject } from '../src/platform/rate-limit.js';
import { DATABASE } from '../src/platform/tokens.js';
import { asOwner, dbNow, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const opened: NestExpressApplication[] = [];

async function start(env: Record<string, string>): Promise<string> {
  useTestEnv(env);
  const { createApiApp } = await import('../src/bootstrap.js');
  const app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  opened.push(app);
  return `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

before(async () => {
  await migrateTestDb();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
});

after(async () => {
  for (const app of opened) await app.close();
});

test('sınıf sınırı aşılınca 429 rate-limited; başlıklar ve gövde spec’e uyar; olay pencere başına bir kez', async () => {
  await roomInWindow();
  const since = await dbNow();
  const base = await start({ RATE_LIMIT_OVERRIDES: JSON.stringify({ read: [{ limit: 3, windowSeconds: 3600 }] }) });
  const remaining: string[] = [];
  for (let i = 0; i < 3; i++) {
    const ok = await fetch(`${base}/v1/tags`);
    await ok.arrayBuffer();
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('ratelimit-limit'), '3');
    remaining.push(ok.headers.get('ratelimit-remaining') ?? '');
  }
  assert.deepEqual(remaining, ['2', '1', '0']);

  const limited = await fetch(`${base}/v1/tags`);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('content-type'), 'application/problem+json; charset=utf-8');
  const reset = Number(limited.headers.get('ratelimit-reset'));
  assert.ok(reset > 0 && reset <= 3600);
  assert.equal(limited.headers.get('retry-after'), String(reset));
  assert.equal(limited.headers.get('ratelimit-remaining'), '0');
  const body = (await limited.json()) as Record<string, unknown>;
  assert.deepEqual(validate('#/components/schemas/Problem', body), []);
  assert.equal(body.code, 'rate-limited');
  assert.equal(body.limitClass, 'read');

  // Aşım sürerken yeni olay yazılmaz (yazma çoğaltma saldırısına karşı).
  const again = await fetch(`${base}/v1/tags`);
  await again.arrayBuffer();
  assert.equal(again.status, 429);
  await new Promise((r) => setTimeout(r, 200));
  const events = await asOwner<{ n: string }>(
    "SELECT count(*)::text AS n FROM platform.security_event WHERE event_type = 'ratelimit.exceeded' AND reason_code = 'read' AND occurred_at >= $1",
    [since],
  );
  assert.equal(events[0]?.n, '1');
});

test('Valkey’deki anahtarda ham IP yok; yalnız HMAC', async () => {
  const r = new Redis(process.env.VALKEY_URL_TEST as string);
  const keys = await r.keys('rl:*');
  r.disconnect();
  assert.ok(keys.length > 0);
  for (const k of keys) {
    assert.match(k, /^rl:read:[A-Za-z0-9_-]{22}:3600:\d+$/);
    assert.ok(!k.includes('127.0.0.1'));
  }
});

test('sayaç deposu yoksa herkese açık okuma geçer (onStoreError: allow)', async () => {
  const base = await start({ VALKEY_URL: 'redis://127.0.0.1:1/0' });
  const res = await fetch(`${base}/v1/tags`);
  await res.arrayBuffer();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('ratelimit-limit'), null);
});

test('RATE_LIMIT_OVERRIDES staging/prod profilinde başlangıcı durdurur', async () => {
  const { loadConfig } = await import('../src/platform/config.js');
  assert.throws(
    () =>
      loadConfig({
        APP_PROFILE: 'prod',
        DATABASE_URL_API: 'postgres://x',
        VALKEY_URL: 'redis://x',
        RATE_LIMIT_KEY: 'prod-key-0123456789abcdef0123456789',
        RATE_LIMIT_OVERRIDES: '{"read":[{"limit":1,"windowSeconds":1}]}',
      }),
    /yalnız local\/ci/,
  );
  assert.throws(
    () =>
      loadConfig({
        APP_PROFILE: 'prod',
        DATABASE_URL_API: 'postgres://x',
        VALKEY_URL: 'redis://x',
        RATE_LIMIT_KEY: 'local-only-rate-limit-key-change-me-0001',
      }),
    /Yerel örnek sır/,
  );
});

test('NET-03: istemcinin yazdığı X-Forwarded-For, Forwarded ve X-Real-IP kota anahtarını değiştirmez (güvenilir vekil yok)', async () => {
  await roomInWindow();
  const r = new Redis(process.env.VALKEY_URL_TEST as string);
  await r.flushdb();
  r.disconnect();
  const base = await start({ RATE_LIMIT_OVERRIDES: JSON.stringify({ read: [{ limit: 2, windowSeconds: 600 }] }) });
  const spoofed = [
    { 'x-forwarded-for': '203.0.113.10' },
    { 'x-forwarded-for': '198.51.100.7, 203.0.113.11', forwarded: 'for=198.51.100.8' },
    { 'x-real-ip': '203.0.113.12', 'x-forwarded-for': '203.0.113.13' },
  ];
  const statuses: number[] = [];
  for (const headers of spoofed) {
    const res = await fetch(`${base}/v1/tags`, { headers });
    await res.arrayBuffer();
    statuses.push(res.status);
  }
  // Üç istek de aynı eş adresinden sayılır: sahte başlık yeni kota açmaz.
  assert.deepEqual(statuses, [200, 200, 429]);
  const store = new Redis(process.env.VALKEY_URL_TEST as string);
  const keys = await store.keys('rl:read:*:600:*');
  store.disconnect();
  assert.equal(keys.length, 1, 'tek kota anahtarı');
});

test('D5-02: bağlantı tokenıyla çalışan onay ve çıkma sınıfları kimlikten bağımsız IP başına sayılır; aynı IP’den farklı oturumlar yeni kota açmaz', async () => {
  await roomInWindow();
  for (const cls of ['waitlist-confirm', 'marketing-unsubscribe']) assert.equal(DEFAULT_POLICIES[cls]?.keyBy, 'ip', cls);
  const confirm = DEFAULT_POLICIES['waitlist-confirm'];
  const user = { kind: 'user' as const, userId: '0190a000-0000-7000-8000-0000000000d2', sessionId: 's', authenticatedAt: new Date() };
  assert.equal(rateSubject(confirm, user, '::ffff:127.0.0.1'), rateSubject(confirm, { kind: 'anonymous' }, '127.0.0.1'));
  assert.notEqual(rateSubject(confirm, user, '127.0.0.1'), rateSubject(confirm, user, '192.0.2.7'), 'ayrı IP ayrı sayaç');
  assert.equal(rateSubject(DEFAULT_POLICIES.read, user, '127.0.0.1'), `user:${user.userId}`, 'öteki sınıflar aktöre göre kalır');

  const r = new Redis(process.env.VALKEY_URL_TEST as string);
  await r.flushdb();
  r.disconnect();
  const base = await start({ RATE_LIMIT_OVERRIDES: JSON.stringify({ 'waitlist-confirm': [{ limit: 2, windowSeconds: 600 }] }) });
  const app = opened.at(-1) as NestExpressApplication;
  const run = Date.now().toString(36);
  const users = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed'), ($2, 'admin_seed') RETURNING id",
    [`hiz.deniz.${run}@example.test`, `hiz.zeynep.${run}@example.test`],
  );
  try {
    const db = app.get<Db>(DATABASE);
    const headersFor = async (userId: string | undefined): Promise<Record<string, string>> => {
      const h: Record<string, string> = { origin: 'http://127.0.0.1:3000', 'content-type': 'application/json' };
      if (userId === undefined) return h;
      const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, userId, undefined, { authenticated: true }));
      const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
      return { ...h, cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, [CSRF_HEADER]: csrf };
    };
    const statuses: number[] = [];
    for (const who of [undefined, users[0]?.id, users[1]?.id]) {
      const res = await fetch(`${base}/v1/waitlist/marketing-confirmation`, {
        method: 'POST',
        headers: await headersFor(who),
        body: JSON.stringify({ token: 'A'.repeat(43) }),
      });
      await res.arrayBuffer();
      statuses.push(res.status);
    }
    assert.notEqual(statuses[0], 429);
    assert.notEqual(statuses[1], 429);
    assert.equal(statuses[2], 429, 'üçüncü istek başka oturumla da aynı IP kotasından düşer');
    const store = new Redis(process.env.VALKEY_URL_TEST as string);
    const keys = await store.keys('rl:waitlist-confirm:*');
    store.disconnect();
    assert.equal(keys.length, 1, 'tek kota anahtarı (IP)');
  } finally {
    await asOwner('DELETE FROM identity.app_user WHERE id = ANY($1::uuid[])', [users.map((u) => u.id)]);
  }
});

test('D5-02: onay sınıfı sayaç deposuna ulaşamazsa oturumlu istek de reddedilir (onStoreError: deny)', async () => {
  const base = await start({ VALKEY_URL: 'redis://127.0.0.1:1/0' });
  const res = await fetch(`${base}/v1/waitlist/marketing-confirmation`, {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:3000', 'content-type': 'application/json' },
    body: JSON.stringify({ token: 'A'.repeat(43) }),
  });
  await res.arrayBuffer();
  assert.equal(res.status, 503);
});
