// Open-Meteo Forecast API taklidi (yalnız test; 127.0.0.1). Belgedeki yanıt biçimini üretir
// (https://open-meteo.com/en/docs, erişim 13.12.2026): ızgara merkezi enlem/boylam, `hourly.time` unix saniye,
// değişken başına dizi. Testler dışarıya hiç istek atmaz (CI profili yalnız yerel adresi kabul eder).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface StubDay {
  /** Bugünden uzaklık (gün). */
  lead: number;
  code: number;
  precipMm: number;
  windKmh?: number;
}

/** Türkiye takvim günü (YYYY-MM-DD). */
export function istanbulDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(ms),
  );
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Bugünün Türkiye gece yarısından başlayan `days` günlük saatlik tahmin gövdesi. */
export function forecastBody(lat: number, lon: number, opts: { days?: number; special?: StubDay[]; startMs?: number } = {}): Record<string, unknown> {
  const days = opts.days ?? 16;
  const start = opts.startMs ?? Date.parse(`${istanbulDate(Date.now())}T00:00:00+03:00`);
  const n = days * 24;
  const time: number[] = [];
  const temp: number[] = [];
  const precip: number[] = [];
  const prob: number[] = [];
  const code: number[] = [];
  const wind: number[] = [];
  const gust: number[] = [];
  for (let i = 0; i < n; i++) {
    const hour = i % 24;
    const lead = Math.floor(i / 24);
    const sp = opts.special?.find((s) => s.lead === lead && hour >= 14 && hour <= 17);
    time.push(start / 1000 + i * 3600);
    temp.push(Math.round((16 + 6 * Math.sin(((hour - 9) / 24) * 2 * Math.PI)) * 10) / 10);
    precip.push(sp ? sp.precipMm : 0);
    prob.push(sp ? 90 : 10);
    code.push(sp ? sp.code : 1);
    wind.push(sp?.windKmh ?? 10);
    gust.push(sp?.windKmh !== undefined ? sp.windKmh * 1.6 : 18);
  }
  return {
    latitude: lat + 0.02,
    longitude: lon - 0.03,
    generationtime_ms: 0.5,
    utc_offset_seconds: 10800,
    timezone: 'Europe/Istanbul',
    timezone_abbreviation: 'GMT+3',
    elevation: 40,
    hourly_units: { time: 'unixtime', temperature_2m: '°C' },
    hourly: {
      time,
      temperature_2m: temp,
      precipitation: precip,
      precipitation_probability: prob,
      weather_code: code,
      wind_speed_10m: wind,
      wind_gusts_10m: gust,
    },
  };
}

/** `/v1/air-quality` ve `/v1/marine` yanıtı (belgeler: open-meteo.com/en/docs/air-quality-api, /marine-weather-api; erişim 25.12.2026). */
export function surroundingBody(path: string, lat: number, lon: number): Record<string, unknown> {
  const start = Date.parse(`${istanbulDate(Date.now())}T00:00:00+03:00`) / 1_000;
  const time = Array.from({ length: (path === '/v1/marine' ? 8 : 5) * 24 }, (_, i) => start + i * 3_600);
  const column = (v: (hour: number) => number | null) => time.map((_, i) => v(i % 24));
  const hourly =
    path === '/v1/marine'
      ? { wave_height: column((h) => (h === 15 ? 0.84 : 0.3)), sea_surface_temperature: column(() => 21.4) }
      : {
          european_aqi: column((h) => 20 + h), grass_pollen: column((h) => (h === 10 ? 12.5 : 0)), alder_pollen: column(() => null), birch_pollen: column(() => 0),
          mugwort_pollen: column(() => 0), olive_pollen: column(() => 0), ragweed_pollen: column(() => 0),
        };
  return { latitude: lat + 0.02, longitude: lon - 0.03, utc_offset_seconds: 10800, timezone: 'Europe/Istanbul', hourly: { time, ...hourly } };
}

export type StubMode = 'ok' | 'http500' | 'slow' | 'invalid' | 'html';

export class OpenMeteoStub {
  readonly requests: URLSearchParams[] = [];

  /** Hava kalitesi ve deniz istekleri; ayrı sayılır, `surroundings` 'http500' ise ikisi de hata döner. */
  readonly surroundingCalls: URL[] = [];

  surroundings: 'ok' | 'http500' = 'ok';

  mode: StubMode = 'ok';

  /** Hücre ("lat,lon") başına özel günler (fırtına vb.). */
  readonly special = new Map<string, StubDay[]>();

  slowMs = 2_500;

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

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://stub');
    if (url.pathname === '/v1/air-quality' || url.pathname === '/v1/marine') {
      this.surroundingCalls.push(url);
      const [la, lo] = [Number(url.searchParams.get('latitude')), Number(url.searchParams.get('longitude'))];
      const ok = this.surroundings === 'ok';
      res.writeHead(ok ? 200 : 500, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(ok ? surroundingBody(url.pathname, la, lo) : { error: true }));
      return;
    }
    this.requests.push(url.searchParams);
    if (url.pathname !== '/v1/forecast') {
      res.writeHead(404).end();
      return;
    }
    const lat = Number(url.searchParams.get('latitude'));
    const lon = Number(url.searchParams.get('longitude'));
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
    };
    switch (this.mode) {
      case 'http500':
        json(500, { error: true, reason: 'internal' });
        return;
      case 'slow':
        await new Promise((r) => setTimeout(r, this.slowMs));
        if (!res.destroyed) json(200, forecastBody(lat, lon));
        return;
      case 'invalid': {
        const body = forecastBody(lat, lon);
        (body.hourly as { temperature_2m: number[] }).temperature_2m[5] = 999;
        json(200, body);
        return;
      }
      case 'html':
        res.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>');
        return;
      default:
        json(200, forecastBody(lat, lon, { special: this.special.get(`${lat},${lon}`) }));
    }
  }
}
