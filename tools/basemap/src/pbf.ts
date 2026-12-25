// OSM PBF okuyucusu: yalnız harita altlığının gereksindiği alanlar (düğüm konumu, yol ve ilişki etiketleri).
// Biçim: https://wiki.openstreetmap.org/wiki/PBF_Format (erişim 25.12.2026). Paket gerekmez; dosya güvenilir kaynaktan ve
// özeti doğrulanmış gelir (infra/local/valhalla.sh verify).
import { closeSync, openSync, readSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

class Reader {
  p = 0;
  readonly b: Buffer;
  constructor(b: Buffer) { this.b = b; }
  get more(): boolean { return this.p < this.b.length; }
  /** Kimlikler 2^53'ün altındadır; bu yüzden sayı yeterli. */
  varint(): number {
    let n = 0, scale = 1, x: number;
    do { x = this.b[this.p++]!; n += (x & 0x7f) * scale; scale *= 128; } while (x & 0x80);
    return n;
  }
  signed(): number { const n = this.varint(); return n % 2 === 0 ? n / 2 : -(n + 1) / 2; }
  bytes(): Buffer { const n = this.varint(); this.p += n; return this.b.subarray(this.p - n, this.p); }
  skip(wire: number): void {
    if (wire === 0) this.varint(); else if (wire === 2) this.bytes(); else if (wire === 1) this.p += 8; else if (wire === 5) this.p += 4; else throw new Error(`Bilinmeyen alan türü ${wire}`);
  }
}

function fields(b: Buffer, on: Record<number, ((r: Reader) => void) | undefined>): void {
  const r = new Reader(b);
  while (r.more) { const key = r.varint(), read = on[key >>> 3]; if (read) read(r); else r.skip(key & 7); }
}
function packed(b: Buffer, signed = false): number[] {
  const r = new Reader(b), out: number[] = [];
  while (r.more) out.push(signed ? r.signed() : r.varint());
  return out;
}

export type Tags = Record<string, string>;
export interface Way { id: number; tags: Tags; refs: number[] }
export interface Relation { id: number; tags: Tags; members: { ref: number; type: number; role: string }[] }
export interface Visitor {
  /** Etiketsiz düğüm de gelir; `tags` yalnız `wantsTags` ise doldurulur. */
  node?: (id: number, lat: number, lon: number, tags: Tags | null) => void;
  way?: (w: Way) => void;
  relation?: (r: Relation) => void;
}

function delta(list: number[]): number[] { let n = 0; return list.map((d) => (n += d)); }

function block(data: Buffer, v: Visitor): void {
  let strings: Buffer[] = [], granularity = 100, latOffset = 0, lonOffset = 0;
  const groups: Buffer[] = [];
  fields(data, {
    1: (r) => { strings = []; fields(r.bytes(), { 1: (s) => void strings.push(s.bytes()) }); },
    2: (r) => void groups.push(r.bytes()),
    17: (r) => { granularity = r.varint(); }, 19: (r) => { latOffset = r.varint(); }, 20: (r) => { lonOffset = r.varint(); },
  });
  const text = (i: number): string => strings[i]!.toString('utf8');
  const tagsOf = (keys: number[], vals: number[]): Tags => Object.fromEntries(keys.map((k, i) => [text(k), text(vals[i]!)]));
  const deg = (offset: number, n: number): number => (offset + granularity * n) / 1e9;
  for (const g of groups) {
    fields(g, {
      ...(v.node ? { 2: (r: Reader) => {
        let ids: number[] = [], lats: number[] = [], lons: number[] = [], kv: number[] = [];
        fields(r.bytes(), { 1: (x) => { ids = packed(x.bytes(), true); }, 8: (x) => { lats = packed(x.bytes(), true); }, 9: (x) => { lons = packed(x.bytes(), true); }, 10: (x) => { kv = packed(x.bytes()); } });
        let id = 0, lat = 0, lon = 0, k = 0;
        for (let i = 0; i < ids.length; i++) {
          id += ids[i]!; lat += lats[i]!; lon += lons[i]!;
          let tags: Tags | null = null;
          if (kv.length > 0) { while (kv[k] !== 0) { (tags ??= {})[text(kv[k]!)] = text(kv[k + 1]!); k += 2; } k++; }
          v.node!(id, deg(latOffset, lat), deg(lonOffset, lon), tags);
        }
      } } : {}),
      ...(v.way ? { 3: (r: Reader) => {
        let id = 0, keys: number[] = [], vals: number[] = [], refs: number[] = [];
        fields(r.bytes(), { 1: (x) => { id = x.varint(); }, 2: (x) => { keys = packed(x.bytes()); }, 3: (x) => { vals = packed(x.bytes()); }, 8: (x) => { refs = packed(x.bytes(), true); } });
        v.way!({ id, tags: tagsOf(keys, vals), refs: delta(refs) });
      } } : {}),
      ...(v.relation ? { 4: (r: Reader) => {
        let id = 0, keys: number[] = [], vals: number[] = [], roles: number[] = [], refs: number[] = [], types: number[] = [];
        fields(r.bytes(), { 1: (x) => { id = x.varint(); }, 2: (x) => { keys = packed(x.bytes()); }, 3: (x) => { vals = packed(x.bytes()); }, 8: (x) => { roles = packed(x.bytes()); }, 9: (x) => { refs = packed(x.bytes(), true); }, 10: (x) => { types = packed(x.bytes()); } });
        v.relation!({ id, tags: tagsOf(keys, vals), members: delta(refs).map((ref, i) => ({ ref, type: types[i]!, role: text(roles[i]!) })) });
      } } : {}),
    });
  }
}

/** Dosyayı baştan sona okur. Bellekte aynı anda tek blok durur. */
export function readPbf(path: string, v: Visitor): void {
  const fd = openSync(path, 'r');
  try {
    let at = 0;
    const take = (n: number): Buffer | null => { const b = Buffer.allocUnsafe(n), got = readSync(fd, b, 0, n, at); at += n; return got === n ? b : null; };
    for (;;) {
      const size = take(4);
      if (!size) return;
      let type = '', length = 0;
      fields(take(size.readUInt32BE(0))!, { 1: (r) => { type = r.bytes().toString('latin1'); }, 3: (r) => { length = r.varint(); } });
      const blob = take(length);
      if (!blob) throw new Error('Dosya yarım');
      if (type !== 'OSMData') continue;
      let data: Buffer | null = null;
      fields(blob, { 1: (r) => { data = r.bytes(); }, 3: (r) => { data = inflateSync(r.bytes()); } });
      if (!data) throw new Error('Sıkıştırma türü desteklenmiyor');
      block(data, v);
    }
  } finally { closeSync(fd); }
}
