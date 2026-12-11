import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadMigrations, parseMigration } from '../src/migrator.ts';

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
