# 40 — Mimari

Tarih: 11 Aralık 2026 · Hazırlayan: Claude · Faz 3 · Durum: İlk tur onaylandı (11.12.2026)

**Okuma notu.** Bu doküman bir şartnamedir; çalışan kod, repo iskeleti ya da paket kurulumu içermez (CLAUDE.md kural 1). İçindeki Mermaid diyagramları, tablolar ve YAML/SQL parçaları yalnız açıklama amaçlıdır. Bağlayıcı girdi [30-prd.md](30-prd.md): kapsam ilkeleri İL-01…İL-12, §12 NFR, Ek A sözleşmesi ve Ek B izlenebilirlik. Bu turda web'den okunan her kaynak "erişim: 11.12.2026" ile işaretlidir. Faz 0/1 dokümanlarından gelen bilgi bölüm numarasıyla bağlanmıştır. Güvenlik kontrolleri kullanıcının red-team kataloğundan alındı (`redteam controls --priority P0`, 68 kontrol, erişim: 11.12.2026). Kardeş Faz 3 dokümanları: [41-data-model.md](41-data-model.md) (veri modeli), [42-ai-architecture.md](42-ai-architecture.md) (AI), [43-api.md](43-api.md) ve [43-openapi.yaml](43-openapi.yaml) (API sözleşmesi). Bu dokümanın onlarla arayüz noktaları §20'de.

**Kısaltmalar.** `api` = istemci API süreci (NestJS), `api-admin` = admin API süreci (aynı kod tabanı), `worker` = BullMQ işçileri, `ai` = iç AI servisi (FastAPI), `routing` = Valhalla, `web` / `admin-web` = Next.js uygulamaları. "Alan" = ürün alan adı (marka adı seçilmediği için `<alan>` yer tutucusu kullanıldı). "İç alan" = yalnız özel DNS'te çözülen yönetim alan adı (`<iç-alan>`).

---

## 1. Yönetici özeti

### Doğrulanmış
- Ürünün sert kısıtları PRD'de: belgesiz tesis yayımlanmaz (İL-01), para hareketi yok (İL-03), LLM olgu üretmez (İL-08), OSM ve OTA verisi kendi kataloğumuzla birleştirilmez (İL-11), sistem dışarıya kapalıdır (İL-12, NFR-05, NFR-07) ([30-prd.md](30-prd.md) §1, §12).
- Türkiye'de bugün yönetilen Kubernetes, nesne deposu ve KMS'yi aynı Türkiye bölgesinde sunan tek hiper-ölçek bulut **Huawei Cloud TR-Istanbul**. Ancak standart "RDS for PostgreSQL" ürününün bu bölgedeki varlığı resmi sayfada doğrulanamadı; yalnız FlexusRDS (MySQL/PostgreSQL) listeleniyor ([Huawei bölge listesi](https://support.huaweicloud.com/intl/en-us/intl_faq/en-us_topic_0115884695.html), [FlexusRDS](https://support.huaweicloud.com/intl/en-us/productdesc-flexus/pd_0000.html), erişim: 11.12.2026). Ayrıntı §9.
- AWS İstanbul'da tam bir bölge değil, **Local Zone** açtı (GA, 20.05.2026). Listede RDS yok; S3 yalnız One Zone-IA ([AWS duyurusu](https://aws.amazon.com/about-aws/whats-new/2026/05/aws-local-zones-istanbul-turkiye/), erişim: 11.12.2026). Google Cloud Türkiye bölgesini duyurdu; Turkcell'in KAP bildirimine göre 2028–2029'da açılması bekleniyor ([Google Cloud blog](https://cloud.google.com/blog/products/infrastructure/new-google-cloud-region-coming-to-turkiye/), [KAP](https://kap.org.tr/en/Bildirim/1515880), erişim: 11.12.2026).
- Valhalla (MIT) isokron ve süre matrisini yerleşik sunuyor. OSRM'de yerleşik isokron yok. GraphHopper açık kaynak sürümünde matris API'si yok ([Valhalla isochrone](https://valhalla.github.io/valhalla/api/isochrone/), [OSRM #5910](https://github.com/Project-OSRM/osrm-backend/issues/5910), [GraphHopper open source](https://www.graphhopper.com/open-source/), erişim: 11.12.2026). Ayrıntı §10.
- Tercih edilen stack'te iki lisans/bakım değişikliği var: MinIO topluluk deposu arşivlendi ve "artık bakımı yapılmıyor" diyor; Redis 8, RSALv2 / SSPLv1 / AGPLv3 üçlü lisansıyla dağıtılıyor ([minio/minio](https://github.com/minio/minio), [Redis lisansları](https://redis.io/legal/licenses/), erişim: 11.12.2026). Ayrıntı §3.

### Varsayım
- Kapalı beta trafiği düşük: aylık aktif kullanıcı binler düzeyinde; NFR-02 tasarım hedefi tepe 20 Radar araması/sn ([30-prd.md](30-prd.md) §12). Mimari bunu 10 kat büyümeye yeniden tasarımsız taşımalı.
- Ekip ilk 6–8 ayda 1–2 geliştirici. Bu, işletim yükünü düşük tutan seçimleri (yönetilen veritabanı, Kubernetes'i erteleme, tek kod tabanı) öne çıkarır. Senaryolar [50-roadmap.md](50-roadmap.md)'de.

### Öneri
Ana kararlar (her biri §19'da ADR olarak):
1. **Modüler monolith** (NestJS, TypeScript): PRD Ek A.1'deki 13 modül tek kod tabanında, her modülün kendi Postgres şeması var. Sınırlar CI'da bağımlılık kurallarıyla zorlanır (§4).
2. **İki ayrı API süreci:** `api` yalnız `/v1` rotalarını, `api-admin` yalnız `/admin/v1` rotalarını kaydeder. `api-admin` internetten erişilemez; ayrı alan adı, zero-trust ağ geçidi, SSO + MFA (§8).
3. **Aynı origin:** Kullanıcı web'i ve istemci API'si aynı host altında yol bazlı yönlendirilir (`https://<alan>/v1/*` → `api`). Tarayıcı için CORS izni hiç verilmez; `__Host-` oturum çerezi tek host'a bağlı kalır (§8).
4. **Ayrı iç AI servisi** (FastAPI) korunur; veritabanına bağlanmaz, yalnız LLM sağlayıcısına çıkış yapar. Maliyet defteri `assistant` modülünde, rezervasyon modeliyle (§3, §6.5).
5. **Rotalama Valhalla**; isokron sınırı yapılandırmada 240 dk'ya çıkarılır; sürüş süreleri (H3 hücresi, tesis) çifti için önbelleğe alınır (§10).
6. **Tek veri deposu PostgreSQL** (PostGIS, pg_trgm, pgvector, h3). Elasticsearch yok. Olaylar transactional outbox → BullMQ (§12).
7. **Altlık harita statik PMTiles** (Protomaps şeması) CDN'den; MVP'de karo sunucusu (`tiles`) çalıştırılmaz (§10).
8. **Barındırma Türkiye'de.** Kısa liste: Huawei Cloud TR-Istanbul ve yerli Bulutistan. Seçimden önce PostGIS/pgvector ve yönetilen PostgreSQL'in bölgede bulunduğu yazılı teyit edilmeli (§9).
9. **Kubernetes ertelenir.** Kapalı beta 3 VM + yönetilen PostgreSQL ile başlar; konteynerler non-root ve imzalı imajla çalışır (§7, §9).
10. **Güvenlik:** 68 P0 kontrolün 64'ü bu mimaride bir bileşene bağlandı ve "Doğrulanacak"; 4'ü (TOK-04, PWD-01, PWD-03, PWD-04) gerekçeli "Uygulanmaz" (§14).

### Açık soru
- Barındırma sağlayıcısı: Huawei TR-Istanbul'da yönetilen PostgreSQL + PostGIS + pgvector var mı? Bulutistan DBaaS hangi veri merkezinde ve hangi eklentilerle? (§9, S-10)
- CDN/WAF'ın TLS'i Türkiye dışında sonlandırması yurt dışı aktarım sayılır mı? **[HUKUK-UZMAN]** (§9)
- LLM, e-posta ve push sağlayıcılarının yurt dışında olması (NFR-09) için KVKK çözümü. **[HUKUK-UZMAN]** ([12-legal.md](12-legal.md) §8)

---

## 2. Mimari ilkeler ve kısıtlar

### Doğrulanmış
- Kapsam ilkeleri İL-01…İL-12 ve NFR-01…NFR-16, PRD'de bağlayıcı olarak tanımlı ([30-prd.md](30-prd.md) §1, §12).
- Weekend Radar ilkesi: "motorun gücü veriden gelir; LLM niyeti yapılandırır ve sonucu anlatır" ([01-analysis.md](01-analysis.md) "Weekend Radar motoru"; [30-prd.md](30-prd.md) §4).
- Red-team kataloğunda arıza davranışı iki kontrolle tanımlı: ARC-05 (bağımlılık başına güvenli azaltılmış çalışma) ve EXC-01 (yetki, imza, kota ve doğrulama yollarında istisna = ret) (`redteam controls ARC-05 EXC-01 --full`, erişim: 11.12.2026).

### Varsayım
- İlkeler, 1–5 geliştiricilik bir ekibin karar yorgunluğunu azaltmak için yazıldı. Bir ilkeyi çiğneyen tasarım, ADR ile gerekçelendirilmeden kabul edilmez.

### Öneri

**Mimari ilkeler (MP).** Sağ sütun ilkenin dayanağıdır.

| Kod | İlke | Mimarideki sonuç | Dayanak |
| --- | --- | --- | --- |
| MP-01 | **Veri önce, LLM sonra.** Fiyat, belge no, süre, mesafe ve hava yalnız deterministik servislerden gelir. LLM yalnız niyeti yapılandırır ve hazır nesneyi anlatır. | Radar hattı LLM olmadan uçtan uca çalışır. `ai` servisi yalnız `assistant` modülünden çağrılır ve hiçbir veri deposuna erişmez. Anlatım sayı doğrulayıcısından geçer. | İL-08, AI-01, AI-03 (PRD AI-03 AC1) |
| MP-02 | **Güvenlik yolunda fail-closed.** Kimlik, yetki, imza, kota, CAPTCHA ve şema doğrulamasında her istisna ret üretir. | Merkezi istisna filtresi: yetki/kota/imza yolunda yakalanan hata `401/403/429/503` olur, asla geçiş olmaz. Yığın izi dışarı çıkmaz. | EXC-01, ARC-05 |
| MP-03 | **Kritik olmayan bağımlılıkta kontrollü bozulma (fail-soft).** Hava, AI, rotalama ve harita çökerse ürün daralarak çalışır. | Her dış bağımlılık için devre kesici, zaman aşımı ve açık "bozulmuş" durum alanı (`weatherStatus`, `routingStatus`). Matris §18. | ARC-05, PRD §4.6, §4.7, AI-03 AC2 |
| MP-04 | **Dışarıya kapalılık.** Public API yok; üretimde OpenAPI/Swagger rotası hiç kayıtlı değil; admin ve iç servisler internetten erişilemez. | `api` ve `api-admin` ayrı süreç; iç servisler özel alt ağda; origin yalnız CDN'den erişilebilir. §7, §8. | İL-12, NFR-05, NFR-07, NET-02, NET-04, API-01 |
| MP-05 | **Yayın kuralı iki katmanda.** Belgesi doğrulanmamış konaklama hiçbir yüzeye çıkmaz. | Uygulama sorgusu + veritabanı görünümü. `api` çalışma rolü katalog tablolarını yalnız `v_published_*` görünümleri üzerinden okuyabilir. | İL-01, AZ-02 |
| MP-06 | **Para hareketi yok.** Ödeme sağlayıcısı, ödeme SDK'sı, banka derin bağlantısı mimaride bulunmaz. | Bağımlılık taramasında ödeme SDK'ları yasak listede. IBAN yalnız şifreli saklanır ve kopyalanır. | İL-03, LED-04 AC4 |
| MP-07 | **Veri lisansı yalıtımı.** OSM verisi yalnız rotalama ve altlık haritada; OTA/partner içeriği yalnız `outbound` bileşeninde; Overture yalnız iç araştırma şemasında. | OSM'den katalog şemasına aktarım yolu yoktur. Overture verisi `research` şemasında, `api` rolüne kapalı (0076, 24.12.2026; yetki testi `migrations.int`). | İL-11, [10-api-feasibility.md](10-api-feasibility.md) Öneri 2, B7 |
| MP-08 | **Veri minimizasyonu.** Ham konum saklanmaz; LLM'e giden metin maskelenir; analitik rızaya bağlı. | Koordinat istek sınırında H3 r8 hücresine yuvarlanır ve ham değer bellekte bile işlem sonrası atılır. Maskeleme `assistant` modülünde, `ai` servisine gitmeden önce. | İL-10, NFR-08 |
| MP-09 | **Deterministik sıralama.** Aynı girdi + aynı `rankingVersion` + aynı veri sürümü = aynı sıra. | Skor fonksiyonu saf (yan etkisiz) ve sürümlü; önbellek anahtarı sürümleri içerir. | PRD §4.3, NFR-16 |
| MP-10 | **Modül sınırı kodda ve veritabanında.** Modül başka modülün tablosuna dokunmaz; yalnız yayımlanmış servis arayüzünü ya da olayını kullanır. | Şema başına modül; CI'da bağımlılık kuralı ve SQL şema denetimi. §4. | PRD Ek A.1 |
| MP-11 | **Tek doğruluk kaynağı OpenAPI.** Spec'te olmayan rota build'i düşürür. | CI'da gerçek rota tablosu ↔ spec karşılaştırması. §17. | NFR-06, API-01 |
| MP-12 | **Veri Türkiye'de.** Birincil veritabanı, yedekler, nesne deposu ve log deposu Türkiye'de. | Yurt dışına yalnız sözleşmeli işleyenlere ve en az veriyle çıkılır; çıkış (egress) allowlist'le sınırlı. §9. | NFR-09 **[HUKUK-UZMAN]** |
| MP-13 | **Küçük ekip için basitlik.** Yönetilen servis, yönetilebilir sayıda dağıtım birimi, tek dil ağırlığı. | Kubernetes ertelenir; tek NestJS kod tabanı iki süreç olarak çalışır; Python yalnız `ai` servisinde. | NFR-02 varsayımı |
| MP-14 | **Durumsuz uygulama süreçleri.** Oturum, kuyruk, kilit ve önbellek süreç belleğinde tutulmaz. | `api`, `web`, `worker` yatay ölçeklenir. Bellek içi kilit çoklu kopya için yeterli sayılmaz. | NFR-02, BUS-02 |
| MP-15 | **İstemciye güvenme.** IP, rol, plan kimliği, fiyat, durum ve Host değeri yetki kararında istemciden alınmaz. | Aktör bağlamı sunucuda oturumdan türetilir; IP yalnız güvenilir vekil zincirinden. | ARC-02, NET-03, MAIL-01 |

**Kısıtlar (değiştirilemez girdiler).**

| Kısıt | Kaynak | Mimari etkisi |
| --- | --- | --- |
| Ödeme, rezervasyon ve inventory hold MVP'de yok | Ortak brief; [30-prd.md](30-prd.md) §3 | Ödeme/rezervasyon modülü, dağıtık işlem (saga) ve stok kilidi tasarlanmadı. |
| Affiliate yönlendirme ve platform içi rezervasyon ayrı modeller | CLAUDE.md kural 5 | MVP'de yalnız affiliate yönlendirme (`outbound`). Platform içi rezervasyon ileride ayrı bir bounded context olarak eklenir; `outbound` ile birleştirilmez (§4). |
| Konum H3 çözünürlük 8 | Ortak brief | `geo` modülü; `originCellId` her yerde aynı biçim. |
| Hava önbelleği 0,1° ızgara | Ortak brief; PRD §4.6 | `weather` modülü anahtar biçimi §13. |
| Para kuruş int8, TRY; zaman UTC; kimlik UUIDv7; token ≥128 bit, SHA-256 hash | PRD Ek A.7 | Tüm modüller; [41-data-model.md](41-data-model.md). |
| REST + JSON, `/v1`, RFC 9457, imleç sayfalama, `Idempotency-Key`, `version` ile iyimser kilit | PRD Ek A.8 | `platform` modülü ortak ara katmanları; [43-api.md](43-api.md). |

### Açık soru
- MP-08 (ham koordinatın hiç saklanmaması) ile "Ben zaten katıldım" gibi akışlarda cihaz konumu kullanılması çelişmiyor; ancak hata ayıklama loglarında koordinat görünmemesi için log redaksiyonunun koordinat alanlarını da kapsaması gerekiyor. Kabul edilebilir mi? (§16)
- MP-13 gereği Kubernetes'in ertelenmesi, sağlayıcı yönetilen Kubernetes'i ucuza veriyorsa yeniden değerlendirilmeli (§9).

---

## 3. Stack değerlendirmesi

### Doğrulanmış

Lisans ve sürüm durumu, resmi kaynaklardan (erişim: 11.12.2026):

| Bileşen | Lisans | Güncel sürüm (11.12.2026) | 2024–2026 önemli değişiklik | Kaynak |
| --- | --- | --- | --- | --- |
| Next.js | MIT | 16.5 (02.12.2026) | Temmuz 2026'dan beri takvimli güvenlik sürümü programı. React Server Components'te kimlik doğrulamasız RCE (CVE-2025-55182, CVSS 10.0, 03.12.2025); Next.js 15.x ve 16.x etkilendi. | [license](https://github.com/vercel/next.js/blob/canary/license.md), [güvenlik programı](https://nextjs.org/blog/next-security-release-program), [react.dev](https://react.dev/blog/2025/12/03/critical-security-vulnerability-in-react-server-components), [NVD](https://nvd.nist.gov/vuln/detail/CVE-2025-55182) |
| Expo / React Native | MIT / MIT | Expo SDK 58 (15.10.2026), RN 0.88 | SDK 55 ile Legacy Architecture desteği bitti. | [expo LICENSE](https://github.com/expo/expo/blob/main/LICENSE), [RN LICENSE](https://github.com/facebook/react-native/blob/main/LICENSE), [SDK 58](https://expo.dev/changelog/sdk-58) |
| NestJS | MIT | 12.6.3 (26.11.2026) | 11.x hâlâ yama alıyor. | [LICENSE](https://github.com/nestjs/nest/blob/master/LICENSE), [releases](https://github.com/nestjs/nest/releases) |
| FastAPI / Pydantic | MIT / MIT | Doğrulanmadı | Lisans değişikliği bulunamadı. | [FastAPI](https://github.com/fastapi/fastapi/blob/master/LICENSE), [Pydantic](https://github.com/pydantic/pydantic/blob/main/LICENSE) |
| Node.js | MIT (doğrulanmadı) | Active LTS v26 (EOL 30.04.2029); v24 ve v22 bakımda | Node 27'den itibaren yılda bir ana sürüm, her biri LTS. | [nodejs/Release](https://github.com/nodejs/Release) |
| PostgreSQL | PostgreSQL License | 19.0 (19.11.2026); 18.7 | Her ana sürüm 5 yıl desteklenir. | [licence](https://www.postgresql.org/about/licence/), [versioning](https://www.postgresql.org/support/versioning/) |
| PostGIS | GPL-2.0-or-later (bazı bileşenler MIT/BSD/Apache) | 3.7.0 (30.10.2026) | Tiger Geocoder ve Address Standardizer ayrı projeler oldu. | [LICENSE.TXT](https://github.com/postgis/postgis/blob/master/LICENSE.TXT), [news](https://postgis.net/news/) |
| pgvector | PostgreSQL License | 1.0.0 (08.12.2026) | — | [LICENSE](https://github.com/pgvector/pgvector/blob/master/LICENSE), [CHANGELOG](https://github.com/pgvector/pgvector/blob/master/CHANGELOG.md) |
| H3 / h3-pg | Apache-2.0 / Apache-2.0 | H3 4.6.0; h3-pg 4.5.0 | h3-pg `postgis/h3-pg` altına taşındı. | [H3](https://github.com/uber/h3/blob/master/LICENSE), [h3-pg](https://github.com/postgis/h3-pg) |
| Redis | 7.2 ve öncesi BSD-3; 7.4 RSALv2/SSPLv1; 8.x RSALv2 / SSPLv1 / AGPLv3 (seçmeli) | 8.x (alt sürüm doğrulanamadı) | 2024 lisans değişikliği; 8.0 ile AGPLv3 seçeneği. | [redis.io/legal/licenses](https://redis.io/legal/licenses/) |
| Valkey | BSD-3-Clause (Linux Foundation) | 9.2.2 (09.12.2026) | BullMQ dokümanı Valkey ve Dragonfly'ı uyumlu veri deposu sayıyor. | [COPYING](https://github.com/valkey-io/valkey/blob/unstable/COPYING), [valkey.io](https://valkey.io/), [BullMQ](https://docs.bullmq.io/) |
| BullMQ | MIT (Pro sürümü ticari) | 6.7.11 (02.12.2026) | 6.0 (30.07.2026): değiştirilebilir backend, açık kaynakta PostgreSQL backend; eski repeatable jobs kaldırıldı. | [LICENSE](https://github.com/taskforcesh/bullmq/blob/master/LICENSE), [changelog](https://docs.bullmq.io/changelog), [PostgreSQL](https://docs.bullmq.io/guide/postgresql) |
| MinIO | AGPL-3.0 | Depo 25.04.2026'da arşivlendi | README: "THIS REPOSITORY IS NO LONGER MAINTAINED"; topluluk sürümü yalnız kaynak kod; 2025-05 sürümünde gömülü konsol "deprecated". | [minio/minio](https://github.com/minio/minio), [RELEASE.2025-05-24](https://github.com/minio/minio/releases/tag/RELEASE.2025-05-24T17-08-30Z) |
| SeaweedFS / Garage / Ceph | Apache-2.0 / AGPL-3.0 / LGPL-2.1 veya 3 | Doğrulanmadı | — | [SeaweedFS](https://github.com/seaweedfs/seaweedfs/blob/master/LICENSE), [Garage](https://github.com/deuxfleurs-org/garage), [Ceph](https://github.com/ceph/ceph/blob/main/COPYING) |
| Docker Engine (Moby) | Apache-2.0 | Doğrulanmadı | Docker Desktop: 250'den az çalışan **ve** yıllık geliri 10 milyon $'dan az işletmede ücretsiz. | [moby LICENSE](https://github.com/moby/moby/blob/master/LICENSE), [Desktop lisansı](https://docs.docker.com/subscription/desktop-license/) |
| GitHub Actions | Hizmet (SaaS) | — | Dahil kullanım aylık dolar kredisi olarak (Free $12, Team $18); standart Linux dakikası $0,006; self-hosted runner ücretsiz (Mart 2026 için duyurulan ücret ertelendi). | [Actions faturalama](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [2026 değişiklikleri](https://github.com/resources/insights/2026-pricing-changes-for-github-actions) |
| OpenTelemetry | Apache-2.0; CNCF Graduated (2026) | — | JS ve Python SDK'larında traces ve metrics Stable, logs Development. | [CNCF](https://www.cncf.io/projects/opentelemetry/), [diller](https://opentelemetry.io/docs/languages/) |
| ORM adayları | Prisma Apache-2.0; Drizzle Apache-2.0; TypeORM MIT; Kysely MIT | — | — | [Prisma](https://github.com/prisma/prisma/blob/main/LICENSE), [Drizzle](https://github.com/drizzle-team/drizzle-orm/blob/main/LICENSE), [TypeORM](https://github.com/typeorm/typeorm/blob/master/LICENSE), [Kysely](https://github.com/kysely-org/kysely/blob/master/LICENSE) |

- Trivy ekosisteminde Mart 2026'da tedarik zinciri saldırısı oldu (CVE-2026-33634): zararlı v0.69.4 yayımlandı, `trivy-action` etiketleri zorla değiştirildi. Danışma metni GitHub Actions'ın "full, immutable commit SHA" ile sabitlenmesini öneriyor ([GHSA-69fq-xp46-6x23](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23), erişim: 11.12.2026). Bu, §17'deki CI kurallarının dayanağı.

### Varsayım
- Maliyet sütunlarındaki "düşük / orta / yüksek" bir işletim ve öğrenme yükü tahminidir, ölçülmedi. Para cinsinden maliyet [51-financials.md](51-financials.md)'de.
- Ekibin ana dili TypeScript. Python yalnız AI servisi için ek bir dil.

### Öneri

#### 3.1 Bileşen bazında değerlendirme

Sütunlar: **1 / 2 / 5 dev** = o büyüklükte bir ekip için toplam yük (kurulum + işletim + öğrenme).

| Katman | Tercih (CLAUDE.md) | Alternatif(ler) | Tercihin artısı | Tercihin eksisi | 1 dev | 2 dev | 5 dev | Karar |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Kullanıcı web'i | **Next.js** | Remix / React Router, SvelteKit, Astro + SPA | SSR ile misafir davet sayfası hızlı açılır; OG görseli ve `noindex` kontrolü kolay; geniş ekosistem; Expo ile ortak React bilgisi. | Sunucu tarafı yüzeyi büyük: RSC (CVE-2025-55182) ve middleware geçmişte ciddi açık verdi; sık sürüm, bağımlılık yükü. Middleware güvenlik sınırı sayılamaz. | Orta | Düşük | Düşük | **Kabul.** Next.js yalnız sunum katmanı (BFF değil): yetki kararı `api`'de verilir. Server Actions kullanılmaz; veri değiştiren her çağrı `/v1` API'sine gider. Güvenlik sürümleri 72 saat içinde uygulanır (§17). |
| Admin web'i | **Next.js** (ayrı uygulama) | React SPA (Vite) + statik barındırma; hazır admin çatısı | Tek UI teknolojisi; aynı bileşen kütüphanesi. | Admin'in SSR'a ihtiyacı yok; ek sunucu yüzeyi. | Düşük | Düşük | Düşük | **Kabul, ama statik dışa aktarım (SPA) modunda** önerilir: `admin-web` sunucu kodu çalıştırmaz, `api-admin` ile aynı origin'den servis edilir. Böylece RSC/SSR saldırı yüzeyi admin tarafında yok olur. |
| Mobil | **Expo React Native** | Flutter, yerel (Swift/Kotlin), yalnız PWA | Tek kod tabanı; web ile TypeScript ve tip paylaşımı; `@expo/app-integrity` ile App Attest/Play Integrity sarmalayıcısı var (alpha). | Yerel modül gerektiren harita (MapLibre) entegrasyonu ek iş; Expo sürüm ritmine bağımlılık. | Yüksek | Orta | Düşük | **Kabul, ama MVP'de Should.** Misafir akışı yalnız web'de tam (NFR-13). 1 geliştiricide mobil, web Must'ları bittikten sonra başlar ([50-roadmap.md](50-roadmap.md)). |
| İstemci ve admin API | **NestJS** (TypeScript) | Fastify/Express + elle modül yapısı; Go; Kotlin/Spring | Modül, DI, guard ve interceptor yapısı modüler monolith'e uygun; OpenAPI dekoratörleri; ekip dili. | Dekoratör ağırlıklı "sihir"; OpenAPI'yi koddan üretme eğilimi design-first ilkesine (NFR-06) ters düşebilir; soğuk başlatma ve bellek Go'dan yüksek. | Düşük | Düşük | Düşük | **Kabul.** Spec elle yazılır ([43-openapi.yaml](43-openapi.yaml)); kod spec'e uyar, spec koddan üretilmez. CI rota ↔ spec karşılaştırması yapar. |
| AI servisi | **Python / FastAPI** (ayrı servis) | NestJS içinde `assistant` modülü (TypeScript LLM SDK'larıyla) | Ayrı süreç: LLM anahtarı ve LLM'e çıkış izni yalnız bu serviste; eval ve maskeleme araçlarında Python ekosistemi; bağımsız zaman aşımı ve eşzamanlılık sınırı. | İkinci dil ve çalışma zamanı; şema iki yerde (TS + Pydantic); servisler arası kimlik ve ağ; 1 geliştiricide bakım yükü. Ayrıntı §3.2. | Yüksek | Orta | Düşük | **Ortak karar korunur** (ayrı FastAPI). Eksileri §3.2'deki azaltmalarla yönetilir. |
| Birincil veri deposu | **PostgreSQL + PostGIS + pgvector** (+ pg_trgm, h3) | PostgreSQL + ayrı arama (Elasticsearch/OpenSearch); MySQL; ayrı vektör DB | Coğrafi sorgu, tam metin/trigram, vektör ve işlem tek yerde; outbox aynı transaction'da; tek yedek. | PostGIS GPL-2.0-or-later: yalnız sunucuda çalışır, dağıtılmaz; mühendislik görüşüyle risk düşük, yine de lisans envanterine girer. Yönetilen hizmette eklenti sürümü sağlayıcıya bağlı; h3 eklentisi her sağlayıcıda olmayabilir. | Düşük | Düşük | Düşük | **Kabul.** h3 eklentisi yoksa H3 hesabı uygulama katmanında yapılır, hücre kimliği `bigint` olarak saklanır. |
| Kuyruk, hız sınırı, önbellek | **Redis + BullMQ** | Valkey + BullMQ; BullMQ PostgreSQL backend; pg-boss benzeri Postgres kuyruğu | BullMQ olgun; zamanlanmış iş, yeniden deneme, öncelik; Redis atomik sayaçları hız sınırı için ideal. | Redis 8 lisansı (RSALv2/SSPLv1/AGPLv3) yönetilen hizmette önemsiz, kendi barındırmada değerlendirme ister; ek bir durumlu bileşen. | Düşük | Düşük | Düşük | **Kabul, Redis protokolü uyumlu herhangi bir yönetilen hizmetle.** Kendi barındırmada Valkey (BSD-3) tercih edilir. BullMQ PostgreSQL backend'i izlenir; Redis gereksinimini kaldırmaz (hız sınırı ve önbellek). |
| Nesne deposu | **S3 / MinIO** | Sağlayıcının S3-uyumlu deposu (Huawei OBS, Bulutistan STaaS); SeaweedFS; Garage | S3 API taşınabilir. | **MinIO topluluk deposu arşivlendi ve bakımı yapılmıyor**; hazır binary yok. Üretimde kendi MinIO kurmak artık savunulamaz. | Düşük | Düşük | Düşük | **Değişiklik:** Üretimde sağlayıcının Türkiye'deki S3-uyumlu deposu; yerelde SeaweedFS (Apache-2.0). MinIO kullanılmaz. |
| Konteyner | **Docker** | Podman; doğrudan systemd + binary | Standart imaj biçimi (OCI); geliştirici deneyimi. | Docker Desktop ticari lisans eşiği (250 çalışan / 10 M$) — erken aşamada sorun değil. | Düşük | Düşük | Düşük | **Kabul.** Üretimde Docker Engine (Apache-2.0) ya da sağlayıcının konteyner çalışma zamanı; imajlar distroless/minimal, non-root (OPS-03). |
| Orkestrasyon | (tercihte yok) | Yönetilen Kubernetes; VM + konteyner (compose/systemd) | — | — | K8s: Yüksek; VM: Düşük | K8s: Orta; VM: Düşük | K8s: Düşük | **VM + konteyner ile başla; ölçek ya da ekip 3+ olunca yönetilen Kubernetes** (§9 büyüme yolu). |
| CI/CD | **GitHub Actions** | GitLab CI (kendi barındırma); sağlayıcının CI'ı | Kod deposuyla bütünleşik; geniş eylem ekosistemi; OIDC ile kısa ömürlü bulut kimliği (sağlayıcı desteklerse). | Üçüncü taraf eylemler tedarik zinciri riski (Trivy olayı); kaynak kod ve CI logları ABD'de (kişisel veri girmemeli). | Düşük | Düşük | Düşük | **Kabul.** Eylemler commit SHA ile sabit; üretim dağıtımı ayrı onaylı ortamdan; CI loglarında kişisel veri yok (§17). |
| Gözlemlenebilirlik | **OpenTelemetry** | Sağlayıcıya özgü ajanlar; doğrudan SaaS SDK'ları | Satıcıdan bağımsız; JS/Python traces + metrics stable. | Logs sinyali JS/Python'da hâlâ Development; arka uç (depolama/pano) ayrıca seçilmeli. | Orta | Düşük | Düşük | **Kabul.** Traces + metrics OTel; loglar yapılandırılmış JSON (trace kimliğiyle) ve collector üzerinden. Arka uç Türkiye'de (§16). |
| Rotalama | (PRD: OSRM ya da Valhalla) | OSRM, GraphHopper, ORS | Valhalla: isokron + matris yerleşik, MIT. | Bellek/derleme süresi ölçülmedi; Türkiye extract'ı için kaynak boyutu doğrulanmadı. | Orta | Orta | Düşük | **Valhalla** (§10). |
| Altlık harita | (PRD: kendi karo ya da Mapbox) | Mapbox; MapTiler; kendi PMTiles | PMTiles statik dosya + CDN; sunucu yok; MapLibre (BSD) istemciler. | Stil ve Türkçe etiket özelleştirmesi emek ister. | Düşük | Düşük | Düşük | **Protomaps PMTiles** (§10). |

#### 3.2 AI servisi: ayrı Python servisi mi, NestJS içinde mi?

Ortak karar "ayrı FastAPI servisi". Bu karar korunuyor, ama dürüst bir karşılaştırma:

| Ölçüt | Ayrı `ai` servisi (FastAPI) | NestJS içinde `assistant` modülü |
| --- | --- | --- |
| Sır izolasyonu (KEY-02) | LLM API anahtarı yalnız `ai` sürecinde. `api` ele geçirilse bile anahtar doğrudan okunamaz. | Anahtar `api` sürecinde; `api`'nin her açığı anahtarı da açar. |
| Ağ çıkışı (NET-04) | LLM sağlayıcısına çıkış izni yalnız `ai` alt ağına verilir; `api`'nin internete çıkışı dar kalır. | `api`'ye LLM sağlayıcısına çıkış izni gerekir. |
| Arıza izolasyonu (ARC-05) | LLM yavaşlığı `api` iş parçacıklarını ve bağlantı havuzunu tüketmez; `ai` kendi eşzamanlılık sınırını uygular. | Yavaş LLM çağrıları Node olay döngüsünü bloklamaz, ama bağlantı ve bellek baskısı aynı süreçte. |
| Prompt injection etki alanı (AI-01) | `ai` hiçbir veri deposuna bağlanmaz; araçları salt okunur ve istekte gönderilen bağlamla çalışır. En kötü durumda yanlış bir `RadarQuery` önerir; o da şema doğrulamasından geçer. | Araçlar `api` sürecinde çalışır; yanlış yapılandırılmış bir araç veritabanına erişebilir. |
| Eval ve maskeleme araçları | Python ekosistemi (NLP, değerlendirme kütüphaneleri) daha zengin. | TS'de daha az seçenek; ama MVP için regex + sözlük tabanlı maskeleme yeterli olabilir. |
| Dil ve şema tekrarı | `RadarQuery`, `PlanSuggestion` şemaları iki dilde. **Azaltma:** tek JSON Schema kaynağı [43-openapi.yaml](43-openapi.yaml) bileşenlerinden; Pydantic ve TS tipleri bundan üretilir; CI farkı yakalar. | Tek dil, tek tip sistemi. |
| Gecikme | Özel ağda bir ek atlama (ms düzeyi; ölçülmedi). NFR-01 "AI ayrıştırma p95 ≤ 3 sn" içinde ihmal edilebilir. | Ek atlama yok. |
| Servis kimliği | mTLS ya da `aud=ai` servis JWT'si gerekir (ARC-04, TOK-02). | Gerekmez. |
| İşletim yükü | Ek imaj, ek dağıtım, ek pano, ek bağımlılık taraması (Python). 1 geliştiricide belirgin yük. | Yok. |
| Maliyet defteri (AI-03) | Defter `assistant` modülünde (PRD Ek A.1). `ai` çökerse çağrının maliyeti bilinemeyebilir; **rezervasyon modeliyle** çözülür (§6.5). | Defter ile çağrı aynı süreçte; daha basit. |

**Sonuç ve azaltmalar.**
- Ayrı servis, KEY-02 / NET-04 / AI-01 açısından ölçülebilir bir güvenlik kazancı veriyor. Bu kazanç, PRD'nin "AI kapalıyken tam işlev" (AI-03 AC1) ilkesiyle birleşince ek işletim yükünü haklı çıkarıyor.
- `ai` servisi **durumsuz** ve **veritabanısız**. Girdisi: kullanıcı metni (maskeleme `ai` içinde ve fail-closed: maskeleme çalışmazsa LLM çağrılmaz) + bütçe rezervasyon kimliği (`rsv`) ve tavanı (`maxCostMicros`). Çıktısı: aday yapı + kullanım (token, model, süre) + `snapshotVersion`.
- Referans verisi (etiket sözlüğü, ilçe tablosu, bölge listesi, tatil takvimi, maskeleme sözlükleri) `worker` tarafından gece üretilen, Ed25519 ile imzalı bir paket olarak `ai-reference` bucket'ına yazılır. `ai` paketi salt okunur çeker, imzasını doğrular; yanıttaki `snapshotVersion` `api`'nin sözlüğünden eskiyse `api` yanıtı atar ([42-ai-architecture.md](42-ai-architecture.md)). Böylece `ai`'nin `api`'ye ya da veritabanına çıkışı olmaz; tek iç erişimi bu bucket'ı okumaktır.
- 1 geliştiricili senaryoda AI zaten Should; `ai` servisi kapalı betanın ikinci yarısına kadar dağıtılmayabilir. Bayrak `ai.enabled=false` iken `ai` hiç çalışmaz.
- **Geri dönüş yolu:** `assistant` modülü bir arayüz (port) arkasında `ai` istemcisini kullanır. İleride ekip, AI'ı NestJS içine almaya karar verirse yalnız bağdaştırıcı değişir. Bu, [42-ai-architecture.md](42-ai-architecture.md) ile uyumlandırılmalı.

#### 3.3 Diğer stack kararları (kısa)

| Konu | Karar | Gerekçe |
| --- | --- | --- |
| ORM / sorgu katmanı | Seçim [41-data-model.md](41-data-model.md)'ye bırakıldı. Ölçüt: ham SQL'e kolay iniş (PostGIS, `FOR UPDATE SKIP LOCKED`, RLS için `SET LOCAL`), şema başına modül, migration'ın uygulama rolünden ayrı çalışması. | INP-02, DAT-04, AZ-02 |
| Node.js sürümü | Active LTS v26. | 30.04.2029'a kadar destek ([nodejs/Release](https://github.com/nodejs/Release), erişim: 11.12.2026). |
| PostgreSQL sürümü | Sağlayıcının sunduğu en yeni ana sürüm, en az 16 (ortak brief). 18/19 tercih edilir. | 5 yıllık destek penceresi. |
| Paylaşılan tipler | Monorepo: `web`, `admin-web`, `api` (iki süreç), `worker`, `mobile` tek TS çalışma alanında; `ai` ayrı Python paketi. Tipler OpenAPI'den üretilir. | NFR-06; şema tekrarını azaltmak. |
| Görsel işleme | `worker` içinde ayrı, düşük yetkili bir süreçte (alt süreç/konteyner) yeniden kodlama. Kütüphane seçimi uygulamada; lisansı seçimde doğrulanacak. | FIL-02 |

### Açık soru
- Admin'i statik SPA olarak dağıtmak, admin ekibinin ileride SSR gerektiren bir özellik (ör. rapor PDF'i) istemesi halinde yeniden değerlendirilmeli mi?
- h3 Postgres eklentisi seçilen yönetilen hizmette yoksa, hücre hesabını uygulamada yapmak 41'deki indeks tasarımını etkiler mi? ([41-data-model.md](41-data-model.md))
- Redis 8 (AGPLv3 seçeneği) ile Valkey arasında, yönetilen hizmet hangisini sunuyorsa o seçilecek. Sağlayıcı yönetilen Redis'i Türkiye bölgesinde sunuyor mu? (Huawei DCS için doğrulanamadı; §9.)

---

## 4. Modüler monolith ve domain sınırları

### Doğrulanmış
- Modül listesi, sorumlulukları ve sahip olunan varlıklar PRD Ek A.1'de bağlayıcı ([30-prd.md](30-prd.md) Ek A.1).
- Olayların Postgres transactional outbox → BullMQ ile taşınması ortak teknik karar (ortak brief).
- BUS-05 kartı iş oluşturma, yürütme ve teslimin ayrı yetki noktaları olmasını ve "çift yan etki" olmamasını istiyor (`redteam controls BUS-05 --full`, erişim: 11.12.2026).

### Varsayım
- Tek veritabanı ve tek süreç içinde modüller arası senkron çağrılar aynı transaction'a katılabilir. Bu, modüler monolith'in dağıtık işlem gerektirmeyen en büyük avantajı; servis ayrıştırıldığında bu çağrılar olaya dönüştürülür.

### Öneri

#### 4.1 Modül kataloğu

Her modül kendi Postgres şemasına sahiptir (şema adı = modül adı). "Arayüz" sütunu, modülün dışarı açtığı servis metotlarının (facade) özetidir; tam imzalar uygulama aşamasında.

| Modül | Sorumluluk | Şema / sahip olunan veri | Dışa açtığı servis arayüzü (özet) | Yayımladığı olaylar | Dinlediği olaylar |
| --- | --- | --- | --- | --- | --- |
| `platform` | Bayrak, ayar, idempotency, hız sınırı, denetim kaydı, güvenlik olayı, outbox, analitik sayaçları | `platform`: FeatureFlag, Setting, IdempotencyKey, AuditLog, SecurityEvent, OutboxEvent, AnalyticsEvent | `flags.isEnabled()`, `settings.get(key, version?)`, `idempotency.run(actor, key, bodyHash, fn)`, `rateLimit.consume(scope, id, cost)`, `audit.record(entry)`, `security.emit(event)`, `outbox.publish(event)` | `platform.setting.changed`, `platform.flag.changed` | — |
| `identity` | Kullanıcı, kimlik doğrulama (OTP, OIDC), oturum, refresh ailesi, misafir oturumu, beta daveti, bekleme listesi, rıza, kayıtlı çıkış noktası, admin kullanıcısı | `identity`: User, AuthIdentity, Session, RefreshTokenFamily, OtpChallenge, BetaInvite, WaitlistEntry, ConsentRecord, SavedOrigin, AdminUser | `auth.requestOtp()`, `auth.verifyOtp()`, `auth.oidcCallback()`, `sessions.resolve(token)`, `sessions.revokeAll(userId, reason)`, `guests.issueTripSession(memberId)`, `users.get(userId)`, `consents.has(userId, purpose)`, `admins.resolve(oidcClaims)` | `identity.user.created`, `identity.user.email_verified`, `identity.user.deletion_requested`, `identity.user.deleted`, `identity.session.revoked`, `identity.admin.role_changed` | `trips.member.removed` (misafir oturumu iptali) |
| `geo` | Izgara hücresi, ilçe sözlüğü, sürüş süresi, isokron; Valhalla istemcisi | `geo`: GridCell, District, TravelTimeCache | `cells.fromPoint(lat, lon)`, `districts.search(q)`, `travel.matrix(originCells[], placeIds[])`, `travel.isochrone(cell, minutes)`, `routing.status()` | `geo.routing_data.updated` | `catalog.place.published` (ön hesap tetikleyicisi) |
| `weather` | Tahmin önbelleği, hava skoru, sağlayıcı bağdaştırıcıları | `weather`: ForecastCache | `forecast.forPlaces(placeCells[], window)`, `score(forecast, activityProfile, scoringVersion)`, `status()` | — | — |
| `catalog` | Bölge, tesis, ünite, deneyim, fiyat gözlemi, sezon, belge, iletişim kanalı, etiket sözlüğü, kullanıcı bildirimi, revizyon | `catalog`: Region, Place, License, Unit, Experience, PriceObservation, Season, ContactChannel, PlaceMedia, Report, Revision, Tag; görünümler `v_published_*` | Okuma: `places.getPublished(id)`, `places.findCandidates(filter)`, `tags.dictionary(version)`. Yazma (yalnız `api-admin` bağlamı): `drafts.save()`, `review.submit()`, `review.approve()`, `places.suspend()`, `licenses.verify()`. Bildirim: `reports.create()` | `catalog.place.published`, `catalog.place.suspended`, `catalog.place.archived`, `catalog.license.verified`, `catalog.license.expired`, `catalog.price.observed`, `catalog.report.created` | `media.scanned` (PlaceMedia durumu) |
| `radar` | Arama, aday üretimi, skorlama, hazır plan bileşimi, gevşetme önerileri, sıralama sürümü | `radar`: RadarSearch, PlanSuggestion, RankingVersion | `search.run(query, audience)`, `search.get(searchId, actor)`, `plans.get(searchId, planId)`, `plans.compose(placeId, window, party)`, `ranking.current()`, `groupRadar.run(memberConstraints[], window)` | `radar.search.completed` (yalnız sayaç; kişisel veri yok) | `platform.setting.changed` (ağırlık sürümü) |
| `trips` | Grup planı, üyelik, davet, oylama, karar, maliyet tahmini, program, liste | `trips`: Trip, TripMember, TripInvite, Poll, PollOption, Vote, TripDecision, CostEstimate (yalnız decision anlık görüntüsü saklanır; live görünüm hesaplanır), ItineraryItem, ChecklistItem | `trips.create()`, `trips.transition(tripId, action, version)`, `invites.create()`, `invites.preview(token)`, `invites.join(token, guestProfile)`, `members.authorize(actor, tripId, action)`, `members.audience(tripId, eventType)`, `polls.vote()`, `decision.lock()`, `cost.estimate(tripId, view=live|decision)` | `trips.trip.created`, `trips.member.joined`, `trips.member.removed`, `trips.members.merged`, `trips.poll.opened`, `trips.poll.closing_soon`, `trips.poll.closed`, `trips.decision.locked`, `trips.decision.reopened`, `trips.status.changed` | `catalog.place.suspended` (karar uyarısı), `identity.user.deleted` (anonimleştirme ve devir) |
| `ledger` | Harcama, bölüşüm, borç durumu, hesaplaşma, transfer işareti, IBAN | `ledger`: Expense, ExpenseShare, Transfer, PayoutInfo | `expenses.add(tripId, cmd, idemKey)`, `settlement.compute(tripId)`, `transfers.markSent()`, `transfers.confirm()`, `payout.get(requester, ownerUserId, tripId)` | `ledger.expense.added`, `ledger.transfer.marked_sent`, `ledger.transfer.confirmed`, `ledger.transfer.disputed` | `identity.user.deleted` (IBAN silme, anonimleştirme), `trips.member.removed` |
| `outbound` | Dış bağlantı, affiliate ortağı, izinli alan adı, tıklama ölçümü | `outbound`: OutboundLink, OutboundClick, AffiliatePartner | `links.forPlace(placeId)`, `links.resolveRedirect(signedToken)`, `clicks.record()` | `outbound.click.recorded` (sayaç) | `catalog.place.suspended` (bağlantıları pasifleştir) |
| `assistant` | AI istemcisi (maskeleme `ai` servisinde), bütçe ve maliyet defteri (tek yazar), prompt sürümü; radar'ın anlamsal benzerlik portunun uygulayıcısı | `assistant`: AiCallLedger, AiBudgetCounter, PromptVersion | `parse(text, actor)`, `narrate(planRef, actor)` (SSE), `budget.check(actor)` | `assistant.narration.rejected`, `assistant.budget.exhausted` | `identity.user.deleted` (defteri anonim kimliğe bağla) |
| `notifications` | Uygulama içi bildirim, e-posta kutusu, push token, alıcı iletişim projeksiyonu | `notifications`: Notification, EmailOutbox, DeviceToken, RecipientProjection | `email.enqueueTransactional(to, template, params)`, `inbox.list(actor)`, `devices.register()` | `notifications.email.bounced` | `trips.*`, `ledger.*`, `catalog.place.suspended`, `identity.user.email_verified`, `identity.user.deleted` |
| `media` | Yükleme, karantina, tarama, yeniden kodlama, kullanım hakkı kaydı | `media`: Media | `uploads.begin(owner, kind)` (imzalı PUT), `uploads.complete()`, `media.get(id, actor)`, `media.signedRead(id, ttl)` | `media.uploaded`, `media.scanned` (`clean` / `rejected`) | — |
| `backoffice` | Admin iş akışları: veri girişi, dört göz doğrulama, tazelik panosu, bildirim kuyruğu, destek görünümü | Şema yok (yalnız iş kuyruğu görünümleri). Diğer modüllerin arayüzlerini kullanır. | Yalnız `api-admin` denetleyicileri; dışarıya arayüz açmaz | — | `catalog.report.created`, `catalog.license.expired` (görev açma) |

**Not (affiliate ve rezervasyon ayrımı, CLAUDE.md kural 5):** `outbound` yalnız dış yönlendirmeyi modeller. İleride platform içi rezervasyon gelirse ayrı bir `booking` bounded context açılır; `outbound` ile tablo, olay ya da arayüz paylaşmaz. `radar` bu iki kaynağı ayrı bileşen kartlarında gösterir.

#### 4.2 Bağımlılık yönleri

"→" senkron servis arayüzü çağırma iznidir. Olay dinlemek bağımlılık sayılmaz (olay şeması ortak sözleşmedir).

| Modül | İzinli bağımlılıklar (→) | Yasak (örnekler ve neden) |
| --- | --- | --- |
| `platform` | — | Her şey. Temel katman hiçbir alan modülünü bilmez. |
| `identity` | `platform`, `notifications` (yalnız `email.enqueueTransactional`) | `trips`, `ledger` (silmede yan etkiler olayla). |
| `geo` | `platform` | `catalog` (tesis konumunu çağıran parametre olarak verir). |
| `weather` | `geo`, `platform` | `catalog`, `radar`. |
| `media` | `platform` | Tüm alan modülleri (sahiplik kimliği parametredir). |
| `catalog` | `geo`, `media`, `platform` | `radar`, `trips`, `outbound` (katalog yayın kuralını kimse aşamaz, katalog da tüketicisini bilmez). |
| `outbound` | `catalog`, `platform` | `radar`, `trips`. |
| `radar` | `catalog` (yalnız yayınlanmış okuma arayüzü), `geo`, `weather`, `outbound`, `platform` | `assistant` (MP-01: radar AI'sız çalışır; anlamsal benzerlik radar'ın tanımladığı port üzerinden, uygulayıcı `assistant`), `trips`, `identity`. |
| `assistant` | `radar` (plan okuma, port uygulama), `catalog` (etiket sözlüğü), `geo` (ilçe sözlüğü), `platform` | `trips`, `ledger`, `identity` (aktör bağlamı istek bağlamından gelir). |
| `trips` | `identity` (misafir oturumu üretimi, kullanıcı bağlama), `catalog`, `radar`, `geo`, `weather`, `platform` | `ledger` (ters yön izinli), `notifications` (bildirim olayla). |
| `ledger` | `trips` (üyelik, rol ve durum yetkisi), `platform` | `radar`, `catalog`, `identity` (IBAN `ledger`'da; kullanıcı silme olayla). |
| `notifications` | `trips` (`members.audience`), `catalog` (tesis adı), `platform` | `identity` (alıcı iletişim bilgisi olaylarla beslenen projeksiyondan), `ledger`. |
| `backoffice` | `catalog`, `media`, `identity` (admin ve maskeli kullanıcı görünümü), `trips` (maskeli), `outbound`, `notifications`, `platform` | Hiçbir modül `backoffice`'e bağlanamaz. `api` süreci `backoffice`'i hiç yüklemez. |

**Genel kurallar:**
- Döngü yasak. CI döngüyü build hatası sayar.
- Bir modül başka modülün yalnız `public` giriş noktasını (facade ve tipleri) içe aktarabilir; iç dosyalarına, repository'lerine ve ORM varlıklarına erişemez.
- Bir modül yalnız kendi şemasındaki tablolara SQL yazabilir/okuyabilir. Tek istisna: veritabanı görünümleri (`catalog.v_published_*`), sahibi `catalog` olan ve başka modüllere okuma sözleşmesi olarak açılan nesnelerdir.
- **Uygulama notu (13.12.2026, GEO-01):** İzinli yön dışında bir modülün başka modülün yeteneğine ihtiyacı varsa ihtiyacı olan modül bir port (arayüz + token) tanımlar, süreç bileşimi (`apps/api/src/api.module.ts`, `PortBindingsModule`) uygulamayı porta bağlar. İlk örnek: `identity` kayıtlı çıkış noktası için `SAVED_ORIGIN_GEO` portunu tanımlar, bileşim `geo`'nun `GeoOrigins` servisini bağlar; `identity → geo` bağımlılığı yok. Bağlama fabrikayla yapılır, tip uyumu derlemede denetlenir.
- `api` süreci yalnız `/v1` denetleyicilerini yükler; `api-admin` yalnız `/admin/v1` denetleyicilerini ve `backoffice` modülünü yükler. Yazma arayüzlerinin bir kısmı (`catalog.drafts.*`, `review.*`) yalnız `api-admin` bağlamında kayıtlıdır; `api` sürecinde bu sağlayıcılar DI kabına hiç eklenmez.

#### 4.3 Modüller arası iletişim

| Desen | Ne zaman | Örnek | Garanti |
| --- | --- | --- | --- |
| **Senkron arayüz çağrısı** (aynı süreç, aynı transaction'a katılabilir) | Çağıranın sonucu hemen gerektiği ve işlemin atomik olması gereken durumlar | `trips.invites.join` → `identity.guests.issueTripSession` (üyelik + misafir oturumu tek transaction); `ledger.expenses.add` → `trips.members.authorize` | Tek transaction; hata = tamamı geri alınır. |
| **Outbox olayı** (aynı transaction'da `platform.outbox`'e yazılır, röle BullMQ'ya taşır) | Yan etkinin gecikmeli olabildiği, alıcının birden çok olduğu ya da başarısızlığın asıl işlemi bozmaması gereken durumlar | `trips.decision.locked` → bildirim, e-posta, OG görsel yenileme; `catalog.place.suspended` → karar uyarısı, dış bağlantı pasifleştirme | En az bir kez teslim; tüketici idempotent (iş kimliği = olay kimliği). Olay kaybı yok: Redis çökse de olay Postgres'te bekler. |
| **Zamanlanmış iş** | Zamana bağlı kurallar | Oylama son tarihi, belge 180. gün, saklama süreleri | İş, çalıştığı anda güncel durumu ve yetkiyi yeniden okur (BUS-05). |
| **Port (bağımlılığın tersine çevrilmesi)** | Üst katman modülün, alt katmanın tanımladığı bir yeteneği sağlaması | `radar.VibeSimilarityPort` ← `assistant` uygular; AI kapalıyken boş uygulama | Radar AI'sız derlenir ve test edilir. |

**Olay sözleşmesi.** Olay gövdesi yalnız kimlik ve sürüm taşır; kişisel veri, serbest metin, token ya da IBAN taşımaz (LOG-02). Örnek:

```yaml
# Açıklama amaçlı olay zarfı (çalıştırılabilir dosya değil)
id: 0193a6f2-...          # UUIDv7; BullMQ jobId olarak da kullanılır (tekilleştirme)
type: trips.decision.locked
schemaVersion: 1
occurredAt: 2026-12-11T09:30:00Z
aggregate: { type: trip, id: 0193a6e0-..., version: 7 }
actor: { kind: member, ref: 0193a6e1-... }   # takma kimlik; ad/e-posta yok
data: { decisionId: 0193a6f1-..., dateOptionId: ..., planOptionId: ... }
traceparent: 00-...       # W3C trace bağlamı (§16)
```

#### 4.4 Sınır ihlalinin CI'da yakalanması

| Katman | Yöntem | Kırmızı olur, eğer… |
| --- | --- | --- |
| İçe aktarma kuralları | Statik bağımlılık analizi (ör. dependency-cruiser ya da eslint-plugin-boundaries; lisans seçimde doğrulanacak). Kurallar §4.2 tablosundan üretilir. | Yasak yönde ya da `public` dışı bir dosyaya içe aktarma; döngü. |
| Süreç bileşimi | `api` ve `api-admin` için DI kabının ve rota tablosunun anlık görüntüsü (snapshot) alınır. | `api` sürecinde `backoffice` sağlayıcısı ya da `/admin/v1` rotası; `api-admin`'de `/v1` rotası. |
| SQL şema sınırı | Entegrasyon testlerinde çalışan her SQL, modül bağlamıyla etiketlenip loglanır; ayrıştırıcı tablo → şema eşlemesini kontrol eder. | Modül X, `catalog.v_published_*` dışında Y şemasına dokunur. |
| Veritabanı rolleri | Migration'da grant'ler: `app_api` rolü `catalog` temel tablolarında SELECT yetkisine sahip değil; yalnız `v_published_*` görünümlerinde var. | Rol testi: `app_api` ile `SELECT * FROM catalog.place` → izin hatası beklenir (AZ-02, DAT-04). |
| Olay şemaları | Olay türleri bir şema kayıt dosyasında (JSON Schema) sürümlenir; üretici ve tüketici testleri bu kayda karşı çalışır. | Kayıtta olmayan olay türü, geriye uyumsuz alan değişikliği ya da gövdede yasaklı alan (ör. `email`, `iban`, `token`). |
| Mimari uygunluk testleri | Basit kurallar: "denetleyiciler repository içe aktarmaz", "`ai` istemcisi yalnız `assistant`'ta". | Kural ihlali. |

#### 4.5 İleride ayrılabilir servis adayları

| Aday | Tetikleyici | Ayrılırken değişen | Öncelik |
| --- | --- | --- | --- |
| `geo` + `routing` (zaten ayrı Valhalla) | Matris yükü `api` CPU'sunu etkilerse | `geo` facade'ı RPC istemcisine dönüşür; TravelTimeCache ayrı veri deposuna taşınabilir | Yüksek (en doğal sınır) |
| `media` işleme | Görsel işleme hacmi ya da izolasyon ihtiyacı (zaten ayrı süreçte) | İşçi ayrı imaj; nesne deposu erişimi yalnız ona | Yüksek |
| `notifications` | E-posta/push hacmi, sağlayıcı çeşitliliği | Olay tüketicisi zaten; senkron `enqueueTransactional` → olay | Orta |
| `radar` okuma yolu | Tepe 20 arama/sn'yi aşan trafik, açık beta SEO sayfaları | Katalog okuma modeli (projeksiyon) olaylarla beslenir | Orta |
| `assistant` | Zaten `ai` servisiyle ayrık; defter NestJS'te kalır | — | Düşük |
| `backoffice` / `api-admin` | Zaten ayrı süreç; ayrı kod tabanına gerek yok | — | Düşük |
| `identity` | Çok uygulamalı SSO ihtiyacı (ör. tesis işletmecisi paneli, faz 2) | Oturum doğrulaması ağ çağrısı olur; gecikme ve arıza modu değişir | Düşük (en son) |
| `booking` (yeni) | Platform içi rezervasyon kararı (hukuki ön koşullar sonrası) | Baştan ayrı bounded context; ödeme ve envanter tutma burada | Faz 2+ |

### Açık soru
- `notifications` modülünün kullanıcı e-postasını kendi projeksiyonunda tutması veri tekrarı yaratıyor (silmede iki yerden silme). Alternatif: `notifications → identity` bağımlılığı ve `identity`'nin OTP e-postasını olayla göndermesi (OTP'nin düz metni olay gövdesine giremeyeceği için ayrı bir tek kullanımlık şifreli alan gerekir). Hangisi seçilmeli? ([41-data-model.md](41-data-model.md))
- Etiket sözlüğünün sahibi: bu doküman `catalog` önerdi; [41-data-model.md](41-data-model.md) de `catalog.tag` ve `catalog.tag_vocabulary_version` ile aynı yerde tuttu. PRD Ek A.5'teki "admin ayarıdır" ifadesiyle çelişmez (ayar ekranı `backoffice`'te, veri `catalog`'da); PRD'ye not düşülmeli mi?

---

## 5. C4 diyagramları

### Doğrulanmış
- Mermaid beş C4 diyagram türünü destekliyor: `C4Context`, `C4Container`, `C4Component`, `C4Dynamic`, `C4Deployment`. Sayfa bazı alt özelliklerin (sprite, etiket, bağlantı, lejant) "unfinished" olduğunu ve kısa vadede desteklenmeyeceğini söylüyor ([Mermaid C4](https://mermaid.js.org/syntax/c4.html), erişim: 11.12.2026).

### Varsayım
- Mermaid'in C4 yerleşimi kalabalık bileşen diyagramlarında okunaksızlaşabiliyor. Bu yüzden Düzey 1 ve 2 yerel C4 sözdizimiyle, Düzey 3 (bileşen) diyagramları `flowchart` ile çizildi; başlıkta C4 düzeyi belirtildi.

### Öneri

#### 5.1 C4 Düzey 1 — Sistem bağlamı (C4Context)

```mermaid
C4Context
  title C4 Düzey 1 — Sistem bağlamı: travel (Weekend Radar)
  Person(org, "Organizatör / kayıtlı kullanıcı", "Radar araması, grup planı, masraf defteri")
  Person(guest, "Misafir katılımcı", "Davet linkiyle, hesapsız, yalnız kendi planı")
  Person(ops, "İç ekip", "Editör, doğrulayıcı, moderatör, destek, admin")
  System(travel, "travel platformu", "Web, mobil, istemci API, admin, AI servisi, işçiler")
  System_Ext(share, "WhatsApp ve paylaşım kanalları", "Linki organizatör kendi kanalından paylaşır")
  System_Ext(cdn, "CDN / WAF", "TLS, önbellek, bot koruması, origin kilidi")
  System_Ext(meteo, "Open-Meteo ticari / OpenWeather yedek", "Hava tahmini")
  System_Ext(llm, "LLM sağlayıcısı", "Yalnız maskeli metin, AI kapalı başlayabilir")
  System_Ext(mail, "E-posta sağlayıcısı", "İşlem iletileri")
  System_Ext(push, "Push servisleri", "Expo, APNs, FCM")
  System_Ext(oidc, "Apple ve Google OIDC", "Kullanıcı girişi (Should)")
  System_Ext(idp, "Kurumsal IdP ve zero-trust", "Admin SSO + MFA")
  System_Ext(partner, "Affiliate ortakları", "Viator vb., yalnız dış yönlendirme")
  System_Ext(placech, "Tesis kanalları", "WhatsApp, telefon, web sitesi")
  System_Ext(ktb, "KTB belge sorgu ekranı", "Elle tekil sorgu, sistem entegrasyonu yok")
  System_Ext(osm, "OSM extract (Geofabrik)", "Yol ağı ve altlık harita girdisi")

  Rel(org, cdn, "Web ve mobil istemciyle kullanır", "HTTPS")
  Rel(guest, cdn, "Davet linkini açar, oy verir", "HTTPS")
  Rel(cdn, travel, "Yalnız kimliği doğrulanmış origin çekimi", "HTTPS + mTLS")
  Rel(org, share, "Davet linkini paylaşır")
  Rel(ops, idp, "SSO + MFA ile girer")
  Rel(idp, travel, "Yalnız admin yüzeyine erişim")
  Rel(ops, ktb, "Belgeyi elle sorgular")
  Rel(travel, meteo, "Izgara hücresi tahmini çeker", "HTTPS")
  Rel(travel, llm, "Maskeli ayrıştırma ve anlatım", "HTTPS")
  Rel(travel, mail, "İşlem e-postası", "HTTPS API")
  Rel(travel, push, "Bildirim", "HTTPS")
  Rel(travel, oidc, "Kod değişimi, JWKS", "HTTPS")
  Rel(org, partner, "İmzalı /r yönlendirmesiyle gider")
  Rel(org, placech, "İmzalı /r yönlendirmesiyle iletişim")
  Rel(osm, travel, "Haftalık extract, Valhalla ve PMTiles derlemesi")
  UpdateLayoutConfig($c4ShapeInRow="4", $c4BoundaryInRow="1")
```

#### 5.2 C4 Düzey 2 — Container (C4Container)

```mermaid
C4Container
  title C4 Düzey 2 — Container: travel (Türkiye bölgesi)
  Person(user, "Kullanıcı / misafir")
  Person(ops, "İç ekip")
  System_Ext(cdn, "CDN / WAF", "Kenar")
  System_Ext(zt, "Zero-trust ağ geçidi + IdP", "Admin erişimi")
  System_Ext(ext, "Dış servisler", "LLM, hava, e-posta, push, OIDC")

  System_Boundary(sys, "travel") {
    Container(mobile, "mobile", "Expo React Native", "iOS ve Android istemcisi")
    Container(web, "web", "Next.js", "Kullanıcı web'i, SSR, davet sayfası /j")
    Container(api, "api", "NestJS", "Yalnız /v1, /r, /og rotaları")
    Container(apiadmin, "api-admin", "NestJS, aynı kod tabanı", "Yalnız /admin/v1, özel ağda")
    Container(adminweb, "admin-web", "Next.js statik SPA", "Admin arayüzü, api-admin ile aynı origin")
    Container(worker, "worker", "NestJS + BullMQ", "Outbox rölesi, zamanlanmış işler, görsel işleme")
    Container(ai, "ai", "Python / FastAPI", "Ayrıştırma ve anlatım, veritabanı yok")
    Container(routing, "routing", "Valhalla", "Süre matrisi ve isokron")
    Container(otel, "otel-collector", "OpenTelemetry Collector", "Redaksiyon ve yönlendirme")
    ContainerDb(pg, "PostgreSQL", "PostGIS, pgvector, pg_trgm, h3", "Birincil veri, outbox, defterler")
    ContainerDb(redis, "Redis / Valkey", "Redis protokolü", "Kuyruk, hız sınırı, önbellek")
    ContainerDb(obj, "Nesne deposu", "S3 uyumlu", "quarantine, media, evidence, exports, tiles, backups")
  }

  Rel(user, cdn, "HTTPS")
  Rel(mobile, cdn, "HTTPS, Bearer JWT")
  Rel(cdn, web, "Sayfalar", "HTTPS")
  Rel(cdn, api, "/v1, /r, /og", "HTTPS")
  Rel(cdn, obj, "Statik PMTiles ve temiz medya", "HTTPS")
  Rel(web, api, "SSR veri çağrısı (çerez iletilir)", "HTTPS, özel ağ")
  Rel(ops, zt, "SSO + MFA")
  Rel(zt, adminweb, "HTTPS")
  Rel(zt, apiadmin, "HTTPS")
  Rel(api, pg, "SQL, app_api rolü", "TLS")
  Rel(apiadmin, pg, "SQL, app_admin rolü", "TLS")
  Rel(worker, pg, "SQL, app_worker rolü", "TLS")
  Rel(api, redis, "Hız sınırı, önbellek, iş ekleme", "TLS + ACL")
  Rel(worker, redis, "İş tüketme", "TLS + ACL")
  Rel(api, routing, "Matris, isokron", "HTTPS, özel ağ")
  Rel(worker, routing, "Ön hesap", "HTTPS, özel ağ")
  Rel(api, ai, "Ayrıştırma, anlatım", "HTTPS + servis JWT")
  Rel(worker, obj, "Karantina → medya", "HTTPS")
  Rel(apiadmin, obj, "İmzalı yükleme URL'i", "HTTPS")
  Rel(ai, ext, "Yalnız LLM sağlayıcısı", "HTTPS, egress allowlist")
  Rel(worker, ext, "Hava, e-posta, push", "HTTPS, egress allowlist")
  Rel(api, otel, "OTLP")
  UpdateLayoutConfig($c4ShapeInRow="4", $c4BoundaryInRow="1")
```

#### 5.3 C4 Düzey 3 — Bileşen: Radar (`api` içinde) (flowchart)

```mermaid
flowchart LR
  subgraph API["api süreci — radar ve bağlı modüller (C4 Düzey 3)"]
    RC["RadarController<br/>POST /v1/radar/searches"]
    QV["QueryValidator<br/>şema, aralık, bilinmeyen alan reddi (INP-01)"]
    RL["RateLimitGuard<br/>IP + oturum + uç + global (RES-01)"]
    OR["OriginRounder<br/>geo.cells: H3 r8, ham koordinat atılır"]
    CG["CandidateGenerator<br/>catalog.v_published_* + PostGIS + sezon + kapasite + şart etiket"]
    TT["TravelTimeService<br/>geo: Redis → TravelTimeCache → Valhalla"]
    WS["WeatherService<br/>weather: 0,1° ızgara önbelleği → sağlayıcı"]
    VS["VibeSimilarityPort<br/>boş uygulama ya da assistant"]
    SC["Scorer<br/>saf fonksiyon, rankingVersion<br/>his = karşılanma oranı, bilinmeyen şart −0,15"]
    PC["PlanComposer<br/>aktivite ≤30 dk, yeme-içme ≤20 dk, maliyet aralığı"]
    RA["RelaxationAdvisor<br/>gerçek sorguyla sayım"]
    RCache["ResultCache<br/>kişisel veri içermeyen anahtar"]
    SR["SearchRecorder<br/>RadarSearch, 30 gün"]
  end
  PG[("PostgreSQL")]
  RD[("Redis")]
  VAL["routing (Valhalla)"]
  MET["Hava sağlayıcısı"]
  RC --> RL --> QV --> OR --> CG
  CG --> TT --> SC
  CG --> WS --> SC
  CG --> VS --> SC
  SC --> PC --> RA --> RCache --> SR
  CG --> PG
  TT --> RD
  TT --> PG
  TT --> VAL
  WS --> RD
  WS --> MET
  RCache --> RD
  SR --> PG
```

#### 5.4 C4 Düzey 3 — Bileşen: Grup planı ve masraf defteri (`trips` + `ledger`) (flowchart)

```mermaid
flowchart TB
  subgraph T["trips modülü (C4 Düzey 3)"]
    TC["TripsController / InvitesController"]
    IS["InviteService<br/>≥128 bit token, SHA-256 hash, amaç=join, süre, kullanım sınırı (AUT-03)"]
    JS["JoinService<br/>idempotent katılım, cihaz çerezine dönüş, 30 üye sınırı"]
    AZ["TripPolicy<br/>rol + nesne + durum birlikte (AZ-01, AZ-04)"]
    SM["TripStateMachine<br/>geçiş tablosu, version (BUS-01, BUS-02)"]
    PS["PollService<br/>tek oy kısıtı, anonim oylamada alan gizleme (API-02)"]
    DS["DecisionService<br/>kilit, gerekçe, sürüm geçmişi"]
    CE["CostEstimator<br/>live: istek anında hesap<br/>decision: karar anında değişmez anlık görüntü"]
    IT["ItineraryService / ChecklistService"]
  end
  subgraph L["ledger modülü (C4 Düzey 3)"]
    LC["LedgerController"]
    ES["ExpenseService<br/>Idempotency-Key, bölüşüm, deterministik kuruş dağıtımı"]
    ST["SettlementCalculator<br/>açgözlü eşleştirme, Σnet = 0 değişmezi"]
    TS["TransferService<br/>marked_sent → confirmed / disputed"]
    PI["PayoutInfoService<br/>IBAN zarf şifreleme, yalnız borçluya göster (KEY-02)"]
  end
  PF["platform: idempotency, outbox, audit, rate limit"]
  ID["identity: misafir oturumu"]
  RDR["radar: grup radarı<br/>pencere = öndeki tarih seçeneği,<br/>yol = 0,5·min + 0,5·ortalama"]
  KMS["KMS"]
  PG[("PostgreSQL: trips, ledger şemaları")]
  TC --> AZ
  TC --> IS
  TC --> JS --> ID
  TC --> SM
  TC --> PS
  TC --> DS --> SM
  TC --> CE
  TC --> IT
  CE --> RDR
  LC --> AZ
  LC --> ES --> PF
  LC --> ST
  LC --> TS
  LC --> PI --> KMS
  IS --> PG
  JS --> PF
  SM --> PF
  ES --> PG
  TS --> PF
  PF --> PG
```

#### 5.5 C4 Düzey 3 — Bileşen: Kimlik ve oturum (`identity`) (flowchart)

```mermaid
flowchart LR
  subgraph I["identity modülü — api ve api-admin (C4 Düzey 3)"]
    AC["AuthController<br/>/v1/auth/otp/*, /oidc/*, /refresh, /logout"]
    TG["TransportGuard<br/>çerez + Bearer birlikte → 400 (SES-01)"]
    CS["CsrfGuard<br/>oturuma bağlı imzalı token + Origin (WEB-03)"]
    ACR["ActorContextResolver<br/>aktör, rol, oturum sürümü sunucudan (ARC-02)"]
    EN["IdentityNormalizer<br/>NFKC + küçük harf (PRS-01)"]
    OTP["OtpService<br/>6 hane, 10 dk, hash, 5 deneme, tüketim"]
    CAP["CaptchaVerifier<br/>siteverify + atomik tek kullanım (AUT-05)"]
    SS["SessionService<br/>opak web oturumu, misafir oturumu (tek plan), yenileme (SES-02)"]
    TK["TokenService<br/>ES256 erişim JWT 15 dk, iss/aud/exp/typ (TOK-01)"]
    RF["RefreshFamilyStore<br/>dönen refresh, tekrar kullanımda aile iptali (SES-05)"]
    OI["OidcClient<br/>PKCE S256, state, nonce, iss+sub (TOK-03)"]
    AA["AdminAuth (yalnız api-admin)<br/>IdP OIDC, MFA iddiası, ayrı çerez (AUT-01)"]
    KS["KeyStore<br/>kid → anahtar, güvenilir kaynak (TOK-02, KEY-03)"]
    SE["SecurityEventEmitter (LOG-01)"]
  end
  RD[("Redis: sayaç, CAPTCHA tüketimi")]
  PG[("PostgreSQL: identity şeması")]
  NT["notifications: OTP e-postası"]
  SM["Sır yöneticisi / KMS"]
  CF["CAPTCHA sağlayıcısı"]
  AC --> TG --> CS --> ACR
  AC --> EN --> OTP --> NT
  AC --> CAP --> CF
  CAP --> RD
  OTP --> RD
  OTP --> SS
  OI --> SS
  SS --> PG
  SS --> TK --> KS --> SM
  TK --> RF --> PG
  AA --> SS
  AC --> SE
  SS --> SE
```

#### 5.6 C4 Düzey 3 — Bileşen: Admin veri girişi ve medya (`api-admin` + `worker`) (flowchart)

```mermaid
flowchart LR
  subgraph AA["api-admin süreci (C4 Düzey 3)"]
    BO["backoffice denetleyicileri<br/>/admin/v1/*"]
    RV["ReviewService<br/>gönderen ≠ onaylayan (BUS-01)"]
    UP["UploadService<br/>imzalı PUT → quarantine"]
    AUD["AuditRecorder<br/>önce/sonra, değiştirilemez"]
  end
  subgraph WK["worker süreci"]
    MS["MediaScanJob<br/>imza + MIME + uzantı kontrolü"]
    RE["ReencodeSandbox<br/>ayrı düşük yetkili süreç, ağ yok, CPU/bellek/süre sınırı (FIL-02)"]
  end
  Q[("quarantine bucket")]
  M[("media bucket")]
  EV[("evidence bucket")]
  PG[("PostgreSQL")]
  BO --> RV --> PG
  BO --> UP --> Q
  BO --> AUD --> PG
  Q --> MS --> RE
  RE -->|tesis fotoğrafı| M
  RE -->|belge kanıtı| EV
  MS --> PG
```

### Açık soru
- Mermaid C4 sözdiziminin hedef görüntüleyicide (GitHub, iç doküman portalı) doğru çizildiği doğrulanmadı. Bozuk çizilirse Düzey 1–2 de `flowchart`'a çevrilmeli.

---

## 6. Ana akışların sekans diyagramları

### Doğrulanmış
- Akışların iş kuralları PRD'den: Radar sırası ve bozulma (§4.2, §4.6, §4.7), misafir katılımı (GRP-02, GRP-03), karar kilidi (§6.3, GRP-08), dört göz (ADM-02), AI ayrıştırma (AI-01, AI-03) ([30-prd.md](30-prd.md)).
- Valhalla matris ucu `/sources_to_targets`; varsayılan yapılandırmada araç için `max_matrix_location_pairs` 2500 ve `max_matrix_distance` 400 km ([matrix](https://valhalla.github.io/valhalla/api/matrix/), [valhalla_build_config](https://raw.githubusercontent.com/valhalla/valhalla/master/scripts/valhalla_build_config), erişim: 11.12.2026).
- Cloudflare Turnstile token'ı 300 saniye geçerli ve sunucu tarafı siteverify çağrısı zorunlu; tekrar kullanım tespiti "eventually consistent" ([Turnstile server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/), erişim: 11.12.2026). hCaptcha'da token tek kullanımlık, tekrarında `already-seen-response` dönüyor ([hCaptcha docs](https://docs.hcaptcha.com/), erişim: 11.12.2026).

### Varsayım
- Zaman aşımı değerleri (Valhalla 1,5 sn, hava 1,5 sn, `ai` 4 sn) NFR-01 bütçesinden türetilmiş başlangıç değerleridir; yük testiyle ayarlanır (§13).

### Öneri

#### 6.1 Radar araması: aday üretimi → Valhalla matrisi → hava → skor

```mermaid
sequenceDiagram
  autonumber
  participant C as İstemci (web/mobil)
  participant E as CDN/WAF
  participant A as api (radar)
  participant RL as Redis (hız sınırı, önbellek)
  participant G as geo
  participant PG as PostgreSQL
  participant V as routing (Valhalla)
  participant W as weather
  participant M as Open-Meteo / OpenWeather
  C->>E: POST /v1/radar/searches (RadarQuery)
  E->>A: Kimliği doğrulanmış origin çekimi (mTLS)
  A->>A: Aktör bağlamı (oturum/JWT ya da anonim) — ARC-02
  A->>RL: Kota tüket (IP, oturum, uç, global) — RES-01
  alt Kota aşıldı
    A-->>C: 429 + Retry-After
  end
  A->>A: Şema doğrulama (INP-01), hata → 422 problem+json
  A->>G: cells.fromPoint(lat, lon)
  G-->>A: originCellId (H3 r8), ham koordinat atılır
  A->>RL: Sonuç önbelleği (sorgu özeti + rankingVersion + catalogVersion)
  alt Önbellekte var
    A-->>C: 201 + planlar (önbellekten)
  end
  A->>PG: Adaylar: v_published_* ∩ ST_DWithin(menzil × 1,6 km) ∩ sezon ∩ kapasite ∩ şart etiketler
  PG-->>A: N aday (pilotta onlarca–birkaç yüz)
  A->>G: travel.matrix(originCell, adaylar)
  G->>PG: TravelTimeCache (hücre, tesis, routingDataVersion), tek sorgu
  alt Eksik süreler var
    G->>V: /sources_to_targets 1×N, ≤ 30 hedeflik paralel parçalar, toplam 1,5 sn
    alt Valhalla yanıt verdi
      V-->>G: süreler
      G->>PG: TravelTimeCache upsert (7 gün)
    else Valhalla yok / zaman aşımı
      G-->>A: kuş uçuşu × dolambaç katsayısı, routingStatus = approximate, menzil × 1,2
    end
  end
  A->>A: Sert filtre: süre ≤ menzil, sıkı bütçe
  A->>W: forecast.forPlaces(0,1° hücreler, zaman penceresi)
  W->>RL: wx anahtarları (TTL 3 saat)
  alt Önbellekte yok
    W->>M: Tahmin (birincil, devre kesici, 1,5 sn)
    alt Birincil çöktü
      W->>M: Yedek sağlayıcı (yalnız ufuk içindeyse)
    end
    alt İkisi de yok
      W-->>A: weatherStatus = unavailable, hava bileşeni 0,5
    end
  end
  A->>A: Skor (saf fonksiyon) + plan bileşimi + çeşitlilik yeniden sıralaması
  opt Sonuç 0
    A->>PG: Gevşetme sorguları (gerçek sayım, en fazla 3)
  end
  A->>PG: RadarSearch kaydı (originCellId, sorgu özeti, rankingVersion, plan kimlikleri)
  A->>RL: Sonuç önbelleği (TTL 10 dk)
  A-->>C: 201 + planlar, weatherStatus, routingStatus, rankingVersion
```

**Notlar.**
- Aktivite ve yeme-içme önerileri için gereken tesisler arası süreler (≤ 30 / ≤ 20 dk) arama sırasında hesaplanmaz; `travel-matrix-prewarm` işi bölge içi tesis çiftlerini gece önceden hesaplar (§12).
- Anonim ziyaretçi (RAD-01 AC3): sonuç sayısı 5, daha sıkı kota; `radar.anonymous.enabled=false` iken uç `401` döner.
- Skor bileşenleri PRD §4.3'teki (11.12.2026 güncel) tanımla hesaplanır: **his** = karşılanma oranı |tercih ∩ tesis| / |tercih| (Jaccard değil); tesis verisinde **bilinmeyen** her "şart" etiketi için 0,15 ceza (alt sınır 0). Bileşen katkıları yanıtta döner (RAD-08).
- **Grup radarı** (`POST /v1/trips/{tripId}/radar`) aynı hattı şu farklarla kullanır:
  - Zaman penceresi: tarih oylamasında öndeki seçenek.
  - Sert filtreye yalnız kısıt girmiş ve RSVP'si "Geliyorum" ya da "Belki" olan üyeler dahil edilir; kısıt girmeyen üyeler filtreyi etkilemez.
  - Matris M×N: M = kısıt giren üyelerin farklı H3 hücreleri; ≤ 2.500 çiftlik partiler (§10.2).
  - Yol skoru önce üye bazında: yol_i = 1 − (t_i / menzil_i)^1,5; grup değeri = 0,5 · min + 0,5 · ortalama.
  - Bütçe: bir üye bile "sıkı" seçtiyse grup bütçesi sıkı kabul edilir; sınır en düşük bütçedir (GRP-05 AC3).
  - Sonuç önbelleği kullanılmaz (üye kısıtları kişisel veri sayılır; AZ-03); süre ve hava önbellekleri ortaktır.
  - Uygulandı (GRP-05 ikinci parça, 14.12.2026): `trips` modülü kapıyı, tarih seçeneğini ve katılımcıları okur (`trips.group_radar_members`), `radar` modülü aramayı çalıştırır ve kaydeder (`GroupRadarSearches`). Herkese uyan aday yoksa çoğunluğa uyan en iyi 3 aday döner (AC4); gevşetme önerisi üretilmez. Grup araması planın üyelerine okunur, yeni plana kaynak olamaz. Ayrıntı: 43-api, GRP-05 ikinci parça notu.
- **Karar kilidi** (GRP-08): `trips` modülü kazananı oylardan hesaplar, kararı yazar ve açık oylamaları kapatır; kararın kartını `radar` modülü (`RadarPollCards`) karar tarihleri ve o anki "Geliyorum" sayısıyla hesaplar. Kart dış servise gidebildiği için plan kilitlenmeden önce hesaplanır; sonra plan ve açık oylamalar kilitlenir (sıra trip → poll), durum ve sürüm yeniden denetlenir. Olaylar `trip.decided`, `trip.reopened`, `poll.closed`; tüketici bildirim dilimiyle (NOT-01). Yayından kalkan tesis (AC3): görünüm okuma anında katalogdan (`publishedPlaceIds`; kart salt okunur özete iner), organizatör bildirimi worker'da (`place.unpublished` / `place.published` → `trip-place-listing` → `trip.place_unlisted` / `trip.place_relisted`). Ayrıntı: 43-api, GRP-08 notları.
- **Kişi başı maliyet** (GRP-09): `trips` modülü hedefi (karardaki ya da istenen plan seçeneği ve tarihler), RSVP sayılarını, evcil hayvanları, manuel kalemleri ve kombinasyon ayarını okur; `radar` modülü (`RadarCostQuotes`) tesisin ünite ve deneyim fiyatlarından teklifi motorun kurallarıyla (`allocate`, `unitStayPrice`, `experiencePrice`, açıklık, tazelik eşikleri) hesaplar. Dış servise gidilmez; güncel görünüm her okumada yeniden hesaplanır. Karar anı görüntüsü kilit işleminde aynı hesapla bir kez yazılır (`trips.cost_estimate`, değişmez); güncel görünüm farkı `differsFromDecision` ile bildirir. Ayrıntı: 43-api, GRP-09 notları.
- **Ortak program** (GRP-10): `trips` modülü öğeleri kendi tablosunda tutar (`trips.itinerary_item`, sürümlü, yumuşak silme). Karardan aktarım için `radar` modülü plan seçeneği eklenirken planın zaman çizelgesini verir (`RadarPollCards.planPlace`, `RadarTripSources`); `trips` onu seçenekle saklar (`poll_option.plan_timeline`), çünkü arama 30 günde silinir. Aktarım bu kopyayı karar tarihlerine kaydırır; katalogdan yalnız yayındaki tesis ve deneyim kimlikleri okunur. Ayrıntı: 43-api, GRP-10 notu.
- **Paylaşım kartı** (GRP-12): `/og/*` kenar rotaları `api` sürecinde. `trips` modülü kart alanlarını iki dar veritabanı fonksiyonundan okur ve imzayı denetler; `platform/og` kartı şablondan SVG olarak kurar ve ayrı bir alt süreçte (Node izin modeli: ağ, yazma, alt süreç yok) PNG'ye çevirir. Önbellek şimdilik Valkey'de, içerik özetiyle; çizim başarısızsa varsayılan kart döner. Ayrıntı: 43-api, GRP-12 notu.
- **"Kim ne getiriyor" listesi** (GRP-11): `trips` modülü öğeleri `trips.checklist_item`'da tutar (sürümlü, yumuşak silme); yetki kuralı ortak programla aynı. Kamp şablonu kodda sabit bir listedir; dış veri ve katalog okuması yok. Ayrıntı: 43-api, GRP-11 notu.
- **Masraf defteri, harcama** (LED-01): `ledger` modülü (`apps/api/src/modules/ledger/`) harcamayı, payları ve değişiklik kaydını kendi şemasında tutar; plan kapsamı ve rol kapısı için `trips`'in açık giriş noktasını kullanır (ledger → trips). Bölüşüm ve yuvarlama saf fonksiyonda; paylar toplamı, değişiklik kaydı, sınır ve birleştirmede taşıma veritabanında da denetlenir. Olaylar `expense.added`, `expense.updated`, `expense.deleted`; bildirim tüketicisi NOT-01. Ayrıntı: 43-api, LED-01 notu; 41, 0032.
- **Borç durumu ve hesaplaşma** (LED-02): `ledger` modülü net durumu okuma anında harcamalardan hesaplar; öneri saf bir fonksiyonda (açgözlü eşleştirme, en çok N−1 transfer, kuruş). Saklanmaz, dış çağrı yok. Ayrıntı: 43-api, LED-02 notu.
- **Gönderdim / Aldım / Almadım** (LED-03): `ledger` modülü transfer beyanlarını kendi tablosunda tutar; geçiş tablosu uygulamada ve veritabanı tetikleyicisinde. Onaylı transfer borç durumuna girer. Arşiv uyarısı (AC4) istemcide, borç durumundaki açık transferlerden (trips defteri bilmez). Ayrıntı: 43-api, LED-03 notu; 41, 0033.
- **IBAN paylaşımı** (LED-04): `ledger` modülü IBAN'ı zarf şifrelemeyle kendi şemasında tutar; tam IBAN yalnız alacaklıya borcu olan üyeye ve yalnız tek uçtan döner, her deneme güvenlik olayıdır. Kaydetme son 10 dakikada kodla giriş ister (`identity.session.authenticated_at`, `platform/access.ts`). Bayrak `ledger.payout_info.enabled` S-04 kapanana kadar kapalı. Ayrıntı: 43-api, LED-04 notu; 41, 0034.
- **Defter CSV dışa aktarımı** (LED-05): organizatör 15 dakikalık, tek kullanımlık bir bağlantı ister (token yalnız özetiyle saklanır); kimliksiz indirmede token veritabanında tüketilir, isteyen o an hâlâ organizatörse dosya onun aktör bağlamıyla üretilir. Kuyruk ve nesne deposu yok. Ayrıntı: 43-api, LED-05 notu; 41, 0035.
- **Uygulama içi bildirim** (NOT-01): `notifications` modülü api'de kutuyu (listeleme, okundu), worker'da dağıtımı (`notify-fanout`) taşır. Dağıtım plan ve defter tablolarına doğrudan erişmez; alıcıları sahip modüllerin dar fonksiyonlarıyla işin çalıştığı anda hesaplar. Ayrıntı: 43-api, NOT-01 notu; 41, 0036.
- **Panel giriş kodu SMS'i** (ADM-15, 21.12.2026): telefonla girişin kod isteği api-admin'de (`backoffice`, SECURITY DEFINER `admin_enqueue_sms`), gönderim worker'da (`sms-send`). Telefon şifrenin yerine geçen birinci adımdır; oturum doğrulayıcı koduyla açılır (AUT-01). SMS sağlayıcısı (Netgsm ya da İleti Merkezi) ve Google / Apple anahtarları panelden girilir (ADM-16, `platform.login_provider`, zarf şifreli; worker yalnız SMS satırını okur). Google ve Apple ile giriş de birinci adımdır (ADM-16 Faz B, 0068): hesap yalnız doğrulanmış ve eşit e-postayla ya da önceki bağla eşleşir, hesap açılmaz; Apple'ın `form_post` dönüşü Origin denetiminin tek ayrığıdır (`x-cross-site-callback`), bağ `state` + `nonce` + çerezli devir koduyla kurulur. Telefon girişi SMS satırı açık ve hazırken görünür; `ADMIN_PHONE_LOGIN=false` acil kapatmadır. Ayrıntı: 43-api §10, ADM-15 ve ADM-16 notları.
- **Mobil push** (NOT-03): cihaz kaydı api'de (`notifications` modülü, iki SECURITY DEFINER fonksiyon), gönderim worker'da (`push-send`). Push metni türden sabittir; kişisel veri ve plan adı taşımaz (§9). Üretim sağlayıcısı açık soru. Ayrıntı: 43-api, NOT-03 notu.
- **Apple ve Google ile giriş** (ACC-02): `identity` modülünde; girişim veritabanında, `state`, `nonce` ve tarayıcı bağı yalnız özetle. Kod değişimi ve anahtar kümesi isteği api'den sağlayıcının sabit uçlarına gider (yönlendirme yok, 5 sn, 64 KB); anahtar kümesi bellekte 1 saat. CI ve yerelde yalnız yerel taklit sunucu. Ayrıntı: 43-api, ACC-02 notu.
- **Veri dışa aktarma** (ACC-07): talep ve bağlantı api'de (`identity`), belge indirme anında migrator sahipli fonksiyonla üretilir; kuyruk ve nesne deposu yok. Bağlantı onu alan oturuma bağlıdır. Ayrıntı: 43-api, ACC-07 notu.
- **Mobil oturum** (SES-M): `identity` modülünde. Erişim JWT'si (ES256, 15 dk) api'de imzalanır ve doğrulanır; anahtar ortam değişkeninden, dış anahtar adresi yok. Refresh ailesi ve token özetleri PostgreSQL'de. ADR-005'ten sapma: imza çevrimdışı doğrulanır, ama her Bearer isteğinde aile ve hesap durumu da veritabanında denetlenir; iptal (çıkış, hesap silme, tekrar kullanım) hemen etkili olur (SES-04). Bedeli istek başına bir birincil anahtar sorgusu. PERF ölçümüne göre önbellek eklenmedi (§13.5). Ayrıntı: 43-api, SES-M notu.
- **Analitik** (PLT-01): `platform` katmanında (`Analytics` servisi). Olay, denetleyici ya da servis tarafından isteğe işaretlenir ve yanıt 2xx/3xx olarak gönderildikten sonra ayrı bağlantıda yazılır; hata ve `Idempotent-Replayed` yanıtı olay üretmez. Sayaç ve rıza kontrolü migrator sahipli tek SECURITY DEFINER fonksiyonda; api tablolara erişemez. 41 §12.4'teki outbox tüketicisi (`analytics.forwarder`) yerine bu yol seçildi: outbox olayı aktör taşımıyor ve okuma olayları (plan, maliyet, davet önizlemesi) alan olayı üretmiyor. North Star ve huni operatör komutuyla (`analytics-report`) okunur; admin panosu ADM diliminde. Ayrıntı: 43-api, PLT-01 notu.
- **Asistan, AI kapalı yolu** (AI-0): `assistant` modülü açıldı (`/v1/assistant/parse`, `/v1/assistant/narrate`). `ai.enabled` ve `ai.narration.enabled` bayrakları kapalı başlar; kapalıyken ya da AI servisi yokken 503 `ai-unavailable` döner ve istemci forma ya da şablona döner (ARC-05). Bayrak okunamazsa AI kapalı sayılır (EXC-01). Plan, radar'ın `RadarNarrationSource` arayüzünden okunur (assistant → radar). AI servisi istemcisi, bütçe ve defter AI-S ve AI-03'te. Ayrıntı: 43-api, AI-0 notu.
- **AI servisi iskeleti** (AI-S): ayrı süreç `apps/ai` (Python/FastAPI), veritabanı ve kuyruk bağlantısı yok. `api` `ai`'a yalnız `AiServiceClient` portundan gider; her istek kısa ömürlü servis JWT'si (Ed25519, `typ=svc+jwt`, `aud=ai`, ≤ 60 sn, tek kullanımlık `jti`, tek kapsam) taşır. `ai` yalnız açık anahtarları bilir. `worker` gece imzalı referans paketini (etiket, ilçe, bölge, maskeleme sözlükleri) üretir (`ai-reference`); `ai` imzayı ve sürümü doğrular, paket yoksa hazır olmaz. Maskeleme `ai` içinde (`/internal/v1/mask`); LLM uçları kimlik ve rezervasyon denetiminden sonra şimdilik 503. Paket taşıması yalnız yerel ve CI'da dosya; nesne deposu barındırma seçimine bağlı. Ayrıntı: 42 §2, AI-S notu.
- **Doğal dil ayrıştırma** (AI-01): `ai` metni maskeler, modeli salt okunur dört araçla (ilçe, his etiketi, bölge, takvim; yalnız referans paketinden) en çok 3 çağrı ve 2 turda çalıştırır, çıktıyı katı şema ve kanıt kurallarından geçirir. `api` yanıtı yeniden doğrular, deterministik kurallarla Radar taslağına ve çiplere çevirir, son denetimi Radar'ın formla aynı kuralıyla yapar; arama başlatmaz. assistant → radar (`normalizeQuery`), catalog (bölge, etiket), geo (ilçe adı); kayıtlı çıkış noktası `ASSISTANT_SAVED_ORIGINS` portuyla (identity'ye süreç bileşiminde bağlanır). Gerçek model sağlayıcısı henüz yok (yalnız yerel/CI senaryolu model). Ayrıntı: 42 §5, AI-01 notu.
- **Plan anlatımı** (AI-02): `api` plandan değer ve ad içermeyen olguları çıkarır; `ai` modelden yer tutuculu en çok 3 cümle alır ve V1–V7 katmanlarıyla denetler; `api` yer tutucuları plandan doldurur, sayıları kaynakla tolerans 0 karşılaştırır (R1–R4) ve yalnız hepsi geçerse cümleleri SSE ile gönderir; aksi hâlde şablon metin. Aynı olgular 3 saat önbellekte; red oranı yükselirse Valkey'deki devre kesici anlatımı kapatır (operatör açar). assistant → radar (`RadarNarrationSource`), catalog (etiket adları). Ayrıntı: 42 §6, AI-02 notu.
- **AI bütçe defteri** (AI-03): `assistant` şeması (migration 0047). `api` ai'a gitmeden önce `assistant.ai_reserve` ile rezervasyon açar, dönüşte `ai_settle` ile kapatır; `worker` 5 dakikada bir yarım kalan rezervasyonları süpürür. Uygulama rolleri defter tablolarına doğrudan erişemez. Fiyatsız modelde ya da dolu bütçede çağrı başlamaz (503). assistant → identity (`ASSISTANT_ACTOR_REFS`: kullanıcının defter kimliği). Ayrıntı: 42 §10, AI-03 notu.
- **Rıza ve İYS** (ACC-06): tercih kaydı api'de (`identity`, ekle-yalnız `consent_record`), İYS aktarımı worker'da (`iys-sync`). Pazarlama e-postası gönderim anında güncel rızayla denetlenir (`email-send`, SECURITY DEFINER fonksiyon). İYS bağlantısı açık soru. Ayrıntı: 43-api, ACC-06 notu.
- **Hesap silme** (ACC-05): talep ve geri alma api'de (`identity`, iki SECURITY DEFINER fonksiyon), kalıcı silme worker'da (`account-purge`, `trip-purge`). worker'ın kimlik ve plan tablolarına yetkisi yoktur; silmeyi migrator sahipli fonksiyonlar yapar. Organizatörsüz kalan plan için `trip.orphaned` olayı misafirlere bildirim üretir. Ayrıntı: 43-api, ACC-05 notu.
- **Zamanlanmış bildirimler** (NOT-J): `trips` worker'ı beş zamanlanmış iş çalıştırır (`poll-reminder`, `trip-lifecycle`, `trip-weather-alert`, 25.12.2026'dan beri `trip-booking-reminder` ve `trip-nature-alert`); her biri kendi SECURITY DEFINER fonksiyonuyla bir kez seçer ve olayı outbox'a yazar, bildirimleri `notify-fanout` üretir. Hava uyarısı tahmini `weather.forecast_cache`'ten okur (trips → weather yönü). Ayrıntı: 43-api, NOT-J notu.
- **E-posta bildirimleri** (NOT-02): `notify-fanout` anlık e-postayı aynı transaction'da kutuya yazar; `notification-digest` (19:00) son 24 saatin okunmamış özet bildirimlerini alıcı başına tek e-postada toplar. Adres yalnız dar fonksiyondan (doğrulanmış); gönderimi mevcut `email-send` yapar. Ayrıntı: 43-api, NOT-02 notu.
- **Takvime ekle** (GRP-13): `trips` modülü güncel kararın tarihlerinden ve kart görüntüsünden tek etkinlikli bir iCalendar dosyası üretir (RFC 5545; metin kaçışı, satır katlama). Veritabanı değişikliği ve dış çağrı yok. Ayrıntı: 43-api, GRP-13 notu.
- **Denetim düzeltmeleri** (D-01–D-07, 15.12.2026): Idempotent tekrar, saklı yanıtı dönmeden önce güncel üyelik ve rol kapısından geçer. Paylaşım kartı imzası ve anahtarı veritabanında, uygulama rollerine kapalıdır. Plan ve oylama yazması RLS'te organizatöre daraltıldı. Üyelik okuması sütun düzeyindedir. Hata logu serbest metin taşımaz. Ayrıntı: 43-api, denetim notu; 41, 0031.
- **Plan paylaşım linki** (PLC-06): `radar` modülü kaynak planı plan ayrıntısının yetki kuralıyla okur (`RadarSearches.shareSource`) ve arayana bağlı alanları çıkarılmış bir kopyayı `radar.plan_share`'e yazar (256 bit token, yalnız hash). Okuma kimliksizdir: dar bir veritabanı fonksiyonu token hash'iyle kopyayı verir; fiyat yaşı, yayın durumu ve bağlantılar (`share_page` yüzeyi) okuma anında. Süresi geçen paylaşımları `radar-retention` işi siler. Ayrıntı: 43-api, PLC-06 notu.
- **Plan oylaması kartı** (GRP-07): `trips` modülü kaynağı, kapıyı ve grup bağlamını (katılımcılar, öndeki tarih, "Geliyorum" sayısı) okur; `radar` modülü (`RadarPollCards`) kaynak aramayı yeniden denetler ve kartı motorun tek tesis yoluyla (`evaluatePlace`) hesaplar. Bu yol sert filtrelerle elemez; çelişen üyeleri sayar (evcil hayvan, "şart" etiketi, menzil, sıkı bütçe; tarihte kapalılık ve kapasite). Kişi başı tahmin yalnız ana tesisindir. Ayrıntı: 43-api, GRP-07 notu.

#### 6.2 Davet linkiyle misafir katılımı

```mermaid
sequenceDiagram
  autonumber
  participant B as WhatsApp önizleme botu
  participant U as Misafir tarayıcısı
  participant WEB as web (/j/[token])
  participant A as api (trips + identity)
  participant RL as Redis
  participant CF as CAPTCHA sağlayıcısı
  participant PG as PostgreSQL
  B->>WEB: GET /j/<token>
  WEB->>A: GET /v1/invites/{token} (önizleme)
  A->>PG: tokenHash ile davet + plan özeti (yan etki yok, kullanım sayılmaz)
  A-->>WEB: plan adı, tarih aralığı, bölge, OG görsel URL'i inviteId + imza ile (token içermez)
  WEB-->>B: HTML + og:image, Referrer-Policy: no-referrer, noindex
  U->>WEB: GET /j/<token>
  WEB-->>U: Katılım ekranı + aydınlatma metni
  U->>A: POST /v1/invites/{token}/join {displayName, email?} + Idempotency-Key, Origin
  A->>A: Origin allowlist kontrolü (oturumsuz POST için CSRF savunması, WEB-03)
  A->>RL: Kota: IP×plan 10/saat, IP, token, global (RES-01, AUT-02)
  alt Risk eşiği aşıldı
    A-->>U: 429 captcha-required (problem+json)
    U->>A: Aynı istek + CAPTCHA token
    A->>RL: Token parmak izini atomik "kullanıldı" yap (SET NX), önceden varsa ret (AUT-05)
    A->>CF: siteverify (sunucudan)
  end
  A->>PG: BEGIN, davet satırı FOR UPDATE (tokenHash)
  alt Geçersiz / iptal / süresi dolmuş / kullanım dolu
    A->>PG: ROLLBACK
    A-->>U: 404 (geçersiz) ya da 409 plan-full, ayrıntı sızdırılmaz
  end
  A->>PG: Bu cihazın misafir oturumu bu plana bağlı mı? (çerez varsa)
  alt Zaten üye
    A->>PG: ROLLBACK
    A-->>U: 200 mevcut üyelik (GRP-03 AC4)
  end
  A->>PG: TripMember(guest) ekle, useCount + 1, üye sayısı ≤ 30
  A->>PG: identity: misafir oturumu (tripId kapsamlı), aydınlatma sürümü kaydı
  A->>PG: outbox: trips.member.joined, idempotency yanıtı
  A->>PG: COMMIT
  A-->>U: 201 + Set-Cookie __Host-gsid (misafir oturumu; HttpOnly, Secure, SameSite=Lax) + __Host-csrf
```

**Notlar.**
- Önizleme GET'i hiçbir durum değiştirmez; WhatsApp ve benzeri botların linki "tüketmesi" mümkün değildir.
- `/j/<token>` yolu bir taşıyıcı (bearer) sırdır. CDN, WAF, yük dengeleyici ve uygulama loglarında yol `/j/***` olarak maskelenir (LOG-02). PRD Ek A.8'deki `GET /og/invites/{token}.png` yerine `GET /og/invites/{inviteId}.{sig}.png` kullanılır (PRD Ek A.8, 11.12.2026 kararı) (§20, [43-api.md](43-api.md)).

#### 6.3 Karar kilidi

```mermaid
sequenceDiagram
  autonumber
  participant O as Organizatör
  participant A as api (trips)
  participant PG as PostgreSQL
  participant R as Outbox rölesi (worker)
  participant Q as BullMQ
  participant W as worker (bildirim, e-posta, OG)
  O->>A: POST /v1/trips/{id}/decision {dateOptionId, planOptionId, reason?, version} + Idempotency-Key + CSRF
  A->>A: Aktör = oturumdan üye, politika: rol ∈ {organizer, co_organizer}, durum = planning, seçenekler bu plana ait (AZ-01, AZ-04)
  alt Yetkisiz ya da başka plan
    A-->>O: 404 (varlık sızdırmaz) ya da 403
  end
  alt Kazanandan farklı seçim ve gerekçe yok
    A-->>O: 422
  end
  A->>PG: BEGIN
  A->>PG: UPDATE trip SET status='decided', version=version+1 WHERE id=? AND version=? AND status='planning'
  alt 0 satır (eşzamanlı ikinci istek ya da eski sürüm)
    A->>PG: ROLLBACK
    A-->>O: 409 version-conflict
  end
  A->>PG: Açık oylamaları kapat, TripDecision ekle, CostEstimate decision görünümü (değişmez anlık görüntü)
  A->>PG: outbox: trips.decision.locked, idempotency kaydı
  A->>PG: COMMIT
  A-->>O: 200 karar + yeni version
  R->>PG: SELECT ... FOR UPDATE SKIP LOCKED (yayımlanmamış olaylar)
  R->>Q: add(jobId = olay kimliği) — tekilleştirme
  Q->>W: notify-fanout, email-send, og-image-render
  W->>PG: Güncel durum ve alıcı listesi yeniden okunur (çıkarılan üye atlanır) — BUS-05
  W->>W: Yan etki iş anahtarıyla tekil (e-posta sağlayıcısına idempotency anahtarı)
```

#### 6.4 Admin belge doğrulama (dört göz)

```mermaid
sequenceDiagram
  autonumber
  participant ED as ops_editor
  participant VR as ops_verifier
  participant ZT as Zero-trust + IdP (SSO+MFA)
  participant AW as admin-web
  participant AA as api-admin
  participant PG as PostgreSQL
  participant S3 as Nesne deposu
  participant WK as worker
  participant KTB as KTB sorgu ekranı
  ED->>ZT: SSO + MFA
  ZT->>AW: Erişim izni (cihaz ve kimlik politikası)
  ED->>AA: Taslak kaydet (tesis + belge alanları + kaynak/tarih)
  ED->>AA: POST /admin/v1/places/{placeId}/revisions (onaya gönder)
  AA->>PG: Revision(rev=3, submittedBy=ED, durum in_review), denetim kaydı
  VR->>ZT: SSO + MFA
  VR->>KTB: Belgeyi elle sorgular (sistem dışı)
  VR->>AA: Kanıt yükleme başlat (kind=evidence)
  AA-->>VR: Kısa ömürlü imzalı PUT → quarantine
  VR->>S3: Ekran görüntüsü yükle
  AA->>PG: Media(pending), outbox media.uploaded
  WK->>S3: Oku, imza/MIME/uzantı kontrolü, yeniden kodla, EXIF sil
  WK->>S3: evidence bucket'a yaz
  WK->>PG: Media = clean
  VR->>AA: POST /admin/v1/revisions/{revisionId}/approve {revisionVersion=3, belge türü, no, unvan, sorgu tarihi, evidenceMediaId}
  AA->>AA: Rol = ops_verifier, aktör ≠ submittedBy (BUS-01), kanıt bu tesise ait ve clean
  alt Aynı kişi
    AA-->>VR: 403 four-eyes-violation, güvenlik olayı (LOG-01)
  end
  AA->>PG: BEGIN, Revision sürümü hâlâ 3 mü? (değilse 409)
  AA->>PG: License = verified, verifiedAt, verifiedBy, nextDueAt = +150 gün, expiresAt = +180 gün
  AA->>PG: Place = published (CHECK approved_by <> submitted_by)
  AA->>PG: AuditLog (önce/sonra, istek kimliği), outbox catalog.license.verified, catalog.place.published
  AA->>PG: COMMIT
  AA-->>VR: 200
  WK->>PG: catalogVersion artır, yeni tesis için süre matrisi ön hesabı
```

#### 6.5 AI ayrıştırma: bütçe kontrolü, maskeleme, doğrulama

```mermaid
sequenceDiagram
  autonumber
  participant U as Kullanıcı
  participant A as api (assistant)
  participant PG as PostgreSQL (AiBudgetCounter, AiCallLedger)
  participant AI as ai (FastAPI)
  participant L as LLM sağlayıcısı
  participant G as geo / catalog
  U->>A: POST /v1/assistant/parse {text ≤ 500}
  A->>A: Bayrak ai.enabled, kota (kullanıcı/misafir/IP), uzunluk (INP-01)
  alt AI kapalı ya da kota dolu
    A-->>U: 503 ai-unavailable → istemci sessizce forma döner (AI-03 AC1–AC2)
  end
  A->>A: Model fiyat tablosunda mı? Değilse başlatma (AI-03)
  A->>PG: BEGIN, AiBudgetCounter(kullanıcı, global): reserved += maxCost WHERE spent + reserved + maxCost ≤ limit
  alt Bütçe yetersiz
    A->>PG: ROLLBACK
    A-->>U: 503 ai-unavailable (bütçe), assistant.budget.exhausted
  end
  A->>PG: AiCallLedger(status = reserved, reservedMicros, model, promptVersion), COMMIT
  A->>AI: POST /internal/v1/parse {text, model, maxTokens, deadlineMs} + servis JWT (aud=ai, scope=ai:parse, rsv, maxCostMicros)
  AI->>AI: rsv yoksa 403 budget_reservation_missing
  AI->>AI: Maskele: e-posta, telefon, IBAN, kişi adları, özel nitelikli veri → yer tutucular (İL-10). Maskeleme hatası → LLM çağrılmaz
  AI->>L: Yapılandırılmış çıktı isteği, yalnız salt okunur araçlar (imzalı referans paketinden)
  L-->>AI: Aday RadarQuery + kullanım
  AI-->>A: {candidate, usage: {model, inputTokens, outputTokens}, latencyMs, snapshotVersion}
  A->>PG: Defter: status = ok, costMicros (fiyat tablosundan), reserved -= maxCost, spent += cost
  alt ai zaman aşımı / hata
    A->>PG: Defter: status = unknown, spent += reservedMicros (en kötü durum), mutabakat işi sonra düzeltir
    A-->>U: 503 ai-unavailable → form
  end
  A->>A: snapshotVersion eskiyse yanıtı at → form. Katı şema doğrulama (fazla alan reddi, sözlük dışı etiket reddi, aralıklar, evidence alt dize kontrolü)
  A->>G: İlçe adlarını sunucuda yeniden çöz (pg_trgm), hücre kimliği LLM'den alınmaz
  A-->>U: 200 çipler + "çeviremediğim kısımlar", ham metin ve maske eşlemesi saklanmaz
```

**Notlar.**
- Anlatım (`/v1/assistant/narrate`, SSE) aynı bütçe ve defter modelini kullanır. Ek olarak çıktı doğrulayıcısı her sayıyı `PlanSuggestion` alanlarıyla karşılaştırır; eşleşmezse anlatım atılır, şablon metin gösterilir ve `assistant.narration.rejected` olayı yazılır (PRD AI-02 AC2). Ayrıntı [42-ai-architecture.md](42-ai-architecture.md).
- `ai` servisi kullanıcı kimliğini görmez; yalnız `actorRef` takma kimliği (log korelasyonu için) alır.

### Açık soru
- AI kapalıyken ya da bütçe dolunca `503` mı, yoksa `200` + `status: unavailable` mı dönülmeli? İstemci davranışı ikisinde de aynı (forma dönüş); karar [43-api.md](43-api.md)'de.
- CAPTCHA sağlayıcısı (Turnstile ya da hCaptcha) yurt dışında; misafir katılımında IP ve tarayıcı sinyalleri aktarılır. KVKK değerlendirmesi **[HUKUK-UZMAN]**.

---

## 7. Dağıtım topolojisi ve ağ bölgeleri

### Doğrulanmış
- NET-02 kartı uygulama portuna yalnız yetkili vekilin ulaşmasını, yönetim/DB/broker portlarının genel ağa açılmamasını istiyor; NET-04 kartı DB, Redis, worker, tarayıcı ve dış URL istemcisinin ağ izinlerinin ayrı allowlist'lerle tanımlanmasını istiyor (`redteam controls NET-02 NET-04 --full`, erişim: 11.12.2026).
- Cloudflare Authenticated Origin Pulls (AOP), origin'in Cloudflare'den gelen istekte istemci sertifikası (mTLS) istemesini sağlıyor. "Global AOP" sertifikası Cloudflare hesapları arasında ortak ve hesabı/alanı tanımlamıyor; alan ya da host bazlı AOP kendi sertifikanla kullanılabiliyor. AOP'yi açmak tek başına origin'de doğrulamayı zorlamıyor ([AOP](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/), erişim: 11.12.2026).

### Varsayım
- Seçilecek sağlayıcı özel alt ağ (VPC), güvenlik grubu/ağ ACL'i, NAT çıkışı ve özel uç noktalı (private endpoint) yönetilen veritabanı sunuyor. Huawei TR-Istanbul için VPC ve Direct Connect var; güvenlik grubu ve NAT ayrıntısı doğrulanmadı (§9).
- CDN/WAF olarak Cloudflare varsayıldı (Türkiye'de PoP'u ve Türkiye için Regional Services desteği doğrulandı, §9). Seçim değişirse eşdeğer özellikler (mTLS origin çekimi, WAF, bot yönetimi) aranır.

### Öneri

#### 7.1 Ortamlar

| Ortam | Amaç | Barındırma | Erişim | Veri | Swagger/OpenAPI |
| --- | --- | --- | --- | --- | --- |
| `local` | Geliştirme | Geliştirici makinesi; konteynerler (PostgreSQL+PostGIS, Valkey, SeaweedFS, Valhalla küçük extract, opsiyonel `ai` taklidi). **Karar (11.12.2026):** yerelde Docker kullanılmaz; konteynerler Apple `container` (OCI) ile çalışır, betik `infra/local/services.sh` | Yalnız localhost | Sentetik tohum (seed) verisi; gerçek kişisel veri yasak | Açık (rota kayıtlı, kimlik doğrulamasız) |
| `ci` | Otomatik test | GitHub Actions geçici ortam | — | Sentetik | Spec ↔ rota testi için rota kayıtlı; dışarı açık değil |
| `staging` | Uçtan uca doğrulama, tatbikat, sızma testi | Üretimle aynı sağlayıcı ve topoloji, küçük boyut, ayrı hesap/proje | **Tamamı** zero-trust ağ geçidi arkasında (kullanıcı web'i dahil); SSO + MFA | Sentetik ya da anonimleştirilmiş; üretim kopyası yasak | Kayıtlı, yalnız SSO + VPN/zero-trust arkasında (NFR-07) |
| `prod` | Kapalı beta | Türkiye'de (§9) | Kullanıcı web'i ve `/v1` CDN üzerinden; admin yalnız zero-trust | Gerçek | **Rota hiç kayıtlı değil** (NFR-05) |

- Her ortamın sırları, anahtarları, veritabanı ve nesne deposu ayrıdır. Ortamlar arası ağ yolu yoktur.
- Staging'den üretime veri akışı yoktur; üretimden staging'e yalnız anonimleştirme işinden geçmiş veri (ihtiyaç halinde, kayıtlı).

#### 7.2 Ağ bölgeleri

DMZ'de çalışan sunucu yoktur. İnternetten gelen trafik yalnız yönetilen kenar (CDN/WAF) ve yönetilen yük dengeleyiciden geçer.

| Bölge | İçerik | Giriş kimden | Çıkış kime |
| --- | --- | --- | --- |
| Z0 İnternet | Kullanıcılar, botlar | — | Z1 |
| Z1 Kenar (yönetilen) | CDN/WAF: TLS sonlandırma, WAF kuralları, bot koruması, statik önbellek | Z0 (443) | Z2 (443, mTLS istemci sertifikası) |
| Z2 Genel yük dengeleyici (yönetilen) | L7 LB; dinleyici yalnız 443 | Yalnız Z1 IP aralıkları + mTLS (AOP, alan bazlı sertifika) | Z3 |
| Z3 Uygulama alt ağı (özel) | `web`, `api`, `worker` | Z2 (yalnız `web` ve `api` portları); Z6 (yönetim) | Z4, Z5, Z7 (egress vekili) |
| Z4 İç servis alt ağı (özel) | `api-admin`, `admin-web` statik dosyaları, `ai`, `routing`, `otel-collector` | Z3 (`ai`, `routing`, `otel`), Z6 (`api-admin`, `admin-web`) | Z5 (`ai` yalnız nesne deposunda `ai-reference` okuma), Z7 (`ai` yalnız LLM) |
| Z5 Veri alt ağı (özel) | PostgreSQL (yönetilen, özel uç nokta), Redis/Valkey, nesne deposu özel uç noktası | Z3, Z4 (servis bazlı) | Yok (yedekleme sağlayıcı içinde) |
| Z6 Yönetim erişimi (zero-trust) | Zero-trust bağlayıcısı (connector); IdP ile SSO + MFA; cihaz durumu | İç ekip (Z0 üzerinden, kimlikle) | Z4 (`admin-web`, `api-admin`), gözlemlenebilirlik panoları, acil durum için Z3/Z5 (yalnız break-glass) |
| Z7 Çıkış (egress) | NAT + alan adı allowlist'li çıkış vekili | Z3, Z4 | İzinli dış hedefler (aşağıda) |
| Z8 CI/CD | GitHub Actions (barındırılan) | — | İmaj kaydı (registry); dağıtım, Z6 üzerinden ya da sağlayıcının kısa ömürlü kimliğiyle |

**Çıkış allowlist'i (Z7).**

| Kaynak | İzinli hedef | Amaç |
| --- | --- | --- |
| `ai` | LLM sağlayıcısının API host'u | Ayrıştırma, anlatım |
| `worker` | Hava sağlayıcısı (Open-Meteo ticari host'u, OpenWeather), e-posta sağlayıcısı API'si, push servisleri | Ön ısıtma, e-posta, push |
| `api` | CAPTCHA siteverify host'u, Apple/Google OIDC token ve JWKS uçları, hava sağlayıcısı (önbellek ıskası) | Doğrulama, giriş |
| `api-admin` | Admin IdP'nin OIDC uçları (yalnız SSO yapılandırılmışsa; altı `ADMIN_OIDC_*` değeri yoksa hiçbiri; 21.12.2026) | Admin girişi. Kayıt ve şifre yenileme e-postası dışarı gitmez: kuyruğa yazılır, worker gönderir |
| Tümü | Sağlayıcının KMS / sır yöneticisi / nesne deposu özel uçları | Sır ve anahtar |
| Hiçbiri | Bulut metadata servisi (gerekmedikçe), rastgele internet | NET-04, EXT-01 |

Kullanıcı girdisinden URL'ye istek atan bir bileşen yoktur. Dış bağlantılar (`/r/{token}`) sunucuda fetch edilmez; yalnız 302 ile yönlendirilir (EXT-01).

#### 7.3 Dağıtım birimleri, dinledikleri ağ ve portlar

Port numaraları örnektir; ilke "her birim yalnız kendi alt ağında ve yalnız listelenen kaynağa açık" kuralıdır.

| Birim | Ağ / bölge | Dinlediği port | Kim erişebilir | Not |
| --- | --- | --- | --- | --- |
| CDN/WAF | Z1 | 443 | Herkes | TLS 1.3 (gerekirse 1.2), HSTS |
| Genel LB | Z2 | 443 | Yalnız CDN (IP aralığı + mTLS) | Host allowlist: `<alan>` |
| `web` | Z3 | 3000 | LB | Sağlık ucu ayrı iç portta |
| `api` | Z3 | 8080 | LB; `web` (SSR çağrıları) | Yalnız `/v1`, `/r`, `/og` |
| `worker` | Z3 | Gelen bağlantı yok (metrik 9464 yalnız `otel-collector`) | — | — |
| `api-admin` | Z4 | 8081 | Zero-trust bağlayıcısı | Yalnız `/admin/v1`; public DNS kaydı yok |
| `admin-web` | Z4 | 8082 (statik) | Zero-trust bağlayıcısı | `api-admin` ile aynı origin |
| `ai` | Z4 | 8000 | `api`, `worker` (mTLS ya da servis JWT) | DB bağlantısı yok; yalnız `ai-reference` bucket'ını okur |
| `routing` | Z4 | 8002 | `api`, `worker` | Valhalla; yönetim uçları kapalı |
| `otel-collector` | Z4 | 4317 (gRPC), 4318 (HTTP) | Z3, Z4 servisleri | Redaksiyon işlemcisi |
| PostgreSQL | Z5 | 5432 (TLS zorunlu) | `api`, `api-admin`, `worker`, migration işi | `ai` ve `routing` erişemez |
| Redis/Valkey | Z5 | 6379 (TLS) | `api`, `api-admin`, `worker` | Servis başına ACL kullanıcısı |
| Nesne deposu | Z5 (özel uç) | 443 | `api` (imzalı URL üretimi), `api-admin`, `worker`, `ai` (yalnız `ai-reference` okuma) | Bucket politikası servis bazlı |
| Gözlemlenebilirlik arka ucu | Z4 | 443 | Zero-trust (insanlar), collector (veri) | Türkiye'de (§16) |

**Sağlık uçları.** `/healthz` (canlılık) ve `/readyz` (hazırlık) ayrı bir iç portta dinler ve LB dinleyicisine bağlı değildir. Yanıt yalnız `ok` / `fail`; sürüm, bağımlılık listesi ya da hata ayrıntısı içermez (OPS-01).

#### 7.4 Topoloji diyagramı

```mermaid
flowchart TB
  U["Kullanıcı / misafir"]
  OPS["İç ekip"]
  subgraph Z1["Z1 Kenar (yönetilen)"]
    CDN["CDN / WAF<br/>TLS, WAF, bot koruması"]
  end
  subgraph ZT["Z6 Zero-trust"]
    GW["Zero-trust ağ geçidi<br/>IdP SSO + MFA"]
  end
  subgraph CLOUD["Türkiye bölgesi — VPC"]
    LB["Z2 Genel LB<br/>yalnız CDN + mTLS"]
    subgraph Z3["Z3 Uygulama alt ağı"]
      WEB["web"]
      API["api"]
      WRK["worker"]
    end
    subgraph Z4["Z4 İç servisler"]
      AAD["api-admin + admin-web"]
      AI["ai"]
      RT["routing (Valhalla)"]
      OT["otel-collector"]
    end
    subgraph Z5["Z5 Veri alt ağı"]
      PG[("PostgreSQL")]
      RD[("Redis / Valkey")]
      OB[("Nesne deposu")]
    end
    EG["Z7 Çıkış vekili<br/>alan adı allowlist"]
  end
  EXT["Dış servisler<br/>LLM, hava, e-posta, push, OIDC, CAPTCHA"]
  U --> CDN --> LB
  LB --> WEB
  LB --> API
  WEB --> API
  CDN -. "PMTiles, temiz medya" .-> OB
  OPS --> GW --> AAD
  API --> AI
  API --> RT
  WRK --> RT
  WRK --> AI
  API --> PG
  API --> RD
  API --> OB
  WRK --> PG
  WRK --> RD
  WRK --> OB
  AAD --> PG
  AAD --> RD
  AAD --> OB
  API --> OT
  WRK --> OT
  AI --> OT
  AI --> EG
  WRK --> EG
  API --> EG
  EG --> EXT
```

### Açık soru
- Admin erişiminde zero-trust ağ geçidi (ör. CDN sağlayıcısının erişim ürünü) mi, sağlayıcının VPN'i mi kullanılacak? İlki admin kimlik verisini yurt dışı bir hizmetten geçirir **[HUKUK-UZMAN]**; ikincisinin Türkiye bölgesinde bulunduğu doğrulanmadı.
- CDN'den nesne deposuna doğrudan okuma (PMTiles, temiz medya) için bucket'ın CDN'e özel erişimle kısıtlanabildiği sağlayıcıda doğrulanmalı; yapılamıyorsa `api` üzerinden kısa ömürlü imzalı URL kullanılır.

---

## 8. "Dışarıya kapalı" uygulama ayrıntısı

### Doğrulanmış
- Kullanıcı talimatı ve PRD yorumu: public API yok; üretimde Swagger/OpenAPI rotası **hiç kayıtlı değil**; staging'de SSO + VPN arkasında; admin, AI servisi, DB ve kuyruk internetten erişilemez; MVP davet kodlu kapalı beta ([30-prd.md](30-prd.md) Okuma notu, İL-12, NFR-05, NFR-07).
- PRD, tarayıcıdan çağrılan bir API'nin ağ düzeyinde tamamen gizlenemeyeceğini kabul ediyor ve "kapalı"yı "belgelenmemiş, üçüncü tarafa açılmamış, anonim yazmaya izin vermeyen ve kötüye kullanıma karşı sınırlandırılmış" olarak tanımlıyor ([30-prd.md](30-prd.md) Okuma notu).
- Apple App Attest, anahtarın "Apple hardware running an uncompromised version of your app" üzerinde üretildiğini kanıtlar; sunucu tarafında sertifika zinciri, nonce ve sayaç doğrulaması gerekir. Apple, `attestKey` çağrılarını tüm kurulumlar toplamında saniyede 100'ün altında tutmayı ve kademeli açılışı öneriyor ([Establishing integrity](https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity), [Validating](https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server), [Preparing](https://developer.apple.com/documentation/devicecheck/preparing-to-use-the-app-attest-service), erişim: 11.12.2026).
- Google Play Integrity; uygulama, cihaz ve hesap kararları (verdict) verir. "Standard" istek birkaç yüz ms gecikmeyle sık kullanılabilir ve `requestHash` taşır; "classic" istek seyrek kullanılır ve `nonce` ister. Varsayılan günlük kota 10.000 istek ([Overview](https://developer.android.com/google/play/integrity/overview), [Setup](https://developer.android.com/google/play/integrity/setup), erişim: 11.12.2026).
- Expo'nun resmi `@expo/app-integrity` paketi iOS'ta App Attest'i, Android'de Play Integrity standart akışını sarıyor; SDK 57 dokümanı paketi "alpha" olarak işaretliyor ([Expo app-integrity](https://docs.expo.dev/versions/latest/sdk/app-integrity/), [v57](https://docs.expo.dev/versions/v57.0.0/sdk/app-integrity/), erişim: 11.12.2026).

### Varsayım
- Kapalı betada saldırı yüzeyinin büyük kısmı otomatik tarayıcılar ve davet linklerinin yanlış yere yayılmasıdır; hedefli saldırı olasılığı düşük ama sıfır değil.

### Öneri

#### 8.1 Dürüst çerçeve: neyi gizleyebiliriz, neyi gizleyemeyiz

| Gizlenemez | Neden | Bunun yerine |
| --- | --- | --- |
| `/v1` uçlarının varlığı ve biçimi | Web istemcisinin JavaScript'i ve ağ trafiği tarayıcıda görünür; mobil uygulama ikili dosyası çözülebilir. | Her uç kimlik, yetki ve kota ile korunur; "bilinmezlik" (obscurity) hiçbir kontrolün yerine geçmez (OPS-01: "Şema gizlemeyi yetkilendirme yerine koyma"). |
| İstemci API'sinin üçüncü taraf bir betikle çağrılması | Geçerli bir oturumu olan kullanıcı kendi oturumuyla istediği aracı kullanabilir. | Anonim yazma yok; davranış bazlı kota; kötüye kullanım sinyali; mobilde cihaz doğrulaması (Should). |
| Kapalı beta sayfalarının varlığı | Davet linkleri WhatsApp dışına sızabilir. | `noindex` (robots.txt sayfaları engellemez: engellenen sayfadaki `noindex` okunmaz), davet süre/kullanım sınırı ve iptal; önizlemede asgari veri (GRP-02 AC5). |

| Gizlenir / kapatılır | Nasıl |
| --- | --- |
| Admin yüzeyi (UI + API) | Ayrı süreç, ayrı alan adı (yalnız özel DNS), zero-trust + SSO + MFA. Public DNS'te kayıt yok; internetten TCP bağlantısı bile kurulamaz. |
| OpenAPI belgesi ve Swagger UI | Üretim build profilinde rota ve statik dosya hiç yok (aşağıda). |
| İç servisler (`ai`, `routing`, `otel-collector`), DB, Redis, nesne deposu | Özel alt ağ; public IP yok; güvenlik grubu yalnız listelenen kaynağa açık (§7.3). |
| Origin sunucular | Yalnız CDN'den, mTLS ile (NET-02). Doğrudan IP'ye istek bağlantı düzeyinde reddedilir. |

#### 8.2 Public API olmaması

- Üçüncü taraflara API anahtarı, OAuth istemcisi, geliştirici portalı ya da sözleşme verilmez (PRD §3, W).
- API'nin tek tüketicileri: `web` (aynı origin, çerez), `mobile` (Bearer JWT), `admin-web` (aynı origin, admin çerezi).
- Uygulama istemci kimliği: istemciler `X-Client-Version` başlığı taşır (ör. `ios/1.4.2`, [43-openapi.yaml](43-openapi.yaml)); bu bir **güvenlik kontrolü değildir**, yalnız sürüm envanteri ve hata ayıklama içindir (API-01). Güvenlik sinyali cihaz doğrulamasıdır (§8.5).
- Sürüm politikası: `/v1` tek aktif sürüm. Eski mobil sürümleri için en düşük desteklenen sürüm başlıkla bildirilir; desteklenmeyen sürüm `400 client-version-unsupported` alır ve istemci güncelleme ekranı gösterir (sözleşme 43'te).

#### 8.3 Swagger/OpenAPI politikası (ortam bazında)

| Ortam | `/docs`, `/swagger`, `/openapi.json`, `/api-json` vb. | Uygulama yöntemi | Test |
| --- | --- | --- | --- |
| `local` | Kayıtlı ve açık | Build profili `dev`: Swagger modülü yüklenir. | — |
| `ci` | Kayıtlı (yalnız test ağı) | Spec ↔ rota karşılaştırması için rota tablosu dökümü. | Rota ↔ spec farkı = kırmızı. |
| `staging` | Kayıtlı; yalnız zero-trust (SSO + MFA) arkasında; ayrıca uygulama içi admin oturumu ister | Build profili `staging`. LB kuralı da `/docs*` yolunu yalnız zero-trust kaynaklı isteğe açar. | İnternetten `GET /docs` → bağlantı yok/403. |
| `prod` | **Hiç kayıtlı değil** | Build profili `prod`: Swagger modülü ve spec dosyası imaja **girmez** (bağımlılık ağacından da çıkarılır). Başlangıç kontrolü: rota tablosunda doküman rotası varsa süreç açılmaz (KEY-01 benzeri "güvensiz ayarla başlama"). | Dağıtım sonrası duman testi: `GET /docs`, `/swagger`, `/openapi.json`, `/api-json`, `/v1/docs`, `/admin/v1/docs` → `404` (gövde, genel 404 ile bayt bayt aynı). |

- İç geliştirici portalı (SSO arkasında) spec'in statik HTML çıktısını sunar; üretim API'si spec sunmaz (NFR-07).
- Admin API'nin ayrı spec'i (`/admin/v1`) yalnız iç portalda yayımlanır.

#### 8.4 CORS, origin kilidi ve alan adı yapısı

| Host | İçerik | CORS | Çerez |
| --- | --- | --- | --- |
| `https://<alan>` | `web` (sayfalar), `/v1/*` → `api`, `/r/*` → `api`, `/og/*` → `api`, `/j/*` → `web` | **Yok.** Web ile API aynı origin olduğundan tarayıcıya hiçbir `Access-Control-Allow-Origin` başlığı dönülmez. Ön uçuş (preflight) `OPTIONS` istekleri `405`. | `__Host-sid` (HttpOnly, Secure, SameSite=Lax, Path=/), `__Host-csrf` (HttpOnly değil, Secure, SameSite=Strict) |
| `https://staging.<alan>` | Aynı yapı, zero-trust arkasında | Yok | Ayrı çerez adları (`__Host-sid-stg`, `__Host-gsid-stg`) |
| `https://admin.<iç-alan>` | `admin-web` + `/admin/v1/*` → `api-admin` | Yok | `__Host-asid` (HttpOnly, Secure, SameSite=Strict); kullanıcı çerezinden tamamen ayrı. OIDC geri dönüşü Strict çerezle çalışmadığı için `state`/`nonce` ayrı, 10 dakikalık `__Host-aoidc` (SameSite=Lax) çerezinde taşınır; geri dönüşte silinir (SES-01, TOK-03). Şifreli girişte (21.12.2026; 43-api §10) iki çerez daha: 10 dakikalık giriş bileti `__Host-apwd` (şifre adımı geçildi, kod bekleniyor; oturum değil) ve 90 günlük bilinen cihaz çerezi `__Host-adev` (yalnız deneme sayacını belirler; oturum değil); ikisi de HttpOnly, Secure, SameSite=Strict |
| Mobil | `https://<alan>/v1/*` | Uygulanmaz (tarayıcı değil) | Çerez yok; `Authorization: Bearer` |

- **Origin kilidi (NET-02):** LB yalnız CDN IP aralıklarından ve yalnız alan bazlı AOP istemci sertifikasıyla gelen bağlantıyı kabul eder. Host başlığı allowlist'i: `<alan>`. Diğer Host → `421`.
- **Origin başlığı denetimi (WEB-03):** Durum değiştiren her çerezli istekte `Origin` (yoksa `Referer`) `https://<alan>` olmalıdır; aksi `403`. Oturumsuz POST'lar (OTP isteği, davetle katılma, bekleme listesi) da bu kurala tabidir.
- **CSRF:** Oturuma bağlı imzalı çift gönderim (`__Host-csrf` = HMAC(oturum kimliği, rastgele)); `X-CSRF-Token` başlığı. GET her zaman salt okunur.
- **Yönlendirme ucu `/r/{token}`:** Token, kayıtlı `OutboundLink` kimliğine HMAC ile bağlı; hedef URL istekten alınmaz (EXT-01). Yanıtta `Referrer-Policy: no-referrer`.

#### 8.5 Mobil uygulama doğrulaması (Should)

- **Amaç:** Mobil `/v1` çağrılarının değiştirilmemiş uygulamadan ve gerçek cihazdan geldiğine dair **risk sinyali**. Kimlik doğrulamanın yerine geçmez.
- **iOS:** App Attest. Kurulum başına bir anahtar üretilir ve bir kez attest edilir (sunucu sertifika zincirini, `challenge`'ı ve uygulama kimliğini doğrular). Sonraki hassas isteklerde (OTP isteği, refresh, misafir yükseltme) assertion gönderilir; sunucu sayaç artışını doğrular.
- **Android:** Play Integrity "standard" istek; `requestHash` = isteğin kanonik özeti. Sunucu kararı Google'dan çözer ve `appIntegrity = PLAY_RECOGNIZED` ile `deviceIntegrity ⊇ MEETS_DEVICE_INTEGRITY` arar.
- **Politika:** Başlangıçta "gözlem modu": doğrulama başarısızsa istek reddedilmez, risk puanı yükselir (daha sıkı kota, CAPTCHA). Ret moduna geçiş, yanlış pozitif oranı ölçüldükten sonra bayrakla.
- **Kota:** Play Integrity varsayılan 10.000/gün sınırı nedeniyle doğrulama her istekte değil, oturum açılışında ve hassas uçlarda yapılır.
- **Bağımlılık:** `@expo/app-integrity` alpha; üretimde kullanmadan önce sürüm sabitlenir ve sunucu doğrulaması kendi kodumuzla yapılır.

#### 8.6 Bot ve kötüye kullanım koruması

| Katman | Kontrol | Kimlik |
| --- | --- | --- |
| Kenar | WAF yönetilen kuralları, bot skoru, ülke dışı yoğun trafikte meydan okuma (challenge), `/j/*` ve `/v1/auth/*` için hız sınırı | RES-01 |
| Uygulama kotası | Çok boyutlu sayaçlar (IP, oturum/kullanıcı, misafir üye, plan, uç sınıfı, global); Redis'te atomik; değerler §13.3 | RES-01, AUT-02 |
| CAPTCHA | Eşik aşımında: OTP isteği, davetle katılma, bekleme listesi, bildirim (PLC-04). Token sunucuda doğrulanır ve bizim tarafımızda atomik tüketilir (sağlayıcının tekrar tespiti "eventually consistent" olduğu için) | AUT-05 |
| Hesap varlığı | OTP isteği her zaman aynı yanıt ve benzer süre | AUT-02 |
| Kapalı beta | Hesap açmak için beta davet kodu; anonim Radar bayrakla kapatılabilir | ACC-03, RAD-01 AC3 |
| Kaynak maliyeti | AI bütçesi (kullanıcı + global), Valhalla matris parti sınırı, sonuç sayısı sınırı (≤ 20) | AI-03, RES-01 |

#### 8.7 Admin izolasyonu

- **Ayrı süreç:** `api-admin`, aynı kod tabanından ayrı giriş noktasıyla derlenir; yalnız `/admin/v1` ve `backoffice` yüklenir. `api` sürecinde admin kodu DI kabına hiç girmez (§4.4 testi).
- **Ayrı alan adı ve DNS:** `admin.<iç-alan>` yalnız özel DNS'te çözülür. Sertifika iç CA'dan ya da sağlayıcıdan.
- **Zero-trust:** Kimlik (IdP) + cihaz durumu + grup üyeliği. Ağ geçidi `api-admin`'e kimlik iddiasını imzalı başlıkla iletir; `api-admin` bu iddiayı doğrular **ve** kendi OIDC oturumunu açar (çift katman).
- **SSO + MFA (AUT-01):** IdP'de MFA zorunlu; `api-admin` ID token'ında `amr`/`acr` iddiasıyla MFA tamamlandığını doğrular. Tercih: oltalamaya dayanıklı faktör (passkey/güvenlik anahtarı).
- **Oturum:** Boşta 30 dk, mutlak 8 saat; hassas işlemlerde (rol atama, toplu kaldırma, dışa aktarma, ayar değişikliği) IdP'ye `max_age=0` ile yeniden doğrulama (PRD ADM-07).
- **Rol yaşam döngüsü (AZ-05, TOK-05):** Rol ataması uygulamada (`identity.AdminUser`); IdP grubu yalnız "admin paneline girebilir" kapısıdır. IdP'den kullanıcı kaldırılınca en geç bir sonraki istekte oturum düşer (her istekte admin kaydının `active` durumu ve oturum sürümü kontrol edilir).
- **Uygulama notu (11.12.2026):** İstemci `api` sürecinin admin yetkisine ulaşmasını dört bağımsız katman engeller. Admin paneli ve `ai` servisi henüz yazılmadı; yazıldıklarında aynı testler genişletilecek.
  1. **Bağımlılık:** `api-never-loads-backoffice` bağımlılık kuralı.
  2. **Rota sözleşmesi:** `/admin/` rotası yüklenmez.
  3. **Sözleşme üretimi:** istemci spec'inde admin kimliği bulunursa üretim durur.
  4. **Veritabanı:** `app_api` yetki envanteri birebir test edilir. Rol admin tablolarına erişemez, başka role üye değildir, `SET ROLE` yapamaz.
  - `identity.session.kind` yalnız `user` ya da `guest` olabilir; admin oturumu bu tabloya giremez.
  - `ai` servisinin veritabanı rolü yoktur (41 §16.1).
- **Acil erişim (break-glass):** İki kişilik kontrolle açılan, süreli, denetim kaydına yazılan ve alarm üreten tek hesap (AUT-04).

#### 8.8 İç servis kimliği

| Çağrı | Taşıma | Kimlik | Yetki |
| --- | --- | --- | --- |
| `api`/`worker` → `ai` | TLS (iç CA, sertifika ve host adı doğrulaması — NET-01) | Kısa ömürlü servis JWT (60 sn, `iss=api` ya da `worker`, `aud=ai`, `typ=svc+jwt`, `jti`, `scope`; LLM çağıran kapsamlarda `rsv` ve `maxCostMicros`), ayrı imza anahtarı (TOK-02) | `ai` yalnız `/internal/v1/mask`, `parse`, `narrate`, `summarize` uçlarını açar ([42-ai-architecture.md](42-ai-architecture.md)) |
| `api`/`worker` → `routing` | TLS | Ağ politikası + paylaşılan sır başlığı (Valhalla kimlik doğrulama sunmadığı için önünde ince bir vekil) | Yalnız `/sources_to_targets`, `/isochrone`, `/status` |
| Servis → PostgreSQL | TLS (`verify-full`) | Servis başına DB rolü (`app_api`, `app_admin`, `app_worker`, `migrator`) | §14.4 |
| Servis → Redis | TLS | Servis başına ACL kullanıcısı | Anahtar öneki ve komut kısıtı |
| Servis → nesne deposu | HTTPS (özel uç) | Servis başına erişim anahtarı ya da sağlayıcı rolü | Bucket ve önek bazlı |

Kubernetes'e geçildiğinde servis JWT yerine iş yükü kimliği + mTLS (servis ağı) değerlendirilir.

#### 8.9 Sürüm ve envanter (API-01, ARC-01)

- **Rota envanteri:** Her build, iki sürecin gerçek rota tablosunu (yöntem, yol, koruma grubu) makine-okunur olarak döker. CI bunu [43-openapi.yaml](43-openapi.yaml) ve admin spec'iyle karşılaştırır. Spec'te olmayan rota, spec'te olup kodda olmayan rota ya da "korunmasız" işaretli olmayan kimliksiz rota → build düşer.
- **Kimliksiz rota allowlist'i:** `POST /v1/auth/otp/request`, `POST /v1/auth/otp/verify`, `POST /v1/auth/oidc/{provider}/callback`, `POST /v1/auth/refresh`, `POST /v1/waitlist`, `POST /v1/waitlist/marketing-confirmation` (0056), `GET /v1/invites/{token}`, `POST /v1/invites/{token}/join`, `GET /v1/regions`, `GET /v1/tags`, `GET /v1/districts`, `GET /r/{token}`, `GET /og/*`, `GET /v1/share/plans/{shareId}`, anonim Radar uçları (bayrağa bağlı). Diğer her rota varsayılan olarak korunan gruptadır.
- **Bileşen envanteri:** Dağıtım birimleri, sürüm (imaj özeti), sahip, veri sınıfı, giriş/çıkış ağı ve kimlik biçimi tek bir envanter dosyasında; her dağıtım bu dosyayı build kimliğiyle günceller (ARC-01).

### Açık soru
- Kapalı betada anonim Radar araması açık kalsın mı (S-01)? Bu doküman varsayılanı korudu: açık ama sınırlı, bayrakla kapatılabilir.
- Mobil cihaz doğrulamasının (Should) ret moduna ne zaman geçeceği: yanlış pozitif eşiği ne olmalı?

---

## 9. Barındırma ve veri yerleşimi (NFR-09)

### Doğrulanmış

Türkiye'de bölgesi ya da veri merkezi olan sağlayıcılar. Tüm kaynaklar resmi sayfalar, erişim: 11.12.2026. Fiyat hiçbir sağlayıcı için doğrulanmadı.

| Sağlayıcı | Türkiye varlığı | Yönetilen PostgreSQL (PostGIS / pgvector) | S3-uyumlu depo | Kubernetes / konteyner | KMS / HSM | Diğer | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Huawei Cloud** | **TR-Istanbul (`tr-west-1`), GA.** Huawei'nin beyanı: yerel "3-AZ" mimari, Ankara'da DR merkezi, KVKK ve BDDK uyumu (sertifika adı verilmemiş). | **Kısmen.** FlexusRDS (MySQL, PostgreSQL) TR-Istanbul'da listeleniyor. Standart RDS for PostgreSQL'in bu bölgede bulunduğu doğrulanamadı. Genel eklenti tablosu (bölge ayrımı yok): PG18'de PostGIS 3.6.3 ve pgvector 0.8.2; ticari sürümler PG 13–18. | **Evet** (OBS, uç nokta `obs.tr-west-1.myhuaweicloud.com`). S3 uyumluluk matrisi doğrulanamadı. | **Evet.** CCE Turbo "Türkiye: TR-Istanbul"; CCE Standard "All regions". | **Evet** (KMS replica bölgelerinde TR-Istanbul; OBS SSE-KMS TR-Istanbul'da). Dedicated HSM doğrulanamadı. | Direct Connect (Turkcell, NGN). Yönetilen Redis (DCS), ELB, WAF, CDN, VPN doğrulanamadı. | [Bölgeler](https://support.huaweicloud.com/intl/en-us/intl_faq/en-us_topic_0115884695.html), [Haber](https://www.huaweicloud.com/intl/en-us/news/20251217162404982.html), [FlexusRDS](https://support.huaweicloud.com/intl/en-us/productdesc-flexus/pd_0000.html), [RDS PG eklentileri](https://support.huaweicloud.com/intl/en-us/usermanual-rds-pg/rds_09_0045.html), [RDS PG sürümleri](https://support.huaweicloud.com/intl/en-us/bulletin-rds-pg/rds_bulletin_0007.html), [OBS uç noktaları](https://support.huaweicloud.com/intl/pt-br/usermanual-obs/obs_41_0003.html), [CCE](https://support.huaweicloud.com/intl/en-us/productdesc-cce/cce_productdesc_0014.html), [KMS](https://support.huaweicloud.com/intl/en-us/usermanual-dew/dew_01_0325.html), [OBS SSE-KMS](https://support.huaweicloud.com/intl/en-us/ugobs-obs/obs_41_0035.html), [Direct Connect](https://support.huaweicloud.com/intl/en-us/productdesc-dc/dc_01_0004.html) |
| Huawei tabanlı "TR-Ankara-PUR" (`tr-central-201`) | Ayrı bölge; belgeleri 2024 tarihli; OBS uç noktası `hc.vodafone.com.tr` alan adı altında (işletici ve kamuya açıklığı doğrulanamadı) | Eski belge: PG 9.5–14, PostGIS ≤ 3.2.1, pgvector 0.4.1 | Evet (OBS) | Doğrulanmadı | Doğrulanmadı | — | [OBS](https://support.huaweicloud.com/intl/en-us/tr-central-201-api-obs/obs_04_0003.html), [RDS](https://support.huaweicloud.com/intl/en-us/tr-central-201-usermanual-rds/rds_09_0045.html) |
| **AWS** | **İstanbul Local Zone** (`eu-central-1-ist-1a`), GA 20.05.2026. Tam bölge değil. Duyuru: veriyi yerelde saklayıp yedekleyerek "data residency requirements" karşılanabileceğini söylüyor. | **Hayır** (Local Zone servis listesinde RDS yok; EC2 üzerinde kendin yönet). | Kısmen: yalnız S3 One Zone-IA (tek AZ). | **Evet** (EKS, ECS). | Local Zone listesinde yok; ana bölgede olduğu varsayılıyor (doğrulanmadı). | EC2 (C7i, M7i, R7i), EBS, ALB, VPC, Direct Connect. ElastiCache ve NAT Gateway yok. | [Duyuru](https://aws.amazon.com/about-aws/whats-new/2026/05/aws-local-zones-istanbul-turkiye/), [Local Zones özellikleri](https://aws.amazon.com/about-aws/global-infrastructure/localzones/features/) |
| **Google Cloud** | **Duyuruldu, açık değil.** Turkcell ortaklığı (20.11.2025). Turkcell KAP bildirimi: "2028 - 2029 timeframe" ve en az 3 zone. Locations sayfasında Türkiye yok. | Açılışta Cloud SQL beklenir (sayfa her yeni bölgenin Cloud SQL, GKE, Cloud Storage ve KMS ile açıldığını söylüyor). | — | — | — | — | [Blog](https://cloud.google.com/blog/products/infrastructure/new-google-cloud-region-coming-to-turkiye/), [KAP](https://kap.org.tr/en/Bildirim/1515880), [Locations](https://cloud.google.com/about/locations) |
| Microsoft Azure | Türkiye bölgesi yok (liste 08.12.2026'da güncellenmiş) | — | — | — | — | — | [Regions list](https://learn.microsoft.com/en-us/azure/reliability/regions-list) |
| Oracle OCI | Türkiye bölgesi yok | — | — | — | — | — | [Regions](https://docs.oracle.com/en-us/iaas/Content/General/Concepts/regions.htm) |
| Alibaba Cloud | Duyuruldu (23.09.2026): "over the next 12 months" içinde Türkiye bölgesi; servis listesi yok | — | — | — | — | — | [Basın](https://www.alibabacloud.com/en/press-room/alibaba-cloud-expands-global-infrastructure-and-ai) |
| **Bulutistan** (yerli) | "Türkiye'de 3 ilde 7 farklı veri merkezinde" | **Kısmen:** DBaaS "MySQL, PostgreSQL, Redis, Mongo, TimeScale", tamamen yönetilen. Sürüm, PostGIS, pgvector ve DBaaS'ın hangi veri merkezinde çalıştığı belirtilmemiş. | **Evet:** "S3 protokollerinin tamamını destekleyen API erişimi". | **Evet** (Kubernetes sayfası; control plane yönetimi belirtilmemiş). | Bulunamadı | Redis, LB, WAF (ana sayfa). Sertifikalar: ISO 27001:2022, 27017, 27018, 27701, 22301, 20000-1, ISAE 3402 SOC 1, CSA STAR. | [Ana sayfa](https://www.bulutistan.com), [DBaaS](https://www.bulutistan.com/database-as-a-service), [STaaS](https://www.bulutistan.com/storage-as-a-service), [Kubernetes](https://www.bulutistan.com/kubernetes), [Sertifikalar](https://www.bulutistan.com/sertifikalar) |
| Turkcell Bulut | Turkcell Veri Merkezleri (şehirler belirtilmemiş) | Veri Tabanı Yönetimi: motor belirtilmemiş; PostgreSQL doğrulanamadı | nDepo (nesne depolama); S3 API doğrulanamadı | Yalnız DevOps hizmeti kapsamında kurulum desteği; yönetilen K8s doğrulanamadı | Sayfada yok | Finans Bulut: "Merkez Bankası onaylı ve BDDK regülasyonuna uyumlu" | [Bulut servisleri](https://www.turkcell.com.tr/kurumsal/dijital-is-servisleri/bulut-servisleri), [Veri tabanı](https://www.turkcell.com.tr/kurumsal/dijital-is-servisleri/bulut-servisleri/turkcell-veri-tabani-yonetimi), [nDepo](https://www.turkcell.com.tr/kurumsal/dijital-is-servisleri/bulut-servisleri/turkcell-ndepo) |
| Türk Telekom Bulut | Var | Yok (PaaS sayfası okunamadı) | Yok (genel depolama ve yedekleme var) | Yok | Yok | Sanal veri merkezi, sanal LB, CDN, DDoS koruması, firewall; Tier 3 belgeleri | [turktelekombulut.com](https://www.turktelekombulut.com) |
| vMind | Var (İstanbul veri merkezi ifadesi GPU/AI hizmetlerinde) | Doğrulanamadı | Object Storage (S3 belirtilmemiş) | "Yönetilen bir platform" Kubernetes | Doğrulanamadı | LB; ISO 27001:2022, 27017, 27701, 22301, 20000-1 | [vmind.com.tr](https://www.vmind.com.tr) |
| Narbulut NOSS | "primary data center is in Istanbul"; veri Türkiye sınırları içinde | — | **Evet** (S3 uyumlu) | — | — | — | [NOSS](https://narbulut.com/en/narbulut-object-storage-service-noss-s3/) |
| Radore | Var | Yok (yalnız bulut sunucu görünüyor) | Yok | Yok | Yok | ISO 27001, ISO 22301, PCI-DSS | [radore.com](https://www.radore.com) |
| **Cloudflare** (kenar) | PoP: "Istanbul, TR" ve "Izmir, TR". Data Localization Suite: Türkiye için **Regional Services ✓**, Geo Key Manager ✗, Customer Metadata Boundary ✗. Regional Services yalnız Türkiye'deki veri merkezlerini kullanır; tek ülkeli bölgede "no automatic failover" ve SLA istisnası var. | — | — | — | — | CDN, WAF, Turnstile, AOP | [Network](https://www.cloudflare.com/network/), [DLS bölge desteği](https://developers.cloudflare.com/data-localization/region-support/), [Regional Services](https://developers.cloudflare.com/data-localization/regional-services/) |

Ek: Hiçbir sağlayıcının resmi sayfasında BTK onayı ya da Cumhurbaşkanlığı Dijital Dönüşüm Ofisi Bilgi ve İletişim Güvenliği Rehberi uyum beyanı bulunamadı. Natro/Turhost, Türksat Bulut, Netinternet kontrol edilmedi.

### Varsayım
- NFR-09 (birincil veri ve yedekler Türkiye'de) şu an bir ürün kararı; hukuken zorunlu olup olmadığı açık **[HUKUK-UZMAN]** ([30-prd.md](30-prd.md) §12 Açık soru). Bu doküman, kararın zorunlu olduğunu varsayarak tasarlar; zorunlu değilse seçenek kümesi genişler.
- Pilot ölçeğinde veri boyutu küçük (onlarca GB altı). Hesaplama ihtiyacını en çok Valhalla (bellek) ve görsel işleme belirler; boyutları ölçülmedi.

### Öneri

#### 9.1 Seçim ölçütleri

| Ölçüt | Ağırlık | Neden |
| --- | --- | --- |
| Birincil DB, yedek ve nesne deposu Türkiye'de | Zorunlu | NFR-09 |
| Yönetilen PostgreSQL + PostGIS + pg_trgm (pgvector Should; h3 Could) | Zorunlu (PostGIS), yüksek | Tek veri deposu kararı (ADR-004); kendi yönettiğimiz Postgres 1–2 geliştiricide RPO/RTO riskini büyütür |
| Otomatik yedek + zaman noktasına dönüş (PITR) | Zorunlu | NFR-03: RPO 15 dk |
| Özel ağ (VPC), güvenlik grupları, NAT/egress kontrolü | Zorunlu | NET-02, NET-04 |
| KMS (zarf şifreleme), sır yöneticisi | Yüksek | KEY-02, LED-04 |
| Yönetilen Redis-uyumlu servis | Orta (yoksa VM'de Valkey) | İşletim yükü |
| Yönetilen Kubernetes | Düşük (büyüme aşamasında) | MP-13 |
| Sertifikalar (ISO 27001/27017/27018) ve sözleşmede veri işleyen hükümleri | Yüksek | KVKK md. 12 (veri güvenliği) **[HUKUK-UZMAN]** |
| Destek dili ve faturalama (TL) | Orta | Küçük ekip |

#### 9.2 Kısa liste ve karar yolu

1. **Huawei Cloud TR-Istanbul — birinci aday.** Tek hiper-ölçek Türkiye bölgesi; K8s, OBS ve KMS bölgede doğrulandı. **Açık risk:** standart yönetilen PostgreSQL'in bölgede bulunması ve PostGIS/pgvector sürümleri. Seçimden önce sağlayıcıdan yazılı teyit (konsol ekran görüntüsü + sözleşme eki) alınmalı. FlexusRDS'in PostGIS desteklediği doğrulanmadı.
2. **Bulutistan — ikinci aday (yerli).** DBaaS PostgreSQL, S3 ve Kubernetes listeleniyor; sertifika kümesi güçlü. **Açık risk:** PostGIS/pgvector ve DBaaS'ın hangi veri merkezinde çalıştığı; KMS bulunamadı (zarf şifreleme anahtarı için ayrı çözüm gerekir).
3. **AWS İstanbul Local Zone — yedek seçenek.** Konteyner ve EC2 var, ama yönetilen PostgreSQL yok ve S3 tek AZ. PostgreSQL'i EC2'de kendimiz işletmek, 1–2 geliştirici için RPO/RTO riskini artırır. KMS ana bölgede ise anahtar yurt dışında olur **[HUKUK-UZMAN]**.
4. **Google Cloud Türkiye (2028–2029) ve Alibaba (≤ 12 ay):** MVP için değil; büyüme aşamasında yeniden değerlendirilir.

**Karar kuralı:** Aday 1 yazılı teyidi verirse Huawei; vermezse Bulutistan (PostGIS teyidiyle). İkisi de PostGIS'li yönetilen Postgres veremezse: Türkiye'de VM üzerinde kendimiz işlettiğimiz PostgreSQL (yönetilen yedekleme ajanıyla), ve bu karar ADR olarak RPO/RTO riskini açıkça kabul eder.

#### 9.3 Önerilen başlangıç topolojisi (kapalı beta)

| Kaynak | Adet / boyut (tahmin, ölçülmedi) | İçerik |
| --- | --- | --- |
| Yönetilen PostgreSQL | 1 birincil + 1 bekleme (aynı bölgede farklı AZ, sağlayıcı destekliyorsa); PITR açık | Tüm şemalar |
| VM `app-1`, `app-2` | 2 × orta boy | `web`, `api`, `worker` konteynerleri (iki kopya, LB arkasında) |
| VM `int-1` | 1 × bellek ağırlıklı | `routing` (Valhalla Türkiye karoları), `ai`, `api-admin`, `admin-web`, `otel-collector` |
| Redis-uyumlu | Yönetilen (varsa) ya da `int-1` üzerinde Valkey (kalıcılık AOF) | Kuyruk, kota, önbellek |
| Nesne deposu | Sağlayıcının S3-uyumlu deposu; bucket'lar: `quarantine`, `media`, `evidence`, `exports`, `tiles`, `ai-reference`, `backups` | Ayrı erişim politikaları |
| Yönetilen LB | 1 | Yalnız CDN'den |
| CDN/WAF | Cloudflare (Regional Services Türkiye değerlendirilerek; yalnız Enterprise, [51-financials.md](51-financials.md) F-14) ya da yerli CDN/WAF | Kenar |
| Gözlemlenebilirlik | `int-1`'de ya da ayrı küçük VM'de (§16) | İz, metrik, log |

- Neden 3 VM: `api` ve `web` için iki kopya (tek VM kaybında hizmet sürer; NFR-03 %99,5), iç servisler tek VM'de (kritik olmayan bağımlılıklar, §18). `routing` çökerse arama "yaklaşık süre" ile devam eder.
- VM'lerde: konteynerler non-root, salt okunur kök dosya sistemi, `no-new-privileges`, Docker soketi bağlanmaz (OPS-03); SSH yok, yönetim zero-trust ya da sağlayıcı konsolu üzerinden (OPS-02).

#### 9.4 Büyüme yolu

| Aşama | Tetikleyici | Değişiklik |
| --- | --- | --- |
| A — Kapalı beta | Başlangıç | §9.3 |
| B — Açık beta | NFR-02 hedefinin %50'si ya da ekip 3+ | `worker` ayrı VM; PostgreSQL okuma kopyası (Radar okuma yolu); Valhalla ayrı VM; yönetilen Redis |
| C — Ölçek | Tepe 20 arama/sn üstü, birden çok bölge (pilot dışı il) | Yönetilen Kubernetes (Huawei CCE ya da muadili); otomatik ölçekleme; servis ağı (mTLS) |
| D — Servis ayrıştırma | §4.5 tetikleyicileri | `geo/routing`, `media`, `notifications` ayrı servisler |
| E — Çoklu bölge | Google Cloud/Alibaba Türkiye bölgeleri açılırsa | Felaket kurtarma için ikinci sağlayıcıda yedek (Türkiye'de) |

#### 9.5 KVKK yurt dışı aktarım etkisi

Mimarinin Türkiye dışına veri çıkaran her noktası (her biri **[HUKUK-UZMAN]**):

| Akış | Giden veri | Kişisel veri mi? | Azaltma |
| --- | --- | --- | --- |
| LLM sağlayıcısı (AI-01/02) | Maskeli serbest metin, plan nesnesi | Maskelemeye rağmen olabilir | Maskeleme, kullanıcı kimliği yok, sağlayıcıda eğitim kapalı; standart sözleşme + 5 iş günü bildirim ([12-legal.md](12-legal.md) §8). Çözülmezse AI kapalı başlar. |
| E-posta sağlayıcısı | Alıcı e-postası, işlem iletisi içeriği | Evet | Yurt içi sağlayıcı tercih; değilse standart sözleşme. İçerikte asgari veri (plan adı yerine "Planınızda yeni gelişme"). |
| Push (Expo, APNs, FCM) | Cihaz token'ı, bildirim metni | Evet (token) | Bildirim metninde kişisel veri yok; push Should. |
| CDN/WAF (TLS sonlandırma) | Tüm HTTP trafiği (IP, çerez, gövde) | Evet | Cloudflare Regional Services (Türkiye) ile işlem Türkiye'deki veri merkezlerinde tutulabilir. Regional Services yalnız Enterprise planında ücretli eklentidir ve fiyatı yayımlanmıyor ([51-financials.md](51-financials.md) F-14); Pro/Business planlarında yoktur. Alternatif: yerli CDN/WAF. |
| CAPTCHA (Turnstile/hCaptcha) | IP, tarayıcı sinyalleri | Evet | Yalnız eşik aşımında göster. |
| Apple/Google OIDC | Kimlik akışı (kullanıcı zaten sağlayıcıda) | Evet | Kullanıcının kendi tercihi; aydınlatmada belirtilir. |
| Hava sağlayıcısı | 0,1° ızgara hücresi koordinatı (tesis bölgesi, kullanıcı konumu değil) | Hayır (varsayım) | Kullanıcı konumu hava isteğinde kullanılmaz. |
| GitHub (kaynak kod, CI) | Kod, test logları | Olmamalı | CI'da gerçek veri yok; log redaksiyonu. |
| Hata izleme / analitik SaaS | — | — | MVP'de kullanılmaz; Türkiye'de kendi barındırmamız (§16). |

### Açık soru
- Huawei TR-Istanbul'da standart RDS for PostgreSQL ve PostGIS/pgvector var mı? (Yazılı teyit gerekli.)
- Bulutistan DBaaS PostgreSQL'de PostGIS ve pgvector var mı; hangi veri merkezinde; PITR ve RPO değeri ne?
- KMS'nin Türkiye dışında olması (AWS senaryosu) ya da hiç olmaması (Bulutistan senaryosu) IBAN şifrelemesinde kabul edilebilir mi? **[HUKUK-UZMAN]**
- CDN'in yabancı PoP'larda TLS sonlandırması aktarım sayılır mı; Regional Services yeterli mi? **[HUKUK-UZMAN]**
- Tedarikçi seçiminde kurumsal müşteri, yatırımcı ya da kamu kurumu tercihleri (ör. belirli sağlayıcılara yönelik politikalar) bir kısıt mı? (Kullanıcı kararı.)

---

## 10. Rotalama ve harita

### Doğrulanmış

| Motor | Lisans | İsokron | Matris | Varsayılan sınırlar | Sürüm | Kaynak (erişim: 11.12.2026) |
| --- | --- | --- | --- | --- | --- | --- |
| **Valhalla** | MIT | Var (süre ya da mesafe konturu; varsayılan "up to four contours") | Var (`/sources_to_targets`; one-to-many, many-to-one, many-to-many) | Araç: `max_matrix_distance` 400.000 m, `max_matrix_location_pairs` 2500, `max_locations` 20. İsokron: `max_contours` 4, `max_time_contour` 120 dk, `max_distance_contour` 200 km. Yapılandırmayla değiştirilebilir. | 3.9.3 (17.11.2026) | [GitHub](https://github.com/valhalla/valhalla), [isochrone](https://valhalla.github.io/valhalla/api/isochrone/), [matrix](https://valhalla.github.io/valhalla/api/matrix/), [config](https://raw.githubusercontent.com/valhalla/valhalla/master/scripts/valhalla_build_config) |
| OSRM | BSD-2-Clause | **Yok** (issue #5910 2020'den beri açık) | Var (Table servisi) | `max-table-size` varsayılanı 100 | v26.11.0 (01.11.2026; aylık sürüm ritmi) | [GitHub](https://github.com/Project-OSRM/osrm-backend), [#5910](https://github.com/Project-OSRM/osrm-backend/issues/5910), [http.md](https://github.com/Project-OSRM/osrm-backend/blob/master/docs/http.md) |
| GraphHopper (açık kaynak) | Apache-2.0 | Var (`/isochrone`, `/spt`) | **Açık kaynakta yok** (yalnız ticari Directions API) | — | 11.1 (29.09.2026) | [GitHub](https://github.com/graphhopper/graphhopper), [open source](https://www.graphhopper.com/open-source/) |
| OpenRouteService | Depoda GPL-3.0 ve LGPL-3.0 dosyaları (ana lisans ayrımı doğrulanamadı) | Var | Var | — | v10.2.0 (09.12.2026) | [GitHub](https://github.com/GIScience/openrouteservice) |

- **OSM extract:** Geofabrik Türkiye dosyası `turkey-latest.osm.pbf`, yaklaşık 626 MB; Geofabrik "normally updated every day" diyor; veri ODbL 1.0 ([turkey.html](https://download.geofabrik.de/europe/turkey.html), [download.geofabrik.de](https://download.geofabrik.de/), erişim: 11.12.2026).
- **Atıf:** OSMF Attribution Guidelines'a göre rotalama ve geocoding motorları ile bunları kullanan uygulamalar, harita gösterilmese bile OSM'e atıf vermeli; etkileşimli haritada atıf köşede durur, kapanabilir ama bulunabilir kalmalı; tek tek rota talimatlarında atıf, Derivative Database oluşmadıkça gerekmez ([Attribution Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines), erişim: 11.12.2026; ayrıca [10-api-feasibility.md](10-api-feasibility.md) B2.1).
- **ODbL Produced Work:** "a work (such as an image, audiovisual material, text, or sounds)"; md. 4.3 kamuya açık Produced Work'te veri kaynağını belirten bir uyarı istiyor ([ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), erişim: 11.12.2026).
- **Vektör karo seçenekleri** (erişim: 11.12.2026):

| Bileşen | Lisans | Not | Kaynak |
| --- | --- | --- | --- |
| PMTiles (biçim ve okuyucular) | Referans uygulamalar BSD-3-Clause, spec CC0 | Tek dosya, HTTP range ile okunur; sunucu gerekmez | [PMTiles](https://github.com/protomaps/PMTiles) |
| Protomaps basemap | Kod BSD-3, stil CC0; karolar ODbL kapsamında Produced Work | "© OpenStreetMap" atfı zorunlu; değiştirilmiş fork/karo API'sine farklı ad verilmeli | [basemaps](https://github.com/protomaps/basemaps), [downloads](https://docs.protomaps.com/basemaps/downloads) |
| Planetiler | Apache-2.0 | OpenMapTiles profiliyle üretilirse OpenMapTiles atfı | [planetiler](https://github.com/onthegomap/planetiler) |
| OpenMapTiles şeması | Kod BSD; şema ve tasarım CC-BY 4.0 | "© OpenMapTiles © OpenStreetMap contributors" | [LICENSE.md](https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md) |
| Martin (karo sunucusu) | Apache-2.0 veya MIT | PostGIS'ten dinamik karo | [martin](https://github.com/maplibre/martin) |
| tileserver-gl | BSD-2-Clause | — | [LICENSE](https://github.com/maptiler/tileserver-gl/blob/master/LICENSE.md) |
| MapLibre GL JS / Native | BSD-3-Clause / BSD-2-Clause | GL JS v6.22.0 | [GL JS](https://github.com/maplibre/maplibre-gl-js), [Native](https://github.com/maplibre/maplibre-native) |

#### Yerel ölçüm (GEO-02, 13.12.2026)

Ortam: geliştirici makinesi (Apple silicon, 10 çekirdek, 32 GB), Apple `container` 1.3.0; imaj `ghcr.io/valhalla/valhalla:3.9.3-arm64` (manifest `sha256:d9b50084…a2bf`, 17.11.2026); veri Geofabrik `turkey-261212.osm.pbf` (656.638.629 bayt, MD5 Geofabrik'in `.md5` dosyasıyla aynı). Komutlar `infra/local/valhalla.sh`; ölçüm betikleri depoya girmedi. Üretim donanımında tekrar ölçülecek.

| Ölçüm | Sonuç |
| --- | --- |
| Karo derleme (8 çekirdek, 12 GiB sınır) | 193 sn; tepe bellek ~7,1 GiB (10 sn'lik örnekleme); `valhalla_tiles.tar` 1,16 GB + `admins.sqlite` 13,6 MB. Zaman dilimi verisi yok (indirilmez); uyarı yalnız komşu ülke idari sınırları için. |
| Servis belleği (4 çekirdek, 4 GiB sınır) | Boşta 145 MiB; 50'lik parçalarla yükte ~2,5 GiB; tek istekte 1×1000 gönderilince 3,9 GiB (sınıra dayandı). |
| Yolsuz çift | `time` ve `distance` `null` döner. |
| Tek konum ağa bağlanamıyor | Bütün istek 400, `error_code` 170 ("unconnected regions"); diğer çiftler de gelmez. |
| Kuş uçuşu sınırı aşıldı | Bütün istek 400, `error_code` 154. |
| `max_matrix_distance` | Yalnız kuş uçuşu doğrulaması değil, matris aramasının maliyet eşiği de bu değerden türer: 400 km'de İstanbul→İğneada (~2,8 sa) `null`, 600 km'de Kadıköy→Ankara (~3,6 sa) `null`; 800 km ve üstünde ikisi de bulundu. |
| Algoritma | Araç profilinde `select_optimal` her zaman `costmatrix` seçti. `timedistancematrix` 1×N'de N'den bağımsız ~3,2 sn, 24×100'de > 20 sn: kullanılmaz. |
| Matris gecikmesi (`costmatrix`, eşik 1.000 km, pilot kutularına hedef) | Tek istekte süre hedef sayısıyla doğrusal: 1×10 ~90 ms, 1×50 ~450 ms, 1×100 ~1,1 sn, 1×200 ~2,7 sn. Eşik 400 km'de yalnız ~%25–35 daha hızlı ve yanlış `null` üretiyor. |
| Paralel parçalar | 1×200: tek istek 2,4 sn → 50'lik 4 parça 0,65 sn; 1×120, 30'luk parça: 0,33 sn; 24×100, 25'lik parça: 1,15 sn; 12×100, 50'lik parça: 1,14 sn. |
| İstemci vazgeçince | Motor hesaplamayı sürdürür (1×1000 isteği zaman aşımından sonra dakikalarca %1800 CPU). İş birimi parça boyuyla sınırlanmalı. |
| Kalibrasyon (8 İstanbul ilçesi × 15 hafta sonu hedefi = 120 çift, hepsi bağlantılı) | Yol/kuş uçuşu p10/p50/p90 1,17 / 1,35 / 1,78; yol hızı p50 101 km/sa (trafiksiz); örnek: Kadıköy→Sapanca 126 km / 66 dk, →Şile 74 km / 44 dk, →Abant 257 km / 135 dk, →İğneada 237 km / 156 dk. |
| Uçtan uca (servis + yerel veritabanı, sentetik 3 konaklama) | Kadıköy hücresi soğuk 138 ms, önbellekten 1 ms: bungalov 71 dk, kamp 68 dk, İğneada glamping 168 dk. |

### Varsayım
- Üretim donanımında gecikme ve bellek yerel ölçümden farklı olabilir; §13 bütçesi yük testinde (§17) yeniden ölçülür.
- Yaklaşık süre katsayıları (1,35 ve 100 km/sa) motorun trafiksiz değerine yakın olmak için seçildi; gerçek Cuma akşamı trafiği daha yavaştır (Açık soru).
- Pilot bölgelerde (Sapanca–Kartepe, İğneada) yayınlanmış tesis sayısı birkaç yüzü geçmez (PRD §4 varsayımı: 60–120 konaklama + aktivite + yeme-içme). Kaba filtre sonrası tek aramada aday sayısı çoğunlukla < 300.

### Öneri

#### 10.1 Motor seçimi: Valhalla

| Gereksinim | Valhalla | OSRM | GraphHopper OSS | ORS |
| --- | --- | --- | --- | --- |
| Menzil isokronu (RAD-10, Should) | ✓ yerleşik | ✗ (ayrı araç gerekir) | ✓ | ✓ |
| 1×N süre matrisi (RAD-05, Must) | ✓ | ✓ | ✗ (ticari) | ✓ |
| Çoklu kaynak grup matrisi (GRP-05) | ✓ M×N | ✓ | ✗ | ✓ |
| Lisans riski | Düşük (MIT) | Düşük (BSD-2) | Düşük, ama matris yok | Copyleft (GPL/LGPL) **[HUKUK-UZMAN]** |
| Tek motorla iki ihtiyaç | ✓ | ✗ | ✗ | ✓ |

**Karar: Valhalla.** OSRM'in matris hızı yüksek olabilir, ama isokron için ikinci bir araç gerektirir. GraphHopper OSS'te matris yok. ORS copyleft. PRD S-09 bu kararla kapanır.

#### 10.2 Valhalla yapılandırması ve kullanım

| Konu | Değer / kural | Gerekçe |
| --- | --- | --- |
| Profil | `auto`; trafik yok; kartta "trafiksiz tahmini süre" | RAD-05 AC2 |
| Matris boyutu | Bir istekte ≤ 2.500 çift ve arama yolunda ≤ 30 hedef (gece ön hesapta ≤ 50); parçalar paralel gider. Grup radarında her parçada bütün üye hücreleri. | Süre hedef sayısıyla doğrusal; motor vazgeçilen isteği de bitirir (§10 ölçüm). Küçük parça süreyi ve iş birimini sınırlar |
| `max_matrix_distance` | 1.000 km (varsayılan 400 km değil). Uygulama kuş uçuşu 384 km'den (240 dk × 1,6 km, PRD kaba filtresi) uzak hedefi motora hiç göndermez. | Bu değer matris aramasının maliyet eşiğini de belirler; 400 km'de ~2,8 saatlik İğneada "yolsuz" çıktı (§10 ölçüm) |
| İsokron `max_time_contour` | 240 dk'ya çıkarılır (varsayılan 120). İsokron yalnız harita gösterimi içindir; (hücre, dakika) için 7 gün önbellek. Gecikme ölçülene kadar 120 dk üstü isokron "yaklaşık" etiketlenebilir. **Uygulandı (25.12.2026):** `GET /v1/radar/searches/{searchId}/reach`, önbellek 0091. | RAD-10; PRD menzil 30–240 dk |
| Zaman aşımı | Matris: arama başına toplam 1,5 sn (paralel parçalar ve bölme çağrıları dahil); gece ön hesapta istek başına 5 sn. İsokron 3 sn (RAD-10) | §13 bütçesi; §18 bu değere hizalandı |
| Eşzamanlılık | `api` süreci içinde kapı: süreç başına 8 eşzamanlı çağrı, 16 bekleyen, en çok 250 ms bekleme; aşımda yaklaşık süre. Aynı anda aynı (sürüm, hücreler, hedefler) isteği tek çağrı | ARC-05, RES-01 |
| Önbellek | (H3 r8 hücre, tesis, `routingDataVersion`) → süre; **yalnız `geo.travel_time_cache`** (Postgres, 7 gün). Redis'te süre anahtarı yok (aşağıdaki not) | PRD §4.2 madde 6 |
| Kötü konum | Tek konum isteği 170/171 ile düşürürse parça ikiye bölünerek ayrılır (önce hedefler, sonra kaynaklar); ayrılan çift bu sürümde "yolsuz" saklanır. Parça başına en çok 24 çağrı (gece 48); başka redler bölünmez ve hata log'u üretir | Bir veri hatası bütün aramayı yaklaşığa düşürmesin |
| Ön hesap | Gece 01:10–06:10 saatte bir: İstanbul ilçe merkez hücreleri + son 30 günde kullanılan en yeni 500 hücre × tüm yayınlanmış konaklamalar; 2 günden uzun geçerli çift atlanır. Bölge içi tesis-tesis matrisi (aktivite ≤ 30 dk, yeme-içme ≤ 20 dk) plan bileşimiyle (RAD-B) gelir | §6.1 notu; §12 |
| Bozulma | Valhalla yoksa (kapalı, etkin sürüm yok, hata, devre açık, kapı dolu): kuş uçuşu × 1,35 / 100 km/sa (ölçülen medyanlar; süre hatası p10/p50/p90 −%34 / +%3 / +%27); "yaklaşık" etiketi; önbelleğe yazılmaz; sert filtre × 1,2 | PRD §4.7; §10 ölçüm |

**Önbellek sapması (GEO-02 kararı):** İlk tasarımdaki "Redis 7 gün + Postgres" yerine yalnız Postgres kullanılır. Gerekçe: (1) bir arama N tesis için N anahtar okur; ortak `KvCache` arayüzünde çoklu okuma yok ve N gidiş-dönüş Postgres'teki tek `WHERE place_id = ANY(...)` sorgusundan pahalı; (2) tesis konumu değişince o tesisin satırları tek `DELETE` ile silinir; (3) Valkey kalıcı değil, gece ön hesabı yeniden başlatmada kaybolur. Postgres okuması yerel ölçümde 1–3 ms. Yük testinde (§17) darboğaz çıkarsa Redis katmanı arkadan eklenir.

#### 10.3 OSM verisi güncelleme hattı

1. **Haftalık** (pazartesi gece): Geofabrik `turkey-latest.osm.pbf` indirilir; MD5/SHA sağlama Geofabrik'in yayımladığı dosyayla karşılaştırılır (OPS-04: kaynak izlenebilir).
2. Ayrı bir derleme işinde (CI ya da geçici VM; `api` ağında değil) Valhalla karoları ve PMTiles altlığı üretilir.
3. Duman testi: sabit 20 rota çiftinin süresi önceki sürümle karşılaştırılır; %15'ten fazla sapma insan onayı ister.
4. **Mavi/yeşil geçiş:** Yeni karolar ikinci `routing` örneğine yüklenir, trafik çevrilir. `routingDataVersion` (extract tarihi) artar; süre önbelleği sürüm anahtarıyla doğal olarak geçersizleşir. Sürüm operatör komutuyla etkinleşir (`pnpm --filter @travel/api routing-dataset -- --extract-date … --engine-version … --activate`; motorun `/status` sürümü kontrol edilir; denetim kaydı yazılır; geri dönüş aynı komutla). GEO-02'de `geo.routing_data.updated` olayı yok: yeni sürümü sonraki gece ön hesabı (saatte bir, 01:10–06:10) alır.
5. Eski sürüm 2 hafta saklanır (geri dönüş).

Günlük güncelleme gereksiz: hafta sonu planlaması için yol ağındaki günlük değişiklikler önemsiz; derleme maliyeti yüksek.

**Uygulama notu (GEO-03, 17.12.2026; A senaryosu: aylık, elle; 50-roadmap §V).** Runbook: [55-runbook.md](55-runbook.md) §5.

- **Adım 1, sağlama:** `infra/local/valhalla.sh verify` PBF'i Geofabrik'in `.md5`'iyle karşılaştırır ve sha256 kaydı yazar. `build` bu kayıt olmadan ya da dosya sonradan değiştiyse derlemez (OPS-04). Betik hiçbir şey indirmez.
- **Adım 3, duman testi:** `routing-smoke` sabit 20 çifti (5 çıkış: Kadıköy, Beşiktaş, Bakırköy, İzmit, Bursa; 4 pilot hedef: Sapanca, Maşukiye, İğneada, Şile) etkin ve aday motorda tek matris isteğiyle ölçer. Şunlar hata sayılır ve çıkış kodu 3 verir:
  - %15'ten fazla sapma (kısalma da sayılır);
  - etkin sürümde bağlı olup adayda kaybolan çift;
  - ilk kurulumda bağlantısız ya da 5 dakika – 8 saat dışında süre.

  İnsan inceler; kabul ederse gerekçeyle (`--accept`, 10–200 karakter) rapor yeniden üretilir. Rapor koordinat ve kişisel veri taşımaz.
- **Adım 4, etkinleştirme:** etkin bir sürüm varken daha önce hiç etkinleşmemiş sürüm, yalnız bu sürüm ve motor için yazılmış raporla etkinleşir (`routing-dataset --smoke`). Rapor geçmiş ya da gerekçeyle onaylı olmalı, en çok 7 günlük olmalı ve hata sayısı çiftlerle tutmalı. Denetim kaydına rapor özeti yazılır (gerekçe metni değil). Daha önce etkin olmuş sürüme dönüş rapor istemez (`rollback: true`).
- **Mavi/yeşil:** yerelde aday motor ikinci kapsayıcıdır (`candidate`, 8003).
- **Adım 5, saklama:** `prune` etkin ve bir önceki sürümü bırakır; çalışan kapsayıcının karosu silinmez.
- **Bekleyen:** derleme ve aday örnek üretim altyapısında P-03 ile. Haftalık otomatik hat açık betada (GEO-3b).

#### 10.4 Altlık harita ve karo seçimi

| Seçenek | Artı | Eksi | Karar |
| --- | --- | --- | --- |
| **Protomaps basemap → Türkiye PMTiles, CDN'den statik** | Sunucu yok; maliyet düşük; BSD/CC0 stil; MapLibre ile web ve mobil | Stil ve Türkçe etiket özelleştirmesi emek; aylık/haftalık yeniden üretim | **Seçildi** |
| Planetiler + OpenMapTiles şeması | Olgun şema, hazır stiller | CC-BY 4.0 şema atfı ek yükümlülük | Yedek |
| Martin ile PostGIS'ten dinamik karo | Kendi katmanlarımız için güçlü | Çalışan bir sunucu daha; MVP'de gerek yok (tesis pinleri API'den GeoJSON) | Faz 2 |
| Mapbox ücretsiz katman | Hızlı başlangıç | Yurt dışı hizmet, ürün şartları (saklama, AI) okunmadı ([10-api-feasibility.md](10-api-feasibility.md) B2.9) | Seçilmedi |

- **Uygulama notu (25.12.2026, W-7):** İlk sürüm MapLibre'siz çıktı: yeni paket ve harita dosyası indirme onayı gerektirmez. Altlık `tools/basemap` ile, rota servisinin kullandığı aynı OSM dosyasından üretilen tek statik dosyadır (`apps/web/public/harita/marmara-1.json`; kıyı, göl, il sınırı, ana yol, yerleşim). SVG olarak çizilir; dış istek ve CSP istisnası yok. Sokak düzeyi ayrıntı yukarıdaki PMTiles seçeneğiyle gelir (K6, sahip kararı).
- **Mobil:** MapLibre Native'in Expo/React Native sarmalayıcısı (topluluk paketi) gerekir; resmi bir Expo modülü doğrulanamadı. Harita Should olduğu için (RAD-10) mobil harita web'den sonra.
- **Atıf metni:** Her harita köşesinde "© OpenStreetMap" + `openstreetmap.org/copyright` bağlantısı; Protomaps için isteğe bağlı teşekkür. Rota/süre gösterilen her kartta ve "Nasıl sıralıyoruz?" sayfasında "Sürüş süreleri OpenStreetMap verisiyle hesaplanır (© OpenStreetMap katkıcıları, ODbL)".
- **Geocoding:** MVP'de serbest metin geocoding yok. Çıkış noktası haritada pin, cihaz konumu ya da ilçe listesiyle seçilir. İlçe listesi `geo.district` tablosunda (kaynak ve lisansı §20 açık soru). AI'ın çözdüğü ilçe adları `pg_trgm` ile bu tablodan bulunur. OSMF Nominatim sunucusu üretimde kullanılmaz ([10-api-feasibility.md](10-api-feasibility.md) B2.2).

#### 10.5 Lisans yalıtımı (İL-11)

- Valhalla karoları ve PMTiles dosyaları OSM'den türetilir ve yalnız `routing` ile `tiles` bucket'ında yaşar. Katalog şemasına (`catalog.*`) OSM'den hiçbir kayıt girmez.
- `geo.travel_time_cache` OSM'den hesaplanmış sürelerin bir koleksiyonudur. Bunun ODbL anlamında Derivative Database sayılıp sayılmadığı ve kamuya "kullandırma" sayılıp sayılmadığı açık **[HUKUK-UZMAN]**. Azaltma: önbellek dışarı toplu olarak sunulmaz; yalnız arama sonucu içinde tekil süreler gösterilir; saklama süresi 7 gün.

### Açık soru
- `travel_time_cache` tablosu ODbL Derivative Database sayılır mı; PlanSuggestion'daki süre ve isokron poligonu Produced Work mü? Atıf yeterli mi? **[HUKUK-UZMAN]**
- İlçe sınırı ve merkez noktası verisinin kaynağı (OSM idari sınırları mı, resmi kaynak mı) ve lisansı. OSM'den alınırsa farklı feature tipi olduğu için Collective Database örüntüsüne girer mi? **[HUKUK-UZMAN]**
- Cuma akşamı İstanbul çıkışında trafiksiz süre ile gerçek süre arasındaki sapma ölçülmeli; büyükse "yoğun saat" katsayısı eklenmeli mi? ([10-api-feasibility.md](10-api-feasibility.md) B3.1 Açık soru)
- Grup radarında soğuk 24×100 yerelde ~1,15 sn: §13'teki 900 ms bütçe tek kişilik aramaya göre. Grup için ayrı bütçe mi, yoksa üye hücrelerinin önceden hesaplanması mı (GRP-05)?
- Üretim `routing` örneğinin çekirdek ve bellek boyutu: yerelde 4 iş parçacığı ve 4 GiB'ta 1×1000 tek istek sınıra dayandı; parça sınırı bunu önler, ama eşzamanlı arama sayısına göre ölçülmeli (§17 yük testi).

---

## 11. Hava katmanı

### Doğrulanmış
- Open-Meteo forecast API: `forecast_days` varsayılan 7, en fazla 16; saatlik değişkenler arasında `temperature_2m`, `precipitation`, `cloud_cover`, `wind_speed_10m`, `wind_gusts_10m`; model seçenekleri (best_match, ECMWF IFS/AIFS, GFS, ICON, ARPEGE/AROME, UKMO, GEM, JMA vb.). Ticari kullanımda `apikey` gerekiyor ve sunucu adı `customer-` önekini istiyor (`customer-api.open-meteo.com`). Fiyat rakamı resmi sayfada okunamadı ([docs](https://open-meteo.com/en/docs), [pricing](https://open-meteo.com/en/pricing), erişim: 11.12.2026).
- Ücretsiz Open-Meteo API ticari kullanıma kapalı; veri CC BY 4.0, verinin gösterildiği yerde "Weather data by Open-Meteo.com" bağlantısı; UK Met Office verisi CC BY-SA etiketli ([10-api-feasibility.md](10-api-feasibility.md) B1.1).
- OpenWeather One Call 3.0: 48 saat saatlik, 8 gün günlük tahmin; günde 1.000 çağrı ücretsiz; sayfa yeni entegrasyonlara 4.0'ı öneriyor; self-servis planlar ODbL ve "Weather data © OpenWeather" atfı ([One Call 3.0](https://openweathermap.org/api/one-call-3), [One Call 4.0](https://openweathermap.org/api/one-call-4), erişim: 11.12.2026; [10-api-feasibility.md](10-api-feasibility.md) B1.3).
- PRD: hava 0–7 gün tam ağırlık, 8–16 gün yarı ağırlık ve "düşük güven", ufuk dışında nötr; tazelik 3 saat; servis çökerse arama yine 200 ve `weatherStatus = unavailable` (§4.3, §4.6, RAD-06 AC3).

### Varsayım
- 0,1° hücre İğneada enleminde yaklaşık 11 km × 8 km'lik bir alan. Pilot bölgelerdeki yayınlanmış tesisler 10–30 hücreye düşer (ölçülmedi). Bu durumda 3 saatlik ön ısıtma ayda yaklaşık 30 hücre × 8 × 30 ≈ 7.200 çağrı eder; Open-Meteo Standard planının 1M çağrı/ay sınırının çok altında. Çok konumlu tek istek desteği doğrulanmadı; varsa çağrı sayısı daha da düşer.
- ~~`precipitation_probability` ve `weather_code` değişkenlerinin adları ve kapsamı uygulama öncesi dokümandan teyit edilecek.~~ Teyit edildi (13.12.2026); §11.4.

### Öneri

#### 11.1 Entegrasyon

| Konu | Karar |
| --- | --- |
| Birincil | Open-Meteo ticari plan (Standard ile başla), `customer-api` host'u, API anahtarı sır yöneticisinde (yalnız `worker` ve `api`) |
| Model | Sabit model listesi (ör. ECMWF IFS + ICON); UKMO (CC BY-SA) seçilmez ([10-api-feasibility.md](10-api-feasibility.md) B1.1 Öneri). Model listesi `weatherScoringVersion` içinde kayıtlı. |
| İstenen veri | Saatlik: sıcaklık, yağış miktarı ve olasılığı, rüzgâr ve hamle, hava kodu; günlük: min/max, toplam yağış. 16 gün. |
| Anahtar | `wx:v1:{lat0.1}:{lon0.1}:{modelSet}`; hücre merkezi koordinatı gönderilir (kullanıcı konumu değil, tesis hücresi) |
| Saklama | Redis (TTL 3 saat, tazelik) + `weather.forecast_cache` (son başarılı tahmin, 48 saat; bozulma için) |
| Ön ısıtma | `weather-prewarm` işi 3 saatte bir, yayınlanmış tesis içeren tüm hücreler + açık grup planlarının karar tesisleri |
| Arama sırasında | Yalnız önbellek okuma; ıskada hücre başına eşzamanlı, 1,5 sn zaman aşımlı tek çağrı (tekilleştirilmiş: aynı hücre için aynı anda tek istek) |
| Skor | `weather.score(forecast, activityProfile)` saf fonksiyon; aktivite profili (kamp, su sporu, yürüyüş, kapalı mekân) rüzgâr/yağış ağırlığını belirler; fırtına kodu ≥ 40 puan ceza (RAD-06 AC2) |
| Atıf | Hava gösterilen her kartta "Weather data by Open-Meteo.com" bağlantısı; yedek kullanıldıysa "Weather data © OpenWeather" |
| Resmî uyarı notu | "Resmî meteorolojik uyarı değildir; MGM uyarılarını kontrol edin." (PRD §4.6) |

#### 11.2 Bozulma davranışı

| Durum | Davranış | `weatherStatus` |
| --- | --- | --- |
| Önbellek taze (≤ 3 saat) | Normal | `available` |
| Birincil çöktü, son başarılı tahmin ≤ 12 saat | Eski tahmin kullanılır, kartta "N saat önceki tahmin" | `stale` + tahmin zamanı |
| Birincil çöktü, eski tahmin yok, tarih ≤ 8 gün | Yedek sağlayıcı (OpenWeather) | `available` (kaynak etiketiyle) |
| Adayların bir kısmında hava var, bir kısmında yok | Eksik olanlarda hava bileşeni nötr | `partial` |
| Tarihin bir kısmı 16 günlük ufuk içinde | Ufuk içindeki günler kendi ağırlığıyla, dışındakiler nötr | `partial` |
| Tarihin tamamı ufuk dışı | Hava bileşeni 0,5 (nötr), "Tahmin X gün önce netleşir" | `out_of_range` |
| Birincil ve yedek yok | Hava bileşeni 0,5 (nötr), "Hava verisi şu an alınamıyor" | `unavailable` |

Değerler PRD RAD-06 AC3 ve [43-openapi.yaml](43-openapi.yaml) sözleşmesindeki `weatherStatus` enum'uyla (`available | stale | partial | out_of_range | unavailable`) aynıdır (koordinatör kararı, 11.12.2026).

- **Devre kesici:** Ardışık 5 hata ya da 30 sn'de %50 hata → 60 sn açık; açıkken sağlayıcıya istek gitmez.
- **Sınırsız tampon yok:** Iskada bekleyen istek sayısı hücre başına 1; diğerleri aynı sonucu bekler ya da nötre düşer (ARC-05).

#### 11.3 Yedek sağlayıcı

- OpenWeather (ücretli self-servis plan) yalnız birincil çöktüğünde, yalnız 0–8 gün için. ODbL share-alike riski nedeniyle yedek verisi kalıcı tabloya (`forecast_cache`) yazılmaz; yalnız Redis'te 3 saat ([10-api-feasibility.md](10-api-feasibility.md) B1.3, B7).
- Yedek, kapalı betada isteğe bağlıdır; PRD'deki kontrollü bozulma (nötr hava) tek başına kabul edilebilir.

### Açık soru
- `partial` değeri hem "adayların bir kısmında hava yok" hem "tarihin bir kısmı ufuk dışında" durumlarını kapsıyor; ayrıştırılması gerekir mi? İstemci ayrımı aday bazındaki alanlardan çıkarabilir.
- Open-Meteo'nun güncel fiyatı ve para birimi (doğrulanamadı); finansal model [51-financials.md](51-financials.md)'de varsayımla.
- MGM ile uyarı verisi lisansı (faz 2) ([10-api-feasibility.md](10-api-feasibility.md) B1.2).

#### 11.4 Uygulama notu (13.12.2026, WX-01)

Kod: `apps/api/src/modules/weather/` (api: `WeatherPublicModule`, worker: `WeatherWorkerModule`), `packages/db/migrations/0010_weather_forecast.sql`. Uç: `GET /v1/places/{placeId}/weather` ([43-api.md](43-api.md) §5 uygulama notu).

##### Doğrulanmış
- Saatlik değişken adları: `temperature_2m`, `precipitation`, `precipitation_probability`, `weather_code`, `wind_speed_10m`, `wind_gusts_10m` (rüzgâr varsayılan km/sa). `forecast_days` 0–16, `timezone` tz adı ya da `auto`, `timeformat=unixtime`. Dönen enlem/boylam istenen nokta değil ızgara hücresinin merkezi, birkaç km sapabilir. Hata: HTTP 400 ve `{"error": true, "reason": …}` ([docs](https://open-meteo.com/en/docs), erişim: 13.12.2026).
- WMO kodu 95 fırtına; 96 ve 99 (dolu) yalnız ICON ve UKMO modellerinde görülür ([docs](https://open-meteo.com/en/docs), erişim: 13.12.2026).
- "Best match" yalnız "United Kingdom & Ireland" için UKMO kullanır; genel omurga ICON, GFS ve ECMWF IFS. Best match'te yağış olasılığı her zaman ensemble modellerden türetilir ([docs](https://open-meteo.com/en/docs), [ECMWF](https://open-meteo.com/en/docs/ecmwf-api), [DWD](https://open-meteo.com/en/docs/dwd-api), [GFS](https://open-meteo.com/en/docs/gfs-api), erişim: 13.12.2026).
- Ücretsiz katman: dakikada 600, saatte 5.000, günde 10.000, ayda 300.000 çağrı, yalnız ticari olmayan kullanım. Standard plan ayda 1M, Professional 5M çağrı ([pricing](https://open-meteo.com/en/pricing), erişim: 13.12.2026).
- Uygulandı ve testle doğrulandı (`apps/api/test/weather.int.test.ts`, `weather-breaker.int.test.ts`, `test/unit/weather.unit.test.ts`; sağlayıcı yerine 127.0.0.1'de taklit sunucu):
  - Okuma sırası: Valkey (`wx:v1:{latE1}:{lonE1}:bm`, TTL = 3 saatin kalanı) → `weather.forecast_cache` taze satırı → sağlayıcı (1,5 sn, hücre başına tek uçuş, devre kapalıysa) → ≤ 12 saatlik eski satır (`stale`) → yok (`unavailable`, nötr). Valkey ve tablo yazım hatası isteği düşürmez.
  - Devre kesici süreç başına (api ve worker ayrı): ardışık 5 hata ya da 30 sn'de en az 10 örnekte %50 hata → 60 sn açık → yarı açıkta tek deneme.
  - Sağlayıcı yanıtı tümüyle doğrulanır: dizi uzunlukları eşit, saatler artan ve saat başı, değerler fiziksel aralıkta, ızgara merkezi hücreden en çok 0,5° uzakta, gövde ≤ 512 KB, `content-type` JSON, yönlendirme yok. Tek geçersiz değer bütün tahmini reddeder; reddedilen yanıt hiçbir önbelleğe yazılmaz.
  - Ön ısıtma (`weather-prewarm`, `20 */3 * * *` Europe/Istanbul): yayındaki tesislerin farklı hücreleri, en çok 500 hücre, aynı anda 2 çağrı, çağrı başına 5 sn, iş başına 100 sn bütçe (kuyruk süre sınırı 120 sn). Son 2,5 saatte alınan hücre atlanır; yeniden deneme ve çift tetik çift çağrı üretmez. Hiç hücre alınamazsa iş bir kez yeniden denenir.

##### Varsayım
- Model: `models` parametresi gönderilmez (best match, kayıtta `best_match`). Pilot hücreler Türkiye'de olduğu için UKMO (CC BY-SA) kullanılmaz; §11.1'deki sabit liste kararının yerine bu geçti. Best match bileşimi değişirse lisans durumu yeniden kontrol edilir.
- 16 gün ve 6 değişkenli bir isteğin Open-Meteo kotasında kaç çağrı sayıldığı doğrulanamadı; §11 Varsayım'daki aylık çağrı tahmini istek sayısıdır.
- `forecastIssuedAt` alım zamanıdır; sağlayıcı yanıtında model çalıştırma zamanı yok.
- Günlük özet sağlayıcıdan istenmez, saatlik veriden Türkiye saatine göre hesaplanır; `daily` sütunu şimdilik boş.
- Uyarı eşikleri (PRD'de sayı yok): `heavy_rain` saatlik ≥ 7,6 mm, günlük toplam ≥ 25 mm ya da WMO 65/67/82; `strong_wind` rüzgâr ≥ 40 ya da hamle ≥ 60 km/sa; `thunderstorm` WMO 95–99.
- Skor `wx-1` (saf fonksiyon, `score.ts`): gün içi 08–20 saatleri; profil başına rahat sıcaklık ve rüzgâr aralığı ile yağış/sıcaklık/rüzgâr ağırlıkları (kamp .45/.30/.25, su sporu .30/.35/.35, yürüyüş .50/.30/.20; kapalı mekân 0,8 + 0,2 × yağış rahatlığı). Fırtına saati 0 puan ve pencerede fırtına varsa radar toplamına 40 puan ceza (RAD-06 AC2). 12 saatten az verisi olan gün kapsanmamış sayılır ve 0,5 (nötr) alır.
- Saklama `retention.weather` (saatlik) ayrı iş yerine ön ısıtmanın sonunda çalışır (3 saatte bir): 48 saatten eski satır silinir.

##### Öneri
- Staging ve üretim yalnız `customer-api.open-meteo.com` ve anahtarla açılır (yapılandırma başlangıçta reddeder); CI yalnız yerel adres kabul eder, dışarı istek atmaz. Ücretsiz host yalnız yerel geliştirmede ve anahtarsız.
- Valkey'e modüller ham istemciyle değil `platform/kv-cache.ts` (`KvCache`: önekli anahtar, süreli `get`/`set`) ile erişir; hız sınırı, oturum ve kuyruk önekleri yazılamaz.
- Açık grup planlarının karar tesisleri ön ısıtmaya trips modülüyle eklenecek.
- OpenWeather yedeği (§11.3) uygulanmadı; kapalı betada nötr bozulma yeterli.

##### Açık soru
- Atıf: `PlaceWeather` şemasında atıf alanı yok. İstemci hava gösterdiği her yerde "Weather data by Open-Meteo.com" bağlantısını sabit olarak gösterecek; sözleşmeye alan eklenmeli mi?
- Best match yerine model sabitlemek gerekirse kullanılacak `models` kimlikleri (örneklerde `ecmwf_ifs`, `dwd_icon_seamless`, `ncep_gfs_seamless` geçiyor; tam liste tablo olarak bulunamadı) doğrulanmalı.

---

## 12. Veri akışları ve işler

### Doğrulanmış
- BullMQ 6.0 (30.07.2026) eski "repeatable jobs" yapısını kaldırdı ve açık kaynak sürüme PostgreSQL backend'i ekledi; varsayılan ve en çok sınanan backend Redis ([changelog](https://docs.bullmq.io/changelog), [PostgreSQL](https://docs.bullmq.io/guide/postgresql), erişim: 11.12.2026).
- BUS-05: iş oluşturma, yürütme ve teslim ayrı yetki noktalarıdır; bekleyen işte yetki kaybı ele alınmalı, çift yan etki olmamalı. ARC-05: sonsuz retry ve sınırsız tampon olmamalı (`redteam controls BUS-05 ARC-05 --full`, erişim: 11.12.2026).
- Zamana bağlı kurallar PRD'de: belge 150./180. gün, fiyat 45./90. gün (Ek A.6), resmî uyarı 24 saat (12. saat uyarı, 20. saat alarm; ADM-06 AC3), oylama son tarihi (GRP-06 AC4), plan yaşam döngüsü (§6.3), saklama süreleri (NFR-10), hesap silme 14 gün (ACC-05).

### Varsayım
- İş hacmi kapalı betada düşük (dakikada onlarca iş). Kuyruk sayısı fazla görünse de her biri küçük; ayrım, yeniden deneme ve izleme politikasını kuyruk bazında yönetmek için.

### Öneri

#### 12.1 Outbox rölesi

- Tablo: `platform.outbox` (kimlik UUIDv7, tür, şema sürümü, aggregate, gövde (yalnız kimlikler), `traceparent`, `created_at`, `published_at`).
- Röle: `worker` içinde tek etkin döngü (lider seçimi: PostgreSQL advisory lock). Her 500 ms: `SELECT … WHERE published_at IS NULL ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED` → olay türüne göre ilgili kuyruğa `add(jobId = olay kimliği)` → `published_at = now()`.
- Teslim garantisi: en az bir kez. BullMQ'da aynı `jobId` ikinci kez eklenmez; tüketici ayrıca idempotent.
- Redis çökerse: olaylar Postgres'te birikir, kayıp yok; röle üstel geri çekilmeyle dener; "yayımlanmamış olay yaşı" metriği alarm üretir (§16).
- Temizlik: yayımlanmış olaylar 7 gün sonra silinir.

#### 12.2 Kuyruk listesi

Sütunlar: **Tetik** (olay ya da zamanlama, Europe/Istanbul), **İdempotens anahtarı**, **Deneme** (deneme sayısı / geri çekilme), **Yetki yeniden kontrolü** (BUS-05).

| Kuyruk | Üretici / tetik | İş içeriği | İdempotens anahtarı | Deneme | Yetki ve durum yeniden kontrolü | Not |
| --- | --- | --- | --- | --- | --- | --- |
| `email-send` | `notifications` (OTP, karar, oylama, haftalık özet) | `emailOutboxId` | `emailOutboxId` (sağlayıcıya idempotency anahtarı olarak) | 5 / üstel (30 sn → 30 dk) | Alıcı hâlâ plan üyesi mi; kullanıcı silinmiş mi; OTP süresi geçmiş mi (geçtiyse gönderme) | OTP işi yüksek öncelikli |
| `notify-fanout` | `trips.*`, `ledger.*`, `catalog.place.suspended` olayları | Olay kimliği | Olay kimliği + alıcı | 5 / üstel | Alıcı listesi işin çalıştığı anda `trips.members.audience` ile yeniden hesaplanır; çıkarılan üye atlanır | Uygulama içi bildirim + e-posta + push işlerini üretir. **Uygulandı (NOT-01, 16.12.2026): uygulama içi bildirim.** Alıcılar `trips.notice_*` ve `ledger.notice_*` fonksiyonlarıyla; bildirim `olay:üye:tür` anahtarıyla tekil. Anlık e-posta (NOT-02, 16.12.2026) aynı işte; push (NOT-03) sonraki dilimde |
| `push-send` | `notify-fanout` | `notificationId`, cihaz kimliği | `notificationId:deviceId` | 3 / üstel | Cihaz token'ı hâlâ geçerli ve kullanıcıya bağlı mı | Push Should. **Uygulandı (NOT-03, 16.12.2026):** `notify-fanout` bildirimle aynı transaction'da bildirim × cihaz başına `push.queued` olayı yazar; iş kimliği olay kimliğidir. Gönderimden önce cihazın alıcıya bağlı, iptal edilmemiş ve bildirimin okunmamış olduğu denetlenir. Sağlayıcı "cihaz kayıtlı değil" derse cihaz iptal edilir. Sağlayıcı seçilene kadar push kapalı (`PUSH_TRANSPORT=none`); yerel ve CI'da dosya taşıyıcısı |
| `sms-send` | `notifications` (panel giriş kodu; ADM-15, 0066) | `smsOutboxId` | `sms-<smsOutboxId>` (taşıyıcıya ileti kimliği) | 3 / üstel (10 sn tabanlı); süre sınırı 30 sn | Satır son durumda mı; son geçerlilik geçti mi (geçtiyse gönderme, `expired`); taşıyıcı var mı (yoksa `failed` / `provider_missing`, kalıcı hata) | **Uygulandı (21.12.2026):** api-admin `identity.admin_enqueue_sms` ile satırı ve `sms.queued` olayını aynı transaction'da yazar; numara ve kod Redis'e yazılmaz, iş anında okunur. staging/prod'da `SMS_TRANSPORT=configured` (sağlayıcı panelden; ADM-16), yerel ve CI'da `none` ya da dosya taşıyıcısı. Kalıcı sağlayıcı hatası (kimlik, başlık, numara, paket) yeniden denenmez. Öncelik 1 |
| `og-image-render` | `trips.trip.created`, `trips.decision.locked`, plan adı değişimi | `tripId`, `kind`, `version` | `tripId:kind:version` | 3 / üstel | Plan silinmiş/iptal mi; görsel yalnız izinli alanlardan (plan adı, bölge, tarih) | Ağsız, kaynak sınırlı ayrı süreçte çizim (FIL-02 ilkesi) |
| `media-process` | `media.uploaded` | `mediaId` | `mediaId` + `scan_state` geçişi (yalnız `pending` iken) | 3 / üstel; sonra `rejected` | Medya hâlâ var mı; yükleyen hâlâ yetkili mi | İmza/MIME/uzantı → yeniden kodlama → EXIF silme → `media`/`evidence` |
| `freshness-sweep` | Günlük 03:00 | Tarih | `freshness:{tarih}` | 3 | — | Ek A.6: 150. gün belge görevi, 90. gün açıklık, 180. gün evcil/iletişim, 365. gün fotoğraf görevleri. **Kurulmadı (ADM-04, 24.12.2026):** pano satırları her okumada veriden hesaplanır (`catalog.v_freshness`), açılıp kapatılacak görev yok; belgenin 150. ve 180. gün adımları `license-expiry` işinde |
| `license-expiry` | Saatlik ([41-data-model.md](41-data-model.md) VM-08, katman 3) | Saat | `license-expiry:{saat}` | 3 | Belge hâlâ `verified`; `nextDueAt` (150. gün) geçtiyse görev, `expiresAt` geçtiyse | 180. gün: konaklama `suspended` (İL-01); `catalog.place.suspended` olayı |
| `report-alert` | `report.created` (yalnız belge sorunu), `report.official_received` | `reportId` | Uyarı türü başına bir satır (`catalog.report_alert`) | 5 / 30 sn | Bildirim hâlâ açık mı; alıcı hâlâ moderatör ya da admin mi (gönderimden hemen önce) | ADM-06. **Uygulandı (24.12.2026, 0078):** ilk haber; iletide tesis adı ve bildirim metni yok |
| `report-sla-watch` | 15 dakikada bir | — | Uyarı türü başına bir satır (`catalog.report_alert`) | 1 (kaçan çalışma bir sonraki turda) | Aynı denetimler | Resmî yazıda 12. saat uyarı, 20. saat alarm, süre dolunca bir ileti daha (LOG-01). **Uygulandı (24.12.2026, 0078):** birden çok eşik geçilmişse yalnız en ilerisi gider; alıcı yoksa uyarı işaretlenmez |
| `waitlist-invite` | `waitlist.invited` olayı (panel) | `waitlistEntryId` | Kaydın daveti bir kez üstlenilir (`claim_waitlist_invite`); ikinci çalışma satır bulmaz | 5 / 30 sn | Kişi hâlâ davetli mi; ileti gönderilmeden önce davet hâlâ geçerli mi (`waitlist_invite_is_live`) | ADM-09, ACC-03. **Uygulandı (25.12.2026, 0079):** tek kullanımlık kod üretir, e-postayı şifreli yükle sıraya koyar; kod günlükte ve panelde görünmez (KEY-01, LOG-02) |
| `account-deletion-notice` | `account.deletion_scheduled` olayı (panel, destek) | `deletionRequestId` | Tekilleştirme anahtarı `account-deletion-<istek>`: aynı istek için ikinci e-posta yazılmaz | 5 / 30 sn | Alıcı işin başında okunur; istek geri alındıysa ya da hesap silindiyse ileti yazılmaz | ADM-08, ACC-05. **Uygulandı (25.12.2026, 0080):** destekten silinmesi planlanan hesabın sahibine tarihi ve vazgeçme yolunu yazar; adres olayda ve günlükte yok (LOG-02) |
| `weather-prewarm` | 3 saatte bir | Hücre listesi (parti) | `wx:{hücre}:{dilim}` | 2 / sabit 1 dk | — | §11 |
| `travel-matrix-prewarm` | Gece 02:00; `catalog.place.published`; `geo.routing_data.updated` | Hücre × tesis partileri | `tt:{hücre}:{tesisPartisi}:{routingDataVersion}` | 3 / üstel | Tesis hâlâ yayında mı | §10.2 |
| `poll-close` | Dakikalık süpürme (GRP-06'da uygulandı; plandaki gecikmeli iş yerine) | — | `trips.close_due_polls` yalnız `open` ve son tarihi geçmiş oylamayı seçer; kapanan yeniden seçilmez | 1 (kaçan çalışma bir sonraki dakikada) | Kilitli oylama atlanır (`SKIP LOCKED`); `closesAt` değişikliği için iş yeniden planlanmaz | `poll.closed` olayı (`closedBy: system`) aynı transaction'da; organizatör bildirimi NOT-01 tüketicisiyle |
| `poll-reminder` | `closesAt − 24 saat` | `pollId` | `pollId:reminder` | 3 | Oy vermemiş üyeler o anda hesaplanır | **Uygulandı (NOT-J, 16.12.2026) süpürmeyle:** 5 dakikada bir `trips.due_poll_reminders`; oylama başına bir kez kayıt (`trips.scheduled_notice`) ve `poll.closing_soon` olayı aynı transaction'da; yalnız en az 36 saat açık kalan oylamalar |
| `trip-lifecycle` | Saatlik | — | `trip-lifecycle:{saat}` | 3 | Her plan için geçiş koşulu yeniden okunur; `version` ile iyimser kilit | `decided → completed` (bitiş + 24 saat), `completed → archived` (+90 gün), "tarih geçti, karar yok" hatırlatması (+7 gün). **Uygulandı (NOT-J, 16.12.2026):** :25'te; geçişler `FOR UPDATE SKIP LOCKED` ve `system` kaydıyla; `trip.completed` ve `trip.dates_passed` olayları |
| `trip-weather-alert` | Günlük 08:00 (NOT-J, 16.12.2026) | — | Karar + uyarı kümesi imzası (`trips.scheduled_notice`) | 3 | Plan hâlâ kilitli ve karar güncel mi | PRD §11 hava uyarısı: başlangıcına 0–3 gün kalan planlar, önbellekteki taze tahminden; dış çağrı yok; `trip.weather_alert` olayı |
| `trip-booking-reminder` | Günlük 09:05 (GRP-16, 25.12.2026) | — | Karar + tür + gün (`trips.scheduled_notice`) | 3 | Plan hâlâ kilitli, karar güncel ve rezervasyon durumu uygun mu | Son güne 0–2 gün kalan kapora ve ücretsiz iptal günleri (`trips.due_booking_reminders`); `trip.booking_deadline` olayı aynı transaction'da; alıcı bildirim işinde o anda hesaplanır |
| `nature-earthquakes` | 30 dakikada bir (:07, :37; WX-02, 25.12.2026) | — | Depremin kaynak kimliği (`catalog.nature_alert`) | 2 | Sağlayıcı açık mı (`EARTHQUAKE_PROVIDER`) | EMSC'den son üç günün M4,5+ depremleri; yalnız Türkiye çevresi; yanıt gövdesi ve süre sınırlı (EXT-01). Kapalıyken çağrı yok |
| `trip-nature-alert` | 08–21 arası saatlik (:12; WX-02, 25.12.2026) | — | Karar + uyarı (`trips.scheduled_notice`) | 3 | Plan hâlâ kilitli, karar güncel ve uyarı yayında mı | Girişine 0–7 gün kalan planlar (`trips.due_nature_alerts`); `trip.nature_alert` olayı aynı transaction'da; alıcı bildirim işinde o anda hesaplanır |
| `place-unpublished-fanout` | `catalog.place.suspended` | `placeId` | `placeId:suspendedAt` | 5 | Karar kilitli planlar o anda sorgulanır | GRP-08 AC3; dış bağlantıları pasifleştirme |
| `retention-purge` | Günlük 04:00 | Varlık türü | `retention:{tür}:{tarih}` | 3 | — | NFR-10: Radar araması 30 gün; dış tıklama 13 ay; plan tamamlanma + 24 ay (30 gün önce bildirim); idempotency kayıtları 24 saat; OTP ve süresi geçmiş oturumlar; outbox 7 gün; `exports` bucket 24 saat (yaşam döngüsü kuralıyla da) |
| `account-deletion` | `identity.user.deletion_requested` + 14 gün gecikme | `userId` | `userId:deletion` | 5 | Kullanıcı 14 gün içinde giriş yapıp iptal etti mi | ACC-05: profil, e-posta, IBAN, kayıtlı çıkışlar, push token'ları silinir; plan kayıtları anonimleştirilir; organizatörlük devri; tüm oturum ve refresh aileleri iptal. **Uygulandı (ACC-05, 16.12.2026) iki iş olarak:** `account-purge` saatlik süpürme (:40), gecikmeli iş yerine; her hesap tek transaction'da (`identity.purge_account`), başarısız hesap bir sonraki saatte yeniden denenir. Oturumlar talep anında iptal edilir. `trip-purge` günlük 03:50: organizatörsüz kalan ve 30 günü dolan planları siler (`trips.purge_due_trips`) |
| `iys-sync` | 15 dakikada bir (ACC-06, 16.12.2026) | — | Rıza satırı kimliği (`consent_record.id`) | 1; satır `failed` kalır, sonraki çalışma yeniden dener | Satır hâlâ `pending`/`failed` mı; konunun hesabı duruyor mu | ACC-06 AC3: pazarlama onayı ve reddi İYS'ye (Yönetmelik üç iş günü). İYS bağlantısı seçilene kadar taşıyıcı kapalı (`IYS_TRANSPORT=none`); yerel ve CI'da dosya taşıyıcısı |
| `data-export` | `POST /v1/me/export` | `exportId` | `exportId` | 3 | İsteği yapan hâlâ hesabın sahibi mi; hesap silinmiş mi | ACC-07: JSON → `exports` bucket; tek kullanımlık, 24 saat imzalı bağlantı (DAT-02, FIL-04). **Uygulandı (ACC-07, 16.12.2026) işsiz:** nesne deposu yok; kayıt 24 saat geçerli, bağlantı 15 dakika ve tek kullanımlık; belge indirme anında veritabanı fonksiyonuyla üretilir (`identity.consume_data_export`) |
| `csv-export` | `ledger` (LED-05, Could) | `exportId` | `exportId` | 3 | İsteyen hâlâ organizatör mü | IBAN içermez; 15 dk imzalı bağlantı. **Uygulandı (16.12.2026) kuyruksuz:** dosya indirme anında `api` sürecinde üretilir (küçük veri, nesne deposu yok); yetki yeniden kontrolü indirmede veritabanı fonksiyonuyla |
| `ai-cost-reconcile` | Günlük 05:00 | Gün | `ai-reconcile:{gün}` | 3 | — | `unknown` durumundaki defter kayıtlarını kapatır; sağlayıcı kullanım raporu varsa karşılaştırır; fark > %5 alarm (AI-03) |
| `weekly-freshness-digest` | Pazartesi 08:00 | — | `freshness-digest:{hafta}:{yönetici}` (e-posta satırında tekil) | 3 | Alıcılar o anda etkin `ops_editor`, `ops_verifier` ve `admin`; gönderimden hemen önce yeniden sorulur | ADM-04 AC2. **Uygulandı (24.12.2026, 0074):** bölge ve bilgi türüne göre sayı, tesis adı yok; geciken ve yaklaşan kontrol yoksa ileti yazılmaz; 48 saat sonra bayat |
| `candidate-import` | 15 dakikada bir | — | Kural satırı kilidi ve `(source, external_id)` tekliği | 2 | — | ADM-17. **Uygulandı (24.12.2026, 0076):** zamanı gelen kuralları sırayla çalıştırır (bir turda en çok 20), yalnız aday ekler. Ağa çıkmaz; kaynak veriyi operatör yükler |
| `provider-request` | `provider.requested` olayı (panel) | `providerRequestId` | İstek satırının kimliği; satır yalnız `queued` iken işlenir | 1 | Sağlayıcı açık mı, anahtar var mı, bekleme ve günlük sınır; 10 dakikadan eski istek çalıştırılmaz | ADM-18. **Uygulandı (24.12.2026, 0077):** bağlantı denemesi, ürün arama, fiyat. Hata kodu istek satırına yazılır; kişi ekranda görür ve yeniden dener |
| `provider-sync` | 15 dakikada bir | — | Satış bildirimi `(provider, event_ref)` tekliği | 1 (kaçan çalışma bir sonraki turda) | Aynı denetimler; bir turda en çok 90 saniye ve 50 ürün | ADM-18. **Uygulandı (24.12.2026, 0077):** süresi dolan fiyat ve sonucu siler; satış bildirimi saatte bir, ürün satışta mı günde bir, yer listesi haftada bir |
| `backup-verify` | Haftalık | — | `backup-verify:{hafta}` | 1 | — | Son yedeğin ayrı bir ortama geri yüklenip duman testinden geçmesi (§14.9) |

**Kuyruğa girmeyen hesap:** `CostEstimate`'in iki görünümü var (PRD §4.3/§6, 11.12.2026 güncel): **live** görünüm istek anında RSVP, ünite ataması ve güncel fiyat gözlemlerinden hesaplanır ve saklanmaz; **decision** görünümü karar kilitlenirken aynı transaction'da yazılan değişmez anlık görüntüdür. Bu yüzden fiyat değişiminde toplu yeniden hesap işi yoktur; "Bilgiler değişti" rozeti (GRP-07 AC4) okuma anında live ile seçenek anlık görüntüsü karşılaştırılarak üretilir. Uygulandı (GRP-07 ikinci parça, 14.12.2026): kart, hesaplandığı bağlamın (öndeki tarih, "Geliyorum" sayısı, katılımcı kısıtları) iziyle saklanır; `listPolls` okurken izi tutmayan açık oylama kartı yeniden hesaplanır, değerler değiştiyse rozet yanar, oylar korunur.

**Kuyruk dışı (iş hattı):** `routing-data-refresh` (haftalık OSM extract → Valhalla + PMTiles derlemesi) BullMQ'da değil, ayrı bir derleme hattında (CI ya da geçici VM) çalışır; çıktısı imzalı artefakttır (§10.3, OPS-04).

#### 12.3 İdempotent işçi deseni (BUS-05)

1. **İş gövdesi yalnız kimlik taşır.** Kişisel veri, token, e-posta adresi ya da IBAN kuyruğa girmez (Redis'te kalıcı kopya oluşmasın; LOG-02).
2. **Aktör bağlamı:** İş, onu tetikleyen aktörün takma kimliğini (`actorRef`) ve amaç kodunu taşır. Yetki gerektiren işte işçi, aktörün **güncel** yetkisini yeniden kontrol eder; yetki kaybolduysa iş "iptal" sonucuyla biter (hata değil, yeniden denenmez).
3. **Durum yeniden okunur:** İş, ilgili kaydı güncel haliyle okur; geçiş koşulu artık sağlanmıyorsa hiçbir şey yapmaz.
4. **Tekil etki:** Yan etki, iş anahtarıyla eşsiz kısıtlı bir tabloya (`platform.processed_event` ya da hedef tablodaki benzersiz kısıt) aynı transaction'da yazılır. Dış yan etkilerde (e-posta) sağlayıcının idempotency anahtarı kullanılır.
5. **Sınırlı yeniden deneme:** Her kuyrukta en fazla deneme sayısı; sonra "ölü iş" (failed) listesi ve alarm. Sonsuz retry yok (ARC-05).
6. **Zaman sınırı:** Her iş türünün en uzun çalışma süresi; aşımda iş "takıldı" (stalled) sayılır ve yeniden kuyruğa alınır — bu yüzden 4. madde zorunlu.
7. **Eşzamanlılık:** Kuyruk başına işçi eşzamanlılığı; `media-process` ve `og-image-render` en fazla 2 (kaynak yoğun).

#### 12.4 Zamanlama

- Zamanlanmış işler BullMQ 6'nın zamanlayıcı API'siyle tanımlanır; zaman dilimi Europe/Istanbul. Kodda değil, `platform` ayarlarında sürümlü tutulur.
- Çakışma: Zamanlanmış işin anahtarı zaman dilimini içerir (`freshness:{tarih}`), birden çok `worker` kopyası aynı işi iki kez çalıştıramaz.

#### 12.5 Uygulama notu (11.12.2026, P-06)

Bugün çalışan: outbox rölesi, `worker` süreci, `email-send` ve `email-sweep` kuyrukları, zamanlanmış iş mutabakatı. İlk tüketici giriş kodu e-postası.

- **Akış:** OTP isteği tek transaction'da üç satır yazar:
  - `identity.otp_challenge`;
  - zarf şifreli kodla `notifications.email_outbox`;
  - `platform.outbox` içinde `email.queued`.

  Röle olayı `email-send` kuyruğuna `jobId = emailOutboxId` ve öncelik 1 ile ekler. İşçi satırı kilitler, durumu yeniden okur (son geçerlilik, bastırma listesi), gönderir ve gizli yükü siler. api süreci e-posta göndermez ve Redis kuyruğuna bağlanmaz.
- **Süreç ayrımı:** `apps/api/src/worker.ts` ayrı giriş noktasıdır (`pnpm dev:worker`, sağlık `:8091/readyz`). Ayrı DB rolü `app_worker` kullanır. `dependency-cruiser` iki yönü engeller:
  - `api-never-loads-worker`: api; BullMQ, röle ve işleyicileri yükleyemez.
  - `worker-never-loads-http`: worker; denetleyicileri, Express'i ve api kapılarını yükleyemez.

  Ayrıca iki süreç de backoffice modülünü yükleyemez. Entegrasyon testi api sürecinde röle, kuyruk ve işleyici sağlayıcısı olmadığını da kontrol eder.
- **Belgeden sapmalar:**
  - `email-send` beklemesi 5 deneme: 30 sn, 1, 2, 4 dk (tabloda 30 dk'ya kadar). Giriş kodu zaten 10 dakikada geçersiz olur.
  - Yeni kuyruk `email-sweep` her dakika çalışır. Süresi geçen satırı kapatır, kodu siler. Redis verisi kaybolduğu için takılan satırı aynı `jobId` ile yeniden kuyruğa alır.
  - Zamanlanmış işler kodda tanımlı (`apps/api/src/platform/queues.ts`, `SCHEDULES`). §12.4'teki "platform ayarlarında" önerisi yerine bu seçildi: değişiklik PR'da incelenir. Başlangıçta Redis'teki zamanlayıcılar bu listeyle eşitlenir; listede olmayan silinir.
  - Outbox'ta `traceparent` yerine şimdilik yalnız `requestId` var; OpenTelemetry kurulunca eklenecek. Yayımlanmış olayların 7 günlük temizliği `retention-purge` işiyle gelecek.
- **İşçi kuralları (§12.3):**
  - Kuyruk kataloğunda her kuyruğun sonlu denemesi, süre sınırı ve eşzamanlılığı var; birim testle zorlanır.
  - Süre sınırı aşılınca iş başarısız sayılır ve işleyiciye iptal sinyali gider. Ancak JavaScript'te çalışan işlem zorla durdurulamaz, bu yüzden işleyiciler idempotent yazılır. 0059'dan beri (D5-03, RES-03) deneme, işleyici bitene dek (en çok 10 sn) sonuçlandırılmaz: yeniden deneme ve kapanış eski denemenin çalışan sorgusuyla örtüşmez; bu sürede de bitmezse `job.overrun` alarm log'u yazılır. İşleyici bitiş anını `ctx.deadline`'dan okur ve uzun sorgularını buna göre sınırlar (`runWithBudget`, `apps/api/src/platform/worker/jobs.ts`).
  - Yeniden denenmeyecek hatalar `PermanentJobError` ile bildirilir.
  - Ölü iş 7 gün tutulur ve `job.dead` log'u yazılır; alarm kuralı §16 ile gelecek.
- **Yerel gözlem (BullMQ 6.7.13):** Kuyruk, Redis bağlantısı hazır olmadan açılırsa ilk sürüm sorgusunun hatası önbelleğe alınır. Kuyruk o andan sonra hiç çalışmaz. Bu yüzden kuyruk, bağlantı hazır olunca açılır; açılış başarısızsa sonraki çağrıda yeniden denenir (`platform/worker/bull.ts`).

#### 12.6 Uygulama notu (11.12.2026, CAT-01 + PLC-02)

- **Yeni zamanlanmış iş:** `license-expiry` saatin 5. dakikasında çalışır (3 deneme, 1 dk bekleme, 2 dk süre sınırı, eşzamanlılık 1). İşleyici `apps/api/src/modules/catalog/license-expiry.handler.ts`; worker'a `CatalogWorkerModule` ile girer. Kural ve yetkiler [41-data-model.md](41-data-model.md) §4.1 ve §16'da.
- **Yeni olaylar:** `license.expired`, `license.expiring`, `place.unpublished`. Yükleri yalnız kimlik, zaman ve neden kodu taşır; kayıt şemasıyla doğrulanır. Bu dilimde tüketicileri yok (yönlendirme listesi boş): admin bildirimi ve plan seçeneği uyarısı ilgili dilimlerle gelecek.
- **Röle tipi:** Olay türü birden fazla olunca rölede yönlendirme listesi `Route<EventType>[]` olarak genişletildi; her yük, kuyruğa girmeden önce kayıt şemasıyla zaten doğrulanıyor.
- **Okuma uçları:** `GET /v1/regions`, `GET /v1/places`, `GET /v1/places/{placeId}` api sürecinde, yalnız yayın görünümleri üzerinden. Önbellek `public, max-age=300, stale-while-revalidate=60` ve güçlü ETag. Sayfalama imleci HMAC-SHA256 ile imzalı ve uç + sorgu parametrelerine bağlı (`apps/api/src/platform/cursor.ts`, anahtar `CURSOR_KEY`, diğer HMAC anahtarlarıyla aynı olamaz).
- **Web sayfaları (12.12.2026):** `/tesisler` (liste, filtre ve imleçle sayfalama) ve `/tesisler/[placeId]` (ayrıntı). Kod `apps/web/app/tesisler` ve `apps/web/lib/places.ts`.
  - Sayfalar sunucuda render edilir; API'ye yalnız Next sunucusu iç adresten bağlanır, tarayıcı API'ye gitmez. Filtre formu düz HTML GET formudur, istemci betiği gerektirmez.
  - Sayfa adresindeki parametreler beyaz listeden geçer (`regionId`, `category`, `tag`, `sort`, `cursor`); bilinmeyen parametre düşer, yinelenen tekil parametre API'ye hiç gitmez. Değerlerin geçerliliğine API karar verir; 422 sayfada "Filtreler ya da sayfa bağlantısı geçersiz" olarak görünür.
  - Tesis kimliği API isteğinden önce UUIDv7 desenine karşı doğrulanır; yol parçasıyla (`..`) başka bir uca istek kurulamaz. Biçimsiz, bilinmeyen ve yayında olmayan kimlik aynı 404 sayfasını alır.
  - Belgesi eksik konaklama kartı web'de de basılmaz (PLC-01 AC1, ikinci kontrol). Fiyat satırında gözlem tarihi ve kaynağı, 45+ gün rozeti, 90+ günde "Fiyatı tesisten sor", türetilmiş kişi başı fiyat "kişi başı (tahmini)" etiketiyle (PLC-02).
  - **Yerel gözlem (Next.js 16.5.1):** `next: { revalidate }` ile yapılan fetch'te yanıt gövdesi önbellek için çatallanır; `res.body.cancel()` hiç tamamlanmaz ve istek askıda kalır. Hata yanıtının gövdesi okunarak bırakılır (`apps/web/app/api-client.ts`).
  - Testler: `apps/web/lib/places.test.ts` (sorgu beyaz listesi, sayfalama bağlantısı, kimlik deseni, para ve tarih biçimi, evcil hayvan özeti). Sayfalar tarayıcıda masaüstü ve mobil genişlikte, sentetik fikstürle elle denendi; uçtan uca tarayıcı testi 25.12.2026'da geldi (`tools/e2e`, CI adımı "Uçtan uca ve erişilebilirlik testleri").
- **Site kabuğu ve arama (25.12.2026, W-1 ve W-2):** sayfalar `apps/web/app/(site)` altında, ortak kabuk ve stil `apps/web/app/site`.
  - Katalog ve sözlükler sunucuda okunur ve süreçte 30 saniye tutulur; süre kesindir (Y-01). Ziyaretçinin adresi API'ye aynen aktarılır (G-101). Arama, oturum ve kayıtlar tarayıcıdan aynı origin'deki `/v1` yollarına gider; hız sınırı ve oturum kişinin kendisine işler.
  - Misafirin aramasında sunucu çıkış noktasını geri vermez (API-02). Gönderilen sorgu yalnız o sekmede (`sessionStorage`) durur; "aramayı düzenle" ve gevşetme önerileri onu kullanır. Konum iki ondalığa yuvarlanıp gönderilir (İL-10). Yazılan cümle adrese yazılmaz.
  - API yanıt vermiyorsa veri isteyen sayfalar 503 ve `Retry-After: 30` döner (D-04). Next 16.5.1 yönlendirilen yanıtta verilen durumu yok saydığı için kesinti sayfasını `proxy.ts` sabit yerel adresten alıp kendisi verir.
  - Girişten sonra dönülecek adres yalnız sitenin kendi yolu olabilir (`lib/next-path.ts`).
- **Bağımlılık:** BullMQ 6.7.13 (MIT). `msgpackr-extract` derleme betiği onaylanmadı; msgpackr saf JavaScript yoluna düşer. Kapalı beta hacminde fark beklenmiyor.

#### 12.7 Uygulama notu (12.12.2026, PLC-03 + OUT-02)

- **`outbound` modülü:** `apps/api/src/modules/outbound`. `GET /r/{token}` kenar rotası api sürecinde; hedef URL'yi istekten almaz, sunucu hedefe istek atmaz (EXT-01, EXT-02). Ayrıntılar [43-api.md](43-api.md) §6 uygulama notunda.
- **Modül yönü:** Tesis ayrıntısı (catalog) iletişim kanallarının `/r` adresine ihtiyaç duyar, ama yön `outbound → catalog`'dur (§4.4). catalog ihtiyacını `PLACE_LINK_PROVIDER` arayüzü olarak tanımlar (`catalog/place-links.ts`); `outbound` bunu global sağlayıcı olarak verir. Bağımlılık denetimi (dependency-cruiser) ihlal görmez.
- **Yeni sır:** `REDIRECT_KEY` (yönlendirme token'ının HMAC anahtarı). En az 32 karakter; `RATE_LIMIT_KEY`, `CSRF_KEY`, `IDENTITY_PEPPER` ve `CURSOR_KEY` ile aynı olamaz; staging/prod'da `local-only-` önekli değer reddedilir.
- **Yeni zamanlanmış iş:** `partition-maintenance` her gün 03:15'te (3 deneme, 1 dk bekleme, 1 dk süre sınırı, eşzamanlılık 1). Denetim kaydı, güvenlik olayı ve dış tıklama tablolarında bu ay ve sonraki 3 ayın bölümünü açar. Önceki dilimde bölümler yalnız migration anında açılıyordu; iş olmasa yaklaşık 3 ay sonra denetim kaydı yazımı dururdu. İşleyici `apps/api/src/platform/worker/partition-maintenance.ts`.
- **Yeni zamanlanmış iş (18.12.2026, migration 0057):** `data-retention` her saatin 35. dakikasında (3 deneme, 1 dk bekleme, 2 dk süre sınırı, eşzamanlılık 1). 41 §15'teki saklama kurallarını 18 adımda uygular (0058'den beri 19: süresi geçen pazarlama çıkma bağlantıları); adım listesi ve her adımın koşulu migrator sahipli fonksiyonlarda, worker yalnız çağırır. Bir adımın hatası öteki adımları durdurmaz; iş sonunda başarısız sayılır ve yeniden denenir. Etkilenen adım `platform.retention_run`'a yazılır (panelde A-14). İşleyici `apps/api/src/platform/worker/data-retention.ts`. Süre bütçesi (0059, D5-03; RES-03, RES-04): iptal sinyali ya da kalan süre 1 sn'nin altına inince yeni grup açılmaz, kalan adımlar atlanır ve iş başarısız sayılır (`retention.budget_exhausted`); her grubun sorgusu kalan süreyle sınırlıdır (`statement_timeout`), süre bitince sorgu veritabanında kesilir. Her grup imha kaydını silmeyle aynı transaction'da yazar: kayıt yazılamazsa silme de geri alınır. Hata kaydı ayrı ve kısa (2 sn) bir transaction'dır; o da yazılamazsa `retention.record_failed` log'u.
- **Yapılmayanlar (bu dilim):** Web tesis sayfasındaki iletişim bölümü hâlâ yer tutucu (kullanıcı kararı: web, admin ve mobil sonraya). Bağlantı yönetimi ADM-05 ile geldi (24.12.2026, migration 0075; uçlar `backoffice/outbound`, hedef denetimi iki süreçte ortak `platform/outbound-target.ts`). Radar araması (RAD-07) gelene kadar WhatsApp mesajı tarih/kişi bilgisi taşımaz. Bot ve önizleme tıklamaları ayrıştırılmaz; ölçüm ham tıklama sayısıdır.

### Açık soru
- BullMQ PostgreSQL backend'i, Redis'i yalnız hız sınırı ve önbelleğe indirerek kuyruk kalıcılığını Postgres yedeğine bağlayabilir. Kapalı betada denenmeli mi, yoksa "en çok sınanan" Redis backend'inde mi kalınmalı? (Bu doküman Redis'te kaldı.)
- `retention-purge` silmeleri yedeklerde 35 gün daha yaşar (NFR-10). Bu, silme taleplerinde kabul edilebilir mi? **[HUKUK-UZMAN]**

---

## 13. Önbellekleme stratejisi ve performans bütçesi

### Doğrulanmış
- NFR-01: Radar p95 ≤ 2,0 sn (sıcak önbellek), ≤ 4,0 sn (soğuk); tesis sayfası sunucu yanıtı p95 ≤ 500 ms; grup planı sayfası p95 ≤ 800 ms; AI ayrıştırma p95 ≤ 3 sn; anlatımda ilk token ≤ 2 sn ([30-prd.md](30-prd.md) §12).
- AZ-03: önbellek anahtarı tenant ve gerekli yetki bağlamını içermeli; yetki değişiminde geçersiz kılma sağlanmalı (`redteam controls AZ-03 --full`, erişim: 11.12.2026).

### Varsayım
- Bütçedeki bileşen süreleri ölçülmemiş başlangıç tahminleridir; yük testi (§17) ile doğrulanır. Özellikle Valhalla 1×N matris süresi ve soğuk hava çağrısı belirsiz. PERF (17.12.2026) yerel ölçümü §13.5'te; gerçek sağlayıcı süreleri staging'de ölçülecek.

### Öneri

#### 13.1 Redis anahtarları

İlke: **Kişisel ya da yetkiye bağlı veri ortak önbelleğe girmez.** Plan, üye, defter ve IBAN yanıtları önbelleğe alınmaz; her istekte yetkiyle hesaplanır.

| Anahtar | İçerik | TTL | Geçersiz kılma | Yetki bağlamı (AZ-03) |
| --- | --- | --- | --- | --- |
| ~~`tt:v1:{h3r8}:{placeId}:{routingVer}`~~ | Kullanılmıyor: sürüş süresi yalnız `geo.travel_time_cache`'te (§10.2 önbellek sapması) | — | — | — |
| `iso:v1:{h3r8}:{minutes}:{routingVer}` | İsokron GeoJSON | 7 gün | `routingVer` | Yok |
| `wx:v1:{lat01}:{lon01}:{modelSet}` | Saatlik tahmin (sıkıştırılmış) | 3 saat | Süre | Yok |
| `cat:ver` | Katalog sürüm sayacı | — | Her `catalog.place.*`, fiyat, sezon olayında artar | — |
| `cat:cand:v1:{regionSet}:{catVer}` | Yayınlanmış aday özeti (kimlik, hücre, etiket, kapasite, fiyat aralığı) | 10 dk | `catVer` | Yok (yalnız yayınlanmış) |
| `radar:res:v1:{queryHash}:{audience}:{rankVer}:{catVer}:{wxBucket}` | Arama sonucu (plan kimlikleri ve skorlar) | 10 dk | Sürümler anahtarda | `audience` ∈ {anonim, kayıtlı}: anonim 5 sonuç sınırı karışmasın. `queryHash` hücre kimliğini içerir, kullanıcı kimliğini içermez. |
| `place:pub:v1:{placeId}:{catVer}` | Tesis sayfası (yayınlanmış alanlar) | 10 dk | `catVer` | Yok |
| `rl:{scope}:{id}:{window}` (panelde `rla:`) | Hız sınırı sayacı | Pencere süresi | Süre | Sayaç anahtarı kapsamı içerir |
| `captcha:seen:{fp}` | Tüketim işareti (`SET NX`, sağlayıcıya sorulmadan önce); `fp` = HMAC(RATE_LIMIT_KEY, token), 22 karakter | 15 dk | — | AUT-05; uygulandı 17.12.2026 (`platform/captcha.ts`); token metni saklanmaz |
| `otp:try:{challengeId}` | Yanlış deneme sayısı | 10 dk | Tüketimde silinir | AUT-02 |
| `idem:lock:{actor}:{key}` | Uçuştaki istek kilidi | 30 sn | Tamamlanınca silinir | Aktöre bağlı; kalıcı yanıt Postgres'te (`platform.idempotency_key`, 24 saat) |
| `sess:{sha256(sid)}` | Oturum özeti (aktör, rol, oturum sürümü) | 60 sn | Çıkış, rol değişimi, üye çıkarma, hesap silmede **anında silinir** | SES-04: kaynak Postgres; önbellek yalnız hızlandırıcı. Admin oturumları önbelleğe alınmaz. |
| `flags:v{n}` | Bayrak ve ayar anlık görüntüsü | 30 sn | `platform.flag.changed` yayın/abone ile anında | Yok |
| `og:{kind}:{id}:{version}` | Üretilmiş OG görselinin nesne deposu anahtarı | 30 gün | Sürüm anahtarda | Görsel kişisel veri içermez |

- Anahtar öneki servis bazlı Redis ACL'iyle eşleşir: `api` yalnız kendi sayaç ve önbellek öneklerini kullanır, kuyruğa hiç erişmez (işler outbox'tan geçer); `api-admin` yalnız `rla:` sayaçlarını; `worker` yalnız `bullmq:` önekini (DAT-04). **Uygulandı (25.12.2026):** `infra/valkey/users.conf`; sunucu kurulumu, `valkey-acl.int` ve uçtan uca koşu aynı dosyayı kullanır. Tarama, yönetim ve yayın komutları hiçbir süreçte yoktur.
- Redis bellek politikası: önbellek anahtarları `volatile-*` tahliyesine uygun TTL'li; BullMQ ve hız sınırı anahtarları ayrı mantıksal veritabanında ya da ayrı örnekte (kuyruk anahtarlarının tahliye edilmemesi için).

#### 13.2 HTTP ve CDN önbelleği

| Yol | `Cache-Control` | CDN | Not |
| --- | --- | --- | --- |
| Statik varlıklar (`/_next/static/*`) | `public, max-age=31536000, immutable` | Evet | İçerik özetli dosya adları |
| `tiles` (PMTiles) | `public, max-age=86400` | Evet | Range istekleri |
| Temiz tesis fotoğrafları | `public, max-age=604800` | Evet | Rastgele nesne anahtarı |
| `/v1/*` (kimlikli) | `private, no-store` | Hayır | Varsayılan |
| `/v1/regions`, `/v1/tags` | `public, max-age=300` | Evet | Kişisel veri yok |
| `/og/*.png` | `public, no-cache` + güçlü `ETag` | Evet (her kullanımda origin'e doğrulatılır, 304) | URL'de token yok (`/og/invites/{inviteId}.{sig}.png`); plan silme ve davet iptalinde eski kart verilmez, CDN temizlemesine gerek yok (Codex denetimi 4, D4-06) |
| `/j/*` sayfası | `private, no-store` | Hayır | Token yolu loglarda maskelenir |
| `/r/{token}` | `no-store` | Hayır | 302 |

#### 13.3 Hız sınırı başlangıç değerleri (RES-01)

PRD'den gelenler kaynakla; diğerleri öneri. **25.12.2026 (ADM-09):** okuma, yazma, arama, AI, oy, masraf, döküm, bildirim ve bekleme listesi sınıfları panelden (A-10) varsayılanın beşte biri ile beş katı arasında değişir ve en geç 30 saniyede etkili olur. Giriş, kod, davet ve yönetim paneli sınıfları panelden değişmez (AUT-02).

| Uç sınıfı | Boyutlar ve sınır | Kaynak |
| --- | --- | --- |
| OTP isteği | E-posta başına 5/saat; IP başına 20/saat; global eşik aşımında CAPTCHA | PRD ACC-01 AC2 |
| OTP doğrulama | Kod başına 5 yanlış; IP başına 30/saat | PRD ACC-01 AC2; öneri |
| Davetle katılma | IP × plan 10/saat; token başına 30/saat; global | PRD GRP-03 AC5; öneri |
| Bildirim (PLC-04) | Kullanıcı × tesis 3/gün | PRD PLC-04 AC2 |
| Aktif plan | Kullanıcı başına 20 | PRD GRP-01 AC3 |
| Radar (kayıtlı) | Kullanıcı 60/saat; IP 120/saat | Öneri |
| Radar (anonim) | IP 20/saat; global anonim 5/sn | Öneri (RAD-01 AC3 "daha sıkı") |
| AI ayrıştırma | Kullanıcı 30/gün; misafir/anonim 5/gün; global bütçe tutarı | PRD AI-03 AC3 (değerler öneri) |
| Yazma uçları (genel) | Oturum 120/dk | Öneri |
| Global koruma | Uç sınıfı başına toplam istek/sn tavanı | Öneri |

- IP, NET-03'e göre yalnız güvenilir vekil zincirinden çözülür; paylaşılan NAT (kampüs, mobil operatör) için IP sınırları kimlik sınırlarından gevşektir.
- **Vekil arkasında istemci adresi (G-101, NET-03; uygulandı 21.12.2026).** Tek yardımcı `apps/api/src/platform/client-ip.ts` (`clientIp(req)`): bağlantı adresi `TRUSTED_PROXY_ADDRESSES` listesindeyse (virgüllü IP listesi; varsayılan boş = hiçbir vekile güvenilmez) ve `X-Forwarded-For` tam olarak tek geçerli IP içeriyorsa o adres; birden çok değer, geçersiz değer ya da başlık yoksa bağlantı adresi ve istek bağlamında `forwardedRejected` işareti (değer loga yazılmaz); bağlantı listede değilse başlık her zaman yok sayılır. Hız sınırı, CAPTCHA bütçesi, giriş denemeleri (OTP, şifre, telefon, Google / Apple, kurtarma, kayıt), grup katılımı ve istek bağlamı bu yardımcıyı kullanır; `req.socket.remoteAddress` başka hiçbir dosyada okunmaz (`test/unit/client-ip.unit.test.ts`). Güvenlik olayı ve admin denetim kaydında bağlantı adresi `peer_ip`, vekilin bildirdiği adres `declared_ip` ayrı tutulur. Tek sunuculu kurulumda nginx aynı makinededir: istemcinin `X-Forwarded-For`'unu atar, yerine `$remote_addr` yazar; api ve api-admin `TRUSTED_PROXY_ADDRESSES=127.0.0.1,::1` ile çalışır (infra/prod/setup.sh). Liste staging/prod'da boşsa başlangıçta uyarı (süreç durmaz); geçersiz değerde süreç başlamaz. Express'in `trust proxy` ayarı kapalı kalır.

#### 13.4 Performans bütçesi: Radar araması

| Adım | Sıcak (p95, ms) | Soğuk (p95, ms) | Not |
| --- | --- | --- | --- |
| Kenar + TLS + LB | 120 | 150 | Türkiye içi PoP varsayımıyla |
| Kimlik, kota, şema doğrulama, hücre yuvarlama | 25 | 25 | Oturum önbelleği |
| Sonuç önbelleği kontrolü | 5 | 5 | Isabette toplam ≈ 200 ms |
| Aday sorgusu (PostGIS + görünüm) | 60 | 120 | `cat:cand` önbelleğiyle daha düşük |
| Sürüş süreleri | 30 | 900 | Soğukta Valhalla 1×N (30'luk paralel parçalar; yerelde 1×120 ~0,33 sn) + Postgres önbelleği; üst sınır 1,5 sn sonra yaklaşık süre (§10.2) |
| Hava | 20 | 1.300 | Soğukta hücre başına paralel, 1,5 sn tavan |
| Skor + plan bileşimi + çeşitlilik | 80 | 150 | Ön hesaplanmış tesisler arası süreler |
| Gevşetme (yalnız 0 sonuçta) | (300) | (300) | Ortalama bütçeye girmez |
| Kayıt + serileştirme | 40 | 40 | `RadarSearch` tek satır |
| **Toplam** | **≈ 380** | **≈ 2.690** | Hedef 2.000 / 4.000 ms; pay var |

**Diğer bütçeler.**

| Akış | Hedef (p95) | Ana maliyet | Önlem |
| --- | --- | --- | --- |
| Tesis sayfası | 500 ms | Katalog okuma + hava | `place:pub` önbelleği; hava önbellekten, yoksa nötr |
| Grup planı sayfası | 800 ms | Üyeler, oylamalar, maliyet tahmini | Tek sorgu demeti (N+1 yok); live maliyet tahmini istek anında hesaplanır (ünite kombinasyonu aramasının üst sınırı sabit); karar sonrası decision anlık görüntüsü okunur |
| AI ayrıştırma | 3 sn | LLM gecikmesi | `ai` → LLM 3,5 sn zaman aşımı; `api` → `ai` 4 sn; aşımda forma dönüş |
| Anlatım ilk token | 2 sn | LLM | SSE akışı; doğrulayıcı tamamlanana kadar metin istemciye "taslak" olarak değil, doğrulanmış parçalar halinde gönderilir ([42-ai-architecture.md](42-ai-architecture.md)) |
| Davet önizleme | 300 ms | Tek satır + plan özeti | Önbelleksiz (iptal anında etkili olmalı) |

#### 13.5 Ölçüm (PERF, 17.12.2026)

Güvenlik kontrolleri: RES-01 (hız sınırları değişmedi; yük koşusunda yalnız `RATE_LIMIT_OVERRIDES` ile ve yalnız local/ci profilinde yükseltilir), RES-02 (sorgu maliyeti: api'de `statement_timeout` 5 sn; p99 ve bellek ölçüldü), SES-04 (oturum önbelleği eklenmedi, iptal hemen etkili), AZ-03 (yeni ortak önbellek yok). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; bu dilim için yeni kıyas gerekmedi.

**Doğrulanmış (yerel ölçüm, 17.12.2026):**
- Düzenek `apps/api/test/perf/` altında (`stats.ts`, `harness.ts`, `load.ts`). api ayrı bir Node sürecinde çalışır (`dist/src/main.js`); yük üreten süreçle olay döngüsünü paylaşmaz. Açık döngü: istekler hedef hızda başlar, öncekinin bitmesini beklemez; gecikme planlanan başlangıçtan ölçülür (koordineli ihmal yok). Soğuk Radar kapalı döngüdür.
- Altyapı: gerçek PostgreSQL ve Valkey (test veritabanı), sentetik katalog. Rotalama ve hava yerel taklit sunucudan gelir; dışarıya istek gitmez.
- Komut: `pnpm --filter @travel/api perf -- --profile full|stress|smoke [--out rapor.json]`. Bütçe aşımında ya da analitik sayaç tutmazsa çıkış kodu 1.
- CI'da her push'ta smoke koşusu çalışır (`apps/api/test/perf.int.test.ts`): altı senaryo hatasız biter, p95 bütçenin iki katını aşmaz, analitik sayaç kayıpsızdır. İki kat pay CI makinesinin gürültüsü içindir; bütçe kanıtı tam koşudur.
- Ortam: tek api süreci, Node 26.15.0, Apple Silicon dizüstü. PostgreSQL ve Valkey yerel container'da; bağlantı yerel bir TCP tünelinden geçer (sorgu başına ek gecikme). TLS, kenar ve LB yok; bütçedeki 120–150 ms bu ölçümde yoktur.

Tam profil (NFR-02 tasarım hedefi; grup planı sayfası = 5 paralel istek: plan, üyeler, oylamalar, program, maliyet tahmini):

| Senaryo | Yük | n | Hata | p50 (ms) | p95 (ms) | p99 (ms) | Bütçe p95 (ms) | Sonuç |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Radar, sıcak önbellek | 20/sn × 15 sn | 300 | 0 | 208 | 278 | 293 | 2.000 | Geçti |
| Radar, soğuk | 30 arama, sıralı | 30 | 0 | 1.008 | 1.110 | 1.140 | 4.000 | Geçti |
| Tesis sayfası | 50/sn × 10 sn | 500 | 0 | 13 | 19 | 25 | 500 | Geçti |
| Grup planı sayfası | 20 sayfa/sn × 15 sn | 300 | 0 | 72 | 82 | 91 | 800 | Geçti |
| Davet önizleme | 30/sn × 10 sn | 300 | 0 | 10 | 14 | 23 | 300 | Geçti |
| Oy yazma (tek oylama, 12 üye) | 20/sn × 10 sn | 200 | 0 | 84 | 165 | 188 | 800 (öneri) | Geçti |

Stres profili (açık döngülerde hız iki katı; soğuk Radar'da 2 eşzamanlı istek):

| Senaryo | Yük | n | Hata | p50 (ms) | p95 (ms) | p99 (ms) | Sonuç |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Radar, sıcak | 40/sn × 15 sn | 600 | 0 | 121 | 219 | 261 | Geçti |
| Radar, soğuk | 2 eşzamanlı × 60 | 60 | 0 | 982 | 1.047 | 1.132 | Geçti |
| Tesis sayfası | 100/sn × 10 sn | 1.000 | 0 | 11 | 17 | 22 | Geçti |
| Grup planı sayfası | 40 sayfa/sn × 15 sn | 600 | 0 | 59 | 73 | 81 | Geçti |
| Davet önizleme | 60/sn × 10 sn | 600 | 0 | 8 | 12 | 17 | Geçti |
| Oy yazma (tek oylama) | 25/sn × 20 sn | 500 | 0 | 153 | 389 | 514 | Geçti |

- Bellek: api sürecinin yerleşik belleği senaryo sonlarında 150–245 MB.
- Analitik sayaç (PLT-01): `vote_cast poll=date` tam koşuda 200/200, stres koşusunda 500/500. Yanıt sonrası yazımda kayıp ya da çift sayım yok.
- Tek oylamada oy yazımı sıralıdır: oylama satırı `FOR UPDATE` ile kilitlenir (kapanışla yarış, BUS-02).
  - Hız sınırı yükseltilmiş ilk stres denemesinde hedef 40 oy/sn idi; ancak ~36 oy/sn işlendi, p95 1,19 sn oldu (doyma).
  - Hız sınırı bu yükü zaten engeller: üye başına dakikada 30 oy (`vote`) ve plan başına en çok 50 üye (`trip_members_ck`), yani tek oylamaya en çok 25 oy/sn. Bu tavanda p95 0,39 sn.
  - Varsayılan `vote` sınırıyla yapılan bir denemede isteklerin %10'u 429 aldı (sabit pencere; RES-01 devrede).

**Varsayım:**
- Soğuk yolda taklit gecikmeleri: Valhalla 350 ms (yerel 1×120 ölçümü ~0,33 sn, §10), Open-Meteo 400 ms (ölçülmedi). Her soğuk aramadan önce sürüş süresi önbelleği ve hava önbellekleri (Valkey ve PostgreSQL) boşaltılır; çıkış hücresi her aramada yenidir. Stres profilinde iki eşzamanlı istek birbirinin doldurduğu önbelleği görebilir.
- Sonuçlar tek süreç ve yerel ağ içindir. Üretim donanımı, yönetilen PostgreSQL, bağlantı havuzlayıcısı ve çok örnekli dağıtım farklı sonuç verebilir.
- NFR-02 "200 eşzamanlı grup oturumu" burada oturum başına 10 saniyede bir sayfa (20 sayfa/sn) diye modellendi.

**Kararlar (ölçüme göre önbellek ayarı):**
- Bearer ve oturum denetimi için Valkey önbelleği (`sess:`, §13.1) eklenmedi. Kimlikli okumalarda grup planı sayfası 40 sayfa/sn'de p95 73 ms. Her istekte veritabanı denetimi kalır; iptal hemen etkili olur (SES-04).
- Analitik sayacı Valkey'de biriktirme eklenmedi: sayaç yanıttan sonra yazılır, tek sayaç satırına 25 yazma/sn'de kayıp yok ve oy gecikmesi bütçe içinde.
- Radar sonuç önbelleği (`radar:res`, §13.1) eklenmedi: sıcak arama p95 0,28 sn (bütçe 2 sn).
- Zaman aşımı değerleri değişmedi (Valhalla 1,5 sn, hava 1,5 sn): soğuk arama p95 1,1 sn.
- Hız sınırı başlangıç değerleri değişmedi.

**Öneri:**
- Staging hazır olunca aynı düzenek gerçek Valhalla ve ticari hava anahtarıyla, TLS ve LB arkasında yeniden koşulsun. Gecelik CI işi (§17, satır 16) o zaman eklensin; yerel tünelli ölçüm gecelik kapı için uygun değil.
- Tek oylamada kilit süresi kısaltılabilir: oylama görünümü işlem bittikten sonra okunur (yanıt yine güncel durumu gösterir). Hız sınırı tavanında p95 0,39 sn olduğu için şimdilik gerek yok.

**Açık soru:**
- Yazma uçları için PRD'de gecikme bütçesi yok; 800 ms öneri olarak kullanıldı. Ürün sahibi onaylamalı mı, yoksa NFR-01'e yazma bütçesi mi eklenmeli?
- NFR-02 modeli (oturum başına 10 saniyede bir sayfa), istemcinin yenileme sıklığı web ve mobil diliminde belli olunca güncellenmeli mi?

### Açık soru
- Anlatımın SSE ile akarken sayı doğrulamasından geçmesi (AI-02 AC2) ilk token hedefini (≤ 2 sn) zorlaştırır: doğrulama cümle bazında mı yapılmalı, yoksa anlatım tamamlanınca mı gösterilmeli? ([42-ai-architecture.md](42-ai-architecture.md))
- Liste önbelleği `catVer` sayesinde yayından kaldırmada anında geçersizleşir; ama saatler sonra açılan paylaşılmış plan linkleri ve grup oylama seçenekleri eski anlık görüntü taşır. "Plan detayı ve seçenek kartı her okumada yayın durumunu yeniden kontrol eder" kuralı [43-api.md](43-api.md)'ye yazılmalı mı (İL-01)?

---

## 14. Güvenlik mimarisi

### Doğrulanmış
- Red-team kataloğunda 68 P0 kontrol var; listesi `uv run --project <red-team kopyası> redteam controls --priority P0` ile alındı, kartlar `--full` ile okundu (erişim: 11.12.2026). Durum dili: Doğrulanacak / Geçti / Kaldı / Uygulanmaz / Risk kabul edildi / Engellendi; kanıtsız "Geçti" yok.
- PRD yayın kapısı: kapalı beta öncesi her P0 "Geçti" ya da gerekçeli "Uygulanmaz", kanıtlı (NFR-04; [30-prd.md](30-prd.md) §14). Hikâye grubu → kontrol eşlemesi PRD Ek B'de.
- Son kullanıcı parolası yok (OTP ve OIDC); admin girişi SSO ile ([30-prd.md](30-prd.md) §8 Varsayım, Ek B Açık soru).

### Varsayım
- Bu aşamada kod olmadığı için hiçbir kontrol "Geçti" değildir. Tablodaki "Doğrulama / kanıt" sütunu, uygulama aşamasında `redteam report` girdisine dönüşecek kanıtı tanımlar.
- DVT senaryo kimlikleri yalnız PRD'nin andığı yerde (DVT-19) yazıldı; diğer kontrollerin DVT eşlemesi katalogdaki kartlardan uygulama aşamasında alınır.

### Öneri

#### 14.1 68 P0 kontrolün mimari eşlemesi

| Kimlik | Kontrol | Bu mimarideki karşılığı (bileşen, nasıl) | Doğrulama / kanıt | Durum |
| --- | --- | --- | --- | --- |
| ARC-01 | Çalışan sistemin envanteri | Bileşen envanteri (§8.9): tüm dağıtım birimleri, yönetilen servisler, IdP ve dış entegrasyonlar; sürüm = imaj özeti; sahip, veri sınıfı, kimlik biçimi, giriş/çıkış ağı | Tarihli envanter ↔ çalışan imaj listesi farkı (dağıtım sonrası); build kimliği | Doğrulanacak |
| ARC-02 | Güvenilir kimlik bağlamı | `ActorContextResolver`: aktör, plan üyeliği, rol, kimlik gücü ve oturum sürümü sunucuda oturumdan/JWT'den türetilir; gövdedeki `role`, `memberId`, `tripId` yetki kararında kullanılmaz | Negatif test: gövdede başka üye/rol → yok sayılır ya da 422 | Doğrulanacak |
| ARC-04 | Servisler arası en az yetki | Servis başına DB rolü (§14.4), Redis ACL kullanıcısı, bucket politikası; `ai` için `aud=ai` servis JWT; `ai` ve `routing`'in DB erişimi yok; VM'lerde kabuk erişimi yok | Rol/ACL dökümü + olumlu/olumsuz erişim sonuçları | Doğrulanacak |
| ARC-05 | Arıza halinde kontrollü davranış | Bozulma matrisi (§18): oturum deposu yoksa yazma reddi; medya işleme hatasında dosya karantinada kalır; devre kesici; sınırlı retry; sınırlı tampon | Arıza enjeksiyonu (Valhalla, hava, LLM, Redis, Postgres, KMS); alarm ve kurtarma süresi | Doğrulanacak |
| INP-01 | Sunucu tarafı şema sözleşmesi | OpenAPI 3.1'den türetilen istek doğrulayıcı; bilinmeyen alan reddi; ayrıcalıklı alanlar (`status`, `role`, `approvedBy`, `version` dışı sistem alanları) genel PATCH modellerinde yok; LLM çıktısı aynı şemadan geçer | Sözleşme testleri, spec tabanlı fuzz; 422 problem+json | Doğrulanacak |
| INP-02 | SQL, LDAP ve komut sınırları | Parametreli sorgular; sıralama/sütun adları sabit eşlemeden; LDAP yok; görsel işlemede kabuk çağrısı yok | semgrep kuralları; `sort` parametresi enjeksiyon testi | Doğrulanacak |
| INP-03 | Çıktı bağlamına uygun güvenlik | React kaçışı; e-posta şablonlarında bağlama göre kaçış; OG görselinde metin olarak çizim; `.ics` alan kaçışı; CSV'de formül enjeksiyonu önlemi (`=`, `+`, `-`, `@` öneki) | Render testleri (`<script>`, `=CMD()`, satır sonu enjeksiyonu) | Doğrulanacak |
| INP-04 | Ayrıştırıcı ve deserialization sınırı | JSON gövde boyutu (ör. 64 KB) ve derinlik sınırı; XML yok; Python'da pickle yok; görsel çözücüler ayrı süreçte süre/bellek bütçeli | Parser ayar dökümü; aşırı büyük/derin gövde testi | Doğrulanacak |
| BUS-01 | Durum makinesi ve görevler ayrılığı | Trip, Place, License, Transfer, Media durum makineleri geçiş tablosuyla; durum ayrı eylem ucu, PATCH alanı değil; dört göz API + DB `CHECK (approved_by <> submitted_by)`; admin rol değişikliği ikinci admin onayı | Geçiş matrisi testleri; aynı kişinin onayı → 403, DB değişmez, güvenlik olayı | Doğrulanacak |
| BUS-02 | Eşzamanlılıkta atomik karar | `version` iyimser kilit (409); oy ve üyelik tekillik kısıtları; davet kullanımı `FOR UPDATE`; `Idempotency-Key` (aktöre bağlı, gövde özeti, 24 saat); bellek içi kilit yok | Yarış testleri: aynı anda iki karar kilidi; aynı anahtarla paralel iki harcama → tek etki | Doğrulanacak |
| BUS-04 | Toplu işlem semantiği | Misafir birleştirme tümü-ya-da-hiçbiri. Admin toplu kaldırma belgelenmiş kısmi sonuç verir: rol, yeniden doğrulama, sayı ve bildirim isteğin bütünü için önce denetlenir; yayında olmayan tesis ötekileri engellemez; beklenmeyen hatada hiçbir tesis kalkmaz | Birleştirmede karma kapsam → tamamı reddedilir. Kaldırmada karma liste → tesis başına sonuç; ortada hata → hiçbir yazma yok | ADM-06 (24.12.2026) |
| BUS-05 | Worker'da güncel yetki ve tekil etki | §12.3: iş yalnız kimlik taşır; çalışırken yetki ve durum yeniden okunur; tekil etki tablosu; sağlayıcı idempotency anahtarı | İş beklerken üye çıkarma → bildirim gitmez; çift teslimde tek e-posta | Doğrulanacak |
| WEB-01 | XSS kaynak ve render noktaları | Sink envanteri: plan adı/açıklaması, görünen ad, program notu, harcama açıklaması, tesis açıklaması (admin), AI anlatımı; tümü düz metin; HTML/markdown render yok; `dangerouslySetInnerHTML` lint yasağı; CSP (§14.2) | Sink envanteri, render testleri, CSP raporları | Doğrulanacak |
| WEB-03 | Cookie kullanan işlemlerde CSRF | Oturuma bağlı imzalı çift gönderim + `Origin` kontrolü; oturumsuz POST'larda (OTP, katılım, bekleme listesi) `Origin` kontrolü; SameSite=Lax; GET salt okunur; admin SameSite=Strict | Çapraz site form/fetch → 403 ve DB değişmez | Doğrulanacak |
| API-01 | Uç ve sürüm envanteri | Rota tablosu ↔ spec karşılaştırması (CI); kimliksiz rota allowlist'i (§8.9); prod'da doküman rotası yok; eski sürüm rotası bırakılmaz | CI kapsama raporu; prod duman testi | Doğrulanacak |
| API-02 | Alan düzeyinde veri ve yazma izinleri | Rol bazlı yanıt modelleri; üye kısıtlarında yalnız ilçe ve menzil (GRP-05 AC2); anonim oylamada oy–seçenek eşlemesi dönmez (GRP-06 AC5); IBAN yalnız borçluya; destek görünümü maskeli | Rol başına yanıt şeması testi (fazla alan yok) | Doğrulanacak |
| API-04 | WebSocket kimliği, origin ve mesaj yetkisi | MVP'de WebSocket yok. İlkeler tek akış ucu SSE `/v1/assistant/narrate`'e uygulanır: kimlik zorunlu, `Origin` kontrolü, eşzamanlı akış kotası, en uzun süre, oturum iptalinde akış kapanır | SSE testleri: kimliksiz, yabancı origin, iptal edilen oturum | Doğrulanacak |
| FIL-01 | Karantina ile başlayan yükleme | Yükleme yalnız admin panelinde; imzalı PUT → `quarantine`; rastgele nesne anahtarı, sahip, tür, boyut, `scan_state=pending`; uzantı + MIME + içerik imzası birlikte | Meta veri + bucket politikası; `pending` medyanın sunulamadığı testi | Doğrulanacak |
| FIL-02 | Önizleme ve ayrıştırıcı izolasyonu | Yeniden kodlama `worker`'ın ayrı, ağsız, düşük yetkili alt sürecinde; CPU/bellek/süre sınırı; dosyalar web kökü dışında (nesne deposu); OG görsel üretimi de aynı ilkeyle | Sandbox politikası; ağ erişim denemesi; sıkıştırma bombası testi | Doğrulanacak |
| FIL-04 | İndirme ve paylaşım yaşam döngüsü | Kanıt görüntüsü, veri dışa aktarma ve CSV için kısa ömürlü imzalı URL (bearer sayılır); üretimde ve indirmede güncel yetki; `Content-Disposition: attachment`; tek kullanım için uygulama aracılı indirme ucu | Yetki kaybı sonrası link → ret; süre aşımı testi | Doğrulanacak |
| AUT-01 | Yönetici için tamamlanmış MFA | Admin girişi yalnız IdP OIDC; `amr`/`acr` ile MFA doğrulanır; zero-trust ek katman; MFA'sız yol yok | Her giriş yolu testi (ağ geçidi, doğrudan `api-admin`) | Doğrulanacak |
| AUT-02 | Dağıtık deneme ve kilitleme istismarı | Çok boyutlu atomik sayaçlar (e-posta, IP, global); kademeli CAPTCHA; hesap kilitleme yok (kod başına deneme); hesap varlığı sızmaz | Sayaç ve yanıt dağılımı; başkasını kilitleme denemesi | Doğrulanacak |
| AUT-03 | Reset ve davet token'ları | OTP, davet, dışa aktarma ve "zaten katıldım" token'ları: amaç + süre + tekil kimlik; yalnız hash saklanır; bağlantılar kanonik origin'den | Amaç dışı, tekrar ve paralel kullanım testleri | Doğrulanacak |
| AUT-04 | MFA kaldırma ve kurtarma | MFA ve kurtarma IdP'de, faktör değişimi yeniden doğrulamayla; uygulamada MFA atlatma yolu yok; break-glass hesabı süreli, iki kişilik, alarmlı | IdP politika kanıtı; break-glass tatbikatı | Doğrulanacak |
| AUT-05 | CAPTCHA'nın atomik tek kullanımı | Token parmak izi siteverify'dan önce Redis `SET NX` ile tüketilir; amaç bağı (OTP / katılım / bekleme listesi / bildirim) | Aynı token iki kez ve paralel → tek değerlendirme | Doğrulanacak |
| SES-01 | Tek ve güvenli oturum taşıma biçimi | Web `__Host-` çerez (HttpOnly, Secure, SameSite=Lax); URL'de oturum yok; mobil Bearer; ikisi birlikte → 400; admin ayrı host ve çerez | Taşıma sözleşmesi ve tarayıcı testi | Doğrulanacak |
| SES-02 | Giriş ve yetki değişiminde yenileme | Girişte, misafir → hesap yükseltmede, admin yeniden doğrulamada oturum kimliği yenilenir; eski kimlik geçersiz; rol düşürmede önbellek silinir | Eski oturum kimliğiyle erişim → 401 | Doğrulanacak |
| SES-04 | Çıkış, kapatma ve rol düşürmede iptal | Oturum kaynağı Postgres; çıkış, hesap silme, üye çıkarma, admin rol düşürme anında iptal + `sess:` önbellek silme; SSE kapanır; bekleyen işler §12.3 | İptal sonrası istek ve akış zamanlaması | Doğrulanacak |
| SES-05 | Refresh ailesi ve eşzamanlı sekmeler | Dönen opak refresh; aile kimliği; tekrar kullanımda aile iptali + güvenlik olayı; meşru eşzamanlı yenileme istemcide tekilleştirilir | Tekrar kullanım testi; alarm | Doğrulanacak |
| AZ-01 | İzin, kapsam, nesne ve durum birlikte | Merkezi `TripPolicy` (PRD §6.2 matrisi) ve admin rol politikası: eylem + üyelik + nesne ilişkisi + plan durumu; eksik bağlam = ret | Her uç için olumlu/olumsuz test | Doğrulanacak |
| AZ-02 | Veri katmanında ikinci bariyer | `app_api` katalog temel tablolarını okuyamaz, yalnız `v_published_*` görünümleri; plan ve defter tablolarında RLS, yalnız `app_api` için; bağlam işlem başına `set_config(…, true)` ile kurulur ([41-data-model.md](41-data-model.md) VM-07); çalışma rolü owner/BYPASSRLS değil | Rol/policy dökümü; havuz regresyonu (bağlam sızıntısı yok) | Doğrulanacak |
| AZ-03 | Cache, arama, dashboard ve export | Önbelleğe yalnız kamuya açık katalog (§13.1); plan/defter yanıtları önbelleklenmez; sayaçlar plan kapsamlı; export üretim ve indirme ayrı yetki | Anahtar tasarımı; farklı rollerle çıktı farkı testi | Doğrulanacak |
| AZ-04 | İç içe kimlikler ve sahipsiz kayıt | Gövdedeki her kimlik (`optionId`, `memberId`, `payerMemberId`, `shares[].memberId`, `placeId`, `evidenceMediaId`) kapsamla doğrulanır; başka planın kimliği → 404; null sahiplik genel erişim değildir | İlişki testleri | Doğrulanacak |
| AZ-05 | Yönetici sınırı ve rol yaşam döngüsü | Platform admin ile plan organizatörü ayrı tablolar; kendine rol yok; rol değişimi ikinci admin onayı; son admin silinemez; IdP grubu yalnız giriş kapısı | Rol geçişi, eşzamanlılık, federasyon testleri | Doğrulanacak |
| TOK-01 | JWT doğrulama sözleşmesi | Mobil erişim JWT'si: yalnız ES256; `typ=at+jwt`; `iss`, `aud`, `exp`, `iat`, `nbf` zorunlu; `kid` yalnız yerel anahtar kümesinde seçim; `alg=none` ve HS* reddi | Olumsuz örnek seti | Doğrulanacak |
| TOK-02 | Amaç ayrımı ve güvenilir anahtar kaynağı | Ayrı anahtarlar (§14.3): kullanıcı JWT, servis JWT, HMAC'ler, OTP pepper; doğrulayıcılar çapraz kabul etmez; Apple/Google/IdP JWKS yalnız yapılandırmadaki URL'den, önbellek ve yenileme politikasıyla | Token matrisi testi; anahtar yenileme testi | Doğrulanacak |
| TOK-03 | OAuth/OIDC giriş bağlama | Apple/Google ve admin IdP: Authorization Code + PKCE S256; tam eşleşen redirect URI; `state`/`nonce` giriş girişimine bağlı; `iss + sub` eşleme; doğrulanmamış e-postayla otomatik bağlama yok | IdP test kaydı | Doğrulanacak |
| TOK-04 | SAML'de imzalananı gerçekten kullanma | Mimaride SAML yok; admin SSO ve kullanıcı girişi yalnız OIDC. IdP seçimi SAML gerektirirse kontrol yeniden açılır. | Gerekçe + IdP yapılandırma kanıtı | Uygulanmaz |
| TOK-05 | Federasyon sonrası yerel yaşam döngüsü | Admin: IdP'de devre dışı bırakma → her istekte aktiflik ve oturum sürümü kontrolüyle en geç bir sonraki istekte ret; IdP kesintisinde yerel parolaya düşüş yok. Kullanıcı: Apple/Google hesap bağlantısı kaldırma bildirimleri (destekleniyorsa) işlenir | Korelasyonlu olay kaydı | Doğrulanacak |
| KEY-01 | Güvensiz ayarla başlamayı engelleme | Başlangıç kontrolü: eksik/varsayılan sır, debug, doküman rotası, TLS kapalı, kısa anahtar → süreç açılmaz; sır loglanmaz | Her koşul için başlangıç testi | Doğrulanacak |
| KEY-02 | Secret dağıtımı ve erişim sınırı | Sırlar sağlayıcının sır yöneticisi/KMS'inde; çalışma zamanında servis kimliğiyle; imaj, repo, frontend, CI logunda yok; servis başına kapsam (LLM anahtarı yalnız `ai`) | CI gizli taraması; erişim politikası dökümü | Doğrulanacak |
| KEY-03 | Planlı ve acil anahtar rotasyonu | Anahtar envanteri ve takvimi (§14.3); `kid` / `keyVersion`; acil rotasyonda eski anahtar tüm doğrulayıcılardan çıkar, ilgili oturum ve token'lar iptal | Rotasyon tatbikatı; ret testleri | Doğrulanacak |
| NET-01 | TLS ve sertifika doğrulaması | Kenarda TLS 1.3 (asgari 1.2); iç trafik TLS + host adı doğrulaması (iç CA); DB `verify-full`; düz metne düşüş yok | TLS taraması; iç sertifika testi | Doğrulanacak |
| NET-02 | Origin'i doğrudan erişime kapatma | LB yalnız CDN IP + alan bazlı AOP mTLS; uygulama portları özel ağda; DB/Redis/yönetim portu public değil | İki yönden erişim testi | Doğrulanacak |
| NET-03 | Forwarded başlıklarının güven zinciri | Tek politika: yalnız LB hop'una güven; CDN istemci IP başlığı yalnız AOP doğrulanmış bağlantıda; kenarda istemcinin XFF'i temizlenir; peer ve çözümlenen IP ayrı loglanır. Tek sunucu (21.12.2026): yalnız `TRUSTED_PROXY_ADDRESSES` (nginx, yerel döngü) ve yalnız tek değerli XFF; §13 not | Sahte XFF ile kota/denetim kaynağı değişmez (`test/client-ip.int.test.ts`, `test/unit/client-ip.unit.test.ts`; yerel koşu, CI ve sunucuda doğrulanacak) | Doğrulanacak |
| NET-04 | Servis bazlı ağ erişimi | Güvenlik grupları §7.3; egress allowlist §7.2; metadata servisine erişim kapalı | Egress matrisi; erişim testi | Doğrulanacak |
| OPS-01 | Güvenli üretim profili | `prod` build profili: debug, Swagger, test hesapları, örnek uçlar yok; sağlık ucu asgari ve iç portta | Config kapısı; rota farkı; başlangıç testi | Doğrulanacak |
| OPS-02 | Host ve yönetim erişimi | VM'lerde parola ile SSH yok; erişim zero-trust + kısa ömürlü sertifika ya da sağlayıcı konsolu; ayrı servis kullanıcısı; konsol geri dönüşü belgeli | Erişim testi; geri dönüş prosedürü | Doğrulanacak |
| OPS-03 | Container yetki ve kaynak sınırı | Non-root, `no-new-privileges`, capability'ler düşürülmüş, salt okunur kök FS, varsayılan seccomp, Docker soketi yok, CPU/bellek sınırı | Manifest denetimi; çalışma zamanı kontrolü | Doğrulanacak |
| OPS-04 | Build ve güncelleme bütünlüğü | Kilit dosyaları; SBOM; imaj imzası + dağıtımda doğrulama; eylemler SHA ile; OSM extract sağlaması; sürüm düşürme politikası | Provenance kaydı; imza doğrulama logu | Doğrulanacak |
| DAT-02 | Export ve geçici dosya güvenliği | Export üretimi ve indirme ayrı yetki; `exports` bucket 24 saat yaşam döngüsü; aktör bağı ve temizlik kaydı; SSE-KMS | Dosya yaşam döngüsü ve temizlik testi | Doğrulanacak |
| DAT-04 | Veri deposu ayrıcalıkları | §14.4 rolleri; runtime rolünde DDL yok; Redis ACL; cache/broker ayrımı | Grant dökümü; olumsuz testler | Doğrulanacak |
| LOG-01 | Yapılandırılmış güvenlik olayı | §14.7 olay listesi ve şeması: zaman, `requestId`/`traceId`, güvenilir aktör, eylem, nesne, karar nedeni, peer IP ve beyanlı IP ayrı | Maskeli örnek kayıtlar; şema testi | Doğrulanacak |
| LOG-02 | Sır ve kişisel veri sızıntısını önleme | Logger'da alan bazlı redaksiyon + collector'da ikinci redaksiyon; `/j/*`, `/r/*` yol maskeleme; istisna ve doğrulama hatası gövdesi loglanmaz | Redaksiyon testi; log taraması (e-posta, IBAN, token desenleri) | Doğrulanacak |
| EXT-01 | URL ve hedef politika sözleşmesi | Kullanıcı kontrollü URL fetch yok; dış bağlantılar admin'de tek ayrıştırıcıyla izinli alan adı listesine karşı doğrulanır; `/r` hedefi kayıttan | Ayrıştırıcı testleri (userinfo, şema, IDN, port) | Doğrulanacak |
| EXT-02 | DNS, bağlantı ve redirect sürekliliği | Sunucu tarafı dış çağrılar yalnız sabit sağlayıcı host'larına ve egress vekili üzerinden; redirect takibi kapalı; TLS host adı doğrulaması | Egress engel testi; redirect testi | Doğrulanacak |
| EXT-04 | Webhook doğrulama ve replay | Olası tek gelen webhook: e-posta sağlayıcısı bounce/şikâyet olayları. Kullanılırsa sağlayıcı imzası + zaman penceresi + olay kimliğiyle tekil etki; kullanılmazsa "Uygulanmaz"a çevrilir | İmzasız, eski ve mükerrer olay testi | Doğrulanacak |
| EXT-05 | LDAP, SMTP, SIEM ve servis hesapları | E-posta sağlayıcısı TLS zorunlu (SMTP kullanılırsa STARTTLS zorunlu, düz metne düşüş yok); servis hesapları en az yetki ve rotasyonlu; sırlar UI/log/export'a çıkmaz; LDAP yok | Bağlantı ve rotasyon testleri | Doğrulanacak |
| RES-01 | Çok boyutlu kota | §13.3 boyutları; atomik Redis sayaçları; maliyetli yollar (OTP, katılım, AI, matris) ayrı kota | Dağıtık aşım ve paylaşılan NAT testleri | Doğrulanacak |
| PWD-01 | Doğru minimum ve tutarlı uygulama | Uygulamada parola yok: son kullanıcı OTP/OIDC, admin IdP. Admin parola politikası IdP'de (MFA ile); IdP ayar dökümü kanıt olarak dosyalanır | Gerekçe + IdP politika kanıtı | Uygulanmaz |
| PWD-03 | Sızmış ve tahmin edilebilir parola kontrolü | Aynı gerekçe; IdP'nin sızmış parola koruması kanıt olarak eklenir | Gerekçe + IdP politika kanıtı | Uygulanmaz |
| PWD-04 | Parola hash maliyeti ve geçiş | Uygulama parola saklamaz. OTP kodları kısa ömürlü, deneme sınırlı; HMAC-SHA-256 + pepper ile saklanır (parola hash'i değildir) | Şema kanıtı (parola sütunu yok) | Uygulanmaz |
| PRS-01 | Tek kimlik normalizasyonu | E-posta: NFKC + küçük harf, tek fonksiyon; kayıt, giriş, misafir yükseltme ve OIDC eşlemesinde aynı; benzersizlik normalize değerde | Birim + uçtan uca varyant testi | Doğrulanacak |
| MAIL-01 | Kanonik bağlantı üretimi | E-posta bağlantıları yapılandırmadaki kanonik taban URL'den; `Host`/`X-Forwarded-Host` kullanılmaz | Maskeli e-posta örneği; kod konumu | Doğrulanacak |
| EXC-01 | Fail-closed hata işleme | Merkezi istisna filtresi; yetki/imza/kota/doğrulama yolunda hata = ret; problem+json'da iç ayrıntı ve yığın izi yok | Hata enjeksiyonu testi | Doğrulanacak |
| AI-01 | Dolaylı prompt injection ve araç yetkisi | `ai` DB'siz; araçlar salt okunur ve istek bağlamıyla sınırlı; durum değiştiren araç yok; tesis açıklaması gibi içerik güvenilmez girdi; arama kullanıcı çipleri onaylayınca çalışır | Enjeksiyon test seti ([42-ai-architecture.md](42-ai-architecture.md)) | Doğrulanacak |
| AI-02 | RAG tenant izolasyonu ve çıktı işleme | Vektör sorgusu yalnız yayınlanmış katalogda; kullanıcı/plan verisi gömülmez; LLM çıktısı düz metin ve sayı doğrulayıcısından geçer | Negatif test (plan verisi sızmaz); XSS yükü | Doğrulanacak |
| AI-03 | LLM maliyet bütçesi ve sınırsız tüketim | Rezervasyonlu defter (§6.5); kullanıcı + global günlük bütçe; fiyatsız model başlamaz; girdi/çıktı/zaman aşımı/yeniden deneme sabit; silmede defter anonim kalır; günlük mutabakat | Defter kayıtları; bütçe ve başlangıç testleri (DVT-19) | Doğrulanacak |

**Özet:** 64 Doğrulanacak, 4 Uygulanmaz (TOK-04, PWD-01, PWD-03, PWD-04).

**Güncel durum (17.12.2026, SEC-2):** Bu tablo tasarım eşlemesidir; durum sütunu tasarım günündeki halidir. Test kanıtlı güncel durum [56-guvenlik-kanit.md](56-guvenlik-kanit.md)'de: Geçti 35, Kaldı 0, Engellendi 28, Uygulanmaz 5 (EXT-04 eklendi: gelen webhook yok). AUT-02 bulgusu aynı gün CAPTCHA ile kapatıldı (AUT-02, AUT-05 Geçti; `platform/captcha.ts`).

#### 14.2 Güvenlik başlıkları

| Başlık | `web` (kullanıcı) | `/v1` API yanıtları | `admin.<iç-alan>` |
| --- | --- | --- | --- |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` (preload açık beta öncesi değerlendirilir) | Aynı | Aynı |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self' 'nonce-…'; img-src 'self' data: blob: <medya CDN>; connect-src 'self' <karo host'u> <CAPTCHA host'u>; frame-src <CAPTCHA host'u>; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests; report-to csp` | `default-src 'none'; frame-ancestors 'none'` | `default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` (üçüncü taraf yok) |
| `X-Content-Type-Options` | `nosniff` | `nosniff` | `nosniff` |
| `X-Frame-Options` | `DENY` | `DENY` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin`; `/j/*` ve `/r/*` için `no-referrer` | `no-referrer` | `no-referrer` |
| `Permissions-Policy` | `geolocation=(self), camera=(), microphone=(), payment=(), usb=()` | — | `geolocation=(), camera=(), microphone=()` |
| `Cross-Origin-Opener-Policy` | `same-origin` | `same-origin` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-origin` | `same-origin` | `same-origin` |
| `Cache-Control` | Sayfaya göre (§13.2) | `private, no-store` | `no-store` |
| `X-Robots-Tag` | `web.search_index.enabled` kapalıyken `noindex, nofollow` (ACC-03 AC4; varsayılan); açıkken yalnız kişisel ve bağlantılı sayfalarda | `noindex` | `noindex` |

- Nonce tabanlı CSP, Next.js'te sayfaların dinamik render edilmesini gerektirir; statik sayfalar için hash tabanlı CSP. **Uygulama notu (11.12.2026):** `apps/web/proxy.ts`. Yalnız `next dev`'de `style-src 'self' 'unsafe-inline'` kullanılır, çünkü Next'in geliştirme hata katmanı nonce'suz stil ekler; üretim derlemesinde yalnız nonce. Tarayıcıda doğrulandı: enjekte edilen olay işleyicisi, `javascript:` URL'si ve satır içi stil engelleniyor. `report-to` uç noktası, medya CDN'i, karo ve CAPTCHA host'ları ilgili özelliklerle eklenecek. MapLibre (worker, blob) ve CAPTCHA'nın gerektirdiği kaynaklar uygulamada doğrulanacak.
- Başlıklar uygulamada ayarlanır, CDN'de yalnız eksikse eklenir; `redteam headers` ile temel çizgi (baseline) kaydı ve değişiklik tespiti yapılır (yalnız kendi alan adlarımızda).

#### 14.3 Sır yönetimi ve anahtar envanteri

| Anahtar / sır | Amaç | Algoritma / biçim | Saklama | Erişen | Planlı rotasyon | Acil durumda |
| --- | --- | --- | --- | --- | --- | --- |
| Kullanıcı erişim JWT imza anahtarı | Mobil erişim token'ı | ES256 (P-256) | Sır yöneticisi | `api` (imza + doğrulama) | 90 gün; iki `kid` örtüşmesi | Anahtar çıkarılır; 15 dk içinde tüm erişim token'ları düşer; şüphede refresh aileleri iptal |
| Servis JWT anahtarı | `api`/`worker` → `ai` | ES256 | Sır yöneticisi (özel anahtar yalnız çağıranlarda; `ai` yalnız açık anahtar) | `api`, `worker`, `ai` | 90 gün | Değiştir; `ai` eski `kid`'i reddeder |
| HMAC: CSRF | Çift gönderim token'ı | HMAC-SHA-256 | Sır yöneticisi | `api`, `api-admin` (ayrı anahtarlar) | 180 gün; çift anahtar penceresi | Değiştir; oturumlar yeniden CSRF alır |
| HMAC: `/r` yönlendirme | Token bütünlüğü | HMAC-SHA-256 | Sır yöneticisi | `api` | 365 gün | Değiştir; eski linkler 404 |
| Paylaşım kartı (OG) imzası | Plan ve davet kartı adresinin bütünlüğü (denetim D-02) | İç içe SHA-256 (iki bağımsız 32 baytlık anahtar), 16 bayt | Postgres `trips.share_card_key` (uygulama rollerine kapalı) | Yalnız sahip yetkili fonksiyonlar | Döndürme işi henüz yok (Açık soru) | Anahtar satırı yenilenir; eski kart adresleri 404 |
| OTP pepper | OTP kod hash'i | HMAC-SHA-256 | Sır yöneticisi | `api` | 365 gün | Değiştir; açık kodlar geçersiz |
| Oturum, davet, refresh token'ları | Taşıyıcı sırlar | ≥ 128 bit rastgele (oturum ve refresh için 256 bit önerilir); DB'de SHA-256 | Postgres (yalnız hash) | `api` | — | Toplu iptal (aile/oturum sürümü) |
| IBAN KEK | Veri anahtarlarını sarma | KMS simetrik anahtar (AES-256). Uygulandı (LED-04): KMS seçilene kadar `PAYOUT_KEK`ten HKDF-SHA256 ile türetilen KEK (`kek_key_id = app-hkdf`, `PAYOUT_KEK_VERSION`) | Sağlayıcı KMS (Türkiye bölgesi); şimdilik sır yöneticisi | `ledger` (yalnız `api` süreci) | 365 gün; yeniden sarmalama işi | KEK devre dışı; IBAN gösterimi durur (fail-closed); yeniden sarmalama |
| DB kimlik bilgileri | Servis başına | Parola ya da sağlayıcı IAM | Sır yöneticisi | İlgili servis | 90 gün | Değiştir; bağlantı havuzu yeniden başlar |
| Redis ACL kullanıcıları | Servis başına | Parola | Sır yöneticisi | İlgili servis | 90 gün | Değiştir |
| Nesne deposu erişimi | Servis başına | Sağlayıcı anahtarı/rolü | Sır yöneticisi | `api`, `api-admin`, `worker` | 90 gün | İptal + yeni anahtar |
| LLM API anahtarı | AI çağrıları | Sağlayıcı anahtarı | Sır yöneticisi | **Yalnız `ai`** | 90 gün | İptal; `ai.enabled=false` |
| Hava, e-posta, CAPTCHA, push anahtarları | Dış servisler | Sağlayıcı anahtarı | Sır yöneticisi | İlgili servis | 180 gün | İptal + yeni |
| Apple/Google OIDC istemci sırları | Kullanıcı girişi | Apple: istemci sırrı JWT (özel anahtarla); Google: istemci sırrı | Sır yöneticisi | `api` | Sağlayıcı kuralına göre | İptal + yeni |
| Admin IdP istemci sırrı | Admin SSO | OIDC istemci sırrı ya da `private_key_jwt` (tercih) | Sır yöneticisi | `api-admin` | 180 gün | İptal + tüm admin oturumları düşer |
| AOP origin sertifikası | CDN → origin mTLS | X.509 (alan bazlı) | LB yapılandırması | LB | Sertifika ömrüne göre | Değiştir |
| İç CA | İç TLS | X.509 | Sağlayıcı sertifika servisi ya da ayrı CA | Tüm servisler (güven deposu) | Yıllık ara sertifika | Ara sertifika iptali |
| İmaj imzalama anahtarı | OPS-04 | Anahtarsız (OIDC tabanlı) ya da KMS anahtarlı imza | CI / KMS | CI (imza), dağıtım (doğrulama) | 365 gün | İptal; yeniden imzalama |

- Sırlar ortam değişkeni dosyasıyla değil, çalışma zamanında sır yöneticisinden servis kimliğiyle okunur. Okunamazsa süreç açılmaz (KEY-01).
- Yerel geliştirmede sırlar yalnız sahte/sentetik değerlerdir ve depoya örnek yapılandırma olarak girer; gerçek anahtar yoktur.

#### 14.4 Veritabanı rolleri ve ayrıcalıklar (DAT-04, AZ-02)

Rol adları [41-data-model.md](41-data-model.md) VM-16 ile aynıdır; grant ayrıntısı oradadır.

| Rol | Kullanan | Yetkiler | Yasak |
| --- | --- | --- | --- |
| `migrator` | Yalnız dağıtım hattındaki migration işi | Şemaların sahibi; DDL | Çalışan servislerde kullanılmaz |
| `app_api` | `api` | Kendi modül şemalarında DML; `catalog` için yalnız `v_published_*` görünümlerinde SELECT ve `catalog.report`'a INSERT; `ledger.payout_info`'da SELECT/INSERT/UPDATE/DELETE yalnız kendi satırı (RLS) | DDL; `catalog` temel tabloları; `platform.audit_log` UPDATE/DELETE; BYPASSRLS |
| `app_admin` | `api-admin` | `catalog` tam DML; `identity.admin_user`; destek için **maskeli görünümler** (`support_*`); maskesiz görünüm yalnız gerekçe + denetim kaydı yazan fonksiyon üzerinden | `ledger.payout_info` şifreli alanları; DDL |
| `app_worker` | `worker` | İşlerin gerektirdiği DML (bildirim, medya, saklama silmeleri); `ledger.payout_info` için yalnız DELETE (hesap silme) | IBAN okuma; DDL |
| `readonly_analytics` | İç panolar | Yalnız toplu, kişisel veri içermeyen görünümler | Ham tablolar |
| `backup_agent` | Yedekleme ve geri yükleme testi | Yalnız okuma: `pg_read_all_data` + BYPASSRLS (pg_dump RLS'li tabloyu eksiksiz döker); oturum varsayılanı salt okur (P-10) | Yazma, DDL; uygulamadan erişilemez |

- `platform.audit_log` yalnız INSERT edilebilir (UPDATE/DELETE yetkisi hiçbir çalışma rolünde yok); saklama süresi sonunda silme `migrator` yetkisiyle çalışan ayrı bir bakım işiyle yapılır.

#### 14.5 Şifreleme

| Katman | Yöntem |
| --- | --- |
| Aktarımda | Kenar TLS 1.3/1.2; CDN → origin mTLS; iç servisler TLS; DB `verify-full`; Redis TLS |
| Durağanda (altyapı) | Yönetilen DB ve disk şifrelemesi (sağlayıcı KMS'i); nesne deposunda sunucu tarafı şifreleme, anahtarı KMS'te (SSE-KMS; seçilen sağlayıcıda ve Türkiye bölgesinde destek seçim öncesi doğrulanacak, §9.2); yedekler şifreli |
| Uygulama düzeyi: IBAN (LED-04, KEY-02) | **Zarf şifreleme.** Her `PayoutInfo` kaydı için rastgele 256 bit veri anahtarı (DEK). IBAN, AES-256-GCM ile şifrelenir; 96 bit rastgele nonce; ek doğrulanmış veri (AAD) = `userId ‖ payoutInfoId ‖ keyVersion`. DEK, KMS'teki KEK ile sarılır. Saklanan: `ibanCiphertext`, `ibanNonce`, `wrappedDek`, `keyVersion`, `ibanLast4`. Çözme yalnız `ledger.PayoutInfoService`'te, yetkili istek (borçlu üye, hesaplaşma ekranı) için, bellekte; önbelleğe alınmaz, loglanmaz. KMS erişilemezse IBAN "şu an gösterilemiyor" (fail-closed). |
| Uygulama düzeyi: diğer | Misafir e-postası ve kanıt görüntüleri için ek alan şifrelemesi gerekip gerekmediği [41-data-model.md](41-data-model.md)'de değerlendirilir; kanıt görüntüleri ayrı `evidence` bucket'ta SSE-KMS ve dar erişimle. |

#### 14.6 Kimlik ve oturum ayrıntıları (özet)

| Konu | Karar |
| --- | --- |
| Web oturumu | Opak 256 bit kimlik; DB'de hash; boşta 7 gün, mutlak 30 gün (kayıtlı); misafirde 30 gün, kullanıldıkça uzar ve tek plana bağlı (PRD §8) |
| Mobil | Erişim JWT 15 dk (ES256); refresh opak, dönen, aile kimlikli, 30 gün; cihazın güvenli deposunda |
| Admin | IdP OIDC + MFA; ayrı çerez; boşta 30 dk, mutlak 8 saat; hassas işlemde `max_age=0` |
| Oturum sürümü | Her kullanıcıda `sessionVersion`; rol/güvenlik değişiminde artar; önbellekteki oturum özeti sürümle karşılaştırılır |
| Çerez + Bearer birlikte | `400` (PRD Ek A.8) |

#### 14.7 Güvenlik olayları (LOG-01)

**Olay şeması (zorunlu alanlar):** `ts` (UTC), `eventType`, `severity`, `service`, `version` (imaj özeti), `requestId`, `traceId`, `actor` {`kind`: user | guest | admin | service | anonymous, `ref`: takma kimlik}, `tripRef` (varsa), `object` {`type`, `id`}, `action`, `decision` (allow | deny | error), `reason` (kod), `peerIp` (LB'nin gördüğü), `clientIp` (güvenilir zincirden çözülen), `uaHash`. Kişisel veri ve sır yok (LOG-02).

| Olay | Tetik | Önem | Alarm |
| --- | --- | --- | --- |
| `auth.otp.requested` / `auth.otp.verified` / `auth.otp.failed` | OTP akışı | Bilgi / Bilgi / Uyarı | IP veya global bazda ani artış |
| `auth.otp.exhausted` | Kod başına 5 yanlış | Uyarı | Artış |
| `auth.oidc.failed` | `state`/`nonce`/imza hatası | Uyarı | Artış |
| `auth.refresh.reuse_detected` | Refresh aile tekrar kullanımı | Yüksek | Her olay |
| `session.revoked` | Çıkış, silme, rol düşürme, üye çıkarma | Bilgi | — |
| `captcha.failed` / `captcha.replay` | Doğrulama hatası / ikinci kullanım | Uyarı / Yüksek | Replay her olay |
| `invite.join.denied` | Geçersiz, iptal edilmiş, süresi ya da kullanımı dolmuş token ile katılım denemesi (gerekçe: `format` / `unavailable`; token ve hash yazılmaz). Dolu plan 409 alır, bu olayı yazmaz | Uyarı | Token denemesi artışı (tarama) |
| `invite.joined` | Davetle katılım (misafir ya da kullanıcı; plan ve üye kimliği) | Bilgi | — |
| `guest.upgraded` | Misafir üyelik hesaba bağlandı (ACC-04; plan ve üye kimliği) | Bilgi | — |
| `auth.guest.rejoined` | Misafir başka cihazdan e-posta koduyla plana döndü (GRP-03 AC4; gerekçe `first_verification` / `verified`) | Bilgi | Aynı üyede kısa sürede çok sayıda dönüş |
| `invite.created` / `invite.revoked` | Davet yaşam döngüsü | Bilgi | — |
| `invite.preview.denied` | Geçersiz, iptal, süresi ya da kullanımı dolmuş token ile önizleme (gerekçe: `format` / `unavailable`; token ve hash yazılmaz) | Düşük | Token denemesi artışı (tarama) |
| `guest.upgraded` | Misafir → hesap | Bilgi | — |
| `authz.denied` | Politika reddi | Uyarı | Aktör başına artış (BOLA taraması) |
| `admin.login.succeeded` / `admin.login.failed` | Admin girişi | Bilgi / Uyarı | Başarısız artış |
| `admin.mfa.missing` | MFA iddiası yok | Yüksek | Her olay |
| `admin.reauth.required` / `admin.reauth.completed` | Hassas işlem | Bilgi | — |
| `admin.role.change_requested` / `admin.role.changed` | Rol yaşam döngüsü | Yüksek | Her olay |
| `admin.breakglass.used` | Acil hesap | Kritik | Her olay |
| `admin.unmasked_view` | Destek maskesiz görünüm (gerekçeyle) | Yüksek | Günlük özet + eşik |
| `admin.export.created` / `data.export.downloaded` | Dışa aktarma | Yüksek / Bilgi | — |
| `catalog.review.four_eyes_violation` | Aynı kişi onay denemesi | Yüksek | Her olay |
| `catalog.place.emergency_unpublished` / `catalog.place.republished` | Kaldırma / yeniden yayın | Yüksek | — |
| `report.official.sla_warning` / `report.official.sla_breach` | 12. / 20. saat | Yüksek / Kritik | Her olay |
| `settings.changed` / `flags.changed` | Ayar ve bayrak | Yüksek | Sıralama ağırlığı, AI bütçesi, `beta.*` değişiminde |
| `payout.viewed` / `payout.updated` / `payout.deleted` | IBAN gösterimi ve değişimi | Bilgi | Kısa sürede çok gösterim |
| `account.deletion.requested` / `account.deletion.completed` | Hesap silme | Bilgi | — |
| `ai.budget.exhausted` | Kullanıcı ya da global bütçe | Uyarı / Yüksek (global) | Global her olay |
| `ai.narration.rejected` | Sayı doğrulayıcısı | Bilgi | Oran > %5 (PRD §13 koruma metriği) |
| `ratelimit.exceeded` | Kota aşımı (toplu sayaç) | Bilgi | Uç bazlı artış |
| `config.startup_refused` | KEY-01 başlangıç reddi | Kritik | Her olay |
| `webhook.signature_invalid` | EXT-04 | Yüksek | Her olay |
| `media.rejected` | Yükleme reddi | Uyarı | Artış |

- Saklama: güvenlik olayları 1 yıl, denetim kaydı (admin işlemleri) 2 yıl (PRD ADM-07 AC3, NFR-10). Tam IP yalnız güvenlik olayı deposunda, erişimi kısıtlı; genel loglarda IP kısaltılmış (IPv4 /24, IPv6 /48) **[HUKUK-UZMAN]**.
- Algılama kuralları red-team deposundaki Sigma kurallarıyla eşlenir (`rules/sigma/`); eşleme uygulama aşamasında.

#### 14.8 Log redaksiyonu (LOG-02)

- **Uygulama:** Yapılandırılmış logger; yasaklı alan adları (`authorization`, `cookie`, `set-cookie`, `password`, `token`, `code`, `otp`, `iban`, `email`, `phone`, `lat`, `lon`, `displayName`, `freeText`) otomatik maskelenir. İstek/yanıt gövdesi loglanmaz. Doğrulama hatalarında yalnız alan adı ve hata kodu.
- **Yol maskeleme:** `/j/{token}` → `/j/***`, `/r/{token}` → `/r/***`, `/v1/invites/{token}` → `/v1/invites/***`. Aynı kural CDN/WAF ve LB log ayarlarında.
- **Collector:** İkinci savunma hattı olarak desen tabanlı redaksiyon (e-posta, TR IBAN, telefon, JWT, 32+ karakter base64url).
- **Test:** CI'da sentetik veriyle uçtan uca istek; log çıktısında yasaklı desen aranır.

#### 14.9 Yedekleme ve geri dönüş

| Konu | Karar |
| --- | --- |
| PostgreSQL | Yönetilen PITR (WAL arşivleme aralığı ≤ 15 dk olmalı; sağlayıcıda doğrulanacak) → RPO 15 dk (NFR-03). Günlük anlık görüntü, 35 gün (NFR-10). Türkiye'de. |
| Nesne deposu | `media`, `evidence`: sürümleme (versioning) + silme koruması (sağlayıcıda nesne kilidi varsa); `exports`, `quarantine`: yedeklenmez (geçici). |
| Redis | Yedeklenmez (önbellek + kuyruk). Olaylar outbox sayesinde Postgres'te. Gecikmeli işler kaybolursa başlangıçta "zamanlayıcı mutabakatı" işi açık oylama ve plan durumlarından yeniden kurar. `poll-close` GRP-06'da dakikalık süpürme olarak uygulandı; Redis kaybında durum veritabanındadır, yeniden kurulacak iş yoktur. |
| Valhalla karoları, PMTiles | Yeniden üretilebilir artefakt; son 2 sürüm saklanır. |
| Sırlar | Sır yöneticisinin kendi yedek/sürüm mekanizması; KMS anahtarları silinmeye karşı korumalı (silme bekleme süresi). |
| Erişim | Yedekler ayrı kimlik bilgileriyle; uygulama rolleri yedeklere erişemez. |
| Test | Haftalık otomatik geri yükleme + duman testi (`backup-verify`); üç ayda bir RTO tatbikatı (hedef 4 saat). Kapalı beta yayın kapısı: tatbikat yapılmış ve RTO ölçülmüş olmalı (PRD §14). |

**Uygulama notu (P-10, 17.12.2026).** Araç `packages/db/src/backup.ts`. Ayrıntılar ve runbook: [55-runbook.md](55-runbook.md).

- **Yedek:** `backup_agent` rolüyle tutarlı anlık görüntüden mantıksal yedek alınır. Satır sayıları aynı anlık görüntüde ölçülür. Dosya AES-256-GCM ile şifrelenir ve sırsız bir manifest yazılır.
- **`backup-verify`:** yedek ayrı `travel_restore` veritabanına yüklenir; uygulama rollerinin bu veritabanına CONNECT'i yoktur. Şunlar karşılaştırılır:
  - migration sürümü ve sağlama toplamları;
  - satır sayıları ve RLS;
  - uygulama rollerinin yetkileri;
  - masraf dengesi.
- **Sır sınırı (D2-03, 17.12.2026; KEY-02, LOG-02):** `pg_dump` ve `pg_restore` parolayı komut satırında (süreç listesi) ya da ortamda görmez. Parola işe özgü geçici dizinde 0600 izinli `PGPASSFILE` ile verilir, `--dbname` parolasız adresi taşır. Çocuk süreç yalnız izin listesindeki değişkenleri alır (`PATH`, dil, saat dilimi, `PGSSL*`); `BACKUP_KEY`, `DATABASE_URL_*` ve `PGPASSWORD` geçmez. Hata metninde adresteki kimlik bilgisi ve parola maskelenir. Test: `packages/db/test/backup-secrets.unit.test.ts` (sahte `pg_dump` argümanı, ortamı ve dosyayı kaydeder; işaretçi parola yalnız 0600 dosyada).
- **Geri yükleme sonrası sertleştirme (`post-restore`):**
  - oturumlar, mobil yenileme aileleri ve cihaz bağlama kodları iptal edilir;
  - açık giriş kodları silinir;
  - gizli e-postalar sona erdirilir (KEY-05).
- **Silmeler (DAT-05, kısmen):** hedef zamandan sonra tamamlanan silmeleri `account-purge` işi yeniden yapar. Hedef zamandan sonra istenen silmeler için dış olay deposu P-03'ü bekliyor.
- **Resmî uyarıda kaldırma:** A-06 Bildirim kuyruğunda yazı kaydedilir ve tesisler tek ya da toplu kaldırılır (ADM-06 AC2, 24.12.2026). Panel açılamazsa `place-takedown` operatör komutu yedek yoldur ([55-runbook.md](55-runbook.md) §2).

### Açık soru
- RLS bağlamı işlem başına kurulduğu için ([41-data-model.md](41-data-model.md) VM-07) bağlantı havuzlayıcısı işlem modunda çalışabilir; seçilen yönetilen PostgreSQL'in havuzlayıcısıyla bu davranış yük testinde doğrulanmalı.
- Güvenlik olaylarında tam IP'nin 1 yıl saklanması orantılı mı? **[HUKUK-UZMAN]**
- E-posta sağlayıcısının bounce webhook'u kullanılacak mı (EXT-04 durumunu belirler)?

---

## 15. Tehdit modeli (STRIDE, hafif)

### Doğrulanmış
- Yüzeylerin iş kuralları PRD'de: davet linki (GRP-02), misafir oturumu (GRP-03, SES-01), masraf defteri (LED-01…05), admin (§10), AI (§9), dış yönlendirme (OUT-02, PLC-03), fotoğraf yükleme (ADM-03) ([30-prd.md](30-prd.md)).
- Kontrol tanımları red-team kataloğundan (§14.1).

### Varsayım
- Saldırgan profilleri: (1) internetten otomatik tarayıcı, (2) davet linkini ele geçiren yabancı, (3) plandaki kötü niyetli üye/misafir, (4) kimlik avına uğramış iç ekip üyesi, (5) tedarik zinciri (bağımlılık, CI eylemi), (6) prompt injection içeren içerik (tesis açıklaması, kullanıcı metni).
- "Kalan risk" nitel bir değerlendirmedir (Düşük / Orta / Yüksek); olasılık ve etki ölçülmedi.

### Öneri

**S** = kimlik sahteciliği, **T** = kurcalama, **R** = inkâr, **I** = bilgi ifşası, **D** = hizmet engelleme, **E** = yetki yükseltme.

| Yüzey | STRIDE | Tehdit | Kontrol (kimlik) | Kalan risk |
| --- | --- | --- | --- | --- |
| **Davet linki** | S | Link WhatsApp dışına yayılır; yabancı plana katılır | Süre (14/60 gün), kullanım sınırı, iptal ve yenileme; organizatör üye çıkarabilir (AUT-03, SES-04) | Orta: link bir taşıyıcı sırdır; yayılırsa iptale kadar katılım mümkün |
| | I | Önizleme ve OG kartı üye adlarını, sayısını ya da konumu sızdırır | Önizlemede yalnız plan adı, tarih aralığı, bölge (GRP-02 AC5); OG URL'inde token olmaması önerisi (§6.2; sözleşmede şu an token var); `noindex` | Düşük |
| | I | Token loglardan, Referer'dan, CDN önbelleğinden sızar | Yol maskeleme (LOG-02); `Referrer-Policy: no-referrer`; `/j/*` önbelleksiz | Düşük |
| | D | Token tahmini ya da toplu katılım denemesi | ≥ 128 bit token; IP × plan ve token başına kota; CAPTCHA (RES-01, AUT-02, AUT-05) | Düşük |
| | E | Davet token'ı başka amaçla (giriş, başka plan) kullanılır | Amaç ayrımı; token yalnız `join` için (AUT-03, TOK-02) | Düşük |
| **Misafir oturumu** | S | Misafir çerezi çalınıp başka cihazda kullanılır | HttpOnly, Secure, `__Host-`; CSP ile XSS'e karşı (SES-01, WEB-01) | Orta: çalınan çerez 30 gün geçerli; organizatör üyeyi çıkararak iptal edebilir |
| | E | Misafir başka planın kimliğini dener (BOLA) | Oturum tek plana bağlı; her istekte `tripId + memberId` kapsamı; başka plan → 404 (AZ-01, AZ-04) | Düşük |
| | E | Misafir organizatör işlemlerini dener (BFLA) | `TripPolicy` rol + durum kontrolü (AZ-01, BUS-01) | Düşük |
| | R | Misafir oy/harcama değişikliğini inkâr eder | Değişiklik geçmişi (kim, ne zaman, önceki değer) (LED-01 AC5) | Düşük |
| | T | Misafir aynı kişiyi iki kez ekleyip oyları şişirir | Cihaz çerezine dönüş; organizatör birleştirmesi; kota (GRP-03 AC4, §6.5) | Orta: farklı cihazlardan çift katılım teknik olarak engellenemez |
| **Masraf defteri** | T | Başka üyenin harcaması ya da bölüşümü değiştirilir | Rol + sahiplik kontrolü; `version` (AZ-01, BUS-02) | Düşük |
| | T | Aynı harcama iki kez eklenir (çift tıklama, ağ tekrarı) | `Idempotency-Key` + gövde özeti (BUS-02) | Düşük |
| | T | Kuruş yuvarlaması ya da bölüşüm hilesiyle net toplam bozulur | Deterministik dağıtım; Σnet = 0 değişmez testi; `exact` toplam eşitliği (LED-01 AC3, NFR-16) | Düşük |
| | I | IBAN, borcu olmayan üyeye ya da loglara sızar | Zarf şifreleme; yalnız borçluya; listede maske; loglarda yasaklı alan (KEY-02, API-02, LOG-02) | Düşük |
| | R | "Gönderdim / Aldım" inkârı | Durum geçmişi ve zaman damgası; platform transferi doğrulamaz (LED-03 AC2) | Orta: platform gerçek transferi göremez (tasarım gereği, İL-03) |
| | E | Defter "ödeme" hizmeti izlenimi yaratır (hukuki) | Arayüz dili kuralları; ödeme başlatma yok (İL-03) | Orta **[HUKUK-UZMAN]** (S-04) |
| **Admin paneli** | S | İç ekip üyesinin kimlik bilgisi oltalanır | IdP + MFA (tercihen passkey); zero-trust cihaz politikası (AUT-01) | Orta: oltalamaya dayanıklı faktör zorunlu tutulmazsa |
| | E | Editör kendi taslağını yayına alır | Dört göz API + DB kısıtı (BUS-01) | Düşük |
| | E | Admin kendine ya da başkasına yetkisiz rol verir | Kendine rol yok; ikinci admin onayı; denetim + alarm (AZ-05) | Düşük |
| | I | Destek rolü kişisel veriyi toplu görür ya da dışa aktarır | Maskeli görünümler; maskesiz görünüm gerekçe + denetim; destekte dışa aktarma yok (ADM-08, API-02) | Orta: içeriden tehdit |
| | R | Admin işlemi inkâr edilir | Değiştirilemez denetim kaydı (yalnız INSERT), 2 yıl (LOG-01) | Düşük |
| | D | Admin paneline internetten saldırı | Public DNS yok; yalnız zero-trust (NET-02, İL-12) | Düşük |
| **AI ayrıştırma** | T | Prompt injection ile model yetkisiz araç çağırır ya da veri çıkarır | `ai` DB'siz; salt okunur, bağlamla sınırlı araçlar; çıktı şema doğrulaması; arama kullanıcı onayıyla (AI-01, INP-01) | Düşük |
| | I | Kullanıcı metnindeki kişisel/sağlık verisi LLM sağlayıcısına gider | Maskeleme; özel nitelikli veri yapılandırılmaz ve saklanmaz (İL-10, AI-01 AC3, AC4) | Orta: maskeleme kusursuz değil **[HUKUK-UZMAN]** (S-03) |
| | I | Anlatım uydurma fiyat/belge no üretir | Sayı doğrulayıcısı; eşleşmezse şablon metin (AI-02, İL-08) | Düşük |
| | D | Maliyet saldırısı (çok sayıda uzun istek) | Kullanıcı + global bütçe; rezervasyonlu defter; girdi/çıktı sınırı; kota (AI-03, RES-01) | Düşük |
| | T | Anlatım XSS taşır | Düz metin render; CSP (AI-02, WEB-01) | Düşük |
| **Dış yönlendirme** | T | Açık yönlendirme ile oltalama (`/r?url=`) | Hedef yalnız kayıtlı `OutboundLink`; token HMAC imzalı (EXT-01) | Düşük |
| | I | Yönlendirmede Referer ile kullanıcı/plan bilgisi partnere gider | `Referrer-Policy: no-referrer`; URL'de kişisel veri yok (PLC-03 AC2) | Düşük |
| | T | Partner alan adı ele geçirilir ya da tesis sitesi zararlıya dönüşür | İzinli alan adı listesi; tazelik taraması (iletişim kanalı 180 gün, Ek A.6); bildirim kuyruğu | Orta: üçüncü taraf siteyi kontrol edemeyiz |
| | R | Tıklama sayısı şişirilir (affiliate dolandırıcılığı izlenimi) | Kota; bot filtresi; analitikte anonim toplam | Düşük |
| **Fotoğraf yükleme** | T | Zararlı dosya (polyglot, SVG, aşırı büyük görsel) | Yalnız JPEG/PNG/WebP; imza + MIME + uzantı; yeniden kodlama; boyut ve piksel sınırı (FIL-01, FIL-02) | Düşük |
| | I | EXIF konum verisi yayınlanır | Yeniden kodlamada EXIF silinir (ADM-03 AC2) | Düşük |
| | E | Görsel çözücü açığıyla işçi ele geçirilir | Ayrı, ağsız, düşük yetkili alt süreç; kaynak sınırları; gizli erişimi yok (FIL-02, OPS-03) | Orta: çözücü kütüphanelerinde sıfırıncı gün |
| | I | Kanıt görüntüsü yetkisiz kişiye açılır | Ayrı `evidence` bucket; kısa ömürlü imzalı URL; yalnız doğrulayıcı ve admin (FIL-04) | Düşük |
| | R | Kullanım hakkı olmayan fotoğraf yayınlanır | Hak kaydı zorunlu (ADM-03 AC3); bildirim kuyruğu | Orta **[HUKUK-UZMAN]** |

### Açık soru
- Davet linkine isteğe bağlı ikinci faktör (ör. organizatörün paylaştığı 4 haneli kod) eklenmeli mi? Güvenliği artırır, ama "tek linkle katılım" (H-3) deneyimini bozar.
- Admin için oltalamaya dayanıklı faktör (passkey/güvenlik anahtarı) zorunlu mu, tercih mi?

---

## 16. Gözlemlenebilirlik

### Doğrulanmış
- OpenTelemetry CNCF'de "Graduated"; JS ve Python SDK'larında traces ve metrics "Stable", logs "Development" ([CNCF](https://www.cncf.io/projects/opentelemetry/), [OTel diller](https://opentelemetry.io/docs/languages/), erişim: 11.12.2026).
- NFR-14: OTel ile iz, metrik, log; her istekte `requestId`; yapılandırılmış güvenlik olayları; logda sır ve kişisel veri yok; SLO panoları ve alarm. NFR-03: aylık %99,5, RPO 15 dk, RTO 4 saat ([30-prd.md](30-prd.md) §12).
- PRD koruma metrikleri: belgesi doğrulanmamış yayınlanmış konaklama = 0; 24 saat kaldırma SLA ihlali = 0; tazelik SLA içindeki yayın oranı ≥ %95; AI anlatım reddi ≤ %5 ([30-prd.md](30-prd.md) §13).

### Varsayım
- Gözlemlenebilirlik arka ucu kişisel veri içermeyecek şekilde tasarlansa da loglarda dolaylı kişisel veri (IP, takma kimlik) bulunur; bu yüzden Türkiye'de barındırılması varsayıldı (MP-12).

### Öneri

#### 16.1 Yapı

- **Enstrümantasyon:** `web`, `api`, `api-admin`, `worker` (Node OTel SDK), `ai` (Python OTel SDK). Otomatik HTTP, PostgreSQL, Redis enstrümantasyonu + elle span'lar (Radar aşamaları, Valhalla, hava, LLM).
- **Bağlam yayılımı:** W3C `traceparent`; tarayıcı → `web` → `api` → `ai`; outbox olayına `traceparent` yazılır ve BullMQ işi aynı izi sürdürür (§4.3).
- **Collector:** `otel-collector` Z4'te; işlemciler: öznitelik redaksiyonu (LOG-02 ikinci hat), kuyruk sonu örnekleme (hata ve yavaş isteklerin %100'ü, diğerlerinin %10'u), toplu gönderim.
- **Loglar:** OTel logs sinyali Development olduğu için uygulamalar yapılandırılmış JSON log üretir (trace ve span kimliğiyle); collector dosya/stdout'tan toplar.
- **Arka uç:** Türkiye'de kendi barındırdığımız açık kaynak bir iz/metrik/log yığını (lisansı seçimde doğrulanacak), `int-1` ya da ayrı küçük VM'de. Erişim yalnız zero-trust. SaaS seçilirse yalnız kişisel verisiz metrikler gönderilir **[HUKUK-UZMAN]**.
- **Saklama:** Loglar 30 gün, izler 7 gün, metrikler 13 ay (toplu), güvenlik olayları 1 yıl, denetim kaydı 2 yıl (Postgres'te).

#### 16.2 Log alanları

| Alan | Açıklama |
| --- | --- |
| `ts`, `level`, `service`, `env`, `version` | Zaman (UTC), düzey, servis, ortam, imaj özeti |
| `requestId`, `traceId`, `spanId` | Korelasyon; `requestId` yanıtta ve problem+json'da döner |
| `route`, `method`, `status`, `durationMs` | Rota **şablonu** (`/v1/trips/{tripId}`), ham yol değil |
| `actorKind`, `actorRef` | `user` / `guest` / `admin` / `service` / `anonymous`; `actorRef` = HMAC-SHA-256(gerçek kimlik, log anahtarı); destek ekibi bir kullanıcı için aynı değeri hesaplayıp arayabilir |
| `tripRef` | Plan kimliğinin HMAC'i (ham UUID değil) |
| `errorCode`, `problemType` | Hata sınıfı; yığın izi yalnız iç log deposunda, kişisel veri temizlenmiş |
| `clientIpTrunc` | Kısaltılmış IP (IPv4 /24, IPv6 /48); tam IP yalnız güvenlik olayında |
| `degraded` | `routing=approximate`, `weather=unavailable` gibi bozulma bayrakları |

**Yasak alanlar:** e-posta, telefon, IBAN, görünen ad, serbest metin (plan adı, açıklama, AI metni), koordinat, token, çerez, `Authorization` (§14.8).

#### 16.3 SLO'lar

| SLO | Ölçüm | Hedef (aylık) | Kaynak |
| --- | --- | --- | --- |
| İstemci API erişilebilirliği | `/v1` isteklerinde 5xx olmayan oran (429 ve 4xx hariç) | %99,5 (hata bütçesi ≈ 3,6 saat) | NFR-03 |
| Radar gecikmesi | `POST /v1/radar/searches` p95 | ≤ 2,0 sn (önbellek isabeti), ≤ 4,0 sn (ıska) | NFR-01 |
| Tesis sayfası | Sunucu yanıtı p95 | ≤ 500 ms | NFR-01 |
| Grup planı sayfası | p95 | ≤ 800 ms | NFR-01 |
| AI ayrıştırma | p95 (yalnız AI açıkken) | ≤ 3 sn | NFR-01 |
| Anlatım ilk token | p95 | ≤ 2 sn | NFR-01 |
| OTP e-postası teslimi | İstekten sağlayıcı kabulüne | %99'u ≤ 60 sn (öneri) | ACC-01 |
| Olay işleme | Outbox olayının yayımlanma gecikmesi | %99'u ≤ 60 sn (öneri) | §12.1 |
| Veri koruma metriği | Belgesiz yayınlanmış konaklama | 0 (sürekli) | PRD §13 |
| Kaldırma SLA'sı | Resmî uyarıda 24 saat | 0 ihlal | ADM-06 |

#### 16.4 Alarm listesi

| Alarm | Koşul (başlangıç değeri) | Önem | Hedef |
| --- | --- | --- | --- |
| SLO hızlı yanma | 1 saatte hata bütçesinin %2'si | Kritik | Nöbetçi |
| SLO yavaş yanma | 6 saatte %5 | Yüksek | Nöbetçi |
| Radar p95 aşımı | 15 dk boyunca > 4 sn | Yüksek | Nöbetçi |
| Belgesiz yayın | Sürekli sorgu (`published` + belge `verified` değil ya da süresi geçmiş) > 0 | Kritik | Ops + admin |
| Resmî uyarı SLA | 12. saat uyarı, 20. saat alarm | Yüksek / Kritik | Moderatör + admin |
| Tazelik oranı | SLA içi yayın oranı < %95 | Uyarı | Ops |
| Outbox yaşı | En eski yayımlanmamış olay > 5 dk | Yüksek | Nöbetçi |
| Başarısız iş | `email-send` (OTP) başarısız > 0; diğer kuyruklarda > 10/saat | Yüksek | Nöbetçi |
| Valhalla bozulması | `routingStatus=approximate` oranı > %5 (15 dk) | Uyarı | Nöbetçi |
| Hava bozulması | `weatherStatus=unavailable` oranı > %20 (30 dk) | Uyarı | Nöbetçi |
| AI global bütçe | %80 kullanıldı / tükendi | Uyarı / Yüksek | Ürün + nöbetçi |
| AI anlatım reddi | > %5 (günlük) | Yüksek → anlatım bayrakla kapatılır | Ürün |
| AI defter mutabakatı | `unknown` kayıt > 10 ya da sağlayıcı farkı > %5 | Uyarı | Nöbetçi |
| PostgreSQL | Bağlantı > %80; disk > %80; kopya gecikmesi > 60 sn; yedek başarısız | Yüksek | Nöbetçi |
| Redis | Kuyruk veritabanında tahliye > 0; bellek > %80 | Yüksek | Nöbetçi |
| Sertifika | Bitişe < 21 gün | Uyarı | Nöbetçi |
| Geri yükleme testi | `backup-verify` başarısız | Yüksek | Nöbetçi |
| Güvenlik olayları | §14.7'de "her olay" ya da "artış" işaretliler | Olaya göre | Güvenlik sorumlusu |
| CSP ihlali | Ani artış | Uyarı | Nöbetçi |
| Başlangıç reddi | `config.startup_refused` | Kritik | Nöbetçi |

#### 16.5 Panolar

| Pano | İçerik |
| --- | --- |
| SLO özeti | Erişilebilirlik, gecikme SLO'ları, hata bütçesi |
| Radar | Aşama bazlı süre (aday, matris, hava, skor), önbellek isabet oranları, bozulma oranları, boş sonuç oranı (PRD §13 ≤ %10) |
| Bağımlılıklar | Valhalla, hava, LLM, e-posta, push, CAPTCHA: gecikme, hata, devre kesici durumu |
| Kuyruklar | Kuyruk başına derinlik, en eski iş yaşı, başarısız/ölü iş, işleme süresi; outbox yaşı |
| Veri kalitesi ve koruma | Belgesiz yayın (0), tazelik SLA oranı, 150./180. gün yaklaşanlar, açık bildirimler ve SLA |
| AI | Günlük harcama / bütçe (kullanıcı ve global), çağrı başı maliyet, red oranı, gecikme, `unknown` defter kayıtları |
| Güvenlik | Giriş başarısızlıkları, kota aşımları, yetki retleri, admin işlemleri, refresh tekrar kullanımı |
| Altyapı | VM CPU/bellek, konteyner yeniden başlatma, DB, Redis, nesne deposu |
| Ürün (rızaya bağlı toplu) | North Star ve PRD §13 hunisi; sunucu tarafı toplu sayaçlar, kişisel veri yok |

#### 16.6 Analitik

- Kapalı betada üçüncü taraf analitik SDK'sı kullanılmaz. PRD olay sözlüğü (§13) sunucu tarafında `platform.analytics_event` tablosuna yazılır; analitik rızası yoksa yalnız kullanıcıya bağlanmayan toplam sayaçlar artar (PRD §13). Böylece yurt dışı aktarım ve çerez bandı karmaşıklığı azalır. PRD §13'teki "kendi barındırdığımız mı, SaaS mı" sorusuna öneri: kapalı betada kendi tablomuz, açık betada yeniden değerlendirme.
- **Uygulama notu (17.12.2026, PLT-01):** Kendi tablomuz uygulandı (`platform.analytics_counter`, `platform.analytics_event`; 41 §12.4 notu). Olay satırında kullanıcı ve plan kimliği yok; api'de pepper'lı HMAC ile üretilen takma kimlikler var. Rıza geri alma ve hesap silme talebi satırları siler. Saklama: olay 13 ay, sayaç 25 ay (`analytics-retention`, günlük).

- **Uygulama notu (17.12.2026, P-08):** OpenTelemetry SDK paketleri için indirme onayı henüz yok; bu yüzden ilk dilim **yeni bağımlılık eklemeden** yazıldı. Collector bağlandığında SDK'ya geçiş, aşağıdaki sözleşmeyi değiştirmez.
  - **İz bağlamı:** W3C `traceparent` sürüm 00 ([w3.org/TR/trace-context](https://www.w3.org/TR/trace-context/), erişim: 17.12.2026). Her gelen istek yeni kök iz açar; internetten gelen `traceparent` ve `X-Request-Id` yok sayılır (43-api §12). İz `api` → `ai` (iç çağrıda `traceparent` başlığı, yeni span) ve `api` → outbox → röle → kuyruk → `worker` hattında sürer: olayın `metadata` alanında `requestId` ile `traceparent`, iş gövdesinde ayrı `_traceparent` alanı. İşleyici bu alanı görmez; biçimi tutmayan iz atılır, iş yeni kök izle çalışır. İzsiz iş (zamanlanmış görev) de yeni kök iz açar. ai, kimliği doğrulanmamış istekte gelen izi loga yazmaz (korelasyon sahteciliği; LOG-01).
  - **JSON log:** `LOG_FORMAT=json|pretty`; staging ve prod'da varsayılan `json`, `pretty` başlatmayı reddeder. Satır alanları: `ts`, `level`, `service`, `env`, `context`, `requestId`, `traceId`, `spanId` ve olay alanları. Bu alanları olay ezemez; olay alanları ikinci hat maskelemeden geçer (LOG-02). JSON kipte her istekte `http.request` satırı yazılır: yöntem, rota şablonu, durum ve süre. Ham yol yazılmaz; davet token'ı yolda taşınır. Güvenlik olaylarında da `traceId` var. `version`, `actorKind`/`actorRef`, `tripRef` ve `clientIpTrunc` alanları henüz yok.
  - **Metrikler:** Prometheus metin biçimi 0.0.4 ([prometheus.io exposition formats](https://prometheus.io/docs/instrumenting/exposition_formats/), erişim: 17.12.2026). Yalnız iç sağlık portunda `GET /metrics` (api ve worker); genel portta 404. Metrikler:
    - HTTP: `http_server_requests_total{method,route,code}`, `http_server_request_duration_seconds{method,route,status_class}` ve `http_server_aborted_total`. Eşleşmeyen yol `route="unmatched"` olarak yazılır.
    - Kuyruk: `worker_jobs_total{queue,outcome}`, `worker_job_duration_seconds`, `outbox_published_total{event_type,queue}`, `outbox_oldest_unpublished_seconds` (§16.4 outbox yaşı alarmı).
    - AI: `ai_calls_total{purpose,status}`, `ai_tokens_total{purpose,kind}`, `ai_budget_denied_total{purpose,reason}` (§16.4 AI reddi ve bütçe alarmları).
    - Süreç: bellek, heap ve çalışma süresi.
    - Etiketlerde kimlik, ham yol ve kişisel veri yok. Metrik başına en çok 2000 seri tutulur; aşan seri yazılmaz ve `metrics_series_dropped_total` artar (RES-01).
  - **Bekleyenler:**
    - OTel SDK ve OTLP dışa aktarımı (paket onayı);
    - span tabanlı iz deposu ve örnekleme (collector);
    - PostgreSQL ve Redis otomatik enstrümantasyonu;
    - ai servisinde metrik;
    - panolar ve alarm kuralları (barındırma, P-03).

### Açık soru
- Gözlemlenebilirlik arka ucunu kendimiz işletmek 1 geliştirici için yük; yönetilen bir Türkiye seçeneği var mı? (Doğrulanmadı.)
- `actorRef` HMAC'inin log anahtarı döndürüldüğünde eski loglarda kullanıcı araması zorlaşır; rotasyon politikası ne olmalı?

---

## 17. CI/CD

### Doğrulanmış
- GitHub Actions dahil kullanım kotası 2026'da dolar kredisi olarak fiyatlanıyor; GitHub'ın barındırdığı koşucular private repolarda bu krediyi tüketiyor (§3'teki kaynak, erişim: 11.12.2026). Rakam bu dokümanda tekrar edilmez; maliyet [51-financials.md](51-financials.md)'de.
- Trivy dağıtım kanalı 2026'da tedarik zinciri saldırısına uğradı (GHSA kaydı, §3). Güvenlik tarayıcıları da sürüm sabitleme ve imza doğrulamasıyla kullanılmalı.
- Semgrep kural lisansı değişti; topluluk kuralları ticari kullanım koşullarıyla dağıtılıyor (§3). Red-team deposunun kendi semgrep kuralları (`rules/semgrep/`) kullanıcının kendi kurallarıdır.
- OPS-04: kilit dosyaları, SBOM, imaj imzası ve dağıtımda imza doğrulaması P0 (`redteam controls OPS-04 --full`, erişim: 11.12.2026).

### Varsayım
- Tek repo (monorepo), `main` dalı korumalı, PR zorunlu. Tek geliştiricide "ikinci gözden geçiren" yoktur; bunun yerine otomatik kapılar ve ertesi gün kendi kendine inceleme listesi.

### Öneri

#### 17.1 Hat aşamaları

| # | Aşama | Ne yapar | Kapı (başarısızsa) | Kontrol |
| --- | --- | --- | --- | --- |
| 1 | Kurulum | Kilit dosyasından kurulum (`--frozen-lockfile` / `uv sync --locked`); önbellek | Kilit dosyası güncel değilse dur | OPS-04 |
| 2 | Biçim + lint | ESLint (modül sınırları, `dangerouslySetInnerHTML` yasağı, `no-floating-promises`), Ruff | Dur | WEB-01, §4.4 |
| 3 | Tip kontrolü | `tsc --noEmit` (strict), mypy/pyright (`ai`) | Dur | — |
| 4 | Modül sınırları | Bağımlılık grafiği kuralları (§4.4): yasak import, döngü, başka modülün şemasına SQL | Dur | ARC-04 |
| 5 | Birim testleri | Skor fonksiyonu, kuruş dağıtımı (Σnet = 0 özellik tabanlı test), durum makineleri, normalizasyon (PRS-01), maliyet tahmini | Dur; kapsama raporu | NFR-16, BUS-01 |
| 6 | Entegrasyon testleri | Geçici PostgreSQL (PostGIS, pgvector, pg_trgm) + Redis; migration'lar sıfırdan uygulanır; repo testleri; outbox → kuyruk | Dur | BUS-02, BUS-05 |
| 7 | Sözleşme testi | **Rota ↔ spec:** uygulamanın gerçek rota tablosu dökülür ve `43-openapi.yaml` / `43-openapi-admin.yaml` ile karşılaştırılır; fazla ya da eksik rota = hata. Yanıt şeması testi: örnek isteklerin yanıtları spec'e karşı doğrulanır (fazla alan = hata, API-02). Kimliksiz rota allowlist'i (§8.9) | Dur | API-01, API-02, INP-01 |
| 8 | P0 güvenlik testleri | DVT senaryolarından türetilen olumlu + olumsuz testler (BOLA, BFLA, CSRF, oturum iptali, refresh tekrar kullanımı, CAPTCHA tekrar kullanımı, dört göz, yarış, Idempotency-Key, başlangıç reddi, log redaksiyonu). Her testte HTTP kodu + yanıt + DB/kuyruk yan etkisi birlikte | Dur | §14.1 |
| 9 | SAST | semgrep: red-team kuralları + projeye özel kurallar (ham SQL birleştirme, `eval`, `child_process`, doğrulanmamış JWT çözme) | Yüksek bulguda dur | INP-02 |
| 10 | Gizli tarama | Commit ve diff'te sır deseni taraması | Dur | KEY-02 |
| 11 | Bağımlılık taraması | Bilinen açık taraması (npm, PyPI, işletim sistemi paketleri); bulgular `redteam prioritize` ile KEV → EPSS → CVSS sırasına konur | KEV'de olan ya da kritik + istismar edilebilir bulguda dur; diğerleri istisna kaydıyla | OPS-04 |
| 12 | Lisans denetimi | Bağımlılık lisans listesi; AGPL/SSPL/GPL (ağ üzerinden sunulan) uyarısı | Yeni yasaklı lisansta dur | §3 |
| 13 | Migration kontrolü | Geri uyumluluk denetimi (genişlet/daralt); kilit süresi riskli işlemler (büyük tabloda `NOT NULL` ekleme, indeks `CONCURRENTLY` değil) uyarısı; `app_api` rolünün DDL'siz çalıştığı test | Dur | DAT-04 |
| 14 | İmaj derleme | Çok aşamalı derleme; sabit sürümlü temel imaj (özetle); non-root; salt okunur kök FS'e uygun; `prod` profili (Swagger ve debug modülleri derlemeye girmez) | Dur | OPS-01, OPS-03 |
| 15 | SBOM + imza | İmaj başına SBOM (SPDX ya da CycloneDX); imaj imzası (cosign; anahtarsız OIDC ya da KMS anahtarı); kaynak kanıtı (provenance) | Dur | OPS-04 |
| 16 | Yük testi (gecelik) | Radar, plan sayfası, katılım akışı; NFR-01 bütçeleri (§13.4) | Gerilemede uyarı | NFR-01 |
| 17 | Mobil | EAS derlemesi; mağaza öncesi sürüm numarası ve asgari desteklenen sürüm (`client-version-unsupported`, §8.2) uyumu | Dur | §8.2 |

**Uygulama notu (17.12.2026, P-02):** Aşama 9–13 ve aşama 15'in SBOM parçası `security` işinde çalışır (`.github/workflows/ci.yml`). Kapılar `tools/ci-gates`'te, yeni bağımlılık yoktur. Bulgu çıktısı eşleşen değeri yazmaz: dosya, satır, kural ve parmak izi verir (CI logu herkese açık). İstisnalar gerekçeli ve süreli tutulur (en çok 180 gün; `tools/ci-gates/*.json`).
- **Aşama 9, SAST:** Projeye özel, satır tabanlı kurallar:
  - kod çalıştırma (`eval`, `new Function`, Python `eval`/`exec`);
  - ham SQL'e değişken birleştirme (`sql.raw`, pg `query` şablonu);
  - uygulama kodunda süreç başlatma;
  - TLS doğrulamasını kapatma ve `alg: none`;
  - `innerHTML`, zayıf özet ve güvenlik dışı rastgelelik;
  - yönlendirme;
  - Python'da kabuk, `pickle` ve `yaml.load`.

  Bastırma gerekçe ister (`sast-ignore: <kural> <gerekçe>`). semgrep motoru ve red-team kuralları araç onayından sonra eklenir; red-team deposu özel olduğu için herkese açık CI onu okuyamaz.

  Bastırma kaydı (D2-07, 17.12.2026): her bastırma `tools/ci-gates/sast-exceptions.json`'da `kural@dosya` anahtarı, dosyadaki adet, gerekçe, inceleyen (rol ya da süreç; kişi adı değil) ve en çok 180 günlük bitiş tarihiyle kayıtlıdır. Kayıtsız, süresi geçmiş ya da adedi aşan bastırma kapıyı durdurur; kullanılmayan kayıt uyarı verir. Bu kurallar satır tabanlı, projeye özel bir denetimdir; veri akışı izleyen bir SAST motorunun yerini tutmaz. Bu yüzden INP-02 Doğrulanacak'tır. Öneri: CodeQL (GitHub'ın kendi eylemi; indirme ve eylem onayı gerekir) ya da semgrep, sahip kararıyla.
- **Aşama 9b, veri akışı SAST (INP-02; 18.12.2026):** CodeQL ayrı iş akışında çalışır (`.github/workflows/codeql.yml`): her itme ve PR'da, ayrıca haftalık. Diller TypeScript/JavaScript, Python ve iş akışlarının kendisi (`actions`); derleme yok (`build-mode: none`), sorgu takımı `security-extended`. Motor ve sorgular GitHub çalıştırıcısında iner; yerelde bir şey kurulmaz. Sonuç kod tarama sekmesine yüklenir ve `tools/ci-gates` `codeql` kapısıyla okunur: güvenlik önemi 7.0 ve üstü bulgu işi durdurur, altı uyarıdır. Çıktı yoksa ya da bozuksa kapı düşer. Bastırma `tools/ci-gates/codeql-exceptions.json`'da `<kural> <dosya>` anahtarıyla, gerekçe ve en çok 180 günlük bitişle. Eylemler commit SHA'sıyla sabit; iş yetkisi `contents: read` ve `security-events: write` ([docs.github.com/code-security/code-scanning](https://docs.github.com/en/code-security/code-scanning/creating-an-advanced-setup-for-code-scanning/customizing-your-advanced-setup-for-code-scanning), erişim: 18.12.2026). Satır tabanlı aşama 9 yerinde kalır.
- **Aşama 10, sır taraması:** İzlenen her metin dosyası ve itilen aralıkta eklenen her satır taranır, yani sonradan silinen sır da yakalanır. Biçimi belli anahtarlar testte de aranır: özel anahtar, AWS, GitHub, Slack, Stripe canlı, Anthropic, OpenAI, Google, JWT. Döngü adresi dışında parola içeren URL de aranır. Entropili genel atama kuralı test fikstürlerinde uygulanmaz.
- **Aşama 11, bağımlılık açığı:** `pnpm-lock.yaml` ve `uv.lock`'taki her paket OSV'de sorgulanır ([OSV API](https://google.github.io/osv.dev/api/), erişim: 17.12.2026). Bulunan açık CISA KEV kataloğuyla karşılaştırılır ([KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog), erişim: 17.12.2026). Sıra KEV, kritik, yüksektir. KEV'deki, kritik ya da yüksek (CVSS 3.x ≥ 7,0) açıkta kapı durur. Önem derecesi olmayan açık uyarı olur; aynı açığın PYSEC kopyası düşer. EPSS henüz kullanılmıyor. Giden veri yalnız paket adı ve sürümüdür.
- **Aşama 12, lisans:** Kurulu paketlerin kendi meta verisi okunur (`pnpm licenses`, ai sanal ortamı). AGPL, SSPL, BUSL, GPL (LGPL değil), ticari kullanımı kısıtlayan lisanslar ve bilinmeyen lisans kapıyı durdurur. LGPL ve MPL uyarı verir: ilk koşuda yalnız `sharp`'ın libvips ikilisi ve `certifi` çıktı.
- **Taban commit (D2-06, 17.12.2026):** Sır taraması ve migration değişmezliği itilen aralığa bakar. Taban boş, sıfırlardan oluşan (ilk itme), biçimi bozuk ya da depoda olmayan (zorla itme) bir değerse CI'da kapı sessizce kısalmaz: sır taraması `HEAD`'den ulaşılan bütün geçmişi tarar, migration denetimi bütün geçmişte değiştirilen ya da silinen migration dosyası arar. Değer git'e yalnız onaltılık biçim doğrulandıktan sonra gider. Yerel çalıştırmada aralık denetimi uyarıyla atlanır.
- **Kanıt pilotu (17.12.2026; Codex denetimi 2 önerisi):** Entegrasyon testleri JUnit çıktısı da yazar. `evidence` kapısı `tools/ci-gates/evidence-map.json`'daki kontrollere (AUT-02, BUS-05) eşlenen testlerin bu koşuda, bu commit'te geçtiğini doğrular. Eşlenen test yoksa, atlandıysa ya da düştüyse iş durur. Çıktı (`evidence.json`: commit, koşu kimliği, test adı, dosya, sonuç, süre; hata metni yok) 90 gün CI eseri olarak saklanır, repoya girmez. Pilot tutarsa docs/56'daki her "Geçti" bu yolla kanıtlanır.
- **Aşama 13, migration:** Uygulanmış migration dosyası (taban commit'e göre) değiştirilemez, silinemez. 0048'den sonraki dosyalarda şu kurallar var:
  - var olan tabloya varsayılansız `NOT NULL` sütun hata verir;
  - `DROP`, `TRUNCATE` ve yeniden adlandırma `-- geri-alinamaz: <gerekçe>` ister;
  - migration içinde `GRANT` ya da rol tanımı hata verir, bunlar `grants.sql`'e yazılır;
  - transaction içi indeks ve sütun tipi değişimi uyarı verir.
- **Aşama 15, SBOM:** Kilit dosyalarından CycloneDX 1.6 üretilir ([CycloneDX 1.6](https://cyclonedx.org/docs/1.6/json/), erişim: 17.12.2026). Paket başına purl ve lisans yazılır; belge 90 gün CI çıktısı olarak saklanır.
- **Bekleyenler:**
  - aşama 2–3'te Ruff ve mypy (Python araçları için indirme onayı gerekiyor);
  - aşama 14 imaj derleme ile aşama 15 imaj SBOM'u ve cosign imzası (kayıt defteri ve barındırma, P-03);
  - aşama 16 yük testi;
  - aşama 17 mobil (mobil uygulamayla).

**Uygulama notu (17.12.2026, SEC-1):** P0 çapraz test seti iki katmandan oluşur.

- **Uç matrisi** (`apps/api/test/security-matrix.int.test.ts`, 15 test): Uç listesi spec'ten ve çalışan süreçten okunur (uygulanan 94 uç), yani matris her yeni uçla kendiliğinden büyür. Her ret senaryosundan önce ve sonra uygulama şemalarındaki her tablonun içerik özeti alınır. Yan etki varsa test düşer; yalnız HTTP kodu kanıt sayılmaz.
  - **Kimlik (SES-01):** 71 korunan uç kimliksiz, sahte çerezle ve sahte Bearer'la 401 döner. Çerez ve Bearer birlikte 400 döner. Misafir oturumu 16 hesap ucunda 401 alır.
  - **CSRF (WEB-03):** Durum değiştiren 57 uç beş saldırı biçimiyle denendi: token yok, başka oturumun token'ı, çerezle eşleşmeyen imzalı token, siteler arası Fetch Metadata, yabancı Origin. Hepsi 403 döner ve her ret için bir güvenlik olayı yazılır. Kimlik uçları (OTP, OIDC; 4) yabancı Origin'de ve siteler arası istekte 403 döner.
  - **BOLA ve IDOR (AZ-01, AZ-04):** Plan kapsamlı 49 uç, gerçek alt kaynak kimlikleriyle plan dışı kullanıcıya 404 döner. Okuma uçlarında organizatörle olumlu kontrol yapılır. 15 uçta başka planın alt kaynağı 404 döner. Başka kullanıcının kayıtlı noktası ve cihazı silinemez.
  - **BFLA:** 13 organizatör ucunda kayıtlı üye ve misafir 403 alır.
  - **Idempotency:** Anahtar zorunlu 11 uç anahtarsız istekte 400 döner.
  - **INP-01:** Spec örneklerinden bozuk gövdeler türetilir: bilinmeyen alan, her üst alanda tür değişimi, her zorunlu alanın eksikliği. Her gövdeli uçta 422 döner.
  - **INP-04:** 64 KiB üstü gövde 413 döner. 5000 düzey iç içe dizi ya da nesne ve bozuk JSON 4xx problem+json döner; 500 ve yığın izi yok.
  - **SES-04:** Çıkış yapılan oturum 18 okuma ucunda 401 alır. Aynı kullanıcının diğer oturumu etkilenmez.
  - **LOG-02 ve EXT-01:** Matris boyunca loglara token, CSRF değeri ya da e-posta yazılmaz. Uygulama loopback dışına çıkmaz.
- **Mutasyon denetimi:** Derlenmiş kodda Origin denetimi ve rol kapısı kapatıldığında CSRF ve BFLA testleri düştü. Bu, testlerin boş geçmediğini gösterir. Kod sonra geri alındı.
- **Başlangıç reddi (OPS-01, KEY-01; `startup-rejection.unit`):** Staging ve prod profili sekiz sırrın her biri için şu durumlarda açılmaz: sır eksik, kısa, test değeriyle aynı ya da `local-only-` / `test-only-` önekli. Hata mesajı değeri yazmaz. Ayrıca `RATE_LIMIT_OVERRIDES`, `LOG_FORMAT=pretty`, http origin ve iki amaçta aynı anahtar reddedilir.
  - **Bulgu (düzeltildi):** Reponun örnek dosyalarında herkese açık duran `test-only-` önekli değerler staging ve prod'da kabul ediliyordu. Artık `local-only-` ile aynı kuralla reddedilir (`isPublicExampleValue`).
- **Çıkış envanteri (EXT-01, ARC-01; `egress-inventory.unit`):** `src` altındaki her ağ çağrısı (fetch, veritabanı, Valkey, kuyruk) dosya ve adet olarak envanterde tutulur. Envantere yazılmamış yeni çağrı testi düşürür. Her `fetch` `redirect: 'error'` ve zaman aşımı sinyali taşır. Ham soket, TLS, UDP, WebSocket ve `http.request` kullanılmaz.
- **Kapsam dışı:** CAPTCHA tek kullanımı (sağlayıcı yok, AUT-05), dört göz onayı (admin dilimi). Transfer ve birleştirme isteklerinde çapraz plan kimliği matrise alınmadı; kendi testleri kapsar.

**Eylem güvenliği:** Üçüncü taraf GitHub eylemleri commit SHA'sıyla sabitlenir; `GITHUB_TOKEN` izinleri iş bazında en az yetki (`contents: read` varsayılan); fork PR'larında sırlar yok; bulut erişimi uzun ömürlü anahtar yerine OIDC federasyonuyla (sağlayıcı destekliyorsa; Huawei için doğrulanacak).

#### 17.2 Ortam terfisi

```mermaid
flowchart LR
  PR["PR: aşama 1–15"] --> M["main birleştirme"]
  M --> IMG["İmzalı imaj + SBOM<br/>kayıt defteri (Türkiye)"]
  IMG --> STG["staging: otomatik dağıtım<br/>migration (genişlet) + duman testi + DAST temel taraması"]
  STG --> GATE{"Elle onay<br/>(sürüm notu, P0 durum özeti)"}
  GATE --> PRODM["prod: migration (genişlet)"]
  PRODM --> PRODD["prod: imaj imzası doğrulanır,<br/>kademeli dağıtım (önce 1 kopya)"]
  PRODD --> SMK["Duman testi + SLO izleme 30 dk"]
  SMK -->|sorun| RB["Geri alma"]
  SMK -->|tamam| DONE["Tamam, daralt migration'ı sonraki sürümde"]
```

- **Aynı imaj** staging ve prod'a gider; ortam farkı yalnız yapılandırma ve sırlardadır. Prod'da imza doğrulanmayan imaj başlatılmaz.
- **DAST:** staging'de yalnız kendi alan adlarımıza karşı temel tarama ve `redteam headers` başlık temel çizgisi karşılaştırması. Üçüncü taraf hedef yok.
- **Kapalı beta yayın kapısı:** `redteam report` P0 kapısını hesaplar; her P0 "Geçti" ya da gerekçeli "Uygulanmaz" olmadan prod'a ilk kullanıcı alınmaz (NFR-04).

#### 17.3 Migration stratejisi (genişlet / daralt)

1. **Genişlet:** Yeni sütun/tablo eklenir (nullable ya da varsayılanlı); eski kod çalışmaya devam eder.
2. **Kod:** Yeni kod hem eski hem yeni yapıyı okuyabilir; yazma yeni yapıya.
3. **Veri taşıma:** Gerekirse `worker` işiyle partiler halinde.
4. **Daralt:** Eski yapı bir sonraki sürümde kaldırılır.

- Migration'lar `migrator` rolüyle, dağıtım hattında ayrı bir adım olarak çalışır; uygulama süreçleri başlangıçta migration çalıştırmaz.
- Her migration'ın geri alınabilirliği belirtilir; veri silen migration'lar "geri alınamaz" etiketiyle elle onay ister.

#### 17.4 Geri alma

| Durum | Yöntem | Süre hedefi |
| --- | --- | --- |
| Uygulama hatası | Önceki imaj özetine dönüş (genişlet migration'ı geri uyumlu olduğu için şema geri alınmaz) | ≤ 15 dk |
| Özellik hatası | Bayrakla kapatma (`ai.enabled`, `radar.anonymous.enabled`, `beta.*`) | ≤ 1 dk |
| Veri bozulması | PITR ile ayrı örneğe geri yükleme, etkilenen satırların karşılaştırmalı onarımı | RTO 4 saat |
| Routing verisi hatası | Önceki Valhalla karo sürümüne mavi/yeşil geri dönüş (§10.3) | ≤ 15 dk |
| Mobil | Asgari desteklenen sürüm yükseltilerek eski istemcinin engellenmesi (`400 client-version-unsupported`); sunucu geri uyumlu kalır | — |

### Açık soru
- CI'ı GitHub'ın barındırdığı koşucularda mı çalıştırmalı, yoksa Türkiye'deki kendi koşucumuzda mı? Testler yalnız sentetik veri kullandığı için veri yerleşimi açısından sorun beklenmez; ama imaj kayıt defteri ve dağıtım anahtarları için Türkiye içi koşucu daha temiz olabilir.
- Mobil yayın hattı (EAS) Expo'nun bulut derleme servisini kullanır; imzalama anahtarlarının nerede tutulacağı (EAS mı, kendi sır yöneticimiz mi) kararı gerekir.

---

## 18. Arıza ve bozulma matrisi

### Doğrulanmış
- PRD bozulma kuralları: hava yoksa skor nötr + "Hava verisi alınamadı" (§4.6); AI kapalıysa form ve şablon metin (İL-07, §9); Valhalla yoksa yaklaşık süre etiketiyle (RAD-04 AC4); oturum deposu yoksa yazma reddi ve medya karantinada (ARC-05) ([30-prd.md](30-prd.md)).
- EXC-01: güvenlik yolunda hata = ret (fail-closed) (`redteam controls EXC-01 --full`, erişim: 11.12.2026).

### Varsayım
- Bağımlılık kesintileri genellikle dakikalar–saatler sürer; günler süren kesintide (ör. sağlayıcı bölge kaybı) RTO 4 saat hedefi yönetilen DB'nin geri yükleme süresine bağlıdır ve doğrulanmamıştır.

### Öneri

**Genel ilke:** Okuma ve keşif yolları **açık kalarak bozulur** (fail-soft: etiketli yaklaşık veri). Güvenlik, para ve durum değiştiren yollar **kapanarak bozulur** (fail-closed: net hata, yan etki yok).

| Bileşen | Algılama | Kullanıcıya etkisi | Sistem davranışı | Kapalı kalan (fail-closed) | Kurtarma |
| --- | --- | --- | --- | --- | --- |
| **Valhalla (`routing`)** | Sağlık ucu; arama başına toplam 1,5 sn (§10.2; ilk taslaktaki 800 ms ölçümle hizalandı); devre kesici (5 hata / 30 sn → 60 sn açık; 4xx sayılmaz) | Sonuçlar gelir; süreler "yaklaşık" etiketli | Önbellekte olmayan çiftler için kuş uçuşu × 1,35 / 100 km/sa (§10.2); `routingStatus=approximate`; sert filtre × 1,2 (PRD §4.7; ilk taslaktaki %10 yerine); ön hesaplama işleri bekler | — | Devre yarı açık deneme; ön hesap işi saatte bir yeniden dener |
| **Open-Meteo** | Zaman aşımı 1,5 sn; devre kesici | Hava kartında "Hava verisi alınamadı"; skor nötr | `weatherStatus=unavailable` (≤ 12 saatlik önbellek varsa `available` + tahmin zamanı; kısmi ise `partial`, §11.2); yedek sağlayıcı bayrakla | — | Ön ısıtma işi kesinti bitince tüm hücreleri yeniler |
| **LLM sağlayıcısı** | `ai` zaman aşımı 3,5 sn; hata oranı | Doğal dil kutusu yerine form; anlatım yerine şablon metin | `ai` → `503 ai-unavailable`; `api` formu döner; defter kaydı `unknown` → mutabakat | Bütçe defteri: sonuç bilinmiyorsa en kötü durum maliyeti düşülür | Devre kesici; `ai.enabled` bayrağı |
| **`ai` servisi** | Sağlık ucu; servis JWT hatası | Yukarıdakiyle aynı | Aynı | Servis kimliği doğrulanamazsa çağrı yapılmaz | Yeniden başlatma |
| **E-posta sağlayıcısı** | Gönderim hatası; kuyruk yaşı | OTP gecikir; "Kod gelmedi mi?" yeniden gönderme | `email-send` işleri geri çekilmeyle bekler; OTP süresi geçmişse iş gönderilmeden kapanır | OTP olmadan giriş yok; başka kanala düşüş yok | Kuyruk boşalır; ikinci sağlayıcı (Açık soru) |
| **Push sağlayıcısı** | Hata oranı | Bildirim yalnız uygulama içi ve e-postada | `push-send` sınırlı yeniden deneme, sonra bırakılır | — | — |
| **CAPTCHA sağlayıcısı** | siteverify hatası | CAPTCHA gereken adımda "Şu an doğrulanamıyor, birazdan dene" | CAPTCHA gerekmeyen yol (eşik altı) çalışır | CAPTCHA gerektiren istek reddedilir (doğrulanamayan token kabul edilmez) | — |
| **Nesne deposu (S3)** | Hata oranı | Fotoğraflar görünmeyebilir (CDN önbelleği kısmen örter); OG görseli yerine varsayılan kart | Yükleme reddi; `media-process` ve `og-image-render` işleri bekler; dışa aktarma "hazırlanıyor"da kalır | Karantinadaki dosya hiçbir koşulda sunulmaz | İşler kendiliğinden devam eder |
| **Redis** | Bağlantı hatası; gecikme | Radar daha yavaş (önbellek yok); bazı istekler 503 | **Okuma:** önbelleksiz devam; hız sınırı süreç içi yerel sınırlayıcıyla (daha sıkı değerler). **Kuyruk:** olaylar outbox'ta birikir. **Oturum:** kaynak Postgres olduğu için doğrulama devam eder. | OTP isteği, katılım, CAPTCHA tüketimi, AI çağrısı → `503` (atomik sayaç ve tek kullanım garantisi yok) (AUT-02, AUT-05, RES-01) | Röle birikmiş olayları yayımlar; zamanlayıcı mutabakatı gecikmeli işleri yeniden kurar (§14.9) |
| **PostgreSQL** | Bağlantı hatası; kopya gecikmesi | Uygulama kullanılamaz (bakım sayfası); statik sayfalar ve CDN'deki görseller açık | `api` hazır olma kontrolü başarısız → LB trafiği keser; okuma kopyası varsa yalnız katalog okumaları ona yönlenir (büyüme aşaması) | Tüm yazmalar | Yönetilen yük devretme; gerekirse PITR (RTO 4 saat, RPO 15 dk) |
| **KMS** | Çağrı hatası | IBAN "şu an gösterilemiyor"; IBAN kaydetme reddedilir | Diğer akışlar etkilenmez | IBAN çözme ve şifreleme | Sağlayıcı kurtarması |
| **Sır yöneticisi** | Başlangıçta okunamıyor | Yeni süreç açılmaz; çalışanlar devam eder (bellekte) | KEY-01 başlangıç reddi | Yeni dağıtım | — |
| **Admin IdP** | OIDC hatası | Admin girişi yapılamaz | Kullanıcı tarafı etkilenmez; acil kaldırma için break-glass (iki kişi, alarmlı) | Yerel parolaya düşüş yok (TOK-05) | — |
| **Apple/Google OIDC** | Hata | O yöntemle giriş yok; e-posta OTP önerilir | — | — | — |
| **CDN/WAF** | Sağlayıcı kesintisi | Site erişilemez | Origin doğrudan erişime kapalı olduğu için bypass yok (NET-02) | Origin'i internete açmak (bilinçli olarak yapılmaz) | Sağlayıcı kurtarması; çoklu CDN büyüme aşamasında |
| **`worker`** | Kuyruk yaşı | Bildirimler, OG görselleri, tazelik görevleri gecikir | Olaylar kuyrukta bekler; `api` etkilenmez | 180. gün otomatik yayından kaldırma gecikebilir → ayrıca istek anında kontrol: yayın görünümü `license.validUntil < now()` olan tesisi zaten dışlar (İL-01) | Yeniden başlatma; birikmiş işler idempotent |
| **Saat kayması** | NTP izleme | JWT `exp`/`nbf` hataları | Doğrulayıcılar en fazla 60 sn tolerans | — | NTP |

**İstek anında kontrol notu:** Belge süresi dolan tesisin dışlanması yalnız `license-expiry` işine bırakılmaz; `catalog.v_published_place` görünümü geçerlilik tarihini sorgu anında kontrol eder. Böylece `worker` kesintisi İL-01'i ihlal etmez.

### Açık soru
- Kapalı betada ikinci bir e-posta sağlayıcısı (yedek) gerekli mi? OTP tek giriş yolu olduğu için e-posta kesintisi = giriş kesintisi (Apple/Google girişi hariç).
- Redis kesintisinde OTP ve katılımı `503` ile kapatmak yerine Postgres tabanlı atomik sayaca düşmek mümkün; karmaşıklığa değer mi?

---

## 19. Mimari karar kayıtları (ADR)

### Doğrulanmış
- Ortak teknik kararlar Faz 3 ortak brief'inde sabitlendi: modüler monolith + ayrı iç AI servisi, dağıtım birimleri, H3 r8, 0,1° hava ızgarası, oturum modeli, servis kimliği, outbox → BullMQ, Elasticsearch yok, UUIDv7, kuruş int8, REST/JSON `/v1`, ödeme/rezervasyon/envanter tutma yok. Bu ADR'ler o kararları değiştirmez; gerekçesini ve sonucunu kayda geçirir.
- Her ADR'nin dış kaynakları ilgili bölümde (URL + erişim tarihiyle) verildi; burada yalnız bölüm numarası var.

### Varsayım
- ADR'ler "Önerildi" durumundadır. Ürün sahibinin onayıyla "Kabul edildi" olur. Sonradan değişen karar yeni ADR ile "yerine geçer" (supersedes) diye işaretlenir; eski kayıt silinmez.

### Öneri

| ADR | Başlık | Bağlam | Karar | Sonuç (artı / eksi) | Değerlendirilen alternatifler | Durum |
| --- | --- | --- | --- | --- | --- | --- |
| ADR-001 | Modüler monolith | 1–2 geliştirici; 13 domain modülü (PRD Ek A.1); işlemsel tutarlılık gereken akışlar (karar kilidi, defter) | NestJS + TypeScript tek kod tabanı; modül başına Postgres şeması; sınırlar CI'da zorlanır (§4) | Artı: tek dağıtım, tek transaction, düşük işletim yükü. Eksi: sınır disiplini araçla korunmalı; tek dil ekosistemi | Mikroservisler (erken, pahalı); "katmanlı tek parça" (sınır yok, ileride ayrıştırması zor) | Önerildi |
| ADR-002 | Ayrı iç AI servisi | LLM anahtarı ve LLM'e çıkış izni yüksek riskli; AI Should; prompt injection etki alanı | Python/FastAPI `ai` servisi; DB'siz, durumsuz; maskeleme `ai` içinde; bütçe defteri `api`'de tek yazar; imzalı referans paketi (§3.2, [42-ai-architecture.md](42-ai-architecture.md)) | Artı: KEY-02/NET-04/AI-01'de ölçülebilir kazanç; AI kapalıyken tam işlev. Eksi: ikinci dil, ikinci imaj, iç sözleşme ve sürüm uyumu; 1 geliştiricide ek yük | NestJS içinde `assistant` + TS LLM SDK'sı (daha basit, ama anahtar ve çıkış izni ana süreçte) | Uygulandı (AI-S, 17.12.2026: iskelet, servis kimliği, imzalı paket, maskeleme) |
| ADR-003 | Tek veri deposu PostgreSQL | Coğrafi sorgu, metin benzerliği, vektör, işlemsel veri | PostgreSQL 16+ (PostGIS, pg_trgm, pgvector, h3); Elasticsearch yok (§3) | Artı: tek yedek, tek yetki modeli, tek transaction. Eksi: arama ölçeği sınırlı; eklenti sürümleri yönetilen sağlayıcıya bağlı (§9) | Elasticsearch/OpenSearch (ek işletim, ek veri kopyası); ayrı vektör DB | Önerildi (ortak karar) |
| ADR-004 | Transactional outbox → BullMQ | Yan etkiler (e-posta, bildirim, görsel) iş işlemiyle tutarlı olmalı; çift teslim zararsız olmalı | Olay aynı transaction'da `platform.outbox`'a; röle `jobId = olay kimliği` ile BullMQ'ya; işçiler idempotent (§12) | Artı: kayıp olay yok; Redis kesintisinde olaylar Postgres'te bekler. Eksi: en az bir kez teslim; tüketicide tekil etki disiplini şart | Doğrudan kuyruk yazımı (çift yazım sorunu); BullMQ PG backend'i (yeni, az sınanmış) | Önerildi (ortak karar) |
| ADR-005 | Oturum modeli | Web, mobil, misafir ve admin farklı tehdit profili | Web `__Host-` opak çerez + CSRF; mobil 15 dk ES256 JWT + dönen refresh ailesi; misafir tek plana bağlı; admin ayrı host, SSO OIDC + MFA (§14.6) | Artı: iptal anında etkili (web), çevrimdışı imza doğrulaması (mobil; SES-M'de iptalin hemen etkili olması için aile durumu da her istekte denetlenir, §8 SES-M notu). Eksi: iki taşıma biçimi = iki test seti; ikisi birlikte → 400 | Her yerde JWT (iptal zor, XSS'e açık depolama); her yerde opak token (mobilde her istekte DB) | Önerildi (ortak karar) |
| ADR-006 | `api` / `api-admin` ayrımı | Admin yüzeyi en yüksek yetki; İL-12 | Aynı kod tabanından iki süreç: `api` yalnız `/v1`, `api-admin` yalnız `/admin/v1`; `api-admin` özel ağda, zero-trust arkasında; rota tablosu derleme anında ayrılır (§4.4, §8.7) | Artı: admin internete hiç açılmaz; hata yüzeyi ayrı. Eksi: iki süreç, iki OpenAPI | Tek süreç + rol kontrolü (admin rotaları internete açık kalır) | Önerildi (ortak karar) |
| ADR-007 | Prod'da OpenAPI/Swagger rotası yok | PRD "Swagger ile belgelenecek" + "dışarıya kapalı" | Spec repoda ([43-openapi.yaml](43-openapi.yaml), [43-openapi-admin.yaml](43-openapi-admin.yaml)); staging'de yalnız zero-trust arkasında; prod derlemesinde doküman modülü yok + başlangıç kontrolü; CI'da rota ↔ spec testi (§8.3, §17) | Artı: belge var, yüzey yok. Eksi: dış entegratör yok (zaten hedef değil) | Prod'da parola korumalı Swagger (gereksiz yüzey) | Önerildi |
| ADR-008 | Aynı origin, CORS yok | Tarayıcı API'si gizlenemez; CORS yanlış yapılandırması yaygın risk | `https://<alan>/v1/*` → `api`, `/j/*` → `web`, `/r/*` ve `/og/*` → `api`; CORS başlığı hiç verilmez; admin ayrı iç alan (§8.4) | Artı: CORS saldırı yüzeyi yok; `__Host-` çerez tek host. Eksi: CDN yol kuralları kritik yapılandırma | `api.<alan>` alt alan adı + CORS allowlist | Önerildi |
| ADR-009 | Rotalama motoru Valhalla | İsokron + matris + Türkiye; lisans | Valhalla (MIT); isokron üst sınırı 240 dk; matris ≤ 2.500 çift; süre önbelleği (§10) | Artı: tek motorda isokron ve matris; MIT. Eksi: bellek/karo derleme yükü; topluluk desteği | OSRM (isokron yok); GraphHopper OSS (matris yok); openrouteservice (GPL/LGPL); ticari API (maliyet, veri yurt dışına) | Önerildi |
| ADR-010 | Konum yuvarlama H3 r8 | Ham konum saklanmamalı; önbellek isabeti yüksek olmalı | İstek sınırında H3 r8 `originCellId`; ham koordinat bellekte kalır; süre önbelleği (hücre, tesis, `routingDataVersion`) (§10.2, §13.1) | Artı: veri minimizasyonu + önbellek. Eksi: hücre içi birkaç dakikalık hata | Geohash; ham koordinat + kısa saklama | Önerildi (ortak karar) |
| ADR-011 | Hava: Open-Meteo, 0,1° ızgara | Ticari kullanım; 16 gün ufuk; maliyet | Open-Meteo ticari plan (`customer-` host); 0,1° hücre önbelleği 3 saat; nötr bozulma; OpenWeather isteğe bağlı yedek, kalıcı kayıt yok (§11) | Artı: tek çağrıda çok model, yeterli ufuk. Eksi: fiyat doğrulanamadı; tek sağlayıcı | Yalnız OpenWeather (8 gün, ODbL); MGM (lisans belirsiz) | Önerildi (ortak karar) |
| ADR-012 | Altlık harita: statik PMTiles | Harita gerekli, karo sunucusu işletim yükü | Protomaps şemasıyla Türkiye PMTiles, CDN'den statik; MapLibre; `tiles` servisi MVP'de yok (§10.4) | Artı: sunucusuz, ucuz. Eksi: haftalık derleme hattı; ODbL atfı | Martin/tileserver (sunucu); ticari karo API'si (yurt dışı, maliyet) | Önerildi |
| ADR-013 | Barındırma Türkiye'de | NFR-09 veri yerleşimi; KVKK aktarım yükü | Huawei Cloud TR-Istanbul birinci, Bulutistan ikinci, AWS İstanbul Local Zone yedek; karar yönetilen PG + PostGIS/pgvector yazılı teyidine bağlı (§9) | Artı: aktarım yükü azalır. Eksi: sağlayıcı seçimi dar; bazı yönetilen servisler belirsiz | AB bölgesi + açık rıza/SCC (hukuki yük **[HUKUK-UZMAN]**) | Önerildi; teyit bekliyor |
| ADR-014 | Kubernetes ertelenir | 1–2 geliştirici; düşük trafik | Kapalı beta 3 VM + konteyner (Compose/systemd) + yönetilen PG; K8s büyüme aşamasında (§9.4) | Artı: işletim yükü düşük. Eksi: otomatik ölçekleme ve kendini onarma sınırlı; geçiş işi ileride | Yönetilen K8s (CCE) baştan | Önerildi |
| ADR-015 | MinIO yerine sağlayıcı S3 | MinIO deposu arşivlendi, AGPL | Prod'da sağlayıcının S3-uyumlu deposu; yerelde SeaweedFS (Apache-2.0) (§3) | Artı: bakımı yapılan bileşen. Eksi: yerel ve prod farklı uygulama; S3 uyumluluk testleri | MinIO topluluk sürümü (bakımsız); Garage | Önerildi |
| ADR-016 | Önbellek/kuyruk deposu: yönetilen Redis ya da Valkey | Redis 8 üçlü lisans; BullMQ uyumluluğu | Yönetilen Redis-uyumlu servis; kendimiz işletirsek Valkey (BSD-3) (§3) | Artı: lisans netliği. Eksi: Valkey–BullMQ uyumu sürüm bazında izlenmeli | Redis 8 (AGPLv3 seçeneğiyle); BullMQ PG backend'i | Önerildi |
| ADR-017 | IBAN zarf şifreleme | IBAN hassas; yalnız borçluya gösterilmeli | AES-256-GCM, kayıt başına DEK, KEK KMS'te, AAD = kullanıcı + kayıt + anahtar sürümü; KMS yoksa fail-closed (§14.5) | Artı: DB sızıntısında IBAN okunamaz. Eksi: KMS bağımlılığı; Bulutistan senaryosunda KMS yok | Yalnız disk şifreleme (DB okuyan herkes görür); pgcrypto (anahtar DB'ye yakın) | Önerildi |
| ADR-018 | AI maliyet defteri: rezervasyon modeli | Paralel çağrılar bütçeyi aşabilir; zaman aşımında maliyet bilinmez | Çağrıdan önce en kötü durum maliyeti ayrılır; dönüşte gerçek maliyetle kapatılır; bilinmeyen = en kötü durum + günlük mutabakat (§6.5, §12.2) | Artı: bütçe aşılamaz (AI-03). Eksi: bütçe muhafazakâr kullanılır | Sonradan sayma (yarışta aşım) | Önerildi |
| ADR-019 | CDN/WAF ve origin kilidi | DDoS, bot, TLS; origin gizli kalmalı (NET-02) | Türkiye PoP'u olan CDN/WAF; origin yalnız CDN IP + alan bazlı AOP mTLS; istemci IP yalnız doğrulanmış bağlantıda (§7, §8.4) | Artı: origin doğrudan erişilemez. Eksi: TLS'in yurt dışında sonlanma ihtimali **[HUKUK-UZMAN]** | Sağlayıcının kendi LB + WAF'ı (bot koruması zayıf olabilir) | Önerildi |
| ADR-020 | Bozulma ilkesi | Çok sayıda dış bağımlılık | Keşif yolları fail-soft (etiketli yaklaşık veri), güvenlik/para/durum yolları fail-closed (§18) | Artı: kullanıcı deneyimi ve güvenlik ayrışır. Eksi: her yolun sınıfı belgelenmeli ve test edilmeli | Her yerde fail-closed (gereksiz kesinti) | Önerildi |
| ADR-021 | Belge geçerliliği istek anında kontrol | İL-01 tek bir işe bağlı kalmamalı | Yayın görünümü belge geçerlilik tarihini sorgu anında kontrol eder; saatlik iş durumu günceller; trigger üçüncü katman ([41-data-model.md](41-data-model.md) VM-08) | Artı: `worker` kesintisi kuralı bozmaz. Eksi: görünüm sorgusu biraz daha pahalı | Yalnız zamanlanmış iş | Önerildi |

### Açık soru
- ADR'ler ayrı dosyalara (`docs/adr/ADR-001.md` …) taşınmalı mı? Şimdilik bu tablo yeterli; kod aşamasında ayrı dosya, değişiklik geçmişi için daha uygun.

---

## 20. Açık sorular ve 41/42/43 ile arayüz noktaları

### Doğrulanmış
- Kardeş dokümanlar bu turda mevcut: [41-data-model.md](41-data-model.md), [42-ai-architecture.md](42-ai-architecture.md), [43-openapi.yaml](43-openapi.yaml), [43-openapi-admin.yaml](43-openapi-admin.yaml) (dosya listesi, 11.12.2026). [43-api.md](43-api.md) PRD'de anılıyor, bu turda henüz yok. Faz 4 dokümanları ([50-roadmap.md](50-roadmap.md), [51-financials.md](51-financials.md), [52-risks.md](52-risks.md)) henüz yok.
- Bu dokümanda 41 ve 42 ile hizalanan noktalar: veritabanı rol adları (VM-16), RLS kararı (VM-07), yayın kuralının üç katmanı (VM-08), outbox ve `processed_event` tabloları, `ai_call_ledger` durumları, AI maskelemesinin `ai` içinde olması, imzalı referans paketi, `weatherStatus` enum'u.

### Varsayım
- Kardeş dokümanlar da "İlk tur"dadır; çelişkiler ikinci turda birlikte kapatılır.

### Öneri

#### 20.1 Arayüz tablosu

| Konu | Bu dokümandaki yer | Karşı doküman | Durum |
| --- | --- | --- | --- |
| Modül şemaları ve sahiplik | §4.1 | [41-data-model.md](41-data-model.md) şema listesi | Uyumlu |
| DB rolleri ve grant'ler | §14.4 | 41 VM-16 | Uyumlu (adlar 41'den) |
| RLS (AZ-02) | §14.1 | 41 VM-07 | Uyumlu |
| Yayın kuralı (İL-01) | §18 notu, ADR-021 | 41 VM-08 | Uyumlu; `license-expiry` saatlik |
| Outbox, `processed_event`, idempotency | §12 | 41 `platform` şeması | Uyumlu |
| `geo.travel_time_cache`, hava önbelleği | §10.2, §11, §13.1 | 41 `geo` şeması | Uyumlu; ODbL türetilmiş veri sorusu açık (aşağıda) |
| `CostEstimate` live / decision | §5.4, §12.2 | 41 `trips.cost_estimate` (yalnız karar anı) | Uyumlu (PRD §4.3 güncellemesi) |
| Grup radarı skor kuralları | §6.1 notları | PRD §4.3 (11.12.2026), 41 `member_constraint` | Uyumlu |
| IBAN zarf şifreleme alanları | §14.5 | 41 `ledger.payout_info` | Alan adları 41'de doğrulanmalı (`wrappedDek`, `keyVersion`) |
| Bildirim alıcı listesi | §4 Açık soru, §12.2 | 41 `notifications.*` | **Açık:** `notifications` → `trips` sorgusu mu, projeksiyon mu? |
| AI iç sözleşmesi (`/internal/v1/*`) | §3.2, §6.5, §8.8 | [42-ai-architecture.md](42-ai-architecture.md) | Uyumlu; iç sözleşme dış OpenAPI'de yok |
| AI bütçe defteri | §6.5, ADR-018 | 42 K-07, 41 `ai_call_ledger` | Uyumlu |
| AI kapalı / bütçe bitti yanıtı | §6.5 (`503 ai-unavailable`) | [43-openapi.yaml](43-openapi.yaml) `503 ServiceUnavailable` | **Kontrol:** problem `type` adı 43'te aynı mı? |
| Anlatımın akış sırasında doğrulanması | §13.4 | 42 | **Açık:** cümle bazında mı, tamamlanınca mı? |
| `weatherStatus` | §11.2 | PRD RAD-06 AC3: `available`, `stale`, `partial`, `out_of_range`, `unavailable` | Karar verildi (11.12.2026); 43 bu enum'u kullanır |
| OG davet görseli URL'i | §6.2, §13.2 | PRD Ek A.8: `/og/invites/{inviteId}.{sig}.png` | Karar verildi (11.12.2026): URL'de token yok |
| Eski istemci sürümü, `X-Client-Version`, `X-Client-Integrity` | §8.2, §8.5 | [43-openapi.yaml](43-openapi.yaml) | Uyumlu (`400 client-version-unsupported`) |
| CAPTCHA gerekli yanıtı | §6.2, §8.6 | 43 | Uyumlu (`429` + `captcha-required` problem tipi) |
| Sağlık uçları | §7.3 | 43 | Sağlık uçları iç portta; dış spec'te olmamalı |
| Rota ↔ spec testi | §17.1 aşama 7 | 43 iki spec dosyası | Uyumlu (CI'da zorunlu) |
| Ek bucket'lar (`exports`, `tiles`, `ai-reference`, `backups`) | §9.3 | Ortak brief (`quarantine`, `media`) | **Kontrol:** ortak karara eklenmeli |
| Maliyet kalemleri (VM, PG, CDN, LLM, hava) | §9, §11 | [51-financials.md](51-financials.md) | Fiyatlar doğrulanmadı; 51 varsayımla |
| Riskler (sağlayıcı, ODbL, LLM aktarımı) | §9.5, §10.5 | [52-risks.md](52-risks.md) | 52'ye taşınmalı |
| Geliştirici senaryoları | §3.1 | [50-roadmap.md](50-roadmap.md) | 50 bu tabloyu kullanmalı |

#### 20.2 Kritik açık sorular (öncelik sırasıyla)

1. **Barındırma teyidi:** Huawei TR-Istanbul'da yönetilen PostgreSQL (FlexusRDS mı, standart RDS mi) + PostGIS + pgvector + h3 sürümleri; Bulutistan DBaaS veri merkezi ve eklentileri. Karar verilmeden altyapı işi başlamaz (§9, ADR-013).
2. **CDN/WAF TLS sonlandırması** Türkiye dışında olursa yurt dışı aktarım mı? Regional Services gibi seçenekler yeterli mi? **[HUKUK-UZMAN]** (§9.5, ADR-019)
3. **LLM, e-posta ve push sağlayıcılarının yurt dışında olması** için KVKK aktarım mekanizması **[HUKUK-UZMAN]** ([12-legal.md](12-legal.md) §8)
4. **`travel_time_cache` ve PMTiles'ın ODbL "türetilmiş veritabanı" sayılıp sayılmadığı**, share-alike yükümlülüğünün kapsamı **[HUKUK-UZMAN]** (§10.5)
5. **OG davet görseli URL'i** (token mı, kimlik + imza mı) 43 ile karara bağlanmalı (§6.2).
6. **KMS'siz senaryo** (Bulutistan) için IBAN anahtar yönetimi: ayrı HSM/KMS hizmeti mi, uygulama dışı anahtar kasası mı? (§14.5)
7. **Tek e-posta sağlayıcısı** = tek giriş kanalı riski; yedek sağlayıcı gerekli mi? (§18)
8. **Admin için oltalamaya dayanıklı MFA** zorunlu mu? (§15)
9. **Anlatım doğrulamasının SSE ile uyumu** ve ilk token hedefi (§13.4, 42).
10. **Gözlemlenebilirlik arka ucu**: kendimiz işletmek mi, Türkiye'de yönetilen seçenek mi? (§16)

### Açık soru
- Bu dokümandaki önerilerden ortak brief'e geri yazılması gerekenler (ek bucket'lar, OG URL'i, `weatherStatus` ek değerleri) koordinatör tarafından onaylanacak mı, yoksa ikinci turda kardeş dokümanlarda mı çözülecek?
