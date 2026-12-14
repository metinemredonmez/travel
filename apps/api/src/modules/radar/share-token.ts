// Plan paylaşım token'ı (PLC-06 AC1; 41 §13.1; TOK, KEY-01). Saf; veritabanı ve HTTP bilmez.
// - 256 bit rastgele (`randomBytes`), base64url, 43 karakter. Veritabanına yalnız SHA-256'sı yazılır; hash token
//   metninin kendisinden alınır (davet token'ıyla aynı kural: tek yazım, tek hash).
// - Link sabit origin + `/p/{token}` (istekteki Host kullanılmaz; MAIL-01 ile aynı gerekçe). Token kişisel veri
//   taşımaz: arayan kimliği, plan ya da arama kimliğiyle bağı yoktur.
import { createHash, randomBytes } from 'node:crypto';

/** 43-openapi ShareToken. */
export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const TOKEN_BYTES = 32;

export interface IssuedShareToken {
  token: string;
  hash: Buffer;
}

export function issueShareToken(): IssuedShareToken {
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  return { token, hash: hashShareToken(token) };
}

export function hashShareToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

export function shareUrl(publicOrigin: string, token: string): string {
  return `${publicOrigin}/p/${token}`;
}
