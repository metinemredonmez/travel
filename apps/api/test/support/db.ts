// Entegrasyon testleri için travel_test'i güncel şemaya getirir ve doğrulama bağlantısı verir.
import { fileURLToPath } from 'node:url';
import { Migrator } from '@travel/db/migrate';
import pg from 'pg';

export function testUrls(): { migrator: string; api: string } {
  const migrator = process.env.DATABASE_URL_MIGRATOR_TEST;
  const api = process.env.DATABASE_URL_API_TEST;
  if (!migrator || !api) throw new Error("Test veritabanı URL'leri gerekli");
  return { migrator, api };
}

export async function migrateTestDb(): Promise<void> {
  const dbRoot = fileURLToPath(new URL('../../../../../packages/db/', import.meta.url));
  await new Migrator({
    connectionString: testUrls().migrator,
    migrationsDir: `${dbRoot}migrations`,
    grantsFile: `${dbRoot}grants.sql`,
    log: () => undefined,
  }).up();
}

/** Uygulama rolünün okuyamadığı tabloları doğrulamak için sahip rolle sorgu. */
export async function asOwner<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: testUrls().migrator });
  await client.connect();
  try {
    return (await client.query<T>(sql, params)).rows;
  } finally {
    await client.end();
  }
}
