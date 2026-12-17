// Her isteğe sunucu üretimi kimlik, güvenlik başlıkları ve istek boyunca okunabilen bağlam.
// İstemcinin gönderdiği X-Request-Id ve `traceparent` kabul edilmez (log enjeksiyonu ve korelasyon sahteciliği;
// LOG-01): her istek yeni kök iz başlatır (P-08, 43-api §12). İz ve span kimliği loglara ve giden çağrılara yayılır.
// CORS başlığı hiçbir zaman dönülmez: web ve API aynı origin'de (ADR-008).
// AsyncLocalStorage deseni learning-eng/apps/api/src/security/request-context.ts'ten uyarlandı.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { childSpan, newTrace, type TraceContext } from './trace-context.js';
import { uuidv7 } from './uuidv7.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
    }
  }
}

interface Store {
  requestId: string;
  req: Request;
  trace: TraceContext;
}

const storage = new AsyncLocalStorage<Store>();
/** İstek dışı iş (kuyruk işi, zamanlanmış görev) için iz bağlamı. */
const traceStorage = new AsyncLocalStorage<TraceContext>();

/** Geçerli iz: istek içindeysek isteğin, iş içindeysek işin izi. */
export function currentTrace(): TraceContext | undefined {
  return traceStorage.getStore() ?? storage.getStore()?.trace;
}

/** İşi verilen izle çalıştırır (worker: outbox olayındaki izin yeni span'ı; yoksa yeni kök iz). */
export function runWithTrace<T>(trace: TraceContext | null | undefined, fn: () => T): T {
  return traceStorage.run(trace ? childSpan(trace) : newTrace(), fn);
}

export interface RequestMeta {
  requestId: string;
  method: string;
  /** Rota şablonu (`/v1/trips/{tripId}`); token içeren gerçek yol loglanmaz (LOG-02). */
  route: string | undefined;
  /** Soketin karşı ucu. Vekil zinciri güvenilir değilse tek kaynak budur (NET-03). */
  peerIp: string | undefined;
  /** Güvenilir vekil zincirinden çözülen istemci IP'si; zincir tanımlanana kadar yok. */
  declaredIp: undefined;
}

export function routeTemplate(req: Request): string | undefined {
  const path = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof path !== 'string') return undefined;
  return `${req.baseUrl}${path}`.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

export function currentRequest(): RequestMeta | undefined {
  const store = storage.getStore();
  if (!store) return undefined;
  return {
    requestId: store.requestId,
    method: store.req.method,
    route: routeTemplate(store.req),
    peerIp: normalizeIp(store.req.socket.remoteAddress),
    declaredIp: undefined,
  };
}

/** İsteğin kendisi (yalnız platform içi: yanıt bitince çalışacak iş için; analitik, PLT-01). */
export function currentHttpRequest(): Request | undefined {
  return storage.getStore()?.req;
}

/** IPv4-mapped IPv6 (`::ffff:1.2.3.4`) adresini IPv4'e indirger. */
export function normalizeIp(ip: string | undefined): string | undefined {
  if (!ip) return undefined;
  return ip.startsWith('::ffff:') && ip.includes('.') ? ip.slice(7) : ip;
}

export function requestContext(req: Request, res: Response, next: NextFunction): void {
  req.requestId = uuidv7();
  res.setHeader('X-Request-Id', req.requestId);
  const trace = newTrace();
  // API yanıt başlıkları (40 §14.2). HSTS TLS'i sonlandıran katmanda ve api'de staging/prod'da eklenir.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Robots-Tag', 'noindex');
  storage.run({ requestId: req.requestId, req, trace }, next);
}

export function hsts(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  next();
}
