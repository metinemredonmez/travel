// Haritanın hesapları (RAD-10): izdüşüm, görünüm sınırları, yakınlaştırma, işaret toplama ve şehir adları.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { areaPath, type Basemap, clampCamera, CLOSEST, cluster, fitCamera, inMap, MAP_BOX, MAP_SIZE, placeLabels, project, toScreen, zoomCamera } from './map.ts';

const PHONE = { w: 340, h: 420 }, WIDE = { w: 900, h: 480 };
const SAPANCA = { lat: 40.69, lon: 30.27 }, IGNEADA = { lat: 41.88, lon: 27.98 }, KADIKOY = { lat: 40.99, lon: 29.03 };

test('izdüşüm: köşeler haritanın köşeleridir; kuzey yukarıda, doğu sağdadır', () => {
  assert.deepEqual(project({ lat: MAP_BOX.north, lon: MAP_BOX.west }), { x: 0, y: 0 });
  const end = project({ lat: MAP_BOX.south, lon: MAP_BOX.east });
  assert.ok(Math.abs(end.x - MAP_SIZE.w) < 1e-6 && Math.abs(end.y - MAP_SIZE.h) < 1e-6);
  const [a, b] = [project(IGNEADA), project(SAPANCA)];
  assert.ok(a.x < b.x && a.y < b.y);
  assert.ok(inMap(SAPANCA) && inMap(IGNEADA));
  assert.ok(!inMap({ lat: 36.9, lon: 30.7 }), 'Antalya bu altlığın dışında');
});

test('görünüm: bütün noktalar kenar payıyla ekrandadır; tek nokta ortadadır; harita sınırından taşmaz', () => {
  for (const size of [PHONE, WIDE]) {
    const points = [SAPANCA, IGNEADA, KADIKOY].map(project), c = fitCamera(points, size);
    for (const p of points.map((x) => toScreen(x, c, size))) assert.ok(p.x >= 30 && p.x <= size.w - 30 && p.y >= 30 && p.y <= size.h - 30, JSON.stringify(p));
    const one = fitCamera([project(SAPANCA)], size), at = toScreen(project(SAPANCA), one, size);
    assert.ok(Math.abs(at.x - size.w / 2) < 1 && Math.abs(at.y - size.h / 2) < 1);
    const all = fitCamera([], size);
    assert.ok(all.k * size.w >= MAP_SIZE.w - 1 && all.k * size.h >= MAP_SIZE.h - 1);
    const corner = clampCamera({ x: -500, y: 99_999, k: 3 }, size);
    assert.deepEqual([corner.x, corner.y], [(size.w * 3) / 2, MAP_SIZE.h - (size.h * 3) / 2]);
  }
});

test('yakınlaştırma: işaret edilen nokta yerinde kalır; en yakın ve en uzak sınır aşılmaz', () => {
  const c = fitCamera([project(KADIKOY)], WIDE), at = { x: 700, y: 100 };
  const world = (cam: typeof c) => ({ x: cam.x + (at.x - WIDE.w / 2) * cam.k, y: cam.y + (at.y - WIDE.h / 2) * cam.k });
  const next = zoomCamera(c, WIDE, 0.5, at);
  assert.equal(next.k, c.k / 2);
  assert.ok(Math.abs(world(next).x - world(c).x) < 1e-6 && Math.abs(world(next).y - world(c).y) < 1e-6);
  assert.equal(zoomCamera(c, WIDE, 0.0001).k, CLOSEST);
  assert.deepEqual(zoomCamera(c, WIDE, 1e6), fitCamera([], WIDE));
});

test('işaretler: ekranda değenler toplanır, yaklaşınca ayrılır', () => {
  const pins = [{ id: 'a', x: 1000, y: 1000 }, { id: 'b', x: 1050, y: 1000 }, { id: 'c', x: 3000, y: 1000 }];
  assert.deepEqual(cluster(pins, 10).map((g) => g.items.map((p) => p.id)), [['a', 'b'], ['c']]);
  assert.deepEqual(cluster(pins, 1).map((g) => g.items.length), [1, 1, 1]);
});

test('şehir adları: önem sırasıyla, üst üste binmeden, ekranın içinde; küçük yerler yalnız yakında', () => {
  const at = project(KADIKOY);
  const cities = [{ n: 'İstanbul', ...at, k: 1 as const }, { n: 'Yakın', x: at.x + 10, y: at.y, k: 1 as const }, { n: 'Kasaba', x: at.x, y: at.y + 200, k: 2 as const }];
  const far = placeLabels(cities, { ...at, k: 12 }, WIDE), near = placeLabels(cities, { ...at, k: 2 }, WIDE);
  assert.deepEqual(far.map((c) => c.n), ['İstanbul']);
  assert.deepEqual(near.map((c) => c.n), ['İstanbul', 'Kasaba']);
  assert.deepEqual(placeLabels(cities, { ...at, k: 2 }, WIDE, [{ x: WIDE.w / 2, y: WIDE.h / 2 }]).map((c) => c.n), ['Kasaba'], 'işaretin üstüne yazılmaz');
});

test('menzil alanı SVG yoluna çevrilir', () => {
  assert.equal(areaPath([[[[26.2, 42], [27.2, 42], [26.2, 42]]]]), 'M0 0L1700 0L0 0Z');
});

test('altlık dosyası: lisans satırı, bütün katmanlar ve pilot bölgelerin illeri; yollar yalnız SVG komutu taşır', () => {
  const map = JSON.parse(readFileSync(new URL('../public/harita/marmara-1.json', import.meta.url), 'utf8')) as Basemap;
  assert.match(map.source, /OpenStreetMap.*ODbL/);
  for (const layer of ['sea', 'lakes', 'provinces', 'motorway', 'trunk', 'primary'] as const) assert.match(map[layer], /^[MlLz0-9 -]{1000,}$/, layer);
  for (const n of ['İstanbul', 'Sakarya', 'Kırklareli', 'Kocaeli', 'Bolu', 'Ankara']) assert.ok(map.cities.some((c) => c.n === n), n);
  assert.ok(map.cities.every((c) => c.x >= 0 && c.x <= MAP_SIZE.w && c.y >= 0 && c.y <= MAP_SIZE.h && !/[<>&]/.test(c.n)));
});
