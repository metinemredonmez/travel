// Harcama bölüşümü (LED-01 AC2, AC3, AC6): eşit, paylı ve tutar bazlı; kuruş kalanı üye kimliği sırasıyla. Saf fonksiyon.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ShareInput, splitShares } from '../../src/modules/ledger/split.js';

const A = '01938a2f-1111-7aaa-8bbb-000000000001';
const B = '01938a2f-1111-7aaa-8bbb-000000000002';
const C = '01938a2f-1111-7aaa-8bbb-000000000003';

function ok(amount: number, type: 'equal' | 'shares' | 'exact', inputs: ShareInput[]): [string, number | null, number][] {
  const r = splitShares(amount, type, inputs);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.shares.reduce((n, s) => n + s.amountKurus, 0), amount, 'toplam tutara eşit');
  return r.shares.map((s) => [s.memberId, s.weight, s.amountKurus]);
}

test('eşit bölüşüm (AC2, AC3): taban ⌊tutar/n⌋, kalan kuruş üye kimliği artan sırasıyla birer; girdi sırası sonucu değiştirmez', () => {
  assert.deepEqual(ok(1200000, 'equal', [{ memberId: A }, { memberId: B }, { memberId: C }]), [[A, null, 400000], [B, null, 400000], [C, null, 400000]]);
  assert.deepEqual(ok(100, 'equal', [{ memberId: C }, { memberId: A }, { memberId: B }]), [[A, null, 34], [B, null, 33], [C, null, 33]]);
  assert.deepEqual(ok(101, 'equal', [{ memberId: B }, { memberId: C }, { memberId: A }]), [[A, null, 34], [B, null, 34], [C, null, 33]]);
  assert.deepEqual(ok(1, 'equal', [{ memberId: B }, { memberId: A }]), [[A, null, 1], [B, null, 0]]);
  assert.deepEqual(ok(7, 'equal', [{ memberId: A }]), [[A, null, 7]]);
  // Aynı girdi her zaman aynı sonuç (deterministik).
  const once = ok(1000003, 'equal', [{ memberId: C }, { memberId: B }, { memberId: A }]);
  assert.deepEqual(ok(1000003, 'equal', [{ memberId: A }, { memberId: C }, { memberId: B }]), once);
});

test('paylı bölüşüm (AC6): taban ⌊tutar×pay/Σpay⌋, kalan kuruş AC3 kuralıyla; pay yanıtta korunur', () => {
  assert.deepEqual(ok(400, 'shares', [{ memberId: A, weight: 2 }, { memberId: B, weight: 1 }, { memberId: C, weight: 1 }]), [
    [A, 2, 200],
    [B, 1, 100],
    [C, 1, 100],
  ]);
  // 1000 × 2/4 = 500, 1000 × 1/4 = 250; 1001: tabanlar 500, 250, 250, kalan 1 → A.
  assert.deepEqual(ok(1001, 'shares', [{ memberId: C, weight: 1 }, { memberId: B, weight: 1 }, { memberId: A, weight: 2 }]), [
    [A, 2, 501],
    [B, 1, 250],
    [C, 1, 250],
  ]);
  // 100 / (3+3+3): tabanlar 33, kalan 1 → A; en büyük tutar ve pay sınırında taşma yok.
  assert.deepEqual(ok(100, 'shares', [{ memberId: A, weight: 3 }, { memberId: B, weight: 3 }, { memberId: C, weight: 3 }]), [
    [A, 3, 34],
    [B, 3, 33],
    [C, 3, 33],
  ]);
  const big = ok(100000000, 'shares', [{ memberId: A, weight: 100 }, { memberId: B, weight: 1 }, { memberId: C, weight: 99 }]);
  assert.deepEqual(big.map(([, , v]) => v), [50000000, 500000, 49500000]);
});

test('tutar bazlı bölüşüm (AC2): toplam tutara eşit değilse shares_sum_mismatch; 0 kuruşluk pay geçerli', () => {
  assert.deepEqual(ok(500, 'exact', [{ memberId: B, amountKurus: 200 }, { memberId: A, amountKurus: 300 }]), [[A, null, 300], [B, null, 200]]);
  assert.deepEqual(ok(500, 'exact', [{ memberId: A, amountKurus: 500 }, { memberId: B, amountKurus: 0 }]), [[A, null, 500], [B, null, 0]]);
  const r = splitShares(500, 'exact', [{ memberId: A, amountKurus: 200 }, { memberId: B, amountKurus: 200 }]);
  assert.deepEqual(r, { ok: false, errors: [{ pointer: '/shares', code: 'shares_sum_mismatch', detail: 'Üye tutarlarının toplamı harcama tutarına eşit olmalıdır.' }] });
});

test('girdi kuralları: tipe ait olmayan alan, eksik pay ya da tutar ve aynı üyenin iki kez yer alması alan hatası', () => {
  const codes = (r: ReturnType<typeof splitShares>) => (r.ok ? [] : r.errors.map((e) => `${e.pointer} ${e.code}`));
  assert.deepEqual(codes(splitShares(100, 'equal', [{ memberId: A, weight: 1 }, { memberId: B, amountKurus: 5 }])), [
    '/shares/0/weight invariant',
    '/shares/1/amountKurus invariant',
  ]);
  assert.deepEqual(codes(splitShares(100, 'shares', [{ memberId: A }, { memberId: B, weight: 1, amountKurus: 1 }])), [
    '/shares/0/weight required',
    '/shares/1/amountKurus invariant',
  ]);
  assert.deepEqual(codes(splitShares(100, 'exact', [{ memberId: A }, { memberId: B, weight: 2, amountKurus: 100 }])), [
    '/shares/0/amountKurus required',
    '/shares/1/weight invariant',
  ]);
  assert.deepEqual(codes(splitShares(100, 'equal', [{ memberId: A }, { memberId: A }])), ['/shares/1/memberId invariant']);
});
