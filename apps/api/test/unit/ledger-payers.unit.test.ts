// Ödeyenler (LED-06): saf kurallar. Veritabanı kısıtı aynı kuralı ayrıca denetler (migrations.int.test.ts, 0083).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type PayerInput, type PayerResult, resolvePayers } from '../../src/modules/ledger/payers.js';

const [A, B, C] = ['018f0000-0000-7000-8000-00000000000a', '018f0000-0000-7000-8000-00000000000b', '018f0000-0000-7000-8000-00000000000c'] as const;
const p = (memberId: string, amountKurus: number) => ({ memberId, amountKurus });
const errors = (r: PayerResult) => (r.ok ? [] : r.errors.map((e) => `${e.pointer} ${e.code}`));

test('ekleme: tek ödeyen tamamını öder; ödeyenler sıralanır (çok ödeyen önce, eşitlikte küçük kimlik)', () => {
  assert.deepEqual(resolvePayers(900, { payerMemberId: A }, null), { ok: true, payers: [p(A, 900)] });
  assert.deepEqual(resolvePayers(900, { payers: [p(C, 200), p(B, 500), p(A, 200)] }, null), { ok: true, payers: [p(B, 500), p(A, 200), p(C, 200)] });
});

test('ekleme: ödeyen yok, iki biçim birlikte, toplam tutmuyor, aynı üye iki kez', () => {
  const cases: [PayerInput, string[]][] = [
    [{}, ['/payerMemberId required']],
    [{ payerMemberId: A, payers: [p(A, 900)] }, ['/payers invariant']],
    [{ payers: [p(A, 400), p(B, 499)] }, ['/payers payers_sum_mismatch']],
    [{ payers: [p(A, 450), p(A, 450)] }, ['/payers/1/memberId invariant']],
  ];
  for (const [input, want] of cases) assert.deepEqual(errors(resolvePayers(900, input, null)), want);
});

test('düzenleme: tek ödeyende tutar değişince ödenen de değişir; çok ödeyende yeni dağılım istenir', () => {
  assert.deepEqual(resolvePayers(1200, {}, [p(A, 900)]), { ok: true, payers: [p(A, 1200)] });
  assert.deepEqual(resolvePayers(900, {}, [p(A, 600), p(B, 300)]), { ok: true, payers: [p(A, 600), p(B, 300)] });
  assert.deepEqual(errors(resolvePayers(1200, {}, [p(A, 600), p(B, 300)])), ['/payers payers_sum_mismatch']);
  assert.deepEqual(resolvePayers(1200, { payerMemberId: B }, [p(A, 600), p(B, 300)]), { ok: true, payers: [p(B, 1200)] });
});
