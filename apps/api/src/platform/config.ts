// Ortam yapılandırması: eksik ya da geçersiz değer başlangıçta süreci durdurur (EXC-01, fail-closed).
import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { parseTrustedProxies } from './client-ip.js';
import { parseMailFrom } from './mail-address.js';
import { parsePhoneCountries } from './phone.js';
export type AppProfile = 'local' | 'ci' | 'staging' | 'prod';
export type LogFormat = 'json' | 'pretty';

export interface ApiConfig {
  profile: AppProfile;
  /** Log biçimi (P-08; 40 §16.2). staging/prod'da yalnız `json`. */
  logFormat: LogFormat;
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
  /**
   * Kullanıcıya verilen bağlantıların (davet linki `/j/<token>`, aydınlatma metni, OG görseli) sabit origin'i
   * (MAIL-01). İstekteki Host ya da Origin'den üretilmez; worker'ın e-posta bağlantılarıyla aynı değer.
   */
  appPublicOrigin: string;
  /** Giriş ekranında gösterilen aydınlatma metni sürümü (ACC-06; [HUKUK-UZMAN] metin). */
  privacyNoticeVersion: string;
  /** api e-posta kutusuna yazar (giriş kodu şifreli); gönderimi worker yapar. */
  emailKeys: EmailKeys;
  /** Sayfalama imlecinin HMAC anahtarı: imleç imzalı ve sorgu parametrelerine bağlıdır (43-api §Sayfalama). */
  cursorKey: string;
  /** Dış bağlantı yönlendirme token'ının HMAC anahtarı: `/r/{token}` kayıtlı bağlantıya ve yüzeye bağlıdır (EXT-01). */
  redirectKey: string;
  /** IBAN zarf şifrelemesinin KEK kaynağı (LED-04; KEY-02). KMS seçilene kadar sır yöneticisindeki değerden türetilir. */
  payoutKeys: PayoutKeys;
  weather: WeatherConfig;
  routing: RoutingConfig;
  /** Apple ve Google ile giriş (ACC-02). Yapılandırılmayan sağlayıcı kapalıdır: başlatma 404 döner. */
  oidc: OidcConfig;
  /** Mobil oturum (SES-M). İmza anahtarı verilmezse mobil giriş kapalıdır (422) ve Bearer kimlik sayılmaz. */
  mobile: MobileAuthConfig | null;
  /** İç AI servisi (AI-S; 42 §2, 40 §8.8). Verilmezse AI servisi yok sayılır: asistan uçları 503 `unavailable`. */
  aiService: AiServiceConfig | null;
  /** CAPTCHA (AUT-02, AUT-05). `disabled`: eşik aşımı pencere sonuna dek ret (fail-closed); staging/prod'da zorunlu. */
  captcha: CaptchaConfig;
  /**
   * Güvenilen vekillerin adresleri (`TRUSTED_PROXY_ADDRESSES`; G-101, NET-03). Bağlantı bunlardan birinden geliyorsa ve
   * `X-Forwarded-For` tam olarak tek geçerli IP içeriyorsa istemci adresi odur (client-ip.ts). Boş: hiçbir vekile
   * güvenilmez (staging/prod'da başlangıçta uyarı). Geçersiz değerde süreç başlamaz.
   */
  trustedProxies: ReadonlySet<string>;
  /**
   * Medya deposunun kökü (`MEDIA_STORE_DIR`; worker ile aynı dizin). Api yalnız yayındaki fotoğrafı okur (PLC-01 AC3). Girilmemişse
   * null: süreç yine başlar, yanıtlarda fotoğraf yer almaz.
   */
  mediaStoreDir: string | null;
}

export type CaptchaProvider = 'turnstile' | 'hcaptcha';

/**
 * CAPTCHA sağlayıcısının sunucu doğrulaması (AUT-02, AUT-05; EXT-01). Doğrulama adresi kodda sabit; local/ci'de
 * yalnız yerel taklit (`CAPTCHA_STUB_BASE_URL`, loopback). Sağlayıcıya yalnız sır, token ve (hCaptcha) site anahtarı
 * gider; istemci IP'si gönderilmez (veri en aza indirme; KVKK aktarımı [HUKUK-UZMAN]).
 */
export type CaptchaConfig =
  | { provider: 'disabled' }
  | {
      provider: CaptchaProvider;
      verifyUrl: string;
      secret: string;
      /**
       * hCaptcha (D2-05; AUT-05, TOK-02): akış başına ayrı site anahtarı; doğrulamada işlemin anahtarı gönderilir
       * (`sitekey`), başka akışın widget'ında alınan token reddedilir. Turnstile'da amaç bağı `action` ile; null.
       */
      siteKeys: { readonly otp_request: string; readonly trip_join: string } | null;
      /** Turnstile yanıtındaki `hostname` bu kümede olmalı (WEB_ORIGINS ve APP_PUBLIC_ORIGIN host'ları). */
      hostnames: string[];
    };

/**
 * Sunucu doğrulama uçları (erişim 17.12.2026): https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ ,
 * https://docs.hcaptcha.com/ ("Verify the User Response Server Side").
 */
export const CAPTCHA_VERIFY_URLS: Record<CaptchaProvider, string> = {
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  hcaptcha: 'https://api.hcaptcha.com/siteverify',
};

// Sağlayıcıların herkese açık test sırları (her token'ı geçirir ya da reddeder; koruma yok). staging/prod'da reddedilir.
const CAPTCHA_TEST_SECRETS = [/^[123]x0{20,}AA$/, /^0x0+$/];

/**
 * api → ai çağrısı (AI-S; 40 §8.8; TOK-01, TOK-02, NET-01). Her istekte kısa ömürlü servis JWT'si (`typ=svc+jwt`,
 * EdDSA/Ed25519, `iss=api`, `aud=ai`) bu anahtarla imzalanır; anahtar başka hiçbir amaçta kullanılmaz.
 * local/ci'de adres yalnız yerel, diğer profillerde yalnız https (iç CA; 40 §8.8).
 */
export interface AiServiceConfig {
  baseUrl: string;
  signingKey: KeyObject;
  /**
   * ai'ın kullandığı modelin kimliği (`AI_MODEL_ID`; AI-03). Bütçe defteri fiyatı bununla bulur ve ai yanıtındaki
   * `model` bununla karşılaştırılır. Verilmezse geçerli fiyat bulunamaz ve ücretli çağrı başlamaz.
   */
  modelId: string | null;
}

/** İmzalı AI referans paketi (AI-S; 42 §2). Nesne deposu seçilene kadar yalnız local/ci'de dizine yazılır. */
export type AiReferenceConfig = { transport: 'none' } | { transport: 'file'; dir: string; signingKey: KeyObject };

/**
 * Mobil erişim JWT'si (43-api §3; 40 §14.3; TOK-01, TOK-02, KEY-03). Yalnız ES256 (P-256). İmza tek güncel anahtarla;
 * doğrulama güncel ve (döndürme örtüşmesinde) önceki açık anahtarla. `kid` yalnız bu kümeden seçim yapar.
 */
export interface MobileAuthConfig {
  /** `iss`: api'nin sabit origin'i (APP_PUBLIC_ORIGIN; istekteki Host'tan üretilmez). */
  issuer: string;
  signingKeyId: string;
  signingKey: KeyObject;
  verifyKeys: ReadonlyMap<string, KeyObject>;
}

export type OidcProviderName = 'apple' | 'google';

/**
 * OIDC sağlayıcısı (ACC-02; TOK-02: uç adresleri ve anahtar kaynağı yapılandırmadan, token'dan değil). Üretimde uç
 * adresleri kodda sabittir; local/ci'de yalnız yerel taklit sunucu (`OIDC_STUB_BASE_URL`, loopback) kullanılabilir.
 */
export interface OidcProviderConfig {
  name: OidcProviderName;
  clientId: string;
  /** Kabul edilen `iss` değerleri. İlki sağlayıcının kanonik adıdır (Apple istemci sırrının `aud` değeri). */
  issuers: string[];
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  /** Google: istemci sırrı. Apple: her token isteğinde ES256 ile imzalanan kısa ömürlü JWT (anahtar sır yöneticisinden). */
  secret: { kind: 'static'; value: string } | { kind: 'apple_jwt'; teamId: string; keyId: string; privateKey: KeyObject };
  /**
   * Mobil yerel SDK'nın ID token'ındaki `aud` (SES-M). Google: sunucu istemci kimliği (`clientId`; SDK'ya
   * `serverClientId` olarak verilir). Apple: uygulamanın paket kimliği (`OIDC_APPLE_BUNDLE_ID`). null: mobil yol kapalı.
   */
  mobileAudience: string | null;
}

export interface OidcConfig {
  google: OidcProviderConfig | null;
  apple: OidcProviderConfig | null;
}

/**
 * Sağlayıcıların keşif belgelerinden (erişim 17.12.2026): https://accounts.google.com/.well-known/openid-configuration ,
 * https://appleid.apple.com/.well-known/openid-configuration . Google `iss` değeri iki biçimde gelebilir
 * (https://developers.google.com/identity/openid-connect/openid-connect).
 */
export const OIDC_PROVIDERS: Record<OidcProviderName, Omit<OidcProviderConfig, 'name' | 'clientId' | 'secret' | 'mobileAudience'>> = {
  google: {
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
  },
  apple: {
    issuers: ['https://appleid.apple.com'],
    authorizationEndpoint: 'https://appleid.apple.com/auth/authorize',
    tokenEndpoint: 'https://appleid.apple.com/auth/token',
    jwksUri: 'https://appleid.apple.com/auth/keys',
  },
};

/** Deprem kaynağı (WX-02): EMSC SeismicPortal, anahtarsız ve CC BY 4.0. Kapalıyken deprem uyarısı oluşmaz. */
export interface EarthquakeConfig {
  provider: 'emsc' | 'disabled';
  baseUrl: string;
}

/**
 * Hava sağlayıcısı (40 §11, ADR-011). `disabled`: sağlayıcıya hiç istek gitmez, hava bileşeni nötr
 * (`weatherStatus = unavailable`; RAD-06 AC3). Adres yalnız origin; yol ve parametreler kodda sabit (EXT-01).
 */
export interface WeatherConfig {
  provider: 'open_meteo' | 'disabled';
  baseUrl: string;
  /** Ticari plan anahtarı (`apikey` sorgu parametresi); yalnız `customer-` host'una gönderilir. */
  apiKey: string | null;
}

/**
 * Rotalama motoru (40 §10, ADR-009). `disabled`: motora hiç istek gitmez; süreler kuş uçuşundan türetilir ve
 * "yaklaşık" etiketlenir (PRD §4.7). Motor kendi altyapımızdadır (Valhalla, OSM karoları); adres yalnız origin,
 * yol ve gövde kodda sabit (EXT-01). ci ve local'de yalnız loopback; staging/prod'da https (iç ağ, NET-04).
 */
export interface RoutingConfig {
  provider: 'valhalla' | 'disabled';
  baseUrl: string;
}

/** Ticari plan host'u (`customer-` öneki zorunlu) ve ücretsiz host (ticari kullanım yasak; yalnız yerel geliştirme). */
export const OPEN_METEO_COMMERCIAL = 'https://customer-api.open-meteo.com';
export const OPEN_METEO_FREE = 'https://api.open-meteo.com';
/**
 * Aynı sağlayıcının öbür servisleri (WX-03) ayrı host'ta: ticari planda aynı `customer-` öneki (belge: "The server URL requires
 * the prefix customer-", erişim 25.12.2026). Yerel taklitte tek adres. Ayrı ayar yok: adres tahmin yapılandırmasından türetilir.
 */
export function openMeteoOrigin(config: WeatherConfig, service: 'air-quality' | 'marine'): string {
  if (config.baseUrl === OPEN_METEO_COMMERCIAL) return `https://customer-${service}-api.open-meteo.com`;
  if (config.baseUrl === OPEN_METEO_FREE) return `https://${service}-api.open-meteo.com`;
  return config.baseUrl;
}
export const EMSC_ORIGIN = 'https://www.seismicportal.eu';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** E-posta kutusunun anahtarları (41 §13.1; KEY-01). api ve worker aynı değerleri alır. */
export interface PayoutKeys {
  kek: string;
  kekVersion: number;
}

export interface EmailKeys {
  /** Giriş kodunun zarf şifrelemesinde KEK'in türetildiği sır; KMS seçilene kadar sır yöneticisinden. */
  secretKek: string;
  /** Satırda saklanan anahtar sürümü; döndürmede eski sürümlü bekleyen kodlar süresi dolunca düşer. */
  secretKekVersion: number;
  /** Bastırma listesi ve tekilleştirme için adres HMAC anahtarı (ayrı pepper). */
  addressHmacKey: string;
}

/** worker süreci (40 §12): HTTP dinlemez; yalnız iç sağlık portu açar. */
/**
 * E-posta taşıyıcısı (NOT-02). Sahip kararı (20.12.2026, Karar 26): iletiler kendi posta sunucumuzdan çıkar.
 * `file` yalnız local/ci. `sendmail`: aynı makinedeki aktarıcının komutu (ağ ve parola yok). `smtp`: aynı makinedeki
 * aktarıcıya düz SMTP; taşıyıcıda TLS ve kimlik doğrulama olmadığı için adres yalnız yerel döngü olabilir.
 */
export type MailConfig =
  | { transport: 'file'; dir: string; from: string }
  | { transport: 'sendmail'; path: string; from: string; fromName: string | null; fromAddress: string }
  | { transport: 'smtp'; host: string; port: number; from: string; fromName: string | null; fromAddress: string };

export interface WorkerConfig {
  profile: AppProfile;
  logFormat: LogFormat;
  healthHost: string;
  healthPort: number;
  /** app_worker rolü; api'nin rolüyle aynı olamaz (41 §16.1). */
  databaseUrl: string;
  valkeyUrl: string;
  /** E-postadaki bağlantıların sabit origin'i; istekteki Host kullanılmaz (MAIL-01). */
  appPublicOrigin: string;
  /**
   * Admin güvenlik e-postalarındaki (kayıt doğrulama, şifre yenileme; 0065) bağlantıların sabit origin'i (MAIL-01).
   * İsteğe bağlı: yoksa bu e-postalar gönderilmez (`template_origin_missing`); öteki e-postalar etkilenmez.
   */
  adminPublicOrigin: string | null;
  mail: MailConfig;
  /** Mobil push (NOT-03). Sağlayıcı seçilene kadar `none`; `file` yalnız local/ci. */
  push: { transport: 'none' } | { transport: 'file'; dir: string };
  /** İYS aktarımı (ACC-06). Bağlantı (doğrudan ya da entegratör) seçilene kadar `none`; `file` yalnız local/ci. */
  iys: { transport: 'none' } | { transport: 'file'; dir: string };
  /**
   * SMS (ADM-15, ADM-16; panelde telefonla giriş kodu). `configured` (staging/prod varsayılanı): sağlayıcı (Netgsm ya da
   * İleti Merkezi) ve anahtarları panelden girilir, gönderim anında okunur; ayar yok, kapalı ya da eksikse satır
   * `failed` / `provider_missing`. `file` yalnız local/ci: ileti dosyaya yazılır. `none` (local/ci varsayılanı): gönderim
   * yok. `testBaseUrl` yalnız local/ci (sahte sağlayıcı); staging/prod'da `SMS_PROVIDER_TEST_BASE_URL` süreci durdurur.
   */
  sms: { transport: 'none' } | { transport: 'file'; dir: string } | { transport: 'configured'; testBaseUrl: string | null };
  /** Yalnız local/ci: dış ürün sağlayıcısının (Viator) yerine geçen yerel taklit (ADM-18); staging/prod'da süreci durdurur. */
  offerProviderTestBaseUrl: string | null;
  /** Panelden girilen sağlayıcı sırlarının KEK'i (0067; api-admin ile aynı değer). Yoksa `configured` gönderemez. */
  integrationKeys: IntegrationKeys | null;
  emailKeys: EmailKeys;
  /** Outbox rölesinin bekleme aralığı (ms). Yalnız local/ci'de değiştirilebilir. */
  relayPollMs: number;
  /** Yalnız local/ci: yeniden deneme bekleme tabanını kısaltır (testler dakikalarca beklemesin). */
  retryBaseMs?: number;
  /** Panel için kuyruk durumu ve nabız aralığı (ADM-10, A-14). Yalnız local/ci'de değiştirilebilir. */
  jobSnapshotMs: number;
  /** Panel komutlarının (duraklat, yeniden dene, şimdi çalıştır) yoklama aralığı. Yalnız local/ci'de değiştirilebilir. */
  jobCommandPollMs: number;
  weather: WeatherConfig;
  earthquakes: EarthquakeConfig;
  routing: RoutingConfig;
  aiReference: AiReferenceConfig;
  /** Medya deposunun kökü (`MEDIA_STORE_DIR`; ADM-03); api-admin ile aynı dizin. */
  mediaStoreDir: string;
  /** Yüklenen görseli çözen yalıtılmış birimin soketi (`MEDIA_IMAGE_SOCKET`; G-111). null: alt süreç, yalnız local/ci. */
  mediaImageSocket: string | null;
}

/**
 * Medya deposunun kökü (ADM-03; FIL-01, FIL-02). api-admin karantinaya yazar, worker oradan okur: iki süreçte aynı mutlak
 * yol. staging/prod'da zorunlu; local/ci'de girilmemişse sistemin geçici dizini. Panelin statik dizininin altında olamaz
 * (dosya web kökünden sunulmaz).
 */
function mediaStoreDir(env: NodeJS.ProcessEnv, profile: AppProfile): string {
  const raw = (env.MEDIA_STORE_DIR ?? '').trim();
  if (raw === '' && (profile === 'local' || profile === 'ci')) return join(tmpdir(), 'travel-media');
  const dir = raw === '' ? required(env, 'MEDIA_STORE_DIR').trim() : raw;
  if (!isAbsolute(dir) || dir === '/') throw new Error('MEDIA_STORE_DIR mutlak yol olmalı');
  const web = env.ADMIN_STATIC_DIR;
  if (web !== undefined && web !== '') {
    const rel = relative(web, dir);
    if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) throw new Error('MEDIA_STORE_DIR, ADMIN_STATIC_DIR altında olamaz');
  }
  return dir;
}

/** staging/prod'da zorunlu: worker, yüklenen görseli kendi yetkileriyle çözmez (FIL-02, EXC-01). */
function mediaImageSocket(env: NodeJS.ProcessEnv, profile: AppProfile): string | null {
  const raw = (env.MEDIA_IMAGE_SOCKET ?? '').trim();
  if (raw === '' && (profile === 'local' || profile === 'ci')) return null;
  const path = raw === '' ? required(env, 'MEDIA_IMAGE_SOCKET').trim() : raw;
  if (!isAbsolute(path)) throw new Error('MEDIA_IMAGE_SOCKET mutlak yol olmalı');
  return path;
}

/** api: eksik değer süreci durdurmaz, yalnız fotoğrafı kapatır; yanlış değer yine durdurur. */
function publicMediaDir(env: NodeJS.ProcessEnv, profile: AppProfile): string | null {
  const empty = (env.MEDIA_STORE_DIR ?? '').trim() === '';
  return empty && profile !== 'local' && profile !== 'ci' ? null : mediaStoreDir(env, profile);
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

function mail(env: NodeJS.ProcessEnv, profile: string): MailConfig {
  const transport = required(env, 'MAIL_TRANSPORT');
  if (transport === 'file') {
    if (profile !== 'local' && profile !== 'ci') throw new Error('MAIL_TRANSPORT=file yalnız local/ci profilinde kullanılabilir');
    return { transport, dir: required(env, 'MAIL_FILE_DIR'), from: required(env, 'MAIL_FROM') };
  }
  if (transport !== 'smtp' && transport !== 'sendmail') throw new Error(`Desteklenmeyen MAIL_TRANSPORT: ${transport}`);
  const from = required(env, 'MAIL_FROM');
  const parsed = parseMailFrom(from);
  if (parsed === null) throw new Error('Geçersiz MAIL_FROM: "Ad <adres>" ya da "adres" olmalı');
  // Ayrılmış alan adları (RFC 2606, RFC 6761) gerçek teslimde kullanılamaz.
  if ((profile === 'staging' || profile === 'prod') && /(?:^|\.)(?:invalid|test|example|localhost|local)$/.test(parsed.domain)) {
    throw new Error('MAIL_FROM staging/prod profilinde gerçek bir alan adı taşımalı');
  }
  const sender = { from, fromName: parsed.name, fromAddress: parsed.address };
  if (transport === 'sendmail') {
    // Komut kabuk olmadan çalışır; yol PATH'ten aranmaz.
    const path = env.MAIL_SENDMAIL_PATH ?? '/usr/sbin/sendmail';
    if (!isAbsolute(path) || /\s/.test(path)) throw new Error('MAIL_SENDMAIL_PATH mutlak bir yol olmalı');
    return { transport, path, ...sender };
  }
  // Taşıyıcı düz SMTP konuşur (TLS ve kimlik doğrulama yok): ileti ağdan geçmesin diye yalnız yerel döngü (NET-01).
  const host = required(env, 'MAIL_SMTP_HOST');
  if (host !== '127.0.0.1' && host !== '::1') throw new Error('MAIL_SMTP_HOST yalnız 127.0.0.1 ya da ::1 olabilir (taşıyıcıda TLS yok)');
  return { transport, host, port: port(env, 'MAIL_SMTP_PORT', 25), ...sender };
}

function iys(env: NodeJS.ProcessEnv, profile: string): WorkerConfig['iys'] {
  const transport = env.IYS_TRANSPORT ?? 'none';
  // İYS bağlantısı ve marka kaydı henüz yok (43-api ACC-06 açık soru): o zamana kadar rıza satırları `pending` bekler.
  if (transport === 'none' || transport === '') return { transport: 'none' };
  if (transport !== 'file') throw new Error(`Desteklenmeyen IYS_TRANSPORT: ${transport}`);
  if (profile !== 'local' && profile !== 'ci') throw new Error('IYS_TRANSPORT=file yalnız local/ci profilinde kullanılabilir');
  return { transport, dir: required(env, 'IYS_FILE_DIR') };
}

function push(env: NodeJS.ProcessEnv, profile: string): WorkerConfig['push'] {
  const transport = env.PUSH_TRANSPORT ?? 'none';
  // Üretim push sağlayıcısı henüz seçilmedi (43-api NOT-03 açık soru): o zamana kadar push kapalı.
  if (transport === 'none' || transport === '') return { transport: 'none' };
  if (transport !== 'file') throw new Error(`Desteklenmeyen PUSH_TRANSPORT: ${transport}`);
  if (profile !== 'local' && profile !== 'ci') throw new Error('PUSH_TRANSPORT=file yalnız local/ci profilinde kullanılabilir');
  return { transport, dir: required(env, 'PUSH_FILE_DIR') };
}

/** OPS-01, EXT-01: sağlayıcı adresi kodda sabittir. Yerel taklidin adresi yalnız local/ci'de ve yalnız geri döngü origin'i. */
function testBaseUrl(env: NodeJS.ProcessEnv, name: string, profile: string): string | null {
  if (profile !== 'local' && profile !== 'ci' && env[name] !== undefined) throw new Error(`${name} yalnız local/ci profilinde kullanılabilir`);
  const base = (env[name] ?? '').trim();
  if (base === '') return null;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new Error(`Geçersiz ${name}`);
  }
  if (!LOOPBACK.has(url.hostname) || url.origin !== base.replace(/\/$/, '')) {
    throw new Error(`${name} yalnız yerel bir origin olabilir (ör. http://127.0.0.1:3199)`);
  }
  return url.origin;
}

function sms(env: NodeJS.ProcessEnv, profile: string): WorkerConfig['sms'] {
  const local = profile === 'local' || profile === 'ci';
  const base = testBaseUrl(env, 'SMS_PROVIDER_TEST_BASE_URL', profile);
  const raw = (env.SMS_TRANSPORT ?? '').trim();
  // ADM-16: staging/prod'da sağlayıcı panelden seçilir (varsayılan `configured`); local/ci'de varsayılan gönderim yok.
  const transport = raw === '' ? (local ? 'none' : 'configured') : raw;
  if (transport === 'none') return { transport: 'none' };
  if (transport === 'configured') return { transport, testBaseUrl: base };
  if (transport !== 'file') throw new Error(`Desteklenmeyen SMS_TRANSPORT: ${transport}`);
  if (!local) throw new Error('SMS_TRANSPORT=file yalnız local/ci profilinde kullanılabilir');
  const dir = required(env, 'SMS_FILE_DIR');
  if (!isAbsolute(dir)) throw new Error('SMS_FILE_DIR mutlak yol olmalı');
  return { transport, dir };
}

/** Giriş sağlayıcısı sırlarının KEK'i (0067; KEY-01): api-admin ve worker aynı değeri alır. */
export interface IntegrationKeys {
  kek: string;
  kekVersion: number;
}

const INTEGRATION_KEYS = ['INTEGRATION_SECRET_KEK', 'INTEGRATION_SECRET_KEK_VERSION'] as const;

/** İkisi birden ya da hiçbiri (yarım ayar süreci durdurur; EXC-01). Öteki hiçbir sırla aynı olamaz (KEY-01). */
function integrationKeys(env: NodeJS.ProcessEnv, others: string[]): IntegrationKeys | null {
  const set = INTEGRATION_KEYS.filter((k) => (env[k] ?? '').trim() !== '');
  if (set.length === 0) return null;
  if (set.length < INTEGRATION_KEYS.length) {
    const missing = INTEGRATION_KEYS.filter((k) => !set.includes(k));
    throw new Error(`Entegrasyon anahtarı yarım: ikisi birden girilir ya da hiçbiri (eksik: ${missing.join(', ')})`);
  }
  const version = Number(required(env, 'INTEGRATION_SECRET_KEK_VERSION'));
  if (!Number.isInteger(version) || version < 1 || version > 1_000_000) throw new Error('Geçersiz INTEGRATION_SECRET_KEK_VERSION');
  const kek = distinctFrom(secret(env, 'INTEGRATION_SECRET_KEK'), 'INTEGRATION_SECRET_KEK', env, others);
  return { kek, kekVersion: version };
}

/** INTEGRATION_SECRET_KEK'in farklı olması gereken sırlar (iki süreçte de tanımlı olanlar denetlenir). */
const INTEGRATION_DISTINCT = [
  'RATE_LIMIT_KEY',
  'CSRF_KEY',
  'IDENTITY_PEPPER',
  'CURSOR_KEY',
  'REDIRECT_KEY',
  'EMAIL_SECRET_KEK',
  'EMAIL_ADDRESS_HMAC_KEY',
  'PAYOUT_KEK',
  'ADMIN_RATE_LIMIT_KEY',
  'ADMIN_CSRF_KEY',
  'ADMIN_PEPPER',
];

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

// Ücretsiz Open-Meteo API ticari kullanıma kapalı (10-api-feasibility B1.1): staging/prod yalnız ticari host ve
// anahtarla; CI dışarı hiç istek atmaz (yalnız yerel taklit sunucu); yerelde ücretsiz host geliştirme içindir.
function weather(env: NodeJS.ProcessEnv, profile: AppProfile): WeatherConfig {
  const raw = env.WEATHER_PROVIDER;
  if (raw === undefined || raw === '') {
    if (profile === 'staging' || profile === 'prod') throw new Error('Yapılandırma eksik: WEATHER_PROVIDER');
    return { provider: 'disabled', baseUrl: '', apiKey: null };
  }
  if (raw === 'disabled') return { provider: 'disabled', baseUrl: '', apiKey: null };
  if (raw !== 'open_meteo') throw new Error(`Desteklenmeyen WEATHER_PROVIDER: ${raw}`);
  const baseUrl = origin(required(env, 'OPEN_METEO_BASE_URL'), 'OPEN_METEO_BASE_URL', profile);
  const loopback = LOOPBACK.has(new URL(baseUrl).hostname);
  if ((profile === 'staging' || profile === 'prod') && baseUrl !== OPEN_METEO_COMMERCIAL) {
    throw new Error(`OPEN_METEO_BASE_URL staging/prod'da ${OPEN_METEO_COMMERCIAL} olmalı`);
  }
  if (profile === 'ci' && !loopback) throw new Error('OPEN_METEO_BASE_URL ci profilinde yalnız yerel adres olabilir');
  if (profile === 'local' && !loopback && baseUrl !== OPEN_METEO_FREE && baseUrl !== OPEN_METEO_COMMERCIAL) {
    throw new Error('Geçersiz OPEN_METEO_BASE_URL');
  }
  const key = env.OPEN_METEO_API_KEY === undefined || env.OPEN_METEO_API_KEY === '' ? null : env.OPEN_METEO_API_KEY;
  if (baseUrl === OPEN_METEO_COMMERCIAL && key === null) throw new Error('Yapılandırma eksik: OPEN_METEO_API_KEY');
  if (key !== null) {
    // Biçim sağlayıcı belgesinde yazmıyor; URL'ye güvenle konabilecek karakterlerle sınırlanır.
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new Error('Geçersiz OPEN_METEO_API_KEY');
    if ((profile === 'staging' || profile === 'prod') && isPublicExampleValue(key)) {
      throw new Error('Yerel örnek sır üretimde kullanılamaz: OPEN_METEO_API_KEY');
    }
    if (baseUrl === OPEN_METEO_FREE) throw new Error('OPEN_METEO_API_KEY ücretsiz host\'a gönderilmez');
  }
  return { provider: 'open_meteo', baseUrl, apiKey: key };
}

// EMSC (https://www.seismicportal.eu/terms.html, erişim 25.12.2026): CC BY 4.0, kaynak gösterilerek ticari kullanım serbest; anahtar yok.
// Tanımsızsa kapalı: deprem uyarısı isteğe bağlıdır, sunucunun açılmasını engellemez. CI dışarı istek atmaz.
function earthquakes(env: NodeJS.ProcessEnv, profile: AppProfile): EarthquakeConfig {
  const raw = env.EARTHQUAKE_PROVIDER;
  if (raw === undefined || raw === '' || raw === 'disabled') return { provider: 'disabled', baseUrl: '' };
  if (raw !== 'emsc') throw new Error(`Desteklenmeyen EARTHQUAKE_PROVIDER: ${raw}`);
  const baseUrl = env.EMSC_BASE_URL === undefined || env.EMSC_BASE_URL === '' ? EMSC_ORIGIN : origin(env.EMSC_BASE_URL, 'EMSC_BASE_URL', profile);
  const loopback = LOOPBACK.has(new URL(baseUrl).hostname);
  if (profile === 'ci' && !loopback) throw new Error('EMSC_BASE_URL ci profilinde yalnız yerel adres olabilir');
  if (baseUrl !== EMSC_ORIGIN && !(loopback && (profile === 'ci' || profile === 'local'))) throw new Error('Geçersiz EMSC_BASE_URL');
  return { provider: 'emsc', baseUrl };
}

function routing(env: NodeJS.ProcessEnv, profile: AppProfile): RoutingConfig {
  const raw = env.ROUTING_PROVIDER;
  if (raw === undefined || raw === '') {
    if (profile === 'staging' || profile === 'prod') throw new Error('Yapılandırma eksik: ROUTING_PROVIDER');
    return { provider: 'disabled', baseUrl: '' };
  }
  if (raw === 'disabled') return { provider: 'disabled', baseUrl: '' };
  if (raw !== 'valhalla') throw new Error(`Desteklenmeyen ROUTING_PROVIDER: ${raw}`);
  const baseUrl = origin(required(env, 'VALHALLA_BASE_URL'), 'VALHALLA_BASE_URL', profile);
  if ((profile === 'ci' || profile === 'local') && !LOOPBACK.has(new URL(baseUrl).hostname)) {
    throw new Error('VALHALLA_BASE_URL ci/local profilinde yalnız yerel adres olabilir');
  }
  return { provider: 'valhalla', baseUrl };
}

// AUT-02 (56 Öneri a, 17.12.2026): e-posta kotasıyla başkasını kilitlemeye karşı meşru kullanıcı CAPTCHA ile geçer.
// staging/prod sağlayıcısız başlamaz; ci yalnız yerel taklitle açar (dışarı istek yok).
/** Gerçek sağlayıcıya, test olmayan sırla mı gidiliyor (panel A-16: gerçek mi deneme mi). Sır dışarı verilmez. */
export function captchaIsLive(c: Exclude<CaptchaConfig, { provider: 'disabled' }>): boolean {
  return c.verifyUrl === CAPTCHA_VERIFY_URLS[c.provider] && !CAPTCHA_TEST_SECRETS.some((re) => re.test(c.secret));
}

function captcha(env: NodeJS.ProcessEnv, profile: AppProfile, origins: string[]): CaptchaConfig {
  const raw = env.CAPTCHA_PROVIDER;
  const prodLike = profile === 'staging' || profile === 'prod';
  if (raw === undefined || raw === '' || raw === 'disabled') {
    if (prodLike) throw new Error('Yapılandırma eksik: CAPTCHA_PROVIDER');
    return { provider: 'disabled' };
  }
  if (raw !== 'turnstile' && raw !== 'hcaptcha') throw new Error(`Desteklenmeyen CAPTCHA_PROVIDER: ${raw}`);
  const stubRaw = env.CAPTCHA_STUB_BASE_URL;
  let verifyUrl = CAPTCHA_VERIFY_URLS[raw];
  if (stubRaw !== undefined && stubRaw !== '') {
    if (profile !== 'local' && profile !== 'ci') throw new Error('CAPTCHA_STUB_BASE_URL yalnız local/ci profilinde kullanılabilir');
    const stub = origin(stubRaw, 'CAPTCHA_STUB_BASE_URL', profile);
    if (!LOOPBACK.has(new URL(stub).hostname)) throw new Error('CAPTCHA_STUB_BASE_URL yalnız yerel adres olabilir');
    verifyUrl = `${stub}/${raw}/siteverify`;
  } else if (profile === 'ci') {
    throw new Error('ci profilinde CAPTCHA yalnız CAPTCHA_STUB_BASE_URL ile açılır');
  }
  const secret = required(env, 'CAPTCHA_SECRET');
  if (!/^[A-Za-z0-9_-]{20,256}$/.test(secret)) throw new Error('Geçersiz CAPTCHA_SECRET');
  if (prodLike && (isPublicExampleValue(secret) || CAPTCHA_TEST_SECRETS.some((re) => re.test(secret)))) {
    throw new Error('Örnek ya da sağlayıcı test sırrı üretimde kullanılamaz: CAPTCHA_SECRET');
  }
  // D2-05: tek ortak anahtar akışları ayıramaz; eski değişken açıkça reddedilir (sessizce yok sayılmaz).
  if (env.CAPTCHA_SITE_KEY !== undefined && env.CAPTCHA_SITE_KEY !== '') {
    throw new Error('CAPTCHA_SITE_KEY kaldırıldı: CAPTCHA_SITE_KEY_OTP_REQUEST ve CAPTCHA_SITE_KEY_TRIP_JOIN kullanın');
  }
  // hCaptcha `hostname` alanının kimlik doğrulamada kullanılmamasını söylüyor; bağ akış başına site anahtarıyla kurulur.
  let siteKeys: { otp_request: string; trip_join: string } | null = null;
  if (raw === 'hcaptcha') {
    const key = (name: string): string => {
      const v = required(env, name);
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(v)) throw new Error(`Geçersiz ${name}`);
      return v;
    };
    siteKeys = { otp_request: key('CAPTCHA_SITE_KEY_OTP_REQUEST'), trip_join: key('CAPTCHA_SITE_KEY_TRIP_JOIN') };
    if (siteKeys.otp_request === siteKeys.trip_join) {
      throw new Error('CAPTCHA_SITE_KEY_OTP_REQUEST ve CAPTCHA_SITE_KEY_TRIP_JOIN farklı olmalı (akış bağı, D2-05)');
    }
  }
  const hostnames = [...new Set(origins.map((o) => new URL(o).hostname))];
  return { provider: raw, verifyUrl, secret, siteKeys, hostnames };
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value.trim() === '') throw new Error(`Yapılandırma eksik: ${key}`);
  return value;
}

// KEY-01: depo herkese açık; içindeki örnek değerler (yerel kurulum `local-only-`, testler ve CI `test-only-`)
// herkesçe bilinir ve staging/prod'da hiçbir sır ya da anahtar kimliği olarak kabul edilmez (SEC-1 bulgusu).
const PUBLIC_EXAMPLE_PREFIXES = ['local-only-', 'test-only-'] as const;

export function isPublicExampleValue(value: string): boolean {
  return PUBLIC_EXAMPLE_PREFIXES.some((prefix) => value.startsWith(prefix));
}

// KEY-01: sırlar en az 32 karakter; depodaki örnek değerler staging/prod'da kabul edilmez.
function secret(env: NodeJS.ProcessEnv, key: string): string {
  const value = required(env, key);
  if (value.length < 32) throw new Error(`Sır çok kısa: ${key}`);
  const profile = env.APP_PROFILE;
  if ((profile === 'staging' || profile === 'prod') && isPublicExampleValue(value)) {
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

/**
 * `LOG_FORMAT` (P-08): `json` (yapılandırılmış, collector toplar) ya da `pretty` (yerel okuma). Varsayılan
 * staging/prod'da `json`, diğerlerinde `pretty`. staging/prod'da `pretty` reddedilir: üretim logu her zaman
 * yapılandırılmış ve maskelenmiş olmalı (LOG-02, EXC-01).
 */
export function logFormat(env: NodeJS.ProcessEnv = process.env): LogFormat {
  const profile = appProfile(env);
  const raw = env.LOG_FORMAT;
  const production = profile === 'staging' || profile === 'prod';
  if (raw === undefined || raw === '') return production ? 'json' : 'pretty';
  if (raw !== 'json' && raw !== 'pretty') throw new Error(`Geçersiz LOG_FORMAT: ${raw}`);
  if (production && raw === 'pretty') throw new Error('LOG_FORMAT=pretty yalnız local/ci profilinde kullanılabilir');
  return raw;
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

/** IBAN KEK'i (LED-04): başka hiçbir sırla aynı olamaz (KEY-01). */
function payoutKeys(env: NodeJS.ProcessEnv): PayoutKeys {
  const version = Number(required(env, 'PAYOUT_KEK_VERSION'));
  if (!Number.isInteger(version) || version < 1 || version > 1_000_000) throw new Error('Geçersiz PAYOUT_KEK_VERSION');
  const kek = distinctFrom(secret(env, 'PAYOUT_KEK'), 'PAYOUT_KEK', env, [
    'RATE_LIMIT_KEY',
    'CSRF_KEY',
    'IDENTITY_PEPPER',
    'CURSOR_KEY',
    'REDIRECT_KEY',
    'EMAIL_SECRET_KEK',
    'EMAIL_ADDRESS_HMAC_KEY',
  ]);
  return { kek, kekVersion: version };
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

/**
 * KEY-01, NET-01 (40 §8.8): staging ve prod'da veritabanına yalnız `sslmode=verify-full` ile (sertifika ve host adı
 * doğrulaması; iç CA `sslrootcert` ile), Valkey'e yalnız `rediss://` ile bağlanılır; düz metne ya da doğrulamasız
 * TLS'e düşüş yok. Diğer denetimlerden sonra çalışır. Hata adresi yazmaz (adres parola taşıyabilir).
 */
function requireTransportTls(profile: AppProfile, urls: Record<string, string>): void {
  if (profile !== 'staging' && profile !== 'prod') return;
  for (const [key, raw] of Object.entries(urls)) {
    if (key === 'VALKEY_URL') {
      if (!raw.startsWith('rediss://')) throw new Error("VALKEY_URL staging/prod'da rediss:// olmalı");
      continue;
    }
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error(`Geçersiz ${key}`);
    }
    const modes = url.searchParams.getAll('sslmode');
    if (modes.length !== 1 || modes[0] !== 'verify-full') throw new Error(`${key} staging/prod'da sslmode=verify-full olmalı`);
  }
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const profile = appProfile(env);
  const databaseUrl = required(env, 'DATABASE_URL_WORKER');
  // Yanlışlıkla api rolüyle bağlanılmasın: iki süreç ayrı rollerle çalışır.
  if (env.DATABASE_URL_API !== undefined && env.DATABASE_URL_API === databaseUrl) {
    throw new Error('DATABASE_URL_WORKER, DATABASE_URL_API ile aynı olamaz');
  }
  const config: WorkerConfig = {
    profile,
    logFormat: logFormat(env),
    healthHost: env.WORKER_HEALTH_HOST ?? '127.0.0.1',
    healthPort: port(env, 'WORKER_HEALTH_PORT', 8091),
    databaseUrl,
    valkeyUrl: required(env, 'VALKEY_URL'),
    appPublicOrigin: origin(required(env, 'APP_PUBLIC_ORIGIN'), 'APP_PUBLIC_ORIGIN', profile),
    adminPublicOrigin:
      env.ADMIN_PUBLIC_ORIGIN === undefined || env.ADMIN_PUBLIC_ORIGIN.trim() === ''
        ? null
        : origin(env.ADMIN_PUBLIC_ORIGIN, 'ADMIN_PUBLIC_ORIGIN', profile),
    mail: mail(env, profile),
    push: push(env, profile),
    iys: iys(env, profile),
    sms: sms(env, profile),
    offerProviderTestBaseUrl: testBaseUrl(env, 'PROVIDER_TEST_BASE_URL', profile),
    integrationKeys: integrationKeys(env, INTEGRATION_DISTINCT),
    emailKeys: emailKeys(env),
    relayPollMs: localInt(env, 'OUTBOX_POLL_MS', profile, 500, 60_000) ?? 500,
    retryBaseMs: localInt(env, 'WORKER_RETRY_BASE_MS', profile, undefined, 60_000),
    jobSnapshotMs: localInt(env, 'JOB_SNAPSHOT_MS', profile, 30_000, 60_000) ?? 30_000,
    jobCommandPollMs: localInt(env, 'JOB_COMMAND_POLL_MS', profile, 2_000, 60_000) ?? 2_000,
    weather: weather(env, profile),
    earthquakes: earthquakes(env, profile),
    routing: routing(env, profile),
    aiReference: aiReference(env, profile),
    mediaStoreDir: mediaStoreDir(env, profile),
    mediaImageSocket: mediaImageSocket(env, profile),
  };
  requireTransportTls(profile, { DATABASE_URL_WORKER: config.databaseUrl, VALKEY_URL: config.valkeyUrl });
  return config;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const profile = appProfile(env);
  const config: ApiConfig = {
    profile,
    logFormat: logFormat(env),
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
    appPublicOrigin: origin(required(env, 'APP_PUBLIC_ORIGIN'), 'APP_PUBLIC_ORIGIN', profile),
    privacyNoticeVersion: privacyNotice(env),
    emailKeys: emailKeys(env),
    cursorKey: distinctFrom(secret(env, 'CURSOR_KEY'), 'CURSOR_KEY', env, ['RATE_LIMIT_KEY', 'CSRF_KEY', 'IDENTITY_PEPPER']),
    redirectKey: distinctFrom(secret(env, 'REDIRECT_KEY'), 'REDIRECT_KEY', env, [
      'RATE_LIMIT_KEY',
      'CSRF_KEY',
      'IDENTITY_PEPPER',
      'CURSOR_KEY',
    ]),
    payoutKeys: payoutKeys(env),
    weather: weather(env, profile),
    routing: routing(env, profile),
    oidc: oidc(env, profile),
    mobile: mobile(env, profile),
    aiService: aiService(env, profile),
    captcha: { provider: 'disabled' },
    trustedProxies: parseTrustedProxies(env.TRUSTED_PROXY_ADDRESSES),
    mediaStoreDir: publicMediaDir(env, profile),
  };
  config.captcha = captcha(env, profile, [...config.webOrigins, config.appPublicOrigin]);
  requireTransportTls(profile, { DATABASE_URL_API: config.databaseUrl, VALKEY_URL: config.valkeyUrl });
  return config;
}

function ed25519Key(raw: string, key: string, kind: 'private' | 'public'): KeyObject {
  let k: KeyObject;
  try {
    const pem = raw.replace(/\\n/g, '\n');
    k = kind === 'private' ? createPrivateKey(pem) : createPublicKey(pem);
  } catch {
    throw new Error(`Geçersiz ${key}`);
  }
  if (k.asymmetricKeyType !== 'ed25519') throw new Error(`${key} Ed25519 anahtarı olmalı`);
  return k;
}

// AI-S: servis JWT'si ve referans paketi ayrı anahtarlarla imzalanır (TOK-02, KEY-01). Aynı değer verilirse başlamaz.
function aiService(env: NodeJS.ProcessEnv, profile: AppProfile): AiServiceConfig | null {
  const url = env.AI_SERVICE_URL ?? '';
  const key = env.AI_SVC_JWT_PRIVATE_KEY ?? '';
  if (url === '' && key === '') return null;
  if (url === '' || key === '') throw new Error('AI_SERVICE_URL ve AI_SVC_JWT_PRIVATE_KEY birlikte verilmeli');
  const baseUrl = origin(url, 'AI_SERVICE_URL', profile);
  const host = new URL(baseUrl);
  if ((profile === 'local' || profile === 'ci') && !LOOPBACK.has(host.hostname)) {
    throw new Error('AI_SERVICE_URL local/ci profilinde yalnız yerel adres olabilir');
  }
  if ((profile === 'staging' || profile === 'prod') && host.protocol !== 'https:') {
    throw new Error('AI_SERVICE_URL https olmalı (NET-01)');
  }
  distinctFrom(key, 'AI_SVC_JWT_PRIVATE_KEY', env, ['AI_REFERENCE_SIGNING_KEY', 'MOBILE_JWT_PRIVATE_KEY', 'OIDC_APPLE_PRIVATE_KEY']);
  const modelId = env.AI_MODEL_ID ?? '';
  if (modelId !== '' && !/^[A-Za-z0-9._-]{1,60}$/.test(modelId)) throw new Error('Geçersiz AI_MODEL_ID');
  return { baseUrl, signingKey: ed25519Key(key, 'AI_SVC_JWT_PRIVATE_KEY', 'private'), modelId: modelId === '' ? null : modelId };
}

function aiReference(env: NodeJS.ProcessEnv, profile: AppProfile): AiReferenceConfig {
  const transport = env.AI_REFERENCE_TRANSPORT ?? 'none';
  // Nesne deposu (ai-reference bucket'ı; 40 §9.3) seçilene kadar paket yalnız local/ci'de bir dizine yazılır.
  if (transport === 'none' || transport === '') return { transport: 'none' };
  if (transport !== 'file') throw new Error(`Desteklenmeyen AI_REFERENCE_TRANSPORT: ${transport}`);
  if (profile !== 'local' && profile !== 'ci') throw new Error('AI_REFERENCE_TRANSPORT=file yalnız local/ci profilinde kullanılabilir');
  const dir = required(env, 'AI_REFERENCE_DIR');
  if (!isAbsolute(dir)) throw new Error('AI_REFERENCE_DIR mutlak bir yol olmalı');
  const raw = distinctFrom(required(env, 'AI_REFERENCE_SIGNING_KEY'), 'AI_REFERENCE_SIGNING_KEY', env, ['AI_SVC_JWT_PRIVATE_KEY']);
  return { transport, dir, signingKey: ed25519Key(raw, 'AI_REFERENCE_SIGNING_KEY', 'private') };
}

function ecKey(raw: string, key: string, kind: 'private' | 'public'): KeyObject {
  let k: KeyObject;
  try {
    // Sır yöneticisi çok satırlı değeri tek satır (`\n`) olarak verebilir.
    const pem = raw.replace(/\\n/g, '\n');
    k = kind === 'private' ? createPrivateKey(pem) : createPublicKey(pem);
  } catch {
    throw new Error(`Geçersiz ${key}`);
  }
  if (k.asymmetricKeyType !== 'ec' || k.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error(`${key} P-256 EC anahtarı olmalı (ES256)`);
  }
  return k;
}

// SES-M: mobil erişim JWT'si yalnız yapılandırılmış ES256 anahtarıyla. Anahtar yoksa mobil giriş kapalı. Önceki açık
// anahtar yalnız döndürme örtüşmesi içindir (KEY-03; 15 dakikalık token'lar düşene kadar). Apple istemci sırrının
// anahtarı burada kullanılamaz (TOK-02: amaç ayrımı).
function mobile(env: NodeJS.ProcessEnv, profile: AppProfile): MobileAuthConfig | null {
  const raw = env.MOBILE_JWT_PRIVATE_KEY;
  if (raw === undefined || raw === '') return null;
  if (raw === env.OIDC_APPLE_PRIVATE_KEY) throw new Error('MOBILE_JWT_PRIVATE_KEY ve OIDC_APPLE_PRIVATE_KEY aynı olamaz');
  const kidPattern = /^[A-Za-z0-9._-]{1,64}$/;
  const signingKeyId = required(env, 'MOBILE_JWT_KEY_ID');
  if (!kidPattern.test(signingKeyId)) throw new Error('Geçersiz MOBILE_JWT_KEY_ID');
  if ((profile === 'staging' || profile === 'prod') && isPublicExampleValue(signingKeyId)) {
    throw new Error('Yerel örnek anahtar üretimde kullanılamaz: MOBILE_JWT_KEY_ID');
  }
  const signingKey = ecKey(raw, 'MOBILE_JWT_PRIVATE_KEY', 'private');
  const verifyKeys = new Map<string, KeyObject>([[signingKeyId, createPublicKey(signingKey)]]);
  const prevRaw = env.MOBILE_JWT_PREVIOUS_PUBLIC_KEY;
  const prevId = env.MOBILE_JWT_PREVIOUS_KEY_ID;
  const hasPrev = prevRaw !== undefined && prevRaw !== '';
  const hasPrevId = prevId !== undefined && prevId !== '';
  if (hasPrev !== hasPrevId) throw new Error('MOBILE_JWT_PREVIOUS_PUBLIC_KEY ve MOBILE_JWT_PREVIOUS_KEY_ID birlikte verilmeli');
  if (hasPrev && hasPrevId) {
    if (!kidPattern.test(prevId) || prevId === signingKeyId) throw new Error('Geçersiz MOBILE_JWT_PREVIOUS_KEY_ID');
    verifyKeys.set(prevId, ecKey(prevRaw, 'MOBILE_JWT_PREVIOUS_PUBLIC_KEY', 'public'));
  }
  return {
    issuer: origin(required(env, 'APP_PUBLIC_ORIGIN'), 'APP_PUBLIC_ORIGIN', profile),
    signingKeyId,
    signingKey,
    verifyKeys,
  };
}

// ACC-02: sağlayıcı yalnız istemci kimliği verilince açılır. CI dışarı istek atmaz: sağlayıcı açıksa yerel taklit
// sunucu zorunlu; staging/prod'da taklit adres kabul edilmez (uç adresleri kodda sabit).
function oidc(env: NodeJS.ProcessEnv, profile: AppProfile): OidcConfig {
  const stubRaw = env.OIDC_STUB_BASE_URL;
  let stub: string | null = null;
  if (stubRaw !== undefined && stubRaw !== '') {
    if (profile !== 'local' && profile !== 'ci') throw new Error('OIDC_STUB_BASE_URL yalnız local/ci profilinde kullanılabilir');
    stub = origin(stubRaw, 'OIDC_STUB_BASE_URL', profile);
    if (!LOOPBACK.has(new URL(stub).hostname)) throw new Error('OIDC_STUB_BASE_URL yalnız yerel adres olabilir');
  }
  const endpoints = (name: OidcProviderName): Omit<OidcProviderConfig, 'name' | 'clientId' | 'secret' | 'mobileAudience'> => {
    if (stub === null) {
      if (profile === 'ci') throw new Error('ci profilinde OIDC sağlayıcısı yalnız OIDC_STUB_BASE_URL ile açılır');
      return OIDC_PROVIDERS[name];
    }
    const base = `${stub}/${name}`;
    return { issuers: [base], authorizationEndpoint: `${base}/authorize`, tokenEndpoint: `${base}/token`, jwksUri: `${base}/jwks` };
  };
  const clientId = (key: string): string | null => {
    const v = env[key];
    if (v === undefined || v === '') return null;
    if (!/^[A-Za-z0-9._-]{3,200}$/.test(v)) throw new Error(`Geçersiz ${key}`);
    return v;
  };

  const googleId = clientId('OIDC_GOOGLE_CLIENT_ID');
  let google: OidcProviderConfig | null = null;
  if (googleId !== null) {
    const value = required(env, 'OIDC_GOOGLE_CLIENT_SECRET');
    if (value.length < 16 || /\s/.test(value)) throw new Error('Geçersiz OIDC_GOOGLE_CLIENT_SECRET');
    if ((profile === 'staging' || profile === 'prod') && isPublicExampleValue(value)) {
      throw new Error('Yerel örnek sır üretimde kullanılamaz: OIDC_GOOGLE_CLIENT_SECRET');
    }
    google = { name: 'google', clientId: googleId, ...endpoints('google'), secret: { kind: 'static', value }, mobileAudience: googleId };
  }

  const appleId = clientId('OIDC_APPLE_CLIENT_ID');
  let apple: OidcProviderConfig | null = null;
  if (appleId !== null) {
    const teamId = required(env, 'OIDC_APPLE_TEAM_ID');
    const keyId = required(env, 'OIDC_APPLE_KEY_ID');
    if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error('Geçersiz OIDC_APPLE_TEAM_ID');
    if (!/^[A-Z0-9]{10}$/.test(keyId)) throw new Error('Geçersiz OIDC_APPLE_KEY_ID');
    let privateKey: KeyObject;
    try {
      // Sır yöneticisi çok satırlı değeri tek satır (`\n`) olarak verebilir.
      privateKey = createPrivateKey(required(env, 'OIDC_APPLE_PRIVATE_KEY').replace(/\\n/g, '\n'));
    } catch {
      throw new Error('Geçersiz OIDC_APPLE_PRIVATE_KEY');
    }
    if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error('OIDC_APPLE_PRIVATE_KEY P-256 EC anahtarı olmalı (ES256)');
    }
    // Mobil yerel SDK'da `aud` uygulamanın paket kimliğidir (web'deki Services ID değil).
    const bundleId = clientId('OIDC_APPLE_BUNDLE_ID');
    if (bundleId !== null && bundleId === appleId) throw new Error('OIDC_APPLE_BUNDLE_ID web istemci kimliğiyle aynı olamaz');
    apple = {
      name: 'apple',
      clientId: appleId,
      ...endpoints('apple'),
      secret: { kind: 'apple_jwt', teamId, keyId, privateKey },
      mobileAudience: bundleId,
    };
  }
  return { google, apple };
}

/** Anahtar ayrımı (KEY-01): bir amaç için üretilen sır başka bir HMAC'te yeniden kullanılmaz. */
function distinctFrom(value: string, name: string, env: NodeJS.ProcessEnv, others: string[]): string {
  for (const other of others) {
    if (env[other] === value) throw new Error(`${name} ve ${other} aynı olamaz`);
  }
  return value;
}

/**
 * Admin kurumsal IdP'si (ADM-S; 40 §8.7, 43-api §10). Uç adresleri yapılandırmadan (TOK-02; keşif belgesi çalışma
 * anında okunmaz). IdP seçimi açık soru (docs/53): Google Workspace, Entra ID, Okta… hepsi bu alanlarla tanımlanır.
 */
export interface AdminOidcConfig {
  name: 'admin';
  clientId: string;
  issuers: string[];
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  secret: { kind: 'static'; value: string };
  scope: string;
  /**
   * MFA kanıtı (AUT-01): ID token'daki `amr` bu yöntemlerden en az birini içermeli ya da `acr` kabul edilen
   * değerlerden biri olmalı. Varsayılan yalnız `mfa` (RFC 8176); IdP'ye göre ayarlanır (Varsayım).
   */
  mfaAmr: string[];
  mfaAcr: string[];
  /** Yetki isteğinde `claims` ile istenen ID token iddiaları (G-27). Google'da varsayılan `amr` ve `auth_time`. */
  essentialClaims: string[];
  /** Google Workspace alan adı: ID token'daki `hd` buna eşit olmalı. Google'da zorunlu; diğer IdP'lerde null olabilir. */
  hostedDomain: string | null;
}

export interface AdminConfig {
  profile: AppProfile;
  logFormat: LogFormat;
  host: string;
  port: number;
  healthHost: string;
  healthPort: number;
  databaseUrl: string;
  valkeyUrl: string;
  rateLimitKey: string;
  rateLimitOverrides: ApiConfig['rateLimitOverrides'];
  problemTypeBase: string;
  /** Admin CSRF token'ının HMAC anahtarı (WEB-03); istemci API'sinin anahtarından ayrı. */
  csrfKey: string;
  /** Admin SSO girişiminin PKCE türetme anahtarı (TOK-03); kimlik pepper'ından ayrı. */
  pepper: string;
  /**
   * Panelin tek origin'i (40 §3.1: admin-web aynı origin'den sunulur). Durum değiştiren isteklerde kabul edilen tek
   * `Origin`; IdP dönüş adresi buradan üretilir (istekteki Host kullanılmaz; MAIL-01 ile aynı ilke).
   */
  publicOrigin: string;
  /** Statik dışa aktarılmış panel (apps/admin/out). Verilmezse süreç yalnız API sunar. */
  staticDir: string | null;
  /**
   * Kurumsal SSO. İsteğe bağlı (Karar 30: şifreli giriş ana yol): altı `ADMIN_OIDC_*` değerinin hiçbiri girilmemişse
   * null ve SSO uçları `sso-disabled` döner; yarım ayar süreci durdurur (EXC-01).
   */
  oidc: AdminOidcConfig | null;
  /**
   * E-posta anahtarları (worker ile aynı değerler; 0065): kayıt ve şifre yenileme bağlantısı zarf şifreli kuyruğa yazılır.
   * İsteğe bağlı: yoksa bu uçlar 503 döner (fail-closed), panelin geri kalanı çalışır. Yarım ayar süreci durdurur.
   */
  emailKeys: EmailKeys | null;
  /** Panelden kayıt kapısı (0065): `ADMIN_REGISTER_EMAIL_DOMAINS` ve profilden. */
  registration: AdminRegistration;
  /** Telefonla giriş (0066): `ADMIN_PHONE_LOGIN` ve `ADMIN_PHONE_COUNTRIES`. */
  phone: AdminPhoneLogin;
  /**
   * Panelden girilen giriş sağlayıcısı sırlarının KEK'i (0067; worker ile aynı değer). İsteğe bağlı: yoksa sır yazan
   * istekler 503 döner (fail-closed); okuma ve panelin geri kalanı çalışır. Yarım ayar süreci durdurur.
   */
  integrationKeys: IntegrationKeys | null;
  /**
   * Yalnız local/ci: worker SMS'i dosyaya yazıyor (`SMS_TRANSPORT=file`); telefonla giriş panel ayarı olmadan da açık
   * sayılır. staging/prod'da her zaman false (telefon girişi SMS satırının açık ve hazır olmasına bağlı).
   */
  smsFileTransport: boolean;
  /**
   * Google ve Apple ile girişin uç adresleri (ADM-16 Faz B; TOK-02, EXT-01). staging/prod'da kodda sabit
   * (`OIDC_PROVIDERS`); local/ci'de yalnız yerel taklit sunucu (`SOCIAL_LOGIN_STUB_BASE_URL`, loopback). ci'de taklit
   * adres yoksa null: düğmeler kapalı sayılır, dışarı istek gitmez. Sağlayıcının istemci kimliği ve sırrı panelden (0067).
   */
  socialEndpoints: SocialEndpoints | null;
  /** Güvenilen vekillerin adresleri (`TRUSTED_PROXY_ADDRESSES`; G-101, NET-03); api ile aynı kural (client-ip.ts). */
  trustedProxies: ReadonlySet<string>;
  /** Medya deposunun kökü (`MEDIA_STORE_DIR`; ADM-03); worker ile aynı dizin. */
  mediaStoreDir: string;
}

export type SocialEndpoints = Record<OidcProviderName, Omit<OidcProviderConfig, 'name' | 'clientId' | 'secret' | 'mobileAudience'>>;

function socialEndpoints(env: NodeJS.ProcessEnv, profile: AppProfile): SocialEndpoints | null {
  const raw = env.SOCIAL_LOGIN_STUB_BASE_URL;
  const local = profile === 'local' || profile === 'ci';
  if (!local) {
    if (raw !== undefined) throw new Error('SOCIAL_LOGIN_STUB_BASE_URL yalnız local/ci profilinde kullanılabilir');
    return OIDC_PROVIDERS;
  }
  if (raw === undefined || raw === '') return profile === 'ci' ? null : OIDC_PROVIDERS;
  const stub = origin(raw, 'SOCIAL_LOGIN_STUB_BASE_URL', profile);
  if (!LOOPBACK.has(new URL(stub).hostname)) throw new Error('SOCIAL_LOGIN_STUB_BASE_URL yalnız yerel adres olabilir');
  const at = (name: OidcProviderName) => {
    const base = `${stub}/${name}`;
    return { issuers: [base], authorizationEndpoint: `${base}/authorize`, tokenEndpoint: `${base}/token`, jwksUri: `${base}/jwks` };
  };
  return { google: at('google'), apple: at('apple') };
}

/**
 * Telefonla giriş (ADM-15, ADM-16). `enabled` varsayılanı her profilde açık; `false` acil kapatmadır. Açık olması
 * yetmez: giriş sayfasında görünmesi ve kod istenebilmesi panelde SMS sağlayıcısının açık ve hazır olmasına (ya da
 * local/ci'de dosya taşıyıcısına) bağlıdır.
 * `countries`: kod istenebilecek numaraların ülke kodları (varsayılan `90`); dışındaki numara `422 phone-country`.
 */
export interface AdminPhoneLogin {
  enabled: boolean;
  countries: string[];
}

function adminPhone(env: NodeJS.ProcessEnv): AdminPhoneLogin {
  const raw = (env.ADMIN_PHONE_LOGIN ?? '').trim();
  if (raw !== '' && raw !== 'true' && raw !== 'false') throw new Error('Geçersiz ADMIN_PHONE_LOGIN: true ya da false');
  const enabled = raw === '' || raw === 'true';
  return { enabled, countries: parsePhoneCountries(env.ADMIN_PHONE_COUNTRIES) };
}

/**
 * Panelden kayıt (ADM-14). `domains` null: her alan adı (yalnız local/ci, liste girilmemişse). Liste girilmişse yalnız
 * o alan adları. staging/prod'da liste yoksa kayıt kapalı (`403 registration-closed`).
 */
export type AdminRegistration = { open: false } | { open: true; domains: string[] | null };

const DOMAIN_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function isDomain(d: string): boolean {
  const labels = d.split('.');
  return d.length <= 253 && labels.length >= 2 && labels.every((l) => DOMAIN_LABEL.test(l)) && /^[a-z]{2,63}$/.test(labels.at(-1) ?? '');
}

function adminRegistration(env: NodeJS.ProcessEnv, profile: AppProfile): AdminRegistration {
  const raw = env.ADMIN_REGISTER_EMAIL_DOMAINS;
  if (raw === undefined || raw.trim() === '') return profile === 'local' || profile === 'ci' ? { open: true, domains: null } : { open: false };
  const domains = raw.split(',').map((v) => v.trim().toLowerCase());
  if (domains.length > 50 || domains.some((d) => !isDomain(d)) || new Set(domains).size !== domains.length) {
    throw new Error('Geçersiz ADMIN_REGISTER_EMAIL_DOMAINS: virgülle ayrılmış alan adları (ör. ornek.com.tr), en çok 50, tekrarsız');
  }
  return { open: true, domains };
}

const ADMIN_EMAIL_KEYS = ['EMAIL_SECRET_KEK', 'EMAIL_SECRET_KEK_VERSION', 'EMAIL_ADDRESS_HMAC_KEY'] as const;

function adminEmailKeys(env: NodeJS.ProcessEnv, others: string[]): EmailKeys | null {
  const set = ADMIN_EMAIL_KEYS.filter((k) => (env[k] ?? '').trim() !== '');
  if (set.length === 0) return null;
  if (set.length < ADMIN_EMAIL_KEYS.length) {
    const missing = ADMIN_EMAIL_KEYS.filter((k) => !set.includes(k));
    throw new Error(`E-posta anahtarları yarım: ya üçü birden girilir ya hiçbiri (eksik: ${missing.join(', ')})`);
  }
  const keys = emailKeys(env);
  distinctFrom(keys.secretKek, 'EMAIL_SECRET_KEK', env, others);
  distinctFrom(keys.addressHmacKey, 'EMAIL_ADDRESS_HMAC_KEY', env, others);
  return keys;
}

function adminEndpoint(raw: string, key: string, profile: AppProfile): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Geçersiz ${key}`);
  }
  if (url.username !== '' || url.password !== '' || url.hash !== '') throw new Error(`Geçersiz ${key}`);
  const loopback = LOOPBACK.has(url.hostname);
  // CI dışarı istek atmaz; staging/prod'da taklit (loopback) IdP kabul edilmez ve bağlantı TLS'tir.
  if (profile === 'ci' && !loopback) throw new Error(`${key} ci profilinde yalnız yerel adres olabilir`);
  if ((profile === 'staging' || profile === 'prod') && (loopback || url.protocol !== 'https:')) {
    throw new Error(`${key} staging/prod'da yerel olmayan https adresi olmalı`);
  }
  if (profile === 'local' && !loopback && url.protocol !== 'https:') throw new Error(`${key} https olmalı`);
  return url.toString();
}

function tokenList(raw: string | undefined, fallback: string[], key: string): string[] {
  if (raw === undefined || raw === '') return fallback;
  const list = raw.split(',').map((v) => v.trim()).filter((v) => v !== '');
  if (list.length === 0 || list.length > 20 || list.some((v) => !/^[\x21-\x7e]{1,200}$/.test(v) || v.includes(','))) {
    throw new Error(`Geçersiz ${key}`);
  }
  return list;
}

/** SSO'yu açan altı değer: hepsi ya da hiçbiri (kısmi ayar yanlış yapılandırmadır; EXC-01). */
export const ADMIN_OIDC_KEYS = [
  'ADMIN_OIDC_ISSUER',
  'ADMIN_OIDC_CLIENT_ID',
  'ADMIN_OIDC_CLIENT_SECRET',
  'ADMIN_OIDC_AUTHORIZATION_ENDPOINT',
  'ADMIN_OIDC_TOKEN_ENDPOINT',
  'ADMIN_OIDC_JWKS_URI',
] as const;

const GOOGLE_ISSUER = 'https://accounts.google.com';

function adminOidc(env: NodeJS.ProcessEnv, profile: AppProfile): AdminOidcConfig | null {
  const set = ADMIN_OIDC_KEYS.filter((k) => (env[k] ?? '').trim() !== '');
  if (set.length === 0) return null;
  if (set.length < ADMIN_OIDC_KEYS.length) {
    const missing = ADMIN_OIDC_KEYS.filter((k) => !set.includes(k));
    throw new Error(`ADMIN_OIDC_* ayarı yarım: SSO için altı değerin hepsi girilir, kapatmak için hiçbiri (eksik: ${missing.join(', ')})`);
  }
  const issuer = adminEndpoint(required(env, 'ADMIN_OIDC_ISSUER'), 'ADMIN_OIDC_ISSUER', profile).replace(/\/$/, '');
  const clientId = required(env, 'ADMIN_OIDC_CLIENT_ID');
  if (!/^[A-Za-z0-9._:-]{3,200}$/.test(clientId)) throw new Error('Geçersiz ADMIN_OIDC_CLIENT_ID');
  const clientSecret = secret(env, 'ADMIN_OIDC_CLIENT_SECRET');
  if (/\s/.test(clientSecret)) throw new Error('Geçersiz ADMIN_OIDC_CLIENT_SECRET');
  const scope = tokenList(env.ADMIN_OIDC_SCOPE?.replace(/ /g, ','), ['openid', 'email', 'profile'], 'ADMIN_OIDC_SCOPE');
  if (!scope.includes('openid')) throw new Error('ADMIN_OIDC_SCOPE openid içermeli');
  const google = issuer === GOOGLE_ISSUER;
  const essentialClaims = tokenList(env.ADMIN_OIDC_ESSENTIAL_CLAIMS, google ? ['amr', 'auth_time'] : [], 'ADMIN_OIDC_ESSENTIAL_CLAIMS');
  if (essentialClaims.some((c) => !['amr', 'auth_time', 'acr'].includes(c))) {
    throw new Error('Geçersiz ADMIN_OIDC_ESSENTIAL_CLAIMS: yalnız amr, auth_time, acr');
  }
  const domain = (env.ADMIN_OIDC_HOSTED_DOMAIN ?? '').trim().toLowerCase();
  if (domain !== '' && !isDomain(domain)) throw new Error('Geçersiz ADMIN_OIDC_HOSTED_DOMAIN: tek alan adı (ör. ornek.com.tr)');
  // Google bütün Google hesaplarına aynı issuer'la imza atar: alan adı kapısı olmadan her hesap rolsüz kayıt açabilirdi.
  if (google && domain === '') throw new Error('ADMIN_OIDC_HOSTED_DOMAIN gerekli: Google ile kurumsal giriş yalnız tek Workspace alan adına açılır');
  return {
    name: 'admin',
    clientId,
    issuers: [issuer],
    authorizationEndpoint: adminEndpoint(required(env, 'ADMIN_OIDC_AUTHORIZATION_ENDPOINT'), 'ADMIN_OIDC_AUTHORIZATION_ENDPOINT', profile),
    tokenEndpoint: adminEndpoint(required(env, 'ADMIN_OIDC_TOKEN_ENDPOINT'), 'ADMIN_OIDC_TOKEN_ENDPOINT', profile),
    jwksUri: adminEndpoint(required(env, 'ADMIN_OIDC_JWKS_URI'), 'ADMIN_OIDC_JWKS_URI', profile),
    secret: { kind: 'static', value: clientSecret },
    scope: scope.join(' '),
    mfaAmr: tokenList(env.ADMIN_OIDC_MFA_AMR, ['mfa'], 'ADMIN_OIDC_MFA_AMR'),
    mfaAcr: tokenList(env.ADMIN_OIDC_MFA_ACR, [], 'ADMIN_OIDC_MFA_ACR'),
    essentialClaims,
    hostedDomain: domain === '' ? null : domain,
  };
}

/**
 * api-admin süreci (40 §8.7): ayrı giriş noktası, ayrı veritabanı rolü (`app_admin`), ayrı çerez ve anahtarlar.
 * İstemci API'sinin yapılandırmasını okumaz; eksik ya da geçersiz değer süreci durdurur (EXC-01).
 */
export function loadAdminConfig(env: NodeJS.ProcessEnv = process.env): AdminConfig {
  const profile = appProfile(env);
  const databaseUrl = required(env, 'DATABASE_URL_ADMIN');
  for (const other of ['DATABASE_URL_API', 'DATABASE_URL_WORKER', 'DATABASE_URL_MIGRATOR']) {
    if (env[other] !== undefined && env[other] === databaseUrl) throw new Error(`DATABASE_URL_ADMIN, ${other} ile aynı olamaz`);
  }
  const staticRaw = env.ADMIN_STATIC_DIR;
  if (staticRaw !== undefined && staticRaw !== '' && !isAbsolute(staticRaw)) throw new Error('ADMIN_STATIC_DIR mutlak yol olmalı');
  const separate = ['CSRF_KEY', 'IDENTITY_PEPPER', 'RATE_LIMIT_KEY', 'CURSOR_KEY', 'REDIRECT_KEY'];
  const config: AdminConfig = {
    profile,
    logFormat: logFormat(env),
    // Yalnız özel ağda (40 §8.7); yerelde yalnız localhost.
    host: env.ADMIN_HOST ?? '127.0.0.1',
    port: port(env, 'ADMIN_PORT', 3100),
    healthHost: env.ADMIN_HEALTH_HOST ?? '127.0.0.1',
    healthPort: port(env, 'ADMIN_HEALTH_PORT', 3101),
    databaseUrl,
    valkeyUrl: required(env, 'VALKEY_URL'),
    rateLimitKey: distinctFrom(secret(env, 'ADMIN_RATE_LIMIT_KEY'), 'ADMIN_RATE_LIMIT_KEY', env, separate),
    rateLimitOverrides: overrides(env, profile),
    problemTypeBase: env.PROBLEM_TYPE_BASE ?? 'https://example.internal/problems/',
    csrfKey: distinctFrom(secret(env, 'ADMIN_CSRF_KEY'), 'ADMIN_CSRF_KEY', env, [...separate, 'ADMIN_RATE_LIMIT_KEY']),
    pepper: distinctFrom(secret(env, 'ADMIN_PEPPER'), 'ADMIN_PEPPER', env, [...separate, 'ADMIN_RATE_LIMIT_KEY', 'ADMIN_CSRF_KEY']),
    publicOrigin: origin(required(env, 'ADMIN_PUBLIC_ORIGIN'), 'ADMIN_PUBLIC_ORIGIN', profile),
    staticDir: staticRaw === undefined || staticRaw === '' ? null : staticRaw,
    oidc: adminOidc(env, profile),
    emailKeys: adminEmailKeys(env, ['ADMIN_RATE_LIMIT_KEY', 'ADMIN_CSRF_KEY', 'ADMIN_PEPPER']),
    registration: adminRegistration(env, profile),
    phone: adminPhone(env),
    integrationKeys: integrationKeys(env, INTEGRATION_DISTINCT),
    smsFileTransport: (profile === 'local' || profile === 'ci') && (env.SMS_TRANSPORT ?? '').trim() === 'file',
    socialEndpoints: socialEndpoints(env, profile),
    trustedProxies: parseTrustedProxies(env.TRUSTED_PROXY_ADDRESSES),
    mediaStoreDir: mediaStoreDir(env, profile),
  };
  requireTransportTls(profile, { DATABASE_URL_ADMIN: config.databaseUrl, VALKEY_URL: config.valkeyUrl });
  return config;
}
