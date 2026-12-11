// API-01: rota ↔ spec sözleşmesi (40 §17.1 aşama 7). İki yönlü:
//  - Uygulamadaki her rota spec'te olmalı (spec'te olmayan rota = hata).
//  - Spec'teki her operasyon ya uygulanmış ya da bekleyenler listesinde olmalı; liste elle güncellenir,
//    bir operasyon uygulanınca listeden çıkarılmazsa test düşer (listenin eskimesi engellenir).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { useTestEnv } from '../support/env.js';
import { loadSpec, specOperations } from '../support/openapi.js';
import { appRoutes } from '../support/routes.js';

const pendingFile = fileURLToPath(new URL('../../../test/contract/pending-client-operations.json', import.meta.url));
let app: NestExpressApplication;

before(async () => {
  useTestEnv();
  const { createApiApp } = await import('../../src/bootstrap.js');
  app = await createApiApp();
  await app.init();
});

after(async () => {
  await app.close();
});

test('api sürecindeki her rota istemci spec\'inde tanımlı', () => {
  const spec = new Set(specOperations(loadSpec('43-openapi.yaml')));
  const extra = appRoutes(app).filter((r) => !spec.has(r));
  assert.deepEqual(extra, [], `Spec'te olmayan rota: ${extra.join(', ')}`);
});

test('spec operasyonları = uygulanan + bekleyen (tam eşitlik)', () => {
  const spec = specOperations(loadSpec('43-openapi.yaml'));
  const implemented = new Set(appRoutes(app));
  const pending = (JSON.parse(readFileSync(pendingFile, 'utf8')) as string[]).sort();
  const expected = spec.filter((op) => !implemented.has(op));
  assert.deepEqual(pending, expected, 'pending-client-operations.json güncel değil');
});

test('api süreci admin ya da belge rotası yüklemez (40 §4.2, NFR-05)', () => {
  const forbidden = appRoutes(app).filter((r) => /\/admin\/|\/docs|swagger|openapi/i.test(r));
  assert.deepEqual(forbidden, []);
});

test('üretilmiş operasyon tablosu spec ile güncel (pnpm gen)', async () => {
  const { clientOperations } = await import('@travel/contract/operations');
  assert.deepEqual(Object.keys(clientOperations).sort(), [...specOperations(loadSpec('43-openapi.yaml'))].sort());
});

test('uygulanan her ucun hız sınıfının politikası var (RES-01; tanımsız sınıf = hata)', async () => {
  const { clientOperations } = await import('@travel/contract/operations');
  const { DEFAULT_POLICIES } = await import('../../src/platform/rate-limit.js');
  const ops = clientOperations as Record<string, { rateLimitClass: string; rateLimitClassAnonymous?: string }>;
  const missing = appRoutes(app).flatMap((r) => {
    const op = ops[r];
    if (!op) return [`${r}: operasyon yok`];
    return [op.rateLimitClass, op.rateLimitClassAnonymous]
      .filter((c): c is string => c !== undefined && !(c in DEFAULT_POLICIES))
      .map((c) => `${r}: ${c}`);
  });
  assert.deepEqual(missing, []);
});

test('istemci spec\'inde admin kimliği yok; admin spec\'inde admin dışı kimlik yok (40 §8.7)', async () => {
  const { clientOperations, adminOperations } = await import('@travel/contract/operations');
  const admin = new Set(['admin', 'admin-pre-sso']);
  const clientAdmin = Object.entries(clientOperations).filter(([, op]) => admin.has(op.identity)).map(([k]) => k);
  const adminNonAdmin = Object.entries(adminOperations).filter(([, op]) => !admin.has(op.identity)).map(([k]) => k);
  assert.deepEqual(clientAdmin, []);
  assert.deepEqual(adminNonAdmin, []);
});
