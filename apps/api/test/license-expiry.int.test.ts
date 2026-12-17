// `license-expiry` işi (41 §4.1 katman 3, ADM-02 AC2): gerçek PostgreSQL, app_worker rolü. Süresi geçen
// belgeyle yayında kalan tesis askıya alınır; olay ve denetim aynı transaction'da; 150. gün görevi belge
// sürümü başına bir kez açılır; tekrar çalıştırma hiçbir şey değiştirmez.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { LicenseExpiryHandler } from '../src/modules/catalog/license-expiry.handler.js';
import { AuditRecorder } from '../src/platform/audit.js';
import { loadWorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import { type EventType, validateEventPayload } from '../src/platform/events.js';
import { Outbox } from '../src/platform/outbox.js';
import { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';

let worker: ReturnType<typeof createDatabase>;
let handler: LicenseExpiryHandler;

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv({ MAIL_FILE_DIR: join(await mkdtemp(join(tmpdir(), 'travel-license-')), 'mail') });
  const config = loadWorkerConfig();
  worker = createDatabase(config.databaseUrl, 'worker');
  handler = new LicenseExpiryHandler(worker.db, new Outbox(), new AuditRecorder(), new JobRegistry());
  // Önceki çalıştırmaların görevleri ve olayları sonucu etkilemesin.
  await asOwner('UPDATE platform.outbox SET published_at = now() WHERE published_at IS NULL');
});

after(async () => {
  await asOwner('UPDATE platform.outbox SET published_at = now() WHERE published_at IS NULL');
  await worker.db.destroy();
});

interface Event {
  event_type: EventType;
  payload: Record<string, unknown>;
}

const events = (ids: string[]) =>
  asOwner<Event>(
    `SELECT event_type, payload FROM platform.outbox
      WHERE published_at IS NULL AND aggregate_id = ANY($1::uuid[]) ORDER BY created_at, event_type`,
    [ids],
  );

const currentLicense = async (placeId: string) => {
  const [r] = await asOwner<{ id: string; verification_status: string; expires_at: Date }>(
    'SELECT id, verification_status, expires_at FROM catalog.license WHERE place_id = $1 AND superseded_at IS NULL',
    [placeId],
  );
  if (!r) throw new Error('belge yok');
  return r;
};

test('süresi geçen belge: belge expired, tesis suspended, olay + denetim; 150. gün görevi bir kez', async () => {
  // Denetim kaydı yalnız eklenir; yeniden kullanılan test veritabanında önceki koşuların satırları sayılmasın.
  const [{ startedAt } = { startedAt: new Date() }] = await asOwner<{ startedAt: Date }>('SELECT now() AS "startedAt"');
  // Glamping belgesi 1,5 saniye sonra 180. gününü dolduracak: yayın kısıtı commit anında geçer.
  await asOwner(
    `UPDATE catalog.license SET verified_at = now() - interval '180 days' + interval '1500 milliseconds'
      WHERE place_id = $1 AND superseded_at IS NULL`,
    [S.placeGlamping],
  );
  const glamping = await currentLicense(S.placeGlamping);
  const camp = await currentLicense(S.placeCamp);
  // Meşru durum: henüz hiçbir şey süresi geçmemiş; kamp belgesi 160 günlük (görev zamanı geldi).
  await new Promise((r) => setTimeout(r, 2_000));

  const first = await handler.run();
  assert.deepEqual(first, { expired: 1, suspended: 1, tasksOpened: 1 });

  assert.equal((await currentLicense(S.placeGlamping)).verification_status, 'expired');
  const [place] = await asOwner<{ status: string; suspension_reason: string; suspended: boolean }>(
    'SELECT status, suspension_reason, suspended_at IS NOT NULL AS suspended FROM catalog.place WHERE id = $1',
    [S.placeGlamping],
  );
  assert.deepEqual(place, { status: 'suspended', suspension_reason: 'license_expired', suspended: true });
  // Diğer tesisler yerinde.
  const others = await asOwner<{ status: string }>(
    'SELECT DISTINCT status FROM catalog.place WHERE id = ANY($1::uuid[])',
    [[S.placeBungalow, S.placeCamp, S.placeAtv]],
  );
  assert.deepEqual(others.map((o) => o.status), ['published']);

  const ev = await events([glamping.id, S.placeGlamping, camp.id]);
  assert.deepEqual(
    ev.map((e) => [e.event_type, e.payload]),
    [
      ['license.expired', { licenseId: glamping.id, placeId: S.placeGlamping }],
      ['place.unpublished', { placeId: S.placeGlamping, reason: 'license_expired' }],
      ['license.expiring', { licenseId: camp.id, placeId: S.placeCamp, expiresAt: camp.expires_at.toISOString() }],
    ],
  );
  for (const e of ev) assert.deepEqual(validateEventPayload(e.event_type, e.payload), [], e.event_type);

  const audit = await asOwner<{ action: string; actor_kind: string; actor_id: string | null; outcome: string }>(
    `SELECT action, actor_kind, actor_id, outcome FROM platform.audit_log
      WHERE object_id = ANY($1::uuid[]) AND occurred_at >= $2 ORDER BY action`,
    [[glamping.id, S.placeGlamping], startedAt],
  );
  assert.deepEqual(audit, [
    { action: 'catalog.license.expire', actor_kind: 'worker', actor_id: null, outcome: 'success' },
    { action: 'catalog.place.suspend', actor_kind: 'worker', actor_id: null, outcome: 'success' },
  ]);

  const tasks = await asOwner<{ subject_id: string; status: string; on_deadline: boolean }>(
    `SELECT subject_id, status, hard_deadline_at = $2 AS on_deadline FROM catalog.freshness_task
      WHERE place_id = $1 AND field = 'license'`,
    [S.placeCamp, camp.expires_at],
  );
  assert.deepEqual(tasks, [{ subject_id: camp.id, status: 'open', on_deadline: true }]);

  // Tekrar çalıştırma: değişiklik yok, yeni olay yok.
  assert.deepEqual(await handler.run(), { expired: 0, suspended: 0, tasksOpened: 0 });
  assert.equal((await events([glamping.id, S.placeGlamping, camp.id])).length, 3);

  // Admin görevi kapatsa da aynı belge sürümü için görev saatlik yeniden açılmaz.
  await asOwner(
    `UPDATE catalog.freshness_task SET status = 'done', completed_at = now(), completed_by_admin_id = $2
      WHERE place_id = $1 AND field = 'license'`,
    [S.placeCamp, S.adminVerifier],
  );
  assert.deepEqual(await handler.run(), { expired: 0, suspended: 0, tasksOpened: 0 });
});

test('askıdaki tesisin belgesi süresi geçince yalnız belge expired olur; tesis olayı yok', async () => {
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await asOwner('UPDATE platform.outbox SET published_at = now() WHERE published_at IS NULL');
  await asOwner(
    "UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'ops' WHERE id = $1",
    [S.placeBungalow],
  );
  await asOwner(
    `UPDATE catalog.license SET verified_at = now() - interval '180 days' + interval '300 milliseconds'
      WHERE place_id = $1 AND superseded_at IS NULL`,
    [S.placeBungalow],
  );
  const license = await currentLicense(S.placeBungalow);
  await new Promise((r) => setTimeout(r, 600));
  const result = await handler.run();
  assert.equal(result.expired, 1);
  assert.equal(result.suspended, 0);
  const ev = await events([license.id, S.placeBungalow]);
  assert.deepEqual(ev.map((e) => e.event_type), ['license.expired']);
  const [place] = await asOwner<{ suspension_reason: string }>('SELECT suspension_reason FROM catalog.place WHERE id = $1', [S.placeBungalow]);
  assert.equal(place?.suspension_reason, 'ops');
  // Fikstürü sonraki dosyalar için geri yükle.
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
});
