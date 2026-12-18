// Yerel Swagger aracının API vekili (denetim D4-07; EXT-01, EXT-03, RES-01).
// - Hedef yalnız loopback IP'sinde HTTP'dir (127.0.0.1 ya da [::1]), port açıkça yazılır; yol, sorgu ve kullanıcı
//   bilgisi olmaz. Ad çözümü yok: hedef bir host adı olamaz. Yanlış ayar başlangıçta reddedilir.
// - Giden adres hedefin kökünden kurulur ve köken yeniden denetlenir: istek satırındaki mutlak adres başka bir
//   sunucuya yönlendiremez. Yönlendirme izlenmez.
// - Bütçe: istek gövdesi 1 MiB, yanıt gövdesi 10 MiB, toplam süre 15 sn (bağlantı, başlık ve gövde birlikte).
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface ProxyLimits {
  requestBytes: number;
  responseBytes: number;
  timeoutMs: number;
}

export const LIMITS: ProxyLimits = { requestBytes: 1_048_576, responseBytes: 10_485_760, timeoutMs: 15_000 };

const LOOPBACK = new Set(['127.0.0.1', '[::1]']);
const HOP = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive', 'upgrade', 'te', 'trailer']);
const HOP_OUT = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive']);

/** Vekilin döndürdüğü durum kodu (413 gövde, 502 yanıt sınırı ya da adres, 504 süre). */
export class ProxyError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Hedef ayarını denetler; geçerliyse kökeni (`http://127.0.0.1:8080`) döner, değilse hata fırlatır. */
export function loopbackTarget(raw: string, name: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`${name} geçerli bir adres değil.`);
  }
  const bare = u.pathname === '/' && u.search === '' && u.hash === '' && u.username === '' && u.password === '';
  if (u.protocol !== 'http:' || !LOOPBACK.has(u.hostname) || u.port === '' || !bare) {
    throw new Error(`${name} yalnız yerel HTTP kökü olabilir (ör. http://127.0.0.1:8080).`);
  }
  return u.origin;
}

/** İsteği hedefe aktarır; sınır aşılırsa `ProxyError`, süre dolarsa `ProxyError(504)`. */
export async function forward(req: IncomingMessage, res: ServerResponse, target: string, limits: ProxyLimits = LIMITS): Promise<void> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (!Number.isFinite(declared) || declared > limits.requestBytes) throw new ProxyError(413, 'istek gövdesi çok büyük');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    const b = c as Buffer;
    size += b.length;
    if (size > limits.requestBytes) throw new ProxyError(413, 'istek gövdesi çok büyük');
    chunks.push(b);
  }

  const incoming = new URL(req.url ?? '/', 'http://vekil.invalid');
  const dest = new URL(`${incoming.pathname}${incoming.search}`, `${target}/`);
  if (dest.origin !== target) throw new ProxyError(502, 'hedef dışı adres');

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string' && !HOP.has(k)) headers.set(k, v);
  }
  const init: RequestInit = {
    method: req.method ?? 'GET',
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(limits.timeoutMs),
  };
  if (chunks.length > 0) init.body = Buffer.concat(chunks);

  const parts: Uint8Array[] = [];
  let upstream: Response;
  try {
    upstream = await fetch(dest, init);
    const length = Number(upstream.headers.get('content-length') ?? 0);
    if (length > limits.responseBytes) {
      await upstream.body?.cancel();
      throw new ProxyError(502, 'yanıt gövdesi çok büyük');
    }
    let out = 0;
    if (upstream.body !== null) {
      for await (const c of upstream.body as AsyncIterable<Uint8Array>) {
        out += c.byteLength;
        if (out > limits.responseBytes) throw new ProxyError(502, 'yanıt gövdesi çok büyük');
        parts.push(c);
      }
    }
  } catch (err) {
    if (err instanceof ProxyError) throw err;
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new ProxyError(504, 'api zamanında yanıt vermedi');
    }
    throw new ProxyError(502, 'api erişilemiyor');
  }
  const outHeaders: Record<string, string> = {};
  upstream.headers.forEach((v, k) => {
    if (!HOP_OUT.has(k)) outHeaders[k] = v;
  });
  res.writeHead(upstream.status, outHeaders);
  res.end(Buffer.concat(parts));
}
