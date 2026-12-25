// OIDC protokolü: Apple ve Google (ACC-02; 43-api Akış 2) ile admin kurumsal IdP'si (ADM-S; 43-api §10). Bu dosya HTTP
// ve kriptografiyi yapar; durum ve hesap kararları `modules/identity/oidc.ts` ve `modules/backoffice/admin-sso.ts`'te.
// Platformdadır: iki süreç (api, api-admin) aynı doğrulamayı kullanır, biri ötekinin modülünü yüklemez.
//
// - TOK-03: yetkilendirme kodu + PKCE S256; `state` ve `nonce` girişime bağlı. PKCE doğrulayıcısı saklanmaz:
//   girişim çerezindeki bağlama değeri ve kimlik pepper'ından HMAC ile türetilir (veritabanı tek başına yetmez).
//   Apple belgesi token ucunda PKCE'yi anlatmıyor (doğrulanamadı); parametreler yine gönderilir (RFC 6749 §3.1:
//   tanınmayan parametre yok sayılır). Apple'da bağlama `state`, `nonce` ve istemci sırrıyla sağlanır.
// - TOK-01: yalnız RS256; `kid` yalnız yapılandırılmış JWKS kümesinde seçim; `iss`, `aud`, `exp`, `iat`, `nonce`
//   sunucuda doğrulanır. TOK-02: JWKS adresi yapılandırmadan; önbellek 1 saat, bilinmeyen `kid` için en çok dakikada
//   bir yenileme; kaynak erişilemezse doğrulama başarısız (fail-closed).
// - EXT-01: dış istek yalnız yapılandırılmış uçlara, yönlendirme izlenmez, süre ve boyut sınırlı.
import { createHash, createHmac, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import type { OidcProviderConfig } from './config.js';

/**
 * Protokolün gördüğü istemci tanımı. Kullanıcı sağlayıcıları (`OidcProviderConfig`) ve admin IdP'si (`AdminConfig.oidc`)
 * bu biçime uyar; `name` yalnız Apple'a özgü davranışı seçer.
 */
export interface OidcClient {
  name: string;
  clientId: string;
  issuers: string[];
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  secret: OidcProviderConfig['secret'];
}

export type OidcFailure =
  | 'token_exchange'
  | 'token_response'
  | 'jwks_unavailable'
  | 'id_token_malformed'
  | 'id_token_alg'
  | 'id_token_kid'
  | 'id_token_signature'
  | 'id_token_issuer'
  | 'id_token_audience'
  | 'id_token_expired'
  | 'id_token_iat'
  | 'id_token_nonce'
  | 'id_token_subject';

export class OidcError extends Error {
  /** `fault`: sağlayıcının ya da istemci ayarımızın hatası (sabit kod; panel A-16); kişinin isteğinden doğan rette null. */
  constructor(
    readonly reason: OidcFailure,
    readonly fault: string | null = null,
  ) {
    super(reason);
    this.name = 'OidcError';
  }
}

const HTTP_TIMEOUT_MS = 5_000;
const MAX_BYTES = 64 * 1024;
const CLOCK_SKEW_SEC = 60;
const JWKS_TTL_MS = 60 * 60 * 1000;
const JWKS_MIN_REFRESH_MS = 60 * 1000;

export function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

export function sha256(value: string | Buffer): Buffer {
  return createHash('sha256').update(value).digest();
}

/** PKCE doğrulayıcısı (RFC 7636 §4.1: 43 karakter base64url). Girişim kimliği ve çerezdeki bağlama değerine bağlı. */
export function pkceVerifier(pepper: string, attemptId: string, binding: string): string {
  return b64url(createHmac('sha256', pepper).update(`oidc-pkce:v1\u0000${attemptId}\u0000${binding}`).digest());
}

export function pkceChallenge(verifier: string): string {
  return b64url(sha256(verifier));
}

/** Web yönlendirme adresi sabit origin'den (MAIL-01 ile aynı ilke; istekteki Host kullanılmaz) ve tam eşleşir. */
export function redirectUri(appPublicOrigin: string, provider: OidcProviderConfig['name']): string {
  return `${appPublicOrigin}/giris/oidc/${provider}`;
}

export function authorizationUrl(
  provider: Pick<OidcClient, 'name' | 'clientId' | 'authorizationEndpoint'>,
  p: {
    redirectUri: string;
    state: string;
    nonce: string;
    /** PKCE S256. Verilmezse gönderilmez (admin Apple girişi: dönüşte tarayıcı çerezi yok; bağlama `state` + `nonce`). */
    codeChallenge?: string;
    /** Varsayılan `openid email`. */
    scope?: string;
    /** Yeniden doğrulama (admin; SES-03): `prompt=login` ve `max_age=0` (OIDC Core §3.1.2.1). */
    forceLogin?: boolean;
    /** Hesap seçimi ipucu (OIDC Core §3.1.2.1 `login_hint`); yalnız kolaylık, doğrulama değil. Boşsa eklenmez. */
    loginHint?: string;
    /** OIDC Core §3.1.2.1 `prompt` (admin Google girişi: `select_account`); `forceLogin` ile birlikte verilmez. */
    prompt?: string;
    /** Google `hd`: yalnız hesap seçicisini daraltır; erişim kararı ID token'daki `hd` iddiasıyla verilir. */
    hostedDomain?: string;
    /**
     * ID token'da istenen iddialar (OIDC Core §5.5 `claims`, `essential`). Google `amr` ve `auth_time`'ı yalnız istenirse
     * verir. İstemek kanıt değildir: gelmeyen iddia girişte yine reddedilir (AUT-01).
     */
    essentialClaims?: readonly string[];
  },
): string {
  const url = new URL(provider.authorizationEndpoint);
  const q = url.searchParams;
  q.set('response_type', 'code');
  q.set('client_id', provider.clientId);
  q.set('redirect_uri', p.redirectUri);
  q.set('scope', p.scope ?? 'openid email');
  q.set('state', p.state);
  q.set('nonce', p.nonce);
  if (p.codeChallenge !== undefined) {
    q.set('code_challenge', p.codeChallenge);
    q.set('code_challenge_method', 'S256');
  }
  // Apple: kapsam istenince yanıt POST ile gelir (Apple belgesi, erişim 17.12.2026). Web istemcisi bu POST'u kendi
  // sayfasında alıp kodu aynı-site isteğiyle callback'e iletir (girişim çerezi SameSite=Lax).
  if (provider.name === 'apple') q.set('response_mode', 'form_post');
  if (p.forceLogin === true) {
    q.set('prompt', 'login');
    q.set('max_age', '0');
  } else if (p.prompt !== undefined) {
    q.set('prompt', p.prompt);
  }
  if (p.loginHint !== undefined && p.loginHint !== '') q.set('login_hint', p.loginHint);
  if (p.hostedDomain !== undefined && p.hostedDomain !== '') q.set('hd', p.hostedDomain);
  if (p.essentialClaims !== undefined && p.essentialClaims.length > 0) {
    q.set('claims', JSON.stringify({ id_token: Object.fromEntries(p.essentialClaims.map((c) => [c, { essential: true }])) }));
  }
  return url.toString();
}

function jwtPart(value: unknown): string {
  return b64url(Buffer.from(JSON.stringify(value), 'utf8'));
}

/**
 * Apple istemci sırrı: ES256 JWT (`kid`; `iss` = takım, `sub` = istemci, `aud` = Apple). Her token isteğinde yeniden
 * üretilir ve 5 dakika geçerlidir; uzun ömürlü sır saklanmaz (KEY-01). Apple'ın üst sınırı belgede doğrulanamadı.
 */
export function appleClientSecret(provider: OidcClient, nowSec: number): string {
  if (provider.secret.kind !== 'apple_jwt') throw new Error('apple_jwt sırrı gerekli');
  const header = jwtPart({ alg: 'ES256', kid: provider.secret.keyId });
  const payload = jwtPart({
    iss: provider.secret.teamId,
    iat: nowSec,
    exp: nowSec + 300,
    aud: provider.issuers[0],
    sub: provider.clientId,
  });
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), { key: provider.secret.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${b64url(signature)}`;
}

async function readJson(res: Response, signal: AbortSignal): Promise<unknown> {
  if (!(res.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error('content_type');
  }
  if (!res.body) throw new Error('empty');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    if (signal.aborted) throw new Error('timeout');
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      await res.body.cancel().catch(() => undefined);
      throw new Error('too_large');
    }
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

/** Bizim ayarımızın hatası (RFC 6749 §5.2; `redirect_uri_mismatch` Google'ın kodu): kişi ne yaparsa yapsın giriş olmaz. */
const SETUP_ERRORS = new Set(['invalid_client', 'unauthorized_client', 'redirect_uri_mismatch']);

/**
 * 200 dışı token yanıtı sağlayıcının ya da ayarımızın hatası mı (panel A-16)? Kişinin kodundan doğan ret (`invalid_grant` ve diğer 4xx) null
 * döner; böylece uydurma kodla bağlantı "hatalı" gösterilemez. Yanıttan yalnız kapalı listedeki kod okunur (EXC-01).
 */
async function exchangeFault(res: Response, signal: AbortSignal): Promise<string | null> {
  const body = (await readJson(res, signal).catch(() => null)) as { error?: unknown } | null;
  await res.body?.cancel().catch(() => undefined);
  if (typeof body?.error === 'string' && SETUP_ERRORS.has(body.error)) return body.error;
  return res.status >= 500 || res.status === 429 ? `http_${res.status}` : null;
}

/** Kodu ID token'la değiş tokuş eder. Sağlayıcı hatasının ayrıntısı loglanmaz ve istemciye dönmez (EXC-01). */
export async function exchangeCode(
  provider: OidcClient,
  p: { code: string; redirectUri: string; verifier?: string; nowSec: number },
): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: p.code,
    redirect_uri: p.redirectUri,
    client_id: provider.clientId,
    client_secret: provider.secret.kind === 'static' ? provider.secret.value : appleClientSecret(provider, p.nowSec),
  });
  if (p.verifier !== undefined) body.set('code_verifier', p.verifier);
  const signal = AbortSignal.timeout(HTTP_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(provider.tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body,
      redirect: 'error',
      signal,
    });
  } catch {
    throw new OidcError('token_exchange', signal.aborted ? 'timeout' : 'network');
  }
  if (res.status !== 200) throw new OidcError('token_exchange', await exchangeFault(res, signal));
  let json: unknown;
  try {
    json = await readJson(res, signal);
  } catch {
    throw new OidcError('token_response', signal.aborted ? 'timeout' : 'bad_response');
  }
  const idToken = (json as { id_token?: unknown } | null)?.id_token;
  if (typeof idToken !== 'string' || idToken.length === 0 || idToken.length > 8192) throw new OidcError('token_response', 'bad_response');
  return idToken;
}

interface CachedKeys {
  keys: Map<string, KeyObject>;
  fetchedAt: number;
}

/** Sağlayıcı başına JWKS önbelleği (TOK-02). Yalnız RSA imza anahtarları alınır. */
export class JwksCache {
  private readonly cache = new Map<string, CachedKeys>();
  private readonly inflight = new Map<string, Promise<CachedKeys>>();

  constructor(private readonly now: () => number = Date.now) {}

  async key(provider: OidcClient, kid: string): Promise<KeyObject> {
    let entry = this.cache.get(provider.jwksUri);
    const age = entry ? this.now() - entry.fetchedAt : Infinity;
    if (!entry || age > JWKS_TTL_MS || (!entry.keys.has(kid) && age > JWKS_MIN_REFRESH_MS)) {
      try {
        entry = await this.refresh(provider.jwksUri);
      } catch {
        // Süresi geçmemiş eski küme varsa onunla devam edilir; yoksa doğrulama yapılamaz (fail-closed).
        if (!entry || age > JWKS_TTL_MS) throw new OidcError('jwks_unavailable', 'jwks_unavailable');
      }
    }
    const key = entry.keys.get(kid);
    if (!key) throw new OidcError('id_token_kid');
    return key;
  }

  private refresh(uri: string): Promise<CachedKeys> {
    const running = this.inflight.get(uri);
    if (running) return running;
    const p = this.fetchKeys(uri)
      .then((keys) => {
        const entry = { keys, fetchedAt: this.now() };
        this.cache.set(uri, entry);
        return entry;
      })
      .finally(() => this.inflight.delete(uri));
    this.inflight.set(uri, p);
    return p;
  }

  private async fetchKeys(uri: string): Promise<Map<string, KeyObject>> {
    const signal = AbortSignal.timeout(HTTP_TIMEOUT_MS);
    const res = await fetch(uri, { method: 'GET', headers: { accept: 'application/json' }, redirect: 'error', signal });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error('status');
    }
    const json = (await readJson(res, signal)) as { keys?: unknown } | null;
    if (!Array.isArray(json?.keys)) throw new Error('shape');
    const out = new Map<string, KeyObject>();
    for (const raw of json.keys as Record<string, unknown>[]) {
      if (raw === null || typeof raw !== 'object') continue;
      if (raw.kty !== 'RSA' || typeof raw.kid !== 'string' || typeof raw.n !== 'string' || typeof raw.e !== 'string') continue;
      if (raw.use !== undefined && raw.use !== 'sig') continue;
      if (raw.alg !== undefined && raw.alg !== 'RS256') continue;
      try {
        out.set(raw.kid, createPublicKey({ key: { kty: 'RSA', n: raw.n, e: raw.e }, format: 'jwk' }));
      } catch {
        // Bozuk anahtar atlanır.
      }
    }
    if (out.size === 0) throw new Error('empty');
    return out;
  }
}

export interface IdTokenClaims {
  issuer: string;
  subject: string;
  /** Normalize edilmemiş; çağıran normalize eder. */
  email: string | null;
  emailVerified: boolean;
  /** Kimlik doğrulama yöntemleri (RFC 8176); yoksa boş. Admin girişinde MFA kanıtı (AUT-01). */
  amr: string[];
  /** Kimlik doğrulama bağlam sınıfı; yoksa null. */
  acr: string | null;
  /** IdP'deki son kimlik doğrulama anı (saniye); yoksa null. Admin yeniden doğrulamasında zorunlu (SES-03). */
  authTime: number | null;
  /** Görünen ad (`name`); yoksa null. Yalnız admin kaydında kullanılır. */
  name: string | null;
  /** Google `hd` (Workspace alan adı); yoksa null. Admin Google girişinde alan adı kısıtı (ADM-16). */
  hostedDomain: string | null;
}

/** Workspace alan adı kapısı: yalnız imzalı ID token'daki `hd` sayılır; e-postanın alan adı kanıt değildir. */
export function inHostedDomain(claims: Pick<IdTokenClaims, 'hostedDomain'>, domain: string): boolean {
  return claims.hostedDomain?.toLowerCase() === domain.toLowerCase();
}

/** `amr`: en çok 10 öğe, her biri 1–64 karakterlik basılabilir ASCII; biçim dışı değer MFA kanıtı sayılmaz. */
function amrOf(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 10) return [];
  return value.every((v) => typeof v === 'string' && /^[\x21-\x7e]{1,64}$/.test(v)) ? (value as string[]) : [];
}

function decodeJson(part: string): Record<string, unknown> {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) throw new OidcError('id_token_malformed');
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    throw new OidcError('id_token_malformed');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new OidcError('id_token_malformed');
  return value as Record<string, unknown>;
}

/**
 * ID token doğrulaması (TOK-01, TOK-03). `nonceHash`: girişimde saklanan SHA-256(nonce). `audience`: beklenen `aud`
 * (varsayılan web istemci kimliği; mobil yerel SDK'da sağlayıcının mobil kimliği, SES-M).
 */
export async function verifyIdToken(
  token: string,
  p: { provider: OidcClient; keys: JwksCache; nonceHash: Buffer; nowSec: number; audience?: string },
): Promise<IdTokenClaims> {
  const audience = p.audience ?? p.provider.clientId;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((x) => x.length === 0)) throw new OidcError('id_token_malformed');
  const [h, b, s] = parts as [string, string, string];
  const header = decodeJson(h);
  if (header.alg !== 'RS256') throw new OidcError('id_token_alg');
  if (header.crit !== undefined) throw new OidcError('id_token_alg');
  if (typeof header.kid !== 'string' || header.kid.length === 0 || header.kid.length > 256) throw new OidcError('id_token_kid');
  const key = await p.keys.key(p.provider, header.kid);
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new OidcError('id_token_malformed');
  if (!verify('sha256', Buffer.from(`${h}.${b}`), key, Buffer.from(s, 'base64url'))) throw new OidcError('id_token_signature');

  const c = decodeJson(b);
  if (typeof c.iss !== 'string' || !p.provider.issuers.includes(c.iss)) throw new OidcError('id_token_issuer');
  const aud = c.aud;
  const audOk =
    (typeof aud === 'string' && aud === audience) ||
    (Array.isArray(aud) && aud.includes(audience) && (aud.length === 1 || c.azp === audience));
  if (!audOk) throw new OidcError('id_token_audience');
  if (typeof c.exp !== 'number' || c.exp + CLOCK_SKEW_SEC <= p.nowSec) throw new OidcError('id_token_expired');
  if (typeof c.iat !== 'number' || c.iat - CLOCK_SKEW_SEC > p.nowSec) throw new OidcError('id_token_iat');
  if (typeof c.nonce !== 'string' || c.nonce.length === 0) throw new OidcError('id_token_nonce');
  const got = sha256(c.nonce);
  if (got.length !== p.nonceHash.length || !got.equals(p.nonceHash)) throw new OidcError('id_token_nonce');
  if (typeof c.sub !== 'string' || c.sub.length === 0 || c.sub.length > 255) throw new OidcError('id_token_subject');
  const email = typeof c.email === 'string' && c.email.length > 0 && c.email.length <= 254 ? c.email : null;
  // Google örneğinde ve Apple'da değer metin ("true") olabilir.
  const emailVerified = c.email_verified === true || c.email_verified === 'true';
  const acr = typeof c.acr === 'string' && c.acr.length > 0 && c.acr.length <= 200 ? c.acr : null;
  const authTime = typeof c.auth_time === 'number' && Number.isInteger(c.auth_time) && c.auth_time > 0 ? c.auth_time : null;
  const name = typeof c.name === 'string' && c.name.trim().length > 0 ? c.name.trim().slice(0, 80) : null;
  const hostedDomain = typeof c.hd === 'string' && c.hd.length > 0 && c.hd.length <= 253 ? c.hd : null;
  return { issuer: c.iss, subject: c.sub, email, emailVerified, amr: amrOf(c.amr), acr, authTime, name, hostedDomain };
}
