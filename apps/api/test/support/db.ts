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

/**
 * Senaryolu model için geçerli fiyat satırı (AI-03). Fiyatlar kurgusaldır; yalnız defter hesabını sınamak için.
 * Girdi 1, çıktı 5 birim / milyon token: anlatım rezervasyonu 4.000, ayrıştırma 27.000 mikro. Tekrar çağrılabilir.
 */
export async function ensureScriptedPrice(): Promise<void> {
  await asOwner(
    `INSERT INTO assistant.model_price (provider, model_id, input_micros_per_mtok, output_micros_per_mtok, source_url, verified_at, valid_from)
     SELECT 'scripted', 'scripted', 1000000, 5000000, 'https://example.test/pricing', now(), now() - interval '1 day'
      WHERE NOT EXISTS (SELECT 1 FROM assistant.model_price WHERE provider = 'scripted' AND model_id = 'scripted' AND valid_to IS NULL)`,
  );
}

/** Bugünün (Europe/Istanbul) analitik sayacı; boyut verilmezse olayın bütün boyutlarının toplamı (PLT-01). */
export async function analyticsCount(event: string, dimension?: string): Promise<number> {
  const rows = await asOwner<{ n: string }>(
    `SELECT coalesce(sum(count), 0)::text AS n FROM platform.analytics_counter
      WHERE day = (now() AT TIME ZONE 'Europe/Istanbul')::date AND event_name = $1 AND ($2::text IS NULL OR dimension = $2)`,
    [event, dimension ?? null],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Kayıtların zamanı veritabanının saatidir; ana makinenin saati ondan birkaç milisaniye ileride olabilir. */
export const dbNow = async (): Promise<Date> => ((await asOwner<{ now: Date }>('SELECT clock_timestamp() AS now'))[0] as { now: Date }).now;
