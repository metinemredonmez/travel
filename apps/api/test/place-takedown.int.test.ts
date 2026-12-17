// Acil yayından kaldırma (ADM-06 AC2; runbook docs/55 §2): gerçek PostgreSQL, operatör komutunun bağlandığı
// migrator rolüyle. Yayındaki tesis askıya alınır; olay ve denetim aynı işlemde; yayın görünümünden düşer;
// tekrar çalıştırma değişiklik yapmaz; geçersiz girdi veritabanına gitmez; app_api aynı değişikliği yapamaz.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { takedownPlace, validateTakedown } from '../src/modules/catalog/index.js';
import { createDatabase } from '../src/platform/database.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';

let owner: ReturnType<typeof createDatabase>;
let api: ReturnType<typeof createDatabase>;
const reseed = () => seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });

before(async () => {
  await migrateTestDb();
  await reseed();
  owner = createDatabase(testUrls().migrator, 'worker');
  api = createDatabase(testUrls().api, 'api');
});

after(async () => {
  // Diğer testler yayındaki sentetik tesislere dayanır: sentetik veri yeniden kurulur.
  await reseed();
  await owner.db.destroy();
  await api.db.destroy();
});

test('yayındaki tesis askıya alınır, olay ve denetim yazılır, yayın görünümünden düşer; tekrar çalıştırma değişiklik yapmaz', async () => {
  const visible = async () =>
    (await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM catalog.v_published_place WHERE id = $1', [S.placeCafe]))[0]?.n;
  assert.equal(await visible(), '1');

  const r = await takedownPlace(owner.db, { placeId: S.placeCafe, reason: 'official_notice', reference: 'KEP 2026/123' });
  assert.equal(r.outcome, 'suspended');
  assert.equal(await visible(), '0');
  const [place] = await asOwner<{ status: string; suspension_reason: string; suspended: boolean }>(
    'SELECT status, suspension_reason, suspended_at IS NOT NULL AS suspended FROM catalog.place WHERE id = $1',
    [S.placeCafe],
  );
  assert.deepEqual(place, { status: 'suspended', suspension_reason: 'official_notice', suspended: true });
  const events = await asOwner<{ id: string; event_type: string; payload: Record<string, unknown> }>(
    "SELECT id, event_type, payload FROM platform.outbox WHERE aggregate_id = $1 AND event_type = 'place.unpublished' ORDER BY created_at DESC LIMIT 1",
    [S.placeCafe],
  );
  assert.equal(events[0]?.id, r.outcome === 'suspended' ? r.eventId : '');
  assert.deepEqual(events[0]?.payload, { placeId: S.placeCafe, reason: 'official_notice' });
  const [audit] = await asOwner<{ actor_kind: string; reason: string; after: Record<string, unknown> }>(
    "SELECT actor_kind, reason, after FROM platform.audit_log WHERE action = 'catalog.place.takedown' AND object_id = $1 ORDER BY id DESC LIMIT 1",
    [S.placeCafe],
  );
  assert.equal(audit?.actor_kind, 'system');
  assert.equal(audit?.reason, 'official_notice: KEP 2026/123');
  assert.equal(audit?.after.status, 'suspended');

  const again = await takedownPlace(owner.db, { placeId: S.placeCafe, reason: 'official_notice', reference: 'KEP 2026/123' });
  assert.deepEqual(again, { outcome: 'not_published', status: 'suspended' });
  const [n] = await asOwner<{ n: string }>(
    "SELECT count(*)::text AS n FROM platform.outbox WHERE aggregate_id = $1 AND event_type = 'place.unpublished' AND id >= $2",
    [S.placeCafe, r.outcome === 'suspended' ? r.eventId : ''],
  );
  assert.equal(n?.n, '1');
  assert.deepEqual(await takedownPlace(owner.db, { placeId: '01938a70-0000-7000-8000-00000000dead', reason: 'ops', reference: 'deneme' }), {
    outcome: 'not_found',
  });
});

test('geçersiz girdi reddedilir; istemci API rolü tesisi askıya alamaz', async () => {
  assert.ok(validateTakedown({ placeId: 'x', reason: 'ops', reference: 'ok-1' }).some((e) => e.includes('UUID')));
  assert.ok(validateTakedown({ placeId: S.placeTrail, reason: 'license_expired' as never, reference: 'ok-1' }).some((e) => e.includes('--reason')));
  // Başvuru alanına e-posta ya da serbest metin yazılamaz (denetim kaydına gider).
  assert.ok(validateTakedown({ placeId: S.placeTrail, reason: 'ops', reference: 'ad@example.test' }).length > 0);
  assert.ok(validateTakedown({ placeId: S.placeTrail, reason: 'ops', reference: 'x' }).length > 0);
  await assert.rejects(takedownPlace(owner.db, { placeId: S.placeTrail, reason: 'ops', reference: '<script>' }), /--ref/);
  // app_api katalog temel tablosuna yazamaz (40 §8.7): aynı işlev bu rolle reddedilir, durum değişmez.
  await assert.rejects(takedownPlace(api.db, { placeId: S.placeTrail, reason: 'ops', reference: 'deneme-2' }), /permission denied/);
  const [trail] = await asOwner<{ status: string }>('SELECT status FROM catalog.place WHERE id = $1', [S.placeTrail]);
  assert.equal(trail?.status, 'published');
});
