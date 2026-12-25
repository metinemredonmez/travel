# 43 — API sözleşmesi: istemci API'si, admin API'si ve "dışarıya kapalı" politika

Tarih: 11 Aralık 2026 · Hazırlayan: Claude · Faz 3 · Durum: İlk tur onaylandı (11.12.2026)

> Bu doküman travel / Weekend Radar API sözleşmesinin gerekçelerini ve politikalarını anlatır. Makine okunur sözleşme iki dosyadadır:
>
> - İstemci API'si: [43-openapi.yaml](43-openapi.yaml)
> - Admin API'si: [43-openapi-admin.yaml](43-openapi-admin.yaml)
>
> **Bağlayıcı girdi** [30-prd.md](30-prd.md); özellikle §6.2, §6.3, §6.5, §8, §10 ve Ek A.2, A.3, A.4, A.8. PRD'nin 11.12.2026 revizyonları da işlendi. Kardeş dokümanlar:
>
> - Mimari ve dağıtım: [40-architecture.md](40-architecture.md)
> - Veri modeli: [41-data-model.md](41-data-model.md)
> - AI katmanı: [42-ai-architecture.md](42-ai-architecture.md)
>
> Bu turda web'den okunan kaynaklara **erişim: 11.12.2026**.
>
> Güvenlik kontrolleri kullanıcının red-team kataloğundan alındı (`redteam controls …`, erişim: 11.12.2026). Bu aşamada hiçbir kontrol "Geçti" değildir; hepsinin durumu **Doğrulanacak**.

**Okuma notu**

- **Kod değil, şartname.** İki YAML dosyası OpenAPI 3.1 şartnamesidir: çalışan kod, sunucu iskeleti ya da paket kurulumu değildir. Bu görev için tanınan istisna yalnız bu YAML'ları kapsar (CLAUDE.md kural 1).
- **Terimler:**
  - **Uç** = endpoint (yöntem + yol).
  - **Kimlik türleri:** anonim, misafir (plana bağlı misafir oturumu), kullanıcı (kayıtlı hesap), admin.
- **Sayılar:**
  - PRD'de yazan sınırlar "PRD" diye işaretlidir.
  - Diğer bütün eşikler (hız sınırları, süreler) **Varsayım**dır. Admin ayarıyla değiştirilebilir ve beta verisiyle kalibre edilir.
- **Uzantı alanları** (`x-…`) her operasyonda kimlik, rol, durum, idempotency, hız sınıfı, kontrol kimliği ve PRD hikâyesini taşır (§2).
- **YAML esastır.** Bu doküman ile YAML çelişirse YAML esas alınır ve bu doküman düzeltilir.
- **Kurgusal veri.** Örneklerdeki tesis, kişi ve belge numaraları kurgusaldır (ör. "İğneada Longoz Kamp (kurgusal)", belge no `KURGU-39-000456`).

---

## 1. Yönetici özeti ve "dışarıya kapalı" politikası

### Doğrulanmış

**"Dışarıya kapalı" yorumu ([30-prd.md](30-prd.md) Okuma notu, İL-12, NFR-05).** Kullanıcı talimatı PRD'de dört maddeyle yorumlandı:

- Public API yok.
- Swagger ve OpenAPI belgesi üretimde yayımlanmaz.
- Admin, AI servisi, veritabanı ve kuyruk internetten erişilemez.
- MVP davetle açılan kapalı betadır.

PRD, tarayıcıdan kullanılan bir API'nin ağ düzeyinde tamamen gizlenemeyeceğini kabul ediyor. "Kapalı" şu anlama geliyor: belgelenmemiş, üçüncü tarafa açılmamış, anonim yazmaya izin vermeyen ve kötüye kullanıma karşı sınırlandırılmış.

**PRD gereksinimleri ([30-prd.md](30-prd.md) §12):**

- **NFR-05:**
  - Üretimde `/docs`, `/swagger`, `/openapi.json` gibi rotalar hiç kayıtlı değil.
  - Origin sunucular yalnız CDN/WAF üzerinden erişilebilir (NET-02).
- **NFR-06:** OpenAPI 3.1 tek doğruluk kaynağıdır. CI'da gerçek rotalar spec ile karşılaştırılır (API-01).
- **NFR-07:** Swagger yerelde açık, staging'de SSO + VPN arkasında, üretimde yok.

**Mimari kararlar ([40-architecture.md](40-architecture.md) §8.4, §7.3 ve §19; ADR-006, ADR-007, ADR-008):**

- Web ve API **aynı origin'den** sunulur (`https://<alan>`) ve **CORS başlığı hiç dönülmez**. Ön uçuş `OPTIONS` istekleri `405` alır.
- CDN yol kuralları:

  | Yol | Hedef süreç |
  | --- | --- |
  | `/v1/*`, `/r/*`, `/og/*` | `api` |
  | `/j/*` | `web` |

- Admin ayrı bir iç alan adındadır (`api-admin` yalnız `/admin/v1` kaydeder).
- Sağlık uçları (`/healthz`, `/readyz`) ayrı iç portta dinler ve dış spec'te yer almaz.

**Sözleşmenin kapsamı** (Python ile sayıldı, 11.12.2026):

- **İstemci API'si: 77 yol, 96 operasyon.**
  - PRD Ek A.8 kaynak listesindeki bütün uçlar spec'te var. Liste canlı olarak PRD'den ayrıştırıldı.
  - `DELETE /v1/devices` ve `DELETE /v1/me/saved-origins` kimlik parametresiyle yorumlandı.
  - Spec'te olup listede olmayan 4 uç §9'da gerekçeleriyle listeleniyor.
- **Admin API'si: 121 yol, 150 operasyon**, hepsi `/admin/v1` altında (24.12.2026, spec'ten sayıldı; 123'ü uygulandı, kalanı [ADMIN_KAPSAMI.md](../ADMIN_KAPSAMI.md) içinde dilime bağlı).

**OpenAPI sürümü:** 3.1.0 yayımlanmış bir sürümdür (15.02.2021). Şartname listesinde 3.2 sürümleri de var ([spec.openapis.org/oas/v3.1.0](https://spec.openapis.org/oas/v3.1.0), [spec.openapis.org/oas](https://spec.openapis.org/oas/), erişim: 11.12.2026).

### Varsayım

- Üç istemci var: web (Next.js), mobil (Expo) ve admin-web. Hepsi birinci taraf.
- Mobil uygulama da aynı origin'e (`https://<alan>/v1/*`) Bearer token ile gelir. Tarayıcı olmadığı için CORS ve çerez kuralları ona uygulanmaz.
- Kapasite hedefi NFR-02'dir: tepe 20 Radar araması/sn, 200 eşzamanlı grup oturumu.

### Öneri

**"Dışarıya kapalı" politikası.** Önlemler katmanlıdır; hiçbiri tek başına yeterli sayılmaz.

| # | Önlem | Nasıl | Kontrol / kaynak |
| --- | --- | --- | --- |
| 1 | Public API yok | Üçüncü tarafa API anahtarı, OAuth istemcisi, SDK ya da geliştirici portalı verilmez. `info.description` "İç kullanım, yayımlanmaz" der. `servers` yalnız örnek iç adresler içerir. | İL-12 |
| 2 | Belge yayımlanmaz | Üretim derlemesinde `/docs`, `/swagger`, `/swagger-ui`, `/api-docs`, `/openapi.json`, `/v1/openapi.json` rotaları yok. CI testi bu yolların üretim profilinde 404 döndüğünü doğrular. Spec iç geliştirici portalında SSO arkasındadır (§2). | NFR-05, NFR-07, OPS-01 |
| 3 | CORS yok | Aynı origin. Hiçbir yanıtta `Access-Control-Allow-*` başlığı yoktur; `OPTIONS` → 405. Başka origin'deki bir sayfa API'yi kimlik bilgisiyle okuyamaz. | ADR-008, WEB-03 |
| 4 | Origin kilidi | Origin yalnız CDN IP aralıklarından ve AOP istemci sertifikasıyla gelen bağlantıyı kabul eder. Host allowlist dışı istek → 421. İstemci IP'si yalnız doğrulanmış CDN bağlantısındaki başlıktan alınır. | NET-02 |
| 5 | Anonim yazma yok | Anonim kişinin yapabildikleri sınırlı ve sınırlandırılmış: Radar araması (bayrakla kapatılabilir), AI ayrıştırma/anlatım (bütçeyle), e-posta kodu isteme, bekleme listesi, davet token'ıyla katılma, cihaz bağlama kodu girme. | AZ-01, RES-01 |
| 6 | Durum değiştiren her çerezli istekte CSRF + `Origin` | Oturumsuz POST'larda `Origin` kontrolü (§3). | WEB-03 |
| 7 | Mobil uygulama doğrulaması (Should) | `X-Client-Integrity` başlığı. Önce yalnız ölçülür, sonra kademeli zorlanır; hiçbir zaman tek kontrol değildir. | RES-01 |
| 8 | Çok boyutlu hız sınırı | IP, kullanıcı, misafir üye, cihaz, plan, e-posta ve global boyutlarda (§7). | RES-01, AUT-02 |
| 9 | Admin ayrı | `api-admin` yalnız özel ağda dinler. Erişim ZTNA/VPN + SSO + MFA ile (§10). | NET-04, AUT-01 |
| 10 | Kenar rotaları dar | `/r/{token}` yalnız katalogdaki hedefe 302 verir. `/og/...` görselleri yalnız önizleme alanlarını içerir ve URL'de davet token'ı taşımaz. | EXT-01, AUT-03 |
| 11 | Sağlık uçları içeride | `/healthz` ve `/readyz` LB dinleyicisine bağlı değil. Yanıt yalnız `ok` / `fail`. | OPS-01 |

**Ana kararlar (özet):**

- **Oturum taşıma:**
  - Web: `__Host-` önekli HttpOnly oturum çerezi + imzalı çift gönderim CSRF.
  - Mobil: 15 dakikalık JWT + dönen refresh token ailesi.
  - Misafir: oturum tek plan üyeliğine bağlıdır.
  - Çerez ve Bearer birlikte gelirse 400 (§3).
- **Yetki kararı sırası sabittir:** kimlik → plan kapsamı (yoksa 404) → rol (yoksa 403) → durum (yoksa 409) → nesne koşulu → gövde referansları (§4).
- **Hatalar** RFC 9457 problem+json biçimindedir; `type` katalogu §5'te. 412 kullanılmaz, sürüm çakışması 409'dur.
- **Durum kodu kararları:**

  | Durum | Yanıt |
  | --- | --- |
  | CAPTCHA gerekli | 429 `captcha-required` |
  | AI kapalı ya da bütçe dolu | 503 `ai-unavailable` |
  | Eski istemci sürümü | 400 `client-version-unsupported` |

  Adlar [40-architecture.md](40-architecture.md) §20 ile aynıdır.
- **Idempotency:** PRD Ek A.8'deki 11 durum yaratan işlemde `Idempotency-Key` zorunlu (§6).
- **AI anlatımı** `POST` + `text/event-stream` ile akar ve yalnız doğrulanmış cümleleri taşır. Olaylar: `sentence`, `fallback`, `done`, `error` (§8).
- **Önbellek:** Kişisel yanıtlar `Cache-Control: private, no-store`. Yalnız kimlikten bağımsız katalog yanıtları önbelleklenir (§12).

### Açık soru

- **S-01 (PRD):** Kapalı betada anonim Radar açık mı kalsın?
  - Varsayılan: açık ama sınırlı (en fazla 5 sonuç, sıkı hız sınırı).
  - `radar.anonymous.enabled` bayrağıyla tamamen kapatılabilir.
- **Misafir çerezinin adı:** Koordinatör kararıyla (11.12.2026) ayrı `__Host-gsid` benimsendi; [40-architecture.md](40-architecture.md) §6.2 güncellendi. Neden: hesaba yükseltme (`claim`) kullanıcı oturumu ile misafir çerezini aynı istekte birlikte ister.
- **Apple App Attest** belgesi bu turda okunamadı; iOS tarafındaki ayrıntılar **doğrulanamadı** (§3).

---

## 2. Swagger / OpenAPI politikası

### Doğrulanmış

**OpenAPI 3.1.0** ([spec.openapis.org/oas/v3.1.0](https://spec.openapis.org/oas/v3.1.0), erişim: 11.12.2026):

- Şema nesnesi JSON Schema 2020-12 ile uyumlu.
- Uzantı alanları `x-` ile başlamak zorunda.
- Güvenlik şeması türleri: `apiKey` (`in: cookie` dahil), `http` (`bearer`), `mutualTLS`, `oauth2`, `openIdConnect`.
- Şartname listesinde 3.2.x sürümleri de yayımlanmış ([spec.openapis.org/oas](https://spec.openapis.org/oas/), erişim: 11.12.2026). Ortak karar 3.1.0'ı sabitliyor.

**openapi-typescript** ([openapi-ts.dev](https://openapi-ts.dev/), erişim: 11.12.2026):

- OpenAPI 3.0 ve 3.1 belgesinden yalnız TypeScript tipleri üretir; çalışma zamanı kodu üretmez. Kardeş paketi openapi-fetch.
- Sayfa projenin **bakım modunda** olduğunu belirtiyor.

**Spectral** ([github.com/stoplightio/spectral](https://github.com/stoplightio/spectral), erişim: 11.12.2026):

- Lisans Apache-2.0. Depo arşivlenmemiş.
- OAS v2, v3.0 ve v3.1 için kural setleri var.
- Kural adlarını listeleyen doküman sayfası bu turda açılamadı; belirli kural adları **doğrulanamadı**.

**Bu turda yapılan doğrulama** (11.12.2026; paket kurulmadı):

- Sistemde Python `yaml` modülü yok. İki YAML, sistemde zaten bulunan Ruby 3.2.2 / Psych 5.0.1 ile ayrıştırıldı ve JSON'a çevrildi.
- `$ref` sayısı: istemci spec'inde 1.812, admin spec'inde 1.581; çözülemeyen yok. Kullanılmayan bileşen kalmadı.
- `operationId`'ler tekil: 96 + 92.
- Yol parametreleri her operasyonda tanımlı.
- 2.269 + 1.730 örnek kendi şemalarına karşı doğrulandı.
  - Doğrulayıcı JSON Schema'nın bir alt kümesidir: tür, enum, `const`, zorunlu alan, desen, sınırlar, `additionalProperties: false`, `anyOf`/`oneOf`.
  - `if/then` ve `format` ayrıntıları kontrol edilmedi.
- PRD Ek A.8 listesi, spec yolları ve `x-prd-a8` işaretleri iki yönde karşılaştırıldı; tutarsızlık yok.
- Bu kontroller tam bir OpenAPI linter'ı değildir.

### Varsayım

- İstemci tiplerini spec'ten üretmek, web ve mobil istemcinin sözleşmeden kaymasını CI'da yakalanır hale getirir.
- Sunucu tarafında istek doğrulaması spec şemalarından yapılır. `additionalProperties: false` olan gövdeler bilinmeyen alanı reddeder (INP-01, API-02).

### Öneri

**Tasarım önce (design-first) iş akışı:**

1. Değişiklik önce spec'te yapılır (PR).
2. Lint ve özel kurallar çalışır.
3. İnceleme: `x-controls`, `security` ya da `x-trip-roles` değişen PR'larda güvenlik incelemesi zorunlu.
4. İstemci tipleri üretilir.
5. Uygulama yazılır.
6. Sözleşme testi çalışır.

**Dosyalar:**

| Dosya | İçerik | Sunucu süreci |
| --- | --- | --- |
| `docs/43-openapi.yaml` | İstemci API'si (`/v1`) ve kenar rotaları (`/r`, `/og`) | `api` |
| `docs/43-openapi-admin.yaml` | Admin API'si (`/admin/v1`) | `api-admin` |

Kod aşamasında bu dosyalar bir `contracts/` dizinine taşınabilir. Bu bir öneridir; iskelet kurulmadı.

**Ortama göre Swagger UI:**

| Ortam | Swagger UI / spec | Erişim |
| --- | --- | --- |
| Yerel | Açık; yalnız `localhost`'a bağlı | Geliştirici makinesi |
| Test / staging | Ayrı iç host'ta (ör. `docs.staging.example.internal`), uygulama origin'inde değil | SSO + VPN (NFR-07) |
| Üretim | Rota olarak yok. Belge modülü üretim derlemesine girmez; başlangıç kontrolü rotanın olmadığını doğrular (ADR-007). | — |
| İç geliştirici portalı | İki spec statik olarak işlenir; sürüm geçmişi tutulur | SSO |

**İstemci kodu üretimi:**

- Web ve mobil için yalnız tip üretimi önerilir (ör. openapi-typescript). İstek katmanı ince ve elle yazılır.
- Üretilen tipler commit edilmez. CI'da yeniden üretilir; fark varsa build düşer.

**Sözleşme testi (API-01):**

- CI, `api` ve `api-admin` süreçlerinin gerçek rota tablosunu (yöntem + yol şablonu) çıkarır ve spec ile iki yönde karşılaştırır. Spec'te olmayan rota ya da rotası olmayan spec operasyonu build'i düşürür.
- Entegrasyon testlerinde her yanıt spec'teki şemaya karşı doğrulanır.
- Her operasyon için §4'teki yetki matrisinden en az bir olumlu ve bir olumsuz test üretilir (NFR-16).

**Spec lint** (ör. Spectral; kural adları doğrulanmalı). Özel kurallar:

- Her operasyonda `operationId`, `tags`, `security`, `x-rate-limit-class`, `x-controls` ve en az bir 4xx yanıtı olmalı.
- Çerezle kimlik doğrulayabilen her yazma operasyonu `X-CSRF-Token` parametresini taşımalı.
- `x-idempotency: required` listesi PRD Ek A.8 ile birebir aynı olmalı.
- `servers` yalnız `.internal` ya da `localhost` adresleri içermeli.
- `info.description` "yayımlanmaz" ifadesini içermeli.
- 412 yanıtı tanımlanmamalı.
- Hata yanıtları `application/problem+json` olmalı.
- Kişisel yanıtlarda `Cache-Control: private, no-store` tanımlı olmalı.
- Hiçbir yanıtta `Access-Control-*` başlığı tanımlanmamalı.

**Kırıcı değişiklik tespiti:** CI'da spec'in önceki sürümüyle farkı alınır. Kaldırılan alan, daralan enum ya da yeni zorunlu alan kırıcıdır ve §11'deki politikaya girer.

**Uzantı alanları:**

| Alan | Anlamı |
| --- | --- |
| `x-identity` | İzin verilen kimlik türleri (ör. "misafir / kullanıcı") |
| `x-trip-roles` | İzinli plan rolleri (`organizer`, `co_organizer`, `member`, `guest`) |
| `x-trip-states` | İşlemin izinli olduğu plan durumları |
| `x-trip-roles-condition` | Rolün üstüne nesne düzeyi koşul (ör. "yalnız transferin borçlu üyesi") |
| `x-idempotency` | `required` ya da `optional` |
| `x-rate-limit-class`, `x-rate-limit-class-anonymous` | Hız sınıfı (§7); anonim istek için ayrı sınıf |
| `x-controls`, `x-controls-p1` | Red-team kontrol kimlikleri; P0 ve P1 ayrı |
| `x-prd-stories` | PRD kullanıcı hikâyeleri |
| `x-prd-a8` | `listed` (Ek A.8'de), `interpreted` (yol yorumlandı), `added` (eklendi) |
| `x-deviation` | PRD'den sapmanın gerekçesi |
| `x-sse`, `x-event-schema` | SSE akışı ve olayların mantıksal şeması (§8) |
| `x-admin-roles` | Admin API: izinli admin rolleri |
| `x-requires-reauth` | Admin API: son 5 dakika içinde yeniden kimlik doğrulama şartı (§10) |

### Açık soru

- OpenAPI 3.2'ye geçilmeli mi? Ortak karar 3.1.0. Araç desteği (lint, tip üretimi, UI) 3.2 için ayrıca doğrulanmalı.
- openapi-typescript bakım modunda. Uzun vadede başka bir tip üreticisi mi seçilmeli? Alternatifler bu turda doğrulanmadı.
- Spectral kural adları ve özel kural yazımı doğrulanmadı.
- Fark aracı (kırıcı değişiklik tespiti) seçilmedi; CI işi [40-architecture.md](40-architecture.md) §17 ile birlikte netleşmeli.

---

## 3. Kimlik doğrulama ve oturum akışları

### Doğrulanmış

**PRD §8 oturum modeli ve ilgili hikâyeler** ([30-prd.md](30-prd.md) §8):

- Oturum süreleri:

  | Oturum | Süre |
  | --- | --- |
  | Web | Boşta 7 gün, mutlak 30 gün |
  | Misafir | 30 gün, kullanıldıkça uzar |
  | Mobil | Erişim JWT'si 15 dk, refresh 30 gün |
  | Admin | Boşta 30 dk, mutlak 8 saat |

- Çerez ve Bearer birlikte gelirse 400 (Ek A.8, SES-01).
- E-posta kodu (ACC-01 AC2):
  - Kod başına 5 yanlış deneme.
  - E-posta başına saatte 5, IP başına saatte 20 kod talebi.
  - Eşik aşılırsa CAPTCHA istenir; CAPTCHA token'ı atomik olarak tek kullanımlıktır (AUT-02, AUT-05).
- Misafiri hesaba yükseltme (ACC-04):
  - Bağlama tek transaction'da yapılır; aynı misafir kaydı iki hesaba bağlanamaz.
  - Oturum kimliği yenilenir (SES-02).
- PRD §6.5 (11.12.2026):
  - Birleştirme misafirin onayıyla yapılır: organizatör önerir ve misafir onaylar, ya da misafir e-posta doğrulamasıyla kendisi birleştirir.
  - Diğer cihaz kısa ömürlü bir bağlama koduyla hedef üyeye bağlanır.
  - Ek A.8 bunlar için `.../members/merge`, `.../merge-requests/{requestId}/accept`, `.../members/me/device-link-codes` ve `.../device-links` uçlarını listeliyor.

**[40-architecture.md](40-architecture.md) §8.4 ve ADR-005:**

- Oturum çerezi: `__Host-sid` (HttpOnly, Secure, SameSite=Lax, Path=/).
- CSRF çerezi: `__Host-csrf` (HttpOnly değil, Secure, SameSite=Strict).
- CSRF modeli: oturuma bağlı imzalı çift gönderim, `X-CSRF-Token` başlığıyla.
- `Origin` denetimi: durum değiştiren her çerezli istekte ve oturumsuz POST'larda.
- Mobil: ES256 JWT.

**[41-data-model.md](41-data-model.md):**

- Misafir oturumu tek plana bağlıdır.
- OTP amaçları: `login`, `guest_upgrade`, `guest_rejoin`, `guest_merge`.
- Refresh token yeniden kullanımı aileyi iptal eder.
- `identity.device_link_code`:
  - 10 dakika geçerli, tek kullanımlık, pepper'lı HMAC ile saklanır.
  - Üye başına tek açık kod.
  - Plan ve IP başına 10 dakikada 5 başarısız denemede açık kodlar iptal edilir.

**`__Host-` önekli çerez** ([MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie), erişim: 11.12.2026):

- `Secure` zorunlu, `Domain` olamaz, `Path=/` zorunlu.
- `SameSite=Lax` çerez siteler arası isteklerde yalnız üst düzey, güvenli yöntemli gezinmelerde gönderilir.

**Red-team kartları** (erişim: 11.12.2026):

| Kart | Konu |
| --- | --- |
| SES-01 | Tek ve güvenli oturum taşıma biçimi |
| SES-02 | Giriş ve yetki değişiminde kimlik yenileme |
| SES-04 | Çıkış, kapatma ve rol düşürmede iptal |
| SES-05 | Refresh ailesi ve eşzamanlı sekmeler |
| AUT-03 | Reset, davet ve tek kullanımlık token'lar |
| TOK-01 | JWT doğrulama sözleşmesi |
| TOK-03 | OAuth/OIDC giriş bağlama (state, nonce, PKCE) |

### Varsayım

- Mobil refresh'te eşzamanlı iki istek için 10 saniyelik tolerans penceresi yeterli. SES-M'de böyle uygulandı: pencere ardıl kullanılınca kapanır; ardıl türetilmiş değerdir (aşağıdaki SES-M notu).
- Cihaz bağlama kodu 8 karakter, 32 harfli alfabe, ~40 bit (41'deki Varsayım). Düşük entropiyi kısa ömür, tek kullanım ve başarısız deneme sınırı telafi eder.

### Öneri

**Kimlik bilgisi matrisi:**

| İstemci | Kimlik bilgisi | Taşıma | Ömür | CSRF |
| --- | --- | --- | --- | --- |
| Web, kayıtlı | Opak oturum kimliği (≥ 128 bit; sunucuda hash) | `__Host-sid` (HttpOnly, Secure, SameSite=Lax, Path=/) | Boşta 7 gün, mutlak 30 gün | `X-CSRF-Token` = `__Host-csrf` + `Origin` |
| Web, misafir | Opak misafir oturumu; tek plan üyeliğine bağlı | `__Host-gsid` (aynı nitelikler) | 30 gün, kayan | Aynı |
| Mobil | Erişim JWT'si (`typ=at+jwt`, `iss`, `aud`, `exp`, `sub`, `sid`) | `Authorization: Bearer` | 15 dk | Gerekmez (çerez yok) |
| Mobil | Opak refresh token, aile kimliğiyle | Yalnız `POST /v1/auth/refresh` gövdesinde; güvenli depoda | 30 gün; her kullanımda döner | — |
| Admin | Opak admin oturumu | `__Host-asid`, ayrı iç alan, SameSite=Strict | Boşta 30 dk, mutlak 8 saat | `X-CSRF-Token` + `Origin` (§10) |

**Kimlik kuralları:**

- Çerez ve `Authorization` başlığı birlikte gelirse 400 `ambiguous-credentials`.
- Kullanıcı çerezi ve misafir çerezi birlikte gelirse kullanıcı oturumu esastır ve misafir çerezi yok sayılır. İstisna: kimlik uçları (`/v1/auth/*`) ve `POST /v1/me/guest-memberships/claim` misafir çerezini de okur.
- Kimlik uçlarında geçersiz ya da süresi dolmuş misafir çerezi 401 üretmez; yok sayılır.
- Misafir akışı yalnız web'dedir (NFR-13). Mobilde davet linkiyle gelen kişi hesap açar; davet token'ı beta kodunun yerine geçer (ACC-03 AC2).
- Giriş, yükseltme, rol değişimi, birleştirme ve cihaz bağlamada oturum kimliği yenilenir. Eski kimlik aynı transaction'da geçersiz olur (SES-02).

**CSRF (WEB-03; 40 §8.4 ile aynı):**

- `__Host-csrf` = HMAC(oturum kimliği, rastgele değer). Oturum açılırken kurulur. HttpOnly değildir, çünkü aynı origin'deki web istemcisi değeri okuyup `X-CSRF-Token` başlığına koyar.
- Giriş yanıtları kolaylık için aynı değeri `csrfToken` alanında da döner.
- Ayrı bir `GET /v1/auth/csrf` ucu **yoktur**; önceki taslaktaki uç aynı origin kararıyla gereksizleşti ve kaldırıldı.
- Oturumsuz POST'larda token yoktur; yalnız `Origin` allowlist kontrolü uygulanır. Bunlar: OTP isteği, davetle katılma, cihaz bağlama, bekleme listesi ve onay bağlantısı (0056), anonim Radar/AI.
- Uyuşmazlık 403 `csrf-failed` döner. İstemci sayfayı yeniler ve isteği bir kez tekrarlar.

**OTP amaçları** (AUT-03 amaç ayrımı):

| `purpose` | Ne zaman | Bağlama |
| --- | --- | --- |
| `login` | Giriş ya da yeni hesap | — |
| `guest_upgrade` | Misafir hesap açar (ACC-04) | Challenge, misafir çerezindeki üyeye bağlanır |
| `guest_rejoin` | Misafir başka cihazdan e-postayla plana döner (GRP-03 AC4) | `inviteToken` ile plan |
| `guest_merge` | Misafir iki kaydını kendisi birleştirir (PRD §6.5, `method = self_email`) | Misafir çerezindeki kaynak üye |
| `link_identity` | OIDC kimliği mevcut e-posta hesabına bağlanır (ACC-02 AC1) | OIDC girişimi |

**Akış 1 — Web'de e-posta koduyla giriş:**

```mermaid
sequenceDiagram
    autonumber
    participant B as Tarayıcı (web)
    participant A as api (/v1)
    participant R as Redis (sınır)
    participant D as PostgreSQL
    participant Q as Outbox + e-posta
    B->>A: POST /v1/auth/otp/request {email, purpose=login}<br/>Origin: https://<alan>
    A->>A: Origin allowlist (oturumsuz POST)
    A->>R: e-posta 5/saat, IP 20/saat
    alt eşik aşıldı
        A-->>B: 429 captcha-required
    else eşik içinde
        A->>D: challenge yaz (kod HMAC, 10 dk, 0/5 deneme)
        A->>Q: outbox: kod e-postası (sabit origin, MAIL-01)
        A-->>B: 202 {challengeId} (hesap var/yok aynı yanıt)
    end
    B->>A: POST /v1/auth/otp/verify {challengeId, code, client=web}
    A->>D: challenge kilitle, kodu karşılaştır, atomik tüket
    alt kod yanlış, süresi geçmiş ya da kullanılmış
        A-->>B: 400 otp-invalid (5. yanlışta challenge yanar)
    else doğru
        A->>D: oturum aç (yeni kimlik, SES-02)
        A-->>B: 200 AuthResult + Set-Cookie __Host-sid, __Host-csrf
    end
```

**Akış 1a — e-postadaki giriş bağlantısı (D2-01; AUT-02, sahip kararı 17.12.2026):**

- Sorun: Saldırgan kurbanın adresine kod isteyip yanlış kodlarla girişimi kilitleyebilir ve e-posta kotasını doldurabilir. Kurban girişim kimliğini bilmediği için kutusundaki kodları kullanamaz.
- Çözüm: `login` amaçlı her kod e-postası, kodla aynı girişime bağlı tek kullanımlık bir bağlantı da taşır (`/giris/baglanti#<token>`; 256 bit, veritabanında yalnız HMAC'i, `identity.otp_challenge.link_hmac`).
- Bağlantı girişim kimliği istemez. Yanlış kod sayacı bağlantıyı yakmaz: kurban, kilitlenen ya da kota dolduran isteklerin e-postalarındaki bağlantılarla girer.
- Kod ve bağlantı aynı girişimi tüketir; biri kullanılınca ikisi de geçersiz. Süre 10 dk (kodla aynı).
- Uç: `POST /v1/auth/otp/link` (`verifyOtpLink`; gövde `OtpLinkInput`: `token`, `client`, isteğe bağlı `betaInviteCode` ve `deviceName`). Yanlış, kullanılmış ya da süresi geçmiş bağlantı 400 `otp-invalid`; biçimi bozuk token 422. Hız sınıfı `auth-otp-link` (IP başına 10 dakikada 30).
- Web sayfası `/giris/baglanti` token'ı yalnız `#` parçasından okur (sunucu loglarına ve Referer'a gitmez). Kullanıcı düğmeye basınca POST eder; sayfa açılır açılmaz giriş yapmaz. Giriş sonrası hangi hesapla girildiği gösterilir (giriş CSRF'ine karşı).
- CAPTCHA'lı ek kod tavanı e-posta başına 10 dakikada 1'e indi: bağlantı, açık kalan her girişimin süresi boyunca kurtarma yolu olduğundan tavan, e-posta kutusunu doldurmayı sınırlar.

**Akış 2 — Apple/Google ile giriş (OIDC):**

```mermaid
sequenceDiagram
    autonumber
    participant B as Tarayıcı
    participant A as api
    participant P as Kimlik sağlayıcı
    B->>A: POST /v1/auth/oidc/google/start {client=web}
    A->>A: state, nonce, PKCE S256 doğrulayıcı; girişime bağla
    A-->>B: 201 {attemptId, authorizationUrl} + Set-Cookie (girişim, 10 dk)
    B->>P: yetkilendirme (code + PKCE + state + nonce)
    P-->>B: yönlendirme (code, state)
    B->>A: POST /v1/auth/oidc/google/callback {attemptId, code, state}
    A->>A: state ve girişim çerezi eşleşmesi; girişim tek kullanımlık
    A->>P: code + PKCE doğrulayıcı ile token değişimi
    P-->>A: ID token
    A->>A: imza, iss, aud, exp, nonce doğrula (TOK-01, TOK-03)
    alt e-posta başka hesapta kayıtlı ve kimlik bağlı değil
        A-->>B: 409 account-link-required (link_identity kodu gerekir)
    else
        A-->>B: 200 AuthResult + Set-Cookie __Host-sid, __Host-csrf
    end
```

Mobilde yerel SDK, `start` yanıtındaki `nonce` ile ID token alır; `callback` ID token'ı aynı kurallarla doğrular.

**Akış 3 — Mobil refresh döndürme ve yeniden kullanım tespiti (SES-05):**

```mermaid
sequenceDiagram
    autonumber
    participant M as Mobil uygulama
    participant A as api
    participant D as PostgreSQL
    M->>A: GET /v1/trips (Bearer, süresi dolmuş)
    A-->>M: 401 unauthenticated + WWW-Authenticate: Bearer error="invalid_token"
    M->>A: POST /v1/auth/refresh {refreshToken=R1}
    A->>D: R1 ve aileyi kilitle (FOR UPDATE)
    alt R1 kullanılmamış (ya da tolerans penceresinde)
        A->>D: R1 used_at, R2 yaz (parent=R1)
        A-->>M: 200 {accessToken, refreshToken=R2}
        M->>A: GET /v1/trips (yeni Bearer) tek tekrar
    else R1 daha önce kullanılmış, pencere dışı
        A->>D: aileyi iptal et, güvenlik olayı (high)
        A-->>M: 401 → giriş ekranı
    end
```

**Akış 4 — Misafir katılımı ve hesaba yükseltme (claim):**

```mermaid
sequenceDiagram
    autonumber
    participant B as Tarayıcı (misafir)
    participant A as api
    participant D as PostgreSQL
    B->>A: GET /v1/invites/{token}
    A-->>B: 200 önizleme + ogImageUrl, ya da 404 invite-unavailable
    B->>A: POST /v1/invites/{token}/join {displayName}<br/>Idempotency-Key, Origin
    A->>D: token hash ile davet kilitle, kullanım +1, üye ve misafir oturumu (tek transaction)
    A-->>B: 201 {memberId, role=guest} + Set-Cookie __Host-gsid, __Host-csrf
    Note over B,A: Haftalar sonra misafir hesap açar
    B->>A: POST /v1/auth/otp/request {email, purpose=guest_upgrade}
    A-->>B: 202 {challengeId}
    B->>A: POST /v1/auth/otp/verify {challengeId, code, client=web}
    A-->>B: 200 AuthResult {claimableGuestMembership} + __Host-sid
    B->>A: POST /v1/me/guest-memberships/claim {memberId}<br/>__Host-sid + __Host-gsid, Idempotency-Key, X-CSRF-Token
    A->>D: misafir üyeyi kilitle, koşullu bağla (user_id IS NULL), misafir oturumlarını iptal et
    A-->>B: 200 {outcome=linked} + yeni __Host-sid; __Host-gsid silinir
```

Hesap planda zaten üyeyse `claim` 409 `already-member` döner. Kullanıcı onay verirse `allowMerge=true` ile tekrarlanır ve iki kayıt birleştirilir ([41-data-model.md](41-data-model.md) §10.4). Birleştirme GRP-14 ikinci parçasıyla uygulandı: yanıt `outcome = merged`, hesabın mevcut üyeliğinin kimliği ve rolüyle döner (GRP-14 uygulama notu).

**Akış 5 — Birleştirmeden sonra diğer cihazı bağlama (PRD §6.5):**

```mermaid
sequenceDiagram
    autonumber
    participant T as Hedef üyenin cihazı (oturum açık)
    participant O as Diğer cihaz (oturumu iptal edilmiş)
    participant A as api
    participant R as Redis (sayaç)
    participant D as PostgreSQL
    T->>A: POST /v1/trips/{tripId}/members/me/device-link-codes<br/>X-CSRF-Token
    A->>D: önceki açık kodu iptal et, yeni kod (HMAC, 10 dk)
    A-->>T: 201 {code: "7KQ4M9TX", expiresAt} (yalnız bir kez)
    Note over T,O: Kişi kodu diğer cihaza yazar
    O->>A: POST /v1/trips/{tripId}/device-links {code}<br/>Origin (oturumsuz)
    A->>R: plan + IP başarısız deneme sayacı
    alt 10 dakikada 5 başarısız deneme
        A->>D: plandaki açık kodların hepsini iptal et, device_link.bruteforce olayı
        A-->>O: 429 rate-limited
    else kod doğru, açık, üreten oturum geçerli
        A->>D: UPDATE … SET consumed_at = now() WHERE consumed_at IS NULL … (tek kullanım)
        A-->>O: 200 {memberId, role} + Set-Cookie __Host-gsid, __Host-csrf
    else kod yanlış / süresi dolmuş / kullanılmış / plan yok
        A-->>O: 400 device-link-code-invalid (ayırt edilmez)
    end
```

**Akış 6 — Çıkış ve iptal (SES-04):**

```mermaid
sequenceDiagram
    autonumber
    participant C as İstemci
    participant A as api
    participant D as PostgreSQL
    participant S as Açık SSE akışları
    C->>A: POST /v1/auth/logout (web: çerez + CSRF; mobil: Bearer + refresh)
    A->>D: oturumu iptal et; mobilde refresh ailesini iptal et
    A->>S: bu oturumun akışlarını kapat (error: session_revoked)
    A-->>C: 204 + süresi geçmiş Set-Cookie
    Note over A,D: Hesap silme, üyelikten çıkarma ve birleştirmede aynı iptal uygulanır
```

**Yeniden kimlik doğrulama (istemci):**

- Şu işlemler son 10 dakikada giriş ister; aksi halde 401 `reauth-required`:
  - Hesap silme (`DELETE /v1/me`)
  - IBAN kaydetme (`PUT /v1/me/payout-info`)
  - Veri dışa aktarma (`POST /v1/me/export`)
- İstemci kullanıcıyı `login` amaçlı yeni kodla doğrular. Oturum kimliği yenilenir ve `authenticatedAt` güncellenir.

**Diğer kurallar:**

- **Silme bekleyen hesap (ACC-05):** 14 gün içinde girişte okuma dahil bütün uçlar 403 `account-pending-deletion` döner. Açık kalanlar: `GET /v1/me` (durum ve silme tarihi), `POST /v1/me/restore`, `DELETE /v1/me`, çıkış ve giriş uçları. Kullanıcı önce `POST /v1/me/restore` çağırır.
- **Kapalı beta (ACC-03):** yeni hesap için beta kodu gerekir; yoksa 403 `beta-invite-required`. Beta kodunun yerine geçenler:
  - Mobilde plan davet token'ı.
  - Web'de (bayrak açıksa) geçerli misafir çerezi.
- **Cihaz bağlama oturumu plan kapsamındadır.** Kayıtlı bir üyeye bağlanan cihaz da yalnız o planda işlem yapabilir. Hesap düzeyi işlemler (IBAN, hesap, dışa aktarma, diğer planlar) bu oturumla yapılamaz.

**Uygulama notu (11.12.2026, E1 ilk dilim):** Web'de e-posta koduyla giriş, kapalı beta davet kodu, `__Host-` oturum çerezi, imzalı CSRF ve çıkış uygulandı (`apps/api/src/modules/identity`, `apps/api/src/platform/access.ts`). Kararlar:

- Her ucun kimlik gereksinimi spec'teki `x-identity` değerinden üretilir (`@travel/contract/operations`; 9 metin değeri sabit bir kümeye eşlenir). Bilinmeyen değer üretimi durdurur. İstemci spec'inde admin kimliği, admin spec'inde admin dışı kimlik varsa da üretim durur. Böylece `api` sürecinde admin uç tanımı çalışma anına ulaşamaz.
- Gövde doğrulaması spec'teki istek şemasıyla yapılır (elle yazılmış DTO yok): bilinmeyen alan 422 `unknown_field`, JSON dışı içerik 415.
- `Origin` kuralı:
  - `Origin` başlığı varsa allowlist'te olmalı (`WEB_ORIGINS`). `Sec-Fetch-Site` varsa `same-origin` ya da `none` olmalı.
  - Çerezle kimliği doğrulanan durum değiştiren isteklerde ayrıca imzalı CSRF token'ı zorunlu.
  - `Origin` başlığı ve çerez taşımayan istek (mobil, sunucu) kabul edilir. Tarayıcı POST'ta her zaman `Origin` gönderdiği için bu yol CSRF taşıyamaz.
- Bu dilimde desteklenmeyenler 422 `unsupported_combination` döner: `purpose` olarak `login` dışındaki değerler, `client=mobile`, `tripInviteToken`. Bunlar misafir ve mobil dilimlerle gelecek.
- Davet kodu her zaman zorunlu. Açık kayıt için `signup_via` değeri tanımlı değil; bu yüzden ayarla kapatılamaz.
  - Admin paneli gelene kadar kodu operatör komutu üretir (`pnpm --filter @travel/api beta-invite`). Komut tablo sahibi rolle bağlanır ve denetim kaydı yazar.
  - Geçersiz, süresi dolmuş ya da kullanımı dolmuş kod aynı yanıtı alır: 403 `beta-invite-required`. Bu durumda challenge tüketilmez; kullanıcı aynı kodla davet kodunu ekleyip yeniden deneyebilir.
- CAPTCHA (AUT-02 düzeltmesi, 17.12.2026; ayrıntı [56-guvenlik-kanit.md](56-guvenlik-kanit.md)):
  - Eşik aşılınca geçerli `captchaToken` isteği geçirir. Geçen istekler tavanla sayılır: e-posta başına 10 dakikada 1 (D2-01 ile saatte 10'dan indi), IP başına saatte 60 ek kod (Varsayım).
  - hCaptcha'da her akışın kendi site anahtarı var (`CAPTCHA_SITE_KEY_OTP_REQUEST`, `CAPTCHA_SITE_KEY_TRIP_JOIN`; D2-05). Sunucu doğrulamada işlemin anahtarını gönderir; başka akışın widget'ında alınan token reddedilir. Turnstile'da amaç bağı `action` ile.
  - Token atomik tek kullanımlıktır: sağlayıcıya sorulmadan önce Valkey'de tüketilir. Sağlayıcı ya da depo yoksa 503 `service-unavailable` (spec'e eklendi).
  - IP boyutundaki aşımda token, CSRF ve gövde doğrulandıktan sonra değerlendirilir.
  - Sağlayıcı yapılandırılmamışsa (yalnız local/ci) eşik aşımı pencere bitene kadar ret demektir; staging/prod sağlayıcısız başlamaz.
  - Aynı kural plana katılmada da geçerli (`JoinInput.captchaToken`, GRP-03 AC5); token idempotency parmak izine girmez.
- Kapalı betada yalnız ASCII e-posta kabul edilir. Neden: ASCII dışı karakterlerde PostgreSQL `lower()` ile JavaScript'in küçük harf dönüşümü ayrışabiliyor.
- Spec düzeltmesi: `User.displayName` artık `null` olabilir. Yeni hesapta ad henüz yok; veri modeli de NULL'a izin veriyor.
- Yerelde e-posta dosyaya yazılır (`MAIL_TRANSPORT=file`; staging/prod'da reddedilir). Üretimde ileti aynı makinedeki posta aktarıcısına verilir: `MAIL_TRANSPORT=smtp` (yalnız yerel döngü) ya da `MAIL_TRANSPORT=sendmail` (aktarıcının komutu; Karar 28) (21.12.2026, Karar 26).

**Uygulama notu (25.12.2026, G-69; Karar 30): sitede şifreyle giriş.** `loginWithPassword` (`POST /v1/auth/password/login`), `putMyPassword` ve `deleteMyPassword` (`PUT` ve `DELETE /v1/me/password`). Kod: `apps/api/src/modules/identity/passwords.ts`; veritabanı: migration `0089_user_password.sql`. Kontroller: PWD-01, PWD-03, PWD-04, AUT-02, AUT-03, AUT-05, SES-04, LOG-01, LOG-02.

- **E-posta koduyla giriş her hesapta açık kalır.** Şifre isteğe bağlı ikinci yoldur; yalnız web oturumu açar.
- **Kayıt ve "şifremi unuttum" aynı yoldur:** önce e-posta kodu, sonra yeni şifre. Ayrı sıfırlama bağlantısı ve belirteci yoktur; adresin sahibi olduğunu kod kanıtlar.
- **Kural:** en az 15, en çok 128 karakter; büyük harf ya da simge zorunluluğu yok. Yaygın, sıralı, yinelenen ya da ad, e-posta ve site adı içeren şifre 422.
- **Yanıt ayırt edilmez:** bilinmeyen adres, şifresiz hesap, yanlış şifre ve askıdaki hesap aynı 400 `login-invalid`; hesap yoksa da aynı maliyetle sahte özet hesaplanır.
- **Hassas işlem kod ister:** şifreyle açılan oturum (`identity.session.password_only`) IBAN, veri dökümü, hesap silme ve şifre değiştirme için yetmez; 401 `reauth-required`.
- **Değişince:** öbür bütün web ve mobil oturumlar kapanır; hesaba `password_changed` e-postası gider.
- **Bayrak:** `auth.password.enabled` (panelde A-15). Kapalıyken giriş ve belirleme 404; var olan şifreyi kaldırmak açık kalır. Site `GET /v1/client-config` ile hangi yolların açık olduğunu öğrenir.
- **Test:** `password-login.int.test.ts` (7), `migrations.int` 0089, `password-policy.unit`, `apps/web/lib/login-form.test.ts`.

### Açık soru

- **E-posta gönderimi** (giriş kodu, MAIL-01): karar verildi (20.12.2026, Karar 26): kendi posta sunucumuz; aktarım yazıldı (G-100). Açık kalan: alan adına SPF, DKIM ve DMARC kayıtlarının girilmesi ve ilk teslim sınaması (MAIL-02).
- **CAPTCHA sağlayıcısı** (AUT-05): kod Turnstile ve hCaptcha'yı destekler; Turnstile önerildi ([56](56-guvenlik-kanit.md) Öneri). Hesap açılmadı. Kişisel veri aktarımı ve çerez etkisi **[HUKUK-UZMAN]**.
- **ASCII dışı (SMTPUTF8) e-posta adresleri** açık betada kabul edilecek mi? Kabul edilecekse veritabanı ve uygulama aynı Unicode küçük harf kuralını kullanmalı.
- **Aydınlatma metni:** giriş ekranında yalnız taslak notu var. Yeni hesapta `privacy_notice / shown` kaydı yazılıyor. Bu kaydın yeterliliği ve metnin içeriği **[HUKUK-UZMAN]**.
- **`link_identity` amacı:** Koordinatör kararıyla (11.12.2026) [41-data-model.md](41-data-model.md) `otp_challenge.purpose` listesine eklendi. ACC-02 ile uygulandı (17.12.2026): kod bağlama bekleyen OIDC girişimine bağlanır (`otp_challenge.oidc_attempt_id`).
- **Organizatör yetkili cihaz bağlama** (koordinatör ara kararı 11.12.2026: aşağıdaki öneri kabul edildi; ürün sahibi onayı bekliyor). Kayıtlı organizatör ya da ortak organizatör üyesine cihaz bağlama koduyla bağlanan bir cihaz, plan içinde organizatör yetkisi taşımalı mı? Öneri: bu oturumda organizatör işlemleri 403 `account-required` dönsün; kişi hesabıyla giriş yapsın. PRD'de açık değil.
- **Birden çok plana misafir bağlantısı.** Bir tarayıcı aynı anda birden çok plana misafir olarak bağlanabilmeli mi? Şimdilik hayır: ikinci plana katılım 409 `guest-session-conflict` döner ya da `replaceGuestSession=true` ile değiştirilir.
- **Mobil uygulama doğrulaması.**
  - iOS App Attest ayrıntıları doğrulanamadı.
  - Play Integrity için doğrulananlar ([developer.android.com/google/play/integrity/overview](https://developer.android.com/google/play/integrity/overview), erişim: 11.12.2026):
    - Sonuçlar `appIntegrity`, `deviceIntegrity` ve `accountDetails` alanlarında gelir.
    - Standart ve klasik istek türleri var; varsayılan kota günde 10.000 istek.
    - Google, bu kontrolün tek kötüye kullanım önlemi olmamasını ve önce telemetri toplanıp kademeli zorlanmasını öneriyor.
- **Mobil erişim token'ının iptali** 15 dakikalık ömre mi bırakılır, yoksa `sid` üzerinden her istekte oturum kontrolü mü yapılır? SES-M kararı (17.12.2026): her istekte `sid` ailesi ve hesap durumu veritabanında denetlenir; iptal hemen etkili (SES-04). Açık kalan: bu sorgunun Valkey önbelleğine alınması (PERF dilimi; önbellek iptalde silinmeli).

---

## 4. Yetkilendirme

### Doğrulanmış

**PRD §6.2 izin matrisi ve kuralları** ([30-prd.md](30-prd.md) §6.2):

- Kurallar sunucuda nesne, rol ve durum birlikte kontrol edilerek uygulanır.
- Misafir oturumu başka bir planın kimliğini denediğinde 403 değil 404 döner.

**PRD §10 admin rolleri:**

| Rol | Yetki | Sınır |
| --- | --- | --- |
| `ops_editor` | Taslak ve fotoğraf | Yayınlayamaz |
| `ops_verifier` | Doğrulama ve yayın | Kendi değişikliğini onaylayamaz |
| `moderator` | Kuyruk ve acil kaldırma | Veri düzenleyemez |
| `support` | Maskeli görünüm, misafir birleştirme, silme talebi | Dışa aktarma yok |
| `admin` | Roller, beta kodları, bayraklar, sıralama ve AI ayarları | Kendine rol veremez; rol değişikliği ikinci admin ister |

**Red-team kartları** (erişim: 11.12.2026):

| Kart | Konu |
| --- | --- |
| AZ-01 | İzin, kapsam, nesne ve durum birlikte |
| AZ-02 | Veri katmanında ikinci bariyer |
| AZ-03 | Önbellek, arama, dashboard ve export |
| AZ-04 | İç içe kimlikler ve sahipsiz kayıt |
| AZ-05 | Yönetici sınırı ve rol yaşam döngüsü |
| API-02 | Alan düzeyinde veri ve yazma izinleri |

**OWASP API3:2023** "Broken Object Property Level Authorization", aşırı veri ifşasını ve toplu atamayı (mass assignment) tek başlıkta topluyor ([OWASP API3:2023](https://owasp.org/API-Security/editions/2023/en/0xa3-broken-object-property-level-authorization/), erişim: 11.12.2026).

**[41-data-model.md](41-data-model.md):**

- Plan ve defter tablolarında satır düzeyi güvenlik (RLS) ikinci bariyer olarak açık.
- Dört göz kuralı veritabanında da zorlanıyor (`approved_by <> submitted_by`).
- Birleştirme isteğini yalnız kaynak ya da hedef üye onaylayabilir (§10.4).

### Varsayım

- Misafir ve kayıtlı üye aynı uçları kullanır. Fark rol (`guest`) ve hesap gerektiren işlemlerdedir; örneğin IBAN paylaşmak hesap ister (403 `account-required`).

### Öneri

**Karar sırası.** Her plan kapsamlı uçta aynıdır; testler bu sırayı doğrular.

| Adım | Kontrol | Başarısızsa |
| --- | --- | --- |
| 1 | Kimlik doğrulama ve kimlik türü (`x-identity`) | 401; yanlış tür 403 `account-required` |
| 2 | Plan kapsamı: `(tripId, aktör)` için etkin üyelik | **404** (varlık sızdırmama; AZ-04) |
| 3 | Plan rolü (`x-trip-roles`) | 403 `forbidden` |
| 4 | Plan durumu (`x-trip-states`, PRD §6.3) | 409 `invalid-state` |
| 5 | Nesne koşulu (`x-trip-roles-condition`; ör. kendi harcaması, transferin borçlusu) | 403 `forbidden` |
| 6 | Yol ve gövdedeki iç içe kimliklerin aynı plana ait olması (ör. `optionId`, `memberId`, `unitId`) | Yolda 404; gövdede 422 `reference_not_found` |
| 7 | Yazılabilir alan listesi (kapalı şema) | 422 `unknown_field` |
| 8 | Yanıt projeksiyonu: alanlar izleyiciye göre süzülür | — |

**404 mü, 403 mü (AZ-04):**

| Durum | Yanıt |
| --- | --- |
| Plan yok ya da istek sahibi üye değil | 404 |
| Kaynak (oylama, harcama, öğe, birleştirme isteği) başka planda ya da yok | 404 |
| Üye ama rolü yetmiyor (ör. üye davet üretmeye çalışıyor) | 403 |
| Rol yetiyor ama nesne koşulu tutmuyor (ör. başkasının harcamasını siliyor) | 403 |
| Davet token'ı yanlış, süresi dolmuş, iptal edilmiş, kullanım sınırı dolmuş ya da hiç yok; plan kapanmış | 404 `invite-unavailable`; hepsi aynı yanıt ve aynı metin (GRP-02 AC6) |
| OG davet görseli: imza yanlış ya da davet geçersiz | Aynı 404 |
| OG karar sayfası görseli: imza yok, yanlış ya da eski kararın; plan kapanmış ya da yok | Aynı 404 |
| Cihaz bağlama kodu: plan yok, kod yanlış, süresi dolmuş, kullanılmış ya da iptal | Aynı 400 `device-link-code-invalid` (plan varlığı sızdırılmaz) |
| Sahipsiz anonim Radar araması | Kimliğiyle okunabilir, `query.origin` null döner. Sahibi olan arama başkasına 404. |

**Kaynak grubuna göre yetki.** Tam liste §9 kataloğundadır; eşleme PRD §6.2'ye göre.

| Kaynak | Okuma | Yazma | Not |
| --- | --- | --- | --- |
| Plan (`/trips/{tripId}`) | Tüm roller | Organizatör ve ortak organizatör; silme yalnız organizatör | Durum geçişleri §6.3'e göre |
| Davet | Organizatör, ortak organizatör | Aynı | Token yalnız üretim yanıtında bir kez döner |
| Üyeler | Tüm roller (projeksiyonlu) | Rol: organizatör. Ad: kişinin kendisi. Çıkarma: org/co (organizatör hariç). | Kendi rolünü yükseltme yok |
| Birleştirme | — | Öneri (`organizer_proposal`): org/co. `self_email`: kaynak misafirin kendi oturumu. Onay: kaynak ya da hedef üye. | PRD §6.5; 41 §10.4 |
| Cihaz bağlama kodu | — | Üretme: üyenin kendi oturumu (her rol). Kullanma: kimliksiz, kodla. | Tek açık kod; 10 dk |
| Oylama | Tüm roller | Açma/kapama: org/co. Seçenek: ayar açıksa herkes. Oy: herkes. | Anonim oylamada isimli oy hiç dönmez |
| Karar | Tüm roller | Org/co | Eşzamanlı iki kilitten biri 409 |
| Maliyet tahmini | Tüm roller | Kombinasyon ve manuel kalem: org/co | `basis=decision` görünümü değişmez |
| Program / liste | Tüm roller | Ekleme herkes. Başkasınınkini silme: org/co. | — |
| Harcama | Tüm roller | Ekleme herkes. Kendi kaydını düzenleme herkes. Başkasınınkini düzenleme: org/co. | `cancelled` planda 409 |
| Transfer | Tüm roller | İşaretleme, yeniden işaretleme, geri alma: borçlu. Onay ve itiraz: alacaklı. | Durum makinesi §6 |
| IBAN (`/members/{memberId}/payout-info`) | Yalnız o alacaklıya borcu olan üye | — | Her görüntüleme denetim kaydına yazılır |

**Alan düzeyinde yazma (API-02, toplu atama).** İstemci şu alanları hiçbir gövdede gönderemez. Şemalar kapalıdır; bu alanlar gelirse 422 döner.

| Alan | Kim atar |
| --- | --- |
| `id`, `createdAt`, `updatedAt`, `tripId` | Sunucu |
| `status` (plan, transfer, oylama, birleştirme) | Yalnız geçiş uçları (`/status`, `/confirm`, `/cancel`, `/accept`…) |
| `role` | Yalnız `PATCH /members/{memberId}` ve yalnız organizatör |
| `userId`, `createdByMemberId`, `addedByMemberId`, `decidedByMemberId`, `requestedByMemberId`, `acceptedByMemberId` | Sunucu, oturumdan |
| `fromMemberId` (transfer) | Sunucu: her zaman isteyen üye |
| `observedBy`, `verifiedBy`, `submittedBy`, `uploadedBy` (admin) | Sunucu, admin oturumundan |
| `useCount`, `tokenHash`, `currentDecisionId`, `storage` (admin medya) | Sunucu |

**Alan düzeyinde okuma (aşırı veri ifşası):**

- Başka üyelerin kısıtlarından yalnız ilçe adı ve menzil döner. Koordinat, bütçe tutarı ve e-posta dönmez (GRP-05 AC2).
- `userId` ve e-posta hiçbir plan yanıtında yok.
- IBAN yalnız ilgili uçta ve yalnız borçluya döner; başka her yerde maskelidir (LED-04 AC2). IBAN gösteriminin 6493 ve KVKK açısından değerlendirmesi avukat görüşüne bağlıdır **[HUKUK-UZMAN]** ([30-prd.md](30-prd.md) S-04).
- Anonim oylamada oy veren ile seçenek eşleşmesi API'de hiç dönmez (GRP-06 AC5).
- AI ayrıştırma yanıtı yalnız taslak ve çipleri döner. LLM ara şeması (`AiParseResult`) ve maske eşlemesi dönmez (§8).
- Admin destek görünümü maskelidir (§10).

**Admin yetkisi:**

- Her admin operasyonunda `x-admin-roles` yazar.
- Rol, her istekte veritabanındaki güncel değerden okunur; oturumda önbelleklenmez (AZ-05, SES-02).
- Dört göz kuralları §10'da.

### Açık soru

- **Başkası adına harcama.** Bir üye, ödeyeni başka bir üye olan harcama girebilir mi? Spec şimdilik `payerMemberId` alanını plan üyesi olmak şartıyla serbest bırakıyor. Kötüye kullanımı sınırlamak için "ödeyen kendisi değilse ödeyene bildirim" gibi bir kural gerekebilir. PRD'de açık değil.
- **Misafirin kendi program öğesini silmesi** PRD §6.2'de açık değil. Spec, üye ve misafire yalnız kendi öğesini silme izni veriyor.
- **Birleştirme önerisini reddetme ucu yok.** [41-data-model.md](41-data-model.md) `rejected` durumunu tanımlıyor, PRD Ek A.8'de ret ucu yok. Bu turda öneri süresi dolunca `expired` olur. `.../merge-requests/{requestId}/reject` eklenmeli mi?

---

## 5. İstek ve yanıt kuralları

### Doğrulanmış

**PRD Ek A.8 kuralları:**

- JSON gövde alanları camelCase, veritabanı snake_case.
- Hata biçimi RFC 9457 `application/problem+json`: `type`, `title`, `status`, `detail`, `instance`, `requestId`, `errors[]`.
- Sayfalama imleç tabanlı: `?cursor=&limit=` (en fazla 100).

**RFC 9457** ([rfc-editor.org/rfc/rfc9457](https://www.rfc-editor.org/rfc/rfc9457), erişim: 11.12.2026):

- RFC 7807'nin yerini alır.
- Problem nesnesine uzantı üyeleri eklenebilir; tanımayan istemci bunları yok sayar.
- `type` URI'sinin çözülebilir olması zorunlu değildir.

**RFC 9110:** 426 (Upgrade Required) yanıtı `Upgrade` başlığı taşımak zorundadır. Bu yüzden eski istemci sürümü için 426 değil 400 `client-version-unsupported` kullanılır ([rfc-editor.org/rfc/rfc9110](https://www.rfc-editor.org/rfc/rfc9110), erişim: 11.12.2026).

### Varsayım

- JSON gövde sınırı 64 KiB. Fotoğraf yükleme yalnız admin'de ve önceden imzalı URL ile yapılır; API gövdesinden geçmez.
- Problem `type` taban URI'si `https://example.internal/problems/<code>` (örnek; çözülmesi gerekmez).

### Öneri

**Biçim kuralları:**

| Konu | Kural |
| --- | --- |
| İçerik türü | İstek `application/json; charset=utf-8`; başkası 415 `unsupported-media-type`. Yanıt `application/json`; hata `application/problem+json`; anlatım `text/event-stream`. |
| Alan adları | camelCase. Para alanları `…Kurus` sonekiyle. Zaman alanları `…At`, tarih alanları `…Date`/`…On`. |
| Kimlikler | UUIDv7, küçük harf, metin. İstemci kimlik üretmez (ADM-03 AC1 dahil). |
| Zaman | `date-time` alanları UTC, ISO 8601, `Z` ile (ör. `2026-12-11T09:30:00Z`). |
| Tarih | Takvim günü alanları (`date`) Europe/Istanbul yerel günüdür (ör. konaklama tarihi). |
| Süre | Dakika, tam sayı (`maxDriveMinutes`, `longestDriveMinutes`). |
| Para | Kuruş, tam sayı (int64), para birimi alanı `TRY`. Aralıklar `{minKurus, maxKurus, currency}`. Ondalık sayı ve biçimlendirilmiş metin yok; biçimlendirme istemcide yapılır (tr-TR). |
| Metin | Sunucu NFC'ye normalize eder ve baş/son boşluğu kırpar (PRS-01). Bütün kullanıcı metinleri ve AI çıktısı düz metin olarak render edilir (WEB-01, AI-02 AC4). |
| Boş değer | Yanıtta şemada `required` olan alan her zaman bulunur; değer yoksa `null`. Diziler boşsa `[]`, `null` değil. |
| PATCH | Gövdede olmayan alan değişmez. `null` yalnız `nullable` alanlarda "temizle" demektir. `version` zorunludur. |
| Bilinmeyen alan | İstek gövdesinde 422 (`unknown_field`). Yanıtta istemci bilinmeyen alanı yok sayar (§11). |
| Sorgu parametresi | Kapalı liste: tanımsız parametre 422 (`#/query/<ad>`, `unknown_field`), yinelenen parametre 422 (`duplicate_parameter`). Rastgele parametreyle önbellek atlatmayı da engeller. **Uygulama notu (11.12.2026):** `422` yanıtı tanımlı olmayan operasyonlara, uygulandıkça spec'te eklenir; ilki `GET /v1/tags`. |
| Enum | İstemci tanımadığı enum değerini güvenli varsayılana çevirir (ör. bilinmeyen `weatherStatus` → `unavailable` gibi). |

**Problem `type` katalogu.** `code` uzantı alanı `type` URI'sinin son parçasıdır; istemciler dallanmayı `code` ile yapar.

| `code` | HTTP | Ne zaman | İstemci davranışı |
| --- | --- | --- | --- |
| `malformed-json` | 400 | Gövde ayrıştırılamıyor | Hata kaydı; kullanıcıya genel mesaj |
| `ambiguous-credentials` | 400 | Çerez ve Bearer birlikte (SES-01) | Hata; istemci hatası |
| `idempotency-key-missing` | 400 | Zorunlu `Idempotency-Key` yok | Anahtar üretip tekrar |
| `otp-invalid` | 400 | Kod yanlış, süresi geçmiş ya da kullanılmış (ayırt edilmez) | Kodu yeniden iste |
| `login-invalid` | 400 | E-posta ya da şifre yanlış; bilinmeyen adres, şifresiz hesap ve askıdaki hesap da aynı yanıtı alır (G-69; AUT-02) | "E-posta ya da şifre yanlış"; kodla giriş önerilir |
| `oidc-failed` | 400 | Apple/Google girişi tamamlanamadı: girişim yok ya da başka tarayıcının, `state` uyuşmuyor, kod kullanılmış, sağlayıcı yanıtı ya da ID token geçersiz, sağlayıcı doğrulanmış e-posta vermedi (ayırt edilmez; neden güvenlik olayında) | Girişi yeniden başlat; olmazsa e-posta kodu |
| `device-link-code-invalid` | 400 | Cihaz bağlama kodu geçersiz (ayırt edilmez) | Diğer cihazda yeni kod |
| `client-version-unsupported` | 400 | `X-Client-Version` asgari sürümün altında; gövdede `minimumVersion` | Güncelleme ekranı |
| `unauthenticated` | 401 | Oturum yok ya da geçersiz | Mobil: bir kez refresh; web: giriş |
| `reauth-required` | 401 | Hassas işlem için son 10 dk'da giriş gerekli | Yeniden doğrulama akışı |
| `forbidden` | 403 | Rol ya da nesne koşulu tutmuyor | Mesaj; tekrar yok |
| `csrf-failed` | 403 | CSRF token'ı ya da `Origin` uyuşmuyor | Sayfayı yenile, bir kez tekrar |
| `account-required` | 403 | Misafir hesap gerektiren işlem deniyor | "Hesap aç" çağrısı |
| `beta-invite-required` | 403 | Kapalı betada kodsuz hesap açma | Beta kodu ekranı |
| `account-pending-deletion` | 403 | Silme bekleyen hesapla yazma | "Silmeyi geri al" |
| `not-found` | 404 | Kaynak yok ya da erişim yok (AZ-04) | Liste ekranına dön |
| `invite-unavailable` | 404 | Davet geçersiz (GRP-02 AC6) | "Organizatörden yeni link isteyin" |
| `version-conflict` | 409 | `version` uyuşmuyor; gövdede `currentVersion` ve `current` | Güncel hali göster, kullanıcı karar verir |
| `invalid-state` | 409 | Plan ya da nesne durumu işleme izin vermiyor | Ekranı yenile |
| `resource-limit-reached` | 409 | Sınır doldu; gövdede `limit` (ör. `trip_members`, `cost_manual_items`) | Mesaj |
| `idempotency-in-progress` | 409 | Aynı anahtarla ilk istek hâlâ işleniyor | `Retry-After` kadar bekle, aynı anahtarla tekrar |
| `already-member` | 409 | `claim`: hesap planda zaten üye | Birleştirme onayı sor |
| `guest-already-claimed` | 409 | Misafir kaydı başka hesaba bağlı | Giriş ekranı |
| `guest-session-conflict` | 409 | Tarayıcı başka plana misafir olarak bağlı | Hesap aç ya da değiştir |
| `account-link-required` | 409 | Apple/Google'ın doğruladığı e-posta mevcut bir hesapta; otomatik bağlanmaz (ACC-02 AC1) | Aynı tarayıcıda `link_identity` kodu iste ve doğrula |
| `payload-too-large` | 413 | Gövde sınırı aşıldı | Hata |
| `unsupported-media-type` | 415 | JSON dışı gövde | Hata |
| `validation-failed` | 422 | Şema ya da iş kuralı hatası; `errors[]` | Alan hatalarını göster |
| `idempotency-key-reused` | 422 | Aynı anahtar farklı gövdeyle | Yeni anahtar üret |
| `rate-limited` | 429 | Hız sınırı | `Retry-After` kadar bekle |
| `captcha-required` | 429 | Risk eşiği aşıldı; CAPTCHA gerekli (AUT-05) | CAPTCHA göster, token ile tekrar |
| `internal-error` | 500 | Beklenmeyen hata; ayrıntı sızdırılmaz (EXC-01) | Genel mesaj + `requestId` |
| `ai-unavailable` | 503 | AI kapalı, bütçe dolu, zaman aşımı ya da AI servisi yok; `reason` ∈ `disabled`, `budget_exhausted`, `timeout`, `unavailable` (AI-0) | Sessizce forma / şablona dön |
| `service-unavailable` | 503 | Bağımlı servis geçici olarak yok | `Retry-After` ile tekrar |

Admin API ek tipleri §10'da: `mfa-required` (401), `four-eyes-violation` (403), `self-role-change-forbidden` (403), `last-admin` (409), `publish-preconditions-failed` (422). Panelden kayıt, şifre yenileme ve isteğe bağlı SSO (ADM-14, 21.12.2026) dört tip ekler:

| `code` | HTTP | Ne zaman | İstemci davranışı |
| --- | --- | --- | --- |
| `invalid-token` | 400 | E-postadaki kayıt doğrulama ya da şifre yenileme bağlantısı yok, süresi geçmiş, kullanılmış, yeni istekle geçersizleşmiş ya da başka amacın bağlantısı (ayırt edilmez) | "Bağlantı geçersiz" ve yeni bağlantı isteme yolu |
| `registration-closed` | 403 | Panelden kayıt bu kurulumda kapalı (staging/prod'da `ADMIN_REGISTER_EMAIL_DOMAINS` yok) | "Kayıt şu an kapalı." |
| `phone-disabled` | 403 | Telefonla giriş bu kurulumda kapalı (`ADMIN_PHONE_LOGIN=false`; staging/prod varsayılanı): kod isteği ve kod doğrulama | Telefon düğmesini gizle (`GET /admin/v1/auth/methods` `phone: false`), şifreli girişe yönlendir |
| `sso-disabled` | 403 | Kurumsal SSO yapılandırılmamış (altı `ADMIN_OIDC_*` değeri yok): SSO başlatma, dönüş ve SSO ile yeniden doğrulama | Şirket hesabı düğmesini gizle (`GET /admin/v1/auth/methods`), şifreli girişe yönlendir |
| `conflict` | 409 | Kayıt doğrulandı ama kullanıcı adı ya da adres bu arada alınmış; hesap açılmadı, kayıt kapandı | Yeniden kayıt formu |

Kayıt ve yenileme uçlarında alan hataları ötekilerle aynı biçimde `422 validation-failed` ve `errors[]` ile döner. Admin spec'inde `ValidationError.code` listesine beş değer eklendi: `email-domain`, `too-short`, `too-long`, `common`, `context` (ayrıntı §10). Telefonla giriş (ADM-15) bir değer daha ekler: `phone-country` (`/phone`, izinli ülke kodu dışında numara; ayrıntı §10).

**Doğrulama hataları (422, INP-01):**

- `errors[]` öğeleri `pointer` (RFC 6901 JSON Pointer; sorgu parametresinde `#/query/<ad>`, başlıkta `#/header/<ad>`), `code` ve isteğe bağlı `params` taşır.
  - Uygulama notu (13.12.2026): spec'teki `ValidationError` şemasında `params` yok (yalnız `pointer`, `code`, `detail`). Yanıtlar spec'e uyar ve `params` taşımaz; sınır değeri `detail` metnindedir. PLC-04'teki `params` ve `maxLength` kodu bu dilimde düzeltildi (`max_length`). `params` gerekirse önce spec'e eklenmeli.
- `code` değerleri: `required`, `type`, `min`, `max`, `min_length`, `max_length`, `pattern`, `enum`, `unknown_field`, `duplicate_parameter`, `format`, `invariant`, `reference_not_found`, `origin_outside_tr`, `shares_sum_mismatch`, `unsupported_combination`.
- Ham kullanıcı girdisi hata gövdesine yansıtılmaz ve loglanmaz (LOG-02).
- Tekrarlanan sorgu parametresi (`?limit=5&limit=100`) 422 `duplicate_parameter` alır. Ayrıştırıcı farkı riskine karşı ilk ya da son değer seçilmez (PRS-01).

**Sayfalama:**

- İstek: `?cursor=<opak>&limit=<n>`.
  - İstemci API'sinde varsayılan 20, en fazla 100.
  - Admin API'sinde varsayılan 50, en fazla 100.
- Yanıt: `{ "items": [...], "page": { "nextCursor": "...", "limit": 20 } }`. `nextCursor = null` son sayfadır.
- İmleç sunucu tarafında imzalıdır ve sorgu parametrelerine bağlıdır. Başka sorguda kullanılan imleç 422 alır.
- Toplam sayı dönülmez (maliyet ve sızıntı).

**Filtreleme ve sıralama:**

- Genel bir filtre dili yoktur. Her liste ucu adlandırılmış, tiplenmiş sorgu parametreleri tanımlar (ör. `/v1/places?regionId=&category=&tag=`, `/v1/notifications?unreadOnly=true`).
- Sıralama yalnız `sort` parametresinin enum değerleriyle yapılır; `-` öneki azalan sıradır (ör. `/v1/places?sort=-verifiedAt`). Enum dışı değer 422 döner.
- Varsayılan sıralama her uçta açıklamada yazar. Sıralama her zaman benzersiz bir ikincil anahtarla (`id`) tamamlanır; imleç kararlı kalır.

**Uygulama notu (11.12.2026, CAT-01 + PLC-02):** `GET /v1/regions`, `GET /v1/places` ve `GET /v1/places/{placeId}` uygulandı (`apps/api/src/modules/catalog`).

- İmleç biçimi `base64url(gövde).base64url(MAC)`, MAC HMAC-SHA256'nın ilk 16 baytı; en fazla 512 karakter. MAC girdisi uç adı, sorgu bağı ve gövdedir. Bağ `regionId`, `category`, sıralanmış `tag` listesi ve `sort`'tan oluşur; `limit` bağa girmez, aynı sorgu farklı sayfa boyutuyla sürebilir. Geçersiz imleç tek hata verir: `#/query/cursor`, `invariant`.
- `sort=name` için anahtar `(name, id)`; `sort=-verifiedAt` için `(belge doğrulama anı, id)` azalan, belgesizler sonda.
- Biçimsiz, bilinmeyen ve yayında olmayan `placeId` aynı `404 not-found` yanıtını alır; varlık bilgisi sızmaz (AZ-03).
- `PlaceDetail` içinde `contactChannels`, `outboundLinks` ve `media` bu dilimde boş dizi; PLC-03 ve ADM-03 ile dolacak. `searchId` yalnız biçim olarak doğrulanır ve yok sayılır; RAD-07 ile bağlanacak. (12.12.2026: `contactChannels` ve `outboundLinks` PLC-03 ile doldu; aşağıdaki not.)
- Testler: `apps/api/test/catalog.int.test.ts` (spec doğrulaması, ETag/304, filtreler, iki sıralamada tam ve tekrarsız sayfalama, başka sorgu ve kurcalanmış imleç 422, 404 eşitliği, yanıtta belge sahibi ve admin bilgisi olmaması), `apps/api/test/unit/catalog.unit.test.ts`.

**Uygulama notu (12.12.2026, PLC-03 + OUT-02):** `GET /r/{token}` uygulandı; `PlaceDetail.contactChannels` ve `outboundLinks` doldu (`apps/api/src/modules/outbound`, `apps/api/src/modules/catalog/place-view.ts`).

- **Kanallar:** WhatsApp, telefon, web sitesi, Instagram (PLC-03 AC1). Telefon `tel:` ile açılır ve dış tıklama sayılmaz. Diğer üçü yalnız kayıtlı bağlantının imzalı `/r/{token}` adresiyle açılır. Bağlantısı yoksa (alan adı izinli değil, onaysız ya da kanalla uyuşmuyor) `redirectUrl` `null` olur; ham adres bağlantıya dönüştürülmez. E-posta kanalı herkese açık yanıtta dönmez (AC1 listesinde yok; veri en aza indirme). Türkiye numarası `+90 5xx xxx xx xx` biçiminde gösterilir.
- **Dış bağlantılar:** Kanala bağlı olmayan doğrudan bağlantılar önce, affiliate bağlantılar sonra; affiliate'te `partner` ve `disclosure` dolu (OUT-01 AC1). Deneyime bağlı bağlantı tesisin sayfasında görünür.
- **Token biçimi:** `base64url(gövde).base64url(MAC)`. MAC, HMAC-SHA256'nın ilk 16 baytı; anahtar `REDIRECT_KEY`, amaç etiketiyle ayrılır. Gövde ikili ve sabit düzenlidir: sürüm, bağlantı kimliği, yüzey kodu, bayraklar ve isteğe bağlı hazır mesaj bilgisi (giriş günü, gece 1–60, kişi 1–50, evcil hayvan). Hedef URL token'da yoktur. Fazla bayt, tanımsız bayrak, sınır dışı değer ve base64url'in kanonik olmayan yazımı geçersizdir. Token belirlenimcidir: önbellekteki sayfa aynı bağlantıyı üretir.
- **Yönlendirme:** Hedef yayın görünümünden okunur ve WHATWG URL ayrıştırıcısıyla izinli alan adına karşı yeniden denetlenir: yalnız `https`, kullanıcı bilgisi, port ve IP adresi yok, ayrıştırıcının gördüğü host kayıttaki host'la aynı. Denetimi geçemeyen kayıt 404 alır, `outbound.target_rejected` güvenlik olayı (`high`) yazılır. Hazır mesajlı WhatsApp bağlantısına yalnız sabit şablondan kurulan `text` parametresi eklenir; mesajda tesis adı, tarih, gece, kişi ve evcil hayvan dışında alan yoktur (PLC-03 AC2). Yanıt: `302`, `Location`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, gövde yok.
- **Hata yanıtları:** Geçersiz, kurcalanmış, başka anahtarla imzalı token ve yayında olmayan bağlantı aynı `404 not-found` yanıtını alır. Sorgu parametresi kapalı listede olmadığından `?url=` gibi her parametre `422` alır (spec'e eklendi).
- **Tıklama kaydı:** `outbound_click`'e bağlantı, yüzey ve oturum türü yazılır. `/r` kimliği yok sayan uçtur (`x-identity: anonim`); oturum çözülmediği için oturum türü bu dilimde her zaman `anonymous`, `user_id` ve `trip_id` yazılmaz (veritabanı sütun yetkisi de kapalı). Kayıt yazılamazsa yönlendirme yine yapılır ve hata loglanır (ölçüm, kullanıcının tesise ulaşmasını engellemez).
- **Hız sınıfı `edge`:** api'de de IP başına dakikada 120 (CDN sınırının ikinci katmanı); sayaç deposu yoksa geçer.
- **Hazır mesaj bilgisi:** `searchId` radar araması (RAD-07) gelene kadar yok sayılır; tesis sayfasındaki WhatsApp bağlantısı yalnız tesis adıyla mesaj kurar. Token biçimi tarih/kişi/evcil hayvanı şimdiden taşır; radar bu alanları doldurduğunda biçim değişmez.
- **Anahtar döndürme:** `REDIRECT_KEY` değişince önbellekteki sayfalardaki eski token'lar (en çok 5 dk + 60 sn) 404 alır. Önceki anahtarı bir süre kabul etme bu dilimde yok.
- Testler: `apps/api/test/outbound.int.test.ts` (spec doğrulaması, 302 ve başlıklar, hazır mesaj, kurcalama/başka anahtar/taslak 404 ve tıklama yazılmaması, iptal edilmiş ve onaysız alan adı, kanalla uyuşmayan adres, pasif bağlantı, durdurulmuş partner, yayından kalkan tesis), `apps/api/test/unit/outbound.unit.test.ts`, `packages/db/test/migrations.int.test.ts`.

**Uygulama notu (12.12.2026, PLC-04):** `POST /v1/places/{placeId}/reports` uygulandı (`apps/api/src/modules/catalog/place-reports.ts`).

- **Kimlik:** Kullanıcı ve plana bağlı misafir oturumu (GRP-03, 14.12.2026). Misafirin bildirimi `source = 'guest'` ve `reporter_member_id` ile yazılır; sayaç ve idempotency misafir üyeye bağlıdır. Oturumsuz istek 401, CSRF ya da Origin hatası 403.
- **Tesis:** Yalnız yayındaki tesis. Taslak, askıdaki, olmayan ve biçimsiz kimlik aynı 404'ü alır; satır yazılmaz.
- **Açıklama:** CRLF → LF, NFC, kenar boşlukları kırpılır; boş metin "açıklama yok" sayılır. Denetim karakteri (C0/C1, satır sonu ve sekme hariç) ve görünmeyen yön değiştirici 422 (`/description`, `format`). Uzunluk kod noktasıyla sayılır (≤ 1.000). Metin olay yüküne ve log'a yazılmaz.
- **Öncelik:** `license` → `p1`, diğerleri `p2` (PLC-04 AC2). `p0` yalnız resmi uyarıda (ADM-06, admin süreci).
- **Günlük sınır (AC2):** Kapıda `report` sınıfı (aktör başına saatte 10, günde 30; tüm tesisler). İşte `report-place` (aktör + tesis başına UTC günü içinde 3; yanıt başlıkları bu sayaçtan). Veritabanında kayan 24 saatlik ikinci bariyer; o devreye girerse 429 `rate-limited` ve `ratelimit.exceeded` güvenlik olayı (`report-daily-db`). Sayaç deposuna ulaşılamazsa 503 (fail-closed).
- **Idempotency-Key (isteğe bağlı):** Anahtar verilirse aynı anahtar + gövde aynı yanıtı `Idempotent-Replayed: true` ile döner, ikinci satır yazılmaz, tekrar oynatma günlük sınırı tüketmez. Başlık spec'teki 201 yanıtına eklendi. Aynı anahtar başka gövdeyle 422 `idempotency-key-reused`.
- **Olay:** `report.created` (`reportId`, `placeId`, `reason`, `priority`); tüketicisi `report-alert` işi: belge sorununda ekibe hemen e-posta gider (ADM-06, 24.12.2026). Bildirim kapanınca bildiren üyeye `report.closed` olayıyla uygulama içi sonuç gider.
- Testler: `apps/api/test/report.int.test.ts` (201 ve spec, öncelik, normalleştirme, olay; günlük sınır ve kalıcı katman; 404; 401/403/422; gövde 422'leri; idempotency), `apps/api/test/unit/report.unit.test.ts`, `packages/db/test/migrations.int.test.ts` (yetki, kısıtlar, durum geçişi, eşzamanlı ekleme).

**Uygulama notu (13.12.2026, GEO-01):** `GET /v1/districts`, `GET|POST /v1/me/saved-origins`, `DELETE /v1/me/saved-origins/{savedOriginId}` uygulandı (`apps/api/src/modules/geo/`, `apps/api/src/modules/identity/saved-origins.ts`).

- **İlçe araması:** Arama metni NFC'ye çevrilir, kenar ve fazla iç boşluklar atılır; 2–60 kod noktası; denetim ve yön karakteri 422 `format`. Katlama `name_search` sütunuyla aynı kural (İ/I/ı → i, Türkçe harfler ASCII). Eşleşme: alt dize (LIKE; `%` ve `_` kaçırılır, "her şey" eşleşmez) ya da kelime benzerliği ≥ 0,45 (yazım hatası). Sıra: ilçe ya da il adı aranan metinle başlayanlar, sonra benzerlik, sonra ad. Yanıt kimlikten bağımsız; güçlü ETag ve 304; `public, max-age=300, stale-while-revalidate=60`.
- **Çıkış noktası yuvarlama:** Nokta, sunucuda H3 çözünürlük 8 hücresine çevrilir (h3-js). Ham koordinat veritabanına, sorgu parametresine, log'a ve yanıta gitmez; sonraki her adım (kapsama kontrolü dahil) hücre merkeziyle yapılır. Yanıttaki `lat`/`lon` hücre merkezidir (5 ondalık). İlçe seçilirse ilçe merkezinin hücresi kullanılır.
- **Kapsama (`origin_outside_tr`):** Hücre merkezi bir ilçenin sınır poligonu içindeyse ya da (poligonu olmayan ilçede) ilçe merkezine 40 km'den yakınsa kapsamdadır; değilse 422 `origin_outside_tr` (`/origin`). Şemadaki kaba kutu ayrıca uygulanır. Kesin Türkiye sınırı verisi yok (41 §6.6); karar ilçe sözlüğüne dayanır.
- **Kayıtlı çıkış noktası:** Ad NFC, kırpılmış, iç boşluklar teke inmiş; boş 422 `min_length`, 30 kod noktası üstü `max_length`, denetim/yön karakteri `format`; aynı ad ikinci kez 422 `invariant` (`/label`). Olmayan ilçe 422 `reference_not_found` (`/origin/districtId`). Dördüncü kayıt 409 `resource-limit-reached`, `limit: saved_origins` (veritabanı tetikleyicisi; eşzamanlı eklemede de 3). Liste kayıt sırasıyla döner; `districtName` noktada kapsama kontrolünün bulduğu ilçe, ilçe seçiminde o ilçedir. Başkasının kaydını silme ve biçimsiz kimlik aynı 404.
- **Veri katmanı:** Sorgu `user_id` koşulu taşır ve ayrıca satır düzeyi güvenlik bağlamında çalışır (`withActor`; 41 §5.3). Güncelleme ucu yok.
- Testler: `apps/api/test/geo.int.test.ts`, `apps/api/test/unit/geo.unit.test.ts`, `packages/db/test/migrations.int.test.ts`, `packages/db/test/districts.unit.test.ts`.

**Uygulama notu (13.12.2026, WX-01):** `GET /v1/places/{placeId}/weather` uygulandı (`apps/api/src/modules/weather/`). Mimari ve sağlayıcı kararları [40-architecture.md](40-architecture.md) §11.4'te.

- **Sorgu:** `from` ve `to` Türkiye takvim günü (`YYYY-MM-DD`). Varsayılan `from` = bugün, `to` = `from` + 6 (en çok bugün + 16). 422'ler: geçmiş `from` (`min`), bugün + 16'dan ileri `from` ya da `to` (`max`), `to` < `from` (`invariant`), geçersiz gün (`format`). Başlangıç geçersizse türetilmiş bitiş için ikinci hata üretilmez. Bilinmeyen ya da tekrarlanan parametre 422 (QueryParamsGuard). Sorgu hatası kimlik denetiminden önce gelir.
- **Tesis:** Yalnız yayındaki tesis; olmayan, taslak ve biçimsiz kimlik aynı 404. Sağlayıcıya tesisin 0,1° hücresinin merkezi gider; kullanıcı konumu gitmez.
- **Durum (`status`):** `available` (0–7 gün tam güven; 8–15. gün `lowConfidence: true`), `stale` (sağlayıcıya ulaşılamadı, ≤ 12 saatlik tahmin; `forecastIssuedAt` o tahminin alım zamanı), `partial` (pencerenin bir kısmı ufuk dışında: tahmin bugün + 15'e kadar), `out_of_range` (pencerenin tamamı ufuk dışında; sağlayıcıya gidilmez), `unavailable` (tahmin yok; `days` ve `hourly` boş, `forecastIssuedAt` null). Hava kritik olmayan bağımlılık: her durumda 200 (RAD-06 AC3).
- **Gövde:** `days` yalnız kapsanan günler (en az 12 saatlik veri), saatlik veriden Türkiye saatiyle hesaplanır; `alerts` `thunderstorm`, `heavy_rain`, `strong_wind` (eşikler 40 §11.4 Varsayım). `hourly` aynı günlerin saatleri (ISO zaman, UTC). `note` sabit: "Resmî meteorolojik uyarı değildir; MGM uyarılarını kontrol edin."
- **Önbellek:** Yanıt kimlikten bağımsız; `public, max-age=300, stale-while-revalidate=60`, güçlü ETag ve 304. Hız sınırı `read` sınıfı.
- Testler: `apps/api/test/weather.int.test.ts`, `apps/api/test/weather-breaker.int.test.ts`, `apps/api/test/unit/weather.unit.test.ts`, `packages/db/test/migrations.int.test.ts`.
- **Açık soru:** Şemada atıf alanı yok; istemci "Weather data by Open-Meteo.com" bağlantısını hava gösterdiği her yerde sabit gösterir (40 §11.4).

**Uygulama notu (13.12.2026, RAD-A):** `POST /v1/radar/searches` ve `GET /v1/radar/searches/{searchId}` uygulandı (`apps/api/src/modules/radar/`). Bu dilim girdiyi, kaydı ve okumayı kapsar; plan üretimi (aday, filtre, skor, kapsama mesajı) RAD-B ile geldi (aşağıdaki not).

- **Zaman aralığı:** Hazır seçimler Europe/Istanbul saatiyle hesaplanır. `this_weekend` içinde bulunulan haftanın Cumartesi 09:00 – Pazar 19:00 aralığıdır; Pazar günü bir önceki günün hafta sonu sayılır. `next_weekend` bundan 7 gün sonrasıdır. Hafta sonu başladıysa başlangıç sonraki tam saate çekilir; 4 saatten az kaldıysa 422 `window_passed` (`/timeWindow/preset`). Açık aralıkta saniye zorunlu (RFC 3339), saniye ve kesir atılır. 422'ler: başlangıç geçmişte (5 dk saat farkı payı) `min`; 60 günden ileri `max`; bitiş ≤ başlangıç `invariant`; 4 saatten kısa `min` (`/timeWindow/end`); 3 geceden uzun `max`. Gece sayısı yerel takvim günü farkıdır.
- **İş kuralları (422, alan bazında, hepsi birlikte):** yetişkin + çocuk > 20 `invariant` (`/party`); evcil hayvan sayısı > 0 iken boyut yok `required`, sayı 0 iken boyut var `invariant`; `overnight` iken `nights` yok `required`, aralığa sığmayan gece `invariant`; `day_trip` iken gece ya da konaklama türü `invariant`; yinelenen etiket `invariant`. Bilinmeyen bölge ve etiket `reference_not_found`. Bilinmeyen ilçe, başkasının ya da olmayan kayıtlı çıkış noktası ve anonim istekte kayıtlı çıkış noktası aynı 422 `reference_not_found` (AZ-04).
- **Gizlilik:** Çıkış noktası H3 r8 hücresine yuvarlanır, ham koordinat kaydedilmez. `vibe.freeText` okunmaz ve kaydedilmez (yapılandırma AI-01 ile gelir). Log'a yalnız kitle (anonim/kullanıcı) ve sayılar gider.
- **Anonim sınır:** Anonim arama `platform.feature_flag` içindeki `radar.anonymous.enabled` bayrağına bağlıdır. Bayrak api'de 30 sn önbelleklenir; okunamazsa kapalı sayılır (fail-closed) ve anonim istek 401 alır. Kullanıcı aramayı sürdürür. Anonim istek en çok 5 sonuç alır (`resultLimitApplied: 5`) ve ayrı hız sınırı sınıfını kullanır (`radar-anon`, RES-01).
- **Okuma:** Kullanıcı araması yalnız sahibine döner; başkasına, anonime, biçimsiz ve süresi geçmiş kimliğe aynı 404 (API-02). Anonim arama kimliği bilen herkese açıktır ama `query.origin` null döner. Yanıtlar `private, no-store`. Aramalar 30 gün saklanır; `radar-retention` işi her gece 03:45'te süresi geçenleri siler.
- **Sıralama sürümü:** Kayıt etkin `radar.ranking_version`'ı yazar. Etkin sürüm yoksa 503 (EXC-01). Sürüm 1 tohumla gelir (ağırlıklar PRD §4.6).
- Testler: `apps/api/test/radar.int.test.ts`, `apps/api/test/unit/radar.unit.test.ts`, `packages/db/test/migrations.int.test.ts`.

**Varsayım (uygulama):**

- Kapsama yarıçapı 40 km ve yazım hatası eşiği 0,45, tam ilçe listesiyle yeniden ayarlanmalı. Sentetik fikstürde yalnız 7 ilçe var; bu yüzden ör. Ankara'daki bir nokta yerelde `origin_outside_tr` alır.
- `perPersonDerived`: `per_unit_night` tutarı ünitenin yetişkin kapasitesine bölünür ve yukarı yuvarlanır. Çocuk kapasitesi bölene girmez. Kart fiyat aralığı konaklamada yalnız `per_unit_night`, aktivitede yalnız `per_person` gözlemlerinden hesaplanır; bazlar karışmaz, 90+ günlük gözlem girmez.

**Uygulama notu (13.12.2026, RAD-B):** Radar araması artık hazır plan üretir (PRD §4.2–4.7; RAD-03…RAD-07, RAD-08 AC1). Kod: `apps/api/src/modules/radar/` (`catalog-engine.ts`, `filters.ts`, `scoring.ts`, `compose.ts`, `ranking.ts`). Rakip kıyası bu özellik için `PAZAR_ARASTIRMASI.md`'de yapıldı (P1: RAD-05/06/07 maddeleri); yeni kıyas gerekmedi.

- **Hat:** aday → sert filtreler → sürüş süresi → hava → yakındakiler → maliyet ve bütçe → skor → çeşitlilik sırası → plan bileşimi. Bir tesis listede bir kez çıkar; plan kimliği tesis değil, `planId`'dir.
- **Aday:** Konaklamalı aramada (`stay.type = overnight`, ya da `stay` yok ve pencere en az bir gece) konaklama tesisleri; günübirlikte aktivite ve doğal noktalar. Kaba filtre: çıkış hücresi merkezine kuş uçuşu ≤ menzil × 1,6 km; `regionIds` verilirse yalnız o bölgeler; en çok 300 aday (yakından uzağa, eşitlikte kimlik).
- **Sert filtreler:** konaklama türü; açıklık (kapalı kayıt ya da kayıtlı açık dönemlerin dışı eler, kayıt yoksa aday kalır ve `opening_unverified` uyarısı alır); evcil hayvan (yasak, sayı sınırı ve boyutun üst ağırlığı ile tesisin ağırlık sınırı; politika yoksa ceza ve `pet_policy_unverified`); "şart" etiketi ("yok" olarak doğrulanmışsa eler, bilinmiyorsa ceza alır, yalnız bazı ünitelerde varsa ünite seçimi o ünitelerle sınırlanır); kapasite (yetişkin yalnız yetişkin yatağına, çocuk her yatağa; yetmeyen tesis elenir); sürüş süresi (rotalama süresi menzili aşarsa elenir, yaklaşık sürede menzil × 1,2; RAD-05 AC1); katı bütçe (önce isteğe bağlı ücretli aktiviteler pahalıdan başlayarak çıkarılır; ana bileşen yine aşıyorsa elenir; tutarı bilinmeyen plan elenmez).
- **Skor:** Ağırlıklar ve parametreler her aramada etkin `radar.ranking_version`'dan okunur ve biçimi doğrulanır. Sürüm yoksa ya da bozuksa (ağırlık toplamı 1 değil, eksik parametre, hava ufku hava modülüyle uyuşmuyor) 503; varsayılanla devam edilmez (EXC-01). Bileşenler: his (tercih edilen etiketlerden eşleşen oranı), hava (WX-01 profili; 8–15. gün ağırlığı yarıya iner), bütçe (kişi başı tahmin ortası / bütçe ≤ 0,8 → 1, 1,2'ye kadar doğrusal azalır), sürüş (1 − (süre/menzil)^1,5), tazelik (SLA'yı aşan her alan −0,2: belge, kullanılan fiyat, açıklık, evcil hayvan politikası, iletişim), çeşitlilik. Cezalar: bilinmeyen şart etiketi (his puanını aşamaz), fırtına (40 puan; toplamı 0'ın altına indiremez). Puanlar yüzdelik tam sayıyla toplanır; `scoreBreakdown.total = Σ puan − Σ ceza = score` (RAD-08 AC1).
- **Çeşitlilik:** Açgözlü yeniden sıralama: bir önceki plandan farklı bölge ve farklı tesis tipi bonus alır. Aynı ilçeden art arda en çok iki plan; başka aday varken üçüncüsü seçilmez. Eşitlikte tesis kimliği (deterministik).
- **Bileşim:** Konaklamadan ≤ 30 dk aktivite ve doğal nokta, ≤ 20 dk yeme-içme, en çok 3'er; tercih edilen etiket eşleşmesi ve yakınlık sırasıyla. Tesisler arası süre aramada motora sorulmaz, kuş uçuşundan yaklaşık hesaplanır (40 §6.1). Günübirlikte ana yer ilk aktivitedir (0 dk). Ünite seçenekleri: `cheapest` (fiyatı bilinen en düşük toplam) ve `fewestUnits`. Maliyet her kalemde aralık, gözlem tarihi ve kaynağıyla; konaklama gece fiyatı Cuma ve Cumartesi geceleri hafta sonu fiyatıyla, yoksa "her gün" fiyatıyla; evcil hayvan ücreti bazına göre; yeme-içme tutarı yok; `excludes: ["road_costs"]`. Bir kalemin tutarı bilinmiyorsa toplam ve kişi başı null (eksik toplam gösterilmez). Zaman çizelgesi: varış = başlangıç + yol (15 dk'ya yukarı), aktiviteler 10:00 ve 15:00 dilimlerinde (yağış riski düşük olan önce), yemekler 13:00 ve 19:30, dönüş = bitiş − yol.
- **Metin:** Kart nedenleri en çok 3, en çok puan getiren bileşenlerden; veritabanına kod ve parametre olarak yazılır, metin okumada üretilir. Hiçbir metinde "paket", "her şey dahil", "en ucuz" geçmez (RAD-07 AC2; testle denetlenir). Bütçe aşımı "Bütçenin %N üstünde." olarak gösterilir.
- **Bağlantılar:** `plan_card` yüzeyiyle imzalı `/r/{token}`. Konaklamanın WhatsApp hazır mesajı yalnız sorgudaki bilgiyi taşır: giriş günü, gece, kişi sayısı, evcil hayvan varsa "var" (PLC-03 AC2). Aktivite bağlantılarında kişi sayısı. Sıra: konaklamanın kanal bağlantıları (WhatsApp, Web sitesi, Instagram), diğer doğrudan bağlantılar, en sonda ifşa metniyle affiliate (İL-11, OUT-01 AC1).
- **Kapsam:** Menzilde hiç aday yoksa `inCoverage: false`, bütün yayımlanmış bölgeler ve "Şu an yalnız X ve Y bölgelerinde doğrulanmış veri var." mesajı (PRD §4.7). Okumada mesaj yeniden kurulur.
- **Durumlar:** `weatherStatus` dönen planların durumlarının birleşimidir (hepsi aynıysa o; taze ve eski karışıksa `stale`; kapsanan ve kapsanmayan karışıksa `partial`); `forecastIssuedAt` en eski tahmin. Hava okunamazsa plan nötr hava bileşeniyle kalır. `routingStatus`, planlardan biri yaklaşık süreyle geldiyse `approximate`.
- **Kayıt ve okuma:** Planlar aramayla aynı veritabanı işleminde yazılır (41 §3.5 RAD-B notu). `GET /v1/radar/searches/{searchId}` aynı planları aynı sırayla döner; tesis artık yayında değilse plana `place_no_longer_listed` uyarısı eklenir. Log'a yalnız sayılar gider.
- Testler: `apps/api/test/radar-plans.int.test.ts`, `apps/api/test/radar.int.test.ts`, `apps/api/test/unit/radar-engine.unit.test.ts`, `packages/db/test/migrations.int.test.ts`.

**Varsayım (RAD-B):**

- Kuş uçuşu ön filtresi dakikada 1,6 km (otoyolda 120 km/sa ve düşük dolambaç oranı); en çok 300 aday. Pilot veriyle ölçülmeli.
- "Konaklama fark etmez" ve pencere en az bir gece kapsıyorsa arama konaklamalı sayılır; günübirlik plan pencerenin ilk gününde biter, dönüş en geç 19:00.
- Hafta sonu gece fiyatı Cuma ve Cumartesi gecelerine uygulanır. 25.12.2026'dan beri tatil takvimindeki bayram gecelerine `holiday` fiyatı, yoksa hafta sonu fiyatı yazılır (RAD-13).
- Evcil hayvan boyutlarının üst ağırlığı: küçük 10 kg, orta 25 kg, büyük 45 kg.
- Kötü hava eşiği: hava bileşeni 0,4'ün altında. Kapalı mekân alt türü sözlükte henüz yok; liste katalogla genişler.
- Tazelik cezası alan başına 0,2; SLA'lar PRD Ek A.6 (belge 150 gün, fiyat 45, açıklık 90, evcil hayvan politikası 180, iletişim 180).
- Aktivitenin yaş sınırı (`min_age`) ve süresi plan seçiminde kullanılmıyor.

**Açık soru (RAD-B):**

- "Konaklama fark etmez" aramasında konaklamalı ve günübirlik planlar aynı listede mi çıkmalı? Şimdi pencereye göre biri seçiliyor.
- Çocuk yaşı sorulmadığı için aktivite yaş sınırı denetlenemiyor; sorguya çocuk yaşı eklenmeli mi?
- 40 §6.1'deki 10 dakikalık sonuç önbelleği uygulanmadı. Gecikme ölçümüyle karar verilmeli (**Öneri:** önce ölç, gerekirse ekle).

**Uygulama notu (14.12.2026, RAD-08 ve RAD-09):** "Nasıl sıralıyoruz?" ucu ve boş sonuçta gevşetme önerileri. Kod: `apps/api/src/modules/radar/` (`ranking.controller.ts`, `ranking-versions.ts`, `ranking.ts` içinde `explainRanking`, `relaxations.ts`). Rakip kıyası bu özellikler için `PAZAR_ARASTIRMASI.md`'de yapıldı; yeni kıyas gerekmedi.

- **`GET /v1/radar/ranking` (RAD-08 AC2, İL-06):** Kimlik yok sayılır; yanıt herkese aynıdır (`public, max-age=300, stale-while-revalidate=60`, güçlü ETag, `If-None-Match` ile 304). `version` verilmezse etkin sürüm; verilirse yalnız etkin ya da emekli sürüm. Taslak ve olmayan sürüm aynı 404. `version` yalnız pozitif tam sayı; başka değer, tekrar ve bilinmeyen parametre 422 (INP-01). Yanıtta sürüm, etkinleşme anı, ağırlıklar, `paidInfluence: false` ve açıklama metni var; gerekçe metni ve yönetici kimlikleri yok (API-02). Açıklama sürümün ağırlık ve parametrelerinden kurulur: sayfa, aramada kullanılan sürümün kuralını anlatır. Etkin sürüm yoksa ya da kayıtlı sürüm bozuksa arama gibi 503 (EXC-01). Spec'e 404 ve 503 eklendi.
- **RAD-08 AC1:** Plan kartındaki döküm (his, hava, bütçe, yol, tazelik, çeşitlilik, cezalar) RAD-B ile geldi. Testte aramanın döküm ağırlıkları, aynı `rankingVersion` ile çağrılan bu ucun ağırlıklarına eşittir (hava ağırlığı güven katsayısıyla çarpılır).
- **Gevşetme (RAD-09 AC1):** Yalnız sonuç 0 iken çalışır. Öneri türleri:
  - `increase_range`: menzil +30, +60, +90 dk (240 tavanı); sonuç veren en küçük artış önerilir.
  - `required_to_preferred`: "şart" etiketleri tek tek tercihe çevrilir (en çok 3); en çok plan getiren önerilir. Tek tek hiçbiri yetmezse ve iki ya da daha fazla şart varsa hepsi birlikte denenir. Evcil hayvanla aramada köpek kabulü etiketi gevşetilmez (politika alanı süzer).
  - `shift_dates`: pencere aynı saatlerle bir gün sonraya, bir gün önceye ve bir hafta sonraya kaydırılır. Geçmişe ya da 60 günlük sınırın ötesine düşen kaydırma önerilmez. En çok plan getiren seçilir; eşitlikte bu sıra. Yama `timeWindow.preset: null` ile hazır seçimi açık aralığa çevirir.
  - `budget_flexible`: yalnız katı bütçede.
- **Gerçek sayı:** Her aday, değiştirilmiş sorguyla aynı motorun `count` yolundan geçer: aday, sert filtreler, sürüş süresi, hava ve bütçe aynıdır; sıralama, bileşim ve bağlantı üretilmez. Sayıya sonuç sınırı uygulanır (anonimde en çok 5). Sonuç vermeyen öneri gösterilmez (`resultCount ≥ 1`). Testte her önerinin yaması gönderilen sorguya uygulanıp arama yeniden yapılır; dönen plan sayısı önerideki sayıya eşittir.
- **Seçim ve kayıt:** En çok 3 öneri; çok plan getiren önce, eşitlikte tür sırası (menzil, şart, tarih, bütçe). Öneriler aramayla `radar_search.relaxations` sütununa yazılır; okuma aynılarını döner. Log'a yalnız öneri sayısı gider.
- **Maliyet (RES-01):** Bir boş aramada en çok 11 sayım (menzil 3, şart 3 + 1, tarih 3, bütçe 1). Türler paralel, tür içi sıralı çalışır; istek, aramanın hız sınırı içindedir. Bir tür sayılamazsa o tür atlanır ve `radar.relaxation_failed` loglanır; arama yine döner. Öneri kritik bir bağımlılık değildir (ARC-05).
- **Metin:** Yalnız sunucu verisinden kurulur; etiket adı yayındaki sözlükten gelir, sözlükte yoksa kod yazılır. Serbest metin girmez. "Paket", "her şey dahil", "en ucuz" geçmez (testle denetlenir).
- Testler: `apps/api/test/radar-relaxations.int.test.ts`, `apps/api/test/unit/radar-relax.unit.test.ts`.

**Varsayım (RAD-08, RAD-09):**

- Menzil adımları 30 dakikalık; tarih kaydırması ±1 gün ve +7 gün. Pilot kullanımıyla ayarlanmalı.
- Öneri sırası: sonuç sayısı, sonra tür sırası (menzil, şart, tarih, bütçe). Kullanıcı testinde doğrulanmalı.
- Boş aramada sayımlar 40 §13.4'teki 300 ms'lik gevşetme payına sığar varsayımı; sentetik veride ölçüldü (8 aramalık test dosyası 1,4 sn), üretim verisiyle ölçülmedi.

**Açık soru (RAD-08, RAD-09):**

- Bölge filtresini (`regionIds`) ve konaklama türünü gevşetmek için öneri türü yok (spec'te `kind` listesi dört değer). Eklenmeli mi?
- Hiçbir tek değişiklik sonuç vermezse liste boş kalır; kapsam mesajı gösterilir. PRD "en az 1 öneri" diyor, ama sonucu olmayan öneri yanıltıcı olur (`resultCount ≥ 1`). Birleşik öneri (ör. menzil + tarih) gerekli mi?
- Sayım sonuçları aynı arama içinde önbelleğe alınmıyor; aynı tesis ayrıntısı her sayımda yeniden okunuyor. Gecikme ölçülünce karar verilmeli (**Öneri:** önce ölç).

**Uygulama notu (14.12.2026, PLC-05):** Plan ayrıntısı ucu `GET /v1/radar/searches/{searchId}/plans/{planId}` (`getRadarPlan`). Kod: `apps/api/src/modules/radar/searches.ts` (`getPlan`), `compose.ts` (`agePlanPrices`, `mergePlanLinks`). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de yapıldı (P1, Ask Maps ve Wanderlog); yeni kıyas gerekmedi.

- **Yetki (AZ-01, AZ-02, AZ-04):** Arama okumasıyla aynı yükleyici kullanılır. Plan, `search_id` ve plan kimliği birlikte koşul olarak okunur. Şunların hepsi aynı 404'ü döner: olmayan ya da biçimsiz kimlik, başka aramanın planı, başka kullanıcının araması (anonim istek dahil), 30 günü geçmiş arama. Yanıt kişiye özeldir: `private, no-store`. Bilinmeyen sorgu parametresi 422 alır (INP-01).
- **İçerik (AC1):** Zaman çizelgesi, yol süresi, günlük hava özeti, bileşen maliyetleri ve uyarılar saklanan planla aynıdır; testte aramadaki planla eşitliği denetlenir. Saatlik hava bu uçta yok; istemci `GET /v1/places/{placeId}/weather` ucunu (WX-01) planın tarihleriyle çağırır, böylece aynı tahmin iki yerde tutulmaz.
- **Nasıl rezerve edilir (AC1):** Bağlantılar her okumada yayındaki kayıtlardan yeniden kurulur. Yayından kalkan bağlantı ya da tesis görünmez; yayından kalkan tesise `place_no_longer_listed` uyarısı eklenir. Token `plan_detail` yüzeyiyle imzalanır, tıklama bu yüzeyle kaydedilir (OUT-02). Her plan bağlantısı artık `placeId` taşır: istemci bağlantıyı konaklama ya da aktivite bileşeninin yanında gösterir. Bu alan spec'e isteğe bağlı olarak eklendi; tesis sayfası bağlantılarında yok. WhatsApp hazır mesajı yalnız sorgudaki giriş günü, gece, kişi ve evcil hayvan bilgisini taşır (PLC-03 AC2).
- **Beyan (AC2):** `disclaimer` kayıttaki metin değil, güncel sabittir: avukat onayıyla metin değişirse eski aramalarda da yeni metin görünür **[HUKUK-UZMAN]** (PRD §14 yayın kapısı 2).
- **Fiyatın yaşı (PLC-02 AC2):** Saklanan plan okuma anına göre yaşlandırılır. Kalemin gözlem tarihi 45 günü geçtiyse kalem "güncel olmayabilir" olur. 90 günü geçtiyse kalemin tutarı, konaklamada ünite tutarları ve kart aralığı kalkar; toplam ve kişi başı tutar, plan kurulurken kullanılan kuralla kalan kalemlerden yeniden hesaplanır (konaklama tutarı yoksa toplam yok). Fiyat uyarısı her okumada güncel gün sayısıyla yazılır. Arama okuması da aynı kuralı uygular; liste ile ayrıntı çelişmez.
- **"Grupla planla" (AC3):** `POST /v1/trips` ile gelir (`fromPlan`; GRP-01, aşağıdaki not); bu uç planı ve kimliğini verir.
- Testler: `apps/api/test/radar-plan-detail.int.test.ts` (4), `apps/api/test/unit/radar-plan-age.unit.test.ts` (6).

**Varsayım (PLC-05):**

- Kart fiyat aralığının en eski gözlemi 90 günü geçince bütün aralık gizlenir; aralıktaki yeni gözlemler de gösterilmez. Güncel aralık tesis sayfasındadır. Bu davranış ihtiyatlı bir seçimdir.
- Plan ayrıntısı arama sonucunun bir parçası sayıldı ve arama gibi 30 gün okunabilir. Paylaşım linki ayrı bir modeldir (PLC-06).

**Açık soru (PLC-05):**

- Saatlik havanın istemci tarafından ayrı uçtan alınması iki istek demek. Ölçülürse ayrıntı yanıtına saatlik özet eklenmeli mi?
- Yayından kalkan yakındaki aktivite tesisi için ayrı uyarı yok; yalnız bağlantısı kaybolur. Ana tesis dışında da uyarı gerekli mi?

**Uygulama notu (14.12.2026, PLC-06, AC1):** Plan paylaşım linki uygulandı: `createPlanShare` (`POST /v1/radar/searches/{searchId}/plans/{planId}/shares`) ve `getSharedPlan` (`GET /v1/share/plans/{shareId}`). Kod: `apps/api/src/modules/radar/plan-shares.ts`, `plan-shares.controller.ts`, `share-token.ts`; kaynak plan `RadarSearches.shareSource` ile plan ayrıntısının yetki kuralından okunur. Veritabanı: migration `0029_plan_share.sql` (tablo, CHECK, tetikleyici, okuma ve saklama fonksiyonları). Saklama: `radar-retention` işi süresi geçen paylaşımları da siler. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01, AZ-02, AZ-04 (kaynak plan yetkisi, aynı 404), TOK ve KEY-01 (256 bit token, yalnız SHA-256), API-02 (yalnız kopya alanları, `additionalProperties: false`), RES-01 (plan başına 10), WEB-03 (CSRF), LOG-02 (istek logunda yalnız rota şablonu).

- **Spec değişikliği:** `ShareId` UUID'den `ShareToken`'a döndü (base64url, 43 karakter). 41'deki tanım 256 bit rastgele token istiyordu; UUIDv7'nin rastgele kısmı 74 bit ve zaman damgası taşır, link için yetmez. `SharedPlan.plan` artık `PlanSuggestion` değil, yeni `SharedPlanBody`: arayana göre hesaplanan alanlar şemada yok.
- **Kopyanın kuralı (AC1):** Kayıt paylaşanın kimliğini ve çıkış noktasını tutmaz. Arayana göre hesaplanan alanlar da girmez: sıra, puan ve dökümü, nedenler, yol süresi (`travel`) ve grup uyumu (`memberFit`). Varış ve dönüş öğeleri saatsizdir, çünkü saat yol süresinden türer. Yol süresi, bütçe ve grup menzili uyarıları düşer. Linki açan kişi başka yerden yola çıkar; paylaşanın yol süresi ona yanlış bilgi olurdu. Veritabanı aynı kuralı CHECK ile ikinci kez denetler.

**Doğrulanmış (testle):**

- Oluşturma: 201, `private, no-store`; token 43 karakter; link `${APP_PUBLIC_ORIGIN}/p/{token}`; süre 30 gün (veritabanı saatiyle). Kayıtta token yok, yalnız hash; arama ve kullanıcı kimliği kopyada yok.
- Okuma: kimliksiz 200, `public, max-age=60`; oturumlu okuma aynı yanıtı alır. Yanıt `SharedPlan` şemasına (`additionalProperties: false`) uyar; arama kimliği, plan kimliği, çıkış hücresi ve ilçesi yanıtta geçmez. Varış ve dönüş saatsiz; diğer öğeler, kartlar, hava ve maliyet aramadaki planla aynı. Uyarılardan yalnız yol, bütçe ve grup menzili düşer.
- Bağlantılar her okumada yayındaki kayıtlardan kurulur; tıklama `share_page` yüzeyiyle kaydedilir; WhatsApp hazır mesajı tarih, gece ve kişi sayısını taşır (PLC-03 AC2).
- Yetki: anonim istek 401. Anonim arama planını her oturum paylaşır; kullanıcı aramasını yalnız sahibi. Başka kullanıcı, başka aramanın planı (AZ-04), biçimsiz kimlik ve süresi geçen arama aynı 404'ü alır; kayıt oluşmaz.
- Idempotency-Key: aynı anahtar aynı yanıtı döner (`Idempotent-Replayed: true`), tek kayıt oluşur; yanıt yalnız zarf şifreli saklanır, düz token kayıtta yok.
- Sınır (RES-01): plan başına 10 geçerli paylaşım; 11. istek 409 `resource-limit-reached` (`limit: plan_shares`); eşzamanlı eklemede de aşılmaz (veritabanı testi). Süresi geçen paylaşım sayılmaz.
- Süresi geçen, bilinmeyen ve biçimsiz token aynı 404'ü alır. Arama silinse de paylaşım süresince okunur.
- Okuma anı: fiyat yaşı uygulanır (PLC-02 AC2). Tesis yayından kalkınca uyarı eklenir ve tesisin bağlantısı gösterilmez; o plandan yeni paylaşım 409 `invalid-state` alır.
- Saklama: `radar-retention` işi süresi geçen paylaşımları gruplar hâlinde siler; geçerli olanlar kalır.
- Veritabanı: `api` tabloya yalnız ekler (zaman ve kimlik sütunları hariç), okuyamaz, güncelleyemez, silemez; okuma yalnız `radar.shared_plan(token_hash)` ile. Satır politikası kaynak planın görünürlüğünü izler; tetikleyici aramanın canlılığını, tesis ve bölgenin kaynakla aynı olduğunu ve sınırı denetler. `worker` yalnız saklama fonksiyonunu çağırır.
- Testler: `apps/api/test/plan-shares.int.test.ts` (5), `apps/api/test/unit/plan-shares.unit.test.ts` (4), `packages/db/test/migrations.int.test.ts` ("plan paylaşımı (PLC-06)" ve yetki envanteri).

**Varsayım (PLC-06):**

- Süre 30 gün (spec). 41'de 90 gün varsayılmıştı; PRD süre vermiyor. Arama da 30 gün saklandığı için aynı süre seçildi.
- Paylaşım ucu oturum ister (spec `misafir / kullanıcı`). Hesapsız kişi aramayı görebilir ama linki üretemez; paylaşmak için giriş yapar.
- `plan_id` yalnız plan başına sınır için tutulur ve yanıtta yer almaz. Arama 30 günde silinince arayana dolaylı bağ da kalmaz.
- Paylaşımı iptal etme ucu yok; 41'deki `revoked_at` sütunu eklenmedi. Link süresi dolunca kendiliğinden kapanır.
- Kaynak plan yazma transaction'ından önce okunur (istek başına tek veritabanı bağlantısı). Bu yüzden aynı Idempotency-Key ile tekrar da kaynağı yeniden denetler: arama süresi dolmuşsa ya da tesis yayından kalkmışsa saklanan yanıt yerine 404 ya da 409 döner.
- Etkinlik ve yemek saatleri sabit dilimlerdendir ve kopyada kalır. İlk dilimin varıştan sonra seçilmesi yol süresini kaba bir aralıkla ele verebilir; kalan risk düşük sayıldı.

**Öneri (PLC-06):**

- Paylaşım sayfası (`/p/{token}`, web W-3) `Referrer-Policy: no-referrer` ile sunulmalı ve arama motorlarına kapatılmalı (`noindex`); token sayfadan dışarı sızmasın.
- Paylaşım sayfası için OG görseli istenirse GRP-12 kartı aynı alt süreçle kullanılabilir; şimdilik yok.

**Açık soru (PLC-06):**

- Paylaşanın linki iptal edebilmesi istenir mi (ör. "linki kapat")? İstenirse token hash'iyle iptal ucu ve `revoked_at` eklenir.
- Paylaşım sayfasından "Grupla planla" ile grup açılabilsin mi? Şimdilik grup yalnız arama planından açılır.

**Uygulama notu (14.12.2026, GRP-C + GRP-01):** Grup planının ilk beş ucu uygulandı: `createTrip`, `listTrips`, `getTrip`, `updateTrip`, `transitionTrip`. Kod: `apps/api/src/modules/trips/` (`policy.ts`, `text.ts`, `trips.ts`, `trips.controller.ts`), Radar kaynağı `apps/api/src/modules/radar/trip-source.ts`, görünen ad `apps/api/src/modules/identity/account-names.ts`. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de yapıldı (P3: grup planı ve davet linki; Mindtrip, Partiful); yeni kıyas gerekmedi. Sahibin başka bir projesindeki izin matrisi deseni (varsayılan ret, rol veritabanından) örnek alındı; kod alınmadı.

- **Merkezi politika (AZ-01):** `policy.ts` PRD §6.2 tablosunun kod karşılığıdır: 17 eylem, her biri izinli ve koşullu rollerle. Spec'teki 50 plan ucunun her biri bir ya da birkaç eyleme bağlanır. Uçta rol ve durum kapısı spec'in `x-trip-roles` ve `x-trip-states` uzantılarından okunur; üretici (`packages/contract/scripts/gen-operations.ts`) bu değerleri kapalı listelerle doğrulayıp `clientOperations` meta verisine yazar. Tanımsız rol ya da durum geçmez; kapısı olmayan bir operasyon için kapı istemek hata verir (varsayılan ret). Birim testi PRD'deki tabloyu Markdown'dan okuyup koddaki matrisle, spec'teki her ucun rollerini PRD eylemlerinin birleşimiyle karşılaştırır. Üçünden biri değişip diğerleri değişmezse test düşer.
- **Karar sırası:** üyelik (404) → rol (403 `forbidden`) → durum (409 `invalid-state`) → sürüm (409 `version-conflict`) → alan kuralları (422, hatalar birlikte) → yazma. Olmayan plan, biçimsiz kimlik, üye olmayan ve ayrılan üye aynı 404'ü alır (AZ-04). §4'teki sıradan tek fark: gövdenin kapalı şeması ve tipleri üyelikten önce, bütün isteklerde doğrulanır. Bu yanıt planın varlığına bağlı olmadığı için bilgi sızdırmaz.
- **Sürüm (BUS-02):** `PATCH` ve durum ucu `version` ister. Plan satırı `FOR UPDATE` ile kilitlenir, sürüm karşılaştırılır. Uyuşmazsa 409 `version-conflict` döner; uzantılarda `currentVersion` ve isteyenin gözünden güncel `Trip` (`current`) vardır. Eşzamanlı iki istekten biri 200, diğeri 409 alır; kaybeden geçiş kayıt bırakmaz. Değişiklik yoksa sürüm artmaz, 200 döner.
- **Durum (BUS-01):** Durum `PATCH` ile değişmez (`/status unknown_field`). `POST …/status` hedefi `planning`, `archived` ya da `cancelled` alır. Önce rol bakılır: geçiş çifti tabloda varsa ve rol yetmiyorsa 403, çift tabloda yoksa 409. Kural tablosu: `draft → planning` organizatör; `decided → planning` organizatör ya da ortak organizatör ve gerekçe zorunlu (422 `/reason required`); `completed → archived` ve iptal yalnız organizatör. `planning → decided` karar ucunda (GRP-08), `decided → completed` sistemde. Geçiş kaydı aynı işlemde yazılır. Veritabanındaki tetikleyici aynı çiftleri kabul eder.
- **Metin (WEB-01, PRS-01):** Başlık ve açıklama NFC'ye getirilir ve kırpılır; satır sonu LF olur. Kontrol karakterleri ve yön değiştiren karakterler `format` hatası alır. Başlıkta satır sonu olmaz. Uzunluk kod noktasıyla sayılır. HTML kaçışlanmaz, olduğu gibi saklanır; istemci düz metin çizer. Veritabanı kısıtları aynı kuralların ikinci bariyeridir.
- **Oluşturma (GRP-01):** `Idempotency-Key` zorunlu. Aynı anahtar ve aynı gövde aynı yanıtı döner (`Idempotent-Replayed: true`); farklı gövde 422 `idempotency-key-reused`. İsteyen organizatör olur, RSVP'si `going`. Görünen ad hesaptaki addır; yoksa "Organizatör". Sınır aşılırsa 409 `resource-limit-reached`, `limit: active_trips`; eşzamanlı isteklerde de aşılmaz.
- **Radar planından (`fromPlan`, GRP-01 AC1):** Arama Radar okumasıyla aynı kuralla görünür: anonim arama herkese, kullanıcı araması yalnız sahibine. Başkasının araması, olmayan arama ya da plan ve yayından kalkmış tesis aynı 422'yi alır (`/fromPlan reference_not_found`); yarım plan kalmaz. Plan, aramanın tarih penceresi ve bölgesiyle açılır. Tarih ve plan oylaması açılır; ilk seçenekler aramanın penceresi ve plan anlık görüntüsüdür (`PlanSnapshot`, fiyatlar okuma anına göre yaşlandırılmış). Organizatörün kısıtları aramadan kopyalanır (41 §3.6 notu). Anonim aramanın çıkış noktası kopyalanmaz.
- **Liste:** Yalnız etkin üyelikler; son güncellenen önce, eşitlikte kimlik. `status` virgüllü liste alır. İmleç kullanıcıya ve filtreye bağlıdır (HMAC); başka kullanıcı ya da başka filtreyle 422 `#/query/cursor invariant`. Sayfa varsayılanı 20, en çok 100.
- **Yanıt:** Bütün uçlarda `Cache-Control: private, no-store`. `me` isteyenin üyeliğidir; `rsvpCounts` etkin üyelerden sayılır. `dateRange` karar gelene kadar plan penceresidir. `placeNoLongerListed` güncel karardaki tesis yayından kalkınca `true` (GRP-08 AC3). Anonim oylama açılınca açık oylamalar da anonim olur; kapatma denemesi 422 `/settings/anonymousVotes invariant`. `bookingOwnerMemberId` planın etkin üyesi olmalı (422 `reference_not_found`).
- **İkinci bariyer (AZ-02):** Satır düzeyi güvenlik üyelikten; oluşturma yalnız `app.creating_trip_id` bağlamında, isteyen adına ve organizatör rolüyle (41 §5.3 notu).
- Testler: `apps/api/test/trips.int.test.ts` (10), `apps/api/test/unit/trip-policy.unit.test.ts` (7), `packages/db/test/migrations.int.test.ts` (3 grup planı testi ve yetki envanteri).

**Varsayım (GRP-01):**

- 20 aktif plan sınırı yalnız kullanıcının organizatörü olduğu planları sayar (`draft`, `planning`, `decided`). Üyelik sayılmaz.
- Liste varsayılanı bütün durumları döner (arşiv ve iptal dahil); istemci `status` ile süzer.
- Bildirim olayları (outbox) bu dilimde yazılmıyor; bildirim dilimiyle gelecek.

**Açık soru (GRP-01):**

- Yayından kalkmış tesisin planından "Grupla planla" denince hata mı (şimdiki davranış: 422), yoksa seçeneksiz boş plan mı açılmalı?
- Hesapta görünen ad yokken plan oluşturma isteği ad da istemeli mi? Spec'te alan yok; şimdi "Organizatör" yazılıyor; üye adını üye düzenleme ucuyla (`updateMember`, sonraki dilim) değiştirebilecek.
- Liste varsayılanında arşiv ve iptal edilmiş planlar gizlenmeli mi?

**Uygulama notu (14.12.2026, GRP-02):** Davet linkinin dört ucu uygulandı: `createInvite`, `listInvites`, `revokeInvite`, `previewInvite`. Kod: `apps/api/src/modules/trips/` (`invites.ts`, `invites.controller.ts`, `invite-token.ts`, `scope.ts`), şifreli idempotency yanıtı `apps/api/src/platform/idempotency.ts`. Katılım (`joinInvite`) ve kullanım sayacı GRP-03'te gelecek. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de yapıldı (P3: grup planı ve davet linki; Mindtrip, Partiful, Anywayr); yeni kıyas gerekmedi. Sahibin başka bir projesindeki davet kodu (PAZAR_ARASTIRMASI §1b) da yalnız token hash'ini saklıyor; aynı desen kullanıldı, kod alınmadı. O koddaki atomik kabul GRP-03'te kıyaslanacak.

- **Token (AUT-03, GRP-02 AC1):** 256 bit rastgele, base64url, 43 karakter. Veritabanında yalnız token metninin SHA-256'sı saklanır (`trip_invite.token_hash`, 32 bayt, `UNIQUE`). Token yalnız üretim yanıtında bir kez döner: `token` ve `url` (`APP_PUBLIC_ORIGIN` + `/j/{token}`). Liste ve iptal yanıtında token yok. Amaç sütunu (`purpose = 'trip_join'`) ve ayrı tablo, başka amaçlı token'larla karışmayı yapısal olarak önler (AC3).
- **Süre ve sınır (AC2):** `expiresInDays` 1–60, varsayılan 14; `maxUses` 1–30 ya da `null` (sınırsız). Bitiş zamanı veritabanı saatiyle hesaplanır. Plan başına en çok 10 etkin davet; aşılırsa 409 `resource-limit-reached`, `limit: trip_invites`. İptal edilen ve süresi dolan sayılmaz. Eşzamanlı isteklerde de aşılmaz (plan satırı kilidi).
- **Hassas tekrar oynatma (41 §9.2):** Üretim `Idempotency-Key` ister. Aynı anahtar aynı token'ı döner (`Idempotent-Replayed: true`). Saklanan yanıt düz yazılmaz: `idempotency_key.response_body` boş kalır, gövde `response_body_ciphertext` sütununda zarf şifrelidir (AES-256-GCM, anahtar HKDF ile `idempotency.response` amacına türetilir, bağlam kaydın türü, aktörü, anahtarı ve rotasıdır). Başka bağlamla ya da başka anahtar sürümüyle açılmaz.
- **İlk davet (PRD §6.3):** Taslak plan ilk davetle `planning` olur; geçiş kaydı aynı işlemde, aktör organizatör. Sürüm bir artar. Sonraki davetler durumu ve sürümü değiştirmez.
- **Yetki:** Üretme, listeleme ve iptal yalnız organizatör ve ortak organizatör. Karar sırası plan uçlarıyla aynı: gövde şeması (422) → üyelik (404) → rol (403) → durum (409). Kapanmış planda (`completed`, `archived`, `cancelled`) yeni davet 409 `invalid-state`; liste ve iptal açık kalır. Bu dilimde yalnız kullanıcı oturumu; misafir organizatör GRP-03 ile.
- **İptal (AC2):** 204 döner ve anında geçerlidir: aynı token'ın önizlemesi hemen 404 olur. Zaten iptal edilmiş davet de 204 alır (tekrar güvenli). Başka planın daveti, olmayan ya da biçimsiz kimlik 404. Denetim kaydı `trips.invite.revoke`, güvenlik olayı `invite.revoked`.
- **Liste:** En yeni önce, en çok 50 kayıt; iptal edilenler de görünür (`revokedAt`). `Cache-Control: private, no-store`.
- **Önizleme (AC4, AC5):** Oturum gerekmez. Yanıt plan başlığı, bölge adı, tarih aralığı ve durumdur; üye adı ve sayısı yok. `full` plan doluysa `true` olur (önizleme yine açılır; katılım 409 alacak). `alreadyMember` yalnız kullanıcı oturumunda ve etkin üyelikte `true`. `privacyNotice` sürüm ve `${APP_PUBLIC_ORIGIN}/aydinlatma` adresidir. `ogImageUrl` token içermez: `/og/invites/{inviteId}.{sig}.png`; `sig` davet kimliği ve plan sürümü üzerinden HMAC'tir (16 bayt; anahtar `REDIRECT_KEY`'den HKDF ile `og-invite` amacına türetilir). Görsel ucu GRP-12'de uygulandı (aşağıdaki GRP-12 notu). Önizleme durum değiştirmez; botlar linki tüketemez.
- **Tek tip 404 (AZ-04, AC6):** Yanlış, biçimsiz, iptal edilmiş, süresi ya da kullanımı dolmuş token ile kapanmış ya da silinmiş plan aynı yanıtı alır: 404 `invite-unavailable`, "Bu davet geçerli değil; organizatörden yeni link isteyin." Gövde (istek kimliği ve yol dışında) ve başlık kümesi aynıdır; test bunu karşılaştırır. Arama tek `SECURITY DEFINER` fonksiyonla yapılır (`trips.invite_preview`). 41 §10.2'deki 410/409 örneği bu notla düzeltildi; 409 yalnız katılımda "plan dolu" için kalır.
- **Hız sınırı (RES-01):** IP ya da kullanıcı başına 60/saat (`invite-preview`, başlıklarda görünür) ve token hash'i başına 300/saat (`invite-preview-token`). Token sayacının başlıkları yanıta yazılmaz; böylece yanıt token'ın varlığını sızdırmaz. Aşımda 429.
- **Log (LOG-01, LOG-02):** İstek logunda ve güvenlik olayında yalnız rota şablonu (`/v1/invites/{token}`) yazılır. Olaylar: `invite.created`, `invite.revoked` (bilgi), `invite.preview.denied` (düşük; gerekçe `format` ya da `unavailable`). Token ve hash hiçbir kayda yazılmaz; test bütün olay satırlarını tarar.
- **İkinci bariyer (AZ-02):** RLS organizatörlere açık; `app_api` hash'i okuyamaz, yalnız iptal sütunlarını güncelleyebilir (41 §3.6 `trip_invite` notu).
- **Outbox:** Davet olayı yazılmıyor; 41'de tüketicisi yok.
- Testler: `apps/api/test/trip-invites.int.test.ts` (8), `apps/api/test/unit/trip-invites.unit.test.ts` (4), `packages/db/test/migrations.int.test.ts` (2 davet testi ve yetki envanteri).

**Varsayım (GRP-02):**

- Plan başına 10 etkin davet yeter (her kanal için ayrı link: WhatsApp grubu, e-posta, tek kişi).
- Token başına 300/saat önizleme sınırı, büyük bir WhatsApp grubunun aynı anda açmasına yeter; tarayıcı ve bot önizlemeleri de buna dahil.
- Hassas yanıt şifrelemesi e-posta sır anahtarının (KEK) kökünden türetilir; ayrı bir anahtar ortam değişkeni açılmadı. Anahtar e-posta anahtarıyla birlikte döner.

**Açık soru (GRP-02):**

- Önizlemede organizatörün görünen adı gösterilmeli mi? PRD AC5 "üye adı yok" diyor; organizatör de üyedir. Şimdilik gösterilmiyor.
- Anahtar döndürme: KEK sürümü değişirse son 24 saatin şifreli tekrar oynatmaları açılamaz ve 500 döner. Döndürmede eski sürüm idempotency penceresi (24 saat) boyunca açma için tutulmalı (KEY-02); çoklu sürüm desteği henüz yok.
- Süresi dolmuş davetler ne zaman silinmeli? Şimdi plan silinene kadar kalıyor (liste en çok 50 kaydı gösteriyor). Saklama işi DAT diliminde karara bağlanmalı.
- Organizatör bir daveti iptal edince o davetle katılmış üyeler etkilenmeli mi? Şimdiki tasarımda etkilenmez (iptal yalnız yeni katılımı durdurur). GRP-14'te kapandı: PRD §6.5 "mevcut üyeler etkilenmez" diyor.

**Uygulama notu (14.12.2026, GRP-03):** Davete katılım (`joinInvite`) ve plana bağlı misafir oturumu uygulandı. Kod: `apps/api/src/modules/trips/join.ts`, `apps/api/src/modules/identity/guest-sessions.ts`, oturum çözümü `apps/api/src/modules/identity/sessions.ts`, kimlik türü `apps/api/src/platform/principal.ts`; erişim kapısı, hız sınırı ve satır bağlamı `apps/api/src/platform/` altında. Migration: `packages/db/migrations/0016_guest_join.sql`. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de yapıldı ("Misafir katılımı ve hesaba yükseltme": Splitwise, Partiful); yeni kıyas gerekmedi. GRP-02 notundaki kıyas yapıldı: sahibin başka bir projesindeki davet kabulü tek kullanımlık daveti koşullu güncellemeyle tüketiyor. Burada davet çok kullanımlı olduğu için davet satırı kilitlenir ve sayaç aynı transaction'da artar. İlke aynı; kod alınmadı.

- **Sıra:** token biçimi → token sayacı → davet araması (geçersizse tek tip 404) → IP + plan sayacı → misafir oturumu çakışması → alan kuralları → idempotency → katılım.
- **Tek transaction (BUS-02):** `trips.join_trip` (`SECURITY DEFINER`) davet ve plan satırını kilitler. Davet ya da plan geçersizse `unavailable`, plan doluysa `full`, kullanıcı zaten üyeyse `already_member` döner. Aksi hâlde üye satırını ekler; `use_count`, `active_member_count` ve plan sürümü birer artar. `app_api` sayaçlara doğrudan yazamaz. Aydınlatma kaydı, denetim kaydı ve misafir oturumu aynı transaction'dadır. Eşzamanlı iki katılımda son kullanım hakkını yalnız biri alır (veritabanı testi).
- **Kullanıcı:** `member` olarak katılır. Ad profilden gelir; profilde ad yoksa gövdedeki ad, o da yoksa "Katılımcı" kullanılır. Gövdedeki e-posta yok sayılır. Çerez değişmez, `csrfToken` `null` döner. Zaten üyeyse (organizatör de olabilir) mevcut üyelik ve rolü döner, sayaç tüketilmez. Bu yüzden `JoinResult.role` dört rolü kabul ediyor (spec güncellendi).
- **Misafir (AC1, AC2):** Görünen ad zorunlu: 2–40 karakter, düz metin, denetim ve yön karakteri yok. E-posta isteğe bağlı; küçük harf ve NFKC ile saklanır. `privacyNoticeVersion` güncel sürüm olmalı; değilse 422 `invariant` döner ve istemci metni yeniden gösterir. Aydınlatma gösterimi `identity.consent_record`'a `guest_member` olarak yazılır. Oturum çerezi `__Host-gsid` (HttpOnly, Secure, SameSite=Lax), eşi `__Host-csrf`; CSRF değeri misafir oturum kimliğine bağlıdır. Boşta 30 gün (kullanıldıkça uzar), mutlak 180 gün. Üye başına en çok 3 etkin oturum açık kalır; yenisi açılırken en eskisi `rotated` olarak kapanır. Sınır ve değişmez sütunlar veritabanı tetikleyicisinde de zorlanır.
- **Yalıtım (AC3, AZ-02):** Misafir yalnız oturumunun bağlı olduğu planı görür. Başka planın kimliği, var olmayan planla aynı 404'ü alır. Sorgu üyeliği üye kimliği ve plan kimliğiyle arar; satır politikası `app.guest_member_id` ile ikinci bariyerdir. Üyelik her istekte denetlenir (`trips.guest_member_is_active`): çıkarılan misafirin çerezi bir sonraki istekte anonim sayılır. Misafir `session` kimlikli uçlara girer; `user` kimlikli uçlar (profil, plan oluşturma, kayıtlı çıkış noktası) 401 döner. Davet yönetimi rol kapısında 403 alır. Radar misafiri anonim gibi işler. Yer bildirimi misafire açıktır (kaynak `guest`; PLC-04 notu güncellendi).
- **Aynı tarayıcı (AC4):** Aynı plana dönüşte yeni üye ve yeni oturum açılmaz; `alreadyMember: true` döner. Başka plana bağlı misafir oturumu varsa 409 `guest-session-conflict` döner. `replaceGuestSession=true` ile eski oturum kapanır ve yeni plana yeni misafir üye açılır; eski plandaki üyelik kalır.
- **İki çerez:** Kullanıcı ve misafir çerezi birlikte gelirse geçerli kullanıcı oturumu kazanır. Kullanıcı çıkış yapınca misafir oturumu sürer; CSRF çerezi misafir oturumuna bağlanarak yeniden yazılır.
- **Çıkış:** Misafir çıkışı oturumu iptal eder ve çerezleri siler; üyelik kalır. `scope=all` üyenin bütün misafir oturumlarını kapatır.
- **Idempotency (41 §9.1):** Kapsam davettir (`actor_kind = invite`, kimlik davet kimliği). Parmak izi aktörü de içerir: aynı anahtarla başka aktör 422 `idempotency-key-reused` alır. Saklanan gövdede CSRF değeri yoktur. Misafir yanıtı tekrar oynatılınca aynı üyeye yeni oturum açılır. Üyelik artık etkin değilse tekrar 404 alır.
- **Hız sınırı (AC5, AUT-02, RES-01):** Kapıda IP ya da oturum başına 30/saat (`invite-join`). IP + plan başına 10/saat (`invite-join-trip`); aşımda 429 `captcha-required`. Token başına 60/saat (`invite-join-token`); bu sayacın başlıkları yanıta yazılmaz. Aşımda geçerli `captchaToken` (Turnstile `action: trip_join`) isteği geçirir; tavan IP + plan başına saatte 30 ek deneme (`invite-join-trip-captcha`, Varsayım). Token idempotency parmak izine girmez. Sağlayıcı yapılandırılmamışsa (yalnız local/ci) aşım pencere bitene kadar ret demektir (fail-closed). Sayaç deposuna ya da sağlayıcıya ulaşılamazsa istek reddedilir (503).
- **Log (LOG-01, LOG-02):** Güvenlik olayları `invite.joined` (bilgi) ve `invite.join.denied` (orta; gerekçe `format` ya da `unavailable`). Denetim eylemi `trips.member.join`. Token ve hash hiçbir kayda yazılmaz; test olay, denetim ve idempotency satırlarını tarar.
- **Outbox:** `member_joined` olayı bildirim diliminde yazılacak; şimdi tüketicisi yok.
- Testler: `apps/api/test/trip-join.int.test.ts` (10), `packages/db/test/migrations.int.test.ts` (2 yeni test ve yetki envanteri).

**Varsayım (GRP-03):**

- Misafir oturumunun mutlak süresi 180 gün. PRD yalnız "30 gün, kullanıldıkça uzar" diyor; tavan, oturumun sonsuza kadar uzamasını önler.
- Üye başına 3 etkin misafir oturumu (41 §3.2) iki cihaz ve bir tekrar için yeter.
- Kapı sınıfı 30/saat, token sınıfı 60/saat. PRD yalnız IP + plan için 10/saat veriyor.
- Kullanıcı katılımında da güncel aydınlatma sürümü istenir; sürüm değiştiyse istemci metni yeniden gösterir.

**Açık soru (GRP-03):**

- Aynı ağdan (ev, ofis, kafe) bir saatte 10'dan fazla kişi aynı plana katılırsa 11. kişi engellenir; 12 kişilik İğneada senaryosu buna takılabilir. Seçenekler: cihaz kimliği gelince IP yerine cihaz + plan saymak, ya da yalnız başarısız denemeleri saymak. Öneri: cihaz kimliği gelene kadar PRD değeri kalsın ve ölçülsün.
- Başka cihazdan e-postayla misafir üyeliğe dönüş (AC4'ün ikinci yarısı) bu dilimde yok. OTP'nin `guest_rejoin` amacı ACC-04 dilimine taşındı ve orada uygulandı (aşağıdaki ACC-04 notu).
- CAPTCHA arka uçta hazır (17.12.2026; [56](56-guvenlik-kanit.md)): aynı ağdan 11. kişi CAPTCHA çözerek katılır. Sağlayıcı hesabı açılmadı; açılana kadar staging/prod başlamaz, local/ci'de `captcha-required` "bekleyin" demektir. Web ve mobil widget'ı istemci dilimlerinde.
- Misafir e-postasının saklama süresi ve aydınlatma metninde misafire ayrı bölüm gerekip gerekmediği **[HUKUK-UZMAN]**. Plan bitince misafir verisinin anonimleştirilmesi DAT diliminde.
- Davet iptali, o davetle katılmış üyeleri etkilemiyor (GRP-02 açık sorusu). GRP-14'te kapandı: PRD §6.5'e göre mevcut üyeler etkilenmez.

**Uygulama notu (14.12.2026, ACC-04):** Misafiri hesaba yükseltme (`claimGuestMembership`) ve başka cihazdan e-postayla plana dönüş (OTP `guest_upgrade` ve `guest_rejoin` amaçları; GRP-03 AC4'ün ikinci yarısı) uygulandı. Kod: `apps/api/src/modules/identity/otp.ts`, `apps/api/src/modules/trips/guest-claims.ts`, `apps/api/src/modules/trips/guest-memberships.controller.ts`; kod e-postası şablonları `apps/api/src/modules/notifications/templates.ts`. Migration: `packages/db/migrations/0017_guest_upgrade.sql`. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de yapıldı ("Misafir katılımı ve hesaba yükseltme": Splitwise, Partiful); yeni kıyas gerekmedi.

- **Akış (Akış 4):** Misafir, misafir çerezi olan tarayıcıda `guest_upgrade` kodu ister; challenge çerezdeki üyeye bağlanır. Kod doğrulanınca kullanıcı oturumu açılır, misafir oturumu sürer ve yanıt `claimableGuestMembership` döner. Üyelik bu uçta bağlanmaz. İstemci kullanıcıya sorar ve `POST /v1/me/guest-memberships/claim` çağırır. Misafir çerezi olmadan `guest_upgrade` kodu istenirse 422 `unsupported_combination` döner (`/purpose`).
- **Beta kodu (ACC-03 AC2):** Yeni hesapta beta kodu yerine misafir üyelik geçer. Koşullar: challenge `guest_upgrade` olmalı, doğrulama challenge'ın bağlı olduğu misafir oturumundan yapılmalı ve `trips.guest_upgrade_bypasses_invite` bayrağı açık olmalı. Bayrak tohumda açıktır; okunamazsa kapalı sayılır ve beta kodu istenir. Beta kodu gönderilmiş olsa da bu yolda tüketilmez. Hesap `signup_via = guest_upgrade` ile açılır, denetim kaydında misafir üye kimliği durur.
- **Bağlama (AC1, BUS-02, AZ-04):** Kullanıcı oturumu ve aynı tarayıcıdaki misafir oturumu birlikte gerekir. Bağlanacak üye misafir çerezinden okunur. Gövdedeki `memberId` yalnız onaydır: misafir çerezi yoksa ya da başka üyeye aitse 422 `invariant` (`/memberId`) döner. `trips.claim_guest_member` (`SECURITY DEFINER`) önce plan, sonra üye satırını kilitler. Satır yalnız rolü hâlâ `guest` ise bağlanır: `user_id` hesap olur, rol `member` olur, misafir e-postası silinir, plan ve üye sürümü artar. Aynı kaydı eşzamanlı isteyen ikinci hesap 409 `guest-already-claimed` alır (veritabanı testi). Hesap planda zaten etkin üyeyse 409 `already-member` döner. Hesap etkin değilse 403 `account-pending-deletion` döner. Oylar, harcamalar ve öğeler üye kimliğine bağlı olduğu için korunur; kimlik değişmez.
- **Oturumlar (AC2, SES-02, SES-04):** Bağlamayla aynı transaction'da misafir üyenin bütün misafir oturumları kapanır (`rotated`) ve kullanıcı oturumu yenilenir. Eski oturum `rotated` olarak kapanır, yanıt yeni CSRF değerini taşır. Misafir çerezi silinir; CSRF çerezi yeni kullanıcı oturumuna bağlıdır. Denetim eylemi `trips.member.claim`, güvenlik olayı `guest.upgraded` (bilgi).
- **Idempotency:** Kapsam kullanıcıdır. Saklanan gövdede CSRF değeri yoktur, bu yüzden düz saklanır. Aynı anahtarla tekrar, misafir çerezi artık olmasa da saklanan yanıtı döner ve o anki oturuma yeni CSRF değeri bağlar.
- **Dönüş (GRP-03 AC4):** `guest_rejoin` kodu davet linki (`inviteToken`) ve katılırken verilen adresle istenir. Davet iptal edilmemiş ve süresi geçmemiş olmalı; kullanım hakkının dolu olması önemli değil. Adres bu planda etkin bir misafire ait değilse ya da davet geçersizse yanıt yine 202 ve aynı biçimdedir, ama challenge yazılmaz ve e-posta gitmez. Kod doğrulanınca adres doğrulanmış sayılır (`guest_email_verified_at`) ve bu tarayıcıya yeni misafir oturumu açılır. Tarayıcının önceki misafir oturumu `rotated` olarak kapanır. Kayıtlı kullanıcının tarayıcısında dönüş istenemez (422; CSRF çerezi kullanıcı oturumuna bağlı kalsın). Üye bu arada çıkarıldıysa kod tüketilir ve tek tip 400 `otp-invalid` döner. Denetim eylemi `identity.guest.rejoin`, güvenlik olayı `auth.guest.rejoined` (bilgi).
- **İlk doğrulama:** Adres ilk kez doğrulandığında üyenin önceki bütün misafir oturumları kapanır (`security`). Böylece başkasının adresiyle katılıp oturumu elinde tutan biri, adresin gerçek sahibiyle aynı üyeliği paylaşamaz. Bedeli: telefonda katılıp laptopta dönen kişinin telefon oturumu bir kez kapanır, telefon da adresle döner. Sonraki doğrulamalar oturum kapatmaz (test).
- **E-posta (AUT-03, MAIL-01):** Her amaç kendi şablonuyla gider (`login_code`, `guest_upgrade_code`, `guest_rejoin_code`). Şablonlarda plan adı ve üye bilgisi yok; bağlantı sabit origin'den.
- **Ertelenen:** `allowMerge: true` (kayıt birleştirme) ve `guest_merge` amacı GRP-14 ikinci parçasıyla geldi (aşağıdaki not). `link_identity` amacı ACC-02 ile geldi. Analitik `guest_upgraded` olayı rıza katmanıyla gelecek.
- Testler: `apps/api/test/guest-upgrade.int.test.ts` (3), `packages/db/test/migrations.int.test.ts` (1 yeni test, yetki envanteri ve bayrak tohumu), birim: şablonlar.

**Varsayım (ACC-04):**

- Beta kodunun yerine geçmesi için doğrulama, kodun istendiği misafir oturumundan yapılmalı. Spec "misafir çerezi ya da plan daveti" diyor; plan daveti (`tripInviteToken`, mobil) bu dilimde yok.
- İlk e-posta doğrulamasında önceki misafir oturumlarının kapanması (yukarıda). Kullanıcı deneyimi bedeli bir kez yeniden giriş.
- Aynı adresle birden çok etkin misafir varsa önce adresi doğrulanmış olan, sonra en son katılan seçilir.
- Bağlamada misafir oturumları için ayrı bir iptal gerekçesi açılmadı; `rotated` kullanıldı (yerini kullanıcı oturumu aldı). Ayrım denetim kaydında (`trips.member.claim`).

**Açık soru (ACC-04):**

- Dönüş isteği, adres bu planda yoksa sessizce atlanıyor. Yanıt aynı olsa da kod üretilmediği için yanıt süresi biraz kısa olabilir. Ölçülmeli; fark anlamlıysa sahte iş eklenebilir.
- Misafir adresi bağlamada silinir; hesap kendi doğrulanmış adresini kullanır. Misafirin verdiği adres hesabın adresinden farklıysa bu kayıt kaybolur. Saklama ve silme kuralı **[HUKUK-UZMAN]** ile DAT diliminde netleşmeli.
- Yenilenen oturum çerezi yanıtla birlikte kaybolursa eski oturum iptal edildiği için tekrar 401 alır. Üyelik bağlı kalır, kişi yeniden giriş yapar. Kabul edilebilir mi, yoksa kısa bir geçiş penceresi mi gerekli? Öneri: pencere açmamak (SES-02).


**Uygulama notu (14.12.2026, GRP-04):** RSVP (`putMyRsvp`) ve üye listesi (`listMembers`) uygulandı. Kod: `apps/api/src/modules/trips/members.ts`, `apps/api/src/modules/trips/members.controller.ts`. Migration: `packages/db/migrations/0018_trip_rsvp.sql`. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de yapıldı (P3 RSVP: Partiful, Snapchat Plans); yeni kıyas gerekmedi, sahibin diğer projelerinde hazır kod yok.

- **RSVP (AC1):** Geliyorum, Belki, Gelemiyorum; isteğe bağlı evcil hayvan ve araç koltuğu. Yalnız kendi kaydına yazılır. Yolda üye kimliği yoktur (`me`); satır politikası da yazmayı aktörün üyelikleriyle sınırlar (AZ-02). Organizatör başkasının RSVP'sini değiştiremez.
- **Alanlar:** Gövdede olmayan alan değişmez, `null` temizler. Evcil hayvan sayısı 0 ise boyut saklanmaz ve `pets` null döner. Değer değişmezse satır yazılmaz ve sürüm artmaz. Aynı PUT'un tekrarı yan etkisizdir; Idempotency-Key gerekmez.
- **Durum (PRD §6.3):** `draft`, `planning` ve `decided` durumlarında yazılır; diğerlerinde 409 `invalid-state`. Plan satırı kilitlenir: durum geçişi ve aynı kişinin iki cihazdan yazması sıraya girer (BUS-02).
- **Plan sürümü:** RSVP plan sürümünü artırmaz, yalnız üyenin sürümü artar. Böylece organizatörün plan düzenlemesi RSVP yüzünden 409 almaz. `Trip.rsvpCounts` her okumada sayılır.
- **Liste (AC4, GRP-05 AC2):** Etkin üyeler döner. Sıra: rol (organizatör, ortak organizatör, üye, misafir), sonra katılım zamanı. E-posta ve hesap kimliği hiç dönmez.
  - Kısıtların tamamı (`constraints`) yalnız üyenin kendisine döner. Diğer üyelere ilçe adı, menzil, "bütçe kısıtı var" ve şart etiketleri gider (`constraintsSummary`).
  - Koordinat hücresi ve bütçe tutarı başkası için veritabanından da okunamaz (`v_member_constraint_peer`; API-02).
  - Araç ve boş koltuk özeti (AC4) bu listeden hesaplanır.
- **Ertelenen:**
  - AC2 (güncel kişi başı maliyet) GRP-09'da. Güncel görünüm okuma anında RSVP'den hesaplanacak; RSVP yazması ayrıca bir hesap tetiklemez.
  - AC3 (karardan sonra RSVP teyidi) GRP-08'de. Tarih oyları (GRP-06) ve karar kilidi gerekir.
  - Kısıt yazma (`putMyConstraints`) GRP-05 birinci parçasıyla geldi (aşağıdaki not).
- Testler: `apps/api/test/trip-members.int.test.ts` (3), `packages/db/test/migrations.int.test.ts` (1 yeni test ve yetki envanteri).

**Varsayım (GRP-04):**

- `carSeats`: `null` "araçla gelmiyorum ya da belirtmedim", sayı "sürücü dışında boş koltuk" demektir. Spec yalnız 0–8 aralığını tanımlıyor.
- Koltuk özetine yalnız `going` diyen üyelerin koltukları girer.
- PUT'ta gövdede olmayan alan değişmez. Bu, PUT'un "tam değiştirme" anlamından bilinçli bir sapmadır. Evcil hayvan aynı zamanda kısıttır (GRP-05 AC1); yalnız `rsvp` gönderen bir istemci onu sessizce silmemeli.
- Liste sırası yukarıdaki gibidir; spec sıra tanımlamıyor.

**Öneri (GRP-04):**

- ~~Koltuk özeti (AC4) şimdilik sunucuda ayrı alan değil.~~ Uygulandı (15.12.2026): `Trip.seatSummary` (aşağıdaki koltuk özeti notu).

**Açık soru (GRP-04):**

- `maybe` diyenlerin koltukları özete katılsın mı? Şimdilik hayır.
- Organizatör "Gelemiyorum" diyebiliyor; PRD bunu kısıtlamıyor. Organizatörü gelmeyen plan için uyarı gerekir mi?
- RSVP değişikliği organizatöre bildirim olarak gitsin mi? PRD bildirim tablosunda yalnız karardan sonraki teyit isteği var.


**Uygulama notu (14.12.2026, GRP-14 birinci parça):** Rol ve üyelik yönetimi uygulandı: `updateMember` (rol, sahiplik devri, görünen ad) ve `removeMember` (çıkarma, ayrılma). Kod: `apps/api/src/modules/trips/members.ts`, `apps/api/src/modules/trips/members.controller.ts`. Migration: `packages/db/migrations/0019_member_management.sql`. Misafir birleştirme ve cihaz bağlama kodu ikinci parçada. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de yapıldı (P3 rol yönetimi: Mindtrip); yeni kıyas gerekmedi, hazır kod yok.

- **Rol (AC1):** Yalnız organizatör rol verir: `co_organizer` ya da `member`. Ortak organizatör en çok 3; dördüncüsü 409 `resource-limit-reached` (`limit: co_organizers`). Aynı rol yeniden verilirse değişiklik olmaz, sürüm artmaz.
- **Sahiplik devri (AC2):** `role: organizer` sahipliği devreder. Hedef kayıtlı üye olmalı; misafire devir ve misafire rol 422 `invariant` (`/role`). Eski organizatör ortak organizatör olur. Hedef üye iken ortak organizatör sayısı doluysa devir 409 döner; önce biri üyeye çevrilir. Organizatör kendi rolünü değiştiremez (422).
- **Görünen ad:** Yalnız üyenin kendisi değiştirir; başkasının adı 403. Kurallar katılımdakiyle aynı (2–40, NFC, denetim ve yön karakteri yok).
- **Karar sırası:** hedef üye (bilinmeyen, bozuk ya da başka planın üyesi aynı 404; AZ-04) → yetki (403) → sürüm (409 `version-conflict`, gövdede bakanın göreceği güncel hâl) → alan kuralları (422) → sınır (409) → yazma.
- **Çıkarma ve ayrılma (AC3):** Organizatör ve ortak organizatör başka üyeyi çıkarır; ortak organizatör organizatörü çıkaramaz (403). Üye kendi kaydını silerse ayrılır. Organizatör önce sahipliği devretmelidir (409 `invalid-state`). `version` sorgu parametresi zorunlu.
  - Etkiler tek transaction'da: üye satırı `removed_at` ve `removal_kind` (`left`, `removed`) alır. Etkin üye ve ortak organizatör sayacı düşer, plan sürümü artar. Rezervasyon sorumlusuysa alan boşalır. Kısıt kaydı silinir.
  - Misafirin bütün oturumları kapanır (`member_removed`; SES-04). Misafir kendisi ayrıldıysa tarayıcısındaki misafir çerezi de silinir. Kayıtlı üyenin plan erişimi her istekteki üyelik denetimiyle anında biter.
  - Ayrılan kayıtlı üye aynı davetle yeniden katılabilir; yeni üyelik açılır.
  - Oylar ve harcamalar henüz yok. Oyların silinmesi GRP-06/07 ile, harcamaların "Ayrılan üye" adıyla kalması ledger dilimiyle `trips.end_membership`'e eklenecek.
- **Denetim:** `trips.member.role`, `trips.ownership.transfer` (önceki organizatörün üye kimliğiyle), `trips.member.remove`, `trips.member.leave`.
- **Veritabanı:** Rol ve sonlandırma yalnız `trips.set_member_role` ve `trips.end_membership` ile yazılır; ikisi de aktörü RLS bağlamından okur ve kuralları yeniden denetler. "En az bir organizatör" commit'te denetlenir (`trip_member_organizer_required`).
- **GRP-02 açık sorusu kapandı:** Davet iptali, o davetle katılmış üyeleri etkilemez. PRD §6.5 bunu söylüyor: "Organizatör linki iptal eder; mevcut üyeler etkilenmez." Tek tek çıkarma bu uçla yapılır.
- Testler: `apps/api/test/trip-members.int.test.ts` (3 yeni: rol, devir, çıkarma ve ayrılma), `packages/db/test/migrations.int.test.ts` (1 yeni test ve yetki envanteri).

**Varsayım (GRP-14 birinci parça):**

- Misafir ortak organizatör ya da üye rolü alamaz; veritabanı kuralı da misafir satırında hesap ister. Misafir önce hesap açar (ACC-04), sonra rol alır.
- Devirde ortak organizatör sayısı doluysa eski organizatör üyeye düşürülmez; devir reddedilir. Böylece kimse habersiz rol kaybetmez.
- Çıkarma da ayrılma da `removeMember` ile; ayrımı hedefin aktörün kendisi olup olmadığı belirler.
- Çıkarılan üyeye bildirim gitmez; PRD bildirim tablosunda yok.

**Açık soru (GRP-14 birinci parça):**

- Çıkarılan kayıtlı üye aynı davetle yeniden katılabiliyor. Organizatörün bir kişiyi kalıcı engellemesi gerekir mi? Şimdilik davet iptali ve yeni davet bu ihtiyacı karşılıyor.
- Ayrılan misafirin e-posta adresi üye satırında kalıyor. Saklama süresi plan saklama kuralına bağlanmalı **[HUKUK-UZMAN]**.

**Uygulama notu (14.12.2026, GRP-14 ikinci parça):** Misafir birleştirme ve cihaz bağlama uygulandı: `proposeMemberMerge`, `acceptMemberMerge`, `createDeviceLinkCode`, `linkDeviceWithCode`; OTP `guest_merge` amacı; `claimGuestMembership` için `allowMerge: true`. Kod: `apps/api/src/modules/trips/merges.ts`, `apps/api/src/modules/trips/device-linking.ts`, `apps/api/src/modules/identity/device-links.ts`, `apps/api/src/modules/identity/otp.ts` (`GuestMergeCodes`), `apps/api/src/modules/trips/guest-claims.ts`. Migration: `packages/db/migrations/0020_member_merge.sql`.

**Doğrulanmış (testle):**

- **Öneri (`organizer_proposal`):** Yalnız organizatör ve ortak organizatör önerir; üye ve misafir 403. Kaynak misafir olmalı, kaynak ve hedef farklı olmalı (422 `invariant`). Bilinmeyen ya da başka planın üyesi 404 (AZ-04). Yanıt 202 + `MergeRequest` (`pending`, 48 saat). Aynı kaynak için ikinci açık öneri 409 `invalid-state`.
- **Onay:** Yalnız önerinin kaynak ya da hedef üyesi, kendi oturumuyla onaylar. Öneren onaylayamaz (403): organizatör bir misafiri kendine tek başına birleştiremez (31 J-15). Öneriyi göremeyen üye 404 alır (RLS: öneriyi yalnız organizatörler ve iki üye görür). Sürüm uyuşmazlığı 409 `version-conflict`. Süresi dolan ya da üyelerinden biri ayrılan öneri onay denemesinde kalıcı olarak kapanır (`expired`, `cancelled`) ve 409 döner.
- **Birleştirmenin etkisi (tek transaction, `trips.apply_member_merge`):** kaynak üye `removal_kind = merged` ve `merged_into_member_id` ile kapanır; etkin üye sayısı düşer. Kısıt kaydı hedefe taşınır (hedefte varsa kaynağınki silinir). Hedefin RSVP'si `pending` ise kaynağın RSVP, evcil hayvan ve koltuk bilgisi alınır. Rezervasyon sorumluluğu hedefe geçer. Kaynağı içeren diğer açık öneriler kapanır.
- **Oturumlar (SES-02, SES-04):** Kaynağın bütün misafir oturumları aynı transaction'da kapanır. Onaylayan cihaz misafirse ve hedef misafirse bu cihaza hedefe bağlı yeni misafir oturumu verilir; hedef bu cihazsa eski oturum `rotated` olur. Hedef kayıtlı üyeyse misafir çerezi silinir, `session` ve `csrfToken` null döner; kişi hesabıyla girer.
- **E-postayla kendi birleştirme (`self_email`):** Yalnız kaynak misafirin kendi oturumu (kullanıcı oturumu 403). Kod `POST /v1/auth/otp/request` ile `purpose = guest_merge` için istenir. Kod yalnız adres plandaki başka bir kayda aitse üretilir ve gönderilir: hedefin doğrulanmış misafir adresi ya da hedef hesabın adresi. Eşleşme yoksa yanıt aynı 202 olur, kod üretilmez ve e-posta gitmez. Birleştirme ucu kodu aynı transaction'da tüketir. Yanlış kod, başka kayda ait adres ve süresi dolmuş kod aynı 400 `otp-invalid` döner. Yanlış deneme sayılır ve kalıcıdır. Bu kod giriş ucunda (`/v1/auth/otp/verify`) geçmez (AUT-03).
- **Hesaba bağlarken birleştirme (`allowMerge: true`):** Hesap planda zaten üyeyse misafir kaydı o üyeliğe birleşir. Rol korunur. Kayıt `method = guest_claim` ile yazılır. Yanıt `outcome = merged`, `memberId` hesabın üyeliği, `mergedFromMemberId` misafir kaydıdır. Misafir oturumları kapanır, kullanıcı oturumu yenilenir.
- **Cihaz bağlama kodu:** Yalnız misafir üye, kendi oturumundan üretir (kayıtlı üye 403). Kod 8 karakterdir (40 bit), karışan harf içermez ve 10 dakika geçerlidir. Sunucuda HMAC(pepper, plan ‖ kod) saklanır; ham kod yanıtta bir kez görünür. Yeni kod öncekini iptal eder. Bağlama ucu kimliksizdir ve küçük harf, boşluk ve tireyi kabul eder.
- **Bağlama hataları:** Plan yoksa, kimlik bozuksa, kod yanlış, süresi dolmuş, kullanılmış ya da iptal edilmişse aynı 400 `device-link-code-invalid` döner. Kodu üreten oturum kapandıysa ya da üye plandan çıktıysa da aynı yanıt. Kod koşullu güncellemeyle bir kez tüketilir (BUS-02).
- **Kaba kuvvet (AUT-02, RES-01):** Plan + IP başına 10 dakikada 5 başarısız denemede plandaki bütün açık kodlar iptal edilir. `device_link.bruteforce` güvenlik olayı yazılır (LOG-01). Kapıda ayrıca IP başına 10 dakikada 20 istek (`device-link`), kod üretiminde saatte 5 (`device-link-code`). Sayaç yoksa istek 503 ile reddedilir. Yabancı `Origin` 403 (WEB-03).
- **Denetim:** `trips.member.merge_propose`, `trips.member.merge` (üç yol için; `method` alanıyla), `trips.device_link.create`, `trips.device_link.consume`. Güvenlik olayları: `device_link.linked`, `device_link.bruteforce`, `guest.merged`.
- Testler: `apps/api/test/member-merge.int.test.ts` (4 yeni), `apps/api/test/guest-upgrade.int.test.ts` (`allowMerge` ve `guest_merge` beklentileri güncellendi), `packages/db/test/migrations.int.test.ts` (2 yeni test ve yetki envanteri).

**Varsayım (GRP-14 ikinci parça):**

- Cihaz bağlama kodu yalnız misafir üyeye verilir. Plana bağlı misafir oturumu yalnız misafir üyelikte açılabilir (veritabanı kuralı). Kayıtlı üye diğer cihazında hesabıyla giriş yapar.
- Birleştirmede hedefin RSVP'si `pending` ise kaynağınki alınır; hedef yanıt verdiyse hedefinki korunur.
- Bu sürümde yalnız kısıt, RSVP ve rezervasyon sorumluluğu taşınır. Oylar (GRP-06/07), harcama ve transferler (ledger) ve program öğeleri kendi dilimleriyle `trips.apply_member_merge`'e eklenecek.
- Süresi dolan öneri zamanlanmış bir işle değil, ilk erişimde kapanır (öneri ya da onay denemesi).
- `Idempotency-Key` iki birleştirme ucunda isteğe bağlıdır ve yok sayılır: tekrar eden istek durum kuralıyla 409 alır.
- `member_merge_requested` bildirimi uygulandı (25.12.2026, migration `0090_member_merge_notice.sql`): öneren dışındaki iki tarafa uygulama içi bildirim ve anlık e-posta gider; siteden `/bildirimler` → plan → Üyeler ile onay ekranı açılır. E-postada öneri kimliği yoktur.

**Öneri (GRP-14 ikinci parça):**

- Web istemcisi bildirim gelmeden önce de öneriyi gösterebilsin diye üye görünümüne (`TripMember`, yalnız kendi satırı) bekleyen öneri kimliği eklenebilir. Sözleşme değişikliği gerektirir; NOT-01 ile birlikte karar verilmeli.

**Açık soru (GRP-14 ikinci parça):**

- Birleştirilen misafir kaydının satırı (ad, e-posta) `merged` olarak kalıyor. Saklama süresi ve anonimleştirme zamanı plan saklama kuralına bağlanmalı **[HUKUK-UZMAN]**.
- Cihaz bağlama kodu IP başına sayılıyor. Aynı ağdaki (ör. kamp alanı Wi-Fi'si) bir saldırgan meşru kullanıcının denemelerini de tüketebilir. Kabul edilebilir mi, yoksa sayaç kod üreten üyeye de bağlanmalı mı?

**Uygulama notu (14.12.2026, GRP-05 birinci parça):** Üye kısıtlarının yazma ucu uygulandı: `putMyConstraints`. Kod: `apps/api/src/modules/trips/members.ts`, `apps/api/src/modules/trips/members.controller.ts`. Migration yok; yetki `packages/db/grants.sql`'de. Grup radarı ikinci parçada. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de yapıldı (P4 "üye kısıtlarıyla grup radarı": kıyasta yalnız Mindtrip'te herkesin tercihi var); yeni kıyas gerekmedi, sahibin diğer projelerinde hazır kod yok.

**Doğrulanmış (testle):**

- **Yalnız kendi kaydı (AC1):** Üye, misafir dahil, yalnız kendi kısıtını yazar. Sorgu üye kimliğiyle sınırlı, satır politikası da aktörün üyeliklerine (iki bariyer, AZ-02). Durum: taslak, planlama, karar; kapanan planda 409 `invalid-state`.
- **Gövde kuralı:** `putMyRsvp` ile aynı. Gövdede olmayan alan değişmez, `null` temizler. `maxDriveMinutes` zorunlu (30–240, 15'in katı). Değer değişmezse satır yazılmaz ve sürüm artmaz.
- **Çıkış noktası:** Nokta H3 r8 hücresine yuvarlanır; ham koordinat saklanmaz, dönmez (İL-10). İlçe, merkez hücresine çevrilir. Kayıtlı çıkış noktası yalnız sahibine çözülür; misafirde ve başkasının kaydında aynı 422 `reference_not_found` (`/origin/savedOriginId`). Bilinmeyen ilçe `/origin/districtId`, kapsam dışı nokta `/origin` `origin_outside_tr`.
- **Bütçe:** `budgetPerPersonKurus: null` bütçeyi ve kipini siler. Kip (`budgetMode`) yalnız bütçeyle verilir; bütçe yokken kip 422 `invariant`. Bütçe verilip kip verilmezse mevcut kip, yoksa `flexible`.
- **Şart etiketleri:** Kapalı sözlükten (şema) ve yayımdaki etiketlerden; en çok 8, tekrar yok.
- **Görünürlük (AC2):** Yanıt kendi projeksiyonudur (`TripMember`, `constraints` dolu). Diğer üyeler, organizatör dahil, yalnız ilçe adı, menzil, "bütçe kısıtı var" ve şart etiketlerini görür. Hücre, ilçe kimliği, tutar ve kip dönmez.
- Testler: `apps/api/test/trip-members.int.test.ts` (1 yeni; liste testleri `budgetMode` ile güncellendi), `packages/db/test/migrations.int.test.ts` (RSVP testine güncelleme yetkisi denetimi ve yetki envanteri).

**Varsayım (GRP-05 birinci parça):**

- Sözleşmeye `budgetMode` eklendi (`ConstraintsInput`, `MemberConstraints`). AC7 ("bir üye bile sıkı işaretlediyse grup bütçesi sıkı") bu alan olmadan uygulanamazdı; veri modelinde sütun zaten vardı.
- PUT tam değiştirme değil; gövdede olmayan alan korunur (GRP-04 ile aynı karar). Böylece yalnız menzili değiştiren istemci bütçeyi sessizce silmez.
- Tercih etiketleri (`preferred_tags`) bu uçla yazılmaz; Radar planından açılan planda organizatörün tercihleri kopyalanır. Grup radarında his girdisi istekten gelir (ikinci parça).
- Kısıt değişikliği denetim kaydına yazılmaz: kişisel tercih, yetki değişikliği değil.

**Açık soru (GRP-05 birinci parça):**

- Kısıt kaydı, üye ayrılınca silinir (GRP-14). Plan tamamlanınca kısıtlar (yuvarlanmış konum, bütçe) ne kadar saklanmalı? Plan saklama kuralına bağlanmalı **[HUKUK-UZMAN]**.

**Uygulama notu (14.12.2026, GRP-05 ikinci parça):** Grup radarı uygulandı: `runGroupRadar` (`POST /v1/trips/{tripId}/radar`). Kod: `apps/api/src/modules/trips/group-radar.ts` ve `group-radar.controller.ts` (kapı, tarih seçeneği, katılımcılar), `apps/api/src/modules/radar/group-query.ts` (saf kurallar), `group-searches.ts` (çalıştırma ve kayıt), `catalog-engine.ts` (çok çıkışlı menzil ve çoğunluk). Migration 0021. Rakip kıyası birinci parçadaki gibi (`PAZAR_ARASTIRMASI.md`, P4); sahibin diğer projelerinde hazır kod yok.

**Doğrulanmış (testle):**

- **Katılımcılar (AC6):** RSVP'si "Geliyorum" ya da "Belki" olan etkin üyeler ve her durumda organizatör. Liste veritabanında `trips.group_radar_members` ile okunur; `app_api` kısıt tablosunu yine okuyamaz. Çıkış noktası ya da menzili olmayan katılımcı sert filtreye girmez; sayısı `groupSummary.unconstrainedCount` ("X kişi kısıt girmedi"). Kimsenin çıkış noktası yoksa 422, kök işaretçi, `invariant`.
- **Menzil (AC3):** Her katılımcının menzili sert filtredir; yaklaşık sürede ×1,2 payı (tek kişilik aramayla aynı). Aday tesisler her çıkış hücresinden kendi menziliyle aranır; birleşimden kuş uçuşu çoğunluk ön elemesiyle en çok 60 aday kalır. Süre matrisi M çıkış × N aday (`TravelTimes.fromOrigins`; ön hesap, yerel Valhalla ya da yaklaşık).
- **Yol değeri:** Katılımcı bazında `1 − (t_i / menzil_i)^1,5`, menzil dışında 0; grup değeri `0,5 · en düşük + 0,5 · ortalama` (ağırlık sıralama sürümünün `groupDriveMinWeight` parametresi). Kartın süresi menzil içindeki en uzun yoldur; `memberFit` en uzun ve ortalama süreyi verir.
- **Çoğunluk (AC4):** Herkese uyan aday varsa yalnız onlar döner. Yoksa yarıdan fazlasına uyan en iyi 3 aday, `memberFit.fitsAll = false` ve `out_of_range_for_members` uyarısıyla ("1 kişi için menzil dışında."). Kimseye uymuyorsa sonuç boş; grup aramasında gevşetme önerisi üretilmez.
- **Bütçe (AC3, AC7, AC2):** Bütçesi olanların en düşüğü; biri bile sıkıysa sıkı. Yanıtta tutar yok: `query.budget` null, aşım uyarısı oransız ("Grubun bütçe sınırının üstünde."). `groupSummary` yalnız "uygulandı mı" ve kipi taşır. Tutar kayıtta saklanır (okuma aynı sıralamayı kurar).
- **His (AC3):** Şart etiketleri birleşir (katılımcıların ve isteğin). Tercih etiketleri oydur: aynı üyenin tekrarı bir oy, istekteki tercih bir oy. His değeri karşılanan oy / toplam oy.
- **Zaman (AC5):** `dateOptionId` ya da `timeWindow`'dan yalnız biri; ikisi birden `/timeWindow invariant`, hiçbiri `/dateOptionId required` (GRP-06'dan beri hiçbiri verilmezse öndeki seçenek ya da planın tarihleri; GRP-06 notu). Tarih seçeneği yalnız bu planın tarih oylamasından ve kaldırılmamışsa; başka planınki, kaldırılmış ve olmayan aynı 422 `reference_not_found`. Seçenek ilk gün 09:00 – son gün 19:00 (Europe/Istanbul) penceresine çevrilir; başlangıç geçmişse sonraki tam saatten. Radar ufku dışındaki seçenek `/dateOptionId max`.
- **Kayıt ve okuma:** Arama `source = 'group'`, `trip_id` ve `group_summary` ile saklanır; aktör kullanıcı ya da misafir (anonim değil). Planın etkin üyeleri, misafir dahil, `getRadarSearch` ve `getRadarPlan` ile aynı kaydı okur; plan dışı, kimliksiz ve ayrılan üye 404. Grup araması yeni plana kaynak olamaz (`createTrip` `fromPlan` → 422 `reference_not_found`).
- **Karar sırası:** plan kapsamı (404) → rol ve durum kapısı (taslak ve planlama; kapanan planda 409 `invalid-state`) → gövde (422) → arama. CSRF 403, kimliksiz 401. Hız sınırı `radar` sınıfı. Reddedilen istek kayıt yazmaz.
- **Gizlilik (AC2):** Yanıtta üye kimliği, adı, ilçesi, çıkış hücresi ve bütçe tutarı yok; test yanıt metninde bunları arar. Kayıtta çıkış hücresi de yok (`origin_cell_id` null).
- Testler: `apps/api/test/group-radar.int.test.ts` (5), `apps/api/test/unit/group-radar.unit.test.ts` (5), `apps/api/test/unit/radar-engine.unit.test.ts` (grup uyarıları), `packages/db/test/migrations.int.test.ts` ("grup radarı (GRP-05)").

**Varsayım (GRP-05 ikinci parça):**

- AC5'teki "öndeki seçenek" ve "organizatörün işaretlediği seçenek" istemcide seçilir ve `dateOptionId` olarak gönderilir; oylama sayımı GRP-06'da gelir. Tarih seçeneği yoksa istemci planın tarih aralığını `timeWindow` olarak gönderir.
- Tarih seçeneği yalnız gün taşır; 09:00–19:00 penceresi tek kişilik aramanın hafta sonu varsayımıyla aynı.
- "Çoğunluk" yarıdan fazlası demektir (3 kişide 2, 4 kişide 3). Çoğunluk yolunda en çok 3 aday döner (AC4); istenen `limit` daha düşükse o.
- Katılımcı sayısı en çok 20 (radar `party` sınırı), evcil hayvan toplamı en çok 5; aşan grupta 422. Plan 30 üyeye kadar çıkabilir; bu sınır tek kişilik aramanın sınırıdır.
- Grup aramasında çıkış noktası yanıtta ve kayıtta yok; `query.maxDriveMinutes` katılımcıların en geniş menzilidir.

**Öneri (GRP-05 ikinci parça):**

- GRP-06 ile sunucu "öndeki seçenek" kısayolunu kendisi çözebilir (gövdesiz istek); istemci kuralı tekrar yazmaz.
- Grup radarı soğuk matriste yavaş olabilir (40-architecture §10 ölçümü). Üye hücreleri kısıt kaydedilince arka planda ön hesaba alınabilir (GEO-02 ön hesap işi).

**Açık soru (GRP-05 ikinci parça):**

- `scoreBreakdown.budget` bileşen değeri ve maliyet tahmini birlikte grubun en düşük bütçesini yaklaşık ele verebilir (kimin olduğu bilinmeden). Grup aramasında bu değer gizlensin mi, kaba aralığa mı yuvarlansın? Sahibin kararı.
- Grup aramasında en düşük bütçe ve katılımcı sayısı 30 gün saklanır ve planın bütün üyelerine okunur kayıtla birliktedir (tutar yanıtta yok). Bu saklama ve amaç sınırı uygun mu **[HUKUK-UZMAN]**?

**Uygulama notu (14.12.2026, GRP-06):** Tarih oylaması uygulandı: `createPoll`, `listPolls`, `updatePoll`, `addPollOption`, `putMyVotes`. Kod: `apps/api/src/modules/trips/polls.ts` ve `polls.controller.ts` (kapı, nesne, yazma), `poll-rules.ts` (saf kurallar: etiket, tarih, sıralama), `poll-close.handler.ts` (son tarih süpürmesi, worker). Migration 0022. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de (P4 "tarih oylaması": kıyasta Partiful "Find a Time"); yeni kıyas gerekmedi, sahibin diğer projelerinde oylama kodu yok.

**Doğrulanmış (testle):**

- **Açma (AC1):** Organizatör ve ortak organizatör, plan taslak ya da planlamadayken 1–10 tarih seçeneğiyle açar (201, isteğe bağlı Idempotency-Key). Plan başına tek açık tarih oylaması; ikincisi 409 `invalid-state`. Seçeneksiz `/options min`; aynı aralık iki kez `/options/{i} invariant`.
- **Seçenek kuralları:** Başlangıç bugün ya da sonrası (Europe/Istanbul) ve en çok bir yıl ileride; bitiş başlangıçtan önce değil; en çok 31 gün. Hatalar `/startDate min|max|format`, `/endDate invariant|max`. Etiket Türkçe: "15–16 Mayıs", "30 Mayıs – 1 Haziran", tek gün "15 Mayıs"; yıl yalnız aralık yıl değiştirirse yazılır.
- **Seçenek ekleme (AC1, §6.2):** Organizatörler her zaman; üye ve misafir yalnız plan ayarı `membersCanAddOptions` açıksa (değilse 403). Var olan aralık 422 kök `invariant`; 11. seçenek 409 `resource-limit-reached`. Plan ve tesis seçeneği bu dilimde 422 `unsupported_combination`. Ekleme oylama sürümünü artırır.
- **Oy (AC2):** Bütün roller, yalnız plan `planning` iken (taslakta 409). Üç değer `yes` / `maybe` / `no`. PUT tam yerine koymadır; boş dizi oyları geri çeker. Aynı seçeneğe iki oy `/votes/{i}/optionId invariant`, bilinmeyen ya da kaldırılmış seçenek `reference_not_found`. Veritabanında üye–seçenek tekil (PK) ve yalnız kendi oyu yazılır (BUS-02). Oylama satırı kilitlenir; aynı üyenin eşzamanlı iki PUT'u sırayla işlenir. Oy sürümü artırmaz. Hız sınırı `vote` sınıfı.
- **Sonuç (AC3):** Önce az "Uygun değil", sonra çok "Uygun". İkisi de eşit seçenekler aynı sırayı paylaşır (1, 2, 2); dizi içinde erken tarih önde. `results[0]` öndeki seçenektir.
- **Görünürlük (AC5):** Anonim olmayan oylamada `ballots` planın üyelerine isimli oyları verir. Anonim oylamada `ballots` null, yalnız toplamlar ve `myBallots`. Başkasının oyu veritabanı politikasıyla da okunamaz; test organizatör dahil her yanıtta diğer üyelerin kimliğini arar. Plan ayarı `anonymousVotes` açıksa yeni oylama anonim açılır; anonimlik kapatılamaz.
- **Kapatma ve son tarih (AC4):** `updatePoll` organizatörlere; `version` zorunlu, eski sürüm 409 `version-conflict`. Kapatma `poll.closed` olayını (`closedBy: member`) aynı transaction'da yazar. Son tarih gelecekte ve en çok 90 gün; `null` kaldırır. Kapalı oylamada oy, seçenek ve ikinci kapatma 409 `invalid-state`; yeniden açma yok. Son tarihi geçen oylama süpürmeden önce de `closed` görünür ve oy almaz (veritabanı da reddeder). `poll-close` işi her dakika süresi gelenleri `system` olarak kapatır ve `poll.closed` (`closedBy: system`) yazar; ikinci çalışma bir şey yapmaz.
- **Üyelik bitince:** Ayrılan ya da çıkarılan üyenin oyu silinir, sayıma girmez. Misafir birleştirmede oy hedefe geçer (veritabanı testi).
- **Grup radarı (GRP-05 AC5 tamamlandı):** `dateOptionId` ve `timeWindow` verilmezse sunucu öndeki tarih seçeneğini kullanır (açık oylama, yoksa en son oylama); oylama ya da seçenek yoksa planın tarih aralığını; o da yoksa 422 `/dateOptionId required`.
- **Karar sırası:** plan kapsamı (404; başka planın oylaması ve bozuk kimlik de 404) → rol ve durum kapısı (403, 409) → oylama durumu (409) → gövde (422). CSRF 403, kimliksiz 401. Yanıtlar `private, no-store`.
- Testler: `apps/api/test/polls.int.test.ts` (6), `apps/api/test/unit/polls.unit.test.ts` (7), `apps/api/test/group-radar.int.test.ts` (pencere testi genişledi), `apps/api/test/unit/worker.unit.test.ts` (olay örneği), `apps/api/test/worker.int.test.ts` (zamanlayıcı), `packages/db/test/migrations.int.test.ts` ("oylar (GRP-06)").

**Varsayım (GRP-06):**

- Seçenek en çok bir yıl ileride başlar, son tarih en çok 90 gün ileride. PRD sınır koymuyor; uç değerler için konuldu.
- Oy oylama sürümünü artırmaz; sürüm yalnız kapatma, son tarih ve seçenek değişikliğinde artar. Oy PUT'u sürüm istemez (spec `VotesInput`'ta `version` yok).
- Plan oylaması (GRP-07) açılmıyor; ama radardan plan açınca oluşan plan oylamasına sıralı oy (`rankings`, 1–3) bu dilimde verilebilir. Puan 3/2/1, eşitlikte birinci tercih sayısı.
- Plan ayarı `anonymousVotes` sonradan kapatılsa da anonim açılmış oylama anonim kalır (veritabanı kuralı).
- Son tarih süpürmesi dakikalıktır: bildirim en çok yaklaşık bir dakika gecikir; oy kapısı ise saniyesinde kapanır.

**Öneri (GRP-06):**

- Planlanan `poll-close` gecikmeli işi yerine dakikalık süpürme seçildi. Son tarih değişince iptal edilecek iş yok; Redis kaybında yeniden kurulacak iş yok. 40-architecture §12 tablosu güncellendi.
- `poll.opened` ve `poll.closing_soon` olayları bildirim dilimiyle (NOT-01) eklenmeli; tüketicisi olmayan olay şimdilik yazılmadı. `poll.closed` için de tüketici o dilimde.
- Organizatörün "öndeki dışında bir seçeneği işaretlemesi" (AC5 GRP-05) karar dilimiyle (GRP-08) gelmeli.

**Açık soru (GRP-06):**

- Anonim oylamada eşleşme veritabanında durur (tek oy kuralı için). Destek ekibi bu eşleşmeyi hiçbir ekranda görmeyecek; yine de "anonim" sözü kullanıcıya bu ayrıntıyla mı anlatılmalı? Aydınlatma metnine bağlanmalı **[HUKUK-UZMAN]**.
- Kapanan oylamanın oyları plan arşivlenene kadar saklanır. Plan tamamlanınca oy satırları silinsin mi, sayımlar mı kalsın? Sahibin kararı (plan saklama kuralıyla birlikte).

**Uygulama notu (14.12.2026, GRP-07 birinci parça):** Plan oylaması ve seçenek kartı uygulandı: `createPoll` `type: plan`, `addPollOption` plan ve tesis seçeneği. Kod: `apps/api/src/modules/trips/polls.ts` (kapı, kaynak, yazma), `apps/api/src/modules/radar/poll-cards.ts` (kaynak arama denetimi, kart ve uyarı metni), `catalog-engine.ts` `evaluatePlace` (tek tesis, grup için), `catalog/radar-reads.ts` `placeById`. Migration yok. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de (P4 "yer ve plan oylaması": Mindtrip, Roameo, Anywayr); yeni kıyas gerekmedi, sahibin diğer projelerinde oylama kodu yok. AC4 ("Bilgiler değişti") ikinci parçada (aşağıda).

**Doğrulanmış (testle):**

- **Açma (AC1):** Plan oylaması 1–8 seçenekle açılır; seçenek Radar planı (`searchId` + `planId`) ya da yayındaki tesis (`placeId`; konaklama, aktivite ya da doğa noktası). Plan başına tek açık plan oylaması (ikincisi 409 `invalid-state`). Seçeneksiz `/options min`, 9 seçenek `/options max`, aynı tesis iki kez `/options/{i} invariant`, tarih aralığı `/options/{i} unsupported_combination`. Reddedilen açılış kayıt bırakmaz.
- **Kaynak (AZ-04):** Arama isteyenin okuyabildiği bir arama olmalı: kendi kullanıcı araması, anonim arama ya da bu planın grup araması. Başka planın grup araması, başka kullanıcının araması, aramada olmayan plan ve olmayan kimlik aynı 422 `/searchId reference_not_found`. Taslak tesis, yeme-içme yeri ve olmayan kimlik 422 `/placeId reference_not_found`. Kaynak plan önerisinin kimliği saklanır; api rolü onu okuyamaz.
- **Kart (AC2):** Kart kaynağı ne olursa olsun grubun katılımcılarıyla hesaplanır (Radar planının tutarı aramayı yapanın kişi sayısına göredir, kopyalanmaz): kişi başı tahmin "Geliyorum" sayısıyla (sentetik kampta tek çadır alanı ÷ 3 = 148 TL), en uzun yol katılımcıların çıkış noktalarından (600 dakika sınırlı), hava ve fiyat öndeki tarih seçeneğinden, belge numarası tesis kartından. Tarih yoksa `perPerson` ve `weather` null, yol yine hesaplanır.
- **Uyarı (AC5):** Çelişen seçenek eklenir, `warnings` taşır: `pets` (evcil hayvanı politikaya uymayan üye), `tag` ("şart" etiketi tesiste doğrulanmış olarak yok), `range` (menzil dışında), `budget` (tahminin alt sınırı sıkı bütçeyi aşıyor), `closed` (seçili tarihlerde kapalı), `capacity` ("Geliyorum" sayısı ünitelere sığmıyor). Metin örnekleri: "Evcil hayvanı kabul etmiyor: 1 üye", ""evcil hayvan kabul" şartı karşılanmıyor: 1 üye". Yanıtta üye adı, ilçesi, hesap kimliği ve bütçe tutarı yok (test arar).
- **Oy (AC3):** En çok 3 sıralama, 3/2/1 puan; sonuç puan, sonra birinci tercih sayısı, sonra ekleme sırası. Sıralama uçtan uca testte: 5 puan önde, 3 puan ikinci, oysuz seçenek son.
- **Seçenek ekleme:** Organizatörler her zaman; üye ve misafir yalnız `membersCanAddOptions` açıksa (değilse 403). Aynı tesis (başka kaynaktan da) 422 kök `invariant`; tarih oylamasına tesis ve plan oylamasına tarih 422 kök `unsupported_combination`; 9. seçenek 409 `resource-limit-reached` (veritabanı tetikleyicisi de keser). İsteğe bağlı Idempotency-Key ile tekrar aynı seçeneği döner (`Idempotent-Replayed: true`).
- **Eşzamanlılık:** Kart oylama kilidi alınmadan hesaplanır; kilit yalnız yazmada tutulur ve oylamanın durumu kilitten sonra yeniden denetlenir. Sınır ve aynı tesis yarışını veritabanı keser (`poll_option_limit_ck`, `poll_option_place_uq`).
- Testler: `apps/api/test/plan-polls.int.test.ts` (2), `apps/api/test/unit/poll-cards.unit.test.ts` (2), `apps/api/test/polls.int.test.ts` (tür uyumu güncellendi).

**Varsayım (GRP-07 birinci parça):**

- Kişi başı tahmin yalnız ana tesisindir: konaklama (ünite kombinasyonu) ve evcil hayvan ücreti ya da aktivitenin kendi deneyimi. Yakındaki isteğe bağlı aktiviteler karta girmez; seçenekler böylece aynı ölçüyle karşılaştırılır.
- Kişi sayısı "Geliyorum" diyenlerdir (GRP-09 AC1); kimse yoksa katılımcı sayısı (Geliyorum ya da Belki ve organizatör), en az 1.
- Konaklama seçeneği tek günlük tarih aralığında (gece yok) fiyatlanmaz; aktivite ilk gün yapılır sayılır (fiyat ve açıklık o güne göre).
- Yalnız sıkı bütçe çelişkidir; esnek bütçe uyarı üretmez. Fiyatı bilinmeyen tesis bütçeyle çelişmez (Radar'ın katı bütçe kuralı).
- Uyarılar kartla birlikte saklanır (`plan_snapshot` içinde `warnings`); kart yenilenince güncellenir.

**Öneri (GRP-07 birinci parça):**

- Seçeneği kaldırma ucu spec'te yok; organizatörün yanlış eklenen seçeneği kaldırması için `DELETE .../options/{optionId}` (oylar korunur, seçenek `removed_at` ile gizlenir) eklenmeli.
- Kart hesabı dış rotalama servisine gidebildiği için `addPollOption` `write` hız sınıfında kalmalı; ölçüm sonrası ayrı bir sınıf gerekebilir (RES-01).

**Açık soru (GRP-07 birinci parça):**

- Kişi başı tahminde "Belki"ler ayrı senaryo olarak (GRP-09 AC1) kartta da gösterilsin mi? Şimdilik yalnız "Geliyorum" sayısı.
- Uyarı sayısı küçük grupta kimin kısıtı olduğunu ele verebilir (ör. tek evcil hayvan sahibi). Bu kabul edilebilir mi, yoksa 2'nin altındaki sayılar "bazı üyeler" diye mi yazılmalı **[HUKUK-UZMAN]**?

**Uygulama notu (14.12.2026, GRP-07 ikinci parça, AC4):** "Bilgiler değişti" rozeti uygulandı. Mimarideki "okuma anında karşılaştırma" yolu seçildi (40-architecture, "Kuyruğa girmeyen hesap"): ayrı iş ya da olay tüketicisi yok. Kod: `TripPolls.list` → `refreshCards` (`apps/api/src/modules/trips/polls.ts`). Veritabanı: `app_api`'ye `poll_option (plan_snapshot, snapshot_taken_at, info_changed_at)` güncelleme yetkisi (`grants.sql`; migration yok, satır kapsamı mevcut `poll_option_member_scope` politikası).

**Doğrulanmış (testle):**

- Kart, hesaplandığı bağlamın izini saklar: öndeki tarih (ya da planın tarih penceresi), "Geliyorum" sayısı ve katılımcıların kısıtları. İz SHA-256 özetidir; değerleri taşımaz ve yanıta girmez.
- `listPolls` okurken açık plan oylamalarındaki izi tutmayan kartlar yeniden hesaplanır. Öndeki tarih değişince (kısa tarihe "Uygun değil" verilip uzun tarih öne geçince) sentetik kamp tek geceden iki geceye çıkar (148 TL → 296 TL kişi başı), rozet yanar ve sıralama oyu (3 puan) korunur. "Geliyorum" sayısı düşünce tutar yeniden bölünür (2 kişi: 444 TL).
- Bağlam değişmeden yapılan okumalar kartı yeniden yazmaz (`snapshot_taken_at` değişmez); yenilenen kart ikinci okumada yeniden hesaplanmaz.
- İzi olmayan kart (Radar'dan plan açılışındaki ilk kart ve birinci parçadan kalan kartlar) bir kez rozetsiz yenilenir.
- Kapanan oylamanın kartı yenilenmez.
- Testler: `apps/api/test/plan-polls.int.test.ts` (üçüncü test), `packages/db/test/migrations.int.test.ts` (yetki envanteri).

**Varsayım (GRP-07 ikinci parça):**

- Rozet yalnız tarih değişince değil, kişi sayısı ya da kısıt değişip kart değerleri değiştiğinde de yanar (değişen kart aynı rozetle gösterilir). Değerler değişmediyse (ör. kısıt kartı etkilemedi) rozet yanmaz.
- Rozet oylama kapanana kadar kalır; görüldü bilgisi tutulmaz.
- Tesis yayından kalkarsa kart eski hâliyle kalır (yalnız iz güncellenir, her okumada yeniden denenmez); kaldırılan tesisin oylamadan çıkarılması karar kilidinde (GRP-08) ele alınır.
- Hava tahmini bağlam değişmeden yenilenmez: aynı tarihte tahmin güncellense bile kart, bağlam değişene kadar ilk değerini korur.
- Eşzamanlı iki okuma aynı kartı yenilerse koşullu güncelleme yalnız birini yazar; diğeri bir şey yapmaz.

**Öneri (GRP-07 ikinci parça):**

- Tesis tarafındaki değişiklik (`place.updated`, 41-data-model §olaylar) için olay tüketicisi: kartın izine tesis sürümü eklenip aynı yenileme yoluyla rozet yakılabilir. İstemciler (web, mobil) rozeti gösterirken "neyin değiştiği" için eski ve yeni kartı karşılaştırmak isterse eski kart ayrıca saklanmalı.
- Kart yenileme dış rotalama servisine gidebilir; çok seçenekli ve sık okunan planda gecikme ölçülmeli (RES-01). Gerekirse yenileme bir işe taşınır ve okuma yalnız rozeti gösterir.

**Açık soru (GRP-07 ikinci parça):**

- Rozet ne zaman söner: oylama kapanınca mı (şimdiki), üye kartı açınca mı (üye başına görüldü bilgisi gerekir)?

**Uygulama notu (14.12.2026, GRP-08 birinci parça):** Karar kilidi, karar geçmişi ve yeniden açma uygulandı: `lockDecision` (`POST /v1/trips/{tripId}/decision`), `listDecisions` (`GET /v1/trips/{tripId}/decisions`); `transitionTrip` `decided → planning` artık güncel kararı gerekçesiyle "yeniden açıldı" işaretler. Kod: `apps/api/src/modules/trips/decisions.ts` (kilit), `polls.ts` `optionStanding` (seçeneğin kendi oylamasındaki sırası), `trips.ts` `tripView` (karar tarihleri, RSVP teyidi) ve `transition` (yeniden açma), `members.ts` `putMyRsvp` (teyit zamanı). Veritabanı: migration `0023_trip_decision.sql` (karar tablosu, değişmezlik ve kopya tetikleyicisi, güncel karar yabancı anahtarı, durum tetikleyicisine iki kural, `trip_member.rsvp_updated_at`). Olaylar: `trip.decided`, `trip.reopened` (tüketici NOT-01), `poll.closed` (`closedBy: decision`). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de (grup planlama); yeni kıyas gerekmedi, sahibin diğer projelerinde karar kilidi kodu yok. Yayından kalkan tesis özeti (AC3) ikinci parçada.

**Doğrulanmış (testle):**

- Kilit yalnız organizatör ve ortak organizatörün, yalnız `planning` durumunda (üye ve misafir 403, plana üye olmayan 404, kilitli planda 409 `invalid-state`). `tripVersion` güncel değilse 409 `version-conflict` güncel planla döner.
- Kazanan oylardan sunucuda hesaplanır: tarih seçeneği "daha az Uygun değil, sonra daha çok Evet", plan seçeneği puanla. Seçilen tarih ya da plan kendi oylamasında birinci değilse gerekçe zorunlu (422 `/reason required`); gerekçe karar satırında saklanır ve geçmişte üyelere döner.
- Seçenekler bu planın etkin seçenekleri ve doğru türde olmalı (başka türde ya da bulunmayan kimlik 422 `reference_not_found`); rezervasyon sorumlusu etkin üye olmalı. Reddedilen istek yazmaz.
- Kararın kartı karar tarihleri ve o anki "Geliyorum" sayısıyla yeniden hesaplanır ve değişmez olarak saklanır (kişi başı tahmin dahil). Plan `decided` olur; güncel karar, tarih aralığı (karar tarihleri) ve "Rezervasyonu kim yapıyor?" planda görünür.
- Aynı transaction'da açık oylamalar `decision` olarak kapanır, geçiş kaydı ve olaylar yazılır. Eşzamanlı iki kilitlemeden biri 201, diğeri 409 alır; tek karar satırı yazılır.
- RSVP teyidi (GRP-04 AC3): seçilen tarihe "Olabilir" ya da "Uygun değil" diyen üyenin `me.rsvpConfirmationRequested` değeri true olur. Karardan önce gönderilen RSVP teyit sayılmaz; karardan sonra RSVP göndermek (aynı değerle de) teyittir ve değer değişmediyse üye sürümü artmaz.
- Yeniden açma gerekçe ister (PRD §6.3). Eski karar silinmez: `supersededAt` ve `supersedeReason` ile geçmişte kalır, plan `planning`e döner, tarih aralığı organizatörün ön aralığına iner. Yeni kilit ikinci sürümdür; kapanmış oylamaların seçenekleri yeniden seçilebilir. Aynı `Idempotency-Key` ile tekrar aynı kararı döner.
- Veritabanı ikinci bariyer: karar yalnız `planning` planda ve etkin seçeneklerin tarih ve tesis kopyasıyla yazılır; satır değişmez, yalnız bir kez "yeniden açıldı" işaretlenir (zaman sunucudan); güncel karar yalnız kilitte değişir; yeniden açma için önce karar işaretlenmelidir; `app_api` karar silemez. Satır kapsamı üyelikten (RLS).
- Testler: `apps/api/test/decisions.int.test.ts`, `apps/api/test/trips.int.test.ts` (durum geçişleri gerçek kararla), `packages/db/test/migrations.int.test.ts` ("karar (GRP-08)" testi ve yetki envanteri).

**Varsayım (GRP-08 birinci parça):**

- Eşit birinciler kazananı paylaşır; oysuz oylamada bütün seçenekler birinci sayılır, gerekçe istenmez.
- Organizatör kapanmış oylamanın seçeneğini de seçebilir (oylama son tarihle kapanmış olabilir); kaldırılmış seçenek seçilemez.
- Tarihi geçmiş seçenek (başlangıç bugünden önce, Europe/Istanbul) kilitlenemez (422).
- Ayrıntılı maliyet anlık görüntüsü (`cost_estimate`, kombinasyon ve manuel kalemler) GRP-09 ikinci parçada geldi; kararın kartı ayrıca oylama anındaki kişi başı tahmini taşır.
- RSVP teyidi saklanmaz, türetilir ve yalnız üyenin kendisine döner; organizatör kimin teyit edeceğini görmez (anonim oylamada oy sızmaz).
- Kilitte üyelere bildirim gitmez; olay yazılır, tüketici bildirim dilimiyle (NOT-01) gelir.

**Öneri (GRP-08 birinci parça):**

- Bildirim dilimi (NOT-01): `trip.decided` ile üyelere "karar kilitlendi", teyit istenen üyeye ayrıca "katılımını teyit et"; `trip.reopened` ile "karar yeniden açıldı".
- Organizatör ekranında teyit bekleyen kişi sayısı (kim olduğu değil) gösterilebilir; bunun için ayrı bir sayım alanı gerekir.

**Açık soru (GRP-08 birinci parça):**

- Rezervasyon sorumlusu atanmış üye plandan ayrılırsa ne olur: atama boşalsın mı, organizatöre mi geçsin? Şimdilik atama kalır.
- **[HUKUK-UZMAN]** Karar ekranı konaklama ve aktiviteyi birlikte "grup planı" olarak gösteriyor; platform rezervasyon ve ödeme almıyor, kişi başı tutar bilgi amaçlı. Bu gösterimin Paket Tur Sözleşmeleri Yönetmeliği'ndeki "bağlı seyahat düzenlemesi" tanımına girip girmediği doğrulanmalı.

**Uygulama notu (14.12.2026, GRP-08 ikinci parça, AC3):** Yayından kalkan tesis uygulandı. Görünüm tarafı API'de: yayın durumu her okumada katalogdan alınır (`CatalogRadarReads.publishedPlaceIds`). Kod: `apps/api/src/modules/trips/listing.ts` (`unlistedSummary`), `decisions.ts` (karar geçmişi), `polls.ts` (oylama kartları), `trips.ts` `tripView` (`placeNoLongerListed`). Kartlara ilçe adı eklendi (`radar/poll-cards.ts`, `catalog-engine.ts` `evaluatePlace`). Bildirim tarafı worker'da: `place.unpublished` ve `place.published` olayları `trip-place-listing` kuyruğuna gider; `apps/api/src/modules/trips/place-listing.handler.ts` migrator sahipli `trips.sync_decision_place` fonksiyonunu çağırır ve `trip.place_unlisted` / `trip.place_relisted` olaylarını yazar (tüketici NOT-01). Veritabanı: migration `0024_decision_place_listing.sql` (`trips.decision_place_notice`, fonksiyon; api ve worker tabloya erişemez).

**Doğrulanmış (testle):**

- Karardaki tesis yayından kalkınca planda `placeNoLongerListed: true` döner; karar geçmişinde kart salt okunur özete iner: yalnız tesis adı ve ilçe, `noLongerListed: true`; belge numarası, kişi başı tutar, yol süresi ve hava null. Misafir de aynı özeti görür.
- Kapanan oylamadaki aynı tesisin kartı da özete iner ve uyarıları düşer; yayındaki tesisin kartı tam kalır.
- Tesis geri gelince plan uyarısı söner ve saklanan tam kart yeniden döner (kart silinmez, yalnız gösterim değişir).
- Organizatör bildirimi olayı karar başına bir kez yazılır: olay iki kez işlense de `trip.place_unlisted` tek; geri gelince `trip.place_relisted` tek. İş olayın yönüne değil tesisin güncel durumuna baktığı için iki olayın sırası karışsa da sonuç aynı.
- Karar yeniden açıldıysa geri gelme olayı yazılmaz (işaret yine temizlenir).
- `trips.sync_decision_place` yalnız worker'a açık; işaret tablosu api'ye ve worker'a kapalı.
- Testler: `apps/api/test/decisions.int.test.ts` (dördüncü test), `packages/db/test/migrations.int.test.ts` ("karar tesisi yayından kalkınca" ve yetki envanteri), `apps/api/test/unit/worker.unit.test.ts` (olay ve rota örnekleri).

**Varsayım (GRP-08 ikinci parça):**

- Özet karar anındaki ad ve ilçedir; tesis sonradan adını değiştirse de özet değişmez. İlçe alanından önce hesaplanmış kartlarda (`districtName` yok) özet yalnız adı taşır.
- `placeId` özette kalır (şema gereği), ama istemci tesis sayfasına, haritaya ya da paylaşım kartına bağlantı vermez.
- Bildirim yalnız güncel kararı bu tesiste olan kilitli (`decided`) planlar için; tamamlanmış ve iptal edilmiş planlara bildirim gitmez.
- Kilitleme ile yayından kalkma aynı anda olursa (kart yayındayken hesaplandı, kilit commit edilmeden olay işlendi) bildirim olayı kaçabilir; plan uyarısı ve özet yine görünür, çünkü okuma katalogdan yapılır.
- `place.published` olayının üreticisi admin yayın akışı (ADM); o gelene kadar geri gelme bildirimi üretilmez, görünüm yine düzelir.

**Öneri (GRP-08 ikinci parça):**

- Bildirim dilimi (NOT-01): `trip.place_unlisted` ile organizatöre "Tesis artık listelenmiyor; kararı yeniden açabilirsiniz", `trip.place_relisted` ile "Tesis yeniden yayında".
- Açık oylamadaki yayından kalkan tesis seçeneği için organizatöre "seçeneği kaldır" önerisi (seçenek kaldırma ucu yok; GRP-07 notu).

**Açık soru (GRP-08 ikinci parça):**

- **[HUKUK-UZMAN]** Kapalı bir gruba yayından kalkmış tesisin adını ve ilçesini göstermek "tanıtım" sayılır mı (PRD GRP-08 AC3)? Belgesi düşen konaklama tesisi için bu özetin de gizlenmesi gerekir mi?
- Organizatör bildirimi yalnız organizatöre mi, ortak organizatörlere de mi gitmeli?

**Uygulama notu (14.12.2026, GRP-09 birinci parça, AC1–AC6):** Kişi başı maliyetin güncel görünümü uygulandı: `getCostEstimate` (`GET /v1/trips/{tripId}/cost-estimate`), `putCostAllocation`, `createCostManualItem`, `updateCostManualItem`, `deleteCostManualItem`. Tutar her okumada hesaplanır; RSVP, kombinasyon ya da kalem değişince ayrı bir hesap işi yoktur (GRP-04 AC2). Kod: `apps/api/src/modules/trips/cost-estimate.ts` (hedef, kurallar, toplamlar), `cost-estimate.controller.ts`, `apps/api/src/modules/radar/cost-quotes.ts` (`RadarCostQuotes`: motorun `allocate`, `unitStayPrice`, `experiencePrice` ve açıklık kurallarıyla teklif). Veritabanı: migration `0025_cost_inputs.sql` (`trips.cost_manual_item`, `trips.cost_allocation`). Karar anı görüntüsü (`basis=decision`, AC7) ikinci parçada (aşağıdaki not). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de (grup planlama, masraf); yeni kıyas gerekmedi.

**Doğrulanmış (testle):**

- Hedef: karar varsa karardaki plan seçeneği; yoksa `?planOptionId=` ile seçilen açık plan seçeneği ve planlama tarihleri (öndeki tarih seçeneği ya da plan penceresi). Hedef yoksa yalnız manuel kalemler döner, uyarı `no_plan`; kilitli planda başka seçenek istemek 422 `#/query/planOptionId invariant`.
- N "Geliyorum" diyenlerdir; "Belki"ler varsa `withMaybe` N + belki ile yeniden hesaplanır (kombinasyon ve varsayılan aktivite katılımı dahil) (AC1).
- Kombinasyon motorun iki önerisidir: en ucuz ve en az ünite (AC2). Fiyatı gizli (100 günden eski) ünite toplamı bilinmeyen yapar; o zaman kişi başı alanlar null olur, 0 gösterilmez.
- Organizatör kombinasyonu elle seçer: üniteler tesisin açık ünitelerinden, adet stoktan, gece plan gecesinden çok olamaz; kapasite gelenlere yetmeli. Sonradan N artıp elle seçim yetmezse öneri kullanılır ve `manual_allocation_too_small` uyarısı döner; ayar silinmez. Elle seçim yalnız seçildiği plan seçeneğinde geçerlidir.
- Ortak pay = (konaklama + ortak manuel kalemler) / N. Evcil hayvan ücreti ve aktivite kişiye özeldir; `perPerson…` tüm bileşenlerin N'ye bölümüdür, `total` tüm bileşenlerin toplamıdır (AC3). Aktivite katılımcı sayısını organizatör girer, varsayılan N; 0 girilirse aktivite tutara girmez.
- Alt sınır aşağı, üst sınır yukarı yuvarlanır; tutarlar kuruş tam sayıdır (AC5). Sabit uyarı her yanıtta `notice` alanında (AC6).
- Manuel kalem yalnız organizatör ve ortak organizatörden; "tahmini" işaretlidir ve masraf defterine geçmez (AC4). Ekleme `Idempotency-Key` ister; düzenleme ve silme sürümlüdür (409 `version-conflict`). `per_participant` kalem kişi sayısı ister, `shared` kalem istemez. Silme yumuşaktır ve kesindir. Bir planda en çok 20 etkin kalem; eşzamanlı eklemede de sınır tutar (veritabanı tetikleyicisi).
- Üye, misafir ve plan dışı kişi yazamaz; plan dışı kişi okuyamaz (RLS ve rol kapısı).
- Testler: `apps/api/test/cost-estimate.int.test.ts`, `packages/db/test/migrations.int.test.ts` ("maliyet girdileri (GRP-09)" testi ve yetki envanteri).

**Varsayım (GRP-09 birinci parça):**

- 41'deki `cost_activity_participant` ve `cost_allocation_override` tabloları tek satırlık `trips.cost_allocation`'da birleşti; tek sürüm (`allocationVersion`) iki ayarı birlikte korur. Satır yoksa sürüm 1 sayılır, ilk yazma 2'dir.
- Karardan önce hedef istemcinin seçtiği seçenektir; sunucu öndeki seçeneği kendiliğinden seçmez.
- Evcil hayvan ücreti tesisin `pet_fee_basis` değerine göre hesaplanır (gece başı, konaklama başı ya da grup başı); hayvan sayısı gelenlerin bildirdiği toplamdır. Ücret kişiye özel olduğu için ortak paya girmez.
- Aktivite: aktivite tesisinde ilk deneyim varsayılan olarak bütün gelenlerle hesaplanır; diğer tesislerde yalnız organizatörün sayı girdiği deneyimler hesaba girer.
- `per_participant` kalemde kişi sayısı en çok 30 (spec sınırı; 41'de 50 yazıyordu).
- Konaklama türü tercihi (AC2'deki "kısıtlardaki türler") henüz kombinasyonu süzmüyor; seçilen planın tesisindeki bütün açık üniteler kullanılır.

**Öneri (GRP-09 birinci parça):**

- Koltuk özeti (GRP-05 notu) `Trip`'e sunucu alanı olarak ayrı bir küçük dilimde eklensin; bu dilimde yapılmadı. (15.12.2026'da eklendi: `Trip.seatSummary`.)
- İstemci kişiye özel kalemleri "ortak pay"ın altında ayrı satırda göstersin; `components[].kind` bunu ayırır.

**Açık soru (GRP-09 birinci parça):**

- **[HUKUK-UZMAN]** Tek bir "kişi başı toplam" göstermek fiyat bilgisi verme ya da paket tur fiyatı ilanı sayılır mı? Rezervasyon tesiste yapılır ve tutar tahminidir (J-28, İL-04, risk HUK-05). Gerekirse `perPerson…` ve `total` istemcide gizlenir; bileşen dökümü kalır.
- Konaklama türü tercihi kombinasyonu süzmeli mi (AC2)? Süzerse hangi kaynak geçerli: planın ünite tipleri mi, üyelerin kısıtları mı?
- "Belki" senaryosunda kişiye özel kalemler de N + belki ile mi bölünmeli? Şimdilik `withMaybe` tüm bileşenleri böler.

**Uygulama notu (14.12.2026, GRP-09 ikinci parça, AC7):** Karar anı görüntüsü uygulandı. `lockDecision` kararı ve plan satırını yazdıktan sonra aynı işlemde güncel görünümü hesaplar ve `trips.cost_estimate`'e bir kez yazar (`TripCostEstimates.snapshot`). `getCostEstimate?basis=decision` bu satırı döner. Güncel görünüm karar varken `differsFromDecision` alanını taşır (spec'e eklendi). Kod: `apps/api/src/modules/trips/cost-estimate.ts` (`snapshot`, `snapshotView`, `outcome`), `decisions.ts` (kilit). Veritabanı: migration `0026_cost_estimate.sql`.

**Doğrulanmış (testle):**

- Görüntü kilitteki güncel görünümün aynısıdır (hesap zamanı dışında): gelen ve Belki sayısı, kombinasyon ve öneriler, manuel kalemlerin kopyası, aktivite katılımı, bileşenler, uyarılar, tutarlar.
- Sonra RSVP, manuel kalem ya da kombinasyon değişse de görüntü değişmez; güncel görünümde `differsFromDecision: true` olur. Fark yoksa `false`, karar yoksa `null`.
- Karar yokken ve karar yeniden açılınca `basis=decision` 409 `invalid-state`. Eski görüntü saklanır; yeni kilit yeni görüntü yazar (karar başına tek).
- Veritabanı: görüntü yalnız yeniden açılmamış karara yazılır; güncellenemez (tetikleyici) ve api silemez; yazma yalnız organizatörlerden; plan dışı kişi okuyamaz; tutar aralıkları ve Belki senaryosu kısıtla korunur.
- Testler: `apps/api/test/cost-estimate.int.test.ts` (dördüncü test), `decisions.int.test.ts` (kilit görüntüyle), `packages/db/test/migrations.int.test.ts` ("karar anı maliyeti (GRP-09 AC7)" ve yetki envanteri).

**Varsayım (GRP-09 ikinci parça):**

- Fark karşılaştırması kullanıcının gördüğü sonuca bakar: gelen ve Belki sayısı, kip, ünite kombinasyonu ve tutarları, ortak ve kişi başı aralık, toplam, Belki senaryosu. Bileşen etiketi ya da fiyat gözleminin tarihi tek başına fark sayılmaz.
- Kilit anında fiyatı gizli olan konaklamada görüntünün tutarları null kalır; sonradan fiyat girilse de görüntü güncellenmez.
- Görüntü kararın kartından ayrıdır: kart oylama anındaki kişi başı tahmini taşır, görüntü kilitteki ayrıntılı hesabı.

**Öneri (GRP-09 ikinci parça):**

- İstemci `differsFromDecision: true` iken "Karar anında" ve "Şu an" sütunlarını yan yana göstersin; fark eden satırı vurgulasın.
- Bildirim dilimi (NOT-01) farkın büyüklüğüne göre organizatöre "Kişi başı maliyet değişti" iletisi düşünebilir; eşik açık soru.

**Açık soru (GRP-09 ikinci parça):**

- Karar geçmişinde (eski kararlar) görüntü de gösterilsin mi? Şimdilik yalnız güncel kararın görüntüsü okunur.
- Fiyat gözlemi kilitten sonra güncellenirse (ör. tesis zam yaptı) üyelere ayrıca haber verilmeli mi?

**Uygulama notu (14.12.2026, GRP-10, AC1–AC3):** Ortak program uygulandı: `listItineraryItems`, `createItineraryItem` (tek öğe ya da `importFromDecision: true`), `updateItineraryItem`, `deleteItineraryItem`. Kod: `apps/api/src/modules/trips/itinerary.ts`, `itinerary.controller.ts`; zaman çizelgesinin saklanması `apps/api/src/modules/radar/poll-cards.ts` (`timelineOf`, `planPlace`) ve `trip-source.ts`. Veritabanı: migration `0027_itinerary.sql`. Spec'e `ItineraryItem.source` (`manual`, `decision_import`) eklendi; istemci aktarılan öğeyi "Plandan aktarıldı" diye gösterir. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de (ortak program, Wanderlog benzeri); yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01 ve AZ-04 (rol kapısı, nesne koşulu, başka planın öğesi 404, satır politikası), BUS-02 (sürüm, 409 ve güncel öğe), INP-01 (kapalı şema, NFC, tek satır başlık, gerçek takvim günü), WEB-01 (not düz metin), RES-01 (100 öğe, eşzamanlıda da).

**Doğrulanmış (testle):**

- Misafir dahil her üye öğe ekler ve düzenler; plana üye olmayan 404, kimliksiz 401. Başlık kırpılır, notun satır sonu `\n` olur. Sıra: gün, saatsiz öğe günün başında, saat.
- Doğrulama: gerçek olmayan gün, boş ya da çok satırlı başlık, 500'ü aşan not, yayında olmayan tesis, tesisle uyumsuz ya da bulunmayan deneyim, plan üyesi olmayan sorumlu 422. Karar kilitliyken gün karar tarihleri dışında olamaz (ekleme ve düzenleme).
- Eski sürümle düzenleme ve silme 409 `version-conflict`, `current` güncel öğe. Üye başkasının öğesini silemez (403); kendi öğesini siler. Organizatör herkesinkini siler. Silinen öğe 404 ve listede yok.
- Karardan aktarım: karar yokken 409 `invalid-state`. Radar planından açılan planda zaman çizelgesi seçenekle saklanır; arama silindikten sonra da aktarım çalışır. Varış ilk güne, dönüş son güne, diğerleri gün farkıyla yerleşir; öğeler `decision_import`, sorumlu boş. Aynı anahtar aynı yanıtı döner; ikinci aktarım 409 (bir öğe silinse de). Tesisten eklenen seçenekte "Varış: <tesis>" ve "Dönüş".
- Sınır: 100 etkin öğe; 101. öğe 409 `resource-limit-reached` (`limit=itinerary_items`); silinen sayılmaz.
- Veritabanı: kısıtlar (başlık, not, saat, kaynak ve karar, sorumlu aynı plandan, karar aynı plandan, zaman çizelgesi biçimi); satır politikası (başkası adına ekleme yok, üye başkasının öğesini silemez, plan dışı kişi görmez); sürüm birer, kimlik değişmez, silme kesin ve sunucu saatinde; eşzamanlı eklemede 100 sınırı.
- Testler: `apps/api/test/itinerary.int.test.ts`, `packages/db/test/migrations.int.test.ts` ("ortak program (GRP-10)" ve yetki envanteri).

**Varsayım (GRP-10):**

- Karar yokken gün için yalnız biçim denetlenir: tarihler oylamayla değişebilir. Karar yeniden açılıp başka tarihlerle kilitlenirse eski öğeler yerinde kalır; otomatik kaydırılmaz.
- Aktarım taslaktır: öğeler sıradan öğe gibi düzenlenir ve silinir; kaynak etiketi kalır. Yayından kalkan tesis ya da deneyimin bağlantısı aktarımda düşer, başlık kalır.
- Karar yeniden açılıp yeni karar kilitlenirse yeni karar için aktarım yeniden yapılabilir (önceki aktarımın öğeleri ayrı kalır).
- Düzenlemede yalnız değişen referanslar yeniden denetlenir: sonradan yayından kalkan tesis ya da plandan çıkan sorumlu, başka alan düzenlenirken engel olmaz.
- Silme kuralı oluşturan üyeliğe bağlıdır; aktarımı yapan organizatörün öğelerini üye silemez, düzenleyebilir.

**Öneri (GRP-10):**

- İstemci aktarımdan sonra "Bu bir taslaktır; saatleri grupla birlikte düzenleyin" uyarısı göstersin.
- Karar yeniden açılınca organizatöre "Program eski tarihlerde kaldı" uyarısı gösterilsin; gerekirse toplu kaydırma ayrı dilim olabilir.
- Program değişiklikleri bildirim dilimine (NOT-01) olay olarak verilebilir.

**Açık soru (GRP-10):**

- Karar yeniden açılınca aktarılmış taslak öğeler silinsin mi, kaydırılsın mı, yerinde mi kalsın? Şimdilik yerinde kalıyor.
- Program takvim dışa aktarımına (`getTripCalendar`) ne zaman bağlanacak? GRP-13 yalnız kararı aktarır; program öğeleri ayrı dilimde.

**Uygulama notu (14.12.2026, GRP-11, AC1):** "Kim ne getiriyor" listesi uygulandı: `listChecklistItems`, `createChecklistItem` (tek öğe ya da `template: camping`), `updateChecklistItem`, `deleteChecklistItem`. Kod: `apps/api/src/modules/trips/checklist.ts`, `checklist.controller.ts`. Veritabanı: migration `0030_checklist.sql`. Spec'e `ChecklistItem.createdByMemberId` eklendi (istemci silme düğmesini buna göre gösterir); limit listesine `checklist_items` eklendi; şablon öğeleri `ChecklistTemplateInput` açıklamasında. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01 ve AZ-04 (rol kapısı, nesne koşulu, başka planın öğesi 404, satır politikası), BUS-02 (sürüm, 409 ve güncel öğe), INP-01 (kapalı şema, NFC, tek satır ad, yön karakteri yok), WEB-01 (ad düz metin), WEB-03 (CSRF), RES-01 (100 öğe, eşzamanlıda da).

**Doğrulanmış (testle):**

- Misafir dahil her üye öğe ekler, üstlenir, işaretler ve düzenler; plana üye olmayan 404, kimliksiz 401. Ad kırpılır; adet verilmezse 1. Sıra ekleme sırasıdır.
- Doğrulama: boş, çok satırlı, yön karakterli ya da 80 karakteri aşan ad, 1–99 dışında adet, plan üyesi olmayan üstlenen ve fazladan alan 422.
- Aynı öğeyi iki kişi aynı sürümle üstlenirse ikincisi 409 `version-conflict` alır; `current` ilk üstleneni gösterir. Üstlenen kaldırılabilir (`null`).
- Plandan ayrılan üyenin üstlendiği öğe başka alan düzenlenirken engel olmaz; ayrılan üyeye yeniden atama 422.
- Silme: üye başkasının öğesini silemez (403); kendi öğesini siler; eski sürüm 409; organizatör herkesinkini siler; silinen öğe 404 ve listede yok.
- Kamp şablonu: 12 öğe sabit sırayla, adet 1, üstlenensiz. Listede aynı adla etkin öğe varsa o öğe atlanır; karşılaştırma Türkçe büyük-küçük harfle ("KAFA LAMBASI" = "Kafa lambası"). Aynı anahtar aynı yanıtı döner; ikinci şablon 409 `invalid-state` (bir öğesi silinse de); bütün adlar listedeyse 409. Bilinmeyen şablon ve karışık gövde 422.
- Plan iptal edilince liste okunur; ekleme, düzenleme ve silme 409 `invalid-state`.
- Sınır: 100 etkin öğe; 101. öğe ve sığmayan şablon 409 `resource-limit-reached` (`limit=checklist_items`); silinen öğe sayılmaz.
- Veritabanı: kısıtlar (ad, adet, şablon kodu, üstlenen aynı plandan); satır politikası (başkası adına ekleme yok, üye başkasının öğesini silemez, plan dışı kişi görmez); sürüm birer artar, kimlik ve şablon değişmez, silme kesin ve sunucu saatinde; eşzamanlı eklemede de 100 sınırı.
- Testler: `apps/api/test/checklist.int.test.ts` (3), `apps/api/test/unit/checklist.unit.test.ts` (2), `packages/db/test/migrations.int.test.ts` ("kim ne getiriyor" listesi (GRP-11) ve yetki envanteri).

**Varsayım (GRP-11):**

- Kural ortak programla aynıdır (PRD §6.2): her üye ekler ve düzenler, başkasının öğesini yalnız organizatörler siler. Başkası adına üstlenmek de serbesttir; iki kişinin aynı anda üstlenmesini sürüm çakışması yakalar.
- Şablon öğeleri adet 1 ve üstlenensiz eklenir. Kişi başı öğelerde (uyku tulumu, mat) adet üye sayısından türetilmez; grup düzenler.
- Şablon listesi sabittir ve Türkçedir; sezona, bölgeye ya da evcil hayvana göre değişmez (ör. "köpek maması" eklenmez).
- Şablon bir kez eklenir: şablondan etkin öğe kaldıkça ikinci ekleme reddedilir. Hepsi silinirse yeniden eklenebilir.
- Plandan ayrılan üyenin üstlendiği öğe kendiliğinden boşaltılmaz; istemci üye listesindeki "Ayrılan üye" adını gösterir.

**Öneri (GRP-11):**

- İstemci üstlenilmemiş öğeleri ayrı grupta göstersin; "Ben getiririm" tek dokunuşla `assigneeMemberId` olarak kendi üye kimliğini yazsın.
- Gelmeyeceğini bildiren ya da plandan ayrılan üyenin üstlendiği öğeler için organizatöre uyarı (31 §Açık soru, J-21) bildirim dilimine (NOT-01) bağlanabilir.
- Başka şablonlar (bungalov, plaj, kış) talep görülürse eklenir; kod `checklist_item_template_ck` kısıtına ve spec enum'una birlikte eklenir.

**Açık soru (GRP-11):**

- Kişi başı şablon öğelerinde adet üye sayısından mı gelsin? Şimdilik 1.
- Liste değişiklikleri için analitik olayı olacak mı (`checklist_item_claimed`, 31 §Analitik)? Olay sözlüğünde yok; ayrı dilimde.

**Uygulama notu (17.12.2026, ACC-02, AC1; web):** Apple ve Google ile giriş uygulandı: `startOidc` (`POST /v1/auth/oidc/{provider}/start`), `completeOidc` (`POST /v1/auth/oidc/{provider}/callback`) ve `requestOtp` / `verifyOtp` için `link_identity` amacı. İki uç bekleyenler listesinden çıktı; açıklamaları uygulanan davranışa göre yazıldı; problem kataloğuna `oidc-failed` eklendi. Kod: `apps/api/src/modules/identity/oidc.ts` (girişim, karar, bağlama), `oidc-protocol.ts` (yetkilendirme adresi, PKCE, Apple istemci sırrı, kod değişimi, JWKS önbelleği, ID token doğrulaması), `otp.ts` (`link_identity`), `users.ts` (`authMethods`), `platform/config.ts` (`OIDC_GOOGLE_CLIENT_ID`, `OIDC_GOOGLE_CLIENT_SECRET`, `OIDC_APPLE_CLIENT_ID`, `OIDC_APPLE_TEAM_ID`, `OIDC_APPLE_KEY_ID`, `OIDC_APPLE_PRIVATE_KEY`; sağlayıcı yalnız istemci kimliği verilince açılır, yoksa uçlar 404; `OIDC_STUB_BASE_URL` yalnız local/ci ve yalnız yerel adres), `platform/rate-limit.ts` (`auth-oidc`). Veritabanı: migration `0043_oidc_login.sql` (`identity.auth_identity`, `identity.oidc_attempt`, `otp_challenge.oidc_attempt_id`, dökümde `authIdentities`). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Mobil yol (yerel SDK ID token'ı) mobil oturumla (SES-M) gelecek; şimdilik 422. Güvenlik kontrolleri: TOK-03 (code + PKCE S256; `state`, `nonce` ve `__Host-oidc` çerezi girişime bağlı; girişim ve kod tek kullanımlık; yönlendirme adresi sabit origin'den ve tam eşleşir), TOK-01 (yalnız RS256; `kid` yalnız yapılandırılmış anahtar kümesinden; `iss`, `aud`/`azp`, `exp`, `iat` 60 sn kayma, `nonce`, `sub` sunucuda), TOK-02 (uç adresleri üretimde kodda sabit; JWKS önbelleği 1 saat, bilinmeyen `kid` için en çok dakikada bir yenileme, kaynak yoksa fail-closed), AUT-03 (`link_identity` kodu girişime bağlı, yalnız aynı tarayıcıda doğrulanır), SES-02 (her girişte oturum kimliği yenilenir), EXT-01 (dış istekte yönlendirme izlenmez, 5 sn, 64 KB, JSON zorunlu), KEY-01 (Apple istemci sırrı her istekte 5 dakikalık ES256 JWT; uzun ömürlü sır saklanmaz), LOG-01 (`auth.oidc.failed` nedeniyle, `auth.oidc.link_required`, `auth.oidc.linked`, `auth.login.succeeded`), LOG-02 (token, kod ve `state` loglanmaz; girişimde yalnız SHA-256 özetleri).

**Uygulama notu (17.12.2026, SES-M; mobil oturum):** Mobil giriş, Bearer kimliği ve dönen refresh ailesi uygulandı. `refreshSession` (`POST /v1/auth/refresh`) bekleyenler listesinden çıktı; `verifyOtp`, `startOidc`, `completeOidc` ve `logout` mobil yolu açıklamalarına yazıldı; dökümde `mobileSessions` eklendi. Kod: `apps/api/src/modules/identity/mobile-tokens.ts` (erişim JWT'si imza ve doğrulama, refresh token biçimi, ardıl türetme), `mobile-sessions.ts` (aile verme, yenileme, iptal, Bearer çözümü), `login-channel.ts` (web çerezi ile mobil token çifti arasında tek giriş yolu), `oidc.ts` (mobil başlatma ve yerel SDK ID token'ı), `platform/access.ts` (Bearer çözümü; Bearer isteğinde CSRF token'ı yok, `Origin` ve Fetch Metadata kuralı sürer), `platform/config.ts` (`MOBILE_JWT_PRIVATE_KEY`, `MOBILE_JWT_KEY_ID`, isteğe bağlı `MOBILE_JWT_PREVIOUS_PUBLIC_KEY` + `MOBILE_JWT_PREVIOUS_KEY_ID`, `OIDC_APPLE_BUNDLE_ID`; anahtar yoksa mobil kapalı: `client=mobile` 422, Bearer 401), `platform/rate-limit.ts` (`auth-refresh` IP 60/dk, `auth-refresh-family` aile 10/dk). Veritabanı: migration `0044_mobile_sessions.sql` ([41-data-model.md](41-data-model.md) `refresh_token_family`, `refresh_token`; `oidc_attempt.client = mobile`). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi.

- **Doğrulanmış (testle, yerel):** `apps/api/test/mobile-sessions.int.test.ts` ve `oidc.int.test.ts` son testi; `test/unit/mobile-tokens.unit.test.ts` (TOK-01 negatif matrisi: `alg` `none`/HS256/ES384, `typ`, bilinmeyen `kid`, `jku`/`jwk`/`x5u`/`x5c`/`crit`, başka anahtar, DER imza, değiştirilmiş gövde, `iss`, `aud`, 15 dakikadan uzun ömür, `auth_time`, biçim); `packages/db/test/migrations.int.test.ts` ("mobil oturum (SES-M)").
- **Kararlar:**
  - Erişim token'ı: ES256, `typ = at+jwt`, `aud = travel-api`, `iss = APP_PUBLIC_ORIGIN`, 15 dakika, 60 sn kayma; `sub` hesap, `sid` aile, `auth_time` girişin zamanı (yeniden doğrulama penceresi, AUT-05). Başlıkta yalnız `alg`, `typ`, `kid`. Anahtar Apple istemci sırrı anahtarıyla aynı olamaz (TOK-02 amaç ayrımı); önceki açık anahtar döndürme örtüşmesi içindir (KEY-03).
  - Her Bearer isteğinde aile açık mı, süresi geçmiş mi, hesap askıda mı veritabanında denetlenir. Çıkış, hesap silme, askıya alma ve tekrar kullanım tespiti erişimi hemen keser (SES-04). [40-architecture.md](40-architecture.md) ADR-005'teki "çevrimdışı doğrulama" bu yüzden yalnız imza için geçerli; sapma orada not edildi.
  - Refresh token opak 256 bit (`rt1.`), yalnız SHA-256'sı saklanır. Ardıl, önceki token'dan pepper'lı HMAC ile türetilir (`refresh-next:v1`). Kullanılmış token 10 sn içinde ve ardılı kullanılmamışken gelirse aynı ardıl verilir (eşzamanlı ya da yanıtı kaybolan yenileme; `auth.refresh.replayed`, düşük); diğer her tekrar aileyi `reuse_detected` ile kapatır, `auth.refresh.reuse_detected` (yüksek) yazar ve 401 döner (SES-05). Başarısızlıklar aynı 401'dir; neden yalnız `auth.refresh.failed` olayında.
  - Mobil platform `X-Client-Version` başlığından (`ios/…`, `android/…`). Bearer ile yeniden giriş önceki aileyi `rotated` ile kapatır (SES-02). `scope=all` çıkış web oturumlarını ve bütün aileleri kapatır; web'den `all` de aileleri kapatır.
  - Mobilde yalnız `login` amaçlı e-posta kodu; misafir akışı web'de (NFR-13). Mobil OIDC'de e-postası mevcut hesaba ait yeni kimlik 409 `account-link-required` alır ve girişim biter (bağlama kodu tarayıcıya bağlı). Yeni hesabın aydınlatma kaydı ve Bearer ile rıza değişikliği `channel = mobile` yazılır (İYS).
- **Varsayım:**
  - Yerel SDK'da ID token'ın `aud` değeri: Google'da sunucu (web) istemci kimliği, Apple'da uygulama paket kimliği; uygulamanın SDK'ya verdiği `nonce` token'a olduğu gibi yazılır. Resmî sayfalarda (erişim: 17.12.2026: https://developer.android.com/identity/sign-in/credential-manager-siwg , https://developers.google.com/identity/sign-in/ios/backend-auth , https://developer.apple.com/documentation/authenticationservices/asauthorizationopenidrequest/nonce) bu ayrıntı **doğrulanamadı**; Google sayfası yalnız `aud` değerinin uygulamanın istemci kimliklerinden biri olması gerektiğini söylüyor. Bu yüzden Google mobil kimliği şimdilik web istemci kimliği, Apple'ınki `OIDC_APPLE_BUNDLE_ID`; ilk cihaz testinde doğrulanmalı.
  - 10 sn tolerans ve aile başına dakikada 10 yenileme (43-api §7) yeterli.
- **Öneri:**
  - Bearer denetimi için Valkey önbelleği: PERF (17.12.2026) ölçümüne göre eklenmedi; kimlikli okumalar 40 sayfa/sn'de p95 73 ms ([40-architecture.md](40-architecture.md) §13.5). Staging'de yeniden ölçülecek.
  - Mobilde hesap bağlama: `link_identity` kodunu ID token sahipliğine bağlayan bir yol (şimdilik web'den bağlanır).
  - Saklama işi: süresi dolan ve iptal edilen aileler (41 §16: + 30 gün) ile bitmiş OIDC girişimleri; ayrı dilim.
- **Açık soru:**
  - Hesap silmede Apple token iptali (App Store kuralı) için `authorizationCode` saklanmalı mı? Bu dilimde kullanılmıyor **[HUKUK-UZMAN]** (mağaza kuralı ve KVKK birlikte).
  - Mobil ailenin mutlak ömrü (`absolute_expires_at`) olacak mı? Şimdilik yok; refresh 30 günde biter, her yenileme süreyi uzatır.
  - App Attest / Play Integrity (`X-Client-Integrity`) bu dilimde uygulanmadı.

**Doğrulanmış (belge, erişim 17.12.2026):**

- Google keşif belgesi (https://accounts.google.com/.well-known/openid-configuration): `issuer` `https://accounts.google.com`; yetkilendirme `https://accounts.google.com/o/oauth2/v2/auth`, token `https://oauth2.googleapis.com/token`, anahtarlar `https://www.googleapis.com/oauth2/v3/certs`; imza yalnız RS256; PKCE `plain` ve `S256`.
- Google OpenID Connect belgesi (https://developers.google.com/identity/openid-connect/openid-connect): `iss` `https://accounts.google.com` ya da `accounts.google.com` olabilir; örnekte `email_verified` metin olarak (`"true"`) geçiyor; `nonce` tekrar saldırısına karşı kullanılır.
- Apple keşif belgesi (https://appleid.apple.com/.well-known/openid-configuration): `issuer` `https://appleid.apple.com`; yetkilendirme `https://appleid.apple.com/auth/authorize`, token `https://appleid.apple.com/auth/token`, anahtarlar `https://appleid.apple.com/auth/keys`; RS256; `response_mode` `query`, `fragment`, `form_post`; kapsamlar `openid`, `email`, `name`; iddialar arasında `email`, `email_verified`, `is_private_email`, `nonce`. Belgede `code_challenge_methods_supported` yok.
- Apple "Incorporating Sign in with Apple into other platforms" (https://developer.apple.com/documentation/signinwithapple/incorporating-sign-in-with-apple-into-other-platforms) ve geliştirici forumu (https://developer.apple.com/forums/thread/121760): kapsam istenince `response_mode` `form_post` olmalı.

**Doğrulanmış (testle):**

- Başlatma 201 `private, no-store`; yetkilendirme adresi taklit sağlayıcıya gider, `redirect_uri` `{APP_PUBLIC_ORIGIN}/giris/oidc/{provider}`, `code_challenge_method=S256`, `nonce` yanıttakiyle aynı; Apple'da `response_mode=form_post`. Taklit sağlayıcı token ucunda `redirect_uri`, `client_id`, istemci doğrulamasını (Google sırrı, Apple ES256 JWT) ve PKCE'yi denetler.
- Yeni hesap: davet kodu yoksa 403 `beta-invite-required` ve girişim `signup_pending` olur; aynı girişim davet koduyla tamamlanır, sağlayıcıya ikinci istek gitmez. Hesap `beta_invite` ile açılır, aydınlatma kaydı yazılır, `authMethods` `email_otp` + sağlayıcı. Misafir tarayıcıda (başlatırken aynı misafir) davet kodu gerekmez, hesap `guest_upgrade`, yanıt `claimableGuestMembership` döner.
- Sonraki giriş `iss + sub` ile; sağlayıcı e-postayı göndermese de aynı hesap.
- TOK-03: yanlış `state` sağlayıcıya gitmeden 400; başka tarayıcı (çerez yok ya da başka girişimin çerezi) 400; yanlış sağlayıcı ucu 400; tamamlanan girişimin tekrarı 400; aynı anda iki callback'ten yalnız biri kodu değiş tokuş eder.
- TOK-01: `nonce`, `aud`, `iss`, `alg`, bilinmeyen `kid` ve imza hatasında girişim `failed` olur ve tekrar denenemez; token ucu 500 ya da JSON dışı yanıt 400. Birim testinde ayrıca süre, `iat`, `sub`, dizi `aud`/`azp`, biçim bozukluğu, JWKS önbelleği ve kaynak yokken fail-closed.
- Doğrulanmamış e-posta (`false` ya da `"false"`) hesap açmaz: 400 `oidc-failed`.
- ACC-02 AC1: e-postası mevcut hesapla eşleşen yeni kimlik 409 `account-link-required`, oturum açılmaz, kimlik bağlanmaz. Bağlama kodu yalnız aynı tarayıcıdan ve girişimdeki adres için üretilir (başka tarayıcı ve başka adres 202 ama kod yok). Kod başka tarayıcıda doğrulanırsa 400 `otp-invalid` ve kod yanar. Aynı tarayıcıda doğrulanınca kimlik hesaba eklenir, oturum açılır, girişim çerezi silinir; denetim `identity.auth_identity.link`, güvenlik olayı `auth.oidc.linked`. Süresi geçmiş bekleyen girişim kod almaz.
- Askıdaki hesabın bağlı kimliği giriş yapamaz. Mobil istemci, `idToken` gövdesi ve `tripInviteToken` 422.
- Testler: `apps/api/test/oidc.int.test.ts` (6), `apps/api/test/unit/oidc.unit.test.ts` (5), `packages/db/test/migrations.int.test.ts` ("Apple/Google ile giriş (ACC-02)", yetki envanteri).

**Varsayım (ACC-02):**

- Apple token ucunda PKCE'yi belgede bulamadık (doğrulanamadı). Parametreler yine gönderilir; RFC 6749 §3.1'e göre sunucu tanımadığı parametreyi yok sayar. Apple'da bağlama `state`, `nonce`, girişim çerezi ve istemci sırrıyla sağlanır.
- Apple istemci sırrının üst ömrü SIWA belgesinde doğrulanamadı (dolaylı kaynakta 180 gün). Her token isteğinde 5 dakikalık sır üretilir.
- Hesapta sağlayıcı başına bir kimlik. İkinci Google hesabı aynı hesaba bağlanamaz.
- Yeni hesap yalnız sağlayıcının doğruladığı e-postayla açılır. Apple'ın gizli aktarma adresi (`is_private_email`) doğrulanmış sayılır ve hesap adresi olur.
- Girişim çerezi `SameSite=Lax`: Apple'ın `form_post`'u çapraz siteden gelir; çerezi taşımaz. Web sayfası POST'u alır, kodu aynı-site isteğiyle API'ye iletir.
- Yanlış `state` girişimi yakmaz (256 bit; tahmin edilemez, başka tarayıcı girişimi bozamaz). Kod değişimi başladıktan sonraki her hata girişimi yakar.

**Öneri (ACC-02):**

- Web istemcisi `/giris/oidc/{provider}` sayfasını yazarken Apple POST'unu sunucu tarafında karşılasın, `code` ve `state` değerini adres çubuğuna ve geçmişe yazmasın.
- Tamamlanan, başarısız ve süresi geçen girişimler ile kullanılmış kodlar saklama işiyle silinir: süresinden 24 saat sonra (`data-retention`, migration 0057; giriş kodu, OIDC girişimi, cihaz bağlama kodu).
- Mobilde yerel SDK yolu SES-M ile: `nonce` başlatmada üretiliyor; ID token aynı doğrulamadan geçecek.

**Açık soru (ACC-02):**

- Apple ve Google istemci kimlikleri, Apple takım ve anahtar kimliği sahibin geliştirici hesaplarında oluşturulmalı. Yönlendirme adresleri marka alan adı seçilince kaydedilecek.
- Apple'ın gizli aktarma adresiyle açılan hesaplara giden işlem e-postaları için Apple'ın e-posta aktarma kaydı (gönderen alan adı) gerekiyor mu? Belgede bakılmadı (doğrulanamadı).
- Kimlik bağlama ve "Apple/Google ile giriş" bilgisinin aydınlatma metnine eklenmesi, sağlayıcıdan alınan e-postanın işlenme dayanağı **[HUKUK-UZMAN]**.

**Uygulama notu (16.12.2026, ACC-07, AC1):** Veri dışa aktarma uygulandı: `requestDataExport` (`POST /v1/me/export`), `getDataExport` (`GET /v1/me/exports/{exportId}`) ve `downloadDataExport` (`GET /v1/data-exports/{exportToken}`). Spec'e indirme ucu ve `DataExportDocument` şeması eklendi; iki ucun açıklaması uygulanan davranışa göre yazıldı; uçlar bekleyenler listesinden çıktı. Kod: `apps/api/src/modules/identity/data-export.ts`, `data-export.controller.ts`, `me.controller.ts`. Veritabanı: migration `0042_data_export.sql` (`identity.data_export_request`, beş SECURITY DEFINER fonksiyon). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AUT-05 (son 10 dakikada kodla giriş), AZ-01 (kayıt yalnız sahibine; başkasının kaydı 404), AZ-03 (tek kullanımlık, süreli bağlantı; her ret aynı 404), DAT-02 ve FIL-04 (üretme ile indirme ayrı yetki; `attachment`, `no-store`, `no-referrer`), SES-04 (bağlantı onu alan oturuma bağlı; çıkış ve hesap silme talebi bağlantıyı geçersiz kılar), RES-01 (günde 2 talep, `export` sınıfı), LOG-01 (talep, bağlantı ve indirme güvenlik olayı), LOG-02 (token yalnız SHA-256 özetiyle saklanır, olayda yok).

**Doğrulanmış (belge):**

- KVKK md. 11: ilgili kişi, veri sorumlusuna başvurarak kişisel verisinin işlenip işlenmediğini öğrenebilir ve işlenmişse bilgi isteyebilir. md. 13: başvuru en geç otuz gün içinde, kural olarak ücretsiz sonuçlandırılır. Kaynak: KVKK Kurumu sayfaları, https://www.kvkk.gov.tr/Icerik/4192/Kanun-Kapsamindaki-Hak-ve-Yukumlulukler ve https://www.kvkk.gov.tr/Icerik/4239/100-Soruda-Kisisel-Verilerin-Korunmasi-Kanunu, erişim 16.12.2026 (arama sonucu özeti; sayfa metni ve Resmî Gazete metni açılmadı).
- Bu kaynaklarda GDPR md. 20'deki gibi açık bir "veri taşınabilirliği" hakkı geçmiyor. JSON dökümü, md. 11 bilgi talebine kullanıcının kendi başına alabileceği bir yanıt olarak tasarlandı (Varsayım, aşağıda).

**Doğrulanmış (testle):**

- Kimliksiz 401; son 10 dakikada giriş yoksa 401 `reauth-required`. Talep 202 döner: kayıt hemen `ready`, 24 saat geçerli, `downloadUrl` null, `private, no-store`. Geçerli kayıt varken yeni talep aynı kaydı döner; indirilen ya da süresi geçen kayıttan sonra yeni kayıt açılır.
- Kayıt yalnız sahibine: başkasının ve bilinmeyen kaydı 404. Hazır kayıtta her okuma yeni, 15 dakikalık bağlantı üretir; önceki bağlantı 404 olur.
- İndirme kimliksizdir: `application/json; charset=utf-8`, `attachment; filename="verilerim-YYYY-AA-GG.json"`, `no-store`, `no-referrer`; belge `DataExportDocument` şemasına uyar. İkinci indirme, bilinmeyen ve biçimsiz bağlantı aynı 404; kayıt `downloaded` olur.
- Bağlantıyı alan oturum kapanınca (çıkış) indirme 404. Hesap bekleyen silmedeyken belge verilmez ve talep açılmaz.
- Belge: hesap, çıkış noktaları, rıza geçmişi, oturumlar, cihazlar (token yok), IBAN'ın son dört hanesi, planlar ve plandaki kendi kayıtları (üyelik, kısıtlar, oylar, ödediği harcamalar, payları, gönderdiği ve aldığı transferler, listeler, program), bildirimler, aramalar, affiliate tıklamaları. Başka üyenin adı, notu ve hesap kimliği belgede yok; karşı tarafın transfer notu yok.
- Günde en çok 2 talep (testte yerel sınır 4; beşinci 429). Talep, bağlantı, indirme ve geçersiz bağlantı güvenlik olayı olarak yazılır; olayda token yok.
- Veritabanı: api tabloyu okuyamaz ve belgeyi doğrudan üretemez; aktörsüz talep yok; bağlantı başkasının oturumuyla alınamaz; bağlantı kaydın süresini aşamaz; hesap başına tek geçerli kayıt.
- Testler: `apps/api/test/data-export.int.test.ts` (2), `packages/db/test/migrations.int.test.ts` ("veri dışa aktarma (ACC-07)", yetki envanteri).

**Varsayım (ACC-07):**

- Dosya kuyrukta üretilip saklanmaz (40 §12.2 `data-export` planından sapma): nesne deposu yok ve bir kullanıcının verisi küçüktür. Belge indirme anında üretilir; kayıt "24 saat içinde bir kez indirme hakkı"dır. Bu yüzden `queued` ve `building` durumları kullanılmıyor (şemada duruyor).
- Talep yanıtında bağlantı yok: yanıt idempotency deposunda saklanabilir, token orada durmamalı. İstemci bağlantıyı `getDataExport` ile alır.
- Belgeye başka üyelerin adları girmez (veri en aza indirme): transferde yalnız yön ve tutar, payda yalnız kendi payı.
- Tam IBAN belgeye girmez: uygulama düzeyinde şifreli ve veritabanı fonksiyonu çözemez; son dört hane ve tarihler girer. Kullanıcı IBAN'ını uygulamada görür (LED-04).
- Bekleyen silmedeki hesap dışa aktaramaz (ACC-05 kararıyla aynı): silmeyi geri alıp dışa aktarabilir.

**Öneri (ACC-07):**

- Dosya deposu geldi (ADM-03, 24.12.2026); büyük hesaplar için kuyrukta üretim düşünülebilir; şimdiki boyutta gerekmiyor.
- Belgeye AI asistan konuşmaları AI diliminde eklensin (`assistant` verisi henüz yok).
- `downloaded` ve `expired` kayıtlar saklama işiyle (`retention-purge`) bir süre sonra silinsin; kayıt kişisel veri taşımaz (yalnız hesap kimliği ve zamanlar).

**Açık soru (ACC-07):**

- Uygulama içi JSON dökümü md. 11 bilgi talebine ve md. 13 yanıt usulüne yeterli mi; e-postayla gelen başvurular nasıl karşılanacak? Kurum'un 2026'da başvurulara verilecek cevabın bildirim usulü hakkında bir duyurusu olduğu arama sonucunda görüldü; metni okunmadı (doğrulanamadı). **[HUKUK-UZMAN]**
- Belgede başka üyelerin adlarının olmaması yeterli mi, yoksa ilgili kişi kendi harcamalarının karşı taraflarını da görmeli mi? **[HUKUK-UZMAN]**

**Uygulama notu (16.12.2026, ACC-06, AC1–AC3 sunucu tarafı):** Rıza tercihleri ve İYS aktarımı uygulandı: `putConsents` (`PUT /v1/me/consents`), pazarlama iletisinde gönderim anı rıza kontrolü ve `iys-sync` işi. Kod: `apps/api/src/modules/identity/consents.ts` (tercih kaydı ve `Consents` görünümü; `getMe` de bunu kullanır), `me.controller.ts` (uç), `iys-sync.handler.ts` ve `iys-transport.ts` (aktarım), `notifications/email-send.handler.ts` (pazarlama kapısı), `platform/config.ts` (`IYS_TRANSPORT`, `IYS_FILE_DIR`). Veritabanı: migration `0041_consents.sql` (ekle-yalnız korumasında yalnız İYS durumunun ileri gitmesine izin, üç SECURITY DEFINER fonksiyon). Sözleşme değişmedi; uç bekleyenler listesinden çıktı. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01 (yalnız kendi hesabı; kimliksiz 401), INP-01 (kapalı şema; aydınlatma sürümü sunucudaki güncel sürüm olmalı), AZ-02 (worker rıza tablosunu okuyamaz; yalnız fonksiyonlarla bekleyen pazarlama satırlarını görür ve yalnız aktarım durumunu yazar), BUS (eşzamanlı istek aynı değişikliği iki kez yazmaz; hesap başına kilit), LOG-01 (değişiklik denetim kaydında, yalnız amaç ve yön), LOG-02 (adres log'da yok; İYS işi yalnız sayı loglar).

| İş | Zamanlama (Europe/Istanbul) | Ne yapar |
| --- | --- | --- |
| `iys-sync` | 15 dakikada bir | `pending` ya da `failed` pazarlama rızası satırlarını (en çok 500) eskiden yeniye onay ya da ret olarak taşıyıcıya verir; sonucu `synced` ya da `failed` yazar. Taşıyıcı kapalıysa (`IYS_TRANSPORT=none`, varsayılan) bir şey yapmaz; satırlar bekler |

**Doğrulanmış (belge):**

- 6563 md. 6, 8 ve 11(5): ticari elektronik ileti önceden onayla gönderilir; alıcı her zaman reddedebilir; İYS'ye aktarılmayan onaylar geçersizdir. Kaynak: [12-legal.md](12-legal.md) §8 (https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6563.pdf, erişim 10.12.2026).
- Aydınlatma ile açık rıza ayrı ayrı yapılır (Aydınlatma Tebliği md. 5(f)). Kaynak: 12-legal §8 (https://www.resmigazete.gov.tr/eskiler/2018/03/20180310-5.htm, erişim 10.12.2026).
- Ticari İletişim ve Ticari Elektronik İletiler Hakkında Yönetmelik md. 7(6) (04.01.2020 değişikliği): hizmet sağlayıcı kendisine iletilen ret bildirimlerini üç iş günü içinde İYS'ye bildirir; alıcı reddi İYS üzerinden de yapabilir. Kaynak: ikincil kopyalar, https://alomaliye.com/2020/01/04/ticari-iletisim-ve-ticari-elektronik-iletiler/ ve https://www.lexpera.com.tr/mevzuat/yonetmelikler/ticari-iletisim-ve-ticari-elektronik-iletiler-hakkinda-yonetmelik, erişim 16.12.2026 (arama sonucu; Resmî Gazete metni açılmadı).
- İYS dışında alınan onaylar hizmet sağlayıcı tarafından üç iş günü içinde İYS'ye kaydedilir. Kaynak: aynı değişikliği yayımlayan Resmî Gazete kopyası (https://www.turmob.org.tr/arsiv/mbs/resmigazete/30998-30998-1.pdf), erişim 16.12.2026, arama sonucu üzerinden; madde numarası **doğrulanamadı**.
- İYS geliştirici belgesi (https://dev.iys.org.tr/) 16.12.2026'da yanıt vermedi: İYS API'sinin uç adları, kimlik doğrulaması, alanları ve parti sınırı **doğrulanamadı**. Bu yüzden taşıyıcı arayüzü İYS alan adlarını varsaymaz.

**Doğrulanmış (testle):**

- Kimliksiz 401; eksik ya da fazla alan, yanlış tür 422; eski aydınlatma sürümü 422 (`/privacyNoticeVersion`).
- Hiç kayıt yokken ret satır yazmaz (varsayılan kapalı). Aydınlatma okundu, analitik ve pazarlama ayrı satırlardır; pazarlama satırı `pending` doğar. Aynı istek tekrar edilince satır ve denetim kaydı oluşmaz. Pazarlama geri alınınca tek yeni satır yazılır. `getMe` aynı durumu gösterir. Yanıt `Cache-Control: private, no-store`.
- Pazarlama kategorisindeki e-posta: rıza hiç yoksa ya da geri alındıysa `suppressed` kapanır, gönderilmez; rıza varken gider. Askıdaki hesap ve bilinmeyen adres için izin yok.
- İYS işi satırları eskiden yeniye onay ve ret olarak verir; analitik satırı gitmez. Reddedilen satır ve parti hatası `failed` kalır, sonraki çalışmada yeniden gider; `synced` satır bir daha değişmez. Kapalı taşıyıcı hiçbir şey yapmaz. Hesabı silinen konunun bekleyen satırı `not_applicable` olur.
- **Takılan karar (G-26, 25.12.2026, 0087):** İYS bir kararı beş kez geri çevirirse karar elle çözüm bekler (panel A-19), aynı adresin sonraki kararları da onu bekler. İYS'ye ulaşılamayan deneme sayılmaz. İYS'nin kendi sıralama kuralı doğrulanamadı **[HUKUK-UZMAN]**.
- Rıza kaydı ekle-yalnızdır: sahip rolü de satırı değiştiremez ve silemez; aydınlatma ve analitik satırında İYS durumu yazılamaz. worker tabloyu okuyamaz; api İYS fonksiyonlarını çağıramaz.
- Testler: `apps/api/test/consents.int.test.ts` (2), `apps/api/test/worker.int.test.ts` ("pazarlama iletisi (ACC-06 AC3)", zamanlayıcı listesi), `apps/api/test/unit/platform.unit.test.ts` (yapılandırma), `packages/db/test/migrations.int.test.ts` ("rıza ve İYS (ACC-06)", yetki envanteri).

**Varsayım (ACC-06):**

- Aydınlatma, çerez ve pazarlama metinleri tek sürüm numarasını paylaşır (`PRIVACY_NOTICE_VERSION`). Avukat metinleri ayrı sürümlerse çerez ve pazarlama için ayrı sürüm eklenir.
- Hiç kayıt yoksa analitik ve pazarlama kapalıdır; "Reddet" seçimi yeni satır yazmaz. Kayıtsız ziyaretçinin çerez tercihi istemcide tutulur (çerez bandı, AC2); sunucu tarafı analitik PLT-01 ile bu rızaya bağlandı (aşağıdaki PLT-01 notu).
- Kanal çerezli oturumda `web`, Bearer (SES-M) oturumunda `mobile` yazılır.
- Ret sistemde anında uygulanır (gönderim anı kontrolü); İYS'ye bildirim taşıyıcı açıldığında 15 dakika içinde gider. Taşıyıcı kapalıyken platform pazarlama iletisi göndermiyor; bu yüzden aktarılmamış onay bir gönderime dayanak olmuyor.
- AC1'in "ilk AI kullanımında aydınlatma" parçası AI diliminde (`ai_processing`, `cross_border_transfer` amaçları tabloda hazır).
- Bekleme listesindeki pazarlama onayı (`POST /v1/waitlist`, ACC-03 AC3): uç BE-A G-01'de yazıldı. Codex denetimi 4 (D4-04, migration 0055) sonrası onay bir istek olarak saklanır (`marketing_requested_at`), rıza kaydı yazılmaz ve İYS'ye gitmez. Yanıt yeni ve listedeki adreste aynı gövde ve en az 250 ms.
- **Çift onay (sahip kararı 18.12.2026, migration 0056):** istekte adrese tek kullanımlık onay bağlantısı gider (`/bekleme/onay#<token>`, 7 gün; listedeki onaylanmamış adrese 24 saatte bir). Web sayfası token'ı `#` sonrasından okur ve yalnız "Onaylıyorum" tıklamasıyla `POST /v1/waitlist/marketing-confirmation` çağırır (e-posta tarayıcısının ön yüklemesi onay veremez). Onay pazarlama rızasını istekteki metin sürümüyle yazar ve İYS kuyruğuna koyar. **[HUKUK-UZMAN]** İYS'ye bildirilecek onayın ispatı için bu kaydın (istek anı, onay anı, metin sürümü, kanal) yeterli olup olmadığı uzmana sorulmalı.
- **Reddedenin yeniden istemesi (G-28, 25.12.2026, 0087):** son kararı ret olan onaylı adres bekleme listesinden yeniden pazarlama isterse onay bağlantısı bir kez daha gider, en çok 7 günde bir (Varsayım). Yanıt her durumda aynıdır; izin yalnız bağlantı tıklanınca döner. **[HUKUK-UZMAN]** Bağlantıyla yazılan ret hangi iletiden geldiğini taşır (`şablon:gün`; kişisel veri yok).

**Öneri (ACC-06):**

- İYS bağlantısı için doğrudan İYS API'si ya da yetkili bir entegratör seçilsin; marka kaydı ve İYS hesabı açılsın. Üretim taşıyıcısı bu arayüze yazılır, gizli bilgi sır yöneticisinde tutulur (KEY).
- `pending` satırı 2 iş gününden eski kalırsa alarm (P-08 dilimi).
- ~~İlk pazarlama e-postası şablonu eklendiğinde her iletiye ret bağlantısı ve tek tıkla ret (RFC 8058 `List-Unsubscribe-Post`) konsun; ret bağlantısı aynı rıza kaydını yazsın.~~ Uygulandı (18.12.2026, migration 0058): aşağıdaki "Pazarlama e-postasından çıkma" notu. Kampanya şablonu ve gönderim işi hâlâ yok (metin sahip onayında).
- Üretimde DKIM imzalayıcısı (kendi posta sunucumuz, Karar 26) `List-Unsubscribe` ve `List-Unsubscribe-Post` başlıklarını imzaya katsın (RFC 8058 §3). Doğrulanmadı; ilk pazarlama iletisinden önce örnek iletinin başlıklarıyla doğrulanır.

**Uygulama notu (18.12.2026, ACC-06 AC3; pazarlama e-postasından çıkma; migration 0058):**

- **Uç:** `unsubscribeMarketing` (`POST /v1/marketing-unsubscribe/{unsubscribeToken}`, satır 21b). Gövdesiz `204`, `Cache-Control: no-store`; bilinmeyen, biçimsiz ya da süresi geçmiş bağlantıda `400 unsubscribe-invalid` (ayırt edilmez). Kimlik yok sayılır (`anonim (kimlik yok sayılır)`): posta sağlayıcısının çerezsiz tek tıkla POST'u (RFC 8058) ve oturumu açık tarayıcı aynı yoldan geçer, CSRF gerekmez; başka siteden gelen POST origin denetiminde 403. GET tanımsız: e-posta tarayıcısının ön yüklemesi reti tetiklemez. Hız sınıfı `marketing-unsubscribe` (IP 600/10 dk; sağlayıcı istekleri az sayıda IP'den gelir, Varsayım).
- **E-posta:** `EmailOutbox.enqueueMarketing` her iletiye 256 bitlik yeni token üretir; token zarf şifreli gizli yüke, SHA-256 özeti `identity.marketing_unsubscribe_token`'a aynı transaction'da yazılır. 0059'dan beri (D5-07) bağlantı iletiden önce, teslim adresiyle kaydedilir: adres konunun doğrulanmış adresi değilse transaction düşer (ileti, bağlantı ve olay yok). Taşıyıcıya devirden hemen önce worker `identity.marketing_delivery_check` ile bağlantının bu alıcıya ait olduğunu ve adresin güncel kararını yeniden sorar (D5-09): arada tamamlanan ret iletiyi `suppressed` / `consent_withdrawn` ile, geçersiz bağlantı `suppressed` / `unsubscribe_invalid` ile durdurur. Taşıyıcıya verilmiş ileti geri çağrılamaz; sonraki ret bir sonraki iletiden geçerlidir. worker metnin sonuna sayfa bağlantısını (`/eposta/cik#<token>`) ekler, başlığa `List-Unsubscribe: <…/v1/marketing-unsubscribe/<token>>` ve `List-Unsubscribe-Post: List-Unsubscribe=One-Click` yazar. Bağlantısız pazarlama satırı gönderilmez (`suppressed`, `unsubscribe_missing`; fail-closed). Tekilleştirme anahtarı çakışırsa ekleme düşer ve bağlantı yazılmaz.
- **Ret adrese uygulanır:** bağlantıyla ret ve hesap ayarındaki ret (`PUT /v1/me/consents`, pazarlama kapalı) aynı adresin hesabını ve onaylı bekleme listesi kaydını birlikte geri alır (İYS izni alıcı adresine göre tutar). Gönderim anı kontrolü adresin en son kararına bakar. Hesap ayarındaki retle geri alınan bekleme listesi izni denetim kaydında `waitlist.marketing_email:withdrawn` olarak görünür; bağlantıyla ret için ayrı denetim kaydı yok, ispat `consent_record` satırıdır (kanal `web`, güncel metin sürümü, İYS `pending`).
- **Web:** `/eposta/cik` sayfası token'ı `#` sonrasından bir kez okur, adres çubuğundan siler ve yalnız "E-postalardan çık" tıklamasıyla POST eder; sayfa `noindex`, `no-referrer`. Bu dilimde ayrıca `/bekleme/onay` sayfası oturumu açık kullanıcıda CSRF başlığını göndermiyordu (onay 403 alıyordu); ortak `lib/csrf.ts` ile düzeltildi.
- **Doğrulanmış (testle, yerel):** `packages/db/test/migrations.int.test.ts` (0058: kayıt doğrulaması, adrese ret, tekrar kullanım, süre, eşzamanlı iki ret, en son karar kuralı, saklama adımı, yetki, geri alma; 0059: alıcı eşleşmesi, adres değişmezliği, hesap retinde oturum öznesi, devir denetimi, hesap ve bağlantı reti yarışı), `apps/api/test/worker.int.test.ts` (devir öncesi denetim), `apps/api/test/waitlist.int.test.ts` (uçtan uca), `apps/api/test/consents.int.test.ts` (hesap reti adrese), `apps/api/test/unit/unsubscribe.unit.test.ts`, `apps/web/lib/marketing-unsubscribe.test.ts`, `apps/web/lib/csrf.test.ts`.
- **Varsayım:** bağlantı 1 yıl geçerli; metin sonu "Artık almak istemiyorsanız: …" ve "Ret ücretsizdir ve hemen uygulanır." **[HUKUK-UZMAN]** (6563 ve Ticari İletiler Yönetmeliği: ret yolu, ücretsizlik ve süre). Bağlantıyla retten sonra bekleme listesinde yeniden abonelik yolu yok; yeniden izin hesap ayarından verilir.
- **Açık soru:** bağlantıyla reddetmiş adres bekleme listesine yeniden pazarlama isteğiyle gelirse yeniden onay bağlantısı gitmeli mi? Şimdilik gitmez (onaylanmış satır yeniden onaylanmaz).

**Açık soru (ACC-06):**

- İYS: doğrudan entegrasyon mu, entegratör mü? Ücret ve sözleşme şartları doğrulanamadı. Marka kaydını kim yapacak? **[HUKUK-UZMAN]**
- Hesabı silinen kullanıcının son pazarlama durumu "onay" ise İYS'ye ret gönderilmeli mi? Adres silindiği için şimdilik gönderilmiyor (`not_applicable`). Silmeden önce ret gönderimi eklenebilir. **[HUKUK-UZMAN]**
- Aydınlatmanın yalnız "gösterildi" ve "okundu" olarak kaydı yeterli mi? **[HUKUK-UZMAN]**

**Uygulama notu (17.12.2026, AI-0; AI kapalı yolu):** `parseAssistantQuery` (`POST /v1/assistant/parse`) ve `narratePlan` (`POST /v1/assistant/narrate`) uçları açıldı. Kod: `apps/api/src/modules/assistant/` (`Assistant`, `AssistantController`); anlatımın plan kaynağı radar'ın `RadarNarrationSource` arayüzü. Bayraklar migration 0046'da. Güvenlik kontrolleri: AI-03 (P0; ücretli çağrı yok), ARC-05 ve EXC-01 (P0; bayrak okunamazsa AI kapalı, istemci forma döner), RES-01 (P0; `ai`/`ai-anon` sınırı AI kapalıyken de sayılır), INP-01 (gövde şeması), AZ-04 (anlatımda başkasının araması 404), LOG-02 (kullanıcı metni okunmaz, saklanmaz, loglanmaz). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; bu dilim için yeni kıyas gerekmedi.

- **Doğrulanmış (testle, yerel):** `apps/api/test/assistant.int.test.ts` ve `test/unit/assistant.unit.test.ts`.
  - Varsayılanda iki bayrak kapalı; kullanıcı ve anonim ayrıştırma ile anlatım 503 `ai-unavailable`, `reason: disabled`. Yanıt `application/problem+json`, `Cache-Control: no-store`, spec'teki `Problem` şemasına uyar.
  - Kapılar AI kapalıyken de önce çalışır: 501 karakter ya da bilinmeyen alan 422, CSRF'siz 403, anonim dördüncü istek 429 (`ai-anon`).
  - Radar formu AI kapalıyken çalışır (AI-03 AC1); `vibe.freeText` yok sayılır.
  - Bayrak açık ama AI servisi yok: ayrıştırma 503 `reason: unavailable`. Anlatım iki bayrağı da ister; açıkken önce plan, plan ayrıntısının yetki kuralıyla okunur (başkasının araması ve olmayan plan 404), sonra 503 `unavailable`.
  - Bayrak tablosu okunamazsa (veritabanı hatası) AI kapalı sayılır ve plan okunmaz.
- **Kararlar:**
  - `ai.enabled` ana anahtardır; anlatım için `ai.narration.enabled` da açık olmalı. İkisi de kapalı başlar: KVKK aktarım kararı (PRD S-03) ve AI servisi (AI-S) hazır olana kadar (42 §8 seçenek E) **[HUKUK-UZMAN]**.
  - `Problem` şemasına `reason` uzantısı eklendi (yalnız 503 `ai-unavailable`): `disabled`, `budget_exhausted`, `timeout`, `unavailable`. Spec örneği bu alanı zaten kullanıyordu ama şemada yoktu.
  - Anlatımda bayrak denetimi plan okumasından önce: AI kapalıyken veritabanına gidilmez. Bayrak açıkken yetki denetimi AI çağrısından önce.
  - AI kapalıyken anlatım ucu şablon metni taşımaz (akış başlamadan JSON problem; §8). İstemci plan kartını ve "Neden bu plan" gerekçelerini gösterir. Sunucu şablon metni (42 §6) AI-02'de `fallback` olayıyla birlikte gelir.
- **Varsayım:** Anonim anlatımda yetki, plan ayrıntısıyla aynı (PLC-05: arama kimliğini bilen anonim okur). §8'deki "anonim: yalnız kendi aramasında" kuralı anonim oturum kimliği gelince sıkılaştırılmalı.
- **Öneri:** AI-S'te AI servisi istemcisi `Assistant`'a bir port arkasında bağlansın; bütçe rezervasyonu (AI-03) her ücretli çağrıdan önce aynı sınıfta yapılsın.
- **Bayrak açma yetkisi (25.12.2026, ADM-09):** yalnız `admin`, gerekçe ve yeniden doğrulamayla; dört göz istenmez. Panel, hukuk görüşü bekleyen bayrağı (AI, IBAN) açarken bunu ayrıca yazar.

**Uygulama notu (17.12.2026, AI-S; AI servisi iskeleti):** Dış sözleşme değişmedi: `ai` servisinin iç uçları (`/internal/v1/mask`, `parse`, `narrate`, `summarize`, `/healthz`, `/readyz`) bu dokümanda ve `43-openapi.yaml`'da yok, yalnız özel ağda çalışır (42 §2, İL-12). `/v1/assistant/*` uçları AI-0'daki gibi 503 `ai-unavailable` döner; `api` tarafında yalnız `AiServiceClient` portu eklendi (AI-01'de `Assistant`'a bağlanacak).

- **Doğrulanmış (testle, yerel):** `apps/api/test/ai-service.int.test.ts` (3; gerçek `ai` süreci), `test/unit/ai-service.unit.test.ts` (5), `apps/ai/tests` (pytest 51). Servis JWT'si, imzalı referans paketi, maskeleme ve yapılandırma kuralları 42 §2 AI-S notunda.
- **Kararlar:** `ai` hatası her zaman 503 `ai-unavailable` (`reason: unavailable` ya da `timeout`) olur; `ai`'ın iç hata kodları istemciye taşınmaz. Yeni ortam değişkenleri: `AI_SERVICE_URL` + `AI_SVC_JWT_PRIVATE_KEY` (api; ikisi birlikte ya da hiçbiri), `AI_REFERENCE_TRANSPORT`, `AI_REFERENCE_DIR`, `AI_REFERENCE_SIGNING_KEY` (worker), `AI_SVC_JWT_PUBLIC_KEY_API`, `AI_REFERENCE_PUBLIC_KEY` (ai).
- **Varsayım:** Referans paketi taşıması staging/üretimde nesne deposu seçilince eklenecek; o zamana kadar orada `ai` hazır olmaz.
- **Açık soru:** Yok (bayrak açma kararı AI-0 notundaki gibi S-03'e bağlı).

**Uygulama notu (17.12.2026, AI-01; doğal dili aramaya çevirme):** Dış sözleşme değişmedi. `parseAssistantQuery` `ai.enabled` açıkken ve AI servisi yapılandırılmışken çalışır. Metin `ai`'a gider; maskeleme, model ve kanıt kuralları orada çalışır (42 §5 AI-01 notu). `api` dönen ara şemayı bütünüyle yeniden doğrular ve deterministik kurallarla `RadarQueryDraft`, `chips` ve `unparsed` üretir. Arama başlatılmaz (AC2); yanıt `private, no-store`. Kod: `apps/api/src/modules/assistant/` (`assistant.ts`, `parse-mapping.ts`, `ai-parse-result.ts`, `ports.ts`). Yeni port: `ASSISTANT_SAVED_ORIGINS` (kayıtlı çıkış noktası kimliği ve etiketi; süreç bileşiminde identity'ye bağlanır). Radar'ın `normalizeQuery` ve `zonedToUtc` fonksiyonları dışa açıldı.

- **Doğrulanmış (testle, yerel):** `apps/api/test/assistant-parse.int.test.ts` (3; gerçek `ai` süreci, senaryolu model). Kapsadıkları: taslak ve çipler OpenAPI `ParseResult` şemasına uyar; arama satırı oluşmaz; ai logunda metin yok; anonim ziyaretçi aynı sonucu alır; ret 503; maskeleme engeli 200 ve metinsiz `sensitive_omitted`; ai kapanınca 503. `test/unit/parse-mapping.unit.test.ts` (9): dokümandaki örnek, süre yuvarlama ve sınır, kişi ve çıkarım, toplam bütçe bölmesi, tarih, çıkış noktası, konaklama, etiket ve bölge, çevrilemeyenler, yanıt zarfı. `test/unit/assistant.unit.test.ts` (6).
- **Kararlar:** Bozuk ya da fazla alanlı ai yanıtı alan alan kurtarılmaz; 503 olur. Model hatası (ret, şema, `max_tokens`, süre) istemciye yalnız `reason: unavailable` ya da `timeout` olarak gider; iç gerekçe yalnız logda kod olarak durur. Maskeleme metni engellerse 200 döner: boş taslak, metinsiz `sensitive_omitted`. `ai_parse_used` olayı yalnız 200 yanıtında sayılır. Yeni ortam değişkenleri (ai): `AI_LLM_PROVIDER` (`none` varsayılan; `scripted` yalnız local/ci) ve `AI_LLM_SCRIPT_FILE` (mutlak yol).
- **Varsayım:** Gerçek model sağlayıcısı, model seçim kapısı (AI-E) ve KVKK kararı (S-03) sonrası bağlanacak **[HUKUK-UZMAN]**; o zamana kadar bayrak kapalı. Bütçe defteri AI-03'te.
- **Açık soru:** Birden çok kayıtlı çıkış noktası olan kullanıcıda, metin çıkış noktası söylemezse hangisi varsayılan olacak? Şimdilik hata çipi dönüyor ve kullanıcı seçiyor.

**Uygulama notu (17.12.2026, AI-02; plan anlatımı, sayı doğrulayıcı ve SSE):** Dış sözleşme değişmedi. `narratePlan`, iki bayrak açıkken ve AI servisi yapılandırılmışken §8'deki olaylarla akar. Kod: `apps/api/src/modules/assistant/narrator.ts` (akış), `narration.ts` (olgular, şablon, doldurma, R1–R4, ai yanıt zarfı). Doğrulayıcı katmanları ve devre kesici 42 §6 AI-02 notunda. Güvenlik kontrolleri: AI-02 (P0; düz metin, doğrulanmamış metin istemciye gitmez), AI-03 (P0; çağrı başına tavan), ARC-05 ve EXC-01 (P0; her hatada şablon ya da 503), API-05 (`id` yok), SES-04 (olaydan önce oturum yeniden çözülür), RES-01 (aktör başına tek akış), LOG-02 (metin loglanmaz).

- **Doğrulanmış (testle, yerel):** `apps/api/test/assistant-narrate.int.test.ts` (4; gerçek `ai` süreci, senaryolu model). Kapsadıkları: her olay OpenAPI `NarrationEvent` şemasına uyar; başlıklar `text/event-stream; charset=utf-8`, `private, no-store`, `X-Accel-Buffering: no`; olgularda rakam ve ad yok; önbellek; rakamlı ve yasak sözcüklü cümlede, model reddinde ve bozuk yanıtta yalnız `fallback` + `done`; tekrar; başkasının planı 404; devre kesici 503. Birim: `test/unit/narration.unit.test.ts` (14).
- **Kararlar:**
  - Bütün cümleler denetlendikten sonra gönderilir. Bu yüzden yarıda reddedilen anlatım olmaz: §8'deki "Yarıda reddedilen anlatım" açık sorusu kapandı. İstemci `fallback` aldığında daha önce cümle göstermemiştir.
  - Olay adları §8'deki gibi (`sentence`, `fallback`, `done`, `error`). 42 UC-2'deki eski adlarla çelişki bu sözleşme lehine kapandı.
  - Aynı aktörün ikinci akışı 429 `rate-limited` (`limitClass: ai`, `Retry-After: 25`). Aynı Idempotency-Key başka plan için 422 `idempotency-key-reused`.
  - Devre kesici açıkken anlatım 503 `disabled` döner (bayrak kapalıyla aynı). Kesici kendiliğinden kapanmaz.
- **Varsayım:** NFR-01'deki "doğrulanmış ilk cümle ≤ 2 sn" gerçek modelle ölçülmedi (AI-E). Bütçe defteri ve `budget_exhausted` AI-03'te.
- **Açık soru:** Yok.

**Uygulama notu (17.12.2026, AI-03; bütçe defteri):** Dış sözleşme değişmedi; sözleşmedeki `budget_exhausted` nedeni artık üretiliyor. `parseAssistantQuery` ve `narratePlan` ai'a gitmeden önce defterde rezervasyon açar. Bütçe doluysa 503 `ai-unavailable` (`reason: budget_exhausted`), geçerli fiyat yoksa ya da `AI_MODEL_ID` verilmemişse 503 (`reason: unavailable`). Anlatımda ikisi de akış açılmadan JSON problemdir; SSE `fallback` olayındaki `budget_exhausted` nedeni şimdilik kullanılmıyor. Önbellekten gelen anlatım rezervasyon açmaz. Kod: `apps/api/src/modules/assistant/budget.ts` (rezervasyon, kapanış, aktör kimliği), `assistant.ts` ve `narrator.ts` (kapanış durumları), `ledger-sweep.handler.ts` (5 dakikada bir süpürme). Veritabanı: migration `0047_ai_budget.sql` ([41-data-model.md](41-data-model.md) §3.9 notu). Güvenlik kontrolleri: AI-03 (P0; çağrıdan önce rezervasyon, fiyatsız model başlamaz, her sonuç deftere), RES-01 (P0; aktör, misafir, anonim havuz ve global sınır), BUS-02 (paralel rezervasyon satır kilidiyle sınırı aşamaz), EXC-01 (defter okunamazsa çağrı yok; kapanış yazılamazsa süpürme kapatır), KEY-01 (`AI_MODEL_ID` biçim denetimi), LOG-02 (defterde metin ve kullanıcı kimliği yok).
- **Doğrulanmış (testle, yerel):** `apps/api/test/assistant-parse.int.test.ts` ("bütçe defteri"): her çağrı tek satır, maliyet kullanımdan, satırda kullanıcı kimliği yok; günlük sınır dolunca 503 `budget_exhausted` ve ai çağrılmaz; fiyat yokken 503 ve satır yazılmaz; hesap silinince satırlar ve global sayaç kalır (DVT-19). Birim: `assistant.unit.test.ts` ve `narration.unit.test.ts` (her sonuç için kapanış durumu: `ok`, `rejected_output`, `error`, `timeout`, `unknown`, `released`). `packages/db/test/migrations.int.test.ts` ("AI bütçe defteri"): paralel rezervasyon, maliyet hesabı, tekrar kapanış, süpürme, yetki.
- **Kararlar:**
  - Bütçe aşımı 429 değil 503'tür (§ hız sınırı tablosuyla aynı): istemci forma ya da şablona döner.
  - ai yanıtındaki `model`, `AI_MODEL_ID` ile aynı değilse yanıt kullanılmaz (ayrıştırmada 503, anlatımda şablon); satır `error` / `model_mismatch` ile kapanır.
- **Varsayım:** Sınır değerleri 42 §10 tablosundaki öneridir; ürün ve finans onayı bekliyor.
- **Açık soru:** Yok.

**Uygulama notu (17.12.2026, AI-04; grup kararı özeti):** Yeni uç: `summarizeTripDecisions` (`POST /v1/trips/{tripId}/decision-summary`, gövdesiz). Yanıt `DecisionSummary` (`source: ai|template`, `text`, `reason`), `private, no-store`. Şablon her zaman döner; AI yalnız `ai.enabled` ve yeni `ai.summary.enabled` açıkken, AI servisi ve fiyat varken denenir. AI kapalıyken, bütçe doluyken ya da AI hata verince de 200 ve şablon döner (503 yok): özet oylama ekranının yardımcısıdır, istemci hata göstermez. Kod: `apps/api/src/modules/trips/decision-digest.ts` (yetki ve toplamlar; `polls.ts` `currentPollStanding`), `apps/api/src/modules/assistant/decision-summary.ts` (olgular, şablon, doldurma, ikinci denetim, ai yanıt zarfı), `decision-summarizer.ts` (akış), `decision-summary.controller.ts`. Yeni port: `ASSISTANT_TRIP_DECISIONS` (süreç bileşiminde trips'in veritabanı okumasına bağlanır; assistant trips'i içe aktarmaz). Veritabanı: migration `0048_ai_summary_flag.sql` (bayrak, kapalı). ai tarafı ve doğrulayıcı katmanları 42 §3 AI-04 notunda.

- **Doğrulanmış (testle, yerel):** `apps/api/test/decision-summary.int.test.ts` (2; gerçek `ai` süreci, senaryolu model): oylama yok, oy yok ve bayrak kapalıyken şablon; misafir özet alır; plan dışı 404, kimliksiz 401, CSRF yok 403; bayrak kapalıyken rezervasyon yok; açıkken AI metni, defterde `summary` / `ok`, ikinci istek önbellekten (rezervasyon yok), oy değişince yeni olgular, sonuç iddiası reddedilir (`validation_failed`, defter `rejected_output`), ai logunda metin yok. `test/unit/decision-summary.unit.test.ts` (7): olgular yalnız sayı ve kimlik, şablon (eşitlik, oy yok, oylama yok), doldurma ve ikinci denetim, yanıt zarfı, bütün şablon yolları, ai hatası ve ret, eşzamanlı istek 429.
- **Kararlar:**
  - GET değil POST: AI denemesi bütçe harcar; siteler arası GET ile tetiklenmemeli (WEB-03). İstek gövdesizdir, Idempotency-Key istemez (aynı oy durumu önbellekten döner).
  - Rol ve durum kapısı oylamaları listeleme ile aynı (`trip.view`, bütün durumlar). Yalnız öndeki seçenekler ve toplamlar okunur; anonim oylamada da üye oyu okunmaz.
  - Aynı aktör ve plan için aynı anda tek çağrı; ikincisi 429 `rate-limited` (`Retry-After: 10`).
- **Varsayım:** Kişi başı günlük özet sınırı kullanıcı 20, misafir 10 (42 §10, Öneri).
- **Açık soru:** AI özetinin açılması S-03 (KVKK aktarım) kararına bağlı **[HUKUK-UZMAN]**.

**Uygulama notu (17.12.2026, PLT-01; A kapsamı: sunucu sayaçları ve basit pano):** Rızaya bağlı ürün analitiği uygulandı. Yeni uç yok; olaylar mevcut uçların başarılı yanıtından sonra yazılır (`putConsents` ve `deleteMe` açıklamalarına silme davranışı eklendi). Kod: `apps/api/src/platform/analytics.ts` (`Analytics.track`, takma kimlik, yanıt sonrası yazım, `idle` ile kapanışta boşaltma), `platform/analytics-report.ts` ve `cli/analytics-report.ts` (North Star ve huni, operatör komutu), `platform/worker/analytics-retention.ts` (`analytics-retention`, günlük 03:55). Olayları işaretleyen uçlar: `createRadarSearch`, `getRadarPlan`, `createTrip`, `transitionTrip` (yeniden açma, arşiv), `createInvite`, `previewInvite`, `joinInvite`, `putMyRsvp`, `putMyVotes`, `lockDecision`, `createItineraryItem`, `createExpense`, `updateExpense`, `createTransfer`, `remarkTransferSent`, `confirmTransfer`, `disputeTransfer`, `claimGuestMembership`, `getCostEstimate`, `followOutboundLink`, `createPlaceReport`. Veritabanı: migration `0045_analytics.sql` ([41-data-model.md](41-data-model.md) `analytics_counter`, `analytics_event`, §12.4 notu). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: DAT-04 (P0; uygulama rolleri analitik tablolarını okuyamaz ve doğrudan yazamaz, yalnız üç SECURITY DEFINER fonksiyon; North Star görünümü yalnız sahip), DAT-01 (minimizasyon: kapalı sözlük, tek sabit kümeli boyut, kimlik yerine takma kimlik), DAT-05 (rıza geri alma ve hesap silme talebinde silme; saklama işi), LOG-02 (olay ve hata logunda kimlik, boyut ve takma kimlik yok), BUS-01 (tekrar oynatılan idempotent yanıt ve aynı istekte ikinci işaret sayılmaz).

- **Doğrulanmış (testle, yerel):** `apps/api/test/analytics.int.test.ts` (3): rızalı kullanıcıda sayaç ve takma kimlikli satır, satırda düz kullanıcı ya da plan kimliği yok; aynı anahtarla tekrar ve 422 sayılmaz; rızasız kullanıcı, anonim önizleme ve misafir katılımı/RSVP yalnız sayaç; rıza geri alınınca ve hesap silme talebinde satırlar silinir, başkasınınki kalır, sonraki olay yalnız sayaç; rapor 8 hafta, pazartesi başlangıçlı, metinde kimlik ve e-posta yok; api rolü görünümü ve tabloyu okuyamaz. `decisions.int.test.ts` (yeniden açma bir kez, gerekçesiz istek sayılmaz), `trips.int.test.ts` (arşiv; 403 sayılmaz), `outbound.int.test.ts` (kimliksiz tıklama yalnız `surface` boyutlu sayaç). `test/unit/analytics.unit.test.ts`: koddaki sözlük migration kısıtıyla birebir; koddaki bütün boyut değerleri biçime uyar, ad/e-posta/UUID/boşluk uymaz; takma kimlik 32 bayt, tür ve pepper ayrı. `packages/db/test/migrations.int.test.ts` ("analitik (PLT-01)"): sözlük ve boyut kısıtı, rıza ve hesap durumu kapısı, unutma, saklama, North Star kuralları, yetki envanteri.
- **Kararlar:**
  - Outbox tüketicisi yerine api'de yanıt sonrası yazım (41 §12.4 notu). Olay, yanıt 2xx/3xx gönderilince ayrı bağlantıda yazılır; yanıtı geciktirmez, yazılamazsa yalnız log (`analytics.record_failed`, kimliksiz). Biçim dışı işaret programlama hatasıdır: olay düşer, yanıt bozulmaz.
  - Sayaç herkes için (rızalı da) artar; satır rızalı alt küme. Rıza kontrolü ve satır yazımı aynı veritabanı fonksiyonunda, rıza değişikliğiyle aynı danışma kilidi altında (yarışta satır kalmaz).
  - Satırda yalnız takma kimlik: `HMAC-SHA256(IDENTITY_PEPPER, "analytics-actor:v1|…")` ve plan için `analytics-trip:v1`. Yeni sır eklenmedi; amaç etiketi alanı ayırır. Pepper döndürülürse eski satırlar yeni kimlikle eşleşmez (unutma için eski pepper ile de silinmeli; Açık soru).
  - Misafir ve anonim aktörde yalnız sayaç: rıza kaydı hesaba bağlı ve misafirin analitik rızası sunucuda yok.
  - Boyut tek `ad=değer`, değer yalnız sözleşmedeki sabit kümelerden. Dış tıklama `outbound_click.user_id` sütununu açmadı (OUT-02 AC2 kapalı kalır).
  - Pano: admin paneli gelene kadar operatör komutu (`pnpm --filter @travel/api analytics-report -- --weeks 8 --days 28 [--json]`), sahip rolle ve salt okunur transaction'da. `readonly_analytics` rolü ve admin panosu ADM diliminde.
- **Varsayım:**
  - Saklama: olay satırı 13 ay (dış tıklamayla aynı), sayaç 25 ay (yıllık karşılaştırma; 41 §15). **[HUKUK-UZMAN]** (çerez/analitik rızası kapsamında süre).
  - Kapalı betada sayaç satırı için yazma çekişmesi sorun değil (gün × olay × boyut başına tek satır).
  - North Star "Geliyorum" sayısı bugünkü üyelikten okunur (kararın anındaki sayı değil); karar anı görüntüsü ayrı (`basis=decision`).
- **Öneri:**
  - Yük altında sayaç yazımını Valkey'de biriktirme: PERF (17.12.2026) ölçümüne göre gerek yok; tek sayaç satırına 25 yazma/sn'de kayıp yok ([40-architecture.md](40-architecture.md) §13.5).
  - İstemci olay ucu (`plan_reason_expanded`, gerekirse çerez bandı tercihi) web/mobil diliminde, aynı sözlük ve boyut kurallarıyla.
  - "Karar başına dış tıklama" için redirect token'ına plan bağlamı (imzalı) eklenmesi.
  - Veri dökümüne (ACC-07) kişinin analitik satırlarının özeti (olay adı, boyut, zaman) eklenmesi.
- **Açık soru:**
  - Takma kimlikli analitik satırları KVKK erişim hakkı kapsamında veri dökümüne girmeli mi? Şimdilik girmiyor **[HUKUK-UZMAN]**.
  - Kayıtsız ziyaretçinin (çerez bandında izin veren anonim) olayları da takma kimlikle tutulacak mı? Şimdilik yalnız sayaç.
  - `IDENTITY_PEPPER` döndürme politikası: analitik takma kimliklerinin eski pepper'la silinmesi nasıl yapılacak?

**Uygulama notu (16.12.2026, ACC-05, AC1–AC3):** Hesap silme uygulandı: `deleteMe` (`DELETE /v1/me`), `restoreMe` (`POST /v1/me/restore`), silme bekleyen hesap kapısı, `account-purge` ve `trip-purge` işleri. Kod: `apps/api/src/modules/identity/account-deletion.ts` (talep ve geri alma), `me.controller.ts` (uçlar), `account-purge.handler.ts` (kalıcı silme), `platform/access.ts` (bekleme kapısı), `trips/trip-purge.handler.ts` (organizatörsüz plan), `notifications/templates.ts` (`account_deletion_scheduled@1`), `ledger/settlement.ts` ("Silinmiş üye" adı). Veritabanı: migration `0040_account_deletion.sql` (`identity.deletion_request` ve beş SECURITY DEFINER fonksiyon). Sözleşme değişmedi; iki uç bekleyenler listesinden çıktı. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AUT-05 (talep son 10 dakikada giriş ister), SES-04 (talepte bütün oturumlar hemen iptal, yanıt çerezleri siler), AZ-01 (yalnız kendi hesabı; misafir 401), AZ-02 (api ve worker kimlik ve plan tablolarına doğrudan yazmaz; her adım kendi fonksiyonuyla), BUS-01 (geri alma yalnız süre dolmadan; tekrar talep aynı tarihi döner), DAT (tek transaction'da silme; yarım silme yok; silme kaydı kimliksiz), LOG-01 ve LOG-02 (güvenlik olayı ve denetim kaydı; log'da kimlik ve adres yok).

| İş | Zamanlama (Europe/Istanbul) | Ne yapar |
| --- | --- | --- |
| `account-purge` | Saatlik, :40 | Silme zamanı gelen her hesap kendi transaction'ında: üyelikler "Silinmiş üye", organizatörlük devri ya da plan silme işareti, IBAN, cihazlar, bildirimler, gönderilmemiş e-postalar, aramalar, giriş kodları ve hesap silinir. Organizatörsüz kalan plan için `trip.orphaned` olayı; kimliksiz denetim kaydı |
| `trip-purge` | Günlük 03:50 | `purge_after` zamanı gelen planı defteri, misafir oturumları, giriş kodları, bildirimleri ve grup aramalarıyla birlikte siler; silme kaydı yazar |

**Doğrulanmış (belge):**

- Kişisel verilerin silinmesi, yok edilmesi veya anonim hâle getirilmesi Yönetmeliği md. 12(1)(a): ilgili kişi silme talep ettiğinde veri sorumlusu en geç 30 gün içinde siler. md. 7(3): silme işlemleri kayıt altına alınır ve kayıtlar en az üç yıl saklanır. Kaynak: https://www.resmigazete.gov.tr/eskiler/2017/10/20171028-10.htm, erişim 11.12.2026 (41 K-19, §15); bu dilimde yeniden okunmadı. 14 gün bekleme + en çok bir saatlik iş gecikmesi 30 günün içinde kalır.

**Doğrulanmış (testle):**

- Misafir ve kimliksiz 401. Son 10 dakikada kodla giriş yoksa 401 `reauth-required`.
- Talep 202 ve 14 gün sonraki tarihi döner (`Cache-Control: private, no-store`). Yanıt çerezleri siler; bu oturum ve hesabın öbür oturumları hemen geçersizdir. Başka kullanıcının oturumu etkilenmez.
- Hesap sahibine güvenlik iletisi gider (tarih İstanbul saatiyle, geri alma yolu, "siz yapmadıysanız" uyarısı). Tekrar talep aynı tarihi döner, ikinci ileti oluşmaz, oturum yine biter.
- Bekleme süresinde yeniden girişte `GET /v1/me` durumu ve tarihi gösterir; plan listesi, plan, bildirimler ve plan açma 403 `account-pending-deletion`.
- Geri alma 200 ve etkin hesabı döner; uçlar yeniden açılır. İkinci geri alma 409. Süre dolduysa geri alma 409; çıkış yine çalışır.
- Kalıcı silmede organizatörlük ortak organizatöre geçer; üye listesinde silinen hesap görünmez; hesaplaşmada ödediği harcama "Silinmiş üye" adıyla ve tutarıyla kalır. Yeni organizatör planı yönetebilir.
- Planda başka kayıtlı üye yoksa plan 30 gün sonra silinmek üzere işaretlenir; kalan misafirlere silinme gününü yazan bildirim düşer. Zamanı gelince plan, defteri ve misafir oturumuyla gider; silme kaydı yazılır.
- Zamanı gelmemiş hesaba iş dokunmaz; ikinci çalıştırma bir şey yapmaz. Denetim kaydında hesap kimliği yok; nesne silme kaydıdır.
- Testler: `apps/api/test/account-deletion.int.test.ts` (2), `apps/api/test/unit/notice-email.unit.test.ts` ve `notice-text.unit.test.ts` (şablon ve metin), `packages/db/test/migrations.int.test.ts` ("hesap silme (ACC-05)", yetki envanteri).

**Varsayım (ACC-05):**

- Bekleme süresinde bütün uçlar kapalı (yalnız profil, geri alma, silme ve çıkış açık). Bu yüzden bekleyen hesap verisini dışa aktaramaz; dışa aktarma ACC-07 diliminde.
- Bekleme süresinde planlardaki üyelik sürer; diğer üyeler kişiyi görmeye devam eder ve ona bildirim düşer. Silme gününe kadar hiçbir veri silinmez.
- Kalıcı silme tek transaction'da yapılır; `purging` durumu ve adım adım saga kullanılmadı. `steps` alanı tamamlanma zamanlarını yine yazar.
- Organizatörün halefi: etkin üyeler önce, sonra ortak organizatör, sonra en eski katılan kayıtlı üye (PRD §6.5). Halefin 20 etkin plan sınırı devirde denetlenmez.
- Silinen hesabın oyları, plandan ayrılmada olduğu gibi silinir (GRP-14 AC3); sonuçlar etkin üyelerden sayılır.
- Rıza kayıtları, denetim ve güvenlik olayları ekle-yalnızdır ve yalnız kimlik taşır; silinmez **[HUKUK-UZMAN]**.
- AC4 (AI maliyet defteri) bu dilimde uygulanmaz: AI tabloları henüz yok. `ai_actor_ref` tasarımı 41 §3.9'da.
- "Açık alacak ya da borç var" uyarısı istemcidedir; mevcut hesaplaşma uçlarıyla gösterilir.

**Öneri (ACC-05):**

- Silme zamanı 30. güne yaklaşan ya da `account-purge` işinde art arda başarısız olan hesap için alarm kurulsun (P-08 gözlemlenebilirlik dilimi).
- Yedekten geri dönüşte `identity.deletion_request` (`purged`) satırları yeniden uygulansın (41 §15.4; P-10 dilimi).
- Admin destek ekranından gelen silme talebi (`/admin/v1/support/deletion-requests`) aynı fonksiyonu kullanır: `identity.schedule_account_deletion` (yapıldı, 25.12.2026, ADM-08).

**Açık soru (ACC-05):**

- PRD AC2 "oylar 'Silinmiş üye' adıyla anonimleştirilir" diyor; uygulama oyları siliyor (ayrılma kuralıyla aynı). Kapanmış oylamanın sonucu korunmalı mı?
- Silinen hesabın harcama kayıtlarının diğer üyelerin meşru menfaatiyle saklanması **[HUKUK-UZMAN]** (41 §15 Açık soru).
- Organizatör hesabını silince plandaki misafirler planı kurtarabilsin mi (ör. misafirin hesap açıp organizatör olması)? Şimdilik plan 30 gün sonra silinir; misafir hesap açarsa işaret kalkmaz.

**Uygulama notu (16.12.2026, NOT-03):** Mobil push'un sunucu tarafı uygulandı: cihaz kaydı (`registerDevice`, `POST /v1/devices`), cihaz silme (`deleteDevice`, `DELETE /v1/devices/{deviceId}`) ve `push-send` işi. Kod: `apps/api/src/modules/notifications/devices.ts` ve `devices.controller.ts` (uçlar), `push-dispatcher.ts` (`notify-fanout` içinde iş üretimi), `push-send.handler.ts` (gönderim), `push-transport.ts` (taşıyıcı), `notice-text.ts` `PUSH_TEXTS` (sabit metinler). Veritabanı: migration `0039_device_tokens.sql`. Sözleşme: `DeviceInput.pushToken` Expo biçimine ve 256 karaktere, `appVersion` sürüm biçimine daraltıldı. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01 ve AZ-04 (silme yalnız kendi cihazı; başkasınınki aynı 404), AZ-02 (api tabloya erişemez, yalnız aktör bağlamıyla çalışan iki fonksiyon), INP-01 (kapalı şema ve veritabanı kısıtları), LOG-02 (token yanıtta, olayda, iş gövdesinde ve logda yok), RES (hesap başına en çok 10 cihaz), BUS-05 (bildirim × cihaz başına bir iş).

**Doğrulanmış (belge):**

- Expo push token'ı `ExponentPushToken[…]` biçimindedir; Expo'nun sunucu SDK'sı `ExpoPushToken[…]` biçimini de kabul eder. Kaynak: https://docs.expo.dev/push-notifications/sending-notifications/ ve https://github.com/expo/expo-server-sdk-node (`isExpoPushToken`), erişim 16.12.2026.
- Cihaz artık kayıtlı değilse Expo `DeviceNotRegistered` hatası döner; belge bu token'a gönderimin durdurulmasını söyler. İstek başına en çok 100 ileti; proje başına saniyede 600 bildirim sınırı. Push isteklerinde erişim token'ı isteğe bağlıdır ve varsayılan olarak kapalıdır. Expo "en az bir deneme" sözü verir; aynı bildirim birden çok kez ulaşabilir. Kaynak: aynı Expo belgesi, erişim 16.12.2026.
- Expo push servisinin ücreti belgede yazmıyor: doğrulanamadı.

**Doğrulanmış (testle):**

- Kayıt yalnız hesapla (misafir ve anonim 401). Biçim dışı token, platform ve sürüm ile fazla alan 422. Yanıtta token yok; `Cache-Control: private, no-store`.
- Aynı token aynı hesaptan yeniden kaydedilince kimlik korunur ve sürüm yenilenir. Başka hesap aynı token'ı kaydederse eski kayıt silinir ve yeni kimlik verilir.
- Silme yalnız kendi cihazında 204 döner. Başkasının cihazı, olmayan kimlik ve biçimsiz kimlik aynı 404'ü alır.
- Push alan türde, kayıtlı alıcının her etkin cihazına bir iş yazılır. Misafire ve harcama bildirimine push gitmez. Aynı olayın yeniden dağıtımı ikinci iş üretmez.
- Metin türden sabittir: plan adı, kişi, tutar ve tarih yok. Ek veride yalnız bildirim kimliği, plan kimliği ve tür var.
- Gönderimden önce okunan bildirim gitmez. İş kuyruktayken cihaz başka hesaba geçerse gönderilmez.
- Sağlayıcı cihazın kayıtlı olmadığını söylerse cihaz iptal edilir ve sonraki bildirimlerde ona iş yazılmaz. Yeniden kayıt iptali kaldırır.
- Push kapalıyken (taşıyıcı `none`) dağıtım iş yazmaz, gönderim yapılmaz.
- api tabloyu okuyamaz ve yazamaz. worker token'ı okur, yalnız iptal edebilir; ekleyemez, silemez, token'ı ya da sahibini değiştiremez. Hesap başına en çok 10 cihaz tutulur.
- Testler: `apps/api/test/notifications.int.test.ts` ("push cihazı (NOT-03)", "mobil push (NOT-03)"), `apps/api/test/unit/push.unit.test.ts` (3), `apps/api/test/unit/platform.unit.test.ts` (yapılandırma), `packages/db/test/migrations.int.test.ts` ("push cihazı (NOT-03)", yetki envanteri).

**Varsayım (NOT-03):**

- Mobil Expo ile yazılacağı için ilk sürümde yalnız Expo push token'ı kabul ediliyor (`provider = 'expo'`). Doğrudan FCM ya da APNs token'ı, sağlayıcı seçilirse sözleşme değişikliğiyle eklenir; veritabanı kısıtı üçüne de açık.
- PRD §11 tablosunda "Push (S)" sütunu boş olan türler push almaz: oylama kapandı, harcamalar, geri alınan transfer, plan hatırlatmaları.
- Push metni kilit ekranında ve yurt dışındaki push servisinde görünür. Bu yüzden 40 §9'daki "bildirim metninde kişisel veri yok" kuralına uyuldu; plan adı da yazılmıyor.
- Okunmuş bildirim push'la gönderilmiyor. Uygulama içinde zaten görüldüğü varsayılıyor.
- Cihazda hesap değişince bildirimler yalnız son kaydeden hesaba gider.
- Çıkışta istemci kendi cihazını siler (mobil aşaması). Sunucu cihazı oturuma bağlamıyor.

**Öneri (NOT-03):**

- Üretim sağlayıcısı olarak Expo push servisi kullanılsın. Mobil zaten Expo ile yazılıyor ve servis FCM ile APNs'i tek API'de topluyor. Erişim token'ı zorunlu kılınsın (Expo panelinden); token sır yöneticisinde tutulsun (40 §9, KEY). Sağlayıcı seçilene kadar push kapalı kalır (`PUSH_TRANSPORT=none`).
- Expo gönderim sonucu (ticket) için makbuz (receipt) kontrolü üretim taşıyıcısıyla eklensin. `DeviceNotRegistered` makbuzda da gelebilir.
- 90 gün görülmeyen cihazlar saklama işinde silinsin (sertleştirme ve saklama dilimi).
- Hesap silmede (ACC-05) cihazlar silinsin. 41 §17 akışında zaten var; uygulama ACC-05 diliminde.

**Açık soru (NOT-03):**

- Üretim push sağlayıcısı: Expo push servisi mi, doğrudan FCM ve APNs mi? Ücret ve veri işleme şartları doğrulanamadı. Yurt dışı aktarım **[HUKUK-UZMAN]** (12-legal §8).
- Kullanıcı push'u tür bazında kapatabilsin mi (bildirim tercihleri)? `notification_preference` tablosu tasarımda var, uygulanmadı.

**Uygulama notu (16.12.2026, NOT-J):** Zamanlanmış bildirimler ve plan yaşam döngüsü uygulandı. Kod: `apps/api/src/modules/trips/poll-reminder.handler.ts`, `trip-lifecycle.handler.ts`, `weather-alert.handler.ts` ve `weather-alert.ts` (eşikler ve uyarı kümesi), `notifications/notify-fanout.handler.ts` (yeni olay türleri), `notice-text.ts` (metinler). Veritabanı: migration `0038_scheduled_notices.sql`. Yeni uç yok; durum alanı (`completed`, `archived`) ve bildirim türleri (`poll_closing_soon`, `weather_alert`, `trip_reminder`) sözleşmede zaten vardı. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-02 (worker plan tablolarına doğrudan erişmez, her iş kendi fonksiyonunu çağırır), BUS-01 (geçişler durum tetikleyicisinden geçer), BUS-05 (her zamanlanmış bildirim bir kez kaydedilir; olay aynı transaction'da), LOG-02 (olaylarda kişisel veri yok).

| İş | Zamanlama (Europe/Istanbul) | Ne yapar | Bildirim |
| --- | --- | --- | --- |
| `poll-reminder` | 5 dakikada bir | Son tarihine 24 saatten az kalmış açık oylama, oylama başına bir kez (`poll.closing_soon`) | O anda oy vermemiş üyelere `poll_closing_soon`; e-posta doğrulanmış adrese |
| `trip-lifecycle` | Saatlik (:25) | `decided → completed` (bitiş gününün 23:59'u + 24 saat; `trip.completed`); `completed → archived` (+90 gün); son tarih adayı 7 günden eski, karar yok (`trip.dates_passed`); 24 aydır kullanılmayan planın silineceği gün (`trip.purge_scheduled`, 30 gün önce; 0093) | Silinecek planda ve tamamlanınca bütün üyelere, "tarih adayları geçti" organizatörlere `trip_reminder`; yalnız uygulama içi |
| `trip-weather-alert` | Her gün 08:00 | Başlangıcına 0–3 gün kalan kilitli planlar; kararın tesis hücresindeki taze tahminden plan günlerinde rüzgâr ≥ 50 km/sa ya da yağış olasılığı ≥ %70 (`trip.weather_alert`) | Bütün üyelere `weather_alert`; e-posta doğrulanmış adrese |
| `trip-booking-reminder` (25.12.2026) | Her gün 09:05 | Son güne 0–2 gün kalan kapora (rezervasyon başlamadıysa) ve ücretsiz iptal günü (`trip.booking_deadline`) | Rezervasyon sorumlusuna, yoksa organizatörlere `booking_deadline`; e-posta doğrulanmış adrese |
| `trip-nature-alert` (25.12.2026) | 08–21 arası saatlik (:12) | Girişine 0–7 gün kalan ya da süren kilitli planlar; karar günleriyle çakışan, bilgi düzeyinin üstündeki doğa uyarısı; karar ve uyarı başına bir kez (`trip.nature_alert`) | Bütün üyelere `nature_alert`; e-posta doğrulanmış adrese |

**Doğrulanmış (testle):**

- Oylamanın son 24 saati: hatırlatma bir kez üretilir; oy veren üye almaz; oy vermeyen kayıtlı üye ve misafir alır; e-posta yalnız doğrulanmış adrese ("Oylamanın son 24 saati: <plan>"). Açılışı yeni oylama (36 saatten kısa) hatırlatılmaz; kapanan oylamada alıcı yok.
- Hava uyarısı: plan günleri dışındaki fırtına sayılmaz; metin gün başına yalnız eşiği aşan ölçüyü yazar ("Hava uyarısı — 15 Mayıs: rüzgâr 55 km/sa; 16 Mayıs: yağış olasılığı %80."). Aynı gün ve tür kümesi ikinci kez gönderilmez; küme değişince (yeni gün ya da tür) yeniden gönderilir. 12 saatten eski tahmin kullanılmaz. Uyarı kaydı yalnız güncel karar için yazılır.
- Tamamlanma: bitiş gününün 23:59'u + 24 saat geçmeden olmaz; geçiş `system` olarak kaydedilir; bütün üyelere "Plan tamamlandı. Harcamaları ekle ve hesaplaşmayı kontrol et."; e-posta yok. Tamamlanan planda harcama girilir.
- Arşiv: tamamlanmadan 90 gün sonra; arşivde harcama girilemez (409); geçiş `system` olarak kaydedilir.
- "Tarih adayları geçti": tarih aralığının ya da etkin tarih seçeneğinin sonuncusu 7 günden eskiyse organizatörlere bir kez; üyeye gitmez; yakın tarihli plana gitmez.
- api bu fonksiyonların hiçbirini çağıramaz; kayıt tablosunu (`trips.scheduled_notice`) worker da okuyamaz.
- Testler: `apps/api/test/notifications.int.test.ts` ("zamanlanmış bildirimler (NOT-J)", "plan yaşam döngüsü (NOT-J)"), `apps/api/test/unit/scheduled-notices.unit.test.ts` (2), `apps/api/test/worker.int.test.ts` (zamanlayıcılar), `packages/db/test/migrations.int.test.ts` ("zamanlanmış bildirimler (NOT-J)", yetki envanteri).

**Varsayım (NOT-J):**

- PRD §11'deki "Tarih geldi, hava uyarısı" satırı tek olay olarak okundu: başlangıçtan önceki günlerde eşik aşılırsa hava uyarısı. Hava uyarısı yokken ayrıca "plan yaklaşıyor" hatırlatması gönderilmiyor.
- Eşikler PRD'deki başlangıç değerleri (rüzgâr ≥ 50 km/sa, yağış olasılığı ≥ %70). Rüzgâr için ortalama saatlik rüzgâr kullanılıyor, hamle değil. Resmî meteorolojik uyarı kaynağı doğrulanmadı; kullanılmıyor (10-api B1.2).
- Uyarı yalnız karardaki tesis yayındayken ve tahmin önbellekteyse üretilir; iş dış servis çağırmaz (tahmini ön ısıtma işi tazeler). Tahmin yoksa o gün uyarı yok.
- Oylamanın son 24 saati yalnız en az 36 saat açık kalan oylamalar için; daha kısa oylamada açılış bildirimi yeter. Son tarih değişince hatırlatma yeniden gönderilmez.
- Tamamlanma ve "tarih adayları geçti" hatırlatmaları e-postayla gitmez (PRD §11 tablosunda satırları yok).
- Arşivden önce bildirim gönderilmiyor.

**Öneri (NOT-J):**

- Eşikler ve kontrol saati admin ayarı olsun (admin aşaması); şimdilik kodda sabit.
- Plan tamamlanınca, borç durumu açık kalan üyelere günlük özette hatırlatma eklensin.

**Açık soru (NOT-J):**

- Hava uyarısı olmasa da başlangıçtan bir gün önce "plan yarın başlıyor" hatırlatması gitsin mi?
- Tamamlanma hatırlatması e-postayla da gitsin mi?
- Resmî meteorolojik uyarı (MGM) için kullanım koşulları uygun bir kaynak var mı? Doğrulanamadı.

**Uygulama notu (16.12.2026, NOT-02):** E-posta bildirimleri ve günlük özet uygulandı. Kod: `apps/api/src/modules/notifications/notice-mailer.ts` (kutuya yazma), `notify-fanout.handler.ts` (anlık e-posta), `digest.handler.ts` (günlük özet), `templates.ts` (`trip_notice@1`, `daily_digest@1`). Yeni kuyruk ve zamanlama: `notification-digest`, her gün 19:00 (Europe/Istanbul). Veritabanı: migration `0037_notification_email.sql` (`notifications.notice_recipient_email`; worker'a özet okuması ve işlem iletisi ekleme). Yeni uç yok. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: MAIL-01 (bağlantı sabit `APP_PUBLIC_ORIGIN`'den; Host kullanılmaz), LOG-02 (adres yalnız fonksiyondan, kuyrukta kimlik; metin temizlenir), BUS-05 (tekil anahtar), AZ-02 (worker kimlik ve plan tablolarına doğrudan erişmez; gizli yük yazamaz).

| Bildirim türü | E-posta |
| --- | --- |
| `poll_opened`, `decision_locked`, `decision_reopened`, `rsvp_confirmation_requested`, `place_unpublished`, `place_relisted` | Hemen (`trip_notice`) |
| `member_joined`, `expense_added`, `expense_updated`, `expense_deleted` | Günlük özet (`daily_digest`; son 24 saat, okunmamışlar) |
| `poll_closed`, `transfer_*` | Yok (yalnız uygulama içi; PRD §11) |

**Doğrulanmış (testle):**

- Anlık e-posta yalnız doğrulanmış adrese gider: etkin hesabın doğrulanmış adresi ya da plandan ayrılmamış misafirin doğrulanmış adresi; askıdaki hesap, doğrulanmamış adres ve ayrılan misafir için yazılmaz. Kategori `transactional`; her e-posta için `email.queued` olayı. Konu "Oylama açıldı: İğneada kampı"; metin bildirim metni, plan bağlantısı (`/planlar/{tripId}`) ve "pazarlama iletisi değildir" notu.
- Harcama, katılım ve transfer anlık e-posta üretmez. Aynı olayın yeniden teslimi ikinci e-posta yazmaz.
- Günlük özet alıcı başına tek e-posta; plan başına satırlar; okunmuş bildirim girmez; aynı gün ikinci çalışma ikinci özet üretmez. Yük 4 KB sınırında kalır, sığmayan satırlar "N bildirim daha" diye sayılır.
- Şablon geçersiz yükü reddeder (bilinmeyen tür, biçimsiz kimlik, çok satırlı başlık). Satır sonu CRLF.
- Veritabanı: adres fonksiyonu yalnız worker'a açık; worker işlem iletisi ekler ama gizli yük (giriş kodu) yazamaz; özet için yalnız gereken bildirim sütunlarını okur.
- Testler: `apps/api/test/notifications.int.test.ts` ("e-posta (NOT-02)"), `apps/api/test/unit/notice-email.unit.test.ts` (2), `packages/db/test/migrations.int.test.ts` ("bildirim e-postası (NOT-02)", yetki envanteri).

**Varsayım (NOT-02):**

- Bildirim e-postaları işlem iletisidir (üyesi olunan plandaki gelişme); pazarlama değildir, İYS onayı gerektirmez. Bastırma listesi gönderimde uygulanır. [HUKUK-UZMAN]
- Plan bağlantısı `/planlar/{tripId}`; web plan sayfasının yolu web aşamasında bu adresle eşleşmeli.
- Kanal tercihi (`notifications.notification_preference`, e-postayı kapatma) bu dilimde yok; bütün bildirim e-postaları gönderilir.
- Özet saati 19:00; son 24 saatin okunmamış bildirimleri. Çalışma kaçarsa o günün özeti gönderilmez (bildirimler uygulamada kalır).
- Gerçek gönderim: iletiler kendi posta sunucumuzdan çıkar (Karar 26; yerel döngüde SMTP ya da aktarıcının `sendmail` komutu, Karar 28; 21.12.2026). Alan adı doğrulaması (SPF, DKIM, DMARC) ayrı bir altyapı adımıdır (53 §3; [infra/prod](../infra/prod/README.md)).

**Öneri (NOT-02):**

- Kanal tercihleri (e-postayı tür bazında kapatma) hesap ayarları diliminde eklensin; güvenlik ve giriş kodu e-postaları kapatılamaz.
- Her bildirim e-postasına tek tıkla "bu tür e-postaları kapat" bağlantısı (imzalı) tercihlerle birlikte gelsin.

**Açık soru (NOT-02):**

- Günlük özet hangi saatte gitsin; kullanıcı seçebilsin mi?
- Misafirin e-posta adresi yalnız doğrulama koduyla doğrulandığında mı kullanılmalı (şimdiki kural), yoksa katılımda verdiği adres de yeterli mi?

**Uygulama notu (16.12.2026, NOT-01):** Uygulama içi bildirim uygulandı: `listNotifications`, `markNotificationsRead` ve worker'da `notify-fanout` dağıtım işi. Kod: `apps/api/src/modules/notifications/inbox.ts`, `inbox.controller.ts` (api); `notify-fanout.handler.ts`, `notice-text.ts` (worker). Yeni olaylar: `member.joined` (davetle katılım), `poll.opened` (oylama açıldı). Olay → kuyruk tablosu (`platform/queues.ts`) plan, oylama, karar, tesis, harcama ve transfer olaylarını dağıtım işine yönlendirir; rölenin `data` çağrısı artık olay kimliğini de alır. Veritabanı: migration `0036_notifications.sql` (`notifications.notification`, alıcı fonksiyonları `trips.notice_*`, `ledger.notice_*`). Spec'te `Notification.type` kümesi genişledi (`rsvp_confirmation_requested`, `place_relisted`, `expense_updated`, `expense_deleted`, `transfer_cancelled`) ve uç açıklamaları kurallarla eşitlendi. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01 ve AZ-04 (kendi bildirimi; başkasınınki sessizce yok sayılır; satır politikası), BUS-04 (okundu bir kez), BUS-05 (alıcılar işin çalıştığı anda; olay + alıcı + tür tekil anahtarı), LOG-02 (kuyrukta yalnız kimlik; metinde IBAN ve e-posta temizlenir), İL-03 (dil kuralı).

| Olay | Bildirim türü | Alıcı |
| --- | --- | --- |
| `member.joined` | `member_joined` | Organizatör ve ortak organizatör (katılan hariç) |
| `poll.opened` | `poll_opened` | Planın etkin üyeleri (açan hariç) |
| `poll.closed` (üye ya da sistem) | `poll_closed` | Etkin üyeler (üye kapattıysa kapatan hariç); kararın kapattığı oylama bildirim üretmez |
| `trip.decided` | `decision_locked`; `rsvp_confirmation_requested` | Kilitleyen hariç herkes; seçilen tarihe "Olabilir" ya da "Uygun değil" demiş ve sonra RSVP göndermemiş üye (GRP-04 AC3) |
| `trip.reopened` | `decision_reopened` | Yeniden açan hariç herkes |
| `trip.place_unlisted` / `relisted` | `place_unpublished` / `place_relisted` | Organizatör ve ortak organizatör |
| `expense.added` / `updated` / `deleted` | `expense_*` | Bölüşüme dahil etkin üyeler (işlemi yapan hariç) |
| `transfer.marked_sent` / `cancelled` | `transfer_marked_sent` / `transfer_cancelled` | Alacaklı (birleştirme iptali sessiz) |
| `transfer.confirmed` / `disputed` | `transfer_confirmed` / `transfer_disputed` | Borçlu |
| `member.merge_requested` | `member_merge_requested` | Birleştirilecek iki kayıt (öneren hariç); yalnız bekleyen ve süresi geçmemiş öneri (0090) |

**Doğrulanmış (testle):**

- Katılım yalnız organizatöre; oylama açıldığında açan dışındaki üyelere; karar kilitlenince kilitleyen dışındaki herkese ve "Olabilir" diyen üyeye ayrıca teyit isteği; kararın kapattığı oylama ayrı bildirim üretmez. Harcama bölüşümdekilere (ekleyen hariç); "Gönderdim" alacaklıya, "Aldım" borçluya. Metinler: "Deniz harcama ekledi: Market (900,00 TL).", "Mert sana 300,00 TL gönderdiğini işaretledi. Aldıysan onayla.", "Karar kilitlendi: …, [TEST] Göl Kenarı Bungalov."
- Aynı olayın yeniden teslimi ikinci bildirim üretmez. Plandan çıkarılan üye sonraki olaylarda alıcı olmaz.
- Kutu: kullanıcı yalnız kendi bildirimlerini, misafir yalnız kendi üyeliğininkini görür; plan dışı kişi boş liste, kimliksiz 401. Yeni önce, imleçli; imleç başka filtreye ya da kişiye taşınmaz (422); biçimsiz filtre 422.
- Okundu: başkasının bildirimi sessizce yok sayılır; kimlik listesiyle ve bir ana kadar hepsi; gövde kuralları (boş liste, eksik `before`, biçimsiz zaman, karışık gövde) 422.
- Veritabanı: tek alıcı, bilinen tür, tek satır metin, okunmamış başlar; tekil anahtar; worker ekler ama okuyamaz, api ekleyemez; okundu bir kez ve sunucu saatiyle, başka alan değişmez; alıcı fonksiyonları api'ye kapalı, worker'a açık; kapsamlar (tüm üyeler, organizatörler), işlemi yapanın dışlanması, çıkarılan üye.
- Metinler: tarih ve tutar biçimi, kısaltma, IBAN ve e-posta temizliği, "öde", "bakiye", "cüzdan" yok.
- Testler: `apps/api/test/notifications.int.test.ts` (2), `apps/api/test/unit/notice-text.unit.test.ts` (3), `apps/api/test/unit/worker.unit.test.ts` (yeni rotalar), `packages/db/test/migrations.int.test.ts` ("bildirim (NOT-01)", yetki envanteri).

**Varsayım (NOT-01):**

- Kayıtlı üyenin bildirimi kullanıcı kimliğine yazılır (bütün planları bir kutuda); misafirinki üye kimliğine. Misafir sonradan hesaba bağlanırsa eski misafir bildirimleri kutusuna taşınmaz.
- Metin yazma anında sabitlenir (üye adı ya da tesis adı sonra değişse de eski bildirim aynı kalır).
- Bildirimler 90 gün sonra görünmez; satırları silen saklama işi NOT-J/saklama diliminde.
- `poll_closing_soon`, `weather_alert`, `trip_reminder` (NOT-J) ve `member_removed` türleri kümede var ama bu dilimde üretilmiyor. `member_merge_requested` 25.12.2026'dan beri üretilir (0090).
- Okunmamış sayısı için ayrı uç yok; istemci `unreadOnly=true&limit=1` ile varlığı denetleyebilir.

**Öneri (NOT-01):**

- NOT-02 (e-posta) aynı dağıtım işinden beslensin: alıcı hesaplaması ve tekil anahtar ortak, kanal tercihi (`notification_preference`) eklensin.
- Mobil push (NOT-03) bildirim satırı yazıldıktan sonra `push-send` işine bağlansın. **Uygulandı (NOT-03, 16.12.2026).**

**Açık soru (NOT-01):**

- Organizatör katılım bildirimlerini tek tek mi, günlük özet olarak mı almak ister? PRD e-postada günlük özet diyor; uygulama içinde şimdilik tek tek.

**Uygulama notu (25.12.2026, W-4; grup planı sitede):**

- Davet önizlemesini (`GET /v1/invites/{token}`) site sunucusu okur; ziyaretçinin çerezi iletilir, yanıt ortak ara belleğe girmez. `/j/{token}` sayfası `Referrer-Policy: no-referrer` ve `noindex` ile gelir; davet kodu dış siteye taşınmaz.
- Yazan istekler yanıt gelene kadar aynı `Idempotency-Key` ile yinelenir; 409 `version-conflict` gelince ekran güncel veriyi okur ve kişiye söyler.
- Hesapta ad yoksa plan açarken ve katılırken bir kez sorulur (`PATCH /v1/me`). E-posta adresi gruba gösterilmez.
- Takvim dosyası (`GET …/calendar.ics`) sayfada bağlantıdır; betikle çağrılmaz.
- Kullanıcıya görünen hata metinleri "sen" diliyle yazılır; kodlar (`code`) değişmedi.

**Uygulama notu (25.12.2026, W-3; tesis fotoğrafı):**

- **`getPlacePhoto`** (`GET /v1/photos/{mediaId}/{size}`, kimliksiz, `size` = `small` 640 ya da `large` 1600 piksel, WebP). İzin her istekte `catalog.v_published_media`'dan okunur: tesis yayında, dosya temiz ve hak kaydı varsa. Kanıt, taslak, kaldırılan fotoğraf, kapanan tesis, bilinmeyen boy ve eksik dosya aynı 404'ü alır (AZ-04, FIL-04). Asıl yükleme hiçbir uçtan siteye verilmez.
- `Cache-Control: public, max-age=300` ve güçlü ETag; yayından kalkan fotoğraf ara bellekte en çok beş dakika kalır.
- `MediaPublic.url` ve `thumbUrl` bu yolu taşır; tesis kartında, plan kartında ve tesis ayrıntısında aynı alanlar dolar. Eski arama ya da paylaşım kopyasındaki fotoğraf kalkmışsa ekran boş alan çizer.
- Boyları worker, fotoğraf temiz çıkınca üretir; eksik olanı `media-sweep` saatte bir yeniden sıraya koyar (bu özellikten önceki fotoğraflar, yedekten dönen depo). API'de `MEDIA_STORE_DIR` yoksa süreç başlar, fotoğraf gösterilmez (EXC-01).

**Uygulama notu (25.12.2026, RAD-10 ve W-9; migration 0091 ve 0092):**

- **`getRadarReach`** (`GET /v1/radar/searches/{searchId}/reach`): aramanın çıkış noktasından seçilen sürede araçla gidilebilen alan. Alan çıkış noktasını ele verdiği için yalnız aramayı hesabıyla yapan kişiye döner; başkası, misafir ve grup araması aynı 404 yanıtını alır. Rota servisi kapalıysa ya da süre sınırını aşarsa `routingStatus` `approximate` olur ve alan kuş uçuşu bir dairedir. Nokta H3 r8 hücresinin merkezidir; tam konum yoktur.
- **`getClientConfig`** iki alan daha döner: `searchIndex` (arama motorlarına açık mı; bayrak `web.search_index.enabled`) ve `siteOrigin` (kalıcı bağlantılar için sitenin adresi).

**Uygulama notu (25.12.2026, W-1 ve W-2):**

- **`getClientConfig`** (`GET /v1/client-config`, kimliksiz, `public, max-age=30`): ekranın neyi göstereceği (giriş sağlayıcıları, davet şartı, misafir araması ve sonuç sınırı, serbest metin, plan anlatımı, IBAN paylaşımı, aydınlatma metni sürümü). Yetki vermez; her uç kendi denetimini yapar. İstemci kimliği, sır ve iç adres yoktur.
- **`listPlaces` `q`** (2–60 karakter): tesis adında ve ilçede, Türkçe harf farkı gözetmeden arar. `%` ve `_` kaçırılır; imleç `q` değerine de bağlıdır.
- İstemciye giden uyarı metinleri "sen" diye yazılır (G-64).

**Uygulama notu (25.12.2026, RAD-11, RAD-12, WX-03, AI-05 ve AI-06; migration 0088):**

- **Sürpriz.** `getSurprisePlan` (`GET /v1/radar/searches/{searchId}/surprise`): aramanın skoru en az 70 olan planlarından biri, `exclude` ile gösterilenler elenir. Yetki arama ile aynı.
- **Kayıtlı arama.** `listRecentSearches` (`GET /v1/me/searches`), `listSavedSearches`, `createSavedSearch`, `deleteSavedSearch` (`/v1/me/saved-searches`). İstekten yalnız arama kimliği ve ad gelir; sorgu sunucudaki kayıttan kopyalanır. 21. kayıt 409. `DataExportDocument.savedSearches` eklendi.
- **Gökyüzü, hava kalitesi, deniz.** `getPlaceConditions` (`GET /v1/places/{placeId}/conditions`, kimliksiz). Güneş ve ay kendi hesabımızdır. Hava kalitesi, polen ve deniz Open-Meteo'dan gelir; üç saat taze, on iki saat bayat önbellek, iki servis için ayrı devre kesici. Yanıt gelmezse bölüm `unavailable`, istek yine 200.
- **Soru-cevap.** `askPlaceQuestion` (`POST /v1/places/{placeId}/questions`, kimliksiz): 30 konu, yalnız doğrulanmış alanlar. Dil modeli yok.
- **Rezervasyon metni.** `parseBookingText` (`POST /v1/trips/{tripId}/booking/parse`): taslak döner, yazmaz. Yetki `putTripBooking` ile aynı.
- **Panel.** `adminGetPlaceQuestions` (`GET /admin/v1/analytics/place-questions`, admin) ve talep raporunda `savedSearches`; A-16'da `air_quality` ve `marine` bağlantıları.
- **Doğrulanmış (testle, yerel):** `saved-searches.int` (3), `place-conditions.int` (4), `place-questions.int` (2), `decisions.int` (rezervasyon metni), `admin-operations.int` (rapor), `data-export.int`; birim testleri `sky`, `surroundings`, `booking-text`, `place-questions`; veritabanında 0088 testi.
- **Doğrulanmış (belge, 25.12.2026):** hava kalitesi en çok 7 gün, polen yalnız Avrupa'da ve mevsiminde 4 gün (https://open-meteo.com/en/docs/air-quality-api); deniz en çok 8 gün (https://open-meteo.com/en/docs/marine-weather-api).
- **Doğrulanamadı:** ticari planda bu iki servisin adresi (belge yalnız `customer-` önekini söylüyor) ve veri olmayan noktada yanıtın biçimi. Canlı servise istek atılmadı; testler taklit sunucuyla koştu.
- **Varsayım:** sürpriz eşiği 70 (PRD), 20 kayıt, yıldız gözlemi eşikleri, soru sınırı.
- **Yarım:** site ekranları (W-2, W-3, W-4). Rezervasyonun ekran görüntüsünden ya da PDF'ten okunması ve arama geçmişini elle silme yok.

**Uygulama notu (25.12.2026, WX-02 ve GRP-15; migration 0086):**

- **Doğa uyarıları.** `listPlaceNatureAlerts` (`GET /v1/places/{placeId}/nature-alerts`, kimliksiz, 5 dakika önbellek): yayındaki tesisin etkin uyarıları, önem sırasıyla en çok 20. Yayında olmayan tesis 404. `Trip.natureAlerts` kararın günleriyle çakışanlardır; Radar planında uyarı kodu `nature_alert`.
- **B planı önerisi.** `getBackupPlan` (`GET /v1/trips/{tripId}/backup-plan`, organizatörler): bozulanlar, eşiği aşan günler, doğa uyarıları ve en çok üç yer. Okuma hiçbir şeyi değiştirmez. Kararı kilitli olmayan planda 409.
- **B planı oylaması.** `openBackupPoll` (`POST /v1/trips/{tripId}/backup-poll`, organizatörler): karar kapanır, plan yeniden açılır, plan oylaması açılır; hepsi tek transaction. Bayat sürüm ve gezi günü başlamış plan 409. Aynı anda iki istekten biri kazanır. `trip.reopened` yazılmaz: üyeye yalnız `poll_opened` gider ve nedenini söyler.
- **Panel.** `adminListNatureAlerts`, `adminCreateNatureAlert`, `adminUpdateNatureAlert` (okuma: ops_editor, ops_verifier, admin; yazma: ops_editor, admin). Depremin yalnız durumu değişir.
- **Doğrulanmış (testle, yerel):** `backup-plans.int` (5), `admin-nature-alerts.int` (2), `notifications.int` (doğa uyarısı ve B planı bildirimi), `security-matrix.int`, `unit/nature-alerts.unit` (8); veritabanında 0086 testi. EMSC'nin yanıt biçimi canlı adresten bir kez okundu (25.12.2026); testler dışarı çıkmaz.
- **Varsayım:** deprem eşikleri (M4,5 / 5,5 / 6,5 → 50 / 100 / 200 km; 3 / 7 / 14 gün), B planı yarıçapı 200 km, varsayılan oylama süresi 24 saat.
- **Yarım:** site ekranları (tesis sayfasında uyarı W-3, planda B planı W-4). Yangın riski otomatik değil: EFFIS nokta sorgusu değer döndürmüyor.

**Uygulama notu (25.12.2026, RAD-13 ve GRP-16; migration 0085):**

- **Uzun hafta sonları.** `listLongWeekends` (`GET /v1/calendar/long-weekends`, kimliksiz, 5 dakika önbellek): 13 ay içindeki dönemler; süre, izin günü, yarım gün ve tatil adları. Tatil kaydının kaynağı yanıtta yok.
- **Bayram fiyatı.** Hafta içine denk gelen tatilin ve ona bitişik tam tatil günlerinin gecesine `holiday` gözlemi, yoksa `weekend` gözlemi yazılır. Radar ve grup maliyeti aynı fonksiyonu kullanır.
- **Rezervasyon.** `Trip.booking` ve `putTripBooking` (`PUT /v1/trips/{tripId}/booking`): durum, kaporanın ve ücretsiz iptalin son günü. Yazma organizatörler ve rezervasyon sorumlusu; başka üye 403. Sürüm uyuşmazsa 409. `Place.bookingPolicy` yayındaki tesisin kuralını döner.
- **Panel.** `adminListHolidays`, `adminCreateHoliday`, `adminUpdateHoliday` (okuma: ops_editor, ops_verifier, admin; yazma: ops_editor, admin). Takvimde olmayan gün (30 Şubat) 422.
- **Doğrulanmış (testle, yerel):** `admin-holidays.int` (2), `decisions.int` ve `notifications.int` (rezervasyon ve hatırlatma), `security-matrix.int`, `unit/holidays.unit` (6), `unit/radar-engine.unit`, `unit/parse-mapping.unit`; veritabanında 0085 testi; AI eval 40/40.
- **Varsayım:** hatırlatma son güne en çok iki gün kala, saat 09.05'te; öneride en az üç tam gün ve en çok bir izin günü.
- **Yarım:** site ekranları (ana sayfada uzun hafta sonu önerisi, planda rezervasyon kartı) W-2 ve W-4'te. Uzun hafta sonu bildirimi bilerek yok: onay ve İYS kaydı ister **[HUKUK-UZMAN]**.

**Uygulama notu (25.12.2026, LED-06 ve LED-07; migration 0083):**

- **Çok ödeyen.** `ExpenseInput` ve `ExpensePatch`'te ya `payerMemberId` (tamamını öder) ya da `payers[]` (üye ve tutar; en çok 30) verilir; ikisi birlikte ya da hiçbiri 422. `Expense.payers` her zaman döner, çok ödeyen önce; `payerMemberId` ilk sıradakidir. Eski istemci değişmeden çalışır.
- **Borç bağlantısı, üyelik uçları.** `listSettlementLinks`, `createSettlementLink`, `revokeSettlementLink`. Adres yalnız oluşturma yanıtında döner: `/borc#<token>`. Token `#` sonrasındadır; sunucu kaydına, `Referer` başlığına ve önizleme botuna gitmez.
- **Kimliksiz uçlar.** `viewSettlementLink`, `createSettlementLinkTransfer`, `actOnSettlementLinkTransfer`; token gövdede. Oturum yok sayılır, yabancı kaynak 403. Yanıtta yalnız bağlantının üyesine ait bilgi var.
- **BUS-01.** Bağlantıyı açanın gönderdiği transfer o bağlantıdan onaylanmaz (403; `confirmBlocked` ekrana önceden söyler) ve güvenlik olayı yazılır.
- **Tek yanıt.** Bilinmeyen, kapatılmış, süresi geçmiş bağlantı, ayrılmış üye ya da açan, silinmiş plan, askıdaki hesap ve kapalı özellik aynı 404.
- **Bayrak:** `ledger.settlement_link.enabled` açık başlar; okunamazsa kapalı sayılır. Panel A-10'dan kapatılınca açık bağlantılar da durur.
- **Doğrulanmış (testle, yerel):** `apps/api/test/settlement-links.int.test.ts` (6), `expenses.int.test.ts` (çok ödeyen), `unit/ledger-payers.unit.test.ts` (3), `unit/ledger-csv.unit.test.ts`, `security-matrix.int.test.ts`; veritabanında 0083 testi.
- **Varsayım:** 14 gün, üye başına 5 bağlantı, IP başına 10 dakikada 60 ve bağlantı başına saatte 120 istek. Organizatörlükten düşen kişinin açtığı bağlantı süresi bitene ya da kapatılana kadar çalışır.
- **Yarım:** site ekranları (masraf formunda çok ödeyen, `/borc` sayfası) W-5'te.

**Uygulama notu (16.12.2026, LED-05, AC1):** Defterin CSV dışa aktarımı uygulandı: `createLedgerExport` (`POST /v1/trips/{tripId}/ledger-exports`) ve `downloadLedgerExport` (`GET /v1/ledger-exports/{exportToken}`). Spec'e iki uç, `LedgerExportLink` şeması ve `ExportToken` parametresi eklendi; sınır listesine `ledger_exports` eklendi. Kod: `apps/api/src/modules/ledger/exports.ts`, `exports.controller.ts`, `csv.ts`. Veritabanı: migration `0035_ledger_export.sql`. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01 (yalnız organizatör ve ortak organizatör), AZ-03 (tek kullanımlık, süreli bağlantı; aynı 404), DAT-02 ve FIL-04 (imzalı bağlantı, `attachment`, `no-store`, `no-referrer`), INP-03 (CSV formül enjeksiyonu), LOG-01 (istek ve indirme güvenlik olayı), LOG-02 (token yalnız özetiyle saklanır).

**Doğrulanmış (testle):**

- Bağlantıyı yalnız organizatör ve ortak organizatör ister; üye ve misafir 403, plan dışı 404, kimliksiz 401. Bağlantı 15 dakika geçerli; iptal edilen planda da istenir.
- İndirme kimliksizdir: `text/csv; charset=utf-8`, `attachment; filename="defter-YYYY-AA-GG.csv"`, `no-store`, `no-referrer`. İkinci indirme, bilinmeyen, biçimsiz ve süresi geçmiş bağlantı aynı 404. İsteyen indirme anında organizatörlükten düşmüşse 404.
- Dosya: `;` ayırıcı, `,` ondalık, UTF-8 BOM, CRLF. Satırlar tarih sırasıyla harcamalar ve onaylı transferler; üye sütunları satırın üyenin net durumuna etkisi; son satır üye başına toplam net ve borç durumuyla aynı.
- IBAN ve transfer notu yok; açıklamadaki IBAN temizlenir, e-posta maskelenir; `=`, `+`, `-`, `@` ile başlayan metin hücresinin önüne `'` eklenir. Aynı adlı üyeler `(2)` ile ayrılır; ayrılan üye "Ayrılan üye".
- Plan başına en çok 10 geçerli bağlantı (409 `ledger_exports`). İstek ve indirme güvenlik olayı olarak kaydedilir; olayda token yok.
- Veritabanı: yalnız organizatörler kendi adına ekler; `app_api` tabloyu okuyamaz; token tek seferde tüketilir (ikinci çağrı boş); süre ve tüketim zamanı sunucuda, uzatılamaz; organizatörlüğü düşen isteyenin bağlantısı tüketilir ama boş döner; 10 sınırı.
- Testler: `apps/api/test/exports.int.test.ts` (2), `apps/api/test/unit/ledger-csv.unit.test.ts` (3), `packages/db/test/migrations.int.test.ts` ("defter CSV bağlantısı (LED-05)", yetki envanteri).

**Varsayım (LED-05):**

- "Yalnız organizatör" PRD §6.2'deki "başkasının harcamasını yönetebilen" rollerle eşlendi: organizatör ve ortak organizatör.
- Dosya kuyrukta üretilip saklanmaz (40 §12.2 `csv-export` planından sapma): nesne deposu yok ve bir planın defteri küçüktür (en çok 500 harcama ve 500 transfer). Dosya indirme anında, isteyenin aktör bağlamıyla ve satır politikası altında üretilir; bağlantı dosyanın kendisi değil, o anki defterin yetkisidir.
- Biçim Türkçe Excel'e göre seçildi (`;`, `,`, BOM). Tutarlar TL, binlik ayırıcı yok.
- Satır kapsamı: silinmiş harcamalar ve açık ya da itiraz edilmiş transferler dosyaya girmez.

**Öneri (LED-05):**

- Dosya deposu geldi (ADM-03, 24.12.2026); büyük planlar için kuyrukta üretim ve saklama düşünülebilir; şimdiki boyutta gerekmiyor.
- Süresi geçmiş ve tüketilmiş bağlantı satırları saklama işiyle (`retention-purge`) silinsin.

**Açık soru (LED-05):**

- Dosyada üyelerin görünen adları yer alıyor; dosya grup dışına iletilirse bu kişisel veri paylaşımı sayılır mı, indirme ekranında uyarı gerekir mi? [HUKUK-UZMAN]

**Uygulama notu (16.12.2026, LED-04, AC1–AC5):** IBAN paylaşımı uygulandı: `getPayoutInfo`, `putPayoutInfo`, `deletePayoutInfo`, `getMemberPayoutInfo`; hesaplaşmada `payoutInfoAvailable`. Kod: `apps/api/src/modules/ledger/payouts.ts`, `payouts.controller.ts`; `settlement.ts` (`owes`, IBAN varlığı). Hassas işlem için yeniden doğrulama: `identity.session.authenticated_at` (kod ile girişte yenilenir, oturum döndürmede taşınır), `Principal.authenticatedAt`, `platform/access.ts` `requireRecentAuth` (10 dakika; 401 `reauth-required`). Veritabanı: migration `0034_payout_info.sql`. Yeni sır: `PAYOUT_KEK` ve `PAYOUT_KEK_VERSION` (başka sırla aynı olamaz). Bayrak `ledger.payout_info.enabled` kapalı başlar (S-04). Spec'te dört uca 404 ve kurallar eklendi. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: KEY-01 ve KEY-02 (zarf şifreleme, amaçla ayrılmış KEK, satıra bağlı ilişkili veri), AZ-04 (yalnız borçlu, aynı 404), AZ-02 (satır politikası: kendisi ve aynı plandaki üyeler), LOG-01 (her deneme güvenlik olayı), LOG-02 (IBAN olayda, logda ve yanıtta maskeli), AUT-05 (yeniden doğrulama), INP-01 (biçim ve mod-97).

**Doğrulanmış (testle):**

- Bayrak kapalıyken dört uç 404 ve hesaplaşmada `payoutInfoAvailable` hep false.
- Kaydetme: mod-97 hatası 422 `/iban` `invariant`; küçük harf, boşluklu, uzun ve TR dışı IBAN ile fazladan alan 422. Misafir ve kimliksiz 401; son 10 dakikada girişi olmayan oturum 401 `reauth-required`. Yanıt ve okuma yalnız maskeli (`TR** **** **** **** **** **13 26`, son 4 hane). Veritabanında düz IBAN yok. Yeniden kaydetme yerine geçer (sürüm artar). Silme 204, sonra 404; kayıt yokken de 204.
- Gösterme: yalnız alacaklıya borcu olan üye (kayıtlı üye ve misafir) tam IBAN'ı ve 4'lü gruplu hâlini alır. Alacaklının kendisi, borcu olmayanın IBAN'ı, plan dışı kişi ve olmayan üye aynı 404; kimliksiz 401. "Gönderdim" açıkken görülür; alacaklı onaylayıp borç kapanınca 404. Alacaklı IBAN'ı silince anında 404.
- Her gösterme denemesi güvenlik olayı (izin ya da ret; ret nedeni sabit kod: `not_creditor`, `no_payout_info`, `not_debtor`); olaylarda IBAN yok. Plan dışı istek üyelik kapısında düşer.
- Hesaplaşmada `payoutInfoAvailable` yalnız isteyenin borçlu olduğu öneride ve alacaklı IBAN paylaştıysa true; alacaklının kendi görünümünde false.
- mod-97, maske ve biçim; yeniden doğrulama penceresi (10 dakika sınırı); yapılandırma (`PAYOUT_KEK` yok, başka sırla aynı ya da sürüm 0 ise başlamaz).
- Veritabanı: yalnız sahibi ekler, değiştirir ve siler; okuma kendisi ve aynı plandaki etkin üyeler (misafir dahil), plan dışı göremez; üye plandan çıkınca görünmez. Şifreli metin ve sarılmış anahtar boyu, son 4 hane biçimi, sürüm adımı, sahip değişmez. Bayrak kapalı başlar. Oturumun doğrulama anı açılıştan sonra olamaz.
- Testler: `apps/api/test/payouts.int.test.ts` (3), `apps/api/test/unit/payout.unit.test.ts` (3), `apps/api/test/unit/platform.unit.test.ts` (yapılandırma), `packages/db/test/migrations.int.test.ts` ("IBAN (LED-04)", yetki envanteri).

**Varsayım (LED-04):**

- KMS seçilene kadar KEK, sır yöneticisindeki `PAYOUT_KEK`ten HKDF ile türetilir (e-posta kutusuyla aynı desen; 41 §13.1). `kek_key_id = app-hkdf`; KMS'e geçişte yeniden sarmalama işi gerekecek.
- Tek KEK sürümü: sürüm değişince eski satırlar açılmaz (fail-closed); döndürme işi ayrı dilimde.
- "Borçlu" tanımı: hesaplaşma önerisinde istekten alacaklıya transfer ya da istekten alacaklıya açık transfer. Öneri değişince (yeni harcama) erişim de değişir.
- Satır politikası okumayı aynı plandaki üyelere açar; "yalnız borçlu" kuralı ve şifre çözme uygulamadadır. Şifreli metin anahtar olmadan işe yaramaz.
- Yeniden doğrulama penceresi yalnız kod ile giriş anını sayar; misafir üyeliğini bağlarken yapılan oturum döndürme pencereyi yenilemez.
- Silme kesin silmedir (veri en aza indirme); güvenlik olayında yalnız "silindi" kaydı kalır.

**Öneri (LED-04):**

- Bayrak S-04 hukuk görüşü gelince panelden (A-10, ADM-09) açılsın; açılmadan önce arayüz metinleri ("öde" yok, yalnız "kopyala") gözden geçirilsin.
- KEK döndürme ve KMS'e geçiş işi sertleştirme dilimine eklensin (KEY-03).

**Açık soru (LED-04):**

- IBAN gösterimi 6493 sayılı Kanun md. 12(1)(g) "hesap bilgisi hizmeti" ya da md. 28(2) kapsamında değerlendirilir mi? Bayrak bu görüşe kadar kapalı. [HUKUK-UZMAN]
- Alacaklıya "IBAN'ınız şu üyeye gösterildi" bildirimi gitsin mi? Güvenlik olayı tutuluyor; kullanıcıya bildirim NOT-01'de karar verilecek.

**Uygulama notu (16.12.2026, LED-03, AC1–AC3):** "Gönderdim / Aldım / Almadım" işareti uygulandı: `createTransfer`, `confirmTransfer`, `disputeTransfer`, `cancelTransfer`, `remarkTransferSent`. Borç durumu (`getSettlement`) artık onaylı transferleri net duruma katar ve transfer listesini döner. Kod: `apps/api/src/modules/ledger/transfers.ts`, `transfers.controller.ts`; `settlement.ts` güncellendi. Veritabanı: migration `0033_ledger_transfer.sql` (`ledger.transfer`). Spec'te `MemberBalance.sentKurus` ve `receivedKurus` eklendi, net tanımı ve uç açıklamaları kurallarla eşitlendi, sınır listesine `transfers` ve `transfer_marks` eklendi. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01 ve AZ-04 (taraf koşulu, başka planın transferi 404, satır politikası ve tetikleyicide taraf denetimi), BUS-01 (geçiş tablosu iki yerde), BUS-02 (sürüm, zorunlu Idempotency-Key), API-02 (gönderen gövdeden alınmaz), WEB-01 (not düz metin), RES-01 (20 yeniden işaretleme, 500 transfer), İL-03 (platform para tutmaz ve aktarmaz).

**Doğrulanmış (testle):**

- Borçlu "Gönderdim" ile açar; gönderen isteyendir (gövdede gönderen alanı 422). Aynı anahtarla tekrar aynı yanıt. Açık transfer net durumu ve öneriyi değiştirmez; listede görünür.
- "Aldım" yalnız alacaklıda (borçlu ve üçüncü kişi 403); eski sürüm 409 `version-conflict` ve güncel transfer. Onaydan sonra borçlunun neti sıfıra çıkar (`sentKurus`), alacaklının alacağı düşer (`receivedKurus`); öneri yalnız kalan borcu gösterir.
- "Almadım" alacaklıda; itirazdan onaya geçiş yok (409); yeniden işaretleme yalnız borçluda ve yalnız itirazdan sonra; geri alma yalnız borçluda (`marked_sent` ya da `disputed`). Onaylı ve iptal edilmiş transfer son durumdur (409 `invalid-state`). İptal edilen transfer listeden çıkar.
- Notu olan işlem son notu yazar, notsuz işlem korur; not düz metin ve tek satır (çok satırlı ya da 200 karakteri aşan 422).
- Kendine transfer 422 `invariant`, plan dışı alıcı 422 `reference_not_found`; tutar 1–1.000.000 TL; anahtarsız 400. Başka planın ya da olmayan transfer aynı 404; plana üye olmayan 404, kimliksiz 401. İptal edilen planda işaret ve geçiş 409, okuma serbest.
- Yeniden işaretleme en çok 20 kez (409 `transfer_marks`); plan başına 500 iptal edilmemiş transfer (409 `transfers`).
- Olaylar `transfer.marked_sent` (açma ve yeniden işaretleme), `transfer.confirmed`, `transfer.disputed`, `transfer.cancelled` (`cancelReason`); yükte tutar ve not yok.
- Veritabanı: geçiş çifti tetikleyicide; onay ve itiraz yalnız alacaklının, yeniden işaretleme ve geri alma yalnız borçlunun aktör bağlamıyla; zamanlar ve sayaç sunucuda; tutar, para birimi ve taraflar değişmez; api silemez ve geçersizleştiremez; plan dışı kişi görmez ve yazamaz. Misafir birleştirmesinde iki ucu kaynak ve hedef olan açık transfer `member_merged` ile iptal, onaylı olan geçersiz (borç durumundan çıkar); diğer transferler hedefe geçer.
- Testler: `apps/api/test/transfers.int.test.ts` (3), `apps/api/test/unit/transfer-rules.unit.test.ts` (2), `apps/api/test/settlement.int.test.ts` (net tanımı), `packages/db/test/migrations.int.test.ts` ("transfer (LED-03)", yetki envanteri).

**Varsayım (LED-03):**

- Transfer tutarı öneriyle sınırlı değildir: kısmi ödeme ya da fazla ödeme olabilir; net durum buna göre değişir.
- Tek bir `note` alanı son işlemin notunu taşır (borçlunun "gönderdim" açıklaması ya da alacaklının "almadım" gerekçesi). Önceki notlar saklanmaz.
- AC4 (arşivlemede açık transfer uyarısı): arşivleme `trips` modülünde ve `trips` defteri bilmez (40 §4.2). İstemci arşiv onayından önce `getSettlement.transfers` içindeki `marked_sent` ve `disputed` kayıtlarını sayarak uyarıyı gösterir; arşiv engellenmez.
- Transfer listesi ayrı bir uç değil, borç durumunun parçasıdır.

**Öneri (LED-03):**

- Bildirim dilimi (NOT-01) olayları taraflara dağıtsın: "Gönderdim" alacaklıya, "Aldım" ve geri alma borçluya ve alacaklıya, "Almadım" borçluya.
- Arayüz AC2 metnini ("Transfer kendi bankan üzerinden yapılır; [marka] para tutmaz ve aktarmaz.") işaret ekranında da göstersin; `getSettlement.notice` aynı metni taşır.

**Açık soru (LED-03):**

- Alacaklı uzun süre yanıt vermezse (ör. 7 gün) hatırlatma gitsin mi? Bildirim diliminde.
- Transfer notlarının saklama süresi harcama kayıtlarıyla birlikte belirlenecek (LED-01 açık sorusu). [HUKUK-UZMAN]

**Uygulama notu (16.12.2026, LED-02, AC1–AC3):** Borç durumu ve hesaplaşma önerisi uygulandı: `getSettlement`. Kod: `apps/api/src/modules/ledger/settlement.ts`, `settlement.controller.ts`, `settle.ts` (açgözlü eşleştirme). Veritabanı değişikliği yok: net durum okuma anında, silinmemiş harcamalardan ve paylardan hesaplanır (41 §3.7 `v_member_net` tanımıyla aynı sorgu, görünüm oluşturulmadı). Spec'te uç açıklaması kurallarla eşitlendi. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01 (rol kapısı, plana üye olmayana 404), API-02 (yalnız ad, tutarlar ve üye kimliği; e-posta, hesap kimliği ve IBAN yok), INP-01 (kapalı sorgu listesi).

**Doğrulanmış (testle):**

- 31 §12.7–12.8 örneği API üzerinden uçtan uca: 11 üye, 7 harcama (eşit, paylı 3:1, alt küme, tutar bazlı; tutar bazlıda ilk deneme 422), silinen mükerrer kahvaltı hesaba girmez. Net durumlar tablodakiyle kuruşu kuruşuna aynı; Σ ödenen = Σ pay = 5.087.060 kuruş; öneri T01–T10 sırasıyla aynı 10 transfer.
- AC1: her yanıtta Σ net = 0 ve net = ödediği − payı. AC2: en çok N−1 transfer, tutarlar kuruş, borçludan alacaklıya, transferlerden sonra herkes sıfır (300 rastgele durumda özellik testi); eşitlikte küçük üye kimliği önce. Σ net ≠ 0 girdisinde öneri üretilmez (hata).
- AC3 / İL-03: yanıtta "bakiye", "cüzdan", "öde" yok; `notice` "Transfer kendi bankan üzerinden yapılır; platform para tutmaz ve aktarmaz."
- Boş defterde etkin üyeler sıfır netle, öneri yok. Plandan çıkarılan üyenin alacağı "Ayrılan üye" adıyla kalır ve öneriye girer. Misafir dahil her üye görür; plana üye olmayan 404, kimliksiz 401, bilinmeyen sorgu parametresi 422; iptal edilen planda da okunur.
- Testler: `apps/api/test/settlement.int.test.ts` (2), `apps/api/test/unit/settle.unit.test.ts` (3).

**Varsayım (LED-02):**

- Satırlar planın etkin üyeleri ve ödediği ya da payı olan ayrılmış üyelerdir; sıra net büyükten küçüğe (alacaklılar önce), eşitlikte üye kimliği.
- İşaretlenmiş transferler (LED-03) gelene kadar `transfers` boştur ve öneri yalnız harcamalardan hesaplanır. LED-03'te onaylanan transfer net durumdan düşecek, öneri kalan borç için yeniden hesaplanacak (31 J-19).
- IBAN paylaşımı (LED-04) gelene kadar `payoutInfoAvailable` false.
- Öneri saklanmaz; her okumada yeniden hesaplanır. Yeni harcama öneriyi değiştirir.
- "Platform" sözcüğü marka adı seçilene kadar yer tutucudur (PRD LED-03 AC2'de "[marka]").

**Öneri (LED-02):**

- İkincil ölçüt (AC2, C): kişi başı en çok transfer sayısını azaltan bir son adım (31 J-19: örnekte Burcu 4 transfer, biri 59,18 TL). Transfer sayısını artırmadan yapılabildiğinde uygulanmalı; ayrı küçük dilim.
- İstemci "X, Y'ye 450 TL gönderecek" cümlesini kuruştan TL'ye yalnız gösterimde çevirsin; hesap kuruşta kalır.

**Açık soru (LED-02):**

- Ayrılan üyenin alacağı ya da borcu kime gösterilsin: hesaplaşma ekranında herkese mi, yalnız organizatöre mi? Şimdilik herkese, "Ayrılan üye" adıyla.
- Kalan borç çok küçükse (ör. 1 TL altı) öneriden çıkarılsın mı? Şimdilik hayır: kuruş hassasiyeti ve Σ net = 0 korunur.

**Uygulama notu (16.12.2026, LED-01, AC1–AC7):** Masraf defterinin ilk dilimi uygulandı: `listExpenses`, `createExpense`, `updateExpense`, `deleteExpense`. Yeni `ledger` modülü (`apps/api/src/modules/ledger/`: `expenses.ts`, `expenses.controller.ts`, `split.ts`) plan kapsamını, rol ve durum kapısını `trips` modülünün açık giriş noktasından kullanır (ledger → trips; 40 §4.2). Veritabanı: migration `0032_ledger_expense.sql` (yeni `ledger` şeması: `expense`, `expense_share`, `expense_revision`). Spec'e `Expense.possibleDuplicate` eklendi (AC7); `ExpenseShare.weight` yanıtta 1000'e kadar (birleştirme); sınır listesine `expenses` eklendi; uç açıklamaları kurallarla eşitlendi. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01 ve AZ-04 (rol kapısı, nesne koşulu, başka planın üyesi 422, satır politikası), BUS-01 ve BUS-02 (sürüm, 409 ve güncel harcama; zorunlu Idempotency-Key), INP-01 (kapalı şema, NFC, tek satır açıklama, yön karakteri yok, tarih aralığı), WEB-01 (açıklama düz metin), WEB-03 (CSRF), RES-01 (500 harcama, `expense` hız sınıfı), LOG-02 (olay yükünde tutar, açıklama ve üye kimliği yok).

**Doğrulanmış (testle):**

- Eşit bölüşüm: taban ⌊tutar/n⌋; kalan kuruş üye kimliği artan sırasıyla birer (1000 kuruş üç kişiye 334/333/333). Paylı: taban ⌊tutar×pay/Σpay⌋, aynı kalan kuralı (1001 kuruş 2:1:1 → 501/250/250). Tutar bazlı: toplam tutara eşit değilse 422 `/shares` `shares_sum_mismatch`; 0 kuruşluk pay geçerli. Girdi sırası sonucu değiştirmez.
- Bölüşüm tipine ait olmayan alan, eksik pay ya da tutar, aynı üyenin iki kez yer alması, başka planın üyesi (paydaş ya da ödeyen), çok satırlı ya da yön karakterli açıklama, geçersiz ya da 2000'den eski tarih, fazladan alan, sıfır ya da 1.000.000 TL'yi aşan tutar, bilinmeyen kategori ve TRY dışı para birimi 422.
- Aynı `Idempotency-Key` ile tekrar yeni kayıt açmaz, aynı yanıtı `Idempotent-Replayed: true` ile döner; anahtarsız ekleme 400 `idempotency-key-missing`.
- Misafir dahil her üye ekler. Düzenleme ve silme ekleyene ve organizatöre; başkası 403. Eski sürüm 409 `version-conflict` ve güncel harcama; değer aynıysa sürüm artmaz. Tutar değişince paylar mevcut üyelerle yeniden hesaplanır; paylıya geçişte pay, tutar bazlıda tutar değişirse paylar istenir (422).
- AC5: her ekleme, düzenleme ve silmenin kaydı (sıra numarası = sürüm, kim, önceki ve sonraki değer) yazılır; api kaydı okuyamaz. Silme yumuşak ve kesin: liste dışında kalır, `includeDeleted=true` ile "silindi" görünür; silinmiş harcamayı düzenleme ya da yeniden silme 404. Olaylar `expense.added`, `expense.updated` (sürümle), `expense.deleted`; yük yalnız kimlik.
- Plandan çıkarılan üyenin payı olan harcama başka alan düzenlenirken engel olmaz (pay yeniden hesapta kalır); çıkarılan üye yeni paydaş olarak eklenemez (422).
- AC7: aynı gün, tutar ve kategoride ikinci harcama engellenmez; ikisi de `possibleDuplicate: true`.
- Liste: yeni harcama tarihi önce, imleçli; imleç plana, filtreye ve isteyen üyeye bağlı (başkası ya da başka filtre 422). Plana üye olmayan 404, kimliksiz 401. İptal edilen planda yazma 409 `invalid-state`, okuma 200. 500 etkin harcamadan sonra 409 `resource-limit-reached` (`limit=expenses`).
- Veritabanı: paylar toplamı tutara eşit değilse, pay yoksa ya da `weight` bölüşüm tipine uymazsa commit olmaz (ertelenmiş kısıt); kaydı olmayan sürüm commit olmaz; kayıt numarası harcamanın sürümüyle aynı olmalı. Satır politikası: başkası adına ekleme yok, üye başkasının harcamasını ve payını değiştiremez, plan dışı kişi görmez. Kimlik, para birimi ve ekleyen değişmez; silme kesin ve sunucu saatinde; sürüm birer. Misafir birleştirmesinde ödeyen, ekleyen ve pay hedefe geçer, iki pay aynı bölüşümdeyse toplanır ve `merge` kaydı yazılır. Eşzamanlı eklemede de 500 sınırı.
- Testler: `apps/api/test/expenses.int.test.ts` (3), `apps/api/test/unit/expense-split.unit.test.ts` (4), `packages/db/test/migrations.int.test.ts` ("masraf defteri (LED-01)", yetki envanteri, fonksiyon yetkileri).

**Varsayım (LED-01):**

- Ödeyen planın herhangi bir etkin üyesi olabilir: başkasının ödediği harcamayı bir üye girebilir (ör. organizatör kaparoyu girer).
- Harcama tarihi 2000'den önce ve bugünden bir yıldan ileride olamaz (ön ödeme planı için ileri tarih serbest).
- Plan başına 500 etkin harcama: 12 kişilik hafta sonu planı için bol (RES-01); silinen sayılmaz.
- Bölüşüm tipine ait olmayan alan sessizce atılmaz, reddedilir: istemcinin gönderdiği değerin yok sayılması yanıltıcı olur.
- Olası mükerrer işareti okuma anında hesaplanır ve ilk girilen harcamayı da işaretler; istemci "Olası mükerrer kayıt" uyarısını yalnız ekleme sonrası göstermek isterse yeni yanıttaki alanı kullanır.
- Birleştirmede aynı kişinin iki payı toplanır; eşit bölüşümde bu kişi iki pay ödemiş olur. Sonraki tutar düzenlemesinde paylar kalan üye sayısına göre yeniden eşit bölünür.
- Değişiklik kaydı yalnız admin ve destek süreci içindir; kullanıcıya geçmiş ekranı bu dilimde yok.

**Öneri (LED-01):**

- Bildirim dilimi (NOT-01) `expense.updated` ve `expense.deleted` olaylarını bölüşüme dahil üyelere uygulama içi bildirim olarak dağıtsın (AC5'in bildirim parçası).
- Borç durumu (LED-02) aynı tablolardan hesaplanır; Σ net = 0 §4.4 kısıtının sonucudur (41 §4.5). (16.12.2026'da uygulandı: `getSettlement`.)
- İstemci "Olası mükerrer kayıt" uyarısını kaydı engellemeden, düzenleme ve silme kısayoluyla göstersin.

**Açık soru (LED-01):**

- Değişiklik kaydı ve silinmiş harcamalar ne kadar saklanacak? Plan arşivlendikten sonra harcama verisinin saklama süresi KVKK saklama politikasına bağlanmalı. [HUKUK-UZMAN]
- Plan üyeleri harcama geçmişini ("kim neyi değiştirdi") görebilsin mi? Şimdilik yalnız destek süreci.
- Organizatörün başka üyelerin harcamasını düzenleyebilmesi PRD §6.2'den geliyor; ekleyene bildirim zorunlu olsun mu?

**Uygulama notu (15.12.2026, koltuk özeti, GRP-04 AC4):** Plan sayfasındaki "araç ve boş koltuk özeti" sunucu alanı oldu: `Trip.seatSummary` (`cars`, `freeSeats`, `withoutCar`, `seatGap`). Her `Trip` yanıtında (okuma, oluşturma, düzenleme, durum, karar) okuma anında sayılır. Kod: `apps/api/src/modules/trips/trips.ts` (`seatSummary`, `tripView`). Veritabanı değişikliği yok: `car_seats` sütunu `app_api`'ye zaten açık (D-04 sütun listesi). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: API-02 (yalnız sayılar; kim kimin aracında yok), AZ-01 (plan okuma kapısı aynı).

**Doğrulanmış (testle):**

- Yalnız "Geliyorum" diyen etkin üyeler (misafir dahil) sayılır; "Belki" diyenin aracı girmez.
- `cars`: araç bildiren üye sayısı (0 boş koltuklu dolu araç da sayılır); `freeSeats`: boş koltuk toplamı; `withoutCar`: araç bildirmeyen; `seatGap`: `max(0, withoutCar − freeSeats)`.
- Organizatör, üye ve misafir aynı özeti görür; plandan çıkarılan üyenin aracı düşer. Yanıt şemaya uyar.
- Testler: `apps/api/test/trip-members.int.test.ts` ("koltuk özeti", 1), `apps/api/test/unit/seat-summary.unit.test.ts` (1).

**Varsayım (koltuk özeti):**

- `carSeats` sürücü dışındaki boş koltuktur (GRP-04 notu); sürücü kendi aracında sayılır, açığa girmez.
- Araçsız gelen herkes koltuk arıyor sayılır; toplu taşımayla gelecek olanı ayırmıyoruz. İstemci açığı "koltuk bulamayabilir" diye gösterir, kesin eksik diye değil.
- Evcil hayvanın koltuk kapladığı hesaba katılmaz.

**Öneri (koltuk özeti):**

- İstemci açık sıfırdan büyükse "X kişi için koltuk yok: ek araç ya da toplu taşıma" uyarısını göstersin; araç eşleştirme (31 J-29) Could olarak kalır.

**Açık soru (koltuk özeti):**

- "Belki" diyenlerin araçları ayrı bir "olası" sayıyla gösterilsin mi? Şimdilik yalnız "Geliyorum".

**Uygulama notu (15.12.2026, GRP-13, AC1):** Takvime ekle uygulandı: `getTripCalendar` (`GET /v1/trips/{tripId}/calendar.ics`). Kod: `apps/api/src/modules/trips/calendar.ts` (belge üreticisi ve servis), `calendar.controller.ts`. Veritabanı değişikliği yok; dosya güncel kararın tarihlerinden ve kart görüntüsünden (`plan_snapshot`) üretilir. Spec'te uçun açıklaması ve örneği gerçek çıktıyla eşitlendi (UID, SEQUENCE, DTSTAMP, DESCRIPTION). Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-01 (rol ve durum kapısı, plana üye olmayana 404), API-02 (üye adı, sayısı ve kimliği yok), INP-03 (RFC 5545 metin kaçışı, denetim karakterleri atılır, satır katlama), INP-01 (kapalı sorgu listesi).

**Doğrulanmış (testle):**

- Karar kilitlenince organizatör, kayıtlı üye ve misafir aynı baytları alır: `text/calendar; charset=utf-8`, `attachment; filename="plan.ics"`, `private, no-store`, `nosniff`.
- Etkinlik tüm gündür: `DTSTART` kararın ilk günü, `DTEND` son günden sonraki gün. `SUMMARY` plan adı; `LOCATION` tesis adı ve ilçe.
- Dosyada üye adı, e-posta ve üye kimliği yok.
- Karar yokken, karar yeniden açılınca ve plan iptal edilince 409 `invalid-state`. Plana üye olmayan, olmayan plan, biçimsiz kimlik ve misafirin başka planı aynı 404; kimliksiz 401; bilinmeyen sorgu parametresi 422; plandan çıkarılan üye 404.
- Yeniden kilitlenen kararda UID aynı kalır, SEQUENCE bir artar, tarihler yenilenir.
- Metin kaçışı (ters bölü, noktalı virgül, virgül, satır sonu) ve denetim karakterleri (C0, DEL, C1, U+2028/2029): başlık ve konum yeni satır ya da özellik (ör. `ATTENDEE`) açamaz. Satırlar en çok 75 bayt; çok baytlı karakter bölünmez. Ay, yıl ve artık gün sınırı.
- Testler: `apps/api/test/calendar.int.test.ts` (2), `apps/api/test/unit/calendar.unit.test.ts` (4), `test/contract/routes.unit.test.ts` (uç uygulandı, bekleyenler listesinden çıktı).

**Varsayım (GRP-13):**

- Kararın son günü dahil sayılır (dönüş günü de takvimde görünür); iCalendar'da `DTEND` dahil olmadığı için bir gün eklenir.
- Tesis yayından kalksa da ad ve ilçe dosyada kalır; üyeler karar kartında da yalnız bunları görür (GRP-08 AC3).
- `DESCRIPTION` sabit bir nottur: takvim kaydı rezervasyon değildir (PLC-05 diliyle aynı). Saat, program öğeleri ve tesis iletişimi dosyaya girmez.
- `DTSTAMP` kararın kilitlendiği andır; aynı karar için dosya her istekte aynı baytları verir. Takvim uygulamaları güncellemeyi `SEQUENCE` ile ayırır.
- Ayrı takvim aboneliği (webcal) yok; dosya her seferinde elle indirilir. Abonelik URL'si yetkisiz okunabilen bir token gerektirirdi.

**Öneri (GRP-13):**

- İstemci "Takvime ekle" düğmesini yalnız `decided` ve `completed` durumunda göstersin; karar yeniden kilitlenince "Takvimdeki kaydı güncelleyin" uyarısı versin.
- Program öğeleri (GRP-10) ayrı etkinlikler olarak aynı dosyaya eklenebilir; ayrı dilim.

**Açık soru (GRP-13):**

- Takvim aboneliği (webcal, otomatik güncelleme) istenecek mi? İstenirse ayrı, iptal edilebilir bir okuma token'ı gerekir (TOK, AZ-03).
- Etkinliğe hatırlatma (`VALARM`) eklensin mi? Şimdilik yok; takvim uygulamasının varsayılanı geçerli.

**Uygulama notu (15.12.2026, denetim düzeltmeleri D-01–D-07):** Bağımsız kod denetimi (brif: [54](54-denetim-brifi.md)) yedi bulgu verdi: beşi orta, ikisi düşük. Yedisi bu dilimde düzeltildi. Uçların yolu ve gövde biçimi değişmedi; sözleşmede yalnız açıklamalar değişti (`getSharedPlan` Cache-Control, OG imzası). Kod: `apps/api/src/platform/idempotency.ts` (`onReplay`), `apps/api/src/modules/trips/scope.ts` (`replayAccess`), `join.ts`, `guest-claims.ts`, `apps/api/src/platform/problem.filter.ts` (`errorLogFields`), `share-cards.ts`, `share-links.ts`, `invite-token.ts`, `invites.ts`, `trips.ts`, `polls.ts`, `apps/api/src/modules/radar/plan-shares.ts`. Veritabanı: migration `0031_audit_barriers.sql`, `packages/db/grants.sql`, `packages/db/src/migrator.ts`.

| Bulgu | Kontrol | Düzeltme |
| --- | --- | --- |
| D-01 (orta) | AZ-01, AZ-03, AZ-04, BUS-03 | Idempotent tekrarda saklı yanıt dönmeden önce, aynı transaction'da aktörün plandaki güncel üyeliği ve uçun rol kapısı denetlenir. Üyelik yoksa tek tip 404, rol düşmüşse 403. Kapsam: davet, karar kilidi, oylama, seçenek, manuel maliyet kalemi, program, liste ve plan oluşturma. Hesapla katılım ve misafir sahiplenmede üyelik bittiyse saklı yanıt dönmez. |
| D-02 (orta) | AZ-02, AZ-04, KEY-01 | Paylaşım kartı imzası veritabanında üretilir ve denetlenir. Plan kartı imzasını yalnız plan üyesi (`trips.trip_card_sig`), davet kartı imzasını yalnız davet token'ını bilen (`trips.invite_card_sig`) üretir. Kart fonksiyonları imzayı kendileri denetler (`trip_share_card(uuid, text)`, `invite_share_card(uuid, text)`). Yalnız kimlik alan eski fonksiyonlar kaldırıldı. Anahtar `trips.share_card_key` tablosunda ve uygulama rollerine kapalı. Uygulamadaki OG imzacıları kaldırıldı. |
| D-03 (orta) | AZ-01, AZ-02, BUS-01 | `trips.trip` ve `trips.poll` yazması yalnız organizatör ve ortak organizatörde. Okuma ve satır kilidi üyede kalır. Durum geçişi kaydını da yalnız organizatör yazar. Üyenin seçenek eklemesinde oylama sürümü dar bir fonksiyonla artar (`trips.touch_poll`). |
| D-04 (orta) | API-02, AZ-02 | `trips.trip_member` okuması sütun düzeyinde. `guest_email_normalized` ve `guest_email_verified_at` `app_api`'ye kapalı. |
| D-05 (orta) | LOG-02, EXC-01 | Beklenmeyen hatanın logunda serbest metin (`message`) yok. Yalnız hata sınıfı, biçimle sınırlı makine kodu (SQLSTATE, `ECONNREFUSED`), kısıt adı ve yığındaki ilk dosya:satır yazılır. |
| D-06 (düşük) | AZ-03, AUT-03 | Plan paylaşımı okumasında önbellek süresi en çok 60 saniye ve paylaşımın kalan ömrünü (veritabanı saatiyle) aşmaz. Son dakikada `must-revalidate` eklenir. |
| D-07 (düşük) | AZ-02 | Migrator, ilk DDL'den önce sahip rolün varsayılan fonksiyon yetkisini daraltır. 0031, uygulama şemalarındaki her fonksiyondan PUBLIC yürütmeyi açıkça kaldırır. grants.sql artık `notifications`, `outbound` ve `weather` şemalarını da kapsar. |

**Doğrulanmış (testle):**

- D-01: Rolü düşen ortak organizatör aynı anahtarla davet tekrarında 403 alır; yanıtta token yoktur. Plandan çıkarılınca davet ve liste tekrarları 404 alır. Hesapla katılımın tekrarı üyelik bitince 404 `invite-unavailable` döner; plan oluşturmanın tekrarı plan silinince 404 döner. Yetki sürerken ve karar kilidinden sonra meşru tekrar aynı yanıtı alır. Testler: `apps/api/test/replay-access.int.test.ts` (2) ve mevcut karar, katılım ve sahiplenme testleri.
- D-05: Mesajdaki e-posta, token ve kullanıcı girdisi log alanlarına geçmez. Mesaja gömülü sahte yığın satırı konum sayılmaz. Test: `apps/api/test/unit/error-log.unit.test.ts` (2).
- D-02: Plan dışı kullanıcı imza üretemez. İmzasız, yanlış, kurcalanmış, uzatılmış ve plan kartına ait imza satır döndürmez. Karar değişince eski plan imzası, plan sürümü değişince eski davet imzası geçmez. Geçersiz davette doğru imza da satır döndürmez. `app_api` anahtarı okuyamaz ve iç yardımcıları çağıramaz; eski fonksiyonlar yok. HTTP uçları aynı davranır (`share-cards.int.test.ts`, `trip-invites.int.test.ts`).
- D-03: Üye plan ve oylama satırını kilitler (`FOR UPDATE`, `FOR SHARE`) ama yazamaz; yazma denemesi hata verir, sessizce düşmez. Plan dışı kullanıcı satırı görmez. Organizatör yazar. Üye oylama açamaz ve durum geçişi kaydı yazamaz. `touch_poll` yalnız plan üyesine ve açık oylamaya çalışır.
- D-04: Üye listesi okunur; e-posta sütunları ve `SELECT *` "permission denied" verir.
- D-06: Son 30 saniyede başlık `public, max-age=≤30, must-revalidate` olur; birim testi sınırları kapsar.
- D-07: Uygulama şemalarında PUBLIC'in yürütebildiği fonksiyon yok. Sahip yetkili her fonksiyonun `search_path`'i sabit. Varsayılan yetki PUBLIC'e yürütme vermez.
- Veritabanı testleri: "paylaşım kartı (GRP-12)" (yeniden yazıldı), "denetim bariyerleri" ve "fonksiyon yetkileri (D-07)" (yeni), yetki envanteri.

**Varsayım (denetim düzeltmeleri):**

- Tekrar kapısı plan durumuna bakmaz, yalnız üyelik ve role bakar. Durumu değiştiren ilk çalıştırmanın (karar kilidi, davetle planlamaya geçiş) meşru tekrarı bozulmamalıdır.
- Misafir katılımının tekrarı yeni misafir oturumu açarken zaten denetlenir: üyelik etkin değilse aynı 404 döner.
- OG imzası HMAC değil, iki bağımsız anahtarla iç içe SHA-256'dır (NMAC). Veritabanında pgcrypto kurulu değil; çekirdek `sha256` yeterli. İmza 16 bayt, önceki imzayla aynı uzunlukta.
- Anahtar migration'da `gen_random_uuid` ile üretilir (güçlü rastgele kaynak, 244 bit). Yedekle birlikte taşınır.
- Uygulamanın imzaladığı eski OG adresleri artık 404 verir; henüz yayında kullanıcı yok.

**Öneri (denetim düzeltmeleri):**

- Paylaşım kartı anahtarı için döndürme işi ayrı bir dilimde yazılsın: yeni anahtar satırı ve kısa bir iki anahtarlı geçiş penceresi.
- Aynı ikinci bariyer taraması `poll_option` ve diğer plan tablolarında da yapılsın; bu dilim D-03'ün kapsamıyla sınırlı.
- Düzeltmeleri aynı brifle ikinci bir denetim turu doğrulasın; kapsam yalnız D-01–D-07.

**Açık soru (denetim düzeltmeleri):**

- Paylaşım kartı anahtarı ne sıklıkla döndürülecek?
- Tamamlanma ve arşiv geçişlerini worker yazınca durum geçişi kaydı için worker'a ayrı bir dar yol gerekecek; hangi dilimde?

**Uygulama notu (14.12.2026, GRP-12, AC1–AC2):** WhatsApp paylaşım kartı uygulandı: `getInviteOgImage` (`/og/invites/{inviteId}.{sig}.png`) ve `getTripOgImage` (`/og/trips/{tripId}.png?sig=`). Kod: `apps/api/src/modules/trips/share-cards.ts`, `share-cards.controller.ts`, `share-links.ts` (karar sayfası imzası); çizim `apps/api/src/platform/og/` (`card.ts` şablon, `og-renderer.ts` alt süreç, `render-child.ts`, `png.ts` varsayılan kart). Veritabanı: migration `0028_share_cards.sql` (iki dar SECURITY DEFINER fonksiyon). Spec'te `Trip.ogImageUrl` eklendi (karar sayfası HTML'i `og:image` olarak gömer). Çizim kütüphanesi: depoda zaten kurulu `sharp` 0.35.6 (libvips) API paketine bağımlılık olarak eklendi; yeni indirme olmadı. Rakip kıyası `PAZAR_ARASTIRMASI.md`'de; yeni kıyas gerekmedi. Güvenlik kontrolleri: AZ-04 (imza, aynı 404), INP-03 (metin yalnız XML kaçışlı `<text>` içeriği), FIL-02 (ayrı süreç, izin modeli), RES-01 (`edge` hız sınıfı, süre ve kuyruk sınırı), API-02 (yalnız kart alanları), AUT-03 (URL'de davet token'ı yok).

**Doğrulanmış (testle):**

- Davet görseli: önizlemedeki imzalı adres 1200×630 PNG, `Cache-Control: public, no-cache` ve görsel özetinden güçlü `ETag` (Codex denetimi 4, D4-06); `If-None-Match` eşleşirse 304 ve gövdesiz; ikinci istek aynı baytlar. Yanlış, kısa ya da başka davetin imzası, biçimsiz ya da olmayan davet kimliği, iptal edilmiş davet ve plan sürümü değişmiş (ör. plan adı değişmiş) adres: hepsi aynı 404 `not-found`, `no-store`.
- Karar sayfası görseli: adres yalnız plan üyelerine dönen `Trip.ogImageUrl`'de; organizatör ve üye aynı adresi görür. İmzasız, boş, yanlış ya da başka planın imzası, biçimsiz kimlik 404. Yinelenen `sig` ya da bilinmeyen sorgu parametresi platform kuralıyla 422 (INP-01; spec'e eklendi), görsel dönmez. Karar kilitlenince adres değişir, eski adres 404; yeni görsel farklıdır (tesis adı, karar tarihleri). İptal edilen planın görseli 404.
- Çizim başarısızsa varsayılan kart (yalnız marka rengi) `200`, `public, no-cache`; varsayılan kart önbelleğe yazılmaz, çizim düzelince gerçek kart döner.
- Metin (AC2): plan adı ve diğer satırlar yalnız `<text>` içeriğinde ve XML kaçışlı; denetim ve yön karakterleri atılır. Başlık en çok iki satır, taşan "…" ile biter; satır genişliği tutucu bir em tahminiyle 1040 px içinde kalır.
- Alt süreç (FIL-02): Node izin modeliyle başlar; ağ, dosya yazma, uygulama dışı dosya okuma, alt süreç, worker ve dizgeden kod üretimi `ERR_ACCESS_DENIED` ya da hata; çevre değişkeni aktarılmaz. Süreç durunca bekleyen iş varsayılan karta düşer.
- Süre bütçeleri (RES-01; 18.12.2026 düzeltmesi): alt süreç açılışta bir ısınma çizimi yapar (sharp, librsvg ve yazı tipleri yüklenir) ve hazır bildirir. Açılış en çok 10 sn; iş başına 3 sn yalnız hazır sürece gönderildiği andan sayılır. Önceden açılış iş süresine yazılıyordu; yavaş CI makinesinde ilk çizim 3 sn'yi aştı ve varsayılan karta düştü. Aynı düzeltmede ikinci bir hata kapandı: süre aşımında öldürülen sürecin geç gelen çıkış olayı yeni sürecin bekleyen işini de kapatıyordu. Testler `og.unit` (yavaş açılan alt süreçle; mutasyonla denetlendi). İlk istek açılış süresi kadar bekleyebilir; api açılışında ısıtma yük testinde değerlendirilir.
- Veritabanı: `trip_share_card` ve `invite_share_card` yalnız kart alanlarını döner (üye adı, sayısı yok). Davet kartı önizlemeyle aynı geçerlilik kuralına uyar (iptal, kullanım sınırı, kapanmış plan). Karar varsa karar tarihleri, yoksa planın tarih aralığı; tesis yayında değilse tesis adı dönmez. `api` yalnız bu iki fonksiyonu çağırır; iç yardımcıyı ve tabloları çağıramaz; `worker` hiçbirini.
- Testler: `apps/api/test/share-cards.int.test.ts`, `apps/api/test/unit/og.unit.test.ts`, `packages/db/test/migrations.int.test.ts` ("paylaşım kartı (GRP-12)" ve yetki envanteri).

**Varsayım (GRP-12):**

- Görsel `api` sürecinde üretilir (§9 açık sorusu); çizim aynı makinede ayrı bir alt süreçte. Önbellek nesne deposu yerine Valkey'de, içerik özetiyle (`og:card:{sha256}`), 24 saat. Nesne deposu gelince 40 §13.1'deki `og:{kind}:{id}:{version}` anahtarına taşınabilir.
- Karar sayfası imzası plan kimliği ve geçerli karar kimliğine bağlıdır (spec'teki "kararSürümü"). Plan adı değişikliği adresi değiştirmez; CDN ömrü 300 sn olduğundan yeni ad en geç 5 dakikada görünür.
- Davet görseli imzası plan sürümüne bağlı olduğundan plandaki her değişiklik (ad, ayar, karar) eski davet görseli adresini geçersiz kılar; `/j/<token>` sayfası adresi her açılışta yeniden alır.
- Tamamlanan planın karar sayfası görseli açık kalır; arşivlenen, iptal edilen ya da silinen planınki 404. Davet görseli yalnız davetin geçerli olduğu durumlarda (taslak, planlama, karar).
- Yazı tipi sistemden gelir (DejaVu Sans, Noto Sans, Helvetica, Arial); Türkçe harfler bu ailelerde var. Üretim imajında bu yazı tiplerinden biri kurulu olmalı.

**Öneri (GRP-12):**

- `sharp` yerel eklentidir (libvips, librsvg) ve Node izin modeli yerel kodu sınırlamaz (Node `PERM0001` uyarısı). Girdi yalnız şablondan kurulan, dış referanssız SVG olduğu için risk düşük; FIL-02'nin tam karşılığı için üretimde çizim alt süreci kapsayıcı düzeyinde ağsız ve düşük yetkili çalıştırılmalı (ya da `worker` içinde ayrı kapsayıcı). 40 FIL-02 satırı "Doğrulanacak" olarak kalır.
- Davet iptalinde CDN temizleme isteği, CDN seçilince eklenmeli (spec'teki not).
- Görselde marka adı ve logo, marka adı seçilince eklenmeli; şimdilik yalnız renk.

**Açık soru (GRP-12):**

- Görsel üretimi yük testinden sonra `worker`'a mı taşınsın (40 §11 `og-image-render` işi), `api`'de mi kalsın?
- Önizleyici (WhatsApp) davet görselini önbelleğe alır; iptal edilen davetin görseli önizleyicinin kendi önbelleğinde bir süre görünebilir. Kabul edilebilir mi?

### Açık soru

- **Problem `type` taban URI'si.** Örnek `https://example.internal/problems/` kullanıldı. Gerçek alan adı seçilince sabitlenmeli. Ayrıca URI'nin çözülebilir bir iç sayfaya mı işaret edeceği kararlaştırılmalı; RFC 9457 bunu zorunlu tutmuyor.
- **Evcil hayvan ücretinin bazı** (gece başı mı, konaklama başı mı) `PetPolicy` şemasında yok; `feeKurus` tek sayı dönüyor. Veri toplama formuyla birlikte netleşmeli.
- **Kiralık konut belgesinde "KTB kayıtlarından doğrulandı" ifadesi** doğru mu? Belge il müdürlüğünce veriliyor; ifadenin yanıltıcı olup olmadığı ve S-07 kapsamı **[HUKUK-UZMAN]**.
- **64 KiB gövde sınırı** bütün uçlar için uygun mu? En büyük gövde adayı `PUT .../members/me/constraints` ve harcama payları; ölçülmeli.

---

## 6. Idempotency, sürüm çakışması ve yeniden deneme

### Doğrulanmış

**PRD Ek A.8:** Durum yaratan şu `POST` isteklerinde `Idempotency-Key` başlığı zorunludur:

- harcama;
- transfer: işaretleme, onay, itiraz, yeniden işaretleme, geri alma;
- plan oluşturma;
- davete katılma;
- davet linki üretme;
- misafir yükseltme;
- manuel maliyet kalemi.

Anahtar aktöre bağlıdır ve 24 saat saklanır. Aynı anahtarla farklı gövde gelirse `422`. Sürüm çakışmasında `409` (`version-conflict`).

**IETF taslağı draft-ietf-httpapi-idempotency-key-header-09** (21.11.2026; RFC değil) ([datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/), erişim: 11.12.2026):

| Durum | Yanıt |
| --- | --- |
| Anahtar eksik | 400 |
| Aynı anahtar farklı yükle | 422 |
| İlk istek hâlâ işleniyor | 409 |

**[41-data-model.md](41-data-model.md) `platform.idempotency_key`:**

- Birincil anahtar `(actor_kind, actor_id, key)`. `actor_kind` değerleri `user`, `guest`, `admin`, `invite`.
- Parmak izi: SHA-256(yöntem ‖ rota şablonu ‖ yol parametreleri ‖ kanonik gövde).
- Hassas yanıt (ör. davet token'ı) şifreli saklanır.
- Saklama süresi 24 saat.

**Spec'te `x-idempotency: required` olan 11 operasyon** Ek A.8 listesiyle birebir aynı (Python ile karşılaştırıldı):

- `POST /v1/me/guest-memberships/claim`
- `POST /v1/trips`
- `POST /v1/trips/{tripId}/invites`
- `POST /v1/invites/{token}/join`
- `POST /v1/trips/{tripId}/cost-estimate/manual-items`
- `POST /v1/trips/{tripId}/expenses`
- `POST /v1/trips/{tripId}/transfers`
- `POST /v1/trips/{tripId}/transfers/{transferId}/confirm`
- `POST /v1/trips/{tripId}/transfers/{transferId}/dispute`
- `POST /v1/trips/{tripId}/transfers/{transferId}/mark-sent`
- `POST /v1/trips/{tripId}/transfers/{transferId}/cancel`

Cihaz bağlama (`POST .../device-links`) bilerek listede değildir: kod zaten tek kullanımlıktır (koordinatör kararı, 11.12.2026).

### Varsayım

- Anahtar biçimi `^[A-Za-z0-9_-]{16,64}$`; istemci UUIDv4 ya da UUIDv7 üretir.
- Davetle katılmada aktör henüz üye değildir. 41'deki gibi `actor_kind = invite` ve davet kimliği ile cihaz parmak izi birlikte kullanılır.

### Öneri

**Davranış:**

| Durum | Yanıt |
| --- | --- |
| Zorunlu anahtar yok | 400 `idempotency-key-missing` |
| İlk istek | İşlenir. Yalnız 2xx yanıt anahtarla saklanır; 422 dahil her hata işlemi geri alır ve anahtarı serbest bırakır (41 §9.3). **Uygulama kararı (11.12.2026):** önceki taslak 422'nin de saklanacağını söylüyordu; tek transaction modeliyle çeliştiği için 41 izlendi. İstemci 4xx sonrası yeni anahtar üretebilir ya da düzeltilmiş gövdeyle aynı anahtarı kullanabilir. |
| Aynı anahtar, aynı parmak izi, saklı yanıt var | Saklı yanıt aynen döner + `Idempotent-Replayed: true`. Yan etki tekrarlanmaz. |
| Aynı anahtar, farklı parmak izi | 422 `idempotency-key-reused` |
| Aynı anahtar, ilk istek sürüyor | 409 `idempotency-in-progress` + `Retry-After: 1` |
| İlk istek 401, 403, 404, 409, 429 ya da 5xx ile bitti | Anahtar serbest bırakılır; aynı anahtarla tekrar denenebilir |

- **Kapsam:** anahtar yalnız aynı aktör ve aynı rota şablonu için geçerlidir. Başka kullanıcının anahtarıyla çakışma olmaz.
- **Saklı yanıtlar:** hassas alan taşıyan saklı yanıt (davet token'ı) şifreli tutulur ve yalnız aynı aktöre döner.
- **İsteğe bağlı anahtar:** `x-idempotency: optional` olan uçlarda (birleştirme, AI anlatımı, paylaşım linki) anahtar gönderilirse aynı kurallar uygulanır. AI anlatımında anahtar 10 dakikalık tekrar penceresi sağlar (§8).

**Sürüm çakışması (iyimser kilit):**

- Güncellenebilir her kaynak `version` (int32, 1'den başlar) taşır.
  - `PATCH`, `PUT` ve durum geçişlerinde gövdede `version` zorunludur.
  - `DELETE`'te `?version=` sorgu parametresi zorunludur.
- Uyuşmazlıkta 409 `version-conflict` döner. Gövdede:
  - `currentVersion`;
  - isteyenin yetkisinin izin verdiği projeksiyonla `current` (kaynağın güncel hali).
- `ETag` / `If-Match` / 412 kullanılmaz. Tek mekanizma gövdedeki `version`'dır; bu, mobilde başlık yönetimini sadeleştirir.

**Transfer durum makinesi** (PRD Ek A.2, A.3; koordinatör kararı 11.12.2026):

```mermaid
stateDiagram-v2
    [*] --> marked_sent: POST /transfers (borçlu)
    marked_sent --> confirmed: /confirm (alacaklı)
    marked_sent --> disputed: /dispute (alacaklı)
    marked_sent --> cancelled: /cancel (borçlu)
    disputed --> marked_sent: /mark-sent (borçlu)
    disputed --> cancelled: /cancel (borçlu)
    confirmed --> [*]
    cancelled --> [*]
```

- Beş işlemin hepsi `Idempotency-Key` ve `version` ister.
- Geçersiz geçiş 409 `invalid-state` döner.
- Yanlış kişi (ör. alacaklının `/cancel` çağırması) 403 alır.

**İstemci yeniden deneme rehberi:**

| Yanıt | Tekrar? | Nasıl |
| --- | --- | --- |
| Ağ hatası, zaman aşımı (yanıt yok) | Evet | Aynı `Idempotency-Key` ve aynı gövdeyle; üstel geri çekilme 1–2–4 sn + rastgele sapma; en fazla 3 kez |
| 409 `idempotency-in-progress` | Evet | `Retry-After` sonra, aynı anahtarla |
| 429 | Evet | `Retry-After` kadar bekle; aynı anahtarla. `captcha-required` ise önce CAPTCHA. |
| 503 `service-unavailable` | Evet | `Retry-After` varsa ona göre; yoksa geri çekilme |
| 503 `ai-unavailable` | Hayır | Forma / şablon metne dön |
| 500 | Bir kez | Aynı anahtarla; sonra genel hata + `requestId` |
| 401 | Mobil: bir kez | Refresh, sonra aynı istek (yeni Bearer, aynı anahtar) |
| 403 `csrf-failed` | Bir kez | Sayfayı/oturumu yenile, yeni CSRF değeriyle |
| 409 `version-conflict` | Hayır (otomatik değil) | Güncel hali göster; kullanıcı onaylarsa yeni `version` ve **yeni anahtar** ile |
| 400, 403, 404, 413, 415, 422 | Hayır | Kullanıcıya mesaj |

- Kullanıcı işlemi değiştirirse (ör. tutarı düzeltirse) istemci **yeni** anahtar üretir.
- Anahtar, istek kuyruğa alındığında üretilir ve çevrimdışı kuyrukta istekle birlikte saklanır (mobil).

### Açık soru

- **Anahtar biçimi uyuşmazlığı.** [41-data-model.md](41-data-model.md) daha geniş bir biçim kabul ediyor (`^[\x21-\x7E]{8,255}$`); bu sözleşme daha dar (`^[A-Za-z0-9_-]{16,64}$`). Dar biçim API sınırında doğrulanıp veritabanında geniş kısıt korunabilir; tek biçime inilmesi önerilir.
- **PRD Ek A.3 transfer satırı.** Satırda `disputed → cancelled` geçişi görünmüyor; Ek A.2 ve koordinatör kararı bu geçişi içeriyor. Spec Ek A.2'yi izledi; Ek A.3 güncellenmeli.

---

## 7. Hız sınırları

### Doğrulanmış

**PRD sınırları:**

- E-posta kodu: e-posta başına saatte 5, IP başına saatte 20 talep; kod başına 5 yanlış deneme (ACC-01 AC2).
- Davetle katılma: IP ya da cihaz + plan başına saatte 10 (GRP-03).
- Bildirim (report): aktör + tesis başına günde 3 (PLC-04).
- Anonim Radar: en fazla 5 sonuç ve daha sıkı hız sınırı (RAD-01 AC3).
- Kapasite: tepe 20 Radar araması/sn (NFR-02).
- Hız sınırı başlıkları `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`; aşımda `429` + `Retry-After` (Ek A.8).

**Cihaz bağlama** ([41-data-model.md](41-data-model.md); koordinatör kararı 11.12.2026): plan ve IP başına 10 dakikada 5 başarısız denemede plandaki açık kodlar iptal edilir.

**IETF RateLimit başlıkları taslağı** (draft-ietf-httpapi-ratelimit-headers-12, 20.11.2026) ([datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/), erişim: 11.12.2026): taslak `RateLimit` ve `RateLimit-Policy` adlı iki yapılandırılmış alan tanımlıyor. PRD'deki üç ayrı başlık adı taslakta yok.

**Red-team kartları:**

- RES-01: kaynak tüketimi, kota, maliyet limiti.
- AUT-02: kaba kuvvet.
- AUT-05: CAPTCHA token'ının tek kullanımı.

### Varsayım

PRD dışındaki bütün sayılar (aşağıdaki tabloda "Varsayım" işaretli) beta öncesi yük testi ve ilk iki haftanın verisiyle kalibre edilir. Hepsi admin ayarıyla (`/admin/v1/settings`) değiştirilebilir.

### Öneri

**Sınıf tablosu** (`x-rate-limit-class`):

| Sınıf | Uçlar (örnek) | Anahtar boyutları | Sınır | Kaynak |
| --- | --- | --- | --- | --- |
| `auth-otp-request` | `POST /v1/auth/otp/request` | e-posta (HMAC), IP | e-posta 5/saat, IP 20/saat; aşımda 429 `captcha-required`; geçerli CAPTCHA ile e-posta 10 dakikada 1, IP 60/saat ek | PRD; tavan Varsayım |
| `auth-otp-verify` | `POST /v1/auth/otp/verify` | challenge, IP | Kod başına 5 yanlış (challenge yanar); IP 30/10 dk | PRD + Varsayım |
| `auth-otp-link` | `POST /v1/auth/otp/link` | IP | 30/10 dk (bağlantı yanlış kod sayacına bağlı değil; 256 bit token) | Varsayım |
| `auth-password` | `POST /v1/auth/password/login` | IP; ayrıca adres + IP (`auth-password-pair`) ve adres (`auth-password-account`) | IP 30/10 dk; adres + IP 10/15 dk; adres 50/saat ve 200/gün. Sayaç özetten önce artar; adresin bütçesini başkası doldurursa sahibi e-posta koduyla girer; depo hatasında ret | Varsayım |
| `password-change` | `PUT /v1/me/password`, `DELETE /v1/me/password` | kullanıcı | 10/saat; depo hatasında ret | Varsayım |
| `auth-oidc` | `POST /v1/auth/oidc/{provider}/start`, `…/callback` | IP | 20/10 dk | Varsayım |
| `auth-refresh` | `POST /v1/auth/refresh` | refresh ailesi, IP | Aile 10/dk; IP 60/dk | Varsayım |
| `invite-preview` | `GET /v1/invites/{token}` | IP, token | IP 60/saat; token 300/saat | Varsayım |
| `invite-join` | `POST /v1/invites/{token}/join` | IP/cihaz + plan, IP, token | IP/cihaz + plan 10/saat; aşımda `captcha-required`, geçerli CAPTCHA ile saatte 30 ek deneme | PRD; tavan Varsayım |
| `device-link-code` | `POST …/members/me/device-link-codes` | üye | 5/saat | Varsayım |
| `device-link` | `POST /v1/trips/{tripId}/device-links` | plan + IP (başarısız), IP | Plan + IP 5 başarısız/10 dk → açık kodlar iptal; IP 20/10 dk | Koordinatör + Varsayım |
| `guest-claim` | `POST /v1/me/guest-memberships/claim` | kullanıcı | 10/saat | Varsayım |
| `radar` | `POST /v1/radar/searches`, `POST …/radar` | kullanıcı/misafir | 20/dk, 300/gün | Varsayım |
| `radar-anon` | Anonim `POST /v1/radar/searches` | IP | 10/dk; sonuç ≤ 5 | PRD (5 sonuç) + Varsayım |
| `ai` | `POST /v1/assistant/parse`, `…/narrate` | kullanıcı/misafir; global bütçe | 10/dk; açık SSE akışı oturum başına 1. Günlük bütçe aşımı 503 `ai-unavailable` (429 değil). | Varsayım; bütçe defteri uygulandı (AI-03) |
| `ai-anon` | Anonim AI | IP | 3/dk ve 100/gün; ayrı, daha düşük bütçe | AI-03 AC3 + Varsayım |
| `report` | `POST /v1/places/{placeId}/reports` | aktör + tesis, IP | Aktör + tesis 3/gün | PRD |
| `place-question` | `POST /v1/places/{placeId}/questions` | aktör ya da IP | 20/dk ve 200/gün; sayaç okunamazsa istek reddedilir. Panelden ayarlanmaz | Varsayım |
| `vote` | `PUT …/votes/me` | üye + oylama | 30/dk | Varsayım |
| `expense` | Harcama ve transfer yazma | üye + plan | 30/dk | Varsayım |
| `payout-view` | `GET …/members/{memberId}/payout-info` | üye | 20/saat (her görüntüleme denetim kaydına yazılır) | Varsayım |
| `export` | `POST /v1/me/export` | kullanıcı | 2/gün | Varsayım |
| `settlement-link` | `POST /v1/settlement-links/*` (kimliksiz borç bağlantısı uçları) | IP (`keyBy: 'ip'`); ayrıca bağlantı (`settlement-link-token`) | IP 60/10 dk; bağlantı 120/saat; depo hatasında ret | Varsayım |
| `waitlist` | `POST /v1/waitlist` | IP, e-posta | IP 5/saat | Varsayım |
| `waitlist-confirm` | `POST /v1/waitlist/marketing-confirmation` | IP (her kimlik türünde; `keyBy: 'ip'`, D5-02) | IP 30/10 dk (token 256 bit; adres başına onay e-postası 24 saatte bir veritabanında); depo hatasında ret | Varsayım |
| `marketing-unsubscribe` | `POST /v1/marketing-unsubscribe/{unsubscribeToken}` | IP (her kimlik türünde; `keyBy: 'ip'`) | IP 600/10 dk; depo hatasında izin (ret engellenmez; token 256 bit) | Varsayım |
| `write` | Diğer yazmalar | aktör | 60/dk | Varsayım |
| `business-write` | İşletme başvurusu ve önerisi yazmaları (G-107) | hesap | 30/dk, 200/gün | Varsayım |
| `business-upload` | İşletme belgesi ve fotoğraf yükleme (G-107) | hesap | 30/saat, 60/gün | Varsayım |
| `business-submit` | Başvuru gönderme ve itiraz; servis içinde, yalnız geçerli gönderim sayılır (G-107) | hesap | 10/gün | Varsayım |
| `read` | Diğer okumalar | aktör ya da IP | 300/dk | Varsayım |
| `photo` | `GET /v1/photos/{mediaId}/{size}` | IP | 600/dk (bir sayfa onlarca fotoğraf açar); sayaç okunamazsa istek geçer. Panelden ayarlanmaz | Varsayım |
| `edge` | `/r/{token}`, `/og/...` | IP | 120/dk (CDN'de) | Varsayım |
| Global | Bütün `/v1` | — | Radar 20/sn tepe; aşımda 503 `service-unavailable` + `Retry-After` | NFR-02 |

Admin sınıfları: `admin-auth`, `admin-read`, `admin-write`, `admin-sensitive` (yeniden doğrulama gerektiren işlemler; 10/dk, Varsayım) ve `admin-upload` (saatte 180, günde 900 istek; bir dosya üç istek harcar, yani saatte 60, günde 300 dosya; Varsayım). `admin-provider` (sağlayıcıya çağrı doğuran istek; dakikada 20, saatte 200; sayaç deposu yokken istek reddedilir; Varsayım). `admin-support-search` (destekte kişi arama; dakikada 10, günde 200; aşım güvenlik olayı yazar; Varsayım). `token-rejected` istek sınırı değildir: geçersiz jeton olayını adres başına 10 dakikada bir satıra indirir.

Şifreli girişin hesap anahtarlı sınıfları (21.12.2026; `apps/api/src/platform/rate-limit.ts`, sayılar Varsayım; ayrıntı §10): `admin-password-pair` (kimlik + IP; 10 / 15 dk), `admin-password-account` (kimlik; 50 / saat ve 200 / gün), `admin-password-code` (girişte hesap başına kod denemesi; 8 / 10 dk ve 100 / gün), `admin-password-device` (bilinen cihaz, şifre adımı; 10 / 15 dk ve 50 / gün), `admin-password-code-device` (bilinen cihaz, kod adımı; 8 / 10 dk ve 50 / gün), `admin-password-reauth` (açık oturumda yeniden doğrulama; 8 / 10 dk ve 100 / gün). Altısı da sayaç deposu yokken isteği reddeder.

Kayıt ve e-postayla şifre yenilemenin sınıfları (ADM-14, 21.12.2026; sayılar Varsayım; ayrıntı §10): `admin-recovery-pair` (kimlik + IP; 5 / 15 dk), `admin-recovery-account` (kimlik; 3 / saat ve 6 / gün), `admin-recovery-reset` (IP; 10 / 15 dk), `admin-register-ip` (IP; 5 / saat ve 20 / gün), `admin-register-email` (adres; 3 / gün), `admin-register-global` (bütün kayıtlar; 100 / gün), `admin-register-confirm` (IP; 10 / 15 dk). Hepsi şifre özetinden ve e-postadan önce sayılır; sayaç deposu yokken istek reddedilir (503).

Telefonla girişin sınıfları (ADM-15, 21.12.2026; sayılar Varsayım; ayrıntı §10): `admin-phone-ip` (IP; 10 / 15 dk ve 50 / gün), `admin-phone-number` (numara; 3 / 15 dk ve 10 / gün), `admin-phone-global` (bütün kod istekleri; 300 / saat), `admin-phone-verify-ip` (IP; 20 / 15 dk ve 100 / gün), `admin-phone-verify-challenge` (challenge; 10 / 15 dk). Hepsi veritabanından ve SMS'ten önce sayılır; sayaç deposu yokken istek reddedilir (503).

**Anahtar boyutu kuralları:**

- **IP** yalnız doğrulanmış CDN bağlantısındaki başlıktan alınır. İstemcinin gönderdiği `X-Forwarded-For` kullanılmaz (NET-02). Tek sunuculu kurulumda (G-101, 21.12.2026): `X-Forwarded-For` yalnız `TRUSTED_PROXY_ADDRESSES`'teki bağlantıdan (nginx) ve tam olarak tek geçerli IP ise kullanılır; aksi hâlde bağlantı adresi (`platform/client-ip.ts`, [40](40-architecture.md) §13).
- **E-posta boyutu** normalize edilmiş adresin HMAC'idir; ham adres Redis'e yazılmaz.
- **Misafir** üye kimliğiyle, **kullanıcı** kullanıcı kimliğiyle sayılır. Anonim istek IP ile sayılır.
- Bir istek birden çok sınıfa takılırsa en kısıtlayıcı olan uygulanır.

**429 davranışı:**

- Gövde `application/problem+json` (`rate-limited` ya da `captcha-required`); uzantı `limitClass`.
- Başlıklar: `Retry-After` (saniye), `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`.
- CAPTCHA token'ı `captchaToken` gövde alanıyla gelir. Token atomik olarak "kullanıldı" işaretlenir ve sunucudan doğrulanır (AUT-05).
- Sınır aşımları `security_event` olarak loglanır. Eşik aşan IP'ler WAF kuralına aday olur (LOG-01).

### Açık soru

- **Başlık adları.** PRD `RateLimit-Limit/Remaining/Reset` diyor; IETF taslağı `RateLimit` + `RateLimit-Policy` öneriyor. Spec PRD'yi izledi. Taslak RFC olursa geçiş §11'deki politikayla yapılır.
- **AI dakikalık sınır.** Aşımda 429 `rate-limited`, bütçe aşımında 503 `ai-unavailable` dönüyor. İstemci ikisinde de forma döner; ayrımın gerekli olup olmadığı beta verisiyle değerlendirilmeli.

---

## 8. SSE anlatım sözleşmesi

### Doğrulanmış

**PRD:**

- **AI-02:** Anlatım yalnız `PlanSuggestion` alanlarından üretilir.
  - LLM rakam yazmaz; sayılar yer tutucu (slot) olarak gelir ve sunucu doldurur.
  - Doğrulayıcı her sayıyı kaynak alanlarla karşılaştırır.
  - Eşleşmeyen tek sayı varsa anlatım atılır, şablon metin gösterilir ve `ai.narration.rejected` kaydı yazılır.
- **NFR-01 (11.12.2026):** Anlatımda doğrulanmış ilk cümle ≤ 2 sn; doğrulanmamış token istemciye gönderilmez.
- **AI-03:** AI kapalıyken ya da 4 sn'de yanıt yoksa istemci forma döner; kullanıcı hata ekranı görmez.

**Koordinatör kararı (11.12.2026):**

- SSE akışı yalnız doğrulanmış cümleleri gönderir.
- Anlatım reddedilirse akış şablon metne geçer.
- AI kapalıyken yanıt 503 `ai-unavailable` olur.

**WHATWG HTML, Server-sent events** ([html.spec.whatwg.org/multipage/server-sent-events.html](https://html.spec.whatwg.org/multipage/server-sent-events.html), erişim: 11.12.2026):

- `EventSource` yalnız GET isteği yapar ve özel istek başlığı gönderemez.
- `:` ile başlayan satırlar yorumdur. Bağlantıyı canlı tutmak için yaklaşık 15 saniyede bir yorum satırı önerilir.
- Sunucu 204 dönerse istemci yeniden bağlanmaz.

**Expo:** `expo/fetch` akış (streaming) yanıt gövdesini destekliyor ([docs.expo.dev/versions/latest/sdk/expo/](https://docs.expo.dev/versions/latest/sdk/expo/), erişim: 11.12.2026).

### Varsayım

- Bir anlatım en fazla 50 cümle ve 20 saniye sürer.
- Aynı oturumda aynı anda bir anlatım akışı açık olabilir.

### Öneri

**İstek:**

- `POST /v1/assistant/narrate` + `Accept: text/event-stream`.
- Gövde: `{searchId, planId}`.
- Kimlik diğer uçlarla aynıdır:
  - Web: çerez + `X-CSRF-Token`.
  - Mobil: `Authorization: Bearer`.
  - Anonim: yalnız kendi aramasında.
- İsteğe bağlı `Idempotency-Key`.
- `EventSource` kullanılmaz (GET-only, başlık yok). Web `fetch` + `ReadableStream`, mobil `expo/fetch` ile okur.

**Yetki:** Arama sahibi değilse 404 (AZ-04). Arama ve plan yalnız aynı kimliğe aitse anlatılır.

**Akış başlamadan hata:** JSON problem döner, SSE açılmaz.

| Durum | Yanıt |
| --- | --- |
| AI kapalı, bütçe dolu ya da servis yok | 503 `ai-unavailable` |
| Dakikalık sınır | 429 `rate-limited` |
| Arama ya da plan yok veya sahibi değil | 404 |

**Yanıt başlıkları:**

- `Content-Type: text/event-stream; charset=utf-8`
- `Cache-Control: private, no-store`
- `X-Accel-Buffering: no` (vekillerde tamponlama kapalı)
- `X-Request-Id`

CDN bu yolda yanıtı tamponlamaz ve sıkıştırmaz.

**Olaylar** (`NarrationEvent`; telde `event: <ad>` + tek satır `data: <JSON>`):

| Olay | `data` | Anlamı | İstemci |
| --- | --- | --- | --- |
| `sentence` | `{index, text}` | Yer tutucuları doldurulmuş ve sayı doğrulamasından geçmiş tek cümle (≤ 600 karakter) | Metne ekler (düz metin) |
| `fallback` | `{text, reason}`; `reason` ∈ `validation_failed`, `content_filter`, `ai_timeout`, `ai_error`, `budget_exhausted` | Anlatım reddedildi ya da yarıda kaldı; `text` `PlanSuggestion`'dan üretilmiş şablon metindir | Gösterilen bütün cümleleri atar, şablonu gösterir |
| `done` | `{narrationId, status, sentenceCount}`; `status` ∈ `completed`, `fallback` | Son olay; sunucu bağlantıyı kapatır | Akışı kapatır |
| `error` | `{code}`; `code` ∈ `session_revoked`, `internal_error` | Kurtarılamaz durum; bağlantı kapanır | Anlatım alanını gizler, yeniden bağlanmaz |

- `id` alanı gönderilmez; `Last-Event-ID` yok sayılır (API-05). Yeniden bağlanma yeni istek demektir.
- Her 15 saniyede bir `: keep-alive` yorum satırı gönderilir.

```mermaid
sequenceDiagram
    autonumber
    participant C as İstemci (fetch akışı)
    participant A as api (assistant)
    participant X as ai
    C->>A: POST /v1/assistant/narrate {searchId, planId}<br/>Accept: text/event-stream, Idempotency-Key
    A->>A: sahiplik, bayrak, hız sınırı, bütçe rezervasyonu
    alt AI kapalı ya da bütçe dolu
        A-->>C: 503 ai-unavailable (JSON)
    else
        A-->>C: 200 text/event-stream
        A->>X: anlatım (yer tutuculu olgular)
        loop her tamamlanan cümle
            X-->>A: yer tutuculu cümle
            A->>A: yer tutucuyu doldur, sayıları doğrula
            alt geçti
                A-->>C: event: sentence
            else reddedildi
                A-->>C: event: fallback (şablon, validation_failed)
            end
        end
        A-->>C: event: done
    end
```

**Tekrar ve önbellek:**

- Aynı `Idempotency-Key` ile 10 dakika içindeki tekrar LLM'i yeniden çağırmaz. Saklanan doğrulanmış cümleler (ya da şablon) aynı olaylarla yeniden gönderilir.
- Aynı olgu özeti için sunucu tarafı önbellek [42-ai-architecture.md](42-ai-architecture.md)'deki kurala uyar.

**İptal:**

- Çıkış, üyelikten çıkarma ya da hesap silme açık akışı `error: session_revoked` ile kapatır (SES-04).
- İstemci bağlantıyı kapatırsa sunucu LLM çağrısını iptal eder ve bütçe rezervasyonunu kapatır.

**Render:** Bütün metinler düz metindir. HTML ve markdown bağlantısı çalıştırılmaz (AI-02 AC4, WEB-01).

### Açık soru

- **Olay adları [42-ai-architecture.md](42-ai-architecture.md) ile çelişiyor.** (AI-02'de bu sözleşme lehine kapandı.) 42 (UC-2) olay adlarını `meta`, `delta`, `replace`, `done`, `error` olarak yazıyor ve "43 ile aynı" diyor. Bu sözleşme koordinatörün 11.12.2026 kararıyla `sentence`, `fallback`, `done`, `error` kullanıyor. 42 güncellenmeli.
- **İlk cümle gelene kadar ekran.** 42, şablon metnin `meta` olayından hemen sonra gösterilmesini öneriyordu. Bu sözleşmede `meta` yok; istemci ilk `sentence` gelene kadar iskelet gösterir. İstenirse şablonu anlatım isteğinden bağımsız olarak plan verisinden kendisi üretebilir.
- **Yarıda reddedilen anlatım.** (AI-02'de kapandı: bütün cümleler denetlendikten sonra gönderilir; ilk notlara bakın.) Doğrulama cümle bazında yapıldığı için reddedilen bir cümleden önceki cümleler zaten gösterilmiş olur. `fallback` olayı hepsini geri alır. Kullanıcı deneyimi açısından bunun kabul edilebilirliği AI reddi oranıyla (PRD: ≤ %5) birlikte izlenmeli.

---

## 9. Uç katalogları

### Doğrulanmış

Aşağıdaki iki tablo YAML dosyalarından üretildi (11.12.2026); elle yazılmadı.

**Python ile yapılan iki yönlü karşılaştırmalar:**

- Tablodaki her yöntem + yol spec'te var ve spec'teki her operasyon tabloda var.
- PRD Ek A.8 kaynak listesi canlı olarak PRD'den ayrıştırıldı ve spec ile karşılaştırıldı:
  - Listede olup spec'te olmayan uç yok.
  - İki yol kimlik parametresiyle yorumlandı (`x-prd-a8: interpreted`):
    - `DELETE /v1/devices` → `DELETE /v1/devices/{deviceId}`
    - `DELETE /v1/me/saved-origins` → `DELETE /v1/me/saved-origins/{savedOriginId}`

**Kenar rotaları** `/v1` dışındadır ve aynı origin'de `api` sürecine yönlenir ([40-architecture.md](40-architecture.md) ADR-008):

- `GET /r/{token}`
- `GET /og/trips/{tripId}.png`
- `GET /og/invites/{inviteId}.{sig}.png`

### Varsayım

Tablolardaki "Hız sınıfı" değerlerinin sayısal karşılıkları §7'dedir ve çoğu Varsayımdır.

### Öneri

**Spec'e eklenen, Ek A.8'de olmayan uçlar** (`x-prd-a8: added`):

| Uç | Gerekçe |
| --- | --- |
| `POST /v1/auth/oidc/{provider}/start` | OIDC `state`, `nonce` ve PKCE doğrulayıcısı sunucuda üretilip girişime bağlanmalı (TOK-03). Ek A.8 yalnız `callback`'i listeliyor. |
| `POST /v1/me/restore` | Silme bekleyen hesabın 14 gün içinde geri alınması (ACC-05). |
| `GET /v1/me/exports/{exportId}` | Dışa aktarma asenkron; durum ve kısa ömürlü indirme bağlantısı (ACC-05). |
| `POST /v1/radar/searches/{searchId}/plans/{planId}/shares` | Ek A.8'de yalnız paylaşımı okuma ucu (`GET /v1/share/plans/{shareId}`) var; paylaşım kimliğini üretecek uç gerekli (PLC-06). |

Önceki taslaktaki `GET /v1/auth/csrf` aynı origin kararıyla kaldırıldı (§3).

**İstemci API'si** ([43-openapi.yaml](43-openapi.yaml)). Sütunlar:

- **Kimlik:** `x-identity`.
- **Rol:** `x-trip-roles`.
- **Durum:** `x-trip-states`.
- **Idem.:** `x-idempotency`.
- **Kontroller:** P0 kontroller; P1 olanlar "(P1)" ile işaretli.
- **Ek A.8:** `listede`, `yorumlandı` ya da `eklendi`.

| # | Yöntem | Yol | Amaç | Kimlik | Rol | Durum | Idem. | Hız sınıfı | Yeniden doğrulama | PRD | Kontroller | Ek A.8 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | POST | `/v1/auth/otp/request` | E-posta kodu iste | anonim (misafir çerezi varsa yükseltme) | — | — | — | `auth-otp-request` | — | ACC-01, GRP-03, ACC-04 | AUT-02, AUT-03, AUT-05, PRS-01, MAIL-01, RES-01, WEB-03 | listede |
| 2 | POST | `/v1/auth/otp/verify` | E-posta kodunu doğrula ve oturum aç | anonim (misafir çerezi varsa yükseltme) | — | — | — | `auth-otp-verify` | — | ACC-01, ACC-03, ACC-04, GRP-03 | AUT-02, AUT-03, SES-01, SES-02, BUS-02, PRS-01, WEB-03 | listede |
| 3 | POST | `/v1/auth/otp/link` | E-postadaki giriş bağlantısıyla oturum aç (D2-01) | anonim | — | — | — | `auth-otp-link` | — | ACC-01 | AUT-02, AUT-03, SES-01, SES-02, BUS-02, RES-01, WEB-03 | **eklendi** |
| 3a | POST | `/v1/auth/password/login` | E-posta ve şifreyle oturum aç (G-69) | anonim (misafir çerezi varsa yükseltme) | — | — | — | `auth-password` | — | ACC-01 | AUT-02, SES-01, SES-02, PWD-04, RES-01, WEB-03 | **eklendi** (25.12.2026) |
| 4 | POST | `/v1/auth/oidc/{provider}/start` | Apple/Google girişini başlat | anonim (misafir çerezi varsa yükseltme) | — | — | — | `auth-oidc` | — | ACC-02 | TOK-03, AUT-03, WEB-03 | **eklendi** |
| 5 | POST | `/v1/auth/oidc/{provider}/callback` | Apple/Google girişini tamamla | anonim (misafir çerezi varsa yükseltme) | — | — | — | `auth-oidc` | — | ACC-02, ACC-03, ACC-04 | TOK-01, TOK-03, SES-02, AUT-03, WEB-03 | listede |
| 6 | POST | `/v1/auth/refresh` | Mobil token çiftini yenile | refresh token (mobil, gövdede) | — | — | — | `auth-refresh` | — | ACC-01 | SES-05, TOK-01, TOK-02, LOG-01 | listede |
| 7 | POST | `/v1/auth/logout` | Çıkış yap | oturum (her tür) | — | — | — | `write` | — | ACC-01, GRP-03 | SES-04, WEB-03 | listede |
| 8 | GET | `/v1/me` | Profilimi getir | kullanıcı | — | — | — | `read` | — | ACC-05, ACC-06 | API-02, AZ-01 | listede |
| 9 | PATCH | `/v1/me` | Profilimi güncelle | kullanıcı | — | — | — | `write` | — | ACC-05 | API-02, INP-01, WEB-03 | listede |
| 10 | DELETE | `/v1/me` | Hesabımı sil | kullanıcı | — | — | — | `write` | evet | ACC-05 | SES-04, BUS-01, WEB-03 | listede |
| 10a | PUT | `/v1/me/password` | Şifre belirle ya da değiştir (G-69) | kullanıcı (son 10 dk e-posta kodu ya da OIDC) | — | — | — | `password-change` | evet | ACC-01, ACC-05 | PWD-01, PWD-03, PWD-04, AUT-03, AUT-05, SES-04, WEB-03, LOG-01 | **eklendi** (25.12.2026) |
| 10b | DELETE | `/v1/me/password` | Şifreyi kaldır | kullanıcı (son 10 dk e-posta kodu ya da OIDC) | — | — | — | `password-change` | evet | ACC-01, ACC-05 | AUT-05, SES-04, WEB-03, LOG-01 | **eklendi** (25.12.2026) |
| 11 | POST | `/v1/me/restore` | Hesap silmeyi geri al | kullanıcı | — | — | — | `write` | — | ACC-05 | BUS-01, WEB-03 | **eklendi** |
| 12 | GET | `/v1/me/payout-info` | IBAN bilgimi getir (maskeli) | kullanıcı | — | — | — | `read` | — | LED-04 | API-02, KEY-02, LOG-02 | listede |
| 13 | PUT | `/v1/me/payout-info` | IBAN'ımı kaydet | kullanıcı | — | — | — | `write` | evet | LED-04 | KEY-02, LOG-02, INP-01, WEB-03 | listede |
| 14 | DELETE | `/v1/me/payout-info` | IBAN'ımı sil | kullanıcı | — | — | — | `write` | — | LED-04 | KEY-02, WEB-03 | listede |
| 15 | GET | `/v1/me/saved-origins` | Kayıtlı çıkış noktalarım | kullanıcı | — | — | — | `read` | — | RAD-02 | API-02 | listede |
| 16 | POST | `/v1/me/saved-origins` | Çıkış noktası kaydet | kullanıcı | — | — | — | `write` | — | RAD-02 | INP-01, WEB-03 | listede |
| 17 | DELETE | `/v1/me/saved-origins/{savedOriginId}` | Kayıtlı çıkış noktasını sil | kullanıcı | — | — | — | `write` | — | RAD-02 | AZ-01, AZ-04, WEB-03 | yorum |
| 18 | POST | `/v1/me/export` | Verilerimi dışa aktar (KVKK) | kullanıcı | — | — | isteğe bağlı | `export` | evet | ACC-07 | DAT-02, FIL-04, AZ-03, WEB-03 | listede |
| 19 | GET | `/v1/me/exports/{exportId}` | Dışa aktarma durumu ve indirme bağlantısı | kullanıcı | — | — | — | `read` | — | ACC-07 | DAT-02, FIL-04, AZ-03, SES-04 | **eklendi** |
| 19a | GET | `/v1/data-exports/{exportToken}` | Veri dökümünü indir (kimliksiz, tek kullanımlık bağlantı) | anonim | — | — | — | `read` | — | ACC-07 | AZ-03, DAT-02, FIL-04, LOG-01, SES-04 | **eklendi** (16.12.2026) |
| 20 | PUT | `/v1/me/consents` | Rıza tercihlerimi kaydet | kullanıcı | — | — | — | `write` | — | ACC-06 | INP-01, WEB-03, LOG-01 | listede |
| 21 | POST | `/v1/waitlist` | Bekleme listesine katıl | anonim / misafir / kullanıcı | — | — | — | `waitlist` | — | ACC-03 | RES-01, INP-01, PRS-01, WEB-03 | listede |
| 21a | POST | `/v1/waitlist/marketing-confirmation` | Pazarlama iznini e-postadaki bağlantıyla onayla (0056, çift onay) | anonim / misafir / kullanıcı | — | — | — | `waitlist-confirm` | — | ACC-03, ACC-06 | RES-01, INP-01, AZ-04, WEB-03, DAT-01 | eklendi (D4-04, sahip kararı 18.12.2026) |
| 21b | POST | `/v1/marketing-unsubscribe/{unsubscribeToken}` | Pazarlama e-postasından çık (bağlantı ya da tek tıkla ret, RFC 8058; 0058) | anonim (kimlik yok sayılır) | — | — | — | `marketing-unsubscribe` | — | ACC-06 | AZ-03, DAT-01, WEB-03, LOG-02, RES-01 | eklendi (18.12.2026) |
| 22 | POST | `/v1/me/guest-memberships/claim` | Misafir üyeliğini hesaba bağla | kullanıcı oturumu + misafir çerezi (yalnız web) | — | — | zorunlu | `guest-claim` | — | ACC-04, GRP-03 | AZ-04, BUS-02, SES-02, SES-04, AZ-01, LOG-01, WEB-03 | listede |
| 23 | GET | `/v1/regions` | Pilot bölgeleri listele | anonim (kimlik yok sayılır) | — | — | — | `read` | — | RAD-01 | AZ-03 | listede |
| 24 | GET | `/v1/districts` | İlçe ara | anonim (kimlik yok sayılır) | — | — | — | `read` | — | RAD-02 | INP-01, INP-02, RES-01 | listede |
| 25 | GET | `/v1/places` | Yayımlanmış tesisleri listele | anonim (kimlik yok sayılır) | — | — | — | `read` | — | PLC-01 | AZ-02, INP-01, API-05 (P1) | listede |
| 26 | GET | `/v1/places/{placeId}` | Tesis ayrıntısı | anonim (kimlik yok sayılır) | — | — | — | `read` | — | PLC-01, PLC-02, PLC-03 | AZ-02, EXT-01, INP-03, WEB-01 | listede |
| 26a | GET | `/v1/photos/{mediaId}/{size}` | Yayındaki tesis fotoğrafı (640 ya da 1600 piksel, WebP) | anonim (kimlik yok sayılır) | — | — | — | `photo` | — | PLC-01 | AZ-04, FIL-04, RES-01 | eklendi |
| 27 | GET | `/v1/places/{placeId}/weather` | Tesis için hava tahmini | anonim (kimlik yok sayılır) | — | — | — | `read` | — | RAD-06, PLC-05 | ARC-05, EXC-01 | listede |
| 28 | POST | `/v1/places/{placeId}/reports` | "Bu bilgi yanlış" bildirimi | misafir / kullanıcı | — | — | isteğe bağlı | `report` | — | PLC-04 | RES-01, INP-01, WEB-01, WEB-03 | listede |
| 29 | GET | `/v1/tags` | His etiketi sözlüğü | anonim (kimlik yok sayılır) | — | — | — | `read` | — | RAD-04 | INP-01 | listede |
| 30 | POST | `/v1/radar/searches` | Weekend Radar araması yap | anonim / misafir / kullanıcı | — | — | — | `radar` | — | RAD-01, RAD-02, RAD-03, RAD-04, RAD-05, RAD-06, RAD-07, RAD-08, RAD-09 | INP-01, RES-01, AZ-02, ARC-05, EXC-01, WEB-03 | listede |
| 31 | GET | `/v1/radar/searches/{searchId}` | Arama sonucunu getir | anonim / misafir / kullanıcı | — | — | — | `read` | — | RAD-07, RAD-08 | AZ-01, AZ-04, API-02 | listede |
| 32 | GET | `/v1/radar/searches/{searchId}/plans/{planId}` | Hazır plan ayrıntısı | anonim / misafir / kullanıcı | — | — | — | `read` | — | PLC-05, RAD-08 | AZ-01, AZ-04, API-02 | listede |
| 33 | GET | `/v1/radar/ranking` | "Nasıl sıralıyoruz?" | anonim (kimlik yok sayılır) | — | — | — | `read` | — | RAD-08 | INP-01 | listede |
| 34 | POST | `/v1/radar/searches/{searchId}/plans/{planId}/shares` | Plan paylaşım linki üret | misafir / kullanıcı | — | — | isteğe bağlı | `write` | — | PLC-06 | API-02, AZ-01, WEB-03 | **eklendi** |
| 35 | POST | `/v1/assistant/parse` | Doğal dili Radar sorgusuna çevir | anonim / misafir / kullanıcı | — | — | — | `ai` | — | AI-01, AI-03 | AI-01, AI-03, INP-01, LOG-02, RES-01, WEB-03 | listede |
| 36 | POST | `/v1/assistant/narrate` | Plan anlatımı (SSE akışı) | anonim / misafir / kullanıcı | — | — | isteğe bağlı | `ai` | — | AI-02, AI-03 | AI-01, AI-02, AI-03, API-05 (P1), SES-04, WEB-01, WEB-03 | listede |
| 37 | POST | `/v1/trips` | Grup planı oluştur | kullanıcı | — | — | zorunlu | `write` | — | GRP-01 | BUS-02, INP-01, RES-01, WEB-01, WEB-03, AZ-04 | listede |
| 38 | GET | `/v1/trips` | Planlarımı listele | misafir / kullanıcı | — | — | — | `read` | — | GRP-01 | AZ-01, AZ-02, API-05 (P1) | listede |
| 39 | GET | `/v1/trips/{tripId}` | Planı getir | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | GRP-01, GRP-08 | AZ-01, AZ-02, AZ-04, API-02 | listede |
| 40 | PATCH | `/v1/trips/{tripId}` | Planı düzenle | misafir / kullanıcı | `organizer`, `co_organizer` | draft, planning, decided | — | `write` | — | GRP-01, GRP-08 | AZ-01, API-02, BUS-02, INP-01, WEB-01, WEB-03 | listede |
| 41 | DELETE | `/v1/trips/{tripId}` | Planı sil | misafir / kullanıcı | `organizer` | draft, planning, decided, completed, archived, cancelled | — | `write` | — | GRP-14 | AZ-01, BUS-02, WEB-03 | listede |
| 42 | POST | `/v1/trips/{tripId}/status` | Plan durum geçişi | misafir / kullanıcı | `organizer`, `co_organizer` | draft, planning, decided, completed | — | `write` | — | GRP-08 | BUS-01, BUS-02, AZ-01, WEB-03 | listede |
| 43 | POST | `/v1/trips/{tripId}/invites` | Davet linki üret | misafir / kullanıcı | `organizer`, `co_organizer` | draft, planning, decided | zorunlu | `write` | — | GRP-02 | AUT-03, AZ-01, BUS-02, MAIL-01, WEB-03 | listede |
| 44 | GET | `/v1/trips/{tripId}/invites` | Davet linklerini listele | misafir / kullanıcı | `organizer`, `co_organizer` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | GRP-02 | AZ-01, API-02 | listede |
| 45 | DELETE | `/v1/trips/{tripId}/invites/{inviteId}` | Davet linkini iptal et | misafir / kullanıcı | `organizer`, `co_organizer` | draft, planning, decided, completed, archived, cancelled | — | `write` | — | GRP-02 | AUT-03, AZ-01, AZ-04, WEB-03 | listede |
| 46 | GET | `/v1/invites/{token}` | Davet önizlemesi | anonim / misafir / kullanıcı | — | — | — | `invite-preview` | — | GRP-02, GRP-03 | AUT-03, AZ-04, RES-01, LOG-02 | listede |
| 47 | POST | `/v1/invites/{token}/join` | Davete katıl | anonim / misafir / kullanıcı | — | draft, planning, decided | zorunlu | `invite-join` | — | GRP-03, GRP-02, ACC-06 | AUT-03, AUT-02, SES-01, SES-02, BUS-02, RES-01, WEB-01, WEB-03 | listede |
| 48 | GET | `/v1/trips/{tripId}/members` | Üyeleri listele | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | GRP-04, GRP-05, GRP-14 | AZ-01, API-02 | listede |
| 49 | PATCH | `/v1/trips/{tripId}/members/{memberId}` | Üye rolünü ya da adını değiştir | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | — | `write` | — | GRP-14 | AZ-01, API-02, BUS-01, BUS-02, SES-02, WEB-03 | listede |
| 50 | DELETE | `/v1/trips/{tripId}/members/{memberId}` | Üyeyi çıkar ya da plandan ayrıl | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | — | `write` | — | GRP-14 | AZ-01, SES-04, BUS-02, WEB-03 | listede |
| 51 | PUT | `/v1/trips/{tripId}/members/me/rsvp` | RSVP ver | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided | — | `write` | — | GRP-04, GRP-09 | AZ-01, INP-01, WEB-03 | listede |
| 52 | PUT | `/v1/trips/{tripId}/members/me/constraints` | Kısıtlarımı kaydet | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided | — | `write` | — | GRP-05 | AZ-01, API-02, INP-01, WEB-03 | listede |
| 53 | POST | `/v1/trips/{tripId}/members/me/device-link-codes` | Cihaz bağlama kodu üret | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | — | `device-link-code` | — | GRP-03, GRP-14 | AUT-03, AZ-01, SES-04, LOG-02, WEB-03 | listede |
| 54 | POST | `/v1/trips/{tripId}/device-links` | Kodla diğer cihazı bağla | anonim (kimlik yok sayılır) | — | draft, planning, decided, completed | — | `device-link` | — | GRP-03, GRP-14 | AUT-02, AUT-03, RES-01, SES-01, SES-02, SES-04, BUS-02, LOG-01, WEB-03 | listede |
| 55 | POST | `/v1/trips/{tripId}/members/merge` | Üye birleştirme: öneri ya da e-postayla kendi birleştirme | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | isteğe bağlı | `write` | — | GRP-03, GRP-14, ACC-04 | AZ-01, AZ-04, AUT-03, BUS-01, BUS-02, SES-02, SES-04, WEB-03 | listede |
| 56 | POST | `/v1/trips/{tripId}/members/merge-requests/{requestId}/accept` | Birleştirme önerisini onayla | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | isteğe bağlı | `write` | — | GRP-03, GRP-14 | AZ-01, AZ-04, BUS-01, BUS-02, SES-02, SES-04, WEB-03 | listede |
| 57 | POST | `/v1/trips/{tripId}/radar` | Grup radarı | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning | — | `radar` | — | GRP-05 | AZ-01, API-02, INP-01, RES-01, WEB-03 | listede |
| 58 | POST | `/v1/trips/{tripId}/polls` | Oylama aç | misafir / kullanıcı | `organizer`, `co_organizer` | draft, planning | isteğe bağlı | `write` | — | GRP-06, GRP-07 | AZ-01, AZ-04, BUS-01, INP-01, WEB-03 | listede |
| 59 | GET | `/v1/trips/{tripId}/polls` | Oylamaları listele | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | GRP-06, GRP-07 | AZ-01, API-02 | listede |
| 60 | PATCH | `/v1/trips/{tripId}/polls/{pollId}` | Oylamayı kapat ya da son tarihini değiştir | misafir / kullanıcı | `organizer`, `co_organizer` | draft, planning | — | `write` | — | GRP-06 | AZ-01, BUS-01, BUS-02, WEB-03 | listede |
| 61 | POST | `/v1/trips/{tripId}/polls/{pollId}/options` | Oylama seçeneği ekle | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning | isteğe bağlı | `write` | — | GRP-06, GRP-07 | AZ-01, AZ-04, BUS-01, WEB-03 | listede |
| 62 | PUT | `/v1/trips/{tripId}/polls/{pollId}/votes/me` | Oyumu ver/değiştir | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | planning | — | `vote` | — | GRP-06, GRP-07 | AZ-01, AZ-04, BUS-02, INP-01, WEB-03 | listede |
| 63 | POST | `/v1/trips/{tripId}/decision` | Kararı kilitle | misafir / kullanıcı | `organizer`, `co_organizer` | planning | isteğe bağlı | `write` | — | GRP-08, GRP-09 | BUS-01, BUS-02, AZ-01, AZ-04, WEB-03 | listede |
| 64 | GET | `/v1/trips/{tripId}/decisions` | Karar geçmişi | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | GRP-08 | AZ-01 | listede |
| 65 | GET | `/v1/trips/{tripId}/cost-estimate` | Kişi başı maliyet tahmini | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | GRP-09, GRP-08 | AZ-01, API-02 | listede |
| 66 | PUT | `/v1/trips/{tripId}/cost-estimate/allocation` | Ünite kombinasyonunu seç | misafir / kullanıcı | `organizer`, `co_organizer` | planning, decided | — | `write` | — | GRP-09 | AZ-01, AZ-04, BUS-02, INP-01, WEB-03 | listede |
| 67 | POST | `/v1/trips/{tripId}/cost-estimate/manual-items` | Manuel maliyet kalemi ekle | misafir / kullanıcı | `organizer`, `co_organizer` | planning, decided | zorunlu | `write` | — | GRP-09 | AZ-01, BUS-02, INP-01, WEB-01, WEB-03 | listede |
| 68 | PATCH | `/v1/trips/{tripId}/cost-estimate/manual-items/{itemId}` | Manuel maliyet kalemini düzenle | misafir / kullanıcı | `organizer`, `co_organizer` | planning, decided | — | `write` | — | GRP-09 | AZ-01, AZ-04, BUS-02, INP-01, WEB-01, WEB-03 | listede |
| 69 | DELETE | `/v1/trips/{tripId}/cost-estimate/manual-items/{itemId}` | Manuel maliyet kalemini sil | misafir / kullanıcı | `organizer`, `co_organizer` | planning, decided | — | `write` | — | GRP-09 | AZ-01, AZ-04, BUS-02, WEB-03 | listede |
| 70 | GET | `/v1/trips/{tripId}/itinerary-items` | Ortak programı listele | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | GRP-10 | AZ-01 | listede |
| 71 | POST | `/v1/trips/{tripId}/itinerary-items` | Program öğesi ekle | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided | isteğe bağlı | `write` | — | GRP-10 | AZ-01, AZ-04, INP-01, WEB-01, WEB-03 | listede |
| 72 | PATCH | `/v1/trips/{tripId}/itinerary-items/{itemId}` | Program öğesini düzenle | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided | — | `write` | — | GRP-10 | AZ-01, AZ-04, BUS-02, WEB-01, WEB-03 | listede |
| 73 | DELETE | `/v1/trips/{tripId}/itinerary-items/{itemId}` | Program öğesini sil | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided | — | `write` | — | GRP-10 | AZ-01, BUS-02, WEB-03 | listede |
| 74 | GET | `/v1/trips/{tripId}/checklist-items` | "Kim ne getiriyor" listesi | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | GRP-11 | AZ-01 | listede |
| 75 | POST | `/v1/trips/{tripId}/checklist-items` | Liste öğesi ekle | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided | isteğe bağlı | `write` | — | GRP-11 | AZ-01, AZ-04, INP-01, WEB-03 | listede |
| 76 | PATCH | `/v1/trips/{tripId}/checklist-items/{itemId}` | Liste öğesini düzenle | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided | — | `write` | — | GRP-11 | AZ-01, AZ-04, BUS-02, WEB-03 | listede |
| 77 | DELETE | `/v1/trips/{tripId}/checklist-items/{itemId}` | Liste öğesini sil | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided | — | `write` | — | GRP-11 | AZ-01, BUS-02, WEB-03 | listede |
| 78 | GET | `/v1/trips/{tripId}/calendar.ics` | Takvime ekle (.ics) | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | decided, completed | — | `read` | — | GRP-13 | AZ-01, API-02, INP-03 | listede |
| 79 | GET | `/v1/trips/{tripId}/expenses` | Harcamaları listele | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | LED-01 | AZ-01, API-05 (P1) | listede |
| 80 | POST | `/v1/trips/{tripId}/expenses` | Harcama ekle | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | zorunlu | `expense` | — | LED-01 | BUS-02, AZ-01, AZ-04, INP-01, WEB-01, WEB-03 | listede |
| 81 | PATCH | `/v1/trips/{tripId}/expenses/{expenseId}` | Harcamayı düzenle | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | — | `expense` | — | LED-01 | AZ-01, AZ-04, BUS-02, INP-01, WEB-03 | listede |
| 82 | DELETE | `/v1/trips/{tripId}/expenses/{expenseId}` | Harcamayı sil (yumuşak) | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | — | `expense` | — | LED-01 | AZ-01, BUS-02, WEB-03 | listede |
| 83 | GET | `/v1/trips/{tripId}/settlement` | Borç durumu ve hesaplaşma önerisi | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | LED-02, LED-03 | AZ-01, API-02 | listede |
| 84 | POST | `/v1/trips/{tripId}/transfers` | "Gönderdim" işaretle | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | zorunlu | `expense` | — | LED-03 | BUS-02, AZ-01, AZ-04, API-02, WEB-03 | listede |
| 85 | POST | `/v1/trips/{tripId}/transfers/{transferId}/confirm` | "Aldım" onayı | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | zorunlu | `expense` | — | LED-03 | BUS-01, BUS-02, AZ-01, WEB-03 | listede |
| 86 | POST | `/v1/trips/{tripId}/transfers/{transferId}/dispute` | "Almadım" itirazı | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | zorunlu | `expense` | — | LED-03 | BUS-01, BUS-02, AZ-01, WEB-03 | listede |
| 87 | POST | `/v1/trips/{tripId}/transfers/{transferId}/cancel` | Transfer işaretini geri al | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | zorunlu | `expense` | — | LED-03 | BUS-01, BUS-02, AZ-01, WEB-03 | listede |
| 88 | POST | `/v1/trips/{tripId}/transfers/{transferId}/mark-sent` | İtiraz sonrası yeniden "Gönderdim" | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | zorunlu | `expense` | — | LED-03 | BUS-01, BUS-02, AZ-01, WEB-03 | listede |
| 89 | GET | `/v1/trips/{tripId}/members/{memberId}/payout-info` | Alacaklının IBAN'ı (kopyalamak için) | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | — | `payout-view` | — | LED-04 | AZ-01, AZ-04, API-02, KEY-02, LOG-01, LOG-02, AZ-03 | listede |
| 89a | GET | `/v1/trips/{tripId}/settlement-links` | Açık borç bağlantıları | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `read` | — | LED-07 | AZ-01, AZ-04, API-02 | **eklendi** (25.12.2026) |
| 89b | POST | `/v1/trips/{tripId}/settlement-links` | Borç bağlantısı aç | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed | — | `expense` | — | LED-07 | AZ-01, AZ-04, KEY-01, LOG-01, WEB-03 | **eklendi** (25.12.2026) |
| 89c | DELETE | `/v1/trips/{tripId}/settlement-links/{linkId}` | Borç bağlantısını kapat | misafir / kullanıcı | `organizer`, `co_organizer`, `member`, `guest` | draft, planning, decided, completed, archived, cancelled | — | `write` | — | LED-07 | AZ-01, LOG-01, WEB-03 | **eklendi** (25.12.2026) |
| 89d | POST | `/v1/settlement-links/view` | Bağlantıdan borcunu gör | anonim (kimlik yok sayılır) | — | — | — | `settlement-link` | — | LED-07 | AZ-03, DAT-02, RES-01, WEB-03 | **eklendi** (25.12.2026) |
| 89e | POST | `/v1/settlement-links/transfers` | Bağlantıdan "Gönderdim" | anonim (kimlik yok sayılır) | — | — | zorunlu | `settlement-link` | — | LED-07 | AZ-04, BUS-02, LOG-01, WEB-03 | **eklendi** (25.12.2026) |
| 89f | POST | `/v1/settlement-links/transfers/{transferId}/action` | Bağlantıdan onay, itiraz, geri alma | anonim (kimlik yok sayılır) | — | — | zorunlu | `settlement-link` | — | LED-07 | AZ-04, BUS-01, BUS-02, LOG-01, WEB-03 | **eklendi** (25.12.2026) |
| 90 | GET | `/v1/notifications` | Bildirimlerim | misafir / kullanıcı | — | — | — | `read` | — | NOT-01 | AZ-01, API-05 (P1) | listede |
| 91 | POST | `/v1/notifications/read` | Bildirimleri okundu işaretle | misafir / kullanıcı | — | — | — | `write` | — | NOT-01 | AZ-01, AZ-04, BUS-04, WEB-03 | listede |
| 92 | POST | `/v1/devices` | Push cihazı kaydet | kullanıcı | — | — | — | `write` | — | NOT-03 | LOG-02, INP-01 | listede |
| 93 | DELETE | `/v1/devices/{deviceId}` | Push cihazını sil | kullanıcı | — | — | — | `write` | — | NOT-03 | AZ-01, AZ-04 | yorum |
| 94 | GET | `/v1/share/plans/{shareId}` | Paylaşılan planı görüntüle | anonim (kimlik yok sayılır) | — | — | — | `read` | — | PLC-06 | API-02, AZ-03 | listede |
| 95 | GET | `/r/{token}` | Dış bağlantıya yönlendir (302) | anonim (kenar rota) | — | — | — | `edge` | — | OUT-02, PLC-03, OUT-01 | EXT-01, EXT-02, RES-01, LOG-02 | listede |
| 96 | GET | `/og/trips/{tripId}.png` | Karar sayfası OG görseli | anonim (kenar rota) | — | — | — | `edge` | — | GRP-12 | INP-03, API-02, AZ-04, RES-01 | listede |
| 97 | GET | `/og/invites/{inviteId}.{sig}.png` | Davet linki OG görseli | anonim (kenar rota) | — | — | — | `edge` | — | GRP-12, GRP-02 | AUT-03, AZ-04, INP-03, RES-01 | listede |

**Admin API'si** ([43-openapi-admin.yaml](43-openapi-admin.yaml)):

| # | Yöntem | Yol | Amaç | Kimlik | Admin rolü | Idem. | Hız sınıfı | Yeniden doğrulama | PRD | Kontroller |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | `/admin/v1/auth/csrf` | CSRF token'ı al | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `support`, `admin` | — | `admin-read` | — | — | WEB-03 |
| 2 | POST | `/admin/v1/auth/oidc/start` | SSO girişini başlat | SSO öncesi (girişim çerezi) | — | — | `admin-auth` | — | — | TOK-03, AUT-01, NET-02 |
| 3 | POST | `/admin/v1/auth/oidc/callback` | SSO girişini tamamla | SSO öncesi (girişim çerezi) | — | — | `admin-auth` | — | — | AUT-01, TOK-01, TOK-03, TOK-05, SES-02, AZ-05, LOG-01 |
| 4 | POST | `/admin/v1/auth/reauth` | Yeniden kimlik doğrulama başlat | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `support`, `admin` | — | `admin-auth` | — | — | AUT-01, SES-03 (P1), TOK-03 |
| 4a | POST | `/admin/v1/auth/password/login` | Şifreyle giriş, 1. adım: şifre (oturum açmaz; 21.12.2026) | giriş öncesi (şifre bileti) | — | — | `admin-auth` + `admin-password-pair`, `admin-password-account` (bilinen cihazda yalnız `admin-password-device`) | — | ADM-07 | AUT-01, AUT-02, PWD-04, LOG-01 |
| 4b | POST | `/admin/v1/auth/password/verify` | Şifreyle giriş, 2. adım: kod (oturum açar) | giriş öncesi (şifre bileti) | — | — | `admin-auth` + `admin-password-code` (bilinen cihazda `admin-password-code-device`) | — | ADM-07 | AUT-01, AUT-02, SES-02, LOG-01 |
| 4d | GET | `/admin/v1/auth/methods` | Açık giriş yolları: `sso`, `register`, `phone` (hesap verisi yok; 21.12.2026) | giriş öncesi (anonim) | — | — | `admin-auth` | — | ADM-07 | AUT-01 |
| 4e | POST | `/admin/v1/auth/password/forgot` | Şifre yenileme bağlantısı iste (her durumda aynı 202) | giriş öncesi (anonim) | — | — | `admin-auth` + `admin-recovery-pair`, `admin-recovery-account` | — | ADM-07 | AUT-02, AUT-04, MAIL-01, LOG-01 |
| 4f | POST | `/admin/v1/auth/password/reset` | E-postadaki bağlantıyla yeni şifre (oturum açmaz) | giriş öncesi (anonim) | — | — | `admin-auth` + `admin-recovery-reset` | — | ADM-07 | AUT-04, PWD-01, PWD-03, PWD-04, SES-04, LOG-01 |
| 4g | POST | `/admin/v1/auth/password/register` | Panelden kayıt (her durumda aynı 202; kapalıysa 403) | giriş öncesi (anonim) | — | — | `admin-auth` + `admin-register-ip`, `admin-register-email`, `admin-register-global` | — | ADM-07 | AUT-02, AZ-05, PWD-01, PWD-03, PWD-04, MAIL-01, LOG-01 |
| 4h | POST | `/admin/v1/auth/password/register/confirm` | Kaydı doğrula: rolsüz yerel hesap (oturum açmaz) | giriş öncesi (anonim) | — | — | `admin-auth` + `admin-register-confirm` | — | ADM-07 | AZ-05, AUT-04, LOG-01 |
| 4i | POST | `/admin/v1/auth/phone/start` | Telefonla giriş: SMS kodu iste (her durumda aynı 202; kapalıysa 403; 21.12.2026) | giriş öncesi (anonim) | — | — | `admin-auth` + `admin-phone-ip`, `admin-phone-number`, `admin-phone-global` | — | ADM-07 | AUT-01, AUT-02, RES-01, LOG-01 |
| 4j | POST | `/admin/v1/auth/phone/verify` | Telefonla giriş: SMS kodu (şifre adımıyla aynı bilet; oturum açmaz) | giriş öncesi (şifre bileti) | — | — | `admin-auth` + `admin-phone-verify-ip`, `admin-phone-verify-challenge` | — | ADM-07 | AUT-01, AUT-02, LOG-01 |
| 4c | POST | `/admin/v1/auth/password/reauth` | Şifre + kodla yeniden kimlik doğrulama (yalnız yerel hesap) | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `support`, `admin` | — | `admin-auth` + `admin-password-reauth` | — | ADM-07 | AUT-01, AUT-02, LOG-01, SES-03 (P1) |
| 5 | POST | `/admin/v1/auth/logout` | Çıkış | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `support`, `admin` | — | `admin-write` | — | — | SES-04 |
| 6 | GET | `/admin/v1/me` | Admin oturumum | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `support`, `admin` | — | `admin-read` | — | — | AZ-05 |
| 6a | GET | `/admin/v1/overview` | Genel bakış sayıları (A-01; yalnız sayı, kişisel veri yok; 19.12.2026) | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `support`, `admin` | — | `admin-read` | — | — | AZ-01, AZ-05 |
| 6b | GET | `/admin/v1/catalog/options` | Seçim listeleri: bölge, ilçe, etiket, yeme-içme, belge türü (24.12.2026) | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | ADM-01 | AZ-01 |
| 7 | GET | `/admin/v1/places` | Tesisleri listele | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | — | AZ-01, API-05 (P1) |
| 8 | POST | `/admin/v1/places` | Tesis taslağı oluştur | admin oturumu (SSO + MFA) | `ops_editor` | isteğe bağlı | `admin-write` | — | ADM-01 | INP-01, API-02, BUS-01, LOG-01 |
| 9 | GET | `/admin/v1/places/{placeId}` | Tesis ayrıntısı (taslak + yayın durumu) | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 10 | PATCH | `/admin/v1/places/{placeId}` | Tesis taslağını düzenle | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | API-02, BUS-01, BUS-02, INP-01, LOG-01 |
| 11 | GET | `/admin/v1/places/{placeId}/units` | Ünite listesi | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 12 | POST | `/admin/v1/places/{placeId}/units` | Ünite ekle (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | INP-01, AZ-04, LOG-01 |
| 13 | PATCH | `/admin/v1/units/{unitId}` | Ünite düzenle (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | INP-01, BUS-02, LOG-01 |
| 14 | DELETE | `/admin/v1/units/{unitId}` | Ünite sil (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | BUS-02, LOG-01 |
| 15 | GET | `/admin/v1/places/{placeId}/experiences` | Deneyim listesi | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 16 | POST | `/admin/v1/places/{placeId}/experiences` | Deneyim ekle (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | INP-01, AZ-04, LOG-01 |
| 17 | PATCH | `/admin/v1/experiences/{experienceId}` | Deneyim düzenle (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | INP-01, BUS-02, LOG-01 |
| 18 | DELETE | `/admin/v1/experiences/{experienceId}` | Deneyim sil (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | BUS-02, LOG-01 |
| 19 | GET | `/admin/v1/places/{placeId}/seasons` | Sezon/açıklık listesi | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 20 | POST | `/admin/v1/places/{placeId}/seasons` | Sezon/açıklık ekle (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | INP-01, AZ-04, LOG-01 |
| 21 | PATCH | `/admin/v1/seasons/{seasonId}` | Sezon/açıklık düzenle (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | INP-01, BUS-02, LOG-01 |
| 22 | DELETE | `/admin/v1/seasons/{seasonId}` | Sezon/açıklık sil (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | BUS-02, LOG-01 |
| 23 | GET | `/admin/v1/places/{placeId}/contact-channels` | İletişim kanalı listesi | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 24 | POST | `/admin/v1/places/{placeId}/contact-channels` | İletişim kanalı ekle (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | INP-01, AZ-04, LOG-01, EXT-01 |
| 25 | PATCH | `/admin/v1/contact-channels/{contactChannelId}` | İletişim kanalı düzenle (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | INP-01, BUS-02, LOG-01, EXT-01 |
| 26 | DELETE | `/admin/v1/contact-channels/{contactChannelId}` | İletişim kanalı sil (taslak) | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-01 | BUS-02, LOG-01 |
| 27 | GET | `/admin/v1/places/{placeId}/price-observations` | Fiyat gözlemleri | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 28 | POST | `/admin/v1/places/{placeId}/price-observations` | Fiyat gözlemi ekle | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier` | — | `admin-write` | — | ADM-01, PLC-02 | INP-01, AZ-04, API-02, LOG-01 |
| 29 | DELETE | `/admin/v1/price-observations/{priceObservationId}` | Fiyat gözlemini geri çek | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier` | — | `admin-write` | — | — | LOG-01 |
| 30 | GET | `/admin/v1/places/{placeId}/license` | Belge bilgisi | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | ADM-02 | AZ-01 |
| 30a | GET | `/admin/v1/licenses` | Belgeler: durum, tür, süre (A-05; 24.12.2026) | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | ADM-02 | AZ-01, API-02 |
| 31 | PUT | `/admin/v1/places/{placeId}/license` | Belge bilgisi taslağını kaydet | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-02 | INP-01, BUS-01, LOG-01 |
| 32 | POST | `/admin/v1/places/{placeId}/license/verifications` | KTB doğrulamasını kaydet | admin oturumu (SSO + MFA) | `ops_verifier` | — | `admin-write` | — | ADM-02 | BUS-01, BUS-02, FIL-01, AZ-04, LOG-01 |
| 33 | GET | `/admin/v1/places/{placeId}/license/verifications` | Belge doğrulama geçmişi | admin oturumu (SSO + MFA) | `ops_verifier`, `admin` | — | `admin-read` | — | ADM-02 | AZ-01 |
| 34 | POST | `/admin/v1/places/{placeId}/revisions` | Revizyonu onaya gönder | admin oturumu (SSO + MFA) | `ops_editor` | isteğe bağlı | `admin-write` | — | ADM-01, ADM-02 | BUS-01, BUS-02, LOG-01 |
| 35 | GET | `/admin/v1/revisions` | Onay kuyruğu | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 36 | GET | `/admin/v1/revisions/{revisionId}` | Revizyon ve fark | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 37 | POST | `/admin/v1/revisions/{revisionId}/approve` | Revizyonu onayla ve yayınla | admin oturumu (SSO + MFA) | `ops_verifier` | — | `admin-write` | — | ADM-02, ADM-06 | BUS-01, BUS-02, AZ-02, LOG-01 |
| 38 | POST | `/admin/v1/revisions/{revisionId}/reject` | Revizyonu reddet | admin oturumu (SSO + MFA) | `ops_verifier` | — | `admin-write` | — | ADM-02 | BUS-01, BUS-02, LOG-01 |
| 39 | POST | `/admin/v1/revisions/{revisionId}/withdraw` | Revizyonu geri çek | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | — | BUS-01, BUS-02, LOG-01 |
| 40 | POST | `/admin/v1/places/{placeId}/suspend` | Acil yayından kaldır | admin oturumu (SSO + MFA) | `ops_verifier`, `moderator` | isteğe bağlı | `admin-write` | — | ADM-06 | BUS-01, BUS-05, AZ-03, LOG-01 |
| 41 | POST | `/admin/v1/places/{placeId}/archive` | Tesisi arşivle | admin oturumu (SSO + MFA) | `ops_verifier` | — | `admin-write` | — | — | BUS-01, BUS-02, LOG-01 |
| 42 | POST | `/admin/v1/takedowns/bulk` | Toplu acil kaldırma | admin oturumu (SSO + MFA) | `moderator`, `admin` | zorunlu | `admin-sensitive` | evet | ADM-06, ADM-07 | BUS-04, BUS-05, LOG-01, SES-03 (P1) |
| 43 | POST | `/admin/v1/media/uploads` | Yükleme bileti al (5 dakika) | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` (admin yalnız resmî yazı) | — | `admin-upload` | — | ADM-03, ADM-02 | FIL-01, FIL-02, INP-01, LOG-01 |
| 44 | POST | `/admin/v1/media/{mediaId}/complete` | Yüklemeyi tamamla ve taramaya gönder | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` (admin yalnız resmî yazı) | — | `admin-upload` | — | ADM-03 | FIL-01, FIL-02, BUS-05 |
| 44a | PUT | `/admin/v1/media/{mediaId}/content` | Dosyayı yükle (ham gövde, 5 dakikalık bilet; 24.12.2026) | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` (admin yalnız resmî yazı) | — | `admin-upload` | — | ADM-03 | FIL-01, FIL-02, RES-01, AZ-01 |
| 44b | GET | `/admin/v1/media` | Medya kuyruğu (A-07; 24.12.2026) | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | ADM-03 | AZ-01, API-02 |
| 45 | GET | `/admin/v1/media/{mediaId}` | Medya durumu | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 46 | PATCH | `/admin/v1/media/{mediaId}` | Medya metaverisi | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | — | INP-01, BUS-02 |
| 47 | DELETE | `/admin/v1/media/{mediaId}` | Medyayı sil | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | — | BUS-01, LOG-01 |
| 48 | GET | `/admin/v1/places/{placeId}/media` | Tesis medyası | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | — | AZ-01, API-02 |
| 49 | POST | `/admin/v1/media/{mediaId}/download-url` | Özel medya için kısa ömürlü indirme adresi | admin oturumu (SSO + MFA) | `ops_verifier`, `admin`; resmî yazıda `moderator` da | — | `admin-read` | — | — | FIL-04, AZ-01, LOG-01 |
| 49a | GET | `/admin/v1/media/{mediaId}/content` | Dosyayı indir; kanıt ve hak belgesi yalnız biletle (24.12.2026) | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `moderator`, `admin` | — | `admin-read` | — | ADM-03 | FIL-01, FIL-04, AZ-01, LOG-01 |
| 50 | GET | `/admin/v1/reports` | Kuyruk | admin oturumu (SSO + MFA) | `moderator`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-06 | AZ-01, API-05 (P1) |
| 51 | POST | `/admin/v1/reports` | Resmi uyarı kaydet | admin oturumu (SSO + MFA) | `moderator`, `admin` | isteğe bağlı | `admin-write` | — | ADM-06 | INP-01, LOG-01, AZ-04 |
| 51a | GET | `/admin/v1/reports/assignees` | Bildirimle ilgilenebilecek kişiler (24.12.2026) | admin oturumu (SSO + MFA) | `moderator`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-06 | AZ-01 |
| 52 | GET | `/admin/v1/reports/{reportId}` | Bildirim ayrıntısı | admin oturumu (SSO + MFA) | `moderator`, `ops_verifier`, `admin` | — | `admin-read` | — | — | AZ-01, API-02 |
| 53 | PATCH | `/admin/v1/reports/{reportId}` | Bildirim durumunu güncelle | admin oturumu (SSO + MFA) | `moderator`, `admin` | — | `admin-write` | — | ADM-06 | BUS-01, BUS-02, LOG-01 |
| 54 | GET | `/admin/v1/freshness-tasks` | Tazelik panosu | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-04 | AZ-01 |
| 54a | GET | `/admin/v1/freshness-tasks/summary` | Bölge ve bilgi türüne göre geciken ve yaklaşan kontrol sayısı | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-04 | AZ-01 |
| 54b | POST | `/admin/v1/places/{placeId}/photo-review` | Tesisin fotoğraflarını gözden geçirildi say | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier` | — | `admin-write` | — | ADM-04 | AZ-01, AZ-05, LOG-01 |
| 55 | GET | `/admin/v1/affiliate-partners` | Affiliate partnerler | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 56 | POST | `/admin/v1/affiliate-partners` | Partner ekle | admin oturumu (SSO + MFA) | `admin` | — | `admin-write` | — | ADM-05, OUT-01 | EXT-01, INP-01, LOG-01 |
| 57 | PATCH | `/admin/v1/affiliate-partners/{partnerId}` | Partneri düzenle (takip parametresi değişince yeniden doğrulama, 25.12.2026) | admin oturumu (SSO + MFA) | `admin` | — | `admin-write` | — | ADM-05 | EXT-01, BUS-02, LOG-01 |
| 58 | GET | `/admin/v1/outbound-links` | Dış bağlantılar | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | — | AZ-01 |
| 59 | POST | `/admin/v1/outbound-links` | Dış bağlantı ekle | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier` | — | `admin-write` | — | ADM-05, OUT-02 | EXT-01, INP-01, AZ-04, LOG-01 |
| 60 | PATCH | `/admin/v1/outbound-links/{linkId}` | Dış bağlantıyı düzenle | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier` | — | `admin-write` | — | ADM-05 | EXT-01, BUS-02, LOG-01 |
| 61 | DELETE | `/admin/v1/outbound-links/{linkId}` | Dış bağlantıyı sil | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier` | — | `admin-write` | — | ADM-05 | LOG-01 |
| 61a | GET | `/admin/v1/outbound-domains` | İzinli alan adları | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-05 | AZ-01 |
| 61b | POST | `/admin/v1/outbound-domains/{domain}/revoke` | Alan adını iptal et | admin oturumu (SSO + MFA) + yeniden doğrulama | `ops_verifier`, `admin` | — | `admin-write` | — | ADM-05 | EXT-01, AZ-05, LOG-01 |
| 61c | GET | `/admin/v1/outbound-domain-requests` | Alan adı istekleri | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-05 | AZ-01 |
| 61d | POST | `/admin/v1/outbound-domain-requests` | Alan adı iste | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-write` | — | ADM-05 | EXT-01, INP-01, LOG-01 |
| 61e | POST | `/admin/v1/outbound-domain-requests/{requestId}/approve` | Alan adını onayla | admin oturumu (SSO + MFA) | `ops_verifier`, `admin` (isteyen hariç) | — | `admin-write` | — | ADM-05 | BUS-01, AZ-05, LOG-01 |
| 61f | POST | `/admin/v1/outbound-domain-requests/{requestId}/reject` | Alan adını reddet | admin oturumu (SSO + MFA) | `ops_verifier`, `admin` (isteyen hariç) | — | `admin-write` | — | ADM-05 | BUS-01, LOG-01 |
| 61g | POST | `/admin/v1/outbound-domain-requests/{requestId}/withdraw` | Alan adı isteğini geri çek | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` (yalnız isteyen) | — | `admin-write` | — | ADM-05 | AZ-04, LOG-01 |
| 61h | GET | `/admin/v1/import-sources` | Aday kaynakları | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-17 | AZ-01 |
| 61i | GET | `/admin/v1/import-sources/{sourceCode}/codes` | Kaynaktaki tür kodları | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-17 | AZ-01 |
| 61j | GET | `/admin/v1/import-rules` | Toplama kuralları | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-17 | AZ-01 |
| 61k | POST | `/admin/v1/import-rules` | Kural ekle | admin oturumu (SSO + MFA) | `ops_editor`, `admin` | — | `admin-write` | — | ADM-17 | INP-01, RES-01, LOG-01 |
| 61l | PATCH | `/admin/v1/import-rules/{ruleId}` | Kuralı düzenle | admin oturumu (SSO + MFA) | `ops_editor`, `admin` | — | `admin-write` | — | ADM-17 | INP-01, BUS-02, LOG-01 |
| 61m | DELETE | `/admin/v1/import-rules/{ruleId}` | Kuralı sil | admin oturumu (SSO + MFA) | `ops_editor`, `admin` | — | `admin-write` | — | ADM-17 | BUS-02, LOG-01 |
| 61n | POST | `/admin/v1/import-rules/{ruleId}/run` | Kuralı şimdi çalıştır | admin oturumu (SSO + MFA) | `ops_editor`, `admin` | — | `admin-write` | — | ADM-17 | RES-01, LOG-01 |
| 61o | GET | `/admin/v1/import-runs` | Kural çalışmaları | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-17 | AZ-01 |
| 61p | GET | `/admin/v1/place-candidates` | Aday tesisler | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-17 | AZ-01 |
| 61q | GET | `/admin/v1/place-candidates/{candidateId}` | Aday ayrıntısı | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-17 | AZ-01 |
| 61r | POST | `/admin/v1/place-candidates/{candidateId}/reject` | Adayı reddet | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-17 | BUS-02, DAT-05, LOG-01 |
| 61s | POST | `/admin/v1/place-candidates/{candidateId}/restore` | Adayı geri al | admin oturumu (SSO + MFA) | `ops_editor` | — | `admin-write` | — | ADM-17 | BUS-02, LOG-01 |
| 61t | GET | `/admin/v1/providers` | Ürün sağlayıcıları | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-18 | AZ-01, KEY-01 |
| 61u | PATCH | `/admin/v1/providers/{providerCode}` | Sağlayıcı ayarı ve anahtarı (yeniden doğrulama) | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | — | ADM-18 | KEY-01, AZ-05, LOG-01, BUS-02 |
| 61v | GET | `/admin/v1/providers/{providerCode}/destinations` | Sağlayıcının yer listesi | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-18 | AZ-01 |
| 61w | POST | `/admin/v1/providers/{providerCode}/requests` | Sağlayıcıdan iste (bağlantı denemesi yalnız `admin`) | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-provider` | — | ADM-18 | RES-01, AZ-05, INP-01, LOG-01 |
| 61x | GET | `/admin/v1/provider-requests/{requestId}` | İsteğin sonucu | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-18 | AZ-01, DAT-05 |
| 61y | GET | `/admin/v1/provider-products` | Bağlı ürünler | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-18 | AZ-01 |
| 61z | POST | `/admin/v1/provider-products` | Ürünü tesise bağla | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier` | — | `admin-write` | — | ADM-18 | EXT-01, AZ-05, BUS-01, LOG-01 |
| 61aa | GET | `/admin/v1/provider-calls` | Sağlayıcı çağrıları | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-18 | AZ-01 |
| 61ab | GET | `/admin/v1/provider-bookings` | Satış bildirimleri | admin oturumu (SSO + MFA) | `ops_editor`, `ops_verifier`, `admin` | — | `admin-read` | — | ADM-18 | AZ-01, DAT-01 |
| 62 | GET | `/admin/v1/beta-invites` | Beta davet kodları | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ACC-03 | AZ-01 |
| 63 | POST | `/admin/v1/beta-invites` | Beta davet kodu üret (yeniden doğrulama ister, 25.12.2026) | admin oturumu (SSO + MFA) | `admin` | zorunlu | `admin-sensitive` | — | ACC-03 | AUT-03, AZ-05, SES-03, LOG-01 |
| 64 | DELETE | `/admin/v1/beta-invites/{betaInviteId}` | Beta kodunu iptal et | admin oturumu (SSO + MFA) | `admin` | — | `admin-write` | — | ACC-03 | AUT-03, LOG-01 |
| 65 | GET | `/admin/v1/waitlist` | Bekleme listesi (maskeli) | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ACC-03 | API-02, LOG-02 |
| 65a | POST | `/admin/v1/waitlist/invitations` | Listeden davet et (en çok 50 kişi, kişi başına sonuç; 25.12.2026) | admin oturumu (SSO + MFA) | `admin` | zorunlu | `admin-sensitive` | evet | ACC-03, ADM-09 | AZ-05, BUS-04, BUS-05, LOG-01, LOG-02, SES-03 (P1) |
| 65b | DELETE | `/admin/v1/waitlist/{waitlistEntryId}` | Listeden çıkar | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ACC-03, ADM-09 | AZ-05, LOG-01, SES-03 (P1) |
| 65c | POST | `/admin/v1/waitlist/{waitlistEntryId}/restore` | Listeye geri al | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ACC-03, ADM-09 | AZ-05, LOG-01, SES-03 (P1) |
| 66 | GET | `/admin/v1/flags` | Özellik bayrakları | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-09 | AZ-01 |
| 67 | PUT | `/admin/v1/flags/{flagKey}` | Bayrağı değiştir | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ADM-09 | BUS-02, LOG-01, SES-03 (P1), AZ-05 |
| 67a | GET | `/admin/v1/integrations/login-providers` | Giriş sağlayıcıları: Google, Apple, SMS (sır dönmez; ADM-16, 21.12.2026) | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-16 | AZ-01, KEY-01 |
| 67b | PUT | `/admin/v1/integrations/login-providers/{provider}` | Giriş sağlayıcısını kaydet (sırlar zarfla; 409 `conflict`, 422 `provider-incomplete`) | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ADM-16 | AZ-05, KEY-01, LOG-01, BUS-02 |
| 67c | DELETE | `/admin/v1/integrations/login-providers/{provider}` | Giriş sağlayıcısının ayarını ve sırlarını sil | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ADM-16 | AZ-05, KEY-01, LOG-01 |
| 67d | POST | `/admin/v1/integrations/login-providers/sms/test` | Deneme SMS'i (yalnız çağıranın bağlı numarasına) | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` + `admin-sms-test` | evet | ADM-16 | AZ-05, LOG-01, LOG-02, RES-01 |
| 67e | POST | `/admin/v1/auth/social/{provider}/start` | Google ya da Apple ile giriş, gidiş (`{ authorizationUrl }`; kapalıysa 403 `provider-disabled`) | giriş öncesi (anonim) | — | — | `admin-auth` + `admin-social-ip`, `admin-social-global` | — | ADM-16 | AUT-01, AUT-02, TOK-03 |
| 67f | POST | `/admin/v1/auth/social/google/callback` | Google dönüşü (`{code, state}` + girişim çerezi); şifreli girişin 1. adımıyla aynı bilet | giriş öncesi (anonim) | — | — | `admin-auth` + `admin-social-*` | — | ADM-16 | AUT-01, AUT-02, TOK-01, TOK-03, AZ-05 |
| 67g | POST | `/admin/v1/auth/apple/callback` | Apple `form_post` dönüşü (siteler arası; yalnız 303 `#<devir>` / `#hata`) | giriş öncesi (anonim) | — | — | `admin-auth` + `admin-social-*` | — | ADM-16 | AUT-01, TOK-01, TOK-03 |
| 67h | POST | `/admin/v1/auth/social/apple/finish` | Apple devri (`{handoff}` + girişim çereziyle); aynı bilet | giriş öncesi (anonim) | — | — | `admin-auth` + `admin-social-*` | — | ADM-16 | AUT-01, AUT-02, TOK-03, AZ-05 |
| 67i | DELETE | `/admin/v1/me/identities/{provider}` | Bağlı Google ya da Apple kimliğini kaldır | admin oturumu (SSO + MFA) | beş rolden biri | — | `admin-sensitive` | evet | ADM-16 | AZ-05, LOG-01 |
| 68 | GET | `/admin/v1/settings` | Ayarlar | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-09 | AZ-01 |
| 69 | PUT | `/admin/v1/settings/{settingKey}` | Ayarı değiştir | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ADM-09 | INP-01, BUS-02, LOG-01, SES-03 (P1) |
| 70 | GET | `/admin/v1/config-versions` | Bayrak/ayar sürüm geçmişi | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-09 | AZ-01 |
| 71 | POST | `/admin/v1/config-versions/{configVersionId}/rollback` | Önceki sürüme dön | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ADM-09 | BUS-02, LOG-01, SES-03 (P1) |
| 72 | GET | `/admin/v1/ranking-versions` | Sıralama sürümleri | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | RAD-08, ADM-09 | AZ-01 |
| 73 | POST | `/admin/v1/ranking-versions` | Sıralama sürümü taslağı | admin oturumu (SSO + MFA) | `admin` | — | `admin-write` | — | ADM-09, RAD-08 | INP-01, LOG-01 |
| 74 | POST | `/admin/v1/ranking-versions/{rankingVersionId}/activate` | Sıralama sürümünü etkinleştir | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ADM-09, RAD-08 | BUS-01, LOG-01, SES-03 (P1) |
| 75 | GET | `/admin/v1/ai/budget` | AI bütçesi | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-09, AI-03 | AI-03 |
| 76 | PUT | `/admin/v1/ai/budget` | AI bütçesini değiştir | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ADM-09, AI-03 | AI-03, BUS-02, LOG-01, SES-03 (P1) |
| 77 | GET | `/admin/v1/ai/usage` | AI kullanım özeti | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | AI-03 | AI-03, API-02 |
| 77a | GET | `/admin/v1/ai/status` | AI servisinin durumu, engeller, devre kesici, sürümler, eval (25.12.2026) | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-09, AI-03 | AI-03, EXC-01, LOG-02 |
| 77b | POST | `/admin/v1/ai/narration-breaker/close` | Anlatım devre kesicisini kapat (25.12.2026) | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | AI-03 | AI-03, BUS-02, LOG-01, SES-03 (P1) |
| 77c | GET | `/admin/v1/ai/prices` | Model fiyatları (25.12.2026) | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | AI-03 | AI-03 |
| 77d | POST | `/admin/v1/ai/prices` | Model fiyatı yaz (25.12.2026) | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | AI-03 | AI-03, BUS-02, LOG-01, SES-03 (P1) |
| 77e | GET | `/admin/v1/ai/calls` | AI istek kaydı; metin ve kişi yok (25.12.2026) | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | AI-03 | AI-03, API-02, LOG-02 |
| 78 | GET | `/admin/v1/audit-logs` | Denetim kaydı sorgusu; `placeId` süzgeci bir tesisin bütün kayıtlarını getirir (24.12.2026) | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-07 | LOG-01, LOG-02, AZ-01, API-05 (P1) |
| 79 | GET | `/admin/v1/audit-logs/{auditLogId}` | Denetim kaydı | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-07 | LOG-01, AZ-01 |
| 80 | GET | `/admin/v1/admin-users` | Admin kullanıcıları | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-07 | AZ-05 |
| 81 | GET | `/admin/v1/admin-users/{adminUserId}` | Admin kullanıcısı | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-07 | AZ-05 |
| 82 | POST | `/admin/v1/role-change-requests` | Rol değişikliği talep et | admin oturumu (SSO + MFA) | `admin` | isteğe bağlı | `admin-sensitive` | evet | ADM-07 | AZ-05, BUS-01, LOG-01, SES-03 (P1) |
| 83 | GET | `/admin/v1/role-change-requests` | Rol talepleri | admin oturumu (SSO + MFA) | `admin` | — | `admin-read` | — | ADM-07 | AZ-05 |
| 84 | POST | `/admin/v1/role-change-requests/{requestId}/approve` | Rol talebini onayla | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ADM-07 | AZ-05, BUS-01, BUS-02, SES-02, SES-04, LOG-01 |
| 85 | POST | `/admin/v1/role-change-requests/{requestId}/reject` | Rol talebini reddet | admin oturumu (SSO + MFA) | `admin` | — | `admin-write` | — | ADM-07 | AZ-05, LOG-01 |
| 86 | POST | `/admin/v1/admin-users/{adminUserId}/deactivate` | Admin kullanıcısını devre dışı bırak | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ADM-07 | AZ-05, SES-04, TOK-05, LOG-01 |
| 87 | POST | `/admin/v1/support/users/search` | Kullanıcı bul (tam e-posta eşleşmesi; adres gövdede, 25.12.2026) | admin oturumu (SSO + MFA) | `support`, `admin` | — | `admin-support-search` | — | ADM-08 | API-02, PRS-01, LOG-01, LOG-02 |
| 88 | GET | `/admin/v1/support/users/{userId}` | Kullanıcı (maskeli) | admin oturumu (SSO + MFA) | `support`, `admin` | — | `admin-read` | — | ADM-08 | API-02, LOG-01 |
| 89 | POST | `/admin/v1/support/users/{userId}/unmask` | Maskeyi kaldır (gerekçeli) | admin oturumu (SSO + MFA) | `admin` | — | `admin-sensitive` | evet | ADM-08 | API-02, LOG-01, LOG-02, SES-03 (P1) |
| 90 | GET | `/admin/v1/support/trips/{tripId}` | Grup planı (maskeli) | admin oturumu (SSO + MFA) | `support`, `admin` | — | `admin-read` | — | ADM-08 | API-02, LOG-01 |
| 91 | POST | `/admin/v1/support/trips/{tripId}/member-merges` | Misafir üyeleri birleştir | admin oturumu (SSO + MFA) | `support` | zorunlu | `admin-sensitive` | evet | ADM-08, GRP-03 | AZ-04, BUS-02, BUS-04, SES-04, LOG-01, SES-03 (P1) |
| 92 | POST | `/admin/v1/support/deletion-requests` | Hesap silme talebi işle | admin oturumu (SSO + MFA) | `support` | zorunlu | `admin-sensitive` | evet | ADM-08, ACC-05 | SES-04, LOG-01, SES-03 (P1) |

### Açık soru

- **Plan oylaması seçeneği, karar ve grup radarı yanıtları** yalnız ilgili planın üyelerine dönüyor. Grup radarı sonucunun (üye kısıtlarını içerdiği için) 30 gün saklanıp saklanmayacağı [41-data-model.md](41-data-model.md) ile birlikte netleşmeli.
- **İki kenar rotası (`/og/...`)** `api` sürecinde. Görsel üretimi CPU yoğunsa ayrı bir işçiye taşınabilir; karar yük testine bağlı.

---

## 10. Admin API

### Doğrulanmış

**PRD §10 ve ADM hikâyeleri** ([30-prd.md](30-prd.md)):

- Admin ayrı host'ta ve `/admin/v1` altında; ayrı OpenAPI belgesi (Ek A.8).
- SSO + MFA (ADM-07 AC1).
- Hassas işlemlerde yeniden kimlik doğrulama (ADM-07 AC2).
- Değiştirilemez denetim kaydı (ADM-07 AC3).
- Rol değişikliğinde ikinci admin onayı.
- Taslağı gönderen onaylayamaz (ADM-02 AC3).
- Acil kaldırma tek kişiyle yapılabilir (ADM-06).

**[40-architecture.md](40-architecture.md) §8.4, §8.7 ve ADR-006:**

- `api-admin` aynı kod tabanından ayrı süreçtir, yalnız `/admin/v1` kaydeder ve yalnız özel ağda, zero-trust arkasında dinler.
- Admin ayrı iç alan adındadır (`https://admin.<iç-alan>`); CORS yok.
- Çerezler:
  - `__Host-asid`: HttpOnly, Secure, SameSite=Strict.
  - OIDC dönüşü için 10 dakikalık `__Host-aoidc` (SameSite=Lax).

**ADM-S'te uygulanan (19.12.2026):**

- `api-admin` ayrı giriş noktası (`dist/src/admin-main.js`) ve ayrı veritabanı rolü (`app_admin`; yalnız admin kimliği, oturumu, SSO girişimi tabloları ile denetim ve güvenlik olayı yazma; katalog ve kullanıcı tablolarına erişemez).
- Rolsüz admin (ilk SSO girişinde JIT kaydı): yalnız `x-admin-allow-roleless` işaretli üç işlem (CSRF token'ı, oturumum, çıkış). Genel bakış dahil diğer uçlarda 403 `forbidden`. İlk `admin` rolü operatör komutuyla (`admin-grant`) bir kez verilir.
- MFA kanıtı ID token'daki `amr` (varsayılan `mfa`) ya da yapılandırılmış `acr` değeridir; yoksa giriş 401 `mfa-required`, kayıt açılmaz.
- Yeniden doğrulama: `prompt=login` ve `max_age=0`; dönüşte aynı IdP hesabı ve girişimden sonraki `auth_time` gerekir. Başka hesap ya da eski `auth_time` reddedilir, oturum açık kalır. 5 dakika geçerlidir.
- **Google Workspace (G-27, 25.12.2026).** Kaynaklar (erişim 25.12.2026): [Google security bundle](https://developers.google.com/identity/siwg/security-bundle), [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect).
  - Google `amr` ve `auth_time`'ı yalnız `claims` ile istenirse ve istemcinin ayarında açıksa verir; uygulamanın yayımlanmış ve doğrulanmış olması gerekir. Yetki isteği ikisini de ister (`ADMIN_OIDC_ESSENTIAL_CLAIMS`; Google'da varsayılan). Gelmezse giriş `mfa-required` ile kapalı kalır.
  - `ADMIN_OIDC_HOSTED_DOMAIN` Google'da zorunludur, yoksa panel süreci başlamaz. Yalnız imzalı ID token'daki `hd` sayılır; e-postanın alan adı kanıt değildir. Eşleşmeyen hesap 401 alır, kayıt açılmaz.
  - **Sınır:** Google, hesap için yeniden doğrulama isteğini desteklemediğini yazıyor; `prompt=login` ve `max_age` belgede yok. Dönen `auth_time` eski kalırsa yeniden doğrulama reddedilir. Yani kurumsal SSO'yla giren bir yönetici Google'da hassas işlemi yapamaz (güvenli yönde kapalı). Panelin kendi "Google ile giriş" yolu (ADM-16) bu sorunu yaşamaz: `hd` denetimi ve panelin kendi doğrulayıcı kodu vardır.
  - Gerçek Google hesabıyla denenmedi (**test edilmedi**); yerel taklit IdP ile sınandı.
- Sorgu parametreleri kapalı listedir: tanımsız parametre 422 (oturum uçlarına da `422` yanıtı eklendi).

**Şifreli giriş: arka uç (ADM-S dilim A, 21.12.2026):**

Sahip kararı (21.12.2026): panelde klasik kullanıcı adı + şifre girişi olacak. Bu dilim yalnız arka uçtur; panel ekranı ayrı dilimdir (aşağıda "Açık soru"). Kod: `apps/api/src/modules/backoffice/admin-password.ts`, `apps/api/src/platform/{password-hash,password-policy,totp}.ts`, `apps/api/src/cli/admin-local.ts`; şema [41-data-model.md](41-data-model.md) §3.1 (0064). Kontrol kimlikleri sahibin güvenlik kataloğundaki kartlardır.

- **Kimlik.** Yerel hesap bir `identity.admin_user` satırıdır (`idp_issuer = 'urn:travel:admin-local'`, `idp_subject` rastgele). SSO akışı değişmedi; iki yol aynı oturum tablosunu, aynı çerezleri (`__Host-asid`, `__Host-acsrf`), aynı rol kapısını ve aynı boşta 30 dk / mutlak 8 saat sürelerini kullanır. `AdminMe.authMethod` (`sso` ya da `password`) hesabın yolunu söyler; panel yeniden doğrulamada buna göre uç seçer.
- **İki adım (AUT-01).**

  | Adım | Uç | Girdi | Sonuç |
  | --- | --- | --- | --- |
  | 1 | `POST /admin/v1/auth/password/login` | `identifier` (kullanıcı adı ya da e-posta), `password` | Oturum **açılmaz**. 10 dakikalık bilet çerezi `__Host-apwd` (HttpOnly, Secure, SameSite=Strict) ve `next`: `totp` ya da `enroll`. İlk girişte `enrollment.secret` (base32) ve `enrollment.otpauthUri` döner. |
  | 2 | `POST /admin/v1/auth/password/verify` | `code` (6 hane) | Bilet + doğru kod oturumu açar (`amr`: `pwd`, `otp`), bilet çerezi silinir, yanıt `AdminMe`. İlk girişte doğrulayıcı kaydı aynı adımda tamamlanır. |

  Yalnız bilet çerezi taşıyan istek hiçbir oturumlu uca erişemez (401). Bilet veritabanında yalnız özetiyle durur ve çerezi alan tarayıcıya bağlıdır.
- **TOTP.** RFC 6238, SHA-1, 6 hane, 30 saniye, ±1 adım. Kabul edilen adım saklanır: aynı ya da daha eski adımın kodu ikinci kez kabul edilmez. Sır veritabanında AES-256-GCM ile şifreli durur; anahtar admin `ADMIN_PEPPER` değerinden HKDF ile ayrı etiketle türetilir (yeni ortam değişkeni yok). Doğrulayıcı uygulamada görünen ad panelin alan adıdır (`ADMIN_PUBLIC_ORIGIN`).
- **Şifre (PWD-01, PWD-03, PWD-04).** En az 12, en çok 128 karakter; bileşim kuralı yok. Yaygın şifreler, tekrar ve klavye sırası kalıpları ile kullanıcı adı, e-posta, görünen ad, ürün kod adı ve panel alan adını içeren şifreler reddedilir; liste yüklenemezse şifre kabul edilmez. Özet Argon2id (19 MiB, 2 geçiş, 1 iş parçacığı; Node.js yerleşik `crypto.argon2`, yeni bağımlılık yok); maliyet sürümlüdür ve başarılı girişte eski maliyetli özet yenilenir. Eşzamanlı özet hesabı sınırlıdır; sıra dolarsa 503 (RES-01).
- **Deneme sınırları (AUT-02).** IP sınıfı `admin-auth` kapıda geçerlidir. Ek olarak:

  | Sınıf | Anahtar | Sınır |
  | --- | --- | --- |
  | `admin-password-pair` | kimlik + IP | 10 / 15 dk |
  | `admin-password-account` | kimlik (kullanıcı adı ya da e-posta) | 50 / saat, 200 / gün |
  | `admin-password-code` | hesap (girişte kod denemesi) | 8 / 10 dk, 100 / gün |
  | `admin-password-code-device` | bilinen cihaz (girişte kod denemesi; hesap sayacının yerine) | 8 / 10 dk, 50 / gün |
  | `admin-password-reauth` | hesap (açık oturumda yeniden doğrulama) | 8 / 10 dk, 100 / gün |
  | `admin-password-device` | bilinen cihaz (şifre adımı; çift ve kimlik sayacının yerine) | 10 / 15 dk, 50 / gün |

  Kimlik, hesap var olsun olmasın aynı anahtarla sayılır. Sayaç deposu yoksa giriş reddedilir (503). Bir bilette 5. yanlış kod bileti bitirir. Kalıcı hesap kilidi yoktur; sınır dolunca 429 ve `Retry-After` döner.
- **Bilinen cihaz (AUT-02 "meşru kurtarma"; G-105, 21.12.2026).** Giriş tamamlanınca tarayıcıya `__Host-adev` çerezi yazılır (HttpOnly, Secure, SameSite=Strict, 90 gün; her girişte süresi uzar). Değeri rastgele bir cihaz kimliği ve HMAC-SHA-256 imzasıdır; imza hesaba ve şifrenin son değişim anına bağlıdır (anahtar `ADMIN_PEPPER` değerinden ayrı etiketle türetilir; sunucuda saklanan bir kayıt yok).
  - Bu çerezi taşıyan şifre denemesi kimlik + IP ve kimlik sayacına değil cihazın kendi sayacına yazılır. Kullanıcı adını bilen biri hesabın genel bütçesini doldursa da sahibi daha önce giriş yaptığı tarayıcıdan girebilir; yalnız yeni bir tarayıcı pencere boyunca bekler.
  - Çerez oturum değildir ve hiçbir adımı atlatmaz: şifre ve kod yine istenir. Başka hesapta, imzası bozukken ve şifre değişince geçmez. Çıkışta silinmez. Çalınan çerez en çok cihaz sayacı kadar deneme verir.
  - Aynı tarayıcıda ikinci bir yerel hesapla giriş çerezi o hesaba çevirir (tek çerez); ilk hesap o tarayıcıda yeniden "yeni tarayıcı" sayılır.
  - Kapsamadığı durum: IP sınıfı `admin-auth` (IP başına 10 dakikada 20) kapıda herkese uygulanır; aynı çıkış IP'sini paylaşan biri bu bütçeyi doldurursa bilinen cihaz da o IP'den bekler.
- **Yanıtlar.**

  | Durum | Yanıt |
  | --- | --- |
  | Hesap yok, şifre yanlış, hesap devre dışı ya da hesap SSO hesabı | Aynı 401 `unauthenticated`; hesap yokken de aynı maliyette özet hesaplanır. |
  | Bilet yok, başka tarayıcıya ait, süresi geçmiş ya da kullanılmış; 5. yanlış kod | 401 `unauthenticated`; bilet çerezi silinir, istemci şifre adımına döner. |
  | Kod yanlış, bilet açık | 401 `mfa-required`; istemci kodu yeniden sorar. |
  | Yeniden doğrulamada şifre ya da kod yanlış; hesap SSO hesabı | 401 `reauth-required`; oturum açık kalır, pencere açılmaz. |
  | Sınır aşıldı | 429 `rate-limited` |

  Neden istemciye ayrıştırılmaz; sabit neden koduyla `auth.admin_password.failed` güvenlik olayına yazılır (LOG-02). Kimlik olayda yalnız HMAC olarak durur; şifre, kod ve sır hiçbir kayda girmez.
- **Yeniden doğrulama (ADM-07 AC2).** `POST /admin/v1/auth/password/reauth`: açık oturum, CSRF token'ı, `password` ve `code`. Başarılıysa `reauthValidUntil` 5 dakika ileri alınır. SSO hesabı bu ucu kullanamaz; kendi ucu `POST /admin/v1/auth/reauth` değişmedi.
- **Hesap yönetimi (AUT-04).** Yerel hesabı yalnız operatör komutu açar, şifresini değiştirir ve doğrulayıcısını sıfırlar:

  ```bash
  pnpm --filter @travel/api admin-local -- create --username <ad> --email <e-posta> --name "<görünen ad>"
  pnpm --filter @travel/api admin-local -- set-password --username <ad>
  pnpm --filter @travel/api admin-local -- reset-mfa --username <ad>
  ```

  Komut tablonun sahibiyle (`DATABASE_URL_MIGRATOR`) bağlanır ve hedef veritabanını ekrana yazar. Şifre argüman olarak alınmaz; uçbirimde yankısız sorulur ve panelle aynı politikadan geçer. Hesap rolsüz açılır; rol `admin-grant` ya da ikinci admin onayıyla verilir. Şifre değişince ve doğrulayıcı sıfırlanınca hesabın açık oturumları ve bekleyen biletleri veritabanı tetikleyicisiyle kapanır. Panel süreci (`app_admin`) hesap açamaz, şifre zamanını ve doğrulayıcı sırrını değiştiremez. Her çalışma denetim kaydına yazılır (`backoffice.admin_user.create`, `backoffice.admin_password.set`, `backoffice.admin_totp.reset`).
- **Denetim kaydı (LOG-01).** Giriş `backoffice.admin_session.login` (`method: password`), doğrulayıcı kaydı `backoffice.admin_totp.enroll`, yeniden doğrulama `backoffice.admin_session.reauth`.
- **Test.** `apps/api/test/admin-password.int.test.ts` (10 senaryo), `apps/api/test/unit/{password-hash,password-policy,totp}.unit.test.ts` (TOTP için RFC 4226 ve RFC 6238 test vektörleri), `packages/db/test/migrations.int.test.ts` (0064).

**Panelden kayıt ve e-postayla şifre yenileme: arka uç (ADM-14, 21.12.2026):**

Kod: `apps/api/src/modules/backoffice/admin-local-accounts.ts`, `admin-auth.controller.ts`; şablonlar `apps/api/src/modules/notifications/templates.ts`; şema [41-data-model.md](41-data-model.md) §3.1 (0065). Panel ekranları (`/giris` içindeki kayıt ve şifremi unuttum formları, `/giris/dogrula`, `/giris/sifre-yenile`) bu uçları çağırır; panel tarafı ayrı dilimdir.

- **Uçlar.**

  | Uç | Girdi | Başarı | Hatalar |
  | --- | --- | --- | --- |
  | `GET /admin/v1/auth/methods` | — | 200 `{ sso, register }`, `private, no-store` | 429 |
  | `POST /admin/v1/auth/password/forgot` | `identifier` (kullanıcı adı ya da e-posta) | 202, gövde yok; hesap olsun olmasın aynı | 422, 429, 503 |
  | `POST /admin/v1/auth/password/reset` | `token`, `password` | 204; oturum açılmaz | 400 `invalid-token`, 422 (`/token` `format`; `/password` politika kodu), 429, 503 |
  | `POST /admin/v1/auth/password/register` | `username`, `email`, `name`, `password` | 202, gövde yok; adres ya da kullanıcı adı kayıtlı olsun olmasın aynı | 403 `registration-closed`, 422, 429, 503 |
  | `POST /admin/v1/auth/password/register/confirm` | `token`, `password` (kayıtta seçilen; 0094) | 204; rolsüz hesap açılır, oturum açılmaz | 400 `invalid-token`, 409 `conflict`, 422 (`/password` `mismatch`: bağlantı harcanmaz), 429 |

  Dört yazma ucu `admin-auth` kapısından geçer: `Origin` panelin origin'i olmalı, `Sec-Fetch-Site` varsa `same-origin` (WEB-03). Oturum ve CSRF token'ı yoktur.
- **Bağlantı (AUT-04, MAIL-01).** 256 bitlik rastgele token, 43 karakter base64url. Veritabanında yalnız SHA-256 özeti durur; e-postaya worker'ın çözebildiği zarf şifreli gizli yükle gider (EmailOutbox ile aynı anahtar ve bağlam). Bağlantı `<ADMIN_PUBLIC_ORIGIN>/giris/sifre-yenile#<token>` ve `<ADMIN_PUBLIC_ORIGIN>/giris/dogrula#<token>`; origin worker'ın `ADMIN_PUBLIC_ORIGIN` ayarından gelir, istekteki `Host` ya da `X-Forwarded-Host` hiçbir yere yazılmaz. Token `#` sonrasında olduğu için sunucu günlüğüne, vekile ve `Referer`'a gitmez. Şifre yenileme bağlantısı 30, kayıt bağlantısı 60 dakika geçerlidir; tek kullanımlıktır; aynı hesap (yenileme) ya da aynı adres (kayıt) için yeni istek öncekini geçersiz kılar. Kayıt bağlantısı yenileme ucunda, yenileme bağlantısı doğrulama ucunda geçmez (ayrı tablolar). E-posta satırının son geçerlilik anı bağlantının bitiş anıyla aynıdır: geç kalan e-posta gönderilmez.
- **Aynı yanıt (AUT-02).**
  - Yenileme isteği: hesap yok, devre dışı ya da yalnız SSO hesabıysa aynı 202 döner, e-posta gitmez, bağlantı yazılmaz. İki dalda da token üretilip şifrelenir.
  - Kayıt isteği: adres herhangi bir admin hesabındaysa (yerel ya da SSO) kayıt yazılmaz; adrese bağlantısız "hesabınız zaten var" bildirimi gider. Kullanıcı adı alınmışsa kayıt yazılır ve doğrulama e-postası gider; doğrulama `409 conflict` verir. İki dalda da Argon2id ile aynı maliyette iş yapılır (kayıtlı adreste sahte özet).
  - Neden yalnız güvenlik olayında: `auth.admin_recovery.failed` (`unknown_account`, `disabled`, `token_invalid`, `token_raced`), `auth.admin_register.failed` (`existing_email`, `conflict`, `token_invalid`, `wrong_password`). Başarılar: `auth.admin_recovery.requested`, `auth.admin_password.reset`, `auth.admin_register.requested`, `auth.admin_register.completed`. Kimlik olayda yalnız HMAC; token, şifre ve adres hiçbir kayda girmez.
- **Şifre yenileme (AUT-04, SES-04).** Tüketim migrator sahipli tek fonksiyonla yapılır (`identity.admin_reset_password`): bağlantı tek kez tüketilir, özet yazılır, şifre zamanı ilerler; 0064 tetikleyicisi aynı transaction'da hesabın açık oturumlarını ve bekleyen giriş biletlerini kapatır. Doğrulayıcı uygulama (TOTP) değişmez; oturum açılmaz; panel giriş ekranına döner. Eşzamanlı iki tüketimden yalnız biri kazanır (öteki `invalid-token`). Hesap sahibine bağlantısız `admin_password_changed` bildirimi aynı transaction'da kuyruğa yazılır. Denetim kaydı `backoffice.admin_password.reset` (`via: email_link`).
- **Şifre politikası (PWD-01, PWD-03).** Operatör komutu ve şifreli girişle aynı: 12–128 karakter; yaygın şifre, tekrar ve sıra kalıpları; kullanıcı adı, e-posta, görünen ad, ürün kod adı ve panel alan adı reddedilir. Red `422` ve `errors[].pointer = /password`, `code` ∈ `too-short`, `too-long`, `common`, `context`. Zayıf şifre bağlantıyı tüketmez. Liste yüklenemezse 503.
- **Kayıt (AZ-05).** Alan kuralları: `/username` `format` (3–32 karakter; küçük harf, rakam, `.`, `-`, `_`; harf ya da rakamla başlar; büyük harf küçültülür), `/email` `format` (yalnız ASCII, küçük harfe indirilir) ya da `email-domain` (izinli alan adı listesi dışında), `/name` `format` (1–80 karakter, kenar boşlukları kırpılır, denetim ve yön karakteri yok). Şifre istek anında Argon2id ile özetlenir; özet yalnız bekleyen kayıtta durur, kayıt bitince silinir. Doğrulamada `identity.admin_complete_registration` rolsüz yerel hesabı ve şifresini açar (`urn:travel:admin-local`, rastgele `idp_subject`); ilk girişte doğrulayıcı kurulur (ADM-13); rol yalnız ikinci admin onayıyla verilir (ADM-07). Denetim kaydı `backoffice.admin_user.create` (`method: password`, `via: register`, `roles: []`).
- **Kayıt kapısı.** `ADMIN_REGISTER_EMAIL_DOMAINS` (virgülle ayrılmış alan adları, küçük harfe indirilir; en çok 50): girilmişse yalnız bu alan adları; girilmemişse local/ci'de her alan adı, staging/prod'da kayıt kapalı (`403 registration-closed`). `GET /admin/v1/auth/methods` `register` değeri bu kapı ve e-posta anahtarlarının varlığıdır.
- **E-posta (MAIL-01).** Dört düz metin şablonu, kategori `security`: `admin_register_verify` (bağlantılı), `admin_register_exists` (bağlantısız; giriş sayfası adresi), `admin_password_reset` (bağlantılı), `admin_password_changed` (bağlantısız; giriş sayfası adresi). Ad ve kullanıcı adı e-postaya yazılmaz. Worker'da `ADMIN_PUBLIC_ORIGIN` yoksa bu dört e-posta gönderilmez (`last_error_code = template_origin_missing`), öteki e-postalar etkilenmez. Panel süreci kuyruğa yalnız `identity.admin_enqueue_email` ile yazar: yalnız bu dört şablon, alıcı bekleyen kaydın ya da bir admin hesabının adresi; e-posta satırı ve `email.queued` olayı aynı transaction'da.
- **E-posta anahtarları (KEY-01).** Panel süreci worker ile aynı `EMAIL_SECRET_KEK`, `EMAIL_SECRET_KEK_VERSION`, `EMAIL_ADDRESS_HMAC_KEY` değerlerini kullanır; üçü birden girilir ya da hiçbiri (yarım ayar süreci durdurur) ve admin anahtarlarından (`ADMIN_RATE_LIMIT_KEY`, `ADMIN_CSRF_KEY`, `ADMIN_PEPPER`) farklı olmalıdır. Girilmemişse panel başlar; yenileme, yeni şifre ve kayıt `503 service-unavailable` döner, `register: false` görünür.
- **Hız sınırları (AUT-02, RES-01; Varsayım).** IP sınıfı `admin-auth` kapıda. Ek olarak, şifre özetinden ve e-postadan önce:

  | Sınıf | Anahtar | Sınır |
  | --- | --- | --- |
  | `admin-recovery-pair` | kimlik + IP (yenileme isteği) | 5 / 15 dk |
  | `admin-recovery-account` | kimlik (yenileme isteği, bütün IP'lerden) | 3 / saat, 6 / gün |
  | `admin-recovery-reset` | IP (yeni şifre) | 10 / 15 dk |
  | `admin-register-ip` | IP (kayıt) | 5 / saat, 20 / gün |
  | `admin-register-email` | adres (kayıt) | 3 / gün |
  | `admin-register-global` | bütün kayıtlar | 100 / gün |
  | `admin-register-confirm` | IP (doğrulama) | 10 / 15 dk |
  | `admin-register-confirm-link` | bağlantı (doğrulama; şifre denemesi) | 5 / saat |

  Kimlik ve adres, hesap var olsun olmasın aynı anahtarla sayılır. Sayaç deposu yoksa istek reddedilir (503).
- **SSO isteğe bağlı (Karar 30).** Altı `ADMIN_OIDC_*` değerinin (`ISSUER`, `CLIENT_ID`, `CLIENT_SECRET`, `AUTHORIZATION_ENDPOINT`, `TOKEN_ENDPOINT`, `JWKS_URI`) hiçbiri girilmemişse panel SSO'suz başlar: `GET /admin/v1/auth/methods` `sso: false` döner; SSO başlatma, dönüş ve SSO ile yeniden doğrulama girişim yazmadan ve IdP'ye gitmeden `403 sso-disabled` döner. Bir kısmı girilmişse süreç başlamaz (EXC-01): `ADMIN_OIDC_* ayarı yarım: SSO için altı değerin hepsi girilir, kapatmak için hiçbiri (eksik: <adlar>)`. Şifreli giriş, kod ve şifreyle yeniden doğrulama etkilenmez. SSO ile açılmış hesap SSO kapalıyken giriş yapamaz (şifresi yok; şifreli giriş bilinmeyen hesapla aynı 401 verir); açık oturumu süresi dolana kadar sürer, SSO ile yeniden doğrulama yapamaz.
- **Test.** `apps/api/test/admin-account-recovery.int.test.ts` (12 senaryo), `apps/api/test/admin-sso-off.int.test.ts` (4 senaryo), `apps/api/test/unit/admin.unit.test.ts` (yapılandırma ve kayıt kapısı), `apps/api/test/unit/worker.unit.test.ts` (dört şablon, worker `ADMIN_PUBLIC_ORIGIN`), `packages/db/test/migrations.int.test.ts` (0065).

**Panelde telefonla giriş: arka uç (ADM-15; G-104, Karar 31; 21.12.2026):**

Kod: `apps/api/src/modules/backoffice/admin-phone.ts`, `admin-auth.controller.ts`, `admin-password.ts` (`openTicket`); SMS işi `apps/api/src/modules/notifications/sms-send.handler.ts`, `sms-transport.ts`; numara biçimi `apps/api/src/platform/phone.ts`; şema [41-data-model.md](41-data-model.md) §3.1 (0066). Panel ekranı (`/giris` telefon sekmesi) bu uçları çağırır; panel tarafı ayrı dilimdir.

- **Telefon birinci adımdır (AUT-01).** Doğru SMS kodu şifreli girişin 1. adımıyla aynı yanıtı ve aynı bilet çerezini (`__Host-apwd`) verir; oturum `POST /admin/v1/auth/password/verify` ile doğrulayıcı kodu girilince açılır, ilk girişte doğrulayıcı kaydı istenir. Oturumun `amr` değeri `sms` + `otp` (şifreyle `pwd` + `otp`); `authMethod` yine `password` (yerel hesap). Denetim kaydı `backoffice.admin_session.login` `method: phone`. SMS kodu doğrulayıcının yerine geçmez; SIM değiştirme saldırısı tek başına oturum açtırmaz.
- **Uçlar.**

  | Uç | Girdi | Başarı | Hatalar |
  | --- | --- | --- | --- |
  | `GET /admin/v1/auth/methods` | — | 200 `{ sso, register, phone }` | 429 |
  | `POST /admin/v1/auth/phone/start` | `phone` (E.164; boşluk, tire, nokta, parantez atılır) | 202 `{ challenge }` (43 karakter base64url); numara bağlı olsun olmasın, hesap devre dışı olsun olmasın aynı | 403 `phone-disabled`, 403 `csrf-failed`, 422 (`/phone` `format` ya da `phone-country`), 429, 503 |
  | `POST /admin/v1/auth/phone/verify` | `challenge`, `code` (6 hane) | 200 `AdminPasswordLoginResult` (`next: totp` ya da `enroll` + `enrollment`) ve `__Host-apwd` çerezi | 401 `unauthenticated` (yanlış, süresi geçmiş, kullanılmış, yeni istekle geçersizleşmiş, bilinmeyen girişim; devre dışı hesap), 403 `phone-disabled`, 422 (gövde şeması: kod 6 hane değil), 429 |
  | `GET /admin/v1/me` | — | `AdminMe` + `phone`: maskeli numara (`+90 5** *** ** 00`) ya da null | 401 |

  İki yazma ucu `admin-auth` kapısından geçer: `Origin` panelin origin'i olmalı, `Sec-Fetch-Site` varsa `same-origin` (WEB-03).
- **Kod.** 6 hane (`randomInt`), 5 dakika geçerli, tek kullanımlık; en çok 5 yanlış (5. yanlış girişimi bitirir, yeni kod istenir); aynı hesap için yeni istek bekleyen girişimi `superseded` yapar. Veritabanında ne challenge ne kod durur: challenge'ın SHA-256 özeti, kodun HMAC'i (anahtar `ADMIN_PEPPER`'dan ayrı etiketle türetilir ve girişim kimliğine bağlıdır). Doğrulama hesap satırını kilitler; aynı kod iki bilet açmaz.
- **Aynı yanıt (AUT-02).** Bilinmeyen numarada ve devre dışı hesapta da kod üretilir, özetlenir ve zarf şifrelenir; girişim ve SMS satırı yazılmaz, aynı 202 ve aynı biçimde rastgele `challenge` döner. Kalan süre farkı yalnız iki satırın yazılmasıdır (açık soru). Neden yalnız güvenlik olayında: `auth.admin_phone.failed` (`unknown_number`, `disabled`, `challenge_unknown`, `challenge_finished`, `challenge_expired`, `wrong_code`, `code_limit`, `phone_unbound`); başarı `auth.admin_phone.requested`. Numara olayda yalnız HMAC (şifreli girişle aynı anahtar); numara ve kod hiçbir log'a, olaya ya da hata iletisine girmez (LOG-02).
- **Numara (AZ-05).** Numarayı yalnız operatör komutu bağlar (panelden numara ekleme bu dilimde yok):

  ```bash
  pnpm --filter @travel/api admin-local -- set-phone --username <ad> --phone +905550000000
  pnpm --filter @travel/api admin-local -- clear-phone --username <ad>
  ```

  Numara operatörün elinden doğrulanmış sayılır. Yalnız yerel hesaba (TOTP yalnız yerelde); bir hesaba bir numara, bir numara bir hesaba; izinli ülke kodlarından biriyle başlamalı. Numara değişince ya da kalkınca bekleyen kod girişimi veritabanı tetikleyicisiyle kapanır. Ekrana ve denetim kaydına (`backoffice.admin_phone.set`, `backoffice.admin_phone.clear`) numara yalnız maskeli yazılır.
- **SMS (K9).** Panel süreci kuyruğa yalnız `identity.admin_enqueue_sms` ile yazar: tek şablon (`admin_login_code`), alıcı istemciden değil bekleyen girişimin hesabına bağlı numaradan, hesap etkin olmalı; son geçerlilik girişiminkiyle aynı an; satır ve `sms.queued` olayı aynı transaction'da. Kod zarf şifreli gizli yükte (e-postayla aynı anahtar, ayrı amaç ve bağlam). Worker (`sms-send` kuyruğu) metni işler: `birezerve giriş kodun: 123456. 5 dakika geçerli. Kimseyle paylaşma.` Gerçek sağlayıcı seçilmedi; `SMS_TRANSPORT=none` (varsayılan, staging/prod'da tek seçenek) satırı gönderilmeden `failed` / `provider_missing` ile kapatır ve işi kalıcı hatayla bitirir; `SMS_TRANSPORT=file` (yalnız local/ci) `SMS_FILE_DIR` altına ileti başına yalnız sahibinin okuyabildiği bir `.txt` yazar (numara ve metin). Geç kalan SMS gönderilmez (`expired`). Son durumda gizli yük silinir.
- **Ayarlar.**

  | Değişken | Süreç | Değer | Varsayılan |
  | --- | --- | --- | --- |
  | `ADMIN_PHONE_LOGIN` | api-admin | `true` / `false` | local/ci `true`, staging/prod `false` |
  | `ADMIN_PHONE_COUNTRIES` | api-admin, operatör komutu | virgülle ülke kodları (`90,44`; `+` atılır; en çok 20) | `90` |
  | `SMS_TRANSPORT` | worker | `none` / `file` (yalnız local/ci) | `none` |
  | `SMS_FILE_DIR` | worker | mutlak dizin (`file` için zorunlu) | — |

  `phone` görünür olması için e-posta anahtarları da gerekir (kod onlarla şifrelenir); yoksa iki uç 503 döner. Staging/prod'da `ADMIN_PHONE_LOGIN=true` girilirse süreç başlar ama her başlangıçta uyarı yazar (`admin_phone.no_sms_provider`): kod istenir, gönderilmez.
- **Hız sınırları (RES-01, AUT-02; Varsayım).** `admin-auth` kapıda. Ek olarak veritabanından ve SMS'ten önce:

  | Sınıf | Anahtar | Sınır |
  | --- | --- | --- |
  | `admin-phone-ip` | IP (kod isteği; biçim denetiminden önce) | 10 / 15 dk, 50 / gün |
  | `admin-phone-number` | numara (E.164; bütün IP'lerden) | 3 / 15 dk, 10 / gün |
  | `admin-phone-global` | bütün kod istekleri | 300 / saat |
  | `admin-phone-verify-ip` | IP (kod doğrulama) | 20 / 15 dk, 100 / gün |
  | `admin-phone-verify-challenge` | challenge (kod doğrulama) | 10 / 15 dk |

  Numara bağlı olsun olmasın aynı anahtarla sayılır. 429 `Retry-After` taşır; sayaç deposu yoksa istek reddedilir (503).
- **Saklama.** Biten ya da süresi geçen kod girişimi süresinden 1 gün sonra, SMS satırı (numarasıyla) son geçerlilikten 1 gün sonra silinir (saatlik saklama işi).
- **Test.** `apps/api/test/admin-phone-login.int.test.ts` (12 senaryo), `apps/api/test/unit/admin-phone.unit.test.ts` (numara biçimi, maskeleme, ülke listesi, yapılandırma, SMS metni, dosya taşıyıcısı, kapalı kurulum), `apps/api/test/unit/platform.unit.test.ts` (`SMS_TRANSPORT`), `packages/db/test/migrations.int.test.ts` (0066).

**Giriş sağlayıcılarının anahtarları panelden (ADM-16 Faz A; Karar 33 taslak; 21.12.2026):**

Kod: `apps/api/src/modules/backoffice/login-providers.ts`, `login-providers.controller.ts`; ortak alan kuralları `apps/api/src/platform/login-providers.ts`; SMS sağlayıcıları `apps/api/src/modules/notifications/sms-providers.ts`; şema [41-data-model.md](41-data-model.md) (0067). Panel ekranı A-16 Entegrasyonlar → Giriş yolları.

- **Depo.** Google, Apple ve SMS sağlayıcısının ayarları ortam dosyasına değil `platform.login_provider` satırlarına girilir. Gizli olmayan alanlar `settings` içinde, gizli alanların JSON'u tek zarfta (`INTEGRATION_SECRET_KEK`, AAD `platform.login_provider|<sağlayıcı>|<sürüm>`). Yanıt sırrın kendisini hiç taşımaz: `secrets.<alan> = { set, hint }`; `hint` 12 karakter ve üstü sırda son 4 karakter, daha kısasında null, Apple anahtarında açık anahtarın SHA-256 özetinin son 4 hanesi.
- **Uçlar.**

  | Uç | Girdi | Başarı | Hatalar |
  | --- | --- | --- | --- |
  | `GET /admin/v1/integrations/login-providers` | — | 200 `{ items }` (google, apple, sms) | 403 `forbidden`, 429 |
  | `PUT /admin/v1/integrations/login-providers/{provider}` | `version`, `enabled`, `settings` (bütün olarak; boş dize siler), `secrets?` (verilmeyen korunur, `null` siler) | 200 `LoginProvider` | 401 `reauth-required`, 403, 404, 409 `conflict`, 422 `validation-failed` (`unknown_field`, `pattern`, `min_length`), 422 `provider-incomplete` (`errors[].pointer` eksik alan), 503 (anahtar yok ya da kayıtlı sır açılamıyor) |
  | `DELETE /admin/v1/integrations/login-providers/{provider}` | — | 204 | 401, 403, 404 |
  | `POST /admin/v1/integrations/login-providers/sms/test` | — | 202 `{ to }` (maskeli) | 401, 403, 422 `provider-incomplete` (kapalıysa `/enabled`), 422 `phone-missing`, 429 |

- **Alanlar.** google: `clientId`, isteğe bağlı `hostedDomain`, sır `clientSecret`. apple: `servicesId`, `teamId`, `keyId`, sır `privateKey` (PEM PKCS#8, EC P-256, tek blok). sms: `provider` (`netgsm` | `iletimerkezi`), `sender` (3–11 ASCII); netgsm `username` (abone numarası) ve sır `password` (API kullanıcısı); iletimerkezi sırlar `apiKey`, `apiHash`. SMS sağlayıcısı değişince öbürünün sırları ve alanları silinir.
- **Denetim (LOG-01).** `backoffice.login_provider.update` / `.delete` / `.test_sms`; önce/sonra yalnız `enabled`, gizli olmayan ayarlar ve değişen sır alanlarının adları (`secretsChanged`). Güvenlik olayı `admin.login_provider.changed` (medium).
- **Telefon girişi bu ayara bağlı.** `auth/methods.phone` ve kod isteği: `ADMIN_PHONE_LOGIN` false değil (varsayılan her profilde açık; false acil kapatmadır), e-posta anahtarı var ve SMS satırı açık ve hazır (local/ci'de `SMS_TRANSPORT=file` yeter). Değilse `phone: false`, kod isteği 403 `phone-disabled`. api-admin ve worker ayarı en çok 30 saniye önbellekte tutar; yazma kendi sürecinin önbelleğini hemen boşaltır.
- **SMS gönderimi (worker, `SMS_TRANSPORT=configured`; staging/prod varsayılanı).** worker SMS satırını yalnız `platform.sms_provider_config()` ile okur (Google ve Apple sırlarını göremez). Netgsm OTP REST v2 (`/sms/rest/v2/otp`, HTTP Basic, `{msgheader, msg, no}`, `no` 10 hane) ya da İleti Merkezi (`/v1/send-sms/json`, kimlik gövdede, `iys: "0"`, `receipents`). Adresler kodda sabit (EXT-01); yalnız local/ci'de `SMS_PROVIDER_TEST_BASE_URL` (loopback) yerine geçer, staging/prod'da süreci durdurur. 10 sn zaman aşımı, yönlendirme izlenmez, yanıt en çok 64 KB. Hata kodu `last_error_code`: `netgsm_<kod>`, `iletimerkezi_<kod>`, `<sağlayıcı>_http_<durum>`, `<sağlayıcı>_bad_response`, `<sağlayıcı>_number_unsupported`, `network`, `timeout`. Kalıcı (yeniden denenmez): Netgsm 20, 30, 40, 41, 50, 51, 52, 60, 70; İleti Merkezi 5xx dışındaki kodlar; gövdesiz 4xx (429 hariç); yurt içi cep dışındaki numara. Geçici: Netgsm 100 ve bilinmeyen kod, 5xx, 429, ağ, zaman aşımı, okunamayan yanıt.
- **SMS metni ASCII ve tek parça** (Netgsm OTP Türkçe karakter kabul etmez, en çok 155 karakter): `birezerve giris kodun: 123456. 5 dakika gecerli. Kimseyle paylasma.`; deneme: `birezerve deneme mesaji. Bu bir giris kodu degil.`
- **Hız sınırı.** `admin-sms-test`: admin başına 3 / saat, 10 / gün (Varsayım); sayaç yalnız SMS kuyruğa yazılacakken (sağlayıcı hazır, numara bağlı) artar.
- **Test.** `apps/api/test/admin-login-providers.int.test.ts`, `apps/api/test/unit/login-providers.unit.test.ts`, `apps/api/test/unit/sms-providers.unit.test.ts` (sahte sağlayıcı süreç içi http sunucusu), `packages/db/test/migrations.int.test.ts` (0067).

**Panelde Google ve Apple ile giriş (ADM-16 Faz B; Karar 31; 21.12.2026):**

Kod: `apps/api/src/modules/backoffice/admin-social.ts`, `admin-social.controller.ts`; protokol yardımcıları `apps/api/src/platform/oidc-protocol.ts`; şema [41-data-model.md](41-data-model.md) (`identity.admin_social_attempt`, `identity.admin_external_identity`, 0068).

- **Birinci adım.** Google ya da Apple şifrenin yerine geçer; doğrulanmış kimlik yalnız şifreli girişin biletini verir (`__Host-apwd`, aynı `AdminPasswordLoginResult`), oturum doğrulayıcı koduyla açılır (AUT-01). Oturumun `amr` değeri `['google','otp']` ya da `['apple','otp']`; `/me.authMethod` `password` kalır (yalnız yerel hesaba bağlanır), yeniden doğrulama şifre + kodla.
- **Gidiş.** `POST /admin/v1/auth/social/{google|apple}/start` (gövdesiz) → 200 `{ authorizationUrl }`. Sağlayıcı panelde açık ve hazır değilse 403 `provider-disabled` (sağlayıcıya gidilmez). Girişim `state`, `nonce` ve tarayıcı bağlama değerinin yalnız SHA-256 özetiyle, 10 dakika; girişim çerezi `__Host-asoc` (HttpOnly, SameSite=Lax, 10 dakika). Google: `openid email profile`, `prompt=select_account`, PKCE S256 (doğrulayıcı saklanmaz; pepper, girişim kimliği ve bağlama değerinden türetilir), dönüş `<panel>/giris/google`, alan adı kısıtı girilmişse `hd` ipucu. Apple: `name email`, `response_mode=form_post`, PKCE yok (Apple belgesinde doğrulanamadı; bağ `state` + `nonce` + devir), dönüş `<panel>/admin/v1/auth/apple/callback`.
- **Google dönüşü.** Panelin `/giris/google` sayfası `POST /admin/v1/auth/social/google/callback {code, state}` çağırır (aynı-site, çerezli). Kod bir kez değiştirilir (`client_secret_post`); ID token yalnız RS256, JWKS sabit adresten (önbellekli), `iss` iki biçim, `aud`, `exp`, `iat`, `nonce`; alan adı kısıtı girilmişse ID token'daki `hd` (istekteki `hd` yalnız ipucu).
- **Apple dönüşü.** `POST /admin/v1/auth/apple/callback` Apple'dan gelen siteler arası `application/x-www-form-urlencoded` POST'tur: Origin ve Fetch Metadata denetimi yalnız bu uçta yok (spec `x-cross-site-callback`, kapı `admin-access.ts`); girişim `state` ile bulunur. İstemci sırrı her takasta yeni ES256 JWT (`kid` Key ID, `iss` Team ID, `aud` `https://appleid.apple.com`, `sub` Services ID, 5 dakika). ID token: `iss` `https://appleid.apple.com`, `aud` Services ID, `nonce` her zaman zorunlu. Sonuç girişime 2 dakikalık tek kullanımlık devir koduyla (yalnız özeti) yazılır; yanıt yalnız 303 `<panel>/giris/apple#<devir>`, her hatada `#hata` (neden yazılmaz); `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, gövde yok. İlk girişteki `user` alanı (ad) kullanılmaz. Panel `POST /admin/v1/auth/social/apple/finish {handoff}` çağırır; çerezdeki bağlama değeri burada denetlenir (başka tarayıcıda devir geçmez); yanlış ya da süresi geçmiş devir girişimi bitirir.
- **Hesap eşleme (AZ-05).** (1) `identity.admin_external_identity` bağı (`provider`, `issuer`, `subject`); (2) yoksa `email_verified` true ve e-posta tek bir etkin yerel hesabın e-postasıyla aynıysa (büyük/küçük harf duyarsız) bağ kurulur ve denetime yazılır (`backoffice.admin_identity.link`, `after: {provider, via: 'verified_email'}`); Apple gizli aktarım adresi eşleşmez; (3) yoksa 401. Hesap AÇILMAZ (JIT yok). Devre dışı hesap, birden çok eşleşme ve hesabın o sağlayıcıda başka bir bağı varsa aynı 401. Bağ kurulduktan sonra sağlayıcıdaki e-posta değişse de bağ geçerlidir.
- **Hatalar (AUT-02).** Bütün başarısızlıklar şifreli girişle aynı 401 `unauthenticated`; neden yalnız güvenlik olayında (`auth.admin_social.failed`, sabit kod: `state`, `binding`, `expired`, `id_token_*`, `email_unverified`, `no_match`, `disabled` ...). Sağlayıcı akış sırasında kapatılırsa Google dönüşü 403 `provider-disabled`, Apple dönüşü `#hata`.
- **Bağlar.** `GET /admin/v1/me` → `identities: [{ provider, email (maskeli), linkedAt }]`. `DELETE /admin/v1/me/identities/{provider}` (operationId `adminUnlinkIdentity`; beş rolden biri ve yeniden doğrulama) → 204, yoksa 404; denetim `backoffice.admin_identity.unlink`, olay `admin.external_identity.changed`.
- **Giriş yolları.** `GET /admin/v1/auth/methods` → `google`, `apple`: satır panelde açık ve hazır (önbellek 30 sn).
- **Hız sınırı.** Kapıda `admin-auth`; servis içinde dış istekten önce `admin-social-ip` (IP başına 30 / 15 dk, 200 / gün) ve `admin-social-global` (600 / saat) (Varsayım).
- **Uç adresleri.** Kodda sabit (`OIDC_PROVIDERS`); local/ci'de yalnız yerel taklit (`SOCIAL_LOGIN_STUB_BASE_URL`, loopback; staging/prod'da tanımlıysa süreç başlamaz). ci'de taklit yoksa kapalı.
- **Test.** `apps/api/test/admin-social-login.int.test.ts` (süreç içi sahte Google ve Apple: JWKS, token ucu, Apple ES256 istemci sırrı doğrulaması), `apps/api/test/unit/oidc.unit.test.ts`, `apps/api/test/unit/admin.unit.test.ts`, `packages/db/test/migrations.int.test.ts` (0068).

**Sistem durumu, gönderimler ve raporlar (ADM-10; A-14, A-19, A-20; 23.12.2026):**

Kod: `apps/api/src/modules/backoffice/system.controller.ts`, `deliveries.controller.ts`, `analytics.controller.ts`; worker tarafı `apps/api/src/platform/worker/job-monitor.ts`, `job-history.ts`; şema [41-data-model.md](41-data-model.md) (0063, 0069–0071). Hepsi yalnız `admin` rolüne açık. Panel ekranları 24.12.2026'da yazıldı (A-14, A-19, A-20).

| Uç | Ne döner |
| --- | --- |
| `GET /admin/v1/system/status` | Servisler (api, worker, admin, veritabanı, Valkey) ve koddaki her kuyruk: sağlık, sayılar, son başarı, son hata kodu, 24 saat toplamı, sıradaki çalışma, açık komut |
| `GET /admin/v1/system/job-runs` | İş geçmişi; kuyruk, sonuç, tetikleyici ve zaman süzgeci; `retryable` yalnız son denemesi ölü ve 7 günden yeni işte |
| `GET /admin/v1/system/job-commands` | Verilen komutlar ve sonuçları |
| `GET /admin/v1/system/retention` | Saklama adımları: son çalışma, etkilenen satır, son 7 günün hatası |
| `POST /admin/v1/system/queues/{queue}/commands` | 202; `pause`, `resume`, `run_now`, `retry_failed`, `retry_job` (`jobRunId` ile). Yeniden doğrulama ve gerekçe ister |
| `GET /admin/v1/deliveries/summary`, `emails`, `sms`, `iys`, `push` | Sayılar ve maskeli alıcıyla listeler. `push` (25.12.2026, 0087): bildirim ve cihaz başına sonuç, metin yok |
| `POST /admin/v1/deliveries/iys/{consentId}/commands` | İYS'nin beş kez geri çevirdiği karar (`needsDecision`): `retry`, `request_void`, `approve_void`, `reject_void`. Yeniden doğrulama ve gerekçe ister; geçersiz saymayı isteyen onaylayamaz (403 `four-eyes-violation`) (25.12.2026, 0087) |
| `POST /admin/v1/deliveries/marketing-decision` | Tam adresle son pazarlama kararları; adres gövdede gider, maskeli döner, her sorgu denetim kaydına yazılır (25.12.2026, 0087) |
| `GET /admin/v1/analytics/summary`, `demand` | Haftalık karar verilmiş plan, olay sayaçları; talep haritası |

- **Komut akışı.** Panel komutu veritabanına yazar (denetim kaydı aynı transaction'da, LOG-01), worker 2 saniyede bir alır ve uygular, sonucu sabit kodla yazar. 10 dakikada alınmayan komut `expired`, 5 dakikada sonuçlanmayan `failed` olur. Aynı kuyruk ve tür için tek açık komut (409 `invalid-state`).
- **`run_now` yalnız zamanlanmış kuyrukta.** Olayla gelen işin gövdesi panelden uydurulamaz (409).
- **Kuyruk sağlığı** (`system-health.ts`), öncelik sırasıyla: `unknown`, `stale` (90 saniyeden eski bilgi), `no_consumer`, `paused`, `late` (sıradaki çalışma 2 dakikadan fazla geçti), `failing`, `ok`. Eski bilgi hiçbir zaman `ok` sayılmaz (EXC-01).
- **`AdminOverview.jobs`** (A-01): son 24 saatte ölen iş, duraklatılmış kuyruk, worker çalışıyor mu. **`AdminOverview.revisions`** (24.12.2026): onay bekleyen revizyon sayısı ve en eskisinin gönderilme zamanı. **`RoleChangeRequest.decisionNote`** (G-44): karar notu.
- **Kapsam dışı kalan:** AI servisinin sağlığı, push için tek tek liste, adrese göre son pazarlama kararı araması.
- **Test.** `apps/api/test/admin-operations.int.test.ts` (yetki, kapılar, süzgeç, imleç, maskeleme, gerçek worker ile komutlar), `apps/api/test/unit/system-health.unit.test.ts`, `packages/db/test/migrations.int.test.ts`.

**Tesis, belge ve medya (ADM-01, ADM-02, ADM-03; A-02…A-05, A-07; 24.12.2026):**

Kod: `apps/api/src/modules/backoffice/catalog/` (tesis, alt kayıtlar, fiyat, belge, revizyon, medya uçları), `apps/api/src/modules/media/` (dosya deposu, biletler, görüntü işleme; worker tarafı `media-process`, `media-sweep`); şema [41-data-model.md](41-data-model.md) (0072).

- **Tek taslak, tek onay.** Alan, birim, aktivite, sezon, iletişim ve fotoğraf değişikliklerinin hepsi tesisin taslağına yazılır; yayındaki içerik onaya kadar değişmez. `AdminPlace.version` taslağın sürümüdür (`If-Match` ve gövdedeki `version`): eski sürüm 409 `version-conflict` ve güncel kaydı alır (BUS-04).
- **Kaynak zorunlu (ADM-01 AC2).** Değişen alan `fieldSources` içinde kaynağıyla gelir (resmî, işletme, ölçüm, gözlem …); kaynaksız değişiklik 422. Alan boş kalabilir, yayın eksikleri `publishBlockers` içinde kodla döner.
- **Fiyat onay beklemez.** Fiyat gözlemi değişmez kayıttır: kaynak ve gözlem tarihiyle eklenir, yanlışsa gerekçeyle geri çekilir.
- **Metin girdisi (INP-01, INP-04; G-110).** NUL ya da eşi olmayan vekil karakter taşıyan gövde ve sorgu 422 alır (yönetim ve istemci uçlarında). Gerekçe gibi zorunlu metinlerde alt sınır görünen karakterle sayılır.
- **Dosya sınırı (RES-01; G-110).** Tesis başına en çok 60 kanıt ve hak belgesi; aşımda 422.
- **Dört göz (BUS-01, ADM-02 AC3).** Gönderen ve gönderilen taslağı düzenleyenlerin hiçbiri onaylayamaz ya da reddedemez: 403 `four-eyes-violation`. Kural API'de, veritabanı fonksiyonunda ve CHECK kısıtında ayrı ayrı vardır. Taslak gönderimden sonra değiştiyse onay 409 döner ve revizyon `stale` olur (AC4).
- **Belge (ADM-02 AC1, AC2).** Doğrulayan, belge türünü ve numarayı sorgu ekranından yeniden yazar; taslaktakiyle aynı değilse 422. Son olumlu sorgudan bu yana belge bilgisini yazan ya da düzelten hiç kimse doğrulayamaz (`AdminLicense.editorIds`; 403 `four-eyes-violation`). Kanıt dosyası taranmış, bu tesise ait ve başka sorguda kullanılmamış olmalıdır. Yayındaki tesisin belgesi geçersiz çıkarsa tesis aynı işlemde yayından düşer. **[HUKUK-UZMAN]**
- **Yükleme (ADM-03; FIL-01, FIL-02).** Üç adım: `POST /media/uploads` (tür, boyut, SHA-256, kullanım hakkı → 5 dakikalık bilet), `PUT /media/{mediaId}/content` (ham gövde, `X-Upload-Ticket`), `POST /media/{mediaId}/complete`. Dosya karantinaya yazılır; worker imzasını denetler, ayrı alt süreçte baştan kodlar (EXIF ve konum silinir) ve kapalı `media` ya da `evidence` alanına taşır. SVG ve biçimi bildirilenle uyuşmayan dosya reddedilir. Zararlı yazılım tarayıcısı yoktur.
- **Kanıt erişimi (FIL-04).** Kanıt ve hak belgesi yalnız `ops_verifier` ve `admin` rolüne, 60 saniyelik ve kişiye bağlı biletle açılır; bilet alma ve indirme ayrı ayrı denetim kaydına yazılır. Yetkisiz ya da süresi geçmiş istek 404.
- **Tekrarlanan istek (G-29, BUS-02).** Admin sözleşmesinde `x-idempotency: optional` olan yazmalarda (tesis açma, gönderim, askıya alma, rol talebi) aynı anahtar ve gövde ilk yanıtı döner (`Idempotent-Replayed` başlığı yönetim uçlarında yazılmaz; istemci uçlarından farkı budur); farklı gövde 422 `idempotency-key-reused`. Kayıt api-admin'in kendi rolüyle ve satır güvenliğiyle istemci kayıtlarından ayrıdır.
- **Test.** `apps/api/test/admin-catalog.int.test.ts`, `media.int.test.ts`, `unit/place-document.unit.test.ts`, `unit/media.unit.test.ts`, `unit/idempotency.unit.test.ts`, `packages/db/test/migrations.int.test.ts` (0072).

**Tazelik (ADM-04; A-09; 24.12.2026):**

Kod: `apps/api/src/modules/backoffice/catalog/freshness.controller.ts`, `apps/api/src/modules/notifications/freshness-digest.handler.ts`; şema [41-data-model.md](41-data-model.md) (0074).

- **Satır veriden hesaplanır.** Görev açma ve kapama ucu yoktur: tesis başına alan başına tek satır (`placeId` + `field`), bilgi yenilenince kendiliğinden düşer. Süreler PRD Ek A.6; `due_soon` son 14 gün, `overdue` günü geçmiş.
- **Yayındaki bilgi esastır.** Yayına çıkmış tesis yayındaki bilgiyle ölçülür. Taslakta yenilenip onay bekleyen bilgi hâlâ gecikmiştir; `refreshedInDraft` bunu söyler.
- **Fotoğraf gözden geçirme.** Tesisin bütün hazır fotoğraflarının günü bir yıl ileri alınır, denetim kaydına yazılır. Fotoğrafı olmayan tesiste 409.
- **Haftalık özet (AC2).** Yalnız sayı taşır, tesis adı taşımaz. Alıcılar o anda etkin olan editör, doğrulayıcı ve yöneticilerdir; yetki gönderimden hemen önce yeniden sorulur (`scope_lost`; AZ-05, BUS-05).
- **Test.** `admin-catalog.int.test.ts`, `freshness-digest.int.test.ts`, `unit/freshness-digest.unit.test.ts`, `migrations.int.test.ts` (0074).

**Aday tesisler (ADM-17; A-22; 24.12.2026):**

Kod: `apps/api/src/modules/backoffice/research`, zamanlanmış iş `apps/api/src/modules/catalog/candidate-import.handler.ts`; şema [41-data-model.md](41-data-model.md) §3.2 (0076).

- **Akış:** kural (kaynak, bölge, tür kodları, uzaklık, güven, ad süzgeçleri, sıklık) → 15 dakikada bir bakan iş → tekrar ayıklama → aday → editörün kararı. Kural hiçbir zaman taslak ya da yayın açmaz.
- **Aday ipucudur (İL-11).** Taslağa dönüştürme ayrı bir uç değildir: `POST /admin/v1/places` gövdesindeki `candidate` (`id`, `version`) adayı aynı transaction'da "Taslak açıldı" yapar. Formda ad, konum ve adres dolu gelir; kaynak boş gelir ve editör kendi doğruladığı kaynağı seçmeden kayıt açılmaz.
- **Tekrar:** 300 metre içinde aynı ya da birbirini içeren ad veya aynı telefon kataloğumuzda varsa aday `duplicate` olur. Aynı dış kimlik ikinci kez aday olmaz; reddedilen yer de yeniden önerilmez.
- **Ret:** nedeni zorunludur; telefon, site ve adres silinir (DAT-05). Geri alınınca kaynaktan yeniden okunur.
- **Yetki:** kuralı `ops_editor` ve `admin` yazar; aday kararını yalnız `ops_editor` verir; `ops_verifier` okur.
- **Kaynak yükleme panelde değildir.** Veriyi operatör komutu yükler: `load-places <dosya> --release <sürüm>`. Komut ağa çıkmaz; dosyayı kişi indirir. Bölgelerimizin dışındaki yerler ve e-posta adresleri alınmaz.
- **Test.** `admin-candidates.int.test.ts`, `candidate-import.int.test.ts`, `unit/research-admin.unit.test.ts`, `migrations.int.test.ts` (0076), `packages/db/test/places.unit.test.ts`.

**Bildirim kuyruğu ve acil kaldırma (ADM-06; A-06; 24.12.2026):**

Kod: `apps/api/src/modules/backoffice/reports/reports.controller.ts`; uyarılar `apps/api/src/modules/notifications/report-alerts.ts`; şema [41-data-model.md](41-data-model.md) `catalog.report` (0078).

- **Sıra.** Açık bildirimler önce resmî yazı (`p0`), sonra belge sorunu (`p1`), sonra ötekiler (`p2`); aynı önemde süresi önce dolan önce. Kapananlar sonda, yeniden eskiye.
- **Süre.** Her bildirim alındığı andan 24 saat. Resmî yazıda süre yazının ulaştığı andan başlar; 90 günden eski ya da gelecekteki an kabul edilmez.
- **Karar.** `resolved` için `content_removed` ya da `data_corrected`, `rejected` için `no_action` ya da `duplicate`. Tesis yayındayken `content_removed` 422. Resmî yazıda ve `no_action` sonucunda not zorunlu. Kapanan bildirim yeniden açılmaz (409).
- **Devir.** Kişi kendi üstlenir ya da üzerindekini verir; başkasının işini üçüncü kişiye yalnız admin verir. Eski sürümle yazma 409.
- **Kişisel veri.** Yanıtta bildirenin adı, e-postası ve IP'si yoktur; `reporterRef` takma addır.
- **Resmî yazının görüntüsü** `official_notice_evidence` türüdür: moderatör ve admin yükler; doğrulayıcı, moderatör ve admin 60 saniyelik biletle açar. Moderatör öteki kanıt türlerini göremez (FIL-04).
- **Uyarı e-postası** moderatör ve adminlere gider; tesis adı, bildirim metni ve kişi yazmaz. Bildirim kapandıysa ya da kişinin yetkisi kalktıysa gönderilmez.
- **Test.** `admin-reports.int.test.ts`, `media.int.test.ts`, `admin-security-matrix.int.test.ts`, `unit/report-alerts.unit.test.ts`, `migrations.int.test.ts` (0078).

**Bayraklar, ayarlar, sıralama ve kapalı beta (ADM-09; A-10, A-11, A-12; 25.12.2026):**

Kod: `apps/api/src/modules/backoffice/settings/`; okuma tarafı `apps/api/src/platform/runtime-settings.ts` ve `feature-flags.ts`; davet işi `apps/api/src/modules/notifications/waitlist-invite.ts`; şema [41-data-model.md](41-data-model.md) `platform.config_version` (0079).

- **Değişiklik.** Bayrak ve ayar, okunan `version` ile yazılır; arada değiştiyse 409 `version-conflict` ve güncel kayıt döner. Gerekçe 10–500 karakter. Geri dönüş `expectedCurrentVersion` ister ve eski değeri yeni sürüm olarak yazar.
- **Ayar değeri** anahtara göre doğrulanır: tanınmayan alan, sınır dışı sayı ve uzun sürede kısa süreden küçük istek sınırı 422. Kayıttaki değer yine de bozuksa api koddaki varsayılanı kullanır (EXC-01).
- **Sıralama.** Ağırlıkların toplamı 1,00 olmalı. Taslak herkese açık listede görünmez. Etkinleştirme `expectedActiveVersion` ister; etkin sürüm tektir. Yanıttaki `explanation`, sitedeki "Nasıl sıralıyoruz?" metnidir.
- **Davet kodu** yalnız `POST` yanıtında döner; liste ve ayrıntı yalnız ilk dört karakterini gösterir. Aynı tekrar anahtarıyla gelen istek yeni kod üretmez, ilk yanıtı döner (bağlantı koparsa kod kaybolmasın); saklanan yanıt bu yüzden zarf şifrelidir (KEY-01). E-posta anahtarları sunucuda tanımlı değilse 409 `invalid-state`.
- **Bekleme listesi** adresi maskeli döner; arama ve dışa aktarma yoktur. Davet kişi başına sonuç verir (`invited`, `already_invited`, `has_account`, `removed`, `not_found`); kod panele hiç gelmez.
- **En eski mobil sürüm.** `X-Client-Version` sınırın altındaysa 400 `client-version-unsupported` ve `minimumVersion`. Başlık yoksa ya da okunamazsa istek geçer: güvenlik kontrolü değildir.
- **Test.** `admin-settings.int.test.ts`, `admin-beta.int.test.ts`, `waitlist.int.test.ts`, `admin-security-matrix.int.test.ts`, `unit/runtime-settings.unit.test.ts`, `migrations.int.test.ts` (0079).

**Bağlantı durumu ve güvenlik olayları (ADM-12; A-16; 25.12.2026):**

Kod: `apps/api/src/modules/backoffice/integrations/`; sayım ve bildirim `apps/api/src/platform/integration-monitor.ts`, süreçlerin bağlantı listesi `integration-declarations.ts`, olay grupları `security-event-types.ts`; şema [41-data-model.md](41-data-model.md) §14.3 (0082). Dört uç da yalnız `admin`.

- **Durum** (`/integrations/status`): 13 bağlantı. `ok`, `failing` (hiç başarı yok ya da arka arkaya üç hata), `down` (devre kesici açık), `idle` (açık ama çağrı yapılmadı), `off` (nedeni: `server`, `panel`, `incomplete`), `unknown` (90 saniyedir bildirim yok; son bilinen değerler yine döner). `mode`: `live`, `test`, `off`. Sağlayıcı değişince eskisinin sonucu sayılmaz.
- **Panel dışarı çıkmaz.** Durumu çağrıyı yapan süreç yazar. İletinin ya da kişinin verisinden doğan ret (yanlış numara, bozuk kod) bağlantının hatası sayılmaz.
- **Olay listesi** (`/security-events`) `from` ve `to` ister, aralık en çok 31 gündür. Süzgeçler: grup, tür, en az önem, karar, kişi, aynı adres (`subjectKey`), aynı istek. IP ile arama yoktur; IP maskeli döner. İmleç süzgece bağlıdır.
- **Özet** (`/security-events/summary`) son 1, 7 ya da 30 günün sayılarını grup, önem ve gün olarak verir; kişi içermez.
- **Tek olay** (`/security-events/{id}`) yedi gün öncesi ve sonrasındaki ilişkili olayların sayısını da döner. Liste ve ayrıntı denetim kaydına yazılır (`backoffice.security_event.queried`, `.viewed`).
- **Test.** `admin-integrations.int.test.ts`, `admin-security-matrix.int.test.ts`, `unit/integrations.unit.test.ts`, `contract/panel-labels.unit.test.ts`, `migrations.int.test.ts` (0082), panel `integrations.test.ts`.

**AI yönetimi (ADM-11; A-15; 25.12.2026):**

Kod: `apps/api/src/modules/backoffice/ai/`; okuma tarafı `apps/api/src/platform/runtime-settings.ts` ve `ai-status.ts`; durum bildirimi `apps/api/src/modules/assistant/ai-state-reporter.ts`; şema [41-data-model.md](41-data-model.md) §3.9 (0081); ayrıntı [42-ai-architecture.md](42-ai-architecture.md) §10.

- **Durum** (`/ai/status`): servis (`up`, `degraded`, `down`, `unknown`, `not_configured`), beklenen ve bağlı model, açık fiyat, devre kesici, sürümler ve son eval. api 90 saniyedir bildirmediyse durum `unknown`. Panel bunlardan ve bayraktan "AI çağrısı yapılabiliyor mu" cevabını ve eksikleri çıkarır.
- **Bütçe** sürümlüdür: `version` tutmazsa 409 `version-conflict` ve güncel bütçe döner. Geçmişi ve geri dönüşü `config-versions` ile (`ai.budget`).
- **Fiyat** dolar cinsinden mikro birimle, bir milyon token başına. Ekranda görülen açık fiyat arada değiştiyse 409. `sourceUrl` yalnız `https`.
- **Kullanım ve istek kaydı** en çok 92 günlük aralık ister. Kişi kimliği, istek metni ve model yanıtı dönmez; yalnız aktör türü, amaç, sonuç, neden kodu, süre, token ve tutar.
- **Devre kesiciyi kapatma** ekranda görülen dönemi (`epoch`) ister: arada kapanıp yeniden açıldıysa 409.
- **Test.** `admin-ai.int.test.ts`, `admin-settings.int.test.ts`, `admin-security-matrix.int.test.ts`, `unit/ai-admin.unit.test.ts`, `migrations.int.test.ts` (0081), panel `ai.test.ts`.

**Destek görünümü (ADM-08; A-08; 25.12.2026):**

Kod: `apps/api/src/modules/backoffice/support/support.controller.ts`; hesap sahibine haber `apps/api/src/modules/notifications/account-deletion-notice.ts`; analitik temizliği `apps/api/src/modules/identity/support-deletion-cleanup.ts`; şema [41-data-model.md](41-data-model.md) §15.2 (0080).

- **Arama** yalnız tam e-postayla ve `POST` gövdesinde: adres sorgu metnine, günlüğe ve tarayıcı geçmişine düşmez (LOG-02). Kısmi arama ve hesap listesi yoktur. Dakikada on istek. Bulunamayan arama da maskeli adresle kayda girer.
- **Kart ve plan** maskelidir: e-posta `e***@s***.com`, üye adının yalnız ilk harfi. IBAN'ın yalnız kayıtlı olup olmadığı görünür. Tutar, oy ve kişisel tercih dönmez. Silinmiş plan 404.
- **Maske kaldırma** yalnız `admin`, yeniden doğrulama, gerekçe ve destek kaydı numarasıyla. Yanıttaki `auditLogId` denetim kaydını gösterir.
- **Birleştirme** `tripVersion` ister; plan arada değiştiyse 409 ve güncel maskeli plan döner. Panelde adlar maskeli olduğu için iki kaydın adı destek kaydından yazılır; uymazsa 422 döner, hangisinin uymadığı söylenmez ve deneme `denied` olarak kayda girer.
- **Silme isteği** kullanıcının kendi akışıyla aynı fonksiyonu çağırır: 14 gün, oturumlar hemen biter, kişi giriş yapıp vazgeçebilir. Zaten planlanmışsa ya da hesap askıdaysa 409. Analitik satırlarını api süreci dakikada bir siler; sonucu saklama kaydında görünür.
- **Destek kaydı numarası** harf ya da rakamla başlar; `@` kabul edilmez, adres yanlışlıkla kayda girmesin diye.
- **Test.** `admin-support.int.test.ts`, `account-deletion.int.test.ts`, `admin-security-matrix.int.test.ts`, `migrations.int.test.ts` (0080), panel `support.test.ts`.

**Sağlayıcılar (ADM-18; A-23; 24.12.2026):**

Kod: `apps/api/src/modules/backoffice/outbound` (`providers.controller.ts`, `provider-data.controller.ts`), sağlayıcı istemcisi ve işler `apps/api/src/modules/outbound/providers`; şema [41-data-model.md](41-data-model.md) §3.8 (0077). İlk sağlayıcı Viator (Karar 37).

- **Panel dışarı çıkmaz.** `POST …/requests` bir istek satırı ve olay yazar, 202 döner; çağrıyı worker yapar. Panel sonucu `GET /admin/v1/provider-requests/{requestId}` ile sorar. Aynı arama 5 dakikadan uzun ömrü kalan bir sonuç varken yeni çağrı doğurmaz.
- **Anahtar** yalnız yazılır: yanıtta var mı ve son dört karakteri döner. Ayar değişikliği yeniden doğrulama ve `version` ister (409).
- **Bağlama** adresi istemciden almaz. İstemci istek kimliğini ve ürün kodunu gönderir; adres sunucudaki arama sonucundan okunur ve partnerin onaylı alan adına gitmek zorundadır (EXT-01). Yalnız gerçek ortamın sonucu bağlanır.
- **Fiyat yalnız paneldedir.** Müşteri API'si, radar, plan ve yapay zekâ sağlayıcı verisini göremez (İL-11). Sitede gösterim ayrı iştir (G-115 kalan).
- **Hata kodları** (`errorCode`): `auth`, `rate_limited`, `unavailable`, `timeout`, `network`, `rejected`, `http_error`, `bad_response`, `too_large`, `not_found`; çağrı hiç yapılmadıysa `disabled`, `no_key`, `key_unreadable`, `waiting`, `daily_limit`, `circuit_open`, `stale`.
- **Satış bildirimi** affiliate satışının olayıdır, rezervasyon değildir: tutar, komisyon ve kişi bilgisi taşımaz.
- **Test.** `offer-provider.int.test.ts`, `admin-providers.int.test.ts`, `admin-security-matrix.int.test.ts`, `unit/offer-provider.unit.test.ts`, `unit/provider-admin.unit.test.ts`, `migrations.int.test.ts` (0077). Hepsi sahte sağlayıcıyla (`test/support/viator-stub.ts`); gerçek Viator'a istek gitmez.

**Dış bağlantı ve affiliate (ADM-05; A-13; 24.12.2026):**

Kod: `apps/api/src/modules/backoffice/outbound`, hedef denetimi `apps/api/src/platform/outbound-target.ts`; şema [41-data-model.md](41-data-model.md) §3.8 (0075).

- **Yönlendirme, rezervasyon değil.** Panel bağlantıyı ve tıklama sayısını yönetir. Rezervasyon ve komisyon partnerin sitesinde oluşur; tutar bu API'de yoktur.
- **Takip kodu partnerde durur** (`trackingQuery`, ör. `pid=…&mcid=…`). `/r/{token}` yönlendirirken eklenir; adreste aynı adlı parametre varsa partnerin değeri geçerlidir. Kod değişince bütün bağlantılar yeni kodla çıkar. Sır değildir; API anahtarı buraya yazılmaz (KEY-02).
- **Alan adı iki kişiyle açılır (BUS-01).** Partnere yeni alan adı yazmak kendiliğinden onay isteği açar; isteyen onaylayamaz. Onaysız alan adına bağlantı kaydedilemez (422), yayın görünümü aynı kuralı yeniden uygular.
- **İptal** tek kişiyle ama yeniden doğrulamayla: alan adının bütün bağlantıları sitede hemen kapanır.
- **Affiliate bağlantı yalnız partnerin kendi alan adına** gider (EXT-01). Partner, program şartlarının okunduğu gün yazılmadan açılamaz.
- **Kanal bağlantıları** (WhatsApp, Instagram, web sitesi) bu uçlardan değişmez (409): iletişim bilgisi dört göz onayından geçer. Elle eklenen bağlantı `wa.me` ve `instagram.com` adresine açılamaz.
- **Durum** (`state`) bağlantının neden görünmediğini söyler: `disabled`, `domain_revoked`, `domain_not_approved`, `partner_paused`, `partner_domain`, `place_hidden`, `source_hidden`; `live` yayın görünümünün kendisinden gelir.
- **Test.** `admin-outbound.int.test.ts`, `unit/outbound-admin.unit.test.ts`, `unit/outbound.unit.test.ts`, `migrations.int.test.ts` (0075).

**Koordinatör kararları (11.12.2026):**

- Belge kanıtı ve hak belgeleri ayrı `evidence` bucket'ına yüklenir. Kanıt türleri `media` bucket'ına hiç gitmez ([41-data-model.md](41-data-model.md) §3.11).
- Medya `kind` değerleri: `place_photo`, `license_evidence`, `official_notice_evidence`, `rights_document`.
- Belge (`License`) iki tarih taşır:
  - `nextDueAt`: doğrulama + 150 gün; yeniden doğrulama görevi açılır.
  - `expiresAt`: doğrulama + 180 gün; tesis otomatik olarak yayından düşer.

### Varsayım

- Kurumsal IdP, ID token'da MFA tamamlandığını `amr`/`acr` ile bildirir. IdP seçimi [40-architecture.md](40-architecture.md)'de.
- Yeniden kimlik doğrulama penceresi 5 dakikadır.
- Şifreli girişte ikinci adım olarak TOTP yeterli sayıldı. AUT-01 kartı passkey ve güvenlik anahtarı seçeneklerinin değerlendirilmesini ister; bu değerlendirme yapılmadı.
- Argon2id maliyeti (19 MiB, 2 geçiş, 1 iş parçacığı) PWD-04 kartındaki başlangıç değeridir. Üretim donanımında ölçüm yapılmadı (durum: Doğrulanacak); yerel geliştirme makinesinde bir özet yaklaşık 20 ms sürdü.
- Şifreli girişin deneme sınırları (yukarıdaki tablo) ölçüme değil tahmine dayanır.
- Kayıt ve şifre yenilemenin bağlantı süreleri (yenileme 30, kayıt 60 dakika) ve hız sınırları (ADM-14 tablosu) tahmindir; üretim trafiğiyle ölçülmedi.

### Öneri

**Ağ ve oturum:**

| Konu | Karar |
| --- | --- |
| Süreç | `api-admin`; rota tablosu derleme anında ayrılır. `api` süreci `/admin/*` kaydetmez; `api-admin` `/v1/*` kaydetmez. |
| Ağ | Yalnız özel ağ; ZTNA/VPN. İnternet yönlü LB dinleyicisi yok (NET-04). |
| Kimlik | OIDC SSO: `state`, `nonce`, PKCE. ID token'da `amr`/`acr` ile MFA şartı; yoksa 401 `mfa-required` (AUT-01, TOK-03). |
| Oturum | `__Host-asid`; boşta 30 dk, mutlak 8 saat. Rol her istekte veritabanından okunur. |
| CSRF | `GET /admin/v1/auth/csrf` + `X-CSRF-Token` zorunlu + `Origin` kontrolü (WEB-03). |
| Yeniden doğrulama | `POST /admin/v1/auth/reauth`: IdP'ye `prompt=login` ve `max_age=0`. Dönüşte `reauthValidUntil` 5 dk ileri alınır. `x-requires-reauth: true` olan işlemler bu pencere dışında 401 `reauth-required` alır. |

**Yeniden doğrulama isteyen işlemler** (25.12.2026'da sözleşmede 25 işlem; tam liste `x-requires-reauth: true` satırları). Başlıcaları:

- toplu kaldırma;
- bayrak ve ayar değişikliği;
- yapılandırma geri alma;
- sıralama sürümü etkinleştirme;
- AI bütçesi, model fiyatı ve anlatım devre kesicisini kapatma;
- rol değişikliği talebi ve onayı;
- admin devre dışı bırakma;
- maskesiz e-posta görüntüleme;
- destek silme talebi.

**Dört göz:**

| Alan | Kural | Hata |
| --- | --- | --- |
| Tesis yayını ve güncellemesi | Akış: `ops_editor` taslak → `POST /places/{placeId}/revisions` gönderir → farklı bir `ops_verifier` `POST /revisions/{revisionId}/approve` ile onaylar. Gönderen ya da taslakta değişiklik yapan onaylayamaz. Kural veritabanında da zorlanır. | 403 `four-eyes-violation` |
| Yayın önkoşulu | Konaklamada belge `verified` ve `expiresAt` geçmemiş olmalı (İL-01) | 422 `publish-preconditions-failed` |
| Gönderimden sonra değişiklik | Taslak değiştiyse onay reddedilir (ADM-02 AC4) | 409 `version-conflict` |
| Belge doğrulaması | Belge bilgisini giren doğrulayamaz | 403 `four-eyes-violation` |
| Rol değişikliği | Akış: `POST /role-change-requests` → ikinci admin `.../approve`. Kendine rol talebi yasak. Son `admin` rolü kaldırılamaz. Talep 72 saat geçerli. Onaylanınca düşürülen rolün oturumları iptal edilir. | 403 `self-role-change-forbidden`, 403 `four-eyes-violation`, 409 `last-admin` |

**Acil kaldırma:**

- **Tek tesis: `POST /admin/v1/places/{placeId}/suspend`.**
  - `ops_verifier` ya da `moderator` tek başına yapar; güvenli yön olduğu için dört göz gerekmez.
  - Tesis arama, harita, plan ve paylaşım kartından anında düşer.
  - Karardaki planlara uyarı, organizatöre bildirim gider (ADM-06 AC2, GRP-08 AC3).
- **Toplu: `POST /admin/v1/takedowns/bulk`.**
  - `moderator` ya da `admin`; en fazla 100 tesis.
  - Sonuç istekteki sırayla, tesis başına döner: `suspended`, `already_suspended`, `not_published`, `not_found`. Yayında olmayan tesis ötekileri engellemez.
  - Hepsi tek transaction'dadır: beklenmeyen bir hatada hiçbir tesis kalkmaz, aynı istek yeniden gönderilebilir.
  - `Idempotency-Key` ve yeniden doğrulama zorunlu (BUS-04).
- **Geri yayın** her zaman `republish` revizyonu ve dört göz ister.

**Medya (FIL-01, FIL-02, FIL-04):**

1. `POST /admin/v1/media/uploads`: sunucu rastgele kimlik üretir ve `quarantine` bucket'ına 5 dakikalık, tek anahtarlı, içerik türü ve boyutu imzaya bağlı bir PUT adresi verir. Yalnız JPEG/PNG/WebP, ≤ 15 MB.
2. `POST /admin/v1/media/{mediaId}/complete`: boyut ve özet doğrulanır; izole işçi uzantı + MIME + içerik imzası kontrolü, yeniden kodlama ve EXIF silme yapar.
3. Hedef bucket `kind` alanına göre belirlenir:
   - `place_photo` → `media`.
   - `license_evidence`, `official_notice_evidence`, `rights_document` → `evidence`.

   `AdminMedia.storage` alanı bucket'ı salt okunur olarak gösterir.
4. `evidence` bucket'ındaki dosyalar yalnız `POST /admin/v1/media/{mediaId}/download-url` ile 60 saniyelik imzalı adresle ve `Content-Disposition: attachment` ile açılır. Her erişim denetim kaydına yazılır.

**Belge doğrulaması:**

- `POST /admin/v1/places/{placeId}/license/verifications`: KTB sorgu ekranındaki elle sorgunun sonucunu ve `license_evidence` kanıtını kaydeder.
- Sonuç `verified` ise `nextDueAt = verifiedAt + 150 gün` ve `expiresAt = verifiedAt + 180 gün` yazılır.
- Yayın görünümü `expiresAt`'i istek anında kontrol eder ([40-architecture.md](40-architecture.md) ADR-021).

**Denetim kaydı:**

- `GET /admin/v1/audit-logs`: aktör, eylem, nesne türü, nesne kimliği, istek kimliği ve zaman aralığına göre süzülür; salt okunur; yalnız `admin`.
- Sorgunun kendisi de denetim kaydına yazılır.
- Kayıt ekleme dışında değiştirilemez (LOG-01).

**Destek:**

| İşlem | Kural |
| --- | --- |
| Kullanıcı arama ve görünüm | `POST /admin/v1/support/users/search` ve `GET /admin/v1/support/users/{userId}`: e-posta maskeli; IBAN'ın yalnız kayıtlı olup olmadığı. |
| Maskesiz e-posta | `.../unmask`: yalnız e-posta, IBAN hiçbir koşulda. Gerekçe, destek kaydı ve yeniden doğrulama zorunlu. Destek amaçlı erişimin hukuki sebebi ve aydınlatma metnindeki karşılığı **[HUKUK-UZMAN]**. |
| Misafir birleştirme | `POST /admin/v1/support/trips/{tripId}/member-merges`: istemci API'siyle aynı kurallar. Misafirin onayı destek kaydında (`ticketRef`) belgelenmiş olmalı; iki kaydın adı destek kaydından yazılır. Yeniden doğrulama zorunlu. |
| Silme talebi | `POST /admin/v1/support/deletion-requests`: kullanıcı akışıyla aynı 14 günlük plan. Oturumlar hemen iptal edilir, hesap sahibine e-posta gider. |

**Diğer işlemler:**

- **Kapalı beta:** `beta-invites` ve maskeli `waitlist`.
- **Yapılandırma geçmişi:** Bayrak, ayar, sıralama sürümü ve AI bütçesi sürümlüdür. Yapan kişi ve gerekçe kaydedilir; önceki sürüme tek adımda dönülür (`config-versions/{configVersionId}/rollback`).

### Açık soru

- **PDF kabul edilmiyor.** Hak belgeleri ve resmî yazılar sıkça PDF gelir. [41-data-model.md](41-data-model.md) `declared_mime` yalnız görsel kabul ettiği için spec de PDF'i kaldırdı; belge ekran görüntüsü olarak yüklenir. PDF desteği istenirse ayrı tarama ve hiçbir zaman önizlenmeyen saklama gerekir (FIL-02).
- **`support` rolünün maskesiz e-posta görmesi.** PRD §10, `support` rolünün e-postayı tam görüp göremeyeceğini açık bırakıyor. Spec bu işlemi yalnız `admin`'e verdi.
- **Revizyon modeli uyuşmazlığı.**
  - 41: konu bazlı (`subject_type`) revizyon; durumlar `draft`, `submitted`, `approved`, `rejected`, `withdrawn`, `applied`, `stale`.
  - Admin spec: tesis düzeyinde revizyon; durumlar `pending`, `approved`, `rejected`, `withdrawn`.
  - Koordinatör kararı (11.12.2026): API tesis düzeyinde revizyon paketi sunar, içte 41'in konu bazlı satırlarına açılır. Durum eşlemesi: API `pending` = 41 `submitted`; API `approved` = 41 `approved` ya da `applied`; `rejected` ve `withdrawn` aynı; 41'in `draft` ve `stale` durumları API'de görünmez (`stale` revizyonun onayı `409` döner).
- **Şifreli girişte bu dilimde olmayanlar (yarım).**
  - Panel ekranı: giriş formu, kod ve kurulum adımı ile yeniden doğrulama penceresi üç ucu çağırır (21.12.2026). Kayıt, şifremi unuttum, kayıt doğrulama ve yeni şifre ekranları ADM-14 uçlarını çağırır (panel dilimi; arka uç bu belgede).
  - E-postayla şifre yenileme ve kayıt: arka uç var (ADM-14, 21.12.2026). Gerçek e-posta gönderimi worker'da `ADMIN_PUBLIC_ORIGIN` ve panelde e-posta anahtarları girilince çalışır; ikisi de girilmeden bu e-postalar gitmez (durum: Doğrulanacak, sunucuda denenmedi).
  - Kurtarma kodu: yok. Doğrulayıcısını kaybeden yönetici için tek yol operatör komutudur (`reset-mfa`). E-postayla şifre yenileme doğrulayıcıyı sıfırlamaz.
  - Kullanıcıya bildirim: e-postayla şifre yenilemede hesap sahibine bildirim gider (`admin_password_changed`). Operatör komutuyla şifre değişiminde ve doğrulayıcı sıfırlamada hâlâ gitmiyor; AUT-04'ün bu parçası eksik.
  - Yerel hesapların panelden yönetimi (listeleme, devre dışı bırakma dışında): yok.
  - QR çizimi: uç `otpauth://` adresini verir; çizim panelin işidir.
- **İlk giriş penceresi.** Doğrulayıcı ilk girişte kaydedilir; o ana kadar hesabı yalnız şifre korur. Hesabı açan kişi ilk girişi hemen yapmalıdır. Aynı pencere `reset-mfa` komutundan sonra da açılır. Kayıt için ayrı, tek kullanımlık bir davet kodu istenirse ayrı iş.
- **Pepper değişimi.** `ADMIN_PEPPER` değişirse saklanan TOTP sırları açılamaz; yerel yöneticilerin doğrulayıcısı `reset-mfa` ile sıfırlanmalıdır. Anahtar sürümleme yok.
- **Yaygın şifre listesi küçük.** Liste elle derlenmiş birkaç yüz değer ve kalıp kuralıdır; sızmış şifre derlemesi değildir. PWD-03'ün "bilinen sızmış" kısmı bu yüzden kısmen karşılanır (durum: Doğrulanacak). Daha büyük, lisansı uygun bir yerel liste eklenebilir; tam şifre dış servise gönderilmez.
- **Rolsüz yeniden doğrulama (kapandı, 21.12.2026).** `adminPasswordReauth` da SSO ucu `adminStartReauth` gibi rolsüz hesaba kapalıdır (403); rolsüz hesabın yeniden doğrulama gerektiren bir işlemi yok.
- **Geçici kilitleme (kapandı, 21.12.2026; G-105).** Kimlik bütçesini (50 / saat, 200 / gün) bilerek dolduran biri hesabın sahibini artık alıkoyamaz: daha önce giriş yapılmış tarayıcı kendi sayacını kullanır ("Bilinen cihaz"). Şifreyi de bilen birinin kod sayacını doldurması 24.12.2026'da aynı yolla kapandı (G-110): bilinen cihazın kod adımı ve açık oturumun yeniden doğrulaması ayrı sayılır. Kalan durumlar: sahibin hiç giriş yapmadığı yeni bir tarayıcı pencere boyunca bekler; aynı çıkış IP'sini paylaşan biri IP sınıfını doldurabilir. Sayaçları elle sıfırlayan bir operatör komutu yok.
- **Kayıt ve yenileme: zamanlama farkı (ADM-14).** Yenileme isteğinde bilinmeyen hesap dalı token üretip şifreler ama iki satırlık veritabanı yazmasını yapmaz; kayıtlı adres dalı kayıt satırı yerine bildirim satırı yazar. Fark birkaç milisaniyedir ve hız sınırlarıyla sınırlanır; ölçülmedi (durum: Doğrulanacak). Gerekirse yanıt e-posta kuyruğa yazılmadan önce sabit süreye tamamlanabilir.
- **Kayıt ve yenileme: doğrulama durumu kodu.** Sözleşme notunda alan hataları "400 validation" diye geçiyordu; API'nin ortak kuralı ve kapıdaki şema doğrulaması `422 validation-failed` verdiği için kayıt ve yenileme uçları da 422 döner. Panel alan hatalarını durumdan bağımsız `errors[]` ile okur.
- **Kayıt: kim açabilir?** Staging/prod'da kayıt yalnız `ADMIN_REGISTER_EMAIL_DOMAINS` girilince açılır. Açık kayıtta herkes rolsüz hesap açabilir; hesap rol almadan hiçbir veriyi göremez, yine de sahte hesaplar rol talebi listesini kalabalıklaştırabilir. Davet bağlantısıyla kayıt ayrı iş.
- **Giriş yolları ucu ve IP bütçesi.** `GET /admin/v1/auth/methods` giriş sayfası her açıldığında çağrılır ve `admin-auth` IP bütçesinden (10 dakikada 20) yer. Aynı çıkış IP'sini paylaşan bir ekipte bütçe daralabilir; ucun ayrı bir okuma sınıfına alınması ayrı karar.
- **SSO kapatılırsa açık SSO oturumları.** SSO ayarı kaldırılınca SSO ile açılmış oturumlar süresi dolana kadar (en çok 8 saat) açık kalır. Hemen kapatılması istenirse operatör komutu ya da oturum iptali ayrı iş.
- **Admin CSRF ucu.** `GET /admin/v1/auth/csrf` admin'de korundu. Admin de aynı origin'de olduğu için istemci API'sindeki gibi okunabilir `__Host-acsrf` çerezine geçilebilir. Koordinatör kararı (11.12.2026): MVP'de `GET /admin/v1/auth/csrf` korunur; geçiş ikinci turda değerlendirilir.

---

## 11. Sürümleme, kullanımdan kaldırma ve mobil uyumluluk

### Doğrulanmış

- **RFC 9745** `Deprecation` yanıt başlığını tanımlıyor ([rfc-editor.org/rfc/rfc9745](https://www.rfc-editor.org/rfc/rfc9745.html), erişim: 11.12.2026). Kaldırma tarihi için ayrı `Sunset` başlığı RFC 8594'tedir; RFC 8594 bu turda ayrıca açılmadı.
- **[40-architecture.md](40-architecture.md) §8.2:**
  - İstemciler `X-Client-Version` gönderir (ör. `ios/1.4.2`). Bu bir güvenlik kontrolü değildir; sürüm envanteri ve hata ayıklama içindir.
  - Desteklenmeyen sürüm `400 client-version-unsupported` alır ve istemci güncelleme ekranı gösterir.

### Varsayım

- Mobil kullanıcıların bir kısmı uygulamayı haftalarca güncellemez. Sunucu, en az son iki küçük mobil sürümü ve en az 90 günü desteklemelidir.

### Öneri

**Sürüm politikası:**

- **Yol sürümü:** `/v1` tek aktif sürümdür. `/v2` yalnız geniş ve kırıcı bir yeniden tasarımda açılır.
- **Eklemeli değişiklikler kırıcı sayılmaz** ve `/v1` içinde yapılır:
  - yeni uç;
  - yeni isteğe bağlı istek alanı;
  - yeni yanıt alanı;
  - yeni enum değeri (yalnız yanıtta);
  - yeni problem `code`'u.
- **Kırıcı değişiklikler:**
  - alan kaldırma ya da yeniden adlandırma;
  - tür değiştirme;
  - yeni zorunlu istek alanı;
  - istek enum'unu daraltma;
  - durum kodunu değiştirme.

  Bunlar yeni bir uç ya da alanla yapılır. Eskisi en az 90 gün `Deprecation` başlığıyla sürer, sonra `Sunset` tarihinde kaldırılır.
- **Spec sürümü:** `info.version` anlamsal sürümdür (`0.1.0`). Eklemeli değişiklik küçük, kırıcı değişiklik büyük sürüm artırır.

**İstemci uyumluluk kuralları** (mobilde zorunlu):

- Bilinmeyen yanıt alanını yok sayar.
- Bilinmeyen enum değerini güvenli varsayılana çevirir:
  - `weatherStatus` → `unavailable` gibi gösterilir.
  - Bilinmeyen bildirim türü gösterilmez.
  - Bilinmeyen problem `code`'u HTTP durumuna göre işlenir.
- Bilinmeyen SSE olayını yok sayar.
- Tarih ve para alanlarını yalnız şemadaki biçimle okur.

**Asgari sürüm:**

- Sunucu platform başına asgari sürüm ayarı tutar (`/admin/v1/settings`, `client.min_versions`; A-10, 25.12.2026). Başlangıçta sınır yok; değişiklik en geç 30 saniyede etkili olur.
- Altındaki istemci 400 `client-version-unsupported` + `minimumVersion` alır.
- Başlık hiç gelmezse istek reddedilmez; yalnız sayılır.

**Kullanımdan kaldırma bildirimi:** Kaldırılacak uç yanıtına `Deprecation` ve `Sunset` başlıkları eklenir. Mobil istemci bunları telemetriye yazar. Şu an kullanımdan kalkan uç yok; başlıklar bu yüzden spec'te tanımlı değil.

### Açık soru

- **Desteklenen sürüm penceresi.** 90 gün ve son iki küçük sürüm penceresi mağaza yayın sıklığına göre gözden geçirilmeli (`50-roadmap.md` henüz yok).
- **Web istemcisi.** Web her yüklemede güncel sürümü aldığı için `X-Client-Version` web'de yalnız envanter amaçlı. Açık sekmede eski web paketi kalırsa ne olacağı (ör. "yeni sürüm var" bildirimi) ürün kararıdır.

---

## 12. Gözlemlenebilirlik ve önbellek

### Doğrulanmış

- **W3C Trace Context** `traceparent` ve `tracestate` başlıklarını tanımlıyor ([w3.org/TR/trace-context](https://www.w3.org/TR/trace-context/), erişim: 11.12.2026).
- **PRD Ek A.8:** problem gövdesinde `requestId` bulunur.
- **[40-architecture.md](40-architecture.md):**
  - Loglarda `/j/*`, `/r/*` ve `/v1/invites/{token}` yolları maskelenir (§14.8, LOG-02).
  - `/j/*` sayfası `private, no-store` (§13).
- **Koordinatör kararı (11.12.2026):** davet iptal edilince OG davet görselinin CDN önbelleği temizlenir.

### Varsayım

- CDN, `Cache-Control` başlığına uyar ve etiket ya da yol bazında anında temizlemeyi destekler. Sağlayıcı seçimi [40-architecture.md](40-architecture.md) ADR-019'dadır.

### Öneri

**İstek kimliği ve iz:**

- **`X-Request-Id`:**
  - Her yanıtta bulunur. Sunucu üretir (UUIDv7) ve problem gövdesindeki `requestId` ile aynıdır.
  - İnternetten gelen `X-Request-Id` kenarda atılır, böylece log enjeksiyonu ve korelasyon sahteciliği olmaz.
  - Kullanıcı destek talebinde bu kimliği verir.
- **`traceparent`:**
  - Dış istemciden gelen değer kenarda atılır ve yeni iz başlatılır.
  - İçeride `api` → `ai`, `api` → kuyruk → `worker` arasında yayılır.
  - Mobil ve web istemcisi iz başlatmaz (Varsayım; istemci izleri ayrı telemetridir).
- **Log alanları:** `requestId`, `traceId`, rota şablonu (ham yol değil), durum, süre, aktör türü ve takma kimliği, hız sınıfı. Ham gövde, token, e-posta, IBAN ve koordinat loglanmaz (LOG-02).
- **Uygulama notu (17.12.2026, P-08):**
  - Gelen `traceparent` ve `X-Request-Id` yok sayılır; yanıtta `traceparent` dönmez. Olay outbox'ına `requestId` ve `traceparent` yazılır; ai çağrısında ve kuyruk işinde iz sürer.
  - JSON log `LOG_FORMAT` ile seçilir (staging ve prod'da `json`). Aktör takma kimliği ve hız sınıfı alanları henüz yok.
  - Metrikler yalnız iç sağlık portunda `/metrics` (Prometheus metni). Genel API'de bu uç yok; sözleşmeye (43-openapi) girmez.
  - Ayrıntı: [40-architecture.md](40-architecture.md) §16 notu.

**Önbellek politikası:**

| Yanıt türü | `Cache-Control` | Diğer |
| --- | --- | --- |
| Kişisel ya da kimliğe bağlı her yanıt (plan, üye, harcama, `me`, arama sonucu, anlatım) | `private, no-store` | Paylaşılan önbellekte asla tutulmaz (AZ-03) |
| Problem yanıtları | `private, no-store` | — |
| Kimlikten bağımsız katalog (`/v1/regions`, `/v1/districts`, `/v1/tags`, `/v1/places` listesi ve ayrıntısı, `/v1/places/{placeId}/weather`, `/v1/radar/ranking`) | `public, max-age=300, stale-while-revalidate=60` | Güçlü `ETag`; `If-None-Match` ile 304. Kimlik yok sayılır; yanıt isteyen kişiye göre değişmez. |
| Paylaşılan plan (`/v1/share/plans/{shareId}`) | `public, max-age=60` | Kimlik ve çıkış noktası içermez (PLC-06 AC1) |
| OG görselleri (`/og/...`) | `public, no-cache` + güçlü `ETag` (D4-06) | Paylaşılan önbellek her kullanımda origin'e sorar (304); plan silme, davet iptali ve süre dolumunda eski kart verilmez. Geçersiz davet ve yanlış imza 404 (`no-store`). |
| Yönlendirme (`/r/{token}`) | `no-store` | `Referrer-Policy: no-referrer` |
| SSE anlatımı | `private, no-store` | Tamponlama kapalı |

- `Vary: Cookie, Authorization` gerekmez: kimliğe bağlı yanıtlar zaten paylaşılan önbelleğe girmez. Katalog yanıtları kimlikten bağımsızdır.
- CDN önbellek anahtarı yalnız yol + izinli sorgu parametreleridir. Bilinmeyen parametreler anahtardan atılır (önbellek zehirleme; DSY-01, P1).
- Güvenlik başlıkları (CSP, HSTS, `X-Content-Type-Options` vb.) [40-architecture.md](40-architecture.md) §14.2'dedir.

### Açık soru

- **Paylaşılan plan önbelleği.** Paylaşılan plan bağlantısı herkese açık önbelleklenince, yayından kaldırılan tesis en fazla 60 saniye görünmeye devam eder. Kaldırmada CDN temizliği eklenmeli mi? Öneri: evet, OG davet görseliyle aynı mekanizma.
- **Katalog önbelleği ve yayından kaldırma.** [40-architecture.md](40-architecture.md) §13 katalog sürümüyle (`catVer`) anında geçersizleştirmeyi öneriyor. Bu sözleşmedeki 300 saniyelik `max-age` ile birlikte nasıl çalışacağı (anahtarda sürüm mü, temizleme mi) netleşmeli.

---

## 13. Örnekler (kurgusal Türkçe veri)

### Doğrulanmış

- Bu bölümdeki JSON gövdeleri [43-openapi.yaml](43-openapi.yaml) içindeki örneklerden alındı. O örnekler kendi şemalarına karşı doğrulandı (§2, 11.12.2026).
- Radar yanıtındaki plan kartı okunabilirlik için kısaltıldı (`…`); tam hali spec'te.
- Kişi başı maliyet örneği PRD GRP-09 AC3 formülüyle elle hesaplandı.

### Varsayım

- Bütün kişi, tesis, belge numarası ve kimlikler kurgusaldır.
- Host `<alan>` yer tutucusudur.
- Başlıklarda gösterilen çerez ve token değerleri kısaltılmıştır.

### Öneri

#### 13.1 Weekend Radar araması

Ece web'de Kadıköy'den, 6 kişi ve bir köpekle, gelecek hafta sonu için arama yapıyor.

```http
POST /v1/radar/searches HTTP/1.1
Host: <alan>
Content-Type: application/json
Cookie: __Host-sid=…; __Host-csrf=c1.Ab3…
X-CSRF-Token: c1.Ab3…
X-Client-Version: web/2026.12.1
```

```json
{
  "timeWindow": {
    "preset": "next_weekend"
  },
  "origin": {
    "districtId": "01938a00-0000-7000-8000-0000000000a1"
  },
  "maxDriveMinutes": 120,
  "party": {
    "adults": 6,
    "children": 0,
    "pets": {
      "count": 1,
      "size": "medium"
    }
  },
  "budget": {
    "perPersonMaxKurus": 300000,
    "mode": "flexible"
  },
  "stay": {
    "type": "overnight",
    "nights": 1,
    "accommodationTypes": [
      "bungalow",
      "glamping"
    ]
  },
  "vibe": {
    "tags": [
      {
        "tag": "pet_friendly",
        "required": true
      },
      {
        "tag": "lakeside",
        "required": false
      }
    ]
  },
  "limit": 8
}
```

Yanıt: `201 Created`, `Location: /v1/radar/searches/01938a30-2222-7ccc-9ddd-000000000010`, `Cache-Control: private, no-store`.

```json
{
  "id": "01938a30-2222-7ccc-9ddd-000000000010",
  "createdAt": "2026-12-11T09:30:00Z",
  "rankingVersion": 1,
  "query": {
    "timeWindow": {
      "start": "2026-12-19T06:00:00Z",
      "end": "2026-12-20T16:00:00Z"
    },
    "maxDriveMinutes": 120,
    "party": {
      "adults": 6,
      "children": 0,
      "pets": {
        "count": 1,
        "size": "medium"
      }
    },
    "budget": {
      "perPersonMaxKurus": 300000,
      "mode": "flexible"
    },
    "stay": {
      "type": "overnight",
      "nights": 1,
      "accommodationTypes": [
        "bungalow",
        "glamping"
      ]
    },
    "vibe": {
      "tags": [
        {
          "tag": "pet_friendly",
          "required": true
        },
        {
          "tag": "lakeside",
          "required": false
        }
      ]
    },
    "limit": 8,
    "regionIds": [],
    "origin": {
      "cellId": "881ec96f9bfffff",
      "lat": 40.9912,
      "lon": 29.0301,
      "districtName": "Kadıköy"
    }
  },
  "weatherStatus": "available",
  "forecastIssuedAt": "2026-12-11T06:00:00Z",
  "routingStatus": "available",
  "coverage": {
    "inCoverage": true,
    "regions": [
      {
        "id": "01938a00-0000-7000-8000-000000000001",
        "name": "Sapanca–Kartepe"
      }
    ],
    "message": null
  },
  "resultLimitApplied": null,
  "plans": [
    {
      "id": "01938a30-2222-7ccc-9ddd-000000000011",
      "rank": 1,
      "score": 82.4,
      "reasons": [
        {
          "component": "vibe",
          "text": "Göl kenarı ve köpek kabul ediyor (his)"
        },
        {
          "component": "weather",
          "text": "Cumartesi açık ve 14°C (hava)"
        },
        {
          "component": "drive",
          "text": "1 sa 35 dk (yol)"
        }
      ],
      "region": {
        "id": "01938a00-0000-7000-8000-000000000001",
        "name": "Sapanca–Kartepe"
      },
      "travel": {
        "driveMinutes": 95,
        "approximate": false,
        "note": "Trafiksiz tahmini süre"
      },
      "cost": {
        "headcount": 6,
        "perPerson": {
          "minKurus": 158334,
          "maxKurus": 208334,
          "currency": "TRY"
        },
        "total": {
          "minKurus": 950000,
          "maxKurus": 1250000,
          "currency": "TRY"
        },
        "components": [
          {
            "kind": "accommodation",
            "label": "2 × 4 kişilik bungalov, 1 gece",
            "subjectId": "01938a10-3333-7eee-8fff-000000000021",
            "range": {
              "minKurus": 900000,
              "maxKurus": 1200000,
              "currency": "TRY"
            },
            "basis": "per_unit_night",
            "observedAt": "2026-11-28T12:00:00Z",
            "source": "phone",
            "freshness": "fresh"
          },
          {
            "kind": "pet_fee",
            "label": "Evcil hayvan ücreti",
            "subjectId": "01938a10-3333-7eee-8fff-000000000020",
            "range": {
              "minKurus": 50000,
              "maxKurus": 50000,
              "currency": "TRY"
            },
            "basis": "per_group",
            "observedAt": "2026-11-20T10:00:00Z",
            "source": "phone",
            "freshness": "fresh"
          }
        ],
        "excludes": [
          "road_costs"
        ],
        "notice": "Tahmini; rezervasyon her sağlayıcıyla ayrı yapılır."
      },
      "accommodation": {
        "place": {
          "id": "01938a10-3333-7eee-8fff-000000000020",
          "name": "Sapanca Sakin Göl Bungalov (kurgusal)"
        },
        "…": "…"
      },
      "weather": {
        "status": "available",
        "lowConfidence": false,
        "forecastIssuedAt": "2026-12-11T06:00:00Z",
        "…": "…"
      },
      "…": "scoreBreakdown, timeline, warnings, outboundLinks, disclaimer (tam hali spec'te)"
    }
  ],
  "relaxations": [],
  "tripId": null,
  "expiresAt": "2027-01-10T09:30:00Z"
}
```

Hava servisi çökmüş olsaydı yanıt yine 201 olurdu. O durumda:

- `weatherStatus` `unavailable` ve `forecastIssuedAt` `null` olurdu.
- Hava bileşeni nötr (0,5) hesaplanırdı.

Son 12 saat içindeki eski tahmin kullanılsaydı `weatherStatus` `stale` olurdu ve `forecastIssuedAt` tahmin zamanını taşırdı (RAD-06 AC3).

#### 13.2 Davet önizleme ve misafir katılımı

Mert, WhatsApp'tan gelen `/j/<token>` linkini açıyor. Web sayfası önce önizlemeyi çeker.

```http
GET /v1/invites/Q2xK9vTz4mW8pR1sN6yB3d HTTP/1.1
Host: <alan>
```

```json
{
  "trip": {
    "title": "İğneada kampı – Mayıs",
    "regionName": "İğneada",
    "dateRange": null,
    "status": "planning"
  },
  "full": false,
  "alreadyMember": false,
  "privacyNotice": {
    "version": "2026-12",
    "url": "https://staging.example.internal/aydinlatma"
  },
  "ogImageUrl": "https://staging.example.internal/og/invites/01938a31-3333-7aaa-8bbb-000000000001.Hk3vQ9sLm2Xr7TbW5yNc.png"
}
```

`ogImageUrl` davet token'ı içermez. Davet iptal edilince bu görsel CDN'den temizlenir.

```http
POST /v1/invites/Q2xK9vTz4mW8pR1sN6yB3d/join HTTP/1.1
Host: <alan>
Origin: https://<alan>
Content-Type: application/json
Idempotency-Key: 0f5d2a8e-6c1b-4e7a-9d3f-1a2b3c4d5e6f
```

```json
{
  "displayName": "Mert",
  "privacyNoticeVersion": "2026-12"
}
```

Yanıt: `201 Created` ve iki çerez:

- `Set-Cookie: __Host-gsid=…; HttpOnly; Secure; SameSite=Lax; Path=/`
- `Set-Cookie: __Host-csrf=…; Secure; SameSite=Strict; Path=/`

```json
{
  "tripId": "01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10",
  "memberId": "01938a2f-1111-7aaa-8bbb-000000000002",
  "role": "guest",
  "sessionType": "guest",
  "alreadyMember": false,
  "csrfToken": "c1.Gs7...misafir"
}
```

İptal edilmiş, süresi dolmuş ya da hiç var olmamış bir token için yanıt her zaman aynıdır:

```json
{
  "type": "https://example.internal/problems/invite-unavailable",
  "title": "Davet geçerli değil",
  "status": 404,
  "detail": "Bu davet geçerli değil; organizatörden yeni link isteyin.",
  "instance": "urn:request:01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e",
  "code": "invite-unavailable",
  "requestId": "01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e"
}
```

#### 13.3 Tarih oylaması

Mert "15–16 Mayıs" için Evet, "22–23 Mayıs" için Belki diyor.

```http
PUT /v1/trips/01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10/polls/01938a40-4444-7aaa-8bbb-000000000030/votes/me HTTP/1.1
Host: <alan>
Cookie: __Host-gsid=…; __Host-csrf=…
X-CSRF-Token: c1.Gs7…
Content-Type: application/json
```

```json
{
  "votes": [
    {
      "optionId": "01938a40-4444-7aaa-8bbb-000000000032",
      "value": "yes"
    },
    {
      "optionId": "01938a40-4444-7aaa-8bbb-000000000033",
      "value": "maybe"
    }
  ]
}
```

Yanıt `200 OK`. Güncel sonuçlar ve Mert'in kendi oyları döner.

```json
{
  "id": "01938a40-4444-7aaa-8bbb-000000000030",
  "type": "date",
  "status": "open",
  "closesAt": "2026-12-15T20:00:00Z",
  "anonymous": false,
  "options": [
    {
      "id": "01938a40-4444-7aaa-8bbb-000000000032",
      "label": "15–16 Mayıs",
      "startDate": "2027-05-15",
      "endDate": "2027-05-16",
      "planSnapshot": null,
      "infoChanged": false,
      "addedByMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
      "createdAt": "2026-12-11T09:30:00Z"
    },
    {
      "id": "01938a40-4444-7aaa-8bbb-000000000033",
      "label": "22–23 Mayıs",
      "startDate": "2027-05-22",
      "endDate": "2027-05-23",
      "planSnapshot": null,
      "infoChanged": false,
      "addedByMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
      "createdAt": "2026-12-11T09:30:00Z"
    }
  ],
  "results": [
    {
      "optionId": "01938a40-4444-7aaa-8bbb-000000000032",
      "rank": 1,
      "yes": 8,
      "maybe": 2,
      "no": 1
    },
    {
      "optionId": "01938a40-4444-7aaa-8bbb-000000000033",
      "rank": 2,
      "yes": 6,
      "maybe": 3,
      "no": 2
    }
  ],
  "ballots": [
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000002",
      "optionId": "01938a40-4444-7aaa-8bbb-000000000032",
      "value": "yes",
      "rank": null
    }
  ],
  "myBallots": [
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000002",
      "optionId": "01938a40-4444-7aaa-8bbb-000000000032",
      "value": "yes",
      "rank": null
    },
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000002",
      "optionId": "01938a40-4444-7aaa-8bbb-000000000033",
      "value": "maybe",
      "rank": null
    }
  ],
  "createdAt": "2026-12-11T09:30:00Z",
  "version": 10
}
```

#### 13.4 Kararı kilitleme

Organizatör Ece kazanan tarih ve planla kararı kilitliyor. İki ortak organizatör aynı anda denerse biri 409 `invalid-state` alır.

```http
POST /v1/trips/01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10/decision HTTP/1.1
Host: <alan>
Cookie: __Host-sid=…; __Host-csrf=…
X-CSRF-Token: c1.Ab3…
Content-Type: application/json
```

```json
{
  "dateOptionId": "01938a40-4444-7aaa-8bbb-000000000032",
  "planOptionId": "01938a40-4444-7aaa-8bbb-000000000034",
  "bookingOwnerMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
  "tripVersion": 9
}
```

Yanıt `201 Created`:

```json
{
  "decision": {
    "id": "01938a40-4444-7aaa-8bbb-000000000040",
    "sequence": 1,
    "dateRange": {
      "start": "2027-05-15",
      "end": "2027-05-16"
    },
    "plan": {
      "placeId": "01938a10-3333-7eee-8fff-000000000040",
      "placeName": "İğneada Longoz Kamp (kurgusal)",
      "licenseNumber": "KURGU-39-000456",
      "perPerson": {
        "minKurus": 288333,
        "maxKurus": 323334,
        "currency": "TRY"
      },
      "longestDriveMinutes": 215,
      "weather": null
    },
    "decidedByMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
    "reason": null,
    "differsFromWinner": false,
    "createdAt": "2026-12-11T09:30:00Z",
    "supersededAt": null
  },
  "trip": {
    "id": "01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10",
    "title": "İğneada kampı – Mayıs",
    "description": "Longoz yürüyüşü ve kamp.",
    "status": "decided",
    "settings": {
      "membersCanAddOptions": false,
      "anonymousVotes": false
    },
    "regionName": "İğneada",
    "dateRange": {
      "start": "2027-05-15",
      "end": "2027-05-16"
    },
    "currentDecisionId": "01938a40-4444-7aaa-8bbb-000000000040",
    "bookingOwnerMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
    "me": {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000001",
      "role": "organizer",
      "rsvp": "going"
    },
    "rsvpCounts": {
      "going": 7,
      "maybe": 3,
      "notGoing": 1,
      "pending": 1
    },
    "placeNoLongerListed": false,
    "createdAt": "2026-12-01T19:00:00Z",
    "updatedAt": "2026-12-11T09:30:00Z",
    "version": 10
  }
}
```

`tripVersion` uyuşmasaydı yanıt şöyle olurdu (kısaltılmış):

```json
{
  "type": "https://example.internal/problems/version-conflict",
  "title": "Kayıt başka biri tarafından değişti",
  "status": 409,
  "code": "version-conflict",
  "currentVersion": 10,
  "requestId": "01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e"
}
```

#### 13.5 Kişi başı maliyet tahmini (`basis=live`)

```http
GET /v1/trips/01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10/cost-estimate?basis=live&planOptionId=01938a40-4444-7aaa-8bbb-000000000034 HTTP/1.1
Host: <alan>
```

**Hesap** (GRP-09 AC3; manuel kalemde `amountKurus` her zaman toplamdır, PRD Ek A.2):

| Bileşen | Toplam (kuruş) | Pay |
| --- | --- | --- |
| 3 × 4 kişilik bungalov, 1 gece | 1.200.000–1.350.000 | ortak |
| Yakıt (manuel, `shared`) | 240.000 | ortak |
| **Ortak toplam** | **1.440.000–1.590.000** | |
| Evcil hayvan ücreti (1 hayvan, 1 gece) | 50.000 | kişiye özel (hayvan sahibi) |
| Kano turu, 4 katılımcı | 240.000–300.000 | kişiye özel (katılanlar) |
| **Tüm bileşenler (`total`)** | **1.730.000–1.940.000** | |

- **Ortak kişi başı** = ortak toplam / 6 (gelen sayısı) = 240.000–265.000 kuruş. Alt sınır aşağı, üst sınır yukarı yuvarlanır.
- **Evcil hayvan ücreti ortak paya girmez** (PRD GRP-09 AC3; J-05 kapandı). Yalnız hayvan sahibinin payıdır.
- **Tüm bileşenlerin kişi başı ortalaması** (`perPerson…`) = 1.730.000 / 6 ile 1.940.000 / 6 = 288.333–323.334 kuruş.
- **"Belki" diyen 2 kişi de gelirse** (N = 8), `withMaybe` tüm bileşenleri 8'e böler: 216.250–242.500 kuruş. Kombinasyon 8 kişi için yeniden seçilir; aktivite katılımcısı girilmediyse 8 kişi sayılır.

```json
{
  "tripId": "01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10",
  "basis": "live",
  "decisionId": null,
  "headcountGoing": 6,
  "headcountMaybe": 2,
  "unitAllocation": [
    {
      "unitId": "01938a10-3333-7eee-8fff-000000000021",
      "unitName": "4 kişilik bungalov",
      "count": 3,
      "nights": 1,
      "range": {
        "minKurus": 1200000,
        "maxKurus": 1350000,
        "currency": "TRY"
      }
    }
  ],
  "manualItems": [
    {
      "id": "01938a44-5555-7aaa-8bbb-000000000001",
      "label": "Yakıt (tahmini)",
      "amountKurus": 240000,
      "scope": "shared",
      "participantCount": null,
      "estimated": true,
      "createdByMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
      "createdAt": "2026-12-11T09:30:00Z",
      "updatedAt": "2026-12-11T09:30:00Z",
      "version": 1
    }
  ],
  "activityParticipants": [
    {
      "experienceId": "01938a10-3333-7eee-8fff-000000000031",
      "count": 4
    }
  ],
  "sharedPerPersonMinKurus": 240000,
  "sharedPerPersonMaxKurus": 265000,
  "perPersonMinKurus": 288333,
  "perPersonMaxKurus": 323334,
  "computedAt": "2026-12-11T09:30:00Z",
  "allocationMode": "cheapest",
  "allocationOptions": {
    "cheapest": [
      {
        "unitId": "01938a10-3333-7eee-8fff-000000000021",
        "unitName": "4 kişilik bungalov",
        "count": 3,
        "nights": 1,
        "range": {
          "minKurus": 1200000,
          "maxKurus": 1350000,
          "currency": "TRY"
        }
      }
    ],
    "fewestUnits": [
      {
        "unitId": "01938a10-3333-7eee-8fff-000000000022",
        "unitName": "8 kişilik dağ evi",
        "count": 1,
        "nights": 1,
        "range": {
          "minKurus": 1400000,
          "maxKurus": 1600000,
          "currency": "TRY"
        }
      }
    ]
  },
  "withMaybe": {
    "headcount": 8,
    "perPersonMinKurus": 216250,
    "perPersonMaxKurus": 242500
  },
  "components": [
    {
      "kind": "accommodation",
      "label": "3 × 4 kişilik bungalov, 1 gece",
      "subjectId": "01938a10-3333-7eee-8fff-000000000021",
      "range": {
        "minKurus": 1200000,
        "maxKurus": 1350000,
        "currency": "TRY"
      },
      "basis": "per_unit_night",
      "observedAt": "2026-11-28T12:00:00Z",
      "source": "phone",
      "freshness": "fresh"
    },
    {
      "kind": "pet_fee",
      "label": "Evcil hayvan ücreti (1 hayvan)",
      "subjectId": null,
      "range": {
        "minKurus": 50000,
        "maxKurus": 50000,
        "currency": "TRY"
      },
      "basis": "total",
      "observedAt": "2026-11-20T10:00:00Z",
      "source": "phone",
      "freshness": "fresh"
    },
    {
      "kind": "activity",
      "label": "Longoz kano turu × 4 kişi",
      "subjectId": "01938a10-3333-7eee-8fff-000000000031",
      "range": {
        "minKurus": 240000,
        "maxKurus": 300000,
        "currency": "TRY"
      },
      "basis": "per_person",
      "observedAt": "2026-11-15T10:00:00Z",
      "source": "website",
      "freshness": "fresh"
    },
    {
      "kind": "manual",
      "label": "Yakıt (tahmini)",
      "subjectId": "01938a44-5555-7aaa-8bbb-000000000001",
      "range": {
        "minKurus": 240000,
        "maxKurus": 240000,
        "currency": "TRY"
      },
      "basis": "total",
      "observedAt": null,
      "source": "organizer_estimate",
      "freshness": "estimate"
    }
  ],
  "allocationVersion": 3,
  "notice": "Tahmini tutardır; fiyatı tesisle teyit et.",
  "planOptionId": "01938a40-4444-7aaa-8bbb-000000000034",
  "total": {
    "minKurus": 1730000,
    "maxKurus": 1940000,
    "currency": "TRY"
  },
  "warnings": []
}
```

Bir `per_participant` manuel kalem örneği: "Kano fotoğraf paketi (toplam)", `amountKurus: 100000`, `participantCount: 4`. Toplam 1.000 TL yalnız 4 katılımcıya bölünür; katılımcı başına 250 TL düşer.

#### 13.6 Harcama ekleme

Ece bungalov kaparosunu ödedi ve üç kişiye eşit bölüyor.

```http
POST /v1/trips/01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10/expenses HTTP/1.1
Host: <alan>
Authorization: Bearer eyJhbGciOi…
Idempotency-Key: 5b9e1c2d-3f4a-4b6c-8d7e-9f0a1b2c3d4e
Content-Type: application/json
X-Client-Version: ios/1.4.2
```

```json
{
  "payerMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
  "amountKurus": 1200000,
  "currency": "TRY",
  "description": "Bungalov kaparo",
  "category": "accommodation",
  "spentOn": "2027-05-01",
  "splitType": "equal",
  "shares": [
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000001"
    },
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000002"
    },
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000003"
    }
  ]
}
```

Yanıt `201 Created`:

```json
{
  "id": "01938a50-5555-7aaa-8bbb-000000000050",
  "payerMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
  "amountKurus": 1200000,
  "currency": "TRY",
  "description": "Bungalov kaparo",
  "category": "accommodation",
  "spentOn": "2027-05-01",
  "splitType": "equal",
  "shares": [
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000001",
      "weight": null,
      "amountKurus": 400000
    },
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000002",
      "weight": null,
      "amountKurus": 400000
    },
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000003",
      "weight": null,
      "amountKurus": 400000
    }
  ],
  "createdByMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
  "createdAt": "2026-12-11T09:30:00Z",
  "updatedAt": "2026-12-11T09:30:00Z",
  "deletedAt": null,
  "version": 1
}
```

Ağ koparsa mobil istemci aynı `Idempotency-Key` ile tekrar dener. İkinci yanıt aynı gövdeyi `Idempotent-Replayed: true` ile döner; harcama iki kez yazılmaz.

#### 13.7 Hesaplaşma ve transfer

Defter durumu:

```http
GET /v1/trips/01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10/settlement HTTP/1.1
Host: <alan>
```

```json
{
  "currency": "TRY",
  "balances": [
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000001",
      "displayName": "Ece",
      "paidKurus": 1200000,
      "owedKurus": 400000,
      "netKurus": 800000
    },
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000002",
      "displayName": "Mert",
      "paidKurus": 0,
      "owedKurus": 400000,
      "netKurus": -400000
    },
    {
      "memberId": "01938a2f-1111-7aaa-8bbb-000000000003",
      "displayName": "Zeynep",
      "paidKurus": 0,
      "owedKurus": 400000,
      "netKurus": -400000
    }
  ],
  "suggestedTransfers": [
    {
      "fromMemberId": "01938a2f-1111-7aaa-8bbb-000000000002",
      "toMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
      "amountKurus": 400000,
      "payoutInfoAvailable": true
    },
    {
      "fromMemberId": "01938a2f-1111-7aaa-8bbb-000000000003",
      "toMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
      "amountKurus": 400000,
      "payoutInfoAvailable": true
    }
  ],
  "transfers": [],
  "computedAt": "2026-12-11T09:30:00Z",
  "notice": "Transfer kendi bankan üzerinden yapılır; platform para tutmaz ve aktarmaz."
}
```

Mert kendi bankasından Ece'ye 4.000 TL gönderip işaretliyor (platform para hareketi yapmaz; İL-03):

```http
POST /v1/trips/01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10/transfers HTTP/1.1
Host: <alan>
Cookie: __Host-gsid=…; __Host-csrf=…
X-CSRF-Token: c1.Gs7…
Idempotency-Key: 8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d
Content-Type: application/json
```

```json
{
  "toMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
  "amountKurus": 400000
}
```

```json
{
  "id": "01938a50-5555-7aaa-8bbb-000000000060",
  "fromMemberId": "01938a2f-1111-7aaa-8bbb-000000000002",
  "toMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
  "amountKurus": 400000,
  "status": "marked_sent",
  "note": null,
  "createdAt": "2026-12-11T09:30:00Z",
  "updatedAt": "2026-12-11T09:30:00Z",
  "version": 1
}
```

Ece parayı aldığını onaylıyor:

```http
POST /v1/trips/01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10/transfers/01938a50-5555-7aaa-8bbb-000000000060/confirm HTTP/1.1
Idempotency-Key: 2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f
```

```json
{
  "version": 1
}
```

```json
{
  "id": "01938a50-5555-7aaa-8bbb-000000000060",
  "fromMemberId": "01938a2f-1111-7aaa-8bbb-000000000002",
  "toMemberId": "01938a2f-1111-7aaa-8bbb-000000000001",
  "amountKurus": 400000,
  "status": "confirmed",
  "note": null,
  "createdAt": "2026-12-11T09:30:00Z",
  "updatedAt": "2026-12-11T18:05:00Z",
  "version": 2
}
```

#### 13.8 Diğer cihazı bağlama

Mert'in iki misafir kaydı birleştirildi ve eski telefonundaki oturum iptal edildi. Mert hedef kaydın açık olduğu cihazda kod üretiyor:

```json
{
  "code": "7KQ4M9TX",
  "expiresAt": "2026-12-11T09:40:00Z",
  "createdAt": "2026-12-11T09:30:00Z"
}
```

Eski telefonda kodu giriyor (kimliksiz istek, yalnız `Origin` kontrolü):

```json
{
  "code": "7KQ4-M9TX"
}
```

Yanıt `200 OK` ve yeni `__Host-gsid` çerezi:

```json
{
  "tripId": "01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10",
  "memberId": "01938a2f-1111-7aaa-8bbb-000000000002",
  "role": "guest",
  "sessionType": "guest",
  "csrfToken": "c1.Dl4KqT0vB7nW2mL5pR8sD3fG6hJ1kA4-kisaltildi"
}
```

#### 13.9 AI ayrıştırma ve anlatım

Ayrıştırma isteği ve çipli yanıt:

```json
{
  "text": "Kadıköy'den 2 saat, 6 kişi, kişi başı 3.000 TL, göl kenarı, köpek de geliyor",
  "locale": "tr-TR"
}
```

```json
{
  "query": {
    "timeWindow": {
      "preset": "this_weekend"
    },
    "origin": {
      "districtId": "01938a00-0000-7000-8000-0000000000a1"
    },
    "maxDriveMinutes": 120,
    "party": {
      "adults": 6,
      "pets": {
        "count": 1,
        "size": "medium"
      }
    },
    "budget": {
      "perPersonMaxKurus": 300000,
      "mode": "flexible"
    },
    "vibe": {
      "tags": [
        {
          "tag": "lakeside",
          "required": false
        },
        {
          "tag": "pet_friendly",
          "required": true
        }
      ]
    }
  },
  "chips": [
    {
      "pointer": "/timeWindow",
      "label": "Bu hafta sonu",
      "source": "default",
      "evidence": null,
      "severity": "info"
    },
    {
      "pointer": "/origin",
      "label": "Kadıköy",
      "source": "ai",
      "evidence": "Kadıköy'den",
      "severity": "info"
    },
    {
      "pointer": "/maxDriveMinutes",
      "label": "2 sa",
      "source": "ai",
      "evidence": "2 saat",
      "severity": "info"
    },
    {
      "pointer": "/party/adults",
      "label": "6 yetişkin",
      "source": "ai",
      "evidence": "6 kişi",
      "severity": "info"
    },
    {
      "pointer": "/party/pets",
      "label": "köpek (orta boy varsayıldı)",
      "source": "ai",
      "evidence": "köpek de geliyor",
      "severity": "warning"
    },
    {
      "pointer": "/budget",
      "label": "kişi başı ≤ 3.000 TL (esnek, varsayılan)",
      "source": "ai",
      "evidence": "kişi başı 3.000 TL",
      "severity": "info"
    },
    {
      "pointer": "/vibe/tags/0",
      "label": "göl kenarı",
      "source": "ai",
      "evidence": "göl kenarı",
      "severity": "info"
    },
    {
      "pointer": "/vibe/tags/1",
      "label": "evcil hayvan kabul (şart)",
      "source": "ai",
      "evidence": "köpek de geliyor",
      "severity": "info"
    }
  ],
  "unparsed": [],
  "promptVersion": "parse-2026-12-01"
}
```

Anlatım akışı (SSE) telde şöyle görünür:

```text
event: sentence
data: {"index":0,"text":"Sapanca Sakin Göl Bungalov (kurgusal), Kadıköy'den yaklaşık 1 sa 35 dk uzaklıkta."}

: keep-alive

event: sentence
data: {"index":1,"text":"Cumartesi hava açık görünüyor; köpeğinizle göl kıyısında yürüyüş yapabilirsiniz."}

event: done
data: {"narrationId":"01938a70-0000-7aaa-8bbb-000000000001","status":"completed","sentenceCount":2}
```

AI kapalıysa aynı istek akış açılmadan `503` döner:

```json
{
  "type": "https://example.internal/problems/ai-unavailable",
  "title": "Asistan şu an kullanılamıyor",
  "status": 503,
  "detail": "Formu kullanarak aramaya devam edebilirsiniz.",
  "code": "ai-unavailable",
  "reason": "disabled",
  "requestId": "01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e"
}
```

### Açık soru

- **"Belki" senaryosunun tanımı.** Ek A.2'deki `sharedPerPerson…` ve `perPerson…` alanlarının yorumu: ortak giderler / gelen sayısı ve tüm bileşenler / gelen sayısı. `withMaybe` ise tüm bileşenleri N + belki sayısına bölüyor. PRD GRP-09'daki "Belki senaryosu" ifadesinin hangi toplamı kastettiği netleşmeli; spec şimdilik tüm bileşenleri kullanıyor.
- **Yuvarlama.** Spec örnekleri aralığı genişletecek şekilde yuvarlıyor: alt sınır aşağı, üst sınır yukarı. Bu kural onaylanmalı. Defterdeki pay dağıtımında kalan kuruşun kime yazılacağı [41-data-model.md](41-data-model.md) ile aynı kurala bağlanmalı.
