'use client';
// Sitenin haritası (RAD-10; U-03, U-04, U-06, U-07). Altlık kendi dosyamızdır (tools/basemap): üçüncü taraf harita sunucusuna istek
// gitmez, kişinin konumu dışarı çıkmaz. Çizim SVG'dir; dosya, harita ekrana gelince bir kez iner.
// Kullanım: sürükle ya da ok tuşları, + ve − düğmeleri, çift tık, Ctrl ile tekerlek, iki parmak. Sayfanın içindeki küçük
// haritada tek parmak sayfayı kaydırır (`main` değilse).
import { type KeyboardEvent, type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  areaPath, type Basemap, type Camera, clampCamera, CLOSEST, cluster, fitCamera, type LatLon, MAP_SIZE, placeLabels, type Point, project, type Size, toScreen, zoomCamera,
} from '../../lib/map';

const FILE = '/harita/marmara-1.json';
let file: Promise<Basemap> | null = null;
function loadBasemap(): Promise<Basemap> {
  file ??= fetch(FILE).then((r) => (r.ok ? (r.json() as Promise<Basemap>) : Promise.reject(new Error(String(r.status)))));
  // Başarısız istek saklanmaz: "Yeniden dene" gerçekten dener.
  file.catch(() => { file = null; });
  return file;
}

export interface MapPin { id: string; at: LatLon; /** İşaretin içindeki kısa yazı (sıra numarası) ya da boş. */ mark: string; label: string }
type Coordinates = Parameters<typeof areaPath>[0];

export function SiteMap({ label, pins, origin = null, area = null, selected = null, onSelect, main = false }: {
  label: string;
  pins: readonly MapPin[];
  origin?: LatLon | null;
  area?: Coordinates | null;
  selected?: string | null;
  onSelect?: (id: string) => void;
  /** Sayfanın asıl içeriği: daha yüksek çizilir, tek parmak haritayı kaydırır. */
  main?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [map, setMap] = useState<Basemap | null>(null);
  const [failed, setFailed] = useState(false);
  const [moved, setMoved] = useState<Camera | null>(null);
  const fingers = useRef(new Map<number, Point>());
  const dragged = useRef(false);

  const load = () => {
    setFailed(false);
    loadBasemap().then(setMap, () => setFailed(true));
  };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = new ResizeObserver(() => { if (el.clientWidth > 0) setSize({ w: el.clientWidth, h: el.clientHeight }); });
    const seen = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { seen.disconnect(); load(); } }, { rootMargin: '300px' });
    measure.observe(el);
    seen.observe(el);
    return () => { measure.disconnect(); seen.disconnect(); };
  }, []);

  const placed = useMemo(() => pins.map((p) => ({ ...p, ...project(p.at) })), [pins]);
  const from = useMemo(() => (origin ? project(origin) : null), [origin?.lat, origin?.lon]);
  const reach = useMemo(() => (area ? areaPath(area) : null), [area]);
  const home = size ? fitCamera(from ? [...placed, from] : placed, size) : null;
  // Kişi haritayı oynatana kadar görünüm noktalara göre kendiliğinden kurulur (ekran döner, çıkış noktası sonradan gelir).
  const camera = size && home ? clampCamera(moved ?? home, size) : null;
  const latest = useRef({ camera, size });
  latest.current = { camera, size };

  const change = (next: (c: Camera, s: Size) => Camera) => {
    const { camera: c, size: s } = latest.current;
    if (c && s) { const n = clampCamera(next(c, s), s); latest.current.camera = n; setMoved(n); }
  };
  const zoom = (factor: number, at?: Point) => change((c, s) => zoomCamera(c, s, factor, at));
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = box.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  // React tekerlek dinleyicisini edilgen bağlar; sayfanın yakınlaşmasını durdurmak için elle bağlanır.
  useEffect(() => {
    const el = box.current;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.01), local(e));
    };
    el?.addEventListener('wheel', wheel, { passive: false });
    return () => el?.removeEventListener('wheel', wheel);
  }, []);

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    if (fingers.current.size === 0) dragged.current = false;
    fingers.current.set(e.pointerId, local(e));
  };
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const last = fingers.current.get(e.pointerId);
    if (!last) return;
    const now = local(e), other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
    // Küçük titreme tıklamayı bozmaz; sürükleme başlayınca işaretçi haritaya bağlanır.
    if (!dragged.current && Math.hypot(now.x - last.x, now.y - last.y) < 5) return;
    if (!dragged.current) { dragged.current = true; e.currentTarget.setPointerCapture(e.pointerId); }
    fingers.current.set(e.pointerId, now);
    if (other) {
      const before = Math.hypot(last.x - other.x, last.y - other.y), after = Math.hypot(now.x - other.x, now.y - other.y);
      if (after > 0) zoom(before / after, { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 });
      change((c) => ({ ...c, x: c.x - ((now.x - last.x) / 2) * c.k, y: c.y - ((now.y - last.y) / 2) * c.k }));
    } else change((c) => ({ ...c, x: c.x - (now.x - last.x) * c.k, y: c.y - (now.y - last.y) * c.k }));
  };
  const up = (e: ReactPointerEvent<SVGSVGElement>) => { fingers.current.delete(e.pointerId); };
  const keys = (e: KeyboardEvent) => {
    const step = 60, by: Record<string, () => void> = {
      ArrowLeft: () => change((c) => ({ ...c, x: c.x - step * c.k })),
      ArrowRight: () => change((c) => ({ ...c, x: c.x + step * c.k })),
      ArrowUp: () => change((c) => ({ ...c, y: c.y - step * c.k })),
      ArrowDown: () => change((c) => ({ ...c, y: c.y + step * c.k })),
      '+': () => zoom(0.6), '=': () => zoom(0.6), '-': () => zoom(1 / 0.6), '0': () => setMoved(null),
    };
    const act = e.ctrlKey || e.metaKey || e.altKey ? undefined : by[e.key];
    if (act) { e.preventDefault(); act(); }
  };

  const screen = (p: Point): Point => (camera && size ? toScreen(p, camera, size) : { x: 0, y: 0 });
  // En yakında hâlâ üst üste duran işaretler toplanmaz; hepsi çizilir, sıradaki seçilebilir kalır.
  const groups = camera ? cluster(placed, camera.k, camera.k <= CLOSEST ? 0 : 34) : [];
  const marks = groups.map((g) => screen(g));
  const start = from ? screen(from) : null;
  const names = map && camera && size ? placeLabels(map.cities, camera, size, start ? [...marks, start] : marks) : [];
  const open = (g: (typeof groups)[number]) => {
    if (dragged.current) return;
    const first = g.items[0];
    if (g.items.length > 1 && size) setMoved(fitCamera(g.items, size, 80).k < (camera?.k ?? 0) ? fitCamera(g.items, size, 80) : zoomCamera({ ...(camera as Camera), x: g.x, y: g.y }, size, 0.4));
    else if (first) onSelect?.(first.id);
  };

  return (
    <div className={main ? 'st-map st-map-main' : 'st-map'}>
      <div ref={box} className="st-map-box" role="group" aria-label={`${label}. Ok tuşlarıyla kaydır, artı ve eksiyle yakınlaştır.`} tabIndex={0} onKeyDown={keys}>
        {camera && size ? (
          <svg
            width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}
            onDoubleClick={(e) => zoom(0.5, local(e))}
          >
            <g transform={`translate(${size.w / 2 - camera.x / camera.k} ${size.h / 2 - camera.y / camera.k}) scale(${1 / camera.k})`} aria-hidden="true">
              {map ? <Layers map={map} reach={reach} close={camera.k < 6} /> : null}
            </g>
            <g aria-hidden="true">{names.map((c) => <text key={`${c.n}-${c.x}`} className={c.k === 1 ? 'st-map-city' : 'st-map-town'} x={c.at.x} y={c.at.y + 4}>{c.n}</text>)}</g>
            {start ? (
              <g role="img" aria-label="Çıkış noktan" transform={`translate(${start.x} ${start.y})`}>
                <circle className="st-map-start" r={9} /><circle className="st-map-dot" r={3.5} />
                <text className="st-map-city" y={-15}>Çıkış</text>
              </g>
            ) : null}
            {groups.map((g, i) => {
              const at = marks[i] as Point, one = g.items.length === 1 ? g.items[0] : undefined, on = g.items.some((p) => p.id === selected);
              const name = one ? one.label : `${g.items.length} yer bir arada; yaklaş`;
              return (
                <g
                  key={g.items[0]?.id} className={on ? 'st-pin st-on' : 'st-pin'} transform={`translate(${at.x} ${at.y})`} aria-label={name}
                  {...(onSelect || !one ? {
                    role: 'button', tabIndex: 0, ...(one ? { 'aria-pressed': on } : {}), onClick: () => open(g),
                    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); dragged.current = false; open(g); } },
                  } : { role: 'img' })}
                >
                  <circle className="st-pin-hit" r={20} />
                  <circle className="st-pin-face" r={on ? 17 : 14} />
                  {one ? (one.mark ? <text y={4.5}>{one.mark}</text> : <circle className="st-pin-dot" r={4.5} />) : <text y={4.5}>+{g.items.length}</text>}
                </g>
              );
            })}
          </svg>
        ) : null}
        {map ? null : (
          <p className="st-map-note" role="status">
            {failed ? <>Harita yüklenemedi. <button type="button" className="st-link" onClick={load}>Yeniden dene</button></> : 'Harita yükleniyor…'}
          </p>
        )}
      </div>
      <div className="st-map-tools">
        <button type="button" aria-label="Yakınlaştır" disabled={camera !== null && camera.k <= CLOSEST} onClick={() => zoom(0.6)}>+</button>
        <button type="button" aria-label="Uzaklaştır" onClick={() => zoom(1 / 0.6)}>−</button>
        {moved ? <button type="button" onClick={() => setMoved(null)}>Başa dön</button> : null}
      </div>
      <a className="st-map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap katkıcıları<span className="st-hidden"> (yeni sekmede açılır)</span></a>
    </div>
  );
}

// Deniz ve göller il sınırlarının ve menzil alanının üstüne çizilir: ikisi de yalnız karada görünür.
function Layers({ map, reach, close }: { map: Basemap; reach: string | null; close: boolean }) {
  return (
    <>
      <rect className="st-map-land" width={MAP_SIZE.w} height={MAP_SIZE.h} />
      <path className="st-map-border" d={map.provinces} />
      {reach ? <path className="st-map-reach" d={reach} /> : null}
      <path className="st-map-water" fillRule="evenodd" d={map.sea} />
      <path className="st-map-water" d={map.lakes} />
      {close ? <path className="st-map-road" d={map.primary} /> : null}
      <path className="st-map-road" d={map.trunk} />
      <path className="st-map-road st-map-wide" d={map.motorway} />
    </>
  );
}
