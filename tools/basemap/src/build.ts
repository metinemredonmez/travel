// Harita altlığını üretir: node src/build.ts <turkey.osm.pbf> <çıktı.json>
// Üç okuma: ilişkiler (il sınırı, göl) → yollar (kıyı, ana yol, göl kenarı) → düğümler (konum, şehir adı).
// Çıktı OpenStreetMap'ten türetilmiştir ve ODbL 1.0 ile dağıtılır; atıf dosyanın içinde ve haritanın köşesindedir.
import { writeFileSync } from 'node:fs';
import { inMap, MAP_SIZE, project } from '../../../apps/web/lib/map.ts';
import { area, chain, clipLines, type Line, pathOf, seaPath, simplify } from './geometry.ts';
import { readPbf, type Relation } from './pbf.ts';

const [pbf, out] = process.argv.slice(2);
if (!pbf || !out) { console.error('Kullanım: node src/build.ts <turkey.osm.pbf> <çıktı.json>'); process.exit(1); }

/** Birim kareden km²'ye (yaklaşık, 41° enleminde). */
const KM2 = 0.0025;
const MIN_LAKE_KM2 = 3;
const ROADS: Record<string, 'motorway' | 'trunk' | 'primary'> = { motorway: 'motorway', trunk: 'trunk', primary: 'primary' };
const isLake = (t: Record<string, string>): boolean => t.natural === 'water' && !/^(river|canal|wastewater|stream)$/.test(t.water ?? '');

const lakes: Relation[] = [], provinces: Relation[] = [], member = new Set<number>();
readPbf(pbf, { relation: (r) => {
  const province = r.tags.boundary === 'administrative' && r.tags.admin_level === '4' && /^TR-/.test(r.tags['ISO3166-2'] ?? '');
  if (!province && !isLake(r.tags)) return;
  (province ? provinces : lakes).push(r);
  for (const m of r.members) if (m.type === 1) member.add(m.ref);
} });

const refs = new Map<number, number[]>(), use: Record<'coast' | 'lake' | 'motorway' | 'trunk' | 'primary', number[]> = { coast: [], lake: [], motorway: [], trunk: [], primary: [] };
readPbf(pbf, { way: (w) => {
  const kind = w.tags.natural === 'coastline' ? 'coast' : isLake(w.tags) && w.refs[0] === w.refs.at(-1) ? 'lake' : ROADS[w.tags.highway ?? ''];
  if (kind) use[kind].push(w.id);
  if (kind || member.has(w.id)) refs.set(w.id, w.refs);
} });

const wanted = new Set([...refs.values()].flat()), at = new Map<number, [number, number]>();
const cities: { n: string; x: number; y: number; k: 1 | 2; people: number }[] = [];
readPbf(pbf, { node: (id, lat, lon, tags) => {
  const place = tags?.place, people = Number(tags?.population ?? 0) || 0, big = place === 'city' || (place === 'town' && people >= 30_000);
  if (!wanted.has(id) && !big) return;
  const p = project({ lat, lon });
  if (wanted.has(id)) at.set(id, [p.x, p.y]);
  if (big && tags?.name && inMap({ lat, lon })) cities.push({ n: tags['name:tr'] ?? tags.name, x: Math.round(p.x), y: Math.round(p.y), k: place === 'city' ? 1 : 2, people });
} });

// Uçlar düğüm kimliğiyle birleşir; konumu dosyada olmayan (sınır dışı) düğümde çizgi kesilir.
const lines = (ids: number[]): Line[] => chain(ids.flatMap((id) => { const r = refs.get(id); return r ? [r] : []; })).flatMap((nodes) => {
  const parts: Line[] = [[]];
  for (const n of nodes) { const p = at.get(n); if (p) parts.at(-1)!.push(p); else parts.push([]); }
  return parts.filter((x) => x.length > 1);
});
const clipped = (ids: number[], tolerance: number): Line[] => clipLines(lines(ids)).map((l) => simplify(l, tolerance));

const rings = [...use.lake.flatMap((id) => lines([id])), ...lakes.flatMap((r) => lines(r.members.filter((m) => m.type === 1).map((m) => m.ref)))]
  .filter((l) => l[0]![0] === l.at(-1)![0] && l[0]![1] === l.at(-1)![1] && Math.abs(area(l)) * KM2 >= MIN_LAKE_KM2 && l.some(([x, y]) => x > 0 && y > 0 && x < MAP_SIZE.w && y < MAP_SIZE.h));
const borders = new Set(provinces.flatMap((r) => r.members.filter((m) => m.type === 1 && m.role !== 'inner').map((m) => m.ref)));
for (const id of use.coast) borders.delete(id);

const map = {
  source: '© OpenStreetMap katkıcıları (ODbL 1.0), openstreetmap.org/copyright',
  sea: seaPath(clipLines(lines(use.coast)), 2),
  lakes: pathOf(rings.map((l) => simplify(l, 2)), true),
  provinces: pathOf(clipped([...borders], 4)),
  motorway: pathOf(clipped(use.motorway, 2.5)),
  trunk: pathOf(clipped(use.trunk, 2.5)),
  primary: pathOf(clipped(use.primary, 2.5)),
  // Sıra önem sırasıdır: adlar çakışınca ekranda önce gelen kalır.
  cities: cities.sort((a, b) => a.k - b.k || b.people - a.people || a.n.localeCompare(b.n, 'tr')).map(({ n, x, y, k }) => ({ n, x, y, k })),
};
writeFileSync(out, JSON.stringify(map));
for (const [k, v] of Object.entries(map)) console.log(k, typeof v === 'string' ? `${v.length} karakter` : `${v.length} ad`);
