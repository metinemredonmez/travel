# Pazar araştırması: travel / Weekend Radar (13 Aralık 2026)

Bu belgede:

- bugün elimizde ne olduğu (dosya:satır kanıtıyla);
- sahibin diğer projelerinden alınabilecek hazır kod;
- dünyadaki ve Türkiye'deki rakipler (fiyat ve son 12 ay);
- özellik kıyası ve iki liste (bizde olup onlarda olmayan, onlarda olup bizde olmayan);
- Türkiye'ye ve dünyaya özgü yasal konular;
- dış servislerin sınırları ve maliyetleri;
- sahibin vereceği kararlar ve önerilen sprint sırası.

Kod değişmedi. Bu belge öneridir. Kararları sahip verir (11. bölüm). Sahip onaylamadan `docs/50-roadmap.md` güncellenmez.

**Etiketler:**
- **[R]:** üreticinin kendi sayfası, basın bülteni ya da mağaza kaydı.
- **[R\*]:** resmî sayfa, ama site otomatik erişime 403 verdiği için arama özetinden okundu.
- **[3P]:** bağımsız kaynak (haber, inceleme, dizin).

Bütün kaynaklara 13.12.2026'da erişildi; tam liste en sonda. Bulunamayan bilgi "doğrulanamadı" diye yazıldı. Fiyatlar sık değişir; karar öncesi üreticinin sayfasından yeniden bakılır.

---

## 1. Kısa sonuç

### Doğrulanmış

**Büyük platformlar 2026'da hazır plan işine girdi:**
- **Google:** Ask Maps günlük itinerary veriyor: numaralı pinler, paylaşım, Docs'a aktarım, 200'den fazla ülke (16.11.2026). AI Mode 18.02.2026'dan beri Türkiye'de açık [R].
- **Mindtrip:** ücretsiz grup planlama (davet, sohbet, oylama, ortak plan) ve ajanlı rezervasyon ("Book Anything", 30.11–03.12.2026) sunuyor [R].
- **Booking Holdings:** Lola'yı (29.09.2026) ve Vayo'yu (özel beta) çıkardı [3P].
- **Expedia:** Layla'yı satın aldı (31.07.2026) [R].
- **OpenAI:** Odessia'yı satın aldı (10.11.2026) [3P].

**Outdoor uygulamaları AI asistanlarının içine girdi:**
- AllTrails, Komoot, Viator ve GetYourGuide ChatGPT ya da Claude içinde çalışıyor.
- Viator, Gemini'deki ilk "connected app" oldu (30.07.2026) [R].

**Türkiye'deki OTA'lar daha çok satış tarafında yarışıyor:**
- Taksit, banka kampanyası, kendi puan sistemleri ve 444'lü çağrı merkezi var.
- Kamp envanteri ince. Kampyeri.org'da online ödeme yok; rezervasyon işletmeyle telefon ya da WhatsApp üzerinden yapılıyor [R].
- İki bağımsız AI görünürlük endeksinde (Eylül ve Kasım 2026) kamp platformları hiç yer almıyor [3P].

**Yasa tarafında:**
- **KTB Genelgesi 2026/4 (14.08.2026):** platformlar Bakanlığın belge doğrulama sistemini yazılımlarına "ivedilikle" bağlamalı. Bakanlığın tespit ettiği ilanlar tamamen kaldırılmalı [3P].
- **Facility Verify API (v1.0):** onaylı platformlara açık bir belge sorgulama API'si var [R].

**İncelenen rakiplerin hiçbiri** hava, sürüş menzili, grup oylaması ve masraf paylaşımını tek üründe birleştirmiyor.

**Bizde bugün:** temel taraf sağlam ve testli. Hesap, tesis kataloğu, belge zorunluluğu, tesis hava durumu, doğrudan iletişim, hız sınırı ve satır düzeyi güvenlik hazır. Ürünün çekirdeği ise henüz yok: radar araması, grup planı, masraf ve AI.

### Varsayım
- Google Ask Maps'in Türkiye'de açık olduğu doğrulanamadı. Açıldığında kullanıcı kazanma maliyeti olmayan en güçlü rakip olur.
- Yabancı platform kanun teklifi Genel Kurul'dan geçerse Booking.com 01.01.2027'den sonra Türkiye'de tesis satışına dönebilir [3P]. Genel Kurul'dan geçtiği doğrulanamadı.

### Öneri

**Önerilen konum:**
> "Türkiye'de hafta sonu için: arabayla gidebileceğin mesafedeki, havası uygun, belgesi doğrulanmış kamp, bungalov ve aktiviteyi grubunla seç; masrafı bölüş. Uçuş, otel fiyatı karşılaştırma ve platform içi ödemeyle şimdilik yarışmayız."

Üç ayak var:
1. Doğrulanmış ve tarihli veri.
2. Hava ve sürüş menziline göre hazır plan.
3. Grup kararı ve masraf.

AI yalnız niyeti yapılandırır ve sonucu anlatır. Fiyat, belge, mesafe ve hava değeri üretmez (PRD İL-08).

### Açık soru
- Ask Maps ve Mindtrip Türkçe ve Türkiye envanteriyle gelirse hangi ayak bizi ayakta tutar? Önerilen cevap: doğrulanmış kamp ve bungalov verisi ile grup ve masraf akışı.

---

## 2. Piyasadaki uygulama türleri

### Doğrulanmış

| Tür | Öne çıkanlar | En iyi yaptıkları | Fiyat modeli (tarih) |
|---|---|---|---|
| Büyük platformların AI planlayıcıları | Google AI Mode, Gemini, Ask Maps; ChatGPT uygulamaları | Canlı harita ve yer verisi, dağıtım | Kullanıcıya ücretsiz. Gemini Spark, AI Ultra ile $100–200/ay, ABD (19.05.2026) [R] |
| AI seyahat ajanları | Mindtrip, Layla, Lola, Voyage Labs (Atlas) | Sohbetle plan ve rezervasyon | Mindtrip ücretsiz. Layla $49,99/yıl. Lola VIP $25/ay (12.2026) [R] |
| Gezi planlayıcı | Wanderlog, Roadtrippers | Haritalı itinerary, bütçe, duraklar | Wanderlog Pro TR App Store ₺749,99–2.499,99/yıl. Roadtrippers $35,99–59,99/yıl (12.2026) [R] |
| Konaklama pazaryeri | Airbnb, Booking.com, Hipcamp, Pitchup | Envanter, rezervasyon, yorum | Komisyon. Airbnb ev sahibi tek ücret çoğunlukla %15,5 [R]. Hipcamp ABD %15 [R\*] |
| Outdoor rota ve nokta | AllTrails, Komoot, park4night | Patika, rota, offline harita | Abonelik. AllTrails Peak $79,99/yıl [3P]. Komoot TR ₺229,99–2.499,99 [R]. park4night+ £9,99/yıl [R] |
| Aktivite pazaryeri | Viator, GetYourGuide | Tur ve bilet envanteri | Affiliate: Viator %8, 30 gün çerez [R]. GetYourGuide Awin profili %7 [R-ağ] |
| Grup ve etkinlik | Splitwise, Partiful, Roameo, Anywayr | Masraf, RSVP, oylama | Splitwise ücretsiz + Pro. Partiful ücretsiz, biletli etkinlikte ücret [R] |
| Türk OTA'ları | Enuygun, Etstur, Tatilsepeti, Jolly, Setur, Otelz, Tatilbudur, Obilet | Otel ve tur satışı, taksit, kampanya | Kullanıcıya ücretsiz; komisyon kamuya açık değil |
| Türk kamp rehberi | Kampyeri.org, Kampbu, Kampline | Kamp alanı kapsamı | Kampyeri kampçıya ücretsiz, online ödeme yok [R]. Kampline'da "Güvenli Ödeme" var, komisyonu doğrulanamadı [R] |

### Varsayım
- Bizim yerimiz "gezi planlayıcı", "kamp rehberi" ve "grup" türlerinin kesişimi. Konaklama pazaryerleriyle doğrudan yarışmayız.

### Öneri
- Aktivite pazaryerleri (Viator, GetYourGuide) rakip değil, ortak sayılmalı: affiliate (OUT-01).

### Açık soru
- Türk OTA'larıyla (Etstur, Enuygun) affiliate ortaklığı mümkün mü? Programları doğrulanamadı.

---

## 3. Bizde ne var (commit `2434177`)

Durum:
- **Var:** çalışıyor ve testli.
- **Kısmen:** bir parçası var ya da yalnız backend'de var.
- **Yok:** kod yok; belgede plan olabilir.

Kanıt `dosya:satır` biçiminde. Testler: birim (api 68, db 7, web 6) ve entegrasyon (db 25, api 78). CI yeşil.

### Doğrulanmış

| Grup | Özellik | Durum | Kanıt |
| --- | --- | --- | --- |
| Hesap | E-posta ile tek kullanımlık kod (OTP) girişi | Var | `apps/api/src/modules/identity/auth.controller.ts:17`, `apps/api/src/modules/identity/otp.ts:43`; test `apps/api/test/identity.int.test.ts` |
| Hesap | Oturum (`__Host-` çerez), CSRF, Origin denetimi | Var | `apps/api/src/modules/identity/sessions.ts:27`, `apps/api/src/platform/csrf.ts:13`, `apps/api/src/platform/access.ts:77` |
| Hesap | Kapalı beta davet kodu | Kısmen: komut satırı aracı var, bekleme listesi yok | `apps/api/src/cli/beta-invite.ts`, `apps/api/src/platform/problem.ts:119` |
| Hesap | Web giriş sayfası | Var | `apps/web/app/giris/page.tsx:9` |
| Hesap | Apple ya da Google ile giriş | Yok | PRD ACC-02 |
| Hesap | Hesap silme, veri dışa aktarma, misafiri hesaba yükseltme | Yok | PRD ACC-04, ACC-05, ACC-07 |
| Keşif | Kayıtlı çıkış noktası: en çok 3, H3 r8 hücresine yuvarlanır | Var | `apps/api/src/modules/identity/saved-origins.controller.ts:13`, `:21`, `:30`; `apps/api/src/modules/geo/cells.ts:45`; test `apps/api/test/geo.int.test.ts` |
| Keşif | İlçe araması: Türkçe harf katlama, yazım hatası toleransı | Var | `apps/api/src/modules/geo/districts.controller.ts:18`; test `packages/db/test/districts.unit.test.ts` |
| Keşif | Tesis listesi: bölge, kategori, etiket filtresi; imleçli sayfalama | Var | `apps/api/src/modules/catalog/places.controller.ts:37`, `:38`; `apps/api/src/platform/cursor.ts:10`; test `apps/api/test/catalog.int.test.ts` |
| Keşif | Tesis ayrıntısı: belge no ve doğrulama tarihi, fiyat aralığı ve gözlem tarihi, evcil hayvan kuralı | Var | `apps/api/src/modules/catalog/places.controller.ts:70`; `apps/api/src/modules/catalog/place-view.ts:194`, `:218`, `:232`, `:244` |
| Keşif | Web'de tesis listesi ve ayrıntı sayfaları | Var | `apps/web/app/tesisler/page.tsx:19`, `apps/web/app/tesisler/[placeId]/page.tsx:22` |
| Keşif | His etiketleri sözlüğü | Var | `apps/api/src/modules/catalog/tags.controller.ts:16`, `packages/db/migrations/0002_seed_tag_vocabulary_v1.sql`; test `apps/api/test/tags.int.test.ts` |
| Keşif | Tesis hava durumu: 16 gün, uyarılar, eski tahmin, nötr bozulma | Var | `apps/api/src/modules/weather/place-weather.controller.ts:30`, `apps/api/src/modules/weather/forecasts.ts:18`; test `apps/api/test/weather.int.test.ts` |
| Keşif | Aktiviteye göre hava skoru (kamp, su sporu, yürüyüş, kapalı mekân; fırtına cezası) | Kısmen: fonksiyon hazır, radara bağlı değil | `apps/api/src/modules/weather/score.ts:121` |
| Keşif | Radar araması (zaman, menzil, bütçe, his → sıralı plan) | Yok | PRD RAD-01…09 |
| Keşif | Sürüş süresi menzili (Valhalla) | Yok | PRD RAD-05; iş GEO-02 |
| Keşif | Harita görünümü | Yok | PRD RAD-10 |
| Keşif | Kayıtlı arama, favori listesi | Yok | PRD RAD-11; favori PRD'de yok |
| Güven | Belgesiz tesis yayımlanamaz; süresi geçen belge tesisi askıya alır | Var | `packages/db/migrations/0006_catalog_core.sql:9`, `:35`–`:37`; `apps/api/src/modules/catalog/license-expiry.handler.ts:27`; test `apps/api/test/license-expiry.int.test.ts` |
| Güven | "Bu bilgi yanlış" bildirimi (günlük sınırlı) | Var | `apps/api/src/modules/catalog/reports.controller.ts:13`; test `apps/api/test/report.int.test.ts` |
| Güven | Sentetik veri üretimde açılmaz | Var | `apps/api/src/platform/synthetic-guard.ts:7`; test `apps/api/test/unit/synthetic-guard.unit.test.ts` |
| Yönlendirme | İletişim kanalları, imzalı dış yönlendirme (`/r`), hazır WhatsApp mesajı | Var | `apps/api/src/modules/outbound/redirect.controller.ts:23`, `apps/api/src/modules/outbound/redirect-token.ts:65`, `apps/api/src/modules/outbound/target-policy.ts:17`, `:53`; test `apps/api/test/outbound.int.test.ts` |
| Yönlendirme | Affiliate aktivite bağlantıları (Viator, GetYourGuide) | Yok | PRD OUT-01 |
| Grup | Grup planı, davet, misafir, RSVP, oylama, ortak program, .ics | Yok | PRD GRP-01…14 |
| Masraf | Masraf defteri, hesaplaşma, IBAN paylaşımı | Yok | PRD LED-01…05 |
| Bildirim | İşlem e-postası: kuyrukta, kod şifreli, yeniden denemeli | Var | `apps/api/src/modules/notifications/email-send.handler.ts:40`; test `apps/api/test/worker.int.test.ts` |
| Bildirim | Uygulama içi bildirim, mobil push | Yok | PRD NOT-01, NOT-03 |
| Yapay zekâ | Doğal dilden arama, plan anlatımı, AI servisi | Yok | PRD AI-01…04; `docs/42-ai-architecture.md` |
| Platform | Hız sınırı (sınıf başına, Valkey) ve Idempotency-Key | Var | `apps/api/src/platform/rate-limit.ts:195`, `apps/api/src/platform/idempotency.ts:93`, `:109`; test `apps/api/test/rate-limit.int.test.ts`, `apps/api/test/idempotency.int.test.ts` |
| Platform | Denetim kaydı ve güvenlik olayı kaydı | Var | `apps/api/src/platform/audit.ts:25`, `apps/api/src/platform/security-events.ts:31` |
| Platform | Outbox ve worker, zamanlanmış işler, bölüm bakımı | Var | `apps/api/src/platform/worker/outbox-relay.ts:34`, `apps/api/src/platform/worker/scheduler.ts:17`, `apps/api/src/platform/worker/partition-maintenance.ts:14` |
| Platform | Zarf şifreleme (e-posta kodu) | Var | `apps/api/src/platform/envelope.ts:18` |
| Platform | Satır düzeyi güvenlik (kayıtlı çıkış noktası) | Var | `apps/api/src/platform/actor-context.ts:18` |
| Platform | OpenAPI sözleşme testi: yanıtlar spec'e karşı denetlenir | Var | `apps/api/test/support/openapi.ts`, `apps/api/test/contract/routes.unit.test.ts` |
| Platform | Rol yetki envanteri testi: api ve worker admin'e ulaşamaz | Var | `packages/db/test/migrations.int.test.ts` |
| Platform | Web güvenlik başlıkları (nonce'lu CSP) | Var | `apps/web/proxy.ts:1` |
| Platform | CI: lint, tip, modül sınırı, birim, PostgreSQL ve Valkey ile entegrasyon, derleme | Var | `.github/workflows/ci.yml` |
| Platform | Swagger arayüzü | Yok: OpenAPI dosyası var ama sunulmuyor (SwaggerModule bulunamadı) | `docs/43-api.md` |
| Platform | Analitik ve çerez rızası | Yok | PRD PLT-01, ACC-06 |
| Platform | Çok dil (İngilizce) | Yok | PRD PLT-02 |
| Admin | Veri girişi, belge doğrulama, medya, kaldırma kuyruğu | Yok: sahibin izni bekleniyor | PRD ADM-01…09 |
| Mobil | Expo uygulaması | Yok: sahibin izni bekleniyor | PRD MOB-* |
| Ödeme | Ödeme ve rezervasyon | Yok: MVP dışı (W) | PRD §3 "Kesin olarak MVP dışı" |

### Varsayım
- Bugünkü veri pilot bölgeler için elle hazırlanmış kayıtlar ve seed. Gerçek veri girişi admin paneli (ADM-01) gelince başlar.

### Öneri
- Kanıt tablosu her sprint sonunda bu biçimde güncellenmeli.

### Açık soru
- Pilot bölgeler için ilk gerçek veri girişi admin panelinden önce mi yapılacak? Seçenekler 11. bölümde (K4).

---

## 4. Sahibin diğer projelerinde hazır kod

Bu bölüm sahibin diğer projelerinin adlarını ve dosya yollarını içerdiği için herkese açık depodan çıkarıldı (18.12.2026). Tam metin sahibin özel notlarında duruyor. Aşağıdaki tablolarda "Hazır kod" sütunu yalnız hazır kod olup olmadığını gösterir ("Var (özel not)" ya da "—").

Alınan kodun kuralları değişmedi: her parça `guvenlik` P0 kontrollerinden yeniden geçer ve testleriyle gelir; testi yoksa test yazılır. Sır, anahtar ve gerçek kullanıcı verisi taşınmaz.

---

## 5. Rakipler

### Doğrulanmış

#### 5.1 Dünya: AI planlayıcılar ve büyük platformlar

**Google (AI Mode, Gemini, Ask Maps)**
- **Ne yapıyor:** Arama, Haritalar, uçuş ve otel verisini AI ile birleştiriyor. En iyi yaptığı şey canlı harita ve yer verisine dayanan plan.
- **Fiyat:** Kullanıcıya ücretsiz. Gemini Spark ajanı AI Ultra ile $100 ya da $200/ay, yalnız ABD (19.05.2026) [R]. Temmuz 2026'da ABD'de AI Pro'ya da açıldı, yaklaşık $19,99/ay [3P].
- **Son 12 ay:**
  - 12.03.2026: Ask Maps, ABD ve Hindistan [R].
  - 06.08.2026: Gemini itinerary. Gmail'den plan çıkarıyor, Chrome'da uçuş rezervasyonunu başlatıyor [R].
  - 27.08.2026: AI Mode'da otel rezervasyonu (ABD, İngilizce; Booking.com, Expedia, Marriott vb.) [R].
  - 16.11.2026: Ask Maps günlük itinerary, 200'den fazla ülke. "Know before you go" uyarıları (hava, park, gecikme) önce ABD'de [R].
- **Türkiye:** AI Mode 18.02.2026'dan beri Türkiye'de ve seyahat planlama örnek kullanım olarak geçiyor [R]. Otel rezervasyonu yalnız ABD'de. Ask Maps'in Türkiye'de olup olmadığı doğrulanamadı.

**Mindtrip**
- **Ne yapıyor:** AI ile keşif, plan, karşılaştırma ve rezervasyon. En güçlü yanı grup planlama: davet, sohbet, oylama, ortak plan; öneriler herkesin tercihine göre.
- **Fiyat:** Tüketiciye ücretsiz. Gelir B2B'den ve içerik üretici programından geliyor; komisyon oranı doğrulanamadı [R].
- **Son 12 ay:**
  - 06.05.2026: sohbet içinde uçuş (Sabre, PayPal) [3P].
  - 03.06.2026: Avrupa'ya açılış [R].
  - Temmuz 2026: Mindtrip Stays, otel fiyat düşüş uyarısı [3P].
  - Ağustos 2026: çevrimdışı plan ve grup sohbet özetleri.
  - 29.09.2026: güncellemeleri izleyen ajanlar.
  - 30.11–03.12.2026: "Book Anything". Kullanıcının kendi hesaplarıyla, her adımı onaylanan rezervasyon [R].
- **Türkiye:** TR App Store'da var ve ücretsiz. Türkçe yok [R].

**Layla**
- **Ne yapıyor:** Sohbetle plan yapıp uçuş, otel, aktivite ve araç rezervasyonu yapan AI ajanı.
- **Fiyat:** ABD App Store $49,99/yıl ve $9,99/ay. TR App Store ₺2.499,99/yıl ve ₺499,99/ay (12.2026) [R].
- **Son 12 ay:**
  - 31.07.2026: Expedia Group satın aldı [R].
  - Sürüm notları (yıl sürüm sırasından çıkarıldı): Temmuz'da fotoğraf ve ekran görüntüsünden plan; Ekim'de harita ve sepet; Kasım'da uygulama içinde tam rezervasyon [R].
- **Türkiye:** Yalnız İngilizce, fiyatlar TL.

**Wanderlog**
- **Ne yapıyor:** Harita merkezli gezi planı, bütçe ve masraf takibi.
- **Fiyat:** Ücretsiz katman ve Pro. TR App Store'da yıllık ₺749,99–2.499,99, aylık ₺264,99 ve ₺439,90 (12.2026) [R]. Web'de resmî fiyat sayfası bulunamadı.
- **Son 12 ay:** Linkten ve reels paylaşımından plan oluşturma ("Import from anywhere"). Tarih sürüm notlarından çıkarıldı. AI ajan ya da grup duyurusu bulunamadı [R].
- **Türkiye:** wanderlog.com/tr Türkçe. iOS uygulaması yalnız İngilizce görünüyor [R].

**ChatGPT uygulamaları**
- **Ne yapıyor:** Sohbet içinde Booking.com, Expedia, Tripadvisor, Viator ve Skyscanner uygulamaları çalışıyor. Rezervasyon partnerin sitesinde tamamlanıyor.
- **Fiyat:** Uygulamalar tüm planlarda var. OpenAI'ın aldığı pay doğrulanamadı.
- **Son 12 ay:**
  - 18.12.2025: geliştiricilere uygulama gönderimi açıldı [3P].
  - 05.03.2026: sohbet içi satın almadan geri adım [3P].
  - 10.11.2026: Odessia'yı satın aldı [3P].
- **Türkiye:** Türkiye hariç tutulmamış; partner uygulamaları İngilizceyle başlıyor [R]. Türkçe destek doğrulanamadı.

**Airbnb**
- **Ne yapıyor:** Ev, deneyim ve hizmet pazaryeri. En güçlü yanı benzersiz ev envanteri ve yorumlar.
- **Fiyat:** Platform içi rezervasyon. Ev sahiplerinin çoğu için tek ücret %15,5 [R].
- **Son 12 ay:**
  - 20.05.2026: AI yorum özetleri [3P].
  - 30.09.2026: metin ve sesle AI arama (önce ABD), istek listesi karşılaştırması, arkadaşların gezilerini gösteren "Travel Map", mahalle sayfaları [R].
  - 23.09.2026: CEO, ajanın 2027'de geleceğini söyledi [3P].
- **Türkiye:** Türkçe arayüz ve TL var [R]. Yabancı platform kanun teklifi 06.10.2026'da Meclis komisyonundan geçti: yurt içi komisyona %17 tavan [3P].

**Tripadvisor ve Viator**
- **Ne yapıyor:** Tripadvisor yorumlarla keşif sunuyor; Viator tur ve aktivite pazaryeri (425.000'den fazla deneyim).
- **Fiyat:** Kullanıcıya ücretsiz. Viator affiliate %8, 30 gün çerez, aylık ödeme ($50 alt sınır) [R].
- **Son 12 ay:**
  - 23.04.2026: Claude'da [R].
  - 10.06.2026: "Reservation Sharing" ile grup bilet ve ayrıntıya güvenli linkle erişiyor; yorumlarda AI etiketleri; "Reserve Now Pay Later" [R].
  - 30.07.2026: Gemini'de ilk "connected app" [R].
  - 17.11.2026: uygulama içi AI asistanı, ek ücretli "Cancel for Any Reason" [3P].
  - Resmî MCP sunucusu var: arama ve ayrıntı veriyor, rezervasyon yapmıyor (tarihsiz) [R].
- **Türkiye:** Tripadvisor Türkçe; Sapanca sayfaları var. Viator uygulamasında Türkçe yok [R].

**Booking.com**
- **Ne yapıyor:** Konaklama, uçuş ve araç OTA'sı. En güçlü yanı anlık müsaitlik ve rezervasyon.
- **Fiyat:** Tesis komisyonu ve affiliate oranı resmî sayfada yok; doğrulanamadı.
- **Son 12 ay:**
  - MCP sunucusu yalnız onaylı ortaklara açık: arama ve müsaitlik var, rezervasyon yok [R].
  - 27.08.2026: Google AI Mode otel rezervasyonunun lansman ortağı [R].
  - 14.09.2026: beş AI deneyi [3P].
- **Türkiye:** 29.03.2017 tedbir kararından beri Türkiye'deki tesislerin satışı durmuş durumda. Dönüş yolu kanun teklifi. Güncel hukuki durum **[HUKUK-UZMAN]** (8. bölüm).

**Lola (Booking Holdings)**
- **Ne yapıyor:** 29.09.2026'da çıktı. Otel, restoran, etkinlik, uçuş ve aktiviteyi tek sohbette bulup rezerve ediyor; reklam almıyor.
- **Fiyat:** Member ücretsiz, VIP $25/ay (12 ay taahhüt) [R].
- **Son 12 ay:** Kasım 2026'da uçuş rezervasyonu eklendi [3P].
- **Türkiye ve grup:** Grup özelliği bulunamadı; Türkiye doğrulanamadı.

**Yeni girişimler (Aralık 2025 – Aralık 2026)**
- **Voyage Labs (Atlas):** $12M seed (17.11.2026). Haftalarca öğrenen, fiyat izleyen asistan; odağı seyahat ve outdoor. Özel betada, fiyatı yok [3P].
- **Odessia:** OpenAI satın aldı ve ürün kapandı (10.11.2026) [3P].
- **Roameo:** Mart 2026. Grup üyeleri mekânları kaydırarak oyluyor; eşleşmeler ortak programa dönüşüyor [3P].
- **Anywayr:** Grup seyahati: oylama, kişi başı ödeme linki, grup sohbetine eklenen bot. Lansman tarihi doğrulanamadı [3P].
- **Vayo (Booking Holdings):** 14.10.2026'dan beri özel betada [3P].

#### 5.2 Dünya: outdoor, grup ve aktivite

**Hipcamp**
- **Ne yapıyor:** Özel arazi ve kamu kamp alanı pazaryeri; 500.000'den fazla site.
- **Fiyat:** Ev sahibi komisyonu ABD'de özel arazi için %15, PMS entegre parklar için %12,5. Misafir hizmet bedeli en az $3 [R\*].
- **Son 12 ay:**
  - 13.01.2026: Sierra Club kulübeleri [R].
  - 03.03.2026: çiçeklenme tahmini için harita katmanı [R].
  - Ulusal Patika koleksiyonu: patikaya 5 mil yakın kamplar [R].
  - llms.txt dosyası "public booking API yok" diyor [R].
- **Türkiye:** Yok. Faaliyet ülkeleri ABD, Kanada, Avustralya, Yeni Zelanda, UK ve Fransa [R\*].

**AllTrails**
- **Ne yapıyor:** Patika keşfi ve navigasyon; 100 milyon üye (25.08.2026) [R].
- **Fiyat:** Plus $35,99/yıl, Peak $79,99/yıl (Mayıs 2025) [3P]. TR App Store Plus ₺79,99–199,99, Peak ₺419,99 [R].
- **Son 12 ay:**
  - 23.04.2026: Claude'da (çok günlük plan, ekipman listesi) [R].
  - 15.06.2026: doğrulanmış su, kamp ve manzara noktaları; otomatik offline indirme; yoğunluk bilgisi [R].
  - 06.08.2026: orman yangını katmanı [R].
  - ChatGPT uygulaması 20.11.2025'te çıktı [R].
- **Türkiye:** Türkçe yok. Envanter ince; örneğin Kaçkar'da 3 patika [R].

**Komoot**
- **Ne yapıyor:** Bisiklet ve yürüyüş rota planlayıcısı; 50 milyondan fazla kullanıcı.
- **Fiyat:** Premium yaklaşık €59,99/yıl [3P]. TR App Store ₺229,99–2.499,99 [R].
- **Son 12 ay:**
  - 26.01.2026: Apple Watch'ta offline navigasyon [R].
  - 10.02.2026: ChatGPT uygulaması [R].
  - 31.10.2026: orman yangını uyarısı [R].
  - 30.11.2026: 3.000 çok günlük rota, hediye abonelik [R].
  - Mart 2025'te Bending Spoons satın aldı [3P].
- **Türkiye:** Türkçe var, TL var [R].

**park4night**
- **Ne yapıyor:** Karavan ve van için topluluğun eklediği park ve kamp noktaları (yaklaşık 370.000 nokta).
- **Fiyat:** park4night+ £9,99/yıl [R]. İşletmeler için Bronze paket 100€/yıl [R\*].
- **Son 12 ay:** 25.02.2026: 5.000'den fazla noktada uygulama içi rezervasyon ve ABD'ye açılma [3P].
- **Türkiye:** Türkçe yok [R].

**Pitchup**
- **Ne yapıyor:** Kamp ve glamping rezervasyonu (UK).
- **Fiyat:** Tesis komisyon ödüyor; oran resmî sayfada yok [R\*].
- **Son 12 ay:** 06.02.2026: toplam £500 milyon rezervasyon [3P].
- **Türkiye:** 1–3 tesis (Göreme, Kaş, Daday) [R].

**Roadtrippers**
- **Ne yapıyor:** Otomobil ve karavan için rota üstü durak planlayıcısı.
- **Fiyat:** Basic $35,99, Pro $49,99 (ortak düzenleme), Premium $59,99/yıl (AI "Autopilot", offline harita) [R].
- **Son 12 ay:** Yeni özellik bulunamadı.
- **Türkiye:** Doğrulanamadı; ABD ve Kanada odaklı.

**Splitwise**
- **Ne yapıyor:** Grup masrafı ve borç sadeleştirme.
- **Fiyat:** Ücretsiz sürümde günlük masraf sınırı var; Pro fiyatı resmî sayfada yok [R].
- **Son 12 ay:** 16.10.2026: "Itemize". Fiş fotoğrafından kalem kalem bölüşme; uygulaması olmayan kişi QR kodla katılıyor (ABD ve UK) [3P].
- **Türkiye:** Türkçe yok [R].

**Partiful**
- **Ne yapıyor:** Tek linkle etkinlik daveti ve RSVP.
- **Fiyat:** Ücretsiz. Biletli etkinlikte ücret değişken [R].
- **Son 12 ay:** 02.06.2026: bilet satışı (ABD). "Find a Time" ile tarih oylaması [R]. Rakip olarak Snapchat Plans çıktı (10.09.2026) [3P].
- **Türkiye:** Doğrulanamadı.

**GetYourGuide**
- **Ne yapıyor:** Tur, bilet ve aktivite pazaryeri; 75.000'den fazla aktivite.
- **Fiyat:** Tedarikçi komisyonu ülkeye göre değişiyor [R]. Affiliate: Awin profili %7, 30 gün [R-ağ].
- **Son 12 ay:**
  - 22.04.2026: AI yorum özeti, operatöre mesaj kutusu [R\*].
  - ChatGPT ve Claude içinde [3P].
  - 15.09.2026: içerik üretici yorumları (beta) [3P].
- **Türkiye:** Türkçe site ve uygulama var; Türkiye envanteri var [R].

#### 5.3 Türkiye

**Enuygun**
- **Ne yapıyor:** Uçak, otel, otobüs, araç ve transfer. Bungalov sayfasında 546 sonuç var; Sapanca, Kartepe ve İğneada da içinde [R].
- **Fiyat:** Kullanıcıya ücretsiz. Axess ile 6 aya kadar taksit, ENCoin puanı (konaklamada "%5'e varan") [R].
- **Son 12 ay:**
  - 13.04.2026: ENUYGUN Kurumsal [3P].
  - 05.10.2026: Wegsuite. Oteller için AI destekli yönetim paneli; içinde AI fiyat ajanı ve WhatsApp ajanı var [3P].
  - MCP sunucusu 08.08.2025'te açıldı (pencere dışı) [3P].
- **Belge:** Altbilgide "Belge No: 7153" [R].

**Etstur**
- **Ne yapıyor:** Otel ağırlıklı; tur, villa, bungalov ve glamping de var. En iyi yaptığı şey yorum derinliği: İğneada'daki Longosphere Glamping 543 yorumla 8,7 puan [R].
- **Fiyat:** Ücretsiz. Taksit, MaxiPuan, erken rezervasyon [R].
- **Son 12 ay:**
  - Jetlink ile kurulmuş AI asistanı; yayın tarihi doğrulanamadı [3P].
  - Ağustos–Ekim 2026: tek rezervasyonda birden fazla oda [R].
  - 17.11.2026: AI görünürlük endeksinde birinci [3P].
- **Belge:** Acenta belge no ve TÜRSAB logosu. Tesis sayfasında tesisin KTB belgesi de gösteriliyor [R].

**Tatilsepeti**
- **Ne yapıyor:** Otel, tur ve paket; TatildeKirala ile kiralık bungalov.
- **Fiyat:** Ücretsiz. Taksit, "%25 ön ödeme", "Girişte Öde"; kiralık evde "%40 şimdi, kalanı kapıda". İptal koşulları açık yazılmış [R].
- **Son 12 ay:** 31.12.2025: iç süreçlerde AI hedefi [3P]. Tüketiciye yeni AI asistanı bulunamadı.
- **Belge:** Kiralık ev ilanında "Konut İzin Belgesi" numarası gösteriliyor [R].

**Kampyeri.org**
- **Ne yapıyor:** Kamp alanı rehberi ("500+"); çevrimdışı haritalı mobil uygulama.
- **Fiyat:** Kampçıya ücretsiz; işletmeler ücretsiz kayıt olabiliyor. Online ödeme yok; rezervasyon telefon ya da WhatsApp ile ("No one in between") [R].
- **Son 12 ay:** Tarihli yeni özellik ve AI bulunamadı.
- **Belge:** TÜRSAB ya da KTB numarası görünmüyor [R].

**Jolly**
- **Ne yapıyor:** Tur operatörü ve otel; "Paketle Kazan" ile kendi paketini kurma.
- **Fiyat:** "Şimdi Al, Sonra Öde", taksit [3P].
- **Son 12 ay:** 30.11.2026: Paketle Kazan için yeniden lansman planı, müşteri veri platformu, AI aramalarında görünürlük çalışması [3P]. AI asistanı bulunamadı.

**Setur**
- **Ne yapıyor:** Koç Grubu; tur, otel, kurumsal seyahat.
- **Fiyat:** Bungalovda 9 ya da 3 taksit, %3 Setur puan (arama özeti) [R\*].
- **Son 12 ay:** 24.09.2026: "holidayheroes by Setur". Acentelere yönelik (B2B): AI ile keşif ve dinamik paket [3P].

**Otelz**
- **Ne yapıyor:** Otel pazaryeri; bungalov ve hafta sonu otelleri.
- **Fiyat:** ZPara ile para iadesi (1 ZPara = 1 TL) [R].
- **Son 12 ay:** Tarihli yeni özellik bulunamadı. Resmî WhatsApp hattı var [R].

**Tatilbudur**
- **Ne yapıyor:** Otel ve tur.
- **Fiyat:** 9 taksit kampanyası (2–31.12.2026) [R\*].
- **Son 12 ay:** 29.07.2026: AI destekli erişilebilirlik aracı [3P].

**Obilet**
- **Ne yapıyor:** Otobüs ağırlıklı; uçak, otel, araç, feribot.
- **Fiyat:** Ücretsiz. Uygulama içi 7/24 canlı destek [R].
- **Son 12 ay:** AI ya da yeni kategori bulunamadı.

**Yeni Türk ürünleri**
- **Kampline:** iOS, ilk sürüm Temmuz 2026. Bungalov ve kamp rezervasyonu, doğa turu, ekipman alım-satımı, yol arkadaşı ilanı, "Güvenli Ödeme". Komisyonu doğrulanamadı [R].
- **NexCoreX:** 10.08.2026 tarihli haber. AI ile grup planı, "grup uyum skoru", sohbet ve bütçe. Mağaza kaydı bulunamadı; tek kaynak [3P].
- **WanderAI:** Mayıs 2026, bireysel geliştirici. Ücretsiz, günde 3 plan [R].
- **Kampbu:** Kamp ve glamping pazaryeri; haber 2025 tarihli [3P].

**Pilot bölge notu:** İğneada'daki Longosphere Glamping aynı anda Etstur, Enuygun, Obilet ve Tatilsepeti'de satılıyor [R].

#### 5.4 Türk kullanıcının alıştığı özellikler

Bunlar bizde olmazsa eksik sayılır:

1. Taksit: vade farksız ya da peşin fiyatına (Enuygun, Etstur, Tatilsepeti, Tatilbudur, Setur, Jolly).
2. Banka ve kart kampanyası, kart puanı (Enuygun, Etstur, Tatilbudur, Setur).
3. Platformun kendi puanı ya da cüzdanı (ENCoin, ZPara, Setur puan).
4. Erken rezervasyon kampanyası.
5. Kısmi ön ödeme ya da girişte ödeme (Tatilsepeti, Etstur).
6. Yorum puanı ve alt puanlar (Etstur, Enuygun).
7. Harita görünümü (Enuygun, Etstur, Kampyeri; Kampyeri'nde çevrimdışı).
8. WhatsApp ile iletişim (Otelz, Kampyeri).
9. 444'lü çağrı merkezi ya da canlı destek (Etstur, Tatilsepeti, Jolly, Obilet).
10. Görünür belge numarası (her OTA'da acenta belgesi; Etstur'da tesis belgesi, Tatilsepeti'nde konut izni).
11. Mobil uygulama ve uygulamaya özel fiyat.
12. Kurumsal hesap (Enuygun, Etstur, Setur).
13. Tek rezervasyonda birden fazla oda (Etstur).
14. Açık yazılmış iptal koşulları (Tatilsepeti).

#### 5.5 Bizim için en tehlikeli üç hamle

1. **Google Ask Maps itinerary (16.11.2026):** Ücretsiz, harita pinli, paylaşılabilir plan ve hava uyarısı. AI Mode Türkiye'de zaten açık.
2. **Booking.com'un Türkiye'ye dönüş yolu:** Kanun teklifi %17 komisyon tavanıyla 01.01.2027'yi hedefliyor; buna MCP, AI Mode ve ChatGPT dağıtımı ekleniyor. Pilot bölgelerdeki bungalov arzı AI asistanlarında Booking üzerinden satılırsa tesislerle doğrudan ilişkimiz zayıflar.
3. **Mindtrip'in ücretsiz grup planı ve ajanlı rezervasyonu:** Türkçe gelirse büyüme motorumuz olan grup planını doğrudan hedef alır.

### Varsayım
- App Store sürüm notlarında yıl yazmıyor; bazı 2026 tarihleri sürüm sırasından çıkarıldı.

### Öneri
- Pilot bölgelerdeki tesislerin hangi OTA'larda satıldığı `docs/11-turkey-supply.md` ile yeniden karşılaştırılmalı (Longosphere örneği).

### Açık soru
- Kampyeri.org rakip mi, ortak mı? `docs/10-api-feasibility.md` bunu "rakip ya da ortaklık adayı" diye bırakmış.

---

## 6. Özellik kıyası

Sütunlar: Özellik | Kimde var | Bizde | Hazır kod | Sprint. Sprint numaraları 12. bölümdeki önerilen sıradır (P1–P15). `docs/50-roadmap.md`'deki S1–S54 ile karıştırılmasın.

### Doğrulanmış

#### Hesap ve ekip

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| E-posta ile kodla giriş | Yaygın | Var | — | — |
| Apple ve Google ile giriş | Yaygın | Yok | Var (özel not) | P2 |
| Kapalı beta ve bekleme listesi | Voyage Labs, Vayo (özel beta) | Kısmen | — | P2 |
| Misafir katılımı ve hesaba yükseltme | Splitwise (QR), Partiful | Yok | Var (özel not) | P3 |
| Hesap silme (uygulama içi ve web) | Mağaza kuralı | Yok | Var (özel not) | P2 |
| Veri dışa aktarma | KVKK ilgili kişi hakkı | Yok | — | P2 |
| Kurumsal ve ekip hesabı | Enuygun Kurumsal, Setur, Etstur | Yok | — | P15 |
| Hediye ve aile aboneliği | Komoot | Yok | — | P15 |

#### Keşif ve radar (ana iş)

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| Hazır plan üretme | Google Ask Maps, Mindtrip, Layla, Wanderlog | Yok | — | P1 |
| Sürüş süresine göre menzil | Mapbox Isochrone (servis), Roadtrippers | Yok | — | P1 |
| Hava durumu | Komoot (rotada), AllTrails Peak, Google (ABD) | Kısmen | — | P1 |
| "Neden bu sırada?" açıklaması | Bulunamadı | Yok | — | P1 |
| Boş sonuçta gevşetme önerisi | Bulunamadı | Yok | — | P1 |
| "Sürpriz yap" | Bulunamadı | Yok | — | P1 |
| Yakın patika ve aktivite noktaları | AllTrails, Komoot, Hipcamp | Yok | — | P1 |
| İlçe ve yer araması | Yaygın | Var | Var (özel not) | — |
| Harita görünümü | Enuygun, Etstur, Kampyeri, Hipcamp | Yok | Var (özel not) | P1 (API), P8 (web), P9 (mobil) |
| Favori ve kaydetme listesi, karşılaştırma | Airbnb, Komoot, AllTrails, Hipcamp | Yok | Var (özel not) | P2 |
| Kayıtlı arama ve arama geçmişi | Airbnb | Yok | — | P2 |
| Offline harita ve plan | AllTrails, Komoot, park4night, Kampyeri, Mindtrip | Yok | — | P9 |
| Kalabalık ve yoğunluk bilgisi | AllTrails, Komoot | Yok | — | P15 |
| Bölge ve mahalle rehber sayfaları | Airbnb | Yok | — | P8 |

#### Tesis ve güven

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| Tesis belge no ve doğrulama tarihi | Etstur (tesis belgesi), Tatilsepeti (konut izni) | Var | — | — |
| Belge süresi dolunca otomatik askı | Bulunamadı | Var | — | — |
| Fiyat aralığı ve gözlem tarihi | Bulunamadı | Var | — | — |
| KTB doğrulama sistemiyle entegrasyon | Genelge 2026/4 platformlardan istiyor | Yok | — | P2 |
| "Bu bilgi yanlış" bildirimi | Doğrulanamadı | Var | — | — |
| İptal ve ödeme koşulu bilgisi | Tatilsepeti | Yok | — | P2 |
| Yorum, puan, alt puan | Etstur, Enuygun, Airbnb, Tripadvisor | Yok | Var (özel not) | P12 |
| AI yorum özeti | Airbnb, GetYourGuide, Viator | Yok | — | P12 |
| Tehlike ve yangın uyarısı | AllTrails, Komoot | Yok | — | P6 |

#### Grup planı

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| Grup planı ve davet linki | Mindtrip, Partiful, Anywayr | Yok | Var (özel not) | P3 |
| RSVP | Partiful, Snapchat Plans | Yok | — | P3 |
| Paylaşım kartı ve plan linki | Viator (Reservation Sharing), Partiful | Yok | Var (özel not) | P3 |
| Rol yönetimi | Mindtrip | Yok | — | P3 |
| Tarih oylaması | Partiful (Find a Time) | Yok | — | P4 |
| Yer ve plan oylaması | Mindtrip, Roameo, Anywayr | Yok | — | P4 |
| Üye kısıtlarıyla grup radarı | Mindtrip (herkesin tercihi) | Yok | — | P4 |
| Ortak program ve ortak düzenleme | Mindtrip, Roadtrippers Pro, Wanderlog | Yok | — | P4 |
| "Kim ne getiriyor" | Bulunamadı | Yok | — | P4 |
| Takvime ekle (.ics) | Doğrulanmış kaynakta görülmedi | Yok | — | P4 |
| Grup sohbeti ve moderasyon | Mindtrip, NexCoreX | Yok | Var (özel not) | P4 |
| Hatırlatıcı | Partiful, Snapchat Plans | Yok | — | P6 |

#### Masraf

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| Masraf ekleme ve bölüşme | Splitwise, Wanderlog, Anywayr | Yok | — | P5 |
| Borç sadeleştirme | Splitwise | Yok | — | P5 |
| Kalem kalem bölüşme (elle) | Splitwise Itemize | Yok | — | P5 |
| Fiş fotoğrafından okuma | Splitwise Itemize | Yok | — | P7 |
| Çoklu para birimi | Splitwise | Yok | — | P5 |
| Kişi başı ödeme linki | Anywayr | Yok | — | P13 |

#### Yapay zekâ

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| Doğal dilden arama | Herkes | Yok | Var (özel not) | P7 |
| Plan anlatımı | Mindtrip, Layla, Google | Yok | — | P7 |
| Grup sohbet ve karar özeti | Mindtrip | Yok | — | P7 |
| Linkten, fotoğraftan, ekran görüntüsünden plan | Wanderlog, Layla | Yok | — | P7 |
| Ekipman ve "yanına al" listesi | AllTrails (Claude'da) | Yok | — | P7 |
| Planı izleyen ajan (hava bozulursa uyar) | Mindtrip (ajan), Google (know before you go) | Yok | — | P6 |
| Eval seti ve maliyet bütçesi | — | Yok | Var (özel not) | P7 |
| Sesle arama | Airbnb (ABD) | Yok | — | P9 |
| AI destek asistanı | Airbnb, Viator | Yok | — | P14 |
| Ajanlı rezervasyon (kullanıcının hesabıyla) | Mindtrip Book Anything | Yok | — | P15 |

#### Entegrasyon ve dağıtım

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| WhatsApp ile doğrudan iletişim | Otelz, Kampyeri | Var | — | — |
| Aktivite affiliate (Viator, GetYourGuide) | Yaygın | Yok | — | P11 |
| ChatGPT, Claude ve Gemini içinde görünürlük; MCP | AllTrails, Komoot, Viator, GetYourGuide, Enuygun | Yok | — | P11 |
| Otobüs ve ulaşım yönlendirmesi | Enuygun, Obilet | Yok | — | P11 |
| GPX dışa aktarma ve cihaz senkronu | Komoot, Roadtrippers | Yok | — | P15 |
| Akıllı saat | Komoot | Yok | — | P15 |

#### Bildirim

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| İşlem e-postası | Yaygın | Var | — | — |
| Uygulama içi bildirim | Yaygın | Yok | — | P6 |
| Mobil push | Yaygın | Yok | Var (özel not) | P6 (sunucu), P9 (istemci) |
| İYS onay akışı | Türkiye zorunluluğu | Yok | Var (özel not) | P6 |
| SMS ile giriş | Yaygın | Yok | Var (özel not) | P6 (K9'a bağlı) |

#### Raporlama ve analitik

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| Rızaya bağlı analitik | Yaygın | Yok | Var (özel not) | P6 |
| Kişisel istatistik ve paylaşım görseli | AllTrails, Komoot | Yok | — | P15 |
| Arkadaşların gezileri haritası | Airbnb Travel Map | Yok | — | P15 |
| Tazelik panosu (iç rapor) | — | Yok | — | P10 |

#### Ödeme ve rezervasyon

Hepsi hukuk kapısının arkasında (8. bölüm).

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| Platform içi rezervasyon ve ödeme | Airbnb, Booking, Türk OTA'ları, Kampline | Yok (MVP dışı) | Var (özel not) | P13 |
| Taksit, banka kampanyası | Türk OTA'ları | Yok | — | P13 |
| Kısmi ön ödeme, girişte öde | Tatilsepeti, Etstur | Yok | — | P13 |
| Şimdi rezerve et, sonra öde; ücretsiz iptal | Viator, GetYourGuide | Yok | — | P13 |
| İptal sigortası | Viator | Yok | — | P13 |
| Kendi puanı ve cüzdanı | Enuygun, Otelz, Setur | Yok | — | P13 |
| Erken rezervasyon kampanyası | Etstur, Tatilsepeti, Enuygun | Yok | — | P13 |
| Çok odalı ya da çok üniteli rezervasyon | Etstur | Yok | — | P13 |
| Fiyat izleme ve düşüş uyarısı | Mindtrip, Google | Yok | — | P13 |
| Tesise uygulama içinden mesaj | GetYourGuide | Yok | — | P13 |
| Uygulamaya özel fiyat | Enuygun, Obilet, Etstur | Yok | — | P13 |
| Dinamik paket | Setur, Jolly | Yok | — | P13 |
| Ücretli üyelik | Wanderlog, Layla, Lola, AllTrails, Komoot | Yok | — | P13 (K5) |
| Sadakat puanı ve mil kullanımı | Mindtrip, Google | Yok | — | P13 |
| Uçuş rezervasyonu | Mindtrip, Layla, Lola | Yok | — | P15 (öneri: yapma) |

#### Uyum

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| Aydınlatma ve ayrı açık rıza (İlke Kararı 2026/347) | Zorunlu | Yok | — | P6 |
| Çerez tercihleri | Zorunlu | Yok | Var (özel not) | P6 (sunucu), P8 (web) |
| AI etiketi ve çıktı işareti (AB md. 50) | Zorunlu | Yok | — | P7 |
| Claude'a veri gönderimi için ayrı onay (Apple 5.1.2(i)) | Zorunlu | Yok | — | P7 |
| Erişilebilirlik (WCAG) | Tatilbudur (AI aracı) | Kısmen (web) | — | P14 |
| Destek kanalı | Türk OTA'ları (444, canlı destek) | Yok | — | P14 |

#### Mobil ve web

| Özellik | Kimde var | Bizde | Hazır kod | Sprint |
|---|---|---|---|---|
| Web uygulaması | Herkes | Kısmen (giriş, tesis sayfaları) | — | P8 |
| Mobil uygulama | Herkes | Yok | Var (özel not) | P9 |
| İngilizce arayüz | Yaygın | Yok | Var (özel not) | P8 |
| Canlı konum paylaşımı | Komoot | Yok | — | P15 |
| AR ile keşif | Viator (Snap Specs) | Yok | — | P15 |

### Varsayım
- "Bulunamadı" olması, rakipte özelliğin kesin olmadığı anlamına gelmez. Yalnız incelenen kaynaklarda görülmedi.

### Öneri
- Hazır kodu olan maddeler (favori, push, hesap silme, davet, eval) kendi sprint'lerinde öne alınmalı; daha ucuza gelir.

### Açık soru
- "Uçuş rezervasyonu" ve "ajanlı rezervasyon" bizim konumumuza hiç uyar mı? Öneri: hayır (K11).

---

## 7. İki liste

### Doğrulanmış

#### 7.1 Bizde olup onlarda olmayanlar

Yalnız bugün çalışan ve testli olanlar:

1. **Belgesiz tesis yayımlanamaz; belge süresi dolunca tesis kendiliğinden askıya alınır** (`packages/db/migrations/0006_catalog_core.sql:9`, `apps/api/src/modules/catalog/license-expiry.handler.ts:27`).
   - Rakiplerde: OTA'lar acenta belgesini gösteriyor. Tesis belgesini yalnız Etstur (tesis sayfasında) ve Tatilsepeti (konut izni) gösteriyor. Kampyeri'nde belge numarası yok.
   - Otomatik askı incelenen rakiplerde görülmedi.
   - Neden önemli: KTB Genelgesi 2026/4 herkesi bu yöne itiyor. Biz baştan uyumluyuz, onlar sonradan uyacak. Fark zamanla daralır; bu yüzden KTB entegrasyonu (P2) farkı korur.
2. **Tarihli ve dürüst bilgi:** fiyat aralığı gözlem tarihiyle, iletişim ve belge doğrulama tarihiyle birlikte gösteriliyor (`apps/api/src/modules/catalog/place-view.ts:150`, `:194`, `:218`).
   - Rakiplerde: incelenen rakiplerde görülmedi.
   - Neden önemli: komisyonsuz modelde güven, verinin ne kadar taze olduğunu açıkça söylemekten gelir.
3. **Tesis düzeyinde, aktiviteye göre hava:** 16 gün, uyarılar; sağlayıcı bozulursa uydurmaz, eski veriyi işaretler ya da "yok" der (`apps/api/src/modules/weather/forecasts.ts:18`, `apps/api/src/modules/weather/score.ts:121`).
   - Rakiplerde: Türk OTA'larında yok. Komoot ve AllTrails rotada hava veriyor, tesis için değil. Google'ın "know before you go" uyarısı önce ABD'de.
4. **Komisyonsuz doğrudan iletişim:** hazır WhatsApp mesajı ve imzalı, hedefi denetlenen yönlendirme (`apps/api/src/modules/outbound/target-policy.ts:17`, `:53`).
   - Rakiplerde: Kampyeri benzer ("No one in between"). OTA'lar kendi çağrı merkezine yönlendiriyor.
5. **Konum mahremiyeti:** kayıtlı çıkış noktası H3 r8 hücresine yuvarlanıyor (`apps/api/src/modules/geo/cells.ts:45`).
   - Rakiplerde: bilgi bulunamadı.
6. **Görünmeyen güven altyapısı:**
   - satır düzeyi güvenlik;
   - "api ve worker admin'e ulaşamaz" testi;
   - hız sınırı, idempotency, nonce'lu CSP;
   - OpenAPI sözleşme testi.

   Rakiplerle kıyaslanamadı. Pentest ve mağaza incelemesinde işimize yarar.

**Plandaki fark (henüz yok):** hava, sürüş menzili, grup oylaması ve masraf paylaşımı tek üründe. İncelenen rakiplerde bu dördü bir arada görülmedi. P1–P5 bitince 7.1'e geçer.

#### 7.2 Onlarda olup bizde olmayanlar (tam liste)

Hiçbiri "sonra" diye düşmez; her biri bir sprint'e bağlı. Olmazsa olmazlar önde. Hazır kodu olanların yanına proje adı yazıldı.

| Sprint | Onlarda var, bizde yok | Kimde var | Hazır kod |
|---|---|---|---|
| P1 | Radar araması: zaman, çıkış noktası ve menzil, kişi ve bütçe, his (RAD-01…04) | Google, Mindtrip, Layla | — |
| P1 | Sürüş süresi sert filtresi (RAD-05, Valhalla) | Mapbox Isochrone, Roadtrippers | — |
| P1 | Hava skorunun radara bağlanması (RAD-06), rotada hava | Komoot, AllTrails | — |
| P1 | Sıralı hazır plan: konaklama, aktivite, yeme-içme, yol (RAD-07) | Google Ask Maps, Mindtrip | — |
| P1 | "Neden bu sırada?" (RAD-08) ve gevşetme önerisi (RAD-09) | — | — |
| P1 | Plan ayrıntısı: zaman çizelgesi, yol süresi, hava, maliyet (PLC-05) | Ask Maps, Wanderlog | — |
| P1 | "Sürpriz yap" (RAD-12) | — | — |
| P1 | Harita için kümelenmiş sonuç API'si | Enuygun, Etstur, Hipcamp | Var (özel not) |
| P1 | OSM'den yakın patika ve aktivite noktaları | AllTrails, Komoot, Hipcamp | — |
| P2 | KTB Facility Verify entegrasyonu: belge sorgusu ve yayın bildirimi | Genelge 2026/4 | — |
| P2 | Favori ve kaydetme listesi, liste karşılaştırma | Airbnb, Komoot, AllTrails | Var (özel not) |
| P2 | Kayıtlı arama ve arama geçmişi (RAD-11) | Airbnb | — |
| P2 | Tesis kartında iptal ve ödeme koşulu | Tatilsepeti | — |
| P2 | Hesap silme (uygulama içi ve web) ve veri saklama (ACC-05) | Apple ve Google kuralı | Var (özel not) |
| P2 | Veri dışa aktarma (ACC-07) | KVKK | — |
| P2 | Apple ve Google ile giriş (ACC-02) | Yaygın | Var (özel not) |
| P2 | Bekleme listesi (ACC-03'ün eksik yarısı) | Voyage Labs, Vayo | — |
| P3 | Grup planı oluşturma (GRP-01), davet linki (GRP-02) | Mindtrip, Partiful | Var (özel not) |
| P3 | Hesapsız misafir (GRP-03), hesaba yükseltme (ACC-04), uygulamasız katılım | Splitwise, Partiful | — |
| P3 | RSVP (GRP-04) | Partiful | — |
| P3 | WhatsApp paylaşım kartı (GRP-12), plan paylaşım linki (PLC-06) | Viator, Partiful | Var (özel not) |
| P3 | Rol yönetimi (GRP-14) | Mindtrip | — |
| P4 | Üye kısıtları ve grup radarı (GRP-05) | Mindtrip | — |
| P4 | Tarih oylaması (GRP-06) | Partiful | — |
| P4 | Yer ve plan oylaması (GRP-07), kaydırarak oylama | Mindtrip, Roameo | — |
| P4 | Karar kilidi (GRP-08), kişi başı maliyet (GRP-09) | Anywayr | — |
| P4 | Ortak program ve ortak düzenleme (GRP-10) | Roadtrippers Pro, Wanderlog | — |
| P4 | Kim ne getiriyor (GRP-11), takvime ekle (GRP-13) | — | — |
| P4 | Grup sohbeti; filtre, şikâyet, engelleme (Apple 1.2) | Mindtrip | Var (özel not) |
| P5 | Masraf ekleme ve bölüşme (LED-01) | Splitwise, Wanderlog | — |
| P5 | Borç sadeleştirme (LED-02), "ödendi" ve alıcı onayı (LED-03) | Splitwise | — |
| P5 | IBAN paylaşımı (LED-04), CSV dışa aktarma (LED-05) | — | — |
| P5 | Kalem kalem bölüşme (elle), çoklu para birimi | Splitwise | — |
| P6 | Uygulama içi bildirim (NOT-01), push sunucusu (NOT-03) | Yaygın | Var (özel not) |
| P6 | RSVP ve plan günü hatırlatıcıları | Partiful, Snapchat Plans | — |
| P6 | Hava bozulursa gruba uyarı (planı izleyen ajan) | Mindtrip, Google | — |
| P6 | Tehlike ve yangın uyarısı (Türkiye için resmî kaynak doğrulanacak) | AllTrails, Komoot | — |
| P6 | İYS onay akışı ve ticari ileti sınıflandırıcı (ACC-06) | Zorunlu | Var (özel not) |
| P6 | Rızaya bağlı analitik (PLT-01), çerez tercihi kaydı | Yaygın | Var (özel not) |
| P6 | SMS ile giriş (K9'a bağlı), pompalama koruması | Yaygın | Var (özel not) |
| P7 | AI servisi: FastAPI, yalnız bizim API'miz araç (AI-0) | — | Var (özel not) |
| P7 | Doğal dilden arama (AI-01), plan anlatımı (AI-02), AI kapalıyken tam işlev (AI-03) | Herkes | Var (özel not) |
| P7 | Grup kararı ve sohbet özeti (AI-04) | Mindtrip | — |
| P7 | Linkten ve fotoğraftan plan | Wanderlog, Layla | — |
| P7 | Ekipman ve "yanına al" listesi | AllTrails | — |
| P7 | Fiş fotoğrafından masraf | Splitwise Itemize | — |
| P7 | Eval seti, maliyet bütçesi | — | Var (özel not) |
| P7 | AI etiketi ve çıktı işareti (AB md. 50), Claude'a veri için ayrı onay | Zorunlu | — |
| P8 | Web harita görünümü (RAD-10): MapLibre ve kendi karolarımız | Enuygun, Etstur, Kampyeri | — |
| P8 | Web'de radar, grup, masraf ve favori sayfaları | Herkes | — |
| P8 | İngilizce (PLT-02) | Yaygın | Var (özel not) |
| P8 | Bölge ve mahalle rehber sayfaları, AI arama görünürlüğü (GEO) | Airbnb, Jolly | — |
| P8 | Çerez bandı | Zorunlu | Var (özel not) |
| P9 | Expo uygulaması | Herkes | Var (özel not) |
| P9 | Push istemcisi | Yaygın | Var (özel not) |
| P9 | Offline plan ve harita | AllTrails, Komoot, park4night, Kampyeri | — |
| P9 | Konum izni akışı (Apple 5.1.5), sesle arama (işletim sistemi dikte) | Airbnb | — |
| P10 | Admin: veri girişi, dört göz belge doğrulama, fotoğraf, tazelik, kaldırma kuyruğu, roller ve MFA, destek, bayraklar (ADM-01…09) | — | Var (özel not) |
| P10 | Tesis sahibi paneli (kendi bilgisini güncelleme) | Enuygun Wegsuite, Kampyeri | — |
| P11 | Viator affiliate (OUT-01, ifşayla), GetYourGuide | Yaygın | — |
| P11 | Kendi MCP sunucusu; ChatGPT, Claude ve Gemini uygulaması | AllTrails, Viator, GetYourGuide, Enuygun | — |
| P11 | Otobüs ve ulaşım yönlendirmesi | Enuygun, Obilet | — |
| P11 | e-Fatura ve e-Arşiv entegratörü (gelir başlamadan) | Zorunlu | — |
| P12 | Doğrulanmış katılımcı yorumu, puan, alt puan | Etstur, Enuygun, Airbnb | Var (özel not) |
| P12 | Yorum moderasyonu ve 24 saatte kaldırma | Yaygın | Var (özel not) |
| P12 | AI yorum özeti | Airbnb, GetYourGuide, Viator | — |
| P12 | Fotoğraflı yorum, içerik üretici yorumu | GetYourGuide | — |
| P12 | Kamu alanı ve yürüyüş noktası önerisi (topluluk) | park4night | — |
| P13 | Platform içi rezervasyon ve ödeme (iyzico ya da PayTR pazaryeri) | Airbnb, Türk OTA'ları | Var (özel not) |
| P13 | Taksit, banka kampanyası, erken rezervasyon kampanyası | Türk OTA'ları | — |
| P13 | Kısmi ön ödeme, girişte öde, şimdi rezerve et sonra öde, ücretsiz iptal | Tatilsepeti, Viator | — |
| P13 | İptal sigortası | Viator | — |
| P13 | Kendi puanı ve cüzdanı, sadakat puanı kullanımı | Enuygun, Otelz, Mindtrip | — |
| P13 | Çok üniteli rezervasyon, uygulamaya özel fiyat | Etstur, Enuygun | — |
| P13 | Fiyat izleme ve düşüş uyarısı | Mindtrip, Google | — |
| P13 | Tesise uygulama içinden mesaj | GetYourGuide | — |
| P13 | Dinamik paket **[HUKUK-UZMAN]** | Setur, Jolly | — |
| P13 | Kişi başı ödeme linki | Anywayr | — |
| P13 | Ücretli üyelik (K5) | Wanderlog, Layla, Lola | — |
| P14 | Destek kanalı: WhatsApp Business hattı, canlı destek | Otelz, Obilet | — |
| P14 | AI destek asistanı | Airbnb, Viator | — |
| P14 | Erişilebilirlik (WCAG 2.2 AA) | Tatilbudur | — |
| P15 | Kurumsal ve ekip hesabı | Enuygun, Setur, Etstur | — |
| P15 | Referral ve davet ödülü | — | Var (özel not) |
| P15 | Hediye ve aile aboneliği | Komoot | — |
| P15 | Kalabalık ve yoğunluk bilgisi | AllTrails, Komoot | — |
| P15 | Canlı konum paylaşımı | Komoot | — |
| P15 | GPX dışa aktarma, cihaz senkronu, akıllı saat | Komoot, Roadtrippers | — |
| P15 | Kişisel istatistik, paylaşım görseli, arkadaşların gezileri haritası | AllTrails, Komoot, Airbnb | — |
| P15 | İçerik üretici programı | Mindtrip | — |
| P15 | Seyahat arkadaşı eşleştirme (CLAUDE.md'de ertelenen) | Kampline | — |
| P15 | Ekipman alım-satımı | Kampline | — |
| P15 | Fiyat karşılaştırma motoru (CLAUDE.md'de ertelenen) | trivago | — |
| P15 | Uçuş rezervasyonu; kullanıcının hesabıyla ajanlı rezervasyon | Mindtrip, Layla, Lola | — |
| P15 | AR ile keşif | Viator | — |

ABD'ye özgü ödeme biçimleri (HSA/FSA, AllTrails) Türkiye'de karşılığı olmadığı için listeye alınmadı.

### Varsayım
- P15'teki maddelerin bir kısmı konuma uymayabilir. Sprint'e bağlandılar ama her biri K11 kararına tabi.

### Öneri
- P1 ve P2, Ask Maps ve Booking'in dönüşü gerçekleşmeden bitmeli.

### Açık soru
- P12 (yorumlar) Reklam Yönetmeliği nedeniyle hukuk onayı bekliyor. Onay gelmezse yerine ne konur? Öneri: yalnız "Bu bilgi yanlış" ve tesisle doğrudan iletişim.

---

## 8. Türkiye ve yasal konular

Kaynaklar çoğunlukla ikincil; kvkk.gov.tr TLS hatası verdiği için birincil KVKK metinleri okunamadı. Her madde lansman öncesi uzmana sorulur.

### Doğrulanmış

**Türkçe:**
- Rakiplerin çoğunda Türkçe yok (Mindtrip, Layla, AllTrails, park4night, Splitwise, Viator uygulaması). Türkçe yalnız Komoot ve GetYourGuide'da doğrulandı [R].
- Türk OTA'larında Türkçe var, ama outdoor ve grup odaklı değiller.

**Ödeme:**
- **iyzico:** başarılı işlem başına %4,29 + 0,25 TL; kurulum ve aylık ücret yok (aylık satışı 20.000 TL'yi aşanlar için) [R]. Bir üçüncü taraf %2,49 diyor (30.10.2025) [3P]. Kesin oran teklifle öğrenilir.
- **iyzico Pazaryeri:** para iyzico korumalı hesabında tutuluyor. Alt üye işyeri türleri: bireysel, şahıs şirketi, limited ya da anonim. IBAN ad ya da unvanla eşleşmeli [R].
- **PayTR Pazaryeri:** oran yayımlanmıyor; kurulum ve aylık ücret yok, iadede komisyon yok, split ödeme var [R]. Bir üçüncü taraf "%2,19'dan başlayan (7 gün valör)" diyor [3P].

**e-Arşiv ve e-Fatura:**
- 2025 brüt satış hasılatı 3 milyon TL ve üstüyse 1.7.2026'da geçiş; internetten satışta eşik 500.000 TL [3P].
- 589 sayılı Tebliğ (RG 31.12.2025): "tüm faturalar e-Arşiv" tarihi yalnız basit usul ve işletme hesabı mükellefleri için 1.1.2027'ye ertelendi [3P].
- 598 sayılı Tebliğ (RG 24.11.2026, yürürlük 1.1.2027): yeni kanallar getiriyor, eşikleri değiştirmiyor [3P].
- İnternet reklamcılığı ve aracılık için "ciroya bakılmaksızın" zorunluluk olduğu yazılıyor; başka bir kaynak aksini söylüyor. **Doğrulanacak.** Affiliate geliri bu kapsama girebilir; mali müşavire sorulmalı.

**KVKK:**
- **VERBİS istisnası** (Kurul kararları 2025/1572 ve 2025/2393): çalışan sayısı 50'nin ve yıllık mali bilanço toplamı 100 milyon TL'nin altındaysa ve ana faaliyet özel nitelikli veri değilse kayıt gerekmiyor [3P].
- **İlke Kararı 2026/347** (RG 24.03.2026): aydınlatma metni ve açık rıza metni ayrı olmalı. Başka bir hukuki sebep varsa rıza istenmemeli. "Aydınlatıldım" onayı ihlal sayılıyor [3P].
- **Yurt dışına aktarım:** standart sözleşme imzalanır ve 5 iş günü içinde bildirilir. ABD için yeterlilik kararı bulunamadı [3P].
- **2026 cezaları** (yeniden değerleme %25,49) [3P]:
  - aydınlatma: 85.437 – 1.709.200 TL;
  - veri güvenliği: 256.357 – 17.092.242 TL;
  - VERBİS: 341.809 – 17.092.242 TL;
  - standart sözleşmeyi bildirmeme: 90.308 – 1.806.177 TL.

**İYS:**
- Ticari elektronik ileti gönderen herkes İYS'ye kaydolur. İYS dışında alınan onay 3 iş günü içinde aktarılmazsa geçersiz. Kayıt için ileti sayısı eşiği yok [3P].
- Hizmetle ilgili bilgilendirme iletileri onaysız gönderilebilir; tanıtım içermemek şartıyla [3P].

**6563 (aracı hizmet sağlayıcı):** Bakanlığın 27.02.2026 duyurusuna göre parasal eşikler %48,07 arttı. En düşük basamak 79.180.975.103 TL (2025 hacmine uygulanıyor) [3P].

**Paket tur ve acentalık:**
- Paket Tur Yönetmeliği'nde 2025–2026 değişikliği bulunamadı (son değişiklik 15.05.2020) [3P].
- Affiliate model için acenta belgesi gerekmediği görüşü değişmedi. 2026 TÜRSAB teminat tutarı doğrulanamadı.

**KTB Genelgesi 2026/4 (14.08.2026):**
- Platformlar ve acentalar Bakanlığın doğrulama sistemini yazılımlarına "ivedilikle" entegre etmeli.
- Tespit edilen ilan tamamen kaldırılmalı. "Rezervasyona kapatıldı" etiketiyle yayında tutmak ihlal sayılıyor [3P].

**Facility Verify API (v1.0)** [R]:
- Yalnız onaylı platformlara açık; kimlik doğrulama Basic Auth.
- `GET /document-list`: VKN, TCKN ya da belge numarasıyla belge sorgusu.
- `POST /publication-notifications`: ilanın yayın durumunu Bakanlığa bildirme.
- Kota 15 dakikalık pencerelerle sınırlı; ücret yazmıyor.

**Yabancı platform kanun teklifi:** 06.10.2026'da Meclis komisyonundan geçti. Yurt içi komisyona %17 tavan ve 5 milyon TL izin belgesi öngörüyor; hedef yürürlük 01.01.2027 [3P]. **24.12.2026 itibarıyla yasalaşmadı;** Genel Kurul 5 Ocak 2027'de bu teklifle açılacak (13.5).

**Booking.com davası:** İstanbul 5. Asliye Ticaret Mahkemesi 18.10.2019'da haksız rekabet tespit etti ve tedbiri teminat karşılığında kaldırdı [3P]. Kesinleşip kesinleşmediği **[HUKUK-UZMAN]**.

**GDPR:**
- Siteye AB'den erişilebilmesi tek başına yetmiyor. AB dili, € fiyat ve AB'ye pazarlama "hedefleme" göstergesi sayılıyor (Recital 23) [3P].
- AB'deki kullanıcıların davranışını izlemek (analitik, profil) md. 3(2)(b)'yi tetikleyebilir **[HUKUK-UZMAN]**.

**AB Yapay Zekâ Yasası** (Digital Omnibus on AI, Tüzük 2026/1744; yürürlük 27.07.2026) [3P]:
- Annex III yüksek riskli sistemler 02.12.2027'ye ertelendi.
- Madde 50 (şeffaflık) 02.08.2026'dan beri geçerli.
- Seyahat öneri botu yüksek riskli listede yok. Kullanıcıya "bir AI ile konuşuyorsunuz" denmeli (50(1)).
- 50(2) çıktı işaretlemesinin bize uygulanıp uygulanmayacağı **[HUKUK-UZMAN]**.

**Apple App Store** (kurallar 16.10.2026'da güncellendi) [R]:
- **5.1.1(v):** hesap açılabiliyorsa hesap silme uygulama içinden yapılabilmeli.
- **4.8:** sosyal giriş varsa, yalnız ad ve e-posta toplayan ve e-postayı gizleme imkânı veren eşdeğer bir seçenek de sunulmalı.
- **3.1.3(e):** uygulama dışında tüketilen hizmetlerde (rezervasyon dahil) uygulama içi satın alma (IAP) dışı ödeme kullanılır.
- **1.2:** kullanıcı içeriği (grup sohbeti) için filtre, şikâyet, engelleme ve iletişim bilgisi şart.
- **5.1.5:** konum yalnız gerekiyorsa istenir; reddedilirse elle giriş sunulur.
- **5.1.2(i):** kişisel veri üçüncü taraf bir AI ile paylaşılıyorsa bu açıkça söylenmeli ve izin alınmalı.

**Google Play** [R]:
- Uygulama içinde silme yolu, ayrıca bir web silme bağlantısı ve hesaba bağlı verinin silinmesi gerekiyor.
- Fiziksel hizmetlerde Play Billing kullanılmaz. Konaklama listede adıyla geçmiyor; fiziksel hizmet sayılması bir yorum.

### Varsayım
- 6563'teki lisans eşiğinin en düşük basamak olduğu varsayım; fıkra eşleşmesi doğrulanamadı.
- OTP ve işlem push bildirimlerinin İYS kapsamı dışında kalması bir yorum **[HUKUK-UZMAN]**.
- Bilanço esasındaki bir şirket için "tüm faturalar e-Arşiv" tarihi büyük olasılıkla 1.1.2026 (doğrulanacak).

### Öneri
- Facility Verify API erişim başvurusu hemen yapılmalı (K2). İlan yaşam döngüsü `publication-notifications` ucuna bağlanmalı.
- Şirket gelir başlamadan bir e-Fatura ve e-Arşiv entegratörüyle çalışmalı.
- Kayıt akışında tek bir "kabul ediyorum" kutusu olmamalı. Aydınlatma, açık rıza ve İYS onayı ayrı adımlar olmalı.
- Claude API'ye veri aktarımı için standart sözleşme imzalanmalı ve 5 iş günü içinde bildirilmeli; lansmanın ön koşulu **[HUKUK-UZMAN]**.
- İşlem bildirimleri tek cümle bile tanıtım içermemeli. "Bu hafta sonu öneriler" türü iletiler İYS onayına bağlanmalı.
- MVP'de € fiyat ve AB'ye pazarlama olmamalı; analitik izleme en azda tutulmalı (K12).
- AI etiketi ve makine-okunur çıktı işareti şimdiden eklenmeli; maliyeti düşük.

**Belgelerimizle çelişenler** (ayrı bir işte düzeltilecek):
- `docs/10-api-feasibility.md:917`–`:920` "belge no elle doğrulanmalı; toplu sorgu scraping sayılır" diyor. Artık resmî bir API ve entegrasyon talimatı var.
- `docs/12-legal.md:261` "Bakanlık veri tabanının API'si var mı?" sorusu Facility Verify ile cevaplandı.
- PRD S-06 ("KTB belge sorgusunda otomatik sorguya izin var mı?") aynı şekilde kısmen cevaplandı.
- `docs/10-api-feasibility.md` A0 ve A1.1'deki Booking.com durumu 2019 mahkeme kararı ve 2026 kanun teklifiyle güncellenmeli.
- `docs/12-legal.md`'deki "AB Omnibus doğrulanamadı" notu kapatılabilir.

### Açık soru
- **[HUKUK-UZMAN]** Platform içi ödeme (P13) alt üye işyeri modeliyle 6493 riskini sağlayıcıya taşır mı? Tesis KYC verisini bizim işlememiz neyi gerektirir?
- **[HUKUK-UZMAN]** Push bildirimi "ticari elektronik ileti" sayılır mı?
- **[HUKUK-UZMAN]** IBAN paylaşımı (LED-04) 6493 açısından risksiz mi? (PRD S-04)
- **[HUKUK-UZMAN]** Kullanıcı yorumları Reklam Yönetmeliği'ne (01.08.2026) nasıl uyar? (İL-05)
- **Doğrulanacak:** Affiliate geliri için e-Fatura zorunluluğu (mali müşavir).

---

## 9. Dış servisler: sınırlar, onay ve maliyet

### Doğrulanmış

| Servis | Sınır ve onay | Maliyet (tarih) | Plana etkisi |
|---|---|---|---|
| Open-Meteo | Ücretsiz katman yalnız ticari olmayan kullanım için: 600/dk, 10.000/gün, 300.000/ay. Tek konumda 10'dan fazla değişken ya da 2 haftadan uzun dönem birden çok çağrı sayılıyor [R] | Fiyat resmî sayfada yok. Planlar Standard 1M, Professional 5M, Enterprise 50M+ çağrı/ay [R] | İstekler 10 değişken ve 14 günle sınırlansın. Lansmandan önce ticari plan için yazılı teklif (K8). Bugünkü kodda `WEATHER_PROVIDER=disabled` varsayılan |
| Geofabrik | `turkey-latest.osm.pbf` 626 MB; günlük anlık görüntü [R] | Ücretsiz | GEO-02 için indirme izni gerekiyor (K1) |
| OSM karo sunucusu | Offline, ön getirme ve toplu indirme yasak. Ayırt edici User-Agent zorunlu, atıf görünür olmalı; ticari servislere erişim her an kesilebilir [R] | Ücretsiz | Ürünün haritası bunun üstüne kurulmaz (K6) |
| OSM lisansı (ODbL) | "© OpenStreetMap" atfı; türetilmiş veritabanı aynı lisansla paylaşılır [R] | — | Atıf web ve mobilde her haritada |
| Overpass | Ana sunucu yalnız topluluk kullanımı için; ticari kullanım politikaya aykırı [3P] | Overpass.ch ücretsiz katmanı 10.000 istek/ay | Kullanılmaz; PBF'den kendi PostGIS'imize |
| Valhalla | MIT lisansı. Resmî donanım şartı yok [R] | Kendi sunucumuz | Türkiye için 8–16 GB RAM ve 20–40 GB disk varsayım; yerelde ölçülecek |
| Mapbox | Web 50.000 yükleme/ay ücretsiz, sonra $5/1.000. Mobil 25.000 MAU ücretsiz. Isochrone 100.000 ücretsiz, sonra $2/1.000 [R] | 12.2026 | Ticari kullanıma açık tek ücretsiz katman |
| MapTiler | Free yalnız test, kavram kanıtı ya da kişisel kullanım için. Flex $30/ay [R] | 12.2026 | Ücretsiz katman bize uymaz |
| Stadia Maps | Free'de ticari kullanım yasak. Starter $20, Standard $80/ay [R] | 12.2026 | Yedek seçenek |
| Viator Affiliate | Basic Access hemen; trafik alt sınırı yok [R] | %8, 30 gün çerez | İlk affiliate entegrasyonu (P11) |
| GetYourGuide | Resmî komisyon okunamadı; API eşiği doğrulanamadı | Awin profili %7 taban, 30 gün [R-ağ] | Viator'dan sonra |
| Booking.com Demand API | Managed Affiliate Partner olmak, sözleşme ve account manager gerekiyor; sandbox var [R] | Komisyon yazmıyor | Hukukçu teyidinden sonra |
| trivago MCP | API anahtarı gerekmiyor; kullanım şartı ve rate limit yazmıyor [R] | — | Ticari kullanım koşulu doğrulanmadan kullanılmaz |
| KTB Facility Verify | Yalnız onaylı platformlar; Basic Auth; kota 15 dakikalık pencerelerle [R] | Ücret yazmıyor | Başvuru hemen (K2); entegrasyon P2 |
| Expo Push | Proje başına saniyede 600 bildirim [R] | Ücretsiz | P6 ve P9 |
| FCM | — | "No-cost" [R] | P6 |
| APNs | Apple Developer Program gerekiyor [R] | 99 USD/yıl | Mobil (P9) |
| AWS SES | Yeni hesaba 6 aylık ücretsiz plan ve $200'a kadar kredi [R] | 1.000 e-posta $0,10 | E-posta maliyeti ihmal edilebilir |
| Netgsm OTP | Yalnız API ile, tek parça, Türkçe karaktersiz [R] | KDV ve ÖİV dahil: 1.000 SMS 400 TL, 10.000 SMS 2.790 TL | SMS girişi açılırsa (K9) |
| İleti Merkezi | Toplu SMS; ayrı OTP fiyatı yok [R] | 1.000 SMS 359 TL, 10.000 SMS 1.599 TL | İşlem SMS'i için alternatif |
| iyzico | Kurulum ve aylık ücret yok [R] | %4,29 + 0,25 TL [R] | P13; yazılı teklif |
| PayTR | Oran yayımlanmıyor [R] | Teklifle | P13; yazılı teklif |
| Claude API | Kullanıcı başına ve genel günlük bütçe (PRD AI-03, NFR-15) | Opus 5.5 $4 / $20, Sonnet 5.5 $2 / $10, Haiku 5.5 $0,10 / $0,50 (milyon token; Haiku fiyatı 100K token'a kadarki istekler için) [R, 03.11.2026 tarihli önbellek] | P7; karar öncesi fiyat sayfasından yeniden doğrulanacak |

### Varsayım
- Valhalla'nın Türkiye için kaynak ihtiyacı ölçülmedi; yukarıdaki değerler varsayım.
- Open-Meteo'nun çok konumlu isteklerinin nasıl sayıldığı yazmıyor.

### Öneri
- Uzun vadede en ucuz harita seçeneği OSM'den kendi PMTiles dosyamız ve MapLibre (K6).
- Bütün dış çağrılar WX-01'deki gibi devre kesici, tek uçuş ve bütçeyle sarılmalı.

### Açık soru
- Valhalla imajının boyutu ve kaynağı K1 onayından önce netleşmeli.

---

## 10. Yeni alanların güvenlik temeli (red-team kataloğu)

Kontrol kimlikleri `red-team` kataloğundan (P0 listesi, 13.12.2026). Her alanda önce P0 karşılanır. Her kontrol için en az bir olumlu ve bir olumsuz test yazılır.

### Doğrulanmış

| Alan | P0 kontroller | Not |
|---|---|---|
| Radar araması (P1) | INP-01, RES-01, AZ-03, ARC-05, EXC-01 | Önbellek ve arama sonucu kullanıcıya göre sızmaz; Valhalla bozulursa kontrollü davranış |
| Grup, davet linki, misafir (P3, P4) | AUT-03, SES-01, SES-02, SES-04, AZ-01, AZ-04, BUS-01, BUS-02, MAIL-01, PRS-01 | Davet tokenı tek kullanımlık ve süreli; karar kilidi bir durum makinesi; oylamada yarış koşulu atomik |
| Grup sohbeti, WebSocket (P4) | API-04, WEB-01, INP-03 | Origin ve mesaj yetkisi tek noktada |
| Masraf ve IBAN (P5) | BUS-02, BUS-04, AZ-01, API-02, LOG-02, DAT-02 | IBAN yalnız grup üyesine ve loga girmez; CSV dışa aktarma süreli |
| Bildirim ve push (P6) | KEY-02, BUS-05, LOG-02, EXT-05 | Worker gönderim anında güncel yetkiye bakar |
| AI servisi (P7) | AI-01, AI-02, AI-03, ARC-04, NET-04, INP-04 | Araçlar yalnız bizim API'miz; maliyet tavanı; dış içerikten gelen talimat uygulanmaz |
| Dış API'ler: KTB, Viator, Open-Meteo, Valhalla (P1, P2, P11) | EXT-01, EXT-02, KEY-02, KEY-03, NET-01, ARC-05 | KTB Basic Auth sırrı yalnız worker'da |
| Apple ve Google ile giriş (P2) | TOK-01, TOK-02, TOK-03, TOK-05 | Federasyon sonrası yerel oturum yaşam döngüsü |
| Hesap silme ve dışa aktarma (P2) | DAT-02, AZ-03, SES-04, LOG-01 | Silmede bütün oturumlar iptal |
| Admin ve tesis paneli (P10) | AUT-01, AUT-04, AZ-05, SES-04, NET-02, FIL-01, FIL-02, FIL-04 | Ayrı uygulama ve rol; api ve AI servisi admin'e ulaşamaz (sahibin kuralı) |
| Yorumlar (P12) | WEB-01, INP-03, AZ-01, RES-01 | Yayından önce moderasyon |
| Ödeme ve webhook (P13) | EXT-04, BUS-01, BUS-02, KEY-01, KEY-02, LOG-01 | Webhook imzası ve tekrar koruması; çift ödemede otomatik iade |
| Web ve harita karoları (P8) | WEB-01, WEB-03 | Harita kaynağı CSP'ye tek tek eklenir |

### Varsayım
- P1 ve P2 kontrolleri (CSP ayrıntısı gibi) ilgili sprint'te ayrıca çekilecek.

### Öneri
- Alınan hazır kodun her parçası bu tablodaki kontrollerle yeniden test edilir.

### Açık soru
- Katalogda "harita karosu ve atıf" ya da "devlet API'si Basic Auth sırrı" için özel bir kontrol yok. Gerekirse kataloğa eklenmesi sahibe önerilir.

---

## 11. Kararlar (sahip verecek)

Hiçbiri kesinleşmedi. Önerilen seçenek ilk sırada.

| # | Karar | Seçenekler (önerilen ilk) | Gerekçe |
|---|---|---|---|
| K1 | Sonraki backend işi | (a) GEO-02: Geofabrik `turkey-latest.osm.pbf` (626 MB) ve Valhalla imajını indir, yerelde ölç, sonra radar. (b) Radar önce, kuş uçuşu mesafeyle; menzil sonra | Sürüş süresi Must (RAD-05). Kuş uçuşu mesafe dağ yollarında yanıltır. İndirme tek seferlik |
| K2 | KTB Facility Verify başvurusu | (a) Sahip hemen başvurur, entegrasyon P2'de. (b) Beta sonrasına bırak | Genelge "ivedilikle" diyor. Başvuruyu sahip yapar; ben hesap açmam ve form doldurmam |
| K3 | Sprint sırası | (a) 12. bölümdeki P1–P15; sahip onaylarsa `docs/50-roadmap.md` güncellenir. (b) Grup planı radardan önce. (c) AI öne | Radar çekirdek vaat; grup planı radar planına dayanıyor |
| K4 | Web, mobil ve admin ne zaman | (a) Backend ve AI bitince önce admin (pilot veri girişi ve dört göz belge doğrulama için), sonra web, sonra mobil. (b) Önce web ve mobil, admin en son | Beta veri girişi admin olmadan yürümez. Sahip "söylemeden geçme" dedi; izin bekleniyor |
| K5 | Gelir modeli | (a) Affiliate (Viator %8) ve ileride tesis listeleme ücreti; komisyonsuz iletişim korunur. (b) Ücretli üyelik (TR App Store'da benzerleri yıllık ₺750–2.500). (c) Pazaryeri ödeme (iyzico, PayTR) | (c) hukuk kapılı (6493, A grubu belge, paket tur). (a) bugünkü modele uyuyor |
| K6 | Harita karosu | (a) OSM'den kendi PMTiles ve MapLibre. (b) Mapbox ücretsiz katman. (c) MapTiler Flex $30/ay | OSM karo sunucusu ürün için yasak; MapTiler'ın ücretsiz katmanı ticari değil |
| K7 | Başka bir projeden hazır kod almak | (a) Sahip izin verirse al. (b) Desenlerle yeniden yaz | Ayrıntı sahibin özel notunda |
| K8 | Open-Meteo ticari plan | (a) Beta öncesi yazılı teklif iste (Standard 1M çağrı/ay). (b) Başka sağlayıcı araştır | Ücretsiz katman ticari kullanıma kapalı |
| K9 | SMS ile giriş | (a) Beta'da yalnız e-posta kodu, Apple ve Google. (b) Netgsm SMS kodu da ekle (10.000 SMS ≈ 2.790 TL) | SMS pompalama riski ve maliyet; hazır koruma kodu var |
| K10 | Yorumlar (P12) | (a) Yalnız katılımı doğrulanmış üyenin yorumu, yayından önce moderasyon, hukuk onayıyla. (b) Yorum yok; yalnız "Bu bilgi yanlış" | Türk kullanıcı yorum puanı bekliyor; Reklam Yönetmeliği riski |
| K11 | Ertelenen alanlar: seyahat arkadaşı, fiyat karşılaştırma, uçuş, ekipman pazarı, dinamik paket | (a) P15'te yeniden değerlendirme; şimdilik yapılmaz. (b) Birini öne al | Konuma uymuyorlar; hukuk ve güvenlik yükleri yüksek |
| K12 | AB pazarı | (a) MVP yalnız Türkiye: € fiyat ve AB pazarlaması yok. (b) AB'yi de hedefle (AB temsilcisi, GDPR) | GDPR yükü MVP'de gereksiz |

---

## 12. Önerilen sprint sırası (öneri; sahip onayı bekliyor)

P numaraları bu belgeye özgü. Sahip onaylarsa `docs/50-roadmap.md` bu sıraya göre yeniden yazılır.

| Sprint | İş | Bitti sayılır | Kapı |
|---|---|---|---|
| P1 · Radar çekirdeği | GEO-02 (Valhalla, OSM), RAD-01…09, RAD-12, PLC-05, kümelenmiş harita API'si, yakın patika ve aktivite noktaları | Bir çıkış noktası ve hafta sonu için sürüş süresi ve havaya göre sıralı, açıklamalı planlar dönüyor | K1 indirme izni |
| P2 · Güven ve hesap | KTB Facility Verify, favori ve kayıtlı arama, iptal ve ödeme koşulu, hesap silme ve dışa aktarma, Apple ve Google ile giriş, bekleme listesi | Belgesi geçersiz çıkan tesis yayından kalkıyor ve Bakanlığa bildiriliyor; hesap silinince bütün oturumlar düşüyor | K2 başvuru onayı |
| P3 · Grup I | GRP-01…04, GRP-12, GRP-14, ACC-04, PLC-06 | 12 kişilik grup linkle katılıyor; misafir hesap açınca verisi korunuyor | — |
| P4 · Grup II | GRP-05…11, GRP-13, grup sohbeti ve moderasyon | Grup tarih ve yer oylayıp kararı kilitliyor; program takvime ekleniyor | — |
| P5 · Masraf | LED-01…05, kalem kalem bölüşme, çoklu para birimi | En az transferle hesaplaşma önerisi; "ödendi" alıcı onayıyla kapanıyor | LED-04 için **[HUKUK-UZMAN]** |
| P6 · Bildirim ve rıza | NOT-01, NOT-03 (sunucu), hatırlatıcılar, hava ve tehlike uyarısı, İYS akışı, rızaya bağlı analitik, SMS (K9) | Hava bozulunca grup uyarılıyor; tanıtım içeren ileti onaysız kullanıcıya gitmiyor | — |
| P7 · AI servisi | AI-0…04, eval, linkten ve fotoğraftan plan, ekipman listesi, fiş okuma, AI etiketi, ayrı onay | Eval eşiği geçiliyor; AI kapalıyken her şey çalışıyor; maliyet tavanı aşılamıyor | KVKK aktarım sözleşmesi, Claude anahtarı |
| P8 · Web | Harita, radar, grup, masraf ve favori sayfaları, İngilizce, rehber sayfaları, çerez bandı | Her menü çalışan bir sayfa | Sahibin izni (K4) |
| P9 · Mobil | Expo, push istemcisi, offline plan ve harita, konum izni, mağaza kuralları | TestFlight ve Play iç testte çalışıyor | Sahibin izni (K4) |
| P10 · Admin ve tesis paneli | ADM-01…09, tesis sahibi paneli | Dört göz belge doğrulama; fotoğraf karantinadan geçiyor | Sahibin izni (K4) |
| P11 · Ortaklar ve dağıtım | OUT-01 Viator, GetYourGuide, kendi MCP sunucusu ve AI uygulamaları, ulaşım yönlendirmesi, e-Fatura entegratörü | İlk affiliate tıklaması ifşayla raporlanıyor | Mali müşavir |
| P12 · Yorum ve topluluk | Doğrulanmış yorum, puan, moderasyon, AI özeti, fotoğraflı yorum, nokta önerisi | Yorum moderasyondan geçmeden görünmüyor | **[HUKUK-UZMAN]** İL-05, K10 |
| P13 · Ödeme ve rezervasyon | Pazaryeri ödeme, taksit, kısmi ödeme, iptal, cüzdan, fiyat izleme, dinamik paket, üyelik | Test ortamında uçtan uca ödeme ve iade | **[HUKUK-UZMAN]** 6493, A grubu, paket tur; K5 |
| P14 · Beta hazırlığı | Pentest ve P0 kanıtı, WCAG 2.2 AA, SLO, destek kanalı, AI destek asistanı, KVKK belgeleri, VERBİS değerlendirmesi, Open-Meteo ticari plan | P0 yayın kapısı geçiyor | K8 |
| P15 · Büyüme | Kurumsal hesap, referral, hediye abonelik, yoğunluk, canlı konum, GPX ve saat, istatistik, içerik üretici, ertelenen alanlar (K11) | Her madde sahip kararıyla ve kendi testiyle | K11 |

---

## 13. Sağlayıcı bağlama kıyası (24.12.2026)

Sahibin sözü (24.12.2026): "asıl amacımız trivago gibi uygulamaları bağlamak, ama bizim yapımız çok farklı" ve "dünya kıyaslamasını da yaparsın". Kapsam: yalnız arka uç, AI ve yönetim paneli. Sağlayıcı sağlayıcı ayrıntı: [docs/10-api-feasibility.md](docs/10-api-feasibility.md) A8. Bu bölümdeki kaynaklara 24.12.2026'da erişildi.

### Doğrulanmış

#### 13.1 Kim sağlayıcıyı nasıl bağlıyor

| Tür | Örnek | Bağlantı nasıl çalışıyor | Kullanıcı nerede ödüyor | Bize uyar mı |
|---|---|---|---|---|
| Meta-arama | trivago, Google Hotels, KAYAK, Skyscanner | Fiyatı otel ve OTA gönderiyor. trivago her aramada satıcının sistemine canlı soruyor (FastConnect) [R]; Google fiyatı bağlantı ortağından alıyor [R]. Bunlar **bize veri veren değil, veri alan** kapılar | Satıcının sitesinde; trivago Book & Go'da trivago içinde | Hayır. Kopyalamak için önce yüzlerce satıcı sözleşmesi gerekir |
| OTA | Booking.com, Expedia, Agoda; Türkiye'de Enuygun, Etstur, Otelz | Otelle kendi sözleşmesi, kanal yöneticisi (HotelRunner gibi) üzerinden stok | Kendi sitesinde | Yalnız **bağlanan taraf** olarak |
| Otel API'si veren aracı | Nuitée Connect (eski adı LiteAPI), Hotelbeds, RateHawk (ETG), Duffel Stays | Tek API'yle birçok otelin canlı fiyatı ve rezervasyonu [R] | Aracının ödeme sayfasında ya da bizde | Evet, bağlanan taraf olarak |
| Aktivite pazaryeri | Viator, GetYourGuide | Affiliate bağlantısı ve arama API'si; Viator'ın ilk seviyesi onaysız [R] | viator.com'da (ilk iki seviye) | Evet |
| Hazır bağlantı ağı | Stay22, Travelpayouts | Kod gerektirmeyen bağlantı ve harita; Stay22'nin API'sinde yeni kayıt durdurulmuş [R] | Satıcının sitesinde | Yedek yol |
| AI planlayıcı | **Mindtrip** | Kendi planı önde, sağlayıcılar arkada. Otel: Priceline, Expedia, Nuitée, Hotelbeds, Sabre. Aktivite: Viator, Ticketmaster [R] | Satıcı, rezervasyon ortağı; ödeme sayfasına ulaşılmadı [3P] | **En yakın örnek** |

**Sonuç:** Bize benzeyen model trivago değil, Mindtrip'in modeli. Sıralamayı kendi motoru yapıyor, satış ve ödeme sağlayıcıda kalıyor. Bizim farkımız planın kaynağında: sürüş menzili, hava, bütçe ve **belgesi elle doğrulanmış** yerel tesis.

#### 13.2 Bizim yapımızda sağlayıcının yeri

```mermaid
flowchart LR
  A["Aday havuzu (ADM-17)"] -->|"editör doğrular"| B["Doğrulanmış tesis kataloğu"]
  B --> C["Weekend Radar: menzil, hava, bütçe, his"]
  C --> D["Hazır plan"]
  P["Sağlayıcı katmanı (ADM-18): Viator, Nuitée, Expedia, trivago ..."] -->|"ayrı 'dış teklif' kutusu"| D
  D -->|"/r yönlendirmesi, takip kodu (ADM-05)"| S["Sağlayıcının sitesi: ödeme orada"]
```

- Radar sağlayıcı olmadan da çalışır. Sağlayıcı düşerse plan değişmez, yalnız teklif kutusu boş kalır.
- Sağlayıcının verisi tesis kataloğuna yazılmaz (İL-11), sıralamaya girmez ve LLM'e verilmez (HUK-14). Bu kurallar bugünkü yapıda zaten var; ADM-05 onları değiştirmedi.
- Bugün hazır olan parça: bağlantı, partner, izinli alan adı, takip kodu, tıklama sayımı ve panel ekranı (`apps/api/src/modules/outbound`, `apps/api/src/modules/backoffice/outbound`). Eksik olan parça canlı arama.

#### 13.3 Kıyas tablosu

"Hazır kod" sütunu bilerek yok: sahibin `~/Desktop` ve `~/Code` altındaki diğer projelerinde sağlayıcı bağlantısı arandı, bulunmadı.

| Özellik | Kimde var | Bizde | Sprint |
|---|---|---|---|
| Takip kodlu ve sayılan dış bağlantı, partner yönetimi | Bütün affiliate siteleri | **Var** (ADM-05) | — |
| Alan adına iki kişilik onay, yönlendirmede yeniden denetim | Bilgi bulunamadı | **Var** | — |
| Sağlayıcı katmanı: tek arayüz, sağlayıcı başına hak ve açma kapama | Mindtrip (birden çok otel kaynağı) | **Var** (24.12.2026, ADM-18; sahte sağlayıcıyla denendi) | ADM-18 |
| Aktivitede canlı fiyat ve müsaitlik | Viator bağlayan siteler, Mindtrip | Kısmen: Viator fiyatı ve satışta mı bilgisi panelde; hesap bekleniyor, sitede yok | G-24 |
| Otelde canlı fiyat ve müsaitlik | trivago, KAYAK, Google, Mindtrip | Yok | G-116 |
| Aynı otelin sağlayıcılar arası eşlenmesi | Otelz (Vervotech ile) [3P], GIATA kullananlar | Yok. ADM-17'deki tekrar ayıklama aynı mantığın ilk parçası | ADM-18 |
| Yeni tesisleri kendiliğinden bulma | Yelpomatic eklentisi, bütün aracılar (içerik beslemesi) | Var (24.12.2026, ADM-17; örnek veriyle denendi, gerçek veri yüklenmedi) | ADM-17 |
| Teklif yanında "şu saatte bakıldı" bilgisi | Yaygın | Kısmen: panelde var, sitede yok | G-115 |
| Fiyat tutarlılığı: gösterilen fiyat, satıcının sayfasındakiyle aynı | Google ve Skyscanner zorunlu tutuyor [R] | Yok | ADM-18 |
| Satış ve komisyonun geri bildirimi (dönüşüm, webhook) | trivago Conversion API, Nuitée webhook [R] | Kısmen: satış olayı tesise bağlanıp panelde görünür; tutar ve komisyon partnerin panelinde | ADM-18 |
| Sağlayıcı sağlığı: hata, gecikme, kota, kapatma düğmesi panelde | Bilgi bulunamadı (iç araç) | **Var** (24.12.2026: durum kartı, günlük sınır, çağrı kaydı, kapatma) | ADM-18 |
| Uygulama içinde ödeme | trivago Book & Go, Booking, Expedia | Yok, bilerek (MVP dışı) | P13, hukuk kapısı |
| Tesisin kendi stokunu bağlaması (kanal yöneticisi) | Bütün OTA'lar; HotelRunner 64.000'den fazla tesis bildiriyor [R] | Yok | G-117 |
| Kendi MCP sunucumuz (ChatGPT, Claude içinde görünme) | trivago, Booking.com, Kiwi, Nuitée | Yok | P11 |

#### 13.4 İki liste

**Bizde olup onlarda olmayan**
1. Belgesi elle doğrulanmış tesis; belge düşünce kendiliğinden askıya alma.
2. Tesisin kendi kanalına komisyonsuz geçiş (WhatsApp, telefon, site) ile affiliate bağlantısının yan yana ve etiketli durması.
3. Menzil, hava, bütçe ve hisle sıralama. trivago fiyatla, KAYAK ve Skyscanner uçuşla başlıyor (docs/20 §8).
4. Dış bağlantıda iki kişilik onay ve kayıtlı iptal.

**Onlarda olup bizde olmayan** (hepsi sprint'e bağlı): canlı aktivite fiyatı (G-24), canlı otel fiyatı (G-116), otel eşleme (G-116 ile), teklifin sitede gösterimi (G-115 kalan), kanal yöneticisi (G-117), kendi MCP sunucumuz (P11), uygulama içi ödeme (P13).

#### 13.5 Türkiye'de hukuk: sağlayıcı seçimini doğrudan etkiliyor **[HUKUK-UZMAN]**

- **Yabancı platform kanun teklifi hâlâ yasalaşmadı.** Genel Kurul 23.12.2026'da ara verdi; 5 Ocak 2027'de bu teklifle açılacak, görüşmelerin 6 Ocak'ta bitmesi planlanıyor [3P].
- Komisyon metnine göre [3P]: 5 milyon TL'lik iki yıllık izin belgesi, Türkiye'de temsilci, yurt içi satışta en çok %17 komisyon, ilanda belge numarası; izinsiz platforma erişim engeli. Mevcut platformlara başvuru için üç ay.
- Bağlantı veren affiliate siteler ve karşılaştırma siteleri için hüküm, okunan haberlerde geçmiyor.
- **TÜRSAB, 27.01.2026 tarihli habere göre on platforma erişim engeli istedi:** Airbnb, Expedia, Hotels.com, Trip.com, Agoda, GetYourGuide, Viator, Isango, ToursByLocals, Musement [3P]. Sonucu bulunamadı. trivago, Booking.com ve KAYAK bu listede yok.
- Plana etkisi: tek sağlayıcıya bağlanmayız. Her sağlayıcı panelden bir düğmeyle kapatılabilmeli; bu yüzden katman ADM-18'de önce kurulur.

### Varsayım
- Nuitée'nin Sapanca, Kartepe ve İğneada'da kaç oteli olduğu ölçülmedi. Bungalov ve kamp kapsamının zayıf olduğu tahmin ediliyor.
- Pilot bölgede asıl gelirin ilk dönemde aktiviteden değil, tesisin kendi kanalından geleceği tahmin ediliyor.

### Öneri
1. **Konum:** "Fiyat karşılaştırmayız; hafta sonunu planlarız, satın almayı sağlayıcıya bırakırız."
2. **Sıra:** ADM-17 (aday havuzu) → ADM-18 (sağlayıcı katmanı, sahte sağlayıcıyla testli) → Viator (G-24) → Nuitée deneme anahtarı (G-116).
3. **Bağlantı biçimi:** önce yönlendirme. Ödeme almak acenta belgesi ve paket tur sorularını açar (docs/12).
4. **Kontroller:** EXT-01 ve EXT-02 (hedef ve webhook), KEY-01 (anahtar zarf şifreli, ADM-16'daki yol), RES-01 (süre, boyut, kota), LOG-01, AZ-05, BUS-05, AI (sağlayıcı içeriği LLM'e gitmez).

### Açık soru
- İlk hesap kararı verildi (24.12.2026, karar 37): önce Viator. Hesabı sahip açar; sonra pilot bölgede kaç ürün çıktığı ölçülür.
- Nuitée'nin şart sayfası okunamadı (429). Saklama, karşılaştırma, Türkiye'ye ödeme ve TL desteği hesap açılmadan önce sorulmalı. Belgelerindeki örnek para birimi listesinde TL yok.

---

## 14. İşletme paneli kıyası (25.12.2026)

Soru: tesis sahibi kendi kaydını nasıl sahipleniyor ve yönetiyor? Plan: [docs/58-firma-paneli.md](docs/58-firma-paneli.md). Sayfası okunan kaynaklar **[O]**, yalnız arama özetinden bilinenler **[A]** ile işaretli; [A] satırları sahibine sormadan kesin sayılmaz.

### Doğrulanmış

| Konu | Kim, nasıl |
|---|---|
| Var olan kaydı sahiplenme | Google [O], RV LIFE [O], Alan Rogers [O], Tripadvisor [A], Yelp [A], Hipcamp [A] |
| Kodla doğrulama | Google: telefon, e-posta, video, posta [O]; Yelp, Tripadvisor [A]; Booking: mektup [A] |
| Belgeyle doğrulama | Tatilsepeti: vergi levhası, imza sirküsü, faaliyet ya da turizm işletme belgesi [O]; GetYourGuide [O]; Airbnb [O] |
| Telefonla arama | Hipcamp [A] |
| Sahipli kayda itiraz | Google: bugünkü sahibe 3 gün süre [O]; Yelp: 90 gün kullanılmayan kayıt yeniden istenebilir [A] |
| Değişikliğin incelenmesi | Google: 30 güne kadar sürebilir [O] |
| Ekip ve roller | Google: sahip ve yönetici [O]; Airbnb: üç düzey [O]; GetYourGuide: dört bölüm yetkisi [O]; Booking, TheFork [A] |
| Sayılar | Google: görüntüleme, arama, yol tarifi, site tıklaması [O] |
| Ücret | Sahiplenme Google, RV LIFE ve Alan Rogers'ta ücretsiz [O]; park4night öne çıkarma yılda 100–3.000 € [O]; Pitchup %15 komisyon [A] |
| Türkiye | Kampyeri.org: kayıt formu belge istemiyor, 24–48 saatte inceleme [O]; Sahibinden: mağaza kullanıcısında e-Devlet [A]; Yemeksepeti: yoruma yanıt [A] |

Doğrulanamadı: Otelz'in istediği belgeler, Odamax, Etstur, Tatilbudur ve Getir'in işletme paneli.

**Sahtecilik:** Google'ın 2017 araştırmasına göre sahte kayıtların yaklaşık onda biri ele geçirilmiş gerçek işletmelerdi [O]. Kod dolandırıcılığı ve sahte sahiplik isteği e-postaları biliniyor [A].

**Resmî kaynaklar:** Kültür ve Turizm Bakanlığı tesis doğrulama API'si yalnız onaylı platformlara açık [O] (K2). Vergi levhası doğrulaması e-Devlet girişi ister [O]. ETBİS listesi herkese açıktır; listede olmamak sahtecilik kanıtı değildir [O].

### Bizde olup onlarda olmayan ya da ender olan

- Belge ve iletişim kanıtının birlikte istenmesi; kuralı veritabanı uygular.
- Yetki veren karar için yeniden doğrulama; itiraza ilk kararı veren kişinin bakamaması.
- Sahibin susmasının devir sayılmaması.
- İşletmenin hiçbir bilgiyi doğrudan yayımlamaması; eski değer onaya kadar yayında kalır.
- E-postada kod, şifre ve belge istenmemesi.

### Onlarda olup bizde olmayan

| Özellik | Kimde | Bizde | Dilim |
|---|---|---|---|
| Kendi bilgisini değiştirme önerisi | Hepsi | Yok | F2 |
| İşletmenin fotoğraf yüklemesi | Hepsi | Yok | F2 |
| Ekip daveti ve roller | Google, Booking, Airbnb, GetYourGuide, TheFork | Yok | F3 |
| Kendi tesisinin sayıları | Google, Booking, TheFork | Yok | F3 |
| Bildirime yanıt | Google, Tripadvisor, Yemeksepeti (yoruma) | Yok | F3 (yalnız bildirime) |
| "İşletme yönetiyor" rozeti | Google, Tripadvisor | Yok | F3 |
| İki adımlı giriş (site hesabı) | Booking, Google | Yok | P9 |
| Bakanlık sorgusunun kendiliğinden yapılması | — | Elle | K2 onayından sonra |
| Yerinde video, posta kodu | Google | Yok | P10 |
| Çok tesisli işletme, toplu düzenleme | Google, Booking | Yok | P10 |
| Bölge ortalamasıyla kıyas | Booking, TheFork | Yok | P10 |
| Müsaitlik ve fiyat bağlantısı | Bütün OTA'lar | Yok | G-117 |
| Herkese açık yorum ve yanıt | Google, Tripadvisor, Yemeksepeti | Yok | P11 **[HUKUK-UZMAN]** |
| Etiketli ücretli tanıtım | park4night, Yelp | Yok | P13 **[HUKUK-UZMAN]** |

### Öneri

- Karar 41: başvuru ücretsiz, iki kanıtlı ve elle onaylı; gerekçeler docs/58 §2'de.

### Açık soru

- [A] satırları işletme hesabı açılmadan doğrulanamıyor.

**Kaynaklar (erişim 25.12.2026):** Google işletme profili: https://support.google.com/business/answer/7107242, https://support.google.com/business/answer/4566671, https://support.google.com/business/answer/3403100, https://support.google.com/business/answer/14271705, https://support.google.com/business/answer/3038311, https://support.google.com/business/answer/9918094 · https://research.google/blog/keeping-fake-listings-off-google-maps/ · https://www.airbnb.com/help/article/1534 · https://supply.getyourguide.support/hc/en-us/articles/13980973710493 · https://campgrounds.rvlife.com/docs/claim · https://alanrogers.com/claim · https://park4night.com/en/place/656848/premium · https://www.tatilsepeti.com/tesis-ekle · https://kampyeri.org/kampyeri-kayit · https://facility-verify-api.tga.gov.tr/docs · https://ticaret.gov.tr/ic-ticaret/elektronik-ticaret/elektronik-ticaret-bilgi-sistemi-etbis · https://www.turkiye.gov.tr/gib-intvrg-e-vergi-levhasi-dogrulama

---

## Kaynaklar

Hepsine 13.12.2026'da erişildi.

### Dünya: AI planlayıcılar ve büyük platformlar
- Google, AI Mode'da seyahat rezervasyonu [R]: https://blog.google/products-and-platforms/products/search/book-travel-ai-mode/
- Google, Ask Maps tatil özellikleri 2026 [R]: https://blog.google/products-and-platforms/products/maps/ask-maps-holiday-travel-features-2026/
- Google, Ask Maps ve immersive navigation [R]: https://blog.google/products-and-platforms/products/maps/ask-maps-immersive-navigation/
- Google, Gemini gezi planı [R]: https://blog.google/products-and-platforms/products/gemini/how-gemini-plans-trips/
- Google AI abonelikleri [R]: https://blog.google/products-and-platforms/products/google-one/google-ai-subscriptions
- Google, Türkiye'de AI Modu [R]: https://blog.google/intl/tr-tr/urun-duyurulari/turkiyede-ai-modu-ve-ai-bakisi-donemi-basliyor/
- Gemini Spark AI Pro'da [3P]: https://www.androidheadlines.com/2026/07/google-gemini-spark-expands-to-ai-pro-subscribers.html
- Mindtrip ne yapar [R]: https://mindtrip.ai/what-mindtrip-does
- Mindtrip Book Anything [R]: https://mindtrip.ai/bookanything
- Mindtrip Avrupa [R]: https://mindtrip.ai/press/mindtrip-expands-to-europe
- Mindtrip TR App Store [R]: https://apps.apple.com/tr/app/id6503107567
- Sabre, Mindtrip, PayPal [3P]: https://skift.com/2026/05/06/sabre-mindtrip-paypal-launch-agentic-ai-travel-booking/
- Mindtrip otel araması [3P]: https://www.hotelmanagement.net/tech/mindtrip-launches-ai-powered-hotel-search-booking-platform
- Expedia Layla duyurusu [R]: https://ir.expediagroup.com (31.07.2026 bülteni)
- Layla ABD App Store [R]: https://apps.apple.com/us/app/id6758730467
- Layla blogu [R]: https://layla.ai/blog/destinations/ai-trip-planners-tier-list
- Expedia Layla'yı aldı [3P]: https://skift.com/2026/07/31/expedia-acquired-ai-trip-planner-layla-exclusive/
- Wanderlog ABD ve TR App Store [R]: https://apps.apple.com/us/app/id1476732439 , https://apps.apple.com/tr/app/id1476732439
- Wanderlog Türkçe [R]: https://wanderlog.com/tr
- Wanderlog fiyatları [3P]: https://recurdash.com/subscription-pricing/wanderlog
- ChatGPT uygulamaları [R]: https://openai.com/index/introducing-apps-in-chatgpt/
- ChatGPT checkout geri adımı [3P]: https://skift.com/2026/03/05/openai-chatgpt-checkout-walkback/
- ChatGPT ve Claude seyahat testi [3P]: https://skift.com/2026/07/06/chatgpt-apps-claude-connectors-travel-hands-on-test/
- Airbnb ücretleri [R]: https://www.airbnb.com/help/article/1857
- Airbnb sonbahar 2026 [R]: https://news.airbnb.com/en-uk/airbnb-2026-autumn-update
- Airbnb Mayıs 2026 uygulama güncellemesi [3P]: https://9to5mac.com/2026/05/20/airbnb-upgrades-ios-and-android-app-with-three-key-enhancements-for-your-next-trip
- Airbnb AI ajanı 2027 [3P]: https://skift.com/2026/09/23/brian-chesky-commits-to-launching-an-ai-agent-in-2027/
- Türkiye'de yabancı platform kuralları [3P]: https://tr.euronews.com/2026/10/07/booking-expedia-ve-airbnb-gibi-platformlara-turkiyede-yeni-kurallar
- Tripadvisor AI planlama [R]: https://tripadvisor.mediaroom.com/2026-04-23-How-AI-Is-Changing-the-Way-We-Plan-Travel
- Viator yaz güncellemesi [R]: https://tripadvisor.mediaroom.com/2026-06-10-Building-Whats-Next-in-Experiences-Summer-Update
- Viator, Google'ın ilk connected app'i [R]: https://tripadvisor.mediaroom.com/2026-07-30-Viator-Becomes-Googles-First-Connected-App-for-Travel-Experiences
- Viator ortak kaynakları [R]: https://partnerresources.viator.com
- Viator MCP [R]: https://docs.viator.com/partner-api/mcp
- Tripadvisor kış güncellemesi [3P]: https://www.travelpulse.com/news/technology/tripadvisor-adds-ai-planning-tools-booking-flexibility-and-new-viator-features
- Booking.com MCP [R]: https://developers.booking.com/mcp-server/docs/about
- Booking Holdings AI deneyleri [3P]: https://skift.com/2026/09/14/bookings-5-ai-experiments-and-why-agodas-is-next/
- Türkiye ve Booking [3P]: https://www.dailysabah.com/business/tourism/turkiye-set-to-reopen-to-booking-giants-with-regulations-overhaul
- Lola [R]: https://lola.com
- Lola lansmanı [3P]: https://skift.com/2026/09/29/kayak-co-founders-launch-lola-booking-holdings-new-ai-assistant-exclusive/
- Lola uçuş ve yatırım [3P]: https://www.phocuswire.com/news/startups/bookings-lola-gets-flight-booking-capabilities-100-million-dollar-planned-investment
- Voyage Labs [3P]: https://techcrunch.com/2026/11/17/voyage-labs-raises-12-million-for-a-specialized-ai-travel-assistant/
- OpenAI Odessia'yı aldı [3P]: https://techcrunch.com/2026/11/10/openai-acquires-odessia-travel-startup-created-by-sonder-founder/
- Anywayr [3P]: https://thenextweb.com/news/ai-group-travel-planning-anywayr
- Vayo [3P]: https://skift.com/2026/10/14/booking-holdings-second-ai-startup-vayo-launches-in-private-beta/

### Dünya: outdoor, grup ve aktivite
- Hipcamp, Sierra Club [R]: https://www.businesswire.com/news/home/20260113439989/en
- Hipcamp, Superbloom [R]: https://secure.businesswire.com/news/home/20260303260825/en
- Hipcamp, Ulusal Patika koleksiyonu [R]: https://www.hipcamp.com/journal/camping/national-trails-system-collections
- Hipcamp llms.txt [R]: https://www.hipcamp.com/llms.txt
- Hipcamp ücretleri [R\*]: https://support.hipcamp.com/hc/en-us/articles/360024823412 , https://support.hipcamp.com/hc/en-us/articles/360025121711
- AllTrails, Claude'da [R]: https://www.alltrails.com/press/strike-up-a-conversation-with-alltrails-in-claude
- AllTrails yeni araçlar [R]: https://www.alltrails.com/press/our-newest-tools-for-the-trail
- AllTrails basın [R]: https://www.alltrails.com/press
- AllTrails ChatGPT'de [R]: https://www.alltrails.com/press/introducing-alltrails-in-chatgpt
- AllTrails Peak [3P]: https://techcrunch.com/2025/05/12/alltrails-debuts-a-80-year-membership-that-includes-ai-powered-smart-routes
- AllTrails TR App Store [R]: https://apps.apple.com/tr/app/alltrails-hike-bike-run/id405075943
- AllTrails Kaçkar [R]: https://www.alltrails.com/parks/turkey/artvin/kackar-mountains-national-park
- Komoot Premium ve yenilikler [R]: https://www.komoot.com/premium , https://www.komoot.com/whats-new
- Komoot basın [R]: https://newsroom.komoot.com/261872 , https://newsroom.komoot.com/259912 , https://newsroom.komoot.com/265062
- Komoot TR App Store [R]: https://apps.apple.com/tr/app/komoot/id447374873
- Komoot fiyatı [3P]: https://www.giga.de/artikel/komoot-kosten-was-ist-kostenlos-vergleich-zu-premium
- Komoot satın alma [3P]: https://www.bikeradar.com/news/komoot-acquisition
- park4night UK App Store [R]: https://apps.apple.com/gb/app/park4night-com/id430946556
- park4night premium [R\*]: https://park4night.com/en/premium
- park4night rezervasyon [3P]: https://moderncampground.com/?p=72599
- Pitchup tedarikçi SSS [R\*]: https://www.pitchup.com/about/faq/suppliers
- Pitchup Türkiye [R]: https://www.pitchup.com/campsites/turkey
- Pitchup maliyet [3P, rakip kaynak]: https://www.holidayfox.com/en/partners/guides/cost-guides/pitchup-cost-breakdown-2026
- Roadtrippers fiyatları [R]: https://roadtrippers.com/plus
- Roadtrippers medya [R]: https://roadtrippers.com/media-center
- Splitwise Pro [R]: https://www.splitwise.com/pro
- Splitwise ABD App Store [R]: https://apps.apple.com/us/app/splitwise/id458023433
- Splitwise Itemize [3P]: https://thepaypers.com/payments/news/splitwise-launches-itemize-receipt-splitting-feature-in-the-us-and-uk
- Partiful biletleme [R]: https://partiful.com/blog/post/introducing-ticketing-on-partiful
- Partiful yardım [R]: https://help.partiful.com/hc/en-us/articles/49479024950299 , https://help.partiful.com/hc/en-us/articles/24495283288987
- Snapchat Plans [3P]: https://techcrunch.com/2026/09/10/snapchat-takes-aim-at-partiful-with-new-event-planning-features
- GetYourGuide ücretleri [R]: https://getyourguide.supply/join/how-much-does-getyourguide-charge
- GetYourGuide AI güncellemesi [R\*]: https://www.globenewswire.com/news-release/2026/04/22/3279001
- GetYourGuide AI [3P]: https://skift.com/2026/04/22/getyourguide-ai-updates
- GetYourGuide Claude bağlayıcısı [3P]: https://claude.com/connectors/getyourguide
- GetYourGuide TR App Store [R]: https://apps.apple.com/tr/app/id705079381
- GetYourGuide Awin profili [R-ağ]: https://ui.awin.com/merchant-profile/18925
- Roameo [3P]: https://www.producthunt.com/products/roameo , https://www.phocuswire.com/interviews/startups/startup-stage-roameo-targets-group-travel-planning-swipe-match-interface

### Türkiye
- Enuygun [R]: https://www.enuygun.com/ , https://www.enuygun.com/otel/tema/bungalov-oteller/
- Enuygun Kurumsal [3P]: https://tr.tradingview.com/news/matriks:6373685:0/
- Enuygun Wegsuite [3P]: https://www.foreks.com/haber/detay/6ac36c5195016b5817e64f02/FRKS/tr/enuygun-wegsuite-i-hizmete-acti-05-10-26/
- Enuygun MCP [3P]: https://webrazzi.com/2025/08/08/yapay-zeka-destekli-seyahat-deneyimi-enuygun-com-un-seyahat-mcp-sunucusu/
- Etstur [R]: https://www.etstur.com/ , https://www.etstur.com/Longosphere-Glamping , https://apps.apple.com/tr/app/etstur-otel-tur-tatil/id882198456
- Etstur AI asistanı [3P, satıcı firma]: https://www.jetlink.io/etstur-casestudy
- Etstur AI görünürlüğü [3P]: https://www.bisektor.com/etstur-yapay-zeka-onerilerinde/
- Tatilsepeti [R]: https://www.tatilsepeti.com/ , https://www.tatilsepeti.com/sapanca-cayicinde-merkezi-konumda-ozel-havuzlu-konforlu-glamping-vl-45639
- Tatilsepeti İK vizyonu [3P]: https://www.gezelim.com/tatilsepeti-2026-ik-vizyonu-ile-gelecege-hazir-142915.html
- Tatilsepeti tur kıyaslama [3P]: https://www.turizmprojedergisi.com/haber-detay/tatilsepeti-nden-yapay-zeka-destekli-tur-kiyaslama-modulu/5319
- Kampyeri.org [R]: https://www.kampyeri.org/ , https://www.kampyeri.org/en
- Jolly [3P]: https://www.turizmekonomi.com/burcin-baysak-jollynin-moduler-tatil-deneyim-ve-teknoloji-yatirimlarini-anlatti , https://www.turizmaktuel.com/haber/jolly-istanbul-turizm-fuari-nda-yeni-donem-vizyonunu-paylasacak
- Jolly Sapanca [R\*]: https://www.jollytur.com/sapanca-bungalov-evleri
- Türk seyahat markaları AI görünürlüğü [3P]: https://www.herm.io/tr/raporlar/turk-seyahat-markalari-ai-gorunurluk/
- Setur holidayheroes [3P]: https://www.haberturizm.com/setur-ai-donusumune-holidayheroes-ile-yon-veriyor/32574
- Setur Sapanca [R\*]: https://www.setur.com.tr/sapanca-bungalovya
- Otelz [R]: https://www.otelz.com/ , https://www.otelz.com/zpara-nedir
- Otelz şikâyetleri [3P]: https://www.sikayetvar.com/en/otelzcom-us
- Tatilbudur [R\*]: https://www.tatilbudur.com/sapanca-bungalov-oteller
- Tatilbudur erişilebilirlik [3P]: https://www.btgunlugu.com/tatilbudur-dijital-erisilebilirlik-yapay-zeka/
- Obilet [R]: https://www.obilet.com/ , https://apps.apple.com/app/596039443
- Kampline [R]: https://apps.apple.com/tr/app/kampline/id6788502979
- WanderAI [R]: https://apps.apple.com/tr/app/wanderai/id6764005259
- NexCoreX [3P]: https://www.avrupagazete.co.uk/istinye-universitesi-mezunundan-yapay-zeka-tabanli-seyahat-asistani-girisimi/amp
- Kampbu [3P]: https://istanbulticaretgazetesi.com/kamp-turizmine-dijital-cozum

### Hukuk
- iyzico online ödeme [R]: https://www.iyzico.com/en/business/get-online-payment
- iyzico pazaryeri [R]: https://www.iyzico.com/en/business/marketplace-payment-methods , https://docs.iyzico.com/en/products/marketplace/marketplace-implementation/submerchant
- PayTR pazaryeri [R]: https://www.paytr.com/en/marketplace-solution
- iyzico komisyonları [3P]: https://www.ticimax.com/blog/iyzico-komisyon-oranlari
- Sanal POS oranları [3P]: https://karekod.org/blog/sanal-pos-komisyon-oranlari
- 589 sayılı VUK Tebliği [3P]: https://www.alomaliye.com/2025/12/31/vergi-usul-kanunu-genel-tebligi-sira-no-589
- 598 sayılı Tebliğ [3P]: https://www.alomaliye.com/?p=194665
- İnternet reklamcılığı ve e-Fatura [3P]: https://www.parasut.com/blog/internet-reklam-saglayicileri-icin-e-fatura
- 2026 e-dönüşüm takvimi [3P]: https://www.sovos.com/tr/blog/kdv/sirketler-icin-2026-e-donusum-takvimi-ve-zorunluluklar
- KVKK 2025/1572 uygulama esasları [3P]: https://www.alomaliye.com/2026/01/13/kisisel-verileri-koruma-kurulunun-2025-1572-sayili-kararinin-uygulama-esaslari
- KVKK standart sözleşme bildirimi [3P]: https://www.alomaliye.com/2024/10/30/kvkk-standart-sozlesme-bildirim-modulu
- KVKK İlke Kararı (aydınlatma ve açık rıza ayrı) [3P]: https://www.alomaliye.com/2026/03/24/kvkkdan-yeni-ilke-karari-acik-riza-metni-ile-aydinlatma-metni-artik-ayri-duzenlenmeli
- 2026 KVKK cezaları [3P]: https://www.cottgroup.com/tr/mevzuat/item/yeniden-degerleme-oranina-gore-2026-yili-kvkk-idari-para-cezalari
- Ticari İletişim Yönetmeliği [3P]: https://www.lexpera.com.tr/mevzuat/yonetmelikler/ticari-iletisim-ve-ticari-elektronik-iletiler-hakkinda-yonetmelik
- 6563 parasal eşikleri [3P]: https://www.alomaliye.com/2026/03/13/6563-sayili-elektronik-ticaretin-duzenlemesi-hakkinda-kanunda-yer-alan-parasal-esikler-guncellendi
- KTB Genelgesi 2026/4 [3P]: https://www.alomaliye.com/2026/10/07/belgesiz-konaklama-ilanlarina-gecit-yok-platformlar-ilanlari-tamamen-kaldiracak
- KTB Facility Verify API [R]: https://facility-verify-api.tga.gov.tr/docs
- 2634 sayılı Kanun metni [R]: https://www.mevzuat.gov.tr/MevzuatMetin/1.5.2634.pdf
- Booking.com mahkeme kararı [3P]: https://bigpara.hurriyet.com.tr/haberler/ekonomi-haberleri/mahkemenin-bookingcom-karari-belli-oldu_ID1458048
- GDPR Recital 23 [3P]: https://gdpr-info.eu/recitals/no-23
- EDPB Guidelines 3/2018 [R]: https://edpb.europa.eu
- AI Omnibus yürürlükte [3P]: https://www.lewissilkin.com/en/insights/2026/07/27/the-digital-omnibus-on-ai-enters-into-force-today-102nedo
- AI Act takvimi [3P]: https://artificialintelligenceact.eu/implementation-timeline
- Apple App Store kuralları [R]: https://developer.apple.com/app-store/review/guidelines , https://developer.apple.com/news/?id=vvzx6cul
- Google Play hesap silme ve ödeme [R]: https://support.google.com/googleplay/android-developer/answer/13327111 , https://support.google.com/googleplay/android-developer/answer/9858738

### Sağlayıcı bağlama (24.12.2026)
- trivago geliştirici belgeleri ve FastConnect [R]: https://developer.trivago.com/ , https://developer.trivago.com/fastconnect/fast-connect-overview.html
- Google otel bağlantı ortakları [R]: https://developers.google.com/hotels/connectivity-partners
- Skyscanner fiyat tutarlılığı ve kabul ölçütü [R]: https://skyscannerpartnersupport.zendesk.com/hc/en-us/articles/22830870855197-Skyscanner-Hotels-Price-Integrity-Policy , https://skyscannerpartnersupport.zendesk.com/hc/en-us/articles/10881149122717-What-is-the-acceptance-criteria-for-the-Travel-API
- Mindtrip SSS [R]: https://resources.mindtrip.ai/travelers/help/traveler-faqs.md
- Mindtrip incelemesi [3P]: https://smartremotegigs.com/software/mindtrip/
- Stay22 geliştirici belgeleri [R]: https://dev.stay22.com/docs
- HotelRunner şirket bilgisi [R]: https://hotelrunner.com/llms.txt
- Otelz ve Vervotech [3P, satıcının haberi]: https://vervotech.com/news/otelz-com-collaborates-with-vervotech-to-eliminate-hotel-data-duplication
- Genel Kurul takvimi [3P, 23.12.2026]: https://www.haberler.com/guncel/tbmm-genel-kurulu-sivil-koruma-anlasmasini-kabul-20555226-haberi/
- Teklifin komisyon metni [3P, 07.10.2026]: https://www.marketingturkiye.com.tr/haberler/booking-com-ve-airbnb-duzenlemesi-komisyondan-gecti-5-milyon-tl-izin-ucreti-yuzde-17-komisyon-siniri/
- TÜRSAB'ın on platform davası [3P, 27.01.2026]: https://www.teknoblog.com/tursab-10-yabanci-seyahat-platformu-icin-dava-acti/
- Seyahatte MCP sunucuları [3P]: https://travel-code.com/news/travel-mcp-server-comparison

### Teknik
- Open-Meteo fiyat ve koşullar [R]: https://open-meteo.com/en/pricing , https://open-meteo.com/en/terms
- Geofabrik Türkiye [R]: https://download.geofabrik.de/europe/turkey.html
- OSM karo politikası [R]: https://operations.osmfoundation.org/policies/tiles
- OSM telif [R]: https://www.openstreetmap.org/copyright
- Overpass API [3P]: https://wiki.openstreetmap.org/wiki/Overpass_API
- Valhalla [R]: https://github.com/valhalla/valhalla
- Valhalla kaynak tartışması [3P]: https://github.com/gis-ops/docker-valhalla/discussions/90
- Mapbox fiyatları [R]: https://www.mapbox.com/pricing
- MapTiler fiyatları [R]: https://www.maptiler.com/cloud/pricing
- Stadia Maps fiyatları [R]: https://stadiamaps.com/pricing
- Booking.com Demand API ön koşulları [R]: https://developers.booking.com/demand/docs/getting-started/prerequisites
- trivago MCP [R]: https://mcp.trivago.com/docs
- Expo push SSS [R]: https://docs.expo.dev/push-notifications/faq
- Firebase fiyatları [R]: https://firebase.google.com/pricing
- Apple Developer Program [R]: https://developer.apple.com/programs
- AWS SES fiyatları [R]: https://aws.amazon.com/ses/pricing
- Netgsm OTP fiyatları [R]: https://www.netgsm.com.tr/fiyatlar/otp-sms
- İleti Merkezi fiyatları [R]: https://www.iletimerkezi.com/toplu-sms-fiyatlari
- Claude API fiyatları [R, claude-api skill önbelleği 03.11.2026]: https://platform.claude.com/docs/en/about-claude/pricing
