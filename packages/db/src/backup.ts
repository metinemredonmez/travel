// Mantıksal yedek ve geri yükleme doğrulaması (P-10; 40 §14.9, §17.4; DAT-04, DAT-05, KEY-05, NFR-03).
// Üretimde birincil koruma sağlayıcının PITR'ıdır (RPO 15 dk). Bu araç üç işi görür:
// 1. `backup`: tutarlı anlık görüntüden `pg_dump` (özel biçim). Satır sayıları aynı anlık görüntüde ölçülür. Dosya
//    AES-256-GCM ile şifrelenir; üst bilgi ek doğrulanan veridir (AAD). Manifest sır taşımaz: sayılar, özetler, sürüm.
// 2. `verify` (backup-verify): yedek ayrı bir veritabanına (`*_restore`) yüklenir. Şunlar karşılaştırılır:
//    migration sürümü ve sağlama toplamları, satır sayıları, RLS durumu ve uygulama rollerinin tablo yetkileri.
//    Ardından geri yükleme sonrası sertleştirme çalışır; süre RTO ölçümü olarak raporlanır. Uygulama rolleri bu
//    veritabanına bağlanamaz (CONNECT verilmez).
// 3. `post-restore`: geri yüklenen veritabanında iptal edilmiş kimliğin canlanmasını önler (KEY-05, DAT-05):
//    oturumlar, mobil yenileme aileleri ve cihaz bağlama kodları iptal edilir; açık giriş kodları silinir;
//    bekleyen gizli e-postalar sona erdirilir.
// Şifreleme anahtarı yedekle aynı yerde tutulmaz; yalnız yedek işinin ortamında bulunur (BACKUP_KEY).
// pg_dump ve pg_restore (D2-03; KEY-02, LOG-02, DAT-04): parola komut satırına (süreç listesi) ve çocuğun ortamına
// girmez; işe özgü 0600 izinli geçici PGPASSFILE ile verilir. `--dbname` parolasız adresi taşır. Çocuk süreç yalnız
// izinli ortam değişkenlerini görür (BACKUP_KEY, DATABASE_URL_* ve PGPASSWORD geçmez). Hata metninde parola ve
// adresteki kimlik bilgisi maskelenir.
import { spawn } from 'node:child_process'; // sast-ignore: ts-child-process pg_dump ve pg_restore yalnız yedek işinde çalışır, uygulama sürecinde değil
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import pg from 'pg';
import { loadMigrations } from './migrator.ts';

export const FORMAT = 1;
const MAGIC = Buffer.from('TRVBK1\n', 'ascii');
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Uygulama rolleri: yedekte yetkileri aynen dönmeli (eksik ya da fazla yetki geri yüklemede fark edilir). */
const APP_ROLES = ['app_api', 'app_worker'];
/** Yedek dışı: eklentiler süper kullanıcıyla kurulur; hedefte zaten vardır (41 §16). */
const SKIP_TOC = [/ SCHEMA - ext /, / EXTENSION - /, / COMMENT - EXTENSION /, /^\d+; \d+ \d+ [A-Z][A-Z ]* ext /];

export interface BackupKey {
  version: number;
  key: Buffer;
}

export function parseKey(value: string | undefined, version: string | undefined): BackupKey {
  if (!value) throw new Error('BACKUP_KEY gerekli (32 bayt, base64)');
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('BACKUP_KEY 32 bayt olmalı (base64)');
  const v = Number(version ?? '1');
  if (!Number.isInteger(v) || v < 1 || v > 65_535) throw new Error('BACKUP_KEY_VERSION 1–65535 olmalı');
  return { version: v, key };
}

export interface TableStat {
  table: string;
  rows: number;
  rls: boolean;
}

export interface Manifest {
  format: number;
  database: string;
  createdAt: string;
  serverVersion: string;
  migration: { version: string; count: number };
  tables: TableStat[];
  /** Uygulama rollerinin tablo yetkilerinin sıralı listesinin özeti. */
  grantsDigest: string;
  file: { name: string; bytes: number; sha256: string };
  key: { version: number; cipher: 'aes-256-gcm' };
}

export interface PgTools {
  /** pg_dump ve pg_restore'un bulunduğu dizin; boşsa PATH. Sunucuyla aynı ya da yeni ana sürüm olmalı. */
  bin?: string;
}

function tool(name: 'pg_dump' | 'pg_restore', t: PgTools): string {
  return t.bin ? join(t.bin, name) : name;
}

/** Çocuk sürece geçen ortam: yol, dil, saat dilimi ve TLS dosya yolları (sır değil). */
const CHILD_ENV = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES', 'TZ', 'TMPDIR', 'PGSSLMODE', 'PGSSLROOTCERT', 'PGSSLCERT', 'PGSSLKEY', 'PGSSLCRL'];

export function childEnv(parent: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PGCONNECT_TIMEOUT: '10' };
  for (const k of CHILD_ENV) if (parent[k] !== undefined) env[k] = parent[k];
  return env;
}

export interface PgConnection {
  /** `--dbname` değeri: kullanıcı, sunucu, veritabanı ve seçenekler; parola yok. */
  dbname: string;
  env: NodeJS.ProcessEnv;
  /** Hata metninden silinecek değerler. */
  secrets: string[];
}

/** Bağlantı adresinden parolayı ayırır; varsa `dir` içine 0600 izinli PGPASSFILE yazar (D2-03). */
export async function pgConnection(url: string, dir: string, parent: NodeJS.ProcessEnv = process.env): Promise<PgConnection> {
  const u = new URL(url);
  const password = u.password !== '' ? decodeURIComponent(u.password) : (u.searchParams.get('password') ?? '');
  u.password = '';
  u.searchParams.delete('password');
  const env = childEnv(parent);
  if (password !== '') {
    if (/[\r\n]/.test(password)) throw new Error('veritabanı parolası satır sonu içeremez');
    const file = join(dir, 'pgpass');
    const field = password.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
    await writeFile(file, `*:*:*:*:${field}\n`, { mode: 0o600, flag: 'wx' });
    env.PGPASSFILE = file;
  }
  return { dbname: u.toString(), env, secrets: password === '' ? [] : [password, encodeURIComponent(password)] };
}

export function run(cmd: string, args: string[], opts: { stdout?: string; env?: NodeJS.ProcessEnv; secrets?: string[] } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: opts.env ?? childEnv() });
    let out = '';
    let err = '';
    const sink = opts.stdout ? createWriteStream(opts.stdout, { mode: 0o600 }) : null;
    if (sink) child.stdout.pipe(sink);
    else child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => {
      const finish = () =>
        code === 0
          ? resolve(out)
          : // Hata metninde bağlantı adresi olabilir: yalnız ilk satır; adresteki kimlik bilgisi ve parola maskeli.
            reject(new Error(`${cmd.split('/').pop()} çıkış ${code}: ${scrub(err.split('\n')[0] ?? '', opts.secrets ?? [])}`));
      if (sink) sink.close(finish);
      else finish();
    });
  });
}

function scrub(line: string, secrets: string[]): string {
  let out = line.replace(/:\/\/[^@\s]*@/g, '://***@');
  for (const s of secrets) if (s !== '') out = out.split(s).join('***');
  return out;
}

async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url, application_name: 'travel-backup' });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Uygulama şemalarındaki tablolar; `ext` (eklentiler) ve sistem şemaları dışında. */
async function tableStats(c: pg.Client): Promise<TableStat[]> {
  const { rows } = await c.query<{ table: string; rls: boolean }>(
    `SELECT format('%I.%I', n.nspname, c.relname) AS table, c.relrowsecurity AS rls
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'ext', 'public')
        AND n.nspname NOT LIKE 'pg_%' AND NOT c.relispartition
      ORDER BY 1`,
  );
  const out: TableStat[] = [];
  for (const r of rows) {
    // Bölümlü tabloda kök sayım bütün bölümleri kapsar.
    // sast-ignore: ts-query-template tablo adı katalogdan, format('%I.%I') ile tırnaklı
    const n = await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${r.table}`);
    out.push({ table: r.table, rows: Number(n.rows[0]?.n ?? 0), rls: r.rls });
  }
  return out;
}

/**
 * Uygulama rollerinin tablo, sütun ve fonksiyon yetkileri. `information_schema` yalnız oturum rolünün verdiği ya da
 * aldığı yetkiyi gösterir; yedek rolü başka bir rol olduğundan doğrudan ACL'ler okunur (pg_class, pg_attribute, pg_proc).
 */
async function grantsDigest(c: pg.Client): Promise<string> {
  const { rows } = await c.query<{ g: string }>(
    `WITH app AS (SELECT oid, rolname FROM pg_roles WHERE rolname = ANY($1::text[])),
          rel AS (SELECT c.oid, c.relacl, format('%I.%I', n.nspname, c.relname) AS name
                    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'ext') AND n.nspname NOT LIKE 'pg_%')
     SELECT format('%s:%s:%s', r.name, app.rolname, a.privilege_type) AS g
       FROM rel r, aclexplode(r.relacl) a JOIN app ON app.oid = a.grantee
     UNION ALL
     SELECT format('%s(%I):%s:%s', r.name, at.attname, app.rolname, a.privilege_type)
       FROM rel r JOIN pg_attribute at ON at.attrelid = r.oid AND at.attnum > 0 AND NOT at.attisdropped,
            aclexplode(at.attacl) a JOIN app ON app.oid = a.grantee
     UNION ALL
     SELECT format('%I.%I(%s):%s:%s', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid), app.rolname, a.privilege_type)
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace,
            aclexplode(p.proacl) a JOIN app ON app.oid = a.grantee
      WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'ext') AND n.nspname NOT LIKE 'pg_%'
      ORDER BY 1`,
    [APP_ROLES],
  );
  return createHash('sha256').update(rows.map((r) => r.g).join('\n')).digest('hex');
}

async function migrationHead(c: pg.Client): Promise<{ version: string; count: number }> {
  const { rows } = await c.query<{ version: string | null; count: string }>(
    'SELECT max(version) AS version, count(*)::text AS count FROM migrations.applied',
  );
  return { version: rows[0]?.version ?? '', count: Number(rows[0]?.count ?? 0) };
}

function aad(m: { database: string; createdAt: string; keyVersion: number }): Buffer {
  return Buffer.from(`travel-backup\0${FORMAT}\0${m.database}\0${m.createdAt}\0${m.keyVersion}`, 'utf8');
}

async function encryptFile(src: string, dst: string, key: BackupKey, header: { database: string; createdAt: string }): Promise<void> {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key.key, iv);
  cipher.setAAD(aad({ ...header, keyVersion: key.version }));
  const out = createWriteStream(dst, { mode: 0o600 });
  const ver = Buffer.alloc(2);
  ver.writeUInt16BE(key.version);
  out.write(Buffer.concat([MAGIC, ver, iv]));
  await pipeline(createReadStream(src), cipher, out, { end: false });
  await new Promise<void>((resolve, reject) => out.end(cipher.getAuthTag(), (err?: Error | null) => (err ? reject(err) : resolve())));
}

/** Etiket doğrulanmadan düz metin kullanılmaz: önce geçici dosyaya çözülür, `final` başarılıysa döner. */
async function decryptFile(src: string, dst: string, key: BackupKey, header: { database: string; createdAt: string }): Promise<void> {
  // Boyut, başlık, etiket ve şifreli gövde aynı açık tanıtıcıdan okunur: denetimle kullanım arasında dosya değişemez.
  const fh = await open(src, 'r');
  try {
    const size = (await fh.stat()).size;
    const head = Buffer.alloc(MAGIC.length + 2 + IV_BYTES);
    await fh.read(head, 0, head.length, 0);
    if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('yedek biçimi tanınmadı');
    const version = head.readUInt16BE(MAGIC.length);
    if (version !== key.version) throw new Error(`yedek anahtar sürümü ${version}, verilen ${key.version}`);
    const iv = head.subarray(MAGIC.length + 2);
    const tag = Buffer.alloc(TAG_BYTES);
    await fh.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
    const decipher = createDecipheriv('aes-256-gcm', key.key, iv);
    decipher.setAAD(aad({ ...header, keyVersion: version }));
    decipher.setAuthTag(tag);
    try {
      await pipeline(fh.createReadStream({ start: head.length, end: size - TAG_BYTES - 1, autoClose: false }), decipher, createWriteStream(dst, { mode: 0o600 }));
    } catch (err) {
      await rm(dst, { force: true });
      if (err instanceof Error && /authenticate/.test(err.message)) {
        throw new Error('yedek doğrulanamadı: anahtar yanlış ya da dosya veya manifest değiştirilmiş', { cause: err });
      }
      throw err;
    }
  } finally {
    await fh.close();
  }
}

async function sha256File(path: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(path), h);
  return h.digest('hex');
}

export interface BackupResult {
  file: string;
  manifestFile: string;
  manifest: Manifest;
}

export async function backup(opts: { url: string; outDir: string; key: BackupKey; tools?: PgTools; now?: Date }): Promise<BackupResult> {
  const work = await mkdtemp(join(tmpdir(), 'travel-backup-'));
  try {
    return await withClient(opts.url, async (c) => {
      // Sayım ve döküm aynı anlık görüntüyü görür: işlem açık kalırken pg_dump `--snapshot` ile bağlanır.
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const snap = (await c.query<{ s: string }>('SELECT pg_export_snapshot() AS s')).rows[0]?.s ?? '';
      const database = (await c.query<{ d: string }>('SELECT current_database() AS d')).rows[0]?.d ?? '';
      const serverVersion = (await c.query<{ v: string }>('SHOW server_version')).rows[0]?.v ?? '';
      const tables = await tableStats(c);
      const digest = await grantsDigest(c);
      const migration = await migrationHead(c);
      const createdAt = (opts.now ?? new Date()).toISOString();
      const plain = join(work, 'dump');
      const conn = await pgConnection(opts.url, work);
      await run(tool('pg_dump', opts.tools ?? {}), ['--format=custom', '--no-owner', `--snapshot=${snap}`, '--file', plain, '--dbname', conn.dbname], conn);
      await c.query('COMMIT');
      const stamp = createdAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
      const name = `travel-${database}-${stamp}.dump.enc`;
      const file = join(opts.outDir, name);
      await encryptFile(plain, file, opts.key, { database, createdAt });
      const manifest: Manifest = {
        format: FORMAT,
        database,
        createdAt,
        serverVersion,
        migration,
        tables,
        grantsDigest: digest,
        file: { name, bytes: (await stat(file)).size, sha256: await sha256File(file) },
        key: { version: opts.key.version, cipher: 'aes-256-gcm' },
      };
      const manifestFile = `${file.replace(/\.dump\.enc$/, '')}.manifest.json`;
      await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
      return { file, manifestFile, manifest };
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export interface PostRestoreReport {
  sessions: number;
  refreshFamilies: number;
  deviceLinkCodes: number;
  otpChallenges: number;
  secretEmails: number;
  /**
   * Hedef zamandan sonra tamamlanmış silmeler geri yüklemede `pending_deletion` olarak döner; süresi geldiği için
   * worker'ın `account-purge` işi bunları ilk çalışmada yeniden siler (DAT-05). Yalnız sayı; kimlik yazılmaz.
   */
  dueDeletions: number;
}

async function exists(c: pg.Client, table: string): Promise<boolean> {
  return (await c.query<{ ok: boolean }>('SELECT to_regclass($1) IS NOT NULL AS ok', [table])).rows[0]?.ok === true;
}

/**
 * Geri yüklenen veritabanında iptal edilmiş kimliğin canlanmasını önler; tek işlemde, tekrar çalıştırılabilir.
 * Eski bir yedekte sonradan eklenen tablo yoktur: o adım atlanır (sayı 0).
 */
export async function postRestore(c: pg.Client): Promise<PostRestoreReport> {
  await c.query('BEGIN');
  try {
    const present = new Set<string>();
    for (const t of ['identity.session', 'identity.refresh_token_family', 'identity.device_link_code', 'identity.otp_challenge', 'notifications.email_outbox']) {
      if (await exists(c, t)) present.add(t);
    }
    // Hesap silme (0040) eski yedekte yoktur.
    const deletion = await c.query(
      `SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('identity.app_user') AND attname = 'deletion_effective_at' AND NOT attisdropped`,
    );
    const n = async (sql: string) => {
      const table = /(?:UPDATE|FROM) ([a-z_]+\.[a-z_]+)/.exec(sql)?.[1] ?? '';
      return present.has(table) ? ((await c.query(sql)).rowCount ?? 0) : 0;
    };
    const report: PostRestoreReport = {
      sessions: await n(`UPDATE identity.session SET revoked_at = now(), revoke_reason = 'security' WHERE revoked_at IS NULL`),
      refreshFamilies: await n(
        `UPDATE identity.refresh_token_family SET revoked_at = now(), revoke_reason = 'security' WHERE revoked_at IS NULL`,
      ),
      deviceLinkCodes: await n(`UPDATE identity.device_link_code SET revoked_at = now() WHERE consumed_at IS NULL AND revoked_at IS NULL`),
      otpChallenges: await n(`DELETE FROM identity.otp_challenge WHERE consumed_at IS NULL`),
      secretEmails: await n(
        `UPDATE notifications.email_outbox
            SET status = 'expired', secret_payload_ciphertext = NULL, secret_wrapped_dek = NULL, secret_key_version = NULL
          WHERE status IN ('pending', 'sending', 'failed') AND secret_payload_ciphertext IS NOT NULL`,
      ),
      dueDeletions: (deletion.rowCount ?? 0) > 0
        ? Number(
            (
              await c.query<{ n: string }>(
                `SELECT count(*)::text AS n FROM identity.app_user WHERE status = 'pending_deletion' AND deletion_effective_at <= now()`,
              )
            ).rows[0]?.n ?? 0,
          )
        : 0,
    };
    await c.query('COMMIT');
    return report;
  } catch (err) {
    await c.query('ROLLBACK');
    throw err;
  }
}

export interface VerifyReport {
  ok: boolean;
  database: string;
  backupCreatedAt: string;
  restoredInto: string;
  durationMs: number;
  tables: number;
  rows: number;
  problems: string[];
  postRestore: PostRestoreReport | null;
}

/** Hedefte yalnız restore rolüne ait uygulama şemaları silinir; adı `_restore` ile bitmeyen veritabanına dokunulmaz. */
async function resetTarget(c: pg.Client, source: string): Promise<string> {
  const db = (await c.query<{ d: string }>('SELECT current_database() AS d')).rows[0]?.d ?? '';
  if (!db.endsWith('_restore') || db === source) throw new Error(`hedef veritabanı adı _restore ile bitmeli ve kaynaktan farklı olmalı (${db})`);
  const { rows } = await c.query<{ s: string }>(
    `SELECT n.nspname AS s FROM pg_namespace n
      WHERE n.nspowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
        AND n.nspname NOT IN ('ext', 'public') AND n.nspname NOT LIKE 'pg_%'`,
  );
  // sast-ignore: ts-query-template şema adı katalogdan, escapeIdentifier ile tırnaklı
  for (const r of rows) await c.query(`DROP SCHEMA ${pg.escapeIdentifier(r.s)} CASCADE`);
  return db;
}

export async function verify(opts: {
  file: string;
  manifestFile: string;
  key: BackupKey;
  targetUrl: string;
  migrationsDir: string;
  tools?: PgTools;
  keep?: boolean;
}): Promise<VerifyReport> {
  const started = Date.now();
  const manifest = JSON.parse(await readFile(opts.manifestFile, 'utf8')) as Manifest;
  const problems: string[] = [];
  if (manifest.format !== FORMAT) throw new Error(`manifest biçimi ${manifest.format} desteklenmiyor`);
  const digest = await sha256File(opts.file);
  if (digest !== manifest.file.sha256) throw new Error('yedek dosyasının özeti manifestle uyuşmuyor');
  const work = await mkdtemp(join(tmpdir(), 'travel-verify-'));
  try {
    const plain = join(work, 'dump');
    await decryptFile(opts.file, plain, opts.key, { database: manifest.database, createdAt: manifest.createdAt });
    const tools = opts.tools ?? {};
    const toc = await run(tool('pg_restore', tools), ['--list', plain]);
    const list = join(work, 'toc.list');
    await writeFile(list, toc.split('\n').filter((l) => !SKIP_TOC.some((re) => re.test(l))).join('\n'), { mode: 0o600 });
    return await withClient(opts.targetUrl, async (c) => {
      const restoredInto = await resetTarget(c, manifest.database);
      const conn = await pgConnection(opts.targetUrl, work);
      await run(tool('pg_restore', tools), [
        '--no-owner',
        '--exit-on-error',
        '--single-transaction',
        '--use-list',
        list,
        '--dbname',
        conn.dbname,
        plain,
      ], conn);
      // 1. Migration sürümü ve dosyalarla sağlama toplamları (depodaki migration'lar yedektekiyle aynı mı).
      const head = await migrationHead(c);
      if (head.version !== manifest.migration.version || head.count !== manifest.migration.count) {
        problems.push(`migration ${head.version}/${head.count}, manifest ${manifest.migration.version}/${manifest.migration.count}`);
      }
      const files = new Map((await loadMigrations(opts.migrationsDir)).map((m) => [m.version, m.checksum]));
      const applied = (await c.query<{ version: string; checksum: string }>('SELECT version, checksum FROM migrations.applied')).rows;
      for (const a of applied) if (files.get(a.version) !== a.checksum) problems.push(`migration ${a.version} sağlama toplamı depodakiyle farklı`);
      // 2. Satır sayıları ve RLS.
      const tables = await tableStats(c);
      const byName = new Map(tables.map((t) => [t.table, t]));
      for (const t of manifest.tables) {
        const r = byName.get(t.table);
        if (!r) problems.push(`tablo yok: ${t.table}`);
        else {
          if (r.rows !== t.rows) problems.push(`satır sayısı ${t.table}: ${r.rows}, beklenen ${t.rows}`);
          if (r.rls !== t.rls) problems.push(`RLS durumu farklı: ${t.table}`);
        }
      }
      if (tables.length !== manifest.tables.length) problems.push(`tablo sayısı ${tables.length}, beklenen ${manifest.tables.length}`);
      // 3. Uygulama rollerinin yetkileri.
      if ((await grantsDigest(c)) !== manifest.grantsDigest) problems.push('uygulama rollerinin tablo yetkileri farklı');
      // 4. Bütünlük (41 §17.2 adım 4): silinmemiş her masrafın payları toplamı tutara eşit.
      if (await exists(c, 'ledger.expense')) {
        const unbalanced = await c.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM ledger.expense e
            WHERE e.deleted_at IS NULL
              AND e.amount_kurus <> (SELECT coalesce(sum(s.amount_kurus), 0) FROM ledger.expense_share s WHERE s.expense_id = e.id)`,
        );
        if (Number(unbalanced.rows[0]?.n) !== 0) problems.push(`dengesiz masraf: ${unbalanced.rows[0]?.n}`);
      }
      // 5. Geri yükleme sonrası sertleştirme gerçek şemada çalışmalı.
      const post = await postRestore(c);
      const active = await c.query<{ n: string }>('SELECT count(*)::text AS n FROM identity.session WHERE revoked_at IS NULL');
      if (Number(active.rows[0]?.n) !== 0) problems.push('geri yükleme sonrası açık oturum kaldı');
      if (!opts.keep) await resetTarget(c, manifest.database);
      return {
        ok: problems.length === 0,
        database: manifest.database,
        backupCreatedAt: manifest.createdAt,
        restoredInto,
        durationMs: Date.now() - started,
        tables: tables.length,
        rows: tables.reduce((s, t) => s + t.rows, 0),
        problems,
        postRestore: post,
      };
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function runPostRestore(url: string): Promise<PostRestoreReport> {
  return withClient(url, (c) => postRestore(c));
}
