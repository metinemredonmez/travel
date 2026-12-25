// Apple/Google OIDC protokolü (ACC-02): yapılandırma (TOK-02, fail-closed), yetkilendirme adresi ve PKCE (TOK-03),
// Apple istemci sırrı, ID token doğrulaması (TOK-01) ve JWKS önbelleği (TOK-02). Anahtar ucu yerel taklit sunucudur.
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { after, before, test } from 'node:test';
import {
  appleClientSecret,
  authorizationUrl,
  inHostedDomain,
  JwksCache,
  OidcError,
  pkceChallenge,
  pkceVerifier,
  redirectUri,
  sha256,
  verifyIdToken,
} from '../../src/platform/oidc-protocol.js';
import { loadConfig, OIDC_PROVIDERS, type OidcProviderConfig } from '../../src/platform/config.js';
import { productionUrls } from '../support/env.js';
import { appleTestKey, OidcStub } from '../support/oidc-stub.js';

const apple = appleTestKey();
const stub = new OidcStub({
  google: { clientId: 'google-client', secret: 'google-secret-0123456789' },
  apple: { clientId: 'app.travel.web', apple: { teamId: 'TEAM123456', keyId: 'KEY1234567', publicKey: apple.publicKey } },
});
let google: OidcProviderConfig;

before(async () => {
  await stub.start();
  google = {
    name: 'google',
    clientId: 'google-client',
    issuers: [stub.issuer('google')],
    authorizationEndpoint: `${stub.issuer('google')}/authorize`,
    tokenEndpoint: `${stub.issuer('google')}/token`,
    jwksUri: `${stub.issuer('google')}/jwks`,
    secret: { kind: 'static', value: 'google-secret-0123456789' },
    mobileAudience: 'google-client',
  };
});

after(async () => {
  await stub.stop();
});

const base = {
  DATABASE_URL_API: 'x',
  VALKEY_URL: 'redis://x',
  RATE_LIMIT_KEY: 'x'.repeat(32),
  CSRF_KEY: 'c'.repeat(32),
  IDENTITY_PEPPER: 'p'.repeat(32),
  CURSOR_KEY: 'u'.repeat(32),
  REDIRECT_KEY: 'r'.repeat(32),
  PRIVACY_NOTICE_VERSION: 'v1',
  EMAIL_SECRET_KEK: 'k'.repeat(32),
  EMAIL_SECRET_KEK_VERSION: '1',
  EMAIL_ADDRESS_HMAC_KEY: 'h'.repeat(32),
  PAYOUT_KEK: 'i'.repeat(32),
  PAYOUT_KEK_VERSION: '1',
  WEATHER_PROVIDER: 'disabled',
  ROUTING_PROVIDER: 'disabled',
};
const ci = { ...base, APP_PROFILE: 'ci', WEB_ORIGINS: 'http://127.0.0.1:3000', APP_PUBLIC_ORIGIN: 'http://127.0.0.1:3000' };
const prod = { ...base, ...productionUrls(), APP_PROFILE: 'prod', WEB_ORIGINS: 'https://ornek.app', APP_PUBLIC_ORIGIN: 'https://ornek.app' };
const googleEnv = { OIDC_GOOGLE_CLIENT_ID: 'google-client.apps', OIDC_GOOGLE_CLIENT_SECRET: 'g'.repeat(24) };
const appleEnv = { OIDC_APPLE_CLIENT_ID: 'app.travel.web', OIDC_APPLE_TEAM_ID: 'TEAM123456', OIDC_APPLE_KEY_ID: 'KEY1234567', OIDC_APPLE_PRIVATE_KEY: apple.pem };

test('yapılandırma: sağlayıcı yalnız istemci kimliğiyle açılır; CI yalnız yerel taklitle; üretimde uç adresleri sabit', () => {
  assert.deepEqual(loadConfig(ci).oidc, { google: null, apple: null });
  assert.throws(() => loadConfig({ ...ci, ...googleEnv }), /OIDC_STUB_BASE_URL/);
  assert.throws(() => loadConfig({ ...ci, ...googleEnv, OIDC_STUB_BASE_URL: 'http://10.0.0.5:9000' }), /yerel adres/);
  assert.throws(() => loadConfig({ ...ci, OIDC_GOOGLE_CLIENT_ID: 'google-client', OIDC_STUB_BASE_URL: 'http://127.0.0.1:9' }), /OIDC_GOOGLE_CLIENT_SECRET/);
  const c = loadConfig({ ...ci, ...googleEnv, ...appleEnv, OIDC_STUB_BASE_URL: 'http://127.0.0.1:9000' });
  assert.equal(c.oidc.google?.tokenEndpoint, 'http://127.0.0.1:9000/google/token');
  assert.deepEqual(c.oidc.apple?.issuers, ['http://127.0.0.1:9000/apple']);

  assert.throws(() => loadConfig({ ...prod, ...googleEnv, OIDC_STUB_BASE_URL: 'http://127.0.0.1:9000' }), /local\/ci/);
  assert.throws(() => loadConfig({ ...prod, ...googleEnv, OIDC_GOOGLE_CLIENT_SECRET: `local-only-${'g'.repeat(20)}` }), /Yerel örnek sır/);
  assert.throws(() => loadConfig({ ...prod, OIDC_GOOGLE_CLIENT_ID: 'bad id with spaces', OIDC_GOOGLE_CLIENT_SECRET: 'g'.repeat(24) }), /OIDC_GOOGLE_CLIENT_ID/);
  const p = loadConfig({ ...prod, ...googleEnv, ...appleEnv });
  assert.equal(p.oidc.google?.tokenEndpoint, OIDC_PROVIDERS.google.tokenEndpoint);
  assert.deepEqual(p.oidc.google?.issuers, ['https://accounts.google.com', 'accounts.google.com']);
  assert.equal(p.oidc.apple?.jwksUri, 'https://appleid.apple.com/auth/keys');
  // Tek satırlık (`\n` kaçışlı) PEM de kabul edilir.
  assert.ok(loadConfig({ ...prod, ...appleEnv, OIDC_APPLE_PRIVATE_KEY: apple.pem.replace(/\n/g, '\\n') }).oidc.apple);

  // Apple: takım ve anahtar kimliği biçimi; anahtar P-256 olmalı (ES256).
  assert.throws(() => loadConfig({ ...prod, ...appleEnv, OIDC_APPLE_TEAM_ID: 'team' }), /OIDC_APPLE_TEAM_ID/);
  assert.throws(() => loadConfig({ ...prod, ...appleEnv, OIDC_APPLE_KEY_ID: undefined }), /OIDC_APPLE_KEY_ID/);
  assert.throws(() => loadConfig({ ...prod, ...appleEnv, OIDC_APPLE_PRIVATE_KEY: 'bozuk' }), /OIDC_APPLE_PRIVATE_KEY/);
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  assert.throws(() => loadConfig({ ...prod, ...appleEnv, OIDC_APPLE_PRIVATE_KEY: rsa }), /P-256/);
});

test('yetkilendirme adresi: code + PKCE S256 + state + nonce; Apple form_post; yönlendirme adresi sabit origin', () => {
  const verifier = pkceVerifier('p'.repeat(32), 'attempt-1', 'binding-1');
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(pkceVerifier('p'.repeat(32), 'attempt-1', 'binding-1'), verifier);
  assert.notEqual(pkceVerifier('p'.repeat(32), 'attempt-1', 'binding-2'), verifier);
  assert.notEqual(pkceVerifier('p'.repeat(32), 'attempt-2', 'binding-1'), verifier);
  const uri = redirectUri('https://ornek.app', 'google');
  assert.equal(uri, 'https://ornek.app/giris/oidc/google');
  const url = new URL(authorizationUrl(google, { redirectUri: uri, state: 's1', nonce: 'n1', codeChallenge: pkceChallenge(verifier) }));
  assert.equal(`${url.origin}${url.pathname}`, google.authorizationEndpoint);
  const q = Object.fromEntries(url.searchParams);
  assert.deepEqual(q, {
    response_type: 'code',
    client_id: 'google-client',
    redirect_uri: uri,
    scope: 'openid email',
    state: 's1',
    nonce: 'n1',
    code_challenge: pkceChallenge(verifier),
    code_challenge_method: 'S256',
  });
  const appleConfig = loadConfig({ ...prod, ...appleEnv }).oidc.apple as OidcProviderConfig;
  const a = new URL(authorizationUrl(appleConfig, { redirectUri: uri, state: 's', nonce: 'n', codeChallenge: 'c' }));
  assert.equal(a.searchParams.get('response_mode'), 'form_post');
});

test('yetkilendirme adresi: login_hint yalnız verilince ve kodlanmış olarak eklenir', () => {
  const base = { redirectUri: 'https://ornek.app/giris/oidc/google', state: 's', nonce: 'n', codeChallenge: 'c' };
  const withHint = new URL(authorizationUrl(google, { ...base, loginHint: 'deniz+panel@ornek.com' }));
  assert.equal(withHint.searchParams.get('login_hint'), 'deniz+panel@ornek.com');
  assert.match(withHint.search, /login_hint=deniz%2Bpanel%40ornek\.com/);
  // Ek parametre sızdırılamaz: ipucu tek bir sorgu değeri olarak kalır.
  const tricky = new URL(authorizationUrl(google, { ...base, loginHint: 'a@b.c&prompt=none' }));
  assert.equal(tricky.searchParams.get('login_hint'), 'a@b.c&prompt=none');
  assert.equal(tricky.searchParams.get('prompt'), null);
  assert.equal(new URL(authorizationUrl(google, { ...base, loginHint: '' })).searchParams.has('login_hint'), false);
  assert.equal(new URL(authorizationUrl(google, base)).searchParams.has('login_hint'), false);
});

test('yetkilendirme adresi (panel Google / Apple, ADM-16): prompt ve hd yalnız verilince; forceLogin prompt\'u ezer; PKCE verilmezse gönderilmez', () => {
  const base = { redirectUri: 'https://panel.ornek.app/giris/google', state: 's', nonce: 'n' };
  const q = new URL(authorizationUrl(google, { ...base, codeChallenge: 'c', prompt: 'select_account', hostedDomain: 'ornek.com.tr', scope: 'openid email profile' })).searchParams;
  assert.deepEqual([q.get('prompt'), q.get('hd'), q.get('scope'), q.get('code_challenge_method')], ['select_account', 'ornek.com.tr', 'openid email profile', 'S256']);
  const forced = new URL(authorizationUrl(google, { ...base, codeChallenge: 'c', prompt: 'select_account', forceLogin: true })).searchParams;
  assert.deepEqual([forced.get('prompt'), forced.get('max_age')], ['login', '0']);
  const plain = new URL(authorizationUrl(google, { ...base, hostedDomain: '' })).searchParams;
  assert.deepEqual([plain.has('prompt'), plain.has('hd'), plain.has('code_challenge'), plain.has('code_challenge_method')], [false, false, false, false]);
});

test('yetkilendirme adresi: istenen iddialar tek `claims` parametresinde, essential olarak; verilmezse gönderilmez (G-27)', () => {
  const base = { redirectUri: 'https://panel.ornek.app/giris/donus', state: 's', nonce: 'n', codeChallenge: 'c' };
  const q = new URL(authorizationUrl(google, { ...base, essentialClaims: ['amr', 'auth_time'] })).searchParams;
  assert.deepEqual(JSON.parse(q.get('claims') ?? ''), { id_token: { amr: { essential: true }, auth_time: { essential: true } } });
  assert.equal(new URL(authorizationUrl(google, { ...base, essentialClaims: [] })).searchParams.has('claims'), false);
  assert.equal(new URL(authorizationUrl(google, base)).searchParams.has('claims'), false);
});

test('Workspace alan adı: yalnız imzalı `hd` tam eşleşirse; alt alan adı, boş değer ve benzer ad geçmez (G-27)', () => {
  assert.equal(inHostedDomain({ hostedDomain: 'Ornek.com.tr' }, 'ornek.com.tr'), true);
  for (const hd of [null, '', 'alt.ornek.com.tr', 'ornek.com', 'ornek.com.tr.example.com']) {
    assert.equal(inHostedDomain({ hostedDomain: hd }, 'ornek.com.tr'), false, String(hd));
  }
});

test('Apple istemci sırrı: ES256 + kid; iss takım, sub istemci, aud Apple, 5 dakika', () => {
  const appleConfig = loadConfig({ ...prod, ...appleEnv }).oidc.apple as OidcProviderConfig;
  const now = 1_800_000_000;
  const jwt = appleClientSecret(appleConfig, now);
  const [h, p, s] = jwt.split('.') as [string, string, string];
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url').toString()), { alg: 'ES256', kid: 'KEY1234567' });
  assert.deepEqual(JSON.parse(Buffer.from(p, 'base64url').toString()), {
    iss: 'TEAM123456',
    iat: now,
    exp: now + 300,
    aud: 'https://appleid.apple.com',
    sub: 'app.travel.web',
  });
  assert.ok(verify('sha256', Buffer.from(`${h}.${p}`), { key: apple.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.throws(() => appleClientSecret(google, now), /apple_jwt/);
});

async function reason(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof OidcError) return err.reason;
    throw err;
  }
  return 'ok';
}

test('ID token: imza, alg, kid, iss, aud, exp, iat, nonce ve sub sunucuda doğrulanır (TOK-01)', async () => {
  const keys = new JwksCache();
  const nonce = 'nonce-value-1';
  const nonceHash = sha256(nonce);
  const now = Math.floor(Date.now() / 1000);
  const check = (claims: Record<string, unknown>, header: Record<string, unknown> = {}, signWith?: Parameters<OidcStub['idToken']>[3]) =>
    verifyIdToken(stub.idToken('google', stub.baseClaims('google', { sub: 'u-1', nonce, ...claims }), header, signWith), {
      provider: google,
      keys,
      nonceHash,
      nowSec: now,
    });

  assert.deepEqual(await check({ email: 'Ali@Example.com', email_verified: true }), {
    issuer: stub.issuer('google'),
    subject: 'u-1',
    email: 'Ali@Example.com',
    emailVerified: true,
    hostedDomain: null,
    amr: [],
    acr: null,
    authTime: null,
    name: null,
  });
  // Google Workspace alan adı (`hd`; ADM-16 Faz B): yalnız dize ve en çok 253 karakter alınır.
  assert.equal((await check({ email: 'ali@example.com', email_verified: true, hd: 'example.com' })).hostedDomain, 'example.com');
  assert.equal((await check({ email: 'ali@example.com', email_verified: true, hd: 7 })).hostedDomain, null);
  // Admin SSO alanları (ADM-S, AUT-01): biçim dışı amr/acr/auth_time MFA kanıtı sayılmaz.
  const rich = await check({ amr: ['pwd', 'mfa'], acr: 'urn:example:mfa', auth_time: now - 5, name: 'Ada' });
  assert.deepEqual([rich.amr, rich.acr, rich.authTime, rich.name], [['pwd', 'mfa'], 'urn:example:mfa', now - 5, 'Ada']);
  const bad = await check({ amr: 'mfa', acr: '', auth_time: '1700000000' });
  assert.deepEqual([bad.amr, bad.acr, bad.authTime], [[], null, null]);
  assert.deepEqual((await check({ amr: ['mfa', 7, 'x'.repeat(65)] })).amr, []);
  // Google örneğinde değer metin olabilir; "false" ve yokluk doğrulanmamış sayılır.
  assert.equal((await check({ email: 'a@b.co', email_verified: 'true' })).emailVerified, true);
  assert.equal((await check({ email: 'a@b.co', email_verified: 'false' })).emailVerified, false);
  assert.equal((await check({ email: 'a@b.co' })).emailVerified, false);
  // Dizi aud: istemci içinde ve azp istemci.
  assert.equal(await reason(check({ aud: ['google-client', 'other'], azp: 'google-client' })), 'ok');
  assert.equal(await reason(check({ aud: ['google-client', 'other'] })), 'id_token_audience');

  assert.equal(await reason(check({}, { alg: 'HS256' })), 'id_token_alg');
  assert.equal(await reason(check({}, { alg: 'none' })), 'id_token_alg');
  assert.equal(await reason(check({}, { crit: ['exp'] })), 'id_token_alg');
  assert.equal(await reason(check({}, { kid: 'bilinmeyen' })), 'id_token_kid');
  assert.equal(await reason(check({}, {}, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey)), 'id_token_signature');
  assert.equal(await reason(check({ iss: 'https://accounts.google.com' })), 'id_token_issuer');
  assert.equal(await reason(check({ aud: 'baska-istemci' })), 'id_token_audience');
  assert.equal(await reason(check({ exp: now - 61 })), 'id_token_expired');
  assert.equal(await reason(check({ exp: now - 30 })), 'ok', '60 sn saat kayması');
  assert.equal(await reason(check({ exp: undefined })), 'id_token_expired');
  assert.equal(await reason(check({ iat: now + 120 })), 'id_token_iat');
  assert.equal(await reason(check({ nonce: 'baska-nonce' })), 'id_token_nonce');
  assert.equal(await reason(check({ nonce: undefined })), 'id_token_nonce');
  assert.equal(await reason(check({ sub: '' })), 'id_token_subject');
  assert.equal(await reason(check({ sub: 'x'.repeat(256) })), 'id_token_subject');

  // Biçim bozuk: parça sayısı, base64url dışı karakter, JSON olmayan başlık.
  const valid = stub.idToken('google', stub.baseClaims('google', { sub: 'u-1', nonce }));
  const [h, p, s] = valid.split('.') as [string, string, string];
  for (const bad of [`${h}.${p}`, `${h}.${p}.${s}.x`, `${h}.${p}.`, `${h}+.${p}.${s}`, `${Buffer.from('x').toString('base64url')}.${p}.${s}`]) {
    assert.equal(await reason(verifyIdToken(bad, { provider: google, keys, nonceHash, nowSec: now })), 'id_token_malformed', bad);
  }
  // İmzalı gövde değiştirilirse imza tutmaz.
  const tampered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), sub: 'u-2' })).toString('base64url');
  assert.equal(await reason(verifyIdToken(`${h}.${tampered}.${s}`, { provider: google, keys, nonceHash, nowSec: now })), 'id_token_signature');
});

test('JWKS: önbellek 1 saat; bilinmeyen kid en çok dakikada bir yenileme; kaynak yoksa fail-closed (TOK-02)', async () => {
  let clock = 1_000_000;
  const keys = new JwksCache(() => clock);
  const nonceHash = sha256('n');
  const token = (kid: string) => stub.idToken('google', stub.baseClaims('google', { sub: 'u', nonce: 'n' }), { kid });
  const verifyAt = (t: string) => verifyIdToken(t, { provider: google, keys, nonceHash, nowSec: Math.floor(Date.now() / 1000) });

  stub.mode = 'ok';
  const start = stub.jwksRequests;
  assert.equal(await reason(verifyAt(token(stub.kid))), 'ok');
  assert.equal(await reason(verifyAt(token(stub.kid))), 'ok');
  assert.equal(stub.jwksRequests - start, 1, 'ikinci doğrulama önbellekten');
  // Bilinmeyen kid: ilk dakikada yeniden çekilmez.
  assert.equal(await reason(verifyAt(token('yeni-anahtar'))), 'id_token_kid');
  assert.equal(stub.jwksRequests - start, 1);
  clock += 61_000;
  assert.equal(await reason(verifyAt(token('yeni-anahtar'))), 'id_token_kid');
  assert.equal(stub.jwksRequests - start, 2, 'dakika sonra bir kez yenilenir');

  // Kaynak düşük: süresi geçmemiş küme kullanılır; süresi geçince doğrulama yapılmaz.
  stub.mode = 'jwks_down';
  clock += 61_000;
  assert.equal(await reason(verifyAt(token(stub.kid))), 'ok');
  clock += 60 * 60 * 1000 + 1;
  assert.equal(await reason(verifyAt(token(stub.kid))), 'jwks_unavailable');
  assert.equal(await reason(verifyIdToken(token(stub.kid), { provider: google, keys: new JwksCache(), nonceHash, nowSec: 0 })), 'jwks_unavailable');
  stub.mode = 'ok';
});
