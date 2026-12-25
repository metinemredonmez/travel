// G-101 (NET-03, P0) uçtan uca: vekil arkasında hız sınırı istemci adresine göre ayrılır ve sahte başlıkla atlatılamaz.
// Test istemcisi 127.0.0.1'den bağlanır; "nginx" rolündeki bağlantı budur. api ve api-admin süreçleri ayrı ayrı sınanır.
// Gerçek Valkey + PostgreSQL; sayaç anahtarı her koşuda yeni (önceki koşuların sayaçları etkilemez).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { adminHttp, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { roomInWindow } from './support/rate-window.js';

const run = Date.now().toString(36);
const opened: NestExpressApplication[] = [];
const OIDC_KEYS = [
  'ADMIN_OIDC_ISSUER',
  'ADMIN_OIDC_CLIENT_ID',
  'ADMIN_OIDC_CLIENT_SECRET',
  'ADMIN_OIDC_AUTHORIZATION_ENDPOINT',
  'ADMIN_OIDC_TOKEN_ENDPOINT',
  'ADMIN_OIDC_JWKS_URI',
];

async function apiApp(trusted: string, label: string): Promise<string> {
  useTestEnv({
    RATE_LIMIT_KEY: `test-only-rate-limit-key-xff-${label}-${run}-0123456789`,
    RATE_LIMIT_OVERRIDES: JSON.stringify({ read: [{ limit: 2, windowSeconds: 3600 }] }),
  });
  process.env.TRUSTED_PROXY_ADDRESSES = trusted;
  const { createApiApp } = await import('../src/bootstrap.js');
  const app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  opened.push(app);
  return `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

async function adminApp(trusted: string, limits: Record<string, { limit: number; windowSeconds: number }[]> = { 'admin-auth': [{ limit: 2, windowSeconds: 3600 }] }): Promise<string> {
  useTestEnv();
  for (const key of [...OIDC_KEYS, 'ADMIN_STATIC_DIR']) delete process.env[key];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-xff-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: 'http://127.0.0.1:3100',
    RATE_LIMIT_OVERRIDES: JSON.stringify(limits),
    TRUSTED_PROXY_ADDRESSES: trusted,
  });
  const { createAdminApp } = await import('../src/admin-bootstrap.js');
  const app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  opened.push(app);
  return `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

async function hit(url: string, xff?: string): Promise<number> {
  const res = await fetch(url, { headers: xff === undefined ? {} : { 'x-forwarded-for': xff } });
  await res.arrayBuffer();
  return res.status;
}

before(async () => {
  await migrateTestDb();
});

after(async () => {
  for (const app of opened) await app.close();
  delete process.env.TRUSTED_PROXY_ADDRESSES;
});

test('api, güvenilen vekil arkasında: iki farklı X-Forwarded-For iki ayrı kova; çok değerli ve geçersiz başlık bağlantı adresinin kovasına düşer', async () => {
  await roomInWindow();
  const base = await apiApp('127.0.0.1,::1', 'trusted');
  const tags = `${base}/v1/tags`;
  // İstemci A kendi sınırına ulaşır; B etkilenmez.
  assert.deepEqual([await hit(tags, '198.51.100.11'), await hit(tags, '198.51.100.11'), await hit(tags, '198.51.100.11')], [200, 200, 429]);
  assert.deepEqual([await hit(tags, '198.51.100.12'), await hit(tags, '198.51.100.12'), await hit(tags, '198.51.100.12')], [200, 200, 429]);
  // Virgüllü iki değer, geçersiz değer ve başlıksız istek: hepsi bağlantının (127.0.0.1) tek kovası; yeni adres
  // uydurarak yeni kova açılamaz.
  assert.deepEqual(
    [await hit(tags, '198.51.100.13, 198.51.100.14'), await hit(tags, 'bozuk'), await hit(tags, '198.51.100.15, 198.51.100.16'), await hit(tags)],
    [200, 200, 429, 429],
  );
  // A'nın kovası hâlâ dolu.
  assert.equal(await hit(tags, '198.51.100.11'), 429);
});

test('api, vekil listesi boş (varsayılan): başlık yok sayılır; sahte X-Forwarded-For ile sınır atlatılamaz', async () => {
  await roomInWindow();
  const base = await apiApp('', 'untrusted');
  const tags = `${base}/v1/tags`;
  assert.deepEqual(
    [await hit(tags, '203.0.113.21'), await hit(tags, '203.0.113.22'), await hit(tags, '203.0.113.23'), await hit(tags)],
    [200, 200, 429, 429],
  );
});

test('api-admin, güvenilen vekil arkasında: adres başına ayrı kova; güvenlik olayında bağlantı ve istemci adresi ayrı', async () => {
  await roomInWindow();
  const since = new Date(Date.now() - 1000);
  const base = await adminApp('127.0.0.1');
  const methods = `${base}/admin/v1/auth/methods`;
  assert.deepEqual([await hit(methods, '198.51.100.31'), await hit(methods, '198.51.100.31'), await hit(methods, '198.51.100.31')], [200, 200, 429]);
  assert.deepEqual([await hit(methods, '198.51.100.32'), await hit(methods, '198.51.100.32')], [200, 200]);
  await sleep(200);
  const events = await asOwner<{ peer_ip: string | null; declared_ip: string | null }>(
    `SELECT host(peer_ip) AS peer_ip, host(declared_ip) AS declared_ip FROM platform.security_event
      WHERE event_type = 'ratelimit.exceeded' AND reason_code = 'admin-auth' AND occurred_at >= $1`,
    [since],
  );
  assert.ok(events.some((e) => e.peer_ip === '127.0.0.1' && e.declared_ip === '198.51.100.31'), JSON.stringify(events));
});

test('api-admin, vekil arkasında: işlemin denetim kaydında istemcinin gerçek adresi; veritabanı fonksiyonunun yazdığı kayıtta da; ekranda o adres maskeli (LOG-01, LOG-02, G-110)', async () => {
  const wide = [{ limit: 1000, windowSeconds: 60 }];
  const base = await adminApp('127.0.0.1', { 'admin-auth': wide, 'admin-read': wide, 'admin-write': wide, 'admin-sensitive': wide });
  const { call, signIn, csrf } = adminHttp(() => base);
  const password = 'sabah yedide göl kenarında';
  const actor = await signIn(createAccount('ip-ada', run, password), password);
  const target = await signIn(createAccount('ip-hedef', run, password), password);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, 'admin', 'bootstrap')`, [actor.me.id]);
  await csrf(actor.client);
  await asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = $1 AND revoked_at IS NULL', [actor.me.id]);
  const ask = (role: string, xff: string | null) =>
    call<{ id: string } & Problem>('POST', '/admin/v1/role-change-requests', actor.client, { targetAdminUserId: target.me.id, role, action: 'grant', reason: 'Adres kaydı denemesi: ayse@example.com, 0532 123 45 67' }, { 'x-forwarded-for': xff });
  const rows: { peer: string; declared: string | null; reason: string }[] = [];
  // Başlıksız istek, bir öncekinin adresini taşımaz (bağlantı havuzu).
  for (const [role, xff] of [['support', '198.51.100.41'], ['moderator', null], ['ops_editor', '2001:db8::41']] as const) {
    const r = await ask(role, xff);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    rows.push(...(await asOwner<(typeof rows)[number]>(`SELECT host(peer_ip) AS peer, host(declared_ip) AS declared, reason FROM platform.audit_log WHERE object_id = $1`, [r.body.id])));
  }
  assert.deepEqual(rows.map((r) => [r.peer, r.declared]), [['127.0.0.1', '198.51.100.41'], ['127.0.0.1', null], ['127.0.0.1', '2001:db8::41']]);
  assert.ok(rows.every((r) => r.reason === 'Adres kaydı denemesi: [REDACTED], [REDACTED]'), JSON.stringify(rows));

  const span = `from=${encodeURIComponent(new Date(Date.now() - 600_000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`;
  const seen = await call<{ items: { peerIpMasked: string | null }[] }>('GET', `/admin/v1/audit-logs?${span}&actorId=${actor.me.id}&action=admin.role.requested`, actor.client, undefined, { 'x-forwarded-for': '198.51.100.41' });
  assert.equal(seen.status, 200, JSON.stringify(seen.body));
  assert.deepEqual(seen.body.items.map((i) => i.peerIpMasked).sort(), ['127.0.0.x', '198.51.100.x', '2001:db8:0::x']);
});
