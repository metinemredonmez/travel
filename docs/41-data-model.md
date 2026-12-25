# 41 — Veri modeli

Tarih: 11 Aralık 2026 · Hazırlayan: Claude · Faz 3 · Durum: İlk tur onaylandı (11.12.2026)

> Bu doküman [30-prd.md](30-prd.md) Ek A'daki bağlayıcı varlık ve alan sözleşmesini PostgreSQL şemasına çevirir. Mimari bağlam [40-architecture.md](40-architecture.md), AI katmanı [42-ai-architecture.md](42-ai-architecture.md), API sözleşmesi [43-api.md](43-api.md) ve [43-openapi.yaml](43-openapi.yaml) dosyalarındadır. Bu turda web'den okunan kaynaklara **erişim: 11.12.2026**; Faz 0/1 bulguları ilgili dokümana bölüm numarasıyla bağlandı. Güvenlik kontrolleri kullanıcının red-team kataloğundan (`<red-team kopyası>`, erişim: 11.12.2026) alındı; bu aşamada hiçbir kontrol "Geçti" değildir, durumları **Doğrulanacak**.

**Okuma notu**

- **Kod değil, şartname.** Dokümandaki SQL DDL, trigger ve görünüm parçaları açıklama amaçlı **örneklerdir**. Çalıştırılabilir migration dosyası, repo iskeleti ya da paket kurulumu değildir (CLAUDE.md kural 1). Gerçek migration'lar onaydan sonra yazılır.
- **Adlandırma.** Veritabanında `snake_case`, API'de `camelCase` (PRD Ek A.8). Bu dokümanda tablo adları `şema.tablo` biçiminde yazılır (ör. `trips.trip_member`).
- **Tablo tanımlarında "Null" sütunu:** ✗ = `NOT NULL`, ✓ = `NULL` olabilir. "Varsayılan" sütunundaki `v7` ifadesi UUIDv7 üretimini anlatır (§1.4).
- **Parametreler.** Modele bağlı değerler sabit yazılmaz, `:PARAM` biçiminde parametre olarak yazılır. Örnek: gömme (embedding) boyutu `:EMBED_DIM` (§7).
- **Ertelenen faz etiketi.** MVP'de uygulanmayacak tasarımlar **[Ertelenen faz, MVP'de uygulanmaz]** etiketiyle işaretlidir (§11).
- **Kardeş dokümanlar.** [43-api.md](43-api.md) PRD'de anılıyor ama bu turda henüz yok; uç nokta adları PRD Ek A.8'den ve [43-openapi.yaml](43-openapi.yaml)'dan alındı. PRD Ek A.2'nin 11.12.2026 güncellemesi (maliyet görünümleri, transfer geçişleri, onaylı misafir birleştirme, yeni analitik olaylar, paylı bölüşüm tabanı) bu dokümana işlendi.
- **Kontrol durumları.** Kontrol kimlikleri (AZ-02, BUS-02, DAT-04 …) katalogdan alındı. Durum dili: Doğrulanacak / Geçti / Kaldı / Uygulanmaz / Risk kabul edildi / Engellendi.

**Bu turda okunan birincil kaynaklar (erişim: 11.12.2026)**

| Kod | Kaynak | Kullanıldığı yer |
| --- | --- | --- |
| K-01 | [PostgreSQL sürüm politikası](https://www.postgresql.org/support/versioning/) | §1 hedef sürüm |
| K-02 | [PostgreSQL 18 UUID fonksiyonları](https://www.postgresql.org/docs/18/functions-uuid.html), [PostgreSQL 16 UUID fonksiyonları](https://www.postgresql.org/docs/16/functions-uuid.html) | §1.4 UUIDv7 |
| K-03 | [PostgreSQL: Row Security Policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) | §5 |
| K-04 | [PostgreSQL: CREATE TRIGGER](https://www.postgresql.org/docs/current/sql-createtrigger.html) | §4 ertelenmiş kısıt trigger'ları |
| K-05 | [PostgreSQL: CREATE TABLE](https://www.postgresql.org/docs/current/sql-createtable.html) | §1, §4 (DEFERRABLE, CHECK, EXCLUDE, generated column) |
| K-06 | [PostgreSQL: Range Types](https://www.postgresql.org/docs/current/rangetypes.html) | §11 EXCLUDE ile çakışma önleme |
| K-07 | [PostgreSQL: Enumerated Types](https://www.postgresql.org/docs/current/datatype-enum.html) | §1.4 enum kararı |
| K-08 | [PostgreSQL: Table Partitioning](https://www.postgresql.org/docs/current/ddl-partitioning.html) | §14, §15 |
| K-09 | [PostgreSQL: Continuous Archiving and PITR](https://www.postgresql.org/docs/current/continuous-archiving.html) | §17 |
| K-10 | [PostgreSQL: System Administration Functions (`set_config`)](https://www.postgresql.org/docs/current/functions-admin.html) | §5 |
| K-11 | [PostGIS: Data Management (geography)](https://postgis.net/docs/using_postgis_dbmanagement.html) | §6 |
| K-12 | [h3-pg (postgis/h3-pg)](https://github.com/postgis/h3-pg), [h3-pg API](https://github.com/postgis/h3-pg/blob/main/docs/api.md), [eski depo (arşivlendi)](https://github.com/zachasme/h3-pg) | §6 H3 |
| K-13 | [H3 çekirdek kütüphane](https://github.com/uber/h3), [H3 çözünürlük tablosu](https://h3geo.org/docs/core-library/restable/), [H3 hücre indeksi bit düzeni](https://h3geo.org/docs/library/index/cell) | §6 |
| K-14 | [pgvector README](https://github.com/pgvector/pgvector/blob/master/README.md), [pgvector LICENSE](https://github.com/pgvector/pgvector/blob/master/LICENSE) | §7 |
| K-15 | [PgBouncer özellik tablosu](https://www.pgbouncer.org/features.html) | §5, §10 |
| K-16 | [OWASP Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html) | §13 |
| K-17 | [IETF draft-ietf-httpapi-idempotency-key-header-09](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/) | §9 |
| K-18 | [BullMQ: Job IDs](https://docs.bullmq.io/guide/jobs/job-ids) | §12 |
| K-19 | [Kişisel Verilerin Silinmesi, Yok Edilmesi veya Anonim Hale Getirilmesi Hakkında Yönetmelik (RG 28.10.2017)](https://www.resmigazete.gov.tr/eskiler/2017/10/20171028-10.htm) | §15 |
| K-20 | [PostgreSQL: pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html) | §8 |
| K-21 | [PostgreSQL: CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html) | §8, §18 |
| K-22 | [PostgreSQL: btree_gist](https://www.postgresql.org/docs/current/btree-gist.html) | §3.9, §11 |
| K-23 | [PostgreSQL: Index Uniqueness Checks](https://www.postgresql.org/docs/current/index-unique-checks.html), [PostgreSQL: INSERT](https://www.postgresql.org/docs/current/sql-insert.html) | §9 |
| K-24 | [PostgreSQL: SELECT, The Locking Clause](https://www.postgresql.org/docs/current/sql-select.html) | §10, §12 |
| K-25 | [PostgreSQL: Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html) | §10 |
| K-26 | [PostgreSQL: Constraints (Foreign Keys)](https://www.postgresql.org/docs/current/ddl-constraints.html) | §3, §8 |
| K-27 | [PostgreSQL: CREATE FUNCTION (Writing SECURITY DEFINER Functions Safely)](https://www.postgresql.org/docs/current/sql-createfunction.html) | §5, §16 |
| K-28 | [PostgreSQL: Schemas (public şeması ve güvenli kullanım deseni)](https://www.postgresql.org/docs/current/ddl-schemas.html) | §16 |
| K-29 | [PostgreSQL: ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html) | §18 |

---

## 1. Yönetici özeti ve modelleme ilkeleri

### Doğrulanmış

- **PostgreSQL sürümleri.** Desteklenen ana sürümler 15–19. PostgreSQL 19, 19.11.2026'da çıktı; 18'in güncel ara sürümü 18.7, desteği 14.11.2030'a kadar; 16'nın desteği 09.11.2028'e kadar (K-01).
- **UUIDv7.** PostgreSQL 18'de yerleşik `uuidv7()` ve `uuidv4()` var. `uuidv7()` milisaniye hassasiyetli Unix zamanı, milisaniye altı zaman ve rastgele bitlerden oluşur (K-02). PostgreSQL 16'da yerleşik üretici yalnız `gen_random_uuid()` (sürüm 4); `uuidv7` yok (K-02).
- **Enum sınırı.** Bir enum tipine değer eklenebilir ve değer yeniden adlandırılabilir. Ama mevcut değerler silinemez ve sıraları değiştirilemez; bunun için tip silinip yeniden yaratılmalı (K-07).
- **CHECK sınırı.** CHECK ifadeleri alt sorgu içeremez ve yalnız mevcut satırın sütunlarına başvurabilir. `NOT NULL` ve `CHECK` ertelenemez; yalnız `UNIQUE`, `PRIMARY KEY`, `EXCLUDE` ve `REFERENCES` `DEFERRABLE` alır (K-05).
- **Generated column.** Üretilen sütunlarda kullanılan bütün fonksiyon ve operatörler `IMMUTABLE` olmalı; başka tabloya başvuru yasak (K-05).
- **PRD bağlayıcı kuralları.**
  - Para tam sayı kuruş (64 bit), yalnız `TRY`; zaman UTC `timestamptz`, grup planı tarihleri `date`; kimlik UUIDv7; token en az 128 bit ve SHA-256 hash'i saklanır ([30-prd.md](30-prd.md) Ek A.7).
  - Modüller ve sahip oldukları varlıklar PRD Ek A.1'de. Kural "yayımlanmış konaklama doğrulanmış belge taşır" veritabanında da zorlanır (İL-01, AZ-02).
- **Hukuki çerçeve.** Platform para tutmaz ve aktarmaz ([12-legal.md](12-legal.md) §7). Belge numarası doğrulanmadan konaklama tanıtılamaz ([12-legal.md](12-legal.md) §4). Konum yaklaşık işlenir ve LLM'e kişisel veri gitmez ([12-legal.md](12-legal.md) §8).

### Varsayım

- Kapalı beta veri hacmi küçük: birkaç yüz yayımlanmış tesis, binlerle ölçülen kullanıcı, on binlerle ölçülen oy ve harcama satırı (PRD NFR-02 ve §4 Varsayım). İndeks ve bölümleme kararları bu ölçeğe göre; 10 kat büyümede yeniden tasarım gerekmemeli.
- Tek bir PostgreSQL kümesi (birincil + en az bir eşzamansız replika) yeterli. Okuma replikası analitik ve yedek doğrulaması için kullanılır.
- Barındırma sağlayıcısı henüz seçilmedi ([40-architecture.md](40-architecture.md)). Bu yüzden eklenti (PostGIS, pgvector, h3-pg, btree_gist, pg_trgm) ve KMS erişilebilirliği sağlayıcıya göre doğrulanmalı.

### Öneri

#### 1.1 Kararlar özeti

| Kod | Karar | Gerekçe | Bölüm |
| --- | --- | --- | --- |
| VM-01 | Her modül ayrı bir PostgreSQL **şeması**: `identity`, `catalog`, `geo`, `weather`, `radar`, `trips`, `ledger`, `outbound`, `assistant`, `notifications`, `media`, `platform`. Ek olarak salt okunur `analytics` şeması (yalnız görünüm). `backoffice` modülünün tablosu yok (PRD Ek A.1). | Modül sınırı veritabanında görünür olur; yetki şema bazında verilir (DAT-04). | §1.2 |
| VM-02 | Modüller arası yabancı anahtar **varsayılan olarak yok**; izinli liste (allowlist) dışında FK kurulmaz. İzinli FK'ler yalnız aşağı akıştan yukarı akışa ve yalnız `ON DELETE RESTRICT`. Modül sınırında `CASCADE` yok. | Bütünlük kritik yerlerde (ledger → trips) veri katmanında korunur; modül bağımlılık grafiği döngüsüz kalır. | §1.5 |
| VM-03 | Durum ve tür alanları **`text` + adlandırılmış `CHECK`**; Postgres `enum` kullanılmaz. Yönetilen sözlükler (etiket, alt tür) referans tablosu + FK. | Enum değeri silinemez ve sıralanamaz (K-07); CHECK, genişlet-daralt deseniyle `NOT VALID` + `VALIDATE` ile değişir. | §1.4 |
| VM-04 | Birincil anahtarlar **UUIDv7**. Hedef PostgreSQL 18; varsayılan `uuidv7()`. PostgreSQL 16/17 seçilirse UUIDv7 uygulamada üretilir. | PRD Ek A.7; zaman sıralı anahtar B-tree yerelliği sağlar. | §1.4 |
| VM-05 | Para `bigint` kuruş + `CHECK`; para birimi `char(3)` + `CHECK (currency = 'TRY')`. Kayan nokta yok. | PRD Ek A.7. | §1.4 |
| VM-06 | İyimser kilit için her değişebilir kök varlıkta `version integer`. Güncelleme `WHERE id = $1 AND version = $2`; 0 satır → `409`. | PRD Ek A.8, BUS-02. | §10 |
| VM-07 | Trip ve ledger tablolarında **RLS açık** (yalnız `app_api` rolü için); bağlam işlem başına `set_config(..., true)` ile kurulur. | AZ-02 ikinci bariyer; misafir oturumu güvenilmeyen aktör. | §5 |
| VM-08 | "Yayımlanmış konaklama = geçerli belge" kuralı **üç katmanda**: ertelenmiş kısıt trigger'ı, `app_api`'nin yalnız okuyabildiği yayın görünümü ve saatlik süre süpürme işi. | Zamanla geçerliliğini yitiren kural tek başına trigger'la zorlanamaz. | §4 |
| VM-09 | H3 çözünürlük 8 hücresi `bigint` olarak saklanır ve uygulamada hesaplanır. h3-pg eklentisi opsiyonel. PRD Ek A.9'daki "H3 mi, 1 km kare ızgara mı?" sorusu H3 lehine kapatılır. | Eklenti sağlayıcıda olmayabilir; bit düzeni `bigint`e sığar (K-13). | §6 |
| VM-10 | **MVP'de gömme yok, pgvector kurulmaz** ([42-ai-architecture.md](42-ai-architecture.md) §11). §7 ertelenen faz tasarımıdır: açılırsa önce tam mesafe (ANN indeksi yok), eşik aşılınca HNSW. | His eşleştirmesi MVP'de etiket + Jaccard; pgvector varsayılan olarak tam arama yapar (K-14). | §7 |
| VM-11 | Büyüyen ekle-yalnız tablolar aylık **bölümlenir**: `platform.audit_log`, `platform.security_event`, `outbound.outbound_click`, `assistant.ai_call_ledger`. Saklama süresi bölüm düşürülerek uygulanır. | Bölüm düşürmek toplu `DELETE`'ten çok hızlı ve `VACUUM` yükü yaratmaz (K-08). | §14, §15 |
| VM-12 | MVP'de **envanter tutma (inventory hold) yok**. Karşılığı karar anındaki plan ve maliyet anlık görüntüsü. | Rezervasyon ve ödeme MVP dışı ([12-legal.md](12-legal.md) Risk matrisi). | §11 |
| VM-13 | Idempotency kaydı iş etkisiyle **aynı transaction**'da yazılır; eşzamanlı ilk isteği benzersiz indeks bekletir. | Etki ve kayıt birlikte commit olur ya da hiç olmaz (BUS-02). | §9 |
| VM-14 | Olaylar transactional outbox ile; tüketici tarafında `platform.processed_event` ile tekil etki. | En az bir kez teslim + idempotent tüketici (BUS-05). | §12 |
| VM-15 | IBAN zarf şifrelemeyle (kayıt başına veri anahtarı, KMS'teki anahtar şifreleme anahtarıyla sarılı). | KEY-02, KEY-03; PRD LED-04. | §13 |
| VM-16 | Beş veritabanı rolü: `migrator`, `app_api`, `app_admin`, `app_worker`, `readonly_analytics` (+ yedek için `backup_agent`). `app_api` admin tablolarına yazamaz; katalogda yalnız yayın görünümlerini okur. | DAT-04, AZ-05. | §16 |
| VM-17 | Gerçek tesis verisi seed ya da migration'la **girilmez**; yalnız admin panelindeki dört göz akışıyla girer. | Seed doğrulamayı atlar (İL-01). | §18 |
| VM-18 | Maliyet tahmininde yalnız **karar anı** görünümü saklanır ve değişmez; güncel görünüm girdilerden (manuel kalem, aktivite katılımcı sayısı, elle tahsis) istek anında hesaplanır. | PRD Ek A.2 (11.12.2026), GRP-09 AC7. | §3.6 |
| VM-19 | Misafir birleştirme iki aşamalı: öneri (`member_merge_request`) ve birleştirilen kişinin onayı; kaynak oturumlar aynı transaction'da iptal; diğer cihaz kısa ömürlü bağlama koduyla (`device_link_code`) bağlanır. | PRD §6.5 (11.12.2026); SES-04, AZ-04. | §3.6, §10.4 |

#### 1.2 Şema = modül

| Şema | PRD modülü | Sahip olduğu tablolar (özet; ayrıntı §3) |
| --- | --- | --- |
| `identity` | identity | `app_user`, `auth_identity`, `session`, `refresh_token_family`, `refresh_token`, `otp_challenge`, `beta_invite`, `beta_invite_redemption`, `waitlist_entry`, `marketing_unsubscribe_token`, `consent_record`, `iys_case`, `saved_origin`, `admin_user`, `admin_role_assignment`, `admin_role_change_request`, `admin_session`, `admin_local_credential`, `admin_totp`, `admin_password_attempt`, `admin_password_reset`, `admin_registration`, `admin_phone`, `admin_phone_challenge`, `data_export_request`, `deletion_request`, `device_link_code` |
| `catalog` | catalog | `region`, `subtype`, `place`, `license`, `unit`, `experience`, `tag`, `tag_vocabulary_version`, `place_tag`, `unit_tag`, `experience_tag`, `price_observation`, `season`, `contact_channel`, `place_media`, `revision`, `report`, `freshness_task`, `nature_alert`, `nature_alert_district`, `place_question_count`; ertelenen: `place_embedding` (§7) |
| `geo` | geo | `district`, `grid_cell`, `routing_dataset`, `travel_time_cache`, `isochrone_cache` |
| `weather` | weather | `forecast_cache` |
| `radar` | radar | `ranking_version`, `radar_search`, `plan_suggestion`, `plan_share`, `saved_search` |
| `trips` | trips | `trip`, `trip_status_transition`, `trip_member`, `member_constraint`, `trip_invite`, `poll`, `poll_option`, `vote`, `member_merge_request`, `trip_decision`, `cost_estimate`, `cost_manual_item`, `cost_activity_participant`, `cost_allocation_override`, `itinerary_item`, `checklist_item` |
| `ledger` | ledger | `expense`, `expense_payer`, `expense_share`, `expense_revision`, `transfer`, `payout_info`, `ledger_export`, `settlement_link` |
| `outbound` | outbound | `allowed_domain`, `affiliate_partner`, `outbound_link`, `outbound_click`; `provider`, `provider_destination`, `provider_product`, `provider_request`, `provider_call`, `provider_booking` (0077) |
| `assistant` | assistant | `model_price`, `prompt_version`, `ai_call_ledger`, `ai_budget_counter`, `ai_eval_sample` (öneri) |
| `notifications` | notifications | `notification`, `notification_preference`, `email_outbox`, `email_suppression`, `device_token`, `push_delivery`, `sms_outbox` |
| `media` | media | `media` |
| `research` | catalog (yalnız panel ve worker) | `source`, `source_place`, `import_rule`, `import_run`, `candidate` (0076; aday tesisler, §3.2 sonu) |
| `platform` | platform | `idempotency_key`, `audit_log`, `security_event`, `outbox`, `processed_event`, `state_transition_rule`, `feature_flag`, `feature_flag_version`, `setting`, `setting_version`, `retention_run`, `analytics_counter`, `analytics_event` |
| `analytics` | platform (salt okunur) | Yalnız toplu ve takma adlı görünümler; tablo yok (§16) |
| `booking` | — | **[Ertelenen faz, MVP'de uygulanmaz]** (§11) |

- `public` şeması kullanılmaz. `PUBLIC` rolünün `public` şemasındaki `CREATE` yetkisi kaldırılır (§16).
- Eklentiler ayrı bir `ext` şemasına kurulur: `postgis`, `pg_trgm`, `btree_gist`; opsiyonel `h3` ve `h3_postgis`. `vector` (pgvector) MVP'de kurulmaz; 2. fazda eklenir (§7). Eklentiyi `migrator` kurar; uygulama rolleri yalnız `USAGE` alır.

#### 1.3 Ortak sütunlar ve adlandırma

| Sütun | Tip | Kural |
| --- | --- | --- |
| `id` | `uuid` | Birincil anahtar, UUIDv7. Bileşik anahtarlı ilişki tablolarında yok. |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()`. |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()`; uygulama günceller (trigger yok; tek kaynak uygulama). |
| `version` | `integer` | `NOT NULL DEFAULT 1 CHECK (version >= 1)`; her güncellemede +1. |
| `deleted_at` | `timestamptz` | Yalnız yumuşak silinen tablolarda: `ledger.expense`, `trips.itinerary_item`, `trips.checklist_item`, `trips.cost_manual_item`, `trips.trip`. Diğerlerinde durum alanı kullanılır. |
| `*_kurus` | `bigint` | Para. Her zaman bir aralık `CHECK`'i var. |
| `*_admin_id` | `uuid` | `identity.admin_user(id)`'ye FK (izinli liste, §1.5). |
| `*_member_id` | `uuid` | `trips.trip_member(id)`'ye bileşik FK: `(trip_id, *_member_id)`. |

- Kısıt adları sabit bir kalıpla verilir: `<tablo>_<sütun>_ck`, `<tablo>_<sütunlar>_uq`, `<tablo>_<hedef>_fk`, `<tablo>_<kural>_ex`. API katmanı hata kodunu kısıt adından eşler (ör. `expense_amount_ck` → `422`).
- Serbest metin sütunlarının hepsinde uzunluk `CHECK`'i var (`char_length(x) BETWEEN a AND b`). HTML saklanmaz; metin düz metin olarak render edilir (WEB-01).

#### 1.4 Tip kuralları

- **Kimlik (UUIDv7).**
  - Hedef sürüm PostgreSQL 18: `id uuid NOT NULL DEFAULT uuidv7()` (K-02).
  - PostgreSQL 16/17 kalırsa (paylaşılan karar "16+"), UUIDv7 NestJS tarafında üretilir ve `DEFAULT` yazılmaz. İki yol aynı tabloda karıştırılmaz.
  - UUIDv7 oluşturma zamanını içinde taşır; `uuid_extract_timestamp()` bunu okuyabilir (K-02). Davet, paylaşım ve dışa aktarma bağlantıları bu yüzden UUID değil, ayrı 256 bit rastgele token kullanır (PRD Ek A.7).
- **Para.** `bigint` kuruş. Harcama: `CHECK (amount_kurus BETWEEN 1 AND 100000000)` (0,01–1.000.000 TL; PRD LED-01). AI maliyeti mikro birim (`cost_micros bigint`) ve ayrı para birimi sütunu (§3.9).
- **Zaman.** `timestamptz` UTC. Veritabanı ve rol düzeyinde `TimeZone = 'UTC'`. Grup tarihleri `date`; tarih aralıkları `daterange` (`[)` kanonik biçimi; K-06). Gün sınırı gerektiren hesaplar (ör. AI günlük bütçe) uygulamada Europe/Istanbul ile yapılır.
- **Enum yerine CHECK (VM-03).**

  | Seçenek | Artı | Eksi | Karar |
  | --- | --- | --- | --- |
  | Postgres `enum` | Tip güvenliği; 4 bayt; sıralama | Değer silinemez, sıra değişmez (K-07); her değişiklik tip bağımlılığı yaratır; ORM ve migration araçlarında ek yük | Hayır |
  | `text` + `CHECK` | Değişiklik `ALTER TABLE … ADD CONSTRAINT … NOT VALID` + `VALIDATE` ile kesintisiz; TypeScript string birleşimleriyle doğrudan eşleşir | Biraz daha fazla depolama; sözlük tek yerde değil | **Evet** (kapalı, kodla değişen listeler) |
  | Referans tablo + FK | Admin panelinden yönetilebilir; sürümlenebilir | Join gerekir | **Evet** (etiket sözlüğü, tesis alt türleri) |

- **Metin normalizasyonu.** E-posta uygulamada küçük harf + Unicode NFKC ile normalize edilir (PRD ACC-01 AC3, PRS-01). Veritabanı `CHECK (email_normalized IS NFKC NORMALIZED)` ile ikinci kez korur. Türkçe arama için `*_search` sütunları uygulamada katlanır (ı→i, İ→i, ş→s, ğ→g, ç→c, ö→o, ü→u) ve `pg_trgm` ile indekslenir.
- **Konum.** `geography(Point, 4326)`; bölge ve ilçe sınırları `geography(MultiPolygon, 4326)` (§6). Kullanıcı konumu hiçbir tabloda ham koordinat olarak tutulmaz; yalnız H3 hücresi (`bigint`) tutulur (İL-10).

#### 1.5 Modüller arası yabancı anahtar politikası (VM-02)

**Karar:** Modül sınırında FK varsayılan olarak yasak. Aşağıdaki izinli listede olan FK'ler kurulur. Listede olmayan her çapraz referans yalnız UUID olarak tutulur; bütünlüğü uygulama, olaylar (§12) ve bütünlük tarama işi korur.

**Gerekçe:**

| Seçenek | Artı | Eksi |
| --- | --- | --- |
| Her yerde FK | En güçlü bütünlük | Modüller birbirine kilitlenir; çapraz `CASCADE` modül mantığını atlar; silme sırası belirsizleşir; modül ileride ayrılamaz |
| Hiç FK yok | Tam bağımsızlık | AZ-02'nin istediği "çapraz-tenant ilişkiyi veri kısıtlarıyla önle" kuralı ledger → trips sınırında zayıflar |
| **İzinli liste (seçilen)** | Kritik bütünlük veri katmanında; bağımlılık grafiği döngüsüz; silme sırası açık | Liste bakımı gerekir; listeye ekleme mimari karar sayılır |

**Kurallar:**

1. FK yalnız **aşağı akış → yukarı akış** yönünde kurulur. Yukarı akış sırası: `platform` → `identity` → `geo`, `media` → `catalog` → `radar`, `weather` → `trips` → `ledger`. `outbound`, `assistant` ve `notifications` uç tüketicidir.
2. Çapraz FK yalnız `ON DELETE RESTRICT` (ya da varsayılan `NO ACTION`) olur. Silme, yukarı akış modülüne olay gönderilerek aşağı akıştan başlar (§15).
3. Yukarı akış varlığı "sert silinmez, arşivlenir" türündeyse FK serbesttir (ör. `catalog.place` arşivlenir, `identity.admin_user` devre dışı bırakılır).
4. Kısa ömürlü anlık görüntü ve önbellek tablolarından (radar, geo önbelleği, weather) dışarıya FK yok.
5. Ekle-yalnız kayıt tablolarından (`audit_log`, `security_event`, `outbox`, `ai_call_ledger`, `outbound_click`) dışarıya FK yok.

**İzinli liste:**

| Kaynak (aşağı akış) | Hedef (yukarı akış) | Gerekçe |
| --- | --- | --- |
| `ledger.expense`, `ledger.expense_share`, `ledger.transfer`, `ledger.expense_revision`: `(trip_id, *_member_id)` | `trips.trip_member(trip_id, id)` | Bileşik FK, başka planın üyesine harcama yazılmasını veri katmanında engeller (AZ-02, AZ-04) |
| `ledger.expense.trip_id`, `ledger.transfer.trip_id` | `trips.trip(id)` | Aynı |
| `ledger.payout_info.user_id` | `identity.app_user(id)` | IBAN sahibi; silmede önce ledger temizlenir |
| `trips.trip_member.user_id` | `identity.app_user(id)` | Üyelik bütünlüğü; hesap silmede önce anonimleştirme zorunlu olur |
| `trips.poll_option.place_id`, `trips.trip_decision.place_id`, `trips.itinerary_item.place_id`, `trips.itinerary_item.experience_id` | `catalog.place(id)`, `catalog.experience(id)` | Katalog sert silmez |
| `trips.trip.region_hint_id` | `catalog.region(id)` | Aynı |
| `trips.member_constraint.district_id`, `identity.saved_origin.district_id`, `catalog.place.district_id` | `geo.district(id)` | Referans veri |
| `catalog.license.evidence_media_id`, `catalog.place_media.media_id`, `catalog.report.official_evidence_media_id`, `media.media.rights_document_media_id` | `media.media(id)` | Kanıt ve görsel hakkı |
| `outbound.outbound_link.place_id`, `.experience_id`, `.contact_channel_id` | `catalog.*` | Açık yönlendirme yok; hedef katalogda kayıtlı olmalı (EXT-01) |
| Bütün `*_admin_id` sütunları | `identity.admin_user(id)` | Admin kullanıcı silinmez, devre dışı kalır; denetim izi kopmaz |
| `catalog.*`, `trips.*`, `radar.radar_search` durum trigger'ları | `platform.state_transition_rule` (okuma) | Geçiş kuralı tablosu (§4) |

**İzinli olmayan çapraz referanslar (yalnız UUID):** `radar.*.place_id`, `radar.radar_search.user_id/trip_id`, `geo.travel_time_cache.place_id`, `identity.session.guest_member_id/guest_trip_id`, `identity.otp_challenge.trip_member_id`, `notifications.*` (bütün çapraz referanslar), `assistant.ai_call_ledger.actor_ref`, `outbound.outbound_click.user_id/trip_id`, `catalog.report.reporter_user_id/reporter_member_id`, `media.media.place_id`, `platform.*` (bütün çapraz referanslar).

### Açık soru

- **Hedef sürüm:** Paylaşılan karar "PostgreSQL 16+". Bu doküman PostgreSQL 18'i öneriyor (yerleşik `uuidv7()`, destek 2030'a kadar). Seçilecek barındırma sağlayıcısının 18'i ve gerekli eklentileri (PostGIS, pgvector, btree_gist, pg_trgm, opsiyonel h3-pg) sunup sunmadığı doğrulanmadı. 19 yeni çıktığı için (19.11.2026) eklenti uyumluluğu ayrıca doğrulanmalı.
- `backoffice` modülünün iş akışı tabloları (revizyon, bildirim, tazelik görevi) PRD Ek A.1'e uyularak `catalog`'a kondu. Admin iş akışları büyürse ayrı bir `backoffice` şeması açılmalı mı?

---

## 2. ERD

### Doğrulanmış

- Varlıklar ve ilişkiler PRD Ek A.1–A.3'ten türetildi ([30-prd.md](30-prd.md) Ek A). Plan üyeliği kapsamı ve rol matrisi PRD §6.2'de.

### Varsayım

- Mermaid `erDiagram` sözdiziminde varlık adı nokta içeremediği için diyagramlarda şema öneki yazılmadı; her diyagramın başlığı şemayı belirtir. Dizi tipleri `text_array` olarak yazıldı.

### Öneri

#### 2.1 Genel bakış: modüller ve izinli FK yönleri

```mermaid
flowchart LR
  subgraph upstream[Yukarı akış]
    platform[platform]
    identity[identity]
    geo[geo]
    media[media]
  end
  catalog[catalog]
  radar[radar]
  weather[weather]
  trips[trips]
  ledger[ledger]
  outbound[outbound]
  assistant[assistant]
  notifications[notifications]

  catalog -- "district_id" --> geo
  catalog -- "evidence/media" --> media
  catalog -- "*_admin_id" --> identity
  media -- "uploaded_by_admin_id" --> identity
  trips -- "user_id" --> identity
  trips -- "place_id / experience_id / region" --> catalog
  trips -- "district_id" --> geo
  ledger -- "(trip_id, member_id)" --> trips
  ledger -- "payout user_id" --> identity
  outbound -- "place / experience / channel" --> catalog
  radar -. "yalnız UUID (anlık görüntü)" .-> catalog
  weather -. "FK yok" .-> geo
  notifications -. "yalnız UUID" .-> trips
  assistant -. "takma kimlik" .-> identity
  catalog -- "geçiş kuralı" --> platform
  trips -- "geçiş kuralı" --> platform
```

#### 2.2 Genel bakış: çekirdek varlıklar

```mermaid
erDiagram
  app_user ||--o{ trip_member : "üye olur"
  trip ||--|{ trip_member : "içerir"
  trip ||--o{ trip_invite : "davet linki"
  trip ||--o{ poll : "oylama"
  poll ||--|{ poll_option : "seçenek"
  poll_option ||--o{ vote : "oy"
  trip_member ||--o{ vote : "verir"
  trip ||--o{ trip_decision : "karar sürümü"
  trip_decision ||--o| cost_estimate : "karar maliyeti"
  trip ||--o{ expense : "harcama"
  expense ||--|{ expense_share : "pay"
  trip ||--o{ transfer : "hesaplaşma"
  app_user ||--o| payout_info : "IBAN"
  region ||--o{ place : "bölge"
  place ||--o| license : "geçerli belge"
  place ||--o{ unit : "ünite"
  place ||--o{ experience : "deneyim"
  unit ||--o{ price_observation : "fiyat"
  place ||--o{ outbound_link : "dış bağlantı"
  place ||--o{ poll_option : "plan seçeneği"
  media ||--o{ place_media : "görsel"
  place ||--o{ place_media : "görsel"
  radar_search ||--|{ plan_suggestion : "sonuç"
  district ||--o{ place : "ilçe"
```

#### 2.3 identity

```mermaid
erDiagram
  app_user {
    uuid id PK
    text email_normalized UK "silmede NULL"
    text display_name
    text status "active|pending_deletion|suspended"
    uuid ai_actor_ref UK "AI defter takma kimligi"
    text signup_via
    int version
  }
  auth_identity {
    uuid id PK
    uuid user_id FK
    text provider "apple|google"
    text issuer
    text subject "UK(issuer,subject)"
  }
  session {
    uuid id PK
    bytea token_hash UK
    text kind "user|guest"
    uuid user_id FK
    uuid guest_trip_id "FK yok"
    uuid guest_member_id "FK yok"
    timestamptz idle_expires_at
    timestamptz absolute_expires_at
    timestamptz revoked_at
  }
  refresh_token_family {
    uuid id PK
    uuid user_id FK
    timestamptz revoked_at
    text revoke_reason
  }
  refresh_token {
    uuid id PK
    uuid family_id FK
    bytea token_hash UK
    uuid parent_id FK "UK: tekil ardil"
    timestamptz used_at
  }
  otp_challenge {
    uuid id PK
    text email_normalized
    text purpose
    bytea code_hmac
    smallint attempts
    timestamptz expires_at
    timestamptz consumed_at
  }
  beta_invite {
    uuid id PK
    bytea code_hmac UK
    int max_uses
    int use_count
    uuid created_by_admin_id FK
  }
  beta_invite_redemption {
    uuid id PK
    uuid beta_invite_id FK
    uuid user_id FK "UK"
  }
  waitlist_entry {
    uuid id PK
    text email_normalized UK
    text city
  }
  consent_record {
    uuid id PK
    text subject_type
    uuid subject_id
    text purpose
    text action
    text document_version
  }
  saved_origin {
    uuid id PK
    uuid user_id FK
    bigint origin_cell_id "H3 r8"
    uuid district_id FK
  }
  admin_user {
    uuid id PK
    text idp_issuer
    text idp_subject
    text status
  }
  admin_role_assignment {
    uuid id PK
    uuid admin_user_id FK
    text role
    timestamptz revoked_at
  }
  admin_role_change_request {
    uuid id PK
    uuid target_admin_id FK
    uuid requested_by_admin_id FK
    uuid approved_by_admin_id FK
    text status
  }
  admin_session {
    uuid id PK
    bytea token_hash UK
    uuid admin_user_id FK
    timestamptz last_reauth_at
  }
  admin_local_credential {
    uuid admin_user_id PK
    text username UK
    text password_hash
  }
  admin_totp {
    uuid admin_user_id PK
    bytea secret_enc
    bigint last_step
  }
  admin_password_attempt {
    uuid id PK
    uuid admin_user_id FK
    bytea binding_hash
    text status
  }
  admin_password_reset {
    uuid id PK
    uuid admin_user_id FK
    bytea token_hash UK
    text status
    timestamptz expires_at "<= 30 dk"
  }
  admin_registration {
    uuid id PK
    bytea token_hash UK
    text username
    text email "UK bekleyenlerde"
    text password_hash "yalniz bekleyende"
    text status
    uuid admin_user_id FK "tamamlaninca"
    timestamptz expires_at "<= 60 dk"
  }
  admin_phone {
    uuid admin_user_id PK
    text phone_e164 UK "E.164"
    timestamptz verified_at
  }
  admin_phone_challenge {
    uuid id PK
    uuid admin_user_id FK
    bytea challenge_hash UK
    bytea code_hash "HMAC"
    smallint failed_count "<= 5"
    text status
    timestamptz expires_at "<= 5 dk"
  }
  data_export_request {
    uuid id PK
    uuid user_id FK
    text status
  }
  deletion_request {
    uuid id PK
    text subject_type "user|trip"
    uuid subject_id "FK yok: konu silinir"
    text status
    timestamptz effective_at
  }
  device_link_code {
    uuid id PK
    uuid trip_id "FK yok"
    uuid member_id "FK yok"
    bytea code_hmac "UK(trip_id,code_hmac) acik kodlarda"
    uuid created_by_session_id FK
    timestamptz expires_at "<= 10 dk"
    timestamptz consumed_at
  }
  app_user ||--o{ auth_identity : ""
  app_user ||--o{ session : ""
  app_user ||--o{ refresh_token_family : ""
  refresh_token_family ||--|{ refresh_token : ""
  app_user ||--o{ saved_origin : ""
  beta_invite ||--o{ beta_invite_redemption : ""
  app_user ||--o| beta_invite_redemption : ""
  app_user ||--o{ data_export_request : ""
  admin_user ||--o{ admin_role_assignment : ""
  admin_user ||--o{ admin_session : ""
  admin_user ||--o| admin_local_credential : ""
  admin_user ||--o| admin_totp : ""
  admin_user ||--o{ admin_password_attempt : ""
  admin_user ||--o{ admin_password_reset : ""
  admin_user ||--o| admin_registration : "kayitla acildi"
  admin_user ||--o| admin_phone : "telefonla giris"
  admin_user ||--o{ admin_phone_challenge : ""
  admin_role_change_request ||--o| admin_role_assignment : "uygular"
  session ||--o{ device_link_code : "uretir"
```

#### 2.4 catalog

```mermaid
erDiagram
  region {
    uuid id PK
    text slug UK
    geography boundary
  }
  place {
    uuid id PK
    uuid region_id FK
    uuid district_id FK
    text category
    text subtype FK
    text slug UK
    geography location
    text status
    boolean pet_allowed
    int version
  }
  license {
    uuid id PK
    uuid place_id FK "UK: superseded_at IS NULL"
    text license_type
    text license_number
    text verification_status
    uuid submitted_by_admin_id FK
    uuid verified_by_admin_id FK
    uuid evidence_media_id FK
    timestamptz expires_at
  }
  unit {
    uuid id PK
    uuid place_id FK
    text unit_type
    smallint capacity_adults
    smallint count
  }
  experience {
    uuid id PK
    uuid place_id FK
    smallint duration_min
  }
  tag {
    text code PK
    text tag_group
  }
  place_tag {
    uuid place_id PK
    text tag_code PK
    boolean value "yok=bilinmiyor"
  }
  price_observation {
    uuid id PK
    uuid unit_id FK
    uuid experience_id FK
    uuid place_id FK
    bigint amount_kurus
    text basis
    timestamptz observed_at
  }
  season {
    uuid id PK
    uuid root_place_id FK
    date starts_on
    date ends_on
    text state
  }
  contact_channel {
    uuid id PK
    uuid place_id FK
    text type
    text value
  }
  place_media {
    uuid place_id PK
    uuid media_id PK
    boolean is_cover
  }
  revision {
    uuid id PK
    uuid place_id FK
    text subject_type
    uuid subject_id
    text action
    uuid submitted_by FK
    uuid approved_by FK "CHECK <> submitted_by"
    text status
  }
  report {
    uuid id PK
    uuid place_id FK
    text source
    text priority
    text status
    timestamptz sla_due_at
  }
  freshness_task {
    uuid id PK
    uuid place_id FK
    text field
    timestamptz due_at
  }
  place_embedding {
    uuid place_id PK
    text model_key PK
    vector embedding "ERTELENEN FAZ"
  }
  region ||--o{ place : ""
  place ||--o{ license : "gecmis dahil"
  place ||--o{ unit : ""
  place ||--o{ experience : ""
  place ||--o{ place_tag : ""
  tag ||--o{ place_tag : ""
  unit ||--o{ price_observation : ""
  experience ||--o{ price_observation : ""
  place ||--o{ season : ""
  place ||--o{ contact_channel : ""
  place ||--o{ place_media : ""
  place ||--o{ revision : ""
  place ||--o{ report : ""
  place ||--o{ freshness_task : ""
  place ||--o{ place_embedding : "ertelenen"
```

#### 2.5 geo, weather, radar

```mermaid
erDiagram
  district {
    uuid id PK
    text province_name
    text district_name
    text name_search "trgm"
    geography centroid
    geography boundary
  }
  grid_cell {
    bigint cell_id PK "H3 r8"
    geography center
    uuid district_id FK
  }
  routing_dataset {
    text version PK
    date osm_extract_date
  }
  travel_time_cache {
    bigint origin_cell_id PK
    uuid place_id PK "FK yok"
    text profile PK
    text routing_dataset FK
    int duration_s
    timestamptz expires_at
  }
  isochrone_cache {
    bigint origin_cell_id PK
    smallint minutes PK
    text profile PK
    jsonb area
  }
  forecast_cache {
    smallint lat_e1 PK
    smallint lon_e1 PK
    text provider PK
    jsonb hourly
    timestamptz expires_at
  }
  ranking_version {
    int version PK
    numeric w_vibe
    numeric w_weather
    text status
  }
  radar_search {
    uuid id PK
    text actor_kind
    uuid user_id "FK yok"
    bigint origin_cell_id
    int ranking_version FK
    timestamptz expires_at
  }
  plan_suggestion {
    uuid id PK
    uuid search_id FK
    smallint rank
    uuid place_id "FK yok"
    numeric score
    jsonb plan
  }
  plan_share {
    uuid id PK
    bytea token_hash UK
    uuid plan_id "FK yok"
    jsonb plan
    timestamptz expires_at
  }
  district ||--o{ grid_cell : ""
  grid_cell ||--o{ travel_time_cache : ""
  grid_cell ||--o{ isochrone_cache : ""
  routing_dataset ||--o{ travel_time_cache : ""
  ranking_version ||--o{ radar_search : ""
  radar_search ||--|{ plan_suggestion : ""
```

#### 2.6 trips

```mermaid
erDiagram
  trip {
    uuid id PK
    text title
    text status
    uuid current_decision_id FK "DEFERRABLE"
    uuid booking_owner_member_id FK
    smallint active_member_count
    smallint max_members
    int version
  }
  trip_status_transition {
    uuid id PK
    uuid trip_id FK
    text from_status
    text to_status
  }
  trip_member {
    uuid id PK
    uuid trip_id FK "UK(trip_id,id)"
    uuid user_id FK "misafirde NULL"
    text role
    text rsvp
    uuid merged_into_member_id FK
    timestamptz removed_at
  }
  member_constraint {
    uuid member_id PK
    uuid trip_id FK
    bigint origin_cell_id
    smallint max_drive_minutes
    bigint budget_pp_max_kurus
  }
  trip_invite {
    uuid id PK
    uuid trip_id FK
    bytea token_hash UK
    int max_uses
    int use_count
    timestamptz expires_at
  }
  poll {
    uuid id PK
    uuid trip_id FK
    text type
    text status
    boolean anonymous
  }
  poll_option {
    uuid id PK
    uuid poll_id FK
    text poll_type
    date start_date
    date end_date
    uuid place_id FK
    jsonb plan_snapshot
  }
  vote {
    uuid option_id PK
    uuid member_id PK
    uuid poll_id FK
    text poll_type FK
    text date_value
    smallint plan_rank
  }
  trip_decision {
    uuid id PK
    uuid trip_id FK
    smallint decision_no
    uuid date_option_id FK
    uuid plan_option_id FK
    jsonb plan_snapshot
    timestamptz superseded_at
  }
  cost_estimate {
    uuid id PK
    uuid trip_id FK
    uuid decision_id FK "UK"
    text basis "yalniz decision saklanir"
    jsonb manual_items "anlik goruntu"
    jsonb activity_participants
    bigint shared_per_person_min_kurus
    bigint per_person_max_kurus
  }
  cost_manual_item {
    uuid id PK
    uuid trip_id FK
    bigint amount_kurus
    text scope "shared|per_participant"
    smallint participant_count
  }
  cost_activity_participant {
    uuid trip_id PK
    uuid experience_id PK
    smallint participant_count
  }
  cost_allocation_override {
    uuid trip_id PK
    uuid plan_option_id PK
    jsonb allocation
    int version
  }
  member_merge_request {
    uuid id PK
    uuid trip_id FK
    uuid source_member_id FK
    uuid target_member_id FK
    text method "organizer_proposal|self_email"
    text status "pending|accepted|rejected|cancelled|expired"
    uuid accepted_by_member_id FK
  }
  itinerary_item {
    uuid id PK
    uuid trip_id FK
    date day
    uuid place_id FK
    int version
  }
  checklist_item {
    uuid id PK
    uuid trip_id FK
    uuid assignee_member_id FK
  }
  trip ||--|{ trip_member : ""
  trip ||--o{ trip_status_transition : ""
  trip_member ||--o| member_constraint : ""
  trip ||--o{ trip_invite : ""
  trip ||--o{ poll : ""
  poll ||--|{ poll_option : ""
  poll_option ||--o{ vote : ""
  trip_member ||--o{ vote : ""
  trip ||--o{ trip_decision : ""
  trip_decision ||--o| cost_estimate : "karar ani"
  trip ||--o{ cost_manual_item : ""
  trip ||--o{ cost_activity_participant : ""
  poll_option ||--o| cost_allocation_override : ""
  trip ||--o{ member_merge_request : ""
  trip_member ||--o{ member_merge_request : "kaynak/hedef"
  trip ||--o{ itinerary_item : ""
  trip ||--o{ checklist_item : ""
  trip_member ||--o| trip_member : "merged_into"
```

#### 2.7 ledger

```mermaid
erDiagram
  expense {
    uuid id PK
    uuid trip_id FK "UK(trip_id,id)"
    uuid payer_member_id FK
    bigint amount_kurus
    char currency
    text split_type
    timestamptz deleted_at
    int version
  }
  expense_share {
    uuid expense_id PK
    uuid member_id PK
    uuid trip_id FK
    int weight
    bigint amount_kurus
  }
  expense_revision {
    uuid id PK
    uuid expense_id FK
    int revision_no
    jsonb before
    jsonb after
  }
  transfer {
    uuid id PK
    uuid trip_id FK
    uuid from_member_id FK
    uuid to_member_id FK
    bigint amount_kurus
    text status
  }
  payout_info {
    uuid user_id PK
    bytea iban_ciphertext
    bytea wrapped_dek
    int key_version
    char iban_last4
  }
  expense ||--|{ expense_share : ""
  expense ||--o{ expense_revision : ""
```

#### 2.8 outbound, assistant, notifications, media, platform

```mermaid
erDiagram
  allowed_domain {
    text domain PK
    text purpose
  }
  affiliate_partner {
    uuid id PK
    text code UK
    text disclosure_text
  }
  outbound_link {
    uuid id PK
    uuid place_id FK
    uuid experience_id FK
    text kind
    uuid partner_id FK
    text url
    text allowed_domain FK
  }
  outbound_click {
    timestamptz clicked_at PK
    uuid id PK
    uuid link_id FK
    text surface
  }
  model_price {
    uuid id PK
    text provider
    text model_id
    bigint input_micros_per_mtok "mikro-USD / 1M token"
    timestamptz valid_from
    timestamptz valid_to
  }
  prompt_version {
    uuid id PK
    text purpose
    bytea template_sha256
    text status
  }
  ai_call_ledger {
    timestamptz created_at PK
    uuid id PK
    uuid actor_ref
    uuid model_price_id FK
    uuid prompt_version_id FK
    bigint cost_micros
  }
  ai_budget_counter {
    date day PK
    uuid actor_ref PK
    bigint cost_micros
    bigint reserved_micros
  }
  notification {
    uuid id PK
    uuid recipient_user_id
    uuid recipient_member_id
    text type
  }
  email_outbox {
    uuid id PK
    text template_code
    text status
  }
  device_token {
    uuid id PK
    uuid user_id
    bytea token_sha256 UK
  }
  media {
    uuid id PK
    text kind
    text state "pending|clean|rejected"
    text quarantine_key
    text final_key
  }
  idempotency_key {
    text actor_kind PK
    uuid actor_id PK
    text key PK
    bytea request_fingerprint
  }
  outbox {
    uuid id PK
    text event_type
    jsonb payload
    timestamptz published_at
  }
  processed_event {
    text consumer PK
    uuid event_id PK
  }
  audit_log {
    timestamptz occurred_at PK
    uuid id PK
    text action
  }
  security_event {
    timestamptz occurred_at PK
    uuid id PK
    text event_type
  }
  feature_flag {
    text key PK
    boolean enabled
  }
  setting {
    text key PK
    jsonb value
  }
  analytics_counter {
    date day PK
    text event_name PK
    text dimension PK
    bigint count
  }
  analytics_event {
    uuid id PK
    timestamptz occurred_at
    text event_name
    text dimension
    bytea actor_ref
    bytea trip_ref
  }
  allowed_domain ||--o{ outbound_link : ""
  affiliate_partner ||--o{ outbound_link : ""
  outbound_link ||--o{ outbound_click : ""
  model_price ||--o{ ai_call_ledger : ""
  prompt_version ||--o{ ai_call_ledger : ""
```

### Açık soru

- Diyagramlar kod üretimine kaynak olacak mı, yoksa yalnız belge mi? Kaynak olacaksa, DDL'den otomatik diyagram üretimi (migration sonrası) tercih edilmeli; elle bakım sapma riski taşır.

---
## 3. Tablo tanımları

### Doğrulanmış

- Alan adları, durum değerleri ve sınırlar PRD'den alındı: varlık alanları Ek A.2, durum makineleri Ek A.3 ve §6.3, girdi sınırları §4.1, grup kuralları §6.4 (GRP-01…14), defter §7 (LED-01…05), hesap §8 (ACC-01…07), admin §10 (ADM-01…09), tazelik SLA'ları Ek A.6 ([30-prd.md](30-prd.md)).
- `EXCLUDE` kısıtı `WHERE` yüklemi alabilir ve içeride kısmi indeks oluşturur; `EXCLUDE` ertelenebilir (K-05).
- PostgreSQL yabancı anahtar tanımında referans veren sütunlara otomatik indeks oluşturmaz (K-26); bu doküman her FK için indeksi açıkça yazar (§8).

### Varsayım

- Tablolarda gösterilen uzunluk ve sayı sınırları PRD'de açıkça yazmıyorsa (ör. tesis açıklaması ≤ 4.000 karakter, ünite adedi ≤ 500) tasarım varsayımıdır ve admin formu doğrulamasıyla birlikte ayarlanabilir.
- Pilot ölçeğinde `capacity_total` gibi türetilmiş alanlar trigger yerine uygulamada güncellenir; tutarlılığı gece bütünlük işi kontrol eder.

### Öneri

#### 3.0 Okuma biçimi

- Her tablo için: sütun tablosu, ardından kısıtlar ve indeksler. Kritik tablolarda örnek DDL.
- Ortak sütunlar (§1.3) tablolarda tekrar yazıldı; çünkü her tablo ayrı okunabilmeli.
- "FK" sütunu modül içi ise doğrudan, modül dışı ise izinli liste (§1.5) referansıyla yazıldı.

---

#### 3.1 `identity`

##### `identity.app_user` (PRD: User)

PRD'deki `User` adı PostgreSQL'de ayrılmış kelime (`user`) olduğu için tablo adı `app_user`.

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | Kullanıcı kimliği |
| `email_normalized` | `text` | ✓ | — | `UNIQUE` (kısmi, NULL değilse); `char_length ≤ 254`; `IS NFKC NORMALIZED`; `= lower(email_normalized)` | Giriş e-postası (PRS-01). Kalıcı silmede satır silinir |
| `email_verified_at` | `timestamptz` | ✓ | — | — | İlk OTP doğrulaması |
| `display_name` | `text` | ✓ | — | `char_length BETWEEN 2 AND 40` | Görünen ad |
| `status` | `text` | ✗ | `'active'` | `CHECK IN ('active','pending_deletion','suspended')` | Hesap durumu |
| `ai_actor_ref` | `uuid` | ✗ | `uuidv4()` | `UNIQUE` | AI maliyet defterindeki takma kimlik (§3.9). Satır silinince eşleşme kaybolur, defter anonimleşir (ACC-05 AC4) |
| `signup_via` | `text` | ✗ | — | `CHECK IN ('beta_invite','guest_upgrade','admin_seed','open')` | Kayıt yolu (ACC-03); `open`: davet zorunluluğu bayrakla kapalıyken açılan hesap (0079) |
| `locale` | `text` | ✗ | `'tr-TR'` | `CHECK IN ('tr-TR','en')` | NFR-12 |
| `deletion_requested_at` | `timestamptz` | ✓ | — | — | ACC-05 talep zamanı |
| `deletion_effective_at` | `timestamptz` | ✓ | — | `CHECK ((status = 'pending_deletion') = (deletion_requested_at IS NOT NULL AND deletion_effective_at IS NOT NULL))` | Talep + 14 gün |
| `last_login_at` | `timestamptz` | ✓ | — | — | — |
| `created_at`, `updated_at` | `timestamptz` | ✗ | `now()` | — | — |
| `version` | `integer` | ✗ | `1` | `CHECK (version >= 1)` | İyimser kilit |

- İndeks: `UNIQUE (email_normalized) WHERE email_normalized IS NOT NULL`; `(deletion_effective_at) WHERE status = 'pending_deletion'` (silme işi).
- Kalıcı silmede satır **silinir** (tombstone tutulmaz). Silme kaydı `identity.deletion_request`'te kalır (§15).

```sql
-- Örnek (açıklama amaçlı)
CREATE TABLE identity.app_user (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  email_normalized      text,
  email_verified_at     timestamptz,
  display_name          text,
  status                text        NOT NULL DEFAULT 'active',
  ai_actor_ref          uuid        NOT NULL DEFAULT uuidv4(),
  signup_via            text        NOT NULL,
  locale                text        NOT NULL DEFAULT 'tr-TR',
  deletion_requested_at timestamptz,
  deletion_effective_at timestamptz,
  last_login_at         timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT app_user_pk PRIMARY KEY (id),
  CONSTRAINT app_user_ai_actor_ref_uq UNIQUE (ai_actor_ref),
  CONSTRAINT app_user_email_ck CHECK (
    email_normalized IS NULL OR (
      char_length(email_normalized) <= 254
      AND email_normalized IS NFKC NORMALIZED
      AND email_normalized = lower(email_normalized))),
  CONSTRAINT app_user_display_name_ck CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 2 AND 40),
  CONSTRAINT app_user_status_ck CHECK (status IN ('active','pending_deletion','suspended')),
  CONSTRAINT app_user_signup_via_ck CHECK (signup_via IN ('beta_invite','guest_upgrade','admin_seed')),
  CONSTRAINT app_user_deletion_ck CHECK (
    (status = 'pending_deletion') = (deletion_requested_at IS NOT NULL AND deletion_effective_at IS NOT NULL)),
  CONSTRAINT app_user_version_ck CHECK (version >= 1)
);
CREATE UNIQUE INDEX app_user_email_uq ON identity.app_user (email_normalized) WHERE email_normalized IS NOT NULL;
```

##### `identity.auth_identity` (PRD: AuthIdentity)

E-posta OTP girişi `app_user.email_normalized` üzerinden çalışır; bu tablo yalnız OIDC sağlayıcıları içindir (ACC-02, TOK-03).

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `user_id` | `uuid` | ✗ | — | FK `app_user` `ON DELETE CASCADE` | — |
| `provider` | `text` | ✗ | — | `CHECK IN ('apple','google')` | — |
| `issuer` | `text` | ✗ | — | — | `iss` |
| `subject` | `text` | ✗ | — | `UNIQUE (issuer, subject)` | `sub`; eşleştirme `iss + sub` ile (TOK-03) |
| `email_at_link` | `text` | ✓ | — | — | Bağlama anındaki e-posta; yalnız bilgi. Doğrulanmamış e-postayla otomatik bağlama yok |
| `created_at`, `last_used_at` | `timestamptz` | ✗/✓ | `now()`/— | — | — |

- İndeks: `(user_id)`.
- **Uygulama (ACC-02, 17.12.2026): migration `0043_oidc_login.sql`.** İndeks yerine `UNIQUE (user_id, provider)` (hesapta sağlayıcı başına bir kimlik; Varsayım). `issuer` ve `subject` 1–255 karakter; `email_at_link` NFKC + küçük harf. RLS yok (kimlik çekirdeği gibi doğrudan yetki): `app_api` yalnız SELECT, INSERT ve `last_used_at` UPDATE; DELETE yalnız hesap silmede `CASCADE`. Veri dökümü (ACC-07) `authIdentities` ile hesabın kimliklerini içerir (`sub` dahil).

##### `identity.user_password` (G-69; uygulandı 25.12.2026, migration `0089_user_password.sql`)

Site hesabının isteğe bağlı şifresi (Karar 30). Düz şifre hiçbir yerde durmaz (PWD-04).

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `user_id` | `uuid` | ✗ | — | PK, FK `app_user` `ON DELETE CASCADE` | — |
| `password_hash` | `text` | ✗ | — | Yalnız Argon2id PHC metni (`user_password_hash_ck`) | Maliyet metnin içinde; eski maliyet başarılı girişte yenilenir |
| `created_at`, `changed_at` | `timestamptz` | ✗ | `now()` | `changed_at >= created_at` | — |

- `identity.session.password_only boolean` (0089): yalnız şifreyle açılan oturum. Hassas işlem bu oturumda e-posta kodu ister (AUT-05).
- Destek ekranı (`identity.support_user`) giriş yollarında şifreyi de gösterir. Veri dökümünde yalnız ne zaman belirlendiği vardır, özet yoktur.
- Bayrak: `auth.password.enabled` (başlangıç: açık).

##### `identity.oidc_attempt` (ACC-02, 0043)

Apple/Google giriş girişimi (TOK-03). Sırlar düz saklanmaz; PKCE doğrulayıcısı hiç saklanmaz (girişim çerezindeki bağlama değeri ve kimlik pepper'ından HMAC ile türetilir).

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | Girişim kimliği; çerezde de var |
| `provider` | `text` | ✗ | — | `CHECK IN ('apple','google')` | — |
| `client` | `text` | ✗ | — | `CHECK IN ('web','mobile')` | Mobil yol SES-M (0044) |
| `state_hash`, `binding_hash` | `bytea` | web ✗, mobil ✓ | — | Web'de 32 bayt; mobilde NULL (`oidc_attempt_hash_ck`) | SHA-256(`state`), SHA-256(çerez bağlama değeri). Yerel SDK akışında `state` ve çerez yok |
| `nonce_hash` | `bytea` | ✗ | — | 32 bayt | SHA-256(`nonce`); mobilde girişimin tek bağlayıcısı (TOK-03) |
| `guest_member_id` | `uuid` | ✓ | — | — | Başlatırken tarayıcıdaki misafir üyelik (ACC-04: davet kodunun yerine geçebilir) |
| `status` | `text` | ✗ | `'started'` | `started`, `exchanged`, `signup_pending`, `link_pending`, `completed`, `failed` | Tek yönlü (tetikleyici) |
| `id_issuer`, `id_subject`, `id_email` | `text` | ✓ | — | Yalnız iki bekleme durumunda dolu | Doğrulanan kimlik; bitince boşaltılır |
| `link_user_id` | `uuid` | ✓ | — | FK `app_user` `ON DELETE CASCADE`; yalnız `link_pending` | Bağlanacak hesap |
| `created_at`, `expires_at`, `finished_at` | `timestamptz` | ✗/✗/✓ | `now()`/—/— | `expires_at <= created_at + 20 dk`; `finished_at` yalnız bitişte | Başlatma 10 dk; bekleme en çok 10 dk uzatır |

- Tetikleyici `oidc_attempt_guard`: bitmiş girişim değişmez; geçişler `started → exchanged|failed`, `exchanged → signup_pending|link_pending|completed|failed`, `signup_pending → signup_pending|link_pending|completed|failed`, `link_pending → link_pending|completed|failed`. Bağlama alanları (sağlayıcı, istemci, özetler, misafir üye, oluşturma) değişmez; beklemede kimlik değişmez.
- Mobil girişim (`oidc_attempt_mobile_ck`, SES-M): misafir üye bağlanmaz ve `link_pending` olmaz. E-postası mevcut hesaba ait yeni kimlik mobilde 409 ile biter; bağlama kodu tarayıcıya bağlıdır (Öneri: kodu girişime bağlayıp mobilde de bağlama).
- `app_api`: SELECT, INSERT ve yalnız `status`, kimlik alanları, `link_user_id`, `expires_at`, `finished_at` UPDATE. DELETE yok.
- İndeks: `(expires_at)`; `(link_user_id) WHERE link_user_id IS NOT NULL`.
- Saklama işi yok (Öneri: sertleştirme diliminde bitmiş ve süresi geçmiş girişimler silinsin).

##### `identity.session` (PRD: Session; web, kayıtlı ve misafir)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `token_hash` | `bytea` | ✗ | — | `UNIQUE`; `octet_length = 32` | SHA-256(256 bit rastgele token) |
| `kind` | `text` | ✗ | — | `CHECK IN ('user','guest')` | — |
| `user_id` | `uuid` | ✓ | — | FK `app_user` `ON DELETE CASCADE` | Kayıtlı oturum |
| `guest_trip_id` | `uuid` | ✓ | — | FK yok (§1.5) | Misafir oturumunun bağlı olduğu tek plan |
| `guest_member_id` | `uuid` | ✓ | — | FK yok | Misafir üyelik |
| `created_at`, `last_seen_at` | `timestamptz` | ✗ | `now()` | — | — |
| `idle_expires_at` | `timestamptz` | ✗ | — | — | Kayıtlı: son kullanım + 7 gün; misafir: + 30 gün (kayan) |
| `absolute_expires_at` | `timestamptz` | ✗ | — | `CHECK (absolute_expires_at >= idle_expires_at OR kind = 'guest')` | Kayıtlı: oluşturma + 30 gün |
| `rotated_from_id` | `uuid` | ✓ | — | FK `session` | Girişte ya da yükseltmede yenileme (SES-02) |
| `revoked_at` | `timestamptz` | ✓ | — | — | — |
| `revoke_reason` | `text` | ✓ | — | `CHECK IN ('logout','rotated','account_deleted','member_removed','admin','security','expired')` | — |
| `user_agent_family` | `text` | ✓ | — | `char_length ≤ 60` | Ör. "Safari/iOS". Tam User-Agent saklanmaz |

- `CHECK ((kind = 'user' AND user_id IS NOT NULL AND guest_member_id IS NULL AND guest_trip_id IS NULL) OR (kind = 'guest' AND user_id IS NULL AND guest_member_id IS NOT NULL AND guest_trip_id IS NOT NULL))`.
- İndeks: `(user_id) WHERE revoked_at IS NULL`; `(guest_member_id) WHERE revoked_at IS NULL`; `(absolute_expires_at)` (temizlik).
- Üye çıkarılınca (GRP-14 AC3) `trips` modülü aynı transaction'da `identity` modül arayüzünü çağırarak oturumları iptal eder; ayrıca her istekte üyelik `removed_at IS NULL` kontrol edilir (SES-04).
- Bir misafir üyenin aynı anda en fazla 3 etkin oturumu olur (yeni cihaz ve idempotent katılım tekrarı için; §9).
- **Uygulandı (GRP-03, migration 0016, 14.12.2026):** `identity.session_guard()` tetikleyicisi (BEFORE INSERT OR UPDATE, `SECURITY DEFINER`):
  - Misafir oturumu yalnız etkin misafir üyeye açılır (`session_guest_member_ck`): üye o planda, rolü `guest`, çıkarılmamış ve plan silinmemiş olmalı. Üye satırı kilitlenir.
  - 3 etkin oturum sınırı burada zorlanır (`session_guest_limit_ck`). Uygulama yenisini açmadan önce en eskileri `rotated` olarak kapatır.
  - `kind`, `token_hash`, `user_id`, `guest_trip_id`, `guest_member_id`, `created_at` ve `absolute_expires_at` değişmez (`session_immutable_ck`). İptal kesindir (`session_revoked_final_ck`).
  - Misafir oturumunun mutlak tavanı oluşturma + 180 gün (`session_guest_absolute_ck`; Varsayım, 43-api GRP-03 notu). Boşta süre 30 gün, kullanıldıkça uzar.
  - Testler: `packages/db/test/migrations.int.test.ts` ("misafir oturumu (GRP-03)").

##### `identity.refresh_token_family` ve `identity.refresh_token` (PRD: RefreshTokenFamily)

| Tablo.Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `refresh_token_family.id` | `uuid` | ✗ | v7 | PK | Aile |
| `.user_id` | `uuid` | ✗ | — | FK `app_user` `CASCADE` | — |
| `.client` | `text` | ✗ | — | `CHECK IN ('ios','android')` | — |
| `.device_label` | `text` | ✓ | — | `char_length ≤ 60` | — |
| `.authenticated_at` | `timestamptz` | ✗ | `now()` | — | Kimliğin doğrulandığı an; erişim JWT'sinde `auth_time` (AUT-05 yeniden doğrulama penceresi) |
| `.created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `.absolute_expires_at` | `timestamptz` | ✓ | — | — | Aile mutlak ömrü (Açık soru); SES-M'de NULL |
| `.revoked_at`, `.revoke_reason` | `timestamptz`, `text` | ✓ | — | `CHECK IN ('logout','rotated','reuse_detected','account_deleted','admin','security')`; ikisi birlikte | SES-05; iptal kesindir (tetikleyici geri açmaz) |
| `refresh_token.id` | `uuid` | ✗ | v7 | PK | — |
| `.family_id` | `uuid` | ✗ | — | FK aile `CASCADE` | — |
| `.token_hash` | `bytea` | ✗ | — | `UNIQUE`; 32 bayt | — |
| `.parent_id` | `uuid` | ✓ | — | FK `refresh_token`; `UNIQUE (parent_id)` | Her token'ın **en fazla bir** ardılı olur (tekil ardıllık, SES-05) |
| `.issued_at` | `timestamptz` | ✗ | `now()` | — | — |
| `.expires_at` | `timestamptz` | ✗ | — | `CHECK (expires_at <= issued_at + interval '30 days')` | PRD: refresh 30 gün |
| `.used_at` | `timestamptz` | ✓ | — | `CHECK (used_at >= issued_at)`; yalnız bir kez yazılır | Döndürüldüğü an |

- Döndürme ve yeniden kullanım tespiti §10.5'te. Uygulandı: `0044_mobile_sessions.sql` (SES-M, 17.12.2026).
- Tetikleyiciler: kapalı aileye token eklenmez; ailenin tek kökü olur; ardılın ebeveyni aynı ailenin **kullanılmış** token'ıdır; token satırında yalnız `used_at` bir kez yazılır; ailede yalnız iptal alanları bir kez yazılır. `app_api` satır silemez; özet sütununu güncelleyemez.
- Eşzamanlı yenileme (karar, SES-M): sunucu **sınırlı** bir tolerans tanır. Ardıl token önceki token'dan pepper'lı HMAC ile türetilir (`refresh-next:v1`); kullanılmış token 10 saniye içinde yeniden gelirse ve ardılı henüz kullanılmamışsa aynı ardıl yeniden verilir, yeni satır yazılmaz. Pencere dışında ya da ardıl kullanıldıktan sonra her tekrar yeniden kullanımdır. Böylece tekil ardıllık (`UNIQUE (parent_id)`) korunur ve SES-05'in "sınırsız replay toleransı tanıma" şartı karşılanır. Önceki metin "sunucu tolerans penceresi tanımaz" diyordu; 43-api §3 Varsayım (10 sn) ile çelişiyordu, bu karar ikisini birleştirir.
- Erişim kontrolü her istekte bu tabloya bakar (aile açık mı, hesap askıda mı): iptal erişimi hemen keser (SES-04). Bkz. [40-architecture.md](40-architecture.md) SES-M notu.

##### `identity.otp_challenge` (PRD: OtpChallenge)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `email_normalized` | `text` | ✗ | — | — | — |
| `purpose` | `text` | ✗ | — | `CHECK IN ('login','guest_upgrade','guest_rejoin','guest_merge','link_identity')` | Amaç ayrımı (AUT-03); `guest_merge`: misafirin e-posta doğrulamasıyla kendi kayıtlarını birleştirmesi (PRD §6.5); `link_identity`: OIDC kimliğinin aynı e-postalı mevcut hesaba bağlanması (ACC-02 AC1; [43-api.md](43-api.md) §3; 11.12.2026 hizalaması) |
| `code_hmac` | `bytea` | ✗ | — | 32 bayt | HMAC-SHA256(pepper, `id` ‖ kod). 6 haneli kodun düz SHA-256'sı kaba kuvvetle çözülebileceği için gizli anahtarlı HMAC (§13) |
| `pepper_version` | `smallint` | ✗ | — | — | Anahtar sürümü |
| `trip_member_id` | `uuid` | ✓ | — | FK yok; `CHECK ((purpose = 'login') = (trip_member_id IS NULL))` | Misafir yükseltme ve yeniden katılım |
| `attempts` | `smallint` | ✗ | `0` | `CHECK (attempts BETWEEN 0 AND 5)` | ACC-01 AC2: kod başına 5 deneme |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `expires_at` | `timestamptz` | ✗ | — | `CHECK (expires_at <= created_at + interval '10 minutes')` | — |
| `consumed_at` | `timestamptz` | ✓ | — | — | Atomik tüketim (§10) |
| `request_ip_hmac` | `bytea` | ✓ | — | — | IP başına sınır analizi için anahtarlı özet; ham IP yok |
| `oidc_attempt_id` | `uuid` | ✓ | — | FK `oidc_attempt` `ON DELETE CASCADE`; `CHECK ((purpose = 'link_identity') = (oidc_attempt_id IS NOT NULL))` | ACC-02 (0043): bağlama kodu tek girişime bağlı |
| `link_hmac` | `bytea` | ✓ | — | `CHECK (link_hmac IS NULL OR (octet_length(link_hmac) = 32 AND purpose = 'login'))`; kısmi tekil indeks | D2-01 (0050): e-postadaki giriş bağlantısının HMAC'i (`otp-link:v1`); token 256 bit, düz hali saklanmaz. Kodla aynı girişimi tüketir; yanlış kod sayacına bağlı değil |

- İndeks: `(email_normalized, purpose, created_at DESC)`; `(expires_at)`; `(oidc_attempt_id) WHERE oidc_attempt_id IS NOT NULL`.
- Hız sınırı (e-posta başına saatte 5, IP başına saatte 20) Redis'te tutulur; tablo kanıt ve tüketim içindir.
- **Uygulama notu (11.12.2026, `0004_identity_core.sql`):**
  - Üye kısıtı `CHECK ((purpose IN ('login','link_identity')) = (trip_member_id IS NULL))` olarak yazıldı. Önceki taslak yalnız `login`'i muaf tutuyordu; OIDC bağlama da bir plana bağlı değil.
  - `beta_invite.created_by_admin_id` şimdilik NULL olabilir ve FK yok. FK `admin_user` tablosuyla eklenecek. Operatör komutuyla üretilen kodlarda bu alan NULL.
  - `app_api` yetkileri matristen dar tutuldu: `app_user`, `session` ve `otp_challenge` için yalnız SIU. DELETE, silme işiyle `app_worker` tarafında gelecek.
  - `session` için RLS ertelendi. Oturum token özetiyle aranıyor; RLS ilkesi `trips` modülüyle birlikte tasarlanacak.
  - `app_api`'nin bütün yetkileri bir testte birebir listelendi (`packages/db/test/migrations.int.test.ts`). Admin nesnesine verilen ya da beklenmeyen her yetki testi düşürür. Rol üyeliği ve `SET ROLE` de test ediliyor.

##### `identity.beta_invite`, `identity.beta_invite_redemption` (PRD: BetaInvite)

| Tablo.Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `beta_invite.id` | `uuid` | ✗ | v7 | PK | — |
| `.code_hmac` | `bytea` | ✗ | — | `UNIQUE` | İnsanın yazdığı kod düşük entropili olabilir; HMAC + pepper |
| `.code_prefix` | `text` | ✓ | — | `~ '^[0-9A-Z]{4}$'` | Kodun ilk dört karakteri; listede tanımak için (0079) |
| `.label` | `text` | ✓ | — | `≤ 200` (0079; önce 80) | Admin notu (ör. "alfa ekibi") |
| `.max_uses` | `integer` | ✗ | `1` | `CHECK (max_uses BETWEEN 1 AND 10000)` | — |
| `.use_count` | `integer` | ✗ | `0` | `CHECK (use_count BETWEEN 0 AND max_uses)` | Atomik artış (§10) |
| `.expires_at` | `timestamptz` | ✓ | — | — | — |
| `.revoked_at` | `timestamptz` | ✓ | — | — | — |
| `.created_by_admin_id` | `uuid` | ✓ | — | FK `admin_user` (0079) | Null: sunucu komutuyla üretildi |
| `.created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `beta_invite_redemption.id` | `uuid` | ✗ | v7 | PK | — |
| `.beta_invite_id` | `uuid` | ✗ | — | FK `beta_invite` | — |
| `.user_id` | `uuid` | ✓ | — | FK `app_user` `ON DELETE SET NULL`; `UNIQUE` | Bir hesap tek davet kullanır |
| `.redeemed_at` | `timestamptz` | ✗ | `now()` | — | — |

##### `identity.waitlist_entry` (PRD: WaitlistEntry)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `email_normalized` | `text` | ✗ | — | `UNIQUE`; e-posta kuralları | ACC-03 AC3 |
| `city` | `text` | ✓ | — | `≤ 60` | İsteğe bağlı |
| `source` | `text` | ✗ | — | `CHECK IN ('web','mobile')` | — |
| `status` | `text` | ✗ | `'waiting'` | `CHECK IN ('waiting','invited','removed')` | — |
| `beta_invite_id` | `uuid` | ✓ | — | FK `beta_invite` | Gönderilen davet |
| `created_at`, `invited_at` | `timestamptz` | ✗/✓ | `now()`/— | — | — |
| `invited_by_admin_id`, `invite_valid_days` | `uuid`, `smallint` | ✓ | — | gün 1–60 | Daveti başlatan yönetici ve davetin süresi (0079) |
| `removed_at` | `timestamptz` | ✓ | — | yalnız `status = 'removed'` iken dolu | Listeden çıkarılma anı; 12 ay sonra silinir (0079) |
| `marketing_requested_at` | `timestamptz` | ✓ | — | — | Pazarlama isteği (0055, D4-04); rıza kaydı değildir, adres doğrulanınca rıza yazılır |
| `marketing_confirm_hmac` | `bytea` | ✓ | — | 32 bayt; kısmi `UNIQUE` | Onay bağlantısının HMAC'i (0056); ham token saklanmaz. Onayda silinir |
| `marketing_confirm_expires_at` | `timestamptz` | ✓ | — | HMAC ile birlikte dolu ya da boş | Bağlantının son geçerlilik anı (7 gün, Varsayım) |
| `marketing_confirm_sent_at` | `timestamptz` | ✓ | — | — | Son onay e-postası; listedeki adrese yeni bağlantı 24 saatte bir, reddetmiş ve yeniden isteyen adrese 7 günde bir (0087; Varsayım) |
| `marketing_confirmed_at` | `timestamptz` | ✓ | — | dolu ise istek var | Adres sahibinin son onayladığı an (0056). Reddeden kişi yeniden isterse onay zamanı durur, yeni bağlantının HMAC'i yanına yazılır (0087) |
| `marketing_notice_version` | `text` | ✓ | — | 1–20 karakter; bağlantı varken dolu | İstek anında formda gösterilen metin sürümü; rıza kaydına bu sürüm yazılır |

- Pazarlama rızası bu tabloda değil, `consent_record`'da (varsayılan işaretsiz kutucuk; İYS). 0055'ten beri bekleme listesindeki istek adres doğrulanmadan rıza sayılmaz.
- **Çift onay (sahip kararı 18.12.2026; migration `0056_waitlist_double_opt_in.sql`; D4-04, DAT-01, AZ-04):**
  - `identity.join_waitlist(email, city, source, marketing, notice_version, confirm_hmac)` artık `boolean` döner: onay e-postası gönderilmeli mi. api 256 bitlik token üretir, HMAC'ini (`waitlist-confirm:v1` etiketi) verir ve `true` ise e-postayı aynı transaction'da kutuya yazar (`waitlist_marketing_confirm@1`, işlem kategorisi, bağlantı zarf şifreli). HTTP yanıtı bu değerden bağımsızdır.
  - Yeni adres pazarlama isteğiyle: bağlantı kurulur. Listedeki adres: yalnız onaylanmamış, listeden çıkarılmamış istekte ve son e-postadan 24 saat sonra yeni bağlantı (eskisi geçersiz olur). Pazarlama isteği HMAC'siz olamaz.
  - `identity.confirm_waitlist_marketing(hmac, channel)`: geçerli, süresi dolmamış, onaylanmamış ve listeden çıkarılmamış satırı tek `UPDATE` ile tüketir (satır kilidi: eşzamanlı iki onaydan biri geçer) ve `marketing_email` rıza kaydını `pending` olarak, istekteki metin sürümüyle yazar. Geçersiz bağlantıda hiçbir şey yazmaz, `false` döner.
  - `identity.due_iys_consents`: bekleme listesi kaydını yalnız onaydan sonra yazılmışsa (`created_at >= marketing_confirmed_at`) verir; öteki bekleme listesi pazarlama kayıtları `not_applicable` olur.
  - Yetki: iki fonksiyon yalnız `app_api`; tabloya yetki yok. Test: `migrations.int` (0056), `waitlist.int` (uçtan uca, worker e-postası ve İYS), `consents.int`.
- **Uygulandı (BE-A G-01, 18.12.2026): migration `0052_contract_gaps.sql`.** Tanımdaki sütunlar ve şunlar:
  - Kısıtlar: adres NFKC ve küçük harf, 3–254 karakter (`waitlist_entry_email_ck`); şehir NFC ve kırpılmış (`waitlist_entry_city_ck`); `status = 'invited'` ise `invited_at` dolu. İndeks `(status, created_at)` (yönetim listesi).
  - `app_api` tabloyu okuyamaz ve doğrudan yazamaz (AZ-04). Tek giriş `identity.join_waitlist(email, city, source, marketing, notice_version)` (SECURITY DEFINER): `ON CONFLICT DO NOTHING`; yeni satırda aydınlatma kaydı (`privacy_notice/acknowledged`) ve istenirse pazarlama rızası (`marketing_email/granted`, İYS `pending`), konu türü `waitlist`. İkinci kayıt hiçbir şey değiştirmez; uç her durumda aynı `202`'yi döner (ACC-03 AC3, listede olup olmadığı sızmaz).
  - ~~`identity.due_iys_consents` artık bekleme listesi konularını da kapsar.~~ Codex denetimi 4 (D4-04, 0055): adres sahipliği doğrulanmadan bekleme listesi izni İYS'ye gitmez; istek `marketing_requested_at` olarak saklanır.
  - ~~**Varsayım:** bekleme listesindeki kişinin pazarlama iznini geri alma yolu (abonelikten çıkma bağlantısı) henüz yok; ilk pazarlama gönderiminden önce yazılır.~~ Uygulandı (0058): aşağıdaki "Pazarlama e-postasından çıkma" notu. Yeni ve kayıtlı adres arasındaki süre farkı uçta 250 ms taban süreyle örtülür (D4-04); taban süreden uzun veritabanı gecikmesi yine ölçülebilir, uç saatte 5 istekle sınırlı (RES-01).

##### `identity.marketing_unsubscribe_token` (0058; ACC-06 AC3)

Her pazarlama iletisine üretilen çıkma bağlantısının kaydı. Ham token saklanmaz; token iletinin zarf şifreli gizli yükünde durur ve gönderimden sonra silinir.

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
|---|---|---|---|---|---|
| `token_hash` | `bytea` | ✗ | — | PK; 32 bayt | 256 bitlik rastgele token'ın SHA-256 özeti |
| `subject_type` | `text` | ✗ | — | `IN ('user','waitlist')` | İletinin gönderildiği konu |
| `subject_id` | `uuid` | ✗ | — | — | Hesap ya da bekleme listesi kaydı |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `expires_at` | `timestamptz` | ✗ | — | `> created_at` | Kayıttan 1 yıl (Varsayım) **[HUKUK-UZMAN]** |
| `used_at` | `timestamptz` | ✓ | — | `>= created_at` | İlk kullanım; bağlantı tekrar kullanılabilir |

- İndeks `marketing_unsubscribe_token_expires_idx (expires_at)` (saklama işi).
- **Pazarlama e-postasından çıkma (migration `0058_marketing_unsubscribe.sql`; ACC-06 AC3, DAT-01, AZ-03):**
  - ~~`identity.issue_marketing_unsubscribe(subject_type, subject_id, token_hash)`~~ (0059'da kaldırıldı). `identity.issue_marketing_unsubscribe(subject_type, subject_id, to_address, token_hash)` (0059, D5-07): api pazarlama iletisini kutuya yazmadan **önce**, aynı transaction'da çağırır. Teslim adresi konunun doğrulanmış adresiyle birebir aynı değilse (`NULL`, büyük harf ya da başka konu dahil) `recipient does not match subject` ile düşer; ileti, bağlantı ve olay yazılmaz. worker gizli yük yazamadığı için bağlantıyı yalnız api üretir.
  - Adres değişmez (0059): `app_user.email_normalized` ve `waitlist_entry.email_normalized` güncellenemez (`identity.email_address_immutable()` tetikleyicisi; sahip rol için de). Bağlantının ret kapsamı yaratıldığı andaki adrestir; adres değişikliği akışı gelirse açık bağlantılar o akışta geçersiz kılınır.
  - `identity.unsubscribe_marketing(token_hash, notice_version) → boolean`: süresi geçmemiş bağlantıda `used_at`'i bir kez kurar ve reti ortak iç gövdeyle yazar. 0059'dan beri bu gövde `identity.apply_marketing_withdrawal(...,'web')` doğrudan çağrılır; `identity.withdraw_marketing` yalnız hesap ayarının yoludur (aktör denetimi orada; bağlantı yolunda yetki bağlantının kendisidir). Bilinmeyen, biçimsiz ya da süresi geçmiş bağlantıda hiçbir şey yazmaz, `false` döner. Tekrar kullanımda güncel karar zaten ret ise yeni kayıt yazılmaz; arada yeniden izin verilmişse bağlantı o izni de geri alır ve yeni ret kaydı yazar (açık soru aşağıda).
  - `identity.withdraw_marketing(subject_type, subject_id, notice_version, channel) → integer`: ret **adrese** uygulanır (İYS izni alıcı adresine göre tutar). Konunun adresini bulur; aynı adresin hesabı ve onaylı bekleme listesi kayıtları için, sırayla ve konu başına danışma kilidiyle (`consent:<id>`), son pazarlama kararı `granted` ise `withdrawn` kaydı yazar (İYS `pending`). Yazılan kayıt sayısını döner. Hesap ayarındaki ret (`PUT /v1/me/consents`, pazarlama kapalı) bu fonksiyonu çağırır. 0059'dan beri (D5-07, ikinci katman) yalnız oturumdaki kullanıcının kendi hesabı için çalışır: konu `user` olmalı, transaction'daki aktör bağlamı (`app.actor_kind = 'user'`, `app.user_id` = konu) eşleşmeli; aksi hâlde `user actor required`. Ortak gövde `identity.apply_marketing_withdrawal` (iç fonksiyon; hiçbir role açık değil), bağlantıyla ret de onu çağırır.
  - `identity.marketing_delivery_check(to_address, token_hash) → text` (0059; D5-07, D5-09; yalnız `app_worker`): taşıyıcıya devirden hemen önce sorulur. `ok`; `withdrawn` (adresin güncel kararı izin değil); `link_invalid` (bağlantı bilinmiyor, süresi geçmiş, biçimsiz ya da konusunun adresi alıcı değil). **Sıralama kuralı:** bu denetimden önce tamamlanmış ret iletiyi durdurur (`suppressed`, `consent_withdrawn`); denetimden sonraki ret bir sonraki iletiden itibaren geçerlidir. Taşıyıcıya verilmiş ileti geri çağrılamaz (sağlayıcı sözleşmesi ayrıca belirlenecek).
  - `identity.marketing_email_allowed(email)` değişti: adresin hesap (yalnız `active`) ve onaylı bekleme listesi (listeden çıkarılmamış; yalnız onaydan sonraki kayıtlar) konularının pazarlama kararları arasında **en son karar** geçerlidir. Hesapta yeniden verilen izin eski bekleme listesi retini geçer; askıdaki hesaptaki son izin eski bekleme listesi iznini açmaz.
  - Yetki: kayıt, bağlantıyla ret ve hesap reti yalnız `app_api`; devir denetimi yalnız `app_worker`; token tablosuna hiçbir rolün doğrudan yetkisi yok. Saklama: `marketing_unsubscribe_token` adımı süresi 30 günden önce geçen satırı siler (19. adım).
  - **Açık soru (D5, ürün kararı):** bağlantı bir yıl boyunca tekrar kullanılabilir; kişi daha sonra hesap ayarından yeniden izin verirse eski iletideki bağlantı o yeni izni de geri alır. Bu davranış korunsun mu, yoksa bağlantı yalnız yaratıldığı andaki izni mi kapatsın? Ret kaydı kişisel veri içermeyen bir kaynak ya da ileti referansı taşısın mı?
  - **Varsayım:** bağlantıyla ret sonrası bekleme listesinde yeniden abonelik yolu yok (yeniden izin hesap ayarından). **Açık soru:** bekleme listesine yeniden pazarlama isteğiyle katılan ve daha önce reddetmiş adrese yeniden onay bağlantısı gitmeli mi?
  - Test: `migrations.int` (0058; 0059: alıcı eşleşmesi, adres değişmezliği, hesap retinde aktör, devir denetimi, hesap ve bağlantı reti yarışı), `waitlist.int` (uçtan uca: kutu, worker e-postası, tek tıkla ret, sonraki iletinin bastırılması, İYS), `worker.int` (başka adrese bağlantı üretilmez; alındıktan sonra verilen ret ve geçersizleşen bağlantı iletiyi durdurur), `consents.int` (hesap reti adrese), `unsubscribe.unit`.

##### `identity.consent_record` (PRD: ConsentRecord; ekle-yalnız)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `subject_type` | `text` | ✗ | — | `CHECK IN ('user','guest_member','waitlist')` | — |
| `subject_id` | `uuid` | ✗ | — | FK yok (çok biçimli) | — |
| `purpose` | `text` | ✗ | — | `CHECK IN ('privacy_notice','marketing_email','analytics_cookies','ai_processing','cross_border_transfer')` | Aydınlatma ile açık rıza ayrı kayıt (ACC-06) |
| `action` | `text` | ✗ | — | `CHECK IN ('shown','acknowledged','granted','withdrawn')` | Aydınlatma "shown/acknowledged"; rıza "granted/withdrawn" |
| `document_code` | `text` | ✗ | — | `CHECK IN ('aydinlatma','cerez','pazarlama','ai','aktarim')` | — |
| `document_version` | `text` | ✗ | — | `≤ 20` | Metin sürümü |
| `channel` | `text` | ✗ | — | `CHECK IN ('web','mobile')` | — |
| `iys_status` | `text` | ✓ | — | `CHECK IN ('not_applicable','pending','synced','failed')`; `purpose = 'marketing_email'` ise NOT NULL | İYS'ye aktarım (6563 md. 11(5); [12-legal.md](12-legal.md) §8) |
| `iys_synced_at` | `timestamptz` | ✓ | — | — | — |
| `created_at` | `timestamptz` | ✗ | `now()` | — | İstek zamanı (transaction başı) |
| `decision_seq` | `bigint` | ✗ | tetikleyici | `UNIQUE` | Karar sırası (0061) |
| `decided_at` | `timestamptz` | ✗ | tetikleyici | — | Karar anı, `clock_timestamp()` (0061) |

- İndeks: `(subject_type, subject_id, purpose, decision_seq DESC)` (0061'den önce `created_at DESC`). Güncel durum görünümü: `identity.v_consent_current` (her konu ve amaç için karar sırasına göre son satır).
- **Karar sırası (migration `0061_consent_decision_order.sql`; Codex 6 D6-01; BUS-02, DAT-01):**
  - Sorun: `created_at` transaction başıdır. Önce başlayıp kilidi sonra alan ret, gördüğü izinden daha eski görünüyordu; "son karar" ters dönebiliyordu (ve tersi).
  - `decision_seq` ve `decided_at` her eklemede `BEFORE INSERT` tetikleyicisiyle (`identity.consent_record_assign_order()`, `SECURITY DEFINER`, hiçbir role açık değil) yazılır. İstemcinin verdiği değer yok sayılır; ekle-yalnız tetikleyicisi iki sütunu da korur. Sıra, kilitler alındıktan sonraki ekleme sırasıdır. Aynı adresin kararları ortak kilit altında yazıldığı için bu sıra karar sırasıdır.
  - Ortak kilit: adres kilidi `consent-address:<adres>`. Bağlantıdan ret (`apply_marketing_withdrawal`), bekleme listesi onayı (`confirm_waitlist_marketing`) ve hesap ayarı (`PUT /v1/me/consents`) alır. Kilit sırası her yolda önce adres, sonra konu (`consent:<id>`); kilitlenme olmaz.
  - "Son karar" okuyan her yer `decision_seq` ile sıralar: `marketing_email_allowed`, `marketing_delivery_check` (onu çağırır), `apply_marketing_withdrawal`, `v_consent_current`, `platform.record_analytics`.
  - Bekleme listesi sınırı: `waitlist_entry.marketing_confirmed_seq`, onay kaydının sırası. "Onaydan sonraki kayıtlar" bu sırayla seçilir. CHECK: `marketing_confirmed_at` ile birlikte dolu ya da birlikte boş.
  - İYS kuyruğu (`due_iys_consents`) karar sırasıyla döner, adres başına yalnız en eski bekleyen kararı verir. Sonraki karar öncekinden önce gönderilmez; düşen (`failed`) karar yeniden denenir, sonraki onu bekler. İYS'ye giden zaman `decided_at`'tir.
  - Geçmiş kayıtlar (0061 öncesi) `created_at, id` sırasıyla numaralandı; o kayıtlarda `decided_at = created_at`.
  - Geri alma tanımları 0060'taki hâline döndürür; sıra sütunları kalkar.
  - Test: `migrations.int` (0061: sıralı onay–ret–onay; önce başlayıp sonra yazan ret ve onay iki yönde; İYS sırası ve zamanı; sıra alanlarının değişmezliği; adres kilidinin onayı ve bağlantıdan reti beklettiği; bekleme listesi sınırı; geri alma ve yeniden uygulama). `migrations.int` ACC-06: İYS'de adres başına tek bekleyen.
  - **Açık soru (D6):** Uzun süre düşen eski bir karar aynı adresin sonraki kararlarını bekletir. Belli sayıda denemeden sonra panelde (A-14 / İYS) elle karar mı verilsin, yoksa yeni karar eskisini geçersiz mi kılsın? İYS'nin kendi sıralama kuralı doğrulanamadı **[HUKUK-UZMAN]**.
- `app_api` ve `app_admin` yalnız `INSERT` ve `SELECT` alır; `UPDATE`/`DELETE` yok (§16).
- **Uygulama (ACC-06, 16.12.2026): migration `0041_consents.sql`.** Ekle-yalnız tetikleyicisi `identity.consent_record_guard()` ile değişti: silme ve satır değişikliği hâlâ reddedilir (sahip için de); tek istisna pazarlama satırının İYS durumudur ve yalnız ileri gider (`pending`/`failed` → `synced`/`failed`/`not_applicable`; `synced` ise `iys_synced_at` dolu). worker'ın tabloya yetkisi yoktur; `identity.due_iys_consents(integer)` (bekleyen pazarlama satırları ve adres, eskiden yeniye; hesabı silinmiş konunun satırını `not_applicable` yapar), `identity.mark_iys_consents(uuid[], text)` ve `identity.marketing_email_allowed(text)` (gönderim anı: etkin hesap ve güncel pazarlama rızası `granted`; 0058'den beri adresin hesap ve onaylı bekleme listesi kararları arasında en son karar) fonksiyonlarını çalıştırır. Kısmi indeks: `consent_record_iys_due_idx (created_at, id)` bekleyen pazarlama satırlarında.
- **Uygulama (G-26, G-28; 25.12.2026): migration `0087_marketing_consent_ops.sql`.** `source_ref` (`şablon:YYYY-AA-GG`): bağlantıyla yazılan reddin hangi iletiden geldiği; adres, kişi ve ileti kimliği taşımaz, değişmez. Aynı değer bağlantı satırında `message_ref` olarak durur.

##### `identity.iys_case` (0087; G-26, sahip kararı 19)
İYS'nin geri çevirdiği kararın deneme sayısı ve elle çözümü. Satır ilk retle açılır.
- `consent_id` (PK, FK `consent_record`), `attempts` (0–5), `last_attempt_at`; geçersiz sayma talebi `void_requested_by_admin_id`, `void_requested_at`, `void_reason` (üçü birlikte); onay `voided_by_admin_id`, `voided_at`. CHECK: onaylayan isteyen olamaz (BUS-01).
- `identity.mark_iys_consents(ids, 'failed')` İYS'nin satırı geri çevirdiği denemeyi sayar. `'unreachable'` (bağlantı ya da parti hatası) satırı `failed` yapar ama saymaz: bir kesinti kararları elle çözüme düşürmez.
- Beşinci retten sonra `due_iys_consents` o adresi atlar: karar ve aynı adresin sonraki kararları bekler.
- `identity.admin_iys_command(session, consent, kind, reason, …)`: `retry` (sayaç sıfırlanır, açık talep kapanır), `request_void`, `approve_void` (başka bir yönetici; karar `not_applicable` olur, İYS'ye gitmez), `reject_void`. Hepsi `admin` rolü, son 5 dakikada yeniden doğrulama, 10–500 karakter gerekçe ve denetim kaydı ister. Kişinin bizdeki izni değişmez **[HUKUK-UZMAN]**.
- `identity.admin_marketing_lookup(session, email, …)`: tam adresle son 20 karar, geçerli izin ve bekleyen onay bağlantısının süresi. Adres maskeli döner; bulunamayan adres de denetim kaydına (maskeli) yazılır.

##### `identity.saved_origin` (PRD: SavedOrigin)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `user_id` | `uuid` | ✗ | — | FK `app_user` `CASCADE` | — |
| `label` | `text` | ✗ | — | `char_length BETWEEN 1 AND 30` | "Ev", "İş" |
| `origin_cell_id` | `bigint` | ✗ | — | `CHECK (((origin_cell_id >> 52) & 15) = 8 AND ((origin_cell_id >> 59) & 15) = 1)` | H3 çözünürlük 8 hücresi (§6); ham koordinat yok |
| `district_id` | `uuid` | ✓ | — | FK `geo.district` (izinli) | İlçe adıyla seçildiyse |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |

- Kullanıcı başına en fazla 3 kayıt (RAD-02 AC3): uygulama kontrolü + `BEFORE INSERT` trigger'ı `app_user` satırını `FOR UPDATE` kilitleyip sayar.
- `UNIQUE (user_id, label)`.
- **Uygulama notu (13.12.2026, GEO-01, `0009_geo_origins.sql`):**
  - Sınır yalnız tetikleyicide (`identity.enforce_saved_origin_limit`, `SECURITY DEFINER`; ihlalde `23514`, kısıt adı `saved_origin_limit_ck`); ayrı uygulama sayımı yok, API hatayı 409'a eşler. Kilit `FOR NO KEY UPDATE` (başka tabloların yabancı anahtar kontrollerini bekletmez); eşzamanlı 6 eklemede tam 3 satır testte doğrulandı.
  - Etiket kısıtı: 1–30 karakter, kenar boşluğu yok, denetim ve görünmeyen yön karakteri yok.
  - `district_id` ilçe adıyla seçimde o ilçe; noktayla seçimde kapsama kontrolünün bulduğu ilçe (yanıttaki `districtName` için). Hücreden kaba olduğundan konum bilgisi eklemez.
  - Satır düzeyi güvenlik açık; politika `saved_origin_owner` (`app_api`, `FOR ALL`, bağlamdaki kullanıcı). Ham koordinat sütunu yok (testte sütun listesi sabitlendi).

##### `identity.admin_user`, `identity.admin_role_assignment`, `identity.admin_role_change_request`, `identity.admin_session` (PRD: AdminUser)

Admin kullanıcıları son kullanıcı tablosundan ayrıdır (PRD Ek A.9).

| Tablo.Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `admin_user.id` | `uuid` | ✗ | v7 | PK | — |
| `.idp_issuer`, `.idp_subject` | `text` | ✗ | — | `UNIQUE (idp_issuer, idp_subject)` | SSO kimliği; kişi başına tek hesap (ortak hesap yok) |
| `.email` | `text` | ✗ | — | — | İş e-postası |
| `.display_name` | `text` | ✗ | — | `≤ 80` | — |
| `.status` | `text` | ✗ | `'active'` | `CHECK IN ('active','disabled')` | Admin satırı **silinmez** (denetim izi) |
| `.disabled_at`, `.disabled_reason` | — | ✓ | — | — | — |
| `.last_login_at`, `.created_at` | `timestamptz` | ✓/✗ | — | — | — |
| `admin_role_assignment.id` | `uuid` | ✗ | v7 | PK | — |
| `.admin_user_id` | `uuid` | ✗ | — | FK | — |
| `.role` | `text` | ✗ | — | `CHECK IN ('ops_editor','ops_verifier','moderator','support','admin')` | PRD §10 |
| `.granted_via_request_id` | `uuid` | ✓ | — | FK `admin_role_change_request` | İlk kurulum dışında NOT NULL (uygulama) |
| `.granted_at`, `.revoked_at` | `timestamptz` | ✗/✓ | — | — | — |
| `.revoked_via_request_id` | `uuid` | ✓ | — | FK | — |
| `admin_role_change_request.id` | `uuid` | ✗ | v7 | PK | — |
| `.target_admin_id` | `uuid` | ✗ | — | FK | — |
| `.action` | `text` | ✗ | — | `CHECK IN ('grant','revoke')` | — |
| `.role` | `text` | ✗ | — | Aynı rol listesi | — |
| `.requested_by_admin_id` | `uuid` | ✗ | — | FK; `CHECK (action = 'revoke' OR requested_by_admin_id <> target_admin_id)` | Kendine rol veremez (AZ-05) |
| `.approved_by_admin_id` | `uuid` | ✓ | — | FK; `CHECK (approved_by_admin_id IS NULL OR (approved_by_admin_id <> requested_by_admin_id AND approved_by_admin_id <> target_admin_id))` | İkinci admin onayı |
| `.status` | `text` | ✗ | `'pending'` | `CHECK IN ('pending','approved','rejected','cancelled','expired')`; `CHECK (status <> 'approved' OR action = 'revoke' OR approved_by_admin_id IS NOT NULL)` | Rol **alma** güvenli yöndür; tek admin yapabilir |
| `.reason` | `text` | ✗ | — | `char_length BETWEEN 10 AND 500` | — |
| `.created_at`, `.decided_at`, `.expires_at` | `timestamptz` | ✗/✓/✗ | — | `expires_at = created_at + 72 saat` | — |
| `admin_session.id` | `uuid` | ✗ | v7 | PK | — |
| `.token_hash` | `bytea` | ✗ | — | `UNIQUE` | — |
| `.admin_user_id` | `uuid` | ✗ | — | FK `CASCADE` | — |
| `.amr` | `text[]` | ✗ | — | `CHECK (cardinality(amr) > 0)` | SSO'dan gelen kimlik doğrulama yöntemleri; MFA kanıtı (AUT-01) |
| `.created_at`, `.last_seen_at` | `timestamptz` | ✗ | `now()` | — | — |
| `.idle_expires_at` | `timestamptz` | ✗ | — | — | Son kullanım + 30 dk |
| `.absolute_expires_at` | `timestamptz` | ✗ | — | `CHECK (absolute_expires_at <= created_at + interval '8 hours')` | PRD oturum modeli |
| `.last_reauth_at` | `timestamptz` | ✓ | — | — | Hassas işlemde yeniden doğrulama (ADM-07 AC2) |
| `.revoked_at`, `.revoke_reason` | — | ✓ | — | — | Rol düşürmede aynı transaction'da iptal (SES-04, ADM-07 AC4) |

- `UNIQUE (admin_user_id, role) WHERE revoked_at IS NULL`.
- İlk admin (bootstrap) yalnız belgelenmiş bir "break-glass" prosedürüyle ve denetim kaydıyla eklenir (§18).
- **Uygulama (ADM-07, 20.12.2026): migration `0062_admin_roles.sql`.** Tanımdan sapmalar ve kurallar:
  - **Sözleşme esas (EKSIKLER karar 17):** rol verme de alma da ikinci bir admin onaylayana kadar etkili olmaz. Yukarıdaki "rol alma güvenli yöndür; tek admin yapabilir" önerisi uygulanmadı: tek admin diğer adminleri düşürüp tek söz sahibi olamasın. Bu yüzden `approved_by_admin_id` yerine `decided_by_admin_id` (onay ve ret), ayrıca `decision_note` (≤ 500) ve `version` var.
  - Kendine talep iki yönde de yasak: `CHECK (requested_by_admin_id <> target_admin_id)`. Karar veren isteyen ve hedeften farklı (`four_eyes_ck`). Onaylanan ya da reddedilen talepte karar veren dolu, bekleyende `decided_at` boş (`decision_ck`). Aynı kişi ve rol için tek bekleyen talep (kısmi benzersiz indeks).
  - Talep 72 saat geçerli; ayrı zamanlanmış iş yok, süresi geçen bekleyen talep her listeleme ve kararda `identity.admin_role_requests_expire()` ile `expired` olur. Talep satırı silinmez ve karar bir kez verilir (tetikleyici; `TRUNCATE` de engelli).
  - `admin_user.version` (iyimser kilit): devre dışı bırakma ve rol kararı sürümle yapılır; eski sürüm `version-conflict` alır.
  - Yazma yalnız migrator sahipli `SECURITY DEFINER` fonksiyonlarla: `admin_role_request`, `admin_role_decide`, `admin_deactivate`. Aktör istemcinin söylediği kimlikten değil oturumdan çözülür (`admin_actor_from_session`: oturum açık, kişi etkin, `admin` rolü var, onayda ve devre dışı bırakmada son 5 dakikada yeniden doğrulama). Ret yeniden doğrulama istemez (güvenli yön). `app_admin` tablolara doğrudan yazamaz.
  - Eşzamanlılık (BUS-02): karar ve devre dışı bırakma `admin_role_assignment` tablosunu `SHARE ROW EXCLUSIVE` kilitler ve kilitten sonra aktörün `admin` rolünü yeniden denetler. İki adminin aynı anda birbirinin admin rolünü alması böylece en çok birinde başarır (migrations.int yarış testi).
  - **Son admin kuralı:** son etkin admin admin rolünden çıkarılamaz ve devre dışı bırakılamaz (`last-admin`). Admin rolündeki kişi doğrudan devre dışı bırakılmaz; önce talep ve onayla admin rolü alınır (`invalid-state:target_is_admin`).
  - **Break-glass:** `identity.admin_bootstrap_grant` etkin admin sayısı ikiden azken çalışır (0060'ta "hiç admin yokken" idi). Dört göz ancak iki admin varken mümkün olduğundan ilk iki admin operatör komutuyla (`apps/api/src/cli/admin-grant.ts`) ve denetim kaydıyla açılır; sonrası yalnız talep ve onayla.
  - Rol düşünce ya da kişi devre dışı kalınca açık oturumlar aynı transaction'da kapanır (SES-04). Denetim kaydı işlemle aynı transaction'da fonksiyonun içinde yazılır; e-posta yazılmaz (LOG-01, LOG-02).
  - `app_admin` `platform.audit_log` tablosunu okur (A-17); değiştiremez ve silemez (0003 tetikleyicileri).

##### `identity.admin_local_credential`, `identity.admin_totp`, `identity.admin_password_attempt` (ADM-07; şifreli giriş)

Yönetim panelinde kullanıcı adı + şifre girişi (sahip kararı 21.12.2026; akış [43-api.md](43-api.md) §10). Migration `0064_admin_password_login.sql`. Yerel hesap ayrı bir tablo değildir: `admin_user` satırıdır ve `idp_issuer = 'urn:travel:admin-local'` ile ayrılır; rol, oturum ve denetim kuralları SSO hesabıyla aynıdır.

| Tablo.Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `admin_local_credential.admin_user_id` | `uuid` | ✗ | — | PK; FK `admin_user` | Yalnız yerel hesaba eklenir (tetikleyici) |
| `.username` | `text` | ✗ | — | `UNIQUE`; `CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$')` | Küçük harf; `@` içermez, e-postayla karışmaz. Değişmez |
| `.password_hash` | `text` | ✗ | — | `≤ 200`; yalnız Argon2id PHC metni (`$argon2id$v=19$m=…,t=…,p=…$tuz$özet`) | Düz metin ya da başka özet yazılamaz (PWD-04) |
| `.password_changed_at` | `timestamptz` | ✗ | `now()` | `>= created_at`; yalnız ileri | Değişince oturumlar ve biletler kapanır |
| `.created_at` | `timestamptz` | ✗ | `now()` | — | Değişmez |
| `admin_totp.admin_user_id` | `uuid` | ✗ | — | PK; FK `admin_user` | Yalnız yerel hesaba; satır yalnız kod doğrulanınca yazılır |
| `.secret_enc` | `bytea` | ✗ | — | `octet_length BETWEEN 45 AND 128` | Sır AES-256-GCM ile şifreli: sürüm (1) + IV (12) + etiket (16) + şifreli sır. Değişmez |
| `.confirmed_at`, `.created_at` | `timestamptz` | ✗ | `now()` | — | Değişmez |
| `.last_step` | `bigint` | ✗ | — | `> 0`; yalnız ileri | Kabul edilen son TOTP adımı; kod yeniden kullanılamaz (AUT-01) |
| `admin_password_attempt.id` | `uuid` | ✗ | — | PK (uygulama v7 üretir) | Giriş bileti; **oturum değildir** |
| `.admin_user_id` | `uuid` | ✗ | — | FK `admin_user` | — |
| `.binding_hash` | `bytea` | ✗ | — | 32 bayt | Tarayıcıdaki `__Host-apwd` değerinin SHA-256 özeti; değişmez |
| `.stage` | `text` | ✗ | — | `CHECK IN ('totp','enroll')` | `enroll`: ilk giriş, doğrulayıcı kaydı |
| `.pending_secret_enc` | `bytea` | ✓ | — | Yalnız açık `enroll` biletinde dolu; 45–128 bayt | Kayıt tamamlanana kadar bekleyen şifreli sır; bilet bitince silinir |
| `.failed_count` | `smallint` | ✗ | `0` | `BETWEEN 0 AND 5`; tek tek artar; 5 olunca `status = 'failed'` | Yanlış kod sayacı (AUT-02) |
| `.status` | `text` | ✗ | `'pending'` | `CHECK IN ('pending','completed','failed')` | Biten bilet değişmez |
| `.created_at`, `.expires_at`, `.finished_at` | `timestamptz` | ✗/✗/✓ | `now()`/—/— | `expires_at <= created_at + 10 dk`; `finished_at` yalnız biten bilette | Süresi geçen bilet `completed` olamaz (tetikleyici) |

- `UNIQUE (email) WHERE idp_issuer = 'urn:travel:admin-local'` (`admin_user_local_email_uq`): yerel hesapta e-posta tektir, e-postayla giriş tek satır bulur. SSO hesabı aynı e-postayı taşıyabilir; iki hesap birleştirilmez.
- Dizinler: `admin_password_attempt (expires_at)` (saklama), `admin_password_attempt (admin_user_id) WHERE status = 'pending'`.
- **Şifre değişimi ve doğrulayıcı silme (AUT-04, SES-02):** `password_changed_at` değişince ya da `admin_totp` satırı silinince `identity.admin_local_auth_changed_revoke()` tetikleyicisi hesabın açık oturumlarını (`revoke_reason = 'security'`) ve bekleyen biletlerini aynı transaction'da kapatır. Yalnız özetin değişmesi (maliyet yükseltme) oturum kapatmaz.
- **Yetki (AZ-05):** `app_admin` şifre özetini okur ve yalnız `password_hash` sütununu yazar (başarılı girişte maliyet yükseltme); hesap açamaz, `username` ve `password_changed_at` değerini değiştiremez. Doğrulayıcıyı ekler ve yalnız `last_step` değerini ilerletir; sırrı değiştiremez, satırı silemez. Bileti açar ve yalnız `failed_count`, `status`, `finished_at`, `pending_secret_enc` sütunlarını yazar. Hesap açma, şifre değiştirme ve doğrulayıcı sıfırlama yalnız tablonun sahibiyle çalışan operatör komutundadır (`apps/api/src/cli/admin-local.ts`). `app_api` ve `app_worker` üç tabloyu da okuyamaz.
- **Saklama:** biten ya da süresi geçen bilet süresinden 1 gün sonra silinir (`platform.retention_step('admin_password_attempt', …)`; §15). Girişin kendisi denetim kaydında, başarısız deneme güvenlik olayında kalır.
- **Şifreleme anahtarı:** tabloda durmaz; admin sürecinin `ADMIN_PEPPER` değerinden türetilir. Değer değişirse saklanan sırlar açılamaz ve doğrulayıcılar operatör komutuyla sıfırlanır (anahtar sürümleme yok; [43-api.md](43-api.md) §10 "Açık soru").
- Geri alma: `0064` aşağı adımı üç tabloyu, tetikleyicileri ve dizini düşürür; saklama adımı 0063 durumuna döner. Yerel `admin_user` satırları kalır (satır silinmez) ama şifresiz oldukları için giriş yapamazlar.
- Test: `packages/db/test/migrations.int.test.ts` ("Şifreli admin girişi (0064 …)").

##### `identity.admin_password_reset`, `identity.admin_registration` (ADM-14; kayıt ve e-postayla şifre yenileme)

Panelden kayıt ve "şifremi unuttum" (21.12.2026; akış [43-api.md](43-api.md) §10 "Panelden kayıt ve e-postayla şifre yenileme"). Migration `0065_admin_register_and_reset.sql`. 0064'ün yerel hesabı üzerine kurulur; şifreli giriş, TOTP ve oturum değişmez.

| Tablo.Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `admin_password_reset.id` | `uuid` | ✗ | — | PK (uygulama v7 üretir) | Şifre yenileme bağlantısı |
| `.admin_user_id` | `uuid` | ✗ | — | FK `admin_user`; yalnız yerel hesap (tetikleyici) | SSO hesabına bu yoldan şifre eklenmez (AUT-04) |
| `.token_hash` | `bytea` | ✗ | — | `UNIQUE`; 32 bayt | Bağlantıdaki token'ın SHA-256 özeti; token'ın kendisi saklanmaz |
| `.status` | `text` | ✗ | `'pending'` | `CHECK IN ('pending','used','superseded')` | Biten satır değişmez |
| `.created_at`, `.expires_at`, `.finished_at` | `timestamptz` | ✗/✗/✓ | `now()`/—/— | `expires_at <= created_at + 30 dk`; `finished_at` yalnız biten satırda | Süresi geçen bağlantı `used` olamaz (tetikleyici); bağlama ve süre değişmez |
| `admin_registration.id` | `uuid` | ✗ | — | PK (uygulama v7 üretir) | Doğrulama bekleyen kayıt |
| `.token_hash` | `bytea` | ✗ | — | `UNIQUE`; 32 bayt | Doğrulama bağlantısının SHA-256 özeti |
| `.username` | `text` | ✗ | — | `CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$')` | `admin_local_credential.username` ile aynı kural; değişmez |
| `.email` | `text` | ✗ | — | küçük harf, 3–254; `UNIQUE WHERE status = 'pending'` | Adres başına tek bekleyen kayıt; değişmez |
| `.display_name` | `text` | ✗ | — | 1–80 karakter | Değişmez |
| `.password_hash` | `text` | ✓ | — | Yalnız Argon2id PHC metni; `(status = 'pending') = (password_hash IS NOT NULL)` | Şifre istek anında özetlenir; kayıt bitince özet silinir (tetikleyici; DAT-01) |
| `.status` | `text` | ✗ | `'pending'` | `CHECK IN ('pending','completed','superseded','conflict')` | `conflict`: kullanıcı adı ya da adres doğrulamadan önce alındı |
| `.admin_user_id` | `uuid` | ✓ | — | FK `admin_user`; `(status = 'completed') = (admin_user_id IS NOT NULL)` | Açılan hesap |
| `.created_at`, `.expires_at`, `.finished_at` | `timestamptz` | ✗/✗/✓ | `now()`/—/— | `expires_at <= created_at + 60 dk` | Süresi geçen kayıt `completed` olamaz (tetikleyici) |

- Dizinler: `admin_password_reset (admin_user_id) WHERE status = 'pending'` (tekil; hesap başına tek bekleyen bağlantı), `admin_registration (email) WHERE status = 'pending'` (tekil), iki tabloda `(expires_at)` (saklama).
- **Fonksiyonlar (migrator sahibi, `SECURITY DEFINER`, `search_path = pg_catalog`, yalnız `app_admin` çalıştırır):**
  - `identity.admin_reset_password(token_hash, password_hash) → uuid`: önce hesabı, sonra bağlantıyı kilitler; bağlantı bekleyen ve süresi geçmemişse ve hesap etkin yerel hesapsa bağlantıyı `used` yapar, öteki bekleyenleri kapatır, özeti ve `password_changed_at` değerini yazar (0064 tetikleyicisi oturumları ve biletleri aynı transaction'da kapatır). Aksi halde `NULL` (neden ayırt edilmez). TOTP'ye dokunmaz.
  - `identity.admin_complete_registration(token_hash) → (outcome, admin_id)`: bekleyen ve süresi geçmemiş kaydı kilitler; adres herhangi bir admin hesabında ya da kullanıcı adı alınmışsa kayıt `conflict` olur ve hesap açılmaz (eşzamanlı yarış da `unique_violation` ile aynı sonuca düşer); değilse rolsüz yerel `admin_user` (rastgele `idp_subject`) ve `admin_local_credential` satırlarını açar, kaydı `completed` yapar. Sonuç `completed`, `invalid` ya da `conflict`.
  - `identity.admin_enqueue_email(...) → boolean`: yalnız `admin_register_verify`, `admin_register_exists`, `admin_password_reset`, `admin_password_changed` şablonları ve `security` kategorisi. Bağlantılı iki şablonda zarf şifreli gizli yük ve 1–60 dakikalık süre zorunlu (`not_after` = yazma anı + süre, bağlantının bitişiyle aynı an), bildirimlerde ikisi de yasak. Alıcı serbest değildir: doğrulama bağlantısı yalnız bekleyen kaydın adresine, ötekiler yalnız bir `admin_user` adresine. Tekilleştirme anahtarı `admin-<tür>-<kimlik>`. `notifications.email_outbox` satırı ve `platform.outbox` `email.queued` olayı aynı transaction'da yazılır; aynı anahtar ikinci kez `false` döner, ikinci ileti yok.
- **Yetki (AZ-05):** `app_admin` bağlantı satırını okur, açar (`id`, `admin_user_id`, `token_hash`, `expires_at`) ve yalnız `status`, `finished_at` yazar (yeni istekte eskisini kapatmak için). Kayıtta `token_hash`, `display_name` ve `password_hash` sütunlarını okuyamaz; açar ve yalnız `status`, `finished_at` yazar. Hesap açamaz, `password_changed_at` yazamaz; `notifications.email_outbox` ve `platform.outbox` tablolarına doğrudan erişimi yoktur: bu işler yukarıdaki üç fonksiyondadır. `app_api` ve `app_worker` iki tabloyu ve üç fonksiyonu kullanamaz.
- **Saklama:** biten ya da süresi geçen bağlantı ve kayıt süresinden 1 gün sonra silinir (`platform.retention_step('admin_password_reset' | 'admin_registration', …)`; §15). Açılan hesap kalır; işlemin kendisi denetim kaydında (`backoffice.admin_password.reset`, `backoffice.admin_user.create`), başarısızlık güvenlik olayında.
- **Onay şifresi (0094; G-112):** `identity.admin_registration_password(token_hash)` yalnız geçerli bağlantının şifre özetini verir (yalnız `app_admin`); özet sütunu doğrudan okunamaz. Geri alma fonksiyonu düşürür.
- **İşletme başvurusu ve üyelik (0095; G-107, Karar 41; bayrak `business.enabled` kapalı):** `catalog.business_claim`, `catalog.business_claim_document`, `catalog.place_member`. Üç tabloda satır güvenliği politikasız açıktır ve hiçbir uygulama rolünün tablo yetkisi yoktur; bütün okuma ve yazma `SECURITY DEFINER` fonksiyonlardan geçer. `app_api` fonksiyonları aktörü oturum bağlamından alır. Tesis başına tek etkin sahip kısıttadır. `media.media` yükleyeni yönetici ya da kullanıcıdır (`uploader_kind`); `business_document` türü hiçbir zaman herkese açık olmaz. `app_admin` gönderim kutusuna artık `business.claim_decided`, `business.claim_disputed` ve `business.access_ended` da yazar. Ayrıntı: [58](58-firma-paneli.md)
- **İşletme önerileri (0096; G-107):** `catalog.business_change` (tür `info`, `photo`, `document`; durum `pending`, `accepted`, `rejected`, `withdrawn`). Tabloya hiçbir uygulama rolü doğrudan erişemez. Üye fonksiyonları (`my_business_place`, `my_business_changes`, `business_propose_info`, `business_propose_file`, `business_withdraw_change` ...) üyeliği ve rolü kendileri denetler; üye olmayan ile olmayan tesis aynı `P0002` yanıtını alır. Karar `admin_decide_business_change` ile; saklama adımı `business_change`. Kişisel veri dışa aktarma belgesi 5. sürüme çıktı (`businessChanges`).
- Geri alma: `0065` aşağı adımı iki tabloyu, üç fonksiyonu ve tetikleyicileri düşürür; saklama adımı 0064 durumuna döner. Kuyrukta bekleyen admin e-postaları şablonsuz kalır ve gönderilmez. Kayıtla açılmış hesaplar kalır (satır silinmez).
- Test: `packages/db/test/migrations.int.test.ts` ("Panel kaydı ve şifre yenileme (0065 …)").

##### `identity.admin_phone`, `identity.admin_phone_challenge` (ADM-15; panelde telefonla giriş)

Telefonla giriş (21.12.2026; G-104, Karar 31; akış [43-api.md](43-api.md) §10 "Panelde telefonla giriş"). Migration `0066_admin_phone_login.sql`. Telefon şifrenin yerine geçen birinci adımdır: doğru SMS kodu 0064'ün giriş biletini açar; oturum yine doğrulayıcı koduyla (TOTP) açılır (AUT-01).

| Tablo.Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `admin_phone.admin_user_id` | `uuid` | ✗ | — | PK; FK `admin_user`; yalnız yerel hesap (tetikleyici) | Hesap başına bir numara; sahip değişmez |
| `.phone_e164` | `text` | ✗ | — | `UNIQUE`; `~ '^\+[1-9][0-9]{7,14}$'` | Numara başına bir hesap |
| `.verified_at`, `.created_at` | `timestamptz` | ✗ | `now()` | — | Operatör komutu bağladığında doğrulanmış sayılır |
| `admin_phone_challenge.id` | `uuid` | ✗ | — | PK (uygulama v7 üretir) | Kod HMAC'inin bağlamı |
| `.admin_user_id` | `uuid` | ✗ | — | FK `admin_user`; yalnız numarası bağlı hesaba (tetikleyici) | — |
| `.challenge_hash` | `bytea` | ✗ | — | `UNIQUE`; 32 bayt | İstemcideki challenge'ın SHA-256 özeti |
| `.code_hash` | `bytea` | ✗ | — | 32 bayt | 6 haneli kodun HMAC'i (anahtar api-admin'de); kod saklanmaz |
| `.failed_count` | `smallint` | ✗ | `0` | 0–5; yalnız +1; `failed_count < 5 OR status = 'failed'` | 5. yanlış girişimi bitirir |
| `.status` | `text` | ✗ | `'pending'` | `CHECK IN ('pending','completed','failed','superseded')` | Biten satır değişmez |
| `.created_at`, `.expires_at`, `.finished_at` | `timestamptz` | ✗/✗/✓ | `now()`/—/— | `expires_at <= created_at + 5 dk`; `finished_at` yalnız biten satırda | Süresi geçen girişim `completed` olamaz (tetikleyici); bağlama ve süre değişmez |
| `admin_password_attempt.first_factor` | `text` | ✗ | `'pwd'` | `CHECK IN ('pwd','sms')`; değişmez | Bilet şifreyle mi telefonla mı açıldı; oturumun `amr` değeri buradan (`pwd`+`otp` ya da `sms`+`otp`) |

- Dizinler: `admin_phone_challenge (admin_user_id) WHERE status = 'pending'` (tekil; hesap başına tek bekleyen girişim, yeni istek eskisini `superseded` yapar), `(expires_at)` (saklama).
- Numara değişince ya da silinince bekleyen girişim aynı transaction'da `failed` olur (tetikleyici `admin_phone_changed_close`).
- **Fonksiyon (migrator sahibi, `SECURITY DEFINER`, `search_path = pg_catalog`, yalnız `app_admin` çalıştırır):** `identity.admin_enqueue_sms(id, challenge_id, ciphertext, wrapped_dek, key_version, request_id, traceparent)`: girişim bekleyen ve süresi geçmemiş, hesap etkin ve numarası bağlıysa `notifications.sms_outbox` satırını (alıcı hesaba bağlı numara, tek şablon `admin_login_code`, `payload = {validMinutes}`, `not_after` = girişimin bitişi) ve `platform.outbox` `sms.queued` olayını aynı transaction'da yazar; değilse `55000` (alıcı çağırandan alınmaz).
- **Yetki (AZ-05):** `app_admin` numarayı yalnız okur (bağlamayı operatör komutu yapar: `admin-local set-phone` / `clear-phone`, migrator rolü, denetim kaydı maskeli numarayla). Girişimi okur, açar (`id`, `admin_user_id`, `challenge_hash`, `code_hash`, `expires_at`) ve yalnız `failed_count`, `status`, `finished_at` yazar; bilette `first_factor` yazar. `notifications.sms_outbox` ve `platform.outbox` tablolarına doğrudan erişimi yoktur. `app_api` ve `app_worker` iki tabloyu ve fonksiyonu kullanamaz.
- **Saklama:** biten ya da süresi geçen girişim süresinden 1 gün sonra silinir (`platform.retention_step('admin_phone_challenge', …)`; §15). Numara kalır. Giriş denetim kaydında (`backoffice.admin_session.login`, `method: phone`), başarısızlık güvenlik olayında (`auth.admin_phone.failed`, numara yalnız HMAC).
- Geri alma: `0066` aşağı adımı iki tabloyu, SMS kutusunu, fonksiyonu, tetikleyicileri ve `first_factor` sütununu düşürür (telefonla açılmış bekleyen bilet kapanır); saklama adımı 0065 durumuna döner.
- Test: `packages/db/test/migrations.int.test.ts` ("Panelde telefonla giriş (0066 …)").

##### `platform.login_provider` (ADM-16 Faz A; giriş sağlayıcılarının panelden girilen ayarı; 21.12.2026)

Migration `0067_login_provider.sql`. Üç sabit satır (`google`, `apple`, `sms`); migration açar, uygulama ekleyemez ve silemez. Akış: [43-api.md](43-api.md) §10 "Giriş sağlayıcılarının anahtarları panelden".

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `provider` | `text` | ✗ | — | PK; `google`, `apple`, `sms`; değişmez (tetikleyici) | — |
| `enabled` | `boolean` | ✗ | `false` | açıksa zarf dolu | — |
| `settings` | `jsonb` | ✗ | `{}` | nesne, ≤ 2048 bayt | Yalnız gizli olmayan alanlar |
| `secret_ciphertext`, `secret_wrapped_dek`, `secret_key_version` | `bytea`/`bytea`/`integer` | ✓ | — | üçü birlikte; ≤ 8192 / 256 bayt | Gizli alanların JSON'u (zarf; `INTEGRATION_SECRET_KEK`, amaç `login_provider.secret`, AAD `platform.login_provider\|<sağlayıcı>\|<sürüm>`) |
| `secret_hints` | `jsonb` | ✗ | `{}` | nesne, ≤ 512 bayt | Kayıtlı gizli alanların adları ve kısa ipucu |
| `version` | `integer` | ✗ | `1` | ≥ 1; her yazmada tam bir artar (tetikleyici) | İyimser kilit; AAD'nin parçası |
| `updated_by`, `updated_at` | `uuid`/`timestamptz` | ✓ | — | ikisi birlikte; `admin_user` FK | — |

- **Fonksiyonlar (migrator sahibi, `SECURITY DEFINER`, `search_path = pg_catalog`):** `platform.sms_provider_config()` yalnız SMS satırını döner (yalnız `app_worker`); `identity.admin_enqueue_test_sms(id, session_id, request_id, traceparent)` aktörü oturumdan çözer (admin rolü, son 5 dakikada yeniden doğrulama), alıcıyı hesaba bağlı numaradan alır (yoksa `55000 phone-missing`) ve `notifications.sms_outbox` satırını (`admin_provider_test`, gizli yük yok, 10 dk) ile `sms.queued` olayını yazar (yalnız `app_admin`).
- **Yetki (AZ-05):** `app_admin` tabloyu okur ve `provider` dışındaki sütunları yazar; ekleyemez, silemez. `app_worker` tabloya erişemez (Google ve Apple sırları görünmez). `app_api` hiçbirini kullanamaz.
- SMS kutusunun şablon kısıtı ikinci değeri alır: `admin_provider_test` / `1`, yalnız gizli yüksüz.
- Geri alma: `0067` aşağı adımı deneme SMS satırlarını siler, şablon kısıtını eski hâline döndürür, fonksiyonları, tetikleyiciyi ve tabloyu düşürür.
- Test: `packages/db/test/migrations.int.test.ts` ("Giriş sağlayıcıları (0067 …)").

##### `identity.admin_social_attempt`, `identity.admin_external_identity` (ADM-16 Faz B; panelde Google ve Apple ile giriş; 21.12.2026)

Migration `0068_admin_social_login.sql`. Google ya da Apple şifrenin yerine geçen birinci adımdır; doğrulanmış kimlik yalnız 0064'ün giriş biletini verir. Akış: [43-api.md](43-api.md) §10 "Panelde Google ve Apple ile giriş".

`identity.admin_social_attempt` (sağlayıcıya gidiş):

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | — | PK (uuidv7) | Girişim çerezindeki kimlik |
| `provider` | `text` | ✗ | — | `google`, `apple` | — |
| `state_hash`, `binding_hash`, `nonce_hash` | `bytea` | ✗ | — | 32 bayt; `state_hash` UNIQUE | Yalnız SHA-256 özetleri (TOK-03) |
| `status` | `text` | ✗ | `started` | `started` → `exchanged` → (Apple: `verified` →) `completed`; her adımdan `failed` (tetikleyici) | Tek yönlü |
| `issuer`, `subject`, `email`, `email_verified`, `handoff_hash`, `handoff_expires_at` | çeşitli | ✓ | — | yalnız `verified` durumunda dolu (`email` isteğe bağlı); `verified` yalnız Apple; devir ≤ 2 dakika | Apple dönüşünde doğrulanan kimlik ve devir kodunun özeti; bitince silinir |
| `created_at`, `expires_at`, `finished_at` | `timestamptz` | ✗/✗/✓ | `now()` | `expires_at` ≤ `created_at` + 10 dk; `finished_at` yalnız son durumda | Süresi geçen girişim ilerlemez |

`identity.admin_external_identity` (sağlayıcı kimliği ↔ yerel admin hesabı):

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `provider`, `issuer`, `subject` | `text` | ✗ | — | PK; `google`, `apple` | Eşleştirme yalnız bu üçüyle |
| `admin_user_id` | `uuid` | ✗ | — | `admin_user` FK; UNIQUE (`admin_user_id`, `provider`); yalnız yerel hesap (tetikleyici) | Hesap başına sağlayıcı başına bir bağ |
| `email` | `text` | ✓ | — | 3–254 | Bağ kurulurken sağlayıcının bildirdiği adres; yalnız maskeli gösterilir |
| `linked_at`, `last_login_at` | `timestamptz` | ✗/✓ | `now()` | bağ değişmez; `last_login_at` yalnız ileri | — |

- `identity.admin_password_attempt.first_factor` iki değer daha alır: `google`, `apple` (oturumun `amr` değeri buradan).
- **Yetki (AZ-05):** `app_admin` girişimi okur, yalnız `id`, `provider`, özetler ve `expires_at` ile ekler, yalnız durum ve sonuç sütunlarını günceller, silemez; bağı okur, ekler, siler (kişinin kendi bağı), yalnız `last_login_at`'ı günceller. `app_worker` ve `app_api` iki tabloyu da göremez.
- **Saklama:** `platform.retention_step('admin_social_attempt', n)` süresinden 1 gün sonra siler (adım 28; 0066 adımı `retention_step_0066` adıyla iç çağrı).
- Geri alma: `0068` aşağı adımı Google / Apple ile açılmış biletleri siler, birinci adım kısıtını ve saklama adımını 0067 durumuna döndürür, tetikleyicileri ve tabloları düşürür.
- Test: `packages/db/test/migrations.int.test.ts` ("Panelde Google ve Apple ile giriş (0068 …)").

##### Arka plan işleri, gönderimler ve raporlar (ADM-10; 0063, 0069, 0070, 0071; 23.12.2026)

Panel kuyruklara (Valkey) bağlanmaz ve gönderim ile analitik tablolarını okuyamaz. Worker durumu veritabanına yazar, panelin komutunu veritabanından alır. Uçlar: [43-api.md](43-api.md) §10 "Sistem durumu, gönderimler ve raporlar".

| Tablo (0063) | İçerik | Yazan | Saklama |
| --- | --- | --- | --- |
| `platform.job_run` | Her iş denemesi: kuyruk, iş kimliği, tetikleyici (`schedule`, `event`, `manual`), deneme, sonuç (`ok`, `retry`, `dead`), hata kodu, süre. İş verisi ve hata metni yazılmaz (LOG-02) | worker (`record_job_run`) | 30 gün |
| `platform.queue_state` | Kuyruk başına bekleyen, çalışan, gecikmeli, ölü iş; duraklatma; sıradaki zamanlanmış çalışma; tüketici var mı; okunduğu an | worker (`record_job_snapshot`, 30 saniyede bir) | Son durum |
| `platform.service_heartbeat` | api ve worker kopyalarının nabzı | api, worker | 1 gün |
| `platform.job_command` | Panel komutu: duraklat, sürdür, şimdi çalıştır, ölü işleri yeniden dene, tek işi yeniden dene; gerekçe, isteyen, sonuç kodu | `admin_job_command` (panel), `claim_job_command` ve `finish_job_command` (worker) | Silinmez |

- **0069:** Valkey okunamadığında worker yalnız "hazır değil" nabzı yazar; kuyruk satırları son okunan anla kalır ve panel bilginin eskidiğini gösterir (EXC-01).
- **0070:** `mask_email`, `mask_phone`, `admin_delivery_summary`, `admin_email_deliveries`, `admin_sms_deliveries`, `admin_iys_deliveries`. Alıcı fonksiyonun içinde maskelenir; konu, metin, kod, çıkma bağlantısı ve sağlayıcı kimliği dönmez.
- **0087:** `admin_push_deliveries` geldi; `admin_iys_deliveries` deneme sayısını, elle çözüm bekleyeni, bekleyen sonraki karar sayısını, ileti referansını ve açık talebi de döner (`held` süzgeci, tek kayıt için `id`); `admin_delivery_summary` elle çözüm bekleyen karar sayısını verir.
- **0071:** `admin_north_star`, `admin_analytics_counters`, `admin_analytics_consented`, `admin_search_demand`. Yalnız toplu sayı; üçten az araması olan değer `other` satırında toplanır, `other` da üçten azsa yazılmaz (DAT-01).
- **Yetki (AZ-05):** fonksiyonların hepsi migrator sahipli `SECURITY DEFINER`; 0070 ve 0071 fonksiyonlarını yalnız `app_admin` çağırır (`mask_*` hiçbir role açık değil).
- Geri alma: 0069 aşağı adımı 0063'ün fonksiyonuna döner; 0070 ve 0071 fonksiyonlarını (0070 ayrıca indeksini) düşürür.
- Test: `packages/db/test/migrations.int.test.ts` (0063, 0069, 0070, 0071).

##### Tesis girişi, belge, medya ve dört göz (ADM-01, ADM-02, ADM-03, G-29; 0072; 24.12.2026)

- **Tablolar:** `catalog.place_draft`, `catalog.revision` (§3.4); `media.media` için `upload_expires_at`, `uploaded_at`, `files_removed_at`. `catalog.place`'e `field_sources`, kapora ve iptal şartı alanları.
- **Yetki (AZ-05, BUS-01):** `app_admin` yalnız taslağın içerik sütunlarını günceller; yayın tablolarına, revizyona, belgeye ve fiyata doğrudan yazamaz. Bu yazmalar migrator sahipli `SECURITY DEFINER` fonksiyonlardandır (`catalog.admin_create_place`, `admin_submit_revision`, `admin_decide_revision` (onay, ret, geri çekme), `admin_verify_license`, `admin_add_price`, `admin_retract_price`, `admin_unpublish_place`): fonksiyon oturumu ve rolü kendisi denetler, kişiyi istekten değil oturumdan alır.
- **Olaylar:** `app_admin` gönderim kutusuna yalnız `place.published`, `place.unpublished`, `place.location_changed` ve `media.uploaded` yazar; başka olay tetikleyicide 42501 ile düşer (`platform.trg_outbox_admin_event`).
- **`platform.idempotency_key` satır güvenliği (G-29):** `app_admin` yalnız `actor_kind = 'admin'` satırını görür ve yazar; istemci süreci admin satırını göremez.
- **Geri alma:** aşağı adım tabloları, fonksiyonları ve sütunları düşürür; örnek veri yüklüyken de çalışır (testte). **Veri kaybı:** emekliye ayrılmış iletişim satırlarını siler ve onlara bağlı dış bağlantı satırları da silinir (`ON DELETE CASCADE`, 0007). Canlı veride geri almadan önce yedek alınır.
- Test: `packages/db/test/migrations.int.test.ts` (0072).

##### Güvenlik incelemesi düzeltmeleri (G-110; 0073; 24.12.2026)

- **Belge dört gözü (BUS-01):** `catalog.place_draft.license_editor_ids` (§3.4); `catalog.admin_verify_license` listedeki herkesi reddeder.
- **Rol talebi (AZ-05, SES-02):** `identity.admin_role_decide` talebi açanın hâlâ etkin admin olmasını ister (`invalid-state:requester_not_admin`); rol verilince hedefin açık oturumları `role_changed` nedeniyle kapanır.
- **Denetim kaydı (LOG-01, LOG-02):** `identity.admin_audit` güvenilen vekilin bildirdiği adresi (`travel.declared_ip` işlem ayarı) `declared_ip` sütununa yazar; gerekçedeki e-posta ve telefon `platform.scrub_reason` ile maskelenir. Eski satırlar değişmez kayıt olduğu için düzeltilmedi.
- **Kuyruk komutu (AZ-05):** `platform.claim_job_command` adminliği düşen kişinin bekleyen komutunu uygulamaz, `expired` yapar.
- **Talep haritası (DAT-01):** `platform.admin_search_demand` eşiği arama değil, ayrı kişi sayar.
- **Bildirim (BUS-05):** `trips.notice_poll_is_open(uuid)`; geç işlenen olay kapanmış oylamayı duyurmaz.
- Test: `packages/db/test/migrations.int.test.ts` (0073).

##### Kalan panel dilimlerinin güvenlik incelemesi (G-122; 0084; 25.12.2026)

- **İzinli alan adı (EXT-01, BUS-01):** `outbound.allowed_domain.channel` ve `purpose = 'channel'`. `outbound.match_domain` en uzun eşleşmeye bakar: iptal edilmiş alt alan adı, onaylı üst alan adıyla açılmaz. `allowed_domain_suffix_ck` herkese açık uzantıyı (`com.tr`) yasaklar. WhatsApp ve Instagram adresi elle eklenemez (`precondition:link_channel_domain`).
- **Dört göz (AZ-05):** `identity.admin_still_has_role(kişi, roller)`; `outbound.admin_decide_domain` ve `catalog.admin_decide_revision` onayda isteyenin rolünü yeniden arar (`invalid-state:requester_not_active`).
- **Yeniden doğrulama (SES-03):** `outbound.admin_update_partner` takip parametresi değişince, `identity.admin_create_beta_invite` her zaman ister.
- **Uyarılar (LOG-03, RES-01):** `catalog.report_alert` sütunları `mail_ids`, `claimed_at`, `tries`, `delivered_at`. `catalog.claim_report_alerts(bildirim, iletiler)` belge bildiriminde 15 dakikada bir ileti yazdırır, hiç gitmeyen uyarıyı artan aralıkla yeniden verir. Görünümdeki durum: `sent`, `sending`, `failed`.
- **Davet ve silme iletisi (BUS-05):** `identity.confirm_waitlist_invite(kod)` (eski `waitlist_invite_is_live` kalktı), `identity.return_waitlist_invite(kayıt)`, `identity.deletion_notice_is_live(talep)`.
- **Maske (LOG-02):** `platform.scrub_reason` jeton, IBAN ve 32 karakterden uzun anahtarı da maskeler (UUID kalır); ayar, sıralama, fiyat, devre kesici, davet notu, hak notu, arama metni ve resmî yazı numarası bu fonksiyondan geçer. Eski satırlar bir kez temizlendi.
- Test: `packages/db/test/migrations.int.test.ts` (0084).

##### Tazelik panosu ve haftalık özet (ADM-04, G-36; 0074; 24.12.2026)

- **Tek kaynak:** `catalog.v_freshness`, tesis ve alan başına tek satır: `place_id`, `region_id`, `category`, `place_status`, `field`, `last_verified_at`, `due_at`, `hard_deadline_at`, `state` (`overdue`, `due_soon`, `fresh`), `record_count`, `refreshed_in_draft`. Süreler PRD Ek A.6; `due_soon` son 14 gün. Pano, tesis listesindeki "Güncellik", genel bakıştaki sayı (`platform.admin_overview`) ve haftalık özet aynı satırları okur.
- **Ne ölçülür:** yayına çıkmış tesiste yayındaki bilgi, hiç yayımlanmamışta taslak; arşivlenen tesis dışarıda. Taslakta yenilenmiş ama onaylanmamış bilgi satırı düşürmez, `refreshed_in_draft` ile işaretlenir.
- **Fotoğraf:** `catalog.admin_review_photos(oturum, tesis, istek, adres)` tesisin hazır fotoğraflarının `media.review_due_at` gününü bir yıl ileri alır ve `catalog.photo.review` kaydı yazar; yalnız `ops_editor` ve `ops_verifier`.
- **Haftalık özet:** `catalog.freshness_digest()` yalnız bölge ve alan başına sayı döner; `identity.admin_digest_recipients()` etkin editör, doğrulayıcı ve yöneticilerin kimliğini ve adresini döner.
- **Yetki (AZ-05, DAT-01):** `app_admin` görünümü okur ve fotoğraf fonksiyonunu çalıştırır. `app_worker` yalnız özetin iki fonksiyonunu çalıştırır; yönetici tablolarını, görünümü ve tesis adını okuyamaz. `admin_digest_recipients`, worker'ın çalıştırabildiği tek yönetici fonksiyonudur; yetki envanteri testi listeyi birebir sabitler. `app_api` hiçbirini göremez.
- Test: `packages/db/test/migrations.int.test.ts` (0074).

##### `identity.data_export_request` (ACC-07, S)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `user_id` | `uuid` | ✗ | — | FK `app_user` `CASCADE` | — |
| `status` | `text` | ✗ | `'requested'` | `CHECK IN ('requested','building','ready','downloaded','expired','failed')` | — |
| `object_key` | `text` | ✓ | — | — | Özel önekte rastgele anahtar |
| `download_token_hash` | `bytea` | ✓ | — | `UNIQUE` | Tek kullanımlık bağlantı (DAT-02) |
| `ready_at`, `expires_at`, `downloaded_at` | `timestamptz` | ✓ | — | `CHECK (expires_at IS NULL OR expires_at <= ready_at + interval '24 hours')` | PRD ACC-07 |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |

- `UNIQUE (user_id) WHERE status IN ('requested','building','ready')`.
- **Uygulama (ACC-07, 16.12.2026): migration `0042_data_export.sql`.** `object_key` yok: dosya saklanmaz, belge indirme anında `identity.data_export_document(uuid)` ile üretilir (yalnız sahibinin fonksiyonu). Ek sütunlar: `link_session_id` (bağlantıyı alan oturum; oturum bitince indirme yok) ve `link_expires_at` (15 dakika, en çok `expires_at`). Kayıt talepte hemen `ready` olur (`ready_at` = talep, `expires_at` = +24 saat). Uygulama rollerinin tabloya yetkisi yok; `app_api` yalnız `identity.request_data_export()`, `identity.issue_data_export_link(uuid, uuid, bytea)` ve kimliksiz `identity.consume_data_export(bytea)` fonksiyonlarını çalıştırır. Hesap silinince kayıtlar `CASCADE` ile gider.

##### `identity.deletion_request` (ACC-05; imha kaydı)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `subject_type` | `text` | ✗ | — | `CHECK IN ('user','trip')` | — |
| `subject_id` | `uuid` | ✗ | — | FK yok (konu silinir) | — |
| `status` | `text` | ✗ | `'scheduled'` | `CHECK IN ('scheduled','cancelled','purging','purged','failed')` | — |
| `requested_at` | `timestamptz` | ✗ | `now()` | — | — |
| `effective_at` | `timestamptz` | ✗ | — | Kullanıcı: talep + 14 gün | — |
| `steps` | `jsonb` | ✗ | `'{}'` | — | Modül adımlarının tamamlanma zamanları (`trips`, `ledger`, `notifications`, `radar`, `assistant`, `outbound`, `identity`) |
| `purged_at`, `cancelled_at` | `timestamptz` | ✓ | — | — | — |
| `channel` | `text` | ✗ | `'self'` | `CHECK IN ('self','email','in_app','written')` | İsteğin geldiği yol; `self`: kişi kendi hesabından (0080) |
| `requested_by_admin_id` | `uuid` | ✓ | — | FK `admin_user`; yalnız destek yolunda dolu | İsteği işleyen destek çalışanı (0080) |
| `ticket_ref` | `text` | ✓ | — | yalnız destek yolunda dolu; `@` yazılamaz | Destek kaydının numarası (0080) |
| `analytics_pending` | `boolean` | ✗ | `false` | kısmi indeks | Analitik satırları henüz silinmedi; api süreci siler (0080) |

- Kişisel veri içermez (yalnız UUID ve destek kaydı numarası). En az 3 yıl saklanır: Yönetmelik md. 7(3) silme işlemlerinin kayıt altına alınmasını ve kayıtların en az üç yıl saklanmasını istiyor (K-19).
- Yedekten geri dönüşte bu tablo "yeniden uygulanacak silmeler" listesidir (DAT-05, §17).

##### `identity.device_link_code` (PRD §6.5: kısa ömürlü cihaz bağlama kodu)

Misafir birleştirmesinden sonra kaynak üyenin oturumları iptal edilir. Kişinin diğer cihazı, hedef üyenin oturumunun açık olduğu cihazda üretilen kısa ömürlü bir kodla hedef üyeye bağlanır (PRD §6.5). Kod bir oturum kimlik bilgisidir; bu yüzden `identity` modülündedir.

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `purpose` | `text` | ✗ | `'guest_device_link'` | `CHECK (purpose = 'guest_device_link')` | Amaç ayrımı: davet, OTP ve oturum token'larıyla karıştırılamaz (AUT-03) |
| `trip_id` | `uuid` | ✗ | — | FK yok (§1.5; `identity` yukarı akış) | Kodun geçerli olduğu tek plan |
| `member_id` | `uuid` | ✗ | — | FK yok | Bağlanılacak hedef üye |
| `code_hmac` | `bytea` | ✗ | — | 32 bayt; `UNIQUE (trip_id, code_hmac) WHERE consumed_at IS NULL AND revoked_at IS NULL` | HMAC-SHA256(pepper, `trip_id` ‖ kod). Kod kısa ve elle yazılır (Varsayım: 8 karakter, 32 harfli alfabe, 40 bit); düşük entropi nedeniyle düz hash yerine pepper'lı HMAC (§13) |
| `pepper_version` | `smallint` | ✗ | — | — | — |
| `created_by_session_id` | `uuid` | ✗ | — | FK `session` `CASCADE` | Kodu üreten oturum: hedef üyenin geçerli misafir ya da kayıtlı oturumu |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `expires_at` | `timestamptz` | ✗ | — | `CHECK (expires_at <= created_at + interval '10 minutes')` | Varsayım: 10 dakika |
| `consumed_at` | `timestamptz` | ✓ | — | — | Tek kullanım: koşullu `UPDATE … WHERE consumed_at IS NULL AND revoked_at IS NULL AND expires_at > now()` |
| `consumed_session_id` | `uuid` | ✓ | — | FK `session`; `CHECK ((consumed_at IS NULL) = (consumed_session_id IS NULL))` | Yeni cihaza verilen misafir oturumu |
| `revoked_at` | `timestamptz` | ✓ | — | — | Deneme sınırı aşılınca ya da yeni kod üretilince |

- Bir üyenin aynı anda tek açık kodu olur: yeni kod üretilince öncekiler `revoked_at` alır.
- Kaba kuvvet sınırı: plan ve IP başına başarısız deneme sayacı Redis'te; 10 dakikada 5 başarısız denemede plandaki açık kodların hepsi iptal edilir ve `security_event` (`device_link.bruteforce`) yazılır (AUT-02, RES-01).
- Kodla bağlanma, hedef üye `removed_at IS NULL` ise ve kodu üreten oturum hâlâ geçerliyse başarılı olur (SES-04).

---

#### 3.2 `catalog`

- **Uygulama notu (11.12.2026, `0006_catalog_core.sql`):** Bu bölümdeki tablolar `region`, `subtype`, `place`, `license`, `unit`, `experience`, etiket bağları, `price_observation`, `season`, `contact_channel`, `place_media` ve `freshness_task` olarak kuruldu. Bağımlı `identity.admin_user`, `media.media` ve `geo.district` de bu migration'da. Tanımdan sapmalar:
  - `catalog.place.name_search` sütunu ve trigram indeksi yok. Türkçe katlama, ayrı fonksiyon yerine yerleşik `translate`/`lower` ile `geo.district.name_search` üretilmiş sütununda yapılır. Sebep: üretilmiş sütundaki özel fonksiyon her yazan rolün `EXECUTE` yetkisini ister. Tesis adıyla arama gelince yeniden değerlendirilecek.
  - `catalog.place_media` tablosuna `alt_text` ve `credit` eklendi (43-api `Media` şeması bu alanları istiyor).
  - `catalog.subtype` başlangıç listesi taslaktır (konaklama 7, aktivite 6, yeme-içme 3, doğa noktası 5); admin paneliyle birlikte gözden geçirilecek.
  - `identity.admin_user` satırı silinemez ve tablo `TRUNCATE` edilemez (tetikleyici); kayıtlar denetim ve dört göz için kalıcıdır.

##### `catalog.region` (PRD: Region)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `slug` | `text` | ✗ | — | `UNIQUE`; `CHECK (slug ~ '^[a-z0-9-]{2,60}$')` | `sapanca-kartepe`, `igneada` |
| `name` | `text` | ✗ | — | `≤ 80` | — |
| `status` | `text` | ✗ | `'hidden'` | `CHECK IN ('active','hidden')` | — |
| `boundary` | `geography(MultiPolygon,4326)` | ✗ | — | — | Operasyon ekibinin kendi çizdiği pilot sınır (§6, §18) |
| `centroid` | `geography(Point,4326)` | ✗ | — | — | — |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- İndeks: `GIST (boundary)`.

##### `catalog.subtype` (referans sözlük)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `category` | `text` | ✗ | PK parçası; `CHECK IN ('accommodation','activity','food','poi')` | — |
| `code` | `text` | ✗ | PK parçası; `CHECK (code ~ '^[a-z_]{2,40}$')` | Ör. `bungalow_site`, `campsite`, `glamping`, `hotel`, `guesthouse`, `tiny_house`, `rental_residence`; `atv`, `horse_riding`; `restaurant`, `cafe` |
| `label_tr` | `text` | ✗ | — | — |
| `status` | `text` | ✗ | `CHECK IN ('active','retired')` | — |

##### `catalog.place` (PRD: Place)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK; `UNIQUE (id, category)` | Bileşik FK hedefi |
| `region_id` | `uuid` | ✗ | — | FK `region` | — |
| `district_id` | `uuid` | ✗ | — | FK `geo.district` (izinli) | PRD'de `district` metin; burada FK (§19) |
| `category` | `text` | ✗ | — | `CHECK IN ('accommodation','activity','food','poi')` | — |
| `subtype` | `text` | ✗ | — | FK `(category, subtype)` → `subtype` | — |
| `name` | `text` | ✗ | — | `char_length BETWEEN 2 AND 120` | — |
| `name_search` | `text` | ✗ | — | — | Katlanmış ad; `pg_trgm` (admin arama) |
| `slug` | `text` | ✗ | — | `UNIQUE`; `~ '^[a-z0-9-]{3,140}$'` | — |
| `description` | `text` | ✓ | — | `≤ 4000`; düz metin | — |
| `location` | `geography(Point,4326)` | ✗ | — | Konum `region.boundary` içinde (uygulama + gece bütünlük işi) | — |
| `address_text` | `text` | ✓ | — | `≤ 200` | — |
| `status` | `text` | ✗ | `'draft'` | `CHECK IN ('draft','in_review','published','suspended','archived')` | PRD Ek A.3 |
| `published_at` | `timestamptz` | ✓ | — | `CHECK (status <> 'published' OR published_at IS NOT NULL)` | — |
| `suspended_at` | `timestamptz` | ✓ | — | — | — |
| `suspension_reason` | `text` | ✓ | — | `CHECK IN ('license_expired','license_invalid','official_notice','report','ops','closed')`; `CHECK (status <> 'suspended' OR suspension_reason IS NOT NULL)` | — |
| `archived_at` | `timestamptz` | ✓ | — | — | — |
| `pet_allowed` | `boolean` | ✓ | — | — | NULL = bilinmiyor (RAD-04 AC2) |
| `pet_max_count` | `smallint` | ✓ | — | `CHECK BETWEEN 0 AND 10` | — |
| `pet_max_weight_kg` | `smallint` | ✓ | — | `CHECK BETWEEN 1 AND 100` | — |
| `pet_fee_kurus` | `bigint` | ✓ | — | `CHECK BETWEEN 0 AND 10000000` | — |
| `pet_fee_basis` | `text` | ✓ | — | `CHECK IN ('per_pet_night','per_pet_stay','per_stay')`; ücret varsa NOT NULL | — |
| `pet_notes` | `text` | ✓ | — | `≤ 300` | — |
| `pet_policy_observed_at` | `timestamptz` | ✓ | — | `CHECK (pet_allowed IS NULL OR pet_policy_observed_at IS NOT NULL)` | Tazelik 180 gün (Ek A.6) |
| `capacity_total` | `smallint` | ✓ | — | `CHECK (capacity_total >= 0)` | Konaklamada Σ(ünite kapasitesi × adet); uygulama günceller |
| `water_body` | `text` | ✓ | — | `CHECK IN ('lake','sea','river')` | PLC-01 AC2 |
| `distance_to_water_m` | `integer` | ✓ | — | `CHECK BETWEEN 0 AND 100000`; `water_body` ile birlikte | — |
| `is_synthetic` | `boolean` | ✗ | `false` | — | Yalnız geliştirme/test fikstürü (§18). Üretimde 0 satır kuralı |
| `created_by_admin_id`, `updated_by_admin_id` | `uuid` | ✗/✓ | — | FK `identity.admin_user` | — |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- İndeksler: `GIST (location) WHERE status = 'published'`; `(region_id, category) WHERE status = 'published'`; `(district_id)`; `GIN (name_search gin_trgm_ops)`; `(status, updated_at DESC)` (admin listeleri).
- Durum geçişi trigger'ı (§4.6) ve yayın kuralı trigger'ı (§4.1).

##### `catalog.license` (PRD: License)

Geçmiş korunur: yeni doğrulama yeni satırdır; eski satır `superseded_at` alır.

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `place_id` | `uuid` | ✗ | — | FK `place`; bileşik `(place_id, place_category)` → `place(id, category)` | — |
| `place_category` | `text` | ✗ | `'accommodation'` | `CHECK (place_category = 'accommodation')` | Belge yalnız konaklamada (PRD Ek A.2) |
| `license_type` | `text` | ✗ | — | `CHECK IN ('tourism_operation','simple_accommodation','rental_residence_permit','other')` | — |
| `license_number` | `text` | ✗ | — | `char_length BETWEEN 1 AND 60` | Gösterilen biçim |
| `license_number_normalized` | `text` | ✗ | — | `~ '^[A-Z0-9-]{1,60}$'` | Büyük harf, boşluksuz |
| `holder_name` | `text` | ✗ | — | `≤ 200` | Belge sahibi unvanı. Gerçek kişi olabilir; kamuya gösterilmez, yalnız eşleşme için |
| `verification_status` | `text` | ✗ | `'unverified'` | `CHECK IN ('unverified','verified','expired','invalid')` | PRD Ek A.3 |
| `submitted_by_admin_id` | `uuid` | ✗ | — | FK `admin_user` | Bilgiyi giren (editör) |
| `verified_by_admin_id` | `uuid` | ✓ | — | FK; `CHECK (verified_by_admin_id IS NULL OR verified_by_admin_id <> submitted_by_admin_id)` | Dört göz (BUS-01, ADM-02 AC3) |
| `query_performed_at` | `timestamptz` | ✓ | — | — | KTB sorgusunun yapıldığı an (ADM-02 AC1) |
| `title_match` | `text` | ✓ | — | `CHECK IN ('exact','partial','mismatch')` | Unvan eşleşmesi |
| `evidence_media_id` | `uuid` | ✓ | — | FK `media.media` (izinli) | Ekran görüntüsü; özel önek |
| `verified_at` | `timestamptz` | ✓ | — | — | — |
| `next_due_at` | `timestamptz` | ✓ | — | — | `verified_at + 150 gün`: yeniden doğrulama görevi (Ek A.6) |
| `expires_at` | `timestamptz` | ✓ | — | — | `verified_at + 180 gün`: sert sınır; PRD'ye ek alan (§19) |
| `invalid_reason` | `text` | ✓ | — | `≤ 500` | — |
| `superseded_at` | `timestamptz` | ✓ | — | — | — |
| `superseded_by_id` | `uuid` | ✓ | — | FK `license` | — |
| `notes` | `text` | ✓ | — | `≤ 1000` | — |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- `CHECK (verification_status <> 'verified' OR (verified_at IS NOT NULL AND verified_by_admin_id IS NOT NULL AND evidence_media_id IS NOT NULL AND query_performed_at IS NOT NULL AND next_due_at IS NOT NULL AND expires_at IS NOT NULL AND title_match IN ('exact','partial')))`.
- `next_due_at` ve `expires_at` bir `BEFORE` trigger'ında `verified_at`'ten hesaplanır. Generated column kullanılamaz: `timestamptz + interval` `IMMUTABLE` değil (K-05).
- `UNIQUE (place_id) WHERE superseded_at IS NULL` (tek güncel belge).
- `UNIQUE (license_type, license_number_normalized) WHERE superseded_at IS NULL AND verification_status IN ('unverified','verified')`: aynı belge iki tesise bağlanamaz.
- İndeks: `(expires_at) WHERE verification_status = 'verified' AND superseded_at IS NULL`; `(next_due_at)` aynı koşulla.

```sql
-- Örnek (açıklama amaçlı)
CREATE TABLE catalog.license (
  id                         uuid        NOT NULL DEFAULT uuidv7(),
  place_id                   uuid        NOT NULL,
  place_category             text        NOT NULL DEFAULT 'accommodation',
  license_type               text        NOT NULL,
  license_number             text        NOT NULL,
  license_number_normalized  text        NOT NULL,
  holder_name                text        NOT NULL,
  verification_status        text        NOT NULL DEFAULT 'unverified',
  submitted_by_admin_id      uuid        NOT NULL REFERENCES identity.admin_user (id),
  verified_by_admin_id       uuid                 REFERENCES identity.admin_user (id),
  query_performed_at         timestamptz,
  title_match                text,
  evidence_media_id          uuid                 REFERENCES media.media (id),
  verified_at                timestamptz,
  next_due_at                timestamptz,
  expires_at                 timestamptz,
  invalid_reason             text,
  superseded_at              timestamptz,
  superseded_by_id           uuid,
  notes                      text,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  version                    integer     NOT NULL DEFAULT 1,
  CONSTRAINT license_pk PRIMARY KEY (id),
  CONSTRAINT license_place_fk FOREIGN KEY (place_id, place_category)
    REFERENCES catalog.place (id, category),
  CONSTRAINT license_superseded_by_fk FOREIGN KEY (superseded_by_id) REFERENCES catalog.license (id),
  CONSTRAINT license_place_category_ck CHECK (place_category = 'accommodation'),
  CONSTRAINT license_type_ck CHECK (license_type IN
    ('tourism_operation','simple_accommodation','rental_residence_permit','other')),
  CONSTRAINT license_status_ck CHECK (verification_status IN ('unverified','verified','expired','invalid')),
  CONSTRAINT license_four_eyes_ck CHECK (verified_by_admin_id IS NULL OR verified_by_admin_id <> submitted_by_admin_id),
  CONSTRAINT license_verified_fields_ck CHECK (verification_status <> 'verified' OR (
    verified_at IS NOT NULL AND verified_by_admin_id IS NOT NULL AND evidence_media_id IS NOT NULL
    AND query_performed_at IS NOT NULL AND next_due_at IS NOT NULL AND expires_at IS NOT NULL
    AND title_match IN ('exact','partial')))
);
CREATE UNIQUE INDEX license_current_uq ON catalog.license (place_id) WHERE superseded_at IS NULL;
CREATE UNIQUE INDEX license_number_uq ON catalog.license (license_type, license_number_normalized)
  WHERE superseded_at IS NULL AND verification_status IN ('unverified','verified');
CREATE INDEX license_expiry_ix ON catalog.license (expires_at)
  WHERE verification_status = 'verified' AND superseded_at IS NULL;
```

##### `catalog.unit` (PRD: Unit)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK; `UNIQUE (place_id, id)` | — |
| `place_id` | `uuid` | ✗ | — | Bileşik FK `(place_id, place_category)` → `place(id, category)` | — |
| `place_category` | `text` | ✗ | `'accommodation'` | `CHECK (place_category = 'accommodation')` | Ünite yalnız konaklamada |
| `name` | `text` | ✗ | — | `≤ 80` | — |
| `unit_type` | `text` | ✗ | — | `CHECK IN ('bungalow','tent_pitch','caravan_pitch','glamping_tent','room','tiny_house','villa','other')` | — |
| `capacity_adults` | `smallint` | ✗ | — | `CHECK BETWEEN 1 AND 20` | — |
| `capacity_children` | `smallint` | ✗ | `0` | `CHECK BETWEEN 0 AND 10` | — |
| `count` | `smallint` | ✗ | `1` | `CHECK BETWEEN 1 AND 500` | Aynı tipten ünite adedi |
| `status` | `text` | ✗ | `'active'` | `CHECK IN ('active','archived')` | — |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- İndeks: `(place_id) WHERE status = 'active'`.

##### `catalog.experience` (PRD: Experience)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `place_id` | `uuid` | ✗ | — | Bileşik FK `(place_id, place_category)`; `CHECK (place_category = 'activity')` | Aktivite işletmesinin deneyimi |
| `name` | `text` | ✗ | — | `≤ 120` | — |
| `description` | `text` | ✓ | — | `≤ 2000` | — |
| `duration_min` | `smallint` | ✓ | — | `CHECK BETWEEN 15 AND 1440` | — |
| `min_age` | `smallint` | ✓ | — | `CHECK BETWEEN 0 AND 99` | — |
| `permit_info` | `text` | ✓ | — | `≤ 300` | Turizm amaçlı sportif faaliyet izni bilgisi ([12-legal.md](12-legal.md) §4 Öneri) |
| `permit_verified_at` | `timestamptz` | ✓ | — | — | — |
| `status` | `text` | ✗ | `'active'` | `CHECK IN ('active','archived')` | — |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- Affiliate partner ürünleri (Viator vb.) bu tabloya **girmez**; yalnız `outbound.outbound_link` olarak tutulur (İL-11).

##### `catalog.tag`, `catalog.tag_vocabulary_version`, `catalog.place_tag`, `catalog.unit_tag`, `catalog.experience_tag`

| Tablo.Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `tag.code` | `text` | ✗ | PK; `~ '^[a-z_]{2,40}$'` | PRD Ek A.5 kodları |
| `.tag_group` | `text` | ✗ | `CHECK IN ('nature','atmosphere','accommodation','camping','activity','access')` | API sözleşmesindeki `Tag.group` değerleriyle aynı (11.12.2026 düzeltmesi; önceki taslak `stay`, `camp` diyordu) |
| `.label_tr`, `.label_en` | `text` | ✗/✓ | `≤ 40` | — |
| `.applies_to` | `text[]` | ✗ | `CHECK (applies_to <@ ARRAY['place','unit','experience','vibe'] AND cardinality(applies_to) > 0)` | — |
| `.introduced_in` | `smallint` | ✗ | FK `tag_vocabulary_version` | — |
| `.retired_in` | `smallint` | ✓ | FK | Etiket çıkarılırsa geçmiş kayıtlar bozulmaz |
| `tag_vocabulary_version.version` | `smallint` | ✗ | PK | Sözlük sürümü (Ek A.5: "sürümlenir") |
| `.published_at`, `.published_by_admin_id`, `.change_note` | — | ✗ | — | — |
| `place_tag.place_id` | `uuid` | ✗ | PK parçası; FK `place` `CASCADE` | — |
| `.tag_code` | `text` | ✗ | PK parçası; FK `tag` | — |
| `.value` | `boolean` | ✗ | — | `true` var, `false` yok. **Satır yoksa bilinmiyor** (RAD-04 AC2) |
| `.source` | `text` | ✗ | `CHECK IN ('phone','website','onsite','owner_written')` | ADM-01 AC2 |
| `.observed_at` | `timestamptz` | ✗ | — | — |
| `.observed_by_admin_id` | `uuid` | ✗ | FK | — |

- `unit_tag` ve `experience_tag` aynı yapıda (`unit_id`, `experience_id`).
- İndeks: `place_tag (tag_code, value, place_id)`.

##### `catalog.price_observation` (PRD: PriceObservation)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `subject_type` | `text` | ✗ | — | `CHECK IN ('unit','experience','place')` | — |
| `unit_id` | `uuid` | ✓ | — | FK `unit` | — |
| `experience_id` | `uuid` | ✓ | — | FK `experience` | — |
| `place_id` | `uuid` | ✓ | — | FK `place` | Tesis düzeyi fiyat (ör. yeme-içme ortalaması) |
| `root_place_id` | `uuid` | ✗ | — | FK `place` | Sorgu için kök tesis (uygulama doldurur) |
| `amount_kurus` | `bigint` | ✗ | — | `CHECK BETWEEN 1 AND 10000000000` | — |
| `basis` | `text` | ✗ | — | `CHECK IN ('per_unit_night','per_person','per_person_night','per_group')` | — |
| `day_type` | `text` | ✗ | `'any'` | `CHECK IN ('weekday','weekend','holiday','any')` | — |
| `valid_from`, `valid_to` | `date` | ✗ | — | `CHECK (valid_to >= valid_from)` | — |
| `valid_during` | `daterange` | ✗ | GENERATED `daterange(valid_from, valid_to, '[]')` STORED | — | — |
| `min_nights` | `smallint` | ✓ | — | `CHECK BETWEEN 1 AND 14` | — |
| `observed_at` | `timestamptz` | ✗ | — | — | Gözlem tarihi; 45/90 gün kuralı (PLC-02 AC2) |
| `source` | `text` | ✗ | — | `CHECK IN ('phone','website','onsite','partner')` | PRD Ek A.2 |
| `source_ref` | `text` | ✓ | — | `≤ 500` | URL ya da not. OTA içeriği kopyalanmaz (İL-11) |
| `observed_by_admin_id` | `uuid` | ✗ | — | FK | — |
| `superseded_at` | `timestamptz` | ✓ | — | — | — |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |

- `CHECK (num_nonnulls(unit_id, experience_id, place_id) = 1 AND ((subject_type = 'unit') = (unit_id IS NOT NULL)) AND ((subject_type = 'experience') = (experience_id IS NOT NULL)) AND ((subject_type = 'place') = (place_id IS NOT NULL)))`.
- PRD'deki çok biçimli `subjectType + subjectId` çifti, FK kurulabilsin diye üç ayrı nullable sütuna açıldı (§19).
- İndeks: `(unit_id, observed_at DESC) WHERE superseded_at IS NULL`; `(experience_id, observed_at DESC) WHERE superseded_at IS NULL`; `(root_place_id, observed_at)`.

##### `catalog.season` (PRD: Season)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `subject_type`, `unit_id`, `experience_id`, `place_id`, `root_place_id` | — | — | — | `price_observation` ile aynı kural | — |
| `starts_on`, `ends_on` | `date` | ✗ | — | `CHECK (recurring_yearly OR ends_on >= starts_on)` | Yıllık tekrarda yıl yok sayılır; Aralık–Şubat gibi yıl aşımı desteklenir |
| `recurring_yearly` | `boolean` | ✗ | `false` | — | PRD `recurring` |
| `state` | `text` | ✗ | — | `CHECK IN ('open','closed')` | — |
| `observed_at` | `timestamptz` | ✗ | — | — | Tazelik 90 gün (Ek A.6) |
| `source`, `observed_by_admin_id`, `note`, `superseded_at`, `created_at` | — | — | — | — | — |

- İndeks: `(root_place_id) WHERE superseded_at IS NULL`.

##### `catalog.contact_channel` (PRD: ContactChannel)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `place_id` | `uuid` | ✗ | — | FK `place` | — |
| `type` | `text` | ✗ | — | `CHECK IN ('whatsapp','phone','website','instagram','email')` | — |
| `value` | `text` | ✗ | — | Türe göre `CHECK`: telefon/WhatsApp E.164 `'^\+[1-9][0-9]{7,14}$'`; web `'^https://'`; Instagram `'^[A-Za-z0-9._]{1,30}$'` | Normalize değer |
| `is_primary` | `boolean` | ✗ | `false` | `UNIQUE (place_id, type) WHERE is_primary` | — |
| `display_order` | `smallint` | ✗ | `0` | — | — |
| `verified_at` | `timestamptz` | ✓ | — | — | Tazelik 180 gün |
| `status` | `text` | ✗ | `'active'` | `CHECK IN ('active','retired')` | — |
| `created_at`, `updated_at`, `version` | — | ✗ | — | `UNIQUE (place_id, type, value)` | — |

- Web, Instagram ve WhatsApp kanallarına tıklama `outbound.outbound_link` üzerinden yönlenir (PLC-03 AC3, EXT-01).

##### `catalog.place_media` (PRD: PlaceMedia)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `place_id` | `uuid` | ✗ | PK parçası; FK `place` | — |
| `media_id` | `uuid` | ✗ | PK parçası; FK `media.media` (izinli) | Yalnız `state = 'clean'` ve hak kaydı olan görsel (uygulama + §4) |
| `sort_order` | `smallint` | ✗ | — | — |
| `is_cover` | `boolean` | ✗ | `UNIQUE (place_id) WHERE is_cover` | — |
| `alt_text` | `text` | ✗ | 1–200 | Ekran okuyucu metni; yayın için zorunlu |
| `credit` | `text` | ✓ | `≤ 120` | — |
| `added_by_admin_id`, `created_at` | — | ✗ | — | — |

##### `catalog.place_draft` (panelin çalışma kopyası; 0072, 24.12.2026)

Panel yayın tablolarına yazmaz. Tesisin tamamı (alanlar, birimler, aktiviteler, sezonlar, iletişim, fotoğraflar, alan kaynakları) tek JSON belgesidir; yayına yalnız onaylanan revizyonla geçer. İlk tasarımdaki konu başına ayrı değişiklik talebi (birim, fiyat, etiket … için ayrı satır) kullanılmadı: birbirine bağlı on değişiklik on ayrı onay isterdi ve yarısı onaylanmış tesis yayına çıkabilirdi.

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `place_id` | `uuid` | ✗ | PK; FK `place` (CASCADE) | Taslağı olmayan tesis ilk dokunuşta yayındaki içerikle taslak alır (`catalog.ensure_place_draft`) |
| `document` | `jsonb` | ✗ | Nesne, ≤ 1 MiB | Biçimi `catalog.place_document(place)` ile birebir aynı; ikisi karşılaştırılır (fark görünümü, "yayınlanmamış değişiklik") |
| `license` | `jsonb` | ✓ | — | `{licenseType, licenseNumber, normalized, holderName}`; yalnız konaklamada |
| `license_version`, `license_entered_by_admin_id` | — | — | Belge varsa giren kişi zorunlu | Belge bilgisini son yazan |
| `license_editor_ids` (0073) | `uuid[]` | ✗ | Yalnız tetikleyici yazar; panel rolünün bu sütunda yazma yetkisi yok | Son olumlu sorgudan beri belge bilgisini yazan herkes; hiçbiri doğrulayamaz |
| `editor_ids` | `uuid[]` | ✗ | Panel rolü listeden kimseyi çıkaramaz (tetikleyici) | Son onaydan beri taslağı değiştirenler; onaylayan bunlardan biri olamaz |
| `version` | `integer` | ✗ | İçerik değişince tam bir artar (tetikleyici) | API'deki `AdminPlace.version` ve ETag budur |
| `updated_by_admin_id`, `created_at`, `updated_at` | — | ✗ | — | — |

- `catalog.place.field_sources`: alan → `{source, observedAt, note}` (ADM-01 AC2). Birim ve deneyimin kaynağı `unit.source`, `experience.source`. Değeri değişen alan yeni kaynak ister; eski kaynak düşer.
- `catalog.place.deposit_percent`, `deposit_due_days`, `free_cancellation_days`: kapora ve iptal şartı (G-12'nin alanı; hatırlatması `trips.trip_booking`, 0085).
- `unit.status` ve `experience.status` `draft` değerini aldı: taslaktaki birime girilen fiyat gözlemi, yayında görünmeyen bir satıra bağlanır; `v_current_price` yalnız `active` birimin fiyatını verir.

##### `catalog.revision` (PRD: Revision; onaya gönderilen içerik ve dört göz; 0072)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `place_id` | `uuid` | ✗ | — | FK `place` (CASCADE) | — |
| `kind` | `text` | ✗ | — | `CHECK IN ('publish','update','republish')` | Taslak, yayındaki ve askıdaki tesis için |
| `status` | `text` | ✗ | `'pending'` | `CHECK IN ('pending','approved','rejected','withdrawn','stale')` | Karar bir kez verilir (tetikleyici) |
| `base_version` | `integer` | ✗ | — | ≥ 1 | Gönderim anındaki taslak sürümü; onayda eşleşmezse `stale` ve `409` (ADM-02 AC4) |
| `payload`, `payload_sha256` | `jsonb`, `bytea` | ✗ | — | 32 bayt özet | Gönderilen içerik; değiştirilemez |
| `live_document` | `jsonb` | ✓ | — | — | Gönderim anında yayında olan içerik (önce/sonra farkı) |
| `note`, `decision_note` | `text` | ✓ | — | ≤ 500; ret için `decision_note` zorunlu | — |
| `submitted_by_admin_id`, `submitted_at` | — | ✗ | — | FK `admin_user` | — |
| `editor_ids` | `uuid[]` | ✗ | — | — | Gönderim anındaki düzenleyenler |
| `decided_by_admin_id`, `decided_at` | — | ✓ | — | Onay ve rette gönderenden ve `editor_ids`'ten farklı; geri çekmede gönderenin kendisi | ADM-02 AC3 |
| `version` | `integer` | ✗ | 1 | Kararda bir artar | — |

- `UNIQUE (place_id) WHERE status = 'pending'`: bir tesiste aynı anda tek bekleyen revizyon.
- Gönderim, içeriği yayın tablolarında bir kez dener ve geri alır: onay anında kısıt hatası çıkmaz.
- Fiyat gözlemi revizyon istemez: gözlem değişmez bir kayıttır, kaynak ve tarihiyle eklenir ya da geri çekilir. Belge doğrulama da ayrı işlemdir (aşağıda §4.2).
- Kilit sırası bütün fonksiyonlarda tesis → taslak → revizyon.

##### `catalog.report` (PRD: Report; bildirim ve resmi uyarı kuyruğu)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `place_id` | `uuid` | ✓ | — | FK `place` | Resmi uyarı eşleştirilene kadar NULL olabilir |
| `source` | `text` | ✗ | — | `CHECK IN ('user','guest','anonymous','official_notice','internal')` | — |
| `reason` | `text` | ✗ | — | `CHECK IN ('price','closed','license','contact','photo','other','official')` | PLC-04 AC1 |
| `description` | `text` | ✓ | — | `≤ 1000`; düz metin | — |
| `reporter_user_id`, `reporter_member_id` | `uuid` | ✓ | — | FK yok (§1.5) | Hesap silmede NULL yapılır |
| `reporter_rate_key` | `bytea` | ✓ | — | — | Aktörün anahtarlı özeti; günde 3 sınırı (PLC-04 AC2) |
| `priority` | `text` | ✗ | — | `CHECK IN ('p0','p1','p2')`; `CHECK (reason <> 'license' OR priority IN ('p0','p1'))` | — |
| `status` | `text` | ✗ | `'open'` | `CHECK IN ('open','in_progress','resolved','rejected')` | PRD Ek A.3 |
| `received_at` | `timestamptz` | ✗ | `now()` | — | — |
| `sla_due_at` | `timestamptz` | ✓ | — | `CHECK (source <> 'official_notice' OR (priority = 'p0' AND sla_due_at IS NOT NULL AND official_ref IS NOT NULL))` | Alındı + 24 saat; 0078'den beri her bildirimde, tetikleyici yazar (ADM-06 AC3) |
| `official_ref` | `text` | ✓ | — | `≤ 120` | Yazı sayısı / KEP referansı |
| `official_evidence_media_id` | `uuid` | ✓ | — | FK `media.media` | — |
| `assigned_admin_id`, `resolved_by_admin_id` | `uuid` | ✓ | — | FK | — |
| `resolution` | `text` | ✓ | — | `CHECK IN ('content_removed','data_corrected','no_action','duplicate')` | — |
| `resolution_note` | `text` | ✓ | — | `≤ 1000` | — |
| `resolved_at` | `timestamptz` | ✓ | — | — | — |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- İndeks: `(priority, sla_due_at) WHERE status IN ('open','in_progress')`; `(place_id, received_at DESC)`; `(reporter_rate_key, place_id, received_at)`.
- **Uygulama notu (24.12.2026, ADM-06, `0078_report_queue.sql`):**
  - `report_resolution_status_ck`: `resolved` yalnız `content_removed` ya da `data_corrected` ile; `rejected` yalnız `no_action` ya da `duplicate` ile.
  - `report_official_uq`: aynı yazı numarası aynı tesise iki kez kaydedilmez.
  - `catalog.report_alert (report_id, kind)`: giden uyarılar (`received`, `warning`, `alarm`, `breached`); tür başına bir satır. `catalog.report_takedown (report_id, place_id)`: bu bildirimle yayından kaldırılan tesisler.
  - Panel tabloyu okuyamaz; `catalog.v_admin_report` görünümünü okur. Görünümde bildirenin kimliği yok, anahtarlı özetin kısa parçası (`rpt_…`) var (DAT-01). Yazma yalnız `catalog.admin_create_official_notice`, `admin_update_report` ve `admin_bulk_takedown` ile; rol ve yeniden doğrulama fonksiyonda oturumdan okunur (AZ-05).
  - Üstlenilip kuyruğa bırakılan bildirim `in_progress` kalır, ilgilenen boşalır; Ek A.3 `open` durumuna dönüş tanımlamaz. Panel bunu "Yeniden sırada" diye gösterir.
  - Kayıt bir süre sonra silinmez: saklama süresi kararı bekliyor (EKSIKLER, G-118) **[HUKUK-UZMAN]**.
- **Uygulama notu (12.12.2026, PLC-04, `0008_catalog_report.sql`):** Tablo tanımdaki gibi kuruldu. Eklemeler:
  - `report_official_reason_ck`: `official` nedeni yalnız `official_notice` kaynağında (kullanıcı resmi uyarı görünümlü kayıt açamaz).
  - `report_place_ck`: tesissiz kayıt yalnız resmi uyarıda.
  - `report_description_ck`: 1–1000 karakter; satır sonu ve sekme dışında denetim karakteri ve görünmeyen yön değiştirici (U+202A–202E, U+2066–2069) yok. Boş açıklama NULL saklanır.
  - `report_reporter_ck`: aktör sütunları kaynağa uyar (kullanıcıda üye kimliği yok, misafirde kullanıcı kimliği yok, resmi/iç kayıtta aktör ve özet yok). Hesap silmede NULL'a çekilebilsinler diye zorunlu değil.
  - `report_rate_key_ck`: özet 32 bayt (HMAC-SHA256, anahtar `RATE_LIMIT_KEY`, amaç etiketi `travel/report-actor/v1`).
  - `report_closed_ck`: `resolved`/`rejected` durumunda çözüm, çözen admin ve zaman zorunlu; açık durumda yok.
  - Durum geçişi `platform.enforce_transition` ile (§4.6 tablosundaki beş geçiş).
  - **Günlük sınırın kalıcı katmanı:** `BEFORE INSERT` tetikleyicisi (`catalog.enforce_report_daily_limit`, SECURITY DEFINER) aynı özet + tesis için kayan 24 saatte 3 satırdan fazlasını `report_daily_limit_ck` (23514) ile reddeder. Danışma kilidi (`pg_advisory_xact_lock`) eşzamanlı eklemeleri sıraya koyar; testte 6 eşzamanlı eklemeden tam 3'ü yazıldı. api'deki sayaç (Valkey) bu tetikleyiciden önce çalışır; tetikleyici, sayaç deposu sıfırlandığında ya da sabit pencere sınırında sınırı korur.
  - Sentetik fikstür yeniden yüklenirken sentetik tesislere yazılmış bildirimler de silinir (`report` tesise CASCADE ile bağlı değil).

##### `catalog.freshness_task` (ADM-04 yeniden doğrulama görevleri)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `place_id` | `uuid` | ✗ | — | FK `place` | — |
| `field` | `text` | ✗ | — | `CHECK IN ('license','price','season','pet_policy','contact','photo')` | Ek A.6 |
| `subject_id` | `uuid` | ✓ | — | — | Ör. lisans, ünite ya da medya kimliği |
| `due_at` | `timestamptz` | ✗ | — | — | Uyarı eşiği |
| `hard_deadline_at` | `timestamptz` | ✓ | — | — | Yalnız belgede (180. gün) |
| `status` | `text` | ✗ | `'open'` | `CHECK IN ('open','done','cancelled')` | — |
| `completed_at`, `completed_by_admin_id` | — | ✓ | — | — | — |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |

- `UNIQUE NULLS NOT DISTINCT (place_id, field, subject_id) WHERE status = 'open'` (tekrar görev açılmaz).
- İndeks: `(status, due_at) WHERE status = 'open'`.
- **Uygulama notu (0074, 24.12.2026):** pano bu tabloyu okumaz; satırlar `catalog.v_freshness` ile veriden hesaplanır. Tabloya yalnız belge işi (`license-expiry`, 150. gün) yazar; kayıtlar geçmiş olarak durur.

##### `catalog.holiday` (RAD-13; uygulandı 25.12.2026, migration `0085_holidays_booking_deadlines.sql`)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | — |
| `name_tr`, `name_en` | `text` | ✗ | 3–80 karakter | Aramada tanınan ad |
| `kind` | `text` | ✗ | `national`, `religious`, `administrative` | Kanundaki sabit gün, dinî bayram, idari izin |
| `starts_on`, `ends_on` | `date` | ✗ | en çok 14 gün | Tam tatil günleri, ikisi de dahil |
| `eve_half_day` | `boolean` | ✗ | — | Önceki gün 13.00'ten sonra tatil (arife, 28 Ekim) |
| `source` | `text` | ✗ | 3–300 karakter | Bilginin kaynağı; yalnız panelde |
| `status` | `text` | ✗ | `active`, `cancelled` | Tatil silinmez, iptal edilir |

- Aynı adla aynı gün iki etkin satır olamaz (`holiday_active_uq`). Uzun hafta sonu saklanmaz; api hesaplar (`platform/holidays.ts`), panel aynı fonksiyonu kullanır.
- Yazma yalnız `catalog.admin_save_holiday()` ile (rol, sürüm, denetim kaydı içinde). Uygulama rolleri tabloyu okuyamaz; yalnız `catalog.v_holiday` (kaynak metni ve iptal edilenler yok).
- Başlangıç verisi: 2027 ve 2028'in değişmeyen günleri 2429 sayılı Kanun'dan (https://www.mevzuat.gov.tr/mevzuatmetin/1.5.2429.htm, erişim 25.12.2026). 2027 dinî bayramları Diyanet takvimini aktaran haberlerden (https://www.cnnturk.com/turkiye/2027-resmi-tatiller-takvimi-dini-bayramlar-resmi-tatil-gunler-ne-zaman-2027-ramazan-ve-kurban-bayrami-tarihleri-3447415 , https://www.evrensel.net/haber/5997565/diyanet-2027-takvimini-duyurdu-ramazan-ne-zaman-basliyor , erişim 25.12.2026); Diyanet'in kendi sayfasından ayrıca **doğrulanmadı**. 2028 dinî bayramları **doğrulanamadı**, bu yüzden girilmedi: panel eksik yılı gösterir.

##### `catalog.place_question_count` (AI-06; uygulandı 25.12.2026, migration `0088_saved_search_place_questions.sql`)
Tesise sorulan konuların günlük sayısı. Soru metni, kişi, oturum ve adres yoktur (LOG-02).
- PK `(day, place_id, topic)`; `asked`, `unanswered` (`0 ≤ unanswered ≤ asked`).
- `app_api` yalnız `catalog.record_place_question(place, topics, unanswered)` ile yazar: 1–4 konu; yayında olmayan tesis yok sayılır.
- Panel `platform.admin_place_questions(days)` ile okur: konu toplamları ve yanıtsız sorusu olan en çok 50 tesis ve konu.
- `catalog.v_published_place_fact`: yayındaki tesisin "var" ve "yok" etiketleri, gözlem tarihiyle.

##### `catalog.nature_alert`, `catalog.nature_alert_district` (WX-02; uygulandı 25.12.2026, migration `0086_nature_alerts_backup_poll.sql`)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | — |
| `kind` | `text` | ✗ | `forest_ban`, `fire_risk`, `protected_area`, `road_closed`, `earthquake` | Deprem yalnız otomatik |
| `severity` | `text` | ✗ | `info`, `warning`, `critical` | `info` bildirim üretmez |
| `title`, `detail` | `text` | ✗ / ✓ | 3–120, 3–600 karakter | — |
| `starts_on`, `ends_on` | `date` | ✗ | en çok 183 gün | Son gün zorunlu: süresi geçen uyarı kendiliğinden kalkar |
| `source`, `source_url` | `text` | ✗ / ✓ | 3–200 karakter; yalnız `https` | Sitede görünür |
| `origin` | `text` | ✗ | `manual`, `emsc` | — |
| `external_id`, `event_point`, `radius_km`, `magnitude`, `occurred_at` | — | ✓ | depremde hepsi dolu, elle girilende hepsi boş | `(origin, external_id)` tekil |
| `status`, `version` | `text`, `integer` | ✗ | `active`, `cancelled` | Uyarı silinmez, kaldırılır |

- `nature_alert_district (alert_id, district_id)`: elle girilen uyarının ilçeleri. Depremde ilçe yok; kapsam merkeze uzaklıktır.
- Site yalnız `catalog.v_place_nature_alert` görünümünü okur: yayındaki tesis, etkin ve süresi geçmemiş uyarı. Panel tesis sayısını `catalog.nature_alert_place_count()` ile alır; panel rolüne PostGIS şeması açılmaz (AZ-05).
- Yazma: panel `catalog.admin_save_nature_alert()` (rol, sürüm, denetim kaydı içinde); worker `catalog.record_earthquakes()`. Panelden kaldırılan deprem yeniden açılmaz, düzeltilen değeri yazılır.
- Deprem verisi EMSC-CSEM SeismicPortal, CC BY 4.0; atıf zorunlu (https://www.seismicportal.eu/terms.html, erişim 25.12.2026).

##### `catalog.place_embedding` (§7) **[Ertelenen faz, MVP'de uygulanmaz]**

MVP'de bu tablo ve `vector` eklentisi oluşturulmaz. Tanım, 2. faz tetikleyicileri gerçekleşirse kullanılacak referanstır ([42-ai-architecture.md](42-ai-architecture.md) §11).

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `place_id` | `uuid` | ✗ | PK parçası; FK `place` `CASCADE` | Yalnız yayımlanmış tesis |
| `model_key` | `text` | ✗ | PK parçası | Gömme modeli + sürüm |
| `dims` | `smallint` | ✗ | `CHECK (dims = vector_dims(embedding))` | `:EMBED_DIM` |
| `embedding` | `vector` | ✗ | Boyut tipte sabit değil; indeks ifadeyle (§7) | — |
| `content_sha256` | `bytea` | ✗ | — | Gömülen metnin özeti; değişmediyse yeniden gömülmez |
| `source_place_version` | `integer` | ✗ | — | — |
| `created_at` | `timestamptz` | ✗ | — | — |

##### Katalog görünümleri

| Görünüm | Amaç | Okuyan rol |
| --- | --- | --- |
| `catalog.v_published_place` | Yayımlanmış ve (konaklamada) geçerli belgeli tesisler; belge türü, no ve doğrulama tarihi dahil (§4.1) | `app_api`, `app_worker` |
| `catalog.v_published_unit`, `catalog.v_published_experience`, `catalog.v_published_place_tag`, `catalog.v_published_contact`, `catalog.v_published_media` | Yalnız yayımlanmış tesislere ait alt kayıtlar | `app_api` |
| `catalog.v_current_price` | Güncel (devralınmamış) gözlemler; `age_days`; 90 günü aşan gözlem satır olarak döner ama `display_allowed = false` (PLC-02 AC2) | `app_api` |
| `catalog.v_freshness` | Ek A.6 SLA durumları: tesis ve alan başına tek satır (0074; admin panosu, liste, genel bakış, haftalık özet) | `app_admin` |

---
##### `research` şeması: aday tesisler (ADM-17, G-114; 0076; 24.12.2026)

- **Amaç:** açık yer verisinden, kurala göre, bizde olmayan tesisleri bulmak. `catalog` şemasından ayrıdır (MP-07, İL-11); adaydan kataloğa kendiliğinden veri geçmez.
- **`source`:** kaynağın adı, lisansı, yüklü sürümü. İlk kaynak `overture` (Overture Maps Places). **`source_place`:** yüklenen yerler; ad, tür kodları, güven, konum, telefon, site, adres, sağlayanlar. E-posta alınmaz (DAT-01).
- **`import_rule`:** kaynak, bölge, tesis türü, tür kodları, uzaklık, en düşük güven, iletişim şartı, aranan ve istenmeyen kelimeler, bir çalışmadaki üst sınır (en çok 100), sıklık, `next_run_at`, `version`.
- **`import_run`:** çalışma kaydı; başlatan (`schedule`, `manual`), sonuç (`ok`, `nochange`, `no_source`, `failed`), sayılar, hata kodu. 90 gün tutulur; eskisini kuralın kendi çalışması siler.
- **`candidate`:** durum `new`, `duplicate`, `converted`, `rejected`. `(source, external_id)` tektir. Olası tekrarda benzeyen tesis ya da aday yazılır. Ret telefon, site ve adresi siler.
- **Tekrar ölçüsü** (`catalog_match`): 300 metre içinde aynı ya da birbirini içeren ad (en az 5 harf), ya da aynı telefon.
- **Çalıştırma:** `run_next_rule()` zamanı gelmiş tek kuralı `FOR UPDATE SKIP LOCKED` ile alır, önce sıradaki tarihi yazar, sonra çalıştırır. Hata olursa o çalışmanın adayları geri alınır, hata kodu kayda geçer ve kural sırasını kaybetmez.
- **Yetki (AZ-05):** `app_admin` `source`, `import_rule`, `import_run` ve `v_candidate` görünümünü okur; `candidate` ve `source_place` tablolarını okuyamaz. Yazma `admin_save_rule`, `admin_delete_rule`, `admin_run_rule`, `admin_decide_candidate`, `admin_convert_candidate` ile; rol oturumdan okunur ve aynı transaction'da denetim kaydı yazılır (LOG-01). `app_worker` yalnız `run_next_rule()` çalıştırır. `app_api` şemayı göremez.
- **Geri alma:** `down` şemayı siler; katalogdaki taslaklar kalır.
- Test: `packages/db/test/migrations.int.test.ts` (0076).

#### 3.3 `geo`

##### `geo.district` (PRD: District)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `level` | `text` | ✗ | `'district'` | `CHECK IN ('district','neighbourhood')` | MVP'de yalnız ilçe; mahalle ileride |
| `parent_id` | `uuid` | ✓ | — | FK `district`; `CHECK ((level = 'neighbourhood') = (parent_id IS NOT NULL))` | — |
| `province_name` | `text` | ✗ | — | `≤ 40` | İl |
| `district_name` | `text` | ✗ | — | `≤ 60`; `UNIQUE (province_name, district_name, level)` | İlçe |
| `slug` | `text` | ✗ | — | `UNIQUE` | — |
| `name_search` | `text` | ✗ | — | — | Katlanmış "ilçe il"; `GIN gin_trgm_ops` (`GET /v1/districts?q=`) |
| `centroid` | `geography(Point,4326)` | ✗ | — | — | İlçe seçildiğinde çıkış noktası temsilcisi |
| `centroid_cell_id` | `bigint` | ✗ | — | H3 r8 `CHECK` | Radar'a giden değer |
| `boundary` | `geography(MultiPolygon,4326)` | ✓ | — | — | Kaynağı Açık soru (§6) |
| `source` | `text` | ✗ | — | `CHECK IN ('manual','ibb_open_data','other')` | Lisans izi |
| `source_ref` | `text` | ✓ | — | — | Veri seti adı ve sürümü |
| `created_at`, `updated_at` | — | ✗ | — | — | — |

##### `geo.grid_cell` (PRD: GridCell)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `cell_id` | `bigint` | ✗ | PK; H3 r8 `CHECK` | — |
| `center` | `geography(Point,4326)` | ✗ | — | Hücre merkezi; rotalama başlangıcı |
| `district_id` | `uuid` | ✓ | FK `district` | Merkezin düştüğü ilçe |
| `first_seen_at`, `last_used_at` | `timestamptz` | ✗ | — | Tembel ekleme (kullanıldıkça) |

- Bu tablo kullanıcıya bağlanmaz; yalnız "hangi hücrelerden arama yapıldı" bilgisini taşır.

##### `geo.routing_dataset`

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `version` | `text` | ✗ | PK | Ör. `osm-tr-<tarih>/valhalla-<sürüm>` |
| `osm_extract_date` | `date` | ✗ | — | — |
| `engine`, `engine_version` | `text` | ✗ | — | Valhalla ([40-architecture.md](40-architecture.md)) |
| `attribution` | `text` | ✗ | — | "© OpenStreetMap" (ODbL atfı; [10-api-feasibility.md](10-api-feasibility.md) B6) |
| `activated_at` | `timestamptz` | ✓ | `UNIQUE (activated_at IS NOT NULL) WHERE retired_at IS NULL` yerine uygulama tek etkin sürüm tutar | — |
| `retired_at` | `timestamptz` | ✓ | — | — |

##### `geo.travel_time_cache` (PRD: TravelTimeCache)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `origin_cell_id` | `bigint` | ✗ | — | PK parçası; FK `grid_cell` | — |
| `place_id` | `uuid` | ✗ | — | PK parçası; FK yok (§1.5) | — |
| `profile` | `text` | ✗ | `'auto'` | PK parçası; `CHECK IN ('auto')` | MVP'de yalnız özel araç (PRD §4.1) |
| `routing_dataset` | `text` | ✗ | — | FK `routing_dataset` | Etkin sürümden farklıysa bayat sayılır |
| `duration_s` | `integer` | ✓ | — | `CHECK (duration_s >= 0)` | Tek yön, trafiksiz (RAD-05 AC2) |
| `distance_m` | `integer` | ✓ | — | `CHECK (distance_m >= 0)` | — |
| `status` | `text` | ✗ | — | `CHECK IN ('ok','unreachable','approx')`; `CHECK (status <> 'ok' OR duration_s IS NOT NULL)` | `approx`: kuş uçuşundan türetilmiş (PRD §4.7) |
| `computed_at` | `timestamptz` | ✗ | `now()` | — | — |
| `expires_at` | `timestamptz` | ✗ | — | — | `computed_at + 7 gün` (PRD §4.2) |

- İndeks: PK; `(place_id)` (tesis konumu değişince geçersiz kılma); `(expires_at)`.
- `approx` satırları önbelleğe en fazla 1 saat yazılır; rotalama dönünce gerçek değerle değişir.
- **Uygulandı (GEO-02, migration 0011):** Kısıtlar sıkılaştırıldı: `status = 'unreachable'` ⇔ süre ve mesafe `NULL`; süre 0–172.800 sn, mesafe 0–3.000.000 m; `expires_at` `computed_at`'ten sonra ve en çok 7 gün (`approx` için en çok 1 saat). Uygulama `approx` satırı **yazmaz** (yaklaşık süre her aramada yeniden hesaplanır; kısıt ileride gerekirse diye duruyor). Önbellek yalnız bu tablodadır, Redis'te süre anahtarı yok ([40-architecture.md](40-architecture.md) §10.2). Ön hesap için `catalog.v_published_place_point` görünümü (tesisin yalnız kimliği, kategorisi, bölgesi ve noktası) yalnız `app_worker`'a açık.

##### `geo.isochrone_cache` (RAD-10, S)

> **Uygulandı (25.12.2026, migration 0091).** Alan yalnız çizildiği için `geography` yerine GeoJSON koordinatları `jsonb` olarak durur (en çok 512 KB). Satır hesaplandığı rota sürümünü taşır; etkin sürüm değişince yenilenir. Süresi geçeni `travel-matrix-prewarm` işi siler. Kullanıcıya bağlı değildir.

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `origin_cell_id` | `bigint` | ✗ | PK parçası; FK `grid_cell` | — |
| `minutes` | `smallint` | ✗ | PK parçası; `CHECK (minutes BETWEEN 30 AND 240 AND minutes % 15 = 0)` | — |
| `profile` | `text` | ✗ | PK parçası | — |
| `routing_dataset` | `text` | ✗ | FK | — |
| `area` | `jsonb` | ✗ | GeoJSON MultiPolygon koordinatları; boş olamaz | Haritada menzil alanı |
| `computed_at`, `expires_at` | `timestamptz` | ✗ | — | 7 gün |

---

#### 3.4 `weather`

##### `weather.forecast_cache` (PRD: ForecastCache)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `lat_e1` | `smallint` | ✗ | — | PK parçası; `CHECK BETWEEN -900 AND 900` | `round(enlem × 10)`: 0,1° ızgara |
| `lon_e1` | `smallint` | ✗ | — | PK parçası; `CHECK BETWEEN -1800 AND 1800` | `round(boylam × 10)` |
| `provider` | `text` | ✗ | — | PK parçası; `CHECK IN ('open_meteo','openweather')` | Birincil ve yedek (PRD §4.6) |
| `model` | `text` | ✓ | — | — | Sağlayıcı modeli (ör. hangi NWP); lisans izi |
| `fetched_at` | `timestamptz` | ✗ | — | — | — |
| `expires_at` | `timestamptz` | ✗ | — | `CHECK (expires_at <= fetched_at + interval '3 hours')` | Tazelik 3 saat |
| `forecast_start`, `forecast_end` | `timestamptz` | ✗ | — | — | Kapsanan ufuk |
| `hourly` | `jsonb` | ✗ | — | — | `[{t, tempC, precipMm, precipProb, windKmh, gustKmh, code}]` |
| `daily` | `jsonb` | ✓ | — | — | Günlük özet |
| `status` | `text` | ✗ | — | `CHECK IN ('ok','partial','error')` | — |
| `attribution` | `text` | ✗ | — | — | "Weather data by Open-Meteo.com" ([10-api-feasibility.md](10-api-feasibility.md) B1.1) |

- Tablo yalnız **son** anlık görüntüyü tutar (upsert); hava geçmişi biriktirilmez. OpenWeather satırları `expires_at`'ten sonra silinir; çünkü ücretsiz ve self-servis planlar ODbL altında ve kalıcı saklama önerilmiyor ([10-api-feasibility.md](10-api-feasibility.md) B1.3).
- Tesisin hücresi sorgu anında hesaplanır: `round(ST_Y(location::geometry) * 10)`, `round(ST_X(location::geometry) * 10)`.
- **Uygulama notu (13.12.2026, WX-01; `0010_weather_forecast.sql`):**
  - Hücre yalnız SQL'de hesaplanır: `catalog.v_published_place_cell` (`security_barrier`) görünümü `round((lat * 10)::numeric)::smallint` verir. `numeric` yuvarlama yarımları sıfırdan uzağa yuvarlar; JS ve PostgreSQL'in kayan nokta farkı hücreyi değiştirmez. Görünüm yalnız yayındaki tesisi ve yalnız `place_id, lat_e1, lon_e1` sütunlarını verir; worker tesis görünümünü (ad, konum) okuyamaz.
  - Ek kısıtlar: `model` `^[a-z0-9_]{1,40}$`; `expires_at > fetched_at`; `forecast_end > forecast_start` ve en çok 17 gün; `hourly` 1–400 elemanlı dizi; `daily` boş ya da dizi; `attribution` 1–120 karakter. İndeks `forecast_cache_fetched_idx (fetched_at)` saklama ve ön ısıtma atlaması için.
  - Upsert yalnız daha yeni tahminle yazar (`WHERE fetched_at < EXCLUDED.fetched_at`); eş zamanlı api ve worker yazımı eskiyi yeniye yazamaz. `daily` şimdilik boş: günlük özet saatlik veriden okuma anında hesaplanır.
  - Saklama `retention.weather` yerine ön ısıtma işinin sonunda (3 saatte bir): 48 saatten eski satır ve süresi geçen OpenWeather satırı silinir.

---

#### 3.5 `radar`

##### `radar.ranking_version` (PRD: RankingVersion)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `version` | `integer` | ✗ | — | PK | Her arama bu değeri kaydeder (PRD §4.3) |
| `w_vibe`, `w_weather`, `w_budget`, `w_drive`, `w_freshness`, `w_diversity` | `numeric(4,3)` | ✗ | — | Her biri `CHECK BETWEEN 0 AND 1`; `CHECK (w_vibe + w_weather + w_budget + w_drive + w_freshness + w_diversity = 1.000)` | Sürüm 1: 0,30 / 0,25 / 0,15 / 0,15 / 0,10 / 0,05 |
| `params` | `jsonb` | ✗ | — | — | Hava ufku (0–7 tam, 8–16 yarım), fırtına cezası (≥ 40 puan), tazelik cezaları, çeşitlilik kuralları, AI anlamsal harman tavanı (%30) |
| `status` | `text` | ✗ | `'draft'` | `CHECK IN ('draft','active','retired')`; `UNIQUE (status) WHERE status = 'active'` | Tek etkin sürüm |
| `reason` | `text` | ✗ | — | `≤ 500` | ADM-09 AC3 |
| `created_by_admin_id` | `uuid` | ✗ | — | FK | — |
| `approved_by_admin_id` | `uuid` | ✓ | — | FK; `CHECK (approved_by_admin_id IS NULL OR approved_by_admin_id <> created_by_admin_id)` | Öneri: etkinleştirme dört göz |
| `created_at`, `activated_at`, `retired_at` | `timestamptz` | — | — | — | Bir önceki sürüme dönüş = eskiyi yeniden `active` yapmak |

- Ağırlıklar `platform.setting`'te değil burada tutulur; `GET /v1/radar/ranking` bu tablodan okur (RAD-08 AC2).
- **Uygulandı (RAD-08, 14.12.2026):** `GET /v1/radar/ranking` yalnız `active` ve `retired` sürümleri gösterir; `draft` ve olmayan sürüm aynı 404 (onaylanmamış ağırlık yayımlanmaz). Yanıta yalnız sürüm, `activated_at`, ağırlıklar ve parametrelerden kurulan açıklama metni girer; `reason` ve yönetici kimlikleri girmez (API-02). Arama ve bu uç aynı okuyucuyu kullanır: kayıtlı sürümün biçimi bozuksa ikisi de 503 (EXC-01). Şema değişikliği yok.

##### `radar.saved_search` (RAD-11; uygulandı 25.12.2026, migration `0088_saved_search_place_questions.sql`)
Kullanıcının adıyla sakladığı sorgu. Arama kaydına bağlı değildir; o kayıt 30 günde silinir.
- `id`, `user_id` (FK `app_user`, `CASCADE`), `name` (1–60, kullanıcı başına tekil, denetim karakteri yok), `origin_cell_id` (H3, çözünürlük 8; İL-10), `origin_district_id`, `time_window` (kapalı aralık), `query` (`jsonb`), `created_at`.
- Kullanıcı başına en çok 20 satır: tetikleyici, hata `saved_search_limit_ck`.
- RLS: `saved_search_owner`, yalnız sahibi. `app_worker` ve `app_admin` tabloyu okuyamaz; panel toplam sayıyı `platform.admin_saved_search_count()` ile alır.
- Veri dökümünde `savedSearches` bölümü.

##### `radar.radar_search` (PRD: RadarSearch)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | `searchId` |
| `actor_kind` | `text` | ✗ | — | `CHECK IN ('anonymous','user','guest')` | — |
| `user_id` | `uuid` | ✓ | — | FK yok | Hesap silmede satırlar silinir |
| `trip_id` | `uuid` | ✓ | — | FK yok | Grup radarı (GRP-05) |
| `source` | `text` | ✗ | — | `CHECK IN ('form','ai_parse','group')` | — |
| `origin_cell_id` | `bigint` | ✓ | — | H3 r8 `CHECK`; `CHECK (source = 'group' OR origin_cell_id IS NOT NULL)` | Yalnız hücre; ham koordinat yok (RAD-02 AC2) |
| `origin_district_id` | `uuid` | ✓ | — | — | — |
| `time_window` | `tstzrange` | ✗ | — | `CHECK (NOT isempty(time_window))` | Süre 4 saat–3 gece (uygulama) |
| `stay_nights` | `smallint` | ✗ | — | `CHECK BETWEEN 0 AND 3` | 0 = günübirlik |
| `max_drive_minutes` | `smallint` | ✓ | — | `CHECK (max_drive_minutes BETWEEN 30 AND 240 AND max_drive_minutes % 15 = 0)` | — |
| `adults`, `children` | `smallint` | ✗ | — | `adults BETWEEN 1 AND 20`; `children BETWEEN 0 AND 10`; `adults + children <= 20` | PRD §4.1 |
| `pets_count`, `pets_size` | `smallint`, `text` | ✗/✓ | `0`/— | `pets_count BETWEEN 0 AND 5`; `CHECK ((pets_count > 0) = (pets_size IS NOT NULL))` | RAD-03 AC2 |
| `budget_pp_max_kurus` | `bigint` | ✓ | — | `CHECK BETWEEN 0 AND 10000000` | 0–100.000 TL |
| `budget_mode` | `text` | ✓ | — | `CHECK IN ('strict','flexible')`; `CHECK ((budget_mode IS NULL) = (budget_pp_max_kurus IS NULL))` | — |
| `accommodation_types` | `text[]` | ✗ | `'{}'` | `CHECK (accommodation_types <@ ARRAY['bungalow','campsite','glamping','hotel','guesthouse','tiny_house'])` | PRD Ek A.4 |
| `vibe_tags` | `jsonb` | ✗ | `'[]'` | — | `[{tag, required}]`; ≤ 8 |
| `region_ids` | `uuid[]` | ✗ | `'{}'` | `CHECK (cardinality(region_ids) <= 10)` | PRD Ek A.4 `regionIds` (opsiyonel hedef filtresi; ör. "Sapanca'da"). Boş dizi = filtre yok. Diziye FK kurulamaz; değerler `catalog.region` (`status = 'active'`) karşısında uygulamada doğrulanır |
| `result_limit` | `smallint` | ✗ | `8` | `CHECK BETWEEN 3 AND 20` | — |
| `ranking_version` | `integer` | ✗ | — | FK `ranking_version` | — |
| `weather_status` | `text` | ✗ | — | `CHECK IN ('available','stale','partial','out_of_range','unavailable')` | RAD-06 AC3; API `weatherStatus` ile aynı değerler (11.12.2026 hizalaması) |
| `routing_status` | `text` | ✗ | — | `CHECK IN ('ok','approx','unavailable')` | — |
| `candidate_count`, `result_count` | `integer` | ✗ | — | `>= 0` | Boş sonuç oranı metriği |
| `group_summary` | `jsonb` | ✓ | — | `CHECK ((source = 'group') = (group_summary IS NOT NULL))`, nesne | Grup radarı özeti `{memberCount, unconstrainedCount, budgetApplied, budgetMode}` (GRP-05 AC6); tutar ve üye kimliği yok. Uygulandı (migration 0021) |
| `relaxations` | `jsonb` | ✓ | — | — | Gevşetme önerileri ve gerçek sayılar (RAD-09). Uygulandı (14.12.2026): yalnız sonuç 0 iken dolu (`[{kind, description, patch, resultCount}]`, en çok 3); sonuç varken null. Okuma aynı diziyi döner |
| `data_as_of` | `timestamptz` | ✗ | — | — | Katalog okuma anı |
| `request_id` | `text` | ✗ | — | — | — |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `expires_at` | `timestamptz` | ✗ | — | `created_at + 30 gün` | NFR-10 |

- **Serbest metin his girdisi (`freeText`) saklanmaz.** Yalnız ondan çıkarılan yapılandırılmış etiketler saklanır (PRD AI-01 AC3: sağlık gibi özel nitelikli veri kaydedilmez).
- İndeks: `(expires_at)`; `(user_id, created_at DESC) WHERE user_id IS NOT NULL` (RAD-11 ve silme).
- Bölümleme MVP'de yok; günlük toplu silme yeterli (§15). 10 milyon satırı aşarsa günlük bölümlemeye geçilir.
- **Uygulandı (RAD-A, migration 0012, 13.12.2026):** Tablodaki taslaktan sapmalar:
  - `stay_type` (`day_trip` | `overnight` | null) eklendi; null "konaklama fark etmez" demektir ve `stay_nights` de null olur. Günübirlikte `stay_nights = 0`.
  - `routing_status` API değerleriyle aynı: `available` | `approximate`.
  - Yanıtı yeniden kurmak için `forecast_issued_at` (yalnız `out_of_range` ve `unavailable` iken null), `in_coverage` ve `coverage_region_ids` eklendi.
  - `created_at` ve `expires_at` yalnız veritabanında kurulur (`expires_at = created_at + 30 gün` kısıtı); `app_api`'nin bu sütunlara ve `id`'ye yazma yetkisi yok. `app_api` güncelleyemez, silemez.
  - Satır düzeyi güvenlik: okuma politikası anonim kaydı herkese, kullanıcı kaydını yalnız sahibine açar; yazma politikası aktör bağlamıyla aynı tür ve kimliği ister (anonim bağlam kullanıcı adına yazamaz).
  - Saklama `radar.purge_expired_searches(batch)` SECURITY DEFINER fonksiyonuyla; `app_worker` tabloyu okuyamaz, yalnız bu fonksiyonu çağırır (`radar-retention`, her gece 03:45, 1.000'lik gruplar).
  - `ranking_version` ve `platform.feature_flag`'de ilk sürüm sistem tohumudur (yönetici kimliği null); sonraki her sürümü bir yönetici yazar (`*_creator_ck`, `feature_flag_actor_ck`). Bayrak tablosu bu dilimde yalnız `radar.anonymous.enabled` ile tohumlandı; sürüm tablosu ve yazma yolu ADM-09 ile geldi (0079).
  - `plan_suggestion` aday üretimiyle geldi (RAD-B, migration 0013; aşağıdaki not).

##### `radar.plan_suggestion` (PRD: PlanSuggestion)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | `planId` |
| `search_id` | `uuid` | ✗ | — | FK `radar_search` `ON DELETE CASCADE` | Modül içi |
| `rank` | `smallint` | ✗ | — | `CHECK BETWEEN 1 AND 20`; `UNIQUE (search_id, rank)` | — |
| `place_id` | `uuid` | ✗ | — | FK yok; `UNIQUE (search_id, place_id)` | Bir tesis listede bir kez (PRD §4.4) |
| `region_id`, `district_id` | `uuid` | ✗ | — | — | Çeşitlilik kuralı için |
| `score` | `numeric(5,2)` | ✗ | — | `CHECK BETWEEN 0 AND 100` | — |
| `score_components` | `jsonb` | ✗ | — | — | `{vibe, weather, budget, drive, freshness, diversity}` ham (0–1) ve ağırlıklı katkı; toplam = skor (RAD-08 AC1) |
| `reasons` | `jsonb` | ✗ | — | — | En çok 3 neden kodu + parametre (metin değil) |
| `drive_minutes` | `smallint` | ✓ | — | — | — |
| `drive_is_approx` | `boolean` | ✗ | `false` | — | — |
| `cost_pp_min_kurus`, `cost_pp_max_kurus` | `bigint` | ✓ | — | `CHECK (cost_pp_min_kurus <= cost_pp_max_kurus)` | Aralık (İL-04) |
| `cost_total_min_kurus`, `cost_total_max_kurus` | `bigint` | ✓ | — | Aynı | — |
| `weather_confidence` | `text` | ✗ | — | `CHECK IN ('full','low','none')` | 0–7 / 8–16 / ufuk dışı |
| `weather_summary` | `jsonb` | ✓ | — | — | — |
| `plan` | `jsonb` | ✗ | — | — | Bileşen anlık görüntüsü: konaklama + ünite kombinasyonları, aktiviteler, yeme-içme, zaman çizelgesi, her fiyatın gözlem kimliği, tarihi ve kaynağı, belge türü/no/doğrulama tarihi |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |

- `plan` JSON şeması [43-api.md](43-api.md)'deki `PlanSuggestion` şemasıyla aynı sürümü taşır (`plan.schemaVersion`).
- **Uygulandı (RAD-B, migration 0013, 13.12.2026):** Tablodaki taslaktan sapmalar ve eklenenler:
  - Kısıtlar: `reasons` en çok 3 öğelik dizi, `score_components` nesne, `plan` nesne ve `schemaVersion` anahtarını taşır; `drive_minutes` 0–600; kişi başı ve toplam tutar ikisi birden boş ya da ikisi birden dolu (alt ≥ 0, alt ≤ üst); `weather_summary` boş ya da nesne.
  - `plan` gövdesi: `PlanSuggestion`'ın bileşim alanları (bölge, konaklama ve ünite seçenekleri, aktiviteler, yeme-içme, yol, zaman çizelgesi, maliyet, uyarılar, yönlendirme bağlantıları, beyan) ile `schemaVersion: 1`, `scoringVersion: "rad-1"`, `weatherScoringVersion: "wx-1"`. Kimlik, sıra, skor, döküm (`score_components`), neden kodları (`reasons`) ve hava özeti (`weather_summary`) sütunlarda; okuma yanıtı bunlardan yeniden kurulur, neden metni koddan üretilir.
  - Fiyatın gözlem kimliği gövdeye yazılmadı; her maliyet kaleminde gözlem tarihi ve kaynağı var (`CostComponent.observedAt`, `source`). Belge bilgisi tesis kartında.
  - Satır düzeyi güvenlik: okuma politikası aramanın görünürlüğünü izler (`EXISTS` ile `radar_search`; anonim arama herkese, kullanıcı araması yalnız sahibine). Ekleme politikası yalnız aramayı oluşturan işleme izin verir (`radar_search.xmin = pg_current_xact_id()`): başka bir işlem, aynı kullanıcı da olsa, var olan aramaya plan ekleyemez (AZ-02).
  - `app_api` yalnız ekler ve okur; `created_at` sütununa yazamaz, güncelleyemez, silemez. Plan kimliğini uygulama üretir (yanıttaki `planId` ile aynı). `app_worker` tabloyu göremez; arama silinince planlar `ON DELETE CASCADE` ile silinir.
  - İki görünüm eklendi: `catalog.v_published_place_tag_false` (yalnız yayındaki tesislerin "yok" olarak doğrulanmış etiketleri; sert his filtresi, RAD-04 AC2; `security_barrier`) ve `catalog.v_published_place_district` (yayındaki tesisin ilçe kimliği; `v_published_place` yalnız ilçe adını verir, çeşitlilik kuralı kimlik ister). `app_api` temel tabloyu okuyamaz.
- **Uygulandı (PLC-05, 14.12.2026):** Plan ayrıntısı (`GET /v1/radar/searches/{searchId}/plans/{planId}`) bu tablodan `search_id` ve `id` birlikte koşul olarak okunur; başka aramanın planı bu aramanın altından açılmaz (AZ-04). Saklanan gövde değişmez, okuma anında yaşlandırılır: kalemin gözlem tarihi 45 günü geçtiyse "güncel olmayabilir", 90 günü geçtiyse tutar gizlenir ve toplam kalan kalemlerden yeniden hesaplanır (PLC-02 AC2; arama 30 gün saklandığı için gözlem bu sürede eşiği aşabilir). Arama okuması da aynı kuralı uygular. `cost_*_kurus` sütunları arama anındaki değerdir; yanıt bunlardan kurulmaz. Şema değişikliği yok.

##### `radar.plan_share` (PLC-06, S)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `token_hash` | `bytea` | ✗ | — | `UNIQUE` | `shareId` 256 bit rastgele token; URL'deki değer |
| `place_id`, `region_id` | `uuid` | ✗ | — | FK yok | — |
| `plan` | `jsonb` | ✗ | — | — | `plan_suggestion.plan` kopyası; çıkış noktası ve kişisel veri yok (PLC-06 AC1) |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `expires_at` | `timestamptz` | ✗ | — | — | Varsayım: 90 gün |
| `revoked_at` | `timestamptz` | ✓ | — | — | — |

- Paylaşım görüntülenirken tesis `v_published_place`'te değilse "Tesis artık listelenmiyor" gösterilir; anlık görüntüdeki belge bilgisi tek başına yayın sayılmaz (İL-01).
- **Uygulandı (PLC-06, migration 0029, 14.12.2026):** Tanımdan sapmalar ve eklemeler:
  - **Süre:** 30 gün (43-openapi). 90 gün varsayımı bırakıldı. `expires_at = created_at + 30 gün` CHECK'iyle (`plan_share_expiry_ck`); iki sütunu da veritabanı kurar, `app_api` yazamaz.
  - **Token:** `shareId` 256 bit rastgele token (base64url, 43 karakter); spec'teki `ShareId` UUID'den `ShareToken`'a çevrildi. `token_hash` 32 bayt (`plan_share_token_hash_ck`).
  - **`revoked_at` yok:** iptal ucu tanımlı değil; link süresi dolunca kapanır.
  - **`plan_id` eklendi (FK yok):** yalnız plan başına sınır için; yanıtta yer almaz. Arama silinince (30 gün) arayana bağ kalmaz, paylaşım kendi süresince okunur.
  - **Hazır mesaj sütunları:** `check_in`, `nights` (yalnız konaklamalı planda, ikisi birlikte; gece 1–60), `guests` (1–50), `pets`. WhatsApp hazır mesajı yalnız bunları taşır (PLC-03 AC2).
  - **Kopya kuralı (`plan_share_plan_ck`):** `plan` nesnedir ve `region`, `timeline`, `weather`, `cost`, `warnings` taşır. Arayana göre hesaplanan anahtarlar (`id`, `rank`, `score`, `scoreBreakdown`, `reasons`, `travel`, `memberFit`) ile `outboundLinks`, `origin`, `query` bulunamaz. Varış ve dönüş öğesinde `time` olamaz (yol süresinden türer; `jsonb_path_exists`). Bağlantılar ve beyan okumada kurulur.
  - **Tetikleyici (`plan_share_enforce`, BEFORE INSERT):** kaynak plan süresi geçmemiş bir aramada olmalı; tesis ve bölge kaynakla aynı olmalı (`plan_share_source_ck`). Kaynak plan satırı kilitlenir ve geçerli paylaşım sayısı 10'u aşamaz (`plan_share_limit_ck`, RES-01); eşzamanlı eklemede de.
  - **Satır düzeyi güvenlik:** ekleme politikası kaynak planın aktöre görünmesini ister (plan okuma politikası aramanın görünürlüğünü izler). Okuma politikası yok: `app_api` tabloyu okuyamaz; okuma yalnız `radar.shared_plan(token_hash)` SECURITY DEFINER fonksiyonuyla ve yalnız geçerli paylaşımın kopya alanlarıyla.
  - **Saklama:** `radar.purge_expired_shares(batch)` süresi geçenleri gruplar hâlinde siler; `radar-retention` işi aramalardan sonra çağırır. `app_worker` yalnız bu fonksiyonu çağırır.

---

#### 3.6 `trips`

- **Uygulandı (GRP-C + GRP-01, migration 0014, 14.12.2026):** Bu dilimde altı tablo kuruldu: `trip`, `trip_member`, `member_constraint`, `trip_status_transition`, `poll`, `poll_option`. `trip_invite` GRP-02 ile geldi (aşağıdaki not). Diğerleri (`member_merge_request`, `vote`, `trip_decision`, maliyet, program, liste) kendi dilimlerinde gelecek. Tanımdan sapmalar ve eklemeler:
  - **Anonim oylama plan sütunu:** `trip.anonymous_votes` eklendi (`Trip.settings.anonymousVotes`). Plan ayarı açılınca açık oylamalar da anonim olur; yeni oylama ayarı plandan alır. Plan ve oylama düzeyinde anonimlik yalnız açılır, kapanmaz: `trip_status_guard` ve `poll_guard` tetikleyicileri (`trip_anonymous_votes_ck`, `poll_anonymous_ck`). Kapalı oylama yeniden açılmaz (`poll_reopen_ck`). S-20 güncellendi.
  - **Durum makinesi:** `trip_status_guard` (BEFORE UPDATE) yalnız PRD §6.3 çiftlerini kabul eder (`trip_status_transition_ck`). Geçişin zaman damgasını kurar. `decided → planning` güncel kararı (`current_decision_id`) ve `decided_at`'i boşaltır; karar satırı kalır. Uygulamadaki tabloyla eşliği birim testi denetler. Genel `platform.state_transition_rule` tablosu (§4.6) yerine plana özel tetikleyici seçildi: tek varlık, sabit ve küçük tablo.
  - **Geçiş kaydı:** `trip_status_transition` her geçişte yazılır. `decided → planning` gerekçesiz olamaz (`trip_status_transition_reason_ck`); aktör üye ise üye kimliği zorunlu.
  - **Plan sınırı:** Kullanıcı başına en çok 20 aktif (`draft`, `planning`, `decided`) organizatörlük (GRP-01 AC3). `trip_member` eklenirken `enforce_active_trip_limit` kullanıcı satırını `FOR NO KEY UPDATE` ile kilitleyip sayar; eşzamanlı iki oluşturmadan biri bekler ve sınırı görür (`trip_active_limit_ck`, BUS-02). Üye ya da ortak organizatör olarak katılım sayılmaz.
  - **Seçenek sınırı:** tarih oylamasında 10, plan oylamasında 8 etkin seçenek (`enforce_poll_option_limit`, oylama satırı kilitlenir). Plan türü başına tek açık oylama (`poll_open_type_uq`). Tarih aralığı en çok 31 gün (seçenek ve plan penceresi).
  - **Kimlikler uygulamada üretilir:** `trip`, `trip_member` ve `poll` kimliklerinin varsayılanı yok. Oluşturma işleminde satırlar `RETURNING` olmadan yazılır; çünkü dönen satır okuma politikasından geçmelidir ve üyelik henüz yoktur.
  - **Ertelenen anahtarlar:** Üyeye bağlı bileşik yabancı anahtarlar (`removed_by`, `merged_into`, geçiş aktörü, oylamayı açan ve kapatan, seçeneği ekleyen) `DEFERRABLE INITIALLY DEFERRED`. Plan silinince üyeler ve iki kat aşağıdaki seçenekler aynı ifadede CASCADE ile gider; anlık denetim zincirin ortasında çalışıp silmeyi reddederdi (test ve saklama işi). Tek başına üye silmek yine COMMIT'te reddedilir. `trip_booking_owner_fk` `DEFERRABLE INITIALLY IMMEDIATE`.
  - **Henüz anahtarı olmayan sütunlar:** `trip.current_decision_id` (GRP-08, `trip_decision` gelince). `trip_member.joined_via_invite_id` anahtarını GRP-02'de aldı (`trip_member_joined_via_invite_fk`, ertelenmiş). İkisine de api yazamaz.
  - **Görünümler ertelendi:** `v_member_constraint_*` (GRP-05). Bu dilimde kısıt satırını api yalnız ekler, okuyamaz. Görünümler GRP-04'te (migration 0018) geldi; aşağıdaki `member_constraint` notu.
  - **Radar planından oluşturma (GRP-01 AC1):** Plan, aramanın penceresiyle (`date_window`) ve bölgesiyle (`region_hint_id`) açılır. Bir tarih ve bir plan oylaması açılır; ikisine de ilk seçenek eklenir. Plan seçeneği `plan_snapshot` (PlanSnapshot) ve `source_plan_suggestion_id` taşır; Radar planına yabancı anahtar yok (arama 30 gün sonra silinir). Organizatörün kısıtı aramadan kopyalanır: çıkış hücresi ve ilçe, menzil, bütçe, zorunlu ve tercih edilen etiketler; evcil hayvan bilgisi üyelik satırına. Anonim aramanın çıkış noktası kopyalanmaz (aramanın sahibi yok; konum kişisel veri). Kopyalanan çıkış hücresi r8 (H3) olarak kalır.
  - **Sentetik tohum:** Yeniden tohumlamada sentetik tesise bağlı plan seçenekleri silinir (yalnız yerel ve test verisi; gerçek tesis silinmez, yayından kalkar).
  - **Yetki:** `app_api` şema `USAGE`, iki kapsam fonksiyonu `EXECUTE`; `trip` ve `trip_member` `SELECT`; ekleme ve güncelleme yalnız sütun düzeyinde (envanter `packages/db/test/migrations.int.test.ts`). Durum zaman damgaları, sayaçların güncellenmesi, karar ve oluşturan sütunları yazılamaz; silme yok. `app_worker`'ın şemaya erişimi yok (tamamlanma ve saklama işleri kendi dilimlerinde).
  - Testler: `packages/db/test/migrations.int.test.ts` (3 grup planı testi: satır kapsamı, durum tetikleyicisi, sınırlar), `apps/api/test/trips.int.test.ts` (10), `apps/api/test/unit/trip-policy.unit.test.ts` (7).

##### `trips.trip` (PRD: Trip)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `title` | `text` | ✗ | — | `char_length BETWEEN 3 AND 80` | GRP-01 AC2 |
| `description` | `text` | ✓ | — | `≤ 1000`; düz metin | — |
| `status` | `text` | ✗ | `'draft'` | `CHECK IN ('draft','planning','decided','completed','archived','cancelled')` | §6.3 |
| `members_can_add_options` | `boolean` | ✗ | `false` | — | PRD `settings.membersCanAddOptions` |
| `ai_enabled` | `boolean` | ✗ | `true` | — | Plan için AI anahtarı, `settings.aiEnabled` (BE-A G-02, 0053) |
| `region_hint_id` | `uuid` | ✓ | — | FK `catalog.region` (izinli) | Paylaşım kartında bölge adı |
| `date_window` | `daterange` | ✓ | — | — | Organizatörün ön tarih aralığı |
| `current_decision_id` | `uuid` | ✓ | — | Bileşik FK `(id, current_decision_id)` → `trip_decision(trip_id, id)` `DEFERRABLE INITIALLY DEFERRED` | Döngüsel ilişki; ertelenmiş |
| `booking_owner_member_id` | `uuid` | ✓ | — | Bileşik FK `(id, booking_owner_member_id)` → `trip_member(trip_id, id)` `DEFERRABLE` | "Rezervasyonu kim yapıyor?" (GRP-08 AC2) |
| `created_by_user_id` | `uuid` | ✓ | — | FK yok | Hesap silmede NULL |
| `active_member_count` | `smallint` | ✗ | `0` | `CHECK (active_member_count BETWEEN 0 AND max_members)` | Atomik sayaç (§10) |
| `max_members` | `smallint` | ✗ | `30` | `CHECK BETWEEN 2 AND 50` | GRP-02 AC4 (S-12 açık) |
| `co_organizer_count` | `smallint` | ✗ | `0` | `CHECK BETWEEN 0 AND 3` | GRP-14 AC1 |
| `decided_at`, `completed_at`, `archived_at`, `cancelled_at` | `timestamptz` | ✓ | — | — | — |
| `cancel_reason` | `text` | ✓ | — | `≤ 280` | — |
| `deleted_at` | `timestamptz` | ✓ | — | — | Organizatör planı sildi; hemen gizlenir, purge işi siler |
| `purge_after` | `timestamptz` | ✓ | — | — | Tamamlanma + 24 ay, iptal + 24 ay, kayıtlı üye kalmadı + 30 gün (§15) |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- **Plan silme uygulandı (BE-A G-01, 18.12.2026): migration `0052_contract_gaps.sql`, uç `DELETE /v1/trips/{tripId}?version=N`.**
  - Silme `deleted_at = now()` ve `purge_after = now()` yazar; plan bütün okuma yollarından hemen kalkar, verisi `trip-purge`'ün (03:50) sonraki çalışmasında fiziksel olarak silinir. Misafir oturumları planla birlikte gider.
  - `app_api`'ye yalnız `UPDATE (deleted_at, purge_after)` verildi. `trips.trip_delete_guard()` tetikleyicisi (yalnız `app_api` rolünde): silme yalnız planın etkin organizatörü aktörken ve `purge_after` doluyken (`trip_delete_actor_ck`); silinen plan geri getirilemez, `purge_after` boşaltılamaz (`trip_deleted_final_ck`). Sahip ve SECURITY DEFINER bakım fonksiyonları (hesap silme, temizlik) bu bariyerin dışında.
  - Olay `trip.deleted` (`tripId`, `deletedByMemberId`) → `notify-fanout`: `trips.notice_deleted_audience(trip)` (yalnız `app_worker`) silinmiş planın kayıtlı üyelerini verir; silen ve misafirler hariç her birine `trip_deleted` bildirimi. Bildirimin `trip_id` alanı boştur, böylece temizlikten sonra da kalır (90 gün). Yalnız uygulama içi; e-posta ve push yok.
  - ~~**Varsayım:** temizlik bildirim dağıtımından önce çalışırsa üyeler bildirim almaz.~~ Codex denetimi 4 (D4-05) ile kapandı; aşağıdaki 0055 notu.

- **Codex denetimi 4 düzeltmeleri (18.12.2026): migration `0055_audit4_fixes.sql`.**
  - **Silinen plan hemen kapanır (D4-02):** `trips.actor_trip_ids`, `actor_member_ids`, `actor_manager_trip_ids` ve `actor_member_in` yalnız silinmemiş planları sayar. Bu yardımcılara dayanan bütün satır politikaları (plan, üyelik, oylama, karar, defter, grup Radar araması ve planları, paylaşım oluşturma, AI kaydı) silme commit'inden hemen sonra, `trip-purge` beklenmeden kapanır. `radar.enforce_plan_share` grup aramasının planı silinmişse kopyayı reddeder (`plan_share_source_ck`). Daha önce oluşturulmuş genel paylaşım kopyaları kendi süreleriyle kalır (plandan bağımsız tasarlanmış kopya).
  - **Temizlik zamanı (D4-01):** `trip_delete_guard` (yalnız `app_api`): canlı planda `purge_after` yalnız silmeyle (`deleted_at` ile birlikte) değişir, aksi halde `trip_purge_actor_ck`. Silmede iki zamanı veritabanı kurar (`now()`); gönderilen değer yok sayılır. Silinen planda iki sütun da değişmez (`trip_deleted_final_ck`). `trips.purge_due_trips` yalnız silinmiş ya da etkin organizatörü kalmamış (hesap silme sonrası, 0040) planı siler; zamanı bir yolla kurulmuş canlı plan silinmez.
  - **AI kaydı (D4-03, D4-08):** tekil indeks `ai_action_state_uq (trip_id, feature, facts_digest) WHERE status IN ('draft','published','withdrawn')`, eski `ai_action_active_uq`'nun yerine. Geri alma, sürmekte olan bir isteğin son yazmasıyla yarışsa da aynı oy durumuna yeni satır yazılmaz: yazma geri alma commit'ini bekler ve çakışır. `ai_action_guard`: onaylayan ve onay zamanı yalnız taslak → yayımlanmış geçişinde yazılır, diğer geçişlerde eski değerle aynı kalır (`ai_action_immutable_ck`).
  - **Bekleme listesi pazarlama isteği (D4-04):** yeni sütun `identity.waitlist_entry.marketing_requested_at timestamptz NULL`. `identity.join_waitlist` pazarlama isteğini rıza kaydı olarak yazmaz, yalnız bu zamanı kurar (yalnız yeni kayıtta). `identity.due_iys_consents` yalnız hesap (`user`) izinlerini verir; bekleme listesi konusundaki eski bekleyen kayıtlar `not_applicable` olur. Adres doğrulama adımı sahip kararını bekliyor ([EKSIKLER_VE_GELISTIRME_PLANI.md](../EKSIKLER_VE_GELISTIRME_PLANI.md) §5).
  - **Silme bildirimi alıcıları (D4-05):** yeni tablo `trips.deleted_trip_recipient` (`trip_id`, `member_id`, `user_id` FK → `identity.app_user` `ON DELETE CASCADE`, `trip_title`, `created_at`; PK `(trip_id, member_id)`; plana FK yok). `trip_deleted_recipients_trg` (AFTER UPDATE OF `deleted_at`, yalnız NULL → dolu) kayıtlı ve etkin üyeleri plan adıyla yazar. `trips.notice_deleted_audience` artık bu tablodan tüketir (DELETE … RETURNING, bildirim yazımıyla aynı transaction); temizlik önce çalışsa da alıcı kaybolmaz, tekrar teslimde liste boştur. Dağıtılmamış satır 30 günden sonra temizlikte gider. Uygulama rollerine yetki yok; RLS açık, politika yok.

- **AI işlem kaydı uygulandı (BE-A G-02, 18.12.2026): migration `0053_ai_actions.sql`.** Ayrıntı ve uçlar: [42-ai-architecture.md](42-ai-architecture.md) (AI-04 altında G-02 uygulama notu).
  - `trips.trip.ai_enabled` (plan anahtarı) ve `identity.app_user.ai_enabled` (kişisel anahtar): `boolean NOT NULL DEFAULT true`.
  - `trips.ai_action` sütunları:
    - `id`, `trip_id` (FK, plan silinince silinir), `feature` (`decision_summary`);
    - `requested_by_member_id` (bileşik FK, ertelenmiş);
    - `model_id` (1–100) ve `prompt_version` (1–60);
    - `input_summary` (1–300, satır sonu yok; yalnız sayı) ve `output_text` (1–2000, NFC);
    - `facts_digest` (32 hex) ve `cost_micros` (≥ 0);
    - `status` (`draft`, `published`, `superseded`, `withdrawn`);
    - `approved_by_member_id`, `approved_at`, `withdrawn_by_member_id`, `withdrawn_at`;
    - `created_at`, `updated_at`, `version`.
  - Kısıtlar:
    - onaylayan ve zamanı birlikte; taslakta yok; yayımlanmış ve yerini bırakmışta var;
    - geri alınmış ⇔ geri alan ve zamanı dolu.
  - İndeksler:
    - `(trip_id, created_at DESC, id DESC)`;
    - tekil `(trip_id, feature, facts_digest) WHERE status IN ('draft','published')` (0055'te `withdrawn` da eklendi: `ai_action_state_uq`);
    - tekil `(trip_id, feature) WHERE status = 'published'`.
  - Tetikleyici `trips.ai_action_guard()`:
    - içerik sütunları değişmez;
    - geçişler yalnız taslak → yayımlanmış | geri alınmış ve yayımlanmış → yerini bırakmış | geri alınmış;
    - sürüm birer artar ve onay kesindir (0055: onay alanları yalnız taslak → yayımlanmış geçişinde yazılır);
    - `approved_at` ve `withdrawn_at` veritabanı saatidir;
    - `app_api`'de onaylayan ve geri alan aktörün kendi üyeliğidir.
  - Satır politikası:
    - okuma: plan katılımcıları;
    - ekleme: isteyen kendi üyeliğiyle, yalnız taslak;
    - güncelleme: organizatör ve ortak organizatör.
  - Yetkiler:
    - `app_api`: SELECT; INSERT yalnız içerik sütunları; UPDATE yalnız durum, onay, geri alma ve sürüm sütunları;
    - `app_worker`: yok.

- `CHECK (status NOT IN ('decided','completed','archived') OR current_decision_id IS NOT NULL)`.
- İndeks: `(status, updated_at)`; `(purge_after) WHERE purge_after IS NOT NULL`; `(status) WHERE status = 'decided'` (tamamlanma işi; bitiş tarihi karar satırında).

##### `trips.trip_status_transition`

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | — |
| `trip_id` | `uuid` | ✗ | FK `trip` `CASCADE` | — |
| `from_status`, `to_status` | `text` | ✗ | — | — |
| `actor_kind` | `text` | ✗ | `CHECK IN ('member','system')` | — |
| `actor_member_id` | `uuid` | ✓ | Bileşik FK; `CHECK ((actor_kind = 'member') = (actor_member_id IS NOT NULL))` | — |
| `reason` | `text` | ✓ | `≤ 280`; `decided → planning` için zorunlu (uygulama) | §6.3 |
| `created_at` | `timestamptz` | ✗ | — | — |

##### `trips.trip_member` (PRD: TripMember)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK; `UNIQUE (trip_id, id)` | Bileşik FK hedefi |
| `trip_id` | `uuid` | ✗ | — | FK `trip` | — |
| `user_id` | `uuid` | ✓ | — | FK `identity.app_user` `RESTRICT` (izinli) | Misafirde NULL; bağlandıktan sonra değişmez (§4.7) |
| `display_name` | `text` | ✗ | — | `char_length BETWEEN 2 AND 40` | Ayrılan/silinen üyede "Ayrılan üye"/"Silinmiş üye" |
| `role` | `text` | ✗ | — | `CHECK IN ('organizer','co_organizer','member','guest')` | Plan bazlı rol (PRD Ek A.9) |
| `rsvp` | `text` | ✗ | `'pending'` | `CHECK IN ('pending','going','maybe','not_going')` | — |
| `pets_count` | `smallint` | ✗ | `0` | `CHECK BETWEEN 0 AND 5` | — |
| `pets_size` | `text` | ✓ | — | `CHECK IN ('small','medium','large')` | — |
| `car_seats` | `smallint` | ✓ | — | `CHECK BETWEEN 0 AND 8` | GRP-04 AC1 |
| `guest_email_normalized` | `text` | ✓ | — | `CHECK (role = 'guest' OR guest_email_normalized IS NULL)` | Misafirin isteğe bağlı e-postası (GRP-03 AC1) |
| `guest_email_verified_at` | `timestamptz` | ✓ | — | — | "Ben zaten katıldım" akışı |
| `joined_via_invite_id` | `uuid` | ✓ | — | Bileşik FK `(trip_id, joined_via_invite_id)` → `trip_invite(trip_id, id)` | — |
| `joined_at` | `timestamptz` | ✗ | `now()` | — | — |
| `removed_at` | `timestamptz` | ✓ | — | — | — |
| `removal_kind` | `text` | ✓ | — | `CHECK IN ('left','removed','merged','account_deleted')`; `CHECK ((removed_at IS NULL) = (removal_kind IS NULL))` | — |
| `removed_by_member_id` | `uuid` | ✓ | — | Bileşik FK | — |
| `merged_into_member_id` | `uuid` | ✓ | — | Bileşik FK `(trip_id, merged_into_member_id)` → `trip_member(trip_id, id)`; `CHECK (merged_into_member_id <> id)`; `CHECK ((merged_into_member_id IS NOT NULL) = (removal_kind = 'merged'))` | Aynı plan içinde birleştirme (PRD §6.5) |
| `anonymized_at` | `timestamptz` | ✓ | — | — | Hesap silme ya da ayrılma anonimleştirmesi |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- `CHECK (role <> 'guest' OR user_id IS NULL)` ve `CHECK (role = 'guest' OR user_id IS NOT NULL OR anonymized_at IS NOT NULL)`.
- `UNIQUE (trip_id, user_id) WHERE user_id IS NOT NULL AND removed_at IS NULL`: bir hesap bir planda tek etkin üyelik.
- `EXCLUDE USING btree (trip_id WITH =) WHERE (role = 'organizer' AND removed_at IS NULL) DEFERRABLE INITIALLY DEFERRED`: en fazla bir organizatör; sahiplik devri tek transaction'da iki satırı günceller (§4.7).
- İndeks: `(user_id) WHERE removed_at IS NULL` (RLS ve "planlarım"); `(trip_id) WHERE removed_at IS NULL`.

##### `trips.member_constraint` (PRD: `TripMember.constraints`)

Kısıtlar ayrı tabloda: bütçe tutarı yalnız üyenin kendisine görünür (GRP-05 AC2, API-02); ayrı tablo ve ayrı görünüm bu ayrımı kolaylaştırır.

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `member_id` | `uuid` | ✗ | — | PK | — |
| `trip_id` | `uuid` | ✗ | — | Bileşik FK `(trip_id, member_id)` → `trip_member` `CASCADE` | — |
| `origin_cell_id` | `bigint` | ✓ | — | H3 r8 `CHECK` | `originCellId` |
| `district_id` | `uuid` | ✓ | — | FK `geo.district` (izinli) | — |
| `district_name` | `text` | ✓ | — | `≤ 60` | Diğer üyelere görünen tek konum bilgisi |
| `max_drive_minutes` | `smallint` | ✓ | — | 30–240, 15'in katı | — |
| `budget_pp_max_kurus` | `bigint` | ✓ | — | `CHECK BETWEEN 0 AND 10000000` | Başkalarına yalnız "bütçe kısıtı var" bilgisi gider |
| `budget_mode` | `text` | ✓ | — | `CHECK IN ('strict','flexible')` | — |
| `required_tags` | `text[]` | ✗ | `'{}'` | `CHECK (cardinality(required_tags) <= 8)` | Kodlar `catalog.tag`'e karşı uygulamada doğrulanır |
| `preferred_tags` | `text[]` | ✗ | `'{}'` | Aynı | Grup radarında "etiket oyu" (GRP-05 AC3) |
| `updated_at`, `version` | — | ✗ | — | — | — |

- Görünümler: `trips.v_member_constraint_self` (tam), `trips.v_member_constraint_peer` (`district_name`, `max_drive_minutes`, `has_budget boolean`, `required_tags`; koordinat ve tutar yok).
- **Uygulandı (GRP-04, migration 0018, 14.12.2026): RSVP ve kısıt görünümleri.**
  - `v_member_constraint_self`: aktörün etkin üyeliklerine ait kayıt, tam. `v_member_constraint_peer`: aktörün planlarındaki etkin üyelerin özeti; yukarıdaki dört sütun ile `member_id` ve `trip_id`. Hücre, ilçe kimliği, tutar, bütçe türü ve tercih etiketleri yok.
  - İki görünüm sahip yetkisiyle çalışır; kapsam koşulu görünümün içindedir (`actor_member_ids()`, `actor_trip_ids()`) ve `security_barrier` açıktır. `app_api` tabloyu doğrudan okuyamaz; görünümlere yalnız `SELECT` izni var.
  - RSVP yazması: `trip_member_self_update` politikası (`UPDATE`, yalnız aktörün etkin üyelikleri) ve sütun izni (`rsvp`, `pets_count`, `pets_size`, `car_seats`, `updated_at`, `version`). Rol, hesap, ad, misafir e-postası ve ayrılma sütunları bu yoldan değişmez. `trip_member`'da `updated_at` tetikleyicisi yok; uygulama yazar.
  - Testler: `packages/db/test/migrations.int.test.ts` ("RSVP (GRP-04)": başkasının satırı, sütun izni, CHECK'ler, görünüm sütunları, ayrılan üye), `apps/api/test/trip-members.int.test.ts` (3).
- **Uygulandı (GRP-05 birinci parça, 14.12.2026): kısıt yazma.** Migration yok; `packages/db/grants.sql`'de iki yetki eklendi.
  - `app_api`: `UPDATE (origin_cell_id, district_id, district_name, max_drive_minutes, budget_pp_max_kurus, budget_mode, required_tags, updated_at, version)` ve yalnız `SELECT (member_id, version)` (güncellemenin WHERE koşulu ve sürüm artışı için). Satır politikası `member_constraint_self` aktörün kendi satırıyla sınırlar. Tablo yine okunamaz (`SELECT *` reddedilir), silinemez; tercih etiketleri, üye ve plan kimliği bu yoldan değişmez.
  - Testler: `packages/db/test/migrations.int.test.ts` ("RSVP (GRP-04)" testine eklendi), `apps/api/test/trip-members.int.test.ts` ("kısıtlar (GRP-05 AC1–AC2)").
- **Uygulandı (GRP-05 ikinci parça, migration 0021, 14.12.2026): grup radarı.**
  - `trips.group_radar_members(trip)`: SECURITY DEFINER, `search_path = pg_catalog`. Yalnız aktörün etkin üyesi olduğu planda (`actor_trip_ids()`) satır döner; RSVP'si `going`/`maybe` olan etkin üyeler ve her durumda organizatör. Sütunlar: üye kimliği, rol, RSVP, evcil hayvan, "kısıt var mı", çıkış hücresi, ilçe kimliği, menzil, bütçe, kip, şart ve tercih etiketleri. Ad ve ilçe adı dönmez; api üye kimliğini de yanıta koymaz. `app_api` tabloyu yine okuyamaz; değerler yalnız motor girdisine gider.
  - `radar.radar_search.group_summary` (yukarıdaki tablo) ve `radar_search_trip_summary_ck`. Kısıt adı alfabetik sırada `radar_search_trip_ck`'ten sonra gelir; PostgreSQL CHECK'leri ada göre sınadığı için eski kısıtın hata metni değişmez.
  - Satır politikaları yeniden kuruldu: form aramasında eski kural (anonim herkese, kullanıcı yalnız sahibine). Grup araması `trip_id = ANY(actor_trip_ids())` ile planın etkin üyelerine okunur; yazmada da plan aktörün planı olmalı ve aktör türü ile kimliği eşleşmeli (kullanıcı kendi adına, misafir misafir bağlamında). Anonim, plan dışı ve ayrılan üye yazamaz.
  - `trips.poll_option`: `SELECT (id, poll_id, trip_id, poll_type, start_date, end_date, removed_at)` (tarih seçeneğini pencereye çevirmek için). Anlık görüntü (`plan_snapshot`) okunamaz. Tablonun RLS'si planın üyeleriyle sınırlar. (GRP-06'da okuma izni genişledi; yukarıdaki `trips.vote` notu.)
  - Geri alma: eski politikalar döner, grup satırları silinir, sütun, kısıt ve fonksiyon kaldırılır.
  - Testler: `packages/db/test/migrations.int.test.ts` ("grup radarı (GRP-05)"), `apps/api/test/group-radar.int.test.ts`.
- **Uygulandı (GRP-14 birinci parça, migration 0019, 14.12.2026): rol ve üyelik yönetimi** (`trip_member` için; §4.7).
  - `trips.set_member_role(target, role)`: aktör RLS bağlamındaki kullanıcıdır ve planın organizatörü olmalıdır. Plan, sonra üyeler kimlik sırasıyla kilitlenir. Sonuçlar: `changed`, `transferred` (eski organizatör `co_organizer`), `unchanged`, `limit` (ortak organizatör 3), `self`, `guest`, `forbidden`, `not_found`. Değişen üyelerin ve planın `version`'ı artar; `co_organizer_count` aynı transaction'da güncellenir.
  - `trips.end_membership(target)`: aktör kullanıcı ya da plana bağlı misafir. Kendisi → `left` (organizatörse `organizer_must_transfer`); başkası → organizatör ya da ortak organizatör, hedef organizatör değilse `removed` (`removed_by_member_id` dolu). Sayaçlar ve plan sürümü güncellenir, `booking_owner_member_id` boşalır, `member_constraint` satırı silinir. Misafir oturumlarını uygulama aynı transaction'da kapatır.
  - `trip_member_organizer_guard_trg`: organizatör satırının rolü değişir ya da ayrılırsa commit'te etkin organizatör aranır (`trip_member_organizer_required`). Silinmiş ya da `purge_after` dolu planda atlanır (hesap silme dilimi bu istisnayı kullanacak).
  - `display_name` sütun izni: üye kendi adını `trip_member_self_update` politikasıyla değiştirir. Rol, sayaç ve ayrılma sütunlarına `app_api` doğrudan yazamaz.
  - Sonraki dilimler `end_membership`'e ekleme yapacak: harcamaların "Ayrılan üye" adıyla kalması (ledger). Oyların silinmesi GRP-06'da fonksiyon yerine `trip_member` tetikleyicisiyle geldi (`trips.vote` notu).
  - Testler: `packages/db/test/migrations.int.test.ts` ("rol ve üyelik yönetimi (GRP-14)"), `apps/api/test/trip-members.int.test.ts` (3 yeni).
- **Uygulandı (GRP-14 ikinci parça, migration 0020, 14.12.2026): misafir birleştirme ve cihaz bağlama kodu** (§10.4, VM-19).
  - `trips.member_merge_request` aşağıdaki tanımla kuruldu; `method` değerlerine `guest_claim` eklendi (hesaba bağlarken birleştirme kaydı). `app_api` tabloyu yalnız okur (RLS: organizatörler ya da kaynak veya hedef üye). Yazma yalnız fonksiyonlarla.
  - Ek kısıtlar: öneren kendi önerisini onaylayamaz (`member_merge_request_self_accept_ck`, 31 J-15); `applied_at` yalnız `accepted` satırda; kaynak başına tek açık öneri (kısmi tekil indeks).
  - `trips.propose_member_merge(source, target)`, `trips.accept_member_merge(request, version)`, `trips.merge_self_email(target, challenge)`, `trips.merge_guest_into_account(guest)`: aktörü RLS bağlamından okur, kuralları yeniden denetler, sonucu metin olarak döner. Süresi dolan öneri ilk erişimde `expired`, üyesi ayrılan öneri `cancelled` olur.
  - `trips.apply_member_merge` (yetki verilmez; yalnız bu fonksiyonlar çağırır): kısıt kaydını taşır, hedefin RSVP'si `pending` ise kaynağınkini alır, rezervasyon sorumluluğunu taşır, kaynağı `merged` ve `merged_into_member_id` ile kapatır, sayaçları ve sürümleri günceller, kaynağı içeren diğer açık önerileri kapatır. Oy, harcama, transfer ve öğe taşıma kendi dilimleriyle buraya eklenecek.
  - `self_email`: kod (`guest_merge`, kaynak üyeye bağlı) aynı transaction'da tüketilmiş olmalı; adres hedefin doğrulanmış misafir adresi ya da hedef hesabın adresi olmalı. `trips.guest_merge_email_matches` kod isteğinde kullanılır: eşleşme yoksa kod üretilmez.
  - `identity.device_link_code`: `code_hmac` 32 bayt (HMAC(pepper, plan ‖ kod)), 10 dakika üst sınırı. Açık kodlar plan içinde tekil (kısmi tekil indeks); üyenin tek açık kodu olmasını uygulama sağlar (yeni kod öncekileri iptal eder). Tetikleyici üretimde etkin misafir üyeyi ve onun bu plandaki geçerli misafir oturumunu ister; kimlik, plan, üye, kod ve süre sonradan değişmez. `app_api` yalnız `consumed_at`, `consumed_session_id` ve `revoked_at` sütunlarını günceller; silme yok.
  - `trips.device_link_target_ok(trip, member)`: bağlanacak üyenin etkin misafir ve planın uygun durumda olduğunu denetler.
  - Testler: `packages/db/test/migrations.int.test.ts` ("misafir birleştirme (GRP-14)", "cihaz bağlama kodu (GRP-14)"), `apps/api/test/member-merge.int.test.ts` (4).

##### `trips.member_merge_request` (PRD §6.5: onaylı misafir birleştirme)

Organizatör ya da ortak organizatör iki üyenin aynı kişi olduğunu **önerir**; birleştirilecek misafir cihazlarından birinde **onaylar**. Misafir, e-posta doğrulamasıyla birleştirmeyi kendisi de başlatabilir (PRD §6.5). Birleştirme ancak onaydan sonra, tek transaction'da uygulanır (§10.4).

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK; `UNIQUE (trip_id, id)` | `requestId` |
| `trip_id` | `uuid` | ✗ | — | FK `trip` `CASCADE` | — |
| `source_member_id` | `uuid` | ✗ | — | Bileşik FK `(trip_id, source_member_id)` → `trip_member(trip_id, id)` | Birleşip kapanacak kayıt; `role = 'guest'` olmalı (trigger; CHECK başka satıra bakamaz) |
| `target_member_id` | `uuid` | ✗ | — | Bileşik FK; `CHECK (target_member_id <> source_member_id)` | Kalacak kayıt (misafir ya da kayıtlı üye) |
| `method` | `text` | ✗ | — | `CHECK IN ('organizer_proposal','self_email')` | — |
| `proposed_by_member_id` | `uuid` | ✗ | — | Bileşik FK | Öneren; `self_email`'de kaynak ya da hedef üye |
| `status` | `text` | ✗ | `'pending'` | `CHECK IN ('pending','accepted','rejected','cancelled','expired')` | — |
| `accepted_by_member_id` | `uuid` | ✓ | — | Bileşik FK; `CHECK (accepted_by_member_id IS NULL OR accepted_by_member_id IN (source_member_id, target_member_id))`; `CHECK ((status = 'accepted') = (accepted_by_member_id IS NOT NULL))` | Onay yalnız birleştirilen kişinin kendi oturumlarından birinden gelir |
| `email_verified_at` | `timestamptz` | ✓ | — | `CHECK (method <> 'self_email' OR email_verified_at IS NOT NULL)` | `self_email` yolunda OTP (`purpose = 'guest_merge'`) doğrulama anı |
| `decided_at` | `timestamptz` | ✓ | — | `CHECK ((status = 'pending') = (decided_at IS NULL))` | — |
| `expires_at` | `timestamptz` | ✗ | — | `CHECK (expires_at <= created_at + interval '72 hours')` | Varsayım: 48 saat |
| `applied_at` | `timestamptz` | ✓ | — | `CHECK (applied_at IS NULL OR status = 'accepted')` | Birleştirme transaction'ının commit anı |
| `created_at`, `version` | — | ✗ | — | — | — |

- `UNIQUE (trip_id, source_member_id) WHERE status = 'pending'`: bir kaynak için tek açık öneri.
- Onay transaction'ı isteği `FOR UPDATE` kilitler ve `status = 'pending' AND expires_at > now()` koşuluyla `accepted` yapar; birleştirme aynı transaction'da uygulanır (§10.4). İki eşzamanlı onaydan yalnız biri etkili olur.
- Organizatör onaylayamaz (kendi kaynağı ya da hedefi değilse `accepted_by_member_id` CHECK'i reddeder). Bu, organizatörün tek başına birleştirmesiyle doğan kimliğe bürünme riskini kapatır ([31-group-trip-journey.md](31-group-trip-journey.md) J-15).

##### `trips.trip_invite` (PRD: TripInvite)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK; `UNIQUE (trip_id, id)` | — |
| `trip_id` | `uuid` | ✗ | — | FK `trip` `CASCADE` | — |
| `purpose` | `text` | ✗ | `'trip_join'` | `CHECK (purpose = 'trip_join')` | Amaç ayrımı: başka amaçlı token'lar başka tablolarda; çapraz kullanım yapısal olarak imkânsız (AUT-03, GRP-02 AC3) |
| `token_hash` | `bytea` | ✗ | — | `UNIQUE`; 32 bayt | 256 bit token'ın SHA-256'sı (GRP-02 AC1) |
| `created_by_member_id` | `uuid` | ✗ | — | Bileşik FK | — |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `expires_at` | `timestamptz` | ✗ | — | `CHECK (expires_at > created_at AND expires_at <= created_at + interval '60 days')` | Varsayılan 14 gün (GRP-02 AC2) |
| `max_uses` | `integer` | ✓ | — | `CHECK BETWEEN 1 AND 50` | — |
| `use_count` | `integer` | ✗ | `0` | `CHECK (use_count >= 0 AND (max_uses IS NULL OR use_count <= max_uses))` | Atomik artış (§10) |
| `revoked_at` | `timestamptz` | ✓ | — | — | Anında geçersiz |
| `revoked_by_member_id` | `uuid` | ✓ | — | Bileşik FK | — |

- İndeks: `(trip_id) WHERE revoked_at IS NULL`.
- Önizleme (`GET /v1/invites/{token}`) RLS dışında, yalnız başlık, tarih aralığı ve bölge adı döndüren `SECURITY DEFINER` fonksiyonla yapılır (§5).
- **Uygulandı (GRP-02, migration 0015, 14.12.2026).** Tanımdan sapmalar ve eklemeler:
  - **Kullanım sınırı 1–30** (`trip_invite_max_uses_ck`). Tanımdaki 1–50 yerine spec'teki sınır alındı (`InviteCreateInput.maxUses`); plan en çok 50 kişidir ama tek linkle 30'dan fazla katılım beklenmiyor. `NULL` sınırsız demektir.
  - **Etkin davet sınırı 10.** Plan başına en çok 10 iptal edilmemiş ve süresi dolmamış davet (`enforce_trip_invite_limit`, BEFORE INSERT, `SECURITY DEFINER`). Plan satırı `FOR NO KEY UPDATE` ile kilitlenir; eşzamanlı iki eklemeden biri bekler ve sınırı görür (`trip_invite_active_limit_ck`, RES-01, BUS-02).
  - **Değişmezler** (`trip_invite_guard`, BEFORE UPDATE): token hash'i, plan, amaç, oluşturan, oluşturma ve bitiş zamanı, kullanım sınırı değişmez (`trip_invite_immutable_ck`). İptal tek yönlü ve kesindir (`trip_invite_revoked_final_ck`); iptal zamanı veritabanı saatidir, istemcinin verdiği tarih yok sayılır. `use_count` yalnız birer artar (`trip_invite_use_count_step_ck`). Bu kurallar sahip rol için de geçerlidir.
  - **Kısıtlar:** hash 32 bayt (`trip_invite_token_hash_ck`); iptal zamanı ile iptal eden birlikte dolu ya da boş (`trip_invite_revoked_ck`); `use_count` 0 ile `max_uses` arasında.
  - **Önizleme fonksiyonu:** `trips.invite_preview(token_hash)` tek satır döner: davet ve plan kimliği, başlık, etkin bölgenin adı, pencere başı ve sonu, durum, `is_full`, plan sürümü. Üye adı ve sayısı dönmez. Yalnız geçerli davette satır döner: amaç doğru, iptal yok, süre dolmamış, kullanım kalmış, plan silinmemiş ve durumu `draft`, `planning` ya da `decided`. Geçersiz her durumda satır yoktur; uygulama tek tip 404 döner (AZ-04). Sütun adı `is_full` (`full` SQL'de ayrılmış sözcük).
  - **Paylaşım kartı fonksiyonları (uygulandı, GRP-12, 14.12.2026, migration `0028_share_cards.sql`):** `trips.invite_share_card(invite_id)` ve `trips.trip_share_card(trip_id)` kimliksiz OG görseli için tek satır döner: plan kimliği, başlık, etkin bölgenin adı, tarih aralığı (karar varsa karar tarihleri, yoksa plan aralığı), karar varsa ve tesis yayındaysa tesis adı (`plan_snapshot->>'placeName'`), geçerli karar kimliği ve plan sürümü (imza denetimi için). Üye adı ve sayısı dönmez. **Ek (BE-A G-03, 18.12.2026, migration `0054_share_card_status.sql`; denetim O-08):** iki dış fonksiyon açık tarih ve yer oylamasını (`date_poll_open`, `plan_poll_open`) da döner; plan kartı karar verilmişse katılım sayısını (`going_count`: `rsvp = 'going'` ve çıkarılmamış üye; kararsızken NULL) döner; davet kartında bu sütun hiç yok (GRP-02 AC5). Değerler yeni iç yardımcı `trips.share_card_status` üzerinden okunur; `app_api` onu çağıramaz. İmza mesajı değişmedi, kart adresleri aynı. Davet kartı önizlemeyle aynı geçerlilik kuralına uyar; plan kartı silinmemiş ve `draft`, `planning`, `decided` ya da `completed` planda döner. İki fonksiyon ortak iç yardımcı `trips.share_card_fields` üzerinden okur; `app_api` yalnız iki dış fonksiyonu çağırır, `app_worker` hiçbirini.
  - **RLS:** okuma, ekleme ve iptal yalnız planın organizatörü ve ortak organizatörüne (`trips.actor_manager_trip_ids()`, `SECURITY DEFINER`). Ekleme isteyenin kendi üyeliğiyle, `use_count = 0` ve iptalsiz olmalı. Üye, yabancı ve bağlamsız istek satır görmez.
  - **Sütun yetkileri:** `app_api` `token_hash` ve `purpose` okuyamaz; ekleyebileceği sütunlar `id`, `trip_id`, `token_hash`, `created_by_member_id`, `expires_at`, `max_uses`; güncelleyebileceği sütunlar yalnız `revoked_at` ve `revoked_by_member_id`. Silme yok. `app_worker`'ın erişimi yok. Kullanım sayacını katılım dilimi (GRP-03) artıracak; yetkisi o dilimde verilecek.
  - **Bitiş zamanı** veritabanında hesaplanır (`now() + make_interval(days => n)`); uygulama saati kullanılmaz.
  - Testler: `packages/db/test/migrations.int.test.ts` (2 davet testi ve yetki envanteri), `apps/api/test/trip-invites.int.test.ts` (8), `apps/api/test/unit/trip-invites.unit.test.ts` (4).
- **Uygulandı (GRP-03, migration 0016, 14.12.2026): katılım.** `trips.join_trip(token_hash, member_id, display_name, guest_email)` tek yazma yoludur (`SECURITY DEFINER`); `app_api` `use_count` ve `active_member_count`'a doğrudan yazamaz.
  - Aktör `app.actor_kind`'den okunur: `user` üye olur (e-posta verilemez), `anonymous` ya da `guest` misafir olur. Bağlamsız çağrı reddedilir.
  - Davet satırı `FOR UPDATE` ile kilitlenir; iptal edilmiş, süresi ya da kullanım hakkı dolmuş davet ve kapanmış ya da silinmiş plan aynı `unavailable` sonucunu alır. Plan satırı da kilitlenir; `active_member_count >= max_members` ise `full`.
  - Kullanıcı zaten etkin üyeyse `already_member` döner; sayaç tüketilmez.
  - Katılımda üye satırı (`joined_via_invite_id`, misafirde `guest_email_normalized`) eklenir; `use_count`, `active_member_count` ve plan `version` birer artar.
  - `trips.guest_member_is_active(trip_id, member_id)` misafir oturumunun her istekteki üyelik denetimidir.
  - Testler: `packages/db/test/migrations.int.test.ts` ("katılım (GRP-03)": eşzamanlı son hak, dolu plan, geçersiz davetler, bağlam kuralları), `apps/api/test/trip-join.int.test.ts` (10).
- **Uygulandı (ACC-04, migration 0017, 14.12.2026): hesaba yükseltme ve e-postayla dönüş.** Üç dar `SECURITY DEFINER` fonksiyon; `app_api` üye satırını doğrudan güncelleyemez.
  - `trips.claim_guest_member(member_id)`: aktör `app.actor_kind = 'user'` ve `app.user_id`'den okunur, başka bağlamda reddedilir. Hesap `active` değilse `account_inactive` döner. Plan, sonra üye satırı `FOR UPDATE` ile kilitlenir (katılımla aynı sıra). Rol `guest` değilse `already_claimed`, hesap planda zaten etkin üyeyse `already_member` (mevcut üyelik), üye çıkarılmış ya da plan silinmişse `unavailable` döner. Aksi hâlde satır hesaba bağlanır: `user_id`, `role = 'member'`, misafir e-postası ve doğrulama zamanı `NULL` (`trip_member_guest_email_ck`), üye ve plan `version` birer artar. Üye kimliği değişmez; ona bağlı oy, harcama ve öğeler korunur. Kayıt birleştirme (§10.4) GRP-14 ikinci parçasında `trips.merge_guest_into_account` ile geldi.
  - `trips.find_rejoin_guest(token_hash, email)`: iptal edilmemiş ve süresi geçmemiş davetin planında, adresi eşleşen etkin misafir üyeyi döner (kullanım hakkı önemli değil). Birden çoksa önce adresi doğrulanmış, sonra en son katılan.
  - `trips.confirm_guest_email(member_id, email)`: üye satırını kilitler; etkin misafir ve adres eşleşiyorsa `guest_email_verified_at`'i ilk seferde yazar ve `first_verification` döner. Uygulama ilk doğrulamada üyenin önceki misafir oturumlarını kapatır (`revoke_reason = 'security'`; 43-api ACC-04 notu).
  - `otp_challenge.trip_member_id`: `guest_upgrade`'de misafir çerezindeki üye, `guest_rejoin`'de bulunan üye. Dönüşte üye bulunamazsa challenge yazılmaz.
  - Bayrak tohumu: `platform.feature_flag` `trips.guest_upgrade_bypasses_invite = true` (ADM-09 AC1, ACC-03 AC2).
  - Testler: `packages/db/test/migrations.int.test.ts` ("hesaba yükseltme (ACC-04)": eşzamanlı iki hesap, zaten üye, hesap durumu, dönüş ve doğrulama), `apps/api/test/guest-upgrade.int.test.ts` (3).

##### `trips.poll` (PRD: Poll)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK; `UNIQUE (trip_id, id)`; `UNIQUE (id, type)` | Bileşik FK hedefleri |
| `trip_id` | `uuid` | ✗ | — | FK `trip` `CASCADE` | — |
| `type` | `text` | ✗ | — | `CHECK IN ('date','plan')` | — |
| `status` | `text` | ✗ | `'open'` | `CHECK IN ('open','closed')`; `UNIQUE (trip_id, type) WHERE status = 'open'` | Türe göre tek açık oylama |
| `anonymous` | `boolean` | ✗ | `false` | Trigger: `true` olduktan sonra `false` olamaz | GRP-06 AC5 |
| `closes_at` | `timestamptz` | ✓ | — | — | Son tarih (GRP-06 AC4) |
| `closed_at` | `timestamptz` | ✓ | — | `CHECK ((status = 'closed') = (closed_at IS NOT NULL))` | — |
| `closed_by` | `text` | ✓ | — | `CHECK IN ('member','system','decision')` | — |
| `closed_by_member_id` | `uuid` | ✓ | — | Bileşik FK | — |
| `created_by_member_id` | `uuid` | ✗ | — | Bileşik FK | — |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- İndeks: `(closes_at) WHERE status = 'open' AND closes_at IS NOT NULL` (kapatma işi).

- `backup_decision_id`, `backup_reason` (GRP-15; 0086): oylama yeniden açılan bir kararın B planı oylamasıysa o karar ve nedeni (`weather`, `nature`, `place_unlisted`, `other`). İkisi birlikte dolu ya da birlikte boş; yalnız plan oylamasında (`poll_backup_ck`). Karar aynı plana ait olmalı (`poll_backup_fk`).

##### `trips.poll_option` (PRD: PollOption)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK; `UNIQUE (poll_id, id)`; `UNIQUE (trip_id, id)`; `UNIQUE (id, poll_type)` | — |
| `poll_id` | `uuid` | ✗ | — | Bileşik FK `(poll_id, poll_type)` → `poll(id, type)`; `(trip_id, poll_id)` → `poll(trip_id, id)` | Tür ve plan tutarlılığı |
| `trip_id` | `uuid` | ✗ | — | — | Bileşik FK'ler için |
| `poll_type` | `text` | ✗ | — | `CHECK IN ('date','plan')` | — |
| `start_date`, `end_date` | `date` | ✓ | — | — | Tarih seçeneği |
| `date_range` | `daterange` | ✓ | GENERATED `daterange(start_date, end_date, '[]')` STORED | — | — |
| `place_id` | `uuid` | ✓ | — | FK `catalog.place` (izinli) | Plan seçeneği |
| `plan_snapshot` | `jsonb` | ✓ | — | — | Seçenek eklendiği andaki plan (PRD `planSnapshot`) |
| `snapshot_taken_at` | `timestamptz` | ✓ | — | — | — |
| `info_changed_at` | `timestamptz` | ✓ | — | — | "Bilgiler değişti" rozeti (GRP-07 AC4) |
| `source_plan_suggestion_id` | `uuid` | ✓ | — | FK yok (radar 30 gün) | — |
| `added_by_member_id` | `uuid` | ✗ | — | Bileşik FK | — |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `removed_at` | `timestamptz` | ✓ | — | — | — |

- `CHECK ((poll_type = 'date' AND start_date IS NOT NULL AND end_date IS NOT NULL AND end_date >= start_date AND place_id IS NULL AND plan_snapshot IS NULL) OR (poll_type = 'plan' AND place_id IS NOT NULL AND plan_snapshot IS NOT NULL AND start_date IS NULL AND end_date IS NULL))`.
- `UNIQUE (poll_id, place_id) WHERE removed_at IS NULL AND poll_type = 'plan'`; `UNIQUE (poll_id, start_date, end_date) WHERE removed_at IS NULL AND poll_type = 'date'`.
- Seçenek sayısı (tarih 1–10, plan ≤ 8; GRP-06 AC1, GRP-07 AC1): `poll` satırını `FOR UPDATE` kilitleyen `BEFORE INSERT` trigger'ı sayar.

##### `trips.vote` (PRD: Vote)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `option_id` | `uuid` | ✗ | — | PK parçası | — |
| `member_id` | `uuid` | ✗ | — | PK parçası | Her üyenin her seçenekte tek oyu (GRP-06 AC2) |
| `poll_id` | `uuid` | ✗ | — | Bileşik FK `(poll_id, option_id)` → `poll_option(poll_id, id)` `CASCADE` | Seçenek başka oylamadan olamaz |
| `trip_id` | `uuid` | ✗ | — | Bileşik FK `(trip_id, member_id)` → `trip_member(trip_id, id)` `CASCADE`; `(trip_id, poll_id)` → `poll(trip_id, id)` | Üye başka plandan olamaz (AZ-04) |
| `poll_type` | `text` | ✗ | — | Bileşik FK `(poll_id, poll_type)` → `poll(id, type)` | — |
| `date_value` | `text` | ✓ | — | `CHECK IN ('yes','maybe','no')` | "Uygun / Olabilir / Uygun değil" |
| `plan_rank` | `smallint` | ✓ | — | `CHECK BETWEEN 1 AND 3`; `UNIQUE (poll_id, member_id, plan_rank)` | 3/2/1 puan (GRP-07 AC3) |
| `created_at`, `updated_at` | `timestamptz` | ✗ | `now()` | — | Birleştirmede "daha yeni olan kalır" kuralı (§10) |

- `CHECK ((poll_type = 'date' AND date_value IS NOT NULL AND plan_rank IS NULL) OR (poll_type = 'plan' AND plan_rank IS NOT NULL AND date_value IS NULL))`.
- `UNIQUE (poll_id, member_id, plan_rank)` ve `plan_rank BETWEEN 1 AND 3` birlikte "en fazla 3 sıralı seçenek" kuralını veritabanında zorlar.
- İndeks: `(poll_id, member_id)`.
- Anonim oylamada eşleşme veritabanında tutulur (tek oy kuralı için gerekli); API ve destek görünümü eşleşmeyi döndürmez (GRP-06 AC5, API-02).
- **Uygulandı (GRP-06, migration 0022, 14.12.2026): oylar.**
  - Tablo yukarıdaki gibi; CHECK'ler üçe bölündü (`vote_date_value_ck`, `vote_plan_rank_ck`, `vote_kind_ck`), tekillik adı `vote_plan_rank_uq`. Ek indeks `(trip_id, member_id)` (üyelik bitince oy silme).
  - Yazma: `vote_insert` yalnız aktörün kendi üyeliği adına. `app_api` oyu güncelleyemez; değiştirme sil + ekle (PUT tam yerine koyma). `vote_delete` yalnız kendi oyu ve oylama oy alırken (`trips.poll_accepts_votes`).
  - İkinci bariyer `vote_guard` (BEFORE INSERT/UPDATE): oylama açık ve son tarihi geçmemiş, plan `planning` ve silinmemiş (`vote_poll_open_ck`), seçenek kaldırılmamış (`vote_option_active_ck`), üye etkin (`vote_member_active_ck`). Oylama satırını `FOR SHARE` kilitler; kapatmayla yarışmaz.
  - Okuma: kendi oyu her zaman; başkasının oyu yalnız anonim olmayan oylamada ve aynı plandaysa (`vote_read`). Sayımlar `trips.poll_tallies(trip)` ile (SECURITY DEFINER; seçenek başına Uygun/Olabilir/Uygun değil, puan ve birinci tercih; üye kimliği yok; yalnız aktörün planında; ayrılan üye sayılmaz).
  - Üyelik bitince (§10): `trip_member_votes_on_end` tetikleyicisi. Ayrılan ve çıkarılan üyenin oyu silinir. Birleştirmede kaynağın oyu hedefe geçer; hedef aynı oylamada oy verdiyse oy kümelerinden daha yeni olan kalır (oylama başına, `updated_at`).
  - Son tarih (GRP-06 AC4): `trips.close_due_polls(batch)` (SECURITY DEFINER, `FOR UPDATE SKIP LOCKED`, 1–1000): süresi gelen açık oylamaları `closed_by = 'system'` ile kapatır, sürümü artırır, kimlikleri döner. Yalnız `app_worker` çalıştırır; worker oylama tablolarını okuyamaz.
  - `poll` yetkileri: `app_api` `closes_at` yazar; kapatma sütunlarını (`status`, `closed_at`, `closed_by`, `closed_by_member_id`, `version`) günceller. `poll_option` okuma izni seçenek görünümü için genişledi (`place_id`, `plan_snapshot`, `snapshot_taken_at`, `info_changed_at`, `added_by_member_id`, `created_at`); `source_plan_suggestion_id` yine okunamaz.
  - Geri alma: tablo, tetikleyici ve fonksiyonlar kaldırılır.
  - Testler: `packages/db/test/migrations.int.test.ts` ("oylar (GRP-06)"), `apps/api/test/polls.int.test.ts`.
- **Uygulandı (GRP-07 birinci parça, 14.12.2026): plan seçeneği. Migration yok.**
  - Plan seçeneği satırı 0014'teki kurallarla yazılır: `place_id`, `plan_snapshot` (nesne), `snapshot_taken_at` dolu, tarih sütunları boş; açık seçenek sınırı 8 (`poll_option_limit_ck`), aynı tesis bir kez (`poll_option_place_uq`).
  - `plan_snapshot` 43-openapi `PlanSnapshot` alanlarını ve kart hesaplanırkenki çelişkileri (`warnings`: kod, etiket, üye sayısı, metin) taşır. Üye kimliği, çıkış noktası ve bütçe tutarı yazılmaz.
  - `source_plan_suggestion_id` Radar planından eklenen seçenekte doludur; `app_api` yazar ama okuyamaz (GRP-06 yetkisi değişmedi).
  - Kart grubun katılımcılarıyla hesaplanır (`trips.group_radar_members`); kişi sayısı "Geliyorum" diyenler.
  - Testler: `apps/api/test/plan-polls.int.test.ts`; sınır ve tekillik `packages/db/test/migrations.int.test.ts` (0014).
- **Uygulandı (GRP-07 ikinci parça, 14.12.2026): "Bilgiler değişti" (AC4). Migration yok.**
  - `plan_snapshot` kartın hesaplandığı bağlamın izini (`basis`: öndeki tarih, "Geliyorum" sayısı, katılımcı kısıtlarının SHA-256 özeti) taşır; değerleri taşımaz, API yanıtına girmez.
  - `app_api` yalnız `plan_snapshot`, `snapshot_taken_at` ve `info_changed_at` sütunlarını güncelleyebilir (`grants.sql`); satır kapsamı `poll_option_member_scope`. Oylar ve seçenek kimliği değişmez.
  - Güncelleme koşulludur (`plan_snapshot->>'basis'` eski değere eşitse); eşzamanlı okumalar kartı iki kez yazmaz.

```sql
-- Örnek (açıklama amaçlı)
CREATE TABLE trips.vote (
  option_id   uuid        NOT NULL,
  member_id   uuid        NOT NULL,
  poll_id     uuid        NOT NULL,
  trip_id     uuid        NOT NULL,
  poll_type   text        NOT NULL,
  date_value  text,
  plan_rank   smallint,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vote_pk PRIMARY KEY (option_id, member_id),
  CONSTRAINT vote_option_fk FOREIGN KEY (poll_id, option_id)
    REFERENCES trips.poll_option (poll_id, id) ON DELETE CASCADE,
  CONSTRAINT vote_member_fk FOREIGN KEY (trip_id, member_id)
    REFERENCES trips.trip_member (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT vote_poll_trip_fk FOREIGN KEY (trip_id, poll_id)
    REFERENCES trips.poll (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT vote_poll_type_fk FOREIGN KEY (poll_id, poll_type)
    REFERENCES trips.poll (id, type),
  CONSTRAINT vote_value_ck CHECK (
    (poll_type = 'date' AND date_value IN ('yes','maybe','no') AND plan_rank IS NULL) OR
    (poll_type = 'plan' AND plan_rank BETWEEN 1 AND 3 AND date_value IS NULL)),
  CONSTRAINT vote_rank_uq UNIQUE (poll_id, member_id, plan_rank)
);
```

##### `trips.trip_decision` (PRD: TripDecision)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK; `UNIQUE (trip_id, id)` | — |
| `trip_id` | `uuid` | ✗ | — | FK `trip` | — |
| `decision_no` | `smallint` | ✗ | — | `UNIQUE (trip_id, decision_no)`; `CHECK (decision_no >= 1)` | PRD'de `version`; ad çakışmasın diye `decision_no` (§19) |
| `date_option_id` | `uuid` | ✗ | — | Bileşik FK `(trip_id, date_option_id)` → `poll_option(trip_id, id)`; `(date_option_id, date_option_type)` → `poll_option(id, poll_type)` | — |
| `date_option_type` | `text` | ✗ | `'date'` | `CHECK (date_option_type = 'date')` | Tür zorlaması |
| `plan_option_id` | `uuid` | ✗ | — | Aynı desen, `'plan'` | — |
| `plan_option_type` | `text` | ✗ | `'plan'` | `CHECK (plan_option_type = 'plan')` | — |
| `start_date`, `end_date` | `date` | ✗ | — | `CHECK (end_date >= start_date)` | Kopya (tamamlanma işi için) |
| `place_id` | `uuid` | ✗ | — | FK `catalog.place` (izinli) | — |
| `plan_snapshot` | `jsonb` | ✗ | — | — | Karar anındaki plan (fiyat gözlemleri dahil); sonradan değişmez |
| `decided_by_member_id` | `uuid` | ✗ | — | Bileşik FK | — |
| `differs_from_winner` | `boolean` | ✗ | — | — | — |
| `reason` | `text` | ✓ | — | `≤ 280`; `CHECK (NOT differs_from_winner OR reason IS NOT NULL)` | GRP-08 AC1 |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `superseded_at` | `timestamptz` | ✓ | — | — | Yeniden açma |
| `superseded_by_member_id` | `uuid` | ✓ | — | Bileşik FK | — |
| `supersede_reason` | `text` | ✓ | — | `≤ 280`; `CHECK ((superseded_at IS NULL) = (supersede_reason IS NULL))` | §6.3: gerekçe zorunlu |

- `UNIQUE (trip_id) WHERE superseded_at IS NULL`: tek güncel karar. Eski sürümler saklanır (§6.3).
- İndeks: `(end_date) WHERE superseded_at IS NULL` (decided → completed işi: bitiş + 24 saat).
- **Uygulandı (GRP-08 birinci parça, 14.12.2026): migration `0023_trip_decision.sql`.**
  - Tablo yukarıdaki gibi; ek sütunlar `superseded_by_member_id` (yeniden açan üye) ve `supersede_reason`. Ek indeks `(place_id) WHERE superseded_at IS NULL` (AC3, yayından kalkan tesis).
  - `trip_decision_guard` (BEFORE INSERT OR UPDATE): karar yalnız `planning` planda yazılır (`trip_decision_state_ck`); tarih ve tesis etkin seçeneklerden kopyalanır (`trip_decision_option_ck`); satır değişmez, yalnız bir kez yeniden açıldı işaretlenir ve zaman sunucudan alınır (`trip_decision_immutable_ck`).
  - `trips.trip`: `(id, current_decision_id)` → `trip_decision (trip_id, id)` ertelenmiş yabancı anahtar. Durum tetikleyicisi: güncel karar yalnız `planning → decided` geçişinde değişir (`trip_current_decision_ck`); `decided → planning` için önce güncel karar işaretlenmelidir (`trip_reopen_ck`).
  - `trips.trip_member.rsvp_updated_at`: karardan sonra RSVP teyidi (GRP-04 AC3) için.
  - `app_api`: `SELECT`, kopya sütunlarına `INSERT`, yalnız yeniden açma sütunlarına `UPDATE`; `DELETE` yok. RLS: okuma plan üyelerine; yazma yalnız kendi üye kimliğiyle.
  - Testler: `packages/db/test/migrations.int.test.ts` ("karar (GRP-08)").
- **Uygulandı (GRP-08 ikinci parça, 14.12.2026): migration `0024_decision_place_listing.sql`.**
  - `trips.decision_place_notice (decision_id PK, trip_id, place_id, unlisted_at)`: organizatöre "tesis artık listelenmiyor" olayı yazılmış kararlar. FK `(trip_id, decision_id)` → `trip_decision` `ON DELETE CASCADE`; indeks `(place_id)`. RLS açık, politika ve yetki yok.
  - `trips.sync_decision_place(place_id)` (SECURITY DEFINER, yalnız `app_worker`): tesis `catalog.v_published_place`'te yoksa güncel kararı o tesiste olan `decided` planları işaretler ve yalnız yeni işaretlenenleri döner; yayındaysa işaretleri kaldırır ve plan hâlâ o kararla kilitliyse döner. Güncel duruma baktığı için olay sırası ve tekrarı sonucu değiştirmez.
  - Görünüm (salt okunur özet, `placeNoLongerListed`) bu tabloyu kullanmaz; API katalogdan okur.

##### `trips.trip_booking` (GRP-16; uygulandı 25.12.2026, migration `0085_holidays_booking_deadlines.sql`)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `decision_id` | `uuid` | ✗ | PK; bileşik FK `(trip_id, decision_id)` → `trip_decision`, `CASCADE` | Karar başına bir satır |
| `trip_id` | `uuid` | ✗ | — | — |
| `status` | `text` | ✗ | `not_started`, `deposit_paid`, `confirmed` | Üyelerin beyanı; platform para almaz |
| `deposit_percent` | `smallint` | ✓ | 0–100 | Karar anındaki tesis kuralı |
| `deposit_due_on`, `free_cancel_until` | `date` | ✓ | — | Tesis kuralı yoksa boş |

- Satırı karar yazılınca tetikleyici açar; günler tesisin kuralından (0072) hesaplanır. Bir önceki karar aynı tesis ve aynı günler içinse durum ve düzeltilmiş günler yeni satıra taşınır (0086; GRP-15 AC5). Karar girişe az kala verildiyse kapora günü karar gününden önce olamaz.
- RLS: plan üyesi okur; organizatörler ve rezervasyon sorumlusu yazar. Uygulama rolü yalnız durumu ve iki günü değiştirebilir; sürümü tetikleyici artırır (BUS-02).
- Worker tabloyu okuyamaz: `trips.due_booking_reminders()` son güne 0–2 gün kalanları bir kez seçer (`trips.scheduled_notice`).

##### `trips.cost_estimate` (PRD: CostEstimate; yalnız karar anı görünümü)

PRD iki görünüm tanımlar: **güncel** (`basis = live`) her istekte hesaplanır, **karar anı** (`basis = decision`) karar kilitlendiğinde yazılır ve bir daha değişmez (GRP-09 AC7; Ek A.2). Bu yüzden veritabanında **yalnız karar anı görünümü** saklanır. Güncel görünüm saklanmaz; girdileri (RSVP, ünite tahsisi, manuel kalemler, aktivite katılımcı sayıları, fiyat gözlemleri) kalıcıdır ve `GET /v1/trips/{tripId}/cost-estimate?basis=live` bunlardan hesaplanır.

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `trip_id` | `uuid` | ✗ | — | FK `trip` `CASCADE` | — |
| `basis` | `text` | ✗ | `'decision'` | `CHECK (basis = 'decision')` | PRD alanı; saklanan tek değer |
| `decision_id` | `uuid` | ✗ | — | Bileşik FK `(trip_id, decision_id)` → `trip_decision(trip_id, id)`; `UNIQUE (decision_id)` | Her karar sürümünün tek maliyet anlık görüntüsü |
| `headcount_going`, `headcount_maybe` | `smallint` | ✗ | — | `>= 0` | GRP-09 AC1 |
| `nights` | `smallint` | ✗ | — | `CHECK BETWEEN 0 AND 3` | — |
| `allocation_mode` | `text` | ✗ | — | `CHECK IN ('cheapest','fewest_units','manual')` | GRP-09 AC2 |
| `unit_allocation` | `jsonb` | ✗ | — | — | `[{unitId, count, nightlyMinKurus, nightlyMaxKurus, observationIds}]` |
| `manual_items` | `jsonb` | ✗ | `'[]'` | — | Karar anındaki manuel kalemlerin kopyası: `[{id, label, amountKurus, scope, participantCount}]` |
| `activity_participants` | `jsonb` | ✗ | `'[]'` | — | `[{experienceId, count}]` (GRP-09 AC3) |
| `components` | `jsonb` | ✗ | — | — | Ortak pay ve kişiye özel kalem dökümü (konaklama, ortak manuel, aktivite, evcil hayvan, katılımcıya özel manuel) |
| `shared_per_person_min_kurus`, `shared_per_person_max_kurus` | `bigint` | ✗ | — | `CHECK (0 <= shared_per_person_min_kurus AND shared_per_person_min_kurus <= shared_per_person_max_kurus)` | Ortak pay = (Σ ünite_gecelik × gece + Σ ortak_manuel) / N (GRP-09 AC3) |
| `per_person_min_kurus`, `per_person_max_kurus` | `bigint` | ✗ | — | `CHECK (per_person_min_kurus <= per_person_max_kurus AND per_person_min_kurus >= shared_per_person_min_kurus)` | Ortak pay + kişiye özel kalemler dahil kişi başı aralık |
| `per_person_with_maybe_min_kurus`, `per_person_with_maybe_max_kurus` | `bigint` | ✓ | — | Aynı sıra kuralı | "Belki'ler de gelirse" |
| `total_min_kurus`, `total_max_kurus` | `bigint` | ✗ | — | `CHECK (total_min_kurus <= total_max_kurus)` | — |
| `oldest_price_observed_at` | `timestamptz` | ✓ | — | — | Tazelik etiketi |
| `computed_at` | `timestamptz` | ✗ | `now()` | — | PRD `computedAt` |

- `version` sütunu yok: satır değişmez. `BEFORE UPDATE` trigger'ı her güncellemeyi reddeder; `app_api` rolüne `UPDATE` ve `DELETE` verilmez (silme yalnız plan silinirken `CASCADE` ile).
- Aralık hesabında alt sınır aşağı, üst sınır yukarı yuvarlanır; bütün tutarlar kuruş tam sayıdır (GRP-09 AC3, AC5).

##### `trips.cost_manual_item` (PRD: `CostEstimate.manualItems[]`)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | PRD `manualItems[].id` |
| `trip_id` | `uuid` | ✗ | — | FK `trip` `CASCADE` | — |
| `label` | `text` | ✗ | — | `char_length BETWEEN 1 AND 80` | Ör. "yakıt", "market", "yeme-içme (tahmini)" (GRP-09 AC3b, AC4) |
| `amount_kurus` | `bigint` | ✗ | — | `CHECK BETWEEN 1 AND 100000000` | Kalemin toplam tutarı (Varsayım; Açık soru) |
| `scope` | `text` | ✗ | — | `CHECK IN ('shared','per_participant')` | `shared`: N kişiye bölünür; `per_participant`: yalnız katılanlara yüklenir |
| `participant_count` | `smallint` | ✓ | — | `CHECK ((scope = 'shared' AND participant_count IS NULL) OR (scope = 'per_participant' AND participant_count BETWEEN 1 AND 50))` | Katılımcı sayısı; organizatör girer |
| `created_by_member_id` | `uuid` | ✗ | — | Bileşik FK | GRP-09 AC4: organizatör ya da ortak organizatör |
| `created_at`, `updated_at`, `deleted_at`, `version` | — | — | — | — | Masraf defterine otomatik aktarılmaz (GRP-09 AC4) |

- Ekleme `Idempotency-Key` ister (PRD Ek A.8; §9).
- Karar kilitlendiğinde etkin kalemler `cost_estimate.manual_items` içine kopyalanır; sonraki düzenlemeler yalnız güncel görünümü etkiler.

##### `trips.cost_activity_participant` (PRD: `CostEstimate.activityParticipants[]`)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `trip_id` | `uuid` | ✗ | — | PK parçası; FK `trip` `CASCADE` | — |
| `experience_id` | `uuid` | ✗ | — | PK parçası; FK `catalog.experience` (izinli) | — |
| `participant_count` | `smallint` | ✗ | — | `CHECK BETWEEN 0 AND 50` | Satır yoksa varsayılan N (GRP-09 AC3) |
| `updated_by_member_id` | `uuid` | ✗ | — | Bileşik FK | — |
| `updated_at`, `version` | — | ✗ | — | — | — |

##### `trips.cost_allocation_override` (GRP-09 AC2: elle ünite kombinasyonu)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `trip_id` | `uuid` | ✗ | — | PK parçası | — |
| `plan_option_id` | `uuid` | ✗ | — | PK parçası; bileşik FK `(trip_id, plan_option_id)` → `poll_option(trip_id, id)` | Seçenek başına tek elle tahsis |
| `allocation` | `jsonb` | ✗ | — | — | `[{unitId, count}]`; ünite kimlikleri seçeneğin tesisine ait olmalı (uygulama) |
| `set_by_member_id` | `uuid` | ✗ | — | Bileşik FK | Organizatör |
| `updated_at`, `version` | — | ✗ | — | — | `PUT /v1/trips/{tripId}/cost-estimate/allocation` iyimser kilitle |

- N, elle seçilen kombinasyonun kapasitesini aşarsa güncel görünüm yeni öneri hesaplar ve uyarı döner; satır silinmez (GRP-09 AC2).

- **Uygulandı (GRP-09 ikinci parça, 14.12.2026): migration `0026_cost_estimate.sql` (`trips.cost_estimate`).** Tanımdan sapmalar:
  - Tutar sütunları null olabilir: fiyatı gizli ya da kapasitesi yetmeyen konaklamada tutar bilinmez (güncel görünümle aynı kural). Aralıklar çift olarak dolu ya da boştur ve `0 ≤ min ≤ max` (`cost_estimate_range_ck`).
  - "Belki" senaryosu üç sütunda: `with_maybe_headcount` (= gelen + Belki), `with_maybe_min_kurus`, `with_maybe_max_kurus`; Belki yoksa boş (`cost_estimate_maybe_ck`).
  - Eklenen jsonb sütunlar: `allocation_options` (iki öneri), `warnings`. `unit_allocation` görünümdeki hâliyle (`[{unitId, unitName, count, nights, range}]`), `manual_items` kalemin tam görünümüyle saklanır. `nights` ve `oldest_price_observed_at` sütunları yok (gece ve tazelik bileşenlerde).
  - `BEFORE INSERT` tetikleyicisi yalnız yeniden açılmamış karara yazdırır (`cost_estimate_decision_ck`) ve `computed_at`'i sunucu saatine çeker; `BEFORE UPDATE` her güncellemeyi reddeder (`cost_estimate_immutable_ck`).
  - RLS: okuma planın etkin katılımcılarına, ekleme organizatör ve ortak organizatöre. `app_api`'de yalnız `SELECT` ve sütun bazlı `INSERT`.

- **Uygulandı (GRP-09 birinci parça, 14.12.2026): migration `0025_cost_inputs.sql`.** Güncel görünümün girdileri kuruldu. Tanımdan sapmalar:
  - `trips.cost_manual_item` tanımdaki gibi; farklar: ad NFC biçiminde olmalı (`cost_manual_item_label_ck`), `participant_count` en çok 30 (spec sınırı; tanımda 50). `BEFORE UPDATE` tetikleyicisi `cost_manual_item_guard`: kimlik, plan, ekleyen ve `created_at` değişmez; silinen satır bir daha değişmez; `version` birer artar; `updated_at` ve `deleted_at` zamanı sunucudan. Etkin kalem sınırı 20 (`enforce_cost_manual_item_limit`, plan satırını kilitler; eşzamanlı eklemede de tutar). İndeks `(trip_id, created_at) WHERE deleted_at IS NULL`.
  - `trips.cost_activity_participant` ve `trips.cost_allocation_override` yerine tek tablo `trips.cost_allocation` (PK `trip_id`): `mode` (`cheapest`, `fewest_units`, `manual`), `plan_option_id`, `unit_allocation` (`[{unitId, count, nights}]`, 1–20), `activity_participants` (`[{experienceId, count}]`, en çok 20), `set_by_member_id`, `updated_at`, `version`. Gerekçe: spec'te iki ayar tek `PUT …/allocation` gövdesinde ve tek `allocationVersion` ile korunuyor. Seçenek başına ayrı elle tahsis tutulmaz; elle seçim yalnız kaydedildiği plan seçeneğinde uygulanır.
  - `cost_allocation_manual_ck`: `manual` ⇔ seçenek ve üniteler dolu; diğer kiplerde ikisi de boş. Seçenek bileşik FK ile aynı planın `plan` türü seçeneği olmalı; seçenek silinirse ayar da silinir (`ON DELETE CASCADE`).
  - Satır yoksa sürüm 1 sayılır; ilk kayıt sürüm 2 ile yazılır, sonra birer artar (`cost_allocation_guard`).
  - RLS: okuma planın etkin katılımcılarına; ekleme ve güncelleme yalnız organizatör ve ortak organizatöre (`actor_manager_trip_ids()`), ekleyen ya da ayarlayan aktörün kendi üyeliği olmalı. `app_api`'ye `DELETE` verilmez (kalem yumuşak silinir; ayar plan silinince gider).
  - Ünitenin tesise ait olması, stok ve gece sınırı, kapasitenin gelenlere yetmesi ve deneyimin tesise ait olması uygulamada denetlenir (katalog şemasına çapraz FK yok).

##### `trips.itinerary_item` (PRD: ItineraryItem)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `trip_id` | `uuid` | ✗ | — | FK `trip` `CASCADE` | — |
| `day` | `date` | ✗ | — | — | — |
| `start_time` | `time` | ✓ | — | — | Yerel saat (Europe/Istanbul) |
| `sort_key` | `integer` | ✗ | `0` | — | Gün içi sıra |
| `title` | `text` | ✗ | — | `char_length BETWEEN 1 AND 80` | GRP-10 AC1 |
| `note` | `text` | ✓ | — | `≤ 500`; düz metin | — |
| `place_id` | `uuid` | ✓ | — | FK `catalog.place` (izinli) | — |
| `experience_id` | `uuid` | ✓ | — | FK `catalog.experience` (izinli) | — |
| `responsible_member_id` | `uuid` | ✓ | — | Bileşik FK | — |
| `created_by_member_id` | `uuid` | ✗ | — | Bileşik FK | Başkasının öğesini silme yetkisi kontrolü (§6.2) |
| `source` | `text` | ✗ | `'manual'` | `CHECK IN ('manual','decision_import')` | GRP-10 AC2 |
| `created_at`, `updated_at`, `deleted_at`, `version` | — | — | — | — | `version` ile `409` (GRP-10 AC3) |

- İndeks: `(trip_id, day, start_time, sort_key) WHERE deleted_at IS NULL`.

- **Uygulandı (GRP-10, 14.12.2026): migration `0027_itinerary.sql`.** Tanımdan sapmalar:
  - `sort_key` yok: spec'te gün içi sıra alanı yok. Sıra gün, saat (saatsiz öğe günün başında) ve ekleme zamanıyla. İndeks `(trip_id, day, start_time) WHERE deleted_at IS NULL`.
  - `source_decision_id` eklendi: `decision_import` öğesi kararın kimliğini taşır (bileşik FK aynı planın kararına; `itinerary_item_source_ck`: `manual` ⇔ boş). Aynı karar için ikinci aktarımı uygulama bu sütunla reddeder.
  - Kısıtlar: başlık 1–80, NFC ve tek satır (`itinerary_item_title_ck`); not 1–500 ve NFC (boş not `NULL`); saat dakika çözünürlüğünde (`itinerary_item_time_ck`).
  - `BEFORE UPDATE` tetikleyicisi `itinerary_item_guard`: kimlik, plan, ekleyen, kaynak ve `created_at` değişmez; silinen satır bir daha değişmez; `version` birer artar; `updated_at` ve `deleted_at` sunucu saatinden. Etkin öğe sınırı 100 (`enforce_itinerary_item_limit`, plan satırını kilitler).
  - RLS: okuma ve düzenleme planın etkin katılımcılarına (misafir dahil); ekleyen aktörün kendi üyeliği olmalı; silme (`deleted_at` dolu satır) kendi öğesinde herkese, başkasınınkinde yalnız organizatörlere (`actor_manager_trip_ids()`). `app_api`'ye `DELETE` verilmez; `created_by_member_id`, `source`, `source_decision_id` güncellenemez.
  - `trips.poll_option.plan_timeline` (jsonb, boş olabilir) eklendi: Radar planından eklenen seçeneğin zaman çizelgesi `{baseDate, entries}` (en çok 40 öğe; `poll_option_timeline_ck`). Arama 30 günde silindiği için karardan aktarım bu kopyayı kullanır. Sütundan önce eklenmiş seçeneklerde boştur.

##### `trips.checklist_item` (PRD: ChecklistItem, S)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `trip_id` | `uuid` | ✗ | — | FK `trip` `CASCADE` | — |
| `name` | `text` | ✗ | — | `char_length BETWEEN 1 AND 80` | — |
| `quantity` | `smallint` | ✗ | `1` | `CHECK BETWEEN 1 AND 99` | — |
| `assignee_member_id` | `uuid` | ✓ | — | Bileşik FK | Üstlenen |
| `done` | `boolean` | ✗ | `false` | — | — |
| `template_code` | `text` | ✓ | — | `CHECK IN ('camping')` | Kamp şablonu |
| `created_by_member_id` | `uuid` | ✗ | — | Bileşik FK | — |
| `created_at`, `updated_at`, `deleted_at`, `version` | — | — | — | — | — |

- **Uygulandı (GRP-11, 14.12.2026): migration `0030_checklist.sql`.** Tanımdan sapmalar:
  - `claimed_by_member_id` yerine `assignee_member_id`: spec alanı `assigneeMemberId`. Bileşik FK aynı planın üyesine.
  - `quantity` boş olamaz, varsayılan 1: spec'te `ChecklistItem.quantity` zorunlu.
  - `template_code` değeri `camping` (spec enum'u); `camp_basic` kullanılmadı. Şablondan eklenen öğe bu kodu taşır; aynı plan için ikinci şablonu uygulama bu sütunla reddeder.
  - Kısıtlar: ad 1–80, NFC ve tek satır (`checklist_item_name_ck`); adet 1–99; şablon kodu bilinen değer.
  - `BEFORE UPDATE` tetikleyicisi `checklist_item_guard`: kimlik, plan, ekleyen, şablon ve `created_at` değişmez; silinen satır bir daha değişmez; `version` birer artar; `updated_at` ve `deleted_at` sunucu saatinden. Etkin öğe sınırı 100 (`enforce_checklist_item_limit`, plan satırını kilitler).
  - RLS ve yetki ortak programla aynı: okuma ve düzenleme planın etkin katılımcılarına (misafir dahil); ekleyen aktörün kendi üyeliği olmalı; silme kendi öğesinde herkese, başkasınınkinde yalnız organizatörlere. `app_api`'ye `DELETE` verilmez; `created_by_member_id` ve `template_code` güncellenemez.
  - İndeks: `(trip_id, created_at, id) WHERE deleted_at IS NULL` (liste ekleme sırasıyla).

- **Uygulandı (denetim düzeltmeleri D-02, D-03, D-04, D-07; 15.12.2026): migration `0031_audit_barriers.sql`, `grants.sql`.**
  - `trips.share_card_key`: tek satır (`id = 1`), iki bağımsız 32 baytlık anahtar. Uygulama rollerine hiçbir yetki yok. Paylaşım kartı imzası (16 bayt, base64url) yalnız sahip yetkili fonksiyonlarda hesaplanır: `share_card_mac`, `share_card_sig_ok` (iç), `trip_card_sig(uuid)` (yalnız plan üyesi), `invite_card_sig(bytea)` (yalnız davet token özetiyle). Kart fonksiyonları imza alır: `trip_share_card(uuid, text)`, `invite_share_card(uuid, text)`. Dönen alanlar: ad, bölge, tarih aralığı, tesis adı ve `decided`. 0028'in yalnız kimlik alan iki fonksiyonu kaldırıldı.
  - `trips.trip`: `trip_member_scope` (FOR ALL) yerine `trip_read` (SELECT, üye) ve `trip_manage` (UPDATE; USING üye, WITH CHECK organizatör ve ortak organizatör). USING üyede kalır, çünkü satır kilidi (`SELECT … FOR UPDATE/SHARE`) bu koşula bakar.
  - `trips.poll`: `poll_member_scope` yerine `poll_read` (üye), `poll_create` (yalnız organizatör) ve `poll_manage` (aynı kalıp). Üyenin seçenek eklemesinde sürüm artışı `trips.touch_poll(uuid)` ile yapılır (yalnız plan üyesi ve açık oylama).
  - `trips.trip_status_transition`: okuma üyede, ekleme yalnız organizatörde.
  - `trips.trip_member`: `app_api` okuması sütun düzeyinde. `guest_email_normalized` ve `guest_email_verified_at` okunmaz.
  - Fonksiyon yetkileri: migrator ilk DDL'den önce `ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC` çalıştırır. 0031 uygulama şemalarındaki her fonksiyondan PUBLIC yürütmeyi kaldırır. Katalog testi PUBLIC yürütmeyi ve sabit olmayan `search_path`'i yakalar.

---

#### 3.7 `ledger`

##### `ledger.expense` (PRD: Expense)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK; `UNIQUE (trip_id, id)` | — |
| `trip_id` | `uuid` | ✗ | — | FK `trips.trip` `RESTRICT` (izinli) | — |
| `payer_member_id` | `uuid` | ✗ | — | Bileşik FK `(trip_id, payer_member_id)` → `trips.trip_member(trip_id, id)` | Ödeyen başka plandan olamaz (AZ-02) |
| `amount_kurus` | `bigint` | ✗ | — | `CHECK BETWEEN 1 AND 100000000` | 0,01–1.000.000 TL (LED-01 AC1) |
| `currency` | `char(3)` | ✗ | `'TRY'` | `CHECK (currency = 'TRY')` | Çoklu para birimi W |
| `description` | `text` | ✗ | — | `char_length BETWEEN 1 AND 120` | — |
| `category` | `text` | ✗ | — | `CHECK IN ('accommodation','food','groceries','fuel','activity','transport','other')` | Konaklama, yemek, market, yakıt, aktivite, ulaşım, diğer |
| `spent_on` | `date` | ✗ | — | — | — |
| `split_type` | `text` | ✗ | — | `CHECK IN ('equal','shares','exact')` | LED-01 AC2 |
| `created_by_member_id` | `uuid` | ✗ | — | Bileşik FK | — |
| `updated_by_member_id` | `uuid` | ✓ | — | Bileşik FK | — |
| `deleted_at` | `timestamptz` | ✓ | — | — | Yumuşak silme; geçmişte "silindi" (LED-01 AC5) |
| `deleted_by_member_id` | `uuid` | ✓ | — | Bileşik FK; `CHECK ((deleted_at IS NULL) = (deleted_by_member_id IS NULL))` | — |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | Pay değişikliği de bu satırın `version`'ını artırır (§4.4) |

- İndeks: `(trip_id, spent_on DESC, id) WHERE deleted_at IS NULL`; `(trip_id, payer_member_id)`.

```sql
-- Örnek (açıklama amaçlı)
CREATE TABLE ledger.expense (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  trip_id               uuid        NOT NULL,
  payer_member_id       uuid        NOT NULL,
  amount_kurus          bigint      NOT NULL,
  currency              char(3)     NOT NULL DEFAULT 'TRY',
  description           text        NOT NULL,
  category              text        NOT NULL,
  spent_on              date        NOT NULL,
  split_type            text        NOT NULL,
  created_by_member_id  uuid        NOT NULL,
  updated_by_member_id  uuid,
  deleted_at            timestamptz,
  deleted_by_member_id  uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT expense_pk PRIMARY KEY (id),
  CONSTRAINT expense_trip_id_uq UNIQUE (trip_id, id),
  CONSTRAINT expense_trip_fk FOREIGN KEY (trip_id) REFERENCES trips.trip (id) ON DELETE RESTRICT,
  CONSTRAINT expense_payer_fk FOREIGN KEY (trip_id, payer_member_id)
    REFERENCES trips.trip_member (trip_id, id) ON DELETE RESTRICT,
  CONSTRAINT expense_creator_fk FOREIGN KEY (trip_id, created_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) ON DELETE RESTRICT,
  CONSTRAINT expense_amount_ck CHECK (amount_kurus BETWEEN 1 AND 100000000),
  CONSTRAINT expense_currency_ck CHECK (currency = 'TRY'),
  CONSTRAINT expense_description_ck CHECK (char_length(description) BETWEEN 1 AND 120),
  CONSTRAINT expense_category_ck CHECK (category IN
    ('accommodation','food','groceries','fuel','activity','transport','other')),
  CONSTRAINT expense_split_type_ck CHECK (split_type IN ('equal','shares','exact')),
  CONSTRAINT expense_deleted_ck CHECK ((deleted_at IS NULL) = (deleted_by_member_id IS NULL))
);
```

##### `ledger.expense_share` (PRD: `Expense.shares[]`)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `expense_id` | `uuid` | ✗ | — | PK parçası; bileşik FK `(trip_id, expense_id)` → `expense(trip_id, id)` `ON DELETE CASCADE` | — |
| `member_id` | `uuid` | ✗ | — | PK parçası; bileşik FK `(trip_id, member_id)` → `trips.trip_member(trip_id, id)` | Bölüşüme dahil üye |
| `trip_id` | `uuid` | ✗ | — | — | — |
| `weight` | `integer` | ✓ | — | `CHECK BETWEEN 1 AND 1000` | Yalnız `shares` |
| `amount_kurus` | `bigint` | ✗ | — | `CHECK (amount_kurus >= 0)` | Kesin pay; her bölüşüm türünde dolu |

- Paylar toplamı = harcama tutarı: ertelenmiş kısıt trigger'ı (§4.4).
- `split_type` ile `weight` tutarlılığı (ör. `shares` ise `weight` NOT NULL) aynı trigger'da kontrol edilir; çünkü CHECK başka tabloya bakamaz (K-05).
- Yuvarlama: eşit bölüşümde taban pay `⌊tutar / n⌋`; paylı bölüşümde taban pay `⌊tutar × weight / Σweight⌋` kuruş (LED-01 AC6). Kalan kuruşlar (`tutar − Σ taban`) bölüşümdeki üyelere `member_id` artan sırasıyla birer kuruş dağıtılır (LED-01 AC3). Kalan her zaman `< n` olduğundan bir üyeye en fazla bir kuruş eklenir. Hesap uygulamada; veritabanı toplamı ve `weight` tutarlılığını doğrular (§4.4).
- `tutar × weight` çarpımı `bigint` sınırına uzak: tutar ≤ 10⁸ kuruş, `weight` ≤ 1.000.

##### `ledger.expense_payer` (LED-06; uygulandı 25.12.2026, migration `0083_multi_payer_settlement_link.sql`)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `expense_id`, `member_id` | `uuid` | ✗ | PK; bileşik FK'ler `(trip_id, …)`, harcama silinince `CASCADE` | Harcamayı ödeyen üye |
| `trip_id` | `uuid` | ✗ | — | — |
| `amount_kurus` | `bigint` | ✗ | 1–100000000 | O üyenin ödediği |

- Ödenenler toplamı = harcama tutarı ve `expense.payer_member_id` = en çok ödeyen (eşitlikte küçük üye kimliği): ertelenmiş kısıt (`expense_payers_balanced_ck`). Borç durumu yalnız bu tablodan hesaplanır; `payer_member_id` tek ödeyen gösteren yerler için kalır.
- 0083 var olan her harcamaya tek ödeyen satırı yazar. RLS paylarla aynı: plan üyesi okur, harcamayı düzenleyebilen yazar.
- Geri alma, birden fazla ödeyen bilgisini siler: yalnız en çok ödeyen kalır ve yeniden kurulunca tutarın tamamını ödemiş sayılır.

##### `ledger.expense_revision` (LED-01 AC5; ekle-yalnız)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | — |
| `expense_id` | `uuid` | ✗ | Bileşik FK `(trip_id, expense_id)` → `expense` | — |
| `trip_id` | `uuid` | ✗ | — | — |
| `revision_no` | `integer` | ✗ | `UNIQUE (expense_id, revision_no)` | — |
| `change_type` | `text` | ✗ | `CHECK IN ('create','update','delete')` | — |
| `changed_by_member_id` | `uuid` | ✗ | Bileşik FK | Kim |
| `before`, `after` | `jsonb` | ✓ | — | Önceki ve sonraki değer (paylar dahil) |
| `created_at` | `timestamptz` | ✗ | — | Ne zaman |

- `app_api` bu tabloda yalnız `INSERT` ve `SELECT` alır.

- **Uygulandı (LED-01, 16.12.2026): migration `0032_ledger_expense.sql`.** Tanımdan sapmalar:
  - Üye FK'leri ertelenmiş (`DEFERRABLE INITIALLY DEFERRED`), diğer plan tablolarıyla aynı; `updated_by_member_id` ve `deleted_by_member_id` de bileşik FK.
  - `description`: NFC ve tek satır (`expense_description_ck`); `spent_on` 2000-01-01 ile 2100-12-31 arası (`expense_spent_on_ck`).
  - `expense_share.weight` 1–1000: girişte 1–100 (spec), misafir birleştirmesinde aynı kişinin iki payı toplanabildiği için üst sınır geniş.
  - Paylar toplamı ve `weight` tutarlılığı §4.4'teki ertelenmiş kısıtla (`expense_shares_balanced_ck`, SECURITY DEFINER; RLS'ten bağımsız sayar). Etkin harcamada en az bir pay.
  - `expense_revision`: `change_type` `merge` da alır (birleştirme taşıması; değer kaydı tutmaz). Kayıt numarası harcamanın sürümüyle aynı olmalı (`expense_revision_version_ck`) ve harcamanın her sürümünün kaydı olmadan commit olmaz (`expense_revision_required_ck`, ertelenmiş). `app_api` yalnız `INSERT` alır; `SELECT` verilmedi (kullanıcıya geçmiş ekranı yok).
  - `BEFORE` tetikleyicisi `expense_guard`: yeni harcama sürüm 1 ve silinmemiş başlar; kimlik, plan, para birimi ve `created_at` değişmez; ekleyen yalnız birleştirmede (kaynak → hedef) değişir; silinen harcama değişmez; sürüm birer; zamanlar sunucudan.
  - Plan başına en çok 500 etkin harcama (`expense_limit_ck`, plan satırı kilitlenir).
  - Misafir birleştirmesi (§10, PRD §6.5): `trip_member` birleşince `ledger.trip_member_expenses_on_merge` kaynak üyenin etkin harcamalarında ödeyeni, ekleyeni ve payı hedefe taşır; iki pay aynı bölüşümdeyse tutar ve pay toplanır; harcamanın sürümü artar ve `merge` kaydı yazılır. Silinmiş harcama ve eski kayıtlar kaynağın kimliğiyle kalır.
  - RLS: okuma planın etkin üyelerine; ekleme yalnız aktörün kendi üyeliğiyle; düzenleme ve silme ekleyene ve organizatörlere (USING üyede, satır kilidi için; WITH CHECK yazmayı daraltır). Pay ekleme ve silme yalnız aktörün düzenleyebildiği etkin harcamada; pay güncellemesi yok (silinip yeniden yazılır).
  - Olası mükerrer (LED-01 AC7) sütun değil, okuma anında hesaplanır.

##### `ledger.transfer` (PRD: Transfer)

Geçişler (PRD Ek A.2, LED-03): `marked_sent → confirmed | disputed | cancelled`; `disputed → marked_sent | cancelled`. `confirmed` ve `cancelled` son durumdur.

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `trip_id` | `uuid` | ✗ | — | FK `trips.trip` (izinli) | — |
| `from_member_id` | `uuid` | ✗ | — | Bileşik FK | Borçlu |
| `to_member_id` | `uuid` | ✗ | — | Bileşik FK; `CHECK (from_member_id <> to_member_id)` | Alacaklı |
| `amount_kurus` | `bigint` | ✗ | — | `CHECK BETWEEN 1 AND 100000000` | — |
| `currency` | `char(3)` | ✗ | `'TRY'` | `CHECK (currency = 'TRY')` | — |
| `status` | `text` | ✗ | `'marked_sent'` | `CHECK IN ('marked_sent','confirmed','disputed','cancelled')` | Geçişler trigger'la (§4.6) |
| `created_by_member_id` | `uuid` | ✗ | — | `CHECK (created_by_member_id = from_member_id)` | "Gönderdim"i borçlu işaretler (LED-03 AC1) |
| `marked_sent_at` | `timestamptz` | ✗ | `now()` | — | Son "Gönderdim" anı; itirazdan sonra yeniden işaretlemede güncellenir (LED-03 AC3) |
| `mark_count` | `smallint` | ✗ | `1` | `CHECK BETWEEN 1 AND 20` | Yeniden işaretleme sayısı; kötüye kullanım sınırı |
| `confirmed_at` | `timestamptz` | ✓ | — | `CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL))` | — |
| `confirmed_by_member_id` | `uuid` | ✓ | — | `CHECK (confirmed_by_member_id IS NULL OR confirmed_by_member_id = to_member_id)` | "Aldım"ı alacaklı onaylar |
| `disputed_at` | `timestamptz` | ✓ | — | — | Son itiraz anı ("Almadım"; alacaklı) |
| `dispute_note` | `text` | ✓ | — | `≤ 280` | — |
| `cancelled_at` | `timestamptz` | ✓ | — | `CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))` | — |
| `cancelled_by_member_id` | `uuid` | ✓ | — | Bileşik FK; `CHECK (cancelled_by_member_id IS NULL OR cancelled_by_member_id = from_member_id)` | Borçlunun geri alması (LED-03 AC3). Birleştirmede sistem iptali için NULL (`cancel_reason`) |
| `cancel_reason` | `text` | ✓ | — | `CHECK IN ('debtor_withdrew','member_merged')`; `CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL))` | — |
| `voided_at` | `timestamptz` | ✓ | — | `CHECK (voided_at IS NULL OR status = 'confirmed')` | Yalnız birleştirme: iki ucu aynı kişiye düşen **onaylı** transfer bakiyeden çıkarılır (§10.4; §19 sapma) |
| `void_reason` | `text` | ✓ | — | `CHECK IN ('member_merged')`; `CHECK ((voided_at IS NULL) = (void_reason IS NULL))` | — |
| `created_at`, `updated_at` | `timestamptz` | ✗ | `now()` | — | — |
| `version` | `integer` | ✗ | `1` | `CHECK (version >= 1)` | PRD Ek A.2 `version`; onay, itiraz, yeniden işaretleme ve geri alma `If-Match`/`version` ister |

- Durum değiştiren her istek koşullu güncellemedir: ör. onay `UPDATE … SET status = 'confirmed', … , version = version + 1 WHERE id = $1 AND version = $2 AND status = 'marked_sent' AND to_member_id = $actor`. Aynı anda gelen "Aldım" ve "geri al" isteklerinden yalnız biri etkili olur; diğeri `409` alır (BUS-02).
- Beş işlem de (`POST …/transfers`, `…/confirm`, `…/dispute`, `…/mark-sent`, `…/cancel`) `Idempotency-Key` ister (PRD Ek A.8; §9).
- Platform transferi doğrulamaz; bu tablo yalnız beyan kaydıdır (LED-03 AC2, İL-03). Para birimi alanı bir ödeme hesabı izlenimi yaratmaz; arayüz dili "borç durumu"dur.
- İndeks: `(trip_id, status)`; `(trip_id, to_member_id) WHERE status = 'marked_sent'`; `(trip_id) WHERE status IN ('marked_sent','disputed')` (arşiv uyarısı, LED-03 AC4).
- **Uygulandı (LED-03, 16.12.2026): migration `0033_ledger_transfer.sql`.** Tanımdan sapmalar:
  - `dispute_note` yerine tek `note` (≤ 200, spec `TransferActionInput.note`): son işlemin notu; NFC ve tek satır (`transfer_note_ck`).
  - Geçiş kuralı `platform.state_transition_rule` tablosu yerine `ledger.transfer_guard` tetikleyicisinde (§4.6): geçiş çifti, yapan taraf (onay ve itiraz alacaklı, yeniden işaretleme ve borçlunun geri alması borçlu; aktör bağlamından), zamanlar (`marked_sent_at`, `confirmed_at`, `disputed_at`, `cancelled_at`), `mark_count` ve sürüm adımı. Tutar, para birimi ve taraflar değişmez; taraf sütunları yalnız birleştirmede (kaynak → hedef; `ledger.merged_into`).
  - `cancelled_by_member_id` yalnız `debtor_withdrew`'de dolu; birleştirme iptalinde boş (`transfer_canceller_ck`).
  - Plan başına en çok 500 iptal edilmemiş transfer (`transfer_limit_ck`).
  - Misafir birleştirmesi (§10.4 adım 5): `ledger.trip_member_transfers_on_merge`.
  - RLS: okuma plan üyelerine; ekleme yalnız borçlunun kendi adına; güncelleme yalnız iki taraftan biri. `app_api` yalnız durum, not, onaylayan, geri alan, iptal nedeni ve sürümü güncelleyebilir; `voided_at`, zamanlar ve sayaç yazılamaz; silme yok.
- Net durum (`v_member_net` tanımı) `getSettlement`'ta görünüm olmadan hesaplanır; onaylı ve geçersizleştirilmemiş transferler dahildir.

##### `ledger.payout_info` (PRD: PayoutInfo; LED-04)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `user_id` | `uuid` | ✗ | — | PK; FK `identity.app_user` `RESTRICT` (izinli) | Yalnız kayıtlı kullanıcı (misafir IBAN paylaşamaz; §6.2) |
| `iban_ciphertext` | `bytea` | ✗ | — | — | AES-256-GCM şifreli metin + etiket |
| `iban_nonce` | `bytea` | ✗ | — | `CHECK (octet_length(iban_nonce) = 12)` | Her şifrelemede yeni |
| `wrapped_dek` | `bytea` | ✗ | — | — | KMS anahtarıyla sarılmış veri anahtarı (§13) |
| `kek_key_id` | `text` | ✗ | — | — | KMS anahtar kimliği |
| `key_version` | `integer` | ✗ | — | `CHECK (key_version >= 1)` | PRD `keyVersion` |
| `iban_last4` | `char(4)` | ✗ | — | `CHECK (iban_last4 ~ '^[0-9]{4}$')` | Maskeli gösterim |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- Düz IBAN hiçbir tabloda, logda, olayda ya da idempotency yanıtında yer almaz (LED-04 AC5, LOG-02).
- **Uygulandı (LED-04, 16.12.2026): migration `0034_payout_info.sql`.** Tanımdan sapmalar:
  - `iban_nonce` yok: zarf biçimi iv'yi şifreli metnin başında taşır (iv 12 | etiket 16 | metin; `platform/envelope.ts`). Boylar kısıtla sabit: şifreli metin 54, sarılmış anahtar 60 bayt.
  - `kek_key_id = 'app-hkdf'`: KMS seçilene kadar KEK uygulamada `PAYOUT_KEK`ten türetilir. İlişkili veri `ledger.payout_info|<user_id>`.
  - `iban_last4` `^[0-9A-Z]{4}$`.
  - RLS: okuma kendi satırı ve aktörün planlarında etkin üye olan kullanıcıların satırı; ekleme, güncelleme ve silme yalnız sahibine. `app_api` silebilir (AC3 kesin silme).
  - `identity.session.authenticated_at` eklendi (43-api §3 yeniden doğrulama): kod ile girişte yenilenir, döndürmede taşınır; `authenticated_at <= created_at + 1 dakika`.
  - Bayrak `ledger.payout_info.enabled` (kapalı) tohumlandı.

##### `ledger.ledger_export` (LED-05; uygulandı 16.12.2026, migration `0035_ledger_export.sql`)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `trip_id` | `uuid` | ✗ | — | FK `trips.trip` `CASCADE` | — |
| `requested_by_member_id` | `uuid` | ✗ | — | Bileşik FK | İsteyen organizatör |
| `token_hash` | `bytea` | ✗ | — | `UNIQUE`; 32 bayt | SHA-256(256 bit token); ham token saklanmaz |
| `created_at`, `expires_at` | `timestamptz` | ✗ | `now()`, `now() + 15 dk` | `expires_at = created_at + 15 dk` | Sunucu saatinden |
| `consumed_at` | `timestamptz` | ✓ | — | Oluşturma ile bitiş arasında | İlk indirmede bir kez |

- RLS: `app_api` yalnız ekler (organizatör ve ortak organizatör, kendi üyeliği adına); okuyamaz. Tüketme yalnız `ledger.consume_ledger_export(bytea)` ile: süresi geçmemiş ve tüketilmemiş bağlantıyı işaretler, isteyen hâlâ organizatörse planı, üyeyi ve hesabı döner.
- Plan başına en çok 10 geçerli bağlantı (`ledger_export_limit_ck`). Satır yalnız tüketilir; başka değişiklik yok (`ledger_export_immutable_ck`).
- Dosya saklanmaz (nesne deposu yok); indirme anında üretilir. 40 §12.2 `csv-export` kuyruğundan sapma.

##### `ledger.settlement_link` (LED-07; uygulandı 25.12.2026, migration `0083_multi_payer_settlement_link.sql`)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | — |
| `trip_id`, `member_id` | `uuid` | ✗ | Bileşik FK; plan silinince `CASCADE` | Bağlantının açtığı tek kapsam |
| `created_by_member_id` | `uuid` | ✗ | Bileşik FK | Açan üye; ayrılınca bağlantı durur |
| `token_hash` | `bytea` | ✗ | `UNIQUE`; 32 bayt | SHA-256(256 bit token); api okuyamaz |
| `created_at`, `expires_at` | `timestamptz` | ✗ | `expires_at = created_at + 14 gün` | Sunucu saatinden |
| `last_used_at` | `timestamptz` | ✓ | — | Son kullanım |
| `revoked_at`, `revoked_by_member_id` | — | ✓ | İkisi birlikte | Kapatma bir kez |

- Kimliksiz uç yalnız `ledger.use_settlement_link(bytea)` ile girer: süresi geçmemiş, kapatılmamış, üyesi ve açanı planda olan, hesabı etkin bağlantı için planı ve üyeyi döner.
- RLS: organizatör bütün bağlantıları, üye kendi açtığını ve kendisi için açılanı görür ve kapatır. Üye başına en çok 5 açık bağlantı (`settlement_link_limit_ck`).
- Saklama: süresi biten satır 30 gün sonra silinir (`settlement_link` adımı; Varsayım).

##### Defter görünümü

```sql
-- Örnek (açıklama amaçlı): üye başına net durum
CREATE VIEW ledger.v_member_net AS
SELECT m.trip_id,
       m.id AS member_id,
       coalesce(p.paid, 0)                         AS paid_kurus,
       coalesce(s.owed, 0)                         AS owed_kurus,
       coalesce(ts.sent, 0)                        AS sent_confirmed_kurus,
       coalesce(tr.received, 0)                    AS received_confirmed_kurus,
       coalesce(p.paid, 0) - coalesce(s.owed, 0)
         + coalesce(ts.sent, 0) - coalesce(tr.received, 0) AS net_kurus
FROM trips.trip_member m
LEFT JOIN (SELECT trip_id, payer_member_id AS member_id, sum(amount_kurus) AS paid
           FROM ledger.expense WHERE deleted_at IS NULL GROUP BY 1, 2) p
       ON p.trip_id = m.trip_id AND p.member_id = m.id
LEFT JOIN (SELECT sh.trip_id, sh.member_id, sum(sh.amount_kurus) AS owed
           FROM ledger.expense_share sh JOIN ledger.expense e ON e.id = sh.expense_id
           WHERE e.deleted_at IS NULL GROUP BY 1, 2) s
       ON s.trip_id = m.trip_id AND s.member_id = m.id
LEFT JOIN (SELECT trip_id, from_member_id AS member_id, sum(amount_kurus) AS sent
           FROM ledger.transfer WHERE status = 'confirmed' AND voided_at IS NULL GROUP BY 1, 2) ts
       ON ts.trip_id = m.trip_id AND ts.member_id = m.id
LEFT JOIN (SELECT trip_id, to_member_id AS member_id, sum(amount_kurus) AS received
           FROM ledger.transfer WHERE status = 'confirmed' AND voided_at IS NULL GROUP BY 1, 2) tr
       ON tr.trip_id = m.trip_id AND tr.member_id = m.id;
```

- `net > 0`: alacaklı; `net < 0`: borçlu. Hesaplaşma önerisi (LED-02 AC2) bu görünümden uygulamada hesaplanır ve saklanmaz.
- **Uygulandı (LED-02, 16.12.2026), görünüm olmadan:** `getSettlement` aynı hesabı tek sorguda yapar (silinmemiş harcamalar ve payları; etkin üyeler ve ödediği ya da payı olan ayrılmış üyeler). Transfer tablosu LED-03'te gelecek; o zamana kadar gönderilen ve alınan terimleri sıfır. Ayrı görünüm, transferle birlikte ve `app_api`'nin RLS'i altında tanımlanacak.

---
#### 3.8 `outbound`

##### `outbound.allowed_domain` (EXT-01 izinli hedef listesi)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `domain` | `text` | ✗ | PK; `CHECK (domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$')` | Küçük harf, şemasız |
| `purpose` | `text` | ✗ | `CHECK IN ('direct','affiliate','both','channel')` | `channel`: yalnız tesisin iletişim kanalının bağlantısını açar (0084) |
| `channel` | `boolean` | ✗ | `CHECK (purpose <> 'channel' OR channel)` | Kanaldan geldi; ayrıca onaylanan kullanımla birlikte durabilir (0084) |
| `added_by_admin_id` | `uuid` | ✗ | FK | — |
| `approved_by_admin_id` | `uuid` | ✓ | FK; `CHECK (approved_by_admin_id IS NULL OR approved_by_admin_id <> added_by_admin_id)` | Öneri: dört göz |
| `created_at`, `revoked_at` | `timestamptz` | ✗/✓ | — | — |

##### `outbound.affiliate_partner` (PRD: AffiliatePartner)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | — |
| `code` | `text` | ✗ | `UNIQUE`; `~ '^[a-z0-9_]{2,30}$'` | Ör. `viator` |
| `name` | `text` | ✗ | `≤ 60` | — |
| `disclosure_text` | `text` | ✗ | `≤ 200` | "Partner: Viator · Bu bağlantıdan komisyon alabiliriz" (OUT-01 AC1, İL-07) |
| `status` | `text` | ✗ | `CHECK IN ('active','paused','retired')` | — |
| `terms_reviewed_at` | `timestamptz` | ✓ | — | Partner şartlarının son okunduğu tarih |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — |

- Partner API anahtarları ve kimlik bilgileri bu tabloda **yok**; sır yöneticisinde (KEY-02).

##### `outbound.outbound_link` (PRD: OutboundLink)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | `/r/{token}` imzalı token'ı bu kimliğe bağlanır (OUT-02 AC1) |
| `place_id` | `uuid` | ✓ | — | FK `catalog.place` (izinli) | — |
| `experience_id` | `uuid` | ✓ | — | FK `catalog.experience` (izinli); `CHECK (num_nonnulls(place_id, experience_id) = 1)` | — |
| `contact_channel_id` | `uuid` | ✓ | — | FK `catalog.contact_channel` (izinli) | `direct` bağlantının kaynağı |
| `kind` | `text` | ✗ | — | `CHECK IN ('direct','affiliate')` | Affiliate ile platform içi rezervasyon ayrı modeller; burada rezervasyon yok |
| `partner_id` | `uuid` | ✓ | — | FK `affiliate_partner`; `CHECK ((kind = 'affiliate') = (partner_id IS NOT NULL))` | — |
| `url` | `text` | ✗ | — | `CHECK (url ~ '^https://' AND char_length(url) <= 2048)` | — |
| `url_host` | `text` | ✗ | GENERATED `lower(substring(url from '^https://([^/:?#]+)'))` STORED | — | — |
| `allowed_domain` | `text` | ✗ | — | FK `allowed_domain`; `CHECK (url_host = allowed_domain OR url_host LIKE '%.' \|\| allowed_domain)` | Liste dışı hedef kaydedilemez (ADM-05 AC2) |
| `template_kind` | `text` | ✗ | `'static'` | `CHECK IN ('static','whatsapp_prefill')` | WhatsApp hazır mesajı: yalnız tarih, kişi, evcil hayvan parametresi (PLC-03 AC2) |
| `disclosure` | `text` | ✓ | — | `CHECK (kind <> 'affiliate' OR disclosure IS NOT NULL)` | — |
| `status` | `text` | ✗ | `'active'` | `CHECK IN ('active','disabled')` | — |
| `created_by_admin_id` | `uuid` | ✗ | — | FK | — |
| `created_at`, `updated_at`, `version` | — | ✗ | — | — | — |

- İndeks: `(place_id) WHERE status = 'active'`; `(experience_id) WHERE status = 'active'`.

##### `outbound.outbound_click` (PRD: OutboundClick; aylık bölümlü)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `clicked_at` | `timestamptz` | ✗ | PK parçası; bölüm anahtarı | — |
| `id` | `uuid` | ✗ | PK parçası | — |
| `link_id` | `uuid` | ✗ | FK `outbound_link` | — |
| `surface` | `text` | ✗ | `CHECK IN ('plan_card','plan_detail','place_page','trip_decision','share_page')` | OUT-02 AC2 |
| `session_kind` | `text` | ✗ | `CHECK IN ('anonymous','user','guest')` | — |
| `user_id` | `uuid` | ✓ | FK yok | Yalnız analitik rızası varsa; 90 gün sonra NULL |
| `trip_id` | `uuid` | ✓ | FK yok | Yalnız rızayla; "karar başına dış tıklama" metriği; 90 gün sonra NULL |

- IP, User-Agent ve yönlendiren URL saklanmaz. 13 ay sonra bölüm düşürülür (NFR-10).

- **Uygulama notu (12.12.2026, PLC-03, `0007_outbound_core.sql`):** Dört tablo ve `outbound.v_published_link` yayın görünümü kuruldu. Tanımdan sapmalar ve eklemeler:
  - `outbound_link.label` (≤ 60) eklendi: sözleşmedeki `OutboundLinkPublic.label` alanı için. Kanala bağlı bağlantıda etiket kanal türünden gelir; kanal dışı bağlantıda zorunludur.
  - URL kısıtı sıkılaştırıldı: host yalnız ASCII harf, rakam, nokta ve tire; kullanıcı bilgisi (`@`), port, ters bölü ve boşluk yok. IDN alan adı punycode girilir. İzinli alan adı biçimi de etiket kurallarına göre sıkı (`..`, baştaki tire ve sondaki nokta reddedilir).
  - `whatsapp_prefill` yalnız `direct` ve `https://wa.me/<numara>` biçimindeki adreste; kanal bağlantısı yalnız `direct` ve tesis düzeyinde.
  - `affiliate_partner.status` varsayılanı `paused`: şartlar okunup etkinleştirilmeden partner bağlantısı görünmez.
  - `outbound_click.link_id` için FK yok (§2 kural 5: ekle-yalnız kayıt tablolarından dışarıya FK yok). ERD'deki `outbound_link ||--o{ outbound_click` ilişkisi mantıksaldır; bağlantı silinse de tıklama sayısı korunur.
  - Yayın görünümü bir bağlantıyı yalnız şunlar birlikte sağlanırsa gösterir: bağlantı `active`; alan adı **onaylı** (`approved_by_admin_id` dolu), iptal edilmemiş ve bağlantı türüne izinli (`purpose`); tesis yayında (deneyimde deneyim de); affiliate'te partner `active`; kanal bağlantısında kanal etkin, aynı tesisin ve URL kanal değerinden türeyen biçimle birebir aynı (`https://wa.me/<numara>`, `https://www.instagram.com/<hesap>/`, web adresinin kendisi). Böylece tek bir admin izinli listeye kendi başına alan adı ekleyip yönlendirme açamaz (dört göz görünümde zorunlu).
  - `platform.ensure_monthly_partitions` izinli listesine `outbound.outbound_click` eklendi; `TRUNCATE` tetikleyicisi yalnız `platform` tablolarına konur (`outbound_click` 90. günde anonimleştirilir, ekle-yalnız değildir).
  - **Yönetim (ADM-05, `0075_outbound_admin.sql`, 24.12.2026):**
    - `domain_request`: alan adı isteği (`domain`, `purpose`, `partner_id`, `note`, `status` = `pending`, `approved`, `rejected`, `withdrawn`; isteyen ve karar veren). Karar veren isteyenden farklıdır (geri çekme hariç); aynı alan adı ve kullanım için tek bekleyen istek. Onayda `allowed_domain` satırı oluşur ya da yeniden açılır.
    - `partner_domain`: partnerin alan adları. Affiliate bağlantı yalnız bu listedeki ve onaylı alan adına kaydedilir; yayın görünümü aynı kuralı yeniden uygular.
    - `affiliate_partner.tracking_query`: yönlendirmede eklenen takip parametresi; sır değildir. `terms_reviewed_at` boşken partner `active` olamaz.
    - Okuma `v_admin_link`, `v_admin_partner`, `v_admin_domain`; yazma `admin_create_partner`, `admin_update_partner`, `admin_request_domain`, `admin_decide_domain`, `admin_revoke_domain`, `admin_create_link`, `admin_update_link`, `admin_delete_link`. Aktör, rol ve yeniden doğrulama oturumdan okunur; her yazma aynı transaction'da denetim kaydı bırakır (LOG-01).
    - Bağlantı silinince tıklama satırları kalır; `/r` adresi 404 döner.
    - Geri alma: `down` görünümü 0007'deki hâline döndürür; `app_api` okuma yetkisi `rollback-grants/0075.sql` ile geri verilir.
  - **Sağlayıcı katmanı (ADM-18, `0077_offer_provider.sql`, 24.12.2026):**
    - `provider`: sağlayıcı başına tek satır (ilk sağlayıcı `viator`): partner, ortam (`sandbox`, `production`), günlük çağrı sınırı (10–5000), saklama süresi (5–60 dakika), hak kaydı (kıyas ve yapay zekâ izni, not, okunduğu gün), zarf içinde API anahtarı ve worker'ın yazdığı durum. Anahtar, partner ya da okunma günü yoksa `enabled` olamaz.
    - `provider_destination`: sağlayıcının Türkiye'deki yerleri; liste bütün olarak değişir.
    - `provider_product`: tesise bağlanan ürün; ürün kodu, bağlantı, satışta mı ve süresi dolunca silinen fiyat ile puan. Adresi sağlayıcı verir, panelden değiştirilemez.
    - `provider_request`: panelin isteği ve kısa ömürlü sonucu (en çok 60 dakika). `provider_call`: her çağrının sonucu, süresi ve kalan hakkı; 30 gün; istek ve yanıt içeriği ile anahtar yazılmaz. `provider_booking`: satış bildirimi; olay, ürün, gezi günü, tesis; 25 ay; rezervasyon numarası ve kişi bilgisi yoktur (DAT-01).
    - Yayın görünümü satıştan kalkan ürünün bağlantısını gizler; ürün dönünce bağlantı da döner.
    - Yetki: `app_api` bu tabloların hiçbirini göremez (İL-11). `app_admin` yalnız `v_admin_provider*` görünümlerini, yer listesini, çağrı ve satış kayıtlarını okur; zarflı anahtarı okuyamaz. Yazma `admin_save_provider`, `admin_request_provider`, `admin_link_product` ile. `app_worker` durumu, sonucu ve fiyatı yazar; satış bildirimi ve saklama `record_provider_booking`, `sweep_provider_data` ile.
    - Geri alma: `down` tabloları siler; ürün bağlantıları elle eklenmiş affiliate bağlantısı olarak kalır. Okuma yetkileri `rollback-grants/0077.sql` ile geri verilir.
  - Sentetik fikstür kanal ve bağlantı içerir; numaralar atanamayan `+90 000` aralığında, web adresleri `.test` alan adında, Instagram hesap adları art arda nokta içerir (Instagram'da geçersiz), partner `[TEST]` önekli ve `partner.test` alan adında.

---

#### 3.9 `assistant`

`ai` servisinin veritabanı bağlantısı **yoktur** (§16.1). Bu şemadaki tablolara yalnız `api` sürecindeki `assistant` modülü (ve uzlaştırma için `worker`) yazar; `ai` servisi rezervasyon kimliğini ve azami maliyeti istekle alır, kullanımı yanıtla döner ([42-ai-architecture.md](42-ai-architecture.md) §2, §10).

##### `assistant.model_price` (fiyat tablosu)

Tutarlar **milyon token başına tam sayı mikro-USD** (1 USD = 1.000.000 mikro). Tabloya fiyat seed'lenmez; admin, sağlayıcının resmî fiyat sayfasından `source_url` ve `verified_at` ile girer ([42-ai-architecture.md](42-ai-architecture.md) §10).

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | Defterden başvurulan fiyat satırı |
| `provider` | `text` | ✗ | `~ '^[a-z0-9_-]{2,40}$'` | Sağlayıcı |
| `model_id` | `text` | ✗ | `≤ 100` | Sağlayıcının model kimliği (API'ye gönderilen ad) |
| `model_version` | `text` | ✓ | `≤ 40` | Sağlayıcının sürüm/anlık görüntü etiketi, varsa |
| `currency` | `text` | ✗ | `DEFAULT 'USD'`; `CHECK (currency = 'USD')` | Bütçe mikro-USD ile tutulur; kur dönüşümü yok |
| `input_micros_per_mtok` | `bigint` | ✗ | `>= 0` | Giriş |
| `output_micros_per_mtok` | `bigint` | ✗ | `>= 0` | Çıkış |
| `cache_read_micros_per_mtok` | `bigint` | ✓ | `>= 0` | Önbellek okuma; sağlayıcı sunmuyorsa NULL |
| `cache_write_micros_per_mtok` | `bigint` | ✓ | `>= 0` | Önbellek yazma |
| `long_context_threshold_tokens` | `integer` | ✓ | `> 0` | Varsa uzun bağlam eşiği; NULL = eşik yok |
| `long_input_micros_per_mtok`, `long_output_micros_per_mtok`, `long_cache_read_micros_per_mtok`, `long_cache_write_micros_per_mtok` | `bigint` | ✓ | `>= 0`; `CHECK (long_context_threshold_tokens IS NULL OR (long_input_micros_per_mtok IS NOT NULL AND long_output_micros_per_mtok IS NOT NULL))`; `CHECK (long_context_threshold_tokens IS NOT NULL OR num_nonnulls(long_input_micros_per_mtok, long_output_micros_per_mtok, long_cache_read_micros_per_mtok, long_cache_write_micros_per_mtok) = 0)` | Eşiğin üstündeki fiyatlar; eşik yoksa hepsi NULL |
| `region_multiplier` | `numeric(5,3)` | ✗ | `DEFAULT 1.000`; `CHECK (region_multiplier > 0)` | Bölgesel uç nokta çarpanı; değer yalnız sağlayıcı sayfasından |
| `source_url` | `text` | ✗ | `~ '^https://'` | Resmî fiyat sayfası |
| `verified_at` | `timestamptz` | ✗ | — | Fiyatın okunduğu an |
| `valid_from` | `timestamptz` | ✗ | — | Geçerlilik başlangıcı |
| `valid_to` | `timestamptz` | ✓ | `CHECK (valid_to IS NULL OR valid_to > valid_from)`; `EXCLUDE USING gist (provider WITH =, model_id WITH =, tstzrange(valid_from, valid_to) WITH &&)` | Aynı model için çakışan fiyat dönemi yok (`btree_gist`, K-22). NULL = açık uçlu |
| `created_by_admin_id`, `approved_by_admin_id` | `uuid` | ✗/✓ | FK; `CHECK (approved_by_admin_id IS NULL OR approved_by_admin_id <> created_by_admin_id)` | Fiyat girişi dört göz (Öneri) |
| `created_at` | `timestamptz` | ✗ | — | — |

- Fiyat değişikliği yeni satırla yapılır; eski satır `valid_to` ile kapanır. Satırlar silinmez (defter `model_price_id` ile bağlı).
- Çağrı anında geçerli satır yoksa çağrı başlatılmaz (PRD AI-03 AC3; `ai.price.missing`).
- Uzun bağlam fiyatı varsa, çağrının giriş token sayısı eşiği aşınca bütün kalemler uzun fiyatla hesaplanır (Varsayım; sağlayıcı kuralı satır girilirken `source_url`'den doğrulanmalı).

##### `assistant.prompt_version` (PRD: PromptVersion; [42-ai-architecture.md](42-ai-architecture.md) §15)

Prompt metni, şema, araç tanımları, yasak sözcük listesi ve maskeleme sözlükleri git'te sürümlenir; veritabanında yalnız özetler, sürüm etiketleri ve etkinlik durumu tutulur.

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | — |
| `purpose` | `text` | ✗ | `CHECK IN ('parse','narrate','summary')` | — |
| `label` | `text` | ✗ | `≤ 40`; `UNIQUE (purpose, label)` | Ör. `parse-2027-01-a` |
| `template_sha256` | `bytea` | ✗ | 32 bayt | Prompt metni özeti; `ai` açılışta kendi paketindeki metinle karşılaştırır (OPS-04) |
| `output_schema_sha256` | `bytea` | ✓ | 32 bayt | Çıktı şeması özeti (`RadarQuery` vb.) |
| `toolset_version` | `text` | ✗ | `≤ 40` | Araç seti sürümü |
| `validator_version` | `text` | ✗ | `≤ 40` | Çıktı doğrulayıcı sürümü |
| `forbidden_terms_version` | `text` | ✗ | `≤ 40` | Yasak sözcük listesi sürümü |
| `masking_version` | `text` | ✗ | `≤ 40` | Maskeleme sözlüğü sürümü |
| `model_price_id` | `uuid` | ✗ | FK `model_price` | Model ve sağlayıcı bu satırdan; fiyatsız modelle sürüm etkinleşemez |
| `max_output_tokens` | `integer` | ✗ | `CHECK BETWEEN 1 AND 4000` | AI-03 AC4 |
| `temperature` | `numeric(3,2)` | ✓ | `CHECK BETWEEN 0 AND 2` | NULL = gönderilmez; model yetenek kaydı desteklemiyorsa yok sayılır |
| `eval_report_ref` | `text` | ✓ | `≤ 300`; `CHECK (status = 'draft' OR eval_report_ref IS NOT NULL)` | Eval kapısı geçmeden etkinleşmez |
| `audience` | `text` | ✗ | `DEFAULT 'staff'`; `CHECK IN ('staff','all')` | Personel kanaryası (48 saat iç hesaplar), sonra herkes |
| `status` | `text` | ✗ | `CHECK IN ('draft','active','retired')`; `UNIQUE (purpose, audience) WHERE status = 'active'` | Geçişler: draft→active, active→retired, retired→active (tek adımda geri alma) |
| `created_by_admin_id` | `uuid` | ✗ | FK | — |
| `approved_by_admin_id` | `uuid` | ✓ | FK; `CHECK (approved_by_admin_id IS NULL OR approved_by_admin_id <> created_by_admin_id)`; `CHECK (status = 'draft' OR approved_by_admin_id IS NOT NULL)` | Oluşturan onaylayamaz (BUS-01) |
| `created_at`, `activated_at`, `retired_at` | `timestamptz` | — | — | — |

##### `assistant.ai_call_ledger` (PRD: AiCallLedger; aylık bölümlü)

Bütçe **rezervasyonla** tutulur: çağrıdan önce `reserved` satırı açılır; çağrı döner dönmez satır kapanır (AI-03). Durum adları [42-ai-architecture.md](42-ai-architecture.md) §10 ile aynıdır. "Kapanış" (settle) = `ok`, `error`, `rejected_output` ya da `timeout` ile gerçek maliyet yazmak; "serbest bırakma" (release) = istek sağlayıcıya hiç gitmediyse `error` + `cost_micros = 0` ve rezervasyonun sayaçtan düşülmesi.

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `created_at` | `timestamptz` | ✗ | `now()` | PK parçası; bölüm anahtarı | Rezervasyon anı |
| `id` | `uuid` | ✗ | v7 | PK parçası | `ai` servisine giden rezervasyon kimliği (`rsv`) |
| `actor_ref` | `uuid` | ✗ | — | FK yok | `app_user.ai_actor_ref`; misafirde oturum başına rastgele; anonimde istek başına rastgele; sistem/eval için sabit |
| `actor_kind` | `text` | ✗ | — | `CHECK IN ('user','guest','anonymous','system','eval')` | — |
| `purpose` | `text` | ✗ | — | `CHECK IN ('parse','narrate','summary')` | MVP'de gömme çağrısı yok (§7) |
| `model_price_id` | `uuid` | ✗ | — | FK `model_price` | Fiyatı bilinmeyen modelle kayıt açılamaz |
| `prompt_version_id` | `uuid` | ✓ | — | FK `prompt_version` | — |
| `status` | `text` | ✗ | `'reserved'` | `CHECK IN ('reserved','ok','error','timeout','rejected_output','budget_denied','unknown')` | 42 §10 |
| `reserved_cost_micros` | `bigint` | ✗ | — | `>= 0`; `CHECK (status <> 'budget_denied' OR reserved_cost_micros = 0)` | Çağrı öncesi ayrılan azami maliyet |
| `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens` | `integer` | ✓ | — | `>= 0` | Sağlayıcının `usage` değerleri |
| `cost_micros` | `bigint` | ✓ | — | `>= 0`; `CHECK (status = 'reserved' OR cost_micros IS NOT NULL)` | Gerçek maliyet; `timeout` ve `unknown`'da `= reserved_cost_micros` (ihtiyatlı) |
| `settled_at` | `timestamptz` | ✓ | — | `CHECK ((status = 'reserved') = (settled_at IS NULL))` | Kapanış anı |
| `latency_ms` | `integer` | ✓ | — | — | — |
| `request_id` | `text` | ✓ | — | — | — |
| `error_code` | `text` | ✓ | — | `≤ 60` | Neden kodu; metin yok |

- Para birimi her zaman mikro-USD (`model_price.currency`); ayrı sütun tutulmaz.
- Geçişler: `reserved → ok | error | timeout | rejected_output | unknown`; `budget_denied` satırı doğrudan bu durumla açılır ve son durumdur. `unknown`: `worker` 5 dakikada bir, 2 dakikadan eski `reserved` satırları kapatır (42 §10).
- Önbellek isabetinde sağlayıcı çağrılmadığı için satır yazılmaz (42 §10).
- Girdi ve çıktı metni **saklanmaz** (LOG-02, KVKK). Anlatım reddi yalnız sayaç ve neden koduyla kaydedilir.
- İndeks: `(actor_ref, created_at)`; `(status, created_at) WHERE status = 'reserved'` (yarım kalan çağrı uzlaştırma).

##### `assistant.ai_budget_counter`

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `day` | `date` | ✗ | PK parçası | Europe/Istanbul günü |
| `actor_ref` | `uuid` | ✗ | PK parçası | Sabit gözcü kimlikler: global `00000000-0000-0000-0000-000000000000`, anonim havuz `…0001`, eval `…0002` (Varsayım; [42-ai-architecture.md](42-ai-architecture.md) Ek B) |
| `calls` | `integer` | ✗ | `>= 0` | — |
| `cost_micros` | `bigint` | ✗ | `>= 0` | Gerçekleşen |
| `reserved_micros` | `bigint` | ✗ | `>= 0` | Açık rezervasyon |
| `updated_at` | `timestamptz` | ✗ | — | — |

- Bütçe kontrolü koşullu `UPDATE` ile atomik (§10). Defter (ledger) kaynak doğrudur; sayaç her gece defterden yeniden hesaplanıp karşılaştırılır.
- Aylık global kontrol için ayrı satır tutulmaz; `assistant.v_budget_month` görünümü günlük satırları toplar.

**Uygulama notu (17.12.2026, AI-03; migration 0047)**
- Kurulan tablolar: `model_price`, `ai_call_ledger` (aylık bölümlü; birincil anahtar `(created_at, id)`), `ai_budget_counter` ve `v_budget_month` görünümü. `prompt_version` ve `ai_eval_sample` bu adımda kurulmadı (AI-E).
- Plandan farklar:
  - `model_price`'a `model_version`, önbellek okuma ve yazma fiyatı (boşsa giriş fiyatı) ve bölge çarpanı (`region_multiplier`) eklendi. Uzun bağlam fiyatı yok.
  - `created_by_admin_id` ve `approved_by_admin_id` admin paneli gelene kadar boş olabilir. Doluysa ikisi farklı olmalı (dört göz). Fiyatı 25.12.2026'dan beri yönetici panelden yazar (0081); dört göz istenmez.
  - Sayaçta ayrılmış tutar ayrı sütunda (`reserved_micros`). Sınır denetimi `cost_micros + reserved_micros + yeni rezervasyon` ile yapılır.
  - Defter satırında `prompt_version_id` yok (tablo AI-E'de). Model, `model_price_id` ile belli.
  - Sayaç her gece defterden yeniden hesaplanmıyor. Defter kaynak doğru; uzlaştırma işi AI-E ya da P-08 ile gelecek (Açık soru).
- Uygulama rolleri üç tabloya da doğrudan erişemez. `app_api` yalnız iki fonksiyonu çalıştırır: `assistant.ai_reserve` (fiyat, sınır, sayaç ve defter satırı tek işlemde; satır kilidi aktör sırasıyla) ve `assistant.ai_settle` (yalnız `reserved` satırı bir kez kapatır). `app_worker` yalnız `assistant.ai_sweep_reserved` çalıştırır. Üçü de SECURITY DEFINER, sabit `search_path`, PUBLIC'e kapalı.
- Paralel rezervasyon sınırı aşamaz: veritabanı testinde on paralel istekten yalnız sınıra sığan ikisi rezerve olur, sekizi `budget_denied` (maliyetsiz) satırı yazar.

**Uygulama notu (25.12.2026, ADM-11; migration `0081_ai_management.sql`)**
- `platform.setting` içine `ai.budget` satırı: sınırlar koddan veritabanına taşındı; sürüm ve geri dönüş 0079 ile aynı.
- `model_price.reason` eklendi. Yazma yalnız `assistant.admin_add_price` ile: açık fiyatı kapatır, yenisini aynı anda açar; fiyat 0 olamaz; bölge çarpanı 0,5–5; `verified_at` en çok 31 gün eski. Ekranda görülen fiyat değiştiyse yazmaz (BUS-02).
- `ai_call_ledger.prompt_version` eklendi; `ai_settle` on bir parametreli yeni imzayla yazar, eski imza buna devreder.
- `assistant.narration_breaker` (tek satır): `epoch`, `open`, açıldığı an, o andaki sayılar, kapatan ve gerekçe. `app_api` yalnız `epoch` ve `open` sütunlarını okur ve `open_narration_breaker` ile açar; `admin_close_breaker` yalnız `app_admin`'de.
- `assistant.service_state` (tek satır): AI servisinin son durumu; `app_api` `record_service_state` ile yazar.
- `v_admin_ai_call` (defter, `actor_ref` yok) ve `v_admin_ai_spend` (gün ve ay toplamı): panel rolü defteri ve sayacı yalnız bunlardan okur (API-02).
- Test: `packages/db/test/migrations.int.test.ts` (0081).

##### `assistant.ai_eval_sample` (Öneri; [42-ai-architecture.md](42-ai-architecture.md) Ek B)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | — |
| `purpose` | `text` | ✗ | `CHECK IN ('parse','narrate','summary')` | — |
| `prompt_version_id` | `uuid` | ✗ | FK `prompt_version` | — |
| `consent_record_id` | `uuid` | ✗ | FK `identity.consent_record` (izinli) | Yalnız açık katılım (`purpose = 'ai_processing'` ya da ayrı eval rızası) |
| `masked_input` | `text` | ✗ | `≤ 2000` | Maskelenmiş girdi; ad, telefon, e-posta yok (İL-10) |
| `masked_output` | `jsonb` | ✓ | — | Maskelenmiş çıktı ya da neden kodu |
| `created_at`, `expires_at` | `timestamptz` | ✗ | `CHECK (expires_at <= created_at + interval '30 days')` | 30 gün |

- Bayrak kapalıyken tablo boş kalır. Saklama ve rıza dayanağı **[HUKUK-UZMAN]** (AI-Q10).

---

#### 3.10 `notifications`

##### `notifications.notification` (PRD: Notification)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `recipient_user_id` | `uuid` | ✓ | — | FK yok | Kayıtlı alıcı |
| `recipient_member_id` | `uuid` | ✓ | — | FK yok; `CHECK (num_nonnulls(recipient_user_id, recipient_member_id) = 1)` | Misafir (uygulama içi) |
| `type` | `text` | ✗ | — | `~ '^[a-z_.]{3,60}$'` | Ör. `trip.decided` |
| `trip_id` | `uuid` | ✓ | — | — | — |
| `payload` | `jsonb` | ✗ | — | — | Kimlikler ve kısa görünüm metni; e-posta, IBAN, koordinat yok |
| `dedupe_key` | `text` | ✓ | — | `UNIQUE` | Aynı olaydan iki bildirim çıkmaz (§12) |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `read_at` | `timestamptz` | ✓ | — | — | — |
| `expires_at` | `timestamptz` | ✗ | — | — | Varsayım: oluşturma + 90 gün |

- İndeks: `(recipient_user_id, created_at DESC) WHERE read_at IS NULL`; `(recipient_member_id, created_at DESC)`; `(expires_at)`.
- **Uygulandı (NOT-01, 16.12.2026): migration `0036_notifications.sql`.** Tanımdan sapmalar:
  - `payload` yerine sütunlar: `title` (≤ 120, plan adı), `body` (≤ 300, tek satır), `subject_id` (ilgili kayıt). Spec `Notification` alanlarıyla birebir.
  - `type` kapalı küme (spec `Notification.type`; `notification_type_ck`); `dedupe_key` boş olamaz (`<olay kimliği>:<üye>:<tür>`).
  - `created_at` ve `expires_at` (+90 gün) sunucuda; yalnız `read_at` değişir, bir kez, sunucu saatiyle (`notification_guard`).
  - RLS: `app_api` kendi bildirimini okur ve okundu işaretler (kullanıcıda `recipient_user_id`, misafirde `recipient_member_id`); `app_worker` yalnız ekler (okuyamaz).
  - Alıcı fonksiyonları (SECURITY DEFINER, yalnız `app_worker`): `trips.notice_audience(trip, 'all' | 'managers')`, `trips.notice_member`, `trips.notice_poll`, `trips.notice_decision` (teyit isteği bayrağıyla), `ledger.notice_expense(expense, kind)` (işlemi yapan hariç), `ledger.notice_transfer(transfer, kind)`. Yalnız etkin üyeler.
  - `trip_deleted` türü (0052): plana bağlı değildir (`trip_id` boş); alıcıları `trips.notice_deleted_audience` verir (yukarıda `trips.trip`). 0055'ten beri alıcılar silme anında `trips.deleted_trip_recipient`'e yazılır ve dağıtımda tüketilir (D4-05).
  - İndeksler kısmi: kullanıcı ve üye için `(…, created_at DESC, id DESC)`.
- **Zamanlanmış bildirimler (NOT-J, 16.12.2026): migration `0038_scheduled_notices.sql`.** `trips.scheduled_notice (trip_id, kind, ref)`: zamanlanmış bir bildirimin bir kez üretildiğinin kaydı; türler `poll_closing` (oylama kimliği), `weather` (karar + uyarı kümesi imzası), `dates_passed` (son tarih adayı). RLS açık, politika ve yetki yok; yalnız SECURITY DEFINER fonksiyonlar yazar. `app_worker` fonksiyonları: `trips.due_poll_reminders`, `trips.notice_poll_nonvoters`, `trips.complete_due_trips` ve `trips.archive_due_trips` (geçiş `trip_status_transition`'a `system` olarak; `FOR UPDATE SKIP LOCKED`), `trips.due_dates_passed`, `trips.weather_watch` (kararın tesis hücresi × `weather.forecast_cache`, ≤ 12 saat), `trips.record_weather_alert`.
- **E-posta (NOT-02, 16.12.2026): migration `0037_notification_email.sql`.** `notifications.notice_recipient_email(user, member)` (SECURITY DEFINER, yalnız `app_worker`): kayıtlı kullanıcıda etkin hesabın doğrulanmış adresi, misafirde ayrılmamış üyenin doğrulanmış misafir adresi, yoksa NULL. `app_worker` bildirimleri günlük özet için okur (yalnız gereken sütunlar) ve `email_outbox`'a işlem iletisi ekler (gizli yük sütunları hariç). E-posta tekil anahtarı: anlıkta `<olay>:<üye>:<tür>:email`, özette `digest:<gün>:<alıcı>`.

##### `notifications.notification_preference`

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `user_id` | `uuid` | ✗ | PK parçası | — |
| `event_type` | `text` | ✗ | PK parçası | — |
| `channel` | `text` | ✗ | PK parçası; `CHECK IN ('in_app','email','push')` | — |
| `enabled` | `boolean` | ✗ | — | Güvenlik ve giriş kodu iletileri kapatılamaz (uygulama) |
| `updated_at` | `timestamptz` | ✗ | — | — |

##### `notifications.email_outbox` (PRD: EmailOutbox)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | — |
| `category` | `text` | ✗ | — | `CHECK IN ('security','transactional','marketing')` | Pazarlama ayrı (İYS; ACC-06 AC3) |
| `to_address` | `text` | ✓ | — | — | Sonuçlanmadan (`closed_at`) 7 gün sonra NULL |
| `to_address_hmac` | `bytea` | ✗ | — | — | Bastırma listesi ve tekilleştirme |
| `template_code`, `template_version` | `text` | ✗ | — | — | — |
| `locale` | `text` | ✗ | `'tr-TR'` | — | — |
| `payload` | `jsonb` | ✗ | — | — | Gizli olmayan şablon değişkenleri |
| `secret_payload_ciphertext` | `bytea` | ✓ | — | — | Yalnız giriş kodu; zarf şifreli |
| `secret_wrapped_dek`, `secret_key_version` | `bytea`, `int` | ✓ | — | Hepsi birlikte dolu ya da boş | — |
| `not_after` | `timestamptz` | ✓ | — | — | Giriş kodunda `otp.expires_at`; geç kalan e-posta gönderilmez |
| `status` | `text` | ✗ | `'pending'` | `CHECK IN ('pending','sending','sent','failed','suppressed','expired')` | — |
| `attempts` | `smallint` | ✗ | `0` | `CHECK BETWEEN 0 AND 10` | — |
| `next_attempt_at` | `timestamptz` | ✗ | `now()` | — | — |
| `dedupe_key` | `text` | ✓ | — | `UNIQUE` | Olay kimliği + şablon |
| `provider_message_id` | `text` | ✓ | — | — | — |
| `last_error_code` | `text` | ✓ | — | — | Sağlayıcı yanıt gövdesi saklanmaz |
| `created_at`, `sent_at` | `timestamptz` | ✗/✓ | — | — | — |
| `closed_at` | `timestamptz` | ✓ | — | `email_outbox_closed_ck`: sonlanmış satırda (`sent`, `suppressed`, `expired`) dolu | 0059 (D5-04): sonuçlanma anı; saklama süreleri buradan başlar. Yalnız tetikleyici yazar (`notifications.email_outbox_closed_at`): sonlanmış duruma geçişte transaction saati; uygulama rollerinin değeri yok sayılır |
| `scope_user_id`, `scope_member_id`, `scope_trip_ids` | `uuid`, `uuid`, `uuid[]` | ✓ | — | `email_outbox_scope_ck`: `scope_trip_ids` NULL ya da 1–100 öğe ve kullanıcı ya da üye dolu | D2-02 (0049): plan bildirimlerinde teslim anı yetkisi. Gönderimden hemen önce `notifications.recipient_active_trips` ile alıcının hâlâ etkin üye olduğu planlar okunur; hiçbiri kalmadıysa satır `expired` / `scope_lost`, özette yalnız etkin planların grupları gönderilir (BUS-05, AZ-01) |

- Gönderimden sonra ya da `not_after` geçince `secret_*` alanları aynı transaction'da NULL yapılır. Giriş kodu düz metin olarak hiçbir tabloda kalmaz.
- `notifications.recipient_active_trips(user, member, trips[])` (0049; `SECURITY DEFINER`, `search_path = pg_catalog`, yalnız `app_worker` çalıştırır): verilen planlardan alıcının çıkarılmamış üyesi olduğu ve silinmemiş (`deleted_at IS NULL`, 0051) planları döner. Push gönderimi (`push-send`) ve günlük özet de teslim anında aynı işlevle süzer.
- `email_outbox_plan_scope_ck` (0051, D3-02): plan iletisi (`trip_notice`, `daily_digest`) kapsamsız (`scope_trip_ids IS NULL`) yazılamaz; yalnız sonlanmış satırlar (`sent`, `suppressed`, `expired`) istisna. 0051, 0049'dan önce kuyruğa giren kapsamsız plan iletilerini `expired` / `scope_missing` yapar ve gizli alanlarını boşaltır (geri alma bu satırları yeniden açmaz). Worker da kapsamsız plan iletisini göndermeden `scope_missing` ile kapatır.
- İndeks: `(status, next_attempt_at) WHERE status IN ('pending','failed')`; `email_outbox_closed_idx (closed_at) WHERE closed_at IS NOT NULL` (0059, saklama; 0057'nin `created_at` indeksi kalktı).

##### `notifications.email_suppression`

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `address_hmac` | `bytea` | ✗ | PK parçası | — |
| `scope` | `text` | ✗ | PK parçası; `CHECK IN ('all','marketing')` | — |
| `reason` | `text` | ✗ | `CHECK IN ('hard_bounce','complaint','unsubscribe')` | Ret üç iş günü içinde uygulanır (ACC-06 AC3) |
| `created_at` | `timestamptz` | ✗ | — | — |

##### `notifications.device_token` (PRD: DeviceToken)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | — |
| `user_id` | `uuid` | ✗ | FK yok | — |
| `platform` | `text` | ✗ | `CHECK IN ('ios','android')` | — |
| `provider` | `text` | ✗ | `CHECK IN ('expo','fcm','apns')` | — |
| `token` | `text` | ✗ | `≤ 512`, boşluksuz yazdırılabilir ASCII | Gönderim için gerekli; hash'lenemez. Yalnız `app_worker` okur; `app_api` yalnız fonksiyonla yazar (NOT-03) |
| `token_sha256` | `bytea` | ✗ | `UNIQUE`; `= sha256(token)` | Tekilleştirme |
| `app_version` | `text` | ✗ | Sürüm biçimi, ≤ 32 | — |
| `created_at`, `last_seen_at`, `revoked_at` | `timestamptz` | — | — | `revoked_at`: sağlayıcı "cihaz kayıtlı değil" dedi |

**Uygulama (NOT-03, 16.12.2026): migration `0039_device_tokens.sql`.** RLS açık. `app_api`'nin tabloya yetkisi yok; kayıt ve silme aktör bağlamıyla (`app.actor_kind = 'user'`) çalışan `notifications.register_device` ve `notifications.delete_device` fonksiyonlarıyla. Aynı token başka kullanıcıdaysa eski satır silinir; kullanıcı başına en çok 10 satır (en uzun süredir görülmeyen düşer). `app_worker` gönderim için okur (`id, user_id, platform, provider, token, revoked_at`) ve yalnız `revoked_at` yazar.

##### `notifications.push_delivery` (0087; G-07)
Bildirim ve cihaz başına tek satır: `status` (`sent`, `skipped`, `revoked`, `failed`), `attempts`, `error_code` (yalnız `failed`; `^[a-z0-9_]{1,60}$`). Metin ve cihaz anahtarı yoktur (LOG-02). Worker yalnız `notifications.record_push` ile yazar; panel yalnız `platform.admin_push_deliveries` ile, alıcı maskeli okur. Satır yazılamazsa gönderim işi düşmez. Bildirim ya da cihaz kaydı silinince satır da silinir.

##### `notifications.sms_outbox` (ADM-15; panel giriş kodu SMS'i)

Migration `0066_admin_phone_login.sql`. Yalnız güvenlik kategorisi; şablonlar `admin_login_code` ve (0067) gizli yüksüz `admin_provider_test` (panelden deneme SMS'i). Sağlayıcı (Netgsm ya da İleti Merkezi) panelden seçilir (ADM-16, `platform.login_provider`).

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | — | PK | Taşıyıcıda ileti kimliği (idempotency) |
| `category` | `text` | ✗ | `'security'` | `= 'security'` | — |
| `to_number` | `text` | ✗ | — | E.164 | Fonksiyon hesaba bağlı numaradan yazar; log'a yalnız maskeli |
| `template_code`, `template_version` | `text` | ✗ | —/`'1'` | `admin_login_code` / `1` | — |
| `payload` | `jsonb` | ✗ | `{}` | nesne, ≤ 512 bayt | `validMinutes` |
| `secret_payload_ciphertext`, `secret_wrapped_dek`, `secret_key_version` | `bytea`/`bytea`/`integer` | ✓ | — | üçü birlikte; son durumda yok | Kod (zarf şifreli; e-postayla aynı anahtar, ayrı amaç ve bağlam) |
| `not_after` | `timestamptz` | ✗ | — | `<= created_at + 10 dk` | Kod girişiminin bitişi; geç kalan SMS gönderilmez (`expired`) |
| `status` | `text` | ✗ | `'queued'` | `queued`, `sending`, `sent`, `failed`, `expired` | — |
| `attempts` | `smallint` | ✗ | `0` | 0–10 | — |
| `provider_message_id`, `last_error_code` | `text` | ✓ | — | ≤ 200 / `^[a-z0-9_]{1,64}$` | `provider_missing`: sağlayıcı yok (`SMS_TRANSPORT=none`) |
| `created_at`, `sent_at`, `finished_at` | `timestamptz` | ✗/✓/✓ | `now()` | `sent_at` yalnız `sent`; `finished_at` yalnız son durumda | — |

- Dizin: `(not_after)` (saklama). Yazma yalnız `identity.admin_enqueue_sms` ile (yukarıda); `app_worker` okur ve yalnız `status`, `attempts`, `provider_message_id`, `last_error_code`, `sent_at`, `finished_at` yazar, gizli yükü siler. `app_api` ve `app_admin` tabloyu göremez.
- Saklama: satır (numarasıyla) `not_after` + 1 gün sonra silinir (`platform.retention_step('sms_outbox', …)`).

---

#### 3.11 `media`

##### `media.media` (PRD: Media)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | Rastgele sunucu kimliği (ADM-03 AC1) |
| `kind` | `text` | ✗ | — | `CHECK IN ('place_photo','license_evidence','official_notice_evidence','rights_document')` | — |
| `state` | `text` | ✗ | `'pending'` | `CHECK IN ('pending','clean','rejected')` | PRD Ek A.3 (`scan_state`) |
| `quarantine_key` | `text` | ✗ | — | `UNIQUE` | `quarantine` bucket'ında rastgele anahtar; kullanıcı dosya adı kullanılmaz |
| `final_key` | `text` | ✓ | — | `UNIQUE`; `CHECK ((state = 'clean') = (final_key IS NOT NULL))` | `media` bucket'ında |
| `final_prefix` | `text` | ✓ | — | `CHECK IN ('public','private')`; `CHECK (kind = 'place_photo' OR final_prefix IS DISTINCT FROM 'public')` | Kanıt ve hak belgeleri hiçbir zaman `public` öneke gitmez |
| `uploaded_by_admin_id` | `uuid` | ✗ | — | FK `identity.admin_user` | — |
| `place_id` | `uuid` | ✓ | — | FK yok | Yükleme amacı bağlamı |
| `declared_mime` | `text` | ✗ | — | `CHECK IN ('image/jpeg','image/png','image/webp')` | ADM-03 AC2 |
| `sniffed_mime` | `text` | ✓ | — | Aynı liste; `CHECK (state <> 'clean' OR sniffed_mime = declared_mime)` | İçerik imzası |
| `extension` | `text` | ✗ | — | `CHECK IN ('jpg','jpeg','png','webp')` | — |
| `size_bytes` | `integer` | ✗ | — | `CHECK BETWEEN 1 AND 15728640` | ≤ 15 MB |
| `sha256` | `bytea` | ✓ | — | — | Yinelenen yükleme tespiti |
| `width`, `height` | `integer` | ✓ | — | `CHECK BETWEEN 1 AND 20000` | — |
| `exif_stripped` | `boolean` | ✗ | `false` | `CHECK (state <> 'clean' OR exif_stripped)` | Konum dahil EXIF silinir (FIL-02) |
| `reject_reason` | `text` | ✓ | — | `CHECK ((state = 'rejected') = (reject_reason IS NOT NULL))` | — |
| `scanned_at`, `processed_at` | `timestamptz` | ✓ | — | — | — |
| `rights_source` | `text` | ✓ | — | `CHECK IN ('own','owner_written_permission','licensed','business_declaration')`; sonuncusu yalnız işletmenin kendi yüklediği fotoğrafta (0096) | ADM-03 AC3 |
| `rights_document_media_id` | `uuid` | ✓ | — | FK `media` | İzin belgesi |
| `rights_note` | `text` | ✓ | — | `≤ 500` | — |
| `review_due_at` | `timestamptz` | ✓ | — | — | Fotoğraf: + 365 gün (Ek A.6) |
| `upload_expires_at`, `uploaded_at` | `timestamptz` | ✓ | — | — | Yükleme biletinin sonu ve yüklemenin tamamlanması (0072) |
| `files_removed_at` | `timestamptz` | ✓ | — | — | Süpürme dosyayı sildi; satır denetim için kalır (0072) |
| `created_at`, `updated_at`, `deleted_at`, `version` | — | — | — | — | — |

- `CHECK (kind <> 'place_photo' OR state <> 'clean' OR (rights_source IS NOT NULL AND (rights_source = 'own' OR rights_document_media_id IS NOT NULL)))`: hak kaydı olmayan fotoğraf temiz sayılamaz.
- İndeks: `(state, created_at) WHERE state = 'pending'`; `(review_due_at) WHERE kind = 'place_photo' AND deleted_at IS NULL`.
- Paylaşılan karar iki bucket diyor (`quarantine`, `media`); [40-architecture.md](40-architecture.md) kanıt görüntüleri için ayrıca `evidence` bucket'ı (SSE-KMS, dar erişim) öneriyor. Koordinatör kararı (11.12.2026): ayrı `evidence` bucket'ı kullanılır ([40-architecture.md](40-architecture.md) §7). Kanıt ve hak belgeleri hiçbir zaman `public` öneke ya da `media` bucket'ına gitmez; `final_key` `evidence` bucket'ındadır.
- **Yayın boyları (25.12.2026, W-3):** temiz tesis fotoğrafının yanında `<ad>-640.webp` ve `<ad>-1600.webp` durur; veritabanında satırı yoktur, adı asıl dosyadan türer, fotoğrafla birlikte silinir. `app_api` yalnız `catalog.v_published_media` görünümünü okur; `media.media` tablosuna yetkisi yoktur.
- **Uygulama (0072, 24.12.2026):** üç alan sunucunun kendi diskindedir (`MEDIA_STORE_DIR/quarantine`, `/media`, `/evidence`), web kökünün dışında, 0600 izinli. Depo küçük bir arayüzün arkasındadır; S3 uyumlu depo aynı arayüzle gelir. Zararlı yazılım tarayıcısı **yoktur**: koruma, içerik imzası denetimi ve görüntünün ayrı alt süreçte baştan kodlanmasıdır.
- **Yetki (AZ-05):** `app_admin` okur, yükleme satırı ekler, yalnız `uploaded_at`, `deleted_at` yazar; tarama sonucunu ve dosya anahtarını yalnız `app_worker` yazar. Satır hiçbir rolden silinemez.

---

#### 3.12 `platform`

##### `platform.idempotency_key` (PRD: IdempotencyKey; §9)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `actor_kind` | `text` | ✗ | — | PK parçası; `CHECK IN ('user','guest','admin','invite')` | `invite`: henüz üye olmayan katılımcı (§9) |
| `actor_id` | `uuid` | ✗ | — | PK parçası | Kullanıcı, misafir üye, admin ya da davet kimliği |
| `key` | `text` | ✗ | — | PK parçası; `CHECK (key ~ '^[A-Za-z0-9_-]{16,64}$')` | İstemcinin ürettiği anahtar. Biçim 43-api §6 ile aynı (11.12.2026 uygulama düzeltmesi; önceki taslak 8–255 görünür ASCII diyordu) |
| `request_fingerprint` | `bytea` | ✗ | — | 32 bayt | SHA-256(yöntem ‖ rota şablonu ‖ yol parametreleri ‖ kanonik gövde) |
| `method`, `route_template` | `text` | ✗ | — | — | Ör. `POST`, `/v1/trips/{tripId}/expenses` |
| `response_status` | `smallint` | ✓ | — | — | — |
| `response_body` | `jsonb` | ✓ | — | `CHECK (num_nulls(response_body, response_body_ciphertext) >= 1)` | Hassas olmayan yanıt |
| `response_body_ciphertext` | `bytea` | ✓ | — | — | Hassas yanıt (ör. davet token'ı) zarf şifreli |
| `response_location` | `text` | ✓ | — | — | `Location` başlığı |
| `resource_type`, `resource_id` | `text`, `uuid` | ✓ | — | — | — |
| `created_at` | `timestamptz` | ✗ | `now()` | — | — |
| `expires_at` | `timestamptz` | ✗ | — | `CHECK (expires_at <= created_at + interval '25 hours')` | 24 saat (PRD Ek A.8) |

- İndeks: `(expires_at)`.

##### `platform.audit_log` (PRD: AuditLog; aylık bölümlü, ekle-yalnız; §14)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `occurred_at` | `timestamptz` | ✗ | PK parçası; bölüm anahtarı | — |
| `id` | `uuid` | ✗ | PK parçası | — |
| `actor_kind` | `text` | ✗ | `CHECK IN ('admin','user','guest','system','worker')` | — |
| `actor_id` | `uuid` | ✓ | — | — |
| `actor_roles` | `text[]` | ✓ | — | Admin rolleri, işlem anında |
| `action` | `text` | ✗ | `~ '^[a-z_]+\.[a-z_]+\.[a-z_]+$'` | Ör. `catalog.place.publish` |
| `object_type` | `text` | ✗ | — | — |
| `object_id` | `uuid` | ✓ | — | — |
| `trip_id` | `uuid` | ✓ | — | Kullanıcı işlemlerinde kapsam |
| `outcome` | `text` | ✗ | `CHECK IN ('success','denied','failed')` | — |
| `reason` | `text` | ✓ | `≤ 500` | Gerekçe (rol değişikliği, maskesiz görüntüleme, kilit açma) |
| `before`, `after` | `jsonb` | ✓ | — | Maskeli fark (§14) |
| `request_id`, `correlation_id` | `text` | ✓ | — | LOG-01 |
| `peer_ip` | `inet` | ✓ | — | Yalnız admin işlemlerinde |
| `declared_ip` | `inet` | ✓ | — | Güven zincirinden geçmiş `X-Forwarded-For` (NET-03); ayrı tutulur |
| `user_agent_family` | `text` | ✓ | `≤ 60` | — |

##### `platform.security_event` (PRD: SecurityEvent; aylık bölümlü)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `occurred_at`, `id` | — | ✗ | PK; bölüm anahtarı `occurred_at` | — |
| `event_type` | `text` | ✗ | `~ '^[a-z_]+(\.[a-z_]+)+$'` | Ör. `auth.otp.failed`, `auth.refresh.reuse_detected`, `authz.denied`, `rate_limit.exceeded`, `admin.reauth.required`, `invite.join.rejected`, `idempotency.fingerprint_mismatch` |
| `severity` | `text` | ✗ | `CHECK IN ('info','low','medium','high','critical')` | — |
| `actor_kind`, `actor_id` | — | ✓ | — | — |
| `subject_hmac` | `bytea` | ✓ | — | Ör. HMAC(e-posta); ham e-posta yok |
| `peer_ip`, `declared_ip` | `inet` | ✓ | — | Kişisel veri; saklama 2 yıl (§15) |
| `route`, `decision`, `reason_code` | `text` | ✓ | — | — |
| `request_id`, `correlation_id` | `text` | ✓ | — | — |
| `details` | `jsonb` | ✓ | — | Maskeli |

##### `platform.outbox` (§12)

| Sütun | Tip | Null | Varsayılan | Kısıt | Açıklama |
| --- | --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | v7 | PK | Olay kimliği; zaman sıralı |
| `aggregate_type` | `text` | ✗ | — | — | Ör. `trip` |
| `aggregate_id` | `uuid` | ✗ | — | — | — |
| `event_type` | `text` | ✗ | — | `~ '^[a-z_]+\.[a-z_]+$'` | Ör. `trip.decided` |
| `event_version` | `smallint` | ✗ | `1` | — | Şema sürümü |
| `payload` | `jsonb` | ✗ | — | — | Yalnız kimlikler ve durum alanları; kişisel veri yok |
| `metadata` | `jsonb` | ✗ | — | — | `requestId`, `actorKind`, iz bağlamı |
| `created_at`, `available_at` | `timestamptz` | ✗ | `now()` | — | Gecikmeli olay için `available_at` |
| `published_at` | `timestamptz` | ✓ | — | — | — |
| `publish_attempts` | `smallint` | ✗ | `0` | — | — |
| `last_error` | `text` | ✓ | — | `≤ 500` | — |

- İndeks: `(available_at, id) WHERE published_at IS NULL`.

##### `platform.processed_event`

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `consumer` | `text` | ✗ | PK parçası | Ör. `notifications.trip_decided` |
| `event_id` | `uuid` | ✗ | PK parçası | `outbox.id` |
| `processed_at` | `timestamptz` | ✗ | — | 30 gün sonra silinir |

##### `platform.state_transition_rule` (§4.6)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `entity` | `text` | ✗ | PK parçası | `trip`, `place`, `license`, `poll`, `transfer`, `member_merge_request`, `media`, `report`, `revision`, `prompt_version`, `ai_call_ledger` |
| `from_state`, `to_state` | `text` | ✗ | PK parçası | PRD Ek A.3 ve §6.3 |
| `note` | `text` | ✓ | — | — |

##### `platform.feature_flag`, `platform.setting`, `platform.config_version` (PRD: FeatureFlag, Setting)

| Tablo.Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `feature_flag.key` | `text` | ✗ | PK; `~ '^[a-z0-9_.]{3,60}$'` | ADM-09 AC1: `ai.enabled`, `ai.narration.enabled`, `ai.summary.enabled`, `radar.anonymous.enabled`, `beta.invite_required`, `trips.guest_upgrade_bypasses_invite`; 0089: `auth.password.enabled`; 0092: `web.search_index.enabled` (varsayılan kapalı) |
| `.enabled` | `boolean` | ✗ | — | — |
| `.description` | `text` | ✗ | — | — |
| `.version` | `integer` | ✗ | — | — |
| `.updated_by_admin_id`, `.updated_at`, `.reason` | — | ✗ | `reason` 10–500 | ADM-09 AC3 |
| `setting.key` | `text` | ✗ | PK | `rate_limits`, `radar.result_limits`, `client.min_versions` (0079) |
| `.value` | `jsonb` | ✗ | nesne; `≤ 4096` bayt | Alanlar ve sınırlar kodda (`platform/runtime-settings.ts`): panel yazarken, api okurken aynı kural çalışır |
| `.description`, `.version`, `.updated_by_admin_id`, `.updated_at`, `.reason` | — | ✗ (kişi: başlangıçta null) | `reason` 10–500 | — |
| `config_version.id` | `uuid` | ✗ | PK (v7) | Bayrak ve ayarın ortak geçmişi |
| `.kind`, `.key`, `.version` | — | ✗ | `kind IN ('flag','setting')`; `UNIQUE (key, version)` | Her değişiklik bir satır |
| `.value` | `jsonb` | ✗ | bayrakta mantıksal, ayarda nesne | O sürümün değeri |
| `.reason`, `.changed_by_admin_id`, `.changed_at` | — | ✗ (kişi: başlangıçta null) | `reason` 10–500 | ADM-09 AC3 |
| `.rolled_back_from` | `uuid` | ✓ | FK `config_version` | Geri dönüşse değerin alındığı satır |

- **Uygulama notu (25.12.2026, ADM-09, `0079_flags_settings_beta.sql`):**
  - Plandaki iki ayrı geçmiş tablosu yerine tek tablo (`config_version`) kuruldu: anahtar kümeleri ayrık, okuma ve geri dönüş aynı. Satır değişmez ve silinmez (tetikleyici).
  - Yazma yalnız `platform.admin_set_config` ve `admin_rollback_config` ile: rol ve yeniden doğrulama oturumdan okunur, beklenen sürüm tutmazsa yazılmaz, denetim kaydı aynı işlemde yazılır (AZ-05, BUS-02, LOG-01). Geri dönüş eski değeri yeni sürüm olarak yazar.
  - Sıralama: `radar.admin_create_ranking` taslak açar, `admin_activate_ranking` beklenen etkin sürümle etkinleştirir; emekli sürüm yeniden etkinleşebilir. Etkinleştiren kişi ve gerekçe ayrı tutulur; oluşturan ile aynı kişi olabilir (dört göz istenmez).
  - `radar_search.result_cap`: aramanın yapıldığı andaki ziyaretçi sınırı; ayar sonradan değişse de eski arama aynı sayıda sonuç gösterir.
  - Davet kodu: panel ve worker api'nin gizli anahtarını bilmez; kodlarının özeti e-posta adres özeti anahtarından ayrı amaç etiketiyle (`beta:v2`) kurulur. Api iki özeti de arar; sunucu komutuyla üretilen eski kodlar geçerli kalır (KEY-01).
  - Bekleme listesi: panel tabloyu okuyamaz, `identity.admin_waitlist` maskeli adres döner. Daveti panel başlatır; kodu ve e-postayı `waitlist-invite` işi `claim_waitlist_invite` ile yazar, yani ne adres ne kod panel sürecine uğrar (LOG-02).
  - Listeden çıkarma kişinin pazarlama iznini değiştirmez; çıkarılan adrese ileti zaten gitmez (0056). Çıkarılan adres listeye yeniden yazılırsa çıkarılmış kalır, bir yönetici geri alabilir (Varsayım).
  - Test: `packages/db/test/migrations.int.test.ts` (0079).

##### `platform.retention_run` (imha kaydı)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK | — |
| `job` | `text` | ✗ | — | Ör. `retention.radar_search` |
| `started_at`, `finished_at` | `timestamptz` | ✗/✓ | — | — |
| `status` | `text` | ✗ | `CHECK IN ('running','ok','failed')` | — |
| `rows_affected` | `bigint` | ✓ | — | — |
| `details` | `jsonb` | ✓ | — | Kişisel veri yok |

- En az 3 yıl saklanır (K-19, md. 7(3)).

##### `platform.analytics_counter` (rızasız toplam sayaç)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `day` | `date` | ✗ | PK parçası | Europe/Istanbul günü |
| `event_name` | `text` | ✗ | PK parçası; `~ '^[a-z_]{3,60}$'` | PRD olay sözlüğündeki ad (ör. `cost_estimate_viewed`) |
| `dimension` | `text` | ✗ | PK parçası; varsayılan `''`; `≤ 40` | Tek düşük kardinaliteli boyut (ör. `basis=live`); kimlik yok |
| `count` | `bigint` | ✗ | `>= 0` | `INSERT … ON CONFLICT DO UPDATE SET count = count + 1` |

- Kullanıcıya, plana ya da cihaza bağlanmaz (PRD §13: "Rıza yoksa yalnız sunucu tarafında, kullanıcıya bağlanmayan toplam sayaçlar").
- **Uygulama notu (17.12.2026, PLT-01, `0045_analytics.sql`):** Sayaç rızadan bağımsız her başarılı olayda artar (rızalı olaylar da sayılır; olay satırı rızalı alt kümedir). Olay adı kısıtı desen yerine kapalı sözlük (`platform.analytics_name_ok`, PRD §13'teki 24 ad); boyut `ad=değer` biçiminde (`^[a-z_]{1,20}=[a-z0-9_]{1,19}$`, ≤ 40). Uygulama rolleri tabloya erişemez; yazım `platform.record_analytics` fonksiyonuyla.

##### `platform.analytics_event` (rızalı olay; PLT-01)

| Sütun | Tip | Null | Kısıt | Açıklama |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | ✗ | PK; `uuidv7()` | — |
| `occurred_at` | `timestamptz` | ✗ | varsayılan `now()`; indeks | Saklama ve rapor penceresi |
| `event_name` | `text` | ✗ | sözlük kısıtı | PRD §13 adı |
| `dimension` | `text` | ✗ | boyut kısıtı; varsayılan `''` | Sayaçla aynı biçim |
| `actor_ref` | `bytea` | ✗ | 32 bayt; indeks | `HMAC-SHA256(IDENTITY_PEPPER, "analytics-actor:v1|<kullanıcı>")`; api'de üretilir |
| `trip_ref` | `bytea` | ✓ | 32 bayt | Plan bağlamı varsa `HMAC(…, "analytics-trip:v1|<plan>")` |

- Kullanıcı ve plan kimliği düz yazılmaz; ad, e-posta, serbest metin, IP ve cihaz bilgisi sütunu yoktur. Takma kimlik kişisel veridir (pepper bizde); bu yüzden yalnız rızayla yazılır ve rıza geri alınınca silinir. Satır değişmez (`platform.reject_change`).
- `platform.record_analytics(olay, boyut, kullanıcı, actor_ref, trip_ref)`: sayacı artırır; kullanıcı verilmişse `consent:<kullanıcı>` danışma kilidini alır, hesap `active` ve son `analytics_cookies` kaydı `granted` ise satırı yazar. Aktörsüz takma kimlik ya da plan referansı reddedilir.
- `platform.forget_analytics_actor(kullanıcı, actor_ref)`: aynı kilitle kişinin bütün satırlarını siler (rıza geri alma ve hesap silme talebi, aynı transaction'da). Kilit sayesinde geri almayla yarışan bir kayıt sonradan satır bırakamaz.
- `platform.purge_analytics(batch)`: 13 aydan eski satırları ve 25 aydan eski sayaçları gruplar hâlinde siler (worker).
- `platform.v_north_star_weekly`: kararı kilitli (`decided`, `completed`, `archived`) ve bugünkü üyelikte en az 3 "Geliyorum" olan planlar, `decided_at` haftasına göre (Europe/Istanbul, pazartesi). İptal ve yeniden açılan plan sayılmaz. Yalnız sahip okur (operatör raporu).

### Açık soru

- Misafirin isteğe bağlı e-postası (`trip_member.guest_email_normalized`) düz metin tutuluyor; şifreleme gerekli mi, yoksa erişim kısıtı ve plan silinince silme yeterli mi? **[HUKUK-UZMAN]** (S-05)
- `catalog.license.holder_name` gerçek kişi adı olabilir; doğrulama kanıtı için tutulması ve süresi **[HUKUK-UZMAN]**.
- Refresh token ailesinin mutlak ömrü (ör. 90 gün) PRD'de yok; [40-architecture.md](40-architecture.md) ile birlikte belirlenmeli.
- `radar.plan_share` saklama süresi PRD'de yok; PLC-06 ile spec'teki 30 gün uygulandı (90 gün varsayımı bırakıldı).

---
## 4. İş kurallarının veritabanında zorlanması (AZ-02 ikinci bariyer)

### Doğrulanmış

- AZ-02 (P0) "Veri katmanında ikinci bariyer": tenant'ı sorgu ve ilişkilerde zorla; çapraz-tenant ilişkiyi veri kısıtlarıyla önle (red-team kataloğu, erişim: 11.12.2026).
- BUS-01 (P0) durum makinesi ve görevler ayrılığı; BUS-02 (P0) kontrol ile güncellemeyi aynı transaction'da yürüt, iyimser sürüm, satır kilidi ve unique kısıt kullan (red-team kataloğu, erişim: 11.12.2026).
- Kısıt trigger'ları yalnız `AFTER ROW` olabilir; `DEFERRABLE INITIALLY DEFERRED` tanımlanınca transaction sonunda çalışır; `SET CONSTRAINTS` ile zamanlaması değiştirilebilir. `WHEN` koşulu ertelenmez, satır işleminden hemen sonra değerlendirilir (K-04).
- CHECK başka tabloya ya da satıra bakamaz (K-05). Bu yüzden tablolar arası kurallar trigger, bileşik FK ya da görünümle zorlanır.
- PRD kuralları: İL-01 (belgesiz konaklama hiçbir yüzeyde yok, veritabanında da zorlanır), ADM-02 AC3 (`approved_by <> submitted_by`), GRP-06 AC2 (oy tekilliği), LED-01 AC2 (tutar bölüşümünde toplam = tutar), LED-02 AC1 (toplam net = 0), §6.3 (geçiş kuralları), ACC-04 AC1 (misafir kaydı tek hesaba) ([30-prd.md](30-prd.md)).

### Varsayım

- Uygulama katmanı birincil savunmadır (AZ-01: izin + kapsam + nesne + durum birlikte). Veritabanı kuralları ikinci bariyerdir: uygulamadaki bir hatanın, el ile yapılan bir SQL düzeltmesinin ya da yarış koşulunun tutarsız veri üretmesini engeller.
- Trigger'lar küçük ve deterministik tutulursa pilot ölçeğinde performans etkisi ihmal edilebilir. Ölçülmedi.

### Öneri

#### 4.1 Yayımlanmış konaklamanın doğrulanmış ve süresi geçmemiş belgesi (İL-01)

**Sorun:** Kural iki tabloya (`place`, `license`) ve **zamana** bağlı. Belge 180. günde kendiliğinden geçersizleşir; hiçbir trigger "zaman geçti" olayıyla tetiklenmez.

| Seçenek | Ne yakalar | Ne kaçırır | Karar |
| --- | --- | --- | --- |
| CHECK | Hiçbir şey (başka tabloya bakamaz; K-05) | — | Hayır |
| Ertelenmiş kısıt trigger'ı (`place` ve `license` üzerinde) | Yazma anında belgesiz yayın, belge düşürülürken yayında kalma | Zamanın geçmesi | **Evet (katman 1)** |
| Yayın görünümü (`v_published_place`, `expires_at > now()`) + `app_api`'ye yalnız görünüm yetkisi | Okuma anında süresi geçmiş belge; iş gecikse bile | Yazma tutarsızlığı | **Evet (katman 2)** |
| Saatlik süpürme işi | Süresi geçen belgeyi `expired`, tesisi `suspended` yapar; olay üretir | İş çalışmazsa gecikme (katman 2 kapatır) | **Evet (katman 3)** |

**Katman 1: ertelenmiş kısıt trigger'ı**

```sql
-- Örnek (açıklama amaçlı)
CREATE FUNCTION catalog.assert_place_publishable(p_place_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_category text; v_status text;
BEGIN
  SELECT category, status INTO v_category, v_status FROM catalog.place WHERE id = p_place_id;
  IF NOT FOUND OR v_status <> 'published' OR v_category <> 'accommodation' THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM catalog.license l
      WHERE l.place_id = p_place_id
        AND l.superseded_at IS NULL
        AND l.verification_status = 'verified'
        AND l.expires_at > now()) THEN
    RAISE EXCEPTION 'place % cannot be published without a valid verified license', p_place_id
      USING ERRCODE = '23514', CONSTRAINT = 'place_publishable_license_ck';
  END IF;
END $$;

CREATE FUNCTION catalog.trg_place_publishable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'place' THEN
    PERFORM catalog.assert_place_publishable(NEW.id);
  ELSE  -- license
    PERFORM catalog.assert_place_publishable(coalesce(NEW.place_id, OLD.place_id));
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER place_publishable
  AFTER INSERT OR UPDATE OF status, category ON catalog.place
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION catalog.trg_place_publishable();

CREATE CONSTRAINT TRIGGER license_keeps_place_publishable
  AFTER INSERT OR UPDATE OR DELETE ON catalog.license
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION catalog.trg_place_publishable();
```

- Ertelenmiş olması, aynı transaction'da önce belgeyi doğrulayıp sonra tesisi yayınlamaya (ya da ters sırayla belgeyi yenilemeye) izin verir.
- Süpürme işi belgeyi `expired` yaparken tesisi aynı transaction'da `suspended` yapmak **zorunda** kalır; aksi halde commit düşer. Bu, "belge düştü ama tesis yayında kaldı" durumunu yapısal olarak imkânsız kılar.
- Hata kodu `23514` (check_violation) API'de `422`'ye eşlenir.

**Katman 2: yayın görünümü**

```sql
-- Örnek (açıklama amaçlı)
CREATE VIEW catalog.v_published_place WITH (security_barrier = true) AS
SELECT p.id, p.region_id, p.district_id, p.category, p.subtype, p.name, p.slug, p.description,
       p.location, p.pet_allowed, p.pet_max_count, p.pet_max_weight_kg, p.pet_fee_kurus,
       p.pet_fee_basis, p.pet_policy_observed_at, p.capacity_total, p.water_body,
       p.distance_to_water_m, p.published_at, p.version,
       l.license_type, l.license_number, l.verified_at AS license_verified_at
FROM catalog.place p
LEFT JOIN catalog.license l
       ON l.place_id = p.id AND l.superseded_at IS NULL
WHERE p.status = 'published'
  AND (p.category <> 'accommodation'
       OR (l.verification_status = 'verified' AND l.expires_at > now()));
```

- `app_api` rolü `catalog.place` ve `catalog.license` tablolarını **göremez**; yalnız bu görünümü ve kardeş görünümleri okur (§16). Radar aday sorgusu, tesis sayfası, harita, paylaşım kartı ve plan seçeneği ekleme bu görünümden geçer. Böylece PRD §4.2 adım 1'deki "iki kez uygulanır" şartı (sorgu katmanı + veritabanı görünümü) sağlanır.
- `holder_name`, `evidence_media_id`, admin kimlikleri görünümde yok (API-02).

**Katman 3: süpürme işi** (`worker`, saatlik; §15)

1. `SELECT … FROM catalog.license WHERE verification_status = 'verified' AND superseded_at IS NULL AND expires_at <= now() FOR UPDATE SKIP LOCKED LIMIT 100`.
2. Her satır için aynı transaction'da: tesis `published` ise `status = 'suspended'`, `suspension_reason = 'license_expired'`; belge `verification_status = 'expired'`; `platform.outbox`'a `license.expired` ve `place.unpublished`; `platform.audit_log`'a `actor_kind = 'worker'`.
3. 150. gün için ayrı adım: `next_due_at <= now()` ve açık görev yoksa `catalog.freshness_task` (`field = 'license'`) açılır; `license.expiring` olayı.

- **Uygulama notu (11.12.2026, `0006_catalog_core.sql`):**
  - Katman 1: tetikleyici fonksiyonu kontrolü kendi içinde yapar (ayrı `assert_place_publishable` fonksiyonu yok). Sebep: tetikleyiciden çağrılan fonksiyon çağıran rolün `EXECUTE` yetkisini ister; worker'a ek fonksiyon yetkisi açmamak için mantık tek yerde tutuldu. Ret kodu `23514`, kısıt adı `place_publishable_license_ck`.
  - Durum geçişleri `platform.state_transition_rule` tablosundan okunur (`platform.enforce_transition()` tetikleyicisi). Tetikleyici INSERT'te ilk durumu da zorlar: tesis `draft`, belge `unverified`, medya `pending` başlar.
  - Katman 2: `v_current_price` 90 gün ve üstü gözlemde `amount_kurus` değerini `NULL` döndürür. Eski tutar api rolüne hiç ulaşmaz; eşleme katmanı da aynı kuralı ayrıca uygular.
  - Katman 3: `license-expiry` işi saatin 5. dakikasında çalışır (`Europe/Istanbul`). Belge sürümü başına tek görev açılır: kapatılmış görev saatlik yeniden açılmaz. Askıdaki tesisin belgesi süresi geçerse yalnız belge `expired` olur; tesis olayı yazılmaz. Uygulama: `apps/api/src/modules/catalog/license-expiry.handler.ts`.
  - Testler: belgesiz yayının commit anında reddi, aynı transaction'da doğrulanan belgeyle yayın, yayındaki belgenin geçersiz kılınamaması, dört göz, ilk durum, geçiş tablosu, 180 gün hesabı, süresi geçen belgenin iş çalışmadan görünümden düşmesi (`packages/db/test/migrations.int.test.ts`); süpürmenin durum, olay, denetim, görev ve tekrar çalıştırma sonuçları (`apps/api/test/license-expiry.int.test.ts`).
  - Bütünlük sorgusu ve alarm (aşağıdaki metrik) henüz yok; gözlemlenebilirlik dilimiyle gelir.

**Sürekli koruma metriği:** "Belge no'su doğrulanmamış yayınlanmış konaklama sayısı: 0" (PRD §13). Saatlik bütünlük sorgusu, görünüm dışında kalan ama `status = 'published'` olan konaklama sayısını ölçer; 0 değilse alarm (LOG-01).

#### 4.2 `approved_by <> submitted_by` (dört göz)

| Yer | Kısıt | Not |
| --- | --- | --- |
| `catalog.revision` | Onay ve rette karar veren, gönderenden ve taslağı düzenleyenlerin hepsinden farklı (`revision_four_eyes_ck`; ayrıca `catalog.admin_decide_revision` içinde) | ADM-02 AC3 |
| `catalog.license` | `CHECK (verified_by_admin_id IS NULL OR verified_by_admin_id <> submitted_by_admin_id)` | Belgeyi giren doğrulayamaz |
| `identity.admin_role_change_request` | Onaylayan ≠ isteyen ve ≠ hedef; kendine rol verme yok | AZ-05 |
| `radar.ranking_version`, `outbound.allowed_domain` | Onaylayan ≠ oluşturan (öneri) | Sıralama ve yönlendirme hedefi kritik |

- CHECK yalnız kimlik eşitsizliğini garanti eder. "Onaylayan `ops_verifier` rolüne sahip mi?" sorusunu katalogda veritabanı fonksiyonu da sorar: panel rolü (`app_admin`) yayın tablosuna, revizyona, belgeye ve fiyata doğrudan yazamaz; yalnız `catalog.admin_*` fonksiyonlarını çağırır ve fonksiyon kişiyi oturum kimliğinden çözer (`identity.admin_actor_with_role`; 0072, AZ-01, BUS-01). Kişi başına tek admin hesabı (`UNIQUE (idp_issuer, idp_subject)`) ve paylaşılan hesap yasağı bu CHECK'in anlamlı olmasının ön koşuludur.
- Onay, gönderilen sürümü onaylar: onay transaction'ı tesisi ve taslağı `FOR UPDATE` kilitler; taslağın sürümü ya da özeti gönderilenden farklıysa revizyonu `stale` yapar ve `409` döner (ADM-02 AC4).
- Belge doğrulama (`catalog.admin_verify_license`): doğrulayan türü ve numarayı yeniden yazar, taslaktakiyle aynı olmalı; her sorgunun kendi kanıt dosyası vardır; yayındaki belge geçersiz çıkarsa tesis aynı transaction'da yayından düşer (İL-01).

#### 4.3 Oy tekilliği (GRP-06 AC2, GRP-07 AC3)

- `PRIMARY KEY (option_id, member_id)`: bir üye bir seçeneğe tek oy.
- `UNIQUE (poll_id, member_id, plan_rank)` + `CHECK (plan_rank BETWEEN 1 AND 3)`: plan oylamasında her sıra bir kez, en fazla 3 seçenek.
- Bileşik FK'ler: seçenek aynı oylamadan, üye aynı plandan, oylama aynı plandan; oy türü oylama türüyle aynı (§3.6 `trips.vote` DDL'i).
- Oy değişikliği `INSERT … ON CONFLICT (option_id, member_id) DO UPDATE` ile yapılır; çift tıklama ya da iki sekme tek satır üretir (BUS-02).
- Kapalı oylamaya ya da `planning` dışındaki plana oy: `BEFORE INSERT OR UPDATE` trigger'ı `poll.status = 'open'` ve `trip.status = 'planning'` koşulunu `FOR SHARE` kilidiyle kontrol eder. Karar kilitleme `poll` satırlarını `FOR UPDATE` kilitlediği için yarış kapanır (§10).

#### 4.4 Harcama payları toplamı = tutar (LED-01 AC2)

```sql
-- Örnek (açıklama amaçlı)
CREATE FUNCTION ledger.assert_expense_balanced(p_expense_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_amount bigint; v_deleted timestamptz; v_split text;
        v_sum bigint; v_cnt int; v_bad_weight int;
BEGIN
  SELECT amount_kurus, deleted_at, split_type INTO v_amount, v_deleted, v_split
  FROM ledger.expense WHERE id = p_expense_id;
  IF NOT FOUND OR v_deleted IS NOT NULL THEN RETURN; END IF;

  SELECT coalesce(sum(amount_kurus), 0), count(*),
         count(*) FILTER (WHERE (v_split = 'shares') <> (weight IS NOT NULL))
    INTO v_sum, v_cnt, v_bad_weight
  FROM ledger.expense_share WHERE expense_id = p_expense_id;

  IF v_cnt = 0 OR v_sum <> v_amount OR v_bad_weight > 0 THEN
    RAISE EXCEPTION 'expense % unbalanced: shares=% amount=% count=%', p_expense_id, v_sum, v_amount, v_cnt
      USING ERRCODE = '23514', CONSTRAINT = 'expense_shares_balanced_ck';
  END IF;
END $$;

CREATE FUNCTION ledger.trg_expense_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'expense' THEN
    PERFORM ledger.assert_expense_balanced(NEW.id);
  ELSE
    PERFORM ledger.assert_expense_balanced(coalesce(NEW.expense_id, OLD.expense_id));
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER expense_balanced
  AFTER INSERT OR UPDATE OF amount_kurus, split_type, deleted_at ON ledger.expense
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger.trg_expense_balanced();

CREATE CONSTRAINT TRIGGER expense_share_balanced
  AFTER INSERT OR UPDATE OR DELETE ON ledger.expense_share
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger.trg_expense_balanced();
```

- Ertelenmiş olması, harcama satırı ve pay satırlarının aynı transaction'da sırayla yazılmasına izin verir; kontrol commit anında bir kez anlam kazanır.
- **Eşzamanlılık kuralı:** Pay değiştiren her işlem harcama satırını da günceller (`version = version + 1`). Böylece iki eşzamanlı düzenleme aynı satır kilidinde sıraya girer; biri `409` alır.
- `exact` türünde istemcinin verdiği tutarların toplamı farklıysa uygulama `422` döner (LED-01 AC2); trigger aynı durumu ikinci kez yakalar.

#### 4.5 Toplam net = 0 (LED-02 AC1)

- Bir planda Σ net = Σ ödenen − Σ pay + Σ gönderilen − Σ alınan. Her harcamada Σ pay = tutar (§4.4) olduğundan ilk iki terim birbirini götürür. Her onaylı transfer bir üyeye +a, diğerine −a yazdığından son iki terim de birbirini götürür. **Bu yüzden toplam net = 0, §4.4 kısıtının matematiksel sonucudur; ayrı trigger gerekmez.**
- Yine de doğrulanır (NFR-16):
  - Özellik tabanlı testler: rastgele harcama, pay ve transfer dizileri için `SELECT sum(net_kurus) FROM ledger.v_member_net WHERE trip_id = $1` = 0.
  - Gece bütünlük işi: bütün planlarda aynı sorgu; sıfır olmayan plan varsa `security_event` (`ledger.invariant.violated`, `high`) ve alarm.
- Birleştirme (§10) ve üye çıkarma `v_member_net`'i bozmaz: ayrılan üyenin satırları "Ayrılan üye" adıyla kalır (GRP-14 AC3).

#### 4.6 Durum geçiş kuralları: trigger mı, uygulama mı?

| Soru | Uygulama | Veritabanı | Karar |
| --- | --- | --- | --- |
| Geçiş çifti (`from → to`) geçerli mi? | Evet | Evet: `BEFORE UPDATE` trigger'ı + `platform.state_transition_rule` | **İkisi de** (ucuz ikinci bariyer) |
| Kim yapabilir (rol)? | Evet | Hayır (aktör bağlamı veritabanında güvenilir değil) | Uygulama |
| Koşul (ör. tarih ve plan seçilmiş, bitiş + 24 saat) | Evet | Kısmen: `CHECK (status NOT IN ('decided',…) OR current_decision_id IS NOT NULL)` | Uygulama + yapısal CHECK |
| Yan etkiler (oylamaları kapat, maliyeti sabitle, bildirim) | Evet, aynı transaction'da | Outbox satırı aynı transaction'da | Uygulama |

```sql
-- Örnek (açıklama amaçlı)
CREATE FUNCTION platform.enforce_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_entity text := TG_ARGV[0]; v_col text := TG_ARGV[1];
        v_old text := to_jsonb(OLD) ->> v_col; v_new text := to_jsonb(NEW) ->> v_col;
BEGIN
  IF v_old IS DISTINCT FROM v_new AND NOT EXISTS (
       SELECT 1 FROM platform.state_transition_rule r
       WHERE r.entity = v_entity AND r.from_state = v_old AND r.to_state = v_new) THEN
    RAISE EXCEPTION 'illegal % transition % -> %', v_entity, v_old, v_new
      USING ERRCODE = '23514', CONSTRAINT = v_entity || '_transition_ck';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trip_status_guard BEFORE UPDATE OF status ON trips.trip
  FOR EACH ROW EXECUTE FUNCTION platform.enforce_transition('trip', 'status');
CREATE TRIGGER license_status_guard BEFORE UPDATE OF verification_status ON catalog.license
  FOR EACH ROW EXECUTE FUNCTION platform.enforce_transition('license', 'verification_status');
```

**Seed edilen geçişler (PRD Ek A.3, §6.3):**

| Varlık | Geçişler |
| --- | --- |
| `trip` | draft→planning, planning→decided, decided→planning, decided→completed, completed→archived, draft→cancelled, planning→cancelled, decided→cancelled |
| `place` | draft→in_review, in_review→draft, in_review→published, published→suspended, suspended→published, published→archived, suspended→archived |
| `license` | unverified→verified, unverified→invalid, verified→expired, verified→invalid, expired→verified, invalid→verified |
| `poll` | open→closed |
| `transfer` | marked_sent→confirmed, marked_sent→disputed, marked_sent→cancelled, disputed→marked_sent, disputed→cancelled (PRD Ek A.2; `confirmed` ve `cancelled` son durum) |
| `member_merge_request` | pending→accepted, pending→rejected, pending→cancelled, pending→expired |
| `prompt_version` | draft→active, active→retired, retired→active ([42-ai-architecture.md](42-ai-architecture.md) §15) |
| `ai_call_ledger` | reserved→ok, reserved→error, reserved→timeout, reserved→rejected_output, reserved→unknown ([42-ai-architecture.md](42-ai-architecture.md) §10) |
| `media` | pending→clean, pending→rejected |
| `report` | open→in_progress, in_progress→resolved, in_progress→rejected, open→resolved, open→rejected |
| `revision` | draft→submitted, draft→withdrawn, submitted→approved, submitted→rejected, submitted→withdrawn, submitted→stale, approved→applied |

- `transfer` geçişleri PRD Ek A.2'deki güncel listeden alındı (11.12.2026). Ek A.3 tablosu `disputed → cancelled` geçişini henüz göstermiyor; çelişkide Ek A.2 esas alındı.
- `report` için PRD `open → in_progress → resolved | rejected` diyor; kuyrukta doğrudan kapatma (ör. yinelenen bildirim) için `open → resolved | rejected` eklendi (§19 sapma).
- `trip_status_transition` tablosu her geçişi kaydeder; `decided → planning` için gerekçe uygulamada zorunlu.

#### 4.7 Misafir üyenin tek hesaba bağlanması (ACC-04 AC1) ve organizatör tekliği

- **Koşullu bağlama:** `UPDATE trips.trip_member SET user_id = $u, role = 'member', guest_email_normalized = NULL, version = version + 1 WHERE id = $m AND user_id IS NULL AND removed_at IS NULL RETURNING id`. 0 satır → zaten bağlanmış ya da çıkarılmış → `409`.
- **Değişmezlik trigger'ı:** `user_id` bir kez dolunca yalnız anonimleştirmede NULL'a dönebilir; başka bir değere geçemez.

```sql
-- Örnek (açıklama amaçlı)
CREATE FUNCTION trips.guard_member_binding() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.user_id IS NOT NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id
     AND NOT (NEW.user_id IS NULL AND NEW.anonymized_at IS NOT NULL) THEN
    RAISE EXCEPTION 'trip_member % is already bound to an account', OLD.id
      USING ERRCODE = '23514', CONSTRAINT = 'trip_member_binding_ck';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trip_member_binding_guard BEFORE UPDATE OF user_id ON trips.trip_member
  FOR EACH ROW EXECUTE FUNCTION trips.guard_member_binding();
```

- **Aynı hesap aynı planda iki kez:** `UNIQUE (trip_id, user_id) WHERE user_id IS NOT NULL AND removed_at IS NULL`. Hesap zaten üyeyse bağlama `23505` verir; uygulama birleştirme akışına (§10) yönlendirir.
- **Tek organizatör:** `EXCLUDE USING btree (trip_id WITH =) WHERE (role = 'organizer' AND removed_at IS NULL) DEFERRABLE INITIALLY DEFERRED`. Sahiplik devri iki satırı tek transaction'da günceller; ara durum commit'te kontrol edilir. "En az bir organizatör" kuralı, `trip_member` üzerinde `role` ve `removed_at` değişiminde çalışan ertelenmiş kısıt trigger'ıyla (silinmemiş plan için) korunur.
- **Misafire sahiplik devri yok** (GRP-14 AC2): `CHECK (role <> 'organizer' OR user_id IS NOT NULL OR anonymized_at IS NOT NULL)`.

#### 4.8 Diğer veritabanı kuralları (özet)

| Kural | Mekanizma |
| --- | --- |
| Davet kullanım sınırı (GRP-02 AC2) | `CHECK (use_count <= max_uses)` + koşullu `UPDATE` (§10) |
| Plan üye sınırı 30 (GRP-02 AC4) | `CHECK (active_member_count <= max_members)` + koşullu `UPDATE` |
| Ortak organizatör ≤ 3 (GRP-14 AC1) | `CHECK (co_organizer_count <= 3)` + koşullu `UPDATE` |
| Karar anı maliyeti değişmez | `trips.cost_estimate` üzerinde her `UPDATE`'i reddeden trigger + `app_api`'de `UPDATE`/`DELETE` yetkisi yok |
| Karar ve seçenek aynı plandan | Bileşik FK'ler (`trip_decision`) |
| Belge yalnız konaklamada, ünite yalnız konaklamada, deneyim yalnız aktivitede | `(place_id, place_category)` bileşik FK + sabit CHECK |
| Affiliate bağlantıda ifşa ve partner zorunlu, hedef izinli alan adında | `outbound_link` CHECK'leri + `allowed_domain` FK |
| Hak kaydı olmayan fotoğraf temiz sayılmaz | `media.media` CHECK |
| Konum hücresi gerçekten H3 r8 | Bit düzeni CHECK'i (§6) |
| Ekle-yalnız tablolar | Rol yetkisi: `UPDATE`/`DELETE` yok (§16) |

### Açık soru

- Kısıt trigger'larının toplu veri girişinde (ör. pilot başlangıcında 100+ tesis) performansı ölçülmedi; gerekirse yükleme `SET CONSTRAINTS ALL DEFERRED` ile tek transaction'da yapılır.
- "En az bir organizatör" kuralının, organizatörün hesabını sildiği ve kayıtlı üye kalmadığı durumda (PRD §6.5: plan 30 gün sonra silinir) istisnası nasıl modellenmeli? Öneri: plan `purge_after` dolu ve organizatörsüz kalabilir; trigger bu durumda kontrolü atlar.

---

## 5. Satır düzeyi güvenlik (RLS) değerlendirmesi

### Doğrulanmış

- RLS açılınca bütün normal okuma ve yazma bir politikayla izinli olmalı; politika yoksa varsayılan **reddet** uygulanır. Tablo sahibi normalde RLS'i atlar (`FORCE ROW LEVEL SECURITY` ile tabi olabilir); süper kullanıcı ve `BYPASSRLS` rolleri her zaman atlar (K-03).
- `WITH CHECK` belirtilmezse `USING` ifadesi yazma için de kullanılır; politika filtresi satırları sessizce düşürür, `WITH CHECK` ihlali hata verir (K-03).
- Benzersizlik, birincil anahtar ve yabancı anahtar kontrolleri RLS'i her zaman atlar; bu, bir "örtülü kanal" yaratabilir (K-03).
- Politikada başka tabloya bakan alt sorgular yarış koşulu ve bilgi sızıntısı riski taşır (K-03).
- `set_config(ad, değer, true)` değeri yalnız mevcut transaction boyunca uygular (K-10).
- PgBouncer transaction havuzunda `SET/RESET`, `LISTEN`, SQL düzeyinde `PREPARE` ve oturum düzeyi advisory lock desteklenmez (K-15).
- AZ-02 kartı: RLS seçilirse çalışma zamanı rolü sahip, süper kullanıcı ya da `BYPASSRLS` olmamalı; bağlam havuzda işlem bazında kurulmalı ve temizlenmeli; testte havuzda art arda A/B istekleri denenmeli (red-team kataloğu, erişim: 11.12.2026).

### Varsayım

- Kod hatası nedeniyle bir sorgudan `trip_id` filtresinin düşmesi, grup verisinde en olası sızıntı yolu. Misafir oturumu güvenilmeyen aktör olduğundan bu risk yüksek etkili.
- PgBouncer belgesi `SET LOCAL`/`set_config(..., true)`'yu ayrıca anmıyor (K-15). İşlem içi ayar işlem sonunda sıfırlandığı için transaction havuzuyla uyumlu olduğu varsayıldı; havuz regresyon testiyle doğrulanmalı.

### Öneri

#### 5.1 Artı ve eksiler

| Artı | Eksi |
| --- | --- |
| Unutulan `WHERE trip_id = …` başka planın verisini döndürmez (fail-closed) | Her istek bir transaction içinde çalışmalı (bağlam işlem ömürlü) |
| AZ-02'nin "veri katmanında ikinci bariyer" şartını doğrudan karşılar | Politikalar test edilmezse sessiz filtreleme hata ayıklamayı zorlaştırır |
| Worker ve admin için ayrı, açık politikalar zorunlu hale gelir (BUS-05) | Oluşturma ve katılım akışlarında "henüz üye değilim" durumu için dar istisna gerekir |
| Misafir oturumu teknik olarak tek plana kilitlenir | Bileşik FK ve benzersizlik kontrolleri RLS'i atlar (K-03); FK hata mesajı varlık sızdırabilir |
| — | Küçük bir performans maliyeti (politika başına bir `InitPlan`) |

#### 5.2 Karar

**RLS kullanılır**, ama dar kapsamda:

- **Kapsam:** `trips` ve `ledger` şemalarının bütün tabloları; `notifications.notification` (alıcı kapsamı); `identity.session`, `identity.saved_origin`, `ledger.payout_info` (kullanıcı kapsamı).
- **Uygulandığı rol:** Yalnız `app_api` için kısıtlayıcı politika. `app_worker` ve `app_admin` için açık, ayrı politikalar (`USING (true)`), ama bu roller zaten yalnız gerektiği tablolara erişir (§16). Hiçbir uygulama rolü sahip, süper kullanıcı ya da `BYPASSRLS` değildir. Tabloların sahibi `migrator`; uygulama `migrator` ile bağlanmaz.
- **Katalog için RLS yok:** Katalogda tenant yok; `app_api`'nin yalnız yayın görünümlerini okuması (§4.1) daha basit ve yeterli.

#### 5.3 Bağlam ve politika deseni

İstek başında, aynı transaction içinde:

```sql
-- Örnek (açıklama amaçlı): her istek BEGIN ... COMMIT içinde
BEGIN;
SELECT set_config('app.actor_kind',      'guest',                                  true),
       set_config('app.user_id',         '',                                       true),
       set_config('app.guest_member_id', '0193b7e2-…',                             true),
       set_config('app.request_id',      'req_…',                                  true);
-- … istek sorguları …
COMMIT;  -- bağlam burada kendiliğinden düşer
```

```sql
-- Örnek (açıklama amaçlı): aktörün üye olduğu planlar
CREATE FUNCTION trips.actor_trip_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, trips, pg_temp AS $$
  SELECT coalesce(array_agg(m.trip_id), '{}')
  FROM trips.trip_member m
  WHERE m.removed_at IS NULL
    AND (
      (current_setting('app.actor_kind', true) = 'user'
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
      OR
      (current_setting('app.actor_kind', true) = 'guest'
        AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;
REVOKE ALL ON FUNCTION trips.actor_trip_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION trips.actor_trip_ids() TO app_api;

ALTER TABLE trips.poll ENABLE ROW LEVEL SECURITY;
CREATE POLICY poll_member_scope ON trips.poll FOR ALL TO app_api
  USING      (trip_id = ANY ((SELECT trips.actor_trip_ids())))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())));
```

- Fonksiyon `(SELECT …)` içine sarılır; böylece satır başına değil sorgu başına bir kez değerlendirilir.
- Fonksiyonun sahibi `migrator`'dır ve `trip_member` üzerinde RLS'i (sahip olarak) atlar; `FORCE ROW LEVEL SECURITY` kullanılmaz, çünkü özyinelemeli politika yaratır. Uygulama rolleri sahip olmadığı için politikaya tabidir.
- Bağlam yoksa `current_setting(..., true)` NULL döner, fonksiyon boş dizi döner, hiçbir satır görünmez (fail-closed).

- **Uygulama notu (13.12.2026, GEO-01):** Bağlam `apps/api/src/platform/actor-context.ts` içindeki `withActor(db, principal, work)` ile kurulur: tek transaction, `set_config(..., true)` ile `app.actor_kind`, `app.user_id`, `app.guest_member_id`. İlk RLS'li tablo `identity.saved_origin`; politika `current_setting` ile doğrudan yazıldı (yardımcı fonksiyon gerekmedi). `identity.session` için RLS henüz yok: oturum çözümü istek bağlamı kurulmadan çalışır, ayrı bir dilimde ele alınmalı. Testte doğrulananlar: bağlamsız sorgu boş; başka kullanıcı adına ekleme `WITH CHECK` ile reddedilir; aynı bağlantıda art arda iki kullanıcı birbirini görmez.
- **Uygulama notu (14.12.2026, GRP-C):** `trips.actor_trip_ids()` ve `trips.actor_member_ids()` yukarıdaki örnekle kuruldu; `search_path` yalnız `pg_catalog` (tüm adlar şema önekli). Politikada dönüşüm zorunlu: `id = ANY ((SELECT trips.actor_trip_ids())::uuid[])`. Dönüşüm olmadan PostgreSQL alt sorguyu dizi değil satır kümesi sayar ve `operator does not exist: uuid = uuid[]` verir. Oluşturma için ayrı bağlam anahtarı eklendi: `app.creating_trip_id`. Plan ve organizatör satırı yalnız bu kimlikle, isteyen kullanıcı adına ve organizatör rolüyle eklenir (`trip_create`, `trip_member_create`); başka rol ya da kullanıcı reddedilir (testte doğrulandı). Plan bağlamı (`withActor`) her istekte tek işlemdir; COMMIT'te düşer.

#### 5.4 Dar istisnalar

| Akış | Sorun | Çözüm |
| --- | --- | --- |
| Grup planı oluşturma (`POST /v1/trips`) | Aktör henüz üye değil | `app.creating_trip_id` bağlamı: `trip` ve ilk `trip_member` (organizatör) `INSERT` politikası yalnız bu kimliğe izin verir; değer uygulamanın ürettiği yeni UUID'dir |
| Davete katılma (`POST /v1/invites/{token}/join`) | Aktör üye değil | Uygulama token'ı doğrular, sayaç artışını yapar, sonra `app.join_trip_id` kurar; `trip_member` `INSERT` politikası yalnız bu plana ve `role IN ('guest','member')` için izin verir |
| Davet önizleme (`GET /v1/invites/{token}`) | Üye olmayan okur | `SECURITY DEFINER` fonksiyon `trips.invite_preview(token_hash)`: yalnız başlık, tarih aralığı, bölge adı ve "dolu mu" döner (GRP-02 AC5) |
| Paylaşım kartı (`/og/invites/...`, `/og/trips/...`) | Kimliksiz önizleyici okur (imzalı adresle) | `SECURITY DEFINER` fonksiyonlar `trips.invite_share_card`, `trips.trip_share_card`: yalnız kart alanları (başlık, bölge, tarih, yayındaki tesis adı, açık oylama; plan kartında kararda katılım sayısı, 0054); imza veritabanında denetlenir (GRP-12, D-02) |
| Kullanıcının planları (`GET /v1/trips`) | Çoklu plan | Normal politika; `actor_trip_ids()` birden çok plan döner |

- Bu istisna bağlamları "uygulamaya güven" demektir. RLS'in amacı ele geçirilmiş bir uygulamaya karşı değil, uygulamadaki **hataya** karşı ikinci bariyerdir.

#### 5.5 Varlık sızdırmama ve örtülü kanal

- Başka planın kaynağına erişim RLS ile boş sonuç verir; API bunu `404`'e eşler (PRD §6.2, AZ-04).
- Bileşik FK ihlali (ör. başka planın üyesine pay yazma) `23503` döner; API bunu da `404` (ya da alan hatalı `422`) olarak döndürür, kısıt adını ve değerleri yanıtta göstermez (K-03 örtülü kanal notu).

#### 5.6 Testler (Doğrulanacak)

| Test | Kontrol |
| --- | --- |
| Filtresiz `SELECT * FROM trips.expense`… `app_api` ile, bağlamsız | Sıfır satır (AZ-02) |
| Havuzda aynı bağlantıda art arda A kullanıcısı, sonra B kullanıcısı | B, A'nın planını göremez (AZ-02 test şartı) |
| Misafir bağlamıyla başka planın `poll_id`'sine oy | `WITH CHECK` hatası → `404` |
| Bağlam kurulmadan autocommit sorgu | Sıfır satır; uygulama transaction sarmalayıcısı zorunlu |
| `app_api` rolünün özellikleri | `rolsuper = false`, `rolbypassrls = false`, hiçbir tablonun sahibi değil (DAT-04) |
| Üye çıkarıldıktan sonra aynı oturumla istek | Sıfır satır (SES-04) |

### Açık soru

- ORM seçimi ([40-architecture.md](40-architecture.md)) her isteği transaction'a sarmayı ve `set_config` çağrısını kolay yapıyor mu? Yapmıyorsa RLS'in maliyeti artar; alternatif, yalnız `ledger` ve oy tabloları için RLS.
- **Kapandı (25.12.2026, ADM-08, 0080):** admin destek görünümü RLS ile değil, maskeli dönen `SECURITY DEFINER` fonksiyonlarla yapıldı. Panelin veritabanı rolü (`app_admin`) kullanıcı, plan ve masraf tablolarını hiç okuyamaz; her çağrı denetim kaydını kendi işleminde yazar. Planda maskesiz erişim yoktur.

---

## 6. Coğrafi veri

### Doğrulanmış

- **PostGIS geography:** SRID verilmezse 4326 (WGS84) kabul edilir; ölçüm fonksiyonları metre birimiyle çalışır; mesafe ve alan varsayılan olarak sferoid üzerinde hesaplanır. Geography'de fonksiyon sayısı geometry'den az ve CPU maliyeti daha yüksek; küçük alanlarda uygun projeksiyonlu geometry daha hızlı. Geography sütununda GiST indeksi küre tabanlı indeks oluşturur (K-11).
- **H3 çözünürlük 8:** ortalama altıgen alanı 0,737327598 km², ortalama kenar uzunluğu 0,531414010 km; çözünürlük 7'de 5,16 km², 9'da 0,105 km² (K-13).
- **H3 bit düzeni:** 64 bitlik indeksin en yüksek biti ayrılmış ve 0; ardından 4 bit mod (hücre için 1), 3 bit ayrılmış, 4 bit çözünürlük (bit 55–52), 7 bit taban hücre, 45 bit rakam (K-13). En yüksek bit 0 olduğu için değer işaretli `bigint`'e pozitif olarak sığar.
- **Lisanslar:** H3 çekirdek kütüphanesi Apache 2.0 (K-13). h3-pg eklentisi Apache 2.0; depo `zachasme/h3-pg`'den `postgis/h3-pg`'ye taşındı ve eski depo arşivlendi; CI şu an Linux'ta PostgreSQL 14–19'u test ediyor; PGXN ve Debian/Ubuntu (`postgresql-16-h3`) ile RHEL türevleri (`h3-pg_16`) paketleri var (K-12).
- **h3-pg API:** `h3index` tipi "herhangi bir H3 nesnesini temsil eden işaretsiz 64 bit tam sayı"; `h3_latlng_to_cell(geometry|geography, resolution)` ve `h3_cell_to_geography(h3index)` gibi PostGIS fonksiyonları `h3_postgis` uzantısında; B-tree eşitlik desteği var, SP-GiST ve GiST operatör sınıfları **deneysel** (K-12).
- **PRD:** Çıkış noktası yaklaşık 1 km'ye yuvarlanır, ham koordinat saklanmaz (İL-10, RAD-02 AC2); sürüş süresi önbelleği (ızgara hücresi, tesis) çifti için 7 gün; hava önbelleği yaklaşık 0,1° ızgarada 3 saat ([30-prd.md](30-prd.md) §4.2, §4.6).
- **Lisans ayrımı:** OSM verisi tesis veritabanıyla birleştirilmemeli (share-alike riski); Overture'ın Places dışındaki temaları (Divisions dahil) ODbL ([10-api-feasibility.md](10-api-feasibility.md) B2.5, B7; PRD İL-11).

### Varsayım

- Çözünürlük 8 hücresinin merkezine en uzak nokta yaklaşık bir kenar uzunluğu (≈ 0,53 km) kadardır; bu, "yaklaşık 1 km'ye yuvarlama" hedefiyle uyumlu. İstanbul yoğunluğunda bir hücre binlerce kişiyi kapsar.
- Pilot ölçeğinde (birkaç yüz tesis) geography üzerinde `ST_DWithin` + GiST performans sorunu yaratmaz.

### Öneri

#### 6.1 Tipler ve indeksler

| Veri | Tip | İndeks | Not |
| --- | --- | --- | --- |
| Tesis konumu (`catalog.place.location`) | `geography(Point,4326)` | `GIST (location) WHERE status = 'published'` | Paylaşılan karar |
| Pilot bölge sınırı (`catalog.region.boundary`) | `geography(MultiPolygon,4326)` | `GIST (boundary)` | Operasyon ekibi çizer; kendi verimiz |
| İlçe merkezi ve sınırı (`geo.district`) | `geography(Point/MultiPolygon,4326)` | `GIST (boundary)`; `GIN (name_search gin_trgm_ops)` | Sınır kaynağı Açık soru |
| Hücre merkezi (`geo.grid_cell.center`) | `geography(Point,4326)` | — (PK `cell_id`) | Rotalama başlangıcı |
| İsokron (`geo.isochrone_cache.area`) | `jsonb` (GeoJSON koordinatları) | — | Yalnız gösterim |
| Kullanıcı konumu | **Saklanmaz**; yalnız `bigint` H3 hücresi | B-tree | İL-10 |

#### 6.2 H3'ün Postgres'te tutulması

| Seçenek | Artı | Eksi | Karar |
| --- | --- | --- | --- |
| h3-pg eklentisi, `h3index` tipi | SQL içinde hücre hesabı, sınır ve poligon dönüşümü | Barındırma sağlayıcısında bulunmayabilir; GiST/SP-GiST desteği deneysel (K-12); eklenti sürüm yükseltmesi migration'a bağımlılık ekler | Opsiyonel (analiz ve admin araçları) |
| **Uygulamada hesap, `bigint` saklama** | Her Postgres'te çalışır; H3 çekirdek kütüphanesi Apache 2.0 (K-13); sorgular yalnız eşitlik kullanır | Hücre sınırı gerekirse uygulama hesaplar | **Evet** |

- **Hesap:** API, gelen koordinatı (pin ya da cihaz konumu) H3 çözünürlük 8 hücresine çevirir, ham koordinatı belleğe bile kaydetmeden atar; yanıtta hücre merkezini "yuvarlanmış nokta" olarak döner (RAD-02 AC2).
- **Doğrulama CHECK'i:** `((cell >> 59) & 15) = 1` (mod = hücre) ve `((cell >> 52) & 15) = 8` (çözünürlük 8). Bu ifade `IMMUTABLE` ve indekslenebilir.
- **h3-pg kurulursa:** `bigint` ↔ `h3index` dönüşümüyle aynı sütun kullanılabilir; şema değişmez. Bu dönüşümün eklentide nasıl yapıldığı (cast) bu turda doğrulanmadı.
- **Çıkış noktası hücresinin rotalama başlangıcı:** hücre merkezi. Valhalla merkezi en yakın yola bağlar ([40-architecture.md](40-architecture.md)).
- **PRD Ek A.9 açık sorusu kapatıldı:** H3 çözünürlük 8 seçildi; 1 km kare ızgara seçilmedi (altıgenlerde komşu mesafesi eşit, hazır kütüphane, lisans uygun).

#### 6.3 Aday sorgusu (PRD §4.2 adım 1–2)

```sql
-- Örnek (açıklama amaçlı): kaba coğrafi filtre
SELECT p.id
FROM catalog.v_published_place p
WHERE p.category = 'accommodation'
  AND ST_DWithin(p.location, :origin_center::geography, :max_drive_minutes * 1600)  -- dk × 1,6 km
  AND p.region_id = ANY(:active_region_ids)          -- yayımlanmış pilot bölgeler
  AND (cardinality(:region_ids) = 0 OR p.region_id = ANY(:region_ids));  -- RadarQuery.regionIds
```

- `ST_DWithin` geography üzerinde GiST indeksini kullanır ve metre birimiyle çalışır (K-11).

#### 6.4 `travel_time_cache` anahtarı

- Anahtar: `(origin_cell_id, place_id, profile)`; değer satırı `routing_dataset` sürümünü taşır.
- Geçerlilik: `expires_at > now() AND routing_dataset = <etkin sürüm>`. Yeni OSM extract'ı yüklenince eski satırlar bayatlar; temizlik işi siler.
- Toplu okuma: `WHERE origin_cell_id = $1 AND profile = 'auto' AND place_id = ANY($2)`; eksik olanlar Valhalla matrisinden tek istekte hesaplanır ve `INSERT … ON CONFLICT DO UPDATE` ile yazılır.
- Grup radarında her üyenin hücresi ayrı anahtar; aynı ilçeden üyeler aynı hücreyi paylaşabilir.
- Tesis konumu değişince (`place.location` güncellemesi) `place.location_changed` olayıyla o tesisin satırları silinir.

#### 6.5 Hava ızgarası (0,1°)

- Anahtar: `lat_e1 = round(enlem × 10)`, `lon_e1 = round(boylam × 10)`. 0,1° enlemde yaklaşık 11 km'dir; boylamda enleme göre kısalır.
- Tesis hücresi sorguda hesaplanır; aynı hücredeki tesisler tek tahmin isteğini paylaşır (NFR-15).
- Bir plan süresince saatlik değerler `hourly` JSON'undan zaman penceresine göre kesilir; skor uygulamada hesaplanır.

#### 6.6 İlçe verisi ve lisans

- MVP için yalnız ilçe listesi ve **merkez noktası** gereklidir (ilçe adından çıkış noktası). Sınır poligonu opsiyoneldir.
- Aday kaynaklar ve durum:

  | Kaynak | Lisans | Durum |
  | --- | --- | --- |
  | Elle derlenmiş ilçe listesi + merkezler | Kendi verimiz (merkez koordinatının kaynağı kayıt altında) | Öneri: MVP |
  | İBB Açık Veri (İstanbul ilçeleri) | İBB Açık Veri Lisansı, CC BY 4.0 uyumlu, atıf zorunlu ([10-api-feasibility.md](10-api-feasibility.md) B4.4) | Hangi veri setinde ilçe sınırı olduğu doğrulanmadı |
  | OSM idari sınırları, Overture Divisions | ODbL ([10-api-feasibility.md](10-api-feasibility.md) B2.5) | Tesis veritabanıyla aynı veritabanında tutulması share-alike açısından değerlendirilmeli **[HUKUK-UZMAN]** |

- `geo.district.source` ve `source_ref` sütunları her satırın lisans izini taşır. ODbL kaynaklı veri `catalog` tablolarıyla birleştirilmez (İL-11).
- **Uygulama notu (13.12.2026, GEO-01):**
  - Yükleyici: `pnpm db:load-districts <dosya.json> [--dry-run]` (`packages/db/src/load-districts.ts`). Dosyayı veri editörü derler: il, ilçe, merkez, `source`, `sourceRef` (merkezin kaynağı zorunlu). Tek transaction; hatalı tek satır yüklemeyi durdurur. Eşleşme il + ilçe adıyla, var olan kimlik korunur; dosyada olmayan ilçe silinmez, sayılır.
  - Sentetik fikstürde 7 ilçe var (üç tesis ilçesi ve dört çıkış noktası ilçesi; merkezler yaklaşık, `source_ref = 'synthetic-fixture'`). Gerçek liste repoda yok.
  - api ilçe sözlüğünü `geo.v_district` görünümünden okur (yalnız `level = 'district'`; kaynak izi yok).
  - Kapsama kontrolü (`origin_outside_tr`): poligonu olan ilçede `ST_Covers`, olmayanda merkeze 40 km (`ST_DWithin`). **Varsayım:** tam ilçe listesiyle yerleşik alanların neredeyse tamamı 40 km içinde kalır; komşu ülkeye 40 km taşma kabul edildi, rotalama (GEO-02) son kapıdır.

### Açık soru

- İlçe sınırları için CC BY 4.0 uyumlu, Türkiye geneli bir kaynak var mı? (Doğrulanamadı.) Yoksa MVP yalnız merkez noktasıyla çalışır.
- Veri editörünün ilçe listesi Türkiye'nin bütün ilçelerini mi, yoksa yalnız pilot bölgelere sürüş menzilindeki illeri mi kapsayacak? Kısmi listede menzil dışındaki iller `origin_outside_tr` alır.
- ODbL kaynaklı ilçe poligonlarını aynı PostgreSQL veritabanında ayrı şemada tutmak "türetilmiş veritabanı" sayılır mı? **[HUKUK-UZMAN]**
- Barındırma sağlayıcısı h3-pg sunuyorsa admin aracı için açılmalı mı? Şema buna bağımlı değil.

---

## 7. pgvector (ertelenen faz; MVP'de kullanılmaz)

**[Ertelenen faz, MVP'de uygulanmaz]** [42-ai-architecture.md](42-ai-architecture.md) §11 kararı: MVP'de gömme yok; his eşleştirmesi etiket ve Jaccard ile yapılır, `vibe.freeText` doldurulmaz. Bu bölüm şemayı **opsiyonel** olarak tanımlar; MVP migration'larında `vector` eklentisi ve `catalog.place_embedding` tablosu yoktur. 2. fazda önce etiket çapaları (`tag_anchor_embedding`, ~36 satır), yetmezse tesis gömmesi gelir.

### Doğrulanmış

- pgvector varsayılan olarak **tam** en yakın komşu araması yapar ve tam isabet (perfect recall) verir (K-14).
- **HNSW**, IVFFlat'e göre daha iyi hız-isabet dengesi sunar; ama derleme süresi daha uzun ve daha çok bellek kullanır. Eğitim adımı olmadığı için boş tabloda oluşturulabilir. Varsayılanlar: `m = 16`, `ef_construction = 64`, `hnsw.ef_search = 40` (K-14).
- **IVFFlat** daha hızlı derlenir ve daha az bellek kullanır; iyi isabet için indeks tabloda veri varken oluşturulmalı (K-14).
- `vector` tipi 16.000 boyuta kadar saklar, ama indeks en fazla 2.000 boyut (`halfvec` 4.000) destekler. Farklı boyutlar aynı sütunda `vector` (boyutsuz) olarak tutulabilir; indeks yalnız aynı boyuttaki satırlar için ifade + kısmi indeksle kurulur (K-14).
- pgvector 1.0'da HNSW için yinelemeli indeks taraması varsayılan olarak açık; README kiracı izolasyonu için ortak yaklaşık indeks yerine liste bölümleme ya da ayrı tablo öneriyor. Kurulum belgesindeki güncel sürüm 1.0.0. Lisans PostgreSQL License (K-14).
- PRD: serbest metin "his" girdisi AI açıkken anlamsal benzerlikle en fazla %30 ağırlıkla harmanlanır ([30-prd.md](30-prd.md) §4.3); LLM'e giden metinde ad, telefon, e-posta maskelenir (İL-10); partner içeriği LLM'e verilmez (OUT-01 AC2).

### Varsayım

- PRD §9'daki "anlamsal eşleştirme MVP'de gerekli mi?" sorusu [42-ai-architecture.md](42-ai-architecture.md) §11'de "hayır" olarak önerildi. Bu bölüm, 2. faz tetikleyicilerinden biri gerçekleşirse (his ifadelerinin ≥ %20'si anlaşılamıyor ya da etiket çipi düzeltme oranı ≥ %25) nasıl modelleneceğini tanımlar.

### Öneri

#### 7.1 Ne gömülür, ne gömülmez

| Gömülür | Gömülmez (ASLA) |
| --- | --- |
| Yayımlanmış tesisin açıklaması (`place.description`) | Grup planı adı, açıklaması, program notları, liste öğeleri |
| Tesis, ünite ve deneyim etiketlerinin Türkçe görünen adları | Üye adları, kısıtları, oylar, harcama açıklamaları |
| Tesis alt türü ve bölge adı | Kullanıcının serbest metin his girdisi (sorgu anında geçici gömülür, saklanmaz) |
| — | Affiliate partner içeriği (İL-11, OUT-01 AC2) |
| — | Taslak, askıdaki ya da arşivlenmiş tesis içeriği |
| — | Belge sahibi unvanı, iletişim kanalları, kanıt medyası |

- Gömülecek metin deterministik bir şablonla kurulur; `content_sha256` değişmediyse yeniden gömülmez.
- Tesis yayından düşünce (`place.unpublished`) gömme satırı silinir. Görünüm katmanı ayrıca yalnız yayımlanmış tesisleri birleştirir.

#### 7.2 Boyut parametre olarak

- Sütun tipi `vector` (boyutsuz); gerçek boyut `dims` sütununda ve `model_key`'e bağlı. Model [42-ai-architecture.md](42-ai-architecture.md)'de seçilir.
- Boyut `:EMBED_DIM` parametresidir; 2.000'i aşarsa `halfvec` (≤ 4.000) kullanılır (K-14).

#### 7.3 İndeks kararı

| Seçenek | Bizim durum | Karar |
| --- | --- | --- |
| İndeks yok (tam arama) | Benzerlik yalnız sert filtreden geçmiş adaylarda (en çok birkaç yüz satır) hesaplanır; tam ve deterministik | **MVP: evet** |
| HNSW | Boş tabloda kurulabilir, iyi isabet; bellek maliyeti | Yayımlanmış tesis sayısı ~10.000'i aşarsa ya da filtresiz anlamsal arama gerekirse |
| Sıra notu | [42-ai-architecture.md](42-ai-architecture.md) MVP'de his eşleştirmesini etiket ve Jaccard ile yapıyor; `place_embedding` boş kalır, 2. fazda önce etiket çapası gömmeleri (`tag_anchor_embedding`) öneriliyor | Bu doküman tabloyu tanımlar, içerik sırası 42'de |
| IVFFlat | Veri olmadan kötü isabet; liste sayısı ayarı | Hayır |

```sql
-- Örnek (açıklama amaçlı): MVP - aday kümesinde tam kosinüs mesafesi
SELECT e.place_id, 1 - (e.embedding::vector(:EMBED_DIM) <=> :query_embedding) AS similarity
FROM catalog.place_embedding e
WHERE e.model_key = :model_key
  AND e.place_id = ANY(:candidate_place_ids);

-- Eşik aşılınca (açıklama amaçlı): model başına ifade + kısmi HNSW indeksi
CREATE INDEX CONCURRENTLY place_embedding_hnsw_ix
  ON catalog.place_embedding
  USING hnsw ((embedding::vector(:EMBED_DIM)) vector_cosine_ops)
  WITH (m = 16, ef_construction = 64)
  WHERE (model_key = :model_key);
```

- Deterministik sıralama (PRD §4.3) için tam arama tercih edilir; yaklaşık indeks aynı girdide sırayı küçük farklarla değiştirebilir.

### Açık soru

- Gömme sağlayıcısı yurt dışındaysa, yalnız yayımlanmış katalog metni gönderildiği için kişisel veri aktarımı yok; ama sorgu anındaki kullanıcı metni kişisel veri içerebilir. Sorgu gömmesi için de maskeleme ve aktarım çözümü gerekir **[HUKUK-UZMAN]** ([42-ai-architecture.md](42-ai-architecture.md)).
- Deneyimler (`catalog.experience`) de gömülmeli mi? MVP'de hayır varsayıldı.

---
## 8. İndeksler

### Doğrulanmış

- PostgreSQL yabancı anahtar için referans veren tarafta indeksi otomatik oluşturmaz; `PRIMARY KEY`, `UNIQUE` ve `EXCLUDE` kendi indekslerini oluşturur (K-05, K-26).
- `pg_trgm` GIN/GiST operatör sınıfları `LIKE`/`ILIKE`, düzenli ifade ve benzerlik aramasını destekler; eşitsizlik operatörlerini desteklemez (K-20).
- `CREATE INDEX CONCURRENTLY` yazmayı kilitlemeden indeks kurar; transaction içinde çalışamaz ve başarısız olursa "invalid" indeks bırakır; önerilen kurtarma indeksi silip yeniden denemektir (K-21).
- PRD performans hedefleri: Radar p95 ≤ 2,5 sn (önbellek ısıl), plan sayfası p95 ≤ 800 ms, katalog okuma p95 ≤ 300 ms (NFR-01; [30-prd.md](30-prd.md) §12).

### Varsayım

- Pilot hacmi: birkaç yüz tesis, binlerce plan, on binlerce harcama ve oy. Bu hacimde indekslerin çoğu "doğru sorgu planı" için, kapasite için değil.
- Sorgu desenleri [43-api.md](43-api.md) uç noktalarından türetildi; ORM'in ürettiği gerçek SQL `EXPLAIN (ANALYZE, BUFFERS)` ile CI'daki performans testinde doğrulanmalı.

### Öneri

#### 8.1 Sorgu deseni → indeks

| # | Sorgu deseni (uç nokta / iş) | Tablo | İndeks | Tür |
| --- | --- | --- | --- | --- |
| Q1 | Radar aday: yayımlanmış tesisler, mesafe ve bölge | `catalog.place` | `(location) WHERE status = 'published'` | GiST kısmi |
| Q2 | Radar aday: kategori ve bölge | `catalog.place` | `(region_id, category) WHERE status = 'published'` | B-tree kısmi |
| Q3 | Radar: geçerli belge kontrolü (görünüm birleşimi) | `catalog.license` | `license_current_uq (place_id) WHERE superseded_at IS NULL` | B-tree kısmi unique |
| Q4 | Radar: etiket filtresi (zorunlu/istenen) | `catalog.place_tag` | PK `(place_id, tag_code)` + `(tag_code, value, place_id)` | B-tree |
| Q5 | Radar: ünite kapasitesi ve tipi | `catalog.unit` | `(place_id) WHERE status = 'active'` | B-tree kısmi |
| Q6 | Radar: güncel fiyat | `catalog.price_observation` | `(unit_id, observed_at DESC) WHERE superseded_at IS NULL`; `(experience_id, observed_at DESC) WHERE …` | B-tree kısmi |
| Q7 | Radar: sezon kapalı mı | `catalog.season` | `(root_place_id) WHERE superseded_at IS NULL` | B-tree kısmi |
| Q8 | Radar: sürüş süresi önbelleği | `geo.travel_time_cache` | PK `(origin_cell_id, place_id, profile)` | B-tree |
| Q9 | Radar: hava önbelleği | `weather.forecast_cache` | PK `(lat_e1, lon_e1, provider)` | B-tree |
| Q10 | Radar sonucu okuma (`GET /v1/radar/searches/{id}`) | `radar.plan_suggestion` | `UNIQUE (search_id, rank)` | B-tree |
| Q11 | Tesis sayfası (`GET /v1/places/{slug}`) | `catalog.place` | `UNIQUE (slug)` | B-tree |
| Q12 | Tesis sayfası: medya, iletişim, bağlantılar | `place_media`, `contact_channel`, `outbound_link` | `(place_id)` her birinde (PK ya da kısmi) | B-tree |
| Q13 | İlçe arama (`GET /v1/districts?q=`) | `geo.district` | `GIN (name_search gin_trgm_ops)` | GIN trigram |
| Q14 | Planlarım (`GET /v1/trips`) ve RLS fonksiyonu | `trips.trip_member` | `(user_id) WHERE removed_at IS NULL` | B-tree kısmi |
| Q15 | Plan sayfası: üyeler | `trips.trip_member` | `(trip_id) WHERE removed_at IS NULL`; `UNIQUE (trip_id, id)` | B-tree |
| Q16 | Plan sayfası: açık oylamalar | `trips.poll` | `UNIQUE (trip_id, type) WHERE status = 'open'` | B-tree kısmi unique |
| Q17 | Oylar ve sonuç | `trips.vote` | PK `(option_id, member_id)`; `(poll_id, member_id)` | B-tree |
| Q18 | Program | `trips.itinerary_item` | `(trip_id, day, start_time, sort_key) WHERE deleted_at IS NULL` | B-tree kısmi |
| Q19 | Defter listesi (cursor) | `ledger.expense` | `(trip_id, spent_on DESC, id) WHERE deleted_at IS NULL` | B-tree kısmi |
| Q20 | Bakiye görünümü | `ledger.expense_share` | PK `(expense_id, member_id)` + `(trip_id, member_id)` | B-tree |
| Q21 | Transferler | `ledger.transfer` | `(trip_id, status)` | B-tree |
| Q22 | Admin: doğrulayıcı kuyruğu | `catalog.revision` | `(submitted_at DESC, id DESC)`; `(place_id) WHERE status = 'pending'` | B-tree; kısmi tekil |
| Q23 | Admin: bildirim/resmi uyarı kuyruğu (SLA) | `catalog.report` | `(priority, sla_due_at) WHERE status IN ('open','in_progress')` | B-tree kısmi |
| Q24 | Admin: tazelik görevleri | `catalog.freshness_task` | `(status, due_at) WHERE status = 'open'` | B-tree kısmi |
| Q25 | Admin: tesis arama | `catalog.place` | `GIN (name_search gin_trgm_ops)` | GIN trigram |
| Q26 | Süpürme: belge süresi | `catalog.license` | `(expires_at) WHERE verification_status = 'verified' AND superseded_at IS NULL` | B-tree kısmi |
| Q27 | Süpürme: 150. gün görevi | `catalog.license` | `(next_due_at) WHERE …` aynı koşul | B-tree kısmi |
| Q28 | Süpürme: plan tamamlama (bitiş + 24 saat) | `trips.trip_decision` | `(end_date) WHERE superseded_at IS NULL` | B-tree kısmi |
| Q29 | Süpürme: oylama son tarihi | `trips.poll` | `(closes_at) WHERE status = 'open' AND closes_at IS NOT NULL` | B-tree kısmi |
| Q30 | Saklama: radar aramaları | `radar.radar_search` | `(expires_at)` | B-tree |
| Q31 | Saklama: plan silme | `trips.trip` | `(purge_after) WHERE purge_after IS NOT NULL` | B-tree kısmi |
| Q32 | Outbox aktarıcısı | `platform.outbox` | `(available_at, id) WHERE published_at IS NULL` | B-tree kısmi |
| Q33 | İdempotency süre temizliği | `platform.idempotency_key` | `(expires_at)` | B-tree |
| Q34 | E-posta kuyruğu | `notifications.email_outbox` | `(status, next_attempt_at) WHERE status IN ('pending','failed')` | B-tree kısmi |
| Q35 | Medya tarama kuyruğu | `media.media` | `(state, created_at) WHERE state = 'pending'` | B-tree kısmi |
| Q36 | Oturum doğrulama | `identity.session` | `UNIQUE (token_hash)` | B-tree |
| Q37 | Denetim kaydı arama (admin) | `platform.audit_log` (bölüm başına) | `(object_type, object_id, occurred_at DESC)`; `(actor_id, occurred_at DESC)` | B-tree |
| Q38 | Bekleyen birleştirme önerisi | `trips.member_merge_request` | `UNIQUE (trip_id, source_member_id) WHERE status = 'pending'`; `(expires_at) WHERE status = 'pending'` | B-tree kısmi |
| Q39 | Cihaz bağlama kodu tüketimi | `identity.device_link_code` | `UNIQUE (trip_id, code_hmac) WHERE consumed_at IS NULL AND revoked_at IS NULL` | B-tree kısmi unique |
| Q40 | Arşivde açık transfer uyarısı | `ledger.transfer` | `(trip_id) WHERE status IN ('marked_sent','disputed')` | B-tree kısmi |

#### 8.2 Kurallar

- Her yabancı anahtar sütunu (ya da bileşik FK'nin sütun sırası) referans veren tarafta indekslenir; aksi halde üst satır silinirken ya da kilitlenirken tam tarama olur. CI'da "indekssiz FK" sorgusu migration testinin parçasıdır.
- Kısmi indeksin yüklemi sorgudakiyle **birebir** aynı yazılır (ör. `status = 'published'`); ORM'in parametreli yüklemi (`status = $1`) kısmi indeksi kullanamayabilir. Bu desen sorgu katmanında sabit metin olarak tutulur.
- Üretimde yeni indeks `CREATE INDEX CONCURRENTLY` ile kurulur (§18).
- Kullanılmayan indeksler `pg_stat_user_indexes.idx_scan` ile üç ayda bir gözden geçirilir.

### Açık soru

- Radar aday sorgusu tek SQL mi (görünüm + birleşimler) yoksa iki aşamalı mı (aday kimlikleri, sonra toplu okuma)? Performans testi sonrasında [40-architecture.md](40-architecture.md) ile birlikte karar.
- `audit_log` için tam metin arama gerekecek mi? MVP'de hayır.

---

## 9. Idempotency

### Doğrulanmış

- IETF taslağı `draft-ietf-httpapi-idempotency-key-header-09` (21.11.2026 tarihli, 25.05.2027'de geçerliliği bitiyor; henüz RFC değil): anahtar eksikse `400`; aynı anahtar farklı yükle yeniden kullanılırsa `422`; ilk istek hâlâ işleniyorsa `409` önerilir (SHOULD). Sunucu anahtarın ne kadar süre tutulacağını (son kullanma politikası) belgelemelidir (K-17).
- PRD Ek A.8: `Idempotency-Key` başlığı en az harcama ekleme, transfer işaretleme, plan oluşturma, davetle katılma ve davet oluşturma uçlarında zorunlu; aynı anahtar 24 saat içinde aynı sonucu döndürür ([30-prd.md](30-prd.md)).
- Benzersiz indekste çakışan satır henüz commit edilmemiş bir transaction'a aitse, ekleme yapmak isteyen transaction onun commit ya da rollback olmasını bekler; rollback olursa çakışma yoktur (K-23). `ON CONFLICT DO NOTHING` çakışmada eklemeyi atlar (K-23).
- BUS-02 (P0): yinelenen istekler için idempotency anahtarı, kontrol ve güncelleme aynı transaction'da (red-team kataloğu, erişim: 11.12.2026).

### Varsayım

- İstemciler (web, mobil) anahtarı UUIDv4 ya da UUIDv7 olarak üretir ve aynı kullanıcı eyleminin bütün yeniden denemelerinde aynı anahtarı gönderir.
- Yanıtlar küçüktür (birkaç KB); 24 saatlik saklama pilot ölçeğinde önemsiz yer kaplar.

### Öneri

#### 9.1 Zorunlu uç noktalar

PRD Ek A.8 (11.12.2026 güncellemesi): harcama, transfer (işaretleme, onay, itiraz, yeniden işaretleme, geri alma), plan oluşturma, davete katılma, davet linki üretme, misafir yükseltme, manuel maliyet kalemi.

| Uç nokta | Aktör kapsamı | Saklanan yanıt | Not |
| --- | --- | --- | --- |
| `POST /v1/trips` | `user` | `201` + plan | — |
| `POST /v1/trips/{tripId}/invites` | `user`/`guest` (yetkili) | `201` + davet URL'i | **Hassas** (token içerir): yanıt zarf şifreli |
| `POST /v1/invites/{token}/join` | `invite` (`actor_id = invite.id`) | `201` + üye özeti | Oturum çerezi saklanmaz; tekrar oynatmada aynı üyeye **yeni** misafir oturumu verilir |
| `POST /v1/me/guest-memberships/claim` | `user` | `200` + bağlanan üyelik | Misafir yükseltme (ACC-04) |
| `POST /v1/trips/{tripId}/expenses` | `user`/`guest` | `201` + harcama | — |
| `POST /v1/trips/{tripId}/transfers` | `user`/`guest` | `201` + transfer | "Gönderdim" |
| `POST …/transfers/{transferId}/confirm` | `user`/`guest` | `200` + transfer | "Aldım" |
| `POST …/transfers/{transferId}/dispute` | `user`/`guest` | `200` + transfer | "Almadım" |
| `POST …/transfers/{transferId}/mark-sent` | `user`/`guest` | `200` + transfer | İtirazdan sonra yeniden işaretleme |
| `POST …/transfers/{transferId}/cancel` | `user`/`guest` | `200` + transfer | Borçlunun geri alması |
| `POST /v1/trips/{tripId}/cost-estimate/manual-items` | `user`/`guest` (organizatör) | `201` + kalem | — |
| Öneri: `POST /v1/trips/{tripId}/decision` | `user`/`guest` | `201` + karar | Çift tıklama iki karar sürümü üretmesin |
| Öneri: `POST /v1/trips/{tripId}/members/merge-requests/{requestId}/accept` | `user`/`guest` | `200` + birleştirme sonucu | Birleştirme bir kez uygulanır; istek kaydı da ikinci bir koruma (`status = 'pending'` koşulu) |
| `POST /v1/auth/otp/request` | — | — | İdempotency yerine hız sınırı; eklenmez |

- Durum geçişi yapan transfer uçlarında idempotency ile iyimser kilit birlikte çalışır: aynı anahtarla tekrar oynatma ilk `200` yanıtını döner; farklı anahtarla aynı geçiş ikinci kez denenirse `version` ya da durum koşulu tutmaz, `409` döner.

#### 9.2 Anahtar kapsamı ve parmak izi

- Birincil anahtar: `(actor_kind, actor_id, key)`. Farklı aktörlerin aynı anahtarı çakışmaz; bir aktör başka aktörün kaydını okuyamaz.
- **Davetle katılma:** aktör henüz yok. Kapsam davetin kendisi: `actor_kind = 'invite'`, `actor_id = trip_invite.id`. Aynı davet bağlantısını kullanan iki farklı kişinin aynı rastgele anahtarı üretmesi pratikte imkânsız (UUID).
- Parmak izi: `SHA-256(method ‖ route_template ‖ kanonik yol parametreleri ‖ kanonik gövde)`. Kanonik gövde: JSON anahtarları sıralı, boşluksuz, sayılar normalize. Başlıklar (ör. `User-Agent`) parmak izine girmez.

#### 9.3 Akış (tek transaction)

```sql
-- Örnek (açıklama amaçlı)
BEGIN;
SET LOCAL lock_timeout = '2s';

INSERT INTO platform.idempotency_key
  (actor_kind, actor_id, key, request_fingerprint, method, route_template, created_at, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, now(), now() + interval '24 hours')
ON CONFLICT (actor_kind, actor_id, key) DO NOTHING
RETURNING 1;
-- 1 satır döndüyse: ilk istek. İş mantığını AYNI transaction'da çalıştır,
--   sonra yanıtı yaz:
--   UPDATE platform.idempotency_key SET response_status = …, response_body = …, resource_id = …
--   WHERE (actor_kind, actor_id, key) = ($1, $2, $3);
--   COMMIT;
-- 0 satır döndüyse: kayıt var (ilk istek commit olmuş).
--   SELECT request_fingerprint, response_status, response_body, expires_at … ;
--   parmak izi farklı → 422 (security_event: idempotency.fingerprint_mismatch)
--   expires_at <= now() → süresi dolmuş kaydı sil, yeni istek gibi işle
--   aynı → saklanan yanıtı aynen döndür (Idempotent-Replayed: true başlığıyla)
-- lock_timeout aşıldıysa (55P03): ilk istek hâlâ işleniyor → 409 + Retry-After
```

- **Neden tek transaction:** İş mantığı başarısız olursa (ör. `422` doğrulama hatası) transaction geri alınır ve idempotency kaydı da kaybolur; istemci düzeltilmiş gövdeyle aynı anahtarı yeniden deneyebilir. Yalnız başarıyla commit edilen sonuçlar "kilitlenir".
- **Eşzamanlı ilk istek:** İkinci istek benzersiz indeks üzerinde ilkinin bitmesini bekler (K-23). `lock_timeout` aşılırsa `409` (K-17 önerisi). İlk istek commit olursa ikinci istek kaydı görür ve saklanan yanıtı döner.
- **Hata yanıtları saklanmaz.** Bizim karar: yalnız `2xx` sonuçlar saklanır; hata durumunda transaction geri alındığı için kayıt da oluşmaz.
- **`409` sürüm çatışması** (iyimser kilit) saklanmaz; istemci güncel sürümle **yeni** anahtar kullanır.
- **Saklama:** `expires_at` = oluşturma + 24 saat; temizlik işi saatlik `DELETE … WHERE expires_at < now() - interval '1 hour'` (yarım kalan istekler için 1 saat tampon).
- **Hassas yanıtlar:** Davet URL'i token içerir. `response_body` yerine `response_body_ciphertext` (§13 zarf şifreleme) kullanılır; yalnız aynı aktör tekrar oynatabilir.

#### 9.4 API hata eşlemesi

| Durum | HTTP | Problem türü (RFC 9457) |
| --- | --- | --- |
| Zorunlu uçta başlık yok | `400` | `idempotency-key-missing` |
| Anahtar biçimi geçersiz (`^[A-Za-z0-9_-]{16,64}$` dışında) ya da başlık yinelenmiş | `422` | `validation-failed`, `errors[].pointer = #/header/Idempotency-Key` |
| Aynı anahtar, farklı gövde | `422` | `idempotency-key-reused` |
| İlk istek işleniyor | `409` | `idempotency-in-progress` + `Retry-After: 1` |
| Tekrar oynatma | İlk yanıtın kodu | — (`Idempotent-Replayed: true`) |

- **Uygulama notu (11.12.2026):** Kod kataloğu 43-api §5 ile hizalandı (`idempotency-in-progress`; ayrı `idempotency-key-invalid` kodu yok, biçim hatası `validation-failed`). Uygulama: `apps/api/src/platform/idempotency.ts`; zorunluluk spec'teki `x-idempotency` uzantısından okunur.

### Açık soru

- `Idempotent-Replayed` başlığı standart değil; [43-api.md](43-api.md) ile ad uyumu.
- Mobil çevrimdışı kuyruk (ileride) 24 saatten uzun gecikmeli yeniden deneme yaparsa süre yetmez; o durumda harcama için istemci tarafı UUIDv7 kaynak kimliği (doğal anahtar) eklenmeli.

---

## 10. Eşzamanlılık

### Doğrulanmış

- BUS-02 (P0): kontrol ile güncellemeyi aynı transaction'da yürüt; iyimser sürüm, satır kilidi ve benzersiz kısıt kullan; test için aynı anda 20–100 istekle yarış senaryoları (DVT-01, DVT-10, DVT-19) (red-team kataloğu, erişim: 11.12.2026).
- `SELECT … FOR UPDATE` seçilen satırları güncelleme için kilitler; `SKIP LOCKED` kilitli satırları atlar (kuyruk tüketimi), `NOWAIT` beklemeden hata verir; `SKIP LOCKED` tutarsız görünüm verdiği için genel iş için değil, kuyruk benzeri tablolar içindir (K-24).
- `READ COMMITTED` düzeyinde `UPDATE … WHERE koşul` satır kilitlendikten sonra koşulu güncel satır üzerinde yeniden değerlendirir; bu yüzden koşullu `UPDATE` atomik sayaç için güvenlidir (K-25).
- PRD: `version` alanlı kaynaklarda `If-Match`/`version` uyuşmazlığı `409` (Ek A.8); karar kilitleme yarışı (GRP-08), davet kullanım sınırı (GRP-02 AC2), misafir birleştirme (PRD §6.5) ([30-prd.md](30-prd.md)).

### Varsayım

- Varsayılan yalıtım düzeyi `READ COMMITTED`. `SERIALIZABLE` yalnız gerektiği kanıtlanan bir akışta kullanılır; yeniden deneme mantığı gerektirdiği için varsayılan değil.

### Öneri

#### 10.1 İyimser kilit (`version`)

- Düzenlenebilir her tabloda `version integer NOT NULL DEFAULT 1`.
- Güncelleme: `UPDATE … SET …, version = version + 1, updated_at = now() WHERE id = $1 AND version = $2 RETURNING version`. 0 satır → kayıt var mı kontrolü → varsa `409` (güncel sürüm problem gövdesinde), yoksa `404`.
- API: yanıtta `ETag: "v{version}"`; istekte `If-Match` ya da gövdede `version` ([43-api.md](43-api.md)).
- Alt kayıtları olan kök varlıklarda (harcama + paylar, plan + karar, tesis + revizyon) alt kayıt değişikliği kökün `version`'ını da artırır; böylece çatışma kök düzeyinde yakalanır.

#### 10.2 Atomik sayaçlar (koşullu `UPDATE`)

```sql
-- Örnek (açıklama amaçlı): davet kullanımı + plan üye sınırı, tek transaction
BEGIN;
UPDATE trips.trip_invite
   SET use_count = use_count + 1
 WHERE token_hash = $1
   AND revoked_at IS NULL
   AND expires_at > now()
   AND (max_uses IS NULL OR use_count < max_uses)
RETURNING id, trip_id;
-- 0 satır → tek tip 404 `invite-unavailable` (iptal, süre ya da kullanım dolu ayırt edilmez; 43-api GRP-02 notu, AZ-04)

UPDATE trips.trip
   SET active_member_count = active_member_count + 1, version = version + 1
 WHERE id = $trip_id
   AND active_member_count < max_members
   AND status IN ('draft','planning','decided')
RETURNING id;
-- 0 satır → 409 "plan dolu" (GRP-02 AC4); transaction geri alınır, davet sayacı da geri döner

INSERT INTO trips.trip_member (…) VALUES (…);
COMMIT;
```

- Aynı desen: `beta_invite.use_count`, `trip.co_organizer_count`, `assistant.ai_budget_counter` (§10.6), `otp_challenge.attempts`.
- CHECK kısıtları (`use_count <= max_uses`, `active_member_count <= max_members`) uygulama hatasında bile sınırı korur.

#### 10.3 Karar kilitleme (GRP-08)

```sql
-- Örnek (açıklama amaçlı)
BEGIN;
SELECT status, version FROM trips.trip WHERE id = $1 FOR UPDATE;      -- 1) plan kilidi
-- status = 'planning' ve version = istemcinin sürümü değilse → 409
SELECT id FROM trips.poll WHERE trip_id = $1 AND status = 'open' FOR UPDATE;  -- 2) oylama kilitleri
-- Kazananı oylardan yeniden hesapla (istemcinin hesabına güvenme)
INSERT INTO trips.trip_decision (…, decision_no, …)
  VALUES (…, (SELECT coalesce(max(decision_no), 0) + 1 FROM trips.trip_decision WHERE trip_id = $1), …);
UPDATE trips.trip_decision SET superseded_at = now(), … WHERE trip_id = $1 AND id <> $new AND superseded_at IS NULL;
UPDATE trips.poll SET status = 'closed', closed_at = now(), closed_by = 'decision' WHERE trip_id = $1 AND status = 'open';
INSERT INTO trips.cost_estimate (basis = 'decision', decision_id = $new, manual_items = <etkin kalemlerin kopyası>, …);
UPDATE trips.trip SET status = 'decided', current_decision_id = $new, decided_at = now(), version = version + 1 WHERE id = $1;
INSERT INTO platform.outbox (event_type = 'trip.decided', …);
COMMIT;
```

- Kilit sırası **her zaman** `trip → poll → poll_option/vote` (kilitlenme önleme). Oy verme yolu da önce `poll`'u `FOR SHARE` kilitler; karar `FOR UPDATE` beklettiği için kapanıştan sonra oy yazılamaz.
- İki ortak organizatör aynı anda karar verirse: ikincisi `trip` kilidini bekler, sonra `status = 'decided'` görür → `409`.

#### 10.4 Misafir birleştirme (PRD §6.5, ACC-04 AC2)

Durum: aynı kişi plana iki kez katılmış (iki cihaz). Kaynak misafir üye M_s, hedef üye M_t ile birleşir. PRD §6.5 (11.12.2026): birleştirme **birleştirilecek misafirin onayıyla** yapılır; organizatör önerir ve misafir cihazlarından birinde onaylar, ya da misafir e-posta doğrulamasıyla kendisi yapar.

**Aşama A — öneri (`POST /v1/trips/{tripId}/members/merge`, `202`)**

1. Yetki: organizatör ya da ortak organizatör (AZ-01). İki üye aynı planda ve etkin; M_s `role = 'guest'`.
2. `INSERT INTO trips.member_merge_request (method = 'organizer_proposal', status = 'pending', expires_at = now() + 48 saat, …)`. `UNIQUE (trip_id, source_member_id) WHERE status = 'pending'` ikinci öneriyi engeller.
3. `platform.outbox`: `member.merge_requested` → öneren dışındaki M_s ve M_t'ye uygulama içi bildirim ve e-posta (0090; alıcıları `trips.notice_merge(uuid)` verir, yalnız worker). Bu aşamada hiçbir veri taşınmaz.

**Aşama A' — misafirin kendisi (`self_email`)**

- Misafir, kaynak cihazda e-posta doğrulaması yapar (`otp_challenge.purpose = 'guest_merge'`); doğrulanan adres hedef üyenin `guest_email_normalized` (doğrulanmış) ya da hedef kayıtlı hesabın e-postasıyla eşleşirse istek doğrudan `accepted` olarak yazılır ve Aşama B aynı transaction'da çalışır.

**Aşama B — onay ve uygulama (`POST …/merge-requests/{requestId}/accept`), tek transaction**

1. `SELECT … FROM trips.member_merge_request WHERE id = $req AND trip_id = $trip FOR UPDATE`; `status = 'pending' AND expires_at > now()` değilse `409`/`410`. Onaylayan aktörün üyeliği M_s ya da M_t olmalı (CHECK de zorlar).
2. `SELECT … FROM trips.trip WHERE id = $trip FOR UPDATE`; ardından `SELECT … FROM trips.trip_member WHERE id IN (M_s, M_t) ORDER BY id FOR UPDATE` (sabit sıra, kilitlenme önleme).
3. **Oylar:**
   - Tarih oylaması (seçenek düzeyi): aynı seçenekte iki oy varsa `updated_at` daha yeni olan kalır; yalnız M_s'nin oyu varsa M_t'ye taşınır.
   - Plan oylaması (oy pusulası düzeyi): M_s ve M_t'nin sıralamaları bütün olarak karşılaştırılır; en son güncellenen pusula kalır, diğeri tamamen silinir. Seçenek bazında karıştırmak `UNIQUE (poll_id, member_id, plan_rank)` kısıtını bozabilir.
4. **Harcamalar:** `payer_member_id`, `created_by_member_id` M_t'ye taşınır. Aynı harcamada iki pay varsa tutarlar toplanır, tek satır kalır (`weight` toplanır). Harcama satırının `version`'ı artar; ertelenmiş denge kısıtı commit'te çalışır.
5. **Transferler:** M_s ↔ M_t arasındaki açık transferler (`marked_sent`, `disputed`) `cancelled` (`cancel_reason = 'member_merged'`); onaylı olanlar `voided_at` alır ve bakiyeden çıkar (kişinin kendine transferi anlamsızdır); diğer transferler M_t'ye taşınır.
6. **Kısıtlar ve diğerleri:** M_t'de yoksa `member_constraint` taşınır; program ve liste sorumlulukları taşınır.
7. M_s: `removed_at = now()`, `removal_kind = 'merged'`, `merged_into_member_id = M_t`; `trip.active_member_count - 1`.
8. **M_s'nin bütün oturumları** aynı transaction'da iptal edilir (`revoke_reason = 'member_removed'`; SES-04). Onay M_s'nin cihazından verildiyse o cihaz da çıkış yapar; yanıt "Diğer cihazınızda bağlama kodu üretin" yönlendirmesini taşır.
9. İstek: `status = 'accepted'`, `accepted_by_member_id`, `decided_at`, `applied_at`.
10. `platform.outbox`: `member.merged`; `platform.audit_log` (`trips.member.merge`, öneren ve onaylayan ayrı alanlarda).

**Aşama C — diğer cihazın bağlanması**

- Hedef üyenin oturumu açık cihazda kısa ömürlü kod üretilir (`identity.device_link_code`); M_s'nin eski cihazında kod girilince koşullu `UPDATE … SET consumed_at = now()` ile tek kullanımlık tüketilir ve M_t için yeni misafir oturumu açılır.

- Aşama B'nin bütün adımları tek transaction'dadır; ara durum dışarıdan görünmez.
- Organizatörün tek başına birleştirme yapamaması, yanlış eşleştirmede bir cihazın başka üye adına oy vermesini önler ([31-group-trip-journey.md](31-group-trip-journey.md) J-15). Kataloğa "plan içi kimlik birleştirme" kontrolü önerisi o dokümanda; katalog değiştirilmedi.

#### 10.5 Refresh token döndürme ve yeniden kullanım tespiti (SES-05)

```sql
-- Örnek (açıklama amaçlı)
BEGIN;
SELECT t.id, t.family_id, t.used_at, t.expires_at, f.revoked_at
  FROM identity.refresh_token t JOIN identity.refresh_token_family f ON f.id = t.family_id
 WHERE t.token_hash = $1
   FOR UPDATE OF t, f;
-- yok → 401
-- f.revoked_at dolu ya da t.expires_at <= now() → 401
-- t.used_at dolu, 10 sn içinde ve ardılı kullanılmamış → aynı ardılı yeniden ver (satır yazılmaz; SES-M kararı)
-- t.used_at dolu, diğer her durum → YENİDEN KULLANIM: aileyi iptal et (revoke_reason = 'reuse_detected'),
--                  security_event (high), COMMIT, 401
UPDATE identity.refresh_token SET used_at = now() WHERE id = $id AND used_at IS NULL;
INSERT INTO identity.refresh_token (family_id, token_hash, parent_id, expires_at) VALUES (…, $id, …);
-- UNIQUE (parent_id) ikinci ardılı yapısal olarak engeller
COMMIT;
```

#### 10.6 AI bütçe rezervasyonu (AI-03)

```sql
-- Örnek (açıklama amaçlı): kullanıcı ve global satır aynı transaction'da
INSERT INTO assistant.ai_budget_counter (day, actor_ref, calls, cost_micros, reserved_micros, updated_at)
VALUES ($day, $actor, 0, 0, 0, now()), ($day, '00000000-0000-0000-0000-000000000000', 0, 0, 0, now())
ON CONFLICT DO NOTHING;

UPDATE assistant.ai_budget_counter
   SET reserved_micros = reserved_micros + $reserve, calls = calls + 1, updated_at = now()
 WHERE day = $day AND actor_ref = $actor
   AND cost_micros + reserved_micros + $reserve <= $user_limit
RETURNING 1;   -- 0 satır → 429 (kullanıcı bütçesi)
-- aynısı global satır için ($global_limit); 0 satır → rollback, 503 + AI kapalı yolu
INSERT INTO assistant.ai_call_ledger (status = 'reserved', reserved_cost_micros = $reserve, …);
```

- Çağrı dönünce: defter satırı `ok`/`error` ve gerçek maliyet; sayaçta `reserved -= reserve`, `cost += gerçek`. Yarım kalan rezervasyon: `worker` 5 dakikada bir, 2 dakikadan eski `reserved` satırları `unknown` yapar ve rezervasyon tutarını maliyet sayar ([42-ai-architecture.md](42-ai-architecture.md) ile aynı kural).

#### 10.7 Yarış testleri (BUS-02; Doğrulanacak)

| Test | Beklenen |
| --- | --- |
| Aynı davetle `max_uses = 5` iken 50 eşzamanlı katılım | Tam 5 yeni üye; diğerleri `409` |
| 29 üyeli plana 10 eşzamanlı katılım | Tam 1 yeni üye |
| İki ortak organizatör aynı anda karar | Tek `trip_decision`; diğeri `409` |
| Karar anında 20 eşzamanlı oy | Karardan önce commit olan oylar sayılır; sonrakiler `409` |
| Aynı harcamaya iki eşzamanlı düzenleme | Biri başarılı, diğeri `409`; paylar her zaman dengeli |
| Aynı `Idempotency-Key` ile 20 eşzamanlı harcama | Tek harcama; diğerleri aynı yanıt ya da `409` |
| Aynı refresh token ile 2 eşzamanlı yenileme | İkisi de aynı ardılı alır; yeni dal yok (SES-M kararı; `apps/api/test/mobile-sessions.int.test.ts`) |
| Ardıl kullanıldıktan sonra eski refresh token | Yeniden kullanım → aile iptal, erişim token'ı hemen 401 |
| Aynı OTP koduna 10 eşzamanlı deneme | En fazla bir başarılı tüketim; deneme sayacı ≤ 5 |
| Misafir birleştirme sırasında oy | Birleştirme sonrası tek oy; `UNIQUE` ihlali yok |
| Aynı revizyona iki doğrulayıcı onayı | Tek `applied`; diğeri `409` |
| Aynı birleştirme isteğine iki cihazdan eşzamanlı onay | Tek birleştirme; ikinci istek `409` |
| Organizatörün kendi önerisini onaylaması (kaynak/hedef değilken) | CHECK ihlali → `403`/`422`; birleştirme yok |
| Aynı transfere eşzamanlı "Aldım" (alacaklı) ve "geri al" (borçlu) | Biri etkili; diğeri `409`; son durum `confirmed` ya da `cancelled` |
| Aynı cihaz bağlama koduyla iki eşzamanlı tüketim | Tek yeni oturum |

### Açık soru

- Karar anında kilit bekleyen oy isteği `409` mu almalı, yoksa "oylama kapandı" (`422`) mı? API dili [43-api.md](43-api.md) ile uyumlu seçilmeli.
- Plan oylamasında pusula düzeyi "en yeni kazanır" kuralı PRD §6.5'teki "daha yeni olan kalır" ifadesinin yorumudur; ürün onayı gerekir.

---

## 11. Inventory hold (stok tutma)

**MVP'de inventory hold YOKTUR.** **[Ertelenen faz, MVP'de uygulanmaz]** etiketi §11.3 için geçerlidir. Platform rezervasyon almaz, müsaitlik tutmaz, ödeme toplamaz (İL-02, İL-03; paylaşılan karar). Aşağıdaki §11.3 tasarımı **ertelenen fazın** referansıdır; **MVP'de uygulanmaz**, MVP şemasına tablo olarak eklenmez.

### Doğrulanmış

- PRD: platform içi rezervasyon ve ödeme MVP'de yok; bu özelliklerin ön koşulu A grubu seyahat acentası belgesi ya da belgeli bir acentayla sözleşme ve lisanslı ödeme kuruluşu entegrasyonudur (İL-02, İL-03; [30-prd.md](30-prd.md) §3).
- 7464 sayılı Kanun kapsamındaki kiralık konutlar yalnız A grubu acentalar aracılığıyla pazarlanabilir; 6493 md. 12 ve 13'e göre ödeme hizmeti izin almadan sunulamaz ([12-legal.md](12-legal.md) §4, §7).
- `EXCLUDE USING gist` ile aralık çakışması (`&&`) engellenebilir; skaler sütunları (`=`) GiST'te birleştirmek için `btree_gist` eklentisi gerekir; Range Types belgesi bu deseni `room WITH =, during WITH &&` örneğiyle gösterir (K-06, K-22).
- Range tiplerinde `daterange(başlangıç, bitiş, '[)')` yarı açık aralık "giriş günü dahil, çıkış günü hariç" anlamına gelir; ardışık konaklamalar çakışmaz; yerleşik `daterange` kanonik olarak `[)` biçimini kullanır (K-06).

### Varsayım

- Ertelenen fazda envanter, tesisin kendi kanal yöneticisinden ya da acenta sisteminden gelir; bizim veritabanımız envanterin kaynağı değil, tutma kayıtlarının tutarlılığını sağlar.

### Öneri

#### 11.1 MVP karşılığı: "fiyat ve plan dondurma"

| İhtiyaç | MVP'deki karşılık | Tablo |
| --- | --- | --- |
| Grup karar verirken "hangi plan, hangi fiyat" sorusunun cevabı değişmesin | Seçenek eklendiği andaki plan anlık görüntüsü | `trips.poll_option.plan_snapshot` |
| Kararın arkasındaki maliyet hesabı sabit kalsın | Karar sürümüne bağlı, değişmez maliyet satırı | `trips.cost_estimate` (yalnız `basis = 'decision'` saklanır) |
| Karar sonrası tesis bilgisi değişirse gruba söylensin | "Bilgiler değişti" rozeti | `poll_option.info_changed_at` |
| Tesise ulaşma | Doğrudan iletişim (WhatsApp/telefon/web) ya da affiliate yönlendirme | `outbound.outbound_link` |
| "Rezervasyonu kim yapıyor?" | Sorumlu üye | `trips.trip.booking_owner_member_id` |

- Bunlar **müsaitlik garantisi değildir**. Arayüz dili: "Fiyatlar tesisten şu tarihte alındı; müsaitliği tesise sorun." (İL-04).

#### 11.2 Ertelenen fazın ön koşulları **[HUKUK-UZMAN]**

- A grubu acenta belgesi ya da belgeli acentayla sözleşme; paket tur mevzuatı değerlendirmesi ([12-legal.md](12-legal.md)).
- Lisanslı ödeme kuruluşu ya da elektronik para kuruluşu entegrasyonu; platform müşteri fonunu **hiçbir zaman** tutmaz (6493; [12-legal.md](12-legal.md) §7).
- 6563 aracı hizmet sağlayıcı yükümlülükleri ve tevkifat ([12-legal.md](12-legal.md)).

#### 11.3 Ertelenen faz tasarımı (MVP'de uygulanmaz)

Ayrı şema: `booking`. Affiliate yönlendirme (`outbound`) ile platform içi rezervasyon (`booking`) ayrı modellerdir; birbirine FK vermez.

| Tablo | Amaç |
| --- | --- |
| `booking.inventory_unit` | Satılabilir fiziksel ünite (`catalog.unit` başına `count` kadar satır; `unit_seq`) |
| `booking.hold` | Geçici tutma: `held → confirmed | released | expired` |
| `booking.booking` | Onaylanmış rezervasyon (acenta/ödeme kuruluşu referansıyla) |
| `booking.payment_ref` | Ödeme kuruluşundaki işlem referansı; kart verisi yok |

```sql
-- Örnek (açıklama amaçlı) — ERTELENEN FAZ, MVP'DE UYGULANMAZ
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE booking.hold (
  id                uuid        NOT NULL DEFAULT uuidv7(),
  inventory_unit_id uuid        NOT NULL,
  stay              daterange   NOT NULL,           -- '[giriş, çıkış)'
  trip_id           uuid,
  status            text        NOT NULL DEFAULT 'held',
  expires_at        timestamptz NOT NULL,           -- oluşturma + ~15 dk
  idempotency_key   text        NOT NULL,
  created_by_user_id uuid       NOT NULL,
  confirmed_at      timestamptz,
  released_at       timestamptz,
  payment_ref_id    uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  version           integer     NOT NULL DEFAULT 1,
  CONSTRAINT hold_pk PRIMARY KEY (id),
  CONSTRAINT hold_status_ck CHECK (status IN ('held','confirmed','released','expired')),
  CONSTRAINT hold_stay_ck CHECK (lower(stay) < upper(stay) AND NOT lower_inf(stay) AND NOT upper_inf(stay)),
  CONSTRAINT hold_idem_uq UNIQUE (created_by_user_id, idempotency_key),
  CONSTRAINT hold_no_double_booking EXCLUDE USING gist (
    inventory_unit_id WITH =,
    stay              WITH &&
  ) WHERE (status IN ('held','confirmed'))
);
CREATE INDEX hold_expiry_ix ON booking.hold (expires_at) WHERE status = 'held';
```

- **Çift rezervasyon:** `EXCLUDE` kısıtı aynı ünitede çakışan iki etkin tutmayı veritabanında engeller; ikinci ekleme `23P01` (exclusion_violation) alır → `409`.
- **Süresi dolan tutma:** `expires_at` geçen tutma hâlâ `held` görünürse yeni tutmayı engeller. İki katmanlı çözüm: (1) süpürme işi dakikada bir `held → expired`; (2) yeni tutma transaction'ı önce aynı ünite ve aralıkta `status = 'held' AND expires_at < now()` olanları `expired` yapar, sonra ekler.
- **Idempotent onay:** `UPDATE booking.hold SET status = 'confirmed', confirmed_at = now(), payment_ref_id = $p WHERE id = $1 AND status = 'held' AND expires_at > now() RETURNING id`. 0 satır → kayıt `confirmed` ve aynı `payment_ref_id` ise aynı yanıt; değilse `409`. Ödeme kuruluşunun webhook'u da aynı koşullu güncellemeyi kullanır (`processed_event` ile tüketici idempotency'si).
- **Alternatif (gecelik sayaç):** Aynı tipte çok ünite varsa (ör. 20 çadır yeri) `booking.night_inventory (unit_id, night, capacity, held, confirmed)` ve `CHECK (held + confirmed <= capacity)` ile koşullu `UPDATE`. Hangi modelin seçileceği envanter kaynağına bağlı.
- **Ödeme sınırı:** Para akışı yalnız lisanslı kuruluşta; bizim veritabanımızda yalnız referans ve durum. Kart verisi hiçbir tabloda yok **[HUKUK-UZMAN]**.

### Açık soru

- Ertelenen fazda envanterin kaynağı ne olacak: tesisin kanal yöneticisi mi, acenta sistemi mi, elle mi? Bu cevap §11.3'teki iki modelden birini seçer.
- Tutma süresi (15 dakika varsayıldı) ödeme kuruluşunun 3-D Secure akış süresine göre ayarlanmalı (doğrulanamadı).

---
## 12. Outbox ve olaylar

### Doğrulanmış

- Paylaşılan karar: modüller arası eşzamansız iletişim PostgreSQL transactional outbox → BullMQ (Redis) ile yapılır; Elasticsearch ya da ayrı mesaj kuyruğu yok ([40-architecture.md](40-architecture.md)).
- BullMQ'da var olan bir iş kimliğiyle (`jobId`) eklenen iş yok sayılır; aynı kimlik, eski iş kuyruktan silindikten sonra yeniden kullanılabilir (K-18).
- `FOR UPDATE SKIP LOCKED` kilitli satırları atlar ve kuyruk benzeri tablolarda birden çok tüketicinin çakışmasını önler (K-24).
- BUS-05 (P0): worker'da iş yürütülürken güncel yetki kontrol edilir, aynı işin tekrar teslimi çift yan etki üretmez (red-team kataloğu, erişim: 11.12.2026).

### Varsayım

- Teslim garantisi "en az bir kez"dir; "tam bir kez" teslim hedeflenmez, tüketici idempotency'siyle etkisi tek kez uygulanır.
- Olay hacmi pilot ölçeğinde dakikada birkaç yüzü geçmez; tek aktarıcı (relay) süreci yeterli.

### Öneri

#### 12.1 Yayın garantisi

1. İş transaction'ı, durum değişikliğiyle **aynı transaction'da** `platform.outbox`'a satır ekler. Commit olmazsa olay da yoktur; commit olursa olay kaybolmaz.
2. Aktarıcı (`worker` içinde) döngüde:
   ```sql
   -- Örnek (açıklama amaçlı)
   BEGIN;
   SELECT id, event_type, payload, metadata FROM platform.outbox
    WHERE published_at IS NULL AND available_at <= now()
    ORDER BY available_at, id
    LIMIT 100
    FOR UPDATE SKIP LOCKED;
   -- her satır için: BullMQ.add(queue, payload, { jobId: outbox.id })
   UPDATE platform.outbox SET published_at = now(), publish_attempts = publish_attempts + 1 WHERE id = ANY($ids);
   COMMIT;
   ```
3. Redis'e ekleme başarılı, commit başarısız olursa satır yeniden yayınlanır; `jobId = outbox.id` olduğu için BullMQ ikinci eklemeyi yok sayar (K-18). İş tamamlanıp silindikten sonra gelen tekrar ise tüketici idempotency'sine (`processed_event`) takılır.
4. Yayınlanmış satırlar 7 gün sonra silinir. Yayınlanamayan satır 10 denemeden sonra alarm üretir (LOG-04).

#### 12.2 Tüketici idempotency'si

```sql
-- Örnek (açıklama amaçlı): tüketici, yan etkisiyle aynı transaction'da
BEGIN;
INSERT INTO platform.processed_event (consumer, event_id, processed_at)
VALUES ('notifications.trip_decided', $event_id, now())
ON CONFLICT DO NOTHING
RETURNING 1;
-- 0 satır → zaten işlenmiş, COMMIT ve çık
-- 1 satır → yan etkiyi uygula (ör. notification INSERT … dedupe_key = event_id || ':' || recipient)
COMMIT;
```

- Veritabanı dışı yan etkiler (e-posta, push) doğrudan tüketicide değil, `notifications.email_outbox` gibi ikinci bir outbox'a yazılarak yapılır; gönderim işi `dedupe_key` ile tekilleşir.
- Tüketici yetkiyi olay anındaki değil **güncel** duruma göre kontrol eder (BUS-05): ör. `trip.decided` bildirimi üretirken üyeliği `removed_at IS NULL` ile yeniden okur.

#### 12.3 Olay kataloğu

Yük (payload) yalnız kimlik ve durum alanı taşır; ad, e-posta, IBAN, koordinat, serbest metin taşımaz (LOG-02).

| Olay | Üreten modül | Yük alanları | Tüketiciler |
| --- | --- | --- | --- |
| `user.registered` | identity | `userId`, `signupVia` | notifications (hoş geldin) |
| `user.deletion_requested` | identity | `userId`, `effectiveAt` | notifications |
| `user.deleted` | identity | `deletionRequestId` (kullanıcı kimliği yok) | trips, ledger, radar, assistant, outbound, notifications (anonimleştirme adımları) |
| `guest.upgraded` | trips | `tripId`, `memberId`, `userId` | notifications, analitik |
| `place.published` | catalog | `placeId`, `regionId`, `version` | geo (önbellek ısıtma), trips (karardaki tesis geri geldi; GRP-08 AC3); 2. fazda gömme |
| `place.unpublished` | catalog | `placeId`, `reason` | radar, trips (karardaki tesis; GRP-08 AC3); 2. fazda gömme silme |
| `place.updated` | catalog | `placeId`, `version`, `changedFields[]` | trips ("Bilgiler değişti" rozeti) |
| `place.location_changed` | catalog | `placeId` | geo (sürüş önbelleği geçersiz kılma) |
| `license.verified` | catalog | `licenseId`, `placeId` | catalog (görev kapatma) |
| `license.expiring` | catalog | `licenseId`, `placeId`, `expiresAt` | catalog (tazelik görevi), admin bildirimi |
| `license.expired` | catalog | `licenseId`, `placeId` | admin bildirimi |
| `price.observed` | catalog | `placeId`, `observationId` | — (güncel maliyet her istekte hesaplandığı için tüketici gerekmez; metrik) |
| `report.created` | catalog | `reportId`, `priority` | `report-alert` (yalnız belge sorunu, p1; ADM-06) |
| `report.official_received` | catalog | `reportId`, `slaDueAt` | `report-alert`; 12. ve 20. saat uyarısı `report-sla-watch` süpürmesiyle (ADM-06 AC3) |
| `report.closed` | catalog | `reportId` | `notify-fanout`: bildiren üyeye uygulama içi sonuç (0078; G-05) |
| `trip.created` | trips | `tripId` | — (metrik) |
| `trip.status_changed` | trips | `tripId`, `from`, `to` | notifications |
| `trip.decided` | trips | `tripId`, `decisionId`, `differsFromWinner` | notifications, trips (program aktarımı önerisi) |
| `trip.place_unlisted` | trips (worker) | `tripId`, `decisionId`, `placeId` | notifications (organizatöre "Tesis artık listelenmiyor"; GRP-08 AC3) |
| `trip.place_relisted` | trips (worker) | `tripId`, `decisionId`, `placeId` | notifications (organizatöre "Tesis yeniden yayında") |
| `trip.reopened` | trips | `tripId`, `decisionId` | notifications |
| `trip.booking_deadline` | trips (zamanlı) | `tripId`, `decisionId`, `kind` (`deposit` \| `cancellation`), `dueOn` | notifications (rezervasyon sorumlusuna, yoksa organizatörlere; GRP-16 AC3) |
| `trip.nature_alert` | trips (zamanlı) | `tripId`, `decisionId`, `alertId` | notifications (bütün üyelere; WX-02 AC4) |
| `trip.completed` | trips | `tripId` | notifications (hesaplaşma hatırlatması) |
| `trip.cancelled` | trips | `tripId` | notifications |
| `trip.archived` | trips | `tripId`, `openTransferCount` | notifications (açık transfer uyarısı, LED-03 AC4), analitik |
| `member.joined` | trips | `tripId`, `memberId`, `role` | notifications |
| `member.removed` | trips | `tripId`, `memberId`, `removalKind` | identity (oturum iptali yedeği), notifications |
| `member.merge_requested` | trips | `tripId`, `requestId` | `notify-fanout`: önerenden başka iki tarafa onay isteği (0090) |
| `member.merge_rejected` | trips | `tripId`, `requestId` | notifications (önerene) |
| `member.merged` | trips | `tripId`, `requestId`, `fromMemberId`, `toMemberId` | notifications, identity (kaynak oturum iptali yedeği) |
| `poll.opened` | trips | `tripId`, `pollId`, `type` | notifications |
| `poll.closing_soon` | trips (zamanlı) | `tripId`, `pollId`, `closesAt` | notifications |
| `poll.closed` | trips | `tripId`, `pollId`, `closedBy` | notifications |
| `invite.revoked` | trips | `tripId`, `inviteId` | — (metrik) |
| `expense.added` | ledger | `tripId`, `expenseId` | notifications |
| `expense.updated` | ledger | `tripId`, `expenseId`, `version` | notifications (bölüşüme dahil üyelere, LED-01 AC5), analitik |
| `expense.deleted` | ledger | `tripId`, `expenseId` | notifications |
| `transfer.marked_sent` | ledger | `tripId`, `transferId` | notifications (alacaklıya) |
| `transfer.confirmed` | ledger | `tripId`, `transferId` | notifications |
| `transfer.disputed` | ledger | `tripId`, `transferId` | notifications (borçluya), analitik |
| `transfer.cancelled` | ledger | `tripId`, `transferId`, `cancelReason` | notifications (alacaklıya) |
| `media.uploaded` | media | `mediaId` | media (tarama işi) |
| `media.scanned` | media | `mediaId`, `state` | catalog (fotoğraf bağlama) |
| `flag.changed` | platform | `key`, `version` | bütün süreçler (yerel önbellek yenileme) |
| `setting.changed` | platform | `key`, `version` | bütün süreçler |
| `ranking.activated` | radar | `version` | radar (önbellek temizleme) |
| `email.queued` | notifications | `emailOutboxId`, `category` | notifications (`email-send` kuyruğu; 40 §12.2) |
| `sms.queued` | notifications (0066) | `smsOutboxId` | notifications (`sms-send` kuyruğu; 40 §12.2) |

- Olay adı biçimi `<varlık>.<geçmiş zaman fiili>`; şema sürümü `event_version`. Geriye uyumsuz değişiklikte yeni sürüm, eski tüketiciler bir sürüm boyunca desteklenir.

#### 12.4 Analitik olaylar (ürün ölçümü)

Alan olayları (§12.3) iş akışını taşır; analitik olaylar (PRD §13 olay sözlüğü, `snake_case`) ölçüm içindir ve **rızaya bağlıdır**. Analitik olay kişisel veri taşımaz: plan adı, üye adı, serbest metin yok ([30-prd.md](30-prd.md) §13). Rıza yoksa yalnız kullanıcıya bağlanmayan günlük sayaç tutulur (`platform.analytics_counter`).

| Analitik olay (PRD) | Kaynak | Üretim yolu | Alanlar |
| --- | --- | --- | --- |
| `expense_edited` | `expense.updated` | Outbox tüketicisi `analytics.forwarder` | `tripId`, `category`, `splitType` |
| `transfer_disputed` | `transfer.disputed` | `analytics.forwarder` | `tripId` |
| `trip_archived` | `trip.archived` | `analytics.forwarder` | `tripId`, `openTransferCount` |
| `guest_upgraded` | `guest.upgraded` | `analytics.forwarder` | `tripId` |
| `cost_estimate_viewed` | Okuma; alan olayı yok | API, yanıt döndükten sonra eşzamansız | `tripId`, `basis` (`live` \| `decision`) |
| Diğer sözlük olayları (`trip_decided`, `expense_added`, `transfer_marked_sent`, `transfer_confirmed` …) | İlgili alan olayı | `analytics.forwarder` | Kimlik ve sayısal alanlar |

- `analytics.forwarder`, olay anındaki aktörün analitik rızasını `identity.v_consent_current`'tan okur. Rıza varsa olayı analitik aracına gönderir (araç [40-architecture.md](40-architecture.md)'de seçilecek); yoksa yalnız `platform.analytics_counter` artırılır. Kullanıcı kimliği gönderilmez; gerekiyorsa `ai_actor_ref` benzeri ayrı bir takma kimlik kullanılır (Açık soru).
- `cost_estimate_viewed` bir okuma olduğundan outbox'a yazılmaz (okuma isteği yazma transaction'ı açmaz). Kaybolması kabul edilebilir; ölçüm metriğidir.
- `processed_event` tüketici idempotency'si analitik yönlendirmede de geçerlidir; aynı alan olayı iki analitik olay üretmez.
- **Uygulama notu (17.12.2026, PLT-01):** Outbox tüketicisi (`analytics.forwarder`) kurulmadı; olaylar api'de, yanıt gönderildikten sonra yazılır. Nedenler: outbox satırı aktör taşımıyor (rıza kararı aktöre bağlı), okuma olayları (`plan_viewed`, `invite_opened`, `cost_estimate_viewed`) alan olayı üretmiyor ve kapalı betada dış analitik aracı yok. Tekrar oynatılan idempotent yanıt (`Idempotent-Replayed`) ve hata yanıtı olay üretmez; aynı istekte aynı olay bir kez sayılır. Bedeli: yanıt gönderildikten sonra süreç düşerse olay kaybolur (ölçüm metriği, kabul).
  - Bağlanan olaylar (21): `radar_search_submitted`, `plan_viewed`, `trip_created`, `invite_link_created`, `invite_opened`, `trip_joined` (`as=user|guest`; zaten üye sayılmaz), `rsvp_set` (`rsvp=`), `vote_cast` (`poll=date|plan`), `trip_decided`, `trip_reopened`, `itinerary_item_added`, `expense_added` ve `expense_edited` (`category=`), `transfer_marked_sent`, `transfer_confirmed`, `transfer_disputed`, `trip_archived`, `guest_upgraded` (`outcome=linked|merged`), `cost_estimate_viewed` (`basis=`), `outbound_clicked` (`surface=`), `report_submitted` (`reason=`).
  - Bağlanmayanlar: `plan_reason_expanded` istemci etkileşimi (web/mobil diliminde istemci olay ucu gerekir); `ai_parse_used` ve `ai_parse_corrected` AI diliminde.
  - Misafir ve anonim aktörde yalnız sayaç artar (rıza kaydı kullanıcıya bağlı). Misafir katılımında aktör isteğin başındaki anonim kimliktir.
  - `outbound_click.user_id` ve `trip_id` sütunları kapalı kaldı: rızalı tıklama `outbound_clicked` olayına takma kimlikle bağlanır. Redirect token'ı plan taşımadığı için "karar başına dış tıklama" metriği henüz hesaplanamaz (Açık soru).
  - Testler: `packages/db/test/migrations.int.test.ts` (analitik), `apps/api/test/analytics.int.test.ts`, `apps/api/test/unit/analytics.unit.test.ts`; yeniden açma, arşiv ve dış tıklama sayaçları ilgili testlerde.
- **Uygulama notu (11.12.2026, `0005_outbox_and_email.sql`):**
  - Tablolar: `platform.outbox`, `platform.processed_event`, `notifications.email_outbox`, `notifications.email_suppression`. Outbox'a `available_at` sütunu eklendi (gecikmeli olay ve bozuk olayı erteleme için); röle `ORDER BY available_at, id` okur.
  - Olay şemaları şimdilik kod içinde: `apps/api/src/platform/events.ts` (JSON Schema 2020-12, Ajv strict). Kayıtta olmayan ya da yükü uymayan olay yazılamaz (transaction geri alınır). Birim test her olayda `additionalProperties: false`, yasak alan adı (e-posta, ad, kod, token, IP…) olmadığını ve her metin alanının desen ya da sabit kümeyle sınırlı olduğunu zorlar.
  - Kataloğa eklenen ilk olay `email.queued`. Diğer olaylar ilgili modüller yazıldıkça eklenecek.
  - `processed_event` tablosu hazır ama henüz kullanan tüketici yok. `email-send`, tekrar teslimi satırdaki koşullu durum geçişiyle (`pending/failed/sending → sent`) tekilleştirir.
  - Giriş kodu e-postası: kod `email_outbox`'ta zarf şifreli durur (satır başına DEK, AES-256-GCM; KEK sırdan HKDF-SHA256 ile türetilir; ilişkili veri satır kimliği ve şablon). Gönderim, süre dolumu, bastırma ya da anahtar sürümü uyuşmazlığında gizli yük aynı güncellemede silinir. CHECK kısıtı son durumdaki satırda gizli yük bırakmaz.
  - Testler: `apps/api/test/worker.int.test.ts`, `packages/db/test/migrations.int.test.ts`.

### Açık soru

- Olay şemalarının (JSON Schema) nerede tutulacağı: [43-api.md](43-api.md) ile ortak sözleşme deposu mu, kod içi tipler mi?
- `user.deleted` olayının tüketici adımları tamamlanmadan bir tüketici kalıcı olarak başarısız olursa saga nasıl tamamlanır? Öneri: `identity.deletion_request.steps` izler, 24 saatte tamamlanmayan adım alarm üretir.

---

## 13. Şifreleme ve sırlar

### Doğrulanmış

- OWASP Cryptographic Storage Cheat Sheet: veri şifreleme anahtarı (DEK) ile anahtar şifreleme anahtarı (KEK) ayrılır ve KEK, DEK'ten ayrı yerde saklanır; AES en az 128 bit, mümkünse 256 bit; kimlik doğrulamalı modlar (GCM, CCM) önce tercih edilir; anahtar ele geçirilmesi, kriptoperiyodun dolması ve mod sınırlarına yaklaşılması rotasyon tetikleyicisidir; anahtarlar şifreli veriyle aynı yerde tutulmaz (K-16).
- KEY-02 (P0) sır dağıtımı ve erişim sınırı; KEY-03 (P0) planlı ve acil anahtar rotasyonu, anahtar sürümü ve iptal; KEY-01 (P0) güvensiz ayarla başlamayı engelleme (red-team kataloğu, erişim: 11.12.2026).
- PRD: IBAN uygulama düzeyinde şifreli, maskeli gösterilir, yalnız borçlulara görünür (LED-04 AC2–AC5); token'lar en az 128 bit ve yalnız SHA-256 hash'i saklanır (Ek A.7); kanıt medyası özel önekte (ADM-02, ADM-03) ([30-prd.md](30-prd.md)).

### Varsayım

- Barındırma sağlayıcısı yönetilen bir KMS ya da HSM destekli anahtar hizmeti sunuyor. Türkiye'de veri yerleşimi şartıyla (NFR-09) uyumlu bir KMS seçeneği doğrulanmadı ([40-architecture.md](40-architecture.md)).
- Disk ve yedek şifrelemesi (at-rest) sağlayıcı düzeyinde açık; bu bölüm onun **üstündeki** uygulama düzeyi şifrelemeyi anlatır.

### Öneri

#### 13.1 Veri sınıfına göre koruma

| Veri | Yöntem | Anahtar | Tablo |
| --- | --- | --- | --- |
| IBAN | Zarf şifreleme, AES-256-GCM | Satır başına DEK; DEK KMS KEK ile sarılı | `ledger.payout_info` |
| Giriş kodu e-postası (gönderilene kadar) | Zarf şifreleme | Aynı desen, ayrı KEK | `notifications.email_outbox.secret_*` |
| Hassas idempotency yanıtı (davet URL'i) | Zarf şifreleme | Ayrı KEK | `platform.idempotency_key.response_body_ciphertext` |
| Oturum, refresh, davet, paylaşım, dışa aktarma token'ları (≥ 256 bit) | SHA-256 hash | — | `identity.*`, `trips.trip_invite`, `radar.plan_share` |
| OTP kodu, beta davet kodu (düşük entropi) | HMAC-SHA256 + pepper | Pepper sır yöneticisinde, `pepper_version` | `identity.otp_challenge`, `identity.beta_invite` |
| Hız sınırı anahtarları (IP, e-posta) | HMAC-SHA256 | Ayrı pepper | `catalog.report.reporter_rate_key`, `notifications.email_suppression` |
| Kanıt ve hak belgeleri | Özel önek, kısa ömürlü imzalı URL, yalnız `ops_verifier`/`admin` | Depolama sağlayıcısı şifrelemesi | `media.media` |
| Push cihaz token'ı | Düz (gönderim için gerekli), erişim kısıtlı | — | `notifications.device_token` |

#### 13.2 IBAN zarf şifreleme akışı

1. Kaydetme: API, IBAN'ı mod-97 ile doğrular; yeni 256 bit DEK üretir; `AES-256-GCM(DEK, nonce = 12 bayt rastgele, AAD = "ledger.payout_info:" ‖ user_id ‖ ":" ‖ key_version)` ile şifreler; DEK'i KMS'te KEK ile sarar; `iban_ciphertext`, `iban_nonce`, `wrapped_dek`, `kek_key_id`, `key_version`, `iban_last4` yazılır. Düz IBAN ve düz DEK bellekte işlem sonunda silinir.
2. Okuma: Yalnız `GET /v1/trips/{tripId}/members/{memberId}/payout-info` yolu, çağıran üye o alacaklıya **borçluysa** (LED-04 AC3) KMS'ten DEK açar; yanıt `Cache-Control: no-store` (DAT-03). Her açma `audit_log`'a (`ledger.payout_info.reveal`) yazılır; IBAN değeri yazılmaz.
3. AAD, şifreli metnin başka kullanıcının satırına kopyalanmasını tespit eder (çözme başarısız olur).

#### 13.3 Rotasyon (KEY-03)

| Tür | Tetikleyici | Adım |
| --- | --- | --- |
| Planlı KEK rotasyonu | Yıllık (Varsayım) | KMS'te yeni KEK sürümü; arka plan işi `wrapped_dek`'leri yeni KEK ile yeniden sarar (`key_version + 1`); şifreli IBAN değişmez |
| Acil KEK rotasyonu | Sızıntı şüphesi | Eski KEK'i devre dışı bırak; bütün satırları yeniden sar; ilgili oturumları iptal et; olay kaydı |
| DEK yenileme | IBAN güncellendiğinde | Her kayıtta yeni DEK ve yeni nonce |
| Pepper rotasyonu | Yıllık ya da sızıntı | `pepper_version + 1`; OTP ve beta kodu kısa ömürlü olduğu için eski sürüm süre dolunca kalkar; hız sınırı anahtarları yeniden hesaplanmaz, yeni pencereyle başlar |
| Oturum token'ları | Sızıntı | Hash'ler geri döndürülemez; ilgili `session`/`refresh_token_family` satırları iptal edilir |

#### 13.4 Sırlar veritabanında yok (KEY-02)

- Veritabanı bağlantı parolaları, KMS kimlik bilgileri, partner API anahtarları, OIDC istemci sırları, pepper'lar ve imza anahtarları **hiçbir tabloda** tutulmaz; sır yöneticisinden çalışma zamanında okunur.
- Uygulama başlangıçta zorunlu sırların varlığını ve varsayılan/test değeri olmadığını kontrol eder (KEY-01). Üretim veritabanında `is_synthetic = true` satır varsa başlangıç reddedilir (§18).

### Açık soru

- Türkiye'de veri yerleşimine uygun yönetilen KMS seçeneği var mı? Yoksa HSM'siz yazılım tabanlı anahtar yönetimi ve onun riski **[HUKUK-UZMAN]** (NFR-09).
- Misafir üyenin isteğe bağlı e-postası da şifrelenmeli mi? (§3 Açık soru ile aynı.)

---

## 14. Denetim kaydı (audit log)

### Doğrulanmış

- PRD ADM-07: admin değişiklikleri kim, ne zaman, ne yaptı ve önceki/sonraki değerle kaydedilir; kayıt 2 yıl saklanır; değiştirilemez ve silinemez; kişisel veri maskelenir ([30-prd.md](30-prd.md)).
- LOG-01 (P0): zaman, correlation_id, güvenilir aktör/tenant, eylem, nesne ve karar nedeni; peer ile beyan edilen IP ayrı tutulur. LOG-02 (P0): sır ve kişisel veri log'a girmez. LOG-03 (P1): log yazma, okuma ve silme yetkileri ayrılır; uygun değişmezlik ya da ayrı güvenlik deposu; şifreleme tek başına bütünlük sayılmaz (red-team kataloğu, erişim: 11.12.2026).
- Bölümlü tabloda bölümü `DROP` ya da `DETACH` etmek toplu `DELETE`'ten çok daha hızlıdır ve `VACUUM` yükü yaratmaz; `DETACH PARTITION … CONCURRENTLY` daha hafif kilitle çalışır; benzersiz ve birincil anahtarlar bölüm anahtarını içermelidir; uygun bölüm yoksa ekleme hata verir (K-08).

### Varsayım

- Admin işlem hacmi günde birkaç yüz satır; kullanıcı tarafı denetim kayıtları (harcama silme, rol değişikliği, karar) günde birkaç bin satır. Aylık bölüm küçük kalır.

### Öneri

#### 14.1 Ne kaydedilir

| Kaynak | Örnek eylemler |
| --- | --- |
| Admin | `catalog.place.publish`, `catalog.place.unpublish`, `catalog.license.verify`, `catalog.revision.approve`, `identity.admin_role.grant`, `platform.flag.update`, `radar.ranking.activate`, `trips.support.unmasked_view`, `outbound.allowed_domain.request`, `.add`, `.reject`, `.withdraw`, `.revoke`, `outbound.partner.create`, `.update`, `outbound.link.create`, `.update`, `.delete`, `research.rule.create`, `.update`, `.delete`, `.run`, `research.candidate.reject`, `.restore`, `.convert` |
| Kullanıcı (plan kapsamlı) | `trips.trip.decide`, `trips.trip.reopen`, `trips.member.remove`, `trips.ownership.transfer`, `trips.invite.revoke`, `ledger.expense.delete`, `ledger.payout_info.reveal` |
| Sistem/worker | `catalog.license.expire`, `catalog.place.suspend`, `trips.trip.complete`, `retention.*`, `identity.user.purge` |

- Okuma işlemleri genel olarak kaydedilmez; istisnalar: maskesiz destek görünümü, IBAN gösterimi, kanıt medyası görüntüleme, dışa aktarma indirme.

#### 14.2 Maskeleme kuralları (LOG-02)

| Alan | `before`/`after` içinde |
| --- | --- |
| E-posta | `a***@d***.com` |
| IBAN | Hiç yazılmaz; yalnız `last4` |
| Token, kod, hash | Hiç yazılmaz |
| Belge sahibi unvanı | İlk harf + `***` |
| Koordinat | Yalnız "değişti" bayrağı; değer yok |
| Serbest metin (açıklama, not) | Uzunluk ve SHA-256 özeti; metin yok |
| Durum, sürüm, kimlik, tutar | Açık |

- Maskeleme uygulamada, yazmadan önce yapılır; veritabanına maskesiz veri hiç girmez.

#### 14.3 Değişmezlik

- `app_api`, `app_admin`, `app_worker` rolleri `platform.audit_log` ve `platform.security_event` üzerinde yalnız `INSERT` alır; `SELECT` yalnız `app_admin`'e ve maskeli görünüm üzerinden verilir; `UPDATE`, `DELETE`, `TRUNCATE` hiçbir uygulama rolüne verilmez (§16).
- Ek koruma: `BEFORE UPDATE OR DELETE` trigger'ı her zaman hata verir (`migrator` dahil; bölüm düşürme `DROP`/`DETACH` olduğu için etkilenmez).
- **Uygulama notu (11.12.2026):** `TRUNCATE` tetikleyicisi bölümlere kopyalanmadığı için bölüm oluşturan fonksiyon (`platform.ensure_monthly_partitions`) her bölüme ayrıca `BEFORE TRUNCATE` tetikleyicisi ekler. Sahip rolle bölüme doğrudan `TRUNCATE` denemesi de reddedilir (`packages/db/test/migrations.int.test.ts`).
- **Uygulama notu (25.12.2026, ADM-12; migration `0082_integration_state_security_view.sql`):** panel güvenlik olaylarını `platform.v_admin_security_event` görünümünden okur. IPv4'ün son parçası ve IPv6'nın ilk üç grubundan sonrası maskelidir; `subject_hmac` yerine `subject_key` (özetin 16 karakterlik özeti) döner, adrese geri dönülemez. Tür ve önem için iki indeks eklendi. Aynı geçiş `platform.integration_state` tablosunu kurar: süreç kopyası ve bağlantı başına bir satır (`provider`, `mode`, `breaker`, `failures`, `last_ok_at`, `last_error_at`, `last_error_code`, `reported_at`). Her rol yalnız kendi sarmalayıcı fonksiyonuyla yazar, servis adı fonksiyonda sabittir; adres, anahtar ve hata metni yoktur; gelecekteki an kısılır; 30 gündür yazmayan kopyanın satırları silinir. Test: `migrations.int.test.ts` (0082).
- **Uygulama notu (12.12.2026):** Bölüm bakımı worker'da günlük `partition-maintenance` işiyle çalışır (03:15, Europe/Istanbul): üç tabloda (`audit_log`, `security_event`, `outbound_click`) bu ay ve sonraki 3 ay hazır tutulur. Saklama süresi dolan bölümün düşürülmesi (`drop_expired_partitions`) saklama işiyle gelecek; o zamana kadar bölümler birikir. Test: `apps/api/test/worker.int.test.ts` (eksik bölüm yeniden açılır, ikinci çalıştırma değişiklik yapmaz).
- Bütünlük zinciri (Should): günlük iş, önceki günün satırlarının sıralı SHA-256 özetini (`digest_n = SHA-256(digest_{n-1} ‖ satırlar)`) hesaplar ve veritabanı dışındaki ayrı bir depoya (ör. nesne kilitli bucket) yazar. Böylece veritabanı yöneticisi düzeyindeki bir değişiklik de tespit edilebilir (LOG-03).

#### 14.4 Bölümleme ve saklama

```sql
-- Örnek (açıklama amaçlı)
CREATE TABLE platform.audit_log (
  occurred_at timestamptz NOT NULL,
  id          uuid        NOT NULL DEFAULT uuidv7(),
  actor_kind  text        NOT NULL,
  actor_id    uuid,
  actor_roles text[],
  action      text        NOT NULL,
  object_type text        NOT NULL,
  object_id   uuid,
  trip_id     uuid,
  outcome     text        NOT NULL,
  reason      text,
  before      jsonb,
  after       jsonb,
  request_id  text,
  correlation_id text,
  peer_ip     inet,
  declared_ip inet,
  user_agent_family text,
  CONSTRAINT audit_log_pk PRIMARY KEY (occurred_at, id),
  CONSTRAINT audit_log_outcome_ck CHECK (outcome IN ('success','denied','failed'))
) PARTITION BY RANGE (occurred_at);

CREATE TABLE platform.audit_log_2027_01 PARTITION OF platform.audit_log
  FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2027-02-01 00:00:00+00');

REVOKE ALL ON platform.audit_log FROM PUBLIC;
GRANT INSERT ON platform.audit_log TO app_api, app_admin, app_worker;
```

- Bölüm bakım işi (`worker`, günlük): önümüzdeki 3 ayın bölümlerini önceden oluşturur (eksik bölüm yazmayı durdurur; K-08). Varsayılan (`DEFAULT`) bölüm kullanılmaz; eksik bölüm alarm üretir.
- Saklama: 24 aydan eski bölüm önce `DETACH PARTITION … CONCURRENTLY`, sonra `DROP`. Silme `platform.retention_run`'a yazılır.
- `security_event` aynı desenle; saklama 2 yıl (§15).

### Açık soru

- Audit yazılamazsa (ör. bölüm eksik) kritik admin işlemi durdurulmalı mı? Öneri: evet, denetim kaydı aynı transaction'da olduğu için işlem başarısız olur (LOG-05 kararı).
- Bütünlük özetinin yazılacağı ayrı depo ve erişim modeli [40-architecture.md](40-architecture.md) ile belirlenmeli.

---

## 15. Saklama ve silme

### Doğrulanmış

- PRD NFR-10 saklama süreleri: Radar araması 30 gün; dış tıklama 13 ay (anonim); grup planı tamamlanmadan sonra 24 ay (30 gün önce bildirim); misafir verisi planla birlikte; AI maliyet defteri 24 ay (anonim); denetim kaydı 2 yıl; yedek 35 gün **[HUKUK-UZMAN]** ([30-prd.md](30-prd.md)).
- PRD ACC-05: hesap silme talebinden sonra 14 gün geri alma; sonra kişisel veri silinir; grup planlarındaki ad "Silinmiş üye" olur; harcama tutarları bakiye bütünlüğü için kalır; AI defteri kullanıcıdan ayrılır ([30-prd.md](30-prd.md)).
- Kişisel Verilerin Silinmesi, Yok Edilmesi veya Anonim Hale Getirilmesi Hakkında Yönetmelik: bütün silme, yok etme ve anonimleştirme işlemleri kayıt altına alınır ve kayıtlar diğer yükümlülükler hariç en az üç yıl saklanır (md. 7(3)); periyodik imha aralığı altı ayı geçemez (md. 11(2)); ilgili kişinin silme talebi en geç otuz gün içinde sonuçlandırılır (md. 12(1)(a)) (K-19).
- 5651 sayılı Kanun md. 5(3): yer sağlayıcı trafik bilgisini 1–2 yıl arasında saklar ([12-legal.md](12-legal.md) §10).
- DAT-05 (P1): silme ve anonimleştirme arama indeksi, blob, önbellek ve kuyruklara yayılır; geri yüklemeden sonra silme ve iptal kayıtları yeniden uygulanır (red-team kataloğu, erişim: 11.12.2026).

### Varsayım

- Saklama işleri günlük çalışır; bu, Yönetmelik md. 11(2)'deki "en fazla altı ay" periyodik imha sınırının çok altındadır.
- `security_event` için 2 yıl, 5651'deki üst sınırla hizalı varsayıldı **[HUKUK-UZMAN]**.
- Bildirim (90 gün), e-posta adresi (gönderimden 7 gün), plan paylaşımı (90 gün), dış tıklamada kullanıcı/plan bağı (90 gün) süreleri PRD'de yok; tasarım varsayımıdır.

### Öneri

#### 15.1 Tablo başına saklama ve iş

| Tablo | Süre | Yöntem | İş (sıklık) |
| --- | --- | --- | --- |
| `radar.radar_search`, `radar.plan_suggestion` | 30 gün | `DELETE … WHERE expires_at < now()` (kademeli `CASCADE`) | `retention.radar` (günlük, 1.000'lik gruplar) |
| `radar.plan_share` | 30 gün (spec; PLC-06) | `radar.purge_expired_shares` (`DELETE … WHERE expires_at < now()`, 1.000'lik gruplar) | `radar-retention` (günlük) |
| `outbound.outbound_click` | 13 ay; `user_id`/`trip_id` 90 gün | Bölüm düşürme; 90 günde `UPDATE … SET user_id = NULL, trip_id = NULL` | `data-retention` (saatlik; `partitions`, `outbound_click_anonymize`; 0057) |
| `assistant.ai_call_ledger` | 24 ay | Bölüm düşürme; `actor_ref` zaten takma ad | `data-retention` (`partitions`; 0057) |
| `assistant.ai_budget_counter` | 90 gün | `DELETE` | `data-retention` (0057) |
| `assistant.ai_eval_sample` | 30 gün | `DELETE … WHERE expires_at < now()` | `retention.assistant` (günlük) |
| `trips.*`, `ledger.*` | Tamamlanma, iptal ya da taslakta son kullanım + 24 ay; kayıtlı üye kalmadıysa + 30 gün | `trip.purge_after` dolunca plan ve bütün alt kayıtlar tek transaction'da silinir | `trip-lifecycle` (saatlik; 24 aydır kullanılmayan planı bulur, 30 gün önce `trip.purge_scheduled` bildirimi yazar), `trip-purge` (günlük, siler; arada kullanılan plan silinmez; 0093) |
| `trips.trip` (`archived` geçişi) | Tamamlanma + 90 gün | Durum geçişi (silme değil) | `trips.archive` (günlük) |
| `trips.member_merge_request` | Planla birlikte; `pending` olup süresi geçen `expired` olur | Durum geçişi | `trips.merge_expiry` (saatlik) |
| `geo.travel_time_cache` | 7 gün | `DELETE … WHERE expires_at < now()` | `data-retention` (0057) |
| `geo.isochrone_cache` | 7 gün | `DELETE … WHERE expires_at < now()` ve eski rota sürümü | `travel-matrix-prewarm` (0091) |
| `weather.forecast_cache` | 3 saat (OpenWeather satırı silinir; Open-Meteo üzerine yazılır) | `DELETE` | `retention.weather` (saatlik) |
| `identity.session`, `identity.admin_session` | Mutlak süre + 30 gün | `DELETE` | `data-retention` (0057; `admin_session` admin diliminde) |
| `identity.refresh_token*` | Aile iptali ya da süresi + 30 gün | `DELETE` (token zinciri aileyle) | `data-retention` (0057) |
| `identity.otp_challenge`, `identity.oidc_attempt` | Süre + 24 saat | `DELETE` | `data-retention` (saatlik; 0057) |
| `identity.admin_password_attempt` | Süre + 24 saat | `DELETE` | `data-retention` (saatlik; 0064) |
| `identity.admin_password_reset`, `identity.admin_registration` | Süre + 24 saat (kayıtta şifre özeti kayıt bitince silinir) | `DELETE` | `data-retention` (saatlik; 0065) |
| `identity.admin_phone_challenge` | Süre + 24 saat | `DELETE` | `data-retention` (saatlik; 0066) |
| `notifications.sms_outbox` | Son geçerlilik + 24 saat (numara satırla gider; gizli yük son durumda silinir) | `DELETE` | `data-retention` (saatlik; 0066) |
| `identity.device_link_code`, `ledger.ledger_export` | Süre + 24 saat | `DELETE` | `data-retention` (saatlik; 0057) |
| `identity.data_export_request` | Bağlantı 15 dakika; satır 30 gün; dosya saklanmaz (0042) | `DELETE` | `data-retention` (0057) |
| `identity.waitlist_entry` | Davet edildi ya da çıkarıldı + 12 ay; davet edilmezse 24 ay (Varsayım) | `DELETE` | `data-retention` (`waitlist_invited`: davet + 12 ay; 0057. `waitlist_removed`: çıkarılma + 12 ay; 0079. `waitlist_stale`: 24 ay; 0093) |
| `identity.marketing_unsubscribe_token` | Süre (1 yıl, Varsayım) + 30 gün | `DELETE` | `data-retention` (`marketing_unsubscribe_token`; 0058) |
| `identity.iys_case` | `consent_record` ile aynı | — | — (0087) |
| `notifications.push_delivery` | Bildirimle (90 gün) ya da cihaz kaydıyla birlikte | `ON DELETE CASCADE` | — (0087) |
| `radar.saved_search` | Kullanıcı silene ya da hesap kapanana kadar | Kullanıcının isteği; `ON DELETE CASCADE` | — (0088) |
| `catalog.place_question_count` | 365 gün | Yazan fonksiyon eski günleri siler | — (0088) |
| `identity.consent_record` | Hesap silinse de rıza ispatı için 3 yıl (Varsayım) **[HUKUK-UZMAN]** | `subject_id` takma kimlik olarak kalır; süre dolunca `DELETE`. Kayıtlı kişinin son kararı silinmez | `data-retention` (`consent_record`; 0093) |
| `catalog.report` | Kişinin bildirimi: açıklama, not ve kimlik çözüm + 12 ay; hız anahtarı 30 gün; resmî yazı 10 yıl **[HUKUK-UZMAN]** | `UPDATE … SET description = NULL …`; satır kalır | `data-retention` (`report_personal`; 0093) |
| `media.media` (kanıt) | Dayanak olmaktan çıkınca 24 ay; resmî yazı 10 yıl | Dosya silinir, satır ve özet kalır; erken silme yalnız yöneticiyle (`media.admin_erase_document`) | `data-retention` (`evidence_file`; 0093), `media-sweep` |
| `identity.deletion_request`, `platform.retention_run` | 3 yıl | `DELETE` | `data-retention` (`deletion_record`, `retention_record`; 0093) |
| `notifications.notification` | 90 gün (Varsayım) | `DELETE` | `data-retention` (0057) |
| `notifications.email_outbox` | Sonuçlanmadan (`closed_at`) itibaren adres 7 gün, satır 30 gün; gizli yük gönderimde | `UPDATE` + `DELETE` (yalnız `sent`, `suppressed`, `expired`) | `data-retention` (0057; başlangıç anı 0059); gizli yük `email-sweep` |
| `platform.idempotency_key` | 24 saat | `DELETE` | `data-retention` (0057) |
| `platform.outbox` | Yayın + 7 gün | `DELETE` | `data-retention` (0057) |
| `platform.processed_event` | 30 gün | `DELETE` | `data-retention` (0057) |
| `platform.analytics_counter` | 25 ay (Varsayım; yıllık karşılaştırma için) | `DELETE` | `analytics-retention` (günlük; PLT-01) |
| `platform.analytics_event` | 13 ay (Varsayım; dış tıklamayla aynı) ya da rıza geri alınana / hesap silme talebine kadar | `DELETE` | `analytics-retention` (günlük); geri almada api, aynı transaction |
| `platform.audit_log` | 24 ay | Bölüm düşürme | `data-retention` (`partitions`; 0057) |
| `platform.security_event` | 24 ay (Varsayım) **[HUKUK-UZMAN]** | Bölüm düşürme | `data-retention` (`partitions`; 0057) |
| `media.media` (`rejected`) | 30 gün | Karantina nesnesi + satır silinir | `retention.media` (günlük) |
| `catalog.*` | Süresiz (işletme verisi); arşivlenen tesisin iletişim kanalları arşiv + 12 ay. Dört göz kaydındaki kopya yayının kanıtı olarak kalır **[HUKUK-UZMAN]** | `DELETE` (üretilen bağlantıyla) | `data-retention` (`place_contact`; 0093) |
| Yedekler | 35 gün | Sağlayıcı yaşam döngüsü kuralı | §17 |

- Her iş `platform.retention_run`'a başlangıç, bitiş, etkilenen satır ve sonuç yazar (md. 7(3) kaydı).
- **Uygulama notu (18.12.2026, migration 0059; D5-03, D5-04, D5-08):** E-posta adresi ve satır süreleri oluşturma anından değil sonuçlanma anından (`closed_at`) sayılır: eski oluşturulup yeni gönderilen satır hemen anonimleşmez, yeniden denenecek satıra dokunulmaz. 0059 worker'ın `retention_step_0057` yetkisini aynı migration'da kaldırır; geri alma onu geri verir. İşleyici her grubu kendi transaction'ında, imha kaydıyla birlikte yazar (kayıt yazılamazsa grup geri alınır); iş süresi bütçesi her grubun `statement_timeout`'unu sınırlar, süre ya da iptal yeni grup açtırmaz ([40-architecture.md](40-architecture.md) §10).
- **Uygulama notu (18.12.2026, migration 0058):** 19. adım `marketing_unsubscribe_token`. 0057'nin adım fonksiyonu `platform.retention_step_0057` adıyla kalır ve yeni `platform.retention_step` öteki adımları ona iletir; worker eski fonksiyonu doğrudan çağıramaz.
- **Uygulama notu (18.12.2026, migration 0057):** Tablonun `retention.*` işleri tek saatlik `data-retention` kuyruğunda toplandı. Adım listesi `platform.retention_steps()`, adımın koşulu `platform.retention_step(adım, grup)` (migrator sahipli; worker'ın tablolara silme yetkisi yok). Her çağrı en çok 5.000 satırlık tek kısa transaction, `FOR UPDATE SKIP LOCKED`, `lock_timeout` 5 sn; adım başına en çok 10 grup. Bölüm düşürme yalnız dört izinli üst tabloda ve üst sınırı süre kadar geride olan bölümde. `platform.retention_run` yalnız etkilenen kayıt ya da hata olan adımı yazar; radar ve analitik işleri de buraya yazar. Bilerek dışarıda: rıza kaydı (uzman kararı), silme talebi ve bu kayıt (en az 3 yıl), medya (yükleme hattı yok), katalog (admin dilimi), birleşme isteği (planla silinir; süre okumada işlenir), hava önbelleği (`weather-prewarm` siler). Test: `migrations.int` (her adım için eski ve taze satır, bölüm sınırı, yetki, geri alma), `retention.int` (işleyici, kayıt, kilitli adımda öteki adımların sürmesi).
- Toplu `DELETE`'ler 1.000 satırlık gruplar halinde ve `lock_timeout` ile çalışır; uzun transaction açmaz.

#### 15.2 Hesap silme akışı (ACC-05)

```mermaid
sequenceDiagram
  participant U as Kullanıcı
  participant API as api (identity)
  participant DB as PostgreSQL
  participant W as worker
  U->>API: DELETE /v1/me (yeniden doğrulama ile)
  API->>DB: app_user.status = pending_deletion, deletion_effective_at = +14 gün; deletion_request (scheduled); oturumlar iptal; outbox user.deletion_requested
  Note over U,API: 14 gün içinde giriş = geri alma (status = active, request cancelled)
  W->>DB: effective_at geldi: deletion_request = purging
  W->>DB: trips: trip_member (user_id = u) → display_name = 'Silinmiş üye', anonymized_at, guest_email NULL; organizatörse sahiplik devri ya da purge_after
  W->>DB: ledger: payout_info DELETE; harcama/pay/transfer satırları kalır (üye kimliği üzerinden)
  W->>DB: radar: radar_search (user_id = u) DELETE; identity.saved_origin DELETE
  W->>DB: outbound: outbound_click user_id NULL; notifications: notification, device_token, preference DELETE
  W->>DB: catalog.report: reporter_user_id NULL
  W->>DB: identity: auth_identity, session, refresh_* CASCADE; app_user DELETE (ai_actor_ref ile bağ kopar)
  W->>DB: deletion_request = purged, steps; retention_run; audit (kimliksiz)
```

- Sıra önemlidir: `trips.trip_member.user_id` FK'si `RESTRICT` olduğu için `app_user` satırı ancak üyelikler anonimleştirildikten (`user_id = NULL`) sonra silinebilir. Bu, adım atlanırsa silmeyi **durdurur**, sessizce yarım bırakmaz.
- Her adım idempotenttir; iş yarıda kalırsa baştan çalıştırılabilir.
- 14 günlük geri alma + iş gecikmesi, Yönetmelik md. 12(1)(a)'daki 30 günlük sınırın içinde kalır (K-19). İş 30. güne yaklaşırsa alarm.
- Nesne depolamasındaki kullanıcı dosyaları (dışa aktarma) silinir; denetim kaydındaki kullanıcı kimliği maskeli olduğundan değişmez **[HUKUK-UZMAN]**.

**Uygulama (ACC-05, 16.12.2026): migration `0040_account_deletion.sql`.** Akış yukarıdakinden şu noktalarda ayrılır:

- `identity.request_account_deletion()` (api, kullanıcı aktörü): durum, tarih, `deletion_request` (`scheduled`) ve oturum iptali tek çağrıda. `user.deletion_requested` olayı yok; bilgi e-postası `notifications.email_outbox`'a doğrudan yazılır (`account_deletion_scheduled@1`, güvenlik kategorisi).
- `identity.restore_account()` (api): süre dolmadıysa talep `cancelled`, hesap `active`.
- `identity.purge_account(uuid)` (worker): bütün adımlar **tek transaction'da**; `purging` durumu kullanılmaz. Hata olursa hiçbir şey silinmez, iş bir sonraki saatte yeniden dener. Organizatör halefi: etkin hesaplı üye önce, sonra ortak organizatör, sonra katılım sırası. Halef yoksa `trip.purge_after = now() + 30 gün` ve plan için `deletion_request` (`scheduled`).
- `trips.purge_due_trips(integer)` (worker, günlük): zamanı gelen planı defter (FK `RESTRICT` olduğu için önce), misafir oturumları, giriş kodları, idempotency yanıtları, bildirimler ve grup aramalarıyla siler; plan için silme kaydını `purged` yapar.
- Silinen hesabın e-postası gönderilmemiş iletilerden de silinir (`email_outbox.to_address`). `notification_preference` ve `refresh_*` tabloları henüz yok.
- Hesaplaşma ve CSV'de hesabını silen üye "Silinmiş üye", plandan ayrılan üye "Ayrılan üye" adıyla görünür (`removal_kind`).
- `outbound.outbound_click (user_id)` için kısmi indeks eklendi (silmede tam tarama olmasın).
- Yetki: `app_api` yalnız iki fonksiyonu, `app_worker` yalnız üç fonksiyonu çalıştırır; `identity.deletion_request` tablosuna ikisinin de yetkisi yok.

**Uygulama (ADM-08, 25.12.2026): migration `0080_support_view.sql`.**

- Silmeyi planlayan kod tek yerde: `identity.schedule_account_deletion(uuid)`. Kişinin kendi isteği (`request_account_deletion`) ve destek isteği (`admin_support_request_deletion`) bunu çağırır. Site ve mobil oturumların iptali de artık bu fonksiyonda.
- Destek isteği `account.deletion_scheduled` olayını yazar; `account-deletion-notice` işi alıcıyı `support_deletion_recipient` ile okur. İstek bu arada geri alındıysa e-posta gitmez.
- Analitik takma kimliğini yalnız api üretebilir. Bu yüzden destek isteği `analytics_pending` ile işaretlenir; api süreci dakikada bir `support_deletions_to_forget` ile okur ve `forget_support_deletion` ile siler (PLT-01, DAT-01). Silme `platform.retention_run`'a yazılır (`support_deletion`; panelde A-14). Bir saat içinde temizlenmeyen istek saatlik `data-retention` işinin aynı adlı adımını düşürür; bu adım satır silmez.
- Görünüm: `identity.support_user` ve `trips.admin_support_trip` maskeli JSON döner (`platform.mask_name`). `v_user_support` ve `v_trip_support` görünümleri kurulmadı.
- Birleştirme: `trips.admin_support_merge_members` iki adı `platform.fold_name` ile karşılaştırır (büyük/küçük harf, Türkçe harf ve boşluk farkı sayılmaz), sonra istemciyle aynı `apply_member_merge` çalışır (0020).
- Test: `packages/db/test/migrations.int.test.ts` (0080).

#### 15.3 Misafir verisi

- Misafir verisi planla birlikte yaşar ve planla birlikte silinir (NFR-10).
- Misafir plandan ayrılır ya da çıkarılırsa: `display_name = 'Ayrılan üye'`, `guest_email_normalized = NULL`, oturumlar iptal; oyları silinir (GRP-14 AC3); harcama satırları kalır.
- Misafir "beni sil" isterse (PRD §6.5): ayrılma akışıyla aynı; ek olarak `consent_record` satırları takma kimlikle kalır.

#### 15.4 Yedeklerde silme

- Yedekler değiştirilmez; 35 gün sonra kendiliğinden düşer.
- Geri yüklemeden sonra `identity.deletion_request` (`purged`) ve plan silme kayıtları yeniden uygulanır (DAT-05; §17).

### Açık soru

- Hesap silindiğinde, plana ait harcamalarda ödeyen üye "Silinmiş üye" olarak kalıyor; bu kalıntının hukuki dayanağı (diğer üyelerin meşru menfaati) **[HUKUK-UZMAN]**.
- `consent_record` 3 yıl tutulur (25.12.2026, Karar 38; Ticari İleti Yönetmeliği md. 13); uzman onayı bekliyor **[HUKUK-UZMAN]**.
- 5651 kapsamında hangi alanların "trafik bilgisi" sayıldığı ve `security_event` süresinin 1 mi 2 yıl mı olacağı **[HUKUK-UZMAN]** ([12-legal.md](12-legal.md) §10).

---
## 16. Veritabanı rolleri ve yetkiler (DAT-04)

### Doğrulanmış

- DAT-04 (P0) "Veri deposu ayrıcalıkları": çalışma zamanı rolü migration ve yedek rolünden ayrılır; gereksiz DDL ve geniş tablo erişimi kaldırılır; test: çalışma zamanı kimliğiyle yönetim komutu, başka servisin anahtarı ve başka tenant satırı denenir (red-team kataloğu, erişim: 11.12.2026).
- RLS'i süper kullanıcılar, `BYPASSRLS` rolleri ve (`FORCE` yoksa) tablo sahibi atlar (K-03).
- Yeni fonksiyonlarda `EXECUTE` yetkisi varsayılan olarak `PUBLIC`'e verilir. `SECURITY DEFINER` fonksiyonlarda `search_path`, güvenilmeyen kullanıcıların yazabildiği şemaları dışlamalı ve `pg_temp` en sona yazılmalı; `PUBLIC` yetkisi kaldırılıp seçili rollere verilmeli; boşluk kalmaması için oluşturma ve yetki aynı transaction'da yapılmalı (K-27).
- PostgreSQL 15 ve sonrasında yeni veritabanlarında `PUBLIC`, `public` şemasında nesne oluşturamaz; 14 ve öncesinden yükseltilen veritabanlarında bu yetki kalır ve `REVOKE CREATE ON SCHEMA public FROM PUBLIC` ile kaldırılmalıdır (K-28).
- PRD: `api` admin tablolarına yazamaz; admin API ayrı dağıtım birimi ve ayrı ağdadır (ADM-07; paylaşılan karar) ([30-prd.md](30-prd.md) §10).

### Varsayım

- Yönetilen PostgreSQL sağlayıcısı özel rol oluşturmaya ve rol düzeyinde ayar (`ALTER ROLE … SET`) yapmaya izin veriyor. Sağlayıcı seçilmedi.
- Bağlantı havuzu (PgBouncer ya da eşdeğeri) rol başına ayrı havuz tutar.
- Zaman aşımı değerleri (aşağıda) başlangıç önerisidir; yük testiyle ayarlanır.

### Öneri

#### 16.1 Roller

| Rol | Kim kullanır | Öznitelikler | Ayarlar (Varsayım) |
| --- | --- | --- | --- |
| `migrator` | Yalnız CI/CD migration adımı; insan erişimi break-glass ile | Bütün uygulama nesnelerinin **sahibi**; `CREATE` şemalarda; `NOSUPERUSER`, `NOBYPASSRLS` | `lock_timeout = 5s`, `statement_timeout = 0` (migration içinde ayrıca sınırlanır) |
| `app_api` | `api` dağıtım birimi (`/v1`) | `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`; hiçbir nesnenin sahibi değil | `statement_timeout = 5s`, `lock_timeout = 2s`, `idle_in_transaction_session_timeout = 10s` |
| `app_admin` | `api-admin` (`/admin/v1`, özel ağ) | Aynı öznitelikler | `statement_timeout = 15s`, `lock_timeout = 3s`, `idle_in_transaction_session_timeout = 30s` |
| `app_worker` | `worker` (BullMQ, zamanlı işler) | Aynı öznitelikler | `statement_timeout = 60s`, `lock_timeout = 5s`, `idle_in_transaction_session_timeout = 60s` |
| `readonly_analytics` | Analiz, yalnız okuma replikasında | Aynı öznitelikler; yalnız `analytics` şeması | `statement_timeout = 120s`, `default_transaction_read_only = on` |
| `backup_agent` | Yedekleme aracı | `REPLICATION`; tablo yetkisi yok | — |

- `ai` servisinin veritabanı rolü **yoktur**: veriyi yalnız `api`'nin araç uçları üzerinden alır ([42-ai-architecture.md](42-ai-architecture.md)). `routing` ve `tiles` servislerinin de veritabanı erişimi yoktur.
- Rol parolaları/sertifikaları sır yöneticisinde (KEY-02); her rol yalnız kendi dağıtım biriminin sırrına erişir.

#### 16.2 Yetki matrisi

`S` = `SELECT`, `I` = `INSERT`, `U` = `UPDATE`, `D` = `DELETE`, `—` = yetki yok, `F` = yalnız `SECURITY DEFINER` fonksiyon üzerinden.

| Şema / nesne | `app_api` | `app_admin` | `app_worker` | `readonly_analytics` |
| --- | --- | --- | --- | --- |
| `identity.app_user`, `auth_identity`, `session`, `refresh_token*`, `otp_challenge`, `saved_origin`, `data_export_request`, `device_link_code` | SIUD (RLS: `session`, `saved_origin`) | — (0080: `admin_support_*` fonksiyonları; e-posta maskeli) | SIUD (silme, temizlik) | — |
| `identity.consent_record`, `deletion_request` | SI | S | SIU (`deletion_request.steps`) | — |
| `identity.beta_invite`, `beta_invite_redemption`, `waitlist_entry` | S, U(`use_count`), I (redemption, waitlist) | — (0079: `v_admin_beta_invite`, `admin_waitlist*` ve `admin_*` fonksiyonları) | F (0079: `claim_waitlist_invite`, `waitlist_invite_is_live`; saklama) | — |
| `identity.marketing_unsubscribe_token` (0058) | F (`issue_marketing_unsubscribe`, `unsubscribe_marketing`, `withdraw_marketing`) | — (admin dilimi: görünüm) | F (saklama adımı; 0059: `marketing_delivery_check`) | — |
| `identity.admin_*` | — | SIU (rol talebi akışı; `admin_user` satırı silinmez) | S, U (`admin_session.revoked_at`) | — |
| `identity.admin_local_credential`, `admin_totp`, `admin_password_attempt` (0064) | — | S; U (`password_hash`); I, U (`admin_totp.last_step`); I, U (bilet sonucu) | F (saklama adımı; tabloları okuyamaz) | — |
| `identity.admin_password_reset`, `admin_registration` (0065) | — | S (kayıtta token, ad ve özet hariç); I; U (`status`, `finished_at`); F (`admin_reset_password`, `admin_complete_registration`, `admin_enqueue_email`) | F (saklama adımı; tabloları okuyamaz) | — |
| `identity.admin_phone`, `admin_phone_challenge` (0066) | — | S; girişimde I, U (`failed_count`, `status`, `finished_at`); F (`admin_enqueue_sms`) | F (saklama adımı; tabloları okuyamaz) | — |
| `notifications.sms_outbox` (0066) | — | — (yalnız `admin_enqueue_sms`) | S, U (durum, deneme, gizli yükün silinmesi) | — |
| `catalog.*` tabloları | — | SIUD (revizyon akışıyla) | S, U (`place.status`, `license.verification_status`), I (`freshness_task`) | — |
| `catalog.v_published_*`, `v_current_price` | S | S | S | — |
| `catalog.report` | I | — (0078: yalnız `v_admin_report` ve `admin_*` fonksiyonları) | F (0078: `claim_report_alerts`, `report_is_open`, `notice_report`) | — |
| `geo.district`, `routing_dataset` | S | SIUD | S | — |
| `geo.grid_cell`, `travel_time_cache`, `isochrone_cache` | SIU | S | SIUD | — |
| `weather.forecast_cache` | SIU | S | SIUD | — |
| `radar.ranking_version` | S | S, F (0079: `admin_create_ranking`, `admin_activate_ranking`) | S | — |
| `radar.radar_search`, `plan_suggestion`, `plan_share` | SI (`plan_share`: yalnız I; okuma `radar.shared_plan`) | — | SD (`plan_share`: yalnız `radar.purge_expired_shares`) | — |
| `trips.*` | SIUD (RLS) | — (0080: `admin_support_trip`, `admin_support_merge_members`; adlar maskeli) | SIUD (tamamlama, arşiv, purge, birleştirme süresi) | — |
| `trips.cost_estimate` | SI (RLS) | S | SD | — |
| `trips.deleted_trip_recipient` (0055) | — | — | F (`trips.notice_deleted_audience`, `trips.purge_due_trips`) | — |
| `ledger.expense`, `expense_share`, `transfer` | SIU (RLS; harcama silme yumuşak) | S (maskeli; tutar ve durum) | SD (purge) | — |
| `ledger.expense_revision` | SI (RLS) | S | SD | — |
| `ledger.payout_info` | SIUD (RLS: yalnız kendi; okuma §13.2 kuralı) | **—** | F (`ledger.purge_payout_info(user_id)`) | — |
| `outbound.allowed_domain`, `affiliate_partner`, `outbound_link`, `partner_domain`, `domain_request` | — (yalnız `v_published_link` S) | — (0075: yalnız `v_admin_*` ve `domain_request` S, `admin_*` fonksiyonları) | — | — |
| `outbound.outbound_click` | I | S | SU (anonimleştirme) | — |
| `outbound.provider`, `provider_product`, `provider_request` (0077) | — | — (yalnız `v_admin_provider*` ve `admin_*` fonksiyonları) | S; U (durum, sonuç ve fiyat sütunları) | — |
| `outbound.provider_destination` (0077) | — | S | SID | — |
| `outbound.provider_call`, `provider_booking` (0077) | — | S | çağrı SI; satış F (`record_provider_booking`); saklama F (`sweep_provider_data`) | — |
| `catalog.report_alert`, `report_takedown` (0078) | — | — (görünüm içinde) | F (`claim_report_alerts`) | — |
| `assistant.model_price`, `prompt_version` | S | SIU | S | — |
| `assistant.ai_call_ledger`, `ai_budget_counter` | SIU | S | SIUD | — |
| `assistant.ai_eval_sample` | I | S | SD | — |
| `notifications.*` | SIU (RLS: `notification`) | S (maskeli) | SIUD | — |
| `media.media` | — | SIU | SIU | — |
| `research.source`, `import_rule`, `import_run`, `v_candidate` (0076) | — | S; F (`admin_*`, `source_codes`) | F (`run_next_rule`) | — |
| `research.candidate`, `source_place` (0076) | — | — (yalnız `v_candidate` ve fonksiyonlar) | — | — |
| `platform.idempotency_key` | SIUD | SIUD | SD | — |
| `platform.audit_log`, `security_event` | I | I, S (maskeli görünüm; `security_event` için `v_admin_security_event`, 0082) | I | — |
| `platform.integration_state` (0082) | F (`record_api_integrations`) | S; F (`record_admin_integrations`) | F (`record_worker_integrations`) | — |
| `platform.outbox` | I | I | SUD | — |
| `platform.processed_event`, `retention_run` | — | S (`retention_run`) | SIUD | — |
| `platform.feature_flag`, `setting`, `config_version` | S (`config_version` hariç) | S, F (0079: `admin_set_config`, `admin_rollback_config`) | S (`feature_flag`) | — |
| `platform.state_transition_rule` | S | S | S | — |
| `platform.analytics_counter`, `platform.analytics_event` | F (`record_analytics`, `forget_analytics_actor`; tablo yetkisi yok) | — (ADM panosu gelince S) | F (`purge_analytics`) | S (rol henüz yok; operatör raporu sahip rolle) |
| `analytics.*` görünümleri | — | — | — | S |
| Bölüm yönetimi | — | — | F (`platform.ensure_partitions()`, `platform.drop_expired_partitions()`) | — |

- `app_api` **hiçbir admin tablosuna yazamaz** ve katalog tablolarını göremez; yalnız yayın görünümlerini okur (§4.1).
- `app_admin` `ledger.payout_info`'yu göremez: destek ekranı IBAN'ı hiçbir koşulda göstermez (PRD §10 `support` rolü).
- Bölüm oluşturma ve düşürme DDL gerektirir. `app_worker`'a DDL yetkisi vermek yerine `migrator` sahipli, `SECURITY DEFINER`, yalnız izinli tablolarda (`audit_log`, `security_event`, `outbound_click`, `ai_call_ledger`) çalışan iki fonksiyon kullanılır.

```sql
-- Örnek (açıklama amaçlı)
REVOKE CREATE ON SCHEMA public FROM PUBLIC;           -- 14'ten yükseltilmiş kümeler için (K-28)
REVOKE ALL ON DATABASE travel FROM PUBLIC;
GRANT CONNECT ON DATABASE travel TO app_api, app_admin, app_worker, readonly_analytics;

GRANT USAGE ON SCHEMA catalog TO app_api;
GRANT SELECT ON catalog.v_published_place, catalog.v_published_unit, catalog.v_current_price TO app_api;
GRANT INSERT ON catalog.report TO app_api;            -- tablo erişimi yalnız bu

ALTER DEFAULT PRIVILEGES FOR ROLE migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

BEGIN;
CREATE FUNCTION ledger.purge_payout_info(p_user_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, ledger, pg_temp AS $$
  DELETE FROM ledger.payout_info WHERE user_id = p_user_id;
$$;
REVOKE ALL ON FUNCTION ledger.purge_payout_info(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ledger.purge_payout_info(uuid) TO app_worker;
COMMIT;

ALTER ROLE app_api SET statement_timeout = '5s';
ALTER ROLE app_api SET lock_timeout = '2s';
ALTER ROLE app_api SET idle_in_transaction_session_timeout = '10s';
```

#### 16.3 Testler (Doğrulanacak)

| Test | Beklenen | Kontrol |
| --- | --- | --- |
| `app_api` ile `INSERT INTO catalog.place …` | `permission denied` | DAT-04, AZ-05 |
| `app_api` ile `SELECT … FROM catalog.license` | `permission denied` | İL-01 |
| `app_api` ile `UPDATE identity.admin_role_assignment …` | `permission denied` | AZ-05 |
| `app_admin` ile `SELECT … FROM ledger.payout_info` | `permission denied` | LED-04, DAT-04 |
| Herhangi bir uygulama rolüyle `DELETE FROM platform.audit_log` | `permission denied` | LOG-03 |
| `app_api` ile `CREATE TABLE …` ya da `ALTER TABLE …` | `permission denied` | DAT-04 |
| `pg_roles`: `rolsuper`, `rolbypassrls`, `rolcreaterole` uygulama rollerinde | Hepsi `false` | DAT-04, AZ-02 |
| `pg_class.relowner` | Uygulama tablolarının sahibi yalnız `migrator` | AZ-02 |
| `SECURITY DEFINER` fonksiyon envanteri | Hepsinde `search_path` sabit ve `pg_temp` sonda; `PUBLIC` `EXECUTE` yok | K-27 |
| `app_worker` ile izinli liste dışındaki tabloda `platform.ensure_partitions('trips.trip')` | Reddedilir | DAT-04 |

- **Uygulama notu (11.12.2026):**
  - `app_worker` rolü yerelde ve CI'da kuruluyor (`infra/local/postgres/app-roles.sh`, `pnpm db:roles`). Bugünkü yetkisi yalnız şunlar: `platform.outbox` (SELECT, UPDATE), `platform.processed_event` (SELECT, INSERT), `platform.audit_log` ve `platform.security_event` (INSERT), `notifications.email_outbox` (SELECT, UPDATE), `notifications.email_suppression` (SELECT).
  - `app_api` e-posta kutusuna ve outbox'a yalnız INSERT yapabilir; okuyamaz. Bu yüzden api süreci şifreli kodu ve adres listesini göremez.
  - Testte doğrulananlar (`packages/db/test/migrations.int.test.ts`):
    - iki rolün tam yetki envanteri;
    - iki rolün ayrıcalıksız olduğu ve birbirine `SET ROLE` yapamadığı;
    - `app_api` ile `notifications.email_outbox` ve `platform.outbox` okumanın reddedildiği;
    - `app_worker` ile `identity` tablolarının okunamadığı ve `email_outbox`'tan silinemediği.
  - `app_worker`'ın `identity` ve admin tablolarına erişimi yok (24.12.2026: haftalık özetin alıcı adresleri yalnız `identity.admin_digest_recipients()` ile gelir, 0074); bölüm yönetimi fonksiyonları ilgili işler yazılınca eklenecek.
- **Uygulama notu (11.12.2026, CAT-01 + PLC-02, migration `0006_catalog_core`):**
  - `app_api` katalogda yalnız yayın görünümlerini okur: `v_published_region`, `v_published_place`, `v_published_unit`, `v_published_experience`, üç etiket görünümü, `v_published_season`, `v_current_price`. `v_published_contact` ve `v_published_media` görünümleri oluşturuldu ama bu dilimde açılmadı (PLC-03, ADM-03). `geo` ve `media` şemalarında api ve worker'ın yetkisi yok. (12.12.2026: `v_published_contact` PLC-03 ile açıldı; aşağıdaki not. 25.12.2026: `v_published_media` W-3 ile yalnız okumaya açıldı; `media.media` tablosu kapalı.)
  - `app_worker` belge süresi süpürmesi için yalnız şu sütunları kullanır: `catalog.license` (id, place_id, verification_status, superseded_at, expires_at, next_due_at, version okuma; verification_status, updated_at, version yazma), `catalog.place` (id, category, status, version okuma; status, suspended_at, suspension_reason, updated_at, version yazma), `catalog.freshness_task` (görev ekleme), `platform.state_transition_rule` (okuma), `platform.outbox` (INSERT; olayı aynı transaction'da yazar). Belge sahibi, kanıt, fiyat ve iletişim okunamaz.
  - İki rol de `catalog.synthetic_place_count()` fonksiyonunu çalıştırabilir (§18.4 üretim koruması). Diğer `catalog`, `identity`, `geo`, `media` fonksiyonlarında `PUBLIC` `EXECUTE` kaldırıldı.
  - Testte doğrulananlar: güncel yetki envanteri; api'nin `catalog.place`, `catalog.license`, `catalog.price_observation`, `catalog.unit`, `identity.admin_user`, `media.media`, `geo.district` tablolarını ve `v_published_contact` görünümünü okuyamadığı; görünümlerde `holder_name` ve `evidence_media_id` sütununun olmadığı; worker'ın `holder_name`, tesis adı ve fiyatı okuyamadığı, belge numarasını değiştiremediği, görevi `done` durumunda ekleyemediği.

- **Uygulama notu (13.12.2026, WX-01, migration `0010_weather_forecast`):** `app_api`: `weather` şemasında `USAGE`, `weather.forecast_cache` üzerinde `SELECT, INSERT, UPDATE` (ıskada tek hücre yazar; silemez), `catalog.v_published_place_cell` okuma. `app_worker`: aynısı ve `DELETE` (saklama). Worker katalogda yalnız hücre görünümünü okur; `v_published_place` (ad, konum) kapalı. §16 matrisindeki `SIU / SIUD` ile aynı. Testte doğrulandı: güncel yetki envanteri, görünümde taslak tesisin olmadığı, api'nin silemediği, tazelik (≤ 3 saat), sağlayıcı, model, durum, enlem ve `hourly` kısıtları.
- **Uygulama notu (13.12.2026, GEO-01, migration `0009_geo_origins`):** `app_api`: `geo` şemasında `USAGE`, `geo.v_district` okuma (temel tablo ve kaynak izi kapalı); `identity.saved_origin` üzerinde `SELECT`, `DELETE` ve yalnız `id, user_id, label, origin_cell_id, district_id` sütunlarıyla `INSERT`. `UPDATE` yok; `created_at` yazılamaz. Satır düzeyi güvenlik politikası bağlamdaki kullanıcıyla sınırlar. `app_worker`'ın iki nesneye de erişimi yok. Testte doğrulandı.
- **Uygulama notu (12.12.2026, PLC-04, migration `0008_catalog_report`):** `app_api` `catalog.report` tablosuna yalnız `id, place_id, source, reason, description, reporter_user_id, reporter_member_id, reporter_rate_key, priority` sütunlarıyla ekler. Durum, `received_at`, SLA, resmi uyarı, atama ve çözüm sütunlarına yazamaz; satırı okuyamaz, güncelleyemez, silemez (kimlik uygulamada üretilir, `RETURNING` gerekmez). `app_worker`'ın tabloya erişimi yok. Testte doğrulandı (`packages/db/test/migrations.int.test.ts`).
- **Uygulama notu (12.12.2026, PLC-03, migration `0007_outbound_core`):**
  - `app_api`: `catalog.v_published_contact` ve `outbound.v_published_link` okuma; `outbound.outbound_click` tablosuna yalnız `link_id`, `surface`, `session_kind` sütunlarıyla ekleme. Tıklamayı okuyamaz ve değiştiremez. `user_id` ve `trip_id` sütunları analitik rıza akışı gelene kadar sütun yetkisiyle kapalı (OUT-02 AC2). `outbound` temel tablolarını (bağlantı, izinli alan adı, partner) ve `catalog.contact_channel`'ı okuyamaz.
  - `app_worker`: `outbound` şemasına erişimi yok. `platform.ensure_monthly_partitions(integer)` fonksiyonunu çalıştırabilir (günlük `partition-maintenance` işi; §16.2'deki `ensure_partitions` ile aynı rol). Fonksiyon yalnız izinli üç tabloda bölüm açar; worker'ın DDL yetkisi yok (`CREATE TABLE` reddedilir).
  - Testte doğrulananlar: güncel yetki envanteri; api'nin temel tabloları okuyamadığı, `user_id` yazamadığı, tıklamayı okuyup güncelleyemediği; worker'ın `outbound` nesnelerini ve iletişim görünümünü okuyamadığı; URL, alan adı, şablon, partner, ifşa ve etiket kısıtları; bölüm sayısı ve worker'ın bakım fonksiyonunu çalıştırabildiği.

### Açık soru

- Admin destek görünümlerinin hangi alanları maskeli göstereceği [43-api.md](43-api.md) admin OpenAPI'siyle birlikte netleşmeli.
- Yönetilen sağlayıcı `migrator`'a `CREATE EXTENSION` yetkisi veriyor mu, yoksa eklentiler sağlayıcı yöneticisiyle mi kurulur?
- Break-glass insan erişimi (üretim veritabanına doğrudan bağlanma) kimde, hangi onayla ve nasıl kaydedilir?

---

## 17. Yedekleme ve geri dönüş

### Doğrulanmış

- PostgreSQL PITR, temel yedek (base backup) ile sürekli WAL arşivlemesinin birleşimidir. `archive_timeout` arşivlenmemiş verinin yaşını sınırlar; çok kısa değer arşiv depolamasını şişirir; bir dakika civarı genellikle makuldür. Kurtarma hedefi tarih/saat, adlandırılmış geri yükleme noktası ya da işlem kimliğiyle verilir; pratikte tarih/saat ve adlandırılmış nokta kullanışlıdır. Arşivleme ilk temel yedekten önce kurulmalı ve test edilmeli; arşivleme süreci izlenmeli; geri yüklemeden sonra veritabanı içeriği istenen durum için incelenmeli (K-09).
- PRD NFR-03: RPO 15 dakika, RTO 4 saat; NFR-10: yedek 35 gün **[HUKUK-UZMAN]**; NFR-09: Türkiye'de veri yerleşimi **[HUKUK-UZMAN]** ([30-prd.md](30-prd.md) §12).
- DAT-05 (P1): yedekte silme politikası tanımlanır; geri yüklemeden sonra silme ve iptal kayıtları yeniden uygulanır; test: sentetik silme sonrası izole geri yükleme, silinen ya da iptal edilen durum canlanmamalı (DVT-12) (red-team kataloğu, erişim: 11.12.2026).

### Varsayım

- Yönetilen sağlayıcı PITR sunuyor ve geri yükleme yeni bir küme olarak yapılabiliyor.
- Pilot veritabanı 50 GB'ın altında kalır; tam geri yükleme ve doğrulama 4 saatlik RTO içinde tamamlanır. Ölçülmedi; tatbikatla doğrulanacak.

### Öneri

#### 17.1 Yedekleme düzeni

| Bileşen | Yöntem | Hedef |
| --- | --- | --- |
| PostgreSQL | Sürekli WAL arşivleme, `archive_timeout = 60s`; günlük temel yedek; 35 gün saklama | RPO birkaç dakika (≤ 15 dk hedefi) |
| Yedek depolaması | Şifreli; Türkiye bölgesi; uygulama hesabından ayrı hesap/proje; silmeye karşı nesne kilidi | Uygulama kimliği yedek silemez (DAT-04, LOG-03) |
| Nesne depolaması (`media` bucket) | Sürümleme açık; silinen sürümler 35 gün | Yanlış silinen fotoğraf ve kanıt geri alınabilir |
| `quarantine` bucket | Yedeklenmez | Geçici veri |
| Redis | Yedeklenmez | Önbellek, hız sınırı ve kuyruk; kuyruk `outbox`'tan yeniden üretilir |
| Denetim bütünlük özetleri | Ayrı depo (§14.3) | Geri yüklemede karşılaştırma kaynağı |

#### 17.2 Geri yükleme sonrası adımlar (runbook özeti)

1. Hedef zamanı seç (olay zaman çizelgesinden); yeni kümeye geri yükle; uygulamayı bakım moduna al.
2. **Silmeleri yeniden uygula (DAT-05):** hedef zamandan sonra tamamlanmış hesap silmeleri ve plan silmeleri geri yüklenen veride yoktur. Kaynak: veritabanı dışındaki güvenlik olay akışı ve audit özetleri (`identity.user.purge`, `retention.trips` kayıtları). Bu kimlikler için silme işleri yeniden çalıştırılır.
3. **İptalleri yeniden uygula:** hedef zamandan sonra iptal edilen oturumlar, refresh aileleri, davetler ve admin rol düşürmeleri geri yüklenen veride etkin görünür. Bütün kullanıcı ve admin oturumları ile refresh aileleri toplu iptal edilir (herkes yeniden giriş yapar); dış kaynaktan alınan rol düşürmeleri ve davet iptalleri yeniden uygulanır.
4. **Bütünlük kontrolleri:** `ledger.v_member_net` her planda toplam 0 (§4.5); `catalog.v_published_place` dışında kalan yayımlanmış konaklama sayısı 0 (§4.1); gelecek 3 ayın bölümleri mevcut (§14.4); `platform.outbox`'ta yayınlanmamış satırlar yeniden yayınlanır.
5. Tüketiciler eksik satırla karşılaşabilir (geri alınan olaylar); iş, satır yoksa sessizce biter ve sayaç artırır (BUS-05).
6. Bakım modu kapanır; olay kaydı ve süreler (RTO ölçümü) yazılır.

#### 17.3 Tatbikat

- Kapalı beta öncesi bir kez (çıkış kriteri), sonra üç ayda bir; izole ortamda, sentetik silme ve iptal senaryosuyla (DAT-05 test şartı).
- Ölçülenler: geri yükleme süresi, adım 2–4 süresi, veri kaybı penceresi (son arşivlenen WAL ile olay anı farkı).
- Sonuç: Geçti/Kaldı raporu; Kaldı ise düzeltme görevi.

### Açık soru

- Türkiye bölgesinde PITR ve nesne kilidi sunan yönetilen sağlayıcı var mı? (Doğrulanamadı; [40-architecture.md](40-architecture.md).) **[HUKUK-UZMAN]** (NFR-09)
- 35 günlük yedek saklama, silinen kişisel verinin yedekte 35 gün daha kalması anlamına gelir; aydınlatma metninde belirtilmeli mi? **[HUKUK-UZMAN]**
- Güvenlik olay akışı (SIEM ya da log deposu) veritabanından ayrı mı tutulacak? Adım 2–3 buna bağlı ([40-architecture.md](40-architecture.md)).

---

## 18. Migration politikası ve pilot bölge seed'i

### Doğrulanmış

- `ADD CONSTRAINT … NOT VALID` var olan satırları taramadan kısıtı ekler; kısıt yeni yazmalara uygulanır, var olan satırlar `VALIDATE CONSTRAINT` ile sonradan doğrulanır; `VALIDATE` `SHARE UPDATE EXCLUSIVE` kilidi alır (yabancı anahtarda referans tabloda `ROW SHARE`). Uçucu olmayan varsayılanla sütun eklemek tabloyu yeniden yazmaz (K-29).
- `CREATE INDEX CONCURRENTLY` yazmayı engellemeden indeks kurar, transaction bloğunda çalışamaz; başarısız olursa geçersiz (`INVALID`) indeks bırakır, önerilen kurtarma indeksi silip yeniden denemektir (K-21).
- CLAUDE.md kural 3 ve brief: tesis verisi, fiyat, kullanıcı sayısı uydurulmaz. PRD: pilot arz elle toplanır ve doğrulanır; belge no doğrulanmadan konaklama yayımlanmaz (İL-01; [11-turkey-supply.md](11-turkey-supply.md)).

### Varsayım

- Migration aracı SQL dosyası tabanlıdır (ORM'in otomatik şema eşitlemesi kullanılmaz). [40-architecture.md](40-architecture.md) ORM/sorgu katmanı seçimini bu dokümana bıraktı (§18.2).
- Üretimde kesinti penceresi yok; migration'lar çalışan uygulamayla uyumlu olmalı.

### Öneri

#### 18.1 Migration kuralları

| Kural | Açıklama |
| --- | --- |
| SQL önce | Her migration el yazımı SQL; `up` ve `down` ikisi de yazılır. Veri kaybeden `down` (ör. sütun silme geri alınamaz) açıkça "geri alınamaz" işaretlenir ve ileri düzeltmeyle çözülür |
| Genişlet–daralt | Yıkıcı değişiklik üç adımda: (1) genişlet: yeni sütun/tablo ekle, uygulama iki yere yazar; (2) taşı: arka plan işiyle veri doldur; (3) daralt: eski yapı bir sürüm sonra kaldırılır |
| Kilit güvenliği | Her migration `SET lock_timeout = '5s'` ile başlar; tutulamazsa yeniden denenir. Büyük tabloda yeni indeks `CONCURRENTLY` ile ama migration'da değil, ayrı bakım adımında (aşağıda "Bakım adımı"); yeni CHECK/FK `NOT VALID` + ayrı adımda `VALIDATE` (K-29) |
| CHECK değer listesi değişikliği | Değer ekleme: yeni CHECK `NOT VALID` → `VALIDATE` → eski CHECK kaldır. Değer çıkarma: önce uygulama yazmayı bırakır, veri taşınır, sonra daralt |
| Enum yok | §1.4 kararı; bu yüzden durum listesi değişikliği yukarıdaki desenle |
| Tek yön | Uygulama sürümü N, şema N ve N+1 ile çalışabilmeli |
| CI | Boş veritabanında `up → down → up`; şema farkı sıfır. İndekssiz FK sorgusu, `SECURITY DEFINER` envanteri ve rol testi (§16.3) CI'da |
| Sahiplik | Bütün nesneleri `migrator` oluşturur; migration sonunda yetki betiği yeniden uygulanır (idempotent). 0059'dan beri (D5-08) bekleyen migration'lar ve yetki betiği **tek transaction**'da uygulanır: yetki betiği düşerse migration'lar da geri alınır, yeni yapı eski yetkiyle görünmez. Geri alma her migration'ı kendi transaction'ında çalıştırır ve önceki sürümün yetkisini `down` bölümü geri verir. Uygulanmış dosya değişmediği için sonradan bulunan yetki farkı `packages/db/rollback-grants/<sürüm>.sql` ile kapatılır (Codex 6 D6-05, AZ-02): o sürüm geri alındıktan sonraki durumun yetki sözleşmesi; yalnız GRANT ve REVOKE içerir, var olan bir sürüme bağlı olmalı, `down` bölümüyle aynı transaction'da çalışır. İlk iki dosya: `0059.sql` (0058 durumunda worker 0057 fonksiyonunu çağıramaz), `0058.sql` (0057 durumunda worker yeniden adlanan adım fonksiyonunu çağırır) |
| Tek transaction ile uyum | Migrator ve CI migration kapısı tek transaction'da çalışmayan deyimi `up` ya da `down` bölümünde reddeder (Codex 6 D6-03, OPS-04): `CONCURRENTLY` (`REFRESH MATERIALIZED VIEW … CONCURRENTLY` hariç), `VACUUM`, `CREATE/DROP DATABASE`, `CREATE/DROP TABLESPACE`, `ALTER SYSTEM`, abonelik deyimleri, `REINDEX SYSTEM/DATABASE`, `ALTER TYPE … ADD VALUE` (yeni değer aynı transaction'da kullanılamaz, 55P04) ve transaction denetimi (`BEGIN`, `COMMIT`, …). Migrator veritabanına dokunmadan durur; bekleyen dizinin ortasında düşüp bütün dağıtımı geri almaz. Yorum, dize ve fonksiyon gövdesindeki sözcükler sayılmaz |
| Bakım adımı | Transaction dışı iş (büyük tabloda `CREATE INDEX CONCURRENTLY`, `DETACH PARTITION … CONCURRENTLY`, `VACUUM`) migration değildir. Sıra: (1) migration yapıyı ve yetkiyi hazırlar, gerekiyorsa indeksi beklemeden; (2) işletim adımı `migrator` rolüyle tek deyim olarak çalışır ([55-runbook.md](55-runbook.md)), `lock_timeout` ve `statement_timeout` ile; (3) başarısızsa geçersiz (`INVALID`) indeks silinip yeniden denenir (K-21); (4) sonraki migration indeksin varlığını ve geçerliliğini denetler. Bölüm düşürme zaten `platform.ensure_partitions()` / saklama işinin adımıdır. Bu adımın aracı ilk büyük tablo ihtiyacında yazılır; şimdilik tablolar küçük (Varsayım) |
| Bölümler | Bölüm oluşturma migration değil, `platform.ensure_partitions()` işi (§16.2) |
| Üretim kapısı | Migration önce staging'de üretim boyutlu anonim veriyle (yoksa sentetik) çalıştırılır; süre ve kilit ölçülür |

#### 18.2 Sorgu katmanı ve migration aracı (40'tan devredilen karar)

[40-architecture.md](40-architecture.md) ölçütleri: ham SQL'e kolay iniş (PostGIS, `FOR UPDATE SKIP LOCKED`, RLS için işlem içi ayar), şema başına modül, migration'ın uygulama rolünden ayrı çalışması.

| Seçenek | Bu modelle uyum | Karar |
| --- | --- | --- |
| Şemadan kod üreten tam ORM (otomatik migration farkı) | Ertelenmiş kısıt trigger'ları, kısmi indeksler, `EXCLUDE`, RLS politikaları ve `SECURITY DEFINER` fonksiyonlar el yazımı SQL gerektirir; otomatik fark bunları silmeye ya da yeniden yazmaya çalışabilir | Hayır |
| **Tipli SQL sorgu oluşturucu + el yazımı SQL migration** | Her sorgu SQL'e yakın; kısmi indeks yüklemi sabit metin yazılabilir (§8.2); işlem sarmalayıcısında `set_config` kolay | **Evet** |
| Saf SQL + ince eşleme katmanı | En fazla kontrol; daha çok el işi | Kabul edilebilir alternatif |

- Somut kütüphane bu turda seçilmedi; adayların sürüm, lisans, NestJS uyumu ve işlem sarmalayıcısı desteği resmî kaynaktan doğrulanmalı (doğrulanamadı).
- Karar ölçütü testi: §5.6 RLS havuz testi, §10.7 yarış testleri ve §16.3 rol testleri seçilen katmanla yazılabiliyor olmalı.

#### 18.3 Seed: neler seed edilir, neler edilmez

| Seed edilir (bütün ortamlar) | Kaynak |
| --- | --- |
| `catalog.tag` + `tag_vocabulary_version = 1` | PRD Ek A.5 kod listesi |
| `catalog.subtype` | PRD Ek A.2 kategori ve alt türler |
| `platform.state_transition_rule` | PRD Ek A.2/A.3, §6.3 (§4.6 tablosu) |
| `radar.ranking_version = 1` (`status = 'active'`) | PRD §4.3 ağırlıkları (0,30 / 0,25 / 0,15 / 0,15 / 0,10 / 0,05) |
| `platform.feature_flag` | PRD ADM-09 AC1 anahtarları; varsayılan değerler ürün sahibinin kararıyla |
| `platform.setting` | `rate_limits` (boş: koddaki varsayılanlar), `radar.result_limits` (5 ve 8), `client.min_versions` (sınır yok) (0079). `ai.budget`: kişi başı, ziyaretçi payı, gün ve ay sınırları (0081) |
| `catalog.region` (Sapanca–Kartepe, İğneada) | Operasyon ekibinin kendi çizdiği sınır poligonu; `status = 'hidden'` |
| `geo.district` | Kaynak Açık soru (§6.6); her satırda `source` ve `source_ref` |

| Seed **edilmez** | Neden |
| --- | --- |
| Tesis, ünite, deneyim, fiyat, sezon, iletişim, belge | Uydurma veri yasak; üretim verisi yalnız admin panelinden, kaynak ve doğrulamayla girer (ADM-01, ADM-02) |
| `assistant.model_price` | Fiyat uydurulmaz; admin, sağlayıcının fiyat sayfası URL'iyle girer |
| `outbound.affiliate_partner`, `allowed_domain` | Partner seçimi ve sözleşme durumu ürün kararı; admin ekler (dört göz) |
| İlk admin kullanıcı | Break-glass prosedürü: SSO kimliğiyle ilk giriş + veritabanında tek seferlik, denetim kaydı yazan `migrator` betiği; ikinci admin eklendikten sonra betik devre dışı |

#### 18.4 Sentetik fikstürler (yalnız geliştirme, test, staging)

- Gerçek bir işletmeye benzemeyen, açıkça yapay veri: `is_synthetic = true` (üretim bu satırı reddeder), belge no `SYN-` önekli; adda işaret yoktur (Karar 42, 26.12.2026), iletişim kanalları kimseye ulaşmaz (atanamayan +90 000 numaraları, `.test` alan adları), `is_synthetic = true`. Panelin tesis, revizyon, belge ve medya örnekleri yalnız `local` ve `ci`'de yazılır (`packages/db/src/seed-catalog.ts`); görüntüler betikte üretilir. Fiyatlar gerçek piyasa fiyatı izlenimi vermeyen yuvarlak test değerleridir.
- Üretim koruması: uygulama başlangıçta `SELECT count(*) FROM catalog.place WHERE is_synthetic` > 0 ise üretimde başlamaz (KEY-01 deseni). Ayrıca üretim kurulumunda `catalog.place` üzerinde `is_synthetic = true` satırı reddeden bir trigger etkinleştirilir.

```yaml
# Örnek (açıklama amaçlı) — sentetik fikstür yapısı; gerçek tesis değildir
region: sapanca-kartepe
places:
  - name: "Göl Kenarı Bungalov A"
    category: accommodation
    subtype: bungalow_site
    is_synthetic: true
    location: { lat: <bölge poligonu içinde rastgele>, lon: <...> }
    license:
      type: tourism_operation
      number: "SYN-000001"
      verification_status: verified
      evidence_media: "fixtures/synthetic-evidence.png"
    units:
      - { name: "2 kişilik bungalov", unit_type: bungalow, capacity_adults: 2, count: 3 }
    prices:
      - { unit: "2 kişilik bungalov", amount_kurus: <test değeri>, basis: per_unit_night,
          source: onsite, observed_at: "<fikstür yükleme anı - 10 gün>" }
    tags: { lakeside: true, pet_friendly: false, fireplace: null }   # null = bilinmiyor (satır yok)
```

- **Uygulama notu (11.12.2026):**
  - Fikstür kodda: `packages/db/src/seed-synthetic.ts`, komut `pnpm db:seed` (`migrate seed-synthetic`). Yalnız `APP_PROFILE` `local`, `ci` ya da `staging` iken çalışır; önce eski sentetik veriyi siler, tek transaction'da yeniden yükler (idempotent). İçerik: iki admin, üç ilçe (H3 hücreleri `h3-js` ile), iki bölge, yedi tesis (biri taslak), dört ünite, bir deneyim, altı fiyat gözlemi. Tazelik kurallarını sınamak için gözlem yaşları 5–100 gün, belge yaşları 10–160 gün arasına yayılır. Panelin işletim ekranları için iş geçmişi, gönderim, ölçüm, arama ve karar verilmiş plan örnekleri `packages/db/src/seed-operations.ts` içindedir ve yalnız `local` ile `ci`'da yüklenir (24.12.2026).
  - Kanıt medyası kaydı yalnız kısıtları karşılar; nesne deposunda dosya yoktur (`private/synthetic/...`). Sahte admin kimliği `https://idp.synthetic.invalid` ile işaretlidir.
  - Üretim koruması: sayım, migrator sahipli `catalog.synthetic_place_count()` (SECURITY DEFINER) ile yapılır; uygulama rolü temel tabloyu okumadan sayar. Api ve worker `prod` profilinde sayı sıfırdan büyükse başlamaz (`apps/api/src/platform/synthetic-guard.ts`). Üretimde `is_synthetic = true` satırı reddeden trigger henüz yok (üretim kurulumu dilimiyle gelir).

### Açık soru

- Somut sorgu oluşturucu ve migration aracı hangisi olacak (§18.2)? Ürün ekibinin NestJS tercihleriyle birlikte seçilmeli.
- Pilot bölge sınır poligonlarını kim, hangi altlıkla çizecek? Altlık OSM ise poligonun ODbL türev sayılıp sayılmadığı **[HUKUK-UZMAN]**.

---

## 19. Veri sözlüğü özeti ve PRD Ek A'dan sapmalar

### Doğrulanmış

- PRD Ek A.1–A.9 bağlayıcı varlık ve alan sözleşmesidir; bu dokümanın tabloları Ek A.2'deki her varlığı karşılar ([30-prd.md](30-prd.md)). Ek A.2, 11.12.2026'da `CostEstimate` (`basis`, `manualItems[]`, `activityParticipants[]`, `sharedPerPerson*`), `Transfer` (`version`, yeni geçişler) ve misafir birleştirme onayı (§6.5) için güncellendi; bu doküman güncel sürüme göre yazıldı.
- PRD Ek A.9'daki "H3 çözünürlük 8 mi, 1 km kare ızgara mı?" açık sorusu bu dokümana bırakılmıştı.

### Varsayım

- Sapmalar API sözleşmesini değiştirmez: API alan adları ve şekilleri PRD Ek A.2'deki gibi kalır; farklılık yalnız depolama düzeyindedir. [43-api.md](43-api.md) bu eşlemeyi kullanır.

### Öneri

#### 19.1 Şema başına tablo sayısı

| Şema | Tablo | Görünüm (başlıca) |
| --- | --- | --- |
| `identity` | 18 | `v_consent_current` |
| `catalog` | 18 (+1 ertelenen: `place_embedding`) | `v_published_place` ve kardeşleri, `v_current_price`, `v_freshness` |
| `geo` | 5 | — |
| `weather` | 1 | — |
| `radar` | 4 | — |
| `trips` | 16 | `v_member_constraint_self`, `v_member_constraint_peer` |
| `ledger` | 5 | `v_member_net` |
| `outbound` | 4 | — |
| `assistant` | 5 (`ai_eval_sample` öneri) | — |
| `notifications` | 5 | — |
| `media` | 1 | — |
| `platform` | 12 | maskeli denetim görünümü |
| `analytics` | 0 | Toplu ve takma adlı görünümler |
| `booking` | — | Ertelenen faz (§11) |

#### 19.2 PRD Ek A'dan sapmalar ve gerekçeleri

| # | PRD (Ek A.2) | Bu doküman | Gerekçe |
| --- | --- | --- | --- |
| S-01 | `User` | `identity.app_user` | `user` PostgreSQL'de ayrılmış kelime |
| S-02 | `Place.district` (metin) | `district_id` → `geo.district` | İlçe arama ve çıkış noktası ile tutarlılık |
| S-03 | `Place.pets` (nesne) | Düz sütunlar `pet_*` | CHECK ile alan bazında doğrulama; NULL = bilinmiyor |
| S-04 | `tags[]` dizileri | `place_tag`, `unit_tag`, `experience_tag` (üç değerli: var / yok / satır yok = bilinmiyor) | RAD-04 AC2 "bilinmiyor" durumu; kaynak ve gözlem tarihi etiket başına |
| S-05 | `License` alanları | Ek: `expires_at`, `submitted_by_admin_id`, `query_performed_at`, `title_match`, `superseded_at` | 180 gün sert sınırı, dört göz ve geçmiş (ADM-02) |
| S-06 | `PriceObservation.subjectType + subjectId` | Üç nullable FK (`unit_id`, `experience_id`, `place_id`) + `root_place_id` | Çok biçimli ilişkiye FK kurulamaz |
| S-07 | `TripMember.constraints` | Ayrı tablo `trips.member_constraint` + iki görünüm | Bütçe tutarı yalnız üyenin kendisine (API-02) |
| S-08 | `Vote.value` | `date_value` ve `plan_rank` ayrı sütun + `poll_type` | Tür bazında CHECK ve `UNIQUE (poll_id, member_id, plan_rank)` |
| S-09 | `TripDecision.version` | `decision_no` | İyimser kilit `version`'ıyla karışmasın |
| S-10 | `CostEstimate` (`live` ve `decision`) | Yalnız `decision` saklanır; `live` istek anında hesaplanır | PRD: `live` her istekte hesaplanır, `decision` değişmez |
| S-11 | `CostEstimate.manualItems[]`, `activityParticipants[]` | Girdi tabloları `cost_manual_item`, `cost_activity_participant`; karar anında `cost_estimate` içine JSON kopya | Güncel görünümün girdileri kalıcı olmalı; karar anı değişmemeli |
| S-12 | (yok) Elle ünite kombinasyonu | `trips.cost_allocation_override` | GRP-09 AC2 elle değiştirme ve `PUT …/cost-estimate/allocation` girdisi |
| S-13 | `Expense.shares[]` | `ledger.expense_share` tablosu | FK, bileşik FK ve ertelenmiş denge kısıtı |
| S-14 | `Transfer` | Ek: `mark_count`, `cancelled_by_member_id`, `cancel_reason`, `voided_at`, `void_reason` | Yeniden işaretleme sınırı; birleştirmede kişinin kendine transferinin bakiyeden çıkarılması (son durum `confirmed` değişmez, yalnız hesaba katılmaz) |
| S-15 | Misafir birleştirme onayı (§6.5) | `trips.member_merge_request`; `identity.device_link_code` | Öneri–onay iki aşamalı; kısa ömürlü cihaz bağlama |
| S-16 | `AiCallLedger` | Ek: `actor_kind`, `model_price_id`, `prompt_version_id`, `reserved_cost_micros`, `cache_read_tokens`, `cache_write_tokens`, `settled_at`, `error_code`; `model` alanı yerine `model_price_id`; `actor_ref` = rastgele takma kimlik | Rezervasyonlu bütçe (42 §10), fiyat satırına bağlılık ve hesap silmede bağın kopması |
| S-17 | `OutboundLink.partner`, `allowedDomain` | `partner_id` FK, `allowed_domain` FK + host CHECK | Liste dışı hedef kaydedilemez (ADM-05) |
| S-18 | `Session` | `session`, `refresh_token_family`, `refresh_token`, `admin_session` | Web, mobil ve admin oturum modelleri farklı (PRD §8) |
| S-19 | `Report` geçişleri | Ek: `open → resolved | rejected` | Kuyrukta doğrudan kapatma (yinelenen bildirim) |
| S-20 | `Trip.settings.anonymousVotes` | `trips.trip.anonymous_votes` (plan ayarı) ve `trips.poll.anonymous` (oylama başına); plan ayarı açılınca açık oylamalar da anonim olur | GRP-06 AC5 anonimlik açılıp bir daha kapanmaz. 14.12.2026 güncellemesi: ayar okunurken oylamalardan türetilemiyordu (oylama yokken de ayar var), plan sütunu eklendi |
| S-21 | (yok) | `platform.analytics_counter`, `platform.analytics_event` | PRD §13: sayaç herkes için toplam; olay satırı yalnız rızayla ve takma kimlikle (PLT-01) |
| S-22 | Ek A.9 açık soru | H3 çözünürlük 8, `bigint` | §6.2 |

#### 19.3 Güvenlik kontrolü eşlemesi (durum: Doğrulanacak)

| Kontrol | Öncelik | Bu dokümandaki karşılık | Durum |
| --- | --- | --- | --- |
| AZ-02 | P0 | Bileşik FK'ler, RLS (§5), yayın görünümü (§4.1) | Doğrulanacak |
| AZ-04 | P0 | Başka planın kimliğiyle yazma bileşik FK ile imkânsız; `404` eşlemesi | Doğrulanacak |
| AZ-05 | P0 | Rol değişikliği dört göz; `app_api` admin tablolarına yazamaz | Doğrulanacak |
| BUS-01 | P0 | Durum geçiş trigger'ı (§4.6); `approved_by <> submitted_by` | Doğrulanacak |
| BUS-02 | P0 | İyimser kilit, koşullu güncelleme, idempotency, yarış testleri (§9, §10) | Doğrulanacak |
| BUS-04 | P0 | Toplu işlemler tek transaction (birleştirme, karar, silme adımları) | Doğrulanacak |
| BUS-05 | P0 | Outbox tüketicisi güncel yetki ve `processed_event` (§12) | Doğrulanacak |
| DAT-02 | P0 | Dışa aktarma tek kullanımlık token, 24 saat, özel önek | Doğrulanacak |
| DAT-04 | P0 | Rol ve yetki matrisi (§16) | Doğrulanacak |
| DAT-05 | P1 | Geri yükleme sonrası silme/iptal yeniden uygulama (§17.2) | Doğrulanacak |
| KEY-01 | P0 | Başlangıç kontrolleri; üretimde sentetik veri reddi | Doğrulanacak |
| KEY-02 | P0 | Sırlar veritabanında yok (§13.4) | Doğrulanacak |
| KEY-03 | P0 | KEK/pepper rotasyonu, `key_version` (§13.3) | Doğrulanacak |
| LOG-01 | P0 | `audit_log`/`security_event` alanları, peer/beyan IP ayrımı (§14) | Doğrulanacak |
| LOG-02 | P0 | Maskeleme; olay yükünde kişisel veri yok (§12, §14.2) | Doğrulanacak |
| LOG-03 | P1 | Ekle-yalnız, silme yetkisi yok, dış bütünlük özeti (§14.3) | Doğrulanacak |
| SES-04 | P0 | Üye çıkarma/birleştirmede aynı transaction'da oturum iptali | Doğrulanacak |
| SES-05 | P0 | Refresh ailesi, tekil ardıl, yeniden kullanımda aile iptali (§10.5) | Doğrulanacak |
| AUT-03 | P0 | Token amaç ayrımı (`purpose` CHECK'leri, ayrı tablolar) | Doğrulanacak |

### Açık soru

- S-10/S-11/S-12: Koordinatör notu "yalnız karar anı görüntüsü ve manuel kalemler saklanmalı" diyor; aktivite katılımcı sayıları ve elle tahsis de güncel görünümün girdisi olduğu için ayrı tablolarda saklandı. Ürün sahibi onayı gerekir.
- `per_participant` manuel kalemde `amountKurus` kalemin toplamıdır (koordinatör kararı, 11.12.2026; PRD Ek A.2). Arayüzdeki "kişi başı gir" yardımcısı tutarı katılımcı sayısıyla çarparak kaydeder.
- PRD Ek A.3 tablosu transfer için `disputed → cancelled` geçişini göstermiyor; Ek A.2 ile hizalanmalı.
- Cihaz bağlama kodunun API ucu PRD Ek A.8 listesinde yok; [43-api.md](43-api.md)'de tanımlanmalı.
- Hedef sürüm PostgreSQL 18 mi (yerleşik `uuidv7()`), paylaşılan karardaki "16+" mı? Koordinatör ara kararı (11.12.2026): en az 16, hedef 18. Kesin sürüm barındırma kararıyla birlikte verilir ([30-prd.md](30-prd.md) S-10; [40-architecture.md](40-architecture.md) §9). 16/17'de UUIDv7 uygulamada üretilir (VM-04). (§1 Açık soru.)
