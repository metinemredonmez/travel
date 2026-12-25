// Ad araması metni (INP-01, PRS): NFC'ye çevrilir, kenar ve fazla iç boşluklar atılır; denetim ve yön karakterleri
// reddedilir. Ham metin hata gövdesine yansıtılmaz (LOG-02). İlçe araması ve tesis listesi ortak kullanır.
export const Q_MIN = 2;
export const Q_MAX = 60;
// eslint-disable-next-line no-control-regex -- amaç tam olarak denetim karakterlerini yakalamak
const DISALLOWED = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u;

export type SearchText = { ok: true; value: string } | { ok: false; code: string; detail: string };

export function searchText(raw: unknown): SearchText {
  if (typeof raw !== 'string') return { ok: false, code: 'required', detail: 'Arama metni zorunludur.' };
  if (DISALLOWED.test(raw)) return { ok: false, code: 'format', detail: 'Arama metni denetim ya da yön karakteri içeremez.' };
  const value = raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
  const length = [...value].length;
  if (length < Q_MIN) return { ok: false, code: 'min_length', detail: 'Arama metni en az 2 karakter olmalıdır.' };
  if (length > Q_MAX) return { ok: false, code: 'max_length', detail: 'Arama metni en fazla 60 karakter olabilir.' };
  return { ok: true, value };
}

/** LIKE desenindeki özel karakterleri kaçırır: `%`, `_` ve kaçış karakterinin kendisi joker sayılmaz. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
