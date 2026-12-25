// Entegrasyon: ayrı test veritabanında (travel_test) çalışır ve onu sıfırlar.
// 41-data-model §18.1: boş veritabanında up → down → up, şema farkı sıfır; §16.3 rol testleri.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { latLngToCell } from 'h3-js';
import pg from 'pg';
import { loadDistricts } from '../src/load-districts.ts';
import { loadSourcePlaces } from '../src/load-places.ts';
import { loadMigrations, Migrator } from '../src/migrator.ts';
import { SAMPLE_IDS } from '../src/seed-catalog.ts';
import { seedWithOperations } from '../src/seed-operations.ts';
import { SYNTHETIC_IDS as S, seedSynthetic } from '../src/seed-synthetic.ts';

const migratorUrl = process.env.DATABASE_URL_MIGRATOR_TEST ?? '';
const apiUrl = process.env.DATABASE_URL_API_TEST ?? '';
const workerUrl = process.env.DATABASE_URL_WORKER_TEST ?? '';
// Panel rolü (0065 yetki denetimi); CI aynı değişkeni api-admin entegrasyon testleri için zaten verir.
const adminUrl = process.env.DATABASE_URL_ADMIN_TEST ?? '';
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
  'schema:assistant:USAGE',
  'function:assistant.ai_reserve(uuid,uuid,text,text,text,integer,integer,integer,integer,bigint,bigint,bigint,bigint):EXECUTE',
  'function:assistant.ai_settle(uuid,timestamp with time zone,text,integer,integer,integer,integer,integer,integer,text):EXECUTE',
  // AI yönetimi (0081; ADM-11): istem sürümlü kapanış, anlatım devre kesicisi ve AI servisinin durum bildirimi.
  'function:assistant.ai_settle(uuid,timestamp with time zone,text,integer,integer,integer,integer,integer,integer,text,text):EXECUTE',
  'function:assistant.open_narration_breaker(integer,integer,integer):EXECUTE',
  'function:assistant.record_service_state(text,text,text,jsonb):EXECUTE',
  'assistant.narration_breaker(epoch):SELECT',
  'assistant.narration_breaker(open):SELECT',
  'platform.feature_flag:SELECT',
  // Ayarlar (0079, ADM-09): istek sınırları, sonuç sayısı, en eski mobil sürüm; yalnız okuma.
  'platform.setting:SELECT',
  'radar.radar_search:SELECT',
  'radar.ranking_version:SELECT',
  // Kayıtlı arama (0088; RAD-11): satır düzeyi güvenlikle; güncelleme yok, kimlik ve oluşturma anı yazılamaz.
  'radar.saved_search(name):INSERT',
  'radar.saved_search(origin_cell_id):INSERT',
  'radar.saved_search(origin_district_id):INSERT',
  'radar.saved_search(query):INSERT',
  'radar.saved_search(time_window):INSERT',
  'radar.saved_search(user_id):INSERT',
  'radar.saved_search:DELETE',
  'radar.saved_search:SELECT',
  'schema:radar:USAGE',
  'radar.radar_search(actor_kind):INSERT',
  'radar.radar_search(user_id):INSERT',
  'radar.radar_search(trip_id):INSERT',
  'radar.radar_search(source):INSERT',
  'radar.radar_search(origin_cell_id):INSERT',
  'radar.radar_search(origin_district_id):INSERT',
  'radar.radar_search(time_window):INSERT',
  'radar.radar_search(stay_type):INSERT',
  'radar.radar_search(stay_nights):INSERT',
  'radar.radar_search(max_drive_minutes):INSERT',
  'radar.radar_search(adults):INSERT',
  'radar.radar_search(children):INSERT',
  'radar.radar_search(pets_count):INSERT',
  'radar.radar_search(pets_size):INSERT',
  'radar.radar_search(budget_pp_max_kurus):INSERT',
  'radar.radar_search(budget_mode):INSERT',
  'radar.radar_search(accommodation_types):INSERT',
  'radar.radar_search(vibe_tags):INSERT',
  'radar.radar_search(region_ids):INSERT',
  'radar.radar_search(result_limit):INSERT',
  'radar.radar_search(result_cap):INSERT',
  'radar.radar_search(ranking_version):INSERT',
  'radar.radar_search(weather_status):INSERT',
  'radar.radar_search(forecast_issued_at):INSERT',
  'radar.radar_search(routing_status):INSERT',
  'radar.radar_search(in_coverage):INSERT',
  'radar.radar_search(coverage_region_ids):INSERT',
  'radar.radar_search(candidate_count):INSERT',
  'radar.radar_search(result_count):INSERT',
  'radar.radar_search(relaxations):INSERT',
  'radar.radar_search(data_as_of):INSERT',
  'radar.radar_search(request_id):INSERT',
  'radar.radar_search(group_summary):INSERT',
  // Radar planları (RAD-B): aramayla aynı transaction'da ekler, okur; oluşturma anını veritabanı kurar.
  'radar.plan_suggestion:SELECT',
  'radar.plan_suggestion(id):INSERT',
  'radar.plan_suggestion(search_id):INSERT',
  'radar.plan_suggestion(rank):INSERT',
  'radar.plan_suggestion(place_id):INSERT',
  'radar.plan_suggestion(region_id):INSERT',
  'radar.plan_suggestion(district_id):INSERT',
  'radar.plan_suggestion(score):INSERT',
  'radar.plan_suggestion(score_components):INSERT',
  'radar.plan_suggestion(reasons):INSERT',
  'radar.plan_suggestion(drive_minutes):INSERT',
  'radar.plan_suggestion(drive_is_approx):INSERT',
  'radar.plan_suggestion(cost_pp_min_kurus):INSERT',
  'radar.plan_suggestion(cost_pp_max_kurus):INSERT',
  'radar.plan_suggestion(cost_total_min_kurus):INSERT',
  'radar.plan_suggestion(cost_total_max_kurus):INSERT',
  'radar.plan_suggestion(weather_confidence):INSERT',
  'radar.plan_suggestion(weather_summary):INSERT',
  'radar.plan_suggestion(plan):INSERT',
  // Plan paylaşımı (PLC-06): yalnız ekleme; okuma token hash'iyle dar fonksiyondan, tablo okunamaz.
  'function:radar.shared_plan(bytea):EXECUTE',
  'radar.plan_share(check_in):INSERT',
  'radar.plan_share(guests):INSERT',
  'radar.plan_share(nights):INSERT',
  'radar.plan_share(pets):INSERT',
  'radar.plan_share(place_id):INSERT',
  'radar.plan_share(plan):INSERT',
  'radar.plan_share(plan_id):INSERT',
  'radar.plan_share(region_id):INSERT',
  'radar.plan_share(token_hash):INSERT',
  // Katalog: yalnız yayın görünümleri (41 §4.1). İletişim ve fotoğraf görünümleri bu dilimde açılmadı.
  'catalog.v_current_price:SELECT',
  'catalog.v_published_experience:SELECT',
  // "Bu bilgi yanlış" bildirimi (PLC-04): yalnız ekleme ve yalnız aktör sütunları; durum ve çözüm yazılamaz.
  'catalog.report(description):INSERT',
  'catalog.report(id):INSERT',
  'catalog.report(place_id):INSERT',
  'catalog.report(priority):INSERT',
  'catalog.report(reason):INSERT',
  'catalog.report(reporter_member_id):INSERT',
  'catalog.report(reporter_rate_key):INSERT',
  'catalog.report(reporter_user_id):INSERT',
  'catalog.report(source):INSERT',
  // İletişim kanalları (PLC-03): yalnız yayındaki tesisin etkin kanalları.
  'catalog.v_published_contact:SELECT',
  'catalog.v_published_experience_tag:SELECT',
  // Tesis fotoğrafı (PLC-01 AC3): yalnız yayındaki tesisin temiz, hak kaydı olan fotoğrafları.
  'catalog.v_published_media:SELECT',
  'catalog.v_published_place:SELECT',
  // Hava hücresi (WX-01): tesisin yalnız 0,1° hücresi.
  'catalog.v_published_place_cell:SELECT',
  // Radar (RAD-B): ilçe kimliği (çeşitlilik) ve "yok" olarak doğrulanmış etiketler (sert his kısıtı).
  'catalog.v_published_place_district:SELECT',
  'catalog.v_published_place_tag:SELECT',
  'catalog.v_published_place_tag_false:SELECT',
  'catalog.v_published_region:SELECT',
  'catalog.v_published_season:SELECT',
  'catalog.v_published_tag:SELECT',
  'catalog.v_published_unit:SELECT',
  'catalog.v_published_unit_tag:SELECT',
  // Tatil takvimi ve rezervasyon politikası (0085): yalnız etkin tatiller ve yayındaki tesisler.
  'catalog.v_holiday:SELECT',
  'catalog.v_place_nature_alert:SELECT',
  'catalog.v_published_booking_policy:SELECT',
  // Tesis soru-cevabı (0088; AI-06): tarihli "var / yok" bilgisi; sayaç yalnız fonksiyonla artar, tablosu okunamaz.
  'catalog.v_published_place_fact:SELECT',
  // Firma paneli (0095, G-107): tablo yetkisi yok, yalnız aktörü oturumdan alan fonksiyonlar.
  'function:catalog.business_add_document(uuid,uuid,text,text,text,integer,text):EXECUTE',
  'function:catalog.business_appeal_claim(uuid,integer,text):EXECUTE',
  'function:catalog.business_remove_document(uuid,uuid):EXECUTE',
  'function:catalog.business_start_claim(uuid,uuid,jsonb,text,text,text,text,text,text,text):EXECUTE',
  'function:catalog.business_submit_claim(uuid,integer):EXECUTE',
  'function:catalog.business_update_claim(uuid,integer,jsonb,text,text,text,text,text,text,text):EXECUTE',
  'function:catalog.business_withdraw_claim(uuid,integer):EXECUTE',
  'function:catalog.my_business_claims(uuid):EXECUTE',
  'function:catalog.my_business_places(uuid):EXECUTE',
  'function:catalog.place_role(uuid):EXECUTE',
  'function:media.finish_user_upload(uuid,integer,bytea):EXECUTE',
  'schema:media:USAGE',
  'function:catalog.record_place_question(uuid,text[],text[]):EXECUTE',
  // Üretim koruması (41 §18.4): sayımı tabloya erişmeden okur.
  'function:catalog.synthetic_place_count():EXECUTE',
  // Sürüş süresi (GEO-02): ıskada motor sonucu yazılır ve çıkış hücresi işaretlenir; silme yalnız worker'da.
  // Veri sürümü yalnız okunur (operatör komutu sahip rolle yazar).
  'geo.grid_cell:INSERT',
  'geo.grid_cell:SELECT',
  'geo.grid_cell:UPDATE',
  'geo.isochrone_cache:INSERT',
  'geo.isochrone_cache:SELECT',
  'geo.isochrone_cache:UPDATE',
  'geo.routing_dataset:SELECT',
  'geo.travel_time_cache:INSERT',
  'geo.travel_time_cache:SELECT',
  'geo.travel_time_cache:UPDATE',
  // İlçe sözlüğü (GEO-01): yalnız görünüm; kaynak izi ve mahalle satırları görünmez.
  'geo.v_district:SELECT',
  'identity.app_user:INSERT',
  'identity.app_user:SELECT',
  'identity.app_user:UPDATE',
  // Apple/Google kimliği (ACC-02): eklenir, okunur; yalnız son kullanım güncellenir. Girişimin bağlama özetleri değişmez.
  // Site şifresi (0089; G-69): yalnız api; özet dışında yazılan alan yok, hesabın kimliği değişmez.
  'identity.user_password(changed_at):UPDATE',
  'identity.user_password(password_hash):INSERT',
  'identity.user_password(password_hash):UPDATE',
  'identity.user_password(user_id):INSERT',
  'identity.user_password:DELETE',
  'identity.user_password:SELECT',
  'function:ledger.user_has_payout_info(uuid):EXECUTE',
  'identity.auth_identity(last_used_at):UPDATE',
  'identity.auth_identity:INSERT',
  'identity.auth_identity:SELECT',
  'identity.oidc_attempt(expires_at):UPDATE',
  'identity.oidc_attempt(finished_at):UPDATE',
  'identity.oidc_attempt(id_email):UPDATE',
  'identity.oidc_attempt(id_issuer):UPDATE',
  'identity.oidc_attempt(id_subject):UPDATE',
  'identity.oidc_attempt(link_user_id):UPDATE',
  'identity.oidc_attempt(status):UPDATE',
  'identity.oidc_attempt:INSERT',
  'identity.oidc_attempt:SELECT',
  // Mobil oturum (SES-M): aile ve token eklenir, okunur; ailede yalnız iptal, token'da yalnız kullanım zamanı güncellenir.
  'identity.refresh_token(used_at):UPDATE',
  'identity.refresh_token:INSERT',
  'identity.refresh_token:SELECT',
  'identity.refresh_token_family(revoke_reason):UPDATE',
  'identity.refresh_token_family(revoked_at):UPDATE',
  'identity.refresh_token_family:INSERT',
  'identity.refresh_token_family:SELECT',
  'identity.beta_invite(use_count):UPDATE',
  'identity.beta_invite:SELECT',
  'identity.beta_invite_redemption:INSERT',
  // Cihaz bağlama kodu (GRP-14): üretilir, okunur; yalnız tüketim ve iptal sütunları güncellenir.
  'identity.device_link_code(consumed_at):UPDATE',
  'identity.device_link_code(consumed_session_id):UPDATE',
  'identity.device_link_code(revoked_at):UPDATE',
  'identity.device_link_code:INSERT',
  'identity.device_link_code:SELECT',
  'identity.consent_record:INSERT',
  'identity.consent_record:SELECT',
  'identity.otp_challenge:INSERT',
  'identity.otp_challenge:SELECT',
  'identity.otp_challenge:UPDATE',
  // Kayıtlı çıkış noktası (GEO-01): satır düzeyi güvenlikle; güncelleme yok, oluşturma zamanı yazılamaz.
  'identity.saved_origin(district_id):INSERT',
  'identity.saved_origin(id):INSERT',
  'identity.saved_origin(label):INSERT',
  'identity.saved_origin(origin_cell_id):INSERT',
  'identity.saved_origin(user_id):INSERT',
  'identity.saved_origin:DELETE',
  'identity.saved_origin:SELECT',
  'identity.session:INSERT',
  'identity.session:SELECT',
  'identity.session:UPDATE',
  'identity.v_consent_current:SELECT',
  // E-posta kutusu ve olay outbox'ı yalnız eklenir; api giriş kodunu ve adresi geri okuyamaz.
  'notifications.email_outbox:INSERT',
  // Dış tıklama (OUT-02): yalnız üç sütun eklenir; kullanıcı ve plan kimliği rıza akışına kadar yazılamaz.
  'outbound.outbound_click(link_id):INSERT',
  'outbound.outbound_click(session_kind):INSERT',
  'outbound.outbound_click(surface):INSERT',
  // Dış bağlantı (EXT-01): yalnız onaylı alan adı ve yayındaki tesis için, görünümden.
  'outbound.v_published_link:SELECT',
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
  'schema:geo:USAGE',
  'schema:identity:USAGE',
  'schema:notifications:USAGE',
  'schema:outbound:USAGE',
  'schema:platform:USAGE',
  'schema:weather:USAGE',
  // Hava önbelleği (WX-01): ıskada tek hücre yazılır; silme yalnız worker'da.
  'weather.forecast_cache:INSERT',
  'weather.forecast_cache:SELECT',
  'weather.forecast_cache:UPDATE',  // Grup planı (GRP-C, GRP-01): satır düzeyi güvenlik üyelikten; oluşturma, düzenleme ve durum geçişi sütun
  // düzeyinde. Durum zaman damgaları, sürüm dışı sayaçlar ve karar alanları tetikleyicide ya da sonraki dilimlerde;
  // seçenek ve kısıt satırları api'den okunmaz (oylama ve uygunluk uçları GRP-05/06'da). Silme yok.
  // Üyelik kapsamı SECURITY DEFINER iki fonksiyondan gelir (politikalar özyinelemeye girmesin).
  'function:trips.actor_manager_trip_ids():EXECUTE',
  'function:trips.actor_member_ids():EXECUTE',
  'function:trips.actor_trip_ids():EXECUTE',
  // Katılım (GRP-03): davet, sayaçlar ve üye satırı yalnız dar fonksiyonla; misafir oturumu üyeliği fonksiyonla denetler.
  'function:trips.guest_member_is_active(uuid,uuid):EXECUTE',
  'function:trips.join_trip(bytea,uuid,text,text):EXECUTE',
  // Hesaba yükseltme ve e-postayla dönüş (ACC-04): misafir satırı yalnız dar fonksiyonlarla bağlanır ve doğrulanır.
  'function:trips.claim_guest_member(uuid):EXECUTE',
  'function:trips.confirm_guest_email(uuid,text):EXECUTE',
  'function:trips.end_membership(uuid):EXECUTE',
  'function:trips.find_rejoin_guest(bytea,text):EXECUTE',
  'function:trips.set_member_role(uuid,text):EXECUTE',
  'function:trips.group_radar_members(uuid):EXECUTE',
  // Oylama (GRP-06): sayımlar ve "oy kabul ediliyor mu" yalnız dar fonksiyonlarla (anonim oylamada eşleşme dönmez).
  'function:trips.poll_accepts_votes(uuid):EXECUTE',
  'function:trips.poll_tallies(uuid):EXECUTE',
  // Misafir birleştirme ve cihaz bağlama (GRP-14): yazma yalnız dar fonksiyonlarla; istekler yalnız okunur.
  'function:trips.accept_member_merge(uuid,integer):EXECUTE',
  'function:trips.device_link_target_ok(uuid,uuid):EXECUTE',
  'function:trips.guest_merge_email_matches(uuid,text):EXECUTE',
  'function:trips.merge_guest_into_account(uuid):EXECUTE',
  'function:trips.merge_self_email(uuid,uuid):EXECUTE',
  'function:trips.propose_member_merge(uuid,uuid):EXECUTE',
  'trips.member_merge_request:SELECT',
  // Davet (GRP-02): hash ve amaç okunamaz; önizleme yalnız dar fonksiyonla; yalnız iptal sütunları güncellenir.
  'function:trips.invite_preview(bytea):EXECUTE',
  'function:trips.invite_share_card(uuid,text):EXECUTE',
  'function:trips.trip_share_card(uuid,text):EXECUTE',
  'function:trips.trip_card_sig(uuid):EXECUTE',
  'function:trips.invite_card_sig(bytea):EXECUTE',
  'function:trips.touch_poll(uuid):EXECUTE',
  'trips.trip_invite(created_at):SELECT',
  'trips.trip_invite(created_by_member_id):INSERT',
  'trips.trip_invite(created_by_member_id):SELECT',
  'trips.trip_invite(expires_at):INSERT',
  'trips.trip_invite(expires_at):SELECT',
  'trips.trip_invite(id):INSERT',
  'trips.trip_invite(id):SELECT',
  'trips.trip_invite(max_uses):INSERT',
  'trips.trip_invite(max_uses):SELECT',
  'trips.trip_invite(revoked_at):SELECT',
  'trips.trip_invite(revoked_at):UPDATE',
  'trips.trip_invite(revoked_by_member_id):SELECT',
  'trips.trip_invite(revoked_by_member_id):UPDATE',
  'trips.trip_invite(token_hash):INSERT',
  'trips.trip_invite(trip_id):INSERT',
  'trips.trip_invite(trip_id):SELECT',
  'trips.trip_invite(use_count):SELECT',
  'schema:trips:USAGE',
  'trips.member_constraint(budget_mode):INSERT',
  'trips.member_constraint(budget_pp_max_kurus):INSERT',
  'trips.member_constraint(district_id):INSERT',
  'trips.member_constraint(district_name):INSERT',
  'trips.member_constraint(max_drive_minutes):INSERT',
  'trips.member_constraint(member_id):INSERT',
  'trips.member_constraint(origin_cell_id):INSERT',
  'trips.member_constraint(preferred_tags):INSERT',
  'trips.member_constraint(required_tags):INSERT',
  'trips.member_constraint(trip_id):INSERT',
  'trips.member_constraint(member_id):SELECT',
  'trips.member_constraint(version):SELECT',
  'trips.member_constraint(origin_cell_id):UPDATE',
  'trips.member_constraint(district_id):UPDATE',
  'trips.member_constraint(district_name):UPDATE',
  'trips.member_constraint(max_drive_minutes):UPDATE',
  'trips.member_constraint(budget_pp_max_kurus):UPDATE',
  'trips.member_constraint(budget_mode):UPDATE',
  'trips.member_constraint(required_tags):UPDATE',
  'trips.member_constraint(updated_at):UPDATE',
  'trips.member_constraint(version):UPDATE',
  'trips.poll(anonymous):INSERT',
  'trips.poll(anonymous):UPDATE',
  'trips.poll(backup_decision_id):INSERT',
  'trips.poll(backup_reason):INSERT',
  'trips.poll(closed_at):UPDATE',
  'trips.poll(closed_by):UPDATE',
  'trips.poll(closed_by_member_id):UPDATE',
  'trips.poll(closes_at):INSERT',
  'trips.poll(closes_at):UPDATE',
  'trips.poll(created_by_member_id):INSERT',
  'trips.poll(id):INSERT',
  'trips.poll(status):UPDATE',
  'trips.poll(trip_id):INSERT',
  'trips.poll(type):INSERT',
  'trips.poll(version):UPDATE',
  'trips.poll:SELECT',
  'trips.poll_option(added_by_member_id):SELECT',
  'trips.poll_option(created_at):SELECT',
  'trips.poll_option(id):SELECT',
  'trips.poll_option(info_changed_at):SELECT',
  'trips.poll_option(info_changed_at):UPDATE',
  'trips.poll_option(place_id):SELECT',
  'trips.poll_option(plan_snapshot):SELECT',
  'trips.poll_option(plan_timeline):SELECT',
  'trips.poll_option(plan_snapshot):UPDATE',
  'trips.poll_option(poll_id):SELECT',
  'trips.poll_option(trip_id):SELECT',
  'trips.poll_option(poll_type):SELECT',
  'trips.poll_option(snapshot_taken_at):SELECT',
  'trips.poll_option(snapshot_taken_at):UPDATE',
  'trips.poll_option(start_date):SELECT',
  'trips.poll_option(end_date):SELECT',
  'trips.poll_option(removed_at):SELECT',
  // Oy (GRP-06): kendi oyu sil + ekle; güncelleme yok. Satır kapsamı politikalarda.
  'trips.vote(date_value):INSERT',
  'trips.vote(member_id):INSERT',
  'trips.vote(option_id):INSERT',
  'trips.vote(plan_rank):INSERT',
  'trips.vote(poll_id):INSERT',
  'trips.vote(poll_type):INSERT',
  'trips.vote(trip_id):INSERT',
  'trips.vote:DELETE',
  'trips.vote:SELECT',
  'trips.poll_option(added_by_member_id):INSERT',
  'trips.poll_option(end_date):INSERT',
  'trips.poll_option(place_id):INSERT',
  'trips.poll_option(plan_snapshot):INSERT',
  'trips.poll_option(plan_timeline):INSERT',
  'trips.poll_option(poll_id):INSERT',
  'trips.poll_option(poll_type):INSERT',
  'trips.poll_option(snapshot_taken_at):INSERT',
  'trips.poll_option(source_plan_suggestion_id):INSERT',
  'trips.poll_option(start_date):INSERT',
  'trips.poll_option(trip_id):INSERT',
  'trips.trip(active_member_count):INSERT',
  'trips.trip(anonymous_votes):INSERT',
  'trips.trip(anonymous_votes):UPDATE',
  // Plan için AI anahtarı (BE-A G-02, 0053).
  'trips.trip(ai_enabled):INSERT',
  'trips.trip(ai_enabled):UPDATE',
  // AI işlem kaydı (0053): içerik sütunları yalnız eklenir; durum, onaylayan ve geri alan güncellenir.
  'trips.ai_action:SELECT',
  'trips.ai_action(trip_id):INSERT',
  'trips.ai_action(feature):INSERT',
  'trips.ai_action(requested_by_member_id):INSERT',
  'trips.ai_action(model_id):INSERT',
  'trips.ai_action(prompt_version):INSERT',
  'trips.ai_action(input_summary):INSERT',
  'trips.ai_action(output_text):INSERT',
  'trips.ai_action(facts_digest):INSERT',
  'trips.ai_action(cost_micros):INSERT',
  'trips.ai_action(status):UPDATE',
  'trips.ai_action(approved_by_member_id):UPDATE',
  'trips.ai_action(approved_at):UPDATE',
  'trips.ai_action(withdrawn_by_member_id):UPDATE',
  'trips.ai_action(withdrawn_at):UPDATE',
  'trips.ai_action(version):UPDATE',
  'trips.trip(booking_owner_member_id):UPDATE',
  'trips.trip(cancel_reason):UPDATE',
  'trips.trip(current_decision_id):UPDATE',
  'trips.trip(created_by_user_id):INSERT',
  'trips.trip(date_window):INSERT',
  // Plan silme (GRP-14, 0052): yalnız silme sütunları; organizatör ve geri alınamazlık tetikleyicide.
  'trips.trip(deleted_at):UPDATE',
  'trips.trip(purge_after):UPDATE',
  'trips.trip(description):INSERT',
  'trips.trip(description):UPDATE',
  'trips.trip(id):INSERT',
  'trips.trip(members_can_add_options):INSERT',
  'trips.trip(members_can_add_options):UPDATE',
  'trips.trip(region_hint_id):INSERT',
  'trips.trip(status):UPDATE',
  'trips.trip(title):INSERT',
  'trips.trip(title):UPDATE',
  'trips.trip(version):UPDATE',
  'trips.trip:SELECT',
  'trips.trip_member(display_name):INSERT',
  'trips.trip_member(id):INSERT',
  'trips.trip_member(pets_count):INSERT',
  'trips.trip_member(pets_size):INSERT',
  'trips.trip_member(role):INSERT',
  'trips.trip_member(rsvp):INSERT',
  'trips.trip_member(trip_id):INSERT',
  'trips.trip_member(car_seats):UPDATE',
  'trips.trip_member(display_name):UPDATE',
  'trips.trip_member(pets_count):UPDATE',
  'trips.trip_member(pets_size):UPDATE',
  'trips.trip_member(rsvp):UPDATE',
  'trips.trip_member(rsvp_updated_at):UPDATE',
  'trips.trip_member(updated_at):UPDATE',
  'trips.trip_member(user_id):INSERT',
  'trips.trip_member(version):UPDATE',
  // Sütun düzeyinde okuma (denetim D-04): misafir e-postası ve doğrulama zamanı yok.
  'trips.trip_member(id):SELECT',
  'trips.trip_member(trip_id):SELECT',
  'trips.trip_member(user_id):SELECT',
  'trips.trip_member(display_name):SELECT',
  'trips.trip_member(role):SELECT',
  'trips.trip_member(rsvp):SELECT',
  'trips.trip_member(pets_count):SELECT',
  'trips.trip_member(pets_size):SELECT',
  'trips.trip_member(car_seats):SELECT',
  'trips.trip_member(joined_via_invite_id):SELECT',
  'trips.trip_member(joined_at):SELECT',
  'trips.trip_member(removed_at):SELECT',
  'trips.trip_member(removal_kind):SELECT',
  'trips.trip_member(removed_by_member_id):SELECT',
  'trips.trip_member(merged_into_member_id):SELECT',
  'trips.trip_member(anonymized_at):SELECT',
  'trips.trip_member(created_at):SELECT',
  'trips.trip_member(updated_at):SELECT',
  'trips.trip_member(version):SELECT',
  'trips.trip_member(rsvp_updated_at):SELECT',
  'trips.trip_status_transition(actor_kind):INSERT',
  'trips.trip_status_transition(actor_member_id):INSERT',
  'trips.trip_status_transition(from_status):INSERT',
  'trips.trip_status_transition(reason):INSERT',
  'trips.trip_status_transition(to_status):INSERT',
  'trips.trip_status_transition(trip_id):INSERT',
  // Karar (GRP-08): ekle ve yalnız yeniden açıldı işaretle.
  'trips.trip_decision(id):INSERT',
  'trips.trip_decision(trip_id):INSERT',
  'trips.trip_decision(decision_no):INSERT',
  'trips.trip_decision(date_option_id):INSERT',
  'trips.trip_decision(plan_option_id):INSERT',
  'trips.trip_decision(start_date):INSERT',
  'trips.trip_decision(end_date):INSERT',
  'trips.trip_decision(place_id):INSERT',
  'trips.trip_decision(plan_snapshot):INSERT',
  'trips.trip_decision(decided_by_member_id):INSERT',
  'trips.trip_decision(differs_from_winner):INSERT',
  'trips.trip_decision(reason):INSERT',
  'trips.trip_decision(superseded_at):UPDATE',
  'trips.trip_decision(superseded_by_member_id):UPDATE',
  'trips.trip_decision(supersede_reason):UPDATE',
  'trips.trip_decision:SELECT',
  // Rezervasyon durumu ve tarihleri (0085; G-12): satırı tetikleyici açar; api yalnız okur ve bu alanları değiştirir.
  'trips.trip_booking:SELECT',
  ...['status', 'deposit_due_on', 'free_cancel_until'].map((c) => `trips.trip_booking(${c}):UPDATE`),
  // Maliyet girdileri (GRP-09): kalem yumuşak silinir; ayar satırı plan başına tek.
  'trips.cost_manual_item(id):INSERT',
  'trips.cost_manual_item(trip_id):INSERT',
  'trips.cost_manual_item(label):INSERT',
  'trips.cost_manual_item(amount_kurus):INSERT',
  'trips.cost_manual_item(scope):INSERT',
  'trips.cost_manual_item(participant_count):INSERT',
  'trips.cost_manual_item(created_by_member_id):INSERT',
  'trips.cost_manual_item(label):UPDATE',
  'trips.cost_manual_item(amount_kurus):UPDATE',
  'trips.cost_manual_item(scope):UPDATE',
  'trips.cost_manual_item(participant_count):UPDATE',
  'trips.cost_manual_item(deleted_at):UPDATE',
  'trips.cost_manual_item(version):UPDATE',
  'trips.cost_manual_item:SELECT',
  'trips.cost_allocation(trip_id):INSERT',
  'trips.cost_allocation(mode):INSERT',
  'trips.cost_allocation(plan_option_id):INSERT',
  'trips.cost_allocation(unit_allocation):INSERT',
  'trips.cost_allocation(activity_participants):INSERT',
  'trips.cost_allocation(set_by_member_id):INSERT',
  'trips.cost_allocation(mode):UPDATE',
  'trips.cost_allocation(plan_option_id):UPDATE',
  'trips.cost_allocation(unit_allocation):UPDATE',
  'trips.cost_allocation(activity_participants):UPDATE',
  'trips.cost_allocation(set_by_member_id):UPDATE',
  'trips.cost_allocation(version):UPDATE',
  'trips.cost_allocation:SELECT',
  // Karar anı maliyet görüntüsü (GRP-09 AC7): yalnız ekleme ve okuma.
  'trips.cost_estimate(trip_id):INSERT',
  'trips.cost_estimate(decision_id):INSERT',
  'trips.cost_estimate(headcount_going):INSERT',
  'trips.cost_estimate(headcount_maybe):INSERT',
  'trips.cost_estimate(allocation_mode):INSERT',
  'trips.cost_estimate(unit_allocation):INSERT',
  'trips.cost_estimate(allocation_options):INSERT',
  'trips.cost_estimate(manual_items):INSERT',
  'trips.cost_estimate(activity_participants):INSERT',
  'trips.cost_estimate(components):INSERT',
  'trips.cost_estimate(warnings):INSERT',
  'trips.cost_estimate(shared_per_person_min_kurus):INSERT',
  'trips.cost_estimate(shared_per_person_max_kurus):INSERT',
  'trips.cost_estimate(per_person_min_kurus):INSERT',
  'trips.cost_estimate(per_person_max_kurus):INSERT',
  'trips.cost_estimate(with_maybe_headcount):INSERT',
  'trips.cost_estimate(with_maybe_min_kurus):INSERT',
  'trips.cost_estimate(with_maybe_max_kurus):INSERT',
  'trips.cost_estimate(total_min_kurus):INSERT',
  'trips.cost_estimate(total_max_kurus):INSERT',
  'trips.cost_estimate:SELECT',
  // Ortak program (GRP-10): yumuşak silme; kaynak ve ekleyen değişmez.
  'trips.itinerary_item(id):INSERT',
  'trips.itinerary_item(trip_id):INSERT',
  'trips.itinerary_item(day):INSERT',
  'trips.itinerary_item(start_time):INSERT',
  'trips.itinerary_item(title):INSERT',
  'trips.itinerary_item(note):INSERT',
  'trips.itinerary_item(place_id):INSERT',
  'trips.itinerary_item(experience_id):INSERT',
  'trips.itinerary_item(responsible_member_id):INSERT',
  'trips.itinerary_item(created_by_member_id):INSERT',
  'trips.itinerary_item(source):INSERT',
  'trips.itinerary_item(source_decision_id):INSERT',
  'trips.itinerary_item(day):UPDATE',
  'trips.itinerary_item(start_time):UPDATE',
  'trips.itinerary_item(title):UPDATE',
  'trips.itinerary_item(note):UPDATE',
  'trips.itinerary_item(place_id):UPDATE',
  'trips.itinerary_item(experience_id):UPDATE',
  'trips.itinerary_item(responsible_member_id):UPDATE',
  'trips.itinerary_item(deleted_at):UPDATE',
  'trips.itinerary_item(version):UPDATE',
  'trips.itinerary_item:SELECT',
  // "Kim ne getiriyor" listesi (GRP-11): kural ortak programla aynı.
  'trips.checklist_item(id):INSERT',
  'trips.checklist_item(trip_id):INSERT',
  'trips.checklist_item(name):INSERT',
  'trips.checklist_item(quantity):INSERT',
  'trips.checklist_item(assignee_member_id):INSERT',
  'trips.checklist_item(template_code):INSERT',
  'trips.checklist_item(created_by_member_id):INSERT',
  'trips.checklist_item(name):UPDATE',
  'trips.checklist_item(quantity):UPDATE',
  'trips.checklist_item(assignee_member_id):UPDATE',
  'trips.checklist_item(done):UPDATE',
  'trips.checklist_item(deleted_at):UPDATE',
  'trips.checklist_item(version):UPDATE',
  'trips.checklist_item:SELECT',
  // Masraf defteri (LED-01): pay tablosu silinip yeniden yazılır; değişiklik kaydı yalnız eklenir, okunmaz.
  'schema:ledger:USAGE',
  'ledger.expense:SELECT',
  'ledger.expense(id):INSERT',
  'ledger.expense(trip_id):INSERT',
  'ledger.expense(payer_member_id):INSERT',
  'ledger.expense(amount_kurus):INSERT',
  'ledger.expense(description):INSERT',
  'ledger.expense(category):INSERT',
  'ledger.expense(spent_on):INSERT',
  'ledger.expense(split_type):INSERT',
  'ledger.expense(created_by_member_id):INSERT',
  'ledger.expense(payer_member_id):UPDATE',
  'ledger.expense(amount_kurus):UPDATE',
  'ledger.expense(description):UPDATE',
  'ledger.expense(category):UPDATE',
  'ledger.expense(spent_on):UPDATE',
  'ledger.expense(split_type):UPDATE',
  'ledger.expense(updated_by_member_id):UPDATE',
  'ledger.expense(deleted_at):UPDATE',
  'ledger.expense(deleted_by_member_id):UPDATE',
  'ledger.expense(version):UPDATE',
  'ledger.expense_share:SELECT',
  'ledger.expense_share:INSERT',
  'ledger.expense_share:DELETE',
  // Ödeyenler (LED-06) ve borç bağlantısı (LED-07, 0083): token özeti okunmaz.
  'ledger.expense_payer:SELECT',
  'ledger.expense_payer:INSERT',
  'ledger.expense_payer:DELETE',
  ...['id', 'trip_id', 'member_id', 'created_by_member_id', 'created_at', 'expires_at', 'last_used_at', 'revoked_at'].map((c) => `ledger.settlement_link(${c}):SELECT`),
  ...['id', 'trip_id', 'member_id', 'created_by_member_id', 'token_hash'].map((c) => `ledger.settlement_link(${c}):INSERT`),
  'ledger.settlement_link(revoked_at):UPDATE',
  'ledger.settlement_link(revoked_by_member_id):UPDATE',
  'ledger.expense_revision(expense_id):INSERT',
  'ledger.expense_revision(trip_id):INSERT',
  'ledger.expense_revision(revision_no):INSERT',
  'ledger.expense_revision(change_type):INSERT',
  'ledger.expense_revision(changed_by_member_id):INSERT',
  'ledger.expense_revision(before):INSERT',
  'ledger.expense_revision(after):INSERT',
  'ledger.transfer:SELECT',
  'ledger.payout_info:SELECT',
  'notifications.notification:SELECT',
  'notifications.notification(read_at):UPDATE',
  'ledger.ledger_export(trip_id):INSERT',
  'ledger.ledger_export(requested_by_member_id):INSERT',
  'ledger.ledger_export(token_hash):INSERT',
  'function:ledger.use_settlement_link(bytea):EXECUTE',
  'function:ledger.consume_ledger_export(bytea):EXECUTE',
  'ledger.payout_info:DELETE',
  'ledger.payout_info(user_id):INSERT',
  'ledger.payout_info(iban_ciphertext):INSERT',
  'ledger.payout_info(wrapped_dek):INSERT',
  'ledger.payout_info(kek_key_id):INSERT',
  'ledger.payout_info(key_version):INSERT',
  'ledger.payout_info(iban_last4):INSERT',
  'ledger.payout_info(iban_ciphertext):UPDATE',
  'ledger.payout_info(wrapped_dek):UPDATE',
  'ledger.payout_info(kek_key_id):UPDATE',
  'ledger.payout_info(key_version):UPDATE',
  'ledger.payout_info(iban_last4):UPDATE',
  'ledger.payout_info(version):UPDATE',
  'ledger.transfer(id):INSERT',
  'ledger.transfer(trip_id):INSERT',
  'ledger.transfer(from_member_id):INSERT',
  'ledger.transfer(to_member_id):INSERT',
  'ledger.transfer(amount_kurus):INSERT',
  'ledger.transfer(note):INSERT',
  'ledger.transfer(created_by_member_id):INSERT',
  'ledger.transfer(status):UPDATE',
  'ledger.transfer(note):UPDATE',
  'ledger.transfer(confirmed_by_member_id):UPDATE',
  'ledger.transfer(cancelled_by_member_id):UPDATE',
  'ledger.transfer(cancel_reason):UPDATE',
  'ledger.transfer(version):UPDATE',
  'trips.v_member_constraint_peer:SELECT',
  'trips.v_member_constraint_self:SELECT',
  // Mobil push cihazları (NOT-03): yalnız aktör bağlamıyla kayıt ve silme; tabloya yetki yok.
  'function:notifications.register_device(text,text,text,text):EXECUTE',
  'function:notifications.delete_device(uuid):EXECUTE',
  // Hesap silme (ACC-05): talep ve geri alma yalnız aktör bağlamıyla çalışan fonksiyonlarla.
  'function:identity.request_account_deletion():EXECUTE',
  // Destekten silinen hesabın analitik satırları (0080, ADM-08): takma kimliği yalnız api üretir.
  'function:identity.support_deletions_to_forget(integer):EXECUTE',
  'function:identity.forget_support_deletion(uuid,bytea):EXECUTE',
  'function:identity.restore_account():EXECUTE',
  // Veri dışa aktarma (ACC-07): tabloya yetki yok; talep, bağlantı ve kimliksiz tek seferlik indirme fonksiyonla.
  'function:identity.request_data_export():EXECUTE',
  'function:identity.issue_data_export_link(uuid,uuid,bytea):EXECUTE',
  'function:identity.consume_data_export(bytea):EXECUTE',
  // Bekleme listesi (ACC-03, 0052): tabloya yetki yok; yanıtı değiştirmeyen tek giriş fonksiyonu. Pazarlama izni
  // e-postadaki onay bağlantısıyla (0056): onay da tek fonksiyon.
  'function:identity.join_waitlist(text,text,text,boolean,text,bytea):EXECUTE',
  'function:identity.confirm_waitlist_marketing(bytea,text):EXECUTE',
  // Pazarlama çıkma bağlantısı (0058): kayıt, bağlantıyla ret ve adrese ret yalnız fonksiyonla; token tablosuna yetki yok.
  // 0059 (D5-07): kayıt teslim adresini de alır; iç ret fonksiyonu (`apply_marketing_withdrawal`) api'ye açık değil.
  'function:identity.issue_marketing_unsubscribe(text,uuid,text,bytea,text):EXECUTE',
  'function:identity.unsubscribe_marketing(bytea,text):EXECUTE',
  'function:identity.withdraw_marketing(text,uuid,text,text):EXECUTE',
  // Analitik (PLT-01): tabloya yetki yok; kayıt (rıza kontrolü içeride) ve rıza geri alınınca silme fonksiyonla.
  'function:platform.record_analytics(text,text,uuid,bytea,bytea):EXECUTE',
  'function:platform.forget_analytics_actor(uuid,bytea):EXECUTE',
  // Servis nabzı (0063; A-14): yalnız `api` adına nabız; tablolara yetki yok.
  'function:platform.record_api_heartbeat(uuid,integer,boolean):EXECUTE',
  // Dış bağlantıların durumu (0082; ADM-12, A-16): yalnız `api` adına yazar; tabloyu okuyamaz.
  'function:platform.record_api_integrations(uuid,jsonb):EXECUTE',
];

/**
 * Adında admin geçen ve worker'ın çalıştırabildiği tek nesne: haftalık özetin alıcı adresleri (0074). Yönetici tablolarına
 * yetki yoktur; bu listeye ekleme bilinçli bir yetki kararıdır (AZ-05).
 */
const WORKER_ADMIN_FUNCTIONS = ['function:identity.admin_digest_recipients():EXECUTE', 'function:identity.admin_report_recipients():EXECUTE'];
// worker (41 §16.1): kimlik, katalog ve admin tablolarına erişmez; yalnız röle, tüketici kaydı ve e-posta.
const APP_WORKER_PRIVILEGES = [
  // Medya işleme ve süpürme (ADM-03; 0072): sonuç alanlarını yazar; tür, tesis, yükleyen ve hak kaydını yazamaz, satır silemez.
  'media.media(created_at):SELECT',
  'media.media(declared_mime):SELECT',
  'media.media(deleted_at):SELECT',
  'media.media(deleted_at):UPDATE',
  'media.media(exif_stripped):UPDATE',
  'media.media(files_removed_at):SELECT',
  'media.media(files_removed_at):UPDATE',
  'media.media(final_key):SELECT',
  'media.media(final_key):UPDATE',
  'media.media(final_prefix):SELECT',
  'media.media(final_prefix):UPDATE',
  'media.media(height):UPDATE',
  'media.media(id):SELECT',
  'media.media(kind):SELECT',
  'media.media(place_id):SELECT',
  'media.media(processed_at):UPDATE',
  'media.media(quarantine_key):SELECT',
  'media.media(reject_reason):UPDATE',
  'media.media(scanned_at):UPDATE',
  'media.media(sha256):SELECT',
  'media.media(size_bytes):SELECT',
  'media.media(size_bytes):UPDATE',
  'media.media(sniffed_mime):UPDATE',
  'media.media(state):SELECT',
  'media.media(state):UPDATE',
  'media.media(updated_at):UPDATE',
  'media.media(upload_expires_at):SELECT',
  'media.media(uploaded_at):SELECT',
  'media.media(version):SELECT',
  'media.media(version):UPDATE',
  'media.media(width):UPDATE',
  'schema:media:USAGE',
  'function:radar.purge_expired_searches(integer):EXECUTE',
  'function:radar.purge_expired_shares(integer):EXECUTE',
  // Analitik saklaması (PLT-01): yalnız süresi geçen satırları silen fonksiyon.
  'function:platform.purge_analytics(integer):EXECUTE',
  // Saklama işi (0057; 41 §15): adım listesi, adım fonksiyonu ve kayıt; tablolara silme yetkisi yok.
  'function:platform.retention_steps():EXECUTE',
  'function:platform.retention_step(text,integer):EXECUTE',
  'function:platform.record_retention_run(text,timestamp with time zone,integer,text):EXECUTE',
  // İş izleme (0063; ADM-10, A-14): iş sonucu, kuyruk anlık görüntüsü ve nabız, panel komutunu alma ve sonuçlandırma
  // yalnız fonksiyonla; tablolara yetki yok.
  'function:platform.record_job_run(text,text,text,integer,text,text,integer):EXECUTE',
  'function:platform.record_job_snapshot(uuid,integer,boolean,jsonb):EXECUTE',
  'function:platform.claim_job_command():EXECUTE',
  'function:platform.finish_job_command(uuid,boolean,text,integer):EXECUTE',
  // Dış bağlantıların durumu (0082; ADM-12, A-16): yalnız `worker` adına yazar; tabloyu okuyamaz.
  'function:platform.record_worker_integrations(uuid,jsonb):EXECUTE',
  // Giriş sağlayıcıları (0067; ADM-16): yalnız SMS satırı fonksiyonla; tabloya yetki yok (Google ve Apple sırları görünmez).
  'function:platform.sms_provider_config():EXECUTE',
  // Oylama son tarihi (GRP-06 AC4): yalnız kapatma fonksiyonu; trips tablolarına doğrudan erişim yok.
  'function:trips.close_due_polls(integer):EXECUTE',
  // Kararın tesisi yayından kalkınca (GRP-08 AC3): yalnız işaretleme fonksiyonu.
  'function:trips.sync_decision_place(uuid):EXECUTE',
  // Bildirim dağıtımı (NOT-01): yalnız alıcı fonksiyonları ve bildirim ekleme.
  'function:trips.notice_audience(uuid,text):EXECUTE',
  'function:trips.notice_member(uuid):EXECUTE',
  'function:trips.notice_poll(uuid):EXECUTE',
  'function:trips.notice_decision(uuid):EXECUTE',
  // Plan silindi bildirimi (GRP-14, 0052): yalnız silinmiş planın kayıtlı üyeleri.
  'function:trips.notice_deleted_audience(uuid):EXECUTE',
  // 0073: yeniden denenen iş, kapanmış oylamayı duyurmaz; plan bildirimi 48 saat sonra gönderilmez
  'function:trips.notice_poll_is_open(uuid):EXECUTE',
  'notifications.email_outbox(not_after):INSERT',
  'function:ledger.notice_expense(uuid,text):EXECUTE',
  'function:ledger.notice_transfer(uuid,text):EXECUTE',
  // E-posta bildirimi ve günlük özet (NOT-02): doğrulanmış adres yalnız fonksiyondan; kutuya işlem iletisi; özet okuması.
  'function:notifications.notice_recipient_email(uuid,uuid):EXECUTE',
  // Teslim anı yetkisi (D2-02): e-posta, push ve özet gönderilmeden önce alıcının etkin planları; satır kapsamı.
  'function:notifications.recipient_active_trips(uuid,uuid,uuid[]):EXECUTE',
  'notifications.email_outbox(scope_user_id):INSERT',
  'notifications.email_outbox(scope_member_id):INSERT',
  'notifications.email_outbox(scope_trip_ids):INSERT',
  // Mobil push (NOT-03): gönderim için cihaz okuması, geçersiz token'ın iptali.
  'notifications.device_token(id):SELECT',
  'notifications.device_token(user_id):SELECT',
  'notifications.device_token(platform):SELECT',
  'notifications.device_token(provider):SELECT',
  'notifications.device_token(token):SELECT',
  'notifications.device_token(revoked_at):SELECT',
  'notifications.device_token(revoked_at):UPDATE',
  // Zamanlanmış bildirimler ve plan yaşam döngüsü (NOT-J): yalnız fonksiyonlar; kayıt tablosuna yetki yok.
  'function:trips.due_poll_reminders(integer):EXECUTE',
  'function:trips.notice_poll_nonvoters(uuid):EXECUTE',
  'function:trips.complete_due_trips(integer):EXECUTE',
  'function:trips.archive_due_trips(integer):EXECUTE',
  'function:trips.due_dates_passed(integer):EXECUTE',
  // Eski plana silme zamanı ve haber (0093; 41 §15.1).
  'function:trips.schedule_idle_purges(integer):EXECUTE',
  'function:trips.weather_watch(numeric,numeric):EXECUTE',
  'function:trips.record_weather_alert(uuid,uuid,text):EXECUTE',
  // Kapora ve ücretsiz iptal son günü (0085; G-12): zamanı gelenler ve alıcılar yalnız fonksiyonla.
  'function:catalog.record_earthquakes(jsonb):EXECUTE',
  'function:trips.due_booking_reminders(integer):EXECUTE',
  'function:trips.due_nature_alerts(integer):EXECUTE',
  'function:trips.notice_merge(uuid):EXECUTE',
  'function:trips.notice_nature(uuid,uuid):EXECUTE',
  'function:trips.notice_booking(uuid,text,date):EXECUTE',
  // Hesap silme (ACC-05): zamanı gelen hesaplar, kalıcı silme ve süresi dolan planın silinmesi; tablolara yetki yok.
  'schema:identity:USAGE',
  'function:identity.due_account_deletions(integer):EXECUTE',
  'function:identity.purge_account(uuid):EXECUTE',
  'function:trips.purge_due_trips(integer):EXECUTE',
  'function:identity.due_iys_consents(integer):EXECUTE',
  'function:identity.mark_iys_consents(uuid[],text):EXECUTE',
  // Telefon bildiriminin sonucu (0087): panel listesi buradan; tabloya yetki yok.
  'function:notifications.record_push(uuid,uuid,text,text):EXECUTE',
  'function:identity.marketing_email_allowed(text):EXECUTE',
  // Haftalık tazelik özeti (0074, ADM-04): bölge ve alan başına sayı ile özetin alıcı adresleri; tablolara yetki yok.
  'function:catalog.freshness_digest():EXECUTE',
  // Bildirim kuyruğu (ADM-06; 0078): süresi yaklaşan bildirimler, açık mı sorusu ve sonuç haberinin sahibi yalnız fonksiyonla.
  'function:catalog.claim_report_alerts(uuid,uuid[]):EXECUTE',
  'function:catalog.report_is_open(uuid):EXECUTE',
  'function:catalog.notice_report(uuid):EXECUTE',
  'function:catalog.notice_business_claim(uuid):EXECUTE',
  'function:catalog.notice_place_name(uuid):EXECUTE',
  // Bekleme listesi daveti (0079, ADM-09): tek kaydın adresi yalnız kodu yazılırken; gönderimden önce geçerlilik sorusu.
  'function:identity.claim_waitlist_invite(uuid,bytea,text):EXECUTE',
  'function:identity.confirm_waitlist_invite(uuid):EXECUTE',
  // Silme bildirimi gönderilmeden hemen önce talep hâlâ bekliyor mu (0084; ACC-05).
  'function:identity.deletion_notice_is_live(uuid):EXECUTE',
  // Destekten silinen hesabın bilgilendirme e-postası (0080, ADM-08): tek talebin adresi, yalnız talep beklerken.
  'function:identity.support_deletion_recipient(uuid):EXECUTE',
  // Aday tesisler (ADM-17; 0076): worker yalnız zamanı gelen kuralı çalıştırır, hiçbir tabloyu okuyamaz.
  'function:research.run_next_rule():EXECUTE',
  'schema:research:USAGE',
  // Sağlayıcı katmanı (ADM-18; 0077): dışarı çıkan tek süreç worker'dır. Ayarı ve anahtarı okur, yalnız durumunu yazar;
  // satış bildirimi ve silme fonksiyonla. Bağlantı, partner ve tıklama tablolarına yetki yok.
  'schema:outbound:USAGE',
  'outbound.provider:SELECT',
  ...['blocked_until', 'last_ok_at', 'last_error_at', 'last_error_code', 'destinations_at', 'bookings_at'].map((c) => `outbound.provider(${c}):UPDATE`),
  'outbound.provider_request:SELECT',
  ...['status', 'error_code', 'retry_at', 'total', 'result', 'finished_at', 'expires_at'].map((c) => `outbound.provider_request(${c}):UPDATE`),
  'outbound.provider_product:SELECT',
  ...['status', 'checked_at', 'from_price', 'currency', 'rating', 'review_count', 'offer_at', 'offer_expires_at'].map((c) => `outbound.provider_product(${c}):UPDATE`),
  'outbound.provider_call:SELECT',
  'outbound.provider_call:INSERT',
  'outbound.provider_destination:SELECT',
  'outbound.provider_destination:INSERT',
  'outbound.provider_destination:DELETE',
  'function:outbound.record_provider_booking(text,text,text,text,date,text,timestamp with time zone):EXECUTE',
  'function:outbound.sweep_provider_data():EXECUTE',
  ...WORKER_ADMIN_FUNCTIONS,
  // 0059 (D5-07, D5-09): taşıyıcıya devirden hemen önce bağlantının alıcısı ve güncel karar.
  'function:identity.marketing_delivery_check(text,bytea):EXECUTE',
  'notifications.email_outbox(id):INSERT',
  'notifications.email_outbox(category):INSERT',
  'notifications.email_outbox(to_address):INSERT',
  'notifications.email_outbox(to_address_hmac):INSERT',
  'notifications.email_outbox(template_code):INSERT',
  'notifications.email_outbox(template_version):INSERT',
  'notifications.email_outbox(payload):INSERT',
  'notifications.email_outbox(dedupe_key):INSERT',
  // 0079 (ADM-09): davet kodu şifreli yükte.
  'notifications.email_outbox(secret_payload_ciphertext):INSERT',
  'notifications.email_outbox(secret_wrapped_dek):INSERT',
  'notifications.email_outbox(secret_key_version):INSERT',
  'notifications.notification(id):SELECT',
  'notifications.notification(recipient_user_id):SELECT',
  'notifications.notification(recipient_member_id):SELECT',
  'notifications.notification(type):SELECT',
  'notifications.notification(trip_id):SELECT',
  'notifications.notification(title):SELECT',
  'notifications.notification(body):SELECT',
  'notifications.notification(created_at):SELECT',
  'notifications.notification(read_at):SELECT',
  'notifications.notification(expires_at):SELECT',
  'schema:ledger:USAGE',
  'notifications.notification(recipient_user_id):INSERT',
  'notifications.notification(recipient_member_id):INSERT',
  'notifications.notification(type):INSERT',
  'notifications.notification(trip_id):INSERT',
  'notifications.notification(subject_id):INSERT',
  'notifications.notification(title):INSERT',
  'notifications.notification(body):INSERT',
  'notifications.notification(dedupe_key):INSERT',
  'schema:trips:USAGE',
  'schema:radar:USAGE',
  // Belge süresi süpürmesi (41 §4.1 katman 3): yalnız gereken sütunlar; belge sahibi ve kanıt okunamaz.
  'catalog.freshness_task(due_at):INSERT',
  'catalog.freshness_task(field):INSERT',
  'catalog.freshness_task(field):SELECT',
  'catalog.freshness_task(hard_deadline_at):INSERT',
  'catalog.freshness_task(place_id):INSERT',
  'catalog.freshness_task(place_id):SELECT',
  'catalog.freshness_task(subject_id):INSERT',
  'catalog.freshness_task(subject_id):SELECT',
  'catalog.license(expires_at):SELECT',
  'catalog.license(id):SELECT',
  'catalog.license(next_due_at):SELECT',
  'catalog.license(place_id):SELECT',
  'catalog.license(superseded_at):SELECT',
  'catalog.license(updated_at):UPDATE',
  'catalog.license(verification_status):SELECT',
  'catalog.license(verification_status):UPDATE',
  'catalog.license(version):SELECT',
  'catalog.license(version):UPDATE',
  'catalog.place(category):SELECT',
  'catalog.place(id):SELECT',
  'catalog.place(status):SELECT',
  'catalog.place(status):UPDATE',
  'catalog.place(suspended_at):UPDATE',
  'catalog.place(suspension_reason):UPDATE',
  'catalog.place(updated_at):UPDATE',
  'catalog.place(version):SELECT',
  'catalog.place(version):UPDATE',
  'function:catalog.synthetic_place_count():EXECUTE',
  // Bölüm bakımı (41 §16.2): DDL yetkisi yerine yalnız izinli tablolarda bölüm açan fonksiyon.
  'function:platform.ensure_monthly_partitions(integer):EXECUTE',
  'schema:assistant:USAGE',
  'function:assistant.ai_sweep_reserved(interval):EXECUTE',
  'notifications.email_outbox:SELECT',
  'notifications.email_outbox:UPDATE',
  'notifications.email_suppression:SELECT',
  // Panel giriş kodu SMS'i (0066): satırı okur, yalnız durum, deneme ve gizli yükün silinmesi yazılır.
  'notifications.sms_outbox:SELECT',
  'notifications.sms_outbox(attempts):UPDATE',
  'notifications.sms_outbox(finished_at):UPDATE',
  'notifications.sms_outbox(last_error_code):UPDATE',
  'notifications.sms_outbox(provider_message_id):UPDATE',
  'notifications.sms_outbox(secret_key_version):UPDATE',
  'notifications.sms_outbox(secret_payload_ciphertext):UPDATE',
  'notifications.sms_outbox(secret_wrapped_dek):UPDATE',
  'notifications.sms_outbox(sent_at):UPDATE',
  'notifications.sms_outbox(status):UPDATE',
  'platform.audit_log:INSERT',
  'platform.outbox:INSERT',
  'platform.outbox:SELECT',
  'platform.outbox:UPDATE',
  'platform.processed_event:INSERT',
  'platform.processed_event:SELECT',
  'platform.security_event:INSERT',
  'platform.state_transition_rule:SELECT',
  // Hava ön ısıtması (WX-01): yalnız hücre görünümü (tesis görünümü değil) ve önbellek tablosu.
  'catalog.v_published_place_cell:SELECT',
  // Sürüş süresi ön hesabı (GEO-02): tesisin yalnız noktası, İstanbul ilçe merkezleri; saklama ve konum
  // değişikliğinde silme. Veri sürümü yalnız okunur.
  'catalog.v_published_place_point:SELECT',
  // AI referans paketi (AI-S): etiket sözlüğü ve yayındaki bölgelerin yalnız pakete giren sütunları.
  'catalog.v_published_region(id):SELECT',
  'catalog.v_published_region(name):SELECT',
  'catalog.v_published_region(slug):SELECT',
  'catalog.v_published_tag(code):SELECT',
  'catalog.v_published_tag(label_tr):SELECT',
  'catalog.v_published_tag(tag_group):SELECT',
  'catalog.v_published_tag(vocabulary_version):SELECT',
  // Tatil adları ve tarihleri de pakete girer (0085; RAD-13).
  'catalog.v_holiday:SELECT',
  'geo.grid_cell:DELETE',
  'geo.grid_cell:INSERT',
  'geo.grid_cell:SELECT',
  'geo.grid_cell:UPDATE',
  'geo.isochrone_cache:DELETE',
  'geo.isochrone_cache:SELECT',
  'geo.routing_dataset:SELECT',
  'geo.travel_time_cache:DELETE',
  'geo.travel_time_cache:INSERT',
  'geo.travel_time_cache:SELECT',
  'geo.travel_time_cache:UPDATE',
  'geo.v_district:SELECT',
  'schema:catalog:USAGE',
  'schema:ext:USAGE',
  'schema:geo:USAGE',
  'schema:notifications:USAGE',
  'schema:platform:USAGE',
  'schema:weather:USAGE',
  'weather.forecast_cache:DELETE',
  'weather.forecast_cache:INSERT',
  'weather.forecast_cache:SELECT',
  'weather.forecast_cache:UPDATE',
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
      WHERE a.grantee IN ('${role}'::regrole, 0) AND n.nspname IN ('assistant', 'catalog', 'identity', 'platform', 'notifications', 'geo', 'media', 'outbound', 'weather', 'radar', 'trips', 'ledger', 'research')
      ORDER BY 1`,
  );
  // Sıra harmanlamaya bağlı kalmasın: karşılaştırma kod birimi sırasıyla.
  return rows.map((r) => r.line).sort();
}

test('uygulama rollerinin yetki envanteri beklenenle birebir aynı; admin nesnesine yetki yok', async () => {
  const api = await privileges('app_api');
  assert.deepEqual(api.filter((l) => /admin|backoffice/i.test(l)), [], 'app_api admin nesnesine yetki almış');
  assert.deepEqual(api, [...APP_API_PRIVILEGES].sort());
  const worker = await privileges('app_worker');
  assert.deepEqual(worker.filter((l) => /admin|backoffice/i.test(l)), WORKER_ADMIN_FUNCTIONS, 'app_worker admin nesnesine yetki almış');
  for (const table of ['admin_user', 'admin_role_assignment', 'admin_local_credential']) {
    await assert.rejects(query(workerUrl, `SELECT 1 FROM identity.${table}`), /permission denied/, table);
  }
  assert.deepEqual(worker, [...APP_WORKER_PRIVILEGES].sort());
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

// --- Katalog (41 §3.2, §4.1, §4.6; İL-01, PLC-02) ---

/** Kısıt adıyla eşleşir: tetikleyicinin RAISE'i adı iletide değil `constraint` alanında taşır (API 422 eşlemesi bunu kullanır). */
const violates = (name: string) => (err: unknown) => {
  const e = err as { constraint?: string; message?: string };
  return e.constraint === name || (e.message ?? '').includes(`"${name}"`);
};

const seed = () => seedSynthetic({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
let slugSeq = 0;

/** Sahip rolle tek bağlantı; BEGIN/COMMIT testte açıkça yazılır (ertelenmiş kısıt commit anında çalışır). */
async function withOwner<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    await client.end();
  }
}

/** Taslak test tesisi (sentetik: bir sonraki fikstür yüklemesi siler). */
async function insertPlace(c: pg.Client, category = 'accommodation', subtype = 'bungalow', point = 'POINT(30.2 40.7)'): Promise<string> {
  slugSeq += 1;
  const r = await c.query<{ id: string }>(
    `INSERT INTO catalog.place (region_id, district_id, category, subtype, name, slug, location, is_synthetic, created_by_admin_id)
     VALUES ($1, $2, $3, $4, '[TEST] DB testi', $5, ext.ST_GeogFromText($6), true, $7) RETURNING id`,
    [S.regionSapancaKartepe, S.districtSapanca, category, subtype, `test-db-${Date.now().toString(36)}-${slugSeq}`, `SRID=4326;${point}`, S.adminSubmitter],
  );
  return r.rows[0]?.id as string;
}

/** Doğrulanmış belge: dört göz, kanıt, sorgu anı. `verifiedAt` SQL ifadesi. */
async function insertVerifiedLicense(c: pg.Client, placeId: string, verifiedAt = 'now()'): Promise<string> {
  slugSeq += 1;
  const media = await c.query<{ id: string }>(
    `INSERT INTO media.media (kind, quarantine_key, uploaded_by_admin_id, place_id, declared_mime, extension, size_bytes)
     VALUES ('license_evidence', $1, $2, $3, 'image/png', 'png', 10) RETURNING id`,
    [`quarantine/dbtest/ev-${slugSeq}-${Date.now().toString(36)}`, S.adminSubmitter, placeId],
  );
  const mediaId = media.rows[0]?.id as string;
  await c.query(
    `UPDATE media.media SET state = 'clean', final_key = $2, final_prefix = 'private', sniffed_mime = 'image/png', exif_stripped = true
     WHERE id = $1`,
    [mediaId, `private/dbtest/ev-${mediaId}.png`],
  );
  const lic = await c.query<{ id: string }>(
    `INSERT INTO catalog.license (place_id, license_type, license_number, license_number_normalized, holder_name, submitted_by_admin_id)
     VALUES ($1, 'tourism_operation', $2, $2, '[TEST] Sahip', $3) RETURNING id`,
    [placeId, `SYN-DB-${slugSeq}-${Date.now().toString(36).toUpperCase()}`, S.adminSubmitter],
  );
  const licenseId = lic.rows[0]?.id as string;
  await c.query(
    `UPDATE catalog.license SET verification_status = 'verified', verified_by_admin_id = $2, evidence_media_id = $3,
       title_match = 'exact', verified_at = ${verifiedAt}, query_performed_at = now()
     WHERE id = $1`,
    [licenseId, S.adminVerifier, mediaId],
  );
  return licenseId;
}

async function publish(c: pg.Client, placeId: string): Promise<void> {
  await c.query("UPDATE catalog.place SET status = 'in_review' WHERE id = $1", [placeId]);
  await c.query("UPDATE catalog.place SET status = 'published', published_at = now() WHERE id = $1", [placeId]);
}

const visibleToApi = async (placeId: string) =>
  (await query(apiUrl, `SELECT 1 FROM catalog.v_published_place WHERE id = '${placeId}'`)).length === 1;

test('sentetik fikstür: yalnız local/ci/staging; idempotent; taslak görünmez (41 §18.4)', async () => {
  await assert.rejects(seedSynthetic({ connectionString: migratorUrl, profile: 'prod' }), /yalnız local, ci ve staging/);
  await assert.rejects(seedSynthetic({ connectionString: migratorUrl, profile: undefined }), /tanımsız/);
  await seed();
  await seed();
  const places = await query<{ n: string }>(apiUrl, 'SELECT count(*)::text AS n FROM catalog.v_published_place');
  assert.equal(places[0]?.n, '6');
  const synthetic = await query<{ n: string }>(apiUrl, 'SELECT catalog.synthetic_place_count()::text AS n');
  assert.equal(synthetic[0]?.n, '7');
  assert.equal(await visibleToApi(S.placeDraft), false);
});

/** Panel örneklerinin silinebilen satırları: sonraki testler ve API testleri boş tablo bekler. */
async function clearOperationRows(): Promise<void> {
  await query(migratorUrl, `DELETE FROM ledger.expense WHERE trip_id::text LIKE '01900000-0000-7000-8001-%'`);
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
  await query(migratorUrl, `DELETE FROM identity.deletion_request WHERE subject_id::text LIKE '01900000-0000-7000-8001-%'`);
  await query(migratorUrl, `DELETE FROM identity.app_user WHERE id::text LIKE '01900000-0000-7000-8001-0000007%'`); // başvuru ve üyelik de gider
  await query(migratorUrl, `DELETE FROM media.media WHERE uploader_kind = 'business'`);
  await query(migratorUrl, `DELETE FROM outbound.outbound_link WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
  await query(migratorUrl, `DELETE FROM notifications.notification WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
  await query(migratorUrl, `DELETE FROM notifications.device_token WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
  for (const table of ['outbound.outbound_click', 'outbound.domain_request', 'platform.job_run', 'platform.retention_run', 'notifications.email_outbox', 'notifications.sms_outbox', 'platform.analytics_event', 'platform.analytics_counter', 'radar.radar_search']) {
    await query(migratorUrl, `DELETE FROM ${table}`);
  }
  await query(migratorUrl, `UPDATE outbound.provider SET enabled = false, partner_id = NULL, comparison = 'unknown', ai_use = 'unknown', rights_note = NULL, rights_reviewed_at = NULL, rights_reviewed_by = NULL`);
  for (const table of ['provider_request', 'provider_call', 'provider_booking', 'provider_destination']) await query(migratorUrl, `DELETE FROM outbound.${table}`);
  await query(migratorUrl, `DELETE FROM outbound.affiliate_partner WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
  await query(migratorUrl, `DELETE FROM catalog.report WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
  await query(migratorUrl, `DELETE FROM catalog.nature_alert WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
  await query(migratorUrl, `DELETE FROM identity.waitlist_entry WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
  await query(migratorUrl, `DELETE FROM identity.beta_invite WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
  await query(migratorUrl, `DELETE FROM radar.ranking_version WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
  for (const table of ['candidate', 'import_rule', 'source_place']) await query(migratorUrl, `DELETE FROM research.${table}`);
  await query(migratorUrl, 'UPDATE research.source SET release = NULL, loaded_at = NULL, place_count = 0');
}

test('panelin işletim örnekleri (ADM-10): yalnız local ve ci, iki kez yüklenince çoğalmaz, yalın fikstür onları yazmaz', async () => {
  const counts = async () =>
    (
      await query<Record<string, number>>(
        migratorUrl,
        `SELECT (SELECT count(*)::integer FROM platform.job_run WHERE job_id LIKE 'synthetic-%') AS runs,
                (SELECT count(DISTINCT outcome)::integer FROM platform.job_run) AS outcomes,
                (SELECT count(DISTINCT trigger)::integer FROM platform.job_run) AS triggers,
                (SELECT count(DISTINCT step)::integer FROM platform.retention_run WHERE id::text LIKE '01900000-0000-7000-8001-%') AS steps,
                (SELECT count(*)::integer FROM notifications.email_outbox WHERE dedupe_key LIKE 'synthetic-%') AS mails,
                (SELECT count(DISTINCT status)::integer FROM notifications.email_outbox WHERE dedupe_key LIKE 'synthetic-%') AS mail_states,
                (SELECT count(*)::integer FROM notifications.sms_outbox WHERE to_number LIKE '+90000000%') AS sms,
                (SELECT count(*)::integer FROM identity.consent_record WHERE id::text LIKE '01900000-0000-7000-8001-%') AS consents,
                (SELECT count(*)::integer FROM platform.admin_iys_deliveries('held', NULL, 100)) AS held,
                (SELECT count(*)::integer FROM notifications.push_delivery) AS pushes,
                (SELECT count(DISTINCT status)::integer FROM notifications.push_delivery) AS push_states,
                (SELECT count(*)::integer FROM platform.job_command WHERE id::text LIKE '01900000-0000-7000-8001-%') AS commands,
                (SELECT count(*)::integer FROM platform.analytics_event) AS events,
                (SELECT count(*)::integer FROM radar.radar_search WHERE request_id LIKE 'synthetic-%') AS searches,
                (SELECT count(*)::integer FROM radar.saved_search) AS saved_searches,
                (SELECT count(DISTINCT topic)::integer FROM catalog.place_question_count WHERE unanswered > 0) AS question_topics,
                (SELECT count(*)::integer FROM outbound.affiliate_partner) AS partners,
                (SELECT count(DISTINCT status)::integer FROM outbound.domain_request) AS domain_requests,
                (SELECT count(*)::integer FROM outbound.outbound_click) AS clicks,
                (SELECT count(*)::integer FROM outbound.provider_product) AS products,
                (SELECT count(*)::integer FROM outbound.provider_call) AS calls,
                (SELECT count(*)::integer FROM outbound.provider_booking) AS bookings,
                (SELECT count(DISTINCT status)::integer FROM research.candidate) AS candidate_states,
                (SELECT count(*)::integer FROM research.candidate) AS candidates,
                (SELECT count(*)::integer FROM catalog.report) AS reports,
                (SELECT count(*)::integer FROM catalog.business_claim) AS claims,
                (SELECT count(DISTINCT status)::integer FROM catalog.business_claim) AS claim_states,
                (SELECT count(*)::integer FROM catalog.place_member) AS members,
                (SELECT count(*)::integer FROM catalog.nature_alert) AS nature_alerts,
                (SELECT count(DISTINCT kind)::integer FROM catalog.nature_alert) AS nature_kinds,
                (SELECT count(DISTINCT sla_state)::integer FROM catalog.v_admin_report) AS sla_states,
                (SELECT count(DISTINCT status)::integer FROM research.import_run) AS import_states,
                (SELECT count(*)::integer FROM identity.v_admin_beta_invite WHERE id::text LIKE '01900000-0000-7000-8001-%') AS codes,
                (SELECT count(DISTINCT state)::integer FROM identity.v_admin_beta_invite WHERE id::text LIKE '01900000-0000-7000-8001-%') AS code_states,
                (SELECT count(*)::integer FROM identity.waitlist_entry WHERE email_normalized LIKE '%@synthetic.invalid') AS waitlist,
                (SELECT count(DISTINCT status)::integer FROM identity.waitlist_entry WHERE email_normalized LIKE '%@synthetic.invalid') AS waitlist_states,
                (SELECT count(*)::integer FROM radar.ranking_version WHERE status = 'draft') AS drafts,
                (SELECT sum(decided_trips)::integer FROM platform.admin_north_star(8)) AS decided`,
      )
    )[0];
  const before = await counts();
  assert.equal(before?.['runs'], 0);
  // Staging'de gerçek worker kendi kayıtlarını yazar: örnek işletim verisi yazılmaz.
  await seedWithOperations({ connectionString: migratorUrl, profile: 'staging', log: () => undefined });
  assert.equal((await counts())?.['runs'], 0);
  const load = () => seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  await load();
  const first = await counts();
  assert.ok(first);
  assert.deepEqual([first['outcomes'], first['triggers'], first['commands'], first['consents']], [3, 3, 4, 6]);
  // Elle çözüm bekleyen iki karar ve her sonuçtan telefon bildirimi (0087).
  assert.deepEqual([first['held'], first['pushes'], first['push_states']], [2, 5, 4]);
  assert.equal(first['steps'], (await query<{ n: number }>(migratorUrl, 'SELECT cardinality(platform.retention_steps()) AS n'))[0]?.n);
  assert.equal(first['mail_states'], 5);
  // Aday tesisler (0076): her aday ve her çalışma durumu örnekte var.
  assert.deepEqual([first['candidate_states'], first['import_states']], [4, 4]);
  // Bildirim kuyruğu (0078): her süre durumu örnekte var; kapananlar dahil 14 bildirim.
  assert.deepEqual([first['reports'], first['sla_states']], [14, 6]);
  // İşletme başvurusu (0095): geri çekilen dışında her durum örnekte var; biri itirazlı.
  assert.deepEqual([first['claims'], first['claim_states'], first['members']], [7, 5, 3]);
  // Doğa uyarıları (0086): her tür örnekte; biri kaldırılmış, biri süresi geçmiş.
  assert.deepEqual([first['nature_alerts'], first['nature_kinds']], [6, 5]);
  // Kayıtlı arama ve tesis soruları (0088): dokuz konunun hepsinde yanıtsız kalan soru var.
  assert.deepEqual([first['saved_searches'], first['question_topics']], [3, 9]);
  // Kapalı beta (0079): kodun ve kaydın her durumu örnekte var; bir sıralama taslağı.
  assert.deepEqual([first['codes'], first['code_states'], first['waitlist'], first['waitlist_states'], first['drafts']], [8, 4, 9, 3, 1]);
  // Destek (0080): iki kez katılmış misafirli bir plan, iki harcama ve destekten silinmesi planlanmış bir hesap.
  assert.deepEqual(
    await query(migratorUrl, `SELECT (SELECT count(*)::integer FROM trips.trip_member WHERE trip_id = '01900000-0000-7000-8001-000000700020') AS members,
        (SELECT count(*)::integer FROM ledger.expense WHERE trip_id = '01900000-0000-7000-8001-000000700020') AS expenses,
        (SELECT string_agg(u.status || ':' || r.channel, ',') FROM identity.deletion_request r JOIN identity.app_user u ON u.id = r.subject_id WHERE r.ticket_ref = 'DSK-ORNEK-1') AS deletion`),
    [{ members: 5, expenses: 2, deletion: 'pending_deletion:email' }],
  );
  // Sağlayıcı (0077): örnek hiçbir zaman açık ya da anahtarlı gelmez; dışarı çıkılmaz.
  assert.deepEqual([first['products'], first['calls'], first['bookings']], [3, 42, 5]);
  assert.deepEqual(await query(migratorUrl, 'SELECT enabled, secret_id FROM outbound.provider'), [{ enabled: false, secret_id: null }]);
  // Sonuç kodları işçinin yazdığı kodlardır (job-monitor.ts): panelde ham kod görünmez.
  assert.deepEqual(
    (await query<{ c: string }>(migratorUrl, `SELECT DISTINCT result_code AS c FROM platform.job_command WHERE id::text LIKE '01900000-0000-7000-8001-%' ORDER BY 1`)).map((r) => r.c),
    ['job_not_found', 'not_claimed', 'paused', 'resumed'],
  );
  assert.ok((first['decided'] ?? 0) >= 34 && (first['searches'] ?? 0) > 150, JSON.stringify(first));
  await load();
  assert.deepEqual(await counts(), first);
  // Kişiye ulaşabilecek adres yok (LOG-02).
  const open = await query(migratorUrl, `SELECT 1 FROM notifications.email_outbox WHERE dedupe_key LIKE 'synthetic-%' AND to_address NOT LIKE '%@synthetic.invalid'`);
  assert.equal(open.length, 0);
  await clearOperationRows();
});

test('İL-01 katman 1: belgesiz konaklama yayımlanamaz; belge aynı transaction\'da doğrulanırsa yayımlanır', async () => {
  await withOwner(async (c) => {
    await c.query('BEGIN');
    const bare = await insertPlace(c);
    await publish(c, bare);
    // Ertelenmiş kısıt: hata satırda değil commit anında.
    await assert.rejects(c.query('COMMIT'), violates('place_publishable_license_ck'));

    await c.query('BEGIN');
    const place = await insertPlace(c);
    const license = await insertVerifiedLicense(c, place);
    await publish(c, place);
    await c.query('COMMIT');
    assert.equal(await visibleToApi(place), true);
    // Belge yayındayken geçersiz kılınamaz; önce tesis askıya alınır.
    await c.query('BEGIN');
    await c.query("UPDATE catalog.license SET verification_status = 'invalid', invalid_reason = 'test' WHERE id = $1", [license]);
    await assert.rejects(c.query('COMMIT'), violates('place_publishable_license_ck'));
    await c.query('BEGIN');
    await c.query("UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'ops' WHERE id = $1", [place]);
    await c.query("UPDATE catalog.license SET verification_status = 'invalid', invalid_reason = 'test' WHERE id = $1", [license]);
    await c.query('COMMIT');
    assert.equal(await visibleToApi(place), false);

    // Aktivite belge gerektirmez.
    await c.query('BEGIN');
    const activity = await insertPlace(c, 'activity', 'atv');
    await publish(c, activity);
    await c.query('COMMIT');
    assert.equal(await visibleToApi(activity), true);
  });
});

test('İL-01 kısıtları: dört göz, ilk durum, geçiş kuralı, 180 gün tetikleyiciyle hesaplanır', async () => {
  await withOwner(async (c) => {
    await c.query('BEGIN');
    const place = await insertPlace(c);
    const license = await insertVerifiedLicense(c, place);
    await publish(c, place);
    await c.query('COMMIT');
    // Belgeyi giren doğrulayamaz (BUS-01).
    await assert.rejects(
      c.query('UPDATE catalog.license SET verified_by_admin_id = submitted_by_admin_id WHERE id = $1', [license]),
      violates('license_four_eyes_ck'),
    );
    // Belge doğrulanmış başlayamaz; tesis taslak dışında başlayamaz.
    await assert.rejects(
      c.query(
        `INSERT INTO catalog.license (place_id, license_type, license_number, license_number_normalized, holder_name,
           submitted_by_admin_id, verification_status) VALUES ($1, 'other', 'X1', 'X1', 'x', $2, 'verified')`,
        [place, S.adminSubmitter],
      ),
      violates('license_initial_state_ck'),
    );
    // Geçiş tablosunda olmayan geçiş (published → draft).
    await assert.rejects(c.query("UPDATE catalog.place SET status = 'draft' WHERE id = $1", [place]), violates('place_transition_ck'));
    // Son tarih elle uzatılamaz: tetikleyici doğrulama anından yeniden hesaplar.
    await c.query("UPDATE catalog.license SET expires_at = now() + interval '10 years' WHERE id = $1", [license]);
    const r = await c.query<{ ok: boolean }>(
      `SELECT expires_at = verified_at + interval '180 days' AND next_due_at = verified_at + interval '150 days' AS ok
         FROM catalog.license WHERE id = $1`,
      [license],
    );
    assert.equal(r.rows[0]?.ok, true);
    // Bir tesisin tek güncel belgesi olur.
    await assert.rejects(
      c.query(
        `INSERT INTO catalog.license (place_id, license_type, license_number, license_number_normalized, holder_name, submitted_by_admin_id)
         VALUES ($1, 'other', 'X2', 'X2', 'x', $2)`,
        [place, S.adminSubmitter],
      ),
      violates('license_current_uq'),
    );
  });
});

test('İL-01 katman 2: süresi geçen belgeli tesis, süpürme işi çalışmadan görünümden düşer', async () => {
  const place = await withOwner(async (c) => {
    await c.query('BEGIN');
    const id = await insertPlace(c);
    // Belge 2 saniye sonra 180. gününü dolduracak biçimde doğrulanmış.
    await insertVerifiedLicense(c, id, "now() - interval '180 days' + interval '2 seconds'");
    await publish(c, id);
    await c.query(
      `INSERT INTO catalog.unit (place_id, name, unit_type, capacity_adults) VALUES ($1, '[TEST] ünite', 'bungalow', 2)`,
      [id],
    );
    await c.query('COMMIT');
    return id;
  });
  assert.equal(await visibleToApi(place), true);
  await new Promise((r) => setTimeout(r, 2_500));
  assert.equal(await visibleToApi(place), false);
  const units = await query(apiUrl, `SELECT 1 FROM catalog.v_published_unit WHERE place_id = '${place}'`);
  assert.equal(units.length, 0);
  // Durum hâlâ "published": görünüm, worker kesintisinde de kuralı uygular.
  const status = await query<{ status: string }>(migratorUrl, `SELECT status FROM catalog.place WHERE id = '${place}'`);
  assert.equal(status[0]?.status, 'published');
});

test('katalog rol sınırı: api temel tabloyu, belge sahibini, admin ve medya tablosunu okuyamaz; worker yalnız izinli sütun', async () => {
  for (const table of ['catalog.place', 'catalog.license', 'catalog.price_observation', 'catalog.unit', 'identity.admin_user', 'media.media', 'geo.district']) {
    await assert.rejects(query(apiUrl, `SELECT * FROM ${table} LIMIT 1`), /permission denied/, table);
  }
  // Görünümde belge sahibi, kanıt ve admin kimliği sütunu yok (API-02).
  await assert.rejects(query(apiUrl, 'SELECT holder_name FROM catalog.v_published_place'), /does not exist/);
  await assert.rejects(query(apiUrl, 'SELECT evidence_media_id FROM catalog.v_published_place'), /does not exist/);
  for (const table of ['catalog.contact_channel', 'outbound.outbound_link', 'outbound.allowed_domain', 'outbound.affiliate_partner']) {
    await assert.rejects(query(apiUrl, `SELECT * FROM ${table} LIMIT 1`), /permission denied/, table);
  }
  await assert.rejects(query(workerUrl, 'SELECT holder_name FROM catalog.license'), /permission denied/);
  await assert.rejects(query(workerUrl, "UPDATE catalog.license SET license_number = 'x'"), /permission denied/);
  await assert.rejects(query(workerUrl, 'SELECT name FROM catalog.place'), /permission denied/);
  await assert.rejects(query(workerUrl, 'SELECT * FROM catalog.price_observation'), /permission denied/);
  await assert.rejects(
    query(workerUrl, `INSERT INTO catalog.freshness_task (place_id, field, due_at, status) VALUES ('${S.placeCamp}', 'license', now(), 'done')`),
    /permission denied/,
  );
  await assert.rejects(query(workerUrl, 'SELECT * FROM identity.admin_user'), /permission denied/);
});

test('katalog veri kısıtları: konum bölgede, ünite yalnız konaklamada, fiyat konusu tek, 90+ gün tutar görünmez', async () => {
  await withOwner(async (c) => {
    await assert.rejects(insertPlace(c, 'accommodation', 'bungalow', 'POINT(27.9 41.8)'), violates('place_location_in_region_ck'));
    await assert.rejects(insertPlace(c, 'activity', 'bungalow'), violates('place_subtype_fk'));
    await assert.rejects(
      c.query(`INSERT INTO catalog.unit (place_id, name, unit_type, capacity_adults) VALUES ($1, 'x', 'bungalow', 2)`, [S.placeAtv]),
      violates('unit_place_fk'),
    );
    await assert.rejects(
      c.query(
        `INSERT INTO catalog.price_observation (subject_type, unit_id, experience_id, root_place_id, amount_kurus, basis,
           valid_from, valid_to, observed_at, source, observed_by_admin_id)
         VALUES ('unit', $1, $2, $3, 100, 'per_unit_night', current_date, current_date, now(), 'phone', $4)`,
        [S.unitBungalowLarge, S.experienceAtv, S.placeBungalow, S.adminSubmitter],
      ),
      violates('price_observation_subject_ck'),
    );
    await assert.rejects(
      c.query(
        `INSERT INTO catalog.price_observation (subject_type, experience_id, root_place_id, amount_kurus, basis,
           valid_from, valid_to, observed_at, source, observed_by_admin_id)
         VALUES ('experience', $1, $2, 100, 'per_unit_night', current_date, current_date, now(), 'phone', $3)`,
        [S.experienceAtv, S.placeAtv, S.adminSubmitter],
      ),
      violates('price_observation_unit_basis_ck'),
    );
    // Ünite başka tesisin kökü altında fiyatlanamaz (bileşik FK).
    await assert.rejects(
      c.query(
        `INSERT INTO catalog.price_observation (subject_type, unit_id, root_place_id, amount_kurus, basis,
           valid_from, valid_to, observed_at, source, observed_by_admin_id)
         VALUES ('unit', $1, $2, 100, 'per_unit_night', current_date, current_date, now(), 'phone', $3)`,
        [S.unitBungalowLarge, S.placeCamp, S.adminSubmitter],
      ),
      violates('price_observation_unit_fk'),
    );
    await assert.rejects(
      c.query(`INSERT INTO catalog.contact_channel (place_id, type, value) VALUES ($1, 'phone', '0555 000 00 00')`, [S.placeCafe]),
      violates('contact_channel_value_ck'),
    );
    await assert.rejects(c.query('DELETE FROM identity.admin_user WHERE id = $1', [S.adminSubmitter]), /silinmez/);
  });
  const prices = await query<{ amount_kurus: string | null; display_allowed: boolean; age_days: number }>(
    apiUrl,
    'SELECT amount_kurus, display_allowed, age_days FROM catalog.v_current_price ORDER BY age_days',
  );
  assert.ok(prices.length > 0);
  for (const p of prices) {
    assert.equal(p.display_allowed, p.age_days < 90);
    assert.equal(p.amount_kurus === null, p.age_days >= 90, 'eski tutar api rolüne ulaşmamalı');
  }
  // Test tesislerini temizle (sentetik; fikstür yeniden yüklenir).
  await seed();
});

test('dış bağlantı kısıtları: yalnız https ve izinli alan adı; kullanıcı bilgisi, port, ters bölü yok (EXT-01)', async () => {
  const insertLink = (c: pg.Client, url: string, domain: string, extra: Record<string, unknown> = {}) => {
    const row = { place_id: S.placeGlamping, kind: 'direct', label: 'x', template_kind: 'static', partner_id: null, disclosure: null, ...extra };
    return c.query(
      `INSERT INTO outbound.outbound_link (place_id, kind, label, url, allowed_domain, template_kind, partner_id, disclosure,
         created_by_admin_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [row.place_id, row.kind, row.label, url, domain, row.template_kind, row.partner_id, row.disclosure, S.adminSubmitter],
    );
  };
  await withOwner(async (c) => {
    const domain = 'deniz-kenari-glamping.test';
    await c.query('BEGIN');
    for (const [url, ck] of [
      ['http://deniz-kenari-glamping.test/', 'outbound_link_url_ck'],
      ['https://evil.test@deniz-kenari-glamping.test/', 'outbound_link_url_ck'],
      ['https://deniz-kenari-glamping.test:8443/', 'outbound_link_url_ck'],
      ['https://deniz-kenari-glamping.test\\@evil.test/', 'outbound_link_url_ck'],
      ['https://deniz-kenari-glamping.test/ x', 'outbound_link_url_ck'],
      ['https://evil.test/', 'outbound_link_domain_ck'],
      ['https://deniz-kenari-glamping.test.evil.test/', 'outbound_link_domain_ck'],
      ['https://xdeniz-kenari-glamping.test/', 'outbound_link_domain_ck'],
    ] as const) {
      await c.query('SAVEPOINT s');
      // CHECK kısıtları ad sırasıyla denetlenir: host'u bozan adres (userinfo) önce domain_ck'ye takılabilir.
      const either = (err: unknown) => violates(ck)(err) || violates('outbound_link_domain_ck')(err);
      await assert.rejects(insertLink(c, url, domain), ck === 'outbound_link_url_ck' ? either : violates(ck), url);
      await c.query('ROLLBACK TO SAVEPOINT s');
    }
    await c.query('SAVEPOINT s');
    // Alt alan adı izinli; liste dışı alan adı FK ile reddedilir.
    await insertLink(c, 'https://www.deniz-kenari-glamping.test/a', domain);
    await assert.rejects(insertLink(c, 'https://evil.test/', 'evil.test'), violates('outbound_link_allowed_domain_fkey'));
    await c.query('ROLLBACK TO SAVEPOINT s');
    // Hazır mesaj yalnız wa.me numara adresinde; affiliate partner ve ifşa metni ister; kanal bağlantısı direct.
    await assert.rejects(insertLink(c, 'https://deniz-kenari-glamping.test/', domain, { template_kind: 'whatsapp_prefill' }), violates('outbound_link_whatsapp_ck'));
    await c.query('ROLLBACK TO SAVEPOINT s');
    await assert.rejects(insertLink(c, 'https://deniz-kenari-glamping.test/', domain, { kind: 'affiliate', disclosure: 'ifşa' }), violates('outbound_link_partner_ck'));
    await c.query('ROLLBACK TO SAVEPOINT s');
    await assert.rejects(
      insertLink(c, 'https://www.partner.test/', 'partner.test', { kind: 'affiliate', partner_id: S.partnerTest }),
      violates('outbound_link_disclosure_ck'),
    );
    await c.query('ROLLBACK TO SAVEPOINT s');
    await assert.rejects(insertLink(c, 'https://deniz-kenari-glamping.test/', domain, { label: null }), violates('outbound_link_label_ck'));
    await c.query('ROLLBACK TO SAVEPOINT s');
    // İzinli alan adı biçimi ve dört göz.
    for (const bad of ['Evil.test', 'https://evil.test', 'evil', '-evil.test', 'evil..test', 'evil.test.']) {
      await assert.rejects(
        c.query(`INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id) VALUES ($1, 'direct', $2)`, [bad, S.adminSubmitter]),
        violates('allowed_domain_format_ck'),
        bad,
      );
      await c.query('ROLLBACK TO SAVEPOINT s');
    }
    await assert.rejects(
      c.query(
        `INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id, approved_by_admin_id) VALUES ('ok.test', 'direct', $1, $1)`,
        [S.adminSubmitter],
      ),
      violates('allowed_domain_four_eyes_ck'),
    );
  });
});

test('dış bağlantı rol sınırı: api yalnız görünümü okur, tıklamayı kimliksiz ekler; worker erişemez; bölümler hazır', async () => {
  const links = await query<{ id: string }>(apiUrl, 'SELECT id FROM outbound.v_published_link ORDER BY id');
  assert.ok(links.length > 0);
  assert.ok(!links.some((l) => l.id === S.linkDraftWhatsapp), 'taslak tesisin bağlantısı görünmemeli');
  await query(apiUrl, `INSERT INTO outbound.outbound_click (link_id, surface, session_kind) VALUES ('${S.linkBungalowWebsite}', 'place_page', 'anonymous')`);
  await assert.rejects(query(apiUrl, 'SELECT * FROM outbound.outbound_click'), /permission denied/);
  await assert.rejects(
    query(apiUrl, `INSERT INTO outbound.outbound_click (link_id, surface, session_kind, user_id) VALUES ('${S.linkBungalowWebsite}', 'place_page', 'user', '${S.adminSubmitter}')`),
    /permission denied/,
  );
  await assert.rejects(query(apiUrl, "UPDATE outbound.outbound_click SET surface = 'plan_card'"), /permission denied/);
  for (const table of ['outbound.outbound_link', 'outbound.outbound_click', 'outbound.v_published_link', 'catalog.v_published_contact']) {
    await assert.rejects(query(workerUrl, `SELECT * FROM ${table} LIMIT 1`), /permission denied/, table);
  }
  await assert.rejects(
    query(migratorUrl, `INSERT INTO outbound.outbound_click (link_id, surface, session_kind) VALUES ('${S.linkBungalowWebsite}', 'ads', 'anonymous')`),
    violates('outbound_click_surface_ck'),
  );
  const parts = await query<{ n: string }>(
    migratorUrl,
    `SELECT count(*)::text AS n FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent
      WHERE p.oid = 'outbound.outbound_click'::regclass`,
  );
  assert.equal(parts[0]?.n, '4', 'bu ay + 3 ay');
  // worker bölüm bakımını çalıştırabilir (mevcut bölümler için yeni tablo açılmaz); api çalıştıramaz.
  assert.deepEqual(await query(workerUrl, 'SELECT platform.ensure_monthly_partitions(3) AS n'), [{ n: 0 }]);
  await assert.rejects(query(workerUrl, 'CREATE TABLE outbound.x (id int)'), /permission denied/);
});

test('bildirim (PLC-04): api yalnız ekler, durum ve çözüm yazamaz, geri okuyamaz; kısıtlar ve günlük sınır', async () => {
  const key = (n: number) => `'\\x${n.toString(16).padStart(64, '0')}'::bytea`;
  const insert = (cols: string, vals: string) => query(apiUrl, `INSERT INTO catalog.report (${cols}) VALUES (${vals})`);
  const base = 'id, place_id, source, reason, priority, reporter_rate_key';
  const ok = (rk: number, extra = '') =>
    `uuidv7(), '${S.placeBungalow}', 'user', 'price', 'p2', ${key(rk)}${extra}`;
  await insert(base, ok(1));
  await assert.rejects(query(apiUrl, 'SELECT id FROM catalog.report'), /permission denied/);
  await assert.rejects(query(apiUrl, "UPDATE catalog.report SET status = 'resolved'"), /permission denied/);
  await assert.rejects(query(apiUrl, 'DELETE FROM catalog.report'), /permission denied/);
  await assert.rejects(insert(`${base}, status`, `${ok(2)}, 'resolved'`), /permission denied/);
  await assert.rejects(insert(`${base}, received_at`, `${ok(2)}, now() - interval '2 days'`), /permission denied/);
  await assert.rejects(insert(`${base}, official_ref`, `${ok(2)}, 'KEP-1'`), /permission denied/);
  await assert.rejects(query(workerUrl, 'SELECT * FROM catalog.report'), /permission denied/);
  // Kısıtlar: resmi neden yalnız resmi uyarıda; belge nedeni yüksek öncelik; kullanıcı bildirimi tesise bağlı.
  const bad: [string, string, string][] = [
    [base, `uuidv7(), '${S.placeBungalow}', 'user', 'official', 'p0', ${key(3)}`, 'report_official_reason_ck'],
    [base, `uuidv7(), '${S.placeBungalow}', 'user', 'license', 'p2', ${key(3)}`, 'report_license_priority_ck'],
    [base, `uuidv7(), NULL, 'user', 'price', 'p2', ${key(3)}`, 'report_place_ck'],
    [base, `uuidv7(), '${S.placeBungalow}', 'official_notice', 'official', 'p0', NULL`, 'report_official_ck'],
    [`${base}, description`, `${ok(3)}, 'zil' || chr(7)`, 'report_description_ck'],
    [`${base}, description`, `${ok(3)}, 'yön' || chr(8238)`, 'report_description_ck'],
    [`${base}, description`, `${ok(3)}, ''`, 'report_description_ck'],
    [base, `uuidv7(), '${S.placeBungalow}', 'user', 'price', 'p2', '\\x01'::bytea`, 'report_rate_key_ck'],
    [`${base}, reporter_member_id`, `${ok(3)}, uuidv7()`, 'report_reporter_ck'],
  ];
  for (const [cols, vals, ck] of bad) {
    await assert.rejects(insert(cols, vals), violates(ck), ck);
  }
  // Durum geçişi: açık → çözüldü kapanış alanlarıyla; çözülmüş → açık yasak.
  await withOwner(async (c) => {
    const [r] = (await c.query<{ id: string }>(`SELECT id FROM catalog.report WHERE reporter_rate_key = ${key(1)}`)).rows;
    await assert.rejects(c.query(`UPDATE catalog.report SET status = 'resolved' WHERE id = $1`, [r?.id]), violates('report_closed_ck'));
    await c.query(
      `UPDATE catalog.report SET status = 'resolved', resolved_at = now(), resolved_by_admin_id = $2, resolution = 'data_corrected' WHERE id = $1`,
      [r?.id, S.adminVerifier],
    );
    await assert.rejects(
      c.query(`UPDATE catalog.report SET status = 'open', resolved_at = NULL, resolved_by_admin_id = NULL, resolution = NULL WHERE id = $1`, [r?.id]),
      violates('report_transition_ck'),
    );
  });
  // Günlük sınır: aynı aktör + tesis için eşzamanlı 6 ekleme → tam 3 satır (danışma kilidi).
  const burst = await Promise.allSettled(Array.from({ length: 6 }, () => insert(base, ok(9))));
  assert.equal(burst.filter((b) => b.status === 'fulfilled').length, 3);
  for (const b of burst) if (b.status === 'rejected') assert.ok(violates('report_daily_limit_ck')(b.reason));
  // Başka tesis ayrı sayılır.
  await insert(base, `uuidv7(), '${S.placeCamp}', 'user', 'price', 'p2', ${key(9)}`);
  await seed();
});

// --- Çıkış noktası (GEO-01; 41 §3.3, §5, §6.6, identity.saved_origin; RAD-02, İL-10) ---

/** app_api ile tek transaction. Kullanıcı verilirse bağlam (41 §5.3) transaction'a yerel kurulur. */
async function asApiUser<T>(userId: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: apiUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    if (userId !== null) {
      await client.query("SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', $1, true)", [userId]);
    }
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

const h3cell = (lat: number, lon: number, res = 8) => BigInt(`0x${latLngToCell(lat, lon, res)}`).toString();
const KADIKOY_CELL = h3cell(40.99, 29.03);

async function newUser(label: string): Promise<string> {
  const [u] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('cikis.${label}.${Date.now().toString(36)}@example.test', 'admin_seed') RETURNING id`,
  );
  if (!u) throw new Error('kullanıcı yok');
  return u.id;
}

test('ilçe sözlüğü (GEO-01): api yalnız ilçe görünümünü okur; temel tablo, kaynak izi ve mahalle kapalı', async () => {
  await seed();
  const rows = await query<{ district_name: string; name_search: string; centroid_cell_id: string }>(
    apiUrl,
    "SELECT district_name, name_search, centroid_cell_id::text FROM geo.v_district WHERE province_name = 'İstanbul' ORDER BY district_name",
  );
  assert.deepEqual(rows.map((r) => [r.district_name, r.name_search]), [
    ['Beşiktaş', 'besiktas istanbul'],
    ['Kadıköy', 'kadikoy istanbul'],
    ['Üsküdar', 'uskudar istanbul'],
  ]);
  assert.equal(rows.find((r) => r.district_name === 'Kadıköy')?.centroid_cell_id, KADIKOY_CELL);
  await assert.rejects(query(apiUrl, 'SELECT * FROM geo.district'), /permission denied/);
  await assert.rejects(query(apiUrl, 'SELECT source_ref FROM geo.v_district'), /column "source_ref" does not exist/);
  // worker ilçe görünümünü yalnız sürüş süresi ön hesabı için okur (GEO-02); temel tablo kapalı.
  await assert.rejects(query(workerUrl, 'SELECT * FROM geo.district'), /permission denied/);
  // Mahalle satırı görünümde yok.
  await withOwner(async (c) => {
    await c.query(
      `INSERT INTO geo.district (level, parent_id, province_name, district_name, slug, centroid, centroid_cell_id, source, source_ref)
       VALUES ('neighbourhood', $1, 'İstanbul', 'Moda', 'test-istanbul-moda', ext.ST_GeogFromText('SRID=4326;POINT(29.025 40.981)'), $2, 'manual', 'test')`,
      [S.districtKadikoy, h3cell(40.981, 29.025)],
    );
  });
  const moda = await query(apiUrl, "SELECT 1 FROM geo.v_district WHERE district_name = 'Moda'");
  assert.equal(moda.length, 0);
  await query(migratorUrl, "DELETE FROM geo.district WHERE slug = 'test-istanbul-moda'");
});

test('kayıtlı çıkış noktası (GEO-01): satır düzeyi güvenlik; bağlamsız sorgu boş; bağlam transaction\'a yerel', async () => {
  const a = await newUser('a');
  const b = await newUser('b');
  await query(
    migratorUrl,
    `INSERT INTO identity.saved_origin (user_id, label, origin_cell_id) VALUES ('${b}', 'Ev', ${KADIKOY_CELL})`,
  );
  // Bağlam yok: satır var ama görünmez (fail-closed).
  const none = await asApiUser(null, (c) => c.query<{ n: string }>('SELECT count(*)::text AS n FROM identity.saved_origin'));
  assert.equal(none.rows[0]?.n, '0');
  // A kendi satırını ekler; B adına ekleyemez.
  await asApiUser(a, (c) =>
    c.query(`INSERT INTO identity.saved_origin (user_id, label, origin_cell_id, district_id) VALUES ($1, 'Ev', $2, $3)`, [a, KADIKOY_CELL, S.districtKadikoy]),
  );
  await assert.rejects(
    asApiUser(a, (c) => c.query(`INSERT INTO identity.saved_origin (user_id, label, origin_cell_id) VALUES ($1, 'İş', $2)`, [b, KADIKOY_CELL])),
    /row-level security/,
  );
  // A yalnız kendini görür; B'nin satırını silemez ve güncelleyemez.
  const seen = await asApiUser(a, (c) => c.query<{ user_id: string }>('SELECT user_id FROM identity.saved_origin'));
  assert.deepEqual(seen.rows.map((r) => r.user_id), [a]);
  const del = await asApiUser(a, (c) => c.query('DELETE FROM identity.saved_origin WHERE user_id = $1', [b]));
  assert.equal(del.rowCount, 0);
  await assert.rejects(asApiUser(a, (c) => c.query("UPDATE identity.saved_origin SET label = 'x'")), /permission denied/);
  await assert.rejects(
    asApiUser(a, (c) => c.query(`INSERT INTO identity.saved_origin (user_id, label, origin_cell_id, created_at) VALUES ($1, 'Eski', $2, now() - interval '1 year')`, [a, KADIKOY_CELL])),
    /permission denied/,
  );
  await assert.rejects(query(workerUrl, 'SELECT * FROM identity.saved_origin'), /permission denied/);
  // Havuzdaki aynı bağlantıda art arda iki kullanıcı: bağlam COMMIT'te düşer, B A'yı görmez (AZ-02).
  const client = new pg.Client({ connectionString: apiUrl });
  await client.connect();
  try {
    const run = async (userId: string | null) => {
      await client.query('BEGIN');
      if (userId) await client.query("SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', $1, true)", [userId]);
      const r = await client.query<{ user_id: string }>('SELECT user_id FROM identity.saved_origin');
      await client.query('COMMIT');
      return r.rows.map((x) => x.user_id);
    };
    assert.deepEqual(await run(a), [a]);
    assert.deepEqual(await run(b), [b]);
    assert.deepEqual(await run(null), []);
  } finally {
    await client.end();
  }
  // Kullanıcı silinince kayıtları da gider.
  await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${b}'`);
  const left = await query<{ n: string }>(migratorUrl, `SELECT count(*)::text AS n FROM identity.saved_origin WHERE user_id = '${b}'`);
  assert.equal(left[0]?.n, '0');
});

test('kayıtlı çıkış noktası (GEO-01): en çok 3 (eşzamanlı eklemede de); yalnız r8 hücresi; etiket kısıtları', async () => {
  const u = await newUser('sinir');
  // Eşzamanlı 6 ekleme → tam 3 satır (kullanıcı satırı kilidi).
  const burst = await Promise.allSettled(
    Array.from({ length: 6 }, (_, i) =>
      asApiUser(u, (c) =>
        c.query(`INSERT INTO identity.saved_origin (user_id, label, origin_cell_id) VALUES ($1, $2, $3)`, [u, `Yer ${i}`, KADIKOY_CELL]),
      ),
    ),
  );
  assert.equal(burst.filter((x) => x.status === 'fulfilled').length, 3);
  for (const x of burst) if (x.status === 'rejected') assert.ok(violates('saved_origin_limit_ck')(x.reason));
  // Silince yeniden eklenebilir.
  await asApiUser(u, (c) => c.query('DELETE FROM identity.saved_origin WHERE id = (SELECT min(id::text)::uuid FROM identity.saved_origin)'));
  await asApiUser(u, (c) => c.query(`INSERT INTO identity.saved_origin (user_id, label, origin_cell_id) VALUES ($1, 'Yeni', $2)`, [u, KADIKOY_CELL]));

  const v = await newUser('kisit');
  const insert = (label: string, cell: string) =>
    query(migratorUrl, `INSERT INTO identity.saved_origin (user_id, label, origin_cell_id) VALUES ('${v}', ${label}, ${cell})`);
  const bad: [string, string, string][] = [
    ["''", KADIKOY_CELL, 'saved_origin_label_ck'],
    ["' Ev'", KADIKOY_CELL, 'saved_origin_label_ck'],
    ["'zil' || chr(7)", KADIKOY_CELL, 'saved_origin_label_ck'],
    ["'yön' || chr(8238)", KADIKOY_CELL, 'saved_origin_label_ck'],
    [`'${'x'.repeat(31)}'`, KADIKOY_CELL, 'saved_origin_label_ck'],
    ["'Ev'", h3cell(40.99, 29.03, 9), 'saved_origin_cell_ck'],
    ["'Ev'", h3cell(40.99, 29.03, 7), 'saved_origin_cell_ck'],
    ["'Ev'", '12345', 'saved_origin_cell_ck'],
  ];
  for (const [label, cell, ck] of bad) await assert.rejects(insert(label, cell), violates(ck), ck);
  await insert(`'${'x'.repeat(30)}'`, KADIKOY_CELL);
  await insert("'Ev'", KADIKOY_CELL);
  await assert.rejects(insert("'Ev'", KADIKOY_CELL), violates('saved_origin_label_uq'));
  // Tabloda ham koordinat sütunu yok (İL-10).
  const cols = await query<{ column_name: string }>(
    migratorUrl,
    "SELECT column_name FROM information_schema.columns WHERE table_schema = 'identity' AND table_name = 'saved_origin' ORDER BY ordinal_position",
  );
  assert.deepEqual(cols.map((c) => c.column_name), ['id', 'user_id', 'label', 'origin_cell_id', 'district_id', 'created_at']);
});

test('ilçe yükleyicisi: doğrular, kimliği korur; tekrar çalıştırmak değiştirmez; deneme ve hatalı dosya yazmaz', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'travel-districts-'));
  const file = join(dir, 'ilceler.json');
  const write = (districts: unknown[]) => writeFile(file, JSON.stringify({ version: 1, districts }));
  const row = (district: string, lat: number, lon: number) => ({ province: 'Denemeil', district, lat, lon, source: 'manual', sourceRef: 'test: elle' });
  const silent = { connectionString: migratorUrl, file, log: () => undefined };
  const ids = () =>
    query<{ id: string; district_name: string; centroid_cell_id: string }>(
      migratorUrl,
      "SELECT id, district_name, centroid_cell_id::text FROM geo.district WHERE province_name = 'Denemeil' ORDER BY district_name",
    );
  try {
    await write([row('Birinci', 40.5, 30.5), row('İkinci Köy', 40.6, 30.6)]);
    const first = await loadDistricts(silent);
    assert.deepEqual([first.inserted, first.updated, first.unchanged], [2, 0, 0]);
    assert.ok(first.notInFile >= 7);
    const before = await ids();
    assert.deepEqual(before.map((r) => r.district_name), ['Birinci', 'İkinci Köy']);
    assert.equal(before[0]?.centroid_cell_id, h3cell(40.5, 30.5));
    const slugs = await query<{ slug: string }>(migratorUrl, "SELECT slug FROM geo.district WHERE province_name = 'Denemeil' ORDER BY slug");
    assert.deepEqual(slugs.map((r) => r.slug), ['denemeil-birinci', 'denemeil-ikinci-koy']);

    const again = await loadDistricts(silent);
    assert.deepEqual([again.inserted, again.updated, again.unchanged], [0, 0, 2]);

    await write([row('Birinci', 40.51, 30.5), row('İkinci Köy', 40.6, 30.6)]);
    const moved = await loadDistricts(silent);
    assert.deepEqual([moved.inserted, moved.updated, moved.unchanged], [0, 1, 1]);
    const after = await ids();
    assert.equal(after[0]?.id, before[0]?.id, 'kimlik korunur');
    assert.equal(after[0]?.centroid_cell_id, h3cell(40.51, 30.5));

    await write([row('Birinci', 40.51, 30.5), row('İkinci Köy', 40.6, 30.6), row('Üçüncü', 40.7, 30.7)]);
    const dry = await loadDistricts({ ...silent, dryRun: true });
    assert.equal(dry.inserted, 1);
    assert.equal((await ids()).length, 2);

    await write([row('Birinci', 40.51, 30.5), row('Dördüncü', 50, 30.7)]);
    const errors: string[] = [];
    await assert.rejects(loadDistricts({ ...silent, log: (l) => errors.push(l) }), /doğrulanamadı/);
    assert.deepEqual(errors, ['Satır 2: merkez koordinatı Türkiye kutusunun dışında ya da sayı değil.']);
    assert.equal((await ids()).length, 2);
  } finally {
    await query(migratorUrl, "DELETE FROM geo.district WHERE province_name = 'Denemeil'");
    await rm(dir, { recursive: true, force: true });
  }
});

test('hava önbelleği (WX-01): hücre görünümü yalnız yayındaki tesis; worker tesisi göremez; tazelik ve biçim kısıtları', async () => {
  await seed();
  const cells = await query<{ place_id: string; lat_e1: number; lon_e1: number }>(
    apiUrl,
    'SELECT place_id, lat_e1, lon_e1 FROM catalog.v_published_place_cell ORDER BY lat_e1, lon_e1, place_id',
  );
  assert.ok(cells.length > 0);
  assert.ok(!cells.some((c) => c.place_id === S.placeDraft), 'taslak tesis hücre görünümünde');
  assert.deepEqual(cells.find((c) => c.place_id === S.placeBungalow), { place_id: S.placeBungalow, lat_e1: 407, lon_e1: 303 });
  const distinct = await query<{ lat_e1: number; lon_e1: number }>(
    workerUrl,
    'SELECT DISTINCT lat_e1, lon_e1 FROM catalog.v_published_place_cell ORDER BY 1, 2',
  );
  assert.deepEqual(distinct, [
    { lat_e1: 407, lon_e1: 301 },
    { lat_e1: 407, lon_e1: 303 },
    { lat_e1: 419, lon_e1: 280 },
  ]);
  await assert.rejects(query(workerUrl, 'SELECT lat, lon, name FROM catalog.v_published_place'), /permission denied/);

  await query(migratorUrl, 'DELETE FROM weather.forecast_cache');
  const insert = (url: string, over: Record<string, string> = {}) => {
    const v = {
      lat: '407',
      lon: '303',
      provider: "'open_meteo'",
      model: "'best_match'",
      expires: "now() + interval '3 hours'",
      hourly: `'[{"t":"2027-01-01T00:00:00.000Z","tempC":5}]'`,
      status: "'ok'",
      ...over,
    };
    return query(
      url,
      `INSERT INTO weather.forecast_cache (lat_e1, lon_e1, provider, model, fetched_at, expires_at, forecast_start, forecast_end,
         hourly, daily, status, attribution)
       VALUES (${v.lat}, ${v.lon}, ${v.provider}, ${v.model}, now(), ${v.expires}, now(), now() + interval '16 days',
         ${v.hourly}::jsonb, NULL, ${v.status}, 'Weather data by Open-Meteo.com')`,
    );
  };
  await insert(apiUrl);
  await query(apiUrl, "UPDATE weather.forecast_cache SET status = 'partial' WHERE lat_e1 = 407 AND lon_e1 = 303");
  await assert.rejects(insert(apiUrl), /forecast_cache_pk/);
  await assert.rejects(query(apiUrl, 'DELETE FROM weather.forecast_cache'), /permission denied/);
  for (const [over, constraint] of [
    [{ expires: "now() + interval '3 hours 1 minute'" }, 'forecast_cache_expiry_ck'],
    [{ provider: "'darksky'" }, 'forecast_cache_provider_ck'],
    [{ model: "'Best Match'" }, 'forecast_cache_model_ck'],
    [{ hourly: "'{}'" }, 'forecast_cache_hourly_ck'],
    [{ hourly: "'[]'" }, 'forecast_cache_hourly_ck'],
    [{ lat: '901' }, 'forecast_cache_lat_ck'],
    [{ status: "'unknown'" }, 'forecast_cache_status_ck'],
  ] as const) {
    await assert.rejects(insert(workerUrl, { lat: '300', ...over }), new RegExp(constraint), constraint);
  }
  const deleted = await query<{ n: string }>(workerUrl, 'WITH d AS (DELETE FROM weather.forecast_cache RETURNING 1) SELECT count(*)::text AS n FROM d');
  assert.deepEqual(deleted, [{ n: '1' }]);
});

test('sürüş süresi (GEO-02): sürümü yalnız sahip yazar, tek etkin sürüm; api silemez; worker tesisin yalnız noktasını görür; kısıtlar', async () => {
  await seed();
  await query(migratorUrl, 'DELETE FROM geo.travel_time_cache');
  await query(migratorUrl, 'DELETE FROM geo.grid_cell');
  await query(migratorUrl, 'DELETE FROM geo.routing_dataset');
  const dataset = (version: string, date: string, engineVersion = '3.9.3') =>
    `INSERT INTO geo.routing_dataset (version, osm_extract_date, engine, engine_version, attribution)
     VALUES ('${version}', '${date}', 'valhalla', '${engineVersion}', '© OpenStreetMap katkıcıları (ODbL)')`;
  await query(migratorUrl, dataset('osm-tr-2026-12-12/valhalla-3.9.3', '2026-12-12'));
  await query(migratorUrl, dataset('osm-tr-2027-01-09/valhalla-3.9.3', '2027-01-09'));
  await assert.rejects(query(migratorUrl, dataset('osm-tr-2026-12-13/valhalla-3.9.3', '2026-12-12')), violates('routing_dataset_version_match_ck'));
  await assert.rejects(query(migratorUrl, dataset('osm-tr-x/valhalla-3.9.3', '2026-12-12')), violates('routing_dataset_version_ck'));
  await assert.rejects(query(migratorUrl, dataset('osm-tr-2026-12-12/valhalla-3.9', '2026-12-12', '3.9')), (e: unknown) =>
    violates('routing_dataset_version_ck')(e) || violates('routing_dataset_engine_version_ck')(e),
  );
  await query(migratorUrl, "UPDATE geo.routing_dataset SET activated_at = now() WHERE version = 'osm-tr-2026-12-12/valhalla-3.9.3'");
  // Aynı anda ikinci etkin sürüm yok.
  await assert.rejects(
    query(migratorUrl, "UPDATE geo.routing_dataset SET activated_at = now() WHERE version = 'osm-tr-2027-01-09/valhalla-3.9.3'"),
    violates('routing_dataset_single_active_uq'),
  );
  await assert.rejects(
    query(migratorUrl, "UPDATE geo.routing_dataset SET retired_at = activated_at - interval '1 day' WHERE activated_at IS NOT NULL"),
    violates('routing_dataset_retired_ck'),
  );
  for (const url of [apiUrl, workerUrl]) {
    assert.equal((await query(url, 'SELECT version FROM geo.routing_dataset WHERE activated_at IS NOT NULL')).length, 1);
    await assert.rejects(query(url, "UPDATE geo.routing_dataset SET retired_at = now()"), /permission denied/);
    await assert.rejects(query(url, dataset('osm-tr-2027-02-01/valhalla-3.9.3', '2027-02-01')), /permission denied/);
  }

  const cell = h3cell(40.99, 29.03);
  const insertCell = (url: string, id: string) =>
    query(
      url,
      `INSERT INTO geo.grid_cell (cell_id, center, district_id)
       VALUES (${id}, ext.ST_SetSRID(ext.ST_MakePoint(29.03, 40.99), 4326)::ext.geography, '${S.districtKadikoy}')`,
    );
  await insertCell(apiUrl, cell);
  await assert.rejects(insertCell(apiUrl, h3cell(40.99, 29.03, 9)), violates('grid_cell_cell_ck'));
  await query(apiUrl, `UPDATE geo.grid_cell SET last_used_at = now() WHERE cell_id = ${cell}`);
  await assert.rejects(query(apiUrl, 'DELETE FROM geo.grid_cell'), /permission denied/);

  const travel = (url: string, over: Record<string, string> = {}) => {
    const v = {
      place: `'${S.placeBungalow}'`,
      dataset: "'osm-tr-2026-12-12/valhalla-3.9.3'",
      duration: '5700',
      distance: '140250',
      status: "'ok'",
      expires: "now() + interval '7 days'",
      profile: "'auto'",
      ...over,
    };
    return query(
      url,
      `INSERT INTO geo.travel_time_cache (origin_cell_id, place_id, profile, routing_dataset, duration_s, distance_m, status, expires_at)
       VALUES (${cell}, ${v.place}, ${v.profile}, ${v.dataset}, ${v.duration}, ${v.distance}, ${v.status}, ${v.expires})`,
    );
  };
  await travel(apiUrl);
  await assert.rejects(travel(apiUrl), /travel_time_cache_pk/);
  await query(apiUrl, `UPDATE geo.travel_time_cache SET duration_s = 5800 WHERE origin_cell_id = ${cell}`);
  await assert.rejects(query(apiUrl, 'DELETE FROM geo.travel_time_cache'), /permission denied/);
  const other = `'${S.placeCamp}'`;
  for (const [over, constraint] of [
    [{ status: "'unreachable'" }, 'travel_time_cache_duration_ck'],
    [{ duration: 'NULL', distance: 'NULL' }, 'travel_time_cache_duration_ck'],
    [{ distance: 'NULL' }, 'travel_time_cache_duration_ck'],
    [{ status: "'maybe'" }, 'travel_time_cache_status_ck'],
    [{ profile: "'bicycle'" }, 'travel_time_cache_profile_ck'],
    [{ duration: '-1' }, 'travel_time_cache_duration_range_ck'],
    [{ duration: '172801' }, 'travel_time_cache_duration_range_ck'],
    [{ distance: '3000001' }, 'travel_time_cache_distance_range_ck'],
    [{ expires: "now() + interval '7 days 1 minute'" }, 'travel_time_cache_expiry_ck'],
    [{ status: "'approx'", expires: "now() + interval '2 hours'" }, 'travel_time_cache_expiry_ck'],
    [{ dataset: "'osm-tr-2099-01-01/valhalla-3.9.3'" }, 'travel_time_cache_routing_dataset_fkey'],
  ] as const) {
    await assert.rejects(travel(workerUrl, { place: other, ...over }), violates(constraint), constraint);
  }
  await travel(workerUrl, { place: other, status: "'unreachable'", duration: 'NULL', distance: 'NULL' });
  await travel(workerUrl, { place: `'${S.placeGlamping}'`, status: "'approx'", expires: "now() + interval '1 hour'" });
  // Hücre satırı olmadan süre yazılamaz.
  await assert.rejects(
    query(
      apiUrl,
      `INSERT INTO geo.travel_time_cache (origin_cell_id, place_id, routing_dataset, duration_s, distance_m, status, expires_at)
       VALUES (${h3cell(41.0, 29.0)}, '${S.placeBungalow}', 'osm-tr-2026-12-12/valhalla-3.9.3', 1, 1, 'ok', now() + interval '1 day')`,
    ),
    violates('travel_time_cache_origin_cell_id_fkey'),
  );

  // worker: yalnız nokta görünümü (ad ve açıklama yok), ilçe görünümü; tesis görünümü kapalı.
  const points = await query<{ place_id: string; category: string; lat: number; lon: number }>(
    workerUrl,
    'SELECT place_id, category, lat, lon FROM catalog.v_published_place_point ORDER BY place_id',
  );
  assert.ok(points.some((p) => p.place_id === S.placeBungalow && p.category === 'accommodation'));
  assert.ok(!points.some((p) => p.place_id === S.placeDraft), 'taslak tesis nokta görünümünde');
  await assert.rejects(query(workerUrl, 'SELECT name FROM catalog.v_published_place_point'), /column "name" does not exist/);
  await assert.rejects(query(workerUrl, 'SELECT * FROM catalog.v_published_place'), /permission denied/);
  await assert.rejects(query(apiUrl, 'SELECT * FROM catalog.v_published_place_point'), /permission denied/);
  assert.ok((await query(workerUrl, "SELECT 1 FROM geo.v_district WHERE province_name = 'İstanbul'")).length >= 3);
  await assert.rejects(query(workerUrl, 'SELECT * FROM geo.district'), /permission denied/);

  const deleted = await query<{ n: string }>(workerUrl, 'WITH d AS (DELETE FROM geo.travel_time_cache RETURNING 1) SELECT count(*)::text AS n FROM d');
  assert.deepEqual(deleted, [{ n: '3' }]);
  await query(workerUrl, 'DELETE FROM geo.grid_cell');
});

/** api rolüyle tek transaction; aktör bağlamı (anonim ya da kullanıcı) radar politikası için açıkça kurulur. */
async function asApiActor<T>(kind: 'anonymous' | 'user', userId: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: apiUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.user_id', $2, true)", [kind, userId ?? '']);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

const RADAR_COLUMNS =
  'actor_kind, user_id, trip_id, source, origin_cell_id, time_window, stay_type, stay_nights, max_drive_minutes, adults, ' +
  'children, pets_count, pets_size, budget_pp_max_kurus, budget_mode, result_limit, ranking_version, weather_status, ' +
  'forecast_issued_at, routing_status, in_coverage, candidate_count, result_count, data_as_of, request_id';

function radarInsert(over: Record<string, string> = {}, extra: { column: string; value: string } | null = null): string {
  const v = {
    actor: "'anonymous'",
    user: 'NULL',
    trip: 'NULL',
    source: "'form'",
    cell: KADIKOY_CELL,
    window: "tstzrange(now() + interval '1 day', now() + interval '2 days', '[)')",
    stayType: "'overnight'",
    stayNights: '1',
    drive: '120',
    adults: '2',
    children: '0',
    petsCount: '0',
    petsSize: 'NULL',
    budget: 'NULL',
    budgetMode: 'NULL',
    limit: '8',
    weather: "'unavailable'",
    forecast: 'NULL',
    routing: "'approximate'",
    candidates: '0',
    results: '0',
    ...over,
  };
  const values = [
    v.actor, v.user, v.trip, v.source, v.cell, v.window, v.stayType, v.stayNights, v.drive, v.adults, v.children,
    v.petsCount, v.petsSize, v.budget, v.budgetMode, v.limit, '1', v.weather, v.forecast, v.routing, 'false',
    v.candidates, v.results, 'now()', "'req-test'",
  ];
  const columns = extra ? `${RADAR_COLUMNS}, ${extra.column}` : RADAR_COLUMNS;
  if (extra) values.push(extra.value);
  return `INSERT INTO radar.radar_search (${columns}) VALUES (${values.join(', ')}) RETURNING id`;
}

test('radar (RAD-A): sıralama sürümü ve ürün bayrağı tohumu; yalnız okuma; dört göz ve tek etkin sürüm', async () => {
  await seed();
  const versions = await query<{ version: number; status: string; weights: string }>(
    apiUrl,
    `SELECT version, status, concat_ws(',', w_vibe, w_weather, w_budget, w_drive, w_freshness, w_diversity) AS weights
       FROM radar.ranking_version ORDER BY version`,
  );
  assert.deepEqual(versions, [{ version: 1, status: 'active', weights: '0.300,0.250,0.150,0.150,0.100,0.050' }]);
  await assert.rejects(query(apiUrl, "UPDATE radar.ranking_version SET status = 'retired'"), /permission denied/);
  await assert.rejects(query(workerUrl, 'SELECT * FROM radar.ranking_version'), /permission denied/);
  const rv = (w: string, extra = '', extraValues = '') =>
    `INSERT INTO radar.ranking_version (version, w_vibe, w_weather, w_budget, w_drive, w_freshness, w_diversity, params, reason${extra})
     VALUES (2, ${w}, '{}', 'deneme sürümü'${extraValues})`;
  const ok = '0.300, 0.250, 0.150, 0.150, 0.100, 0.050';
  for (const [text, constraint] of [
    [rv('0.300, 0.300, 0.150, 0.150, 0.100, 0.050', ', created_by_admin_id', `, '${S.adminSubmitter}'`), 'ranking_version_weight_sum_ck'],
    [rv(ok), 'ranking_version_creator_ck'],
    [rv(ok, ', created_by_admin_id, approved_by_admin_id', `, '${S.adminSubmitter}', '${S.adminSubmitter}'`), 'ranking_version_four_eyes_ck'],
    [rv(ok, ', created_by_admin_id, status', `, '${S.adminSubmitter}', 'active'`), 'ranking_version_activated_ck'],
    [rv(ok, ', created_by_admin_id, status, activated_at', `, '${S.adminSubmitter}', 'active', now()`), 'ranking_version_single_active_uq'],
  ] as const) {
    await assert.rejects(query(migratorUrl, text), violates(constraint), constraint);
  }

  assert.deepEqual(await query(apiUrl, 'SELECT key, enabled, version FROM platform.feature_flag ORDER BY key'), [
    // AI-0: AI, KVKK aktarım kararı (S-03) ve AI servisi hazır olana kadar kapalı (AI-03 AC1).
    { key: 'ai.enabled', enabled: false, version: 1 },
    { key: 'ai.narration.enabled', enabled: false, version: 1 },
    { key: 'ai.summary.enabled', enabled: false, version: 1 },
    // G-69 (Karar 30): sitede şifreyle giriş (0089).
    { key: 'auth.password.enabled', enabled: true, version: 1 },
    // ACC-03: kapalı beta. Davetsiz kayıt yalnız bu bayrakla açılır (0079).
    { key: 'beta.invite_required', enabled: true, version: 1 },
    { key: 'business.enabled', enabled: false, version: 1 },
    // LED-04: IBAN paylaşımı S-04 hukuk görüşüne kadar kapalı.
    { key: 'ledger.payout_info.enabled', enabled: false, version: 1 },
    // LED-07: uygulamasız üyenin borç bağlantısı (0083).
    { key: 'ledger.settlement_link.enabled', enabled: true, version: 1 },
    { key: 'radar.anonymous.enabled', enabled: true, version: 1 },
    { key: 'trips.guest_upgrade_bypasses_invite', enabled: true, version: 1 },
    // G-65: site açık betaya kadar arama motorlarına kapalı (0092).
    { key: 'web.search_index.enabled', enabled: false, version: 1 },
  ]);
  await assert.rejects(query(apiUrl, 'UPDATE platform.feature_flag SET enabled = false'), /permission denied/);
  await assert.rejects(query(workerUrl, 'SELECT * FROM platform.feature_flag'), /permission denied/);
  // Tohum dışındaki her sürümü bir yönetici yazar.
  await assert.rejects(query(migratorUrl, 'UPDATE platform.feature_flag SET version = 2, enabled = false'), violates('feature_flag_actor_ck'));
});

test('radar araması (RAD-A): kısıtlar; satır kapsamı; api sütun yetkisi; worker yalnız saklama fonksiyonu', async () => {
  await seed();
  for (const [over, constraint] of [
    [{ adults: '15', children: '6' }, 'radar_search_party_ck'],
    [{ petsCount: '1' }, 'radar_search_pets_ck'],
    [{ petsSize: "'small'" }, 'radar_search_pets_ck'],
    [{ window: "tstzrange(now(), now() + interval '3 hours', '[)')" }, 'radar_search_window_ck'],
    [{ window: "tstzrange(now(), now() + interval '5 days', '[)')" }, 'radar_search_window_ck'],
    [{ window: "tstzrange(now(), now() + interval '1 day', '[]')" }, 'radar_search_window_ck'],
    [{ stayType: "'day_trip'" }, 'radar_search_stay_ck'],
    [{ stayType: 'NULL' }, 'radar_search_stay_ck'],
    [{ stayNights: '4' }, 'radar_search_stay_ck'],
    [{ drive: '100' }, 'radar_search_drive_ck'],
    [{ drive: 'NULL' }, 'radar_search_drive_required_ck'],
    [{ weather: "'stale'" }, 'radar_search_forecast_ck'],
    [{ forecast: 'now()' }, 'radar_search_forecast_ck'],
    [{ cell: h3cell(40.99, 29.03, 9) }, 'radar_search_cell_ck'],
    [{ cell: 'NULL' }, 'radar_search_origin_ck'],
    [{ source: "'group'" }, 'radar_search_trip_ck'],
    [{ actor: "'user'" }, 'radar_search_user_ck'],
    [{ budget: '500000' }, 'radar_search_budget_ck'],
    [{ budget: '10000001', budgetMode: "'strict'" }, 'radar_search_budget_ck'],
    [{ candidates: '0', results: '1' }, 'radar_search_counts_ck'],
    [{ candidates: '30', results: '9' }, 'radar_search_counts_ck'],
    [{ routing: "'ok'" }, 'radar_search_routing_ck'],
    [{ limit: '21' }, 'radar_search_limit_ck'],
  ] as const) {
    await assert.rejects(query(migratorUrl, radarInsert(over)), violates(constraint), constraint);
  }

  const a = await newUser('radar-a');
  const b = await newUser('radar-b');
  const anon = await asApiActor('anonymous', null, (c) => c.query<{ id: string }>(radarInsert()));
  const mine = await asApiActor('user', a, (c) => c.query<{ id: string }>(radarInsert({ actor: "'user'", user: `'${a}'` })));
  const anonId = anon.rows[0]?.id ?? '';
  const mineId = mine.rows[0]?.id ?? '';
  // Yazma kapsamı: anonim bağlam kullanıcı adına, kullanıcı başkası adına ya da anonim olarak yazamaz.
  for (const [kind, userId, over] of [
    ['anonymous', null, { actor: "'user'", user: `'${a}'` }],
    ['user', b, { actor: "'user'", user: `'${a}'` }],
    ['user', a, {}],
  ] as const) {
    await assert.rejects(asApiActor(kind, userId, (c) => c.query(radarInsert(over))), /row-level security/);
  }
  // Okuma kapsamı: anonim kayıt herkese açık; kullanıcı kaydı yalnız sahibine.
  const seen = async (kind: 'anonymous' | 'user', userId: string | null) =>
    (
      await asApiActor(kind, userId, (c) =>
        c.query<{ id: string }>('SELECT id FROM radar.radar_search WHERE id = ANY($1::uuid[])', [[anonId, mineId]]),
      )
    ).rows
      .map((r) => r.id)
      .sort();
  assert.deepEqual(await seen('user', a), [anonId, mineId].sort());
  assert.deepEqual(await seen('user', b), [anonId]);
  assert.deepEqual(await seen('anonymous', null), [anonId]);
  // Oluşturma ve son kullanma anını api veremez; kayıt güncellenemez, silinemez.
  for (const column of ['created_at', 'expires_at', 'id']) {
    const value = column === 'id' ? 'uuidv7()' : "now() + interval '1 year'";
    await assert.rejects(asApiActor('anonymous', null, (c) => c.query(radarInsert({}, { column, value }))), /permission denied/, column);
  }
  await assert.rejects(asApiActor('user', a, (c) => c.query('UPDATE radar.radar_search SET adults = 3')), /permission denied/);
  await assert.rejects(asApiActor('user', a, (c) => c.query('DELETE FROM radar.radar_search')), /permission denied/);
  // Son kullanma oluşturmadan 30 gün sonradır; sahip de bozamaz.
  await assert.rejects(
    query(migratorUrl, `UPDATE radar.radar_search SET expires_at = expires_at + interval '1 day' WHERE id = '${anonId}'`),
    violates('radar_search_expiry_ck'),
  );

  // worker: tabloyu okuyamaz; yalnız süresi geçen satırları fonksiyonla siler. api fonksiyonu çağıramaz.
  await assert.rejects(query(workerUrl, 'SELECT * FROM radar.radar_search'), /permission denied/);
  await assert.rejects(query(apiUrl, 'SELECT radar.purge_expired_searches(1)'), /permission denied/);
  await query(
    migratorUrl,
    `UPDATE radar.radar_search SET created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days'
      WHERE id = '${anonId}'`,
  );
  assert.deepEqual(await query(workerUrl, 'SELECT radar.purge_expired_searches(1000) AS n'), [{ n: 1 }]);
  assert.deepEqual(await query(workerUrl, 'SELECT radar.purge_expired_searches(1000) AS n'), [{ n: 0 }]);
  await assert.rejects(query(workerUrl, 'SELECT radar.purge_expired_searches(0)'), /batch_size/);
  const left = await query<{ id: string }>(migratorUrl, `SELECT id FROM radar.radar_search WHERE id IN ('${anonId}', '${mineId}')`);
  assert.deepEqual(left, [{ id: mineId }]);
  await query(migratorUrl, `DELETE FROM radar.radar_search WHERE id = '${mineId}'`);
});

function planInsert(searchId: string, over: Record<string, string> = {}): string {
  const v = {
    rank: '1',
    place: `'${S.placeBungalow}'`,
    score: '72.5',
    components: "'{}'",
    reasons: "'[]'",
    drive: '95',
    ppMin: '100000',
    ppMax: '120000',
    totalMin: '200000',
    totalMax: '240000',
    weather: "'none'",
    summary: 'NULL',
    plan: `'{"schemaVersion": 1}'`,
    ...over,
  };
  return `INSERT INTO radar.plan_suggestion (search_id, rank, place_id, region_id, district_id, score, score_components, reasons,
      drive_minutes, drive_is_approx, cost_pp_min_kurus, cost_pp_max_kurus, cost_total_min_kurus, cost_total_max_kurus,
      weather_confidence, weather_summary, plan)
    VALUES ('${searchId}', ${v.rank}, ${v.place}, '${S.regionSapancaKartepe}', '${S.districtSapanca}', ${v.score}, ${v.components},
      ${v.reasons}, ${v.drive}, true, ${v.ppMin}, ${v.ppMax}, ${v.totalMin}, ${v.totalMax}, ${v.weather}, ${v.summary}, ${v.plan})
    RETURNING id`;
}

test('hazır plan (RAD-B): kısıtlar; yalnız aramayı yazan işlem ekler; okuma aramayı izler; güncelleme yok; aramayla silinir', async () => {
  await seed();
  const [owned] = await query<{ id: string }>(migratorUrl, radarInsert({ candidates: '3', results: '1' }));
  const ownedId = owned?.id ?? '';
  for (const [over, constraint] of [
    [{ rank: '0' }, 'plan_suggestion_rank_ck'],
    [{ rank: '21' }, 'plan_suggestion_rank_ck'],
    [{ score: '100.5' }, 'plan_suggestion_score_ck'],
    [{ components: "'[]'" }, 'plan_suggestion_components_ck'],
    [{ reasons: "'[1, 2, 3, 4]'" }, 'plan_suggestion_reasons_ck'],
    [{ reasons: "'{}'" }, 'plan_suggestion_reasons_ck'],
    [{ drive: '601' }, 'plan_suggestion_drive_ck'],
    [{ ppMax: 'NULL' }, 'plan_suggestion_cost_pp_ck'],
    [{ ppMin: '130000' }, 'plan_suggestion_cost_pp_ck'],
    [{ totalMin: '-1' }, 'plan_suggestion_cost_total_ck'],
    [{ weather: "'high'" }, 'plan_suggestion_weather_ck'],
    [{ summary: "'[]'" }, 'plan_suggestion_weather_summary_ck'],
    [{ plan: "'{}'" }, 'plan_suggestion_plan_ck'],
  ] as const) {
    await assert.rejects(query(migratorUrl, planInsert(ownedId, over)), violates(constraint), constraint);
  }
  await query(migratorUrl, planInsert(ownedId));
  await assert.rejects(query(migratorUrl, planInsert(ownedId, { place: `'${S.placeCamp}'` })), violates('plan_suggestion_rank_uq'));
  await assert.rejects(query(migratorUrl, planInsert(ownedId, { rank: '2' })), violates('plan_suggestion_place_uq'));

  // api: arama ve planı aynı işlemde yazar; sonraki işlem (başka aktör ya da aynı aktör) o aramaya plan ekleyemez.
  const a = await newUser('plan-a');
  const b = await newUser('plan-b');
  const create = (kind: 'anonymous' | 'user', userId: string | null) =>
    asApiActor(kind, userId, async (c) => {
      const over: Record<string, string> =
        kind === 'user' ? { actor: "'user'", user: `'${userId}'`, candidates: '1', results: '1' } : { candidates: '1', results: '1' };
      const search = (await c.query<{ id: string }>(radarInsert(over))).rows[0]?.id ?? '';
      await c.query(planInsert(search));
      return search;
    });
  const anonId = await create('anonymous', null);
  const mineId = await create('user', a);
  for (const [kind, userId, target] of [
    ['anonymous', null, anonId],
    ['user', a, mineId],
    ['user', b, mineId],
  ] as const) {
    await assert.rejects(asApiActor(kind, userId, (c) => c.query(planInsert(target, { rank: '2', place: `'${S.placeCamp}'` }))), /row-level security/);
  }
  // Okuma: planın görünürlüğü aramanınkini izler (AZ-02).
  const seen = async (kind: 'anonymous' | 'user', userId: string | null) =>
    (
      await asApiActor(kind, userId, (c) =>
        c.query<{ search_id: string }>('SELECT search_id FROM radar.plan_suggestion WHERE search_id = ANY($1::uuid[])', [[anonId, mineId]]),
      )
    ).rows
      .map((r) => r.search_id)
      .sort();
  assert.deepEqual(await seen('user', a), [anonId, mineId].sort());
  assert.deepEqual(await seen('user', b), [anonId]);
  assert.deepEqual(await seen('anonymous', null), [anonId]);
  // api plan güncelleyemez, silemez, oluşturma anını veremez; worker tabloyu okuyamaz.
  await assert.rejects(asApiActor('user', a, (c) => c.query('UPDATE radar.plan_suggestion SET rank = 3')), /permission denied/);
  await assert.rejects(asApiActor('user', a, (c) => c.query('DELETE FROM radar.plan_suggestion')), /permission denied/);
  await assert.rejects(
    asApiActor('anonymous', null, async (c) => {
      const search = (await c.query<{ id: string }>(radarInsert({ candidates: '1', results: '1' }))).rows[0]?.id ?? '';
      await c.query(planInsert(search).replace('(search_id,', '(created_at, search_id,').replace(`VALUES ('${search}'`, `VALUES (now(), '${search}'`));
    }),
    /permission denied/,
  );
  await assert.rejects(query(workerUrl, 'SELECT * FROM radar.plan_suggestion'), /permission denied/);
  // Görünümler: "yok" doğrulanmış etiketler ve tesis ilçesi yalnız yayındaki tesis için.
  const districts = await query<{ place_id: string }>(apiUrl, 'SELECT place_id FROM catalog.v_published_place_district');
  assert.ok(districts.some((d) => d.place_id === S.placeBungalow));
  assert.ok(!districts.some((d) => d.place_id === S.placeDraft));
  await assert.rejects(query(apiUrl, 'SELECT district_id FROM catalog.place'), /permission denied/);

  // Saklama: arama silinince planları da silinir.
  await query(migratorUrl, `DELETE FROM radar.radar_search WHERE id IN ('${ownedId}', '${anonId}', '${mineId}')`);
  assert.deepEqual(
    await query(migratorUrl, `SELECT count(*)::int AS n FROM radar.plan_suggestion WHERE search_id IN ('${ownedId}', '${anonId}', '${mineId}')`),
    [{ n: 0 }],
  );
});

const SHARE_BODY = '{"region": {}, "timeline": [], "weather": {}, "cost": {}, "warnings": []}';

function shareInsert(planId: string, token: string, over: Record<string, string> = {}): string {
  const v = {
    hash: hexBytes(inviteHash(token)),
    place: `'${S.placeBungalow}'`,
    plan: `'${SHARE_BODY}'`,
    checkIn: "'2027-05-15'",
    nights: '1',
    guests: '2',
    ...over,
  };
  return `INSERT INTO radar.plan_share (token_hash, plan_id, place_id, region_id, plan, check_in, nights, guests, pets)
    VALUES (${v.hash}, '${planId}', ${v.place}, '${S.regionSapancaKartepe}', ${v.plan}::jsonb, ${v.checkIn}, ${v.nights},
      ${v.guests}, false)`;
}

test('plan paylaşımı (PLC-06): kopyada arayana bağlı alan yok; kaynak görünür ve canlı plan; plan başına 10; okuma yalnız hash ile; saklama', async () => {
  await seed();
  const a = await newUser('share-a');
  const b = await newUser('share-b');
  const newPlan = async (over: Record<string, string> = {}) => {
    const [search] = await query<{ id: string }>(migratorUrl, radarInsert({ candidates: '1', results: '1', ...over }));
    const [plan] = await query<{ id: string }>(migratorUrl, planInsert(search?.id ?? ''));
    return { search: search?.id ?? '', plan: plan?.id ?? '' };
  };
  const anon = await newPlan();
  const mine = await newPlan({ actor: "'user'", user: `'${a}'` });
  const body = (extra: string) => `'${SHARE_BODY.replace('"timeline": []', extra)}'`;

  // Kısıtlar: token hash 32 bayt; kopyada sıra, puan, nedenler, yol, grup uyumu yok; varış ve dönüş saatsiz.
  for (const [over, constraint] of [
    [{ hash: "decode('00', 'hex')" }, 'plan_share_token_hash_ck'],
    [{ plan: "'{}'" }, 'plan_share_plan_ck'],
    [{ plan: "'[]'" }, 'plan_share_plan_ck'],
    [{ plan: body('"timeline": [], "travel": {"driveMinutes": 95}') }, 'plan_share_plan_ck'],
    [{ plan: body('"timeline": [], "memberFit": null') }, 'plan_share_plan_ck'],
    [{ plan: body('"timeline": [], "scoreBreakdown": {}') }, 'plan_share_plan_ck'],
    [{ plan: body('"timeline": [{"kind": "arrival", "day": "2027-05-15", "time": "10:15", "title": "Varış"}]') }, 'plan_share_plan_ck'],
    [{ plan: body('"timeline": [{"kind": "departure", "day": "2027-05-16", "time": "17:00", "title": "Dönüş"}]') }, 'plan_share_plan_ck'],
    [{ nights: 'NULL' }, 'plan_share_prefill_ck'],
    [{ nights: '61' }, 'plan_share_prefill_ck'],
    [{ guests: '0' }, 'plan_share_prefill_ck'],
    [{ place: `'${S.placeCamp}'` }, 'plan_share_source_ck'],
  ] as const) {
    await assert.rejects(query(migratorUrl, shareInsert(anon.plan, `bad-${constraint}-${JSON.stringify(over)}`, over)), violates(constraint), constraint);
  }
  await assert.rejects(query(migratorUrl, shareInsert(randomUUID(), 'no-plan')), violates('plan_share_source_ck'));
  const timed = body('"timeline": [{"kind": "arrival", "day": "2027-05-15", "title": "Varış"}, {"kind": "activity", "day": "2027-05-15", "time": "11:00", "title": "Yürüyüş"}]');
  await query(migratorUrl, shareInsert(anon.plan, 'share-ok', { plan: timed }));
  await query(migratorUrl, shareInsert(anon.plan, 'share-day', { checkIn: 'NULL', nights: 'NULL' }));
  await assert.rejects(query(migratorUrl, shareInsert(anon.plan, 'share-ok')), violates('plan_share_token_hash_uq'));
  // Süre oluşturmadan 30 gün sonradır; sahip de bozamaz.
  await assert.rejects(
    query(migratorUrl, `UPDATE radar.plan_share SET expires_at = expires_at + interval '1 day' WHERE token_hash = ${hexBytes(inviteHash('share-ok'))}`),
    violates('plan_share_expiry_ck'),
  );

  // Satır kapsamı: kaynak plan aktörün görebildiği aramada olmalı (anonim arama herkese, kullanıcı araması sahibine).
  await asApiActor('user', a, (c) => c.query(shareInsert(mine.plan, 'share-owner')));
  await asApiActor('user', b, (c) => c.query(shareInsert(anon.plan, 'share-other-anon')));
  await asApiActor('anonymous', null, (c) => c.query(shareInsert(anon.plan, 'share-anon')));
  await assert.rejects(asApiActor('user', b, (c) => c.query(shareInsert(mine.plan, 'share-stranger'))), /row-level security/);
  await assert.rejects(asApiActor('anonymous', null, (c) => c.query(shareInsert(mine.plan, 'share-anon-mine'))), /row-level security/);
  // Süresi geçen arama paylaşılamaz.
  const old = await newPlan();
  await query(
    migratorUrl,
    `UPDATE radar.radar_search SET created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days' WHERE id = '${old.search}'`,
  );
  await assert.rejects(asApiActor('anonymous', null, (c) => c.query(shareInsert(old.plan, 'share-old'))), violates('plan_share_source_ck'));

  // api tabloyu okuyamaz, güncelleyemez, silemez; zamanı ve kimliği veremez. worker okuyamaz.
  await assert.rejects(query(apiUrl, 'SELECT id FROM radar.plan_share'), /permission denied/);
  await assert.rejects(asApiActor('user', a, (c) => c.query('UPDATE radar.plan_share SET guests = 3')), /permission denied/);
  await assert.rejects(asApiActor('user', a, (c) => c.query('DELETE FROM radar.plan_share')), /permission denied/);
  for (const column of ['id', 'created_at', 'expires_at']) {
    const sql = shareInsert(anon.plan, `share-col-${column}`)
      .replace('(token_hash,', `(${column}, token_hash,`)
      .replace('VALUES (', `VALUES (${column === 'id' ? 'uuidv7()' : 'now()'}, `);
    await assert.rejects(asApiActor('anonymous', null, (c) => c.query(sql)), /permission denied/, column);
  }
  await assert.rejects(query(workerUrl, 'SELECT id FROM radar.plan_share'), /permission denied/);

  // Okuma: yalnız token hash'iyle ve yalnız kopya alanları; bilinmeyen hash boş.
  const read = (token: string, url = apiUrl) =>
    query<Record<string, unknown>>(url, `SELECT * FROM radar.shared_plan(${hexBytes(inviteHash(token))})`);
  const [row] = await read('share-ok');
  assert.deepEqual(Object.keys(row ?? {}).sort(), ['check_in', 'created_at', 'expires_at', 'guests', 'nights', 'pets', 'place_id', 'plan'].sort());
  assert.equal(row?.place_id, S.placeBungalow);
  assert.deepEqual(await read('share-unknown'), []);
  await assert.rejects(read('share-ok', workerUrl), /permission denied/);

  // Plan başına en çok 10 geçerli paylaşım; eşzamanlı eklemede de. Süresi geçen sayılmaz.
  const counted = async () =>
    (await query<{ n: number }>(migratorUrl, `SELECT count(*)::int AS n FROM radar.plan_share WHERE plan_id = '${anon.plan}' AND expires_at > now()`))[0]?.n ?? 0;
  for (let i = await counted(); i < 9; i++) await query(migratorUrl, shareInsert(anon.plan, `share-fill-${i}`));
  const race = await Promise.allSettled([1, 2, 3].map((i) => query(apiUrl, shareInsert(anon.plan, `share-race-${i}`))));
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  for (const r of race) if (r.status === 'rejected') assert.ok(violates('plan_share_limit_ck')(r.reason));
  await assert.rejects(query(migratorUrl, shareInsert(anon.plan, 'share-eleventh')), violates('plan_share_limit_ck'));
  const age = (token: string) =>
    query(
      migratorUrl,
      `UPDATE radar.plan_share SET created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days'
        WHERE token_hash = ${hexBytes(inviteHash(token))}`,
    );
  await age('share-day');
  await query(migratorUrl, shareInsert(anon.plan, 'share-after-expiry'));
  assert.deepEqual(await read('share-day'), []);

  // Arama silinince paylaşım kendi süresince kalır (FK yok); süresi geçeni yalnız worker fonksiyonla siler.
  await query(migratorUrl, `DELETE FROM radar.radar_search WHERE id = '${anon.search}'`);
  assert.equal((await read('share-ok')).length, 1);
  await assert.rejects(query(apiUrl, 'SELECT radar.purge_expired_shares(1)'), /permission denied/);
  const purge = async () => (await query<{ n: number }>(workerUrl, 'SELECT radar.purge_expired_shares(1000) AS n'))[0]?.n;
  assert.ok(((await purge()) ?? 0) >= 1);
  assert.equal(await purge(), 0);
  await assert.rejects(query(workerUrl, 'SELECT radar.purge_expired_shares(0)'), /batch_size/);
  assert.deepEqual(await query(migratorUrl, `SELECT 1 FROM radar.plan_share WHERE token_hash = ${hexBytes(inviteHash('share-day'))}`), []);
  assert.equal((await read('share-ok')).length, 1);
  await query(migratorUrl, `DELETE FROM radar.radar_search WHERE id IN ('${mine.search}', '${old.search}')`);
});

/** Grup planı testleri: api rolüyle, kullanıcı bağlamı ve isteğe bağlı oluşturma bağlamıyla tek işlem. */
async function asTripUser<T>(userId: string | null, creatingTripId: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: apiUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    if (userId !== null) {
      await client.query("SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', $1, true)", [userId]);
    }
    if (creatingTripId !== null) await client.query("SELECT set_config('app.creating_trip_id', $1, true)", [creatingTripId]);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

/** Sahip rolle plan ve organizatör satırı; kimlikleri döner. */
async function ownerTrip(userId: string, status = 'draft'): Promise<{ trip: string; member: string }> {
  const [t] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip (id, title, created_by_user_id, active_member_count) VALUES (uuidv7(), 'Test planı', '${userId}', 1) RETURNING id`,
  );
  const trip = t?.id ?? '';
  const [m] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES (uuidv7(), '${trip}', '${userId}', 'Org', 'organizer', 'going') RETURNING id`,
  );
  if (status !== 'draft') await query(migratorUrl, `UPDATE trips.trip SET status = '${status}' WHERE id = '${trip}'`);
  return { trip, member: m?.id ?? '' };
}

/** Sahip rolle kapalı tarih ve plan oylaması, birer seçenek (karar testleri; GRP-08). */
async function decisionOptions(trip: string, member: string, start = '2027-05-15', end = '2027-05-16'): Promise<{ date: string; plan: string }> {
  const one = async (sqlText: string): Promise<string> => (await query<{ id: string }>(migratorUrl, sqlText))[0]?.id ?? '';
  const poll = (type: string) =>
    one(
      `INSERT INTO trips.poll (id, trip_id, type, status, closed_at, closed_by, created_by_member_id)
       VALUES (uuidv7(), '${trip}', '${type}', 'closed', now(), 'decision', '${member}') RETURNING id`,
    );
  const datePoll = await poll('date');
  const planPoll = await poll('plan');
  const date = await one(
    `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
     VALUES ('${datePoll}', '${trip}', 'date', '${start}', '${end}', '${member}') RETURNING id`,
  );
  const plan = await one(
    `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, place_id, plan_snapshot, snapshot_taken_at, added_by_member_id)
     VALUES ('${planPoll}', '${trip}', 'plan', '${S.placeBungalow}', '{"placeId":"${S.placeBungalow}","placeName":"Bungalov"}', now(), '${member}')
     RETURNING id`,
  );
  return { date, plan };
}

const decisionValues = (trip: string, member: string, o: { date: string; plan: string }, no = 1, start = '2027-05-15', end = '2027-05-16') =>
  `('${trip}', ${no}, '${o.date}', '${o.plan}', '${start}', '${end}', '${S.placeBungalow}', '{"placeName":"Bungalov"}', '${member}', false)`;
const DECISION_COLUMNS =
  '(trip_id, decision_no, date_option_id, plan_option_id, start_date, end_date, place_id, plan_snapshot, decided_by_member_id, differs_from_winner)';

/** Sahip rolle gerçek karar satırı; plan `planning` olmalı. */
async function insertDecision(trip: string, member: string, no = 1): Promise<string> {
  const o = await decisionOptions(trip, member);
  const [d] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_decision ${DECISION_COLUMNS} VALUES ${decisionValues(trip, member, o, no)} RETURNING id`,
  );
  return d?.id ?? '';
}

/** Güncel kararı gerekçesiyle yeniden açıldı işaretler (decided → planning'in ön koşulu). */
const supersede = (trip: string, member: string) =>
  query(
    migratorUrl,
    `UPDATE trips.trip_decision SET superseded_at = now(), superseded_by_member_id = '${member}', supersede_reason = 'Yeniden'
      WHERE trip_id = '${trip}' AND superseded_at IS NULL`,
  );

test('grup planı (GRP-C): satır kapsamı üyelikten; bağlamsız boş; oluşturma yalnız kendi organizatör satırıyla; api silemez', async () => {
  const a = await newUser('trip-a');
  const b = await newUser('trip-b');
  const tripId = randomUUID();
  // Meşru oluşturma: kendi kimliğiyle, oluşturma bağlamında; RETURNING yok (satır henüz üyelikle görünmez).
  await asTripUser(a, tripId, async (c) => {
    await c.query(`INSERT INTO trips.trip (id, title, created_by_user_id, active_member_count) VALUES ($1, 'Göl kenarı', $2, 1)`, [tripId, a]);
    await c.query(
      `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES ($1, $2, $3, 'Ali', 'organizer', 'going')`,
      [randomUUID(), tripId, a],
    );
  });
  // Bağlam yoksa satır var ama görünmez (fail-closed).
  const none = await asTripUser(null, null, (c) => c.query<{ n: string }>('SELECT count(*)::text AS n FROM trips.trip'));
  assert.equal(none.rows[0]?.n, '0');
  const mine = await asTripUser(a, null, (c) => c.query<{ id: string }>('SELECT id FROM trips.trip'));
  assert.deepEqual(mine.rows.map((r) => r.id), [tripId]);
  const other = await asTripUser(b, null, (c) => c.query<{ n: string }>('SELECT count(*)::text AS n FROM trips.trip_member'));
  assert.equal(other.rows[0]?.n, '0');
  const blind = await asTripUser(b, null, (c) => c.query(`UPDATE trips.trip SET title = 'Ele geçti' WHERE id = $1`, [tripId]));
  assert.equal(blind.rowCount, 0, 'üye olmayan güncelleyemez');

  // Oluşturma bağlamı olmadan, başkası adına, başka plan kimliğiyle ya da üye rolüyle ekleme yok.
  const fresh = randomUUID();
  for (const [ctx, sql, params] of [
    [null, `INSERT INTO trips.trip (id, title, created_by_user_id) VALUES ($1, 'Bağlamsız', $2)`, [fresh, a]],
    [fresh, `INSERT INTO trips.trip (id, title, created_by_user_id) VALUES ($1, 'Başkası adına', $2)`, [fresh, b]],
    [fresh, `INSERT INTO trips.trip (id, title, created_by_user_id) VALUES ($1, 'Başka kimlik', $2)`, [randomUUID(), a]],
    [tripId, `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), $1, $2, 'Banu', 'member')`, [tripId, b]],
    [tripId, `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), $1, $2, 'Banu', 'organizer')`, [tripId, b]],
  ] as const) {
    await assert.rejects(asTripUser(a, ctx, (c) => c.query(sql, [...params])), /row-level security/, sql);
  }
  // Aynı hesap bir planda iki kez etkin üye olamaz; planda tek etkin organizatör (ertelenmiş, COMMIT'te).
  await assert.rejects(
    asTripUser(a, tripId, (c) =>
      c.query(`INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), $1, $2, 'A2', 'organizer')`, [tripId, a]),
    ),
    violates('trip_member_user_uq'),
  );
  await assert.rejects(
    query(migratorUrl, `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${tripId}', '${b}', 'Banu', 'organizer')`),
    violates('trip_member_one_organizer_ex'),
  );

  // B üye olunca planı ve üyeleri görür; A'nın kısıt satırını yazamaz, kısıt tablosunu okuyamaz.
  const [bm] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${tripId}', '${b}', 'Banu', 'member') RETURNING id`,
  );
  const [am] = await query<{ id: string }>(migratorUrl, `SELECT id FROM trips.trip_member WHERE trip_id = '${tripId}' AND user_id = '${a}'`);
  const seen = await asTripUser(b, null, (c) => c.query<{ n: string }>('SELECT count(*)::text AS n FROM trips.trip_member'));
  assert.equal(seen.rows[0]?.n, '2');
  await asTripUser(b, null, (c) =>
    c.query(`INSERT INTO trips.member_constraint (member_id, trip_id, max_drive_minutes) VALUES ($1, $2, 90)`, [bm?.id, tripId]),
  );
  await assert.rejects(
    asTripUser(b, null, (c) =>
      c.query(`INSERT INTO trips.member_constraint (member_id, trip_id, max_drive_minutes) VALUES ($1, $2, 90)`, [am?.id, tripId]),
    ),
    /row-level security/,
  );
  await assert.rejects(asTripUser(a, null, (c) => c.query('SELECT * FROM trips.member_constraint')), /permission denied/);
  // Geçiş kaydı yalnız aktörün kendi üyeliğiyle; sistem adına yazılamaz.
  await assert.rejects(
    asTripUser(b, null, (c) =>
      c.query(
        `INSERT INTO trips.trip_status_transition (trip_id, from_status, to_status, actor_kind, actor_member_id) VALUES ($1, 'draft', 'planning', 'member', $2)`,
        [tripId, am?.id],
      ),
    ),
    /row-level security/,
  );
  await assert.rejects(
    asTripUser(b, null, (c) =>
      c.query(`INSERT INTO trips.trip_status_transition (trip_id, from_status, to_status, actor_kind) VALUES ($1, 'draft', 'planning', 'system')`, [
        tripId,
      ]),
    ),
    /row-level security|violates check/,
  );
  // Ayrılan üye artık görmez.
  await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = '${bm?.id}'`);
  const gone = await asTripUser(b, null, (c) => c.query<{ n: string }>('SELECT count(*)::text AS n FROM trips.trip'));
  assert.equal(gone.rows[0]?.n, '0');

  // api plan silemez, oluşturanı ve sayaçları değiştiremez, üyelik satırını güncelleyemez; worker şemayı göremez.
  for (const sql of [
    'DELETE FROM trips.trip',
    `UPDATE trips.trip SET created_by_user_id = '${b}'`,
    'UPDATE trips.trip SET active_member_count = 2',
    "UPDATE trips.trip_member SET role = 'co_organizer'",
    'DELETE FROM trips.trip_member',
    'SELECT * FROM trips.poll_option',
  ]) {
    await assert.rejects(asTripUser(a, null, (c) => c.query(sql)), /permission denied/, sql);
  }
  // Güncel karar yalnız karar kilitlenirken değişir (GRP-08; yetki var, tetikleyici keser).
  await assert.rejects(
    asTripUser(a, null, (c) => c.query(`UPDATE trips.trip SET current_decision_id = '${randomUUID()}'`)),
    violates('trip_current_decision_ck'),
  );
  await assert.rejects(query(workerUrl, 'SELECT * FROM trips.trip'), /permission denied/);
  await assert.rejects(query(apiUrl, 'SELECT trips.trip_status_guard()'), /permission denied|trigger functions/);
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${tripId}'`);
});

test('grup planı (GRP-C): durum tetikleyicisi yalnız tablodaki geçişleri kabul eder; zaman damgaları; tek yönlü anonimlik', async () => {
  const u = await newUser('trip-state');
  const statuses = ['draft', 'planning', 'decided', 'completed', 'archived', 'cancelled'];
  const allowed = new Set([
    'draft>planning',
    'planning>decided',
    'decided>planning',
    'decided>completed',
    'completed>archived',
    'draft>cancelled',
    'planning>cancelled',
    'decided>cancelled',
  ]);
  const reach: Record<string, string[]> = {
    draft: [],
    planning: ['planning'],
    decided: ['planning', 'decided'],
    completed: ['planning', 'decided', 'completed'],
    archived: ['planning', 'decided', 'completed', 'archived'],
    cancelled: ['cancelled'],
  };
  const created: string[] = [];
  for (const from of statuses) {
    for (const to of statuses) {
      if (from === to) continue;
      const { trip, member } = await ownerTrip(u);
      created.push(trip);
      // Kaynak duruma meşru yoldan gelinir (karar gerektiren durumlar gerçek karar satırıyla; GRP-08).
      for (const step of reach[from] ?? []) {
        const extra =
          step === 'decided' ? `, current_decision_id = '${await insertDecision(trip, member)}'` : step === 'cancelled' ? ", cancel_reason = 'x'" : '';
        await query(migratorUrl, `UPDATE trips.trip SET status = '${step}'${extra} WHERE id = '${trip}'`);
      }
      let extra = '';
      if (to === 'decided') extra = `, current_decision_id = '${from === 'planning' ? await insertDecision(trip, member) : randomUUID()}'`;
      if (from === 'decided' && to === 'planning') await supersede(trip, member);
      const attempt = query(migratorUrl, `UPDATE trips.trip SET status = '${to}'${extra} WHERE id = '${trip}'`);
      if (allowed.has(`${from}>${to}`)) await attempt;
      else await assert.rejects(attempt, violates('trip_status_transition_ck'), `${from}>${to}`);
    }
  }
  // Zaman damgaları ve kararı yeniden açma: güncel karar yeniden açıldı işaretlenmeden olmaz; sonra güncel karar boşalır.
  const { trip, member } = await ownerTrip(u, 'planning');
  created.push(trip);
  await query(migratorUrl, `UPDATE trips.trip SET status = 'decided', current_decision_id = '${await insertDecision(trip, member)}' WHERE id = '${trip}'`);
  const [d] = await query<{ decided_at: Date | null }>(migratorUrl, `SELECT decided_at FROM trips.trip WHERE id = '${trip}'`);
  assert.ok(d?.decided_at);
  await assert.rejects(query(migratorUrl, `UPDATE trips.trip SET status = 'planning' WHERE id = '${trip}'`), violates('trip_reopen_ck'));
  await supersede(trip, member);
  await query(migratorUrl, `UPDATE trips.trip SET status = 'planning' WHERE id = '${trip}'`);
  const [r] = await query<{ decided_at: Date | null; current_decision_id: string | null }>(
    migratorUrl,
    `SELECT decided_at, current_decision_id FROM trips.trip WHERE id = '${trip}'`,
  );
  assert.deepEqual(r, { decided_at: null, current_decision_id: null });
  await assert.rejects(query(migratorUrl, `UPDATE trips.trip SET status = 'decided' WHERE id = '${trip}'`), violates('trip_decision_ck'));
  await assert.rejects(
    query(migratorUrl, `UPDATE trips.trip SET cancel_reason = 'Erken gerekçe' WHERE id = '${trip}'`),
    violates('trip_cancel_ck'),
  );
  await query(migratorUrl, `UPDATE trips.trip SET status = 'cancelled', cancel_reason = 'Hava' WHERE id = '${trip}'`);
  const [c] = await query<{ cancelled_at: Date | null }>(migratorUrl, `SELECT cancelled_at FROM trips.trip WHERE id = '${trip}'`);
  assert.ok(c?.cancelled_at);

  // Anonim oylama: plan ve oylama düzeyinde yalnız açılır.
  const t2 = await ownerTrip(u);
  created.push(t2.trip);
  await query(migratorUrl, `UPDATE trips.trip SET anonymous_votes = true WHERE id = '${t2.trip}'`);
  await assert.rejects(
    query(migratorUrl, `UPDATE trips.trip SET anonymous_votes = false WHERE id = '${t2.trip}'`),
    violates('trip_anonymous_votes_ck'),
  );
  const [p] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.poll (id, trip_id, type, anonymous, created_by_member_id) VALUES (uuidv7(), '${t2.trip}', 'date', true, '${t2.member}') RETURNING id`,
  );
  await assert.rejects(query(migratorUrl, `UPDATE trips.poll SET anonymous = false WHERE id = '${p?.id}'`), violates('poll_anonymous_ck'));
  await assert.rejects(
    query(migratorUrl, `INSERT INTO trips.poll (id, trip_id, type, created_by_member_id) VALUES (uuidv7(), '${t2.trip}', 'date', '${t2.member}')`),
    violates('poll_open_type_uq'),
  );
  await query(migratorUrl, `UPDATE trips.poll SET status = 'closed', closed_at = now(), closed_by = 'member', closed_by_member_id = '${t2.member}' WHERE id = '${p?.id}'`);
  await assert.rejects(
    query(migratorUrl, `UPDATE trips.poll SET status = 'open', closed_at = NULL, closed_by = NULL, closed_by_member_id = NULL WHERE id = '${p?.id}'`),
    violates('poll_reopen_ck'),
  );

  // Geçiş kaydı: kararı yeniden açmak gerekçesiz olamaz; aynı duruma geçiş kaydı yok.
  for (const [values, constraint] of [
    [`'decided', 'planning', 'system', NULL, NULL`, 'trip_status_transition_reason_ck'],
    [`'draft', 'draft', 'system', NULL, NULL`, 'trip_status_transition_status_ck'],
    [`'draft', 'planning', 'member', NULL, NULL`, 'trip_status_transition_actor_ck'],
  ] as const) {
    await assert.rejects(
      query(
        migratorUrl,
        `INSERT INTO trips.trip_status_transition (trip_id, from_status, to_status, actor_kind, actor_member_id, reason) VALUES ('${t2.trip}', ${values})`,
      ),
      violates(constraint),
      constraint,
    );
  }
  // Başlık, açıklama ve tarih aralığı kısıtları (uygulama kuralının ikinci bariyeri).
  for (const [set, constraint] of [
    [`title = ' Boşluklu '`, 'trip_title_ck'],
    [`title = 'ab'`, 'trip_title_ck'],
    [`title = 'Kamp' || chr(101) || chr(769)`, 'trip_title_ck'],
    [`description = ''`, 'trip_description_ck'],
    [`date_window = daterange('2027-05-01', '2027-06-15')`, 'trip_window_ck'],
    [`date_window = daterange('2027-05-01', NULL)`, 'trip_window_ck'],
  ] as const) {
    await assert.rejects(query(migratorUrl, `UPDATE trips.trip SET ${set} WHERE id = '${t2.trip}'`), violates(constraint), constraint);
  }
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = ANY('{${created.join(',')}}'::uuid[])`);
});

test('karar (GRP-08): seçenekler aynı plandan ve doğru türde; tek güncel karar; değişmez; güncel karar yalnız kilitte; satır kapsamı', async () => {
  await seed();
  const a = await newUser('decision-a');
  const b = await newUser('decision-b');
  const t = await ownerTrip(a, 'planning');
  const other = await ownerTrip(b, 'planning');
  const o = await decisionOptions(t.trip, t.member);
  const otherOptions = await decisionOptions(other.trip, other.member);
  const insert = (values: string) => `INSERT INTO trips.trip_decision ${DECISION_COLUMNS} VALUES ${values} RETURNING id`;
  try {
    // Kopya ve tür kuralları (ikinci bariyer; tür yanlışsa tetikleyici FK'den önce keser).
    for (const [values, constraint] of [
      [decisionValues(t.trip, t.member, { date: o.plan, plan: o.plan }), 'trip_decision_option_ck'],
      [decisionValues(t.trip, t.member, { date: o.date, plan: o.date }), 'trip_decision_option_ck'],
      [decisionValues(t.trip, t.member, { date: otherOptions.date, plan: o.plan }), 'trip_decision_date_trip_fk'],
      [decisionValues(t.trip, t.member, o, 1, '2027-05-15', '2027-05-17'), 'trip_decision_option_ck'],
      [decisionValues(t.trip, t.member, o, 0), 'trip_decision_no_ck'],
      [decisionValues(t.trip, t.member, o).replace(', false)', ', true)'), 'trip_decision_reason_ck'],
    ] as const) {
      await assert.rejects(query(migratorUrl, insert(values)), violates(constraint), constraint);
    }
    await assert.rejects(
      query(migratorUrl, insert(decisionValues(t.trip, t.member, o).replace(`'${S.placeBungalow}'`, `'${S.placeCamp}'`))),
      violates('trip_decision_option_ck'),
    );

    // api: başka planın üyesi adına ve başka plana yazamaz; kendi planına kendi adına yazar.
    await assert.rejects(
      asTripUser(b, null, (c) => c.query(insert(decisionValues(t.trip, t.member, o)))),
      /row-level security/,
    );
    const [dec] = await asTripUser(a, null, async (c) => (await c.query<{ id: string }>(insert(decisionValues(t.trip, t.member, o)))).rows);
    const id = dec?.id ?? '';
    assert.ok(id);
    // Tek güncel karar.
    await assert.rejects(query(migratorUrl, insert(decisionValues(t.trip, t.member, o, 2))), violates('trip_decision_current_uq'));
    // Başka kullanıcı görmez; api silemez.
    assert.equal((await asTripUser(b, null, (c) => c.query('SELECT id FROM trips.trip_decision'))).rows.filter((r: { id: string }) => r.id === id).length, 0);
    await assert.rejects(asTripUser(a, null, (c) => c.query(`DELETE FROM trips.trip_decision WHERE id = '${id}'`)), /permission denied/);

    // Güncel karar yalnız `planning → decided` geçişinde ve bu planın yeniden açılmamış kararına.
    const otherDecision = await insertDecision(other.trip, other.member);
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.trip SET status = 'decided', current_decision_id = '${otherDecision}' WHERE id = '${t.trip}'`),
      violates('trip_current_decision_ck'),
    );
    await asTripUser(a, null, (c) =>
      c.query(`UPDATE trips.trip SET status = 'decided', current_decision_id = '${id}', version = version + 1 WHERE id = '${t.trip}'`),
    );
    await assert.rejects(query(migratorUrl, `UPDATE trips.trip SET current_decision_id = NULL WHERE id = '${t.trip}'`), violates('trip_current_decision_ck'));
    // Karar kilitli planda yeni karar yazılmaz.
    await assert.rejects(query(migratorUrl, insert(decisionValues(t.trip, t.member, o, 2))), violates('trip_decision_state_ck'));

    // Karar değişmez; yalnız bir kez, gerekçeyle yeniden açıldı işaretlenir.
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.trip_decision SET plan_snapshot = '{"placeName":"Başka"}' WHERE id = '${id}'`),
      violates('trip_decision_immutable_ck'),
    );
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.trip_decision SET superseded_at = now(), superseded_by_member_id = '${t.member}' WHERE id = '${id}'`),
      violates('trip_decision_supersede_ck'),
    );
    const foreign = await asTripUser(b, null, (c) =>
      c.query(
        `UPDATE trips.trip_decision SET superseded_at = now(), superseded_by_member_id = '${other.member}', supersede_reason = 'x' WHERE id = '${id}'`,
      ),
    );
    assert.equal(foreign.rowCount, 0, 'başka planın kararı görünmez');
    await asTripUser(a, null, (c) =>
      c.query(
        `UPDATE trips.trip_decision SET superseded_at = '2000-01-01', superseded_by_member_id = '${t.member}', supersede_reason = 'Hava bozdu' WHERE id = '${id}'`,
      ),
    );
    const [row] = await query<{ superseded_at: Date }>(migratorUrl, `SELECT superseded_at FROM trips.trip_decision WHERE id = '${id}'`);
    assert.ok(row && row.superseded_at.getFullYear() > 2000, 'zaman sunucudan');
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.trip_decision SET supersede_reason = 'Başka' WHERE id = '${id}'`),
      violates('trip_decision_immutable_ck'),
    );
    await asTripUser(a, null, (c) => c.query(`UPDATE trips.trip SET status = 'planning', version = version + 1 WHERE id = '${t.trip}'`));
    // Yeniden açılmış karar yeniden güncel olamaz; ikinci karar yazılır.
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.trip SET status = 'decided', current_decision_id = '${id}' WHERE id = '${t.trip}'`),
      violates('trip_current_decision_ck'),
    );
    await query(migratorUrl, insert(decisionValues(t.trip, t.member, o, 2)));
  } finally {
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN ('${t.trip}', '${other.trip}')`);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id IN ('${a}', '${b}')`);
  }
});

test('maliyet girdileri (GRP-09): yazma yalnız organizatörlerden; kalem sürümü birer, silme kesin, en çok 20 (eşzamanlıda da); ayar tek satır, sürüm 2 ile başlar; elle kombinasyon plan seçeneğiyle', async () => {
  await seed();
  const a = await newUser('cost-a');
  const b = await newUser('cost-b');
  const outsider = await newUser('cost-c');
  const t = await ownerTrip(a, 'planning');
  const o = await decisionOptions(t.trip, t.member);
  const [mm] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${b}', 'Banu', 'member') RETURNING id`,
  );
  const member = mm?.id ?? '';
  const item = (by: string, scope = "'shared', NULL") =>
    `INSERT INTO trips.cost_manual_item (trip_id, label, amount_kurus, scope, participant_count, created_by_member_id)
     VALUES ('${t.trip}', 'Yakıt', 240000, ${scope}, '${by}') RETURNING id`;
  const alloc = (by: string, cols = "'cheapest', NULL, NULL") =>
    `INSERT INTO trips.cost_allocation (trip_id, mode, plan_option_id, unit_allocation, set_by_member_id)
     VALUES ('${t.trip}', ${cols}, '${by}') RETURNING version`;
  try {
    // Kalem kısıtları: kapsam ve kişi sayısı birlikte; tutar ve ad sınırları.
    for (const [sqlText, constraint] of [
      [item(t.member, "'per_participant', NULL"), 'cost_manual_item_scope_ck'],
      [item(t.member, "'shared', 2"), 'cost_manual_item_scope_ck'],
      [item(t.member, "'per_participant', 31"), 'cost_manual_item_scope_ck'],
      [item(t.member).replace('240000', '0'), 'cost_manual_item_amount_ck'],
      [item(t.member).replace("'Yakıt'", "''"), 'cost_manual_item_label_ck'],
    ] as const) {
      await assert.rejects(query(migratorUrl, sqlText), violates(constraint), constraint);
    }

    // Üye yazamaz, okur; organizatör yazar; plana üye olmayan görmez; api fiziksel silemez.
    await assert.rejects(asTripUser(b, null, (c) => c.query(item(member))), /row-level security/);
    const [created] = await asTripUser(a, null, async (c) => (await c.query<{ id: string }>(item(t.member))).rows);
    const id = created?.id ?? '';
    assert.equal((await asTripUser(b, null, (c) => c.query(`SELECT id FROM trips.cost_manual_item WHERE id = '${id}'`))).rowCount, 1);
    assert.equal((await asTripUser(outsider, null, (c) => c.query(`SELECT id FROM trips.cost_manual_item WHERE id = '${id}'`))).rowCount, 0);
    const byMember = await asTripUser(b, null, (c) => c.query(`UPDATE trips.cost_manual_item SET amount_kurus = 1, version = version + 1 WHERE id = '${id}'`));
    assert.equal(byMember.rowCount, 0, 'üye kalemi düzenleyemez');
    await assert.rejects(asTripUser(a, null, (c) => c.query(`DELETE FROM trips.cost_manual_item WHERE id = '${id}'`)), /permission denied/);

    // Sürüm birer; kimlik değişmez; silme zamanı sunucudan ve kesin.
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.cost_manual_item SET amount_kurus = 1, version = version + 2 WHERE id = '${id}'`),
      violates('cost_manual_item_version_step_ck'),
    );
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.cost_manual_item SET created_by_member_id = '${member}', version = version + 1 WHERE id = '${id}'`),
      violates('cost_manual_item_immutable_ck'),
    );
    await asTripUser(a, null, (c) => c.query(`UPDATE trips.cost_manual_item SET deleted_at = '2000-01-01', version = version + 1 WHERE id = '${id}'`));
    const [gone] = await query<{ deleted_at: Date; version: number }>(migratorUrl, `SELECT deleted_at, version FROM trips.cost_manual_item WHERE id = '${id}'`);
    assert.ok(gone && gone.deleted_at.getFullYear() > 2000 && gone.version === 2, 'silme zamanı sunucudan');
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.cost_manual_item SET deleted_at = NULL, version = version + 1 WHERE id = '${id}'`),
      violates('cost_manual_item_deleted_ck'),
    );

    // En çok 20 etkin kalem (silinen sayılmaz); eşzamanlı iki eklemenin ikincisi sınırda kalır.
    for (let i = 0; i < 19; i++) await query(migratorUrl, item(t.member));
    const c1 = new pg.Client({ connectionString: migratorUrl });
    const c2 = new pg.Client({ connectionString: migratorUrl });
    await c1.connect();
    await c2.connect();
    try {
      await c1.query('BEGIN');
      await c2.query('BEGIN');
      await c1.query(item(t.member));
      // Red hemen bağlanır: c2'nin hatası COMMIT yanıtından önce gelebilir (karşılanmamış red testi düşürür).
      const second = assert.rejects(c2.query(item(t.member)), violates('cost_manual_item_limit_ck'));
      await new Promise((r) => setTimeout(r, 200));
      await c1.query('COMMIT');
      await second;
      await c2.query('ROLLBACK');
    } finally {
      await c1.end();
      await c2.end();
    }

    // Ayar: elle kombinasyon plan seçeneği ve üniteleriyle birlikte; seçenek tarih seçeneği olamaz.
    for (const [cols, constraint] of [
      [`'manual', '${o.plan}', NULL`, 'cost_allocation_manual_ck'],
      [`'cheapest', '${o.plan}', NULL`, 'cost_allocation_manual_ck'],
      ["'manual', NULL, '[{\"unitId\":\"u\",\"count\":1,\"nights\":1}]'", 'cost_allocation_manual_ck'],
      [`'manual', '${o.plan}', '[]'`, 'cost_allocation_units_ck'],
      [`'manual', '${o.date}', '[{"unitId":"u","count":1,"nights":1}]'`, 'cost_allocation_option_type_fk'],
      ["'en_ucuz', NULL, NULL", 'cost_allocation_mode_ck'],
    ] as const) {
      await assert.rejects(query(migratorUrl, alloc(t.member, cols)), violates(constraint), constraint);
    }
    await assert.rejects(
      query(migratorUrl, `INSERT INTO trips.cost_allocation (trip_id, mode, set_by_member_id, version) VALUES ('${t.trip}', 'cheapest', '${t.member}', 1)`),
      violates('cost_allocation_version_step_ck'),
    );
    await assert.rejects(asTripUser(b, null, (c) => c.query(alloc(member))), /row-level security/);
    const [first] = await asTripUser(a, null, async (c) => (await c.query<{ version: number }>(alloc(t.member))).rows);
    assert.equal(first?.version, 2, 'ilk kayıt sürüm 2');
    await assert.rejects(query(migratorUrl, alloc(t.member)), violates('cost_allocation_pk'));
    assert.equal((await asTripUser(b, null, (c) => c.query(`SELECT 1 FROM trips.cost_allocation WHERE trip_id = '${t.trip}'`))).rowCount, 1);
    assert.equal((await asTripUser(outsider, null, (c) => c.query(`SELECT 1 FROM trips.cost_allocation WHERE trip_id = '${t.trip}'`))).rowCount, 0);
    const memberSet = await asTripUser(b, null, (c) =>
      c.query(`UPDATE trips.cost_allocation SET mode = 'fewest_units', set_by_member_id = '${member}', version = version + 1 WHERE trip_id = '${t.trip}'`),
    );
    assert.equal(memberSet.rowCount, 0, 'üye ayarı değiştiremez');
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.cost_allocation SET mode = 'fewest_units', version = version + 2 WHERE trip_id = '${t.trip}'`),
      violates('cost_allocation_version_step_ck'),
    );
    const [manual] = await asTripUser(a, null, async (c) =>
      (
        await c.query<{ version: number }>(
          `UPDATE trips.cost_allocation SET mode = 'manual', plan_option_id = '${o.plan}',
             unit_allocation = '[{"unitId":"u","count":1,"nights":1}]', set_by_member_id = '${t.member}', version = version + 1
           WHERE trip_id = '${t.trip}' RETURNING version`,
        )
      ).rows,
    );
    assert.equal(manual?.version, 3);
    await assert.rejects(asTripUser(a, null, (c) => c.query(`DELETE FROM trips.cost_allocation WHERE trip_id = '${t.trip}'`)), /permission denied/);
  } finally {
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${t.trip}'`);
  }
});

test('karar anı maliyeti (GRP-09 AC7): yalnız güncel karara bir kez; değişmez; yazma organizatörlerden; tutar ve senaryo kuralları', async () => {
  await seed();
  const a = await newUser('snap-a');
  const b = await newUser('snap-b');
  const outsider = await newUser('snap-c');
  const t = await ownerTrip(a, 'planning');
  const [mm] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${b}', 'Banu', 'member') RETURNING id`,
  );
  assert.ok(mm?.id);
  const snap = (decision: string, extra: Record<string, string> = {}) => {
    const cols: Record<string, string> = {
      trip_id: `'${t.trip}'`,
      decision_id: `'${decision}'`,
      headcount_going: '2',
      headcount_maybe: '0',
      allocation_mode: "'cheapest'",
      ...extra,
    };
    return `INSERT INTO trips.cost_estimate (${Object.keys(cols).join(', ')}) VALUES (${Object.values(cols).join(', ')}) RETURNING id`;
  };
  try {
    // Yeniden açılmış karara görüntü yazılmaz.
    const old = await insertDecision(t.trip, t.member);
    await supersede(t.trip, t.member);
    await assert.rejects(query(migratorUrl, snap(old)), violates('cost_estimate_decision_ck'));
    const d = await insertDecision(t.trip, t.member, 2);

    for (const [extra, constraint] of [
      [{ allocation_mode: "'en_ucuz'" }, 'cost_estimate_mode_ck'],
      [{ headcount_going: '31' }, 'cost_estimate_headcount_ck'],
      [{ unit_allocation: "'{}'" }, 'cost_estimate_arrays_ck'],
      [{ shared_per_person_min_kurus: '10', shared_per_person_max_kurus: '9' }, 'cost_estimate_range_ck'],
      [{ per_person_min_kurus: '10' }, 'cost_estimate_range_ck'],
      [{ total_min_kurus: '-1', total_max_kurus: '5' }, 'cost_estimate_range_ck'],
      [{ headcount_maybe: '1' }, 'cost_estimate_maybe_ck'],
      [{ headcount_maybe: '1', with_maybe_headcount: '2' }, 'cost_estimate_maybe_ck'],
      [{ with_maybe_headcount: '2' }, 'cost_estimate_maybe_ck'],
      [{ basis: "'live'" }, 'cost_estimate_basis_ck'],
    ] as const) {
      await assert.rejects(query(migratorUrl, snap(d, extra)), violates(constraint), constraint);
    }

    // Üye yazamaz; organizatör yazar; plan dışı kişi görmez; üye okur.
    await assert.rejects(asTripUser(b, null, (c) => c.query(snap(d))), /row-level security/);
    await asTripUser(a, null, (c) =>
      c.query(snap(d, { headcount_maybe: '1', with_maybe_headcount: '3', per_person_min_kurus: '100', per_person_max_kurus: '101' })),
    );
    const read = (user: string) => asTripUser(user, null, (c) => c.query(`SELECT id FROM trips.cost_estimate WHERE decision_id = '${d}'`));
    assert.deepEqual([(await read(b)).rowCount, (await read(outsider)).rowCount], [1, 0]);
    // Karar başına tek görüntü; değişmez; api silemez ve güncelleyemez.
    await assert.rejects(query(migratorUrl, snap(d)), violates('cost_estimate_decision_uq'));
    await assert.rejects(query(migratorUrl, `UPDATE trips.cost_estimate SET headcount_going = 3 WHERE decision_id = '${d}'`), violates('cost_estimate_immutable_ck'));
    await assert.rejects(asTripUser(a, null, (c) => c.query(`UPDATE trips.cost_estimate SET headcount_going = 3 WHERE decision_id = '${d}'`)), /permission denied/);
    await assert.rejects(asTripUser(a, null, (c) => c.query(`DELETE FROM trips.cost_estimate WHERE decision_id = '${d}'`)), /permission denied/);
    // Plan silinince görüntü de gider.
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${t.trip}'`);
    assert.equal((await query(migratorUrl, `SELECT 1 FROM trips.cost_estimate WHERE decision_id = '${d}'`)).length, 0);
  } finally {
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${t.trip}'`);
  }
});

test('ortak program (GRP-10): her üye ekler ve düzenler, başkasınınkini yalnız organizatör siler; sürüm birer, silme kesin; en çok 100 (eşzamanlıda da); aktarım kararla', async () => {
  await seed();
  const a = await newUser('itin-a');
  const b = await newUser('itin-b');
  const outsider = await newUser('itin-c');
  const t = await ownerTrip(a, 'planning');
  const other = await ownerTrip(outsider, 'planning');
  const [mm] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${b}', 'Banu', 'member') RETURNING id`,
  );
  const member = mm?.id ?? '';
  const item = (by: string, cols = "'2027-05-15', NULL, 'Yürüyüş', NULL") =>
    `INSERT INTO trips.itinerary_item (trip_id, day, start_time, title, note, created_by_member_id)
     VALUES ('${t.trip}', ${cols}, '${by}') RETURNING id`;
  try {
    // Kısıtlar: başlık 1–80 ve tek satır, not 1–500, dakika çözünürlüğünde saat, kaynak ve karar birlikte, sorumlu aynı plandan.
    for (const [sqlText, constraint] of [
      [item(t.member, "'2027-05-15', NULL, '', NULL"), 'itinerary_item_title_ck'],
      [item(t.member, `'2027-05-15', NULL, '${'x'.repeat(81)}', NULL`), 'itinerary_item_title_ck'],
      [item(t.member, "'2027-05-15', NULL, E'bir\\niki', NULL"), 'itinerary_item_title_ck'],
      [item(t.member, "'2027-05-15', NULL, 'Yürüyüş', ''"), 'itinerary_item_note_ck'],
      [item(t.member, "'2027-05-15', '09:00:30', 'Yürüyüş', NULL"), 'itinerary_item_time_ck'],
      [
        `INSERT INTO trips.itinerary_item (trip_id, day, title, source, created_by_member_id)
         VALUES ('${t.trip}', '2027-05-15', 'Varış', 'decision_import', '${t.member}')`,
        'itinerary_item_source_ck',
      ],
      [
        `INSERT INTO trips.itinerary_item (trip_id, day, title, responsible_member_id, created_by_member_id)
         VALUES ('${t.trip}', '2027-05-15', 'Varış', '${other.member}', '${t.member}')`,
        'itinerary_item_responsible_fk',
      ],
    ] as const) {
      await assert.rejects(query(migratorUrl, sqlText), violates(constraint), constraint);
    }
    // Aktarım yalnız bu planın kararından; zaman çizelgesi yalnız plan seçeneğinde ve biçimli.
    const otherDecision = await insertDecision(other.trip, other.member);
    await assert.rejects(
      query(
        migratorUrl,
        `INSERT INTO trips.itinerary_item (trip_id, day, title, source, source_decision_id, created_by_member_id)
         VALUES ('${t.trip}', '2027-05-15', 'Varış', 'decision_import', '${otherDecision}', '${t.member}')`,
      ),
      violates('itinerary_item_decision_fk'),
    );
    const o = await decisionOptions(t.trip, t.member);
    for (const [option, value] of [
      [o.date, '{"baseDate":"2027-05-15","entries":[]}'],
      [o.plan, '{"baseDate":"2027-05-15"}'],
      [o.plan, `{"baseDate":"2027-05-15","entries":[${Array(41).fill('{}').join(',')}]}`],
    ] as const) {
      await assert.rejects(
        query(migratorUrl, `UPDATE trips.poll_option SET plan_timeline = '${value}' WHERE id = '${option}'`),
        violates('poll_option_timeline_ck'),
      );
    }
    await assert.rejects(
      asTripUser(a, null, (c) => c.query(`UPDATE trips.poll_option SET plan_timeline = NULL WHERE id = '${o.plan}'`)),
      /permission denied/,
    );

    // Üye kendi adına ekler, başkası adına ekleyemez; plana üye olmayan görmez; api fiziksel silemez.
    await assert.rejects(asTripUser(b, null, (c) => c.query(item(t.member))), /row-level security/);
    const [own] = await asTripUser(b, null, async (c) => (await c.query<{ id: string }>(item(member))).rows);
    const [orgs] = await asTripUser(a, null, async (c) => (await c.query<{ id: string }>(item(t.member))).rows);
    const ownId = own?.id ?? '';
    const orgId = orgs?.id ?? '';
    assert.equal((await asTripUser(outsider, null, (c) => c.query(`SELECT id FROM trips.itinerary_item WHERE trip_id = '${t.trip}'`))).rowCount, 0);
    await assert.rejects(asTripUser(a, null, (c) => c.query(`DELETE FROM trips.itinerary_item WHERE id = '${ownId}'`)), /permission denied/);
    await assert.rejects(
      asTripUser(a, null, (c) => c.query(`UPDATE trips.itinerary_item SET created_by_member_id = '${member}', version = version + 1 WHERE id = '${orgId}'`)),
      /permission denied/,
    );

    // Üye organizatörün öğesini düzenler ama silemez; kendi öğesini siler. Organizatör üyenin öğesini siler.
    const edited = await asTripUser(b, null, (c) => c.query(`UPDATE trips.itinerary_item SET title = 'Göl turu', version = version + 1 WHERE id = '${orgId}'`));
    assert.equal(edited.rowCount, 1);
    await assert.rejects(
      asTripUser(b, null, (c) => c.query(`UPDATE trips.itinerary_item SET deleted_at = now(), version = version + 1 WHERE id = '${orgId}'`)),
      /row-level security/,
    );
    const outsiderEdit = await asTripUser(outsider, null, (c) => c.query(`UPDATE trips.itinerary_item SET title = 'x', version = version + 1 WHERE id = '${orgId}'`));
    assert.equal(outsiderEdit.rowCount, 0);
    await asTripUser(b, null, (c) => c.query(`UPDATE trips.itinerary_item SET deleted_at = '2000-01-01', version = version + 1 WHERE id = '${ownId}'`));
    const [gone] = await query<{ deleted_at: Date; version: number }>(migratorUrl, `SELECT deleted_at, version FROM trips.itinerary_item WHERE id = '${ownId}'`);
    assert.ok(gone && gone.deleted_at.getFullYear() > 2000 && gone.version === 2, 'silme zamanı sunucudan');
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.itinerary_item SET deleted_at = NULL, version = version + 1 WHERE id = '${ownId}'`),
      violates('itinerary_item_deleted_ck'),
    );

    // Sürüm birer; kimlik ve kaynak değişmez.
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.itinerary_item SET title = 'x', version = version + 2 WHERE id = '${orgId}'`),
      violates('itinerary_item_version_step_ck'),
    );
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.itinerary_item SET created_by_member_id = '${member}', version = version + 1 WHERE id = '${orgId}'`),
      violates('itinerary_item_immutable_ck'),
    );
    const orgDelete = await asTripUser(a, null, (c) => c.query(`UPDATE trips.itinerary_item SET deleted_at = now(), version = version + 1 WHERE id = '${orgId}'`));
    assert.equal(orgDelete.rowCount, 1);

    // En çok 100 etkin öğe (silinen sayılmaz); eşzamanlı iki eklemenin ikincisi sınırda kalır.
    await query(
      migratorUrl,
      `INSERT INTO trips.itinerary_item (trip_id, day, title, created_by_member_id)
       SELECT '${t.trip}', '2027-05-15', 'Öğe ' || g, '${t.member}' FROM generate_series(1, 99) g`,
    );
    const c1 = new pg.Client({ connectionString: migratorUrl });
    const c2 = new pg.Client({ connectionString: migratorUrl });
    await c1.connect();
    await c2.connect();
    try {
      await c1.query('BEGIN');
      await c2.query('BEGIN');
      await c1.query(item(t.member));
      // Red hemen bağlanır: c2'nin hatası COMMIT yanıtından önce gelebilir (karşılanmamış red testi düşürür).
      const second = assert.rejects(c2.query(item(t.member)), violates('itinerary_item_limit_ck'));
      await new Promise((r) => setTimeout(r, 200));
      await c1.query('COMMIT');
      await second;
      await c2.query('ROLLBACK');
    } finally {
      await c1.end();
      await c2.end();
    }
  } finally {
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN ('${t.trip}', '${other.trip}')`);
  }
});

test('"kim ne getiriyor" listesi (GRP-11): her üye ekler ve üstlenir, başkasınınkini yalnız organizatör siler; sürüm birer, silme kesin; şablon değişmez; en çok 100', async () => {
  await seed();
  const a = await newUser('check-a');
  const b = await newUser('check-b');
  const outsider = await newUser('check-c');
  const t = await ownerTrip(a, 'planning');
  const other = await ownerTrip(outsider, 'planning');
  const [mm] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${b}', 'Banu', 'member') RETURNING id`,
  );
  const member = mm?.id ?? '';
  const item = (by: string, cols = "'Çadır', 1, NULL, NULL") =>
    `INSERT INTO trips.checklist_item (trip_id, name, quantity, assignee_member_id, template_code, created_by_member_id)
     VALUES ('${t.trip}', ${cols}, '${by}') RETURNING id`;
  try {
    // Kısıtlar: ad 1–80, tek satır ve NFC; adet 1–99; bilinen şablon; üstlenen aynı plandan.
    for (const [sqlText, constraint] of [
      [item(t.member, "'', 1, NULL, NULL"), 'checklist_item_name_ck'],
      [item(t.member, `'${'x'.repeat(81)}', 1, NULL, NULL`), 'checklist_item_name_ck'],
      [item(t.member, "E'bir\\niki', 1, NULL, NULL"), 'checklist_item_name_ck'],
      [item(t.member, "'Mat', 0, NULL, NULL"), 'checklist_item_quantity_ck'],
      [item(t.member, "'Mat', 100, NULL, NULL"), 'checklist_item_quantity_ck'],
      [item(t.member, "'Mat', 1, NULL, 'beach'"), 'checklist_item_template_ck'],
      [item(t.member, `'Mat', 1, '${other.member}', NULL`), 'checklist_item_assignee_fk'],
    ] as const) {
      await assert.rejects(query(migratorUrl, sqlText), violates(constraint), constraint);
    }

    // Üye kendi adına ekler, başkası adına ekleyemez; plana üye olmayan görmez; api fiziksel silemez.
    await assert.rejects(asTripUser(b, null, (c) => c.query(item(t.member))), /row-level security/);
    const [own] = await asTripUser(b, null, async (c) => (await c.query<{ id: string }>(item(member))).rows);
    const [orgs] = await asTripUser(a, null, async (c) => (await c.query<{ id: string }>(item(t.member, "'Tüp', 2, NULL, 'camping'"))).rows);
    const ownId = own?.id ?? '';
    const orgId = orgs?.id ?? '';
    assert.equal((await asTripUser(outsider, null, (c) => c.query(`SELECT id FROM trips.checklist_item WHERE trip_id = '${t.trip}'`))).rowCount, 0);
    await assert.rejects(asTripUser(a, null, (c) => c.query(`DELETE FROM trips.checklist_item WHERE id = '${ownId}'`)), /permission denied/);
    await assert.rejects(
      asTripUser(a, null, (c) => c.query(`UPDATE trips.checklist_item SET template_code = NULL, version = version + 1 WHERE id = '${orgId}'`)),
      /permission denied/,
    );

    // Üye organizatörün öğesini üstlenir ve işaretler ama silemez; kendi öğesini siler. Organizatör siler.
    const claimed = await asTripUser(b, null, (c) =>
      c.query(`UPDATE trips.checklist_item SET assignee_member_id = '${member}', done = true, version = version + 1 WHERE id = '${orgId}'`),
    );
    assert.equal(claimed.rowCount, 1);
    await assert.rejects(
      asTripUser(b, null, (c) => c.query(`UPDATE trips.checklist_item SET deleted_at = now(), version = version + 1 WHERE id = '${orgId}'`)),
      /row-level security/,
    );
    const outsiderEdit = await asTripUser(outsider, null, (c) => c.query(`UPDATE trips.checklist_item SET done = false, version = version + 1 WHERE id = '${orgId}'`));
    assert.equal(outsiderEdit.rowCount, 0);
    await asTripUser(b, null, (c) => c.query(`UPDATE trips.checklist_item SET deleted_at = '2000-01-01', version = version + 1 WHERE id = '${ownId}'`));
    const [gone] = await query<{ deleted_at: Date; version: number }>(migratorUrl, `SELECT deleted_at, version FROM trips.checklist_item WHERE id = '${ownId}'`);
    assert.ok(gone && gone.deleted_at.getFullYear() > 2000 && gone.version === 2, 'silme zamanı sunucudan');
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.checklist_item SET deleted_at = NULL, version = version + 1 WHERE id = '${ownId}'`),
      violates('checklist_item_deleted_ck'),
    );

    // Sürüm birer; kimlik ve şablon değişmez.
    await assert.rejects(
      query(migratorUrl, `UPDATE trips.checklist_item SET name = 'x', version = version + 2 WHERE id = '${orgId}'`),
      violates('checklist_item_version_step_ck'),
    );
    for (const change of [`created_by_member_id = '${member}'`, 'template_code = NULL']) {
      await assert.rejects(
        query(migratorUrl, `UPDATE trips.checklist_item SET ${change}, version = version + 1 WHERE id = '${orgId}'`),
        violates('checklist_item_immutable_ck'),
        change,
      );
    }
    const orgDelete = await asTripUser(a, null, (c) => c.query(`UPDATE trips.checklist_item SET deleted_at = now(), version = version + 1 WHERE id = '${orgId}'`));
    assert.equal(orgDelete.rowCount, 1);

    // En çok 100 etkin öğe (silinen sayılmaz); eşzamanlı iki eklemenin ikincisi sınırda kalır.
    await query(
      migratorUrl,
      `INSERT INTO trips.checklist_item (trip_id, name, created_by_member_id)
       SELECT '${t.trip}', 'Öğe ' || g, '${t.member}' FROM generate_series(1, 99) g`,
    );
    const c1 = new pg.Client({ connectionString: migratorUrl });
    const c2 = new pg.Client({ connectionString: migratorUrl });
    await c1.connect();
    await c2.connect();
    try {
      await c1.query('BEGIN');
      await c2.query('BEGIN');
      await c1.query(item(t.member));
      // Red hemen bağlanır: c2'nin hatası COMMIT yanıtından önce gelebilir (karşılanmamış red testi düşürür).
      const second = assert.rejects(c2.query(item(t.member)), violates('checklist_item_limit_ck'));
      await new Promise((r) => setTimeout(r, 200));
      await c1.query('COMMIT');
      await second;
      await c2.query('ROLLBACK');
    } finally {
      await c1.end();
      await c2.end();
    }
  } finally {
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN ('${t.trip}', '${other.trip}')`);
  }
});

test('karar tesisi yayından kalkınca (GRP-08 AC3): worker yalnız fonksiyonla işaretler; tekrar etmez; geri gelince bir kez; eski karar sessiz', async () => {
  await seed();
  const a = await newUser('listing-a');
  const t = await ownerTrip(a, 'planning');
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  let place = '';
  try {
    await c.query('BEGIN');
    place = await insertPlace(c, 'activity', 'atv');
    await publish(c, place);
    await c.query('COMMIT');
    const o = await decisionOptions(t.trip, t.member);
    await query(migratorUrl, `UPDATE trips.poll_option SET place_id = '${place}' WHERE id = '${o.plan}'`);
    const [d] = await query<{ id: string }>(
      migratorUrl,
      `INSERT INTO trips.trip_decision ${DECISION_COLUMNS}
       VALUES ${decisionValues(t.trip, t.member, o).replace(`'${S.placeBungalow}'`, `'${place}'`)} RETURNING id`,
    );
    const decision = d?.id ?? '';
    await query(migratorUrl, `UPDATE trips.trip SET status = 'decided', current_decision_id = '${decision}' WHERE id = '${t.trip}'`);
    const sync = () => query<{ trip_id: string; decision_id: string; listed: boolean }>(workerUrl, `SELECT * FROM trips.sync_decision_place('${place}')`);
    const setStatus = (status: string, extra = '') => query(migratorUrl, `UPDATE catalog.place SET status = '${status}'${extra} WHERE id = '${place}'`);

    // Yayındayken işaret yok; yayından kalkınca bir kez döner, tekrar çağrı boş (olay tekrar gelse de tek bildirim).
    assert.deepEqual(await sync(), []);
    await setStatus('suspended', ", suspended_at = now(), suspension_reason = 'ops'");
    assert.deepEqual(await sync(), [{ trip_id: t.trip, decision_id: decision, listed: false }]);
    assert.deepEqual(await sync(), []);
    // Geri gelince bir kez döner.
    await setStatus('published', ', published_at = now()');
    assert.deepEqual(await sync(), [{ trip_id: t.trip, decision_id: decision, listed: true }]);
    assert.deepEqual(await sync(), []);
    // Karar yeniden açıldıysa geri gelme bildirimi yok (işaret yine silinir).
    await setStatus('suspended', ", suspended_at = now(), suspension_reason = 'ops'");
    assert.equal((await sync()).length, 1);
    await supersede(t.trip, t.member);
    await query(migratorUrl, `UPDATE trips.trip SET status = 'planning' WHERE id = '${t.trip}'`);
    await setStatus('published', ', published_at = now()');
    assert.deepEqual(await sync(), []);
    assert.deepEqual(await query(migratorUrl, `SELECT 1 FROM trips.decision_place_notice WHERE place_id = '${place}'`), []);
    // Tablo api'ye ve worker'a kapalı; fonksiyon api'ye kapalı.
    await assert.rejects(query(apiUrl, `SELECT * FROM trips.sync_decision_place('${place}')`), /permission denied/);
    await assert.rejects(query(workerUrl, 'SELECT * FROM trips.decision_place_notice'), /permission denied/);
    await assert.rejects(query(apiUrl, 'SELECT * FROM trips.decision_place_notice'), /permission denied/);
  } finally {
    await c.end();
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${t.trip}'`);
    // Fikstür dışı tesis yayında kalmasın (diğer testlerin radar sonuçları değişmez).
    if (place !== '') {
      await query(migratorUrl, `UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'ops' WHERE id = '${place}' AND status = 'published'`);
      await query(migratorUrl, `UPDATE catalog.place SET status = 'archived', archived_at = now() WHERE id = '${place}'`);
    }
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${a}'`);
  }
});

test('paylaşım kartı (GRP-12): yalnız kart alanları; davet geçerliliği önizlemeyle aynı; yayında olmayan tesis adı yok; yetki', async () => {
  await seed();
  const a = await newUser('share-a');
  const t = await ownerTrip(a, 'planning');
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  let place = '';
  try {
    await query(
      migratorUrl,
      `UPDATE trips.trip SET title = '<b>Göl</b> & "kamp"', region_hint_id = '${S.regionIgneada}', date_window = daterange('2027-05-10', '2027-05-20') WHERE id = '${t.trip}'`,
    );
    const [region] = await query<{ name: string }>(migratorUrl, `SELECT name FROM catalog.region WHERE id = '${S.regionIgneada}'`);
    const cols = 'title, region_name, start_date::text AS start_date, end_date::text AS end_date, place_name, decided';
    // İmza veritabanında (denetim D-02): yalnız plan üyesinin bağlamında üretilir; plan dışı kullanıcıya null.
    const tripSig = async (user: string) =>
      (await asTripUser(user, null, (cl) => cl.query<{ sig: string | null }>('SELECT trips.trip_card_sig($1) AS sig', [t.trip]))).rows[0]?.sig ?? null;
    const cardWith = (sig: string | null) =>
      query<Record<string, unknown>>(apiUrl, `SELECT ${cols} FROM trips.trip_share_card('${t.trip}', ${sig === null ? 'NULL' : `'${sig}'`})`);
    const tripCard = async () => cardWith(await tripSig(a));
    const outsider = await newUser('share-out');
    assert.equal(await tripSig(outsider), null, 'plana üye olmayan imza üretemez');
    const undecidedSig = await tripSig(a);
    assert.match(undecidedSig ?? '', /^[A-Za-z0-9_-]{22}$/);

    // Yalnız kart alanları döner (üye adı, iletişim, plan ve karar kimliği, sürüm yok). 0054 (BE-A G-03): oylama
    // durumu ve katılım sayısı; sayı yalnız plan kartında ve kararda dolar (aşağıdaki G-03 testi).
    const [raw] = await query<Record<string, unknown>>(apiUrl, `SELECT * FROM trips.trip_share_card('${t.trip}', '${undecidedSig}')`);
    assert.deepEqual(Object.keys(raw ?? {}), [
      'title',
      'region_name',
      'start_date',
      'end_date',
      'place_name',
      'decided',
      'date_poll_open',
      'plan_poll_open',
      'going_count',
    ]);
    // Kararsız: planın tarih aralığı (bitiş dahil), tesis yok.
    assert.deepEqual(await tripCard(), [
      { title: '<b>Göl</b> & "kamp"', region_name: region?.name, start_date: '2027-05-10', end_date: '2027-05-19', place_name: null, decided: false },
    ]);
    // İmzasız, yanlış, kurcalanmış imza: satır yok.
    const flipped = `${(undecidedSig ?? '').slice(0, -1)}${undecidedSig?.endsWith('A') ? 'B' : 'A'}`;
    for (const bad of [null, '', 'AAAAAAAAAAAAAAAAAAAAAA', flipped, `${undecidedSig}A`]) assert.deepEqual(await cardWith(bad), [], String(bad));

    // Karar: karar tarihleri ve tesis adı; tesis yayından kalkınca ad dönmez, geri gelince döner.
    await c.query('BEGIN');
    place = await insertPlace(c, 'activity', 'atv');
    await publish(c, place);
    await c.query('COMMIT');
    const o = await decisionOptions(t.trip, t.member);
    await query(migratorUrl, `UPDATE trips.poll_option SET place_id = '${place}' WHERE id = '${o.plan}'`);
    const [d] = await query<{ id: string }>(
      migratorUrl,
      `INSERT INTO trips.trip_decision ${DECISION_COLUMNS}
       VALUES ${decisionValues(t.trip, t.member, o).replace(`'${S.placeBungalow}'`, `'${place}'`)} RETURNING id`,
    );
    const decision = d?.id ?? '';
    await query(migratorUrl, `UPDATE trips.trip SET status = 'decided', current_decision_id = '${decision}' WHERE id = '${t.trip}'`);
    const decided = { title: '<b>Göl</b> & "kamp"', region_name: region?.name, start_date: '2027-05-15', end_date: '2027-05-16', place_name: 'Bungalov', decided: true };
    assert.deepEqual(await tripCard(), [decided]);
    assert.deepEqual(await cardWith(undecidedSig), [], 'karar değişince eski imza geçmez');
    await query(migratorUrl, `UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'ops' WHERE id = '${place}'`);
    assert.deepEqual(await tripCard(), [{ ...decided, place_name: null }]);
    await query(migratorUrl, `UPDATE catalog.place SET status = 'published', published_at = now() WHERE id = '${place}'`);
    assert.deepEqual(await tripCard(), [decided]);

    // Davet kartı: geçerli davette aynı alanlar; iptal edilmiş ve kullanım sınırı dolmuş davette satır yok.
    // İmzayı yalnız token özetini bilen üretir (önizlemeyle aynı kapı); geçersiz davette imza da yok.
    const invite = async (max: string, used: number) => {
      const hash = hexBytes(inviteHash(`share-${randomUUID()}`));
      const [row] = await query<{ id: string }>(
        migratorUrl,
        `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses, use_count)
         VALUES (uuidv7(), '${t.trip}', ${hash}, '${t.member}', now() + interval '1 day', ${max}, ${used})
         RETURNING id`,
      );
      return { id: row?.id ?? '', hash };
    };
    const inviteSig = async (hash: string) => (await query<{ sig: string | null }>(apiUrl, `SELECT trips.invite_card_sig(${hash}) AS sig`))[0]?.sig ?? null;
    // Geçersiz davette de "doğru" imzayla denenir (sahip rolün hesapladığı): satır yine yok.
    const ownerSig = async (id: string) =>
      (await query<{ sig: string }>(migratorUrl, `SELECT trips.share_card_mac('invite|' || i.id || '|' || t.version) AS sig
         FROM trips.trip_invite i JOIN trips.trip t ON t.id = i.trip_id WHERE i.id = '${id}'`))[0]?.sig ?? '';
    const inviteCard = (id: string, sig: string) => query<Record<string, unknown>>(apiUrl, `SELECT ${cols} FROM trips.invite_share_card('${id}', '${sig}')`);
    const ok = await invite('NULL', 0);
    const used = await invite('1', 1);
    const revoked = await invite('NULL', 0);
    await query(migratorUrl, `UPDATE trips.trip_invite SET revoked_at = now(), revoked_by_member_id = '${t.member}' WHERE id = '${revoked.id}'`);
    const okSig = (await inviteSig(ok.hash)) ?? '';
    assert.equal(okSig, await ownerSig(ok.id));
    assert.deepEqual(await inviteCard(ok.id, okSig), [decided]);
    assert.deepEqual(await inviteCard(ok.id, undecidedSig ?? ''), [], 'plan kartı imzası davette geçmez');
    assert.equal(await inviteSig(used.hash), null);
    assert.equal(await inviteSig(revoked.hash), null);
    assert.deepEqual(await inviteCard(used.id, await ownerSig(used.id)), []);
    assert.deepEqual(await inviteCard(revoked.id, await ownerSig(revoked.id)), []);
    assert.deepEqual(await inviteCard(randomUUID(), okSig), []);
    // Plan sürümü değişince davet kartı imzası değişir.
    await query(migratorUrl, `UPDATE trips.trip SET version = version + 1 WHERE id = '${t.trip}'`);
    assert.deepEqual(await inviteCard(ok.id, okSig), []);
    const okSig2 = (await inviteSig(ok.hash)) ?? '';
    assert.deepEqual(await inviteCard(ok.id, okSig2), [decided]);

    // Tamamlanan plan kartı görünür, davet kartı görünmez; arşivlenmiş planın kartı yok.
    await query(migratorUrl, `UPDATE trips.trip SET status = 'completed' WHERE id = '${t.trip}'`);
    assert.equal((await tripCard()).length, 1);
    assert.deepEqual(await inviteCard(ok.id, okSig2), []);
    await query(migratorUrl, `UPDATE trips.trip SET status = 'archived' WHERE id = '${t.trip}'`);
    assert.deepEqual(await tripCard(), []);

    // Yetki: api yalnız dar fonksiyonları çağırır; iç yardımcıları, anahtarı ve tabloları değil; worker hiçbirini.
    await assert.rejects(query(apiUrl, `SELECT * FROM trips.share_card_fields('${t.trip}')`), /permission denied/);
    await assert.rejects(query(apiUrl, "SELECT trips.share_card_mac('trip|x|-')"), /permission denied/);
    await assert.rejects(query(apiUrl, "SELECT trips.share_card_sig_ok('a', 'b')"), /permission denied/);
    await assert.rejects(query(apiUrl, 'SELECT * FROM trips.share_card_key'), /permission denied/);
    await assert.rejects(query(workerUrl, 'SELECT * FROM trips.share_card_key'), /permission denied/);
    await assert.rejects(query(workerUrl, `SELECT * FROM trips.trip_share_card('${t.trip}', 'x')`), /permission denied/);
    await assert.rejects(query(workerUrl, `SELECT * FROM trips.invite_share_card('${ok.id}', 'x')`), /permission denied/);
    await assert.rejects(query(workerUrl, `SELECT trips.trip_card_sig('${t.trip}')`), /permission denied/);
    // Eski, yalnız kimlik alan fonksiyonlar kaldırıldı.
    await assert.rejects(query(apiUrl, `SELECT * FROM trips.trip_share_card('${t.trip}'::uuid)`), /does not exist/);
    await assert.rejects(query(apiUrl, `SELECT * FROM trips.invite_share_card('${ok.id}'::uuid)`), /does not exist/);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${outsider}'`);
  } finally {
    await c.end();
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${t.trip}'`);
    if (place !== '') await query(migratorUrl, `UPDATE catalog.place SET status = 'archived', archived_at = now() WHERE id = '${place}'`);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${a}'`);
  }
});

/** Sahip rolle tek transaction: ertelenmiş kısıtlar commit anında denetlenir. */
async function ownerTx<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

test('masraf defteri (LED-01): paylar toplamı tutar, her sürümün kaydı; düzenleme ekleyene ve organizatöre; silme kesin; birleştirmede taşıma; en çok 500', async () => {
  await seed();
  const a = await newUser('led-a');
  const b = await newUser('led-b');
  const outsider = await newUser('led-c');
  const t = await ownerTrip(a, 'planning');
  const other = await ownerTrip(outsider, 'planning');
  const one = async (sqlText: string): Promise<string> => (await query<{ id: string }>(migratorUrl, sqlText))[0]?.id ?? '';
  const member = await one(
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${b}', 'Banu', 'member') RETURNING id`,
  );
  const guest = await one(
    `INSERT INTO trips.trip_member (id, trip_id, display_name, role) VALUES (uuidv7(), '${t.trip}', 'Mert', 'guest') RETURNING id`,
  );
  const expense = (payer: string, by: string, amount = 300, split = 'equal') =>
    `INSERT INTO ledger.expense (trip_id, payer_member_id, amount_kurus, description, category, spent_on, split_type, created_by_member_id)
     VALUES ('${t.trip}', '${payer}', ${amount}, 'Market', 'groceries', '2027-05-15', '${split}', '${by}') RETURNING id, version`;
  const share = (id: string, m: string, amount: number, weight: number | null = null) =>
    `INSERT INTO ledger.expense_share (expense_id, trip_id, member_id, weight, amount_kurus) VALUES ('${id}', '${t.trip}', '${m}', ${weight ?? 'NULL'}, ${amount})`;
  const paid = (id: string, m: string, amount: number) =>
    `INSERT INTO ledger.expense_payer (expense_id, trip_id, member_id, amount_kurus) VALUES ('${id}', '${t.trip}', '${m}', ${amount})`;
  const revision = (id: string, no: number, type: string, by: string) =>
    `INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id, before, after)
     VALUES ('${id}', '${t.trip}', ${no}, '${type}', '${by}',
             ${type === 'create' ? 'NULL' : "'{}'"}, ${type === 'delete' ? 'NULL' : "'{}'"})`;
  /** Tam ekleme: harcama, paylar ve kayıt aynı transaction'da. */
  const add = async (c: pg.Client, payer: string, by: string, shares: [string, number, number | null][], split = 'equal') => {
    const total = shares.reduce((n, [, v]) => n + v, 0);
    const id = (await c.query<{ id: string }>(expense(payer, by, total, split))).rows[0]?.id ?? '';
    for (const [m, v, w] of shares) await c.query(share(id, m, v, w));
    await c.query(paid(id, payer, total));
    await c.query(revision(id, 1, 'create', by));
    return id;
  };
  try {
    // §4.4: paylar toplamı tutara eşit değilse, pay yoksa ya da `weight` bölüşüm tipine uymazsa commit olmaz.
    await assert.rejects(
      ownerTx(async (c) => {
        const id = (await c.query<{ id: string }>(expense(t.member, t.member, 300))).rows[0]?.id ?? '';
        await c.query(share(id, t.member, 100));
        await c.query(share(id, member, 100));
        await c.query(revision(id, 1, 'create', t.member));
      }),
      violates('expense_shares_balanced_ck'),
    );
    await assert.rejects(
      ownerTx(async (c) => {
        const id = (await c.query<{ id: string }>(expense(t.member, t.member, 300))).rows[0]?.id ?? '';
        await c.query(revision(id, 1, 'create', t.member));
      }),
      violates('expense_shares_balanced_ck'),
    );
    await assert.rejects(ownerTx((c) => add(c, t.member, t.member, [[t.member, 300, null]], 'shares')), violates('expense_shares_balanced_ck'));
    await assert.rejects(ownerTx((c) => add(c, t.member, t.member, [[t.member, 300, 2]], 'exact')), violates('expense_shares_balanced_ck'));
    // AC5: kaydı olmayan ekleme commit olmaz; kayıt sürümle aynı numarayı taşır; ilk kayıt yalnız `create`.
    await assert.rejects(
      ownerTx(async (c) => {
        const id = (await c.query<{ id: string }>(expense(t.member, t.member, 300))).rows[0]?.id ?? '';
        await c.query(share(id, t.member, 300));
        await c.query(paid(id, t.member, 300));
      }),
      violates('expense_revision_required_ck'),
    );
    await assert.rejects(
      ownerTx(async (c) => {
        const id = (await c.query<{ id: string }>(expense(t.member, t.member, 300))).rows[0]?.id ?? '';
        await c.query(share(id, t.member, 300));
        await c.query(revision(id, 2, 'update', t.member));
      }),
      violates('expense_revision_version_ck'),
    );
    // Kısıtlar: tutar, açıklama, kategori, tarih, bölüşüm tipi; başka planın üyesi pay ya da ödeyen olamaz.
    for (const [sqlText, constraint] of [
      [expense(t.member, t.member, 0), 'expense_amount_ck'],
      [expense(t.member, t.member, 100000001), 'expense_amount_ck'],
      [expense(t.member, t.member).replace("'Market'", "''"), 'expense_description_ck'],
      [expense(t.member, t.member).replace("'Market'", "E'Mar\\nket'"), 'expense_description_ck'],
      [expense(t.member, t.member).replace("'groceries'", "'gift'"), 'expense_category_ck'],
      [expense(t.member, t.member).replace("'2027-05-15'", "'1999-12-31'"), 'expense_spent_on_ck'],
      [expense(t.member, t.member, 300, 'percent'), 'expense_split_type_ck'],
      [expense(other.member, t.member), 'expense_payer_fk'],
    ] as const) {
      await assert.rejects(ownerTx((c) => c.query(sqlText)), violates(constraint), constraint);
    }
    await assert.rejects(ownerTx((c) => add(c, t.member, t.member, [[other.member, 300, null]])), violates('expense_share_member_fk'));

    // Üye ekler ve okur; plana üye olmayan görmez; başkası adına ekleyemez; api değişiklik kaydını okuyamaz.
    const mine = await asTripUser(b, null, (c) => add(c, t.member, member, [[t.member, 150, null], [member, 150, null]]));
    await assert.rejects(asTripUser(b, null, (c) => add(c, member, t.member, [[member, 100, null]])), /row-level security/);
    assert.equal((await asTripUser(outsider, null, (c) => c.query(`SELECT id FROM ledger.expense WHERE id = '${mine}'`))).rowCount, 0);
    assert.equal((await asTripUser(outsider, null, (c) => c.query(`SELECT 1 FROM ledger.expense_share WHERE expense_id = '${mine}'`))).rowCount, 0);
    await assert.rejects(asTripUser(b, null, (c) => c.query('SELECT 1 FROM ledger.expense_revision')), /permission denied/);
    await assert.rejects(asTripUser(a, null, (c) => c.query(`DELETE FROM ledger.expense WHERE id = '${mine}'`)), /permission denied/);
    await assert.rejects(asTripUser(a, null, (c) => c.query(`UPDATE ledger.expense_share SET amount_kurus = 1 WHERE expense_id = '${mine}'`)), /permission denied/);
    await assert.rejects(
      asTripUser(a, null, (c) => c.query(`UPDATE ledger.expense SET created_by_member_id = '${t.member}', version = version + 1 WHERE id = '${mine}'`)),
      /permission denied/,
    );

    // Düzenleme: ekleyen ve organizatör; başka üye satırı kilitleyebilir ama yazamaz (hata, sessiz düşme yok).
    const byOrg = await asTripUser(a, null, (c) => add(c, t.member, t.member, [[t.member, 200, null]]));
    const edit = (id: string, by: string, version: number) => async (c: pg.Client) => {
      await c.query(`SELECT id FROM ledger.expense WHERE id = '${id}' FOR UPDATE`);
      await c.query(`UPDATE ledger.expense SET description = 'Yakıt', updated_by_member_id = '${by}', version = ${version} WHERE id = '${id}'`);
      await c.query(revision(id, version, 'update', by));
    };
    await assert.rejects(asTripUser(b, null, edit(byOrg, member, 2)), /row-level security/);
    await asTripUser(b, null, edit(mine, member, 2));
    await asTripUser(a, null, edit(mine, t.member, 3));
    // Pay değişimi: üye başkasının harcamasının payını silemez ya da ekleyemez.
    assert.equal((await asTripUser(b, null, (c) => c.query(`DELETE FROM ledger.expense_share WHERE expense_id = '${byOrg}'`))).rowCount, 0);
    await assert.rejects(asTripUser(b, null, (c) => c.query(share(byOrg, member, 0))), /row-level security/);

    // Sürüm birer; kimlik, para birimi ve ekleyen (birleştirme dışında) değişmez; silme kesin ve sunucu saatinde.
    await assert.rejects(ownerTx((c) => c.query(`UPDATE ledger.expense SET version = version + 2 WHERE id = '${mine}'`)), violates('expense_version_step_ck'));
    await assert.rejects(
      ownerTx((c) => c.query(`UPDATE ledger.expense SET created_by_member_id = '${t.member}', version = version + 1 WHERE id = '${mine}'`)),
      violates('expense_immutable_ck'),
    );
    await asTripUser(b, null, async (c) => {
      await c.query(`UPDATE ledger.expense SET deleted_at = '2000-01-01', deleted_by_member_id = '${member}', version = 4 WHERE id = '${mine}'`);
      await c.query(revision(mine, 4, 'delete', member));
    });
    const [gone] = await query<{ deleted_at: Date; version: number }>(migratorUrl, `SELECT deleted_at, version FROM ledger.expense WHERE id = '${mine}'`);
    assert.ok(gone && gone.deleted_at.getFullYear() > 2000 && gone.version === 4, 'silme zamanı sunucudan');
    await assert.rejects(
      ownerTx((c) => c.query(`UPDATE ledger.expense SET deleted_at = NULL, deleted_by_member_id = NULL, version = 5 WHERE id = '${mine}'`)),
      violates('expense_deleted_final_ck'),
    );
    const revisions = await query<{ revision_no: number; change_type: string }>(
      migratorUrl,
      `SELECT revision_no, change_type FROM ledger.expense_revision WHERE expense_id = '${mine}' ORDER BY revision_no`,
    );
    assert.deepEqual(revisions.map((r) => [r.revision_no, r.change_type]), [[1, 'create'], [2, 'update'], [3, 'update'], [4, 'delete']]);

    // Birleştirme (PRD §6.5): misafirin ödediği ve payı olan harcama hedefe geçer; ikisi aynı bölüşümdeyse paylar toplanır.
    const both = await ownerTx((c) => add(c, guest, guest, [[guest, 101, 1], [t.member, 200, 2]], 'shares'));
    const solo = await ownerTx((c) => add(c, t.member, t.member, [[guest, 50, null], [member, 50, null]]));
    await query(migratorUrl, `SELECT trips.apply_member_merge('${t.trip}', '${guest}', '${t.member}', NULL)`);
    const shares = async (id: string) =>
      (await query<{ member_id: string; weight: number | null; amount_kurus: string }>(
        migratorUrl,
        `SELECT member_id, weight, amount_kurus::text FROM ledger.expense_share WHERE expense_id = '${id}' ORDER BY member_id`,
      )).map((r) => [r.member_id, r.weight, Number(r.amount_kurus)]);
    assert.deepEqual(await shares(both), [[t.member, 3, 301]]);
    assert.deepEqual(await shares(solo), [[t.member, null, 50], [member, null, 50]].sort((x, y) => String(x[0]) < String(y[0]) ? -1 : 1));
    const [moved] = await query<{ payer_member_id: string; created_by_member_id: string; version: number }>(
      migratorUrl,
      `SELECT payer_member_id, created_by_member_id, version FROM ledger.expense WHERE id = '${both}'`,
    );
    assert.deepEqual(moved, { payer_member_id: t.member, created_by_member_id: t.member, version: 2 });
    assert.deepEqual(
      (await query<{ change_type: string; changed_by_member_id: string }>(
        migratorUrl,
        `SELECT change_type, changed_by_member_id FROM ledger.expense_revision WHERE expense_id = '${both}' AND revision_no = 2`,
      ))[0],
      { change_type: 'merge', changed_by_member_id: t.member },
    );

    // Plan başına en çok 500 etkin harcama (RES-01); silinen sayılmaz.
    const active = Number((await query<{ n: string }>(migratorUrl, `SELECT count(*)::text AS n FROM ledger.expense WHERE trip_id = '${t.trip}' AND deleted_at IS NULL`))[0]?.n);
    await ownerTx(async (c) => {
      const ids = await c.query<{ id: string }>(
        `INSERT INTO ledger.expense (trip_id, payer_member_id, amount_kurus, description, category, spent_on, split_type, created_by_member_id)
         SELECT '${t.trip}', '${t.member}', 100, 'Toplu', 'other', '2027-05-15', 'equal', '${t.member}' FROM generate_series(1, ${500 - active}) RETURNING id`,
      );
      const list = ids.rows.map((r) => `'${r.id}'`).join(',');
      for (const table of ['expense_share', 'expense_payer']) {
        await c.query(`INSERT INTO ledger.${table} (expense_id, trip_id, member_id, amount_kurus) SELECT id, trip_id, '${t.member}', 100 FROM ledger.expense WHERE id IN (${list})`);
      }
      await c.query(
        `INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id, after)
         SELECT id, trip_id, 1, 'create', '${t.member}', '{}' FROM ledger.expense WHERE id IN (${list})`,
      );
    });
    await assert.rejects(ownerTx((c) => add(c, t.member, t.member, [[t.member, 100, null]])), violates('expense_limit_ck'));
  } finally {
    await query(migratorUrl, `DELETE FROM ledger.expense WHERE trip_id IN ('${t.trip}', '${other.trip}')`);
  }
});

test('transfer (LED-03): borçlu açar; onay ve itiraz alacaklıda, geri alma ve yeniden işaretleme borçluda; son durumlar; birleştirmede iptal, geçersizleştirme ve taşıma', async () => {
  await seed();
  const a = await newUser('xfer-a');
  const b = await newUser('xfer-b');
  const outsider = await newUser('xfer-c');
  const t = await ownerTrip(a, 'planning');
  const one = async (sqlText: string): Promise<string> => (await query<{ id: string }>(migratorUrl, sqlText))[0]?.id ?? '';
  const member = await one(
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${b}', 'Banu', 'member') RETURNING id`,
  );
  const guest = await one(`INSERT INTO trips.trip_member (id, trip_id, display_name, role) VALUES (uuidv7(), '${t.trip}', 'Mert', 'guest') RETURNING id`);
  const open = (from: string, to: string, amount = 500, by = from) =>
    `INSERT INTO ledger.transfer (trip_id, from_member_id, to_member_id, amount_kurus, created_by_member_id)
     VALUES ('${t.trip}', '${from}', '${to}', ${amount}, '${by}') RETURNING id`;
  const as = <T extends pg.QueryResultRow>(user: string, sqlText: string) => asTripUser(user, null, (c) => c.query<T>(sqlText));
  const asGuest = <T extends pg.QueryResultRow>(sqlText: string) => asTripActor('guest', guest, (c) => c.query<T>(sqlText));
  const move = (id: string, set: string) => `UPDATE ledger.transfer SET ${set}, version = version + 1 WHERE id = '${id}'`;
  const row = async (id: string) =>
    (await query<{ status: string; mark_count: number; version: number; confirmed_at: Date | null; disputed_at: Date | null; from_member_id: string; to_member_id: string; cancel_reason: string | null; voided_at: Date | null }>(
      migratorUrl,
      `SELECT status, mark_count, version, confirmed_at, disputed_at, from_member_id, to_member_id, cancel_reason, voided_at FROM ledger.transfer WHERE id = '${id}'`,
    ))[0];
  try {
    // Kısıtlar: tutar, taraflar ayrı, açan borçlu; yalnız `marked_sent` ile başlar.
    for (const [sqlText, constraint] of [
      [open(member, t.member, 0), 'transfer_amount_ck'],
      [open(member, member), 'transfer_parties_ck'],
      [open(member, t.member, 500, t.member), 'transfer_creator_ck'],
      [open(member, t.member).replace('created_by_member_id)', 'created_by_member_id, status)').replace(`'${member}') RETURNING`, `'${member}', 'confirmed') RETURNING`), 'transfer_insert_ck'],
    ] as const) {
      await assert.rejects(query(migratorUrl, sqlText), violates(constraint), constraint);
    }
    // RLS: borçlu yalnız kendi adına açar; plan dışı kişi görmez ve yazamaz.
    await assert.rejects(as(b, open(t.member, member)), /row-level security/);
    const x = (await as<{ id: string }>(b, open(member, t.member))).rows[0]?.id ?? '';
    assert.equal((await as(outsider, `SELECT id FROM ledger.transfer WHERE id = '${x}'`)).rowCount, 0);
    assert.equal((await as(outsider, move(x, "status = 'disputed'"))).rowCount, 0);

    // Geçişler: borçlu onaylayamaz; alacaklı itiraz eder; itirazdan onaya geçiş yok; borçlu yeniden işaretler; alacaklı onaylar.
    await assert.rejects(as(b, move(x, `status = 'confirmed', confirmed_by_member_id = '${t.member}'`)), violates('transfer_party_ck'));
    await as(a, move(x, "status = 'disputed'"));
    assert.ok((await row(x))?.disputed_at);
    await assert.rejects(as(a, move(x, `status = 'confirmed', confirmed_by_member_id = '${t.member}'`)), violates('transfer_transition_ck'));
    await assert.rejects(as(a, move(x, "status = 'marked_sent'")), violates('transfer_party_ck'));
    await as(b, move(x, "status = 'marked_sent'"));
    assert.equal((await row(x))?.mark_count, 2);
    await assert.rejects(as(a, `UPDATE ledger.transfer SET status = 'disputed', version = version + 2 WHERE id = '${x}'`), violates('transfer_version_step_ck'));
    await assert.rejects(as(a, move(x, `status = 'confirmed', confirmed_by_member_id = '${member}'`)), violates('transfer_confirmer_ck'));
    await as(a, move(x, `status = 'confirmed', confirmed_by_member_id = '${t.member}'`));
    const confirmed = await row(x);
    assert.ok(confirmed?.confirmed_at && confirmed.status === 'confirmed');
    // Onaylı ve iptal edilmiş transfer son durumdur; tutar değişmez.
    await assert.rejects(as(b, move(x, `status = 'cancelled', cancel_reason = 'debtor_withdrew', cancelled_by_member_id = '${member}'`)), violates('transfer_transition_ck'));
    await assert.rejects(query(migratorUrl, move(x, 'amount_kurus = 1')), violates('transfer_immutable_ck'));
    const y = (await as<{ id: string }>(b, open(member, t.member, 700))).rows[0]?.id ?? '';
    await assert.rejects(as(a, move(y, `status = 'cancelled', cancel_reason = 'debtor_withdrew', cancelled_by_member_id = '${member}'`)), violates('transfer_party_ck'));
    await as(b, move(y, `status = 'cancelled', cancel_reason = 'debtor_withdrew', cancelled_by_member_id = '${member}'`));
    await assert.rejects(as(b, move(y, "note = 'Geri'")), violates('transfer_final_ck'));
    await assert.rejects(as(b, 'DELETE FROM ledger.transfer'), /permission denied/);
    await assert.rejects(as(b, move(y, "voided_at = now(), void_reason = 'member_merged'")), /permission denied/);

    // Yeniden işaretleme en çok 20 kez (kötüye kullanım sınırı).
    const z = (await as<{ id: string }>(b, open(member, t.member, 100))).rows[0]?.id ?? '';
    for (let i = 1; i < 20; i++) {
      await as(a, move(z, "status = 'disputed'"));
      await as(b, move(z, "status = 'marked_sent'"));
    }
    assert.equal((await row(z))?.mark_count, 20);
    await as(a, move(z, "status = 'disputed'"));
    await assert.rejects(as(b, move(z, "status = 'marked_sent'")), violates('transfer_mark_count_ck'));

    // Birleştirme (§10.4 adım 5): misafir ile hedef arasındaki açık transfer iptal, onaylı olan geçersiz; diğeri hedefe geçer.
    const openPair = (await asGuest<{ id: string }>(open(guest, t.member, 300))).rows[0]?.id ?? '';
    const donePair = (await as<{ id: string }>(a, open(t.member, guest, 400))).rows[0]?.id ?? '';
    await asGuest(move(donePair, `status = 'confirmed', confirmed_by_member_id = '${guest}'`));
    const third = (await asGuest<{ id: string }>(open(guest, member, 250))).rows[0]?.id ?? '';
    await query(migratorUrl, `SELECT trips.apply_member_merge('${t.trip}', '${guest}', '${t.member}', NULL)`);
    const [p, d, m] = [await row(openPair), await row(donePair), await row(third)];
    assert.deepEqual([p?.status, p?.cancel_reason, p?.from_member_id], ['cancelled', 'member_merged', guest]);
    assert.deepEqual([d?.status, d?.voided_at !== null, d?.to_member_id], ['confirmed', true, guest]);
    assert.deepEqual([m?.status, m?.from_member_id, m?.to_member_id, m?.version], ['marked_sent', t.member, member, 2]);
    const [creator] = await query<{ created_by_member_id: string }>(migratorUrl, `SELECT created_by_member_id FROM ledger.transfer WHERE id = '${third}'`);
    assert.equal(creator?.created_by_member_id, t.member);
  } finally {
    await query(migratorUrl, `DELETE FROM ledger.transfer WHERE trip_id = '${t.trip}'`);
  }
});

test('IBAN (LED-04): yalnız sahibi yazar ve siler; okuma kendisi ve aynı plandaki üyeler; şifreli metin boyu; bayrak kapalı başlar; oturumun doğrulama anı', async () => {
  const a = await newUser('iban-a');
  const b = await newUser('iban-b');
  const outsider = await newUser('iban-c');
  const t = await ownerTrip(a, 'planning');
  const [mm] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${b}', 'Banu', 'member') RETURNING id`,
  );
  const [g] = await query<{ id: string }>(migratorUrl, `INSERT INTO trips.trip_member (id, trip_id, display_name, role) VALUES (uuidv7(), '${t.trip}', 'Mert', 'guest') RETURNING id`);
  const row = (user: string, extra = '') =>
    `INSERT INTO ledger.payout_info (user_id, iban_ciphertext, wrapped_dek, kek_key_id, key_version, iban_last4${extra ? ', version' : ''})
     VALUES ('${user}', decode(repeat('ab', 54), 'hex'), decode(repeat('cd', 60), 'hex'), 'app-hkdf', 1, '1326'${extra})`;
  const as = <T extends pg.QueryResultRow>(user: string, sqlText: string) => asTripUser(user, null, (c) => c.query<T>(sqlText));
  try {
    // Bayrak kapalı başlar (S-04).
    assert.deepEqual(await query(migratorUrl, "SELECT enabled FROM platform.feature_flag WHERE key = 'ledger.payout_info.enabled'"), [{ enabled: false }]);
    // Kısıtlar: şifreli metin ve sarılmış anahtar boyu, son 4 hane biçimi, ilk sürüm.
    for (const [sqlText, constraint] of [
      [row(a).replace("repeat('ab', 54)", "repeat('ab', 26)"), 'payout_info_ciphertext_ck'],
      [row(a).replace("repeat('cd', 60)", "repeat('cd', 32)"), 'payout_info_dek_ck'],
      [row(a).replace("'1326'", "'13 6'"), 'payout_info_last4_ck'],
      [row(a, ', 2'), 'payout_info_insert_ck'],
    ] as const) {
      await assert.rejects(query(migratorUrl, sqlText), violates(constraint), constraint);
    }
    // Yalnız sahibi ekler; başkası adına ekleme yok.
    await assert.rejects(as(b, row(a)), /row-level security/);
    await as(a, row(a));
    await as(b, row(b));
    await as(outsider, row(outsider));
    // Okuma: kendisi ve aynı plandaki etkin üyeler (misafir dahil); plan dışı görmez.
    const seen = async (kind: 'user' | 'guest', id: string) =>
      (await asTripActor(kind, id, (c) => c.query<{ user_id: string }>('SELECT user_id FROM ledger.payout_info ORDER BY user_id'))).rows.map((r) => r.user_id);
    assert.deepEqual(await seen('user', b), [a, b].sort());
    assert.deepEqual(await seen('guest', g?.id ?? ''), [a, b].sort());
    assert.deepEqual(await seen('user', outsider), [outsider]);
    // Yazma ve silme yalnız sahibine; sürüm birer; sahip değişmez.
    assert.equal((await as(b, `UPDATE ledger.payout_info SET iban_last4 = '0000', version = version + 1 WHERE user_id = '${a}'`)).rowCount, 0);
    assert.equal((await as(b, `DELETE FROM ledger.payout_info WHERE user_id = '${a}'`)).rowCount, 0);
    await assert.rejects(as(a, `UPDATE ledger.payout_info SET iban_last4 = '0000', version = version + 2 WHERE user_id = '${a}'`), violates('payout_info_version_step_ck'));
    await as(a, `UPDATE ledger.payout_info SET iban_last4 = '0000', version = version + 1 WHERE user_id = '${a}'`);
    await assert.rejects(as(a, `UPDATE ledger.payout_info SET user_id = '${b}', version = version + 1 WHERE user_id = '${a}'`), /permission denied/);
    assert.equal((await as(a, `DELETE FROM ledger.payout_info WHERE user_id = '${a}'`)).rowCount, 1);
    // Üye plandan çıkınca IBAN'ı diğer üyelere görünmez.
    await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'removed', version = version + 1 WHERE id = '${mm?.id}'`);
    assert.deepEqual(await seen('guest', g?.id ?? ''), []);

    // Oturumun doğrulama anı açılış anından sonra olamaz (yalnız geriye, döndürmede taşınır).
    await assert.rejects(
      query(
        migratorUrl,
        `INSERT INTO identity.session (token_hash, kind, user_id, idle_expires_at, absolute_expires_at, authenticated_at)
         VALUES (sha256(gen_random_uuid()::text::bytea), 'user', '${a}', now() + interval '7 days', now() + interval '30 days', now() + interval '2 hours')`,
      ),
      violates('session_authenticated_ck'),
    );
  } finally {
    await query(migratorUrl, `DELETE FROM ledger.payout_info WHERE user_id IN ('${a}', '${b}', '${outsider}')`);
  }
});

test('defter CSV bağlantısı (LED-05): yalnız organizatör ekler; tablo okunmaz; tek tüketim, 15 dakika; organizatörlüğü düşen boş döner; plan başına 10', async () => {
  const a = await newUser('lexp-a');
  const b = await newUser('lexp-b');
  const c = await newUser('lexp-c');
  const t = await ownerTrip(a, 'planning');
  const insertMember = async (user: string, role: string) =>
    (await query<{ id: string }>(
      migratorUrl,
      `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${user}', 'Üye', '${role}') RETURNING id`,
    ))[0]?.id ?? '';
  const co = await insertMember(b, 'co_organizer');
  const plain = await insertMember(c, 'member');
  const run = Date.now();
  const h = (label: string) => `sha256('lexp.${label}.${run}'::bytea)`;
  const add = (by: string, label: string, trip = t.trip) =>
    `INSERT INTO ledger.ledger_export (trip_id, requested_by_member_id, token_hash) VALUES ('${trip}', '${by}', ${h(label)})`;
  const consume = async (label: string) =>
    (await asTripActor(null, null, (cl) => cl.query<{ trip_id: string; member_id: string; user_id: string }>(`SELECT * FROM ledger.consume_ledger_export(${h(label)})`))).rows;
  const as = <T extends pg.QueryResultRow>(user: string, sqlText: string) => asTripUser(user, null, (cl) => cl.query<T>(sqlText));
  try {
    // Yalnız organizatörler kendi adına ekler; üye ekleyemez, başkası adına eklenemez; api tabloyu okuyamaz.
    await assert.rejects(as(c, add(plain, 'member')), /row-level security/);
    await assert.rejects(as(a, add(co, 'other')), /row-level security/);
    await as(a, add(t.member, 'one'));
    await assert.rejects(as(a, 'SELECT token_hash FROM ledger.ledger_export'), /permission denied/);
    // Tek tüketim: ilk çağrı planı ve isteyeni döner, ikincisi boş; olmayan token boş.
    assert.deepEqual(await consume('one'), [{ trip_id: t.trip, member_id: t.member, user_id: a }]);
    assert.deepEqual(await consume('one'), []);
    assert.deepEqual(await consume('none'), []);
    // Süre 15 dakika, veritabanı saatiyle; uzatılamaz; süresi geçen boş döner.
    await as(a, add(t.member, 'two'));
    const [row] = await query<{ mins: number }>(migratorUrl, `SELECT (extract(epoch FROM expires_at - created_at) / 60)::int AS mins FROM ledger.ledger_export WHERE token_hash = ${h('two')}`);
    assert.equal(row?.mins, 15);
    await assert.rejects(query(migratorUrl, `UPDATE ledger.ledger_export SET expires_at = expires_at + interval '1 hour' WHERE token_hash = ${h('two')}`), violates('ledger_export_immutable_ck'));
    await query(migratorUrl, 'ALTER TABLE ledger.ledger_export DISABLE TRIGGER ledger_export_guard');
    try {
      await query(migratorUrl, `UPDATE ledger.ledger_export SET created_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' WHERE token_hash = ${h('two')}`);
    } finally {
      await query(migratorUrl, 'ALTER TABLE ledger.ledger_export ENABLE TRIGGER ledger_export_guard');
    }
    assert.deepEqual(await consume('two'), []);
    // Ortak organizatör ister, sonra rolü düşer: bağlantı tüketilir ama boş döner.
    await as(b, add(co, 'three'));
    await query(migratorUrl, `UPDATE trips.trip_member SET role = 'member', version = version + 1 WHERE id = '${co}'`);
    assert.deepEqual(await consume('three'), []);
    const [used] = await query<{ consumed: boolean }>(migratorUrl, `SELECT consumed_at IS NOT NULL AS consumed FROM ledger.ledger_export WHERE token_hash = ${h('three')}`);
    assert.equal(used?.consumed, true);
    // Plan başına en çok 10 geçerli bağlantı.
    for (let i = 0; i < 10; i++) await as(a, add(t.member, `lim${i}`));
    await assert.rejects(as(a, add(t.member, 'lim-x')), violates('ledger_export_limit_ck'));
  } finally {
    await query(migratorUrl, `DELETE FROM ledger.ledger_export WHERE trip_id = '${t.trip}'`);
  }
});

test('bildirim (NOT-01): alıcı yalnız kendininkini görür ve bir kez okundu işaretler; worker yalnız ekler; alıcı fonksiyonları etkin üyeleri ve işlemi yapanı ayırır', async () => {
  const a = await newUser('note-a');
  const b = await newUser('note-b');
  const outsider = await newUser('note-c');
  const t = await ownerTrip(a, 'planning');
  const one = async (sqlText: string): Promise<string> => (await query<{ id: string }>(migratorUrl, sqlText))[0]?.id ?? '';
  const member = await one(`INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${b}', 'Banu', 'member') RETURNING id`);
  const guest = await one(`INSERT INTO trips.trip_member (id, trip_id, display_name, role) VALUES (uuidv7(), '${t.trip}', 'Mert', 'guest') RETURNING id`);
  const run = Date.now();
  const note = (to: string, key: string, col = 'recipient_user_id') =>
    `INSERT INTO notifications.notification (${col}, type, trip_id, title, body, dedupe_key)
     VALUES ('${to}', 'expense_added', '${t.trip}', 'Plan', 'Banu harcama ekledi.', 'n.${run}.${key}')`;
  try {
    // Kısıtlar: tek alıcı, bilinen tür, tek satır metin, okunmamış başlar; aynı anahtar ikinci kez eklenmez.
    for (const [sqlText, constraint] of [
      [note(a, 'x').replace("'expense_added'", "'gift'"), 'notification_type_ck'],
      [note(a, 'x').replace("'Banu harcama ekledi.'", "E'iki\\nsatır'"), 'notification_body_ck'],
      [`INSERT INTO notifications.notification (recipient_user_id, recipient_member_id, type, title, body, dedupe_key) VALUES ('${a}', '${member}', 'poll_opened', 'P', 'B', 'n.${run}.both')`, 'notification_recipient_ck'],
      [`INSERT INTO notifications.notification (recipient_user_id, type, title, body, dedupe_key, read_at) VALUES ('${a}', 'poll_opened', 'P', 'B', 'n.${run}.read', now())`, 'notification_insert_ck'],
    ] as const) {
      await assert.rejects(query(migratorUrl, sqlText), violates(constraint), constraint);
    }
    // worker ekler, okuyamaz; api ekleyemez.
    await query(workerUrl, note(a, 'a1'));
    await query(workerUrl, note(b, 'b1'));
    await query(workerUrl, note(guest, 'g1', 'recipient_member_id'));
    await assert.rejects(query(workerUrl, note(a, 'a1')), /notification_dedupe_uq|duplicate key/);
    assert.equal((await query(workerUrl, `${note(a, 'a1')} ON CONFLICT DO NOTHING`)).length, 0);
    // worker yalnız özet için gereken sütunları okur (NOT-02); tekil anahtar ve konu okunmaz.
    await assert.rejects(query(workerUrl, 'SELECT dedupe_key FROM notifications.notification'), /permission denied/);
    await assert.rejects(asTripUser(a, null, (c) => c.query(note(a, 'api'))), /permission denied/);
    // Okuma: kullanıcı ve misafir yalnız kendininkini; plan dışı hiçbirini.
    const seen = async (kind: 'user' | 'guest', id: string) =>
      (await asTripActor(kind, id, (c) => c.query<{ dedupe_key: string }>('SELECT dedupe_key FROM notifications.notification ORDER BY dedupe_key'))).rows.map((r) => r.dedupe_key);
    assert.deepEqual(await seen('user', a), [`n.${run}.a1`]);
    assert.deepEqual(await seen('guest', guest), [`n.${run}.g1`]);
    assert.deepEqual(await seen('user', outsider), []);
    // Okundu: yalnız kendisi, bir kez, sunucu saatiyle; başka alan değişmez; başkasınınki sessizce etkilenmez.
    assert.equal((await asTripActor('user', b, (c) => c.query(`UPDATE notifications.notification SET read_at = now() WHERE dedupe_key = 'n.${run}.a1'`))).rowCount, 0);
    await asTripActor('user', a, (c) => c.query(`UPDATE notifications.notification SET read_at = '2000-01-01' WHERE dedupe_key = 'n.${run}.a1'`));
    const [mark] = await query<{ read_at: Date }>(migratorUrl, `SELECT read_at FROM notifications.notification WHERE dedupe_key = 'n.${run}.a1'`);
    assert.ok(mark && mark.read_at.getFullYear() > 2000);
    await assert.rejects(asTripActor('user', a, (c) => c.query(`UPDATE notifications.notification SET read_at = now() WHERE dedupe_key = 'n.${run}.a1'`)), violates('notification_immutable_ck'));
    await assert.rejects(asTripActor('user', a, (c) => c.query(`UPDATE notifications.notification SET body = 'x' WHERE dedupe_key = 'n.${run}.a1'`)), /permission denied/);

    // Alıcı fonksiyonları: api çağıramaz; worker çağırır. Kapsam: tüm etkin üyeler ya da organizatörler.
    await assert.rejects(query(apiUrl, `SELECT * FROM trips.notice_audience('${t.trip}', 'all')`), /permission denied/);
    const audience = async (scope: string) =>
      (await query<{ member_id: string }>(workerUrl, `SELECT member_id FROM trips.notice_audience('${t.trip}', '${scope}')`)).map((r) => r.member_id).sort();
    assert.deepEqual(await audience('all'), [t.member, member, guest].sort());
    assert.deepEqual(await audience('managers'), [t.member]);
    await assert.rejects(query(workerUrl, `SELECT * FROM trips.notice_audience('${t.trip}', 'everyone')`), /unknown audience scope/);
    assert.deepEqual(await query(workerUrl, `SELECT display_name FROM trips.notice_member('${member}')`), [{ display_name: 'Banu' }]);

    // Harcama: bölüşüme dahil etkin üyeler, işlemi yapan hariç; transfer: alacaklı ya da borçlu; birleştirme iptali sessiz.
    const exp = await ownerTx(async (c) => {
      const id = (await c.query<{ id: string }>(
        `INSERT INTO ledger.expense (trip_id, payer_member_id, amount_kurus, description, category, spent_on, split_type, created_by_member_id)
         VALUES ('${t.trip}', '${member}', 300, 'Odun', 'other', '2027-05-15', 'equal', '${member}') RETURNING id`,
      )).rows[0]?.id ?? '';
      for (const m of [t.member, member, guest]) await c.query(`INSERT INTO ledger.expense_share (expense_id, trip_id, member_id, amount_kurus) VALUES ('${id}', '${t.trip}', '${m}', 100)`);
      await c.query(`INSERT INTO ledger.expense_payer (expense_id, trip_id, member_id, amount_kurus) VALUES ('${id}', '${t.trip}', '${member}', 300)`);
      await c.query(`INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id, after) VALUES ('${id}', '${t.trip}', 1, 'create', '${member}', '{}')`);
      return id;
    });
    const expense = await query<{ member_id: string; actor_name: string; amount_kurus: string }>(workerUrl, `SELECT member_id, actor_name, amount_kurus::text FROM ledger.notice_expense('${exp}', 'added')`);
    assert.deepEqual(expense.map((r) => r.member_id).sort(), [t.member, guest].sort());
    assert.ok(expense.every((r) => r.actor_name === 'Banu' && r.amount_kurus === '300'));
    const xfer = await one(
      `INSERT INTO ledger.transfer (trip_id, from_member_id, to_member_id, amount_kurus, created_by_member_id) VALUES ('${t.trip}', '${member}', '${t.member}', 100, '${member}') RETURNING id`,
    );
    const to = async (kind: string) => (await query<{ member_id: string; actor_name: string }>(workerUrl, `SELECT member_id, actor_name FROM ledger.notice_transfer('${xfer}', '${kind}')`));
    assert.deepEqual((await to('marked_sent')).map((r) => [r.member_id, r.actor_name]), [[t.member, 'Banu']]);
    assert.deepEqual((await to('confirmed')).map((r) => [r.member_id, r.actor_name]), [[member, 'Org']]);
    assert.deepEqual(await to('cancelled'), [], 'iptal edilmemiş transferde geri alma bildirimi yok');
    // Plandan çıkan üye alıcı olmaz.
    await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'removed', version = version + 1 WHERE id = '${guest}'`);
    assert.deepEqual(await audience('all'), [t.member, member].sort());
    assert.deepEqual((await query<{ member_id: string }>(workerUrl, `SELECT member_id FROM ledger.notice_expense('${exp}', 'added')`)).map((r) => r.member_id), [t.member]);
  } finally {
    await query(migratorUrl, `DELETE FROM ledger.transfer WHERE trip_id = '${t.trip}'`);
    await query(migratorUrl, `DELETE FROM ledger.expense WHERE trip_id = '${t.trip}'`);
    await query(migratorUrl, `DELETE FROM notifications.notification WHERE dedupe_key LIKE 'n.${run}.%'`);
  }
});

test('bildirim e-postası (NOT-02): alıcının yalnız doğrulanmış adresi; askıdaki hesap ve ayrılan misafir yok; worker gizli yük yazamaz', async () => {
  const a = await newUser('mail-a');
  const b = await newUser('mail-b');
  const t = await ownerTrip(a, 'planning');
  const one = async (sqlText: string): Promise<string> => (await query<{ id: string }>(migratorUrl, sqlText))[0]?.id ?? '';
  const verified = await one(
    `INSERT INTO trips.trip_member (id, trip_id, display_name, role, guest_email_normalized, guest_email_verified_at) VALUES (uuidv7(), '${t.trip}', 'Mert', 'guest', 'mert.${Date.now()}@example.test', now()) RETURNING id`,
  );
  const unverified = await one(
    `INSERT INTO trips.trip_member (id, trip_id, display_name, role, guest_email_normalized) VALUES (uuidv7(), '${t.trip}', 'Can', 'guest', 'can.${Date.now()}@example.test') RETURNING id`,
  );
  const email = async (user: string | null, member: string | null) =>
    (await query<{ e: string | null }>(workerUrl, `SELECT notifications.notice_recipient_email(${user ? `'${user}'` : 'NULL'}, ${member ? `'${member}'` : 'NULL'}) AS e`))[0]?.e ?? null;
  // Kayıtlı kullanıcı: yalnız doğrulanmış ve etkin hesap.
  assert.equal(await email(a, null), null, 'doğrulanmamış');
  await query(migratorUrl, `UPDATE identity.app_user SET email_verified_at = now() WHERE id IN ('${a}', '${b}')`);
  assert.match((await email(a, null)) ?? '', /^cikis\.mail-a\./);
  await query(migratorUrl, `UPDATE identity.app_user SET status = 'suspended' WHERE id = '${b}'`);
  assert.equal(await email(b, null), null, 'askıda');
  // Misafir: yalnız doğrulanmış adres ve plandan ayrılmamışsa.
  assert.match((await email(null, verified)) ?? '', /^mert\./);
  assert.equal(await email(null, unverified), null);
  await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'removed', version = version + 1 WHERE id = '${verified}'`);
  assert.equal(await email(null, verified), null, 'ayrılan misafir');
  // api fonksiyonu çağıramaz; worker işlem iletisi ekler, gizli yükü yalnız sarılmış anahtarıyla birlikte (0079 davet kodu).
  await assert.rejects(query(apiUrl, `SELECT notifications.notice_recipient_email('${a}', NULL)`), /permission denied/);
  const row = (extra = '') =>
    // Plan iletisi kapsamıyla yazılır (0051: kapsamsız plan iletisi CHECK ile reddedilir).
    `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, payload, dedupe_key, scope_trip_ids, scope_user_id${extra ? ', secret_payload_ciphertext' : ''})
     VALUES (uuidv7(), 'transactional', 'x@example.test', decode(repeat('ab', 32), 'hex'), 'trip_notice', '1', '{}', 'mail.${Date.now()}.${extra ? 's' : 'p'}', ARRAY['${t.trip}']::uuid[], '${a}'${extra})`;
  await query(workerUrl, row());
  await assert.rejects(query(workerUrl, row(", '\\x01'")), /email_outbox_secret_ck/);
  await query(migratorUrl, `DELETE FROM notifications.email_outbox WHERE dedupe_key LIKE 'mail.%'`);
});

test('zamanlanmış bildirimler (NOT-J): son 24 saat bir kez ve oy vermemişlere; tamamlanma ve arşiv sistem geçişiyle; tarih adayları geçti; hava eşiği ve tek kayıt', async () => {
  const a = await newUser('sched-a');
  const b = await newUser('sched-b');
  const one = async (sqlText: string): Promise<string> => (await query<{ id: string }>(migratorUrl, sqlText))[0]?.id ?? '';
  const day = (n: number): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() + n * 86_400_000));
  await seed();
  const trips: string[] = [];
  const trip = async (status = 'planning') => {
    const t = await ownerTrip(a, status);
    trips.push(t.trip);
    return t;
  };
  try {
    // api hiçbirini çağıramaz; kayıt tablosunu kimse okuyamaz.
    for (const fn of ['trips.due_poll_reminders(1)', 'trips.complete_due_trips(1)', 'trips.archive_due_trips(1)', 'trips.due_dates_passed(1)', 'trips.weather_watch(50, 70)']) {
      await assert.rejects(query(apiUrl, `SELECT * FROM ${fn}`), /permission denied/, fn);
    }
    await assert.rejects(query(workerUrl, 'SELECT * FROM trips.scheduled_notice'), /permission denied/);

    // Oylamanın son 24 saati: bir kez; en az 36 saat açık kalan oylama; alıcılar o anda oy vermemiş etkin üyeler.
    const t = await trip();
    const mate = await one(
      `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES (uuidv7(), '${t.trip}', '${b}', 'Deniz', 'member', 'going') RETURNING id`,
    );
    const poll = await one(
      `INSERT INTO trips.poll (id, trip_id, type, created_by_member_id, created_at, closes_at)
       VALUES (uuidv7(), '${t.trip}', 'date', '${t.member}', now() - interval '3 days', now() + interval '20 hours') RETURNING id`,
    );
    const opt = await one(
      `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id) VALUES ('${poll}', '${t.trip}', 'date', '2027-05-15', '2027-05-16', '${t.member}') RETURNING id`,
    );
    await query(migratorUrl, `INSERT INTO trips.vote (option_id, member_id, poll_id, trip_id, poll_type, date_value) VALUES ('${opt}', '${mate}', '${poll}', '${t.trip}', 'date', 'yes')`);
    const short = await trip();
    const shortPoll = await one(
      `INSERT INTO trips.poll (id, trip_id, type, created_by_member_id, closes_at) VALUES (uuidv7(), '${short.trip}', 'date', '${short.member}', now() + interval '20 hours') RETURNING id`,
    );
    const due = async () => (await query<{ poll_id: string; trip_id: string; poll_type: string }>(workerUrl, 'SELECT * FROM trips.due_poll_reminders(1000)'));
    const first = await due();
    assert.deepEqual(first.find((r) => r.poll_id === poll), { poll_id: poll, trip_id: t.trip, poll_type: 'date' });
    assert.ok(!first.some((r) => r.poll_id === shortPoll), 'açılışı yeni oylama hatırlatılmaz');
    assert.ok(!(await due()).some((r) => r.poll_id === poll), 'bir kez');
    const nonvoters = async (p: string) => (await query<{ member_id: string }>(workerUrl, `SELECT member_id FROM trips.notice_poll_nonvoters('${p}')`)).map((r) => r.member_id);
    assert.deepEqual(await nonvoters(poll), [t.member]);
    await query(migratorUrl, `UPDATE trips.poll SET status = 'closed', closed_at = now(), closed_by = 'system' WHERE id = '${poll}'`);
    assert.deepEqual(await nonvoters(poll), [], 'kapanan oylamada alıcı yok');

    // decided → completed: bitiş gününün 23:59'u + 24 saat; bugün biten plan henüz değil. Sistem geçişi kaydı.
    const lock = async (start: string, end: string) => {
      const c = await trip();
      const o = await decisionOptions(c.trip, c.member, start, end);
      const d = await one(`INSERT INTO trips.trip_decision ${DECISION_COLUMNS} VALUES ${decisionValues(c.trip, c.member, o, 1, start, end)} RETURNING id`);
      await query(migratorUrl, `UPDATE trips.trip SET status = 'decided', current_decision_id = '${d}' WHERE id = '${c.trip}'`);
      return { ...c, decision: d };
    };
    const old = await lock(day(-3), day(-2));
    const fresh = await lock(day(-1), day(0));
    const completed = await query<{ trip_id: string; decision_id: string }>(workerUrl, 'SELECT * FROM trips.complete_due_trips(1000)');
    assert.deepEqual(completed.find((r) => r.trip_id === old.trip), { trip_id: old.trip, decision_id: old.decision });
    assert.ok(!completed.some((r) => r.trip_id === fresh.trip));
    assert.ok(!(await query<{ trip_id: string }>(workerUrl, 'SELECT * FROM trips.complete_due_trips(1000)')).some((r) => r.trip_id === old.trip));
    const states = async (id: string) =>
      query<{ status: string; stamped: boolean }>(migratorUrl, `SELECT status, completed_at IS NOT NULL AS stamped FROM trips.trip WHERE id = '${id}'`);
    assert.deepEqual(await states(old.trip), [{ status: 'completed', stamped: true }]);
    assert.deepEqual(await states(fresh.trip), [{ status: 'decided', stamped: false }]);
    const transitions = (id: string) =>
      query<{ from_status: string; to_status: string; actor_kind: string; actor_member_id: string | null }>(
        migratorUrl,
        `SELECT from_status, to_status, actor_kind, actor_member_id FROM trips.trip_status_transition WHERE trip_id = '${id}' ORDER BY created_at, id`,
      );
    assert.deepEqual(await transitions(old.trip), [{ from_status: 'decided', to_status: 'completed', actor_kind: 'system', actor_member_id: null }]);
    // completed → archived: tamamlanmadan 90 gün sonra.
    assert.ok(!(await query<{ trip_id: string }>(workerUrl, 'SELECT * FROM trips.archive_due_trips(1000)')).some((r) => r.trip_id === old.trip));
    await query(migratorUrl, `UPDATE trips.trip SET completed_at = now() - interval '91 days' WHERE id = '${old.trip}'`);
    assert.ok((await query<{ trip_id: string }>(workerUrl, 'SELECT * FROM trips.archive_due_trips(1000)')).some((r) => r.trip_id === old.trip));
    assert.deepEqual((await transitions(old.trip)).map((r) => `${r.to_status}:${r.actor_kind}`), ['completed:system', 'archived:system']);

    // Tarih adayları geçti: son aday 7 günden eski (tarih aralığı ya da etkin tarih seçeneği); aday başına bir kez.
    const stale = await trip();
    await decisionOptions(stale.trip, stale.member, day(-12), day(-10));
    const window = await trip();
    await query(migratorUrl, `UPDATE trips.trip SET date_window = daterange('${day(-14)}', '${day(-9)}') WHERE id = '${window.trip}'`);
    const recent = await trip();
    await decisionOptions(recent.trip, recent.member, day(-6), day(-5));
    const passed = async () => query<{ trip_id: string; last_date: string }>(workerUrl, 'SELECT trip_id, last_date::text FROM trips.due_dates_passed(1000)');
    const p1 = await passed();
    const mine = (rows: { trip_id: string; last_date: string }[]) =>
      rows.filter((r) => [stale.trip, window.trip, recent.trip].includes(r.trip_id)).map((r) => `${r.trip_id}:${r.last_date}`).sort();
    assert.deepEqual(mine(p1), [`${stale.trip}:${day(-10)}`, `${window.trip}:${day(-10)}`].sort());
    assert.ok(!(await passed()).some((r) => r.trip_id === stale.trip), 'aday başına bir kez');

    // Hava: başlangıcına 0–3 gün kalan kilitli plan; plan günlerinde eşiği aşan günler; taze tahmin; tek kayıt.
    const wx = await lock(day(1), day(2));
    const at = (n: number, hour: number) => new Date(Date.parse(`${day(n)}T${String(hour).padStart(2, '0')}:00:00+03:00`)).toISOString();
    const hours = [
      { t: at(0, 12), tempC: 20, precipMm: 0, precipProb: 10, windKmh: 90, gustKmh: 100, code: 3 },
      { t: at(1, 12), tempC: 20, precipMm: 0, precipProb: 20, windKmh: 55, gustKmh: 70, code: 3 },
      { t: at(1, 13), tempC: 20, precipMm: 0, precipProb: 30, windKmh: 30, gustKmh: 40, code: 3 },
      { t: at(2, 15), tempC: 18, precipMm: 2, precipProb: 80, windKmh: 10, gustKmh: 20, code: 61 },
      { t: at(3, 15), tempC: 18, precipMm: 9, precipProb: 95, windKmh: 70, gustKmh: 90, code: 95 },
    ];
    const forecast = (fetched: string) =>
      query(
        migratorUrl,
        `INSERT INTO weather.forecast_cache (lat_e1, lon_e1, provider, model, fetched_at, expires_at, forecast_start, forecast_end, hourly, status, attribution)
         VALUES (407, 303, 'open_meteo', 'best_match', ${fetched}, ${fetched} + interval '3 hours', now() - interval '1 day', now() + interval '10 days', '${JSON.stringify(hours)}', 'ok', 'Open-Meteo')
         ON CONFLICT (lat_e1, lon_e1, provider) DO UPDATE SET fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at, hourly = EXCLUDED.hourly, status = 'ok'`,
      );
    const watch = async () =>
      (await query<{ trip_id: string; decision_id: string; day: string; wind: number; prob: number }>(
        workerUrl,
        'SELECT trip_id, decision_id, day::text, wind_kmh::float8 AS wind, precip_pct::float8 AS prob FROM trips.weather_watch(50, 70)',
      )).filter((r) => r.trip_id === wx.trip);
    await forecast('now()');
    assert.deepEqual(await watch(), [
      { trip_id: wx.trip, decision_id: wx.decision, day: day(1), wind: 55, prob: 30 },
      { trip_id: wx.trip, decision_id: wx.decision, day: day(2), wind: 10, prob: 80 },
    ]);
    assert.equal((await query<{ n: string }>(workerUrl, 'SELECT count(*)::text AS n FROM trips.weather_watch(1000, 1000)'))[0]?.n, '0', 'eşik altı');
    await forecast("now() - interval '13 hours'");
    assert.deepEqual(await watch(), [], 'eski tahmin kullanılmaz');
    const record = async (decision: string, signature: string) =>
      (await query<{ ok: boolean }>(workerUrl, `SELECT trips.record_weather_alert('${wx.trip}', '${decision}', '${signature}') AS ok`))[0]?.ok;
    const sig = 'a'.repeat(32);
    assert.equal(await record(wx.decision, sig), true);
    assert.equal(await record(wx.decision, sig), false, 'aynı küme bir kez');
    assert.equal(await record(wx.decision, 'b'.repeat(32)), true, 'değişen küme');
    assert.equal(await record(wx.decision, 'x'.repeat(32)), false, 'biçimsiz imza');
    assert.equal(await record(old.decision, 'c'.repeat(32)), false, 'başka planın kararı');
  } finally {
    await query(migratorUrl, 'DELETE FROM weather.forecast_cache WHERE lat_e1 = 407 AND lon_e1 = 303');
    if (trips.length > 0) await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN (${trips.map((x) => `'${x}'`).join(', ')})`);
  }
});

test('push cihazı (NOT-03): api tabloya erişemez; kayıt yalnız kullanıcı bağlamıyla; aynı kullanıcıda kimlik korunur, başka kullanıcıda eski kayıt silinir; en çok 10; silme yalnız kendi; worker okur ve yalnız iptal eder', async () => {
  const a = await newUser('push-a');
  const b = await newUser('push-b');
  const stamp = Date.now().toString(36);
  const tok = (n: string) => `ExponentPushToken[${n}${stamp}]`;
  type Device = { id: string; platform: string; app_version: string; created_at: Date };
  const reg = async (c: pg.Client, token: string, platform = 'ios', version = '1.0.0'): Promise<Device> =>
    (await c.query<Device>('SELECT * FROM notifications.register_device($1, $2, $3, $4)', [platform, 'expo', token, version])).rows[0] as Device;
  const del = async (c: pg.Client, id: string): Promise<boolean> =>
    (await c.query<{ ok: boolean }>('SELECT notifications.delete_device($1) AS ok', [id])).rows[0]?.ok === true;
  const mine = async (user: string) =>
    (await query<{ token: string }>(migratorUrl, `SELECT token FROM notifications.device_token WHERE user_id = '${user}' ORDER BY token`)).map((r) => r.token);
  try {
    // api tabloyu okuyamaz ve yazamaz; bağlamsız ya da anonim kayıt yok.
    await assert.rejects(asApiUser(a, (c) => c.query('SELECT token FROM notifications.device_token')), /permission denied/);
    await assert.rejects(
      asApiUser(a, (c) =>
        c.query("INSERT INTO notifications.device_token (user_id, platform, provider, token, token_sha256, app_version) VALUES ($1, 'ios', 'expo', 'x', sha256('x'::bytea), '1')", [a]),
      ),
      /permission denied/,
    );
    await assert.rejects(asApiUser(null, (c) => reg(c, tok('z'))), /user actor required/);
    await assert.rejects(asApiActor('anonymous', null, (c) => reg(c, tok('z'))), /user actor required/);
    await assert.rejects(asApiUser(null, (c) => del(c, '0190a000-0000-7000-8000-000000000001')), /user actor required/);

    // Aynı kullanıcı yeniden kaydeder: kimlik korunur, sürüm yenilenir; dönen satırda token yok.
    const t1 = tok('a');
    const first = await asApiUser(a, (c) => reg(c, t1));
    assert.deepEqual(Object.keys(first).sort(), ['app_version', 'created_at', 'id', 'platform']);
    const again = await asApiUser(a, (c) => reg(c, t1, 'ios', '1.1.0+7'));
    assert.equal(again.id, first.id);
    assert.equal(again.app_version, '1.1.0+7');
    // Başka kullanıcı aynı token'ı kaydeder (cihazda hesap değişti): eskisi silinir, yeni kimlik.
    const moved = await asApiUser(b, (c) => reg(c, t1, 'android'));
    assert.notEqual(moved.id, first.id);
    assert.deepEqual(await mine(a), []);
    assert.deepEqual(await mine(b), [t1]);
    const [hash] = await query<{ ok: boolean }>(migratorUrl, `SELECT token_sha256 = sha256(convert_to(token, 'UTF8')) AS ok FROM notifications.device_token WHERE id = '${moved.id}'`);
    assert.equal(hash?.ok, true);

    // Silme yalnız kendi cihazı; başkasınınki ve olmayan false.
    assert.equal(await asApiUser(a, (c) => del(c, moved.id)), false);
    assert.deepEqual(await mine(b), [t1]);
    assert.equal(await asApiUser(b, (c) => del(c, moved.id)), true);
    assert.equal(await asApiUser(b, (c) => del(c, moved.id)), false);

    // Kısıtlar: biçim dışı token, sürüm ve platform.
    await assert.rejects(asApiUser(a, (c) => reg(c, 'Expo Push')), violates('device_token_token_ck'));
    await assert.rejects(asApiUser(a, (c) => reg(c, 'x'.repeat(513))), violates('device_token_token_ck'));
    await assert.rejects(asApiUser(a, (c) => reg(c, tok('v'), 'ios', '1.0 beta')), violates('device_token_version_ck'));
    await assert.rejects(asApiUser(a, (c) => reg(c, tok('p'), 'web')), violates('device_token_platform_ck'));

    // Kullanıcı başına en çok 10: en uzun süredir görülmeyen düşer.
    for (let i = 0; i < 11; i += 1) await asApiUser(a, (c) => reg(c, tok(`c${String(i).padStart(2, '0')}`)));
    const kept = await mine(a);
    assert.equal(kept.length, 10);
    assert.ok(!kept.includes(tok('c00')) && kept.includes(tok('c10')));

    // worker: token'ı okur, yalnız iptal eder; ekleyemez, silemez, token ya da sahibi değiştiremez.
    const target = tok('c10');
    const [seen] = await query<{ id: string; token: string; provider: string }>(workerUrl, `SELECT id, token, provider FROM notifications.device_token WHERE token = '${target}'`);
    assert.equal(seen?.provider, 'expo');
    await query(workerUrl, `UPDATE notifications.device_token SET revoked_at = now() WHERE id = '${seen?.id}'`);
    await assert.rejects(query(workerUrl, `UPDATE notifications.device_token SET token = 'y' WHERE id = '${seen?.id}'`), /permission denied/);
    await assert.rejects(query(workerUrl, `UPDATE notifications.device_token SET user_id = '${b}' WHERE id = '${seen?.id}'`), /permission denied/);
    await assert.rejects(query(workerUrl, `DELETE FROM notifications.device_token WHERE id = '${seen?.id}'`), /permission denied/);
    await assert.rejects(
      query(workerUrl, `INSERT INTO notifications.device_token (user_id, platform, provider, token, token_sha256, app_version) VALUES ('${b}', 'ios', 'expo', 'x', sha256('x'::bytea), '1')`),
      /permission denied/,
    );
    // Yeniden kayıt iptali kaldırır.
    await asApiUser(a, (c) => reg(c, target));
    const [back] = await query<{ revoked: boolean }>(migratorUrl, `SELECT revoked_at IS NOT NULL AS revoked FROM notifications.device_token WHERE id = '${seen?.id}'`);
    assert.equal(back?.revoked, false);
  } finally {
    await query(migratorUrl, `DELETE FROM notifications.device_token WHERE user_id IN ('${a}', '${b}')`);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id IN ('${a}', '${b}')`);
  }
});

test('hesap silme (ACC-05): talep yalnız kullanıcı bağlamıyla, oturumlar biter; 14 gün içinde geri alınır; kalıcı silme tek transaction; organizatörlük devri ya da plan silme; plan silme işi', async () => {
  await seed();
  const a = await newUser('del-a');
  const b = await newUser('del-b');
  const c = await newUser('del-c');
  const d = await newUser('del-d');
  const one = async (sqlText: string): Promise<string> => (await query<{ id: string }>(migratorUrl, sqlText))[0]?.id ?? '';
  const addMember = (trip: string, user: string | null, name: string, role: string) =>
    one(
      `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp)
       VALUES (uuidv7(), '${trip}', ${user === null ? 'NULL' : `'${user}'`}, '${name}', '${role}', 'going') RETURNING id`,
    );
  // T1: a organizatör, b ortak organizatör, c üye, misafir. T2: d organizatör, a üye. T3: a tek kayıtlı üye + misafir.
  const t1 = await ownerTrip(a, 'planning');
  const b1 = await addMember(t1.trip, b, 'Banu', 'co_organizer');
  const c1 = await addMember(t1.trip, c, 'Cem', 'member');
  await addMember(t1.trip, null, 'Mert', 'guest');
  await query(migratorUrl, `UPDATE trips.trip SET active_member_count = 4, co_organizer_count = 1, booking_owner_member_id = '${t1.member}' WHERE id = '${t1.trip}'`);
  const t2 = await ownerTrip(d, 'planning');
  const a2 = await addMember(t2.trip, a, 'Ayla', 'member');
  await query(migratorUrl, `UPDATE trips.trip SET active_member_count = 2 WHERE id = '${t2.trip}'`);
  const t3 = await ownerTrip(a, 'planning');
  const g3 = await addMember(t3.trip, null, 'Misafir', 'guest');
  const g3b = await addMember(t3.trip, null, 'Misafir İki', 'guest');
  await query(migratorUrl, `UPDATE trips.trip SET active_member_count = 3 WHERE id = '${t3.trip}'`);
  // a'nın kişisel verisi: oturum, push cihazı, bildirim, IBAN, kısıt kaydı; T1'de a'nın ödediği harcama.
  const session = (user: string) =>
    one(
      `INSERT INTO identity.session (token_hash, kind, user_id, idle_expires_at, absolute_expires_at)
       VALUES (sha256(gen_random_uuid()::text::bytea), 'user', '${user}', now() + interval '7 days', now() + interval '30 days') RETURNING id`,
    );
  const s1 = await session(a);
  const s2 = await session(a);
  const sb = await session(b);
  await query(
    migratorUrl,
    `INSERT INTO notifications.device_token (user_id, platform, provider, token, token_sha256, app_version)
     VALUES ('${a}', 'ios', 'expo', 'ExponentPushToken[del${s1.slice(-8)}]', sha256(convert_to('ExponentPushToken[del${s1.slice(-8)}]', 'UTF8')), '1.0.0')`,
  );
  await query(
    migratorUrl,
    `INSERT INTO notifications.notification (recipient_user_id, type, trip_id, title, body, dedupe_key)
     VALUES ('${a}', 'poll_opened', '${t1.trip}', 'P', 'B', 'del.${s1}')`,
  );
  await query(
    migratorUrl,
    `INSERT INTO ledger.payout_info (user_id, iban_ciphertext, wrapped_dek, kek_key_id, key_version, iban_last4)
     VALUES ('${a}', decode(repeat('ab', 54), 'hex'), decode(repeat('cd', 60), 'hex'), 'app-hkdf', 1, '1326')`,
  );
  await query(migratorUrl, `INSERT INTO trips.member_constraint (member_id, trip_id, max_drive_minutes) VALUES ('${t1.member}', '${t1.trip}', 90)`);
  const addExpense = async (trip: string, payer: string, other: string) =>
    ownerTx(async (cl) => {
      const id =
        (
          await cl.query<{ id: string }>(
            `INSERT INTO ledger.expense (trip_id, payer_member_id, amount_kurus, description, category, spent_on, split_type, created_by_member_id)
             VALUES ('${trip}', '${payer}', 300, 'Market', 'groceries', '2027-05-15', 'equal', '${payer}') RETURNING id`,
          )
        ).rows[0]?.id ?? '';
      await cl.query(`INSERT INTO ledger.expense_share (expense_id, trip_id, member_id, amount_kurus) VALUES ('${id}', '${trip}', '${payer}', 150)`);
      await cl.query(`INSERT INTO ledger.expense_share (expense_id, trip_id, member_id, amount_kurus) VALUES ('${id}', '${trip}', '${other}', 150)`);
      await cl.query(`INSERT INTO ledger.expense_payer (expense_id, trip_id, member_id, amount_kurus) VALUES ('${id}', '${trip}', '${payer}', 300)`);
      await cl.query(
        `INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id, before, after)
         VALUES ('${id}', '${trip}', 1, 'create', '${payer}', NULL, '{}')`,
      );
      return id;
    });
  const e1 = await addExpense(t1.trip, t1.member, b1);
  type Req = { outcome: string; scheduled_at: Date | null; request_id: string | null };
  const request = (user: string) => asApiUser(user, async (cl) => (await cl.query<Req>('SELECT * FROM identity.request_account_deletion()')).rows[0] as Req);
  const restore = (user: string) => asApiUser(user, async (cl) => (await cl.query<{ r: string }>('SELECT identity.restore_account() AS r')).rows[0]?.r);
  const userRow = async (user: string) =>
    (await query<{ status: string; due: boolean | null }>(migratorUrl, `SELECT status, deletion_effective_at > now() + interval '13 days 23 hours' AS due FROM identity.app_user WHERE id = '${user}'`))[0];
  const requests = (subject: string) =>
    query<{ id: string; status: string; subject_type: string }>(
      migratorUrl,
      `SELECT id, status, subject_type FROM identity.deletion_request WHERE subject_id = '${subject}' ORDER BY requested_at, id`,
    );
  const purge = async (user: string) =>
    (await query<{ request_id: string; trip_id: string | null; trip_outcome: string | null }>(workerUrl, `SELECT * FROM identity.purge_account('${user}')`)).map(
      (r) => [r.trip_id, r.trip_outcome],
    );
  const due = async () => (await query<{ id: string }>(workerUrl, 'SELECT identity.due_account_deletions(100) AS id')).map((r) => r.id);
  try {
    // Kimlik yalnız aktör bağlamından: bağlamsız ve anonim çağrı reddedilir; api tabloyu ve worker fonksiyonlarını kullanamaz.
    await assert.rejects(query(apiUrl, 'SELECT * FROM identity.request_account_deletion()'), /user actor required/);
    await assert.rejects(
      asApiActor('anonymous', null, (cl) => cl.query('SELECT * FROM identity.request_account_deletion()')),
      /user actor required/,
    );
    await assert.rejects(query(apiUrl, 'SELECT * FROM identity.deletion_request'), /permission denied/);
    await assert.rejects(query(apiUrl, `SELECT * FROM identity.purge_account('${a}')`), /permission denied/);
    await assert.rejects(query(apiUrl, 'SELECT identity.due_account_deletions(1)'), /permission denied/);
    await assert.rejects(query(apiUrl, 'SELECT trips.purge_due_trips(1)'), /permission denied/);
    await assert.rejects(query(workerUrl, 'SELECT * FROM identity.request_account_deletion()'), /permission denied/);
    await assert.rejects(query(workerUrl, 'SELECT identity.restore_account()'), /permission denied/);
    await assert.rejects(query(workerUrl, 'SELECT * FROM identity.deletion_request'), /permission denied/);

    // AC1, AC3: talep 14 gün sonraya planlar, a'nın bütün oturumları biter; başkasınınki sürer.
    const r1 = await request(a);
    assert.equal(r1.outcome, 'scheduled');
    assert.ok(r1.request_id);
    assert.deepEqual(await userRow(a), { status: 'pending_deletion', due: true });
    assert.deepEqual(
      await query(migratorUrl, `SELECT id, revoke_reason FROM identity.session WHERE id IN ('${s1}', '${s2}', '${sb}') ORDER BY id`),
      [
        { id: s1, revoke_reason: 'account_deleted' },
        { id: s2, revoke_reason: 'account_deleted' },
        { id: sb, revoke_reason: null },
      ].sort((x, y) => (x.id < y.id ? -1 : 1)),
    );
    // Tekrar talep aynı tarih ve kaydı döner.
    const r2 = await request(a);
    assert.equal(r2.outcome, 'already');
    assert.equal(r2.request_id, r1.request_id);
    assert.equal(r2.scheduled_at?.getTime(), r1.scheduled_at?.getTime());
    // Zamanı gelmeden silme yok.
    assert.ok(!(await due()).includes(a));
    assert.deepEqual(await purge(a), []);
    // Geri alma: hesap etkin, talep iptal; ikinci kez `not_pending`. Silinmemiş hesabın talebi yeniden açılabilir.
    assert.equal(await restore(a), 'restored');
    assert.deepEqual(await userRow(a), { status: 'active', due: null });
    assert.equal(await restore(a), 'not_pending');
    assert.equal((await request(a)).outcome, 'scheduled');
    assert.deepEqual(
      (await requests(a)).map((r) => r.status),
      ['cancelled', 'scheduled'],
    );
    // Askıdaki hesap talep açamaz.
    await query(migratorUrl, `UPDATE identity.app_user SET status = 'suspended' WHERE id = '${d}'`);
    assert.equal((await request(d)).outcome, 'unavailable');
    await query(migratorUrl, `UPDATE identity.app_user SET status = 'active' WHERE id = '${d}'`);
    // Tabloya elle yazılan bekleme kısıtı: tarihler durumla birlikte.
    await assert.rejects(query(migratorUrl, `UPDATE identity.app_user SET deletion_effective_at = NULL WHERE id = '${a}'`), violates('app_user_deletion_ck'));
    await assert.rejects(
      query(migratorUrl, `INSERT INTO identity.deletion_request (subject_type, subject_id, effective_at) VALUES ('user', '${a}', now() + interval '1 day')`),
      /deletion_request_open_uq/,
    );
    await assert.rejects(
      query(migratorUrl, `INSERT INTO identity.deletion_request (subject_type, subject_id, effective_at) VALUES ('place', '${a}', now())`),
      violates('deletion_request_subject_ck'),
    );

    // Süre dolunca geri alma yok; worker hesabı listeler.
    await query(migratorUrl, `UPDATE identity.app_user SET deletion_effective_at = now() - interval '1 second', deletion_requested_at = now() - interval '14 days' WHERE id = '${a}'`);
    assert.equal(await restore(a), 'expired');
    assert.ok((await due()).includes(a));

    // Kalıcı silme: T1 ortak organizatöre geçer, T3 30 gün sonra silinmek üzere işaretlenir.
    const trips = await purge(a);
    assert.deepEqual(
      trips.sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
      [
        [t1.trip, 'transferred'],
        [t3.trip, 'purge_scheduled'],
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    );
    // Hesap, oturumlar, cihaz, bildirim ve IBAN gitti; başkasının oturumu duruyor.
    for (const [sqlText, n] of [
      [`SELECT 1 FROM identity.app_user WHERE id = '${a}'`, 0],
      [`SELECT 1 FROM identity.session WHERE user_id = '${a}' OR id IN ('${s1}', '${s2}')`, 0],
      [`SELECT 1 FROM notifications.device_token WHERE user_id = '${a}'`, 0],
      [`SELECT 1 FROM notifications.notification WHERE recipient_user_id = '${a}'`, 0],
      [`SELECT 1 FROM ledger.payout_info WHERE user_id = '${a}'`, 0],
      [`SELECT 1 FROM trips.member_constraint WHERE member_id = '${t1.member}'`, 0],
      [`SELECT 1 FROM trips.trip_member WHERE user_id = '${a}'`, 0],
      [`SELECT 1 FROM trips.trip WHERE created_by_user_id = '${a}'`, 0],
      [`SELECT 1 FROM identity.session WHERE id = '${sb}'`, 1],
    ] as const) {
      assert.equal((await query(migratorUrl, sqlText)).length, n, sqlText);
    }
    // Üyelikler "Silinmiş üye"; harcama ve payları kalır.
    assert.deepEqual(
      await query(
        migratorUrl,
        `SELECT trip_id, display_name, role, removal_kind, user_id, anonymized_at IS NOT NULL AS anon
           FROM trips.trip_member WHERE id IN ('${t1.member}', '${a2}', '${t3.member}') ORDER BY trip_id`,
      ),
      [
        { trip_id: t1.trip, display_name: 'Silinmiş üye', role: 'organizer', removal_kind: 'account_deleted', user_id: null, anon: true },
        { trip_id: t2.trip, display_name: 'Silinmiş üye', role: 'member', removal_kind: 'account_deleted', user_id: null, anon: true },
        { trip_id: t3.trip, display_name: 'Silinmiş üye', role: 'organizer', removal_kind: 'account_deleted', user_id: null, anon: true },
      ].sort((x, y) => x.trip_id.localeCompare(y.trip_id)),
    );
    assert.deepEqual(await query(migratorUrl, `SELECT count(*)::int AS n FROM ledger.expense_share WHERE expense_id = '${e1}'`), [{ n: 2 }]);
    // T1: ortak organizatör organizatör oldu; sayaçlar ve rezervasyon sorumlusu güncel. T2 organizatörü değişmedi.
    assert.deepEqual(
      await query(migratorUrl, `SELECT id, role FROM trips.trip_member WHERE id IN ('${b1}', '${c1}') ORDER BY role DESC`),
      [
        { id: b1, role: 'organizer' },
        { id: c1, role: 'member' },
      ],
    );
    assert.deepEqual(
      await query(
        migratorUrl,
        `SELECT active_member_count, co_organizer_count, booking_owner_member_id, purge_after IS NULL AS kept FROM trips.trip WHERE id = '${t1.trip}'`,
      ),
      [{ active_member_count: 3, co_organizer_count: 0, booking_owner_member_id: null, kept: true }],
    );
    assert.deepEqual(await query(migratorUrl, `SELECT role FROM trips.trip_member WHERE trip_id = '${t2.trip}' AND removed_at IS NULL`), [{ role: 'organizer' }]);
    // T3: kayıtlı üye yok → 30 gün sonra silinecek; plan silme kaydı açık.
    assert.deepEqual(
      await query(migratorUrl, `SELECT purge_after BETWEEN now() + interval '29 days' AND now() + interval '31 days' AS later FROM trips.trip WHERE id = '${t3.trip}'`),
      [{ later: true }],
    );
    assert.deepEqual((await requests(t3.trip)).map((r) => [r.subject_type, r.status]), [['trip', 'scheduled']]);
    // Silme kaydı: yalnız kimlik, adımlar dolu; ikinci çalışma bir şey yapmaz.
    const done = await query<{ status: string; purged: boolean; steps: string[] }>(
      migratorUrl,
      `SELECT status, purged_at IS NOT NULL AS purged, ARRAY(SELECT jsonb_object_keys(steps) ORDER BY 1) AS steps
         FROM identity.deletion_request WHERE subject_id = '${a}' ORDER BY requested_at`,
    );
    assert.deepEqual(done.map((r) => r.status), ['cancelled', 'purged']);
    assert.deepEqual(done[1]?.steps, ['catalog', 'identity', 'ledger', 'notifications', 'outbound', 'radar', 'trips']);
    assert.deepEqual(await purge(a), []);

    // Hesap bağı kopan plan: misafirin oturumu, plan verisi ve defteri; silme zamanı gelince plan tümüyle gider.
    await decisionOptions(t3.trip, g3);
    const e3 = await addExpense(t3.trip, g3, g3b);
    const gs = await one(
      `INSERT INTO identity.session (token_hash, kind, guest_trip_id, guest_member_id, idle_expires_at, absolute_expires_at)
       VALUES (sha256(gen_random_uuid()::text::bytea), 'guest', '${t3.trip}', '${g3}', now() + interval '7 days', now() + interval '30 days') RETURNING id`,
    );
    await query(migratorUrl, `INSERT INTO ledger.transfer (trip_id, from_member_id, to_member_id, amount_kurus, created_by_member_id) VALUES ('${t3.trip}', '${g3b}', '${g3}', 150, '${g3b}')`);
    assert.deepEqual(await query(workerUrl, 'SELECT trips.purge_due_trips(100) AS n'), [{ n: 0 }]);
    await query(migratorUrl, `UPDATE trips.trip SET purge_after = now() - interval '1 second' WHERE id = '${t3.trip}'`);
    assert.deepEqual(await query(workerUrl, 'SELECT trips.purge_due_trips(100) AS n'), [{ n: 1 }]);
    for (const sqlText of [
      `SELECT 1 FROM trips.trip WHERE id = '${t3.trip}'`,
      `SELECT 1 FROM trips.trip_member WHERE trip_id = '${t3.trip}'`,
      `SELECT 1 FROM trips.poll WHERE trip_id = '${t3.trip}'`,
      `SELECT 1 FROM ledger.expense WHERE id = '${e3}'`,
      `SELECT 1 FROM ledger.transfer WHERE trip_id = '${t3.trip}'`,
      `SELECT 1 FROM identity.session WHERE id = '${gs}'`,
    ]) {
      assert.equal((await query(migratorUrl, sqlText)).length, 0, sqlText);
    }
    assert.deepEqual((await requests(t3.trip)).map((r) => [r.subject_type, r.status]), [['trip', 'purged']]);
    assert.deepEqual(await query(workerUrl, 'SELECT trips.purge_due_trips(100) AS n'), [{ n: 0 }]);
  } finally {
    await query(migratorUrl, `DELETE FROM ledger.expense WHERE trip_id IN ('${t1.trip}', '${t2.trip}', '${t3.trip}')`);
    await query(migratorUrl, `DELETE FROM ledger.transfer WHERE trip_id IN ('${t1.trip}', '${t2.trip}', '${t3.trip}')`);
    await query(migratorUrl, `DELETE FROM notifications.notification WHERE trip_id IN ('${t1.trip}', '${t2.trip}', '${t3.trip}')`);
    await query(migratorUrl, `DELETE FROM ledger.payout_info WHERE user_id = '${a}'`);
    await query(migratorUrl, `DELETE FROM notifications.device_token WHERE user_id = '${a}'`);
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN ('${t1.trip}', '${t2.trip}', '${t3.trip}')`);
    await query(migratorUrl, `DELETE FROM identity.deletion_request WHERE subject_id IN ('${a}', '${d}', '${t1.trip}', '${t2.trip}', '${t3.trip}')`);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id IN ('${a}', '${b}', '${c}', '${d}')`);
  }
});

test('rıza ve İYS (ACC-06): kayıt ekle-yalnız, yalnız pazarlama satırının İYS durumu ileri gider; aktarım sırası; hesabı silinen konu aktarılmaz; pazarlama izni güncel rızadan', async () => {
  const a = await newUser('iys-a');
  const b = await newUser('iys-b');
  const add = async (user: string, purpose: string, action: string, iys: string | null): Promise<string> =>
    (
      await query<{ id: string }>(
        apiUrl,
        `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
         VALUES ('user', '${user}', '${purpose}', '${action}', '${purpose === 'marketing_email' ? 'pazarlama' : 'cerez'}', 'test', 'web', ${iys === null ? 'NULL' : `'${iys}'`})
         RETURNING id`,
      )
    )[0]?.id ?? '';
  const email = async (user: string) => (await query<{ e: string }>(migratorUrl, `SELECT email_normalized AS e FROM identity.app_user WHERE id = '${user}'`))[0]?.e ?? '';
  const allowed = async (user: string) =>
    (await query<{ ok: boolean }>(workerUrl, `SELECT identity.marketing_email_allowed('${await email(user)}') AS ok`))[0]?.ok;
  const due = async () =>
    (await query<{ consent_id: string; email: string; granted: boolean }>(workerUrl, 'SELECT * FROM identity.due_iys_consents(500)')).filter((r) =>
      [aIds, bIds].flat().includes(r.consent_id),
    );
  const aIds: string[] = [];
  const bIds: string[] = [];
  try {
    // Pazarlama satırı İYS durumu olmadan yazılamaz; worker tabloyu okuyamaz, api fonksiyonları çağıramaz.
    await assert.rejects(add(a, 'marketing_email', 'granted', null), /consent_record_iys_ck/);
    await assert.rejects(query(workerUrl, 'SELECT * FROM identity.consent_record'), /permission denied/);
    await assert.rejects(query(apiUrl, 'SELECT * FROM identity.due_iys_consents(1)'), /permission denied/);
    await assert.rejects(query(apiUrl, "SELECT identity.marketing_email_allowed('x')"), /permission denied/);
    await assert.rejects(query(apiUrl, "SELECT identity.mark_iys_consents('{}', 'synced')"), /permission denied/);

    // Rıza yoksa pazarlama yok; onay → var; geri alma → anında yok; askıdaki hesap → yok.
    assert.equal(await allowed(a), false);
    aIds.push(await add(a, 'marketing_email', 'granted', 'pending'));
    assert.equal(await allowed(a), true);
    aIds.push(await add(a, 'marketing_email', 'withdrawn', 'pending'));
    assert.equal(await allowed(a), false);
    bIds.push(await add(b, 'marketing_email', 'granted', 'pending'));
    await query(migratorUrl, `UPDATE identity.app_user SET status = 'suspended' WHERE id = '${b}'`);
    assert.equal(await allowed(b), false);
    await query(migratorUrl, `UPDATE identity.app_user SET status = 'active' WHERE id = '${b}'`);
    assert.equal(await allowed(b), true);
    assert.equal((await query<{ ok: boolean }>(workerUrl, "SELECT identity.marketing_email_allowed('yok@example.test') AS ok"))[0]?.ok, false);

    // Aktarım sırası: karar sırasıyla, adres ve yön (onay/ret) ile; bir adresin yalnız en eski bekleyen kararı (0061,
    // D6-01): sonraki karar öncekinden önce gönderilmez; önceki düşerse (failed) yeniden denenir, sonraki onu bekler.
    assert.deepEqual(
      (await due()).map((r) => [r.consent_id, r.email === '' ? null : r.granted]),
      [[aIds[0], true], [bIds[0], true]],
    );
    // Sonuç: synced zamanla, failed yeniden denenir; synced satır bir daha değişmez.
    assert.deepEqual(await query(workerUrl, `SELECT identity.mark_iys_consents(ARRAY['${aIds[0]}']::uuid[], 'synced') AS n`), [{ n: 1 }]);
    assert.deepEqual(
      (await due()).map((r) => [r.consent_id, r.granted]),
      [[aIds[1], false], [bIds[0], true]],
    );
    assert.deepEqual(await query(workerUrl, `SELECT identity.mark_iys_consents(ARRAY['${aIds[1]}']::uuid[], 'synced') AS n`), [{ n: 1 }]);
    assert.deepEqual(await query(workerUrl, `SELECT identity.mark_iys_consents(ARRAY['${bIds[0]}']::uuid[], 'failed') AS n`), [{ n: 1 }]);
    assert.deepEqual((await due()).map((r) => r.consent_id), [bIds[0]]);
    assert.deepEqual(await query(workerUrl, `SELECT identity.mark_iys_consents(ARRAY['${aIds[0]}']::uuid[], 'failed') AS n`), [{ n: 0 }]);
    await assert.rejects(query(workerUrl, `SELECT identity.mark_iys_consents(ARRAY['${bIds[0]}']::uuid[], 'pending')`), /unknown iys status/);
    assert.deepEqual(
      await query(migratorUrl, `SELECT iys_status, iys_synced_at IS NOT NULL AS at FROM identity.consent_record WHERE id IN ('${aIds[0]}', '${bIds[0]}') ORDER BY created_at, id`),
      [{ iys_status: 'synced', at: true }, { iys_status: 'failed', at: false }],
    );

    // Ekle-yalnız: sahip de satırı değiştiremez; synced geri alınamaz; aydınlatma ve analitik satırında İYS yok.
    await assert.rejects(query(migratorUrl, `UPDATE identity.consent_record SET action = 'granted' WHERE id = '${aIds[1]}'`), /ekle-yalnız/);
    await assert.rejects(query(migratorUrl, `UPDATE identity.consent_record SET iys_status = 'pending', iys_synced_at = NULL WHERE id = '${aIds[0]}'`), /yalnız ileri/);
    await assert.rejects(query(migratorUrl, `DELETE FROM identity.consent_record WHERE id = '${aIds[0]}'`), /ekle-yalnız/);
    const cookie = await add(a, 'analytics_cookies', 'granted', null);
    await assert.rejects(query(migratorUrl, `UPDATE identity.consent_record SET iys_status = 'synced', iys_synced_at = now() WHERE id = '${cookie}'`), /yalnız ileri/);

    // Hesabı silinen konunun bekleyen satırı aktarılmaz: not_applicable.
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${b}'`);
    assert.deepEqual(await due(), []);
    assert.deepEqual(await query(migratorUrl, `SELECT iys_status FROM identity.consent_record WHERE id = '${bIds[0]}'`), [{ iys_status: 'not_applicable' }]);
  } finally {
    // Rıza satırları silinemez (ekle-yalnız); test kullanıcıları silinir, satırlar not_applicable kalır.
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id IN ('${a}', '${b}')`);
  }
});

test('veri dışa aktarma (ACC-07): talep ve bağlantı yalnız sahibine ve geçerli oturumuna; bağlantı tek seferlik ve yenisi eskisini geçersiz kılar; hesap ya da oturum bitince belge yok; belgede başkasının adı yok', async () => {
  await seed();
  const a = await newUser('exp-a');
  const b = await newUser('exp-b');
  const one = async (sqlText: string): Promise<string> => (await query<{ id: string }>(migratorUrl, sqlText))[0]?.id ?? '';
  const session = (user: string) =>
    one(
      `INSERT INTO identity.session (token_hash, kind, user_id, idle_expires_at, absolute_expires_at)
       VALUES (sha256(gen_random_uuid()::text::bytea), 'user', '${user}', now() + interval '7 days', now() + interval '30 days') RETURNING id`,
    );
  interface Req {
    id: string;
    status: string;
    expires_at: Date;
    created: boolean;
  }
  interface Link {
    id: string;
    status: string;
    link_expires_at: Date | null;
  }
  const request = (user: string) => asApiUser(user, async (cl) => (await cl.query<Req>('SELECT * FROM identity.request_data_export()')).rows);
  const hash = (n: number) => `'\\x${n.toString(16).padStart(2, '0').repeat(32)}'::bytea`;
  const link = (user: string, exp: string, sess: string, h: string | null) =>
    asApiUser(user, async (cl) => (await cl.query<Link>(`SELECT * FROM identity.issue_data_export_link('${exp}', '${sess}', ${h ?? 'NULL'})`)).rows);
  const consume = async (h: string) =>
    (await query<{ user_id: string; document: Record<string, unknown> }>(apiUrl, `SELECT * FROM identity.consume_data_export(${h})`))[0];
  try {
    const sa = await session(a);
    const sb = await session(b);
    // a'nın verisi: planda organizatör, b üye; a'nın ödediği harcama, a'dan b'ye notlu transfer, b'nin notu.
    const t = await ownerTrip(a, 'planning');
    const bm = await one(
      `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES (uuidv7(), '${t.trip}', '${b}', 'Banu Gizli', 'member', 'going') RETURNING id`,
    );
    await query(migratorUrl, `UPDATE trips.trip SET active_member_count = 2 WHERE id = '${t.trip}'`);
    await one(
      `WITH e AS (
         INSERT INTO ledger.expense (trip_id, payer_member_id, amount_kurus, description, category, spent_on, split_type, created_by_member_id)
         VALUES ('${t.trip}', '${t.member}', 10000, 'Market', 'groceries', '2027-05-01', 'equal', '${t.member}') RETURNING id),
       s AS (
         INSERT INTO ledger.expense_share (expense_id, trip_id, member_id, amount_kurus)
         SELECT e.id, '${t.trip}', m.id, 5000 FROM e, (VALUES ('${t.member}'::uuid), ('${bm}'::uuid)) m(id)),
       p AS (
         INSERT INTO ledger.expense_payer (expense_id, trip_id, member_id, amount_kurus)
         SELECT e.id, '${t.trip}', '${t.member}', 10000 FROM e),
       r AS (
         INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id, before, after)
         SELECT e.id, '${t.trip}', 1, 'create', '${t.member}', NULL, '{}' FROM e)
       SELECT id FROM e`,
    );
    await query(
      migratorUrl,
      `INSERT INTO ledger.transfer (trip_id, from_member_id, to_member_id, amount_kurus, note, created_by_member_id)
       VALUES ('${t.trip}', '${t.member}', '${bm}', 2500, 'benim notum', '${t.member}'),
              ('${t.trip}', '${bm}', '${t.member}', 100, 'onun notu', '${bm}')`,
    );

    // Yetki: api tabloyu okuyamaz, belgeyi doğrudan üretemez; aktörsüz talep yok.
    await assert.rejects(query(apiUrl, 'SELECT * FROM identity.data_export_request'), /permission denied/);
    await assert.rejects(query(apiUrl, `SELECT identity.data_export_document('${a}')`), /permission denied/);
    await assert.rejects(query(apiUrl, 'SELECT * FROM identity.request_data_export()'), /user actor required/);
    await assert.rejects(query(workerUrl, 'SELECT * FROM identity.consume_data_export(NULL)'), /permission denied/);

    // Talep: hazır, 24 saat; tekrar aynı kayıt.
    const [r1] = await request(a);
    assert.equal(r1?.status, 'ready');
    assert.equal(r1?.created, true);
    const left = ((r1?.expires_at ?? new Date()).getTime() - Date.now()) / 3_600_000;
    assert.ok(left > 23.9 && left <= 24, String(left));
    assert.deepEqual((await request(a)).map((r) => [r.id, r.created]), [[r1?.id, false]]);
    const exp = r1?.id ?? '';

    // Bağlantı yalnız sahibine ve kendi geçerli oturumuyla; 15 dakika.
    assert.deepEqual(await link(b, exp, sb, hash(1)), []);
    await assert.rejects(link(a, exp, sb, hash(1)), /valid session required/);
    const [l1] = await link(a, exp, sa, hash(1));
    const mins = ((l1?.link_expires_at ?? new Date()).getTime() - Date.now()) / 60_000;
    assert.ok(mins > 14.9 && mins <= 15, String(mins));
    // Yeni bağlantı eskisini geçersiz kılar; bağlantısız okuma bağlantıyı değiştirmez.
    await link(a, exp, sa, hash(2));
    assert.equal((await link(a, exp, sa, null))[0]?.status, 'ready');
    assert.equal(await consume(hash(1)), undefined);

    // Oturum bitince belge yok; hesap bekleyen silmede belge yok (bağlantı tüketilmez).
    await query(migratorUrl, `UPDATE identity.session SET revoked_at = now(), revoke_reason = 'logout' WHERE id = '${sa}'`);
    assert.equal(await consume(hash(2)), undefined);
    const sa2 = await session(a);
    await link(a, exp, sa2, hash(3));
    await query(migratorUrl, `UPDATE identity.app_user SET status = 'pending_deletion', deletion_requested_at = now(), deletion_effective_at = now() + interval '14 days' WHERE id = '${a}'`);
    assert.equal(await consume(hash(3)), undefined);
    assert.deepEqual(await request(a), []);
    await query(migratorUrl, `UPDATE identity.app_user SET status = 'active', deletion_requested_at = NULL, deletion_effective_at = NULL WHERE id = '${a}'`);

    // Tek seferlik indirme: belge a'nın verisi; ikinci kullanım boş; kayıt downloaded.
    const got = await consume(hash(3));
    assert.equal(got?.user_id, a);
    const doc = got?.document as {
      format: string;
      version: number;
      account: { id: string; email: string };
      trips: { tripId: string; membership: { role: string }; expensesPaid: { amountKurus: number }[]; expenseShares: { shareKurus: number }[]; transfers: { direction: string; note: string | null }[] }[];
      sessions: unknown[];
    };
    assert.equal(doc.format, 'travel.data-export');
    assert.equal(doc.version, 1);
    assert.equal(doc.account.id, a);
    assert.match(doc.account.email, /^cikis\.exp-a\./);
    const trip = doc.trips.find((x) => x.tripId === t.trip);
    assert.equal(trip?.membership.role, 'organizer');
    assert.deepEqual(trip?.expensesPaid.map((x) => x.amountKurus), [10000]);
    assert.deepEqual(trip?.expenseShares.map((x) => x.shareKurus), [5000]);
    assert.deepEqual(trip?.transfers.map((x) => [x.direction, x.note]), [['sent', 'benim notum'], ['received', null]]);
    const text = JSON.stringify(doc);
    assert.ok(!text.includes('Banu Gizli') && !text.includes('onun notu') && !text.includes(b), 'başkasının verisi belgede');
    assert.ok(!/token|hash/i.test(Object.keys(doc).join(',')));
    assert.equal(await consume(hash(3)), undefined);
    assert.deepEqual(await query(migratorUrl, `SELECT status, downloaded_at IS NOT NULL AS d, download_token_hash IS NULL AS h FROM identity.data_export_request WHERE id = '${exp}'`), [
      { status: 'downloaded', d: true, h: true },
    ]);
    // İndirilen kayıttan sonra yeni talep; süresi geçen kayıt expired olur ve yenisi açılır.
    const [r2] = await request(a);
    assert.ok(r2?.created && r2.id !== exp);
    await query(migratorUrl, `UPDATE identity.data_export_request SET ready_at = now() - interval '25 hours', expires_at = now() - interval '1 hour' WHERE id = '${r2?.id}'`);
    assert.equal((await link(a, r2?.id ?? '', sa2, hash(4)))[0]?.status, 'expired');
    assert.equal(await consume(hash(4)), undefined);
    const [r3] = await request(a);
    assert.ok(r3?.created && r3.id !== r2?.id);
    // Kısıt: bağlantı kaydın süresini aşamaz; hesap başına tek geçerli kayıt.
    await assert.rejects(
      query(migratorUrl, `UPDATE identity.data_export_request SET download_token_hash = ${hash(5)}, link_session_id = '${sa2}', link_expires_at = expires_at + interval '1 minute' WHERE id = '${r3?.id}'`),
      /data_export_request_link_expiry_ck/,
    );
    await assert.rejects(
      query(migratorUrl, `INSERT INTO identity.data_export_request (user_id, status, ready_at, expires_at) VALUES ('${a}', 'ready', now(), now() + interval '1 hour')`),
      /data_export_request_active_uq/,
    );
  } finally {
    await query(migratorUrl, `DELETE FROM trips.trip WHERE created_by_user_id IN ('${a}', '${b}')`).catch(() => undefined);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id IN ('${a}', '${b}')`).catch(() => undefined);
  }
});

test('Apple/Google ile giriş (ACC-02): iss + sub tekil, hesapta sağlayıcı başına bir kimlik; girişim bağlaması değişmez ve durum tek yönlü; kimlik yalnız beklemede; bağlama kodu girişime bağlı; hesap silinince kimlik gider; dökümde kimlik var', async () => {
  const a = await newUser('oidc-a');
  const b = await newUser('oidc-b');
  const G = 'https://accounts.google.com';
  const ident = (user: string, provider: string, iss: string, sub: string, email = 'NULL') =>
    query(apiUrl, `INSERT INTO identity.auth_identity (user_id, provider, issuer, subject, email_at_link)
                   VALUES ('${user}', '${provider}', '${iss}', '${sub}', ${email})`);
  const h = (n: number) => `'\\x${n.toString(16).padStart(2, '0').repeat(32)}'::bytea`;
  const attempt = async (expires = "now() + interval '10 minutes'", client = 'web'): Promise<string> =>
    (
      await query<{ id: string }>(
        apiUrl,
        `INSERT INTO identity.oidc_attempt (provider, client, state_hash, binding_hash, nonce_hash, expires_at)
         VALUES ('google', '${client}', ${h(1)}, ${h(2)}, ${h(3)}, ${expires}) RETURNING id`,
      )
    )[0]?.id ?? '';
  const set = (id: string, assignments: string) => query(apiUrl, `UPDATE identity.oidc_attempt SET ${assignments} WHERE id = '${id}'`);
  try {
    // Meşru: a'ya Google kimliği.
    await ident(a, 'google', G, 'sub-a', "'ayse@example.test'");
    await assert.rejects(ident(b, 'google', G, 'sub-a'), violates('auth_identity_issuer_subject_uq'), 'aynı iss + sub ikinci hesaba bağlanmaz');
    await assert.rejects(ident(a, 'google', G, 'sub-a2'), violates('auth_identity_user_provider_uq'), 'hesapta sağlayıcı başına bir kimlik');
    await assert.rejects(ident(b, 'github', 'https://github.com', 'x'), violates('auth_identity_provider_ck'));
    await assert.rejects(ident(b, 'apple', 'https://appleid.apple.com', 's', "'Ayse@Example.test'"), violates('auth_identity_email_ck'));
    // Aynı sub başka issuer'da ayrı kimliktir.
    await ident(b, 'apple', 'https://appleid.apple.com', 'sub-a');
    await assert.rejects(query(apiUrl, `UPDATE identity.auth_identity SET subject = 'x' WHERE user_id = '${a}'`), /permission denied/);
    await assert.rejects(query(apiUrl, `DELETE FROM identity.auth_identity WHERE user_id = '${a}'`), /permission denied/);
    await query(apiUrl, `UPDATE identity.auth_identity SET last_used_at = now() WHERE user_id = '${a}'`);

    // Girişim: 20 dakikadan uzun yok; bilinmeyen istemci yok; mobil girişimde state ve tarayıcı bağlaması yok (SES-M).
    await assert.rejects(attempt("now() + interval '21 minutes'"), violates('oidc_attempt_expiry_ck'));
    await assert.rejects(attempt(undefined, 'desktop'), violates('oidc_attempt_client_ck'));
    await assert.rejects(attempt(undefined, 'mobile'), violates('oidc_attempt_hash_ck'));
    const x = await attempt();
    await assert.rejects(set(x, `status = 'link_pending'`), /invalid oidc attempt transition/, 'başlatılmış girişim kod değişiminden geçmeden beklemeye geçmez');
    await assert.rejects(set(x, `state_hash = ${h(9)}`), /permission denied/, 'bağlama özetleri api rolüyle değişmez');
    await set(x, `status = 'exchanged'`);
    await assert.rejects(set(x, `status = 'started'`), /invalid oidc attempt transition/, 'geri dönüş yok');
    await assert.rejects(set(x, `status = 'link_pending', id_issuer = '${G}', id_subject = 's'`), violates('oidc_attempt_link_ck'));
    await assert.rejects(
      set(x, `status = 'link_pending', id_issuer = '${G}', id_subject = 's', link_user_id = '${a}'`),
      violates('oidc_attempt_link_email_ck'),
    );
    await assert.rejects(set(x, `status = 'signup_pending'`), violates('oidc_attempt_identity_ck'), 'beklemede kimlik zorunlu');
    await set(x, `status = 'link_pending', id_issuer = '${G}', id_subject = 'sub-x', id_email = 'ayse@example.test', link_user_id = '${a}'`);
    await assert.rejects(set(x, `id_subject = 'baska'`), /identity is immutable/, 'beklemedeki kimlik değişmez');
    await assert.rejects(set(x, `status = 'completed', finished_at = now()`), violates('oidc_attempt_identity_ck'), 'bitişte kimlik silinir');

    // Bağlama kodu yalnız girişime bağlı; diğer amaçlarda girişim yok.
    const otp = (purpose: string, att: string | null) =>
      query(apiUrl, `INSERT INTO identity.otp_challenge (email_normalized, purpose, code_hmac, pepper_version, expires_at, oidc_attempt_id)
                     VALUES ('ayse@example.test', '${purpose}', ${h(7)}, 1, now() + interval '10 minutes', ${att === null ? 'NULL' : `'${att}'`})`);
    await assert.rejects(otp('link_identity', null), violates('otp_challenge_oidc_attempt_ck'));
    await assert.rejects(otp('login', x), violates('otp_challenge_oidc_attempt_ck'));
    await otp('link_identity', x);

    await set(x, `status = 'completed', finished_at = now(), id_issuer = NULL, id_subject = NULL, id_email = NULL, link_user_id = NULL`);
    await assert.rejects(set(x, `status = 'failed'`), /oidc attempt is finished/, 'biten girişim değişmez');

    // Veri dökümü hesabın kimliklerini içerir; başka hesabın kimliği girmez.
    const [doc] = await query<{ d: { authIdentities: { provider: string; subject: string; emailAtLink: string | null }[]; account: { id: string } } }>(
      migratorUrl,
      `SELECT identity.data_export_document('${a}') AS d`,
    );
    assert.equal(doc?.d.account.id, a);
    assert.deepEqual(
      doc?.d.authIdentities.map((i) => [i.provider, i.subject, i.emailAtLink]),
      [['google', 'sub-a', 'ayse@example.test']],
    );

    // Hesap silinince kimlik ve beklemedeki bağlama girişimi gider.
    const y = await attempt();
    await set(y, `status = 'exchanged'`);
    await set(y, `status = 'link_pending', id_issuer = '${G}', id_subject = 'sub-y', id_email = 'ayse@example.test', link_user_id = '${a}'`);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${a}'`);
    const left = await query<{ n: string }>(
      migratorUrl,
      `SELECT (SELECT count(*) FROM identity.auth_identity WHERE user_id = '${a}') + (SELECT count(*) FROM identity.oidc_attempt WHERE id = '${y}') AS n`,
    );
    assert.equal(left[0]?.n, '0');
  } finally {
    await query(migratorUrl, `DELETE FROM identity.oidc_attempt WHERE state_hash = ${h(1)}`).catch(() => undefined);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id IN ('${a}', '${b}')`).catch(() => undefined);
  }
});

test('mobil oturum (SES-M): aile ve token değişmez; tek kök, tekil ardıllık, ardıl yalnız kullanılmış token\'dan ve etkin ailede; iptal kesin; mobil OIDC girişimi state ve misafir taşımaz, bağlama beklemesine geçmez; dökümde mobil oturum var, token yok; hesap silinince gider', async () => {
  const a = await newUser('mobile-a');
  const b = await newUser('mobile-b');
  const h = (n: number) => `'\\x${n.toString(16).padStart(2, '0').repeat(32)}'::bytea`;
  const one = async (url: string, sqlText: string): Promise<string> => (await query<{ id: string }>(url, sqlText))[0]?.id ?? '';
  const family = (user: string, client = 'ios', label = `'Ece''nin telefonu'`) =>
    one(apiUrl, `INSERT INTO identity.refresh_token_family (user_id, client, device_label) VALUES ('${user}', '${client}', ${label}) RETURNING id`);
  const token = (fam: string, hash: number, parent: string | null, expires = "now() + interval '30 days'") =>
    one(
      apiUrl,
      `INSERT INTO identity.refresh_token (family_id, token_hash, parent_id, expires_at)
       VALUES ('${fam}', ${h(hash)}, ${parent === null ? 'NULL' : `'${parent}'`}, ${expires}) RETURNING id`,
    );
  const use = (id: string) => query(apiUrl, `UPDATE identity.refresh_token SET used_at = now() WHERE id = '${id}'`);
  const live = async (fam: string, user: string): Promise<boolean> =>
    (await query<{ live: boolean }>(migratorUrl, `SELECT identity.refresh_family_is_live('${fam}', '${user}') AS live`))[0]?.live === true;
  try {
    await assert.rejects(family(a, 'web'), violates('refresh_token_family_client_ck'));
    await assert.rejects(family(a, 'ios', `'${'x'.repeat(61)}'`), violates('refresh_token_family_label_ck'));
    const f = await family(a);
    const f2 = await family(b, 'android', 'NULL');

    await assert.rejects(token(f, 1, null, "now() + interval '31 days'"), violates('refresh_token_expiry_ck'), 'refresh en çok 30 gün');
    const r1 = await token(f, 1, null);
    assert.equal(await live(f, a), true);
    assert.equal(await live(f, b), false, 'aile yalnız sahibinin');
    await assert.rejects(token(f, 2, null), /already has a root/, 'ailenin tek kökü var');
    await assert.rejects(token(f, 2, r1), /parent must be a used token/, 'kullanılmamış token ardıl doğurmaz');
    await use(r1);
    assert.equal(await live(f, a), false, 'kullanılmamış token yoksa aile yenilenemez');
    const r2 = await token(f, 2, r1);
    await assert.rejects(token(f, 3, r1), violates('refresh_token_parent_uq'), 'tekil ardıllık (SES-05)');
    const root2 = await token(f2, 4, null);
    await query(apiUrl, `UPDATE identity.refresh_token SET used_at = now() WHERE id = '${root2}'`);
    await assert.rejects(token(f, 5, root2), /parent must be a used token of the same family/, 'başka ailenin token\'ından ardıl doğmaz');
    await assert.rejects(token(f2, 2, root2), violates('refresh_token_hash_uq'));
    await assert.rejects(use(r1), /refresh token is immutable/, 'kullanım zamanı bir kez yazılır');
    await assert.rejects(query(apiUrl, `UPDATE identity.refresh_token SET token_hash = ${h(9)} WHERE id = '${r2}'`), /permission denied/);
    await assert.rejects(query(apiUrl, `UPDATE identity.refresh_token_family SET device_label = 'x' WHERE id = '${f}'`), /permission denied/);
    await assert.rejects(query(apiUrl, `DELETE FROM identity.refresh_token WHERE id = '${r2}'`), /permission denied/);
    await assert.rejects(query(apiUrl, `DELETE FROM identity.refresh_token_family WHERE id = '${f}'`), /permission denied/);
    assert.equal(await live(f, a), true);

    // İptal: neden zorunlu ve listeden; kesin; iptal edilen ailede token doğmaz.
    await assert.rejects(query(apiUrl, `UPDATE identity.refresh_token_family SET revoked_at = now() WHERE id = '${f}'`), violates('refresh_token_family_revoke_ck'));
    await assert.rejects(
      query(apiUrl, `UPDATE identity.refresh_token_family SET revoked_at = now(), revoke_reason = 'bored' WHERE id = '${f}'`),
      violates('refresh_token_family_revoke_ck'),
    );
    await use(r2);
    await query(apiUrl, `UPDATE identity.refresh_token_family SET revoked_at = now(), revoke_reason = 'reuse_detected' WHERE id = '${f}'`);
    await assert.rejects(token(f, 6, r2), /family is not active/, 'iptal edilen ailede ardıl yok');
    await assert.rejects(
      query(apiUrl, `UPDATE identity.refresh_token_family SET revoked_at = now(), revoke_reason = 'logout' WHERE id = '${f}'`),
      /family is revoked/,
    );
    assert.equal(await live(f, a), false);

    // Mobil OIDC girişimi: state ve tarayıcı bağlaması yok; misafir yok; bağlama beklemesi yok. Web'de özetler zorunlu.
    const attempt = (client: string, state: string, binding: string, guest = 'NULL') =>
      one(
        apiUrl,
        `INSERT INTO identity.oidc_attempt (provider, client, state_hash, binding_hash, nonce_hash, guest_member_id, expires_at)
         VALUES ('apple', '${client}', ${state}, ${binding}, ${h(3)}, ${guest}, now() + interval '10 minutes') RETURNING id`,
      );
    await assert.rejects(attempt('web', 'NULL', h(2)), violates('oidc_attempt_hash_ck'));
    await assert.rejects(attempt('web', h(1), 'NULL'), violates('oidc_attempt_hash_ck'));
    await assert.rejects(attempt('mobile', 'NULL', h(2)), violates('oidc_attempt_hash_ck'));
    await assert.rejects(attempt('mobile', 'NULL', 'NULL', `'${a}'`), violates('oidc_attempt_mobile_ck'));
    const m = await attempt('mobile', 'NULL', 'NULL');
    await query(apiUrl, `UPDATE identity.oidc_attempt SET status = 'exchanged' WHERE id = '${m}'`);
    await assert.rejects(
      query(
        apiUrl,
        `UPDATE identity.oidc_attempt SET status = 'link_pending', id_issuer = 'https://appleid.apple.com', id_subject = 's',
           id_email = 'mobile@example.test', link_user_id = '${a}' WHERE id = '${m}'`,
      ),
      violates('oidc_attempt_mobile_ck'),
    );
    await query(
      apiUrl,
      `UPDATE identity.oidc_attempt SET status = 'signup_pending', id_issuer = 'https://appleid.apple.com', id_subject = 's',
         id_email = 'mobile@example.test' WHERE id = '${m}'`,
    );

    // Döküm: platform, cihaz adı, zamanlar ve iptal; token ve özet yok. Başka hesabın ailesi girmez.
    const [doc] = await query<{ d: { mobileSessions: Record<string, unknown>[] } }>(migratorUrl, `SELECT identity.data_export_document('${a}') AS d`);
    assert.equal(doc?.d.mobileSessions.length, 1);
    const ms = doc?.d.mobileSessions[0] ?? {};
    assert.deepEqual(Object.keys(ms).sort(), ['client', 'createdAt', 'deviceLabel', 'lastRefreshedAt', 'revokeReason', 'revokedAt']);
    assert.equal(ms.client, 'ios');
    assert.equal(ms.deviceLabel, "Ece'nin telefonu");
    assert.equal(ms.revokeReason, 'reuse_detected');

    // Hesap silinince aileler ve token'lar gider.
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${a}'`);
    const left = await query<{ n: string }>(
      migratorUrl,
      `SELECT (SELECT count(*) FROM identity.refresh_token_family WHERE user_id = '${a}')
            + (SELECT count(*) FROM identity.refresh_token WHERE family_id = '${f}') AS n`,
    );
    assert.equal(left[0]?.n, '0');
  } finally {
    await query(migratorUrl, `DELETE FROM identity.oidc_attempt WHERE nonce_hash = ${h(3)} AND provider = 'apple'`).catch(() => undefined);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id IN ('${a}', '${b}')`).catch(() => undefined);
  }
});

test('denetim bariyerleri: plan ve oylama yazması yalnız organizatörde, üye kilitleyebilir (D-03); misafir e-postası okunmaz (D-04)', async () => {
  const a = await newUser('barrier-org');
  const b = await newUser('barrier-mate');
  const x = await newUser('barrier-out');
  const t = await ownerTrip(a, 'planning');
  try {
    const one = async (sqlText: string): Promise<string> => (await query<{ id: string }>(migratorUrl, sqlText))[0]?.id ?? '';
    const mate = await one(
      `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES (uuidv7(), '${t.trip}', '${b}', 'Deniz', 'member', 'going') RETURNING id`,
    );
    await one(
      `INSERT INTO trips.trip_member (id, trip_id, display_name, role, guest_email_normalized) VALUES (uuidv7(), '${t.trip}', 'Mert', 'guest', 'mert@example.test') RETURNING id`,
    );
    const poll = await one(
      `INSERT INTO trips.poll (id, trip_id, type, created_by_member_id) VALUES (uuidv7(), '${t.trip}', 'date', '${t.member}') RETURNING id`,
    );
    const as = <T extends pg.QueryResultRow>(user: string, sqlText: string) => asTripUser(user, null, (c) => c.query<T>(sqlText));

    // D-04: üye listesi okunur; misafir e-postası ve doğrulama zamanı, geniş seçim dahil, okunmaz.
    assert.equal((await as(b, `SELECT id, display_name, role FROM trips.trip_member WHERE trip_id = '${t.trip}'`)).rowCount, 3);
    await assert.rejects(as(b, `SELECT guest_email_normalized FROM trips.trip_member WHERE trip_id = '${t.trip}'`), /permission denied/);
    await assert.rejects(as(b, `SELECT guest_email_verified_at FROM trips.trip_member WHERE trip_id = '${t.trip}'`), /permission denied/);
    await assert.rejects(as(b, `SELECT * FROM trips.trip_member WHERE trip_id = '${t.trip}'`), /permission denied/);

    // D-03, plan: üye satırı kilitler (sıralama), yazamaz; organizatör yazar; plan dışı kullanıcı görmez.
    assert.equal((await as(b, `SELECT 1 FROM trips.trip WHERE id = '${t.trip}' FOR UPDATE`)).rowCount, 1);
    await assert.rejects(as(b, `UPDATE trips.trip SET title = 'Ele geçirildi' WHERE id = '${t.trip}'`), /row-level security/);
    await assert.rejects(
      as(b, `UPDATE trips.trip SET status = 'cancelled', cancel_reason = 'x', version = version + 1 WHERE id = '${t.trip}'`),
      /row-level security/,
    );
    assert.equal((await as(x, `UPDATE trips.trip SET title = 'Dışarıdan' WHERE id = '${t.trip}'`)).rowCount, 0);
    assert.equal((await as(a, `UPDATE trips.trip SET title = 'Yeni ad', version = version + 1 WHERE id = '${t.trip}'`)).rowCount, 1);
    await assert.rejects(
      as(b, `INSERT INTO trips.trip_status_transition (trip_id, from_status, to_status, actor_kind, actor_member_id)
             VALUES ('${t.trip}', 'planning', 'cancelled', 'member', '${mate}')`),
      /row-level security/,
    );

    // D-03, oylama: üye oylamayı kilitler (oy tetikleyicisi FOR SHARE), açamaz, kapatamaz, oluşturamaz; seçenek
    // eklemesindeki sürüm artışı yalnız dar fonksiyonla ve yalnız açık oylamada.
    assert.equal((await as(b, `SELECT 1 FROM trips.poll WHERE id = '${poll}' FOR SHARE`)).rowCount, 1);
    await assert.rejects(as(b, `UPDATE trips.poll SET closes_at = now() + interval '1 day' WHERE id = '${poll}'`), /row-level security/);
    await assert.rejects(as(b, `UPDATE trips.poll SET version = version + 1 WHERE id = '${poll}'`), /row-level security/);
    await assert.rejects(
      as(b, `INSERT INTO trips.poll (id, trip_id, type, created_by_member_id) VALUES (uuidv7(), '${t.trip}', 'plan', '${mate}')`),
      /row-level security/,
    );
    const touch = async (user: string) => (await as<{ v: number | null }>(user, `SELECT trips.touch_poll('${poll}') AS v`)).rows[0]?.v ?? null;
    assert.equal(await touch(b), 2);
    assert.equal(await touch(x), null, 'plan dışı kullanıcı');
    assert.equal((await as(a, `UPDATE trips.poll SET closes_at = now() + interval '2 days', version = version + 1 WHERE id = '${poll}'`)).rowCount, 1);
    await query(migratorUrl, `UPDATE trips.poll SET status = 'closed', closed_at = now(), closed_by = 'member', closed_by_member_id = '${t.member}' WHERE id = '${poll}'`);
    assert.equal(await touch(b), null, 'kapalı oylama');
    await assert.rejects(query(workerUrl, `SELECT trips.touch_poll('${poll}')`), /permission denied/);
  } finally {
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${t.trip}'`);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id IN ('${a}', '${b}', '${x}')`);
  }
});

test('fonksiyon yetkileri (D-07): uygulama şemalarında PUBLIC yürütme yok, sahip yetkili her fonksiyonda sabit search_path', async () => {
  const schemas = "('assistant', 'catalog', 'geo', 'identity', 'ledger', 'media', 'notifications', 'outbound', 'platform', 'radar', 'research', 'trips', 'weather')";
  const open = await query<{ f: string }>(
    migratorUrl,
    `SELECT p.oid::regprocedure::text AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ${schemas}
        AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))
      ORDER BY 1`,
  );
  assert.deepEqual(open, [], 'PUBLIC yürütebilir');
  const unpinned = await query<{ f: string }>(
    migratorUrl,
    `SELECT p.oid::regprocedure::text AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ${schemas} AND p.prosecdef
        AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')
      ORDER BY 1`,
  );
  assert.deepEqual(unpinned, [], 'search_path sabit değil');
  // Sahip rolün varsayılan fonksiyon yetkisi PUBLIC'e yürütme vermez (yeni fonksiyonlar kapalı doğar).
  const defaults = await query<{ public_exec: boolean }>(
    migratorUrl,
    `SELECT EXISTS (SELECT 1 FROM aclexplode(d.defaclacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec
       FROM pg_default_acl d JOIN pg_roles r ON r.oid = d.defaclrole
      WHERE r.rolname = current_user AND d.defaclobjtype = 'f' AND d.defaclnamespace = 0`,
  );
  assert.deepEqual(defaults, [{ public_exec: false }]);
});

test('grup planı (GRP-01 AC3, GRP-06/07): aktif plan sınırı 20, eşzamanlı eklemede de; seçenek sınırları 10 ve 8', async () => {
  const u = await newUser('trip-limit');
  const trips: string[] = [];
  for (let i = 0; i < 19; i += 1) trips.push((await ownerTrip(u)).trip);
  // Biten ve iptal edilen plan sayılmaz.
  const done = await ownerTrip(u, 'planning');
  await query(migratorUrl, `UPDATE trips.trip SET status = 'cancelled', cancel_reason = 'x' WHERE id = '${done.trip}'`);
  trips.push(done.trip);

  // İki eşzamanlı oluşturma: ikincisi kullanıcı satırında bekler, birinci COMMIT edince sınırı görür.
  const first = new pg.Client({ connectionString: migratorUrl });
  const second = new pg.Client({ connectionString: migratorUrl });
  await first.connect();
  await second.connect();
  try {
    const open = async (c: pg.Client) => {
      await c.query('BEGIN');
      const [t] = (await c.query<{ id: string }>(`INSERT INTO trips.trip (id, title, created_by_user_id) VALUES (uuidv7(), 'Yarış', $1) RETURNING id`, [u])).rows;
      trips.push(t?.id ?? '');
      return t?.id ?? '';
    };
    const t1 = await open(first);
    const t2 = await open(second);
    await first.query(`INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), $1, $2, 'Org', 'organizer')`, [t1, u]);
    // Ret, COMMIT yanıtından önce gelebilir; dinleyici bu yüzden sorguyla birlikte bağlanır.
    const blocked = assert.rejects(
      second.query(`INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), $1, $2, 'Org', 'organizer')`, [t2, u]),
      violates('trip_active_limit_ck'),
    );
    await first.query('COMMIT');
    await blocked;
    await second.query('ROLLBACK');
  } finally {
    await first.end();
    await second.end();
  }
  // Üye ya da ortak organizatör olarak katılım sınıra girmez.
  const other = await newUser('trip-limit-other');
  const foreign = await ownerTrip(other);
  trips.push(foreign.trip);
  await query(migratorUrl, `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${foreign.trip}', '${u}', 'Üye', 'member')`);

  // Seçenek sınırları: tarih 10, plan 8 (kaldırılan seçenek sayılmaz).
  const { trip, member } = await ownerTrip(other);
  trips.push(trip);
  const [datePoll] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.poll (id, trip_id, type, created_by_member_id) VALUES (uuidv7(), '${trip}', 'date', '${member}') RETURNING id`,
  );
  const dateOption = (day: number) =>
    `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
     VALUES ('${datePoll?.id}', '${trip}', 'date', date '2027-05-01' + ${day}, date '2027-05-02' + ${day}, '${member}')`;
  // Aynı tarih aralığı iki kez olmaz; aralık en çok 31 gün (sınır dolmadan sınanır, tetikleyici önce çalışır).
  await query(migratorUrl, dateOption(0));
  await assert.rejects(query(migratorUrl, dateOption(0)), violates('poll_option_dates_uq'));
  await assert.rejects(
    query(
      migratorUrl,
      `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
       VALUES ('${datePoll?.id}', '${trip}', 'date', '2027-05-01', '2027-06-15', '${member}')`,
    ),
    violates('poll_option_kind_ck'),
  );
  for (let i = 1; i < 10; i += 1) await query(migratorUrl, dateOption(i));
  await assert.rejects(query(migratorUrl, dateOption(10)), violates('poll_option_limit_ck'));
  await query(migratorUrl, `UPDATE trips.poll_option SET removed_at = now() WHERE poll_id = '${datePoll?.id}' AND start_date = '2027-05-01'`);
  await query(migratorUrl, dateOption(10));
  await seed();
  // Plan sınırı için dokuz ayrı tesis gerekir; sentetik tohumda yedi var. İki taslak kopya eklenir (tohum siler).
  await query(
    migratorUrl,
    `INSERT INTO catalog.place (region_id, district_id, category, subtype, name, slug, location, is_synthetic, created_by_admin_id)
     SELECT region_id, district_id, category, subtype, 'Kopya ' || n, slug || '-kopya-' || n, location, true, created_by_admin_id
       FROM catalog.place, generate_series(1, 2) n WHERE id = '${S.placeCamp}'`,
  );
  const places = await query<{ id: string }>(migratorUrl, 'SELECT id FROM catalog.place WHERE is_synthetic ORDER BY id LIMIT 9');
  assert.ok(places.length >= 9, 'sentetik tesis sayısı yetmiyor');
  const [planPoll] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.poll (id, trip_id, type, created_by_member_id) VALUES (uuidv7(), '${trip}', 'plan', '${member}') RETURNING id`,
  );
  const planOption = (place: string) =>
    `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, place_id, plan_snapshot, snapshot_taken_at, added_by_member_id)
     VALUES ('${planPoll?.id}', '${trip}', 'plan', '${place}', '{"placeName":"x"}', now(), '${member}')`;
  for (const p of places.slice(0, 8)) await query(migratorUrl, planOption(p.id));
  await assert.rejects(query(migratorUrl, planOption(places[8]?.id ?? '')), violates('poll_option_limit_ck'));
  // Seçenek kendi oylamasının türünde: plan oylamasına tarih seçeneği giremez.
  await assert.rejects(
    query(
      migratorUrl,
      `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
       VALUES ('${planPoll?.id}', '${trip}', 'date', '2027-05-01', '2027-05-02', '${member}')`,
    ),
    violates('poll_option_poll_type_fk'),
  );
  // Üyeye bağlı anahtarlar COMMIT'e ertelendi; tek başına üye silmek yine reddedilir.
  await assert.rejects(query(migratorUrl, `DELETE FROM trips.trip_member WHERE id = '${member}'`), /foreign key constraint/);
  // Sentetik tohum yeniden çalışınca sentetik tesise bağlı seçenekler gider, plan kalır.
  await seed();
  const [left] = await query<{ n: string }>(migratorUrl, `SELECT count(*)::text AS n FROM trips.poll_option WHERE poll_id = '${planPoll?.id}'`);
  assert.equal(left?.n, '0');
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = ANY('{${trips.join(',')}}'::uuid[])`);
});

/** Davet token'ının hash'i (bytea literali; migrator sorgusu parametresiz). */
const inviteHash = (token: string): Buffer => createHash('sha256').update(token, 'utf8').digest();
const hexBytes = (b: Buffer): string => `decode('${b.toString('hex')}', 'hex')`;

test('davet (GRP-02): yalnız organizatörler okur, üretir, iptal eder; hash okunamaz; değişmezler; tek yönlü iptal', async () => {
  const a = await newUser('inv-a');
  const b = await newUser('inv-b');
  const stranger = await newUser('inv-c');
  const { trip, member } = await ownerTrip(a, 'planning');
  const [mb] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${trip}', '${b}', 'Banu', 'member') RETURNING id`,
  );
  const memberB = mb?.id ?? '';
  const insert = `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at)
                  VALUES ($1, $2, $3, $4, now() + interval '14 days')`;
  const id1 = randomUUID();
  // Meşru üretim: organizatör, kendi üyeliğiyle; RETURNING'siz.
  await asTripUser(a, null, (c) => c.query(insert, [id1, trip, inviteHash('t1'), member]));
  const seen = await asTripUser(a, null, (c) => c.query('SELECT id, use_count, revoked_at FROM trips.trip_invite'));
  assert.deepEqual(seen.rows, [{ id: id1, use_count: 0, revoked_at: null }]);
  for (const col of ['token_hash', 'purpose']) {
    await assert.rejects(asTripUser(a, null, (c) => c.query(`SELECT ${col} FROM trips.trip_invite`)), /permission denied/, col);
  }
  // Üye ve yabancı görmez; bağlamsız istek boş.
  for (const u of [b, stranger, null]) {
    const n = await asTripUser(u, null, (c) => c.query<{ n: string }>('SELECT count(*)::text AS n FROM trips.trip_invite'));
    assert.equal(n.rows[0]?.n, '0', String(u));
  }
  // Üye, yabancı ve başkası adına üretim reddedilir (ikinci bariyer).
  const denied: [string | null, unknown[]][] = [
    [b, [randomUUID(), trip, inviteHash('t2'), memberB]],
    [stranger, [randomUUID(), trip, inviteHash('t3'), member]],
    [a, [randomUUID(), trip, inviteHash('t4'), memberB]],
    [null, [randomUUID(), trip, inviteHash('t5'), member]],
  ];
  for (const [u, params] of denied) {
    await assert.rejects(asTripUser(u, null, (c) => c.query(insert, params)), /row-level security/, String(u));
  }
  // api sayaç, iptal ve amaç sütunlarını ekleyemez; silemez.
  await assert.rejects(
    asTripUser(a, null, (c) =>
      c.query(
        `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, use_count)
         VALUES ($1, $2, $3, $4, now() + interval '1 day', 1)`,
        [randomUUID(), trip, inviteHash('t6'), member],
      ),
    ),
    /permission denied/,
  );
  await assert.rejects(asTripUser(a, null, (c) => c.query('DELETE FROM trips.trip_invite WHERE id = $1', [id1])), /permission denied/);
  await assert.rejects(
    asTripUser(a, null, (c) => c.query('UPDATE trips.trip_invite SET max_uses = 1 WHERE id = $1', [id1])),
    /permission denied/,
  );
  // Üye iptal edemez (satır görünmez); organizatör başkası adına iptal edemez.
  const byMember = await asTripUser(b, null, (c) =>
    c.query('UPDATE trips.trip_invite SET revoked_at = now(), revoked_by_member_id = $2 WHERE id = $1', [id1, memberB]),
  );
  assert.equal(byMember.rowCount, 0);
  await assert.rejects(
    asTripUser(a, null, (c) =>
      c.query('UPDATE trips.trip_invite SET revoked_at = now(), revoked_by_member_id = $2 WHERE id = $1', [id1, memberB]),
    ),
    /row-level security/,
  );
  // Organizatör iptal eder; zaman veritabanı saatidir (istemcinin verdiği tarih yok sayılır).
  await asTripUser(a, null, (c) =>
    c.query(`UPDATE trips.trip_invite SET revoked_at = '2000-01-01', revoked_by_member_id = $2 WHERE id = $1`, [id1, member]),
  );
  const [revoked] = await query<{ fresh: boolean; by: string }>(
    migratorUrl,
    `SELECT revoked_at > now() - interval '1 minute' AS fresh, revoked_by_member_id AS by FROM trips.trip_invite WHERE id = '${id1}'`,
  );
  assert.deepEqual(revoked, { fresh: true, by: member });
  // İptal tek yönlü ve kesin: sahip rol bile geri alamaz ya da değiştiremez.
  await assert.rejects(
    query(migratorUrl, `UPDATE trips.trip_invite SET revoked_at = NULL, revoked_by_member_id = NULL WHERE id = '${id1}'`),
    violates('trip_invite_revoked_final_ck'),
  );
  await assert.rejects(
    query(migratorUrl, `UPDATE trips.trip_invite SET revoked_at = now() - interval '1 day' WHERE id = '${id1}'`),
    violates('trip_invite_revoked_final_ck'),
  );
  // Değişmezler ve sayaç adımı (sahip rolde de).
  const id2 = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses)
     VALUES ('${id2}', '${trip}', ${hexBytes(inviteHash('t7'))}, '${member}', now() + interval '1 day', 2)`,
  );
  for (const set of [
    `token_hash = ${hexBytes(inviteHash('t8'))}`,
    `expires_at = expires_at + interval '1 day'`,
    'max_uses = 3',
    `created_by_member_id = '${memberB}'`,
    'created_at = created_at - interval \'1 day\'',
  ]) {
    await assert.rejects(query(migratorUrl, `UPDATE trips.trip_invite SET ${set} WHERE id = '${id2}'`), violates('trip_invite_immutable_ck'), set);
  }
  await assert.rejects(
    query(migratorUrl, `UPDATE trips.trip_invite SET use_count = 2 WHERE id = '${id2}'`),
    violates('trip_invite_use_count_step_ck'),
  );
  await query(migratorUrl, `UPDATE trips.trip_invite SET use_count = 1 WHERE id = '${id2}'`);
  await query(migratorUrl, `UPDATE trips.trip_invite SET use_count = 2 WHERE id = '${id2}'`);
  await assert.rejects(
    query(migratorUrl, `UPDATE trips.trip_invite SET use_count = 3 WHERE id = '${id2}'`),
    violates('trip_invite_use_count_ck'),
  );
  // Satır kısıtları.
  const bad = (cols: string, vals: string) =>
    query(migratorUrl, `INSERT INTO trips.trip_invite (id, trip_id, created_by_member_id, ${cols}) VALUES (uuidv7(), '${trip}', '${member}', ${vals})`);
  const h = () => hexBytes(inviteHash(randomUUID()));
  await assert.rejects(bad('token_hash, expires_at', `${h()}, now() + interval '61 days'`), violates('trip_invite_expiry_ck'));
  await assert.rejects(bad('token_hash, expires_at', `${h()}, now()`), violates('trip_invite_expiry_ck'));
  await assert.rejects(bad('token_hash, expires_at, max_uses', `${h()}, now() + interval '1 day', 31`), violates('trip_invite_max_uses_ck'));
  await assert.rejects(bad('token_hash, expires_at, max_uses', `${h()}, now() + interval '1 day', 0`), violates('trip_invite_max_uses_ck'));
  await assert.rejects(bad('token_hash, expires_at', `decode('00', 'hex'), now() + interval '1 day'`), violates('trip_invite_token_hash_ck'));
  await assert.rejects(bad('token_hash, expires_at, purpose', `${h()}, now() + interval '1 day', 'login'`), violates('trip_invite_purpose_ck'));
  await assert.rejects(bad('token_hash, expires_at', `${hexBytes(inviteHash('t7'))}, now() + interval '1 day'`), violates('trip_invite_token_hash_uq'));
  await assert.rejects(
    bad('token_hash, expires_at, revoked_at', `${h()}, now() + interval '1 day', now()`),
    violates('trip_invite_revoked_ck'),
  );
  // worker davetlere erişemez.
  await assert.rejects(query(workerUrl, 'SELECT id FROM trips.trip_invite'), /permission denied/);
  await assert.rejects(query(workerUrl, `SELECT * FROM trips.invite_preview(decode('00', 'hex'))`), /permission denied/);
});

test('davet (GRP-02 AC4–AC6): önizleme yalnız geçerli davette dar satır döner; etkin sınır 10, eşzamanlıda da; katılım FK', async () => {
  const a = await newUser('inv-prev');
  const { trip, member } = await ownerTrip(a, 'planning');
  await query(migratorUrl, `UPDATE trips.trip SET region_hint_id = '${S.regionSapancaKartepe}', date_window = '[2027-05-15,2027-05-17)' WHERE id = '${trip}'`);
  const make = async (token: string, extra = '', values = '') => {
    await query(
      migratorUrl,
      `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, created_at, expires_at${extra})
       VALUES (uuidv7(), '${trip}', ${hexBytes(inviteHash(token))}, '${member}', ${values || "now(), now() + interval '1 day'"})`,
    );
  };
  const previewAs = (token: string) =>
    asTripUser(null, null, (c) => c.query<{ is_full: boolean }>(`SELECT * FROM trips.invite_preview($1)`, [inviteHash(token)]));
  await make('ok');
  const ok = await previewAs('ok');
  assert.equal(ok.rows.length, 1);
  assert.deepEqual(
    ok.fields.map((f) => f.name),
    ['invite_id', 'trip_id', 'title', 'region_name', 'window_start', 'window_end', 'status', 'is_full', 'trip_version'],
    'üye adı ve sayısı yok',
  );
  const row = ok.rows[0] as { title: string; region_name: string; status: string; is_full: boolean };
  assert.deepEqual([row.title, row.region_name, row.status, row.is_full], ['Test planı', 'Sapanca–Kartepe', 'planning', false]);
  await make('expired', '', "now() - interval '20 days', now() - interval '1 day'");
  await make('used', ', max_uses, use_count', "now(), now() + interval '1 day', 1, 1");
  await make('revoked', ', revoked_at, revoked_by_member_id', `now(), now() + interval '1 day', now(), '${member}'`);
  for (const t of ['expired', 'used', 'revoked', 'never']) assert.equal((await previewAs(t)).rows.length, 0, t);
  // Dolu plan önizlenir (AC4); kapanmış ya da silinmiş plan önizlenmez.
  await query(migratorUrl, `UPDATE trips.trip SET active_member_count = max_members WHERE id = '${trip}'`);
  assert.equal((await previewAs('ok')).rows[0]?.is_full, true);
  await query(migratorUrl, `UPDATE trips.trip SET active_member_count = 1 WHERE id = '${trip}'`);
  await query(migratorUrl, `UPDATE trips.trip SET deleted_at = now() WHERE id = '${trip}'`);
  assert.equal((await previewAs('ok')).rows.length, 0);
  await query(migratorUrl, `UPDATE trips.trip SET deleted_at = NULL WHERE id = '${trip}'`);
  await query(migratorUrl, `UPDATE trips.trip SET status = 'cancelled', cancel_reason = 'x' WHERE id = '${trip}'`);
  assert.equal((await previewAs('ok')).rows.length, 0);

  // Etkin sınır 10: iptal edilen ve süresi dolan sayılmaz; iki eşzamanlı ekleme plan satırında sıralanır.
  const limited = await ownerTrip(a, 'planning');
  const insertLimited = (c: pg.Client | null, token: string) => {
    const text = `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at)
                  VALUES (uuidv7(), '${limited.trip}', ${hexBytes(inviteHash(token))}, '${limited.member}', now() + interval '1 day')`;
    return c ? c.query(text) : query(migratorUrl, text);
  };
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, created_at, expires_at, revoked_at, revoked_by_member_id)
     VALUES (uuidv7(), '${limited.trip}', ${hexBytes(inviteHash(randomUUID()))}, '${limited.member}', now(), now() + interval '1 day', now(), '${limited.member}'),
            (uuidv7(), '${limited.trip}', ${hexBytes(inviteHash(randomUUID()))}, '${limited.member}', now() - interval '3 days', now() - interval '1 day', NULL, NULL)`,
  );
  for (let i = 0; i < 9; i += 1) await insertLimited(null, randomUUID());
  const first = new pg.Client({ connectionString: migratorUrl });
  const second = new pg.Client({ connectionString: migratorUrl });
  await first.connect();
  await second.connect();
  try {
    await first.query('BEGIN');
    await second.query('BEGIN');
    await insertLimited(first, randomUUID());
    // Ret, COMMIT yanıtından önce gelebilir; dinleyici bu yüzden sorguyla birlikte bağlanır.
    const blocked = assert.rejects(insertLimited(second, randomUUID()), violates('trip_invite_active_limit_ck'));
    await first.query('COMMIT');
    await blocked;
    await second.query('ROLLBACK');
  } finally {
    await first.end();
    await second.end();
  }
  const [n] = await query<{ n: number }>(
    migratorUrl,
    `SELECT count(*)::int AS n FROM trips.trip_invite WHERE trip_id = '${limited.trip}' AND revoked_at IS NULL AND expires_at > now()`,
  );
  assert.equal(n?.n, 10);

  // Katılım FK'si (0014 notu): üye satırı yalnız aynı planın davetine bağlanır.
  const [foreignInvite] = await query<{ id: string }>(
    migratorUrl,
    `SELECT id FROM trips.trip_invite WHERE trip_id = '${limited.trip}' LIMIT 1`,
  );
  const joiner = await newUser('inv-join');
  await assert.rejects(
    query(
      migratorUrl,
      `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, joined_via_invite_id)
       VALUES (uuidv7(), '${trip}', '${joiner}', 'Katılan', 'member', '${foreignInvite?.id}')`,
    ),
    violates('trip_member_joined_via_invite_fk'),
  );
  // Plan silinince davetler de silinir (CASCADE; üyeye bağlı FK'ler ertelenmiş).
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN ('${trip}', '${limited.trip}')`);
  const [left] = await query<{ n: number }>(
    migratorUrl,
    `SELECT count(*)::int AS n FROM trips.trip_invite WHERE trip_id IN ('${trip}', '${limited.trip}')`,
  );
  assert.equal(left?.n, 0);
});

/** Katılım testleri: api rolüyle, istenen aktör bağlamında tek transaction. */
async function asJoiner<T>(kind: 'anonymous' | 'user' | 'guest' | null, userId: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: apiUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    if (kind !== null) {
      await client.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.user_id', $2, true)", [kind, userId ?? '']);
    }
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

interface JoinRow {
  outcome: string;
  trip_id: string | null;
  member_id: string | null;
  member_role: string | null;
}
const joinSql = 'SELECT outcome, trip_id, member_id, member_role FROM trips.join_trip($1, $2, $3, $4)';

test('katılım (GRP-03): tek fonksiyon; misafir ve kullanıcı; sayaçlar birer artar; zaten üye sayılmaz; geçersizler ayırt edilmez', async () => {
  const org = await newUser('join-org');
  const joiner = await newUser('join-user');
  const { trip, member } = await ownerTrip(org, 'planning');
  const token = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses)
     VALUES (uuidv7(), '${trip}', ${hexBytes(inviteHash(token))}, '${member}', now() + interval '1 day', 3)`,
  );
  const [before] = await query<{ version: number }>(migratorUrl, `SELECT version FROM trips.trip WHERE id = '${trip}'`);
  const guestId = randomUUID();
  const g = await asJoiner('anonymous', null, (c) => c.query<JoinRow>(joinSql, [inviteHash(token), guestId, 'Mert', 'mert@example.test']));
  assert.deepEqual(g.rows, [{ outcome: 'joined', trip_id: trip, member_id: guestId, member_role: 'guest' }]);
  const [row] = await query<{ role: string; user_id: string | null; joined: boolean; email: string; rsvp: string }>(
    migratorUrl,
    `SELECT m.role, m.user_id, m.joined_via_invite_id = i.id AS joined, m.guest_email_normalized AS email, m.rsvp
       FROM trips.trip_member m JOIN trips.trip_invite i ON i.trip_id = m.trip_id WHERE m.id = '${guestId}'`,
  );
  assert.deepEqual(row, { role: 'guest', user_id: null, joined: true, email: 'mert@example.test', rsvp: 'pending' });

  // Kullanıcı üye olur; ikinci kez katılım yeni üye açmaz ve sayacı tüketmez (AC4).
  const userMember = randomUUID();
  const u1 = await asJoiner('user', joiner, (c) => c.query<JoinRow>(joinSql, [inviteHash(token), userMember, 'Banu', null]));
  assert.deepEqual(u1.rows[0], { outcome: 'joined', trip_id: trip, member_id: userMember, member_role: 'member' });
  const u2 = await asJoiner('user', joiner, (c) => c.query<JoinRow>(joinSql, [inviteHash(token), randomUUID(), 'Banu', null]));
  assert.deepEqual(u2.rows[0], { outcome: 'already_member', trip_id: trip, member_id: userMember, member_role: 'member' });
  // Organizatör de "zaten üye" alır; rolü döner.
  const o = await asJoiner('user', org, (c) => c.query<JoinRow>(joinSql, [inviteHash(token), randomUUID(), 'Org', null]));
  assert.deepEqual(o.rows[0], { outcome: 'already_member', trip_id: trip, member_id: member, member_role: 'organizer' });
  const [after] = await query<{ use_count: number; active: number; version: number }>(
    migratorUrl,
    `SELECT i.use_count, t.active_member_count AS active, t.version
       FROM trips.trip t JOIN trips.trip_invite i ON i.trip_id = t.id WHERE t.id = '${trip}'`,
  );
  assert.deepEqual(after, { use_count: 2, active: 3, version: (before?.version ?? 0) + 2 });

  // Bağlam kuralları: kullanıcı e-posta veremez; bağlamsız çağrı reddedilir; worker çağıramaz.
  await assert.rejects(
    asJoiner('user', joiner, (c) => c.query(joinSql, [inviteHash(token), randomUUID(), 'Banu', 'x@example.test'])),
    /katılım bağlamı geçersiz/,
  );
  await assert.rejects(asJoiner(null, null, (c) => c.query(joinSql, [inviteHash(token), randomUUID(), 'Ali', null])), /katılım bağlamı yok/);
  await assert.rejects(query(workerUrl, `SELECT * FROM trips.join_trip(decode('00', 'hex'), uuidv7(), 'Ali', NULL)`), /permission denied/);
  // Ad kuralı üye satırının kısıtıyla (ikinci bariyer).
  await assert.rejects(
    asJoiner('anonymous', null, (c) => c.query(joinSql, [inviteHash(token), randomUUID(), ' A', null])),
    violates('trip_member_name_ck'),
  );

  // Son kullanım hakkı: eşzamanlı iki katılımdan biri katılır, diğeri geçersiz görür (davet satırı kilidi).
  const first = new pg.Client({ connectionString: apiUrl });
  const second = new pg.Client({ connectionString: apiUrl });
  await first.connect();
  await second.connect();
  try {
    for (const c of [first, second]) {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.actor_kind', 'anonymous', true)");
    }
    const a = await first.query<JoinRow>(joinSql, [inviteHash(token), randomUUID(), 'Yarış A', null]);
    const pending = second.query<JoinRow>(joinSql, [inviteHash(token), randomUUID(), 'Yarış B', null]);
    await first.query('COMMIT');
    const b = await pending;
    await second.query('COMMIT');
    assert.deepEqual([a.rows[0]?.outcome, b.rows[0]?.outcome], ['joined', 'unavailable']);
  } finally {
    await first.end();
    await second.end();
  }
  const [used] = await query<{ use_count: number }>(migratorUrl, `SELECT use_count FROM trips.trip_invite WHERE trip_id = '${trip}'`);
  assert.equal(used?.use_count, 3);
  const gone = await asJoiner('anonymous', null, (c) => c.query<JoinRow>(joinSql, [inviteHash(token), randomUUID(), 'Geç', null]));
  assert.deepEqual(gone.rows[0], { outcome: 'unavailable', trip_id: null, member_id: null, member_role: null });

  // Geçersiz durumlar aynı sonucu verir; plan doluysa `full` (GRP-02 AC4).
  const other = await ownerTrip(org, 'planning');
  const mk = async (extra: string, values: string) => {
    const t = randomUUID();
    await query(
      migratorUrl,
      `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, created_at, expires_at${extra})
       VALUES (uuidv7(), '${other.trip}', ${hexBytes(inviteHash(t))}, '${other.member}', ${values})`,
    );
    return t;
  };
  const expired = await mk('', "now() - interval '3 days', now() - interval '1 day'");
  const revoked = await mk(', revoked_at, revoked_by_member_id', `now(), now() + interval '1 day', now(), '${other.member}'`);
  const live = await mk('', "now(), now() + interval '1 day'");
  for (const t of [expired, revoked, 'never']) {
    const r = await asJoiner('anonymous', null, (c) => c.query<JoinRow>(joinSql, [inviteHash(t), randomUUID(), 'Ali', null]));
    assert.equal(r.rows[0]?.outcome, 'unavailable', t);
  }
  await query(migratorUrl, `UPDATE trips.trip SET active_member_count = max_members WHERE id = '${other.trip}'`);
  const full = await asJoiner('anonymous', null, (c) => c.query<JoinRow>(joinSql, [inviteHash(live), randomUUID(), 'Ali', null]));
  assert.deepEqual(full.rows[0], { outcome: 'full', trip_id: other.trip, member_id: null, member_role: null });
  await query(migratorUrl, `UPDATE trips.trip SET active_member_count = 1 WHERE id = '${other.trip}'`);
  await query(migratorUrl, `UPDATE trips.trip SET status = 'cancelled', cancel_reason = 'x' WHERE id = '${other.trip}'`);
  const closed = await asJoiner('anonymous', null, (c) => c.query<JoinRow>(joinSql, [inviteHash(live), randomUUID(), 'Ali', null]));
  assert.equal(closed.rows[0]?.outcome, 'unavailable');
  const [untouched] = await query<{ use_count: number }>(
    migratorUrl,
    `SELECT use_count FROM trips.trip_invite WHERE token_hash = ${hexBytes(inviteHash(live))}`,
  );
  assert.equal(untouched?.use_count, 0, 'reddedilen katılım sayacı tüketmez');
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN ('${trip}', '${other.trip}')`);
});

test('misafir oturumu (GRP-03): yalnız etkin misafir üyeye; üye başına 3; değişmez sütunlar; iptal kesin; mutlak 180 gün', async () => {
  const org = await newUser('gsess-org');
  const { trip, member } = await ownerTrip(org, 'planning');
  const guest = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, display_name, role) VALUES ('${guest}', '${trip}', 'Mert', 'guest')`,
  );
  const insert = (memberId: string, tripId = trip, absolute = "now() + interval '180 days'") =>
    query<{ id: string }>(
      apiUrl,
      `INSERT INTO identity.session (token_hash, kind, guest_trip_id, guest_member_id, idle_expires_at, absolute_expires_at)
       VALUES (${hexBytes(inviteHash(randomUUID()))}, 'guest', '${tripId}', '${memberId}', now() + interval '30 days', ${absolute})
       RETURNING id`,
    );
  const s1 = (await insert(guest))[0]?.id ?? '';
  await insert(guest);
  await insert(guest);
  await assert.rejects(insert(guest), violates('session_guest_limit_ck'));
  await query(apiUrl, `UPDATE identity.session SET revoked_at = now(), revoke_reason = 'logout' WHERE id = '${s1}'`);
  await insert(guest);
  // Etkin misafir üye değilse: organizatör (hesaplı), başka plan, olmayan üye, çıkarılmış üye.
  const otherTrip = await ownerTrip(org, 'planning');
  for (const [m, t] of [[member, trip], [guest, otherTrip.trip], [randomUUID(), trip]] as const) {
    await assert.rejects(insert(m, t), violates('session_guest_member_ck'), `${m} ${t}`);
  }
  // Mutlak tavan (CHECK) tetikleyiciden sonra denetlenir; sınıra takılmasın diye açık oturumlar kapatılır.
  await query(apiUrl, `UPDATE identity.session SET revoked_at = now(), revoke_reason = 'logout' WHERE guest_member_id = '${guest}' AND revoked_at IS NULL AND id <> '${s1}'`);
  await assert.rejects(insert(guest, trip, "now() + interval '181 days'"), violates('session_guest_absolute_ck'));
  // Değişmezler ve kesin iptal (api rolünde de, sahip rolde de).
  for (const set of [`guest_member_id = '${randomUUID()}'`, `guest_trip_id = '${otherTrip.trip}'`, `kind = 'user'`, `absolute_expires_at = now() + interval '1 day'`]) {
    await assert.rejects(query(apiUrl, `UPDATE identity.session SET ${set} WHERE id = '${s1}'`), violates('session_immutable_ck'), set);
  }
  await assert.rejects(
    query(migratorUrl, `UPDATE identity.session SET revoked_at = NULL, revoke_reason = NULL WHERE id = '${s1}'`),
    violates('session_revoked_final_ck'),
  );
  // Üyelik etkinliği her istekte: çıkarılan misafirin oturumu geçersizleşir.
  const active = (m: string) =>
    query<{ ok: boolean }>(apiUrl, `SELECT trips.guest_member_is_active('${trip}', '${m}') AS ok`).then((r) => r[0]?.ok);
  assert.equal(await active(guest), true);
  assert.equal(await active(member), false, 'organizatör misafir değil');
  await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = '${guest}'`);
  assert.equal(await active(guest), false);
  await query(migratorUrl, `DELETE FROM identity.session WHERE guest_trip_id = '${trip}'`);
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN ('${trip}', '${otherTrip.trip}')`);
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

interface ClaimRow {
  outcome: string;
  trip_id: string | null;
  member_id: string | null;
  member_role: string | null;
}
const claimSql = 'SELECT outcome, trip_id, member_id, member_role FROM trips.claim_guest_member($1)';

test('hesaba yükseltme (ACC-04): misafir kaydı tek hesaba bağlanır; zaten üye; hesap durumu; e-postayla dönüş ve doğrulama', async () => {
  const org = await newUser('claim-org');
  const mert = await newUser('claim-mert');
  const other = await newUser('claim-other');
  const { trip, member } = await ownerTrip(org, 'planning');
  const token = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses)
     VALUES (uuidv7(), '${trip}', ${hexBytes(inviteHash(token))}, '${member}', now() + interval '1 day', 1)`,
  );
  const guest = randomUUID();
  await asJoiner('anonymous', null, (c) => c.query(joinSql, [inviteHash(token), guest, 'Mert', 'mert@example.test']));
  const [flag] = await query<{ enabled: boolean }>(
    apiUrl,
    `SELECT enabled FROM platform.feature_flag WHERE key = 'trips.guest_upgrade_bypasses_invite'`,
  );
  assert.equal(flag?.enabled, true, 'bayrak tohumu (ACC-03 AC2)');

  // Dönüş (GRP-03 AC4): davet ve adresle bulunur; kullanım hakkı dolu davet dönüşü engellemez.
  const find = (t: string, email: string) =>
    query<{ id: string | null }>(apiUrl, `SELECT trips.find_rejoin_guest(${hexBytes(inviteHash(t))}, '${email}') AS id`).then(
      (r) => r[0]?.id ?? null,
    );
  assert.equal(await find(token, 'mert@example.test'), guest);
  assert.equal(await find(token, 'baska@example.test'), null);
  assert.equal(await find(randomUUID(), 'mert@example.test'), null);

  // Adres doğrulaması: ilk seferde `first_verification`; adres ya da üye uymazsa satır yok.
  const confirm = (m: string, email: string) =>
    query<{ trip_id: string; first_verification: boolean }>(
      apiUrl,
      `SELECT trip_id, first_verification FROM trips.confirm_guest_email('${m}', '${email}')`,
    );
  assert.deepEqual(await confirm(guest, 'baska@example.test'), []);
  assert.deepEqual(await confirm(guest, 'mert@example.test'), [{ trip_id: trip, first_verification: true }]);
  assert.deepEqual(await confirm(guest, 'mert@example.test'), [{ trip_id: trip, first_verification: false }]);
  assert.deepEqual(await confirm(member, 'mert@example.test'), [], 'hesaplı üye misafir değil');
  // Aynı adresle sonradan katılan ikinci misafir: doğrulanmış kayıt öne geçer.
  const twin = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, display_name, role, guest_email_normalized)
     VALUES ('${twin}', '${trip}', 'Mert İki', 'guest', 'mert@example.test')`,
  );
  assert.equal(await find(token, 'mert@example.test'), guest);

  // Bağlam kuralları: yalnız kullanıcı; worker çağıramaz.
  await assert.rejects(asJoiner('anonymous', null, (c) => c.query(claimSql, [guest])), /bağlama yalnız kullanıcı bağlamında/);
  await assert.rejects(asJoiner('guest', null, (c) => c.query(claimSql, [guest])), /bağlama yalnız kullanıcı bağlamında/);
  await assert.rejects(asJoiner('user', null, (c) => c.query(claimSql, [guest])), /bağlama bağlamı geçersiz/);
  await assert.rejects(query(workerUrl, 'SELECT * FROM trips.claim_guest_member(uuidv7())'), /permission denied/);

  // Eşzamanlı iki hesap aynı misafir kaydını ister: biri bağlar, diğeri `already_claimed` görür (BUS-02).
  const [before] = await query<{ version: number }>(migratorUrl, `SELECT version FROM trips.trip WHERE id = '${trip}'`);
  const first = new pg.Client({ connectionString: apiUrl });
  const second = new pg.Client({ connectionString: apiUrl });
  await first.connect();
  await second.connect();
  try {
    for (const [c, u] of [[first, mert], [second, other]] as const) {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', $1, true)", [u]);
    }
    const a = await first.query<ClaimRow>(claimSql, [guest]);
    const pending = second.query<ClaimRow>(claimSql, [guest]);
    await first.query('COMMIT');
    const b = await pending;
    await second.query('COMMIT');
    assert.deepEqual(a.rows[0], { outcome: 'linked', trip_id: trip, member_id: guest, member_role: 'member' });
    assert.deepEqual(b.rows[0], { outcome: 'already_claimed', trip_id: trip, member_id: null, member_role: null });
  } finally {
    await first.end();
    await second.end();
  }
  const [linked] = await query<{ role: string; user_id: string; email: string | null; verified: Date | null; version: number }>(
    migratorUrl,
    `SELECT m.role, m.user_id, m.guest_email_normalized AS email, m.guest_email_verified_at AS verified, t.version
       FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id WHERE m.id = '${guest}'`,
  );
  assert.deepEqual(linked, { role: 'member', user_id: mert, email: null, verified: null, version: (before?.version ?? 0) + 1 });
  assert.equal(await find(token, 'mert@example.test'), twin, 'bağlanan kayıt artık misafir değil');

  // Hesap planda zaten üyeyse ikinci kayıt bağlanmaz; mevcut üyelik döner (birleştirme GRP-14).
  const again = await asJoiner('user', mert, (c) => c.query<ClaimRow>(claimSql, [twin]));
  assert.deepEqual(again.rows[0], { outcome: 'already_member', trip_id: trip, member_id: guest, member_role: 'member' });
  const o = await asJoiner('user', org, (c) => c.query<ClaimRow>(claimSql, [twin]));
  assert.deepEqual(o.rows[0], { outcome: 'already_member', trip_id: trip, member_id: member, member_role: 'organizer' });
  // Etkin olmayan hesap bağlayamaz.
  await query(migratorUrl, `UPDATE identity.app_user SET status = 'suspended' WHERE id = '${other}'`);
  const inactive = await asJoiner('user', other, (c) => c.query<ClaimRow>(claimSql, [twin]));
  assert.deepEqual(inactive.rows[0], { outcome: 'account_inactive', trip_id: null, member_id: null, member_role: null });
  await query(migratorUrl, `UPDATE identity.app_user SET status = 'active' WHERE id = '${other}'`);

  // İptal edilen davetle dönüş yok; çıkarılan ya da olmayan üye bağlanmaz.
  await query(
    migratorUrl,
    `UPDATE trips.trip_invite SET revoked_at = now(), revoked_by_member_id = '${member}' WHERE trip_id = '${trip}'`,
  );
  assert.equal(await find(token, 'mert@example.test'), null);
  await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = '${twin}'`);
  for (const m of [twin, randomUUID()]) {
    const r = await asJoiner('user', other, (c) => c.query<ClaimRow>(claimSql, [m]));
    assert.deepEqual(r.rows[0], { outcome: 'unavailable', trip_id: null, member_id: null, member_role: null }, m);
  }
  assert.deepEqual(await confirm(twin, 'mert@example.test'), [], 'çıkarılan misafir doğrulanmaz');
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${trip}'`);
});

/** Plan aktörü bağlamında (kullanıcı ya da plana bağlı misafir) api rolüyle transaction. */
async function asTripActor<T>(kind: 'user' | 'guest' | null, id: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: apiUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    if (kind === 'user') await client.query("SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', $1, true)", [id]);
    if (kind === 'guest') {
      await client.query("SELECT set_config('app.actor_kind', 'guest', true), set_config('app.guest_member_id', $1, true)", [id]);
    }
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

test('RSVP (GRP-04): üye yalnız kendi RSVP sütunlarını günceller; kısıtlar iki görünümden, başkasınınki özet', async () => {
  const org = await newUser('rsvp-org');
  const mate = await newUser('rsvp-mate');
  const outsider = await newUser('rsvp-out');
  const { trip, member } = await ownerTrip(org, 'planning');
  const token = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses)
     VALUES (uuidv7(), '${trip}', ${hexBytes(inviteHash(token))}, '${member}', now() + interval '1 day', 5)`,
  );
  const guest = randomUUID();
  const mateMember = randomUUID();
  await asJoiner('anonymous', null, (c) => c.query(joinSql, [inviteHash(token), guest, 'Mert', 'mert@example.test']));
  await asJoiner('user', mate, (c) => c.query(joinSql, [inviteHash(token), mateMember, 'Deniz', null]));
  const rsvpOf = async (id: string) =>
    (await query<{ rsvp: string; car_seats: number | null; version: number }>(
      migratorUrl,
      `SELECT rsvp, car_seats, version FROM trips.trip_member WHERE id = '${id}'`,
    ))[0];
  const setRsvp = (rsvp: string) => `UPDATE trips.trip_member SET rsvp = '${rsvp}', car_seats = 2, version = version + 1, updated_at = now() WHERE id = $1`;

  // Kendi satırı güncellenir; başkasınınki politikadan geçmez (0 satır, hata yok); bağlamsız hiçbir satır.
  const own = await asTripActor('guest', guest, (c) => c.query(setRsvp('going'), [guest]));
  assert.equal(own.rowCount, 1);
  assert.deepEqual(await rsvpOf(guest), { rsvp: 'going', car_seats: 2, version: 2 });
  for (const target of [member, mateMember]) {
    const r = await asTripActor('guest', guest, (c) => c.query(setRsvp('not_going'), [target]));
    assert.equal(r.rowCount, 0, 'misafir başka üyenin RSVP satırını göremez');
  }
  const orgOther = await asTripActor('user', org, (c) => c.query(setRsvp('not_going'), [mateMember]));
  assert.equal(orgOther.rowCount, 0, 'organizatör de başkasının RSVP\'sini değiştiremez');
  const outside = await asTripActor('user', outsider, (c) => c.query(setRsvp('not_going'), [member]));
  assert.equal(outside.rowCount, 0);
  const none = await asTripActor(null, null, (c) => c.query(setRsvp('not_going'), [guest]));
  assert.equal(none.rowCount, 0);
  assert.equal((await rsvpOf(member))?.rsvp, 'going');
  assert.equal((await rsvpOf(mateMember))?.rsvp, 'pending');
  // Sütun izni: rol, hesap, misafir e-postası, ayrılma ve ad bu yoldan değişmez; geçersiz değeri CHECK durdurur.
  for (const set of ["role = 'organizer'", `user_id = '${mate}'`, 'guest_email_normalized = NULL', 'removed_at = now()', 'anonymized_at = now()', 'joined_at = now()']) {
    await assert.rejects(asTripActor('guest', guest, (c) => c.query(`UPDATE trips.trip_member SET ${set} WHERE id = $1`, [guest])), /permission denied/, set);
  }
  await assert.rejects(
    asTripActor('guest', guest, (c) => c.query("UPDATE trips.trip_member SET rsvp = 'yes' WHERE id = $1", [guest])),
    /trip_member_rsvp_ck/,
  );
  await assert.rejects(
    asTripActor('guest', guest, (c) => c.query('UPDATE trips.trip_member SET car_seats = 9 WHERE id = $1', [guest])),
    /trip_member_seats_ck/,
  );

  // Kısıtlar: api tabloyu okuyamaz; kendi kaydı tam, başkasınınki özet (hücre, ilçe kimliği, tutar yok).
  const [district] = await query<{ id: string }>(migratorUrl, "SELECT id FROM geo.district WHERE district_name = 'Kadıköy' LIMIT 1");
  await query(
    migratorUrl,
    `INSERT INTO trips.member_constraint (member_id, trip_id, origin_cell_id, district_id, district_name, max_drive_minutes,
                                          budget_pp_max_kurus, budget_mode, required_tags, preferred_tags)
     VALUES ('${member}', '${trip}', ${KADIKOY_CELL}, '${district?.id}', 'Kadıköy', 120, 345000, 'strict', '{lakeside}', '{quiet}'),
            ('${guest}', '${trip}', NULL, NULL, 'Beşiktaş', 180, NULL, NULL, '{}', '{}'),
            ('${mateMember}', '${trip}', NULL, NULL, 'Üsküdar', 90, 100000, 'flexible', '{}', '{}')`,
  );
  await assert.rejects(asTripActor('user', org, (c) => c.query('SELECT * FROM trips.member_constraint')), /permission denied/);
  const self = await asTripActor('user', org, (c) => c.query('SELECT member_id, origin_cell_id, budget_pp_max_kurus, preferred_tags FROM trips.v_member_constraint_self'));
  assert.deepEqual(self.rows, [{ member_id: member, origin_cell_id: KADIKOY_CELL, budget_pp_max_kurus: '345000', preferred_tags: ['quiet'] }]);
  const guestSelf = await asTripActor('guest', guest, (c) => c.query('SELECT member_id FROM trips.v_member_constraint_self'));
  assert.deepEqual(guestSelf.rows, [{ member_id: guest }], 'misafir yalnız kendi kaydını görür');
  const peer = await asTripActor('guest', guest, (c) =>
    c.query<{ member_id: string; district_name: string; max_drive_minutes: number; has_budget: boolean; required_tags: string[] }>(
      'SELECT * FROM trips.v_member_constraint_peer ORDER BY district_name',
    ),
  );
  assert.deepEqual(
    peer.fields.map((f) => f.name),
    ['member_id', 'trip_id', 'district_name', 'max_drive_minutes', 'has_budget', 'required_tags'],
    'özet görünümde koordinat hücresi, ilçe kimliği, tutar ve tercih etiketi yok',
  );
  assert.deepEqual(
    peer.rows.map((r) => [r.member_id, r.district_name, r.max_drive_minutes, r.has_budget, r.required_tags]),
    [
      [guest, 'Beşiktaş', 180, false, []],
      [member, 'Kadıköy', 120, true, ['lakeside']],
      [mateMember, 'Üsküdar', 90, true, []],
    ],
  );
  for (const [kind, id] of [['user', outsider], [null, null]] as const) {
    const s1 = await asTripActor(kind, id, (c) => c.query('SELECT 1 FROM trips.v_member_constraint_self'));
    const s2 = await asTripActor(kind, id, (c) => c.query('SELECT 1 FROM trips.v_member_constraint_peer'));
    assert.equal(s1.rowCount, 0, `${kind}: kendi`);
    assert.equal(s2.rowCount, 0, `${kind}: özet`);
  }
  await assert.rejects(asTripActor('user', org, (c) => c.query("UPDATE trips.v_member_constraint_self SET district_name = 'x'")), /permission denied/);
  await assert.rejects(asTripActor('user', org, (c) => c.query('DELETE FROM trips.v_member_constraint_self')), /permission denied/);

  // Kısıt güncelleme (GRP-05): yalnız kendi satırı ve izinli sütunlar; tablo yine okunamaz, silinemez.
  const ownUpdate = await asTripActor('user', org, (c) =>
    c.query("UPDATE trips.member_constraint SET max_drive_minutes = 150, budget_mode = 'flexible', version = version + 1 WHERE member_id = $1", [member]),
  );
  assert.equal(ownUpdate.rowCount, 1, 'kendi kısıtı');
  const otherUpdate = await asTripActor('user', org, (c) =>
    c.query('UPDATE trips.member_constraint SET max_drive_minutes = 30 WHERE member_id = $1', [guest]),
  );
  assert.equal(otherUpdate.rowCount, 0, 'başkasının kısıtı görünmez, değişmez');
  for (const set of ["preferred_tags = '{}'", `trip_id = '${trip}'`, `member_id = '${guest}'`]) {
    await assert.rejects(
      asTripActor('user', org, (c) => c.query(`UPDATE trips.member_constraint SET ${set} WHERE member_id = $1`, [member])),
      /permission denied/,
      set,
    );
  }
  await assert.rejects(asTripActor('user', org, (c) => c.query('SELECT origin_cell_id FROM trips.member_constraint')), /permission denied/);
  await assert.rejects(asTripActor('user', org, (c) => c.query('DELETE FROM trips.member_constraint WHERE member_id = $1', [member])), /permission denied/);
  await assert.rejects(
    asTripActor('user', org, (c) => c.query('UPDATE trips.member_constraint SET max_drive_minutes = 100 WHERE member_id = $1', [member])),
    /member_constraint_drive_ck/,
  );
  const [afterUpdate] = await query<{ max_drive_minutes: number; version: number }>(
    migratorUrl,
    `SELECT max_drive_minutes, version FROM trips.member_constraint WHERE member_id = '${member}'`,
  );
  assert.deepEqual(afterUpdate, { max_drive_minutes: 150, version: 2 });

  // Ayrılan üye: kendi satırını güncelleyemez, kısıt kaydı görünmez; özetten de düşer.
  await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = '${mateMember}'`);
  const gone = await asTripActor('user', mate, (c) => c.query(setRsvp('going'), [mateMember]));
  assert.equal(gone.rowCount, 0, 'ayrılan üye RSVP veremez');
  const goneSelf = await asTripActor('user', mate, (c) => c.query('SELECT 1 FROM trips.v_member_constraint_self'));
  assert.equal(goneSelf.rowCount, 0);
  const afterLeave = await asTripActor('user', org, (c) => c.query<{ member_id: string }>('SELECT member_id FROM trips.v_member_constraint_peer'));
  assert.deepEqual(afterLeave.rows.map((r) => r.member_id).sort(), [guest, member].sort(), 'ayrılan üyenin özeti görünmez');
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${trip}'`);
});

test('rol ve üyelik yönetimi (GRP-14): yalnız organizatör rol verir; devir; ortak organizatör sınırı; çıkarma ve ayrılma; en az bir organizatör', async () => {
  const org = await newUser('role-org');
  const users = await Promise.all(['role-a', 'role-b', 'role-c', 'role-d', 'role-e'].map((l) => newUser(l)));
  const outsider = await newUser('role-out');
  const { trip, member: orgMember } = await ownerTrip(org, 'planning');
  const token = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses)
     VALUES (uuidv7(), '${trip}', ${hexBytes(inviteHash(token))}, '${orgMember}', now() + interval '1 day', 10)`,
  );
  await query(migratorUrl, `UPDATE trips.trip SET active_member_count = 1 WHERE id = '${trip}'`);
  const ids: string[] = [];
  for (const u of users) {
    const id = randomUUID();
    await asJoiner('user', u, (c) => c.query(joinSql, [inviteHash(token), id, 'Üye', null]));
    ids.push(id);
  }
  const [a, b, c, d, e] = ids as [string, string, string, string, string];
  const [ua, ub, , , ue] = users as [string, string, string, string, string];
  const guest = randomUUID();
  await asJoiner('anonymous', null, (cl) => cl.query(joinSql, [inviteHash(token), guest, 'Mert', null]));

  type RoleRow = { outcome: string; trip_id: string | null; previous_role: string | null; demoted_member_id: string | null };
  const setRole = (actor: string, target: string, role: string) =>
    asTripActor('user', actor, (cl) =>
      cl.query<RoleRow>('SELECT outcome, trip_id, previous_role, demoted_member_id FROM trips.set_member_role($1, $2)', [target, role]),
    ).then((r) => r.rows[0]);
  const tripRow = async () =>
    (await query<{ co: number; active: number; version: number; booking: string | null }>(
      migratorUrl,
      `SELECT co_organizer_count AS co, active_member_count AS active, version, booking_owner_member_id AS booking FROM trips.trip WHERE id = '${trip}'`,
    ))[0];
  const roleOf = async (id: string) =>
    (await query<{ role: string; removed: boolean; kind: string | null; by: string | null }>(
      migratorUrl,
      `SELECT role, removed_at IS NOT NULL AS removed, removal_kind AS kind, removed_by_member_id AS by FROM trips.trip_member WHERE id = '${id}'`,
    ))[0];

  // Rol: yalnız organizatör; kendi rolü, misafir ve aynı rol ayrı sonuç; sayaç ve plan sürümü.
  const v0 = (await tripRow())?.version ?? 0;
  assert.deepEqual(await setRole(org, a, 'co_organizer'), { outcome: 'changed', trip_id: trip, previous_role: 'member', demoted_member_id: null });
  assert.deepEqual([(await tripRow())?.co, (await tripRow())?.version], [1, v0 + 1]);
  assert.equal((await setRole(ua, b, 'co_organizer'))?.outcome, 'forbidden', 'ortak organizatör rol veremez');
  assert.equal((await setRole(ub, c, 'co_organizer'))?.outcome, 'forbidden');
  assert.equal((await setRole(org, orgMember, 'member'))?.outcome, 'self');
  assert.equal((await setRole(org, guest, 'co_organizer'))?.outcome, 'guest', 'misafire rol verilmez');
  assert.equal((await setRole(org, guest, 'organizer'))?.outcome, 'guest', 'misafire devir yok (AC2)');
  assert.equal((await setRole(org, a, 'co_organizer'))?.outcome, 'unchanged');
  assert.equal((await setRole(outsider, a, 'member'))?.outcome, 'not_found');
  assert.equal((await setRole(org, randomUUID(), 'member'))?.outcome, 'not_found');
  await assert.rejects(setRole(org, a, 'guest'), /geçersiz rol/);
  await assert.rejects(
    asTripActor('guest', guest, (cl) => cl.query('SELECT * FROM trips.set_member_role($1, $2)', [a, 'member'])),
    /yalnız kullanıcı bağlamında/,
  );
  await assert.rejects(asTripActor(null, null, (cl) => cl.query('SELECT * FROM trips.set_member_role($1, $2)', [a, 'member'])), /yalnız kullanıcı/);
  // Sınır: en çok 3 ortak organizatör (AC1).
  assert.equal((await setRole(org, b, 'co_organizer'))?.outcome, 'changed');
  assert.equal((await setRole(org, c, 'co_organizer'))?.outcome, 'changed');
  assert.equal((await setRole(org, d, 'co_organizer'))?.outcome, 'limit');
  assert.equal((await tripRow())?.co, 3);
  // Devir: üyeye devirde eski organizatör ortak organizatör olur; sınır doluysa devir yapılmaz.
  assert.equal((await setRole(org, d, 'organizer'))?.outcome, 'limit');
  assert.equal((await roleOf(orgMember))?.role, 'organizer');
  assert.deepEqual(await setRole(org, c, 'member'), { outcome: 'changed', trip_id: trip, previous_role: 'co_organizer', demoted_member_id: null });
  assert.equal((await tripRow())?.co, 2);
  const transferred = await setRole(org, a, 'organizer');
  assert.deepEqual(transferred, { outcome: 'transferred', trip_id: trip, previous_role: 'co_organizer', demoted_member_id: orgMember });
  assert.deepEqual([(await roleOf(a))?.role, (await roleOf(orgMember))?.role, (await tripRow())?.co], ['organizer', 'co_organizer', 2]);
  assert.equal((await setRole(org, b, 'member'))?.outcome, 'forbidden', 'eski organizatör artık rol veremez');
  // Doğrudan yazma yok: rol, sayaç ve ayrılma sütunları kapalı.
  for (const sql of [
    `UPDATE trips.trip_member SET role = 'organizer' WHERE id = '${e}'`,
    `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = '${e}'`,
    `UPDATE trips.trip SET co_organizer_count = 0 WHERE id = '${trip}'`,
    `UPDATE trips.trip SET active_member_count = 1 WHERE id = '${trip}'`,
  ]) {
    await assert.rejects(asTripActor('user', ue, (cl) => cl.query(sql)), /permission denied/, sql);
  }
  // Görünen ad: yalnız kendi satırı.
  const renamed = await asTripActor('user', ue, (cl) => cl.query(`UPDATE trips.trip_member SET display_name = 'Ece' WHERE id = $1`, [e]));
  assert.equal(renamed.rowCount, 1);
  const other = await asTripActor('user', ue, (cl) => cl.query(`UPDATE trips.trip_member SET display_name = 'Başka' WHERE id = $1`, [d]));
  assert.equal(other.rowCount, 0);
  await assert.rejects(
    asTripActor('user', ue, (cl) => cl.query(`UPDATE trips.trip_member SET display_name = ' x' WHERE id = $1`, [e])),
    /trip_member_name_ck/,
  );

  // En az bir organizatör: tek satırda rolü düşürmek ya da ayrılmak commit'te reddedilir.
  const noOrganizer = (err: unknown) => (err as { constraint?: string }).constraint === 'trip_member_organizer_required';
  await assert.rejects(query(migratorUrl, `UPDATE trips.trip_member SET role = 'member' WHERE id = '${a}'`), noOrganizer);
  await assert.rejects(query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = '${a}'`), noOrganizer);

  // Sonlandırma: ayrılma, çıkarma, kurallar.
  type EndRow = { outcome: string; trip_id: string | null; removal_kind: string | null; target_role: string | null };
  const end = (kind: 'user' | 'guest', actor: string, target: string) =>
    asTripActor(kind, actor, (cl) => cl.query<EndRow>('SELECT outcome, trip_id, removal_kind, target_role FROM trips.end_membership($1)', [target])).then(
      (r) => r.rows[0],
    );
  const [ownerUser] = [ua];
  assert.equal((await end('user', ownerUser, a))?.outcome, 'organizer_must_transfer', 'organizatör önce devreder (AC2)');
  assert.equal((await end('user', org, a))?.outcome, 'forbidden', 'ortak organizatör organizatörü çıkaramaz');
  assert.equal((await end('user', ue, d))?.outcome, 'forbidden', 'üye başkasını çıkaramaz');
  assert.equal((await end('guest', guest, e))?.outcome, 'forbidden');
  assert.equal((await end('user', outsider, e))?.outcome, 'not_found');
  await query(
    migratorUrl,
    `INSERT INTO trips.member_constraint (member_id, trip_id, district_name, max_drive_minutes, budget_pp_max_kurus, budget_mode)
     VALUES ('${guest}', '${trip}', 'Beşiktaş', 120, 50000, 'strict')`,
  );
  await query(migratorUrl, `UPDATE trips.trip SET booking_owner_member_id = '${guest}' WHERE id = '${trip}'`);
  const before = await tripRow();
  assert.deepEqual(await end('guest', guest, guest), { outcome: 'left', trip_id: trip, removal_kind: 'left', target_role: 'guest' });
  const afterLeave = await tripRow();
  assert.deepEqual(
    [afterLeave?.active, afterLeave?.version, afterLeave?.booking, afterLeave?.co],
    [(before?.active ?? 0) - 1, (before?.version ?? 0) + 1, null, before?.co],
  );
  assert.deepEqual(await roleOf(guest), { role: 'guest', removed: true, kind: 'left', by: null });
  const [left] = await query<{ n: string }>(migratorUrl, `SELECT count(*)::text AS n FROM trips.member_constraint WHERE member_id = '${guest}'`);
  assert.equal(left?.n, '0', 'ayrılanın kısıtları silinir');
  assert.equal((await end('guest', guest, guest))?.outcome, 'not_found', 'ayrılan misafir tekrar işlem yapamaz');
  // Ortak organizatör üye çıkarır; ortak organizatör çıkarılınca sayaç düşer.
  assert.deepEqual(await end('user', org, e), { outcome: 'removed', trip_id: trip, removal_kind: 'removed', target_role: 'member' });
  assert.deepEqual(await roleOf(e), { role: 'member', removed: true, kind: 'removed', by: orgMember });
  const coBefore = (await tripRow())?.co ?? 0;
  assert.equal((await end('user', ownerUser, b))?.outcome, 'removed');
  assert.equal((await tripRow())?.co, coBefore - 1);
  // Eşzamanlı iki çıkarma: biri çıkarır, diğeri bulamaz (BUS-02).
  const race = await Promise.all([end('user', ownerUser, d), end('user', org, d)]);
  assert.deepEqual(race.map((r) => r?.outcome).sort(), ['not_found', 'removed']);
  await assert.rejects(asTripActor(null, null, (cl) => cl.query('SELECT * FROM trips.end_membership($1)', [c])), /yalnız üye bağlamında/);
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${trip}'`);
});

test('misafir birleştirme (GRP-14): öneri yalnız organizatörlerden; onay yalnız birleşen kişiden; e-postayla ve hesaba birleştirme; tembel süre dolumu', async () => {
  const org = await newUser('merge-org');
  const ua = await newUser('merge-a');
  const outsider = await newUser('merge-out');
  const { trip, member: orgMember } = await ownerTrip(org, 'planning');
  const other = await ownerTrip(outsider, 'planning');
  const token = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses)
     VALUES (uuidv7(), '${trip}', ${hexBytes(inviteHash(token))}, '${orgMember}', now() + interval '1 day', 20)`,
  );
  const a = randomUUID();
  await asJoiner('user', ua, (c) => c.query(joinSql, [inviteHash(token), a, 'Ayşe', null]));
  const guests: string[] = [];
  for (const [i, name] of ['Mert', 'Mert İki', 'Selin', 'Can', 'Deniz', 'Ece', 'Ferit'].entries()) {
    const id = randomUUID();
    await asJoiner('anonymous', null, (c) => c.query(joinSql, [inviteHash(token), id, name, `misafir${i}@example.test`]));
    guests.push(id);
  }
  const [g1, g2, g3, g4, g5, g6, g7] = guests as [string, string, string, string, string, string, string];
  await query(migratorUrl, `UPDATE trips.trip_member SET guest_email_verified_at = now() WHERE id = '${g1}'`);
  const [ouid] = await query<{ id: string }>(migratorUrl, `SELECT id FROM trips.trip_member WHERE trip_id = '${other.trip}' LIMIT 1`);
  const otherMember = ouid?.id ?? '';

  type Proposal = { outcome: string; request_id: string | null };
  type Accept = { outcome: string; trip_id: string | null; source_member_id: string | null; target_member_id: string | null };
  const propose = (kind: 'user' | 'guest', actor: string, source: string, target: string) =>
    asTripActor(kind, actor, (c) => c.query<Proposal>('SELECT outcome, request_id FROM trips.propose_member_merge($1, $2)', [source, target])).then(
      (r) => r.rows[0],
    );
  const accept = (kind: 'user' | 'guest', actor: string, request: string, version: number) =>
    asTripActor(kind, actor, (c) =>
      c.query<Accept>('SELECT outcome, trip_id, source_member_id, target_member_id FROM trips.accept_member_merge($1, $2)', [request, version]),
    ).then((r) => r.rows[0]);
  const member = async (id: string) =>
    (await query<{ removed: boolean; kind: string | null; into: string | null; rsvp: string; seats: number | null; version: number }>(
      migratorUrl,
      `SELECT removed_at IS NOT NULL AS removed, removal_kind AS kind, merged_into_member_id AS into, rsvp, car_seats AS seats, version
         FROM trips.trip_member WHERE id = '${id}'`,
    ))[0];
  const request = async (id: string) =>
    (await query<{ status: string; accepted_by: string | null; applied: boolean; version: number; method: string }>(
      migratorUrl,
      `SELECT status, accepted_by_member_id AS accepted_by, applied_at IS NOT NULL AS applied, version, method FROM trips.member_merge_request WHERE id = '${id}'`,
    ))[0];
  const active = async () =>
    (await query<{ n: number; booking: string | null }>(migratorUrl, `SELECT active_member_count AS n, booking_owner_member_id AS booking FROM trips.trip WHERE id = '${trip}'`))[0];

  // Öneri: yalnız organizatör ve ortak organizatör; kaynak misafir; iki üye aynı planda ve farklı.
  assert.equal((await propose('guest', g2, g2, g1))?.outcome, 'forbidden', 'misafir öneremez');
  assert.equal((await propose('user', ua, g2, g1))?.outcome, 'forbidden', 'üye öneremez');
  assert.equal((await propose('user', org, a, g1))?.outcome, 'source_not_guest');
  assert.equal((await propose('user', org, g2, g2))?.outcome, 'same');
  assert.equal((await propose('user', org, g2, otherMember))?.outcome, 'not_found', 'başka planın üyesi (AZ-04)');
  assert.equal((await propose('user', outsider, g2, g1))?.outcome, 'not_found', 'plan dışı aktör');
  await assert.rejects(asTripActor(null, null, (c) => c.query('SELECT * FROM trips.propose_member_merge($1, $2)', [g2, g1])), /yalnız üye bağlamında/);
  const p1 = await propose('user', org, g2, g1);
  assert.equal(p1?.outcome, 'created');
  const r1 = p1?.request_id ?? '';
  assert.equal((await propose('user', org, g2, a))?.outcome, 'pending_exists', 'kaynak başına tek açık öneri');
  // Doğrudan yazma yok; okuma yalnız organizatörlere ve önerinin üyelerine.
  for (const stmt of [
    `UPDATE trips.member_merge_request SET status = 'accepted' WHERE id = '${r1}'`,
    `INSERT INTO trips.member_merge_request (trip_id, source_member_id, target_member_id, method, proposed_by_member_id, expires_at)
     VALUES ('${trip}', '${g3}', '${g1}', 'organizer_proposal', '${orgMember}', now() + interval '1 hour')`,
    `DELETE FROM trips.member_merge_request WHERE id = '${r1}'`,
  ]) {
    await assert.rejects(asTripActor('user', org, (c) => c.query(stmt)), /permission denied/, stmt);
  }
  const seen = (kind: 'user' | 'guest', id: string) =>
    asTripActor(kind, id, (c) => c.query<{ n: number }>('SELECT count(*)::int AS n FROM trips.member_merge_request')).then((r) => r.rows[0]?.n);
  assert.deepEqual([await seen('user', org), await seen('guest', g2), await seen('guest', g1), await seen('guest', g3), await seen('user', ua)], [1, 1, 1, 0, 0]);

  // Onay: öneren ve başka üye onaylayamaz; sürüm; kaynak onaylar, birleştirme aynı transaction'da.
  await query(migratorUrl, `UPDATE trips.trip_member SET rsvp = 'going', car_seats = 3 WHERE id = '${g2}'`);
  await query(migratorUrl, `UPDATE trips.trip SET booking_owner_member_id = '${g2}' WHERE id = '${trip}'`);
  await query(
    migratorUrl,
    `INSERT INTO trips.member_constraint (member_id, trip_id, max_drive_minutes) VALUES ('${g2}', '${trip}', 120)`,
  );
  assert.equal((await accept('user', org, r1, 1))?.outcome, 'forbidden', 'organizatör onaylayamaz');
  assert.equal((await accept('guest', g3, r1, 1))?.outcome, 'forbidden');
  assert.equal((await accept('user', outsider, r1, 1))?.outcome, 'not_found');
  assert.equal((await accept('guest', g2, r1, 7))?.outcome, 'version_conflict');
  const before = (await active())?.n ?? 0;
  assert.deepEqual(await accept('guest', g2, r1, 1), { outcome: 'accepted', trip_id: trip, source_member_id: g2, target_member_id: g1 });
  assert.deepEqual(await request(r1), { status: 'accepted', accepted_by: g2, applied: true, version: 2, method: 'organizer_proposal' });
  const src = await member(g2);
  assert.deepEqual([src?.removed, src?.kind, src?.into], [true, 'merged', g1]);
  const tgt = await member(g1);
  assert.deepEqual([tgt?.rsvp, tgt?.seats], ['going', 3], 'hedef yanıt vermemişti: kaynağın RSVP ve lojistiği geçti');
  assert.deepEqual(await active(), { n: before - 1, booking: g1 }, 'sayaç düştü; rezervasyon sorumlusu hedefe geçti');
  const moved = await query<{ member_id: string; max: number }>(migratorUrl, `SELECT member_id, max_drive_minutes AS max FROM trips.member_constraint WHERE trip_id = '${trip}'`);
  assert.deepEqual(moved, [{ member_id: g1, max: 120 }], 'kısıt hedefe taşındı');
  assert.equal((await accept('guest', g2, r1, 2))?.outcome, 'not_found', 'kaynak artık üye değil');
  assert.equal((await accept('guest', g1, r1, 2))?.outcome, 'not_pending');

  // Organizatör hedefse onay yalnız kaynaktan; hedef üyenin ayrılması bekleyen öneriyi iptal eder.
  const p2 = await propose('user', org, g3, orgMember);
  assert.equal((await accept('user', org, p2?.request_id ?? '', 1))?.outcome, 'forbidden', 'öneren hedef olsa da onaylayamaz (J-15)');
  const p3 = await propose('user', org, g4, g5);
  await asTripActor('guest', g5, (c) => c.query('SELECT * FROM trips.end_membership($1)', [g5]));
  assert.equal((await accept('guest', g4, p3?.request_id ?? '', 1))?.outcome, 'cancelled');
  assert.equal((await request(p3?.request_id ?? ''))?.status, 'cancelled');
  // Süre: dolan öneri onayda `expired` olur ve yeni öneriyi engellemez.
  const p4 = await propose('user', org, g4, a);
  await query(
    migratorUrl,
    `UPDATE trips.member_merge_request SET created_at = now() - interval '50 hours', expires_at = now() - interval '2 hours' WHERE id = '${p4?.request_id}'`,
  );
  assert.equal((await accept('guest', g4, p4?.request_id ?? '', 1))?.outcome, 'expired');
  assert.equal((await request(p4?.request_id ?? ''))?.status, 'expired');
  const p5 = await propose('user', org, g4, a);
  assert.equal(p5?.outcome, 'created');
  await query(
    migratorUrl,
    `UPDATE trips.member_merge_request SET created_at = now() - interval '50 hours', expires_at = now() - interval '2 hours' WHERE id = '${p5?.request_id}'`,
  );
  assert.equal((await propose('user', org, g4, g1))?.outcome, 'created', 'süresi dolan açık öneri tembel kapanır');
  assert.equal((await request(p5?.request_id ?? ''))?.status, 'expired');
  // Kısıtlar: sahte yöntem, kendini onaylama, 72 saat.
  await assert.rejects(
    query(migratorUrl, `UPDATE trips.member_merge_request SET status = 'accepted', accepted_by_member_id = proposed_by_member_id, decided_at = now(), applied_at = now() WHERE id = '${p2?.request_id}'`),
    violates('member_merge_request_self_accept_ck'),
  );
  await assert.rejects(
    query(migratorUrl, `UPDATE trips.member_merge_request SET expires_at = created_at + interval '73 hours' WHERE id = '${p2?.request_id}'`),
    violates('member_merge_request_expiry_ck'),
  );

  // E-postayla kendi birleştirme: kod bu transaction'da tüketilmiş olmalı; adres hedefin doğrulanmış adresi ya da hesabı.
  const challenge = async (source: string, email: string) =>
    (
      await query<{ id: string }>(
        migratorUrl,
        `INSERT INTO identity.otp_challenge (email_normalized, purpose, code_hmac, pepper_version, trip_member_id, expires_at)
         VALUES ('${email}', 'guest_merge', ${hexBytes(inviteHash(randomUUID()))}, 1, '${source}', now() + interval '10 minutes') RETURNING id`,
      )
    )[0]?.id ?? '';
  type SelfRow = { outcome: string; request_id: string | null; trip_id: string | null };
  const selfMerge = (source: string, target: string, ch: string, consume: boolean) =>
    asTripActor('guest', source, async (c) => {
      if (consume) await c.query('UPDATE identity.otp_challenge SET consumed_at = now() WHERE id = $1', [ch]);
      return (await c.query<SelfRow>('SELECT outcome, request_id, trip_id FROM trips.merge_self_email($1, $2)', [target, ch])).rows[0];
    });
  const g1Email = 'misafir0@example.test';
  const ch1 = await challenge(g6, g1Email);
  assert.equal((await selfMerge(g6, g1, ch1, false))?.outcome, 'code_invalid', 'tüketilmemiş kod geçmez');
  await query(migratorUrl, `UPDATE identity.otp_challenge SET consumed_at = now() - interval '1 minute' WHERE id = '${ch1}'`);
  assert.equal((await selfMerge(g6, g1, ch1, false))?.outcome, 'code_invalid', 'başka transaction\'da tüketilmiş kod geçmez');
  const ch2 = await challenge(g6, 'misafir5@example.test');
  assert.equal((await selfMerge(g6, g7, ch2, true))?.outcome, 'email_mismatch', 'hedefin adresi doğrulanmamış');
  const ch3 = await challenge(g7, g1Email);
  assert.equal((await selfMerge(g6, g1, ch3, true))?.outcome, 'code_invalid', 'kod başka kaynağa bağlı');
  const ch4 = await challenge(g6, g1Email);
  const merged = await selfMerge(g6, g1, ch4, true);
  assert.equal(merged?.outcome, 'merged');
  assert.deepEqual(await request(merged?.request_id ?? ''), { status: 'accepted', accepted_by: g6, applied: true, version: 1, method: 'self_email' });
  assert.equal((await member(g6))?.into, g1);
  const [accountEmail] = await query<{ e: string }>(migratorUrl, `SELECT email_normalized AS e FROM identity.app_user WHERE id = '${ua}'`);
  const ch5 = await challenge(g7, accountEmail?.e ?? '');
  assert.equal((await selfMerge(g7, a, ch5, true))?.outcome, 'merged', 'hedef hesabın adresi');
  await assert.rejects(
    asTripActor('user', org, (c) => c.query('SELECT * FROM trips.merge_self_email($1, $2)', [g1, ch5])),
    /yalnız misafir bağlamında/,
  );

  // Kod gönderim denetimi: adres planda başka etkin üyenin doğrulanmış misafir adresi ya da hesabı mı.
  const matches = (source: string, email: string) =>
    asTripActor('guest', source, (c) => c.query<{ ok: boolean }>('SELECT trips.guest_merge_email_matches($1, $2) AS ok', [source, email])).then(
      (r) => r.rows[0]?.ok,
    );
  assert.deepEqual(
    [await matches(g4, g1Email), await matches(g4, accountEmail?.e ?? ''), await matches(g4, 'misafir3@example.test'), await matches(g4, 'yok@example.test')],
    [true, true, false, false],
  );

  // Hesaba birleştirme (claim allowMerge): hesap planda üyeyse misafir kaydı o üyeliğe birleşir.
  type AccountRow = { outcome: string; request_id: string | null; trip_id: string | null; target_member_id: string | null; target_role: string | null };
  const intoAccount = (user: string, guestId: string) =>
    asTripActor('user', user, (c) =>
      c.query<AccountRow>('SELECT outcome, request_id, trip_id, target_member_id, target_role FROM trips.merge_guest_into_account($1)', [guestId]),
    ).then((r) => r.rows[0]);
  assert.equal((await intoAccount(outsider, g4))?.outcome, 'not_member');
  const acc = await intoAccount(org, g4);
  assert.deepEqual([acc?.outcome, acc?.target_member_id, acc?.target_role], ['merged', orgMember, 'organizer']);
  assert.equal((await request(acc?.request_id ?? ''))?.method, 'guest_claim');
  assert.equal((await intoAccount(org, g4))?.outcome, 'unavailable', 'birleşen kayıt tekrar birleşmez');
  assert.equal((await intoAccount(org, a))?.outcome, 'already_claimed', 'kaynak misafir olmalı');
  assert.equal((await request(p2?.request_id ?? ''))?.status, 'pending', 'ilgisiz öneri sürer');

  // Cihaz bağlama hedefi: etkin misafir ve bağlanabilir plan.
  const linkOk = (tripId: string, memberId: string) =>
    asTripActor(null, null, (c) => c.query<{ ok: boolean }>('SELECT trips.device_link_target_ok($1, $2) AS ok', [tripId, memberId])).then(
      (r) => r.rows[0]?.ok,
    );
  assert.deepEqual([await linkOk(trip, g1), await linkOk(trip, g2), await linkOk(trip, a), await linkOk(other.trip, g1)], [true, false, false, false]);
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN ('${trip}', '${other.trip}')`);
});

test('cihaz bağlama kodu (GRP-14): yalnız etkin misafirin geçerli oturumundan; tek tüketim; değişmez alanlar; açık kod tekil', async () => {
  const org = await newUser('link-org');
  const { trip, member: orgMember } = await ownerTrip(org, 'planning');
  const token = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses)
     VALUES (uuidv7(), '${trip}', ${hexBytes(inviteHash(token))}, '${orgMember}', now() + interval '1 day', 5)`,
  );
  const g = randomUUID();
  const h = randomUUID();
  await asJoiner('anonymous', null, (c) => c.query(joinSql, [inviteHash(token), g, 'Mert', null]));
  await asJoiner('anonymous', null, (c) => c.query(joinSql, [inviteHash(token), h, 'Selin', null]));
  const session = async (memberId: string) =>
    (
      await query<{ id: string }>(
        apiUrl,
        `INSERT INTO identity.session (token_hash, kind, guest_trip_id, guest_member_id, idle_expires_at, absolute_expires_at)
         VALUES (${hexBytes(inviteHash(randomUUID()))}, 'guest', '${trip}', '${memberId}', now() + interval '30 days', now() + interval '180 days')
         RETURNING id`,
      )
    )[0]?.id ?? '';
  const sg = await session(g);
  const sh = await session(h);
  const code = (memberId: string, sessionId: string, hmac = hexBytes(inviteHash(randomUUID())), expiry = "now() + interval '10 minutes'") =>
    query<{ id: string }>(
      apiUrl,
      `INSERT INTO identity.device_link_code (trip_id, member_id, code_hmac, pepper_version, created_by_session_id, expires_at)
       VALUES ('${trip}', '${memberId}', ${hmac}, 1, '${sessionId}', ${expiry}) RETURNING id`,
    ).then((r) => r[0]?.id ?? '');
  const c1 = await code(g, sg);
  await assert.rejects(code(g, sh), violates('device_link_code_owner_ck'), 'başka üyenin oturumu');
  await assert.rejects(code(orgMember, sg), violates('device_link_code_owner_ck'), 'kayıtlı üyeye kod yok');
  await assert.rejects(code(g, sg, undefined, "now() + interval '11 minutes'"), violates('device_link_code_expiry_ck'));
  const sameHmac = hexBytes(inviteHash('ayni-kod'));
  await code(g, sg, sameHmac);
  await assert.rejects(code(h, sh, sameHmac), violates('device_link_code_open_uq'), 'planda açık kod tekil');
  // Tüketim bir kez; değişmez alanlar; iptal geri alınamaz.
  const sNew = await session(g);
  await query(apiUrl, `UPDATE identity.device_link_code SET consumed_at = now(), consumed_session_id = '${sNew}' WHERE id = '${c1}'`);
  await assert.rejects(
    query(apiUrl, `UPDATE identity.device_link_code SET consumed_at = now() + interval '1 second' WHERE id = '${c1}'`),
    violates('device_link_code_immutable_ck'),
  );
  await assert.rejects(query(apiUrl, `UPDATE identity.device_link_code SET revoked_at = now() WHERE id = '${c1}'`), violates('device_link_code_final_ck'));
  await assert.rejects(
    query(apiUrl, `UPDATE identity.device_link_code SET code_hmac = ${sameHmac} WHERE id = '${c1}'`),
    /permission denied/,
    'sütun izni yok',
  );
  await assert.rejects(query(apiUrl, `UPDATE identity.device_link_code SET consumed_at = now() WHERE id = '${c1}'`), violates('device_link_code_immutable_ck'));
  await assert.rejects(query(apiUrl, `DELETE FROM identity.device_link_code WHERE id = '${c1}'`), /permission denied/);
  // Oturum iptal edildiyse yeni kod üretilemez.
  await query(apiUrl, `UPDATE identity.session SET revoked_at = now(), revoke_reason = 'logout' WHERE id = '${sh}'`);
  await assert.rejects(code(h, sh), violates('device_link_code_owner_ck'));
  await query(migratorUrl, `DELETE FROM identity.session WHERE guest_trip_id = '${trip}'`);
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${trip}'`);
});

test('grup radarı (GRP-05): üye kısıtları yalnız fonksiyonla ve yalnız kendi planında; grup araması üyelere; tarih seçeneği okunur', async () => {
  const org = await newUser('grad-org');
  const ua = await newUser('grad-a');
  const ub = await newUser('grad-b');
  const uc = await newUser('grad-c');
  const outsider = await newUser('grad-out');
  const { trip, member: orgMember } = await ownerTrip(org, 'planning');
  const token = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses)
     VALUES (uuidv7(), '${trip}', ${hexBytes(inviteHash(token))}, '${orgMember}', now() + interval '1 day', 10)`,
  );
  const [a, b, c, guest] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  for (const [u, id] of [[ua, a], [ub, b], [uc, c]] as const) await asJoiner('user', u, (cl) => cl.query(joinSql, [inviteHash(token), id, 'Üye', null]));
  await asJoiner('anonymous', null, (cl) => cl.query(joinSql, [inviteHash(token), guest, 'Mert', null]));
  // Organizatör gelmiyor ama dahil (AC6); a geliyor, b belki, c gelmiyor, misafir geliyor.
  await query(
    migratorUrl,
    `UPDATE trips.trip_member SET rsvp = CASE id WHEN '${orgMember}' THEN 'not_going' WHEN '${a}' THEN 'going' WHEN '${b}' THEN 'maybe' WHEN '${c}' THEN 'not_going'
                                              WHEN '${guest}' THEN 'going' ELSE rsvp END,
                                  pets_count = CASE id WHEN '${a}' THEN 1 ELSE 0 END,
                                  pets_size = CASE id WHEN '${a}' THEN 'small' ELSE NULL END
      WHERE trip_id = '${trip}'`,
  );
  await query(
    migratorUrl,
    `INSERT INTO trips.member_constraint (member_id, trip_id, origin_cell_id, district_name, max_drive_minutes,
                                          budget_pp_max_kurus, budget_mode, required_tags, preferred_tags)
     VALUES ('${orgMember}', '${trip}', ${KADIKOY_CELL}, 'Kadıköy', 120, 300000, 'flexible', '{}', '{lakeside}'),
            ('${a}', '${trip}', ${KADIKOY_CELL}, 'Kadıköy', 90, 200000, 'strict', '{parking}', '{quiet}'),
            ('${c}', '${trip}', ${KADIKOY_CELL}, 'Kadıköy', 60, 100000, 'strict', '{}', '{}')`,
  );

  type GroupRow = { member_id: string; role: string; rsvp: string; has_constraints: boolean; max_drive_minutes: number | null; budget_pp_max_kurus: string | null; budget_mode: string | null; required_tags: string[]; pets_count: number };
  const groupSql = 'SELECT member_id, role, rsvp, has_constraints, max_drive_minutes, budget_pp_max_kurus, budget_mode, required_tags, pets_count FROM trips.group_radar_members($1)';
  const asGuest = await asTripActor('guest', guest, (cl) => cl.query<GroupRow>(groupSql, [trip]));
  const byId = new Map(asGuest.rows.map((r) => [r.member_id, r]));
  assert.deepEqual([...byId.keys()].sort(), [orgMember, a, b, guest].sort(), 'gelmeyen üye yok; organizatör her zaman dahil');
  assert.deepEqual(
    [byId.get(orgMember)?.rsvp, byId.get(a)?.budget_pp_max_kurus, byId.get(a)?.budget_mode, byId.get(a)?.required_tags, byId.get(a)?.pets_count],
    ['not_going', '200000', 'strict', ['parking'], 1],
  );
  assert.deepEqual([byId.get(b)?.has_constraints, byId.get(b)?.max_drive_minutes, byId.get(b)?.required_tags], [false, null, []]);
  for (const [kind, id] of [['user', outsider], [null, null]] as const) {
    const none = await asTripActor(kind, id, (cl) => cl.query(groupSql, [trip]));
    assert.equal(none.rowCount, 0, `${kind}: başka plan`);
  }
  // Ayrılan üye artık okuyamaz ve listede görünmez.
  await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = '${b}'`);
  assert.equal((await asTripActor('user', ub, (cl) => cl.query(groupSql, [trip]))).rowCount, 0);
  assert.equal((await asTripActor('user', org, (cl) => cl.query(groupSql, [trip]))).rowCount, 3);

  // Grup araması: üye kendi türüyle ve kendi planına ekler; okuma planın üyelerine.
  const summary = `'{"memberCount": 3, "unconstrainedCount": 1, "budgetApplied": true, "budgetMode": "strict"}'::jsonb`;
  const groupInsert = (over: Record<string, string>) =>
    radarInsert({ source: "'group'", trip: `'${trip}'`, cell: 'NULL', drive: '120', ...over }, { column: 'group_summary', value: summary });
  const [byUser] = (await asTripActor('user', ua, (cl) => cl.query<{ id: string }>(groupInsert({ actor: "'user'", user: `'${ua}'` })))).rows;
  const [byGuest] = (await asTripActor('guest', guest, (cl) => cl.query<{ id: string }>(groupInsert({ actor: "'guest'" })))).rows;
  assert.ok(byUser && byGuest);
  for (const [label, kind, id, over] of [
    ['üye olmayan', 'user', outsider, { actor: "'user'", user: `'${outsider}'` }],
    ['başkası adına', 'user', ua, { actor: "'user'", user: `'${org}'` }],
    ['misafir kullanıcı gibi', 'guest', guest, { actor: "'user'", user: `'${ua}'` }],
    ['anonim', null, null, { actor: "'anonymous'" }],
    ['ayrılan üye', 'user', ub, { actor: "'user'", user: `'${ub}'` }],
  ] as const) {
    await assert.rejects(asTripActor(kind, id, (cl) => cl.query(groupInsert(over))), /row-level security/, label);
  }
  await assert.rejects(query(migratorUrl, radarInsert({ source: "'group'", trip: `'${trip}'`, cell: 'NULL' })), /radar_search_trip_summary_ck/);
  await assert.rejects(query(migratorUrl, radarInsert({}, { column: 'group_summary', value: summary })), /radar_search_trip_summary_ck/);
  const seen = async (kind: 'user' | 'guest' | null, id: string | null) =>
    (await asTripActor(kind, id, (cl) => cl.query<{ id: string }>('SELECT id FROM radar.radar_search WHERE trip_id = $1 ORDER BY id', [trip]))).rows.map((r) => r.id);
  assert.deepEqual(await seen('user', org), [byUser.id, byGuest.id].sort());
  assert.deepEqual(await seen('guest', guest), [byUser.id, byGuest.id].sort());
  assert.deepEqual(await seen('user', outsider), []);
  assert.deepEqual(await seen('user', ub), [], 'ayrılan üye grup aramasını görmez');
  assert.deepEqual(await seen(null, null), []);
  // Form araması kuralı değişmedi: kullanıcı araması yalnız sahibine, anonim herkese.
  const [own] = (await asTripActor('user', ua, (cl) => cl.query<{ id: string }>(radarInsert({ actor: "'user'", user: `'${ua}'` })))).rows;
  const formSeen = await asTripActor('user', org, (cl) => cl.query('SELECT 1 FROM radar.radar_search WHERE id = $1', [own?.id]));
  assert.equal(formSeen.rowCount, 0);

  // Tarih seçeneği: aralık okunur, plan anlık görüntüsü okunamaz; başka planınki görünmez.
  const [poll] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.poll (id, trip_id, type, created_by_member_id) VALUES (uuidv7(), '${trip}', 'date', '${orgMember}') RETURNING id`,
  );
  const [option] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
     VALUES ('${poll?.id}', '${trip}', 'date', current_date + 3, current_date + 4, '${orgMember}') RETURNING id`,
  );
  const opt = await asTripActor('guest', guest, (cl) =>
    cl.query<{ days: number }>('SELECT end_date - start_date AS days FROM trips.poll_option WHERE id = $1 AND removed_at IS NULL', [option?.id]),
  );
  assert.deepEqual(opt.rows, [{ days: 1 }]);
  await assert.rejects(asTripActor('guest', guest, (cl) => cl.query('SELECT source_plan_suggestion_id FROM trips.poll_option')), /permission denied/);
  assert.equal((await asTripActor('user', outsider, (cl) => cl.query('SELECT id FROM trips.poll_option WHERE id = $1', [option?.id]))).rowCount, 0);

  await query(migratorUrl, `DELETE FROM radar.radar_search WHERE trip_id = '${trip}' OR id = '${own?.id}'`);
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${trip}'`);
});

test('oylar (GRP-06): tek oy, yalnız kendi oyu, anonimlikte eşleşme gizli, son tarihte kapanma, üyelik bitince oy', async () => {
  const org = await newUser('vote-org');
  const ua = await newUser('vote-a');
  const ub = await newUser('vote-b');
  const outsider = await newUser('vote-out');
  const { trip, member: orgMember } = await ownerTrip(org, 'planning');
  const token = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses)
     VALUES (uuidv7(), '${trip}', ${hexBytes(inviteHash(token))}, '${orgMember}', now() + interval '1 day', 10)`,
  );
  const [a, b, g1, g2, g3] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await asJoiner('user', ua, (cl) => cl.query(joinSql, [inviteHash(token), a, 'Ada', null]));
  await asJoiner('user', ub, (cl) => cl.query(joinSql, [inviteHash(token), b, 'Bora', null]));
  for (const g of [g1, g2, g3]) await asJoiner('anonymous', null, (cl) => cl.query(joinSql, [inviteHash(token), g, 'Misafir', null]));

  // Oylama ve seçenekler api bağlamında (organizatör).
  const [poll] = (
    await asTripActor('user', org, (cl) =>
      cl.query<{ id: string }>(
        `INSERT INTO trips.poll (id, trip_id, type, closes_at, created_by_member_id) VALUES (uuidv7(), $1, 'date', now() + interval '1 day', $2) RETURNING id`,
        [trip, orgMember],
      ),
    )
  ).rows;
  assert.ok(poll);
  const options = (
    await asTripActor('user', org, (cl) =>
      cl.query<{ id: string }>(
        `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
         VALUES ($1, $2, 'date', current_date + 5, current_date + 6, $3), ($1, $2, 'date', current_date + 12, current_date + 13, $3),
                ($1, $2, 'date', current_date + 19, current_date + 20, $3)
         RETURNING id`,
        [poll.id, trip, orgMember],
      ),
    )
  ).rows.map((r) => r.id);
  const [o1, o2, o3] = options as [string, string, string];
  const voteSql = `INSERT INTO trips.vote (option_id, member_id, poll_id, trip_id, poll_type, date_value) VALUES ($1, $2, $3, $4, 'date', $5)`;
  const vote = (kind: 'user' | 'guest', actor: string, member: string, option: string, value: string) =>
    asTripActor(kind, actor, (cl) => cl.query(voteSql, [option, member, poll.id, trip, value]));

  await vote('user', ua, a, o1, 'yes');
  await vote('user', ub, b, o1, 'no');
  await vote('user', ub, b, o2, 'yes');
  // Tek oy (AC2, BUS-02), yalnız kendi oyu, plan dışı, güncelleme yok, tür ve seçenek tutarlılığı.
  await assert.rejects(vote('user', ua, a, o1, 'maybe'), /vote_pk/);
  await assert.rejects(vote('user', ua, b, o3, 'yes'), /row-level security/, 'başkası adına');
  await assert.rejects(vote('user', outsider, a, o3, 'yes'), /row-level security/, 'plan dışı');
  await assert.rejects(asTripActor('user', ua, (cl) => cl.query("UPDATE trips.vote SET date_value = 'no'")), /permission denied/);
  await assert.rejects(
    asTripActor('user', ua, (cl) => cl.query(`INSERT INTO trips.vote (option_id, member_id, poll_id, trip_id, poll_type, plan_rank) VALUES ($1, $2, $3, $4, 'date', 1)`, [o3, a, poll.id, trip])),
    /vote_date_value_ck|vote_kind_ck/,
  );
  const other = await ownerTrip(ua, 'planning');
  const [foreignPoll] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.poll (id, trip_id, type, created_by_member_id) VALUES (uuidv7(), '${other.trip}', 'date', '${other.member}') RETURNING id`,
  );
  const [foreignOption] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
     VALUES ('${foreignPoll?.id}', '${other.trip}', 'date', current_date + 5, current_date + 6, '${other.member}') RETURNING id`,
  );
  await assert.rejects(vote('user', ua, a, foreignOption?.id ?? '', 'yes'), /vote_option_fk/, 'başka oylamanın seçeneği');

  // Okuma (AC5): anonim değilken üyeler isimli oyları görür; anonim olunca yalnız kendi oyu. Sayım fonksiyonu kimlik döndürmez.
  const seen = (kind: 'user' | 'guest', actor: string) =>
    asTripActor(kind, actor, (cl) => cl.query<{ member_id: string }>('SELECT member_id FROM trips.vote WHERE poll_id = $1', [poll.id])).then((r) =>
      r.rows.map((x) => x.member_id).sort(),
    );
  assert.deepEqual(await seen('user', org), [a, b, b].sort());
  assert.deepEqual(await seen('user', outsider), []);
  const tallies = (kind: 'user' | 'guest', actor: string) =>
    asTripActor(kind, actor, (cl) =>
      cl.query<{ option_id: string; yes_count: number; maybe_count: number; no_count: number }>(
        'SELECT option_id, yes_count, maybe_count, no_count FROM trips.poll_tallies($1) ORDER BY option_id',
        [trip],
      ),
    ).then((r) => r.rows);
  const expected = [
    { option_id: o1, yes_count: 1, maybe_count: 0, no_count: 1 },
    { option_id: o2, yes_count: 1, maybe_count: 0, no_count: 0 },
  ].sort((x, y) => (x.option_id < y.option_id ? -1 : 1));
  assert.deepEqual(await tallies('user', org), expected);
  assert.deepEqual(await tallies('user', outsider), []);
  await query(migratorUrl, `UPDATE trips.poll SET anonymous = true WHERE id = '${poll.id}'`);
  assert.deepEqual(await seen('user', org), []);
  assert.deepEqual(await seen('user', ub), [b, b]);
  assert.deepEqual(await tallies('user', ua), expected, 'anonimlikte sayım aynı');
  const columns = await query<{ attname: string }>(
    migratorUrl,
    "SELECT unnest(proargnames) AS attname FROM pg_proc WHERE proname = 'poll_tallies' AND pronamespace = 'trips'::regnamespace",
  );
  assert.ok(!columns.some((c) => c.attname === 'member_id'), 'sayım üye kimliği döndürmez');

  // Kaldırılan seçeneğe oy yok; geri çekme yalnız kendi oyu.
  await query(migratorUrl, `UPDATE trips.poll_option SET removed_at = now() WHERE id = '${o3}'`);
  await assert.rejects(vote('user', ua, a, o3, 'yes'), violates('vote_option_active_ck'));
  assert.equal((await asTripActor('user', ua, (cl) => cl.query('DELETE FROM trips.vote WHERE member_id = $1', [b]))).rowCount, 0);

  // Birleştirmede oy (41 §10): hedefte oy yoksa taşınır; ikisinde de varsa daha yeni oy kümesi kalır.
  await vote('guest', g3, g3, o2, 'no');
  await vote('guest', g1, g1, o2, 'maybe');
  const ballots = async (member: string) =>
    (await query<{ option_id: string; date_value: string }>(migratorUrl, `SELECT option_id, date_value FROM trips.vote WHERE member_id = '${member}' ORDER BY option_id`)).map(
      (r) => [r.option_id, r.date_value],
    );
  const sorted = (xs: string[][]) => xs.sort((x, y) => ((x[0] ?? '') < (y[0] ?? '') ? -1 : 1));
  await query(migratorUrl, `SELECT trips.apply_member_merge('${trip}', '${g1}', '${orgMember}', NULL)`);
  assert.deepEqual(await ballots(orgMember), [[o2, 'maybe']], 'organizatörde oy yoktu: taşındı');
  assert.deepEqual(await ballots(g1), []);
  await vote('guest', g2, g2, o1, 'no');
  await query(migratorUrl, `SELECT trips.apply_member_merge('${trip}', '${g2}', '${a}', NULL)`);
  assert.deepEqual(await ballots(a), [[o1, 'no']], 'misafirin oyu daha yeni: hedefinki yerine');
  await query(migratorUrl, `SELECT trips.apply_member_merge('${trip}', '${g3}', '${a}', NULL)`);
  assert.deepEqual(await ballots(a), [[o1, 'no']], 'hedefin oyu daha yeni: misafirinki silindi');
  assert.deepEqual(await ballots(g3), []);

  // Ayrılan üyenin oyu silinir; sayıma girmez.
  const left = await asTripActor('user', ub, (cl) => cl.query<{ outcome: string }>('SELECT outcome FROM trips.end_membership($1)', [b]));
  assert.equal(left.rows[0]?.outcome, 'left');
  assert.deepEqual(await ballots(b), []);
  assert.deepEqual(
    sorted((await tallies('user', org)).map((t) => [t.option_id, `${t.yes_count}/${t.maybe_count}/${t.no_count}`])),
    sorted([[o1, '0/0/1'], [o2, '0/1/0']]),
  );

  // Son tarih (AC4): süresi geçince oy yazılmaz, geri çekilmez; worker sistem olarak kapatır.
  await query(migratorUrl, `UPDATE trips.poll SET closes_at = now() - interval '1 second' WHERE id = '${poll.id}'`);
  await assert.rejects(vote('user', ua, a, o2, 'yes'), violates('vote_poll_open_ck'));
  assert.equal((await asTripActor('user', ua, (cl) => cl.query('DELETE FROM trips.vote WHERE member_id = $1', [a]))).rowCount, 0);
  const closed = await query<{ poll_id: string; trip_id: string; poll_type: string }>(workerUrl, 'SELECT * FROM trips.close_due_polls(100)');
  assert.ok(closed.some((r) => r.poll_id === poll.id && r.trip_id === trip && r.poll_type === 'date'));
  assert.deepEqual(await query(workerUrl, `SELECT * FROM trips.close_due_polls(100) WHERE poll_id = '${poll.id}'`), []);
  const [state] = await query<{ status: string; closed_by: string; closed_by_member_id: string | null }>(
    migratorUrl,
    `SELECT status, closed_by, closed_by_member_id FROM trips.poll WHERE id = '${poll.id}'`,
  );
  assert.deepEqual(state, { status: 'closed', closed_by: 'system', closed_by_member_id: null });
  await assert.rejects(query(workerUrl, 'SELECT * FROM trips.vote'), /permission denied/);
  await assert.rejects(query(apiUrl, 'SELECT * FROM trips.close_due_polls(1)'), /permission denied/);

  // Plan `planning` dışındaysa açık oylamada da oy yok (BUS-01).
  await query(migratorUrl, `UPDATE trips.trip SET status = 'cancelled' WHERE id = '${other.trip}'`);
  await assert.rejects(
    asTripActor('user', ua, (cl) => cl.query(voteSql, [foreignOption?.id, other.member, foreignPoll?.id, other.trip, 'yes'])),
    violates('vote_poll_open_ck'),
  );

  await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN ('${trip}', '${other.trip}')`);
});

test('analitik (PLT-01): sözlük kapalı; sayaç her olayda, satır yalnız rızalı etkin kullanıcıda; rıza geri alma ve saklama siler; tablolar uygulamaya kapalı; North Star', async () => {
  const a = await newUser('analytics-a');
  const b = await newUser('analytics-b');
  const ref = (n: number) => `'\\x${n.toString(16).padStart(2, '0').repeat(32)}'::bytea`;
  const consent = (user: string, action: 'granted' | 'withdrawn') =>
    query(
      migratorUrl,
      `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel)
       VALUES ('user', '${user}', 'analytics_cookies', '${action}', 'cerez', 'test', 'web')`,
    );
  const record = async (event: string, dim: string, user: string | null, actor: string, trip = 'NULL') =>
    (
      await query<{ ok: boolean }>(
        apiUrl,
        `SELECT platform.record_analytics('${event}', '${dim}', ${user === null ? 'NULL' : `'${user}'`}::uuid, ${actor}, ${trip}) AS ok`,
      )
    )[0]?.ok;
  const counter = async (event: string, dim = '') =>
    Number(
      (
        await query<{ n: string }>(
          migratorUrl,
          `SELECT coalesce(sum(count), 0)::text AS n FROM platform.analytics_counter
            WHERE day = (now() AT TIME ZONE 'Europe/Istanbul')::date AND event_name = '${event}' AND dimension = '${dim}'`,
        )
      )[0]?.n,
    );
  const rows = async (actor: number) =>
    Number((await query<{ n: string }>(migratorUrl, `SELECT count(*)::text AS n FROM platform.analytics_event WHERE actor_ref = ${ref(actor)}`))[0]?.n);
  const created: string[] = [];
  let c = '';
  try {
    // Uygulama rolleri tablolara doğrudan erişemez.
    await assert.rejects(query(apiUrl, 'SELECT count(*) FROM platform.analytics_event'), /permission denied/);
    await assert.rejects(query(apiUrl, 'SELECT count(*) FROM platform.analytics_counter'), /permission denied/);
    await assert.rejects(query(apiUrl, `INSERT INTO platform.analytics_counter (day, event_name) VALUES (current_date, 'trip_created')`), /permission denied/);
    await assert.rejects(query(workerUrl, 'SELECT count(*) FROM platform.analytics_event'), /permission denied/);
    await assert.rejects(query(apiUrl, 'SELECT * FROM platform.v_north_star_weekly'), /permission denied/);
    await assert.rejects(query(workerUrl, `SELECT platform.record_analytics('trip_created', '', NULL, NULL, NULL)`), /permission denied/);

    // Anonim olay: yalnız sayaç; aktörsüz plan ya da kimliksiz takma ad olmaz.
    const before = await counter('invite_opened');
    assert.equal(await record('invite_opened', '', null, 'NULL'), false);
    assert.equal(await counter('invite_opened'), before + 1);
    await assert.rejects(query(apiUrl, `SELECT platform.record_analytics('invite_opened', '', NULL, ${ref(1)}, NULL)`), /actor reference/);
    await assert.rejects(query(apiUrl, `SELECT platform.record_analytics('trip_created', '', '${a}', NULL, NULL)`), /actor reference/);
    await assert.rejects(query(apiUrl, `SELECT platform.record_analytics('trip_created', '', NULL, NULL, ${ref(2)})`), /actor reference/);

    // Sözlük ve boyut biçimi kapalı; takma kimlik 32 bayt.
    await assert.rejects(record('page_viewed', '', null, 'NULL'), violates('analytics_counter_name_ck'));
    await assert.rejects(record('rsvp_set', 'Ad=Ece', null, 'NULL'), violates('analytics_counter_dimension_ck'));
    await assert.rejects(record('rsvp_set', 'email=ece@x', null, 'NULL'), violates('analytics_counter_dimension_ck'));
    await assert.rejects(record('rsvp_set', `rsvp=${'g'.repeat(20)}`, null, 'NULL'), violates('analytics_counter_dimension_ck'));

    // Rıza yok: sayaç artar, satır yok. Rıza var: satır da yazılır (yalnız takma kimlikler).
    const rsvp = await counter('rsvp_set', 'rsvp=going');
    assert.equal(await record('rsvp_set', 'rsvp=going', a, ref(1)), false);
    await consent(a, 'granted');
    assert.equal(await record('rsvp_set', 'rsvp=going', a, ref(1), ref(9)), true);
    assert.equal(await counter('rsvp_set', 'rsvp=going'), rsvp + 2);
    assert.equal(await rows(1), 1);
    await assert.rejects(query(apiUrl, `SELECT platform.record_analytics('rsvp_set', '', '${a}', '\\x01'::bytea, NULL)`), violates('analytics_event_actor_ck'));
    // Satır değişmez (sahip de güncelleyemez).
    await assert.rejects(query(migratorUrl, `UPDATE platform.analytics_event SET event_name = 'vote_cast' WHERE actor_ref = ${ref(1)}`), /ekle-yalnız|değiştirilemez|immutable|reject/i);

    // Rıza geri alındı: yeni satır yazılmaz; unutma yalnız o kişinin satırlarını siler.
    await consent(b, 'granted');
    assert.equal(await record('vote_cast', '', b, ref(2)), true);
    await consent(a, 'withdrawn');
    assert.equal(await record('vote_cast', '', a, ref(1)), false);
    assert.deepEqual(await query(apiUrl, `SELECT platform.forget_analytics_actor('${a}', ${ref(1)}) AS n`), [{ n: 1 }]);
    assert.equal(await rows(1), 0);
    assert.equal(await rows(2), 1);
    await assert.rejects(query(apiUrl, `SELECT platform.forget_analytics_actor(NULL, ${ref(1)})`), /actor and reference/);

    // Hesap silme talebinde (etkin değil) satır yazılmaz.
    await query(migratorUrl, `UPDATE identity.app_user SET status = 'suspended' WHERE id = '${b}'`);
    assert.equal(await record('vote_cast', '', b, ref(2)), false);
    assert.equal(await rows(2), 1);

    // Saklama: 13 aydan eski satır ve 25 aydan eski sayaç silinir; yenisi kalır.
    await query(migratorUrl, `ALTER TABLE platform.analytics_event DISABLE TRIGGER analytics_event_immutable`);
    try {
      await query(migratorUrl, `UPDATE platform.analytics_event SET occurred_at = now() - interval '14 months' WHERE actor_ref = ${ref(2)}`);
    } finally {
      await query(migratorUrl, `ALTER TABLE platform.analytics_event ENABLE TRIGGER analytics_event_immutable`);
    }
    await query(
      migratorUrl,
      `INSERT INTO platform.analytics_counter (day, event_name, dimension, count) VALUES
         ((now() AT TIME ZONE 'Europe/Istanbul')::date - interval '26 months', 'trip_created', 'test=old', 3),
         ((now() AT TIME ZONE 'Europe/Istanbul')::date - interval '24 months', 'trip_created', 'test=keep', 3)`,
    );
    await assert.rejects(query(workerUrl, 'SELECT platform.purge_analytics(0)'), /batch_size/);
    const purged = await query<{ n: number }>(workerUrl, 'SELECT platform.purge_analytics(1000) AS n');
    assert.ok((purged[0]?.n ?? 0) >= 2);
    assert.equal(await rows(2), 0);
    assert.deepEqual(
      await query(migratorUrl, `SELECT dimension FROM platform.analytics_counter WHERE dimension LIKE 'test=%' ORDER BY 1`),
      [{ dimension: 'test=keep' }],
    );

    // North Star: kararı kilitli ve en az 3 "Geliyorum"; çıkarılan üye ve iptal edilen plan sayılmaz.
    const week = async () =>
      Number(
        (
          await query<{ n: string }>(
            migratorUrl,
            `SELECT coalesce(sum(decided_trips), 0)::text AS n FROM platform.v_north_star_weekly
              WHERE week_start = date_trunc('week', now() AT TIME ZONE 'Europe/Istanbul')::date`,
          )
        )[0]?.n,
      );
    const start = await week();
    const { trip, member } = await ownerTrip(a, 'planning');
    created.push(trip);
    c = await newUser('analytics-c');
    for (const [user, name] of [[b, 'Banu'], [c, 'Cem']] as const) {
      await query(
        migratorUrl,
        `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES (uuidv7(), '${trip}', '${user}', '${name}', 'member', 'going')`,
      );
    }
    await query(migratorUrl, `UPDATE trips.trip SET active_member_count = 3 WHERE id = '${trip}'`);
    assert.equal(await week(), start, 'karar yokken sayılmaz');
    await query(migratorUrl, `UPDATE trips.trip SET status = 'decided', current_decision_id = '${await insertDecision(trip, member)}' WHERE id = '${trip}'`);
    assert.equal(await week(), start + 1);
    await query(migratorUrl, `UPDATE trips.trip_member SET rsvp = 'maybe' WHERE trip_id = '${trip}' AND user_id = '${c}'`);
    assert.equal(await week(), start, 'iki "Geliyorum" yetmez');
    await query(migratorUrl, `UPDATE trips.trip_member SET rsvp = 'going' WHERE trip_id = '${trip}' AND user_id = '${c}'`);
    await query(migratorUrl, `UPDATE trips.trip SET status = 'cancelled', cancel_reason = 'x' WHERE id = '${trip}'`);
    assert.equal(await week(), start, 'iptal edilen plan sayılmaz');
  } finally {
    await query(migratorUrl, `DELETE FROM platform.analytics_counter WHERE dimension LIKE 'test=%'`);
    for (const t of created) await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${t}'`).catch(() => undefined);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE id IN ('${a}', '${b}'${c === '' ? '' : `, '${c}'`})`).catch(() => undefined);
  }
});

test('AI bütçe defteri (AI-03): fiyatsız model başlamaz, paralel rezervasyon sınırı aşamaz, kapanış maliyeti, süpürme', async () => {
  const model = `test-model-${Date.now().toString(36)}`;
  const actor = '01938a30-0000-7000-8000-00000000ab01';
  const reserve = (id: string, limits: { calls?: number | null; cost?: number | null; global?: number | null } = {}) =>
    query<{ status: string; created_at: Date; reserved_cost_micros: string; denied_by: string | null }>(
      apiUrl,
      `SELECT * FROM assistant.ai_reserve('${id}', '${actor}', 'user', 'narrate', '${model}', 1, 2000, 400,
        ${limits.calls === undefined ? 20 : (limits.calls ?? 'NULL')}, ${limits.cost === undefined ? 100000 : (limits.cost ?? 'NULL')},
        NULL, ${limits.global === undefined ? 15000000 : (limits.global ?? 'NULL')}, NULL)`,
    );
  const uuid = () => randomUUID();
  try {
    // Uygulama rolleri tablolara doğrudan erişemez.
    for (const t of ['assistant.model_price', 'assistant.ai_call_ledger', 'assistant.ai_budget_counter']) {
      await assert.rejects(query(apiUrl, `SELECT 1 FROM ${t}`), /permission denied/, t);
      await assert.rejects(query(workerUrl, `SELECT 1 FROM ${t}`), /permission denied/, t);
    }
    await assert.rejects(query(workerUrl, `SELECT assistant.ai_settle(uuidv7(), now(), 'ok', 1, 1, 0, 0, 1, 1, NULL)`), /permission denied/);
    await assert.rejects(query(apiUrl, `SELECT assistant.ai_sweep_reserved(interval '2 minutes')`), /permission denied/);

    // Fiyat yok: satır yazılmaz, çağrı başlamaz.
    assert.equal((await reserve(uuid()))[0]?.status, 'price_missing');
    await query(
      migratorUrl,
      `INSERT INTO assistant.model_price (provider, model_id, input_micros_per_mtok, output_micros_per_mtok, source_url, verified_at, valid_from)
       VALUES ('test', '${model}', 100000, 500000, 'https://example.test/pricing', now(), now() - interval '1 day')`,
    );
    await assert.rejects(
      query(
        migratorUrl,
        `INSERT INTO assistant.model_price (provider, model_id, input_micros_per_mtok, output_micros_per_mtok, source_url, verified_at, valid_from)
         VALUES ('test', '${model}', 1, 1, 'https://example.test/pricing', now(), now())`,
      ),
      /model_price_open_uq/,
      'aynı model için ikinci açık uçlu fiyat',
    );

    // Rezervasyon: 1 × ceil(2000 × 0,1 + 400 × 0,5) = 400 mikro.
    const id = uuid();
    const [r] = await reserve(id);
    assert.equal(r?.status, 'reserved');
    assert.equal(r?.reserved_cost_micros, '400');
    // Kapanış: ceil(1200 × 0,1) + ceil(150 × 0,5) = 120 + 75 = 195 mikro.
    const created = r?.created_at.toISOString();
    const [settled] = await query<{ c: string }>(apiUrl, `SELECT assistant.ai_settle('${id}', '${created}', 'ok', 1200, 150, 0, 0, 1, 900, NULL) AS c`);
    assert.equal(settled?.c, '195');
    const [again] = await query<{ c: string | null }>(apiUrl, `SELECT assistant.ai_settle('${id}', '${created}', 'ok', 1, 1, 0, 0, 1, 1, NULL) AS c`);
    assert.equal(again?.c, null, 'kapanmış satır yeniden kapanmaz');
    const [counter] = await query<{ calls: number; narrate_calls: number; cost_micros: string; reserved_micros: string }>(
      migratorUrl,
      `SELECT calls, narrate_calls, cost_micros::text, reserved_micros::text FROM assistant.ai_budget_counter
        WHERE day = assistant.ai_day(now()) AND actor_ref = '${actor}'`,
    );
    assert.deepEqual(counter, { calls: 1, narrate_calls: 1, cost_micros: '195', reserved_micros: '0' });

    // Paralel: maliyet sınırı 195 + 2 × 400 = 995; on paralel istekten yalnız ikisi rezerve olur.
    const results = await Promise.all(Array.from({ length: 10 }, () => reserve(uuid(), { cost: 995 })));
    const statuses = results.map((x) => x[0]?.status);
    assert.equal(statuses.filter((s) => s === 'reserved').length, 2, statuses.join(','));
    assert.equal(statuses.filter((s) => s === 'denied').length, 8);
    const [denied] = await query<{ n: string }>(
      migratorUrl,
      `SELECT count(*)::text AS n FROM assistant.ai_call_ledger WHERE actor_ref = '${actor}' AND status = 'budget_denied'
          AND cost_micros = 0 AND reserved_cost_micros = 0 AND error_code = 'budget_actor_cost'`,
    );
    assert.equal(denied?.n, '8');
    // Amaç başına günlük çağrı sınırı: bu aktör bugün 3 anlatım yaptı.
    assert.equal((await reserve(uuid(), { calls: 3, cost: null }))[0]?.denied_by, 'actor_calls');

    // Süpürme: açık iki rezervasyon 2 dakikadan eski sayılınca `unknown` olur ve rezervasyon tutarı maliyet sayılır.
    await query(migratorUrl, `UPDATE assistant.ai_call_ledger SET created_at = created_at - interval '5 minutes' WHERE actor_ref = '${actor}' AND status = 'reserved'`);
    const [swept] = await query<{ n: number }>(workerUrl, `SELECT assistant.ai_sweep_reserved(interval '2 minutes') AS n`);
    assert.equal(swept?.n, 2);
    const [after] = await query<{ cost: string; reserved: string }>(
      migratorUrl,
      `SELECT cost_micros::text AS cost, reserved_micros::text AS reserved FROM assistant.ai_budget_counter
        WHERE day = assistant.ai_day(now()) AND actor_ref = '${actor}'`,
    );
    assert.deepEqual(after, { cost: '995', reserved: '0' });
    const [unknown] = await query<{ n: string }>(
      migratorUrl,
      `SELECT count(*)::text AS n FROM assistant.ai_call_ledger WHERE actor_ref = '${actor}' AND status = 'unknown' AND cost_micros = 400 AND error_code = 'swept'`,
    );
    assert.equal(unknown?.n, '2');
    // Global sınır: bütün aktörlerin toplamı.
    assert.equal((await reserve(uuid(), { calls: null, cost: null, global: 1 }))[0]?.denied_by, 'global');
  } finally {
    await query(migratorUrl, `DELETE FROM assistant.ai_call_ledger WHERE actor_ref = '${actor}'`);
    await query(migratorUrl, `DELETE FROM assistant.ai_budget_counter WHERE actor_ref = '${actor}'`);
    await query(migratorUrl, `DELETE FROM assistant.model_price WHERE model_id = '${model}'`);
  }
});

test('D3-02 (BUS-05, AZ-01): 0049 öncesi kapsamsız plan iletisi 0051 ile sonlanır; yenisi yazılamaz; silinen plan etkin sayılmaz', async () => {
  // 0051 ve sonrası geri alınır; 0049 öncesinden kalmış gibi kapsamsız satırlar yazılır; yükseltme yeniden uygulanır.
  const later = (await migrator.status()).filter((m) => m.applied && Number(m.version) >= 51).length;
  await migrator.down(later);
  const ids = { pending: randomUUID(), failed: randomUUID(), sent: randomUUID(), login: randomUUID() };
  const insert = (id: string, template: string, status: string) =>
    withOwner((c) =>
      c.query(
        `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, status, sent_at)
         VALUES ($1, 'transactional', 'eski@example.test', decode(repeat('cd', 32), 'hex'), $2, '1', $3, CASE WHEN $3 = 'sent' THEN now() END)`,
        [id, template, status],
      ),
    );
  await insert(ids.pending, 'trip_notice', 'pending');
  await insert(ids.failed, 'daily_digest', 'failed');
  await insert(ids.sent, 'trip_notice', 'sent');
  await insert(ids.login, 'login_code', 'pending');
  await migrator.up();

  const rows = await query<{ id: string; status: string; last_error_code: string | null }>(
    migratorUrl,
    `SELECT id, status, last_error_code FROM notifications.email_outbox WHERE id IN ('${Object.values(ids).join("','")}')`,
  );
  const state = (id: string) => rows.find((r) => r.id === id);
  assert.deepEqual([state(ids.pending)?.status, state(ids.pending)?.last_error_code], ['expired', 'scope_missing']);
  assert.deepEqual([state(ids.failed)?.status, state(ids.failed)?.last_error_code], ['expired', 'scope_missing']);
  assert.deepEqual([state(ids.sent)?.status, state(ids.sent)?.last_error_code], ['sent', null]);
  assert.deepEqual([state(ids.login)?.status, state(ids.login)?.last_error_code], ['pending', null]);

  // Kapsamsız yeni plan iletisi yazılamaz; kapsamlı olan ve plan dışı şablon yazılır.
  const user = await newUser('d302');
  await assert.rejects(insert(randomUUID(), 'trip_notice', 'pending'), /email_outbox_plan_scope_ck/);
  await assert.rejects(insert(randomUUID(), 'daily_digest', 'failed'), /email_outbox_plan_scope_ck/);
  const scoped = randomUUID();
  await withOwner((c) =>
    c.query(
      `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, scope_user_id, scope_trip_ids)
       VALUES ($1, 'transactional', 'yeni@example.test', decode(repeat('cd', 32), 'hex'), 'trip_notice', '1', $2, ARRAY[uuidv7()])`,
      [scoped, user],
    ),
  );

  // Silinen plan: üyelik satırı yerinde olsa da kullanıcı ve üye kimliğiyle etkin sayılmaz.
  const { trip, member } = await ownerTrip(user);
  const active = async (byUser: boolean) =>
    (
      await query<{ t: string[] }>(
        workerUrl,
        `SELECT notifications.recipient_active_trips(${byUser ? `'${user}'` : 'NULL'}, ${byUser ? 'NULL' : `'${member}'`}, ARRAY['${trip}']::uuid[]) AS t`,
      )
    )[0]?.t;
  assert.deepEqual(await active(true), [trip]);
  assert.deepEqual(await active(false), [trip]);
  await query(migratorUrl, `UPDATE trips.trip SET deleted_at = now() WHERE id = '${trip}'`);
  assert.deepEqual(await active(true), []);
  assert.deepEqual(await active(false), []);

  await query(migratorUrl, `DELETE FROM notifications.email_outbox WHERE id IN ('${[...Object.values(ids), scoped].join("','")}')`);
});

test('BE-A G-01 (0052, 0055; BUS-01, AZ-01, AZ-04, ACC-03): planı api yalnız organizatörken siler, geri getiremez; bekleme listesine api yalnız fonksiyonla yazar, tabloyu okuyamaz; pazarlama isteği doğrulanmadan İYS\'ye gitmez; geri alınabilir', async () => {
  const org = await newUser('g01-org');
  const member = await newUser('g01-uye');
  const { trip, member: orgMember } = await ownerTrip(org, 'planning');
  const [m] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES (uuidv7(), '${trip}', '${member}', 'Üye', 'member', 'going') RETURNING id`,
  );
  const remove = (userId: string, sqlText = `UPDATE trips.trip SET deleted_at = now(), purge_after = now() WHERE id = '${trip}'`) =>
    asApiUser(userId, (c) => c.query(sqlText));

  // Üye silemez. Organizatörün silmesinde temizlik zamanını veritabanı kurar (0055; ayrıntı D4 testinde).
  await assert.rejects(remove(member), /only the organizer deletes a trip/);
  await remove(org, `UPDATE trips.trip SET deleted_at = now() WHERE id = '${trip}'`);
  const [gone] = await query<{ deleted: boolean; purge: boolean }>(
    migratorUrl,
    `SELECT deleted_at IS NOT NULL AS deleted, purge_after IS NOT NULL AS purge FROM trips.trip WHERE id = '${trip}'`,
  );
  assert.deepEqual(gone, { deleted: true, purge: true });
  // Geri getirme ve silme zamanını boşaltma: silinen plan api'ye görünmez (0055 yardımcıları), güncelleme satır bulmaz;
  // tetikleyici ikinci bariyer olarak durur (sahip bakım yolu dışarıda).
  assert.equal((await remove(org, `UPDATE trips.trip SET deleted_at = NULL WHERE id = '${trip}'`)).rowCount, 0);
  assert.equal((await remove(org, `UPDATE trips.trip SET purge_after = NULL WHERE id = '${trip}'`)).rowCount, 0);
  const [still] = await query<{ deleted: boolean; purge: boolean }>(
    migratorUrl,
    `SELECT deleted_at IS NOT NULL AS deleted, purge_after IS NOT NULL AS purge FROM trips.trip WHERE id = '${trip}'`,
  );
  assert.deepEqual(still, { deleted: true, purge: true });

  // Silinen planın kayıtlı üyeleri (worker): misafir yok; silinmemiş planda boş.
  const audience = (id: string) =>
    query<{ member_id: string }>(workerUrl, `SELECT member_id FROM trips.notice_deleted_audience('${id}') ORDER BY member_id`);
  assert.deepEqual((await audience(trip)).map((r) => r.member_id).sort(), [orgMember, m?.id ?? ''].sort());
  const other = await ownerTrip(org);
  assert.deepEqual(await audience(other.trip), []);
  await query(
    workerUrl,
    `INSERT INTO notifications.notification (recipient_user_id, type, title, body, dedupe_key) VALUES ('${member}', 'trip_deleted', 'Test planı', 'Silindi.', 'g01.${trip}')`,
  );

  // Bekleme listesi: api tabloyu okuyamaz ve doğrudan yazamaz; fonksiyon ikinci kaydı yok sayar.
  const address = `g01.${Date.now().toString(36)}@example.test`;
  await assert.rejects(query(apiUrl, 'SELECT count(*) FROM identity.waitlist_entry'), /permission denied/);
  await assert.rejects(
    query(apiUrl, `INSERT INTO identity.waitlist_entry (email_normalized, source) VALUES ('${address}', 'web')`),
    /permission denied/,
  );
  await query(apiUrl, `SELECT identity.join_waitlist('${address}', 'Edirne', 'mobile', true, 'test-1', decode(repeat('a1', 32), 'hex'))`);
  await query(apiUrl, `SELECT identity.join_waitlist('${address}', NULL, 'web', false, 'test-1', NULL)`);
  await assert.rejects(query(apiUrl, `SELECT identity.join_waitlist('Buyuk@Example.test', NULL, 'web', false, 'test-1', NULL)`), /waitlist_entry_email_ck/);
  const entries = await query<{ id: string; city: string; source: string }>(
    migratorUrl,
    `SELECT id, city, source FROM identity.waitlist_entry WHERE email_normalized = '${address}'`,
  );
  assert.equal(entries.length, 1);
  assert.deepEqual({ city: entries[0]?.city, source: entries[0]?.source }, { city: 'Edirne', source: 'mobile' });
  const consents = await query<{ purpose: string; iys_status: string | null }>(
    migratorUrl,
    `SELECT purpose, iys_status FROM identity.consent_record WHERE subject_type = 'waitlist' AND subject_id = '${entries[0]?.id}' ORDER BY created_at, id`,
  );
  // 0055 (D4-04): pazarlama isteği rıza kaydı değildir; kayıtta istek zamanı durur, İYS kuyruğuna girmez.
  assert.deepEqual(consents, [{ purpose: 'privacy_notice', iys_status: null }]);
  const [requested] = await query<{ requested: boolean }>(
    migratorUrl,
    `SELECT marketing_requested_at IS NOT NULL AS requested FROM identity.waitlist_entry WHERE email_normalized = '${address}'`,
  );
  assert.equal(requested?.requested, true);
  const due = await query<{ email: string; channel: string }>(workerUrl, 'SELECT email, channel FROM identity.due_iys_consents(500)');
  assert.ok(!due.some((d) => d.email === address), 'doğrulanmamış bekleme listesi isteği İYS kuyruğunda değil');

  // Geri alma: bildirim türü, tablo ve fonksiyonlar gider; yeniden uygulanır.
  const later = (await migrator.status()).filter((s) => s.applied && Number(s.version) >= 52).length;
  await migrator.down(later);
  const [left] = await query<{ notes: number; table: string | null }>(
    migratorUrl,
    `SELECT (SELECT count(*)::int FROM notifications.notification WHERE type = 'trip_deleted') AS notes,
            to_regclass('identity.waitlist_entry')::text AS table`,
  );
  assert.deepEqual(left, { notes: 0, table: null });
  await migrator.up();
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id IN ('${trip}', '${other.trip}')`);
});

test('BE-A G-02 (0053; AZ-01, AZ-04, BUS-02, LOG-01): AI işlem kaydını plan katılımcısı okur, isteyen kendi adına taslak yazar; onay ve geri almayı yalnız organizatörler kendi üyelikleriyle yapar; içerik değişmez, durum yalnız ileri gider; geri alınabilir', async () => {
  const org = await newUser('g02-org');
  const member = await newUser('g02-uye');
  const outsider = await newUser('g02-yabanci');
  const { trip, member: orgMember } = await ownerTrip(org, 'planning');
  const [m] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES (uuidv7(), '${trip}', '${member}', 'Üye', 'member', 'going') RETURNING id`,
  );
  const memberId = m?.id ?? '';
  const [defaults] = await query<{ trip_ai: boolean; user_ai: boolean }>(
    migratorUrl,
    `SELECT (SELECT ai_enabled FROM trips.trip WHERE id = '${trip}') AS trip_ai, (SELECT ai_enabled FROM identity.app_user WHERE id = '${member}') AS user_ai`,
  );
  assert.deepEqual(defaults, { trip_ai: true, user_ai: true }, 'anahtarlar varsayılan açık');
  const digest = (n: number) => n.toString(16).padStart(32, '0');
  const draft = (requester: string, d: string, columns = '', values = '') =>
    `INSERT INTO trips.ai_action (trip_id, feature, requested_by_member_id, model_id, prompt_version, input_summary, output_text, facts_digest, cost_micros${columns})
     VALUES ('${trip}', 'decision_summary', '${requester}', 'scripted', 'summary-1', '3 kişi; tarih oylaması açık, öndeki 1 seçenek', 'Tarih oylamasında bir seçenek önde.', '${d}', 120${values}) RETURNING id`;
  const id = (r: pg.QueryResult) => (r.rows[0] as { id: string }).id;

  // Yazma: isteyen yalnız kendi üyeliğiyle, yalnız taslak; plan dışı kişi yazamaz ve okuyamaz.
  const a1 = id(await asApiUser(member, (c) => c.query(draft(memberId, digest(1)))));
  await assert.rejects(asApiUser(member, (c) => c.query(draft(orgMember, digest(2)))), /row-level security/);
  await assert.rejects(asApiUser(member, (c) => c.query(draft(memberId, digest(3), ', status', ", 'published'"))), /permission denied/);
  await assert.rejects(asApiUser(outsider, (c) => c.query(draft(memberId, digest(4)))), /row-level security/);
  const count = (userId: string) =>
    asApiUser(userId, async (c) => Number((await c.query<{ n: string }>(`SELECT count(*) AS n FROM trips.ai_action WHERE trip_id = '${trip}'`)).rows[0]?.n));
  assert.deepEqual([await count(member), await count(org), await count(outsider)], [1, 1, 0]);
  await assert.rejects(asApiUser(member, (c) => c.query(draft(memberId, digest(1)))), /ai_action_state_uq/);

  // Onay: üye satırı göremez (0 satır); organizatör başkası adına onaylayamaz; kendi adına onaylar, zaman veritabanından.
  const approve = (approver: string, action: string, step = 1) =>
    `UPDATE trips.ai_action SET status = 'published', approved_by_member_id = '${approver}', approved_at = now() - interval '1 day', version = version + ${step} WHERE id = '${action}'`;
  assert.equal((await asApiUser(member, (c) => c.query(approve(memberId, a1)))).rowCount, 0);
  await assert.rejects(asApiUser(org, (c) => c.query(approve(memberId, a1))), /approver is the actor/);
  await assert.rejects(asApiUser(org, (c) => c.query(approve(orgMember, a1, 2))), /ai action version moves by one/);
  assert.equal((await asApiUser(org, (c) => c.query(approve(orgMember, a1)))).rowCount, 1);
  const [after1] = await query<{ status: string; version: number; fresh: boolean }>(
    migratorUrl,
    `SELECT status, version, approved_at > now() - interval '1 minute' AS fresh FROM trips.ai_action WHERE id = '${a1}'`,
  );
  assert.deepEqual(after1, { status: 'published', version: 2, fresh: true });

  // İçerik değişmez (api'de yetki yok; sahipte tetikleyici); durum geri gitmez; onay kesin.
  await assert.rejects(asApiUser(org, (c) => c.query(`UPDATE trips.ai_action SET output_text = 'Başka' WHERE id = '${a1}'`)), /permission denied/);
  await assert.rejects(query(migratorUrl, `UPDATE trips.ai_action SET output_text = 'Başka', version = version + 1 WHERE id = '${a1}'`), /ai action content is immutable/);
  await assert.rejects(query(migratorUrl, `UPDATE trips.ai_action SET status = 'draft', approved_by_member_id = NULL, approved_at = NULL, version = version + 1 WHERE id = '${a1}'`), /ai action status moves forward only/);
  await assert.rejects(
    query(migratorUrl, `UPDATE trips.ai_action SET status = 'superseded', approved_by_member_id = '${memberId}', version = version + 1 WHERE id = '${a1}'`),
    /ai action approval is written only on publish/,
  );
  await assert.rejects(query(migratorUrl, draft(orgMember, digest(5), ', approved_by_member_id, approved_at', `, '${orgMember}', now()`)), /ai_action_approved_ck/);

  // Plan ve özellik başına tek yayımlanmış: yenisi öncekinin yerini almadan yayımlanamaz.
  const a2 = id(await asApiUser(member, (c) => c.query(draft(memberId, digest(6)))));
  await assert.rejects(asApiUser(org, (c) => c.query(approve(orgMember, a2))), /ai_action_published_uq/);
  await asApiUser(org, async (c) => {
    await c.query(`UPDATE trips.ai_action SET status = 'superseded', version = version + 1 WHERE id = '${a1}'`);
    await c.query(approve(orgMember, a2));
  });

  // Geri alma: yalnız organizatörler, kendi adına; geri alınan yeniden yayımlanamaz; aynı durum için yeni taslak da
  // yazılamaz (0055, D4-03: geri alma kesin).
  const withdraw = (by: string, action: string) =>
    `UPDATE trips.ai_action SET status = 'withdrawn', withdrawn_by_member_id = '${by}', withdrawn_at = now(), version = version + 1 WHERE id = '${action}'`;
  assert.equal((await asApiUser(member, (c) => c.query(withdraw(memberId, a2)))).rowCount, 0);
  await assert.rejects(asApiUser(org, (c) => c.query(withdraw(memberId, a2))), /withdrawer is the actor/);
  assert.equal((await asApiUser(org, (c) => c.query(withdraw(orgMember, a2)))).rowCount, 1);
  await assert.rejects(asApiUser(org, (c) => c.query(approve(orgMember, a2))), /ai action status moves forward only/);
  await assert.rejects(asApiUser(member, (c) => c.query(draft(memberId, digest(6)))), /ai_action_state_uq/);
  await assert.rejects(query(migratorUrl, `UPDATE trips.ai_action SET withdrawn_at = NULL, version = version + 1 WHERE id = '${a2}'`), /ai action status moves forward only/);

  // Plan silinince kayıt da gider.
  const other = await ownerTrip(org);
  await query(
    migratorUrl,
    `INSERT INTO trips.ai_action (trip_id, feature, requested_by_member_id, model_id, prompt_version, input_summary, output_text, facts_digest)
     VALUES ('${other.trip}', 'decision_summary', '${other.member}', 'scripted', 'summary-1', '1 kişi', 'Metin.', '${digest(7)}')`,
  );
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${other.trip}'`);
  const [orphans] = await query<{ n: number }>(migratorUrl, `SELECT count(*)::int AS n FROM trips.ai_action WHERE trip_id = '${other.trip}'`);
  assert.equal(orphans?.n, 0);

  // Geri alma: tablo, fonksiyon ve iki sütun gider; yeniden uygulanır.
  const later = (await migrator.status()).filter((s) => s.applied && Number(s.version) >= 53).length;
  await migrator.down(later);
  const [left] = await query<{ table: string | null; trip_col: number; user_col: number; fn: string | null }>(
    migratorUrl,
    `SELECT to_regclass('trips.ai_action')::text AS table,
            (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'trips' AND table_name = 'trip' AND column_name = 'ai_enabled') AS trip_col,
            (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'identity' AND table_name = 'app_user' AND column_name = 'ai_enabled') AS user_col,
            to_regprocedure('trips.ai_action_guard()')::text AS fn`,
  );
  assert.deepEqual(left, { table: null, trip_col: 0, user_col: 0, fn: null });
  await migrator.up();
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${trip}'`);
});

test('BE-A G-03 (0054; GRP-12 AC1, GRP-02 AC5, AZ-02): kart oylama durumunu taşır; katılım sayısı yalnız plan kartında ve kararda, ayrılan üye sayılmaz; davet kartında sayı sütunu yok; iç fonksiyon api\'ye kapalı; geri alınabilir', async () => {
  await seed();
  const org = await newUser('g03-org');
  const going = await newUser('g03-gidiyor');
  const maybe = await newUser('g03-belki');
  const left = await newUser('g03-ayrildi');
  const { trip, member } = await ownerTrip(org, 'planning');
  const addMember = (user: string, rsvp: string, extra = '') =>
    query(
      migratorUrl,
      `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp${extra ? ', removed_at, removal_kind' : ''})
       VALUES (uuidv7(), '${trip}', '${user}', 'Üye', 'member', '${rsvp}'${extra})`,
    );
  await addMember(going, 'going');
  await addMember(maybe, 'maybe');
  await addMember(left, 'going', ", now(), 'left'");

  // İç fonksiyon api rolüne kapalı (yalnız imzalı kart fonksiyonları içinden).
  await assert.rejects(query(apiUrl, `SELECT * FROM trips.share_card_status('${trip}')`), /permission denied for function share_card_status/);

  const sig = async () =>
    (await asTripUser(org, null, (cl) => cl.query<{ sig: string | null }>('SELECT trips.trip_card_sig($1) AS sig', [trip]))).rows[0]?.sig ?? '';
  const status = async () =>
    (await query<{ date_poll_open: boolean; plan_poll_open: boolean; going_count: number | null }>(
      apiUrl,
      `SELECT date_poll_open, plan_poll_open, going_count FROM trips.trip_share_card('${trip}', '${await sig()}')`,
    ))[0];
  assert.deepEqual(await status(), { date_poll_open: false, plan_poll_open: false, going_count: null });

  // Açık oylamalar; kapanan oylama düşer. Kararsız planda sayı yok.
  const openPoll = async (type: string) =>
    (await query<{ id: string }>(migratorUrl, `INSERT INTO trips.poll (id, trip_id, type, created_by_member_id) VALUES (uuidv7(), '${trip}', '${type}', '${member}') RETURNING id`))[0]?.id ?? '';
  const datePoll = await openPoll('date');
  assert.deepEqual(await status(), { date_poll_open: true, plan_poll_open: false, going_count: null });
  const planPoll = await openPoll('plan');
  assert.deepEqual(await status(), { date_poll_open: true, plan_poll_open: true, going_count: null });
  const close = (poll: string) => query(migratorUrl, `UPDATE trips.poll SET status = 'closed', closed_at = now(), closed_by = 'system' WHERE id = '${poll}'`);
  await close(datePoll);
  assert.deepEqual(await status(), { date_poll_open: false, plan_poll_open: true, going_count: null });
  await close(planPoll);

  // Karar: katılıyorum diyen etkin üyeler (organizatör + 1); "belki" ve ayrılan üye sayılmaz.
  const decision = await insertDecision(trip, member);
  await query(migratorUrl, `UPDATE trips.trip SET status = 'decided', current_decision_id = '${decision}' WHERE id = '${trip}'`);
  assert.deepEqual(await status(), { date_poll_open: false, plan_poll_open: false, going_count: 2 });
  await query(migratorUrl, `UPDATE trips.trip_member SET rsvp = 'going' WHERE trip_id = '${trip}' AND user_id = '${maybe}'`);
  assert.equal((await status())?.going_count, 3);

  // Davet kartı: oylama durumu var, sayı sütunu hiç yok (GRP-02 AC5).
  const hash = hexBytes(inviteHash(`g03-${randomUUID()}`));
  const [inv] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at) VALUES (uuidv7(), '${trip}', ${hash}, '${member}', now() + interval '1 day') RETURNING id`,
  );
  const [isig] = await query<{ sig: string }>(apiUrl, `SELECT trips.invite_card_sig(${hash}) AS sig`);
  const [card] = await query<Record<string, unknown>>(apiUrl, `SELECT * FROM trips.invite_share_card('${inv?.id}', '${isig?.sig}')`);
  assert.deepEqual(Object.keys(card ?? {}), ['title', 'region_name', 'start_date', 'end_date', 'place_name', 'decided', 'date_poll_open', 'plan_poll_open']);
  assert.deepEqual([card?.decided, card?.date_poll_open, card?.plan_poll_open], [true, false, false]);

  // Geri alma: iki kart fonksiyonu 0031 biçimine döner, iç fonksiyon gider; yeniden uygulanır. Yetkiler yalnız
  // grants.sql'de ve her `up` sonunda yeniden kurulur; bu yüzden ara durum sahip rolle okunur, api yetkisi `up`
  // sonrasında doğrulanır.
  const later = (await migrator.status()).filter((s) => s.applied && Number(s.version) >= 54).length;
  await migrator.down(later);
  const [back] = await query<Record<string, unknown>>(migratorUrl, `SELECT * FROM trips.trip_share_card('${trip}', '${await sig()}')`);
  assert.deepEqual(Object.keys(back ?? {}), ['title', 'region_name', 'start_date', 'end_date', 'place_name', 'decided']);
  const [fn] = await query<{ fn: string | null }>(migratorUrl, `SELECT to_regprocedure('trips.share_card_status(uuid)')::text AS fn`);
  assert.equal(fn?.fn, null);
  await migrator.up();
  assert.equal((await status())?.going_count, 3); // status() api rolüyle okur: yetki geri geldi.
  await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${trip}'`);
});

test('Codex 4 (0055; D4-01, D4-02, D4-03, D4-04, D4-05, D4-08): temizlik zamanı yalnız organizatörün silmesiyle; silinen plan aktör yardımcılarından düşer; temizlik yalnız silinmiş ya da organizatörsüz planı alır; alıcılar silme anında saklanır; geri alınan oy durumuna eşzamanlı yazma da düşer; onay yalnız yayımlamada; bekleme listesi izni İYS\'ye gitmez; geri alınabilir', async () => {
  const org = await newUser('g04-org');
  const co = await newUser('g04-ortak');
  const member = await newUser('g04-uye');
  const { trip, member: orgMember } = await ownerTrip(org, 'planning');
  const add = async (user: string, role: string) =>
    (await query<{ id: string }>(
      migratorUrl,
      `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES (uuidv7(), '${trip}', '${user}', 'Üye', '${role}', 'going') RETURNING id`,
    ))[0]?.id ?? '';
  const coMember = await add(co, 'co_organizer');
  const memberId = await add(member, 'member');
  const asUser = (user: string, sqlText: string) => asApiUser(user, (c) => c.query(sqlText));
  const digest = (n: number) => `d4${n.toString(16).padStart(30, '0')}`;
  const draftSql = (d: string) =>
    `INSERT INTO trips.ai_action (trip_id, feature, requested_by_member_id, model_id, prompt_version, input_summary, output_text, facts_digest)
     VALUES ('${trip}', 'decision_summary', '${memberId}', 'scripted', 'summary-1', '3 kişi', 'Bir seçenek önde.', '${d}')
     ON CONFLICT (trip_id, feature, facts_digest) WHERE status IN ('draft', 'published', 'withdrawn') DO NOTHING RETURNING id`;
  const withdrawSql = (action: string) =>
    `UPDATE trips.ai_action SET status = 'withdrawn', withdrawn_by_member_id = '${orgMember}', withdrawn_at = now(), version = version + 1 WHERE id = '${action}'`;
  const idOf = (r: pg.QueryResult) => (r.rows[0] as { id: string }).id;

  // D4-03: geri alma devam eden bir yazmayla yarışır. Yazma geri alma commit'ini bekler ve çakışır: yeni satır yok.
  const a = idOf(await asUser(member, draftSql(digest(1))));
  const open = async (user: string) => {
    const c = new pg.Client({ connectionString: apiUrl });
    await c.connect();
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', $1, true)", [user]);
    return c;
  };
  const undo = await open(org);
  const late = await open(member);
  try {
    assert.equal((await undo.query(withdrawSql(a))).rowCount, 1);
    let settled = false;
    const pending = late.query(draftSql(digest(1))).finally(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(settled, false, 'yazma geri almanın commit\'ini bekler');
    await undo.query('COMMIT');
    assert.equal((await pending).rowCount, 0, 'geri alınan oy durumuna yeni satır yazılmaz');
    await late.query('COMMIT');
  } finally {
    await undo.end();
    await late.end();
  }
  const states = await query<{ status: string }>(migratorUrl, `SELECT status FROM trips.ai_action WHERE trip_id = '${trip}' AND facts_digest = '${digest(1)}'`);
  assert.deepEqual(states.map((r) => r.status), ['withdrawn']);

  // Yerini bırakmış çıktı engel değildir: aynı oy durumuna dönülürse yeni taslak yazılır.
  const publish = (action: string) =>
    `UPDATE trips.ai_action SET status = 'published', approved_by_member_id = '${orgMember}', approved_at = now(), version = version + 1 WHERE id = '${action}'`;
  const p1 = idOf(await asUser(member, draftSql(digest(2))));
  await asUser(org, publish(p1));
  const p2 = idOf(await asUser(member, draftSql(digest(3))));
  await asApiUser(org, async (c) => {
    await c.query(`UPDATE trips.ai_action SET status = 'superseded', version = version + 1 WHERE id = '${p1}'`);
    await c.query(publish(p2));
  });
  assert.equal((await asUser(member, draftSql(digest(2)))).rowCount, 1);

  // D4-08: onay bilgisi yalnız taslak → yayımlanmış geçişinde yazılır.
  const d5 = idOf(await asUser(member, draftSql(digest(5))));
  await assert.rejects(
    asUser(org, `UPDATE trips.ai_action SET status = 'withdrawn', withdrawn_by_member_id = '${orgMember}', approved_by_member_id = '${coMember}', approved_at = now(), version = version + 1 WHERE id = '${d5}'`),
    /ai action approval is written only on publish/,
  );
  await assert.rejects(
    asUser(org, `UPDATE trips.ai_action SET status = 'withdrawn', withdrawn_by_member_id = '${orgMember}', approved_by_member_id = '${coMember}', version = version + 1 WHERE id = '${p2}'`),
    /ai action approval is written only on publish/,
  );
  assert.equal((await asUser(org, withdrawSql(d5))).rowCount, 1);
  assert.equal((await asUser(org, withdrawSql(p2))).rowCount, 1);
  const approvals = await query<{ id: string; approved: string | null }>(
    migratorUrl,
    `SELECT id, approved_by_member_id AS approved FROM trips.ai_action WHERE id IN ('${d5}', '${p2}') ORDER BY id`,
  );
  assert.deepEqual(approvals.map((r) => [r.id, r.approved]), [[d5, null], [p2, orgMember]].sort());

  // D4-01: etkin planın temizlik zamanı api'den değişmez (ortak organizatör, üye ve silmeyen organizatör).
  for (const who of [co, member, org]) {
    await assert.rejects(
      asUser(who, `UPDATE trips.trip SET purge_after = now() WHERE id = '${trip}'`),
      /purge time is set only by deleting the trip/,
    );
  }
  // Temizlik organizatörü olan canlı planı almaz (sahip zamanı kursa bile).
  await query(migratorUrl, `UPDATE trips.trip SET purge_after = now() - interval '1 second' WHERE id = '${trip}'`);
  await query(workerUrl, 'SELECT trips.purge_due_trips(100)');
  assert.deepEqual(await query(migratorUrl, `SELECT count(*)::int AS n FROM trips.trip WHERE id = '${trip}'`), [{ n: 1 }]);
  await query(migratorUrl, `UPDATE trips.trip SET purge_after = NULL WHERE id = '${trip}'`);

  // D4-02: silmeden önce yardımcılar planı içerir.
  // `actor_member_in` api'ye kapalıdır (yalnız sahip fonksiyonlarının içinde); sahip bağlantısında aynı bağlamla okunur.
  const memberIn = async (user: string) => {
    const c = new pg.Client({ connectionString: migratorUrl });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', $1, true)", [user]);
      return (await c.query<{ m: string | null }>(`SELECT trips.actor_member_in('${trip}')::text AS m`)).rows[0]?.m ?? null;
    } finally {
      await c.query('ROLLBACK');
      await c.end();
    }
  };
  const helpers = async (user: string, mine: string) => {
    const seen = await asApiUser(user, async (c) => {
      const r = await c.query<{ trips: string[]; members: string[]; managed: string[]; seen: number }>(
        `SELECT trips.actor_trip_ids()::text[] AS trips, trips.actor_member_ids()::text[] AS members,
                trips.actor_manager_trip_ids()::text[] AS managed,
                (SELECT count(*)::int FROM trips.trip_member WHERE trip_id = '${trip}') AS seen`,
      );
      const row = r.rows[0];
      return {
        trip: row?.trips.includes(trip) ?? false,
        member: row?.members.includes(mine) ?? false,
        managed: row?.managed.includes(trip) ?? false,
        seen: row?.seen ?? -1,
      };
    });
    return { ...seen, memberIn: (await memberIn(user)) === mine };
  };
  assert.deepEqual(await helpers(co, coMember), { trip: true, member: true, managed: true, seen: 3, memberIn: true });
  assert.deepEqual(await helpers(member, memberId), { trip: true, member: true, managed: false, seen: 3, memberIn: true });

  // D4-01: organizatörün silmesinde zamanı veritabanı kurar; gönderilen gelecek zamanlar yok sayılır.
  await asUser(org, `UPDATE trips.trip SET deleted_at = now() + interval '1 day', purge_after = now() + interval '30 days' WHERE id = '${trip}'`);
  const [stamped] = await query<{ now_deleted: boolean; now_purge: boolean }>(
    migratorUrl,
    `SELECT deleted_at <= now() AS now_deleted, purge_after <= now() AS now_purge FROM trips.trip WHERE id = '${trip}'`,
  );
  assert.deepEqual(stamped, { now_deleted: true, now_purge: true });

  // D4-02: silme commit'inden hemen sonra (temizlikten önce) plan yardımcılardan ve satır politikalarından düşer.
  for (const [who, mine] of [[org, orgMember], [co, coMember], [member, memberId]] as const) {
    assert.deepEqual(await helpers(who, mine), { trip: false, member: false, managed: false, seen: 0, memberIn: false });
  }
  assert.equal((await asUser(org, `UPDATE trips.trip SET purge_after = now() + interval '1 day' WHERE id = '${trip}'`)).rowCount, 0);

  // D4-05: kayıtlı etkin üyeler silme anında plandan bağımsız kayda yazılır; api okuyamaz.
  const recorded = await query<{ member_id: string; trip_title: string }>(
    migratorUrl,
    `SELECT member_id, trip_title FROM trips.deleted_trip_recipient WHERE trip_id = '${trip}' ORDER BY member_id`,
  );
  assert.deepEqual(recorded.map((r) => r.member_id), [orgMember, coMember, memberId].sort());
  await assert.rejects(query(apiUrl, 'SELECT count(*) FROM trips.deleted_trip_recipient'), /permission denied/);
  await assert.rejects(query(workerUrl, 'SELECT count(*) FROM trips.deleted_trip_recipient'), /permission denied/);
  const [fk] = await query<{ action: string }>(
    migratorUrl,
    `SELECT confdeltype::text AS action FROM pg_constraint WHERE conrelid = 'trips.deleted_trip_recipient'::regclass AND contype = 'f'`,
  );
  assert.equal(fk?.action, 'c', 'hesap silinince alıcı satırı gider');

  // Temizlik dağıtımdan önce çalışsa da alıcılar kalır; dağıtım tüketir, tekrar boş döner.
  await query(workerUrl, 'SELECT trips.purge_due_trips(100)');
  assert.deepEqual(await query(migratorUrl, `SELECT count(*)::int AS n FROM trips.trip WHERE id = '${trip}'`), [{ n: 0 }]);
  const audience = () =>
    query<{ member_id: string; user_id: string; trip_title: string }>(workerUrl, `SELECT * FROM trips.notice_deleted_audience('${trip}')`);
  const first = await audience();
  assert.deepEqual(first.map((r) => r.member_id), [orgMember, coMember, memberId].sort());
  assert.ok(first.every((r) => r.trip_title === recorded[0]?.trip_title));
  assert.deepEqual(await audience(), []);

  // D4-04: bekleme listesi konusundaki eski pazarlama kaydı İYS kuyruğundan düşer.
  const address = `g04.${Date.now().toString(36)}@example.test`;
  await query(apiUrl, `SELECT identity.join_waitlist('${address}', NULL, 'web', true, 'test-1', decode(repeat('a2', 32), 'hex'))`);
  const [entry] = await query<{ id: string }>(migratorUrl, `SELECT id FROM identity.waitlist_entry WHERE email_normalized = '${address}'`);
  await query(
    migratorUrl,
    `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
     VALUES ('waitlist', '${entry?.id}', 'marketing_email', 'granted', 'pazarlama', 'test-1', 'web', 'pending')`,
  );
  const due = await query<{ email: string }>(workerUrl, 'SELECT email FROM identity.due_iys_consents(500)');
  assert.ok(!due.some((d) => d.email === address));
  const [legacy] = await query<{ iys_status: string }>(
    migratorUrl,
    `SELECT iys_status FROM identity.consent_record WHERE subject_type = 'waitlist' AND subject_id = '${entry?.id}' AND purpose = 'marketing_email'`,
  );
  assert.equal(legacy?.iys_status, 'not_applicable');

  // Geri alma: tablo, tetikleyici ve sütun gider, eski indeks ve tanımlar döner; yeniden uygulanır.
  const later = (await migrator.status()).filter((st) => st.applied && Number(st.version) >= 55).length;
  await migrator.down(later);
  const [left] = await query<{ table: string | null; fn: string | null; col: number; old_ix: string | null; joins: boolean }>(
    migratorUrl,
    `SELECT to_regclass('trips.deleted_trip_recipient')::text AS table,
            to_regprocedure('trips.record_deleted_recipients()')::text AS fn,
            (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'identity' AND table_name = 'waitlist_entry' AND column_name = 'marketing_requested_at') AS col,
            to_regclass('trips.ai_action_active_uq')::text AS old_ix,
            pg_get_functiondef('trips.actor_trip_ids()'::regprocedure) LIKE '%deleted_at%' AS joins`,
  );
  assert.deepEqual(left, { table: null, fn: null, col: 0, old_ix: 'trips.ai_action_active_uq', joins: false });
  await migrator.up();
  const [back] = await query<{ joins: boolean; ix: string | null }>(
    migratorUrl,
    `SELECT pg_get_functiondef('trips.actor_trip_ids()'::regprocedure) LIKE '%deleted_at%' AS joins, to_regclass('trips.ai_action_state_uq')::text AS ix`,
  );
  assert.deepEqual(back, { joins: true, ix: 'trips.ai_action_state_uq' });
});

test('Bekleme listesi çift onay (0056; D4-04, DAT-01, AZ-04, BUS-02): pazarlama isteği bağlantı HMAC’iyle saklanır; listedeki adrese yeni bağlantı 24 saatte bir; onay tek kullanımlık ve süreli, rızayı istekteki metin sürümüyle yazar; İYS yalnız onaydan sonraki kaydı alır; geri alınabilir', async () => {
  const run = Date.now().toString(36);
  const addr = (label: string) => `w56.${label}.${run}@example.test`;
  const hmac = (byte: string) => `decode(repeat('${byte}', 32), 'hex')`;
  const join = async (email: string, marketing: boolean, h: string | null, version = 'test-1') => {
    const [r] = await query<{ send: boolean }>(
      apiUrl,
      `SELECT identity.join_waitlist('${email}', NULL, 'web', ${marketing}, '${version}', ${h ?? 'NULL'}) AS send`,
    );
    return r?.send;
  };
  const confirm = async (h: string, channel = 'web') => {
    const [r] = await query<{ ok: boolean }>(apiUrl, `SELECT identity.confirm_waitlist_marketing(${h}, '${channel}') AS ok`);
    return r?.ok;
  };
  const row = async (email: string) =>
    (
      await query<{ id: string; has_hmac: boolean; confirmed: boolean; version: string | null }>(
        migratorUrl,
        `SELECT id, marketing_confirm_hmac IS NOT NULL AS has_hmac, marketing_confirmed_at IS NOT NULL AS confirmed,
                marketing_notice_version AS version
           FROM identity.waitlist_entry WHERE email_normalized = '${email}'`,
      )
    )[0];
  const marketing = (id: string) =>
    query<{ document_version: string; channel: string; iys_status: string }>(
      migratorUrl,
      `SELECT document_version, channel, iys_status FROM identity.consent_record
        WHERE subject_type = 'waitlist' AND subject_id = '${id}' AND purpose = 'marketing_email' ORDER BY created_at, id`,
    );
  const due = async () => (await query<{ consent_id: string; email: string }>(workerUrl, 'SELECT * FROM identity.due_iys_consents(500)'));

  // 1. Pazarlama isteği bağlantısız olamaz; HMAC 32 bayt.
  await assert.rejects(join(addr('bos'), true, null), /confirmation hmac is required/);
  await assert.rejects(join(addr('kisa'), true, `decode(repeat('ab', 31), 'hex')`), /confirmation hmac is required/);

  // 2. Yeni adres: istekle bağlantı gider (true); pazarlamasız yeni adres göndermez (false).
  assert.equal(await join(addr('zeynep'), true, hmac('b1'), 'test-2'), true);
  assert.equal(await join(addr('mert'), false, null), false);
  const z = await row(addr('zeynep'));
  assert.deepEqual({ has_hmac: z?.has_hmac, confirmed: z?.confirmed, version: z?.version }, { has_hmac: true, confirmed: false, version: 'test-2' });

  // 3. Listedeki adres: 24 saat dolmadan yeni bağlantı yok; pazarlamasız istek hiçbir şey değiştirmez; listedeki
  // pazarlamasız adrese ilk istekte bağlantı gider, sonra yine 24 saat.
  assert.equal(await join(addr('zeynep'), true, hmac('b2')), false);
  assert.equal(await join(addr('zeynep'), false, null), false);
  assert.equal(await confirm(hmac('b2')), false, 'reddedilen yeni bağlantı satıra yazılmadı');
  assert.equal(await join(addr('mert'), true, hmac('c1')), true);
  assert.equal(await join(addr('mert'), true, hmac('c2')), false);
  await query(migratorUrl, `UPDATE identity.waitlist_entry SET marketing_confirm_sent_at = now() - interval '25 hours' WHERE email_normalized = '${addr('mert')}'`);
  assert.equal(await join(addr('mert'), true, hmac('c3')), true);
  assert.equal(await confirm(hmac('c1')), false, 'yeni bağlantı eskisini geçersiz kılar');

  // 4. Aynı HMAC iki satırda olamaz.
  await assert.rejects(join(addr('ayni'), true, hmac('c3')), /waitlist_entry_confirm_hmac_uq/);

  // 5. Kısıtlar: bağlantı süresiz, istek ve sürüm olmadan olamaz; istek olmadan onay olmaz (0087'den beri onaylı satır yeniden bağlantı bekleyebilir).
  const zid = z?.id ?? '';
  await assert.rejects(query(migratorUrl, `UPDATE identity.waitlist_entry SET marketing_confirm_expires_at = NULL WHERE id = '${zid}'`), /waitlist_entry_confirm_pair_ck/);
  await assert.rejects(query(migratorUrl, `UPDATE identity.waitlist_entry SET marketing_confirm_hmac = decode(repeat('ab', 31), 'hex') WHERE id = '${zid}'`), /waitlist_entry_confirm_hmac_ck/);
  await assert.rejects(query(migratorUrl, `UPDATE identity.waitlist_entry SET marketing_notice_version = NULL WHERE id = '${zid}'`), /waitlist_entry_confirm_request_ck/);
  await assert.rejects(query(migratorUrl, `UPDATE identity.waitlist_entry SET marketing_confirmed_at = now(), marketing_confirmed_seq = 1, marketing_requested_at = NULL, marketing_confirm_hmac = NULL, marketing_confirm_expires_at = NULL WHERE id = '${zid}'`), /waitlist_entry_confirmed_ck/);

  // 6. İYS: onaydan önce elle yazılmış (eski) kayıt kuyruğa girmez.
  await query(
    migratorUrl,
    `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
     VALUES ('waitlist', '${zid}', 'marketing_email', 'granted', 'pazarlama', 'test-0', 'web', 'pending')`,
  );
  assert.ok(!(await due()).some((d) => d.email === addr('zeynep')));
  assert.deepEqual((await marketing(zid)).map((c) => c.iys_status), ['not_applicable']);

  // 7. Onay: yanlış bağlantı false; doğru bağlantı rızayı istekteki sürümle ve verilen kanalla yazar; ikinci kez false.
  assert.equal(await confirm(hmac('ff')), false);
  assert.equal(await confirm(hmac('b1'), 'mobile'), true);
  assert.equal(await confirm(hmac('b1')), false);
  const after = await marketing(zid);
  assert.deepEqual(after[1], { document_version: 'test-2', channel: 'mobile', iys_status: 'pending' });
  const confirmed = await row(addr('zeynep'));
  assert.deepEqual({ has_hmac: confirmed?.has_hmac, confirmed: confirmed?.confirmed }, { has_hmac: false, confirmed: true });
  assert.equal((await due()).filter((d) => d.email === addr('zeynep')).length, 1, 'onaydan sonraki kayıt bir kez');
  // Onaylanmış adres yeniden isterse bağlantı gitmez.
  await query(migratorUrl, `UPDATE identity.waitlist_entry SET marketing_confirm_sent_at = now() - interval '25 hours' WHERE id = '${zid}'`);
  assert.equal(await join(addr('zeynep'), true, hmac('b3')), false);

  // 8. Süresi geçmiş ve listeden çıkarılmış adresin bağlantısı geçmez; rıza yazılmaz.
  await query(migratorUrl, `UPDATE identity.waitlist_entry SET marketing_confirm_expires_at = now() - interval '1 second' WHERE email_normalized = '${addr('mert')}'`);
  assert.equal(await confirm(hmac('c3')), false);
  assert.equal(await join(addr('ece'), true, hmac('d1')), true);
  await query(migratorUrl, `UPDATE identity.waitlist_entry SET status = 'removed', removed_at = now() WHERE email_normalized = '${addr('ece')}'`);
  assert.equal(await confirm(hmac('d1')), false);
  await query(migratorUrl, `UPDATE identity.waitlist_entry SET marketing_confirm_sent_at = now() - interval '25 hours' WHERE email_normalized = '${addr('ece')}'`);
  assert.equal(await join(addr('ece'), true, hmac('d2')), false, 'listeden çıkarılan adrese bağlantı gitmez');
  for (const label of ['mert', 'ece']) assert.deepEqual(await marketing((await row(addr(label)))?.id ?? ''), []);

  // 9. Eşzamanlı iki onay: satır kilidi; ikinci bekler ve false döner, tek rıza kaydı.
  assert.equal(await join(addr('ada'), true, hmac('e1')), true);
  const a = new pg.Client({ connectionString: apiUrl });
  const b = new pg.Client({ connectionString: apiUrl });
  await a.connect();
  await b.connect();
  try {
    await a.query('BEGIN');
    const first = await a.query<{ ok: boolean }>(`SELECT identity.confirm_waitlist_marketing(${hmac('e1')}, 'web') AS ok`);
    const second = b.query<{ ok: boolean }>(`SELECT identity.confirm_waitlist_marketing(${hmac('e1')}, 'web') AS ok`);
    await new Promise((r) => setTimeout(r, 200));
    await a.query('COMMIT');
    assert.equal(first.rows[0]?.ok, true);
    assert.equal((await second).rows[0]?.ok, false);
  } finally {
    await a.end();
    await b.end();
  }
  assert.equal((await marketing((await row(addr('ada')))?.id ?? '')).length, 1);

  // 10. Yetki: worker iki fonksiyonu da çağıramaz; api tabloyu okuyamaz.
  await assert.rejects(query(workerUrl, `SELECT identity.confirm_waitlist_marketing(${hmac('e1')}, 'web')`), /permission denied/);
  await assert.rejects(query(workerUrl, `SELECT identity.join_waitlist('${addr('w')}', NULL, 'web', false, 'test-1', NULL)`), /permission denied/);
  await assert.rejects(query(apiUrl, 'SELECT marketing_confirm_hmac FROM identity.waitlist_entry LIMIT 1'), /permission denied/);

  // 11. Geri alma: sütunlar ve onay fonksiyonu gider, eski katılma fonksiyonu api'ye açık döner; yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 56).length);
  const [left] = await query<{ cols: number; confirm: string | null; old_join: string | null }>(
    migratorUrl,
    `SELECT (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'identity' AND table_name = 'waitlist_entry'
              AND column_name LIKE 'marketing_confirm%' OR (table_schema = 'identity' AND table_name = 'waitlist_entry' AND column_name = 'marketing_notice_version')) AS cols,
            to_regprocedure('identity.confirm_waitlist_marketing(bytea,text)')::text AS confirm,
            to_regprocedure('identity.join_waitlist(text,text,text,boolean,text)')::text AS old_join`,
  );
  assert.deepEqual({ cols: left?.cols, confirm: left?.confirm, has_old: left?.old_join !== null }, { cols: 0, confirm: null, has_old: true });
  await query(apiUrl, `SELECT identity.join_waitlist('${addr('geri')}', NULL, 'web', true, 'test-1')`);
  await migrator.up();
  assert.equal(await join(addr('ileri'), true, hmac('f1')), true);
  await query(migratorUrl, `DELETE FROM identity.waitlist_entry WHERE email_normalized LIKE 'w56.%.${run}@example.test'`);
});

test('Saklama işi (0057; 41 §15, DAT-01, DAT-05): her adım yalnız süresi geçen satırı siler ya da anonimleştirir, taze satır kalır; bölüm yalnız izinli tabloda ve süresi dolunca düşer; worker tablolara değil yalnız fonksiyonlara erişir; kayıt doğrulanır; geri alınabilir', async () => {
  const run = Date.now().toString(36);
  const step = async (name: string, batch = 1000) =>
    (await query<{ n: number }>(workerUrl, `SELECT platform.retention_step('${name}', ${batch}) AS n`))[0]?.n ?? -1;
  const one = async (sql: string) => (await query<{ id: string }>(migratorUrl, `${sql} RETURNING id`))[0]?.id ?? '';
  const left = async (table: string, ids: string[]) =>
    (await query<{ id: string }>(migratorUrl, `SELECT id::text FROM ${table} WHERE id::text IN (${ids.map((i) => `'${i}'`).join(', ')})`))
      .map((r) => r.id)
      .sort();
  const withoutTrigger = async (table: string, trigger: string, fn: () => Promise<void>) => {
    await query(migratorUrl, `ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
    try {
      await fn();
    } finally {
      await query(migratorUrl, `ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
    }
  };
  const h = (label: string) => `sha256('r57.${label}.${run}'::bytea)`;
  const uid = await newUser(`r57-${run}`);

  // 1. Adım listesi tek kaynak; bilinmeyen adım ve sınır dışı grup reddedilir.
  const [list] = await query<{ steps: string[] }>(workerUrl, 'SELECT platform.retention_steps() AS steps');
  // 0058 listeye `marketing_unsubscribe_token`, 0060 `admin_oidc_attempt` ve `admin_session`, 0063 `job_run`,
  // 0064 `admin_password_attempt`, 0065 `admin_password_reset` ve `admin_registration`, 0066 `admin_phone_challenge` ve
  // `sms_outbox`, 0068 `admin_social_attempt`, 0079 `waitlist_removed`, 0080 `support_deletion` (yalnız denetim), 0083 `settlement_link`,
  // 0093 `report_personal`, `consent_record`, `evidence_file`, `waitlist_stale`, `place_contact`, `deletion_record` ve `retention_record`,
  // 0095 `business_claim` ve `place_member` adımını ekler.
  assert.equal(list?.steps.length, 40);
  assert.ok(list?.steps.includes('partitions') && list.steps.includes('otp_challenge'));
  await assert.rejects(step('no_such_step'), /unknown retention step/);
  await assert.rejects(step('otp_challenge', 0), /batch must be between/);
  await assert.rejects(step('otp_challenge', 5001), /batch must be between/);

  // 2. Kısa ömürlü kimlik kayıtları: süresinden 24 saat sonra.
  const otp = (label: string, created: string) =>
    one(`INSERT INTO identity.otp_challenge (email_normalized, purpose, code_hmac, pepper_version, created_at, expires_at)
         VALUES ('r57.${label}.${run}@example.test', 'login', ${h(label)}, 1, ${created}, ${created} + interval '10 minutes')`);
  const otpOld = await otp('otp-eski', "now() - interval '25 hours'");
  const otpNew = await otp('otp-taze', "now() - interval '23 hours'");
  const oidc = (label: string, created: string) =>
    one(`INSERT INTO identity.oidc_attempt (provider, client, state_hash, binding_hash, nonce_hash, created_at, expires_at)
         VALUES ('google', 'web', ${h(`${label}s`)}, ${h(`${label}b`)}, ${h(`${label}n`)}, ${created}, ${created} + interval '10 minutes')`);
  const oidcOld = await oidc('oidc-eski', "now() - interval '25 hours'");
  const oidcNew = await oidc('oidc-taze', "now() - interval '23 hours'");
  const t = await ownerTrip(uid, 'planning');
  const userSession = await one(
    `INSERT INTO identity.session (token_hash, kind, user_id, idle_expires_at, absolute_expires_at)
     VALUES (${h('oturum-etkin')}, 'user', '${uid}', now() + interval '1 day', now() + interval '20 days')`,
  );
  const links: string[] = [];
  await withoutTrigger('identity.device_link_code', 'device_link_code_guard', async () => {
    for (const [label, created] of [['kod-eski', "now() - interval '25 hours'"], ['kod-taze', "now() - interval '23 hours'"]] as const) {
      links.push(
        await one(`INSERT INTO identity.device_link_code (trip_id, member_id, code_hmac, pepper_version, created_by_session_id, created_at, expires_at)
                   VALUES ('${t.trip}', '${t.member}', ${h(label)}, 1, '${userSession}', ${created}, ${created} + interval '5 minutes')`),
      );
    }
  });
  const exp = (label: string, created: string) =>
    one(`INSERT INTO ledger.ledger_export (trip_id, requested_by_member_id, token_hash, created_at, expires_at)
         VALUES ('${t.trip}', '${t.member}', ${h(label)}, ${created}, ${created} + interval '15 minutes')`);
  // Koruyucu tetikleyici oluşturma zamanını now() yapar; geçmiş zamanlı satır için kısa süre kapatılır.
  let expOld = '';
  let expNew = '';
  await withoutTrigger('ledger.ledger_export', 'ledger_export_guard', async () => {
    expOld = await exp('defter-eski', "now() - interval '25 hours'");
    expNew = await exp('defter-taze', "now() - interval '23 hours'");
  });
  assert.ok((await step('otp_challenge')) >= 1);
  assert.ok((await step('oidc_attempt')) >= 1);
  assert.ok((await step('device_link_code')) >= 1);
  assert.ok((await step('ledger_export')) >= 1);
  assert.deepEqual(await left('identity.otp_challenge', [otpOld, otpNew]), [otpNew]);
  assert.deepEqual(await left('identity.oidc_attempt', [oidcOld, oidcNew]), [oidcNew]);
  assert.deepEqual(await left('identity.device_link_code', links), [links[1]]);
  assert.deepEqual(await left('ledger.ledger_export', [expOld, expNew]), [expNew]);

  // 3. Oturum: mutlak süre + 30 gün. Mobil aile: süre ya da iptal + 30 gün; token zinciri aileyle gider.
  const sess = (label: string, created: string) =>
    one(`INSERT INTO identity.session (token_hash, kind, user_id, created_at, last_seen_at, authenticated_at, idle_expires_at, absolute_expires_at)
         VALUES (${h(label)}, 'user', '${uid}', ${created}, ${created}, ${created}, ${created} + interval '1 day', ${created} + interval '30 days')`);
  const sessOld = await sess('oturum-eski', "now() - interval '61 days'");
  const sessNew = await sess('oturum-taze', "now() - interval '59 days'");
  const fam = (created: string, absolute: string, revoked: string | null) =>
    one(`INSERT INTO identity.refresh_token_family (user_id, client, created_at, authenticated_at, absolute_expires_at, revoked_at, revoke_reason)
         VALUES ('${uid}', 'ios', ${created}, ${created}, ${absolute}, ${revoked ?? 'NULL'}, ${revoked ? "'logout'" : 'NULL'})`);
  const famExpired = await fam("now() - interval '200 days'", "now() - interval '31 days'", null);
  const famRevoked = await fam("now() - interval '40 days'", "now() + interval '100 days'", "now() - interval '31 days'");
  const famRecent = await fam("now() - interval '40 days'", "now() - interval '29 days'", "now() - interval '29 days'");
  const famActive = await fam('now()', "now() + interval '100 days'", null);
  await query(
    migratorUrl,
    `INSERT INTO identity.refresh_token (family_id, token_hash, issued_at, expires_at)
     VALUES ('${famExpired}', ${h('rt-eski')}, now() - interval '40 days', now() - interval '31 days')`,
  );
  assert.ok((await step('session')) >= 1);
  assert.ok((await step('refresh_token_family')) >= 2);
  assert.deepEqual(await left('identity.session', [sessOld, sessNew, userSession]), [sessNew, userSession].sort());
  assert.deepEqual(await left('identity.refresh_token_family', [famExpired, famRevoked, famRecent, famActive]), [famRecent, famActive].sort());
  assert.equal((await query(migratorUrl, `SELECT 1 FROM identity.refresh_token WHERE family_id = '${famExpired}'`)).length, 0);

  // 4. Veri dışa aktarma talebi 30 gün; bekleme listesi davet + 12 ay (bekleyen kalır).
  const dex = (created: string) => one(`INSERT INTO identity.data_export_request (user_id, status, created_at) VALUES ('${uid}', 'failed', ${created})`);
  const dexOld = await dex("now() - interval '31 days'");
  const dexNew = await dex("now() - interval '29 days'");
  const wl = (label: string, status: string, invited: string | null, removed = 'NULL') =>
    one(`INSERT INTO identity.waitlist_entry (email_normalized, source, status, created_at, invited_at, removed_at)
         VALUES ('r57.${label}.${run}@example.test', 'web', '${status}', now() - interval '3 years', ${invited ?? 'NULL'}, ${removed})`);
  const wlOld = await wl('davet-eski', 'invited', "now() - interval '13 months'");
  const wlNew = await wl('davet-taze', 'invited', "now() - interval '11 months'");
  const wlWaiting = await wl('bekleyen', 'waiting', null);
  // Davet edilip sonra çıkarılan kayıtta süre çıkarılma anından sayılır (0079): davet tarihi eski olsa da 12 ay kalır.
  const wlRemoved = await wl('cikarilan', 'removed', "now() - interval '13 months'", "now() - interval '11 months'");
  const wlRemovedOld = await wl('cikarilan-eski', 'removed', null, "now() - interval '13 months'");
  assert.ok((await step('data_export_request')) >= 1);
  assert.ok((await step('waitlist_invited')) >= 1);
  assert.ok((await step('waitlist_removed')) >= 1);
  assert.deepEqual(await left('identity.data_export_request', [dexOld, dexNew]), [dexNew]);
  assert.deepEqual(await left('identity.waitlist_entry', [wlOld, wlNew, wlWaiting, wlRemoved, wlRemovedOld]), [wlNew, wlWaiting, wlRemoved].sort());

  // 5. Bildirim 90 gün (satırdaki süre).
  const notes: string[] = [];
  await withoutTrigger('notifications.notification', 'notification_guard', async () => {
    for (const [label, created] of [['bildirim-eski', "now() - interval '91 days'"], ['bildirim-taze', "now() - interval '89 days'"]] as const) {
      notes.push(
        await one(`INSERT INTO notifications.notification (recipient_user_id, type, trip_id, subject_id, title, body, dedupe_key, created_at, expires_at)
                   VALUES ('${uid}', 'member_joined', '${t.trip}', '${t.member}', 'Başlık', 'Metin', 'r57.${label}.${run}', ${created}, ${created} + interval '90 days')`),
      );
    }
  });
  assert.ok((await step('notification')) >= 1);
  assert.deepEqual(await left('notifications.notification', notes), [notes[1]]);

  // 6. E-posta kutusu: sonuçlanan satırın adresi 7 gün, satır 30 gün; yeniden denenecek satıra dokunulmaz. 0059'dan beri
  // süre sonuçlanma anından (`closed_at`) başlar; burada satır oluşturulduğu anda sonuçlanmış sayılır (D5-04 ayrımı 0059
  // testinde).
  const mail = (label: string, status: string, created: string) =>
    one(`INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, status, sent_at, created_at, closed_at)
         VALUES ('${randomUUID()}', 'security', 'r57.${label}@example.test', ${h(label)}, 'login_code', '1', '${status}', ${status === 'sent' ? created : 'NULL'}, ${created}, ${status === 'failed' ? 'NULL' : created})`);
  const mail8 = await mail('posta-8gun', 'sent', "now() - interval '8 days'");
  const mail6 = await mail('posta-6gun', 'sent', "now() - interval '6 days'");
  const mail31 = await mail('posta-31gun', 'expired', "now() - interval '31 days'");
  const mailRetry = await mail('posta-bekleyen', 'failed', "now() - interval '31 days'");
  assert.ok((await step('email_outbox_address')) >= 2);
  assert.ok((await step('email_outbox_row')) >= 1);
  const mails = await query<{ id: string; has_to: boolean }>(
    migratorUrl,
    `SELECT id::text, to_address IS NOT NULL AS has_to FROM notifications.email_outbox
      WHERE id IN ('${mail8}', '${mail6}', '${mail31}', '${mailRetry}') ORDER BY created_at DESC`,
  );
  assert.deepEqual(mails, [
    { id: mail6, has_to: true },
    { id: mail8, has_to: false },
    { id: mailRetry, has_to: true },
  ]);

  // 7. Platform: idempotency anahtarı (satır süresi), olay kutusu (yayın + 7 gün), tüketici kaydı (30 gün).
  const idem = (label: string, created: string) =>
    query(
      migratorUrl,
      `INSERT INTO platform.idempotency_key (actor_kind, actor_id, key, request_fingerprint, method, route_template, created_at, expires_at)
       VALUES ('user', '${uid}', 'r57${label}${run}'::text, ${h(label)}, 'POST', '/v1/test', ${created}, ${created} + interval '24 hours')`,
    );
  await idem('idemeskiiiiiiiii', "now() - interval '25 hours'");
  await idem('idemtazeeeeeeeee', "now() - interval '23 hours'");
  const ob = (published: string | null, created: string) =>
    one(`INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, payload, created_at, available_at, published_at)
         VALUES ('${randomUUID()}', 'test', uuidv7(), 'test.retention', '{}', ${created}, ${created}, ${published ?? 'NULL'})`);
  const obOld = await ob("now() - interval '8 days'", "now() - interval '9 days'");
  const obNew = await ob("now() - interval '6 days'", "now() - interval '9 days'");
  const obPending = await ob(null, "now() - interval '9 days'");
  const peOld = randomUUID();
  const peNew = randomUUID();
  const pe = (event: string, processed: string) =>
    query(migratorUrl, `INSERT INTO platform.processed_event (consumer, event_id, processed_at) VALUES ('saklama_testi.tuketici', '${event}', ${processed})`);
  await pe(peOld, "now() - interval '31 days'");
  await pe(peNew, "now() - interval '29 days'");
  assert.ok((await step('idempotency_key')) >= 1);
  assert.ok((await step('outbox')) >= 1);
  assert.ok((await step('processed_event')) >= 1);
  assert.deepEqual(
    (await query<{ key: string }>(migratorUrl, `SELECT key FROM platform.idempotency_key WHERE actor_id = '${uid}' ORDER BY key`)).map((r) => r.key),
    [`r57idemtazeeeeeeeee${run}`],
  );
  assert.deepEqual(await left('platform.outbox', [obOld, obNew, obPending]), [obNew, obPending].sort());
  assert.deepEqual(
    (await query<{ event_id: string }>(migratorUrl, `SELECT event_id::text FROM platform.processed_event WHERE event_id IN ('${peOld}', '${peNew}')`)).map(
      (r) => r.event_id,
    ),
    [peNew],
  );

  // 8. Sürüş süresi önbelleği (satır süresi) ve AI günlük sayacı (90 gün).
  const cell = h3cell(41.0217, 28.9581);
  await query(
    migratorUrl,
    `INSERT INTO geo.grid_cell (cell_id, center, district_id)
     VALUES (${cell}, ext.ST_SetSRID(ext.ST_MakePoint(28.9581, 41.0217), 4326)::ext.geography, '${S.districtKadikoy}') ON CONFLICT DO NOTHING`,
  );
  await query(migratorUrl, `DELETE FROM geo.travel_time_cache WHERE origin_cell_id = ${cell}`);
  const tt = (place: string, computed: string) =>
    query(
      migratorUrl,
      `INSERT INTO geo.travel_time_cache (origin_cell_id, place_id, profile, routing_dataset, duration_s, distance_m, status, computed_at, expires_at)
       SELECT ${cell}, '${place}', 'auto', version, 600, 9000, 'ok', ${computed}, ${computed} + interval '7 days'
         FROM geo.routing_dataset WHERE activated_at IS NOT NULL AND retired_at IS NULL`,
    );
  await tt(S.placeBungalow, "now() - interval '8 days'");
  await tt(S.placeCamp, "now() - interval '6 days'");
  const actor = randomUUID();
  await query(
    migratorUrl,
    `INSERT INTO assistant.ai_budget_counter (day, actor_ref) VALUES
       ((now() AT TIME ZONE 'Europe/Istanbul')::date - 91, '${actor}'), ((now() AT TIME ZONE 'Europe/Istanbul')::date - 89, '${actor}')`,
  );
  assert.ok((await step('travel_time_cache')) >= 1);
  assert.ok((await step('ai_budget_counter')) >= 1);
  assert.deepEqual(
    (await query<{ place_id: string }>(migratorUrl, `SELECT place_id::text FROM geo.travel_time_cache WHERE origin_cell_id = ${cell}`)).map((r) => r.place_id),
    [S.placeCamp],
  );
  assert.deepEqual(
    (await query<{ age: number }>(
      migratorUrl,
      `SELECT ((now() AT TIME ZONE 'Europe/Istanbul')::date - day) AS age FROM assistant.ai_budget_counter WHERE actor_ref = '${actor}'`,
    )).map((r) => r.age),
    [89],
  );

  // 9. Dış tıklama: kimlikler 90 gün sonra silinir, tıklama kalır. Geçmiş ayın bölümü test için açılır; testin açtığı
  // bölüm sonda kaldırılır (bölüm sayısını sayan worker testi aynı veritabanını kullanır).
  const [{ names: clickParts } = { names: [] }] = await query<{ names: string[] }>(
    migratorUrl,
    `SELECT coalesce(array_agg(n) FILTER (WHERE to_regclass('outbound.' || n) IS NULL), '{}') AS names
       FROM (SELECT 'outbound_click_' || to_char((date_trunc('month', now() - interval '100 days', 'UTC') + make_interval(months => i)) AT TIME ZONE 'UTC', 'YYYY_MM') AS n
               FROM generate_series(0, 1) AS i) AS m`,
  );
  await query(
    migratorUrl,
    `DO $$ DECLARE lo timestamptz := date_trunc('month', now() - interval '100 days', 'UTC'); BEGIN
       FOR i IN 0..1 LOOP
         IF to_regclass(format('outbound.outbound_click_%s', to_char((lo + make_interval(months => i)) AT TIME ZONE 'UTC', 'YYYY_MM'))) IS NULL THEN
           EXECUTE format('CREATE TABLE outbound.%I PARTITION OF outbound.outbound_click FOR VALUES FROM (%L) TO (%L)',
             'outbound_click_' || to_char((lo + make_interval(months => i)) AT TIME ZONE 'UTC', 'YYYY_MM'), lo + make_interval(months => i), lo + make_interval(months => i + 1));
         END IF;
       END LOOP; END $$`,
  );
  const click = (clicked: string) =>
    one(`INSERT INTO outbound.outbound_click (clicked_at, link_id, surface, session_kind, user_id, trip_id)
         VALUES (${clicked}, '${S.linkBungalowWebsite}', 'trip_decision', 'user', '${uid}', '${t.trip}')`);
  const clickOld = await click("now() - interval '91 days'");
  const clickNew = await click("now() - interval '89 days'");
  assert.ok((await step('outbound_click_anonymize')) >= 1);
  assert.deepEqual(
    await query(
      migratorUrl,
      `SELECT id::text, user_id IS NULL AS anon_user, trip_id IS NULL AS anon_trip FROM outbound.outbound_click
        WHERE id IN ('${clickOld}', '${clickNew}') ORDER BY clicked_at`,
    ),
    [
      { id: clickOld, anon_user: true, anon_trip: true },
      { id: clickNew, anon_user: false, anon_trip: false },
    ],
  );

  // 10. Bölümler: izinli tabloda üst sınırı süre kadar geride olan düşer, bir ay yenisi kalır; izinsiz tabloya dokunulmaz.
  const partition = async (schema: string, parent: string, monthsAgo: number) => {
    const [r] = await query<{ name: string }>(
      migratorUrl,
      `SELECT format('%s_r57_%s', '${parent}', ${monthsAgo}) AS name`,
    );
    const name = r?.name ?? '';
    await query(
      migratorUrl,
      `DO $$ DECLARE lo timestamptz := date_trunc('month', now(), 'UTC') - make_interval(months => ${monthsAgo}); BEGIN
         EXECUTE format('CREATE TABLE ${schema}.%I PARTITION OF ${schema}.${parent} FOR VALUES FROM (%L) TO (%L)', '${name}', lo, lo + interval '1 month');
       END $$`,
    );
    return name;
  };
  const audit25 = await partition('platform', 'audit_log', 25);
  const audit24 = await partition('platform', 'audit_log', 24);
  const click14 = await partition('outbound', 'outbound_click', 14);
  const click13 = await partition('outbound', 'outbound_click', 13);
  await query(migratorUrl, `CREATE TABLE platform.r57_other (at timestamptz NOT NULL) PARTITION BY RANGE (at)`);
  await query(
    migratorUrl,
    `CREATE TABLE platform.r57_other_old PARTITION OF platform.r57_other FOR VALUES FROM ('2000-01-01') TO ('2000-02-01')`,
  );
  try {
    assert.ok((await step('partitions')) >= 2);
    const exists = async (qualified: string) =>
      (await query<{ r: string | null }>(migratorUrl, `SELECT to_regclass('${qualified}')::text AS r`))[0]?.r !== null;
    assert.deepEqual(
      [
        await exists(`platform.${audit25}`),
        await exists(`platform.${audit24}`),
        await exists(`outbound.${click14}`),
        await exists(`outbound.${click13}`),
        await exists('platform.r57_other_old'),
      ],
      [false, true, false, true, true],
    );
  } finally {
    await query(migratorUrl, `DROP TABLE IF EXISTS platform.${audit24}, outbound.${click13}, platform.r57_other`);
    for (const name of clickParts) await query(migratorUrl, `DROP TABLE IF EXISTS outbound.${name}`);
  }

  // 11. Kayıt: yalnız listedeki adım (ve radar/analitik işleri), son bir saatte başlamış, ok/error.
  await query(workerUrl, "SELECT platform.record_retention_run('otp_challenge', now() - interval '1 minute', 3, 'ok')");
  await query(workerUrl, "SELECT platform.record_retention_run('radar_search', now(), 0, 'error')");
  for (const bad of [
    "'no_such_step', now(), 1, 'ok'",
    "'otp_challenge', now() + interval '1 minute', 1, 'ok'",
    "'otp_challenge', now() - interval '2 hours', 1, 'ok'",
    "'otp_challenge', now(), -1, 'ok'",
    "'otp_challenge', now(), 1, 'partial'",
  ]) {
    await assert.rejects(query(workerUrl, `SELECT platform.record_retention_run(${bad})`), /invalid retention run/, bad);
  }
  assert.ok(
    (await query(migratorUrl, "SELECT 1 FROM platform.retention_run WHERE step = 'otp_challenge' AND affected = 3 AND result = 'ok'")).length >= 1,
  );

  // 12. Yetki: worker tabloları silemez, bölüm fonksiyonunu doğrudan çağıramaz, kaydı doğrudan yazamaz; api hiçbirine.
  await assert.rejects(query(workerUrl, 'DELETE FROM identity.otp_challenge'), /permission denied/);
  await assert.rejects(query(workerUrl, 'SELECT platform.drop_expired_partitions()'), /permission denied/);
  await assert.rejects(query(workerUrl, "INSERT INTO platform.retention_run (step, started_at, affected, result) VALUES ('x', now(), 0, 'ok')"), /permission denied/);
  await assert.rejects(query(apiUrl, "SELECT platform.retention_step('otp_challenge', 10)"), /permission denied/);
  await assert.rejects(query(apiUrl, "SELECT platform.record_retention_run('otp_challenge', now(), 0, 'ok')"), /permission denied/);
  await assert.rejects(query(apiUrl, 'SELECT * FROM platform.retention_run'), /permission denied/);

  // 13. Geri alma: tablo, fonksiyonlar ve indeksler gider; yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 57).length);
  const [gone] = await query<{ t: string | null; f: string | null; i: string | null }>(
    migratorUrl,
    `SELECT to_regclass('platform.retention_run')::text AS t, to_regprocedure('platform.retention_step(text,integer)')::text AS f,
            to_regclass('identity.oidc_attempt_expires_idx')::text AS i`,
  );
  assert.deepEqual(gone, { t: null, f: null, i: null });
  await migrator.up();
  assert.equal(await step('otp_challenge'), 0);
  await query(migratorUrl, `DELETE FROM identity.waitlist_entry WHERE email_normalized LIKE 'r57.%.${run}@example.test'`);
});

test('Pazarlama çıkma bağlantısı (0058; ACC-06 AC3, DAT-01, AZ-03): bağlantı yalnız api ile ve var olan konuya kaydedilir; ret adrese uygulanır, tekrar kullanılabilir, süresi geçince geçmez; eşzamanlı iki ret tek kayıt yazar; gönderim izni bekleme listesini de tanır ve en son kararla verilir; saklama süresi geçen bağlantıyı siler; geri alınabilir', async () => {
  const run = Date.now().toString(36);
  const addr = (label: string) => `u58.${label}.${run}@example.test`;
  const hash = (byte: string) => `decode(repeat('${byte}', 32), 'hex')`;
  const user = async (label: string) =>
    (
      await query<{ id: string }>(
        migratorUrl,
        `INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('${addr(label)}', 'admin_seed') RETURNING id`,
      )
    )[0]?.id ?? '';
  // Bekleme listesi kaydı ve onaylanmış pazarlama izni (0056 akışı).
  const waitlist = async (label: string, confirmHash: string) => {
    await query(apiUrl, `SELECT identity.join_waitlist('${addr(label)}', NULL, 'web', true, 'test-1', ${confirmHash})`);
    await query(apiUrl, `SELECT identity.confirm_waitlist_marketing(${confirmHash}, 'web')`);
    return (await query<{ id: string }>(migratorUrl, `SELECT id FROM identity.waitlist_entry WHERE email_normalized = '${addr(label)}'`))[0]?.id ?? '';
  };
  const grant = (type: string, id: string) =>
    query(
      apiUrl,
      `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
       VALUES ('${type}', '${id}', 'marketing_email', 'granted', 'pazarlama', 'test-1', 'web', 'pending')`,
    );
  const decisions = async (type: string, id: string) =>
    (
      await query<{ action: string; document_version: string; channel: string; iys_status: string }>(
        migratorUrl,
        `SELECT action, document_version, channel, iys_status FROM identity.consent_record
          WHERE subject_type = '${type}' AND subject_id = '${id}' AND purpose = 'marketing_email' ORDER BY created_at, id`,
      )
    ).map((c) => `${c.action}:${c.document_version}:${c.channel}:${c.iys_status}`);
  // 0059 (D5-07): bağlantı teslim adresiyle birlikte kaydedilir; adres konunun adresi olmalı (0059 testi).
  const issue = (type: string, id: string, h: string, label?: string) =>
    query(apiUrl, `SELECT identity.issue_marketing_unsubscribe('${type}', '${id}', ${label === undefined ? 'NULL' : `'${addr(label)}'`}, ${h})`);
  const unsubscribe = async (h: string) =>
    (await query<{ ok: boolean }>(apiUrl, `SELECT identity.unsubscribe_marketing(${h}, 'test-58') AS ok`))[0]?.ok;
  const allowed = async (label: string) =>
    (await query<{ ok: boolean }>(workerUrl, `SELECT identity.marketing_email_allowed('${addr(label)}') AS ok`))[0]?.ok;
  const users: string[] = [];
  try {
    // 1. Kayıt: token özeti 32 bayt, konu türü bilinen ve konu var olmalı.
    const selin = await user('selin');
    users.push(selin);
    await assert.rejects(issue('user', selin, `decode(repeat('ab', 31), 'hex')`, 'selin'), /token hash must be 32 bytes/);
    await assert.rejects(issue('guest_member', selin, hash('a0'), 'selin'), /unknown subject type/);
    await assert.rejects(issue('waitlist', selin, hash('a0'), 'selin'), /subject not found/);

    // 2. Ret adrese uygulanır: aynı adresin hesabı ve onaylı bekleme listesi kaydı birlikte geri alınır (kanal web,
    // güncel sürüm, İYS kuyruğu). Bağlantı tekrar kullanılabilir; ikinci kullanım yeni kayıt yazmaz.
    await grant('user', selin);
    const selinW = await waitlist('selin', hash('a1'));
    assert.equal(await allowed('selin'), true);
    await issue('waitlist', selinW, hash('b1'), 'selin');
    assert.equal(await unsubscribe(hash('b1')), true);
    assert.deepEqual(await decisions('user', selin), ['granted:test-1:web:pending', 'withdrawn:test-58:web:pending']);
    assert.deepEqual(await decisions('waitlist', selinW), ['granted:test-1:web:pending', 'withdrawn:test-58:web:pending']);
    assert.equal(await allowed('selin'), false);
    assert.equal(await unsubscribe(hash('b1')), true);
    assert.equal((await decisions('user', selin)).length + (await decisions('waitlist', selinW)).length, 4);
    const [used] = await query<{ used: boolean }>(migratorUrl, `SELECT used_at IS NOT NULL AS used FROM identity.marketing_unsubscribe_token WHERE token_hash = ${hash('b1')}`);
    assert.equal(used?.used, true);

    // 3. Bilinmeyen, biçimsiz ve süresi geçmiş bağlantı hiçbir şey yazmaz.
    const deniz = await user('deniz');
    users.push(deniz);
    await grant('user', deniz);
    await issue('user', deniz, hash('b2'), 'deniz');
    await query(migratorUrl, `UPDATE identity.marketing_unsubscribe_token SET created_at = now() - interval '2 days', expires_at = now() - interval '1 second' WHERE token_hash = ${hash('b2')}`);
    assert.equal(await unsubscribe(hash('b2')), false);
    assert.equal(await unsubscribe(hash('ee')), false);
    assert.equal(await unsubscribe(`decode(repeat('ab', 31), 'hex')`), false);
    assert.deepEqual(await decisions('user', deniz), ['granted:test-1:web:pending']);

    // 4. Gönderim izni: yalnız onaylı bekleme listesi izni de yeter; listeden çıkarılınca biter. En son karar geçerli:
    // hesap reti eski bekleme listesi iznini geçer, yeni hesap izni yeniden açar; en son izin askıdaki hesaptaysa eski
    // bekleme listesi izni devreye girmez.
    const adaW = await waitlist('ada', hash('a2'));
    assert.equal(await allowed('ada'), true);
    await query(migratorUrl, `UPDATE identity.waitlist_entry SET status = 'removed', removed_at = now() WHERE id = '${adaW}'`);
    assert.equal(await allowed('ada'), false);
    await query(migratorUrl, `UPDATE identity.waitlist_entry SET status = 'waiting', removed_at = NULL WHERE id = '${adaW}'`);
    const ada = await user('ada');
    users.push(ada);
    await query(
      apiUrl,
      `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
       VALUES ('user', '${ada}', 'marketing_email', 'withdrawn', 'pazarlama', 'test-1', 'web', 'pending')`,
    );
    assert.equal(await allowed('ada'), false);
    await grant('user', ada);
    assert.equal(await allowed('ada'), true);
    await query(migratorUrl, `UPDATE identity.app_user SET status = 'suspended' WHERE id = '${ada}'`);
    assert.equal(await allowed('ada'), false);
    // Onaysız bekleme listesi kaydındaki (eski) izin karar sayılmaz.
    await query(apiUrl, `SELECT identity.join_waitlist('${addr('mert')}', NULL, 'web', false, 'test-1', NULL)`);
    const mertW = (await query<{ id: string }>(migratorUrl, `SELECT id FROM identity.waitlist_entry WHERE email_normalized = '${addr('mert')}'`))[0]?.id ?? '';
    await grant('waitlist', mertW);
    assert.equal(await allowed('mert'), false);

    // 5. Hesap reti (api, hesap ayarı): adresin bekleme listesi izni de geri alınır; yazılacak yoksa 0. Doğrulama.
    const kerem = await user('kerem');
    users.push(kerem);
    const keremW = await waitlist('kerem', hash('a3'));
    await grant('user', kerem);
    // 0059 (D5-07): hesap ayarındaki ret oturumdaki kullanıcının kendi hesabı için (aktör bağlamı; 0059 testi).
    const withdraw = async (type: string, id: string, channel = 'web') =>
      (
        await query<{ n: number }>(
          apiUrl,
          `WITH ctx AS MATERIALIZED (SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', '${id}', true))
           SELECT identity.withdraw_marketing('${type}', '${id}', 'test-58', '${channel}') AS n FROM ctx`,
        )
      )[0]?.n;
    assert.equal(await withdraw('user', kerem, 'mobile'), 2);
    assert.equal(await withdraw('user', kerem), 0);
    assert.deepEqual((await decisions('waitlist', keremW)).at(-1), 'withdrawn:test-58:mobile:pending');
    await assert.rejects(withdraw('user', kerem, 'email'), /invalid withdrawal/);
    await assert.rejects(withdraw('trip', kerem), /user actor required/);

    // 6. Eşzamanlı iki ret (aynı adresin iki bağlantısı): ikinci, birincinin kilidini bekler; konu başına tek kayıt.
    const ece = await user('ece');
    users.push(ece);
    await grant('user', ece);
    await issue('user', ece, hash('c1'), 'ece');
    await issue('user', ece, hash('c2'), 'ece');
    const a = new pg.Client({ connectionString: apiUrl });
    const b = new pg.Client({ connectionString: apiUrl });
    await a.connect();
    await b.connect();
    try {
      await a.query('BEGIN');
      const first = await a.query<{ ok: boolean }>(`SELECT identity.unsubscribe_marketing(${hash('c1')}, 'test-58') AS ok`);
      const second = b.query<{ ok: boolean }>(`SELECT identity.unsubscribe_marketing(${hash('c2')}, 'test-58') AS ok`);
      await new Promise((r) => setTimeout(r, 200));
      await a.query('COMMIT');
      assert.equal(first.rows[0]?.ok, true);
      assert.equal((await second).rows[0]?.ok, true);
    } finally {
      await a.end();
      await b.end();
    }
    assert.deepEqual(await decisions('user', ece), ['granted:test-1:web:pending', 'withdrawn:test-58:web:pending']);

    // 7. Saklama: süresi 30 günden önce geçen bağlantı silinir, yenisi kalır; 0057 adım fonksiyonu worker'a kapalı.
    const [steps] = await query<{ steps: string[] }>(workerUrl, 'SELECT platform.retention_steps() AS steps');
    assert.ok(steps?.steps.includes('marketing_unsubscribe_token'));
    await issue('user', ece, hash('d1'), 'ece');
    await issue('user', ece, hash('d2'), 'ece');
    await query(migratorUrl, `UPDATE identity.marketing_unsubscribe_token SET created_at = now() - interval '400 days', expires_at = now() - interval '31 days' WHERE token_hash = ${hash('d1')}`);
    await query(migratorUrl, `UPDATE identity.marketing_unsubscribe_token SET created_at = now() - interval '400 days', expires_at = now() - interval '29 days' WHERE token_hash = ${hash('d2')}`);
    const [deleted] = await query<{ n: number }>(workerUrl, "SELECT platform.retention_step('marketing_unsubscribe_token', 100) AS n");
    assert.ok((deleted?.n ?? 0) >= 1);
    const left = await query<{ k: string }>(
      migratorUrl,
      `SELECT encode(token_hash, 'hex') AS k FROM identity.marketing_unsubscribe_token WHERE token_hash IN (${hash('d1')}, ${hash('d2')})`,
    );
    assert.deepEqual(left.map((r) => r.k), ['d2'.repeat(32)]);
    await assert.rejects(query(workerUrl, "SELECT platform.retention_step('marketing_unsubscribe_token', 0)"), /batch must be between/);
    assert.equal((await query<{ n: number }>(workerUrl, "SELECT platform.retention_step('otp_challenge', 10) AS n")).length, 1, 'öteki adımlar 0057 fonksiyonuna gider');
    await assert.rejects(query(workerUrl, "SELECT platform.retention_step('no_such_step', 10)"), /unknown retention step/);
    await assert.rejects(query(workerUrl, "SELECT platform.retention_step_0057('otp_challenge', 10)"), /permission denied/);

    // 8. Yetki: worker bağlantı fonksiyonlarını çağıramaz; api token tablosunu okuyamaz ve yazamaz.
    await assert.rejects(query(workerUrl, `SELECT identity.unsubscribe_marketing(${hash('b1')}, 'test-58')`), /permission denied/);
    await assert.rejects(query(workerUrl, `SELECT identity.issue_marketing_unsubscribe('user', '${ece}', '${addr('ece')}', ${hash('e1')})`), /permission denied/);
    await assert.rejects(query(workerUrl, `SELECT identity.withdraw_marketing('user', '${ece}', 'test-58', 'web')`), /permission denied/);
    await assert.rejects(query(apiUrl, 'SELECT * FROM identity.marketing_unsubscribe_token'), /permission denied/);
    await assert.rejects(query(apiUrl, `DELETE FROM identity.marketing_unsubscribe_token`), /permission denied/);

    // 9. Geri alma: tablo ve fonksiyonlar gider, adım fonksiyonu ve liste 0057'ye döner, gönderim izni yalnız hesaba
    // bakar; yeniden uygulanır.
    await waitlist('zeynep', hash('a4'));
    assert.equal(await allowed('zeynep'), true);
    await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 58).length);
    const [gone] = await query<{ t: string | null; f: string | null; base: string | null; step: string | null; n: number }>(
      migratorUrl,
      `SELECT to_regclass('identity.marketing_unsubscribe_token')::text AS t,
              to_regprocedure('identity.unsubscribe_marketing(bytea,text)')::text AS f,
              to_regprocedure('platform.retention_step_0057(text,integer)')::text AS base,
              to_regprocedure('platform.retention_step(text,integer)')::text AS step,
              array_length(platform.retention_steps(), 1) AS n`,
    );
    assert.deepEqual(gone, { t: null, f: null, base: null, step: 'platform.retention_step(text,integer)', n: 18 });
    assert.equal(await allowed('zeynep'), false, 'eski fonksiyon bekleme listesine bakmaz');
    // D5-08: 0057 durumunda worker adım fonksiyonunu yine çağırabilir (yetki geri almada fonksiyonla döner).
    assert.equal((await query<{ n: number }>(workerUrl, "SELECT platform.retention_step('otp_challenge', 10) AS n")).length, 1);
    await migrator.up();
    assert.equal(await unsubscribe(hash('ef')), false);
  } finally {
    await query(migratorUrl, `DELETE FROM identity.marketing_unsubscribe_token WHERE subject_id IN (${users.map((u) => `'${u}'`).join(', ') || 'NULL'})`).catch(() => undefined);
    await query(migratorUrl, `DELETE FROM identity.waitlist_entry WHERE email_normalized LIKE 'u58.%.${run}@example.test'`);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE email_normalized LIKE 'u58.%.${run}@example.test'`);
  }
});

test('Beşinci denetim düzeltmeleri (0059; D5-04, D5-07, D5-08, D5-09; AZ-02, DAT-01, DAT-05, BUS-02): bağlantı yalnız konunun adresine giden iletiye üretilir, adres değişmez; hesap reti yalnız oturumdaki kullanıcının kendi hesabı için; devir öncesi denetim alıcıyı ve güncel kararı sorar; hesap ve bağlantı reti yarışında konu başına tek kayıt; e-posta saklaması sonuçlanma anından başlar; worker yetkisi migration içinde devredilir; migrator bekleyenleri ve yetkileri tek transaction’da uygular; geri alınabilir', async () => {
  const run = Date.now().toString(36);
  const addr = (label: string) => `u59.${label}.${run}@example.test`;
  const hash = (byte: string) => `decode(repeat('${byte}', 32), 'hex')`;
  const lit = (v: string | null) => (v === null ? 'NULL' : `'${v}'`);
  const user = async (label: string) =>
    (
      await query<{ id: string }>(
        migratorUrl,
        `INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('${addr(label)}', 'admin_seed') RETURNING id`,
      )
    )[0]?.id ?? '';
  const waitlist = async (label: string, confirmHash: string) => {
    await query(apiUrl, `SELECT identity.join_waitlist('${addr(label)}', NULL, 'web', true, 'test-1', ${confirmHash})`);
    await query(apiUrl, `SELECT identity.confirm_waitlist_marketing(${confirmHash}, 'web')`);
    return (await query<{ id: string }>(migratorUrl, `SELECT id FROM identity.waitlist_entry WHERE email_normalized = '${addr(label)}'`))[0]?.id ?? '';
  };
  const grant = (type: string, id: string) =>
    query(
      apiUrl,
      `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
       VALUES ('${type}', '${id}', 'marketing_email', 'granted', 'pazarlama', 'test-1', 'web', 'pending')`,
    );
  const decisions = async (type: string, id: string) =>
    (
      await query<{ action: string; document_version: string }>(
        migratorUrl,
        `SELECT action, document_version FROM identity.consent_record
          WHERE subject_type = '${type}' AND subject_id = '${id}' AND purpose = 'marketing_email' ORDER BY created_at, id`,
      )
    ).map((c) => `${c.action}:${c.document_version}`);
  const issue = (type: string, id: string, to: string | null, h: string) =>
    query(apiUrl, `SELECT identity.issue_marketing_unsubscribe('${type}', '${id}', ${lit(to)}, ${h})`);
  const tokenCount = async (...hs: string[]) =>
    (await query<{ n: number }>(migratorUrl, `SELECT count(*)::int AS n FROM identity.marketing_unsubscribe_token WHERE token_hash IN (${hs.join(', ')})`))[0]?.n;
  // Aktör bağlamı api'nin transaction'daki ayarıyla aynı (actor-context.ts).
  const asActor = (kind: string, userId: string, select: string) =>
    `WITH ctx AS MATERIALIZED (SELECT set_config('app.actor_kind', '${kind}', true), set_config('app.user_id', '${userId}', true)) ${select} FROM ctx`;
  const withdraw = async (actor: string, type: string, id: string) =>
    (await query<{ n: number }>(apiUrl, asActor('user', actor, `SELECT identity.withdraw_marketing('${type}', '${id}', 'test-59', 'web') AS n`)))[0]?.n;
  const check = async (to: string | null, h: string) =>
    (await query<{ r: string }>(workerUrl, `SELECT identity.marketing_delivery_check(${lit(to)}, ${h}) AS r`))[0]?.r;
  const users: string[] = [];
  const mails: string[] = [];
  try {
    // 1. D5-07: bağlantı yalnız konunun kendi adresine giden iletiye üretilir; aksi hâlde hiçbir şey yazılmaz.
    const baris = await user('baris');
    const can = await user('can');
    users.push(baris, can);
    const canW = await waitlist('can', hash('b0'));
    await assert.rejects(issue('user', baris, addr('can'), hash('a1')), /recipient does not match subject/);
    await assert.rejects(issue('user', baris, null, hash('a2')), /recipient does not match subject/);
    await assert.rejects(issue('user', baris, addr('baris').toUpperCase(), hash('a3')), /recipient does not match subject/);
    await assert.rejects(issue('waitlist', canW, addr('baris'), hash('a4')), /recipient does not match subject/);
    await assert.rejects(issue('waitlist', baris, addr('baris'), hash('a6')), /subject not found/);
    assert.equal(await tokenCount(hash('a1'), hash('a2'), hash('a3'), hash('a4'), hash('a6')), 0);
    await issue('user', baris, addr('baris'), hash('a5'));
    await issue('waitlist', canW, addr('can'), hash('a7'));
    assert.equal(await tokenCount(hash('a5'), hash('a7')), 2);
    const [old] = await query<{ f: string | null }>(migratorUrl, "SELECT to_regprocedure('identity.issue_marketing_unsubscribe(text,uuid,bytea)')::text AS f");
    assert.equal(old?.f, null, 'denetimsiz üç argümanlı kayıt fonksiyonu kalktı');

    // 1. Adres değişmez (sahip rol için de): bağlantının ret kapsamı yaratıldığı andaki adrestir. Aynı değer yazılabilir.
    await assert.rejects(query(migratorUrl, `UPDATE identity.app_user SET email_normalized = '${addr('baska')}' WHERE id = '${baris}'`), /email address is immutable/);
    await assert.rejects(query(migratorUrl, `UPDATE identity.waitlist_entry SET email_normalized = '${addr('baska')}' WHERE id = '${canW}'`), /email address is immutable/);
    await query(migratorUrl, `UPDATE identity.app_user SET email_normalized = email_normalized, display_name = 'Barış' WHERE id = '${baris}'`);

    // 2. Hesap ayarındaki ret yalnız oturumdaki kullanıcının kendi hesabı için (ikinci katman); iç fonksiyon kapalı.
    const kerem = await user('kerem');
    users.push(kerem);
    const keremW = await waitlist('kerem', hash('b1'));
    await grant('user', kerem);
    await assert.rejects(query(apiUrl, `SELECT identity.withdraw_marketing('user', '${kerem}', 'test-59', 'web')`), /user actor required/);
    await assert.rejects(withdraw(baris, 'user', kerem), /user actor required/);
    await assert.rejects(withdraw(kerem, 'waitlist', keremW), /user actor required/);
    await assert.rejects(query(apiUrl, asActor('guest', kerem, `SELECT identity.withdraw_marketing('user', '${kerem}', 'test-59', 'web')`)), /user actor required/);
    assert.deepEqual(await decisions('user', kerem), ['granted:test-1']);
    assert.equal(await withdraw(kerem, 'user', kerem), 2, 'hesap ve aynı adresin onaylı bekleme listesi kaydı');
    assert.deepEqual(await decisions('waitlist', keremW), ['granted:test-1', 'withdrawn:test-59']);
    for (const url of [apiUrl, workerUrl]) {
      await assert.rejects(query(url, `SELECT identity.apply_marketing_withdrawal('user', '${kerem}', 'test-59', 'web')`), /permission denied/);
    }

    // Olumlu: doğru alıcının bağlantısı aynı doğrulanmış adresin iki kaydını da günceller.
    const ada = await user('ada');
    users.push(ada);
    const adaW = await waitlist('ada', hash('b2'));
    await grant('user', ada);
    await issue('waitlist', adaW, addr('ada'), hash('c1'));
    assert.equal((await query<{ ok: boolean }>(apiUrl, `SELECT identity.unsubscribe_marketing(${hash('c1')}, 'test-59') AS ok`))[0]?.ok, true);
    assert.deepEqual(await decisions('user', ada), ['granted:test-1', 'withdrawn:test-59']);
    assert.deepEqual(await decisions('waitlist', adaW), ['granted:test-1', 'withdrawn:test-59']);

    // 3. D5-07, D5-09: devir öncesi denetim. Bağlantı bu alıcının olmalı ve adresin güncel kararı izin olmalı.
    const mert = await user('mert');
    users.push(mert);
    await grant('user', mert);
    await issue('user', mert, addr('mert'), hash('d1'));
    await issue('user', mert, addr('mert'), hash('d2'));
    await query(migratorUrl, `UPDATE identity.marketing_unsubscribe_token SET created_at = now() - interval '2 days', expires_at = now() - interval '1 second' WHERE token_hash = ${hash('d2')}`);
    assert.equal(await check(addr('mert'), hash('d1')), 'ok');
    assert.equal(await check(addr('can'), hash('d1')), 'link_invalid', 'başka alıcı');
    assert.equal(await check(addr('mert'), hash('dd')), 'link_invalid', 'bilinmeyen bağlantı');
    assert.equal(await check(addr('mert'), hash('d2')), 'link_invalid', 'süresi geçmiş bağlantı');
    assert.equal(await check(null, hash('d1')), 'link_invalid');
    assert.equal(await check(addr('mert'), `decode(repeat('ab', 31), 'hex')`), 'link_invalid');
    assert.equal(await withdraw(mert, 'user', mert), 1);
    assert.equal(await check(addr('mert'), hash('d1')), 'withdrawn', 'devirden önce tamamlanan ret iletiyi durdurur');
    await assert.rejects(query(apiUrl, `SELECT identity.marketing_delivery_check('${addr('mert')}', ${hash('d1')})`), /permission denied/);

    // BUS-02: hesap ayarı reti ile bağlantı reti yarışır; ikincisi birincinin kilidini bekler, konu başına tek kayıt.
    const ece = await user('ece');
    users.push(ece);
    const eceW = await waitlist('ece', hash('b3'));
    await grant('user', ece);
    await issue('waitlist', eceW, addr('ece'), hash('e1'));
    const a = new pg.Client({ connectionString: apiUrl });
    const b = new pg.Client({ connectionString: apiUrl });
    await a.connect();
    await b.connect();
    try {
      await a.query('BEGIN');
      await a.query(`SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', '${ece}', true)`);
      const first = await a.query<{ n: number }>(`SELECT identity.withdraw_marketing('user', '${ece}', 'test-59', 'web') AS n`);
      const second = b.query<{ ok: boolean }>(`SELECT identity.unsubscribe_marketing(${hash('e1')}, 'test-59') AS ok`);
      await new Promise((r) => setTimeout(r, 200));
      await a.query('COMMIT');
      assert.equal(first.rows[0]?.n, 2);
      assert.equal((await second).rows[0]?.ok, true);
    } finally {
      await a.end();
      await b.end();
    }
    assert.deepEqual(await decisions('user', ece), ['granted:test-1', 'withdrawn:test-59']);
    assert.deepEqual(await decisions('waitlist', eceW), ['granted:test-1', 'withdrawn:test-59']);

    // 4. D5-04: sonuçlanma anını yalnız tetikleyici yazar (uygulama rolünün değeri yok sayılır); sonuçlanmış satırda dolu.
    const hm = (label: string) => `decode('${createHash('sha256').update(`u59.${label}`).digest('hex')}', 'hex')`;
    const mailRow = async (label: string) =>
      (await query<{ status: string; closed_s: number | null; has_to: boolean }>(
        migratorUrl,
        `SELECT status, round(extract(epoch FROM now() - closed_at))::int AS closed_s, to_address IS NOT NULL AS has_to
           FROM notifications.email_outbox WHERE dedupe_key = 'u59.${label}.${run}'`,
      ))[0];
    const workerMail = randomUUID();
    mails.push(workerMail);
    await query(
      workerUrl,
      `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, dedupe_key)
       VALUES ('${workerMail}', 'transactional', '${addr('posta-w')}', ${hm('w')}, 'login_code', '1', 'u59.w.${run}')`,
    );
    assert.equal((await mailRow('w'))?.closed_s, null);
    await query(workerUrl, `UPDATE notifications.email_outbox SET status = 'sent', sent_at = now(), closed_at = now() - interval '40 days' WHERE id = '${workerMail}'`);
    assert.ok(((await mailRow('w'))?.closed_s ?? 99) < 60, 'worker sonuçlanma anını geçmişe yazamaz');
    await query(workerUrl, `UPDATE notifications.email_outbox SET closed_at = now() - interval '40 days' WHERE id = '${workerMail}'`);
    assert.ok(((await mailRow('w'))?.closed_s ?? 99) < 60);
    const apiMail = randomUUID();
    mails.push(apiMail);
    await query(
      apiUrl,
      `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, dedupe_key, status, closed_at)
       VALUES ('${apiMail}', 'transactional', '${addr('posta-a')}', ${hm('a')}, 'login_code', '1', 'u59.a.${run}', 'expired', now() - interval '40 days')`,
    );
    assert.ok(((await mailRow('a'))?.closed_s ?? 99) < 60, 'api de yazamaz');
    await assert.rejects(query(migratorUrl, `UPDATE notifications.email_outbox SET closed_at = NULL WHERE id = '${apiMail}'`), /email_outbox_closed_ck/);

    // Saklama: adres sonuçlanmadan 7 gün, satır 30 gün sonra. Eski oluşturulup yeni gönderilen ve yeniden denenecek
    // satır değişmez.
    const owned = async (label: string, status: string, created: string, closed: string | null) => {
      const id = randomUUID();
      mails.push(id);
      await query(
        migratorUrl,
        `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, dedupe_key, status, sent_at, created_at, closed_at)
         VALUES ('${id}', 'transactional', '${addr(`posta-${label}`)}', ${hm(label)}, 'login_code', '1', 'u59.${label}.${run}', '${status}',
                 ${status === 'sent' ? (closed ?? 'now()') : 'NULL'}, ${created}, ${closed ?? 'NULL'})`,
      );
    };
    await owned('yeni-gonderim', 'sent', "now() - interval '10 days'", "now() - interval '1 hour'");
    await owned('eski-gonderim', 'sent', "now() - interval '10 days'", "now() - interval '8 days'");
    await owned('bekleyen', 'failed', "now() - interval '40 days'", null);
    await owned('bastirilan', 'suppressed', "now() - interval '40 days'", "now() - interval '10 days'");
    await owned('gecmis', 'expired', "now() - interval '40 days'", "now() - interval '31 days'");
    await owned('gec-kapanan', 'sent', "now() - interval '40 days'", "now() - interval '2 days'");
    assert.ok(((await query<{ n: number }>(workerUrl, "SELECT platform.retention_step('email_outbox_address', 5000) AS n"))[0]?.n ?? 0) >= 2);
    assert.ok(((await query<{ n: number }>(workerUrl, "SELECT platform.retention_step('email_outbox_row', 5000) AS n"))[0]?.n ?? 0) >= 1);
    const after = Object.fromEntries(
      await Promise.all(
        ['yeni-gonderim', 'eski-gonderim', 'bekleyen', 'bastirilan', 'gecmis', 'gec-kapanan'].map(async (l) => [l, (await mailRow(l))?.has_to ?? 'silindi'] as const),
      ),
    );
    assert.deepEqual(after, {
      'yeni-gonderim': true,
      'eski-gonderim': false,
      bekleyen: true,
      bastirilan: false,
      gecmis: 'silindi',
      'gec-kapanan': true,
    });

    // 5. D5-08: worker yalnız adım fonksiyonunu çağırır; 0057 fonksiyonu worker'a, api'ye ve PUBLIC'e kapalı.
    assert.equal((await query<{ n: number }>(workerUrl, "SELECT platform.retention_step('otp_challenge', 10) AS n")).length, 1);
    await assert.rejects(query(workerUrl, "SELECT platform.retention_step_0057('otp_challenge', 10)"), /permission denied/);
    await assert.rejects(query(apiUrl, "SELECT platform.retention_step('otp_challenge', 10)"), /permission denied/);
    const [pub] = await query<{ pub: boolean; worker: boolean }>(
      migratorUrl,
      `SELECT has_function_privilege('public', 'platform.retention_step_0057(text,integer)', 'EXECUTE') AS pub,
              has_function_privilege('app_worker', 'platform.retention_step_0057(text,integer)', 'EXECUTE') AS worker`,
    );
    assert.deepEqual(pub, { pub: false, worker: false });

    // 6. Migrator (D5-08): bekleyen migration'lar ve grants.sql tek transaction; grants düşerse migration da uygulanmaz.
    // 0059 ve sonrası geri alınır (sonraki migration'lar eklendikçe sayı değişmez).
    await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 59).length);
    const [mid] = await query<{ issue3: string | null; col: string | null; idx: string | null; worker: boolean }>(
      migratorUrl,
      `SELECT to_regprocedure('identity.issue_marketing_unsubscribe(text,uuid,bytea)')::text AS issue3,
              (SELECT column_name::text FROM information_schema.columns WHERE table_schema = 'notifications' AND table_name = 'email_outbox' AND column_name = 'closed_at') AS col,
              to_regclass('notifications.email_outbox_created_idx')::text AS idx,
              has_function_privilege('app_worker', 'platform.retention_step_0057(text,integer)', 'EXECUTE') AS worker`,
    );
    assert.deepEqual(mid, {
      issue3: 'identity.issue_marketing_unsubscribe(text,uuid,bytea)',
      col: null,
      idx: 'notifications.email_outbox_created_idx',
      // D6-05: 0058 durumunda worker 0057 fonksiyonunu çağıramaz (rollback-grants/0059.sql); yetki yalnız 0057'ye dönüşte.
      worker: false,
    });
    const dir = await mkdtemp(join(tmpdir(), 'grants-'));
    try {
      await writeFile(join(dir, 'grants.sql'), 'SELECT 1 / 0;\n');
      const broken = new Migrator({ connectionString: migratorUrl, migrationsDir: `${root}migrations`, grantsFile: join(dir, 'grants.sql'), log: () => undefined });
      await assert.rejects(broken.up(), /division by zero/);
      const status = await migrator.status();
      assert.equal(status.find((m) => m.version === '0059')?.applied, false, 'grants düşünce migration da geri alındı');
      const [still] = await query<{ f: string | null }>(migratorUrl, "SELECT to_regprocedure('identity.marketing_delivery_check(text,bytea)')::text AS f");
      assert.equal(still?.f, null);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    await migrator.up();
    assert.equal(await check(addr('mert'), hash('d1')), 'withdrawn');
  } finally {
    await query(migratorUrl, `DELETE FROM notifications.email_outbox WHERE id IN (${mails.map((m) => `'${m}'`).join(', ') || 'NULL'})`).catch(() => undefined);
    await query(migratorUrl, `DELETE FROM identity.marketing_unsubscribe_token WHERE subject_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE 'u59.%.${run}@example.test' UNION SELECT id FROM identity.waitlist_entry WHERE email_normalized LIKE 'u59.%.${run}@example.test')`).catch(() => undefined);
    await query(migratorUrl, `DELETE FROM identity.waitlist_entry WHERE email_normalized LIKE 'u59.%.${run}@example.test'`);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE email_normalized LIKE 'u59.%.${run}@example.test'`);
  }
});

test('Admin oturumu (0060; AUT-01, SES-01, SES-02, SES-04, AZ-05, DAT-01): ilk admin yalnız bir kez ve yalnız migrator ile; atama silinmez, yalnız geri alınır; oturum bağı ve MFA kanıtı değişmez, süreler yalnız ileri gider ve geleceğe yazılamaz; rol düşünce ve admin devre dışı kalınca oturumlar iptal; SSO girişimi tek yönlü; saklama biten girişimi 1, oturumu 90 gün sonra siler; app_admin en az yetkiyle; geri alınabilir', async () => {
  const run = Date.now().toString(36);
  const bytes = (b: string, n = 32) => `decode(repeat('${b}', ${n}), 'hex')`;
  // Atamalar silinemediği için her şey tek transaction'da yapılır ve sonunda geri alınır.
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  const one = async <T extends pg.QueryResultRow>(sql: string): Promise<T> => (await c.query<T>(sql)).rows[0] as T;
  const code = async (sql: string): Promise<string> => {
    await c.query('SAVEPOINT s');
    try {
      await c.query(sql);
      await c.query('RELEASE SAVEPOINT s');
      return 'ok';
    } catch (err) {
      await c.query('ROLLBACK TO SAVEPOINT s');
      return (err as { code?: string }).code ?? 'err';
    }
  };
  const admin = async (label: string) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
         VALUES ('https://idp.example.test', 'a60-${label}-${run}', 'a60.${label}.${run}@example.test', '${label}') RETURNING id`,
      )
    ).id;
  const session = async (userId: string, b: string) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
         VALUES (${bytes(b)}, '${userId}', '{pwd,mfa}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`,
      )
    ).id;
  const revoked = async (id: string) =>
    one<{ revoked: boolean; reason: string | null }>(`SELECT revoked_at IS NOT NULL AS revoked, revoke_reason AS reason FROM identity.admin_session WHERE id = '${id}'`);
  try {
    await c.query('BEGIN');
    // Önceki testlerden kalan etkin admin rolü varsa bu transaction içinde geri alınır (sonunda her şey geri döner).
    await c.query(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE role = 'admin' AND revoked_at IS NULL`);
    const deniz = await admin('deniz');
    const ada = await admin('ada');
    const kerem = await admin('kerem');
    await c.query(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'test' WHERE id = '${kerem}'`);

    // 1. İlk kurulum: devre dışı kişiye verilmez; ilk etkin kişiye verilir; ikinci kez verilmez.
    assert.equal(await code(`SELECT identity.admin_bootstrap_grant('${kerem}')`), 'P0002');
    const grantId = (await one<{ id: string }>(`SELECT identity.admin_bootstrap_grant('${deniz}') AS id`)).id;
    assert.deepEqual(
      await one(`SELECT role, granted_via, revoked_at FROM identity.admin_role_assignment WHERE id = '${grantId}'`),
      { role: 'admin', granted_via: 'bootstrap', revoked_at: null },
    );
    // 0062'den beri ikinci etkin admin de ilk kurulumla verilir (dört göz iki admin ister); aynı kişiye ve üçüncüye verilmez.
    assert.equal(await code(`SELECT identity.admin_bootstrap_grant('${ada}')`), 'ok');
    assert.equal(await code(`SELECT identity.admin_bootstrap_grant('${ada}')`), '42501');
    assert.equal(await code(`SELECT identity.admin_bootstrap_grant('${await admin('mert')}')`), '42501');

    // 2. Atama: rol, kişi ve zaman değişmez; satır silinmez, tablo boşaltılamaz.
    assert.equal(await code(`UPDATE identity.admin_role_assignment SET role = 'support' WHERE id = '${grantId}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_role_assignment SET admin_user_id = '${ada}' WHERE id = '${grantId}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_role_assignment SET granted_at = now() - interval '1 day' WHERE id = '${grantId}'`), '55000');
    assert.equal(await code(`DELETE FROM identity.admin_role_assignment WHERE id = '${grantId}'`), '55000');
    assert.equal(await code('TRUNCATE identity.admin_role_assignment'), '55000');
    assert.equal(await code(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${ada}', 'admin', 'request')`), '23514');

    // 3. Rol geri alınınca kişinin açık oturumları aynı transaction'da iptal; geri alınmış atama bir daha değişmez.
    const s1 = await session(deniz, 'a1');
    await c.query(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE id = '${grantId}'`);
    assert.deepEqual(await revoked(s1), { revoked: true, reason: 'role_changed' });
    assert.equal(await code(`UPDATE identity.admin_role_assignment SET revoked_at = NULL WHERE id = '${grantId}'`), '55000');

    // 4. Admin devre dışı kalınca açık oturumları iptal.
    const s2 = await session(ada, 'a2');
    await c.query(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'test' WHERE id = '${ada}'`);
    assert.deepEqual(await revoked(s2), { revoked: true, reason: 'disabled' });

    // 5. Oturum: MFA kanıtı zorunlu, süreler sınırlı; bağ değişmez; süreler yalnız ileri ve geleceğe yazılamaz; iptal kesin.
    const insert = (amr: string, acr: string, token: string, absolute: string) =>
      code(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
            VALUES (${token}, '${deniz}', '${amr}', ${acr}, now(), now() + interval '30 minutes', ${absolute})`);
    assert.equal(await insert('{}', 'NULL', bytes('b1'), `now() + interval '8 hours'`), '23514');
    assert.equal(await insert('{pwd}', 'NULL', bytes('b2', 16), `now() + interval '8 hours'`), '23514');
    assert.equal(await insert('{pwd}', 'NULL', bytes('b3'), `now() + interval '9 hours'`), '23514');
    assert.equal(await insert('{}', `'urn:example:mfa'`, bytes('b4'), `now() + interval '8 hours'`), 'ok');
    const s3 = await session(deniz, 'a3');
    assert.equal(await code(`UPDATE identity.admin_session SET amr = '{pwd}' WHERE id = '${s3}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_session SET absolute_expires_at = absolute_expires_at WHERE id = '${s3}'`), 'ok');
    assert.equal(await code(`UPDATE identity.admin_session SET absolute_expires_at = now() + interval '7 hours' WHERE id = '${s3}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_session SET token_hash = ${bytes('c3')} WHERE id = '${s3}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_session SET last_seen_at = now() - interval '1 minute' WHERE id = '${s3}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_session SET last_seen_at = now() + interval '5 minutes' WHERE id = '${s3}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_session SET last_reauth_at = now() + interval '5 minutes' WHERE id = '${s3}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_session SET last_reauth_at = now() WHERE id = '${s3}'`), 'ok');
    assert.equal(await code(`UPDATE identity.admin_session SET last_reauth_at = now() - interval '1 second' WHERE id = '${s3}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_session SET revoked_at = now(), revoke_reason = 'stolen' WHERE id = '${s3}'`), '23514');
    await c.query(`UPDATE identity.admin_session SET revoked_at = now(), revoke_reason = 'logout' WHERE id = '${s3}'`);
    assert.equal(await code(`UPDATE identity.admin_session SET revoked_at = NULL, revoke_reason = NULL WHERE id = '${s3}'`), '55000');

    // 6. SSO girişimi: "started" ile başlar, started → exchanged → completed (ya da failed) dışında geçiş yok; bağ değişmez.
    const attempt = (purpose: string, sessionId: string | null, b: string, expires = `now() + interval '10 minutes'`) =>
      `INSERT INTO identity.admin_oidc_attempt (id, purpose, session_id, state_hash, binding_hash, nonce_hash, expires_at)
       VALUES (uuidv7(), '${purpose}', ${sessionId ? `'${sessionId}'` : 'NULL'}, ${bytes(b)}, ${bytes(b)}, ${bytes(b)}, ${expires}) RETURNING id`;
    assert.equal(await code(attempt('reauth', null, 'd1')), '23514');
    assert.equal(await code(attempt('login', s3, 'd2')), '23514');
    assert.equal(await code(attempt('login', null, 'd3', `now() + interval '11 minutes'`)), '23514');
    assert.equal(
      await code(`INSERT INTO identity.admin_oidc_attempt (id, purpose, state_hash, binding_hash, nonce_hash, status, expires_at)
                  VALUES (uuidv7(), 'login', ${bytes('d4')}, ${bytes('d4')}, ${bytes('d4')}, 'exchanged', now() + interval '5 minutes')`),
      '55000',
    );
    const a1 = (await one<{ id: string }>(attempt('login', null, 'e1'))).id;
    assert.equal(await code(`UPDATE identity.admin_oidc_attempt SET status = 'completed', finished_at = now() WHERE id = '${a1}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_oidc_attempt SET status = 'exchanged', state_hash = ${bytes('e2')} WHERE id = '${a1}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_oidc_attempt SET status = 'exchanged' WHERE id = '${a1}'`), 'ok');
    assert.equal(await code(`UPDATE identity.admin_oidc_attempt SET status = 'started' WHERE id = '${a1}'`), '55000');
    assert.equal(await code(`UPDATE identity.admin_oidc_attempt SET status = 'completed', finished_at = now() WHERE id = '${a1}'`), 'ok');
    assert.equal(await code(`UPDATE identity.admin_oidc_attempt SET status = 'failed' WHERE id = '${a1}'`), '55000');

    // 7. Saklama (DAT-01): süresi 1 günden önce geçen girişim ve mutlak süresi 90 günden önce biten oturum silinir;
    //    yenileri kalır; eski oturuma bağlı yeniden doğrulama girişimi onunla gider. Diğer adımlar 0059 fonksiyonuna düşer.
    const oldSession = (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, authenticated_at, created_at, last_seen_at, idle_expires_at, absolute_expires_at)
         VALUES (${bytes('f1')}, '${deniz}', '{mfa}', now() - interval '100 days', now() - interval '100 days', now() - interval '100 days',
                 now() - interval '100 days' + interval '30 minutes', now() - interval '100 days' + interval '8 hours') RETURNING id`,
      )
    ).id;
    const oldAttempt = (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_oidc_attempt (id, purpose, session_id, state_hash, binding_hash, nonce_hash, created_at, expires_at)
         VALUES (uuidv7(), 'login', NULL, ${bytes('f2')}, ${bytes('f2')}, ${bytes('f2')}, now() - interval '3 days', now() - interval '3 days' + interval '5 minutes') RETURNING id`,
      )
    ).id;
    const boundToOld = (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_oidc_attempt (id, purpose, session_id, state_hash, binding_hash, nonce_hash, created_at, expires_at)
         VALUES (uuidv7(), 'reauth', '${oldSession}', ${bytes('f3')}, ${bytes('f3')}, ${bytes('f3')}, now() - interval '20 hours', now() - interval '20 hours' + interval '5 minutes') RETURNING id`,
      )
    ).id;
    const fresh = (await one<{ id: string }>(attempt('login', null, 'f4'))).id;
    assert.equal(await code(`SELECT platform.retention_step('admin_session', 0)`), '22023');
    assert.equal(await code(`SELECT platform.retention_step('admin_oidc_attempt', 5001)`), '22023');
    await c.query(`SELECT platform.retention_step('admin_oidc_attempt', 100)`);
    await c.query(`SELECT platform.retention_step('admin_session', 100)`);
    const left = async (table: string, ids: string[]) =>
      (await c.query<{ id: string }>(`SELECT id FROM identity.${table} WHERE id IN (${ids.map((i) => `'${i}'`).join(', ')})`)).rows.map((r) => r.id).sort();
    assert.deepEqual(await left('admin_oidc_attempt', [oldAttempt, boundToOld, fresh, a1]), [fresh, a1].sort());
    assert.deepEqual(await left('admin_session', [oldSession, s1, s2, s3]), [s1, s2, s3].sort());
    assert.equal(typeof (await one<{ n: number }>(`SELECT platform.retention_step('otp_challenge', 10) AS n`)).n, 'number');
    // Saatlik iş adımları yalnız listeden okur: iki admin adımı listede olmalı, yoksa iş onları hiç çalıştırmaz.
    const steps = (await one<{ steps: string[] }>('SELECT platform.retention_steps() AS steps')).steps;
    assert.ok(steps.includes('admin_oidc_attempt') && steps.includes('admin_session'));
    assert.equal(new Set(steps).size, steps.length);

    // 8. Genel bakış yalnız sayı döndürür.
    const overview = await one<Record<string, unknown>>('SELECT * FROM platform.admin_overview()');
    assert.deepEqual(Object.keys(overview).sort(), [
      'ai_cost_today_micros', 'email_failed', 'freshness_overdue', 'licenses_expiring_30d', 'outbox_oldest_seconds', 'outbox_pending',
      'reports_open', 'reports_sla_breached', 'reports_sla_due_24h', 'retention_errors_24h', 'retention_last_ok_at',
    ]);
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    await c.end();
  }

  // 9. Yetkiler (40 §8.7, AZ-05): ilk kurulum hiçbir uygulama rolüne açık değil; app_admin rol yazamaz, oturum silemez,
  //    oturumun bağını güncelleyemez; app_api admin tablolarını görmez; worker yalnız yeni saklama fonksiyonunu çağırır.
  await assert.rejects(query(apiUrl, `SELECT identity.admin_bootstrap_grant(uuidv7())`), /permission denied/);
  await assert.rejects(query(workerUrl, `SELECT identity.admin_bootstrap_grant(uuidv7())`), /permission denied/);
  await assert.rejects(query(apiUrl, 'TRUNCATE identity.admin_role_assignment'), /permission denied/);
  const [priv] = await query<Record<string, boolean>>(
    migratorUrl,
    `SELECT has_function_privilege('app_admin', 'identity.admin_bootstrap_grant(uuid)', 'EXECUTE') AS admin_bootstrap,
            has_table_privilege('app_admin', 'identity.admin_role_assignment', 'INSERT') AS admin_grant,
            has_table_privilege('app_admin', 'identity.admin_role_assignment', 'UPDATE') AS admin_revoke,
            has_table_privilege('app_admin', 'identity.admin_session', 'DELETE') AS admin_session_delete,
            has_column_privilege('app_admin', 'identity.admin_session', 'amr', 'UPDATE') AS admin_amr,
            has_column_privilege('app_admin', 'identity.admin_session', 'absolute_expires_at', 'UPDATE') AS admin_absolute,
            has_column_privilege('app_admin', 'identity.admin_session', 'last_seen_at', 'UPDATE') AS admin_seen,
            has_column_privilege('app_admin', 'identity.admin_oidc_attempt', 'state_hash', 'UPDATE') AS admin_state,
            has_function_privilege('app_admin', 'platform.admin_overview()', 'EXECUTE') AS admin_overview,
            has_table_privilege('app_admin', 'catalog.place', 'SELECT') AS admin_place,
            has_table_privilege('app_api', 'identity.admin_session', 'SELECT') AS api_session,
            has_function_privilege('app_api', 'platform.admin_overview()', 'EXECUTE') AS api_overview,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker_step,
            has_function_privilege('app_worker', 'platform.retention_step_0059(text,integer)', 'EXECUTE') AS worker_old,
            has_function_privilege('public', 'platform.retention_step_0059(text,integer)', 'EXECUTE') AS public_old`,
  );
  assert.deepEqual(priv, {
    admin_bootstrap: false,
    admin_grant: false,
    admin_revoke: false,
    admin_session_delete: false,
    admin_amr: false,
    admin_absolute: false,
    admin_seen: true,
    admin_state: false,
    admin_overview: true,
    // 0072'den beri panel tesisi okur (yazamaz; kendi testi aşağıda).
    admin_place: true,
    api_session: false,
    api_overview: false,
    worker_step: true,
    worker_old: false,
    public_old: false,
  });

  // 10. Geri alma: admin tabloları gider, saklama 0059 fonksiyonuna döner ve worker onu çağırabilir; yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 60).length);
  const [back] = await query<{ session: string | null; step0059: string | null; worker: boolean; admin_steps: boolean; n: number }>(
    migratorUrl,
    `SELECT to_regclass('identity.admin_session')::text AS session,
            to_regprocedure('platform.retention_step_0059(text,integer)')::text AS step0059,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker,
            platform.retention_steps() && ARRAY['admin_oidc_attempt', 'admin_session'] AS admin_steps,
            array_length(platform.retention_steps(), 1) AS n`,
  );
  assert.deepEqual(back, { session: null, step0059: null, worker: true, admin_steps: false, n: 19 });
  await migrator.up();
  assert.equal((await query<{ n: number }>(workerUrl, "SELECT platform.retention_step('admin_session', 10) AS n")).length, 1);
});

test('Karar sırası (0061; D6-01, BUS-02, DAT-01): son karar istek zamanına değil kilitten sonraki ekleme sırasına göre; önce başlayıp sonra yazan ret sonradır; adres kilidi bekleme listesi onayını ve reti sıralar; gönderim izni, güncel görünüm ve İYS kuyruğu aynı sırayı kullanır; sıra alanları değişmez; geri alınabilir', async () => {
  const run = Date.now().toString(36);
  const addr = (label: string) => `u61.${label}.${run}@example.test`;
  const hash = (byte: string) => `decode(repeat('${byte}', 32), 'hex')`;
  const user = async (label: string) =>
    (
      await query<{ id: string }>(
        migratorUrl,
        `INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('${addr(label)}', 'admin_seed') RETURNING id`,
      )
    )[0]?.id ?? '';
  const insertSql = (id: string, action: string) =>
    `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
     VALUES ('user', '${id}', 'marketing_email', '${action}', 'pazarlama', 'test-61', 'web', 'pending') RETURNING id`;
  const rows = async (id: string) =>
    query<{ id: string; action: string; start_order: number; decision_order: number }>(
      migratorUrl,
      `SELECT id, action, rank() OVER (ORDER BY created_at, id)::int AS start_order, rank() OVER (ORDER BY decision_seq)::int AS decision_order
         FROM identity.consent_record WHERE subject_type = 'user' AND subject_id = '${id}' AND purpose = 'marketing_email' ORDER BY decision_seq`,
    );
  const allowed = async (label: string) =>
    (await query<{ ok: boolean }>(workerUrl, `SELECT identity.marketing_email_allowed('${addr(label)}') AS ok`))[0]?.ok;
  const current = async (id: string) =>
    (await query<{ action: string }>(migratorUrl, `SELECT action FROM identity.v_consent_current WHERE subject_type = 'user' AND subject_id = '${id}' AND purpose = 'marketing_email'`))[0]?.action;
  // Önce başlayan transaction (istek zamanı erken) diğeri yazıp bitirdikten sonra yazar.
  const raced = async (id: string, early: string, late: string) => {
    const first = new pg.Client({ connectionString: apiUrl });
    await first.connect();
    try {
      await first.query('BEGIN');
      await first.query('SELECT now()');
      await new Promise((r) => setTimeout(r, 30));
      await query(apiUrl, insertSql(id, late));
      await first.query(insertSql(id, early));
      await first.query('COMMIT');
    } finally {
      await first.end();
    }
  };
  const users: string[] = [];
  try {
    // 1. Sıralı onay, ret, onay: sıra ve istek zamanı aynı; son karar onay.
    const ada = await user('ada');
    users.push(ada);
    for (const action of ['granted', 'withdrawn', 'granted']) await query(apiUrl, insertSql(ada, action));
    assert.deepEqual((await rows(ada)).map((r) => [r.action, r.start_order, r.decision_order]), [['granted', 1, 1], ['withdrawn', 2, 2], ['granted', 3, 3]]);
    assert.equal(await allowed('ada'), true);
    assert.equal(await current(ada), 'granted');

    // 2. Önce başlayıp sonra yazan ret: istek zamanına göre eski, karar sırasına göre son. Pazarlama gönderilmez.
    const can = await user('can');
    users.push(can);
    await raced(can, 'withdrawn', 'granted');
    assert.deepEqual((await rows(can)).map((r) => [r.action, r.start_order, r.decision_order]), [['granted', 2, 1], ['withdrawn', 1, 2]]);
    assert.equal(await allowed('can'), false, 'son karar ret');
    assert.equal(await current(can), 'withdrawn');

    // 3. Ters yön: önce başlayıp sonra yazan onay sondur; gönderim izni var.
    const ece = await user('ece');
    users.push(ece);
    await raced(ece, 'granted', 'withdrawn');
    assert.deepEqual((await rows(ece)).map((r) => [r.action, r.decision_order]), [['withdrawn', 1], ['granted', 2]]);
    assert.equal(await allowed('ece'), true);
    assert.equal(await current(ece), 'granted');

    // 4. İYS kuyruğu karar sırasıyla ve adres başına en eski bekleyen; gönderilen zaman karar anı (decided_at).
    const due = async () =>
      (await query<{ consent_id: string; email: string; granted: boolean; consented_at: Date }>(workerUrl, 'SELECT * FROM identity.due_iys_consents(500)')).filter((r) =>
        r.email.endsWith(`.${run}@example.test`),
      );
    const canRows = await rows(can);
    const queue = await due();
    assert.deepEqual(
      queue.filter((r) => r.email === addr('can')).map((r) => [r.consent_id, r.granted]),
      [[canRows[0]?.id, true]],
      'önce kilitten geçen onay, ret onu bekler',
    );
    assert.equal(new Set(queue.map((r) => r.email)).size, queue.length, 'adres başına tek satır');
    // İYS'ye giden zaman karar anı; geç yazan retin karar anı istek zamanından en az bekleme kadar sonra.
    const [stamp] = await query<{ same: boolean; gap: boolean }>(
      migratorUrl,
      `SELECT (SELECT q.consented_at FROM identity.due_iys_consents(500) q WHERE q.consent_id = c.id) = c.decided_at AS same,
              (SELECT w.decided_at - w.created_at >= interval '25 milliseconds' FROM identity.consent_record w WHERE w.id = '${canRows[1]?.id}') AS gap
         FROM identity.consent_record c WHERE c.id = '${canRows[0]?.id}'`,
    );
    assert.deepEqual(stamp, { same: true, gap: true });
    await query(workerUrl, `SELECT identity.mark_iys_consents(ARRAY['${canRows[0]?.id}']::uuid[], 'synced')`);
    assert.deepEqual((await due()).filter((r) => r.email === addr('can')).map((r) => [r.consent_id, r.granted]), [[canRows[1]?.id, false]]);

    // 5. Sıra alanları istemciden yazılamaz (tetikleyici verir) ve sonradan değişmez.
    const [forced] = await query<{ id: string; seq: string; at: Date }>(
      migratorUrl,
      `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status, decision_seq, decided_at)
       VALUES ('user', '${ada}', 'marketing_email', 'withdrawn', 'pazarlama', 'test-61', 'web', 'pending', 1, '2000-01-01')
       RETURNING id, decision_seq AS seq, decided_at AS at`,
    );
    assert.ok(Number(forced?.seq) > 1 && (forced?.at.getFullYear() ?? 0) > 2000, 'verilen sıra ve zaman yok sayılır');
    assert.equal(await allowed('ada'), false);
    await assert.rejects(query(migratorUrl, `UPDATE identity.consent_record SET decision_seq = 1 WHERE id = '${forced?.id}'`), /ekle-yalnız/);
    await assert.rejects(query(migratorUrl, `UPDATE identity.consent_record SET decided_at = now() WHERE id = '${forced?.id}'`), /ekle-yalnız/);
    await assert.rejects(query(apiUrl, "SELECT nextval('identity.consent_decision_seq')"), /permission denied/);
    await assert.rejects(query(apiUrl, 'SELECT identity.consent_record_assign_order()'), /permission denied|trigger functions can only be called as triggers/);

    // 6. Adres kilidi: aynı adresin karar transaction'ı sürerken bekleme listesi onayı ve bağlantıdan ret bekler.
    await query(apiUrl, `SELECT identity.join_waitlist('${addr('deniz')}', NULL, 'web', true, 'test-1', ${hash('c1')})`);
    const holder = new pg.Client({ connectionString: migratorUrl });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query(`SELECT pg_advisory_xact_lock(hashtextextended('consent-address:${addr('deniz')}', 0))`);
      const waiter = new pg.Client({ connectionString: apiUrl });
      await waiter.connect();
      try {
        await waiter.query("SET lock_timeout = '300ms'");
        await assert.rejects(waiter.query(`SELECT identity.confirm_waitlist_marketing(${hash('c1')}, 'web')`), /lock timeout/);
      } finally {
        await waiter.end();
      }
      await holder.query('ROLLBACK');
    } finally {
      await holder.end();
    }
    assert.deepEqual(await query(apiUrl, `SELECT identity.confirm_waitlist_marketing(${hash('c1')}, 'web') AS ok`), [{ ok: true }]);
    // Bekleme listesi sınırı karar sırasıdır: onayın kaydı sınırın kendisi.
    const [bound] = await query<{ same: boolean }>(
      migratorUrl,
      `SELECT w.marketing_confirmed_seq = (SELECT c.decision_seq FROM identity.consent_record c WHERE c.subject_type = 'waitlist' AND c.subject_id = w.id AND c.purpose = 'marketing_email') AS same
         FROM identity.waitlist_entry w WHERE w.email_normalized = '${addr('deniz')}'`,
    );
    assert.equal(bound?.same, true);
    assert.equal(await allowed('deniz'), true);
    await assert.rejects(
      query(migratorUrl, `UPDATE identity.waitlist_entry SET marketing_confirmed_seq = NULL WHERE email_normalized = '${addr('deniz')}'`),
      /waitlist_entry_marketing_confirmed_seq_ck/,
    );
    const deniz = (await query<{ id: string }>(migratorUrl, `SELECT id FROM identity.waitlist_entry WHERE email_normalized = '${addr('deniz')}'`))[0]?.id ?? '';
    await query(apiUrl, `SELECT identity.issue_marketing_unsubscribe('waitlist', '${deniz}', '${addr('deniz')}', ${hash('c2')})`);
    const holder2 = new pg.Client({ connectionString: migratorUrl });
    await holder2.connect();
    try {
      await holder2.query('BEGIN');
      await holder2.query(`SELECT pg_advisory_xact_lock(hashtextextended('consent-address:${addr('deniz')}', 0))`);
      const waiter = new pg.Client({ connectionString: apiUrl });
      await waiter.connect();
      try {
        await waiter.query("SET lock_timeout = '300ms'");
        await assert.rejects(waiter.query(`SELECT identity.unsubscribe_marketing(${hash('c2')}, 'test-61')`), /lock timeout/);
      } finally {
        await waiter.end();
      }
      await holder2.query('ROLLBACK');
    } finally {
      await holder2.end();
    }
    assert.deepEqual(await query(apiUrl, `SELECT identity.unsubscribe_marketing(${hash('c2')}, 'test-61') AS ok`), [{ ok: true }]);
    assert.equal(await allowed('deniz'), false);

    // 7. Geri alma ve yeniden uygulama: 0060 durumunda sıra alanları yok; yeniden uygulamada geçmiş kayıtlar istek
    // zamanıyla sıralanır (0061 öncesinde bilinen tek sıra), her kayda tekil sıra ve onaylı listeye sınır verilir.
    await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 61).length);
    const [mid] = await query<{ seq: string | null; wl: string | null; sq: string | null }>(
      migratorUrl,
      `SELECT (SELECT column_name::text FROM information_schema.columns WHERE table_schema = 'identity' AND table_name = 'consent_record' AND column_name = 'decision_seq') AS seq,
              (SELECT column_name::text FROM information_schema.columns WHERE table_schema = 'identity' AND table_name = 'waitlist_entry' AND column_name = 'marketing_confirmed_seq') AS wl,
              to_regclass('identity.consent_decision_seq')::text AS sq`,
    );
    assert.deepEqual(mid, { seq: null, wl: null, sq: null });
    assert.equal(await allowed('ada'), false, '0060 sorguları da çalışır');
    await migrator.up();
    const [after] = await query<{ total: number; distinct_seq: number; same_time: number; unbound: number }>(
      migratorUrl,
      `SELECT count(*)::int AS total, count(DISTINCT decision_seq)::int AS distinct_seq,
              count(*) FILTER (WHERE decided_at = created_at)::int AS same_time,
              (SELECT count(*)::int FROM identity.waitlist_entry WHERE (marketing_confirmed_at IS NULL) <> (marketing_confirmed_seq IS NULL)) AS unbound
         FROM identity.consent_record`,
    );
    assert.equal(after?.distinct_seq, after?.total);
    assert.equal(after?.same_time, after?.total, 'geçmiş kayıtta karar anı istek zamanı');
    assert.equal(after?.unbound, 0);
    assert.equal(await allowed('deniz'), false);
    assert.equal(await current(ada), 'withdrawn');
  } finally {
    await query(migratorUrl, `DELETE FROM identity.marketing_unsubscribe_token WHERE token_hash = ${hash('c2')}`).catch(() => undefined);
    await query(migratorUrl, `DELETE FROM identity.waitlist_entry WHERE email_normalized LIKE 'u61.%.${run}@example.test'`);
    await query(migratorUrl, `DELETE FROM identity.app_user WHERE email_normalized LIKE 'u61.%.${run}@example.test'`);
  }
});

test('Geri alma yetkileri ve tek transaction (D6-05, D6-03; AZ-02, OPS-04, DAT-05): 0057 durumunda worker yalnız adım fonksiyonunu çağırır; tek transaction ile uyumsuz migration veritabanına dokunmadan reddedilir; yeni enum değeri aynı transaction’da kullanılamaz', async () => {
  // D6-05: 0058 geri alınınca 0057'nin adım fonksiyonu yeniden `retention_step` adını alır; worker onu çağırır, 0057
  // adı yok. PUBLIC ve api çağıramaz.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 58).length);
  try {
    const [acl] = await query<{ old: string | null; worker: boolean; api: boolean; pub: boolean }>(
      migratorUrl,
      `SELECT to_regprocedure('platform.retention_step_0057(text,integer)')::text AS old,
              has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker,
              has_function_privilege('app_api', 'platform.retention_step(text,integer)', 'EXECUTE') AS api,
              has_function_privilege('public', 'platform.retention_step(text,integer)', 'EXECUTE') AS pub`,
    );
    assert.deepEqual(acl, { old: null, worker: true, api: false, pub: false });
    assert.equal((await query<{ n: number }>(workerUrl, "SELECT platform.retention_step('otp_challenge', 10) AS n")).length, 1);
  } finally {
    await migrator.up();
  }

  // D6-03: bekleyen dizide tek transaction'da çalışmayan deyim varsa hiçbir migration uygulanmaz, veritabanı değişmez.
  const dir = await mkdtemp(join(tmpdir(), 'tx-'));
  const probe = `d6_probe_${Date.now().toString(36)}`;
  try {
    const real = await loadMigrations(`${root}migrations`);
    for (const m of real) {
      await writeFile(join(dir, `${m.version}_${m.name}.sql`), await readFile(join(`${root}migrations`, `${m.version}_${m.name}.sql`), 'utf8'));
    }
    await writeFile(join(dir, '9998_probe.sql'), `-- migrate:up\nCREATE SCHEMA ${probe};\nCREATE TYPE ${probe}.e AS ENUM ('a');\n\n-- migrate:down\nDROP SCHEMA ${probe} CASCADE;\n`);
    await writeFile(join(dir, '9999_probe_concurrently.sql'), `-- migrate:up\nCREATE TABLE ${probe}.t (x int);\nCREATE INDEX CONCURRENTLY t_x ON ${probe}.t (x);\n\n-- migrate:down\nDROP TABLE ${probe}.t;\n`);
    const probing = new Migrator({ connectionString: migratorUrl, migrationsDir: dir, grantsFile: `${root}grants.sql`, rollbackGrantsDir: `${root}rollback-grants`, log: () => undefined });
    await assert.rejects(probing.up(), /9999_probe_concurrently: tek transaction'da çalışmayan deyim \(CONCURRENTLY\)/);
    const [none] = await query<{ s: string | null }>(migratorUrl, `SELECT to_regnamespace('${probe}')::text AS s`);
    assert.equal(none?.s, null, '9998 de uygulanmadı');
    assert.equal((await probing.status()).find((m) => m.version === '9998')?.applied, false);

    // Uyumlu dosya yetkilerle birlikte uygulanır ve geri alınır.
    await rm(join(dir, '9999_probe_concurrently.sql'));
    assert.deepEqual(await probing.up(), ['9998_probe']);
    try {
      // Yeni enum değeri commit edilmeden kullanılamaz (55P04): ADD VALUE ve kullanımı aynı dağıtımda olamaz.
      const c = new pg.Client({ connectionString: migratorUrl });
      await c.connect();
      try {
        await c.query('BEGIN');
        await c.query(`ALTER TYPE ${probe}.e ADD VALUE 'b'`);
        await assert.rejects(c.query(`SELECT 'b'::${probe}.e`), (err: { code?: string }) => err.code === '55P04');
        await c.query('ROLLBACK');
      } finally {
        await c.end();
      }
    } finally {
      await probing.down(1);
    }
    const [gone] = await query<{ s: string | null }>(migratorUrl, `SELECT to_regnamespace('${probe}')::text AS s`);
    assert.equal(gone?.s, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  assert.equal((await migrator.status()).every((m) => m.applied), true);
});

test('Rol talebi ve dört göz (0062; AZ-05, BUS-01, BUS-02, SES-02, SES-04, LOG-01): talep ikinci admin onayına kadar etkisiz; kendine talep yok; onaylayan isteyen ve hedeften farklı ve admin; hassas işlem yeniden doğrulama ister; sürüm ve süre denetlenir; alınan rolün oturumu iptal; admin rolündeki kişi doğrudan kapatılamaz; denetim kaydı aynı transaction da; talep değişmez ve silinmez; app_admin yalnız fonksiyonla yazar; geri alınabilir', async () => {
  const run = Date.now().toString(36);
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  const one = async <T extends pg.QueryResultRow>(sql: string): Promise<T> => (await c.query<T>(sql)).rows[0] as T;
  // SQLSTATE ve mesaj birlikte: uygulama problemi mesajdan seçer.
  const fail = async (sql: string): Promise<string> => {
    await c.query('SAVEPOINT s');
    try {
      await c.query(sql);
      await c.query('RELEASE SAVEPOINT s');
      return 'ok';
    } catch (err) {
      await c.query('ROLLBACK TO SAVEPOINT s');
      const e = err as { code?: string; message?: string };
      return `${e.code ?? 'err'}:${e.message ?? ''}`;
    }
  };
  const admin = async (label: string) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
         VALUES ('https://idp.example.test', 'a62-${label}-${run}', 'a62.${label}.${run}@example.test', '${label}') RETURNING id`,
      )
    ).id;
  let tokenByte = 16;
  const session = async (userId: string, reauth: boolean) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at, last_reauth_at)
         VALUES (decode(repeat('${(tokenByte++).toString(16)}', 32), 'hex'), '${userId}', '{pwd,mfa}', NULL, now(), now() + interval '30 minutes',
                 now() + interval '8 hours', ${reauth ? 'now()' : 'NULL'}) RETURNING id`,
      )
    ).id;
  const request = (s: string, target: string, role: string, action: string) =>
    `SELECT identity.admin_role_request('${s}', '${target}', '${role}', '${action}', 'Pilot bölge ekibine katıldı.', 'req-62', '203.0.113.7') AS id`;
  const decide = (s: string, id: string, approve: boolean, version = 1) =>
    `SELECT identity.admin_role_decide('${s}', '${id}', ${approve}, ${version}, 'Uygun.', 'req-62', '203.0.113.8')`;
  const roles = async (id: string) => (await one<{ r: string[] }>(`SELECT identity.admin_active_roles('${id}') AS r`)).r;
  try {
    await c.query('BEGIN');
    await c.query(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE role = 'admin' AND revoked_at IS NULL`);
    const deniz = await admin('deniz');
    const ada = await admin('ada');
    const kerem = await admin('kerem');
    const mert = await admin('mert');
    // İlk kurulum iki admine kadar (dört göz için).
    await c.query(`SELECT identity.admin_bootstrap_grant('${deniz}'), identity.admin_bootstrap_grant('${ada}')`);
    const sDeniz = await session(deniz, true);
    const sAda = await session(ada, true);
    const sAdaStale = await session(ada, false);
    let sKerem = await session(kerem, true);

    // 1. Kendine talep yok; rolsüz kişi talep açamaz; hedef bulunmazsa P0002.
    assert.match(await fail(request(sDeniz, deniz, 'support', 'grant')), /^42501:self-role-change-forbidden/);
    assert.match(await fail(request(sKerem, mert, 'support', 'grant')), /^42501:not-admin/);
    assert.match(await fail(request(sDeniz, '00000000-0000-7000-8000-000000000000', 'support', 'grant')), /^P0002/);
    // Hassas işlem: son 5 dakikada yeniden doğrulama yoksa talep açılmaz.
    assert.match(await fail(request(sAdaStale, mert, 'support', 'grant')), /^42501:reauth-required/);

    // 2. Talep açılır ama etkisizdir; aynı kişi ve rol için ikinci bekleyen talep yok.
    const grantKerem = (await one<{ id: string }>(request(sDeniz, kerem, 'admin', 'grant'))).id;
    assert.deepEqual(await roles(kerem), []);
    assert.match(await fail(request(sAda, kerem, 'admin', 'grant')), /^55000:invalid-state:request_pending/);

    // 3. Dört göz: isteyen ve hedef onaylayamaz; rolsüz kişi onaylayamaz; sürüm eşleşmeli; başka admin onaylar.
    assert.match(await fail(decide(sDeniz, grantKerem, true)), /^42501:four-eyes-violation/);
    assert.match(await fail(decide(sKerem, grantKerem, true)), /^42501:not-admin/);
    assert.match(await fail(decide(sAda, grantKerem, true, 9)), /^55000:version-conflict/);
    assert.match(await fail(decide(sAdaStale, grantKerem, true)), /^42501:reauth-required/);
    const keremVersion = (await one<{ v: number }>(`SELECT version AS v FROM identity.admin_user WHERE id = '${kerem}'`)).v;
    assert.equal(await fail(decide(sAda, grantKerem, true)), 'ok');
    assert.deepEqual(await roles(kerem), ['admin']);
    assert.deepEqual(
      await one(`SELECT status, decided_by_admin_id = '${ada}' AS by_ada, version FROM identity.admin_role_change_request WHERE id = '${grantKerem}'`),
      { status: 'approved', by_ada: true, version: 2 },
    );
    assert.equal((await one<{ v: number }>(`SELECT version AS v FROM identity.admin_user WHERE id = '${kerem}'`)).v, keremVersion + 1);
    assert.equal(
      (await one<{ v: string | null }>(`SELECT granted_via_request_id::text AS v FROM identity.admin_role_assignment WHERE admin_user_id = '${kerem}' AND revoked_at IS NULL`)).v,
      grantKerem,
    );
    // Rol verilince eski oturum kapanır, yeni yetkiyi yalnız yeni giriş taşır (SES-02; 0073).
    assert.match(await fail(decide(sKerem, grantKerem, false, 2)), /^42501:not-admin/);
    assert.deepEqual(await one(`SELECT revoke_reason FROM identity.admin_session WHERE id = '${sKerem}'`), { revoke_reason: 'role_changed' });
    sKerem = await session(kerem, true);
    // Karar bir kez verilir.
    assert.match(await fail(decide(sKerem, grantKerem, false, 2)), /^55000:invalid-state:request_approved/);
    // Sahip olunan rol yeniden verilemez, olmayan alınamaz.
    assert.match(await fail(request(sDeniz, kerem, 'admin', 'grant')), /^55000:invalid-state:role_already_held/);
    assert.match(await fail(request(sDeniz, mert, 'support', 'revoke')), /^55000:invalid-state:role_not_held/);

    // 4. Ret yeniden doğrulama istemez; reddedilen talep rol vermez.
    const grantMertSupport = (await one<{ id: string }>(request(sDeniz, mert, 'support', 'grant'))).id;
    assert.equal(await fail(decide(sAdaStale, grantMertSupport, false)), 'ok');
    assert.deepEqual(await roles(mert), []);
    assert.equal((await one<{ s: string }>(`SELECT status AS s FROM identity.admin_role_change_request WHERE id = '${grantMertSupport}'`)).s, 'rejected');

    // 5. Rol alma da dört göz ister; onayla alınan rolün oturumları aynı transaction'da iptal (SES-04).
    const grantMert = (await one<{ id: string }>(request(sDeniz, mert, 'ops_editor', 'grant'))).id;
    await c.query(decide(sKerem, grantMert, true));
    const sMert = await session(mert, true);
    const revokeMert = (await one<{ id: string }>(request(sAda, mert, 'ops_editor', 'revoke'))).id;
    assert.deepEqual(await roles(mert), ['ops_editor']);
    assert.match(await fail(decide(sAda, revokeMert, true)), /^42501:four-eyes-violation/);
    await c.query(decide(sDeniz, revokeMert, true));
    assert.deepEqual(await roles(mert), []);
    assert.deepEqual(
      await one(`SELECT revoked_at IS NOT NULL AS revoked, revoke_reason AS reason FROM identity.admin_session WHERE id = '${sMert}'`),
      { revoked: true, reason: 'role_changed' },
    );

    // 6. Süresi geçen talep onaylanamaz ve ilk dokunuşta `expired` olur.
    const old = (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_role_change_request (target_admin_id, role, action, reason, requested_by_admin_id, created_at, expires_at)
         VALUES ('${mert}', 'moderator', 'grant', 'Eski bir talep, süresi geçti.', '${deniz}', now() - interval '73 hours', now() - interval '1 hour') RETURNING id`,
      )
    ).id;
    assert.match(await fail(decide(sAda, old, true)), /^55000:invalid-state:request_expired/);
    assert.equal((await one<{ n: number }>('SELECT identity.admin_role_requests_expire() AS n')).n >= 1, true);
    assert.equal((await one<{ s: string }>(`SELECT status AS s FROM identity.admin_role_change_request WHERE id = '${old}'`)).s, 'expired');

    // 7. Devre dışı bırakma: kendine yok; admin rolündeki kişi önce rol talebiyle düşürülür; sürüm eşleşmeli;
    //    oturumlar hemen iptal.
    const mertVersion = (await one<{ v: number }>(`SELECT version AS v FROM identity.admin_user WHERE id = '${mert}'`)).v;
    const sMert2 = await session(mert, false);
    assert.match(await fail(`SELECT identity.admin_deactivate('${sDeniz}', '${deniz}', 1, 'Kendi hesabını kapatma denemesi.', 'r', NULL)`), /^42501:self-role-change-forbidden/);
    assert.match(await fail(`SELECT identity.admin_deactivate('${sDeniz}', '${kerem}', ${keremVersion + 1}, 'Admin doğrudan kapatılamaz.', 'r', NULL)`), /^55000:invalid-state:target_is_admin/);
    assert.match(await fail(`SELECT identity.admin_deactivate('${sDeniz}', '${mert}', ${mertVersion + 5}, 'Eski sürümle kapatma denemesi.', 'r', NULL)`), /^55000:version-conflict/);
    assert.match(await fail(`SELECT identity.admin_deactivate('${sAdaStale}', '${mert}', ${mertVersion}, 'Yeniden doğrulamasız deneme.', 'r', NULL)`), /^42501:reauth-required/);
    assert.equal(await fail(`SELECT identity.admin_deactivate('${sDeniz}', '${mert}', ${mertVersion}, 'Ekipten ayrıldı, erişim kapandı.', 'req-62', '203.0.113.9')`), 'ok');
    assert.deepEqual(
      await one(`SELECT u.status, s.revoke_reason AS reason FROM identity.admin_user u JOIN identity.admin_session s ON s.admin_user_id = u.id WHERE s.id = '${sMert2}'`),
      { status: 'disabled', reason: 'disabled' },
    );
    assert.match(await fail(request(sDeniz, mert, 'support', 'grant')), /^55000:invalid-state:target_disabled/);

    // 8. Denetim kaydı: her yazma aktör, rol, istek kimliği ve IP ile; e-posta yok.
    const audit = await c.query<{ action: string; actor: boolean; roles: string[]; request_id: string; ip: string; email: boolean }>(
      `SELECT action, actor_id IN ('${deniz}', '${ada}', '${kerem}') AS actor, actor_roles AS roles, request_id, host(peer_ip) AS ip,
              (coalesce(before::text, '') || coalesce(after::text, '') || coalesce(reason, '')) LIKE '%@%' AS email
         FROM platform.audit_log
        WHERE object_id IN ('${grantKerem}', '${kerem}', '${grantMertSupport}', '${mert}', '${grantMert}', '${revokeMert}')
          AND action LIKE 'admin.%' ORDER BY occurred_at, id`,
    );
    assert.deepEqual(
      audit.rows.map((r) => r.action),
      ['admin.role.requested', 'admin.role.granted', 'admin.role.requested', 'admin.role.rejected', 'admin.role.requested',
        'admin.role.granted', 'admin.role.requested', 'admin.role.revoked', 'admin.user.deactivated'],
    );
    assert.equal(audit.rows.every((r) => r.actor && r.roles.includes('admin') && r.request_id === 'req-62' && r.ip.startsWith('203.0.113.') && !r.email), true);

    // 9. Talep değişmez ve silinmez; tablo kısıtları fonksiyonu atlayan yazmayı da durdurur.
    assert.match(await fail(`UPDATE identity.admin_role_change_request SET reason = 'Değiştirilmiş gerekçe metni.' WHERE id = '${grantMertSupport}'`), /^55000/);
    assert.match(await fail(`DELETE FROM identity.admin_role_change_request WHERE id = '${grantKerem}'`), /^55000/);
    // Boşaltma: atamaların yabancı anahtarı düz TRUNCATE'i durdurur (0A000); CASCADE'i tetikleyiciler durdurur.
    assert.match(await fail('TRUNCATE identity.admin_role_change_request'), /^0A000/);
    assert.match(await fail('TRUNCATE identity.admin_role_change_request CASCADE'), /^55000/);
    assert.match(
      await fail(`INSERT INTO identity.admin_role_change_request (target_admin_id, role, action, reason, requested_by_admin_id, expires_at)
                  VALUES ('${ada}', 'support', 'grant', 'Kendine rol verme denemesi.', '${ada}', now() + interval '72 hours')`),
      /^23514/,
    );
    const pending = (await one<{ id: string }>(request(sDeniz, ada, 'support', 'grant'))).id;
    assert.match(
      await fail(`UPDATE identity.admin_role_change_request SET status = 'approved', decided_by_admin_id = '${deniz}', decided_at = now(), version = 2 WHERE id = '${pending}'`),
      /^23514/,
    );
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }

  // 10. Yetkiler: app_admin talep ve atamaya doğrudan yazamaz, iç fonksiyonları çağıramaz; denetim kaydını okur, değiştiremez.
  //     app_api ve worker hiçbirine erişemez.
  const [priv] = await query<Record<string, boolean>>(
    migratorUrl,
    `SELECT has_table_privilege('app_admin', 'identity.admin_role_change_request', 'SELECT') AS admin_read,
            has_table_privilege('app_admin', 'identity.admin_role_change_request', 'INSERT') AS admin_insert,
            has_table_privilege('app_admin', 'identity.admin_role_change_request', 'UPDATE') AS admin_update,
            has_function_privilege('app_admin', 'identity.admin_role_request(uuid,uuid,text,text,text,text,inet)', 'EXECUTE') AS admin_request,
            has_function_privilege('app_admin', 'identity.admin_role_decide(uuid,uuid,boolean,integer,text,text,inet)', 'EXECUTE') AS admin_decide,
            has_function_privilege('app_admin', 'identity.admin_deactivate(uuid,uuid,integer,text,text,inet)', 'EXECUTE') AS admin_deactivate,
            has_function_privilege('app_admin', 'identity.admin_actor_from_session(uuid,boolean)', 'EXECUTE') AS admin_actor,
            has_function_privilege('app_admin', 'identity.admin_audit(uuid,text,text,uuid,text,text,jsonb,jsonb,text,inet)', 'EXECUTE') AS admin_audit,
            has_function_privilege('app_admin', 'identity.admin_role_requests_expire()', 'EXECUTE') AS admin_expire,
            has_table_privilege('app_admin', 'platform.audit_log', 'SELECT') AS admin_audit_read,
            has_table_privilege('app_admin', 'platform.audit_log', 'UPDATE') AS admin_audit_update,
            has_table_privilege('app_api', 'identity.admin_role_change_request', 'SELECT') AS api_read,
            has_function_privilege('app_api', 'identity.admin_role_request(uuid,uuid,text,text,text,text,inet)', 'EXECUTE') AS api_request,
            has_function_privilege('app_worker', 'identity.admin_role_decide(uuid,uuid,boolean,integer,text,text,inet)', 'EXECUTE') AS worker_decide,
            has_function_privilege('public', 'identity.admin_deactivate(uuid,uuid,integer,text,text,inet)', 'EXECUTE') AS public_deactivate`,
  );
  assert.deepEqual(priv, {
    admin_read: true,
    admin_insert: false,
    admin_update: false,
    admin_request: true,
    admin_decide: true,
    admin_deactivate: true,
    admin_actor: false,
    admin_audit: false,
    admin_expire: false,
    admin_audit_read: true,
    admin_audit_update: false,
    api_read: false,
    api_request: false,
    worker_decide: false,
    public_deactivate: false,
  });

  // 11. Geri alma: talep tablosu, fonksiyonlar ve sürüm sütunu gider; ilk kurulum 0060 kuralına döner; yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 62).length);
  const [back] = await query<{ req: string | null; version: boolean; bootstrap: string }>(
    migratorUrl,
    `SELECT to_regclass('identity.admin_role_change_request')::text AS req,
            EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'identity' AND table_name = 'admin_user' AND column_name = 'version') AS version,
            pg_get_functiondef('identity.admin_bootstrap_grant(uuid)'::regprocedure) AS bootstrap`,
  );
  assert.equal(back?.req, null);
  assert.equal(back?.version, false);
  assert.match(back?.bootstrap ?? '', /an active admin already exists/);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
});

test('Eşzamanlı karşılıklı rol alma (0062; BUS-02, AZ-05): iki admin aynı anda birbirinin admin rolünü onaylarsa ikinci onay kilitten sonra onaylayanın rolünü yeniden denetler ve düşer; en az bir admin kalır', async () => {
  const run = Date.now().toString(36);
  const one = async <T extends pg.QueryResultRow>(sql: string): Promise<T> => (await query<T>(migratorUrl, sql))[0] as T;
  const admin = async (label: string) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
         VALUES ('https://idp.example.test', 'r62-${label}-${run}', 'r62.${label}.${run}@example.test', '${label}') RETURNING id`,
      )
    ).id;
  // Kalıcı satır: önceki koşularla çakışmasın diye rastgele 32 baytlık özet.
  const session = async (userId: string) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at, last_reauth_at)
         VALUES (decode(md5(random()::text) || md5(random()::text), 'hex'), '${userId}', '{pwd,mfa}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours', now()) RETURNING id`,
      )
    ).id;
  const ada = await admin('ada');
  const kerem = await admin('kerem');
  const can = await admin('can');
  for (const id of [ada, kerem, can]) {
    await query(migratorUrl, `INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${id}', 'admin', 'bootstrap')`);
  }
  const sAda = await session(ada);
  const sKerem = await session(kerem);
  const sCan = await session(can);
  const revoke = async (target: string) =>
    (await one<{ id: string }>(`SELECT identity.admin_role_request('${sCan}', '${target}', 'admin', 'revoke', 'Karşılıklı alma yarış denemesi.', 'r62', NULL) AS id`)).id;
  const reqAda = await revoke(ada);
  const reqKerem = await revoke(kerem);

  const c1 = new pg.Client({ connectionString: migratorUrl });
  const c2 = new pg.Client({ connectionString: migratorUrl });
  await c1.connect();
  await c2.connect();
  try {
    // Kerem, Ada'nın admin rolünü alır ve kilidi tutar; Ada aynı anda Kerem'inkini onaylamaya çalışır.
    await c1.query('BEGIN');
    await c1.query(`SELECT identity.admin_role_decide('${sKerem}', '${reqAda}', true, 1, NULL, 'r62', NULL)`);
    const second = c2
      .query(`SELECT identity.admin_role_decide('${sAda}', '${reqKerem}', true, 1, NULL, 'r62', NULL)`)
      .then(() => 'ok', (err: { code?: string; message?: string }) => `${err.code}:${err.message}`);
    await new Promise((r) => setTimeout(r, 150));
    await c1.query('COMMIT');
    assert.equal(await second, '42501:not-admin');
    const left = await query<{ id: string }>(
      migratorUrl,
      `SELECT admin_user_id AS id FROM identity.admin_role_assignment WHERE admin_user_id IN ('${ada}', '${kerem}') AND role = 'admin' AND revoked_at IS NULL`,
    );
    assert.deepEqual(left.map((r) => r.id), [kerem]);
    assert.equal((await one<{ s: string }>(`SELECT status AS s FROM identity.admin_role_change_request WHERE id = '${reqKerem}'`)).s, 'pending');
  } finally {
    await c1.end();
    await c2.end();
    // Kalıcı satırlar silinemez: test kimlikleri rolsüz ve devre dışı bırakılır (diğer testler etkin admin saymaz).
    await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id IN ('${ada}', '${kerem}', '${can}') AND revoked_at IS NULL`);
    await query(migratorUrl, `UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'test' WHERE id IN ('${ada}', '${kerem}', '${can}')`);
  }
});

test('İş izleme (0063; ADM-10, A-14; AZ-05, SES-02, BUS-01, BUS-02, LOG-01, LOG-02, DAT-01): iş sonucu ve anlık görüntü yalnız worker fonksiyonuyla, saat farkına dayanıklı; komut yalnız admin oturumu ve yeniden doğrulamayla, denetim kaydı aynı transaction da; aynı kuyruk ve tür için tek açık komut; tek iş yeniden denemesi yalnız ölü iş için; worker komutu tek kopyada alır; komut silinmez ve geri gitmez; süresi geçen komut kapanır; iş geçmişi 30 gün; geri alınabilir', async () => {
  const run = Date.now().toString(36);
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  const one = async <T extends pg.QueryResultRow>(sql: string): Promise<T> => (await c.query<T>(sql)).rows[0] as T;
  const fail = async (sql: string): Promise<string> => {
    await c.query('SAVEPOINT s');
    try {
      await c.query(sql);
      await c.query('RELEASE SAVEPOINT s');
      return 'ok';
    } catch (err) {
      await c.query('ROLLBACK TO SAVEPOINT s');
      const e = err as { code?: string; message?: string };
      return `${e.code ?? 'err'}:${e.message ?? ''}`;
    }
  };
  const admin = async (label: string) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
         VALUES ('https://idp.example.test', 'j63-${label}-${run}', 'j63.${label}.${run}@example.test', '${label}') RETURNING id`,
      )
    ).id;
  let tokenByte = 64;
  const session = async (userId: string, reauth: boolean) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at, last_reauth_at)
         VALUES (decode(repeat('${(tokenByte++).toString(16)}', 32), 'hex'), '${userId}', '{pwd,mfa}', NULL, now(), now() + interval '30 minutes',
                 now() + interval '8 hours', ${reauth ? 'now()' : 'NULL'}) RETURNING id`,
      )
    ).id;
  const queues = (paused: boolean) =>
    JSON.stringify([
      { queue: 'email-sweep', waiting: 2, active: 1, delayed: 0, failed: 3, paused, schedulers: 1, nextRunAt: Date.now() + 60_000, hasConsumer: true },
      { queue: 'email-send', waiting: 0, active: 0, delayed: 4, failed: 1, paused: false, schedulers: 0, nextRunAt: null, hasConsumer: true },
    ]);
  const instance = randomUUID();
  const command = (s: string, queue: string, kind: string, jobRun: string | null) =>
    `SELECT platform.admin_job_command('${s}', '${queue}', '${kind}', ${jobRun === null ? 'NULL' : `'${jobRun}'`},
            'Kuyruk bakımı için duraklatma.', 'req-63', '203.0.113.9') AS id`;
  try {
    await c.query('BEGIN');
    await c.query(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE role = 'admin' AND revoked_at IS NULL`);
    // Başka testlerin açık bıraktığı komutlar bu transaction'da kapatılır (geri alınır): sıra ve tekillik yalnız bu testin.
    await c.query(`UPDATE platform.job_command SET status = 'expired', finished_at = now(), result_code = 'test_reset' WHERE status = 'pending'`);
    await c.query(`UPDATE platform.job_command SET status = 'failed', finished_at = now(), result_code = 'test_reset' WHERE status = 'running'`);
    const deniz = await admin('deniz');
    const ece = await admin('ece');
    await c.query(`SELECT identity.admin_bootstrap_grant('${deniz}')`);
    await c.query(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${ece}', 'support', 'bootstrap')`);
    const sDeniz = await session(deniz, true);
    const sDenizStale = await session(deniz, false);
    const sEce = await session(ece, true);

    // 1. İş sonucu: başlangıç veritabanı saatinden; sonuç ve hata kodu tutarlı; biçimsiz kuyruk ve iş kimliği reddedilir.
    await c.query(`SELECT platform.record_job_run('email-sweep', 'repeat:email-sweep:1', 'schedule', 1, 'ok', NULL, 1500)`);
    await c.query(`SELECT platform.record_job_run('email-send', 'e63-${run}', 'event', 3, 'dead', 'smtp_timeout', 250)`);
    await c.query(`SELECT platform.record_job_run('email-send', 'r63-${run}', 'event', 1, 'retry', 'smtp_timeout', 250)`);
    const okRun = await one<{ id: string; ms: number }>(
      `SELECT id, round(extract(epoch FROM finished_at - started_at) * 1000)::int AS ms FROM platform.job_run
        WHERE job_id = 'repeat:email-sweep:1' ORDER BY finished_at DESC LIMIT 1`,
    );
    assert.equal(okRun.ms, 1500);
    const deadRun = (await one<{ id: string }>(`SELECT id FROM platform.job_run WHERE job_id = 'e63-${run}'`)).id;
    const retryRun = (await one<{ id: string }>(`SELECT id FROM platform.job_run WHERE job_id = 'r63-${run}'`)).id;
    assert.match(await fail(`SELECT platform.record_job_run('email-send', 'x', 'event', 1, 'ok', 'kod', 1)`), /^23514/);
    assert.match(await fail(`SELECT platform.record_job_run('email-send', 'x', 'event', 1, 'dead', NULL, 1)`), /^23514/);
    assert.match(await fail(`SELECT platform.record_job_run('Email Send', 'x', 'event', 1, 'ok', NULL, 1)`), /^23514/);
    assert.match(await fail(`SELECT platform.record_job_run('email-send', 'a b', 'event', 1, 'ok', NULL, 1)`), /^23514/);
    assert.match(await fail(`SELECT platform.record_job_run('email-send', 'x', 'event', 1, 'ok', NULL, -1)`), /^22023/);

    // 2. Anlık görüntü: kuyruklar yazılır, listede olmayan silinir; worker nabzı aynı çağrıda; dizi olmayan girdi reddedilir.
    await c.query(`INSERT INTO platform.queue_state (queue, waiting, active, delayed, failed, paused, schedulers, has_consumer)
                   VALUES ('eski-kuyruk', 0, 0, 0, 0, false, 0, false)`);
    await c.query(`SELECT platform.record_job_snapshot('${instance}', 30, true, '${queues(false)}'::jsonb)`);
    const states = await c.query<{ queue: string; failed: number; next: boolean }>(
      `SELECT queue, failed, next_run_at > now() AS next FROM platform.queue_state ORDER BY queue`,
    );
    assert.deepEqual(states.rows, [
      { queue: 'email-send', failed: 1, next: null },
      { queue: 'email-sweep', failed: 3, next: true },
    ]);
    const beat = await one<{ service: string; ready: boolean; up: boolean }>(
      `SELECT service, ready, started_at < last_seen_at AS up FROM platform.service_heartbeat WHERE instance_id = '${instance}'`,
    );
    assert.deepEqual(beat, { service: 'worker', ready: true, up: true });
    assert.match(await fail(`SELECT platform.record_job_snapshot('${instance}', 30, true, '{"queue":"x"}'::jsonb)`), /^22023/);
    // api nabzı yalnız `api` adına; aynı kopya kimliği başka servise geçemez.
    const apiInstance = randomUUID();
    await c.query(`SELECT platform.record_api_heartbeat('${apiInstance}', 5, false)`);
    await c.query(`SELECT platform.record_job_snapshot('${apiInstance}', 5, true, '${queues(false)}'::jsonb)`);
    assert.deepEqual(await one(`SELECT service, ready FROM platform.service_heartbeat WHERE instance_id = '${apiInstance}'`), { service: 'api', ready: false });
    // Bir günden eski kopya bir sonraki nabızda silinir.
    const gone = randomUUID();
    await c.query(`INSERT INTO platform.service_heartbeat (instance_id, service, started_at, last_seen_at, ready)
                   VALUES ('${gone}', 'worker', now() - interval '3 days', now() - interval '2 days', true)`);
    await c.query(`SELECT platform.record_api_heartbeat('${apiInstance}', 6, true)`);
    assert.equal((await c.query(`SELECT 1 FROM platform.service_heartbeat WHERE instance_id = '${gone}'`)).rowCount, 0);

    // 3. Komut: yalnız admin, yeniden doğrulamayla; kuyruk worker listesinde olmalı; tek iş yalnız ölü iş için.
    assert.equal(await fail(command(sEce, 'email-sweep', 'pause', null)), '42501:not-admin');
    assert.equal(await fail(command(sDenizStale, 'email-sweep', 'pause', null)), '42501:reauth-required');
    assert.match(await fail(command(sDeniz, 'eski-kuyruk', 'pause', null)), /^P0002/);
    assert.match(await fail(command(sDeniz, 'email-sweep', 'sil', null)), /^22023/);
    assert.match(await fail(command(sDeniz, 'email-sweep', 'pause', deadRun)), /^22023/);
    assert.match(await fail(command(sDeniz, 'email-send', 'retry_job', null)), /^22023/);
    assert.equal(await fail(command(sDeniz, 'email-send', 'retry_job', retryRun)), '55000:invalid-state:run_not_dead');
    assert.match(await fail(command(sDeniz, 'email-sweep', 'retry_job', deadRun)), /^P0002/);
    const pause = (await one<{ id: string }>(command(sDeniz, 'email-sweep', 'pause', null))).id;
    assert.equal(await fail(command(sDeniz, 'email-sweep', 'pause', null)), '55000:invalid-state:command_pending');
    const retry = (await one<{ id: string }>(command(sDeniz, 'email-send', 'retry_job', deadRun))).id;
    assert.deepEqual(await one(`SELECT job_id, job_run_id, status, requested_by_admin_id = '${deniz}' AS mine FROM platform.job_command WHERE id = '${retry}'`), {
      job_id: `e63-${run}`,
      job_run_id: deadRun,
      status: 'pending',
      mine: true,
    });
    const audit = await c.query<{ action: string; actor: boolean; request_id: string; after: { queue: string; kind: string } }>(
      `SELECT action, actor_id = '${deniz}' AS actor, request_id, after FROM platform.audit_log
        WHERE object_type = 'job_command' AND object_id IN ('${pause}', '${retry}') ORDER BY occurred_at, id`,
    );
    assert.deepEqual(audit.rows.map((r) => [r.action, r.actor, r.request_id, r.after.queue, r.after.kind]), [
      ['admin.job.pause', true, 'req-63', 'email-sweep', 'pause'],
      ['admin.job.retry_job', true, 'req-63', 'email-send', 'retry_job'],
    ]);
    // Tek iş yeniden denemesi 7 günden eski ölü iş için açılmaz.
    const oldDead = (
      await one<{ id: string }>(
        `INSERT INTO platform.job_run (queue, job_id, trigger, attempt, outcome, error_code, started_at, finished_at, duration_ms)
         VALUES ('email-send', 'o63-${run}', 'event', 3, 'dead', 'smtp_timeout', now() - interval '8 days', now() - interval '8 days', 0) RETURNING id`,
      )
    ).id;
    assert.equal(await fail(command(sDeniz, 'email-send', 'retry_job', oldDead)), '55000:invalid-state:run_too_old');

    // 4. Worker komutu en eskiden alır; aynı komut ikinci kez alınmaz; sonuç bir kez yazılır.
    const first = await one<{ id: string; queue: string; kind: string; job_id: string | null }>('SELECT * FROM platform.claim_job_command()');
    assert.deepEqual(first, { id: pause, queue: 'email-sweep', kind: 'pause', job_id: null });
    const second = await one<{ id: string; job_id: string | null }>('SELECT * FROM platform.claim_job_command()');
    assert.deepEqual([second.id, second.job_id], [retry, `e63-${run}`]);
    assert.equal((await c.query('SELECT * FROM platform.claim_job_command()')).rowCount, 0);
    await c.query(`SELECT platform.finish_job_command('${pause}', true, 'paused', NULL)`);
    assert.equal(await fail(`SELECT platform.finish_job_command('${pause}', true, 'paused', NULL)`), '55000:job command is not running');
    await c.query(`SELECT platform.finish_job_command('${retry}', false, 'job_not_failed', 0)`);
    assert.deepEqual(await one(`SELECT status, result_code, affected FROM platform.job_command WHERE id = '${retry}'`), {
      status: 'failed',
      result_code: 'job_not_failed',
      affected: 0,
    });
    // Komut bittiyse aynı tür yeniden açılabilir.
    const again = (await one<{ id: string }>(command(sDeniz, 'email-sweep', 'pause', null))).id;

    // 5. Komut silinmez, içeriği değişmez, durumu geri gitmez; kısıtlar fonksiyonu atlayan yazmayı da durdurur.
    assert.match(await fail(`UPDATE platform.job_command SET reason = 'Başka bir gerekçe metni.' WHERE id = '${pause}'`), /^55000/);
    assert.match(await fail(`UPDATE platform.job_command SET status = 'pending', claimed_at = NULL, finished_at = NULL, result_code = NULL WHERE id = '${pause}'`), /^55000/);
    assert.match(await fail(`DELETE FROM platform.job_command WHERE id = '${pause}'`), /^55000/);
    assert.match(await fail('TRUNCATE platform.job_command'), /^55000/);
    assert.match(await fail(`UPDATE platform.job_command SET status = 'done' WHERE id = '${again}'`), /^55000/);
    assert.match(
      await fail(`INSERT INTO platform.job_command (queue, kind, reason, requested_by_admin_id) VALUES ('email-sweep', 'pause', 'kısa', '${deniz}')`),
      /^23514/,
    );

    // 6. Süre: 10 dakikada alınmayan komut `expired`, 5 dakikadır süren `failed` (worker_lost).
    const stale = (
      await one<{ id: string }>(
        `INSERT INTO platform.job_command (queue, kind, reason, requested_by_admin_id, created_at)
         VALUES ('email-send', 'retry_failed', 'Eski bekleyen komut denemesi.', '${deniz}', now() - interval '11 minutes') RETURNING id`,
      )
    ).id;
    const stuck = (
      await one<{ id: string }>(
        `INSERT INTO platform.job_command (queue, kind, reason, requested_by_admin_id, status, created_at, claimed_at)
         VALUES ('email-send', 'run_now', 'Takılan komut denemesi.', '${deniz}', 'running', now() - interval '7 minutes', now() - interval '6 minutes') RETURNING id`,
      )
    ).id;
    assert.equal((await one<{ n: number }>('SELECT platform.job_commands_expire() AS n')).n, 2);
    assert.equal((await one<{ s: string }>(`SELECT status AS s FROM platform.job_command WHERE id = '${again}'`)).s, 'pending');
    const closed = await c.query<{ id: string; status: string; result_code: string }>(
      `SELECT id, status, result_code FROM platform.job_command WHERE id IN ('${stale}', '${stuck}') ORDER BY created_at`,
    );
    assert.deepEqual(closed.rows, [
      { id: stale, status: 'expired', result_code: 'not_claimed' },
      { id: stuck, status: 'failed', result_code: 'worker_lost' },
    ]);

    // 7. Saklama: iş geçmişi 30 gün; grup sınırı; adım listesinde.
    const ancient = (
      await one<{ id: string }>(
        `INSERT INTO platform.job_run (queue, job_id, trigger, attempt, outcome, started_at, finished_at, duration_ms)
         VALUES ('email-sweep', 'a63-${run}', 'schedule', 1, 'ok', now() - interval '31 days', now() - interval '31 days', 0) RETURNING id`,
      )
    ).id;
    assert.ok((await one<{ steps: string[] }>('SELECT platform.retention_steps() AS steps')).steps.includes('job_run'));
    assert.match(await fail(`SELECT platform.retention_step('job_run', 0)`), /^22023/);
    assert.ok((await one<{ n: number }>(`SELECT platform.retention_step('job_run', 5000) AS n`)).n >= 1);
    assert.equal((await c.query(`SELECT 1 FROM platform.job_run WHERE id IN ('${ancient}')`)).rowCount, 0);
    assert.equal((await c.query(`SELECT 1 FROM platform.job_run WHERE id IN ('${deadRun}', '${oldDead}')`)).rowCount, 2);
    // Öteki adımlar 0060 fonksiyonuna gider.
    assert.equal((await c.query(`SELECT platform.retention_step('admin_session', 10) AS n`)).rowCount, 1);
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }

  // 8. Yetkiler: panel tabloları okur, yazamaz; komut yalnız fonksiyonla. worker yalnız kendi fonksiyonlarını çağırır,
  //    tabloları okuyamaz ve komut açamaz; api yalnız nabız yazar.
  const [priv] = await query<Record<string, boolean>>(
    migratorUrl,
    `SELECT has_table_privilege('app_admin', 'platform.job_run', 'SELECT') AS admin_runs,
            has_table_privilege('app_admin', 'platform.job_run', 'INSERT') AS admin_runs_insert,
            has_table_privilege('app_admin', 'platform.job_command', 'SELECT') AS admin_commands,
            has_table_privilege('app_admin', 'platform.job_command', 'INSERT') AS admin_commands_insert,
            has_table_privilege('app_admin', 'platform.job_command', 'UPDATE') AS admin_commands_update,
            has_table_privilege('app_admin', 'platform.queue_state', 'SELECT') AS admin_queues,
            has_table_privilege('app_admin', 'platform.service_heartbeat', 'SELECT') AS admin_beats,
            has_table_privilege('app_admin', 'platform.retention_run', 'SELECT') AS admin_retention,
            has_function_privilege('app_admin', 'platform.admin_job_command(uuid,text,text,uuid,text,text,inet)', 'EXECUTE') AS admin_command,
            has_function_privilege('app_admin', 'platform.claim_job_command()', 'EXECUTE') AS admin_claim,
            has_function_privilege('app_admin', 'platform.record_job_run(text,text,text,integer,text,text,integer)', 'EXECUTE') AS admin_record,
            has_function_privilege('app_worker', 'platform.admin_job_command(uuid,text,text,uuid,text,text,inet)', 'EXECUTE') AS worker_command,
            has_function_privilege('app_worker', 'platform.record_heartbeat_0063(text,uuid,integer,boolean)', 'EXECUTE') AS worker_heartbeat_inner,
            has_function_privilege('app_worker', 'platform.retention_step_0060(text,integer)', 'EXECUTE') AS worker_step_0060,
            has_table_privilege('app_worker', 'platform.job_command', 'SELECT') AS worker_commands,
            has_function_privilege('app_api', 'platform.record_job_run(text,text,text,integer,text,text,integer)', 'EXECUTE') AS api_record,
            has_function_privilege('app_api', 'platform.record_job_snapshot(uuid,integer,boolean,jsonb)', 'EXECUTE') AS api_snapshot,
            has_function_privilege('app_api', 'platform.record_api_heartbeat(uuid,integer,boolean)', 'EXECUTE') AS api_heartbeat,
            has_function_privilege('public', 'platform.job_commands_expire()', 'EXECUTE') AS public_expire`,
  );
  assert.deepEqual(priv, {
    admin_runs: true,
    admin_runs_insert: false,
    admin_commands: true,
    admin_commands_insert: false,
    admin_commands_update: false,
    admin_queues: true,
    admin_beats: true,
    admin_retention: true,
    admin_command: true,
    admin_claim: false,
    admin_record: false,
    worker_command: false,
    worker_heartbeat_inner: false,
    worker_step_0060: false,
    worker_commands: false,
    api_record: false,
    api_snapshot: false,
    api_heartbeat: true,
    public_expire: false,
  });

  // 9. Geri alma: tablolar ve fonksiyonlar gider, saklama adımı 0060'a döner ve worker onu çağırabilir; yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 63).length);
  const [back] = await query<{ runs: string | null; commands: string | null; n: number; worker: boolean }>(
    migratorUrl,
    `SELECT to_regclass('platform.job_run')::text AS runs, to_regclass('platform.job_command')::text AS commands,
            array_length(platform.retention_steps(), 1) AS n,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker`,
  );
  assert.deepEqual(back, { runs: null, commands: null, n: 21, worker: true });
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
});

test('Şifreli admin girişi (0064; AUT-01, AUT-02, AUT-04, PWD-04, SES-02, AZ-05, DAT-01): şifre ve doğrulayıcı yalnız yerel hesaba; yalnız Argon2id özeti; sır ve kimlik değişmez, kabul edilen adım yalnız ileri; bilet 10 dakika ve 5 yanlışta biter, süresi geçince tamamlanmaz; şifre değişimi ve doğrulayıcı silme oturumları ve biletleri kapatır; saklama 1 gün; panel rolü şifreyi ve sırrı değiştiremez; geri alınır', async () => {
  const run = Date.now().toString(36);
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  const one = async <T extends pg.QueryResultRow>(sql: string): Promise<T> => (await c.query<T>(sql)).rows[0] as T;
  const fail = async (sql: string): Promise<string> => {
    await c.query('SAVEPOINT s');
    try {
      await c.query(sql);
      await c.query('RELEASE SAVEPOINT s');
      return 'ok';
    } catch (err) {
      await c.query('ROLLBACK TO SAVEPOINT s');
      const e = err as { code?: string; message?: string; constraint?: string };
      return `${e.code ?? 'err'}:${e.constraint ?? e.message ?? ''}`;
    }
  };
  const LOCAL = 'urn:travel:admin-local';
  const user = async (label: string, issuer: string, email = `p64.${label}.${run}@example.test`) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
         VALUES ('${issuer}', 'p64-${label}-${run}', '${email}', '${label}') RETURNING id`,
      )
    ).id;
  // Kurgusal özet: biçim geçerli, hiçbir şifreye karşılık gelmez.
  const hash = (salt = 'A') => `$argon2id$v=19$m=19456,t=2,p=1$${salt.repeat(22)}$${'B'.repeat(43)}`;
  const sealed = (byte = '5a', bytes = 49) => `decode(repeat('${byte}', ${bytes}), 'hex')`;
  const credential = (userId: string, username: string, h = hash()) =>
    `INSERT INTO identity.admin_local_credential (admin_user_id, username, password_hash) VALUES ('${userId}', '${username}', '${h}')`;
  let tokenByte = 96;
  const session = async (userId: string) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
         VALUES (decode(repeat('${(tokenByte++).toString(16)}', 32), 'hex'), '${userId}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes',
                 now() + interval '8 hours') RETURNING id`,
      )
    ).id;
  let bindingByte = 16;
  const attempt = (userId: string, stage: 'totp' | 'enroll', extra: { cols?: string; vals?: string } = {}) =>
    `INSERT INTO identity.admin_password_attempt (id, admin_user_id, binding_hash, stage, pending_secret_enc, expires_at${extra.cols ?? ''})
     VALUES (uuidv7(), '${userId}', decode(repeat('${(bindingByte++).toString(16)}', 32), 'hex'), '${stage}',
             ${stage === 'enroll' ? sealed() : 'NULL'}, now() + interval '10 minutes'${extra.vals ?? ''}) RETURNING id`;
  try {
    await c.query('BEGIN');
    const selin = await user('selin', LOCAL);
    const deniz = await user('deniz', LOCAL);
    const sso = await user('sso', 'https://idp.example.test');

    // 1. Yerel hesapta e-posta tektir; SSO hesabı aynı e-postayı taşıyabilir (iki ayrı kimlik kaynağı).
    assert.match(await fail(`INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
                             VALUES ('${LOCAL}', 'p64-kopya-${run}', 'p64.selin.${run}@example.test', 'kopya')`), /^23505:admin_user_local_email_uq/);
    assert.equal(typeof (await user('sso-ayni', 'https://idp.example.test', `p64.selin.${run}@example.test`)), 'string');

    // 2. Şifre: yalnız yerel hesaba; kullanıcı adı küçük harf ve `@` içermez; yalnız Argon2id PHC metni.
    assert.match(await fail(credential(sso, `sso-${run}`)), /^55000:password credential requires a local admin account/);
    for (const bad of ['ab', 'Selin', 'selin@example.test', '-selin', 'selin ops', 'a'.repeat(33)]) {
      assert.match(await fail(credential(selin, bad)), /^23514:admin_local_credential_username_ck/, bad);
    }
    for (const bad of [
      'duz-metin-sifre',
      '$2b$12$abcdefghijklmnopqrstuuJ8k1c5q7m2u3v4w5x6y7z8A9B0C1D2E',
      '$argon2i$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
      `${hash()}x!`,
      `$argon2id$v=19$m=19456,t=2,p=1$${'A'.repeat(86)}$${'B'.repeat(86)}${'C'.repeat(40)}`,
    ]) {
      assert.match(await fail(credential(selin, `selin-${run}`, bad)), /^23514:admin_local_credential_hash_ck/, bad.slice(0, 20));
    }
    await c.query(credential(selin, `selin-${run}`));
    await c.query(credential(deniz, `deniz-${run}`));
    assert.match(await fail(credential(selin, `selin2-${run}`)), /^23505:admin_local_credential_pk/);
    const third = await user('ada', LOCAL);
    assert.match(await fail(credential(third, `selin-${run}`)), /^23505:admin_local_credential_username_uq/);
    // Kimlik değişmez; şifre zamanı geri gitmez ve ileri tarihe yazılamaz.
    assert.match(await fail(`UPDATE identity.admin_local_credential SET username = 'baska-${run}' WHERE admin_user_id = '${selin}'`), /^55000:admin credential identity is immutable/);
    assert.match(await fail(`UPDATE identity.admin_local_credential SET admin_user_id = '${third}' WHERE admin_user_id = '${selin}'`), /^55000:admin credential identity is immutable/);
    assert.match(await fail(`UPDATE identity.admin_local_credential SET password_changed_at = password_changed_at - interval '1 second' WHERE admin_user_id = '${selin}'`), /^(55000:password change time only moves forward|23514:admin_local_credential_changed_ck)/);
    assert.match(await fail(`UPDATE identity.admin_local_credential SET password_changed_at = now() + interval '1 hour' WHERE admin_user_id = '${selin}'`), /^55000:password change time only moves forward/);

    // 3. Doğrulayıcı: yalnız yerel hesaba; sır boyu sınırlı; sır değişmez; kabul edilen adım yalnız ileri (AUT-01).
    const totp = (userId: string, step: number, secret = sealed()) =>
      `INSERT INTO identity.admin_totp (admin_user_id, secret_enc, last_step) VALUES ('${userId}', ${secret}, ${step})`;
    assert.match(await fail(totp(sso, 100)), /^55000:totp requires a local admin account/);
    assert.match(await fail(totp(selin, 100, sealed('5a', 44))), /^23514:admin_totp_secret_ck/);
    assert.match(await fail(totp(selin, 100, sealed('5a', 129))), /^23514:admin_totp_secret_ck/);
    assert.match(await fail(totp(selin, 0)), /^23514:admin_totp_step_ck/);
    await c.query(totp(selin, 100));
    assert.match(await fail(totp(selin, 101)), /^23505:admin_totp_pk/);
    assert.match(await fail(`UPDATE identity.admin_totp SET secret_enc = ${sealed('6b')} WHERE admin_user_id = '${selin}'`), /^55000:admin totp secret is immutable/);
    assert.match(await fail(`UPDATE identity.admin_totp SET confirmed_at = now() - interval '1 day' WHERE admin_user_id = '${selin}'`), /^55000:admin totp secret is immutable/);
    assert.match(await fail(`UPDATE identity.admin_totp SET last_step = 100 WHERE admin_user_id = '${selin}'`), /^55000:totp step must advance/);
    assert.match(await fail(`UPDATE identity.admin_totp SET last_step = 99 WHERE admin_user_id = '${selin}'`), /^55000:totp step must advance/);
    assert.equal(await fail(`UPDATE identity.admin_totp SET last_step = 101 WHERE admin_user_id = '${selin}'`), 'ok');

    // 4. Bilet: bekleyen ve sıfır sayaçla başlar; bekleyen sır yalnız açık kayıt biletinde; en çok 10 dakika.
    assert.match(await fail(attempt(selin, 'totp', { cols: ', status, finished_at', vals: `, 'completed', now()` })), /^55000:admin password attempt must start pending/);
    assert.match(await fail(attempt(selin, 'totp', { cols: ', failed_count', vals: ', 1' })), /^55000:admin password attempt must start pending/);
    assert.match(await fail(`INSERT INTO identity.admin_password_attempt (id, admin_user_id, binding_hash, stage, expires_at)
                             VALUES (uuidv7(), '${selin}', decode(repeat('0f', 32), 'hex'), 'enroll', now() + interval '10 minutes')`), /^23514:admin_password_attempt_secret_ck/);
    assert.match(await fail(`INSERT INTO identity.admin_password_attempt (id, admin_user_id, binding_hash, stage, pending_secret_enc, expires_at)
                             VALUES (uuidv7(), '${selin}', decode(repeat('0f', 32), 'hex'), 'totp', ${sealed()}, now() + interval '10 minutes')`), /^23514:admin_password_attempt_secret_ck/);
    assert.match(await fail(`INSERT INTO identity.admin_password_attempt (id, admin_user_id, binding_hash, stage, expires_at)
                             VALUES (uuidv7(), '${selin}', decode(repeat('0f', 32), 'hex'), 'totp', now() + interval '11 minutes')`), /^23514:admin_password_attempt_expiry_ck/);
    assert.match(await fail(`INSERT INTO identity.admin_password_attempt (id, admin_user_id, binding_hash, stage, expires_at)
                             VALUES (uuidv7(), '${selin}', decode(repeat('0f', 31), 'hex'), 'totp', now() + interval '10 minutes')`), /^23514:admin_password_attempt_hash_ck/);
    assert.match(await fail(`INSERT INTO identity.admin_password_attempt (id, admin_user_id, binding_hash, stage, expires_at)
                             VALUES (uuidv7(), '${selin}', decode(repeat('0f', 32), 'hex'), 'sms', now() + interval '10 minutes')`), /^23514:admin_password_attempt_stage_ck/);

    //    Sayaç tek tek ilerler; 5. yanlış bileti bitirir; biten bilet değişmez.
    const t1 = (await one<{ id: string }>(attempt(selin, 'totp'))).id;
    const set = (id: string, change: string) => `UPDATE identity.admin_password_attempt SET ${change} WHERE id = '${id}'`;
    assert.match(await fail(set(t1, 'failed_count = 2')), /^55000:admin password attempt counter only moves one step forward/);
    assert.match(await fail(set(t1, `binding_hash = decode(repeat('ee', 32), 'hex')`)), /^55000:admin password attempt binding is immutable/);
    assert.match(await fail(set(t1, `expires_at = expires_at - interval '1 minute'`)), /^55000:admin password attempt binding is immutable/);
    assert.match(await fail(set(t1, `stage = 'enroll', pending_secret_enc = ${sealed()}`)), /^55000:admin password attempt binding is immutable/);
    assert.match(await fail(set(t1, `status = 'completed'`)), /^23514:admin_password_attempt_finished_ck/);
    for (let i = 1; i <= 4; i += 1) assert.equal(await fail(set(t1, `failed_count = ${i}`)), 'ok');
    assert.match(await fail(set(t1, 'failed_count = 3')), /^55000:admin password attempt counter only moves one step forward/);
    assert.match(await fail(set(t1, 'failed_count = 5')), /^23514:admin_password_attempt_limit_ck/);
    assert.equal(await fail(set(t1, `failed_count = 5, status = 'failed', finished_at = now()`)), 'ok');
    assert.match(await fail(set(t1, `status = 'completed'`)), /^55000:admin password attempt is finished/);
    assert.match(await fail(set(t1, `status = 'pending', finished_at = NULL`)), /^55000:admin password attempt is finished/);

    //    Kayıt bileti: bekleyen sır değiştirilemez; bilet bitince sır silinmek zorunda.
    const t2 = (await one<{ id: string }>(attempt(deniz, 'enroll'))).id;
    assert.match(await fail(set(t2, `pending_secret_enc = ${sealed('6b')}`)), /^55000:admin password attempt secret is immutable/);
    assert.match(await fail(set(t2, `status = 'completed', finished_at = now()`)), /^23514:admin_password_attempt_secret_ck/);
    assert.equal(await fail(set(t2, `status = 'completed', finished_at = now(), pending_secret_enc = NULL`)), 'ok');

    //    Süresi geçen bilet tamamlanamaz (yalnız başarısız kapanır).
    const t3 = (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_password_attempt (id, admin_user_id, binding_hash, stage, created_at, expires_at)
         VALUES (uuidv7(), '${selin}', decode(repeat('0e', 32), 'hex'), 'totp', now() - interval '11 minutes', now() - interval '1 minute') RETURNING id`,
      )
    ).id;
    assert.match(await fail(set(t3, `status = 'completed', finished_at = now()`)), /^55000:admin password attempt is expired/);
    assert.equal(await fail(set(t3, `status = 'failed', finished_at = now()`)), 'ok');

    // 5. Şifre değişimi (AUT-04, SES-02): hesabın açık oturumları ve bekleyen biletleri kapanır; başka hesap etkilenmez.
    //    Maliyet yükseltme (yalnız özet değişir) oturum kapatmaz.
    const s1 = await session(selin);
    const s2 = await session(deniz);
    const open1 = (await one<{ id: string }>(attempt(selin, 'totp'))).id;
    const open2 = (await one<{ id: string }>(attempt(deniz, 'totp'))).id;
    const state = async () =>
      (
        await c.query<{ id: string; closed: string | null }>(
          `SELECT id::text, revoke_reason AS closed FROM identity.admin_session WHERE id IN ('${s1}', '${s2}')
           UNION ALL SELECT id::text, CASE WHEN status = 'pending' THEN NULL ELSE status END FROM identity.admin_password_attempt WHERE id IN ('${open1}', '${open2}')`,
        )
      ).rows.reduce<Record<string, string | null>>((acc, r) => ({ ...acc, [r.id]: r.closed }), {});
    await c.query(`UPDATE identity.admin_local_credential SET password_hash = '${hash('C')}' WHERE admin_user_id = '${selin}'`);
    assert.deepEqual(await state(), { [s1]: null, [s2]: null, [open1]: null, [open2]: null });
    await c.query(`UPDATE identity.admin_local_credential SET password_hash = '${hash('D')}', password_changed_at = clock_timestamp() WHERE admin_user_id = '${selin}'`);
    assert.deepEqual(await state(), { [s1]: 'security', [s2]: null, [open1]: 'failed', [open2]: null });

    //    Doğrulayıcı silme: aynı etki; satır silinince yeniden kayıt yapılabilir.
    await c.query(totp(deniz, 200));
    await c.query(`DELETE FROM identity.admin_totp WHERE admin_user_id = '${deniz}'`);
    assert.deepEqual(await state(), { [s1]: 'security', [s2]: 'security', [open1]: 'failed', [open2]: 'failed' });
    assert.equal(await fail(totp(deniz, 201, sealed('6b'))), 'ok');

    // 6. Saklama: süresi 1 günden önce geçen bilet silinir, yenisi kalır; grup sınırı; öteki adımlar 0063 fonksiyonunda.
    await c.query('ALTER TABLE identity.admin_password_attempt DISABLE TRIGGER admin_password_attempt_guard');
    await c.query(`UPDATE identity.admin_password_attempt SET created_at = now() - interval '2 days', expires_at = now() - interval '2 days' + interval '10 minutes',
                          finished_at = now() - interval '2 days' + interval '1 minute' WHERE id IN ('${t1}', '${t2}')`);
    await c.query('ALTER TABLE identity.admin_password_attempt ENABLE TRIGGER admin_password_attempt_guard');
    assert.ok((await one<{ steps: string[] }>('SELECT platform.retention_steps() AS steps')).steps.includes('admin_password_attempt'));
    assert.match(await fail(`SELECT platform.retention_step('admin_password_attempt', 0)`), /^22023:/);
    assert.match(await fail(`SELECT platform.retention_step('admin_password_attempt', 5001)`), /^22023:/);
    assert.equal((await one<{ n: number }>(`SELECT platform.retention_step('admin_password_attempt', 1) AS n`)).n, 1);
    assert.ok((await one<{ n: number }>(`SELECT platform.retention_step('admin_password_attempt', 5000) AS n`)).n >= 1);
    assert.equal((await c.query(`SELECT 1 FROM identity.admin_password_attempt WHERE id IN ('${t1}', '${t2}')`)).rowCount, 0);
    assert.equal((await c.query(`SELECT 1 FROM identity.admin_password_attempt WHERE id IN ('${t3}', '${open1}', '${open2}')`)).rowCount, 3);
    assert.equal((await c.query(`SELECT platform.retention_step('job_run', 10) AS n`)).rowCount, 1);
    assert.match(await fail(`SELECT platform.retention_step('no_such_step', 10)`), /unknown retention step/);
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }

  // 7. Yetkiler (AZ-05, AUT-04): panel süreci şifre özetini okur ve yalnız maliyet yükseltmesi için yazar; hesap açamaz,
  //    kullanıcı adını ve şifre zamanını değiştiremez; doğrulayıcıyı kaydeder ve adımı ilerletir, sırrı değiştiremez ve
  //    silemez; bilet açar ve sonuçlandırır, bağlamasını ve süresini değiştiremez. api ve worker tabloları göremez.
  const [priv] = await query<Record<string, boolean>>(
    migratorUrl,
    `SELECT has_table_privilege('app_admin', 'identity.admin_local_credential', 'SELECT') AS cred_select,
            has_table_privilege('app_admin', 'identity.admin_local_credential', 'INSERT') AS cred_insert,
            has_table_privilege('app_admin', 'identity.admin_local_credential', 'DELETE') AS cred_delete,
            has_column_privilege('app_admin', 'identity.admin_local_credential', 'password_hash', 'UPDATE') AS cred_hash,
            has_column_privilege('app_admin', 'identity.admin_local_credential', 'password_changed_at', 'UPDATE') AS cred_changed,
            has_column_privilege('app_admin', 'identity.admin_local_credential', 'username', 'UPDATE') AS cred_username,
            has_table_privilege('app_admin', 'identity.admin_totp', 'SELECT') AS totp_select,
            has_column_privilege('app_admin', 'identity.admin_totp', 'secret_enc', 'INSERT') AS totp_insert,
            has_column_privilege('app_admin', 'identity.admin_totp', 'confirmed_at', 'INSERT') AS totp_insert_confirmed,
            has_column_privilege('app_admin', 'identity.admin_totp', 'last_step', 'UPDATE') AS totp_step,
            has_column_privilege('app_admin', 'identity.admin_totp', 'secret_enc', 'UPDATE') AS totp_secret,
            has_table_privilege('app_admin', 'identity.admin_totp', 'DELETE') AS totp_delete,
            has_table_privilege('app_admin', 'identity.admin_password_attempt', 'SELECT') AS attempt_select,
            has_column_privilege('app_admin', 'identity.admin_password_attempt', 'binding_hash', 'INSERT') AS attempt_insert,
            has_column_privilege('app_admin', 'identity.admin_password_attempt', 'created_at', 'INSERT') AS attempt_insert_created,
            has_column_privilege('app_admin', 'identity.admin_password_attempt', 'status', 'INSERT') AS attempt_insert_status,
            has_column_privilege('app_admin', 'identity.admin_password_attempt', 'failed_count', 'UPDATE') AS attempt_count,
            has_column_privilege('app_admin', 'identity.admin_password_attempt', 'status', 'UPDATE') AS attempt_status,
            has_column_privilege('app_admin', 'identity.admin_password_attempt', 'binding_hash', 'UPDATE') AS attempt_binding,
            has_column_privilege('app_admin', 'identity.admin_password_attempt', 'expires_at', 'UPDATE') AS attempt_expiry,
            has_table_privilege('app_admin', 'identity.admin_password_attempt', 'DELETE') AS attempt_delete,
            has_function_privilege('app_admin', 'identity.admin_local_auth_changed_revoke()', 'EXECUTE') AS admin_revoke_fn,
            has_function_privilege('public', 'identity.admin_local_auth_changed_revoke()', 'EXECUTE') AS public_revoke_fn,
            has_table_privilege('app_api', 'identity.admin_local_credential', 'SELECT') AS api_cred,
            has_table_privilege('app_api', 'identity.admin_totp', 'SELECT') AS api_totp,
            has_table_privilege('app_api', 'identity.admin_password_attempt', 'SELECT') AS api_attempt,
            has_table_privilege('app_worker', 'identity.admin_local_credential', 'SELECT') AS worker_cred,
            has_table_privilege('app_worker', 'identity.admin_totp', 'SELECT') AS worker_totp,
            has_table_privilege('app_worker', 'identity.admin_password_attempt', 'SELECT') AS worker_attempt,
            has_table_privilege('app_worker', 'identity.admin_password_attempt', 'DELETE') AS worker_attempt_delete,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker_step,
            has_function_privilege('app_worker', 'platform.retention_step_0063(text,integer)', 'EXECUTE') AS worker_step_0063,
            has_function_privilege('public', 'platform.retention_step_0063(text,integer)', 'EXECUTE') AS public_step_0063,
            has_function_privilege('app_admin', 'platform.retention_step(text,integer)', 'EXECUTE') AS admin_step`,
  );
  assert.deepEqual(priv, {
    cred_select: true,
    cred_insert: false,
    cred_delete: false,
    cred_hash: true,
    cred_changed: false,
    cred_username: false,
    totp_select: true,
    totp_insert: true,
    totp_insert_confirmed: false,
    totp_step: true,
    totp_secret: false,
    totp_delete: false,
    attempt_select: true,
    attempt_insert: true,
    attempt_insert_created: false,
    attempt_insert_status: false,
    attempt_count: true,
    attempt_status: true,
    attempt_binding: false,
    attempt_expiry: false,
    attempt_delete: false,
    admin_revoke_fn: false,
    public_revoke_fn: false,
    api_cred: false,
    api_totp: false,
    api_attempt: false,
    worker_cred: false,
    worker_totp: false,
    worker_attempt: false,
    worker_attempt_delete: false,
    worker_step: true,
    worker_step_0063: false,
    public_step_0063: false,
    admin_step: false,
  });
  // worker adımı yalnız fonksiyonla çalıştırır; iç fonksiyon ona kapalı.
  assert.equal(typeof (await query<{ n: number }>(workerUrl, `SELECT platform.retention_step('admin_password_attempt', 10) AS n`))[0]?.n, 'number');
  await assert.rejects(query(workerUrl, `SELECT platform.retention_step_0063('job_run', 10)`), /permission denied/);
  await assert.rejects(query(workerUrl, 'SELECT 1 FROM identity.admin_password_attempt LIMIT 1'), /permission denied/);
  await assert.rejects(query(apiUrl, 'SELECT 1 FROM identity.admin_local_credential LIMIT 1'), /permission denied/);

  // 8. Geri alma: tablolar, tetikleyiciler ve dizin gider; saklama adımı 0063'e döner ve worker onu çağırabilir; yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 64).length);
  const [back] = await query<Record<string, string | number | boolean | null>>(
    migratorUrl,
    `SELECT to_regclass('identity.admin_local_credential')::text AS credential, to_regclass('identity.admin_totp')::text AS totp,
            to_regclass('identity.admin_password_attempt')::text AS attempt, to_regclass('identity.admin_user_local_email_uq')::text AS email_index,
            to_regprocedure('identity.admin_local_auth_changed_revoke()')::text AS revoke_fn,
            to_regprocedure('platform.retention_step_0063(text,integer)')::text AS step_0063,
            array_length(platform.retention_steps(), 1) AS n,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker`,
  );
  assert.deepEqual(back, { credential: null, totp: null, attempt: null, email_index: null, revoke_fn: null, step_0063: null, n: 22, worker: true });
  assert.equal(typeof (await query<{ n: number }>(workerUrl, `SELECT platform.retention_step('job_run', 10) AS n`))[0]?.n, 'number');
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  const [again] = await query<{ n: number; worker_inner: boolean }>(
    migratorUrl,
    `SELECT array_length(platform.retention_steps(), 1) AS n,
            has_function_privilege('app_worker', 'platform.retention_step_0063(text,integer)', 'EXECUTE') AS worker_inner`,
  );
  assert.deepEqual(again, { n: 40, worker_inner: false });
});

test('Panel kaydı ve şifre yenileme (0065; AUT-02, AUT-04, MAIL-01, PWD-04, SES-02, AZ-05, DAT-01): bağlantı yalnız yerel hesaba, 30 dakika, tek kullanımlık, hesap başına tek; tüketim şifreyi değiştirir, oturumları ve biletleri kapatır, doğrulayıcıya dokunmaz; kayıt 60 dakika, adres başına tek, rolsüz hesap açar, çakışmada açmaz; şifre özeti kayıt bitince silinir; e-posta yalnız dört şablonla ve yalnız admin adresine; saklama 1 gün; panel rolü hesap ve kutu satırı yazamaz; geri alınır', async () => {
  const run = Date.now().toString(36);
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  const one = async <T extends pg.QueryResultRow>(sql: string): Promise<T> => (await c.query<T>(sql)).rows[0] as T;
  const fail = async (sql: string): Promise<string> => {
    await c.query('SAVEPOINT s');
    try {
      await c.query(sql);
      await c.query('RELEASE SAVEPOINT s');
      return 'ok';
    } catch (err) {
      await c.query('ROLLBACK TO SAVEPOINT s');
      const e = err as { code?: string; message?: string; constraint?: string };
      return `${e.code ?? 'err'}:${e.constraint ?? e.message ?? ''}`;
    }
  };
  const LOCAL = 'urn:travel:admin-local';
  const email = (label: string) => `p65.${label}.${run}@example.test`;
  const user = async (label: string, issuer: string) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
         VALUES ('${issuer}', 'p65-${label}-${run}', '${email(label)}', '${label}') RETURNING id`,
      )
    ).id;
  const hash = (salt = 'A') => `$argon2id$v=19$m=19456,t=2,p=1$${salt.repeat(22)}$${'B'.repeat(43)}`;
  let tokenByte = 16;
  // Her çağrı yeni bir 32 baytlık token özeti üretir: `[ifade, hex]`.
  const token = (): [string, string] => {
    const hex = (tokenByte++).toString(16).padStart(2, '0').repeat(32);
    return [`decode('${hex}', 'hex')`, hex];
  };
  const reset = (userId: string, t: string, extra: { cols?: string; vals?: string } = {}) =>
    `INSERT INTO identity.admin_password_reset (id, admin_user_id, token_hash, expires_at${extra.cols ?? ''})
     VALUES (uuidv7(), '${userId}', ${t}, now() + interval '30 minutes'${extra.vals ?? ''}) RETURNING id`;
  const registration = (t: string, username: string, address: string, extra: { cols?: string; vals?: string; h?: string } = {}) =>
    `INSERT INTO identity.admin_registration (id, token_hash, username, email, display_name, password_hash, expires_at${extra.cols ?? ''})
     VALUES (uuidv7(), ${t}, '${username}', '${address}', 'Kerem', '${extra.h ?? hash()}', now() + interval '60 minutes'${extra.vals ?? ''}) RETURNING id`;
  const sealed = `decode(repeat('5a', 49), 'hex'), decode(repeat('6b', 40), 'hex'), 1`;
  const hmac = `decode(repeat('7c', 32), 'hex')`;
  const enqueue = (template: string, to: string, minutes: string, secret: string, dedupe: string) =>
    `SELECT identity.admin_enqueue_email(uuidv7(), '${template}', '${to}', ${hmac}, ${minutes}, ${secret}, '${dedupe}', 'req-p65', NULL) AS queued`;
  try {
    await c.query('BEGIN');
    const selin = await user('selin', LOCAL);
    const deniz = await user('deniz', LOCAL);
    const sso = await user('sso', 'https://idp.example.test');
    for (const [id, name] of [[selin, 'selin'], [deniz, 'deniz']] as const) {
      await c.query(`INSERT INTO identity.admin_local_credential (admin_user_id, username, password_hash) VALUES ('${id}', '${name}-${run}', '${hash()}')`);
    }
    await c.query(`INSERT INTO identity.admin_totp (admin_user_id, secret_enc, last_step, confirmed_at) VALUES ('${selin}', decode(repeat('5a', 49), 'hex'), 100, now())`);

    // 1. Yenileme bağlantısı: yalnız yerel hesaba (AUT-04); bekleyen başlar; en çok 30 dakika; hesap başına tek bekleyen.
    assert.match(await fail(reset(sso, token()[0])), /^55000:password reset requires a local admin account/);
    assert.match(await fail(reset(selin, token()[0], { cols: ', status, finished_at', vals: `, 'used', now()` })), /^55000:admin password reset must start pending/);
    assert.match(await fail(`INSERT INTO identity.admin_password_reset (id, admin_user_id, token_hash, expires_at)
                             VALUES (uuidv7(), '${selin}', ${token()[0]}, now() + interval '31 minutes')`), /^23514:admin_password_reset_expiry_ck/);
    assert.match(await fail(`INSERT INTO identity.admin_password_reset (id, admin_user_id, token_hash, expires_at)
                             VALUES (uuidv7(), '${selin}', decode(repeat('01', 31), 'hex'), now() + interval '30 minutes')`), /^23514:admin_password_reset_hash_ck/);
    const [r1, r1hex] = token();
    const reset1 = (await one<{ id: string }>(reset(selin, r1))).id;
    assert.match(await fail(reset(selin, token()[0])), /^23505:admin_password_reset_pending_uq/);
    assert.match(await fail(reset(deniz, r1)), /^23505:admin_password_reset_token_uq/);
    const setReset = (id: string, change: string) => `UPDATE identity.admin_password_reset SET ${change} WHERE id = '${id}'`;
    assert.match(await fail(setReset(reset1, `expires_at = expires_at + interval '1 minute'`)), /^55000:admin password reset binding is immutable/);
    assert.match(await fail(setReset(reset1, `token_hash = ${token()[0]}`)), /^55000:admin password reset binding is immutable/);
    assert.match(await fail(setReset(reset1, `admin_user_id = '${deniz}'`)), /^55000:admin password reset binding is immutable/);

    // 2. Tüketim: yanlış token ve biçimsiz değer; doğru token şifreyi değiştirir, oturumu ve bileti kapatır, TOTP kalır.
    const sessionOf = async (userId: string) =>
      (
        await one<{ id: string }>(
          `INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
           VALUES (${token()[0]}, '${userId}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`,
        )
      ).id;
    const s1 = await sessionOf(selin);
    const s2 = await sessionOf(deniz);
    const ticket = (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_password_attempt (id, admin_user_id, binding_hash, stage, expires_at)
         VALUES (uuidv7(), '${selin}', ${token()[0]}, 'totp', now() + interval '10 minutes') RETURNING id`,
      )
    ).id;
    const consume = (t: string, h = hash('C')) => `SELECT identity.admin_reset_password(${t}, '${h}')::text AS id`;
    assert.equal((await one<{ id: string | null }>(consume(token()[0]))).id, null);
    assert.match(await fail(`SELECT identity.admin_reset_password(decode('01', 'hex'), '${hash()}')`), /^22023:/);
    assert.match(await fail(`SELECT identity.admin_reset_password(${r1}, NULL)`), /^22023:/);
    assert.match(await fail(consume(r1, 'duz-metin')), /^23514:admin_local_credential_hash_ck/);
    assert.equal((await one<{ id: string | null }>(consume(r1))).id, selin);
    const after1 = await one<{ h: string; changed: boolean; s1: string | null; s2: string | null; t: string; step: number; st: string; done: boolean }>(
      `SELECT (SELECT password_hash FROM identity.admin_local_credential WHERE admin_user_id = '${selin}') AS h,
              (SELECT password_changed_at > created_at FROM identity.admin_local_credential WHERE admin_user_id = '${selin}') AS changed,
              (SELECT revoke_reason FROM identity.admin_session WHERE id = '${s1}') AS s1,
              (SELECT revoke_reason FROM identity.admin_session WHERE id = '${s2}') AS s2,
              (SELECT status FROM identity.admin_password_attempt WHERE id = '${ticket}') AS t,
              (SELECT last_step FROM identity.admin_totp WHERE admin_user_id = '${selin}')::int AS step,
              (SELECT status FROM identity.admin_password_reset WHERE id = '${reset1}') AS st,
              (SELECT finished_at IS NOT NULL FROM identity.admin_password_reset WHERE id = '${reset1}') AS done`,
    );
    assert.deepEqual(after1, { h: hash('C'), changed: true, s1: 'security', s2: null, t: 'failed', step: 100, st: 'used', done: true });
    //    Kullanılan bağlantı ikinci kez geçmez ve değiştirilemez.
    assert.equal((await one<{ id: string | null }>(consume(r1, hash('D')))).id, null);
    assert.match(await fail(setReset(reset1, `status = 'pending', finished_at = NULL`)), /^55000:admin password reset is finished/);
    assert.equal(r1hex.length, 64);

    // 3. Süresi geçen bağlantı tüketilmez (fonksiyon NULL, doğrudan yazma da reddedilir); devre dışı hesapta da NULL.
    const [r2] = token();
    const reset2 = (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_password_reset (id, admin_user_id, token_hash, created_at, expires_at)
         VALUES (uuidv7(), '${deniz}', ${r2}, now() - interval '31 minutes', now() - interval '1 minute') RETURNING id`,
      )
    ).id;
    assert.equal((await one<{ id: string | null }>(consume(r2))).id, null);
    assert.match(await fail(setReset(reset2, `status = 'used', finished_at = now()`)), /^55000:admin password reset is expired/);
    assert.equal(await fail(setReset(reset2, `status = 'superseded', finished_at = now()`)), 'ok');
    const [r3] = token();
    await c.query(reset(deniz, r3));
    await c.query(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now() WHERE id = '${deniz}'`);
    assert.equal((await one<{ id: string | null }>(consume(r3))).id, null);
    assert.equal((await one<{ h: string }>(`SELECT password_hash AS h FROM identity.admin_local_credential WHERE admin_user_id = '${deniz}'`)).h, hash());

    // 4. Kayıt: kurallar admin hesabıyla aynı; yalnız Argon2id; bekleyen başlar, en çok 60 dakika, adres başına tek.
    const adres = email('kerem');
    for (const bad of ['ab', 'Kerem', 'kerem@x', '-kerem', 'a'.repeat(33)]) {
      assert.match(await fail(registration(token()[0], bad, adres)), /^23514:admin_registration_username_ck/, bad);
    }
    assert.match(await fail(registration(token()[0], `kerem-${run}`, adres.toUpperCase())), /^23514:admin_registration_email_ck/);
    assert.match(await fail(registration(token()[0], `kerem-${run}`, adres, { h: 'duz-metin' })), /^23514:admin_registration_password_ck/);
    assert.match(await fail(registration(token()[0], `kerem-${run}`, adres, { cols: ', status, finished_at', vals: `, 'superseded', now()` })), /^55000:admin registration must start pending/);
    assert.match(await fail(`INSERT INTO identity.admin_registration (id, token_hash, username, email, display_name, password_hash, expires_at)
                             VALUES (uuidv7(), ${token()[0]}, 'kerem-${run}', '${adres}', 'Kerem', '${hash()}', now() + interval '61 minutes')`), /^23514:admin_registration_expiry_ck/);
    const [g1] = token();
    const reg1 = (await one<{ id: string }>(registration(g1, `kerem-${run}`, adres))).id;
    assert.match(await fail(registration(token()[0], `kerem2-${run}`, adres)), /^23505:admin_registration_pending_email_uq/);
    const setReg = (id: string, change: string) => `UPDATE identity.admin_registration SET ${change} WHERE id = '${id}'`;
    assert.match(await fail(setReg(reg1, `password_hash = '${hash('C')}'`)), /^55000:admin registration password is immutable/);
    assert.match(await fail(setReg(reg1, `username = 'baska-${run}'`)), /^55000:admin registration identity is immutable/);
    assert.match(await fail(setReg(reg1, `email = '${email('baska')}'`)), /^55000:admin registration identity is immutable/);
    //    Yeni istek eskisini kapatır; kapanan kaydın şifre özeti silinir (DAT-01).
    assert.equal(await fail(setReg(reg1, `status = 'superseded', finished_at = now()`)), 'ok');
    assert.equal((await one<{ h: string | null }>(`SELECT password_hash AS h FROM identity.admin_registration WHERE id = '${reg1}'`)).h, null);
    assert.equal((await one<{ outcome: string }>(`SELECT outcome FROM identity.admin_complete_registration(${g1})`)).outcome, 'invalid');

    // 5. Tamamlama: rolsüz yerel hesap ve şifresi açılır; kayıt tamamlanır, özet silinir; ikinci kez geçmez.
    const [g2] = token();
    const reg2 = (await one<{ id: string }>(registration(g2, `kerem-${run}`, adres))).id;
    assert.match(await fail(`SELECT * FROM identity.admin_complete_registration(decode('01', 'hex'))`), /^22023:/);
    //    Onay şifresi (0094, G-112): özet yalnız geçerli bağlantıyla okunur; kapanan, biten ve bilinmeyen bağlantıda boş.
    const stored = async (g: string) => (await one<{ h: string | null }>(`SELECT identity.admin_registration_password(${g}) AS h`)).h;
    assert.equal(await stored(g2), hash());
    assert.equal(await stored(g1), null);
    assert.equal(await stored(token()[0]), null);
    assert.match(await fail(`SELECT identity.admin_registration_password(decode('01', 'hex'))`), /^22023:/);
    assert.match(await fail(`SELECT identity.admin_registration_password(NULL)`), /^22023:/);
    const done = await one<{ outcome: string; admin_id: string }>(`SELECT outcome, admin_id::text FROM identity.admin_complete_registration(${g2})`);
    assert.equal(done.outcome, 'completed');
    const account = await one<Record<string, unknown>>(
      `SELECT u.idp_issuer AS issuer, u.email, u.display_name AS name, u.status, c.username, c.password_hash AS h,
              (SELECT count(*) FROM identity.admin_role_assignment a WHERE a.admin_user_id = u.id)::int AS roles,
              (SELECT count(*) FROM identity.admin_totp t WHERE t.admin_user_id = u.id)::int AS totp,
              (SELECT status FROM identity.admin_registration WHERE id = '${reg2}') AS reg,
              (SELECT password_hash FROM identity.admin_registration WHERE id = '${reg2}') AS reg_hash,
              (SELECT admin_user_id::text FROM identity.admin_registration WHERE id = '${reg2}') AS reg_user
         FROM identity.admin_user u JOIN identity.admin_local_credential c ON c.admin_user_id = u.id WHERE u.id = '${done.admin_id}'`,
    );
    assert.deepEqual(account, {
      issuer: LOCAL,
      email: adres,
      name: 'Kerem',
      status: 'active',
      username: `kerem-${run}`,
      h: hash(),
      roles: 0,
      totp: 0,
      reg: 'completed',
      reg_hash: null,
      reg_user: done.admin_id,
    });
    assert.equal((await one<{ outcome: string }>(`SELECT outcome FROM identity.admin_complete_registration(${g2})`)).outcome, 'invalid');
    assert.equal(await stored(g2), null);
    assert.match(await fail(setReg(reg2, `status = 'pending', finished_at = NULL, admin_user_id = NULL`)), /^55000:admin registration is finished/);

    // 6. Çakışma: kullanıcı adı alınmış ya da adres herhangi bir admin hesabında (SSO dahil) → hesap açılmaz, kayıt kapanır.
    const users = async () => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM identity.admin_user`)).n;
    for (const [username, address] of [[`selin-${run}`, email('yeni1')], [`yeni-${run}`, email('sso')]] as const) {
      const [g] = token();
      const reg = (await one<{ id: string }>(registration(g, username, address))).id;
      const before = await users();
      const res = await one<{ outcome: string; admin_id: string | null }>(`SELECT outcome, admin_id::text FROM identity.admin_complete_registration(${g})`);
      assert.deepEqual(res, { outcome: 'conflict', admin_id: null }, username);
      assert.equal(await users(), before);
      assert.deepEqual(await one(`SELECT status, password_hash FROM identity.admin_registration WHERE id = '${reg}'`), { status: 'conflict', password_hash: null });
    }
    //    Süresi geçen kayıt hesaba çevrilmez.
    const [g3] = token();
    const reg3 = (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_registration (id, token_hash, username, email, display_name, password_hash, created_at, expires_at)
         VALUES (uuidv7(), ${g3}, 'eski-${run}', '${email('eski')}', 'Ayla', '${hash()}', now() - interval '61 minutes', now() - interval '1 minute') RETURNING id`,
      )
    ).id;
    assert.equal((await one<{ outcome: string }>(`SELECT outcome FROM identity.admin_complete_registration(${g3})`)).outcome, 'invalid');
    assert.equal(await stored(g3), null);
    assert.match(await fail(setReg(reg3, `status = 'completed', finished_at = now(), admin_user_id = '${selin}'`)), /^55000:admin registration is expired/);

    // 7. Güvenlik e-postası: yalnız dört şablon; bağlantılıda gizli yük ve süre zorunlu, bildirimde yasak; alıcı serbest
    //    değil; satır ve `email.queued` olayı birlikte; aynı tekilleştirme anahtarı ikinci ileti üretmez (MAIL-01).
    assert.match(await fail(enqueue('login_code', email('selin'), '10', sealed, `admin-reset-${run}a`)), /^22023:template is not an admin security email/);
    assert.match(await fail(enqueue('trip_notice', email('selin'), 'NULL', 'NULL, NULL, NULL', `admin-reset-${run}a`)), /^22023:template is not an admin security email/);
    assert.match(await fail(enqueue('admin_password_reset', email('selin'), '30', 'NULL, NULL, NULL', `admin-reset-${run}a`)), /^22023:link email requires a sealed secret/);
    assert.match(await fail(enqueue('admin_password_reset', email('selin'), '61', sealed, `admin-reset-${run}a`)), /^22023:link email requires a sealed secret/);
    assert.match(await fail(enqueue('admin_password_changed', email('selin'), 'NULL', sealed, `admin-changed-${run}a`)), /^22023:notice email carries no secret/);
    assert.match(await fail(enqueue('admin_password_changed', email('selin'), '30', 'NULL, NULL, NULL', `admin-changed-${run}a`)), /^22023:notice email carries no secret/);
    assert.match(await fail(enqueue('admin_password_changed', email('selin'), 'NULL', 'NULL, NULL, NULL', `serbest-${run}`)), /^22023:invalid admin email arguments/);
    assert.match(await fail(enqueue('admin_password_changed', email('selin').toUpperCase(), 'NULL', 'NULL, NULL, NULL', `admin-changed-${run}a`)), /^22023:invalid admin email arguments/);
    assert.match(await fail(enqueue('admin_password_changed', email('yabanci'), 'NULL', 'NULL, NULL, NULL', `admin-changed-${run}a`)), /^55000:recipient is not an admin account/);
    assert.match(await fail(enqueue('admin_register_verify', email('yabanci'), '60', sealed, `admin-verify-${run}a`)), /^55000:recipient is not a pending registration/);
    assert.match(await fail(enqueue('admin_register_verify', adres, '60', sealed, `admin-verify-${run}a`)), /^55000:recipient is not a pending registration/);
    const outboxBefore = (await one<{ n: number }>(`SELECT count(*)::int AS n FROM platform.outbox WHERE event_type = 'email.queued'`)).n;
    assert.equal((await one<{ queued: boolean }>(enqueue('admin_password_reset', email('selin'), '30', sealed, `admin-reset-${run}b`))).queued, true);
    assert.equal((await one<{ queued: boolean }>(enqueue('admin_password_reset', email('selin'), '30', sealed, `admin-reset-${run}b`))).queued, false);
    assert.equal((await one<{ queued: boolean }>(enqueue('admin_password_changed', email('sso'), 'NULL', 'NULL, NULL, NULL', `admin-changed-${run}b`))).queued, true);
    const mail = await one<Record<string, unknown>>(
      `SELECT e.category, e.template_code AS template, e.template_version AS version, e.payload, e.status,
              e.secret_key_version AS kv, abs(extract(epoch FROM e.not_after - (now() + interval '30 minutes'))) < 1 AS not_after,
              o.aggregate_type AS agg, o.event_type AS ev, o.payload->>'category' AS ev_category,
              (o.payload->>'emailOutboxId') = e.id::text AS ev_id, o.metadata->>'requestId' AS req
         FROM notifications.email_outbox e JOIN platform.outbox o ON o.aggregate_id = e.id
        WHERE e.dedupe_key = 'admin-reset-${run}b'`,
    );
    assert.deepEqual(mail, {
      category: 'security',
      template: 'admin_password_reset',
      version: '1',
      payload: { validMinutes: 30 },
      status: 'pending',
      kv: 1,
      not_after: true,
      agg: 'email',
      ev: 'email.queued',
      ev_category: 'security',
      ev_id: true,
      req: 'req-p65',
    });
    assert.equal((await one<{ n: number }>(`SELECT count(*)::int AS n FROM platform.outbox WHERE event_type = 'email.queued'`)).n, outboxBefore + 2);
    const [g4] = token();
    await c.query(registration(g4, `zeynep-${run}`, email('zeynep')));
    assert.equal((await one<{ queued: boolean }>(enqueue('admin_register_verify', email('zeynep'), '60', sealed, `admin-verify-${run}b`))).queued, true);
    assert.equal(
      (await one<{ p: unknown; s: boolean }>(`SELECT payload AS p, secret_payload_ciphertext IS NOT NULL AS s FROM notifications.email_outbox WHERE dedupe_key = 'admin-verify-${run}b'`)).s,
      true,
    );

    // 8. Saklama: süresi 1 günden önce geçen bağlantı ve kayıt silinir, yenisi kalır; grup sınırı; öteki adımlar 0064'te.
    for (const table of ['admin_password_reset', 'admin_registration']) {
      await c.query(`ALTER TABLE identity.${table} DISABLE TRIGGER ${table}_guard`);
    }
    await c.query(`UPDATE identity.admin_password_reset SET created_at = now() - interval '2 days', expires_at = now() - interval '2 days' + interval '30 minutes' WHERE id = '${reset1}'`);
    await c.query(`UPDATE identity.admin_registration SET created_at = now() - interval '2 days', expires_at = now() - interval '2 days' + interval '60 minutes' WHERE id IN ('${reg1}', '${reg2}')`);
    for (const table of ['admin_password_reset', 'admin_registration']) {
      await c.query(`ALTER TABLE identity.${table} ENABLE TRIGGER ${table}_guard`);
    }
    const steps = (await one<{ steps: string[] }>('SELECT platform.retention_steps() AS steps')).steps;
    // 0066 iki (telefon kodu ve SMS kutusu), 0068 bir adım daha ekler (Google / Apple girişimi).
    assert.equal(steps.length, 40);
    assert.deepEqual(steps.slice(22, 25), ['admin_password_attempt', 'admin_password_reset', 'admin_registration']);
    for (const step of ['admin_password_reset', 'admin_registration']) {
      assert.match(await fail(`SELECT platform.retention_step('${step}', 0)`), /^22023:/);
      assert.match(await fail(`SELECT platform.retention_step('${step}', 5001)`), /^22023:/);
    }
    assert.equal((await one<{ n: number }>(`SELECT platform.retention_step('admin_registration', 1) AS n`)).n, 1);
    assert.ok((await one<{ n: number }>(`SELECT platform.retention_step('admin_registration', 5000) AS n`)).n >= 1);
    assert.ok((await one<{ n: number }>(`SELECT platform.retention_step('admin_password_reset', 5000) AS n`)).n >= 1);
    assert.equal((await c.query(`SELECT 1 FROM identity.admin_password_reset WHERE id = '${reset1}'`)).rowCount, 0);
    assert.equal((await c.query(`SELECT 1 FROM identity.admin_registration WHERE id IN ('${reg1}', '${reg2}')`)).rowCount, 0);
    assert.equal((await c.query(`SELECT 1 FROM identity.admin_password_reset WHERE id = '${reset2}'`)).rowCount, 1);
    assert.equal((await c.query(`SELECT 1 FROM identity.admin_registration WHERE id = '${reg3}'`)).rowCount, 1);
    //    Hesap kaydı silinen kayıtla gitmez.
    assert.equal((await c.query(`SELECT 1 FROM identity.admin_user WHERE id = '${done.admin_id}'`)).rowCount, 1);
    assert.equal(typeof (await one<{ n: number }>(`SELECT platform.retention_step('admin_password_attempt', 10) AS n`)).n, 'number');
    assert.match(await fail(`SELECT platform.retention_step('no_such_step', 10)`), /unknown retention step/);
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }

  // 9. Yetkiler (AZ-05, AUT-04): panel süreci bağlantı ve kayıt açar ve kapatır; token ve şifre özetini kayıtta okuyamaz;
  //    hesap ve şifre zamanı yazamaz, e-posta ve olay kutusuna doğrudan yazamaz; yalnız üç fonksiyonu çağırır.
  //    api ve worker tabloları ve fonksiyonları göremez; worker yalnız adım fonksiyonunu çağırır.
  const [priv] = await query<Record<string, boolean>>(
    migratorUrl,
    `SELECT has_table_privilege('app_admin', 'identity.admin_password_reset', 'SELECT') AS reset_select,
            has_column_privilege('app_admin', 'identity.admin_password_reset', 'token_hash', 'INSERT') AS reset_insert,
            has_column_privilege('app_admin', 'identity.admin_password_reset', 'status', 'INSERT') AS reset_insert_status,
            has_column_privilege('app_admin', 'identity.admin_password_reset', 'created_at', 'INSERT') AS reset_insert_created,
            has_column_privilege('app_admin', 'identity.admin_password_reset', 'status', 'UPDATE') AS reset_status,
            has_column_privilege('app_admin', 'identity.admin_password_reset', 'token_hash', 'UPDATE') AS reset_token,
            has_column_privilege('app_admin', 'identity.admin_password_reset', 'expires_at', 'UPDATE') AS reset_expiry,
            has_table_privilege('app_admin', 'identity.admin_password_reset', 'DELETE') AS reset_delete,
            has_column_privilege('app_admin', 'identity.admin_registration', 'username', 'SELECT') AS reg_select,
            has_column_privilege('app_admin', 'identity.admin_registration', 'token_hash', 'SELECT') AS reg_select_token,
            has_column_privilege('app_admin', 'identity.admin_registration', 'password_hash', 'SELECT') AS reg_select_hash,
            has_column_privilege('app_admin', 'identity.admin_registration', 'display_name', 'SELECT') AS reg_select_name,
            has_column_privilege('app_admin', 'identity.admin_registration', 'password_hash', 'INSERT') AS reg_insert,
            has_column_privilege('app_admin', 'identity.admin_registration', 'status', 'INSERT') AS reg_insert_status,
            has_column_privilege('app_admin', 'identity.admin_registration', 'admin_user_id', 'INSERT') AS reg_insert_user,
            has_column_privilege('app_admin', 'identity.admin_registration', 'status', 'UPDATE') AS reg_status,
            has_column_privilege('app_admin', 'identity.admin_registration', 'admin_user_id', 'UPDATE') AS reg_user,
            has_column_privilege('app_admin', 'identity.admin_registration', 'password_hash', 'UPDATE') AS reg_hash,
            has_table_privilege('app_admin', 'identity.admin_registration', 'DELETE') AS reg_delete,
            has_table_privilege('app_admin', 'identity.admin_local_credential', 'INSERT') AS cred_insert,
            has_column_privilege('app_admin', 'identity.admin_local_credential', 'password_changed_at', 'UPDATE') AS cred_changed,
            has_table_privilege('app_admin', 'identity.admin_user', 'INSERT') AS user_insert,
            has_table_privilege('app_admin', 'notifications.email_outbox', 'INSERT') AS mail_insert,
            has_table_privilege('app_admin', 'notifications.email_outbox', 'SELECT') AS mail_select,
            has_table_privilege('app_admin', 'platform.outbox', 'INSERT') AS outbox_insert,
            has_function_privilege('app_admin', 'identity.admin_reset_password(bytea,text)', 'EXECUTE') AS admin_reset_fn,
            has_function_privilege('app_admin', 'identity.admin_complete_registration(bytea)', 'EXECUTE') AS admin_complete_fn,
            has_function_privilege('app_admin', 'identity.admin_registration_password(bytea)', 'EXECUTE') AS admin_reg_password_fn,
            has_function_privilege('app_api', 'identity.admin_registration_password(bytea)', 'EXECUTE') OR has_function_privilege('app_worker', 'identity.admin_registration_password(bytea)', 'EXECUTE')
              OR has_function_privilege('public', 'identity.admin_registration_password(bytea)', 'EXECUTE') AS other_reg_password_fn,
            has_function_privilege('app_admin', 'identity.admin_enqueue_email(uuid,text,text,bytea,integer,bytea,bytea,integer,text,text,text)', 'EXECUTE') AS admin_mail_fn,
            has_function_privilege('public', 'identity.admin_reset_password(bytea,text)', 'EXECUTE') AS public_reset_fn,
            has_function_privilege('public', 'identity.admin_complete_registration(bytea)', 'EXECUTE') AS public_complete_fn,
            has_function_privilege('public', 'identity.admin_enqueue_email(uuid,text,text,bytea,integer,bytea,bytea,integer,text,text,text)', 'EXECUTE') AS public_mail_fn,
            has_function_privilege('app_api', 'identity.admin_enqueue_email(uuid,text,text,bytea,integer,bytea,bytea,integer,text,text,text)', 'EXECUTE') AS api_mail_fn,
            has_function_privilege('app_worker', 'identity.admin_reset_password(bytea,text)', 'EXECUTE') AS worker_reset_fn,
            has_table_privilege('app_api', 'identity.admin_password_reset', 'SELECT') AS api_reset,
            has_table_privilege('app_api', 'identity.admin_registration', 'SELECT') AS api_reg,
            has_table_privilege('app_worker', 'identity.admin_password_reset', 'SELECT') AS worker_reset,
            has_table_privilege('app_worker', 'identity.admin_registration', 'DELETE') AS worker_reg_delete,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker_step,
            has_function_privilege('app_worker', 'platform.retention_step_0064(text,integer)', 'EXECUTE') AS worker_step_0064,
            has_function_privilege('public', 'platform.retention_step_0064(text,integer)', 'EXECUTE') AS public_step_0064,
            has_function_privilege('app_admin', 'platform.retention_step(text,integer)', 'EXECUTE') AS admin_step`,
  );
  assert.deepEqual(priv, {
    reset_select: true,
    reset_insert: true,
    reset_insert_status: false,
    reset_insert_created: false,
    reset_status: true,
    reset_token: false,
    reset_expiry: false,
    reset_delete: false,
    reg_select: true,
    reg_select_token: false,
    reg_select_hash: false,
    reg_select_name: false,
    reg_insert: true,
    reg_insert_status: false,
    reg_insert_user: false,
    reg_status: true,
    reg_user: false,
    reg_hash: false,
    reg_delete: false,
    cred_insert: false,
    cred_changed: false,
    user_insert: false,
    mail_insert: false,
    mail_select: false,
    // 0072: yalnız yayın ve medya olayı ekler (tetikleyici); gönderim olayı yazamaz.
    outbox_insert: true,
    admin_reset_fn: true,
    admin_complete_fn: true,
    admin_reg_password_fn: true,
    other_reg_password_fn: false,
    admin_mail_fn: true,
    public_reset_fn: false,
    public_complete_fn: false,
    public_mail_fn: false,
    api_mail_fn: false,
    worker_reset_fn: false,
    api_reset: false,
    api_reg: false,
    worker_reset: false,
    worker_reg_delete: false,
    worker_step: true,
    worker_step_0064: false,
    public_step_0064: false,
    admin_step: false,
  });
  // Panel rolüyle gerçek bağlantı: kutulara ve hesaba doğrudan yazamaz, başka şablonu kuyruğa koyamaz.
  const hmacLit = `decode(repeat('7c', 32), 'hex')`;
  await assert.rejects(
    query(adminUrl, `INSERT INTO notifications.email_outbox (id, category, to_address_hmac, template_code, template_version) VALUES (uuidv7(), 'security', ${hmacLit}, 'login_code', '1')`),
    /permission denied/,
  );
  await assert.rejects(
    query(adminUrl, `INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload) VALUES (uuidv7(), 'email', uuidv7(), 'email.queued', 1, '{}')`),
    /permission denied/,
  );
  await assert.rejects(query(adminUrl, `INSERT INTO identity.admin_local_credential (admin_user_id, username, password_hash) VALUES (uuidv7(), 'x-${run}', 'x')`), /permission denied/);
  await assert.rejects(query(adminUrl, 'SELECT token_hash FROM identity.admin_registration LIMIT 1'), /permission denied/);
  await assert.rejects(
    query(adminUrl, `SELECT identity.admin_enqueue_email(uuidv7(), 'login_code', 'ada@example.test', ${hmacLit}, 10, NULL, NULL, NULL, 'admin-code-${run}', NULL, NULL)`),
    /not an admin security email/,
  );
  await assert.rejects(query(workerUrl, 'SELECT 1 FROM identity.admin_registration LIMIT 1'), /permission denied/);
  await assert.rejects(query(workerUrl, `SELECT platform.retention_step_0064('admin_password_attempt', 10)`), /permission denied/);
  assert.equal(typeof (await query<{ n: number }>(workerUrl, `SELECT platform.retention_step('admin_registration', 10) AS n`))[0]?.n, 'number');

  // 10. Geri alma: tablolar, fonksiyonlar ve tetikleyiciler gider; saklama adımı 0064'e döner ve worker onu çağırır; yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 65).length);
  const [back] = await query<Record<string, string | number | boolean | null>>(
    migratorUrl,
    `SELECT to_regclass('identity.admin_password_reset')::text AS reset, to_regclass('identity.admin_registration')::text AS reg,
            to_regprocedure('identity.admin_reset_password(bytea,text)')::text AS reset_fn,
            to_regprocedure('identity.admin_complete_registration(bytea)')::text AS complete_fn,
            to_regprocedure('identity.admin_enqueue_email(uuid,text,text,bytea,integer,bytea,bytea,integer,text,text,text)')::text AS mail_fn,
            to_regprocedure('platform.retention_step_0064(text,integer)')::text AS step_0064,
            array_length(platform.retention_steps(), 1) AS n,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker`,
  );
  assert.deepEqual(back, { reset: null, reg: null, reset_fn: null, complete_fn: null, mail_fn: null, step_0064: null, n: 23, worker: true });
  assert.equal(typeof (await query<{ n: number }>(workerUrl, `SELECT platform.retention_step('admin_password_attempt', 10) AS n`))[0]?.n, 'number');
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  const [again] = await query<{ n: number; worker_inner: boolean }>(
    migratorUrl,
    `SELECT array_length(platform.retention_steps(), 1) AS n,
            has_function_privilege('app_worker', 'platform.retention_step_0064(text,integer)', 'EXECUTE') AS worker_inner`,
  );
  assert.deepEqual(again, { n: 40, worker_inner: false });
});

test('Panelde telefonla giriş (0066; AUT-01, AUT-02, RES-01, AZ-05, LOG-02, DAT-01): numara yalnız yerel hesaba, hesap ve numara başına bir; kod girişimi yalnız numarası bağlı hesaba, 5 dakika, hesap başına tek bekleyen, en çok 5 yanlış, biten girişim değişmez, süresi geçen tamamlanmaz; numara değişince ya da silinince bekleyen girişim kapanır; biletin birinci adımı değişmez; SMS yalnız fonksiyonla, yalnız bekleyen girişimin bağlı numarasına ve etkin hesaba; saklama 1 gün; panel rolü numara ve kutu yazamaz, worker yalnız kutuyu okur ve durum yazar; geri alınır', async () => {
  const run = Date.now().toString(36);
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  const one = async <T extends pg.QueryResultRow>(sql: string): Promise<T> => (await c.query<T>(sql)).rows[0] as T;
  const fail = async (sql: string): Promise<string> => {
    await c.query('SAVEPOINT s');
    try {
      await c.query(sql);
      await c.query('RELEASE SAVEPOINT s');
      return 'ok';
    } catch (err) {
      await c.query('ROLLBACK TO SAVEPOINT s');
      const e = err as { code?: string; message?: string; constraint?: string };
      return `${e.code ?? 'err'}:${e.constraint ?? e.message ?? ''}`;
    }
  };
  const LOCAL = 'urn:travel:admin-local';
  const user = async (label: string, issuer = LOCAL) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
         VALUES ('${issuer}', 'p66-${label}-${run}', 'p66.${label}.${run}@example.test', '${label}') RETURNING id`,
      )
    ).id;
  // Her test çalıştırmasında başka numara: birim aralığı 10 hane, çalıştırma başına farklı.
  const base = 5_000_000_000 + (Date.now() % 900_000_000);
  let seq = 0;
  const number = () => `+90${base + seq++}`;
  let byte = 16;
  const digest = () => `decode('${(byte++).toString(16).padStart(2, '0').repeat(32)}', 'hex')`;
  const challenge = (userId: string, extra: { cols?: string; vals?: string; expires?: string } = {}) =>
    `INSERT INTO identity.admin_phone_challenge (id, admin_user_id, challenge_hash, code_hash, expires_at${extra.cols ?? ''})
     VALUES (uuidv7(), '${userId}', ${digest()}, ${digest()}, ${extra.expires ?? `now() + interval '5 minutes'`}${extra.vals ?? ''}) RETURNING id`;
  const statusOf = async (id: string) => (await one<{ status: string }>(`SELECT status FROM identity.admin_phone_challenge WHERE id = '${id}'`)).status;
  const sealed = `decode(repeat('5a', 49), 'hex'), decode(repeat('6b', 40), 'hex'), 1`;
  const enqueue = (smsId: string, challengeId: string, secret = sealed) =>
    `SELECT identity.admin_enqueue_sms('${smsId}', '${challengeId}', ${secret}, 'req-p66', NULL)`;
  try {
    await c.query('BEGIN');
    const selin = await user('selin');
    const deniz = await user('deniz');
    const mert = await user('mert');
    const sso = await user('sso', 'https://idp.example.test');
    const selinPhone = number();

    // 1. Numara: yalnız yerel hesaba (TOTP yalnız yerelde, 0064); E.164; hesap ve numara başına bir; sahip değişmez.
    assert.match(await fail(`INSERT INTO identity.admin_phone (admin_user_id, phone_e164) VALUES ('${sso}', '${number()}')`), /^55000:phone login requires a local admin account/);
    for (const bad of ['905550000000', '+05550000000', '+90 555 000 00 00', '+9055', '+9055500000000000']) {
      assert.match(await fail(`INSERT INTO identity.admin_phone (admin_user_id, phone_e164) VALUES ('${selin}', '${bad}')`), /^23514:admin_phone_number_ck/, bad);
    }
    await c.query(`INSERT INTO identity.admin_phone (admin_user_id, phone_e164) VALUES ('${selin}', '${selinPhone}')`);
    assert.match(await fail(`INSERT INTO identity.admin_phone (admin_user_id, phone_e164) VALUES ('${deniz}', '${selinPhone}')`), /^23505:admin_phone_number_uq/);
    assert.match(await fail(`INSERT INTO identity.admin_phone (admin_user_id, phone_e164) VALUES ('${selin}', '${number()}')`), /^23505:admin_phone_pk/);
    assert.match(await fail(`UPDATE identity.admin_phone SET admin_user_id = '${deniz}' WHERE admin_user_id = '${selin}'`), /^55000:admin phone owner is immutable/);
    await c.query(`INSERT INTO identity.admin_phone (admin_user_id, phone_e164) VALUES ('${deniz}', '${number()}')`);

    // 2. Kod girişimi: numarası bağlı hesaba; bekleyen başlar; en çok 5 dakika; 32 baytlık özetler; hesap başına tek bekleyen.
    assert.match(await fail(challenge(mert)), /^55000:phone challenge requires a bound phone/);
    assert.match(await fail(challenge(selin, { cols: ', failed_count', vals: ', 1' })), /^55000:admin phone challenge must start pending/);
    assert.match(await fail(challenge(selin, { expires: `now() + interval '6 minutes'` })), /^23514:admin_phone_challenge_expiry_ck/);
    assert.match(
      await fail(`INSERT INTO identity.admin_phone_challenge (id, admin_user_id, challenge_hash, code_hash, expires_at)
                  VALUES (uuidv7(), '${selin}', decode(repeat('01', 31), 'hex'), ${digest()}, now() + interval '5 minutes')`),
      /^23514:admin_phone_challenge_hash_ck/,
    );
    const c1 = (await one<{ id: string }>(challenge(selin))).id;
    assert.match(await fail(challenge(selin)), /^23505:admin_phone_challenge_pending_uq/);
    const set = (id: string, change: string) => `UPDATE identity.admin_phone_challenge SET ${change} WHERE id = '${id}'`;
    assert.match(await fail(set(c1, `code_hash = ${digest()}`)), /^55000:admin phone challenge binding is immutable/);
    assert.match(await fail(set(c1, `expires_at = expires_at + interval '1 second'`)), /^55000:admin phone challenge binding is immutable/);
    assert.match(await fail(set(c1, `admin_user_id = '${deniz}'`)), /^55000:admin phone challenge binding is immutable/);
    assert.match(await fail(set(c1, 'failed_count = 2')), /^55000:admin phone challenge counter only moves one step forward/);
    //    Dört yanlış girişim açık bırakır; beşinci girişimi kapatmadan yazılamaz (AUT-02).
    for (let i = 1; i <= 4; i++) await c.query(set(c1, `failed_count = ${i}`));
    assert.match(await fail(set(c1, 'failed_count = 5')), /^23514:admin_phone_challenge_limit_ck/);
    await c.query(set(c1, `failed_count = 5, status = 'failed', finished_at = now()`));
    assert.match(await fail(set(c1, `status = 'pending', finished_at = NULL, failed_count = 5`)), /^55000:admin phone challenge is finished/);
    //    Süresi geçen girişim tamamlanmaz (uygulama hatasıyla bile).
    const late = (
      await one<{ id: string }>(challenge(selin, { cols: ', created_at', vals: `, now() - interval '10 minutes'`, expires: `now() - interval '6 minutes'` }))
    ).id;
    assert.match(await fail(set(late, `status = 'completed', finished_at = now()`)), /^55000:admin phone challenge is expired/);
    await c.query(set(late, `status = 'superseded', finished_at = now()`));

    // 3. Numara değişince ve silinince bekleyen girişim aynı transaction'da kapanır.
    const c2 = (await one<{ id: string }>(challenge(selin))).id;
    await c.query(`UPDATE identity.admin_phone SET verified_at = now() WHERE admin_user_id = '${selin}'`);
    assert.equal(await statusOf(c2), 'pending', 'numara değişmeden kapanmaz');
    await c.query(`UPDATE identity.admin_phone SET phone_e164 = '${number()}' WHERE admin_user_id = '${selin}'`);
    assert.equal(await statusOf(c2), 'failed');
    const c3 = (await one<{ id: string }>(challenge(deniz))).id;
    await c.query(`DELETE FROM identity.admin_phone WHERE admin_user_id = '${deniz}'`);
    assert.equal(await statusOf(c3), 'failed');
    assert.match(await fail(challenge(deniz)), /^55000:phone challenge requires a bound phone/);

    // 4. Biletin birinci adımı: var olan biletler şifre; yalnız pwd ya da sms; değişmez.
    const ticket = (factor: string | null) =>
      `INSERT INTO identity.admin_password_attempt (id, admin_user_id, binding_hash, stage, expires_at${factor === null ? '' : ', first_factor'})
       VALUES (uuidv7(), '${selin}', ${digest()}, 'totp', now() + interval '10 minutes'${factor === null ? '' : `, '${factor}'`}) RETURNING id, first_factor`;
    const t1 = await one<{ id: string; first_factor: string }>(ticket(null));
    assert.equal(t1.first_factor, 'pwd');
    assert.match(await fail(ticket('otp')), /^23514:admin_password_attempt_factor_ck/);
    const t2 = await one<{ id: string; first_factor: string }>(ticket('sms'));
    assert.equal(t2.first_factor, 'sms');
    assert.match(await fail(`UPDATE identity.admin_password_attempt SET first_factor = 'pwd' WHERE id = '${t2.id}'`), /^55000:admin password attempt binding is immutable/);

    // 5. SMS kutusu yalnız fonksiyonla: biçim dışı argüman; bekleyen olmayan, süresi geçmiş, devre dışı hesabın girişimi reddedilir.
    const live = (await one<{ id: string }>(challenge(selin))).id;
    const smsId = (await one<{ id: string }>('SELECT uuidv7() AS id')).id;
    assert.match(await fail(`SELECT identity.admin_enqueue_sms('${smsId}', '${live}', NULL, NULL, NULL, NULL, NULL)`), /^22023:/);
    assert.match(await fail(enqueue(smsId, live, `decode(repeat('5a', 257), 'hex'), decode(repeat('6b', 40), 'hex'), 1`)), /^22023:/);
    assert.match(await fail(enqueue(smsId, c1)), /^55000:recipient is not a pending phone challenge/);
    assert.match(await fail(enqueue(smsId, late)), /^55000:recipient is not a pending phone challenge/);
    assert.match(await fail(enqueue(smsId, (await one<{ id: string }>('SELECT uuidv7() AS id')).id)), /^55000:recipient is not a pending phone challenge/);
    //    Alıcı çağırandan değil, girişimin hesabına bağlı numaradan; son geçerlilik girişiminkiyle aynı an; olay aynı transaction'da.
    await c.query(enqueue(smsId, live));
    const row = await one<Record<string, unknown>>(
      `SELECT s.to_number = p.phone_e164 AS to_bound, s.template_code, s.template_version, s.payload, s.status, s.attempts,
              s.not_after = ch.expires_at AS same_expiry, s.secret_payload_ciphertext IS NOT NULL AS sealed,
              (SELECT count(*)::int FROM platform.outbox o WHERE o.event_type = 'sms.queued' AND o.aggregate_id = s.id
                 AND o.payload = jsonb_build_object('smsOutboxId', s.id::text) AND o.metadata ->> 'requestId' = 'req-p66') AS events
         FROM notifications.sms_outbox s, identity.admin_phone p, identity.admin_phone_challenge ch
        WHERE s.id = '${smsId}' AND p.admin_user_id = '${selin}' AND ch.id = '${live}'`,
    );
    assert.deepEqual(row, {
      to_bound: true,
      template_code: 'admin_login_code',
      template_version: '1',
      payload: { validMinutes: 5 },
      status: 'queued',
      attempts: 0,
      same_expiry: true,
      sealed: true,
      events: 1,
    });
    assert.match(await fail(enqueue(smsId, live)), /^23505:sms_outbox_pk/);
    await c.query(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'test' WHERE id = '${selin}'`);
    assert.match(await fail(enqueue((await one<{ id: string }>('SELECT uuidv7() AS id')).id, live)), /^55000:recipient is not a pending phone challenge/);
    //    Kutu kısıtları: son durumda gizli yük kalmaz; bitiş ve gönderim zamanı durumla birlikte; tek şablon.
    const setSms = (change: string) => `UPDATE notifications.sms_outbox SET ${change} WHERE id = '${smsId}'`;
    assert.match(await fail(setSms(`status = 'sent', sent_at = now(), finished_at = now()`)), /^23514:sms_outbox_secret_terminal_ck/);
    assert.match(await fail(setSms(`status = 'failed', secret_payload_ciphertext = NULL, secret_wrapped_dek = NULL, secret_key_version = NULL`)), /^23514:sms_outbox_finished_ck/);
    assert.match(await fail(setSms(`secret_wrapped_dek = NULL`)), /^23514:sms_outbox_secret_ck/);
    assert.match(await fail(setSms(`template_code = 'login_code'`)), /^23514:sms_outbox_template_ck/);
    assert.match(await fail(setSms(`last_error_code = 'Sağlayıcı yok'`)), /^23514:sms_outbox_error_ck/);
    await c.query(setSms(`status = 'failed', last_error_code = 'provider_missing', finished_at = now(), secret_payload_ciphertext = NULL, secret_wrapped_dek = NULL, secret_key_version = NULL`));

    // 6. Saklama: süresinden 1 günden önce geçen girişim ve SMS satırı silinir, yenisi kalır; grup sınırı; öteki adımlar 0065'te.
    const steps = (await one<{ steps: string[] }>('SELECT platform.retention_steps() AS steps')).steps;
    // 0068 bir adım daha ekler (Google / Apple girişimi).
    assert.equal(steps.length, 40);
    assert.deepEqual(steps.slice(25, 27), ['admin_phone_challenge', 'sms_outbox']);
    assert.equal(new Set(steps).size, steps.length);
    for (const step of ['admin_phone_challenge', 'sms_outbox']) {
      assert.match(await fail(`SELECT platform.retention_step('${step}', 0)`), /^22023:/);
      assert.match(await fail(`SELECT platform.retention_step('${step}', 5001)`), /^22023:/);
    }
    await c.query('ALTER TABLE identity.admin_phone_challenge DISABLE TRIGGER admin_phone_challenge_guard');
    await c.query(`UPDATE identity.admin_phone_challenge SET created_at = now() - interval '2 days', expires_at = now() - interval '2 days' + interval '5 minutes' WHERE id IN ('${c1}', '${late}')`);
    await c.query('ALTER TABLE identity.admin_phone_challenge ENABLE TRIGGER admin_phone_challenge_guard');
    await c.query(setSms(`created_at = now() - interval '2 days', not_after = now() - interval '2 days' + interval '5 minutes'`));
    assert.equal((await one<{ n: number }>(`SELECT platform.retention_step('admin_phone_challenge', 1) AS n`)).n, 1);
    assert.ok((await one<{ n: number }>(`SELECT platform.retention_step('admin_phone_challenge', 5000) AS n`)).n >= 1);
    assert.ok((await one<{ n: number }>(`SELECT platform.retention_step('sms_outbox', 5000) AS n`)).n >= 1);
    assert.equal((await c.query(`SELECT 1 FROM identity.admin_phone_challenge WHERE id IN ('${c1}', '${late}')`)).rowCount, 0);
    assert.equal((await c.query(`SELECT 1 FROM identity.admin_phone_challenge WHERE id IN ('${c2}', '${live}')`)).rowCount, 2);
    assert.equal((await c.query(`SELECT 1 FROM notifications.sms_outbox WHERE id = '${smsId}'`)).rowCount, 0);
    //    Numara girişimle gitmez; 0065 adımları iç fonksiyondan çalışır.
    assert.equal((await c.query(`SELECT 1 FROM identity.admin_phone WHERE admin_user_id = '${selin}'`)).rowCount, 1);
    assert.equal(typeof (await one<{ n: number }>(`SELECT platform.retention_step('admin_registration', 10) AS n`)).n, 'number');
    assert.match(await fail(`SELECT platform.retention_step('no_such_step', 10)`), /unknown retention step/);
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }

  // 7. Yetkiler (AZ-05): panel süreci numarayı okur ama yazamaz; girişimi açar ve kapatır, kod özetini ve bağlantıyı
  //    değiştiremez; biletin birinci adımını yazar; SMS ve olay kutusuna doğrudan yazamaz, kutuyu okuyamaz; yalnız
  //    fonksiyonu çağırır. api ve worker numarayı ve girişimi göremez; worker yalnız kutuyu okur ve durum yazar.
  const [priv] = await query<Record<string, boolean>>(
    migratorUrl,
    `SELECT has_table_privilege('app_admin', 'identity.admin_phone', 'SELECT') AS phone_select,
            has_table_privilege('app_admin', 'identity.admin_phone', 'INSERT') AS phone_insert,
            has_table_privilege('app_admin', 'identity.admin_phone', 'UPDATE') AS phone_update,
            has_table_privilege('app_admin', 'identity.admin_phone', 'DELETE') AS phone_delete,
            has_table_privilege('app_admin', 'identity.admin_phone_challenge', 'SELECT') AS ch_select,
            has_column_privilege('app_admin', 'identity.admin_phone_challenge', 'code_hash', 'INSERT') AS ch_insert,
            has_column_privilege('app_admin', 'identity.admin_phone_challenge', 'status', 'INSERT') AS ch_insert_status,
            has_column_privilege('app_admin', 'identity.admin_phone_challenge', 'created_at', 'INSERT') AS ch_insert_created,
            has_column_privilege('app_admin', 'identity.admin_phone_challenge', 'status', 'UPDATE') AS ch_status,
            has_column_privilege('app_admin', 'identity.admin_phone_challenge', 'failed_count', 'UPDATE') AS ch_count,
            has_column_privilege('app_admin', 'identity.admin_phone_challenge', 'code_hash', 'UPDATE') AS ch_code,
            has_column_privilege('app_admin', 'identity.admin_phone_challenge', 'expires_at', 'UPDATE') AS ch_expiry,
            has_table_privilege('app_admin', 'identity.admin_phone_challenge', 'DELETE') AS ch_delete,
            has_column_privilege('app_admin', 'identity.admin_password_attempt', 'first_factor', 'INSERT') AS ticket_factor,
            has_column_privilege('app_admin', 'identity.admin_password_attempt', 'first_factor', 'UPDATE') AS ticket_factor_update,
            has_table_privilege('app_admin', 'notifications.sms_outbox', 'SELECT') AS sms_select,
            has_table_privilege('app_admin', 'notifications.sms_outbox', 'INSERT') AS sms_insert,
            has_function_privilege('app_admin', 'identity.admin_enqueue_sms(uuid,uuid,bytea,bytea,integer,text,text)', 'EXECUTE') AS admin_sms_fn,
            has_function_privilege('public', 'identity.admin_enqueue_sms(uuid,uuid,bytea,bytea,integer,text,text)', 'EXECUTE') AS public_sms_fn,
            has_function_privilege('app_api', 'identity.admin_enqueue_sms(uuid,uuid,bytea,bytea,integer,text,text)', 'EXECUTE') AS api_sms_fn,
            has_function_privilege('app_worker', 'identity.admin_enqueue_sms(uuid,uuid,bytea,bytea,integer,text,text)', 'EXECUTE') AS worker_sms_fn,
            has_function_privilege('public', 'identity.admin_phone_changed_close()', 'EXECUTE') AS public_close_fn,
            has_table_privilege('app_api', 'identity.admin_phone', 'SELECT') AS api_phone,
            has_table_privilege('app_api', 'notifications.sms_outbox', 'SELECT') AS api_sms,
            has_table_privilege('app_worker', 'identity.admin_phone', 'SELECT') AS worker_phone,
            has_table_privilege('app_worker', 'identity.admin_phone_challenge', 'SELECT') AS worker_ch,
            has_table_privilege('app_worker', 'notifications.sms_outbox', 'SELECT') AS worker_sms_select,
            has_table_privilege('app_worker', 'notifications.sms_outbox', 'INSERT') AS worker_sms_insert,
            has_table_privilege('app_worker', 'notifications.sms_outbox', 'DELETE') AS worker_sms_delete,
            has_column_privilege('app_worker', 'notifications.sms_outbox', 'status', 'UPDATE') AS worker_sms_status,
            has_column_privilege('app_worker', 'notifications.sms_outbox', 'to_number', 'UPDATE') AS worker_sms_number,
            has_column_privilege('app_worker', 'notifications.sms_outbox', 'not_after', 'UPDATE') AS worker_sms_expiry,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker_step,
            has_function_privilege('app_worker', 'platform.retention_step_0065(text,integer)', 'EXECUTE') AS worker_step_0065,
            has_function_privilege('public', 'platform.retention_step_0065(text,integer)', 'EXECUTE') AS public_step_0065,
            has_function_privilege('app_admin', 'platform.retention_step(text,integer)', 'EXECUTE') AS admin_step`,
  );
  assert.deepEqual(priv, {
    phone_select: true,
    phone_insert: false,
    phone_update: false,
    phone_delete: false,
    ch_select: true,
    ch_insert: true,
    ch_insert_status: false,
    ch_insert_created: false,
    ch_status: true,
    ch_count: true,
    ch_code: false,
    ch_expiry: false,
    ch_delete: false,
    ticket_factor: true,
    ticket_factor_update: false,
    sms_select: false,
    sms_insert: false,
    admin_sms_fn: true,
    public_sms_fn: false,
    api_sms_fn: false,
    worker_sms_fn: false,
    public_close_fn: false,
    api_phone: false,
    api_sms: false,
    worker_phone: false,
    worker_ch: false,
    worker_sms_select: true,
    worker_sms_insert: false,
    worker_sms_delete: false,
    worker_sms_status: true,
    worker_sms_number: false,
    worker_sms_expiry: false,
    worker_step: true,
    worker_step_0065: false,
    public_step_0065: false,
    admin_step: false,
  });
  //    Gerçek bağlantılarla: panel kutuya ve olay kutusuna yazamaz, numara bağlayamaz; worker numarayı okuyamaz.
  await assert.rejects(
    query(adminUrl, `INSERT INTO notifications.sms_outbox (id, to_number, template_code, not_after) VALUES (uuidv7(), '+905550000000', 'admin_login_code', now() + interval '1 minute')`),
    /permission denied/,
  );
  await assert.rejects(
    query(adminUrl, `INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload) VALUES (uuidv7(), 'sms', uuidv7(), 'sms.queued', 1, '{}')`),
    /permission denied/,
  );
  await assert.rejects(query(adminUrl, `INSERT INTO identity.admin_phone (admin_user_id, phone_e164) VALUES (uuidv7(), '+905550000000')`), /permission denied/);
  await assert.rejects(query(adminUrl, `SELECT identity.admin_enqueue_sms(uuidv7(), uuidv7(), ${`decode(repeat('5a', 49), 'hex'), decode(repeat('6b', 40), 'hex'), 1`}, NULL, NULL)`), /not a pending phone challenge/);
  await assert.rejects(query(workerUrl, 'SELECT 1 FROM identity.admin_phone LIMIT 1'), /permission denied/);
  await assert.rejects(query(workerUrl, `SELECT platform.retention_step_0065('admin_registration', 10)`), /permission denied/);
  assert.equal(typeof (await query<{ n: number }>(workerUrl, `SELECT platform.retention_step('sms_outbox', 10) AS n`))[0]?.n, 'number');

  // 8. Geri alma: tablolar, fonksiyonlar, tetikleyiciler ve sütun gider; saklama adımı 0065'e döner ve worker onu çağırır;
  //    yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 66).length);
  const [back] = await query<Record<string, string | number | boolean | null>>(
    migratorUrl,
    `SELECT to_regclass('identity.admin_phone')::text AS phone, to_regclass('identity.admin_phone_challenge')::text AS ch,
            to_regclass('notifications.sms_outbox')::text AS sms,
            to_regprocedure('identity.admin_enqueue_sms(uuid,uuid,bytea,bytea,integer,text,text)')::text AS sms_fn,
            to_regprocedure('identity.admin_phone_changed_close()')::text AS close_fn,
            to_regprocedure('platform.retention_step_0065(text,integer)')::text AS step_0065,
            (SELECT count(*)::int FROM information_schema.columns
              WHERE table_schema = 'identity' AND table_name = 'admin_password_attempt' AND column_name = 'first_factor') AS factor,
            array_length(platform.retention_steps(), 1) AS n,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker`,
  );
  assert.deepEqual(back, { phone: null, ch: null, sms: null, sms_fn: null, close_fn: null, step_0065: null, factor: 0, n: 25, worker: true });
  assert.equal(typeof (await query<{ n: number }>(workerUrl, `SELECT platform.retention_step('admin_registration', 10) AS n`))[0]?.n, 'number');
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  const [again] = await query<{ n: number; worker_inner: boolean }>(
    migratorUrl,
    `SELECT array_length(platform.retention_steps(), 1) AS n,
            has_function_privilege('app_worker', 'platform.retention_step_0065(text,integer)', 'EXECUTE') AS worker_inner`,
  );
  assert.deepEqual(again, { n: 40, worker_inner: false });
});

test('Giriş sağlayıcıları (0067; ADM-16; KEY-01, AZ-05, LOG-01, DAT-01): üç sabit satır, eklenmez ve silinmez; sağlayıcı adı değişmez, sürüm her yazmada tam bir artar; zarf üç parça birlikte; açık sağlayıcının sırrı var; panel okur ve yalnız izinli sütunları yazar; worker tabloyu göremez, yalnız SMS satırını fonksiyonla okur; deneme SMS\'i yalnız oturumdaki admin rolündeki kişinin bağlı numarasına, yeniden doğrulamayla, gizli yüksüz; geri alınır', async () => {
  const run = Date.now().toString(36);
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  const one = async <T extends pg.QueryResultRow>(sql: string): Promise<T> => (await c.query<T>(sql)).rows[0] as T;
  const fail = async (sql: string): Promise<string> => {
    await c.query('SAVEPOINT s');
    try {
      await c.query(sql);
      await c.query('RELEASE SAVEPOINT s');
      return 'ok';
    } catch (err) {
      await c.query('ROLLBACK TO SAVEPOINT s');
      const e = err as { code?: string; message?: string; constraint?: string };
      return `${e.code ?? 'err'}:${e.constraint ?? e.message ?? ''}`;
    }
  };
  const LOCAL = 'urn:travel:admin-local';
  const user = async (label: string) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
         VALUES ('${LOCAL}', 'p67-${label}-${run}', 'p67.${label}.${run}@example.test', '${label}') RETURNING id`,
      )
    ).id;
  let tokenByte = 0x31;
  const session = async (userId: string, reauth: boolean) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at, last_reauth_at)
         VALUES (decode(repeat('${(tokenByte++).toString(16)}', 32), 'hex'), '${userId}', '{pwd,mfa}', NULL, now(), now() + interval '30 minutes',
                 now() + interval '8 hours', ${reauth ? 'now()' : 'NULL'}) RETURNING id`,
      )
    ).id;
  const number = `+90${5_000_000_000 + (Date.now() % 900_000_000)}`;
  const enqueue = (smsId: string, sessionId: string) => `SELECT identity.admin_enqueue_test_sms('${smsId}', '${sessionId}', 'req-p67', NULL)`;
  const sealed = `secret_ciphertext = decode(repeat('5a', 40), 'hex'), secret_wrapped_dek = decode(repeat('6b', 40), 'hex'), secret_key_version = 1`;
  try {
    await c.query('BEGIN');
    // 1. Üç satır, sıra ve varsayılanlar; satır eklenmez (ad listesi), sağlayıcı adı ve sürüm kuralı.
    const rows = await c.query<{ provider: string; enabled: boolean; version: number; settings: unknown }>(
      `SELECT provider, enabled, version, settings FROM platform.login_provider ORDER BY provider`,
    );
    assert.deepEqual(rows.rows.map((r) => r.provider), ['apple', 'google', 'sms']);
    assert.ok(rows.rows.every((r) => r.enabled === false && r.version >= 1));
    assert.match(await fail(`INSERT INTO platform.login_provider (provider) VALUES ('facebook')`), /^23514:login_provider_name_ck/);
    assert.match(await fail(`INSERT INTO platform.login_provider (provider) VALUES ('sms')`), /^23505:login_provider_pk/);
    const v = (await one<{ version: number }>(`SELECT version FROM platform.login_provider WHERE provider = 'sms'`)).version;
    assert.match(await fail(`UPDATE platform.login_provider SET provider = 'apple', version = version + 1 WHERE provider = 'google'`), /^55000:login provider name is immutable/);
    assert.match(await fail(`UPDATE platform.login_provider SET enabled = false WHERE provider = 'sms'`), /^55000:login provider version must advance by one/);
    assert.match(await fail(`UPDATE platform.login_provider SET version = version + 2 WHERE provider = 'sms'`), /^55000:login provider version must advance by one/);
    // 2. Zarf üç parça birlikte; açık sağlayıcının sırrı var; ayar nesne ve boyut sınırlı; yazan kişi ve zaman birlikte.
    assert.match(await fail(`UPDATE platform.login_provider SET version = version + 1, secret_key_version = 1 WHERE provider = 'sms'`), /^23514:login_provider_secret_ck/);
    assert.match(await fail(`UPDATE platform.login_provider SET version = version + 1, enabled = true WHERE provider = 'sms'`), /^23514:login_provider_enabled_ck/);
    assert.match(await fail(`UPDATE platform.login_provider SET version = version + 1, settings = '[]' WHERE provider = 'sms'`), /^23514:login_provider_settings_ck/);
    assert.match(
      await fail(`UPDATE platform.login_provider SET version = version + 1, settings = jsonb_build_object('x', repeat('a', 3000)) WHERE provider = 'sms'`),
      /^23514:login_provider_settings_ck/,
    );
    assert.match(await fail(`UPDATE platform.login_provider SET version = version + 1, updated_at = now() WHERE provider = 'sms'`), /^23514:login_provider_updated_ck/);
    const deniz = await user('deniz');
    assert.equal(
      await fail(`UPDATE platform.login_provider SET version = version + 1, enabled = true, ${sealed}, updated_by = '${deniz}', updated_at = now(),
                    settings = '{"provider": "netgsm", "sender": "BIREZERVE"}' WHERE provider = 'sms'`),
      'ok',
    );
    assert.equal((await one<{ version: number }>(`SELECT version FROM platform.login_provider WHERE provider = 'sms'`)).version, v + 1);
    // 3. Deneme SMS'i: aktör oturumdan, admin rolü ve yeniden doğrulama; alıcı bağlı numara; gizli yük yok; olay kutusuna yazılır.
    const fresh = await session(deniz, true);
    const stale = await session(deniz, false);
    assert.match(await fail(enqueue(randomUUID(), fresh)), /^42501:not-admin/);
    await c.query(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${deniz}', 'admin', 'bootstrap')`);
    assert.match(await fail(enqueue(randomUUID(), stale)), /^42501:reauth-required/);
    assert.match(await fail(enqueue(randomUUID(), fresh)), /^55000:phone-missing/);
    await c.query(`INSERT INTO identity.admin_phone (admin_user_id, phone_e164) VALUES ('${deniz}', '${number}')`);
    const smsId = randomUUID();
    assert.equal(await fail(enqueue(smsId, fresh)), 'ok');
    const row = await one<Record<string, unknown>>(
      `SELECT to_number, template_code, template_version, payload, secret_payload_ciphertext IS NULL AS no_secret, status,
              not_after <= created_at + interval '10 minutes' AS short,
              (SELECT count(*)::int FROM platform.outbox o WHERE o.aggregate_id = s.id AND o.event_type = 'sms.queued') AS events
         FROM notifications.sms_outbox s WHERE id = '${smsId}'`,
    );
    assert.deepEqual(row, { to_number: number, template_code: 'admin_provider_test', template_version: '1', payload: {}, no_secret: true, status: 'queued', short: true, events: 1 });
    assert.match(await fail(enqueue(randomUUID(), randomUUID())), /^42501:not-admin/);
    assert.match(await fail(`SELECT identity.admin_enqueue_test_sms(NULL, '${fresh}', NULL, NULL)`), /^22023:/);
    // Deneme şablonu gizli yük taşıyamaz; giriş kodu şablonu eskisi gibi.
    assert.match(
      await fail(`INSERT INTO notifications.sms_outbox (id, to_number, template_code, not_after, secret_payload_ciphertext, secret_wrapped_dek, secret_key_version)
                  VALUES (uuidv7(), '${number}', 'admin_provider_test', now() + interval '1 minute', decode('aa', 'hex'), decode('bb', 'hex'), 1)`),
      /^23514:sms_outbox_template_ck/,
    );
    assert.match(
      await fail(`INSERT INTO notifications.sms_outbox (id, to_number, template_code, not_after) VALUES (uuidv7(), '${number}', 'marketing', now() + interval '1 minute')`),
      /^23514:sms_outbox_template_ck/,
    );
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }

  // 4. Yetkiler (gerçek bağlantılarla): panel okur ve izinli sütunları yazar, ekleyemez ve silemez; worker tabloyu
  //    göremez, fonksiyonla yalnız SMS satırını okur; PUBLIC ve api hiçbirini çalıştıramaz.
  const [perm] = await query<Record<string, boolean>>(
    migratorUrl,
    `SELECT has_table_privilege('app_admin', 'platform.login_provider', 'SELECT') AS admin_select,
            has_table_privilege('app_admin', 'platform.login_provider', 'INSERT') AS admin_insert,
            has_table_privilege('app_admin', 'platform.login_provider', 'DELETE') AS admin_delete,
            has_column_privilege('app_admin', 'platform.login_provider', 'secret_ciphertext', 'UPDATE') AS admin_secret,
            has_column_privilege('app_admin', 'platform.login_provider', 'provider', 'UPDATE') AS admin_provider,
            has_table_privilege('app_worker', 'platform.login_provider', 'SELECT') AS worker_select,
            has_table_privilege('app_api', 'platform.login_provider', 'SELECT') AS api_select,
            has_function_privilege('app_worker', 'platform.sms_provider_config()', 'EXECUTE') AS worker_fn,
            has_function_privilege('app_admin', 'platform.sms_provider_config()', 'EXECUTE') AS admin_fn,
            has_function_privilege('app_api', 'platform.sms_provider_config()', 'EXECUTE') AS api_fn,
            has_function_privilege('app_admin', 'identity.admin_enqueue_test_sms(uuid,uuid,text,text)', 'EXECUTE') AS admin_test_sms,
            has_function_privilege('app_worker', 'identity.admin_enqueue_test_sms(uuid,uuid,text,text)', 'EXECUTE') AS worker_test_sms,
            has_function_privilege('app_api', 'identity.admin_enqueue_test_sms(uuid,uuid,text,text)', 'EXECUTE') AS api_test_sms`,
  );
  assert.deepEqual(perm, {
    admin_select: true,
    admin_insert: false,
    admin_delete: false,
    admin_secret: true,
    admin_provider: false,
    worker_select: false,
    api_select: false,
    worker_fn: true,
    admin_fn: false,
    api_fn: false,
    admin_test_sms: true,
    worker_test_sms: false,
    api_test_sms: false,
  });
  await assert.rejects(query(workerUrl, 'SELECT provider FROM platform.login_provider'), /permission denied/);
  await assert.rejects(query(adminUrl, `DELETE FROM platform.login_provider WHERE provider = 'google'`), /permission denied/);
  await assert.rejects(query(adminUrl, `INSERT INTO platform.login_provider (provider) VALUES ('sms')`), /permission denied/);
  const viaFn = await query<Record<string, unknown>>(workerUrl, 'SELECT * FROM platform.sms_provider_config()');
  assert.equal(viaFn.length, 1);
  assert.deepEqual(Object.keys(viaFn[0] ?? {}).sort(), ['enabled', 'secret_ciphertext', 'secret_key_version', 'secret_wrapped_dek', 'settings', 'version']);

  // 5. Geri alma: tablo, fonksiyonlar ve deneme şablonu gider (deneme satırları silinir); yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 67).length);
  const [back] = await query<Record<string, string | null>>(
    migratorUrl,
    `SELECT to_regclass('platform.login_provider')::text AS t,
            to_regprocedure('platform.sms_provider_config()')::text AS f,
            to_regprocedure('identity.admin_enqueue_test_sms(uuid,uuid,text,text)')::text AS e,
            to_regprocedure('platform.login_provider_guard()')::text AS g,
            pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conname = 'sms_outbox_template_ck')) AS ck`,
  );
  assert.deepEqual(back, { t: null, f: null, e: null, g: null, ck: "CHECK (((template_code = 'admin_login_code'::text) AND (template_version = '1'::text)))" });
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  assert.equal((await query<{ n: number }>(migratorUrl, 'SELECT count(*)::int AS n FROM platform.login_provider'))[0]?.n, 3);
  assert.equal(
    (await query<{ worker_fn: boolean }>(migratorUrl, `SELECT has_function_privilege('app_worker', 'platform.sms_provider_config()', 'EXECUTE') AS worker_fn`))[0]?.worker_fn,
    true,
  );
});

test('Panelde Google ve Apple ile giriş (0068; ADM-16; AUT-01, TOK-03, AZ-05, DAT-01): girişim yalnız özetle, 10 dakika, tek yönlü; devir yalnız Apple\'da, 2 dakika, kimlik alanları yalnız devir beklerken dolu; süresi geçen girişim ilerlemez; bağ yalnız yerel hesaba, hesap ve sağlayıcı başına bir, değişmez, son giriş yalnız ileri; biletin birinci adımı google/apple; saklama 1 gün; panel yalnız izinli sütunları yazar, worker ve api göremez; geri alınır', async () => {
  const run = Date.now().toString(36);
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  const one = async <T extends pg.QueryResultRow>(sql: string): Promise<T> => (await c.query<T>(sql)).rows[0] as T;
  const fail = async (sql: string): Promise<string> => {
    await c.query('SAVEPOINT s');
    try {
      await c.query(sql);
      await c.query('RELEASE SAVEPOINT s');
      return 'ok';
    } catch (err) {
      await c.query('ROLLBACK TO SAVEPOINT s');
      const e = err as { code?: string; message?: string; constraint?: string };
      return `${e.code ?? 'err'}:${e.constraint ?? e.message ?? ''}`;
    }
  };
  const LOCAL = 'urn:travel:admin-local';
  const user = async (label: string, issuer = LOCAL) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
         VALUES ('${issuer}', 'p68-${label}-${run}', 'p68.${label}.${run}@example.test', '${label}') RETURNING id`,
      )
    ).id;
  const local = async (label: string) => {
    const id = await user(label);
    await c.query(`INSERT INTO identity.admin_local_credential (admin_user_id, username, password_hash) VALUES ('${id}', 'p68-${label}-${run}', '$argon2id$v=19$m=19456,t=2,p=1$${'A'.repeat(22)}$${'B'.repeat(43)}')`);
    return id;
  };
  let byte = 0x40;
  const digest = () => `decode('${(byte++ % 256).toString(16).padStart(2, '0').repeat(32)}', 'hex')`;
  const attempt = async (provider: 'google' | 'apple', expires = `now() + interval '10 minutes'`) =>
    (
      await one<{ id: string }>(
        `INSERT INTO identity.admin_social_attempt (id, provider, state_hash, binding_hash, nonce_hash, expires_at)
         VALUES (uuidv7(), '${provider}', ${digest()}, ${digest()}, ${digest()}, ${expires}) RETURNING id`,
      )
    ).id;
  const set = (id: string, change: string) => `UPDATE identity.admin_social_attempt SET ${change} WHERE id = '${id}'`;
  const verified = (handoff = `now() + interval '2 minutes'`) =>
    `status = 'verified', issuer = 'https://appleid.apple.com', subject = 'a-1', email = 'p68@example.test', email_verified = true,
     handoff_hash = ${digest()}, handoff_expires_at = ${handoff}`;
  const cleared = `issuer = NULL, subject = NULL, email = NULL, email_verified = NULL, handoff_hash = NULL, handoff_expires_at = NULL`;
  const statusOf = async (id: string) => (await one<{ status: string }>(`SELECT status FROM identity.admin_social_attempt WHERE id = '${id}'`)).status;

  await c.query('BEGIN');
  try {
    // 1. Girişim: yalnız `started` ile başlar; en çok 10 dakika; özetler 32 bayt; durum tek yönlü.
    assert.match(
      await fail(`INSERT INTO identity.admin_social_attempt (id, provider, state_hash, binding_hash, nonce_hash, expires_at, status)
                  VALUES (uuidv7(), 'google', ${digest()}, ${digest()}, ${digest()}, now() + interval '5 minutes', 'exchanged')`),
      /^55000:admin social attempt must start started/,
    );
    assert.match(
      await fail(`INSERT INTO identity.admin_social_attempt (id, provider, state_hash, binding_hash, nonce_hash, expires_at)
                  VALUES (uuidv7(), 'google', ${digest()}, ${digest()}, ${digest()}, now() + interval '11 minutes')`),
      /^23514:admin_social_attempt_expiry_ck/,
    );
    assert.match(
      await fail(`INSERT INTO identity.admin_social_attempt (id, provider, state_hash, binding_hash, nonce_hash, expires_at)
                  VALUES (uuidv7(), 'google', decode('aa', 'hex'), ${digest()}, ${digest()}, now() + interval '5 minutes')`),
      /^23514:admin_social_attempt_hash_ck/,
    );
    assert.match(
      await fail(`INSERT INTO identity.admin_social_attempt (id, provider, state_hash, binding_hash, nonce_hash, expires_at)
                  VALUES (uuidv7(), 'facebook', ${digest()}, ${digest()}, ${digest()}, now() + interval '5 minutes')`),
      /^23514:admin_social_attempt_provider_ck/,
    );
    const g = await attempt('google');
    assert.match(await fail(set(g, `status = 'completed', finished_at = now()`)), /^55000:admin social attempt status transition not allowed/);
    assert.match(await fail(set(g, `state_hash = ${digest()}`)), /^55000:admin social attempt binding is immutable/);
    assert.match(await fail(set(g, `binding_hash = ${digest()}`)), /^55000:admin social attempt binding is immutable/);
    assert.match(await fail(set(g, `expires_at = now() + interval '9 minutes'`)), /^55000:admin social attempt binding is immutable/);
    await c.query(set(g, `status = 'exchanged'`));
    // Devir yalnız Apple'da; Google kodu takastan sonra doğrudan sonuçlanır.
    assert.match(await fail(set(g, verified())), /^23514:admin_social_attempt_verified_ck/);
    await c.query(set(g, `status = 'completed', finished_at = now()`));
    assert.match(await fail(set(g, `status = 'failed'`)), /^55000:admin social attempt is finished/);

    // Apple: takas → devir (kimlik ve devir özeti birlikte) → sonuç (alanlar silinerek).
    const a = await attempt('apple');
    await c.query(set(a, `status = 'exchanged'`));
    assert.match(await fail(set(a, `status = 'completed', finished_at = now()`)), /^55000:admin social attempt status transition not allowed/);
    assert.match(await fail(set(a, verified(`now() + interval '3 minutes'`))), /^55000:admin social handoff lives at most two minutes/);
    assert.match(await fail(set(a, `status = 'verified', issuer = 'https://appleid.apple.com', subject = 'a-1', email_verified = true`)), /^23514:admin_social_attempt_result_ck/);
    await c.query(set(a, verified()));
    assert.match(await fail(set(a, `status = 'completed', finished_at = now()`)), /^23514:admin_social_attempt_result_ck/);
    await c.query(set(a, `status = 'completed', finished_at = now(), ${cleared}`));
    assert.equal(await statusOf(a), 'completed');
    // Süresi geçen devir sonuçlanmaz.
    const a2 = await attempt('apple');
    await c.query(set(a2, `status = 'exchanged'`));
    await c.query(set(a2, verified()));
    await c.query('ALTER TABLE identity.admin_social_attempt DISABLE TRIGGER admin_social_attempt_guard');
    await c.query(set(a2, `handoff_expires_at = now() - interval '1 second'`));
    await c.query('ALTER TABLE identity.admin_social_attempt ENABLE TRIGGER admin_social_attempt_guard');
    assert.match(await fail(set(a2, `status = 'completed', finished_at = now(), ${cleared}`)), /^55000:admin social handoff is expired/);
    await c.query(set(a2, `status = 'failed', finished_at = now(), ${cleared}`));
    // Süresi geçen girişim takasa geçmez; Google'da sonuçlanmaz.
    const old = await attempt('google');
    const oldEx = await attempt('google');
    await c.query(set(oldEx, `status = 'exchanged'`));
    await c.query('ALTER TABLE identity.admin_social_attempt DISABLE TRIGGER admin_social_attempt_guard');
    for (const id of [old, oldEx]) await c.query(set(id, `created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes'`));
    await c.query('ALTER TABLE identity.admin_social_attempt ENABLE TRIGGER admin_social_attempt_guard');
    assert.match(await fail(set(old, `status = 'exchanged'`)), /^55000:admin social attempt is expired/);
    assert.match(await fail(set(oldEx, `status = 'completed', finished_at = now()`)), /^55000:admin social attempt is expired/);
    await c.query(set(old, `status = 'failed', finished_at = now()`));
    // `state` özeti tek.
    const dup = (await one<{ h: string }>(`SELECT encode(state_hash, 'hex') AS h FROM identity.admin_social_attempt WHERE id = '${g}'`)).h;
    assert.match(
      await fail(`INSERT INTO identity.admin_social_attempt (id, provider, state_hash, binding_hash, nonce_hash, expires_at)
                  VALUES (uuidv7(), 'google', decode('${dup}', 'hex'), ${digest()}, ${digest()}, now() + interval '5 minutes')`),
      /^23505:admin_social_attempt_state_uq/,
    );

    // 2. Bağ: yalnız yerel hesaba; hesap ve sağlayıcı başına bir; değişmez; son giriş yalnız ileri.
    const deniz = await local('deniz');
    const sso = await user('sso', 'https://idp.example.test');
    const link = (userId: string, subject: string, provider = 'google', extra = '') =>
      `INSERT INTO identity.admin_external_identity (provider, issuer, subject, admin_user_id, email${extra === '' ? '' : ', last_login_at'})
       VALUES ('${provider}', 'https://accounts.google.com', '${subject}', '${userId}', 'p68@example.test'${extra === '' ? '' : `, ${extra}`})`;
    assert.match(await fail(link(sso, `s-${run}`)), /^55000:external identity requires a local admin account/);
    assert.match(await fail(link(deniz, `s-${run}`, 'google', 'now()')), /^55000:external identity starts without login/);
    assert.match(await fail(link(deniz, `s-${run}`, 'facebook')), /^23514:admin_external_identity_provider_ck/);
    await c.query(link(deniz, `s-${run}`));
    assert.match(await fail(link(deniz, `s2-${run}`)), /^23505:admin_external_identity_user_uq/);
    await c.query(link(deniz, `s-${run}`, 'apple'));
    const ext = (change: string) => `UPDATE identity.admin_external_identity SET ${change} WHERE admin_user_id = '${deniz}' AND provider = 'google'`;
    assert.match(await fail(ext(`email = 'baska@example.test'`)), /^55000:external identity link is immutable/);
    assert.match(await fail(ext(`admin_user_id = '${await local('ece')}'`)), /^55000:external identity link is immutable/);
    assert.match(await fail(ext(`subject = 'x'`)), /^55000:external identity link is immutable/);
    await c.query(ext(`last_login_at = now()`));
    assert.match(await fail(ext(`last_login_at = now() - interval '1 hour'`)), /^55000:external identity login time only moves forward/);
    assert.match(await fail(ext(`last_login_at = NULL`)), /^55000:external identity login time only moves forward/);

    // 3. Biletin birinci adımı google/apple olabilir.
    const factor = (await one<{ def: string }>(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'admin_password_attempt_factor_ck'`)).def;
    for (const f of ['pwd', 'sms', 'google', 'apple']) assert.ok(factor.includes(`'${f}'`), factor);

    // 4. Saklama: süresinden 1 günden önce geçen girişim silinir, yenisi kalır; grup sınırı; öteki adımlar 0066'da.
    const steps = (await one<{ steps: string[] }>('SELECT platform.retention_steps() AS steps')).steps;
    assert.equal(steps.length, 40);
    assert.deepEqual(steps.slice(-9), ['report_personal', 'consent_record', 'evidence_file', 'waitlist_stale', 'place_contact', 'deletion_record', 'retention_record', 'business_claim', 'place_member']); // 0093, 0095
    assert.equal(new Set(steps).size, steps.length);
    assert.ok(steps.includes('admin_social_attempt'));
    assert.match(await fail(`SELECT platform.retention_step('admin_social_attempt', 0)`), /^22023:/);
    assert.match(await fail(`SELECT platform.retention_step('admin_social_attempt', 5001)`), /^22023:/);
    await c.query('ALTER TABLE identity.admin_social_attempt DISABLE TRIGGER admin_social_attempt_guard');
    await c.query(set(old, `created_at = now() - interval '2 days', expires_at = now() - interval '2 days' + interval '5 minutes'`));
    await c.query('ALTER TABLE identity.admin_social_attempt ENABLE TRIGGER admin_social_attempt_guard');
    await c.query(`SELECT platform.retention_step('admin_social_attempt', 5000)`);
    const left = (await c.query<{ id: string }>(`SELECT id FROM identity.admin_social_attempt WHERE id IN ('${old}', '${g}', '${oldEx}')`)).rows.map((r) => r.id).sort();
    assert.deepEqual(left, [g, oldEx].sort());
    assert.equal(typeof (await one<{ n: number }>(`SELECT platform.retention_step('sms_outbox', 10) AS n`)).n, 'number');
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }

  // 5. Yetkiler: panel girişimi yalnız izinli sütunlarla yazar, silemez; bağı yazar ve siler ama değiştiremez; worker ve
  //    api iki tabloyu da göremez.
  const [perm] = await query<Record<string, boolean>>(
    migratorUrl,
    `SELECT has_table_privilege('app_admin', 'identity.admin_social_attempt', 'SELECT') AS admin_select,
            has_table_privilege('app_admin', 'identity.admin_social_attempt', 'DELETE') AS admin_delete,
            has_column_privilege('app_admin', 'identity.admin_social_attempt', 'state_hash', 'UPDATE') AS admin_update_state,
            has_column_privilege('app_admin', 'identity.admin_social_attempt', 'status', 'UPDATE') AS admin_update_status,
            has_column_privilege('app_admin', 'identity.admin_social_attempt', 'status', 'INSERT') AS admin_insert_status,
            has_table_privilege('app_admin', 'identity.admin_external_identity', 'DELETE') AS admin_unlink,
            has_column_privilege('app_admin', 'identity.admin_external_identity', 'email', 'UPDATE') AS admin_update_email,
            has_column_privilege('app_admin', 'identity.admin_external_identity', 'last_login_at', 'UPDATE') AS admin_update_login,
            has_table_privilege('app_worker', 'identity.admin_social_attempt', 'SELECT') AS worker_attempt,
            has_table_privilege('app_worker', 'identity.admin_external_identity', 'SELECT') AS worker_link,
            has_table_privilege('app_api', 'identity.admin_social_attempt', 'SELECT') AS api_attempt,
            has_table_privilege('app_api', 'identity.admin_external_identity', 'SELECT') AS api_link,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker_step,
            has_function_privilege('app_worker', 'platform.retention_step_0066(text,integer)', 'EXECUTE') AS worker_inner`,
  );
  assert.deepEqual(perm, {
    admin_select: true,
    admin_delete: false,
    admin_update_state: false,
    admin_update_status: true,
    admin_insert_status: false,
    admin_unlink: true,
    admin_update_email: false,
    admin_update_login: true,
    worker_attempt: false,
    worker_link: false,
    api_attempt: false,
    api_link: false,
    worker_step: true,
    worker_inner: false,
  });
  await assert.rejects(query(workerUrl, 'SELECT 1 FROM identity.admin_external_identity LIMIT 1'), /permission denied/);
  await assert.rejects(query(adminUrl, 'DELETE FROM identity.admin_social_attempt'), /permission denied/);

  // 6. Geri alma: tablolar ve fonksiyonlar gider, birinci adım kısıtı ve saklama adımı 0067 durumuna döner; yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 68).length);
  const [back] = await query<Record<string, string | number | boolean | null>>(
    migratorUrl,
    `SELECT to_regclass('identity.admin_social_attempt')::text AS attempt, to_regclass('identity.admin_external_identity')::text AS link,
            to_regprocedure('identity.admin_social_attempt_guard()')::text AS guard,
            to_regprocedure('platform.retention_step_0066(text,integer)')::text AS step_0066,
            pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conname = 'admin_password_attempt_factor_ck')) AS factor,
            array_length(platform.retention_steps(), 1) AS n,
            has_function_privilege('app_worker', 'platform.retention_step(text,integer)', 'EXECUTE') AS worker`,
  );
  assert.deepEqual(back, {
    attempt: null,
    link: null,
    guard: null,
    step_0066: null,
    factor: "CHECK ((first_factor = ANY (ARRAY['pwd'::text, 'sms'::text])))",
    n: 27,
    worker: true,
  });
  assert.equal(typeof (await query<{ n: number }>(workerUrl, `SELECT platform.retention_step('sms_outbox', 10) AS n`))[0]?.n, 'number');
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  const [again] = await query<{ n: number; worker_inner: boolean }>(
    migratorUrl,
    `SELECT array_length(platform.retention_steps(), 1) AS n,
            has_function_privilege('app_worker', 'platform.retention_step_0066(text,integer)', 'EXECUTE') AS worker_inner`,
  );
  assert.deepEqual(again, { n: 40, worker_inner: false });
});

/** Tek bağlantıda, sonunda geri alınan transaction: örnek satırlar öteki testlere sızmaz. */
async function inRollback(fn: (h: { q: <T extends pg.QueryResultRow>(sql: string) => Promise<T[]>; fail: (sql: string) => Promise<string> }) => Promise<void>, url = migratorUrl): Promise<void> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    await fn({
      q: async <T extends pg.QueryResultRow>(sql: string) => (await c.query<T>(sql)).rows,
      fail: async (sql) => {
        await c.query('SAVEPOINT s');
        try {
          await c.query(sql);
          await c.query('RELEASE SAVEPOINT s');
          return 'ok';
        } catch (err) {
          await c.query('ROLLBACK TO SAVEPOINT s');
          const e = err as { code?: string; message?: string };
          return `${e.code ?? 'err'}:${e.message ?? ''}`;
        }
      },
    });
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    await c.end();
  }
}

test('Okunamayan kuyruk durumu (0069; ADM-10, EXC-01): liste yoksa yalnız nabız yazılır ve worker hazır sayılmaz; eski kuyruk satırları kalır; boş liste ve hazır ama listesiz bildirim reddedilir; geri alınabilir', async () => {
  const instance = randomUUID();
  await inRollback(async ({ q, fail }) => {
    const one = JSON.stringify([{ queue: 'email-send', waiting: 1, active: 0, delayed: 0, failed: 0, paused: false, schedulers: 0, nextRunAt: null, hasConsumer: true }]);
    await q(`SELECT platform.record_job_snapshot('${instance}', 5, true, '${one}'::jsonb)`);
    await q(`UPDATE platform.queue_state SET captured_at = now() - interval '10 minutes'`);
    await q(`SELECT platform.record_job_snapshot('${instance}', 35, false, NULL)`);
    assert.deepEqual(await q(`SELECT queue, waiting, captured_at < now() - interval '9 minutes' AS old FROM platform.queue_state`), [{ queue: 'email-send', waiting: 1, old: true }]);
    assert.deepEqual(await q(`SELECT ready, last_seen_at = now() AS fresh FROM platform.service_heartbeat WHERE instance_id = '${instance}'`), [{ ready: false, fresh: true }]);
    assert.match(await fail(`SELECT platform.record_job_snapshot('${instance}', 35, true, NULL)`), /^22023/);
    assert.match(await fail(`SELECT platform.record_job_snapshot('${instance}', 35, NULL, NULL)`), /^22023/);
    assert.match(await fail(`SELECT platform.record_job_snapshot('${instance}', 35, true, '[]'::jsonb)`), /^22023/);
    assert.match(await fail(`SELECT platform.record_job_snapshot('${instance}', 35, true, '{}'::jsonb)`), /^22023/);
  });
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 69).length);
  await assert.rejects(query(migratorUrl, `SELECT platform.record_job_snapshot('${instance}', 35, false, NULL)`), /invalid job snapshot/);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  const [priv] = await query<{ worker: boolean; admin: boolean }>(
    migratorUrl,
    `SELECT has_function_privilege('app_worker', 'platform.record_job_snapshot(uuid,integer,boolean,jsonb)', 'EXECUTE') AS worker,
            has_function_privilege('app_admin', 'platform.record_job_snapshot(uuid,integer,boolean,jsonb)', 'EXECUTE') AS admin`,
  );
  assert.deepEqual(priv, { worker: true, admin: false });
});

test('Gönderim kutuları (0070; ADM-10, A-19; AZ-05, LOG-02, DAT-01): adres ve numara veritabanında maskelenir; gönderilmeme nedeni satırdan ya da bastırma listesinden; yalnız kendiliğinden denenmeyecek ve geçerli ileti yeniden denenebilir; retin bağlantıdan geldiği görünür; sayfa sınırı; panel rolü tabloları okuyamaz; geri alınabilir', async () => {
  const run = Date.now().toString(36);
  const hmac = (byte: string) => `decode(repeat('${byte}', 32), 'hex')`;
  await inRollback(async ({ q, fail }) => {
    // 1. Maske: yalnız ilk harfler ve uzantı; biçimsiz değer hiç gösterilmez.
    assert.deepEqual(
      await q(`SELECT platform.mask_email('deniz@example.com') AS a, platform.mask_email('d.y@posta.example.com.tr') AS b, platform.mask_email('bozuk') AS c,
                      platform.mask_email(NULL) AS d, platform.mask_phone('+905551234512') AS e, platform.mask_phone('0555') AS f`),
      [{ a: 'd***@e***.com', b: 'd***@p***.tr', c: '***', d: null, e: '+90 *** ** 12', f: '***' }],
    );

    // 2. E-posta kutusu: her durum bir satır. Kimlik uuidv7: yeniden eskiye.
    await q(`DELETE FROM notifications.email_outbox`);
    const mail = async (category: string, status: string, h: string, extra: { attempts?: number; error?: string; notAfter?: string } = {}) =>
      (
        await q<{ id: string }>(
          `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, status, sent_at, attempts, last_error_code, not_after)
           VALUES (uuidv7(), '${category}', 'deniz.${run}@example.com', ${hmac(h)}, '${category === 'marketing' ? 'waitlist_invite' : 'login_code'}', '1', '${status}',
                   ${status === 'sent' ? 'now()' : 'NULL'}, ${extra.attempts ?? 0}, ${extra.error === undefined ? 'NULL' : `'${extra.error}'`}, ${extra.notAfter ?? 'NULL'})
           RETURNING id`,
        )
      )[0]?.id ?? '';
    await q(`INSERT INTO notifications.email_suppression (address_hmac, scope, reason) VALUES (${hmac('71')}, 'marketing', 'unsubscribe'), (${hmac('72')}, 'all', 'hard_bounce')`);
    const pending = await mail('transactional', 'pending', '70');
    const retrying = await mail('transactional', 'failed', '70', { attempts: 2, error: 'smtp_timeout' });
    const dead = await mail('transactional', 'failed', '70', { attempts: 5, error: 'smtp_timeout' });
    const deadLate = await mail('security', 'failed', '70', { attempts: 5, error: 'smtp_timeout', notAfter: "now() - interval '1 minute'" });
    const sent = await mail('transactional', 'sent', '70', { attempts: 1 });
    const unsubscribed = await mail('marketing', 'suppressed', '71');
    const bounced = await mail('transactional', 'suppressed', '72');
    const noConsent = await mail('marketing', 'suppressed', '73');
    const withdrawn = await mail('marketing', 'suppressed', '73', { error: 'consent_withdrawn' });
    const expired = await mail('security', 'expired', '70', { notAfter: 'now()' });
    const deadRun = async (job: string, ago: string) =>
      (
        await q<{ id: string }>(
          `INSERT INTO platform.job_run (queue, job_id, trigger, attempt, outcome, error_code, started_at, finished_at, duration_ms)
           VALUES ('email-send', '${job}', 'event', 5, 'dead', 'smtp_timeout', now() + interval '${ago}', now() + interval '${ago}', 0) RETURNING id`,
        )
      )[0]?.id ?? '';
    const deadRunId = await deadRun(dead, '1 second');
    await deadRun(deadLate, '1 second');
    const page = await q<{ id: string; to_masked: string; status: string; reason_code: string | null; retry_job_run_id: string | null; planned: boolean }>(
      `SELECT id, to_masked, status, reason_code, retry_job_run_id, next_attempt_at IS NOT NULL AS planned FROM platform.admin_email_deliveries(NULL, NULL, NULL, NULL, 100)`,
    );
    assert.deepEqual(page.map((r) => r.id), [expired, withdrawn, noConsent, bounced, unsubscribed, sent, deadLate, dead, retrying, pending]);
    assert.ok(page.every((r) => r.to_masked === 'd***@e***.com'));
    const by = new Map(page.map((r) => [r.id, r]));
    const reason = (id: string) => by.get(id)?.reason_code ?? null;
    assert.deepEqual(
      [reason(pending), reason(dead), reason(unsubscribed), reason(bounced), reason(noConsent), reason(withdrawn), reason(expired)],
      [null, 'smtp_timeout', 'unsubscribe', 'hard_bounce', 'no_consent', 'consent_withdrawn', 'too_late'],
    );
    // Kendiliğinden denenecek satırda plan anı; ölü ve geçerli satırda iş kaydı; süresi geçen kodda ikisi de yok.
    assert.deepEqual(page.filter((r) => r.planned).map((r) => r.id), [retrying]);
    assert.deepEqual(page.filter((r) => r.retry_job_run_id !== null).map((r) => [r.id, r.retry_job_run_id]), [[dead, deadRunId]]);
    // İşin daha yeni denemesi varsa eski kayıt önerilmez.
    await q(`INSERT INTO platform.job_run (queue, job_id, trigger, attempt, outcome, error_code, started_at, finished_at, duration_ms)
             VALUES ('email-send', '${dead}', 'event', 1, 'retry', 'smtp_timeout', now() + interval '2 seconds', now() + interval '2 seconds', 0)`);
    assert.equal((await q<{ n: string }>(`SELECT count(*) AS n FROM platform.admin_email_deliveries('failed', NULL, NULL, NULL, 100) WHERE retry_job_run_id IS NOT NULL`))[0]?.n, '0');
    const ids = async (args: string) => (await q<{ id: string }>(`SELECT id FROM platform.admin_email_deliveries(${args})`)).map((r) => r.id);
    assert.deepEqual(await ids(`NULL, NULL, NULL, '${unsubscribed}', 2`), [sent, deadLate]);
    assert.deepEqual(await ids(`'suppressed', 'marketing', 'waitlist_invite', NULL, 100`), [withdrawn, noConsent, unsubscribed]);
    for (const limit of ['0', '102', 'NULL']) assert.match(await fail(`SELECT * FROM platform.admin_email_deliveries(NULL, NULL, NULL, NULL, ${limit})`), /^22023/);

    // 3. SMS: numara maskeli; süresi geçen satırın nedeni.
    await q(`DELETE FROM notifications.sms_outbox`);
    await q(`INSERT INTO notifications.sms_outbox (id, to_number, template_code, not_after, status, attempts, last_error_code, finished_at) VALUES
              (uuidv7(), '+905551234512', 'admin_login_code', now() + interval '5 minutes', 'failed', 1, 'provider_missing', now())`);
    await q(`INSERT INTO notifications.sms_outbox (id, to_number, template_code, not_after, status, finished_at) VALUES
              (uuidv7(), '+905551234513', 'admin_login_code', now() + interval '5 minutes', 'expired', now())`);
    assert.deepEqual(await q(`SELECT to_masked, status, reason_code FROM platform.admin_sms_deliveries(NULL, NULL, 10)`), [
      { to_masked: '+90 *** ** 13', status: 'expired', reason_code: 'too_late' },
      { to_masked: '+90 *** ** 12', status: 'failed', reason_code: 'provider_missing' },
    ]);
    assert.match(await fail(`SELECT * FROM platform.admin_sms_deliveries(NULL, NULL, 102)`), /^22023/);

    // 4. İYS: karar sırasıyla; bağlantıdan ret ayrı görünür.
    const [u] = await q<{ id: string }>(`INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('ece.${run}@example.com', 'admin_seed') RETURNING id`);
    await q(`INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
             VALUES ('user', '${u?.id}', 'marketing_email', 'granted', 'pazarlama', 'test', 'mobile', 'pending')`);
    await q(`SELECT identity.issue_marketing_unsubscribe('user', '${u?.id}', 'ece.${run}@example.com', ${hmac('7a')})`);
    assert.deepEqual(await q(`SELECT identity.unsubscribe_marketing(${hmac('7a')}, 'test') AS ok`), [{ ok: true }]);
    const iys = await q<{ decision_seq: string }>(`SELECT decision_seq FROM platform.admin_iys_deliveries(NULL, NULL, 2)`);
    assert.deepEqual(await q(`SELECT decision, source, channel, to_masked, iys_status FROM platform.admin_iys_deliveries(NULL, NULL, 2)`), [
      { decision: 'withdrawn', source: 'link', channel: 'web', to_masked: 'e***@e***.com', iys_status: 'pending' },
      { decision: 'granted', source: 'account', channel: 'mobile', to_masked: 'e***@e***.com', iys_status: 'pending' },
    ]);
    assert.equal((await q<{ decision_seq: string }>(`SELECT decision_seq FROM platform.admin_iys_deliveries('pending', ${iys[0]?.decision_seq}, 1)`))[0]?.decision_seq, iys[1]?.decision_seq);
    assert.match(await fail(`SELECT * FROM platform.admin_iys_deliveries(NULL, NULL, 0)`), /^22023/);

    // 5. Özet, listeyle aynı satırları sayar.
    const [sum] = await q<Record<string, number>>(`SELECT * FROM platform.admin_delivery_summary()`);
    assert.deepEqual(
      [sum?.email_waiting, sum?.email_retrying, sum?.email_failed, sum?.email_sent_24h, sum?.email_suppressed_24h, sum?.email_expired_24h, sum?.sms_failed_24h, sum?.sms_expired_24h],
      [1, 1, 2, 1, 4, 1, 1, 1],
    );
    assert.ok((sum?.iys_pending ?? 0) >= 2);
  });

  // 6. Yetkiler: panel yalnız fonksiyonları çağırır; maskeleme yardımcıları ve tablolar kapalı; öteki roller çağıramaz.
  const fns = ['admin_delivery_summary()', 'admin_email_deliveries(text,text,text,uuid,integer)', 'admin_sms_deliveries(text,uuid,integer)', 'admin_iys_deliveries(text,bigint,integer,uuid)', 'admin_push_deliveries(text,uuid,integer)'];
  for (const fn of fns) {
    const [p] = await query<Record<string, boolean>>(
      migratorUrl,
      `SELECT has_function_privilege('app_admin', 'platform.${fn}', 'EXECUTE') AS admin, has_function_privilege('app_api', 'platform.${fn}', 'EXECUTE') AS api,
              has_function_privilege('app_worker', 'platform.${fn}', 'EXECUTE') AS worker`,
    );
    assert.deepEqual(p, { admin: true, api: false, worker: false }, fn);
  }
  await query(adminUrl, 'SELECT * FROM platform.admin_email_deliveries(NULL, NULL, NULL, NULL, 1)');
  for (const t of ['notifications.email_outbox', 'notifications.sms_outbox', 'notifications.email_suppression', 'identity.consent_record', 'identity.marketing_unsubscribe_token']) {
    await assert.rejects(query(adminUrl, `SELECT 1 FROM ${t} LIMIT 1`), /permission denied/, t);
  }
  await assert.rejects(query(adminUrl, `SELECT platform.mask_email('a@b.com')`), /permission denied/);

  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 70).length);
  const [back] = await query(migratorUrl, `SELECT to_regprocedure('platform.admin_email_deliveries(text,text,text,uuid,integer)')::text AS f, to_regprocedure('platform.mask_email(text)')::text AS m,
                                                  to_regclass('identity.marketing_unsubscribe_token_used_idx')::text AS i`);
  assert.deepEqual(back, { f: null, m: null, i: null });
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
});

test('Raporlar (0071; ADM-10, A-20, G-16; AZ-05, DAT-01): North Star haftaları boşluksuz; sayaçlar gün ve boyutla; talep haritası boyutları ve boş sonuçları sayar, üçten az aramayı tek başına göstermez; sınırlar; panel rolü tabloları okuyamaz; geri alınabilir', async () => {
  await seed();
  await inRollback(async ({ q, fail }) => {
    const weeks = await q<{ week_start: string; gap: number | null }>(
      `SELECT to_char(week_start, 'YYYY-MM-DD') AS week_start, week_start - lag(week_start) OVER (ORDER BY week_start) AS gap FROM platform.admin_north_star(5)`,
    );
    assert.equal(weeks.length, 5);
    assert.ok(weeks.slice(1).every((w) => w.gap === 7));
    for (const n of ['0', '105', 'NULL']) assert.match(await fail(`SELECT * FROM platform.admin_north_star(${n})`), /^22023/);

    // Sayaçlar: pencerenin ilk günü dahil, bir önceki gün değil.
    await q('DELETE FROM platform.analytics_counter');
    await q(`INSERT INTO platform.analytics_counter (day, event_name, dimension, count) VALUES
              ((now() AT TIME ZONE 'Europe/Istanbul')::date, 'rsvp_set', 'rsvp=going', 4),
              ((now() AT TIME ZONE 'Europe/Istanbul')::date - 6, 'rsvp_set', 'rsvp=maybe', 2),
              ((now() AT TIME ZONE 'Europe/Istanbul')::date - 7, 'rsvp_set', 'rsvp=maybe', 9)`);
    assert.deepEqual(await q(`SELECT event_name, dimension, total::int FROM platform.admin_analytics_counters(7)`), [
      { event_name: 'rsvp_set', dimension: 'rsvp=maybe', total: 2 },
      { event_name: 'rsvp_set', dimension: 'rsvp=going', total: 4 },
    ]);
    await q('DELETE FROM platform.analytics_event');
    await q(`INSERT INTO platform.analytics_event (event_name, dimension, actor_ref) VALUES
              ('rsvp_set', '', decode(repeat('81', 32), 'hex')), ('rsvp_set', '', decode(repeat('81', 32), 'hex')), ('rsvp_set', '', decode(repeat('82', 32), 'hex'))`);
    assert.deepEqual(await q(`SELECT event_name, events::int, actors::int FROM platform.admin_analytics_consented(7)`), [{ event_name: 'rsvp_set', events: 3, actors: 2 }]);
    for (const fn of ['admin_analytics_counters', 'admin_analytics_consented']) {
      for (const n of ['0', '91', 'NULL']) assert.match(await fail(`SELECT * FROM platform.${fn}(${n})`), /^22023/);
    }

    // Talep: 4 arama Kadıköy (1'i boş değil), 2 arama Üsküdar (eşik altı), 1 ilçesiz; bir arama pencerenin dışında.
    await q('DELETE FROM radar.radar_search');
    const search = async (district: string | null, over: Record<string, string>, set: string) => {
      const [row] = await q<{ id: string }>(radarInsert(over));
      await q(`UPDATE radar.radar_search SET origin_district_id = ${district === null ? 'NULL' : `'${district}'`}, ${set} WHERE id = '${row?.id}'`);
    };
    const lake = `vibe_tags = '[{"tag":"lake","required":true}]'::jsonb`;
    const both = `coverage_region_ids = ARRAY['${S.regionSapancaKartepe}','${S.regionIgneada}']::uuid[]`;
    for (let i = 0; i < 3; i += 1) await search(S.districtKadikoy, {}, `${lake}, in_coverage = true, region_ids = ARRAY['${S.regionSapancaKartepe}']::uuid[], accommodation_types = '{bungalow}'`);
    await search(S.districtKadikoy, { candidates: '2', results: '1', drive: '180' }, `${lake}, in_coverage = true, ${both}, accommodation_types = '{bungalow,hotel}'`);
    for (let i = 0; i < 2; i += 1) await search(S.districtUskudar, { drive: '180' }, `vibe_tags = '[]'::jsonb`);
    await search(null, {}, `vibe_tags = '[]'::jsonb`);
    await search(S.districtKadikoy, {}, `created_at = now() - interval '8 days', expires_at = now() + interval '22 days'`);
    const rows = await q<{ dim: string; key: string; label: string; searches: number; empty: number; uncovered: number; extra: number }>(
      `SELECT * FROM platform.admin_search_demand(7, 3) ORDER BY dim, searches DESC, key`,
    );
    const dim = (d: string) => rows.filter((r) => r.dim === d).map((r) => [r.key, r.searches, r.empty, r.uncovered]);
    assert.deepEqual(dim('total'), [['', 7, 6, 3]]);
    assert.equal(dim('day').length, 7);
    assert.equal(rows.filter((r) => r.dim === 'day').reduce((n, r) => n + r.searches, 0), 7);
    // Üsküdar (2) ve ilçesiz (1) tek başına görünmez; birlikte eşiği geçer.
    const kadikoy = rows.find((r) => r.dim === 'origin' && r.key !== 'other');
    assert.match(kadikoy?.label ?? '', /Kadıköy, İstanbul/);
    assert.deepEqual(dim('origin').map((r) => r.slice(1)), [[4, 3, 0], [3, 3, 3]]);
    assert.ok(!rows.some((r) => r.dim === 'origin' && r.label.includes('Üsküdar')));
    // Seçilen bölge, seçilmediyse menzildeki bölgeler: Sapanca 3 + 1; İğneada (1) ile bölgesiz (3).
    assert.deepEqual(rows.filter((r) => r.dim === 'region').map((r) => r.searches), [4, 3]);
    assert.ok(!rows.some((r) => r.dim === 'region' && r.searches < 3));
    assert.deepEqual(dim('vibe'), [['lake', 4, 3, 0]]);
    // Otel (1) eşiğin altında; `other` de altında kaldığı için hiç yazılmaz.
    assert.deepEqual(dim('accommodation'), [['bungalow', 4, 3, 0]]);
    assert.deepEqual(dim('drive'), [['120', 4, 4, 1], ['180', 3, 2, 2]]);
    for (const args of ['0, 3', '31, 3', 'NULL, 3', '7, 2', '7, 51', '7, NULL']) assert.match(await fail(`SELECT * FROM platform.admin_search_demand(${args})`), /^22023/);
  });

  const fns = ['admin_north_star(integer)', 'admin_analytics_counters(integer)', 'admin_analytics_consented(integer)', 'admin_search_demand(integer,integer)'];
  for (const fn of fns) {
    const [p] = await query<Record<string, boolean>>(
      migratorUrl,
      `SELECT has_function_privilege('app_admin', 'platform.${fn}', 'EXECUTE') AS admin, has_function_privilege('app_api', 'platform.${fn}', 'EXECUTE') AS api,
              has_function_privilege('app_worker', 'platform.${fn}', 'EXECUTE') AS worker`,
    );
    assert.deepEqual(p, { admin: true, api: false, worker: false }, fn);
  }
  await query(adminUrl, 'SELECT * FROM platform.admin_search_demand(30, 3)');
  for (const t of ['radar.radar_search', 'platform.analytics_event', 'platform.analytics_counter', 'platform.v_north_star_weekly']) {
    await assert.rejects(query(adminUrl, `SELECT 1 FROM ${t} LIMIT 1`), /permission denied/, t);
  }

  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 71).length);
  const [back] = await query(migratorUrl, `SELECT to_regprocedure('platform.admin_search_demand(integer,integer)')::text AS f, to_regprocedure('platform.admin_north_star(integer)')::text AS n`);
  assert.deepEqual(back, { f: null, n: null });
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
});

test('Tesis, revizyon, belge ve medya (0072; ADM-01, ADM-02, ADM-03; AZ-05, BUS-01, BUS-02, FIL-02): örnekler her durumu gösterir; dört göz, belge ve sürüm kuralı fonksiyonda; panel yayın tablosuna, tarama sonucuna ve gönderim olayına yazamaz; tekrar anahtarı role göre ayrı; örnek veriyle geri alınabilir', async () => {
  const load = () => seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  const states = async (sql: string) => (await query<{ s: string }>(migratorUrl, `SELECT DISTINCT ${sql} ORDER BY 1`)).map((r) => r.s);
  await load();
  await load();
  assert.deepEqual(await states('status AS s FROM catalog.place WHERE is_synthetic'), ['archived', 'draft', 'in_review', 'published', 'suspended']);
  assert.deepEqual(await states('status AS s FROM catalog.revision'), ['approved', 'pending', 'rejected', 'stale', 'withdrawn']);
  assert.deepEqual(await states('state AS s FROM media.media'), ['clean', 'pending', 'rejected']);
  assert.deepEqual(await states('verification_status AS s FROM catalog.license'), ['expired', 'invalid', 'unverified', 'verified']);
  assert.equal((await query(migratorUrl, `SELECT 1 FROM catalog.place p LEFT JOIN catalog.place_draft d ON d.place_id = p.id WHERE p.is_synthetic AND d.place_id IS NULL`)).length, 0);
  const P = SAMPLE_IDS;
  const revisionOf = async (place: string) => (await query<{ id: string }>(migratorUrl, `SELECT id FROM catalog.revision WHERE place_id = '${place}' AND status = 'pending'`))[0]?.id ?? '';
  const [ready, licensed, cafe] = [await revisionOf(P.placeReady), await revisionOf(P.placeLicensePending), await revisionOf(S.placeCafe)];

  // Panelin oturumu: aktör yalnız oturumdan çözülür; rolü olmayan oturum hiçbir fonksiyonu çalıştıramaz.
  const session = (admin: string, n: string) => `INSERT INTO identity.admin_session (id, token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
     VALUES ('01900000-0000-7000-8002-00000000000${n}', decode(repeat('d${n}', 32), 'hex'), '${admin}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours')`;
  const [editor, verifier, other] = ['1', '2', '3'].map((n) => `'01900000-0000-7000-8002-00000000000${n}'::uuid`);
  type Q = <T extends pg.QueryResultRow>(sql: string) => Promise<T[]>;
  const open = async (q: Q) => {
    await q(session(S.adminSubmitter, '1'));
    await q(session(S.adminVerifier, '2'));
    await q(session(S.adminApprover, '3'));
  };
  const decide = (who: string | undefined, revision: string, action: string, version = 1, note = 'NULL') =>
    `SELECT catalog.admin_decide_revision(${who}, '${revision}', '${action}', ${version}, ${note}, 'db-test', NULL) AS r`;
  const verify = (over: Partial<Record<'who' | 'version' | 'number' | 'match' | 'at', string>> = {}) =>
    `SELECT catalog.admin_verify_license(${over.who ?? verifier}, '${P.placeLicensePending}', ${over.version ?? '1'}, 'verified', 'simple_accommodation',
       '${over.number ?? 'SYN-000012'}', '${over.match ?? 'exact'}', ${over.at ?? "now() - interval '1 hour'"},
       (SELECT id FROM media.media WHERE place_id = '${P.placeLicensePending}' AND kind = 'license_evidence'), NULL, 'db-test', NULL) AS r`;

  await inRollback(async ({ q, fail }) => {
    await open(q);
    // Rol: editör ve destek karar veremez; doğrulayan gönderemez.
    assert.match(await fail(decide(editor, ready, 'approve')), /^42501:not-admin/);
    assert.match(await fail(decide(other, ready, 'reject', 1, "'neden'")), /^42501:not-admin/);
    assert.match(await fail(`SELECT catalog.admin_submit_revision(${verifier}, '${P.placeIncomplete}', 'publish', 1, NULL, 'db-test', NULL)`), /^42501:not-admin/);
    // Dört göz: iki rolü birden taşıyan kişi de kendi girdiğini onaylayamaz, belgesini doğrulayamaz (BUS-01).
    await q(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${S.adminSubmitter}', 'ops_verifier', 'bootstrap')`);
    assert.match(await fail(decide(editor, ready, 'approve')), /^42501:four-eyes-violation/);
    assert.match(await fail(verify({ who: editor })), /^42501:four-eyes-violation/);
    // Belge olmadan onay yok; yanlış numara, uymayan unvan ve gelecekteki sorgu anı kabul edilmez.
    assert.match(await fail(decide(verifier, licensed, 'approve')), /^22023:precondition:license_unverified/);
    assert.match(await fail(verify({ number: 'SYN-000099' })), /^22023:precondition:license_mismatch/);
    assert.match(await fail(verify({ match: 'mismatch' })), /^22023:precondition:title_mismatch/);
    assert.match(await fail(verify({ at: "now() + interval '1 hour'" })), /^22023:precondition:queried_at_range/);
    assert.match(await fail(verify({ version: '2' })), /^55000:version-conflict/);
    await q(verify());
    // Aynı kanıt ikinci sorguda kullanılamaz.
    assert.match(await fail(verify({ version: '2' })), /^22023:precondition:evidence_used/);
    assert.deepEqual((await q<{ r: { outcome: string } }>(decide(verifier, licensed, 'approve')))[0]?.r.outcome, 'approved');
    assert.equal((await q<{ r: { published: boolean } }>(decide(verifier, ready, 'approve')))[0]?.r.published, true);
    assert.equal((await q<{ r: { published: boolean } }>(decide(verifier, cafe, 'approve')))[0]?.r.published, false);
    assert.match(await fail('SET CONSTRAINTS ALL IMMEDIATE'), /^ok/);
    assert.deepEqual(await q(`SELECT status, field_sources ? '/bookingPolicy' AS booking, deposit_percent FROM catalog.place WHERE id = '${P.placeLicensePending}'`), [{ status: 'published', booking: true, deposit_percent: 25 }]);
    assert.deepEqual(await q(`SELECT count(*)::integer AS n FROM catalog.v_published_media WHERE place_id = '${S.placeCafe}'`), [{ n: 1 }]);
    // Karar bir kez verilir (BUS-02); düzenleyen listesi yeni dönem için boşalır.
    assert.match(await fail(decide(verifier, ready, 'reject', 2, "'neden'")), /^55000:invalid-state:revision_approved/);
    assert.match(await fail(`UPDATE catalog.revision SET decision_note = 'x', version = version + 1 WHERE id = '${ready}'`), /^55000/);
    assert.deepEqual(await q(`SELECT cardinality(editor_ids) AS n FROM catalog.place_draft WHERE place_id = '${P.placeReady}'`), [{ n: 0 }]);
    // Askıya alma tek kişiyle ve hemen; arşivlenen tesisin belge numarası serbest kalır.
    assert.deepEqual((await q<{ r: unknown }>(`SELECT catalog.admin_unpublish_place(${verifier}, '${P.placeLicensePending}', 'suspend', 'ops', NULL, NULL, NULL, 'db-test', NULL) AS r`))[0]?.r, { unpublished: true });
    await q(`SELECT catalog.admin_unpublish_place(${verifier}, '${P.placeLicensePending}', 'archive', 'x', NULL, (SELECT version FROM catalog.place_draft WHERE place_id = '${P.placeLicensePending}'), NULL, 'db-test', NULL)`);
    assert.equal((await q(`SELECT 1 FROM catalog.license WHERE place_id = '${P.placeLicensePending}' AND superseded_at IS NULL`)).length, 0);
    // Kapanan oturum artık kimseyi temsil etmez.
    await q(`UPDATE identity.admin_session SET revoked_at = now(), revoke_reason = 'logout' WHERE id = ${verifier}`);
    assert.match(await fail(decide(verifier, cafe, 'approve')), /^42501:not-admin/);
  });
  // Gönderimden sonra değişen taslak onaylanamaz: revizyon geçersiz olur, tesis taslağa döner.
  await inRollback(async ({ q }) => {
    await open(q);
    await q(`UPDATE catalog.place_draft SET document = document || '{"description": "değişti"}', version = version + 1 WHERE place_id = '${P.placeReady}'`);
    assert.equal((await q<{ r: { outcome: string } }>(decide(verifier, ready, 'approve')))[0]?.r.outcome, 'stale');
    assert.deepEqual(await q(`SELECT p.status, r.status AS revision FROM catalog.place p JOIN catalog.revision r ON r.place_id = p.id WHERE p.id = '${P.placeReady}'`), [{ status: 'draft', revision: 'stale' }]);
  });

  // Panelin veritabanı rolü (AZ-05): yayın tablosu, karar, belge ve tarama sonucu yalnız fonksiyon ya da worker ile.
  const denied = [
    `UPDATE catalog.place SET status = 'published' WHERE id = '${P.placeReady}'`, `INSERT INTO catalog.revision (place_id) VALUES ('${P.placeReady}')`,
    `UPDATE catalog.revision SET status = 'approved' WHERE id = '${ready}'`, `UPDATE catalog.license SET verification_status = 'verified'`,
    `DELETE FROM catalog.price_observation`, `DELETE FROM catalog.place_draft`, `INSERT INTO catalog.place_media (place_id) VALUES ('${P.placeReady}')`,
    `UPDATE media.media SET state = 'clean'`, `UPDATE media.media SET kind = 'place_photo'`, `DELETE FROM media.media`, 'SELECT payload FROM platform.outbox LIMIT 1',
    `SELECT catalog.apply_place_document('${P.placeReady}', '{}', NULL, NULL)`, `SELECT catalog.stale_pending_revision('${P.placeReady}')`,
    // Taslak yazılır ama düzenleyen ve sürüm kaydı atlanamaz (0072 tetikleyicisi).
    `UPDATE catalog.place_draft SET document = '{}' WHERE place_id = '${P.placeReady}'`, `UPDATE catalog.place_draft SET editor_ids = '{}' WHERE place_id = '${P.placeReady}'`,
  ];
  for (const sql of denied) await assert.rejects(query(adminUrl, sql), (e: unknown) => (e as { code?: string }).code === '42501', sql);

  // Tekrar anahtarı: panel istemci satırını, istemci API'si panel satırını göremez ve yazamaz (G-29).
  const columns = (await query<{ c: string }>(migratorUrl, `SELECT string_agg(attname, ',' ORDER BY attnum) AS c FROM pg_attribute WHERE attrelid = 'platform.idempotency_key'::regclass AND attnum > 0 AND NOT attisdropped`))[0]?.c ?? '';
  assert.ok(columns.includes('actor_kind'), columns);
  assert.deepEqual(
    (await query<{ p: string }>(migratorUrl, `SELECT polname || ':' || polroles::regrole[]::text || ':' || pg_get_expr(polqual, polrelid) || ':' || pg_get_expr(polwithcheck, polrelid) AS p FROM pg_policy WHERE polrelid = 'platform.idempotency_key'::regclass ORDER BY 1`)).map((r) => r.p),
    [`idempotency_admin:{app_admin}:(actor_kind = 'admin'::text):(actor_kind = 'admin'::text)`, `idempotency_client:{app_api}:(actor_kind <> 'admin'::text):(actor_kind <> 'admin'::text)`],
  );
  assert.deepEqual(await query(migratorUrl, `SELECT relrowsecurity AS on FROM pg_class WHERE oid = 'platform.idempotency_key'::regclass`), [{ on: true }]);

  // Geri alma örnek veri dururken de çalışır; yeniden uygulanınca her tesis yayındaki içeriğiyle taslak alır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 72).length);
  assert.deepEqual(await query(migratorUrl, `SELECT to_regclass('catalog.revision')::text AS r, to_regclass('catalog.place_draft')::text AS d`), [{ r: null, d: null }]);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  assert.equal((await query(migratorUrl, `SELECT 1 FROM catalog.place p LEFT JOIN catalog.place_draft d ON d.place_id = p.id WHERE d.place_id IS NULL`)).length, 0);
  // Örnek planların kararı sentetik tesise bağlıdır: önce onlar silinir, sonra yalın fikstür yüklenir.
  await clearOperationRows();
  await seed();
});

test('Güvenlik incelemesi (0073; AZ-05, BUS-01, BUS-05, DAT-01, LOG-01, LOG-02): belge bilgisini yazan herkes tutulur ve hiçbiri doğrulayamaz; adminliği düşen kişinin rol talebi onaylanmaz, kuyruk komutu uygulanmaz; denetim kaydında bildirilen adres ve maskeli gerekçe; talep haritasında eşik kişi sayar; geri alınabilir', async () => {
  await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  const place = SAMPLE_IDS.placeLicensePending;
  const [A, B] = [S.adminVerifier, S.adminSubmitter];

  // 1. Dört göz: panelin rolüyle (tetikleyici yalnız onda çalışır). Doğrulayıcı numarayı yazar, editör unvanı düzeltir.
  await inRollback(async ({ q, fail }) => {
    const write = (who: string, field: string, value: string, extra = '') =>
      `UPDATE catalog.place_draft SET license = license || jsonb_build_object('${field}', '${value}'), license_version = license_version + 1,
              license_entered_by_admin_id = '${who}', updated_by_admin_id = '${who}'${extra} WHERE place_id = '${place}'`;
    const editors = async () => (await q<{ e: string[] }>(`SELECT license_editor_ids AS e FROM catalog.place_draft WHERE place_id = '${place}'`))[0]?.e;
    const sessionId = (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
       VALUES (decode(repeat('e1', 32), 'hex'), '${A}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id;
    const verify = (version: number) => `SELECT catalog.admin_verify_license('${sessionId}', '${place}', ${version}, 'verified', 'simple_accommodation',
       'SYN-000077', 'exact', now() - interval '1 hour', (SELECT id FROM media.media WHERE place_id = '${place}' AND kind = 'license_evidence'), NULL, 'db-test', NULL)`;
    const before = (await q<{ v: number; by: string }>(`SELECT license_version AS v, license_entered_by_admin_id AS by FROM catalog.place_draft WHERE place_id = '${place}'`))[0];
    await q(write(A, 'licenseNumber', 'SYN-000077'));
    await q(write(B, 'holderName', 'Düzeltilmiş Unvan'));
    assert.deepEqual([...((await editors()) ?? [])].sort(), [...new Set([before?.by, A, B])].sort());
    assert.match(await fail(verify((before?.v ?? 0) + 2)), /^42501:four-eyes-violation/, 'numarayı yazan, son yazan başkası olsa da doğrulayamaz');
    // Liste elle yazılamaz ve boşaltılamaz; belge değişmeden liste değişmez.
    assert.match(await fail(write(B, 'holderName', 'Başka', `, license_editor_ids = '{}'`)), /^42501/);
    await q(`UPDATE catalog.place_draft SET document = document || '{"description": "x"}', version = version + 1, updated_by_admin_id = '${B}',
               editor_ids = CASE WHEN '${B}'::uuid = ANY (editor_ids) THEN editor_ids ELSE editor_ids || '${B}'::uuid END WHERE place_id = '${place}'`);
    assert.ok((await editors())?.includes(A));
  }, adminUrl);

  // 2. Doğrulanmış bilgi değişince liste yeniden başlar: önceki dönemin yazarı yeni bilgiyi doğrulayabilir.
  const verified = (await query<{ id: string }>(migratorUrl, `SELECT d.place_id AS id FROM catalog.place_draft d JOIN catalog.license l ON l.place_id = d.place_id AND l.superseded_at IS NULL
     WHERE l.verification_status = 'verified' AND l.license_number = d.license ->> 'licenseNumber' AND l.holder_name = d.license ->> 'holderName' AND l.license_type = d.license ->> 'licenseType' LIMIT 1`))[0]?.id;
  assert.ok(verified);
  await inRollback(async ({ q }) => {
    await q(`UPDATE catalog.place_draft SET license = license || '{"licenseNumber": "SYN-000088"}', license_version = license_version + 1,
               license_entered_by_admin_id = '${B}', updated_by_admin_id = '${B}' WHERE place_id = '${verified}'`);
    assert.deepEqual(await q(`SELECT license_editor_ids AS e FROM catalog.place_draft WHERE place_id = '${verified}'`), [{ e: [B] }]);
  }, adminUrl);

  // 3. Rol talebi ve kuyruk komutu: isteyen kişi onay ve uygulama anında hâlâ etkin admin olmalı.
  await inRollback(async ({ q, fail }) => {
    await q(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE role = 'admin' AND revoked_at IS NULL`);
    const ids: string[] = [];
    for (const n of ['ada', 'boran', 'ceren', 'hedef']) {
      ids.push((await q<{ id: string }>(`INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
        VALUES ('https://idp.example.test', 'a73-${n}', 'a73.${n}@example.test', '${n}') RETURNING id`))[0]?.id ?? '');
    }
    const [ada, boran, ceren, hedef] = ids as [string, string, string, string];
    await q(`SELECT identity.admin_bootstrap_grant('${ada}'), identity.admin_bootstrap_grant('${boran}')`);
    await q(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${ceren}', 'admin', 'bootstrap')`);
    const session = async (admin: string, byte: string) => (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at, last_reauth_at)
      VALUES (decode(repeat('${byte}', 32), 'hex'), '${admin}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours', now()) RETURNING id`))[0]?.id;
    const [sAda, sBoran] = [await session(ada, 'f1'), await session(boran, 'f2')];
    await q(`SELECT set_config('travel.declared_ip', '198.51.100.23', true)`);
    const request = (await q<{ id: string }>(`SELECT identity.admin_role_request('${sAda}', '${hedef}', 'admin', 'grant', 'Ayşe istedi: ayse@example.com, 0532 123 45 67 ya da +49 151 23456789', 'db-test', '127.0.0.1') AS id`))[0]?.id;
    assert.deepEqual(await q(`SELECT host(peer_ip) AS peer, host(declared_ip) AS declared, reason FROM platform.audit_log WHERE object_id = '${request}'`), [
      { peer: '127.0.0.1', declared: '198.51.100.23', reason: 'Ayşe istedi: [REDACTED], [REDACTED] ya da [REDACTED]' },
    ]);
    await q(`INSERT INTO platform.queue_state (queue, waiting, active, delayed, failed, paused, schedulers, has_consumer, captured_at) VALUES ('email-send', 0, 0, 0, 0, false, 0, true, now()) ON CONFLICT DO NOTHING`);
    const command = (await q<{ id: string }>(`SELECT platform.admin_job_command('${sAda}', 'email-send', 'pause', NULL, 'Bakım için duraklatıldı.', 'db-test', NULL) AS id`))[0]?.id;
    await q('SAVEPOINT once');
    for (const lost of [`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = '${ada}' AND revoked_at IS NULL`, `UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'Deneme nedeni.' WHERE id = '${ada}'`]) {
      await q(lost);
      assert.match(await fail(`SELECT identity.admin_role_decide('${sBoran}', '${request}', true, 1, NULL, 'db-test', NULL)`), /^55000:invalid-state:requester_not_admin/);
      assert.deepEqual(await q(`SELECT identity.admin_active_roles('${hedef}') AS r`), [{ r: [] }]);
      assert.deepEqual(await q('SELECT * FROM platform.claim_job_command()'), []);
      assert.deepEqual(await q(`SELECT status, result_code FROM platform.job_command WHERE id = '${command}'`), [{ status: 'expired', result_code: 'requester_not_admin' }]);
      await q('ROLLBACK TO SAVEPOINT once');
    }
    // Ret serbesttir (yetki vermez); isteyen hâlâ admin ise onay ve komut geçer.
    assert.equal((await q('SELECT * FROM platform.claim_job_command()')).length, 1);
    assert.match(await fail(`SELECT identity.admin_role_decide('${sBoran}', '${request}', true, 1, NULL, 'db-test', NULL)`), /^ok/);
    assert.deepEqual(await q(`SELECT identity.admin_active_roles('${hedef}') AS r`), [{ r: ['admin'] }]);
  });

  // 4. Gerekçe maskesi: kimlik, tarih, tutar ve sürüm numarası olduğu gibi kalır.
  for (const [text, want] of [
    ['Belge SYN-000012 için 24.12.2026 15:30 sorgusu, 1.250,00 TL, v1.36.2', null],
    [`Kayıt ${place} kapandı`, null],
    ['05321234567', '[REDACTED]'], ['+90 (532) 123-45-67', '[REDACTED]'], ['0212 555 12 34', '[REDACTED]'],
  ] as const) {
    assert.deepEqual(await query(migratorUrl, `SELECT platform.scrub_reason('${text}') AS t`), [{ t: want ?? text }]);
  }

  // 5. Talep haritası: tek kişinin üç araması ilçeyi göstermez; üç ayrı kişi gösterir.
  await inRollback(async ({ q }) => {
    await q('DELETE FROM radar.radar_search');
    const users = (await q<{ id: string }>('SELECT id FROM identity.app_user ORDER BY id LIMIT 3')).map((u) => u.id);
    assert.equal(users.length, 3);
    const add = async (user: string) => {
      const [row] = await q<{ id: string }>(radarInsert({}));
      await q(`UPDATE radar.radar_search SET origin_district_id = '${S.districtUskudar}', actor_kind = 'user', user_id = '${user}' WHERE id = '${row?.id}'`);
    };
    const shown = async () => (await q<{ searches: number }>(`SELECT searches FROM platform.admin_search_demand(7, 3) WHERE dim = 'origin'`)).map((r) => r.searches);
    for (let i = 0; i < 4; i += 1) await add(users[0] as string);
    assert.deepEqual(await shown(), [], 'tek kişi, dört arama');
    await add(users[1] as string);
    await add(users[2] as string);
    assert.deepEqual(await shown(), [6]);
  });

  // 6. Yeni fonksiyonların yetkisi ve geri alma.
  assert.deepEqual(
    await query(migratorUrl, `SELECT has_function_privilege('app_worker', 'trips.notice_poll_is_open(uuid)', 'EXECUTE') AS worker, has_function_privilege('app_api', 'trips.notice_poll_is_open(uuid)', 'EXECUTE') AS api,
       has_function_privilege('app_admin', 'platform.scrub_reason(text)', 'EXECUTE') AS scrub, has_column_privilege('app_admin', 'catalog.place_draft', 'license_editor_ids', 'UPDATE') AS list`),
    [{ worker: true, api: false, scrub: false, list: false }],
  );
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 73).length);
  assert.deepEqual(
    await query(migratorUrl, `SELECT to_regprocedure('platform.scrub_reason(text)')::text AS a, to_regprocedure('trips.notice_poll_is_open(uuid)')::text AS b,
       (SELECT count(*)::integer FROM pg_attribute WHERE attrelid = 'catalog.place_draft'::regclass AND attname = 'license_editor_ids') AS c,
       pg_get_functiondef('identity.admin_role_decide(uuid,uuid,boolean,integer,text,text,inet)'::regprocedure) LIKE '%requester_not_admin%' AS d,
       pg_get_functiondef('platform.claim_job_command()'::regprocedure) LIKE '%requester_not_admin%' AS e`),
    [{ a: null, b: null, c: 0, d: false, e: false }],
  );
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  await clearOperationRows();
  await seed();
});

test('Tazelik panosu (0074; ADM-04, AZ-05, LOG-01, DAT-01): yayında görünen en eski bilgi ölçülür, taslakta yenilenen işaretlenir, yenilenen satır düşer; fotoğraf gözden geçirmesi yetkiyle ve denetim kaydıyla; özet, genel bakış ve pano aynı sayıyı verir; alıcı yalnız panoyu görebilen etkin kişi; geri alınabilir', async () => {
  await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  type State = { state: string; n: number; draft: boolean };
  const row = `SELECT state, record_count AS n, refreshed_in_draft AS draft FROM catalog.v_freshness`;

  // 1. Örnek veri: geciken, yaklaşan ve taslakta yenilenen satır var; arşivdeki tesis yok; aynı alan için tek satır.
  const all = await query<{ place: string; field: string; state: string }>(migratorUrl, 'SELECT place_id AS place, field, state FROM catalog.v_freshness');
  assert.equal(new Set(all.map((r) => `${r.place}/${r.field}`)).size, all.length);
  assert.ok(!all.some((r) => r.place === SAMPLE_IDS.placeArchived));
  assert.deepEqual([...new Set(all.filter((r) => r.state === 'overdue').map((r) => r.field))].sort(), ['contact', 'license', 'photo', 'price', 'season']);
  assert.deepEqual(all.filter((r) => r.state === 'due_soon').map((r) => r.field).sort(), ['contact', 'price']);
  assert.deepEqual(await query(migratorUrl, `${row} WHERE place_id = '${S.placeGlamping}' AND field = 'contact'`), [{ state: 'overdue', n: 1, draft: true }]);

  // 2. Kurallar. Fiyatta sitenin gösterebileceği en eski gözlem sayılır; geri çekilen ve tarihi geçen sayılmaz.
  await inRollback(async ({ q }) => {
    const of = async (field: string, place: string = S.placeCamp) => (await q<State>(`${row} WHERE place_id = '${place}' AND field = '${field}'`))[0];
    const price = (days: number, validTo: string) => q(`INSERT INTO catalog.price_observation (subject_type, unit_id, root_place_id, amount_kurus, basis, day_type, valid_from, valid_to, observed_at, source, observed_by_admin_id)
      VALUES ('unit', '${S.unitCampPitch}', '${S.placeCamp}', 50000, 'per_unit_night', 'weekend', current_date - 200, ${validTo}, now() - interval '${days} days', 'phone', '${S.adminSubmitter}')`);
    assert.equal((await of('price'))?.state, 'due_soon');
    await price(100, 'current_date - 1');
    assert.equal((await of('price'))?.state, 'due_soon', 'geçerlilik tarihi biten fiyat sayılmaz');
    await price(46, 'current_date + 30');
    assert.deepEqual(await of('price'), { state: 'overdue', n: 1, draft: false });
    await q(`UPDATE catalog.price_observation SET superseded_at = now() WHERE root_place_id = '${S.placeCamp}' AND observed_at < now() - interval '30 days'`);
    assert.equal((await of('price'))?.state, 'fresh', 'eskiler geri çekilince satır düşer');

    // Sınırlar: tam gününde gecikmiş, 14 gün kala yaklaşan, daha öncesinde güncel.
    for (const [days, state] of [[180, 'overdue'], [179, 'due_soon'], [166, 'due_soon'], [165, 'fresh']] as const) {
      await q(`UPDATE catalog.contact_channel SET verified_at = now() - interval '${days} days' WHERE place_id = '${S.placeCamp}'`);
      assert.equal((await of('contact'))?.state, state, `iletişim ${days} gün`);
    }
    // Bitmiş ve her yıl yinelenmeyen sezon ziyaretçiye gösterilmez.
    await q(`UPDATE catalog.season SET recurring_yearly = false, starts_on = current_date - 90, ends_on = current_date - 1 WHERE root_place_id = '${S.placeGlamping}'`);
    assert.equal(await of('season', S.placeGlamping), undefined);
    // Hiç yayımlanmamış tesis taslaktan ölçülür.
    await q(`UPDATE catalog.place_draft SET document = jsonb_set(document, '{contactChannels,0,verifiedAt}', to_jsonb((now() - interval '181 days')::text)) WHERE place_id = '${SAMPLE_IDS.placeReady}'`);
    assert.deepEqual(await of('contact', SAMPLE_IDS.placeReady), { state: 'overdue', n: 1, draft: false });
    // Belge yenilenince eski sürüm sayılmaz; genel bakıştaki "30 günde bitecek" sayısı da.
    const soon = async () => (await q<{ n: number }>('SELECT licenses_expiring_30d AS n FROM platform.admin_overview()'))[0]?.n ?? 0;
    const before = await soon();
    assert.equal((await of('license'))?.state, 'overdue');
    await q(`UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'ops' WHERE id = '${S.placeCamp}'`);
    await q(`UPDATE catalog.license SET superseded_at = now() WHERE place_id = '${S.placeCamp}' AND superseded_at IS NULL`);
    assert.equal(await of('license'), undefined);
    assert.equal(await soon(), before - 1);
    // Pano, özet ve genel bakış aynı sayıyı verir.
    const [counts] = await q<{ board: number; digest: number; overview: number; board_soon: number; digest_soon: number }>(`SELECT
      (SELECT count(*)::integer FROM catalog.v_freshness WHERE state = 'overdue') AS board, (SELECT sum(overdue)::integer FROM catalog.freshness_digest()) AS digest,
      (SELECT freshness_overdue FROM platform.admin_overview()) AS overview,
      (SELECT count(*)::integer FROM catalog.v_freshness WHERE state = 'due_soon') AS board_soon, (SELECT sum(due_soon)::integer FROM catalog.freshness_digest()) AS digest_soon`);
    assert.ok(counts !== undefined && counts.board > 0);
    assert.deepEqual([counts.digest, counts.overview, counts.digest_soon], [counts.board, counts.board, counts.board_soon]);
  });

  // 3. Fotoğraf gözden geçirmesi: panelin rolüyle.
  await inRollback(async ({ q, fail }) => {
    const session = async (admin: string, byte: string) => (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
      VALUES (decode(repeat('${byte}', 32), 'hex'), '${admin}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
    const editor = await session(S.adminSubmitter, 'c1');
    const review = (sid: string, place: string) => `SELECT catalog.admin_review_photos('${sid}', '${place}', 'db-test', '127.0.0.1') AS n`;
    assert.equal((await q<State>(`${row} WHERE place_id = '${S.placeBungalow}' AND field = 'photo'`))[0]?.state, 'overdue');
    const done = await q<{ n: number }>(review(editor, S.placeBungalow));
    assert.ok((done[0]?.n ?? 0) >= 2, 'yayındaki iki fotoğraf');
    assert.equal((await q<State>(`${row} WHERE place_id = '${S.placeBungalow}' AND field = 'photo'`))[0]?.state, 'fresh');
    assert.match(await fail(review(editor, SAMPLE_IDS.placeArchived)), /^55000:invalid-state:place_archived/);
    assert.match(await fail(review(editor, S.placeAtv)), /^55000:invalid-state:no_photos/);
    assert.match(await fail(review(editor, randomUUID())), /^P0002/);
    assert.match(await fail(review(randomUUID(), S.placeBungalow)), /^42501/, 'oturumsuz');
    // Tarih yalnız fonksiyonla değişir.
    assert.match(await fail(`UPDATE media.media SET review_due_at = now() + interval '9 years' WHERE place_id = '${S.placeBungalow}'`), /^42501/);
  }, adminUrl);

  // 4. Yetki: rolü olmayan gözden geçiremez, denetim kaydı kişiyi ve sayıyı yazar, özetin alıcısı değildir.
  await inRollback(async ({ q, fail }) => {
    const admin = async (n: string, role: string | null) => {
      const id = (await q<{ id: string }>(`INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name) VALUES ('https://idp.example.test', 'a74-${n}', 'a74.${n}@example.test', '${n}') RETURNING id`))[0]?.id ?? '';
      if (role !== null) await q(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${id}', '${role}', 'bootstrap')`);
      return id;
    };
    const ids = { editor: await admin('editor', 'ops_editor'), verifier: await admin('verifier', 'ops_verifier'), boss: await admin('boss', 'admin'), moderator: await admin('moderator', 'moderator'), support: await admin('support', 'support'), none: await admin('none', null), gone: await admin('gone', 'ops_editor'), closed: await admin('closed', 'ops_verifier') };
    await q(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = '${ids.gone}'`);
    await q(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'Deneme nedeni.' WHERE id = '${ids.closed}'`);
    assert.deepEqual(
      (await q<{ email: string }>(`SELECT email FROM identity.admin_digest_recipients() WHERE email LIKE 'a74.%' ORDER BY email`)).map((r) => r.email),
      ['a74.boss@example.test', 'a74.editor@example.test', 'a74.verifier@example.test'],
    );
    const session = async (who: string, byte: string) => (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
      VALUES (decode(repeat('${byte}', 32), 'hex'), '${who}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
    const review = (sid: string) => `SELECT catalog.admin_review_photos('${sid}', '${S.placeBungalow}', 'db-test', '127.0.0.1') AS n`;
    for (const [who, byte] of [[ids.moderator, 'd1'], [ids.support, 'd2'], [ids.boss, 'd3'], [ids.gone, 'd4']] as const) assert.match(await fail(review(await session(who, byte))), /^42501/);
    const n = (await q<{ n: number }>(review(await session(ids.verifier, 'd5'))))[0]?.n;
    assert.deepEqual(await q(`SELECT actor_id AS who, outcome, after, request_id AS req FROM platform.audit_log WHERE action = 'catalog.photo.review' AND actor_id = '${ids.verifier}'`), [
      { who: ids.verifier, outcome: 'success', after: { photos: n }, req: 'db-test' },
    ]);
  });

  // 5. Roller: site görünümü okuyamaz; arka plan işçisi yalnız sayıları ve alıcı adresini fonksiyonla alır.
  const grants = `SELECT r AS role, has_table_privilege(r, 'catalog.v_freshness', 'SELECT') AS view, has_function_privilege(r, 'catalog.admin_review_photos(uuid,uuid,text,inet)', 'EXECUTE') AS review,
    has_function_privilege(r, 'catalog.freshness_digest()', 'EXECUTE') AS digest, has_function_privilege(r, 'identity.admin_digest_recipients()', 'EXECUTE') AS recipients
    FROM unnest(ARRAY['app_admin', 'app_api', 'app_worker']) r ORDER BY 1`;
  assert.deepEqual(await query(migratorUrl, grants), [
    { role: 'app_admin', view: true, review: true, digest: false, recipients: false },
    { role: 'app_api', view: false, review: false, digest: false, recipients: false },
    { role: 'app_worker', view: false, review: false, digest: true, recipients: true },
  ]);

  // 6. Geri alma: dört nesne gider, genel bakış eski hâline döner; yeniden uygulanır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 74).length);
  assert.deepEqual(
    await query(migratorUrl, `SELECT to_regclass('catalog.v_freshness')::text AS a, to_regprocedure('catalog.admin_review_photos(uuid,uuid,text,inet)')::text AS b, to_regprocedure('catalog.freshness_digest()')::text AS c,
       to_regprocedure('identity.admin_digest_recipients()')::text AS d, (SELECT freshness_overdue IS NOT NULL FROM platform.admin_overview()) AS e`),
    [{ a: null, b: null, c: null, d: null, e: true }],
  );
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  await clearOperationRows();
  await seed();
});

test('Dış bağlantı yönetimi (0075; ADM-05, EXT-01, AZ-04, BUS-01, LOG-01): alan adı iki kişiyle açılır ve genel uzantı alınmaz; affiliate bağlantı yalnız partnerin onaylı alan adına; durum yayın görünümüyle birebir; temel tablolar panele kapalı; geri alınabilir', async () => {
  await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  // 1. Örnek veri bütün istek durumlarını ve bağlantı engellerini içerir; `live` tam olarak sitede görünenlerdir.
  assert.deepEqual((await query<{ s: string }>(migratorUrl, 'SELECT DISTINCT status AS s FROM outbound.domain_request ORDER BY 1')).map((r) => r.s), ['approved', 'pending', 'rejected', 'withdrawn']);
  const states = (await query<{ s: string }>(migratorUrl, 'SELECT DISTINCT state AS s FROM outbound.v_admin_link')).map((r) => r.s);
  for (const s of ['live', 'disabled', 'domain_revoked', 'place_hidden']) assert.ok(states.includes(s), s);
  const same = `SELECT (SELECT coalesce(array_agg(id ORDER BY id), '{}') FROM outbound.v_admin_link WHERE state = 'live') = (SELECT coalesce(array_agg(id ORDER BY id), '{}') FROM outbound.v_published_link) AS same`;
  assert.deepEqual(await query(migratorUrl, same), [{ same: true }]);

  // 2. Tablo kuralları fonksiyondan bağımsız (sahip rolle bile).
  await inRollback(async ({ q, fail }) => {
    const ask = (domain: string, extra = '') => `INSERT INTO outbound.domain_request (domain, purpose, requested_by_admin_id${extra === '' ? '' : ', status, decided_by_admin_id, decided_at'}) VALUES ('${domain}', 'direct', '${S.adminSubmitter}'${extra})`;
    for (const domain of ['com.tr', 'co.uk', 'gov.tr', 'gen.tr']) assert.match(await fail(ask(domain)), /domain_request_suffix_ck/, domain);
    for (const domain of ['Viator.com', 'viator', '10.0.0.1', 'https://viator.com', 'a_b.com', '-a.com']) assert.match(await fail(ask(domain)), /domain_request_format_ck/, domain);
    assert.match(await fail(ask('dort-goz.test', `, 'approved', '${S.adminSubmitter}', now()`)), /domain_request_four_eyes_ck/);
    await q(ask('tek-istek.test'));
    assert.match(await fail(ask('tek-istek.test')), /domain_request_pending_uq/);
    assert.match(await fail(`UPDATE outbound.affiliate_partner SET status = 'active' WHERE terms_reviewed_at IS NULL`), /affiliate_partner_terms_ck/);
    for (const bad of ['pid', 'pid=1&', 'pid=1 2', 'pid=<b>', 'pid=1#x', '?pid=1']) assert.match(await fail(`UPDATE outbound.affiliate_partner SET tracking_query = '${bad}' WHERE id = '${S.partnerTest}'`), /affiliate_partner_tracking_ck/, bad);
    // Partnerin listesinden çıkan alan adı, bağlantı açık olsa da yayında görünmez.
    assert.equal((await q(`SELECT 1 FROM outbound.v_published_link WHERE id = '${S.linkAtvAffiliate}'`)).length, 1);
    await q(`DELETE FROM outbound.partner_domain WHERE partner_id = '${S.partnerTest}'`);
    assert.equal((await q(`SELECT 1 FROM outbound.v_published_link WHERE id = '${S.linkAtvAffiliate}'`)).length, 0);
    assert.deepEqual(await q(`SELECT state FROM outbound.v_admin_link WHERE id = '${S.linkAtvAffiliate}'`), [{ state: 'partner_domain' }]);
    // En uzun eşleşme; benzer ad ve sonek hilesi eşleşmez.
    const match = async (url: string, kind = 'direct', partner = 'NULL') => (await q<{ d: string | null }>(`SELECT outbound.match_domain('${url}', '${kind}', ${partner}) AS d`))[0]?.d;
    await q(`INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id, approved_by_admin_id) VALUES ('alt.gol-kenari-bungalov.test', 'direct', '${S.adminSubmitter}', '${S.adminVerifier}')`);
    assert.equal(await match('https://x.ALT.gol-kenari-bungalov.test/a'), 'alt.gol-kenari-bungalov.test');
    assert.equal(await match('https://deniz-kenari-glamping.test/a'), 'deniz-kenari-glamping.test');
    for (const url of ['https://xgol-kenari-bungalov.test/', 'https://gol-kenari-bungalov.test.kotu.test/', 'https://kotu.test/gol-kenari-bungalov.test', 'http://gol-kenari-bungalov.test/', 'https://partner.test/']) assert.equal(await match(url), null, url);
    assert.equal(await match('https://partner.test/', 'affiliate', `'${S.partnerTest}'`), null, 'partnerin listesinde değil');
  });

  // 3. Panelin rolü: yalnız fonksiyonla yazar; oturumsuz, rolsüz ve kendi isteğini onaylayan geçemez.
  await inRollback(async ({ q, fail }) => {
    const session = async (admin: string, byte: string) => (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
      VALUES (decode(repeat('${byte}', 32), 'hex'), '${admin}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
    const editor = await session(S.adminSubmitter, 'e1');
    const verifier = await session(S.adminVerifier, 'e2');
    const helper = await session(S.adminApprover, 'e3');
    const tail = `'db-test', '127.0.0.1'`;
    const request = (sid: string, domain: string) => `SELECT outbound.admin_request_domain('${sid}', '${domain}', 'direct', NULL, ${tail}) AS id`;
    const decide = (sid: string, id: string, action: string) => `SELECT outbound.admin_decide_domain('${sid}', '${id}', '${action}', 'Not', ${tail})`;
    assert.match(await fail(request(randomUUID(), 'a75.test')), /^42501/);
    assert.match(await fail(request(helper, 'a75.test')), /^42501/);
    const own = (await q<{ id: string }>(request(verifier, 'a75.test')))[0]?.id ?? '';
    assert.match(await fail(decide(verifier, own, 'approve')), /^42501:four-eyes-violation/);
    assert.match(await fail(decide(editor, own, 'approve')), /^42501/);
    assert.match(await fail(decide(editor, own, 'withdraw')), /^42501:not-submitter/);
    const other = (await q<{ id: string }>(request(editor, 'b75.test')))[0]?.id ?? '';
    await q(decide(verifier, other, 'approve'));
    assert.match(await fail(decide(verifier, other, 'reject')), /^55000:invalid-state:domain_request_approved/);
    assert.match(await fail(request(editor, 'b75.test')), /^55000:invalid-state:domain_already_allowed/);
    assert.match(await fail(`SELECT outbound.admin_revoke_domain('${verifier}', 'b75.test', 'Neden', ${tail})`), /^42501:reauth-required/);
    const create = (sid: string, url: string) => `SELECT outbound.admin_create_link('${sid}', '${S.placeCamp}', NULL, 'direct', NULL, 'Deneme', '${url}', ${tail}) AS id`;
    const link = (await q<{ id: string }>(create(editor, 'https://b75.test/x')))[0]?.id ?? '';
    assert.match(await fail(create(editor, 'https://a75.test/x')), /^22023:precondition:link_domain/);
    assert.match(await fail(create(editor, 'https://wa.me/900000000002')), /^22023:precondition:link_channel_domain/);
    assert.match(await fail(create(helper, 'https://b75.test/x')), /^42501/);
    assert.match(await fail(`SELECT outbound.admin_delete_link('${editor}', '${S.linkBungalowWhatsapp}', 1, ${tail})`), /^55000:invalid-state:link_channel/);
    assert.match(await fail(`SELECT outbound.admin_delete_link('${editor}', '${link}', 9, ${tail})`), /^55000:version-conflict/);
    assert.match(await fail(`SELECT outbound.admin_create_partner('${verifier}', 'p75', 'P75', 'Açıklama metni', NULL, '{p75.test}', true, true, ${tail})`), /^42501/);
    for (const table of ['outbound_link', 'allowed_domain', 'affiliate_partner', 'partner_domain', 'outbound_click']) assert.match(await fail(`SELECT 1 FROM outbound.${table}`), /^42501/, table);
    assert.match(await fail(`UPDATE outbound.domain_request SET status = 'approved'`), /^42501/);
    for (const fn of [`outbound.match_domain('https://b75.test/', 'direct', NULL)`, `outbound.link_domain('https://b75.test/', 'direct', NULL)`, `outbound.partner_state('${S.partnerTest}')`]) assert.match(await fail(`SELECT ${fn}`), /^42501/, fn);
  }, adminUrl);
  // Site ve arka plan rolleri yönetim nesnelerine ulaşamaz.
  for (const url of [apiUrl, workerUrl]) {
    for (const table of ['v_admin_link', 'v_admin_partner', 'v_admin_domain', 'domain_request', 'partner_domain']) await assert.rejects(query(url, `SELECT 1 FROM outbound.${table}`), /permission denied/, table);
  }

  // 4. Geri alma: site eski görünümü okumayı sürdürür; yeniden uygulanınca partnerin alan adları bağlantılardan gelir.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 75).length);
  assert.deepEqual(
    await query(migratorUrl, `SELECT to_regclass('outbound.domain_request')::text AS a, to_regclass('outbound.partner_domain')::text AS b, to_regclass('outbound.v_admin_link')::text AS c, to_regprocedure('outbound.match_domain(text,text,uuid)')::text AS d`),
    [{ a: null, b: null, c: null, d: null }],
  );
  assert.ok((await query(apiUrl, 'SELECT id FROM outbound.v_published_link')).length > 0);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  assert.deepEqual(await query(migratorUrl, `SELECT domain FROM outbound.partner_domain WHERE partner_id = '${S.partnerTest}'`), [{ domain: 'partner.test' }]);
  assert.deepEqual(await query(migratorUrl, same), [{ same: true }]);
  await clearOperationRows();
  await seed();
});

test('Aday tesisler (0076; ADM-17, AZ-01, AZ-05, BUS-02, DAT-01, DAT-05, INP-01, LOG-01): kural süzgeçleri Türkçe harfe duyarsız, aynı kayıt ikinci kez aday olmaz, katalogdaki ve havuzdaki karşılığı tekrar açılır; bir kuralın hatası diğerini durdurmaz; ret iletişimi siler; taslak bağı yalnız kendi taslağına; kaynak tablosu bütün rollere kapalı; yükleyici dış satırı süzer; geri alınabilir', async () => {
  await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  // 1. Örnek: yasaklı kelime ve düşük güven aday olmaz; katalogdaki tesis "tekrar" açılır ve hangi tesis olduğu yazılır.
  const external = async (extra: string) => (await query<{ e: string }>(migratorUrl, `SELECT external_id AS e FROM research.v_candidate WHERE ${extra} ORDER BY 1`)).map((r) => r.e);
  assert.deepEqual(await external(`status = 'duplicate' AND duplicate_place_id = '${S.placeBungalow}'`), ['synthetic-050']);
  const all = await external('true');
  for (const no of ['synthetic-009', 'synthetic-010', 'synthetic-012']) assert.ok(!all.includes(no), no);

  // 2. Motor (sahip rolle, geri alınan transaction).
  const place = (id: string, name: string, extra: { lat?: number; lon?: number; phone?: string; code?: string; confidence?: number } = {}) =>
    `INSERT INTO research.source_place (source, external_id, name, codes, confidence, location, phone, release)
     VALUES ('overture', '${id}', '${name}', '{lodging,${extra.code ?? 'cabin76'}}', ${extra.confidence ?? 0.9}, ext.ST_SetSRID(ext.ST_MakePoint(${extra.lon ?? 30.1}, ${extra.lat ?? 40.65}), 4326)::ext.geography, ${extra.phone === undefined ? 'NULL' : `'${extra.phone}'`}, 'r76')`;
  const rule = (name: string, extra: Record<string, string> = {}) => {
    const c: Record<string, string> = { name: `'${name}'`, source: `'overture'`, region_id: `'${S.regionSapancaKartepe}'`, category: `'accommodation'`, codes: `'{cabin76}'`, created_by_admin_id: `'${S.adminSubmitter}'`, updated_by_admin_id: `'${S.adminSubmitter}'`, ...extra };
    return `INSERT INTO research.import_rule (${Object.keys(c).join(', ')}) VALUES (${Object.values(c).join(', ')}) RETURNING id`;
  };
  await inRollback(async ({ q, fail }) => {
    const add = async (sql: string) => (await q<{ id: string }>(sql))[0]?.id ?? '';
    const run = async (id: string) => {
      const done = await add(`SELECT research.execute_rule('${id}', 'manual') AS id`);
      return (await q<Record<string, unknown>>(`SELECT status, matched, added, duplicates, error_code FROM research.import_run WHERE id = '${done}'`))[0];
    };
    const names = async (id: string) => (await q<{ n: string }>(`SELECT name AS n FROM research.v_candidate WHERE rule_id = '${id}' ORDER BY 1`)).map((r) => r.n);
    await q(place('a1', 'IŞIKLI Bungalov', { confidence: 0.95 }));
    await q(place('a2', 'Işıklı bungalov', { lat: 40.6501, confidence: 0.9 }));
    await q(place('a3', 'Göl Çadırı', { lat: 40.66 }));
    await q(place('a4', 'Bungalov Yurdu', { lat: 40.67 }));
    await q(place('a5', 'Uzak Bungalov', { lat: 39.9, lon: 32.8 }));
    await q(place('a6', 'Başka Bungalov', { lat: 40.68, phone: '+900000000001' }));
    const words = await add(rule('Kelime 76', { required_words: `'{ışıklı,BAŞKA,yurdu}'`, banned_words: `'{Yurt,YURDU}'` }));
    // Aynı yerde aynı ad: ilki aday, ikincisi onun tekrarı. Tesisin telefonunu taşıyan kayıt da tekrardır.
    await q(`UPDATE catalog.contact_channel SET value = '+900000000001' WHERE id = '${S.channelBungalowWhatsapp}'`);
    assert.deepEqual(await run(words), { status: 'ok', matched: 3, added: 1, duplicates: 2, error_code: null });
    assert.deepEqual(await names(words), ['Başka Bungalov', 'IŞIKLI Bungalov', 'Işıklı bungalov']);
    assert.equal((await q(`SELECT 1 FROM research.v_candidate a JOIN research.v_candidate b ON b.id = a.duplicate_candidate_id WHERE a.external_id = 'a2' AND b.external_id = 'a1'`)).length, 1);
    assert.equal((await q(`SELECT 1 FROM research.v_candidate WHERE external_id = 'a6' AND duplicate_place_id = '${S.placeBungalow}'`)).length, 1);
    assert.deepEqual(await run(words), { status: 'nochange', matched: 0, added: 0, duplicates: 0, error_code: null });
    // Sınır: çalışma başına üst sınır; kalan sonraki çalışmaya kalır. Bölge dışındaki yer hiçbir kurala girmez.
    const limited = await add(rule('Sınır 76', { max_per_run: '1' }));
    assert.deepEqual(await run(limited), { status: 'ok', matched: 2, added: 1, duplicates: 0, error_code: null });
    assert.deepEqual(await run(limited), { status: 'ok', matched: 1, added: 1, duplicates: 0, error_code: null });
    assert.equal((await run(limited))?.['status'], 'nochange');
    assert.deepEqual(await q(`SELECT 1 FROM research.v_candidate WHERE external_id = 'a5'`), []);
    // Hata veren kural kayda geçer, bir sonraki aralığa kayar; sıradaki kural çalışır.
    await q(`UPDATE research.import_rule SET active = false, next_run_at = NULL`);
    await q(place('b1', 'Hatalı Kayıt', { code: 'bad76', lat: 40.7 }));
    await q(place('b2', 'Düzgün Kayıt', { code: 'good76', lat: 40.71 }));
    const bad = await add(rule('Hatalı 76', { codes: `'{bad76}'`, active: 'true', next_run_at: `now() - interval '2 hours'` }));
    await add(rule('Düzgün 76', { codes: `'{good76}'`, active: 'true', next_run_at: `now() - interval '1 hour'` }));
    await q(`ALTER TABLE research.candidate ADD CONSTRAINT candidate_probe_ck CHECK (name <> 'Hatalı Kayıt') NOT VALID`);
    const next = async () => (await q<Record<string, unknown>>('SELECT status, added, duplicates FROM research.run_next_rule()'))[0];
    assert.deepEqual(await next(), { status: 'failed', added: 0, duplicates: 0 });
    assert.deepEqual(await next(), { status: 'ok', added: 1, duplicates: 0 });
    assert.equal(await next(), undefined);
    assert.deepEqual(await q(`SELECT u.error_code, i.next_run_at > now() AS later FROM research.import_run u JOIN research.import_rule i ON i.id = u.rule_id WHERE u.rule_id = '${bad}'`), [{ error_code: '23514', later: true }]);
    // Tablo kuralları.
    assert.match(await fail(place('c1', 'Ad', { phone: '0264 000 00 00' })), /source_place_phone_ck/);
    assert.match(await fail(rule('Kötü 76', { codes: `'{}'` })), /import_rule_codes_ck/);
    assert.match(await fail(rule('Kötü 76', { max_per_run: '101' })), /import_rule_max_ck/);
    assert.match(await fail(rule('Kötü 76', { radius_km: '101' })), /import_rule_radius_ck/);
    for (const word of ['??', 'a', 'a'.repeat(41)]) assert.match(await fail(rule('Kötü 76', { banned_words: `'{${word}}'` })), /import_rule_banned_ck/, word);
    assert.match(await fail(`UPDATE research.candidate SET status = 'rejected' WHERE external_id = 'a1'`), /candidate_(decision|reason)_ck/);
  });

  // 3. Panelin rolü: yalnız fonksiyonla yazar; rol ve sürüm sunucuda.
  await inRollback(async ({ q, fail }) => {
    const session = async (admin: string, byte: string) => (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
      VALUES (decode(repeat('${byte}', 32), 'hex'), '${admin}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
    const editor = await session(S.adminSubmitter, 'f1');
    const verifier = await session(S.adminVerifier, 'f2');
    const tail = `'db-test', '127.0.0.1'`;
    const save = (sid: string, id: string | null, version: string, doc: object) => `SELECT research.admin_save_rule('${sid}', ${id === null ? 'NULL' : `'${id}'`}, ${version}, '${JSON.stringify(doc)}', ${tail}) AS id`;
    const doc = { name: 'Panel 76', source: 'overture', regionId: S.regionSapancaKartepe, category: 'activity', codes: ['horse_riding'], active: true };
    assert.match(await fail(save(randomUUID(), null, 'NULL', doc)), /^42501/);
    assert.match(await fail(save(verifier, null, 'NULL', doc)), /^42501/);
    const id = (await q<{ id: string }>(save(editor, null, 'NULL', doc)))[0]?.id ?? '';
    assert.match(await fail(save(editor, null, 'NULL', doc)), /import_rule_name_uq/);
    assert.match(await fail(save(editor, id, '9', { active: false })), /^55000:version-conflict/);
    assert.match(await fail(save(editor, randomUUID(), '1', { active: false })), /^P0002/);
    await q(save(editor, id, '1', { minConfidence: 0.75, radiusKm: 40 }));
    assert.deepEqual(await q(`SELECT name, codes, active, version, radius_km, next_run_at <= now() AS due FROM research.import_rule WHERE id = '${id}'`), [{ name: 'Panel 76', codes: ['horse_riding'], active: true, version: 2, radius_km: 40, due: true }]);
    await q(`SELECT research.admin_run_rule('${editor}', '${id}', ${tail})`);
    const c = (await q<{ id: string; phone: string }>(`SELECT id, phone FROM research.v_candidate WHERE rule_id = '${id}'`))[0];
    assert.equal(c?.phone, '+900000000112');
    const decide = (sid: string, version: number, action: string, reason: string) => `SELECT research.admin_decide_candidate('${sid}', '${c?.id ?? ''}', ${version}, '${action}', ${reason}, ${tail})`;
    assert.match(await fail(decide(verifier, 1, 'reject', `'closed'`)), /^42501/);
    assert.match(await fail(decide(editor, 1, 'restore', 'NULL')), /^55000:invalid-state:candidate_new/);
    assert.match(await fail(decide(editor, 1, 'reject', `'baska'`)), /candidate_reason_ck/);
    await q(decide(editor, 1, 'reject', `'closed'`));
    const row = `SELECT status, phone, address, decision_reason AS reason FROM research.v_candidate WHERE id = '${c?.id ?? ''}'`;
    assert.deepEqual(await q(row), [{ status: 'rejected', phone: null, address: null, reason: 'closed' }]);
    assert.match(await fail(decide(editor, 1, 'restore', 'NULL')), /^55000:version-conflict/);
    await q(decide(editor, 2, 'restore', 'NULL'));
    assert.deepEqual(await q(row), [{ status: 'new', phone: '+900000000112', address: 'Örnek Köyü, Kartepe', reason: null }]);
    const convert = (target: string) => `SELECT research.admin_convert_candidate('${editor}', '${c?.id ?? ''}', 3, '${target}', ${tail})`;
    // Yayındaki ya da başkasının açtığı tesis adaya bağlanamaz.
    assert.match(await fail(convert(S.placeBungalow)), /^P0002/);
    assert.match(await fail(convert(randomUUID())), /^P0002/);
    assert.match(await fail(`SELECT research.admin_delete_rule('${editor}', '${id}', 1, ${tail})`), /^55000:version-conflict/);
    await q(`SELECT research.admin_delete_rule('${editor}', '${id}', 2, ${tail})`);
    assert.deepEqual(await q(`SELECT rule_id FROM research.v_candidate WHERE id = '${c?.id ?? ''}'`), [{ rule_id: null }], 'kural silinince aday havuzda kalır');
    assert.deepEqual((await q<{ a: string }>(`SELECT action AS a FROM platform.audit_log WHERE request_id = 'db-test' AND action LIKE 'research.%' ORDER BY id`)).map((r) => r.a).sort(),
      ['research.candidate.reject', 'research.candidate.restore', 'research.rule.create', 'research.rule.delete', 'research.rule.run', 'research.rule.update']);
    assert.ok((await q(`SELECT * FROM research.source_codes('overture', '${S.regionSapancaKartepe}')`)).length > 5);
    for (const [sql, label] of [
      ['SELECT 1 FROM research.source_place', 'kaynak'], ['SELECT 1 FROM research.candidate', 'aday tablosu'], [`UPDATE research.candidate SET status = 'new'`, 'aday'], ['DELETE FROM research.import_rule', 'kural'],
      ['SELECT research.run_next_rule()', 'worker işi'], [`SELECT research.execute_rule('${id}', 'manual')`, 'motor'], [`SELECT research.name_key('a')`, 'anahtar'],
    ]) assert.match(await fail(String(sql)), /^42501/, label);
  }, adminUrl);
  for (const url of [apiUrl, workerUrl]) {
    for (const table of ['source', 'source_place', 'import_rule', 'import_run', 'candidate', 'v_candidate']) await assert.rejects(query(url, `SELECT 1 FROM research.${table}`), /permission denied/, table);
  }
  await assert.rejects(query(apiUrl, 'SELECT research.run_next_rule()'), /permission denied/);

  // 4. Yükleyici: bölge dışı, kapanmış ve bozuk satır alınmaz; e-posta hiçbir sütuna yazılmaz; hatalı dosyada eski veri kalır.
  const dir = await mkdtemp(join(tmpdir(), 'aday-'));
  try {
    const feature = (id: string, extra: Record<string, unknown> = {}, at: [number, number] = [30.2, 40.7]) =>
      JSON.stringify({ type: 'Feature', id, geometry: { type: 'Point', coordinates: at }, properties: { names: { primary: `Yer ${id}` }, taxonomy: { hierarchy: ['lodging', 'cabin'], primary: 'cabin' }, confidence: 0.9, emails: ['kisi@ornek.test'], phones: ['0264 000 00 11'], ...extra } });
    const file = join(dir, 'yerler.geojsonseq');
    await writeFile(file, [feature('l1'), feature('l1'), feature('l2', { operating_status: 'permanently_closed' }), feature('l3', {}, [32.8, 39.9]), feature('l4', { names: {} }), '{', feature('l5', {}, [27.95, 41.87])].join('\n'));
    const load = (opts: { file?: string; dryRun?: boolean } = {}) => loadSourcePlaces({ connectionString: migratorUrl, file: opts.file ?? file, release: '2026-11-18.0', dryRun: opts.dryRun ?? false, log: () => undefined });
    const rows = () => query<{ e: string; p: string }>(migratorUrl, 'SELECT external_id AS e, phone AS p FROM research.source_place ORDER BY 1');
    const before = await rows();
    assert.equal((await load({ dryRun: true })).loaded, 2);
    assert.deepEqual(await rows(), before, 'deneme yazmaz');
    const broken = join(dir, 'bozuk.geojsonseq');
    await writeFile(broken, 'a\nb\n');
    await assert.rejects(load({ file: broken }), /okunamadı/);
    assert.deepEqual(await rows(), before, 'hatalı dosya eski veriyi silmez');
    assert.deepEqual(await load(), { read: 7, loaded: 2, skipped: { format: 1, closed: 1, name: 1, codes: 0, location: 0 } });
    assert.deepEqual(await rows(), [{ e: 'l1', p: '+902640000011' }, { e: 'l5', p: '+902640000011' }]);
    assert.deepEqual(await query(migratorUrl, 'SELECT release, place_count FROM research.source'), [{ release: '2026-11-18.0', place_count: 2 }]);
    assert.equal((await query(migratorUrl, `SELECT 1 FROM research.source_place s WHERE s::text LIKE '%kisi@%'`)).length, 0);
    // Gerçek kaynak yüklüyken örnek veri yüklenirse kaynağın sürümü değişmez.
    await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
    assert.deepEqual(await query(migratorUrl, 'SELECT release FROM research.source'), [{ release: '2026-11-18.0' }]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  // 5. Geri alma.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 76).length);
  assert.deepEqual(await query(migratorUrl, `SELECT to_regnamespace('research')::text AS s`), [{ s: null }]);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  await clearOperationRows();
  await seed();
});

test('Sağlayıcı katmanı (0077; ADM-18, KEY-01, EXT-01, RES-01, AZ-05, BUS-05, DAT-05): anahtar, partner ve okunmuş şart olmadan açılmaz; panel anahtarın zarfını okuyamaz; adres yalnız sağlayıcının yanıtından gelir ve değişmez; sonuç ve fiyat bir saatte görünmez olur; satıştan kalkan ürün sitede gizlenir; satış bildirimi kişisiz; site rolü hiçbirini göremez', async () => {
  await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  const inactive = '01900000-0000-7000-8001-000000300017';
  const active = '01900000-0000-7000-8001-000000300015';
  const url = (code: string, host = 'www.tur-platformu.test') => `https://${host}/tours/${code}?mcid=00000&pid=P00000000&medium=api`;
  // 1. Görünümler: takip parametresi sağlayıcı adresine eklenmez; `live` yayın görünümüyle birebir kalır.
  assert.deepEqual(await query(migratorUrl, `SELECT id, state, tracking_query FROM outbound.v_admin_link WHERE id IN ('${active}', '${inactive}') ORDER BY 1`), [
    { id: active, state: 'live', tracking_query: null }, { id: inactive, state: 'product_inactive', tracking_query: null },
  ]);
  assert.deepEqual(await query(apiUrl, `SELECT id, tracking_query FROM outbound.v_published_link WHERE id IN ('${active}', '${inactive}')`), [{ id: active, tracking_query: null }]);
  assert.equal((await query(migratorUrl, `SELECT 1 FROM outbound.v_admin_link WHERE provider_product_id IS NULL AND kind = 'affiliate' AND tracking_query IS NOT NULL`)).length > 0, true, 'elle eklenen bağlantıda parametre sürer');
  assert.deepEqual(await query(migratorUrl, `SELECT (SELECT coalesce(array_agg(id ORDER BY id), '{}') FROM outbound.v_admin_link WHERE state = 'live') = (SELECT coalesce(array_agg(id ORDER BY id), '{}') FROM outbound.v_published_link) AS same`), [{ same: true }]);

  // 2. Tablo kuralları (sahip rolle bile).
  await inRollback(async ({ q, fail }) => {
    const set = (x: string) => `UPDATE outbound.provider SET ${x}`;
    assert.match(await fail(set('enabled = true')), /provider_enabled_ck/);
    assert.match(await fail(set('keep_minutes = 61')), /provider_keep_ck/);
    assert.match(await fail(set('daily_limit = 5001')), /provider_limit_ck/);
    assert.match(await fail(set(`secret_id = uuidv7(), secret_hint = 'abcd'`)), /provider_secret_ck/);
    assert.match(await fail(set(`secret_hint = 'abcd'`)), /provider_hint_ck/);
    const offer = (minutes: number) => `UPDATE outbound.provider_product SET from_price = 10, currency = 'TRY', offer_at = now(), offer_expires_at = now() + interval '${String(minutes)} minutes' WHERE link_id = '${active}'`;
    assert.match(await fail(offer(61)), /provider_product_offer_ck/);
    assert.match(await fail(`UPDATE outbound.provider_request SET expires_at = finished_at + interval '61 minutes'`), /provider_request_expiry_ck/);
    assert.match(await fail(`UPDATE outbound.provider_request SET status = 'queued' WHERE error_code IS NOT NULL`), /provider_request_status_ck/);
    // Sağlayıcının verdiği adres, tür ve partner değişmez; etiket ve açma kapama serbest.
    assert.match(await fail(`UPDATE outbound.outbound_link SET url = 'https://www.tur-platformu.test/baska' WHERE id = '${active}'`), /^55000:invalid-state:link_provider/);
    await q(`UPDATE outbound.outbound_link SET label = 'Yeni ad', status = 'disabled' WHERE id = '${active}'`);
    // Süresi dolan fiyat ve sonuç, silinmeden önce de okunmaz.
    await q(`UPDATE outbound.provider_product SET offer_at = now() - interval '61 minutes', offer_expires_at = now() - interval '1 minute' WHERE link_id = '${active}'`);
    assert.deepEqual(await q(`SELECT from_price, currency, rating, offer_at FROM outbound.v_admin_provider_product WHERE link_id = '${active}'`), [{ from_price: null, currency: null, rating: null, offer_at: null }]);
    await q(`UPDATE outbound.provider_request SET finished_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'`);
    assert.equal((await q('SELECT 1 FROM outbound.v_admin_provider_request')).length, 0);
    await q(`UPDATE outbound.provider_call SET started_at = now() - interval '31 days' WHERE tracking_id = 'ornek-1'`);
    await q(`UPDATE outbound.provider_booking SET happened_at = now() - interval '26 months' WHERE event_ref = 'ornek-5'`);
    assert.deepEqual(await q('SELECT * FROM outbound.sweep_provider_data()'), [{ requests: 2, offers: 1, calls: 1, bookings: 1 }]);
    assert.deepEqual(await q(`SELECT product_code, status, from_price, review_count FROM outbound.provider_product WHERE link_id = '${active}'`), [{ product_code: 'ORNEK501P1', status: 'active', from_price: null, review_count: null }]);
    // Bağlantı silinince ürün kaydı da gider.
    await q(`DELETE FROM outbound.outbound_link WHERE id = '${inactive}'`);
    assert.equal((await q('SELECT 1 FROM outbound.provider_product')).length, 2);
  });

  // 3. Panelin rolü. Ayarı yalnız `admin` değiştirir: örnek hesaba rol geçici verilir.
  await query(migratorUrl, `INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${S.adminApprover}', 'admin', 'bootstrap')`);
  await inRollback(async ({ q, fail }) => {
    const session = async (admin: string, byte: string, reauth = true) => {
      const sid = (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
        VALUES (decode(repeat('${byte}', 32), 'hex'), '${admin}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
      if (reauth) await q(`UPDATE identity.admin_session SET last_reauth_at = now() WHERE id = '${sid}'`);
      return sid;
    };
    const editor = await session(S.adminSubmitter, 'a1');
    const stale = await session(S.adminApprover, 'a2', false);
    const admin = await session(S.adminApprover, 'a3');
    const tail = `'db-test', '127.0.0.1'`;
    const save = (sid: string, version: number, doc: object, key = false, remove = false) =>
      `SELECT outbound.admin_save_provider('${sid}', 'viator', ${String(version)}, '${JSON.stringify(doc)}', ${key ? `uuidv7(), '\\x01', '\\x02', 1, 'a1b2'` : 'NULL, NULL, NULL, NULL, NULL'}, ${String(remove)}, ${tail})`;
    assert.match(await fail(save(editor, 1, { dailyLimit: 100 })), /^42501:not-admin/);
    assert.match(await fail(save(stale, 1, { dailyLimit: 100 })), /^42501:reauth-required/);
    assert.match(await fail(save(admin, 9, { dailyLimit: 100 })), /^55000:version-conflict/);
    assert.match(await fail(save(admin, 1, { enabled: true })), /^22023:precondition:provider_key/);
    assert.match(await fail(save(admin, 1, { partnerId: randomUUID() })), /^22023:precondition:provider_partner/);
    assert.match(await fail(save(admin, 1, { partnerId: null, enabled: true }, true)), /^22023:precondition:provider_partner/);
    const search = (sid: string, term: string, extra: { place?: string; destination?: string } = {}) =>
      `SELECT outbound.admin_request_provider('${sid}', uuidv7(), 'viator', 'search', '${extra.place ?? S.placeCamp}', NULL, '${term}', '${extra.destination ?? '990001'}', 'db-test', NULL, '127.0.0.1') AS id`;
    assert.match(await fail(search(editor, 'kano')), /^55000:invalid-state:provider_disabled/);
    await q(save(admin, 1, { enabled: true, environment: 'sandbox' }, true));
    assert.deepEqual(await q('SELECT enabled, environment, key_set, key_hint, version FROM outbound.v_admin_provider'), [{ enabled: true, environment: 'sandbox', key_set: true, key_hint: 'a1b2', version: 2 }]);
    assert.match(await fail('SELECT 1 FROM outbound.provider'), /^42501/, 'zarf okunamaz');
    // Arama: aynı arama yeniden sorulmaz; olay yalnız kimlik taşır.
    assert.match(await fail(search(randomUUID(), 'kano')), /^42501/);
    assert.match(await fail(search(editor, 'kano', { destination: '1' })), /^22023:precondition:provider_destination/);
    assert.match(await fail(search(editor, 'kano', { place: randomUUID() })), /^22023:precondition:provider_place/);
    const first = (await q<{ id: string }>(search(editor, 'kano')))[0]?.id ?? '';
    assert.equal((await q<{ id: string }>(search(editor, 'kano')))[0]?.id, first);
    assert.match(await fail(`SELECT outbound.admin_request_provider('${editor}', uuidv7(), 'viator', 'connect', NULL, NULL, NULL, NULL, 'db-test', NULL, '127.0.0.1')`), /^42501:not-admin/);
    assert.match(await fail(`SELECT outbound.admin_request_provider('${editor}', uuidv7(), 'viator', 'price', NULL, '01900000-0000-7000-8001-000000300051', NULL, NULL, 'db-test', NULL, '127.0.0.1')`), /^55000:invalid-state:provider_sandbox/);
    for (let i = 0; i < 19; i++) await q(search(editor, `arama ${String(i)}`));
    assert.match(await fail(search(editor, 'fazla')), /^55000:invalid-state:provider_busy/);
    // Bağlama: ortam, süre, ürün ve tekrar denetimi.
    const link = (request: string, code: string, extra = 'NULL', sid = editor) => `SELECT outbound.admin_link_product('${sid}', '${request}', '${code}', ${extra}, 'Bağlanan ürün', ${tail}) AS id`;
    const sample = '01900000-0000-7000-8001-000000300061';
    assert.match(await fail(link(first, 'ORNEK504P1')), /^55000:invalid-state:provider_result_expired/, 'sonucu gelmemiş istek');
    assert.match(await fail(link(sample, 'ORNEK504P1', 'NULL', admin)), /^42501/);
    assert.match(await fail(link(sample, 'YOK')), /^22023:precondition:provider_item/);
    assert.match(await fail(link(sample, 'ORNEK501P1')), /^55000:invalid-state:product_linked/);
    assert.match(await fail(link(sample, 'ORNEK504P1', `'${randomUUID()}'`)), /^22023:precondition:link_experience/);
    const id = (await q<{ id: string }>(link(sample, 'ORNEK504P1')))[0]?.id ?? '';
    assert.deepEqual(await q(`SELECT product_code, url, from_price::text AS price, currency, link_state FROM outbound.v_admin_provider_product WHERE id = '${id}'`), [
      { product_code: 'ORNEK504P1', url: url('ORNEK504P1'), price: '980.00', currency: 'TRY', link_state: 'live' },
    ]);
    // Anahtar silinince kapanır; denetim kaydında anahtar yok.
    await q(save(admin, 2, {}, false, true));
    assert.deepEqual(await q('SELECT enabled, key_set, key_hint FROM outbound.v_admin_provider'), [{ enabled: false, key_set: false, key_hint: null }]);
    const audit = await q<{ action: string; a: string }>(`SELECT action, coalesce(after::text, '') AS a FROM platform.audit_log WHERE request_id = 'db-test' AND action LIKE 'outbound.provider.%'`);
    assert.deepEqual([...new Set(audit.map((x) => x.action))].sort(), ['outbound.provider.link', 'outbound.provider.request', 'outbound.provider.update']);
    assert.ok(audit.every((x) => !/a1b2|ciphertext|\\x0/.test(x.a)));
    for (const [sql, label] of [
      ['SELECT 1 FROM outbound.provider_request', 'istek tablosu'], ['SELECT 1 FROM outbound.provider_product', 'ürün tablosu'], [`UPDATE outbound.provider_call SET outcome = 'ok'`, 'çağrı kaydı'],
      ['SELECT * FROM outbound.sweep_provider_data()', 'worker işi'], [`SELECT outbound.record_provider_booking('viator', 'a', 'confirmation', 'b', NULL, NULL, now())`, 'satış'], [`SELECT outbound.provider_state('viator')`, 'durum'],
    ]) assert.match(await fail(String(sql)), /^42501/, label);
  }, adminUrl);
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = '${S.adminApprover}' AND role = 'admin'`);
  // Deneme ortamının sonucu ve onaysız alan adı bağlanamaz (sahip rolle hazırlanır).
  await inRollback(async ({ q, fail }) => {
    const sid = (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
      VALUES (decode(repeat('a4', 32), 'hex'), '${S.adminSubmitter}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
    await q(`UPDATE outbound.provider SET enabled = true, secret_id = uuidv7(), secret_ciphertext = '\\x01', secret_wrapped_dek = '\\x02', secret_key_version = 1`);
    const link = `SELECT outbound.admin_link_product('${sid}', '01900000-0000-7000-8001-000000300061', 'ORNEK504P1', NULL, 'Ürün', 'db-test', '127.0.0.1')`;
    await q(`UPDATE outbound.provider_request SET environment = 'sandbox'`);
    assert.match(await fail(link), /^55000:invalid-state:provider_sandbox/);
    await q(`UPDATE outbound.provider_request SET environment = 'production', result = jsonb_set(result, '{1,url}', to_jsonb('${url('ORNEK504P1', 'tur-platformu.test.kotu.test')}'::text)) WHERE result IS NOT NULL`);
    assert.match(await fail(link), /^22023:precondition:link_domain/);
    assert.equal((await q('SELECT 1 FROM outbound.provider_product')).length, 3);
  });

  // 4. Worker: yalnız durumunu yazar. Kampanya kodu tesise çevrilir, aynı olay ikinci kez yazılmaz.
  await inRollback(async ({ q, fail }) => {
    const book = (ref: string, campaign: string) => `SELECT outbound.record_provider_booking('viator', '${ref}', 'confirmation', 'ORNEK501P1', '2027-01-09', ${campaign}, now()) AS added`;
    assert.deepEqual(await q(book('t-1', `'${S.placeCamp.replaceAll('-', '')}'`)), [{ added: true }]);
    assert.deepEqual(await q(book('t-1', 'NULL')), [{ added: false }]);
    await q(book('t-2', `'elle-kampanya'`));
    await q(book('t-3', `'${randomUUID().replaceAll('-', '')}'`));
    for (const sql of [
      `UPDATE outbound.provider SET enabled = false`, `UPDATE outbound.provider SET secret_ciphertext = NULL`, `INSERT INTO outbound.provider_request (id, provider, kind, environment, requested_by_admin_id) VALUES (uuidv7(), 'viator', 'connect', 'production', '${S.adminSubmitter}')`,
      `UPDATE outbound.provider_product SET product_code = 'x'`, 'DELETE FROM outbound.provider_product', 'SELECT 1 FROM outbound.provider_booking', 'SELECT 1 FROM outbound.outbound_link', 'SELECT 1 FROM outbound.affiliate_partner', 'DELETE FROM outbound.provider_call',
    ]) assert.match(await fail(sql), /^42501/, sql);
  }, workerUrl);

  // 5. Site, radar, plan ve yapay zekânın veritabanı rolü (app_api) sağlayıcı verisine hiçbir yoldan ulaşamaz (İL-11, OUT-01 AC2).
  for (const table of ['provider', 'provider_destination', 'provider_request', 'provider_product', 'provider_call', 'provider_booking', 'v_admin_provider', 'v_admin_provider_product', 'v_admin_provider_request']) {
    await assert.rejects(query(apiUrl, `SELECT 1 FROM outbound.${table}`), /permission denied/, table);
  }

  // 6. Geri alma: sağlayıcı ürünleri elle eklenmiş bağlantı olarak kalır, panel görünümü okunur kalır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 77).length);
  assert.equal((await query(adminUrl, `SELECT 1 FROM outbound.v_admin_link WHERE id = '${inactive}' AND state = 'live'`)).length, 1);
  assert.ok((await query(apiUrl, 'SELECT id FROM outbound.v_published_link')).length > 0);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  assert.deepEqual(await query(migratorUrl, `SELECT code, enabled FROM outbound.provider`), [{ code: 'viator', enabled: false }]);
  await clearOperationRows();
  await seed();
});

test('Bildirim kuyruğu (0078; ADM-06, AZ-01, BUS-01, BUS-02, BUS-04, BUS-05, LOG-01): 24 saat süresini veritabanı yazar; bildirenin kimliği panele görünmez; karar, resmî yazı ve toplu kaldırma yalnız fonksiyonla; her uyarı bir kez; geri alınabilir', async () => {
  await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  const R = (n: number) => `01900000-0000-7000-8001-${(0x500000 + n).toString(16).padStart(12, '0')}`;
  const tail = `'db-test', '127.0.0.1'`;

  // 1. Sıra: resmî yazı, belge, diğerleri; her öncelikte süresi en az kalan önce; kapananlar sonda, yeniden eskiye.
  const queue = async (url: string) => (await query<{ id: string }>(url, 'SELECT id FROM catalog.v_admin_report ORDER BY queue_rank, queue_order, id')).map((r) => Number.parseInt(r.id.slice(-6), 16) - 0x500000);
  const expected = [1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 11, 12, 14, 10];
  assert.deepEqual(await queue(migratorUrl), expected);

  // 2. Süre sunucudan: site rolü süreyi ve alınma anını yazamaz, satır yine de 24 saatle doğar.
  await inRollback(async ({ q, fail }) => {
    const row = `INSERT INTO catalog.report (id, place_id, source, reason, priority) VALUES (uuidv7(), '${S.placeCamp}', 'user', 'price', 'p2')`;
    assert.match(await fail(row.replace('priority)', 'priority, sla_due_at)').replace(`'p2')`, `'p2', now() + interval '9 days')`)), /^42501/);
    await q(row);
    assert.match(await fail('SELECT 1 FROM catalog.v_admin_report'), /^42501/);
    for (const sql of [`SELECT catalog.admin_bulk_takedown(uuidv7(), ARRAY['${S.placeCamp}'::uuid], 'other', 'x', NULL, ${tail})`, 'SELECT * FROM catalog.claim_report_alerts(NULL, NULL)', `SELECT * FROM catalog.notice_report('${R(1)}')`]) {
      assert.match(await fail(sql), /^42501/, sql);
    }
  }, apiUrl);
  await inRollback(async ({ q, fail }) => {
    await q(`INSERT INTO catalog.report (id, place_id, source, reason, priority) VALUES ('${randomUUID()}', '${S.placeAtv}', 'user', 'price', 'p2')`);
    assert.deepEqual(await q(`SELECT sla_due_at - received_at = interval '24 hours' AS day, sla_state, reporter_ref FROM catalog.v_admin_report WHERE place_id = '${S.placeAtv}' AND reporter_ref IS NULL`), [{ day: true, sla_state: 'on_time', reporter_ref: null }]);
    // Sonuç duruma uyar.
    assert.match(await fail(`UPDATE catalog.report SET status = 'resolved', resolution = 'duplicate', resolved_at = now(), resolved_by_admin_id = '${S.adminApprover}' WHERE id = '${R(6)}'`), /report_resolution_status_ck/);
  });

  // 3. Panelin rolü. Rolleri test verir, sonunda geri alır.
  const grant = (admin: string, role: string) => query(migratorUrl, `INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${admin}', '${role}', 'bootstrap') ON CONFLICT DO NOTHING`);
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND role IN ('moderator', 'admin') AND admin_user_id IN ('${S.adminSubmitter}', '${S.adminVerifier}', '${S.adminApprover}')`);
  await grant(S.adminSubmitter, 'moderator');
  await grant(S.adminApprover, 'admin');
  await inRollback(async ({ q, fail }) => {
    const session = async (admin: string, byte: string, reauth = true) => {
      const sid = (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
        VALUES (decode(repeat('${byte}', 32), 'hex'), '${admin}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
      if (reauth) await q(`UPDATE identity.admin_session SET last_reauth_at = now() WHERE id = '${sid}'`);
      return sid;
    };
    const moderator = await session(S.adminSubmitter, 'b1');
    const stale = await session(S.adminSubmitter, 'b2', false);
    const admin = await session(S.adminApprover, 'b3');
    const verifier = await session(S.adminVerifier, 'b4');
    for (const sql of ['SELECT 1 FROM catalog.report', `UPDATE catalog.report SET status = 'resolved'`, 'SELECT 1 FROM catalog.report_alert', 'SELECT 1 FROM catalog.report_takedown', `SELECT * FROM catalog.claim_report_alerts(NULL, NULL)`, `SELECT catalog.add_report_event('${R(1)}', 'report.closed', '{}', NULL)`]) {
      assert.match(await fail(sql), /^42501/, sql);
    }
    const columns = (await q<{ c: string }>(`SELECT attname AS c FROM pg_attribute WHERE attrelid = 'catalog.v_admin_report'::regclass AND attnum > 0`)).map((r) => r.c);
    assert.deepEqual(columns.filter((c) => /user_id|member_id|rate_key/.test(c)), [], 'bildirenin kimliği görünümde yok');
    assert.match((await q<{ r: string }>(`SELECT reporter_ref AS r FROM catalog.v_admin_report WHERE id = '${R(4)}'`))[0]?.r ?? '', /^rpt_[0-9a-f]{8}$/);

    // 3a. Üstlenme, devir, karar.
    const update = (sid: string, n: number, version: number, o: { status?: string; assignee?: string | null; resolution?: string; note?: string }) => {
      const t = (v: string | undefined) => (v === undefined ? 'NULL' : `'${v}'`);
      return `SELECT catalog.admin_update_report('${sid}', '${R(n)}', ${String(version)}, ${t(o.status)}, ${String(o.assignee !== undefined)}, ${t(o.assignee ?? undefined)}, ${t(o.resolution)}, ${t(o.note)}, ${tail})`;
    };
    assert.match(await fail(update(verifier, 6, 1, { status: 'in_progress' })), /^42501:not-admin/);
    assert.match(await fail(update(randomUUID(), 6, 1, { status: 'in_progress' })), /^42501/);
    assert.match(await fail(update(moderator, 6, 2, { status: 'in_progress' })), /^55000:version-conflict/);
    assert.match(await fail(update(moderator, 99, 1, { status: 'in_progress' })), /^P0002/);
    assert.match(await fail(update(moderator, 11, 3, { status: 'in_progress' })), /^55000:invalid-state:report_closed/);
    assert.match(await fail(update(moderator, 6, 1, { status: 'resolved', resolution: 'no_action', note: 'x' })), /precondition:resolution_mismatch/);
    assert.match(await fail(update(moderator, 6, 1, { status: 'resolved' })), /precondition:resolution_mismatch/);
    assert.match(await fail(update(moderator, 6, 1, { status: 'rejected', resolution: 'no_action' })), /precondition:note_required/);
    assert.match(await fail(update(moderator, 6, 1, { status: 'in_progress', resolution: 'duplicate' })), /precondition:resolution_open/);
    assert.match(await fail(update(moderator, 6, 1, { status: 'resolved', resolution: 'content_removed' })), /precondition:place_still_published/);
    assert.match(await fail(update(moderator, 1, 2, { status: 'resolved', resolution: 'data_corrected' })), /precondition:note_required/, 'resmî yazı notsuz kapanmaz');
    assert.match(await fail(update(moderator, 4, 2, { assignee: S.adminSubmitter })), /ok/, 'başkasının işini üstüne alabilir');
    assert.match(await fail(update(moderator, 1, 2, { assignee: null })), /^42501:not-admin/, 'başkasının işini bırakamaz');
    assert.match(await fail(update(admin, 1, 2, { assignee: S.adminVerifier })), /precondition:assignee_unknown/, 'karar yetkisi olmayana verilemez');
    await q(update(admin, 1, 2, { assignee: S.adminSubmitter }));
    await q(update(moderator, 6, 1, { status: 'in_progress' }));
    assert.match(await fail(update(moderator, 6, 2, { status: 'in_progress' })), /invalid-state:report_in_progress/);
    await q(update(moderator, 6, 2, { status: 'resolved', resolution: 'data_corrected' }));
    assert.deepEqual(await q(`SELECT status, resolution, assigned_admin_id AS who, resolved_by_name IS NOT NULL AS by, sla_state, queue_rank, version FROM catalog.v_admin_report WHERE id = '${R(6)}'`), [
      { status: 'resolved', resolution: 'data_corrected', who: S.adminSubmitter, by: true, sla_state: 'met', queue_rank: 3, version: 3 },
    ]);

    // 3b. Resmî yazı.
    const notice = (sid: string, o: { ref?: string; at?: string; place?: string; evidence?: string } = {}) =>
      `SELECT catalog.admin_create_official_notice('${sid}', '${randomUUID()}', '${o.place ?? S.placeCamp}', ${o.at ?? `now() - interval '1 hour'`}, '${o.ref ?? 'KEP-DB-1'}', NULL, ${o.evidence === undefined ? 'NULL' : `'${o.evidence}'`}, ${tail})`;
    assert.match(await fail(notice(verifier)), /^42501/);
    assert.match(await fail(notice(moderator, { place: randomUUID() })), /precondition:place_unknown/);
    assert.match(await fail(notice(moderator, { at: `now() + interval '1 hour'` })), /precondition:received_range/);
    assert.match(await fail(notice(moderator, { at: `now() - interval '91 days'` })), /precondition:received_range/);
    assert.match(await fail(notice(moderator, { evidence: randomUUID() })), /precondition:evidence_not_ready/);
    await q(notice(moderator));
    assert.match(await fail(notice(admin, { ref: 'kep-db-1' })), /^23505:.*report_official_uq/);
    assert.equal(await fail(notice(admin, { place: S.placeAtv })), 'ok', 'aynı yazı başka tesis için ayrı kayıt');
    assert.deepEqual(await q(`SELECT kind, reason, priority, status, sla_state, sla_due_at - received_at = interval '24 hours' AS day FROM catalog.v_admin_report WHERE official_ref = 'KEP-DB-1' AND place_id = '${S.placeCamp}'`), [
      { kind: 'official_notice', reason: null, priority: 'p0', status: 'open', sla_state: 'on_time', day: true },
    ]);

    // 3c. Toplu kaldırma: öğe başına sonuç, istek sırasında; tekrar aynı sonucu verir.
    const missing = randomUUID();
    const places = [S.placeGlamping, missing, SAMPLE_IDS.placeSuspended, S.placeDraft, S.placeBungalow];
    const bulk = (sid: string, ids: string[], report?: string) => `SELECT catalog.admin_bulk_takedown('${sid}', ARRAY[${ids.map((x) => `'${x}'`).join(',')}]::uuid[], 'official_notice', 'Resmî yazı', ${report === undefined ? 'NULL' : `'${report}'`}, ${tail}) AS r`;
    assert.match(await fail(bulk(verifier, places)), /^42501:not-admin/);
    assert.match(await fail(bulk(stale, places)), /^42501:reauth-required/);
    assert.match(await fail(bulk(moderator, [])), /precondition:place_count/);
    assert.match(await fail(bulk(moderator, Array.from({ length: 101 }, () => randomUUID()))), /precondition:place_count/);
    assert.match(await fail(bulk(moderator, places, randomUUID())), /precondition:report_missing/);
    assert.match(await fail(bulk(moderator, places, R(10))), /invalid-state:report_closed/);
    const outcome = async () => (await q<{ r: { placeId: string; outcome: string }[] }>(bulk(admin, places, R(1))))[0]?.r;
    assert.deepEqual(await outcome(), places.map((placeId, i) => ({ placeId, outcome: ['suspended', 'not_found', 'already_suspended', 'not_published', 'suspended'][i] })));
    assert.deepEqual((await outcome())?.map((x) => x.outcome), ['already_suspended', 'not_found', 'already_suspended', 'not_published', 'already_suspended']);
    assert.deepEqual(await q(`SELECT status, suspension_reason AS why FROM catalog.place WHERE id = '${S.placeGlamping}'`), [{ status: 'suspended', why: 'official_notice' }]);
    assert.deepEqual((await q<{ t: { placeId: string }[] }>(`SELECT takedowns AS t FROM catalog.v_admin_report WHERE id = '${R(1)}'`))[0]?.t.map((x) => x.placeId).sort(), [S.placeBungalow, S.placeGlamping].sort());
    await q(update(admin, 1, 3, { status: 'resolved', resolution: 'content_removed', note: 'Kaldırıldı' }));
  }, adminUrl);

  // 3d. Kayıtlar aynı transaction'da: denetim kaydı ve olay (panel rolü olay yükünü okuyamadığı için sahip rolle bakılır).
  await inRollback(async ({ q }) => {
    const sid = (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at, last_reauth_at)
      VALUES (decode(repeat('b5', 32), 'hex'), '${S.adminSubmitter}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours', now()) RETURNING id`))[0]?.id ?? '';
    const created = randomUUID();
    await q(`SELECT catalog.admin_create_official_notice('${sid}', '${created}', '${S.placeCamp}', now(), 'KEP-DB-2', 'Özet', NULL, ${tail})`);
    await q(`SELECT catalog.admin_bulk_takedown('${sid}', ARRAY['${S.placeCamp}']::uuid[], 'official_notice', 'Resmî yazı', '${created}', ${tail})`);
    await q(`SELECT catalog.admin_update_report('${sid}', '${created}', 1, 'resolved', false, NULL, 'content_removed', 'Kaldırıldı', ${tail})`);
    assert.deepEqual(await q(`SELECT action, outcome, actor_id AS who FROM platform.audit_log WHERE request_id = 'db-test' AND object_id IN ('${created}', '${S.placeCamp}') AND occurred_at = now() ORDER BY id`), [
      { action: 'catalog.report.official_notice', outcome: 'success', who: S.adminSubmitter }, { action: 'catalog.place.suspend', outcome: 'success', who: S.adminSubmitter },
      { action: 'catalog.report.close', outcome: 'success', who: S.adminSubmitter },
    ]);
    const events = await q<{ t: string; p: Record<string, string> }>(`SELECT event_type AS t, payload AS p FROM platform.outbox WHERE aggregate_id = '${created}' ORDER BY event_type`);
    assert.deepEqual(events.map((e) => [e.t, Object.keys(e.p).sort()]), [['report.closed', ['reportId']], ['report.official_received', ['reportId', 'slaDueAt']]]);
  });

  // 4. Worker: her uyarı bir kez; geçilen eşiklerden yalnız en ilerisi döner; kullanıcı bildirimi süre uyarısı üretmez.
  await query(migratorUrl, `DELETE FROM catalog.report_alert`);
  await inRollback(async ({ q, fail }) => {
    const claim = async (report = 'NULL') => (await q<{ report: string; alert: string }>(`SELECT report, alert FROM catalog.claim_report_alerts(${report}, NULL)`)).map((r) => `${String(Number.parseInt(r.report.slice(-6), 16) - 0x500000)}:${r.alert}`).sort();
    // Süpürme, haberi henüz yazılmamış belge bildirimlerini de alır (0084).
    assert.deepEqual(await claim(), ['1:breached', '2:alarm', '3:received', '4:received', '5:received']);
    assert.deepEqual(await claim(), []);
    assert.deepEqual(await claim(`'${R(5)}'`), []);
    assert.deepEqual(await claim(`'${R(6)}'`), [], 'düşük öncelik haber üretmez');
    assert.deepEqual(await claim(`'${R(10)}'`), [], 'kapanmış');
    assert.deepEqual(await q(`SELECT catalog.report_is_open('${R(1)}') AS a, catalog.report_is_open('${R(10)}') AS b`), [{ a: true, b: false }]);
    assert.deepEqual((await q<{ id: string }>('SELECT admin_user_id AS id FROM identity.admin_report_recipients()')).map((r) => r.id).filter((x) => [S.adminSubmitter, S.adminVerifier, S.adminApprover].includes(x)).sort(), [S.adminSubmitter, S.adminApprover].sort());
    for (const sql of ['SELECT 1 FROM catalog.report', 'SELECT 1 FROM catalog.v_admin_report', 'SELECT 1 FROM catalog.report_alert']) assert.match(await fail(sql), /^42501/, sql);
  }, workerUrl);

  // 5. Sonuç haberi: kayıtlı kullanıcıya hesabı, misafire planı; açık bildirim ve kimliği silinmiş kişi için satır yok.
  await inRollback(async ({ q }) => {
    const user = (await q<{ id: string }>(`INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('bildiren@example.test', 'admin_seed') RETURNING id`))[0]?.id ?? '';
    const [guest] = await q<{ id: string; trip: string }>(`INSERT INTO trips.trip_member (id, trip_id, display_name, role) SELECT uuidv7(), t.id, 'Misafir', 'guest' FROM trips.trip t LIMIT 1 RETURNING id, trip_id AS trip`);
    await q(`UPDATE catalog.report SET reporter_user_id = '${user}' WHERE id IN ('${R(11)}', '${R(8)}')`);
    await q(`UPDATE catalog.report SET reporter_member_id = '${guest?.id ?? ''}' WHERE id = '${R(12)}'`);
    const owner = (n: number) => q(`SELECT user_id AS u, member_id AS m, trip_id AS t, resolution AS r FROM catalog.notice_report('${R(n)}')`);
    assert.deepEqual(await owner(11), [{ u: user, m: null, t: null, r: 'data_corrected' }]);
    assert.deepEqual(await owner(12), [{ u: null, m: guest?.id, t: guest?.trip, r: 'no_action' }]);
    assert.deepEqual([await owner(8), await owner(13)], [[], []]);
    await q(`UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = '${guest?.id ?? ''}'`);
    assert.deepEqual(await owner(12), [], 'plandan ayrılan misafire haber gitmez');
  });

  // 6. Geri alma: kullanıcı bildirimleri kalır, 24 saat süresi kalkar; yeniden uygulanınca açık satırlar yine sürelidir.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 78).length);
  assert.deepEqual(await query(migratorUrl, `SELECT to_regclass('catalog.v_admin_report') AS a, to_regclass('catalog.report_alert') AS b, count(*) FILTER (WHERE sla_due_at IS NULL)::integer AS open_ended, count(*)::integer AS n FROM catalog.report`), [{ a: null, b: null, open_ended: 10, n: 14 }]);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  assert.deepEqual(await query(migratorUrl, 'SELECT count(*)::integer AS n FROM catalog.report WHERE sla_due_at IS NULL'), [{ n: 0 }]);
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND ((admin_user_id = '${S.adminSubmitter}' AND role = 'moderator') OR (admin_user_id = '${S.adminApprover}' AND role = 'admin'))`);
  await clearOperationRows();
  await seed();
});

test('Bayrak, ayar, sıralama ve kapalı beta (0079; ADM-09, ACC-03, AUT-03, AZ-05, BUS-02, BUS-05, LOG-01, LOG-02): her değişiklik sürüm, kişi ve gerekçeyle kalır; geri dönüş yeni sürümdür; tek etkin sıralama; kod ve adres panele görünmez; davet bir kez yazılır; geri alınabilir', async () => {
  await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  await query(migratorUrl, `DELETE FROM identity.waitlist_entry WHERE email_normalized NOT LIKE '%@synthetic.invalid'`);
  const X = (n: number) => `01900000-0000-7000-8001-${(0x600000 + n).toString(16).padStart(12, '0')}`;
  const tail = `'db-test', '127.0.0.1'`;
  const hex = (byte: string) => `decode(repeat('${byte}', 32), 'hex')`;
  const grant = (admin: string, role: string) => query(migratorUrl, `INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${admin}', '${role}', 'bootstrap') ON CONFLICT DO NOTHING`);
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND role IN ('ops_editor', 'admin') AND admin_user_id IN ('${S.adminSubmitter}', '${S.adminVerifier}', '${S.adminApprover}')`);
  await grant(S.adminApprover, 'admin');
  await grant(S.adminSubmitter, 'admin');
  await grant(S.adminVerifier, 'ops_editor');

  /** İki admin (yeniden doğrulamalı), doğrulaması eski bir admin ve yetkisiz bir editör. Varsayılan: panelin veritabanı rolü. */
  type H = Parameters<Parameters<typeof inRollback>[0]>[0];
  const asPanel = (fn: (h: H & { admin: string; other: string; stale: string; editor: string }) => Promise<void>, url = adminUrl) =>
    inRollback(async ({ q, fail }) => {
      const session = async (user: string, byte: string, reauth = true) => {
        const sid = (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
          VALUES (${hex(byte)}, '${user}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
        if (reauth) await q(`UPDATE identity.admin_session SET last_reauth_at = now() WHERE id = '${sid}'`);
        return sid;
      };
      const [admin, other, stale, editor] = [await session(S.adminApprover, 'c1'), await session(S.adminSubmitter, 'c2'), await session(S.adminApprover, 'c3', false), await session(S.adminVerifier, 'c4')];
      await fn({ q, fail, admin, other, stale, editor });
    }, url);

  // 1. Başlangıç: her bayrağın ve ayarın geçmişi 1. sürümle başlar; api okur, yazamaz.
  assert.deepEqual(await query(migratorUrl, `SELECT (SELECT count(*) FROM platform.feature_flag) + (SELECT count(*) FROM platform.setting) = (SELECT count(*) FROM platform.config_version WHERE version = 1) AS ok`), [{ ok: true }]);
  assert.deepEqual((await query<{ key: string }>(apiUrl, 'SELECT key FROM platform.setting ORDER BY key')).map((r) => r.key), ['ai.budget', 'client.min_versions', 'legal.controller', 'radar.result_limits', 'rate_limits']);
  await inRollback(async ({ fail }) => {
    for (const sql of [`UPDATE platform.setting SET value = '{}'`, 'SELECT 1 FROM platform.config_version', 'SELECT 1 FROM identity.v_admin_beta_invite', 'SELECT * FROM identity.admin_waitlist(NULL, NULL, NULL, 5)',
      `SELECT * FROM identity.claim_waitlist_invite('${X(0x101)}', ${hex('d0')}, 'ABCD')`]) assert.match(await fail(sql), /^42501/, sql);
  }, apiUrl);

  // 2. Bayrak ve ayar: rol, yeniden doğrulama, sürüm; geçmiş değişmez.
  await asPanel(async ({ q, fail, admin, stale, editor }) => {
    const set = (sid: string, kind: string, key: string, value: string, version: number, reason = 'Deneme için değiştirildi') => `SELECT platform.admin_set_config('${sid}', '${kind}', '${key}', '${value}', '${reason}', ${version}, ${tail}) AS id`;
    const flag = 'radar.anonymous.enabled';
    assert.match(await fail(set(editor, 'flag', flag, 'false', 1)), /^42501:not-admin/);
    assert.match(await fail(set(stale, 'flag', flag, 'false', 1)), /^42501:reauth-required/);
    assert.match(await fail(set(admin, 'flag', flag, 'false', 2)), /^55000:version-conflict/);
    assert.match(await fail(set(admin, 'flag', flag, 'true', 1)), /^22023:precondition:unchanged/);
    assert.match(await fail(set(admin, 'flag', 'bilinmeyen.bayrak', 'true', 1)), /^P0002/);
    assert.match(await fail(set(admin, 'flag', flag, '{"a":1}', 1)), /config_version_value_ck/);
    assert.match(await fail(set(admin, 'setting', 'rate_limits', '[]', 1)), /config_version_value_ck/);
    assert.match(await fail(set(admin, 'flag', flag, 'false', 1, 'kısa')), /reason_ck/);
    for (const sql of [`UPDATE platform.feature_flag SET enabled = false`, `UPDATE platform.setting SET value = '{}'`, `DELETE FROM platform.config_version`,
      `INSERT INTO platform.config_version (kind, key, version, value, reason) VALUES ('flag', '${flag}', 9, 'true', 'doğrudan yazma')`,
      `SELECT platform.apply_config('${S.adminApprover}', 'flag', '${flag}', 'false', 'doğrudan çağrı denemesi', 1, NULL, ${tail})`]) assert.match(await fail(sql), /^42501/, sql);
    await q(set(admin, 'flag', flag, 'false', 1));
    await q(set(admin, 'setting', 'radar.result_limits', '{"anonymousMax":4,"defaultLimit":8}', 1));
    assert.deepEqual(await q(`SELECT enabled, version, reason, updated_by_admin_id AS who FROM platform.feature_flag WHERE key = '${flag}'`), [{ enabled: false, version: 2, reason: 'Deneme için değiştirildi', who: S.adminApprover }]);
    // Geri dönüş: 1. sürümün değeriyle 3. sürüm. Aynı değere dönülmez.
    const first = (await q<{ id: string }>(`SELECT id FROM platform.config_version WHERE key = '${flag}' AND version = 1`))[0]?.id ?? '';
    const back = (sid: string, version: number) => `SELECT platform.admin_rollback_config('${sid}', '${first}', ${version}, 'Önceki değere dönüldü', ${tail})`;
    assert.match(await fail(back(stale, 2)), /^42501:reauth-required/);
    assert.match(await fail(back(admin, 1)), /^55000:version-conflict/);
    await q(back(admin, 2));
    assert.match(await fail(back(admin, 3)), /^22023:precondition:unchanged/);
    assert.deepEqual(await q(`SELECT version, value, rolled_back_from = '${first}' AS back FROM platform.config_version WHERE key = '${flag}' ORDER BY version`), [
      { version: 1, value: true, back: null }, { version: 2, value: false, back: null }, { version: 3, value: true, back: true }]);
    assert.deepEqual(await q(`SELECT action, before->>'version' AS b, after->>'version' AS a, after->>'key' AS key, reason FROM platform.audit_log WHERE request_id = 'db-test' AND object_type IN ('feature_flag', 'setting') ORDER BY occurred_at, (after->>'version')::integer, action`), [
      { action: 'platform.flag.update', b: '1', a: '2', key: flag, reason: 'Deneme için değiştirildi' },
      { action: 'platform.setting.update', b: '1', a: '2', key: 'radar.result_limits', reason: 'Deneme için değiştirildi' },
      { action: 'platform.flag.rollback', b: '2', a: '3', key: flag, reason: 'Önceki değere dönüldü' }].sort((x, y) => Number(x.a) - Number(y.a) || (x.action < y.action ? -1 : 1)));
  });

  // Sahip rolü bile geçmişi değiştiremez.
  await inRollback(async ({ fail }) => {
    assert.match(await fail(`UPDATE platform.config_version SET reason = 'sonradan yazıldı'`), /append-only/);
    assert.match(await fail(`DELETE FROM platform.config_version`), /append-only/);
  });

  // 3. Sıralama: taslağın parametreleri etkin sürümden gelir; tek etkin sürüm; emekli sürüme dönülür.
  await asPanel(async ({ q, fail, admin, other, stale, editor }) => {
    const id = randomUUID();
    const create = (sid: string, w: string, rid = id) => `SELECT radar.admin_create_ranking('${sid}', '${rid}', ARRAY[${w}]::numeric[], 'Kış ağırlıkları denenecek', ${tail})`;
    assert.match(await fail(create(editor, '0.2,0.35,0.15,0.15,0.1,0.05')), /^42501/);
    assert.match(await fail(create(admin, '0.3,0.35,0.15,0.15,0.1,0.05')), /weight_sum_ck/);
    assert.match(await fail(create(admin, '0.5,0.5')), /precondition:weights/);
    const active = (await q<{ id: string; version: number; w: string; params: unknown }>(`SELECT id, version, concat_ws(',', w_vibe, w_weather, w_budget, w_drive, w_freshness, w_diversity) AS w, params FROM radar.ranking_version WHERE status = 'active'`))[0];
    assert.ok(active);
    assert.match(await fail(create(admin, active.w)), /precondition:weights_unchanged/);
    await q(create(other, '0.2,0.35,0.15,0.15,0.1,0.05'));
    assert.deepEqual(await q(`SELECT status, params, created_by_admin_id AS who FROM radar.ranking_version WHERE id = '${id}'`), [{ status: 'draft', params: active.params, who: S.adminSubmitter }]);
    const activate = (sid: string, rid: string, expected: number) => `SELECT radar.admin_activate_ranking('${sid}', '${rid}', ${expected}, 'Ekip kararıyla etkinleştirildi', ${tail})`;
    assert.match(await fail(activate(stale, id, active.version)), /^42501:reauth-required/);
    assert.match(await fail(activate(editor, id, active.version)), /^42501:not-admin/);
    assert.match(await fail(activate(admin, id, active.version + 1)), /^55000:version-conflict/);
    assert.match(await fail(activate(admin, active.id, active.version)), /^55000:invalid-state:ranking_active/);
    assert.match(await fail(activate(admin, randomUUID(), active.version)), /^P0002/);
    assert.match(await fail(`UPDATE radar.ranking_version SET status = 'active' WHERE id = '${id}'`), /^42501/);
    await q(activate(admin, id, active.version));
    const next = (await q<{ version: number; approver: string | null }>(`SELECT version, approved_by_admin_id AS approver FROM radar.ranking_version WHERE status = 'active'`))[0];
    assert.equal(next?.approver, S.adminApprover);
    await q(activate(admin, active.id, next?.version ?? 0));
    assert.deepEqual(await q(`SELECT id, status, retired_at IS NOT NULL AS retired FROM radar.ranking_version WHERE id IN ('${id}', '${active.id}') ORDER BY status`), [
      { id: active.id, status: 'active', retired: false }, { id, status: 'retired', retired: true }]);
  });

  // 4. Davet kodu: HMAC panele kapalı; sınırlar; iptal tekrarlanabilir.
  await asPanel(async ({ q, fail, admin, editor }) => {
    const id = randomUUID();
    const create = (sid: string, max = 5, days = 30, byte = 'd1', rid = id) => `SELECT identity.admin_create_beta_invite('${sid}', '${rid}', ${hex(byte)}, 'ABCD', ${max}, now() + interval '${days} days', 'Pilot grup', ${tail})`;
    assert.match(await fail(create(editor)), /^42501/);
    assert.match(await fail(create(admin, 0)), /precondition:max_uses/);
    assert.match(await fail(create(admin, 1001)), /precondition:max_uses/);
    assert.match(await fail(create(admin, 5, 0)), /precondition:expires_range/);
    assert.match(await fail(create(admin, 5, 400)), /precondition:expires_range/);
    await q(create(admin));
    assert.match(await fail(create(admin, 5, 30, 'd1', randomUUID())), /beta_invite_code_hmac_uq/);
    for (const sql of ['SELECT code_hmac FROM identity.beta_invite', 'SELECT email_normalized FROM identity.waitlist_entry', `UPDATE identity.beta_invite SET revoked_at = NULL`]) assert.match(await fail(sql), /^42501/, sql);
    const columns = (await q<{ c: string }>(`SELECT attname AS c FROM pg_attribute WHERE attrelid = 'identity.v_admin_beta_invite'::regclass AND attnum > 0`)).map((r) => r.c);
    assert.ok(!columns.some((c) => c.includes('hmac')));
    assert.deepEqual(await q(`SELECT state, source, max_uses AS max, use_count AS used, note FROM identity.v_admin_beta_invite WHERE id = '${id}'`), [{ state: 'active', source: 'panel', max: 5, used: 0, note: 'Pilot grup' }]);
    assert.deepEqual(await q(`SELECT source, state FROM identity.v_admin_beta_invite WHERE id IN ('${X(5)}', '${X(6)}', '${X(8)}') ORDER BY id`), [{ source: 'operator', state: 'active' }, { source: 'waitlist', state: 'active' }, { source: 'waitlist', state: 'expired' }]);
    const revoke = (sid: string, rid = id) => `SELECT identity.admin_revoke_beta_invite('${sid}', '${rid}', ${tail})`;
    assert.match(await fail(revoke(editor)), /^42501/);
    assert.match(await fail(revoke(admin, randomUUID())), /^P0002/);
    await q(revoke(admin));
    await q(revoke(admin));
    assert.deepEqual(await q(`SELECT action, count(*)::integer AS n FROM platform.audit_log WHERE object_id = '${id}' GROUP BY 1 ORDER BY 1`), [{ action: 'identity.beta_invite.create', n: 1 }, { action: 'identity.beta_invite.revoke', n: 1 }]);
    // Kodun HMAC'i denetim kaydında da yok.
    assert.deepEqual(await q(`SELECT count(*)::integer AS n FROM platform.audit_log WHERE object_id = '${id}' AND concat(before::text, after::text) LIKE '%d1d1d1%'`), [{ n: 0 }]);
  });

  // 5. Bekleme listesi: maskeli adres; davet olayı kutuda; worker kodu bir kez yazar; çıkarma kodu iptal eder.
  await asPanel(async ({ q, fail, admin, stale, editor }) => {
    const list = (status = 'NULL', marketing = 'NULL', after = 'NULL', limit = 50) => q<{ id: string; email_masked: string; marketing: string; invite_state: string | null }>(`SELECT id, email_masked, marketing, invite_state FROM identity.admin_waitlist(${status}, ${marketing}, ${after}, ${limit}) WHERE id::text LIKE '01900000-0000-7000-8001-%'`);
    const all = await list();
    assert.equal(all.length, 9);
    assert.ok(all.every((r) => /^.\*+/.test(r.email_masked) && !r.email_masked.includes('bekleyen')), JSON.stringify(all[0]));
    assert.deepEqual(all.map((r) => [r.marketing, r.invite_state]), [['confirmed', null], ['none', 'expired'], ['pending', null], ['none', null], ['none', null], ['none', 'active'], ['pending', 'used'], ['none', null], ['none', null]]);
    assert.deepEqual((await list(`'removed'`)).map((r) => r.id), [X(0x104)]);
    assert.deepEqual((await list('NULL', `'pending'`)).map((r) => r.id), [X(0x103), X(0x107)]);
    assert.deepEqual((await list('NULL', 'NULL', `'${X(0x107)}'`)).map((r) => r.id), [X(0x108), X(0x109)]);
    assert.deepEqual(await q('SELECT * FROM identity.admin_waitlist_counts()'), [{ waiting: 5, invited: 3, joined: 1, removed: 1 }]);

    const invite = (sid: string, ids: string[], days = 14) => `SELECT identity.admin_invite_waitlist('${sid}', ARRAY[${ids.map((x) => `'${x}'`).join(',')}]::uuid[], ${days}, ${tail}) AS r`;
    assert.match(await fail(invite(editor, [X(0x101)])), /^42501:not-admin/);
    assert.match(await fail(invite(stale, [X(0x101)])), /^42501:reauth-required/);
    assert.match(await fail(invite(admin, [])), /precondition:entry_count/);
    assert.match(await fail(invite(admin, Array.from({ length: 51 }, () => randomUUID()))), /precondition:entry_count/);
    assert.match(await fail(invite(admin, [X(0x101)], 61)), /precondition:valid_days/);
    await q(`INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('nil.bekleyen@synthetic.invalid', 'open')`);
    const missing = randomUUID();
    const [outcome] = await q<{ r: { id: string; outcome: string }[] }>(invite(admin, [X(0x102), X(0x101), X(0x106), X(0x104), X(0x108), missing]));
    assert.deepEqual(outcome?.r, [
      { id: X(0x102), outcome: 'invited' }, { id: X(0x101), outcome: 'invited' }, { id: X(0x106), outcome: 'already_invited' },
      { id: X(0x104), outcome: 'removed' }, { id: X(0x108), outcome: 'has_account' }, { id: missing, outcome: 'not_found' }]);
    assert.deepEqual((await q<{ r: { outcome: string }[] }>(invite(admin, [X(0x101)])))[0]?.r[0]?.outcome, 'already_invited', 'hazırlanan davet ikinci kez gitmez');

    const claim = (n: number, byte: string) => `SELECT * FROM identity.claim_waitlist_invite('${X(n)}', ${hex(byte)}, 'WXYZ')`;
    assert.deepEqual(await q(`SELECT aggregate_id AS id, payload FROM platform.outbox WHERE event_type = 'waitlist.invited' ORDER BY aggregate_id`), [
      { id: X(0x101), payload: { waitlistEntryId: X(0x101) } }, { id: X(0x102), payload: { waitlistEntryId: X(0x102) } }]);
    const claimed = (await q<{ invite_id: string; email: string; days: number }>(`SELECT invite_id, email, round(extract(epoch FROM expires_at - now()) / 86400)::integer AS days FROM identity.claim_waitlist_invite('${X(0x101)}', ${hex('d2')}, 'WXYZ')`))[0];
    assert.deepEqual([claimed?.email, claimed?.days], ['ayse.bekleyen@synthetic.invalid', 14]);
    assert.deepEqual(await q(claim(0x101, 'd3')), [], 'aynı iş ikinci kez çalışınca yeni kod yok');
    assert.deepEqual(await q(claim(0x103, 'd4')), [], 'davet edilmeyen kayda kod yazılmaz');
    const live = async () => (await q<{ ok: boolean }>(`SELECT identity.confirm_waitlist_invite('${claimed?.invite_id ?? ''}') AS ok`))[0]?.ok;
    assert.equal(await live(), true);

    const removed = (sid: string, n: number, value: boolean) => `SELECT identity.admin_set_waitlist_removed('${sid}', '${X(n)}', ${value}, ${tail})`;
    assert.match(await fail(removed(stale, 0x101, true)), /^42501:reauth-required/);
    assert.match(await fail(removed(editor, 0x101, true)), /^42501:not-admin/);
    await q(removed(admin, 0x101, true));
    await q(removed(admin, 0x101, true));
    assert.equal((await q<{ state: string }>(`SELECT state FROM identity.v_admin_beta_invite WHERE id = '${claimed?.invite_id ?? ''}'`))[0]?.state, 'revoked');
    assert.equal(await live(), false, 'çıkarılan kişiye bekleyen e-posta gitmez');
    assert.deepEqual(await q(`SELECT identity.marketing_email_allowed('ayse.bekleyen@synthetic.invalid') AS ok`), [{ ok: false }]);
    await q(removed(admin, 0x101, false));
    assert.deepEqual((await list()).slice(0, 1).map((r) => [r.marketing, r.invite_state]), [['confirmed', null]]);
    assert.deepEqual(await q(`SELECT action FROM platform.audit_log WHERE object_id = '${X(0x101)}' AND request_id = 'db-test' ORDER BY action`), [{ action: 'identity.waitlist.invite' }, { action: 'identity.waitlist.remove' }, { action: 'identity.waitlist.restore' }]);
    assert.deepEqual(await q(`SELECT count(*)::integer AS n FROM platform.audit_log WHERE request_id = 'db-test' AND concat(before::text, after::text) LIKE '%synthetic.invalid%'`), [{ n: 0 }]);

    // 6. Saklama: çıkarılan kayıt 12 ay sonra silinir, yenisi kalır.
    await q(`UPDATE identity.waitlist_entry SET removed_at = now() - interval '13 months' WHERE id = '${X(0x104)}'`);
    assert.deepEqual(await q(`SELECT platform.retention_step('waitlist_removed', 100) AS n`), [{ n: 1 }]);
    assert.match(await fail(`SELECT platform.retention_step('waitlist_removed', 0)`), /batch must be between/);
    assert.match(await fail(`SELECT platform.retention_step('bilinmeyen', 5)`), /unknown retention step/);
  }, migratorUrl);
  // Rol sınırı: panel adresi ve kodun HMAC'ini, worker listeyi göremez; davet fonksiyonu panelin rolüyle de çalışır.
  await asPanel(async ({ q, fail, admin }) => {
    for (const sql of [`SELECT * FROM identity.claim_waitlist_invite('${X(0x101)}', ${hex('d2')}, 'WXYZ')`, `UPDATE identity.waitlist_entry SET status = 'waiting'`, 'SELECT payload FROM platform.outbox']) assert.match(await fail(sql), /^42501/, sql);
    assert.equal((await q('SELECT id FROM identity.admin_waitlist(NULL, NULL, NULL, 3)')).length, 3);
    assert.deepEqual(await q(`SELECT identity.admin_invite_waitlist('${admin}', ARRAY['${X(0x109)}']::uuid[], 7, ${tail}) AS r`), [{ r: [{ id: X(0x109), outcome: 'invited' }] }]);
    await q(`SELECT identity.admin_set_waitlist_removed('${admin}', '${X(0x109)}', true, ${tail})`);
  });
  await inRollback(async ({ q, fail }) => {
    for (const sql of ['SELECT 1 FROM identity.waitlist_entry', 'SELECT 1 FROM identity.beta_invite', 'SELECT 1 FROM platform.setting', 'SELECT * FROM identity.admin_waitlist(NULL, NULL, NULL, 5)', `SELECT platform.retention_step_0068('otp_challenge', 5)`]) assert.match(await fail(sql), /^42501/, sql);
    assert.deepEqual(await q(`SELECT * FROM identity.claim_waitlist_invite('${X(0x103)}', ${hex('d4')}, 'WXYZ')`), [], 'davet edilmeyen kaydın adresi dönmez');
    assert.deepEqual(await q(`SELECT identity.confirm_waitlist_invite('${X(6)}') AS a, identity.confirm_waitlist_invite('${X(8)}') AS b`), [{ a: true, b: false }]);
  }, workerUrl);

  // 7. Eşzamanlı iki yazma: ikinci işlem kilidi bekler ve sürüm çakışması alır.
  await query(migratorUrl, `INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, last_reauth_at, idle_expires_at, absolute_expires_at)
    VALUES (${hex('c9')}, '${S.adminApprover}', '{pwd,otp}', NULL, now(), now(), now() + interval '30 minutes', now() + interval '8 hours')`);
  const sid = (await query<{ id: string }>(migratorUrl, `SELECT id FROM identity.admin_session WHERE token_hash = ${hex('c9')}`))[0]?.id ?? '';
  const [a, b] = [new pg.Client({ connectionString: migratorUrl }), new pg.Client({ connectionString: migratorUrl })];
  await Promise.all([a.connect(), b.connect()]);
  try {
    const change = `SELECT platform.admin_set_config('${sid}', 'flag', 'trips.guest_upgrade_bypasses_invite', 'false', 'Eşzamanlı deneme yazması', 1, ${tail})`;
    await a.query('BEGIN');
    await b.query('BEGIN');
    await a.query(change);
    const second = b.query(change).then(() => 'ok', (e: Error) => e.message);
    await a.query('ROLLBACK');
    assert.equal(await second, 'ok', 'ilk işlem geri alınınca ikincisi yazar');
    await a.query('BEGIN');
    const third = a.query(change).then(() => 'ok', (e: Error) => e.message);
    await b.query('ROLLBACK');
    assert.equal(await third, 'ok');
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
  await query(migratorUrl, `UPDATE identity.admin_session SET revoked_at = now(), revoke_reason = 'logout' WHERE id = '${sid}'`);

  // 8. Geri alma: davetsiz açılmış hesap kalır, geçmiş ve ayar tablosu gider; yeniden uygulanınca başlangıç değerleri gelir.
  await query(migratorUrl, `INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('acik.kayit@example.test', 'open')`);
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 79).length);
  assert.deepEqual(
    await query(migratorUrl, `SELECT to_regclass('platform.setting') AS a, to_regclass('platform.config_version') AS b, to_regprocedure('platform.retention_step_0068(text,integer)')::text AS c,
        (SELECT signup_via FROM identity.app_user WHERE email_normalized = 'acik.kayit@example.test') AS via, (SELECT count(*)::integer FROM platform.feature_flag WHERE key LIKE 'beta.%') AS flags, array_length(platform.retention_steps(), 1) AS n`),
    [{ a: null, b: null, c: null, via: 'beta_invite', flags: 0, n: 28 }],
  );
  assert.equal((await query<{ n: number }>(workerUrl, "SELECT platform.retention_step('otp_challenge', 10) AS n")).length, 1);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  await query(migratorUrl, `DELETE FROM identity.app_user WHERE email_normalized = 'acik.kayit@example.test'`);
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND ((admin_user_id IN ('${S.adminSubmitter}', '${S.adminApprover}') AND role = 'admin') OR (admin_user_id = '${S.adminVerifier}' AND role = 'ops_editor'))`);
  await clearOperationRows();
  await seed();
});

test('Destek görünümü (0080; ADM-08, AZ-04, AZ-05, API-02, BUS-02, SES-04, LOG-01, LOG-02): veri maskeli, her bakış kayıtlı; e-posta yalnız yeniden doğrulamış admine; birleştirme iki adı doğrular ve oturumları kapatır; destekten silme kullanıcınınkiyle aynı; geri alınabilir', async () => {
  await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  const X = (n: number) => `01900000-0000-7000-8001-${(0x700000 + n).toString(16).padStart(12, '0')}`;
  const [elif, zeynep, murat, trip] = [X(1), X(2), X(3), X(0x20)];
  const [organizer, member, can, canK] = [X(0x21), X(0x22), X(0x23), X(0x24)];
  const tail = `'db-test', '127.0.0.1'`;
  const hex = (byte: string) => `decode(repeat('${byte}', 32), 'hex')`;
  const reason = 'Kullanıcı destek kaydında istedi';
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id IN ('${S.adminSubmitter}', '${S.adminVerifier}', '${S.adminApprover}')`);
  for (const [who, role] of [[S.adminApprover, 'support'], [S.adminSubmitter, 'admin'], [S.adminVerifier, 'ops_editor']] as const) {
    await query(migratorUrl, `INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${who}', '${role}', 'bootstrap')`);
  }
  type H = Parameters<Parameters<typeof inRollback>[0]>[0];
  /** Destek, admin (yeniden doğrulamalı), doğrulaması eski ikisi ve yetkisiz bir editör. Varsayılan: panelin veritabanı rolü. */
  const asPanel = (fn: (h: H & Record<'support' | 'admin' | 'staleSupport' | 'staleAdmin' | 'editor', string>) => Promise<void>, url = adminUrl) =>
    inRollback(async ({ q, fail }) => {
      const session = async (user: string, byte: string, reauth = true) => {
        const sid = (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
          VALUES (${hex(byte)}, '${user}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
        if (reauth) await q(`UPDATE identity.admin_session SET last_reauth_at = now() WHERE id = '${sid}'`);
        return sid;
      };
      await fn({
        q, fail, support: await session(S.adminApprover, 'e1'), admin: await session(S.adminSubmitter, 'e2'),
        staleSupport: await session(S.adminApprover, 'e3', false), staleAdmin: await session(S.adminSubmitter, 'e4', false), editor: await session(S.adminVerifier, 'e5'),
      });
    }, url);
  const find = (sid: string, email: string) => `SELECT identity.admin_support_find_user('${sid}', '${email}', ${tail}) AS r`;
  const card = (sid: string, user: string) => `SELECT identity.admin_support_get_user('${sid}', '${user}', ${tail}) AS r`;
  const unmask = (sid: string, user: string, why = reason, ticket = 'DSK-1') => `SELECT * FROM identity.admin_support_unmask('${sid}', '${user}', '${why}', '${ticket}', ${tail})`;
  const plan = (sid: string, id: string) => `SELECT trips.admin_support_trip('${sid}', '${id}', ${tail}) AS r`;
  const merge = (sid: string, source: string, target: string, names: [string, string], version = 1, id = trip) =>
    `SELECT trips.admin_support_merge_members('${sid}', '${id}', '${source}', '${target}', '${names[0]}', '${names[1]}', ${version}, '${reason}', 'DSK-2', ${tail})`;
  const remove = (sid: string, user: string, channel = 'email') => `SELECT * FROM identity.admin_support_request_deletion('${sid}', '${user}', '${channel}', '${reason}', 'DSK-3', ${tail})`;
  type Row = { r: Record<string, unknown> | null };

  // 1. Panelin rolü: tablolar kapalı, yardımcı fonksiyonlar kapalı; açık olan altı fonksiyon rolü oturumdan çözer.
  await asPanel(async ({ q, fail, support, admin, staleSupport, staleAdmin, editor }) => {
    for (const sql of ['SELECT 1 FROM identity.app_user', 'SELECT 1 FROM trips.trip', 'SELECT 1 FROM trips.trip_member', 'SELECT 1 FROM ledger.expense', 'SELECT 1 FROM ledger.payout_info',
      'SELECT 1 FROM identity.deletion_request', `SELECT identity.support_user('${elif}')`, `SELECT * FROM identity.schedule_account_deletion('${elif}')`, `SELECT trips.apply_member_merge('${trip}', '${canK}', '${can}', NULL)`,
      `SELECT * FROM identity.support_deletion_recipient('${X(0x12)}')`, 'SELECT * FROM identity.support_deletions_to_forget(5)']) assert.match(await fail(sql), /^42501/, sql);
    for (const sql of [find(editor, 'elif.destek@synthetic.invalid'), card(editor, elif), plan(editor, trip), unmask(support, elif), unmask(editor, elif),
      merge(admin, canK, can, ['Can K.', 'Can']), remove(admin, elif), find(randomUUID(), 'elif.destek@synthetic.invalid')]) assert.match(await fail(sql), /^42501:not-admin/, sql);
    for (const sql of [unmask(staleAdmin, elif), merge(staleSupport, canK, can, ['Can K.', 'Can']), remove(staleSupport, elif)]) assert.match(await fail(sql), /^42501:reauth-required/, sql);
    assert.equal((await q<Row>(find(staleSupport, 'elif.destek@synthetic.invalid')))[0]?.r?.['id'], elif, 'maskeli okuma yeniden doğrulama istemez');
    // Panel rolüyle uçtan uca (geri alınır).
    await q(merge(support, canK, can, ['Can K.', 'Can']));
    assert.equal((await q(remove(support, elif))).length, 1);
  });

  await asPanel(async ({ q, fail, support, admin }) => {
    // 2. Arama: tam eşleşme; adres, IBAN ve sağlayıcı kimliği dönmez. Bulunamayan arama da kayda girer.
    await q(`INSERT INTO ledger.payout_info (user_id, iban_ciphertext, wrapped_dek, kek_key_id, key_version, iban_last4)
      SELECT '${elif}', decode(repeat('ab', 54), 'hex'), decode(repeat('ab', 60), 'hex'), 'test', 1, '1326'`);
    const found = (await q<Row>(find(support, 'elif.destek@synthetic.invalid')))[0]?.r ?? {};
    assert.deepEqual(Object.keys(found).sort(), ['activeTripCount', 'authMethods', 'createdAt', 'deletionScheduledAt', 'displayName', 'emailMasked', 'hasPayoutInfo', 'id', 'lastLoginAt', 'status']);
    assert.deepEqual([found['emailMasked'], found['displayName'], found['status'], found['authMethods'], found['activeTripCount'], found['hasPayoutInfo']], ['e***@s***.invalid', 'Elif Kaya', 'active', ['email', 'google'], 1, true]);
    for (const none of ['elif.destek', 'elif%', 'yok@synthetic.invalid']) assert.equal((await q<Row>(find(support, none)))[0]?.r, null, none);
    assert.equal((await q<Row>(find(support, 'murat.destek@synthetic.invalid')))[0]?.r?.['status'], 'pending_deletion');

    // 3. Kart: yalnız etkin üyelik ve silinmemiş plan.
    const trips = async () => ((await q<Row>(card(admin, elif)))[0]?.r?.['trips'] as { id: string; role: string; memberCount: number }[]).map((t) => [t.id, t.role, t.memberCount]);
    assert.deepEqual(await trips(), [[trip, 'organizer', 5]]);
    await q('SAVEPOINT gone');
    await q(`UPDATE trips.trip SET deleted_at = now(), purge_after = now() WHERE id = '${trip}'`);
    assert.deepEqual(await trips(), []);
    assert.match(await fail(plan(support, trip)), /^P0002/);
    assert.match(await fail(merge(support, canK, can, ['Can K.', 'Can'])), /^P0002/);
    await q('ROLLBACK TO SAVEPOINT gone');
    assert.match(await fail(card(support, randomUUID())), /^P0002/);

    // 4. Maskesiz e-posta: gerekçedeki adres ve telefon kayda düşmez, yanıtın kimliği kaydın kimliğidir.
    const [open] = await q<{ email: string; audit_log_id: string }>(unmask(admin, elif, 'elif.destek@synthetic.invalid adresine yanıt yazılacak', '0532 123 45 67'));
    assert.equal(open?.email, 'elif.destek@synthetic.invalid');
    assert.deepEqual(await q(`SELECT action, actor_id, object_id, reason, after FROM platform.audit_log WHERE id = '${open?.audit_log_id ?? ''}'`), [
      { action: 'identity.user.support_unmask', actor_id: S.adminSubmitter, object_id: elif, reason: '[REDACTED] adresine yanıt yazılacak', after: { fields: ['email'], ticketRef: '[REDACTED]' } }]);
    assert.match(await fail(unmask(admin, randomUUID())), /^P0002/);

    // 5. Plan: adlar maskeli; tutar, oy ve kısıt alanı yok.
    const view = (await q<Row>(plan(support, trip)))[0]?.r ?? {};
    assert.deepEqual(Object.keys(view).sort(), ['booking', 'createdAt', 'expenseCount', 'id', 'members', 'settlementLinkCount', 'status', 'title', 'version']);
    assert.equal(view['expenseCount'], 2);
    // Rezervasyon (0085): yalnız durum ve iki tarih; tesis adı ve kapora oranı yok.
    assert.deepEqual(Object.keys((view['booking'] as Row) ?? {}).sort(), ['depositDueOn', 'freeCancelUntil', 'status']);
    assert.deepEqual((view['members'] as Record<string, unknown>[]).map((m) => [m['id'], m['displayNameMasked'], m['role'], m['isGuest'], m['rsvp']]), [
      [organizer, 'E***', 'organizer', false, 'going'], [member, 'Z***', 'member', false, 'going'], [can, 'C***', 'guest', true, 'going'], [X(0x25), 'D***', 'guest', true, 'maybe'], [canK, 'C***', 'guest', true, 'pending']]);

    // 6. Birleştirme kuralları.
    assert.match(await fail(merge(support, canK, can, ['Can K.', 'Can'], 2)), /version-conflict/);
    assert.match(await fail(merge(support, can, can, ['Can', 'Can'])), /precondition:same_member/);
    assert.match(await fail(merge(support, randomUUID(), can, ['Can K.', 'Can'])), /precondition:source_unknown/);
    assert.match(await fail(merge(support, canK, randomUUID(), ['Can K.', 'Can'])), /precondition:target_unknown/);
    assert.match(await fail(merge(support, member, can, ['Zeynep', 'Can'])), /precondition:source_not_guest/);
    for (const names of [['Can', 'Can'], ['Can K.', 'Can K.'], ['', '']] as [string, string][]) assert.match(await fail(merge(support, canK, can, names)), /precondition:name_mismatch/, names.join('|'));
    await q('SAVEPOINT closed');
    await q(`UPDATE trips.trip SET status = 'cancelled' WHERE id = '${trip}'`);
    assert.match(await fail(merge(support, canK, can, ['Can K.', 'Can'])), /invalid-state:trip_closed/);
    await q('ROLLBACK TO SAVEPOINT closed');

    // 7. Birleştirme: harcama hedefe geçer, kaynağın oturumu kapanır, bekleyen öneri iptal olur; ad büyük/küçük harfe bakmaz.
    await q(`INSERT INTO identity.session (token_hash, kind, guest_trip_id, guest_member_id, idle_expires_at, absolute_expires_at)
      VALUES (${hex('f1')}, 'guest', '${trip}', '${canK}', now() + interval '30 days', now() + interval '30 days'), (${hex('f2')}, 'guest', '${trip}', '${can}', now() + interval '30 days', now() + interval '30 days')`);
    await q(`INSERT INTO trips.member_merge_request (trip_id, source_member_id, target_member_id, method, proposed_by_member_id, expires_at)
      VALUES ('${trip}', '${canK}', '${can}', 'organizer_proposal', '${organizer}', now() + interval '48 hours')`);
    await q(merge(support, canK, can, ['  can  k.', 'CAN']));
    assert.deepEqual(await q(`SELECT removal_kind, merged_into_member_id AS target FROM trips.trip_member WHERE id = '${canK}'`), [{ removal_kind: 'merged', target: can }]);
    assert.deepEqual(await q(`SELECT DISTINCT payer_member_id AS p FROM ledger.expense WHERE id = '${X(0x29)}'`), [{ p: can }]);
    assert.deepEqual(await q(`SELECT guest_member_id AS m, revoke_reason AS r FROM identity.session WHERE guest_trip_id = '${trip}' ORDER BY 1`), [{ m: can, r: null }, { m: canK, r: 'member_removed' }]);
    assert.deepEqual(await q(`SELECT status FROM trips.member_merge_request WHERE trip_id = '${trip}'`), [{ status: 'cancelled' }]);
    assert.deepEqual(await q(`SELECT t.version, t.active_member_count AS n, a.actor_id, a.reason, a.before, a.after FROM trips.trip t JOIN platform.audit_log a ON a.object_id = t.id AND a.action = 'trips.member.support_merge' AND a.request_id = 'db-test' WHERE t.id = '${trip}'`), [
      { version: 2, n: 4, actor_id: S.adminApprover, reason, before: { sourceMemberId: canK, version: 1 }, after: { targetMemberId: can, targetRole: 'guest', revokedSessions: 1, ticketRef: 'DSK-2' } }]);
    assert.match(await fail(merge(support, canK, can, ['Can K.', 'Can'], 2)), /precondition:source_unknown/, 'birleşen kayıt ikinci kez birleşmez');

    // 8. Silme: 14 gün, web ve mobil oturumlar hemen biter, olay ve kayıt aynı transaction'da.
    await q(`INSERT INTO identity.session (token_hash, kind, user_id, idle_expires_at, absolute_expires_at) VALUES (${hex('f3')}, 'user', '${zeynep}', now() + interval '1 day', now() + interval '2 days')`);
    const [scheduled] = await q<{ id: string; requested_by: string; days: number }>(`SELECT id, requested_by, round(extract(epoch FROM scheduled_at - created_at) / 86400)::integer AS days FROM identity.admin_support_request_deletion('${support}', '${zeynep}', 'written', '${reason}', 'DSK-3', ${tail})`);
    assert.deepEqual([scheduled?.requested_by, scheduled?.days], [S.adminApprover, 14]);
    assert.deepEqual(await q(`SELECT u.status, r.channel, r.ticket_ref, r.analytics_pending, (SELECT revoke_reason FROM identity.session WHERE user_id = u.id) AS session FROM identity.app_user u JOIN identity.deletion_request r ON r.subject_id = u.id WHERE u.id = '${zeynep}'`), [
      { status: 'pending_deletion', channel: 'written', ticket_ref: 'DSK-3', analytics_pending: true, session: 'account_deleted' }]);
    assert.deepEqual(await q(`SELECT aggregate_id AS id, payload FROM platform.outbox WHERE event_type = 'account.deletion_scheduled'`), [{ id: scheduled?.id, payload: { deletionRequestId: scheduled?.id } }]);
    assert.match(await fail(remove(support, zeynep)), /invalid-state:deletion_pending/);
    assert.match(await fail(remove(support, randomUUID())), /precondition:user_unknown/);
    assert.match(await fail(remove(support, elif, 'self')), /precondition:channel/);
    await q(`UPDATE identity.app_user SET status = 'suspended' WHERE id = '${elif}'`);
    assert.match(await fail(remove(support, elif)), /invalid-state:user_suspended/);

    // 9. E-postanın alıcısı yalnız talep beklerken; analitik satırları bir kez silinir.
    const recipient = () => q<{ email: string }>(`SELECT email FROM identity.support_deletion_recipient('${scheduled?.id ?? ''}')`);
    assert.deepEqual(await recipient(), [{ email: 'zeynep.destek@synthetic.invalid' }]);
    assert.equal((await q(`INSERT INTO platform.analytics_event (event_name, actor_ref) SELECT event_name, ${hex('aa')} FROM platform.analytics_event LIMIT 1 RETURNING id`)).length, 1);
    assert.deepEqual(await q(`SELECT user_id FROM identity.support_deletions_to_forget(10) WHERE request_id = '${scheduled?.id ?? ''}'`), [{ user_id: zeynep }]);
    // Bir saat temizlenmeyen talep saatlik saklama işinin adımını düşürür (A-14'te görünür); taze talep düşürmez.
    const late = "SELECT platform.retention_step('support_deletion', 10) AS n";
    assert.deepEqual(await q(late), [{ n: 0 }]);
    await q(`UPDATE identity.deletion_request SET requested_at = now() - interval '61 minutes' WHERE id = '${scheduled?.id ?? ''}'`);
    assert.match(await fail(late), /support deletion cleanup is late/);
    await q(`SELECT identity.forget_support_deletion('${scheduled?.id ?? ''}', ${hex('aa')})`);
    await q(`SELECT identity.forget_support_deletion('${scheduled?.id ?? ''}', ${hex('aa')})`);
    assert.deepEqual(await q(late), [{ n: 0 }]);
    assert.deepEqual(await q("SELECT affected, result FROM platform.retention_run WHERE step = 'support_deletion' AND started_at = now()"), [{ affected: 1, result: 'ok' }], 'tek temizlik, tek kayıt');
    assert.deepEqual(await q(`SELECT (SELECT count(*)::integer FROM platform.analytics_event WHERE actor_ref = ${hex('aa')}) AS events, (SELECT count(*)::integer FROM identity.support_deletions_to_forget(10)) AS waiting`), [{ events: 0, waiting: 0 }]);
    await q(`SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', '${zeynep}', true)`);
    assert.deepEqual(await q('SELECT identity.restore_account() AS r'), [{ r: 'restored' }]);
    assert.deepEqual(await recipient(), [], 'geri alınan talebin e-postası gitmez');

    // 10. Her bakış ve değişiklik bir satır; hiçbirinde ham adres yok.
    assert.deepEqual(await q(`SELECT action, count(*)::integer AS n FROM platform.audit_log WHERE request_id = 'db-test' AND actor_id IN ('${S.adminApprover}', '${S.adminSubmitter}') AND action LIKE '%support%' GROUP BY 1 ORDER BY 1`), [
      { action: 'identity.user.support_delete_request', n: 1 }, { action: 'identity.user.support_search', n: 5 }, { action: 'identity.user.support_unmask', n: 1 },
      { action: 'identity.user.support_view', n: 1 }, { action: 'trips.member.support_merge', n: 1 }, { action: 'trips.trip.support_view', n: 1 }]);
    assert.deepEqual(await q(`SELECT count(*)::integer AS n FROM platform.audit_log WHERE request_id = 'db-test' AND concat(reason, before::text, after::text) LIKE '%synthetic.invalid%'`), [{ n: 0 }]);
  }, migratorUrl);

  // 11. Kullanıcının kendi isteği aynı fonksiyondan geçer: kanal `self`, destek alanları boş.
  await inRollback(async ({ q, fail }) => {
    await q(`SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', '${elif}', true)`);
    assert.deepEqual(await q('SELECT outcome FROM identity.request_account_deletion()'), [{ outcome: 'scheduled' }]);
    assert.deepEqual(await q('SELECT outcome FROM identity.request_account_deletion()'), [{ outcome: 'already' }]);
    for (const sql of [`SELECT * FROM identity.schedule_account_deletion('${zeynep}')`, find(randomUUID(), 'a@b.co'), plan(randomUUID(), trip)]) assert.match(await fail(sql), /^42501/, sql);
  }, apiUrl);
  await inRollback(async ({ fail }) => {
    await fail(`UPDATE identity.deletion_request SET channel = 'self' WHERE ticket_ref IS NOT NULL`).then((r) => assert.match(r, /deletion_request_support_ck/));
  });

  // 12. Eşzamanlı iki birleştirme: ikincisi kilidi bekler, sürüm çakışması alır; borç iki kez taşınmaz.
  await query(migratorUrl, `INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, last_reauth_at, idle_expires_at, absolute_expires_at)
    VALUES (${hex('e9')}, '${S.adminApprover}', '{pwd,otp}', NULL, now(), now(), now() + interval '30 minutes', now() + interval '8 hours')`);
  const sid = (await query<{ id: string }>(migratorUrl, `SELECT id FROM identity.admin_session WHERE token_hash = ${hex('e9')}`))[0]?.id ?? '';
  const [a, b] = [new pg.Client({ connectionString: migratorUrl }), new pg.Client({ connectionString: migratorUrl })];
  await Promise.all([a.connect(), b.connect()]);
  try {
    await a.query('BEGIN');
    await a.query(merge(sid, canK, can, ['Can K.', 'Can']));
    const second = b.query(merge(sid, canK, X(0x25), ['Can K.', 'Derya'])).then(() => 'ok', (e: Error) => e.message);
    await a.query('COMMIT');
    assert.equal(await second, 'version-conflict');
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
  await query(migratorUrl, `UPDATE identity.admin_session SET revoked_at = now(), revoke_reason = 'logout' WHERE id = '${sid}'`);

  // 13. Geri alma: bekleyen talep kalır, destek sütunları gider; kullanıcı akışı eski hâliyle çalışır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 80).length);
  assert.deepEqual(await query(migratorUrl, `SELECT to_regprocedure('identity.schedule_account_deletion(uuid)')::text AS f, to_regprocedure('trips.admin_support_trip(uuid,uuid,text,inet)')::text AS t,
      (SELECT count(*)::integer FROM information_schema.columns WHERE table_schema = 'identity' AND table_name = 'deletion_request' AND column_name IN ('channel', 'ticket_ref', 'requested_by_admin_id', 'analytics_pending')) AS cols,
      (SELECT status FROM identity.deletion_request WHERE subject_id = '${murat}') AS kept`), [{ f: null, t: null, cols: 0, kept: 'scheduled' }]);
  await inRollback(async ({ q }) => {
    await q(`SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', '${elif}', true)`);
    assert.deepEqual(await q('SELECT outcome FROM identity.request_account_deletion()'), [{ outcome: 'scheduled' }]);
  });
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id IN ('${S.adminSubmitter}', '${S.adminVerifier}', '${S.adminApprover}')`);
  await clearOperationRows();
  await seed();
});

test('AI yönetimi (0081; ADM-11, AI-03, API-02, AZ-05, BUS-02, EXC-01, INP-01, LOG-01): bütçe ayar olarak sürümlenir; modelin tek açık fiyatı olur ve geçmiş değişmez; devre kesici yalnız kendi döneminde açılır ve gerekçeyle kapanır; servis durumu son raporu korur; panel defteri kişisiz görür; geri alınabilir', async () => {
  await seed();
  const tail = `'db-test', '127.0.0.1'`;
  const reason = 'Sağlayıcının fiyat sayfası';
  const hex = (byte: string) => `decode(repeat('${byte}', 32), 'hex')`;
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id IN ('${S.adminSubmitter}', '${S.adminVerifier}')`);
  for (const [who, role] of [[S.adminSubmitter, 'admin'], [S.adminVerifier, 'support']] as const) {
    await query(migratorUrl, `INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${who}', '${role}', 'bootstrap')`);
  }
  const asPanel = (fn: (h: Parameters<Parameters<typeof inRollback>[0]>[0] & Record<'admin' | 'stale' | 'support', string>) => Promise<void>, url = adminUrl) =>
    inRollback(async ({ q, fail }) => {
      const session = async (user: string, byte: string, reauth = true) => {
        const sid = (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
          VALUES (${hex(byte)}, '${user}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
        if (reauth) await q(`UPDATE identity.admin_session SET last_reauth_at = now() WHERE id = '${sid}'`);
        return sid;
      };
      await fn({ q, fail, admin: await session(S.adminSubmitter, 'd1'), stale: await session(S.adminSubmitter, 'd2', false), support: await session(S.adminVerifier, 'd3') });
    }, url);
  const price = (sid: string, id: string, o: { provider?: string; model?: string; input?: string; output?: string; region?: string; url?: string; verified?: string; replaces?: string | null } = {}) =>
    `SELECT assistant.admin_add_price('${sid}', '${id}', '${o.provider ?? 'ornek'}', '${o.model ?? 'db-test-model'}', NULL, ${o.input ?? '1000000'}, ${o.output ?? '5000000'}, NULL, NULL, ${o.region ?? '1'},
      '${o.url ?? 'https://example.com/fiyat'}', ${o.verified ?? "now() - interval '1 day'"}, ${o.replaces == null ? 'NULL' : `'${o.replaces}'`}, '${reason}', ${tail})`;
  const close = (sid: string, epoch: number) => `SELECT assistant.admin_close_breaker('${sid}', ${epoch}, 'İstem düzeltildi, yeniden açılıyor', ${tail})`;
  const trip = (epoch: number, samples: number, rejected: number) => `SELECT assistant.open_narration_breaker(${epoch}, ${samples}, ${rejected}) AS r`;
  const [p1, p2, p3] = [randomUUID(), randomUUID(), randomUUID()];

  // 1. Bütçe ayarı sürüm 1 ile gelir; panel geçmişi okur.
  assert.deepEqual(await query(migratorUrl, `SELECT s.version, v.version AS history, s.value = v.value AS same, s.value -> 'globalDayMicros' AS day FROM platform.setting s JOIN platform.config_version v ON v.kind = 'setting' AND v.key = s.key WHERE s.key = 'ai.budget'`), [
    { version: 1, history: 1, same: true, day: 15000000 }]);

  // 2. Panelin rolü: defter, sayaç ve yazma kapalı; işlev rolü oturumdan çözer.
  await asPanel(async ({ q, fail, admin, stale, support }) => {
    for (const sql of ['SELECT 1 FROM assistant.ai_call_ledger', 'SELECT 1 FROM assistant.ai_budget_counter', 'UPDATE assistant.narration_breaker SET open = false',
      `UPDATE assistant.model_price SET input_micros_per_mtok = 1`, 'DELETE FROM assistant.model_price', `SELECT assistant.record_service_state('ready', NULL, NULL, NULL)`, trip(1, 50, 5),
      `SELECT assistant.ai_settle(uuidv7(), now(), 'ok', 1, 1, 0, 0, 1, 1, NULL, NULL)`]) assert.match(await fail(sql), /^42501/, sql);
    assert.match(await fail(price(support, p1)), /^42501:not-admin/);
    assert.match(await fail(price(stale, p1)), /^42501:reauth-required/);
    assert.match(await fail(close(support, 1)), /^42501:not-admin/);
    assert.match(await fail(close(stale, 1)), /^42501:reauth-required/);

    // 3. Fiyat: sıfır, geniş katsayı, http adresi, gelecekteki ya da eski doğrulama yazılmaz.
    for (const [o, want] of [[{ input: '0' }, /precondition:amount/], [{ output: 'NULL' }, /precondition:amount/], [{ region: '0.1' }, /precondition:region/], [{ region: 'NULL' }, /precondition:region/],
      [{ verified: "now() + interval '1 hour'" }, /precondition:verified_at/], [{ verified: "now() - interval '40 days'" }, /precondition:verified_at/], [{ url: 'http://example.com' }, /model_price_source_ck/]] as const) {
      assert.match(await fail(price(admin, p1, o)), want, JSON.stringify(o));
    }
    await q(price(admin, p1));
    assert.match(await fail(price(admin, p2)), /invalid-state:price_changed/, 'açık fiyat görülmeden yenisi yazılmaz');
    // Sağlayıcı değişse de modelin tek açık fiyatı kalır; eskisinin tutarı değişmez, dönemler üst üste binmez.
    await q(price(admin, p2, { provider: 'ornek-2', input: '2000000', replaces: p1 }));
    assert.deepEqual(await q(`SELECT id, input_micros_per_mtok::int AS input, valid_to IS NULL AS open, reason FROM assistant.model_price WHERE model_id = 'db-test-model' ORDER BY valid_from`), [
      { id: p1, input: 1000000, open: false, reason }, { id: p2, input: 2000000, open: true, reason }]);
    assert.deepEqual(await q(`SELECT a.valid_to = b.valid_from AS joined FROM assistant.model_price a, assistant.model_price b WHERE a.id = '${p1}' AND b.id = '${p2}'`), [{ joined: true }]);
    assert.match(await fail(price(admin, p3, { replaces: p1 })), /invalid-state:price_changed/);
  });

  await asPanel(async ({ q, fail, admin }) => {
    // 4. Rezervasyon panelden girilen fiyatı kullanır; istem sürümü ve ret nedeni deftere yazılır.
    await q(price(admin, p1));
    const actor = randomUUID();
    const reserve = async (kind = 'user') => {
      const id = randomUUID();
      const [r] = await q<{ status: string; created_at: Date; cost: string }>(`SELECT status, created_at, reserved_cost_micros::text AS cost FROM assistant.ai_reserve('${id}', '${actor}', '${kind}', 'narrate', 'db-test-model', 1, 2000, 400, 20, 100000, 3000000, 15000000, 300000000)`);
      return { id, status: r?.status, at: r?.created_at.toISOString() ?? '', cost: r?.cost };
    };
    const first = await reserve();
    assert.deepEqual([first.status, first.cost], ['reserved', '4000']);
    await q(`SELECT assistant.ai_settle('${first.id}', '${first.at}', 'rejected_output', 1000, 100, 0, 0, 1, 900, 'v4_numeric_in_text', 'narrate-1.abc')`);
    const old = await reserve('anonymous');
    // Eski imza (süpürme işi, yayındaki önceki sürüm) sürümsüz kapatır.
    await q(`SELECT assistant.ai_settle('${old.id}', '${old.at}', 'ok', 1000, 100, 0, 0, 1, 900, NULL)`);
    const bad = await reserve();
    assert.match(await fail(`SELECT assistant.ai_settle('${bad.id}', '${bad.at}', 'ok', 1, 1, 0, 0, 1, 1, NULL, 'kişi yazdı: selam')`), /ai_call_ledger_prompt_ck/, 'sürüm alanına metin yazılamaz');
    // 5. Görünüm: kişi yok; ortak pay ayrı toplam.
    const rows = await q<Record<string, unknown>>(`SELECT * FROM assistant.v_admin_ai_call WHERE model_id = 'db-test-model' ORDER BY created_at, id`);
    assert.equal(rows.length, 3);
    assert.ok(rows.every((r) => !('actor_ref' in r) && !JSON.stringify(r).includes(actor)));
    assert.deepEqual(await q(`SELECT status, code, prompt_version AS v, actor_kind AS k, cost_micros::int AS c FROM assistant.v_admin_ai_call WHERE id IN ('${first.id}', '${old.id}') ORDER BY status DESC`), [
      { status: 'rejected_output', code: 'v4_numeric_in_text', v: 'narrate-1.abc', k: 'user', c: 1500 }, { status: 'ok', code: null, v: null, k: 'anonymous', c: 1500 }]);
    const [spend] = await q<Record<string, string>>(`SELECT cost_micros, reserved_micros, pool_cost_micros, pool_reserved_micros FROM assistant.v_admin_ai_spend WHERE day = assistant.ai_day(now())`);
    assert.ok(Number(spend?.['cost_micros']) >= 3000 && Number(spend?.['reserved_micros']) >= 4000 && Number(spend?.['pool_cost_micros']) >= 1500, JSON.stringify(spend));

    // 6. Devre kesici: başka dönemin sayacı açamaz; açıkken ikinci açılış sayıyı değiştirmez; kapatma dönemi ilerletir.
    const state = () => q(`SELECT epoch, open, sample_count AS n, rejected_count AS r, closed_by_admin_id AS who FROM assistant.narration_breaker`);
    assert.match(await fail(close(admin, 1)), /invalid-state:breaker_closed/);
    assert.deepEqual([await q(trip(2, 60, 6)), await q(trip(1, 60, 6)), await q(trip(1, 90, 9))], [[{ r: false }], [{ r: true }], [{ r: false }]]);
    assert.deepEqual(await state(), [{ epoch: 1, open: true, n: 60, r: 6, who: null }]);
    assert.match(await fail(close(admin, 2)), /version-conflict/);
    await q(close(admin, 1));
    assert.deepEqual(await state(), [{ epoch: 2, open: false, n: 60, r: 6, who: S.adminSubmitter }]);
    assert.deepEqual(await q(trip(1, 80, 8)), [{ r: false }], 'kapatmadan önceki retler yeniden açamaz');

    // 7. Servis durumu: yanıt gelmezse son rapor ve zamanı durur; kaynak dışı durum ve büyük rapor yazılmaz.
    const record = (st: string, err: string | null, report: string | null) => `SELECT assistant.record_service_state('${st}', ${err === null ? 'NULL' : `'${err}'`}, 'db-test-model', ${report === null ? 'NULL' : `'${report}'::jsonb`})`;
    await q('DELETE FROM assistant.service_state');
    await q(record('unreachable', 'timeout', null));
    assert.deepEqual(await q('SELECT state, report, last_ok_at FROM assistant.service_state'), [{ state: 'unreachable', report: null, last_ok_at: null }]);
    await q(record('ready', null, '{"ready": true}'));
    await q(record('unreachable', 'timeout', null));
    assert.deepEqual(await q('SELECT state, error_code AS e, report, last_ok_at IS NOT NULL AS seen, configured_model AS m FROM assistant.service_state'), [{ state: 'unreachable', e: 'timeout', report: { ready: true }, seen: true, m: 'db-test-model' }]);
    assert.match(await fail(record('fine', null, null)), /service_state_state_ck/);
    assert.match(await fail(record('ready', null, JSON.stringify({ a: 'x'.repeat(9000) }))), /service_state_report_ck/);

    // 8. Denetim kaydı: kim, neyi, hangi gerekçeyle.
    assert.deepEqual(await q(`SELECT action, object_type AS t, actor_id AS who, before, after FROM platform.audit_log WHERE request_id = 'db-test' AND action LIKE 'assistant.%' AND occurred_at >= now() ORDER BY action`), [
      { action: 'assistant.model_price.create', t: 'ai_model_price', who: S.adminSubmitter, before: null, after: { provider: 'ornek', model: 'db-test-model', inputMicros: 1000000, outputMicros: 5000000, sourceUrl: 'https://example.com/fiyat' } },
      { action: 'assistant.narration_breaker.close', t: 'ai_breaker', who: S.adminSubmitter, before: { epoch: 1, openedAt: (await q<{ o: string }>('SELECT to_jsonb(opened_at) AS o FROM assistant.narration_breaker'))[0]?.o, samples: 60, rejected: 6 }, after: { epoch: 2 } }]);
  }, migratorUrl);

  // 9. Site rolü: devre kesicinin yalnız iki alanı; durum satırı ve gerekçe okunmaz, kapatılamaz.
  await inRollback(async ({ q, fail }) => {
    assert.equal((await q('SELECT epoch, open FROM assistant.narration_breaker')).length, 1);
    for (const sql of ['SELECT close_reason FROM assistant.narration_breaker', 'SELECT 1 FROM assistant.service_state', 'SELECT 1 FROM assistant.v_admin_ai_call', 'SELECT 1 FROM assistant.model_price', close(randomUUID(), 1)]) {
      assert.match(await fail(sql), /^42501/, sql);
    }
  }, apiUrl);

  // 10. Geri alma: bütçe ayarı ve geçmişi gider; eski kapanış imzası çalışır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 81).length);
  assert.deepEqual(await query(migratorUrl, `SELECT to_regclass('assistant.service_state')::text AS t, to_regclass('assistant.v_admin_ai_call')::text AS v, (SELECT count(*)::integer FROM platform.setting WHERE key = 'ai.budget') AS s,
      (SELECT count(*)::integer FROM platform.config_version WHERE key = 'ai.budget') AS h, (SELECT tgenabled FROM pg_trigger WHERE tgname = 'config_version_immutable') AS guard`), [{ t: null, v: null, s: 0, h: 0, guard: 'O' }]);
  await inRollback(async ({ q }) => {
    await q(`INSERT INTO assistant.model_price (provider, model_id, input_micros_per_mtok, output_micros_per_mtok, source_url, verified_at, valid_from) VALUES ('ornek', 'db-test-model', 1000000, 5000000, 'https://example.com', now(), now())`);
    const id = randomUUID();
    const [r] = await q<{ created_at: Date }>(`SELECT created_at FROM assistant.ai_reserve('${id}', '${randomUUID()}', 'user', 'parse', 'db-test-model', 1, 2000, 400, 20, 100000, NULL, 15000000, NULL)`);
    assert.deepEqual(await q(`SELECT assistant.ai_settle('${id}', '${r?.created_at.toISOString() ?? ''}', 'ok', 1000, 100, 0, 0, 1, 900, NULL)::int AS c`), [{ c: 1500 }]);
  });
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id IN ('${S.adminSubmitter}', '${S.adminVerifier}')`);
  await seed();
});

test('Bağlantı durumu ve güvenlik olayları (0082; ADM-12, API-02, AZ-01, AZ-05, EXC-01, KEY-01, LOG-01, LOG-02): her süreç yalnız kendi adına ve sabit kodla yazar; gelecekteki an kısılır, eski kopya silinir; panel olayın maskeli hâlini görür, tablosunu göremez; örnekler her grubu gösterir; geri alınabilir', async () => {
  await seed();
  const state = (o: Record<string, unknown> = {}) => ({ integration: 'weather', provider: 'open_meteo', mode: 'live', breaker: 'closed', failures: 0, lastOkMs: null, lastErrorMs: null, lastErrorCode: null, ...o });
  const record = (service: string, instance: string, ...states: object[]) => `SELECT platform.record_${service}_integrations('${instance}', '${JSON.stringify(states)}'::jsonb)`;
  const [a, b] = [randomUUID(), randomUUID()];

  // 1. Yetki: yazma yalnız kendi sarmalayıcısıyla; tabloyu yalnız panel okur, olay tablosunu panel de okuyamaz.
  for (const [url, own, others] of [[apiUrl, 'api', ['worker', 'admin']], [workerUrl, 'worker', ['api', 'admin']], [adminUrl, 'admin', ['api', 'worker']]] as const) {
    await inRollback(async ({ q, fail }) => {
      await q(record(own, a, state()));
      for (const other of others) assert.match(await fail(record(other, a, state())), /^42501/, `${own} ${other}`);
      for (const sql of [`SELECT platform.record_integrations_0082('api', '${a}', '[]')`, 'DELETE FROM platform.integration_state', `UPDATE platform.integration_state SET failures = 0`]) assert.match(await fail(sql), /^42501/, sql);
      if (own === 'admin') {
        assert.deepEqual(await q(`SELECT service, integration FROM platform.integration_state WHERE instance_id = '${a}'`), [{ service: 'admin', integration: 'weather' }]);
        await q('SELECT 1 FROM platform.v_admin_security_event LIMIT 1');
        assert.match(await fail('SELECT 1 FROM platform.security_event LIMIT 1'), /^42501/);
      } else {
        for (const table of ['integration_state', 'v_admin_security_event']) assert.match(await fail(`SELECT 1 FROM platform.${table} LIMIT 1`), /^42501/, `${own} ${table}`);
      }
    }, url);
  }

  await inRollback(async ({ q, fail }) => {
    await q('DELETE FROM platform.integration_state');
    // 2. Yeni bildirim eskisinin yerine geçer; süreç saati ileride olsa da gelecekteki an yazılmaz.
    const hour = 3_600_000;
    await q(record('api', a, state({ lastOkMs: Date.now() + hour }), state({ integration: 'routing', provider: 'valhalla', mode: 'test', breaker: null })));
    await q(record('api', a, state({ breaker: 'open', failures: 5, lastOkMs: Date.now() + hour, lastErrorMs: Date.now() - 1000, lastErrorCode: 'http_503' })));
    assert.deepEqual(await q(`SELECT integration, service, mode, breaker, failures, last_ok_at = now() AS capped, last_error_code AS code, reported_at = now() AS fresh FROM platform.integration_state ORDER BY integration`), [
      { integration: 'routing', service: 'api', mode: 'test', breaker: null, failures: 0, capped: null, code: null, fresh: true },
      { integration: 'weather', service: 'api', mode: 'live', breaker: 'open', failures: 5, capped: true, code: 'http_503', fresh: true }]);
    // 3. Aynı kopya kimliğiyle başka servisin satırı değişmez.
    await q(record('worker', a, state({ mode: 'off' })));
    assert.deepEqual(await q(`SELECT service, mode FROM platform.integration_state WHERE integration = 'weather'`), [{ service: 'api', mode: 'live' }]);
    // 4. Adres, anahtar ve serbest metin sığmaz; boş, büyük ve bozuk bildirim yazılmaz.
    for (const [o, want] of [[{ provider: 'https://api.example.com' }, /provider_ck/], [{ mode: 'maybe' }, /mode_ck/], [{ integration: 'Hava' }, /integration_state_integration_ck/], [{ breaker: 'half' }, /breaker_ck/], [{ failures: -1 }, /failures_ck/],
      [{ lastErrorMs: 1, lastErrorCode: 'Anahtar: sk-123' }, /error_code_ck/], [{ lastErrorMs: 1 }, /error_ck/], [{ provider: null }, /^23502/]] as const) {
      assert.match(await fail(record('api', b, state(o))), want, JSON.stringify(o));
    }
    for (const bad of [`'{}'`, `'[]'`, 'NULL', `'${JSON.stringify(Array.from({ length: 31 }, () => state()))}'`]) assert.match(await fail(`SELECT platform.record_api_integrations('${b}', ${bad}::jsonb)`), /^22023/, bad.slice(0, 20));
    assert.match(await fail(`SELECT platform.record_api_integrations(NULL, '[{}]'::jsonb)`), /^22023/);
    // 5. 30 gündür yazmayan kopya silinir.
    await q(`UPDATE platform.integration_state SET reported_at = now() - interval '31 days'`);
    await q(record('worker', b, state()));
    assert.deepEqual(await q('SELECT instance_id FROM platform.integration_state'), [{ instance_id: b }]);

    // 6. Güvenlik olayı: IP'nin sonu ve adresin özeti görünmez; aynı adresin olayları aynı kısa anahtarı taşır.
    const event = (ip: string, declared: string | null, who: string) => q(`INSERT INTO platform.security_event (event_type, severity, subject_hmac, peer_ip, declared_ip, request_id)
      VALUES ('auth.otp.failed', 'low', sha256(convert_to('${who}', 'UTF8')), '${ip}', ${declared === null ? 'NULL' : `'${declared}'`}, 'db-test-82')`);
    await event('198.51.100.24', '2001:db8:4f1:9::21', 'x');
    await event('::ffff:203.0.113.7', null, 'x');
    await event('203.0.113.8', null, 'y');
    const rows = await q<Record<string, string | null>>(`SELECT * FROM platform.v_admin_security_event WHERE request_id = 'db-test-82' ORDER BY id`);
    assert.deepEqual(rows.map((r) => [r['peer_ip_masked'], r['declared_ip_masked']]), [['198.51.100.x', '2001:db8:4f1::x'], ['::x', null], ['203.0.113.x', null]]);
    assert.deepEqual([rows[0]?.['subject_key'] === rows[1]?.['subject_key'], rows[0]?.['subject_key'] === rows[2]?.['subject_key'], /^[0-9a-f]{16}$/.test(rows[0]?.['subject_key'] ?? '')], [true, false, true]);
    const [raw] = await q<{ h: string }>(`SELECT encode(subject_hmac, 'hex') AS h FROM platform.security_event WHERE request_id = 'db-test-82' ORDER BY id LIMIT 1`);
    assert.ok(raw !== undefined && !JSON.stringify(rows).includes(raw.h.slice(0, 16)) && !/198\.51\.100\.24|203\.0\.113\.[78]/.test(JSON.stringify(rows)));
    assert.match(await fail(`UPDATE platform.security_event SET severity = 'info' WHERE request_id = 'db-test-82'`), /ekle-yalnız/);
  }, migratorUrl);

  // 7. Örnek veri: bağlantı durumu uydurulmaz; olaylar bir kez yazılır (tablo ekle-yalnız), her karar vardır.
  await query(migratorUrl, 'DELETE FROM platform.integration_state');
  const load = () => seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  const samples = () => query<{ n: number; decisions: string[]; mails: number }>(migratorUrl, `SELECT count(*)::integer AS n, array_agg(DISTINCT decision ORDER BY decision) AS decisions,
    count(*) FILTER (WHERE details::text LIKE '%@%')::integer AS mails FROM platform.v_admin_security_event WHERE request_id LIKE 'synthetic-olay-%'`);
  await load();
  const [first] = await samples();
  assert.ok(first !== undefined && first.n >= 20 && first.mails === 0, JSON.stringify(first));
  assert.deepEqual(first.decisions, ['allow', 'deny', 'error']);
  await load();
  assert.deepEqual(await samples(), [first]);
  assert.deepEqual(await query(migratorUrl, 'SELECT count(*)::integer AS n FROM platform.integration_state'), [{ n: 0 }]);

  // 8. Geri alma: olaylar yerinde kalır.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 82).length);
  assert.deepEqual(await query(migratorUrl, `SELECT to_regclass('platform.integration_state')::text AS t, to_regclass('platform.v_admin_security_event')::text AS v, to_regprocedure('platform.record_integrations_0082(text,uuid,jsonb)')::text AS f,
      (SELECT count(*)::integer FROM platform.security_event WHERE request_id LIKE 'synthetic-olay-%') AS n`), [{ t: null, v: null, f: null, n: first.n }]);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  await clearOperationRows();
  await seed();
});

test('Çok ödeyenli masraf ve borç bağlantısı (0083; LED-06, LED-07, AZ-01, AZ-04, BUS-01, DAT-02, KEY-01, RES-01): ödenenler tutara eşit ve ilk sıradaki en çok ödeyen; birleştirme tutarı taşır; token özeti okunamaz; bağlantı süre, kapatma, üyelik ve hesapla biter; geri alınabilir', async () => {
  await seed();
  const [a, b, outsider] = [await newUser('led83-a'), await newUser('led83-b'), await newUser('led83-c')];
  const t = await ownerTrip(a, 'planning');
  const add = async (values: string): Promise<string> =>
    (await query<{ id: string }>(migratorUrl, `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', ${values}) RETURNING id`))[0]?.id ?? '';
  const member = await add(`'${b}', 'Banu', 'member'`);
  const guest = await add(`NULL, 'Mert', 'guest'`);
  const run = Date.now().toString(36);
  const hash = (label: string) => `sha256(convert_to('led83.${label}.${run}', 'UTF8'))`;
  const expense = async (c: pg.Client, payer: string, by: string, payers: [string, number][], shares: string[]) => {
    const total = payers.reduce((n, [, v]) => n + v, 0);
    const id = (await c.query<{ id: string }>(
      `INSERT INTO ledger.expense (trip_id, payer_member_id, amount_kurus, description, category, spent_on, split_type, created_by_member_id)
       VALUES ('${t.trip}', '${payer}', 900, 'Kamp yeri', 'accommodation', '2027-05-15', 'equal', '${by}') RETURNING id`)).rows[0]?.id ?? '';
    for (const m of shares) await c.query(`INSERT INTO ledger.expense_share (expense_id, trip_id, member_id, amount_kurus) VALUES ('${id}', '${t.trip}', '${m}', ${900 / shares.length})`);
    for (const [m, v] of payers) await c.query(`INSERT INTO ledger.expense_payer (expense_id, trip_id, member_id, amount_kurus) VALUES ('${id}', '${t.trip}', '${m}', ${v})`);
    await c.query(`INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id, after) VALUES ('${id}', '${t.trip}', 1, 'create', '${by}', '{}')`);
    return { id, total };
  };
  const payersOf = async (id: string) =>
    (await query<{ member_id: string; amount: number }>(migratorUrl, `SELECT member_id, amount_kurus::integer AS amount FROM ledger.expense_payer WHERE expense_id = '${id}' ORDER BY amount_kurus DESC, member_id`)).map((r) => [r.member_id, r.amount]);
  const link = (label: string, m: string, by: string) =>
    `INSERT INTO ledger.settlement_link (id, trip_id, member_id, created_by_member_id, token_hash) VALUES (uuidv7(), '${t.trip}', '${m}', '${by}', ${hash(label)}) RETURNING id`;
  const use = async (label: string) =>
    (await query<{ trip_id: string; member_id: string; user_id: string | null; created_by_member_id: string }>(apiUrl, `SELECT trip_id, member_id, user_id, created_by_member_id FROM ledger.use_settlement_link(${hash(label)})`))[0] ?? null;
  try {
    // 1. Ödenenler: toplam tutmazsa, ödeyen yoksa ya da ilk sıradaki en çok ödeyen değilse commit olmaz.
    const all = [t.member, member, guest];
    for (const [payer, payers] of [
      [t.member, []],
      [t.member, [[t.member, 500], [member, 300]]],
      [t.member, [[t.member, 300], [member, 600]]],
      [t.member > member ? t.member : member, [[t.member, 450], [member, 450]]],
    ] as [string, [string, number][]][]) {
      await assert.rejects(ownerTx((c) => expense(c, payer, t.member, payers, all)), violates('expense_payers_balanced_ck'), JSON.stringify(payers));
    }
    await assert.rejects(ownerTx((c) => expense(c, t.member, t.member, [[t.member, 900], [member, 0]], all)), violates('expense_payer_amount_ck'));
    // Üye kendi harcamasını iki ödeyenle ekler; başkasınınkine ödeyen yazamaz ve silemez; plan dışı görmez.
    const mine = (await asTripUser(b, null, (c) => expense(c, t.member, member, [[t.member, 600], [member, 300]], all))).id;
    const theirs = (await asTripUser(a, null, (c) => expense(c, t.member, t.member, [[t.member, 500], [guest, 400]], all))).id;
    assert.equal((await asTripUser(b, null, (c) => c.query(`DELETE FROM ledger.expense_payer WHERE expense_id = '${theirs}'`))).rowCount, 0);
    await assert.rejects(asTripUser(b, null, (c) => c.query(`INSERT INTO ledger.expense_payer VALUES ('${theirs}', '${t.trip}', '${member}', 5)`)), /row-level security/);
    await assert.rejects(asTripUser(a, null, (c) => c.query(`UPDATE ledger.expense_payer SET amount_kurus = 1 WHERE expense_id = '${mine}'`)), /permission denied/);
    assert.equal((await asTripUser(outsider, null, (c) => c.query(`SELECT 1 FROM ledger.expense_payer WHERE trip_id = '${t.trip}'`))).rowCount, 0);
    // Bildirim: payı olmayan ödeyen de alıcıdır.
    const only = (await ownerTx((c) => expense(c, t.member, t.member, [[t.member, 500], [member, 400]], [t.member, guest]))).id;
    assert.deepEqual((await query<{ member_id: string }>(workerUrl, `SELECT member_id FROM ledger.notice_expense('${only}', 'added')`)).map((r) => r.member_id).sort(), [member, guest].sort());

    // 2. Bağlantı: token özeti ve başkasının bağlantısı okunmaz; kendi adından başkası adına açılamaz.
    const forGuest = (await asTripUser(a, null, (c) => c.query<{ id: string }>(link('mert', guest, t.member)))).rows[0]?.id ?? '';
    const forBanu = (await asTripUser(b, null, (c) => c.query<{ id: string }>(link('banu', member, member)))).rows[0]?.id ?? '';
    await assert.rejects(asTripUser(b, null, (c) => c.query(link('sahte', member, t.member))), /row-level security/);
    await assert.rejects(asTripUser(outsider, null, (c) => c.query(link('disari', member, member))), /row-level security/);
    await assert.rejects(asTripUser(a, null, (c) => c.query('SELECT token_hash FROM ledger.settlement_link')), /permission denied/);
    const seen = async (kind: 'user' | 'guest', id: string) => (await asTripActor(kind, id, (c) => c.query<{ id: string }>(`SELECT id FROM ledger.settlement_link WHERE trip_id = '${t.trip}'`))).rows.map((r) => r.id).sort();
    assert.deepEqual([await seen('user', a), await seen('user', b), await seen('guest', guest), await seen('user', outsider)], [[forGuest, forBanu].sort(), [forBanu], [forGuest], []]);
    // Kullanım: yalnız geçerli token kendi planını ve üyesini döner; açan üye de döner (onay kuralı serviste).
    assert.deepEqual(await use('mert'), { trip_id: t.trip, member_id: guest, user_id: null, created_by_member_id: t.member });
    assert.deepEqual(await use('banu'), { trip_id: t.trip, member_id: member, user_id: b, created_by_member_id: member });
    assert.equal(await use('yok'), null);
    // Askıdaki hesap ve süresi biten bağlantı çalışmaz; değerler değiştirilemez.
    await query(migratorUrl, `UPDATE identity.app_user SET status = 'suspended' WHERE id = '${b}'`);
    assert.equal(await use('banu'), null);
    await query(migratorUrl, `UPDATE identity.app_user SET status = 'active' WHERE id = '${b}'`);
    await assert.rejects(query(migratorUrl, `UPDATE ledger.settlement_link SET expires_at = expires_at + interval '1 day' WHERE id = '${forBanu}'`), violates('settlement_link_immutable_ck'));
    // Kapatma: yalnız görebilen, kendi adıyla, bir kez.
    const revoke = (id: string, by: string) => `UPDATE ledger.settlement_link SET revoked_at = '2000-01-01', revoked_by_member_id = '${by}' WHERE id = '${id}' AND revoked_at IS NULL`;
    assert.equal((await asTripUser(b, null, (c) => c.query(revoke(forGuest, member)))).rowCount, 0);
    await assert.rejects(asTripUser(a, null, (c) => c.query(revoke(forBanu, member))), /row-level security/);
    assert.equal((await asTripUser(a, null, (c) => c.query(revoke(forBanu, t.member)))).rowCount, 1);
    assert.equal(await use('banu'), null);
    const [closed] = await query<{ fresh: boolean }>(migratorUrl, `SELECT revoked_at > now() - interval '1 minute' AS fresh FROM ledger.settlement_link WHERE id = '${forBanu}'`);
    assert.equal(closed?.fresh, true, 'kapatma anı sunucudan');
    // Üye başına en çok 5 açık bağlantı; kapanan sayılmaz.
    for (const n of [1, 2, 3, 4, 5]) await asTripUser(b, null, (c) => c.query(link(`banu${n}`, member, member)));
    await assert.rejects(asTripUser(a, null, (c) => c.query(link('banu6', member, t.member))), violates('settlement_link_limit_ck'));

    // 3. Birleştirme: kaynağın ödediği hedefe eklenir, en çok ödeyen yeniden bulunur; misafirin bağlantısı da biter.
    await query(migratorUrl, `SELECT trips.apply_member_merge('${t.trip}', '${guest}', '${member}', NULL)`);
    assert.deepEqual(await payersOf(theirs), [[t.member, 500], [member, 400]]);
    assert.deepEqual(await payersOf(mine), [[t.member, 600], [member, 300]]);
    assert.equal(await use('mert'), null);
    await assert.rejects(asTripUser(a, null, (c) => c.query(link('mert2', guest, t.member))), violates('settlement_link_active_member_ck'));
    // Açan plandan ayrılınca bağlantı durur.
    assert.notEqual(await use('banu1'), null);
    const zed = await add(`'${outsider}', 'Zed', 'member'`);
    await asTripUser(outsider, null, (c) => c.query(link('zed', t.member, zed)));
    assert.notEqual(await use('zed'), null);
    await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left', version = version + 1 WHERE id = '${zed}'`);
    assert.equal(await use('zed'), null);

    // 4. Saklama: süresi 30 gün önce biten satır silinir, diğerleri kalır. Destek ekranı yalnız sayıyı görür.
    await ownerTx(async (c) => {
      await c.query('ALTER TABLE ledger.settlement_link DISABLE TRIGGER settlement_link_guard');
      await c.query(`UPDATE ledger.settlement_link SET created_at = now() - interval '45 days', expires_at = now() - interval '31 days' WHERE id = '${forBanu}'`);
      await c.query('ALTER TABLE ledger.settlement_link ENABLE TRIGGER settlement_link_guard');
    });
    assert.deepEqual(await query(workerUrl, "SELECT platform.retention_step('settlement_link', 100) AS n"), [{ n: 1 }]);
    await assert.rejects(query(workerUrl, "SELECT platform.retention_step('settlement_link', 0)"), /batch must be between/);
    await assert.rejects(query(workerUrl, "SELECT platform.retention_step_0080('otp_challenge', 10)"), /permission denied/);
    await assert.rejects(query(workerUrl, 'SELECT 1 FROM ledger.settlement_link'), /permission denied/);

    // 5. Veri kopyası: kişinin ödediği tutar.
    const [doc] = await query<{ paid: number[] }>(
      migratorUrl,
      `SELECT array_agg((x->>'paidKurus')::integer ORDER BY (x->>'paidKurus')::integer) AS paid
         FROM jsonb_path_query(identity.data_export_document('${b}'), '$.trips[*].expensesPaid[*]') x`,
    );
    assert.deepEqual(doc?.paid, [300, 400, 400]);

    // 6. Geri alma ve yeniden kurma: tek ödeyen sütunu kalır; yeniden kurunca o kişi tamamını ödemiş sayılır.
    await migrator.down((await migrator.status()).filter((s) => s.applied && Number(s.version) >= 83).length);
    assert.deepEqual(
      await query(migratorUrl, `SELECT to_regclass('ledger.expense_payer')::text AS p, to_regclass('ledger.settlement_link')::text AS l, (SELECT count(*)::integer FROM platform.feature_flag WHERE key = 'ledger.settlement_link.enabled') AS flag,
        (SELECT count(*)::integer FROM platform.config_version WHERE key = 'ledger.settlement_link.enabled') AS versions, array_length(platform.retention_steps(), 1) AS steps`),
      [{ p: null, l: null, flag: 0, versions: 0, steps: 30 }],
    );
    await assert.rejects(query(migratorUrl, "UPDATE platform.config_version SET reason = 'değişti mi'"), /./, 'geçmiş yine değişmez');
    await migrator.up();
    assert.equal((await migrator.status()).every((m) => m.applied), true);
    assert.deepEqual(await payersOf(theirs), [[t.member, 900]]);
  } finally {
    if ((await migrator.status()).some((m) => !m.applied)) await migrator.up();
    await query(migratorUrl, `DELETE FROM ledger.expense WHERE trip_id = '${t.trip}'`);
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${t.trip}'`);
  }
  await clearOperationRows();
  await seed();
});

test('Panel güvenlik incelemesi (0084; G-122; EXT-01, AZ-05, BUS-01, BUS-05, LOG-02, RES-01, SES-03): kanalın alan adı elle bağlantı açmaz; iptal edilen alt alan adı geri açılmaz; isteyenin yetkisi düştüyse onay yok; gerekçe maskeli; gidemeyen uyarı yeniden yazılır; geri alınabilir', async () => {
  await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  const tail = `'db-test', '127.0.0.1'`;
  type H = Parameters<Parameters<typeof inRollback>[0]>[0];
  const roles: readonly (readonly [string, string])[] = [[S.adminSubmitter, 'ops_editor'], [S.adminVerifier, 'ops_verifier'], [S.adminApprover, 'admin'], [S.adminApprover, 'moderator']];
  /** Editör, doğrulayan ve yönetici; `fresh` yöneticinin yeniden doğrulanmış oturumu. */
  const asTeam = (fn: (h: H & { editor: string; verifier: string; admin: string; fresh: string }) => Promise<void>) =>
    inRollback(async ({ q, fail }) => {
      await q(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id IN ('${S.adminSubmitter}', '${S.adminVerifier}', '${S.adminApprover}')`);
      for (const [who, role] of roles) await q(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${who}', '${role}', 'bootstrap')`);
      const session = async (user: string, byte: string, reauth = 'NULL') =>
        (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, created_at, authenticated_at, last_reauth_at, idle_expires_at, absolute_expires_at)
          VALUES (decode(repeat('${byte}', 32), 'hex'), '${user}', '{pwd,otp}', NULL, now() - interval '10 minutes', now() - interval '10 minutes', ${reauth}, now() + interval '30 minutes', now() + interval '7 hours') RETURNING id`))[0]?.id ?? '';
      await fn({ q, fail, editor: await session(S.adminSubmitter, 'a1'), verifier: await session(S.adminVerifier, 'a2'), admin: await session(S.adminApprover, 'a3', `now() - interval '6 minutes'`), fresh: await session(S.adminApprover, 'a4', 'now()') });
    });
  const site = 'https://gol-kenari-bungalov.test/kampanya';

  // 1. Alan adları (EXT-01, BUS-01).
  await asTeam(async ({ q, fail, editor, verifier, admin, fresh }) => {
    const create = (url: string) => `SELECT outbound.admin_create_link('${editor}', '${S.placeCamp}', NULL, 'direct', NULL, 'Deneme', '${url}', ${tail}) AS id`;
    const live = async (id: string) => (await q(`SELECT 1 FROM outbound.v_published_link WHERE id = '${id}'`)).length === 1;
    const domain = async (name: string) => (await q(`SELECT purpose, channel FROM outbound.allowed_domain WHERE domain = '${name}'`))[0];
    const ask = async (name: string) => (await q<{ id: string }>(`SELECT outbound.admin_request_domain('${editor}', '${name}', 'direct', NULL, ${tail}) AS id`))[0]?.id ?? '';
    const decide = (id: string, action: string) => `SELECT outbound.admin_decide_domain('${verifier}', '${id}', '${action}', 'Not', ${tail})`;
    assert.equal(await live(S.linkBungalowWebsite), true, 'kanalın kendi bağlantısı açık');
    assert.match(await fail(create(site)), /^22023:precondition:link_domain/, 'kanalın alan adıyla elle bağlantı yok');
    await q(decide(await ask('gol-kenari-bungalov.test'), 'approve'));
    assert.deepEqual(await domain('gol-kenari-bungalov.test'), { purpose: 'direct', channel: true });
    const manual = (await q<{ id: string }>(create(site)))[0]?.id ?? '';
    assert.deepEqual([await live(S.linkBungalowWebsite), manual !== ''], [true, true]);
    // WhatsApp ve Instagram, alt alan adıyla ve ayrıca onaylansa bile elle eklenmez.
    await q(decide(await ask('instagram.com'), 'approve'));
    for (const url of ['https://instagram.com/x', 'https://www.instagram.com/x', 'https://l.instagram.com/?u=x', 'https://wa.me/900000000009', 'https://api.whatsapp.com/send?phone=1']) assert.match(await fail(create(url)), /^22023:precondition:link_channel_domain/, url);
    // İptal edilen alt alan adı, onaylı üst alan adıyla geri açılmaz; üst alan adının kendisi çalışır.
    const other = (await q<{ id: string }>(`INSERT INTO outbound.outbound_link (place_id, kind, label, url, allowed_domain, created_by_admin_id) VALUES ('${S.placeBungalow}', 'direct', 'Alt', 'https://a.alt.gol-kenari-bungalov.test/x', 'gol-kenari-bungalov.test', '${S.adminSubmitter}') RETURNING id`))[0]?.id ?? '';
    assert.equal(await live(other), true);
    await q(`INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id, approved_by_admin_id, revoked_at) VALUES ('alt.gol-kenari-bungalov.test', 'direct', '${S.adminSubmitter}', '${S.adminVerifier}', now())`);
    assert.equal(await live(other), false);
    assert.deepEqual(await q(`SELECT state FROM outbound.v_admin_link WHERE id = '${other}'`), [{ state: 'domain_revoked' }]);
    assert.match(await fail(create('https://a.alt.gol-kenari-bungalov.test/y')), /^22023:precondition:link_domain/);
    assert.match(await fail(create('https://baska.gol-kenari-bungalov.test/y')), /^ok$/);
    // İptal edilen kanal alan adı yeniden onaylanınca yalnız istenen kullanım açılır.
    await q(`SELECT outbound.admin_revoke_domain('${fresh}', 'deniz-kenari-glamping.test', 'Neden', ${tail})`);
    await q(decide(await ask('deniz-kenari-glamping.test'), 'approve'));
    assert.deepEqual(await domain('deniz-kenari-glamping.test'), { purpose: 'direct', channel: false });
    assert.match(await fail(`INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id) VALUES ('com.tr', 'direct', '${S.adminSubmitter}')`), /allowed_domain_suffix_ck/);
    assert.match(await fail(`INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id) VALUES ('kanal.test', 'channel', '${S.adminSubmitter}')`), /allowed_domain_channel_ck/);

    // Tesis belgesi: web sitesinin alan adı yalnız kanal için açılır; herkese açık uzantı kabul edilmez.
    const apply = (url: string) => `SELECT catalog.apply_place_document('${S.placeBungalow}', (SELECT jsonb_set(document, '{contactChannels}', (SELECT jsonb_agg(CASE WHEN c ->> 'type' = 'website' THEN jsonb_set(c, '{value}', to_jsonb('${url}'::text)) ELSE c END)
        FROM jsonb_array_elements(document -> 'contactChannels') c)) FROM catalog.place_draft WHERE place_id = '${S.placeBungalow}'), '${S.adminSubmitter}', '${S.adminVerifier}')`;
    assert.match(await fail(apply('https://com.tr/')), /^22023:precondition:contact_domain/);
    await q(apply('https://www.yeni-site.test/'));
    assert.deepEqual([await domain('yeni-site.test'), await live(S.linkBungalowWebsite)], [{ purpose: 'channel', channel: true }, true]);
    await q(apply('https://www.com.tr/'));
    assert.deepEqual(await domain('www.com.tr'), { purpose: 'channel', channel: true });

    // Takip kimliği satışın sahibini belirler: değişmesi yeniden doğrulama ister, öteki alanlar istemez (AZ-05).
    const partner = (sid: string, name: string, tracking: string, version: number) => `SELECT outbound.admin_update_partner('${sid}', '${S.partnerTest}', ${name}, NULL, ${tracking}, NULL, NULL, false, ${String(version)}, ${tail})`;
    assert.match(await fail(partner(admin, 'NULL', `'pid=P84'`, 1)), /^42501:reauth-required/);
    await q(partner(admin, `'[TEST] Yeni ad'`, 'NULL', 1));
    await q(partner(fresh, 'NULL', `'pid=P84'`, 2));

    // Dört göz: isteyenin rolü ya da hesabı düştüyse onay yok, ret serbest (AZ-05).
    const [first, second] = [await ask('dortgoz.test'), await ask('dortgoz2.test')];
    await q(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id = '${S.adminSubmitter}'`);
    assert.match(await fail(decide(first, 'approve')), /^55000:invalid-state:requester_not_active/);
    await q(decide(first, 'reject'));
    const revision = (await q<{ id: string }>(`SELECT id FROM catalog.revision WHERE status = 'pending' AND submitted_by_admin_id = '${S.adminSubmitter}' LIMIT 1`))[0]?.id ?? '';
    const review = (action: string) => `SELECT catalog.admin_decide_revision('${verifier}', '${revision}', '${action}', 1, 'Not', ${tail})`;
    assert.match(await fail(review('approve')), /^55000:invalid-state:requester_not_active/);
    assert.match(await fail(review('reject')), /^ok$/);
    await q(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${S.adminSubmitter}', 'ops_editor', 'bootstrap')`);
    assert.match(await fail(decide(second, 'approve')), /^ok$/);
  });

  // 2. Serbest metin: gerekçe ve not maskeli saklanır (LOG-02). Yazıldığı her yer aynı maskeyi kullanır.
  await asTeam(async ({ q, fail, admin, fresh }) => {
    const mail = 'Kullanıcı ayse.yilmaz@example.test istedi';
    await q(`SELECT platform.admin_set_config('${fresh}', 'flag', 'trips.guest_upgrade_bypasses_invite', 'false', '${mail}', (SELECT version FROM platform.feature_flag WHERE key = 'trips.guest_upgrade_bypasses_invite'), ${tail})`);
    const stored = await q<{ r: string }>(`SELECT reason AS r FROM platform.feature_flag WHERE key = 'trips.guest_upgrade_bypasses_invite' UNION ALL (SELECT reason FROM platform.config_version WHERE key = 'trips.guest_upgrade_bypasses_invite' ORDER BY version DESC LIMIT 1)`);
    assert.equal(stored.length, 2);
    for (const { r } of stored) assert.ok(!r.includes('@') && r.startsWith('Kullanıcı '), r);
    // Davet kodu: 1000 kişiyi içeri alabilir, yeniden doğrulama ister (SES-03).
    const code = (sid: string) => `SELECT identity.admin_create_beta_invite('${sid}', '01900000-0000-7000-8004-000000000001', decode(repeat('e1', 32), 'hex'), 'QRST', 5, now() + interval '9 days', '${mail}', ${tail})`;
    assert.match(await fail(code(admin)), /^42501:reauth-required/);
    await q(code(fresh));
    assert.ok(!((await q<{ l: string }>(`SELECT label AS l FROM identity.beta_invite WHERE id = '01900000-0000-7000-8004-000000000001'`))[0]?.l ?? '@').includes('@'));
  });

  // 3. Davet: gönderen yönetici yetkisini kaybettiyse kod yazılmaz ya da iptal olur, kişi listede yeniden bekler.
  await asTeam(async ({ q, fresh }) => {
    const waiting = await q<{ id: string }>(`SELECT id FROM identity.waitlist_entry WHERE status = 'waiting' AND email_normalized LIKE '%@synthetic.invalid' ORDER BY id LIMIT 2`);
    const [a, b] = [waiting[0]?.id ?? '', waiting[1]?.id ?? ''];
    const states = async () => q<{ status: string }>(`SELECT status, invited_by_admin_id AS by, beta_invite_id AS code FROM identity.waitlist_entry WHERE id IN ('${a}', '${b}')`);
    await q(`SELECT identity.admin_invite_waitlist('${fresh}', ARRAY['${a}', '${b}']::uuid[], 14, ${tail})`);
    const claim = (id: string, byte: string) => q<{ invite_id: string }>(`SELECT invite_id FROM identity.claim_waitlist_invite('${id}', decode(repeat('${byte}', 32), 'hex'), 'WXYZ')`);
    const confirm = async (id: string) => (await q<{ ok: boolean }>(`SELECT identity.confirm_waitlist_invite('${id}') AS ok`))[0]?.ok;
    const code = (await claim(a, 'e2'))[0]?.invite_id ?? '';
    assert.equal(await confirm(code), true);
    await q(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'Deneme nedeni.' WHERE id = '${S.adminApprover}'`);
    assert.deepEqual(await claim(b, 'e3'), []);
    assert.equal(await confirm(code), false);
    assert.deepEqual(await states(), [{ status: 'waiting', by: null, code: null }, { status: 'waiting', by: null, code: null }]);
    assert.deepEqual(await q(`SELECT revoked_at IS NOT NULL AS revoked FROM identity.beta_invite WHERE id = '${code}'`), [{ revoked: true }]);
    assert.deepEqual(await q(`SELECT count(*)::integer AS n FROM platform.audit_log WHERE action = 'identity.waitlist.invite_returned' AND object_id IN ('${a}', '${b}')`), [{ n: 2 }]);
  });

  // 4. Uyarılar (RES-01, LOG-03): p1 seli tek iletiye iner, p0 beklemez; hiç gitmeyen uyarı yeniden yazılır.
  const R = (n: number) => `01900000-0000-7000-8001-${(0x500000 + n).toString(16).padStart(12, '0')}`;
  await asTeam(async ({ q, fail, fresh }) => {
    const claim = async (report: string | null, mails: string[]) =>
      (await q<{ report: string; alert: string }>(`SELECT report, alert FROM catalog.claim_report_alerts(${report === null ? 'NULL' : `'${report}'`}, ARRAY[${mails.map((m) => `'${m}'`).join(',')}]::uuid[])`)).map((r) => `${String(Number.parseInt(r.report.slice(-6), 16) - 0x500000)}:${r.alert}`).sort();
    const mail = async () => {
      const id = randomUUID();
      await q(`INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, payload, not_after) VALUES ('${id}', 'transactional', 'ekip@example.test', decode(repeat('00', 32), 'hex'), 'admin_report_alert', '1', '{}', now() + interval '4 hours')`);
      return id;
    };
    const state = async (n: number) => (await q<{ s: string }>(`SELECT a ->> 'state' AS s FROM catalog.v_admin_report r, jsonb_array_elements(r.alerts) a WHERE r.id = '${R(n)}' AND a ->> 'kind' = 'received'`))[0]?.s;
    const age = (minutes: number) => q(`UPDATE catalog.report_alert SET claimed_at = claimed_at - interval '${String(minutes)} minutes'`);
    await q('DELETE FROM catalog.report_alert');
    const first = await mail();
    assert.deepEqual(await claim(R(3), [first]), ['3:received']);
    assert.deepEqual([await claim(R(4), [await mail()]), await claim(R(5), [await mail()])], [['4:received'], []], 'on beş dakika içinde ikinci belge haberi yok');
    await q(`DELETE FROM catalog.report_alert WHERE report_id = '${R(4)}'`);
    assert.equal(await state(3), 'sending');
    await q(`UPDATE notifications.email_outbox SET status = 'sent', sent_at = now() WHERE id = '${first}'`);
    assert.equal(await state(3), 'sent');
    // Süpürme bekleyenleri tek iletide toplar; gönderilen yinelenmez, ileti kutudan silinse de.
    const digest = await mail();
    assert.deepEqual(await claim(null, [digest]), ['1:breached', '2:alarm', '4:received', '5:received']);
    await q(`DELETE FROM notifications.email_outbox WHERE id = '${first}'`);
    assert.equal(await state(3), 'sent');
    await age(20);
    assert.deepEqual(await claim(null, [await mail()]), [], 'ileti hâlâ sırada');
    await q(`UPDATE notifications.email_outbox SET status = 'failed', attempts = 5 WHERE id = '${digest}'`);
    assert.equal(await state(4), 'failed');
    const again = await mail();
    assert.deepEqual(await claim(null, [again]), ['1:breached', '2:alarm', '4:received', '5:received']);
    assert.equal(await state(4), 'sending');
    // Bekleme her denemede uzar: 15, sonra 30 dakika.
    await q(`UPDATE notifications.email_outbox SET status = 'expired' WHERE id = '${again}'`);
    await age(16);
    assert.deepEqual(await claim(null, [await mail()]), []);
    await age(16);
    assert.equal((await claim(null, [await mail()])).length, 4);

    // Kapanmış bildirime kaldırma bağlanmaz (BUS-05); açık olana bağlanır.
    const suspend = (n: number, place: string) => `SELECT catalog.admin_unpublish_place('${fresh}', '${place}', 'suspend', 'other', 'Deneme', (SELECT version FROM catalog.place WHERE id = '${place}'), '${R(n)}', ${tail})`;
    const places = await q<{ n: number; place: string }>(`SELECT ('x' || right(r.id::text, 6))::bit(24)::integer - 5242880 AS n, r.place_id AS place FROM catalog.report r JOIN catalog.place p ON p.id = r.place_id WHERE p.status = 'published' AND r.id IN ('${R(5)}', '${R(11)}', '${R(12)}', '${R(10)}')`);
    const closed = places.find((x) => x.n !== 5);
    assert.ok(closed !== undefined);
    assert.match(await fail(suspend(closed.n, closed.place)), /^55000:invalid-state:report_closed/);
    assert.match(await fail(suspend(closed.n, S.placeCafe)), /^22023:precondition:report_unknown/);
  });

  // 5. Silme bildirimi yalnız talep beklerken geçerli (ACC-05).
  await inRollback(async ({ q }) => {
    const user = (await q<{ id: string }>(`INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ('silinen84@example.test', 'open') RETURNING id`))[0]?.id ?? '';
    const request = (await q<{ id: string }>(`INSERT INTO identity.deletion_request (subject_type, subject_id, effective_at, channel) VALUES ('user', '${user}', now() + interval '14 days', 'self') RETURNING id`))[0]?.id ?? '';
    const ok = async () => (await q<{ ok: boolean }>(`SELECT identity.deletion_notice_is_live('${request}') AS ok`))[0]?.ok;
    assert.equal(await ok(), true);
    await q(`UPDATE identity.deletion_request SET status = 'cancelled', cancelled_at = now() WHERE id = '${request}'`);
    assert.equal(await ok(), false);
  });

  // 6. Geri alma ve yeniden kurma: kanaldan gelen alan adı yeniden yalnız kanal olur.
  await query(migratorUrl, `UPDATE platform.setting SET value = '{"ai-anon": [5, 60]}' WHERE key = 'rate_limits'`);
  try {
    await migrator.down((await migrator.status()).filter((s) => s.applied && Number(s.version) >= 84).length);
    assert.deepEqual(await query(migratorUrl, `SELECT (SELECT string_agg(DISTINCT purpose, ',' ORDER BY purpose) FROM outbound.allowed_domain) AS purposes, to_regprocedure('identity.waitlist_invite_is_live(uuid)') IS NOT NULL AS old,
        to_regprocedure('identity.confirm_waitlist_invite(uuid)') AS new, (SELECT value -> 'ai-anon' FROM platform.setting WHERE key = 'rate_limits') AS ai`), [{ purposes: 'affiliate,direct', old: true, new: null, ai: [5] }]);
  } finally {
    await migrator.up();
  }
  assert.equal((await migrator.status()).every((m) => m.applied), true);
  assert.deepEqual(await query(migratorUrl, `SELECT purpose, channel FROM outbound.allowed_domain WHERE domain IN ('gol-kenari-bungalov.test', 'wa.me') GROUP BY 1, 2`), [{ purpose: 'channel', channel: true }]);
  assert.deepEqual(await query(migratorUrl, `SELECT value -> 'ai-anon' AS ai FROM platform.setting WHERE key = 'rate_limits'`), [{ ai: [5, 100] }]);
  await query(migratorUrl, `UPDATE platform.setting SET value = '{}' WHERE key = 'rate_limits'`);
  await clearOperationRows();
  await seed();
});

test('Tatil takvimi ve rezervasyon tarihleri (0085; G-12, G-13; AZ-01, AZ-02, BUS-02, BUS-05, LOG-01, INP-01): ilk takvim; yazma yalnız yetkiliyle ve sürümle; karar tarihleri politikadan; hatırlatma tarih başına bir kez; geri alınabilir', async () => {
  await seed();
  const tail = `'db-test', '127.0.0.1'`;
  const day = async (offset: number) => (await query<{ d: string }>(migratorUrl, `SELECT ((now() AT TIME ZONE 'Europe/Istanbul')::date + ${offset})::text AS d`))[0]?.d ?? '';

  // 1. İlk takvim: 2027 ve 2028'in kanundaki günleri, dinî bayram yalnız 2027 (2028 doğrulanamadı); kaynak dışarı çıkmaz.
  assert.deepEqual(
    await query(migratorUrl, `SELECT extract(year FROM starts_on)::integer AS y, kind, count(*)::integer AS n FROM catalog.holiday GROUP BY 1, 2 ORDER BY 1, 2`),
    [{ y: 2027, kind: 'national', n: 7 }, { y: 2027, kind: 'religious', n: 2 }, { y: 2028, kind: 'national', n: 7 }],
  );
  for (const url of [apiUrl, workerUrl]) {
    assert.deepEqual(await query(url, `SELECT starts_on::text AS a, ends_on::text AS b, eve_half_day AS eve FROM catalog.v_holiday WHERE name_tr = 'Ramazan Bayramı'`), [{ a: '2027-03-09', b: '2027-03-11', eve: true }]);
    await assert.rejects(query(url, 'SELECT source FROM catalog.holiday'), /permission denied/);
    await assert.rejects(query(url, `SELECT catalog.admin_save_holiday(NULL, NULL, 'Deneme', 'Test', 'administrative', '2027-06-01', '2027-06-01', false, 'test', 'active', NULL, ${tail})`), /permission denied/);
  }

  // 2. Yazma (AZ-05, LOG-01): editör ve yönetici; destek ve doğrulayan değil. Kaynak kayda maskeli yazılır.
  await inRollback(async ({ q, fail }) => {
    const session = async (user: string, role: string, byte: string) => {
      await q(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id = '${user}'`);
      await q(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${user}', '${role}', 'bootstrap')`);
      return (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, created_at, authenticated_at, idle_expires_at, absolute_expires_at)
          VALUES (decode(repeat('${byte}', 32), 'hex'), '${user}', '{pwd,otp}', NULL, now(), now(), now() + interval '30 minutes', now() + interval '7 hours') RETURNING id`))[0]?.id ?? '';
    };
    const editor = await session(S.adminSubmitter, 'ops_editor', 'b1');
    const verifier = await session(S.adminVerifier, 'ops_verifier', 'b2');
    const save = (sid: string, id: string | null, name: string, from: string, to: string, status = 'active', version: number | null = null, source = 'Resmî duyuru, ekip@example.test') =>
      `SELECT catalog.admin_save_holiday('${sid}', ${id === null ? 'NULL' : `'${id}'`}, '${name}', 'Leave', 'administrative', '${from}', '${to}', false, '${source}', '${status}', ${version ?? 'NULL'}, ${tail}) AS id`;
    assert.match(await fail(save(verifier, null, 'İdari izin', '2027-03-12', '2027-03-12')), /^42501/);
    const id = (await q<{ id: string }>(save(editor, null, 'İdari izin', '2027-03-12', '2027-03-12')))[0]?.id ?? '';
    assert.match(await fail(save(editor, null, 'İdari izin', '2027-03-12', '2027-03-13')), /^23505:.*holiday_active_uq/, 'aynı ad ve gün ikinci kez girilmez');
    assert.match(await fail(save(editor, null, 'Uzun izin', '2027-06-01', '2027-06-15')), /holiday_dates_ck/);
    assert.match(await fail(save(editor, null, 'Ters izin', '2027-06-02', '2027-06-01')), /holiday_dates_ck/);
    assert.match(await fail(save(editor, id, 'İdari izin', '2027-03-12', '2027-03-12', 'cancelled', 9)), /^55000:version-conflict/);
    assert.match(await fail(save(editor, randomUUID(), 'İdari izin', '2027-03-12', '2027-03-12', 'cancelled', 1)), /^P0002/);
    const listed = () => q(`SELECT 1 FROM catalog.v_holiday WHERE id = '${id}'`);
    assert.equal((await listed()).length, 1);
    await q(save(editor, id, 'İdari izin', '2027-03-12', '2027-03-12', 'cancelled', 1));
    assert.equal((await listed()).length, 0, 'iptal edilen gün hesaba girmez');
    const audit = await q<{ action: string; before: Record<string, unknown> | null; after: Record<string, unknown> }>(
      `SELECT action, before, after FROM platform.audit_log WHERE object_id = '${id}' ORDER BY occurred_at, id`);
    assert.deepEqual(audit.map((x) => [x.action, x.before?.status, x.after.status]), [['catalog.holiday.create', undefined, 'active'], ['catalog.holiday.update', 'active', 'cancelled']]);
    assert.ok(!JSON.stringify(audit).includes('ekip@example.test'), 'adres maskeli');
  });

  // 3. Karar: tarihler tesisin politikasından (kapora 7 gün, ücretsiz iptal 5 gün önce); politika yalnız yayındaki tesiste görünür.
  const [a, owner, other, outsider] = [await newUser('res85-a'), await newUser('res85-b'), await newUser('res85-c'), await newUser('res85-d')];
  const t = await ownerTrip(a, 'planning');
  const add = async (user: string, name: string) =>
    (await query<{ id: string }>(migratorUrl, `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${user}', '${name}', 'member') RETURNING id`))[0]?.id ?? '';
  const [booker] = [await add(owner, 'Banu'), await add(other, 'Can')];
  const setPolicy = (percent: number | null, dueDays: number | null, cancelDays: number | null) =>
    query(migratorUrl, `UPDATE catalog.place SET deposit_percent = ${percent ?? 'NULL'}, deposit_due_days = ${dueDays ?? 'NULL'}, free_cancellation_days = ${cancelDays ?? 'NULL'} WHERE id = '${S.placeBungalow}'`);
  const [before] = await query<{ a: number | null; b: number | null; c: number | null }>(migratorUrl, `SELECT deposit_percent AS a, deposit_due_days AS b, free_cancellation_days AS c FROM catalog.place WHERE id = '${S.placeBungalow}'`);
  const booking = async (id: string) =>
    (await query(migratorUrl, `SELECT status, deposit_percent AS pct, deposit_due_on::text AS deposit, free_cancel_until::text AS cancel, version FROM trips.trip_booking WHERE decision_id = '${id}'`))[0];
  const decide = async (no: number, start: string, end: string) => {
    const o = await decisionOptions(t.trip, t.member, start, end);
    return (await query<{ id: string }>(migratorUrl, `INSERT INTO trips.trip_decision ${DECISION_COLUMNS} VALUES ${decisionValues(t.trip, t.member, o, no, start, end)} RETURNING id`))[0]?.id ?? '';
  };
  try {
    await setPolicy(null, null, null);
    assert.deepEqual(await query(apiUrl, `SELECT 1 FROM catalog.v_published_booking_policy WHERE place_id = '${S.placeBungalow}'`), [], 'politika girilmediyse satır yok');
    await setPolicy(30, 7, 5);
    assert.deepEqual(await query(apiUrl, `SELECT deposit_percent AS a, deposit_due_days AS b, free_cancellation_days AS c FROM catalog.v_published_booking_policy WHERE place_id = '${S.placeBungalow}'`), [{ a: 30, b: 7, c: 5 }]);
    const first = await decide(1, '2027-05-15', '2027-05-16');
    assert.deepEqual(await booking(first), { status: 'not_started', pct: 30, deposit: '2027-05-08', cancel: '2027-05-10', version: 1 });
    // Kapora oranı 0: kapora günü yok. Girişe kapora süresinden az kaldıysa kapora günü bugündür.
    await setPolicy(0, 7, null);
    await supersede(t.trip, t.member);
    assert.deepEqual(await booking(await decide(2, '2027-05-22', '2027-05-23')), { status: 'not_started', pct: 0, deposit: null, cancel: null, version: 1 });
    await setPolicy(30, 7, 1);
    await supersede(t.trip, t.member);
    const [soon, today] = [await day(3), await day(0)];
    const id = await decide(3, soon, await day(4));
    assert.deepEqual(await booking(id), { status: 'not_started', pct: 30, deposit: today, cancel: await day(2), version: 1 });

    // 4. Yazma (AZ-01, AZ-02): organizatör ve rezervasyon sorumlusu; üye okur, dışarıdaki kişi görmez; kimlik ve tarih sınırı.
    const write = (user: string, set: string) => asTripUser(user, null, async (c) => (await c.query(`UPDATE trips.trip_booking SET ${set} WHERE decision_id = '${id}'`)).rowCount);
    const seen = (user: string) => asTripUser(user, null, async (c) => (await c.query(`SELECT 1 FROM trips.trip_booking WHERE decision_id = '${id}'`)).rowCount);
    assert.deepEqual([await seen(a), await seen(other), await seen(outsider)], [1, 1, 0]);
    assert.deepEqual([await write(other, `status = 'confirmed'`), await write(owner, `status = 'confirmed'`), await write(outsider, `status = 'confirmed'`)], [0, 0, 0]);
    await query(migratorUrl, `UPDATE trips.trip SET booking_owner_member_id = '${booker}' WHERE id = '${t.trip}'`);
    assert.equal(await write(owner, `status = 'deposit_paid'`), 1);
    assert.equal(((await booking(id)) as { version: number }).version, 2);
    assert.equal(await write(a, `status = 'not_started', deposit_due_on = '${await day(1)}'`), 1);
    await assert.rejects(write(a, `free_cancel_until = '${await day(4)}'`), violates('trip_booking_dates_ck'));
    await assert.rejects(write(a, `status = 'paid'`), violates('trip_booking_status_ck'));
    await assert.rejects(asTripUser(a, null, (c) => c.query(`UPDATE trips.trip_booking SET deposit_percent = 1 WHERE decision_id = '${id}'`)), /permission denied/);
    await assert.rejects(asTripUser(a, null, (c) => c.query(`DELETE FROM trips.trip_booking WHERE decision_id = '${id}'`)), /permission denied/);
    await assert.rejects(query(migratorUrl, `UPDATE trips.trip_booking SET decision_id = '${first}' WHERE decision_id = '${id}'`), violates('trip_booking_immutable_ck'));

    // 5. Hatırlatma: plan kararlaştırılmadıysa yok; iki gün kala, tür ve tarih başına bir kez; tarih değişince yeniden (BUS-05).
    const due = async () =>
      (await query<{ decision_id: string; kind: string; due_on: string }>(workerUrl, 'SELECT decision_id, kind, due_on::text FROM trips.due_booking_reminders(1000)')).filter((x) => x.decision_id === id).map((x) => [x.kind, x.due_on]);
    const notice = async (kind: string, on: string) =>
      query<{ member_id: string; trip_title: string; place_name: string; deposit_percent: number }>(workerUrl, `SELECT member_id, trip_title, place_name, deposit_percent FROM trips.notice_booking('${id}', '${kind}', '${on}')`);
    assert.deepEqual(await due(), []);
    await query(migratorUrl, `UPDATE trips.trip SET current_decision_id = '${id}', status = 'decided' WHERE id = '${t.trip}'`);
    assert.deepEqual(await due(), [['deposit', await day(1)], ['cancellation', await day(2)]]);
    assert.deepEqual(await due(), []);
    assert.deepEqual((await notice('deposit', await day(1))).map((x) => [x.member_id, x.place_name, x.deposit_percent]), [[booker, 'Bungalov', 30]]);
    assert.deepEqual([await notice('deposit', await day(2)), await notice('other', await day(1))], [[], []], 'eski tarih ve bilinmeyen tür boş');
    await write(a, `free_cancel_until = '${await day(1)}'`);
    assert.deepEqual(await due(), [['cancellation', await day(1)]]);
    await write(a, `status = 'deposit_paid'`);
    assert.deepEqual([(await notice('deposit', await day(1))).length, (await notice('cancellation', await day(1))).length], [0, 1], 'kapora ödendi');
    // Sorumlu plandan ayrıldıysa organizatörler alır.
    await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left', version = version + 1 WHERE id = '${booker}'`);
    assert.deepEqual((await notice('cancellation', await day(1))).map((x) => x.member_id), [t.member]);
    await assert.rejects(query(workerUrl, 'SELECT 1 FROM trips.trip_booking'), /permission denied/);
    for (const fn of ['trips.due_booking_reminders(1)', `trips.notice_booking('${id}', 'deposit', '${today}')`]) await assert.rejects(query(apiUrl, `SELECT * FROM ${fn}`), /permission denied/);

    // 6. Geri alma ve yeniden kurma: güncel kararın satırı politikadan yeniden açılır; takvimin ilk hâli döner.
    await migrator.down((await migrator.status()).filter((s) => s.applied && Number(s.version) >= 85).length);
    assert.deepEqual(await query(migratorUrl, `SELECT to_regclass('catalog.holiday')::text AS h, to_regclass('trips.trip_booking')::text AS b, to_regprocedure('trips.due_booking_reminders(integer)')::text AS f,
        (SELECT count(*)::integer FROM trips.scheduled_notice WHERE kind = 'booking') AS n, (SELECT count(*)::integer FROM pg_trigger WHERE tgname = 'trip_booking_open_trg') AS g`), [{ h: null, b: null, f: null, n: 0, g: 0 }]);
    await migrator.up();
    assert.equal((await migrator.status()).every((m) => m.applied), true);
    assert.deepEqual([await booking(first), ((await booking(id)) as { status: string }).status], [undefined, 'not_started']);
  } finally {
    if ((await migrator.status()).some((m) => !m.applied)) await migrator.up();
    await setPolicy(before?.a ?? null, before?.b ?? null, before?.c ?? null);
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${t.trip}'`);
  }
  await clearOperationRows();
  await seed();
});

test('Doğa uyarıları ve B planı (0086; WX-02, GRP-15; AZ-01, AZ-05, BUS-01, BUS-02, BUS-05, EXT-01, LOG-01): görünüm ilçe ve uzaklıkla; yazma yalnız yetkiliyle; deprem bir kez; bildirim karar başına bir kez; rezervasyon aynı planda taşınır; geri alınabilir', async () => {
  await seed();
  const tail = `'db-test', '127.0.0.1'`;
  const day = async (offset: number) => (await query<{ d: string }>(migratorUrl, `SELECT ((now() AT TIME ZONE 'Europe/Istanbul')::date + ${offset})::text AS d`))[0]?.d ?? '';
  const [today, yesterday, soon, after] = [await day(0), await day(-1), await day(3), await day(4)];
  const seen = `SELECT place_id FROM catalog.v_place_nature_alert ORDER BY 1`;

  // 1. Yetki: site yalnız görünümü okur (kim yazdı, sürüm, merkez görünmez); işçi yalnız deprem kaydeder; ikisi de panel fonksiyonunu çağıramaz.
  for (const url of [apiUrl, workerUrl]) {
    await assert.rejects(query(url, 'SELECT 1 FROM catalog.nature_alert'), /permission denied/);
    await assert.rejects(query(url, `SELECT catalog.nature_alert_place_count('${randomUUID()}')`), /permission denied/);
    await assert.rejects(query(url, `SELECT catalog.admin_save_nature_alert(NULL, NULL, 'forest_ban', 'info', 'Deneme', NULL, '${today}', '${today}', 'test', NULL, '{}', 'active', NULL, ${tail})`), /permission denied/);
  }
  await assert.rejects(query(apiUrl, `SELECT catalog.record_earthquakes('[]')`), /permission denied/);
  await assert.rejects(query(workerUrl, 'SELECT 1 FROM catalog.v_place_nature_alert'), /permission denied/);

  // 2. Panel yazması (AZ-05, BUS-02, LOG-01) ve görünüm: yayındaki tesisin ilçesi, son gün dahil.
  await inRollback(async ({ q, fail }) => {
    const session = async (user: string, role: string, byte: string) => {
      await q(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id = '${user}'`);
      await q(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${user}', '${role}', 'bootstrap')`);
      return (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, created_at, authenticated_at, idle_expires_at, absolute_expires_at)
          VALUES (decode(repeat('${byte}', 32), 'hex'), '${user}', '{pwd,otp}', NULL, now(), now(), now() + interval '30 minutes', now() + interval '7 hours') RETURNING id`))[0]?.id ?? '';
    };
    const editor = await session(S.adminSubmitter, 'ops_editor', 'c1');
    const verifier = await session(S.adminVerifier, 'ops_verifier', 'c2');
    const save = (sid: string, id: string | null, o: { kind?: string; to?: string; from?: string; districts?: string[]; status?: string; version?: number; url?: string } = {}) =>
      `SELECT catalog.admin_save_nature_alert('${sid}', ${id === null ? 'NULL' : `'${id}'`}, '${o.kind ?? 'forest_ban'}', 'critical', 'Ormana giriş yasağı', NULL, '${o.from ?? yesterday}', '${o.to ?? today}',
          'Valilik duyurusu, ekip@example.test', ${o.url === undefined ? 'NULL' : `'${o.url}'`}, ARRAY[${(o.districts ?? [S.districtSapanca]).map((d) => `'${d}'`).join(', ')}]::uuid[], '${o.status ?? 'active'}', ${o.version ?? 'NULL'}, ${tail}) AS id`;
    assert.match(await fail(save(verifier, null)), /^42501/);
    assert.match(await fail(save(editor, null, { kind: 'earthquake' })), /automatic_only/);
    assert.match(await fail(save(editor, null, { districts: [] })), /precondition:districts/);
    assert.match(await fail(save(editor, null, { districts: [randomUUID()] })), /^23503:.*nature_alert_district_district_fk/);
    assert.match(await fail(save(editor, null, { from: today, to: yesterday })), /nature_alert_dates_ck/);
    assert.match(await fail(save(editor, null, { to: await day(200) })), /nature_alert_dates_ck/);
    assert.match(await fail(save(editor, null, { url: 'http://example.test' })), /nature_alert_source_url_ck/);
    const id = (await q<{ id: string }>(save(editor, null)))[0]?.id ?? '';
    const places = async () => (await q<{ place_id: string }>(seen)).map((x) => x.place_id);
    const published = (await q<{ place_id: string }>(`SELECT place_id FROM catalog.v_published_place_district WHERE district_id = '${S.districtSapanca}' ORDER BY 1`)).map((x) => x.place_id);
    assert.ok(published.includes(S.placeBungalow) && !published.includes(S.placeDraft));
    assert.deepEqual(await places(), published, 'taslak tesis yok; son gün dahil');
    assert.deepEqual(await q(`SELECT catalog.nature_alert_place_count('${id}') AS n`), [{ n: published.length }]);
    assert.match(await fail(save(editor, id, { version: 9 })), /^55000:version-conflict/);
    assert.match(await fail(save(editor, randomUUID(), { version: 1 })), /^P0002/);
    await q(save(editor, id, { version: 1, districts: [S.districtDemirkoy] }));
    assert.ok(!(await places()).includes(S.placeBungalow) && (await places()).includes(S.placeGlamping), 'ilçe listesi yerine yazılır');
    await q(save(editor, id, { version: 2, districts: [S.districtSapanca], from: await day(-3), to: yesterday }));
    assert.deepEqual(await places(), [], 'süresi geçen uyarı kendiliğinden kalkar');
    await q(save(editor, id, { version: 3, status: 'cancelled' }));
    assert.deepEqual(await places(), []);
    const audit = await q<{ action: string; before: Record<string, unknown> | null; after: Record<string, unknown> }>(`SELECT action, before, after FROM platform.audit_log WHERE object_id = '${id}' ORDER BY occurred_at, id`);
    assert.deepEqual(audit.map((x) => [x.action, x.before?.version, x.after.version]), [['catalog.nature_alert.create', undefined, 1], ['catalog.nature_alert.update', 1, 2], ['catalog.nature_alert.update', 2, 3], ['catalog.nature_alert.update', 3, 4]]);
    assert.ok(!JSON.stringify(audit).includes('ekip@example.test'), 'adres maskeli');

    // 3. Deprem (EXT-01): uzaklıkla görünür; tekrarı satır yazmaz, düzeltmesi sürümü artırır; panelden kaldırılan geri açılmaz, içeriği değişmez.
    const quake = (o: Record<string, unknown> = {}) =>
      `SELECT catalog.record_earthquakes('${JSON.stringify([{ id: '20270101_0000001', title: '5,6 büyüklüğünde deprem', severity: 'warning', lat: 40.9, lon: 30.3, magnitude: 5.6, radiusKm: 100, days: 7, at: new Date().toISOString().slice(0, 13) + ':00:00Z', ...o }])}') AS n`;
    assert.deepEqual([await q(quake()), await q(quake())], [[{ n: 1 }], [{ n: 0 }]]);
    const near = await places();
    assert.ok(near.includes(S.placeBungalow) && near.includes(S.placeCamp) && !near.includes(S.placeGlamping));
    const row = async () => (await q<{ id: string; status: string; version: number; title: string }>(`SELECT id, status, version, title FROM catalog.nature_alert WHERE origin = 'emsc'`))[0];
    assert.deepEqual(await q(quake({ magnitude: 5.2, title: '5,2 büyüklüğünde deprem', severity: 'info', radiusKm: 10 })), [{ n: 1 }]);
    assert.ok(!(await places()).includes(S.placeBungalow), 'yarıçap küçüldü');
    const eq = await row();
    await q(save(editor, eq?.id ?? '', { version: 2, status: 'cancelled' }));
    await q(quake({ magnitude: 5.9, title: '5,9 büyüklüğünde deprem' }));
    assert.deepEqual([(await row())?.status, (await row())?.title], ['cancelled', '5,9 büyüklüğünde deprem']);
    assert.deepEqual(await places(), []);
    for (const bad of [{ id: 'x y' }, { radiusKm: 900 }, { magnitude: null }, { severity: 'panic' }]) assert.match(await fail(quake({ id: 'yeni', ...bad })), /^23514|^23502/, JSON.stringify(bad));
    assert.match(await fail(`SELECT catalog.record_earthquakes('{}')`), /^22023/);
  });

  // 4. Bildirim (BUS-05): yaklaşan kilitli plan, bilgi düzeyinin üstü, çakışan gün; karar ve uyarı başına bir kez; alıcı gönderim anında.
  const [a, b] = [await newUser('res86-a'), await newUser('res86-b')];
  const t = await ownerTrip(a, 'planning');
  const guest = (await query<{ id: string }>(migratorUrl, `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', '${b}', 'Banu', 'member') RETURNING id`))[0]?.id ?? '';
  const decide = async (no: number, start: string, end: string) => {
    const o = await decisionOptions(t.trip, t.member, start, end);
    return (await query<{ id: string }>(migratorUrl, `INSERT INTO trips.trip_decision ${DECISION_COLUMNS} VALUES ${decisionValues(t.trip, t.member, o, no, start, end)} RETURNING id`))[0]?.id ?? '';
  };
  const alert = async (severity: string, from: string, to: string) => {
    const id = (await query<{ id: string }>(migratorUrl, `INSERT INTO catalog.nature_alert (kind, severity, title, starts_on, ends_on, source) VALUES ('fire_risk', '${severity}', 'Yangın riski', '${from}', '${to}', 'OGM') RETURNING id`))[0]?.id ?? '';
    await query(migratorUrl, `INSERT INTO catalog.nature_alert_district (alert_id, district_id) VALUES ('${id}', '${S.districtSapanca}')`);
    return id;
  };
  try {
    const first = await decide(1, soon, after);
    const [risk] = [await alert('warning', today, soon), await alert('info', today, soon), await alert('critical', today, await day(2))];
    const due = async () => (await query<{ decision_id: string; alert_id: string }>(workerUrl, 'SELECT decision_id, alert_id FROM trips.due_nature_alerts(1000)')).filter((x) => x.decision_id === first).map((x) => x.alert_id);
    assert.deepEqual(await due(), [], 'karar kilitli değil');
    await query(migratorUrl, `UPDATE trips.trip SET current_decision_id = '${first}', status = 'decided' WHERE id = '${t.trip}'`);
    assert.deepEqual([await due(), await due()], [[risk], []]);
    const notice = () => query<{ member_id: string; place_name: string; title: string; source: string }>(workerUrl, `SELECT member_id, place_name, title, source FROM trips.notice_nature('${first}', '${risk}')`);
    assert.deepEqual((await notice()).map((x) => [x.member_id, x.place_name, x.title, x.source]).sort(), [[t.member, 'Bungalov', 'Yangın riski', 'OGM'], [guest, 'Bungalov', 'Yangın riski', 'OGM']].sort());
    await query(migratorUrl, `UPDATE catalog.nature_alert SET status = 'cancelled' WHERE id = '${risk}'`);
    assert.deepEqual(await notice(), [], 'kaldırılan uyarı gönderilmez');
    for (const fn of ['trips.due_nature_alerts(1)', `trips.notice_nature('${first}', '${risk}')`]) await assert.rejects(query(apiUrl, `SELECT * FROM ${fn}`), /permission denied/);

    // 5. B planı oylaması: karar bu plana ait, yalnız plan oylaması, neden sabit listeden.
    const poll = (type: string, decision: string, reason: string) =>
      asTripUser(a, null, (c) => c.query(`INSERT INTO trips.poll (id, trip_id, type, created_by_member_id, backup_decision_id, backup_reason) VALUES (uuidv7(), '${t.trip}', '${type}', '${t.member}', ${decision}, ${reason})`));
    await assert.rejects(poll('date', `'${first}'`, `'weather'`), violates('poll_backup_ck'));
    await assert.rejects(poll('plan', `'${first}'`, 'NULL'), violates('poll_backup_ck'));
    await assert.rejects(poll('plan', `'${first}'`, `'rain'`), violates('poll_backup_ck'));
    await assert.rejects(poll('plan', `'${randomUUID()}'`, `'weather'`), violates('poll_backup_fk'));
    await poll('plan', `'${first}'`, `'weather'`);

    // 6. Rezervasyon: aynı tesis ve günler yeniden kilitlenirse durum ve düzeltilmiş günler taşınır; gün değişirse sıfırdan başlar.
    const booking = async (id: string) => (await query<{ status: string; due: string | null }>(migratorUrl, `SELECT status, deposit_due_on::text AS due FROM trips.trip_booking WHERE decision_id = '${id}'`))[0];
    await query(migratorUrl, `UPDATE trips.trip_booking SET status = 'deposit_paid', deposit_due_on = '${today}' WHERE decision_id = '${first}'`);
    await supersede(t.trip, t.member);
    await query(migratorUrl, `UPDATE trips.trip SET status = 'planning' WHERE id = '${t.trip}'`);
    assert.deepEqual(await booking(await decide(2, soon, after)), { status: 'deposit_paid', due: today });
    await supersede(t.trip, t.member);
    assert.equal((await booking(await decide(3, soon, await day(5))))?.status, 'not_started');

    // 7. Geri alma ve yeniden kurma.
    await migrator.down((await migrator.status()).filter((s) => s.applied && Number(s.version) >= 86).length);
    assert.deepEqual(await query(migratorUrl, `SELECT to_regclass('catalog.nature_alert')::text AS a, to_regprocedure('trips.due_nature_alerts(integer)')::text AS f, (SELECT count(*)::integer FROM trips.scheduled_notice WHERE kind = 'nature') AS n,
        (SELECT count(*)::integer FROM pg_attribute WHERE attrelid = 'trips.poll'::regclass AND attname LIKE 'backup%' AND NOT attisdropped) AS c`), [{ a: null, f: null, n: 0, c: 0 }]);
    await migrator.up();
    assert.equal((await migrator.status()).every((m) => m.applied), true);
  } finally {
    if ((await migrator.status()).some((m) => !m.applied)) await migrator.up();
    await query(migratorUrl, `DELETE FROM trips.trip WHERE id = '${t.trip}'`);
    await query(migratorUrl, 'DELETE FROM catalog.nature_alert');
  }
  await clearOperationRows();
  await seed();
});

test('Pazarlama izni işletmesi ve telefon bildirimi (0087; G-07, G-26, G-28; AZ-01, AZ-05, BUS-01, BUS-02, LOG-01, LOG-02): beş ret elle çözüm bekler; geçersiz saymayı isteyen onaylayamaz; ret iletisini taşır; reddeden yeniden isteyebilir; adres sorgusu maskeli; geri alınabilir', async () => {
  await seed();
  const run = randomUUID().slice(0, 8);
  const tail = `'db-test', '127.0.0.1'`;
  const hmac = (b: string) => `decode(repeat('${b}', 32), 'hex')`;
  const mail = (label: string) => `${label}.${run}@example.test`;
  type Q = <T extends pg.QueryResultRow>(sql: string) => Promise<T[]>;
  const user = async (q: Q, label: string) =>
    (await q<{ id: string }>(`INSERT INTO identity.app_user (email_normalized, email_verified_at, display_name, signup_via) VALUES ('${mail(label)}', now(), 'Deneme', 'admin_seed') RETURNING id`))[0]?.id ?? '';
  const decide = async (q: Q, type: 'user' | 'waitlist', id: string, action: string) =>
    (await q<{ id: string }>(`INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
        VALUES ('${type}', '${id}', 'marketing_email', '${action}', 'pazarlama', 'test', 'web', 'pending') RETURNING id`))[0]?.id ?? '';
  const session = async (q: Q, admin: string, role: string, byte: string, reauthAgo = '0 minutes') => {
    await q(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id = '${admin}'`);
    await q(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${admin}', '${role}', 'bootstrap')`);
    return (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, created_at, authenticated_at, last_reauth_at, idle_expires_at, absolute_expires_at)
        VALUES (${hmac(byte)}, '${admin}', '{pwd,otp}', NULL, now() - interval '${reauthAgo}', now() - interval '${reauthAgo}', now() - interval '${reauthAgo}', now() + interval '30 minutes', now() + interval '7 hours') RETURNING id`))[0]?.id ?? '';
  };

  // 1. Yetki: tablolar kapalı; komut ve sorgu yalnız panelin, sonuç yazma yalnız işçinin.
  for (const url of [apiUrl, workerUrl, adminUrl]) {
    for (const t of ['identity.iys_case', 'notifications.push_delivery']) await assert.rejects(query(url, `SELECT 1 FROM ${t}`), /permission denied/, t);
    await assert.rejects(query(url, `SELECT * FROM identity.marketing_decisions('a@example.test')`), /permission denied/);
  }
  for (const url of [apiUrl, workerUrl]) {
    await assert.rejects(query(url, `SELECT identity.admin_iys_command('${randomUUID()}', '${randomUUID()}', 'retry', 'on karakterden uzun', ${tail})`), /permission denied/);
    await assert.rejects(query(url, `SELECT identity.admin_marketing_lookup('${randomUUID()}', 'a@example.test', ${tail})`), /permission denied/);
  }
  for (const url of [apiUrl, adminUrl]) await assert.rejects(query(url, `SELECT notifications.record_push('${randomUUID()}', '${randomUUID()}', 'sent', NULL)`), /permission denied/);

  // 2. Takılan karar (BUS-01, BUS-02, LOG-01).
  await inRollback(async ({ q, fail }) => {
    const boss = await session(q, S.adminSubmitter, 'admin', 'd1');
    const second = await session(q, S.adminApprover, 'admin', 'd2');
    const editor = await session(q, S.adminVerifier, 'ops_editor', 'd3');
    const who = await user(q, 'takilan');
    const first = await decide(q, 'user', who, 'granted');
    const next = await decide(q, 'user', who, 'withdrawn');
    const due = async () => (await q<{ consent_id: string }>('SELECT consent_id FROM identity.due_iys_consents(500)')).map((r) => r.consent_id).filter((id) => id === first || id === next);
    const mark = (id: string, status: string) => q(`SELECT identity.mark_iys_consents(ARRAY['${id}']::uuid[], '${status}')`);
    const attempts = async () => (await q<{ n: number }>(`SELECT coalesce((SELECT attempts FROM identity.iys_case WHERE consent_id = '${first}'), 0)::integer AS n`))[0]?.n;
    for (let i = 0; i < 3; i += 1) await mark(first, 'unreachable');
    assert.equal(await attempts(), 0);
    const run_ = (sid: string, kind: string, reason = 'İYS adresi geri çeviriyor.', id = first) => `SELECT identity.admin_iys_command('${sid}', '${id}', '${kind}', '${reason}', ${tail})`;
    for (let i = 0; i < 4; i += 1) await mark(first, 'failed');
    assert.deepEqual(await due(), [first]);
    assert.match(await fail(run_(boss, 'retry')), /^55000:invalid-state:not_held/);
    await mark(first, 'failed');
    assert.deepEqual([await attempts(), await due()], [5, []], 'takılan da sonraki de gitmez');
    await mark(first, 'failed');
    assert.equal(await attempts(), 5);

    assert.match(await fail(run_(editor, 'retry')), /^42501/);
    assert.match(await fail(run_(boss, 'sil')), /^22023/);
    assert.match(await fail(run_(boss, 'retry', 'kısa')), /^22023/);
    assert.match(await fail(run_(boss, 'retry', undefined, randomUUID())), /^P0002/);
    assert.match(await fail(run_(boss, 'approve_void')), /void_missing/);
    await q(run_(boss, 'request_void'));
    assert.match(await fail(run_(second, 'request_void')), /void_open/);
    assert.match(await fail(run_(boss, 'approve_void')), /^42501:four-eyes-violation/);
    const [held] = await q<Record<string, unknown>>(`SELECT held, attempts, waiting_behind, void_reason, void_requested_by FROM platform.admin_iys_deliveries('held', NULL, 5, '${first}')`);
    assert.deepEqual(held, { held: true, attempts: 5, waiting_behind: 1, void_reason: 'İYS adresi geri çeviriyor.', void_requested_by: S.adminSubmitter });
    await q(run_(second, 'approve_void'));
    assert.deepEqual(await due(), [next], 'sıradaki kararın yolu açıldı');
    assert.match(await fail(run_(boss, 'retry')), /not_held/, 'geçersiz sayılan geri dönmez');
    // Yeniden deneme: sayaç sıfırlanır, açık talep kapanır.
    for (let i = 0; i < 5; i += 1) await mark(next, 'failed');
    await q(run_(boss, 'request_void', undefined, next));
    await q(run_(boss, 'retry', undefined, next));
    assert.deepEqual(await due(), [next]);
    assert.deepEqual(await q(`SELECT attempts, void_reason FROM identity.iys_case WHERE consent_id = '${next}'`), [{ attempts: 0, void_reason: null }]);
    assert.deepEqual(
      (await q<{ action: string }>(`SELECT action FROM platform.audit_log WHERE object_type = 'consent_record' AND object_id = '${first}' ORDER BY occurred_at, id`)).map((a) => a.action).sort(),
      ['identity.iys.approve_void', 'identity.iys.request_void'],
    );
    const stale = await session(q, S.adminApprover, 'admin', 'd5', '6 minutes');
    assert.match(await fail(run_(stale, 'retry', undefined, next)), /^42501:reauth-required/);
    // Yetki değişince eski oturum yazamaz.
    await q(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id = '${S.adminSubmitter}'`);
    assert.match(await fail(run_(boss, 'retry', undefined, next)), /^42501/);
  });

  // 3. Retin iletisi (G-28), adres sorgusu (G-07) ve reddeden adrese yeniden bağlantı.
  await inRollback(async ({ q, fail }) => {
    const boss = await session(q, S.adminSubmitter, 'admin', 'd4');
    const join = (byte: string) => q<{ ok: boolean }>(`SELECT identity.join_waitlist('${mail('yeniden')}', NULL, 'web', true, 'test', ${hmac(byte)}) AS ok`).then((r) => r[0]?.ok);
    const confirm = (byte: string) => q<{ ok: boolean }>(`SELECT identity.confirm_waitlist_marketing(${hmac(byte)}, 'web') AS ok`).then((r) => r[0]?.ok);
    const allowed = async () => (await q<{ ok: boolean }>(`SELECT identity.marketing_email_allowed('${mail('yeniden')}') AS ok`))[0]?.ok;
    const older = (days: number) => q(`UPDATE identity.waitlist_entry SET marketing_confirm_sent_at = now() - interval '${days} days' WHERE email_normalized = '${mail('yeniden')}'`);
    assert.deepEqual([await join('a1'), await confirm('a1'), await allowed()], [true, true, true]);
    await older(30);
    assert.equal(await join('a2'), false, 'izin varken yeni bağlantı yok');
    const entry = (await q<{ id: string }>(`SELECT id FROM identity.waitlist_entry WHERE email_normalized = '${mail('yeniden')}'`))[0]?.id ?? '';
    const issue = (byte: string, ref: string) => `SELECT identity.issue_marketing_unsubscribe('waitlist', '${entry}', '${mail('yeniden')}', ${hmac(byte)}, ${ref})`;
    assert.match(await fail(issue('b0', `'Ece:2026-12-20'`)), /marketing_unsubscribe_token_ref_ck/);
    await q(issue('b1', `'monthly_news:2026-12-20'`));
    await q(`SELECT identity.unsubscribe_marketing(${hmac('b1')}, 'test')`);
    assert.equal(await allowed(), false);
    const [refused] = await q<{ id: string; source_ref: string }>(`SELECT id, source_ref FROM identity.consent_record WHERE subject_id = '${entry}' AND action = 'withdrawn'`);
    assert.equal(refused?.source_ref, 'monthly_news:2026-12-20');
    assert.match(await fail(`UPDATE identity.consent_record SET source_ref = NULL WHERE id = '${refused?.id}'`), /ekle-yalnız/);
    assert.deepEqual(await q(`SELECT source, message_ref FROM platform.admin_iys_deliveries(NULL, NULL, 1, '${refused?.id}')`), [{ source: 'link', message_ref: 'monthly_news:2026-12-20' }]);

    await older(6);
    assert.equal(await join('a3'), false, 'reddeden adrese 7 günde bir');
    await older(8);
    assert.equal(await join('a4'), true);
    assert.equal(await allowed(), false, 'istek izin değildir');
    const lookup = async (email: string) => (await q<{ r: { allowed: boolean; awaitingConfirmationUntil: string | null; decisions: { decision: string; source: string; messageRef: string | null }[] } }>(
      `SELECT identity.admin_marketing_lookup('${boss}', '${email}', ${tail}) AS r`))[0]?.r;
    const seen = await lookup(mail('yeniden'));
    assert.deepEqual([seen?.allowed, seen?.awaitingConfirmationUntil !== null, seen?.decisions.map((d) => `${d.decision} ${d.source} ${d.messageRef ?? '-'}`)],
      [false, true, ['withdrawn link monthly_news:2026-12-20', 'granted waitlist -']]);
    // Bekleyen ret İYS'ye gitmeye devam eder; onaydan sonra izin döner, bağlantı ikinci kez kullanılamaz.
    assert.deepEqual([await confirm('a4'), await allowed(), await confirm('a4')], [true, true, false]);
    assert.deepEqual((await lookup(mail('yeniden')))?.decisions.map((d) => d.decision), ['granted', 'withdrawn', 'granted']);
    assert.deepEqual((await lookup(mail('hic-yok')))?.decisions, []);
    const audit = await q<{ a: { address: string; found: boolean } }>(`SELECT after AS a FROM platform.audit_log WHERE action = 'identity.marketing.lookup' AND request_id = 'db-test'`);
    assert.deepEqual(audit.map((x) => x.a.found).sort(), [false, true, true]);
    assert.ok(!JSON.stringify(audit).includes(run), 'kayıtta açık adres yok');
  });

  // 4. Telefon bildirimi satırı: yalnız kişinin kendi cihazı, bildirim ve cihaz başına tek satır, ikisiyle birlikte silinir.
  await inRollback(async ({ q, fail }) => {
    const [a, b] = [await user(q, 'push-a'), await user(q, 'push-b')];
    const device = async (owner: string, token: string) => (await q<{ id: string }>(`INSERT INTO notifications.device_token (user_id, platform, provider, token, token_sha256, app_version)
        VALUES ('${owner}', 'ios', 'expo', '${token}', sha256(convert_to('${token}', 'UTF8')), '1.0.0') RETURNING id`))[0]?.id ?? '';
    const [mine, other] = [await device(a, `ornek-${run}-a`), await device(b, `ornek-${run}-b`)];
    const note = (await q<{ id: string }>(`INSERT INTO notifications.notification (recipient_user_id, type, title, body, dedupe_key) VALUES ('${a}', 'poll_opened', 'Oylama', 'Açıldı', 'push-${run}') RETURNING id`))[0]?.id ?? '';
    const put = (d: string, status: string, code: string) => `SELECT notifications.record_push('${note}', '${d}', '${status}', ${code})`;
    await q(put(mine, 'failed', `'provider_status_503'`));
    await q(put(mine, 'sent', 'NULL'));
    await q(put(other, 'sent', 'NULL'));
    assert.match(await fail(put(mine, 'failed', `'http://ic.example/anahtar'`)), /push_delivery_error_ck/);
    assert.match(await fail(put(mine, 'sent', `'provider_status_503'`)), /push_delivery_error_ck/);
    const rows = () => q<Record<string, unknown>>(`SELECT p.notice_type, p.status, p.attempts, p.error_code, p.to_masked FROM platform.admin_push_deliveries(NULL, NULL, 100) p JOIN notifications.push_delivery d ON d.id = p.id WHERE d.notification_id = '${note}'`);
    assert.deepEqual(await rows(), [{ notice_type: 'poll_opened', status: 'sent', attempts: 2, error_code: null, to_masked: 'p***@e***.test' }]);
    await q(`DELETE FROM notifications.device_token WHERE id = '${mine}'`);
    assert.deepEqual(await rows(), []);
  });

  // 5. Geri alma: reddettikten sonra yeniden bağlantı bekleyen kayıt eski kurala uyar hale gelir.
  const address = mail('geri');
  try {
    for (const sql of [
      `SELECT identity.join_waitlist('${address}', NULL, 'web', true, 'test', ${hmac('c1')})`, `SELECT identity.confirm_waitlist_marketing(${hmac('c1')}, 'web')`,
      `SELECT identity.apply_marketing_withdrawal('waitlist', (SELECT id FROM identity.waitlist_entry WHERE email_normalized = '${address}'), 'test', 'web')`,
      `UPDATE identity.waitlist_entry SET marketing_confirm_sent_at = now() - interval '8 days' WHERE email_normalized = '${address}'`,
      `SELECT identity.join_waitlist('${address}', NULL, 'web', true, 'test', ${hmac('c2')})`,
    ]) await query(migratorUrl, sql);
    await migrator.down((await migrator.status()).filter((s) => s.applied && Number(s.version) >= 87).length);
    assert.deepEqual(
      await query(migratorUrl, `SELECT marketing_confirm_hmac IS NULL AS closed, to_regclass('identity.iys_case')::text AS t, to_regprocedure('platform.admin_iys_deliveries(text,bigint,integer)') IS NOT NULL AS old,
          to_regprocedure('identity.issue_marketing_unsubscribe(text,uuid,text,bytea)') IS NOT NULL AS issue FROM identity.waitlist_entry WHERE email_normalized = '${address}'`),
      [{ closed: true, t: null, old: true, issue: true }],
    );
    await migrator.up();
    assert.equal((await migrator.status()).every((m) => m.applied), true);
  } finally {
    if ((await migrator.status()).some((m) => !m.applied)) await migrator.up();
    await query(migratorUrl, `DELETE FROM identity.waitlist_entry WHERE email_normalized = '${address}'`);
  }
  await clearOperationRows();
  await seed();
});

test('Kayıtlı arama ve tesis soruları (0088; RAD-11, AI-06; AZ-01, AZ-02, INP-01, LOG-02, RES-01): satır yalnız sahibinin; en çok 20; dökümde var, hesapla gider; tarihli bilgi yalnız yayındaki tesisten; sayaçta metin ve kişi yok; geri alınabilir', async () => {
  await seed();
  const run = randomUUID().slice(0, 8);
  const person = async (label: string): Promise<string> =>
    (await query<{ id: string }>(migratorUrl, `INSERT INTO identity.app_user (email_normalized, email_verified_at, display_name, signup_via) VALUES ('${label}.${run}@example.test', now(), '${label}', 'admin_seed') RETURNING id`))[0]?.id ?? '';
  const [a, b] = [await person('kayit-a'), await person('kayit-b')];
  const body = `'{"maxDriveMinutes":180,"party":{"adults":2},"budget":null,"stay":null,"vibe":[],"regionIds":[],"limit":10}'::jsonb`;
  const range = `tstzrange('2027-05-15T06:00:00Z', '2027-05-16T15:00:00Z', '[)')`;
  const insert = (user: string, name = 'Göl', cell: string = KADIKOY_CELL, window = range, q = body) =>
    `INSERT INTO radar.saved_search (user_id, name, origin_cell_id, time_window, query) VALUES ('${user}', ${name.includes("'") ? name : `'${name}'`}, ${cell}, ${window}, ${q})`;

  // 1. Sahiplik (AZ-01, AZ-02): kimliksiz hiçbir şey görmez; başkası adına yazılamaz, başkasının satırı görünmez ve silinemez.
  await query(migratorUrl, insert(b, 'B araması'));
  assert.deepEqual((await asApiUser(null, (c) => c.query('SELECT id FROM radar.saved_search'))).rows, []);
  await asApiUser(a, (c) => c.query(insert(a)));
  await assert.rejects(asApiUser(a, (c) => c.query(insert(b, 'Sahte'))), /row-level security/);
  assert.deepEqual((await asApiUser(a, (c) => c.query<{ name: string }>('SELECT name FROM radar.saved_search'))).rows, [{ name: 'Göl' }]);
  assert.equal((await asApiUser(a, (c) => c.query(`DELETE FROM radar.saved_search WHERE user_id = '${b}'`))).rowCount, 0);
  await assert.rejects(asApiUser(a, (c) => c.query(`UPDATE radar.saved_search SET name = 'x'`)), /permission denied/);
  for (const url of [workerUrl, adminUrl]) await assert.rejects(query(url, 'SELECT 1 FROM radar.saved_search'), /permission denied/);

  // 2. Biçim (INP-01): ad, hücre, pencere ve gövde veritabanında da sınırlı.
  for (const [sql, constraint] of [
    [insert(a), 'saved_search_name_uq'],
    [insert(a, "''"), 'saved_search_name_ck'],
    [insert(a, "' Göl'"), 'saved_search_name_ck'],
    [insert(a, "'yön' || chr(8238)"), 'saved_search_name_ck'],
    [insert(a, 'x'.repeat(61)), 'saved_search_name_ck'],
    [insert(a, 'Hücre', '12345'), 'saved_search_cell_ck'],
    [insert(a, 'Boş', KADIKOY_CELL, `'empty'::tstzrange`), 'saved_search_window_ck'],
    [insert(a, 'Açık uçlu', KADIKOY_CELL, `tstzrange(now(), NULL)`), 'saved_search_window_ck'],
    [insert(a, 'Uzun', KADIKOY_CELL, `tstzrange(now(), now() + interval '5 days')`), 'saved_search_window_ck'],
    [insert(a, 'Dizi', KADIKOY_CELL, range, `'[]'::jsonb`), 'saved_search_query_ck'],
    [insert(a, 'Eksik', KADIKOY_CELL, range, `'{"party":{}}'::jsonb`), 'saved_search_query_ck'],
    [insert(a, 'Büyük', KADIKOY_CELL, range, `${body} || jsonb_build_object('x', repeat('y', 9000))`), 'saved_search_query_ck'],
  ] as const) {
    await assert.rejects(query(migratorUrl, sql), violates(constraint), constraint);
  }

  // 3. Sınır yarışta da 20 (RES-01).
  const burst = await Promise.allSettled(Array.from({ length: 22 }, (_, i) => asApiUser(a, (c) => c.query(insert(a, `Yarış ${i}`)))));
  assert.equal(burst.filter((x) => x.status === 'fulfilled').length, 19);
  for (const x of burst) if (x.status === 'rejected') assert.ok(violates('saved_search_limit_ck')(x.reason));

  // 4. Veri dökümü ve silme (ACC-07); panel yalnız sayıyı görür.
  const [doc] = await query<{ d: { savedSearches: Record<string, unknown>[]; mobileSessions: unknown[] } }>(migratorUrl, `SELECT identity.data_export_document('${b}') AS d`);
  assert.equal(doc?.d.savedSearches.length, 1);
  assert.deepEqual(Object.keys(doc?.d.savedSearches[0] ?? {}).sort(), ['createdAt', 'districtId', 'name', 'originCellId', 'query', 'windowEnd', 'windowStart']);
  assert.deepEqual(doc?.d.mobileSessions, []);
  const count = async () => (await query<{ n: number }>(adminUrl, 'SELECT platform.admin_saved_search_count() AS n'))[0]?.n;
  const before = (await count()) ?? 0;
  await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${b}'`);
  assert.equal(await count(), before - 1);
  await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${a}'`);

  // 5. Tarihli bilgi yalnız yayındaki tesisten.
  await inRollback(async ({ q, fail }) => {
    const [place] = await q<{ id: string }>('SELECT place_id AS id FROM catalog.v_published_place_fact LIMIT 1');
    assert.ok(place);
    const facts = () => q<{ tag_code: string; value: boolean; observed_at: Date }>(`SELECT tag_code, value, observed_at FROM catalog.v_published_place_fact WHERE place_id = '${place.id}' ORDER BY tag_code`);
    const all = await facts();
    assert.equal((await q('SELECT 1 FROM catalog.v_published_place_fact f WHERE NOT EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = f.place_id)')).length, 0);
    assert.ok(all.every((f) => f.observed_at instanceof Date && typeof f.value === 'boolean'));

    // 6. Sayaç (LOG-02): gün, tesis ve konu başına tek satır; aynı konu iki listede gelirse bir kez sayılır.
    const ask = (yes: string, no: string, id = place.id) => `SELECT catalog.record_place_question('${id}', '${yes}', '${no}')`;
    await q('DELETE FROM catalog.place_question_count');
    await q(`INSERT INTO catalog.place_question_count VALUES (current_date - 400, '${place.id}', 'pets', 3, 1)`);
    await q(ask('{pets,parking}', '{wifi}'));
    await q(ask('{}', '{pets,pets}'));
    await q(ask('{pets}', '{}', randomUUID()));
    assert.deepEqual(await q('SELECT topic, asked, unanswered FROM catalog.place_question_count ORDER BY topic'), [
      { topic: 'parking', asked: 1, unanswered: 0 },
      { topic: 'pets', asked: 2, unanswered: 1 },
      { topic: 'wifi', asked: 1, unanswered: 1 },
    ]);
    for (const bad of [ask('{}', '{}'), ask('{a,b,c}', '{d,e}'), `SELECT catalog.record_place_question('${place.id}', NULL, '{pets}')`]) assert.match(await fail(bad), /^22023/);
    assert.match(await fail(ask('{"Serbest metin?"}', '{}')), /^23514/);
    const report = await q<{ place_id: string | null; topic: string; asked: number; unanswered: number }>('SELECT place_id, topic, asked, unanswered FROM platform.admin_place_questions(30) ORDER BY place_id NULLS FIRST, topic');
    assert.deepEqual(report.map((r) => [r.place_id === null, r.topic, r.asked, r.unanswered]), [
      [true, 'parking', 1, 0], [true, 'pets', 2, 1], [true, 'wifi', 1, 1], [false, 'pets', 2, 1], [false, 'wifi', 1, 1],
    ]);
    for (const n of ['0', '91', 'NULL']) assert.match(await fail(`SELECT * FROM platform.admin_place_questions(${n})`), /^22023/);
  });
  assert.deepEqual(
    (await query<{ c: string }>(migratorUrl, `SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'catalog' AND table_name = 'place_question_count' ORDER BY ordinal_position`)).map((r) => r.c),
    ['day', 'place_id', 'topic', 'asked', 'unanswered'],
  );
  for (const url of [apiUrl, workerUrl, adminUrl]) await assert.rejects(query(url, 'SELECT 1 FROM catalog.place_question_count'), /permission denied/);
  for (const url of [workerUrl, adminUrl]) await assert.rejects(query(url, `SELECT catalog.record_place_question('${randomUUID()}', '{pets}', '{}')`), /permission denied/);
  for (const url of [apiUrl, workerUrl]) {
    await assert.rejects(query(url, 'SELECT * FROM platform.admin_place_questions(7)'), /permission denied/);
    await assert.rejects(query(url, 'SELECT platform.admin_saved_search_count()'), /permission denied/);
  }
  await query(adminUrl, 'SELECT * FROM platform.admin_place_questions(90)');

  // 7. Geri alma: döküm eski biçimine döner.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 88).length);
  const [back] = await query(migratorUrl, `SELECT to_regclass('radar.saved_search')::text AS t, to_regclass('catalog.place_question_count')::text AS c, identity.data_export_document('${randomUUID()}') ? 'savedSearches' AS s`);
  assert.deepEqual(back, { t: null, c: null, s: false });
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
});

test('Site şifresi (0089; G-69; PWD-04, AUT-05, DAT-01, LOG-02): yalnız Argon2id özeti ve yalnız api; misafir oturumu şifreli olamaz; destek yolu gösterir, döküm özeti taşımaz; hesapla gider; geri alınabilir', async () => {
  const run = randomUUID().slice(0, 8);
  const [person] = await query<{ id: string }>(migratorUrl, `INSERT INTO identity.app_user (email_normalized, email_verified_at, display_name, signup_via) VALUES ('sifre.${run}@example.test', now(), 'Şifre', 'admin_seed') RETURNING id`);
  const id = person?.id ?? '';
  // Biçimi doğru, hiçbir şifrenin karşılığı olmayan özet.
  const hash = (c: string) => `$argon2id$v=19$m=19456,t=2,p=1$${c.repeat(22)}$${c.repeat(43)}`;
  const put = (value: string) => `INSERT INTO identity.user_password (user_id, password_hash) VALUES ('${id}', '${value}')`;
  type Doc = { d: Record<string, unknown> };
  const doc = async () => (await query<Doc>(migratorUrl, `SELECT identity.data_export_document('${id}') AS d`))[0]?.d ?? {};
  const methods = async () => (await query<{ m: string[] }>(migratorUrl, `SELECT identity.support_user('${id}')->'authMethods' AS m`))[0]?.m;

  assert.equal((await doc())['password'], null);
  assert.deepEqual(await methods(), ['email']);
  for (const bad of ['example-duz-metin', `$2b$12$${'a'.repeat(53)}`, hash('a').replace('argon2id', 'argon2i'), `${hash('a')} `, 'a'.repeat(300)]) {
    await assert.rejects(query(apiUrl, put(bad)), violates('user_password_hash_ck'), bad.slice(0, 20));
  }
  await query(apiUrl, put(hash('a')));
  await assert.rejects(query(apiUrl, put(hash('b'))), violates('user_password_pk'));
  await query(apiUrl, `UPDATE identity.user_password SET password_hash = '${hash('b')}', changed_at = now() WHERE user_id = '${id}'`);
  await assert.rejects(query(apiUrl, `UPDATE identity.user_password SET user_id = '${randomUUID()}' WHERE user_id = '${id}'`), /permission denied/);
  await assert.rejects(query(apiUrl, `UPDATE identity.user_password SET created_at = now() WHERE user_id = '${id}'`), /permission denied/);
  await assert.rejects(query(migratorUrl, `UPDATE identity.user_password SET changed_at = created_at - interval '1 second' WHERE user_id = '${id}'`), violates('user_password_changed_ck'));
  for (const url of [workerUrl, adminUrl]) {
    await assert.rejects(query(url, 'SELECT 1 FROM identity.user_password'), /permission denied/);
    await assert.rejects(query(url, `SELECT ledger.user_has_payout_info('${id}')`), /permission denied/);
  }
  assert.deepEqual(await methods(), ['email', 'password']);
  const exported = await doc();
  assert.deepEqual(Object.keys(exported['password'] as object).sort(), ['changedAt', 'createdAt']);
  assert.ok(!JSON.stringify(exported).includes('argon2id'));
  assert.deepEqual(await query(apiUrl, `SELECT ledger.user_has_payout_info('${id}') AS x`), [{ x: false }]);

  // Oturum: varsayılan kodla açılmış sayılır; işaret yalnız kullanıcı oturumunda olur.
  const session = (extra: string, values: string) =>
    `INSERT INTO identity.session (token_hash, kind, user_id, idle_expires_at, absolute_expires_at${extra}) VALUES (sha256('${randomUUID()}'::bytea), 'user', '${id}', now() + interval '1 day', now() + interval '2 days'${values}) RETURNING password_only`;
  assert.deepEqual(await query(apiUrl, session('', '')), [{ password_only: false }]);
  assert.deepEqual(await query(apiUrl, session(', password_only', ', true')), [{ password_only: true }]);
  const [ck] = await query<{ def: string }>(migratorUrl, `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'session_password_only_ck'`);
  assert.match(ck?.def ?? '', /kind = 'user'/);

  // Hesap silinince özet de gider (ACC-05 AC2).
  await query(migratorUrl, `DELETE FROM identity.session WHERE user_id = '${id}'`);
  await query(migratorUrl, `DELETE FROM identity.app_user WHERE id = '${id}'`);
  assert.deepEqual(await query(migratorUrl, `SELECT count(*)::int AS n FROM identity.user_password WHERE user_id = '${id}'`), [{ n: 0 }]);

  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 89).length);
  const [back] = await query(migratorUrl, `SELECT to_regclass('identity.user_password')::text AS t, identity.data_export_document('${randomUUID()}') ? 'password' AS p,
    (SELECT count(*)::int FROM platform.feature_flag WHERE key = 'auth.password.enabled') AS f`);
  assert.deepEqual(back, { t: null, p: false, f: 0 });
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
});

test('Birleştirme önerisi bildirimi (0090; NOT-01, ACC-04 AC2; BUS-05, AZ-01): kaynak ve hedef, öneren hariç; süresi dolan, sonuçlanan ve üyesi ayrılan öneri boş; yalnız worker; geri alınabilir', async () => {
  const run = randomUUID().slice(0, 8);
  const [a, b] = [await newUser(`birlestir-a-${run}`), await newUser(`birlestir-b-${run}`)];
  const t = await ownerTrip(a, 'planning');
  const member = async (who: string, name: string, role: string) =>
    (await query<{ id: string }>(migratorUrl, `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), '${t.trip}', ${who}, '${name}', '${role}') RETURNING id`))[0]?.id ?? '';
  const [source, target] = [await member('NULL', 'Kaan', 'guest'), await member(`'${b}'`, 'Kaan D.', 'member')];
  const [r] = await query<{ id: string }>(
    migratorUrl,
    `INSERT INTO trips.member_merge_request (trip_id, source_member_id, target_member_id, method, proposed_by_member_id, expires_at)
     VALUES ('${t.trip}', '${source}', '${target}', 'organizer_proposal', '${t.member}', now() + interval '48 hours') RETURNING id`,
  );
  const id = r?.id ?? '';
  const notice = async () =>
    (await query<{ member_id: string; user_id: string | null; source_name: string; target_name: string; trip_title: string }>(workerUrl, `SELECT * FROM trips.notice_merge('${id}')`)).map((x) => [x.member_id, x.user_id, x.source_name, x.target_name, x.trip_title]);
  const title = (await query<{ title: string }>(migratorUrl, `SELECT title FROM trips.trip WHERE id = '${t.trip}'`))[0]?.title;
  const both = [[source, null, 'Kaan', 'Kaan D.', title], [target, b, 'Kaan', 'Kaan D.', title]];
  assert.deepEqual((await notice()).sort(), both.sort());
  for (const url of [apiUrl, adminUrl]) await assert.rejects(query(url, `SELECT * FROM trips.notice_merge('${id}')`), /permission denied/);

  await query(migratorUrl, `UPDATE trips.member_merge_request SET created_at = now() - interval '50 hours', expires_at = now() - interval '2 hours' WHERE id = '${id}'`);
  assert.deepEqual(await notice(), [], 'süresi doldu');
  await query(migratorUrl, `UPDATE trips.member_merge_request SET created_at = now(), expires_at = now() + interval '48 hours' WHERE id = '${id}'`);
  assert.equal((await notice()).length, 2);
  await query(migratorUrl, `UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'left' WHERE id = '${target}'`);
  assert.deepEqual(await notice(), [], 'üye ayrıldı');

  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 90).length);
  assert.deepEqual(await query(migratorUrl, `SELECT to_regprocedure('trips.notice_merge(uuid)')::text AS f`), [{ f: null }]);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
});

test('Menzil alanı önbelleği (0091; RAD-10, İL-10, RES-01): yalnız H3 r8 hücresi; 15 dakikalık adımlar, en çok 7 gün, boyut sınırı; api silemez, worker yazamaz; hücreyle silinir; geri alınabilir', async () => {
  await seed();
  const version = 'osm-tr-2026-12-12/valhalla-3.9.3', cell = h3cell(40.99, 29.03);
  await query(migratorUrl, `INSERT INTO geo.routing_dataset (version, osm_extract_date, engine, engine_version, attribution)
    VALUES ('${version}', '2026-12-12', 'valhalla', '3.9.3', 'OSM') ON CONFLICT DO NOTHING`);
  await query(migratorUrl, `DELETE FROM geo.isochrone_cache`);
  await query(apiUrl, `INSERT INTO geo.grid_cell (cell_id, center) VALUES (${cell}, ext.ST_SetSRID(ext.ST_MakePoint(29.03, 40.99), 4326)::ext.geography) ON CONFLICT DO NOTHING`);
  const insert = (url: string, over: Record<string, string> = {}) => {
    const v = { cell, minutes: '120', profile: "'auto'", dataset: `'${version}'`, area: `'[[[[29,41],[30,40],[29,40],[29,41]]]]'`, expires: "now() + interval '7 days'", ...over };
    return query(url, `INSERT INTO geo.isochrone_cache (origin_cell_id, minutes, profile, routing_dataset, area, expires_at) VALUES (${v.cell}, ${v.minutes}, ${v.profile}, ${v.dataset}, ${v.area}::jsonb, ${v.expires})`);
  };
  await insert(apiUrl);
  await assert.rejects(insert(apiUrl), violates('isochrone_cache_pk'));
  await insert(apiUrl, { minutes: '240' });
  for (const [over, constraint] of [
    [{ minutes: '15' }, 'isochrone_cache_minutes_ck'],
    [{ minutes: '255' }, 'isochrone_cache_minutes_ck'],
    [{ minutes: '100' }, 'isochrone_cache_minutes_ck'],
    [{ minutes: '60', profile: "'bicycle'" }, 'isochrone_cache_profile_ck'],
    [{ minutes: '60', area: "'{}'" }, 'isochrone_cache_area_ck'],
    [{ minutes: '60', area: "'[]'" }, 'isochrone_cache_area_ck'],
    [{ minutes: '60', area: "(SELECT jsonb_agg(md5(g::text)) FROM generate_series(1, 20000) g)" }, 'isochrone_cache_area_ck'],
    [{ minutes: '60', expires: "now() + interval '7 days 1 minute'" }, 'isochrone_cache_expiry_ck'],
    [{ minutes: '60', dataset: "'osm-tr-2099-01-01/valhalla-3.9.3'" }, 'isochrone_cache_routing_dataset_fkey'],
    [{ minutes: '60', cell: h3cell(41.0, 29.0) }, 'isochrone_cache_origin_cell_id_fkey'],
  ] as const) {
    await assert.rejects(insert(apiUrl, over), violates(constraint), constraint);
  }
  await assert.rejects(query(apiUrl, 'DELETE FROM geo.isochrone_cache'), /permission denied/);
  await assert.rejects(insert(workerUrl, { minutes: '60' }), /permission denied/);
  await query(workerUrl, 'DELETE FROM geo.isochrone_cache WHERE minutes = 240');
  await query(migratorUrl, `DELETE FROM geo.travel_time_cache WHERE origin_cell_id = ${cell}`);
  await query(workerUrl, `DELETE FROM geo.grid_cell WHERE cell_id = ${cell}`);
  assert.deepEqual(await query(migratorUrl, 'SELECT count(*)::int AS n FROM geo.isochrone_cache'), [{ n: 0 }], 'hücreyle birlikte silinir');

  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 91).length);
  assert.deepEqual(await query(migratorUrl, `SELECT to_regclass('geo.isochrone_cache')::text AS t`), [{ t: null }]);
  await migrator.up();
  assert.equal((await migrator.status()).every((m) => m.applied), true);
});

test('Arama motoru bayrağı (0092; G-65, ACC-03 AC4): kapalı başlar, ilk sürümü geçmişte; geri alınabilir', async () => {
  const read = () => query(migratorUrl, `SELECT f.enabled, f.version, (SELECT count(*)::int FROM platform.config_version v WHERE v.kind = 'flag' AND v.key = f.key) AS history
    FROM platform.feature_flag f WHERE f.key = 'web.search_index.enabled'`);
  assert.deepEqual(await read(), [{ enabled: false, version: 1, history: 1 }]);
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 92).length);
  assert.deepEqual(await read(), []);
  await migrator.up();
  assert.deepEqual(await read(), [{ enabled: false, version: 1, history: 1 }]);
});

test('KVKK kararları (0093; G-60, G-113, G-118, G-120; AZ-01, AZ-05, BUS-02, DAT-01, DAT-02, LOG-01): boş veri sorumlusu; kişi destek erişimini öğrenir; belge yalnız yöneticiyle ve kullanımda değilken silinir; sekiz saklama kuralı; geri alınabilir', async () => {
  await seedWithOperations({ connectionString: migratorUrl, profile: 'ci', log: () => undefined });
  const X = (n: number) => `01900000-0000-7000-8001-${(0x700000 + n).toString(16).padStart(12, '0')}`;
  const elif = X(1);
  const tail = `'db-test', '127.0.0.1'`;
  const hex = (byte: string) => `decode(repeat('${byte}', 32), 'hex')`;
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id IN ('${S.adminSubmitter}', '${S.adminVerifier}')`);
  for (const [who, role] of [[S.adminSubmitter, 'admin'], [S.adminVerifier, 'ops_verifier']] as const) {
    await query(migratorUrl, `INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${who}', '${role}', 'bootstrap')`);
  }

  // 1. Veri sorumlusu boş başlar; depoda kişi ya da şirket bilgisi yoktur.
  const setting = () => query<{ value: Record<string, unknown>; history: number }>(migratorUrl, `SELECT s.value, (SELECT count(*)::int FROM platform.config_version v WHERE v.key = s.key) AS history FROM platform.setting s WHERE s.key = 'legal.controller'`);
  assert.deepEqual(await setting(), [{ value: { name: null, address: null, email: null, kep: null, phone: null, mersis: null, hosting: null }, history: 1 }]);

  // 2–3. Panel rolü: maskeyi kaldırmak kişiye haber bırakır; belgeyi yalnız yeniden doğrulanmış yönetici siler.
  const doc = async (kind: string, q: (sql: string) => Promise<{ id: string }[]>, age = '1 day') => {
    await q('ALTER TABLE media.media DISABLE TRIGGER USER');
    const row = await q(`INSERT INTO media.media (kind, state, quarantine_key, final_key, final_prefix, uploaded_by_admin_id, place_id, declared_mime, sniffed_mime, extension, size_bytes, sha256, exif_stripped, uploaded_at, created_at)
      VALUES ('${kind}', 'clean', 'quarantine/${randomUUID()}', 'private/${randomUUID()}.jpg', 'private', '${S.adminVerifier}', '${S.placeCamp}', 'image/jpeg', 'image/jpeg', 'jpg', 1200, ${hex('ab')}, true, now(), now() - interval '${age}') RETURNING id`);
    await q('ALTER TABLE media.media ENABLE TRIGGER USER');
    return row[0]?.id ?? '';
  };
  /** Belge satırını yayında olabilecek fotoğrafa çevirir; dayanağı verilen belgedir. */
  const asPhoto = async (q: (sql: string) => Promise<unknown>, id: string, permission: string, rights: string) => {
    await q('ALTER TABLE media.media DISABLE TRIGGER USER');
    await q(`UPDATE media.media SET kind = 'place_photo', rights_source = '${rights}', rights_document_media_id = '${permission}' WHERE id = '${id}'`);
    await q('ALTER TABLE media.media ENABLE TRIGGER USER');
  };
  {
    // Rol geçişi gerektiği için satırlar kalıcı yazılır; sonunda silinir.
    const q = <T extends pg.QueryResultRow>(sql: string) => query<T>(migratorUrl, sql);
    const fail = (sql: string) => query(adminUrl, sql).then(() => 'ok', (e: Error & { code?: string }) => `${e.code}: ${e.message}`);
    const ids = q as unknown as (sql: string) => Promise<{ id: string }[]>;
    const session = async (user: string, byte: string, reauth = true) => {
      const sid = (await q<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
        VALUES (${hex(byte)}, '${user}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`))[0]?.id ?? '';
      if (reauth) await q(`UPDATE identity.admin_session SET last_reauth_at = now() WHERE id = '${sid}'`);
      return sid;
    };
    const [admin, stale, verifier] = [await session(S.adminSubmitter, 'f1'), await session(S.adminSubmitter, 'f2', false), await session(S.adminVerifier, 'f3')];
    const [free, photo, permission] = [await doc('license_evidence', ids), await doc('license_evidence', ids), await doc('rights_document', ids)];
    await asPhoto(q, photo, permission, 'owner_written_permission');
    const erase = (sid: string, id: string, version = 1) => `SELECT media.admin_erase_document('${sid}', '${id}', ${version}, 'Yanlış tesisin belgesi yüklenmiş', ${tail})`;
    assert.match(await fail(erase(verifier, free)), /^42501/, 'doğrulayıcı silemez');
    assert.match(await fail(erase(stale, free)), /^42501.*reauth-required/, 'yeniden doğrulama gerekir');
    assert.match(await fail(erase(admin, free, 7)), /^55000.*version-conflict/);
    assert.match(await fail(erase(admin, photo)), /^P0002/, 'fotoğraf bu yolla silinmez');
    assert.match(await fail(erase(admin, permission)), /^55000.*document_in_use/, 'fotoğrafın dayanağı silinmez');
    assert.match(await fail(`SELECT media.document_in_use('${free}')`), /^42501/);
    assert.equal(await fail(erase(admin, free)), 'ok');
    assert.match(await fail(erase(admin, free, 2)), /^P0002/, 'ikinci kez silinmez');
    await query(adminUrl, `SELECT * FROM identity.admin_support_unmask('${admin}', '${elif}', 'Kullanıcı destek kaydında istedi', 'DSK-9', ${tail})`);
    assert.deepEqual(await q(`SELECT deleted_at IS NOT NULL AS gone, files_removed_at, version, encode(sha256, 'hex') = repeat('ab', 32) AS hash FROM media.media WHERE id = '${free}'`), [{ gone: true, files_removed_at: null, version: 2, hash: true }], 'satır ve özet kalır');
    assert.deepEqual(await q(`SELECT outcome, reason, after ->> 'kind' AS kind, after ->> 'sizeBytes' AS size FROM platform.audit_log WHERE action = 'media.evidence.erase' AND object_id = '${free}'`),
      [{ outcome: 'success', reason: 'Yanlış tesisin belgesi yüklenmiş', kind: 'license_evidence', size: '1200' }]);
    const note = await q<{ title: string; body: string; trip_id: string | null }>(`SELECT title, body, trip_id FROM notifications.notification WHERE recipient_user_id = '${elif}' AND type = 'support_access'`);
    assert.equal(note.length, 1);
    assert.equal(note[0]?.trip_id, null);
    assert.doesNotMatch(`${note[0]?.title} ${note[0]?.body}`, /DSK-9|@/, 'talep numarası ve adres bildirimde yok');
    await q(`DELETE FROM notifications.notification WHERE type = 'support_access'`);
    await q(`DELETE FROM media.media WHERE id = '${photo}'`);
    await q(`DELETE FROM media.media WHERE id IN ('${free}', '${permission}')`);
    await q(`UPDATE identity.admin_session SET revoked_at = now(), revoke_reason = 'logout' WHERE id IN ('${admin}', '${stale}', '${verifier}')`);
  }

  // 4. Saklama adımları: yalnız süresi dolan satır; tür, tesis, tarih ve sonuç kalır.
  await inRollback(async ({ q, fail }) => {
    const step = async (name: string) => (await q<{ n: number }>(`SELECT platform.retention_step('${name}', 5000) AS n`))[0]?.n;
    await step('report_personal'); await step('consent_record'); await step('evidence_file');
    const aged = async (table: string, sql: string) => {
      await q(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
      const r = await q<{ id: string }>(sql);
      await q(`ALTER TABLE ${table} ENABLE TRIGGER USER`);
      return r[0]?.id ?? '';
    };
    const report = (resolved: string | null, received: string, official = false) =>
      aged('catalog.report', `INSERT INTO catalog.report (id, place_id, source, reason, priority, description, reporter_user_id, reporter_rate_key, received_at, sla_due_at, official_ref, status, resolved_at, resolved_by_admin_id, resolution, resolution_note)
        VALUES (uuidv7(), '${S.placeCamp}', ${official ? "'official_notice', 'official', 'p0'" : "'user', 'price', 'p2'"}, 'Metin', ${official ? 'NULL, NULL' : `'${elif}', ${hex('cc')}`}, now() - interval '${received}',
          ${official ? "now(), 'E-1'" : 'NULL, NULL'}, ${resolved === null ? "'open', NULL, NULL, NULL, NULL" : `'rejected', now() - interval '${resolved}', '${S.adminSubmitter}', 'no_action', 'Not'`}) RETURNING id`);
    const [old, recent, open, official] = [await report('13 months', '14 months'), await report('11 months', '12 months'), await report(null, '14 months'), await report('9 years', '9 years', true)];
    assert.equal(await step('report_personal'), 3);
    assert.equal(await step('report_personal'), 0, 'ikinci çalışmada iş kalmaz');
    const rows = await q<Record<string, unknown>>(`SELECT id, description IS NOT NULL AS text, resolution_note IS NOT NULL AS note, reporter_user_id IS NOT NULL AS who, reporter_rate_key IS NOT NULL AS rate, reason FROM catalog.report WHERE id IN ('${old}', '${recent}', '${open}', '${official}')`);
    const of = (id: string) => Object.fromEntries(Object.entries(rows.find((r) => r.id === id) ?? {}).filter(([k]) => k !== 'id'));
    assert.deepEqual(of(old), { text: false, note: false, who: false, rate: false, reason: 'price' });
    assert.deepEqual(of(recent), { text: true, note: true, who: true, rate: false, reason: 'price' });
    assert.deepEqual(of(open), { text: true, note: false, who: true, rate: false, reason: 'price' }, 'açık bildirimin metni durur');
    assert.deepEqual(of(official), { text: true, note: true, who: false, rate: false, reason: 'official' }, 'resmî yazı 10 yıl');

    const consent = (subject: string, type: string, action: string, age: string, purpose = 'marketing_email') =>
      aged('identity.consent_record', `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status, created_at, decided_at, decision_seq)
        VALUES ('${type}', '${subject}', '${purpose}', '${action}', 'pazarlama', 'v1', 'web', ${purpose === 'marketing_email' ? "'not_applicable'" : 'NULL'}, now() - interval '${age}', now() - interval '${age}', (SELECT max(decision_seq) + 1 FROM identity.consent_record)) RETURNING id`);
    const gone = randomUUID();
    const wait = randomUUID();
    const first = await consent(elif, 'user', 'granted', '6 years');
    const second = await consent(elif, 'user', 'withdrawn', '4 years');
    const orphan = await consent(gone, 'user', 'granted', '4 years');
    const young = await consent(gone, 'user', 'withdrawn', '2 years');
    const waitlisted = await consent(wait, 'waitlist', 'granted', '4 years');
    assert.match(await fail(`DELETE FROM identity.consent_record WHERE id = '${first}'`), /^42501/, 'kayıt elle silinmez');
    assert.equal(await step('consent_record'), 2);
    const left = (await q<{ id: string }>(`SELECT id FROM identity.consent_record WHERE id IN ('${first}', '${second}', '${orphan}', '${young}', '${waitlisted}')`)).map((r) => r.id).sort();
    assert.deepEqual(left, [second, young, waitlisted].sort(), 'kayıtlı kişinin son kararı ve üç yılı dolmayan kayıt durur');
    assert.match(await fail(`DELETE FROM identity.consent_record WHERE id = '${second}'`), /^42501/, 'adımdan sonra silme yeniden kapalı');

    const ids = q as unknown as (sql: string) => Promise<{ id: string }[]>;
    const [unused, fresh, used, holder] = [await doc('license_evidence', ids, '25 months'), await doc('license_evidence', ids, '23 months'), await doc('rights_document', ids, '25 months'), await doc('license_evidence', ids, '25 months')];
    await asPhoto(q, holder, used, 'licensed');
    assert.equal(await step('evidence_file'), 1);
    assert.deepEqual((await q<{ id: string }>(`SELECT id FROM media.media WHERE deleted_at IS NOT NULL AND id IN ('${unused}', '${fresh}', '${used}', '${holder}')`)).map((r) => r.id), [unused]);
    assert.match(await fail(`SELECT platform.retention_step('evidence_file', 0)`), /^22023/);

    const entry = (mail: string, age: string) => aged('identity.waitlist_entry', `INSERT INTO identity.waitlist_entry (email_normalized, source, created_at) VALUES ('${mail}', 'web', now() - interval '${age}') RETURNING id`);
    const [stale, waiting] = [await entry('eski.bekleyen@example.test', '25 months'), await entry('yeni.bekleyen@example.test', '23 months')];
    await step('waitlist_stale');
    assert.deepEqual((await q<{ id: string }>(`SELECT id FROM identity.waitlist_entry WHERE id IN ('${stale}', '${waiting}')`)).map((r) => r.id), [waiting]);

    // Arşivlenen tesisin iletişim kanalı 12 ay sonra, silme talebi ve silme işi kaydı 3 yıl sonra gider; yayındaki tesise dokunulmaz.
    await q('ALTER TABLE catalog.place DISABLE TRIGGER USER');
    const shut = async (age: string) => {
      const [p] = await q<{ id: string }>(`UPDATE catalog.place SET status = 'archived', archived_at = now() - interval '${age}' WHERE id = (SELECT c.place_id FROM catalog.contact_channel c JOIN catalog.place x ON x.id = c.place_id WHERE x.status <> 'archived' LIMIT 1) RETURNING id`);
      return p?.id ?? '';
    };
    const [shutOld, shutNew] = [await shut('13 months'), await shut('11 months')];
    await q('SET CONSTRAINTS ALL IMMEDIATE');
    await q('ALTER TABLE catalog.place ENABLE TRIGGER USER');
    const channels = async (id: string) => (await q<{ n: number }>(`SELECT count(*)::int AS n FROM catalog.contact_channel WHERE place_id = '${id}'`))[0]?.n ?? -1;
    const before = await channels(shutNew);
    assert.ok((await channels(shutOld)) > 0 && before > 0);
    await step('place_contact');
    assert.deepEqual([await channels(shutOld), await channels(shutNew)], [0, before]);
    const request = (age: string, state: string) => aged('identity.deletion_request', `INSERT INTO identity.deletion_request (subject_type, subject_id, status, requested_at, effective_at, purged_at) VALUES ('user', uuidv7(), '${state}', now() - interval '${age}', now() - interval '${age}', ${state === 'purged' ? `now() - interval '${age}'` : 'NULL'}) RETURNING id`);
    const asked = [await request('37 months', 'purged'), await request('35 months', 'purged'), await request('37 months', 'scheduled')];
    await step('deletion_record');
    assert.deepEqual((await q<{ id: string }>(`SELECT id FROM identity.deletion_request WHERE id IN ('${asked.join(`', '`)}') ORDER BY id`)).map((r) => r.id), asked.slice(1).sort());
    await q(`INSERT INTO platform.retention_run (id, step, started_at, finished_at, affected, result) VALUES (uuidv7(), 'eski_kayit', now() - interval '37 months', now() - interval '37 months', 0, 'ok'), (uuidv7(), 'yeni_kayit', now() - interval '35 months', now() - interval '35 months', 0, 'ok')`);
    await step('retention_record');
    assert.deepEqual((await q<{ step: string }>(`SELECT step FROM platform.retention_run WHERE step IN ('eski_kayit', 'yeni_kayit')`)).map((r) => r.step), ['yeni_kayit']);
  }, migratorUrl);

  // 5. Eski planlar: bitişten 23 ay sonra 30 günlük haber; arada kullanılan plan silinmez.
  await inRollback(async ({ q }) => {
    await q('SET CONSTRAINTS ALL IMMEDIATE');
    const trip = async (status: string, stamp: string, age: string) => {
      await q('ALTER TABLE trips.trip DISABLE TRIGGER USER');
      const id = (await q<{ id: string }>(`INSERT INTO trips.trip (id, title, status, created_by_user_id, created_at, updated_at${stamp === '' ? '' : `, ${stamp}`})
        VALUES (uuidv7(), 'Eski plan', '${status}', '${elif}', now() - interval '30 months', now() - interval '${age}'${stamp === '' ? '' : `, now() - interval '${age}'`}) RETURNING id`))[0]?.id ?? '';
      await q('ALTER TABLE trips.trip ENABLE TRIGGER USER');
      await q(`INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES (uuidv7(), '${id}', '${elif}', 'Elif', 'organizer', 'going')`);
      await q('ALTER TABLE trips.trip_member DISABLE TRIGGER USER');
      await q(`UPDATE trips.trip_member SET updated_at = now() - interval '${age}', joined_at = now() - interval '${age}', rsvp_updated_at = NULL WHERE trip_id = '${id}'`);
      await q('ALTER TABLE trips.trip_member ENABLE TRIGGER USER');
      await q('ALTER TABLE trips.trip DISABLE TRIGGER USER');
      await q(`UPDATE trips.trip SET updated_at = now() - interval '${age}' WHERE id = '${id}'`);
      await q('ALTER TABLE trips.trip ENABLE TRIGGER USER');
      return id;
    };
    const [ended, recent, idle, used] = [await trip('cancelled', 'cancelled_at', '24 months'), await trip('cancelled', 'cancelled_at', '22 months'), await trip('planning', '', '24 months'), await trip('planning', '', '24 months')];
    const mine = `('${ended}', '${recent}', '${idle}', '${used}')`;
    const schedule = async () => (await q<{ trip_id: string; in_days: number }>(`SELECT trip_id, purge_on - (now() AT TIME ZONE 'Europe/Istanbul')::date AS in_days FROM trips.schedule_idle_purges(1000)`)).filter((r) => mine.includes(r.trip_id));
    const first = await schedule();
    assert.deepEqual(first.map((r) => r.trip_id).sort(), [ended, idle, used].sort());
    assert.ok(first.every((r) => r.in_days === 30));
    assert.deepEqual(await schedule(), [], 'bir kez haber verilir');
    const exists = async () => (await q<{ id: string }>(`SELECT id FROM trips.trip WHERE id IN ${mine}`)).map((r) => r.id).sort();
    await q('SELECT trips.purge_due_trips(100)');
    assert.equal((await exists()).length, 4, 'gününden önce silinmez');
    // 30 gün geçmiş gibi: haber ve silme zamanı geriye alınır. `used` planında o günden sonra bir şey değişti.
    await q('ALTER TABLE trips.trip DISABLE TRIGGER USER');
    await q(`UPDATE trips.trip SET purge_after = now() - interval '1 hour', updated_at = now() - interval '31 days' WHERE purge_after IS NOT NULL AND id IN ${mine}`);
    await q('ALTER TABLE trips.trip ENABLE TRIGGER USER');
    await q(`UPDATE trips.scheduled_notice SET created_at = now() - interval '31 days' WHERE kind = 'purge' AND trip_id IN ${mine}`);
    // Aynı yanıtı yeniden veren üye ("hâlâ geliyorum") de planı kullanıyor sayılır.
    await q(`UPDATE trips.trip_member SET rsvp_updated_at = now() WHERE trip_id = '${used}'`);
    await q('SELECT trips.purge_due_trips(100)');
    assert.deepEqual(await exists(), [recent, used].sort(), 'kullanılan plan silinmez');
    assert.deepEqual(await schedule(), []);
    assert.deepEqual(await q(`SELECT purge_after, (SELECT count(*)::int FROM trips.scheduled_notice s WHERE s.trip_id = t.id) AS n FROM trips.trip t WHERE id = '${used}'`), [{ purge_after: null, n: 0 }], 'zamanı geri alınır');
  }, migratorUrl);
  await inRollback(async ({ q, fail }) => {
    assert.match(await fail(`SELECT trips.idle_since('${elif}')`), /^42501/);
    assert.match(await fail(`SELECT platform.retention_step_0083('otp_challenge', 5)`), /^42501/);
    assert.ok(Array.isArray(await q('SELECT * FROM trips.schedule_idle_purges(1)')));
  }, workerUrl);

  // 6. Geri alma: ayar, geçmişi, bildirim türü ve fonksiyonlar gider; yeniden uygulanınca gelir.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 93).length);
  assert.deepEqual(await setting(), []);
  assert.deepEqual(await query(migratorUrl, `SELECT array_length(platform.retention_steps(), 1) AS n, to_regprocedure('trips.schedule_idle_purges(integer)')::text AS a, to_regprocedure('media.document_in_use(uuid)')::text AS b, to_regprocedure('platform.retention_step_0083(text,integer)')::text AS c`),
    [{ n: 31, a: null, b: null, c: null }]);
  await migrator.up();
  assert.equal((await setting()).length, 1);
  await query(migratorUrl, `UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id IN ('${S.adminSubmitter}', '${S.adminVerifier}')`);
  await clearOperationRows();
  await seed();
});

test('Firma paneli (0095; G-107, Karar 41; AZ-01, AZ-02, AZ-04, AZ-05, AUT-05, BUS-02, DAT-02, LOG-01): başvuru yalnız sahibinin; onay iki bağımsız kanıt ve bir kişi ister; sahipli tesiste 7 gün; itiraza başkası bakar; süre dolunca belge gider', async () => {
  const place = S.placeCamp;
  const hex = (byte: string) => `decode(repeat('${byte}', 32), 'hex')`;
  const tail = `'db-test', '127.0.0.1'`;
  await inRollback(async ({ q, fail }) => {
    const one = async <T extends pg.QueryResultRow>(sql: string) => (await q<T>(sql))[0] as T;
    const user = async (mail: string) => (await one<{ id: string }>(`INSERT INTO identity.app_user (email_normalized, email_verified_at, signup_via) VALUES ('${mail}', now(), 'open') RETURNING id`)).id;
    const as = (id: string) => q(`SELECT set_config('app.actor_kind', 'user', true), set_config('app.user_id', '${id}', true)`);
    const [ayse, mert, can] = [await user('ayse@isletme.example.test'), await user('mert@isletme.example.test'), await user('info@kamp-0095.example.test')];
    const start = (id: string, target: string | null = place, licence = 'NULL, NULL') =>
      `SELECT catalog.business_start_claim('${id}', ${target === null ? 'NULL' : `'${target}'`}, ${target === null ? `'{"name": "Yeni Kamp", "category": "accommodation"}'` : 'NULL'}, 'Orman Turizm', 'Ayşe Deneme', 'owner', '+905550000001', ${licence}, NULL)`;
    const claim = async (who: string, target: string | null = place) => {
      const id = randomUUID();
      await as(who);
      await q(start(id, target));
      return id;
    };
    const attach = async (id: string, state: 'clean' | 'pending' = 'clean') => {
      const m = randomUUID();
      await q(`SELECT catalog.business_add_document('${id}', '${m}', 'license', 'image/jpeg', 'jpg', 1200, 'ab/${m.replaceAll('-', '')}')`);
      assert.equal((await one<{ ok: boolean }>(`SELECT media.finish_user_upload('${m}', 900, ${hex('cd')}) AS ok`)).ok, true);
      if (state === 'clean') {
        await q(`UPDATE media.media SET state = 'clean', final_key = 'cd/${m.replaceAll('-', '')}.jpg', final_prefix = 'private', sniffed_mime = 'image/jpeg', exif_stripped = true WHERE id = '${m}'`);
      }
      return m;
    };
    const version = async (id: string) => (await one<{ version: number }>(`SELECT version FROM catalog.business_claim WHERE id = '${id}'`)).version;
    const submit = async (id: string) => `SELECT catalog.business_submit_claim('${id}', ${await version(id)}) AS notify`;

    // 1. Başvuru yalnız sahibinindir; başkasının başvurusu ile olmayan başvuru aynı yanıtı verir.
    const first = await claim(ayse);
    assert.match(await fail(start(randomUUID())), /^55000.*claim_open/, 'aynı tesise ikinci açık başvuru yok');
    assert.match(await fail(start(randomUUID(), randomUUID())), /^P0002/);
    assert.match(await fail(await submit(first)), /^22023.*document_missing/);
    const pending = await attach(first, 'pending');
    assert.match(await fail(await submit(first)), /^22023.*document_pending/);
    await as(mert);
    for (const sql of [await submit(first), `SELECT catalog.business_withdraw_claim('${first}', 1)`, `SELECT catalog.business_remove_document('${first}', '${pending}')`,
      `SELECT catalog.business_add_document('${first}', '${randomUUID()}', 'license', 'image/jpeg', 'jpg', 10, 'ab/yabanci-dosya')`]) {
      assert.equal(await fail(sql), await fail(sql.replaceAll(first, randomUUID())), 'başkasının başvurusu yokmuş gibi görünür');
      assert.match(await fail(sql), /^P0002/);
    }
    assert.deepEqual(await q(`SELECT * FROM catalog.my_business_claims('${first}')`), []);
    assert.equal((await one<{ ok: boolean }>(`SELECT media.finish_user_upload('${pending}', 1, ${hex('00')}) AS ok`)).ok, false);
    await as(ayse);
    await q(`SELECT catalog.business_remove_document('${first}', '${pending}')`);
    assert.equal((await one<{ gone: boolean }>(`SELECT deleted_at IS NOT NULL AS gone FROM media.media WHERE id = '${pending}'`)).gone, true);
    const document = await attach(first);
    assert.equal((await one<{ notify: boolean }>(await submit(first))).notify, false, 'sahipsiz tesiste haber verilecek kimse yok');
    assert.match(await fail(`SELECT catalog.business_add_document('${first}', '${randomUUID()}', 'license', 'image/jpeg', 'jpg', 10, 'ab/gonderilmis-basvuru')`), /^55000.*claim_submitted/);
    for (let i = 0; i < 4; i += 1) await claim(ayse, null);
    assert.match(await fail(start(randomUUID(), null)), /^22023.*claim_limit/, 'aynı anda en çok beş açık başvuru');

    // 2. Karar: yalnız doğrulayıcı, taze doğrulama, iki bağımsız kanıt; söz yetmez, sistemin gördüğü sayılır.
    const session = async (admin: string, byte: string, roles: string[], reauth = true) => {
      await q(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE revoked_at IS NULL AND admin_user_id = '${admin}'`);
      for (const role of roles) await q(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ('${admin}', '${role}', 'bootstrap')`);
      const id = (await one<{ id: string }>(`INSERT INTO identity.admin_session (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
        VALUES (${hex(byte)}, '${admin}', '{pwd,otp}', NULL, now(), now() + interval '30 minutes', now() + interval '8 hours') RETURNING id`)).id;
      if (reauth) await q(`UPDATE identity.admin_session SET last_reauth_at = now() WHERE id = '${id}'`);
      return id;
    };
    const verifier = await session(S.adminVerifier, 'd1', ['ops_verifier', 'admin']);
    const decide = async (sid: string, id: string, action: string, proofs: string[] | null = null, code: string | null = null, message: string | null = null, to: string | null = null) =>
      `SELECT catalog.admin_decide_business_claim('${sid}', '${id}', ${await version(id)}, '${action}', ${proofs === null ? 'NULL' : `ARRAY['${proofs.join("', '")}']`}, ${code === null ? 'NULL' : `'${code}'`},
        ${message === null ? 'NULL' : `'${message}'`}, 'Kanıtlar incelendi', ${to === null ? 'NULL' : `'${to}'`}, ${tail}) AS r`;
    for (const proofs of [null, ['document_reviewed'], ['phone_call', 'email_domain'], ['document_reviewed', 'license_match'], ['document_reviewed', 'phone_call'], ['document_reviewed', 'email_domain']]) {
      assert.match(await fail(await decide(verifier, first, 'approve', proofs)), /^22023.*precondition:proofs/, String(proofs));
    }
    const check = async (id: string, result: string) => `SELECT catalog.admin_check_claim_phone('${verifier}', '${id}', ${await version(id)}, '${result}', 'official_list', 'Listedeki numara arandı', ${tail})`;
    await q(await check(first, 'denied'));
    assert.match(await fail(await decide(verifier, first, 'approve', ['document_reviewed', 'phone_call'])), /^22023.*precondition:proofs/, 'teyit etmeyen arama kanıt değil');
    await q(await check(first, 'confirmed'));
    const stale = await session(S.adminSubmitter, 'd2', ['ops_verifier'], false);
    assert.match(await fail(await decide(stale, first, 'approve', ['document_reviewed', 'phone_call'])), /^42501.*reauth-required/);
    const editor = await session(S.adminSubmitter, 'd3', ['ops_editor']);
    assert.match(await fail(await decide(editor, first, 'approve', ['document_reviewed', 'phone_call'])), /^42501/);
    assert.match(await fail(`SELECT catalog.admin_business_claim('${editor}', '${first}')`), /^42501/, 'başvuru bilgisini yalnız doğrulayıcı ve yönetici görür');
    const seen = (await one<{ v: { applicantEmail: string; canDecide: boolean; documents: unknown[] } }>(`SELECT catalog.admin_business_claim('${verifier}', '${first}') AS v`)).v;
    assert.deepEqual([seen.applicantEmail, seen.canDecide, seen.documents.length], ['a***@i***.test', true, 1]);

    // 3. Ret ve tek itiraz: ilk kararı veren itiraza bakamaz.
    assert.match(await fail(await decide(verifier, first, 'reject')), /^22023.*reason_required/);
    await q(await decide(verifier, first, 'reject', null, 'document_unreadable', 'Belge okunmuyor.'));
    await as(ayse);
    await q(`SELECT catalog.business_appeal_claim('${first}', ${await version(first)}, 'Belgeyi yeniden çektim, okunuyor.')`);
    assert.match(await fail(await decide(verifier, first, 'approve', ['document_reviewed', 'phone_call'])), /^42501.*four-eyes/);
    const second = await session(S.adminSubmitter, 'd4', ['ops_verifier']);
    await q(await decide(second, first, 'approve', ['document_reviewed', 'phone_call']));
    assert.equal((await one<{ role: string }>(`SELECT catalog.place_role('${place}') AS role`)).role, 'owner');
    assert.equal((await one<{ v: { restrictedUntil: string | null } }>(`SELECT catalog.my_business_places('${place}') AS v`)).v.restrictedUntil !== null, true, 'yeni sahip 7 gün kısıtlı');
    await as(mert);
    assert.deepEqual(await q(`SELECT catalog.place_role('${place}') AS role`), [{ role: null }]);
    assert.deepEqual(await q(`SELECT * FROM catalog.my_business_places('${place}')`), [], 'üye olmayan tesisi buradan göremez');
    assert.match(await fail(`INSERT INTO catalog.place_member (place_id, user_id, role) VALUES ('${place}', '${mert}', 'owner')`), /place_member_owner_uq/, 'tesiste tek sahip');

    // 4. Sahipli tesiste itiraz: sahibine haber, 7 gün; e-posta alan adı kanıtı tesisin sitesinden hesaplanır; devirde eski ekip çıkar.
    await q(`INSERT INTO catalog.place_member (place_id, user_id, role) VALUES ('${place}', '${mert}', 'editor')`);
    await q(`INSERT INTO catalog.contact_channel (place_id, type, value) VALUES ('${place}', 'website', 'https://www.kamp-0095.example.test/iletisim')`);
    const dispute = await claim(can);
    await attach(dispute);
    assert.equal((await one<{ notify: boolean }>(await submit(dispute))).notify, true);
    assert.match(await fail(await decide(second, dispute, 'approve', ['document_reviewed', 'email_domain'])), /^22023.*owner_wait/);
    await q(`UPDATE catalog.business_claim SET owner_notified_at = now() - interval '8 days' WHERE id = '${dispute}'`);
    const out = (await one<{ r: { replacedUserId: string } }>(await decide(second, dispute, 'approve', ['document_reviewed', 'email_domain']))).r;
    assert.equal(out.replacedUserId, ayse);
    assert.deepEqual(await q(`SELECT user_id, role, revoke_reason FROM catalog.place_member WHERE place_id = '${place}' ORDER BY revoked_at IS NULL, role DESC`),
      [{ user_id: ayse, role: 'owner', revoke_reason: 'replaced' }, { user_id: mert, role: 'editor', revoke_reason: 'replaced' }, { user_id: can, role: 'owner', revoke_reason: null }]);

    // 5. Listede olmayan tesis: onay bir tesis ister; bağlanan tesiste kanıtlar yeniden hesaplanır.
    await as(mert);
    const fresh = await claim(mert, null);
    await attach(fresh);
    await q(await submit(fresh));
    await q(await check(fresh, 'confirmed'));
    assert.match(await fail(await decide(second, fresh, 'approve', ['document_reviewed', 'phone_call'])), /^22023.*place_required/);
    await q(await decide(second, fresh, 'approve', ['document_reviewed', 'phone_call'], null, null, S.placeBungalow));

    // 6. Yönetimin kaldırması: yalnız yönetici ve taze doğrulama; sahip gidince ekip de gider. Her karar denetim kaydında.
    const owner = await one<{ id: string; version: number }>(`SELECT id, version FROM catalog.place_member WHERE place_id = '${place}' AND role = 'owner' AND revoked_at IS NULL`);
    const revoke = (sid: string) => `SELECT catalog.admin_revoke_place_member('${sid}', '${owner.id}', ${owner.version}, 'Hesap ele geçirilmiş', ${tail}) AS r`;
    assert.match(await fail(revoke(second)), /^42501/);
    await q(revoke(verifier));
    assert.deepEqual(await q(`SELECT count(*)::int AS n FROM catalog.place_member WHERE place_id = '${place}' AND revoked_at IS NULL`), [{ n: 0 }]);
    assert.deepEqual((await q<{ action: string }>(`SELECT action FROM platform.audit_log WHERE request_id = 'db-test' AND (action LIKE 'catalog.business_claim.%' OR action LIKE 'catalog.place_member.%') ORDER BY id`)).map((r) => r.action.split('.').pop()),
      ['phone_check', 'phone_check', 'reject', 'approve', 'approve', 'phone_check', 'approve', 'revoke']);

    // 7. Saklama: süren üyeliğin belgesi durur; reddedilen 90 günde, biten üyeliğinki 1 yılda belgesiyle gider.
    const step = async (name: string) => (await one<{ n: number }>(`SELECT platform.retention_step('${name}', 5000) AS n`)).n;
    assert.equal(await step('business_claim'), 0);
    assert.equal((await one<{ used: boolean }>(`SELECT media.document_in_use(d.media_id) AS used FROM catalog.business_claim_document d WHERE d.claim_id = '${fresh}'`)).used, true);
    await q(`UPDATE catalog.business_claim SET decided_at = now() - interval '2 years' WHERE id IN ('${first}', '${fresh}')`);
    await q(`UPDATE catalog.place_member SET revoked_at = now() - interval '13 months' WHERE claim_id = '${first}'`);
    assert.equal(await step('business_claim'), 1, 'süren üyeliğin başvurusu kalır');
    assert.equal((await one<{ gone: boolean }>(`SELECT deleted_at IS NOT NULL AS gone FROM media.media WHERE id = '${document}'`)).gone, true, 'belgenin dosyası da silinmek üzere işaretlenir');
    await q(`UPDATE catalog.place_member SET revoked_at = now() - interval '25 months' WHERE user_id = '${ayse}'`);
    assert.equal(await step('place_member'), 1);
    // Hesap silinince başvuru, üyelik ve belge kalmaz.
    const left = (await one<{ id: string }>(`SELECT d.media_id AS id FROM catalog.business_claim_document d WHERE d.claim_id = '${fresh}'`)).id;
    await q(`DELETE FROM identity.app_user WHERE id = '${mert}'`);
    assert.deepEqual(await q(`SELECT (SELECT count(*)::int FROM catalog.business_claim WHERE id = '${fresh}') AS c, (SELECT count(*)::int FROM catalog.place_member WHERE place_id = '${S.placeBungalow}') AS m,
      (SELECT deleted_at IS NOT NULL AND uploaded_by_user_id IS NULL FROM media.media WHERE id = '${left}') AS gone`), [{ c: 0, m: 0, gone: true }]);
  });

  // 8. Uygulama rolleri tablolara dokunamaz; oturumsuz çağrı reddedilir; iç fonksiyonlar kapalıdır.
  await inRollback(async ({ fail }) => {
    for (const t of ['business_claim', 'business_claim_document', 'place_member']) assert.match(await fail(`SELECT * FROM catalog.${t}`), /^42501/);
    assert.match(await fail(`SELECT * FROM catalog.my_business_claims(NULL)`), /^42501.*user actor required/);
    assert.match(await fail(`SELECT catalog.business_claim_signals('${place}')`), /^42501/);
    assert.match(await fail(`SELECT catalog.lock_own_claim('${place}', 1, ARRAY['draft'])`), /^42501/);
    assert.match(await fail(`SELECT media.document_in_use('${place}')`), /^42501/);
  }, apiUrl);
  await inRollback(async ({ fail }) => {
    for (const t of ['business_claim', 'place_member']) assert.match(await fail(`SELECT * FROM catalog.${t}`), /^42501/);
    assert.match(await fail(`SELECT * FROM catalog.admin_business_claims('${randomUUID()}', NULL, NULL, 10)`), /^42501/);
  }, adminUrl);

  // 9. Geri alma ve yeniden uygulama.
  await migrator.down((await migrator.status()).filter((st) => st.applied && Number(st.version) >= 95).length);
  assert.deepEqual(await query(migratorUrl, `SELECT array_length(platform.retention_steps(), 1) AS n, to_regclass('catalog.place_member')::text AS t, to_regprocedure('identity.data_export_document_v3(uuid)')::text AS f,
    (SELECT count(*)::int FROM platform.feature_flag WHERE key = 'business.enabled') AS flag`), [{ n: 38, t: null, f: null, flag: 0 }]);
  await migrator.up();
});
