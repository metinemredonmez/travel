import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMigrations, loadRollbackGrants, onlyPrivilegeStatements, parseMigration, stripSqlBodies, transactionHostile } from '../src/migrator.ts';

test('up ve down bölümleri ayrıştırılır', () => {
  const m = parseMigration('0007_example.sql', '-- not\n-- migrate:up\nSELECT 1;\n-- migrate:down\nSELECT 2;\n');
  assert.equal(m.version, '0007');
  assert.equal(m.name, 'example');
  assert.equal(m.up, 'SELECT 1;');
  assert.equal(m.down, 'SELECT 2;');
});

test('geçersiz dosya adı ya da eksik bölüm reddedilir', () => {
  assert.throws(() => parseMigration('7_example.sql', '-- migrate:up\nx\n-- migrate:down\n'));
  assert.throws(() => parseMigration('0007_Example.sql', '-- migrate:up\nx\n-- migrate:down\n'));
  assert.throws(() => parseMigration('0007_example.sql', 'SELECT 1;'));
  assert.throws(() => parseMigration('0007_example.sql', '-- migrate:down\nx\n-- migrate:up\ny'));
});

test('depodaki migration dosyaları geçerli ve sıralı', async () => {
  const dir = fileURLToPath(new URL('../migrations', import.meta.url));
  const all = await loadMigrations(dir);
  assert.ok(all.length >= 2);
  assert.deepEqual(
    all.map((m) => m.version),
    [...all.map((m) => m.version)].sort(),
  );
  for (const m of all) assert.ok(m.down.length > 0, `${m.version} için down bölümü yok`);
});

test('tek transaction ile uyumsuz deyimler bulunur; gövde, dize ve yorum içindeki sözcükler sayılmaz (D6-03, OPS-04)', () => {
  const hostile: [string, string][] = [
    ['CREATE INDEX CONCURRENTLY x_idx ON t (a);', 'CONCURRENTLY'],
    ['create unique index concurrently x_idx on t (a);', 'CONCURRENTLY'],
    ['DROP INDEX CONCURRENTLY x_idx;', 'CONCURRENTLY'],
    ['REINDEX (VERBOSE) INDEX CONCURRENTLY x_idx;', 'CONCURRENTLY'],
    ['ALTER TABLE p DETACH PARTITION p1 CONCURRENTLY;', 'CONCURRENTLY'],
    ['VACUUM ANALYZE t;', 'VACUUM'],
    ['CREATE DATABASE x;', 'CREATE/DROP DATABASE'],
    ['ALTER SYSTEM SET work_mem = 1;', 'ALTER SYSTEM'],
    ['REINDEX DATABASE travel;', 'REINDEX SYSTEM/DATABASE'],
    ["ALTER TYPE x ADD VALUE 'b';", 'ALTER TYPE … ADD VALUE'],
    ["ALTER TYPE x ADD VALUE IF NOT EXISTS 'b' AFTER 'a';", 'ALTER TYPE … ADD VALUE'],
    ['COMMIT;', 'transaction denetimi'],
    ['SELECT 1; BEGIN; SELECT 2;', 'transaction denetimi'],
    ['CREATE FUNCTION f() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1; END;', 'transaction denetimi'],
  ];
  for (const [sql, kind] of hostile) assert.deepEqual(transactionHostile(sql), [kind], sql);
  // Olumlu: gövde, dize ve yorum içindeki sözcükler; transaction içinde çalışan REFRESH … CONCURRENTLY.
  const safe = [
    "CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM 1; COMMIT; END $$;",
    "CREATE FUNCTION g() RETURNS void LANGUAGE plpgsql AS $body$ BEGIN EXECUTE 'VACUUM t'; END $body$;",
    "COMMENT ON TABLE t IS 'CREATE INDEX CONCURRENTLY yazmayın; BEGIN';",
    '-- CREATE INDEX CONCURRENTLY x ON t (a);\nCREATE INDEX x ON t (a);',
    '/* VACUUM; COMMIT; */ SELECT 1;',
    'REFRESH MATERIALIZED VIEW CONCURRENTLY v;',
    "DO $$ BEGIN RAISE NOTICE 'a;b'; END $$;",
    "SELECT 'it''s; COMMIT';",
  ];
  for (const sql of safe) assert.deepEqual(transactionHostile(sql), [], sql);
  assert.equal(stripSqlBodies("a 'x;y' $q$ z; $q$ -- c\nb").replace(/\s+/g, ' ').trim(), "a '' $$ b");
});

test('depodaki migration dosyaları ve grants.sql tek transaction ile uyumlu (D6-03)', async () => {
  const dir = fileURLToPath(new URL('../migrations', import.meta.url));
  for (const m of await loadMigrations(dir)) {
    assert.deepEqual(transactionHostile(m.up), [], `${m.version} up`);
    assert.deepEqual(transactionHostile(m.down), [], `${m.version} down`);
  }
  assert.deepEqual(transactionHostile(await readFile(fileURLToPath(new URL('../grants.sql', import.meta.url)), 'utf8')), []);
});

test('geri alma yetki dosyaları: yalnız GRANT/REVOKE, var olan bir sürüme bağlı (D6-05, AZ-02)', async () => {
  assert.equal(onlyPrivilegeStatements('-- not\nGRANT EXECUTE ON FUNCTION a.f() TO app_worker;\nREVOKE ALL ON a.t FROM app_api;'), true);
  assert.equal(onlyPrivilegeStatements('GRANT SELECT ON a.t TO app_api; DROP TABLE a.t;'), false);
  assert.equal(onlyPrivilegeStatements('ALTER ROLE app_api SUPERUSER;'), false);
  const migrations = await loadMigrations(fileURLToPath(new URL('../migrations', import.meta.url)));
  const real = await loadRollbackGrants(fileURLToPath(new URL('../rollback-grants', import.meta.url)), migrations);
  assert.deepEqual([...real.keys()], ['0058', '0059', '0075', '0077']);
  const tmp = await mkdtemp(join(tmpdir(), 'rollback-'));
  try {
    assert.equal((await loadRollbackGrants(join(tmp, 'yok'), migrations)).size, 0, 'dizin yoksa dosya yok');
    await writeFile(join(tmp, '9999.sql'), 'GRANT SELECT ON a.t TO app_api;');
    await assert.rejects(loadRollbackGrants(tmp, migrations), /bir migration'a bağlı değil/);
    await rm(join(tmp, '9999.sql'));
    await writeFile(join(tmp, '0058.sql'), 'GRANT SELECT ON a.t TO app_api;\nDELETE FROM a.t;');
    await assert.rejects(loadRollbackGrants(tmp, migrations), /yalnız GRANT ve REVOKE/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
