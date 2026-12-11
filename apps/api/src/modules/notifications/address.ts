// Adres özeti (41 §3.10, §13.1): bastırma listesi ve tekilleştirme ham adres yerine HMAC ile çalışır.
// Anahtar kimlik modülünün pepper'ından ayrıdır (EMAIL_ADDRESS_HMAC_KEY).
import { createHmac } from 'node:crypto';

/** `email` normalize edilmiş olmalı (identity/email.ts normalizeEmail). */
export function addressHmac(key: string, email: string): Buffer {
  return createHmac('sha256', key).update(`email-address:v1|${email}`, 'utf8').digest();
}

/** Şifreli gizli yükün bağlamı: satır kimliği ve şablon. Başka satıra kopyalanan şifreli metin açılmaz. */
export function secretAad(id: string, templateCode: string): string {
  return `notifications.email_outbox|${id}|${templateCode}`;
}

/** Gizli yük için KEK türetme amacı (envelope.ts). */
export const SECRET_PURPOSE = 'notifications.email_outbox.secret';
