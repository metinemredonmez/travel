// SEC-1 çapraz test: başlangıç reddi (OPS-01, KEY-01, OPS-02; 40 §14.1, §17.1 aşama 8).
// Depo herkese açık: testlerin ve yerel kurulumun sır değerleri herkesçe bilinir. Üretim profili bu değerlerden
// hiçbiriyle, eksik ya da kısa sırla, http origin'le ya da yalnız test için açılan ayarla başlamaz. Hata mesajı
// sırrın değerini taşımaz (log ve CI çıktısı).
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { isPublicExampleValue, loadConfig, loadWorkerConfig } from '../../src/platform/config.js';
import { useTestEnv } from '../support/env.js';

const SECRET_KEYS = [
  'RATE_LIMIT_KEY',
  'CSRF_KEY',
  'IDENTITY_PEPPER',
  'CURSOR_KEY',
  'REDIRECT_KEY',
  'EMAIL_SECRET_KEK',
  'EMAIL_ADDRESS_HMAC_KEY',
  'PAYOUT_KEK',
] as const;

const random = (): string => randomBytes(32).toString('base64url');

function prodEnv(profile: 'prod' | 'staging' = 'prod'): Record<string, string> {
  const env: Record<string, string> = {
    APP_PROFILE: profile,
    DATABASE_URL_API: 'postgres://app_api@db.internal/travel?sslmode=verify-full',
    VALKEY_URL: 'rediss://valkey.internal:6380',
    WEB_ORIGINS: 'https://ornek.app',
    APP_PUBLIC_ORIGIN: 'https://ornek.app',
    PRIVACY_NOTICE_VERSION: 'v1',
    EMAIL_SECRET_KEK_VERSION: '1',
    PAYOUT_KEK_VERSION: '1',
    WEATHER_PROVIDER: 'disabled',
    ROUTING_PROVIDER: 'disabled',
    CAPTCHA_PROVIDER: 'turnstile',
    CAPTCHA_SECRET: random(),
  };
  for (const key of SECRET_KEYS) env[key] = random();
  return env;
}

function rejection(env: Record<string, string | undefined>): Error {
  try {
    loadConfig(env);
  } catch (err) {
    return err as Error;
  }
  assert.fail('yapılandırma kabul edildi');
}

test('yerel kurulum: `.env.example` olduğu gibi kopyalanınca api ve worker başlar (G-45)', () => {
  // Derlenmiş test `dist/test/unit` altında çalışır; kök beş üsttedir. Kişinin kendi `.env` dosyası okunmaz.
  const template = parseEnv(readFileSync(new URL('../../../../../.env.example', import.meta.url), 'utf8'));
  assert.equal(loadConfig({ ...template }).profile, 'local');
  assert.equal(loadWorkerConfig({ ...template }).profile, 'local');
  for (const key of SECRET_KEYS) assert.ok(isPublicExampleValue(template[key] ?? ''), `${key}: şablonda yalnız örnek değer durur`);
});

test('olumlu kontrol: rastgele sırlarla prod ve staging başlar', () => {
  assert.equal(loadConfig(prodEnv()).profile, 'prod');
  assert.equal(loadConfig(prodEnv('staging')).profile, 'staging');
});

test('her sır: eksik, kısa ya da depodaki örnek değerle prod başlamaz; mesaj değeri taşımaz', () => {
  // Testlerin gerçekte kullandığı değerler (test/support/env.ts) ve yerel kurulum öneki.
  useTestEnv();
  const testValues = Object.fromEntries(SECRET_KEYS.map((k) => [k, process.env[k] as string]));
  for (const key of SECRET_KEYS) {
    const missing = { ...prodEnv(), [key]: undefined };
    assert.match(rejection(missing).message, new RegExp(`Yapılandırma eksik: ${key}$`));
    const short = random().slice(0, 31);
    const shortErr = rejection({ ...prodEnv(), [key]: short });
    assert.match(shortErr.message, new RegExp(`Sır çok kısa: ${key}$`));
    assert.ok(!shortErr.message.includes(short));
    for (const value of [testValues[key] as string, `local-only-${random()}`, `test-only-${random()}`]) {
      assert.ok(isPublicExampleValue(value), key);
      for (const profile of ['prod', 'staging'] as const) {
        const err = rejection({ ...prodEnv(profile), [key]: value });
        assert.match(err.message, new RegExp(`örnek sır üretimde kullanılamaz: ${key}$`));
        assert.ok(!err.message.includes(value), `${key}: mesaj değeri taşıyor`);
      }
    }
  }
});

test('KEY-01, NET-01: staging ve prod TLS\'siz ya da doğrulamasız veritabanı ve Valkey bağlantısıyla başlamaz; mesaj adresi taşımaz', () => {
  // Worker aynı denetimi (requireTransportTls) kullanır; e-posta sağlayıcısı seçilene kadar staging/prod'da zaten açılmaz.
  for (const profile of ['prod', 'staging'] as const) {
    const env = prodEnv(profile);
    // Adresteki parola mesaja sızmamalı; değer çalışma anında kurulur (depoda parolalı adres yazılmaz).
    const pw = ['gizli', 'parola', '123'].join('-');
    const db = (query: string): string => `postgres://app_api:${pw}@db.internal/travel${query}`;
    const badDb = ['', '?sslmode=require', '?sslmode=disable', '?sslmode=prefer', '?sslmode=verify-full&sslmode=disable', '?sslmode=verify-ca'].map(db);
    for (const url of badDb) {
      const err = rejection({ ...env, DATABASE_URL_API: url });
      assert.match(err.message, /DATABASE_URL_API .*sslmode=verify-full/, `${profile} ${url.split('?')[1] ?? 'yok'}`);
      assert.ok(!err.message.includes(pw), 'mesaj adresi taşımaz');
    }
    for (const url of [`redis://:${pw}@valkey.internal:6379`, 'valkey://valkey.internal:6379']) {
      const err = rejection({ ...env, VALKEY_URL: url });
      assert.match(err.message, /VALKEY_URL .*rediss:\/\//);
      assert.ok(!err.message.includes(pw));
    }
  }
});

test('AUT-02: staging ve prod CAPTCHA sağlayıcısız, yerel taklitle, test ya da örnek sırla başlamaz; mesaj sırrı taşımaz', () => {
  // Sağlayıcıların herkese açık test sırları (her token'ı geçirir; koruma yok). Değer çalışma anında kurulur.
  const turnstileTest = `1x${'0'.repeat(31)}AA`;
  const hcaptchaTest = `0x${'0'.repeat(40)}`;
  for (const profile of ['staging', 'prod'] as const) {
    const env = prodEnv(profile);
    assert.match(rejection({ ...env, CAPTCHA_PROVIDER: undefined }).message, /CAPTCHA_PROVIDER/);
    assert.match(rejection({ ...env, CAPTCHA_PROVIDER: 'disabled' }).message, /CAPTCHA_PROVIDER/);
    assert.match(rejection({ ...env, CAPTCHA_PROVIDER: 'recaptcha' }).message, /CAPTCHA_PROVIDER/);
    assert.match(rejection({ ...env, CAPTCHA_SECRET: undefined }).message, /CAPTCHA_SECRET/);
    assert.match(rejection({ ...env, CAPTCHA_STUB_BASE_URL: 'http://127.0.0.1:9' }).message, /yalnız local\/ci/);
    for (const value of [turnstileTest, hcaptchaTest, `test-only-${random()}`, `local-only-${random()}`, 'kisa']) {
      const err = rejection({ ...env, CAPTCHA_SECRET: value });
      assert.match(err.message, /CAPTCHA_SECRET/);
      assert.ok(!err.message.includes(value));
    }
    // hCaptcha `hostname` alanı kimlik doğrulamada kullanılmaz; bağ akış başına site anahtarıyla kurulur (D2-05).
    const keys = { CAPTCHA_SITE_KEY_OTP_REQUEST: 'ornek-site-anahtari-giris', CAPTCHA_SITE_KEY_TRIP_JOIN: 'ornek-site-anahtari-katilim' };
    assert.match(rejection({ ...env, CAPTCHA_PROVIDER: 'hcaptcha' }).message, /CAPTCHA_SITE_KEY_OTP_REQUEST/);
    assert.match(rejection({ ...env, CAPTCHA_PROVIDER: 'hcaptcha', CAPTCHA_SITE_KEY_OTP_REQUEST: keys.CAPTCHA_SITE_KEY_OTP_REQUEST }).message, /CAPTCHA_SITE_KEY_TRIP_JOIN/);
    assert.match(
      rejection({ ...env, CAPTCHA_PROVIDER: 'hcaptcha', ...keys, CAPTCHA_SITE_KEY_TRIP_JOIN: keys.CAPTCHA_SITE_KEY_OTP_REQUEST }).message,
      /farklı olmalı/,
    );
    assert.match(rejection({ ...env, CAPTCHA_PROVIDER: 'hcaptcha', ...keys, CAPTCHA_SITE_KEY: 'ornek-tek-anahtar-01' }).message, /CAPTCHA_SITE_KEY kaldırıldı/);
    const h = loadConfig({ ...env, CAPTCHA_PROVIDER: 'hcaptcha', ...keys }).captcha;
    assert.deepEqual(h.provider === 'hcaptcha' ? [h.verifyUrl, h.siteKeys] : [], [
      'https://api.hcaptcha.com/siteverify',
      { otp_request: keys.CAPTCHA_SITE_KEY_OTP_REQUEST, trip_join: keys.CAPTCHA_SITE_KEY_TRIP_JOIN },
    ]);
  }
  const t = loadConfig(prodEnv()).captcha;
  assert.deepEqual(t.provider === 'turnstile' ? [t.verifyUrl, t.hostnames] : [], [
    'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    ['ornek.app'],
  ]);
});

test('CAPTCHA local/ci: kapalı varsayılan; ci yalnız yerel taklitle açar; taklit adres yalnız loopback', () => {
  useTestEnv();
  assert.equal(loadConfig(process.env).captcha.provider, 'disabled');
  const on = { ...process.env, CAPTCHA_PROVIDER: 'turnstile', CAPTCHA_SECRET: `1x${'0'.repeat(31)}AA` };
  assert.match(rejection(on).message, /CAPTCHA_STUB_BASE_URL/);
  assert.match(rejection({ ...on, CAPTCHA_STUB_BASE_URL: 'http://captcha.example:8080' }).message, /yerel adres/);
  const c = loadConfig({ ...on, CAPTCHA_STUB_BASE_URL: 'http://127.0.0.1:4555' }).captcha;
  assert.deepEqual(c.provider === 'turnstile' ? [c.verifyUrl, c.hostnames] : [], ['http://127.0.0.1:4555/turnstile/siteverify', ['127.0.0.1']]);
});

test('test ortamının tamamı üretim profiliyle başlamaz', () => {
  useTestEnv();
  const env = { ...process.env, APP_PROFILE: 'prod', WEB_ORIGINS: 'https://ornek.app', APP_PUBLIC_ORIGIN: 'https://ornek.app' };
  assert.match(rejection(env).message, /örnek sır üretimde kullanılamaz/);
});

test('yalnız test için açılan ayarlar ve http origin üretimde reddedilir', () => {
  const env = prodEnv();
  assert.match(rejection({ ...env, RATE_LIMIT_OVERRIDES: '{"api-read":[{"limit":1000,"windowSeconds":60}]}' }).message, /yalnız local\/ci/);
  assert.match(rejection({ ...env, LOG_FORMAT: 'pretty' }).message, /LOG_FORMAT/);
  assert.match(rejection({ ...env, WEB_ORIGINS: 'http://ornek.app' }).message, /https/);
  assert.match(rejection({ ...env, APP_PUBLIC_ORIGIN: 'http://ornek.app' }).message, /https/);
  // Aynı değer iki amaçta kullanılamaz (anahtar ayrımı).
  assert.match(rejection({ ...env, CURSOR_KEY: env.CSRF_KEY }).message, /CURSOR_KEY/);
  assert.match(rejection({ ...env, APP_PROFILE: 'dev' }).message, /APP_PROFILE/);
});

test('yerel ve CI profilinde örnek değerler çalışır (yalnız üretim reddeder)', () => {
  useTestEnv();
  assert.equal(loadConfig(process.env).profile, 'ci');
});
