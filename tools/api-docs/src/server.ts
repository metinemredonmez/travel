// Yerel Swagger UI sunucusu. Yalnız 127.0.0.1'e bağlanır; staging/prod profilinde başlamaz.
// Uygulama (api) sürecinde belge rotası yoktur; bu araç ayrı bir süreçtir (43-api §2, NFR-05, NFR-07).
import { createReadStream, existsSync, realpathSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const profile = process.env.APP_PROFILE ?? 'local';
if (profile !== 'local') {
  console.error(`api-docs yalnız yerel profilde çalışır (APP_PROFILE=${profile}).`);
  process.exit(1);
}

const HOST = '127.0.0.1';
const PORT = Number(process.env.API_DOCS_PORT ?? 8088);
const API = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:8080';
const API_ADMIN = process.env.API_ADMIN_INTERNAL_URL ?? 'http://127.0.0.1:8081';

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, '..', 'public');
const docsDir = join(here, '..', '..', '..', 'docs');
const uiDir = realpathSync(dirname(createRequire(import.meta.url).resolve('swagger-ui-dist/package.json')));

const SPECS = new Set(['43-openapi.yaml', '43-openapi-admin.yaml']);
const UI_FILES = new Set([
  'swagger-ui.css',
  'swagger-ui-bundle.js',
  'swagger-ui-bundle.js.map',
  'swagger-ui.css.map',
  // `urls` listesini yükleyen üst çubuk StandaloneLayout'ta (denetim O-07).
  'swagger-ui-standalone-preset.js',
  'swagger-ui-standalone-preset.js.map',
]);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json',
  '.yaml': 'application/yaml; charset=utf-8',
};

function sendFile(res: ServerResponse, root: string, name: string): void {
  const file = join(root, name);
  if (!file.startsWith(root + sep) || !existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}

async function proxy(req: IncomingMessage, res: ServerResponse, target: string): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string' && !['host', 'connection', 'content-length'].includes(k)) headers.set(k, v);
  }
  const init: RequestInit = { method: req.method ?? 'GET', headers, redirect: 'manual' };
  if (chunks.length > 0) init.body = Buffer.concat(chunks);
  const upstream = await fetch(`${target}${req.url ?? '/'}`, init);
  const out: Record<string, string> = {};
  upstream.headers.forEach((v, k) => {
    if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)) out[k] = v;
  });
  res.writeHead(upstream.status, out);
  res.end(Buffer.from(await upstream.arrayBuffer()));
}

const server = createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
  );
  const url = new URL(req.url ?? '/', `http://${HOST}`);
  const path = url.pathname;
  if (path.startsWith('/v1/') || path.startsWith('/r/') || path.startsWith('/og/')) {
    proxy(req, res, API).catch(() => res.writeHead(502).end('api erişilemiyor'));
    return;
  }
  if (path.startsWith('/admin/v1/')) {
    proxy(req, res, API_ADMIN).catch(() => res.writeHead(502).end('api-admin erişilemiyor'));
    return;
  }
  if (req.method !== 'GET') {
    res.writeHead(405).end();
    return;
  }
  if (path === '/' || path === '/index.html') return sendFile(res, publicDir, 'index.html');
  if (path === '/init.js') return sendFile(res, publicDir, 'init.js');
  const name = path.split('/').pop() ?? '';
  if (path.startsWith('/specs/') && SPECS.has(name)) return sendFile(res, docsDir, name);
  if (path.startsWith('/ui/') && UI_FILES.has(name)) return sendFile(res, uiDir, name);
  res.writeHead(404).end();
});

server.listen(PORT, HOST, () => console.log(`API belgesi (yalnız yerel): http://${HOST}:${PORT}`));
