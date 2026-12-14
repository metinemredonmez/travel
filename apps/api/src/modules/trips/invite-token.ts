// Davet token'ı ve OG görsel imzası (GRP-02 AC1, AC5; AUT-03, KEY-01; 40 §6.2).
// - Token: 256 bit rastgele (`randomBytes`), base64url, 43 karakter. Veritabanına yalnız SHA-256'sı yazılır.
//   Hash, token metninin kendisinden alınır: tek yazım, tek hash (base64url'in kanonik olmayan yazımları ayrı
//   hash'e düşer ve hiçbir kayda denk gelmez).
// - OG görsel adresi token içermez: `/og/invites/{inviteId}.{sig}.png`. `sig`, davet kimliğine ve plan sürümüne
//   bağlı HMAC'tir (43-openapi OgSig); plan adı değişince adres de değişir, önbellek eski kartı göstermez.
//   Anahtar `REDIRECT_KEY`'den HKDF ile amaç etiketiyle ayrı türetilir (kenar rotaları; KEY-01). Doğrulama
//   görsel ucuyla (GRP-12) gelir.
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/** Yol parametresi biçimi (43-openapi InviteToken). Üretilen token 43 karakterdir. */
export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
const TOKEN_BYTES = 32;
const SIG_BYTES = 16;
const OG_PURPOSE = 'travel:og-invite:v1';

export interface IssuedInviteToken {
  token: string;
  hash: Buffer;
}

export function issueInviteToken(): IssuedInviteToken {
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  return { token, hash: hashInviteToken(token) };
}

export function hashInviteToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** Davet linki: sabit origin + `/j/<token>` (MAIL-01; istekteki Host kullanılmaz). */
export function inviteUrl(publicOrigin: string, token: string): string {
  return `${publicOrigin}/j/${token}`;
}

export class InviteOgSigner {
  private readonly key: Buffer;

  constructor(redirectKey: string) {
    this.key = Buffer.from(hkdfSync('sha256', redirectKey, Buffer.alloc(0), OG_PURPOSE, 32));
  }

  sign(inviteId: string, tripVersion: number): string {
    return this.mac(inviteId, tripVersion).toString('base64url');
  }

  verify(inviteId: string, tripVersion: number, sig: string): boolean {
    const given = Buffer.from(sig, 'base64url');
    if (given.length !== SIG_BYTES || given.toString('base64url') !== sig) return false;
    return timingSafeEqual(given, this.mac(inviteId, tripVersion));
  }

  url(publicOrigin: string, inviteId: string, tripVersion: number): string {
    return `${publicOrigin}/og/invites/${inviteId}.${this.sign(inviteId, tripVersion)}.png`;
  }

  private mac(inviteId: string, tripVersion: number): Buffer {
    return createHmac('sha256', this.key).update(`invite\0${inviteId}\0${tripVersion}`).digest().subarray(0, SIG_BYTES);
  }
}
