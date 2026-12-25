// Valhalla `/sources_to_targets` ve `/isochrone` taklidi (yalnız test; 127.0.0.1). Belgedeki yanıt biçimini üretir
// (https://valhalla.github.io/valhalla/api/matrix/): `sources_to_targets[i][j]` = {from_index, to_index, time,
// distance}; kilometre. Süre kuş uçuşundan sabit bir kuralla türetilir (gerçek yol ağı değil): mesafe × 1,3,
// 80 km/sa. Testler dışarıya hiç istek atmaz (CI profili yalnız yerel adresi kabul eder).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface StubPoint {
  lat: number;
  lon: number;
}

export interface MatrixRequest {
  sources: StubPoint[];
  targets: StubPoint[];
  costing: string;
  units?: string;
  [k: string]: unknown;
}

/** `rejected`: bölünemeyen 400 (154); tek konum reddi için `unconnected`. */
export type ValhallaStubMode = 'ok' | 'http500' | 'slow' | 'invalid' | 'html' | 'rejected' | 'huge';

function crowKm(a: StubPoint, b: StubPoint): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

/** Taklidin konum anahtarı: istemcinin gönderdiği 6 basamaklı koordinat. */
export function stubKey(p: StubPoint): string {
  return `${Math.round(p.lat * 1e6) / 1e6},${Math.round(p.lon * 1e6) / 1e6}`;
}

/** Taklidin bir çift için ürettiği değer (testler beklenen süreyi buradan hesaplar). */
export function stubPair(a: StubPoint, b: StubPoint): { time: number; distance: number } {
  const distance = Math.round(crowKm(a, b) * 1.3 * 1000) / 1000;
  return { time: Math.round((distance / 80) * 3600), distance };
}

export interface IsochroneRequest {
  locations: StubPoint[];
  contours: { time: number }[];
  [k: string]: unknown;
}

export class ValhallaStub {
  /** Menzil alanı istekleri (RAD-10). Yanıt, 3.9.3 motorunun biçimidir: tek Polygon'lu FeatureCollection. */
  readonly isochrones: IsochroneRequest[] = [];
  readonly requests: MatrixRequest[] = [];

  mode: ValhallaStubMode = 'ok';

  slowMs = 2_500;

  /** `/status` yanıtındaki motor sürümü (operatör komutu bunu doğrular). */
  statusVersion = '3.9.3';
  /** Süre çarpanı: OSM güncellemesi duman testinde aday motorun sapmasını taklit eder (GEO-03). */
  timeScale = 1;

  /** Bu hedefe (lat,lon) yol yok: time/distance null. */
  readonly unreachable = new Set<string>();

  /**
   * Yol ağına bağlanamayan konum (kaynak ya da hedef, "lat,lon" 6 basamak): gerçek motor gibi bütün istek 400 ve
   * error_code 170 (3.9.3'te doğrulandı, 13.12.2026).
   */
  readonly unconnected = new Set<string>();

  /** Eşzamanlı istek sayacı (kapı testi). */
  inFlight = 0;

  maxInFlight = 0;

  private server: Server | undefined;

  async start(): Promise<string> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  reset(): void {
    this.requests.length = 0;
    this.isochrones.length = 0;
    this.mode = 'ok';
    this.unreachable.clear();
    this.unconnected.clear();
    this.maxInFlight = 0;
    this.timeScale = 1;
  }

  private async isochrone(req: IncomingMessage, json: (status: number, body: unknown) => void): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as IsochroneRequest, at = body.locations[0] as StubPoint;
    this.isochrones.push(body);
    if (this.mode === 'http500') return json(500, { error_code: 0, error: 'internal', status_code: 500 });
    if (this.unconnected.has(stubKey(at))) return json(400, { error_code: 171, error: 'No suitable edges near location', status_code: 400, status: 'Bad Request' });
    if (this.mode === 'invalid') return json(200, { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[29, 'x']]] } }] });
    const d = (body.contours[0]?.time ?? 0) / 200;
    const ring = [[at.lon - d, at.lat], [at.lon, at.lat + d], [at.lon + d, at.lat], [at.lon, at.lat - d], [at.lon - d, at.lat]];
    json(200, { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { contour: body.contours[0]?.time }, geometry: { type: 'Polygon', coordinates: [ring] } }] });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const json = (status: number, body: unknown) => {
      if (!res.destroyed) res.writeHead(status, { 'content-type': 'application/json;charset=utf-8' }).end(JSON.stringify(body));
    };
    if (req.method === 'GET' && req.url === '/status') {
      json(200, { version: this.statusVersion, tileset_last_modified: 1_797_187_044, available_actions: ['sources_to_targets', 'status'] });
      return;
    }
    if (req.method === 'POST' && req.url === '/isochrone') {
      await this.isochrone(req, json);
      return;
    }
    if (req.method !== 'POST' || req.url !== '/sources_to_targets') {
      res.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as MatrixRequest;
    this.requests.push(body);
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if ([...body.sources, ...body.targets].some((p) => this.unconnected.has(stubKey(p)))) {
        json(400, { error_code: 170, error: 'Locations are in unconnected regions. Go check/edit the map at osm.org', status_code: 400, status: 'Bad Request' });
        return;
      }
      switch (this.mode) {
        case 'http500':
          json(500, { error_code: 0, error: 'internal', status_code: 500 });
          return;
        case 'rejected':
          // Bölünemeyen red (tek konumdan kaynaklanmaz).
          json(400, { error_code: 154, error: 'Path distance exceeds the max distance limit: 1000000 meters', status_code: 400, status: 'Bad Request' });
          return;
        case 'html':
          res.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>');
          return;
        case 'slow':
          // İstemci vazgeçerse (zaman aşımı) istek de biter: sayaç bir sonraki teste taşmaz.
          await new Promise<void>((r) => {
            const timer = setTimeout(r, this.slowMs);
            res.once('close', () => {
              clearTimeout(timer);
              r();
            });
          });
          if (res.destroyed) return;
          break;
        default:
          break;
      }
      const matrix = body.sources.map((s, i) =>
        body.targets.map((t, j) => {
          if (this.unreachable.has(stubKey(t))) return { distance: null, time: null, to_index: j, from_index: i };
          const p = stubPair(s, t);
          return { time: Math.round(p.time * this.timeScale), distance: p.distance, to_index: j, from_index: i };
        }),
      );
      if (this.mode === 'invalid') (matrix[0] as { time: unknown }[])[0] = { time: -5, distance: 1, to_index: 0, from_index: 0 } as never;
      const out: Record<string, unknown> = { sources_to_targets: matrix, units: 'kilometers', algorithm: 'costmatrix' };
      if (this.mode === 'huge') out.padding = 'x'.repeat(1_100_000);
      json(200, out);
    } finally {
      this.inFlight -= 1;
    }
  }
}
