// API-01 (admin): rota ↔ admin spec sözleşmesi ve panel kapsam envanteri (ADMIN_KAPSAMI.md; yonetim-paneli kuralı).
//  - api-admin sürecindeki her /admin/v1 rotası admin spec'inde tanımlı.
//  - Admin spec operasyonları = uygulanan + bekleyen (tam eşitlik); bekleyen listesi elle güncellenir, uygulanan
//    operasyon listeden çıkarılmazsa test düşer.
//  - Uygulanan her operasyonu panel (apps/admin) kullanır ya da ekranı yazılana kadar `awaiting-panel-operations.json`
//    listesinde açıkça durur (tam eşitlik): ekran yazılınca listeden çıkarılmazsa, listede olmayan bir uç panelde
//    kullanılmıyorsa test düşer. Tek ayrık: sağlayıcının siteler arası form dönüşü (spec `x-cross-site-callback`;
//    ADM-16 Apple `form_post`), onu tarayıcı Apple'dan POST eder.
// Süreç ağa bağlanmaz: adresler loopback, bağlantılar tembel; yalnız rota tablosu okunur.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { adminOperations, type OperationMeta } from '@travel/contract/operations';
import { useTestEnv } from '../support/env.js';
import { loadSpec, specOperations } from '../support/openapi.js';
import { appRoutes } from '../support/routes.js';

const pendingFile = fileURLToPath(new URL('../../../test/contract/pending-admin-operations.json', import.meta.url));
const awaitingFile = fileURLToPath(new URL('../../../test/contract/awaiting-panel-operations.json', import.meta.url));
const ADMIN_SRC = fileURLToPath(new URL('../../../../admin/', import.meta.url));
let app: NestExpressApplication;

before(async () => {
  useTestEnv();
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: 'postgres://app_admin@127.0.0.1:1/travel_routes',
    ADMIN_RATE_LIMIT_KEY: 'test-only-admin-rate-limit-key-0123456789',
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: 'http://127.0.0.1:3100',
    ADMIN_OIDC_ISSUER: 'http://127.0.0.1:1/admin',
    ADMIN_OIDC_CLIENT_ID: 'travel-admin-routes',
    ADMIN_OIDC_CLIENT_SECRET: 'test-only-admin-oidc-secret-0123456789abcdef',
    ADMIN_OIDC_AUTHORIZATION_ENDPOINT: 'http://127.0.0.1:1/admin/authorize',
    ADMIN_OIDC_TOKEN_ENDPOINT: 'http://127.0.0.1:1/admin/token',
    ADMIN_OIDC_JWKS_URI: 'http://127.0.0.1:1/admin/jwks',
  });
  delete process.env.ADMIN_STATIC_DIR;
  const { createAdminApp } = await import('../../src/admin-bootstrap.js');
  app = await createAdminApp();
  await app.init();
});

after(async () => {
  await app?.close();
});

const adminRoutes = (): string[] => appRoutes(app).filter((r) => r.split(' ')[1]?.startsWith('/admin/v1/'));

test('api-admin sürecindeki her /admin/v1 rotası admin spec\'inde tanımlı', () => {
  const spec = new Set(specOperations(loadSpec('43-openapi-admin.yaml')));
  const extra = adminRoutes().filter((r) => !spec.has(r));
  assert.deepEqual(extra, [], `Spec'te olmayan rota: ${extra.join(', ')}`);
});

test('admin spec operasyonları = uygulanan + bekleyen (tam eşitlik)', () => {
  const spec = specOperations(loadSpec('43-openapi-admin.yaml'));
  const implemented = new Set(adminRoutes());
  const pending = (JSON.parse(readFileSync(pendingFile, 'utf8')) as string[]).sort();
  const expected = spec.filter((op) => !implemented.has(op)).sort();
  assert.deepEqual(pending, expected, 'pending-admin-operations.json güncel değil');
});

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === 'out' || name === '.next') return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
  });
}

test('uygulanan her admin ucu panelde kullanılıyor ya da ekranını beklediği açıkça yazılı (tam eşitlik)', () => {
  const code = sources(ADMIN_SRC).map((f) => readFileSync(f, 'utf8')).join('\n');
  const ops = adminOperations as Record<string, OperationMeta>;
  const unused = adminRoutes().filter((r) => {
    if (ops[r]?.crossSiteCallback === true) return false;
    const path = r.split(' ')[1] ?? '';
    // Yol parametreleri panelde şablonla kurulur: `{id}` öncesindeki sabit önek aranır.
    const literal = path.split('{')[0] ?? path;
    return !code.includes(`'${literal}`) && !code.includes(`\`${literal}`) && !code.includes(`"${literal}`);
  });
  const awaiting = (JSON.parse(readFileSync(awaitingFile, 'utf8')) as string[]).sort();
  assert.deepEqual(unused.sort(), awaiting, 'Panelde kullanılmayan uçlar awaiting-panel-operations.json ile aynı değil');
});
