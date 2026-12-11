// Entegrasyon: ayrı test veritabanında (travel_test) çalışır ve onu sıfırlar.
// 41-data-model §18.1: boş veritabanında up → down → up, şema farkı sıfır; §16.3 rol testleri.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadMigrations, Migrator } from '../src/migrator.ts';

const migratorUrl = process.env.DATABASE_URL_MIGRATOR_TEST ?? '';
const apiUrl = process.env.DATABASE_URL_API_TEST ?? '';
const workerUrl = process.env.DATABASE_URL_WORKER_TEST ?? '';
if (!migratorUrl || !apiUrl || !workerUrl) {
  throw new Error('DATABASE_URL_MIGRATOR_TEST, DATABASE_URL_API_TEST ve DATABASE_URL_WORKER_TEST gerekli');
}

const root = fileURLToPath(new URL('..', import.meta.url));
const migrator = new Migrator({
  connectionString: migratorUrl,
  migrationsDir: `${root}migrations`,
  grantsFile: `${root}grants.sql`,
  log: () => undefined,
});

async function query<T extends pg.QueryResultRow>(url: string, sql: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(sql)).rows;
  } finally {
    await client.end();
  }
}

async function schemaSnapshot(): Promise<string> {
  const rows = await query<{ line: string }>(
    migratorUrl,
    `SELECT table_schema || '.' || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable AS line
       FROM information_schema.columns
      WHERE table_schema NOT IN ('pg_catalog', 'information_schema', 'ext', 'migrations')
      UNION ALL
     SELECT 'constraint:' || conrelid::regclass || ':' || conname || ':' || pg_get_constraintdef(oid)
       FROM pg_constraint
      WHERE connamespace::regnamespace::text NOT IN ('pg_catalog', 'information_schema', 'ext', 'migrations')
      ORDER BY 1`,
  );
  return rows.map((r) => r.line).join('\n');
}

before(async () => {
  const all = await migrator.status();
  await migrator.down(all.filter((m) => m.applied).length);
});

after(async () => {
  await migrator.up();
});

test('up → down → up şema farkı bırakmaz', async () => {
  await migrator.up();
  const first = await schemaSnapshot();
  const all = await migrator.status();
  await migrator.down(all.length);
  assert.equal(await schemaSnapshot(), '');
  await migrator.up();
  assert.equal(await schemaSnapshot(), first);
});

test('sözlüğün ilk sürümü PRD Ek A.5 ile 36 etiket içerir', async () => {
  const rows = await query<{ code: string; vocabulary_version: number }>(
    apiUrl,
    'SELECT code, vocabulary_version FROM catalog.v_published_tag ORDER BY sort_order',
  );
  assert.equal(rows.length, 36);
  assert.equal(rows[0]?.code, 'lakeside');
  assert.equal(rows.at(-1)?.code, 'vegetarian');
  assert.ok(rows.every((r) => r.vocabulary_version === 1));
});

test('app_api katalog temel tablosunu okuyamaz, yalnız yayın görünümünü okur (AZ-02, DAT-04)', async () => {
  await assert.rejects(query(apiUrl, 'SELECT * FROM catalog.tag'), /permission denied/);
  await assert.rejects(query(apiUrl, "INSERT INTO catalog.tag_vocabulary_version (version, change_note) VALUES (99, 'x')"), /permission denied/);
  const rows = await query(apiUrl, 'SELECT 1 FROM catalog.v_published_tag LIMIT 1');
  assert.equal(rows.length, 1);
});

test('uygulama tablolarının sahibi yalnız migrator; uygulama rolü DDL yapamaz', async () => {
  const owners = await query<{ owner: string }>(
    migratorUrl,
    `SELECT DISTINCT pg_get_userbyid(c.relowner) AS owner
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'catalog'`,
  );
  assert.deepEqual(owners.map((o) => o.owner), ['migrator']);
  await assert.rejects(query(apiUrl, 'CREATE TABLE catalog.x (id int)'), /permission denied/);
  await assert.rejects(query(apiUrl, 'CREATE TABLE public.x (id int)'), /permission denied/);
});

test('platform: denetim ve güvenlik olayı ekle-yalnız; bölümler hazır (LOG-03, 41 §14)', async () => {
  const parts = await query<{ n: string }>(
    migratorUrl,
    `SELECT count(*)::text AS n FROM pg_inherits i
       JOIN pg_class p ON p.oid = i.inhparent JOIN pg_namespace ns ON ns.oid = p.relnamespace
      WHERE ns.nspname = 'platform' AND p.relname IN ('audit_log', 'security_event')`,
  );
  assert.equal(parts[0]?.n, '8', 'bu ay + 3 ay, iki tablo');
  await query(
    apiUrl,
    "INSERT INTO platform.audit_log (actor_kind, action, object_type, outcome) VALUES ('system', 'platform.test.probe', 'probe', 'success')",
  );
  await query(apiUrl, "INSERT INTO platform.security_event (event_type, severity) VALUES ('test.probe', 'info')");
  // Uygulama rolü okuyamaz, değiştiremez, silemez.
  await assert.rejects(query(apiUrl, 'SELECT * FROM platform.audit_log'), /permission denied/);
  await assert.rejects(query(apiUrl, "UPDATE platform.audit_log SET reason = 'x'"), /permission denied/);
  await assert.rejects(query(apiUrl, 'DELETE FROM platform.security_event'), /permission denied/);
  await assert.rejects(query(apiUrl, 'SELECT platform.ensure_monthly_partitions(1)'), /permission denied/);
  // Sahip rol de değiştiremez: ana tablo, bölüm ve TRUNCATE dahil.
  const month = await query<{ m: string }>(migratorUrl, "SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY_MM') AS m");
  const part = `platform.audit_log_${month[0]?.m}`;
  await assert.rejects(query(migratorUrl, "UPDATE platform.audit_log SET reason = 'x'"), /ekle-yalnız/);
  await assert.rejects(query(migratorUrl, `DELETE FROM ${part}`), /ekle-yalnız/);
  await assert.rejects(query(migratorUrl, 'TRUNCATE platform.security_event'), /ekle-yalnız/);
  await assert.rejects(query(migratorUrl, `TRUNCATE ${part}`), /ekle-yalnız/);
  // Biçim kısıtları.
  await assert.rejects(
    query(apiUrl, "INSERT INTO platform.audit_log (actor_kind, action, object_type, outcome) VALUES ('system', 'Bad Action', 'x', 'success')"),
    /audit_log_action_ck/,
  );
});

test('platform: idempotency anahtarı biçimi ve 25 saat sınırı veritabanında da zorlanır', async () => {
  const insert = (key: string, hours: number) =>
    query(
      apiUrl,
      `INSERT INTO platform.idempotency_key (actor_kind, actor_id, key, request_fingerprint, method, route_template, expires_at)
       VALUES ('user', '01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e', '${key}', sha256('x'), 'POST', '/v1/x', now() + interval '${hours} hours')`,
    );
  await assert.rejects(insert('short', 24), /idempotency_key_key_ck/);
  await assert.rejects(insert('valid-key-0000000001', 30), /idempotency_key_expiry_ck/);
  await insert('valid-key-0000000001', 24);
  await query(apiUrl, "DELETE FROM platform.idempotency_key WHERE key = 'valid-key-0000000001'");
});

// Rol sınırı (40 §8.7, 41 §16): istemci API'sinin rolü admin nesnelerine hiçbir yoldan ulaşamaz.
// Yetki envanteri tam eşitlikle kilitlidir: yeni bir yetki bu listeye bilerek eklenmeden test düşer.
const APP_API_PRIVILEGES = [
  'catalog.v_published_tag:SELECT',
  'identity.app_user:INSERT',
  'identity.app_user:SELECT',
  'identity.app_user:UPDATE',
  'identity.beta_invite(use_count):UPDATE',
  'identity.beta_invite:SELECT',
  'identity.beta_invite_redemption:INSERT',
  'identity.consent_record:INSERT',
  'identity.consent_record:SELECT',
  'identity.otp_challenge:INSERT',
  'identity.otp_challenge:SELECT',
  'identity.otp_challenge:UPDATE',
  'identity.session:INSERT',
  'identity.session:SELECT',
  'identity.session:UPDATE',
  'identity.v_consent_current:SELECT',
  // E-posta kutusu ve olay outbox'ı yalnız eklenir; api giriş kodunu ve adresi geri okuyamaz.
  'notifications.email_outbox:INSERT',
  'platform.audit_log:INSERT',
  'platform.idempotency_key:DELETE',
  'platform.idempotency_key:INSERT',
  'platform.idempotency_key:SELECT',
  'platform.idempotency_key:UPDATE',
  'platform.outbox:INSERT',
  'platform.security_event:INSERT',
  'schema:catalog:USAGE',
  // Eklenti şeması (PostGIS fonksiyonları); init betiği verir, tablo içermez.
  'schema:ext:USAGE',
  'schema:identity:USAGE',
  'schema:notifications:USAGE',
  'schema:platform:USAGE',
];

// worker (41 §16.1): kimlik, katalog ve admin tablolarına erişmez; yalnız röle, tüketici kaydı ve e-posta.
const APP_WORKER_PRIVILEGES = [
  'notifications.email_outbox:SELECT',
  'notifications.email_outbox:UPDATE',
  'notifications.email_suppression:SELECT',
  'platform.audit_log:INSERT',
  'platform.outbox:SELECT',
  'platform.outbox:UPDATE',
  'platform.processed_event:INSERT',
  'platform.processed_event:SELECT',
  'platform.security_event:INSERT',
  'schema:ext:USAGE',
  'schema:notifications:USAGE',
  'schema:platform:USAGE',
];

async function privileges(role: 'app_api' | 'app_worker'): Promise<string[]> {
  const rows = await query<{ line: string }>(
    migratorUrl,
    `SELECT n.nspname || '.' || c.relname || ':' || a.privilege_type AS line
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE a.grantee = '${role}'::regrole
     UNION ALL
     SELECT n.nspname || '.' || c.relname || '(' || att.attname || '):' || a.privilege_type
       FROM pg_attribute att JOIN pg_class c ON c.oid = att.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL aclexplode(att.attacl) a
      WHERE a.grantee = '${role}'::regrole
     UNION ALL
     SELECT 'schema:' || n.nspname || ':' || a.privilege_type
       FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a
      WHERE a.grantee = '${role}'::regrole
     UNION ALL
     -- Uygulama şemalarındaki fonksiyonlar role de PUBLIC'e de açık olmamalı.
     SELECT 'function:' || p.oid::regprocedure::text || ':' || a.privilege_type
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      WHERE a.grantee IN ('${role}'::regrole, 0) AND n.nspname IN ('catalog', 'identity', 'platform', 'notifications')
      ORDER BY 1`,
  );
  return rows.map((r) => r.line);
}

test('uygulama rollerinin yetki envanteri beklenenle birebir aynı; admin nesnesine yetki yok', async () => {
  const api = await privileges('app_api');
  assert.deepEqual(api.filter((l) => /admin|backoffice/i.test(l)), [], 'app_api admin nesnesine yetki almış');
  assert.deepEqual(api, APP_API_PRIVILEGES);
  const worker = await privileges('app_worker');
  assert.deepEqual(worker.filter((l) => /admin|backoffice/i.test(l)), [], 'app_worker admin nesnesine yetki almış');
  assert.deepEqual(worker, APP_WORKER_PRIVILEGES);
});

test('uygulama rolleri ayrıcalıksız giriş rolleri; başka role geçemez', async () => {
  for (const [name, url] of [['app_api', apiUrl], ['app_worker', workerUrl]] as const) {
    const role = await query<{ super: boolean; bypass: boolean; createrole: boolean; createdb: boolean; memberships: string }>(
      migratorUrl,
      `SELECT rolsuper AS super, rolbypassrls AS bypass, rolcreaterole AS createrole, rolcreatedb AS createdb,
              (SELECT count(*)::text FROM pg_auth_members m WHERE m.member = r.oid) AS memberships
         FROM pg_roles r WHERE rolname = '${name}'`,
    );
    assert.deepEqual(role[0], { super: false, bypass: false, createrole: false, createdb: false, memberships: '0' }, name);
    await assert.rejects(query(url, 'SET ROLE migrator'), /permission denied/, name);
  }
  await assert.rejects(query(workerUrl, 'SET ROLE app_api'), /permission denied/);
  await assert.rejects(query(apiUrl, 'SET ROLE app_worker'), /permission denied/);
});

test('e-posta kutusu: api adresi ve şifreli kodu okuyamaz; son durumda gizli yük kalamaz (41 §13.1)', async () => {
  await assert.rejects(query(apiUrl, 'SELECT to_address FROM notifications.email_outbox'), /permission denied/);
  await assert.rejects(query(apiUrl, 'SELECT payload FROM platform.outbox'), /permission denied/);
  await assert.rejects(query(workerUrl, 'SELECT id FROM identity.app_user'), /permission denied/);
  await assert.rejects(query(workerUrl, 'DELETE FROM notifications.email_outbox'), /permission denied/);
  const base = `INSERT INTO notifications.email_outbox
      (id, category, to_address, to_address_hmac, template_code, template_version, status, sent_at,
       secret_payload_ciphertext, secret_wrapped_dek, secret_key_version, not_after)
    VALUES (uuidv7(), 'security', 'a@example.test', decode(repeat('ab', 32), 'hex'), 'login_code', '1'`;
  await assert.rejects(
    query(migratorUrl, `${base}, 'sent', now(), '\\x01', '\\x02', 1, now())`),
    /email_outbox_terminal_secret_ck/,
  );
  await assert.rejects(query(migratorUrl, `${base}, 'pending', NULL, '\\x01', NULL, 1, now())`), /email_outbox_secret_ck/);
  await assert.rejects(query(migratorUrl, `${base}, 'pending', NULL, '\\x01', '\\x02', 1, NULL)`), /email_outbox_secret_not_after_ck/);
  await assert.rejects(
    query(migratorUrl, `INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, payload)
                        VALUES (uuidv7(), 'email', uuidv7(), 'Email Queued', '{}')`),
    /outbox_event_type_ck/,
  );
});

test('identity: oturum yalnız kullanıcı ya da misafir türünde; admin oturumu bu tabloya giremez', async () => {
  const user = await query<{ id: string }>(
    migratorUrl,
    "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('kisitlar@example.test', 'admin_seed') RETURNING id",
  );
  const uid = user[0]?.id ?? '';
  const session = (kind: string) =>
    query(
      apiUrl,
      `INSERT INTO identity.session (token_hash, kind, user_id, idle_expires_at, absolute_expires_at)
       VALUES (sha256(gen_random_uuid()::text::bytea), '${kind}', '${uid}', now() + interval '7 days', now() + interval '30 days')`,
    );
  try {
    await assert.rejects(session('admin'), /session_kind_ck/);
    await session('user');
    // Mutlak ömür 30 günü aşamaz.
    await assert.rejects(
      query(
        apiUrl,
        `INSERT INTO identity.session (token_hash, kind, user_id, idle_expires_at, absolute_expires_at)
         VALUES (sha256('x'::bytea), 'user', '${uid}', now() + interval '7 days', now() + interval '31 days')`,
      ),
      /session_absolute_ck/,
    );
    // E-posta tek normalizasyon kuralına uyar (PRS-01).
    await assert.rejects(
      query(apiUrl, "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('Buyuk@Example.test', 'beta_invite')"),
      /app_user_email_ck/,
    );
    // Kod başına en fazla 5 deneme.
    await assert.rejects(
      query(
        apiUrl,
        `INSERT INTO identity.otp_challenge (email_normalized, purpose, code_hmac, pepper_version, attempts, expires_at)
         VALUES ('a@example.test', 'login', sha256('x'::bytea), 1, 6, now() + interval '10 minutes')`,
      ),
      /otp_challenge_attempts_ck/,
    );
    // Beta davet sayacı sınırı aşamaz; app_api yalnız sayacı değiştirebilir.
    const invite = await query<{ id: string }>(
      migratorUrl,
      "INSERT INTO identity.beta_invite (code_hmac, max_uses) VALUES (sha256('beta-test'::bytea), 1) RETURNING id",
    );
    const iid = invite[0]?.id ?? '';
    await query(apiUrl, `UPDATE identity.beta_invite SET use_count = 1 WHERE id = '${iid}'`);
    await assert.rejects(query(apiUrl, `UPDATE identity.beta_invite SET use_count = 2 WHERE id = '${iid}'`), /beta_invite_use_count_ck/);
    await assert.rejects(query(apiUrl, `UPDATE identity.beta_invite SET max_uses = 100 WHERE id = '${iid}'`), /permission denied/);
    await assert.rejects(query(apiUrl, "INSERT INTO identity.beta_invite (code_hmac) VALUES (sha256('y'::bytea))"), /permission denied/);
    // Rıza kaydı ekle-yalnız.
    await query(
      apiUrl,
      `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel)
       VALUES ('user', '${uid}', 'privacy_notice', 'shown', 'aydinlatma', 'test', 'web')`,
    );
    await assert.rejects(query(apiUrl, 'UPDATE identity.consent_record SET channel = \'mobile\''), /permission denied/);
    await assert.rejects(query(migratorUrl, 'DELETE FROM identity.consent_record'), /ekle-yalnız/);
    await query(migratorUrl, `DELETE FROM identity.beta_invite WHERE id = '${iid}'`);
  } finally {
    // Rıza satırı silinemez; test kullanıcısı silinince kayıt çok biçimli olduğundan kalır (test veritabanı).
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${uid}'`);
  }
});

test('uygulanmış migration değişirse çalıştırıcı durur', async () => {
  const client = new pg.Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    await client.query("UPDATE migrations.applied SET checksum = 'bozuk' WHERE version = '0001'");
    await assert.rejects(migrator.up(), /değiştirilmiş/);
    // Sağlama toplamını dosyadan yeniden hesaplayıp geri yükle.
    const m = (await loadMigrations(`${root}migrations`)).find((x) => x.version === '0001');
    await client.query("UPDATE migrations.applied SET checksum = $1 WHERE version = '0001'", [m?.checksum]);
  } finally {
    await client.end();
  }
});
