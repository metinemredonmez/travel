// Kimlikten bağımsız katalog yanıtları için güçlü ETag ve 304 (43-openapi /v1/tags).
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';

export function sendCacheableJson(req: Request, res: Response, body: unknown, cacheControl: string): void {
  const json = JSON.stringify(body);
  const etag = `"${createHash('sha256').update(json).digest('base64url')}"`;
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('ETag', etag);
  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch !== undefined && ifNoneMatch.split(',').some((t) => t.trim() === etag)) {
    res.status(304).end();
    return;
  }
  res.status(200).type('application/json').send(json);
}
