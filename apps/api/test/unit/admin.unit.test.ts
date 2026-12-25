// api-admin (ADM-S): yapılandırma (EXC-01 fail-closed, KEY-01 ayrı anahtarlar, TOK-02 IdP adresleri), MFA kararı
// (AUT-01), yeniden doğrulama penceresi (ADM-07 AC2), panel HTML'inin CSP'si (WEB-02) ve statik dosya sınırı (FIL).
// Yerel IdP üretim profilinde başlamaz (OPS-01). Dışarıya istek yok.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { htmlCsp, inlineScriptHashes, loadStatic, parseRange, staticHandler } from '../../src/admin-bootstrap.js';
import { AdminLocalAccounts } from '../../src/modules/backoffice/admin-local-accounts.js';
import { LoginProviders } from '../../src/modules/backoffice/login-providers.js';
import { adminRedirectUri, hasMfa } from '../../src/modules/backoffice/admin-sso.js';
import { type AdminPrincipal, reauthValidUntil, requireAdminReauth } from '../../src/platform/admin-access.js';
import { loadAdminConfig } from '../../src/platform/config.js';
import { ProblemException } from '../../src/platform/problem.js';

const secret = (): string => randomBytes(32).toString('base64url');

function env(over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const base: Record<string, string | undefined> = {
    APP_PROFILE: 'ci',
    DATABASE_URL_ADMIN: 'postgres://app_admin@127.0.0.1:5432/travel_test',
    VALKEY_URL: 'redis://127.0.0.1:6379/1',
    ADMIN_RATE_LIMIT_KEY: secret(),
    ADMIN_CSRF_KEY: secret(),
    ADMIN_PEPPER: secret(),
    ADMIN_PUBLIC_ORIGIN: 'http://127.0.0.1:3100',
    ADMIN_OIDC_ISSUER: 'http://127.0.0.1:3190',
    ADMIN_OIDC_CLIENT_ID: 'travel-admin-test',
    ADMIN_OIDC_CLIENT_SECRET: secret(),
    ADMIN_OIDC_AUTHORIZATION_ENDPOINT: 'http://127.0.0.1:3190/authorize',
    ADMIN_OIDC_TOKEN_ENDPOINT: 'http://127.0.0.1:3190/token',
    ADMIN_OIDC_JWKS_URI: 'http://127.0.0.1:3190/jwks',
    ...over,
  };
  const out: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(base).filter(([, v]) => v !== undefined));
  return out;
}

test('admin yapılandırması: geçerli ci ortamı yüklenir, varsayılanlar güvenli', () => {
  const c = loadAdminConfig(env());
  assert.equal(c.host, '127.0.0.1');
  assert.equal(c.port, 3100);
  assert.equal(c.staticDir, null);
  assert.ok(c.oidc);
  assert.deepEqual(c.oidc.mfaAmr, ['mfa']);
  assert.deepEqual(c.oidc.mfaAcr, []);
  assert.equal(c.oidc.scope, 'openid email profile');
  assert.deepEqual(c.oidc.issuers, ['http://127.0.0.1:3190']);
});

const OIDC_OFF = {
  ADMIN_OIDC_ISSUER: undefined,
  ADMIN_OIDC_CLIENT_ID: undefined,
  ADMIN_OIDC_CLIENT_SECRET: undefined,
  ADMIN_OIDC_AUTHORIZATION_ENDPOINT: undefined,
  ADMIN_OIDC_TOKEN_ENDPOINT: undefined,
  ADMIN_OIDC_JWKS_URI: undefined,
};

test('admin yapılandırması: altı ADMIN_OIDC_* değeri de yoksa SSO kapalı, süreç başlar (Karar 30)', () => {
  assert.equal(loadAdminConfig(env(OIDC_OFF)).oidc, null);
  // Boş değer girilmemiş sayılır (kurulum dosyasında `ADMIN_OIDC_ISSUER=` satırı).
  const empty = Object.fromEntries(Object.keys(OIDC_OFF).map((k) => [k, '']));
  assert.equal(loadAdminConfig(env(empty)).oidc, null);
  // Üretim profilinde de: SSO isteğe bağlı.
  const prod = {
    ...OIDC_OFF,
    APP_PROFILE: 'prod',
    DATABASE_URL_ADMIN: 'postgres://app_admin@db.internal:5432/travel?sslmode=verify-full',
    VALKEY_URL: 'rediss://valkey.internal:6380',
    ADMIN_PUBLIC_ORIGIN: 'https://admin.example.com',
    MEDIA_STORE_DIR: '/var/lib/ornek/media',
  };
  assert.equal(loadAdminConfig(env(prod)).oidc, null);
});

test('admin yapılandırması: yarım ADMIN_OIDC_* ayarında süreç başlamaz ve eksikleri adıyla söyler (EXC-01)', () => {
  for (const key of Object.keys(OIDC_OFF)) {
    assert.throws(() => loadAdminConfig(env({ [key]: undefined })), (err: Error) => {
      assert.equal(err.message, `ADMIN_OIDC_* ayarı yarım: SSO için altı değerin hepsi girilir, kapatmak için hiçbiri (eksik: ${key})`);
      return true;
    });
  }
  assert.throws(
    () => loadAdminConfig(env({ ...OIDC_OFF, ADMIN_OIDC_ISSUER: 'http://127.0.0.1:3190' })),
    /ADMIN_OIDC_\* ayarı yarım: .*\(eksik: ADMIN_OIDC_CLIENT_ID, ADMIN_OIDC_CLIENT_SECRET, ADMIN_OIDC_AUTHORIZATION_ENDPOINT, ADMIN_OIDC_TOKEN_ENDPOINT, ADMIN_OIDC_JWKS_URI\)$/,
  );
  // Yalnız isteğe bağlı ek ayar (kapsam, MFA listesi) SSO'yu açmaz ama yarım da saymaz.
  assert.equal(loadAdminConfig(env({ ...OIDC_OFF, ADMIN_OIDC_SCOPE: 'openid email' })).oidc, null);
});

test('admin yapılandırması: Google ile kurumsal giriş tek alan adı ister, MFA ve zaman iddialarını kendisi ister (G-27, AUT-01, EXC-01)', () => {
  const plain = loadAdminConfig(env()).oidc;
  assert.deepEqual([plain?.essentialClaims, plain?.hostedDomain], [[], null]);
  const google = {
    APP_PROFILE: 'prod',
    DATABASE_URL_ADMIN: 'postgres://app_admin@db.internal:5432/travel?sslmode=verify-full',
    VALKEY_URL: 'rediss://valkey.internal:6380',
    ADMIN_PUBLIC_ORIGIN: 'https://admin.example.com',
    MEDIA_STORE_DIR: '/var/lib/ornek/media',
    ADMIN_OIDC_ISSUER: 'https://accounts.google.com/',
    ADMIN_OIDC_AUTHORIZATION_ENDPOINT: 'https://accounts.google.com/o/oauth2/v2/auth',
    ADMIN_OIDC_TOKEN_ENDPOINT: 'https://oauth2.googleapis.com/token',
    ADMIN_OIDC_JWKS_URI: 'https://www.googleapis.com/oauth2/v3/certs',
  };
  assert.throws(() => loadAdminConfig(env(google)), /ADMIN_OIDC_HOSTED_DOMAIN gerekli/);
  assert.throws(() => loadAdminConfig(env({ ...google, ADMIN_OIDC_HOSTED_DOMAIN: ' ' })), /ADMIN_OIDC_HOSTED_DOMAIN gerekli/);
  const c = loadAdminConfig(env({ ...google, ADMIN_OIDC_HOSTED_DOMAIN: ' Ornek.com.tr ' })).oidc;
  assert.deepEqual([c?.essentialClaims, c?.hostedDomain, c?.issuers], [['amr', 'auth_time'], 'ornek.com.tr', ['https://accounts.google.com']]);
  for (const bad of ['ornek', '*.ornek.com', 'a@ornek.com', 'ornek.com,ornek.com.tr']) {
    assert.throws(() => loadAdminConfig(env({ ADMIN_OIDC_HOSTED_DOMAIN: bad })), /Geçersiz ADMIN_OIDC_HOSTED_DOMAIN/, bad);
  }
  assert.throws(() => loadAdminConfig(env({ ADMIN_OIDC_ESSENTIAL_CLAIMS: 'amr,email' })), /Geçersiz ADMIN_OIDC_ESSENTIAL_CLAIMS/);
  assert.deepEqual(loadAdminConfig(env({ ADMIN_OIDC_ESSENTIAL_CLAIMS: 'acr' })).oidc?.essentialClaims, ['acr']);
});

const EMAIL_KEYS = {
  EMAIL_SECRET_KEK: secret(),
  EMAIL_SECRET_KEK_VERSION: '1',
  EMAIL_ADDRESS_HMAC_KEY: secret(),
};

test('admin yapılandırması: e-posta anahtarları isteğe bağlı, hepsi ya da hiçbiri, admin anahtarlarından ayrı (KEY-01)', () => {
  assert.equal(loadAdminConfig(env()).emailKeys, null);
  const c = loadAdminConfig(env(EMAIL_KEYS));
  assert.equal(c.emailKeys?.secretKekVersion, 1);
  assert.throws(() => loadAdminConfig(env({ ...EMAIL_KEYS, EMAIL_ADDRESS_HMAC_KEY: undefined })), /E-posta anahtarları yarım: .*\(eksik: EMAIL_ADDRESS_HMAC_KEY\)/);
  assert.throws(() => loadAdminConfig(env({ ...EMAIL_KEYS, EMAIL_SECRET_KEK_VERSION: undefined })), /eksik: EMAIL_SECRET_KEK_VERSION/);
  const shared = secret();
  assert.throws(() => loadAdminConfig(env({ ...EMAIL_KEYS, EMAIL_SECRET_KEK: shared, ADMIN_PEPPER: shared })));
  assert.throws(() => loadAdminConfig(env({ ...EMAIL_KEYS, EMAIL_ADDRESS_HMAC_KEY: EMAIL_KEYS.EMAIL_SECRET_KEK })));
});

test('admin yapılandırması: panelden kayıt kapısı profil ve alan adı listesinden (0065)', () => {
  assert.deepEqual(loadAdminConfig(env()).registration, { open: true, domains: null });
  assert.deepEqual(loadAdminConfig(env({ APP_PROFILE: 'local' })).registration, { open: true, domains: null });
  assert.deepEqual(loadAdminConfig(env({ ADMIN_REGISTER_EMAIL_DOMAINS: ' Ornek.com.tr, example.test ' })).registration, {
    open: true,
    domains: ['ornek.com.tr', 'example.test'],
  });
  const prod = {
    APP_PROFILE: 'prod',
    DATABASE_URL_ADMIN: 'postgres://app_admin@db.internal:5432/travel?sslmode=verify-full',
    VALKEY_URL: 'rediss://valkey.internal:6380',
    ADMIN_PUBLIC_ORIGIN: 'https://admin.example.com',
    MEDIA_STORE_DIR: '/var/lib/ornek/media',
    ...OIDC_OFF,
  };
  assert.deepEqual(loadAdminConfig(env(prod)).registration, { open: false });
  assert.deepEqual(loadAdminConfig(env({ ...prod, ADMIN_REGISTER_EMAIL_DOMAINS: '' })).registration, { open: false });
  assert.deepEqual(loadAdminConfig(env({ ...prod, APP_PROFILE: 'staging', ADMIN_REGISTER_EMAIL_DOMAINS: 'ornek.com.tr' })).registration, {
    open: true,
    domains: ['ornek.com.tr'],
  });
  for (const bad of ['ornek', '*.ornek.com', 'ornek.com,ornek.com', 'a@ornek.com', 'ornek..com', '-ornek.com', 'ornek.com,']) {
    assert.throws(() => loadAdminConfig(env({ ADMIN_REGISTER_EMAIL_DOMAINS: bad })), /Geçersiz ADMIN_REGISTER_EMAIL_DOMAINS/, bad);
  }
});

test('admin yapılandırması: eksik ya da tehlikeli değerde süreç başlamaz (EXC-01, KEY-01, TOK-02)', () => {
  const shared = secret();
  const cases: [string, Record<string, string | undefined>][] = [
    ['veritabanı adresi yok', { DATABASE_URL_ADMIN: undefined }],
    ['istemci API rolüyle aynı veritabanı adresi', { DATABASE_URL_API: 'postgres://app_admin@127.0.0.1:5432/travel_test' }],
    ['kısa sır', { ADMIN_CSRF_KEY: 'kisa' }],
    ['istemci CSRF anahtarıyla aynı', { ADMIN_CSRF_KEY: shared, CSRF_KEY: shared }],
    ['admin anahtarları birbirinin aynı', { ADMIN_CSRF_KEY: shared, ADMIN_PEPPER: shared }],
    ['göreli statik dizin', { ADMIN_STATIC_DIR: 'apps/admin/out' }],
    ['ci profilinde dış IdP', { ADMIN_OIDC_ISSUER: 'https://idp.example.com' }],
    ['scope openid içermiyor', { ADMIN_OIDC_SCOPE: 'email profile' }],
    ['boşluklu istemci sırrı', { ADMIN_OIDC_CLIENT_SECRET: `${secret()} x` }],
    ['origin yol içeriyor', { ADMIN_PUBLIC_ORIGIN: 'http://127.0.0.1:3100/panel' }],
  ];
  for (const [name, over] of cases) assert.throws(() => loadAdminConfig(env(over)), Error, name);
});

test('admin yapılandırması: staging/prod yerel IdP, http origin ve TLS siz bağlantı kabul etmez', () => {
  const prod = {
    APP_PROFILE: 'prod',
    DATABASE_URL_ADMIN: 'postgres://app_admin@db.internal:5432/travel?sslmode=verify-full',
    VALKEY_URL: 'rediss://valkey.internal:6380',
    ADMIN_PUBLIC_ORIGIN: 'https://admin.example.com',
    MEDIA_STORE_DIR: '/var/lib/ornek/media',
    ADMIN_OIDC_ISSUER: 'https://idp.example.com',
    ADMIN_OIDC_AUTHORIZATION_ENDPOINT: 'https://idp.example.com/authorize',
    ADMIN_OIDC_TOKEN_ENDPOINT: 'https://idp.example.com/token',
    ADMIN_OIDC_JWKS_URI: 'https://idp.example.com/jwks',
  };
  assert.doesNotThrow(() => loadAdminConfig(env(prod)));
  assert.throws(() => loadAdminConfig(env({ ...prod, ADMIN_OIDC_ISSUER: 'http://127.0.0.1:3190' })));
  assert.throws(() => loadAdminConfig(env({ ...prod, ADMIN_OIDC_TOKEN_ENDPOINT: 'http://idp.example.com/token' })));
  assert.throws(() => loadAdminConfig(env({ ...prod, ADMIN_PUBLIC_ORIGIN: 'http://admin.example.com' })));
  assert.throws(() => loadAdminConfig(env({ ...prod, VALKEY_URL: 'redis://valkey.internal:6379' })));
  assert.throws(() => loadAdminConfig(env({ ...prod, ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef' })));
});

test('admin yapılandırması: Google / Apple uç adresleri (ADM-16 Faz B) üretimde sabit; taklit adresi yalnız local/ci ve yalnız yerel', () => {
  // ci'de taklit adresi yoksa panelde Google / Apple ile giriş kapalı (dışarıya istek yok).
  assert.equal(loadAdminConfig(env()).socialEndpoints, null);
  const stubbed = loadAdminConfig(env({ SOCIAL_LOGIN_STUB_BASE_URL: 'http://127.0.0.1:4555' })).socialEndpoints;
  assert.deepEqual(stubbed?.google, {
    issuers: ['http://127.0.0.1:4555/google'],
    authorizationEndpoint: 'http://127.0.0.1:4555/google/authorize',
    tokenEndpoint: 'http://127.0.0.1:4555/google/token',
    jwksUri: 'http://127.0.0.1:4555/google/jwks',
  });
  assert.equal(stubbed?.apple.tokenEndpoint, 'http://127.0.0.1:4555/apple/token');
  assert.throws(() => loadAdminConfig(env({ SOCIAL_LOGIN_STUB_BASE_URL: 'http://idp.example.com' })), /yalnız yerel/);
  assert.equal(loadAdminConfig(env({ APP_PROFILE: 'local' })).socialEndpoints?.google.tokenEndpoint, 'https://oauth2.googleapis.com/token');
  const prod = {
    APP_PROFILE: 'prod',
    DATABASE_URL_ADMIN: 'postgres://app_admin@db.internal:5432/travel?sslmode=verify-full',
    VALKEY_URL: 'rediss://valkey.internal:6380',
    ADMIN_PUBLIC_ORIGIN: 'https://admin.example.com',
    MEDIA_STORE_DIR: '/var/lib/ornek/media',
    ...OIDC_OFF,
  };
  const fixed = loadAdminConfig(env(prod)).socialEndpoints;
  assert.deepEqual(fixed?.google.issuers, ['https://accounts.google.com', 'accounts.google.com']);
  assert.equal(fixed?.google.jwksUri, 'https://www.googleapis.com/oauth2/v3/certs');
  assert.deepEqual(fixed?.apple.issuers, ['https://appleid.apple.com']);
  assert.equal(fixed?.apple.tokenEndpoint, 'https://appleid.apple.com/auth/token');
  assert.throws(() => loadAdminConfig(env({ ...prod, SOCIAL_LOGIN_STUB_BASE_URL: 'http://127.0.0.1:4555' })), /yalnız local\/ci/);
});

/** Panelde kayıtlı SMS satırı (0067; önbellek doldurulur, veritabanına gidilmez). */
interface SmsRow {
  enabled: boolean;
  settings: Record<string, string>;
  hints: Record<string, string | null>;
}

/**
 * Yalnız yapılandırmayı okuyan yollar için: veritabanı, sayaç ve özet çağrılırsa test düşer. `sms` verilirse giriş
 * sağlayıcıları önbelleği o satırla dolar (telefon girişinin açık olup olmadığı ondan okunur).
 */
function accounts(config: ReturnType<typeof loadAdminConfig>, sms: SmsRow | null = null): AdminLocalAccounts {
  const never = new Proxy({}, { get: (_t, name) => () => assert.fail(`beklenmeyen çağrı: ${String(name)}`) });
  const providers = new LoginProviders(never as never, config, never as never, never as never, never as never);
  if (sms !== null) {
    const row = { provider: 'sms', enabled: sms.enabled, settings: sms.settings, secret_hints: sms.hints, version: 2, updated_by: null, updated_at: null };
    (providers as unknown as { cache: unknown }).cache = { at: Date.now(), rows: new Map([['sms', row]]) };
  }
  return new AdminLocalAccounts(never as never, config, never as never, never as never, never as never, never as never, providers);
}

test('giriş yolları ve kapalı kayıt: üretimde alan adı listesi yoksa kayıt 403 registration-closed, hiçbir iş yapılmadan (0065, AZ-05)', async () => {
  const prod = {
    ...OIDC_OFF,
    ...EMAIL_KEYS,
    APP_PROFILE: 'prod',
    DATABASE_URL_ADMIN: 'postgres://app_admin@db.internal:5432/travel?sslmode=verify-full',
    VALKEY_URL: 'rediss://valkey.internal:6380',
    ADMIN_PUBLIC_ORIGIN: 'https://admin.example.com',
    MEDIA_STORE_DIR: '/var/lib/ornek/media',
  };
  const off: SmsRow = { enabled: false, settings: {}, hints: {} };
  const closed = accounts(loadAdminConfig(env(prod)), off);
  assert.deepEqual(await closed.methods(), { sso: false, register: false, phone: false, google: false, apple: false });
  const body = { username: 'deniz', email: 'deniz@example.test', name: 'Deniz', password: 'sabah yedide göl kenarında' };
  await assert.rejects(closed.register(body, {} as never, {} as never), (err: unknown) => {
    assert.ok(err instanceof ProblemException);
    assert.deepEqual([err.init.status, err.init.code], [403, 'registration-closed']);
    return true;
  });
  // Liste girilince açık; e-posta anahtarı yoksa yine kapalı görünür (kayıt 503 verirdi).
  assert.deepEqual(await accounts(loadAdminConfig(env({ ...prod, ADMIN_REGISTER_EMAIL_DOMAINS: 'example.test' })), off).methods(), { sso: false, register: true, phone: false, google: false, apple: false });
  assert.deepEqual(await accounts(loadAdminConfig(env({ ADMIN_REGISTER_EMAIL_DOMAINS: 'example.test' }))).methods(), { sso: true, register: false, phone: false, google: false, apple: false });
  // local/ci'de worker dosyaya yazıyorsa panel ayarı gerekmez.
  assert.deepEqual(await accounts(loadAdminConfig(env({ ...EMAIL_KEYS, SMS_TRANSPORT: 'file' }))).methods(), { sso: true, register: true, phone: true, google: false, apple: false });
  // ADM-16: üretimde telefon girişi panelde SMS sağlayıcısı açık ve hazırken açılır; eksik ya da kapalıysa görünmez.
  const netgsm = { provider: 'netgsm', sender: 'BIREZERVE', username: '8500000000' };
  assert.equal((await accounts(loadAdminConfig(env(prod)), { enabled: true, settings: netgsm, hints: { password: null } }).methods()).phone, true);
  assert.equal((await accounts(loadAdminConfig(env(prod)), { enabled: false, settings: netgsm, hints: { password: null } }).methods()).phone, false);
  assert.equal((await accounts(loadAdminConfig(env(prod)), { enabled: true, settings: netgsm, hints: {} }).methods()).phone, false);
  assert.equal((await accounts(loadAdminConfig(env({ ...prod, ADMIN_PHONE_LOGIN: 'false' })), { enabled: true, settings: netgsm, hints: { password: null } }).methods()).phone, false);
});

test('MFA kararı: amr ya da acr kanıtı zorunlu (AUT-01)', () => {
  const cfg = { mfaAmr: ['mfa', 'otp'], mfaAcr: ['urn:example:mfa'] };
  assert.equal(hasMfa({ amr: ['pwd', 'mfa'], acr: null }, cfg), true);
  assert.equal(hasMfa({ amr: ['otp'], acr: null }, cfg), true);
  assert.equal(hasMfa({ amr: ['pwd'], acr: null }, cfg), false);
  assert.equal(hasMfa({ amr: [], acr: 'urn:example:mfa' }, cfg), true);
  assert.equal(hasMfa({ amr: [], acr: 'urn:example:pwd' }, cfg), false);
  assert.equal(hasMfa({ amr: [], acr: null }, cfg), false);
  // acr listesi boşsa acr tek başına yetmez.
  assert.equal(hasMfa({ amr: ['pwd'], acr: 'urn:example:mfa' }, { mfaAmr: ['mfa'], mfaAcr: [] }), false);
});

test('dönüş adresi panelin origin\'inde sabit', () => {
  assert.equal(adminRedirectUri('https://admin.example.com'), 'https://admin.example.com/giris/donus');
});

test('yeniden doğrulama penceresi 5 dakika (ADM-07 AC2)', () => {
  const now = Date.parse('2026-12-19T10:00:00Z');
  const p = (lastReauthAt: Date | null): AdminPrincipal => ({
    kind: 'admin',
    adminId: 'a',
    sessionId: 's',
    email: 'ada@example.test',
    displayName: 'Ada',
    roles: ['admin'],
    amr: ['mfa'],
    authMethod: 'sso',
    mfaAt: new Date(now - 60_000),
    lastReauthAt,
    idleExpiresAt: new Date(now + 60_000),
    absoluteExpiresAt: new Date(now + 3_600_000),
  });
  const code = (fn: () => void): string | undefined => {
    try {
      fn();
      return undefined;
    } catch (err) {
      assert.ok(err instanceof ProblemException);
      return err.init.code;
    }
  };
  assert.equal(code(() => requireAdminReauth(p(null), now)), 'reauth-required');
  assert.equal(code(() => requireAdminReauth(p(new Date(now - 4 * 60_000)), now)), undefined);
  assert.equal(code(() => requireAdminReauth(p(new Date(now - 6 * 60_000)), now)), 'reauth-required');
  assert.equal(reauthValidUntil({ lastReauthAt: null }), null);
  assert.equal(reauthValidUntil({ lastReauthAt: new Date(now) })?.getTime(), now + 5 * 60_000);
});

test('panel CSP: yalnız çalıştırılabilir satır içi betiklerin özeti; unsafe-inline yok (WEB-02)', () => {
  const run = 'self.__next_f.push([1,"x"])';
  const html = [
    '<html><head><script src="/_next/static/a.js"></script>',
    `<script>${run}</script>`,
    `<script id="_R_">${run}</script>`,
    '<script type="application/json">{"a":1}</script>',
    '<script type="module">import "/x.js"</script>',
    '</head></html>',
  ].join('');
  const expected = (s: string): string => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
  assert.deepEqual(inlineScriptHashes(html), [expected(run), expected('import "/x.js"')].sort());
  const csp = htmlCsp(html);
  assert.match(csp, /script-src 'self' 'sha256-/);
  assert.match(csp, /style-src 'self';/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
  assert.ok(!csp.includes(expected('{"a":1}')), 'JSON veri bloğu CSP\'ye girmez');
  // Betiksiz sayfa: yalnız 'self'.
  assert.match(htmlCsp('<p>x</p>'), /script-src 'self';/);
  // Bitiş etiketi HTML'deki gibi: boşluk, öznitelik ve büyük harf de betiği bitirir; sonraki betik ayrı sayılır.
  assert.deepEqual(
    inlineScriptHashes('<script>a()</script ><SCRIPT>b()</SCRIPT foo="x"><script>c()</script\n>'),
    [expected('a()'), expected('b()'), expected('c()')].sort(),
  );
});

test('statik dosyalar: dizin dışı sembolik bağ ve bilinmeyen tür sunulmaz', () => {
  const outside = mkdtempSync(join(tmpdir(), 'adm-outside-'));
  writeFileSync(join(outside, 'gizli.html'), '<p>gizli</p>');
  const root = mkdtempSync(join(tmpdir(), 'adm-static-'));
  mkdirSync(join(root, '_next', 'static'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<script>1</script>');
  writeFileSync(join(root, '_next', 'static', 'a.js'), 'x');
  writeFileSync(join(root, 'not.sh'), 'echo');
  symlinkSync(join(outside, 'gizli.html'), join(root, 'gizli.html'));
  const files = loadStatic(root);
  assert.deepEqual([...files.keys()].sort(), ['/_next/static/a.js', '/index.html']);
  assert.equal(files.get('/_next/static/a.js')?.immutable, true);
  assert.equal(files.get('/index.html')?.immutable, false);
  assert.match(files.get('/index.html')?.csp ?? '', /sha256-/);
  assert.equal(files.get('/_next/static/a.js')?.csp, null);
});

test('statik dosyalar: giriş fotoğrafları (AVIF, WebP, JPG) doğru türle ve değişmez önbellekle sunulur', () => {
  const root = mkdtempSync(join(tmpdir(), 'adm-static-'));
  mkdirSync(join(root, '_next', 'static', 'media'), { recursive: true });
  for (const f of ['foto.1a.avif', 'foto.1a.webp', 'foto.1a.jpg', 'foto.1a.jpeg']) writeFileSync(join(root, '_next', 'static', 'media', f), 'x');
  const files = loadStatic(root);
  assert.equal(files.get('/_next/static/media/foto.1a.avif')?.type, 'image/avif');
  assert.equal(files.get('/_next/static/media/foto.1a.webp')?.type, 'image/webp');
  assert.equal(files.get('/_next/static/media/foto.1a.jpg')?.type, 'image/jpeg');
  assert.equal(files.get('/_next/static/media/foto.1a.avif')?.immutable, true);
  // Listede olmayan uzantı sunulmaz (bilinmeyen tür kapalı kalır).
  assert.equal(files.has('/_next/static/media/foto.1a.jpeg'), false);
});

test('statik dosyalar: giriş videosu (MP4, WebM) sürümlü adla değişmez önbellek alır; sürümsüz ad almaz', () => {
  const root = mkdtempSync(join(tmpdir(), 'adm-static-'));
  mkdirSync(join(root, 'auth-media'), { recursive: true });
  for (const f of ['sisli-gol-v1.mp4', 'sisli-gol-v1.webm', 'sisli-gol.mp4', 'film.mov']) writeFileSync(join(root, 'auth-media', f), 'x');
  const files = loadStatic(root);
  assert.equal(files.get('/auth-media/sisli-gol-v1.mp4')?.type, 'video/mp4');
  assert.equal(files.get('/auth-media/sisli-gol-v1.webm')?.type, 'video/webm');
  assert.equal(files.get('/auth-media/sisli-gol-v1.mp4')?.immutable, true);
  assert.equal(files.get('/auth-media/sisli-gol.mp4')?.immutable, false);
  assert.equal(files.has('/auth-media/film.mov'), false);
  assert.match(htmlCsp('<p></p>'), /media-src 'self'/);
});

test('Range çözümü: tek aralık, açık uç, sondan n bayt; bozuk ve çok aralık yok sayılır; dışarısı 416', () => {
  assert.equal(parseRange(undefined, 100), null);
  assert.deepEqual(parseRange('bytes=0-9', 100), { start: 0, end: 9 });
  assert.deepEqual(parseRange('bytes=90-', 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=50-500', 100), { start: 50, end: 99 });
  assert.equal(parseRange('bytes=0-1,5-6', 100), null);
  assert.equal(parseRange('items=0-1', 100), null);
  assert.equal(parseRange('bytes=9-2', 100), null);
  assert.equal(parseRange('bytes=-', 100), null);
  assert.equal(parseRange('bytes=100-', 100), 'unsatisfiable');
  assert.equal(parseRange('bytes=-0', 100), 'unsatisfiable');
});

test('statik video: Range isteğine 206 ve doğru dilim, dışarısına 416; HTML ve fotoğraf Range almaz', async () => {
  const root = mkdtempSync(join(tmpdir(), 'adm-static-'));
  mkdirSync(join(root, 'auth-media'), { recursive: true });
  const body = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
  writeFileSync(join(root, 'auth-media', 'sisli-gol-v1.mp4'), body);
  writeFileSync(join(root, 'index.html'), '<p>giriş</p>');
  const handle = staticHandler(loadStatic(root));
  // Express yerine çıplak node:http: işleyicinin kullandığı alanlar (path, method, headers; status, setHeader, end).
  const server = createServer((req, res) => {
    const r = Object.assign(req, { path: new URL(req.url ?? '/', 'http://x').pathname });
    const w = Object.assign(res, { status: (code: number) => Object.assign(res, { statusCode: code }) });
    handle(r as unknown as Parameters<typeof handle>[0], w as unknown as Parameters<typeof handle>[1], () => {
      res.statusCode = 404;
      res.end();
    });
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', () => r()));
  const address = server.address();
  const base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`;
  try {
    const part = await fetch(`${base}/auth-media/sisli-gol-v1.mp4`, { headers: { range: 'bytes=10-19' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes 10-19/256');
    assert.equal(part.headers.get('accept-ranges'), 'bytes');
    assert.equal(part.headers.get('content-type'), 'video/mp4');
    assert.equal(part.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), body.subarray(10, 20));
    const whole = await fetch(`${base}/auth-media/sisli-gol-v1.mp4`);
    assert.equal(whole.status, 200);
    assert.equal((await whole.arrayBuffer()).byteLength, 256);
    const outside = await fetch(`${base}/auth-media/sisli-gol-v1.mp4`, { headers: { range: 'bytes=300-' } });
    assert.equal(outside.status, 416);
    assert.equal(outside.headers.get('content-range'), 'bytes */256');
    const html = await fetch(`${base}/`, { headers: { range: 'bytes=0-1' } });
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('accept-ranges'), null);
    assert.equal(await html.text(), '<p>giriş</p>');
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('yerel IdP üretim ve staging profilinde başlamaz (OPS-01)', () => {
  const script = fileURLToPath(new URL('../../src/cli/admin-dev-idp.js', import.meta.url));
  for (const profile of ['prod', 'staging']) {
    const r = spawnSync(process.execPath, [script], {
      env: { PATH: process.env.PATH, APP_PROFILE: profile, ADMIN_DEV_IDP_PORT: '0' },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.notEqual(r.status, 0, profile);
    assert.match(r.stderr, /yalnız APP_PROFILE=local ya da ci/);
  }
});
