// Viator'ın yerel taklidi (ADM-18): yalnız kullandığımız uçlar, resmî belgedeki biçimle
// (https://docs.viator.com/partner-api/technical/, erişim 24.12.2026). Testler ve yerel denemeler gerçek sağlayıcıya gitmez.
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface StubCall {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown> | null;
}

export interface StubReply {
  status?: number;
  headers?: Record<string, string>;
  /** Nesne JSON olarak, dize olduğu gibi gönderilir. */
  body?: unknown;
  delayMs?: number;
}

export interface StubProduct {
  code: string;
  title: string;
  status?: 'ACTIVE' | 'INACTIVE';
  price?: number;
  destination?: string;
  extra?: Record<string, unknown>;
}

const destination = (id: number, name: string, type: string, parent: number, lookup: string) => ({
  destinationId: id, name, type, parentDestinationId: parent, lookupId: lookup, destinationUrl: `https://www.viator.com/x/d${id}-ttd`, defaultCurrencyCode: 'EUR',
});

export class ViatorStub {
  readonly calls: StubCall[] = [];

  key = 'ornek-anahtar-0001';

  products: StubProduct[] = [
    { code: '5010P1', title: 'Kocaeli bike tour (sample)', price: 1450, destination: '30001' },
    { code: '5010P2', title: 'Village breakfast walk (sample)', price: 980.5, destination: '30001' },
    { code: '7020P5', title: 'Cappadocia balloon watch (sample)', price: 2600, destination: '30002' },
  ];

  bookings: Record<string, unknown>[] = [];

  /** Verilirse sıradaki yanıtın yerine geçer (hata denemeleri). */
  override: ((call: StubCall) => StubReply | null) | null = null;

  private server: Server | null = null;

  get origin(): string {
    return `http://127.0.0.1:${String((this.server?.address() as AddressInfo).port)}`;
  }

  /** Son çağrılar: "GET /destinations" biçiminde. */
  get paths(): string[] {
    return this.calls.map((c) => `${c.method} ${c.path}`);
  }

  async listen(port = 0): Promise<this> {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const text = Buffer.concat(chunks).toString('utf8');
        const call: StubCall = {
          method: req.method ?? '', path: url.pathname.replace(/^\/partner/, ''), query: url.searchParams, headers: req.headers,
          body: text === '' ? null : (JSON.parse(text) as Record<string, unknown>),
        };
        this.calls.push(call);
        this.send(res, this.override?.(call) ?? this.reply(call, url.pathname));
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(port, '127.0.0.1', resolve));
    return this;
  }

  async close(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((resolve) => (this.server === null ? resolve() : this.server.close(() => resolve())));
  }

  private send(res: ServerResponse, r: StubReply): void {
    const status = r.status ?? 200;
    setTimeout(() => {
      res.writeHead(status, {
        'content-type': 'application/json', 'x-unique-id': 'ORNEK:0001_ab-1', 'ratelimit-limit': '150', 'ratelimit-remaining': String(Math.max(0, 149 - this.calls.length)),
        'ratelimit-reset': '10', ...r.headers,
      });
      res.end(typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {}));
    }, r.delayMs ?? 0);
  }

  private error(status: number, code: string, message: string): StubReply {
    return { status, body: { code, message, timestamp: '2026-12-24T09:00:00Z', trackingId: 'ORNEK:0001_ab-1' } };
  }

  private summary(p: StubProduct, campaign: string | null): Record<string, unknown> {
    return {
      productCode: p.code, title: p.title, description: `${p.title}. Sample description.`,
      reviews: { sources: [{ provider: 'VIATOR', totalCount: 12, averageRating: 4.6 }], totalReviews: 12, combinedAverageRating: 4.583 },
      duration: { fixedDurationInMinutes: 180 }, confirmationType: 'INSTANT', itineraryType: 'STANDARD',
      pricing: { summary: { fromPrice: p.price ?? 100, fromPriceBeforeDiscount: p.price ?? 100 }, currency: 'TRY' },
      productUrl: `https://www.viator.com/tours/Turkiye/sample/d${p.destination ?? '30001'}-${p.code}?mcid=42383&pid=P00000000&medium=api&api_version=2.0${campaign === null ? '' : `&campaign=${campaign}`}`,
      destinations: [{ ref: p.destination ?? '30001', primary: true }], tags: [11929], flags: ['FREE_CANCELLATION'], ...p.extra,
    };
  }

  private reply(call: StubCall, pathname: string): StubReply {
    if (!pathname.startsWith('/partner/')) return this.error(404, 'NOT_FOUND', 'Not found');
    if (call.headers.accept !== 'application/json;version=2.0') return this.error(400, 'BAD_REQUEST', 'Missing version');
    if (call.headers['exp-api-key'] !== this.key) return this.error(401, 'UNAUTHORIZED', 'Invalid API Key');
    const campaign = call.query.get('campaign-value');
    const active = this.products.filter((p) => p.status !== 'INACTIVE');
    const inside = (p: StubProduct, ref: unknown): boolean => ref === '30000' || p.destination === ref;
    const code = decodeURIComponent(call.path.split('/').pop() ?? '');
    const product = this.products.find((p) => p.code === code);
    if (call.path === '/destinations') {
      const destinations = [
        destination(8, 'Asia', 'REGION', 0, '8'), destination(77, 'India', 'COUNTRY', 8, '8.77'), destination(30000, 'Turkiye', 'COUNTRY', 8, '8.30000'),
        destination(30001, 'Kocaeli', 'CITY', 30000, '8.30000.30001'), destination(30002, 'Cappadocia', 'REGION', 30000, '8.30000.30002'),
        destination(30003, 'Goreme', 'CITY', 30002, '8.30000.30002.30003'), destination(300, 'Jaipur', 'CITY', 77, '8.77.300'),
      ];
      return { body: { destinations, totalCount: destinations.length } };
    }
    if (call.path === '/products/search' && call.method === 'POST') {
      const found = active.filter((p) => inside(p, (call.body?.filtering as { destination?: string } | undefined)?.destination));
      return { body: { products: found.map((p) => this.summary(p, campaign)), totalCount: found.length } };
    }
    if (call.path === '/search/freetext' && call.method === 'POST') {
      const term = ((call.body?.searchTerm as string | undefined) ?? '').toLowerCase();
      const found = active.filter((p) => inside(p, (call.body?.productFiltering as { destination?: string } | undefined)?.destination) && p.title.toLowerCase().includes(term));
      return { body: { products: { totalCount: found.length, results: found.map((p) => this.summary(p, campaign)) } } };
    }
    if (call.path.startsWith('/products/')) {
      if (product === undefined) return this.error(404, 'NOT_FOUND', 'Product not found');
      if (product.status === 'INACTIVE') return { body: { status: 'INACTIVE', productCode: product.code } };
      return { body: { status: 'ACTIVE', ...this.summary(product, campaign), pricing: undefined } };
    }
    if (call.path.startsWith('/availability/schedules/')) {
      if (product === undefined) return this.error(404, 'NOT_FOUND', 'Product not found');
      return { body: { productCode: product.code, bookableItems: [], currency: 'EUR', summary: { fromPrice: 31.4 } } };
    }
    if (call.path === '/bookings/modified-since') {
      const size = Number(call.query.get('count') ?? '50');
      const from = Number(call.query.get('cursor') ?? '0');
      const next = from + size;
      return { body: { bookings: this.bookings.slice(from, next), ...(next < this.bookings.length ? { nextCursor: String(next) } : {}) } };
    }
    return this.error(404, 'NOT_FOUND', 'Not found');
  }
}

/** Belgedeki örneğin biçiminde satış olayı. */
export const stubBooking = (ref: string, eventType: string, productCode: string, campaignValue: string | null, lastUpdated: string): Record<string, unknown> => ({
  transactionRef: ref, eventType, bookingRef: `BR-${ref}`, partnerBookingRef: ref, lastUpdated, ...(campaignValue === null ? {} : { campaignValue }),
  bookedItem: { productCode, productOptionCode: 'TG1', travelDate: '2027-02-12', travelTime: '09:30' },
});
