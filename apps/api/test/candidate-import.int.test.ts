// `candidate-import` işi (ADM-17): gerçek PostgreSQL, app_worker rolü. Zamanı gelen kurallar sırayla çalışır, kuralın hatası
// diğerini durdurmaz, tekrar çalıştırma aynı adayı ikinci kez açmaz; iş araştırma tablolarını okuyamaz.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { CandidateImportHandler } from '../src/modules/catalog/candidate-import.handler.js';
import { loadWorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';

let worker: ReturnType<typeof createDatabase>;
let job: CandidateImportHandler;
const clear = async (): Promise<void> => {
  for (const table of ['candidate', 'import_rule', 'source_place']) await asOwner(`DELETE FROM research.${table}`);
  await asOwner('UPDATE research.source SET release = NULL, loaded_at = NULL, place_count = 0');
};
const place = (id: string, name: string, code: string) =>
  asOwner(
    `INSERT INTO research.source_place (source, external_id, name, codes, confidence, location, release)
     VALUES ('overture', $1, $2, ARRAY[$3], 0.9, ext.ST_SetSRID(ext.ST_MakePoint(30.15, 40.62), 4326)::ext.geography, 'deneme')`,
    [id, name, code],
  );
const rule = (name: string, code: string, due: string) =>
  asOwner(
    `INSERT INTO research.import_rule (name, source, region_id, category, codes, active, next_run_at, created_by_admin_id, updated_by_admin_id)
     VALUES ($1, 'overture', $2, 'accommodation', ARRAY[$3], true, now() + $4::interval, $5, $5)`,
    [name, S.regionSapancaKartepe, code, due, S.adminSubmitter],
  );

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv({ MAIL_FILE_DIR: join(await mkdtemp(join(tmpdir(), 'travel-aday-')), 'mail') });
  worker = createDatabase(loadWorkerConfig().databaseUrl, 'worker');
  job = new CandidateImportHandler(worker.db, new JobRegistry());
  await clear();
});
after(async () => {
  await clear();
  await worker.db.destroy();
});

test('kaynak yüklenmemişse kural "veri yok" diye kaydedilir; yüklenince zamanı gelen kurallar çalışır, gelmeyen beklemede kalır', async () => {
  await rule('Bir', 'kod_bir', '-2 hours');
  await rule('İki', 'kod_iki', '-1 hours');
  await rule('Sonra', 'kod_bir', '3 hours');
  assert.deepEqual(await job.run(), { rules: 2, failed: 0, added: 0, duplicates: 0 });
  assert.deepEqual(await asOwner('SELECT DISTINCT status FROM research.import_run'), [{ status: 'no_source' }]);

  await place('w1', 'Birinci Yer', 'kod_bir');
  await place('w2', 'birinci  yer', 'kod_bir');
  await place('w3', 'Üçüncü Yer', 'kod_iki');
  await asOwner(`UPDATE research.source SET release = 'deneme', loaded_at = now(), place_count = 3`);
  assert.deepEqual(await job.run(), { rules: 0, failed: 0, added: 0, duplicates: 0 }, 'sırası gelmeden çalışmaz');
  await asOwner(`UPDATE research.import_rule SET next_run_at = now() - interval '1 minute' WHERE name IN ('Bir', 'İki')`);
  assert.deepEqual(await job.run(), { rules: 2, failed: 0, added: 2, duplicates: 1 });
  await asOwner(`UPDATE research.import_rule SET next_run_at = now() - interval '1 minute' WHERE name <> 'Sonra'`);
  assert.deepEqual(await job.run(), { rules: 2, failed: 0, added: 0, duplicates: 0 }, 'aynı yer ikinci kez aday olmaz');
  assert.equal((await asOwner('SELECT 1 FROM research.candidate')).length, 3);
  // Kendiliğinden tesis açılmaz.
  assert.deepEqual(await asOwner(`SELECT 1 FROM catalog.place WHERE name IN ('Birinci Yer', 'Üçüncü Yer')`), []);
});

test('iki worker aynı anda çalışınca kural bir kez çalışır', async () => {
  await asOwner(`UPDATE research.import_rule SET next_run_at = now() - interval '1 minute'`);
  await asOwner('DELETE FROM research.import_run');
  const both = await Promise.all([job.run(), job.run()]);
  assert.equal(both[0].rules + both[1].rules, 3);
  assert.equal((await asOwner('SELECT 1 FROM research.import_run')).length, 3);
});
