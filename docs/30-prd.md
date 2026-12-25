# 30 — Ürün gereksinimleri (PRD): MVP

Tarih: 11 Aralık 2026 · Hazırlayan: Claude · Faz 2 · Durum: İlk tur onaylandı (11.12.2026)

> Faz 0 ve Faz 1 kaynaklarına **erişim: 10.12.2026**; bu dokümanda yeni bir web kaynağı kullanılmadı. Gereksinimler Faz 0 ([10-api-feasibility.md](10-api-feasibility.md), [11-turkey-supply.md](11-turkey-supply.md), [12-legal.md](12-legal.md)) ve Faz 1 ([20-competitors.md](20-competitors.md)) bulgularına dayanıyor; her dayanak ilgili bölümün **Doğrulanmış** başlığında kaynak dokümana bağlandı. Güvenlik gereksinimleri red-team kataloğunun kontrol kimlikleriyle (ARC, AUT, SES, AZ, API, FIL, AI…) işaretlendi.

**Revizyon (11.12.2026, aynı gün):** 12 kişilik yolculuk senaryosu ([31-group-trip-journey.md](31-group-trip-journey.md)) bazı çelişkileri ortaya çıkardı; bunlar §4.3, §6, §7 ve §11'de düzeltildi (S-14). Faz 3 dokümanlarından gelen kararlar da işlendi: AI-01, AI-02, NFR-01 ve Ek A.4 (S-15); `weatherStatus` değerleri (RAD-06 AC3) ve URL'de token taşımayan OG davet görseli (Ek A.8).

**Okuma notu: kullanıcı talimatları (11.12.2026)**

- **Fazlar arası onay beklenmeyecek.** Kullanıcı Faz 1'i onayladı ve Faz 2–4'ün (30–52 numaralı dokümanlar) aralıksız ve "çok detaylı" tamamlanmasını istedi. CLAUDE.md kural 8'deki faz sonu duraklaması bu talimatla bu tur için kaldırıldı; Faz 4 sonunda tek bir özet verilecek.
- **API Swagger (OpenAPI) ile belgelenecek.** API sözleşmesi [43-api.md](43-api.md) ve [43-openapi.yaml](43-openapi.yaml) dosyalarında. Bu bir şartname; çalışan kod, repo iskeleti ya da paket kurulumu değil (CLAUDE.md kural 1 korunuyor).
- **"Dışarıya kapalı olacak."** Bu talimat şöyle yorumlandı; farklı bir şey kastedildiyse §16'daki açık soru:
  1. **Public API yok.** API yalnızca bizim web ve mobil istemcilerimize hizmet veren birinci taraf (first-party) bir API. Üçüncü taraflara anahtar, belge veya sözleşme verilmez.
  2. **Swagger arayüzü ve OpenAPI belgesi üretimde yayımlanmaz.** Yalnızca yerel ve iç ağdaki ortamlarda, kimlik doğrulamanın arkasında açılır.
  3. **Admin paneli, admin API'si, AI servisi, veritabanı ve kuyruk internetten erişilemez.** Erişim VPN veya zero-trust ağ geçidi, SSO ve MFA ile.
  4. **MVP kapalı beta olarak açılır.** Hesap açmak davet koduyla yapılır; grup davet linkiyle gelen misafirler yalnızca kendi planlarını görür.
- Tarayıcıdan kullanılan bir API'yi ağ düzeyinde tamamen gizlemek mümkün değil: web istemcisinin çağırdığı uçları herkes görebilir. "Kapalı" burada **belgelenmemiş, üçüncü tarafa açılmamış, anonim yazmaya izin vermeyen ve kötüye kullanıma karşı sınırlandırılmış** demek. Ayrıntı: [40-architecture.md](40-architecture.md) ve [43-api.md](43-api.md).
- **"Admin"** kelimesi talimatta geçiyor. Olası iki anlam da karşılandı: (a) her adımda kullanıcıya dönülmeyecek; (b) tesis verisini girip doğrulamak için bir admin/back-office paneli MVP'de **Must** (§10).

---

## Yönetici özeti

### Doğrulanmış
- 40 rakibin hiçbiri çıkış noktasından sürüş süresiyle filtrelemiyor ve bir planın kişi başı toplam maliyetini göstermiyor. Grup oylaması ile masraf defteri farklı ürünlerde ([20-competitors.md](20-competitors.md) §9–§10).
- Belgesiz konaklama tesisinin elektronik ortamda tanıtımı yasak. Tanıtıma imkân veren her ilanda KTB belge numarası gösterilmeli ([12-legal.md](12-legal.md) Yönetici özeti 1–2, §4).
- Grup adına para toplamak izinsiz ödeme hizmeti riski taşıyor (6493). Para hareketi olmayan masraf defteri düşük riskli ([12-legal.md](12-legal.md) §7).
- Platform içi rezervasyon için büyük olasılıkla A grubu acenta belgesi gerekiyor; tek toplam fiyatlı "hazır plan" paket tur riski taşıyor ([12-legal.md](12-legal.md) Risk matrisi).
- Kamp alanlarının ve aktivite operatörlerinin büyük kısmı yalnız doğrudan kanaldan (WhatsApp, telefon, Instagram) satıyor ([11-turkey-supply.md](11-turkey-supply.md) Özet).

### Varsayım
- Hedef kullanıcı, İstanbul'dan araçla 1–3 saat mesafeye hafta sonu kaçamağı planlayan 4–12 kişilik arkadaş grupları ve köpekli çiftler. Kullanıcı görüşmesiyle doğrulanmadı.
- Grup planının davet döngüsü büyüme motoru olur. Ölçülmedi.

### Öneri
- **MVP tek cümle:** "Kadıköy'den 2 saat, 6 kişi, kişi başı 3.000 TL, göl kenarı, köpek de geliyor" girdisinden belgeli tesislerle kurulmuş, hava durumuna göre sıralanmış hazır hafta sonu planları; bu planlardan biri tek linkle gruba oylatılıyor; karar, kişi başı maliyet, ortak program ve masraf defteri aynı yerde.
- **Must kapsamı (§3):**
  - Weekend Radar formu, sıralı hazır planlar ve sıralama açıklaması.
  - Belge no ve doğrulama tarihi gösteren tesis kartları.
  - Grup planı: link, misafir katılımı, RSVP, tarih ve plan oylaması, karar kilidi, kişi başı maliyet, masraf defteri, ortak program.
  - Admin paneli: dört göz ilkesiyle belge doğrulama.
  - Kapalı beta.
- **Won't (MVP dışı):** ödeme toplama, platform içi rezervasyon, paket ya da tek toplam fiyat, herkese açık yorum, arkadaş eşleştirme, fiyat karşılaştırma motoru, public API.
- **AI:** Doğal dil girdisi ve plan anlatımı **Should**. Ürün LLM olmadan da çalışır; LLM fiyat ya da müsaitlik üretmez (§9).

### Açık soru
- "Dışarıya kapalı" talimatının yorumu doğru mu? (§16, S-01)
- LLM sağlayıcısına kişisel veri aktarımı için KVKK standart sözleşmesi imzalanabilecek mi? İmzalanamazsa AI özellikleri lansmanda kapalı kalır. **[HUKUK-UZMAN]** (§9)

---

## 1. Problem, hedef ve kapsam ilkeleri

### Doğrulanmış
- **Keşif:** OTA'ların "İstanbul'a yakın" sayfaları yakınlığı tanımlamıyor (Afyonkarahisar, Edremit, Kapadokya, Hurghada listeleniyor). Hava durumunu Türkiye'de konaklama önerisiyle birleştiren ürün yok ([20-competitors.md](20-competitors.md) §5, §10).
- **Arz:** Yerli kamp dizinleri WhatsApp'a yönlendiriyor. Kampyeri.org'da Sapanca'daki 44 ilanın 2'sinde fiyat var. Belge no hiçbirinde yok ([20-competitors.md](20-competitors.md) §4.4). İğneada neredeyse hiçbir kanalda görünmüyor (§10).
- **Grup:** Türkiye'de grup planlamanın fiili aracı WhatsApp. Kendi yardım sayfasına göre dışarıdan davet yok, etkinliği tek kişi düzenliyor ve masraf yok ([20-competitors.md](20-competitors.md) §3.5).
- **Hukuk:** Ürün ilkelerinin dayanakları [12-legal.md](12-legal.md) Yönetici özeti 1–9 ve Risk matrisinde.
- **Veri lisansı:** OTA verisi bizim verimizle birleştirilemez. OSM verisi tesis veritabanıyla birleştirilmemeli (share-alike riski). Open-Meteo'nun ücretsiz API'si ticari kullanıma kapalı ([10-api-feasibility.md](10-api-feasibility.md) Yönetici özeti).

### Varsayım
- Kullanıcının asıl acısı "nereye gidelim" kararının ve grubun hizalanmasının uzun sürmesi. Fiyatı birkaç TL ucuza bulmak ikincil.
- Belge no ve doğrulama tarihinin görünmesi güven yaratır ve dönüşümü artırır. Ölçülmedi.

### Öneri

**Ürün tezi:** Weekend Radar, doğrulanmış yerel veriyi sürüş süresi ve hava tahminiyle sıralayıp hazır plan önerir. Grup planı, bu planlardan birini arkadaş grubuna oylatır ve kararı, maliyeti ve masrafı tek linkte toplar.

**Ürün hedefleri (MVP):**
1. **H-1:** Bir kullanıcı 60 saniyenin altında, 4 girdiyle, pilot bölgelerden en az 5 uygulanabilir hazır plan görebilmeli.
2. **H-2:** Bir organizatör 5 dakikanın altında grup planı açıp linki WhatsApp'a paylaşabilmeli.
3. **H-3:** 12 kişilik bir grup, uygulama indirmeden tarih ve yer kararını verebilmeli ve kişi başı maliyeti görebilmeli.
4. **H-4:** Gezi bitince grup masraflarını kaydedip "kim kime ne kadar borçlu" listesini çıkarabilmeli.
5. **H-5:** Yayımlanan her konaklama kartı, doğrulanmış KTB belge numarası ve doğrulama tarihi taşımalı.

**Kapsam ilkeleri** (her özellik bu ilkelere uymak zorunda; ihlal eden tasarım reddedilir):

| Kod | İlke | Dayanak |
| --- | --- | --- |
| İL-01 | Belge no'su doğrulanmamış konaklama tesisi **yayımlanmaz**: arama, harita, plan ve paylaşım kartı dahil hiçbir yüzeyde görünmez. Kural veritabanında da zorlanır (AZ-02). | 12-legal §4 |
| İL-02 | Her konaklama kartında belge türü, belge no ve doğrulama tarihi görünür. Affiliate otel kartları da dahil. **[HUKUK-UZMAN]** | 12-legal §4 |
| İL-03 | Platform **para tutmaz, toplamaz, aktarmaz ve ödeme başlatmaz.** Arayüz ve API dilinde "cüzdan", "bakiye", "ödeme hesabı" ifadeleri kullanılmaz; "borç durumu" ve "hesaplaşma" kullanılır. | 12-legal §7 |
| İL-04 | "Paket" kelimesi kullanılmaz. Fiyatlar bileşen bazında, aralık olarak ve "tahmini" etiketiyle gösterilir. Tek toplam fiyat ve tek checkout yok. Her bileşenin ayrı sağlayıcıyla ayrı sözleşme olduğu yazılır. | 12-legal Risk matrisi |
| İL-05 | Herkese açık yorum ve puan yok. Grup içi notlar yalnız grup üyelerine görünür. | 12-legal Yönetici özeti 3 |
| İL-06 | Sıralama ölçütleri her sonuç sayfasında görünür. Ücretli sıralama yok. İleride ücretli öne çıkarma eklenirse "Reklam" etiketi zorunlu. | 12-legal Yönetici özeti 4 |
| İL-07 | Affiliate bağlantılar "bu bağlantıdan komisyon alabiliriz" ifşasıyla gösterilir. "En ucuz" ve "en iyi fiyat" iddiası kullanılmaz. | 12-legal Risk matrisi |
| İL-08 | LLM fiyat, müsaitlik, belge no, mesafe ve hava değeri **üretmez**. Bu değerler yalnızca doğrulanmış araç çıktılarından gelir (AI-01). | 01-analysis |
| İL-09 | Platform üçüncü kişilere SMS ya da e-posta daveti göndermez. Organizatör linki kendi kanalından paylaşır. | 12-legal §8 |
| İL-10 | Veri minimizasyonu: çıkış noktası yaklaşık konum olarak (yaklaşık 1 km'ye yuvarlanmış) işlenir. LLM'e giden metinde ad, telefon ve e-posta maskelenir. | 12-legal §8 |
| İL-11 | OTA içeriği kendi tesis verimizle birleştirilmez. Affiliate teklifleri ayrı bir "dış bağlantı" bileşeninde gösterilir. OSM verisi tesis veritabanına aktarılmaz. **[HUKUK-UZMAN]** | 10-api Öneri 1–2 |
| İL-12 | Sistem dışarıya kapalıdır: public API yok, üretimde Swagger yok, admin ve iç servisler internetten erişilemez. | Kullanıcı talimatı 11.12.2026 |

### Açık soru
- İL-02'nin affiliate otel kartlarına uygulanması: belge no'yu partner sitesinden mi, kendi doğrulamamızdan mı alacağız? **[HUKUK-UZMAN]**

---

## 2. Kullanıcılar ve personalar

### Doğrulanmış
- Airbnb rezervasyon başına ortalama 3 misafir olduğunu ve yer seçiminin çoğu zaman ortak karar olduğunu söylüyor ([20-competitors.md](20-competitors.md) §2.8).
- WhatsApp'ı TÜİK'e atfen bireylerin %90'ı kullanıyor [3P] ([20-competitors.md](20-competitors.md) §3.5).

### Varsayım
Personalar kullanıcı araştırmasına değil Faz 0–1 bulgularına dayanan **hipotezler**. Faz 2'nin sonraki turunda 8–12 görüşmeyle sınanmalı.

| Kod | Persona | Bağlam | İhtiyaç | Bugünkü çözüm | Bizdeki rol |
| --- | --- | --- | --- | --- | --- |
| PR-1 | **Organizatör "Ece"** (29, İstanbul Anadolu yakası, aracı var) | Yılda 4–6 kez 6–12 kişilik arkadaş grubunu hafta sonu kaçamağına götürüyor | Tarih ve yeri hızlı kararlaştırmak, kimin geleceğini netleştirmek, para konusunu tatsızlaşmadan kapatmak | WhatsApp grubu + anket + Google Maps + Excel/Splitwise + IBAN | Kayıtlı kullanıcı; grup planı organizatörü |
| PR-2 | **Katılımcı "Mert"** (31) | Ece'nin grubunda; uygulama indirmek istemiyor | Linke tıklayıp tarih ve yer oylamak, ne kadar tutacağını görmek, borcunu öğrenmek | WhatsApp anketine oy, IBAN'a para atmak | Misafir (hesapsız) ya da kayıtlı üye |
| PR-3 | **Köpekli çift "Zeynep ve Can"** (34, 35) | Ayda bir, köpekleriyle 1–2 gecelik doğa kaçamağı | Köpek kabul eden, göl ya da orman kenarı, yağmur yağmayacak, 2 saat mesafede yer | OTA filtreleri + Instagram + tesise WhatsApp | Kayıtlı kullanıcı; tek başına Radar kullanıcısı |
| PR-4 | **Kampçı grup lideri "Barış"** (27) | 8–15 kişilik kamp grubu; İğneada, Kırklareli | Belgeli kamp alanı, hava (rüzgâr, yağış), kim ne getiriyor listesi | Kampyeri.org + WhatsApp + not defteri | Organizatör |
| PR-5 | **Operasyon editörü "Selin"** (iç ekip) | Pilot bölgelerde tesis verisini toplar ve girer | Hızlı veri girişi, fotoğraf yükleme, eksik alan uyarısı | Elle tablo | Admin paneli: editör rolü |
| PR-6 | **Doğrulayıcı "Okan"** (iç ekip) | Belge no ve fiyatları doğrular, yayına alır | Dört göz ilkesi, kanıt kaydı, tazelik takibi | Yok | Admin paneli: doğrulayıcı rolü |
| PR-7 | **Tesis işletmecisi "Hasan Bey"** (Sapanca'da 6 üniteli bungalov) | Satışı WhatsApp ve Instagram'dan yapıyor | Doğru bilgiyle görünmek, telefonuna/WhatsApp'ına müşteri gelmesi | Instagram, Kampyeri.org, OTA'lar | MVP'de **dolaylı**: kendi panelini kullanmaz; bilgiyi ekibe verir ve düzeltme talep eder |
| PR-8 | **Sistem yöneticisi "Admin"** | Rol yönetimi, güvenlik, denetim | Rolleri ve erişimi yönetmek, olayları izlemek | — | Admin rolü; MFA zorunlu |

### Öneri
- MVP tasarımı PR-1, PR-2 ve PR-3 için optimize edilir; PR-4 ikincil hedef. PR-5 ve PR-6 için admin paneli Must. PR-7'nin self-serve paneli MVP dışı (Could, faz 2).
- **Jobs to be done:**
  - JTBD-1 (PR-3): "Bu hafta sonu, buradan en fazla 2 saatte, köpeğimizi kabul eden ve yağmur yağmayacak bir doğa yeri bul."
  - JTBD-2 (PR-1): "Grubun ortak bir tarih ve yer kararı vermesini sağla; kimse para konusunda tatsız durumda kalmasın."
  - JTBD-3 (PR-2): "Telefonuma bir şey kurmadan ne zaman, nereye ve kaça gittiğimizi öğreneyim ve oyumu vereyim."
  - JTBD-4 (PR-6): "Yayımlanan her tesisin belgeli ve bilgisinin güncel olduğundan emin ol."

### Açık soru
- Personaların sıklık ve bütçe varsayımları doğru mu? (Faz 2 kullanıcı görüşmesi.)

---

## 3. Kapsam ve MoSCoW

### Doğrulanmış
- Kapsam dışı bırakılanların gerekçeleri: [12-legal.md](12-legal.md) Risk matrisi (ödeme, rezervasyon, paket), [10-api-feasibility.md](10-api-feasibility.md) Öneri 1 (fiyat karşılaştırma), [20-competitors.md](20-competitors.md) §7 (arkadaş eşleştirme).

### Varsayım
- ~~Must listesi 1 geliştiricide yaklaşık 6–8 ayda, 2 geliştiricide 4–5 ayda çıkar.~~ **Düzeltme (11.12.2026):** Bu ilk kaba tahmin, [50-roadmap.md](50-roadmap.md)'deki iş kırılımıyla yaklaşık üçte bir oranında iyimser çıktı. Yol haritasına göre kapalı betaya varış (P50–P85, Ocak 2027 başlangıçlı): 1 geliştiricide 21–24 ay (yalnız Must + PWA, tek bölge), 2 geliştiricide 14–16 ay, 5 kişilik ekipte 12–14 ay. Fark; 68 P0 güvenlik kontrolü, admin paneli, veri operasyonu, hukuk ve mağaza süreçlerinin tahmine dahil edilmesinden geliyor. Kapsam azaltma seçenekleri: S-16.

### Öneri

**M = Must, S = Should, C = Could, W = Won't (MVP'de yok).**

| Alan | Özellik | MoSCoW | Hikâye | Modül |
| --- | --- | --- | --- | --- |
| **Radar** | 4 girdili arama formu (zaman, çıkış noktası/menzil, kişi/bütçe, his) | M | RAD-01…04 | radar |
| | Sürüş süresi sert filtresi | M | RAD-05 | radar, geo |
| | Hava tahminine göre skor ve uyarılar | M | RAD-06 | radar, weather |
| | Doğa uyarıları: orman yasağı, yangın riski, korunan alan, yol, deprem | S | WX-02 | catalog, radar, trips |
| | Sıralı hazır planlar (konaklama + aktivite + yeme-içme + yol) | M | RAD-07 | radar |
| | Sıralama ölçütü açıklaması ("neden bu sırada?") | M | RAD-08 | radar |
| | Boş sonuçta gevşetme önerileri | M | RAD-09 | radar |
| | Harita görünümü | S | RAD-10 | web/mobil |
| | Arama geçmişi ve kayıtlı arama | C | RAD-11 | radar |
| | Gökyüzü, hava kalitesi ve deniz | C | WX-03 | weather |
| | Rezervasyon mesajından taslak | C | AI-05 | trips |
| | Tesis soru-cevabı | C | AI-06 | catalog |
| | "Sürpriz yap" (rastgele iyi skorlu plan) | C | RAD-12 | radar |
| | Uzun hafta sonu ve bayram takvimi | S | RAD-13 | radar, catalog |
| | Toplu taşıma ile menzil | W | — | — |
| **Tesis ve plan detayı** | Tesis kartı: belge no, doğrulama tarihi, fiyat aralığı + gözlem tarihi, özellikler, fotoğraflar | M | PLC-01, 02 | catalog |
| | İletişim ve yönlendirme (tesisin WhatsApp/telefon/sitesi) | M | PLC-03 | catalog, outbound |
| | Affiliate aktivite bağlantıları (Viator vb.), ifşayla | S | OUT-01 | outbound |
| | "Bu bilgi yanlış" bildirimi | M | PLC-04 | catalog, backoffice |
| | Plan detayı: zaman çizelgesi, yol süresi, hava, bileşen maliyetleri | M | PLC-05 | radar |
| | Plan paylaşım linki (grup olmadan) | S | PLC-06 | radar |
| **Grup planı** | Grup planı oluşturma (Radar planından ya da boş) | M | GRP-01 | trips |
| | Davet linki (süreli, iptal edilebilir) | M | GRP-02 | trips |
| | Hesapsız misafir katılımı (plana bağlı oturum) | M | GRP-03 | identity, trips |
| | RSVP (Geliyorum / Belki / Gelemiyorum) | M | GRP-04 | trips |
| | Üye kısıtları (çıkış noktası, menzil, bütçe, his) ve grup radarı | M | GRP-05 | trips, radar |
| | Tarih oylaması | M | GRP-06 | trips |
| | Plan/yer oylaması | M | GRP-07 | trips |
| | Karar kilidi ve yeniden açma | M | GRP-08 | trips |
| | Kişi başı maliyet tahmini (ünite/kapasite hesabıyla) | M | GRP-09 | trips |
| | Ortak program (gün/saat) | M | GRP-10 | trips |
| | "Kim ne getiriyor" listesi | S | GRP-11 | trips |
| | WhatsApp paylaşım kartı (Open Graph görseli) | M | GRP-12 | trips |
| | Takvime ekle (.ics) | S | GRP-13 | trips |
| | Rol yönetimi (ortak organizatör, üye çıkarma, sahiplik devri) | M | GRP-14 | trips |
| | Hava bozulunca B planı ve grup oylaması | S | GRP-15 | trips, radar |
| | Rezervasyon durumu, kapora ve ücretsiz iptal günü | S | GRP-16 | trips |
| | Grup içi sohbet | W | — | (WhatsApp'ta kalır) |
| **Masraf defteri** | Harcama ekleme (eşit, paylı ya da tutar bazlı bölüşüm; alt küme) | M | LED-01 | ledger |
| | Borç durumu ve hesaplaşma önerisi (en az transfer) | M | LED-02 | ledger |
| | "Ödendi" işareti ve alıcı onayı | M | LED-03 | ledger |
| | IBAN paylaşımı (isteğe bağlı, yalnız grup üyelerine) | S | LED-04 | ledger |
| | Dışa aktarma (CSV) | C | LED-05 | ledger |
| | Birden fazla ödeyen | S | LED-06 | ledger |
| | Uygulamasız üyenin borç bağlantısı | S | LED-07 | ledger |
| | Fiş fotoğrafı | W | — | — |
| | Çoklu para birimi | W | — | — |
| **Hesap ve gizlilik** | E-posta ile tek kullanımlık kod (OTP) girişi | M | ACC-01 | identity |
| | Apple ve Google ile giriş | S | ACC-02 | identity |
| | Kapalı beta davet kodu ve bekleme listesi | M | ACC-03 | identity |
| | Misafiri hesaba yükseltme | M | ACC-04 | identity |
| | Hesap silme ve veri saklama | M | ACC-05 | identity |
| | Aydınlatma metni, çerez tercihleri, iletişim izni (İYS) | M | ACC-06 | identity |
| | Veri dışa aktarma (KVKK ilgili kişi talebi) | S | ACC-07 | identity |
| **AI** | Doğal dil girdisini yapılandırılmış aramaya çevirme | S | AI-01 | assistant |
| | Plan anlatımı (yalnız araç çıktılarından) | S | AI-02 | assistant |
| | AI kapalıyken tam işlev (form) | M | AI-03 | assistant |
| | AI ile grup kararı özeti | C | AI-04 | assistant |
| | Sohbetle rezervasyon | W | — | — |
| **Bildirimler** | Uygulama içi bildirim | M | NOT-01 | notifications |
| | E-posta (işlem iletileri) | M | NOT-02 | notifications |
| | Mobil push | S | NOT-03 | notifications |
| | SMS | W | — | — |
| **Admin / back-office** | Tesis, ünite, aktivite ve yeme-içme veri girişi | M | ADM-01 | backoffice, catalog |
| | Belge doğrulama iş akışı (dört göz) | M | ADM-02 | backoffice |
| | Fotoğraf yükleme (karantina, hak kaydı) | M | ADM-03 | media |
| | Tazelik panosu ve yeniden doğrulama görevleri | M | ADM-04 | backoffice |
| | Dış bağlantı ve affiliate yönetimi | M | ADM-05 | outbound |
| | Bildirim/şikâyet kuyruğu ve 24 saat kaldırma | M | ADM-06 | backoffice |
| | Rol yönetimi, MFA, denetim kaydı | M | ADM-07 | identity, audit |
| | Destek görünümü (maskeli kullanıcı verisi) | S | ADM-08 | backoffice |
| | Özellik bayrakları ve AI bütçe ayarları | M | ADM-09 | platform |
| | Tesis işletmecisi self-serve paneli | W (faz 2) | — | — |
| **Platform** | Analitik (rızaya bağlı) | M | PLT-01 | platform |
| | Public API ve geliştirici portalı | W | — | İL-12 |
| | Çoklu dil (İngilizce) | C | PLT-02 | web/mobil |

**Kesin olarak MVP dışı (W) ve gerekçesi:**

| Özellik | Gerekçe |
| --- | --- |
| Ödeme toplama, emanet, grup ödemesi | 6493 izinsiz ödeme hizmeti riski (İL-03) |
| Platform içi rezervasyon ve konaklama satışı | A grubu acenta belgesi; konutlarda 7464 |
| Paket, tek toplam fiyat, plana özel indirim | Paket tur riski (İL-04) |
| Herkese açık yorum ve puan | Reklam Yönetmeliği 01.08.2026 değişikliği (İL-05) |
| Seyahat arkadaşı eşleştirme | KVKK ve güvenlik yükü; Faz 1'de TripBadi örneği |
| Fiyat karşılaştırma motoru | OTA şartları veri birleştirmeyi yasaklıyor (İL-11) |
| Belgesiz tesis listeleme | Açık yasak (İL-01) |
| Public API | Kullanıcı talimatı (İL-12) |

### Açık soru
- Apple ve Google ile giriş Should mı, Must mı? Mobil uygulama mağazası kuralları üçüncü taraf girişi varsa Apple ile girişi zorunlu tutabilir; bu araştırmada doğrulanmadı.

---

## 4. Weekend Radar

### Doğrulanmış
- Weekend Radar tanımı ve ilkesi ("motorun gücü veriden gelir; LLM niyeti yapılandırır ve sonucu anlatır"): [01-analysis.md](01-analysis.md) "Weekend Radar motoru".
- Veri kaynakları ve lisans durumu ([10-api-feasibility.md](10-api-feasibility.md) Öneri 4):
  - Hava: Open-Meteo (ticari plan gerekli; OpenWeather yedek).
  - Rotalama: kendi OSRM veya Valhalla kurulumu, Türkiye OSM extract'ı.
  - Harita: kendi vector tile'larımız ya da Mapbox.
  - Aday POI: Overture Places.
  - Doğrulama: KTB, DKMP ve OGM listeleri (elle, tekil sorgu).
- Rakiplerde menzil ✓ alan yok. Hava ✓ alan iki ürün var ve ikisi de Türkiye'de konaklama satmıyor ([20-competitors.md](20-competitors.md) §9).
- Sıralama ölçütlerinin gösterilmesi zorunlu (Reklam Yönetmeliği md. 28/A; [12-legal.md](12-legal.md) Yönetici özeti 4).

### Varsayım
- Open-Meteo tahmin ufku ve güvenilirlik eğrisi Faz 0'da doğrulanmadı. Aşağıdaki "0–7 gün tam ağırlık, 8–16 gün azaltılmış" kuralı bir tasarım varsayımı; [42-ai-architecture.md](42-ai-architecture.md) ve [40-architecture.md](40-architecture.md) bunu parametre olarak ele alır.
- Pilot başlangıcında iki bölgede yaklaşık 60–120 yayımlanabilir (belgeli) konaklama, 15–30 aktivite ve 20–40 yeme-içme noktası toplanabilir. Bu bir hedef; arz ölçümü yapılmadı.

### Öneri

#### 4.1 Girdiler ve doğrulama kuralları

| Girdi | Biçim | Kural | Varsayılan |
| --- | --- | --- | --- |
| **Zaman penceresi** | Başlangıç ve bitiş tarih-saati (Europe/Istanbul) ya da hazır seçim: "Bu hafta sonu", "Gelecek hafta sonu", "Bayram" | Başlangıç ≥ şimdi; başlangıç ≤ bugün + 60 gün; süre 4 saat (günübirlik) ile 3 gece arası | Bu hafta sonu, Cumartesi 09:00 – Pazar 19:00 |
| **Çıkış noktası** | Haritada pin, ilçe/mahalle seçimi ya da cihaz konumu | Koordinat sunucuda yaklaşık 1 km'lik ızgaraya yuvarlanır (İL-10). Türkiye sınırları içinde olmalı. Ham koordinat saklanmaz. | Kayıtlı varsayılan çıkış noktası (varsa) |
| **Menzil** | Tek yön sürüş süresi tavanı (dakika) | 30–240 dakika, 15 dakika adımla | 120 dakika |
| **Ulaşım** | Araç | MVP'de yalnız özel araç | Araç |
| **Kişi sayısı** | Yetişkin + çocuk + evcil hayvan (var/yok, sayı, boyut: küçük/orta/büyük) | Yetişkin 1–20, çocuk 0–10; toplam ≤ 20 | 2 yetişkin |
| **Bütçe** | Kişi başı toplam üst sınır (TL), opsiyonel; "sıkı" ya da "esnek" | 0–100.000 TL. Sıkı ise sert filtre, esnekse skor bileşeni. | Boş (bütçe yok) |
| **Konaklama** | Günübirlik / 1–3 gece; tür tercihi (bungalov, kamp alanı, glamping, otel/pansiyon) | Çoklu seçim | Fark etmez |
| **His** | Etiket seçimi (≤ 8) + serbest metin (≤ 500 karakter, AI açıksa) | Etiketler kapalı sözlükten (Ek A.5). Her etiket "şart" ya da "tercih" olarak işaretlenebilir. | Yok |

#### 4.2 Aday üretimi ve sert filtreler

Sıra önemli. Ucuz filtreler önce, rotalama sonra uygulanır.

1. **Yayın filtresi:** Yalnız `status = published` olan tesisler. Konaklamada ayrıca `license.verification_status = verified` ve belge geçerli (İL-01). Bu filtre sorgu katmanında ve veritabanı görünümünde iki kez uygulanır (AZ-02).
2. **Kaba coğrafi filtre:** Çıkış noktasından kuş uçuşu mesafe ≤ menzil (dk) × 1,6 km (gevşek üst sınır), PostGIS ile.
3. **Sezon ve açıklık:** Tesis ya da ünite, zaman penceresinin tamamında açık olmalı (`season` kayıtları). Bilinmiyorsa aday kalır, "açıklık doğrulanmadı" uyarısıyla.
4. **Kapasite:** Konaklamada ünite kapasiteleri toplamı ≥ kişi sayısı. Grup planında ayrıca ünite kombinasyonu hesaplanır (§6, GRP-09).
5. **Sert his kısıtları:** "Şart" işaretli etiketler (ör. `evcil_hayvan_kabul`). Evcil hayvan boyutu ve sayısı tesis politikasıyla karşılaştırılır (ör. "en fazla 1 köpek, 15 kg altı").
6. **Sürüş süresi:** Kalan adaylar için çıkış noktasından tek yön sürüş süresi matrisi (geo modülü). Süre > menzil ise aday düşer. Sonuç önbelleği: (ızgara hücresi, tesis) çifti için 7 gün.
7. **Sıkı bütçe:** Plan maliyet tahmininin alt sınırı kişi başı bütçeyi aşıyorsa aday düşer.

#### 4.3 Skorlama

Her plan adayı için 0–100 arası bir skor hesaplanır:

`skor = 100 × (0,30·his + 0,25·hava + 0,15·bütçe + 0,15·yol + 0,10·tazelik + 0,05·çeşitlilik)`

| Bileşen | Tanım | Değer aralığı |
| --- | --- | --- |
| **his** | Karşılanma oranı: tercih edilen etiketlerden tesiste/planda bulunanların oranı (\|tercih ∩ tesis\| / \|tercih\|). Jaccard kullanılmaz, çünkü çok etiketli tesisleri cezalandırır. Tesis verisinde bilinmeyen her "şart" etiketi için 0,15 ceza (alt sınır 0). Serbest metin varsa, AI açıkken anlamsal benzerlikle (pgvector) en fazla %30 ağırlıkla harmanlanır. | 0–1 |
| **hava** | Plan süresince saatlik tahminden üretilen konfor skoru: yağış olasılığı ve miktarı, sıcaklık konforu (aktivite tipine göre), rüzgâr (kamp ve su sporları için ağır), fırtına/yıldırım kodu sert ceza. 0–7 gün tam ağırlık; 8–16 gün ağırlık yarıya iner ve "düşük güven" etiketi çıkar; ufuk dışında bileşen nötr (0,5) ve "hava henüz bilinmiyor" yazar. | 0–1 |
| **bütçe** | Esnek bütçede tahmini kişi başı maliyetin bütçeye oranı: ≤ 0,8 → 1; 0,8–1,2 doğrusal azalır; > 1,2 → 0. Bütçe yoksa 0,5. | 0–1 |
| **yol** | Kısa yol süresi tercih edilir: 1 − (süre / menzil)^1,5. Grup radarında önce üye bazında yol_i = 1 − (t_i / menzil_i)^1,5 hesaplanır; grup değeri 0,5 · min(yol_i) + 0,5 · ortalama(yol_i). Sert filtre t_i ≤ menzil_i olduğu için değer her zaman 0–1 aralığındadır. | 0–1 |
| **tazelik** | Belge, fiyat ve açıklık doğrulamalarının yaşı. Tazelik SLA'sı içindeyse 1; SLA'yı aşan her alan için ceza (Ek A.6). | 0–1 |
| **çeşitlilik** | Sonuç listesinde aynı bölgeden ya da aynı tesis tipinden art arda gelmeyi azaltan yeniden sıralama bonusu. | 0–1 |

- Ağırlıklar admin panelinden, sürüm numarasıyla değiştirilebilir (ADM-09). Her arama sonucu, kullanılan `ranking_version` değerini kaydeder.
- **Ücretli etki yok.** Hiçbir ticari anlaşma skoru değiştiremez (İL-06). Affiliate komisyonu olan bileşen skora girmez.
- **Kişiselleştirme MVP'de yok.** Aynı girdiler aynı sırayı üretir (deterministik; eşitlikte tesis kimliğiyle sıralama). Bu, sıralama şeffaflığını ve test edilebilirliği kolaylaştırır.

#### 4.4 Hazır plan bileşimi

Bir "hazır plan" (API'de `PlanSuggestion`) şu bileşenlerden oluşur:

| Bileşen | Kural |
| --- | --- |
| Konaklama | Günübirlik değilse 1 tesis ve kişi sayısına yeten ünite kombinasyonu. En ucuz kombinasyon ile en az ünite kombinasyonu ayrı gösterilir. |
| Aktivite | 0–3 aktivite; konaklamadan ≤ 30 dk sürüş; hava skoru düşükse iç mekân alternatifleri öne çıkar. Affiliate aktivite (Viator vb.) yalnız ayrı "dış bağlantı" kartında (İL-11). |
| Yeme-içme | 1–3 öneri; konaklamadan ≤ 20 dk; köpek ve vejetaryen gibi his etiketleri uygulanır. |
| Yol | Çıkış → konaklama sürüş süresi; dönüş için aynı süre varsayılır. Yakıt ve köprü/otoyol maliyeti MVP'de tahmin edilmez ("yol masrafı dahil değil" notu). |
| Zaman çizelgesi | Varış, aktiviteler ve yemek için önerilen saatler; hava durumuna göre (ör. yağış öğleden sonra ise yürüyüş sabaha). |
| Maliyet | Bileşen bazında **aralık** (min–max), kişi başı ve toplam. Her fiyatın gözlem tarihi ve kaynağı (tesisle görüşme, tesis sitesi, partner sitesi). Üst bilgi: "Tahmini; rezervasyon her sağlayıcıyla ayrı yapılır." (İL-04) |

- Sonuç sayısı: varsayılan 8, en az 3 (varsa), en fazla 20.
- Aynı tesis bir sonuç listesinde en fazla bir kez görünür. Aynı alt bölgeden art arda en fazla 2 plan gelir.

#### 4.5 Sıralama açıklaması (şeffaflık)

- Her sonuç sayfasında sabit bir "Nasıl sıralıyoruz?" bağlantısı. Bileşenler ve ağırlıklar düz Türkçeyle anlatılır.
- Her plan kartında en çok katkı veren 2–3 neden: "Göl kenarı ve köpek kabul ediyor (his)", "Cumartesi açık ve 19°C (hava)", "1 sa 35 dk (yol)".
- Bir plan elendiyse ve kullanıcı o tesisi arıyorsa (ör. tesis sayfasından gelindiyse) neden elendiği gösterilir: "Menzil dışında (2 sa 40 dk)", "Köpek kabul etmiyor".

#### 4.6 Hava

- Kaynak: Open-Meteo ticari plan (birincil), OpenWeather (yedek). Saatlik tahmin, yaklaşık 0,1°'lik ızgara hücresinde önbelleğe alınır; tazelik 3 saat.
- Gösterim: günlük özet (min/max sıcaklık, yağış olasılığı ve miktarı, rüzgâr), aktivite saatleri için saatlik detay.
- Uyarılar: kuvvetli yağış, kuvvetli rüzgâr ve fırtına kodlarında plan kartında uyarı. Altında "Resmî meteorolojik uyarı değildir; MGM uyarılarını kontrol et." notu (MGM'nin açık API'si yok; [10-api-feasibility.md](10-api-feasibility.md)).
- Hava servisi çalışmıyorsa arama yine sonuç döner: hava bileşeni nötr olur ve "hava verisi şu an alınamıyor" yazar (ARC-05, EXC-01: kritik olmayan bağımlılıkta kontrollü bozulma).

#### 4.7 Boş ve sınır durumları

| Durum | Davranış |
| --- | --- |
| Hiç aday yok | En az bir gevşetme önerisi: "Menzili 150 dk'ya çıkar (+12 plan)", "Köpek şartını tercihe çevir (+5)", "Tarihi Pazar–Pazartesi yap". Öneri sayıları gerçek sorguyla hesaplanır. |
| Çıkış noktası pilot bölgelere çok uzak | "Şu an yalnız Sapanca–Kartepe ve İğneada'da doğrulanmış veri var" mesajı ve bölge listesi. |
| Hava ufku dışı | Hava bileşeni nötr; "Tahmin X gün önce netleşir" bilgisi. |
| Rotalama servisi yok | Kuş uçuşu mesafeden türetilmiş, açıkça "yaklaşık" etiketli süre; sert filtre gevşer (×1,2) ve uyarı gösterilir. |
| Veri tazeliği düşük | Kartta "Fiyat 52 gün önce doğrulandı" gibi açık etiket; fiyat 90 günü geçtiyse fiyat gösterilmez. |

#### 4.8 Kullanıcı hikâyeleri

**RAD-01 — Dört girdiyle arama (M)**
Ziyaretçi ya da kullanıcı olarak zaman, çıkış noktası/menzil, kişi/bütçe ve his girerek arama yapmak istiyorum; böylece "nereye" diye düşünmeden seçenek görürüm.
- AC1: Form, 4.1'deki varsayılanlarla dolu açılır. Yalnızca "Ara" ile 8 plan dönebilir (veri varsa).
- AC2: Geçersiz girdi (bitiş < başlangıç, menzil 300 dk, 25 kişi) sunucuda şema doğrulamasıyla reddedilir. Yanıt `422` problem+json ve alan bazında hata. İstemci doğrulaması tek savunma değildir (INP-01).
- AC3: Kapalı betada giriş yapmamış ziyaretçi aramayı kullanabilir, ama sonuç sayısı 5 ile sınırlı ve hız sınırı daha sıkıdır (RES-01). Bu ayar bayrakla tamamen kapatılabilir.

**RAD-02 — Çıkış noktası (M)**
Kullanıcı olarak çıkış noktamı haritadan, ilçe adından ya da cihaz konumundan seçmek istiyorum.
- AC1: Cihaz konumu izni yalnız butona basınca istenir; reddedilirse ilçe seçimi açılır.
- AC2: Sunucu koordinatı yaklaşık 1 km ızgaraya yuvarlar. Arama kaydında yalnız ızgara hücresi kimliği saklanır (İL-10). Yanıt, yuvarlanmış noktayı döner.
- AC3: Kayıtlı kullanıcı en fazla 3 "kayıtlı çıkış noktası" tutabilir (ör. Ev, İş); bunlar da yuvarlanmış saklanır.

**RAD-03 — Bütçe ve kişi (M)**
- AC1: Kişi başı bütçe "sıkı" ise maliyet alt sınırı bütçeyi aşan planlar listelenmez. "Esnek" ise listelenir ama bütçe bileşeni düşer ve kartta "Bütçenin %15 üstünde" yazar.
- AC2: Evcil hayvan "var" seçilirse sayı ve boyut zorunlu alan olur.

**RAD-04 — His etiketleri (M)**
- AC1: Etiketler kapalı sözlükten gelir (Ek A.5); her biri "şart" ya da "tercih".
- AC2: "Şart" etiketi tesis verisinde **bilinmiyorsa** tesis elenmez, ama kartta "Köpek politikası doğrulanmadı" uyarısı çıkar ve skor cezası uygulanır.

**RAD-05 — Sürüş süresi filtresi (M)**
- AC1: Sürüş süresi menzili aşan hiçbir plan listelenmez. Test: menzil 90 dk iken 95 dk'lık tesis görünmez.
- AC2: Süre, rotalama servisinin araç profiliyle hesaplanır. Trafik verisi MVP'de yok; kartta "trafiksiz tahmini süre" yazar.

**RAD-06 — Hava skoru ve uyarı (M)**
- AC1: 0–7 gün içindeki planlarda hava bileşeni tam ağırlıkla uygulanır; 8–16 gün içindekilerde yarı ağırlıkla ve "düşük güven" etiketiyle.
- AC2: Tahminde fırtına kodu varsa plan listede kalır, ama skoru en az 40 puan düşer ve kırmızı uyarı gösterilir.
- AC3: Hava servisi hata verirse arama yine 200 döner ve yanıtta `weatherStatus = unavailable` alanı bulunur. `weatherStatus` değerleri: `available` (taze tahmin), `stale` (≤ 12 saat önceki tahmin; kartta tahmin zamanı gösterilir), `partial` (gezinin bir kısmı ufuk içinde), `out_of_range` (tamamı 16 günlük ufkun dışında; nötr), `unavailable` (servis yok; nötr).

**RAD-07 — Hazır plan kartı (M)**
- AC1: Her kart şunları gösterir: konaklama adı ve türü, belge no, yol süresi, hava özeti, kişi başı tahmini aralık, en çok 3 neden, doğrulama tarihi.
- AC2: Hiçbir kartta "paket", "her şey dahil", "en ucuz" kelimeleri geçmez (içerik testi; İL-04, İL-07).

**RAD-08 — "Neden bu sırada?" (M)**
- AC1: Kartta bileşen katkıları (his, hava, bütçe, yol, tazelik) gösterilir. Toplam, karttaki skorla tutarlı olmalı (test).
- AC2: "Nasıl sıralıyoruz?" sayfası, `ranking_version` ile eşleşen ağırlıkları gösterir.

**RAD-09 — Gevşetme önerileri (M)**
- AC1: Sonuç 0 ise en az 1, en fazla 3 öneri. Her öneri, uygulandığında dönecek plan sayısını gösterir. Sayı gerçek sorguyla hesaplanır, tahmin edilmez.

**RAD-10 — Harita (S)**
- AC1: Planlar haritada pin olarak; çıkış noktasının menzil sınırı (isokron) yarı saydam alan olarak gösterilir.
- AC2: Altlık haritada OSM atfı görünür ([10-api-feasibility.md](10-api-feasibility.md) B; ODbL atıf yükümlülüğü).
- AC3 (25.12.2026): Menzil alanını yalnız aramayı hesabıyla yapan kişi görür. Alan çıkış noktasını ele verir; misafirin ve grubun haritasında yalnız yerler çizilir. Rota servisi yoksa alan kuş uçuşu bir dairedir ve ekranda yaklaşık olduğu yazar.

**RAD-11 — Kayıtlı arama (C)** (25.12.2026)
- AC1: Kullanıcı kendi aramasını adıyla saklar; en çok 20 kayıt. Sorgu sunucudaki aramadan kopyalanır, çıkış noktası yaklaşık hücredir (İL-10).
- AC2: Tarihi geçmiş kayıt, haftanın aynı günlerine kaydırılarak yeniden aranabilir; arama kendiliğinden çalışmaz.
- AC3: Son aramalar 30 gün görünür. Kayıtlar yalnız sahibine açıktır, veri dökümünde yer alır, hesapla birlikte silinir. Panel yalnız toplam sayıyı görür.

**RAD-12 — Sürpriz yap (C)** (25.12.2026)
- AC1: Aramanın kendi sonuçları içinden skoru 70 ve üstü bir planı rastgele seçer; yeni plan üretmez. Gösterilen plan bir daha gelmez.

**WX-03 — Gökyüzü, hava kalitesi ve deniz (C)** (25.12.2026)
- AC1: Gün batımı, karanlık ve ay evresi sunucuda hesaplanır; sağlayıcıya bağlı değildir. Yıldız gözlemi uygunluğu bulut, ay ve karanlıktan çıkar.
- AC2: Hava kalitesi ve polen yalnız sağlayıcının verdiği günler için gösterilir; deniz yalnız deniz kenarındaki tesiste. Veri yoksa bölüm boş kalır, değer uydurulmaz. Sağlık önerisi verilmez.

**AI-05 — Rezervasyon mesajından taslak (C)** (25.12.2026)
- AC1: Yapıştırılan Türkçe mesajdan giriş, çıkış, kişi, tutar, kapora ve son günler okunur; her alanın metindeki dayanağı gösterilir. Bulunamayan alan boş kalır.
- AC2: Hiçbir şey kendiliğinden kaydedilmez. Metin saklanmaz, loglanmaz ve dil modeline gitmez. Ekran görüntüsü ve PDF okuma bu sürümde yok.

**AI-06 — Tesis soru-cevabı (C)** (25.12.2026)
- AC1: Yanıt yalnız doğrulanmış tesis alanlarından gelir; kaynağı ve doğrulama tarihi yazılır. Metin üretilmez.
- AC2: Kayıtta olmayan bilgiye "bilmiyoruz" denir ve tesise sorulması önerilir. "Yok" yalnız öyle doğrulanmışsa söylenir.
- AC3: Soru metni ve soran kişi tutulmaz. Panel (A-20) konu başına sayıyı ve hangi tesiste neyin eksik olduğunu gösterir.

**RAD-13 — Uzun hafta sonu ve bayram takvimi (S)** (25.12.2026)
- AC1: Resmî tatiller, dinî bayramlar ve idari izinler tek takvimde durur; panelden (A-24) girilir, düzeltilir ve iptal edilir. Her satırın kaynağı yazılır. Dinî bayram tarihi hesaplanmaz: Diyanet takviminden elle girilir; girilmemiş yıl panelde uyarı olarak görünür.
- AC2: Uzun hafta sonu takvimden hesaplanır: içinde resmî tatil olan ve en az üç tam gün süren dönem. Tek bir iş günü izinle uzuyorsa o gün ayrıca söylenir. Yalnız cumartesi ya da pazara denk gelen tatil öneri üretmez.
- AC3: Bayram gecesi için tesisin bayram fiyatı kullanılır; yoksa hafta sonu fiyatı. Hangi geceye hangi fiyatın yazıldığı kararla değişmez.
- AC4: Yazıyla aramada "23 Nisan", "Ramazan Bayramı" gibi adlar takvimdeki tarihe çevrilir. Takvimde olmayan tatil tahmin edilmez; tarih sorulur.
- Uzun hafta sonu için pazarlama bildirimi gönderilmez: onay ve İYS kaydı ister (§8) **[HUKUK-UZMAN]**.

**WX-02 — Doğa uyarıları (S)** (25.12.2026)
- AC1: Orman yasağı, yangın riski, korunan alan ve kapalı yol uyarıları panelden (A-25) ilçe, gün, seviye ve kaynakla girilir. Kaynağı ve son günü olmayan uyarı kaydedilmez; son gün geçince uyarı kendiliğinden kalkar.
- AC2: Depremler EMSC'den yarım saatte bir otomatik gelir (M4,5 ve üstü). Büyüklüğe göre merkezin 50, 100 ya da 200 km çevresindeki tesislerde görünür. Panelden kaldırılan deprem yeniden açılmaz. Büyüklük eşikleri ve yarıçaplar ürün varsayımıdır; hasar tahmini değildir.
- AC3: Uyarı tesis sayfasında, Radar planında ve günleri çakışan kilitli planda kaynağıyla görünür. Radar planı elemez, uyarır.
- AC4: Seviyesi "Uyarı" ya da "Önemli" ise, girişine en çok 7 gün kalan ve günleri çakışan kilitli planın üyelerine karar ve uyarı başına bir kez bildirim ve e-posta gider.
- AC5: Yangın riski için otomatik kaynak yoktur: EFFIS nokta sorgusu değer döndürmüyor (25.12.2026 denendi). Değer uydurulmaz; uyarı elle girilir. AFAD verisi ticari kullanım için izin ister **[HUKUK-UZMAN]**, kullanılmaz.

### Açık soru
- Skor ağırlıkları (0,30 / 0,25 / 0,15 / 0,15 / 0,10 / 0,05) ilk tahmin. Kapalı betada tıklama ve oylama verisiyle ayarlanmalı. Değişiklik politikası: sürümlü ve kayıtlı.
- Rotalama motoru OSRM mi, Valhalla mı? İsokron gösterimi Valhalla'da yerleşik; seçim [40-architecture.md](40-architecture.md)'de.
- Toplu taşıma (YHT, otobüs) ile menzil faz 2'de mi?

---

## 5. Tesis ve plan detayı

### Doğrulanmış
- Tatilsepeti ve Enuygun tesis sayfalarında belge no gösteriliyor; yerli kamp dizinleri göstermiyor ([20-competitors.md](20-competitors.md) §4–§5).
- Tesis tanıtımında belge no zorunlu; Bakanlık uyarısından sonra 24 saat içinde kaldırılmayan ilan için ceza var ([12-legal.md](12-legal.md) Risk matrisi).
- Google Places verisi tesis kataloğunun kaynağı olamaz: yalnız `place_id` süresiz saklanabiliyor ([10-api-feasibility.md](10-api-feasibility.md) Yönetici özeti).

### Varsayım
- Tesislerin çoğu fiyatı telefonla ya da WhatsApp'tan veriyor. Fiyat gözlemleri bu yüzden "tesisle görüşme" kaynaklı ve tarihli tutulmalı.

### Öneri

**PLC-01 — Tesis kartı (M)**
- AC1: Konaklama kartında belge türü (ör. "Turizm İşletmesi Belgesi", "Basit Konaklama Belgesi", "Kiralık Konut İzin Belgesi"), belge no, doğrulama tarihi ve "KTB kayıtlarından doğrulandı" ibaresi zorunlu. Bu alanlardan biri yoksa kart render edilmez; sunucu tesisi yayından düşürür (İL-01).
- AC2: Özellikler yapılandırılmış alanlardan gelir: kapasite, ünite tipleri, evcil hayvan politikası (sayı/kilo/ek ücret), göl veya deniz mesafesi, şömine, jakuzi, mutfak, otopark, elektrik (kamp), duş/WC (kamp), çocuk uygunluğu, erişilebilirlik.
- AC3: Fotoğraflar yalnız kullanım hakkı kaydı olan medyadan (ADM-03).

**PLC-02 — Fiyat gösterimi (M)**
- AC1: Fiyat ünite ve gece bazında, aralık olarak (hafta içi/hafta sonu, sezon). Her fiyat gözleminin tarihi ve kaynağı yanında.
- AC2: Fiyat gözlemi 45 günden eskiyse "Fiyat güncel olmayabilir", 90 günden eskiyse fiyat gizlenir ve "Fiyatı tesisten sor" yazar.
- AC3: Kişi başı fiyat, ünite fiyatının ünite kapasitesine bölünmesiyle **türetilir** ve "kişi başı (tahmini)" olarak etiketlenir.

**PLC-03 — İletişim ve yönlendirme (M)**
- AC1: Tesisin kendi kanalları gösterilir: WhatsApp (hazır mesaj şablonuyla: tarih, kişi, evcil hayvan), telefon, web sitesi, Instagram.
- AC2: WhatsApp hazır mesajında kullanıcının adı ya da iletişim bilgisi yer almaz; yalnız tarih, kişi sayısı ve evcil hayvan bilgisi.
- AC3: Her dış tıklama `outbound_click` olarak kaydedilir (anonim ya da kullanıcıya bağlı, rıza durumuna göre). Yönlendirme yalnız katalogda kayıtlı hedeflere yapılır; açık yönlendirme yok (EXT-01).

**PLC-04 — "Bu bilgi yanlış" (M)**
- AC1: Her kartta bildirim düğmesi; neden listesi (fiyat, kapalı, belge, iletişim, fotoğraf, diğer) ve ≤ 1.000 karakter açıklama.
- AC2: Bildirim admin kuyruğuna düşer (ADM-06). "Belge" nedenli bildirim yüksek öncelikli. Aynı kullanıcıdan aynı tesise günde 3'ten fazla bildirim kabul edilmez (RES-01).

**PLC-05 — Plan detayı (M)**
- AC1: Zaman çizelgesi, yol süresi, saatlik hava, bileşen maliyetleri ve her bileşenin "nasıl rezerve edilir" bilgisi (tesisin kanalı ya da partner sitesi).
- AC2: Sayfanın altında sabit beyan: "Bu plan bir öneridir. Konaklama ve aktiviteler ayrı sağlayıcılarla ayrı sözleşmelerle rezerve edilir; [marka] rezervasyon ya da ödeme almaz."
- AC3: "Grupla planla" düğmesi bu planı başlangıç adayı yaparak grup planı açar (GRP-01).

**PLC-06 — Plan paylaşım linki (S)**
- AC1: Grup açmadan planın salt okunur linki paylaşılabilir. Link kişisel veri içermez (çıkış noktası dahil değil).

### Açık soru
- Belge türleri ve KTB veri tabanında elle sorgulama yöntemi: Bakanlık sorgu ekranının kullanım koşulları, otomatik sorguya izin veriyor mu? Elle tekil sorgu varsayıldı. **[HUKUK-UZMAN]**
- Kiralık konutlarda (7464) izin belgesinin gösterim biçimi nasıl olmalı? **[HUKUK-UZMAN]**

---

## 6. Grup planı

### Doğrulanmış
- Oylama yapan ürünler (WhatsApp, Airbnb wishlist, Partiful) masraf tutmuyor; masraf tutanlar oylama yapmıyor. Troupe (keşif + oylama + yönlendirme) ayakta değil ([20-competitors.md](20-competitors.md) §3).
- WhatsApp anketi en fazla 12 seçenek alıyor. Etkinlik kartında dışarıdan davet yok, düzenleyici tek, yeni üye eski etkinliği görmüyor ([20-competitors.md](20-competitors.md) §3.5).
- Partiful'un uygulama indirmeden açılan davet linki modeli, KVKK açısından da önerilen yol: organizatör linki kendi kanalından paylaşır ([12-legal.md](12-legal.md) §8 Öneri).
- Davet token'ları kullanıcıya, amaca, süreye ve tekil kimliğe bağlanmalı; tekrar ve paralel kullanım test edilmeli (red-team AUT-03).

### Varsayım
- 12 kişilik bir grupta herkes hesap açmaz. Misafir katılımı olmadan oylamaya katılım düşük kalır.
- Grubun çıkış noktaları farklı olabilir (Kadıköy, Beşiktaş, Ataşehir). Grup radarı bu farkı hesaba katmalı.

### Öneri

#### 6.1 Akış özeti

1. Organizatör bir Radar planından "Grupla planla"ya basar ya da boş bir grup planı açar.
2. Grup planına ad verir (ör. "İğneada kampı – Mayıs"), tarih seçeneklerini ve plan adaylarını ekler.
3. Davet linkini üretir ve kendi WhatsApp grubuna yapıştırır. Link, plan adı ve tarih aralığını gösteren bir Open Graph kartıyla açılır.
4. Katılımcı linke tıklar ve web'de açar. Adını yazarak misafir olarak katılır (e-posta isteğe bağlı) ya da giriş yapar.
5. Katılımcı RSVP verir, kendi kısıtlarını girer (çıkış ilçesi, menzil, bütçe, evcil hayvan) ve tarih ile plan oylamalarına katılır.
6. Organizatör sonuçları görür ve kararı kilitler. Herkes kararı, kişi başı tahmini maliyeti ve rezervasyonun kimde olduğunu görür.
7. Ortak program ve "kim ne getiriyor" listesi doldurulur.
8. Gezi sırasında ve sonrasında harcamalar masraf defterine girilir; hesaplaşma önerisiyle borçlar kapatılır.

#### 6.2 Roller ve izin matrisi

| İşlem | Organizatör | Ortak organizatör | Üye (kayıtlı) | Misafir |
| --- | --- | --- | --- | --- |
| Planı görüntüleme | ✓ | ✓ | ✓ | ✓ (yalnız bu plan) |
| Plan adı, açıklama, tarih aralığı düzenleme | ✓ | ✓ | ✗ | ✗ |
| Davet linki üretme, iptal, yenileme | ✓ | ✓ | ✗ | ✗ |
| Üye çıkarma | ✓ | ✓ (organizatör hariç) | ✗ | ✗ |
| Rol verme / alma | ✓ | ✗ | ✗ | ✗ |
| Sahipliği devretme | ✓ | ✗ | ✗ | ✗ |
| RSVP ve kendi kısıtlarını girme | ✓ | ✓ | ✓ | ✓ |
| Oylama seçeneği ekleme | ✓ | ✓ | Ayar açıksa | Ayar açıksa |
| Oy verme | ✓ | ✓ | ✓ | ✓ |
| Oylamayı kapatma, kararı kilitleme, kilidi açma | ✓ | ✓ | ✗ | ✗ |
| Program öğesi ekleme/düzenleme | ✓ | ✓ | ✓ | ✓ |
| Başkasının program öğesini silme | ✓ | ✓ | ✗ | ✗ |
| Harcama ekleme | ✓ | ✓ | ✓ | ✓ |
| Kendi harcamasını düzenleme/silme | ✓ | ✓ | ✓ | ✓ |
| Başkasının harcamasını düzenleme/silme | ✓ | ✓ | ✗ | ✗ |
| IBAN paylaşma | ✓ | ✓ | ✓ | ✗ (önce hesaba yükseltme) |
| Planı silme | ✓ | ✗ | ✗ | ✗ |

- Kurallar sunucuda nesne + rol + durum birlikte kontrol edilerek uygulanır (AZ-01). Örneğin `decided` durumunda oylama seçeneği eklenemez; `cancelled` durumunda harcama eklenemez.
- Her sorgu `trip_id` kapsamıyla çalışır. Misafir oturumu başka bir planın kimliğini denediğinde `404` döner, `403` değil (varlık sızdırmama; AZ-04).

#### 6.3 Durum makinesi

`draft → planning → decided → completed → archived`, ayrıca `draft | planning | decided → cancelled`.

| Geçiş | Kim | Koşul | Yan etki |
| --- | --- | --- | --- |
| draft → planning | Organizatör | İlk davet linki üretildi ya da "Davet etmeye başla" | Davet linki aktif |
| planning → decided | Organizatör, ortak organizatör | Tarih ve plan seçilmiş (oylama sonucu ya da elle) | Açık oylamalar kapanır; kişi başı maliyetin "karar anı" anlık görüntüsü kaydedilir ("güncel" tahmin RSVP'ye göre değişmeye devam eder); üyelere bildirim |
| decided → planning | Organizatör, ortak organizatör | Gerekçe zorunlu (≤ 280 karakter) | Kararın eski sürümü saklanır; üyelere bildirim |
| decided → completed | Sistem | Bitiş tarihinin 23:59'u (Europe/Istanbul) + 24 saat geçti | Masraf defteri hatırlatması |
| completed → archived | Sistem ya da organizatör | Tamamlanmadan 90 gün sonra ya da elle | Plan salt okunur; masraf defteri salt okunur |
| * → cancelled | Organizatör | — | Davetler kapanır; masraf defteri salt okunur kalır |

- Geçişler tek transaction'da, `version` alanıyla iyimser kilitle yapılır (BUS-01, BUS-02). Aynı anda iki "karar kilitle" isteği gelirse biri `409` alır.

#### 6.4 Kullanıcı hikâyeleri

**GRP-01 — Grup planı oluşturma (M)**
Organizatör olarak bir Radar planından ya da boş bir şablondan grup planı açmak istiyorum.
- AC1: Radar planından açıldığında plan, ilk plan adayı ve ilk tarih seçeneği olarak eklenir; Radar girdileri organizatörün kısıtları olarak kopyalanır.
- AC2: Plan adı 3–80 karakter. Açıklama ≤ 1.000 karakter; HTML kabul edilmez, düz metin olarak render edilir (WEB-01).
- AC3: Bir kullanıcının aynı anda en fazla 20 aktif (`draft`, `planning`, `decided`) grup planı olabilir (RES-01).

**GRP-02 — Davet linki (M)**
- AC1: Link biçimi `https://<alan>/j/<token>`. Token en az 128 bit rastgele; veritabanında yalnız hash'i saklanır (AUT-03).
- AC2: Varsayılan geçerlilik 14 gün, en fazla 60 gün; isteğe bağlı kullanım sınırı (ör. 15 katılım). Organizatör linki iptal edebilir ve yenisini üretebilir; iptal edilen link anında geçersiz olur.
- AC3: Link yalnızca "bu plana katılma" amacına bağlıdır. Hesap girişi, şifre sıfırlama ya da başka plan için kullanılamaz (amaç ayrımı).
- AC4: Plan en fazla 30 üye kabul eder (organizatör dahil). Sınır dolunca link "Plan dolu" gösterir.
- AC5: Linkin Open Graph kartı yalnız plan adı, tarih aralığı ve bölge adını gösterir. Üye adları ve sayısı gösterilmez.
- AC6: İptal edilmiş, süresi dolmuş ya da hiç var olmamış link aynı yanıtı verir: `404` ve "Bu davet geçerli değil; organizatörden yeni link isteyin." (varlık sızdırmama).

**GRP-03 — Misafir katılımı (M)**
Katılımcı olarak uygulama indirmeden ve hesap açmadan plana katılmak istiyorum.
- AC1: Misafir yalnız görünen ad (2–40 karakter) girer; e-posta isteğe bağlı. Aydınlatma metni katılım ekranında, ilk iletişimde gösterilir (12-legal §8).
- AC2: Katılımla misafire **yalnız bu plana bağlı** bir oturum verilir: web'de HttpOnly, Secure, host-sınırlı çerez; ömür 30 gün, kullanıldıkça uzar (SES-01).
- AC3: Misafir oturumu başka bir planın verisine erişemez; yetki her istekte `trip_id` + `member_id` ile kontrol edilir (AZ-01).
- AC4: Misafir aynı cihazdan linke tekrar tıklarsa yeni üye oluşmaz; mevcut üyeliğe döner. Farklı cihazda "Ben zaten katıldım" seçeneği e-posta doğrulamasıyla çalışır (e-posta verdiyse).
- AC5: Kötüye kullanım sınırı: aynı IP ya da cihazdan aynı plana saatte 10'dan fazla katılım denemesi reddedilir (RES-01, AUT-02).

**GRP-04 — RSVP (M)**
- AC1: Seçenekler: Geliyorum / Belki / Gelemiyorum. İsteğe bağlı: "+ evcil hayvan", "araçla geliyorum (koltuk sayısı)".
- AC2: RSVP değişikliği "güncel" kişi başı maliyet tahminini anında yeniden hesaplar; "karar anı" tahmini değişmez (GRP-09 AC7).
- AC3 (S): Karar kilitlendikten sonra, seçilen tarihe "Olabilir" ya da "Uygun değil" oyu vermiş üyelerden RSVP teyidi istenir.
- AC4 (S): Araç koltuk sayıları plan sayfasında "araç ve boş koltuk özeti" olarak gösterilir. Araç eşleştirme MVP'de yok.

**GRP-05 — Üye kısıtları ve grup radarı (M)**
Üye olarak kendi çıkış ilçemi, en fazla ne kadar yol yapabileceğimi ve bütçemi girmek istiyorum; böylece önerilen yerler herkese uyar.
- AC1: Kısıtlar: çıkış noktası (ilçe ya da yuvarlanmış konum), menzil (30–240 dk), kişi başı bütçe (opsiyonel), evcil hayvan, "şart" etiketleri.
- AC2: Grup üyeleri birbirinin kısıtlarını yalnızca **ilçe adı ve menzil** düzeyinde görür. Koordinat ve bütçe tutarı organizatöre de gösterilmez; yalnız "bütçe kısıtı var" bilgisi görünür (veri minimizasyonu).
- AC3: Grup radarı, RSVP'si "Geliyorum" ya da "Belki" olan üyelerin kısıtlarıyla çalışır:
  - Sert filtre: her üyenin kendi menzili.
  - Yol bileşeni: üye bazında hesaplanan yol skorlarının en düşüğü (adalet) ile ortalamasının ortalaması (§4.3).
  - Bütçe: en düşük bütçe sınırı esas alınır.
  - His: etiket oylarının ağırlıklı toplamı.
- AC4: Hiçbir aday herkese uymuyorsa, çoğunluğa uyan en iyi 3 aday "X kişi için menzil dışında" uyarısıyla gösterilir.
- AC5: Zaman penceresi: grup radarı tarih oylamasında önde olan seçenekle çalışır; organizatör başka bir seçenek işaretlediyse onunla. Hiç tarih seçeneği yoksa planın tarih aralığı kullanılır.
- AC6: Kısıt girmeyen üyeler sert filtreye katılmaz; ekranda "X kişi kısıt girmedi" yazar. Organizatörün kısıtları her zaman dahildir.
- AC7: Bir üye bile bütçesini "sıkı" işaretlediyse grup bütçesi sıkı ve en düşük bütçe sınırıyla uygulanır. Bütçe kontrolünde, grubun konaklama türü tercihine uyan en ucuz ünite kombinasyonu kullanılır.

**GRP-06 — Tarih oylaması (M)**
- AC1: Organizatör 1–10 tarih seçeneği ekler (her biri başlangıç–bitiş aralığı).
- AC2: Her üye her seçeneğe üç düzeyli oy verir: "Uygun", "Olabilir", "Uygun değil". Oy değiştirilebilir. Her üyenin her seçenekte tek oyu vardır (veritabanında tekillik kısıtı; BUS-02).
- AC3: Sonuç sıralaması: önce "Uygun değil" sayısı az olan, sonra "Uygun" sayısı çok olan. Eşitlikte erken tarih.
- AC4: Oylama son tarih alabilir. Son tarih gelince sistem oylamayı kapatır ve organizatöre bildirir.
- AC5: Oylar plan üyelerine isimli görünür (grup içi şeffaflık). Organizatör "anonim oylama" seçeneğini açabilir; bu durumda sonuçlar yalnız toplam olarak görünür ve sunucu da oy veren–seçenek eşleşmesini API'de döndürmez (API-02).

**GRP-07 — Plan/yer oylaması (M)**
- AC1: Seçenekler Radar planlarından ya da tek tek tesislerden eklenir; en fazla 8 seçenek.
- AC2: Her seçenek kartında kişi başı tahmini maliyet (grubun RSVP sayısıyla), en uzun yol süresi, seçili tarihler için hava özeti ve belge no görünür.
- AC3: Oy türü: her üye en fazla 3 seçeneği sıralı işaretler (1. tercih 3 puan, 2. tercih 2, 3. tercih 1). Sonuç puan toplamıyla sıralanır.
- AC4: Tarih değişirse hava ve fiyat bilgileri yeniden hesaplanır. Oylar korunur, ama "Bilgiler değişti" rozeti çıkar.
- AC5: Seçenek eklenirken üyelerin sert kısıtlarıyla çelişen seçenekte uyarı gösterilir (ör. "Köpek kabul etmiyor: 1 üye"). Ekleme engellenmez.

**GRP-08 — Karar kilidi (M)**
- AC1: Organizatör tarih ve plan seçeneğini (oylama kazananı ya da başka bir seçenek) seçip "Kararı kilitle"ye basar. Kazanandan farklı seçim yapılırsa gerekçe istenir ve üyelere gösterilir.
- AC2: Kilitlenince grup kartında şunlar görünür: karar, kişi başı tahmini maliyet ve "Rezervasyonu kim yapıyor?" alanı (bir üye atanır). Platform rezervasyon yapmaz (PLC-05 beyanı).
- AC3: Kilitlemeden sonra tesis yayından kalkarsa (belge sorunu ya da kapanma), plan üyelerine yalnız salt okunur bir "karar anı özeti" kalır: tesis adı ve ilçe. Belge no, iletişim düğmeleri, fotoğraf, harita pini ve paylaşım kartı gösterilmez. "Tesis artık listelenmiyor" uyarısı çıkar ve organizatöre bildirim gider. Tesis yeniden yayına girerse organizatöre tekrar bildirim gider. Kapalı bir gruba bu özetin gösterilmesinin "tanıtım" sayılıp sayılmadığı **[HUKUK-UZMAN]**.

**GRP-09 — Kişi başı maliyet tahmini (M)**
- AC1: Katılımcı sayısı N, "Geliyorum" diyenlerden hesaplanır; "Belki"ler ayrı bir senaryo olarak gösterilir ("Belki'ler de gelirse kişi başı X TL").
- AC2: Konaklama: N kişiyi barındıran ünite kombinasyonları hesaplanır. Kombinasyonlar grubun konaklama türü tercihine (seçilen planın ünite tipleri ya da kısıtlardaki türler) uyar. İki seçenek gösterilir: en düşük toplam maliyet ve en az ünite. Organizatör kombinasyonu elle değiştirebilir. N, seçili kombinasyonun kapasitesini aşarsa yeni öneri hesaplanır ve organizatöre uyarı gösterilir.
- AC3: Ortak kalemler (konaklama ve ortak manuel kalemler) N kişiye bölünür: `ortak pay = (Σ ünite_gecelik × gece + Σ ortak_manuel) / N`. Kişiye özel kalemler yalnız ilgili kişilere yüklenir: aktivite ücreti o aktiviteye katılanlara (katılımcı sayısını organizatör girer, varsayılan N), evcil hayvan ücreti hayvan sahibine. Ekranda "ortak pay" ve "kişiye özel" ayrı gösterilir. Aralık, fiyat gözlemlerinin min ve max değerlerinden hesaplanır; alt sınır aşağı, üst sınır yukarı yuvarlanır.
- AC3b: Yeme-içme tahmini formüle dahil değildir; istenirse manuel kalem olarak eklenir.
- AC4: Manuel kalemler (ör. yakıt, market) organizatör tarafından eklenebilir ve "tahmini" olarak işaretlenir. Bu kalemler masraf defterine otomatik aktarılmaz; harcamalar gerçekleşince girilir.
- AC5: Tutarlar kuruş cinsinden tam sayı olarak hesaplanır; gösterimde TL'ye yuvarlanır (Ek A.7).
- AC6: Ekranda sabit uyarı: "Tahmini tutardır; fiyatı tesisle teyit et."
- AC7: İki görünüm vardır: **güncel** (RSVP, kombinasyon ve manuel kalemler değiştikçe yeniden hesaplanır) ve **karar anı** (karar kilitlendiği andaki anlık görüntü; değişmez). Karar sonrası ikisi farklıysa ekranda yan yana gösterilir.

**GRP-10 — Ortak program (M)**
- AC1: Öğe alanları: gün, başlangıç saati (opsiyonel), başlık (≤ 80), not (≤ 500, düz metin), bağlı tesis ya da aktivite (opsiyonel), sorumlu üye (opsiyonel).
- AC2: Karar kilitlenince seçilen planın zaman çizelgesi programa taslak olarak aktarılabilir.
- AC3: Eşzamanlı düzenlemede son yazan kazanır, ama öğe `version` ile korunur: eski sürüme yazma `409` döner ve istemci güncel hali gösterir (BUS-02).

**GRP-11 — "Kim ne getiriyor" (S)**
- AC1: Liste öğesi: ad, adet, üstlenen üye, tamamlandı işareti. Kamp şablonu (çadır, mat, tüp, ocak, su…) isteğe bağlı eklenir.

**GRP-12 — WhatsApp paylaşım kartı (M)**
- AC1: Davet linki ve karar sayfası için sunucu tarafında üretilen Open Graph görseli: plan adı, bölge, tarih ve (karar varsa) tesis adı. Kişisel veri yok.
- AC2: Görsel üretimi kullanıcı girdisini (plan adı) kaçış uygulanmış metin olarak çizer. Uzunluk sınırı aşılırsa kırpılır.

**GRP-13 — Takvime ekle (S)**
- AC1: Karar sonrası `.ics` dosyası; konum alanında tesis adı ve ilçe. Üyelerin adları dosyada yer almaz.

**GRP-14 — Rol ve üyelik yönetimi (M)**
- AC1: Organizatör, ortak organizatör atayabilir (en fazla 3).
- AC2: Organizatör planı terk etmek isterse önce sahipliği bir kayıtlı üyeye devretmesi gerekir. Misafire devredilemez.
- AC3: Çıkarılan üyenin oturumu o plan için anında geçersiz olur (SES-04). Oyları silinir; harcamaları defterde "Ayrılan üye" adıyla kalır ve borç hesabı bozulmaz.

**GRP-15 — Hava bozulunca B planı (S)** (25.12.2026)
- AC1: Kararı kilitli planda organizatörler, plan günlerinde neyin bozulduğunu görür: hava (rüzgâr en az 50 km/sa ya da yağış olasılığı en az %70), doğa uyarısı ya da tesisin yayından kalkması.
- AC2: Sistem en çok üç yer önerir: aynı günler, karardaki tesise en çok 200 km, havası ve doğa uyarısı uygun, kapasitesi yeten, açık konaklama. Uygun yer yoksa liste boştur; uydurulmaz.
- AC3: Organizatör tek adımda oylama açar: karar yeniden açılır, aynı günler için eski tesis ve seçilen yerler oylanır. Kazanan kendiliğinden kilitlenmez, karar yine kişinindir. Son tarih verilmezse 24 saattir.
- AC4: Hiçbir şey bozulmadıysa gerekçe zorunludur. Gezi günü başladıysa B planı oylaması açılmaz.
- AC5: Üyelere tek bildirim gider ve nedenini söyler. Grup eski planı yeniden seçerse rezervasyonun durumu (ödenen kapora dahil) kaybolmaz.

**GRP-16 — Rezervasyon durumu ve son günler (S)** (25.12.2026)
- AC1: Karar kilitlenince tesisin kuralından kaporanın son günü ve ücretsiz iptalin son günü hesaplanır ve planda görünür. Tesis kuralını yazmadıysa gün boş kalır, uydurulmaz.
- AC2: Organizatörler ve rezervasyon sorumlusu günleri düzeltir ve durumu işaretler: yapılmadı, kapora ödendi, kesinleşti. Diğer üyeler yalnız görür.
- AC3: Son güne en çok iki gün kala rezervasyon sorumlusuna, sorumlu yoksa organizatörlere bir kez hatırlatma gider. Kapora ödendiyse kapora hatırlatması gitmez. Gün düzeltilirse yeni gün için yeniden hatırlatılır.
- AC4: Platform rezervasyon yapmaz ve para almaz; durum üyelerin beyanıdır (PLC-05, 12-legal).

#### 6.5 Sınır durumları

| Durum | Davranış |
| --- | --- |
| Organizatör hesabını siler | Plan ortak organizatöre, o yoksa en eski kayıtlı üyeye devredilir. Kayıtlı üye yoksa plan 30 gün sonra silinir; üyelere bildirim. |
| Misafir sonradan hesap açar | Misafir üyeliği, e-posta doğrulamasından sonra hesaba bağlanır. Oylar, harcamalar ve program öğeleri korunur (ACC-04). |
| Aynı kişi iki kez katılır (iki cihaz) | Birleştirme, birleştirilecek misafirin onayıyla yapılır: organizatör önerir ve misafir cihazlarından birinde onaylar, ya da misafir e-posta doğrulamasıyla kendisi yapar. Kaynak üyenin oturumları iptal edilir; diğer cihaz kısa ömürlü bir bağlama koduyla hedef üyeye bağlanabilir. Harcama ve oylar tek üyeye taşınır; çakışan oyda daha yeni olan kalır. |
| Link WhatsApp dışında yayılır (herkese açık paylaşım) | Organizatör linki iptal eder; mevcut üyeler etkilenmez. Kullanım sınırı ve süre bu riski sınırlar. |
| Plan tarihi geçmiş ama karar yok | 7 gün sonra organizatöre "Planı iptal et ya da tarih ekle" hatırlatması. |
| Alacaklı üye hesabını siler | IBAN silinir, üye "Silinmiş üye" olur. Açık transferler için diğer üyelere "Hesaplaşmayı kendi aranızda yapın" uyarısı gösterilir. Hesap silme ekranı, aktif planlarda açık alacağı ya da borcu olan kullanıcıyı önceden uyarır. |
| Gelemeyeceğini bildiren üye | Üstlendiği liste öğeleri ve dahil olduğu harcama bölüşümleri için organizatöre uyarı gösterilir. |

### Açık soru
- Davet edilen ve plana katılmayan kişilerin verisi tutuluyor mu? MVP'de tutulmuyor (davet kişiye değil linke bağlı). Katılan misafirin verisi için hukuki sebep ne? **[HUKUK-UZMAN]** (12-legal §8)
- 30 üye sınırı yeterli mi? Kalabalık kamp grupları (Barış, PR-4) için 50 gerekebilir.

---

## 7. Masraf defteri

### Doğrulanmış
- Para hareketi olmayan masraf kaydı düşük riskli. Platformun ödeme emri başlatması ya da hesap bilgisi hizmeti vermesi lisans gerektirir. "Cüzdan", "bakiye" gibi ifadeler md. 28(2)'deki "izlenim yaratma" riski taşır ([12-legal.md](12-legal.md) §7).
- Splitwise ve Tricount'un ödeme özellikleri Türkiye'de yok. Payla "kayıt + IBAN" modelinde. Splitwise API'si ticari kullanıma kapalı ([20-competitors.md](20-competitors.md) §3.1, §3.6).

### Varsayım
- Grubun çoğu hesaplaşmayı IBAN ile banka uygulamasından yapıyor. Ölçülmedi.

### Öneri

**LED-01 — Harcama ekleme (M)**
- AC1: Alanlar: ödeyen üye, tutar (TRY; 0,01–1.000.000 TL), açıklama (≤ 120), kategori (konaklama, yemek, market, yakıt, aktivite, ulaşım, diğer), tarih, bölüşüm tipi ve bölüşüme dahil üyeler.
- AC2: Bölüşüm tipleri:
  - **Eşit:** Seçili üyeler arasında eşit.
  - **Paylı:** Her üyeye pay (ör. 2:1:1).
  - **Tutar:** Her üyeye kuruş cinsinden tutar; toplam, harcama tutarına eşit olmalı. Eşit değilse `422`.
- AC3: Yuvarlama: Kuruş kalanı, bölüşümdeki üyelere sabit sırayla (üye kimliğine göre) birer kuruş dağıtılır. Aynı girdi her zaman aynı sonucu verir (test).
- AC4: Harcama ekleme isteği `Idempotency-Key` başlığı ister. Aynı anahtarla tekrar gelen istek yeni kayıt açmaz, ilk yanıtı döner (BUS-02; Ek A.8).
- AC5: Düzenleme ve silme kayıt altına alınır (kim, ne zaman, önceki değer). Silme yumuşak silmedir; defter geçmişinde "silindi" olarak görünür. Düzenleme ve silme, bölüşüme dahil üyelere uygulama içi bildirimle duyurulur.
- AC6: Paylı bölüşümde her üyenin taban payı `⌊tutar × pay / Σpay⌋` kuruştur; kalan kuruşlar AC3'teki kurala göre dağıtılır.
- AC7 (S): Aynı gün, aynı tutar ve aynı kategoride ikinci bir harcama girilirse "Olası mükerrer kayıt" uyarısı gösterilir; kayıt engellenmez.

**LED-02 — Borç durumu ve hesaplaşma önerisi (M)**
- AC1: Her üyenin net durumu: ödediği − payına düşen. Toplam net sıfıra eşit olmalı (değişmez kural; test).
- AC2: Hesaplaşma önerisi, transfer sayısını en aza indiren açgözlü eşleştirme algoritmasıyla hesaplanır; en fazla N−1 transfer. Tutarlar kuruş hassasiyetinde kalır (TL'ye yuvarlama "toplam net = 0" değişmezini bozar). İkincil ölçüt (C): kişi başına düşen en fazla transfer sayısını azaltmak.
- AC3: Arayüz dili: "Borç durumu", "Hesaplaşma", "X, Y'ye 450 TL gönderecek". "Bakiye", "cüzdan", "öde" düğmesi yok (İL-03).

**LED-03 — "Gönderdim / Aldım" işareti (M)**
- AC1: Borçlu "Gönderdim" işaretler. Alacaklı "Aldım" ile onaylar ya da "Almadım" ile itiraz eder. Onaylanan transfer borç durumundan düşer.
- AC2: Platform transferi doğrulamaz. Arayüzde "Transfer kendi bankan üzerinden yapılır; [marka] para tutmaz ve aktarmaz." yazar.
- AC3: İtiraz edilen transferi borçlu yeniden "Gönderdim" işaretleyebilir. Borçlu, alacaklı onaylamadan önce işaretini geri alabilir (`cancelled`). "Gönderdim", "Aldım", "Almadım" ve yeniden işaretleme istekleri `Idempotency-Key` ister.
- AC4: Arşivlemede açık (`marked_sent` ya da `disputed`) transfer varsa organizatöre uyarı gösterilir; arşiv engellenmez.

**LED-04 — IBAN paylaşımı (S)**
- AC1: Kayıtlı kullanıcı kendi IBAN'ını isteğe bağlı olarak profiline ekler. TR IBAN biçimi ve mod-97 kontrol basamağıyla doğrulanır.
- AC2: IBAN, uygulama düzeyinde şifrelenmiş olarak saklanır (KEY-02). Yalnız o kullanıcıya borcu olan plan üyelerine, hesaplaşma ekranında ve "kopyala" düğmesiyle gösterilir. Listelerde maskelenir (TR** **** … son 4 hane).
- AC3: Kullanıcı IBAN'ı silebilir; silme anında tüm planlarda görünmez olur.
- AC4: Platform banka uygulamasında ödeme başlatan bir derin bağlantı kullanmaz. Yalnız kopyalama vardır. **[HUKUK-UZMAN]** (12-legal §7, md. 12(1)(f))
- AC5: IBAN, LLM'e ve analitiğe hiçbir zaman gönderilmez; loglarda maskelenir (LOG-02).

**LED-05 — CSV dışa aktarma (C)**
- AC1: Yalnız organizatör; dosya tek kullanımlık, 15 dakika geçerli, imzalı bir bağlantıyla indirilir (DAT-02, FIL-04). IBAN içermez.

**LED-06 — Birden fazla ödeyen (S)** (25.12.2026)
- AC1: Bir harcamayı birden fazla üye ödeyebilir; her ödeyenin tutarı girilir. Toplam, harcama tutarına eşit değilse `422`. Tek ödeyenli giriş değişmez.
- AC2: Borç durumunda her üyenin ödediği, kendi girdiği tutardır. Toplam net yine sıfırdır (LED-02 AC1).
- AC3: Tek ödeyenli harcamada tutar değişince ödenen de değişir; birden fazla ödeyende yeni dağılım istenir. Değişiklik kaydı, birleştirme, CSV ve veri kopyası ödeyenleri taşır.

**LED-07 — Uygulamasız üyenin borç bağlantısı (S)** (25.12.2026)
- AC1: Organizatörler plandaki her üye için, diğer üyeler kendileri ve kendilerine borçlu üye için süreli bir bağlantı açar. Bağlantı 14 gün geçerlidir; üye başına en çok 5 açık bağlantı olur. Platform bağlantıyı kimseye göndermez.
- AC2: Bağlantı yalnız o üyenin o plandaki borç durumunu gösterir: net durum, kime ne göndereceği, kendi transferleri. IBAN, iletişim bilgisi ve başkasının borcu görünmez.
- AC3: Bağlantıdan üye adına "Gönderdim", "Aldım", "Almadım" ve geri alma yapılır; LED-03 kuralları aynıdır. Bağlantıyı açanın gönderdiği transfer o bağlantıdan onaylanamaz: bağlantı onun elinden de geçtiği için borçlu kendi borcunu kapatabilirdi.
- AC4: Kapatılan, süresi geçen, üyesi ya da açanı plandan ayrılan bağlantı çalışmaz; neden söylenmez. Yönetici özelliği panelden kapatabilir.
- Plana katılmamış kişi için ad girilerek "sanal üye" açılmaz: davet edilmemiş kişinin verisi tutulmaz (§6 açık sorusu) **[HUKUK-UZMAN]**.

### Açık soru
- Kullanıcının kendi IBAN'ını paylaşması ve bunu gösteren bir arayüz 6493 açısından tamamen risksiz mi? **[HUKUK-UZMAN]**
- Çoklu para birimi (yurt dışı faz) ne zaman gerekir?

---

## 8. Hesap, kimlik ve gizlilik

### Doğrulanmış
- KVKK: aydınlatma ilk iletişimde yapılmalı. Aydınlatma ve açık rıza ayrı ayrı alınmalı. Ticari elektronik ileti önceden onay ve İYS kaydı gerektiriyor; işlem iletileri için ayrı onay gerekmiyor ([12-legal.md](12-legal.md) §8).
- Güvenlik temeli (red-team P0):
  - AUT-02: dağıtık deneme ve kilitleme istismarı.
  - AUT-03: token amaç ayrımı.
  - AUT-05: CAPTCHA'nın atomik tek kullanımı.
  - SES-01: tek ve güvenli oturum taşıma.
  - SES-02: girişte oturum yenileme.
  - SES-04: çıkışta iptal.
  - SES-05: refresh ailesi.
  - TOK-01: JWT doğrulama sözleşmesi.
  - TOK-03: OAuth/OIDC bağlama.
  - PRS-01: tek kimlik normalizasyonu.
  - MAIL-01: kanonik bağlantı üretimi.

### Varsayım
- Hedef kitle için parolasız giriş (e-posta kodu, Apple/Google) parola girişinden daha az sürtünmeli. **Değişti (Karar 30; 25.12.2026, G-69):** sahip klasik e-posta ve şifre girişini de istedi. Şifre isteğe bağlı ikinci yoldur, kod her hesapta açık kalır; parola kontrolleri (PWD-01, 03, 04) artık son kullanıcı için de geçerli.

### Öneri

**ACC-01 — E-posta koduyla giriş (M)**
- AC1: Kullanıcı e-posta girer; 6 haneli, 10 dakika geçerli, tek kullanımlık kod gönderilir. Kod hash'lenmiş saklanır ve kullanıldığı anda tüketilir (AUT-03).
- AC2: Deneme sınırı: kod başına 5 yanlış deneme; e-posta başına saatte 5, IP başına saatte 20 kod talebi. Eşik aşılırsa CAPTCHA istenir. CAPTCHA token'ı atomik olarak tek kullanımlıktır (AUT-02, AUT-05).
- AC3: E-posta adresi tek bir kurala göre normalize edilir: küçük harf ve Unicode NFKC. Aynı adresin farklı yazımları tek hesaba gider (PRS-01).
- AC4: "Bu e-postayla hesap var mı?" sorusuna yanıt sızdırılmaz: kod talebi her zaman aynı yanıtı döner.
- AC5: E-postadaki bağlantılar sabit, onaylı bir origin'den üretilir; istekteki `Host` başlığı kullanılmaz (MAIL-01).

**ACC-02 — Apple ve Google ile giriş (S)**
- AC1: OIDC yetkilendirme kodu akışı, PKCE, `state` ve `nonce` ile (TOK-03). Kimlik eşleştirme `iss + sub` üzerinden yapılır; doğrulanmamış e-posta ile mevcut hesaba otomatik bağlanma yok.

**ACC-03 — Kapalı beta: davet kodu ve bekleme listesi (M)**
- AC1: Yeni hesap açmak için geçerli bir beta davet kodu gerekir. Kodlar admin panelinde üretilir; tek ya da çok kullanımlık, kullanım sınırı ve son tarihle.
- AC2: Bir grup planına davet linkiyle katılan misafir, hesaba yükselirken davet kodu istenmez. Grup daveti beta davetinin yerine geçer; bu, büyüme döngüsünü korur. Bayrakla kapatılabilir.
- AC3: Bekleme listesi formu yalnız e-posta ve isteğe bağlı şehir alır. Pazarlama iletisi onayı ayrı bir kutucuktur ve varsayılan olarak işaretsizdir (İYS).
- AC4: Kapalı beta süresince web sayfaları `noindex` ile yayımlanır; arama motorlarına açık sayfa yoktur. Açık betaya geçişte bu kaldırılır (§14).

**ACC-04 — Misafiri hesaba yükseltme (M)**
- AC1: Misafir e-posta koduyla doğrulanınca misafir üyeliği yeni ya da mevcut hesaba bağlanır. Bağlanma tek transaction'da yapılır; aynı misafir kaydı iki hesaba bağlanamaz (BUS-02, AZ-04).
- AC2: Yükseltme sonrası oturum kimliği yenilenir (SES-02).

**ACC-05 — Hesap silme (M)**
- AC1: Kullanıcı ayarlardan hesabını siler. 14 gün içinde giriş yaparsa silme geri alınabilir; sonra kalıcı olur.
- AC2: Silmede:
  - Profil, e-posta, IBAN, kayıtlı çıkış noktaları ve push token'ları silinir.
  - Grup planlarındaki harcamalar ve oylar, diğer üyelerin defteri bozulmasın diye "Silinmiş üye" adıyla anonimleştirilir.
  - Organizatörlük devri §6.5'e göre yapılır.
- AC3: Silme sonrası tüm oturumlar ve refresh token aileleri iptal edilir (SES-04).
- AC4: AI maliyet defteri kayıtları kullanıcıdan koparılarak (anonim kimlikle) saklanır; bütçe hesabı silmeyle sıfırlanmaz (AI-03).

**ACC-06 — Aydınlatma, çerez ve iletişim izinleri (M)**
- AC1: Aydınlatma metni kayıt, misafir katılımı ve ilk AI kullanımında gösterilir. Açık rıza gerektiren işlemler ayrı onay kutucuğuyla alınır.
- AC2: Çerez bandı: zorunlu çerezler dışındaki (analitik) çerezler yalnız rızayla yüklenir. "Reddet" ve "Kabul et" eşit görünürlükte.
- AC3: Pazarlama iletisi onayı işlem iletilerinden ayrı tutulur ve İYS'ye kaydedilir. Ret üç iş günü içinde uygulanır.

**ACC-07 — Veri dışa aktarma (S)**
- AC1: Kullanıcı verisinin (profil, planlar, harcamalar) JSON dökümü; tek kullanımlık, 24 saat geçerli, imzalı bağlantıyla (DAT-02).

**Oturum modeli (tüm hikâyeler için):**

| İstemci | Taşıma | Ömür |
| --- | --- | --- |
| Web (kayıtlı) | `__Host-` önekli, HttpOnly, Secure, SameSite=Lax çerez. Yazma isteklerinde CSRF koruması: çift gönderimli token + `Origin` kontrolü (WEB-03). | Boşta 7 gün, mutlak 30 gün |
| Web (misafir) | Aynı çerez yapısı; oturum tek plana bağlı | 30 gün, kullanıldıkça uzar |
| Mobil | Kısa ömürlü erişim token'ı (JWT, 15 dk) ve dönen refresh token. Refresh tekrar kullanılırsa bütün aile iptal edilir (SES-05). Token'lar cihazın güvenli deposunda. | Refresh 30 gün |
| Admin | Ayrı alan adı; SSO + MFA; çerez | Boşta 30 dk, mutlak 8 saat; hassas işlemde yeniden doğrulama |

- Çerez ve bearer aynı istekte birlikte gelirse istek reddedilir (`400`). İki kimliğin çakışmasına izin verilmez (SES-01).

### Açık soru
- E-posta gönderim sağlayıcısının (işlem iletileri) yurt dışında olması aktarım sayılır. Yurt içi sağlayıcı mı seçilmeli? **[HUKUK-UZMAN]**
- VERBİS kaydı gerekli mi? (12-legal §8; şirket kurulunca değerlendirilecek.)

---

## 9. AI asistan

### Doğrulanmış
- Weekend Radar ilkesi: LLM niyeti yapılandırır ve sonucu anlatır; fiyat, müsaitlik ve tesis bilgisi yalnız doğrulanmış araç çıktılarından gelir ([01-analysis.md](01-analysis.md)).
- ABD'deki bir LLM'e sürekli veri aktarımı için Kurul'un standart sözleşmesi değiştirilmeden imzalanmalı ve 5 iş günü içinde bildirilmeli. Açık rıza düzenli aktarımın dayanağı olamaz ([12-legal.md](12-legal.md) Yönetici özeti 8, §8).
- Red-team P0 kontrolleri:
  - AI-01: dolaylı prompt injection ve araç yetkisi.
  - AI-02: RAG izolasyonu ve çıktı işleme.
  - AI-03: maliyet bütçesi; her çağrının maliyeti deftere yazılmalı, fiyatı bilinmeyen modelle başlanmamalı.
- Rakiplerin AI'ı fark değil: dağıtım herkese açık ([20-competitors.md](20-competitors.md) §11).

### Varsayım
- Kullanıcıların bir kısmı formu doldurmak yerine "Kadıköy'den 2 saat, 6 kişi, göl kenarı, köpek var" yazmayı tercih eder. Ölçülmedi.

### Öneri

**AI-01 — Doğal dili aramaya çevirme (S)**
- AC1: Kullanıcı ≤ 500 karakter yazar. LLM, kanıtlı bir ara şema (`AiParseResult`; her alan için girdideki dayanak metin) üretir. `api`, bunu deterministik kurallarla Ek A.4'teki `RadarQuery` taslağına çevirir. Şema doğrulamasından geçmeyen alan taslağa giremez (INP-01; ayrıntı [42-ai-architecture.md](42-ai-architecture.md) §5).
- AC2: Yapılandırılmış yorum, düzenlenebilir "çip"ler olarak gösterilir ("Kadıköy · 2 sa · 6 kişi · köpek (şart) · göl kenarı"). Kullanıcı çipleri düzeltebilir. Arama, çipler gösterildikten sonra çalışır.
- AC3: Anlaşılamayan kısımlar ("annemin dizleri ağrıyor") yapılandırılmaz. Kullanıcıya "Bunu filtreye çeviremedim" denir. Sağlık gibi özel nitelikli veri kaydedilmez.
- AC4: LLM'e gönderilmeden önce metindeki e-posta, telefon, IBAN ve adlar maskelenir (İL-10).
- AC5: LLM yalnız salt okunur araçları çağırabilir: etiket sözlüğü, ilçe adından ızgara hücresi ve bölge listesi. Durum değiştiren hiçbir aracı yok (AI-01).

**AI-02 — Plan anlatımı (S)**
- AC1: Anlatım yalnız `PlanSuggestion` nesnesinin alanlarından üretilir. Yeni olgu eklenemez.
- AC2: LLM anlatımda rakam yazmaz; sayılar yer tutucu (slot) olarak gelir ve sunucu `PlanSuggestion` alanlarından doldurur. İkinci savunma hattı olarak çıktı doğrulayıcısı, anlatımdaki her sayıyı (TL, dakika, °C, km, belge no) kaynak alanlarla karşılaştırır. Eşleşmeyen tek bir sayı varsa anlatım atılır ve şablon metin gösterilir. Bu olay `ai.narration.rejected` olarak kaydedilir.
- AC3: Anlatımda "paket", "en ucuz", "garanti" kelimeleri ve rezervasyon vaadi geçmez (içerik filtresi).
- AC4: Çıktı her zaman düz metin olarak render edilir; HTML ya da markdown bağlantısı çalıştırılmaz (AI-02, WEB-01).

**AI-03 — AI kapalıyken tam işlev (M)**
- AC1: `ai.enabled = false` iken bütün akışlar form ve şablon metinle çalışır. Hiçbir Must hikâye AI'a bağımlı değil.
- AC2: AI servisi hata verirse ya da 4 saniyede yanıt vermezse istemci forma döner; kullanıcı hata ekranı görmez (ARC-05).
- AC3: Bütçe:
  - Kullanıcı başına günlük çağrı ve maliyet sınırı.
  - Misafir ve anonim ziyaretçi için daha düşük sınır.
  - Global günlük bütçe.
  - Her çağrının maliyeti, çağrı döner dönmez ve sonuçtan bağımsız olarak deftere yazılır. Bütçe her çağrıdan önce bu defterden kontrol edilir. Fiyat tablosunda olmayan model ile çağrı başlatılmaz (AI-03).
- AC4: Girdi ≤ 500 karakter; çıktı için `max_tokens` sınırı; zaman aşımı 10 saniye.

**AI-04 — Grup kararı özeti (C)**
- AC1: Oylama sonuçlarını iki cümlede özetler ("8 kişiden 6'sı 17–18 Mayıs'a uygun; Longoz kampı 21 puanla önde"). Üye adları LLM'e gönderilmez; yalnız sayılar gönderilir.

**Model ve sağlayıcı:**
- Sağlayıcıdan bağımsız bir arayüz kullanılır; model seçimi [42-ai-architecture.md](42-ai-architecture.md)'de.
- **Lansman ön koşulu:** KVKK aktarım çözümü. Seçenekler:
  - Standart sözleşme ve bildirim.
  - Türkiye ya da yeterlilik kararı olan bir ülkede barındırılan model.
  - Kişisel verinin hiç gönderilmemesini garanti eden maskeleme.
  
  Bu sağlanmazsa AI-01 ve AI-02 kapalı başlar. **[HUKUK-UZMAN]**

### Açık soru
- Maskeleme ve takma adlandırma, aktarımı KVKK kapsamı dışına çıkarmaya yeter mi? **[HUKUK-UZMAN]** (12-legal §8)
- Serbest metin "his" girdisinde anlamsal eşleştirme (pgvector) MVP'de gerekli mi, yoksa etiketler yeter mi?

---

## 10. Admin / back-office

### Doğrulanmış
- KTB, DKMP ve OGM verileri makine-okunur değil; doğrulama elle ve tekil sorguyla yapılmalı ([10-api-feasibility.md](10-api-feasibility.md) Yönetici özeti).
- Bakanlık uyarısından sonra 24 saat içinde kaldırılmayan her ilan için ceza var: 2026'da ilan başına 31.372 TL ([12-legal.md](12-legal.md) Risk matrisi).
- Red-team P0:
  - AUT-01: yönetici için MFA.
  - AZ-05: yönetici sınırı ve rol yaşam döngüsü.
  - BUS-01: görevler ayrılığı.
  - FIL-01: karantinalı yükleme.
  - FIL-02: ayrıştırıcı izolasyonu.
  - LOG-01: yapılandırılmış güvenlik olayı.
  - NET-02: origin erişimi.

### Varsayım
- Pilot bölgelerde veri girişi ve doğrulama yarı zamanlı 1–2 kişiyle yürütülebilir. Maliyeti [51-financials.md](51-financials.md)'de.

### Öneri

**Roller:**

| Rol | Yetki | Kısıt |
| --- | --- | --- |
| `ops_editor` | Tesis, ünite, aktivite, yeme-içme, fiyat ve sezon taslağı oluşturur ve değiştirir; fotoğraf yükler | Yayına alamaz |
| `ops_verifier` | Belge ve fiyat doğrular, taslağı yayına alır, yayından kaldırır | Kendi girdiği değişikliği onaylayamaz (dört göz; BUS-01) |
| `moderator` | Bildirim ve şikâyet kuyruğunu yönetir; acil kaldırma yapar | Veri düzenleyemez |
| `support` | Kullanıcı ve plan verisini maskeli görür; misafir birleştirme, hesap silme talebi işler | IBAN ve e-posta tam görünmez; dışa aktarma yok |
| `admin` | Rol atama, beta davet kodu, özellik bayrakları, sıralama ve AI bütçe ayarları | Kendine rol veremez; rol değişikliği ikinci bir admin onayı ister (AZ-05) |

**ADM-01 — Veri girişi (M)**
- AC1: Tesis formu Ek A.2'deki alanlarla; zorunlu alanlar eksikse "yayına gönder" kapalı.
- AC2: Kaynak alanı zorunlu: her alanın kaynağı (tesisle görüşme, tesis sitesi, yerinde ziyaret, KTB sorgusu) ve tarihi.
- AC3: OSM, Google Places ya da OTA içeriği kopyalanmaz. Aday POI listesi (Overture) yalnız "araştırılacak" ipucu olarak kullanılır ve kayda dönüşmeden önce elle doğrulanır (İL-11).

**ADM-02 — Belge doğrulama (dört göz) (M)**
- AC1: Doğrulayıcı KTB sorgu ekranında belgeyi elle sorgular ve şunları kaydeder: belge türü, belge no, tesis unvanı eşleşmesi, sorgu tarihi, kanıt (ekran görüntüsü; özel depoda, yalnız doğrulayıcı ve admin erişir).
- AC2: Belge doğrulaması 180 günde bir yenilenir. 150. günde görev açılır; 180. günü geçen konaklama otomatik olarak yayından düşer (İL-01).
- AC3: Taslağı giren kişi ile onaylayan kişi aynı olamaz. Kural API'de ve veritabanında (`approved_by <> submitted_by`) zorlanır.
- AC4: Onay, gönderim anındaki sürümü onaylar. Arada taslak değiştiyse onay `409` ile reddedilir (BUS-02).

**ADM-03 — Fotoğraf yükleme (M)**
- AC1: Yükleme önce karantina deposuna gider. Kayıtta rastgele sunucu kimliği, yükleyen, tesis, tür, boyut ve `scan_state` bulunur (FIL-01).
- AC2: Yalnız JPEG, PNG ve WebP; en fazla 15 MB. Uzantı, bildirilen MIME ve içerik imzası birlikte kontrol edilir. Görsel ayrı bir işçide yeniden kodlanır ve EXIF (konum dahil) silinir (FIL-02).
- AC3: Kullanım hakkı kaydı zorunlu: kaynak (kendi çekimimiz, tesisin yazılı izni, lisanslı) ve izin belgesi.
- AC4: Kullanıcılar MVP'de fotoğraf yükleyemez. Yükleme yüzeyi yalnız admin panelinde.

**ADM-04 — Tazelik panosu (M)**
- AC1: Ek A.6'daki SLA'lara göre yaklaşan ve geçmiş doğrulamalar listelenir: belge, fiyat, sezon/açıklık, iletişim ve fotoğraf.
- AC2: Haftalık özet e-postası: SLA dışı kayıt sayısı, bölge ve tür bazında.

**ADM-05 — Dış bağlantı yönetimi (M)**
- AC1: Dış bağlantı türleri: `direct` (tesisin kanalı) ve `affiliate` (partner). Affiliate bağlantıda partner adı, ifşa metni ve izinli alan adı zorunlu.
- AC2: Yönlendirme yalnız izinli alan adları listesine yapılır. Liste dışı hedef kaydedilemez (EXT-01).

**ADM-06 — Bildirim kuyruğu ve 24 saat kaldırma (M)**
- AC1: Kullanıcı bildirimleri ve resmi uyarılar (Bakanlık yazısı) aynı kuyrukta, önceliklendirilmiş olarak tutulur. Resmi uyarı ve "belge" nedenli bildirim en yüksek öncelikli.
- AC2: "Acil yayından kaldır" tek kişiyle yapılabilir (kaldırma güvenli yöndür; dört göz gerekmez). Yeniden yayına alma dört göz ister.
- AC3: Resmi uyarıda SLA 24 saat. Kuyrukta 12. saatte uyarı, 20. saatte admin'e alarm (LOG-01).

**ADM-07 — Rol yönetimi, MFA ve denetim kaydı (M)**
- AC1: Admin paneline yalnız VPN ya da zero-trust ağ geçidi üzerinden erişilir; internetten doğrudan erişim yok (NET-02, İL-12).
- AC2: Giriş SSO ile; MFA zorunlu ve SSO tarafında zorlanır (AUT-01). Hassas işlemlerde (rol atama, toplu kaldırma, dışa aktarma, ayar değişikliği) yeniden kimlik doğrulama istenir.
- AC3: Her admin işlemi değiştirilemez bir denetim kaydına yazılır: kim, ne zaman, hangi nesne, önceki ve sonraki değer, istek kimliği (LOG-01). Kayıtlar 2 yıl saklanır. Kişisel veri ve sırlar maskelenir (LOG-02).
- AC4: Rol değişikliği anında etkili olur; düşürülen rolün oturumu yenilenir ya da iptal edilir (SES-04, AZ-05).

**ADM-08 — Destek görünümü (S)**
- AC1: Kullanıcı ve plan verisi maskeli görünür. Maskesiz görüntüleme gerekçe ister ve denetim kaydına yazılır.

**ADM-09 — Bayraklar ve ayarlar (M)**
- AC1: Bayraklar: `ai.enabled`, `ai.narration.enabled`, `ai.summary.enabled` (AI-04, 17.12.2026'da eklendi), `radar.anonymous.enabled`, `beta.invite_required`, `trips.guest_upgrade_bypasses_invite`, `auth.password.enabled` (G-69, 25.12.2026), `web.search_index.enabled` (G-65, 25.12.2026; başlangıç kapalı).
- AC2: Ayarlar: sıralama ağırlıkları (sürümlü), AI günlük bütçe (kullanıcı ve global), hız sınırları. (25.12.2026: ağırlıklar ve hız sınırları yapıldı; AI günlük bütçesi ADM-11 ile gelir.)
- AC3: Her değişiklik sürüm, yapan kişi ve gerekçeyle kaydedilir. Bir önceki sürüme tek adımda dönülebilir.

### Açık soru
- KTB belge sorgu ekranında otomatik sorguya izin var mı? Yoksa elle sorgu, ölçeklenmede darboğaz olur. **[HUKUK-UZMAN]**
- Kanıt ekran görüntülerinin saklama süresi ne olmalı?

---

## 11. Yönlendirme, affiliate ve bildirimler

### Doğrulanmış
- Viator Basic Access onaysız ve hemen kullanılabiliyor: %8 komisyon, 30 günlük cookie. Rezervasyon Viator'da tamamlanıyor ([10-api-feasibility.md](10-api-feasibility.md) A2.1).
- Türk OTA'larında açık affiliate programı yok. Booking.com doğrudan programı kapandı ([10-api-feasibility.md](10-api-feasibility.md) Yönetici özeti).
- Affiliate ifşası ve "en ucuz" iddiası kuralları: [12-legal.md](12-legal.md) Risk matrisi ve §1.

### Varsayım
- Pilot bölgelerde affiliate gelir potansiyeli düşük: Viator ve GetYourGuide'da Sapanca'da az ürün var, İğneada'da hiç yok ([20-competitors.md](20-competitors.md) §6). Gelir modeli [51-financials.md](51-financials.md)'de.

### Öneri

**OUT-01 — Affiliate aktivite bağlantıları (S)**
- AC1: Affiliate kart, kendi tesis kartlarımızdan görsel olarak ayrıdır ve üzerinde "Partner: Viator · Bu bağlantıdan komisyon alabiliriz" yazar.
- AC2: Affiliate ürün bilgisi (başlık, fiyat) yalnız partnerin şartlarının izin verdiği ölçüde ve kendi verimizle birleştirilmeden gösterilir (İL-11). Partner içeriği LLM'e verilmez. **[HUKUK-UZMAN]** (10-api Açık soru)

**OUT-02 — Dış tıklama ölçümü (M)**
- AC1: Her dış tıklama sunucudaki `/r/{token}` uç noktasından geçer. Token, kayıtlı bir `OutboundLink` kimliğine imzalı biçimde bağlıdır. Rastgele URL parametresiyle yönlendirme yapılmaz (açık yönlendirme yok; EXT-01).
- AC2: Kayıt alanları: link, kaynak yüzey (plan kartı, tesis sayfası, grup kararı), zaman, oturum türü. Kişisel veri yok. Analitik rızası yoksa kullanıcı kimliği bağlanmaz.

**Bildirim olayları:**

| Olay | Alıcı | Uygulama içi | E-posta | Push (S) |
| --- | --- | --- | --- | --- |
| Plana yeni üye katıldı | Organizatör, ortak organizatör | ✓ | Günlük özet | ✓ |
| Oylama açıldı / son 24 saat | Oy vermemiş üyeler | ✓ | ✓ (kayıtlı üye) | ✓ |
| Karar kilitlendi / açıldı | Tüm üyeler | ✓ | ✓ | ✓ |
| Seçilen tesis yayından kalktı / yeniden yayına girdi | Organizatör, ortak organizatör | ✓ | ✓ | ✓ |
| Harcama eklendi / düzenlendi / silindi | Bölüşüme dahil üyeler | ✓ | Günlük özet | — |
| "Gönderdim" işaretlendi | Alacaklı | ✓ | — | ✓ |
| "Aldım" / "Almadım" | Borçlu | ✓ | — | ✓ |
| Tarih geldi, hava uyarısı | Tüm üyeler | ✓ | ✓ (e-posta veren misafir dahil) | ✓ |
| Seçilen tarihe RSVP teyidi isteği | "Olabilir" ya da "Uygun değil" oyu vermiş üyeler | ✓ | ✓ | ✓ |
| Kayıt birleştirme önerisi (GRP-14; 25.12.2026) | Birleştirilecek iki kayıt (öneren hariç) | ✓ | ✓ | ✓ |
| Giriş kodu | Kullanıcı | — | ✓ | — |
| Şifre belirlendi, değişti ya da kaldırıldı (G-69; 25.12.2026) | Hesap sahibi | — | ✓ | — |
| Pazarlama | Yalnız onay verenler | — | ✓ (İYS) | — |

- Bütün e-postalar işlem iletisidir, pazarlama içeriği taşımaz. SMS yok. Misafirler yalnız uygulama içinde ve e-posta verdiyse e-postayla bilgilendirilir (İL-09). Tabloda "kayıtlı üye" yazan satırlar dahil, e-posta adresini doğrulamış misafir kayıtlı üyeyle aynı e-postaları alır.
- Hava uyarısı, başlangıç tarihinden 3 gün önce başlayan günlük kontrolle tetiklenir. Başlangıç eşikleri (değerler ürün varsayımıdır, betada ayarlanır): rüzgâr ≥ 50 km/sa, günlük yağış olasılığı ≥ %70 ya da resmi meteorolojik uyarı varsa (kaynak doğrulanırsa). Eşikler admin ayarıdır.

### Açık soru
- Affiliate aktivite kartlarında Viator içeriğinin hangi alanları gösterilebilir? Viator şartları ayrıntılı okunmalı.

---

## 12. İşlevsel olmayan gereksinimler

### Doğrulanmış
- Red-team kataloğunda ilk güvenli yayın öncesi temel bariyer sayılan 68 P0 kontrol var (ARC, INP, BUS, WEB, API, FIL, AUT, SES, AZ, TOK, KEY, NET, OPS, DAT, LOG, EXT, RES, PWD, PRS, MAIL, EXC, AI). Kaynak: `<red-team kopyası>`, `redteam controls --priority P0`, erişim: 11.12.2026.
- KVKK aktarım, aydınlatma ve İYS yükümlülükleri: [12-legal.md](12-legal.md) §8.

### Varsayım
- Kapalı beta trafiği düşük olacak (binlerle ölçülen aylık aktif kullanıcı). Kapasite hedefleri bu varsayıma göre; mimari 10 kat büyümeyi yeniden tasarım gerektirmeden kaldırmalı.

### Öneri

| Kod | Alan | Gereksinim |
| --- | --- | --- |
| NFR-01 | Performans | Radar araması p95 ≤ 2,0 sn (sıcak önbellek), ≤ 4,0 sn (soğuk). Tesis sayfası sunucu yanıtı p95 ≤ 500 ms. Grup planı sayfası p95 ≤ 800 ms. AI ayrıştırma p95 ≤ 3 sn. Anlatımda doğrulanmış ilk cümle ≤ 2 sn (doğrulanmamış token istemciye gönderilmez). |
| NFR-02 | Kapasite | Tasarım hedefi: tepe 20 Radar araması/sn, 200 eşzamanlı grup oturumu. Yatay ölçeklenebilir durumsuz API. |
| NFR-03 | Erişilebilirlik (uptime) | Kapalı betada aylık %99,5. RPO 15 dk, RTO 4 saat. Kritik olmayan bağımlılıklarda (hava, AI, rotalama) kontrollü bozulma (§4.6, §9). |
| NFR-04 | Güvenlik | Yayın öncesi 68 P0 kontrolün her biri "Geçti" ya da gerekçeli "Uygulanmaz" durumunda ve kanıtlı. Eşleme [40-architecture.md](40-architecture.md)'de. Kanıtsız "Geçti" yok. |
| NFR-05 | Dışarıya kapalılık | Public API yok. Üretimde `/docs`, `/swagger`, `/openapi.json` gibi rotalar **hiç kayıtlı değil** (yalnız gizlenmiş değil). CORS yalnız kendi origin'lerimize açık. Origin sunucular yalnız CDN/WAF üzerinden erişilebilir (NET-02). Admin, AI servisi, veritabanı ve kuyruk internetten erişilemez (NET-04). |
| NFR-06 | API sözleşmesi | OpenAPI 3.1 belgesi tek doğruluk kaynağı (design-first). CI'da gerçek rotalar spec ile karşılaştırılır; spec'te olmayan rota build'i düşürür (API-01). Sürüm URL'de (`/v1`). Hatalar RFC 9457 `application/problem+json`. |
| NFR-07 | Swagger erişimi | Yerelde açık. Test/staging'de yalnız SSO + VPN arkasında. Üretimde kapalı ve rota olarak yok. Spec, iç geliştirici portalında (SSO arkasında) yayımlanır. |
| NFR-08 | Gizlilik ve KVKK | Aydınlatma, ayrı açık rıza, çerez rızası, İYS. Konum yuvarlama. LLM'e giden metinde maskeleme. IBAN uygulama düzeyinde şifreli. Silme ve dışa aktarma hakları (ACC-05, ACC-07). |
| NFR-09 | Veri yerleşimi | Birincil veritabanı ve yedekler Türkiye'de barındırılır; yurt dışı aktarım yalnız gerekli işleyenlere (e-posta, LLM, hata izleme) ve sözleşmeyle. **[HUKUK-UZMAN]** |
| NFR-10 | Veri saklama | Radar arama kaydı 30 gün. Dış tıklama 13 ay (anonim). Grup planı tamamlanmadan 24 ay sonra silinir (30 gün önce organizatöre bildirim). Misafir verisi plan silinince silinir. AI maliyet defteri 24 ay (anonim). Denetim kaydı 2 yıl. Yedekler 35 gün. **[HUKUK-UZMAN]** |
| NFR-11 | Erişilebilirlik (a11y) | WCAG 2.2 AA. Klavye ile tam kullanım; ekran okuyucu etiketleri; renk kontrastı. Oylama ve harita için metin alternatifi. |
| NFR-12 | Yerelleştirme | tr-TR; TRY; 24 saat biçimi; Europe/Istanbul. Metinler çeviri dosyalarında (İngilizce Could). |
| NFR-13 | İstemciler | Web: güncel Chrome, Safari, Firefox, Edge (son 2 ana sürüm). Mobil: Expo ile iOS ve Android. Misafir akışı yalnız web'de tam çalışmalı. |
| NFR-14 | Gözlemlenebilirlik | OpenTelemetry ile iz, metrik ve log. Her istekte `requestId`. Güvenlik olayları yapılandırılmış (LOG-01). Log'larda sır ve kişisel veri yok (LOG-02). SLO panoları ve alarm. |
| NFR-15 | Maliyet kontrolü | AI için kullanıcı başına ve global günlük bütçe (AI-03). Rotalama ve harita kendi barındırmamızda. Hava çağrıları ızgara önbelleğiyle (3 saat). |
| NFR-16 | Test edilebilirlik | Sıralama deterministik (§4.3). Masraf hesapları özellik tabanlı testlerle (toplam net = 0). Yetki matrisi (§6.2) her uç için olumlu ve olumsuz testle. |

### Açık soru
- Barındırma sağlayıcısı (Türkiye'de bölgesi olan bir bulut ya da yerel sağlayıcı) [40-architecture.md](40-architecture.md)'de seçilecek; NFR-09'un hukuken zorunlu olup olmadığı **[HUKUK-UZMAN]**.

---

## 13. Başarı ölçütleri

### Doğrulanmış
- KAYAK, örneklenen AI konuşmalarının %30'unun esnek ya da açık uçlu olduğunu söylüyor [3P-bülten]. Layla, kullanıcıların %40'ının planlamaya destinasyon belirtmeden başladığını söylüyor [3P] ([20-competitors.md](20-competitors.md) §13). Bu rakamlar Türkiye için değil; hedef koymak için kullanılmadı.

### Varsayım
- Aşağıdaki hedefler sektör kıyaslamasına değil ürün mantığına dayanıyor. Kapalı betanın ilk 4 haftasında ölçülüp yeniden belirlenmeli.

### Öneri

**North Star:** Haftalık **karara bağlanan grup planı** sayısı. Tanım: kararı kilitlenmiş ve en az 3 "Geliyorum" yanıtı almış plan.

| Katman | Metrik | Beta hedefi (hipotez) |
| --- | --- | --- |
| Keşif | Radar araması → plan detayı açma oranı | ≥ %40 |
| Keşif | Boş sonuç oranı | ≤ %10 |
| Keşif → grup | Plan detayı → "Grupla planla" oranı | ≥ %10 |
| Grup | Davet linki açılışı → katılım oranı | ≥ %50 |
| Grup | Katılan üyelerin oy verme oranı | ≥ %70 |
| Grup | Planın açılışından kararına kadar geçen süre (medyan) | ≤ 5 gün |
| Büyüme | Karara bağlanan plan başına yeni katılımcı (misafir + yeni hesap) | ≥ 4 |
| Büyüme | Misafirin 60 gün içinde hesap açma oranı | ≥ %15 |
| Defter | Karara bağlanan planlarda en az 1 harcama girilme oranı | ≥ %40 |
| Gelir sinyali | Karara bağlanan plan başına dış tıklama | ≥ 2 |
| Elde tutma | Organizatörün 60 gün içinde ikinci plan açma oranı | ≥ %25 |

**Koruma metrikleri (guardrail):**
- Belge no'su doğrulanmamış yayınlanmış konaklama sayısı: **0** (sürekli kontrol).
- 24 saatlik kaldırma SLA ihlali: **0**.
- Tazelik SLA'sı içindeki yayın oranı: ≥ %95.
- AI anlatım reddi oranı (§9 AI-02 AC2): ≤ %5. Üstündeyse anlatım kapatılır.
- AI maliyeti / haftalık aktif kullanıcı: bütçe içinde.
- P0 kontrolle ilgili güvenlik olayı: 0.

**Olay sözlüğü (analitik, rızaya bağlı):** `radar_search_submitted`, `plan_viewed`, `plan_reason_expanded`, `trip_created`, `invite_link_created`, `invite_opened`, `trip_joined`, `rsvp_set`, `vote_cast`, `trip_decided`, `trip_reopened`, `itinerary_item_added`, `expense_added`, `expense_edited`, `transfer_marked_sent`, `transfer_confirmed`, `transfer_disputed`, `trip_archived`, `guest_upgraded`, `cost_estimate_viewed`, `outbound_clicked`, `report_submitted`, `ai_parse_used`, `ai_parse_corrected`.
- Olaylar kişisel veri taşımaz: plan adı, üye adı ve serbest metin olaya yazılmaz. Rıza yoksa yalnız sunucu tarafında, kullanıcıya bağlanmayan toplam sayaçlar tutulur.

### Açık soru
- Analitik aracı (kendi barındırdığımız mı, SaaS mı?) ve KVKK aktarım durumu [40-architecture.md](40-architecture.md)'de.

---

## 14. Yayın planı ve kapalı beta

### Doğrulanmış
- Kullanıcı talimatı (11.12.2026): sistem dışarıya kapalı olacak.

### Varsayım
- Pilot bölgelerde kapalı beta için yeterli belgeli arz toplanabilir. Ölçülmedi; [11-turkey-supply.md](11-turkey-supply.md) evren uyarısına bakınız.

### Öneri

| Aşama | Kimler | Kapsam | Giriş ölçütü | Çıkış ölçütü |
| --- | --- | --- | --- | --- |
| **0 — İç alfa** | Ekip ve 10–20 tanıdık | Must hikâyeler, AI kapalı | Staging'de uçtan uca akış; P0 kontrollerin en az yarısı "Geçti" | Kritik hata yok; 3 gerçek grup planı karara bağlandı |
| **1 — Kapalı beta** | Davet kodlu kullanıcılar ve onların grup misafirleri | Must + seçilmiş Should; AI, KVKK ön koşulu sağlanırsa açılır | Bütün yayın kapıları (aşağıda) | 4 hafta boyunca North Star haftalık artıyor; koruma metrikleri temiz |
| **2 — Açık beta (MVP sonrası)** | Herkes | `noindex` kalkar; bölge ve tesis sayfaları arama motorlarına açılır; davet kodu kalkar | Kapalı beta çıkış ölçütü ve hukuki değerlendirme | — |

**Kapalı beta yayın kapıları (hepsi zorunlu):**
1. **Güvenlik:** 68 P0 kontrolün her biri "Geçti" ya da gerekçeli "Uygulanmaz", kanıtlı (`redteam report` çıktısı).
2. **Hukuk:**
   - Belge no doğrulama prosedürü ve affiliate kartlarındaki belge no kararı avukat tarafından onaylandı.
   - Aydınlatma metni, çerez politikası ve kullanım koşulları hazır.
   - Plan beyanı (İL-04) metni onaylandı.
   - **[HUKUK-UZMAN]**
3. **Veri:**
   - Her pilot bölgede, belge no'su doğrulanmış ve fiyatı 45 günden yeni en az 25 konaklama yayında.
   - Her bölgede en az 5 aktivite ve 10 yeme-içme noktası yayında.
   - Bu eşikler hipotez; [50-roadmap.md](50-roadmap.md)'de gerekçelendirildi.
4. **Operasyon:**
   - 24 saat kaldırma runbook'u hazır ve tatbik edildi.
   - Yedekten geri dönüş tatbikatı yapıldı (RTO ölçüldü).
5. **Lisanslar:**
   - Open-Meteo ticari plan, harita ve rotalama atıfları hazır.
   - Viator affiliate hesabı (kullanılacaksa) hazır.
6. **AI (açılacaksa):** KVKK aktarım çözümü uygulandı; maliyet defteri ve bütçe testi (DVT-19) geçti.

### Açık soru
- Kapalı betada anonim ziyaretçinin Radar'ı kullanabilmesi (RAD-01 AC3) "dışarıya kapalı" talimatıyla uyumlu mu? Varsayılan: açık ama sınırlı; bayrakla kapatılabilir (S-01).

---

## 15. Bağımlılıklar ve hukuki ön koşullar

### Doğrulanmış
- Bağımlılıkların erişim ve lisans durumu: [10-api-feasibility.md](10-api-feasibility.md) Yönetici özeti ve Öneri 3–5.

### Varsayım
- Kampyeri.org ile veri ortaklığı ve tesislerle doğrudan görüşme, MVP veri toplamasını hızlandırır; ortaklık olmadan da veri elle toplanabilir.

### Öneri

| Bağımlılık | Tür | Durum (10.12.2026) | MVP'de kullanım | Engelleyici mi? |
| --- | --- | --- | --- | --- |
| Open-Meteo ticari plan | Hava | Ticari plan gerekli; fiyat doğrulanamadı | Birincil hava kaynağı | Evet (lansman) |
| OpenWeather | Hava (yedek) | — | Yedek | Hayır |
| OSM Türkiye extract + OSRM/Valhalla | Rotalama | Kendi kurulumumuz; ODbL atıf | Sürüş süresi, isokron | Evet |
| Altlık harita (kendi vector tile ya da Mapbox) | Harita | — | Harita görünümü (S) | Hayır |
| Overture Places | Aday POI | CDLA-Permissive-2.0 (çoğunlukla) | Yalnız iç araştırma ipucu | Hayır |
| KTB belge sorgusu | Doğrulama | Elle tekil sorgu | Belge doğrulama | Evet |
| Viator Basic Access | Affiliate | Hemen kullanılabilir | Aktivite bağlantıları (S) | Hayır |
| LLM sağlayıcısı | AI | KVKK aktarım çözümü gerekli | AI-01, AI-02 (S) | Hayır (AI kapalı başlayabilir) |
| E-posta gönderim sağlayıcısı | İletişim | Aktarım değerlendirmesi | Giriş kodu, bildirim | Evet |
| Push (Expo/FCM/APNs) | İletişim | — | NOT-03 (S) | Hayır |
| Avukat görüşleri | Hukuk | 12-legal'deki [HUKUK-UZMAN] listesi | Yayın kapısı 2 | Evet |

### Açık soru
- Open-Meteo'nun güncel ticari fiyatı ve kullanım şartları (Faz 0'da doğrulanamadı); finansal modelde varsayım olarak kullanıldı ([51-financials.md](51-financials.md)).

---

## 16. Konsolide açık sorular

### Doğrulanmış
- Bu listedeki her soru ilgili bölümün "Açık soru" başlığında da geçiyor.

### Varsayım
- S-01 dışındaki sorular MVP geliştirmesini başlatmayı engellemiyor; yayın kapılarını etkiliyor.

### Öneri
- Soruların sahibi ve son tarihi [50-roadmap.md](50-roadmap.md)'deki iş planında atanmalı.

### Açık soru

| Kod | Soru | Etki | Sahip |
| --- | --- | --- | --- |
| S-01 | "Dışarıya kapalı" talimatının yorumu doğru mu? Kapalı betada anonim Radar açık mı kalsın? | Kapsam, NFR-05 | Kullanıcı |
| S-02 | Affiliate otel kartlarında belge no zorunlu mu? Kaynağı ne olmalı? **[HUKUK-UZMAN]** | İL-02 | Avukat |
| S-03 | LLM'e aktarım için KVKK çözümü (standart sözleşme, yurt içi model, maskeleme) **[HUKUK-UZMAN]** | AI açılışı | Avukat + teknik |
| S-04 | IBAN paylaşım arayüzü 6493 açısından risksiz mi? **[HUKUK-UZMAN]** | LED-04 | Avukat |
| S-05 | Misafir katılımcı verisinin hukuki sebebi ve saklama süresi **[HUKUK-UZMAN]** | GRP-03, NFR-10 | Avukat |
| S-06 | KTB belge sorgusunda otomatik sorguya izin var mı? **[HUKUK-UZMAN]** | ADM-02 ölçeği | Avukat + operasyon |
| S-07 | Kiralık konut (7464) izin belgesinin gösterimi **[HUKUK-UZMAN]** | PLC-01 | Avukat |
| S-08 | Skor ağırlıklarının beta verisiyle ayarlanması | RAD-08 | Ürün |
| S-09 | OSRM mi Valhalla mı? | RAD-05, RAD-10 | Teknik ([40](40-architecture.md)) |
| S-10 | Barındırma sağlayıcısı ve veri yerleşimi | NFR-09 | Teknik + avukat |
| S-11 | Apple ile giriş zorunluluğu (mağaza kuralı) | ACC-02 | Ürün |
| S-12 | Üye sınırı 30 mu, 50 mi? | GRP-02 | Ürün (kullanıcı görüşmesi) |
| S-13 | Personaların ve hedef metriklerin kullanıcı görüşmesiyle doğrulanması | Tüm PRD | Ürün |
| S-14 | Yolculuk dokümanından gelen düzeltmeler (11.12.2026'da işlendi: maliyetin güncel ve karar anı görünümleri, his bileşeninde karşılanma oranı, grup yol skoru, kişiye özel maliyet kalemleri, transferin yeniden işaretlenmesi ve geri alınması, misafir birleştirme onayı, yayından kalkan tesisin karar anı özeti) ürün sahibince onaylanmalı. Kalan sorular: [31-group-trip-journey.md](31-group-trip-journey.md) §19. | GRP, LED, RAD | Ürün |
| S-15 | AI mimarisinden gelen sapmalar (11.12.2026'da işlendi): ara şema `AiParseResult`, anlatımda slot yöntemi, NFR-01'de "doğrulanmış ilk cümle", `RadarQuery.regionIds`, tatil ön ayarının api'de çözülmesi ([42-ai-architecture.md](42-ai-architecture.md) Okuma notu). Ürün sahibince onaylanmalı. | AI-01, AI-02, NFR-01, Ek A.4 | Ürün |
| S-16 | Kapalı betaya varış süresi ilk tahminin yaklaşık 3 katı ([50-roadmap.md](50-roadmap.md) §8). Kapsam mı daraltılmalı (ör. mobil yerine PWA, AI ve grup radarı açık betaya, tek pilot bölge), ekip mi büyütülmeli? Hangi senaryo (A/B/C) esas alınacak? | Takvim, bütçe, [51-financials.md](51-financials.md) | Kullanıcı |

---

## Ek A — Ortak dil ve alan sözleşmesi

Bu ek, [40-architecture.md](40-architecture.md), [41-data-model.md](41-data-model.md), [42-ai-architecture.md](42-ai-architecture.md) ve [43-api.md](43-api.md) için **bağlayıcı** isimlendirme sözleşmesidir. Bir doküman buradan saparsa gerekçesini yazmak zorundadır.

### Doğrulanmış
- Modül sınırları, Faz 0'daki veri lisansı ayrımlarını (OTA verisi, OSM, kendi verimiz) ve hukuki ayrımları (affiliate ve platform içi rezervasyon, para hareketi yok) yansıtır ([10-api-feasibility.md](10-api-feasibility.md), [12-legal.md](12-legal.md)).

### Varsayım
- Modüler monolith (tek dağıtım birimi, modül sınırları kodda) ve ayrı bir AI servisi, 1–5 geliştiricilik ekip için yeterli.

### Öneri

#### A.1 Modüller (bounded context)

| Modül | Sorumluluk | Sahip olduğu varlıklar |
| --- | --- | --- |
| `identity` | Kullanıcı, kimlik doğrulama, oturum, misafir oturumu, beta daveti, rıza kayıtları | User, AuthIdentity, Session, RefreshTokenFamily, OtpChallenge, BetaInvite, WaitlistEntry, ConsentRecord, SavedOrigin, AdminUser |
| `catalog` | Bölge, tesis, ünite, deneyim, fiyat gözlemi, sezon, belge, iletişim kanalı, kullanıcı bildirimi | Region, Place, License, Unit, Experience, PriceObservation, Season, ContactChannel, PlaceMedia, Report, Revision |
| `geo` | Izgara hücresi, ilçe, sürüş süresi, isokron | GridCell, District, TravelTimeCache |
| `weather` | Tahmin önbelleği, hava skoru | ForecastCache |
| `radar` | Arama, aday üretimi, skorlama, hazır plan | RadarSearch, PlanSuggestion, RankingVersion |
| `trips` | Grup planı, üyelik, davet, oylama, karar, maliyet tahmini, program, liste | Trip, TripMember, TripInvite, Poll, PollOption, Vote, TripDecision, CostEstimate, ItineraryItem, ChecklistItem |
| `ledger` | Masraf defteri, hesaplaşma, IBAN | Expense, ExpenseShare, Transfer, PayoutInfo |
| `outbound` | Dış bağlantı, affiliate, tıklama | OutboundLink, OutboundClick, AffiliatePartner |
| `assistant` | NestJS tarafında AI servis istemcisi; maliyet defteri | AiCallLedger, PromptVersion |
| `notifications` | Uygulama içi bildirim, e-posta kutusu, push token | Notification, EmailOutbox, DeviceToken |
| `media` | Yükleme, karantina, işleme | Media |
| `backoffice` | Admin iş akışları (veri girişi, doğrulama, kuyruk) | (diğer modüllerin varlıklarını servis arayüzleriyle kullanır) |
| `platform` | Bayrak, ayar, idempotency, hız sınırı, denetim ve güvenlik olayı | FeatureFlag, Setting, IdempotencyKey, AuditLog, SecurityEvent |

#### A.2 Temel varlıklar ve alanlar (özet)

- **Place:** `id`, `regionId`, `category` (`accommodation` | `activity` | `food` | `poi`), `subtype`, `name`, `slug`, `description`, `location` (Point, WGS84), `district`, `status` (`draft` | `in_review` | `published` | `suspended` | `archived`), `tags[]`, `petPolicy` {`allowed` (true/false/null), `maxCount`, `maxWeightKg`, `feeKurus`, `notes`}, `capacityTotal`, `publishedAt`, `version`.
- **License** (yalnız konaklama): `placeId`, `licenseType` (`tourism_operation` | `simple_accommodation` | `rental_residence_permit` | `other`), `licenseNumber`, `holderName`, `verificationStatus` (`unverified` | `verified` | `expired` | `invalid`), `verifiedAt`, `verifiedBy`, `evidenceMediaId`, `nextDueAt` (doğrulama + 150 gün: yeniden doğrulama görevi), `expiresAt` (doğrulama + 180 gün: otomatik yayından düşme).
- **Unit:** `placeId`, `name`, `unitType`, `capacityAdults`, `capacityChildren`, `count`, `tags[]`.
- **Experience:** `placeId`, `name`, `durationMin`, `minAge`, `tags[]`.
- **PriceObservation:** `subjectType` (`unit` | `experience` | `place`), `subjectId`, `amountKurus`, `basis` (`per_unit_night` | `per_person` | `per_person_night` | `per_group`), `dayType` (`weekday` | `weekend` | `holiday` | `any`), `validFrom`, `validTo`, `observedAt`, `source` (`phone` | `website` | `onsite` | `partner`), `observedBy`.
- **Season:** `subjectType`, `subjectId`, `from`, `to`, `recurring`, `state` (`open` | `closed`), `observedAt`.
- **ContactChannel:** `placeId`, `type` (`whatsapp` | `phone` | `website` | `instagram` | `email`), `value`, `verifiedAt`.
- **Trip:** `id`, `title`, `description`, `status` (`draft` | `planning` | `decided` | `completed` | `archived` | `cancelled`), `settings` {`membersCanAddOptions`, `anonymousVotes`}, `currentDecisionId`, `bookingOwnerMemberId`, `version`.
- **TripMember:** `id`, `tripId`, `userId` (misafirde null), `displayName`, `role` (`organizer` | `co_organizer` | `member` | `guest`), `rsvp` (`pending` | `going` | `maybe` | `not_going`), `pets` {`count`, `size`}, `carSeats`, `constraints` {`originCellId`, `districtName`, `maxDriveMinutes`, `budgetPerPersonKurus`, `requiredTags[]`}, `joinedAt`, `removedAt`, `mergedIntoMemberId`.
- **TripInvite:** `id`, `tripId`, `tokenHash`, `expiresAt`, `maxUses`, `useCount`, `revokedAt`.
- **Poll:** `id`, `tripId`, `type` (`date` | `plan`), `status` (`open` | `closed`), `closesAt`, `anonymous`. **PollOption:** `id`, `pollId`, date poll için `startDate`/`endDate`; plan poll için `placeId` ve `planSnapshot`. **Vote:** `pollId`, `optionId`, `memberId`, `value` (date: `yes` | `maybe` | `no`; plan: `rank` 1–3).
- **TripDecision:** `id`, `tripId`, `version`, `dateOptionId`, `planOptionId`, `decidedByMemberId`, `reason`, `createdAt`, `supersededAt`.
- **CostEstimate:** `tripId`, `basis` (`live` | `decision`), `decisionId` (`decision` görünümünde zorunlu), `headcountGoing`, `headcountMaybe`, `unitAllocation[]`, `manualItems[]` {`id`, `label`, `amountKurus` (her zaman kalemin toplamı; `per_participant` kalemde `participantCount` kişiye bölünür), `scope` (`shared` | `per_participant`), `participantCount`}, `activityParticipants[]` {`experienceId`, `count`}, `sharedPerPersonMinKurus`, `sharedPerPersonMaxKurus`, `perPersonMinKurus`, `perPersonMaxKurus`, `computedAt`. `decision` görünümü karar anında yazılır ve değişmez; `live` her istekte hesaplanır.
- **Expense:** `id`, `tripId`, `payerMemberId`, `amountKurus`, `currency` (`TRY`), `description`, `category`, `spentOn`, `splitType` (`equal` | `shares` | `exact`), `shares[]` {`memberId`, `weight`, `amountKurus`}, `createdByMemberId`, `version`, `deletedAt`.
- **Transfer:** `id`, `tripId`, `fromMemberId`, `toMemberId`, `amountKurus`, `status` (`marked_sent` | `confirmed` | `disputed` | `cancelled`), `version`. Geçişler: `marked_sent → confirmed | disputed | cancelled`, `disputed → marked_sent | cancelled`. `confirmed` ve `cancelled` son durumdur.
- **PayoutInfo:** `userId`, `ibanCiphertext`, `ibanLast4`, `keyVersion`.
- **OutboundLink:** `id`, `placeId` ya da `experienceId`, `kind` (`direct` | `affiliate`), `partner`, `url`, `allowedDomain`, `disclosure`.
- **AiCallLedger:** `id`, `actorRef` (takma kimlik), `purpose` (`parse` | `narrate` | `summary`), `model`, `inputTokens`, `outputTokens`, `costMicros`, `status`, `latencyMs`, `createdAt`.

#### A.3 Durum makineleri

| Varlık | Durumlar ve geçişler |
| --- | --- |
| Trip | §6.3 |
| Place | `draft → in_review → published`; `in_review → draft` (ret); `published → suspended → published` (dört göz) ya da `→ archived` |
| License | `unverified → verified → expired` (180 gün) ya da `→ invalid`; `expired/invalid → verified` (yeniden doğrulama) |
| Poll | `open → closed` (son tarih ya da organizatör) |
| Transfer | `marked_sent → confirmed | disputed | cancelled`; `disputed → marked_sent | cancelled`; `confirmed` ve `cancelled` son durum |
| Media | `pending → clean` ya da `→ rejected` |
| Report | `open → in_progress → resolved` ya da `→ rejected` |

#### A.4 `RadarQuery` şeması (özet)

```yaml
timeWindow: { start: date-time, end: date-time }   # ya da preset: this_weekend | next_weekend (tatil ifadeleri api'de açık tarihe çevrilir)
origin: { lat: number, lon: number } | { districtId: string } | { savedOriginId: uuid }
maxDriveMinutes: 30..240 (15'in katı)
party: { adults: 1..20, children: 0..10, pets: { count: 0..5, size: small|medium|large } }
budget: { perPersonMaxKurus: int, mode: strict|flexible }   # opsiyonel
stay: { type: day_trip|overnight, nights: 1..3, accommodationTypes: [bungalow, campsite, glamping, hotel, guesthouse, tiny_house] }
vibe: { tags: [{ tag: <Ek A.5>, required: bool }], freeText: string(≤500) }   # freeText yalnız AI açıkken
regionIds: [uuid]   # opsiyonel; yalnız yayımlanmış pilot bölgeler ("Sapanca'da" gibi istekler için hedef filtresi)
limit: 3..20 (varsayılan 8)
```

#### A.5 His etiketi sözlüğü (kapalı liste, ilk sürüm)

| Grup | Etiketler (kod → görünen ad) |
| --- | --- |
| Doğa | `lakeside` göl kenarı · `seaside` deniz kenarı · `forest` orman · `mountain` dağ · `river` dere/nehir · `waterfall` şelale · `longoz` longoz/sulak orman |
| Atmosfer | `quiet` sakin · `lively` hareketli · `romantic` romantik · `family` aile · `kids` çocuk dostu · `stargazing` yıldız gözlemi |
| Konaklama | `pet_friendly` evcil hayvan kabul · `fireplace` şömine · `hot_tub` jakuzi · `pool` havuz · `bbq` mangal · `breakfast` kahvaltı dahil · `kitchen` mutfak · `parking` otopark |
| Kamp | `tent_pitch` çadır alanı · `caravan` karavan · `electricity` elektrik · `shower_wc` duş/WC · `campfire` ateş yakılabilir |
| Aktivite | `hiking` yürüyüş · `cycling` bisiklet · `watersports` su sporları · `atv` ATV · `paragliding` yamaç paraşütü · `horse_riding` binicilik · `boat` tekne · `snow` kar/kış |
| Erişim | `accessible` erişilebilir · `vegetarian` vejetaryen seçenek |

Etiket ekleme ve çıkarma admin ayarıdır ve sürümlenir.

#### A.6 Tazelik SLA'ları

| Alan | Uyarı | Sert kural |
| --- | --- | --- |
| Belge doğrulaması | 150. gün: yeniden doğrulama görevi | 180. gün: konaklama yayından düşer |
| Fiyat gözlemi | 45. gün: "güncel olmayabilir" | 90. gün: fiyat gizlenir |
| Sezon/açıklık | 90. gün: "açıklık doğrulanmadı" | — |
| Evcil hayvan politikası | 180. gün: uyarı | — |
| İletişim kanalı | 180. gün: uyarı | — |
| Fotoğraf | 365. gün: gözden geçirme görevi | — |

#### A.7 Para, zaman ve kimlik

- Para: tam sayı **kuruş** (`amountKurus`, 64 bit). Para birimi MVP'de yalnız `TRY`. Kayan nokta kullanılmaz.
- Zaman: veritabanında UTC (`timestamptz`); grup planı tarihleri yerel tarih (`date`); gösterim Europe/Istanbul.
- Kimlik: UUIDv7. Dış dünyaya da aynı UUID verilir; sıralı tam sayı kimlik dışarı çıkmaz.
- Token: en az 128 bit rastgele, opak; veritabanında SHA-256 hash'i.

#### A.8 API kuralları

- Taban yol `/v1`; JSON gövde alanları camelCase, veritabanı snake_case.
- Kimlik doğrulama: web'de çerez, mobilde `Authorization: Bearer`. İkisi birden gelirse `400` (SES-01).
- Hata biçimi RFC 9457 `application/problem+json`: `type`, `title`, `status`, `detail`, `instance`, `requestId`, `errors[]`.
- Sayfalama imleç tabanlı: `?cursor=&limit=` (en fazla 100).
- Durum yaratan `POST` isteklerinde `Idempotency-Key` başlığı: harcama, transfer (işaretleme, onay, itiraz, yeniden işaretleme, geri alma), plan oluşturma, davete katılma, davet linki üretme, misafir yükseltme, manuel maliyet kalemi. Anahtar aktöre bağlıdır, 24 saat saklanır. Aynı anahtarla farklı gövde gelirse `422`.
- Sürüm çakışması: güncellenen kaynak gövdesinde `version`. Uyuşmazsa `409` (`type: .../version-conflict`).
- Hız sınırı başlıkları: `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`; aşımda `429` + `Retry-After`.
- Admin API ayrı host'ta ve `/admin/v1` altında; ayrı OpenAPI belgesi.

**Kaynak listesi (istemci API'si):**

| Alan | Uçlar |
| --- | --- |
| Kimlik | `POST /v1/auth/otp/request`, `POST /v1/auth/otp/verify`, `POST /v1/auth/oidc/{provider}/callback`, `POST /v1/auth/refresh`, `POST /v1/auth/logout`, `GET/PATCH/DELETE /v1/me`, `POST /v1/me/guest-memberships/claim` (misafir yükseltme), `GET/PUT/DELETE /v1/me/payout-info`, `GET/POST/DELETE /v1/me/saved-origins`, `POST /v1/me/export`, `PUT /v1/me/consents`, `POST /v1/waitlist` |
| Katalog | `GET /v1/regions`, `GET /v1/districts?q=`, `GET /v1/places`, `GET /v1/places/{placeId}`, `GET /v1/places/{placeId}/weather`, `POST /v1/places/{placeId}/reports`, `GET /v1/tags` |
| Radar | `POST /v1/radar/searches`, `GET /v1/radar/searches/{searchId}`, `GET /v1/radar/searches/{searchId}/plans/{planId}`, `GET /v1/radar/ranking` |
| AI | `POST /v1/assistant/parse`, `POST /v1/assistant/narrate` (SSE) |
| Grup | `POST /v1/trips`, `GET /v1/trips`, `GET/PATCH/DELETE /v1/trips/{tripId}`, `POST /v1/trips/{tripId}/status` (geçişler), `POST/GET /v1/trips/{tripId}/invites`, `DELETE /v1/trips/{tripId}/invites/{inviteId}`, `GET /v1/invites/{token}` (önizleme), `POST /v1/invites/{token}/join`, `GET /v1/trips/{tripId}/members`, `PATCH/DELETE /v1/trips/{tripId}/members/{memberId}`, `PUT /v1/trips/{tripId}/members/me/rsvp`, `PUT /v1/trips/{tripId}/members/me/constraints`, `POST /v1/trips/{tripId}/members/merge` (öneri, 202), `POST /v1/trips/{tripId}/members/merge-requests/{requestId}/accept`, `POST /v1/trips/{tripId}/members/me/device-link-codes` (cihaz bağlama kodu üret), `POST /v1/trips/{tripId}/device-links` (kodla diğer cihazı bağla; misafir oturumu verir), `POST /v1/trips/{tripId}/radar` (grup radarı), `POST/GET /v1/trips/{tripId}/polls`, `PATCH /v1/trips/{tripId}/polls/{pollId}`, `POST /v1/trips/{tripId}/polls/{pollId}/options`, `PUT /v1/trips/{tripId}/polls/{pollId}/votes/me`, `POST /v1/trips/{tripId}/decision`, `GET /v1/trips/{tripId}/decisions`, `GET /v1/trips/{tripId}/cost-estimate?basis=live|decision`, `PUT /v1/trips/{tripId}/cost-estimate/allocation`, `POST /v1/trips/{tripId}/cost-estimate/manual-items`, `PATCH/DELETE .../cost-estimate/manual-items/{itemId}`, `GET/POST /v1/trips/{tripId}/itinerary-items`, `PATCH/DELETE .../itinerary-items/{itemId}`, `GET/POST /v1/trips/{tripId}/checklist-items`, `PATCH/DELETE .../checklist-items/{itemId}`, `GET /v1/trips/{tripId}/calendar.ics` |
| Defter | `GET/POST /v1/trips/{tripId}/expenses`, `PATCH/DELETE /v1/trips/{tripId}/expenses/{expenseId}`, `GET /v1/trips/{tripId}/settlement`, `POST /v1/trips/{tripId}/transfers`, `POST /v1/trips/{tripId}/transfers/{transferId}/confirm`, `POST .../transfers/{transferId}/dispute`, `POST .../transfers/{transferId}/mark-sent` (itirazdan sonra yeniden işaretleme), `POST .../transfers/{transferId}/cancel` (borçlunun geri alması), `GET /v1/trips/{tripId}/members/{memberId}/payout-info` |
| Yönlendirme | `GET /r/{token}` (302, API dışı yönlendirme ucu) |
| Bildirim | `GET /v1/notifications`, `POST /v1/notifications/read`, `POST/DELETE /v1/devices` |
| Paylaşım | `GET /v1/share/plans/{shareId}`, `GET /og/trips/{tripId}.png`, `GET /og/invites/{inviteId}.{sig}.png` (URL'de davet token'ı yok; `sig` sunucu imzası, iptalde CDN temizlenir) |

#### A.9 Roller

- Son kullanıcı rolleri plan bazındadır: `organizer`, `co_organizer`, `member`, `guest` (§6.2). Küresel rol yoktur.
- Admin rolleri: `ops_editor`, `ops_verifier`, `moderator`, `support`, `admin` (§10). Admin kullanıcıları son kullanıcı tablosundan ayrı tutulur.

### Açık soru
- Izgara hücresi için H3 çözünürlük 8 (yaklaşık 0,7 km²) mi, sabit 1 km kare ızgara mı? Seçim [41-data-model.md](41-data-model.md)'de.

---

## Ek B — İzlenebilirlik

### Doğrulanmış
- Kontrol kimlikleri red-team kataloğundan (11.12.2026); hukuki dayanaklar [12-legal.md](12-legal.md)'den.

### Varsayım
- Eşleme ilk tur; [40-architecture.md](40-architecture.md) güvenlik bölümünde kontrol bazında genişletilir.

### Öneri

| Hikâye grubu | Güvenlik kontrolleri (P0) | Hukuki dayanak |
| --- | --- | --- |
| RAD | INP-01, RES-01, EXC-01, ARC-05, AZ-02 | Reklam Yön. md. 28/A (sıralama şeffaflığı) |
| PLC | INP-03, WEB-01, EXT-01, AZ-02 | 2634 md. 33, KTB Tebliği md. 3 (belge no) |
| GRP | AUT-03, SES-01, SES-04, AZ-01, AZ-04, BUS-01, BUS-02, API-02, RES-01, WEB-01, WEB-03 | KVKK md. 10 (aydınlatma), Tebliğ md. 6 |
| LED | BUS-02, BUS-04, KEY-02, LOG-02, DAT-02, FIL-04 | 6493 md. 12, 28 |
| ACC | AUT-02, AUT-03, AUT-05, SES-01, SES-02, SES-04, SES-05, TOK-01, TOK-02, TOK-03, PRS-01, MAIL-01 | KVKK md. 7, 10, 11; 6563 md. 6 (İYS) |
| AI | AI-01, AI-02, AI-03, INP-01, LOG-02 | KVKK md. 9 (aktarım) |
| ADM | AUT-01, AZ-05, BUS-01, FIL-01, FIL-02, LOG-01, NET-02, OPS-02 | 2634 md. 33/10 (24 saat kaldırma) |
| OUT | EXT-01, EXT-02 | Reklam Yön. (affiliate ifşası) |
| NFR | ARC-01, ARC-02, ARC-04, API-01, NET-01, NET-03, NET-04, OPS-01, OPS-03, OPS-04, KEY-01, KEY-03, DAT-04, LOG-01 | KVKK md. 12 (veri güvenliği) |

### Açık soru
- Kataloğun P0 listesinde son kullanıcı parolası olmadığı için PWD-01/03/04 "Uygulanmaz" mı sayılmalı? Admin SSO'da parola politikası kimlik sağlayıcıda zorlanır; kanıtı sağlayıcı ayarından alınır.
