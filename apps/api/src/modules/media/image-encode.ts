// Görselin çözülüp yeniden kodlanması (ADM-03; FIL-01, FIL-02, RES-01). Yalnız yalıtılmış süreçte yüklenir: üretimde ayrı
// kullanıcılı, ağsız systemd birimi (image-service.ts, G-111), geliştirmede Node izin modelli alt süreç (image-child.ts).
// Yalnız JPEG, PNG ve WebP çözücüleri açık; öteki biçimlerin (SVG, TIFF, HEIF, PDF…) çözücüleri kapalı.
import sharp from 'sharp';
import { MAX_MEDIA_BYTES, MAX_PIXELS, MAX_SIDE, MAX_VARIANT_BYTES, type MediaMime, type RejectReason } from './media-types.js';

sharp.cache(false);
sharp.concurrency(1);
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({ operation: ['VipsForeignLoadJpegBuffer', 'VipsForeignLoadPngBuffer', 'VipsForeignLoadWebpBuffer'] });

export interface ImageJob {
  bytes: Uint8Array;
  mime: MediaMime;
  /** Ayrıca üretilecek boylar (en uzun kenar); kanıtta boş. */
  sizes: number[];
}

export type ImageReply = { ready: true } | { bytes: Uint8Array; width: number; height: number; variants: Uint8Array[] } | { reject: RejectReason };

const FORMAT: Record<MediaMime, string> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };

export async function reencode(job: ImageJob): Promise<ImageReply> {
  const input = Buffer.from(job.bytes.buffer, job.bytes.byteOffset, job.bytes.byteLength);
  try {
    // Boyut önce yalnız başlıktan okunur: çok büyük görüntü hiç çözülmez.
    const head = await sharp(input, { limitInputPixels: false }).metadata();
    if (head.format !== FORMAT[job.mime]) return { reject: 'signature_mismatch' };
    if (head.width > MAX_SIDE || head.height > MAX_SIDE || head.width * head.height > MAX_PIXELS[job.mime]) return { reject: 'dimensions' };
    // Yön bilgisi piksellere işlenir, renkler sRGB'ye çevrilir; EXIF (konum dahil), ICC, XMP ve IPTC çıktıya yazılmaz.
    const image = sharp(input, { limitInputPixels: MAX_PIXELS[job.mime], failOn: 'error' }).autoOrient();
    const encoded =
      job.mime === 'image/jpeg' ? image.jpeg({ quality: 88 }) : job.mime === 'image/png' ? image.png({ compressionLevel: 8 }) : image.webp({ quality: 88 });
    const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
    if (data.length > MAX_MEDIA_BYTES) return { reject: 'too_large' };
    const after = await sharp(data).metadata();
    if (after.exif !== undefined || after.icc !== undefined || after.xmp !== undefined || after.iptc !== undefined || after.orientation !== undefined) {
      return { reject: 'decode_failed' };
    }
    // Boylar temizlenmiş çıktıdan üretilir; küçük görüntü büyütülmez. Sırayla: aynı anda tek görüntü bellekte açılır.
    const variants: Uint8Array[] = [];
    for (const side of job.sizes) {
      const small = await sharp(data, { limitInputPixels: MAX_PIXELS[job.mime] })
        .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();
      if (small.length > MAX_VARIANT_BYTES) return { reject: 'too_large' };
      variants.push(small);
    }
    return { bytes: data, width: info.width, height: info.height, variants };
  } catch {
    return { reject: 'decode_failed' };
  }
}
