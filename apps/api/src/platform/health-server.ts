// /healthz, /readyz ve /metrics ayrı iç portta; LB dinleyicisine bağlı değil (40 §7.3, OPS-01).
// Sağlık yanıtı yalnız `ok` / `fail`: sürüm, bağımlılık listesi ya da hata ayrıntısı yok.
// /metrics Prometheus metin biçimidir (P-08); yalnız collector okur (ağ kuralı, NET-04). Etiketlerde kişisel veri yok.
import { createServer, type Server } from 'node:http';

export function startHealthServer(host: string, port: number, ready: () => Promise<boolean>, metrics?: () => Promise<string>): Server {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.statusCode = 405;
      res.end();
      return;
    }
    if (req.url === '/healthz') {
      res.end('ok');
      return;
    }
    if (req.url === '/readyz') {
      ready()
        .then((ok) => {
          res.statusCode = ok ? 200 : 503;
          res.end(ok ? 'ok' : 'fail');
        })
        .catch(() => {
          res.statusCode = 503;
          res.end('fail');
        });
      return;
    }
    if (req.url === '/metrics' && metrics) {
      metrics()
        .then((text) => {
          res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
          res.end(text);
        })
        .catch(() => {
          res.statusCode = 503;
          res.end('fail');
        });
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  server.listen(port, host);
  return server;
}
