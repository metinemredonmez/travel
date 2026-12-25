// Altlık geometrisi: elle hesaplanabilen küçük şekillerle.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAP_SIZE } from '../../../apps/web/lib/map.ts';
import { area, chain, clipLines, type Line, pathOf, seaPath, simplify } from '../src/geometry.ts';

const { w: W, h: H } = MAP_SIZE;

test('parçalar uç uca eklenir; ters çizilen çevrilir, kapalı halka kapalı kalır', () => {
  assert.deepEqual(chain([[3, 4], [1, 2], [2, 3]]), [[1, 2, 3, 4]]);
  const mixed = chain([[1, 2], [3, 2], [3, 4]])[0] ?? [];
  assert.deepEqual(mixed[0] === 1 ? mixed : [...mixed].reverse(), [1, 2, 3, 4]);
  const ring = chain([[1, 2, 3], [3, 4, 1]]);
  assert.equal(ring.length, 1);
  assert.equal(ring[0]?.[0], ring[0]?.at(-1));
  assert.equal(chain([[1, 2], [5, 6]]).length, 2);
});

test('kutunun dışında kalan bölüm kesilir', () => {
  assert.deepEqual(clipLines([[[-10, 10], [10, 10]]]), [[[0, 10], [10, 10]]]);
  assert.deepEqual(clipLines([[[-10, -10], [-5, -5]]]), []);
  assert.equal(clipLines([[[10, 10], [10, -10], [20, -10], [20, 10]]]).length, 2);
});

test('sadeleştirme düz çizginin ortasını atar, köşeyi tutar', () => {
  const l: Line = [[0, 0], [5, 0.1], [10, 0], [10, 10]];
  assert.deepEqual(simplify(l, 1), [[0, 0], [10, 0], [10, 10]]);
  assert.equal(simplify(l, 0.01).length, 4);
});

test('yol göreli ve tam sayıdır; yuvarlanınca kaybolan parça yazılmaz', () => {
  assert.equal(pathOf([[[1, 1], [4, 1], [4, 5]]]), 'M1 1l3 0 0 4');
  assert.equal(pathOf([[[1, 1], [1.2, 1.1]]]), '');
  assert.equal(pathOf([[[0, 0], [2, 0], [2, 2]]], true), 'M0 0l2 0 0 2z');
});

/** Yolun kapladığı alan (`M x y l …` göreli; tek halka). */
function filled(path: string): number {
  return path.split('M').filter(Boolean).reduce((sum, part) => {
    const n = (part.match(/-?\d+/g) ?? []).map(Number);
    let [x = 0, y = 0] = n;
    const ring: Line = [[x, y]];
    for (let i = 2; i < n.length; i += 2) { x += n[i] ?? 0; y += n[i + 1] ?? 0; ring.push([x, y]); }
    ring.push(ring[0] ?? [0, 0]);
    return sum + Math.abs(area(ring));
  }, 0);
}

test('deniz kıyının sağındadır', () => {
  // Batıdan doğuya çizilen kıyının sağı ekranda alttır (y aşağı artar).
  // Yol tam sayıya yuvarlanır; bu yüzden binde birlik pay.
  const near = (got: number, want: number): void => { assert.ok(Math.abs(got / want - 1) < 0.001, `${got} ≠ ${want}`); };
  near(filled(seaPath([[[0, 100], [W, 100]]], 0.1)), W * (H - 100));
  near(filled(seaPath([[[W, 100], [0, 100]]], 0.1)), W * 100);
});

test('kutunun içinde kopan kıyı hatadır; deniz sessizce yanlış çizilmez', () => {
  assert.throws(() => seaPath([[[0, 100], [50, 100]]], 0.1), /kopuyor/);
});
