# travel

AI destekli hafta sonu, outdoor ve grup seyahati keşif platformu. Önce Türkiye, sonra global pazar.

**Durum:** Faz 0–4 tamamlandı (Faz 1 onayı: 10.12.2026; Faz 2–4 onayı: 11.12.2026). Kod aşaması 11.12.2026'da kullanıcı onayıyla başladı: E0 (temel platform) yürüyen iskeletinin ilk dilimi hazır. Açık ürün kararları docs/30-prd.md §16'da (S-14, S-15, S-16).

## Fikir tek cümlede

Kullanıcı ne zaman müsait olduğunu, nereden çıkacağını, bütçesini ve nasıl bir hafta sonu istediğini söylüyor. **Weekend Radar** motoru da hava durumu, müsaitlik ve doğrulanmış tesis verisine bakıp hazır planlar çıkarıyor. Grup modunda aynı plan 4–12 kişiyle oylanıyor ve masrafı paylaşılıyor.

## Dokümanlar

| Dosya | İçerik |
| --- | --- |
| [CLAUDE.md](CLAUDE.md) | Claude Code için proje bağlamı, kurallar ve fazlar |
| [docs/01-analysis.md](docs/01-analysis.md) | ChatGPT çıktısının eleştirel analizi, Faz 0 API ve hukuk doğrulaması, konumlandırma, Weekend Radar tanımı |
| [docs/02-keywords-ai-search.md](docs/02-keywords-ai-search.md) | AI asistanlarında ve web aramasında seyahat dili, anahtar kelimeler, GEO/SEO |
| [docs/03-naming.md](docs/03-naming.md) | İsim araştırması ve `.app` alan adı kontrolleri |
| [docs/10-api-feasibility.md](docs/10-api-feasibility.md) | Faz 0: ticari sağlayıcıların API/affiliate erişimi; açık veri, harita, rotalama ve hava kaynaklarının lisansı |
| [docs/11-turkey-supply.md](docs/11-turkey-supply.md) | Faz 0: Sapanca–Kartepe ve İğneada'da 55 işletmelik satış kanalı örneklemi |
| [docs/12-legal.md](docs/12-legal.md) | Faz 0: affiliate, aracılık, acentalık, belgesiz tesis, paket tur, ödeme, KVKK, AI |
| [docs/20-competitors.md](docs/20-competitors.md) | Faz 1: 40 rakip (7 küme), feature matrix, boşluk analizi, en tehlikeli rakipler |
| [docs/30-prd.md](docs/30-prd.md) | Faz 2: PRD — ilkeler, personalar, MoSCoW, Weekend Radar, grup planı, masraf defteri, admin, NFR, metrikler, açık sorular; Ek A bağlayıcı alan sözleşmesi |
| [docs/31-group-trip-journey.md](docs/31-group-trip-journey.md) | Faz 2: 12 kişilik İğneada hafta sonu, uçtan uca yolculuk (64 adım, hesaplar, sınır durumları) |
| [docs/40-architecture.md](docs/40-architecture.md) | Faz 3: modüler monolith, C4 (Mermaid), dağıtım ve ağ, "dışarıya kapalı" politikası, 68 P0 güvenlik eşlemesi, ADR'ler |
| [docs/41-data-model.md](docs/41-data-model.md) | Faz 3: ERD, tablolar, kısıtlar, indeksler, idempotency, RLS, saklama/silme, ertelenen inventory hold tasarımı |
| [docs/42-ai-architecture.md](docs/42-ai-architecture.md) | Faz 3: AI servisi, tool calling, uydurmayı engelleme, KVKK maskeleme, model seçimi, maliyet bütçesi, eval planı |
| [docs/43-api.md](docs/43-api.md) | Faz 3: API tasarımı — kimlik, yetki, hata, hız sınırı, SSE, uç katalogu, Swagger politikası |
| [docs/43-openapi.yaml](docs/43-openapi.yaml) | Faz 3: istemci API'si OpenAPI 3.1 şartnamesi (iç kullanım; yayımlanmaz) |
| [docs/43-openapi-admin.yaml](docs/43-openapi-admin.yaml) | Faz 3: admin API'si OpenAPI 3.1 şartnamesi (yalnız iç ağ) |
| [docs/50-roadmap.md](docs/50-roadmap.md) | Faz 4: iş kırılımı, kritik yol, 1 / 2 / 5 kişilik ekip senaryoları, yayın kapıları, kapalı beta planı |
| [docs/51-financials.md](docs/51-financials.md) | Faz 4: maliyet ve gelir modelleri, düşük / orta / yüksek senaryolar, duyarlılık, finansman |
| [docs/52-risks.md](docs/52-risks.md) | Faz 4: 106 risklik kayıt, ısı haritası, hukuk ve güvenlik riskleri, varsayım kaydı, ön ölüm |
| [docs/53-uygulama-plani.md](docs/53-uygulama-plani.md) | Uygulama planı ve durum: bitenler, kalan backend ve AI işleri, sonra admin → web → mobil; sahipten beklenenler |
| [docs/55-runbook.md](docs/55-runbook.md) | Operasyon runbook'u: yedek ve doğrulama, geri yükleme sonrası adımlar, 24 saatte yayından kaldırma, güvenlik olayı |
| [docs/00-chatgpt-context.txt](docs/00-chatgpt-context.txt) | İlk ChatGPT sohbetinin ham metni (doğrulanmamış iddialar içerir) |
| [docs/00-chatgpt-master-prompt.pdf](docs/00-chatgpt-master-prompt.pdf) | ChatGPT'nin kısaltılmış master prompt'u |

## Fazlar

0. Fizibilite: API ve veri erişimi, Türkiye'deki arz, hukuk
1. Rakipler ve anahtar kelime hacimleri
2. PRD ve grup seyahati kullanıcı yolculuğu
3. Mimari, veri modeli ve AI mimarisi
4. Yol haritası, finansal model ve riskler

Kodlamaya ancak Faz 3 onaylandıktan sonra geçilecek.

## Geliştirme

Ön koşullar: Node.js 26.15 (`.nvmrc`), pnpm 10.34.10, Apple `container` (yerel PostgreSQL ve Valkey için; **Docker kullanılmaz**), `ai` servisi için uv 0.9.18 ve Python 3.12 ya da 3.13.

```bash
nvm use && npm i -g pnpm@10.34.10
cp .env.example .env          # yalnız yerel, sentetik değerler
pnpm install                  # sözleşme tipleri docs/43-openapi*.yaml'dan üretilir
pnpm db:up                    # PostgreSQL 18 + PostGIS ve Valkey (Apple container); uygulama rollerini de kurar
pnpm db:migrate               # el yazımı SQL migration'lar (packages/db/migrations)
pnpm db:seed                  # sentetik katalog fikstürü ([TEST] tesisler; yalnız local/ci/staging)
pnpm --filter @travel/api build && pnpm dev:api   # http://127.0.0.1:8080, sağlık: :8090/healthz
pnpm dev:worker               # outbox rölesi + kuyruk işçileri (e-posta), sağlık: :8091/readyz
pnpm dev:web                  # http://127.0.0.1:3000 (/v1 aynı origin'den api'ye gider)
pnpm docs:api                 # Swagger UI, yalnız yerel: http://127.0.0.1:8088
(cd apps/ai && uv sync --frozen)   # ai servisi bağımlılıkları, yalnız uv.lock'tan
pnpm --filter @travel/ai dev  # ai servisi (isteğe bağlı), http://127.0.0.1:8000/readyz
```

Kontroller (CI ile aynı sıra): `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`, `pnpm test` (ai servisi pytest dahil; önce `uv sync`), `pnpm test:int`. Güvenlik matrisi (SEC-1; docs/40 §17.1) entegrasyon testlerinin parçasıdır: `apps/api/test/security-matrix.int.test.ts` her uçta kimlik, CSRF, BOLA / IDOR, BFLA, gövde doğrulaması ve yan etki yokluğunu dener. P0 kontrollerinin test kanıtlı durumu: docs/56 (SEC-2) ve red-team biçimindeki `docs/56-p0-sonuclar.yaml`. Güvenlik kapıları (CI'da `security` işi; docs/40 §17.1): `node tools/ci-gates/src/cli.ts <secrets|sast|migrations|licenses|deps|sbom>`. `deps` ağa çıkar (OSV, CISA KEV); diğerleri yerel. İstisnalar `tools/ci-gates/*.json` dosyalarında, gerekçeli ve en çok 180 gün. AI eval kapısı: `(cd apps/ai && uv run --frozen python -m travel_ai.evals --gate)`; ağa çıkmaz, kayıt kipinde koşar (`--report rapor.json` ile ayrıntı, `--write-baseline` ile temel çizgi; docs/42 §12).

**Gözlem (P-08):**

- **Log biçimi:** `LOG_FORMAT=json|pretty`. Yerelde ve CI'da varsayılan `pretty`, staging ve prod'da `json`; orada `pretty` verilirse süreç başlamaz. JSON satırında `traceId`, `spanId` ve `requestId` alanları var, her istek için bir `http.request` satırı yazılır.
- **Metrikler:** yalnız iç sağlık portunda, Prometheus metni olarak: `curl http://127.0.0.1:8090/metrics` (api), `:8091/metrics` (worker). Genel portta 404 döner.
- **İz:** gelen `traceparent` başlığı yok sayılır. İz ai servisine ve kuyruk işlerine taşınır. Ayrıntı: docs/40-architecture.md §16.

**Yedek (P-10; docs/55-runbook.md):**

- Yedek: `pnpm --filter @travel/db migrate backup --out .local/backups`. Doğrulama: `pnpm --filter @travel/db migrate backup-verify <dosya>.dump.enc` (ayrı `travel_restore` veritabanına yükler, karşılaştırır, sonra boşaltır).
- Yeni ortam değişkenleri `.env.example`'da değil, burada; mevcut `.env`'e kendi değerlerinizle eklenir:
  - `BACKUP_KEY`: 32 bayt rastgele, base64 (`openssl rand -base64 32`). `BACKUP_KEY_VERSION`: varsayılan 1.
  - `DATABASE_URL_BACKUP`: `backup_agent` rolü. Yerelde ve CI'da yoksa migrator kullanılır.
  - `DATABASE_URL_RESTORE`: migrator ile `travel_restore` veritabanı.
  - `PG_BIN`: sunucuyla aynı ana sürümde (18) `pg_dump` / `pg_restore` dizini; ör. Homebrew `libpq@18`.
  - `BACKUP_AGENT_PASSWORD`: verilirse `pnpm db:roles` `backup_agent` rolünü kurar.
- Mevcut yerel kurulumda `travel_restore` veritabanı ve `backup_agent` rolü için bir kez `pnpm db:roles` çalıştırılır.
- Resmî uyarıda tesisi yayından kaldırma (admin paneli gelene kadar): `pnpm --filter @travel/api place-takedown -- --place <uuid> --reason official_notice --ref "<evrak no>"`.

**Giriş akışını yerelde denemek** (`http://127.0.0.1:3000/giris`):

- Kapalı beta: yeni hesap için davet kodu gerekir. Admin paneli gelene kadar kod operatör komutuyla üretilir ve yalnız bir kez gösterilir:
  `pnpm --filter @travel/api build && pnpm --filter @travel/api beta-invite -- --label "yerel" --max-uses 1 --days 1`
- Yerelde e-posta gönderilmez. Giriş kodunu `worker` süreci `.local/mail/<id>.eml` dosyasına yazar (yalnız sahibi okuyabilir; git dışında). `pnpm dev:worker` çalışmıyorsa kod veritabanında şifreli bekler; worker açılınca gönderilir, 10 dakika geçtiyse gönderilmez.
- Yeni ortam değişkenleri `.env.example` içinde:
  - api: `CSRF_KEY`, `IDENTITY_PEPPER`, `WEB_ORIGINS`, `PRIVACY_NOTICE_VERSION`;
  - worker: `DATABASE_URL_WORKER`, `APP_PUBLIC_ORIGIN`, `MAIL_*`;
  - ikisi de: `EMAIL_SECRET_KEK`, `EMAIL_SECRET_KEK_VERSION`, `EMAIL_ADDRESS_HMAC_KEY`.
- Staging/prod'da e-posta sağlayıcısı seçilene kadar worker başlamaz.
- Staging/prod'da api ve worker yalnız TLS'li bağlantıyla başlar (KEY-01, NET-01; 17.12.2026): `DATABASE_URL_API` ve `DATABASE_URL_WORKER` tam bir kez `sslmode=verify-full` içerir (iç CA için `sslrootcert`), `VALKEY_URL` `rediss://` ile başlar. local ve ci döngü adresinde TLS'siz çalışır.
- CAPTCHA (AUT-02, AUT-05; 17.12.2026): `CAPTCHA_PROVIDER` `turnstile` ya da `hcaptcha`, `CAPTCHA_SECRET` (sır yöneticisinden), hCaptcha'da ayrıca `CAPTCHA_SITE_KEY`. Staging/prod sağlayıcısız, sağlayıcının herkese açık test sırrıyla ya da örnek sırla başlamaz. Local/ci'de varsayılan kapalıdır: giriş kodu ve plana katılma eşiği aşılınca istek pencere sonuna dek 429 `captcha-required` alır. ci'de CAPTCHA yalnız yerel taklitle (`CAPTCHA_STUB_BASE_URL`, loopback) açılır. Doğrulama adresleri kodda sabittir; sağlayıcıya istemci IP'si gönderilmez. Turnstile widget'ı `action` olarak `otp_request` ya da `trip_join` kullanır.
- Mevcut bir yerel kurulumda yeni `app_worker` rolü için bir kez `pnpm db:roles` çalıştırılır.

**Katalog okuma uçlarını yerelde denemek** (`pnpm db:seed` sonrası):

- Web'de: `http://127.0.0.1:3000/tesisler` (liste ve filtre) ve tesis ayrıntısı. `pnpm dev:api` ve `pnpm dev:web` birlikte çalışmalı.
- `curl http://127.0.0.1:8080/v1/regions`, `curl 'http://127.0.0.1:8080/v1/places?category=accommodation&limit=2'`; sonraki sayfa yanıttaki `page.nextCursor` ile.
- Yeni ortam değişkeni: api `CURSOR_KEY` (sayfalama imlecinin imza anahtarı; mevcut `.env`'e `.env.example`'daki satır eklenir).
- Yeni ortam değişkeni (16.12.2026): api `PAYOUT_KEK` ve `PAYOUT_KEK_VERSION` (IBAN zarf şifrelemesinin anahtar kaynağı ve sürümü, LED-04). Mevcut `.env`'e kendi rastgele değerinizle (en az 32 karakter, diğer anahtarlardan farklı) ve `PAYOUT_KEK_VERSION=1` eklenir; yoksa api başlamaz. Sonra `pnpm db:migrate`. IBAN özelliği bayrakla kapalı başlar (`ledger.payout_info.enabled`).
- Yeni ortam değişkeni (12.12.2026): api `REDIRECT_KEY` (dış bağlantı yönlendirme token'ının imza anahtarı; mevcut `.env`'e kendi rastgele değerinizle eklenir, diğer anahtarlardan farklı olmalı). Sonra `pnpm db:migrate` ve `pnpm db:seed`.
- Dış bağlantılar: `curl -i http://127.0.0.1:8080/v1/places/<id>` yanıtındaki `contactChannels[].redirectUrl` (`/r/...`) ile `curl -i http://127.0.0.1:8080/r/<token>` → `302` ve `Location`.
- Fikstür gerçek tesis değildir: adlar `[TEST]` önekli, belge numaraları `SYN-` önekli. İletişim kanalları kimseye ulaşmaz: numaralar atanamayan `+90 000` aralığında, web adresleri `.test` alan adında. Üretim profilinde sentetik satır varsa api ve worker başlamaz.
- İlçe araması ve kayıtlı çıkış noktası (GEO-01): `curl 'http://127.0.0.1:8080/v1/districts?q=kadikoy'`. Kayıtlı çıkış noktaları (`/v1/me/saved-origins`) oturum ve CSRF ister; konum H3 r8 hücresine yuvarlanarak saklanır. Fikstürde 7 ilçe var; bunların dışındaki nokta `origin_outside_tr` alır.
- Tesis hava durumu (WX-01): `curl 'http://127.0.0.1:8080/v1/places/<placeId>/weather'` (varsayılan bugünden 7 gün; `?from=YYYY-MM-DD&to=YYYY-MM-DD` ile en çok 16 gün ileri). `.env`'de `WEATHER_PROVIDER=disabled` (varsayılan) iken yanıt `status: unavailable` döner. Yerelde gerçek tahmin için `WEATHER_PROVIDER=open_meteo` ve `OPEN_METEO_BASE_URL=https://api.open-meteo.com` (ücretsiz host, yalnız ticari olmayan geliştirme; anahtar verilmez). Staging ve üretim yalnız `https://customer-api.open-meteo.com` ve `OPEN_METEO_API_KEY` ile başlar. Testler sağlayıcı yerine yerel taklit sunucu kullanır. Hava gösteren istemci "Weather data by Open-Meteo.com" bağlantısını göstermelidir.
- Sürüş süresi (GEO-02): `geo` modülü radar ve grup radarı için hücre → tesis süresini verir (henüz HTTP ucu yok; RAD-B kullanacak). `.env`'de `ROUTING_PROVIDER=disabled` (varsayılan) iken süreler kuş uçuşundan "yaklaşık" hesaplanır. Yerelde gerçek süre için Valhalla (imaj elle ve onayla çekilir, betik indirmez):
  1. Türkiye PBF'ini ve Geofabrik'in `.md5` dosyasını `.local/osm/` altına indirin (656 MB; depoya girmez), sonra `infra/local/valhalla.sh verify <pbf>` (MD5'i karşılaştırır, `<pbf>.sha256` yazar; `build` bu kayıt olmadan ya da dosya sonradan değiştiyse çalışmaz).
  2. `infra/local/valhalla.sh build .local/osm/<klasör>/turkey-YYMMDD.osm.pbf osm-tr-YYYY-AA-GG` (8 çekirdek, ~3 dk, tepe ~7 GiB; karolar `.local/valhalla/` altında, 1,2 GB).
  3. `infra/local/valhalla.sh up osm-tr-YYYY-AA-GG` (127.0.0.1:8002) ve `.env`'e `ROUTING_PROVIDER=valhalla`, `VALHALLA_BASE_URL=http://127.0.0.1:8002`.
  4. `pnpm db:migrate`, sonra sürümü kaydedip etkinleştirin: `pnpm --filter @travel/api build && VALHALLA_BASE_URL=http://127.0.0.1:8002 pnpm --filter @travel/api routing-dataset -- --extract-date YYYY-AA-GG --engine-version 3.9.3 --activate`.
  - **Aylık OSM güncellemesi (GEO-03; docs/55 §5):** yeni sürümü `verify` ve `build` ile derleyin, `infra/local/valhalla.sh candidate <yeni>` (127.0.0.1:8003) ile aday motoru açın, `pnpm --filter @travel/api routing-smoke -- --candidate http://127.0.0.1:8003 --candidate-version osm-tr-YYYY-AA-GG/valhalla-3.9.3 --current http://127.0.0.1:8002 --out .local/osm/smoke-<yeni>.json` ile 20 sabit çifti karşılaştırın (%15 üstü sapma ya da kaybolan bağlantı çıkış 3; inceleyip kabul ederseniz `--accept "<gerekçe>"`). Etkin bir sürüm varken `routing-dataset --activate` yeni sürüm için `--smoke <rapor>` ister; daha önce etkin olmuş sürüme dönüş istemez. Sonra `up <yeni>`, `candidate-down`; eski karoları `prune` (önce listeler, `--yes` ile siler; etkin ve bir önceki kalır).
  - `worker` gece 01:10–06:10 saatte bir `travel-matrix-prewarm` ile İstanbul ilçe merkezlerinden ve son 30 günün hücrelerinden yayındaki konaklamalara süreleri önceden hesaplar. Ölçümler ve sınırlar: [docs/40-architecture.md](docs/40-architecture.md) §10. Süre gösteren istemci "Sürüş süreleri OpenStreetMap verisiyle hesaplanır (© OpenStreetMap katkıcıları, ODbL)" atfını göstermelidir. Testler Valhalla yerine yerel taklit sunucu kullanır.
- Radar araması (RAD-A): `POST /v1/radar/searches` girdiyi doğrular (alan bazında 422), çıkış noktasını H3 r8 hücresine yuvarlar ve aramayı 30 gün saklar; `GET /v1/radar/searches/<id>` kullanıcı aramasını yalnız sahibine, anonim aramayı çıkış noktası gizli olarak döner. Arama hazır plan üretir (RAD-B): menzil, açıklık, evcil hayvan, kapasite, "şart" etiketleri ve katı bütçeyle filtreler; sıralama sürümündeki ağırlıklarla skorlar ve skor dökümünü, en çok 3 nedeni, maliyet aralığını, zaman çizelgesini, uyarıları ve yönlendirme bağlantılarını döner. Planlar aramayla birlikte saklanır ve okumada aynı döner. Sonuç yoksa en çok 3 gevşetme önerisi döner (menzili artır, şartı tercihe çevir, tarihi kaydır, bütçeyi esnet); her önerinin plan sayısı değiştirilmiş sorgunun gerçek sonucudur (RAD-09). `GET /v1/radar/ranking` "Nasıl sıralıyoruz?" sayfası için etkin sıralama sürümünün ağırlıklarını ve açıklamasını döner (RAD-08). `GET /v1/radar/searches/{searchId}/plans/{planId}` plan ayrıntısını arama ile aynı yetki kuralıyla döner. Bileşene bağlı güncel rezervasyon bağlantıları ve sabit beyan bu yanıttadır; fiyatın yaşı okuma anına göre yeniden değerlendirilir (PLC-05). Anonim arama `platform.feature_flag` içindeki `radar.anonymous.enabled` ile açılıp kapanır (en geç 30 sn'de etkili; değiştirme admin dilimiyle gelecek). Örnek: `curl -i -X POST http://127.0.0.1:8080/v1/radar/searches -H 'content-type: application/json' -d '{"timeWindow":{"preset":"next_weekend"},"origin":{"districtId":"<ilçe kimliği>"},"maxDriveMinutes":120,"party":{"adults":2}}'`. `worker` her gece 03:45'te `radar-retention` ile süresi geçen aramaları siler.
- Grup planı (GRP-C, GRP-01): `POST /v1/trips` boş plan ya da Radar planından plan açar (`fromPlan`; ilk tarih ve plan seçeneği, organizatörün kısıtları aramadan). Oluşturma `Idempotency-Key` ister; kullanıcı en çok 20 aktif planın organizatörü olabilir. `GET /v1/trips` yalnız üye olunan planları imleçle listeler; `GET` ve `PATCH /v1/trips/{tripId}` sürümle (`version`) okur ve düzenler; `POST /v1/trips/{tripId}/status` durum geçişini PRD §6.3 tablosuyla yapar. Yetki her uçta aynı sırayla denetlenir: üyelik (404), rol (403), durum (409), sürüm (409). Veritabanında satır düzeyi güvenlik ve durum tetikleyicisi ikinci bariyerdir.
- Davet linki (GRP-02): `POST /v1/trips/{tripId}/invites` 256 bit token üretir; yalnız hash'i saklanır, token bir kez döner (tekrar oynatma şifreli saklanır). Süre 1–60 gün (varsayılan 14), kullanım sınırı 1–30 ya da sınırsız, plan başına en çok 10 etkin davet. Listeleme ve iptal yalnız organizatörlere; iptal anında geçerli. `GET /v1/invites/{token}` oturumsuz önizlemedir: başlık, bölge, tarih; üye adı yok. Geçersiz her token aynı 404'ü alır; token başına ayrı hız sınırı var.
- Davete katılım (GRP-03): `POST /v1/invites/{token}/join` kayıtlı kullanıcıyı üye, oturumsuz kişiyi görünen adla misafir yapar. Misafir yalnız bu plana bağlı `__Host-gsid` oturumu alır (30 gün, kullanıldıkça uzar; en çok 180 gün) ve yalnız bu planı görür. Aynı tarayıcıdan tekrar katılım yeni üye açmaz. Token, kullanım sayacı, üye satırı ve oturum tek transaction'dadır. IP ve plan başına saatte 10 deneme.
- Misafiri hesaba yükseltme (ACC-04): misafir, misafir çerezi olan tarayıcıda e-posta koduyla hesap açar (beta kodu gerekmez, bayrakla kapatılabilir) ya da hesabına girer. Üyelik onayla `POST /v1/me/guest-memberships/claim` ile bağlanır: rol `member` olur, oylar ve harcamalar korunur, misafir oturumları kapanır ve kullanıcı oturumu yenilenir. Misafir başka cihazdan davet linki ve katılırken verdiği adresle plana döner (`guest_rejoin`); adres ilk kez doğrulanınca önceki misafir oturumları kapanır.
- RSVP ve üye listesi (GRP-04): üye kendi RSVP'sini verir (Geliyorum, Belki, Gelemiyorum; evcil hayvan ve boş koltuk). Yalnız kendi kaydına yazar; değer değişmezse sürüm artmaz. Üye listesinde başka üyelerin kısıtlarından yalnız ilçe, menzil, "bütçe kısıtı var" ve şart etiketleri görünür; koordinat ve bütçe tutarı veritabanından da okunamaz.
- Rol ve üyelik yönetimi (GRP-14): organizatör en çok 3 ortak organizatör atar ve sahipliği bir kayıtlı üyeye devreder (eski organizatör ortak organizatör olur; misafire devir yok). Organizatör ve ortak organizatör üye çıkarır; üye plandan ayrılır, organizatör önce devreder. Çıkarılan misafirin oturumları aynı anda kapanır. Planda her zaman bir organizatör kalır; veritabanı da denetler.
- Misafir birleştirme ve cihaz bağlama (GRP-14): aynı kişi iki cihazdan iki kez katıldıysa organizatör birleştirmeyi önerir, kişi cihazlarından birinde onaylar; misafir e-posta koduyla kendisi de birleştirebilir. Hesap planda zaten üyeyse misafir kaydı o üyeliğe birleşir. Kaynak kaydın oturumları aynı anda kapanır; diğer cihaz 10 dakikalık tek kullanımlık kodla bağlanır, kaba kuvvette plandaki kodlar iptal olur.
- Üye kısıtları (GRP-05 birinci parça): her üye kendi çıkış noktasını (ilçe, nokta ya da kayıtlı nokta; yaklaşık 1 km'ye yuvarlanır), menzilini, bütçesini ve şart etiketlerini girer. Diğer üyeler, organizatör dahil, yalnız ilçe adını, menzili ve "bütçe kısıtı var" bilgisini görür.
- Grup radarı (GRP-05): `POST /v1/trips/{tripId}/radar` gelen ve belki gelen üyelerle organizatörün kısıtlarıyla arar. Her üyenin menzili sert filtredir; yol skoru en uzak ve ortalama yolu birlikte sayar. Herkese uyan yoksa çoğunluğa uyan en iyi 3 plan "X kişi için menzil dışında" uyarısıyla döner. Bütçe en düşük sınırdır; tutar ve üyelerin çıkış noktası yanıtta yoktur. Arama planın üyelerine açıktır.
- Tarih oylaması (GRP-06): organizatör 1–10 tarih seçeneğiyle oylama açar; üyeler ve misafirler "Uygun / Olabilir / Uygun değil" der ve oyunu değiştirir. Sonuç önce az "Uygun değil", sonra çok "Uygun" sırasıyla; eşitlikte erken tarih önde. Anonim oylamada yalnız toplamlar görünür. Son tarihi gelen oylamayı worker her dakika kapatır. Grup radarı tarih verilmezse öndeki seçeneği kullanır.
- Plan oylaması (GRP-07): organizatör Radar planlarından ya da tek tesislerden en çok 8 seçenekle oylama açar; her kart grubun katılımcılarıyla hesaplanır (kişi başı tahmin "Geliyorum" sayısıyla, en uzun yol, seçili tarihlerin havası, belge numarası). Üyelerin kısıtlarıyla çelişen seçenek eklenir ama uyarı taşır ("Evcil hayvanı kabul etmiyor: 1 üye"). Üyeler en çok 3 seçeneği sıralar (3/2/1 puan). Tarih ya da "Geliyorum" sayısı değişince kartlar yeniden hesaplanır; oylar korunur, değişen kartta "Bilgiler değişti" rozeti çıkar.
- Karar kilidi (GRP-08): organizatör bir tarih ve bir plan seçeneğini kilitler; kazanan oylardan sunucuda hesaplanır, farklı seçimde gerekçe zorunludur ve üyelere gösterilir. Kararın kartı karar tarihleri ve "Geliyorum" sayısıyla sabitlenir; "Rezervasyonu kim yapıyor?" bir üyeye atanabilir (platform rezervasyon yapmaz). Açık oylamalar kapanır. Seçilen tarihe "Olabilir" ya da "Uygun değil" diyen üyeden RSVP teyidi istenir. Karar gerekçeyle yeniden açılabilir; eski kararlar geçmişte kalır. Karardaki tesis yayından kalkarsa üyeler yalnız tesis adı ve ilçesini görür ("Tesis artık listelenmiyor"); organizatör bildirimi için olay yazılır, tesis geri gelince tam kart döner.
- Kişi başı maliyet (GRP-09): plan seçeneği ya da karar için "Geliyorum" sayısına göre güncel tahmin; "Belki'ler de gelirse" senaryosu ayrı. Konaklama için iki kombinasyon önerilir (en ucuz, en az ünite); organizatör elle seçebilir, kişi sayısı artıp seçim yetmezse öneriye dönülür ve uyarı gösterilir. Ortak pay (konaklama ve ortak manuel kalemler) gelenlere bölünür; evcil hayvan ücreti ve aktivite kişiye özeldir. Organizatör "tahmini" manuel kalem ekler (en çok 20; masraf defterine geçmez). Tutarlar aralıktır ve "Tahmini tutardır; fiyatı tesisle teyit edin." uyarısı her zaman görünür. Karar kilitlenince o anın maliyeti değişmez bir görüntü olarak saklanır; sonradan RSVP, kalem ya da kombinasyon değişirse güncel görünüm farkı bildirir ve iki görünüm yan yana gösterilebilir.
- Ortak program (GRP-10): misafir dahil her üye gün, saat, başlık, not, tesis ya da deneyim ve sorumlu kişiyle öğe ekler ve düzenler; başkasının öğesini yalnız organizatörler siler. Aynı öğeyi iki kişi düzenlerse ikincisi güncel hâli görür (sürüm çakışması). Karar kilitlenince seçilen Radar planının zaman çizelgesi karar tarihlerine kaydırılarak taslak öğeler olarak aktarılabilir (tesisten eklenen seçenekte varış ve dönüş). Plan başına en çok 100 öğe.
- WhatsApp paylaşım kartı (GRP-12): davet linki ve karar sayfası için 1200×630 önizleme görseli (plan adı, bölge, tarih, karar varsa tesis adı; kişisel veri yok). Adres imzalıdır; yanlış imza, iptal edilen davet ya da değişen karar aynı 404'ü alır. Görsel ağsız ve kısıtlı bir alt süreçte çizilir; çizim başarısızsa varsayılan kart döner.
- "Kim ne getiriyor" listesi (GRP-11): misafir dahil her üye ad, adet ve üstlenen kişiyle öğe ekler, üstlenir ve tamamlandı diye işaretler; başkasının öğesini yalnız organizatörler siler. Aynı öğeyi iki kişi aynı anda üstlenirse ikincisi güncel hâli görür. Kamp şablonu 12 öğeyi tek seferde ekler; listede aynı adla olanı atlar. Plan başına en çok 100 öğe.
- Apple ve Google ile giriş (ACC-02, web): kullanıcı Apple ya da Google ile hesap açar ya da girer. Sağlayıcının doğruladığı e-posta mevcut bir hesaba aitse otomatik bağlanmaz; aynı tarayıcıda e-postaya gelen kodla bağlanır. Yeni hesap kapalı betada davet kodu (ya da plandaki misafir üyelik) ister. İstemci kimlikleri girilene kadar kapalıdır.
- Mobil oturum (SES-M): mobil uygulama e-posta koduyla ya da Apple/Google ile girer ve çerez yerine 15 dakikalık erişim token'ı ile 30 günlük, her kullanımda değişen yenileme token'ı alır. Eski bir yenileme token'ı yeniden gelirse o cihazın oturumu kapanır. Çıkış, tüm cihazlardan çıkış ve hesap silme erişimi hemen keser. İmza anahtarı verilene kadar kapalıdır.
- Veri dışa aktarma (ACC-07): kullanıcı son 10 dakikada giriş yaptıysa verilerinin JSON dökümünü ister; 24 saat içinde bir kez, 15 dakikalık tek kullanımlık bağlantıyla indirir. Belge indirme anında üretilir; başka üyelerin adları girmez. Çıkış yapınca bağlantı geçersiz olur.
- Rıza tercihleri (ACC-06): kullanıcı analitik ve pazarlama iletisi iznini ayrı ayrı verir ya da geri alır; aydınlatma metninin okunduğu sürümle kaydedilir. Kayıtlar silinmez. Pazarlama e-postası yalnız güncel izni olan hesaba gider. İzinler 15 dakikada bir İYS'ye aktarılmak üzere sıraya girer; İYS bağlantısı seçilene kadar aktarım kapalıdır.
- Analitik (PLT-01): üçüncü taraf analitik aracı yok. Sunucu, ürün olaylarını (plan açma, davet, katılım, RSVP, oy, karar, harcama, transfer…) yalnız başarılı yanıttan sonra sayar. Günlük toplam sayaç herkes için tutulur ve kişiye bağlanmaz. Analitik izni veren kullanıcıda olay ayrıca takma kimlikle kaydedilir; ad, e-posta, serbest metin ve IP yazılmaz. İzin geri alınınca ya da hesap silinince bu kayıtlar silinir. Haftalık North Star (kararı kilitlenmiş, en az 3 "Geliyorum" alan plan) ve olay hunisi `pnpm --filter @travel/api analytics-report` ile okunur.
- Asistan (AI-0): doğal dille arama, plan anlatımı ve grup kararı özeti şimdilik kapalı (`ai.enabled`, `ai.narration.enabled`, `ai.summary.enabled`). Karar özeti AI kapalıyken şablon metin döner. Uçlar 503 `ai-unavailable` döner ve istemci forma ya da plan kartına döner; Radar ve grup planı AI olmadan tam çalışır. AI, KVKK aktarım kararı ve AI servisi hazır olunca bayrakla açılacak.
- AI servisi (AI-S): `apps/ai` ayrı süreçtir, veritabanına bağlanmaz. Yerelde açmak isteğe bağlıdır; açılmazsa asistan uçları kapalı kalır. Ayarlar ortam değişkeniyle verilir: api `AI_SERVICE_URL` + `AI_SVC_JWT_PRIVATE_KEY` (Ed25519, ikisi birlikte); worker `AI_REFERENCE_TRANSPORT=file`, `AI_REFERENCE_DIR` (mutlak yol), `AI_REFERENCE_SIGNING_KEY` (Ed25519, servis anahtarından farklı); ai `AI_SVC_JWT_PUBLIC_KEY_API`, `AI_REFERENCE_PUBLIC_KEY`, `AI_REFERENCE_TRANSPORT=file`, `AI_REFERENCE_DIR`. worker paketi her gece 02:35'te yazar; `ai` geçerli paket olmadan hazır olmaz. Model sağlayıcısı `AI_LLM_PROVIDER` ile seçilir: `none` (varsayılan; ayrıştırma 503) ya da yalnız local/ci'da `scripted`. `scripted`, `AI_LLM_SCRIPT_FILE` (mutlak yol) senaryosundan okur ve ağa çıkmaz. Gerçek sağlayıcı, model seçim kapısı (AI-E) ve KVKK kararından sonra eklenecek. Ayrıştırmayı denemek için ayrıca `ai.enabled` bayrağı açılmalı. Bütçe defteri (AI-03): api'ye `AI_MODEL_ID` verilir (ai'ın döndürdüğü model kimliği; yerelde `scripted`). Bu model için `assistant.model_price` tablosunda geçerli bir fiyat satırı yoksa ücretli çağrı başlamaz. Admin paneli gelene kadar satırı sahip rolü (`migrator`) girer: sağlayıcı, model, milyon token başına mikro-USD giriş ve çıkış fiyatı, fiyatın kaynak adresi (https) ve doğrulama tarihi. Fiyat değişince eski satır `valid_to` ile kapatılır, yeni satır eklenir; satır silinmez.
- Performans (PERF): `pnpm --filter @travel/api perf` yük testini test veritabanında koşar (Radar, tesis sayfası, grup planı sayfası, davet önizleme, oy yazma) ve NFR-01 bütçeleriyle karşılaştırır; `--profile stress` iki kat yük uygular. Dışarıya istek atmaz. Son ölçüm: docs/40-architecture.md §13.5.
- Hesap silme (ACC-05): kullanıcı son 10 dakikada giriş yaptıysa hesabını silebilir; bütün oturumlar hemen biter ve hesap sahibine e-posta gider. 14 gün içinde giriş yapıp geri alabilir; bu sürede yalnız profil, geri alma ve çıkış açıktır. Sonra hesap kalıcı silinir: planlarda "Silinmiş üye" kalır (harcamalar korunur), organizatörlük ortak organizatöre ya da en eski kayıtlı üyeye geçer; kimse yoksa plan 30 gün sonra silinir ve misafirlere bildirilir.
- Mobil push (NOT-03, sunucu tarafı): cihaz kaydı ve silme; oylama, karar, tesis, transfer, teyit isteği ve hava uyarısı kayıtlı üyenin cihazlarına bir kez; metinde kişisel veri yok; push sağlayıcısı seçilene kadar kapalı.
- Zamanlanmış bildirimler (NOT-J): oylamanın son 24 saatinde oy vermemiş üyelere hatırlatma; başlangıca 3 gün kala hava uyarısı (rüzgâr ≥ 50 km/sa ya da yağış olasılığı ≥ %70); bitişten sonra plan tamamlanır ve masraf defteri hatırlatılır, 90 gün sonra arşivlenir; karar verilmeden tarihleri geçen plan organizatöre hatırlatılır.
- E-posta bildirimleri (NOT-02): oylama açıldı, karar kilitlendi ya da açıldı, karardaki tesis değişti ve katılım teyidi isteği doğrulanmış adrese hemen gider; yeni üye ve harcama değişiklikleri her akşam 19:00'da günlük özet olarak gelir. Hepsi işlem iletisidir. Yerelde e-postalar `MAIL_FILE_DIR` klasörüne dosya olarak yazılır.
- Uygulama içi bildirim (NOT-01): plana katılım, oylama açılış ve kapanışı, karar kilidi ve RSVP teyit isteği, karardaki tesisin durumu, harcama ve transfer olayları ilgili üyelere bildirim olarak düşer; işlemi yapan kendine bildirim almaz. `GET /v1/notifications` ile listelenir, `POST /v1/notifications/read` ile okundu işaretlenir. Dağıtımı worker yapar.
- Defter CSV dışa aktarma (LED-05): organizatör 15 dakika geçerli, tek kullanımlık bir indirme bağlantısı ister. Dosya Türkçe Excel biçiminde (`;`, `,`, BOM): harcamalar ve onaylı transferler, her üyeye etkisi ve toplam net durum. IBAN ve transfer notu içermez.
- IBAN paylaşımı (LED-04; bayrakla kapalı): kayıtlı kullanıcı IBAN'ını ekler (mod-97 ile doğrulanır, şifreli saklanır, yalnız maskeli okunur; kaydetmek için son 10 dakikada giriş gerekir). Tam IBAN yalnız o kişiye borcu olan plan üyesine, hesaplaşma ekranında kopyalamak için gösterilir; her gösterme kaydedilir. Ödeme başlatan bağlantı yok.
- "Gönderdim / Aldım / Almadım" (LED-03): borçlu transferi gönderdiğini işaretler, alacaklı "Aldım" ile onaylar ya da "Almadım" ile itiraz eder; borçlu onaydan önce geri alabilir ya da itirazdan sonra yeniden işaretleyebilir. Yalnız onaylanan transfer borç durumundan düşer. Platform transferi doğrulamaz, para tutmaz ve aktarmaz.
- Borç durumu ve hesaplaşma (LED-02): her üyenin net durumu (ödediği − payına düşen) ve en az sayıda transferle hesaplaşma önerisi ("Deniz, Barış'a 5.113,29 TL gönderecek"). Tutarlar kuruştur, toplam net her zaman sıfırdır. Platform para tutmaz ve aktarmaz; transfer kullanıcıların kendi bankası üzerinden yapılır.
- Masraf defteri, harcama (LED-01): misafir dahil her üye harcama ekler (ödeyen, tutar, açıklama, kategori, tarih). Bölüşüm eşit, paylı (ör. 2:1:1) ya da tutar bazlı olabilir ve alt küme seçilebilir. Kuruş kalanı üye kimliği sırasıyla dağıtılır; aynı girdi hep aynı sonucu verir. Eklemede Idempotency-Key zorunlu. Düzenleme ve silmeyi ekleyen ya da organizatör yapar; her değişikliğin önceki ve sonraki değeri kaydedilir, silinen harcama "silindi" olarak görünür. Aynı gün, tutar ve kategoride ikinci harcama "olası mükerrer" işaretlenir. Plan başına en çok 500 harcama.
- Koltuk özeti (GRP-04 AC4): plan yanıtı "Geliyorum" diyenlerin araç sayısını, boş koltuk toplamını, araçsız gelen kişi sayısını ve koltuk açığını taşır. Kim kimin aracında bilgisi yok.
- Takvime ekle (GRP-13): karar kilitlenince her üye (misafir dahil) planı `.ics` dosyası olarak indirir. Tüm gün etkinlik; başlıkta plan adı, konumda tesis adı ve ilçe. Üye adı dosyada yok. Karar yeniden kilitlenirse yeni dosya takvimdeki aynı kaydı günceller.
- Denetim düzeltmeleri (D-01–D-07, 15.12.2026): idempotent tekrar, saklı yanıtı dönmeden önce kişinin plandaki güncel üyeliğine ve rolüne bakar. Paylaşım kartı imzası veritabanında üretilir ve denetlenir. Plan ve oylama yazması veritabanında da yalnız organizatörlere açıktır. Misafir e-postası uygulama rolüne kapalıdır. Hata logunda serbest metin yoktur. Paylaşım okumasının önbellek süresi linkin ömrünü aşmaz. Yeni fonksiyonlar PUBLIC'e kapalı doğar.
- Plan paylaşım linki (PLC-06): grup açmadan bir Radar planının salt okunur linki. Link 256 bit rastgele token taşır; kopyada paylaşanın kimliği, çıkış noktası, yol süresi ve puanı yok. 30 gün geçerli; plan başına en çok 10 link. Okuma kimliksiz; fiyat yaşı ve tesisin yayın durumu okuma anında uygulanır.
- Gerçek ilçe listesi (veri editörünün derlediği JSON; biçim `packages/db/src/load-districts.ts` başında): `pnpm db:load-districts /yol/ilceler.json --dry-run` önce doğrular, `--dry-run` olmadan yazar. Var olan ilçenin kimliği korunur, dosyada olmayan ilçe silinmez.
- `worker` saatlik `license-expiry` işiyle süresi geçen belgeli tesisi askıya alır ve 150. gün yeniden doğrulama görevini açar. Görünüm, iş çalışmasa da süresi geçen belgeyi gizler. Günlük `partition-maintenance` işi aylık bölümleri 3 ay önceden açar.

| Dizin | İçerik |
| --- | --- |
| `apps/api` | NestJS `api` süreci (`/v1`) ve `worker` süreci (`src/worker.ts`: outbox rölesi, BullMQ işçileri); modüller `src/modules/*`, ortak katman `src/platform` |
| `apps/ai` | Python/FastAPI `ai` servisi (veritabanısız): servis JWT doğrulaması, imzalı referans paketi, maskeleme; LLM uçları AI-01'den itibaren |
| `apps/web` | Next.js kullanıcı web'i (yalnız sunum; yetki kararı api'de) |
| `packages/db` | SQL migration çalıştırıcısı, migration'lar, yetki betiği |
| `packages/contract` | OpenAPI'den üretilen sözleşme: tipler, operasyon tablosu (hız sınıfı, idempotency, kimlik türü) ve istek gövdesi şemaları |
| `tools/api-docs` | Yerel Swagger UI (üretime girmez) |
| `infra/local` | Apple `container` ile yerel servisler |

