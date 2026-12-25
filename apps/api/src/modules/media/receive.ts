// İstek gövdesindeki ham dosyayı karantinaya akışla yazar (FIL-01, RES-01). Panel yüklemesi (ADM-03) ve işletme belgesi
// (G-107) aynı kuralı kullanır: yalnız beklenen tür, sıkıştırılmamış gövde, boyut sınırında kesilen akış.
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { type MediaStore, MediaStoreFullError, MediaTooLargeError, type StagedFile } from './media-store.js';
import type { MediaMime } from './media-types.js';

/** Bildirilen tür izinlilerden biriyse o; parametreli ya da sıkıştırılmış gövde kabul edilmez. */
export function declaredImage(req: Request, allowed: readonly MediaMime[], detail: string): MediaMime {
  const type = (req.headers['content-type'] ?? '').trim().toLowerCase();
  const mime = allowed.find((m) => m === type);
  if (mime === undefined || req.headers['content-encoding'] !== undefined) throw new ProblemException({ ...Problems.unsupportedMediaType(), detail });
  return mime;
}

export async function receiveFile(store: MediaStore, req: Request, res: Response, key: string, maxBytes: number): Promise<StagedFile> {
  try {
    // `destroyOnReturn: false`: sınırda kesilen akış soketi kapatmaz, 413 yanıtı gönderilebilir.
    return await store.stage('quarantine', key, req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>, maxBytes);
  } catch (err) {
    // Yarıda bırakılan gövdenin kalanı okunmaz: yanıttan sonra bağlantı kapanır.
    res.setHeader('Connection', 'close');
    if (err instanceof MediaTooLargeError) throw new ProblemException(Problems.payloadTooLarge());
    if (err instanceof MediaStoreFullError) throw new ProblemException(Problems.serviceUnavailable(600));
    if (req.destroyed && !req.complete) throw new ProblemException(Problems.validationFailed([{ pointer: '', code: 'incomplete', detail: 'Yükleme yarıda kesildi.' }]));
    throw err;
  }
}
