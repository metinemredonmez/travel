// Kullanım: node src/cli.ts up|down|reset|status|seed-synthetic
// Bağlantı: DATABASE_URL_MIGRATOR (yalnız migrator rolü). seed-synthetic yalnız APP_PROFILE=local|ci|staging.
import { fileURLToPath } from 'node:url';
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
  case 'status':
    for (const m of await migrator.status()) console.log(`${m.applied ? '✓' : ' '} ${m.version}_${m.name}`);
    break;
  default:
    console.error(`Bilinmeyen komut: ${command}`);
    process.exit(2);
}
