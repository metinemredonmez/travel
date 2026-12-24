// Idempotency yardımcıları: kanonik gövde, parmak izi, başlık doğrulama ve spec'e bağlı zorunluluk.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutionContext } from '@nestjs/common';
import {
  canonicalJson,
  parseIdempotencyKey,
  requestFingerprint,
} from '../../src/platform/idempotency.js';
import { IdempotencyKeyGuard } from '../../src/platform/idempotency-guard.js';
import { ProblemException } from '../../src/platform/problem.js';

const problemCode = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ProblemException) return `${e.init.status} ${e.init.code}`;
    throw e;
  }
  return 'no-error';
};

test('kanonik JSON anahtar sırasından bağımsız; dizi sırası korunur; undefined düşer', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [2, 1], c: null }, x: undefined }), '{"a":{"c":null,"d":[2,1]},"b":1}');
  const base = { method: 'POST' as const, routeTemplate: '/v1/trips/{tripId}/expenses', pathParams: { tripId: 't1' } };
  const a = requestFingerprint({ ...base, body: { amount: 100, note: 'x' } });
  const b = requestFingerprint({ ...base, body: { note: 'x', amount: 100 } });
  const c = requestFingerprint({ ...base, body: { note: 'x', amount: 101 } });
  const d = requestFingerprint({ ...base, pathParams: { tripId: 't2' }, body: { amount: 100, note: 'x' } });
  assert.equal(a.length, 32);
  assert.ok(a.equals(b));
  assert.ok(!a.equals(c));
  assert.ok(!a.equals(d));
});

test('başlık: zorunluysa yok → 400; bozuk ya da yinelenmiş → 422; isteğe bağlıysa yok → geçer', () => {
  assert.equal(problemCode(() => parseIdempotencyKey(undefined, true)), '400 idempotency-key-missing');
  assert.equal(parseIdempotencyKey(undefined, false), undefined);
  assert.equal(problemCode(() => parseIdempotencyKey('kisa', true)), '422 validation-failed');
  assert.equal(problemCode(() => parseIdempotencyKey('a'.repeat(65), true)), '422 validation-failed');
  assert.equal(problemCode(() => parseIdempotencyKey('0193 8a2e 90aa 7b3c', true)), '422 validation-failed');
  assert.equal(problemCode(() => parseIdempotencyKey('k1-0000000000000001, k2-0000000000000002', true)), '422 validation-failed');
  assert.equal(parseIdempotencyKey('01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e', true), '01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e');
});

test('guard zorunluluğu spec’ten okur: POST /v1/trips anahtarsız 400; GET /v1/tags etkilenmez', () => {
  const guard = new IdempotencyKeyGuard();
  const ctx = (req: object) => ({ switchToHttp: () => ({ getRequest: () => req }) }) as unknown as ExecutionContext;
  const post = { method: 'POST', baseUrl: '', route: { path: '/v1/trips' }, headers: {} as Record<string, string> };
  assert.equal(problemCode(() => guard.canActivate(ctx(post))), '400 idempotency-key-missing');
  const ok = { ...post, headers: { 'idempotency-key': '01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e' } } as typeof post & { idempotencyKey?: string };
  assert.equal(guard.canActivate(ctx(ok)), true);
  assert.equal(ok.idempotencyKey, '01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e');
  assert.equal(guard.canActivate(ctx({ method: 'GET', baseUrl: '', route: { path: '/v1/tags' }, headers: {} })), true);
});
