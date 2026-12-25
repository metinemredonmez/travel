import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Mobil erişim JWT'si için test anahtarı (SES-M); her süreçte yeni üretilir, hiçbir yerde saklanmaz. */
export const MOBILE_TEST_KEY = generateKeyPairSync('ec', { namedCurve: 'P-256' });
export const MOBILE_TEST_KID = 'test-mobile-1';

/**
 * Üretim profili kuran yapılandırma testleri için staging/prod'un zorunlu bağlantı ayarları: TLS'li örnek adresler
 * (KEY-01, NET-01: veritabanı `sslmode=verify-full`, Valkey `rediss://`) ve CAPTCHA sağlayıcısı (AUT-02; sır her
 * süreçte rastgele). Bağlanılmaz; parola yok.
 */
export function productionUrls(): Record<string, string> {
  return {
    DATABASE_URL_API: 'postgres://app_api@db.internal:5432/travel?sslmode=verify-full',
    DATABASE_URL_WORKER: 'postgres://app_worker@db.internal:5432/travel?sslmode=verify-full',
    VALKEY_URL: 'rediss://valkey.internal:6380',
    CAPTCHA_PROVIDER: 'turnstile',
    CAPTCHA_SECRET: randomBytes(24).toString('base64url'),
    // Medya deposu (ADM-03): worker'da staging/prod'da zorunlu mutlak yol; yapılandırma testinde dizine dokunulmaz.
    MEDIA_STORE_DIR: '/var/lib/ornek/media',
    // Görsel biriminin soketi (G-111): worker'da staging/prod'da zorunlu; testte bağlanılmaz.
    MEDIA_IMAGE_SOCKET: '/run/ornek-image.sock',
  };
}

/**
 * Üretim profili kuran testler için rastgele sırlar. Depodaki `test-only-` değerleri herkese açıktır ve
 * staging/prod'da reddedilir (KEY-01); üretim profilli bir yapılandırma bunları bu yardımcıyla değiştirir.
 */
export function productionSecrets(): Record<string, string> {
  const keys = [
    'RATE_LIMIT_KEY',
    'CSRF_KEY',
    'IDENTITY_PEPPER',
    'CURSOR_KEY',
    'REDIRECT_KEY',
    'EMAIL_SECRET_KEK',
    'EMAIL_ADDRESS_HMAC_KEY',
    'PAYOUT_KEK',
    'INTEGRATION_SECRET_KEK',
  ];
  return Object.fromEntries(keys.map((k) => [k, randomBytes(32).toString('base64url')]));
}

// Testler yerel/CI ortamında çalışır; üretim profili yalnız negatif testlerde kurulur.
export function useTestEnv(overrides: Record<string, string> = {}): void {
  process.env.APP_PROFILE = overrides.APP_PROFILE ?? 'ci';
  process.env.DATABASE_URL_API =
    overrides.DATABASE_URL_API ?? process.env.DATABASE_URL_API_TEST ?? 'postgres://app_api@127.0.0.1:1/unused';
  process.env.VALKEY_URL = overrides.VALKEY_URL ?? process.env.VALKEY_URL_TEST ?? 'redis://127.0.0.1:1/15';
  process.env.RATE_LIMIT_KEY = overrides.RATE_LIMIT_KEY ?? 'test-only-rate-limit-key-0123456789abcdef';
  process.env.CSRF_KEY = 'test-only-csrf-key-0123456789abcdef01';
  process.env.CURSOR_KEY = 'test-only-cursor-key-0123456789abcdef01';
  process.env.REDIRECT_KEY = 'test-only-redirect-key-0123456789abcdef';
  process.env.IDENTITY_PEPPER = 'test-only-identity-pepper-0123456789ab';
  process.env.WEB_ORIGINS = 'http://127.0.0.1:3000';
  process.env.APP_PUBLIC_ORIGIN = 'http://127.0.0.1:3000';
  process.env.MAIL_TRANSPORT = 'file';
  process.env.MAIL_FILE_DIR = process.env.MAIL_FILE_DIR_TEST ?? join(tmpdir(), 'travel-test-mail');
  process.env.MAIL_FROM = 'travel test <no-reply@travel.invalid>';
  // Medya deposu (ADM-03): testin kendi dizini; geliştiricinin yerel deposuna dokunulmaz.
  process.env.MEDIA_STORE_DIR = overrides.MEDIA_STORE_DIR ?? join(tmpdir(), 'travel-test-media');
  process.env.PRIVACY_NOTICE_VERSION = 'test-1';
  process.env.EMAIL_SECRET_KEK = 'test-only-email-secret-kek-0123456789ab';
  process.env.EMAIL_SECRET_KEK_VERSION = '1';
  process.env.EMAIL_ADDRESS_HMAC_KEY = 'test-only-email-address-hmac-0123456789';
  process.env.PAYOUT_KEK = 'test-only-payout-kek-0123456789abcdef01';
  process.env.PAYOUT_KEK_VERSION = '1';
  // Panelden girilen giriş sağlayıcısı sırlarının KEK'i (0067; api-admin ve worker aynı değer).
  process.env.INTEGRATION_SECRET_KEK = 'test-only-integration-secret-kek-0123456789';
  process.env.INTEGRATION_SECRET_KEK_VERSION = '1';
  // SMS sağlayıcısı testte gerçek adrese gitmez; sahte sağlayıcıyı kullanan test kendi yerel adresini verir.
  delete process.env.SMS_PROVIDER_TEST_BASE_URL;
  // Ürün sağlayıcısı (ADM-18) da öyle: sağlayıcı kapalı doğar, taklidi kullanan test adresini kendisi verir.
  delete process.env.PROVIDER_TEST_BASE_URL;
  // Vekil arkası (G-101): testte varsayılan hiçbir vekile güvenilmez; vekil davranışını sınayan test listeyi kendisi verir.
  delete process.env.TRUSTED_PROXY_ADDRESSES;
  process.env.DATABASE_URL_WORKER =
    overrides.DATABASE_URL_WORKER ?? process.env.DATABASE_URL_WORKER_TEST ?? 'postgres://app_worker@127.0.0.1:1/unused';
  // worker testleri saniyeler içinde bitsin: röle sık döner, yeniden deneme beklemesi kısa.
  process.env.OUTBOX_POLL_MS = '20';
  process.env.WORKER_RETRY_BASE_MS = '50';
  if (!('RATE_LIMIT_OVERRIDES' in overrides)) delete process.env.RATE_LIMIT_OVERRIDES;
  // Hava sağlayıcısı testte varsayılan kapalı; açık olan testler yerel taklit sunucuyu verir (dışarı istek yok).
  process.env.WEATHER_PROVIDER = 'disabled';
  delete process.env.OPEN_METEO_BASE_URL;
  delete process.env.OPEN_METEO_API_KEY;
  process.env.EARTHQUAKE_PROVIDER = 'disabled';
  delete process.env.EMSC_BASE_URL;
  // Rotalama da testte varsayılan kapalı (süreler yaklaşık); açık olan testler yerel Valhalla taklidini verir.
  process.env.ROUTING_PROVIDER = 'disabled';
  delete process.env.VALHALLA_BASE_URL;
  // Apple/Google girişi testte varsayılan kapalı; açık olan testler yerel OIDC taklidini verir (oidc-stub.ts).
  for (const k of [
    'OIDC_STUB_BASE_URL',
    // Panelde Google / Apple ile giriş (ADM-16 Faz B): ci'de taklit adresi yoksa kapalı.
    'SOCIAL_LOGIN_STUB_BASE_URL',
    'OIDC_GOOGLE_CLIENT_ID',
    'OIDC_GOOGLE_CLIENT_SECRET',
    'OIDC_APPLE_CLIENT_ID',
    'OIDC_APPLE_TEAM_ID',
    'OIDC_APPLE_KEY_ID',
    'OIDC_APPLE_PRIVATE_KEY',
    'OIDC_APPLE_BUNDLE_ID',
    'MOBILE_JWT_PREVIOUS_PUBLIC_KEY',
    'MOBILE_JWT_PREVIOUS_KEY_ID',
  ]) {
    delete process.env[k];
  }
  // Mobil oturum testte açık (yerel üretilmiş anahtar); kapalı davranışı test eden durum anahtarı boş verir.
  process.env.MOBILE_JWT_PRIVATE_KEY = MOBILE_TEST_KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.MOBILE_JWT_KEY_ID = MOBILE_TEST_KID;
  // AI servisi ve referans paketi testte varsayılan kapalı; açık olan testler yerel anahtar ve dizin verir (AI-S).
  for (const k of ['AI_SERVICE_URL', 'AI_SVC_JWT_PRIVATE_KEY', 'AI_REFERENCE_TRANSPORT', 'AI_REFERENCE_DIR', 'AI_REFERENCE_SIGNING_KEY']) {
    delete process.env[k];
  }
  // CAPTCHA testte varsayılan kapalı (aşım pencere sonuna dek ret); açık olan testler yerel taklidi verir (captcha-stub.ts).
  for (const k of ['CAPTCHA_PROVIDER', 'CAPTCHA_SECRET', 'CAPTCHA_SITE_KEY', 'CAPTCHA_SITE_KEY_OTP_REQUEST', 'CAPTCHA_SITE_KEY_TRIP_JOIN', 'CAPTCHA_STUB_BASE_URL']) {
    delete process.env[k];
  }
  for (const [k, v] of Object.entries(overrides)) process.env[k] = v;
}
