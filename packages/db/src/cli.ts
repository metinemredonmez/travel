// Kullanım: node src/cli.ts up|down|reset|status|seed-synthetic|load-districts <dosya> [--dry-run]
//           node src/cli.ts load-places <dosya.geojsonseq> --release <sürüm> [--dry-run]
//           node src/cli.ts backup --out <dizin> | backup-verify <yedek.dump.enc> | post-restore --confirm <veritabanı>
// Bağlantı: DATABASE_URL_MIGRATOR (yalnız migrator rolü). seed-synthetic yalnız APP_PROFILE=local|ci|staging.
// load-districts: veri editörünün derlediği ilçe listesini yükler (41 §6.6; dosya biçimi load-districts.ts).
// load-places: aday tesislerin kaynağını yükler (ADM-17; load-places.ts). Dosyayı kişi indirir, betik ağa çıkmaz.
// Yedek (P-10; backup.ts): DATABASE_URL_BACKUP (backup_agent; yalnız APP_PROFILE=local|ci'de yoksa migrator),
// BACKUP_KEY (32 bayt base64), BACKUP_KEY_VERSION; doğrulama hedefi DATABASE_URL_RESTORE
// (adı `_restore` ile biten ayrı veritabanı); PG_BIN pg_dump / pg_restore dizini (sunucu ana sürümüyle uyumlu).
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backup, parseKey, runPostRestore, verify } from './backup.ts';
import { loadDistricts } from './load-districts.ts';
import { loadSourcePlaces } from './load-places.ts';
import { Migrator } from './migrator.ts';
import { seedWithOperations } from './seed-operations.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const connectionString = process.env.DATABASE_URL_MIGRATOR;
if (!connectionString) {
  console.error('DATABASE_URL_MIGRATOR tanımlı değil (.env.example).');
  process.exit(2);
}

const migrator = new Migrator({
  connectionString,
  migrationsDir: `${root}migrations`,
  grantsFile: `${root}grants.sql`,
});

const command = process.argv[2] ?? 'status';
switch (command) {
  case 'up': {
    const ran = await migrator.up();
    if (ran.length === 0) console.log('Uygulanacak migration yok.');
    break;
  }
  case 'down':
    await migrator.down(1);
    break;
  case 'reset':
    await migrator.reset();
    break;
  case 'seed-synthetic':
    // Depo yolu api ve worker ile aynı kuralla çözülür (config.ts `mediaStoreDir`): yerelde boşsa sistemin geçici dizini.
    await seedWithOperations({ connectionString, profile: process.env.APP_PROFILE, mediaDir: process.env.MEDIA_STORE_DIR?.trim() || join(tmpdir(), 'travel-media') });
    break;
  case 'load-districts': {
    const file = process.argv[3];
    if (!file) {
      console.error('Kullanım: load-districts <dosya.json> [--dry-run]');
      process.exit(2);
    }
    // pnpm betiği paket dizininde çalışır; göreli yol çağrıldığı dizine göre çözülür.
    const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
    await loadDistricts({ connectionString, file: path, dryRun: process.argv.includes('--dry-run') });
    break;
  }
  case 'load-places': {
    const file = process.argv[3];
    const at = process.argv.indexOf('--release');
    const release = at > 0 ? process.argv[at + 1] : undefined;
    if (!file || !release) {
      console.error('Kullanım: load-places <dosya.geojsonseq> --release <sürüm, ör. 2026-11-18.0> [--dry-run]');
      process.exit(2);
    }
    await loadSourcePlaces({ connectionString, file: resolve(process.env.INIT_CWD ?? process.cwd(), file), release, dryRun: process.argv.includes('--dry-run') });
    break;
  }
  case 'backup': {
    const at = process.argv.indexOf('--out');
    const out = resolve(process.env.INIT_CWD ?? process.cwd(), at > 0 ? (process.argv[at + 1] ?? '') : '.local/backups');
    await mkdir(out, { recursive: true, mode: 0o700 });
    const key = parseKey(process.env.BACKUP_KEY, process.env.BACKUP_KEY_VERSION);
    const local = ['local', 'ci'].includes(process.env.APP_PROFILE ?? '');
    const url = process.env.DATABASE_URL_BACKUP ?? (local ? connectionString : undefined);
    if (!url) {
      console.error('DATABASE_URL_BACKUP gerekli (backup_agent rolü; uygulama ve migrator kimliği yedekte kullanılmaz).');
      process.exit(2);
    }
    const r = await backup({ url, outDir: out, key, tools: { bin: process.env.PG_BIN } });
    const rows = r.manifest.tables.reduce((s, t) => s + t.rows, 0);
    console.log(`Yedek: ${r.file} (${r.manifest.file.bytes} bayt, ${r.manifest.tables.length} tablo, ${rows} satır, migration ${r.manifest.migration.version})`);
    break;
  }
  case 'backup-verify': {
    const file = process.argv[3];
    const target = process.env.DATABASE_URL_RESTORE;
    if (!file || !target) {
      console.error('Kullanım: backup-verify <yedek.dump.enc> (DATABASE_URL_RESTORE gerekli)');
      process.exit(2);
    }
    const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
    const report = await verify({
      file: path,
      manifestFile: `${path.replace(/\.dump\.enc$/, '')}.manifest.json`,
      key: parseKey(process.env.BACKUP_KEY, process.env.BACKUP_KEY_VERSION),
      targetUrl: target,
      migrationsDir: `${root}migrations`,
      tools: { bin: process.env.PG_BIN },
      keep: process.argv.includes('--keep'),
    });
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
    break;
  }
  case 'post-restore': {
    // Yanlış veritabanında oturumları iptal etmemek için hedef adı açıkça yazılır.
    const at = process.argv.indexOf('--confirm');
    const target = process.env.DATABASE_URL_RESTORED ?? connectionString;
    const name = new URL(target).pathname.slice(1);
    if (at < 0 || process.argv[at + 1] !== name) {
      console.error(`Kullanım: post-restore --confirm ${name || '<veritabanı>'} (DATABASE_URL_RESTORED ya da DATABASE_URL_MIGRATOR)`);
      process.exit(2);
    }
    console.log(JSON.stringify(await runPostRestore(target)));
    break;
  }
  case 'status':
    for (const m of await migrator.status()) console.log(`${m.applied ? '✓' : ' '} ${m.version}_${m.name}`);
    break;
  default:
    console.error(`Bilinmeyen komut: ${command}`);
    process.exit(2);
}
