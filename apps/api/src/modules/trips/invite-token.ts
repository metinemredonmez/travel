// Davet token'ı ve OG görsel adresi (GRP-02 AC1, AC5; AUT-03, KEY-01; 40 §6.2).
// - Token: 256 bit rastgele (`randomBytes`), base64url, 43 karakter. Veritabanına yalnız SHA-256'sı yazılır.
//   Hash, token metninin kendisinden alınır: tek yazım, tek hash (base64url'in kanonik olmayan yazımları ayrı
//   hash'e düşer ve hiçbir kayda denk gelmez).
// - OG görsel adresi token içermez: `/og/invites/{inviteId}.{sig}.png`. `sig` veritabanında üretilir ve denetlenir
//   (denetim D-02; 0031 `trips.invite_card_sig`): davet kimliğine ve plan sürümüne bağlıdır, plan adı değişince
//   adres de değişir. İmzayı yalnız token'ı bilen üretebilir (token özetiyle).
import { createHash, randomBytes } from 'node:crypto';

/** Yol parametresi biçimi (43-openapi InviteToken). Üretilen token 43 karakterdir. */
export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
const TOKEN_BYTES = 32;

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

/** Davet kartı görseli: imza veritabanından (`trips.invite_card_sig`). */
export function inviteOgUrl(publicOrigin: string, inviteId: string, sig: string): string {
  return `${publicOrigin}/og/invites/${inviteId}.${sig}.png`;
}
