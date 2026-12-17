// Yedek ve geri yükleme doğrulaması (P-10; 40 §14.9; DAT-04, DAT-05, KEY-05). Gerçek PostgreSQL:
// kaynak test veritabanı, hedef ayrı `travel_restore`. pg_dump / pg_restore sunucuyla aynı ana sürümde olmalı (PG_BIN).
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { backup, type BackupKey, type Manifest, parseKey, verify } from '../src/backup.ts';
import { Migrator } from '../src/migrator.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = process.env.DATABASE_URL_MIGRATOR_TEST ?? '';
const apiUrl = process.env.DATABASE_URL_API_TEST ?? '';
if (!source || !apiUrl) throw new Error('DATABASE_URL_MIGRATOR_TEST ve DATABASE_URL_API_TEST gerekli');
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};
const target = process.env.DATABASE_URL_RESTORE_TEST ?? withDb(source, 'travel_restore');
// Yedek ayrı rolle alınır (CI'da backup_agent). Yerelde rol kurulmamışsa migrator (tablo sahibi) kullanılır.
const backupUrl = process.env.DATABASE_URL_BACKUP_TEST ?? source;
// Yerelde istemci araçları sunucudan eski olabilir; Homebrew libpq@18 varsa o kullanılır. CI PG_BIN verir.
const LOCAL_PG18 = '/opt/homebrew/opt/libpq@18/bin';
const tools = { bin: process.env.PG_BIN ?? (existsSync(LOCAL_PG18) ? LOCAL_PG18 : undefined) };
const key: BackupKey = { version: 1, key: randomBytes(32) };
let dir = '';

async function q<T extends pg.QueryResultRow>(url: string, sql: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query<T>(sql, params)).rows;
  } finally {
    await c.end();
  }
}

before(async () => {
  await new Migrator({ connectionString: source, migrationsDir: `${root}migrations`, grantsFile: `${root}grants.sql` }).up();
  dir = await mkdtemp(join(tmpdir(), 'travel-backup-test-'));
  // Etkin bir oturum: geri yükleme sonrası iptal edilmeli (KEY-05).
  const [u] = await q<{ id: string }>(
    source,
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, 'Ece', 'admin_seed') RETURNING id",
    [`yedek.${Date.now().toString(36)}@example.test`],
  );
  await q(
    source,
    `INSERT INTO identity.session (token_hash, kind, user_id, idle_expires_at, absolute_expires_at)
     VALUES ($1, 'user', $2, now() + interval '1 hour', now() + interval '1 day')`,
    [randomBytes(32), u?.id],
  );
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

test('yedek: şifreli dosya ve sırsız manifest; doğrulama ayrı veritabanında sayıları, migration ve yetkileri eşler; oturumlar iptal', async () => {
  const r = await backup({ url: backupUrl, outDir: dir, key, tools });
  const m = r.manifest;
  assert.equal(m.database, 'travel_test');
  assert.equal(m.key.cipher, 'aes-256-gcm');
  assert.ok(m.tables.length > 50 && m.tables.some((t) => t.table === 'identity.session' && t.rows >= 1 && t.rls === false));
  assert.match(m.migration.version, /^\d{4}$/);
  assert.match(m.grantsDigest, /^[0-9a-f]{64}$/);
  // Boş listenin özeti olmamalı: yedek rolü de uygulama rollerinin yetkilerini görür.
  assert.notEqual(m.grantsDigest, createHash('sha256').update('').digest('hex'));
  const raw = await readFile(r.file);
  assert.equal(raw.subarray(0, 7).toString('ascii'), 'TRVBK1\n');
  assert.ok(!raw.includes(Buffer.from('PGDMP')), 'döküm şifresiz');
  assert.ok(!raw.includes(Buffer.from('example.test')), 'e-posta şifresiz');
  const manifestText = await readFile(r.manifestFile, 'utf8');
  assert.ok(!manifestText.includes('example.test') && !manifestText.includes(key.key.toString('base64')));

  const report = await verify({ file: r.file, manifestFile: r.manifestFile, key, targetUrl: target, migrationsDir: `${root}migrations`, tools, keep: true });
  assert.deepEqual(report.problems, []);
  assert.equal(report.ok, true);
  assert.equal(report.restoredInto, 'travel_restore');
  assert.equal(report.tables, m.tables.length);
  assert.ok((report.postRestore?.sessions ?? 0) >= 1);
  assert.equal(typeof report.postRestore?.dueDeletions, 'number');
  const [restored] = await q<{ open: string; revoked: string }>(
    target,
    "SELECT count(*) FILTER (WHERE revoked_at IS NULL)::text AS open, count(*) FILTER (WHERE revoke_reason = 'security')::text AS revoked FROM identity.session",
  );
  assert.equal(restored?.open, '0');
  assert.ok(Number(restored?.revoked) >= 1);
  // Uygulama rolü geri yüklenen veritabanına bağlanamaz (DAT-04).
  await assert.rejects(q(withDb(apiUrl, 'travel_restore'), 'SELECT 1'), /permission denied|not have CONNECT/);
  // Kaynakta oturum açık kalır: sertleştirme yalnız hedefte.
  const [src] = await q<{ open: string }>(source, 'SELECT count(*)::text AS open FROM identity.session WHERE revoked_at IS NULL');
  assert.ok(Number(src?.open) >= 1);
});

test('yedek doğrulaması: değiştirilmiş dosya, değiştirilmiş manifest, yanlış anahtar ve yanlış hedef reddedilir', async () => {
  const r = await backup({ url: backupUrl, outDir: dir, key, tools, now: new Date(Date.now() + 1000) });
  const opts = { file: r.file, manifestFile: r.manifestFile, key, targetUrl: target, migrationsDir: `${root}migrations`, tools };

  // Dosyanın bir baytı değişir: özet tutmaz.
  const raw = await readFile(r.file);
  const flipped = Buffer.from(raw);
  flipped[flipped.length - 40] = (flipped[flipped.length - 40] ?? 0) ^ 0xff;
  const tampered = join(dir, 'bozuk.dump.enc');
  await writeFile(tampered, flipped);
  await assert.rejects(verify({ ...opts, file: tampered }), /özeti manifestle uyuşmuyor/);

  // Özet de güncellenirse GCM etiketi yakalar.
  const manifest = JSON.parse(await readFile(r.manifestFile, 'utf8')) as Manifest;
  const forged = join(dir, 'bozuk.manifest.json');
  await writeFile(forged, JSON.stringify({ ...manifest, file: { ...manifest.file, sha256: createHash('sha256').update(flipped).digest('hex') } }));
  await assert.rejects(verify({ ...opts, file: tampered, manifestFile: forged }), /yedek doğrulanamadı/);

  // Manifestin tarihi değişirse ek doğrulanan veri tutmaz.
  const moved = join(dir, 'tasinmis.manifest.json');
  await writeFile(moved, JSON.stringify({ ...manifest, createdAt: '2020-01-01T00:00:00.000Z' }));
  await assert.rejects(verify({ ...opts, manifestFile: moved }), /yedek doğrulanamadı/);

  await assert.rejects(verify({ ...opts, key: { version: 1, key: randomBytes(32) } }), /yedek doğrulanamadı/);
  await assert.rejects(verify({ ...opts, key: { version: 2, key: key.key } }), /anahtar sürümü/);
  await assert.rejects(verify({ ...opts, targetUrl: source }), /_restore ile bitmeli/);
});

test('yedek rolü yazamaz ve uygulama rolü yedek alamaz', { skip: !process.env.DATABASE_URL_BACKUP_TEST }, async () => {
  await assert.rejects(q(backupUrl, "UPDATE identity.session SET revoke_reason = 'admin' WHERE false"), /read-only transaction/);
  await assert.rejects(q(backupUrl, 'CREATE TABLE identity.yedek_deneme (id int)'), /read-only transaction|permission denied/);
  // RLS'li tabloda bütün satırlar görünür (pg_dump eksik döküm almaz).
  const [all] = await q<{ n: string }>(backupUrl, 'SELECT count(*)::text AS n FROM ledger.payout_info');
  const [own] = await q<{ n: string }>(source, 'SELECT count(*)::text AS n FROM ledger.payout_info');
  assert.equal(all?.n, own?.n);
  // app_api tüm tabloları okuyamaz: yedek almayı denediğinde reddedilir.
  await assert.rejects(backup({ url: apiUrl, outDir: dir, key, tools }), /permission denied|pg_dump/);
});

test('yedek anahtarı: 32 bayt base64 ve geçerli sürüm zorunlu', () => {
  assert.throws(() => parseKey(undefined, '1'), /BACKUP_KEY gerekli/);
  assert.throws(() => parseKey(randomBytes(16).toString('base64'), '1'), /32 bayt/);
  assert.throws(() => parseKey(randomBytes(32).toString('base64'), '0'), /1–65535/);
  assert.equal(parseKey(randomBytes(32).toString('base64'), undefined).version, 1);
});
