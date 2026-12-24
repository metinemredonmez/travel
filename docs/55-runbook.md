# 55 — Operasyon runbook'u: yedek, geri yükleme, 24 saatte kaldırma, olay müdahalesi

Durum: 17.12.2026, P-10 ve GEO-03 dilimleri. Kapsam: yedek alma ve doğrulama, geri yükleme sonrası adımlar, resmî uyarıda yayından kaldırma, güvenlik olayı ve aylık OSM güncellemesi. Kaynak kararlar: [40-architecture.md](40-architecture.md) §14.9, §17.4; [41-data-model.md](41-data-model.md) §17; [30-prd.md](30-prd.md) ADM-06 ve §14 kapı 4; [12-legal.md](12-legal.md) §4.

Kontroller: DAT-04 (P0), DAT-05 (P1), KEY-05 (P1), LOG-05 (P1).

## Doğrulanmış

### PostgreSQL davranışı (PostgreSQL 18 belgeleri, erişim 17.12.2026)

- `pg_dump --snapshot` dökümü, `pg_export_snapshot()` ile dışa verilmiş bir anlık görüntüden alır. Bu yüzden satır sayımı ile döküm aynı veriyi görür.
  - https://www.postgresql.org/docs/18/app-pgdump.html
  - https://www.postgresql.org/docs/18/functions-admin.html#FUNCTIONS-SNAPSHOT-SYNCHRONIZATION
- `pg_dump` varsayılan olarak `row_security`'yi kapatır. Kullanıcı satır güvenliğini aşamıyorsa hata verir: https://www.postgresql.org/docs/18/app-pgdump.html
- `pg_read_all_data` bütün tablo, görünüm ve dizileri okur ve bütün şemalarda USAGE verir. RLS'i aşmaz; RLS kullanılıyorsa bu rolü alan role BYPASSRLS verilebilir: https://www.postgresql.org/docs/18/predefined-roles.html#PREDEFINED-ROLE-PG-READ-ALL-DATA
- `pg_restore --single-transaction` geri yüklemeyi tek işlemde yapar ve `--exit-on-error` içerir. `--list` ile alınan içindekiler listesi düzenlenip `--use-list` ile yalnız seçilen öğeler yüklenebilir: https://www.postgresql.org/docs/18/app-pgrestore.html
- Özel biçimli (`-Fc`) döküm yalnız `pg_restore` ile yüklenir. `pg_dump` kendi ana sürümünden yeni bir sunucuyu dökemez, eskileri dökebilir: https://www.postgresql.org/docs/18/app-pgdump.html (sürüm notu, belgenin özetinden).
- Zamana geri dönüş (PITR) bir temel yedek ile kesintisiz WAL arşivini birlikte gerektirir: https://www.postgresql.org/docs/18/continuous-archiving.html

### Bu depoda ölçülen (yerel, 17.12.2026)

- `backup_agent` rolüyle alınan yedek, ayrı `travel_restore` veritabanına yüklendi. Migration sürümü ve sağlama toplamları, tablo başına satır sayısı, RLS durumu ve uygulama rollerinin yetkileri eşleşti. Testler: `packages/db/test/backup.int.test.ts` (4 test).
- Değiştirilmiş dosya, değiştirilmiş manifest (tarih), yanlış anahtar, yanlış anahtar sürümü ve `_restore` ile bitmeyen hedef reddedildi.
- Geri yükleme sonrası etkin oturum sayısı 0'dır. Kaynakta oturumlar açık kalır.
- Yerel geliştirme veritabanı (migration 0031, 67 tablo) şifreli yedekten 7,9 saniyede yüklenip doğrulandı. Bu RTO ölçümü değildir: veri pilot ölçeğinde bile değil, ağ ve sağlayıcı yok.
- OSM duman testi (GEO-03) gerçek motorda (Valhalla 3.9.3, OSM-TR 2026-12-12) 20 çiftin hepsini bağlı ve makul aralıkta ölçtü: İzmit–Maşukiye 19 dakika ile Bursa–İğneada 232 dakika arası (trafiksiz). Aynı sürüm iki adresten ölçülünce en büyük sapma %0. Sapma, kaybolan bağlantı, onay ve sahte rapor senaryoları taklit motorla test edildi: `apps/api/test/routing.int.test.ts`, `apps/api/test/unit/routing-smoke.unit.test.ts`.
- `place-takedown` komutu yayındaki tesisi askıya alıyor, `place.unpublished` olayını ve denetim kaydını aynı işlemde yazıyor. Tesis yayın görünümünden düşüyor; komut tekrar çalıştırılınca değişiklik yapmıyor. `app_api` rolü aynı değişikliği yapamıyor. Test: `apps/api/test/place-takedown.int.test.ts`.

### Hukuk

- Bakanlık uyarısına rağmen belgesiz tesis içeriğini 24 saat içinde çıkarmayan aracıya yaptırım öngörülüyor. Kaynak ve ayrıntı: [12-legal.md](12-legal.md) §4 (2634 sayılı Kanun md. 33, KTB Tebliği md. 3). Ürün hedefi 1 saattir (PRD ADM-06 AC3).
- KVKK'da 72 saatlik ihlal bildirim süresi doğrulanamadı ([12-legal.md](12-legal.md) §8). **[HUKUK-UZMAN]**

## Varsayım

- Hedefler [40-architecture.md](40-architecture.md) §14.9'dan: RPO 15 dakika (sağlayıcı PITR'ı), RTO 4 saat, günlük anlık görüntü 35 gün. Sağlayıcı seçilmedi (P-03); bu değerler doğrulanmadı.
- Birincil geri dönüş yolu sağlayıcının PITR'ıdır. Bu depodaki mantıksal yedek ikinci ve sağlayıcıdan bağımsız kopyadır. Ayrıca doğrulama aracıdır.
- Pilot ölçekte mantıksal yedek küçüktür (dakikalar). Veri büyüdükçe süre ölçülür; dört saati aşma riski olursa yalnız PITR'a güvenilir.
- Bakım modu anahtarı yok. Geri yüklemede trafik api ve worker süreçleri durdurularak kesilir.

## Öneri

### 1. Yedek ve doğrulama

**Kimlikler ve yerler**

| Ne | Nerede | Kural |
| --- | --- | --- |
| `backup_agent` | Veritabanı rolü | Yalnız okur (`pg_read_all_data` + BYPASSRLS; oturum varsayılanı salt okur). Uygulama, migrator ve worker bu kimliği bilmez (DAT-04). |
| `BACKUP_KEY`, `BACKUP_KEY_VERSION` | Sır yöneticisi, yalnız yedek işinin ortamında | 32 bayt rastgele, base64. Yedekle aynı yerde saklanmaz. Rotasyonda eski sürüm, onunla şifrelenmiş son yedeğin saklama süresi (35 gün) dolana kadar tutulur (KEY-05). |
| `travel_restore` | Ayrı veritabanı (üretimde ayrı örnek) | Sahibi migrator. Uygulama rollerine CONNECT verilmez. Doğrulama bitince içi boşaltılır. |
| Yedek dosyası | Nesne deposu, ayrı kova (P-03) | AES-256-GCM. Üst bilgi (veritabanı, zaman, anahtar sürümü) ek doğrulanan veridir. Manifest sır ve kişisel veri taşımaz: tablo adları, satır sayıları, özetler. |

**Komutlar** (`packages/db/src/backup.ts`; bağlantılar ortam değişkeninden):

```bash
# Yedek: tutarlı anlık görüntü, şifreli dosya ve manifest
pnpm --filter @travel/db migrate backup --out <dizin>

# Doğrulama: ayrı veritabanına yükler, karşılaştırır, sertleştirir, boşaltır; sorun varsa çıkış kodu 1
pnpm --filter @travel/db migrate backup-verify <dizin>/travel-<db>-<zaman>.dump.enc
```

Gerekenler: `DATABASE_URL_BACKUP` (backup_agent; yalnız `APP_PROFILE=local|ci`'de yoksa migrator), `BACKUP_KEY`, `DATABASE_URL_RESTORE` (hedef adı `_restore` ile biter), `PG_BIN` (sunucuyla aynı ana sürümdeki `pg_dump` / `pg_restore` dizini).

**Doğrulamanın denetledikleri**

1. Dosya özeti manifestle aynı. GCM etiketi anahtarı, dosyayı ve üst bilgiyi doğrular.
2. Migration sürümü ve sayısı manifestle; her migration'ın sağlama toplamı depodaki dosyayla aynı.
3. Tablo sayısı, tablo başına satır sayısı ve RLS durumu manifestle aynı.
4. `app_api` ve `app_worker`'ın tablo, sütun ve fonksiyon yetkileri manifestle aynı. Eksik ya da fazla yetki geri yüklemede fark edilir.
5. Silinmemiş her masrafta payların toplamı tutara eşit (41 §17.2 adım 4).
6. Geri yükleme sonrası sertleştirme gerçek şemada çalışıyor; etkin oturum kalmıyor.
7. Süre raporlanır (`durationMs`). Tatbikatta RTO ölçümü budur, artı bağlantı değiştirme süresi.

**Takvim**

- `backup-verify` haftalık: son yedek alınır ve doğrulanır. Rapor (yalnız sayılar) saklanır. Başarısızlık nöbetçiye "Yüksek" alarmdır ([40-architecture.md](40-architecture.md) §16.4). P-03 barındırması gelince zamanlanmış iş olur; o zamana kadar elle.
- Üç ayda bir RTO tatbikatı: sağlayıcı PITR'ı ile izole örneğe geri dönüş, aşağıdaki §3 adımları ve sentetik silme / iptal senaryosu (DAT-05 test şartı). Kapalı beta kapısı (PRD §14 kapı 4) bu tatbikatın yapılmış olmasıdır.

### 2. Resmî uyarıda yayından kaldırma (24 saat kuralı)

Asıl yol yönetim panelidir (A-06, 24.12.2026). Kaldırma güvenli yöndür: moderatör ya da admin tek başına yapar. Yeniden yayın dört göz ister.

**Panelden:**

1. **Bildirim kuyruğu → Resmî yazı ekle:** tesis, yazının ulaştığı an, yazı numarası, özet, varsa görüntüsü. Süre yazının ulaştığı andan başlar: hedef 1 saat, yasal üst sınır 24 saat. Ekibe hemen e-posta gider; 12. ve 20. saatte yeniden.
2. **Ben bakıyorum → Yayından kaldır:** yazı birden çok tesisi kapsıyorsa ötekileri de seç. Şifre ve doğrulayıcı kodu yeniden sorulur. Sonuç tesis başına yazar.
3. **Doğrula:** aşağıdaki 4. adım.
4. **Sonuçlandır:** "Tesis yayından kaldırıldı" ve not. Uyarıya yanıtın kanıtı bildirimin sayfası ve denetim kaydıdır (`catalog.place.suspend`, `catalog.report.close`).

**Panel açılamıyorsa operatör komutuyla** (yeniden yayın bu komutta yoktur):

1. **Kaydet:** uyarının geliş zamanı ve evrak / KEP numarası. Saat başlar; hedef 1 saat, yasal üst sınır 24 saat.
2. **Tesisi bul:** uyarıdaki ad ve adresle tesisin kimliğini (UUID) bul. Emin değilsen önce kaldır, sonra incele.
3. **Kaldır:**
   ```bash
   pnpm --filter @travel/api build
   pnpm --filter @travel/api place-takedown -- --place <uuid> --reason official_notice --ref "KEP 2026/123"
   ```
   Nedenler: `official_notice` (Bakanlık), `report` (kullanıcı bildirimi), `license_invalid`, `closed`, `ops`. `--ref` alanına kişi adı, e-posta ya da telefon yazılmaz; denetim kaydına gider.
4. **Doğrula:** `GET /v1/places/<id>` 404 döner. Liste ve Radar sonuçlarında tesis görünmez. İstemci önbelleği en çok 5 dakika + 60 saniye eski kalabilir. CDN varsa (P-03) yol önbellekten silinir.
5. **Kanıt:** komut çıktısı (zaman, olay kimliği) ve `platform.audit_log`'daki `catalog.place.takedown` satırı. Uyarıya yanıt bu kanıtla verilir.
6. **Sonra:** plan kartlarındaki tesis salt okunur özete döner ve organizatörlere haber gider (GRP-08, `place.unpublished` olayı). Belge düzelirse yeniden yayın admin panelinde dört gözle yapılır.

### 3. Geri yükleme (PITR) sonrası adımlar

41 §17.2'nin uygulanabilir hali:

1. **Trafiği kes:** api ve worker süreçlerini durdur. Hedef zamanı olay zaman çizelgesinden seç.
2. **Geri yükle:** sağlayıcıda yeni bir örneğe, hedef zamana. Eski örneği silme; olay incelemesi için dokunmadan tut.
3. **Sertleştir (KEY-05, DAT-05):**
   ```bash
   DATABASE_URL_RESTORED=<yeni örnek, migrator> pnpm --filter @travel/db migrate post-restore --confirm <veritabanı>
   ```
   Etkileri:
   - bütün kullanıcı ve misafir oturumları ile mobil yenileme aileleri iptal edilir (herkes yeniden giriş yapar);
   - açık giriş kodları silinir;
   - tüketilmemiş cihaz bağlama kodları iptal edilir;
   - gizli yük taşıyan bekleyen e-postalar sona erdirilir.

   Çıktıda `dueDeletions` vardır: hedef zamandan sonra tamamlanmış silmeler hesapta `pending_deletion` olarak döner ve `account-purge` işi bunları ilk çalışmada yeniden siler.
4. **Dış kaynaktan tekrar uygula:** hedef zamandan sonra istenen hesap silmeleri, davet iptalleri ve rol düşürmeleri geri yüklenen veride yoktur. Bunlar veritabanı dışındaki güvenlik olayı ve denetim akışından yeniden uygulanır. Bu akış henüz yok (aşağıda Açık soru).
5. **Doğrula:** yeni örneğin mantıksal yedeği alınıp `backup-verify` ile denetlenir. Masraf dengesi ve yetkiler burada çıkar.
6. **Önbellek ve kuyruk:** Valkey'deki önbellek, hedef zamandan sonraki veriyi taşıyabilir; yalnız önbellek veritabanı boşaltılır. Kuyrukta, geri alınan satırlara bakan işler satırı bulamaz ve sessizce biter (BUS-05). Yayımlanmamış outbox satırlarını röle kendiliğinden yayımlar.
7. **Aç ve kaydet:** api ve worker'ı yeni örneğe bağlayıp başlat. Olay kaydına hedef zamanı, veri kaybı penceresini ve toplam süreyi (RTO) yaz.

### 4. Güvenlik olayı

1. **Tespit:** alarmlar [40-architecture.md](40-architecture.md) §16.4'teki listeden gelir (kimlik doğrulama hatası artışı, 5xx, kuyruk birikimi, `backup-verify` başarısızlığı). Her olayda `traceId` ile ilgili istekler bulunur; loglarda kişisel veri ve sır maskelidir (LOG-02).
2. **Sınırla:**
   - Oturum çalınmasından şüpheleniliyorsa herkes çıkış yaptırılır. Bunun için 3. adımdaki `post-restore` komutu canlı veritabanında da kullanılabilir (`--confirm` ile ad yazılır).
   - Sızan anahtar sır yöneticisinde döndürülür. Envanter ve rotasyon etkisi: [40-architecture.md](40-architecture.md) §14.3.
   - Şüpheli tesis içeriği 2. bölümdeki komutla kaldırılır.
3. **Kanıt:** loglar, denetim kaydı ve veritabanı anlık görüntüsü değiştirilmeden saklanır. Kanıt depoya commit edilmez (red-team test kuralları).
4. **Bildir:** kişisel veri ihlali varsa KVKK bildirimi ve etkilenenlere bilgi. Süre ve içerik **[HUKUK-UZMAN]** onayına bağlıdır.
5. **Kapat:** kök neden, zaman çizelgesi, kontrol kimliği ve kalıcı düzeltme görevi. Aynı kök neden başka uçta da aranır.

### 5. Aylık OSM güncellemesi (GEO-03)

40 §10.3'ün A senaryosu: ayda bir, elle. Komutlar yereldedir. Üretimde aynı adımlar derleme makinesinde ve ikinci `routing` örneğinde çalışır (P-03).

1. **İndir:** Geofabrik'ten Türkiye PBF'i ve aynı dizindeki `.md5` dosyası `.local/osm/<tarih>/` altına (yaklaşık 656 MB). Betikler indirmez.
2. **Doğrula:** `infra/local/valhalla.sh verify <pbf>`. MD5 tutmazsa dur; dosya yeniden indirilir.
3. **Derle:** `infra/local/valhalla.sh build <pbf> osm-tr-YYYY-AA-GG` (yerelde ~3 dk, tepe ~7 GiB).
4. **Aday motoru aç:** `infra/local/valhalla.sh candidate osm-tr-YYYY-AA-GG` (127.0.0.1:8003). Etkin motor 8002'de çalışmaya devam eder.
5. **Duman testi:**
   ```bash
   pnpm --filter @travel/api build
   pnpm --filter @travel/api routing-smoke -- --candidate http://127.0.0.1:8003 \
     --candidate-version osm-tr-YYYY-AA-GG/valhalla-3.9.3 --current http://127.0.0.1:8002 \
     --out .local/osm/smoke-osm-tr-YYYY-AA-GG.json
   ```
   Çıkış 0: geçti. Çıkış 3: sapan ya da kaybolan çiftler listelenir. Nedeni incelenir: yeni yol, kapanan köprü ya da veri hatası. Gerçek bir değişiklikse `--accept "<gerekçe>"` ile yeniden çalıştırılır. Veri hatasıysa sürüm atlanır, aday kapatılır.
6. **Etkinleştir:**
   ```bash
   VALHALLA_BASE_URL=http://127.0.0.1:8003 pnpm --filter @travel/api routing-dataset -- \
     --extract-date YYYY-AA-GG --engine-version 3.9.3 --activate --smoke .local/osm/smoke-osm-tr-YYYY-AA-GG.json
   ```
   Süre önbelleği sürüm anahtarıyla kendiliğinden geçersizleşir. api süreçleri yeni sürümü en geç 30 saniyede görür.
7. **Trafiği çevir:** `infra/local/valhalla.sh up osm-tr-YYYY-AA-GG` (8002 yeni karolarla), sonra `candidate-down`.
8. **Geri dönüş:** sorun çıkarsa önceki sürüm `up` ile açılır ve `routing-dataset -- --extract-date <önceki> --engine-version 3.9.3 --activate` ile geri etkinleşir. Geri dönüş rapor istemez.
9. **Temizlik:** `infra/local/valhalla.sh prune` silinecekleri listeler, `prune --yes` siler. Etkin ve bir önceki sürüm kalır.

### 6. Transaction dışı şema bakımı (Codex 6 D6-03; OPS-04, DAT-05)

Migrator bekleyen migration'ları ve yetki betiğini tek transaction'da uygular. Transaction içinde çalışmayan deyim migration'a yazılmaz: migrator ve CI kapısı onu reddeder ([41](41-data-model.md) §18.1 "Tek transaction ile uyum"). Büyük tabloda indeks kurmak ya da bölüm ayırmak gerekirse:

1. **Migration:** yapıyı, yetkiyi ve gerekirse indekssiz sorguya dayanıklı kodu hazırlar. İndeks adı ve tanımı migration açıklamasına yazılır.
2. **Bakım adımı:** `migrator` rolüyle, tek deyim, transaction dışında; `SET lock_timeout = '5s'` ve iş için bir `statement_timeout`. Örnek: `CREATE INDEX CONCURRENTLY IF NOT EXISTS <ad> ON <tablo> (<sütunlar>);`.
3. **Denetim:** `pg_index.indisvalid` doğru olmalı. Başarısızsa geçersiz indeks `DROP INDEX CONCURRENTLY <ad>` ile silinip 2. adım yeniden denenir.
4. **Sonraki migration:** indeksin var ve geçerli olduğunu denetler, yoksa durur.

Bu adımın komutu ilk büyük tablo ihtiyacında yazılır. Şimdilik bütün indeksler migration içinde, küçük tablolarda kuruluyor (Varsayım; [56](56-guvenlik-kanit.md) Varsayım bölümü).

### Kalan işler

- Haftalık `backup-verify` zamanlaması, yedek kovası ve sağlayıcı PITR'ı: P-03 barındırmasıyla.
- İlk RTO tatbikatı: P-03'ten sonra, kapalı beta öncesi.
- Panelde kaldırma kuyruğu, 12. ve 20. saat uyarısı ve dört gözlü yeniden yayın yazıldı (ADM-06, 24.12.2026); üretim sunucusunda denenmedi. Kapı 4 tatbikatı panelden yapılacak.
- OSM hattının üretimdeki derleme makinesi ve ikinci `routing` örneği: P-03. Haftalık otomatik hat: GEO-3b (açık beta).

## Açık soru

- Hedef zamandan sonraki silme ve iptallerin kaynağı olacak, veritabanından ayrı olay deposu hangisi? Seçim P-03 log deposuna bağlı. O gelene kadar §3 adım 4 elle ve eksik kalır (DAT-05 kısmen).
- Yedekte 35 gün kalan silinmiş kişisel veri aydınlatma metninde belirtilmeli mi? **[HUKUK-UZMAN]** ([41-data-model.md](41-data-model.md) §17).
- Bakanlık uyarısına verilen yanıtın biçimi ve kanıtın saklama süresi ne olmalı? **[HUKUK-UZMAN]**
- Türkiye'de PITR ve nesne kilidi sunan yönetilen sağlayıcı: doğrulanamadı ([40-architecture.md](40-architecture.md) §14.9).
