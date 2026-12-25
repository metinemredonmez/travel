// `ai-reference` (gece 02:35; AI-S, 42 §2). Etiket sözlüğü, ilçe ve bölge listesi, tatil takvimi ile maskeleme sözlüklerinden imzalı
// referans paketini üretir ve ai'nin okuduğu yere yazar. worker yalnız yayın görünümlerinin gereken sütunlarını okur
// (packages/db/grants.sql; DAT-04): ham katalog tabloları, koordinat ya da sınır poligonu okunmaz.
// - İçerik ve imza anahtarı değişmediyse dosya yeniden yazılmaz (sürüm içerikten türetilir).
// - Yazma atomik: aynı dizinde geçici dosya, sonra yeniden adlandırma; ai yarım dosya okumaz.
// - Aktarım `none` ise (nesne deposu seçilene kadar staging/prod) iş hiçbir şey yazmaz.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { WorkerConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { DATABASE, WORKER_CONFIG } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry, PermanentJobError } from '../../platform/worker/jobs.js';
import { buildPayload, REFERENCE_FILE, type ReferenceSources, seal, versionOf } from './reference-package.js';

export type ReferenceRun = { status: 'disabled' } | { status: 'written' | 'unchanged'; version: string };

@Injectable()
export class AiReferenceHandler implements JobHandler<'ai-reference'>, OnModuleInit {
  readonly queue = 'ai-reference' as const;

  private readonly logger = new Logger('AiReference');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const r = await this.run();
    if (r.status !== 'disabled') this.logger.log({ event: `ai.reference.${r.status}`, version: r.version });
  }

  async run(now: Date = new Date()): Promise<ReferenceRun> {
    const target = this.config.aiReference;
    if (target.transport === 'none') return { status: 'disabled' };
    const { payload, version } = buildPayload(await this.sources(), now);
    const path = join(target.dir, REFERENCE_FILE);
    const existing = await readFile(path, 'utf8').catch(() => null);
    if (existing !== null && versionOf(existing, target.signingKey) === version) return { status: 'unchanged', version };
    await mkdir(target.dir, { recursive: true });
    const tmp = join(target.dir, `.${REFERENCE_FILE}.${process.pid}.tmp`);
    await writeFile(tmp, seal(payload, target.signingKey), { mode: 0o644 });
    await rename(tmp, path);
    return { status: 'written', version };
  }

  private async sources(): Promise<ReferenceSources> {
    const tags = await sql<{ code: string; tag_group: string; label_tr: string; vocabulary_version: number }>`
      SELECT code, tag_group, label_tr, vocabulary_version FROM catalog.v_published_tag`.execute(this.db);
    const first = tags.rows[0];
    // Etiket sözlüğü olmadan paket anlamsız: eski paket ai'de kalır, iş yeniden denenmez.
    if (first === undefined) throw new PermanentJobError('no_tags');
    const districts = await sql<{ id: string; province_name: string; district_name: string }>`
      SELECT id, province_name, district_name FROM geo.v_district`.execute(this.db);
    const regions = await sql<{ id: string; slug: string; name: string }>`
      SELECT id, slug, name FROM catalog.v_published_region`.execute(this.db);
    const holidays = await sql<{ id: string; name_tr: string; kind: 'national' | 'religious' | 'administrative'; starts_on: string; ends_on: string }>`
      SELECT id, name_tr, kind, starts_on::text AS starts_on, ends_on::text AS ends_on FROM catalog.v_holiday`.execute(this.db);
    return {
      tagVocabularyVersion: first.vocabulary_version,
      tags: tags.rows.map((t) => ({ code: t.code, group: t.tag_group, labelTr: t.label_tr })),
      districts: districts.rows.map((d) => ({ id: d.id, province: d.province_name, district: d.district_name })),
      regions: regions.rows.map((r) => ({ id: r.id, slug: r.slug, name: r.name })),
      holidays: holidays.rows.map((h) => ({ id: h.id, name: h.name_tr, kind: h.kind, startDate: h.starts_on, endDate: h.ends_on })),
    };
  }
}
