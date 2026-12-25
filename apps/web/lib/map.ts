// Haritanın saf hesapları (RAD-10, W-7): izdüşüm, görünür alan ve yakınlaştırma. Altlık kendi dosyamızdır
// (public/harita, tools/basemap ile OpenStreetMap'ten üretilir); üçüncü taraf karo sunucusuna istek gitmez.

/** Altlığın kapsadığı alan: Marmara, Batı Karadeniz ve Ankara'ya kadar İç Anadolu. */
export const MAP_BOX = { west: 26.2, south: 39.4, east: 33.1, north: 42 } as const;
/** Bir boylam derecesinin harita birimi: bir birim bu enlemlerde yaklaşık 50 m. */
export const UNITS_PER_DEGREE = 1700;

const mercator = (lat: number): number => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;
const TOP = mercator(MAP_BOX.north);

export interface Point { x: number; y: number }
export interface LatLon { lat: number; lon: number }
export interface View { x: number; y: number; w: number; h: number }

export const project = (p: LatLon): Point => ({ x: (p.lon - MAP_BOX.west) * UNITS_PER_DEGREE, y: (TOP - mercator(p.lat)) * UNITS_PER_DEGREE });
export const MAP_SIZE = { w: (MAP_BOX.east - MAP_BOX.west) * UNITS_PER_DEGREE, h: (TOP - mercator(MAP_BOX.south)) * UNITS_PER_DEGREE } as const;
export const inMap = (p: LatLon): boolean => p.lat >= MAP_BOX.south && p.lat <= MAP_BOX.north && p.lon >= MAP_BOX.west && p.lon <= MAP_BOX.east;

/** Görünüm: ortadaki nokta (harita birimi) ve bir ekran pikselinin kaç birim olduğu. */
export interface Camera { x: number; y: number; k: number }
export interface Size { w: number; h: number }

/** En yakın görünüm: altlık yaklaşık 100 m sadeleştirilmiştir, daha yakını yanlış ayrıntı gösterir. */
export const CLOSEST = 1;
/** Tek yer gösterilirken piksel başına birim (yaklaşık 200 m). */
const SINGLE = 4;

/** Yakınlığı ve ortayı haritanın içinde tutar; görünüm haritadan genişse harita ortalanır. */
export function clampCamera(c: Camera, size: Size): Camera {
  const k = Math.min(Math.max(c.k, CLOSEST), Math.max(CLOSEST, MAP_SIZE.w / size.w, MAP_SIZE.h / size.h));
  const inside = (v: number, view: number, whole: number): number => (view >= whole ? whole / 2 : Math.min(Math.max(v, view / 2), whole - view / 2));
  return { x: inside(c.x, size.w * k, MAP_SIZE.w), y: inside(c.y, size.h * k, MAP_SIZE.h), k };
}

/** Bütün noktaları kenar payıyla gösteren görünüm. Nokta yoksa bütün harita. */
export function fitCamera(points: readonly Point[], size: Size, pad = 44): Camera {
  if (points.length === 0) return clampCamera({ x: MAP_SIZE.w / 2, y: MAP_SIZE.h / 2, k: Infinity }, size);
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const room = (n: number): number => Math.max(n - 2 * pad, n / 2);
  return clampCamera({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: Math.max(SINGLE, (x1 - x0) / room(size.w), (y1 - y0) / room(size.h)) }, size);
}

/** `at` (ekran pikseli) yerinde kalacak biçimde yakınlaştırır; `factor` 1'den küçükse yaklaşır. */
export function zoomCamera(c: Camera, size: Size, factor: number, at: Point = { x: size.w / 2, y: size.h / 2 }): Camera {
  const k = clampCamera({ ...c, k: c.k * factor }, size).k, shift = c.k - k;
  return clampCamera({ x: c.x + (at.x - size.w / 2) * shift, y: c.y + (at.y - size.h / 2) * shift, k }, size);
}

export const toScreen = (p: Point, c: Camera, size: Size): Point => ({ x: (p.x - c.x) / c.k + size.w / 2, y: (p.y - c.y) / c.k + size.h / 2 });

export interface Cluster<T> extends Point { items: T[] }
/** Ekranda birbirine değecek işaretleri tek işarette toplar. Sıra korunur: işaretin yeri ilk öğeninkidir. */
export function cluster<T extends Point>(items: readonly T[], k: number, gap = 34): Cluster<T>[] {
  const out: Cluster<T>[] = [];
  for (const i of items) {
    const near = out.find((c) => Math.hypot(c.x - i.x, c.y - i.y) / k < gap);
    if (near) near.items.push(i);
    else out.push({ x: i.x, y: i.y, items: [i] });
  }
  return out;
}

export interface City extends Point { n: string; k: 1 | 2 }
/** Ekrana sığan ve birbirine değmeyen şehir adları. Liste önem sırasındadır; işaretlerin üstüne ad yazılmaz. */
export function placeLabels(cities: readonly City[], c: Camera, size: Size, taken: readonly Point[] = []): (City & { at: Point })[] {
  const boxes = taken.map((p) => ({ x0: p.x - 20, x1: p.x + 20, y0: p.y - 20, y1: p.y + 20 })), out: (City & { at: Point })[] = [];
  for (const city of cities) {
    // Küçük yerler yalnız yaklaşınca yazılır.
    if (city.k === 2 && c.k > 7) continue;
    const at = toScreen(city, c, size), half = city.n.length * 3.4 + 6;
    const box = { x0: at.x - half, x1: at.x + half, y0: at.y - 11, y1: at.y + 11 };
    if (box.x0 < 0 || box.x1 > size.w || box.y0 < 0 || box.y1 > size.h) continue;
    if (boxes.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) continue;
    boxes.push(box);
    out.push({ ...city, at });
  }
  return out;
}

/** GeoJSON MultiPolygon koordinatları → SVG yolu (harita birimi). */
export function areaPath(polygons: readonly (readonly (readonly (readonly number[])[])[])[]): string {
  return polygons.flat().map((ring) => `M${ring.map(([lon, lat]) => { const p = project({ lat: lat ?? 0, lon: lon ?? 0 }); return `${Math.round(p.x)} ${Math.round(p.y)}`; }).join('L')}Z`).join('');
}

/** Altlık dosyası (tools/basemap): SVG yolları ve şehir adları. */
export interface Basemap { source: string; sea: string; lakes: string; provinces: string; motorway: string; trunk: string; primary: string; cities: City[] }
