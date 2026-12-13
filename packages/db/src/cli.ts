// Kullanım: node src/cli.ts up|down|reset|status|seed-synthetic|load-districts <dosya> [--dry-run]
// Bağlantı: DATABASE_URL_MIGRATOR (yalnız migrator rolü). seed-synthetic yalnız APP_PROFILE=local|ci|staging.
// load-districts: veri editörünün derlediği ilçe listesini yükler (41 §6.6; dosya biçimi load-districts.ts).
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDistricts } from './load-districts.ts';
import { Migrator } from './migrator.ts';
import { seedSynthetic } from './seed-synthetic.ts';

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
    await seedSynthetic({ connectionString, profile: process.env.APP_PROFILE });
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
  case 'status':
    for (const m of await migrator.status()) console.log(`${m.applied ? '✓' : ' '} ${m.version}_${m.name}`);
    break;
  default:
    console.error(`Bilinmeyen komut: ${command}`);
    process.exit(2);
}
