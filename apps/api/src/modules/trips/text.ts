// Plan adı, açıklama ve gerekçe metinleri (GRP-01 AC2; PRS-01, WEB-01). Metin düz metin olarak saklanır ve
// istemcide düz metin olarak çizilir; HTML çalıştırılmaz. Sunucu NFC'ye getirir ve baş/son boşluğu kırpar.
// Denetim karakterleri (satır sonu ve sekme dışında) ve görünmeyen yön değiştiriciler reddedilir: yön
// değiştirici, bildirim ve paylaşım kartında metni ters göstererek yanıltmak için kullanılabilir.
import type { FieldError } from '../../platform/problem.js';

// eslint-disable-next-line no-control-regex -- amaç tam olarak denetim karakterlerini yakalamak
const DISALLOWED = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u;
// eslint-disable-next-line no-control-regex -- tek satırlık alanlarda satır sonu ve sekme de yok
const LINE_BREAKS = /[\u0009\u000A\u000D\u2028\u2029]/u;

export type TextResult = { ok: true; value: string | null } | { ok: false; error: FieldError };

export interface TextRule {
  pointer: string;
  label: string;
  min: number;
  max: number;
  multiline: boolean;
}

export const TITLE: TextRule = { pointer: '/title', label: 'Plan adı', min: 3, max: 80, multiline: false };
export const DESCRIPTION: TextRule = { pointer: '/description', label: 'Açıklama', min: 0, max: 1000, multiline: true };
export const REASON: TextRule = { pointer: '/reason', label: 'Gerekçe', min: 1, max: 280, multiline: true };

/** Boş metin (kırpıldıktan sonra) `null` döner; zorunlu alanda `min` kuralı yakalar. */
export function normalizeText(raw: string | null | undefined, rule: TextRule): TextResult {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const text = raw.replace(/\r\n?/g, '\n').normalize('NFC').trim();
  const length = [...text].length;
  if (DISALLOWED.test(text) || (!rule.multiline && LINE_BREAKS.test(text))) {
    return { ok: false, error: { pointer: rule.pointer, code: 'format', detail: `${rule.label} denetim ya da yön karakteri içeremez.` } };
  }
  if (length < rule.min) {
    return { ok: false, error: { pointer: rule.pointer, code: 'min_length', detail: `${rule.label} en az ${rule.min} karakter olmalıdır.` } };
  }
  if (length > rule.max) {
    const max = rule.max.toLocaleString('tr-TR');
    return { ok: false, error: { pointer: rule.pointer, code: 'max_length', detail: `${rule.label} en çok ${max} karakter olabilir.` } };
  }
  return { ok: true, value: length === 0 ? null : text };
}
