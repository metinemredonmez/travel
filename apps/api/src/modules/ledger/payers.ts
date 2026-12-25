// Harcamayı ödeyenler (LED-06). Saf fonksiyonlar: aynı girdi her zaman aynı sonucu verir.
// - İstemci ya tek ödeyen (`payerMemberId`; tutarın tamamını öder) ya da ödeyenler ve tutarları (`payers`) verir; ikisi
//   birlikte ya da hiçbiri 422. Tutarların toplamı harcama tutarına eşit olmalıdır; aynı üye iki kez yer alamaz.
// - Sıra: çok ödeyen önce, eşitlikte küçük üye kimliği. İlk sıradaki `payerMemberId`dir (veritabanı da denetler, 0083).
import type { FieldError } from '../../platform/problem.js';

export interface Payer {
  memberId: string;
  amountKurus: number;
}

export interface PayerInput {
  payerMemberId?: string;
  payers?: readonly Payer[];
}

export type PayerResult = { ok: true; payers: Payer[] } | { ok: false; errors: FieldError[] };

const mostFirst = (a: Payer, b: Payer): number =>
  b.amountKurus - a.amountKurus || (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0);

export function sortPayers(payers: readonly Payer[]): Payer[] {
  return payers.map((p) => ({ memberId: p.memberId, amountKurus: p.amountKurus })).sort(mostFirst);
}

/** `current`: düzenlenen harcamanın ödeyenleri; eklemede null. */
export function resolvePayers(amountKurus: number, input: PayerInput, current: readonly Payer[] | null): PayerResult {
  if (input.payers !== undefined && input.payerMemberId !== undefined) {
    return fail('/payers', 'invariant', 'Ya tek ödeyen ya da ödeyenler ve tutarları verilir; ikisi birlikte olmaz.');
  }
  if (input.payerMemberId !== undefined) return { ok: true, payers: [{ memberId: input.payerMemberId, amountKurus }] };
  if (input.payers === undefined) {
    if (current === null) return fail('/payerMemberId', 'required', 'Ödeyen seçin.');
    // Tek ödeyen tutar değişince de tamamını öder; birden fazla ödeyende yeni dağılımı kişi verir.
    const [only] = current;
    if (current.length === 1 && only !== undefined) return { ok: true, payers: [{ memberId: only.memberId, amountKurus }] };
  }
  const payers = input.payers ?? current ?? [];
  const errors: FieldError[] = [];
  const seen = new Set<string>();
  payers.forEach((p, i) => {
    if (seen.has(p.memberId)) errors.push({ pointer: `/payers/${i}/memberId`, code: 'invariant', detail: 'Aynı üye ödeyenlerde iki kez yer alamaz.' });
    seen.add(p.memberId);
  });
  if (errors.length > 0) return { ok: false, errors };
  if (payers.reduce((n, p) => n + p.amountKurus, 0) !== amountKurus) {
    return fail('/payers', 'payers_sum_mismatch', 'Ödenen tutarların toplamı harcama tutarına eşit olmalıdır.');
  }
  return { ok: true, payers: sortPayers(payers) };
}

function fail(pointer: string, code: string, detail: string): PayerResult {
  return { ok: false, errors: [{ pointer, code, detail }] };
}
