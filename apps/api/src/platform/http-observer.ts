// HTTP gözlemi (P-08; 40 §16.2–16.3, NFR-14): istek sayacı ve süre histogramı, JSON log kipinde erişim satırı.
// Etiketler sınırlı: yöntem, rota **şablonu** (`/v1/trips/{tripId}`; eşleşmeyen yol `unmatched`), durum kodu.
// Ham yol, sorgu, kimlik ve IP etikete ya da erişim satırına yazılmaz (LOG-02; davet token'ı yolda taşınır).
// Yanıt bitince çalışan geri çağırma isteğin bağlamına bağlanır: satır isteğin `requestId` ve `traceId`'sini taşır.
import { AsyncResource } from 'node:async_hooks';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { metrics, statusClass } from './metrics.js';
import { routeTemplate } from './request-context.js';

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

const requests = metrics.counter('http_server_requests_total', 'Tamamlanan HTTP istekleri', ['method', 'route', 'code']);
const duration = metrics.histogram('http_server_request_duration_seconds', 'HTTP isteği süresi (SSE akışında akış süresi dahil)', [
  'method',
  'route',
  'status_class',
]);
const aborted = metrics.counter('http_server_aborted_total', 'Yanıt bitmeden kapanan bağlantılar', ['method', 'route']);

const logger = new Logger('Http');

export function httpObserver(opts: { accessLog: boolean }) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = process.hrtime.bigint();
    let done = false;
    const finish = AsyncResource.bind((completed: boolean) => {
      if (done) return;
      done = true;
      const method = METHODS.has(req.method) ? req.method : 'OTHER';
      const route = routeTemplate(req) ?? 'unmatched';
      const seconds = Number(process.hrtime.bigint() - start) / 1e9;
      if (!completed) {
        aborted.inc({ method, route });
        return;
      }
      requests.inc({ method, route, code: String(res.statusCode) });
      duration.observe({ method, route, status_class: statusClass(res.statusCode) }, seconds);
      if (opts.accessLog) {
        // G-101 (NET-03): güvenilen vekilden gelen istekte X-Forwarded-For kullanılamadıysa yalnız işaret; değer yazılmaz.
        const rejected = req.clientAddress?.forwardedRejected === true ? { forwardedRejected: true } : {};
        logger.log({ event: 'http.request', method, route, status: res.statusCode, durationMs: Math.round(seconds * 1000), ...rejected });
      }
    });
    res.once('finish', () => finish(true));
    res.once('close', () => finish(res.writableFinished));
    next();
  };
}
