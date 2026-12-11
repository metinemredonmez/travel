// GET /v1/tags uçtan uca: gerçek PostgreSQL (travel_test) → api → HTTP. Yanıtlar spec'e karşı doğrulanır.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
let app: NestExpressApplication;
let base: string;

before(async () => {
  await migrateTestDb();
  useTestEnv();
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
});

test('200: sözlük spec\'e uyar, önbellek ve güvenlik başlıkları var, CORS yok', async () => {
  const res = await fetch(`${base}/v1/tags`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { version: number; items: { code: string }[] };
  assert.deepEqual(validate('#/components/schemas/TagDictionary', body), []);
  assert.equal(body.items.length, 36);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=60');
  assert.match(res.headers.get('etag') ?? '', /^"[A-Za-z0-9_-]{43}"$/);
  assert.match(res.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('If-None-Match eşleşirse 304 ve boş gövde', async () => {
  const first = await fetch(`${base}/v1/tags`);
  const etag = first.headers.get('etag') as string;
  await first.arrayBuffer();
  const res = await fetch(`${base}/v1/tags`, { headers: { 'If-None-Match': etag } });
  assert.equal(res.status, 304);
  assert.equal((await res.arrayBuffer()).byteLength, 0);
});

test('tanımsız ya da yinelenen sorgu parametresi 422 (INP-01)', async () => {
  const res = await fetch(`${base}/v1/tags?x=1&x=2`);
  assert.equal(res.status, 422);
  assert.match(res.headers.get('content-type') ?? '', /^application\/problem\+json/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = (await res.json()) as { errors: { pointer: string; code: string }[]; requestId: string };
  assert.deepEqual(validate('#/components/schemas/ValidationProblem', body), []);
  assert.deepEqual(
    body.errors.map((e) => [e.pointer, e.code]),
    [['#/query/x', 'unknown_field']],
  );
  assert.equal(body.requestId, res.headers.get('x-request-id'));
});

test('bilinmeyen yol 404 problem; yığın izi ya da sürüm bilgisi yok', async () => {
  const res = await fetch(`${base}/v1/does-not-exist`);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.deepEqual(validate('#/components/schemas/Problem', body), []);
  assert.doesNotMatch(JSON.stringify(body), /stack|at Object|node_modules|Nest/i);
});

test('belge rotaları kayıtlı değil (NFR-05, 43-api §1 madde 2)', async () => {
  for (const path of ['/docs', '/swagger', '/swagger-ui', '/api-docs', '/openapi.json', '/v1/openapi.json', '/v1/docs']) {
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 404, path);
    await res.arrayBuffer();
  }
});
