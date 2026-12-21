// E-posta adresi yardımcıları (PRS-01, ACC-01 AC3; 41 §3.10, §13.1). Tek kaynak: identity ve notifications modülleri
// buradan yeniden dışa aktarır; admin süreci (backoffice) alan modüllerinin giriş noktasını yüklemeden aynı kuralları
// kullanır (40 §8.7: admin süreci istemci modüllerinin denetleyicilerini yüklemez).
import { createHmac } from 'node:crypto';

// Normalizasyon: Unicode NFKC + küçük harf, tek kural. NFKC tam genişlikli ve uyumluluk karakterlerini ASCII karşılığına
// indirir; böylece aynı adresin farklı yazımları tek hesaba gider. Kapalı betada yalnız ASCII adres kabul edilir:
// veritabanının lower() sonucu ile JavaScript'in küçük harf dönüşümü ASCII dışında ayrışabilir (Açık soru: SMTPUTF8
// adresleri).
const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function normalizeEmail(raw: string): string | undefined {
  const value = raw.normalize('NFKC').toLowerCase();
  if (value.length < 3 || value.length > 254) return undefined;
  const at = value.indexOf('@');
  if (at <= 0 || at !== value.lastIndexOf('@')) return undefined;
  const local = value.slice(0, at);
  const labels = value.slice(at + 1).split('.');
  if (local.length > 64 || !LOCAL.test(local)) return undefined;
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return undefined;
  if (!/^[a-z]{2,63}$/.test(labels.at(-1) ?? '')) return undefined;
  return value;
}

// Adres özeti: bastırma listesi ve tekilleştirme ham adres yerine HMAC ile çalışır. Anahtar kimlik modülünün
// pepper'ından ayrıdır (EMAIL_ADDRESS_HMAC_KEY).

/** `email` normalize edilmiş olmalı (`normalizeEmail`). */
export function addressHmac(key: string, email: string): Buffer {
  return createHmac('sha256', key).update(`email-address:v1|${email}`, 'utf8').digest();
}

/** Şifreli gizli yükün bağlamı: satır kimliği ve şablon. Başka satıra kopyalanan şifreli metin açılmaz. */
export function secretAad(id: string, templateCode: string): string {
  return `notifications.email_outbox|${id}|${templateCode}`;
}

/** Gizli yük için KEK türetme amacı (envelope.ts). */
export const SECRET_PURPOSE = 'notifications.email_outbox.secret';
