// Üretim koruması (41 §18.4; OPS-01): sentetik fikstür üretim veritabanında varsa süreç başlamaz.
// Sayım migrator sahipli SECURITY DEFINER fonksiyonla yapılır; uygulama rolü temel tabloyu okuyamaz.
import { sql } from 'kysely';
import type { AppProfile } from './config.js';
import type { Db } from './database.js';

export async function assertNoSyntheticData(db: Db, profile: AppProfile): Promise<void> {
  if (profile !== 'prod') return;
  const result = await sql<{ n: string }>`SELECT catalog.synthetic_place_count() AS n`.execute(db);
  const count = Number(result.rows[0]?.n ?? '0');
  if (count > 0) throw new Error(`Üretim veritabanında ${count} sentetik tesis var; süreç başlatılmadı`);
}
