// Mobil erişim JWT'si ve refresh token biçimi (SES-M; TOK-01, TOK-02, SES-05). Saf fonksiyonlar; ağ ve veritabanı yok.
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { test } from 'node:test';
import {
  ACCESS_TTL_SEC,
  AccessTokenError,
  bearerToken,
  newRefreshToken,
  REFRESH_TOKEN,
  refreshTokenHash,
  signAccessToken,
  successorRefreshToken,
  verifyAccessToken,
} from '../../src/modules/identity/mobile-tokens.js';
import type { MobileAuthConfig } from '../../src/platform/config.js';

const key = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const cfg: MobileAuthConfig = {
  issuer: 'http://127.0.0.1:3000',
  signingKeyId: 'k1',
  signingKey: key.privateKey,
  verifyKeys: new Map([['k1', createPublicKey(key.privateKey)]]),
};
const USER = '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10';
const FAMILY = '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a11';
const NOW = 1_800_000_000;

const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url');

/** Elle JWT: başlık ve gövde serbest (saldırgan biçimi). */
function forge(header: Record<string, unknown>, claims: Record<string, unknown>, with_: KeyObject = key.privateKey): string {
  const data = `${b64(header)}.${b64(claims)}`;
  return `${data}.${sign('sha256', Buffer.from(data), { key: with_, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

const claims = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  iss: cfg.issuer,
  aud: 'travel-api',
  sub: USER,
  sid: FAMILY,
  iat: NOW,
  nbf: NOW,
  exp: NOW + ACCESS_TTL_SEC,
  auth_time: NOW - 30,
  jti: 'j',
  ...over,
});
const HEADER = { alg: 'ES256', typ: 'at+jwt', kid: 'k1' };

function rejects(token: string, reason: string, now = NOW): void {
  assert.throws(
    () => verifyAccessToken(cfg, token, now),
    (e: unknown) => e instanceof AccessTokenError && e.reason === reason,
    reason,
  );
}

test('imzalanan token doğrulanır; iddialar geri okunur; 15 dakika + 60 sn kaymadan sonra düşer', () => {
  const t = signAccessToken(cfg, { userId: USER, familyId: FAMILY, authTime: NOW - 5 }, NOW);
  const [h] = t.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h as string, 'base64url').toString()), HEADER);
  assert.deepEqual(verifyAccessToken(cfg, t, NOW), { userId: USER, familyId: FAMILY, authTime: NOW - 5 });
  assert.deepEqual(verifyAccessToken(cfg, t, NOW + ACCESS_TTL_SEC + 59).userId, USER);
  rejects(t, 'expired', NOW + ACCESS_TTL_SEC + 60);
  rejects(t, 'not_before', NOW - 61);
  // Önceki anahtarla imzalı token döndürme örtüşmesinde geçer (KEY-03).
  const rotated: MobileAuthConfig = { ...cfg, signingKeyId: 'k2', signingKey: other.privateKey, verifyKeys: new Map([...cfg.verifyKeys, ['k2', createPublicKey(other.privateKey)]]) };
  assert.equal(verifyAccessToken(rotated, t, NOW).familyId, FAMILY);
  assert.equal(verifyAccessToken(rotated, signAccessToken(rotated, { userId: USER, familyId: FAMILY, authTime: NOW }, NOW), NOW).userId, USER);
});

test('TOK-01 negatif matris: alg, typ, kid, başlık yönergeleri, imza, iss, aud, süre, iddia biçimi', () => {
  rejects(forge({ ...HEADER, alg: 'none' }, claims()), 'alg');
  rejects(forge({ ...HEADER, alg: 'HS256' }, claims()), 'alg');
  rejects(forge({ ...HEADER, alg: 'ES384' }, claims()), 'alg');
  rejects(forge({ ...HEADER, typ: 'JWT' }, claims()), 'typ');
  rejects(forge({ alg: 'ES256', kid: 'k1' }, claims()), 'typ');
  rejects(forge({ ...HEADER, kid: 'k9' }, claims()), 'kid');
  rejects(forge({ alg: 'ES256', typ: 'at+jwt' }, claims()), 'kid');
  for (const extra of ['jku', 'jwk', 'x5u', 'x5c', 'crit']) rejects(forge({ ...HEADER, [extra]: 'x' }, claims()), 'header');
  rejects(forge(HEADER, claims(), other.privateKey), 'signature');
  // DER imza (p1363 değil) ve kesik imza.
  const data = `${b64(HEADER)}.${b64(claims())}`;
  rejects(`${data}.${sign('sha256', Buffer.from(data), key.privateKey).toString('base64url')}`, 'signature');
  const good = forge(HEADER, claims());
  rejects(good.slice(0, -4), 'signature');
  // Gövde değişirse imza tutmaz (yükseltme denemesi).
  const [h, , s] = good.split('.');
  rejects(`${h}.${b64(claims({ sub: '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a99' }))}.${s}`, 'signature');
  rejects(forge(HEADER, claims({ iss: 'https://evil.example' })), 'issuer');
  rejects(forge(HEADER, claims({ aud: 'travel-admin' })), 'audience');
  rejects(forge(HEADER, claims({ aud: ['travel-api'] })), 'audience');
  rejects(forge(HEADER, claims({ exp: NOW + 3600 })), 'lifetime');
  rejects(forge(HEADER, claims({ auth_time: NOW + 600 })), 'lifetime');
  rejects(forge(HEADER, claims({ exp: '9999999999' })), 'claims');
  rejects(forge(HEADER, claims({ auth_time: undefined })), 'claims');
  rejects(forge(HEADER, claims({ sub: 'admin' })), 'claims');
  rejects(forge(HEADER, claims({ sid: undefined })), 'claims');
  rejects(forge(HEADER, claims({ exp: NOW - 100, iat: NOW - 1000, nbf: NOW - 1000 })), 'expired');
  // Biçim: parça sayısı, base64url dışı karakter, JSON olmayan başlık, çok uzun token.
  rejects('a.b', 'malformed');
  rejects('a.b.c.d', 'malformed');
  rejects(`${good}=`, 'malformed');
  rejects(`${Buffer.from('not json').toString('base64url')}.${b64(claims())}.AAAA`, 'malformed');
  rejects(`${b64(['ES256'])}.${b64(claims())}.AAAA`, 'malformed');
  rejects(`${'A'.repeat(2049)}`, 'malformed');
});

test('Bearer başlığı: yalnız tek "Bearer <token>"; diğer şemalar ve boş değer yok sayılır', () => {
  assert.equal(bearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
  for (const v of [undefined, '', 'Bearer', 'Bearer ', 'bearer abc', 'Basic abc', 'Bearer a b', ['Bearer a']]) {
    assert.equal(bearerToken(v as string | undefined), undefined, String(v));
  }
});

test('refresh token: 256 bit, biçim sabit; ardıl pepper ve aileye bağlı, belirlenimci; özet 32 bayt', () => {
  const a = newRefreshToken();
  const b = newRefreshToken();
  assert.match(a, REFRESH_TOKEN);
  assert.notEqual(a, b);
  const next = successorRefreshToken('pepper-0123456789abcdef0123456789', FAMILY, a);
  assert.match(next, REFRESH_TOKEN);
  assert.equal(successorRefreshToken('pepper-0123456789abcdef0123456789', FAMILY, a), next);
  assert.notEqual(successorRefreshToken('pepper-0123456789abcdef0123456789', USER, a), next);
  assert.notEqual(successorRefreshToken('another-pepper-0123456789abcdef01', FAMILY, a), next);
  assert.notEqual(successorRefreshToken('pepper-0123456789abcdef0123456789', FAMILY, b), next);
  assert.equal(refreshTokenHash(a).length, 32);
  assert.ok(!REFRESH_TOKEN.test(`rt2.${a.slice(4)}`) && !REFRESH_TOKEN.test(`${a}A`));
});
