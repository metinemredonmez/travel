// OSM PBF okuyucusu: testin kendi yazdığı en küçük dosyayla (bir düğüm grubu, bir yol, bir ilişki).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { readPbf, type Relation, type Tags, type Way } from '../src/pbf.ts';

const varint = (n: number): Buffer => { const out: number[] = []; do { const low = n % 128; n = Math.floor(n / 128); out.push(n > 0 ? low + 128 : low); } while (n > 0); return Buffer.from(out); };
const zigzag = (n: number): number => (n < 0 ? -2 * n - 1 : 2 * n);
const num = (field: number, n: number): Buffer => Buffer.concat([varint(field * 8), varint(n)]);
const bytes = (field: number, b: Buffer): Buffer => Buffer.concat([varint(field * 8 + 2), varint(b.length), b]);
const list = (field: number, items: number[], signed = false): Buffer => bytes(field, Buffer.concat(items.map((n) => varint(signed ? zigzag(n) : n))));

function file(): Buffer {
  const words = ['', 'place', 'city', 'natural', 'coastline', 'outer'];
  const strings = Buffer.concat(words.map((w) => bytes(1, Buffer.from(w))));
  // 41,0 K 29,0 D ve bir derece kuzeydoğusu; konumlar 1e-7 derece ve önceki değere göre farktır.
  const nodes = bytes(2, Buffer.concat([list(1, [100, 1], true), list(8, [410_000_000, 10_000_000], true), list(9, [290_000_000, 10_000_000], true), list(10, [1, 2, 0, 0])]));
  const way = bytes(3, Buffer.concat([num(1, 7), list(2, [3]), list(3, [4]), list(8, [100, 1, -1], true)]));
  const relation = bytes(4, Buffer.concat([num(1, 9), list(2, [1]), list(3, [2]), list(8, [5]), list(9, [7], true), list(10, [1])]));
  const block = Buffer.concat([bytes(1, strings), bytes(2, nodes), bytes(2, way), bytes(2, relation)]);
  const part = (type: string, blob: Buffer): Buffer => {
    const head = Buffer.concat([bytes(1, Buffer.from(type)), num(3, blob.length)]), size = Buffer.alloc(4);
    size.writeUInt32BE(head.length);
    return Buffer.concat([size, head, blob]);
  };
  return Buffer.concat([part('OSMHeader', bytes(1, Buffer.from('atlanır'))), part('OSMData', Buffer.concat([num(2, block.length), bytes(3, deflateSync(block))]))]);
}

test('düğüm, yol ve ilişki okunur; farklar toplanır, etiketler çözülür', () => {
  const dir = mkdtempSync(join(tmpdir(), 'travel-pbf-'));
  try {
    const path = join(dir, 'kucuk.osm.pbf');
    writeFileSync(path, file());
    const nodes: [number, number, number, Tags | null][] = [], ways: Way[] = [], relations: Relation[] = [];
    readPbf(path, { node: (id, lat, lon, tags) => void nodes.push([id, lat, lon, tags]), way: (w) => void ways.push(w), relation: (r) => void relations.push(r) });
    assert.deepEqual(nodes, [[100, 41, 29, { place: 'city' }], [101, 42, 30, null]]);
    assert.deepEqual(ways, [{ id: 7, tags: { natural: 'coastline' }, refs: [100, 101, 100] }]);
    assert.deepEqual(relations, [{ id: 9, tags: { place: 'city' }, members: [{ ref: 7, type: 1, role: 'outer' }] }]);
    writeFileSync(path, file().subarray(0, -5));
    assert.throws(() => { readPbf(path, {}); }, /yarım/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
