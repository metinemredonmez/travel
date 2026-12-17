// Mobil kimlik bilgileri (SES-M; 43-api §3 kimlik bilgisi matrisi; 41 §10.5; TOK-01, TOK-02, SES-05).
//
// Erişim token'ı: ES256 JWT, 15 dakika. Başlıkta yalnız `alg=ES256`, `typ=at+jwt`, `kid`; gövdede `iss`, `aud`,
// `sub` (hesap), `sid` (refresh ailesi), `iat`, `nbf`, `exp`, `auth_time`, `jti`. Doğrulama algoritmayı ve türü
// sunucuda sabitler; `kid` yalnız yapılandırılmış anahtar kümesinden seçer; anahtar ya da adres token'dan alınmaz.
// Saat kayması en çok 60 sn (40 §17). Başka amaçlı bir JWT (ID token, servis JWT'si) `typ`, `aud` ya da anahtar
// farkından geçmez.
//
// Refresh token: opak, 256 bit (`rt1.` + base64url); yalnız SHA-256'sı saklanır. Ardıl token önceki token'dan pepper'lı
// HMAC ile türetilir: aynı token kısa tolerans penceresinde yeniden sunulursa (eşzamanlı iki yenileme ya da yanıtı
// kaybolan yenileme) sunucu ardılı saklamadan AYNI ardılı yeniden verebilir; tekil ardıllık korunur (SES-05).
import { createHash, randomBytes, sign, verify } from 'node:crypto';
import type { MobileAuthConfig } from '../../platform/config.js';
import { identityHmac } from './credentials.js';

export const ACCESS_TTL_SEC = 15 * 60;
export const REFRESH_TTL_SEC = 30 * 24 * 3600;
export const ACCESS_AUDIENCE = 'travel-api';
export const ACCESS_TYP = 'at+jwt';
const CLOCK_SKEW_SEC = 60;
const MAX_ACCESS_TOKEN_LENGTH = 2048;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;
/** Başlıkta yalnız bu alanlar: `jku`, `jwk`, `x5u`, `crit` gibi anahtar ya da işleme yönergeleri reddedilir. */
const HEADER_KEYS = new Set(['alg', 'typ', 'kid']);

export type AccessTokenFailure =
  | 'malformed'
  | 'header'
  | 'alg'
  | 'typ'
  | 'kid'
  | 'signature'
  | 'issuer'
  | 'audience'
  | 'expired'
  | 'not_before'
  | 'lifetime'
  | 'claims';

export class AccessTokenError extends Error {
  constructor(readonly reason: AccessTokenFailure) {
    super(reason);
  }
}

export interface AccessClaims {
  userId: string;
  familyId: string;
  /** Kimliğin son doğrulandığı an (saniye); yeniden doğrulama penceresi için (AUT-05). */
  authTime: number;
}

function b64json(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

export function signAccessToken(cfg: MobileAuthConfig, c: AccessClaims, nowSec: number): string {
  const header = b64json({ alg: 'ES256', typ: ACCESS_TYP, kid: cfg.signingKeyId });
  const payload = b64json({
    iss: cfg.issuer,
    aud: ACCESS_AUDIENCE,
    sub: c.userId,
    sid: c.familyId,
    iat: nowSec,
    nbf: nowSec,
    exp: nowSec + ACCESS_TTL_SEC,
    auth_time: c.authTime,
    jti: randomBytes(16).toString('base64url'),
  });
  const data = `${header}.${payload}`;
  const sig = sign('sha256', Buffer.from(data), { key: cfg.signingKey, dsaEncoding: 'ieee-p1363' });
  return `${data}.${sig.toString('base64url')}`;
}

function decode(part: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    throw new AccessTokenError('malformed');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new AccessTokenError('malformed');
  return value as Record<string, unknown>;
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Erişim JWT'sini doğrular (TOK-01). Aile ve hesap durumu çağıranda (veritabanı) denetlenir. */
export function verifyAccessToken(cfg: MobileAuthConfig, token: string, nowSec: number): AccessClaims {
  if (token.length > MAX_ACCESS_TOKEN_LENGTH) throw new AccessTokenError('malformed');
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !B64URL.test(p))) throw new AccessTokenError('malformed');
  const [h, b, s] = parts as [string, string, string];
  const header = decode(h);
  if (Object.keys(header).some((k) => !HEADER_KEYS.has(k))) throw new AccessTokenError('header');
  if (header.alg !== 'ES256') throw new AccessTokenError('alg');
  if (header.typ !== ACCESS_TYP) throw new AccessTokenError('typ');
  const key = typeof header.kid === 'string' ? cfg.verifyKeys.get(header.kid) : undefined;
  if (!key) throw new AccessTokenError('kid');
  const sig = Buffer.from(s, 'base64url');
  if (sig.length !== 64 || !verify('sha256', Buffer.from(`${h}.${b}`), { key, dsaEncoding: 'ieee-p1363' }, sig)) {
    throw new AccessTokenError('signature');
  }
  const c = decode(b);
  if (c.iss !== cfg.issuer) throw new AccessTokenError('issuer');
  if (c.aud !== ACCESS_AUDIENCE) throw new AccessTokenError('audience');
  if (!isInt(c.exp) || !isInt(c.iat) || !isInt(c.nbf) || !isInt(c.auth_time)) throw new AccessTokenError('claims');
  if (c.exp + CLOCK_SKEW_SEC <= nowSec) throw new AccessTokenError('expired');
  if (c.nbf - CLOCK_SKEW_SEC > nowSec || c.iat - CLOCK_SKEW_SEC > nowSec) throw new AccessTokenError('not_before');
  // İmzalı olsa da 15 dakikadan uzun ömürlü token kabul edilmez (anahtar kötüye kullanımına karşı ikinci bariyer).
  if (c.exp - c.iat > ACCESS_TTL_SEC || c.auth_time > c.iat + CLOCK_SKEW_SEC) throw new AccessTokenError('lifetime');
  if (typeof c.sub !== 'string' || !UUID.test(c.sub) || typeof c.sid !== 'string' || !UUID.test(c.sid)) {
    throw new AccessTokenError('claims');
  }
  return { userId: c.sub, familyId: c.sid, authTime: c.auth_time };
}

/** `Authorization: Bearer <token>`; başka şema, boş ya da birden çok değer geçersiz. */
export function bearerToken(header: string | string[] | undefined): string | undefined {
  if (typeof header !== 'string') return undefined;
  const m = /^Bearer ([A-Za-z0-9._-]{1,2048})$/.exec(header);
  return m?.[1];
}

export const REFRESH_TOKEN = /^rt1\.[A-Za-z0-9_-]{43}$/;

export function newRefreshToken(): string {
  return `rt1.${randomBytes(32).toString('base64url')}`;
}

export function refreshTokenHash(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** Ardıl token: önceki token ve aileden türetilir (pepper'lı HMAC; pepper olmadan tahmin edilemez). */
export function successorRefreshToken(pepper: string, familyId: string, token: string): string {
  return `rt1.${identityHmac(pepper, 'refresh-next:v1', `${familyId}:${token}`).toString('base64url')}`;
}
