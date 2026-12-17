// Yedek aracının sır sınırı (D2-03; KEY-02, LOG-02, DAT-04). Sahte bir pg_dump argümanlarını, ortamını ve
// PGPASSFILE'ı kaydeder; parolanın komut satırında, çocuk ortamında ve hata metninde olmadığı, yalnız 0600 izinli
// geçici dosyada olduğu ölçülür. Veritabanı gerekmez; parola her koşuda üretilen sentetik bir işaretçidir.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { childEnv, pgConnection, run } from '../src/backup.ts';

const FAKE = String.raw`#!/bin/sh
dir=$(dirname "$0")
{ printf '%s\n' "$@"; echo ---; env; } > "$dir/record.txt"
if [ -n "$PGPASSFILE" ]; then cat "$PGPASSFILE" > "$dir/pass.txt"; fi
pw=$(cut -d: -f5- "$PGPASSFILE" | sed -e 's/\\:/:/g' -e 's/\\\\/\\/g')
echo "pg_dump: error: connection to server at postgres://u:$pw@db failed: password $pw rejected" >&2
exit 1
`;

test('parola komut satırına, çocuk ortamına ve hata metnine girmez; yalnız 0600 PGPASSFILE taşır', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'travel-backup-secret-'));
  try {
    const marker = `isaret:${randomBytes(12).toString('hex')}\\son`;
    const tool = join(dir, 'pg_dump');
    await writeFile(tool, FAKE, { mode: 0o700 });
    await chmod(tool, 0o700);
    const url = `postgres://backup_agent:${encodeURIComponent(marker)}@127.0.0.1:5432/travel?sslmode=disable`;
    const parent = { PATH: process.env.PATH, HOME: '/tmp', BACKUP_KEY: `anahtar-${marker}`, DATABASE_URL_BACKUP: url, PGPASSWORD: marker, PGSSLMODE: 'verify-full' };
    const conn = await pgConnection(url, dir, parent);

    assert.equal(conn.dbname, 'postgres://backup_agent@127.0.0.1:5432/travel?sslmode=disable');
    const err = await run(tool, ['--format=custom', '--dbname', conn.dbname], conn).then(
      () => assert.fail('hata bekleniyordu'),
      (e: unknown) => e as Error,
    );
    const record = await readFile(join(dir, 'record.txt'), 'utf8');
    const [args, env] = record.split('---\n');
    for (const leak of [marker, encodeURIComponent(marker)]) {
      assert.ok(!args?.includes(leak), 'argümanda parola yok');
      assert.ok(!env?.includes(leak), 'çocuk ortamında parola yok');
      assert.ok(!err.message.includes(leak), 'hata metninde parola yok');
    }
    assert.match(err.message, /^pg_dump çıkış 1: /);
    assert.ok(err.message.includes('://***@'));
    // Çocuk yalnız izinli değişkenleri görür.
    for (const name of ['BACKUP_KEY', 'DATABASE_URL_BACKUP', 'PGPASSWORD']) assert.ok(!env?.includes(`${name}=`), name);
    assert.ok(env?.includes('PGSSLMODE=verify-full') && env.includes('PGCONNECT_TIMEOUT=10') && env.includes(`PGPASSFILE=${join(dir, 'pgpass')}`));
    // Olumlu kontrol: parola dosyada, kaçışlı ve yalnız sahibine açık.
    assert.equal(await readFile(join(dir, 'pass.txt'), 'utf8'), `*:*:*:*:${marker.replace(/\\/g, '\\\\').replace(/:/g, '\\:')}\n`);
    assert.equal((await stat(join(dir, 'pgpass'))).mode & 0o777, 0o600);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('parolasız adres dosya yazmaz; satır sonlu parola reddedilir; çocuk ortamı izin listesiyle sınırlı', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'travel-backup-secret-'));
  try {
    const plain = await pgConnection('postgres://backup_agent@127.0.0.1:5432/travel', dir, {});
    assert.equal(plain.env.PGPASSFILE, undefined);
    assert.deepEqual(plain.secrets, []);
    await assert.rejects(pgConnection(`postgres://u:${encodeURIComponent('a\nb')}@h/d`, dir, {}), /satır sonu/);
    assert.deepEqual(Object.keys(childEnv({ PATH: '/bin', SECRET_X: 'x', DATABASE_URL: 'y', LANG: 'tr_TR.UTF-8' })).sort(), ['LANG', 'PATH', 'PGCONNECT_TIMEOUT']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
