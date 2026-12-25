import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig, loadWorkerConfig } from '../../src/platform/config.js';
import { problemBody, Problems } from '../../src/platform/problem.js';
import { isDay } from '../../src/platform/text.js';
import { uuidv7 } from '../../src/platform/uuidv7.js';
import type { Redis } from 'ioredis';
import { KvCache } from '../../src/platform/kv-cache.js';

test('gün: yalnız takvimde olan YYYY-MM-DD (INP-01)', () => {
  for (const d of ['2026-12-25', '2028-02-29']) assert.equal(isDay(d), true, d);
  for (const d of ['2026-02-29', '2026-13-01', '2026-1-1', '2026-12-25T00:00:00Z', '', 'dün', '0000-00-00']) assert.equal(isDay(d), false, d);
});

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
    CURSOR_KEY: 'u'.repeat(32),
    REDIRECT_KEY: 'r'.repeat(32),
    WEB_ORIGINS: 'http://127.0.0.1:3000',
    APP_PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
    PRIVACY_NOTICE_VERSION: 'v1',
    EMAIL_SECRET_KEK: 'k'.repeat(32),
    EMAIL_SECRET_KEK_VERSION: '1',
    EMAIL_ADDRESS_HMAC_KEY: 'h'.repeat(32),
    PAYOUT_KEK: 'i'.repeat(32),
    PAYOUT_KEK_VERSION: '1',
  };
  assert.throws(() => loadConfig({ ...full, CSRF_KEY: undefined }), /CSRF_KEY/);
  assert.throws(() => loadConfig({ ...full, PAYOUT_KEK: undefined }), /PAYOUT_KEK/);
  assert.throws(() => loadConfig({ ...full, PAYOUT_KEK: 'k'.repeat(32) }), /PAYOUT_KEK ve EMAIL_SECRET_KEK aynı olamaz/);
  assert.throws(() => loadConfig({ ...full, PAYOUT_KEK_VERSION: '0' }), /PAYOUT_KEK_VERSION/);
  assert.throws(() => loadConfig({ ...full, APP_PUBLIC_ORIGIN: undefined }), /APP_PUBLIC_ORIGIN/);
  assert.throws(() => loadConfig({ ...full, APP_PUBLIC_ORIGIN: 'http://127.0.0.1:3000/j' }), /yol ya da sorgu/);
  assert.throws(() => loadConfig({ ...full, CURSOR_KEY: undefined }), /CURSOR_KEY/);
  assert.throws(() => loadConfig({ ...full, CURSOR_KEY: 'p'.repeat(32) }), /CURSOR_KEY ve IDENTITY_PEPPER aynı olamaz/);
  assert.throws(() => loadConfig({ ...full, REDIRECT_KEY: undefined }), /REDIRECT_KEY/);
  assert.throws(() => loadConfig({ ...full, REDIRECT_KEY: 'u'.repeat(32) }), /REDIRECT_KEY ve CURSOR_KEY aynı olamaz/);
  assert.throws(() => loadConfig({ ...full, WEB_ORIGINS: 'http://127.0.0.1:3000/yol' }), /yol ya da sorgu/);
  assert.throws(() => loadConfig({ ...full, EMAIL_SECRET_KEK_VERSION: '0' }), /EMAIL_SECRET_KEK_VERSION/);
  assert.throws(() => loadConfig({ ...full, EMAIL_ADDRESS_HMAC_KEY: 'k'.repeat(32) }), /aynı olamaz/);
  const c = loadConfig(full);
  assert.equal(c.host, '127.0.0.1');
  assert.deepEqual(c.rateLimitOverrides, {});
  assert.deepEqual(c.webOrigins, ['http://127.0.0.1:3000']);
});

test('üretim profili: http origin ve yerel örnek sır reddedilir', () => {
  const prod = {
    APP_PROFILE: 'prod',
    DATABASE_URL_API: 'postgres://app_api@db.internal/travel?sslmode=verify-full',
    VALKEY_URL: 'rediss://x',
    RATE_LIMIT_KEY: 'x'.repeat(32),
    CSRF_KEY: 'c'.repeat(32),
    IDENTITY_PEPPER: 'p'.repeat(32),
    CURSOR_KEY: 'u'.repeat(32),
    REDIRECT_KEY: 'r'.repeat(32),
    APP_PUBLIC_ORIGIN: 'https://ornek.app',
    PRIVACY_NOTICE_VERSION: 'v1',
    EMAIL_SECRET_KEK: 'k'.repeat(32),
    EMAIL_SECRET_KEK_VERSION: '1',
    EMAIL_ADDRESS_HMAC_KEY: 'h'.repeat(32),
    PAYOUT_KEK: 'i'.repeat(32),
    PAYOUT_KEK_VERSION: '1',
    WEATHER_PROVIDER: 'disabled',
    ROUTING_PROVIDER: 'disabled',
    CAPTCHA_PROVIDER: 'turnstile',
    CAPTCHA_SECRET: 's'.repeat(32),
  };
  assert.throws(() => loadConfig({ ...prod, WEB_ORIGINS: 'http://ornek.app' }), /https/);
  assert.throws(() => loadConfig({ ...prod, WEB_ORIGINS: 'https://ornek.app', APP_PUBLIC_ORIGIN: 'http://ornek.app' }), /https/);
  assert.throws(() => loadConfig({ ...prod, WEB_ORIGINS: 'https://ornek.app', CSRF_KEY: 'local-only-' + 'c'.repeat(30) }), /Yerel örnek sır/);
  assert.throws(
    () => loadConfig({ ...prod, WEB_ORIGINS: 'https://ornek.app', EMAIL_SECRET_KEK: 'local-only-' + 'k'.repeat(30) }),
    /Yerel örnek sır/,
  );
  assert.throws(
    () => loadConfig({ ...prod, WEB_ORIGINS: 'https://ornek.app', CURSOR_KEY: 'local-only-cursor-key-change-me-0000000001' }),
    /Yerel örnek sır/,
  );
  assert.throws(
    () => loadConfig({ ...prod, WEB_ORIGINS: 'https://ornek.app', REDIRECT_KEY: 'local-only-redirect-key-change-me-00000001' }),
    /Yerel örnek sır/,
  );
  assert.equal(loadConfig({ ...prod, WEB_ORIGINS: 'https://ornek.app' }).profile, 'prod');
});

test('worker yapılandırması: ayrı DB rolü, dosyaya e-posta yalnız local/ci, test ayarları üretimde kapalı', () => {
  const local = {
    APP_PROFILE: 'local',
    DATABASE_URL_WORKER: 'postgres://app_worker@x/db',
    VALKEY_URL: 'redis://x',
    APP_PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
    MAIL_TRANSPORT: 'file',
    MAIL_FILE_DIR: '/tmp/x',
    MAIL_FROM: 'a <a@b.invalid>',
    EMAIL_SECRET_KEK: 'k'.repeat(32),
    EMAIL_SECRET_KEK_VERSION: '1',
    EMAIL_ADDRESS_HMAC_KEY: 'h'.repeat(32),
  };
  const w = loadWorkerConfig(local);
  assert.equal(w.relayPollMs, 500);
  assert.equal(w.retryBaseMs, undefined);
  assert.equal(w.healthPort, 8091);
  assert.throws(() => loadWorkerConfig({ ...local, DATABASE_URL_WORKER: undefined }), /DATABASE_URL_WORKER/);
  assert.throws(() => loadWorkerConfig({ ...local, DATABASE_URL_API: local.DATABASE_URL_WORKER }), /aynı olamaz/);
  assert.throws(() => loadWorkerConfig({ ...local, MAIL_TRANSPORT: 'ses' }), /MAIL_TRANSPORT/);
  // SMTP (G-100, Karar 26): yalnız yerel döngüdeki aktarıcı; gönderici adresi ayrıştırılır.
  const smtp = { ...local, MAIL_TRANSPORT: 'smtp', MAIL_SMTP_HOST: '127.0.0.1', MAIL_FROM: 'Örnek <no-reply@ornek.app>' };
  assert.deepEqual(loadWorkerConfig(smtp).mail, {
    transport: 'smtp',
    host: '127.0.0.1',
    port: 25,
    from: 'Örnek <no-reply@ornek.app>',
    fromName: 'Örnek',
    fromAddress: 'no-reply@ornek.app',
  });
  assert.equal(loadWorkerConfig({ ...smtp, MAIL_SMTP_HOST: '::1', MAIL_SMTP_PORT: '2525', MAIL_FROM: 'no-reply@ornek.app' }).mail.transport, 'smtp');
  assert.throws(() => loadWorkerConfig({ ...smtp, MAIL_SMTP_HOST: undefined }), /MAIL_SMTP_HOST/);
  for (const host of ['smtp.ornek.app', 'localhost', '10.0.0.5', '127.0.0.2']) {
    assert.throws(() => loadWorkerConfig({ ...smtp, MAIL_SMTP_HOST: host }), /yerel|127\.0\.0\.1/, host);
  }
  assert.throws(() => loadWorkerConfig({ ...smtp, MAIL_SMTP_PORT: '0' }), /MAIL_SMTP_PORT/);
  for (const from of ['a <a@b.invalid>\r\nBcc: x@y.app', 'ad "x" <a@ornek.app>', 'a@', 'çağrı@ornek.app', 'a <a@ornek.app> b']) {
    assert.throws(() => loadWorkerConfig({ ...smtp, MAIL_FROM: from }), /MAIL_FROM/, from);
  }
  assert.throws(() => loadWorkerConfig({ ...local, OUTBOX_POLL_MS: '0' }), /OUTBOX_POLL_MS/);
  assert.equal(loadWorkerConfig({ ...local, OUTBOX_POLL_MS: '20', WORKER_RETRY_BASE_MS: '50' }).retryBaseMs, 50);
  // Mobil push (NOT-03): sağlayıcı seçilene kadar kapalı; dosya taşıyıcısı yalnız local/ci ve dizinle.
  assert.deepEqual(w.push, { transport: 'none' });
  assert.deepEqual(loadWorkerConfig({ ...local, PUSH_TRANSPORT: 'file', PUSH_FILE_DIR: '/tmp/x' }).push, { transport: 'file', dir: '/tmp/x' });
  assert.throws(() => loadWorkerConfig({ ...local, PUSH_TRANSPORT: 'file' }), /PUSH_FILE_DIR/);
  assert.throws(() => loadWorkerConfig({ ...local, PUSH_TRANSPORT: 'expo' }), /PUSH_TRANSPORT/);
  // İYS (ACC-06): bağlantı seçilene kadar kapalı; dosya taşıyıcısı yalnız local/ci ve dizinle.
  assert.deepEqual(w.iys, { transport: 'none' });
  assert.deepEqual(loadWorkerConfig({ ...local, IYS_TRANSPORT: 'file', IYS_FILE_DIR: '/tmp/x' }).iys, { transport: 'file', dir: '/tmp/x' });
  assert.throws(() => loadWorkerConfig({ ...local, IYS_TRANSPORT: 'file' }), /IYS_FILE_DIR/);
  assert.throws(() => loadWorkerConfig({ ...local, IYS_TRANSPORT: 'api' }), /IYS_TRANSPORT/);
  // SMS (ADM-15, ADM-16): local/ci'de varsayılan gönderim yok; dosya taşıyıcısı yalnız local/ci ve mutlak dizinle.
  assert.deepEqual(w.sms, { transport: 'none' });
  assert.deepEqual(loadWorkerConfig({ ...local, SMS_TRANSPORT: 'none' }).sms, { transport: 'none' });
  assert.deepEqual(loadWorkerConfig({ ...local, SMS_TRANSPORT: 'file', SMS_FILE_DIR: '/tmp/x' }).sms, { transport: 'file', dir: '/tmp/x' });
  assert.throws(() => loadWorkerConfig({ ...local, SMS_TRANSPORT: 'file' }), /SMS_FILE_DIR/);
  assert.throws(() => loadWorkerConfig({ ...local, SMS_TRANSPORT: 'file', SMS_FILE_DIR: 'goreli' }), /mutlak/);
  assert.throws(() => loadWorkerConfig({ ...local, SMS_TRANSPORT: 'netgsm' }), /SMS_TRANSPORT/);
  const prod = { ...local, APP_PROFILE: 'prod', APP_PUBLIC_ORIGIN: 'https://ornek.app', MEDIA_STORE_DIR: '/var/lib/ornek/media', MEDIA_IMAGE_SOCKET: '/run/ornek-image.sock' };
  assert.throws(() => loadWorkerConfig(prod), /yalnız local\/ci/);
  assert.throws(() => loadWorkerConfig({ ...prod, APP_PUBLIC_ORIGIN: 'http://ornek.app' }), /https/);
  assert.throws(() => loadWorkerConfig({ ...prod, MAIL_TRANSPORT: 'ses', OUTBOX_POLL_MS: '20' }), /MAIL_TRANSPORT/);
  // sendmail (G-100, Karar 26): aynı makinedeki aktarıcının komutu; yol mutlak olmalı, PATH'ten aranmaz.
  const sendmail = { ...local, MAIL_TRANSPORT: 'sendmail', MAIL_FROM: 'Örnek <no-reply@ornek.app>' };
  assert.deepEqual(loadWorkerConfig(sendmail).mail, {
    transport: 'sendmail',
    path: '/usr/sbin/sendmail',
    from: 'Örnek <no-reply@ornek.app>',
    fromName: 'Örnek',
    fromAddress: 'no-reply@ornek.app',
  });
  assert.equal((loadWorkerConfig({ ...sendmail, MAIL_SENDMAIL_PATH: '/usr/lib/sendmail' }).mail as { path: string }).path, '/usr/lib/sendmail');
  for (const path of ['sendmail', './sendmail', '', '/usr/sbin/send mail']) {
    assert.throws(() => loadWorkerConfig({ ...sendmail, MAIL_SENDMAIL_PATH: path }), /MAIL_SENDMAIL_PATH/, path);
  }
  assert.throws(() => loadWorkerConfig({ ...sendmail, MAIL_FROM: 'Örnek <no-reply@ornek>' }), /MAIL_FROM/);

  // Üretimde SMTP: yerel döngü ve gerçek alan adıyla açılır; ayrılmış alan adı ve uzak sunucu reddedilir.
  const prodSmtp = {
    ...prod,
    MAIL_TRANSPORT: 'smtp',
    MAIL_SMTP_HOST: '127.0.0.1',
    MAIL_FROM: 'ornek <no-reply@ornek.app>',
    LOG_FORMAT: 'json',
    DATABASE_URL_WORKER: 'postgres://app_worker@db.internal/travel?sslmode=verify-full',
    VALKEY_URL: 'rediss://kv.internal',
    WEATHER_PROVIDER: 'disabled',
    ROUTING_PROVIDER: 'disabled',
  };
  // Yüklenen görseli çözen birim (G-111): soketi verilmeyen worker üretimde başlamaz.
  assert.throws(() => loadWorkerConfig({ ...prodSmtp, MEDIA_IMAGE_SOCKET: '' }), /MEDIA_IMAGE_SOCKET/);
  assert.equal(loadWorkerConfig(prodSmtp).mail.transport, 'smtp');
  assert.throws(() => loadWorkerConfig({ ...prodSmtp, MAIL_FROM: 'a <a@b.invalid>' }), /gerçek bir alan adı/);
  assert.throws(() => loadWorkerConfig({ ...prodSmtp, MAIL_SMTP_HOST: 'smtp.ornek.app' }), /MAIL_SMTP_HOST/);
  const prodSendmail = { ...prodSmtp, MAIL_TRANSPORT: 'sendmail', MAIL_SMTP_HOST: undefined };
  assert.equal(loadWorkerConfig(prodSendmail).mail.transport, 'sendmail');
  assert.throws(() => loadWorkerConfig({ ...prodSendmail, MAIL_FROM: 'ornek <no-reply@ornek.test>' }), /gerçek bir alan adı/);
  assert.throws(() => loadWorkerConfig({ ...prod, PUSH_TRANSPORT: 'file', PUSH_FILE_DIR: '/tmp/x' }), /yalnız local\/ci/);
  assert.throws(() => loadWorkerConfig({ ...prod, IYS_TRANSPORT: 'file', IYS_FILE_DIR: '/tmp/x' }), /yalnız local\/ci/);
  assert.throws(() => loadWorkerConfig({ ...prodSmtp, SMS_TRANSPORT: 'file', SMS_FILE_DIR: '/tmp/x' }), /yalnız local\/ci/);
  // ADM-16: staging/prod'da sağlayıcı panelden seçilir; sahte sağlayıcı adresi üretimde süreci durdurur; `none` acil kapatmadır.
  assert.deepEqual(loadWorkerConfig(prodSmtp).sms, { transport: 'configured', testBaseUrl: null });
  assert.deepEqual(loadWorkerConfig({ ...prodSmtp, SMS_TRANSPORT: 'none' }).sms, { transport: 'none' });
  assert.throws(() => loadWorkerConfig({ ...prodSmtp, SMS_PROVIDER_TEST_BASE_URL: 'http://127.0.0.1:3199' }), /yalnız local\/ci/);
});

test('beklenmeyen hata gövdesi ayrıntı sızdırmaz', () => {
  const body = problemBody(Problems.internalError(), 'rid', 'https://example.internal/problems/');
  assert.deepEqual(Object.keys(body).sort(), ['code', 'detail', 'instance', 'requestId', 'status', 'title', 'type']);
  assert.equal(body.code, 'internal-error');
});

test('modül önbelleği: yalnız modül önekli anahtar ve sınırlı süre; hız sınırı/oturum/kuyruk önekleri yazılamaz', async () => {
  const calls: unknown[][] = [];
  const fake = {
    get: (k: string) => Promise.resolve(`v:${k}`),
    set: (...a: unknown[]) => {
      calls.push(a);
      return Promise.resolve('OK');
    },
  };
  const cache = new KvCache(fake as unknown as Redis);
  assert.equal(await cache.get('wx:v1:407:303:bm'), 'v:wx:v1:407:303:bm');
  await cache.set('wx:v1:407:303:bm', 'x', 60_000);
  assert.deepEqual(calls, [['wx:v1:407:303:bm', 'x', 'PX', 60_000]]);
  for (const key of ['rl:read:1:60:1', 'rla:admin-read:1:60:1', 'captcha:seen:1', 'bull:email-send:1', 'bullmq:email-send:1', 'sess:abc', 'wx', 'WX:a', 'wx:a b', `wx:${'a'.repeat(201)}`]) {
    assert.throws(() => cache.get(key), /Geçersiz önbellek anahtarı/, key);
  }
  await assert.rejects(cache.set('wx:a', 'x', 0), /süresi/);
  await assert.rejects(cache.set('wx:a', 'x', 25 * 3_600_000), /süresi/);
  await assert.rejects(cache.set('wx:a', 'x', 1.5), /süresi/);
});
