# Dünya örnekleri ve rakip analizi: ekran, akış ve form düzeyinde (18.12.2026)

Bu belge ürün geliştirme kurallarının 24–29. maddeleri için hazırlanan beş belgeden biridir. Diğerleri:
- [AKILLI_OZELLIKLER_VE_AI_ONERILERI.md](AKILLI_OZELLIKLER_VE_AI_ONERILERI.md)
- [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md)
- [PLATFORM_VE_SERVIS_ESLESMESI.md](PLATFORM_VE_SERVIS_ESLESMESI.md)
- [EKSIKLER_VE_GELISTIRME_PLANI.md](EKSIKLER_VE_GELISTIRME_PLANI.md)

**Tekrarı önlemek için ayrılan konular:**
- Rakiplerin fiyatı, iş modeli, Türkiye durumu ve "son 12 ay" listeleri: [PAZAR_ARASTIRMASI.md](PAZAR_ARASTIRMASI.md) §5–7 ve [docs/20-competitors.md](docs/20-competitors.md).
- Bizim ekranlarımızın gerçek durumu: [UYGULAMA_DENETIM_RAPORU.md](UYGULAMA_DENETIM_RAPORU.md).

Burada yalnız eksik kalan boyutlar var: rakiplerin ana sayfadan en alttaki detay ekranına kadar **akışı, formları, AI'nın nasıl çalıştığı, otomasyonları, güven öğeleri ve bağımsız kaynaklardaki şikâyetler**.

**Yöntem:** Üç ayrı araştırma yapıldı:
1. AI seyahat planlayıcıları;
2. outdoor, kamp ve grup uygulamaları;
3. Türkiye oyuncuları ve veri kaynakları.

Yalnız web araması ve sayfa okuma kullanıldı. Hiçbir uygulamada hesap açılmadı, form doldurulmadı. Ekran ayrıntıları üreticinin kendi anlatımından, şikâyetler bağımsız kaynaklardan alındı. Bütün kaynaklara erişim 18.12.2026.

**Kaynak etiketleri:** **Ü** = üreticinin kendi sayfası ya da mağaza sayfası · **B** = bağımsız basın, inceleme ya da yorum platformu · **AÖ** = sayfa okunamadı, yalnız arama özeti.

---

## 1. İncelenen ürünler

### Doğrulanmış

| Grup | Ürünler | Neden |
|---|---|---|
| AI planlayıcılar ve büyük platformlar | Google (Ask Maps, Gemini, Maps listeleri), Mindtrip, Layla, Wanderlog, Expedia ve Vrbo (Romie dahil), Booking.com, Airbnb, Tripadvisor ve Viator, TripIt | Radar ve AI anlatımının doğrudan rakipleri; "az girdiyle plan" örnekleri |
| Outdoor ve kamp | Hipcamp, AllTrails, Komoot, Campspace, Roadtrippers | Tesis ve doğa noktası sayfaları, güven, güvenlik otomasyonu |
| Grup ve masraf | Splitwise, Tricount, Partiful, Lambus | Davet, oylama, hesaplaşma |
| Aktivite | GetYourGuide | Aktivite detayı, buluşma noktası, iptal |
| Türkiye | Etstur, Enuygun, Tatilsepeti, Obilet, Kampyeri, Araçlo kamp haritası, Biletinial, Biraz Tatil | Türk kullanıcının alıştığı düzen |
| Türkiye (doğrulanamadı) | Tatilbudur, Jolly | Siteleri otomatik erişime 403 döndü; yalnız mağaza kaydı okundu |

Toplam 27 ürün; 25'i ekran ve akış düzeyinde incelendi.

### Varsayım
- Layla ve Wanderlog'un App Store sürüm notlarında yıl yok. Sürüm sırasına bakılarak 2026 kabul edildi.

### Öneri
- Tatilbudur ve Jolly ekranları sahip ya da bir ekip üyesi tarafından tarayıcıda elle doğrulanmalı.

### Açık soru
- Expedia'nın Romie asistanının 2026 durumu, Mindtrip'te grup oylamasının gerçekten olup olmadığı ve Ask Maps'in Türkçe desteği doğrulanamadı.

---

## 2. Ürün ürün: ana sayfadan detay ekranına

### Doğrulanmış

#### 2.1 Google (Ask Maps, Gemini, Maps listeleri)

| Ekran ya da akış | Ne var |
|---|---|
| Giriş | Maps içinde sohbet; gün gün plan; her durak haritada numaralı pin ve yerel ipucu (16.11.2026) |
| Yolda | Durak ekleme; sonraki durağa tek dokunuşla yol tarifi; canlı trafik, "açık mı", kalabalık |
| Çıktı | Paylaşım ya da Google Docs'a aktarma; sohbet geçmişinde "itinerary" rozeti |
| Ortak liste (2023) | Davet linki, not ve beş emojiyle oylama |
| Az girdi | "Screenshots": ekran görüntüsündeki yerleri okuyup listeye koyar; varsayılan kapalı, kullanıcı onaylar, en çok 50 görsel |
| Proaktif | Otel fiyat takibi anahtarı, e-posta uyarısı (27.03.2025) |
| Gemini (06.08.2026) | Açık rızayla Gmail'den rezervasyon e-postalarını izleyip Docs planı kurar; Chrome'da formu doldurur ama "book" düğmesine kullanıcı basar |
| Zayıf nokta | Bir editör testinde 30 Ask Maps planının 22'sinde en az bir ciddi hata; hatalar mevsimlik, küçük ve yeni işletmelerde yoğun (yazar testin hakemsiz olduğunu söylüyor) |

Kaynaklar: blog.google Ask Maps (Ü), blog.google Gemini (Ü), support.google.com/maps/answer/16278054 (Ü, AÖ), mightytravels.com (B).

#### 2.2 Mindtrip

| Ekran ya da akış | Ne var |
|---|---|
| Üst menü | Stays, Flights, Eats, Experiences, Events, Trips |
| Plana başlangıç | Sohbet ya da ses; yer seçmeden keşif; rehberler; "Start Anywhere" (link, sosyal medya videosu, ekran görüntüsü ya da Google Maps kayıtlarını içe alma) |
| Trip Hub | Gün gün plan, rezervasyonlar, biletler, belgeler, notlar ve görevler, bütçe, yol arkadaşları, ortak sohbet; iOS'ta çevrimdışı |
| E-posta | Onay e-postaları özel bir adrese iletilince plana ekleniyor |
| Kişiselleştirme | Kısa sorularla tercih profili; kullanıcı profili görüp düzeltebiliyor |
| Uyarılar | Fiyat değişimi, iade edilebilir otelde daha ucuz fiyat, hava, aksaklık, programdaki boşluk |
| Son eklenen (02.12.2026) | "Book Anything": iOS'ta kullanıcının tarayıcısı, parola yöneticisi ve Apple Pay ile rezervasyon. Skift: onay adımları, işlem kaydı ve iptal desteği açıklanmamış |
| Zayıf nokta | Bağımsız testte tarihleri geçmişte sandı; "gecesi 300 doların altında" koşulunu düzeltmeye rağmen karşılayamadı |

Kaynaklar: mindtrip.ai/what-mindtrip-does (Ü), skift.com 2026/12/02 (B), afar.com (B).

#### 2.3 Wanderlog ve Layla

| Ürün | Ekran ve akış | Zayıf nokta (bağımsız) |
|---|---|---|
| Wanderlog | Plan ve harita tek görünümde, renk kodlu; duraklar arası süre ve mesafe; rota optimizasyonu; e-posta iletme; bütçe, masraf ve kur; paket listesi; düzenleme ya da görüntüleme yetkisiyle canlı ortak çalışma; çevrimdışı. Son eklenenler: Trip Journal, "Import from anywhere" (link ya da Reels) | Trustpilot 2,0/5 (53 yorum): deneme sonrası beklenmedik yıllık ücret, iletilen e-postanın geziye düşmemesi, yanlış konum. App Store 4,9 (37 bin oy) ile çelişiyor |
| Layla (Expedia'nın) | JPEG, PNG ve PDF'ten girdi; harita ve kaydırmalı keşif akışı; tercih profili; plandaki her bileşeni yerinde düzenleme; "basket" ile tek ödeme; sesle yazma; uygulama içi rezervasyon | Rezerve edilen otellerin plandan düşmesi (geliştirici kabul etti); düzenleme yalnız sohbetle; çoklu düzenleme yok (affiliate bağlantılı inceleme) |

#### 2.4 Expedia ve Vrbo, Booking, Airbnb

| Ürün | Ekran ve akış |
|---|---|
| Expedia Trip Planner | En çok 8 kişi; oy, yorum, öneri ekleme; rezerve edilenler herkese görünür; gezinin tamamı tek markada olmak zorunda (B) |
| Expedia sonbahar 2026 (29.10, ABD) | Activity Planner (rezervasyondan sonra öneri, günlük plana ekleme); Hotels.com AI Compare (kısa listeyi yan yana, ödünleşimler); Property Expert (ilan, yorum ve rezervasyondan cevap) |
| Vrbo | Grup ihtiyacını doğal dille arama ve "neden uygun" açıklaması; ön ödemesiz grup ayırma ("yakında"); **Arrival Experience**: giriş-çıkış saati, kapı kodu, yol tarifi, ev kuralları tek yerde; sesli ajan gerekince insana devrediyor |
| Booking.com | **Smart Filter**: cümleyi görünür filtrelere çeviriyor. **Property Q&A**: ilan, yorum ve fotoğraftan kısa cevap. 2025'ten beri ayrı planlayıcı yerine rezervasyon yolculuğuna gömülü asistan; AI destek değişiklik ve iptal yapıyor, karmaşık işi insana devrediyor |
| Airbnb | 2025 tasarımında üç sekme (Homes, Experiences, Services). Sonbahar 2026: sesle ya da kendi kelimeleriyle arama (ABD); anahtar kelimeyle beliren AI filtre; istek listesinde yan yana kıyas ve AI özeti; Travel Map (hangi gezinin görüneceğini kullanıcı seçiyor). AI desteğin yaklaşık %40'ı insansız çözülüyor; AI aramaya sponsorlu ilan planı tarafsızlık riski taşıyor (B) |

Kaynaklar: hospitalitynet.org/news/4135182.html, 4124415.html, 4129287.html (Ü); news.airbnb.com/airbnb-2026-fall-update/ (Ü); techcrunch.com 2026/02/13 (B).

#### 2.5 TripIt ve Tripadvisor

| Ürün | Ekran ve akış | Zayıf nokta |
|---|---|---|
| TripIt | Onay e-postası iletme ya da gelen kutusu senkronu; takvim, paylaşım, çevrimdışı; PDF ya da fotoğraftan plan. **Apple Intelligence (01.04.2026):** kullanıcı plan türünü seçiyor, çıkarılan alanları gözden geçirip kaydediyor; plan "Apple Intelligence" etiketi taşıyor; özellik ayardan kapatılabiliyor | E-posta ayrıştırma yalnız 5 dilde, **Türkçe yok**; küçük bağımsız oteller desteklenmiyor. Trustpilot 1,7/5 (47 yorum) |
| Tripadvisor | AI plan formu: yer, tarih, kiminle gidileceği, ilgi alanları → gün gün plan, kaydet, düzenle, paylaş. Kasım 2026: Viator'da rezervasyon öncesi sohbet asistanı, ek ücretli "Cancel for Any Reason" | Kasım 2026 bilgisi arama özetinden (AÖ) |

Kaynaklar: tripit.com blog (Ü), help.tripit.com (Ü), uk.trustpilot.com (B), tripadvisor.mediaroom.com (Ü), travelpulse.com (B, AÖ).

#### 2.6 Outdoor ve kamp: Hipcamp, AllTrails, Komoot, Campspace, Roadtrippers

| Ürün | Akış ve detay ekranı | Otomasyon ve güvenlik | Zayıf nokta (bağımsız) |
|---|---|---|---|
| Hipcamp | Harita ve liste; süzgeçler (tür, fiyat, tuvalet, duş, kamp ateşi, wifi); ilan ve anında rezervasyon; son sayfada arkadaş davet (ödeme bölüşme yok); kamu arazisi katmanı; 4.13'ten beri çevrimdışı geziler | Dolu parklar için "yer açılınca haber ver"; ABD'de operatör bazlı mobil kapsama haritası; 9 adlandırılmış iptal politikası, son tarih giriş saatine göre hesaplanıyor ("Flexible: bir gün önce 14:00") | ProductReview 1,5 (50 yorum): iadenin ev sahibine bağlı olması, yalnız bot destek |
| AllTrails | Keşif haritası → patika sayfası → Navigate → kayıt → yorum. Patika sayfası üç kaynaktan besleniyor: veri ekibi, 900'den fazla arazi yöneticisinin uyarısı, topluluk raporu | "Wrong turn alert" (yaklaşık 50 m sapma, Plus); Live Share (güvenlik kişisi koordinat ve sinyali görür) | Trustpilot'ta fatura şikâyetleri; GPX dışa aktarmanın ücretliye alınması (B) |
| Komoot | Grup turu QR ya da linkle; rota değişince katılımcılara bildirim; canlı takip (pil, varış tahmini); Premium'da çok günlük planlayıcı ve rota boyunca hava | — | Şirket satışı sonrası kullanıcı tepkisi (B) |
| Campspace | Talep usulü rezervasyonda 5 gün yanıt süresi; anında rezervasyonda 6 saat ödeme süresi; ödemeden önce iletişim bilgisi paylaşmak yasak; çift taraflı yorum (15 gün) | — | — |
| Roadtrippers | "Plan it for me" (yalnız başlangıç ve varış); Autopilot; araç profiliyle yakıt tahmini; ücretsiz sürümde 1 gezi, 3 durak | — | Trustpilot 2,3: habersiz yenileme |

Kaynaklar: support.hipcamp.com (Ü), apps.apple.com Hipcamp (Ü), productreview.com.au (B), alltrails.com/press (Ü), support.alltrails.com (Ü), komoot.com/premium (Ü), newsroom.komoot.com (Ü), campspace.com/en/faq/camper (Ü), roadtrippers.com/autopilot (Ü), au.trustpilot.com (B).

#### 2.7 Grup ve masraf: Splitwise, Tricount, Partiful, Lambus, GetYourGuide

| Ürün | Akış ve ekran | Dikkat çeken |
|---|---|---|
| Splitwise | Eşit, yüzde, pay ya da tutarla bölme; **birden fazla ödeyen**; tekrarlayan masraf; çevrimdışı; düzenleme geçmişi ve geri alma; Pro'da fiş okuma ve kur | Ücretsiz sürümde günde 4 masraf sınırı ve reklam |
| Tricount | Ücretsiz ve sınırsız; çevrimdışı; çoklu para birimi; 14.3.0'dan beri **uygulamasız arkadaş borcunu görüp kapatabiliyor**; banka ödemesi otomatik masraf oluyor | Sınır yok |
| Partiful | İndirmesiz bağlantı, telefonla katılım; toplu SMS, otomatik hatırlatma; tarih anketinde çoklu katılım, tarih seçilince katılımlar otomatik güncelleniyor; ortak organizatör, albüm, para toplama (para geçmiyor) | 04.10.2025: yüklenen fotoğraflardan konum bilgisinin silinmediği ortaya çıktı (TechCrunch, B) |
| Lambus | Ortak harita, belge kasası, GetYourGuide ve Omio rezervasyonlarını içe aktarma, PayPal ile hesaplaşma, ortak bavul listesi; PRO'da çevrimdışı, PDF, GPX, sohbet botu; MCP tabanlı AI Connector | Türkçe yok |
| GetYourGuide | Mobil bilet, çevrimdışı rezervasyon, "şimdi ayır sonra öde", 24 saat ücretsiz iptal. 22.04.2026: buluşma noktası fotoğrafı, yan yana karşılaştırma, haritada keşif, operatöre mesaj (AI önerili yanıt) | Trustpilot 3,8 (57.852 yorum) |

Kaynaklar: apps.apple.com Splitwise, Tricount, Partiful (Ü); help.tricount.com (Ü); techcrunch.com 2025/10/04 (B); lambus.com/product (Ü); support.lambus.com (Ü); getyourguide.supply/spring2026 (Ü); globenewswire.com 2026/04/22 (Ü); trustpilot.com/review/getyourguide.com (B).

#### 2.8 Türkiye

| Ürün | Ana sayfa ve arama | Detay ve akış | AI ve otomasyon |
|---|---|---|---|
| Etstur | Sekmeler: Otel, Tur, Uçak, Villa, Otobüs; tarih ve "2 Kişi, 1 Oda"; tema kısayolları (Bungalov Evleri, Kayak, Termal); glamping ve "hafta sonu" kısayolu yok; yeni üye kuponu | Glamping detayında sıra: "Fiyatlar İçin Tarih Belirleyiniz" → en üstte KTB belge numarası → galeri (59) → puan ve 546 yorum → haritada gör → fiyat farkı iade garantisi → alt puanlar → çevre ve konum → SSS. Ayrı iptal bloğu yok; olumsuz havada "iptal, iade veya tazminat talep edilemez" | Yandex AI iş ortaklığı (13.02.2026, B) |
| Enuygun | Bungalov listesi: şehir, ilçe, tema, otel adı; tarih; konuk sayısı. Süzgeçler: puan, konsept, bölge, tesis özellikleri, tema (fiyat aralığı ve ücretsiz iptal yok). Sıralama: yorum sayısı, puan, merkeze yakınlık | Kartta **"Mahremiyet / Konfor / Güven" satırları** ("Kültür Bakanlığı Belgeli Tesis"), mesafe, "'den başlayan · gecelik", "Haritada göster"; 547 sonuç | Uygulamada fiyat alarmı, kuponlar, sonuç yoksa alternatif rota, AI otel yorum özeti; AI çağrıların %30'unu karşılıyor (B) |
| Tatilsepeti | Otel, Paket, Tur, Uçak; en çok 4 oda, çocuk yaşları, "Sadece Müsait Oteller"; "İstanbul'a Yakın Oteller" teması; "Biz Sizi Arayalım" formu | Kiralık glamping detayı: en üstte konut izin belgesi ve ilan no; sekmeler Genel Bakış, Kurallar, Olanaklar, Konum, Müsaitlik Takvimi; "en az 2 gece"; iptal "Katı"; adres rezervasyona kadar gizli; "%40'ı şimdi, kalanı kapıda" | **Tassis**: rezervasyondan sonra WhatsApp ya da Telegram'dan kendiliğinden mesaj atan asistan (hava ve bavul önerisi, check-in bağlantısı, tur programı, dönüşte geri bildirim); tarihi yok |
| Obilet | "Nereden / Nereye", tarihte **"Bugün" ve "Yarın" kısayolları**, feribot sekmesi | "Varış noktasındaki otelleri listele" kutusu; 7/24 destek rozeti; çerezde pazarlama ve analitik izni ayrı | AI yok |
| Kampyeri.org | Tek alanlı arama; tür kutuları (Çadır, Karavan, Bungalov, Glamping, Tiny house); milli park listeleri | Fiyat birimi ("kişi başı / gece") ya da "fiyat bilgisi al"; rezervasyon telefon ya da WhatsApp ile; "Kamp alanını ara" onay penceresi | Uygulamada çevrimdışı harita ve push. **Belgelerimizde olmayan:** işletmeye kimlik bildirimi (KBS), kafe kasası, e-fatura ve web sitesi araçları sunuyor |
| Araçlo kamp haritası | OpenStreetMap verisi (ODbL); süzgeçler: ücret, çadır ya da karavan, tuvalet, su, duş | "Filtreler kesin eleme yapar" uyarısı (verisi olmayan yer elenir); görünüm başına en çok 500 nokta; yangın yasağı ve izinleri kontrol etme uyarısı | — |
| Biletinial, Biraz Tatil | — | Biraz Tatil: günübirlik tur, küçük kaporayla yer tutma | Biletinial: geçmiş alım ve görüntülemeye göre AI etkinlik önerisi (26.01.2026, B) |

Kaynaklar: etstur.com (Ü), enuygun.com (Ü), tatilsepeti.com ve tatilsepeti.com/dijitaltatilasistani (Ü), obilet.com (Ü), kampyeri.org/en (Ü), araclo.com/kamp-alanlari-haritasi (Ü), haberturk.com (B), ekonomigazetesi.com (B), paradergi.com.tr (B).

### Varsayım
- Okunan Türk OTA sayfalarının hiçbirinde hava, yol süresi ya da "his" ile arama yok. Bu, incelenen sayfalara dayanan bir çıkarım; bütün ürünler taranmadı.

### Öneri
- 3. bölümdeki ekran ekran kıyas, [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md) dosyasına girdi olur.

### Açık soru
- Kampyeri'nin işletme araçlarını (KBS, kasa) bize rakip mi, iş ortağı mı saymalıyız? Tesis sahibi paneli (PAZAR P10) kararıyla birlikte düşünülmeli.

---

## 3. Ekran ekran kıyas: bizim ekranlarımız ve en iyi örnekler

Sütunlar:
- **"Bizde"**: backend ve ekran durumu ayrı ayrı (ekran durumu [UYGULAMA_DENETIM_RAPORU.md](UYGULAMA_DENETIM_RAPORU.md)).
- **"Fark"**: dünya örneğinden alınacak ya da bizim aşacağımız nokta.

### Doğrulanmış (rakip tarafı) ve Öneri (fark sütunu)

| Bizim ekran | En iyi örnek | Onlarda ne var | Bizde | Fark |
|---|---|---|---|---|
| Ana sayfa ve Radar arama | Booking Smart Filter, Airbnb AI filtre, Obilet, Tripadvisor formu | Cümle → görünür süzgeç; "Bugün/Yarın"; kiminle, ilgi alanı | Backend var (RAD-01…09, AI-01); ekran yok | Cümle kutusu ve dört girdi aynı ekranda; çıkan süzgeçler düzeltilebilir etiket; "Bu hafta sonu" kısayolu |
| Sonuç listesi | Enuygun, Hipcamp, Araçlo, Wanderlog | Güven satırı, mesafe, harita ve liste, "kesin eleme" uyarısı | Backend var (sıralama, gevşetme önerisi); ekran yok | Her kartta "neden bu sırada" ve "o hafta sonu açık" kanıtı |
| Tesis detayı | Etstur, Tatilsepeti, Hipcamp, GetYourGuide | Belge en üstte, galeri, harita, kurallar, müsaitlik, iptal son tarihi, buluşma fotoğrafı | Backend var (iletişim, dış bağlantı, konum, hava, bildirim); ekran bunları göstermiyor (K-03) | Tarihli belge ve fiyat zaten farkımız; iletişim düğmesi ve hesaplanmış iptal son tarihi eklenmeli |
| Plan detayı | Ask Maps, Wanderlog, Vrbo Arrival | Numaralı pin, duraklar arası süre, varış kartı | Backend var (PLC-05, anlatım); ekran yok | Plan ve harita tek ekranda; çevrimdışı varış kartı |
| Davet sayfası | Partiful, Komoot, Hipcamp | İndirmesiz katılım, QR, tarih anketi | Backend var (GRP-02, GRP-03 misafir); ekran yok (`/j` 404, K-02) | Hesapsız katılım bizde de var; ilk ekranda tarih, yer ve kim geliyor görünmeli |
| Oylama ve karar | Google listeleri (emoji oy), Expedia Trip Planner, Partiful | Hafif oy, öneri ekleme, tarih seçilince katılımın otomatik güncellenmesi | Backend var (GRP-06…08, hatırlatma ve kapanış işleri); ekran yok | Expedia tek marka şartı koşuyor; bizde marka bağımsız ve karar kilidi var |
| Maliyet ve masraf | Splitwise, Tricount, Lambus | Birden fazla ödeyen, uygulamasız hesaplaşma, düzenleme geçmişi | Backend var (LED-01…05, tek ödeyen); ekran yok | Birden fazla ödeyen ve uygulamasız üyenin borcunu görmesi eksik |
| Bildirimler | Komoot, Partiful, Mindtrip, Tassis | Rota değişince bildirim, otomatik hatırlatma, hava ve aksaklık uyarısı | Backend var (NOT-01…03, hava uyarısı, oylama hatırlatma); ekran yok | Tassis benzeri yolculuk öncesi kendiliğinden mesajlar; İYS'ye uygun ayrım |
| Hesap ve izinler | Mindtrip, TripIt, Obilet | Düzeltilebilir tercih profili, AI etiketi ve kapatma anahtarı, ayrı çerez izinleri | Backend var (ACC-05…07, izinler); ekran yok | AI kullanımını ayrı bir izinle yönetme |
| Paylaşım kartı | Partiful, Viator | Tarih, kim geliyor | Kart var ama yalnız başlık (O-08) | Tarih, bölge, katılım ve oy durumu |
| Çevrimdışı ve güvenlik | AllTrails, Komoot, Hipcamp, Kampyeri | Çevrimdışı harita, sapma uyarısı, canlı konum, kapsama haritası | Yok (P9 planlı) | Türkiye için acil kart (112) ve kapsama bilgisi |

### Varsayım
- "Bizde" sütunundaki backend durumu `docs/43-openapi.yaml` ve [docs/53-uygulama-plani.md](docs/53-uygulama-plani.md) dosyalarına dayanıyor; her uç testli olarak işaretli.

### Açık soru
- Ekranların ilk sürümünde harita (RAD-10, Should) olacak mı? Dünya örneklerinin hemen hepsinde harita ve liste birlikte. Karar sahibin.

---

## 4. Formlar: az girdiyle sonuç

### Doğrulanmış

| Desen | Kimde | Nasıl |
|---|---|---|
| Cümleden süzgeç | Booking, Airbnb | Cümle yazılıyor, süzgeçler görünür hale geliyor ve tek tek kaldırılabiliyor |
| Hazır tarih kısayolu | Obilet | "Bugün" ve "Yarın" düğmeleri |
| Kiminle ve ilgi alanı | Tripadvisor | Dört alanlı kısa form |
| Görselden yer | Google Screenshots, Mindtrip, Layla | Ekran görüntüsünden yer çıkarılıyor; kullanıcı kaydetmeden önce onaylıyor |
| Linkten plan | Mindtrip, Wanderlog, Expedia Trip Matching | Reels ya da link yapıştırılıyor |
| Rezervasyon kanıtından plan | TripIt, Mindtrip, Gemini | E-posta iletme ya da gelen kutusu izni; TripIt'te Türkçe yok |
| Tek alan | Kampyeri | "Kamp alanı ya da şehir ara" |
| Varsayılan kişi ve oda | Etstur, Enuygun | "2 Kişi, 1 Oda" önceden dolu |

### Öneri
- Bizim için sıra: (1) cümle kutusu ve görünür süzgeç, (2) "Bu hafta sonu" kısayolu, (3) kayıtlı çıkış noktasının varsayılan gelmesi, (4) WhatsApp mesajı ya da ekran görüntüsünden plan öğesi.
- Türkçe rezervasyon e-postasını ve WhatsApp mesajını okuyan bir ayrıştırıcı rakiplerde yok (TripIt Türkçe desteklemiyor). Ayrıntı: [AKILLI_OZELLIKLER_VE_AI_ONERILERI.md](AKILLI_OZELLIKLER_VE_AI_ONERILERI.md).

### Varsayım
- Yok.

### Açık soru
- Ekran görüntüsü ve mesaj içeriği AI servisine gidecekse KVKK aktarım onayı gerekir **[HUKUK-UZMAN]**.

---

## 5. Güven ve şikâyetler: bağımsız kaynaklardan dersler

### Doğrulanmış

| Ürün | Puan ve kaynak | Öne çıkan şikâyet | Bizim için ders |
|---|---|---|---|
| Hipcamp | ProductReview 1,5 (50) | İadenin ev sahibine bağlı olması, yalnız bot destek | İptal koşulunu tesis sayfasında açık ve tarihli göster |
| AllTrails | Trustpilot (sayfa 6) | Fatura; GPX dışa aktarmanın ücretliye alınması | Ücretsiz özelliği sonradan ücretliye almama |
| Roadtrippers | Trustpilot 2,3 | Habersiz yenileme | Yenilemeden önce hatırlatma |
| Wanderlog | Trustpilot 2,0 (53) | Deneme sonrası ücret, iade reddi, iletilen e-postanın düşmemesi | Kart istemeyen deneme; e-posta ayrıştırmada hata görünür olsun |
| TripIt | Trustpilot 1,7 (47) | Yanlış tarih, hatalı uyarı, uyarısız yenileme | AI çıkarımı kaydetmeden önce gözden geçirtme |
| GetYourGuide | Trustpilot 3,8 (57.852) | — | Büyük örneklem; görece iyi |
| Partiful | TechCrunch 04.10.2025 | Fotoğraflarda konum bilgisinin silinmemesi | Yüklenen her görselde konum bilgisini sil (bizde medya hattı tasarlandı, admin yazılınca test edilmeli) |
| Ask Maps | Editör testi (hakemsiz) | 30 planın 22'sinde ciddi hata | Mevsimlik ve küçük tesiste tarihli doğrulama farkımız |
| Mindtrip | Afar testi | Tarih ve bütçe koşulu hataları | Koşulları yapılandırılmış girdiye çevirip motorda uygula; LLM'e bırakma (docs/42 ile uyumlu) |
| Layla | Affiliate bağlantılı inceleme | Plandan düşen rezervasyonlar | Plan öğesinin kaynağı ve son değişikliği görünür olsun |

### Öneri
- "Dürüst abonelik" ilkesi (ücretli üyelik K5 kararı gelirse): kart istemeyen deneme, yenilemeden 3 gün önce hatırlatma, tek dokunuşla iptal.

### Varsayım
- Küçük örneklemli Trustpilot puanları (50 yorumun altı) genel memnuniyeti temsil etmeyebilir; yalnız şikâyet türü için kullanıldı.

### Açık soru
- Yok.

---

## 6. Bizim farkımız (yalnız bu araştırmanın eklediği)

[PAZAR_ARASTIRMASI.md](PAZAR_ARASTIRMASI.md) §7.1'deki altı madde tekrar edilmedi: belge zorunluluğu, tarihli bilgi, tesis düzeyinde hava, komisyonsuz iletişim, konum mahremiyeti, güven altyapısı. Bu araştırmanın eklediği farklar:

### Doğrulanmış (rakip tarafı) ve Öneri (bizim fark)
1. **İncelenen ürünlerin hiçbirinde AI işlem kaydı, geri alma ve onaylayanın adı görülmedi.** En iyi örnek TripIt: AI etiketi ve kapatma anahtarı var. Grup planında AI'nın yaptığı her değişikliğin kim tarafından onaylandığını göstermek bizde tasarlanabilir.
2. **Türkçe rezervasyon kanıtı ayrıştırma yok.** TripIt beş dil destekliyor ve Türkçe aralarında değil.
3. **Grup kararını kapatan tek akış eksik.** Expedia tek marka şartı koşuyor; Vrbo'nun grup ödemesi "yakında". Bizde oylama, karar kilidi, kişi başı maliyet ve hesaplaşma backend'de birlikte var.
4. **Hava bozulunca B planını gruba oylatan akış görülmedi.** Uyarı veren çok; alternatifi oylatan yok.
5. **"Yalnız çağrılınca konuşan" grup asistanı.** Romie'deki "sohbeti dinleyen bot" kaygısına cevap olur.

### Varsayım
- Bu farklar rakiplerin bugünkü yayımlanmış özelliklerine göre. Ask Maps ve Booking'in hızına bakılırsa 6–12 ay içinde kapanabilirler (PAZAR §5.5 ile uyumlu).

### Açık soru
- Yok.

---

## 7. Mevcut belgelerle çelişki ve tekrar

### Doğrulanmış

| Konu | Mevcut belge | Bu araştırma | Öneri |
|---|---|---|---|
| Splitwise Itemize tarihi | PAZAR_ARASTIRMASI 16.10.2026; docs/20 14.10.2026 | Basın kaynağı 14.10.2026 (thepaypers.com) | PAZAR düzeltilmeli |
| Komoot ChatGPT uygulaması tarihi | Belgede 10.02.2026 | Tek bir bağımsız derlemede 18.02.2026 (borncity.com) | Doğrulanamadı; belge olduğu gibi kalsın |
| Tatilsepeti'nde tüketici AI asistanı | PAZAR §5.3 "bulunamadı" | Tassis var (tatilsepeti.com/dijitaltatilasistani); tarihi yok | PAZAR §5.3'e not düşülmeli |
| TCDD verisi | docs/10 §B5.2 "araştırılamadı" | Açık API yok; 1 Eylül 2026'dan beri "Boş Yer Takip" (haberturk.com, yeniasir.com.tr; B) | docs/10'a "açık API yok" yazılabilir |
| MCP dağıtımı (PAZAR P11) | Kendi MCP sunucusu ve sohbet uygulamaları planı | Skift'in 06.07.2026 testinde ChatGPT bağlı seyahat uygulamalarını sık sık devre dışı bıraktı | P11 önceliği bu riskle birlikte tartılmalı |
| Tekrar | PAZAR §5–6 fiyat ve iş modeli | Bu belgede yok | — |

### Varsayım
- Yok.

### Öneri
- Yukarıdaki düzeltmeler belgelerin sahibine (bu oturum) aittir; düzeltmeler ayrı bir belge işi olarak yapılabilir. Bu turda mevcut belgeler değiştirilmedi.

### Açık soru
- Yok.

---

## Kaynaklar

Hepsine erişim 18.12.2026.

**AI planlayıcılar ve büyük platformlar**
- https://blog.google/products-and-platforms/products/maps/ask-maps-holiday-travel-features-2026/ (Ü)
- https://blog.google/products-and-platforms/products/gemini/how-gemini-plans-trips/ (Ü)
- https://support.google.com/maps/answer/16278054 (Ü, AÖ)
- https://blog.google/products/maps/google-maps-updates-november-2023/ (Ü, AÖ)
- https://blog.google/products/search/summer-travel-tips-ai-overviews-hotel-price-tracking (Ü)
- https://www.mightytravels.com/2026/09/we-tested-30-ask-maps-2026-trip-plans-where-they-break/ (B, hakemsiz)
- https://mindtrip.ai/what-mindtrip-does (Ü)
- https://skift.com/2026/12/02/mindtrips-new-ai-agent-books-like-a-traveler-not-a-bot/ (B)
- https://www.afar.com/magazine/we-tested-ai-travel-planning-apps-here-are-the-3-that-actually-worked (B)
- https://apps.apple.com/app/id6758730467 (Layla, Ü)
- https://www.endlesstravelplans.com/guides/planning-tools/layla-ai-review (B, affiliate)
- https://apps.apple.com/us/app/wanderlog-travel-planner/id1476732439 (Ü)
- https://www.trustpilot.com/review/wanderlog.com (B)
- https://www.hospitalitynet.org/news/4135182.html (Expedia, Ü)
- https://ca.news.yahoo.com/planning-group-trip-headache-expedia-113017126.html (B)
- https://skift.com/2024/06/04/what-it-means-to-add-expedias-travel-assistant-romie-to-your-group-chat (B)
- https://www.hospitalitynet.org/news/4124415.html , https://www.hospitalitynet.org/news/4129287.html (Booking, Ü)
- https://news.airbnb.com/airbnb-2026-fall-update/ (Ü)
- https://techcrunch.com/2026/02/13/airbnb-says-a-third-of-its-customer-support-is-now-handled-by-ai-in-the-u-s-and-canada/ (B)
- https://tripadvisor.mediaroom.com/Tripadvisor-launches-AI-powered-travel-planning-product (Ü)
- https://www.tripit.com/web/blog/news-culture/automate-travel-plans-tripit-pro-apple-intelligence (Ü)
- https://help.tripit.com/en/support/solutions/articles/103000063327 (Ü)
- https://uk.trustpilot.com/review/www.tripit.com (B)

**Outdoor, grup ve aktivite**
- https://support.hipcamp.com/hc/en-us/articles/360024822272-What-are-my-cancellation-policy-options (Ü)
- https://support.hipcamp.com/hc/en-gb/articles/4403242376980-How-do-I-add-friends-to-a-trip (Ü)
- https://apps.apple.com/us/app/hipcamp-camping-rvs-cabins/id1440066037 (Ü)
- https://www.hipcamp.com/journal/company-news/free-data-coverage-maps (Ü)
- https://www.productreview.com.au/listings/hipcamp (B)
- https://www.alltrails.com/press/our-newest-tools-for-the-trail (Ü)
- https://www.alltrails.com/blog/what-goes-into-an-alltrails-trail-page (Ü)
- https://support.alltrails.com/hc/en-us/articles/37213407013908-Wrong-turn-alerts (Ü)
- https://support.alltrails.com/hc/en-us/articles/37212858771348-How-to-use-Live-Share (Ü)
- https://androidcentral.com/wearables/garmin/alltrails-now-charges-garmin-users-to-export-verified-hiking-routes (B)
- https://www.komoot.com/premium (Ü)
- https://newsroom.komoot.com/236064-komoot-launches-group-tours-for-easier-than-ever-social-adventures/ (Ü)
- https://borncity.com/news/komoot-liefert-100-updates-nach-radikaler-restrukturierung/ (B)
- https://campspace.com/en/faq/camper (Ü)
- https://roadtrippers.com/autopilot (Ü)
- https://au.trustpilot.com/review/www.roadtrippers.com (B)
- https://apps.apple.com/us/app/splitwise/id458023433 (Ü)
- https://thepaypers.com/payments/news/splitwise-launches-itemize-receipt-splitting-feature-in-the-us-and-uk (B)
- https://apps.apple.com/us/app/tricount-split-settle-bills/id349866256 (Ü)
- https://help.tricount.com/articles/add-bunq-payments-as-expenses (Ü)
- https://apps.apple.com/us/app/partiful-party-invite-maker/id1662982304 (Ü)
- https://techcrunch.com/2025/10/04/event-startup-partiful-wasnt-stripping-gps-locations-from-user-uploaded-photos/ (B)
- https://www.lambus.com/product , https://support.lambus.com/en/article/about-lambus-pro , https://lambus.com/ai-connector (Ü)
- https://getyourguide.supply/spring2026?lang=en (Ü)
- https://www.globenewswire.com/news-release/2026/04/22/3279001/0/en/GetYourGuide-Launches-AI-Powered-Features-to-Help-Travelers-Book-Tours-and-Activities-with-Confidence.html (Ü)
- https://www.trustpilot.com/review/getyourguide.com (B)
- https://skift.com/2026/07/06/chatgpt-apps-claude-connectors-travel-hands-on-test/ (B)

**Türkiye**
- https://www.etstur.com/ , https://www.etstur.com/Longosphere-Glamping (Ü)
- https://www.paradergi.com.tr/teknoloji/2026/02/13/turkiyeye-ozel-yandex-ai-tanitildi/amp (B)
- https://www.enuygun.com/otel/tema/bungalov-oteller/ (Ü)
- https://apps.apple.com/tr/app/enuygun-u%C3%A7ak-otel-otob%C3%BCs-ara%C3%A7/id669210250 (Ü)
- https://www.ekonomigazetesi.com/kose-yazisi/en-uygun-zeka-76876 (B)
- https://www.tatilsepeti.com/ , https://www.tatilsepeti.com/dijitaltatilasistani (Ü)
- https://www.tatilsepeti.com/sapanca-cayicinde-merkezi-konumda-ozel-havuzlu-konforlu-glamping-vl-45639 (Ü)
- https://www.obilet.com/ (Ü)
- https://www.kampyeri.org/en (Ü)
- https://www.araclo.com/kamp-alanlari-haritasi (Ü)
- https://www.haberturk.com/yapay-zeka-ile-etkinlik-kesfi-3856535-teknoloji (B)
- https://apps.apple.com/tr/app/biraz-tatil/id6751143092 (Ü)
- https://www.haberturk.com/ekonomi/trende-bos-yer-acilinca-bildirim-gelecek-3910798 (B)
