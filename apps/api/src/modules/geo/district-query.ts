// İç dosya: GET /v1/districts sorgu parametreleri (43-openapi searchDistricts; INP-01, PRS).
// Arama metni NFC'ye çevrilir, kenar ve fazla iç boşluklar atılır; denetim ve yön karakterleri reddedilir.
// Ham metin hata gövdesine yansıtılmaz (LOG-02).
import type { FieldError } from '../../platform/problem.js';
import { searchText } from '../../platform/search-text.js';

export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

export interface DistrictSearch {
  q: string;
  limit: number;
}

function err(name: string, code: string, detail: string): FieldError {
  return { pointer: `#/query/${name}`, code, detail };
}

export function parseDistrictSearch(query: Record<string, unknown>): { search: DistrictSearch; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const text = searchText(query.q);
  const q = text.ok ? text.value : '';
  if (!text.ok) errors.push(err('q', text.code, text.detail));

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
