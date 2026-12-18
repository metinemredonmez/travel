// Yerel Swagger vekili (denetim D4-07; EXT-01, EXT-03, RES-01). Ağ yok: sahte API aynı süreçte, 127.0.0.1'de.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { forward, loopbackTarget, ProxyError, type ProxyLimits } from '../src/proxy.ts';

test('hedef ayarı: yalnız loopback IP, http, açık port, çıplak kök', () => {
  assert.equal(loopbackTarget('http://127.0.0.1:8080', 'X'), 'http://127.0.0.1:8080');
  assert.equal(loopbackTarget('http://127.0.0.1:8081/', 'X'), 'http://127.0.0.1:8081');
  assert.equal(loopbackTarget('http://[::1]:9000', 'X'), 'http://[::1]:9000');
  for (const bad of [
    'https://127.0.0.1:8080',
    'http://localhost:8080',
    'http://api.example.test:8080',
    'http://10.0.0.5:8080',
    'http://169.254.169.254:80',
    'http://127.0.0.1',
    'http://127.0.0.1:8080/v1',
    'http://127.0.0.1:8080/?a=1',
    'http://u:p@127.0.0.1:8080',
    'ftp://127.0.0.1:21',
    'yerel',
  ]) {
    assert.throws(() => loopbackTarget(bad, 'API_INTERNAL_URL'), /API_INTERNAL_URL/, bad);
  }
});

let upstream: Server;
let target = '';
let proxy: Server;
let proxyUrl = '';
const limits: ProxyLimits = { requestBytes: 64, responseBytes: 256, timeoutMs: 300 };
const seen: { url: string; body: string; host: string | undefined }[] = [];

before(async () => {
  upstream = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', body: Buffer.concat(chunks).toString('utf8'), host: req.headers.host });
      if (req.url === '/v1/buyuk') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('x'.repeat(1024));
      } else if (req.url === '/v1/akis') {
        // Uzunluk bildirmeden büyüyen gövde: akış sırasında kesilir.
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('y'.repeat(200));
        res.end('y'.repeat(200));
      } else if (req.url === '/v1/yavas') {
        // Hiç yanıt vermez: süre bütçesi keser.
      } else if (req.url === '/v1/yonlendir') {
        res.writeHead(302, { location: 'http://api.example.test/kotu' }).end();
      } else {
        res.writeHead(200, { 'content-type': 'application/json', 'x-ornek': 'evet' });
        res.end(JSON.stringify({ ok: true, url: req.url }));
      }
    });
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  target = loopbackTarget(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`, 'test');
  proxy = createServer((req, res) => {
    forward(req, res, target, limits).catch((err: unknown) => {
      res.writeHead(err instanceof ProxyError ? err.status : 500).end(err instanceof ProxyError ? err.message : 'hata');
    });
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
});

after(() => {
  upstream.closeAllConnections();
  upstream.close();
  proxy.closeAllConnections();
  proxy.close();
});

test('geçerli istek: durum, başlık ve gövde geçer; Host hedefin kendisi', async () => {
  const r = await fetch(`${proxyUrl}/v1/trips?limit=1`, { method: 'POST', body: 'merhaba', headers: { 'content-type': 'text/plain' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-ornek'), 'evet');
  assert.deepEqual(await r.json(), { ok: true, url: '/v1/trips?limit=1' });
  const last = seen.at(-1);
  assert.deepEqual([last?.url, last?.body, last?.host], ['/v1/trips?limit=1', 'merhaba', new URL(target).host]);
});

test('istek gövdesi bütçeyi aşarsa 413 ve hedefe gitmez', async () => {
  const before = seen.length;
  const r = await fetch(`${proxyUrl}/v1/trips`, { method: 'POST', body: 'z'.repeat(65) });
  assert.equal(r.status, 413);
  assert.equal(seen.length, before);
});

test('yanıt bütçesi: bildirilen ya da akışta büyüyen gövde 502', async () => {
  assert.equal((await fetch(`${proxyUrl}/v1/buyuk`)).status, 502);
  assert.equal((await fetch(`${proxyUrl}/v1/akis`)).status, 502);
});

test('süre bütçesi: yanıt vermeyen hedef 504', async () => {
  const started = Date.now();
  const r = await fetch(`${proxyUrl}/v1/yavas`);
  assert.equal(r.status, 504);
  assert.ok(Date.now() - started < 3_000);
});

test('yönlendirme izlenmez; istek satırındaki mutlak adres başka sunucuya gitmez', async () => {
  const r = await fetch(`${proxyUrl}/v1/yonlendir`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(seen.at(-1)?.url, '/v1/yonlendir');

  // Mutlak biçimli istek satırı (vekil isteği gibi): yalnız yol ve sorgu hedefe gider.
  const { request } = await import('node:http');
  const status = await new Promise<number>((resolve, reject) => {
    const port = Number(new URL(proxyUrl).port);
    const req = request({ host: '127.0.0.1', port, method: 'GET', path: 'http://api.example.test/v1/dis?a=1' }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 200);
  assert.equal(seen.at(-1)?.url, '/v1/dis?a=1');
  assert.equal(seen.at(-1)?.host, new URL(target).host);
});
