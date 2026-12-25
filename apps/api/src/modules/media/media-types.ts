// Medya türleri ve sınırları (ADM-03; 41 §3.11, 43-openapi-admin `AdminMedia`). Yalnız veri: her süreç yükleyebilir.
export const MEDIA_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type MediaMime = (typeof MEDIA_MIMES)[number];

/** `business_document` işletme başvurusunun belgesidir (G-107): yöneticiler yüklemez, her zaman özeldir. */
export const MEDIA_KINDS = ['place_photo', 'license_evidence', 'official_notice_evidence', 'rights_document', 'business_document'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** `media.media.reject_reason` (sözleşmedeki küme). `malware` için tarayıcı yok; hiçbir yerde yazılmaz. */
export const REJECT_REASONS = ['signature_mismatch', 'malware', 'decode_failed', 'too_large', 'dimensions', 'checksum_mismatch'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

/** En büyük dosya: 15 MiB (ADM-03 AC2). Yeniden kodlanan çıktı da bu sınırı aşamaz. */
export const MAX_MEDIA_BYTES = 15 * 1024 * 1024;

/** İşletme belgesinin en büyük dosyası: 10 MiB (G-107). */
export const MAX_BUSINESS_DOCUMENT_BYTES = 10 * 1024 * 1024;

/**
 * Çözülecek en büyük görüntü (RES-01): JPEG 50 milyon piksel (48 MP telefon fotoğrafı sığar), PNG ve WebP 25 milyon;
 * kenar başına 12.000. PNG ve WebP bütün kareyi açık tutar: aynı piksel sayısında JPEG'in yaklaşık iki katı bellek ister.
 */
export const MAX_PIXELS: Record<MediaMime, number> = { 'image/jpeg': 50_000_000, 'image/png': 25_000_000, 'image/webp': 25_000_000 };
export const MAX_SIDE = 12_000;

/**
 * Yayına çıkan fotoğrafın boyları: en uzun kenar, piksel. Asıl dosya 15 MB'a kadar çıkabildiği için siteye yalnız bunlar verilir
 * (RES-01). Sıra küçükten büyüğe.
 */
export const PHOTO_SIZES = { small: 640, large: 1600 } as const;
export type PhotoSize = keyof typeof PHOTO_SIZES;
/** Tek boyun en büyük çıktısı; 1600 piksellik WebP'nin çok üstünde, yalnız güvenlik sınırı. */
export const MAX_VARIANT_BYTES = 3 * 1024 * 1024;

/** İçerik imzası (FIL-01): dosyanın ilk baytlarından tür; tanınmıyorsa null. */
export function sniffMime(bytes: Uint8Array): MediaMime | null {
  const at = (offset: number, expected: readonly number[]): boolean => expected.every((b, i) => bytes[offset + i] === b);
  if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  return null;
}
