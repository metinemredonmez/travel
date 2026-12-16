// Harcama bölüşümü (LED-01 AC2, AC3, AC6). Saf fonksiyon: aynı girdi her zaman aynı payları verir.
// - Eşit: taban pay ⌊tutar / n⌋. Paylı: taban pay ⌊tutar × pay / Σpay⌋. Tutar: her üyeye verilen kuruş; toplam tutara
//   eşit değilse `shares_sum_mismatch`.
// - Kalan kuruşlar (tutar − Σ taban, her zaman < n) bölüşümdeki üyelere üye kimliği artan sırasıyla birer kuruş
//   dağıtılır. Paylar da üye kimliği sırasıyla döner.
// - Bölüşüm tipine ait olmayan alan (eşitte pay ya da tutar, paylıda tutar, tutarda pay) reddedilir: istemcinin
//   gönderdiği değerin sessizce yok sayılması yanıltıcı olur.
// Tutar ≤ 10⁸ kuruş ve pay ≤ 100 olduğundan çarpım 2⁵³'ün çok altında; kayan nokta hatası yok.
import type { SplitType } from '../../platform/database.js';
import type { FieldError } from '../../platform/problem.js';

export interface ShareInput {
  memberId: string;
  weight?: number;
  amountKurus?: number;
}

export interface Share {
  memberId: string;
  weight: number | null;
  amountKurus: number;
}

export type SplitResult = { ok: true; shares: Share[] } | { ok: false; errors: FieldError[] };

const byMember = (a: { memberId: string }, b: { memberId: string }): number =>
  a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0;

function field(i: number, name: string, code: string, detail: string): FieldError {
  return { pointer: `/shares/${i}/${name}`, code, detail };
}

export function splitShares(amountKurus: number, type: SplitType, inputs: readonly ShareInput[]): SplitResult {
  const errors: FieldError[] = [];
  const seen = new Set<string>();
  inputs.forEach((s, i) => {
    if (seen.has(s.memberId)) errors.push(field(i, 'memberId', 'invariant', 'Aynı üye bölüşümde iki kez yer alamaz.'));
    seen.add(s.memberId);
    if (type === 'shares' && s.weight === undefined) errors.push(field(i, 'weight', 'required', 'Paylı bölüşümde her üyenin payı zorunludur.'));
    if (type !== 'shares' && s.weight !== undefined) errors.push(field(i, 'weight', 'invariant', 'Pay yalnız paylı bölüşümde verilir.'));
    if (type === 'exact' && s.amountKurus === undefined) {
      errors.push(field(i, 'amountKurus', 'required', 'Tutar bazlı bölüşümde her üyenin tutarı zorunludur.'));
    }
    if (type !== 'exact' && s.amountKurus !== undefined) {
      errors.push(field(i, 'amountKurus', 'invariant', 'Üye tutarı yalnız tutar bazlı bölüşümde verilir.'));
    }
  });
  if (errors.length > 0) return { ok: false, errors };

  const ordered = [...inputs].sort(byMember);
  if (type === 'exact') {
    const sum = ordered.reduce((n, s) => n + (s.amountKurus ?? 0), 0);
    if (sum !== amountKurus) {
      return {
        ok: false,
        errors: [{ pointer: '/shares', code: 'shares_sum_mismatch', detail: 'Üye tutarlarının toplamı harcama tutarına eşit olmalıdır.' }],
      };
    }
    return { ok: true, shares: ordered.map((s) => ({ memberId: s.memberId, weight: null, amountKurus: s.amountKurus ?? 0 })) };
  }
  const weights = ordered.map((s) => (type === 'shares' ? (s.weight ?? 0) : 1));
  const total = weights.reduce((n, w) => n + w, 0);
  const base = weights.map((w) => Math.floor((amountKurus * w) / total));
  let remainder = amountKurus - base.reduce((n, b) => n + b, 0);
  const shares = ordered.map((s, i) => {
    const extra = remainder > 0 ? 1 : 0;
    remainder -= extra;
    return { memberId: s.memberId, weight: type === 'shares' ? (s.weight ?? null) : null, amountKurus: (base[i] ?? 0) + extra };
  });
  return { ok: true, shares };
}
