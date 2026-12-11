// Çerez ayrıştırma ve yazma. Oturum çerezleri `__Host-` önekli: Secure, Path=/, Domain yok; böylece alt alan
// adından çerez enjeksiyonu (cookie tossing) engellenir (SES-01, 43-api §3).
import type { Request, Response } from 'express';

/** `Cookie` başlığını ayrıştırır; aynı ad birden çok kez gelirse hepsi tutulur (çağıran reddeder). */
export function parseCookies(header: string | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    out.set(name, [...(out.get(name) ?? []), value]);
  }
  return out;
}

/** Tek değerli çerez; yinelenmiş ya da yoksa undefined. */
export function singleCookie(req: Request, name: string): string | undefined {
  const values = parseCookies(req.headers.cookie).get(name);
  return values?.length === 1 ? values[0] : undefined;
}

export function hasCookie(req: Request, name: string): boolean {
  return parseCookies(req.headers.cookie).has(name);
}

export interface CookieOptions {
  httpOnly: boolean;
  sameSite: 'Lax' | 'Strict';
  maxAgeSeconds: number;
}

export function appendCookie(res: Response, name: string, value: string, opts: CookieOptions): void {
  if (!/^__Host-[A-Za-z0-9-]+$/.test(name)) throw new Error(`Çerez adı __Host- önekli olmalı: ${name}`);
  if (!/^[A-Za-z0-9._-]*$/.test(value)) throw new Error('Çerez değeri yalnız URL-güvenli karakter içerir');
  const parts = [`${name}=${value}`, 'Path=/', 'Secure', `SameSite=${opts.sameSite}`, `Max-Age=${opts.maxAgeSeconds}`];
  if (opts.httpOnly) parts.push('HttpOnly');
  res.append('Set-Cookie', parts.join('; '));
}

export function clearCookie(res: Response, name: string, opts: Omit<CookieOptions, 'maxAgeSeconds'>): void {
  appendCookie(res, name, '', { ...opts, maxAgeSeconds: 0 });
}
