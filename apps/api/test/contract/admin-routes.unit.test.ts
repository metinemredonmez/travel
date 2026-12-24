// API-01 (admin): rota ↔ admin spec sözleşmesi ve panel kapsam envanteri (ADMIN_KAPSAMI.md; yonetim-paneli kuralı).
//  - api-admin sürecindeki her /admin/v1 rotası admin spec'inde tanımlı.
//  - Admin spec operasyonları = uygulanan + bekleyen (tam eşitlik); bekleyen listesi elle güncellenir, uygulanan
//    operasyon listeden çıkarılmazsa test düşer.
//  - Uygulanan her operasyonu panel (apps/admin) aynı yöntem ve tam yolla çağırır ve o çağrıyı bir ekran kullanır ya da ekranı yazılana kadar `awaiting-panel-operations.json`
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
import { anonymous, panelCalls, usedOperations } from '../support/panel-calls.js';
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

const API_FILE = join(ADMIN_SRC, 'lib', 'api.ts');
/** `call` ile değişmez yol verilmeyen iki kullanım: ham dosyanın gönderildiği bilet adresi ve `<img src>`. */
const ELSEWHERE = { putUpload: 'PUT /admin/v1/media/{mediaId}/content', mediaContentUrl: 'GET /admin/v1/media/{mediaId}/content' };
const screens = (): string => sources(ADMIN_SRC).filter((f) => f !== API_FILE).map((f) => readFileSync(f, 'utf8')).join('\n');
/** Uygulanan uçlardan panelin aynı yöntem ve tam yolla çağırmadıkları. */
function unusedOperations(apiSource: string, screenSource: string): string[] {
  const ops = adminOperations as Record<string, OperationMeta>;
  const used = usedOperations(panelCalls(apiSource, ELSEWHERE), screenSource, ['refreshCsrf']);
  return adminRoutes().filter((r) => ops[r]?.crossSiteCallback !== true && !used.has(anonymous(r))).sort();
}

test('uygulanan her admin ucu panelde kullanılıyor ya da ekranını beklediği açıkça yazılı (tam eşitlik)', () => {
  const awaiting = (JSON.parse(readFileSync(awaitingFile, 'utf8')) as string[]).sort();
  assert.deepEqual(unusedOperations(readFileSync(API_FILE, 'utf8'), screens()), awaiting, 'Panelde kullanılmayan uçlar awaiting-panel-operations.json ile aynı değil');
});

test('panel yalnız sözleşmede olan uçları çağırıyor', () => {
  const spec = new Set(specOperations(loadSpec('43-openapi-admin.yaml')).map(anonymous));
  const unknown = panelCalls(readFileSync(API_FILE, 'utf8'), ELSEWHERE).filter((c) => !spec.has(c.operation));
  assert.deepEqual(unknown, []);
});

test('kapsam denetimi yönteme ve yolun tamamına bakar: tek çağrı eksilince yalnız o uç düşer (D7-04)', () => {
  const source = readFileSync(API_FILE, 'utf8');
  const code = screens();
  const without = (name: string): string => {
    const next = source.replace(new RegExp(`^  ${name}: `, 'm'), `  ${name}: () => undefined, // `);
    assert.notEqual(next, source, name);
    return next;
  };
  // Aynı yolun okuması (GET /places) ve aynı önekli başka çağrılar yerinde duruyor.
  const base = unusedOperations(source, code);
  assert.deepEqual(unusedOperations(without('createPlace'), code), [...base, 'POST /admin/v1/places'].sort());
  assert.deepEqual(unusedOperations(without('deleteUnit'), code), [...base, 'DELETE /admin/v1/units/{unitId}'].sort());
  // Sarmalayıcı yazılı ama hiçbir ekran çağırmıyor.
  assert.deepEqual(unusedOperations(source, code.replaceAll('api.archivePlace', 'api.place')), [...base, 'POST /admin/v1/places/{placeId}/archive'].sort());
});
