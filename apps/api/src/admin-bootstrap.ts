// api-admin uygulaması (ADM-S; 40 §3.1, §8.7). Aynı kod tabanı, ayrı giriş noktası: yalnız /admin/v1 ve statik
// dışa aktarılmış panel (apps/admin/out) aynı origin'den. SSR yok; panel dosyaları başlangıçta belleğe okunur.
//
// Güvenlik başlıkları (WEB-01, WEB-02, WEB-04): her HTML dosyası kendi satır içi betiklerinin SHA-256 özetleriyle sıkı
// CSP alır (`'unsafe-inline'` yok); API yanıtları `default-src 'none'`. Çerçeveleme yasak, MIME koklama kapalı, referrer
// gönderilmez. Yol çözümü yalnız dizinin önceden okunmuş dosya listesinden (yol geçişi yok; FIL-03).
// Giriş videoları (/auth-media/*-vN.mp4|webm) tek aralıklı `Range` isteğine 206 ile yanıt verir; Safari video
// oynatmak için bunu ister. Bozuk ya da çok aralıklı başlık yok sayılır ve dosyanın tamamı döner (RFC 9110 §14.2).
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AdminModule } from './admin.module.js';
import { type AdminConfig, logFormat } from './platform/config.js';
import { httpObserver } from './platform/http-observer.js';
import { JsonLogger } from './platform/json-logger.js';
import { hsts, requestContext } from './platform/request-context.js';
import { ADMIN_CONFIG } from './platform/tokens.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
};

/** Adı sürümlü giriş videoları: içerik değişince ad değişir, değişmez önbellek güvenli (sync-media.mjs). */
const VERSIONED_MEDIA = /^\/auth-media\/[a-z0-9-]+-v\d+\.(mp4|webm)$/;

export interface StaticFile {
  body: Buffer;
  type: string;
  csp: string | null;
  immutable: boolean;
}

const COMMON: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
};
const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/**
 * Satır içi (src'siz, çalıştırılabilir) betiklerin özetleri; JSON veri blokları çalışmaz, CSP'ye girmez.
 * Bitiş etiketi HTML'deki gibi okunur: büyük-küçük harf, boşluk ve öznitelik (`</script >`, `</SCRIPT x>`) betiği bitirir.
 * Yanlış okunan betiğin özeti tutmaz ve CSP onu engeller (fail-closed); girdi yalnız kendi derleme çıktımızdır.
 */
export function inlineScriptHashes(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)) {
    const attrs = m[1] ?? '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
    if (type !== undefined && type !== 'text/javascript' && type !== 'module' && type !== 'application/javascript') continue;
    out.add(`'sha256-${createHash('sha256').update(m[2] ?? '', 'utf8').digest('base64')}'`);
  }
  return [...out].sort();
}

export function htmlCsp(html: string): string {
  return [
    "default-src 'none'",
    `script-src 'self' ${inlineScriptHashes(html).join(' ')}`.trim(),
    "style-src 'self'",
    "img-src 'self' data:",
    "media-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; ');
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) return walk(path);
    return st.isFile() ? [path] : [];
  });
}

/** Panel dosyalarını okur: yalnız bilinen türler, sembolik bağ ya da dizin dışı yol yok. */
export function loadStatic(dir: string): Map<string, StaticFile> {
  const root = realpathSync(dir);
  const files = new Map<string, StaticFile>();
  for (const path of walk(root)) {
    const real = realpathSync(path);
    if (!real.startsWith(root + sep)) continue;
    const type = TYPES[extname(real).toLowerCase()];
    if (type === undefined) continue;
    const body = readFileSync(real);
    const rel = `/${relative(root, real).split(sep).join('/')}`;
    files.set(rel, {
      body,
      type,
      csp: type.startsWith('text/html') ? htmlCsp(body.toString('utf8')) : null,
      immutable: rel.startsWith('/_next/static/') || VERSIONED_MEDIA.test(rel),
    });
  }
  return files;
}

export type ByteRange = { start: number; end: number } | 'unsatisfiable' | null;

/**
 * Tek aralıklı `Range: bytes=...` başlığını çözer. `null`: başlık yok, bozuk ya da birden çok aralık (tamamı sunulur).
 * `unsatisfiable`: aralık dosyanın dışında (416). Uç değerler dahildir; son bayt `size - 1`.
 */
export function parseRange(header: string | undefined, size: number): ByteRange {
  if (header === undefined) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (m === null) return null;
  const [, a = '', b = ''] = m;
  if (a === '' && b === '') return null;
  if (a === '') {
    const suffix = Number(b);
    if (!Number.isSafeInteger(suffix) || suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(a);
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null;
  if (b !== '' && Number(b) < start) return null;
  if (start >= size) return 'unsatisfiable';
  return { start, end };
}

export function staticHandler(files: Map<string, StaticFile>) {
  const notFound = files.get('/404.html');
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.path.startsWith('/admin/v1/') || req.path === '/admin/v1') return next();
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let path: string;
    try {
      path = decodeURIComponent(req.path);
    } catch {
      path = '';
    }
    const file =
      path === '/' ? files.get('/index.html') : (files.get(path) ?? (extname(path) === '' ? files.get(`${path.replace(/\/$/, '')}.html`) : undefined));
    const chosen = file ?? notFound;
    if (!chosen) return next();
    for (const [k, v] of Object.entries(COMMON)) res.setHeader(k, v);
    res.setHeader('Content-Type', chosen.type);
    res.setHeader('Content-Security-Policy', chosen.csp ?? API_CSP);
    res.setHeader('Cache-Control', chosen.immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    let body = chosen.body;
    let status = file ? 200 : 404;
    if (file && chosen.type.startsWith('video/')) {
      res.setHeader('Accept-Ranges', 'bytes');
      const range = parseRange(req.headers.range, body.length);
      if (range === 'unsatisfiable') {
        res.setHeader('Content-Range', `bytes */${body.length}`);
        res.status(416).end();
        return;
      }
      if (range !== null) {
        status = 206;
        res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${body.length}`);
        body = body.subarray(range.start, range.end + 1);
      }
    }
    res.status(status);
    if (req.method === 'HEAD') {
      res.setHeader('Content-Length', String(body.length));
      res.end();
      return;
    }
    res.end(body);
  };
}

function apiHeaders(_req: Request, res: Response, next: NextFunction): void {
  for (const [k, v] of Object.entries(COMMON)) res.setHeader(k, v);
  res.setHeader('Content-Security-Policy', API_CSP);
  next();
}

/** Uygulamayı kurar ama dinlemeye başlamaz; testler ve admin-main.ts ortak kullanır. */
export async function createAdminApp(): Promise<NestExpressApplication> {
  const json = logFormat() === 'json';
  const app = await NestFactory.create<NestExpressApplication>(AdminModule, {
    bodyParser: false,
    logger: json ? new JsonLogger({ service: 'api-admin', env: process.env.APP_PROFILE ?? 'unknown' }) : ['error', 'warn', 'log'],
  });
  app.disable('x-powered-by');
  app.set('etag', false);
  // NET-02: istemcinin X-Forwarded-For'u kullanılmaz (zero-trust ağ geçidi zinciri tanımlanana kadar soket ucu).
  app.set('trust proxy', false);
  app.use(requestContext);
  app.use(httpObserver({ accessLog: json }));
  const config = app.get<AdminConfig>(ADMIN_CONFIG);
  if (config.profile === 'staging' || config.profile === 'prod') app.use(hsts);
  // ADM-15: SMS sağlayıcısı yok (K9; worker staging/prod'da yalnız `SMS_TRANSPORT=none`): telefonla giriş açıksa kod
  // istenir ama hiçbir zaman gönderilmez. Süreç durmaz (şifreli giriş çalışır); her başlangıçta uyarı.
  if (config.phone.enabled && (config.profile === 'staging' || config.profile === 'prod')) {
    new Logger('AdminBootstrap').warn({ event: 'admin_phone.no_sms_provider', detail: 'ADMIN_PHONE_LOGIN=true ama SMS sağlayıcısı yok; kod gönderilemez' });
  }
  if (config.staticDir !== null) app.use(staticHandler(loadStatic(config.staticDir)));
  app.use(apiHeaders);
  // JSON gövde sınırı 64 KiB (43-api §5); medya yükleme ayrı uçta (ADM-03).
  app.useBodyParser('json', { limit: '64kb' });
  app.enableShutdownHooks();
  return app;
}
