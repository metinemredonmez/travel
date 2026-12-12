// Ortam yapılandırması: eksik ya da geçersiz değer başlangıçta süreci durdurur (EXC-01, fail-closed).
export type AppProfile = 'local' | 'ci' | 'staging' | 'prod';

export interface ApiConfig {
  profile: AppProfile;
  host: string;
  port: number;
  healthHost: string;
  healthPort: number;
  databaseUrl: string;
  valkeyUrl: string;
  /** Hız sınırı anahtarlarındaki kimlik ve IP'nin HMAC anahtarı; Valkey'e ham değer yazılmaz. */
  rateLimitKey: string;
  /** Yalnız local/ci: yük ve entegrasyon testi için sınıf sınırlarını değiştirir. */
  rateLimitOverrides: Record<string, { limit: number; windowSeconds: number }[]>;
  problemTypeBase: string;
  /** CSRF çift gönderim token'ının HMAC anahtarı (WEB-03; 40 §8.4). */
  csrfKey: string;
  /** Kimlik modülünün HMAC anahtarı (OTP kodu, beta kodu, IP özeti; amaç etiketiyle ayrılır). */
  identityPepper: string;
  /** Durum değiştiren isteklerde kabul edilen `Origin` değerleri (WEB-03). */
  webOrigins: string[];
  /** Giriş ekranında gösterilen aydınlatma metni sürümü (ACC-06; [HUKUK-UZMAN] metin). */
  privacyNoticeVersion: string;
  /** api e-posta kutusuna yazar (giriş kodu şifreli); gönderimi worker yapar. */
  emailKeys: EmailKeys;
  /** Sayfalama imlecinin HMAC anahtarı: imleç imzalı ve sorgu parametrelerine bağlıdır (43-api §Sayfalama). */
  cursorKey: string;
  /** Dış bağlantı yönlendirme token'ının HMAC anahtarı: `/r/{token}` kayıtlı bağlantıya ve yüzeye bağlıdır (EXT-01). */
  redirectKey: string;
}

/** E-posta kutusunun anahtarları (41 §13.1; KEY-01). api ve worker aynı değerleri alır. */
export interface EmailKeys {
  /** Giriş kodunun zarf şifrelemesinde KEK'in türetildiği sır; KMS seçilene kadar sır yöneticisinden. */
  secretKek: string;
  /** Satırda saklanan anahtar sürümü; döndürmede eski sürümlü bekleyen kodlar süresi dolunca düşer. */
  secretKekVersion: number;
  /** Bastırma listesi ve tekilleştirme için adres HMAC anahtarı (ayrı pepper). */
  addressHmacKey: string;
}

/** worker süreci (40 §12): HTTP dinlemez; yalnız iç sağlık portu açar. */
export interface WorkerConfig {
  profile: AppProfile;
  healthHost: string;
  healthPort: number;
  /** app_worker rolü; api'nin rolüyle aynı olamaz (41 §16.1). */
  databaseUrl: string;
  valkeyUrl: string;
  /** E-postadaki bağlantıların sabit origin'i; istekteki Host kullanılmaz (MAIL-01). */
  appPublicOrigin: string;
  mail: { transport: 'file'; dir: string; from: string };
  emailKeys: EmailKeys;
  /** Outbox rölesinin bekleme aralığı (ms). Yalnız local/ci'de değiştirilebilir. */
  relayPollMs: number;
  /** Yalnız local/ci: yeniden deneme bekleme tabanını kısaltır (testler dakikalarca beklemesin). */
  retryBaseMs?: number;
}

function origin(value: string, key: string, profile: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Geçersiz origin: ${key}`);
  }
  if (url.origin !== value) throw new Error(`Origin yol ya da sorgu içeremez: ${key}`);
  if ((profile === 'staging' || profile === 'prod') && url.protocol !== 'https:') throw new Error(`Origin https olmalı: ${key}`);
  return url.origin;
}

function mail(env: NodeJS.ProcessEnv, profile: string): WorkerConfig['mail'] {
  const transport = required(env, 'MAIL_TRANSPORT');
  // Üretim e-posta sağlayıcısı henüz seçilmedi (43-api §3 açık soru). Seçilene kadar staging/prod başlamaz.
  if (transport !== 'file') throw new Error(`Desteklenmeyen MAIL_TRANSPORT: ${transport}`);
  if (profile !== 'local' && profile !== 'ci') throw new Error('MAIL_TRANSPORT=file yalnız local/ci profilinde kullanılabilir');
  return { transport, dir: required(env, 'MAIL_FILE_DIR'), from: required(env, 'MAIL_FROM') };
}

function overrides(env: NodeJS.ProcessEnv, profile: string): ApiConfig['rateLimitOverrides'] {
  const raw = env.RATE_LIMIT_OVERRIDES;
  if (raw === undefined || raw === '') return {};
  if (profile !== 'local' && profile !== 'ci') throw new Error('RATE_LIMIT_OVERRIDES yalnız local/ci profilinde kullanılabilir');
  const parsed = JSON.parse(raw) as unknown;
  if (typeof parsed !== 'object' || parsed === null) throw new Error('Geçersiz RATE_LIMIT_OVERRIDES');
  for (const windows of Object.values(parsed)) {
    if (!Array.isArray(windows) || windows.length === 0) throw new Error('Geçersiz RATE_LIMIT_OVERRIDES');
    for (const w of windows as { limit?: unknown; windowSeconds?: unknown }[]) {
      if (!Number.isInteger(w.limit) || !Number.isInteger(w.windowSeconds) || (w.windowSeconds as number) < 1) {
        throw new Error('Geçersiz RATE_LIMIT_OVERRIDES');
      }
    }
  }
  return parsed as ApiConfig['rateLimitOverrides'];
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value.trim() === '') throw new Error(`Yapılandırma eksik: ${key}`);
  return value;
}

// KEY-01: sırlar en az 32 karakter; yerel örnek değerler staging/prod'da kabul edilmez.
function secret(env: NodeJS.ProcessEnv, key: string): string {
  const value = required(env, key);
  if (value.length < 32) throw new Error(`Sır çok kısa: ${key}`);
  const profile = env.APP_PROFILE;
  if ((profile === 'staging' || profile === 'prod') && value.startsWith('local-only-')) {
    throw new Error(`Yerel örnek sır üretimde kullanılamaz: ${key}`);
  }
  return value;
}

function port(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`Geçersiz port: ${key}`);
  return n;
}

function privacyNotice(env: NodeJS.ProcessEnv): string {
  const v = required(env, 'PRIVACY_NOTICE_VERSION');
  if (!/^[0-9A-Za-z.-]{1,20}$/.test(v)) throw new Error('Geçersiz PRIVACY_NOTICE_VERSION');
  return v;
}

function appProfile(env: NodeJS.ProcessEnv): AppProfile {
  const profile = required(env, 'APP_PROFILE');
  if (!['local', 'ci', 'staging', 'prod'].includes(profile)) throw new Error(`Geçersiz APP_PROFILE: ${profile}`);
  return profile as AppProfile;
}

function emailKeys(env: NodeJS.ProcessEnv): EmailKeys {
  const version = Number(required(env, 'EMAIL_SECRET_KEK_VERSION'));
  if (!Number.isInteger(version) || version < 1 || version > 1_000_000) throw new Error('Geçersiz EMAIL_SECRET_KEK_VERSION');
  const keys = {
    secretKek: secret(env, 'EMAIL_SECRET_KEK'),
    secretKekVersion: version,
    addressHmacKey: secret(env, 'EMAIL_ADDRESS_HMAC_KEY'),
  };
  if (keys.secretKek === keys.addressHmacKey) throw new Error('EMAIL_SECRET_KEK ve EMAIL_ADDRESS_HMAC_KEY aynı olamaz');
  return keys;
}

/** Yalnız local/ci'de değiştirilebilen pozitif tamsayı ayarı. */
function localInt(env: NodeJS.ProcessEnv, key: string, profile: AppProfile, fallback: number | undefined, max: number): number | undefined {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  if (profile !== 'local' && profile !== 'ci') throw new Error(`${key} yalnız local/ci profilinde kullanılabilir`);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`Geçersiz ${key}`);
  return n;
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const profile = appProfile(env);
  const databaseUrl = required(env, 'DATABASE_URL_WORKER');
  // Yanlışlıkla api rolüyle bağlanılmasın: iki süreç ayrı rollerle çalışır.
  if (env.DATABASE_URL_API !== undefined && env.DATABASE_URL_API === databaseUrl) {
    throw new Error('DATABASE_URL_WORKER, DATABASE_URL_API ile aynı olamaz');
  }
  return {
    profile,
    healthHost: env.WORKER_HEALTH_HOST ?? '127.0.0.1',
    healthPort: port(env, 'WORKER_HEALTH_PORT', 8091),
    databaseUrl,
    valkeyUrl: required(env, 'VALKEY_URL'),
    appPublicOrigin: origin(required(env, 'APP_PUBLIC_ORIGIN'), 'APP_PUBLIC_ORIGIN', profile),
    mail: mail(env, profile),
    emailKeys: emailKeys(env),
    relayPollMs: localInt(env, 'OUTBOX_POLL_MS', profile, 500, 60_000) ?? 500,
    retryBaseMs: localInt(env, 'WORKER_RETRY_BASE_MS', profile, undefined, 60_000),
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const profile = appProfile(env);
  return {
    profile,
    // Yerelde yalnız localhost'a bağlanılır; diğer ortamlarda dağıtım yapılandırması belirler.
    host: env.API_HOST ?? '127.0.0.1',
    port: port(env, 'API_PORT', 8080),
    healthHost: env.API_HEALTH_HOST ?? '127.0.0.1',
    healthPort: port(env, 'API_HEALTH_PORT', 8090),
    databaseUrl: required(env, 'DATABASE_URL_API'),
    valkeyUrl: required(env, 'VALKEY_URL'),
    rateLimitKey: secret(env, 'RATE_LIMIT_KEY'),
    rateLimitOverrides: overrides(env, profile),
    problemTypeBase: env.PROBLEM_TYPE_BASE ?? 'https://example.internal/problems/',
    csrfKey: secret(env, 'CSRF_KEY'),
    identityPepper: secret(env, 'IDENTITY_PEPPER'),
    webOrigins: required(env, 'WEB_ORIGINS')
      .split(',')
      .map((o) => origin(o.trim(), 'WEB_ORIGINS', profile)),
    privacyNoticeVersion: privacyNotice(env),
    emailKeys: emailKeys(env),
    cursorKey: distinctFrom(secret(env, 'CURSOR_KEY'), 'CURSOR_KEY', env, ['RATE_LIMIT_KEY', 'CSRF_KEY', 'IDENTITY_PEPPER']),
    redirectKey: distinctFrom(secret(env, 'REDIRECT_KEY'), 'REDIRECT_KEY', env, [
      'RATE_LIMIT_KEY',
      'CSRF_KEY',
      'IDENTITY_PEPPER',
      'CURSOR_KEY',
    ]),
  };
}

/** Anahtar ayrımı (KEY-01): bir amaç için üretilen sır başka bir HMAC'te yeniden kullanılmaz. */
function distinctFrom(value: string, name: string, env: NodeJS.ProcessEnv, others: string[]): string {
  for (const other of others) {
    if (env[other] === value) throw new Error(`${name} ve ${other} aynı olamaz`);
  }
  return value;
}
