// Düz metin alanları (PRS-01, WEB-01). Metin düz metin olarak saklanır ve istemcide düz metin olarak çizilir; HTML
// çalıştırılmaz. Sunucu NFC'ye getirir ve baş/son boşluğu kırpar. Denetim karakterleri (satır sonu ve sekme dışında) ve
// görünmeyen yön değiştiriciler reddedilir: yön değiştirici, bildirim ve paylaşım kartında metni ters göstererek
// yanıltmak için kullanılabilir. Plan metinleri (trips) ve profil adı (identity) aynı kuralı kullanır.
import type { FieldError } from './problem.js';

// eslint-disable-next-line no-control-regex -- amaç tam olarak denetim karakterlerini yakalamak
const DISALLOWED = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u;
// eslint-disable-next-line no-control-regex -- tek satırlık alanlarda satır sonu ve sekme de yok
const LINE_BREAKS = /[\u0009\u000A\u000D\u2028\u2029]/u;

/** Yer kaplayan ama görünmeyen karakterler (biçim karakterleri, dolgu harfleri, boş Braille). Emoji birleştiricisi metinde kalır. */
const INVISIBLE = /[\p{Cf}\u115F\u1160\u2800\u3164\uFFA0]/gu;

export type TextResult = { ok: true; value: string | null } | { ok: false; error: FieldError };

export interface TextRule {
  pointer: string;
  label: string;
  min: number;
  max: number;
  multiline: boolean;
}

/** Boş metin (kırpıldıktan sonra) `null` döner; zorunlu alanda `min` kuralı yakalar. */
export function normalizeText(raw: string | null | undefined, rule: TextRule): TextResult {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const text = raw.replace(/\r\n?/g, '\n').normalize('NFC').trim();
  // Alt sınır görünen karakter sayar: sıfır genişlikli boşlukla doldurulan metin boş metindir.
  const length = [...text].length;
  const visible = [...text.replace(INVISIBLE, '').trim()].length;
  if (DISALLOWED.test(text) || (!rule.multiline && LINE_BREAKS.test(text))) {
    return { ok: false, error: { pointer: rule.pointer, code: 'format', detail: `${rule.label} denetim ya da yön karakteri içeremez.` } };
  }
  if (visible < rule.min) {
    return { ok: false, error: { pointer: rule.pointer, code: 'min_length', detail: `${rule.label} en az ${rule.min} karakter olmalıdır.` } };
  }
  if (length > rule.max) {
    const max = rule.max.toLocaleString('tr-TR');
    return { ok: false, error: { pointer: rule.pointer, code: 'max_length', detail: `${rule.label} en çok ${max} karakter olabilir.` } };
  }
  return { ok: true, value: visible === 0 ? null : text };
}

/** `YYYY-MM-DD` ve takvimde olan bir gün (30 Şubat değil; INP-01). */
export function isDay(v: string): boolean {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null;
  return at !== null && !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === v;
}

/** Belge no karşılaştırma biçimi: Türkçe büyük harf ASCII'ye, boşluk ve ayraçlar tek tireye. */
export function normalizeLicenseNumber(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[ıİ]/g, 'I')
    .toUpperCase()
    .replace(/[ÇĞÖŞÜ]/g, (c) => ({ Ç: 'C', Ğ: 'G', Ö: 'O', Ş: 'S', Ü: 'U' })[c] ?? c)
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
