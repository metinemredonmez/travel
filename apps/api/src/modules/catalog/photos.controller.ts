// GET /v1/photos/{mediaId}/{size} (getPlacePhoto; PLC-01 AC3, FIL-01, FIL-04). Yayındaki tesisin temiz ve hak kaydı olan fotoğrafı,
// iki boydan biriyle. Yetki yayın görünümünden gelir: taslaktaki, reddedilen, silinen ya da kapanan tesisin fotoğrafı hiç yokmuş gibi
// 404 alır (AZ-04). Asıl yükleme ve kanıt belgeleri bu uçtan hiçbir koşulda verilmez.
import { Controller, Get, Param, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { PHOTO_SIZES, type PhotoSize, PublicPhotos } from '../media/index.js';
import { UUID_V7 } from './place-query.js';
import { PlaceRepository } from './place.repository.js';

/** Kısa tutulur: hakkı geri çekilen fotoğraf ara bellekte en çok beş dakika kalır. */
const CACHE = 'public, max-age=300';

@Controller('v1/photos')
export class PhotosController {
  constructor(
    private readonly places: PlaceRepository,
    private readonly photos: PublicPhotos,
  ) {}

  @Get(':mediaId/:size')
  @AllowedQuery()
  async get(
    @Param('mediaId') mediaId: string,
    @Param('size') size: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile | undefined> {
    if (!UUID_V7.test(mediaId) || !Object.hasOwn(PHOTO_SIZES, size)) throw new ProblemException(Problems.notFound());
    const row = await this.places.photoKey(mediaId);
    if (row === undefined) throw new ProblemException(Problems.notFound());
    // İçerik değişmez (yeni fotoğraf yeni kimlik alır): etiket kimlik ve boydur. Yetki yine de her istekte yukarıda denetlenir.
    const etag = `"${mediaId}-${PHOTO_SIZES[size as PhotoSize]}"`;
    const headers = (): void => {
      res.setHeader('Cache-Control', CACHE);
      res.setHeader('ETag', etag);
    };
    if ((req.headers['if-none-match'] ?? '').split(',').some((t) => t.trim() === etag)) {
      headers();
      res.status(304);
      return undefined;
    }
    const file = await this.photos.open(row.final_key, size as PhotoSize);
    if (file === null) throw new ProblemException(Problems.notFound());
    // Başlıklar dosya bulunduktan sonra: 404 yanıtı ara belleğe alınmaz.
    headers();
    // Adres doğrudan açılırsa belge gibi çalışmasın (FIL-04, WEB-01).
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(file.stream, { type: 'image/webp', length: file.sizeBytes, disposition: 'inline' });
  }
}
