import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../../src/platform/config.js';
import { problemBody, Problems } from '../../src/platform/problem.js';
import { uuidv7 } from '../../src/platform/uuidv7.js';

test('uuidv7 sürüm ve varyant bitleri doğru, zaman öneki sıralı', () => {
  const a = uuidv7(1_700_000_000_000);
  const b = uuidv7(1_700_000_000_001);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(a.slice(0, 13) < b.slice(0, 13));
});

test('yapılandırma eksikse başlangıç reddedilir (fail-closed)', () => {
  assert.throws(() => loadConfig({}), /APP_PROFILE/);
  assert.throws(() => loadConfig({ APP_PROFILE: 'dev', DATABASE_URL_API: 'x' }), /APP_PROFILE/);
  assert.throws(() => loadConfig({ APP_PROFILE: 'local' }), /DATABASE_URL_API/);
  assert.throws(() => loadConfig({ APP_PROFILE: 'local', DATABASE_URL_API: 'x', API_PORT: '99999' }), /port/);
  const base = { APP_PROFILE: 'local', DATABASE_URL_API: 'x', VALKEY_URL: 'redis://x' };
  assert.throws(() => loadConfig({ APP_PROFILE: 'local', DATABASE_URL_API: 'x' }), /VALKEY_URL/);
  assert.throws(() => loadConfig(base), /RATE_LIMIT_KEY/);
  assert.throws(() => loadConfig({ ...base, RATE_LIMIT_KEY: 'kisa' }), /Sır çok kısa/);
  assert.throws(() => loadConfig({ ...base, RATE_LIMIT_KEY: 'x'.repeat(32), RATE_LIMIT_OVERRIDES: '{"read":[]}' }), /OVERRIDES/);
  const full = {
    ...base,
    RATE_LIMIT_KEY: 'x'.repeat(32),
    CSRF_KEY: 'c'.repeat(32),
    IDENTITY_PEPPER: 'p'.repeat(32),
    WEB_ORIGINS: 'http://127.0.0.1:3000',
    APP_PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
    MAIL_TRANSPORT: 'file',
    MAIL_FILE_DIR: '/tmp/x',
    MAIL_FROM: 'a <a@b.invalid>',
    PRIVACY_NOTICE_VERSION: 'v1',
  };
  assert.throws(() => loadConfig({ ...full, CSRF_KEY: undefined }), /CSRF_KEY/);
  assert.throws(() => loadConfig({ ...full, WEB_ORIGINS: 'http://127.0.0.1:3000/yol' }), /yol ya da sorgu/);
  assert.throws(() => loadConfig({ ...full, MAIL_TRANSPORT: 'smtp' }), /MAIL_TRANSPORT/);
  const c = loadConfig(full);
  assert.equal(c.host, '127.0.0.1');
  assert.deepEqual(c.rateLimitOverrides, {});
  assert.deepEqual(c.webOrigins, ['http://127.0.0.1:3000']);
});

test('üretim profili: http origin ve dosyaya e-posta reddedilir', () => {
  const prod = {
    APP_PROFILE: 'prod',
    DATABASE_URL_API: 'x',
    VALKEY_URL: 'redis://x',
    RATE_LIMIT_KEY: 'x'.repeat(32),
    CSRF_KEY: 'c'.repeat(32),
    IDENTITY_PEPPER: 'p'.repeat(32),
    APP_PUBLIC_ORIGIN: 'https://ornek.app',
    MAIL_TRANSPORT: 'file',
    MAIL_FILE_DIR: '/tmp/x',
    MAIL_FROM: 'a <a@b.invalid>',
    PRIVACY_NOTICE_VERSION: 'v1',
  };
  assert.throws(() => loadConfig({ ...prod, WEB_ORIGINS: 'http://ornek.app' }), /https/);
  assert.throws(() => loadConfig({ ...prod, WEB_ORIGINS: 'https://ornek.app' }), /yalnız local\/ci/);
  assert.throws(() => loadConfig({ ...prod, WEB_ORIGINS: 'https://ornek.app', CSRF_KEY: 'local-only-' + 'c'.repeat(30) }), /Yerel örnek sır/);
});

test('beklenmeyen hata gövdesi ayrıntı sızdırmaz', () => {
  const body = problemBody(Problems.internalError(), 'rid', 'https://example.internal/problems/');
  assert.deepEqual(Object.keys(body).sort(), ['code', 'detail', 'instance', 'requestId', 'status', 'title', 'type']);
  assert.equal(body.code, 'internal-error');
});
