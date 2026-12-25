// Medya deposu (ADM-03; FIL-01, FIL-02, FIL-04). Dosyalar web kökünün dışında, sunucunun kendi diskinde durur; küçük
// arayüz sayesinde ileride S3 uyumlu depoya geçmek yalnız yeni bir uygulama ister.
//
// - Üç alan: `quarantine` (taranmamış yükleme; hiçbir uçtan sunulmaz), `media` (temiz tesis fotoğrafı), `evidence`
//   (kanıt ve hak belgesi; `media` alanına hiç gitmez).
// - Anahtarı yalnız sunucu üretir (rastgele, onaltılık). Dosya adı, uzantı ya da yol parçası istekten gelmez; yine de her
//   erişimde biçim ve kökün dışına çıkmama denetlenir, son bileşende sembolik bağ izlenmez.
// - Yazma atomik: yanındaki geçici dosyaya akışla yazılır, diske işlenir (fsync), sonra yeniden adlandırılır. Yarım dosya
//   hiçbir zaman asıl adıyla görünmez.
// - Dosyalar 0600, dizinler 0700: yalnız uygulama kullanıcısı okur; çalıştırma izni yoktur.
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { type FileHandle, mkdir, open, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { type MediaMime, PHOTO_SIZES, type PhotoSize } from './media-types.js';

export const MEDIA_STORE = Symbol('MEDIA_STORE');

export const BUCKETS = ['quarantine', 'media', 'evidence'] as const;
export type Bucket = (typeof BUCKETS)[number];

/** Bildirilen boyutu aşan akış: yazma orada kesilir. */
export class MediaTooLargeError extends Error {
  readonly code = 'media_too_large';
}

/** Diskte ayrılan pay doldu: yeni dosya yazılmaz (sunucu başka işler de çalıştırır; RES-01). */
export class MediaStoreFullError extends Error {
  readonly code = 'media_store_full';
}

/** Yazılmış ama henüz görünmeyen dosya: çağıran boyutu ve özeti denetler, sonra yerine koyar ya da atar. */
export interface StagedFile {
  sizeBytes: number;
  sha256: Buffer;
  commit(): Promise<void>;
  discard(): Promise<void>;
}

export interface StoredFile {
  sizeBytes: number;
  stream: Readable;
}

export interface MediaStore {
  /** `source` akışla yazılır; `maxBytes` aşılırsa `MediaTooLargeError`. */
  stage(bucket: Bucket, key: string, source: AsyncIterable<Uint8Array>, maxBytes: number): Promise<StagedFile>;
  /** Bütün dosya; yoksa null, `maxBytes` aşılıyorsa `MediaTooLargeError`. */
  read(bucket: Bucket, key: string, maxBytes: number): Promise<Buffer | null>;
  open(bucket: Bucket, key: string): Promise<StoredFile | null>;
  /** Belleğe almadan boyut ve özet; dosya yoksa null. */
  digest(bucket: Bucket, key: string): Promise<{ sizeBytes: number; sha256: Buffer } | null>;
  has(bucket: Bucket, key: string): Promise<boolean>;
  /** Yoksa sessizce geçer. */
  remove(bucket: Bucket, key: string): Promise<void>;
  /** `ageMs`'ten eski dosyaların anahtarları; yarım kalmış geçici dosyalar listeye girmez. */
  olderThan(bucket: Bucket, ageMs: number, limit: number): Promise<string[]>;
  /** Yazma sırasında yarım kalmış, `ageMs`'ten eski geçici dosyaları bütün alanlardan siler; sayısını döner. */
  removePartials(ageMs: number): Promise<number>;
}

const KEY = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+){0,5}(?:\.(?:jpg|png|webp))?$/;
const PARTIAL = '.part';
const EXTENSION: Record<MediaMime, 'jpg' | 'png' | 'webp'> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
/** Diskte her zaman boş kalması gereken alan. */
export const MIN_FREE_BYTES = 1024 ** 3;

/** Karantina anahtarı: tahmin edilemez, 192 bit. İlk iki harf dizini böler. */
export function newQuarantineKey(): string {
  const id = randomBytes(24).toString('hex');
  return `${id.slice(0, 2)}/${id}`;
}

/**
 * Temiz dosyanın anahtarı. Karantina anahtarının özetinden türetilir: tahmin edilemez, karantina anahtarını ele vermez ve
 * yarıda kalan iş yeniden denendiğinde aynı dosyanın üstüne yazar (sahipsiz dosya kalmaz).
 */
export function finalKeyOf(quarantineKey: string, mime: MediaMime): string {
  const id = createHash('sha256').update(`travel/media-final/v1\n${quarantineKey}`).digest('hex').slice(0, 48);
  return `${id.slice(0, 2)}/${id}.${EXTENSION[mime]}`;
}

/** Yayın boyunun anahtarı (WebP). Asıl dosyanın anahtarından türetilir: ayrı kayıt tutulmaz, silinince birlikte gider. */
export function variantKeyOf(finalKey: string, size: PhotoSize): string {
  return `${finalKey.replace(/\.(?:jpg|png|webp)$/, '')}-${PHOTO_SIZES[size]}.webp`;
}

export function extensionOf(mime: MediaMime): 'jpg' | 'png' | 'webp' {
  return EXTENSION[mime];
}

function missing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code;
  // ELOOP: son bileşen sembolik bağ (izlenmez); ENOTDIR: yol dizin değil. İkisi de "dosya yok" sayılır.
  return code === 'ENOENT' || code === 'ELOOP' || code === 'ENOTDIR';
}

/**
 * Dizin ve dosya izni: öteki kullanıcılara kapalı; gruba açık (G-111: panel, worker ve api ayrı kullanıcıdır, yüklenen
 * dosyaları ortak grupla paylaşır). Tek kullanıcılı kurulumda umask (022) gruba yazmayı da kapatır.
 */
const DIR_MODE = 0o770;
const FILE_MODE = 0o660;

export class FileMediaStore implements MediaStore {
  private readonly root: string;

  constructor(
    root: string,
    private readonly minFreeBytes: number = MIN_FREE_BYTES,
  ) {
    this.root = resolve(root);
  }

  async stage(bucket: Bucket, key: string, source: AsyncIterable<Uint8Array>, maxBytes: number): Promise<StagedFile> {
    const target = this.path(bucket, key);
    await mkdir(dirname(target), { recursive: true, mode: DIR_MODE });
    const disk = await statfs(dirname(target));
    if (disk.bavail * disk.bsize < this.minFreeBytes + maxBytes) throw new MediaStoreFullError('media_store_full');
    const partial = `${target}.${randomBytes(8).toString('hex')}${PARTIAL}`;
    const discard = (): Promise<void> => rm(partial, { force: true });
    const file = await open(partial, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, FILE_MODE);
    const hash = createHash('sha256');
    let sizeBytes = 0;
    try {
      for await (const chunk of source) {
        sizeBytes += chunk.byteLength;
        if (sizeBytes > maxBytes) throw new MediaTooLargeError('media_too_large');
        hash.update(chunk);
        await writeAll(file, chunk);
      }
      await file.sync();
    } catch (err) {
      await file.close().catch(() => undefined);
      await discard();
      throw err;
    }
    await file.close();
    return {
      sizeBytes,
      sha256: hash.digest(),
      commit: async () => {
        await rename(partial, target);
        await syncDirectory(dirname(target));
      },
      discard,
    };
  }

  async read(bucket: Bucket, key: string, maxBytes: number): Promise<Buffer | null> {
    const file = await this.openFile(bucket, key);
    if (file === null) return null;
    try {
      const { size } = await file.stat();
      if (size > maxBytes) throw new MediaTooLargeError('media_too_large');
      return await file.readFile();
    } finally {
      await file.close();
    }
  }

  async open(bucket: Bucket, key: string): Promise<StoredFile | null> {
    const file = await this.openFile(bucket, key);
    if (file === null) return null;
    try {
      const { size } = await file.stat();
      // Akış bitince ya da kapatılınca dosya da kapanır (createReadStream varsayılanı).
      return { sizeBytes: size, stream: file.createReadStream() };
    } catch (err) {
      await file.close();
      throw err;
    }
  }

  async digest(bucket: Bucket, key: string): Promise<{ sizeBytes: number; sha256: Buffer } | null> {
    const stored = await this.open(bucket, key);
    if (stored === null) return null;
    const hash = createHash('sha256');
    let sizeBytes = 0;
    for await (const chunk of stored.stream as AsyncIterable<Buffer>) {
      hash.update(chunk);
      sizeBytes += chunk.length;
    }
    return { sizeBytes, sha256: hash.digest() };
  }

  async has(bucket: Bucket, key: string): Promise<boolean> {
    const info = await stat(this.path(bucket, key)).catch(() => null);
    return info?.isFile() === true;
  }

  async remove(bucket: Bucket, key: string): Promise<void> {
    await rm(this.path(bucket, key), { force: true });
  }

  async olderThan(bucket: Bucket, ageMs: number, limit: number): Promise<string[]> {
    const base = join(this.root, bucket);
    const before = Date.now() - ageMs;
    const keys: string[] = [];
    for (const dir of await list(base)) {
      for (const name of await list(join(base, dir))) {
        if (keys.length >= limit) return keys;
        const full = join(base, dir, name);
        const info = await stat(full).catch(() => null);
        if (info === null || !info.isFile() || info.mtimeMs > before) continue;
        if (KEY.test(`${dir}/${name}`)) keys.push(`${dir}/${name}`);
      }
    }
    return keys;
  }

  async removePartials(ageMs: number): Promise<number> {
    const before = Date.now() - ageMs;
    let removed = 0;
    for (const bucket of BUCKETS) {
      const base = join(this.root, bucket);
      for (const dir of await list(base)) {
        for (const name of await list(join(base, dir))) {
          if (!name.endsWith(PARTIAL)) continue;
          const full = join(base, dir, name);
          const info = await stat(full).catch(() => null);
          if (info === null || !info.isFile() || info.mtimeMs > before) continue;
          await rm(full, { force: true });
          removed += 1;
        }
      }
    }
    return removed;
  }

  private async openFile(bucket: Bucket, key: string): Promise<FileHandle | null> {
    let file: FileHandle;
    try {
      file = await open(this.path(bucket, key), constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (err) {
      if (missing(err)) return null;
      throw err;
    }
    if ((await file.stat()).isFile()) return file;
    await file.close();
    return null;
  }

  /** Biçimsiz anahtar ya da kök dışı yol programlama hatasıdır: açıkça durur, dosyaya dokunmaz. */
  private path(bucket: Bucket, key: string): string {
    if (!BUCKETS.includes(bucket) || key.length > 200 || !KEY.test(key)) throw new Error('Geçersiz medya anahtarı');
    const base = join(this.root, bucket);
    const full = resolve(base, key);
    if (!full.startsWith(base + sep)) throw new Error('Geçersiz medya anahtarı');
    return full;
  }
}

async function writeAll(file: FileHandle, chunk: Uint8Array): Promise<void> {
  let at = 0;
  while (at < chunk.byteLength) at += (await file.write(chunk, at, chunk.byteLength - at)).bytesWritten;
}

/** Yeniden adlandırma da diske işlensin. Dizini açamayan dosya sisteminde sessizce geçilir. */
async function syncDirectory(dir: string): Promise<void> {
  try {
    const handle = await open(dir, constants.O_RDONLY);
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // dosyanın kendisi zaten diskte
  }
}

async function list(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch (err) {
    if (missing(err)) return [];
    throw err;
  }
}
