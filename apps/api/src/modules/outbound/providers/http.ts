// Sağlayıcıya tek HTTP çıkışı (ADM-18; EXT-01, EXT-02, RES-01, LOG-02).
// - Adres sağlayıcının kodda sabit origin'inden kurulur; yönlendirme izlenmez, süre ve yanıt boyutu sınırlıdır.
// - Anahtar yalnız başlıktadır: adrese, log'a, hata metnine ve kayda girmez. Hata yalnız sabit kodla bildirilir.
import { type CallMeta, ProviderCallError, type ProviderErrorCode } from './provider.js';

export interface JsonRequest {
  origin: string;
  path: string;
  query?: Record<string, string>;
  /** Verilirse POST, yoksa GET. */
  body?: unknown;
  headers: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
  signal: AbortSignal;
}

const TRACKING = /^[A-Za-z0-9:_-]{1,100}$/;

const whole = (v: string | null, max: number): number | null => (v !== null && /^[0-9]{1,9}$/.test(v.trim()) ? Math.min(Number(v), max) : null);

function metaOf(res: Response): CallMeta {
  const tracking = res.headers.get('x-unique-id');
  return {
    status: res.status,
    limit: whole(res.headers.get('ratelimit-limit'), 1_000_000),
    remaining: whole(res.headers.get('ratelimit-remaining'), 1_000_000),
    trackingId: tracking !== null && TRACKING.test(tracking) ? tracking : null,
    retryAfter: whole(res.headers.get('retry-after'), 86_400),
  };
}

function statusCode(status: number): ProviderErrorCode | null {
  if (status === 200) return null;
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status === 503) return 'unavailable';
  return status >= 400 && status < 500 ? 'rejected' : 'http_error';
}

async function readLimited(res: Response, max: number, meta: CallMeta): Promise<string> {
  if (Number(res.headers.get('content-length') ?? '0') > max) {
    await res.body?.cancel();
    throw new ProviderCallError('too_large', meta);
  }
  if (res.body === null) throw new ProviderCallError('bad_response', meta);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) {
      await res.body.cancel().catch(() => undefined);
      throw new ProviderCallError('too_large', meta);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function callJson(req: JsonRequest): Promise<{ body: unknown; meta: CallMeta }> {
  const url = new URL(req.path, req.origin);
  if (url.origin !== req.origin) throw new Error('sağlayıcı yolu origin dışına çıkamaz');
  for (const [k, v] of Object.entries(req.query ?? {})) url.searchParams.set(k, v);
  const signal = AbortSignal.any([AbortSignal.timeout(req.timeoutMs), req.signal]);
  let meta: CallMeta | undefined;
  try {
    const res = await fetch(url, {
      method: req.body === undefined ? 'GET' : 'POST',
      headers: { ...req.headers, ...(req.body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(req.body === undefined ? {} : { body: JSON.stringify(req.body) }),
      redirect: 'error',
      signal,
    });
    meta = metaOf(res);
    const failure = statusCode(res.status);
    if (failure !== null || !(res.headers.get('content-type') ?? '').toLowerCase().includes('json')) {
      await res.body?.cancel().catch(() => undefined);
      throw new ProviderCallError(failure ?? 'bad_response', meta);
    }
    const text = await readLimited(res, req.maxBytes, meta);
    try {
      return { body: JSON.parse(text), meta };
    } catch {
      throw new ProviderCallError('bad_response', meta);
    }
  } catch (err) {
    if (err instanceof ProviderCallError) throw err;
    throw new ProviderCallError(signal.aborted ? 'timeout' : 'network', meta);
  }
}
