// `media-sweep` (10 dakikada bir; ADM-03, FIL-01, RES-01). Her adım kendi içinde idempotent:
// 1. Terk edilen yükleme: bileti biteli bir saat olmuş ve tamamlanmamış kayıt kapanır (`deleted_at`).
// 2. Takılan tarama: yüklemesi tamamlanıp 15 dakikadır karar almamış kayıt yeniden kuyruğa girer (saatte bir kez).
// 3. Dosya temizliği: silinen ve reddedilen kayıtların dosyaları depodan kaldırılır, satır denetim için kalır.
// 4. Karantina artığı: bir saatten eski olup bekleyen bir kayda ait olmayan dosya silinir.
// 5. Yarım dosya: yazarken kesilen geçici dosyalar (`.part`) üç alandan da silinir. `media` ve `evidence` içinde satırı
//    olmayan bütün dosya kendiliğinden silinmez: veritabanı eski bir yedekten dönmüşse o dosya tek kopya olabilir.
// 6. Eksik yayın boyu: sitenin kullandığı küçük boyları olmayan temiz fotoğraf yeniden kuyruğa girer (saatte bir kez).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { JOB_PUBLISHER, type JobPublisher } from '../../platform/worker/bull.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { finalKeyOf, MEDIA_STORE, type MediaStore, variantKeyOf } from './media-store.js';
import { type MediaMime, PHOTO_SIZES, type PhotoSize } from './media-types.js';

const LIMIT = 200;
const SIZES = Object.keys(PHOTO_SIZES) as PhotoSize[];
const ORPHAN_LIMIT = 1_000;
/** Bir çalışmada dosyası bakılacak en çok fotoğraf ve sıraya girecek en çok iş. */
const SIZE_CHECK_LIMIT = 5_000;
const SIZE_JOB_LIMIT = 50;
const HOUR_MS = 3_600_000;

export interface MediaSweepResult {
  abandoned: number;
  requeued: number;
  removed: number;
  orphans: number;
  partials: number;
  /** Yayın boyu eksik olduğu için sıraya giren fotoğraf. */
  resized: number;
}

@Injectable()
export class MediaSweepHandler implements JobHandler<'media-sweep'>, OnModuleInit {
  readonly queue = 'media-sweep' as const;

  private readonly logger = new Logger('MediaSweep');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(MEDIA_STORE) private readonly store: MediaStore,
    @Inject(JOB_PUBLISHER) private readonly publisher: JobPublisher,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const result = await this.run();
    if (Object.values(result).some((n) => n > 0)) this.logger.log({ event: 'media.sweep', ...result });
  }

  async run(): Promise<MediaSweepResult> {
    const abandoned = await sql<{ id: string }>`UPDATE media.media SET deleted_at = now(), updated_at = now(), version = version + 1
        WHERE id IN (SELECT id FROM media.media WHERE state = 'pending' AND uploaded_at IS NULL AND deleted_at IS NULL AND files_removed_at IS NULL
                       AND coalesce(upload_expires_at, created_at) < now() - interval '1 hour' ORDER BY created_at LIMIT ${LIMIT})
          AND uploaded_at IS NULL AND deleted_at IS NULL RETURNING id`.execute(this.db);

    const stuck = await sql<{ id: string }>`SELECT id FROM media.media WHERE state = 'pending' AND deleted_at IS NULL AND files_removed_at IS NULL
        AND uploaded_at < now() - interval '15 minutes' ORDER BY created_at LIMIT ${LIMIT}`.execute(this.db);
    // Saat dilimi iş kimliğine girer: aynı saatte ikinci ekleme yok sayılır, ölen iş sonraki saatte yeniden denenir.
    const slot = Math.floor(Date.now() / HOUR_MS);
    for (const { id } of stuck.rows) {
      await this.publisher.add('media-process', 'media.requeue', { mediaId: id }, { jobId: `media-sweep-${id}-${slot}` });
    }

    const removed = await this.removeFiles();
    const orphans = await this.removeOrphans();
    const partials = await this.store.removePartials(HOUR_MS);
    const resized = await this.requeueMissingSizes(slot);
    return { abandoned: abandoned.rows.length, requeued: stuck.rows.length, removed, orphans, partials, resized };
  }

  private async requeueMissingSizes(slot: number): Promise<number> {
    const r = await sql<{ id: string; final_key: string }>`SELECT id, final_key FROM media.media
        WHERE kind = 'place_photo' AND state = 'clean' AND final_key IS NOT NULL AND deleted_at IS NULL AND files_removed_at IS NULL
        ORDER BY created_at DESC LIMIT ${SIZE_CHECK_LIMIT}`.execute(this.db);
    let queued = 0;
    for (const { id, final_key: key } of r.rows) {
      if (queued >= SIZE_JOB_LIMIT) break;
      const have = await Promise.all(SIZES.map((size) => this.store.has('media', variantKeyOf(key, size))));
      // Asıl dosya da yoksa üretilecek bir şey yok (depo geri yüklenmemiş).
      if (have.every(Boolean) || !(await this.store.has('media', key))) continue;
      await this.publisher.add('media-process', 'media.requeue', { mediaId: id }, { jobId: `media-sizes-${id}-${slot}` });
      queued++;
    }
    return queued;
  }

  private async removeFiles(): Promise<number> {
    const r = await sql<{ id: string; quarantine_key: string; final_key: string | null; declared_mime: MediaMime }>`
      SELECT id, quarantine_key, final_key, declared_mime FROM media.media
       WHERE files_removed_at IS NULL AND (deleted_at IS NOT NULL OR state = 'rejected') ORDER BY created_at LIMIT ${LIMIT}`.execute(this.db);
    let removed = 0;
    for (const row of r.rows) {
      try {
        await this.store.remove('quarantine', row.quarantine_key);
        // Kalıcı dosya yazılıp kararı kaydedilemeden silinmiş olabilir: anahtar satırda yoksa türetilir.
        const finalKey = row.final_key ?? finalKeyOf(row.quarantine_key, row.declared_mime);
        await this.store.remove('media', finalKey);
        await this.store.remove('evidence', finalKey);
        // Sitenin kullandığı boylar da gider: hakkı geri çekilen fotoğraf hiçbir boyda kalmaz (FIL-04).
        for (const size of SIZES) await this.store.remove('media', variantKeyOf(finalKey, size));
      } catch (err) {
        // Bir dosyanın silinememesi öbürlerini durdurmaz; satır işaretlenmediği için sonraki çalışma yeniden dener.
        this.logger.error({ event: 'media.remove_failed', mediaId: row.id, code: (err as NodeJS.ErrnoException).code ?? (err as Error).name });
        continue;
      }
      await sql`UPDATE media.media SET files_removed_at = now() WHERE id = ${row.id}::uuid AND files_removed_at IS NULL`.execute(this.db);
      removed++;
    }
    return removed;
  }

  private async removeOrphans(): Promise<number> {
    const keys = await this.store.olderThan('quarantine', HOUR_MS, ORPHAN_LIMIT);
    if (keys.length === 0) return 0;
    const live = await sql<{ quarantine_key: string }>`SELECT quarantine_key FROM media.media
        WHERE quarantine_key = ANY (${keys}::text[]) AND state = 'pending' AND files_removed_at IS NULL`.execute(this.db);
    const keep = new Set(live.rows.map((x) => x.quarantine_key));
    const orphans = keys.filter((k) => !keep.has(k));
    for (const key of orphans) await this.store.remove('quarantine', key);
    return orphans.length;
  }
}
