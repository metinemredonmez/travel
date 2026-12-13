// İç dosya: GET /v1/districts sorgu parametreleri (43-openapi searchDistricts; INP-01, PRS).
// Arama metni NFC'ye çevrilir, kenar ve fazla iç boşluklar atılır; denetim ve yön karakterleri reddedilir.
// Ham metin hata gövdesine yansıtılmaz (LOG-02).
import type { FieldError } from '../../platform/problem.js';

export const Q_MIN = 2;
export const Q_MAX = 60;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;
// eslint-disable-next-line no-control-regex -- amaç tam olarak denetim karakterlerini yakalamak
const DISALLOWED = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u;

export interface DistrictSearch {
  q: string;
  limit: number;
}

function err(name: string, code: string, detail: string): FieldError {
  return { pointer: `#/query/${name}`, code, detail };
}

export function parseDistrictSearch(query: Record<string, unknown>): { search: DistrictSearch; errors: FieldError[] } {
  const errors: FieldError[] = [];
  let q = '';
  const raw = typeof query.q === 'string' ? query.q : undefined;
  if (raw === undefined) {
    errors.push(err('q', 'required', 'Arama metni zorunludur.'));
  } else if (DISALLOWED.test(raw)) {
    errors.push(err('q', 'format', 'Arama metni denetim ya da yön karakteri içeremez.'));
  } else {
    q = raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
    const length = [...q].length;
    if (length < Q_MIN) errors.push(err('q', 'min_length', 'Arama metni en az 2 karakter olmalıdır.'));
    else if (length > Q_MAX) errors.push(err('q', 'max_length', 'Arama metni en fazla 60 karakter olabilir.'));
  }

  let limit = DEFAULT_LIMIT;
  const rawLimit = typeof query.limit === 'string' ? query.limit : undefined;
  if (rawLimit !== undefined) {
    if (!/^[0-9]{1,4}$/.test(rawLimit)) errors.push(err('limit', 'type', 'Sonuç sayısı tam sayı olmalıdır.'));
    else {
      limit = Number(rawLimit);
      if (limit < 1) errors.push(err('limit', 'min', 'Sonuç sayısı en az 1 olabilir.'));
      else if (limit > MAX_LIMIT) errors.push(err('limit', 'max', 'Sonuç sayısı en fazla 100 olabilir.'));
    }
  }
  return { search: { q, limit }, errors };
}

/** LIKE desenindeki özel karakterleri kaçırır: `%`, `_` ve kaçış karakterinin kendisi joker sayılmaz. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
