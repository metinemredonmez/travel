// `media-process` (ADM-03; FIL-01, FIL-02): karantinadaki dosya denetlenir, yeniden kodlanır ve temizse kalıcı alana
// geçer. Sıra: boyut ve özet (yüklenen dosya bildirilen dosya mı) → içerik imzası → ayrı alt süreçte yeniden kodlama.
//
// - Karar koşullu geçişle bir kez yazılır (`state = 'pending'`): tekrar çalışan iş sonucu değiştirmez.
// - Dosya kötüyse satır `rejected` ve nedeni sözleşmedeki kümeden; dosyanın kendisi silinir.
// - Alt süreç her denemede çöküyor ya da süreyi aşıyorsa son denemede dosya reddedilir (kapalı kalma). Süreç hiç
//   açılamıyorsa bu dosyanın suçu değildir: satır bekler, süpürme yeniden kuyruğa alır, iş panelde ölü görünür.
// - Temiz bir fotoğraf ikinci kez gelirse yalnız eksik yayın boyları üretilir (süpürme sıraya koyar): boylar bu özellikten
//   önceki fotoğrafta ya da yedekten dönen depoda eksik olabilir. Karar ve kayıt değişmez.
// - Karar worker aktörüyle denetim kaydına yazılır (LOG-01); dosya adı, içerik ya da anahtar loglanmaz.
import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import { AuditRecorder } from '../../platform/audit.js';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobContext, type JobHandler, JobRegistry, PermanentJobError } from '../../platform/worker/jobs.js';
import { ImageProcessError, type ImageResult, MediaImageProcessor } from './image-processor.js';
import { finalKeyOf, MEDIA_STORE, type MediaStore, MediaTooLargeError, variantKeyOf } from './media-store.js';
import { MAX_MEDIA_BYTES, MAX_VARIANT_BYTES, type MediaKind, type MediaMime, PHOTO_SIZES, type PhotoSize, type RejectReason } from './media-types.js';

const SIZES = Object.keys(PHOTO_SIZES) as PhotoSize[];

interface PendingMedia {
  id: string;
  kind: MediaKind;
  state: string;
  quarantine_key: string;
  final_key: string | null;
  declared_mime: MediaMime;
  size_bytes: number;
  sha256: Buffer | null;
  uploaded_at: Date | null;
  deleted_at: Date | null;
}

/** Dosya depoda yok; yeniden denenir (dizin henüz bağlanmamış olabilir). */
class MediaFileMissingError extends Error {
  readonly code = 'media_file_missing';
}

@Injectable()
export class MediaProcessHandler implements JobHandler<'media-process'>, OnModuleInit {
  readonly queue = 'media-process' as const;

  private readonly logger = new Logger('MediaProcess');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(MEDIA_STORE) private readonly store: MediaStore,
    private readonly images: MediaImageProcessor,
    private readonly audit: AuditRecorder,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle({ mediaId }: { mediaId: string }, ctx: Pick<JobContext, 'isFinalAttempt' | 'signal'>): Promise<void> {
    const r = await sql<PendingMedia>`SELECT id, kind, state, quarantine_key, final_key, declared_mime, size_bytes, sha256, uploaded_at, deleted_at
        FROM media.media WHERE id = ${mediaId}::uuid`.execute(this.db);
    const media = r.rows[0];
    if (media === undefined) throw new PermanentJobError('media_unknown');
    if (media.state === 'clean' && media.kind === 'place_photo' && media.deleted_at === null && media.final_key !== null) return this.restoreSizes(media, media.final_key, ctx);
    // Karar verilmiş, silinmiş ya da yüklemesi bitmemiş kayıtta iş yok (tekrar gelen olay, geç kalan süpürme işi).
    if (media.state !== 'pending' || media.deleted_at !== null || media.uploaded_at === null) return;

    const decision = await this.decide(media, ctx);
    const applied = decision.ok ? await this.accept(media, decision) : await this.reject(media, decision.reason);
    if (applied) this.logger.log({ event: 'media.processed', mediaId, kind: media.kind, outcome: decision.ok ? 'clean' : decision.reason });
  }

  private async decide(media: PendingMedia, ctx: Pick<JobContext, 'isFinalAttempt' | 'signal'>): Promise<ImageResult> {
    let bytes: Buffer | null;
    try {
      bytes = await this.store.read('quarantine', media.quarantine_key, MAX_MEDIA_BYTES);
    } catch (err) {
      if (err instanceof MediaTooLargeError) return { ok: false, reason: 'too_large' };
      throw err;
    }
    if (bytes === null) {
      if (ctx.isFinalAttempt) return { ok: false, reason: 'checksum_mismatch' };
      throw new MediaFileMissingError('media_file_missing');
    }
    const digest = createHash('sha256').update(bytes).digest();
    if (bytes.length !== media.size_bytes || media.sha256 === null || !digest.equals(media.sha256)) return { ok: false, reason: 'checksum_mismatch' };
    try {
      // Kanıt siteye çıkmaz: boyu da üretilmez.
      const sizes = media.kind === 'place_photo' ? SIZES.map((s) => PHOTO_SIZES[s]) : [];
      return await this.images.process(bytes, media.declared_mime, ctx.signal, sizes);
    } catch (err) {
      if (err instanceof ImageProcessError && err.phase === 'job' && ctx.isFinalAttempt && !ctx.signal.aborted) return { ok: false, reason: 'decode_failed' };
      throw err;
    }
  }

  /** Yayındaki asıl dosyadan eksik boyları üretir; asıl dosyaya ve satıra dokunmaz. */
  private async restoreSizes(media: PendingMedia, finalKey: string, ctx: Pick<JobContext, 'signal'>): Promise<void> {
    const have = await Promise.all(SIZES.map((s) => this.store.has('media', variantKeyOf(finalKey, s))));
    if (have.every(Boolean)) return;
    const bytes = await this.store.read('media', finalKey, MAX_MEDIA_BYTES);
    if (bytes === null) throw new PermanentJobError('media_file_missing');
    const image = await this.images.process(bytes, media.declared_mime, ctx.signal, SIZES.map((s) => PHOTO_SIZES[s]));
    if (!image.ok) throw new PermanentJobError('media_sizes_failed');
    await this.writeSizes('media', finalKey, image.variants);
    this.logger.log({ event: 'media.sizes_restored', mediaId: media.id });
  }

  private async writeSizes(bucket: 'media' | 'evidence', finalKey: string, variants: Buffer[]): Promise<void> {
    for (const [i, bytes] of variants.entries()) {
      await (await this.store.stage(bucket, variantKeyOf(finalKey, SIZES[i] as PhotoSize), one(bytes), MAX_VARIANT_BYTES)).commit();
    }
  }

  private async accept(media: PendingMedia, image: Extract<ImageResult, { ok: true }>): Promise<boolean> {
    // Kanıt ve hak belgesi `media` alanına hiç yazılmaz (41 §3.11; ADM-02 AC1).
    const photo = media.kind === 'place_photo';
    const bucket = photo ? 'media' : 'evidence';
    const finalKey = finalKeyOf(media.quarantine_key, media.declared_mime);
    // Önce boylar, en son asıl dosya: kayıt "temiz" olduğunda sitenin isteyeceği dosyalar hazırdır.
    await this.writeSizes(bucket, finalKey, image.variants);
    const staged = await this.store.stage(bucket, finalKey, one(image.bytes), MAX_MEDIA_BYTES);
    await staged.commit();
    const applied = await this.db.transaction().execute(async (trx) => {
      const u = await sql<{ id: string }>`UPDATE media.media SET state = 'clean', final_key = ${finalKey}, final_prefix = ${photo ? 'public' : 'private'},
            sniffed_mime = declared_mime, size_bytes = ${image.bytes.length}, width = ${image.width}, height = ${image.height}, exif_stripped = true,
            scanned_at = now(), processed_at = now(), updated_at = now(), version = version + 1
          WHERE id = ${media.id}::uuid AND state = 'pending' AND deleted_at IS NULL RETURNING id`.execute(trx);
      if (u.rows.length === 0) return false;
      await this.record(trx, media, 'media.file.clean', { state: 'clean', width: image.width, height: image.height, sizeBytes: image.bytes.length });
      return true;
    });
    if (!applied && !(await this.isFinal(media.id, finalKey))) {
      await this.store.remove(bucket, finalKey);
      for (const size of SIZES) await this.store.remove(bucket, variantKeyOf(finalKey, size));
    }
    await this.store.remove('quarantine', media.quarantine_key);
    return applied;
  }

  private async reject(media: PendingMedia, reason: RejectReason): Promise<boolean> {
    const applied = await this.db.transaction().execute(async (trx) => {
      const u = await sql<{ id: string }>`UPDATE media.media SET state = 'rejected', reject_reason = ${reason}, scanned_at = now(), updated_at = now(), version = version + 1
          WHERE id = ${media.id}::uuid AND state = 'pending' AND deleted_at IS NULL RETURNING id`.execute(trx);
      if (u.rows.length === 0) return false;
      await this.record(trx, media, 'media.file.reject', { state: 'rejected', reason });
      return true;
    });
    if (applied) {
      await this.store.remove('quarantine', media.quarantine_key);
      await sql`UPDATE media.media SET files_removed_at = now() WHERE id = ${media.id}::uuid AND state = 'rejected'`.execute(this.db);
    }
    return applied;
  }

  /** Aynı işin öteki kopyası bu dosyayı az önce kalıcı yaptı mı (anahtar ikisinde de aynıdır). */
  private async isFinal(id: string, finalKey: string): Promise<boolean> {
    const r = await sql<{ id: string }>`SELECT id FROM media.media WHERE id = ${id}::uuid AND final_key = ${finalKey} AND deleted_at IS NULL`.execute(this.db);
    return r.rows.length > 0;
  }

  private record(trx: Parameters<AuditRecorder['record']>[0], media: PendingMedia, action: string, after: Record<string, unknown>): Promise<unknown> {
    return this.audit.record(trx, {
      actor: { kind: 'worker' },
      action,
      object: { type: 'media', id: media.id },
      outcome: 'success',
      before: { state: 'pending', kind: media.kind },
      after,
    });
  }
}

/** Bellekteki sonuç da depoya akış arayüzünden yazılır. */
async function* one(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield await Promise.resolve(bytes);
}
