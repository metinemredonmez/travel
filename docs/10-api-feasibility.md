# 10 — API ve veri erişimi fizibilitesi

Tarih: 10 Aralık 2026 · Hazırlayan: Claude · Faz 0 · Durum: İlk tur (onay bekliyor)

Bu doküman iki bölümden oluşuyor. **A:** ticari seyahat sağlayıcıları (konaklama, aktivite, restoran; affiliate ve API erişimi). **B:** Weekend Radar motorunun kullanacağı açık veri, harita, POI, rotalama ve hava durumu kaynakları. Önceki doğrulamalar: [01-analysis.md](01-analysis.md).

## Yönetici özeti

### Doğrulanmış

- **Onaysız ve hemen kullanılabilen tek ciddi API: Viator Basic Access.** Komisyon %8, cookie 30 gün; ikisi de resmi sayfada yayımlanmış (A2.1). MVP aktivite kaynağı #1 olarak teyit edildi.
- **Booking.com doğrudan affiliate programına artık başvuru alınmıyor.** Resmi sayfa kaydı CJ'ye yönlendiriyor. Üçüncü taraf kaynaklara göre doğrudan program 20 Haziran 2025'te kapandı. Booking.com'un yeni MCP sunucusu yalnızca onaylı partnerlere açık, Demand API anahtarı istiyor ve sipariş oluşturma içermiyor (A1.1).
- **Büyük OTA'ların şartları, onların verisinin bizim verimizle birleştirilmesini yasaklıyor:**
  - Agoda Online Affiliate Agreement madde 4.3.2: Agoda verisi "kendi içeriğimizle veya bir Agoda rakibinin içeriğiyle" birleştirilemez, türev iş üretilemez. Sözleşme metninde birebir kontrol edildi.
  - Expedia şartları s.11.1.22: "aggregation of any Travel Content" yasak.
  - Tripadvisor Content API: lisans AI/ML kullanımını kapsamıyor (3.1.2), başka içerikle birleştirme yasak, önbelleğe yalnızca Location ID alınabiliyor (A1.2, A1.3, A3.2).
- **Türkiye'ye özgü ticari kaynak yok denecek kadar az:**
  - Türk OTA'larında (Otelz, Etstur, Tatilbudur, Jolly, Setur, Tatilsepeti, Enuygun) açık bir affiliate programı bulunamadı.
  - Hipcamp, Campspace ve Pitchup'ın Türkiye'de pratikte arzı yok.
  - TheFork 2017'de Türkiye'den çekildi.
  - Travelpayouts'un otel API'si Hotellook'un kapanmasıyla (20.10.2025) sona erdi (A1.6–A1.8, A3).
- **"Ücretsiz" sanılan kaynakların çoğu ticari kullanıma kapalı:**
  - Open-Meteo'nun ücretsiz API'si yalnızca ticari olmayan kullanım için; ticari plan gerekiyor.
  - Ticari kullanım bu kaynaklarda da kapalı: OSRM demo sunucusu, overpass-api.de, GraphHopper Free, Tomorrow.io self-servis hesapları, Splitwise API ve OGM E-Harita (B7).
- **Google Places bir tesis kataloğunun kaynağı olamaz.** Süresiz saklanabilen tek alan `place_id`. Koordinat en fazla 30 gün tutulabiliyor; içerik indekslenemiyor ve içerikten türetme yapılamıyor (B2.8).
- **Türkiye'de resmi tesis ve alan verisi makine-okunur değil.**
  - DKMP, OGM ve KTB verisi yalnızca HTML tablo veya tekil sorgu olarak sunuluyor; hiçbirinde açık lisans yok.
  - MGM'nin açık API'si yok.
  - Lisansı açık tek resmi kaynak İBB Açık Veri (CC BY 4.0 uyumlu) (B4).
- **Share-alike'sız aday POI kaynağı var:** Overture Places (çoğunlukla CDLA-Permissive-2.0) (B2.5).

### Varsayım

- Pilot bölgelerde (Sapanca–Kartepe, İğneada) Viator ve GetYourGuide ürünü az; bu ölçülmedi.
- Booking.com'un session bazlı cookie'si grup akışında dönüşümü düşürür, çünkü oylama ile rezervasyon arasında günler geçer.
- Open-Meteo Standard planı (1M çağrı/ay), hava verisi grid hücresi ve saat bazında önbelleğe alınırsa pilot ölçeğe yeter.

### Öneri

1. **Mimari düzeltme: "tek tesis kartında çok sağlayıcı teklifi" MVP'den çıkarılmalı.** 01-analysis'te sağlam sayılan entity resolution fikri, Agoda, Expedia ve Tripadvisor şartlarıyla çatışıyor. MVP'de OTA teklifleri kendi doğrulanmış verimizle birleştirilmemeli; ayrı bir "dışarı link" bileşeni olarak gösterilmeli. Fiyat karşılaştırma motorunun ertelenmesi kararı bu bulguyla güçleniyor. **[HUKUK-UZMAN]**
2. **Tesis veritabanı hem OTA verisinden hem OSM'den bağımsız tutulmalı.** Kendi doğrulanmış verimizi OSM kamp kayıtlarıyla birleştirip mükerrerleri temizlemek, OSMF kılavuzunda share-alike'a tabi olabileceği söylenen örnekle birebir aynı (B2.1). OSM yalnızca yol ağı, altlık harita ve farklı feature tipleri için kullanılmalı. **[HUKUK-UZMAN]**
3. **MVP sağlayıcı seti:**
   - **Aktivite:** Viator (Basic API ve link); Civitatis, Tiqets ve GetYourGuide link veya widget olarak.
   - **Otel:** Agoda (doğrudan kayıt; yalnızca dışarı link), Expedia Group Travel Creator (Türkiye'den başvuru kabulü teyit edilirse), Booking.com (CJ onayı ve Türkiye'deki hukuki durum netleşirse).
   - **Kamp, bungalov ve restoran:** ticari kaynak yok; elle doğrulanmış veriyle gidilmeli.
4. **MVP açık veri yığını:** Open-Meteo API Standard (OpenWeather yedek), kendi OSRM veya Valhalla kurulumu (Türkiye OSM extract'ı), altlık harita için OSM'den kendi vector tile'larımız ya da Mapbox ücretsiz katmanı, aday POI için Overture Places, doğrulama için KTB, DKMP ve OGM listeleri (tekil ve elle). Masraf paylaşımı kendi modülümüz olmalı.
5. **Yazılı izin veya görüşme gerekenler:**
   - trivago: MCP'nin ticari kullanımı.
   - Otelz ve Etstur: CPA ve derin link anlaşması.
   - Kampyeri.org: veri ortaklığı.
   - DKMP: makine-okunur veri talebi.
   - MGM: lisans teklifi (ancak hava uyarıları gerekirse).

### Açık soru

- Booking.com'a Türkiye'den affiliate yönlendirme hukuken sorunsuz mu? 2017'deki TÜRSAB kararının bugünkü durumu doğrulanamadı. **[HUKUK-UZMAN]**
- LLM'in Agoda veya Expedia içeriğini özetlemesi "derivative works / aggregation" yasağına girer mi? **[HUKUK-UZMAN]**
- Expedia Group Travel Creator ve Airbnb Creators programları Türkiye'de yerleşik başvuranları kabul ediyor mu?
- Open-Meteo'nun güncel fiyatı ve para birimi (resmi sayfada okunamadı; 2023 tarihli resmi blog $29 ve $99/ay diyor).
- Pilot bölgelerde Viator, Overture ve OSM kapsamı ne kadar? Bu, ölçüm gerektiriyor.
- Affiliate otel kartlarında da KTB belge numarası gösterilmesi gerekiyor mu? 31.12.2025 tarihli KTB Tebliği md. 3(2), konaklamanın elektronik ortamda tanıtımına imkân sağlayan ilanlarda belge numarasını zorunlu tutuyor (bkz. [12-legal.md](12-legal.md) §4). Etstur tesis sayfalarında belge numarası görünüyor (bkz. [11-turkey-supply.md](11-turkey-supply.md)). **[HUKUK-UZMAN]**

### 01-analysis.md'ye göre değişenler

| Konu | Önceki durum | Şimdi |
|---|---|---|
| Booking için "düz affiliate linkleri" | MVP önerisi | Doğrudan program kapandı; CJ veya Awin onayı gerekiyor; Türkiye'deki hukuki durum belirsiz |
| GetYourGuide "100k ziyaret / 50k indirme" | Doğrulanmadı | Resmi yardım makalesinin arama dizinindeki özetinde geçiyor (sayfa 403 döndü): **kısmen doğrulandı** |
| Otelz affiliate linkleri | Arz tablosunda varsayım | Program bulunamadı; varsayım zayıfladı |
| trivago MCP | Ticari kullanım şartı doğrulanmadı | Genel şartlar "personal, non-commercial use" diyor (arama dizini özeti): risk arttı |
| Entity resolution (tek kartta çok teklif) | "Sağlam" mühendislik kararı | OTA şartlarıyla çatışıyor; MVP'den çıkarılmalı |
| Open-Meteo | Hava kaynağı | Teyit edildi, ama ücretli ticari plan gerekiyor |

## Yöntem ve kaynak etiketleri

- **Yöntem:** Yalnızca web araması ve sayfa okuma. Hesap açılmadı, form doldurulmadı, dosya indirilmedi. Bütün erişim tarihleri **10.12.2026**. Agoda sözleşmesindeki maddeler PDF metninden ayrıca kontrol edildi.
- **Bölüm A etiketleri:**
  - **[R]:** Resmi sayfa doğrudan okundu.
  - **[R-dizin]:** Resmi sayfa 403/404 döndü; bilgi arama motorunun aynı resmi sayfadan çıkardığı özetten geliyor ("kısmen doğrulandı").
  - **[R-ağ]:** Affiliate ağının resmi teklif sayfası.
  - **[3P]:** Üçüncü taraf kaynak.
- **Bölüm B etiketleri:** "(üçüncü taraf)" ve "arama özeti" ifadeleri aynı anlamda kullanıldı.
- **Sınırlar:** Birçok resmi sayfa otomatik erişime 403 döndü. Oturumun web arama kotası araştırmanın sonunda doldu. Bu yüzden şunlar "doğrulanamadı" olarak kaldı: Enuygun, Jolly, Setur ve Tatilsepeti'nin affiliate durumu; Kocaeli, Sakarya, Kırklareli ve data.gov.tr açık veri portalları; TCDD verisi.

---

## A. Ticari sağlayıcılar: konaklama, aktivite, restoran

### A0. Özet matris

"Model" sütununda **A** = affiliate yönlendirme (rezervasyon sağlayıcının sitesinde tamamlanır), **P** = platform içi rezervasyon (merchant, reseller ya da kendi checkout'umuz). Ayrıntılar ve kaynaklar ilgili bölümde.

| Sağlayıcı | Erişim | Sandbox | Ücret | Trafik / hacim şartı | Canlı fiyat / müsaitlik | Model | Türkiye kapsamı | MVP'de kullanılabilir mi |
|---|---|---|---|---|---|---|---|---|
| **Booking.com Affiliate** (CJ / Awin üzerinden) | Ağ üzerinden başvuru ve onay; doğrudan program Haziran 2025'te kapandı [3P] | Yok (link / banner) | Ücretsiz | Yayımlanmamış. Travelpayouts yalnızca "travel blog" kabul ediyor | Yok (link) | A | 2017'de Türkiye'deki tesislerin pazarlanması mahkeme kararıyla durduruldu [3P]; güncel durum doğrulanamadı | Koşullu: CJ onayı ve Türkiye hukuki durumu netleşirse |
| **Booking.com Demand API + MCP server** | Managed Affiliate Partner, sözleşme, account manager [R] | Var [R] | Doğrulanamadı | Yazılı eşik yok; sözleşme şartı var [R] | Var | A (MCP'de sipariş oluşturma yok) | Yukarıdaki gibi | Hayır |
| **Expedia Group Travel Creator** (Expedia, Hotels.com, Vrbo) | Başvuru; bazı kanallarda davet [R] | Yok | Ücretsiz; "up to 4%" [R] | Yayımlanmamış | Widget / API "var" deniyor [R]; ayrıntı doğrulanamadı | A | Doğrulanamadı | Koşullu: Türkiye'den başvuru kabulü doğrulanmalı |
| **Expedia Rapid API** | Partner başvurusu, "case by case", site review [R] | Var (`test.ean.com`) [R] | Doğrulanamadı | Yazılı eşik yok; BDM onayı şart [R] | Var | P | Doğrulanamadı | Hayır |
| **Agoda Partners** | Doğrudan kayıt (online sözleşme) [R] | Doğrulanamadı | Ücretsiz; %4 / %4,5 / %5 [R] | Komisyon kademesi aylık konaklamaya bağlı; API için ek şart doğrulanamadı | Fiyat karşılaştırma için API bağlantısı (ek şartlarla) [R] | A | Doğrulanamadı | Evet, link / widget; veri birleştirme yasağı hukukçuya sorulmalı |
| **trivago MCP** | Açık, API key yok [R] | Gerek yok | Ücretsiz [R] | Yok | Var (arama); fiyat trendi tahmin [R] | Meta-arama (tıklama trivago'ya) | Türkiye araması teknik olarak mümkün; ticari kullanım hakkı belirsiz | Prototip için evet; üründe **hayır** (yazılı izin yok) |
| **trivago affiliate** (Awin, TradeTracker, Travelpayouts) | Ağ üzerinden | Yok | Ücretsiz; tıklama (clickout) bazlı [R-ağ] | Doğrulanamadı | Yok | A (CPC) | Türkiye programı bulunamadı | Hayır (TR programı yok) |
| **Airbnb** | Publisher programı başvuru almıyor [R-dizin]; Creators programı açık [R]; API yeni erişim almıyor [3P] | Yok | — | — | Yok | A (yalnızca Creators linki) | Türkiye ilanları var; program uygunluğu doğrulanamadı | Hayır |
| **Hipcamp** | Ambassador başvurusu [R] | Yok | %5 [R-dizin] | Yok | Yok | A | Yok (ABD, CA, AU, NZ, UK, FR) [R-dizin] | Hayır |
| **Campspace** | TradeTracker (BE / NL / DE) [3P] | Yok | Doğrulanamadı | Doğrulanamadı | Yok | A | Bulunamadı | Hayır |
| **Pitchup** | Affiliate programı bulunamadı | — | — | — | — | — | Birkaç TR tesisi listeleniyor [3P / arama] | Hayır |
| **Kampyeri.org** (ek, yerli) | API / affiliate yok [R] | — | — | — | Rezervasyon telefon / WhatsApp ile [R] | — | 500+ kamp alanı; Sapanca ve Kartepe sayfaları var [R] | Veri kaynağı değil; rakip / ortak adayı |
| **Otelz** | Admitad'daki "Otelz TR" programı kapalı görünüyor [3P] | — | — | — | — | A (eskiden) | Var (yerli OTA) | Doğrulanamadı; doğrudan iş geliştirme görüşmesi gerekli |
| **Etstur / Odamax** | Admitad'daki Odamax programı kapalı görünüyor [3P] | — | — | — | — | — | Var | Doğrulanamadı |
| **Tatilbudur, Jolly, Setur, Tatilsepeti, Enuygun** | Program bulunamadı | — | — | — | — | — | Var | Doğrulanamadı |
| **Travelpayouts** (ağ) | Başvuru (program bazında onay) | — | Ücretsiz | Programa göre | Otel API'si yok; Hotellook 20.10.2025'te kapandı [R-dizin] | A | Türk OTA'sı bulunamadı | Kısmen (Booking / Agoda / Klook / Tiqets linkleri) |
| **Viator** | Affiliate hesabıyla Basic Access hemen [R] | Doğrulanamadı | Ücretsiz; %8, 30 gün [R] | Basic: yok; Full: "basic qualifications" [R] | Var (içerik + müsaitlik) [R] | A (Basic / Full); P (Full + Booking, Merchant) | Türkiye ürünleri var; pilot bölge kapsamı doğrulanamadı | **Evet** (A) |
| **GetYourGuide** | Affiliate açık; API kademeli [R-dizin] | Doğrulanamadı | Doğrulanamadı (ağlarda %7–8 [3P]) | Basic: 100.000 aylık ziyaret veya 50.000 indirme; Reading: 1M ziyaret + 300 rezervasyon / ay [R-dizin] | API'de var | A; P (BOOKING seviyesi) | Doğrulanamadı | Link / widget evet; API hayır |
| **Klook** | Doğrudan ve ağlar (Travelpayouts, Involve Asia) [3P] | — | Doğrulanamadı (üçüncü taraflarda %2–5 / "up to 4%") | Doğrulanamadı | Doğrulanamadı | A | Doğrulanamadı | Düşük öncelik |
| **Civitatis** | Doğrudan; işleyen bir seyahat sitesi şart, yalnızca sosyal medya kabul edilmiyor [R] | — | %8–10 (aylık hacme göre), 30 gün [R] | Yok (site şartı var) | API talep üzerine [R] | A | İstanbul'da 60 aktivite [R]; Sapanca yok | Evet (A), kapsamı sınırlı |
| **Tiqets** | Affiliate: minimum yok [R]; API: inceleme [R] | Doğrulanamadı | Brüt marj payı [R]; API ücretsiz [R] | Affiliate: yok. API: ~200 sipariş / ay [R] | Widget'ta gerçek zamanlı müsaitlik [R] | A; P (Booking API, kendi checkout'umuz) | Doğrulanamadı | Evet (A); müze / bilet ağırlıklı |
| **Musement (TUI)** | Sözleşme şart [R] | Sözleşmeden sonra [R] | Doğrulanamadı (ağlarda %7–7,5 [3P]) | Doğrulanamadı | Var | A (Stripe, Musement MoR) veya P (Merchant) [R] | Doğrulanamadı | Hayır (sözleşme) |
| **Bókun** (Tripadvisor) | Marketplace: reseller operatörle sözleşir [R] | Doğrulanamadı | Komisyon taraflar arasında [R] | Yok, ama operatörün Bókun'da olması gerekir | Var | P (reseller) | TR operatör yaygınlığı doğrulanamadı | Hayır (MVP) |
| **FareHarbor** | FHDN affiliate kaydı; External API için ayrı lisans sözleşmesi [R-dizin] | Doğrulanamadı | Doğrulanamadı | Doğrulanamadı | Var | P / A | Doğrulanamadı | Hayır |
| **Regiondo** | Operatör, reseller'ı Channel Manager'da ekler [3P] | Var (sandbox-api) [3P] | Doğrulanamadı | — | Var | P | Doğrulanamadı | Hayır |
| **TheFork** | — | — | — | — | — | — | 2017'de Türkiye'den çekildi [3P] | Hayır |
| **Tripadvisor Content API** | Self-serve kayıt, kredi kartı [R] | — | 5.000 çağrı / ay ücretsiz, sonra kullandıkça öde [R] | Yok | Yok (içerik); fiyat API'si ayrı başvuru [R] | Yalnızca içerik ve link | Var (içerik) | **Hayır** (AI ve birleştirme yasakları) |
| **Reztoran** (yerli) | API / affiliate yok [R] | — | — | — | Uygulama içinde | Kendi platformu | İstanbul odaklı [R] | Hayır (ortaklık görüşmesi gerekir) |
| **Rezervem** (yerli) | B2B yazılım [3P] | — | — | — | — | Restoran yazılımı | 300+ restoran / marka [3P] | Hayır |

---

### A1. Konaklama

#### A1.1 Booking.com

##### Doğrulanmış
- **Affiliate programına artık doğrudan değil, ağ üzerinden giriliyor.** Booking.com'un resmi affiliate sayfası kaydı CJ'ye yönlendiriyor: "Select your region and complete your registration with CJ." Sayfada komisyon oranı yayımlanmıyor. Türkçe sayfada da aynı adım var ("Bölgenizi seçin ve CJ ile kaydınızı tamamlayın"); Awin'den söz edilmiyor. [R] https://www.booking.com/affiliate-program/v2/index.html , https://www.booking.com/affiliate-program/v2/index.tr.html (erişim: 10.12.2026)
- **Doğrudan programın kapanması:** Booking.com Mayıs 2025'te doğrudan affiliate'lere fesih bildirimi gönderdi (yürürlük 20 Haziran 2025) ve CJ ya da Awin'e geçmelerini istedi. [3P] https://www.makeinfluence.com/en/academy/booking-coms-affiliate-program-how-travel-creators-earn-commission (erişim: 10.12.2026). Aynı olay Skift'te de "Why Booking.com Cut 'Thousands' of Affiliate Partners" başlığıyla haber olmuş; makale açılmadı, yalnızca arama sonucunda görüldü. [3P] https://skift.com/2025/05/30/why-booking-com-cut-thousands-of-affiliate-partners-and-what-comes-next/ (erişim: 10.12.2026)
- **Travelpayouts üzerinden Booking.com:** Ağın teklif sayfası, Travelpayouts yayıncılarına "maximum of 4% TTV commission for each stayed reservation" ödendiğini yazıyor (sayfanın başında "5%" de geçiyor; çelişkili). Cookie süresi "One session". Yalnızca "Content Websites in the form of: Travel Blogs" kabul ediliyor. Sosyal medya, iframe, toolbar ve alt ağlar açık onay olmadan yasak. [R-ağ] https://www.travelpayouts.com/en/offers/bookingcom-affiliate-program (erişim: 10.12.2026)
- **Demand API:** Bunun için Booking.com "Managed Affiliate Partner" olmak gerekiyor. Partner Centre erişimini sözleşme imzalandıktan sonra account manager veriyor. Accommodation ve Attractions koleksiyonları için sandbox var. Trafik eşiği yazılmamış. [R] https://developers.booking.com/demand/docs/getting-started/prerequisites (erişim: 10.12.2026). Bu, 01-analysis'teki bilgiyle aynı.
- **Yeni: Booking.com MCP server.** Erişim "currently limited to approved partners and enabled affiliate accounts". Her istekte affiliate ID ve Demand API key gerekiyor. Kullanım senaryoları arasında "AI travel assistants" sayılıyor. "Order creation is not currently included" deniyor, yani yalnızca arama ve yönlendirme yapılabiliyor. [R] https://developers.booking.com/mcp-server/docs/about (erişim: 10.12.2026)
- **Türkiye:** Mart 2017'de TÜRSAB'ın açtığı davada mahkeme, Booking.com'un Türkiye'de yerleşik tesisleri pazarlamasını ve buna aracılık etmesini durdurdu. 2020'de Türkiye'de ofis açma ve vergi ödeme görüşmeleri haber oldu. [3P] https://tr.wikipedia.org/wiki/Booking.com , https://en.wikipedia.org/wiki/Booking.com (erişim: 10.12.2026)

##### Varsayım
- CJ'deki Booking.com programında Türkiye'den gelen trafiğin ve Türkiye'deki yayıncıların kabul edilip edilmediği bilinmiyor. Program "bölge" seçimine dayanıyor.
- Session tabanlı cookie (aynı tarayıcı oturumunda rezervasyon) grup planlama akışında dönüşümü düşürür, çünkü kullanıcılar oylama sonrasında günler sonra rezervasyon yapar.

##### Öneri
- MVP'de Booking.com'u yalnızca CJ onayı alınırsa ve Türkiye'deki yasal durum netleşirse kullanın. Netleşmezse otel tarafında Agoda ve Expedia Group'u öne alın.
- Demand API ve MCP server'ı ancak trafik oluştuktan sonra account manager ile görüşülecek bir hedef olarak tutun.

##### Açık soru
- 2017 kararı bugün de yürürlükte mi? Booking.com Türkiye'deki kullanıcılara Türkiye'deki otelleri satabiliyor mu? Bir Türk platformunun Türkiye'deki kullanıcıları Booking.com'a affiliate linkiyle yönlendirmesinin bir hukuki riski var mı? **[HUKUK-UZMAN]**
- CJ'de Booking.com için güncel komisyon oranı ve cookie modeli nedir? Bunu ancak başvurudan sonra panelde görebiliriz.

#### A1.2 Expedia Group (Expedia, Hotels.com, Vrbo)

##### Doğrulanmış
- **Travel Creator / Affiliate Programme:** Expedia, Vrbo ve Hotels.com tek hesaptan tanıtılabiliyor: "Promote Expedia, Vrbo and Hotels.com from a single account." Araçlar: "deep links, banners, widgets, APIs and reporting". Komisyon "up to 4% on every eligible booking". Güncel oranlar giriş yapıldıktan sonra görünüyor. [R] https://partner.expediagroup.com/en-gb/solutions/explore-our-affiliate-program (erişim: 10.12.2026). Hotels.com'un ayrı bir programı yok; bu programın içinde.
- **Program şartları** (metnin ilk ~100 bin karakteri okundu, son ~10 bin karakter okunmadı) [R] https://creator.expediagroup.com/lp/b/affhub/affiliate (erişim: 10.12.2026):
  - Kayıt Administrator Site üzerinden yapılıyorsa önce davet gerekiyor; EG Affiliate Hub'da bu adım yok (s.3.3). Başvuru Expedia'nın takdiriyle reddedilebilir (s.3.7).
  - Scraping, crawling (s.11.1.21) ve "extraction, repurposing and/or aggregation of any Travel Content" (s.11.1.22) yasak.
  - İçerik lisansı yalnızca "for the sole purpose of referring Users to the Expedia Site(s)" (s.12.1). İçerik değiştirilemez (s.16.6).
  - Vergi dahil ve vergi hariç fiyatlar yan yana gösterilemez (s.11.3).
  - Okunan kısımda Türkiye geçmiyor; AI/LLM kullanımı ele alınmamış.
- **Rapid API:** "To integrate with Rapid API, you need to be an Expedia partner." Test sunucusu `test.ean.com`. Site review'dan önce API key "restricted development mode"da kalıyor. Production key'i business development manager açıyor. [R] https://developers.expediagroup.com/docs/products/rapid/setup/getting-started (erişim: 10.12.2026). Başvurular "reviewed case by case". [R] https://partner.expediagroup.com/en-us/join-us/rapid-api (erişim: 10.12.2026)

##### Varsayım
- Rapid API, B2C sitelerde platform içi rezervasyon modeli olarak çalışır. Merchant of record ve ödeme modeli (Expedia Collect veya Property Collect) bu araştırmada doğrulanamadı; launch requirements sayfası 404 döndü.

##### Öneri
- MVP'de otel affiliate seçeneği olarak Travel Creator programına başvurun. Hotels.com ve Vrbo da bununla birlikte gelir. Önce Türkiye'den başvuru kabul edilip edilmediği doğrulanmalı.
- Rapid API platform içi rezervasyon fazına ertelenmeli. Ödeme alınacağı için paket tur, acentelik ve tevkifat soruları önce çözülmeli.

##### Açık soru
- Türkiye'de yerleşik yayıncı başvurusu kabul ediliyor mu? Komisyon Türkiye trafiği için ne kadar?
- Şartların okunmayan son kısmında AI veya içerik önbelleği ile ilgili bir hüküm var mı?
- s.11.1.22'deki "aggregation" yasağı, Expedia teklifini başka sağlayıcıların teklifleriyle aynı tesis kartında göstermeyi engelliyor mu? **[HUKUK-UZMAN]**

#### A1.3 Agoda

##### Doğrulanmış
- **Online Affiliate Agreement (v.2023)** [R] https://partners.agoda.com/Content/pdf/Agoda_OnlineAffiliateAgreement.pdf (erişim: 10.12.2026):
  - Komisyon kademesi (5.2.1), aylık "Affiliate Departures" sayısına göre: 1–50 → **%4**, 51–300 → **%4,5**, 301–1.000+ → **%5**. Agoda, 15 gün önceden bildirerek oranları değiştirebilir.
  - Merchant işlemleri için formül `(BV − T) × ACP`, agency işlemleri için `ACP × (SV − T)`. Asgari ödeme 200 USD (5.3.2–5.3.3).
  - **4.3.2:** Affiliate, Agoda Data'yı "with its own content and/or the content of any Agoda Competitor" birleştiremez ve bundan "derivative and/or new works" üretemez.
  - **4.8 (Price Comparison):** Fiyat karşılaştırma sunan affiliate'e fiyat ve müsaitlik verisi "via an API connection" ve ek şartlarla verilir. Agoda, en iyi dönüşüm sağlayan üçüncü taraf kadar iyi konumlandırılmalıdır (4.8.4).
  - Scraping ve tersine mühendislik yasak.
- Araçlar (text link, banner, search box, data feed, API) [3P, ağ ve dizin özetleri]. Agoda'nın FAQ'sinde "up to 60% commission on margin" ifadesi geçtiği arama özetinde görüldü; sayfa okunamadı ve rakam sözleşmedeki tabloyla çelişiyor. [R-dizin] https://partners.agoda.com/en-us/faq.html (erişim: 10.12.2026)

##### Varsayım
- Agoda, Türkiye'deki otelleri satıyor. Türkiye'deki tesis sayısı ve pilot bölge kapsamı doğrulanmadı.

##### Öneri
- MVP'de otel affiliate seçeneği olarak uygun. Komisyon yayımlanmış ve doğrudan kayıt mümkün.
- 4.3.2 ürün tasarımını doğrudan etkiliyor: Agoda verisi kendi doğrulanmış tesis verimizle veya başka OTA verisiyle aynı kartta birleştirilmemeli. Hukuki görüş gelene kadar Agoda yalnızca "dışarı link" olarak kullanılmalı. **[HUKUK-UZMAN]**

##### Açık soru
- Fiyat karşılaştırma API'si için ek şartlar ve trafik eşiği ne? (doğrulanamadı)
- LLM'in Agoda içeriğini özetlemesi 4.3.2'deki "derivative works" kapsamına girer mi? **[HUKUK-UZMAN]**

#### A1.4 trivago

##### Doğrulanmış
- **MCP:** Üç araç var: `trivago-accommodation-search`, `trivago-accommodation-radius-search` ve `trivago-destination-price-trends` (sonuncusu "a forecasting tool, not a live-availability search"). "No API keys, no configuration". Sayfada kullanım şartı, ticari kullanım, önbellek veya atıf kuralı yok; yalnızca destek adresi (mcp.support@trivago.com) verilmiş. [R] https://mcp.trivago.com/docs (erişim: 10.12.2026)
- **Genel kullanım şartları:** Arama özetine göre platform "for your personal, non-commercial use, free of charge" sunuluyor. Sayfa 403 döndü. [R-dizin] https://www.trivago.com/en-US/st/terms-of-service (erişim: 10.12.2026)
- **Affiliate:** trivago'nun ağlarda programları var. Awin'deki "Trivago USA" programında ödeme "based on clickouts made on trivago", atıf süresi 30 gün. [R-ağ] https://ui.awin.com/merchant-profile/66034/commission-groups (erişim: 10.12.2026). Arama sonuçlarında TradeTracker'da IE ve IN programları da görüldü. Türkiye programı bulunamadı.
- **FastConnect** yeniden kontrol edildi: "the standard API for advertising rates on trivago", yani tedarik tarafı. 01-analysis'teki değerlendirme doğru. [R] https://developer.trivago.com/fastconnect/fast-connect-overview.html (erişim: 10.12.2026)

##### Varsayım
- MCP için ayrı bir sözleşme yoksa genel kullanım şartları geçerli kabul edilmeli. Bu durumda MCP'nin ticari üründe kullanımı izinsiz sayılabilir.

##### Öneri
- MCP'yi yalnızca iç prototip ve değerlendirme (eval) için kullanın. Ürüne koymadan önce trivago'dan yazılı izin alın.
- trivago affiliate programı Türkiye için bir seçenek değil.

##### Açık soru
- trivago MCP'nin ticari kullanımına izin veriliyor mu? Atıf ve önbellek kuralları neler? Bunlar yazılı olarak sorulmalı (destek adresi). **[HUKUK-UZMAN]**
- 01-analysis'teki "direct search API yalnızca davetle" iddiası üçüncü taraf kaynağa dayanıyordu ve bu turda yeniden doğrulanmadı.

#### A1.5 Airbnb

##### Doğrulanmış
- Airbnb Creators program şartları yayında ve başvuru açık: "To apply to the Program, you must be 18 years old". Airbnb başvuruyu "for any reason" reddedebilir. [R] https://www.airbnb.com/help/article/3952 (erişim: 10.12.2026)
- Arama özetine göre Airbnb yardım merkezinde "our publisher program is not accepting applications" yazıyor ve yayıncılar Creators programına yönlendiriliyor. [R-dizin] https://www.airbnb.com/help/article/3952 (erişim: 10.12.2026)
- API: "At this time, we are not accepting new access requests for our API" ifadesi topluluk forumunda ve üçüncü taraf bloglarda alıntılanıyor. [3P] https://community.withairbnb.com/t5/Help-with-your-business/API-access/m-p/2279029 (erişim: 10.12.2026)

##### Varsayım
- Creators programı sosyal medya içerik üreticilerine yönelik. Bir planlama platformu bu programa uymayabilir.

##### Öneri
- MVP'de Airbnb'yi bir veri kaynağı olarak saymayın. Scraping bir seçenek değil.

##### Açık soru
- Creators programı Türkiye'de yerleşik başvuru sahiplerini kabul ediyor mu, komisyonu ne? (doğrulanamadı)

#### A1.6 Kamp platformları: Hipcamp, Campspace, Pitchup (ve yerli Kampyeri.org)

##### Doğrulanmış
- **Hipcamp:** ABD, Kanada, Avustralya, Yeni Zelanda, Birleşik Krallık ve Fransa'da faaliyet gösteriyor. [R-dizin] https://support.hipcamp.com/hc/en-us/articles/360025121711-Where-does-Hipcamp-operate (erişim: 10.12.2026). Ambassador sayfası "affiliate commissions"tan söz ediyor ama oran vermiyor; somut tek rakam her yeni kullanıcı için 10 USD Hipcash. [R] https://campaigns.hipcamp.com/ambassadors (erişim: 10.12.2026). Arama özetinde "%5" geçiyor. [R-dizin]
- **Campspace:** Affiliate programları TradeTracker'da Belçika, Hollanda ve Almanya için listeleniyor. Türkiye geçmiyor. [3P] https://affi.io/m/campspace (erişim: 10.12.2026)
- **Pitchup:** Türkiye sayfası var (Bergama, Kaş, Kelebekler Vadisi gibi). Arama özetlerine göre rezervasyon yapılabilen Türkiye tesisi sayısı çok düşük (1–2). Sayfa 403 döndü, sayılar doğrulanamadı. [3P / arama] https://www.pitchup.com/campsites/turkey (erişim: 10.12.2026). Affiliate programı bulunamadı.
- **Kampyeri.org (yerli, listede yoktu):** "Kampyeri.org brings together 500+ campsites across Turkey." Sapanca ve Kartepe için destinasyon sayfaları var; İğneada geçmiyor. SSS'ye göre rezervasyon telefon veya WhatsApp ile yapılıyor. API veya affiliate programı yok. [R] https://www.kampyeri.org/en (erişim: 10.12.2026)

##### Varsayım
- Pilot bölgelerdeki (Sapanca–Kartepe, İğneada) kamp ve bungalov arzı uluslararası kamp platformlarında neredeyse hiç yok. Bu, 01-analysis'teki "tek kanal" tezini destekliyor.

##### Öneri
- Kamp arzı için ticari bir sağlayıcı yok; elle doğrulanmış veriyle devam edilmeli. Kampyeri.org bir rakip ya da ortaklık adayı. İzinsiz veri kaynağı olarak kullanılmamalı.

##### Açık soru
- Kampyeri.org ile veri ortaklığı veya karşılıklı yönlendirme mümkün mü? Kullanım şartları okunmadı.

#### A1.7 Türk OTA'ları: Otelz, Etstur, Tatilbudur, Jolly, Setur, Tatilsepeti, Enuygun

##### Doğrulanmış
- **Otelz:** Admitad'daki "Otelz TR" programı affi.io dizininde "kapalı" görünüyor (30 gün cookie, komisyon belirtilmemiş). [3P] https://affi.io/m/otelz-tr (erişim: 10.12.2026). Otelz'in resmi bir affiliate veya API sayfası bulunamadı.
- **Etstur:** Etstur'un markası Odamax'ın Admitad programı (CPS, TR) affi.io'da "kapalı" görünüyor. [3P] https://affi.io/m/odamax-cps-ios-tr (erişim: 10.12.2026). Etstur'un otel sayfalarında rezervasyonların "yetkili satış acentesi olan Etstur tarafından" yapıldığı yazıyor. Etstur'un affiliate programı bulunamadı.
- **Tatilbudur, Jolly, Setur, Tatilsepeti, Enuygun:** Resmi bir affiliate programı bulunamadı. Cuelinks'te "Tatil affiliate" adlı bir CPC kampanyası var, ama hangi markaya ait olduğu belli değil. [3P] https://www.cuelinks.com/campaigns/tatil-affiliate-program (erişim: 10.12.2026). Enuygun, Wingie, Jolly, Setur ve Tatilsepeti için ayrı arama kotası kalmadı.
- **Yerli ağlar:** ReklamAction, 2011'de ReklamStore tarafından kurulmuş bir Türk affiliate ağı olarak tanıtılıyor. [3P] https://village.ai/company/reklamaction (erişim: 10.12.2026). Bu ağda veya Gelir Ortaklığı'nda bir Türk OTA programı bulunamadı.

##### Varsayım
- Türk OTA'larının affiliate programları ya kapandı ya da yalnızca kurumsal anlaşmalarla (CPC/CPA, kupon ortaklığı) yürüyor.

##### Öneri
- Otelz ve Etstur ile doğrudan iş geliştirme görüşmesi yapın: tesis başına derin link ve CPA anlaşması. Bu görüşmeler yapılmadan 01-analysis'teki "Otelz affiliate linkleri" varsayımına güvenilmemeli.

##### Açık soru
- Türk OTA'ları kurumsal affiliate anlaşması yapıyor mu? Hangi şartlarla? (doğrulanamadı)
- Bir TÜRSAB belgeli acenteye affiliate yönlendirme yapmanın platform için bir acentelik yükümlülüğü doğurup doğurmadığı sorulmalı. **[HUKUK-UZMAN]**

#### A1.8 Travelpayouts

##### Doğrulanmış
- Hotellook'un affiliate programı 20 Ekim 2025'te kapandı: "Hotellook is completely discontinuing as a brand". [R-dizin] https://support.travelpayouts.com/hc/en-us/articles/29534131568530-FAQ-on-the-closure-of-Hotellook (erişim: 10.12.2026)
- API veya data feed veren markalar: Aviasales, Kiwi.com, GetTransfer, Tiqets (feed), Viator (deals feed) ve diğerleri. Arama özetine göre Hotellook'tan sonra Travelpayouts ortaklarına API veren başka bir otel markası yok. [R-dizin] https://support.travelpayouts.com/hc/en-us/articles/20384016664594-Brands-that-provide-access-to-APIs-and-data-feeds-for-Travelpayouts-partners (erişim: 10.12.2026)
- Booking.com teklifi yalnızca "Travel Blogs" kabul ediyor (bkz. A1.1).

##### Varsayım
- Travelpayouts kataloğunda Türk OTA'sı yok. Bu araştırmada hiçbirine rastlanmadı, ama tam katalog okunamadı.

##### Öneri
- Travelpayouts'u tek sözleşmeyle birden fazla markaya erişmek için kullanın (Agoda, Klook, Tiqets, GetYourGuide). Otel API'si beklemeyin.

##### Açık soru
- Booking.com teklifindeki "travel blog" şartı bir planlama uygulamasını dışarıda bırakıyor mu?

---

### A2. Aktivite

#### A2.1 Viator

##### Doğrulanmış
- Affiliate hesabıyla Basic Access hemen veriliyor: "By creating an affiliate account, you'll immediately get Basic Access to our API." Full Access için "basic qualifications" gerekiyor. Full + Booking seviyesinde komisyon "booked through your API integration" ile kazanılıyor ve Viator'ın ödeme çözümü kullanılıyor. Merchant API ayrı bir çözüm. [R] https://partnerresources.viator.com/?p=1257 (erişim: 10.12.2026)
- Komisyon resmi olarak yayımlanmış: "Viator Affiliates earn 8% commission on any experience booked within 30 days." Komisyon deneyim tamamlandıktan sonra ödeniyor. Kitle büyüklüğü şartı yok. [R] https://partnerresources.viator.com/ (erişim: 10.12.2026)
- Basic Access'te `/modified-since` endpoint'leri kullanılamıyor. Viator iki yaklaşım tanımlıyor: içeriği yerel veritabanında saklamak veya gerçek zamanlı çekmek. [R-dizin] https://partnerresources.viator.com/travel-commerce/managing-product-availability-data/ (erişim: 10.12.2026). API dokümantasyonu: [R] https://docs.viator.com/partner-api/ (erişim: 10.12.2026)
- Ana partner sayfasında AI, LLM veya MCP'den söz edilmiyor.
- **Teknik belge okundu (24.12.2026; ADM-18 bu kurallara göre yazıldı).** Kaynaklar: [R] https://docs.viator.com/partner-api/technical/ ve [R] https://partnerresources.viator.com/travel-commerce/technical-guide/ (erişim: 24.12.2026)
  - **Deneme ortamı var:** `api.sandbox.viator.com`; belge bütün denemelerin orada yapılmasını istiyor. Gerçek ortam `api.viator.com`. Anahtar `exp-api-key` başlığıyla gider.
  - **Basic affiliate'in açabildikleri:** yer listesi, ürün arama, serbest metin arama, tek ürün, tek ürünün fiyat takvimi, etiketler, gezilecek yerler, konumlar, döviz kurları ve satış bildirimleri (`/bookings/modified-since`). Açamadıkları: toplu ürün ve "değişenler" uçları, anlık müsaitlik kontrolü, yorum metinleri, rezervasyon uçları.
  - **Saklama:** arama, ürün ve fiyat yanıtı en çok 1 saat saklanabilir. Yer listesi haftada bir, satış bildirimi saatte bir sorulur.
  - **Sınır:** uç başına, 10 saniyelik pencerede; sayı `RateLimit-*` başlıklarında gelir. 429 ve 503'te `Retry-After` süresi beklenir.
  - **Fiyat:** aramada TL istenebilir. `fromPrice` iki ve daha çok kişilik grupta kişi başı en düşük fiyattır. Tek ürünün fiyat takvimi turu düzenleyenin para biriminde gelir.
  - **Dil:** Türkçe yok; ürün metni İngilizce gelir.
  - **Bağlantı:** `productUrl` olduğu gibi, değiştirilmeden kullanılır; takip bilgisi içindedir. `campaign-value` (en çok 200 karakter) satış bildiriminde geri gelir; satışın hangi tesisten geldiğini bununla buluyoruz.
  - **Yorum metni ve Viator'a özgü içerik** arama motorlarına açılamaz; bu içeriği hiç çekmiyoruz.
- **Hesap ve anahtar (sahip açar; 24.12.2026):**
  - Kayıt: https://partners.viator.com/signup?program=affiliate ; ücretsiz, ziyaretçi ya da takipçi alt sınırı yok. [R] https://partnerresources.viator.com/ (erişim: 24.12.2026)
  - Anahtar: hesapta "Tools → Affiliate API"; önce e-posta doğrulanır. Bu menü yolu 2021 tarihli sayfadan, bugünkü menü farklı olabilir. [R] https://partnerresources.viator.com/travel-commerce/affiliate/basic-access/golden-path/ (erişim: 24.12.2026)
  - Ödeme: banka havalesi ayda bir, en az 50 ABD doları; PayPal haftada bir, alt sınır yok. [R] https://partnerresources.viator.com/ (erişim: 24.12.2026)
  - Doğrulanamadı: kayıt formunda ne sorulduğu, site adresi istenip istenmediği, deneme ortamı için ayrı anahtar gerekip gerekmediği, Türkiye'deki hesaba ödeme ve para birimi.

##### Varsayım
- Viator'da İstanbul ve Kapadokya ürünleri bol. Sapanca–Kartepe ve İğneada için ürün sayısı doğrulanmadı ve muhtemelen az.

##### Öneri
- **MVP aktivite kaynağı #1** (affiliate, Basic Access API). Pilot bölge kapsamı API ile ölçülmeli.

##### Açık soru
- LLM ile özetleme ve başka sağlayıcıyla fiyat kıyası için bir kural var mı? Teknik belgede yok; affiliate sözleşmesi hesap açılınca okunur (doğrulanamadı) **[HUKUK-UZMAN]**. Panelde ikisi de "Bilinmiyor" durur ve kullanılmaz.
- Ürünün satışta olup olmadığı bilgisi 1 saatten uzun tutuluyor (günde bir bakılıyor; fiyat ve metin tutulmuyor). Saklama kuralının bu tek bilgiyi de kapsayıp kapsamadığı sözleşmede sorulacak **[HUKUK-UZMAN]**.

#### A2.2 GetYourGuide

##### Doğrulanmış
- **Partner API kademeleri** (GYG Partner Help Center; sayfa 403 döndü, bilgi arama dizininden): Basic (Teaser) için en az **100.000 aylık web ziyareti veya toplam 50.000 uygulama indirmesi** gerekiyor. Reading seviyesi için Basic'e sahip olmak, **en az 1M aylık ziyaret ve ayda en az 300 rezervasyon** gerekiyor. Partnerin kendi teknik ekibi olması şart. [R-dizin] https://partner.getyourguide.support/hc/en-us/articles/13981133907613-API-integration-and-requirements (erişim: 10.12.2026)
- Erişim token'ını GYG veriyor. Varsayılan limit dakikada 130 çağrı. "please do not scrape the API in an attempt to cache its output." [R] https://github.com/getyourguide/partner-api-spec/wiki/Getting-started (erişim: 10.12.2026)
- Spec'te READ ve BOOKING erişim seviyeleri var. [3P, spec aynası] https://context7.com/getyourguide/partner-api-spec (erişim: 10.12.2026)
- Affiliate komisyonu resmi kaynakta okunamadı. Ağ listelerinde %7–8 ve 30–31 gün cookie geçiyor. [3P]

##### Varsayım
- Supplier tarafındaki Connectivity programı bizim için bir veri kaynağı değil.

##### Öneri
- MVP'de yalnızca affiliate link ve widget kullanın. API'yi Basic eşiğine ulaşıldığında yeniden değerlendirin.

##### Açık soru
- Resmi affiliate komisyonu ve Türkiye trafiği için şartlar nedir?

#### A2.3 Klook

##### Doğrulanmış
- Resmi affiliate sayfası okunamadı (yalnızca başlık geldi). Program doğrudan (affiliate.klook.com) ve ağlar (Travelpayouts, Involve Asia) üzerinden sunuluyor. Komisyonlar üçüncü taraf kaynaklarda çelişkili (%2–5, "up to 4%"). [3P] https://travelpayouts.com/en/offers/klook-affiliate-program (erişim: 10.12.2026)

##### Öneri
- Asya ağırlıklı katalog, Türkiye pilotu için düşük öncelik.

##### Açık soru
- Komisyon, API erişim şartı ve Türkiye kapsamı (hepsi doğrulanamadı).

#### A2.4 Civitatis

##### Doğrulanmış
- "We offer between 8% and 10% commission on each sale, depending on the monthly volume of sales". Ücretsiz turlarda katılımcı başına 1 €. Cookie 30 gün. Affiliate ağlarıyla çalışmıyor. İşleyen, seyahatle ilgili bir web sitesi şart; yalnızca sosyal medya kullanan partnerler kabul edilmiyor. API talep üzerine veriliyor. [R] https://www.civitatis.com/en/affiliates (erişim: 10.12.2026)
- İstanbul'da 60 aktivite listeleniyor. Kapadokya, Bursa ve Efes günübirlik turları var; Sapanca geçmiyor. [R] https://www.civitatis.com/en/istanbul/ (erişim: 10.12.2026)

##### Öneri
- İkincil affiliate kaynağı olarak kullanılabilir. Pilot bölgelere katkısı düşük.

##### Açık soru
- Başvuru için yayında bir web sitesi şart. Bu, lansmandan önce başvuru takvimini etkiler.

#### A2.5 Tiqets

##### Doğrulanmış
- Affiliate: "There're no visitor or order number requirements to become a distributor with Tiqets." Model "Gross Transaction Margin Share", yani komisyon brüt marjdan pay. Widget'larda gerçek zamanlı müsaitlik var. [R] https://www.tiqets.com/en/partner-program/affiliate (erişim: 10.12.2026)
- API: "We consider around 200 orders a month the minimum amount required." Önce Content ve Availability API'leri veriliyor; Booking API için performansa göre inceleme yapılıyor. API ücretsiz: "Our Distributor API is available at no cost". Kendi checkout'unuzu bağlama modeli. [R] https://www.tiqets.com/en/partner-program/api-program/ (erişim: 10.12.2026)

##### Öneri
- Affiliate olarak düşük engelli, ama müze ve bilet ağırlıklı; outdoor için sınırlı. İstanbul çıkışlı planlarda ek kaynak.

##### Açık soru
- Brüt marj payının yüzdesi yayımlanmamış (doğrulanamadı).

#### A2.6 Musement (TUI Musement)

##### Doğrulanmış
- Partner API için önce business@musement.com ile sözleşme gerekiyor. Sandbox kimlik bilgileri sözleşmeden sonra veriliyor. Canlıya geçiş için kontrol listesi, demo ve onay gerekiyor. İki model var: **Merchant** (partner merchant of record olur, özel yetki gerekir) ve **Affiliate** (ödeme Stripe ile alınır, merchant of record Musement'tir; tam entegrasyon veya ödeme için Musement'e yönlendirme). [R] https://partner-api.musement.com/api/partner (erişim: 10.12.2026)
- Affiliate ağlarında %7–7,5 geçiyor. [3P] https://affi.io/m/musement (erişim: 10.12.2026)

##### Öneri
- MVP dışı. Sözleşme gerektiriyor.

#### A2.7 Tedarik tarafı sistemler: Bókun, FareHarbor, Regiondo

##### Doğrulanmış
- **Bókun:** "In 2018, we were acquired by Tripadvisor." "2,600+" global OTA ve reseller bağlı. [R] https://www.bokun.io/about (erişim: 10.12.2026). Marketplace'te reseller operatörü bulup iletişime geçiyor. Sözleşme platform içinde yapılıyor, komisyon taraflar arasında belirleniyor ve operatör reseller erişimini istediği an açıp kapatabiliyor. Partner olmak isteyenler için: "Please contact us below." [R] https://bokun.io/grow/marketplace (erişim: 10.12.2026)
- **FareHarbor:** 250+ OTA'ya API bağlantısı ve 500+ affiliate'li FHDN ağı var; "Become an affiliate" kayıt sayfası mevcut. [R] https://fareharbor.com/tour/distribution (erişim: 10.12.2026). FHDN Affiliate Agreement'ın arama özetine göre External API için yazılı talep ve ayrı bir "API and Data License Agreement" imzası gerekiyor (s.3.3). PDF artık 404 döndürüyor. [R-dizin] https://marketing.fareharbor.com/wp-content/uploads/sites/7068/2025/05/FHDN-Affiliate-Agreement.pdf (erişim: 10.12.2026)
- **Regiondo:** Dağıtım Channel Manager ile yapılıyor ve 200'den fazla OTA'ya bağlanıyor. [3P] https://www.manawa.com/en/partners/articles/regiondo-and-manawa (erişim: 10.12.2026). Reseller'ı operatör Channel Manager'da ekliyor. [3P] https://partner.gokonfetti.com/en/regiondo-api-integration (erişim: 10.12.2026)

##### Varsayım
- Bu sistemlerle küçük operatörlere bağlanmak teknik olarak mümkün, ama her operatörün o sisteme üye olmasını gerektiriyor. Türkiye'deki küçük kano, trekking ve ATV operatörlerinin bu sistemleri yaygın kullandığına dair bir kanıt bulunamadı.

##### Öneri
- MVP dışı. Platform içi rezervasyon fazında Bókun marketplace'i (Tripadvisor ekosistemi) ilk aday olabilir. Bunun ön koşulları merchant of record olmak, acentelik ve paket tur değerlendirmesi. **[HUKUK-UZMAN]**

##### Açık soru
- Pilot bölgelerdeki operatörlerden kaçı Bókun, FareHarbor veya Regiondo kullanıyor? Bu, saha çalışmasında (docs/11) sorulmalı.

---

### A3. Restoran

#### A3.1 TheFork

##### Doğrulanmış
- TheFork Türkiye'ye 2015'te girdi ve 2017'de Türkiye'deki operasyonlarını durdurdu. [3P] https://webrazzi.com/2017/05/16/thefork-turkiyedeki-operasyonlarini-durdurma-karari-aldi/ (erişim: 10.12.2026; haber arama sonucundan, sayfa açılmadı). Affiliate programları Belçika, İtalya, Portekiz ve Fransa için listeleniyor. [3P] https://affi.io/m/thefork (erişim: 10.12.2026)

##### Öneri
- Türkiye için kullanılamaz.

#### A3.2 Tripadvisor Content API

##### Doğrulanmış
- Her ay ilk 5.000 çağrı ücretsiz. Kredi kartı zorunlu, aşan kısım kullandıkça ödenir; ayda 500.000'den fazla çağrı için satış ekibiyle görüşülür. Hotel Pricing API için trafik bilgisiyle e-posta başvurusu gerekiyor. [R] https://tripadvisor-content-api.readme.io/reference/faq (erişim: 10.12.2026)
- Önbelleğe yalnızca Location ID alınabilir. Diğer bütün içerikler için "caching, copying, downloading, storing or indexing content is not permitted". [R] https://docs.terra.tripadvisor.com/docs/caching-policy (erişim: 10.12.2026)
- **API Master Terms** [R] https://docs.terra.tripadvisor.com/docs/api-master-terms (erişim: 10.12.2026):
  - 3.1.2: Model eğitimi ve fine-tuning dahil, "any use of artificial intelligence or machine learning" için lisans yok. Grounding istisnası yalnızca dahili ve ticari olmayan kullanım için geçerli. Diğer AI kullanımları "a separate signed agreement with Tripadvisor" gerektiriyor.
  - 3.4.2(f): İçerik başka içeriklerle birleştirilemez (ör. puan birleştirme). 3.4.5: Benzer UGC ile yan yana gösterilemez.
  - 3.4.2(a): Tripadvisor işareti ve geri link zorunlu. 3.4.2(d): Sıralama değiştirilemez. 3.4.2(k): AI ile üretilen içerikte açık uyarı gösterilmeli.
  - 3.4.4(a): 200 karakterden kısa yorumlar kısaltılamaz. 3.4.4(e): Rakip ürün oluşturulamaz.

##### Öneri
- Weekend Radar'da (LLM anlatımı, kendi sıralamamız, kendi verimizle birleştirme) Tripadvisor içeriği **kullanılmamalı**. Ancak ayrı bir yazılı AI sözleşmesi yapılırsa yeniden değerlendirilebilir. **[HUKUK-UZMAN]**

#### A3.3 Yerli restoran rezervasyon platformları

##### Doğrulanmış
- **Reztoran:** Yayında. Ana sayfada yalnızca İstanbul ilçeleri öne çıkıyor; restoranlar için "Restoranınızı Ekleyin" akışı var. API veya affiliate programından söz edilmiyor. Sapanca, Kocaeli ve İğneada geçmiyor. [R] https://www.reztoran.com/ (erişim: 10.12.2026). 2016'da ayda 8 bin online rezervasyon alındığı haber olmuştu (eski veri). [3P] https://webrazzi.com/2016/02/19/reztoran-uzerinden-aylik-8-bin-online-restoran-rezervasyonu-yapiliyor/ (erişim: 10.12.2026)
- **Rezervem:** Restoranlar için rezervasyon ve no-show yönetimi yazılımı (B2B). 2026 tarihli bir habere göre 300'den fazla restoran ve hospitality markasıyla çalışıyor ve "Rezervem AI" adlı bir ürün duyurdu. [3P] https://paradergi.com.tr/girisimcilik/2026/06/16/restoran-sektorunde-yeni-gelir-modeli (erişim: 10.12.2026)
- **Google ile Rezervasyon:** Google Haritalar'da masa rezervasyonu yapılabiliyor. [R] https://www.google.com/maps/reserve?hl=tr (erişim: 10.12.2026). Ortak entegrasyon tarafı araştırılmadı.

##### Varsayım
- Pilot bölgelerdeki (Sapanca, İğneada) restoranlar online rezervasyon platformlarında neredeyse hiç yok. Rezervasyon telefon veya WhatsApp ile yapılıyor.

##### Öneri
- MVP'de restoran katmanı kendi doğrulanmış verimizle kurulmalı (telefon, WhatsApp, Google Haritalar linki). Reztoran ile İstanbul için ortaklık görüşmesi yapılabilir.

##### Açık soru
- Reztoran ve Rezervem'in ortak API'si var mı? (doğrulanamadı)

---

### A4. 01-analysis.md iddialarının yeniden kontrolü

| 01-analysis iddiası | Bugünkü durum | Değişiklik |
|---|---|---|
| Viator Basic Access hemen ve ücretsiz; rezervasyon viator.com'da | Doğru. Ek olarak %8 komisyon ve 30 günlük cookie resmi olarak yayımlanmış | Teyit + ek bilgi |
| Booking Demand API: Managed Affiliate Partner ve sözleşme şart; "düz affiliate linkleri kullanılmalı" | Demand API şartı aynı. **Değişen:** doğrudan affiliate programı Haziran 2025'te kapandı; giriş artık CJ / Awin üzerinden, cookie session bazlı. **Yeni:** Booking.com MCP server var, ama Demand API key istiyor | Kısmen değişti |
| trivago MCP: ticari kullanım şartları doğrulanmadı | MCP sayfasında hâlâ şart yok. trivago'nun genel şartları "personal, non-commercial use" diyor ([R-dizin]) | Risk arttı |
| trivago FastConnect tedarik tarafı API'si | Doğru | Teyit |
| GetYourGuide "100k ziyaret / 50k indirme" DOĞRULANMADI | GYG'nin resmi Partner Help Center makalesinde bu eşik geçiyor (Basic / Teaser). Sayfa 403 döndüğü için [R-dizin]. Ek olarak Reading seviyesi için 1M ziyaret ve ayda 300 rezervasyon | Büyük olasılıkla doğru; "kısmen doğrulandı" |
| Arz tablosu: "Booking veya Otelz affiliate linkleri" | Otelz'in affiliate programı bulunamadı; Admitad'daki program kapalı görünüyor. Booking'in Türkiye durumu belirsiz | Varsayım zayıfladı |
| trivago "direct API davetle" (üçüncü taraf kaynak) | Bu turda yeniden doğrulanmadı | Açık |

---

### A5. MVP için önerilen sağlayıcı seti

#### A5.1 Affiliate yönlendirme (MVP)

| Katman | Sağlayıcı | Gerekçe | Koşul |
|---|---|---|---|
| Aktivite (ana) | **Viator** (Basic Access API + link) | Onaysız API, %8, canlı müsaitlik | Pilot bölge kapsamı ölçülmeli |
| Aktivite (ek) | **Civitatis**, **Tiqets**, **GetYourGuide** (link / widget) | Düşük engel; İstanbul çıkışlı planlar | Civitatis için yayında bir site şart |
| Otel | **Agoda Partners** | Doğrudan kayıt, komisyon yayımlanmış | 4.3.2'deki veri birleştirme yasağı nedeniyle yalnızca dışarı link **[HUKUK-UZMAN]** |
| Otel | **Expedia Group Travel Creator** (Hotels.com, Vrbo dahil) | Tek hesapta üç marka, "up to 4%" | Türkiye'den başvuru kabulü doğrulanmalı |
| Otel | **Booking.com (CJ)** | En geniş envanter | CJ onayı ve Türkiye hukuki durumu **[HUKUK-UZMAN]** |
| Kamp / bungalov | Ticari sağlayıcı yok | Pilot bölgelerde arz yok | Elle doğrulanmış veri; Kampyeri.org ile ortaklık araştırılabilir |
| Restoran | Ticari sağlayıcı yok | TheFork Türkiye'de yok; Tripadvisor şartları uygun değil | Kendi verimiz ve tesisin kendi kanalı |

#### A5.2 Platform içi rezervasyon (MVP dışı, ertelendi)

| Sağlayıcı | Ön koşul |
|---|---|
| Viator Full + Booking / Merchant | Onay, sertifikasyon, PCI uyumu (01-analysis) |
| Tiqets Booking API | Ayda ~200 sipariş, performans incelemesi |
| Musement Merchant | Sözleşme, demo, go-live onayı |
| Expedia Rapid | Partner onayı, site review, BDM |
| Bókun / FareHarbor / Regiondo reseller | Operatörlerin bu sistemlerde olması, sözleşme |
| Ortak ön koşul | Merchant of record olmak, acentelik belgesi, paket tur ve tevkifat değerlendirmesi **[HUKUK-UZMAN]** |

---

### A6. Onay veya başvuru gerektirenler ve tahmini engeller

"Tahmini engel" sütunu **Varsayım**'dır: yayımlanmış kriterlerden çıkarılmıştır, sağlayıcı teyidi yoktur.

| Sağlayıcı | Gerekli adım | Belgelenmiş şart | Tahmini engel |
|---|---|---|---|
| Booking.com Affiliate | CJ (veya Awin) başvurusu | Ağın onayı; Travelpayouts'ta yalnızca travel blog | Orta: Türkiye bölgesi ve hukuki durum belirsiz |
| Booking.com Demand API / MCP | Account manager ve sözleşme | Managed Affiliate Partner | Yüksek: trafik olmadan pratikte ulaşılamaz |
| Expedia Travel Creator | Başvuru (bazı kanallarda davet) | Expedia takdirine bağlı | Orta: Türkiye uygunluğu bilinmiyor |
| Expedia Rapid | Partner başvurusu ve site review | "case by case", BDM onayı | Yüksek |
| Agoda Partners | Online kayıt | Sözleşmeyi kabul etmek; fiyat karşılaştırma API'si için ek şartlar | Düşük (link) / Orta (API) |
| trivago MCP (ticari) | Yazılı izin | Şart yayımlanmamış | Belirsiz; hukuki risk |
| Airbnb | Creators başvurusu | Publisher programı ve API kapalı | Yüksek |
| Otelz, Etstur ve diğer Türk OTA'ları | Doğrudan iş geliştirme | Açık program yok | Orta–yüksek |
| Viator Full / Booking | Yükseltme talebi | "basic qualifications", sertifika | Orta |
| GetYourGuide API | Partner portalı başvurusu | 100k ziyaret / 50k indirme (Basic); 1M + 300 rezervasyon (Reading) | Yüksek (MVP aşamasında) |
| Civitatis | Doğrudan başvuru | Yayında bir seyahat sitesi, yalnızca sosyal medya kabul edilmiyor | Düşük (site yayına alındıktan sonra) |
| Tiqets API | Başvuru ve inceleme | Ayda ~200 sipariş | Orta–yüksek |
| Musement | Sözleşme | İmzalı sözleşme | Yüksek |
| Bókun / FareHarbor / Regiondo | Partnerlik ve operatör bağlantısı | Operatörün sistemde olması; FareHarbor'da ayrı API lisansı | Yüksek (Türkiye'de yaygınlık bilinmiyor) |
| Tripadvisor Content API (AI kullanımı) | Ayrı yazılı sözleşme | 3.1.2 | Çok yüksek |

---

### A7. Doğrulanamayanlar (özet)

- Booking.com'un resmi komisyon oranı. CJ'de Türkiye bölgesi var mı? 2017 kararının bugünkü durumu.
- Expedia Group'ta Türkiye'den başvuru uygunluğu; şart metninin okunmayan son kısmı (AI ve önbellek); Rapid'in merchant modeli.
- Agoda fiyat karşılaştırma API'sinin şartları; FAQ'deki "60% on margin" ifadesi.
- trivago MCP'nin ticari kullanım şartları; trivago'nun Türkiye affiliate programı; "direct API davetle" iddiası.
- Airbnb API durumu (yalnızca üçüncü taraf kaynak); Creators programında Türkiye uygunluğu.
- Hipcamp'in resmi komisyonu; Pitchup'ın affiliate programı ve Türkiye'deki tesis sayısı; Campspace'in Türkiye kapsamı.
- Otelz, Etstur, Tatilbudur, Jolly, Setur, Tatilsepeti ve Enuygun'un affiliate programları (hiçbiri bulunamadı). Gelir Ortaklığı ve ReklamAction'daki seyahat reklamverenleri.
- Travelpayouts'un tam kataloğu ve Türk markaları.
- Viator sandbox'ı, önbellek ve AI kuralları; Viator ve GetYourGuide'ın Sapanca, Kartepe ve İğneada ürün kapsamı.
- GetYourGuide'ın resmi affiliate komisyonu; Klook'un komisyonu, API şartları ve Türkiye kapsamı; Musement'in komisyonu; Tiqets'in marj payı.
- Bókun, FareHarbor ve Regiondo'nun Türkiye'deki kullanımı.
- TheFork'un bugün Türkiye'de olmadığı (yalnızca 2017 haberi var); Reztoran ve Rezervem'in API'si.

---

### A8. Otel API'si veren aracılar ve yönlendirme API'leri (24.12.2026)

Bu sağlayıcılar önceki turda incelenmemişti. Erişim tarihi hepsinde 24.12.2026.

**Doğrulanmış**

| Sağlayıcı | Erişim | Deneme ortamı | Ücret | Kim tahsil ediyor | Saklama ve karşılaştırma | Türkiye |
|---|---|---|---|---|---|---|
| **Nuitée Connect** (eski LiteAPI) | Hesap açmak yeter; üretim anahtarı için kredi kartı. Trafik şartı sayfada yok ([anahtar](https://docs.nuitee.com/docs/getting-a-sandbox-key.md), [SSS](https://docs.nuitee.com/docs/faq)) | Ücretsiz, kartsız; saniyede 5 istek | Arama ve rezervasyon ücretsiz; 5000:1 arama/rezervasyon oranını aşan arama ücretli olabilir ([fiyat](https://docs.nuitee.com/reference/api-pricing-usage-costs)) | Ödeme bileşeni ya da hazır site kullanılırsa Nuitée; payı biz belirleriz, haftalık ödenir ([gelir](https://docs.nuitee.com/docs/revenue-management-and-commission)) | Saklama süresi sayfada yok. Önerilen satış fiyatının altı herkese açık gösterilemez. **Şart sayfası okunamadı (429)** | Sayfalarda geçmiyor; örnek para birimi listesinde TL yok |
| **Hotelbeds** | Kayıtla deneme anahtarı; canlı için sertifika ve ticari anlaşma ([belge](https://developer.hotelbeds.com/documentation/getting-started/)) | Günde 50 istek | Yazmıyor | Sayfada açık değil | Otel içeriği **saklanmak zorunda**, haftada bir yenilenir ([sertifika](https://developer.hotelbeds.com/documentation/hotels/knowledge-base/certification-process/)) | Yazmıyor |
| **RateHawk / ETG** | Sertifika (14–30 gün) ve ortaklık sözleşmesi ([sertifika](https://docs.emergingtravel.com/docs/certification/)) | Var, sınırlı demo oteller | Yazmıyor | Affiliate sözleşmede ETG, B2B'de ortak ([şartlar](https://docs.emergingtravel.com/docs/integration-requirements/)) | Otel sayfası ve ön rezervasyon yanıtı önbelleğe alınamaz | Yazmıyor |
| **Duffel Stays** | "Bize ulaşın"; açık kayıt doğrulanamadı ([sayfa](https://duffel.com/stays)) | Var | Konaklama başına kâr payı, oran yazmıyor ([fiyat](https://duffel.com/pricing)) | Sayfada yok | Sayfada yok | Yazmıyor |
| **Expedia Travel Redirect API** | Hesap ve anahtar; onay şartı sayfada yok ([sayfa](https://developers.expediagroup.com/travel-redirect-api)) | Doğrulanamadı | Doğrulanamadı | Expedia (kendi sitesinde) | Doğrulanamadı | TÜRSAB'ın erişim engeli istediği siteler arasında (PAZAR 13.5) |
| **Stay22** | API'de yeni kayıt durdurulmuş; bağlantı ve harita herkese açık ([belge](https://dev.stay22.com/docs)) | Yok | Ücretsiz; oran yazmıyor | Satıcı (Booking.com, Expedia, Hotels.com) | Fiyat saklanamaz; konaklama veritabanı kurulamaz ([kural](https://dev.stay22.com/docs/api/concepts/caching)) | Yazmıyor |
| **Amadeus Self-Service** | **Kapandı.** Portal 17.07.2026'da kapatıldı ([PhocusWire](https://www.phocuswire.com/amadeus-shut-down-self-service-apis-portal-developers) duyuru, tarih üçüncü taraf) | — | — | — | — | — |
| **Skyscanner Travel API** | Ayda 100.000'den fazla ziyaret ve marka uyumu ([ölçüt](https://skyscannerpartnersupport.zendesk.com/hc/en-us/articles/10881149122717-What-is-the-acceptance-criteria-for-the-Travel-API), 2023) | — | — | Satıcı | — | — |
| **HotelRunner** | Kanal ve teknoloji ortaklığı başvuruyla; AI erişim programı başvurulu ([bilgi](https://hotelrunner.com/llms.txt)) | Başvurudan sonra | Yazmıyor | — | — | Yerli; 64.000'den fazla tesis (şirket beyanı, dünya toplamı) |

- **Viator** ([seviyeler](https://partnerresources.viator.com/travel-commerce/levels-of-access/)): Basic onaysız ve hemen; tek ürün, arama özeti, tek ürünün fiyat ve müsaitliği var. Toplu veri, yorum metni ve ödeme yok; satış viator.com'da. Yorum içeriği dizine eklenemez ([kural](https://partnerresources.viator.com/travel-commerce/managing-product-availability-data/)).
- **trivago:** belgelenen API'ler (FastConnect, Conversion) otel ve OTA tarafı içindir. MCP'de anahtar istenmiyor, ticari kullanım izni sayfada yazmıyor ([MCP](https://mcp.trivago.com/docs)). Ticari kullanım için yazılı izin gerekir.
- **Booking.com Demand API:** ön koşul değişmedi: Managed Affiliate Partner, imzalı sözleşme, account manager ([ön koşul](https://developers.booking.com/demand/docs/getting-started/prerequisites)).

**Varsayım**
- Nuitée'nin kendini satıcı (merchant of record) yapması, bizim tahsilat ve acenta yükümüzü azaltır. Hukuki karşılığı sorulmadı **[HUKUK-UZMAN]**.

**Öneri**
- Aktivite için ilk bağlantı Viator Basic; otel için ilk deneme Nuitée'nin ücretsiz deneme anahtarı.
- Hotelbeds, RateHawk ve Duffel ikinci dalga: sözleşme ve sertifika ister.
- trivago ve Booking.com bugün teknik değil, sözleşme işidir; başvuruyu sahip yapar.

**Açık soru**
- Nuitée'nin pilot bölgelerdeki otel sayısı, TL desteği, Türkiye'ye ödeme ve karşılaştırma kuralı.

---

## B. Açık veri, harita, POI, rotalama ve hava durumu

### B0. Özet matris

| Kaynak | Ücret / ücretsiz katman | Limit | Lisans ve atıf | Ticari kullanım | Önbellek / saklama | MVP uygunluğu |
|---|---|---|---|---|---|---|
| **Open-Meteo (ücretsiz API)** | Ücretsiz | 600/dk, 5.000/saat, 10.000/gün, 300.000/ay | Veri CC BY 4.0; verinin gösterildiği her yerde link | **Hayır** (abonelik veya reklam içeren uygulama ticari sayılıyor) | Kural yok | Yalnızca geliştirme ve prototip |
| **Open-Meteo (API Standard/Professional)** | Fiyat resmi sayfada görüntülenemedi; resmi blog (2023): $29 ve $99/ay | 1M ve 5M çağrı/ay | CC BY 4.0 | Evet | Kural yok | **Evet (önerilen)** |
| **MGM** | Ücretli ürünler (ör. il tahmin raporu 1.900 TL); açık API bulunamadı | — | Site içeriği izinsiz kopyalanamaz | Ancak sözleşmeyle (doğrulanamadı) | — | Hayır |
| **OpenWeather** | Free: 60/dk, 1M/ay; One Call: 1.000/gün ücretsiz, sonra $0,0015/çağrı; Startup $40/ay | Plana göre | **ODbL**, "© OpenWeather" atfı | Evet | Belirtilmemiş (ODbL share-alike!) | Yedek sağlayıcı |
| **Tomorrow.io** | Free katman var (üçüncü taraf: 500/gün, 25/saat, 3/sn) | — | Sözleşme | **Self-servis hesapta ticari kullanım yasak** | Ham veri saklanamaz | Hayır |
| **OSM verisi** | Ücretsiz | — | ODbL; görünür "© OpenStreetMap" atfı | Evet | Serbest | Evet (share-alike riski yönetilerek) |
| **Nominatim (OSMF sunucusu)** | Ücretsiz | En fazla 1 istek/sn; autocomplete yasak | ODbL atfı | Yasak değil, garanti yok | Önbellek **zorunlu** | Yalnızca düşük hacim; üretimde kendi kurulum ya da ticari sağlayıcı |
| **Overpass (overpass-api.de)** | Ücretsiz | ~10.000 istek/gün, ~1 GB/gün (kılavuz) | ODbL | **Ticari uygulamada politikaya aykırı** | — | Hayır (kendi kurulum ya da extract) |
| **OSM tile sunucusu** | Ücretsiz | Bulk/prefetch/offline yasak | Görünür atıf | Yasak değil; erişim her an kesilebilir, SLA yok | En az 7 gün önbellek | Hayır (üretimde) |
| **Overture Maps Places** | Ücretsiz (S3/Azure) | — | Çoğunlukla CDLA-Permissive-2.0; Foursquare kısmı Apache 2.0; sağlayıcı bazlı atıf | Evet (share-alike yok) | Serbest | **Evet (aday veri)** |
| **Foursquare OS Places** | Ücretsiz (hesap/token ve HF koşul onayı gerekli) | — | Apache 2.0 | Evet | Serbest | Evet (aday veri) |
| **Foursquare Places API** | 10.000 ücretsiz Pro çağrı (sayfada çelişkili bir 500 eşiği de var); Pro $15 / 1.000 | — | "Powered by Foursquare" | Evet, rakip olmamak koşuluyla | Arama özeti: PAYG hesapta önbellek yok | Sınırlı |
| **Google Places API (New)** | Place Details Essentials 10.000/ay ücretsiz, sonra $5 / 1.000; Text/Nearby Search Pro $32 / 1.000 | — | Google Maps logosu veya metni | Evet | **Yalnızca place_id süresiz, lat/lng 30 gün**; içerik indekslenemez ve saklanamaz | Yalnızca canlı gösterim; **veri tabanı kaynağı olamaz** |
| **Mapbox** | Web 50.000 harita yükleme/ay ücretsiz; Directions 100.000/ay ücretsiz | Geocoding 1.000/dk | Ürün şartları | Evet | Temporary geocoding önbelleğe alınamaz; permanent $5 / 1.000 | Evet (harita gösterimi) |
| **OSRM demo** | Ücretsiz | 1 istek/sn | — | **Hayır (ticari olmayan)** | — | Hayır; **kendi kurulum evet** (BSD-2) |
| **OpenRouteService (barındırılan)** | Ücretsiz plan var | Günlük kota doğrulanamadı | Yazılım GPL-3.0/LGPL-3.0 | Ücretsiz planda doğrulanamadı | — | Belirsiz; kendi kurulum mümkün |
| **GraphHopper (barındırılan)** | Free 500 kredi/gün; Basic €69/ay | Plana göre | Motor Apache 2.0 | **Free planda hayır**; Basic ve üstünde evet | — | Ücretli planla ya da kendi kurulumla |
| **Google Routes API** | Compute Routes Essentials 10.000/ay ücretsiz, sonra $5 / 1.000 | — | Google şartları | Evet | GMP kısıtları | Pahalı; MVP'de gerek yok |
| **Valhalla** | Ücretsiz (kendi kurulum) | — | MIT | Evet | — | Evet (kendi kurulum) |
| **DKMP (milli/tabiat parkları)** | — | — | Lisans belirtilmemiş | İzin gerekir (varsayım) | — | Referans; elle doğrulama için |
| **OGM (orman parkları, E-Harita)** | — | — | E-Harita: ticari kullanım yasak | Hayır (E-Harita) | — | Referans |
| **KTB belgeli tesis arama** | Ücretsiz sorgu | — | Lisans belirtilmemiş | Belirsiz | — | Doğrulama aracı (toplu veri değil) |
| **İBB Açık Veri** | Ücretsiz | — | İBB Açık Veri Lisansı v1.0 (CC BY 4.0 uyumlu) | Evet | Serbest | Evet (İstanbul çıkışlı veriler) |
| **Splitwise API** | — | "Lenient" ama belirsiz | Splitwise API şartları | **Hayır (ticari ve ücretli hizmette yasak)** | — | **Hayır** |

---

### B1. Hava durumu

#### B1.1 Open-Meteo

**Doğrulanmış**
- Ücretsiz API yalnızca ticari olmayan kullanım içindir: "You may only use the free API services for non-commercial purposes." Abonelik ya da reklam içeren uygulamalar ticari sayılıyor ve ücretli plan gerektiriyor. [Terms](https://open-meteo.com/en/terms) (erişim: 10.12.2026)
- Ücretsiz katman limitleri: 600 çağrı/dk, 5.000/saat, 10.000/gün, 300.000/ay. Limitler IP ve uygulama başına uygulanıyor. [Terms](https://open-meteo.com/en/terms), [Pricing](https://open-meteo.com/en/pricing) (erişim: 10.12.2026)
- Ticari planlar: API Standard 1M çağrı/ay, API Professional 5M çağrı/ay, API Enterprise 50M+ çağrı/ay. Dakika, saat ve gün limiti yok. Standard planda historical, climate, ensemble ve satellite radiation API'leri **yok**; bunlar Professional ve üstünde. Ücretli planlarda "99.9% uptime target" var, ama bu garanti verilmiş bir SLA değil, bir hedef. Sunucular Avrupa ve Kuzey Amerika'da. [Pricing](https://open-meteo.com/en/pricing) (erişim: 10.12.2026)
- Fiyat resmi pricing sayfasında görüntülenemedi (sayfa "fixed monthly price" diyor, tutar metinde yok). Open-Meteo'nun resmi blogu (12.06.2023) Standard'ı $29/ay, Professional'ı $99/ay olarak duyurmuştu. [Substack](https://openmeteo.substack.com/p/api-subscriptions-for-commercial) (erişim: 10.12.2026)
- Veri lisansı CC BY 4.0. Atıf şartı: "You must include a link next to any location Open-Meteo data are displayed." Örnek metin: "Weather data by Open-Meteo.com". Kaynak kod AGPLv3. Alt kaynakların (DWD, ECMWF, MET Norway vb.) kendi lisansları var; UK Met Office verisi CC BY-SA olarak etiketlenmiş. [Licence](https://open-meteo.com/en/licence) (erişim: 10.12.2026)
- Sunucu logları 90 gün sonra siliniyor; önbellek veya saklama kısıtı yok. [Terms](https://open-meteo.com/en/terms) (erişim: 10.12.2026)
- Çok yüksek hacimde (milyarlarca çağrı) açık kaynak sunucunun kendi altyapında çalıştırılması öneriliyor. [Pricing](https://open-meteo.com/en/pricing) (erişim: 10.12.2026)

**Varsayım**
- Üçüncü taraf bir inceleme (Haziran 2026) €29 ve €99/ay fiyatlarını veriyor. Para biriminin USD'den EUR'ya geçtiği düşünülüyor, ama doğrulanamadı. [ki-syndikat.de](https://www.ki-syndikat.de/tools/open-meteo/) (üçüncü taraf, erişim: 10.12.2026)
- Weekend Radar hava verisini grid hücresi (ör. 0,1°) ve saat bazında önbelleğe alırsa, pilot bölgeler için 1M çağrı/ay yeterli olur. Bu, trafik varsayımına bağlı bir tahmin.
- Türkiye kapsamı: ECMWF ve DWD ICON gibi global ve Avrupa modelleri Türkiye'yi kapsıyor. Yerel doğruluk (özellikle Karadeniz kıyısındaki İğneada'nın mikroklimasında) ölçülmedi.

**Öneri**
- MVP'de **API Standard** ile başlanmalı; ücretsiz API yalnızca geliştirme ortamında kullanılmalı. Uygulamada abonelik veya reklam olacaksa ücretsiz API'yi üretimde kullanmak açıkça şart ihlali.
- "Weather data by Open-Meteo.com" atfı, verinin gösterildiği her kartın yanına konmalı.
- UK Met Office (CC BY-SA) modeli seçilmemeli ya da hangi modellerin kullanıldığı sabitlenmeli; share-alike'ın ham veri saklamaya etkisi **[HUKUK-UZMAN]**.

**Açık soru**
- Güncel fiyat ve para birimi (resmi sayfa JS ile yükleniyor, metin olarak okunamadı).
- Self-hosting'de ticari kullanımda veri lisansı zinciri: alt kaynak lisansları, Open-Meteo şartlarının yerini alıyor mu? **[HUKUK-UZMAN]**

#### B1.2 Meteoroloji Genel Müdürlüğü (MGM)

**Doğrulanmış**
- MGM'nin "Ücretli Ürünler" sayfasında açık veya ücretli bir **API, web servisi ya da XML beslemesi bulunmuyor**. Ürünler rapor ve abonelik olarak satılıyor. 2026 fiyat örnekleri: "İllere özel hava tahmin raporu (1 sayfa)" 1.900 TL, "Özel rapor" 9.400 TL, "Ulusal yayın yapan tv kuruluşları için bütün illerin 5 günlük hava tahmin raporu (aylık)" 27.000 TL. Ödeme banka havalesiyle yapılıyor; iletişim pazarlama@mgm.gov.tr. [Ücretli Ürünler](https://mgm.gov.tr/site/urunler.aspx) (erişim: 10.12.2026)
- Sayısal hava tahmini (SHT) ürünlerinin fiyatları ayrı bir PDF'te ("2026 YILI OPERASYONEL SAYISAL HAVA TAHMİNİ (SHT) ÜRÜN FİYATLANDIRMASI"); dosya indirme kısıtı nedeniyle incelenmedi. [SHT](https://mgm.gov.tr/site/urunler.aspx?u=sht) (erişim: 10.12.2026)
- Veri satışı MEVBİS (Meteorolojik Veri-Bilgi Sunum ve Satış Sistemi) üzerinden ve e-Devlet ile yapılıyor; Döner Sermaye kararıyla fiyatlanan veriler bilgi edinme ücret tarifesinin dışında. [Bilgi Edinme](https://mgm.gov.tr/site/bilgi-edinme.aspx?r=l) (erişim: 10.12.2026)
- Site yasal uyarısı: içerik "önceden izin alınmadan ve kaynak gösterilmeden ... değiştirilemez, kopyalanamaz, çoğaltılamaz", "yeniden yayımlanamaz ... dağıtılamaz". [Yasal Uyarı](https://www.mgm.gov.tr/site/yasal-uyari.aspx) (erişim: 10.12.2026)

**Varsayım**
- mgm.gov.tr'nin arka planda kullandığı JSON uç noktalarının kullanımı yasal uyarıya göre izinsiz kopyalama ve dağıtım sayılır; bu bir scraping yoludur ve **kullanılmamalı**.
- apis.io MGM'nin API ile tahmin ve uyarı sunduğunu yazıyor; resmi kaynakta karşılığı bulunamadı. [apis.io](https://apis.io/providers/mgm/) (üçüncü taraf, erişim: 10.12.2026)

**Öneri**
- MVP'de MGM kullanılmamalı. Meteorolojik uyarılar (turuncu/kırmızı kod) ürün için değerliyse, MGM Pazarlama Birimi'nden yazılı teklif ve yeniden dağıtım izni istenmeli.

**Açık soru**
- MGM, ticari bir uygulamaya tahmin ve uyarı verisini makine-okunur biçimde lisanslıyor mu, hangi bedelle? (doğrulanamadı)
- MGM uyarılarının (ör. meteouyari) yeniden yayımlanma koşulları. (doğrulanamadı)

#### B1.3 OpenWeather (OpenWeatherMap)

**Doğrulanmış**
- Free plan: 60 çağrı/dk, 1.000.000 çağrı/ay (Current Weather, Forecast, Air Pollution, Geocoding). One Call (v4.0 aboneliği): günde ilk 1.000 çağrı ücretsiz, sonrası çağrı başına $0,0015 (£0,0012). One Call 3.0 yakında kullanımdan kalkacak. [price.md](https://openweathermap.org/price.md) (erişim: 10.12.2026)
- Sabit aylık planlar: Startup $40 (600/dk, 10M/ay), Developer $180, Professional $470, Expert $1.200; KDV hariç. [full-price](https://openweathermap.org/full-price) (erişim: 10.12.2026)
- Free ve self-servis ücretli planlar **ODbL** altında. Kamuya gösterimde "Weather data © OpenWeather" atfı zorunlu; yalnızca dokümantasyonda veya kodda verilen atıf yeterli değil. Ticari kullanıma izin var. Enterprise ayrı lisansla veriliyor ve atıf istemiyor. [Guide](https://openweathermap.org/guide.md) (erişim: 10.12.2026)

**Varsayım**
- ODbL'in share-alike yükümlülüğü OpenWeather verisini saklayıp kendi veritabanımızla birleştirdiğimizde de geçerli olabilir (OSM bölümündeki analiz burada da geçerli). **[HUKUK-UZMAN]**

**Öneri**
- Open-Meteo için yedek ya da ikinci kaynak olarak kullanılabilir; hava verisi kalıcı olarak saklanmamalı, gösterim anında çekilmeli.

**Açık soru**
- ODbL'in hava verisi gibi sürekli güncellenen bir akışa uygulanmasında "Derivative Database" eşiği. **[HUKUK-UZMAN]**

#### B1.4 Tomorrow.io

**Doğrulanmış**
- Hizmet şartları md. 1.5: "Commercial use is strictly prohibited in the case of evaluation, proof of concept," ve sitede açılan self-servis hesaplar ("self-generated accounts originated on Company's website") için de ticari kullanım yasak. md. 8.1.14: değiştirilmemiş Datafeed'in saklanması veya kopyalanması siparişte izin verilmedikçe yasak. md. 8.1.3: rakip ürün geliştirme yasak. [ToS](https://www.tomorrow.io/terms-of-service/) (erişim: 10.12.2026)

**Varsayım**
- Free limitleri 500 istek/gün, 25/saat, 3/sn (resmi destek sayfası 403 döndürdü; arama özeti ve üçüncü taraf kaynaklar). [activepieces](https://www.activepieces.com/blog/weather-api-free-6-options-compared-by-limits-2026) (üçüncü taraf, erişim: 10.12.2026)

**Öneri**
- MVP'de kullanılmamalı. Ücretsiz plan ticari ürüne uygun değil; Enterprise fiyatı yayımlanmıyor.

**Açık soru**
- Enterprise fiyatı. (doğrulanamadı)

---

### B2. Harita ve POI

#### B2.1 OpenStreetMap verisi (ODbL)

**Doğrulanmış**
- OSM verisi ODbL ile lisanslı. "If you alter or build upon our data, you may distribute the result only under the same license." Atıfta OpenStreetMap'e kredi verilmesi ve verinin ODbL altında olduğunun belirtilmesi gerekiyor. [Copyright](https://www.openstreetmap.org/copyright) (erişim: 10.12.2026)
- ODbL tanımları ve maddeleri: Derivative Database "translation, adaptation, arrangement, modification" içerir; Collective Database veritabanının değiştirilmemiş halinin bağımsız veritabanlarıyla bir arada bulunmasıdır; Produced Work ise veritabanının tamamından ya da esaslı bir kısmından üretilen görsel, metin vb. eserdir. md. 4.4: kamuya kullandırılan (Publicly Use) her Derivative Database yalnızca ODbL ile sunulabilir. md. 4.5: Collective Database ve Produced Work share-alike'ı tetiklemez. md. 4.6: kamuya sunulan bir Derivative Database'in **ya da ondan üretilmiş bir Produced Work'ün** alıcılarına veritabanının makine-okunur kopyası veya değişiklik dosyası teklif edilmeli. [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (erişim: 10.12.2026)
- **Produced Work Guideline** (OSMF, 2014-06-06): harita görüntüleri (PNG/JPG/SVG/PDF, raster) genellikle Produced Work; veritabanı dökümleri değil. Çıktının amacı orijinal veriyi çıkarmaya yönelikse Produced Work değil, veritabanı sayılır. Produced Work bir Derivative Database'den üretildiyse alttaki veritabanının da yayımlanması gerekir. [Produced Work Guideline](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Produced_Work_-_Guideline) (erişim: 10.12.2026)
- **Collective Database Guideline** (OSMF, 2016-06-17): bir veri tipi için belirli bir bölgesel kesitte verinin tamamı OSM'den ya da tamamı OSM dışından geliyorsa iki veri kümesi "bağımsız" sayılır ve share-alike yalnızca OSM kısmına uygulanır. Güvenli örüntüler: çapraz referans yok; bir feature tipinin bölgede tamamen değiştirilmesi; OSM'de olmayan bir tipin eklenmesi; bir **özelliğin (property)** tamamen OSM dışı veriyle eklenmesi veya değiştirilmesi. Kılavuzun örnekleri:
  - Restoran telefon numaraları bizden geliyor ve OSM restoranlarına bağlanıyorsa telefon verimiz share-alike'a tabi değil.
  - Ama **"kendi restoran listenizi OSM ile birleştirip mükerrerleri temizlerseniz"** bu durum kılavuzun kapsamı dışında kalır ve verinizin "may be subject to the ODbL share-alike terms."
  
  [Collective Database Guideline](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Collective_Database_Guideline_Guideline) (erişim: 10.12.2026)
- **Substantial Guideline** (OSMF, 2014-06-06): tek seferlik ve tekrarlanmayan 100 feature altı bir çıkarım esaslı (substantial) sayılmıyor. 100'ün üstü yalnızca sistematik olmayan, nitel bir seçimse esaslı sayılmayabilir. "Bir bölgedeki tüm yeme-içme yerleri" gibi bir seçim sistematik sayılıyor. Tekrarlanan küçük çıkarımlar tek büyük çıkarım sayılıyor. [Substantial Guideline](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Substantial_-_Guideline) (erişim: 10.12.2026)
- **Geocoding Guideline** (OSMF, 2017-08-24): tekil geocoding sonuçları esaslı olmayan çıkarımlardır; yeni bir veritabanına toplanmadıkça tescilli veriyle birlikte saklanabilir. Yalnızca isim, adres ve koordinattan oluşan, sistematik olmayan koleksiyonlar esaslı değildir. Ama koleksiyon "general purpose geodatabase" olarak kullanılırsa sistematik toplama sayılır. [Geocoding Guideline](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Geocoding_-_Guideline) (erişim: 10.12.2026)
- **Attribution Guidelines** (OSMF, 2021-06-25): atıf etkileşim gerektirmemeli ve haritanın köşesinde ya da yanında görünür olmalı. Haritayla etkileşimde veya 5 saniye sonra küçülebilir, ama lisans bilgisi bulunabilir kalmalı. Geocoder'lar, rotalama motorları ve bunları kullanan uygulamalar OSM'ye atıf yapmalı; üretilen rota talimatları Derivative Database oluşturmadıkça ayrıca atıf taşımak zorunda değil. [Attribution Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) (erişim: 10.12.2026)

**Varsayım**
- Weekend Radar'ın "doğrulanmış tesis veritabanı" OSM'deki `tourism=camp_site` gibi kayıtlarla eşleştirilir, birleştirilir ve tekilleştirilirse, Collective Database kılavuzundaki "restoran listesi + OSM + mükerrer temizleme" örneğine birebir benzer. Bu durumda kamuya sunulan birleşik veritabanı Derivative Database sayılabilir ve md. 4.6 gereği (değişikliklerle birlikte) ODbL altında paylaşılması gerekebilir. **[HUKUK-UZMAN]**
- OSM'yi aday tesis bulmak için kullanıp her tesisi sahada veya telefonla bağımsız doğrulamak ve kendi koordinat/özellik kaydımızı oluşturmak gri bir alan. Bir bölgedeki tüm kamp alanlarını OSM'den sistematik olarak almak Substantial Guideline'a göre esaslı çıkarım sayılır. **[HUKUK-UZMAN]**
- Türkiye'de OSM'deki kamp, bungalov ve mesire alanı kayıtlarının eksiksizliği ve güncelliği ölçülmedi; kanıt yok.

**Öneri**
- **Veri mimarisi kararı (önerilen):** Tesis veritabanı (kamp, bungalov, aktivite işletmesi) **OSM'den bağımsız** tutulmalı. Pilot bölgelerde bu feature tipleri için yalnızca kendi toplanmış verimiz kullanılmalı (kılavuzdaki "replacement" örüntüsü). OSM yalnızca yol ağı (rotalama), altlık harita (Produced Work), su kütleleri, orman ve patika gibi **farklı feature tipleri** için kullanılmalı.
- OSM ID'leriyle çapraz referans gerekiyorsa yalnızca "property-level addition" örüntüsü uygulanmalı (ör. bir OSM gölüne kendi "yüzmeye uygun" etiketimizi eklemek). Bu da avukata teyit ettirilmeli.
- Her harita ve rota ekranında görünür "© OpenStreetMap" atfı ve /copyright linki bulunmalı.

**Açık soru**
- OSM ile eşleştirme (entity resolution) yapılırken eşleşme tablosunun kendisi Derivative Database sayılır mı? **[HUKUK-UZMAN]**
- LLM'in OSM verisinden ürettiği metinler (plan anlatısı) Produced Work sayılır mı ve atıf nasıl yapılmalı? (OSMF kılavuzlarında açık hüküm bulunamadı.) **[HUKUK-UZMAN]**

#### B2.2 Nominatim (OSMF sunucusu)

**Doğrulanmış**
- En fazla 1 istek/sn; bir günden uzun süren ya da düzenli çalışan scriptler için 4 istek/dk. Uygulamayı tanımlayan bir User-Agent veya Referer zorunlu. "Results must be cached on your side." **Yasak kullanımlar:** istemci tarafı autocomplete, sistematik sorgular (grid reverse geocoding, bir alandaki tüm POI'leri indirmek), detay sayfası kazıma, ana işlevi geocoding olan hizmetlerde sonuçların yeniden satışı. Ticari uygulamalar için uyarı var: politika habersiz değişebilir, erişim geri alınabilir. LLM'lerin bu servisi önerirken politikaya link vermesi gerekiyor. [Nominatim Usage Policy](https://operations.osmfoundation.org/policies/nominatim/) (erişim: 10.12.2026)

**Varsayım**
- Weekend Radar'ın "Kadıköy'den çıkış" gibi kullanıcı girdilerini geocode etmesi düşük hacimde politikaya uyar; ama arama kutusunda autocomplete yasak.

**Öneri**
- Üretimde kendi Nominatim kurulumu (Türkiye extract'ı) ya da ticari bir geocoder kullanılmalı. OSMF sunucusu yalnızca geliştirme aşamasında kullanılmalı.

**Açık soru**
- Türkçe adres ve ilçe/mahalle geocoding kalitesi test edilmedi.

#### B2.3 Overpass API

**Doğrulanmış**
- overpass-api.de "for use by the OSM community only"; "Usage in commercial apps and websites is against the usage policy in pretty much all cases." Diğer örnekler: private.coffee rate limit yok, büyük projeler önceden haber vermeli; Overpass.ch ücretsiz katmanı 10.000 istek/ay ve 30/dk. Ücretli sağlayıcılar: Geofabrik, Tracestrack, Overspan. [OSM Wiki Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) (erişim: 10.12.2026)
- Kılavuz büyüklükler: kullanıcı başına ~10.000 istek/gün ve ~1 GB/gün; zaman aşımında HTTP 429 veya 504 dönüyor. Büyük indirmelerde planet dump ya da kendi instance öneriliyor. [Overpass doc: Commons](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html) (erişim: 10.12.2026)

**Öneri**
- Canlı istekte Overpass kullanılmamalı. Türkiye extract'ı (Geofabrik) periyodik olarak indirilip osmium ile filtrelenmeli ve PostGIS'e yüklenmeli (indirme işlemi geliştirme fazında, onayla yapılmalı).

**Açık soru**
- Geofabrik ücretli Overpass ve Türkiye extract güncelleme sıklığı. (doğrulanamadı)

#### B2.4 OSM tile sunucusu (tile.openstreetmap.org)

**Doğrulanmış**
- Bulk indirme, prefetch ve offline kullanım yasak ("Offline use is not permitted"). Tanımlayıcı bir User-Agent ve web'de geçerli Referer zorunlu. Önbellek başlıklarına uyulmalı ya da en az 7 gün önbellek tutulmalı. SLA yok ("no SLA or guarantee"). "Commercial services ... should be especially aware that access may be withdrawn at any point." [Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/) (erişim: 10.12.2026)

**Öneri**
- Üretimde ticari bir tile sağlayıcısı (Mapbox, MapTiler vb.) ya da kendi vector tile sunucumuz (OSM extract → PMTiles) kullanılmalı.

**Açık soru**
- MapTiler ve Stadia gibi alternatiflerin fiyatları araştırılmadı (kapsam dışı).

#### B2.5 Overture Maps — Places

**Doğrulanmış**
- Places teması çoğu sağlayıcı için **CDLA Permissive 2.0**, Foursquare kısmı **Apache 2.0**, AllThePlaces kısmı CC0 1.0. Atıf sağlayıcı bazında yapılıyor ("Data from Meta" vb.). Foursquare için telif bildirimi ve NOTICE dosyası gerekiyor. Buildings, Transportation, Base ve Divisions temaları ise **ODbL**. [Overture Attribution](https://docs.overturemaps.org/attribution/) (erişim: 10.12.2026)
- CDLA-Permissive-2.0: veri değiştirilerek paylaşılabilir, tek koşul sözleşme metninin veriyle birlikte sunulması (md. 2.1). Share-alike yok. "Results" (ML modelleri dahil hesaplama çıktıları) üzerinde kısıt yok (md. 3.1). [CDLA-Permissive-2.0](https://cdla.dev/permissive-2-0/) (erişim: 10.12.2026)
- Places aylık yayımlanıyor ve S3 ile Azure'da ücretsiz olarak Parquet formatında sunuluyor (Kasım 2026 sürümü: 2026-11-18.0). Alanlar: names, taxonomy/basic_category, confidence (0–1), websites, socials, emails, phones, brand, addresses, sources. `categories` alanı Eylül 2026'dan itibaren kaldırıldı. Toplam kayıt sayısı sayfada tutarsız (~88M ve ~90M). [Overture Places Guide](https://docs.overturemaps.org/guides/places/) (erişim: 10.12.2026)

**Varsayım**
- Türkiye'deki kamp alanları ve küçük bungalov işletmeleri için kapsam, büyük ölçüde Meta (Facebook sayfaları) kaynağına bağlı olabilir; kalite ve güncellik ölçülmedi.

**Öneri**
- Pilot bölgelerde **aday tesis listesi** çıkarmak için ilk tercih Overture Places olmalı (share-alike yok). Ancak her kayıt elle doğrulanmalı; `confidence` alanı filtre olarak kullanılmalı.
- Places dışındaki Overture temaları (Transportation, Buildings) ODbL olduğu için OSM ile aynı kurallara tabi.

**Açık soru**
- Pilot bölgelerde (Sapanca–Kartepe, İğneada) Overture'da kaç kamp ve bungalov kaydı var? (Veri indirmeyi gerektirdiği için ölçülmedi.)

#### B2.6 Foursquare Open Source Places

**Doğrulanmış**
- Lisans Apache 2.0. Veri artık Foursquare Places Portal'daki Iceberg kataloğu üzerinden veriliyor; erişim için **hesap açmak ve token üretmek** gerekiyor. Hugging Face ve Snowflake da ek kanal olarak sunuluyor. [FSQ OS Places](https://docs.foursquare.com/data-products/docs/fsq-places-open-source), [Access](https://docs.foursquare.com/data-products/docs/access-fsq-os-places) (erişim: 10.12.2026)
- Hugging Face'te gated dataset: dosyalara erişmek için koşulların kabul edilmesi gerekiyor. Boyut 274 GB, 100M–1B kayıt aralığında. [HF fsq-os-places](https://huggingface.co/datasets/foursquare/fsq-os-places) (erişim: 10.12.2026)

**Varsayım**
- Foursquare verisinin Overture Places'e de girdiği görülüyor (Overture atıf sayfasında Foursquare Apache 2.0 olarak listeleniyor); Overture kullanımı FSQ OS Places'i ayrıca almayı gereksiz kılabilir.

**Öneri**
- Overture yeterli olmazsa ikinci aday kaynak. Hesap açma ve koşul kabulü kullanıcı tarafından yapılmalı.

**Açık soru**
- Saat, fiyat ve fotoğraf gibi alanların açık sürümde olup olmadığı (şema sayfası okunmadı); Türkiye kapsamı.

#### B2.7 Foursquare Places API

**Doğrulanmış**
- "Enjoy up to 10,000 free calls on Pro endpoints" deniyor; aynı sayfadaki tabloda ise ilk 500 Pro çağrı $0 görünüyor (**sayfa içinde çelişki**). Pro: $15 / 1.000 (501–100.000), $12 (100.001–500.000), $9 (500.001+). Premium (Tips, Photos ve premium alanlar): $18,75 / $15 / $11,25. [Pricing](https://foursquare.com/pricing/) (erişim: 10.12.2026)
- Self-servis lisans: lisans geri alınabilir ve alt lisanslanamaz. "Powered by Foursquare" atfı zorunlu (md. 2.2). Places verisinin esaslı kısımları üçüncü kişilere açılamaz. Ürün Foursquare'e rakip olmamalı (md. 1(iii)). Önbellek limitleri hesap tipine göre Usage Guidelines'ta belirleniyor (md. 2.1). [Places API EULA](https://foursquare.com/legal/terms/apilicenseagreement) (erişim: 10.12.2026)

**Varsayım**
- Arama özetine göre Usage Guidelines'ta Enterprise'a 24 saatlik cihaz içi önbellek izni var, sunucu tarafı önbellek yok; Pay-as-you-go ve Sandbox hesaplarda önbellek hiç yok. Resmi sayfa 404 döndürdüğü için doğrulanamadı.

**Öneri**
- MVP'de gerekli değil. Önbellek yasağı yüzünden "doğrulanmış veritabanı" modeline uymuyor.

**Açık soru**
- Güncel Usage Guidelines metni; AI/LLM ile işleme kısıtı (EULA'da açık hüküm yok; Master Terms okunmadı).

#### B2.8 Google Places API (New) ve Google Maps Platform şartları

**Doğrulanmış**
- Fiyatlar (ilk kademe, 1.000 istek başına, USD; aylık ücretsiz eşik parantez içinde):

  | SKU | Fiyat (aylık ücretsiz eşik) |
  |---|---|
  | Place Details Essentials | $5 (10.000) |
  | Place Details Pro | $17 (5.000) |
  | Place Details Enterprise | $20 (1.000) |
  | Place Details Enterprise + Atmosphere | $25 (1.000) |
  | Text Search Pro | $32 (5.000) |
  | Text Search Enterprise | $35 (1.000) |
  | Nearby Search Pro | $32 (5.000) |
  | Nearby Search Enterprise | $35 (1.000) |
  | Autocomplete Essentials | $2,83 (10.000) |
  | Dynamic Maps | $7 (10.000) |
  | Text Search ve Place Details "IDs Only" | Ücretsiz, sınırsız |

  [GMP Pricing](https://developers.google.com/maps/billing-and-pricing/pricing) (erişim: 10.12.2026)
- **Önbellek ve saklama:** "You can therefore store place ID values indefinitely". Enlem ve boylam "for up to 30 consecutive calendar days" tutulabilir, sonra silinmeli. Diğer içerik yalnızca Service Specific Terms'ün açıkça izin verdiği ölçüde saklanabilir. Ayrıca: "don't pre-fetch, index, store, or redistribute Google Maps Content outside the Services" ve "Don't create content based on Google Maps Content." [Places Policies](https://developers.google.com/maps/documentation/places/web-service/policies) (erişim: 10.12.2026)
- **Atıf ve gösterim:** Google Maps logosu ya da yer darsa "Google Maps" metni kullanılmalı. Harita olmadan gösterimde atıf içeriğin altında veya üstünde, aynı görsel kapsayıcıda olmalı. Google içeriği diğer içerikten görsel olarak ayrılmalı. AI özetlerinin feragat (disclosure) metni değiştirilemez. Fatura adresi AB Ekonomik Alanı (AEA/EEA) içinde olan müşteriler için ayrı şartlar var; Türkiye AEA üyesi olmadığı için standart (global) şartlar geçerli. [Places Policies](https://developers.google.com/maps/documentation/places/web-service/policies) (erişim: 10.12.2026)
- **LLM ve AI (Maps Experience agent tools, eski adı Grounding Lite):** Bu araçlar MCP ve REST ile LLM'lere Google Maps verisi sağlıyor. Essentials $7 / 1.000 (ilk 10.000 ücretsiz), Pro $14 / 1.000 (ilk 5.000 ücretsiz). Kısıtlar:
  - Girdiyi eğitimde kullanan modellerle kullanılamaz: "must not use Maps Experience agent tools with any models that use the data input into the model".
  - Google Maps Content'in LLM tarafından önbelleğe alınmamasından, saklanmamasından ve modeli iyileştirmek için kullanılmamasından müşteri sorumlu.
  - Kaynaklar üretilen içeriğin hemen ardından gelmeli ve tek etkileşimle görülebilmeli.
  
  [Grounding Lite / Maps Experience agent tools](https://developers.google.com/maps/ai/grounding-lite) (erişim: 10.12.2026)

**Varsayım**
- Arama özetine göre güncel Service Specific Terms "Grounded Output"un ML veya AI modellerini eğitmek, geliştirmek ya da iyileştirmek için kullanılmasını yasaklıyor (md. 10.3.2; AEA sürümünde 11.3.2). Resmi sayfa WebFetch ile okunamadı (JS ile yükleniyor).
- **Places içeriğinin Google dışı bir haritada (OSM veya Mapbox) gösterimi: çelişkili bulgu.** 2023 tarihli Service Specific Terms'te Places için "use without a Google Map" izni ve atıf şartı var, Google dışı haritaya ilişkin bir yasak görünmüyor; aynı yasak Distance Matrix ve Android Geocoder için açıkça var. Arama özetlerinden biri ise güncel metinde Places için de "non-Google map" yasağı olduğunu söylüyor. **Doğrulanamadı.** [SST 2023-10-25](https://cloud.google.com/maps-platform/terms/maps-service-terms/index-20231025) (erişim: 10.12.2026)
- Ana GMP Terms'ün 3.2.3 maddesi (No Scraping, No Caching, No Use With Non-Google Maps vb.) WebFetch ile okunamadı.

**Öneri**
- Google Places **kendi tesis veritabanımızın kaynağı olamaz**: içerik saklanamaz, indekslenemez ve içerikten türetme yapılamaz. En fazla, kullanıcıya canlı gösterim anında (ör. "Google'daki puanı") çekilip ayrı bir kutuda gösterilebilir; tutulabilecek tek kalıcı alan place_id.
- Weekend Radar'ın sıralama motoru (skorlama, hava ve yol süresi eşleştirmesi) Google içeriğini **girdi olarak saklamamalı**. Saklanmayan, anlık bir kullanım bile "Don't create content based on Google Maps Content" hükmüyle çatışabilir. **[HUKUK-UZMAN]**
- LLM'e (Claude, OpenAI vb.) Places verisi beslenecekse yalnızca Google'ın resmi yolu (Maps Experience agent tools) ve oradaki kısıtlar uygulanmalı (eğitim yapmayan model, önbellek yok, kaynak linkleri). Genel Places API çıktısını üçüncü taraf bir LLM'e vermenin şartlara uygunluğu açık değil. **[HUKUK-UZMAN]**
- MVP'de Google Places'e bağımlılık kurulmamalı.

**Açık soru**
- Güncel SST'de Places için "non-Google map" yasağı var mı? Google'dan yazılı teyit veya avukat incelemesi gerekli. **[HUKUK-UZMAN]**
- Places API (Maps Experience dışı) çıktısının üçüncü taraf bir LLM'e prompt içinde verilmesi "Customer Application" içinde gösterim sayılır mı? **[HUKUK-UZMAN]**

#### B2.9 Mapbox

**Doğrulanmış**
- Fiyatlar (USD, aylık):

  | Ürün | Ücretsiz eşik | Sonrası (1.000 başına) |
  |---|---|---|
  | GL JS web harita yükleme | 50.000 | $5,00 (50.001–100.000), kademeli azalıyor |
  | Mobil SDK | 25.000 MAU | $4,00 |
  | Geocoding Temporary | 100.000 | $0,75 |
  | Geocoding Permanent | Yok | $5,00 |
  | Directions | 100.000 | $2,00 |
  | Matrix | 100.000 element | $2,00 |
  | Static Images | 50.000 | $1,00 |
  | Vector Tiles API | 200.000 | $0,25 |

  [Mapbox Pricing](https://www.mapbox.com/pricing) (erişim: 10.12.2026)
- "Temporary results are not allowed to be cached, while Permanent results are allowed to be cached and stored indefinitely." Varsayılan Geocoding limiti 1.000 istek/dk. [Geocoding API docs](https://docs.mapbox.com/api/search/geocoding/) (erişim: 10.12.2026)

**Varsayım**
- Mapbox Product Terms (20.10.2026 tarihli PDF) okunmadı. Directions ve Matrix sonuçlarının saklanması, Mapbox içeriğinin başka haritada kullanılması ve AI kısıtları doğrulanamadı.

**Öneri**
- MVP'de altlık harita için Mapbox ücretsiz katmanı (50.000 web yükleme, 25.000 MAU) yeterli olabilir. Alternatif olarak OSM'den kendi PMTiles dosyamız üretilebilir.

**Açık soru**
- Product Terms'teki saklama ve AI hükümleri.

#### B2.10 Yelp Fusion (Places) API ve onu kullanan WordPress eklentileri

Sahibin elindeki "Yelpomatic" WordPress eklentisi üzerine incelendi (24.12.2026).

**Doğrulanmış**
- Eklentinin kendi verisi yok; içeriği `api.yelp.com` üzerinden, ayrı bir Yelp anahtarıyla çeker (paketteki kod okundu, çalıştırılmadı).
- Yelp API şartları: içerik 24 saatten uzun saklanamaz; içerikten ayrı bir işletme veritabanı kurulamaz; ticari kullanım yazılı onay ister. [Yelp API Terms of Use](https://terms.yelp.com/developers/api_terms/) (erişim: 24.12.2026)
- Ücretli planlar ayda 229 dolardan başlıyor (Base). [Yelp Data pricing](https://business.yelp.com/data/resources/pricing/) (erişim: 24.12.2026)

**Varsayım**
- Yelp'in pilot bölgelerdeki kamp ve bungalov kapsamı zayıftır; ölçülmedi.

**Öneri**
- Yelp katalog kaynağı olarak kullanılmaz. Eklentinin yalnız çalışma mantığı (kural, zamanlama, tekrar ayıklama, sonuç kaydı) kendi kodumuzla kurulur ve izinli bir kaynağa bağlanır (G-114, ilk kaynak B2.5). Eklentinin dosyası ya da kodu depoya girmez.

**Açık soru**
- Yok.

---

### B3. Rotalama ve yol süresi

#### B3.1 OSRM

**Doğrulanmış**
- Demo sunucu (router.project-osrm.org): "Do not exceed 1 request per second"; "the demo server usage is restricted to reasonable, non-commercial use-cases"; uptime veya güncellik garantisi yok. [OSRM Wiki Demo server](https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server) (erişim: 10.12.2026)
- FOSSGIS rotalama sunucuları (routing.openstreetmap.de): en fazla 1 istek/sn, "No scraping, no heavy usage"; atıf ve "fix the map" linki zorunlu; geçerli User-Agent gerekli. [FOSSGIS routing about](https://routing.openstreetmap.de/about.html) (erişim: 10.12.2026)
- OSRM backend lisansı BSD-2-Clause; topluluk tarafından sürdürülüyor. [osrm-backend](https://github.com/Project-OSRM/osrm-backend) (erişim: 10.12.2026)

**Öneri**
- **MVP için önerilen yol:** Türkiye OSM extract'ı ile kendi OSRM ya da Valhalla kurulumu. "Kadıköy'den 2 saat" gibi menzil hesapları için matrix ve isochrone isteği yoğun olacağından barındırılan ücretsiz servisler uygun değil.

**Açık soru**
- Türkiye'de trafik etkisi (Cuma akşamı İstanbul çıkışı): OSM tabanlı motorlar canlı trafik içermiyor; yol süresi tahmininin sapması ölçülmedi.

#### B3.2 OpenRouteService (HeiGIT)

**Doğrulanmış**
- Yazılım GPL-3.0 ve LGPL-3.0; Docker ile kendi altyapında kurulabiliyor. [openrouteservice GitHub](https://github.com/GIScience/openrouteservice) (erişim: 10.12.2026)
- Barındırılan API'de istek başına sınırlar: Directions en fazla 6.000 km ve 50 waypoint; Matrix 3.500 lokasyon (50×50); Isochrones 5 lokasyon ve araçla en fazla 1 saat. Daha yüksek limitler için kendi kurulum öneriliyor. [Hosted API restrictions](https://giscience.github.io/openrouteservice/hosted-api-restrictions) (erişim: 10.12.2026)

**Varsayım**
- Standard (ücretsiz) planın günlük ve dakikalık kotaları ve ticari kullanım izni **doğrulanamadı**: plan ve şart sayfaları (account.heigit.org) JS ile yükleniyor, metin alınamadı.

**Öneri**
- Kendi kurulum yapılacaksa GPL-3.0'ın etkisi dikkate alınmalı (değiştirilmiş kodun dağıtımında kaynak açma yükümlülüğü; yalnızca sunucu tarafında çalıştırmada GPL-3.0'ın AGPL'den farkı). **[HUKUK-UZMAN]** Basitlik için OSRM (BSD-2) veya Valhalla (MIT) tercih edilebilir.

**Açık soru**
- ORS ücretsiz planda ticari kullanım ve kota. (doğrulanamadı)

#### B3.3 GraphHopper

**Doğrulanmış**
- Barındırılan plan fiyatları:

  | Plan | Fiyat | Kredi/gün | Lokasyon/istek | Ticari kullanım |
  |---|---|---|---|---|
  | Free | €0 | 500 | 5 | **Hayır** ("The Free Plan is for non-commercial use only") |
  | Basic | €69/ay | 5.000 | 30 | Evet |
  | Standard | €199/ay | 15.000 | 80 | Evet |
  | Premium | €479/ay | 50.000 | 200 | Evet |

  [GraphHopper Pricing](https://www.graphhopper.com/pricing/) (erişim: 10.12.2026)
- Açık kaynak motor Apache License 2.0. [graphhopper GitHub](https://github.com/graphhopper/graphhopper) (erişim: 10.12.2026)

**Öneri**
- Kendi kurulum gerekirse uygun bir seçenek (Apache 2.0). Barındırılan plan MVP için pahalı.

#### B3.4 Google Routes API

**Doğrulanmış**
- Compute Routes: Essentials $5 / 1.000 (ilk 10.000 ücretsiz), Pro $10 (5.000), Enterprise $15 (1.000). Compute Route Matrix: Essentials $5 / 1.000 (10.000 ücretsiz), Pro $10 (5.000). [GMP Pricing](https://developers.google.com/maps/billing-and-pricing/pricing) (erişim: 10.12.2026)

**Varsayım**
- Trafik bilgisi Pro ve Enterprise katmanlarında olabilir; SKU tetikleyicileri bu çalışmada doğrulanmadı.

**Öneri**
- MVP'de gerekmez. Trafik farkı önemli çıkarsa yalnızca son aşamada, seçilen 3–5 plan için gösterim anında kullanılabilir; sonuçlar saklanmamalı (GMP saklama kısıtları).

#### B3.5 Valhalla

**Doğrulanmış**
- MIT lisansı; OSM verisiyle çalışacak şekilde tasarlanmış. [valhalla GitHub](https://github.com/valhalla/valhalla) (erişim: 10.12.2026)

**Öneri**
- Isochrone ("2 saatlik menzil") ihtiyacı için OSRM'e güçlü bir alternatif; kendi kurulum.

---

### B4. Türkiye resmi açık veri

#### B4.1 Doğa Koruma ve Milli Parklar Genel Müdürlüğü (DKMP)

**Doğrulanmış**
- Tabiat parkları listesi: "Türkiye'de 280 tabiat parkı bulunmaktadır." Liste yalnızca HTML tablo olarak yayımlanıyor; Excel, CSV veya JSON yok. Her park, ekotaban.tarimorman.gov.tr/alan/{id} sayfasına bağlanıyor. [Tabiat Parkları](https://www.tarimorman.gov.tr/DKMP/Menu/28/Tabiat-Parklari) (erişim: 10.12.2026)
- "Milli Parklar Doğa Turizmi" web uygulaması (ekotaban) JS ile yükleniyor. Arayüzde katmanlar, rota, etkinlik takvimi ve sanal tur görünüyor; API, indirme veya rezervasyon bilgisi metin olarak doğrulanamadı. [ekotaban](https://ekotaban.tarimorman.gov.tr/) (erişim: 10.12.2026)
- 2026 Korunan Alanlar Ücret Tarifesi PDF ekler halinde yayımlanıyor (PDF'ler indirilmedi). Eklerde şahıs ve araç girişi, **çadır (Ek-4), karavan ve motokaravan (Ek-5), lüks çadır (Ek-6), sabit karavan ve tiny house (Ek-7), pansiyon (Ek-8), kır evi, bungalov ve orman köşkü (Ek-9)** gibi kalemler var. Sayfada online ödeme veya rezervasyon geçmiyor. [Ücret Tarifesi](https://www.tarimorman.gov.tr/DKMP/Menu/39/Korunan-Alanlar-Ucret-Tarifesi) (erişim: 10.12.2026)
- DKMP sitesinde "açık veri" sayfası bulunmuyor; en yakın sayfa "Korunan Alan İstatistikleri". [DKMP](https://www.tarimorman.gov.tr/DKMP) (erişim: 10.12.2026)

**Varsayım**
- Ücret tarifesindeki çadır, karavan ve bungalov kalemleri, korunan alanlarda konaklama hizmeti verildiğini gösteriyor; hangi alanlarda verildiği ve işletmecinin kim olduğu (DKMP mi, kiracı işletme mi) doğrulanamadı.
- Liste sayfalarında lisans belirtilmediği için varsayılan telif koruması geçerli sayılmalı; sistematik kopyalama scraping sayılır.

**Öneri**
- DKMP listeleri **elle doğrulama referansı** olarak kullanılmalı (pilot bölgedeki tabiat parkları: ör. İğneada Longoz Ormanları Milli Parkı ve çevresi). Makine-okunur veri ve yeniden kullanım izni için DKMP'ye resmi yazı ya da bilgi edinme başvurusu yapılmalı.

**Açık soru**
- DKMP'nin online kamp rezervasyon sistemi var mı, hangi alanlar için? (doğrulanamadı)
- ekotaban uygulamasının arka uç verisi için resmi bir API veya açık veri lisansı var mı? (doğrulanamadı)

#### B4.2 Orman Genel Müdürlüğü (OGM)

**Doğrulanmış**
- "Orman Parkları" sayfası park adı, il, ilçe ve işletme müdürlüğünü sayfalanmış bir HTML tabloda veriyor; koordinat, indirme ve rezervasyon yok. [Orman Parkları](https://www.ogm.gov.tr/tr/ormanlarimiz/orman-parklari) (erişim: 10.12.2026)
- OGM E-Harita (cbsportal.ogm.gov.tr) meşcere ve bölme bilgileri gösteren bir CBS uygulaması. Kullanım koşulları: "Sunulan veriler bilgilendirme amaçlıdır" ve ticari kullanım yasak. Sayısal amenajman plan haritası kopyası ücretli (0,59 TL/ha, KDV hariç). [OGM E-Harita](https://cbsportal.ogm.gov.tr/vatandas/) (erişim: 10.12.2026)
- "Mesire yerleri" için tahmin edilen URL 404 döndürdü; OGM ana sayfasında mesire veya kamp listesi, e-rezervasyon ya da açık veri bağlantısı bulunamadı. [OGM](https://www.ogm.gov.tr/) (erişim: 10.12.2026)

**Öneri**
- OGM verisi ticari üründe kullanılmamalı (E-Harita'da açık yasak var). Orman parkları listesi elle doğrulama referansı olarak kullanılabilir.

**Açık soru**
- Mesire yerleri ve kamp alanlarının güncel listesi hangi kurumda (OGM mi, DKMP mi, il müdürlükleri mi)? (doğrulanamadı)

#### B4.3 Kültür ve Turizm Bakanlığı — belgeli turizm tesisleri

**Doğrulanmış**
- "Bakanlık Belgeli ve Bakanlığa Başvurusu Olan Tesisler" için bir arama aracı var. Filtreler: Tesis Adı, Belge No, Belge Türü, Belge Durumu, Tesis Türü, Tesis Sınıfı, İl, İlçe. Sonuçların aralıklarla güncellendiği ve işlemi sonuçlanmamış tesislerin görünmeyebileceği belirtiliyor. Hukuki sonuç doğuracak konularda Bakanlığa yazılı başvuru isteniyor. Export seçeneği görünmüyor. [KTB tesis arama](https://www.ktb.gov.tr/genel/searchhotelgenel.aspx?lang=tr), [Turizm Tesisleri](https://yigm.ktb.gov.tr/TR-9579/turizm-tesisleri.html) (erişim: 10.12.2026)
- Veriler Bakanlığın Turizm İstatistikleri Sistemi'nden geliyor; toplu talep e-Devlet'teki "Kültür Bakanlığı Turizm İstatistikleri Talebi" hizmetiyle yapılıyor. [Turizm Tesisleri](https://yigm.ktb.gov.tr/TR-9579/turizm-tesisleri.html) (erişim: 10.12.2026)

**Varsayım**
- Arama aracı tekil doğrulama için uygun (ör. "bu bungalov işletmesinin belgesi var mı?"). Toplu, otomatik sorgulama scraping sayılır ve kullanım koşullarıyla (Yasal Uyarı, okunmadı) çatışabilir.

**Öneri**
- Tesis kaydında "KTB belge no" alanı tutulmalı ve elle doğrulanmalı; toplu veri gerekiyorsa e-Devlet istatistik talebi ile resmi kanaldan istenmeli.

**Açık soru**
- Arama sonuçlarının ticari bir üründe gösterilmesi ve yeniden kullanımı. (Yasal Uyarı okunmadı.)
- Kamp alanları ve bungalovlar KTB belgesine tabi mi, yoksa belediye işyeri ruhsatıyla mı çalışıyor? **[HUKUK-UZMAN]**

#### B4.4 Ulusal açık veri portalı ve belediye portalları

**Doğrulanmış**
- **İBB Açık Veri Portalı** (data.ibb.gov.tr): API ile sorgulama imkânı var. Lisans "İstanbul Büyükşehir Belediyesi Açık Veri Lisansı" v1.0 ve CC BY 4.0 ile uyumlu. Ticari ve ticari olmayan kullanım serbest, ürün veya uygulamaya dahil edilebiliyor. Atıf zorunlu; varsayılan metin: "Atıf 4.0 Uluslararası (CC BY 4.0) kapsamında lisanslanan kamu sektörü bilgilerini içerir." [İBB Açık Veri](https://data.ibb.gov.tr/), [Lisans](https://data.ibb.gov.tr/license) (erişim: 10.12.2026)

**Varsayım**
- İBB'nin Mobilite ve Yaşam gruplarındaki veriler (ör. toplu taşıma, park alanları) İstanbul çıkışlı planlarda işe yarayabilir; somut veri seti adları doğrulanmadı.

**Doğrulanamadı**
- data.gov.tr (ulusal portal): bağlantı zaman aşımına uğradı.
- Kocaeli Büyükşehir açık veri portalı (acikveri.kocaeli.bel.tr): zaman aşımı.
- Sakarya Büyükşehir: tahmin edilen alan adı (acikveri.sakarya.bel.tr) çözümlenemedi; doğru adres bulunamadı.
- Kırklareli: araştırılamadı (arama kotası doldu).

**Öneri**
- İBB verisi CC BY 4.0 uyumlu olduğu için güvenle kullanılabilir. Diğer portallar için bir sonraki turda doğrulama yapılmalı.

**Açık soru**
- Sakarya, Kocaeli ve Kırklareli'nin açık veri portalları ve plaj, kamp ya da mesire veri setleri.

---

### B5. Ek: ulaşım ve masraf paylaşımı

#### B5.1 obilet ve Enuygun (otobüs affiliate)

**Doğrulanmış**
- obilet ana sayfasında affiliate, ortaklık programı, API veya B2B bağlantısı bulunamadı; yalnızca ortak marka kampanyaları ve Adjust uygulama izleme linkleri var. [obilet](https://www.obilet.com/) (erişim: 10.12.2026)
- Enuygun ana sayfasında affiliate veya API programı bağlantısı bulunamadı; "Enuygun Kurumsal" (kurumsal indirim) ve ortak marka kampanyaları var. [Enuygun](https://www.enuygun.com/) (erişim: 10.12.2026)

**Açık soru**
- Her iki şirketin affiliate veya partner programı var mı? Ana sayfada görünmüyor; bu "yok" anlamına gelmez, **doğrulanamadı**. Doğrudan iş geliştirme ekipleriyle iletişim önerilir.

#### B5.2 TCDD

**Doğrulanamadı**
- TCDD Taşımacılık için resmi açık veri veya API araştırılamadı (arama kotası doldu). Bilet sistemi verisini scraping ile almak varsayılan çözüm sayılmamalı.

#### B5.3 Splitwise API

**Doğrulanmış**
- "The API is not intended for commercial use, as determined by Splitwise." "the API may not be used in connection with any fee-based service." Ticari entegrasyonlar için developers@splitwise.com ile anlaşma gerekiyor. Rate limit'ler habersiz değişebiliyor. [Splitwise API docs](https://dev.splitwise.com/) (erişim: 10.12.2026)

**Öneri**
- Grup planındaki masraf paylaşımı **kendi modülümüz** olarak yapılmalı (basit borç grafiği). Splitwise yalnızca "Splitwise'a aktar" gibi bir dışa aktarımla ve izin alınarak düşünülebilir.

---

### B6. MVP için önerilen açık veri yığını

| Katman | Önerilen kaynak | Neden | Maliyet (MVP) |
|---|---|---|---|
| Hava durumu | **Open-Meteo API Standard**; OpenWeather yedek | Ticari kullanıma açık, CC BY 4.0, grid bazında önbellek serbest | Resmi blog (2023): $29/ay; güncel fiyat doğrulanamadı |
| Altlık harita | OSM extract → kendi PMTiles/vector tile **ya da** Mapbox ücretsiz katmanı | OSMF tile sunucusu ticari üründe güvenilmez | 0 – düşük |
| Rotalama ve yol süresi | **Kendi OSRM (BSD-2) veya Valhalla (MIT)**, Türkiye OSM extract'ı | Demo sunucular ticari olmayan kullanım için; matrix ve isochrone hacmi yüksek | Sunucu maliyeti |
| Geocoding | Kendi Nominatim (Türkiye) ya da Mapbox Temporary (önbelleksiz) | OSMF Nominatim'de autocomplete yasak, ticari garanti yok | 0 – düşük |
| Aday POI keşfi | **Overture Places** (CDLA-P-2.0), gerekirse FSQ OS Places (Apache 2.0) | Share-alike yok; ticari kullanım serbest | 0 |
| Doğrulanmış tesis verisi | **Kendi elle toplanmış veritabanımız**, OSM'den bağımsız şema | ODbL share-alike riskini yalıtır | Emek |
| Resmi doğrulama | KTB belgeli tesis arama, DKMP ve OGM listeleri (tekil, elle) | Açık lisans yok; toplu kullanım için izin gerekir | 0 |
| Yerel ulaşım (İstanbul) | İBB Açık Veri (CC BY 4.0 uyumlu) | Ticari kullanım açık | 0 |
| Masraf paylaşımı | Kendi modülümüz | Splitwise API ticari kullanıma kapalı | Emek |
| Kullanılmayacaklar (MVP) | Google Places/Routes, Tomorrow.io, MGM, OSMF tile/Overpass/demo OSRM | Saklama kısıtı, ticari yasak, açık API yok | — |

Atıf ekranı (zorunlu): "Weather data by Open-Meteo.com" (verinin yanında); "© OpenStreetMap" (her harita ve rota ekranında); Overture sağlayıcı atıfları ve CDLA metni (veri paylaşılırsa); İBB CC BY 4.0 metni.

---

### B7. Lisans riskleri

1. **ODbL share-alike (en yüksek risk).** OSM kamp alanı ve tesis kayıtlarını kendi doğrulanmış listemizle birleştirip tekilleştirmek, OSMF Collective Database kılavuzunun açıkça "kapsam dışı, share-alike'a tabi olabilir" dediği örnekle aynı. Kamuya sunulan bir Derivative Database ya da ondan üretilen bir Produced Work (harita, plan kartı), md. 4.6 gereği veritabanının veya değişikliklerin ODbL ile sunulmasını gerektirebilir. Sonuçta Weekend Radar'ın asıl değeri olan doğrulanmış tesis verisi açık lisansa düşebilir. **Azaltma:** tesis tiplerinde OSM'den bağımsız veri ("replacement"), OSM'yi yalnızca yol, altlık ve farklı feature tiplerinde kullanmak; sistematik OSM kopyalamamak (Substantial Guideline). **[HUKUK-UZMAN]**
2. **ODbL'li diğer kaynaklar.** OpenWeather (Free ve self-servis planlar) ile Overture'ın Places dışındaki temaları da ODbL. Hava verisini kalıcı saklayıp kendi veritabanımızla birleştirmek aynı soruyu doğurur. **[HUKUK-UZMAN]**
3. **Google Places önbellek ve saklama kısıtı.** Yalnızca place_id süresiz, lat/lng en fazla 30 gün tutulabilir. İçerik "pre-fetch, index, store, or redistribute" edilemez ve içerikten türetilemez. Google verisiyle bir tesis kataloğu kurmak, sıralama motoruna girdi yapmak veya LLM'e (resmi Maps Experience araçları dışında) beslemek şartlarla çatışma riski taşıyor. Grounded Output ile model eğitimi yasak (arama özeti; resmi metin okunamadı). Google dışı haritada gösterim konusunda bulgular çelişkili. **[HUKUK-UZMAN]**
4. **"Ücretsiz" sanılıp ticari kullanımda kapalı olanlar:** Open-Meteo ücretsiz API, GraphHopper Free, OSRM demo, overpass-api.de, Tomorrow.io self-servis hesapları, Splitwise API, OGM E-Harita. OSMF tile ve Nominatim sunucuları ticari kullanımı yasaklamıyor, ama erişimin her an kesilebileceğini açıkça söylüyor.
5. **Kamu verisinde lisans belirsizliği.** DKMP, OGM ve KTB sayfalarında açık veri lisansı yok; MGM ve OGM açıkça izinsiz kopyalamayı veya ticari kullanımı yasaklıyor. Bu kaynaklardan otomatik toplama scraping sayılır ve varsayılan çözüm olmamalı. Resmi yazı, bilgi edinme başvurusu veya e-Devlet talebiyle izin alınmalı. **[HUKUK-UZMAN]**
6. **Copyleft yazılım.** Open-Meteo sunucusu AGPLv3, ORS GPL-3.0/LGPL-3.0. Kendi kurulumda değiştirilmiş kodun sunulması kaynak açma yükümlülüğü doğurabilir. OSRM (BSD-2), Valhalla (MIT) ve GraphHopper (Apache 2.0) daha düşük riskli. **[HUKUK-UZMAN]**
7. **Atıf yükümlülüklerinin birikmesi.** Open-Meteo (verinin yanında link), OSM (etkileşimsiz görünür atıf), Overture (sağlayıcı bazlı), Foursquare ("Powered by Foursquare"), Google (logo ve ayrı kapsayıcı) ve İBB atıfları UI tasarımında baştan planlanmalı.

---

### B8. Doğrulanamayanlar listesi

- Open-Meteo'nun güncel fiyatı ve para birimi (resmi sayfa metni okunamadı; 2023 blogu $29 ve $99 diyor).
- MGM'nin makine-okunur veri lisanslama koşulları ve SHT ürün fiyatları (PDF incelenmedi).
- Tomorrow.io ücretsiz plan limitleri (resmi destek sayfası 403 döndü; üçüncü taraf veri).
- Foursquare Places API önbellek kuralları (Usage Guidelines 404 döndü; arama özeti); ücretsiz kotadaki 10.000 ve 500 çelişkisi.
- Google GMP Terms 3.2.3 ve güncel Service Specific Terms metni (JS ile yükleniyor); Places'in Google dışı haritada gösterimi (çelişkili); "Grounded Output" eğitim yasağının madde numarası (arama özeti).
- Mapbox Product Terms (PDF) içindeki saklama ve AI hükümleri.
- OpenRouteService ücretsiz planının günlük kotası ve ticari kullanım izni.
- DKMP online kamp rezervasyon sistemi ve ekotaban veri ve API durumu; korunan alan ücret tutarları.
- OGM mesire yerleri ve kamp alanları listesi.
- KTB arama sonuçlarının yeniden kullanım koşulları.
- data.gov.tr, Kocaeli, Sakarya ve Kırklareli açık veri portalları.
- obilet ve Enuygun affiliate programları; TCDD açık veri veya API.
- Türkiye'de OSM, Overture ve FSQ verisinin pilot bölgelerdeki kapsam ve kalitesi (ölçüm yapılmadı).
