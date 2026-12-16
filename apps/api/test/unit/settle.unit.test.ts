// Hesaplaşma önerisi (LED-02 AC1, AC2; 31 §12.8): açgözlü eşleştirme, en çok N−1 transfer, kuruş hassasiyeti. Saf fonksiyon.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Net, suggestTransfers } from '../../src/modules/ledger/settle.js';

const id = (n: number) => `01938a2f-1111-7aaa-8bbb-${String(n).padStart(12, '0')}`;

test('31 §12.8 örneği: 11 üye, 10 transfer (T01–T10) birebir; transferlerden sonra herkes sıfır', () => {
  // Net durumlar kuruş (31 §12.7 matrisi); kimlik sırası m01 < m02 < … < m14.
  const nets: Net[] = [
    [1, 90668], [2, 1819204], [3, -435332], [4, -153331], [5, 252169], [6, -441829], [7, -405329], [10, 73271], [11, 68581],
    [12, -356743], [14, -511329],
  ].map(([m, v]) => ({ memberId: id(m as number), netKurus: v as number }));
  const out = suggestTransfers(nets);
  assert.deepEqual(
    out.map((t) => [t.fromMemberId.slice(-2), t.toMemberId.slice(-2), t.amountKurus]),
    [
      ['14', '02', 511329],
      ['06', '02', 441829],
      ['03', '02', 435332],
      ['07', '02', 405329],
      ['12', '05', 252169],
      ['04', '01', 90668],
      ['12', '10', 73271],
      ['04', '11', 62663],
      ['12', '02', 25385],
      ['12', '11', 5918],
    ],
  );
  const left = new Map(nets.map((n) => [n.memberId, n.netKurus]));
  for (const t of out) {
    left.set(t.fromMemberId, (left.get(t.fromMemberId) ?? 0) + t.amountKurus);
    left.set(t.toMemberId, (left.get(t.toMemberId) ?? 0) - t.amountKurus);
  }
  assert.ok([...left.values()].every((v) => v === 0));
});

test('kurallar: eşitlikte küçük üye kimliği; sıfır netli üye transfere girmez; boş defter; Σ net ≠ 0 hata', () => {
  assert.deepEqual(suggestTransfers([]), []);
  assert.deepEqual(suggestTransfers([{ memberId: id(1), netKurus: 0 }]), []);
  // İki eşit borçlu ve iki eşit alacaklı: küçük kimlikler önce eşleşir.
  const tie = suggestTransfers([
    { memberId: id(4), netKurus: -100 },
    { memberId: id(3), netKurus: -100 },
    { memberId: id(2), netKurus: 100 },
    { memberId: id(1), netKurus: 100 },
    { memberId: id(5), netKurus: 0 },
  ]);
  assert.deepEqual(tie.map((t) => [t.fromMemberId.slice(-1), t.toMemberId.slice(-1), t.amountKurus]), [['3', '1', 100], ['4', '2', 100]]);
  assert.throws(() => suggestTransfers([{ memberId: id(1), netKurus: 1 }]), /sıfır değil/);
});

test('özellik: rastgele net durumlarda en çok N−1 transfer, pozitif tutar, borçludan alacaklıya, herkes sıfırlanır', () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let round = 0; round < 300; round++) {
    const n = 2 + Math.floor(rand() * 29);
    const values = Array.from({ length: n - 1 }, () => Math.floor(rand() * 2_000_001) - 1_000_000);
    values.push(-values.reduce((a, b) => a + b, 0));
    const nets = values.map((v, i) => ({ memberId: id(i + 1), netKurus: v }));
    const out = suggestTransfers(nets);
    const active = nets.filter((x) => x.netKurus !== 0).length;
    assert.ok(out.length <= Math.max(0, active - 1), `${out.length} > ${active - 1}`);
    const left = new Map(nets.map((x) => [x.memberId, x.netKurus]));
    for (const t of out) {
      assert.ok(t.amountKurus > 0 && Number.isInteger(t.amountKurus));
      assert.ok((nets.find((x) => x.memberId === t.fromMemberId)?.netKurus ?? 0) < 0, 'borçludan');
      assert.ok((nets.find((x) => x.memberId === t.toMemberId)?.netKurus ?? 0) > 0, 'alacaklıya');
      left.set(t.fromMemberId, (left.get(t.fromMemberId) ?? 0) + t.amountKurus);
      left.set(t.toMemberId, (left.get(t.toMemberId) ?? 0) - t.amountKurus);
    }
    assert.ok([...left.values()].every((v) => v === 0), `tur ${round}`);
  }
});
