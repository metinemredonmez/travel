// SQL dosyası tabanlı migration çalıştırıcısı (41-data-model §18).
// - Her dosya `NNNN_ad.sql`; içinde `-- migrate:up` ve `-- migrate:down` bölümleri (dbmate biçimi).
// - `up`: bekleyen migration'lar ve ardından `grants.sql` (idempotent yetki betiği) tek transaction'da, `lock_timeout = 5s`
//   ile çalışır (D5-08, AZ-02): yapı ve yetki birlikte görünür ya da hiçbiri uygulanmaz. Yükseltme penceresinde yeni yapı
//   eski yetkiyle kalmaz; grants betiği düşerse migration'lar da geri alınır. Bekleyen yoksa yalnız grants uygulanır.
// - `down`: her migration kendi transaction'ında. grants.sql en son sürümü anlatır, geri almadan sonra çalışmaz: geri
//   alma bölümü önceki sürümün yetkisini kendisi geri verir.
// - Uygulanan dosyanın içeriği sonradan değişirse çalıştırıcı durur (sağlama toplamı).
// - Yalnız `migrator` rolüyle bağlanılır; uygulama süreçleri migration çalıştırmaz.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';

const MIGRATION_FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/;
const LOCK_KEY = 'travel:migrations';

export interface Migration {
  version: string;
  name: string;
  up: string;
  down: string;
  checksum: string;
}

export interface MigratorOptions {
  connectionString: string;
  migrationsDir: string;
  grantsFile: string;
  log?: (line: string) => void;
}

export function parseMigration(fileName: string, content: string): Migration {
  const match = MIGRATION_FILE.exec(fileName);
  if (!match) throw new Error(`Geçersiz migration dosya adı: ${fileName}`);
  const upMarker = content.indexOf('-- migrate:up');
  const downMarker = content.indexOf('-- migrate:down');
  if (upMarker === -1 || downMarker === -1 || downMarker < upMarker) {
    throw new Error(`${fileName}: '-- migrate:up' ve ardından '-- migrate:down' bölümleri gerekli`);
  }
  const up = content.slice(upMarker + '-- migrate:up'.length, downMarker).trim();
  const down = content.slice(downMarker + '-- migrate:down'.length).trim();
  if (up.length === 0) throw new Error(`${fileName}: boş up bölümü`);
  return {
    version: match[1] as string,
    name: match[2] as string,
    up,
    down,
    checksum: createHash('sha256').update(content).digest('hex'),
  };
}

export async function loadMigrations(dir: string): Promise<Migration[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const migrations: Migration[] = [];
  for (const file of files) {
    migrations.push(parseMigration(file, await readFile(join(dir, file), 'utf8')));
  }
  const versions = new Set<string>();
  for (const m of migrations) {
    if (versions.has(m.version)) throw new Error(`Yinelenen migration sürümü: ${m.version}`);
    versions.add(m.version);
  }
  return migrations;
}

interface AppliedRow {
  version: string;
  checksum: string;
}

export class Migrator {
  private readonly options: MigratorOptions;
  private readonly log: (line: string) => void;

  constructor(options: MigratorOptions) {
    this.options = options;
    this.log = options.log ?? ((line) => console.log(line));
  }

  private async withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
    const client = new pg.Client({ connectionString: this.options.connectionString });
    await client.connect();
    try {
      await client.query('SELECT pg_advisory_lock(hashtext($1))', [LOCK_KEY]);
      await client.query(`
        CREATE SCHEMA IF NOT EXISTS migrations;
        CREATE TABLE IF NOT EXISTS migrations.applied (
          version    text        PRIMARY KEY,
          name       text        NOT NULL,
          checksum   text        NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        );
        REVOKE ALL ON SCHEMA migrations FROM PUBLIC;
      `);
      return await fn(client);
    } finally {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
      await client.end();
    }
  }

  private async applied(client: pg.Client): Promise<AppliedRow[]> {
    const res = await client.query<AppliedRow>('SELECT version, checksum FROM migrations.applied ORDER BY version');
    return res.rows;
  }

  private verifyChecksums(all: Migration[], applied: AppliedRow[]): void {
    const byVersion = new Map(all.map((m) => [m.version, m]));
    for (const row of applied) {
      const file = byVersion.get(row.version);
      if (!file) throw new Error(`Veritabanında uygulanmış ama dosyası olmayan migration: ${row.version}`);
      if (file.checksum !== row.checksum) {
        throw new Error(`Uygulanmış migration değiştirilmiş: ${row.version}_${file.name}. Yeni bir migration yazın.`);
      }
    }
  }

  private async runInTransaction(
    client: pg.Client,
    sql: string,
    bookkeeping?: { text: string; values: string[] },
  ): Promise<void> {
    await client.query('BEGIN');
    try {
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query(sql);
      if (bookkeeping) await client.query(bookkeeping.text, bookkeeping.values);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }

  async up(): Promise<string[]> {
    const all = await loadMigrations(this.options.migrationsDir);
    const grants = await readFile(this.options.grantsFile, 'utf8');
    return this.withClient(async (client) => {
      const applied = await this.applied(client);
      this.verifyChecksums(all, applied);
      const done = new Set(applied.map((r) => r.version));
      const ran: string[] = [];
      // Denetim D-07 (AZ-02): sahip rolün yeni fonksiyonları ilk DDL'den itibaren PUBLIC'e açık doğmaz. grants.sql
      // aynı ayarı sonda yeniden kurar; ilk kurulumda migration'lar ile grants arasındaki pencere böylece kapanır.
      await this.runInTransaction(client, 'ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC');
      const pending = all.filter((m) => !done.has(m.version));
      await client.query('BEGIN');
      try {
        await client.query("SET LOCAL lock_timeout = '5s'");
        for (const m of pending) {
          try {
            await client.query(m.up);
          } catch (err) {
            this.log(`hata ${m.version}_${m.name}`);
            throw err;
          }
          await client.query('INSERT INTO migrations.applied (version, name, checksum) VALUES ($1, $2, $3)', [m.version, m.name, m.checksum]);
          ran.push(`${m.version}_${m.name}`);
        }
        try {
          await client.query(grants);
        } catch (err) {
          this.log('hata grants.sql');
          throw err;
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
      for (const name of ran) this.log(`up   ${name}`);
      return ran;
    });
  }

  async down(steps = 1): Promise<string[]> {
    const all = await loadMigrations(this.options.migrationsDir);
    return this.withClient(async (client) => {
      const applied = await this.applied(client);
      this.verifyChecksums(all, applied);
      const byVersion = new Map(all.map((m) => [m.version, m]));
      const ran: string[] = [];
      for (const row of applied.reverse().slice(0, steps)) {
        const m = byVersion.get(row.version) as Migration;
        if (m.down.length === 0) throw new Error(`${m.version}_${m.name}: down bölümü boş (geri alınamaz)`);
        await this.runInTransaction(client, m.down, {
          text: 'DELETE FROM migrations.applied WHERE version = $1',
          values: [m.version],
        });
        ran.push(`${m.version}_${m.name}`);
        this.log(`down ${m.version}_${m.name}`);
      }
      return ran;
    });
  }

  async reset(): Promise<void> {
    const all = await loadMigrations(this.options.migrationsDir);
    await this.down(all.length);
    await this.up();
  }

  async status(): Promise<{ version: string; name: string; applied: boolean }[]> {
    const all = await loadMigrations(this.options.migrationsDir);
    return this.withClient(async (client) => {
      const applied = new Set((await this.applied(client)).map((r) => r.version));
      return all.map((m) => ({ version: m.version, name: m.name, applied: applied.has(m.version) }));
    });
  }
}
