# 20 — Rakip analizi

Tarih: 10 Aralık 2026 · Hazırlayan: Claude · Faz 1 · Durum: İlk tur onaylandı (10.12.2026)

> Aksi belirtilmedikçe bu dokümandaki bütün URL'lere **erişim: 10.12.2026**. Kaynak etiketleri (**[R]**, **[R-dizin]**, **[3P]**, **[3P-bülten]**, **[mağaza]**) ve iş modeli kodları (**A**, **P**, **CPC**, **S**, **R**) §0'da tanımlı. Kullanıcı sayısı, gelir ve komisyon yalnızca şirketin kendi kaynağı varsa yazıldı; yoksa "doğrulanamadı".

Bu doküman Faz 0 bulgularının üstüne kurulu: [10-api-feasibility.md](10-api-feasibility.md) (erişim ve affiliate şartları), [11-turkey-supply.md](11-turkey-supply.md) (pilot bölgelerde satış kanalları), [12-legal.md](12-legal.md) (hukuki çerçeve). Konumlandırma ve Weekend Radar tanımı için: [01-analysis.md](01-analysis.md).

**İçindekiler:** Yönetici özeti · §0 Yöntem · §1 Rakip haritası (40 rakip) · §2–§8 Kümeler · §9 Feature matrix · §10 Boşluk analizi · §11 Konumlandırmanın savunulabilirliği · §12 En tehlikeli rakipler · §13 Anahtar kelimeler ve rakip dili

---

## Yönetici özeti

### Doğrulanmış

- **Kapsam:** 7 kümede 40 rakip incelendi; 20'yi aşkın küçük, yeni ya da pasif oyuncu kümelerin "kısa notlar" bölümlerinde. Feature matrix §9'da.
- **Weekend Radar'ın tamamını yapan rakip yok.** Matrisin 10 sütununda hiçbir rakip 3'ten fazla ✓ almıyor; en yüksek skor Airbnb'nin (esnek hafta sonu, wishlist oylaması, Türkiye). **Çıkış noktasından sürüş süresiyle filtreleyen rakip sayısı sıfır.** Hava durumunu öneriye katan doğrulanmış iki ürün var (Mindtrip, AllTrails) ve ikisi de Türkiye'de konaklama satmıyor. (§9)
- **En yakın parçalar dağınık:**
  - Airbnb Türkiye ana sayfasında "Yakınlarınızdaki hafta sonu kaçamakları" ve "Kulübe - Sapanca" var; ortak wishlist'te ilan oylaması yapılabiliyor. (§2.8)
  - Google 2022'de Explore'da birkaç saatlik sürüş menzili, otel fiyatı ve beklenen havayı birlikte gösteriyordu; özelliğin 2026'da canlı olduğu doğrulanamadı. Google AI Modu 18.02.2026'dan beri Türkiye'de kademeli olarak açılıyor. (§2.4, §8.3)
  - Skyscanner "Explore with AI" (his + hava, yalnızca İngilizce pazarlar) ve "AI Road Trip Planner" (beta) parçaları birleştirmeye en yakın küresel ürünler. (§8.4)
- **Grup:** Oylama (WhatsApp, Airbnb, Partiful) ve masraf defteri (Splitwise, Tricount, Payla, Wanderlog) ayrı ürünlerde. İkisini keşifle birleştiren Troupe ayakta değil. Splitwise ve Tricount'un ödeme özellikleri Türkiye'de yok. (§3)
- **Arz:** Yerli kamp dizinleri (Kampyeri.org, bungalow.com.tr, bungalovdunyasi.com) WhatsApp ya da telefona yönlendiriyor ve KTB belge numarası göstermiyor. Belge no gösteren iki platform Enuygun ve Tatilsepeti. İğneada neredeyse hiçbir kanalda görünmüyor: Tatilsepeti'nin "İstanbul'a yakın" listesinde 4 tesis, Kampyeri.org'da 1 ilan, dört aktivite pazaryerinde 0 ürün. (§4, §5, §6)
- **AI dağıtımı metalaştı:** Viator, GetYourGuide, AllTrails, Tripadvisor, Enuygun, trivago ve Skyscanner ChatGPT, Claude, Gemini ya da Meta asistanlarına bağlandı. MCP sunucusu ve ChatGPT uygulaması bulunabilen tek Türk OTA'sı Enuygun. (§2, §5.7, §6, §8)
- **2026 sinyalleri:**
  - Tatilsepeti Tera'ya 70 milyon €'ya satıldı (KAP).
  - Tatilbudur SPK'ya halka arz başvurusu yaptı (KAP).
  - Tripadvisor TheFork'u sattı ve deneyimlere odaklandı; otel segmentinde "arama ortamındaki değişiklikler" gerekçesiyle 369,5 milyon $ değer düşüklüğü kaydetti (SEC).
  - Klook ABD halka arzından vazgeçti (SEC).
  - Airbnb kendi AI seyahat ajanını 2027'nin ilk yarısına planlıyor.

### Varsayım

- Boşlukların bir kısmı fark edilmemişlikten değil, gelir modelinden kaynaklanıyor olabilir. Kara yoluyla yapılan bir hafta sonunun meta-arama için tek bir fiyat beslemesi yok; klasik kampın sepeti küçük; para taşımayan masraf defteri doğrudan gelir üretmiyor. Bu hem fırsat hem uyarı. (§10)
- **Konumlandırmanın savunulabilirliği "orta":** AI katmanı, keşif arayüzü, "yakın" sayfaları ve oylama kolay kopyalanır. Elle doğrulanmış yerel outdoor verisi ve WhatsApp içinde çalışan grup döngüsü daha zor kopyalanır. Kısa vadede nişte (outdoor, pilot bölgeler, arkadaş grupları) savunulabilir. (§11)
- Türkiye'de 4–12 kişilik grupların bugünkü akışı muhtemelen "WhatsApp grubu + anket + biri haritaya bakar + masraf Splitwise/Payla ya da not + IBAN". Ölçülmedi.

### Öneri

- **Konumlandırmayı "AI hafta sonu planlayıcı" yerine "doğrulanmış outdoor arzı + grup kararı" üzerine kurun.** Weekend Radar bunun vitrini; AI tek başına fark değil.
- **MVP farkını üç noktada toplayın:**
  1. Sürüş süresi, hava ve doğrulanmış veri tek sıralamada.
  2. İğneada ile klasik kamp ve aktivitede elle doğrulanmış arz ve belge no gösterimi.
  3. Uygulama indirmeden açılan linkle oylama → kişi başı maliyet → masraf defteri; akış WhatsApp'ın içinde çalışsın.
- **Ortak adayları:** Viator, GetYourGuide, Klook ve Türk OTA'ları rakipten çok tedarik ya da yönlendirme ortağı. Kampyeri.org ve TrekinTurkey yerel ortak adayı.
- **En tehlikeli 5 rakip:** Google, Airbnb, Enuygun, WhatsApp (statüko) ve Kampyeri.org. İzleme listesi: ChatGPT, Skyscanner, Klook, Tatilsepeti/Tera. (§12)
- **Ertelenen kararlar Faz 1 bulgularıyla tutarlı:**
  - Fiyat karşılaştırma: trivago, Google ve KAYAK güçlü; OTA verisini birleştirmek şartlarla yasak.
  - Seyahat arkadaşı eşleştirme: TripBadi'nin zorunlu yüz doğrulaması KVKK yükünü gösteriyor.
  - Platform içi ödeme: Splitwise ve Tricount'un ödemeleri Türkiye'de yok; Payla bile "kayıt + IBAN" modelinde.

### Açık soru

- **Anahtar kelime hacimleri ölçülmedi.** Google Ads (Keyword Planner) ya da Semrush/Ahrefs hesabı gerekiyor; hesap açmak bu fazın kuralları dışında. (§13)
- Google Explore "Explore nearby" (sürüş menzili + hava) 2026'da Türkiye'de canlı mı?
- Airbnb AI arama ve AI ajanı Türkiye'ye ne zaman geliyor? Sapanca–Kartepe ve İğneada'daki Airbnb arzı ne büyüklükte?
- Kullanıcılar sürüş süresine, havaya ve kişi başı maliyete gerçekten değer veriyor mu, yoksa "İstanbul'a yakın" yeterli mi? Faz 2 kullanıcı görüşmesi sorusu.
- **[HUKUK-UZMAN]** KTB belge no ile tanıtım kuralı dizin, affiliate ve platform içi rezervasyon modellerine ayrı ayrı nasıl uygulanıyor? (§4)

---

## 0. Yöntem, kapsam ve etiketler

### Doğrulanmış

- **Yöntem:** Yalnızca web araması ve tekil sayfa okuma (WebSearch, WebFetch). Hesap açılmadı, giriş yapılmadı, form doldurulmadı, dosya indirilmedi, scraping yapılmadı. Araştırma yedi küme için paralel beş alt ajanla yürütüldü; ana oturum çapraz kontrol yaptı. Bütün erişim tarihleri **10.12.2026**.
- **Seçim ölçütü:** Bir rakip şu üç sorudan en az birine "evet" dediği için seçildi: (1) Kullanıcının "bu hafta sonu nereye gidelim" sorusunu bugün o mu cevaplıyor? (2) 4–12 kişilik bir grubun planlama ve masraf işini o mu yürütüyor? (3) Pilot bölgelerdeki (Sapanca–Kartepe, İğneada) kamp, bungalov ve aktivite arzı onun üzerinden mi satılıyor ya da keşfediliyor?
- **Etiketler** (Faz 0 ile aynı):
  - **[R]:** Resmi sayfa doğrudan okundu.
  - **[R-dizin]:** Resmi sayfa 403/404 döndü; bilgi arama motorunun aynı resmi sayfadan çıkardığı özetten geliyor ("kısmen doğrulandı").
  - **[3P]:** Üçüncü taraf kaynak (haber, blog, inceleme).
  - **[3P-bülten]:** Şirketin kendi basın bülteni, ama resmi sitede değil, bülten dağıtım ya da haber sitesinde yayımlanmış kopyası okundu.
  - **[mağaza]:** App Store / Google Play sayfası (geliştiricinin beyanı; bağımsız doğrulama değil).
- **Ölçek verisi kuralı:** Kullanıcı sayısı, gelir, komisyon ve fonlama yalnızca şirketin kendi kaynağında (site, basın bülteni, yatırımcı raporu, SEC/KAP dosyası) varsa yazıldı. Basın haberi varsa [3P] ile ayrıca belirtildi. İkisi de yoksa "doğrulanamadı".
- **İş modeli kodları:** **A** = affiliate yönlendirme (rezervasyon başka sitede biter), **P** = platform içi rezervasyon (merchant, acente ya da kendi checkout), **CPC** = meta-arama tıklama geliri, **S** = abonelik, **R** = reklam, **—** = gelir modeli yok ya da doğrulanamadı. CLAUDE.md kural 5 gereği A ve P her yerde ayrı yazıldı.

### Varsayım

- Arama motoru ABD merkezli olduğu için Türkçe kaynaklar (özellikle Türk OTA'larının basın açıklamaları) eksik temsil edilmiş olabilir.
- "Bulunamadı" yok demek değildir: bir özellik için 1–2 arama ve resmi sayfanın okunması yapıldı.

### Öneri

- Bu doküman bir pazar payı tahmini değil, **konumlandırma haritası**. Rakip sayıları ve özellik hücreleri Faz 2 (PRD) kararları için girdi; yatırımcı sunumuna doğrudan taşınmadan önce yeniden doğrulanmalı.

### Açık soru

- **Anahtar kelime hacimleri ölçülmedi.** README Faz 1'de "anahtar kelime hacimleri"ni sayıyor; bunlar Google Keyword Planner (Google Ads hesabı) veya Semrush/Ahrefs hesabı gerektiriyor. Hesap açmak bu fazın kuralları dışında. Bkz. §13.

---

## 1. Rakip haritası (40 rakip)

Tablo kümelerdeki kartların özeti; kaynak URL'leri ilgili kartta (§2–§8). **Model** sütununda affiliate (A) ile platform içi rezervasyon (P) ayrı yazıldı. **TR** sütunu: ✓ Türkçe arayüz ve Türkiye envanteri/hizmeti var; ◐ yalnızca biri var ya da kısmi; ✗ yok; ? doğrulanamadı.

### Doğrulanmış

| # | Rakip | Küme | Ne yapıyor | Model | TR | Grup | AI | Kamp/outdoor |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Wanderlog | 1 AI planlayıcı | Itinerary, harita, ortak düzenleme | S; A (dolaylı, doğrulanamadı) | ◐ TL abonelik, Türkçe yok | Ortak düzenleme, masraf bölme | AI asistan | Road trip planlayıcı |
| 2 | Layla | 1 | AI seyahat ajanı + insan danışman | S; P (danışmanlı, doğrulanamadı) | ✗ | Çift/aile sayfaları | Sohbetle itinerary | ✗ |
| 3 | Mindtrip | 1 | Kişisel AI seyahat asistanı | A/komisyon (Viator); P (uçuş); B2B | ? | Grup sohbeti | Hava durumuna duyarlı öneri | ✗ |
| 4 | Google AI (AI Modu, Gemini) | 1 | Arama ve Gemini'de AI planlama | R; P-benzeri (yalnız ABD); yönlendirme | ◐ AI Modu kademeli, rezervasyon yok | E-postayla paylaşım | ✓ | Maps verisi |
| 5 | ChatGPT | 1 | Seyahat uygulamaları, agent, grup sohbeti | S; yönlendirme; R [3P] | ◐ (çıkarım) | 20 kişilik grup sohbeti | ✓ | ✗ |
| 6 | Perplexity | 1 | Cevap motorunda otel arama ve rezervasyonu | S; P (Selfbook) | ? | ✗ | ✓ | ✗ |
| 7 | Tripadvisor | 1 | Yorum, otel meta-araması, AI itinerary | CPC (oteller); P (Viator) | ✓ | Itinerary paylaşımı | AI itinerary; Claude, OpenAI | Bungalov yorum ve fiyatları |
| 8 | Airbnb | 1 | Konaklama, deneyim ve hizmet pazaryeri | P | ✓ Türkçe, TL | Wishlist oylaması | AI ajanı 2027 H1 planlı | Açık hava, kulübe sekmeleri |
| 9 | Splitwise | 2 Grup/masraf | Masraf defteri | S; P (yalnız ABD/AB) | ◐ TRY var, Türkçe yok | Masraf | ✗ | ✗ |
| 10 | Tricount (bunq) | 2 | Masraf defteri | P (bunq ödemeleri) | ◐ | Masraf | ✗ | ✗ |
| 11 | Partiful | 2 | Davet linki, RSVP, tarih anketi | P (bilet, ABD/İngiltere); uygulama içi | ✗ | Tarih oylaması | ✗ | ✗ |
| 12 | SquadTrip | 2 | Organizatörler için grup gezisi tahsilatı | P (%6, organizatör adına); S | ✗ | Organizatör–katılımcı | Broşürden sayfa | ✗ |
| 13 | WhatsApp | 2 | Grup sohbeti, anket, etkinlik kartı | — | ✓ | Anket (12 seçenek), etkinlik | ✗ | ✗ |
| 14 | Payla | 2 | Masraf kaydı + IBAN ile ödeme | S | ✓ | Masraf | ✗ | ✗ |
| 15 | Hipcamp | 3 Kamp/outdoor | Kamp ve glamping pazaryeri | P; A (ambassador) | ✗ | "Trip"e davet | ✗ (tüketici tarafında) | ✓ |
| 16 | Pitchup | 3 | Kamp ve glamping rezervasyonu | P | ◐ 1–3 alan | ✗ | ✗ | ✓ |
| 17 | Campspace | 3 | Doğa konaklama pazaryeri | P; A (BE/NL/DE) | ✗ | ✗ | ✗ | ✓ |
| 18 | Kampyeri.org | 3 | Türkiye kamp alanı dizini | — (dizin; işletmelere yazılım hizmeti) | ✓ | ✗ | ✗ | ✓ 500+ alan |
| 19 | Kampline | 3 | Türkiye outdoor pazaryeri (iddia) | P (iddia, doğrulanamadı) | ✓ | Yol arkadaşı ağı | ✗ | ? |
| 20 | park4night | 3 | Karavan ve kamp yeri dizini | S; ücretli listeleme; R; yönlendirme | ◐ Türkçe yok | ✗ | ✗ | ✓ |
| 21 | AllTrails | 3 | Rota keşfi ve navigasyon | S | ◐ Türkçe yok | ✗ | ✓ Smart routes; ChatGPT, Claude | ✓ rota |
| 22 | Etstur | 4 Türk OTA | Acente ve tur operatörü | P | ✓ | Kurumsal/MICE | ◐ Etsplus | 319 bungalov tesisi |
| 23 | Otelz | 4 | Online konaklama platformu | P | ✓ | ✗ | ✗ | Bungalov ilanları |
| 24 | Tatilsepeti | 4 | OTA | P | ✓ | ✗ | ✗ | 233 bungalov; camping 5, glamping 4 |
| 25 | Tatilbudur | 4 | OTA | P | ✓ | ✗ | ✗ | Sapanca bungalovları |
| 26 | Jolly | 4 | Tur operatörü ve OTA | P | ✓ | Manuel grup rezervasyonu | ✗ | Hafta sonu turları |
| 27 | Setur | 4 | Tur operatörü ve acente (Koç) | P | ✓ | Talep formu, MICE | OpenAI destekli asistan; holidayheroes (B2B) | Doğa otelleri sayfası |
| 28 | Enuygun | 4 | Seyahat pazaryeri | P | ✓ | ✗ | ✓ MCP, ChatGPT uygulaması, Enbot | 547 bungalov |
| 29 | Viator | 5 Aktivite | Tur ve aktivite pazaryeri | P; A (%8, Faz 0) | ◐ Türkçe yok, TR ürün var | Reservation Sharing | ✓ Gemini, ChatGPT, Claude | Sapanca günübirlik turu |
| 30 | GetYourGuide | 5 | Deneyim pazaryeri | P; A | ◐ başlıklar İngilizce | Özel/grup ürünleri | ✓ ChatGPT, Gemini, Claude | Sapanca, Kartepe sayfaları |
| 31 | Civitatis | 5 | İspanyolca pazara deneyim platformu | P; A (%8–10) | ◐ İstanbul 60 aktivite | ✗ | AI destekli uygulama [3P] | ✗ |
| 32 | Klook | 5 | Asya-Pasifik odaklı deneyim platformu | P; A | ◐ en az 4 Sapanca ürünü | ✗ | ✓ Bee, K.ai, Meta Muse | Sapanca turları |
| 33 | Gezginsel | 6 Topluluk | Yol arkadaşı bulma | — (doğrulanamadı) | ✓ | Kişi eşleştirme | ✗ | ✓ içerik |
| 34 | TripBadi | 6 | Sosyal seyahat eşleştirme | — (doğrulanamadı) | ✓ | Plan açma, katılma isteği | AI yüz doğrulaması | ✗ |
| 35 | Couchsurfing | 6 | Misafir ağırlama, etkinlik | S | ✓ | Etkinlik, Hangouts | ✗ | ✗ |
| 36 | TrekinTurkey | 6 | Outdoor etkinlik kulübü (belgeli acente) | P (tur) | ✓ | Organizatör–katılımcı | ✗ | ✓ etkinlik |
| 37 | trivago | 7 Meta-arama | Otel fiyat meta-araması | CPC; P (Book & Go) | ✓ | ✗ | Smart AI Search, Meta Muse, MCP | Sapanca bungalov ilanları |
| 38 | KAYAK | 7 | Uçuş, otel, araç meta-araması | Yönlendirme (CPC doğrulanmadı) | ✓ | Salt okunur paylaşım | ✓ Ask AI | ✗ |
| 39 | Google Travel (Flights, Hotels, Explore) | 7 | Karşılaştırma ve destinasyon keşfi | R; yönlendirme | ◐ | Maps'te liste paylaşımı | Flight Deals | ✗ |
| 40 | Skyscanner | 7 | Uçuş, otel, araç meta-araması | Yönlendirme (CPC doğrulanmadı) | ◐ | ✗ | ✓ Explore with AI, Road Trip Planner | ✗ |

### Varsayım
- Google AI (#4) ve Google Travel (#39) aynı şirketin iki yüzeyi; ayrı satırlarda tutuldu, çünkü biri AI planlayıcı kümesinde, diğeri meta-arama kümesinde rekabet ediyor. §12'de tek rakip olarak değerlendirildi.

### Öneri
- Tablo, Faz 2'de PRD'deki "rakipte var / yok" kararları için hızlı referans olarak kullanılmalı. Bir hücreye dayanarak karar vermeden önce ilgili karttaki kaynak ve etiket okunmalı.

### Açık soru
- Kampline, Gezginsel ve TripBadi'nin gerçek ölçeği ve envanteri (siteler 403 ya da veri yok).

---

## 2. Küme 1 — AI trip planner'lar ve yakın kaçamak keşfi

Bu küme Weekend Radar'ın çekirdeğine (keşif motoru) en yakın ürünleri içeriyor. Profound verisine göre markasız seyahat prompt'larının yaklaşık yarısı genel trip planning ([02-keywords-ai-search.md](02-keywords-ai-search.md)); bu yüzden genel amaçlı AI asistanları da rakip sayıldı.

### Doğrulanmış

#### 2.1 Wanderlog
- **Ne yapıyor:** Web ve mobilde itinerary, harita, e-postadan rezervasyon aktarımı ve arkadaşlarla canlı ortak düzenleme. [R] https://wanderlog.com/
- **Pazar:** Global; TR App Store'da dil yalnızca İngilizce. San Francisco merkezli, Y Combinator W19. [R] https://apps.apple.com/TR/app/id1476732439 ; [3P] https://www.ycombinator.com/companies/wanderlog
- **İş modeli:**
  - **A (dolaylı):** Otel araması Airbnb, Booking.com, Expedia gibi siteleri karşılaştırıyor; sıralamanın partnerin ödediği tutara göre yapılmadığını söylüyor. Rezervasyonun nerede tamamlandığı yazmıyor: **doğrulanamadı**. [R] https://wanderlog.com/hotels
  - **S:** Wanderlog Pro; TR App Store'da aylık ₺264,99'dan başlayan TL fiyatlı planlar. Resmi Pro sayfası okunamadı. [R] (App Store TR)
- **Türkiye:** TL ile abonelik var; Türkçe arayüz yok; yerel envanter yok.
- **Grup:** Ortak düzenleme ve bütçe takibi/masraf bölme var. Oylama ve gerçek para transferi görülmedi. [R] https://wanderlog.com/
- **AI:** Özellik listesinde AI asistan var; ChatGPT/Gemini/MCP entegrasyonu **doğrulanamadı**. [R]
- **Weekend Radar örtüşmesi:** Road trip planlayıcı var (/drive) [R]. Esnek hafta sonu keşfi, his filtresi ve hava durumu görülmedi.
- **Ölçek:** Sitede 1 milyonun üzerinde kişinin denediği ve 8 milyonun üzerinde trip planlandığı yazıyor. [R] Gelir **doğrulanamadı**.

#### 2.2 Layla (layla.ai)
- **Ne yapıyor:** Kendini plan yapan ve rezervasyon yapan bir "AI travel agent" olarak tanıtıyor; planı insan danışman kontrol edip rezerve ediyor ve WhatsApp'tan takip ediyor. Berlin'de Layla AI GmbH. [R] https://layla.ai/
- **İş modeli:** **S:** Layla Premium ABD App Store'da yıllık 49,99 $, aylık 9,99 $. [R] https://apps.apple.com/app/id6758730467 . **P (danışmanlı rezervasyon):** Uygulama uçak, otel, aktivite ve araç rezervasyonu vaat ediyor; satıcının kim olduğu ve marj modeli **doğrulanamadı** (resmi sayfalar 429 döndü). **A:** **doğrulanamadı**.
- **Türkiye:** Türkçe arayüz yok; TR envanter ve ödeme **doğrulanamadı**.
- **Grup:** Çift ve aile planlama sayfaları var; ortak düzenleme, oylama ve masraf görülmedi.
- **AI:** Sohbetle itinerary; 2024'te Roam Around'u satın aldı. [3P] https://techcrunch.com/2024/02/12/travel-startup-layla-acquires-flyr-backed-ai-itinerary-building-bot . Mart 2026 bültenine göre kullanıcıların %40'ı planlamaya destinasyon belirtmeden başlıyor. [3P] https://www.invest-in.berlin/n/berlins-layla-hits-1b-in-ai-planned-trip-value/
- **Weekend Radar örtüşmesi:** "Son dakika kaçamak" gibi niyetten başlayan girişler ve kişi başı fiyat [R]. Menzil ve hava **doğrulanamadı**.
- **Ölçek:** 5 milyonun üzerinde kullanıcı ve Mart 2026'daki yatırım turu yalnızca üçüncü taraf aktarımında. [3P] (aynı Berlin Partner sayfası)

#### 2.3 Mindtrip
- **Ne yapıyor:** Tercihleri öğrenen, plan ve rezervasyon yapan kişisel seyahat asistanı. 2023'te kuruldu; Haziran 2026'da Avrupa'ya açıldı. [R] https://mindtrip.ai/ , https://mindtrip.ai/press/mindtrip-expands-to-europe
- **İş modeli** (şirketin kendi açıklaması): [R] https://mindtrip.ai/how-we-make-money
  - **A/komisyon:** Bazı rezervasyonlardan gelir; adı geçen partner Viator.
  - **P:** Mayıs 2026'da Sabre altyapısı ve PayPal ödemesiyle uygulama içi uçuş rezervasyonu. [R] https://www.prnewswire.com/news-releases/mindtrip-launches-travels-first-all-in-one-agentic-ai-flight-booking-experience-powered-by-partnership-with-sabre-and-paypal-302763838.html
  - **B2B SaaS:** DMO, otel ve medya şirketlerine lisans.
  - **S ve R:** Tüketiciye ücretsiz; reklam, sponsorlu sonuç ve ücretli yerleşim göstermediğini söylüyor.
- **Türkiye:** Avrupa açılımında Türkiye geçmiyor; TR kapsamı **doğrulanamadı**.
- **Grup:** 2024'te grup sohbeti çıktı; bot tercihleri tek itinerary'de birleştiriyor. [3P] https://globetrender.com/2024/09/24/mindtrip-launches-group-chat-feature/ . Oylama ve masraf görülmedi.
- **Hava:** Seyahat sırasında yağmur beklenirse kapalı mekân öneriyor. [R] https://mindtrip.ai/ . **Hava durumuna duyarlı olduğu doğrulanan tek AI planlayıcı.**
- **Ölçek:** Kullanıcı sayısı **doğrulanamadı**; fonlama tutarları yalnızca basın sayfasındaki haber başlıklarında. [3P] https://mindtrip.ai/press

#### 2.4 Google AI seyahat özellikleri (AI Modu, AI Bakışı, Gemini, Canvas)
- **Ne yapıyor:** Arama'da AI Modu ve AI Bakışı ile seyahat planı; Gemini'de Maps, Flights ve Hotels verisiyle itinerary. ABD'de AI Modu içinden otel rezervasyonu. [R] https://blog.google/products-and-platforms/products/gemini/how-gemini-plans-trips/
- **İş modeli:**
  - **R:** AI Bakışı'nın üstünde ve altında reklam alanları sürüyor. [R] https://blog.google/intl/tr-tr/urun-duyurulari/turkiyede-ai-modu-ve-ai-bakisi-donemi-basliyor/
  - **P-benzeri (ABD):** AI Modu'nda otel seçilip Google Pay ile ödeniyor, ama satıcı otel ya da rezervasyon platformu kalıyor (Booking.com, Expedia, Marriott vb.). [R] https://blog.google/products-and-platforms/products/search/book-travel-ai-mode/
  - **Yönlendirme:** Gemini'nin Türkçe trip planner sayfasına göre rezervasyonu tamamlamak için bağlantı veriliyor. [R] https://gemini.google/tr/discover/ai-trip-planner/?hl=tr
- **Türkiye:** AI Modu ve AI Bakışı Türkiye'de **18.02.2026'dan itibaren kademeli olarak** açılıyor. [R] (Google Türkiye blogu). AI Modu otel rezervasyonu yalnızca ABD/İngilizce; Canvas yalnızca ABD masaüstü. [R] https://blog.google/products/search/agentic-plans-booking-travel-canvas-ai-mode/
- **Grup:** Gemini son itinerary'yi yol arkadaşlarına e-postayla gönderebiliyor; ortak düzenleme, oylama ve masraf görülmedi. [R]
- **Weekend Radar örtüşmesi:** Doğal dille esnek zaman (Flight Deals), mekânlar arası seyahat süresi, "bütçenize uygun konaklama" [R]. Çıkış noktasından menzil filtresi ve hava durumu ürün özelliği olarak görülmedi. (Google Travel Explore'daki "yakın" keşfi için bkz. §8.3.)
- **Ölçek:** AI Modu'nun seyahat kullanımı **doğrulanamadı**.

#### 2.5 ChatGPT (uygulamalar, agent, grup sohbeti)
- **Ne yapıyor:** ChatGPT içinde seyahat uygulamaları (Booking.com, Expedia; sonra Tripadvisor, Viator ve Türkiye'den Enuygun), görev yürüten agent ve 20 kişiye kadar grup sohbeti. [R] https://openai.com/index/introducing-apps-in-chatgpt/
- **İş modeli:** **S:** Free / Go / Plus / Pro. **Yönlendirme:** Seyahat uygulamaları rezervasyonu partnerin sitesine bırakıyor; Temmuz 2026 testinde derin linkli rezervasyon düğmeleri döndü. [3P] https://skift.com/2026/07/06/chatgpt-apps-claude-connectors-travel-hands-on-test/ . **P:** Instant Checkout yalnızca ABD'de ve Etsy/Shopify satıcıları için; seyahatten söz edilmiyor. [R] https://openai.com/index/buy-it-in-chatgpt/ . **R:** Aynı testte rakip sonuçların altında Booking ve Expedia reklamları çıktı. [3P]
- **Türkiye:** Uygulamaların hariç tutulduğu bölgeler AEA, İsviçre ve İngiltere; Türkiye listede yok. [R] Partner bazında kullanılabilirlik **doğrulanamadı**.
- **Grup:** Grup sohbeti 20.11.2025'te tüm giriş yapmış kullanıcılara açıldı; OpenAI'ın örnek senaryosu hafta sonu gezisi planlayan bir grup. Oylama, masraf defteri ve split payment yok. [R] https://openai.com/index/group-chats-in-chatgpt/
- **AI:** Apps SDK MCP üzerine kurulu. Temmuz 2026 testinde ChatGPT bağlı seyahat uygulamalarını zaman zaman atladı; Expedia bunun bilinen bir platform hatası olduğunu söyledi. [3P] (Skift)
- **Weekend Radar örtüşmesi:** Dört girdi serbest metinle verilebiliyor; yapılandırılmış filtre ve doğrulanmış veri garantisi yok. Hava entegrasyonu **doğrulanamadı**.
- **Ölçek:** OpenAI'ın kullanıcı ve gelir rakamları bu araştırmada resmi kaynaktan okunmadı: **doğrulanamadı**.

#### 2.6 Perplexity
- **Ne yapıyor:** Cevap motorunda doğal dille otel araması; Mart 2025'ten beri Selfbook altyapısıyla siteden ayrılmadan otel rezervasyonu, Tripadvisor verisiyle. [3P] https://skift.com/2025/03/27/perplexity-now-handles-hotel-bookings-what-our-tests-show/
- **İş modeli:** **S:** Pro ve Max (yıllık ödemede aylık 17 $ ve 167 $). [R] https://www.perplexity.ai/hub/pricing . **P:** Selfbook ile otel rezervasyonu; satıcı **doğrulanamadı**. Pro Perks otel indirimi yalnızca ABD'li Pro aboneleri için ve rezervasyon başına en fazla 200 $. [R] https://www.perplexity.ai/hub/legal/pro-perks-terms-and-conditions
- **Türkiye / grup / hava:** **Doğrulanamadı** ya da görülmedi. Seyahat özelliğinin 2026'daki durumu **doğrulanamadı**.

#### 2.7 Tripadvisor
- **Ne yapıyor:** Yorum ve otel meta-araması; Viator ile aktivite satışı; AI itinerary üreticisi (2023) ve AI asistan. [R] https://tripadvisor.mediaroom.com/Tripadvisor-launches-AI-powered-travel-planning-product
- **İş modeli:** **CPC/meta (oteller)** ve **P (Viator, deneyimler)**. FY2025'te oteller ve diğer gelir 750 milyon $ (−%8), Experiences 924 milyon $ (+%10). [R-dizin] https://ir.tripadvisor.com/static-files/d83c11bc-36c6-44b1-9795-c6bc13284c35 . TheFork'u American Express'e satma anlaşması 15.06.2026'da imzalandı, gerekçe deneyim stratejisine odaklanmak. [R] https://tripadvisor.mediaroom.com/2026-06-15-Tripadvisor-Enters-into-Agreement-to-Sell-TheFork-to-American-Express-for-700-Million ; satış 01.11.2026'da tamamlandı (bkz. §6.1).
- **Türkiye:** Türkçe site var; Sapanca bungalovları yorum ve fiyat karşılaştırmasıyla listeleniyor. [R-dizin] https://www.tripadvisor.com.tr/ (403)
- **Grup:** AI itinerary yol arkadaşlarıyla paylaşılabiliyor; oylama ve masraf yok. [R]
- **AI dağıtımı:** Tripadvisor ve Viator uygulamaları Claude'da; OpenAI ve Perplexity ortaklıkları var. [R] https://tripadvisor.mediaroom.com/2026-04-23-How-AI-Is-Changing-the-Way-We-Plan-Travel
- **2026 gelişmesi:** 11.08.2026'da Tripadvisor Group deneyimlerinden bir seçkinin Airbnb'de satılacağı ortaklık duyuruldu. [R] https://tripadvisor.mediaroom.com/2026-08-11-Tripadvisor-Group-and-Airbnb-Announce-Experiences-Partnership

#### 2.8 Airbnb
- **Ne yapıyor:** Konaklama pazaryeri; Mayıs 2025'ten beri Deneyimler ve Hizmetler de aynı uygulamada. [R] https://news.airbnb.com/airbnb-2025-summer-release/
- **İş modeli:** **P (marketplace, kendi checkout'u).** Amex Travel üzerinden dağıtım ortaklığı. [R] https://news.airbnb.com/airbnb-q3-2026-financial-results/ . "Şimdi rezerve et, sonra öde" seçeneği Türk Lirası'nda kullanılamıyor. [R] https://www.airbnb.com/help/article/2143/can-i-split-the-cost-of-my-reservation-across-multiple-payments
- **Türkiye:** airbnb.com.tr Türkçe, fiyatlar TL. Ana sayfada **"Yakınlarınızdaki hafta sonu kaçamakları"** bölümü ve **"Kulübe - Sapanca"** bağlantısı var; bağlantılar esnek tarih ve hafta sonu parametresi taşıyor. [R] https://www.airbnb.com.tr/
- **Grup:**
  - Ortak wishlist'te davetliler not ekleyebiliyor, ilanlara artı/eksi oy verebiliyor, önerilen tarihleri ve kişi sayısını değiştirebiliyor. [R] https://www.airbnb.com/help/article/1236
  - Grup split payment 2017'de küresel açılmıştı [R] https://news.airbnb.com/airbnb-makes-group-travel-easy-with-global-launch-of-split-payments ; bugün yardım sayfası toplam bedelin bölünemediğini söylüyor [R] https://www.airbnb.com/help/article/444 . Çalışan bir grup ödeme özelliği **bulunamadı**.
  - Eylül 2026'da tanıdıklarla bağlantı kurma ve uygulama içi mesajlaşma. [R] https://news.airbnb.com/airbnb-2026-fall-update/
- **AI:** Kendi kelimelerinle veya sesle arama ABD'den başlıyor; kendi AI trip planlama ajanı **2027'nin ilk yarısı** için planlanıyor. [R] (Fall Update; Q3 2026 sonuçları)
- **Kamp/outdoor:** TR sitesinde "Açık hava", "Dağlar" sekmeleri ve "Kulübeler" türü var; deneyimlerde "Açık hava". [R]
- **Weekend Radar örtüşmesi:** Kümedeki en güçlü örtüşme: esnek hafta sonu, "yakınlarınızdaki", kişi sayısı, sekme bazlı his. Sürüş süresi menzili, hava durumu ve kişi başı maliyet bölüşümü yok.
- **Ölçek:** Q3 2026'da gelir yıllık %19 artışla 4,9 milyar $; 5,5 milyonun üzerinde ev sahibi. Şirket rezervasyon başına ortalama 3 misafir olduğunu ve yer seçiminin çoğu zaman ortak karar olduğunu söylüyor. [R] https://news.airbnb.com/airbnb-q3-2026-financial-results/

#### 2.9 Kısa notlar (ana listeye alınmadı)
- **Roadtrippers:** Rota üzerinden keşif, 50.000'in üzerinde kamp yeri, AI planlayıcı "Autopilot"; abonelik yıllık 35,99–59,99 $. Kapsam ABD, Kanada, Yeni Zelanda ve Avustralya; **Türkiye yok**. [R] https://roadtrippers.com/about/ , https://roadtrippers.com/membership/
- **Türkiye'ye özgü AI planlayıcılar:** Hafta sonu, outdoor ya da grup odaklı yerli bir AI planlayıcı bulunamadı (3 aramalık tarama). Bulunanlar: bireysel geliştiricinin ücretsiz iOS uygulaması WanderAI [R] https://apps.apple.com/tr/app/wanderai/id6764005259 ve AI içermeyen sesli rehber GeziBilen [R] https://www.gezibilen.com/ . Enuygun'un MCP sunucusu bir planlayıcı değil, envanter katmanı (bkz. §5.7).
- **Uzun kuyruk:** "Weekend Ideas" (zaman, hava, bütçe ve birlikte gidilen kişilere göre aktivite önerisi; şehir bazlı) ve "WeatherRoam" (harita üzerinde varış noktasının hava tahmini ve sürüş süresi) gibi küçük uygulamalar Weekend Radar girdilerinin bir kısmını tek tek karşılıyor; hiçbiri sürüş süresi tavanıyla filtrelemiyor. [mağaza, arama özeti] https://apps.apple.com/us/app/-/id6754968056 , https://apps.apple.com/us/app/weatherroam-road-trip-weather/id6759295188

### Varsayım
- Google AI Modu Türkçe olarak "Sapanca'da bu hafta sonu göl kenarı" türü bir sorguya Maps ve Hotels verisiyle bugün de cevap verebilir. Hesap/giriş kuralı nedeniyle test edilmedi.
- Wanderlog otel trafiğinden affiliate geliri elde ediyor; sayfa bunu ima ediyor, açıkça yazmıyor.
- ChatGPT uygulamaları Türkiye'de açık: hariç tutulan bölge listesinden yapılan bir çıkarım; partner bazında doğrulanmadı.

### Öneri
- **AI planlayıcı tek başına fark değil.** Herkes ChatGPT, Gemini, Claude ya da MCP'de; Wanderlog ve Layla gibi girişimler bile Türkçe değil. Fark, bu kümede kimsenin birleştirmediği dört şeyde: sürüş süresi menzili, hava tahminiyle sıralama, elle doğrulanmış yerel outdoor arzı ve tek akışlı grup döngüsü.
- **Airbnb'nin Türkiye'deki "hafta sonu kaçamağı" ve wishlist oylaması doğrudan referans alınmalı.** Weekend Radar'ın bu iki şeyi Airbnb'den iyi yapması gerekmiyor; Airbnb'nin yapmadığı menzil, hava, kişi başı maliyet ve kamp/aktivite tarafında fark yaratması gerekiyor.
- **Dağıtım:** Weekend Radar'ın ileride bir MCP sunucusu veya ChatGPT/Claude uygulaması olarak sunulması [02-keywords-ai-search.md](02-keywords-ai-search.md)'deki öneriyle tutarlı; Enuygun ve Tripadvisor aynı yolu izliyor. Bu yalnızca bir not; kod onaya bağlı.

### Açık soru
- Airbnb AI arama ve AI ajanı Türkiye'ye ne zaman gelecek? Sapanca–Kartepe ve İğneada'da Airbnb arzı ne büyüklükte (sayılmadı)?
- Google AI Modu otel rezervasyonu Türkiye'ye ne zaman gelecek?
- Türkiye'deki kısa dönem kiralama mevzuatı Airbnb arzını ve bizim doğrulanmış tesis listemizi nasıl etkiliyor? **[HUKUK-UZMAN]** (bkz. [12-legal.md](12-legal.md) §4)

---

## 3. Küme 2 — Grup planlama ve masraf paylaşımı

Bu küme Weekend Radar'ın büyüme motorunun (grup planı) doğrudan rakibi. Soru şu: 4–12 kişilik bir arkadaş grubu bugün tarihe, yere ve paraya nasıl karar veriyor?

### Doğrulanmış

#### 3.1 Splitwise
- **Ne yapıyor:** Grup içi ortak harcamaları kaydediyor, bakiyeyi ve "kim kime borçlu" listesini çıkarıyor. Şirket ABD'nin Providence kentinde. [R] https://www.splitwise.com/about
- **İş modeli:**
  - **A:** yok.
  - **P (para transferi):** Splitwise Pay yalnızca ABD'de yaşayanlara açık; banka hizmetini Coastal Community Bank veriyor. Pay by Bank (açık bankacılık, Tink) İngiltere'de vardı, 10.10.2025'te Fransa, Almanya ve Avusturya'ya genişledi. [R] https://www.splitwise.com/pay , https://www.splitwise.com/press/splitwise-expands-pay-by-bank-across-france-germany-and-austria-with-tink
  - **S:** Ücretsiz katman günde 4 harcamayla sınırlı. Pro'da aylık plan ve bir seyahat grubuna 30 gün Pro açan "Trip Pass" içeren yıllık planlar var. Resmi fiyat sayfada yazmıyor: **doğrulanamadı**. TR App Store'da plan adı belirtilmeden ₺19,99–₺1.299,99 arası uygulama içi satın almalar listeleniyor. [R] https://kb.splitwise.com/pro/what-is-splitwise-pro ; [mağaza] https://apps.apple.com/tr/app/splitwise/id458023433
  - **API:** Self-serve API ticari kullanıma kapalı; ayrı lisans gerekiyor. [R] https://dev.splitwise.com/
- **Türkiye:** Uygulama TR mağazasında var, arayüz Türkçe değil. Para birimi listesinde TRY var. Para transferi özellikleri Türkiye'de yok; burada yalnızca kayıt aracı. [R] https://secure.splitwise.com/api/v3.0/get_currencies ; [mağaza]
- **Grup:** Masraf defteri, eşit veya özel paylaştırma. 14.10.2026'da çıkan Itemize ile fişteki kalemleri herkes kendisi seçiyor ve QR kodla uygulamasız katılabiliyor (ABD ve İngiltere). Tarih/yer oylaması ve ortak program yok. [R] https://www.splitwise.com/press/splitwise-launches-new-feature-that-takes-the-awkwardness-out-of-splitting-the-check
- **AI:** Resmi sayfalarda AI olarak pazarlanan özellik yok (fiş tarama var). [R] https://www.splitwise.com/pro
- **Ölçek:** Resmi ifade yalnızca "on milyonlarca kişi"; kesin sayı **doğrulanamadı**. 2021'de 20 milyon $ A Serisi [3P] https://webrazzi.com/2021/04/29/harcama-paylasma-uygulamasi-splitwise-20-milyon-dolar-yatirim-aldi/ . Gelir **doğrulanamadı**.

#### 3.2 Tricount (bunq)
- **Ne yapıyor:** Seyahat ve ev için grup masraf paylaşımı. Ücretsiz, reklamsız ve limitsiz olduğunu söylüyor. [R] https://tricount.com/
- **İş modeli:** **S/R:** yok. **P:** Uygulama içinden ödeme talebi ve bakiye kapatma var; 2025'te bunq ödemeleri uygulamaya entegre edildi. Asıl gelir mantığı bunq bankasına müşteri kazandırmak (bunq 2022'de satın aldı). Para transferini yapan lisanslı kuruluş sayfada yazmıyor: **doğrulanamadı**. [R] https://tricount.com/ ; [mağaza] https://apps.apple.com/tr/app/tricount-split-settle-bills/id349866256 ; [3P] https://techcrunch.com/2022/05/03/bunq-to-acquire-group-expenses-app-tricount
- **Türkiye:** TR mağazasında var; Google Play TR başlığı Türkçe. iOS'ta Türkçe arayüzün güncel durumu ve TRY desteği **doğrulanamadı**. bunq ödemelerinin Türkiye'de çalışıp çalışmadığı **doğrulanamadı**. [mağaza] https://play.google.com/store/apps/details?id=com.tribab.tricount.android&hl=tr&gl=TR
- **Grup:** Yalnızca masraf defteri. Oylama ve program yok. [R]
- **AI:** Bulunamadı.
- **Ölçek:** Satın alma anında 5,2 milyondan fazla kayıtlı kullanıcı [R] https://press.bunq.com/213869-bunq-becomes-second-biggest-neobank-in-eu . Mağaza açıklamasında 24 milyondan fazla kullanıcı beyanı [mağaza].

#### 3.3 Partiful
- **Ne yapıyor:** Uygulama indirmeden açılan davet linki; katılım yanıtı (RSVP), toplu mesaj, tarih anketi, bilet satışı. [R] https://partiful.com/
- **İş modeli:** **P:** Bilet satışı Stripe altyapısıyla, yalnızca ABD ve İngiltere'de; komisyon **doğrulanamadı**. **S/uygulama içi:** Partiful Plus gibi ücretli eklentiler [mağaza]. Misafirlerin Venmo veya CashApp ile "katkı" göndermesi Partiful üzerinden geçmiyor. **A/R:** doğrulanamadı. [R] https://info.partiful.com/blog/post/introducing-ticketing-on-partiful
- **Türkiye:** Arayüz yalnızca İngilizce. Stripe Türkiye'de işletmelere açık olmadığı için bilet tarafı fiilen kapalı. [R] https://stripe.com/global . Şirket 2025'te 100'den fazla ülkede etkinlik organize edildiğini söylüyor. [R] https://info.partiful.com/blog/post/your-year-in-parties-the-partiful-2025-after-party-recap
- **Grup:** Tarih oylaması ("Find-a-Time") var; etkinlik türleri arasında grup gezisi sayılıyor. Yer oylaması, masraf defteri ve çok günlük program yok. [R] https://info.partiful.com/blog/post/2024-year-in-review ; [mağaza]
- **AI:** Bulunamadı.
- **Ölçek:** Her ay "milyonlarca" kişinin kullandığı söyleniyor [R]; kesin sayı **doğrulanamadı**. 20 milyon $ A Serisi yalnızca üçüncü taraf kaynakta. [3P] https://sacra.com/research/partiful

#### 3.4 SquadTrip
- **Ne yapıyor:** Grup gezisi ve retreat organizatörleri için rezervasyon sayfası, depozito ve taksit tahsilatı, kayıt formu ve program. [R] https://squadtrip.com/
- **İş modeli:**
  - **P (organizatör adına tahsilat):** Ödeme başına %6 platform ücreti (Stripe kart ücreti dahil). Para organizatörün kendi Stripe veya Square hesabına gidiyor; yani merchant organizatör, SquadTrip yazılım katmanı. [R] https://squadtrip.com/pricing
  - **S:** Premium aylık 29 $ veya yıllık 299 $. [R]
- **Türkiye:** Arayüz İngilizce. Stripe Türkiye'de işletmelere açık değil, bu yüzden Türkiye merkezli bir organizatörün kullanması pratikte mümkün görünmüyor (çıkarım; Square'in Türkiye durumu doğrulanmadı). [R] https://stripe.com/global
- **Grup:** Organizatör–katılımcı modeli. Arkadaş grubu içi oylama ve masraf defteri yok.
- **AI:** Organizatörün yüklediği broşür veya PDF'ten rezervasyon sayfasını otomatik kuruyor. [R] https://squadtrip.com/
- **Ölçek:** Şirket beyanı: 2.000'den fazla organizatör, 50.000'den fazla gezgin. [R]. Fonlama **doğrulanamadı**.

#### 3.5 WhatsApp (gruplar, anket, etkinlik)
- **Ne yapıyor:** Türkiye'de grup planlamanın fiili aracı. Grup sohbetinde anket, katılım yanıtlı etkinlik kartı ve konu bazlı Topluluklar var. [R] https://faq.whatsapp.com/495856382464992/?lang=en
- **İş modeli:** Bu kullanımda tüketiciye ücretsiz; A, P, S, R yok.
- **Türkiye:** Türkçe arayüz ve yardım merkezi var. TÜİK'e atfen bireylerin %90,0'ının WhatsApp kullandığı yazıldı (2026); TÜİK bülteninin kendisi okunamadı. [3P] https://www.haberler.com/teknoloji/internet-kullanan-bireylerin-orani-yuzde-92-3-oldu-20118584-haberi/
- **Grup:**
  - Anket en fazla 12 seçenek alıyor; çoklu seçim, gizli oy ve bitiş zamanı var. 04.08.2026'da anket sorusunu 15 dakika içinde düzenleme eklendi. [R] https://faq.whatsapp.com/796470361614974/?cms_platform=android&lang=en , https://blog.whatsapp.com/your-group-chats-upgraded-introducing-better-polls-all-and-more
  - Etkinlik kartında ad, tarih, saat ve konum var; katılım yanıtı "Gidiyorum / Belki / Gitmiyorum". [R] https://faq.whatsapp.com/3313983622238973/?cms_platform=web
  - Yardım sayfasının kendisinin yazdığı kısıtlar: sohbette olmayan kişi etkinliğe davet edilemiyor, gruba sonradan katılan eski etkinliği göremiyor, etkinliği tek kişi düzenliyor. [R] (aynı sayfa)
  - Masraf defteri, kişi başı maliyet hesabı ve çok günlük program yok. [R]
- **AI:** Grup planlamaya dönük AI özelliği okunan sayfalarda yok (Meta AI bu araştırmada incelenmedi).
- **Ölçek:** Küresel 3 milyardan fazla kullanıcı. [R] (blog duyurusu)

#### 3.6 Payla (Türkiye)
- **Ne yapıyor:** Tatil, ev ve apartman grupları için masraf kaydı ve borç hesabı. Borçlu, alacaklının IBAN'ını kopyalayıp parayı kendi bankasından gönderiyor; uygulama para taşımıyor. [mağaza] https://apps.apple.com/tr/app/payla-tek-t%C4%B1kta-b%C3%B6l/id6748067386?l=tr
- **İş modeli:** **S:** Pro haftalık ₺49,99, aylık ₺129,00, yıllık ₺999,99, ömür boyu ₺2.999,99 [mağaza]. **P:** yok (kayıt modeli). **A/R:** doğrulanamadı.
- **Türkiye:** Türkçe, TL, IBAN akışı. Künyede Cloudbud Teknoloji Yazılım A.Ş. ve Hollanda'da Greenbox Farms B.V. geçiyor. [R] https://cloudbud.co
- **Grup:** Grup, davet, masraf kaydı ve borç özeti. Oylama ve program yok.
- **AI:** Bulunamadı.
- **Ölçek:** Mağazada 45 değerlendirme [mağaza]. Kullanıcı ve fonlama **doğrulanamadı**.

#### 3.7 Kısa notlar (ana listeye alınmadı)
- **Troupe (JetBlue Travel Products):** 2022'de tarih, yer, aktivite ve konaklama oylamasını Vrbo yönlendirmesiyle birleştiren grup seyahati uygulaması olarak çıktı. [R] https://s202.q4cdn.com/521076508/files/doc_news/2022/09/09-21-2022-140010725.pdf . Bugün troupe.com alan adı DNS'te çözülmüyor ve App Store sayfası 404 veriyor; resmi kapanış duyurusu bulunamadı. Kümede "keşif + oylama + yönlendirme" fikrini deneyen tek büyük şirket ürünüydü ve **ayakta değil**.
- **Let's Jetty:** 2023'te kurulmuş ücretsiz grup planlayıcı (davet, tercih anketi, program); ödeme toplamıyor. [R] https://www.letsjetty.com/about
- **Diğer Türk masraf uygulamaları:** Kassa'nın App Store sayfası 404 veriyor, güncel durumu **doğrulanamadı** [3P] https://webrazzi.com/2021/04/29/harcama-paylasma-uygulamasi-splitwise-20-milyon-dolar-yatirim-aldi/ . Splitby ve Hesap Paylaş adlı küçük Türkçe uygulamalar var; ölçekleri **doğrulanamadı**. Tarih ve yer oylaması yapan bir Türk grup seyahati girişimi bulunamadı.
- **Uzun kuyruk AI grup planlayıcıları:** App Store'da "AI group trip planner" konumlu çok sayıda küçük uygulama var (ör. Hoku, TRIPTI.ai, WaySide); Austin merkezli Anywayr grup seyahatinin "işletim sistemi" olmayı hedefliyor. [mağaza, arama özeti] https://apps.apple.com/app/id1552325077 , https://apps.apple.com/app/id6759098014 ; [3P] https://thenextweb.com/news/ai-group-travel-planning-anywayr . Hiçbirinin Türkiye kapsamı ya da ölçeği doğrulanmadı.

### Varsayım
- Türkiye'de 4–12 kişilik arkadaş grubunun fiili akışı "WhatsApp grubu + anket + biri Google Maps'te bakar + masraf Splitwise/Payla ya da not defteri + IBAN" şeklinde. Bu, araştırmadaki parçaların birleştirilmesiyle çıkarılmış bir tablo; kullanıcı görüşmesiyle ölçülmedi.
- Troupe'un kapanması grup oylamasının tek başına bir ürün olamadığına işaret ediyor olabilir: kapanış nedeni bilinmiyor.

### Öneri
- **WhatsApp'ın yerine değil, içine çalışın.** Grup planı uygulama indirmeden açılan bir link olmalı (Partiful modeli); anket ve plan kartı WhatsApp'a paylaşılabilmeli. WhatsApp'ın kendi yardım sayfasında yazan eksikler (dışarıdan davet yok, tek düzenleyici, masraf yok, çok günlük program yok) doğrudan ürün gereksinimine dönüşebilir.
- **Masraf defteri "kayıt + IBAN" modelinde kalmalı.** Türkiye'de Splitwise ve Tricount'un ödeme özellikleri yok; Payla aynı modeli kullanıyor; 6493 nedeniyle para toplamak MVP dışı ([12-legal.md](12-legal.md) §risk matrisi). Splitwise'ın API'si ticari kullanıma kapalı olduğu için entegrasyon değil, kendi modülümüz gerekiyor.
- **Splitwise'ın "Trip Pass" fikri** (bir seyahat grubuna süreli Pro) ileride gelir modeli için not edilmeli (Faz 4).

### Açık soru
- Türk kullanıcılar masraf defteri için ayrı bir uygulama mı kullanıyor, yoksa WhatsApp mesajı ve not mu? Ölçülmedi; Faz 2 kullanıcı görüşmesi sorusu.
- Troupe neden kapandı? Resmi duyuru bulunamadı.

---

## 4. Küme 3 — Kamp, outdoor ve glamping

Bu küme Weekend Radar'ın arz tarafındaki en doğrudan rakip. Faz 0'da kamp ve küçük bungalovların çoğunlukla tek kanaldan (WhatsApp, telefon, Instagram) satıldığı bulunmuştu ([11-turkey-supply.md](11-turkey-supply.md)); burada bu arzı kimin keşfettirdiğine bakıldı.

### Doğrulanmış

#### 4.1 Hipcamp
- **Ne yapıyor:** ABD merkezli kamp pazaryeri: özel arazide kamp, glamping, kamp alanları ve karavan parkları. Mayıs 2025'te ABD envanterini 500.000'in üzerine çıkardığını duyurdu. [R, BusinessWire bülteninin kopyası] https://markets.financialcontent.com/wral/article/bizwire-2025-5-20-everywhere-you-want-to-camp-hipcamp-doubles-us-campsite-inventory-to-offer-worlds-largest-catalog-of-outdoor-destinations
- **Pazar:** ABD, Kanada, Avustralya, Yeni Zelanda, İngiltere ve Fransa. [R-dizin] https://support.hipcamp.com/hc/en-us/articles/360025121711-Where-does-Hipcamp-operate . 2022'deki İngiltere/Fransa adımından sonra yeni ülke bulunamadı.
- **İş modeli:** **P:** Ödeme Hipcamp'te. İlan ücretsiz; ev sahibinden onaylı rezervasyon üzerinden komisyon alınıyor ve oran mülk türüne göre değişiyor; resmi yüzde **doğrulanamadı**. [R] https://www.hipcamp.com/en-US/host . Misafirden her rezervasyonda değişken hizmet bedeli (en az 3 $). [R-dizin] https://support.hipcamp.com/hc/en-us/articles/360025121211 . **A:** Ambassador programı (Faz 0).
- **Türkiye:** Yok.
- **Grup:** Tek seferde tek alan rezerve ediliyor; grup için ödeme adımı tekrarlanıyor. Yardım merkezi bu konuda ileride araç yapacaklarını söylüyor. Arkadaşlar "trip"e davet edilebiliyor. Oylama ve masraf paylaşımı yok. [R-dizin] https://support.hipcamp.com/hc/en-gb/articles/16870189818132-How-do-I-make-a-booking-for-a-larger-group
- **AI:** CEO ürün dönüşümünü yapay zekâya bağlıyor, ama adı konmuş bir tüketici AI özelliği bulunamadı; mühendislik blogu iç kullanımı anlatıyor. [R] https://www.hipcamp.com/journal/engineering/using-ai-at-hipcamp-introduction
- **Weekend Radar örtüşmesi:** Grup büyüklüğüne ve araç tipine göre filtre, iki nokta arasında arama yapan "Roadtrip" (beta). Sürüş süresine göre menzil, hava ve "his" araması bulunamadı.
- **Ölçek:** 7 milyonun üzerinde kampçı (Mayıs 2025 bülteni); ev sahibi sayfasında 2025'te ev sahiplerine 300 milyon $'ın üzerinde ödeme. [R] Gelir **doğrulanamadı**.

#### 4.2 Pitchup
- **Ne yapıyor:** İngiltere merkezli kamp, glamping ve tatil parkı rezervasyon platformu. Yaklaşık 5.300 alan, 67 ülke. [R-dizin] https://www.pitchup.com/how-booking-works
- **İş modeli:** **P:** İlan ücretsiz; komisyon işletmeden, depozito kısmından alınıyor; müşteriden ücret yok; fiyat paritesi şartı var. Oran **doğrulanamadı**. [R-dizin] https://pitchup.com/about/faq/suppliers
- **Türkiye:** TR sayfaları var, ama arama özetlerine göre bölgesel sürüme bağlı olarak 1–3 rezerve edilebilir alan görünüyor; pilot bölgelerde ilan yok. [R-dizin] https://www.pitchup.com/campsites/turkey
- **Grup / AI:** Bulunamadı. **Filtreler:** köpek kabul, aile dostu, şu an açık vb. [R-dizin]
- **Ölçek:** 2025'te yıllık 1 milyon rezervasyon [3P] https://moderncampground.com/?p=72462 . Gelir **doğrulanamadı**.

#### 4.3 Campspace
- **Ne yapıyor:** Hollanda kökenli doğa konaklama pazaryeri: kendi çadırın/karavanın için saha ya da glamping, ağaç ev, tiny house. 9 Avrupa ülkesi. [R] https://campspace.com/en
- **İş modeli:** **P:** SSS'de ev sahibinin fiyatına 3 € sabit ücret ve %17 komisyon eklendiği yazıyor; arama özeti aynı SSS için farklı bir sürüm (4 € + %13) gösterdi, hangisinin güncel olduğu **doğrulanamadı**. [R] https://campspace.com/en/faq . **A:** BE/NL/DE affiliate programı (Faz 0).
- **Türkiye:** Yok. **Grup / AI:** Bulunamadı; evcil hayvan filtresi var.
- **Ölçek:** 1 milyonun üzerinde rezervasyon beyanı. [R]

#### 4.4 Kampyeri.org (Türkiye)
- **Ne yapıyor:** Türkiye kamp alanı dizini: çadır, karavan, bungalov, glamping, tiny house; il, destinasyon ve milli parka göre. 2020'de başlamış bir aile projesi olarak tanıtılıyor; adres Ayvalık. Tüzel kişi adı sayfada yok. [R] https://kampyeri.org/sayfa/hakkimizda
- **İş modeli:** Rezervasyon aracılığı yok, affiliate yok: platform yer ayırtmadığını, sözleşme kurmadığını ve bedel tahsil etmediğini yazıyor. [R] https://kampyeri.org/sayfa/turizm-belgesi-beyani-ve-sorumluluk . İşletme kaydı ücretsiz; işletmelere CafePOS, e-fatura, web sitesi ve KBS gibi hizmetler sunuyor (fiyat yok). Reklam ve öne çıkarma **doğrulanamadı**. [R] https://www.kampyeri.org/
- **Türkiye envanteri:** 500'ün üzerinde alan beyanı. Pilot bölgelerde Sapanca 44, Kartepe 4, Kırklareli 4–5 ilan; İğneada'da tek ilan (Longosphere Glamping). Sapanca ilanlarının yalnızca 2'sinde fiyat var. [R] https://kampyeri.org/destinasyon/sapanca-kamp-alanlari , https://kampyeri.org/destinasyon/kartepe-kamp-alanlari , https://kampyeri.org/sehir/kirklareli-kamp-alanlari
- **Rezervasyon akışı:** İlan sayfasındaki form tarih ve kişi sayısını alıp hazır bir WhatsApp mesajı açıyor. [R] https://kampyeri.org/kamp-alani/black-wooden-bungalov
- **KTB belge no:** Örneklenen ilanlarda ve listelerde **görülmedi**. "Turizm Belgesi Beyanı ve Sorumluluk" sayfası belge sorumluluğunu işletmeye bırakıyor ve belge beyan etmeyen ilanlarda satış dili kullanılmadığını söylüyor. İlan sayfasında ise "Doğrulanmış Kamp Yeri" rozeti var; rozetin neyi doğruladığı açıklanmıyor. [R]
- **Uygulama:** Android ve iOS uygulaması var. [R] https://play.google.com/store/apps/details?id=org.kampyeri.org
- **Weekend Radar örtüşmesi:** "Köpek kabul edilir", "Göl kenarı" filtreleri ve harita var. Fiyat filtresi, mesafe/sürüş süresi ve hava durumu yok. [R]
- **Grup / AI:** Yok.
- **Ölçek:** 500+ alan beyanı dışında kullanıcı, gelir ve indirme sayısı **doğrulanamadı**.

#### 4.5 Kampline (Türkiye)
- **Ne yapıyor:** Kendini Türkiye'nin en kapsamlı outdoor, kamp ve doğa sporları pazaryeri olarak tanıtıyor: kamp alanı ve bungalov rezervasyonu, doğa etkinliği ve tur bileti, ekipman pazaryeri, yol arkadaşı ağı. [mağaza] https://apps.apple.com/tr/app/id6788502979
- **İş modeli:** **P (iddia):** Platform içi rezervasyon, bilet ve "güvenli ödeme". Merchant, komisyon ve ödeme sağlayıcısı **doğrulanamadı** (site 403). KTB/TÜRSAB belge gösterimi **doğrulanamadı**. Platform içi konaklama ve tur bileti satışı acentalık, paket tur ve belge gösterimi açısından incelenmeli. **[HUKUK-UZMAN]**
- **Türkiye:** Türkçe açıklama; App Store satıcısı gerçek kişi. Envanter **doğrulanamadı**.
- **Grup:** Yol arkadaşı ağı ve organizatör profilleri var; oylama ve masraf **doğrulanamadı**. **AI:** Bulunamadı.
- **Ölçek:** Mağazada 16 değerlendirme. Erken aşama izlenimi veriyor (varsayım). [mağaza]

#### 4.6 park4night
- **Ne yapıyor:** Karavan, van ve kamp için topluluk tabanlı yer dizini; 400.000'in üzerinde yer. [R] https://park4night.com/en/search?lat=40.7&lng=30.27&z=10
- **İş modeli:** **S:** park4night+ yıllık 9,99 € (TR App Store'da yıllık ₺599,99). [R] https://park4night.com/en/subscription , https://apps.apple.com/tr/app/id430946556 . **Ücretli listeleme:** işletmeler için yıllık 0–3.000 € paketler. [R] https://park4night.com/en/premium . **R:** Ücretsiz sürümde reklam. **A/yönlendirme:** 5.000'in üzerinde alan doğrudan linkle rezerve edilebiliyor; kendisi merchant değil. [R]
- **Türkiye:** Türkçe arayüz yok; geliştirici Türkçe çevirinin planlanmadığını yazmış. TR envanter sayısı **doğrulanamadı**. [R] (App Store TR yanıtı)
- **Grup / AI:** Bulunamadı. **Örtüşme:** "Yakınımda" haritası ve rota boyunca arama. Hava ve bütçe yok.
- **Ölçek:** App Store açıklamasında yaklaşık 9 milyon gezgin. [R]

#### 4.7 AllTrails
- **Ne yapıyor:** Yürüyüş, koşu ve bisiklet rotası keşfi ve navigasyonu; dünya genelinde 500.000'in üzerinde rota. [R] https://www.alltrails.com/press
- **İş modeli:** **S:** Base (ücretsiz), Plus ve Peak. Peak, Mayıs 2025'te AI ile rota oluşturma ve rotayı kısaltma/kolaylaştırma özellikleriyle duyuruldu. Fiyatlar resmi bültende yok; üçüncü taraf kaynakta Peak yıllık 79,99 $, Plus yıllık 35,99 $. [R] https://www.alltrails.com/press/alltrails-expands-membership-offering-with-alltrails-peak ; [3P] https://techcrunch.com/2025/05/12/alltrails-debuts-a-80-year-membership-that-includes-ai-powered-smart-routes
- **Türkiye:** Türkçe arayüz yok; TR rotaları var (Göreme, Likya Yolu). TR rota sayısı **doğrulanamadı**. [R-dizin]
- **AI (kümenin lideri):** AI smart-routing; 20.11.2025'te ChatGPT uygulaması (500.000'in üzerinde doğrulanmış rota); 23.04.2026'da Claude entegrasyonu. [R] https://www.alltrails.com/press/introducing-alltrails-in-chatgpt , https://www.alltrails.com/en-gb/press/strike-up-a-conversation-with-alltrails-in-claude
- **Hava:** Peak'teki Trail Conditions sıcaklık, yağış ve kar derinliği veriyor; şirket bunu platform içinde bir hava uygulaması gibi tanımlıyor. [R] (Peak bülteni). 2026'da rota üzerinde kamp yeri ara noktaları eklendi. [R] https://www.alltrails.com/press/our-newest-tools-for-the-trail
- **Grup:** Bulunamadı. **Konaklama/bütçe:** Yok.
- **Ölçek:** 25.08.2026'da 100 milyon üye. [R] https://www.alltrails.com/press/alltrails-community-reaches-100-million-members

#### 4.8 Kısa notlar (ana listeye alınmadı)
- **Wikiloc:** Türkçe destekli rota uygulaması; Premium'da hava tahmini var. [R] https://apps.apple.com/tr/app/id432102730 . TR rota sayıları yalnızca arama özetinden ve olağan dışı yüksek (yürüyüşte 500 binin üzerinde); site 403 verdiği için teyit edilemedi.
- **Glamping Hub:** 110'dan fazla ülkede glamping pazaryeri; ev sahibinden %4, misafirden %0–20 hizmet bedeli. [R] https://glampinghub.com/faq . TR sayfaları var ama "eşleşme bulunamadı" gösteriyor. [R] https://glampinghub.com/turkey/
- **kampyerleri.org:** Kampyeri.org'dan farklı, reklamla dönen bir kamp içerik rehberi. [R] https://www.kampyerleri.org/
- **bungalow.com.tr:** Kendini bağımsız rehber olarak tanımlıyor, acente olmadığını yazıyor; Sakarya'da 354 bungalov listeliyor. İlanların Bakanlık onaylı olduğunu söylüyor ama belge numarası göstermiyor; birçok ilanda 0 ₺ görünüyor. [R] https://www.bungalow.com.tr/
- **bungalovdunyasi.com:** Tek ilan görünüyor; komisyonsuz WhatsApp/telefon yönlendirmesi ve işletmelere ücretsiz takvim uygulaması. [R] https://www.bungalovdunyasi.com/
- **Kampbu:** Kampbu Kamp ve Doğa Turizmi Teknoloji Ltd. Şti.; sitede çevrim içi rezervasyon hizmetini durdurduğu yazıyor, nedeni belirtilmemiş. [R] https://kampbu.com/
- **DKMP "Milli Parklar" uygulaması:** Bakanlığa göre korunan alanlardaki faaliyetler için rezervasyon uygulamadan yapılabiliyor. [R] https://www.tarimorman.gov.tr/DKMP/Haber/390/Korunan-Alanlar-Bayram-Tatiline-Hazir . Kamp alanı için çevrim içi rezervasyon ve ödeme **doğrulanamadı**; OGM'nin kamuya açık bir kamp rezervasyon sistemi bulunamadı.

### Varsayım
- Türkiye'de yerli kamp/bungalov platformlarının ortak modeli "dizin + WhatsApp yönlendirmesi". Kampyeri.org, bungalow.com.tr ve bungalovdunyasi.com sözleşme kurmadıklarını ve ödeme almadıklarını açıkça yazıyor; Kampbu rezervasyonu bırakmış. Bu model, Faz 0'daki "tek kanal" bulgusunun platform tarafındaki karşılığı.
- Belge numarası göstermemek ve sorumluluğu işletmeye bırakmak, 31.12.2025 Tebliği sonrasında yerli dizinlerin "satış" yerine "bilgi" diline çekildiğini düşündürüyor (gözlem, hukuki yorum değil).
- Hipcamp benzeri bir küresel oyuncunun yakın dönemde Türkiye'ye girdiğine dair kanıt yok; Pitchup ve Glamping Hub'ın TR sayfaları var ama envanterleri yok.

### Öneri
- **Kampyeri.org en yakın yerli rakip ve en mantıklı veri ortağı adayı.** Envanteri ve "göl kenarı / köpek" filtreleri Weekend Radar'ın "his" girdisine benziyor; eksikleri (fiyat, menzil, hava, grup, belge no) tam olarak Weekend Radar'ın katmanı. Faz 0'daki ortaklık görüşmesi önerisi geçerli; izinsiz veri kaynağı olarak kullanılmamalı.
- **Belge numarasını göstermek bir farklılaşma olabilir.** Yerli dizinlerin hiçbiri göstermiyor; Tatilsepeti ve Enuygun gösteriyor (§5). Weekend Radar'ın "doğrulanmış" iddiası KTB belge no doğrulamasını içermeli ([12-legal.md](12-legal.md) §4). **[HUKUK-UZMAN]**
- **Hava ve rota katmanında AllTrails örnek alınmalı:** "Trail Conditions" mantığı (yağış, sıcaklık, kar) Weekend Radar'ın hava girdisinin tüketici dilindeki karşılığı.

### Açık soru
- Kampline'ın envanteri, ödeme sağlayıcısı ve belge durumu nedir? (site 403)
- Kampyeri.org'un "Doğrulanmış Kamp Yeri" rozeti neyi doğruluyor?
- **[HUKUK-UZMAN]** 31.12.2025 Tebliği'ndeki "elektronik ortamda tanıtım" kapsamı dizin, affiliate ve platform içi rezervasyon modellerine ayrı ayrı nasıl uygulanıyor?

---

## 5. Küme 4 — Türk OTA ve tatil platformları

Faz 0 örnekleminde pilot bölgelerdeki 47 konaklama tesisinin Otelz'de 20, Etstur'da 14, Jolly'de 14, Tatilsepeti'nde 13, Tatilbudur'da 12'si listeliydi ([11-turkey-supply.md](11-turkey-supply.md) §3.3). Hiçbirinde açık bir affiliate programı bulunamamıştı ([10-api-feasibility.md](10-api-feasibility.md) A1.7).

### Doğrulanmış

#### 5.1 Etstur
- **Ne yapıyor:** 1991'de kurulan seyahat acentası ve iç pazar tur operatörü; ETS Group çatısında Odamax, Ucuzabilet, HotelAgent gibi markalar ve Maxx Royal, Voyage otel markaları var. [R] https://www.etstur.com/Kurumsal
- **İş modeli:** **P (acente):** Footer'da Ets Ersoy Turizm Seyahat Acentası belge no 2242 ve TÜRSAB logosu. [R] https://www.etstur.com/ . 150'nin üzerinde acente ağı [R]. **A:** Footer'da affiliate bağlantısı yok; Odamax'ın Admitad programı kapalı görünüyor (Faz 0).
- **Grup:** Bireysel gruplar için grup formu bulunamadı; kurumsal MICE sitesi yenileniyor. [R] https://www.etsmice.com.tr
- **AI:** "Etsplus" adlı dijital seyahat asistanı var (sayfa 403); AI kullandığı açıkça yazmıyor. [R-dizin] https://www.etstur.com/etsplus/ . ChatGPT uygulaması veya AI plan oluşturucu bulunamadı.
- **Kamp/bungalov:** "Bungalov Oteller" sayfasında 319 tesis (317 bungalov, 7 tiny house, 15 villa), ağırlık Sapanca'da; glamping/kamp alt filtresi yok. [R] https://www.etstur.com/Bungalov-Oteller . "Kamping Otelleri" sayfası var (403). [R-dizin]
- **Weekend Radar örtüşmesi:** "İstanbul'a Yakın Oteller" sayfası 329 tesis listeliyor ama yakınlığı tanımlamıyor; ilk sayfada Afyonkarahisar ve Edremit var. Evcil hayvan dostu ve jakuzili gibi tema bağlantıları var; hava durumu yok. [R] https://www.etstur.com/Istanbul-a-Yakin-Oteller
- **KTB belge no:** Tesis sayfası 403 verdi, **doğrulanamadı**.
- **Ölçek:** Kullanıcı ve ciro **doğrulanamadı**.

#### 5.2 Otelz
- **Ne yapıyor:** Online konaklama platformu; tesislere fiyat ve kontenjan yönetim araçları da sunuyor. [R] https://www.otelz.com/corporate/company/about . 2023'te İngiltere'ye açıldı ve genel merkezini Londra'ya taşıdı. [3P] https://travelweekly.co.uk/news/turkish-accommodation-platform-otelz-launches-in-uk
- **İş modeli:** **P:** Footer'da TÜRSAB ve ETBİS bağlantıları var; "Domestic Seyahat Acentası - 7882" ifadesinin belge no olup olmadığı sayfada yazmıyor. [R] https://www.otelz.com/ . **A:** Bulunamadı (Admitad programı kapalı, Faz 0).
- **Grup / AI:** Grup sayfası yok; ana sayfada AI ifadesi yok. Tarihsiz bir üçüncü taraf profilinde ChatGPT destekli rezervasyondan söz ediliyor, **doğrulanamadı**. [3P] https://www.cbinsights.com/company/otelz
- **Weekend Radar örtüşmesi:** "Hafta sonu otelleri" sayfası ve içinde "İstanbul'a Yakın Hafta Sonu Otelleri" bölümü var, ama ilk sayfada Kapadokya ve Hurghada da listeleniyor. "Yakınlarda otel bul" düğmesi var. [R] https://www.otelz.com/hafta-sonu-otelleri
- **KTB belge no:** Örnek tesis sayfasında (Lavinia Bungalov Sapanca) **yok**. [R] https://www.otelz.com/hotel/lavinia-bungalov-sapanca
- **Ölçek:** Resmi kaynakta **doğrulanamadı**. 2023 haberinde Türkiye'de 20.000'in üzerinde doğrudan kontratlı tesis. [3P] (Travel Weekly)

#### 5.3 Tatilsepeti
- **Ne yapıyor:** Yurt içi ve yurt dışı otel, tur, uçak ve araç kiralama satan OTA. [R] https://www.tatilsepeti.com/biz-kimiz
- **İş modeli:** **P:** DLT Turizm Seyahat Acentası belge no 3448, TÜRSAB ve IATA üyesi. [R-dizin] https://www.tatilsepeti.com/yasal-bilgilendirme . **Acente ağı:** TÜRSAB'lı acentelere yetkili satış ofisi programı; bireyler veya web siteleri için affiliate yok. [R] https://www.tatilsepeti.com/acentemiz-olun
- **2026 gelişmesi:** Tera Yatırım Teknoloji Holding, DLT Turizm'in tamamını 70 milyon € peşin bedelle satın aldı; işlem 27.01.2026'da tamamlandı. [R] https://kap.org.tr/tr/Bildirim/1547493
- **Grup / AI:** Grup sayfası ve AI ürünü yok. [R]
- **Kamp/bungalov:** "Bungalov Evleri" sayfasında 233 tesis; Sapanca 79, Kartepe 7, İğneada 1; Camping 5, Glamping 4. [R] https://www.tatilsepeti.com/bungalov-otelleri
- **Weekend Radar örtüşmesi:** "İstanbul'a Yakın Oteller" sayfasında 1001 tesis; bölge filtresinde Sapanca 112, Kartepe 16, İğneada 4, ama Çanakkale ve Urla da var. Sapanca için metinde "İstanbul'a 1,5 saat" deniyor; süre filtresi yok. Tema filtreleri arasında Glamping, Romantik, Ekonomik ve elektrikli araç şarjı var. [R] https://www.tatilsepeti.com/istanbula-yakin-oteller
- **Kişi başı fiyat ve KTB belge no:** Tesis sayfasında fiyat birimi "gecelik kişi başı" ve Turizm İşletme Belgesi numarası **gösteriliyor**. [R] https://www.tatilsepeti.com/del-lago-luxury-hotel-sapanca
- **Ölçek:** Sitede 67 milyonun üzerinde ziyaretçiye ve yıllık 27 milyon tekil ziyaretçiye ulaştığı yazıyor. [R] (biz-kimiz)

#### 5.4 Tatilbudur
- **Ne yapıyor:** Yurt içi otel, tur ve uçak satan OTA; 1997'de Mika Turizm adıyla kurulmuş. TÜRSAB belge no 3073. [R-dizin, site 403] https://www.tatilbudur.com/hakkimizda
- **İş modeli:** **P (acente).** **A:** **doğrulanamadı**.
- **2025–2026 gelişmesi:** İş Girişim Sermayesi'nin bağlı ortaklığı; KAP'a göre 12.02.2026'da SPK'ya halka arz başvurusu yapıldı. Onay **doğrulanamadı**. [R] https://kap.org.tr/tr/Bildirim/1556301
- **Weekend Radar örtüşmesi:** Sapanca ve Maşukiye tesislerinde "İstanbul Yakın Bölge Oteli" etiketi; "Hafta Sonu Otelleri" filtresi (arama özeti). [R-dizin] https://www.tatilbudur.com/sapanca-moment-bungalov
- **Grup / AI:** Bulunamadı. **KTB belge no:** **doğrulanamadı** (403).

#### 5.5 Jolly (Jollytur)
- **Ne yapıyor:** 1995'ten beri tur operatörü ve acente; yurt içi otel, yurt dışı ve kültür turları. Belge no 3001. [R-dizin, site 403] https://www.jollytur.com/hakkimizda
- **İş modeli:** **P (acente ve tur operatörü).** **A:** **doğrulanamadı**.
- **Grup:** Grup rezervasyonu **var ama manuel**: çağrı merkezi, acenteler veya e-posta. [R-dizin] https://www.jollytur.com/yardim-merkezi
- **Weekend Radar örtüşmesi:** "Yakın Bölge Otelleri" sayfası ve kişi başı fiyatlı, otobüslü "Haftasonu Turları". [R-dizin] https://www.jollytur.com/yakin-bolge-otelleri?Sayfa=24 , https://www.jollytur.com/hafta-sonu-turlari
- **AI:** Bulunamadı. **Ölçek:** **doğrulanamadı**.

#### 5.6 Setur
- **Ne yapıyor:** Koç Topluluğu'nun 1965'te kurulan turizm şirketi: tur operatörlüğü, otel ve uçak satışı, kurumsal seyahat, duty free. [R] https://www.koc.com.tr/faaliyet-alanlari/sektorler/diger
- **İş modeli:** **P (tur operatörü ve acente).** TÜRSAB belge no **doğrulanamadı** (403).
- **AI:**
  - B2C "Seyahat Asistanı": 2024 haberine göre Türkiye'de son kullanıcıya sunulan ilk OpenAI destekli asistan; sayfadaki aydınlatma metni verilerin Microsoft ile paylaşıldığını söylüyor. [3P] https://www.ekonomim.com/sirketler/seturtech-dijital-kanal-cirosunu-4e-katladi-haberi-739767 ; [R-dizin] https://www.setur.com.tr/seyahatasistani
  - "holidayheroes by Setur": Eylül 2026'da tanıtılan, belirsiz bir tatil fikrinden ulaşım ve konaklama seçenekleri üreten, dinamik paketleme yapan planlayıcı; yalnızca Setur'un yetkili acentelerine açık. [3P] https://moodiedavittreport.com/travel-services-group-setur-accelerates-ai-power-travel-planning-with-holidayheroes-platform/
- **Weekend Radar örtüşmesi:** "İstanbul Doğa Otelleri" sayfası dışında menzil sayfası bulunamadı. [R-dizin]
- **Grup:** Genel talep formu ve MICE. **Ölçek:** Turizm cirosu **doğrulanamadı**.

#### 5.7 Enuygun (Wingie Enuygun Group)
- **Ne yapıyor:** Uçak, otobüs, otel ve araç kiralama satan seyahat pazaryeri; global markası Wingie. [R] https://www.enuygun.com/otel/
- **İş modeli:** **P:** Enuygun Seyahat belge no 7153 (TÜRSAB ifadesi geçmiyor). [R] . Otellerin aracısız fiyat ve kontenjan yönettiği AI destekli extranet "Wegsuite" (Ekim 2026). [3P] https://www.foreks.com/haber/detay/6ac36c5195016b5817e64f02/FRKS/tr/enuygun-wegsuite-i-hizmete-acti-05-10-26/ . **A:** **doğrulanamadı**.
- **AI (Türk OTA'larının en ileri oyuncusu):**
  - **MCP sunucusu (Ağustos 2025):** Uçak, otel, otobüs ve araç kiralamayı LLM'lere açtığı duyuruldu. [3P] https://www.travolution.com/news/technology/wingie-enuygun-group-launches-travels-first-mcp-server/ , https://webrazzi.com/2025/08/08/yapay-zeka-destekli-seyahat-deneyimi-enuygun-com-un-seyahat-mcp-sunucusu/ . Bir MCP dizinine göre otel konumu için hava tahmini aracı da var; **doğrulanamadı**. [3P, arama özeti] https://mcpservers.org/servers/mcp-enuygun-com
  - **ChatGPT uygulaması:** "ENUYGUN", geliştirici Wingie Enuygun Group; uçak, otel, otobüs ve araç kiralama. [R] https://chatgpt.com/plugins/plugin_asdk_app_699db9b4bdd88191928a7bb58f2c4db7
  - **Enbot / AI Asistan:** Sitede seyahat işlemleri için AI asistan. [R] https://www.enuygun.com/enbot
- **Kamp/bungalov:** Bungalov temasında 547 sonuç; sayfada yalnızca resmi belgeli ve ekiplerince denetlenmiş bungalovları listeledikleri yazıyor. İğneada geçmiyor. [R] https://www.enuygun.com/otel/tema/bungalov-oteller/
- **Weekend Radar örtüşmesi:** "İstanbul'a Yakın Bungalov Oteller" bağlantısı; mesafe yalnızca "merkeze X km". Tesis sayfasında kilo sınırıyla evcil hayvan politikası ve çevredeki noktalara km mesafe. Hafta sonu teması ve hava (sitede) yok. [R]
- **KTB belge no:** Tesis sayfasında "Turizm Bakanlığı Tesis Bilgileri" başlığıyla **gösteriliyor** (belge türü dahil). [R] https://www.enuygun.com/otel/detay/sapanca-goldibi-suit-bungalov-1199892/
- **Grup:** Yok.
- **Ölçek:** Şirket bülteni: dünyada 18 milyon kullanıcı, yılda yaklaşık 200 milyon ziyaretçi, 27 ülke ve 19 dil. [R, GlobeNewswire bülteninin kopyası] https://markets.financialcontent.com/bentoncourier/article/gnwcq-2025-10-28-leading-travel-marketplace-wingie-revolutionizes-travel-industry-with-ai-powered-multilingual-support-wingie-talkie

#### 5.8 Kısa not: Neredekal
- 2023 haberine göre otel/villa karşılaştırma ile tesise telefon yönlendirmesini birleştiren hibrit bir model ve 23.000'in üzerinde tesis. [3P] https://www.ekonomigazetesi.com/sektor-haberleri/turizm/artan-oda-ve-yakit-fiyati-yakin-rotalari-alternatif-yapti-22497 . 10.12.2026'da sitenin eski adresleri ve App Store kaydı 404 verdi; güncel durumu **doğrulanamadı**.

### Varsayım
- OTA'ların "İstanbul'a yakın" sayfaları SEO landing page'leri; kullanıcının çıkış noktasına göre hesaplanmıyor. Tanım yokluğundan ve listelerdeki uzak bölgelerden (Afyon, Edremit, Çanakkale, Hurghada) çıkarılan bir sonuç.
- Enuygun'un MCP ve ChatGPT altyapısıyla bir LLM, "Kadıköy'den 2 saat, göl kenarı, köpek" türü bir sorguya bugün kısmen yanıt verebilir (otel arama + evcil hayvan politikası); sürüş süresi filtresi ve grup planı eksik kalır. Test edilmedi.
- Pilot bölgelerde Weekend Radar'ın elle doğrulanmış verisinin farkı en çok İğneada'da ve kamp/glamping segmentinde görünür; OTA'larda en ince temsil edilen alanlar bunlar.

### Öneri
- **Enuygun en hızlı yanıt verebilecek Türk oyuncu olarak izlenmeli** (bkz. §12): AI dağıtımı canlı, tesis verisi yapılandırılmış, belge numarası gösteriliyor.
- **Tatilsepeti'nin yeni sahibi** (Tera, teknoloji holdingi) bir hızlanma sinyali olabilir; ürün yol haritası duyurusu izlenmeli.
- **Türk OTA'larıyla ilişki rakiplik değil, potansiyel yönlendirme ortaklığı.** Açık affiliate programı olmadığı için Faz 0'daki iş geliştirme görüşmesi önerisi (Otelz, Etstur) geçerli; Enuygun ve Tatilsepeti listeye eklenmeli.

### Açık soru
- Etstur, Jolly, Setur ve Tatilbudur tesis sayfalarında KTB belge no gösteriliyor mu? (403; tarayıcıyla elle kontrol gerekir)
- Enuygun MCP'nin resmi araç listesi nedir; hava ve evcil hayvan araçları gerçekten var mı?
- Tatilbudur halka arzı gerçekleşti mi? İzahname yayımlandıysa tesis ve ciro verisi için en iyi resmi kaynak o olur.
- **[HUKUK-UZMAN]** Etstur ve Tatilsepeti'deki ilan numaralı anonim "kiralık bungalov" ilanları belge gösterimi açısından nasıl değerlendirilir?

---

## 6. Küme 5 — Aktivite pazaryerleri

Faz 0'da bu oyuncuların erişim ve komisyon şartları incelendi ([10-api-feasibility.md](10-api-feasibility.md) A2): Viator %8 ve 30 gün, Civitatis %8–10, GetYourGuide API'si trafik eşiğine bağlı. Burada ürün, AI ve pilot bölge kapsamına bakıldı.

### Doğrulanmış

#### 6.1 Viator (Tripadvisor Group)
- **Ne yapıyor:** Tur, aktivite ve gezi pazaryeri; 425.000'in üzerinde ürün. [R] https://tripadvisor.mediaroom.com/2026-07-30-Viator-Becomes-Googles-First-Connected-App-for-Travel-Experiences
- **İş modeli:** **P:** Rezervasyon Viator'da tamamlanıyor; AI asistanlarından gelen kullanıcı da Viator'a yönleniyor. [R] (aynı bülten). **A (tedarik tarafı):** Affiliate programı %8 / 30 gün (Faz 0).
- **Türkiye:** Türkçe yerel sürüm bulunamadı. Türkiye'de yamaç paraşütü, ATV ve rafting ürünleri var. [R-dizin] https://www.viator.com/Turkey-tours/Paragliding/d70-g9-c33293 . Viator kataloğunda İstanbul çıkışlı bir Sapanca günübirlik turu var (bir üçüncü taraf kanalında Viator ürün kimliğiyle görüldü). [3P] https://www.aaa.com/tripcanvas/thing-to-do/full-day-tour-in-sapanca-from-istanbul-232759P16 . İğneada'da ürün görülmedi.
- **Grup:** Grup üyelerinin rezervasyon ayrıntılarına ve biletlere güvenli bağlantıyla eriştiği "Reservation Sharing"; operatör tarafında 30 kişiye kadar grup rezervasyonu. [R] https://tripadvisor.mediaroom.com/2026-06-10-Building-Whats-Next-in-Experiences-Summer-Update , https://tripadvisor.mediaroom.com/2026-11-17-Building-Whats-Next-in-Experiences-Winter-Update . Oylama ve masraf yok.
- **AI:** 30.07.2026'da Gemini'de deneyimler için ilk "connected app" oldu; ChatGPT ve Claude'da da var. [R] (Gemini bülteni); [R-dizin] https://claude.com/connectors/viator
- **Ölçek (Tripadvisor Q3 2026, "Experiences" segmenti):** Gelir 284,8 milyon $ (−%3), yaklaşık 6,8 milyon rezervasyon (+%2), brüt rezervasyon değeri yaklaşık 1,3 milyar $ (yatay). [R] https://www.sec.gov/Archives/edgar/data/1526520/000119312526448538/trip-ex99_1.htm
- **2026 gelişmeleri:** TheFork satışı 01.11.2026'da tamamlandı (yaklaşık 741 milyon $ net nakit); 04.11.2026'da deneyimlere yatırımı hızlandıracak yeniden yapılanma başladı. Aynı çeyrekte otel tarafındaki "Hotels & Other" segmentinde 369,5 milyon $ şerefiye değer düşüklüğü kaydedildi; gerekçe "changes in the search landscape" (arama ortamındaki değişiklikler). [R] (aynı SEC eki). Basında CEO ve CFO'nun ayrıldığı yazıldı. [3P] https://finviz.com/news/417307/tripadvisor-misses-badly-as-viator-growth-stalls-margin-targets-collapse-and-both-ceo-and-cfo-head-for-the-exit

#### 6.2 GetYourGuide
- **Ne yapıyor:** Deneyim keşif ve rezervasyon pazaryeri; 200.000 deneyim, 50.000'in üzerinde tedarik ortağı, 18.000'in üzerinde şehir. [R] https://www.getyourguide.press/blog/getyourguide-unpacked-2026
- **İş modeli:** **P (pazaryeri).** Eylül 2026'da Gemini, ChatGPT ve Claude kanalları duyuruldu; şirket kullanıcıların AI asistanından çıkmadan arama ve rezervasyon yapabildiğini söylüyor. [3P-bülten] https://via.ritzau.dk/pressemeddelelse/15162200/getyourguide?publisherId=90446 . **A:** Affiliate programı ve trafik eşikli API (Faz 0).
- **Türkiye:** tr-tr yolu var ama ürün başlıkları çoğunlukla İngilizce. Sapanca, Sapanca Gölü ve Kartepe için ayrı konum sayfaları var. [R-dizin] https://www.getyourguide.com/kartepe-l164024/ , https://www.getyourguide.com/lake-sapanca-l164023/ . İğneada'da ürün görülmedi. Ürün sayısı **doğrulanamadı** (403).
- **Grup:** Özel ve grup ürünleri var; gezgin tarafında oylama ve masraf yok.
- **AI:** Mart 2026'da ChatGPT uygulaması; Nisan 2026'da AI yorum özetleri ve akıllı arama. [3P-bülten] https://www.marketingdive.com/press-release/20260326-getyourguides-global-brand-push-reframes-how-travelers-think-about-plannin ; [3P] https://skift.com/2026/04/22/getyourguide-ai-updates/
- **Ölçek:** 2025'te 33 milyon müşteri (şirket bülteni). [3P-bülten] (Marketing Dive). Gelir **doğrulanamadı**.

#### 6.3 Civitatis
- **Ne yapıyor:** İspanyolca konuşan pazara odaklı rehberli tur, bilet ve deneyim platformu. [R] https://www.civitatis.com/en/about-us/
- **İş modeli:** **P** ve **A** (%8–10, Faz 0). B2B kanalı büyüme ekseni olarak anılıyor. [3P] https://www.mercadoeeventos.com.br/feiras-e-eventos/civitatis-acelera-crescimento-no-b2b-lanca-novo-app-e-reforca-estrategia-com-novo-ceo-para-2026/
- **Türkiye:** Türkçe sürüm yok (/tr/ İngilizce içerik döndürdü); İstanbul'da 60 aktivite, fiyatlar avro; Sapanca, Kartepe ve İğneada yok. [R] https://www.civitatis.com/tr/ , https://www.civitatis.com/en/
- **AI:** Ocak 2026'da yapay zekâyla kişiselleştirilmiş yeni uygulama. [3P] https://www.tourmag.com/Civitatis-presente-son-nouveau-compagnon-de-voyage-intelligent_a130200.html
- **Ölçek:** Resmi sitede 4 milyonun üzerinde müşteriye ulaşıldığı yazıyor. [R] Gelir **doğrulanamadı**.

#### 6.4 Klook
- **Ne yapıyor:** Asya-Pasifik odaklı deneyim platformu; 426.000 rezerve edilebilir ürün. [R] https://www.klook.com/newsroom/klook-meta-muse-agentic-travel-booking/
- **İş modeli:** **P (merchant)** ve **A** (komisyon çelişkili, Faz 0). Tedarikçi AI ajanı K.ai. [R] https://www.klook.com/newsroom/ai-agent-for-merchants/
- **Türkiye:** İstanbul sayfası ve en az 4 Sapanca–Maşukiye ürünü (biri özel tur) görüldü. [R-dizin] https://www.klook.com/en-US/activity/158408-istanbul-sapanca-lake-masukiye-tour/ . Türkçe arayüz ve TL **doğrulanamadı**.
- **AI:** Gezgin ajanı "Bee" kullanıcının konumunu, boş zamanını ve "mevcut koşulları" canlı envanterle eşleştiriyor; şirket Bee kullananların dönüşüm olasılığının 2 kat olduğunu söylüyor. "Koşullar"ın hava durumunu kapsayıp kapsamadığı yazmıyor. [R] (K.ai bülteni). Ekim 2026'da Meta Muse içinde sohbetten rezervasyon (Japonya). [R]
- **2026 gelişmesi:** ABD halka arzı için Kasım 2025'te F-1 vermişti; 16.10.2026'da kayıt geri çekme (RW) dosyaladı. [R] https://www.sec.gov/Archives/edgar/data/2071502/000095010326015729/0000950103-26-015729-index.htm
- **Ölçek:** Gelir yalnızca üçüncü taraf kaynakta. [3P] https://fortune.com/2025/11/11/asian-travel-platform-klook-is-filing-for-a-new-york-ipo/

### Varsayım
- Pilot bölgelerdeki küresel aktivite ürünleri yabancı turist formatında: neredeyse hepsi İstanbul çıkışlı, öğle yemekli, alışveriş duraklı günübirlik otobüs turu; ATV ve zipline çoğunlukla ek ücretli. Kendi aracıyla giden, köpeği ve arkadaş grubu olan yerli hafta sonu kullanıcısına hitap etmiyorlar. Ürün açıklamalarından çıkarım.
- Faz 0'da yerel aktivite operatörlerinin 6/6'sının yalnız doğrudan kanaldan sattığı bulunmuştu; bu küme o boşluğu kapatmıyor.

### Öneri
- **Viator, GetYourGuide ve Klook rakipten çok affiliate tedarik ortağı.** Sapanca–Kartepe aktivite katmanında link/widget olarak kullanılabilirler (rezervasyon onlarda tamamlanır; affiliate modeli ayrı tutulur). İğneada'da ürünleri yok; bu, elle doğrulanmış yerel veri tezini destekliyor.
- **Klook Bee'nin "konum + boş zaman + koşul" eşleştirmesi** Weekend Radar'ın sıralama mantığının yakın bir örneği; ürün tasarımında referans alınmalı.

### Açık soru
- GetYourGuide ve Klook'un Sapanca–Kartepe ürün sayısı (sayfalar 403). İğneada'da ürün olmaması yalnızca arama sonucuna dayanıyor.
- GetYourGuide'ın "AI asistanından çıkmadan rezervasyon" iddiası hangi pazarlarda geçerli?

---

## 7. Küme 6 — Türk seyahat toplulukları ve arkadaş bulma

Seyahat arkadaşı eşleştirme ertelendi ([01-analysis.md](01-analysis.md)); bu küme, o kararın hâlâ doğru olup olmadığını ve outdoor topluluklarının tedarikçi mi rakip mi olduğunu anlamak için incelendi.

### Doğrulanmış

#### 7.1 Gezginsel
- **Ne yapıyor:** Yol arkadaşı bulma uygulaması: kamp, hiking, trekking, bisiklet ve otostop arkadaşı arama; paylaşımlı yolculuk; rota planlayıcı ve çevrim dışı harita; yakındaki etkinlikler. [R] https://www.gezginsel.com/
- **İş modeli:** Reklam, abonelik veya komisyon sayfalarda geçmiyor: **doğrulanamadı**.
- **Türkiye:** Türkçe. Sitedeki bilgiye göre 2026'da kurulan Orviqon Teknoloji Ltd. Şti. işletiyor. [R] https://www.gezginsel.com/hakkimizda . Mağaza sayfası bulunamadı.
- **Grup:** Kişi eşleştirme odaklı; oylama ve masraf defteri yok.
- **AI:** Bulunamadı. **Kamp/outdoor:** İçerik ve kategori olarak güçlü; doğrulanmış tesis envanteri yok.
- **Ölçek:** **Doğrulanamadı.**

#### 7.2 TripBadi
- **Ne yapıyor:** Aynı rota ve tarihlerdeki gezginleri katılma isteğiyle eşleştiren ücretsiz sosyal seyahat uygulaması. [R] https://www.tripbadi.com/
- **İş modeli:** Ücretsiz olduğunu söylüyor; S/R/komisyon **doğrulanamadı**.
- **Türkiye:** Türkçe site; TR mağazasında satıcı gerçek kişi, site altbilgisinde "TripBadi Inc." [mağaza] https://apps.apple.com/tr/app/tripbadi/id6804276285?l=tr
- **Grup:** Plan açma ve katılma isteği, uygulama içi sohbet, puan. Oylama ve masraf yok.
- **AI:** Plan açmak için yapay zekâ destekli yüz doğrulaması zorunlu. Biyometrik veri KVKK'da özel nitelikli kişisel veri; okunan gizlilik metninde veri sorumlusu görünmüyor. **[HUKUK-UZMAN]** [R] https://www.tripbadi.com/privacy-policy/
- **Ölçek:** Mağazada 4 değerlendirme; sürüm 1.0 "25 Kasım" (yıl gösterilmiyor). [mağaza]

#### 7.3 Couchsurfing
- **Ne yapıyor:** Ücretsiz misafir ağırlama ağı; etkinlikler, topluluklar ve anlık buluşma ("Hangouts"). [R] https://blog.couchsurfing.com/what-is-couchsurfing-hangouts/
- **İş modeli:** **S:** 2020'den beri ücretli üyelik; konaklama, Hangouts ve etkinlikler üyeliğe bağlı. Resmi fiyat **doğrulanamadı** (yardım merkezi 403). [R] https://blog.couchsurfing.com/what-a-couchsurfing-membership-actually-pays-for/
- **Türkiye:** Aktif. İstanbul sayfasında 298.700 aktif host, ayda 635 etkinlik ve 107 topluluk görünüyor. [R] https://www.couchsurfing.com/places/europe/turkey/istanbul
- **Grup / AI / kamp:** Etkinlik ve Hangouts var; oylama, masraf, AI ve outdoor envanteri yok.
- **Ölçek:** "Milyonlarca üye" [R]; kesin sayı **doğrulanamadı**.

#### 7.4 TrekinTurkey
- **Ne yapıyor:** 2013'ten beri İstanbul çıkışlı doğa yürüyüşü, kamp ve dağcılık etkinlikleri düzenleyen grup; kayıtlar mobil uygulamadan alınıyor. [R] https://www.trekinturkey.com/
- **İş modeli:** **P (tur satışı):** Künyede UGO Turizm İnş. Gıda Tic. Ltd. Şti. ve "Belge No: 8407" yazıyor, TÜRSAB rozeti var. Belge türü sayfada yazmıyor. **[HUKUK-UZMAN]** Etkinlik fiyatı sayfada yok.
- **Türkiye:** Türkçe ve İngilizce; Bahçelievler, İstanbul. [mağaza] https://apps.apple.com/us/app/trekinturkey/id1474277106
- **Grup:** Organizatör–katılımcı modeli; arkadaş grubu içi oylama ve masraf yok.
- **Kamp/outdoor:** Doğrudan etkinlik arzı: 24.12.2026–02.08.2027 arasında yaklaşık 24 etkinlik listeleniyor. [R]
- **Ölçek:** **Doğrulanamadı.**

#### 7.5 Kısa not: Meetup
- İstanbul'da Meetup'ın yürüyüş etkinlikleri sayfasında yalnızca 1 etkinlik vardı; aramada çıkan bir outdoor grubu "Group not found" döndü. [R] https://www.meetup.com/find/tr--istanbul/hiking/

### Varsayım
- Türk arkadaş bulma uygulamaları (Gezginsel, TripBadi) çok yeni ve küçük; boş akış sorununu henüz çözmüş görünmüyorlar. Ölçek verisi olmadığı için bu bir izlenim.
- Türkiye'de outdoor topluluklarının büyük kısmı WhatsApp ve Instagram üzerinden işliyor; TrekinTurkey gibi kendi uygulaması olan gruplar istisna. Ölçülmedi.

### Öneri
- **Arkadaş eşleştirmenin ertelenmesi doğru.** TripBadi'nin zorunlu yüz doğrulaması, bu özelliğin taşıdığı KVKK ve güvenlik yükünün somut örneği.
- **TrekinTurkey tipi belgeli kulüp ve acentalar rakip değil, tedarikçi adayı.** Weekend Radar'ın hazır planlarında "rehberli yürüyüş" bileşeni olarak, kendi sitelerine yönlendirmeyle listelenebilirler. Yönlendirmenin paket tur açısından sonucu sorulmalı. **[HUKUK-UZMAN]**

### Açık soru
- TrekinTurkey gibi kulüplerin etkinliklerine yönlendirme yapmak paket tur veya acentalık açısından ne doğurur? **[HUKUK-UZMAN]**
- Gezginsel ve TripBadi'nin kullanıcı sayısı (doğrulanamadı).

---

## 8. Küme 7 — Meta-arama

### Doğrulanmış

#### 8.1 trivago
- **Ne yapıyor:** Otel fiyat meta-araması; 7 milyonun üzerinde konaklama, 190'dan fazla ülke. [3P-bülten] https://www.quiverquant.com/news/trivago+Launches+Hotel+Price+Comparison+Integration+for+Meta%E2%80%99s+Muse+AI+Assistant
- **İş modeli:** **CPC (referral):** Q3 2026 referral geliri 177,4 milyon € (+%10). **P (Book & Go):** Kullanıcı trivago'dan çıkmadan rezervasyon yapabiliyor; Book & Go'nun referral geliri içindeki payı yıllık bazda iki katından fazla arttı. **DEALS:** Q3 2026'da 14,0 milyon €. [R] https://www.sec.gov/Archives/edgar/data/1683825/000168382526000042/exhibit991_q3x2026.htm . **A:** Türkiye'de affiliate programı yok; MCP şartları kişisel ve ticari olmayan kullanımla sınırlı (Faz 0).
- **Türkiye:** trivago.com.tr Türkçe, fiyatlar TL; Sapanca bungalov ve "Tüm Ev/Apart Daire" ilanları yoğun. [R-dizin] (ana sayfa 403)
- **AI:** Smart AI Search (Kasım 2024 beta, masaüstü) doğal dil sorgusu kabul ediyor. [R] https://tech.trivago.com/post/2024-12-17-behind-trivagos-ai-search-from-concept-to-reality . 07.12.2026'da Meta Muse'un lansman ortağı oldu (ABD, Kanada, Japonya, İngiltere, Fransa, Almanya, İspanya). [3P-bülten] (Quiver)
- **Weekend Radar örtüşmesi:** Tarih, kişi sayısı ve doğal dil var; çıkış noktası/menzil ve hava yok. Grup özelliği bulunamadı.
- **Ölçek:** Q3 2026 toplam gelir 192,5 milyon € (+%16), net kâr 5,4 milyon €. [R] (SEC eki)

#### 8.2 KAYAK
- **Ne yapıyor:** Uçuş, otel ve araç kiralama meta-araması; Ekim 2025'te ChatGPT ile birleşik "AI Mode", Nisan 2026'dan beri "Ask AI". [R] https://www.kayak.com/news/ai-mode
- **İş modeli:** Meta-arama yönlendirmesi; gelir kırılımı ve CPC modeli bu araştırmada resmi kaynakla **doğrulanmadı**.
- **Türkiye:** kayak.com.tr Türkçe, fiyatlar TRY, "AI'a sor" düğmesi ve "AI ile Planla" menüsü var. [R] https://www.kayak.com.tr/
- **Explore:** Filtreler süre, aktarma, fiyat, uçuş süresi ve seyahat tipi; yalnızca uçuş, kara yolu seçeneği yok; hava gösterilmiyor; fiyatlar son aramalara dayalı tahmin. [R] https://www.kayak.com/explore
- **Grup:** AI konuşması salt okunur linkle paylaşılabiliyor; ortak düzenleme, oylama ve masraf yok. [R-dizin] https://www.kayak.com/c/kayak-ai-updates
- **2026 gelişmesi:** 17.11.2026'da 28 AI özelliği (bütçeye göre ne zaman uçulacağı, günlük itinerary, fiyat alarmı); şirket örneklenen Ask AI konuşmalarının %30'unun esnek ya da açık uçlu olduğunu söylüyor. [3P-bülten] https://www.quiverquant.com/news/KAYAK+Launches+28+AI-Powered+Travel+Search+Features+With+Live+Prices+and+Bookable+Results
- **Ölçek:** **Doğrulanamadı.**

#### 8.3 Google Hotels / Google Travel (Flights, Hotels, Explore)
- **Ne yapıyor:** Uçuş ve otel karşılaştırma, tatil evi araması, destinasyon haritası (Explore) ve AI destekli Flight Deals.
- **İş modeli:** **R:** Arama reklamlarına otel, aktivite ve tatil evi beslemesi ekleyen "Travel Feeds in Search Ads"; ülke listesinde Türkiye var. [R] https://support.google.com/google-ads/answer/15265488?hl=en . **Yönlendirme:** Tatil evleri Airbnb, Vrbo ve Booking.com gibi ortaklardan. [R-dizin] https://support.google.com/hotelprices/answer/10062327?hl=en
- **Türkiye:** Kullanılabilir, ancak otel tarafı Rekabet Kurulu yükümlülükleri altında: 2021'de yaklaşık 296 milyon TL ceza ve rakip konaklama karşılaştırma hizmetlerine dezavantaj yaratmama yükümlülüğü; 2024'te bu yükümlülüğe uyulmadığı için yaklaşık 482 milyon TL ceza. [3P] https://www.birgun.net/haber/rekabet-kurulu-ndan-google-a-otel-sorgulari-sorusturmasinda-ceza-536886 ; [R-dizin] https://rekabet.gov.tr/Dosya/geneldosya/google-yerel-arama-nihai-karar-pdf
- **Weekend Radar örtüşmesi (kümedeki en yüksek):** Google'ın 02.05.2022 tarihli yazısına göre Explore'da bütçe ve seyahat süresi filtreleri, aramayı **birkaç saatlik sürüşle gidilebilecek yerlere** daraltan "Explore nearby", seçilen yerin ortalama otel fiyatı ve **beklenen hava** gösteriliyordu. [R] https://blog.google/products/travel/plan-your-summer-travel-with-help-from-google/ . **Bu özelliğin 2026'da hâlâ canlı olduğu ve Türkiye'de çalıştığı doğrulanamadı**; Flights yardım sayfası Explore'u yalnızca popüler destinasyon listesi veya dünya haritası olarak anlatıyor. [R] https://support.google.com/travel/answer/2475306?hl=en&co=GENIE.Platform%3DDesktop
- **Flight Deals:** Ağustos 2025'te beta (ABD, Kanada, Hindistan), yalnızca uçuş; yardım sayfasında örnek sorgu olarak hafta sonu plaj kaçamağı veriliyor. [R] https://blog.google/products-and-platforms/products/search/google-flights-ai-flight-deals/ , https://support.google.com/travel/answer/16497283?hl=en
- **Grup:** Maps'te seçili yerleri yol arkadaşıyla paylaşma (2023); ortak düzenleme, oylama ve masraf yok. [R] https://blog.google/products-and-platforms/products/maps/google-maps-updates-immersive-view-trip-planning/
- **Ölçek:** Travel'a özgü resmi rakam **doğrulanamadı**.

#### 8.4 Skyscanner
- **Ne yapıyor:** Uçuş, otel ve araç kiralama meta-araması; şirket bültenine göre ayda 160 milyonun üzerinde gezgin, 52 ülke ve 37 dil. [3P-bülten] https://www.zawya.com/en/press-release/companies-news/skyscanner-summer-product-release-ai-discovery-live-flight-tracking-and-more-ways-to-save-this-summer-330799
- **İş modeli:** Meta-arama yönlendirmesi; CPC/affiliate gelir modeli resmi kaynakla **doğrulanmadı**.
- **Türkiye:** skyscanner.com.tr Türkçe. [R-dizin] https://www.skyscanner.com.tr/hotels/deals . TL **doğrulanamadı**.
- **AI:**
  - ChatGPT uygulaması (27.02.2026, İngiltere ve ABD, yalnızca uçuş). [3P] https://www.travolution.com/news/travel-sectors/intermediaries/skyscanner-launches-app-in-chatgpt-for-uk-and-us/
  - "Explore with AI" (Haziran 2026): destinasyonları uçuş fiyatı, **hava**, uçuş süresi ve "destinasyon havası" (vibe) açısından karşılaştırıyor; yalnızca İngilizce konuşulan pazarlarda. [3P-bülten] (Zawya)
  - "AI Road Trip Planner" (beta, masaüstü, tüm pazarlar): girdiler araç teslim noktası, tarihler ve rota tipi (manzaralı, en hızlı, macera, rahatlatıcı kaçamak vb.). Duraklar canlı envanterden değil, AI tarafından üretiliyor. [R-dizin] https://www.skyscanner.net/carhire/ai-road-trip-planner ; [3P] https://www.travelerstoday.com/articles/60332/20260703/ai-flight-search-comes-skyscanner-tell-it-what-you-want-get-real-prices.htm
- **Grup:** Bulunamadı.

### Varsayım
- "Nereye gidebilirim" keşfinin uçuş merkezli kalması bir tercih değil, gelir modelinin sonucu gibi görünüyor: uçuş fiyatı her destinasyon için tek ve karşılaştırılabilir bir sayı üretiyor ve CPC geliri getiriyor; kara yoluyla yapılan bir hafta sonunun tek bir fiyat beslemesi yok. Şirketler bunu açıkça söylemiyor; filtre ve fiyat açıklamalarından çıkarım.
- KAYAK'ın Booking Holdings'e, Skyscanner'ın Trip.com Group'a ait olduğu genel bilgi; bu araştırmada resmi kaynakla teyit edilmedi.

### Öneri
- **Meta-arama oyuncuları Weekend Radar'ın girdilerine yaklaşıyor ama uçuş ve otel fiyatından çıkamıyor.** Weekend Radar'ın "kendi aracınla 2 saat" çerçevesi, bu oyuncuların fiyat beslemesi olmayan alanı.
- **Google Explore nearby ve Skyscanner'ın iki AI ürünü izleme listesine alınmalı.** Skyscanner "Explore with AI" (his + hava) ile "Road Trip Planner"ı (kara yolu + stil) birleştirirse Weekend Radar'a en çok yaklaşan küresel ürün olur.

### Açık soru
- Google Explore "Explore nearby" (sürüş menzili + hava) 2026'da canlı mı; Türkiye'de ve Türkçe arayüzde çalışıyor mu? (Kullanıcı tarayıcısında elle kontrol edebilir.)
- Skyscanner Road Trip Planner Türkiye'de masaüstünde çalışıyor mu; durakları hangi veriye dayanıyor?

---

## 9. Feature matrix

### Doğrulanmış

**Sütunlar** (Weekend Radar'ın girdileri ve grup planının parçaları):
- **Zaman:** Esnek zaman penceresiyle keşif ("bu hafta sonu", "Ekim'de bir hafta sonu"). Sabit tarihli standart arama sayılmadı.
- **Menzil:** Kullanıcının çıkış noktasından mesafe ya da sürüş süresi tavanıyla filtre.
- **Bütçe/kişi:** Kişi sayısı ve bütçe ya da kişi başı fiyat; ✓ için planın kişi başı toplam maliyeti gerekir.
- **His:** Tema veya ruh hali filtresi (göl kenarı, romantik, köpek kabul, manzaralı rota vb.).
- **Hava:** Hava tahmininin öneriyi veya sıralamayı etkilemesi.
- **Doğrulanmış yerel veri:** KTB belge no gösterimi, denetlenmiş tesis beyanı ya da doğrulanmış rota.
- **Grup oylaması:** Tarih, yer veya ilan oylaması.
- **Masraf paylaşımı:** Grup içi masraf defteri.
- **Ortak program:** Grup üyelerinin birlikte düzenlediği itinerary.
- **TR kapsamı:** Türkçe arayüz ve Türkiye envanteri/hizmeti.

**Semboller:**
- **✓** Ürün özelliği olarak var ve kaynakta doğrulandı.
- **◐** Kısmen var: serbest metinle verilebiliyor, "yakın" tanımsız, yalnız uçuş için, yalnız belirli pazarlarda, beta, ya da istenenin yalnız bir parçası (ör. itinerary var ama ortak düzenleme yok).
- **✗** Okunan sayfalarda bulunamadı.
- **?** Doğrulanamadı (sayfa 403, çelişkili ya da yalnızca üçüncü taraf).

| # | Rakip | Zaman | Menzil | Bütçe/kişi | His | Hava | Doğrulanmış yerel veri | Grup oylaması | Masraf paylaşımı | Ortak program | TR kapsamı |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Wanderlog | ✗ | ◐ | ◐ | ✗ | ? | ✗ | ✗ | ✓ | ✓ | ◐ |
| 2 | Layla | ◐ | ? | ◐ | ◐ | ? | ✗ | ✗ | ✗ | ◐ | ✗ |
| 3 | Mindtrip | ◐ | ? | ◐ | ◐ | ✓ | ✗ | ✗ | ✗ | ◐ | ? |
| 4 | Google AI (AI Modu, Gemini) | ◐ | ◐ | ◐ | ◐ | ✗ | ✗ | ✗ | ✗ | ◐ | ◐ |
| 5 | ChatGPT | ◐ | ◐ | ◐ | ◐ | ? | ✗ | ✗ | ✗ | ◐ | ◐ |
| 6 | Perplexity | ◐ | ? | ◐ | ◐ | ? | ✗ | ✗ | ✗ | ✗ | ? |
| 7 | Tripadvisor | ✗ | ? | ◐ | ? | ✗ | ✗ | ✗ | ✗ | ◐ | ✓ |
| 8 | Airbnb | ✓ | ◐ | ◐ | ◐ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ |
| 9 | Splitwise | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ◐ |
| 10 | Tricount | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ◐ |
| 11 | Partiful | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| 12 | SquadTrip | ✗ | ✗ | ◐ | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ | ✗ |
| 13 | WhatsApp | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ◐ | ✓ |
| 14 | Payla | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ✓ |
| 15 | Hipcamp | ✗ | ◐ | ◐ | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ | ✗ |
| 16 | Pitchup | ✗ | ✗ | ✗ | ◐ | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ |
| 17 | Campspace | ✗ | ✗ | ✗ | ◐ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| 18 | Kampyeri.org | ✗ | ◐ | ✗ | ✓ | ✗ | ◐ | ✗ | ✗ | ✗ | ✓ |
| 19 | Kampline | ? | ? | ? | ? | ? | ? | ? | ? | ? | ✓ |
| 20 | park4night | ✗ | ◐ | ✗ | ? | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ |
| 21 | AllTrails | ✗ | ◐ | ✗ | ◐ | ✓ | ◐ | ✗ | ✗ | ✗ | ◐ |
| 22 | Etstur | ◐ | ◐ | ◐ | ◐ | ✗ | ? | ✗ | ✗ | ✗ | ✓ |
| 23 | Otelz | ◐ | ◐ | ◐ | ? | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| 24 | Tatilsepeti | ✗ | ◐ | ◐ | ✓ | ✗ | ◐ | ✗ | ✗ | ✗ | ✓ |
| 25 | Tatilbudur | ◐ | ◐ | ◐ | ? | ✗ | ? | ✗ | ✗ | ✗ | ✓ |
| 26 | Jolly | ◐ | ◐ | ◐ | ? | ✗ | ? | ✗ | ✗ | ✗ | ✓ |
| 27 | Setur | ✗ | ◐ | ◐ | ◐ | ✗ | ? | ✗ | ✗ | ✗ | ✓ |
| 28 | Enuygun | ✗ | ◐ | ◐ | ◐ | ? | ✓ | ✗ | ✗ | ✗ | ✓ |
| 29 | Viator | ✗ | ◐ | ◐ | ◐ | ✗ | ✗ | ✗ | ✗ | ◐ | ◐ |
| 30 | GetYourGuide | ✗ | ◐ | ◐ | ◐ | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ |
| 31 | Civitatis | ✗ | ✗ | ◐ | ◐ | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ |
| 32 | Klook | ◐ | ◐ | ◐ | ◐ | ? | ✗ | ✗ | ✗ | ✗ | ◐ |
| 33 | Gezginsel | ✗ | ◐ | ✗ | ◐ | ✗ | ✗ | ✗ | ✗ | ◐ | ✓ |
| 34 | TripBadi | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ | ✓ |
| 35 | Couchsurfing | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| 36 | TrekinTurkey | ◐ | ◐ | ? | ◐ | ✗ | ◐ | ✗ | ✗ | ✗ | ✓ |
| 37 | trivago | ✗ | ✗ | ◐ | ◐ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| 38 | KAYAK | ◐ | ✗ | ◐ | ◐ | ✗ | ✗ | ✗ | ✗ | ◐ | ✓ |
| 39 | Google Travel | ◐ | ◐* | ◐ | ◐ | ◐* | ✗ | ✗ | ✗ | ◐ | ◐ |
| 40 | Skyscanner | ◐ | ◐ | ◐ | ◐ | ◐ | ✗ | ✗ | ✗ | ✗ | ◐ |
| | **✓ sayısı (40 rakip)** | **1** | **0** | **0** | **2** | **2** | **1** | **3** | **4** | **1** | **19** |
| — | **Weekend Radar + grup planı (hedef, henüz yok)** | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (pilot bölgeler) |

\* Google Travel: Sürüş menzili ve "beklenen hava", Google'ın 02.05.2022 tarihli Explore yazısına dayanıyor. Özelliğin 2026'da canlı olduğu ve Türkiye'de çalıştığı **doğrulanamadı** (§8.3).

**Hücrelerin gerekçeleri** kümelerdeki kartlarda. Seçilmiş örnekler:
- **Airbnb Zaman ✓:** TR ana sayfadaki "Yakınlarınızdaki hafta sonu kaçamakları" bağlantıları esnek tarih ve hafta sonu parametresi taşıyor (§2.8).
- **Mindtrip Hava ✓:** Yağmur beklenirse kapalı mekân öneriyor (§2.3).
- **AllTrails Hava ✓:** Peak'teki Trail Conditions (§4.7).
- **Enuygun Doğrulanmış ✓:** Tesis sayfasında "Turizm Bakanlığı Tesis Bilgileri" ve bungalov sayfasında "resmi belgeli, denetlenmiş" beyanı (§5.7).
- **Tatilsepeti Doğrulanmış ◐:** Belge no gösteriliyor ama denetim beyanı yok (§5.3).
- **OTA'larda Menzil ◐:** "İstanbul'a yakın" sayfaları yakınlığı tanımlamıyor; listelerde Afyonkarahisar, Edremit, Kapadokya, Hurghada, Çanakkale ve Urla var (§5).
- **Skyscanner Hava ◐:** "Explore with AI" yalnızca İngilizce pazarlarda; Road Trip Planner beta (§8.4).

**Matristen çıkan sayılar:**
- Hiçbir rakip 10 sütunun 3'ünden fazlasında ✓ almıyor. En yüksek skor Airbnb'nin (Zaman, Grup oylaması, TR).
- **Menzil** ve **Bütçe/kişi** sütunlarında ✓ alan rakip yok.
- Grup oylaması (✓ 3) ve masraf paylaşımı (✓ 4) ayrı ürünlerde; ikisinde birden ✓ alan rakip yok.
- Keşif sütunlarında (ilk altı) ✓ alan rakiplerle grup sütunlarında (sonraki üç) ✓ alan rakipler kesişmiyor. Tek istisna Airbnb (Zaman + Oylama).
- TR kapsamında ✓ alan 19 rakibin hiçbiri ilk altı (keşif) sütunda birden fazla ✓ almıyor.

### Varsayım
- ✗ "yok" değil, "okunan sayfalarda bulunamadı" demek. Büyük oyuncularda (Google, Airbnb, Tripadvisor) giriş yapınca görünen ya da bölgesel olarak açılan özellikler gözden kaçmış olabilir. Hesap açma kuralı nedeniyle test edilmedi.
- Serbest metin kabul eden AI asistanları (ChatGPT, Gemini, Perplexity) her girdide ◐ aldı. Pratikte "2 saat, göl kenarı, köpek" sorgusuna makul bir cevap verebilirler; ama cevap doğrulanmış veriye ya da yapılandırılmış filtreye dayanmıyor.

### Öneri
- Matris, Weekend Radar'ın fark iddiasını **iki sütuna (Menzil, Bütçe/kişi) ve bir kombinasyona** (keşif + grup aynı akışta) dayandırmayı destekliyor. Faz 2 PRD'sinde bu üçü "Must" olarak ele alınmalı.
- Hava sütunu tek başına fark değil (Mindtrip, AllTrails, Skyscanner var), ama Türkiye'de konaklama ve kamp önerisiyle birleşmiş hali yok.

### Açık soru
- Matris bir kez dolduruldu; Faz 2 öncesinde en tehlikeli 5 rakip için hücreler tarayıcıda elle yeniden kontrol edilmeli mi? (Google Explore, Airbnb TR, Enuygun MCP araçları, Kampyeri.org filtreleri.)

---

## 10. Boşluk analizi

### Doğrulanmış

Aşağıdaki boşluklar §2–§9'daki kartlara ve Faz 0 örneklemine dayanıyor. "Kimse yapmıyor" ifadesi, incelenen 40 rakip ve kısa notlarda anlamında.

1. **Sürüş süresi menzili yok.** Hiçbir rakip çıkış noktasından sürüş süresi tavanıyla filtrelemiyor.
   - En yakın örnekler:
     - Google Explore "Explore nearby": 2022'de vardı; 2026'da canlı olduğu doğrulanamadı.
     - Skyscanner AI Road Trip Planner: beta; çıkış noktası araç kiralama ofisi, duraklar AI üretimi.
     - Hipcamp Roadtrip: beta, Türkiye yok.
     - WeatherRoam: küçük ABD uygulaması; varış noktasının sürüş süresini gösteriyor ama filtrelemiyor.
   - Türk OTA'larının "İstanbul'a yakın" sayfaları menzil tanımlamıyor (§5).
2. **Hava durumu ile Türkiye konaklama/kamp önerisi birleşmiyor.** Hava ✓ alan iki ürün var: Mindtrip (Türkiye kapsamı doğrulanamadı) ve AllTrails (rota; konaklama yok). Skyscanner'ın hava karşılaştırması yalnızca İngilizce pazarlarda ve uçuş merkezli. İncelenen Türk OTA'larının hiçbirinde hava yok.
3. **Klasik kamp ve aktivite arzı online değil; yerli dizinler onu online yapmıyor.**
   - Faz 0 örnekleminde klasik kamp alanlarının 10'unun hiçbiri çok kanallı değil. Kanıtı yeterli 6 aktivite operatörünün 6'sı yalnız doğrudan kanaldan satıyor. ([11-turkey-supply.md](11-turkey-supply.md) Özet)
   - Yerli dizinler (Kampyeri.org, bungalow.com.tr, bungalovdunyasi.com) WhatsApp ya da telefona yönlendiriyor. Kampyeri.org'da Sapanca'daki 44 ilanın yalnız 2'sinde fiyat var. Belge no hiçbirinde görülmedi. (§4)
4. **Belge numarasıyla doğrulama nadir.** Tesis sayfasında KTB belge no gösterdiği doğrulanan iki platform var: Enuygun ve Tatilsepeti. Otelz örnek sayfasında yok; Etstur, Jolly, Setur ve Tatilbudur'da doğrulanamadı (403). (§5)
5. **İğneada görünmez.**
   - Tatilsepeti: "İstanbul'a yakın" listesinde 4, bungalov sayfasında 1 tesis.
   - Kampyeri.org: 1 ilan.
   - Enuygun: bungalov temasında İğneada geçmiyor.
   - Viator, GetYourGuide, Civitatis, Klook: ürün görülmedi.
   - Kaynaklar: §4.4, §5.3, §5.7, §6.
6. **Grup kararı ve masraf tek akışta değil.**
   - Oylama yapan ürünler (WhatsApp, Airbnb wishlist, Partiful) masraf tutmuyor. Masraf tutan ürünler (Splitwise, Tricount, Payla) oylama yapmıyor. Wanderlog'da masraf ve ortak program var, oylama yok.
   - Keşif, oylama ve yönlendirmeyi birleştiren Troupe ayakta değil (§3.7).
   - Airbnb'nin grup split payment özelliği bugün çalışmıyor (§2.8).
7. **Kişi başı toplam plan maliyeti yok.** Hiçbir rakip bir hafta sonu planının (konaklama + aktivite + yol) kişi başı toplamını göstermiyor. Tatilsepeti ve Jolly kişi başı gecelik ya da tur fiyatı gösteriyor; Layla kişi başı fiyat veriyor ama Türkiye'de değil.
8. **Türkçe, hafta sonu ve outdoor odaklı bir AI planlayıcı yok.**
   - Wanderlog, Layla ve Mindtrip Türkçe değil (§2).
   - Yerli taramada bulunanlar: bireysel geliştiricinin uygulaması WanderAI ve AI içermeyen GeziBilen.
   - Türkçe AI yüzeyleri ya genel amaçlı (Google AI Modu, ChatGPT) ya da OTA asistanı (Enbot, Setur Seyahat Asistanı, Etsplus).

### Varsayım
- Boşlukların bir kısmı gelir modelinin sonucu:
  - Meta-arama "nereye gidebilirim" keşfini uçuş fiyatı üzerinden yapıyor (§8).
  - OTA'lar kendi envanterlerine yakın "yakın" sayfaları üretiyor.
  - Klasik kamp düşük sepetli ve dağınık; büyük oyuncular için öncelik değil.
  
  Yani boşluk "kimse fark etmedi" değil, "kimsenin modeli bunu taşımıyor" olabilir. Bu, Weekend Radar'ın gelir modelini de zorlar (Faz 4).
- 1, 2 ve 7 numaralı boşlukların kullanıcı için ne kadar önemli olduğu ölçülmedi. "İstanbul'a yakın" etiketi çoğu kullanıcıya yetiyor olabilir.

### Öneri
- **MVP farkı 3 boşlukta toplanmalı:**
  1. Sürüş süresi + hava + doğrulanmış veri tek sıralamada (boşluk 1, 2, 4).
  2. Pilot bölgelerde, özellikle İğneada'da ve klasik kamp/aktivitede, elle doğrulanmış arz ve belge no gösterimi (boşluk 3, 5).
  3. Oylama → kişi başı maliyet → masraf defteri tek link akışında (boşluk 6, 7).
- Boşluk 8 tek başına fark değil; Google ve ChatGPT Türkçe çalışıyor. Türkçe AI, yukarıdaki üç farkın arayüzü olarak değerli.

### Açık soru
- Kullanıcılar sürüş süresi menzilini, hava tahminini ve kişi başı toplam maliyeti karar kriteri olarak kullanıyor mu? Faz 2 kullanıcı görüşmesi.
- Klasik kamp alanları ve aktivite operatörleri fiyat ve müsaitlik verisini düzenli paylaşmaya istekli mi? (Faz 0'daki tedarikçi görüşmesi sorusu.)

---

## 11. Weekend Radar + grup planı konumlandırması ne kadar savunulabilir?

### Doğrulanmış
- **Büyük oyuncular dört girdiye yaklaşıyor:**
  - Airbnb Türkiye'de esnek hafta sonu kaçamakları ve wishlist oylaması sunuyor; kendi AI ajanını 2027'nin ilk yarısına planlıyor (§2.8).
  - Google 2022'de sürüş menzili + hava + otel fiyatını Explore'da birleştirmişti (§8.3).
  - Skyscanner "vibe + hava" ve "kara yolu + rota stili" ürünlerini ayrı ayrı çıkardı (§8.4).
  - Klook Bee konum + boş zaman + "koşullar"ı canlı envanterle eşleştiriyor (§6.4).
  - KAYAK örneklenen AI konuşmalarının %30'unun esnek ya da açık uçlu olduğunu söylüyor [3P-bülten] (§8.2).
- **AI dağıtımı herkese açık:** Aktivite, rota, otel meta-araması ve bir Türk OTA'sı (Enuygun) ChatGPT/Claude/Gemini/Meta kanallarında (§2, §4.7, §5.7, §6, §8).
- **OTA verisi herkese kapalı:** Türk OTA'larında affiliate programı yok; büyük OTA şartları veri birleştirmeyi yasaklıyor ([10-api-feasibility.md](10-api-feasibility.md) Yönetici özeti). Bu engel Weekend Radar için de, ona benzemek isteyen yeni bir oyuncu için de geçerli.
- **Hukuki çerçeve:** Belgesiz tesisin tanıtımı yasak; KTB belge no gösterimi gerekli ([12-legal.md](12-legal.md) §4). **[HUKUK-UZMAN]**

### Varsayım

Bileşenlerin kopyalanabilirliği (değerlendirme; ölçüm değil):

| Bileşen | Kopyalanması | Gerekçe |
| --- | --- | --- |
| AI ile niyet yapılandırma ve anlatım | Kolay | Herkes aynı LLM'leri kullanıyor; Google, ChatGPT ve Enuygun Türkçe çalışıyor. |
| Dört girdili keşif arayüzü | Kolay | Parçaları Airbnb, Google, Skyscanner ve Klook'ta var. |
| Sürüş süresi + hava katmanı | Orta | Open-Meteo ve OSM açık. Google'ın kendi harita ve hava verisi var. OTA'lar için şimdilik öncelik görünmüyor. |
| "İstanbul'a yakın" SEO sayfaları | Kolay | OTA'lar zaten yapıyor (§13). |
| Grup oylaması | Kolay | WhatsApp, Airbnb ve Partiful'da var. |
| Oylama → kişi başı maliyet → masraf, tek linkle ve WhatsApp içinde | Orta | Parçalar tek tek kolay, birleşimi yapan yok; Troupe denedi ve ayakta değil. |
| Elle doğrulanmış yerel outdoor verisi (belge no, fiyat, güncellik, köpek ve göl kenarı gibi nitelikler) | Zor | Operasyonel, bölge bölge ve sürekli bakım istiyor. Büyük oyuncular için düşük sepet. |
| Türkiye'ye özgü uyum (belge no, paket tur sınırı, para taşımayan masraf modeli) | Orta | Bilgi kopyalanabilir ama kurması zaman ve uzman görüşü istiyor. **[HUKUK-UZMAN]** |

- **Genel değerlendirme: orta.** Weekend Radar'ın algoritması ve AI katmanı tek başına savunulabilir değil. Savunulabilirlik iki şeyden geliyor:
  - Veri operasyonu: doğrulama ve güncellik.
  - Grup döngüsü: her plan yeni kullanıcı getirir.
- Kısa vadede nişte (outdoor, pilot bölgeler, arkadaş grupları) savunulabilir. Orta vadede Google ya da Airbnb sürüş süresi ve hava katmanını görece ucuza ekleyebilir. Kamp ve yerel aktivite arzına inmeleri ise daha az olası.
- Grup döngüsünün büyüme motoru olacağı (01-analysis'teki varsayım) ölçülmedi. Troupe'un ayakta olmaması, grup aracının tek başına yetmeyebileceğine dair bir uyarı.

### Öneri
- **Konumlandırma cümlesi "AI hafta sonu planlayıcı" olmamalı.** Önerilen çerçeve: "İstanbul'dan 2–3 saatte, doğrulanmış kamp/bungalov/aktivite + arkadaş grubunun kararı ve masrafı tek linkte". Weekend Radar bunun motoru.
- **Veri hendeğini görünür ve ölçülebilir yapın:** Her kartta doğrulama tarihi, belge no ve son fiyat kontrolü. Rakiplerin hiçbiri bunu yan yana göstermiyor.
- **Dağıtım için MCP veya ChatGPT/Claude uygulaması bir kanal, hendek değil.** Rakipler zaten orada. Kod onaya bağlı.
- **Kampyeri.org ile veri ortaklığı** hem savunulabilirliği artırabilir hem de en yakın yerli rakibi ortağa çevirebilir (§12).

### Açık soru
- Doğrulanmış verinin tesis ve sezon başına bakım maliyeti nedir? (Faz 4 finansal model.)
- Grup planının davet döngüsü (bir planın kaç yeni kullanıcı getirdiği) gerçek mi? Ölçülmedi.
- Airbnb'nin AI ajanı ve "kendi kelimelerinle arama" özelliği Türkiye'ye ne zaman gelecek?

---

## 12. En tehlikeli 5 rakip

### Doğrulanmış

| Sıra | Rakip | Neden tehlikeli (doğrulanmış dayanak) | Zayıf yanı | İzlenecek sinyal |
| --- | --- | --- | --- | --- |
| 1 | **Google** (AI Modu, Gemini, Maps, Hotels, Explore) | Türkçe AI Modu 18.02.2026'dan beri kademeli açılıyor (§2.4). Maps ve Hotels verisi var. 2022'de Explore'da sürüş menzili + hava + otel fiyatını birlikte gösterdi (§8.3). | Doğrulanmış outdoor/kamp verisi yok. Oylama ve masraf aracı yok. Türkiye'de AI Modu otel rezervasyonu yok. Otel tarafı Rekabet Kurulu yükümlülükleri altında (§8.3). | Explore nearby'ın Türkiye'de canlı olması; AI Modu rezervasyonunun Türkiye'ye gelmesi. |
| 2 | **Airbnb** | TR ana sayfasında "Yakınlarınızdaki hafta sonu kaçamakları" ve "Kulübe - Sapanca". Wishlist oylaması grup oylamamızın en yakın karşılığı. Tripadvisor deneyimleri ortaklığı (11.08.2026). AI ajanı 2027 H1. Şirket rezervasyon başına ortalama 3 misafir olduğunu söylüyor (§2.8). | Menzil, hava, kişi başı bölüşüm ve masraf yok. Grup split payment çalışmıyor. Klasik kamp ve yerel aktivite arzı görülmedi. | AI arama ve ajanın Türkiye'ye gelmesi; wishlist'e masraf ya da program eklenmesi. |
| 3 | **Enuygun** | MCP sunucusu (Ağustos 2025), ChatGPT uygulaması, Enbot. Belge no gösteren yapılandırılmış tesis verisi, 547 bungalov, kilo sınırlı evcil hayvan politikası (§5.7). | Grup yok. Hafta sonu teması ve sitede hava yok. İğneada, kamp ve aktivite yok. | MCP'ye hava veya mesafe araçları eklenmesi; grup özelliği. |
| 4 | **WhatsApp** (statüko) | Grubun zaten bulunduğu yer: anket (12 seçenek), etkinlik kartı. TÜİK'e atfen bireylerin %90'ı kullanıyor [3P] (§3.5). | Kendi yardım sayfasının yazdığı kısıtlar: dışarıdan davet yok, tek düzenleyici, yeni üye eski etkinliği görmüyor. Masraf ve keşif yok. | Meta AI'ın grup sohbetinde planlama özellikleri (bu araştırmada incelenmedi). |
| 5 | **Kampyeri.org** | Arza en yakın yerli oyuncu: 500+ alan, Sapanca'da 44 ilan, "göl kenarı" ve "köpek kabul" filtreleri, mobil uygulama. İşletmelere POS, e-fatura ve KBS hizmeti sunarak tedarikçi ilişkisi kuruyor (§4.4). | Fiyat, menzil, hava, grup ve belge no yok. Rezervasyon WhatsApp'a yönleniyor. | Fiyat alanı, rezervasyon veya ödeme, mesafe filtresi eklemesi. |

**İzleme listesi:**
- **ChatGPT:** 20 kişilik grup sohbeti ve seyahat uygulamaları; OpenAI'ın kendi örnek senaryosu hafta sonu gezisi planlayan bir grup (§2.5).
- **Skyscanner:** "Explore with AI" ve "Road Trip Planner"ı birleştirirse Weekend Radar'a en çok yaklaşan küresel ürün olur (§8.4).
- **Klook:** Bee'nin konum + boş zaman + koşul eşleştirmesi (§6.4).
- **Tatilsepeti/Tera:** Yeni sahip; 1001 tesislik "İstanbul'a yakın" sayfası, kişi başı fiyat ve belge no gösterimi (§5.3).
- **Mindtrip:** Hava ve grup sohbeti var; Türkiye kapsamı doğrulanamadı (§2.3).
- **Kampline:** Türkiye outdoor pazaryeri iddiası; envanter doğrulanamadı (§4.5).

### Varsayım
- Sıralama bir değerlendirme. Ölçüt: Weekend Radar'ın hedef kullanıcısına bugün ulaşabilme × eksik parçaları ekleme kolaylığı.
  - Google ve Airbnb dağıtım ve veri güçleri nedeniyle ilk sırada.
  - Enuygun, Türkiye'de AI altyapısı canlı tek OTA olduğu için üçüncü.
  - WhatsApp bir ürün rakibi değil, alışkanlık rakibi. Kullanıcıyı ayrı bir araca geçirmenin maliyeti en büyük risk olabilir.
  - Kampyeri.org küçük, ama arz tarafında aynı tesislerle konuşuyor.
- Viator, GetYourGuide ve trivago listeye alınmadı. Pilot bölgelerdeki ürünleri yabancı turist formatında (İstanbul çıkışlı günübirlik tur) ya da otel meta-araması; outdoor ve grup boşluklarına yönelmiyorlar.

### Öneri
- **Google ve Airbnb'ye karşı:** Hız ve yerel derinlik. Onların yapmadığı klasik kamp, aktivite, İğneada ve belge no tarafında ilk 2 pilot bölgeyi eksiksiz kapsayın.
- **Enuygun'a karşı:** Rakip değil, olası yönlendirme ortağı olarak da düşünün (Faz 0 iş geliştirme listesine eklensin). Enuygun'un eksiği grup ve outdoor; bizim eksiğimiz otel envanteri.
- **WhatsApp'a karşı:** Yerine geçmeyin, içine girin: paylaşılabilir plan kartı ve uygulamasız link (§3 Öneri).
- **Kampyeri.org'a karşı:** Önce ortaklık görüşmesi; olmazsa pilot bölgelerde daha derin ve fiyatlı veriyle ayrışın. İzinsiz veri kaynağı olarak kullanılmamalı.

### Açık soru
- Airbnb'nin Türkiye'de belge no gösterip göstermediği bu araştırmada incelenmedi. Kısa dönem kiralama mevzuatı Airbnb arzını nasıl etkiliyor? **[HUKUK-UZMAN]**
- Meta AI'ın WhatsApp gruplarında planlama veya anket özellikleri var mı, Türkiye'de açık mı? (İncelenmedi.)
- Enuygun ve Kampyeri.org iş geliştirme görüşmesine açık mı?

---

## 13. Anahtar kelimeler ve rakip dili

### Doğrulanmış

Hacim ölçülmedi; aşağıdakiler yalnızca rakiplerin sayfa başlıklarında ve bağlantılarında **gözlenen** dil (kaynaklar ilgili kartlarda):

| İfade | Nerede |
| --- | --- |
| "İstanbul'a Yakın Oteller" | Etstur (§5.1), Tatilsepeti (§5.3) |
| "Hafta sonu otelleri", "İstanbul'a Yakın Hafta Sonu Otelleri" | Otelz (§5.2) |
| "İstanbul Yakın Bölge Oteli", "Hafta Sonu Otelleri" | Tatilbudur (§5.4) |
| "Yakın Bölge Otelleri", "Haftasonu Turları" | Jolly (§5.5) |
| "İstanbul'a Yakın Bungalov Oteller", "Bungalov Oteller" | Enuygun (§5.7), Etstur (§5.1) |
| "Bungalov Evleri" | Tatilsepeti (§5.3) |
| "İstanbul Doğa Otelleri" | Setur (§5.6) |
| "Yakınlarınızdaki hafta sonu kaçamakları", "Kulübe - Sapanca" | Airbnb TR (§2.8) |
| "Sapanca kamp alanları", "Göl kenarı", "Köpek kabul edilir" | Kampyeri.org (§4.4) |
| "Full-day tour in Sapanca from Istanbul", "Lake Sapanca", "Kartepe" | Viator, GetYourGuide (§6) |

- **AI sorgularının yapısına dair şirket beyanları:**
  - KAYAK: Örneklenen Ask AI konuşmalarının %30'u esnek ya da açık uçlu [3P-bülten] (§8.2).
  - Layla: Kullanıcıların %40'ı planlamaya destinasyon belirtmeden başlıyor [3P] (§2.2).
  - Google Flight Deals: Yardım sayfasındaki örnek sorgu bir hafta sonu plaj kaçamağı [R] (§8.3).

### Varsayım
- "İstanbul'a yakın" + "otel/bungalov" + "hafta sonu" kelime ailesi büyük OTA'ların landing page'leriyle doymuş görünüyor. Weekend Radar'ın organik fırsatı uzun kuyrukta olabilir: "İğneada kamp", "Sapanca köpekle kamp", "İstanbul'dan 2 saat göl kenarı" gibi. Hacim ölçülmeden bu bir varsayım.
- AI asistanlarında destinasyonsuz ve esnek sorgu payı (KAYAK %30, Layla %40) Weekend Radar'ın "nereye gidelim" girişini destekliyor. İki rakam da şirket beyanı; Türkiye için değil.

### Öneri
- Faz 2 öncesinde hacim ölçümü yapılmalı. Ölçülecek liste: yukarıdaki ifadeler + [02-keywords-ai-search.md](02-keywords-ai-search.md)'deki kelimeler + pilot bölge uzun kuyruğu ("İğneada bungalov", "Kartepe kamp alanı", "Sapanca glamping", "köpek kabul eden bungalov").

### Açık soru
- **Anahtar kelime hacimleri ölçülmedi.** Ölçmek için Google Ads hesabı (Keyword Planner) ya da Semrush/Ahrefs aboneliği gerekiyor. Hesap açmak bu fazın kuralları dışında; hesabı kimin açacağına ve hangi aracın kullanılacağına kullanıcı karar vermeli.
- AI asistanlarındaki Türkçe seyahat prompt hacmi (Profound benzeri araçlarla) ölçülmedi; erişim ve maliyeti doğrulanamadı.
