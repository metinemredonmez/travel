# 11 — Türkiye arzı: pilot bölgelerde satış kanalları

Tarih: 10 Aralık 2026 · Hazırlayan: Claude · Faz 0

> Aksi belirtilmedikçe bu dokümandaki tüm URL'lere **erişim: 10.12.2026**. "Yalnız arama özeti" notu olan kaynaklar açılamadı; yalnızca arama motoru özetinde görüldü ve **doğrulanmış sayılmaz**.

## Özet

- **Örneklem:** İki pilot bölgede 55 yerel işletme incelendi.
  - Sapanca–Kartepe'de 32 işletme: 17 Sapanca konaklama, 8 Kartepe konaklama ve 7 aktivite.
  - İğneada'da 23 işletme: 22 konaklama ve 1 aktivite.
  - Ayrıca İğneada'ya tur satan bölge dışı 3 acente var; bunlar ayrı analiz edildi.
- **Kanal dağılımı (n=55):**

| Sınıf | Sayı | Oran |
| --- | --- | --- |
| Çok kanallı (≥2 aracı kanal) | 27 | %49,1 |
| Doğrudan kanal + 1 aracı | 4 | %7,3 |
| Doğrudan kanal yok, tek aracı | 3 | %5,5 |
| Yalnız doğrudan kanal (IG, WhatsApp, telefon, kendi sitesi) | 12 | %21,8 |
| Satış yok (kamuya ait, ücretsiz alan) | 2 | %3,6 |
| Kanıt yetersiz | 7 | %12,7 |

- **Tür bazında tablo tamamen ayrışıyor:**
  - **Oteller, butik oteller ve pansiyonlar:** 16'nın 14'ü çok kanallı.
  - **Ticari glamping:** 3'ün 3'ü çok kanallı.
  - **Bungalovlar:** 18'in 10'u çok kanallı.
  - **Klasik kamp alanları:** 10'un hiçbiri çok kanallı değil.
  - **Aktivite operatörleri:** Kanıtı yeterli 6 operatörün 6'sı yalnız doğrudan kanaldan satıyor. 8 operatörün hiçbirinde çalışan online ödeme yok.
- **Tezin durumu: KISMEN DOĞRULANDI.**
  - Tez kamp, aktivite ve mikro bungalov (2–5 ünite) için büyük ölçüde doğru.
  - Oteller, orta ve büyük bungalov kompleksleri ve ticari glamping için yanlış. Bu tesisler 4–12 aracı kanalda listeleniyor.
- **Evren uyarısı:** Örneklem, web'de görünür işletmelere kayık. SAVİBU'da (Sapanca villa ve bungalov işletmecileri derneği) 682 bungalov listeleniyor. Etstur'un Sapanca bungalov sayfasında ise 92 sonuç var (§3.7). Bu yüzden bungalov ünitelerinin çoğunluğu için tez muhtemelen doğru (**Varsayım**).

---

## 0. Yöntem ve sınırlar

### Doğrulanmış

**Araştırma nasıl yürütüldü**
- Araştırma paralel üç alt ajanla ve ana oturumda yalnızca WebSearch ve WebFetch kullanılarak yapıldı. Alt ajanların kapsamı:
  - İğneada;
  - Sapanca konaklama;
  - Kartepe konaklama ile Sapanca/Kartepe aktivite.
- Scraping, form doldurma, giriş ve rezervasyon başlatma yapılmadı. Tarayıcı araçları kullanılmadı.

**İkinci kontrol**
- Ana oturum kritik iddiaları ikinci kez açıp kontrol etti: Göldibi, Happy Enjoy, Phalesia, Kartepe Köşkü, Kartepe Bungalov, Longosphere, Adagüli ve SAVİBU.
- Üç düzeltme çıktı:
  - **Göldibi'nin büyüklüğü:** Sitede "21 Ev & 12 Oda" yazıyor; alt ajan "12 ünite" raporlamıştı.
  - **Kartepe Bungalov'un motoru:** Widget içeriği ikinci kontrolde görülmedi; motor "D"ye çekildi.
  - **Phalesia'nın fiyat aralığı:** ₺6.000–7.000 olarak güncellendi.

**Kısıtlar**
- **Arama kotası:** Oturumun ortak WebSearch kotası (200 arama) iş ortasında doldu. Bu yüzden bazı işletmelerde OTA alan adlarıyla sınırlı ikinci arama turu yapılamadı. En çok etkilenenler İğneada kampları, Kartepe K4–K8 ve aktiviteler. Bu hücreler "D" bırakıldı, "B" yazılmadı.
- **Erişilemeyen kaynaklar:**
  - Instagram ve Google Maps / Google Hotels okunamadı ya da denenmedi. Instagram hücresi yalnızca işletmenin kendi sitesinde IG linki görüldüyse "E".
  - Booking.com tesis sayfaları WebFetch'te boş döndü. Booking hücreleri, arama sonuçlarında görülen tesis URL'lerine dayanıyor.
  - GetYourGuide, Viator ve Tripadvisor 403 verdi. Jollytur, Setur, Turna ve Tatilbudur'un bazı sayfaları da 403 verdi.
  - Hiçbir rezervasyon motorunda form gönderilmedi. Canlı müsaitlik yalnızca, tarih parametreli bir adres açıldığında motor yanıt verdiyse "E" sayıldı.

**Kodlar**

| Kod | Anlamı |
| --- | --- |
| E | Kanıtlı |
| B | Arandı, bulunamadı (yok demek değil) |
| D | Kontrol edilemedi |
| H | Yok (sitede görüldü) |
| — | Uygulanmaz |

**Kanal sınıfları**

| Sınıf | Tanım |
| --- | --- |
| **ÇK** | Çok kanallı: ≥2 aracı kanalda listeleniyor. Aracı kanal: OTA, Airbnb, obilet, Trip.com, yerel acente sitesi ya da talep formu alan dizin. Meta arama motorları (trivago, Kayak, Skyscanner, Google Hotels) ve rezervasyon almayan dizinler (kampyerleri, geziyoo, park4night) sayılmadı. Hotels.com, Expedia, Travelocity ve Orbitz tek kanal (Expedia Grubu) sayıldı. |
| **D+1** | Doğrudan kanal + 1 aracı |
| **TA** | Doğrudan kanal bulunamadı, tek aracı |
| **YD** | Yalnız doğrudan kanal (site, WhatsApp, telefon, IG), aracı bulunamadı |
| **SY** | Satış yok (kamuya ait, ücretsiz alan) |
| **KY** | Kanıt yetersiz (yalnız blog veya dizinde geçiyor) |

### Varsayım

- **Arama motoru ABD merkezli:** Global OTA kopyaları öne çıkıyor, yerel Türkçe sonuçlar daha az görünüyor olabilir. Bu, OTA'da olan tesisleri fazla temsil eder.
- **"B" hücreleri zayıf kanıt:** Çoğu, işletme adıyla yapılan 1–2 aramanın ilk ~10 sonucuna dayanıyor.
- **Anonim OTA ilanları:** Etstur ve Tatilsepeti'de tesis adını gizleyen "kiralık bungalov/villa" ilanları var. Bu yüzden küçük tesislerin OTA varlığı eksik sayılmış olabilir (bkz. §3.7).

### Öneri

- Sonuçları "Sapanca'daki tesislerin %X'i" diye genelleştirmeyin. Bu doküman bir **evren tahmini değil, örüntü taraması**.
- Bir sonraki turda örneklem bir çerçeve listeden rastgele çekilmeli: SAVİBU listesi ya da Kartepe Belediyesi rehberi.

### Açık soru

- Kota doldurulduğu için yapılamayan ikinci OTA turu tamamlanınca kamp ve aktivite satırlarındaki "D"ler ne kadar değişir?

---

## 1. Bölge profilleri

### 1.1 Sapanca–Kartepe (Sakarya / Kocaeli)

#### Doğrulanmış

| Konu | Bulgu | Kaynak (erişim: 10.12.2026) |
| --- | --- | --- |
| İstanbul'dan ulaşım | Sapanca'ya TEM üzerinden araçla yaklaşık 1,5 saat; Adapazarı yönüne otobüs ve tren seçenekleri var | [Gazete Oksijen, 20.07.2026](https://gazeteoksijen.com/seyahat/istanbula-yakin-hafta-sonu-kacis-rotalari-282977) |
| Kartepe Kayak Merkezi (Go Türkiye) | İstanbul'dan yaklaşık 1 saat 15 dk; 1.650 m; 4 lift (3 telesiyej, 1 teleski); sezon Aralık sonu – Şubat sonu; işletmeci adı yok | [goturkiye.com/skiing/kartepe](https://goturkiye.com/skiing/kartepe) |
| Kartepe Kayak Merkezi (Kartepe Belediyesi) | 14 doğal pist, 42 km; 3 telesiyej ve 2 teleski; kar Kasım ortası – Nisan sonu; tesisler yaklaşık 1.250 m, zirve 1.608 m. **Go Türkiye ile çelişiyor.** | [turizm.kartepe.bel.tr/idet/193/305/kayak](http://turizm.kartepe.bel.tr/idet/193/305/kayak) |
| Kayak merkezi dijital kanalı | Belediye rehberindeki kartepekayakmerkezi.com DNS'te çözülmüyor. Skipass'ın online satılıp satılmadığı doğrulanamadı. | [Belediye rehber kaydı](http://turizm.kartepe.bel.tr/ne-nerede-d/0/136/kartepe-kayak-merkezi.aspx) |
| Sapanca konaklama arzının ölçeği | SAVİBU'nun "İşletme Tipi" filtresinde 882 konaklama işletmesi var: 682 bungalov, 178 villa, 22 glamping | [savibu.org.tr](https://savibu.org.tr/) |
| Kartepe konaklama arzı | Belediye turizm rehberinin "Bungalov" kategorisinde 47 kayıt var | [turizm.kartepe.bel.tr bungalov listesi](http://turizm.kartepe.bel.tr/ne-nerede/8/ozel-kod) |
| Kamuya ait ve belediye kamp alanları | **Kırkpınar Sahili Kamp Alanı** (Sapanca Belediyesi): ücretsiz, araçla girişte belediyeden izin gerekiyor, şu an **kapalı** (sayfanın son güncellemesi 7.11.2026; kapanma notu tarihsiz). **Ormanya Kamp Alanı** (Kocaeli Büyükşehir; Kartepe, Uzuntarla): 23 karavan ve 42 çadır yeri; park4night'a göre rezervasyon yok, ilk gelen alır. Belediye rehberinin kamp listesinde ayrıca Seka Kamp Piknik Alanı, Kuzuyayla Tabiat Parkı ve Sisli Vadi Kamp Alanı var. | [melkeontheroad](https://melkeontheroad.com/kirkpinar-sahili-karavan-kamp-alani-sapanca-karavan-kamp-yerleri/), [Ormanya rehber kaydı](http://turizm.kartepe.bel.tr/ne-nerede-d/0/123/ormanya-kamp-alani.aspx), [park4night 194998](https://park4night.com/en/place/194998), [rehber kamp listesi](http://turizm.kartepe.bel.tr/ne-nerede/9/ozel-kod) |
| Kanıtla var olan aktiviteler | ATV/UTV, zipline, macera parkı ve at çiftliği (MaxFun, Maşukiye). Snowtubing, kayak okulu, paletli ATV ve reverse bungee (Sisli Vadi). At binme (Kartepe At Çiftliği). Paintball. Halatlı su kayağı / wakeboard (Kartepe Sukay / Botanic Wakepark, Sapanca Gölü). Tandem yamaç paraşütü (İstanbul merkezli bir operatör; belediyenin Suadiye Eğreltidüzü kalkış alanı hâlâ tamamlanıyor). Kayak. Seka Kamp'ta pedallı bot, kano ve kayık. | §2.4 kanıt listesi; [belediye yamaç paraşütü sayfası](http://turizm.kartepe.bel.tr/idet/200/310/yamac-parasutu); [enuygun Sapanca gezi rehberi](https://www.enuygun.com/bilgi/sapanca-da-gezilecek-yerler/) |
| Tesis türleri | Bungalov (çok sayıda ısıtmalı havuzlu, jakuzili ve A-frame "tiny house" konsepti), villa, glamping, butik otel ve konak, büyük resort oteller (Etstur listesinde ör. The Green Park, Ramada), özel karavan kampı, kamu kamp alanı | [Etstur Sapanca bungalov listesi](https://www.etstur.com/Sapanca-Bungalov-Otelleri), [blog.bungalow.com.tr ısıtmalı havuzlu bungalovlar](https://blog.bungalow.com.tr/en-iyiler/isitmali-havuzlu-bungalovlar/) |

#### Varsayım

- **Sezonsallık iki tepeli:** Kartepe'de kış (kayak, snowtubing), göl çevresinde yaz (su kayağı, kano). Sapanca bungalovları ısıtmalı havuz ve şömine konseptiyle yıl boyu satılıyor. Bu sezon kalıbı OTA ve blog içeriklerinden çıkarıldı; doluluk verisi bulunamadı.
- **Sapanca ilçesindeki aktivite operatörleri örneklenemedi** (arama kotası doldu). Göl çevresindeki ATV, at ve bisiklet işletmelerinin Kartepe'dekine benzer kanal davranışı gösterdiği varsayıldı.

#### Öneri

- Kayak merkezi verisi tek kaynağa dayandırılmamalı. Go Türkiye ve belediye pist ve lift sayılarında çelişiyor.
- MVP'de kayak merkezi "sezon açık mı" bilgisi elle doğrulanmalı.

#### Açık soru

- Kartepe Kayak Merkezi'nin işletmecisi kim? 2026–27 sezon tarihleri ne? Skipass online satılıyor mu?
- Kırkpınar kamp alanı ne zaman açılacak?

### 1.2 İğneada (Kırklareli, Demirköy)

#### Doğrulanmış

| Konu | Bulgu | Kaynak (erişim: 10.12.2026) |
| --- | --- | --- |
| İstanbul'dan ulaşım | Yaklaşık 225 km, yaklaşık 3 saat | [NTV, 11.06.2021](https://www.ntv.com.tr/seyahat/galeri-trakyanin-sakli-cenneti-igneada-ziyaretcilerini-bekliyor-ustelik-istanbula-3-saat-uzaklikta,61ub0oCDs0miqIQ96KALoQ) |
| | Yaklaşık 230 km, araçla 3–3,5 saat | [Gazete Oksijen, 20.07.2026](https://gazeteoksijen.com/seyahat/istanbula-yakin-hafta-sonu-kacis-rotalari-282977) |
| İğneada Longoz Ormanları Milli Parkı | 13.11.2007'de kuruldu; 3.155 ha; Doğa Koruma ve Milli Parklar (DKMP) idaresinde. Göller: Erikli 43 ha, Mert 266 ha, Hamam 19 ha, Pedina 10 ha, Saka 5 ha. | [Wikipedia](https://en.wikipedia.org/wiki/%C4%B0%C4%9Fneada_Floodplain_Forests_National_Park) |
| Milli parkta kamp | Parkta işletmeci yok, kamp alanında sosyal tesis yok. DKMP'nin ücret tarifesi var ama tutar bulunamadı; girişte ücret toplanmıyor. Mert Gölü'nün ilerisinde ücretsiz çadır alanı var. Rezervasyondan söz edilmiyor. | [dogadakiler.com](https://dogadakiler.com/Milli-Parklar/kirklareli-Milli-Parklar/igneada-longoz-ormanlari-milli-parki/) |
| Kamp noktaları | Mert, Hamam, Saka ve Pedina gölleri ile Bulanık Deresi kamp noktaları tesissiz olarak tarif ediliyor (Pedina girişinde küçük bir WC hariç) | [kampyerleri.org](https://www.kampyerleri.org/demirkoy-kamp-alanlari-igneada-kamp-alanlari/) |
| DKMP rezervasyon kanalı (genel) | "Korunan alanlardaki faaliyetler için rezervasyon işlemleri de yine Milli Parklar Uygulaması üzerinden yapılabiliyor" (26.03.2025). İğneada'nın uygulamada listelenip listelenmediği **doğrulanamadı**. | [tarimorman.gov.tr DKMP haber 390](https://www.tarimorman.gov.tr/DKMP/Haber/390/Korunan-Alanlar-Bayram-Tatiline-Hazir) |
| Kanıtla var olan aktiviteler | Mert Gölü'nde kano ve kuş gözlem kulesi, longozda yürüyüş ve kamp (NTV). Organize kano turu (İğneada Gezim). Longosphere'in kendi aktiviteleri: macera parkı, UTV, Unimog ve bisiklet safari, doğa yürüyüşü, yoga, mantar toplama, okçuluk. Palivor Çiftliği'nde "belirli dönemlerde" at binme. | [NTV](https://www.ntv.com.tr/seyahat/galeri-trakyanin-sakli-cenneti-igneada-ziyaretcilerini-bekliyor-ustelik-istanbula-3-saat-uzaklikta,61ub0oCDs0miqIQ96KALoQ), [igneadagezim.com](https://www.igneadagezim.com/post/igneada-mert-golu-ve-longoz-ormanlari-kano-turu), [longosphere.com](https://longosphere.com/), [geziyoo Palivor](https://geziyoo.co/listing/palivor-ciftligi/) |
| OTA'larda görünen arz | Booking şehir sayfası 6 tesis, Etstur 6, Otelz 2, Tatilsepeti 4 tesis listeliyor | [booking.com/city/tr/igneada](https://www.booking.com/city/tr/igneada.html), [etstur.com/Igneada-Otelleri](https://www.etstur.com/Igneada-Otelleri), [otelz.com/en/demirkoy-igneada](https://www.otelz.com/en/demirkoy-igneada), [tatilsepeti.com/igneada-otelleri](https://www.tatilsepeti.com/igneada-otelleri) |
| Bölge sınırı karışıklığı | "İğneada bungalov" listelerindeki birçok tesis Vize ve Kofçaz'da çıkıyor (ör. Balkaya Çiftliği, Dupnisa Bungalov) | [geziyoo Dupnisa](https://geziyoo.co/listing/dupnisa-bungalow-otel-ve-glamping/), [Expedia Balkaya](https://www.expedia.com/Vize-Hotels-Balkaya-Ciftligi.h83747572.Hotel-Information) |

#### Varsayım

- **Güçlü yaz sezonu:** Yakamoz Pansiyon yalnızca yazın açık, kano etkinlik sayfası Temmuz tarihli. Kışın arz daralıyor gibi görünüyor, ama Longosphere Aralık indirimi duyurduğu için kışın da açık.
- **Yerel aktivite arzı ince:** Aktiviteler büyük ölçüde konaklama tesislerine gömülü (Longosphere, Palivor) ya da bölge dışı acentelerin paketlerinde satılıyor. Bağımsız yerel operatör olarak yalnızca bir işletme (İğneada Gezim) bulundu.
- **Yalnız arama özetinden, doğrulanmadı:**
  - Kanoda 15 Nisan – 30 Haziran arası kuş üreme yasağı ([Cumhuriyet](https://www.cumhuriyet.com.tr/yazarlar/nilay-kucuk/istanbulun-yanibasinda-huzur-ve-macera-bir-arada-2105424)).
  - Orman içinde kamp yasağı ([ekşi sözlük](https://eksisozluk.com/igneada-longoz-ormanlari-milli-parki--1916981), [tozlupusula](https://tozlupusula.com/igneada-longoz-ormanlari/)). Bu, dogadakiler'in "ücretsiz çadır alanı" ifadesiyle çelişiyor.

#### Öneri

- İğneada'da Weekend Radar verisinin omurgası konaklama olmalı. Aktivite bilgisi tesislerin kendi programlarından ve kamuya açık alanlardan (göl, kule, parkur) elle derlenmeli.
- Kano yasağı ve kamp kuralları, DKMP Kırklareli Şube'den resmi olarak teyit edilmeden üründe gösterilmemeli.

#### Açık soru

- Milli parkta kamp resmen serbest mi, ücretli mi? Milli Parklar Uygulaması'nda İğneada için rezervasyon var mı?
- Kano yasağının resmi dayanağı ne?

---

## 2. Kanal örneklemi

### 2.1 Örneklem yöntemi

#### Doğrulanmış

**Keşif kaynakları ve kayıt**
- İşletmeler dört tür keşif kaynağından seçildi ve her satıra kaynağı yazıldı:
  - OTA liste sayfaları: Booking, Etstur, Otelz, enuygun, neredekal;
  - blog, haber ve dizin listeleri;
  - kendi sitesiyle çıkan organik arama sonuçları;
  - Kartepe Belediyesi turizm rehberi.

**Örneklem dışı bırakılanlar**

| İşletme | Neden |
| --- | --- |
| Saklıkent Beylerbeyi Çiftliği | Bir blog İğneada altında, başka bir blog Arifiye'de gösteriyor; konum çelişkili |
| CaravanLife Sapanca | İlçesi Serdivan görünüyor |
| Gölbaşı Kamp | Maşukiye'de; kontrol edilmedi |
| Balkaya Çiftliği, Köyevi Butik, Nefes Mekan | Vize'de |
| Dupnisa Bungalov | Kofçaz'da |
| Longoz Çiftliği Kamp Bungalov | Longosphere ile aynı işletme olabilir; çift saymamak için ayrı satır açılmadı |
| Villa Saraylı | Tek villa |
| Koru Kamp | Doğrulanamadı |

**Keşif kaynağı sonucu belirliyor (Sapanca alt örneklemi)**

| Keşif kaynağı | İşletme | Çok kanallı |
| --- | --- | --- |
| OTA listesi | 6 | 6 |
| Blog/haber | 6 | 3 |
| Organik arama | 5 | 2 |

#### Varsayım

- **Hayatta kalan yanlılığı:** Yalnız Instagram veya WhatsApp'tan satan, hiç web izi olmayan işletmeler örneklemde yok. Tek kanal oranı gerçekte daha yüksek olabilir.
- **Blogların bir kısmı OTA'ya bağlı:** enuygun bilgi ve blog.bungalow.com.tr gibi bloglar blog grubunu çok kanala doğru kaydırıyor.

#### Öneri

- §0'daki "çerçeve listeden rastgele örneklem" önerisi uygulanmalı.

#### Açık soru

- SAVİBU'nun 882 ilanından rastgele 30'luk bir örneklemde OTA varlığı oranı ne çıkar?

### 2.2 Sapanca konaklama (S1–S17)

Sütun kısaltmaları:
- **Motor:** online rezervasyon motoru.
- **Canlı:** canlı müsaitlik.
- **Sağl.:** motor sağlayıcısı.
- **G.Hot.:** Google Hotels.
- **Fiyat:** tarih seçmeden fiyat görünür mü.
- **Sınıf:** §0'daki kanal sınıfı; parantez içi sayı aracı kanal sayısı.

| ID | Ad | Tür | Konum | Keşif | Kendi site | Motor | Canlı | Sağl. | WA/Tel | IG | Booking | Airbnb | Etstur | Otelz | Tatilsepeti | Tatilbudur | Jolly | Hotels/Exp. | Agoda | G.Hot. | Diğer aracı | Fiyat | Sınıf |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | Sapanca Meşelik Park Bungalow | Bungalov (orta ölçek) | Yanık | OTA (Etstur) | sapancameselikpark.com.tr (JS; okunamadı) | E | E | Reseliva | D | B | E | B | E | E | B | B | B | B | B | D | Odamax, Turna | Site D; Etstur SSS'de statik metin | ÇK (5) |
| S2 | Maya Sapanca Bungalow | Bungalov (OTA ilanına göre 5 ünite) | Kurtköy Yavuzselim | OTA (Booking) | B | B | — | — | B | B | E | B | B | B | B | E | E | B | B | D | obilet | D | ÇK (4) |
| S3 | Happy Enjoy Bungalow | Küçük bungalov | Memnuniye | OTA (Booking) | happyenjoybungalow.com | D | D | HotelRunner (site altyapısı) | Tel | E | E | B | E | E | E | E | E | E | B | D | Setur, obilet, guestreservations | H | ÇK (10) |
| S4 | Phalesia Glamping | Glamping | Şükriye | OTA (Hotels/Expedia) | phalesiasapanca.com | E (kendi motoru) | E | Özel yazılım | WA | E | E (bir sayfada "rezervasyon almıyor") | B | B | E | B | B | B | E | B | D | obilet, bungalow.com.tr | **Evet** (gecelik ₺6.000–7.000) | ÇK (5) |
| S5 | Atlı Köşk | Butik otel + villa | Kırkpınar (kaynaklar çelişkili) | OTA (neredekal) | B | B | — | — | Tel (IG bio) | E | E (2 ilan) | B | B | E | B | B | B | B | B | D | Trip.com, tatildenince | D | ÇK (4) |
| S6 | Şenler Butik Otel | Butik otel | Göl kıyısı | OTA (enuygun) | senlerbutikotel.com (JS) | D | D | D | D | D | E | B | E | B | E | E | E | E | B | D | enuygun | D | ÇK (7) |
| S7 | Sapanca Göldibi Suit Bungalov | Bungalov kompleksi (sitede "21 Ev & 12 Oda") | Rüstempaşa | Blog/haber (Milliyet) | goldibisuitbungalov.com.tr | E | D | HotelRunner | WA widget + Tel | E | E | B | E | E | E | B | E | E | E | D | enuygun, Setur, Turna, Odamax, ucuzabilet | H | ÇK (12) |
| S8 | Kırkpınar Sahili Kamp Alanı | Kamp (belediye, ücretsiz) | Kırkpınar | Blog | — | H | H | — | Tel (izin için) | B | B | B | B | B | B | B | B | B | B | — | — (yalnız dizinler) | Ücretsiz; şu an kapalı | SY |
| S9 | Onyx Camping Sapanca | Özel karavan kampı | Yanık | Blog (enuygun) + park4night | onyxcaravan.com alt sayfası | H (buton telefon linki) | H | — | Tel | E | B | B | B | B | B | B | B | B | B | D | — | H | YD |
| S10 | Hypnos Sapanca Glamping & Spa | Glamping | İstanbuldere Cd. | Blog (bungalow.com.tr) | hypnosapanca.com (alan adı çözülmedi) | D | D | — | D | D | E | B | B | E | B | B | E | E | B | D | Trip.com, Odamax, Setur, obilet | D | ÇK (8) |
| S11 | Kartal Vadisi Dağ Evleri | Dağ evi (küçük) | Memnuniye / Merkezköyler (çelişkili) | Blog (yegez) | kartalvadisidagevleri.com (çözülmedi) | D | D | — | D | D | B | B | B | E | B | B | B | B | B | D | Trip.com | D | ÇK (2, zayıf) |
| S12 | Oksijen Bungalov | Küçük bungalov | Şükriye / Fevziye (çelişkili) | Blog (bungalow.com.tr) | oksijenbungalov.com (boş döndü) | D | D | — | WA (SAVİBU ilanında) | B | B | B | B | B | E (zayıf) | E | E | B | B | D | sapancaotelleri.com.tr (yerel acente), Turna, Tatil Dükkanı | Acente: tarih gerekli | ÇK (6) |
| S13 | Majalis Bungalov (Airbnb'de "Juno") | Küçük bungalov | Kurtköy Yavuzselim | Organik | majalisbungalov.com | H (WhatsApp şablonu) | H | — | WA (birincil) | E | B | E | B | B | B | B | B | B | B | D | — | H | D+1 |
| S14 | Adagüli Bungalov | Mikro bungalov (2 A-frame) | Sapanca | Organik | adagulibungalov.com | H (tarih paneli WA'ya açılıyor) | H | — | WA (birincil) | E | B | B | B | B | B | B | B | B | B | D | — ("SAVİBU üyesi", "aracısız iletişim") | H ("fiyat WA'dan") | YD |
| S15 | Labella Bungalov | Küçük bungalov (5 A-frame) | Memnuniye | Organik | labellabungalov.com | H (form WA'ya açılıyor) | H | — | WA (birincil) | E | B | B | B | B | B | B | B | B | B | D | — (rehber portalı tesise yönlendiriyor) | H | YD |
| S16 | Sapanca View Otel | Küçük otel (Etstur'a göre 10 oda) | Göl Mah. | Organik | sapancaviewotel.com (Wix) | E (rezervasyon alt alan adı) | D | D (marka görünmüyor) | Tel | E | E | D | E | E | B | E | E | B | E | D | Trip.com | H | ÇK (7) |
| S17 | Dilek Konağı | Butik otel / konak | Mahmudiye | Organik | dilekkonagi.com | H | H | — | WA (wa.me) | E | E | B | E | B | B | B | B | E | B | D | Trip.com, obilet | H | ÇK (5) |

### 2.3 Kartepe konaklama (K1–K8)

| ID | Ad | Tür | Konum | Keşif | Kendi site | Motor | Canlı | Sağl. | WA/Tel | IG | Booking | Airbnb | Etstur | Otelz | Tatilsepeti | Tatilbudur | Jolly | Hotels/Exp. | Agoda | G.Hot. | Diğer aracı | Fiyat | Sınıf |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| K1 | Kartepe Köşkü | Butik otel | Maşukiye | Arama + OTA | kartepekosku.com.tr | E | E (tarihe göre "uygun oda yok / tükendi") | Reseliva | Tel (WA yalnız SSS metninde) | E | E | D | E | E | E | E | E | E | D | E | Trip.com, Setur, enuygun, obilet, ucuzabilet | Site H; Reseliva'da tarihli URL ile evet | ÇK (12) |
| K2 | Kartepe Bungalov Villas | Taş villa/bungalov (7 villa) | Derbent | Arama → kendi sitesi | kartepebungalov.com.tr | D (widget alanı var, içerik doğrulanamadı) | D | Özel geliştirme (3. taraf marka yok) | WA (wa.me) + Tel | E | E | E | E | E | E | E | E | D | D | D | ucuzabilet; sitede "yetkili acenteler" logoları | H | ÇK (8) |
| K3 | TD Kartepe Villa Bungalov | Villa bungalov | Derbent | Organik | tdkartepe.com, kartepedetatil.com | H | H | — | WA (kartepedetatil.com; tdkartepe'de link boş) | E | D | E | D | D | D | D | D | D | D | D | — | H | D+1 |
| K4 | Maşukiye Otel | Küçük otel | Maşukiye | Organik + Otelz | masukiyeotel.com | H (buton iletişim sayfasına gidiyor) | H | — | Tel / e-posta | E | D | D | D | E | D | D | D | E (Expedia UK) | D | E | — | H | ÇK (2, zayıf) |
| K5 | Tree Bungalov Maşukiye | Bungalov / tiny house (4 ünite) | Maşukiye | OTA | B | B | — | — | D | D | D | D | E | D | D | D | D | E | D | D | Trip.com, obilet | D | ÇK (4); kendi kanalı bulunamadı |
| K6 | Tumba Sisli Vadi | Çelik bungalov | Maşukiye, dağ yolu | Belediye rehberi | tumbasislivadi.com | H (iletişim formu) | H | — | Form / Tel | E | D | D | D | D | D | D | D | D | D | D | — | H ("2026-27 fiyatlar" sayfasında tutar yok) | YD (OTA kontrolü eksik) |
| K7 | Alağözler Camping & Konaklama | Kamp + ahşap ev | Maşukiye | Belediye rehberi | B | B | — | — | D | D | D | D | D | D | D | D | D | D | D | D | — | D | KY |
| K8 | Ormanya Kamp Alanı | Kamu kamp alanı (23 karavan + 42 çadır) | Uzuntarla | Rehber + park4night | ormanya.com (Kocaeli Büyükşehir park sitesi) | H | H (ilk gelen alır) | — | H | E (parkın genel hesabı) | — | — | — | — | — | — | — | — | — | — | — | Kullanıcı beyanına göre ücretsiz | SY |

### 2.4 Sapanca–Kartepe aktivite (A1–A8)

Tüm satırlarda ortak durum:
- **GetYourGuide, Viator ve Tripadvisor:** D (üçü de 403 verdi).
- **Airbnb Experiences:** B. Sapanca ve Kartepe aramalarında yalnızca outdoor olmayan 2 deneyim çıktı (yemek ve seramik).
- **Bilet ve fırsat siteleri, tur acentesi paketleri:** D (kota doldu).

| ID | Ad | Aktivite | Konum | Keşif | Kendi site | Online rez./ödeme | WA/Tel | IG | Fiyat görünür | Sınıf |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | MaxFun | ATV/UTV, zipline, paraşüt tepesi, macera parkı, at çiftliği | Maşukiye (Güzelbahçe mesire alanı) | Belediye rehberi | maxfun.com.tr | H ("Online Satış" linki boş) | WA | E | H | YD |
| A2 | Sisli Vadi | Snowtubing, kayak okulu, paletli ATV, reverse bungee | Kartepe dağ yolu 12. km | Belediye rehberi | kartepesislivadi.com | H | Tel | E | **Evet** (snowtubing kişi başı saatlik 700 TL) | YD |
| A3 | Kartepe At Çiftliği | At binme, binicilik dersi, pony | Acısu | Belediye rehberi | B (alan adı çözülmüyor) | B | D | E (rehberden link) | D | YD (yalnız IG) |
| A4 | Kartepe Paintball | Paintball | Maşukiye | Belediye rehberi | kartepepaintball.com | H | İletişim sayfası | E | H (menüde "Fiyatlar" var, tutar yok) | YD |
| A5 | Kartepe Sukay Park / Botanic Wakepark | Halatlı su kayağı / wakeboard | Maşukiye, Seka Kampı Cd. | Belediye rehberi | kartepesukay.com | H (geri arama formu) | WA | E | H | YD |
| A6 | İstanbul Yamaç Paraşütü | Tandem yamaç paraşütü (Kartepe uçuş bölgesi) | İstanbul merkezli | Belediye rehberi | istanbulyamacparasutu.com (boş döndü) | D | D | D | D | KY |
| A7 | Kartepe Kayak Merkezi | Kayak | Kartepe | Rehber + Go Türkiye | kartepekayakmerkezi.com (DNS çözülmüyor) | D | D | D | D | KY |
| A8 | Saklıkent Beylerbeyi Çiftliği | At binme, çadır, karavan | Arifiye | yolcu360 blogu | B | B | D | D | Blogda var | **Örneklem dışı** (Arifiye) |

### 2.5 İğneada konaklama (I1–I23; I8 örneklem dışı)

| ID | Ad | Tür | Konum | Keşif | Kendi site | Motor | Canlı | Sağl. | WA/Tel | IG | Booking | Airbnb | Etstur | Otelz | Tatilsepeti | Tatilbudur | Jolly | Hotels/Exp. | Agoda | G.Hot. | Diğer aracı | Fiyat | Sınıf |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| I1 | Longosphere Glamping | Glamping + bungalov + çadır kamp; kendi aktiviteleri | İğneada | OTA + blog | longosphere.com | E | D | ElektraWeb (elektrabulut.com) | WA (wa.me) + Tel | E | E | B | E | E | E | D | E | E | E (affiliate link) | D | Trip.com, Obilet | Site H; Obilet SSS | ÇK (9) |
| I2 | Bay Edi Çadır Kampı | Özel çadır/karavan kampı | Limanköy–İğneada yolu | Blog/dizin | B | B | — | — | D | D | D | D | D | D | D | D | D | D | D | D | — | H | KY |
| I3 | İğneada Kamp – Çadır ve Karavan Kamp Alanı | Kamp | Beğendik | Dizin (geziyoo) | B | B | — | — | Tel | D | D | D | D | D | D | D | D | D | D | D | — | H | YD (OTA kontrolü eksik) |
| I4 | Enver Kara Mesire ve Kamp Alanı | Mesire + kamp (işletmeci türü belirsiz) | Hamdibey, İğneada yolu | Dizin | B | B | — | — | Tel | D | D | D | D | D | D | D | D | D | D | D | — | Dizinde (geziyoo) | YD (OTA kontrolü eksik) |
| I5 | Candaş Kamp | Kamp + 2 bungalov + oba çadır | Üçdereler, Demirköy | Dizin | B | B (bungalovev.co talep formu) | — | — | Tel | D | D | D | D | D | D | D | D | D | D | D | bungalovev.co (talep formu) | Gösterge fiyat ("kesin fiyatı işletme bildirir") | D+1 |
| I6 | Aylak Meşe Kamp Alanı | Kamp | İğneada'ya araçla 15–20 dk | Blog | B | B | — | — | D | D | D | D | D | D | D | D | D | D | D | D | — | D | KY |
| I7 | Çapulcu Mehmet Dede Çadır ve Piknik Alanı | Özel ücretli çadır/piknik alanı | Limanköy yolu | Blog (dogadakiler) | B | B | — | — | D | D | D | D | D | D | D | D | D | D | D | D | — | D | KY |
| I9 | Kasabba İğneada | Bungalov + butik oda + kamp/karavan | Demirköy, longoz yakını | Organik + OTA | kasabaigneada.com | H | H | — | Tel | E | E | B | B | B | B | B | B | E | B | D | Trip.com, Turna, bungalovev.co | Site H | ÇK (5) |
| I10 | Palivor Çiftliği (Şanslı Geyik Kulübü) | 10 çiftlik evi, dönemsel at binme | Avcılar köyü | Blog/dizin | palivor.com | H (rezervasyon butonu wa.me'ye gidiyor) | H | — | WA | E | D | D | D | E | D | E | E | D | D | D | Obilet, Ostrovok | Site H | ÇK (5) |
| I11 | İğneada Bungalov Beğendik | Bungalov | Beğendik | Dizin | B | B (bungalovev.co talebi) | — | — | B | D | D | D | D | D | D | D | D | D | D | D | bungalovev.co | Dizinde | TA |
| I12 | İğneada Masal Ev | Bungalov / tiny house | İğneada Burnu | Dizin (kampyerleri) | B | B | — | — | D | D | D | D | D | D | D | D | D | D | D | D | — | D | KY |
| I13 | İnemare Hotel | Butik otel | Deniz Mah. | OTA | inemarehotel.com | E (rezervasyon.cfm) | D | Kendi alan adı (marka görünmüyor) | H | B | E | B | E | E | E | E | E | E | E (affiliate link) | D | Trip.com, Setur, Enuygun, Ucuzabilet | Tarih gerekir | ÇK (12) |
| I14 | Longoz Hotel | Otel | Sahil Cd. | OTA | B | B | — | — | D | D | E | B | E | E | E | E | B | E | E | D | Trip.com, Obilet, Traveloka | Etstur liste sayfasında | ÇK (10); kendi kanalı bulunamadı |
| I15 | İğneada Resort Hotel & SPA | Resort otel | Sahil Cd. | OTA | igneadaresort.com | E | D | HotelRunner | D | D | E | B | E | E | E | D | E | E | D | D | Trip.com, Obilet, Ucuzabilet, HRS | D | ÇK (10) |
| I16 | Hotel Rezve | Küçük otel | Beğendik | OTA | B | B | — | — | D | B | E | B | E | E | E | E | B | E | B | D | Trip.com, Obilet, Setur, Ucuzabilet | D | ÇK (10) |
| I17 | Meltem Hotel | Otel | Sahil Cd. | OTA | B | B | — | — | D | D | E (bir sayfada "rezervasyon almıyor") | B | B | E | B | B | E | E | D | D | Trip.com, Setur | D | ÇK (6) |
| I18 | Nayu İğneada | Butik resort | Hurşitağa Cd. | OTA + blog | nayuigneada.com | E | D | ElektraWeb (rezervasyonal.com) | H | E | E (bir sayfada "rezervasyon almıyor") | B | B | E | E | E | B | E | E (affiliate link) | D | Trip.com | D | ÇK (7) |
| I19 | İğneada Parlak Resort Hotel | Otel | Deniz Mah. | Blog | B | B | — | — | D | D | D | D | D | D | E | D | D | E | D | D | Trip.com, Obilet; paket turda | D | ÇK (4) |
| I20 | İğneada Nur Otel | Küçük otel / pansiyon | İğneada | Blog | B | B | — | — | D | D | B | B | B | E | B | B | B | B | B | D | Ostrovok | D | ÇK (2, zayıf) |
| I21 | İğneada Yakamoz Aile Pansiyonu | Pansiyon / apart (yalnız yaz) | Merkez | Dizin (igneada.net) | apartyakamoz.com | H | H | — | WA (oda bazlı) + Tel | E | D | E | D | D | D | D | D | D | D | D | — | H ("fiyat için iletişim") | D+1 |
| I22 | Koç Otel İğneada | Küçük otel | Limanköy'e yaklaşık 5 km | OTA (Expedia) | D | D | — | — | D | D | D | D | D | D | D | D | D | E | D | D | — | D | TA (diğer kanallar kontrol edilemedi) |
| I23 | İğneada Stone House | Kiralık taş ev (4 adet 1+1) | Limanköy | OTA (Airbnb) | D | D | — | — | D | D | D | E | D | D | D | D | D | D | D | D | — | D | TA |

### 2.6 İğneada aktivite ve bölge dışı satıcılar (I24–I27)

| ID | Ad | Aktivite | Merkez | Kendi site | Online rez./ödeme | WA/Tel | GYG / Viator / Airbnb Exp. | Fiyat | Sınıf |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| I24 | İğneada Gezim (acente belgeli yerel şirket) | Mert Gölü / longoz kano turu; kamp, yürüyüş, şelale turları | İğneada | igneadagezim.com (Wix) | H (etkinlik sayfasında "Biletler satışta değil") | Tel | B / B / B | H | YD (yerel) |
| I25 | Keşfet101 (TÜRSAB belgeli acente) | İstanbul çıkışlı günübirlik longoz/Dupnisa turu, kano | İstanbul | kesfet101.com | H (kayıt formu) | D | D | Evet | Bölge dışı satıcı |
| I26 | Kaze Turizm, Kadost pazaryerinde | 4 günlük İğneada paketi: trekking, 4x4 jeep, at, ATV; kano ekstra | Nevşehir | kadost.com | **E** (online kart/EFT) | D | D | Evet | Bölge dışı satıcı |
| I27 | Inka Macera Tur | Ankara çıkışlı İğneada–Kıyıköy–Beğendik turu (Temmuz 2024); kano ve ATV ekstra | Ankara | inkamaceratur.com | H (bilgi için telefon) | Tel | D | H | Bölge dışı satıcı |

### 2.7 Kanıt URL'leri (tümü erişim: 10.12.2026)

#### Sapanca

**S1. Meşelik Park**
- Etstur: https://www.etstur.com/Sapanca-Meselik-Park-Bungalow
- Booking: https://www.booking.com/hotel/tr/meselik-park-bungalov.html
- Otelz: https://www.otelz.com/hotel/meselik-park-bungalov
- Reseliva: https://www.reseliva.com/booknow/meselik-park-bungalow/
- Kendi site: https://www.sapancameselikpark.com.tr/
- Diğer: https://www.odamax.com/meselik-park-bungalow-313160 , https://www.turna.com/otel/sapanca-meselik-park-bungalow

**S2. Maya Sapanca**
- Booking: https://www.booking.com/hotel/tr/maya-sapanca-bungalow.html
- Tatilbudur: https://www.tatilbudur.com/maya-sapanca
- Jolly: https://www.jollytur.com/maya-sapanca
- obilet: https://www.obilet.com/en/hotel/maya-sapanca

**S3. Happy Enjoy**
- Kendi site ("Powered by HotelRunner"): https://www.happyenjoybungalow.com/en-US
- Booking: https://www.booking.com/hotel/tr/happy-enjoy-bungalow.html
- Etstur: https://www.etstur.com/Happy-Enjoy-Bungalow
- Otelz: https://www.otelz.com/en/hotel/happy-enjoy-bungalow
- Jolly: https://www.jollytur.com/happy-enjoy-bungalov
- Tatilbudur: https://www.tatilbudur.com/happy-enjoy-bungalow
- Tatilsepeti: https://www.tatilsepeti.com/happy-enjoy-bungalow
- Hotels.com: https://au.hotels.com/ho3583523648
- Diğer: https://www.setur.com.tr/happy-enjoy-bungalow , https://www.obilet.com/en/hotel/happy-enjoy-bungalow , https://www.guestreservations.com/happy-enjoy-bungalow/booking

**S4. Phalesia**
- Kendi motoru: https://www.phalesiasapanca.com/Reservation
- Booking: https://www.booking.com/hotel/tr/phalesia-glamping-otel.html
- Otelz: https://www.otelz.com/en/hotel/phalesia-glamping-hotel
- Hotels.com: https://www.hotels.com/ho3270993152/phalesia-glamping-sapanca-sapanca-turkiye/
- Expedia: https://www.expedia.com/Sapanca-Hotels-Phalesia-Glamping-Sapanca.h102187286.Hotel-Information
- Diğer: https://www.obilet.com/en/hotel/phalesia-glamping-hotel , https://www.bungalow.com.tr/en/glamping/phalesia-glamping

**S5. Atlı Köşk** (üç ilanın aynı işletme olduğu orta güvenle söylenebilir)
- neredekal: https://neredekal.com/sapanca-atli-kosk-butik-otel-fiyatlari/
- Otelz: https://www.otelz.com/hotel/atli-kosk-butik-otel
- Booking: https://www.booking.com/hotel/tr/sapanca-atli-kosk-villa.html
- Trip.com: https://tr.trip.com/hotels/sapanca-hotel-detail-10132106/sapanca-atl-kk-konaklama/
- IG: https://www.instagram.com/atlikoskvilla/

**S6. Şenler**
- enuygun: https://www.enuygun.com/otel/senler-butik-otel-332406/
- Etstur: https://www.etstur.com/Senler-Butik-Otel
- Tatilbudur: https://www.tatilbudur.com/senler-butik-otel
- Jolly: https://www.jollytur.com/senler-butik-otel
- Tatilsepeti: https://www.tatilsepeti.com/senler-butik-otel
- Expedia: https://www.expedia.com/Sapanca-Hotels-Senler-Butik-Otel.h21356753.Hotel-Information
- Booking: https://www.booking.com/hotel/tr/aenler-butadegk-otel.en-gb.html

**S7. Göldibi**
- Kendi site: https://goldibisuitbungalov.com.tr/
- HotelRunner motoru: https://goldibi-suit-bungalov.hotelrunner.com/bv3/
- Etstur: https://www.etstur.com/Sapanca-Goldibi-Suit-Bungalov
- enuygun: https://www.enuygun.com/otel/sapanca-goldibi-suit-bungalov-1199892/
- Booking: https://www.booking.com/hotel/tr/sapanca-goldibi-suit-bungalov.html
- Tatilsepeti: https://www.tatilsepeti.com/sapanca-goldibi-suit-bungalov
- Otelz: https://www.otelz.com/hotel/sapanca-goldibi-suit-bungalov
- Agoda: https://www.agoda.com/en-ca/goldibi-suit-bungalov/hotel/sapanca-tr.html
- Hotels.com: https://es.hotels.com/ho3447822912
- Jolly: https://www.jollytur.com/sapanca-goldibi-suit-bungalov
- Diğer: https://www.setur.com.tr/goldibi-suit-bungalov , https://www.odamax.com/sapanca-goldibi-suit-bungalov-314730

**S8. Kırkpınar Sahili**
- https://melkeontheroad.com/kirkpinar-sahili-karavan-kamp-alani-sapanca-karavan-kamp-yerleri/
- https://yegez.com.tr/sapanca-kamp-alanlari/

**S9. Onyx Camping**
- https://onyxcaravan.com/marka/onyx-camping-sakarya
- https://park4night.com/en/place/540440
- https://www.enuygun.com/bilgi/sapanca-nin-en-guzel-kamp-alanlari/

**S10. Hypnos**
- Booking: https://www.booking.com/hotel/tr/hypnosapanca-glamping-spa.html
- Otelz: https://www.otelz.com/en/hotel/hypnos-sapanca-glamping-spa
- Hotels.com: https://www.hotels.com/ho3243561664/hypnos-sapanca-glamping-spa-sapanca-turkiye
- Jolly: https://www.jollytur.com/hypnos-sapanca-glamping-spa
- Trip.com: https://us.trip.com/hotels/sapanca-hotel-detail-115818635/hypnos-sapanca-glamping-spa/
- Odamax: https://www.odamax.com/en/hypnos-sapanca-glamping-ve-spa-309302

**S11. Kartal Vadisi**
- Trip.com: https://tr.trip.com/hotels/memnuniye-mahallesi-hotel-detail-48817681/kartal-vadisi-dag-evleri/
- Tripadvisor: https://www.tripadvisor.com/Hotel_Review-g612463-d19354548-Reviews-Kartal_Vadisi_Dag_Evleri-Sapanca_Sakarya_Province.html
- Otelz: arama sonucunda görüldü, sayfa açılmadı.

**S12. Oksijen**
- Tatilbudur: https://www.tatilbudur.com/sapanca-oksijen-bungalov
- Jolly: https://www.jollytur.com/oksijen-bungalov-sapanca
- Tatilsepeti: https://www.tatilsepeti.com/oksijen-bungalov
- Yerel acente: https://sapancaotelleri.com.tr/sapanca-oksijen-bungalov
- SAVİBU: https://savibu.org.tr/sapanca-oksijen-bungalov-845

**S13. Majalis**
- Kendi site: https://majalisbungalov.com/
- Airbnb: https://www.airbnb.com/rooms/1230190208407143435

**S14. Adagüli:** https://www.adagulibungalov.com/

**S15. Labella:** https://labellabungalov.com/ , https://bungalovdunyasi.com/

**S16. Sapanca View**
- Kendi site: https://www.sapancaviewotel.com/
- Motor: https://rezervasyon.sapancaviewotel.com/
- Etstur: https://www.etstur.com/Sapanca-View-Hotel
- Booking: https://www.booking.com/hotel/tr/sapancaview.html
- Agoda: https://www.agoda.com/sapanca-view-hotel/hotel/sapanca-tr.html
- Jolly: https://www.jollytur.com/sapanca-view-otel
- Tatilbudur: https://www.tatilbudur.com/sapanca-view-otel
- Otelz: https://www.otelz.com/hotel/sapanca-view-hotel

**S17. Dilek Konağı**
- Kendi site: https://www.dilekkonagi.com/
- Etstur: https://www.etstur.com/Sapanca-Dilek-Konagi-Otel
- Hotels.com: https://www.hotels.com/ho623566880/dilek-konag-sapanca-turkey/
- Booking: https://www.booking.com/hotel/tr/dadeglek-konaai-otel.html
- Trip.com: https://us.trip.com/hotels/mahmudiye-hotel-detail-9866572/dilek-kona/

#### Kartepe

**K1. Kartepe Köşkü**
- Kendi site: https://kartepekosku.com.tr/
- Reseliva: https://www.reseliva.com/hotel/Kartepe-Kosku/mobile/?page=info/location
- Booking: https://www.booking.com/hotel/tr/kartepe-kosku.html
- Etstur: https://www.etstur.com/Kartepe-Kosku
- Otelz: https://www.otelz.com/en/hotel/kartepe-kosku
- Tatilsepeti: https://www.tatilsepeti.com/kartepe-kosku-otel
- Tatilbudur: https://www.tatilbudur.com/kartepe-kosku
- Jolly: https://www.jollytur.com/kartepe-kosku-otel
- Hotels.com: https://www.hotels.com/ho964478304/kartepe-kosku-kartepe-turkey/
- Google Hotels: https://www.google.com.tr/travel/hotels/Kartepe/entity/ChoI2tr0jo-a-4nKARoNL2cvMTFmNmNyOHQ0YxAB
- trivago: https://www.trivago.com.tr/kartepe-509264/otel/kartepe-kosku-10676102

**K2. Kartepe Bungalov Villas**
- Kendi site: https://www.kartepebungalov.com.tr/ , https://www.kartepebungalov.com.tr/tr/room-type/857994 (logolar: ETS Tur, Jolly Tur, Tatilbudur, TatilSepeti, Touristica, Trivago)
- Booking: https://www.booking.com/hotel/tr/kartepe-bungalov-villas.html
- Airbnb: https://www.airbnb.com/rooms/1202090549313742383
- Etstur: https://www.etstur.com/Kartepe-Bungalov-Villas
- Otelz: https://www.otelz.com/en/hotel/kartepe-bungalov-villas
- Tatilsepeti: https://www.tatilsepeti.com/kartepe-bungalov-villas
- Tatilbudur: https://www.tatilbudur.com/kartepe-bungalov-villas

**K3. TD Kartepe**
- Kendi siteler: https://tdkartepe.com/ , https://kartepedetatil.com/
- Airbnb: https://www.airbnb.com/rooms/1124344305219079964

**K4. Maşukiye Otel**
- Kendi site: https://masukiyeotel.com/
- Otelz: https://www.otelz.com/en/hotel/masukiye-otel
- Expedia: https://www.expedia.co.uk/Kartepe-Hotels-Masukiye-Otel.h106916213.Hotel-Information

**K5. Tree Bungalov Maşukiye**
- Etstur: https://www.etstur.com/Tree-Bungalov-Masukiye
- Expedia: https://www.expedia.ie/Kartepe-Hotels-Tiny-House-Masukiye.h96747444.Hotel-Information
- Trip.com: https://www.trip.com/hotels/masukiye-mahallesi-hotel-detail-102570925/tiny-bungalov-maukiye/
- obilet: https://www.obilet.com/en/hotel/tree-bungalov-masukiye

**K6. Tumba Sisli Vadi:** https://tumbasislivadi.com/

**K7. Alağözler:** http://turizm.kartepe.bel.tr/ne-nerede-d/0/144/alagoz-kamping.aspx

**K8. Ormanya:** http://turizm.kartepe.bel.tr/ne-nerede-d/0/123/ormanya-kamp-alani.aspx , http://www.ormanya.com/ , https://park4night.com/en/place/194998

#### Sapanca–Kartepe aktivite

- **A1. MaxFun:** http://turizm.kartepe.bel.tr/ne-nerede-d/0/289/max-fun.aspx , https://www.maxfun.com.tr/
- **A2. Sisli Vadi:** http://turizm.kartepe.bel.tr/ne-nerede-d/0/132/sisli-vadi.aspx , https://kartepesislivadi.com/
- **A3. Kartepe At Çiftliği:** http://turizm.kartepe.bel.tr/ne-nerede-d/0/64/kartepe-at-ciftligi.aspx , https://www.instagram.com/kartepeatciftligi/
- **A4. Kartepe Paintball:** http://turizm.kartepe.bel.tr/ne-nerede-d/0/134/kartepe-paintball.aspx , https://www.kartepepaintball.com/
- **A5. Kartepe Sukay:** http://turizm.kartepe.bel.tr/ne-nerede-d/0/68/kartepe-sukay-cafe-restaurant.aspx , https://kartepesukay.com/
- **A6. İstanbul Yamaç Paraşütü:** http://turizm.kartepe.bel.tr/ne-nerede-d/0/135/istanbul-yamac-parasut.aspx
- **A7. Kartepe Kayak Merkezi:** http://turizm.kartepe.bel.tr/ne-nerede-d/0/136/kartepe-kayak-merkezi.aspx , https://goturkiye.com/skiing/kartepe
- **A8. Saklıkent:** https://yolcu360.com/blog/istanbula-yakin-kamp-yerleri/

#### İğneada

**I1. Longosphere**
- Kendi site: https://longosphere.com/
- ElektraWeb motoru: https://longosphere-glamping.elektrabulut.com/
- Booking: https://www.booking.com/hotel/tr/longosphere-glamping.html
- Etstur: https://www.etstur.com/Longosphere-Glamping
- Otelz: https://www.otelz.com/en/hotel/longosphere-glamping
- Tatilsepeti: https://www.tatilsepeti.com/longosphere-glamping
- Jolly: https://www.jollytur.com/longosphere-glamping
- Hotels.com: https://uk.hotels.com/ho1744905120/longosphere-glamping-demirkoy-turkey/
- Trip.com: https://www.trip.com/hotels/deniz-mahallesi-hotel-detail-63807198/longosphere-glamping/
- Obilet (belge no 2022-39-0109 görünüyor): https://www.obilet.com/en/hotel/longosphere-glamping
- Agoda: https://www.bizevdeyokuz.com/igneada içindeki partner linki

**I2. Bay Edi:** https://geziyoo.co/listing/bay-edi-cadir-kampi/ , https://www.kampyerleri.org/demirkoy-kamp-alanlari-igneada-kamp-alanlari/

**I3. İğneada Kamp:** https://geziyoo.co/listing/igneada-cadir-ve-karavan-kamp-alani/

**I4. Enver Kara:** https://geziyoo.co/listing/enver-kara-mesire-alani-ve-kamp-alani/

**I5. Candaş Kamp:** https://www.bungalovev.co/tesis/candas-kamp-demirkoy

**I6. Aylak Meşe:** https://www.bizevdeyokuz.com/igneada

**I7. Çapulcu Mehmet Dede Çadır ve Piknik Alanı:** https://dogadakiler.com/Milli-Parklar/kirklareli-Milli-Parklar/igneada-longoz-ormanlari-milli-parki/

**I9. Kasabba**
- Kendi site: https://www.kasabaigneada.com/
- Booking: https://www.booking.com/hotel/tr/kasabba-igneada.html
- Expedia: https://www.expedia.com/Demirkoy-Hotels-KASABBA.h109749881.Hotel-Information
- Trip.com: https://ph.trip.com/hotels/demirkoy-hotel-detail-123875603/kasabba-ineada
- bungalovev.co: https://www.bungalovev.co/tesis/kasabba-igneada

**I10. Palivor**
- Kendi site: https://www.palivor.com/
- Otelz: https://www.otelz.com/en/hotel/palivor-ciftligi-sansli-geyik-kulubu
- Tatilbudur: https://www.tatilbudur.com/palivor-ciftligi
- Jolly: https://www.jollytur.com/palivor-ciftligi
- Obilet: https://www.obilet.com/en/hotel/palivor-ciftligi

**I11. İğneada Bungalov Beğendik:** https://www.bungalovev.co/tesis/igneada-bungalov-begendik

**I12. Masal Ev:** https://www.kampyerleri.org/kirklareli-bungalov-evleri/

**I13. İnemare**
- Kendi motoru: https://www.inemarehotel.com/rezervasyon.cfm
- Booking: https://www.booking.com/hotel/tr/inemare.html
- Etstur: https://www.etstur.com/Inemare-Hotel
- Otelz: https://www.otelz.com/en/hotel/inemare-hotel
- Tatilsepeti: https://www.tatilsepeti.com/inemare-hotel
- Tatilbudur: https://www.tatilbudur.com/inemare-hotel
- Jolly: https://www.jollytur.com/inemare-hotel
- Hotels.com: https://www.hotels.com/ho2371314208/inemare-hotel-demirkoy-turkey/

**I14. Longoz Hotel**
- Booking: https://www.booking.com/hotel/tr/longoz.html
- Agoda: https://www.agoda.com/tr-tr/longoz-hotel/hotel/igneada-tr.html
- Etstur: https://www.etstur.com/Longoz-Hotel
- Otelz: https://www.otelz.com/en/hotel/longoz-hotel
- Tatilsepeti: https://www.tatilsepeti.com/longoz-hotel-igneada
- Tatilbudur: https://www.tatilbudur.com/longoz-hotel
- Hotels.com: https://www.hotels.com/ho3348864160/longoz-hotel-demirkoy-turkiye/

**I15. İğneada Resort**
- Kendi site: https://www.igneadaresort.com/
- Booking: https://www.booking.com/hotel/tr/igneada-resort-amp-spa.html
- Etstur: https://www.etstur.com/Igneada-Resort-Hotel-Spa
- Otelz: https://www.otelz.com/en/hotel/igneada-resort-hotel-spa-2717
- Tatilsepeti: https://www.tatilsepeti.com/igneada-resort-hotel-spa
- Jolly: https://www.jollytur.com/igneada-resort-hotel-spa

**I16. Hotel Rezve**
- Booking: https://www.booking.com/hotel/tr/rezve.html
- Etstur: https://www.etstur.com/Hotel-Rezve
- Otelz: https://www.otelz.com/en/hotel/igneada-hotel-rezve
- Tatilsepeti: https://www.tatilsepeti.com/igneada-hotel-rezve
- Tatilbudur: https://www.tatilbudur.com/igneada-hotel-rezve

**I17. Meltem**
- Booking: https://www.booking.com/hotel/tr/meltem-igneada.html
- Otelz: https://www.otelz.com/en/hotel/meltem-hotel
- Jolly: https://www.jollytur.com/igneada-meltem-hotel
- Hotels.com: https://www.hotels.com/ho621882048/igneada-meltem-hotel-demirkoy-turkey/

**I18. Nayu**
- Kendi site: https://www.nayuigneada.com/
- ElektraWeb motoru: https://nayuigneada.rezervasyonal.com/
- Booking: https://www.booking.com/hotel/tr/bayu-igneada.html
- Otelz: https://www.otelz.com/en/hotel/nayu-igneada
- Tatilsepeti: https://www.tatilsepeti.com/nayu-igneada
- Tatilbudur: https://www.tatilbudur.com/nayu-igneada

**I19. Parlak Resort**
- Tatilsepeti: https://www.tatilsepeti.com/igneada-parlak-resort-hotel
- Hotels.com: https://uk.hotels.com/ho757873344/igneada-parlak-resort-hotel-demirkoy-turkey
- Obilet: https://www.obilet.com/en/hotel/igneada-parlak-resort-hotel

**I20. Nur Otel:** https://www.otelz.com/hotel/igneada-nur-otel , https://wl.ostrovok.ru/hotel/turkey/igneada/mid10331413/igneada_nur_otel/

**I21. Yakamoz:** https://www.apartyakamoz.com/ , https://www.airbnb.fr/rooms/50154873

**I22. Koç Otel:** https://www.hotels.com/ho3816831904/koc-otel-igneada , https://www.expedia.com/Demirkoy-Hotels-Koc-Otel-Igneada.h119244747.Hotel-Information

**I23. Stone House:** https://ka.airbnb.com/rooms/37740517

**I24. İğneada Gezim:** https://www.igneadagezim.com/post/igneada-mert-golu-ve-longoz-ormanlari-kano-turu , https://www.igneadagezim.com/en/event-details/mert-golu-ve-longozda-kano-turu-2026-07-27-10-00

**I25. Keşfet101:** https://kesfet101.com/longoz-ormanlari-turu/

**I26. Kadost:** https://www.kadost.com/tur-detay/igneada-longoz-tatili

**I27. Inka Macera:** https://www.inkamaceratur.com/tur/yurtici-turlar/kultur-turlari/i%C4%9Fneada-longozlar%C4%B1-k%C4%B1y%C4%B1k%C3%B6y-be%C4%9Fendik-turu

#### Liste ve keşif sayfaları

- **Booking:** https://www.booking.com/bungalows/city/tr/sapanca.html — 7 tesis listeleniyor, fiyat görünmüyor.
- **Etstur:** https://www.etstur.com/Sapanca-Bungalov-Otelleri — 92 sonuç; "Fiyatlar için tarih seçin!" yazıyor.
- **Etstur:** https://www.etstur.com/Kartepe-Bungalov-Evleri
- **Otelz:** https://www.otelz.com/en/sapanca-bungalovlar — 3 sayfa, fiyat görünmüyor.
- **Otelz:** https://www.otelz.com/en/kartepe-masukiye
- **Bloglar ve dizinler:** https://blog.bungalow.com.tr/en-iyiler/isitmali-havuzlu-bungalovlar/ , https://yegez.com.tr/sapanca-kamp-alanlari/ , https://geziyoo.co/location/igneada-dogal-tatil-yerleri/ , https://www.bizevdeyokuz.com/igneada

### 2. bölüm özeti

#### Doğrulanmış

- 55 yerel işletmenin her biri için en az bir kanıt URL'si var.

#### Varsayım

- "D" ağırlıklı satırlarda ikinci OTA turu sonucu değiştirebilir: I2–I7, I12, K6, K7 ve aktiviteler.

#### Öneri

- Eksik "D"ler, elle doğrulama sürecinin (§5) ilk iş paketi olarak tesisle telefonda teyit edilerek kapatılmalı.

#### Açık soru

- Ad varyantlarının aynı işletmeye ait olup olmadığı belirsiz:
  - Maya / Mayan
  - Juno / Majalis
  - Bayu / Nayu
  - Longosphere / Longoz Çiftliği
  - Nur Otel / Nur Butik Otel

---

## 3. Sonuç analizi

### Doğrulanmış (örneklem içi sayımlar)

#### 3.1 Kanal sınıfı dağılımı

| Sınıf | Sapanca–Kartepe (n=32) | İğneada (n=23) | Toplam (n=55) |
| --- | --- | --- | --- |
| ÇK: çok kanallı (≥2 aracı) | 16 (%50,0) | 11 (%47,8) | **27 (%49,1)** |
| D+1: doğrudan + 1 aracı | 2 (%6,3) | 2 (%8,7) | 4 (%7,3) |
| TA: tek aracı, doğrudan kanal yok | 0 | 3 (%13,0) | 3 (%5,5) |
| YD: yalnız doğrudan | 9 (%28,1) | 3 (%13,0) | **12 (%21,8)** |
| SY: satış yok (kamu, ücretsiz) | 2 (%6,3) | 0 | 2 (%3,6) |
| KY: kanıt yetersiz | 3 (%9,4) | 4 (%17,4) | 7 (%12,7) |

- **Kanıtı yeterli ve satış yapan 46 işletme** (SY ve KY hariç):
  - ÇK: 27 (%58,7)
  - D+1: 4 (%8,7)
  - TA: 3 (%6,5)
  - YD: 12 (%26,1)
- **Tezin dar okuması** (yalnız doğrudan kanal) bu 46 işletmenin %26'sında doğrulanıyor.
- **Tek bir satıcı kanalı olanlar** (YD + TA): 15/46 (%32,6).

#### 3.2 Tür bazında

| Tür | n | ÇK | D+1 | TA | YD | SY | KY |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Otel, butik otel, pansiyon | 16 | **14** | 1 | 1 | 0 | 0 | 0 |
| Bungalov, villa, dağ evi, tiny house, çiftlik evi | 18 | 10 | 2 | 2 | 3 | 0 | 1 |
| Kamp alanı ve glamping | 13 | 3 | 1 | 0 | 3 | 2 | 4 |
| — bunun ticari glamping kısmı (S4, S10, I1) | 3 | 3 | 0 | 0 | 0 | 0 | 0 |
| — klasik kamp alanları | 10 | 0 | 1 | 0 | 3 | 2 | 4 |
| Aktivite operatörü (yerel) | 8 | 0 | 0 | 0 | **6** | 0 | 2 |

- **Bungalovda ölçek belirleyici.**
  - Orta ve büyük kompleksler çok kanallı: Göldibi (21 ev ve 12 oda, 12 aracı kanal), Meşelik Park, Happy Enjoy, Kartepe Bungalov Villas (7 villa).
  - 2–5 üniteli konsept bungalovlar yalnız doğrudan ya da +1 kanallı: Adagüli, Labella, Majalis, TD Kartepe. Bu tesislerin sitesindeki rezervasyon formu doğrudan WhatsApp mesajına dönüşüyor.
  - İstisnalar da var. Maya Sapanca (5 ünite) ve Oksijen Bungalov (5 oda) küçük olmasına rağmen 4–6 aracı kanalda.
- **Bir kısım tesisin doğrudan kanalı yok, yalnız OTA'da:** Maya Sapanca, Tree Bungalov Maşukiye, Longoz Hotel, Koç Otel, İğneada Stone House. Bu tesisler için "tek kanal = Instagram/WhatsApp" varsayımı ters işliyor.

#### 3.3 Kanal bazında görünürlük (konaklama, n=47, alt sınır)

| Kanal | Kanıtlı (E) | Not |
| --- | --- | --- |
| Booking.com | 20 | En az 3 ilanda "şu an rezervasyon almıyor" ibaresi var (S4, I17, I18); listelenmek satılabilir olmak demek değil |
| Otelz | 20 | |
| Hotels.com / Expedia | 19 | |
| Trip.com | 16 | |
| Etstur | 14 | |
| Jolly | 14 | |
| Tatilsepeti | 13 | |
| Tatilbudur | 12 | |
| Agoda | 6 | 3'ü yalnızca bir blogdaki affiliate linkiyle kanıtlı |
| Airbnb | 5 | Yoğunlukla küçük ve doğrudan satan tesislerde (S13, K3, I21, I23) ve K2'de |
| Google Hotels | 1 (+1) | Fiilen kontrol edilemedi |
| Instagram (kendi sitesinden link) | 20 | Okunabilen 22 kendi sitenin 20'sinde |

#### 3.4 Online rezervasyon motoru ve canlı müsaitlik

- **Kendi sitesi:** Konaklama tesislerinin 47'sinin 27'sinde bulundu (%57). 5 site okunamadı ya da alan adı çözülmedi.
- **Online rezervasyon motoru:** 9/47 tesiste kanıtlı (%19); kendi sitesi olanlar içinde 9/27 (%33). Tesisler: S1, S4, S7, S16, K1, I1, I13, I15, I18. K2 ve S3 belirsiz (D).
- **Canlı müsaitlik:** Yalnızca 3 tesiste doğrulandı (S1, S4, K1; %6). Tarih parametreli adrese motor yanıt verdi. Diğer motorlarda form gönderilmediği için D.
- **Aktivite:** 8 yerel operatörün hiçbirinde çalışan online ödeme yok.
  - MaxFun'ın "Online Satış" linki boş.
  - İğneada Gezim'in Wix etkinlik sayfasında "Biletler satışta değil" yazıyor.
  - Online ödeme alan tek İğneada aktivite kanalı, bölge dışı bir acentenin Kadost pazaryerindeki paketi (I26).

#### 3.5 Fiyat görünürlüğü

- **Kendi sitesinde tarih seçmeden fiyat gösteren:** 55 işletmenin 2'si.
  - Phalesia: gecelik ₺6.000–7.000.
  - Sisli Vadi: snowtubing kişi başı saatlik 700 TL.
- **WhatsApp üzerinden fiyat:** Küçük bungalovlarda yaygın kalıp "fiyat ve müsaitlik WhatsApp'tan" (S13, S14, S15, I21).
- **OTA liste sayfalarında fiyat yok:** Booking, Etstur ve Otelz'de fiyat ancak tarih seçince çıkıyor ([Etstur](https://www.etstur.com/Sapanca-Bungalov-Otelleri), [Booking](https://www.booking.com/bungalows/city/tr/sapanca.html), [Otelz](https://www.otelz.com/en/sapanca-bungalovlar)). Etstur ve enuygun tesis sayfalarındaki SSS "en ucuz fiyat" metinleri canlı fiyat değil.

#### 3.6 Keşif kaynağı etkisi

- Sapanca'da OTA'dan seçilen 6 işletmenin 6'sı çok kanallı. Organik aramadan seçilen 5 işletmenin ise 2'si çok kanallı (§2.1).
- İğneada'da otellerin çoğu OTA listelerinden, kampların hepsi blog ve dizinlerden geldi.
- Dolayısıyla "oteller çok, kamplar tek kanallı" sonucu kısmen seçimden kaynaklanıyor olabilir.

#### 3.7 Evren ölçeği ve OTA kapsamı

| Gösterge | Değer | Kaynak |
| --- | --- | --- |
| SAVİBU'daki Sapanca konaklama ilanları | 882 (682 bungalov, 178 villa, 22 glamping); iletişim WhatsApp ve telefon | [savibu.org.tr](https://savibu.org.tr/) |
| Etstur Sapanca bungalov sayfası | 92 sonuç (listede The Green Park ve Grand Paradise gibi otel ve resortlar da var) | [etstur.com](https://www.etstur.com/Sapanca-Bungalov-Otelleri) |
| Neredekal / Jollytur Sapanca bungalov | 593 / 145 tesis (**yalnız arama özeti**) | [neredekal](https://www.neredekal.com//sapanca-bungalov-evleri/?p=8), [jollytur](https://www.jollytur.com/sapanca-bungalov-evleri?Sayfa=7) |
| Kartepe Belediyesi rehberi, bungalov kategorisi | 47 kayıt | [turizm.kartepe.bel.tr](http://turizm.kartepe.bel.tr/ne-nerede/8/ozel-kod) |
| İğneada'da OTA şehir sayfaları | Booking 6, Etstur 6, Otelz 2, Tatilsepeti 4 | §1.2 |
| Anonim OTA ilanları | Etstur ve Tatilsepeti'de tesis adı yerine tarif başlığı kullanan ilanlar. **Aynı ilan numarası (35088) iki sitede de geçiyor.** | [Etstur 35088](https://www.etstur.com/Kartepe-Masukiyede-Tesis-Icerisinde--Kahvalti-Dahil--Modern-Bungalov-35088), [Tatilsepeti vl-35088](https://www.tatilsepeti.com/kartepe-masukiyede-tesis-icerisinde-kahvalti-dahil-modern-bungalov-vl-35088), [Etstur 36227](https://www.etstur.com/Sapanca-Memnuniyede-Kalabalik-Ailelere-Uygun--Jakuzili--Kiralik-Bungalov-36227) |

#### 3.8 Booking motoru ve channel manager sağlayıcıları (entegrasyon yolu)

| Sağlayıcı | Örneklemde görüldüğü yer | Sağlayıcının kendi iddiası | Kaynak |
| --- | --- | --- | --- |
| **HotelRunner** | S7 (motor), I15 (motor), S3 (site altyapısı) | Booking engine, channel manager, PMS, otel web sitesi, "HotelRunner Connect (bağlantı ve dağıtım)". "Binlerce tesis" diyor; sayaçlar okunamadı. | [hotelrunner.com/tr](https://www.hotelrunner.com/tr) |
| **ElektraWeb** | I1 (elektrabulut.com), I18 (rezervasyonal.com) | Bulut PMS, kanal yönetimi, online rezervasyon motoru. "6700+ tesis", 44 ülke. Google ve trivago entegrasyonu ücretsiz. | [elektraweb.com](https://www.elektraweb.com/) |
| **Reseliva** | S1, K1 | Channel manager, booking engine, otel web sitesi; "90'dan fazla ülke", "onlarca satış kanalı". Tesis sayısı verilmiyor. | [reseliva.com](https://www.reseliva.com/) |
| Özel yazılım / markasız | S4 (kendi motoru), S16 (rezervasyon alt alan adı), I13 (.cfm), K2 | — | ilgili satırlar |
| Wix (etkinlik modülü) | I24 (aktivite) | — | ilgili satır |

- Sistem Otel, HMS, Otelsoft, Hotelinn ve aktivite tarafında Bókun, FareHarbor, Rezdy örneklemde **görülmedi**.

#### 3.9 Yerel aracılar ve dizinler

| Aracı | Ne yapıyor |
| --- | --- |
| SAVİBU (savibu.org.tr) | Sapanca işletmeci derneği; ilanlar WhatsApp ve telefonla |
| sapancaotelleri.com.tr | Bir seyahat acentesi işletiyor, tarihli motor var |
| bungalovev.co | İğneada'da talep formu ve gösterge fiyat |
| bungalow.com.tr, bungalovdunyasi.com | Rehber ve portal |
| kampyerleri.org, geziyoo.co, park4night | Kamp dizinleri; rezervasyon yok |
| Kartepe Belediyesi turizm rehberi | Belediye kayıtları |

- Bu aracılar kısmi bir evren listesi oluşturuyor ve olası veri ortakları.

### Varsayım

- **Örneklem web'de görünür işletmelere kayık.** Bu yüzden ünite sayısıyla bakıldığında Sapanca bungalov evreninin çoğunluğu muhtemelen doğrudan kanaldan satıyor.
- Kaba gösterge: SAVİBU'da 682 bungalov ilanı var, Etstur'un bungalov sayfasında 92 sonuç (bir kısmı otel).
- Tanımlar farklı olduğu için bu bir oran değildir. Yine de anonim OTA ilanları hesaba katılsa bile OTA'da görünen payın azınlıkta olduğunu düşündürüyor.
- **"Çok kanallı" bağımsız fiyat noktası demek değil.**
  - Aynı ilan numarasının Etstur ve Tatilsepeti'de görünmesi, envanterin ortak bir üst kaynaktan beslendiğine işaret ediyor olabilir: channel manager, toptancı ya da ortak tedarik.
  - Channel manager'lar fiyatı tüm kanallara aynı anda dağıtıyor (ElektraWeb ve Reseliva'nın tanımı).
  - Fiyat paritesi varsa, çok kanallı tesislerde bile karşılaştırmanın kullanıcıya sağlayacağı tasarruf sınırlı olur. Fiyat farkı ölçülmedi.
- Kamp ve aktivite segmentinde satış büyük ölçüde telefon, WhatsApp ve yerinde; arz, konaklama tesislerinin paketlerine (Longosphere) ya da bölge dışı acentelerin turlarına gömülü.

### Tez değerlendirmesi

**Tez: "Türkiye'de kamp/bungalov/aktivite çoğunlukla tek kanaldan satılıyor; bu yüzden fiyat karşılaştırma bu segmentte işe yaramaz."**

**Sonuç: KISMEN DOĞRULANDI.** Tez segmente göre ikiye ayrılıyor:

| Segment | Tez | Kanıt |
| --- | --- | --- |
| Yerel aktivite operatörleri | **Doğrulandı** | Kanıtı yeterli 6/6 operatör yalnız doğrudan kanaldan satıyor; 0/8 online ödeme; Airbnb Experiences'ta outdoor deneyim yok |
| Klasik kamp alanları | **Doğrulandı** | 0/10 çok kanallı; 2'si kamuya ait ve ücretsiz, satış yok |
| Mikro bungalov (2–5 ünite) | **Büyük ölçüde doğrulandı** (istisnalar var) | Adagüli, Labella, Majalis, TD Kartepe ve Tumba yalnız doğrudan ya da +1; Maya ve Oksijen ise çok kanallı |
| Orta ve büyük bungalov kompleksleri | **Çürüdü** | 4–12 aracı kanal; HotelRunner ve Reseliva motorları var |
| Ticari glamping | **Çürüdü** | 3/3 çok kanallı (5–9 aracı) |
| Otel, butik otel, pansiyon | **Çürüdü** | 14/16 çok kanallı |

**Ürün açısından anlamı**
- Fiyat karşılaştırmanın teknik olarak mümkün olduğu yer, otel ve büyük kompleks alt segmenti. Ama burası trivago, Google Hotels ve OTA'ların zaten kapsadığı alan; fark yaratma alanı dar (Varsayım).
- Platformun farklılaşabileceği uzun kuyrukta (kamp, mikro bungalov, aktivite) karşılaştırılacak ikinci bir fiyat noktası yok.
- Bu yüzden `01-analysis.md`'deki "fiyat karşılaştırmayı ertele" kararı bu veriyle **destekleniyor**. Gerekçe "her şey tek kanallı" değil, "çok kanallı kısım zaten çözülmüş, çözülmemiş kısım tek kanallı" şeklinde güncellenmeli.

### Öneri

- **Arz modeli MVP'de üç ayrı yolla kurulmalı** (`CLAUDE.md` kural 5'e uygun olarak ayrı modeller):

| Yol | Kimler için | Nasıl |
| --- | --- | --- |
| 1. Affiliate yönlendirme | Çok kanallı tesisler | Booking, Otelz ve Etstur programlarının erişimi `10-api-feasibility.md`'de doğrulanacak |
| 2. Talep / lead yönlendirme | Doğrudan satan tesisler | "WhatsApp'tan yaz" derin linki (tarih ve kişi sayısı önceden doldurulmuş) ya da talep formu. Ne affiliate ne platform içi rezervasyon; komisyon ve ilan ücreti modeli ayrıca tasarlanmalı. Bu kalıp sahada zaten var: Adagüli, Labella, Majalis, bungalovev.co. |
| 3. Platform içi rezervasyon | — | Ertelenir (`01-analysis.md`) |

- **Fiyat:** Canlı fiyat yerine "fiyat aralığı + son doğrulama tarihi" gösterilmeli.
- **Canlı müsaitlik:** Yalnızca motoru olan yaklaşık %20'lik kesimde, ileride channel manager entegrasyonuyla hedeflenmeli (HotelRunner, ElektraWeb, Reseliva).
- **Entity resolution:** Erken kurulmalı. Ad varyantları ve anonim OTA ilanları eşleştirmeyi zorlaştırıyor.

### Açık soru

- HotelRunner Connect, ElektraWeb ve Reseliva yeni bir meta veya affiliate kanalını hangi şartlarla kabul ediyor? (doğrulanmadı)
- Çok kanallı tesislerde kanallar arası fiyat farkı var mı? Aynı tarih için 10 tesislik bir fiyat paritesi ölçümü yapılmalı.
- SAVİBU ve benzeri dernekler veri ortaklığına açık mı?

---

## 4. Mevzuat bağlamı (kısa; ayrıntı `12-legal.md`'ye)

### Doğrulanmış

- **Sakarya'da 1.619 bungalovun turizm ruhsatı iptal edildi** (Vali açıklaması, 11.03.2025, [memurlar.net](https://www.memurlar.net/haber/1129629/sakarya-da-1619-bungalovun-turizm-ruhsati-iptal-edildi.html), erişim: 10.12.2026).
  - İptalin gerekçesi Kültür ve Turizm Bakanlığı denetimlerinde yükümlülüklerin yerine getirilmemesi.
  - 369 bungalovun dere yatağında olduğu tespit edildi; bir kısmı mutlak koruma ve doğal sit alanlarında.
  - Denetimler 3 komisyonla sürüyor. Haber, iptallerin tamamının Sapanca'da olup olmadığını netleştirmiyor.
- **Sapanca'da yaklaşık 2.000 kaçak bungalov için yıkım kararı** ([Hürriyet Daily News](https://hurriyetdailynews.com/2-000-bungalows-set-for-demolition-in-sapanca-208199); sayfa zaman damgası 18.04.2025, yan başlıklarla çelişiyor, tarih belirsiz; erişim: 10.12.2026).
  - Karar İçişleri Bakanlığı soruşturmasının ardından alındı.
  - Belediyeler kaynak eksikliği ve sonuçlanmayan ihaleler nedeniyle yıkımı uygulamamış.
  - Gerekçeler: kanalizasyon yokluğu ve içme suyu kaynağı Sapanca Gölü'ne deşarj, kaçak elektrik, yangın güvenliği eksikliği.
- **OTA'lar belge numarası gösteriyor.**
  - Etstur tesis sayfalarında "Turizm İşletme Belgesi" ya da "Basit Konaklama Belgesi" numarası yazıyor. Örnekler: S1 (26872), S3 (23339), S7 (2022-54-0153), S17 (2022-54-0447).
  - Obilet, Longosphere için 2022-39-0109 numarasını gösteriyor.
  - Tatilsepeti liste sayfasında "Özel Belgeli" filtresi var.
  - geziyoo, İğneada Kamp için "Bakanlık işletme no: Bulunamadı" yazıyor (§2.7 URL'leri).
- **SAVİBU** üyelerine zorunlu istatistik bildirimi (TGA) videoları yayımlıyor; üyeler için belge şartından söz etmiyor ([savibu.org.tr](https://savibu.org.tr/)).
- **İğneada, 5 Eylül 2023 sel felaketi.**
  - Avcılar köyü yakınındaki ruhsatsız bir kamp alanında, ruhsata aykırı yapılmış bungalovlarda 6 kişi öldü, 2 kişi tutuklandı.
  - İl Özel İdaresi tesisi daha önce mühürlemiş, tesis faaliyete devam etmiş; yıkım kararı varmış ([Türkiye Gazetesi](https://www.turkiyegazetesi.com.tr/gundem/bungalov-evlerde-6-kisi-hayatini-kaybettigi-ruhsatsiz-kamp-yeriyle-ilgili-sorusturmada-2-kisi-tutuklandi-989580)).
  - Uzman görüşüne göre longozda yapılaşma sel riskini artırıyor; tiny house'lar imar kurallarından kaçmak için "araç" gibi gösteriliyor ([bianet](https://bianet.org/haber/kirklareli-deki-sel-felaketinde-bungalov-ve-tiny-house-detayi-283687)). Erişim: 10.12.2026.
  - Olaydaki tesis örneklemdeki işletmelerden biri değil. Örneklemdeki işletmelerle bağlantıyı gösteren kanıt bulunmadı.

### Yalnız arama özetinden (doğrulanmadı)

- Tesis vergi levhasında "karma çiftlik" olarak gösterilmiş ([DHA](https://www.dha.com.tr/video/selde-6-kisinin-oldugu-bungalov-evler-karma-ciftlik-olarak-gosterilmis-video-2308473)).
- "Sosyal medya tanıtımları ortaya çıktı" ([CNN Türk](https://cnnturk.com/turkiye/kirklarelinde-bungalov-evler-6-kisiye-mezar-oldu-sosyal-medya-tanitimlari-ortaya-cikti-2041166)).
- Bir milletvekilinin TBMM konuşmasına göre bölgede "buna benzer birçok kaçak yapı mevcuttur" ([TBMM](https://tbmm.gov.tr/Milletvekili/UyeGenelKurulKonusmalariDetay?eid=125115)).
- Kamu görevlilerine iddianame düzenlendi ([Posta](https://www.posta.com.tr/gundem/bungolov-faciasinda-kamu-gorevlilerine-agir-suclama-2957378)).
- Sayıştay'ın 2024 Sapanca Belediyesi denetim raporunda bungalov ve ruhsat tabloları olduğu belirtiliyor ([sayistay.gov.tr](https://www.sayistay.gov.tr/reports/download/OqY7q0KgN1-sakarya-sapanca-belediyesi)). Dosya indirme kuralı gereği açılmadı.
- Dava ve yıkımların 2024–2026 son durumu bulunamadı.

### Varsayım

- Yalnız Instagram ve WhatsApp'tan satan, OTA'da belge numarası görünmeyen tesislerde belgesizlik riski daha yüksek olabilir:
  - OTA'lar belge numarası gösteriyor.
  - İğneada'daki ruhsatsız tesisin sosyal medyada tanıtıldığı iddia ediliyor (yalnız arama özeti).
- Bu bir korelasyon varsayımı; ölçülmedi.

### Öneri

- **[HUKUK-UZMAN]** Belgesiz ya da ruhsatı iptal edilmiş bir tesisi listelemenin, ona yönlendirmenin veya talep iletmenin platform açısından hukuki ve itibari sonuçları netleştirilmeli: aracı hizmet sağlayıcı sorumluluğu, haksız rekabet, tüketici zararı.
- **[HUKUK-UZMAN]** Belge türüne göre listeleme politikası belirlenmeli: Turizm İşletme Belgesi, Basit Konaklama Belgesi, belediye ruhsatı, "belge bulunamadı".
- **[HUKUK-UZMAN]** Bölge dışı acentelerin İğneada'da konaklama ile aktiviteyi birleştiren paketleri paket tur mevzuatına giriyor (bkz. `01-analysis.md`). Platformun böyle paketleri listelemesi ya da kendisinin kurması ayrıca değerlendirilmeli.
- **Ürün kuralı (öneri):** MVP'de yalnızca belge numarası doğrulanmış tesisler listelenmeli. Kamuya ait alanlar "kamuya açık alan" olarak ayrıca gösterilmeli. Belge numarası yoksa tesis listelenmemeli (ya da "belge doğrulanmadı" etiketiyle; bu seçenek hukuk görüşüne bağlı).

### Açık soru

- Kültür ve Turizm Bakanlığı'nın belge numarasıyla tesis sorgulamaya izin veren açık bir servisi var mı? (doğrulanmadı)
- Belediye ruhsatlı ama Bakanlık belgesiz tesislerin statüsü ne? [HUKUK-UZMAN]

---

## 5. Veri toplama önerisi

### Doğrulanmış (mevcut dayanaklar)

- Belge numarası OTA sayfalarında görülebiliyor: Etstur, enuygun, obilet.
- Kartepe Belediyesi'nin kategori bazlı turizm rehberi var: bungalov, kamp, ATV, binicilik, yamaç paraşütü.
- SAVİBU 882 ilanı tür filtresiyle listeliyor.
- Kamp dizinleri ve park4night'ta kullanıcı beyanlı tesis bilgileri var (WC, su, ücret).

### Öneri: süreç

1. **Evren listesi.** Kaynaklar: SAVİBU, Kartepe rehberi, OTA liste sayfaları, bungalovev.co, kampyerleri, geziyoo, park4night, DKMP ve belediye alanları. Her kayda bir kaynak etiketi verilir.
2. **Eşleştirme.** Ad varyantları ve anonim OTA ilan numaraları tek tesis kaydına bağlanır (entity resolution).
3. **Masa başı ön doğrulama.** Kendi sitesi, OTA'lar ve belge numarası kontrol edilir; sonuç E / B / D kodlarıyla kaydedilir.
4. **Telefon veya WhatsApp görüşmesi.** Standart soru listesiyle (aşağıdaki alanlar) yapılır. Tesisten **açık rıza** ve fotoğraf lisansı alınır.
5. **Saha ziyareti.** Pilot bölge başına en çok önerilen 15–20 tesis için.
6. **Yayın.** Her alanın yanında "son doğrulama tarihi" ve kaynağı gösterilir.

### Öneri: tesis başına doğrulanmış alanlar

| Alan | Değerler / not | Doğrulama kaynağı |
| --- | --- | --- |
| Açık mı / sezon | Yıl boyu, yalnız yaz vb. ve kapanış tarihleri | Tesis + son 30 gün içindeki kanıt |
| Tür ve ünite sayısı | Kamp, bungalov, glamping, otel, aktivite | Tesis sitesi + görüşme |
| Duş / WC | Var/yok, sıcak su | Görüşme, kamp dizinleri, saha |
| Elektrik | Çadır ve karavan prizi | Görüşme |
| Köpek kabulü | Evet / hayır / koşullu (ek ücret) | Görüşme (OTA ilanları çelişebilir) |
| Araçla erişim | Asfalt / toprak / yağmurda zor; karavan uygun mu | Görüşme + saha (dogadakiler toprak yol uyarısı) |
| Fiyat aralığı | Hafta içi / hafta sonu, sezon, kişi başı / ünite başı | Görüşme + kendi sitesi; "son doğrulama" tarihiyle |
| İletişim ve rezervasyon kanalı | WhatsApp, telefon, kendi motoru, OTA listesi | Masa başı + görüşme |
| Booking motoru / channel manager | HotelRunner, ElektraWeb, Reseliva, yok | Masa başı (link domaini) |
| Belge durumu | Belge türü + numarası; "bulunamadı" | OTA sayfaları + tesis beyanı + (varsa) resmi sorgu [HUKUK-UZMAN] |
| Kurallar | Sessiz saat, ateş yakma, mangal; milli park kuralları | Tesis + DKMP |
| Aktivite bağlantısı | Tesiste ya da yakında kano, ATV, at vb.; operatör adı | Tesis + operatör |
| Kaynak ve tarih | Her alan için | Sistem |

### Öneri: güncelleme sıklığı

| Alan grubu | Sıklık |
| --- | --- |
| Açık mı ve sezon | Sezon başında ve ayda bir; olay olursa anında (kapanma, sel, denetim haberi) |
| Fiyat aralığı | Sezon başında; en geç 90 günde bir. 90 günü aşan fiyat "eski" olarak işaretlenir. |
| Belge durumu | 6 ayda bir ve ruhsat iptali haberlerinde (bkz. §4) |
| Olanaklar (duş, elektrik, köpek, erişim) | Yılda bir ve kullanıcı geri bildirimiyle |

### Öneri: fotoğraf hakları

- OTA, Instagram ve Google görselleri kullanılmamalı. Hepsi tesislere veya üçüncü kişilere ait (bkz. `01-analysis.md` "Görseller" notu). **[HUKUK-UZMAN]**
- Kaynak öncelik sırası:
  1. tesisten yazılı lisans (kullanım alanı ve süre belirtilmiş);
  2. platformun kendi saha çekimi;
  3. açık lisanslı görseller (lisans koşullarına göre atıfla).
- Kişi içeren fotoğraflar için KVKK açısından açık rıza alınmalı ya da yüzler bulanıklaştırılmalı. **[HUKUK-UZMAN]**

### Varsayım

- Pilot bölge başına 40–60 tesisin elle doğrulanması tek kişiyle birkaç haftalık iş. Süre ölçülmedi.
- Küçük tesislerin önemli kısmı yalnız WhatsApp'tan yanıt verecek; görüşme süreci WhatsApp'a göre tasarlanmalı.

### Açık soru

- Tesisler platforma veri vermeye ve WhatsApp talebi almaya hangi karşılıkla razı olur: ücretsiz listeleme, lead başına ücret ya da abonelik?

---

## 6. 3. pilot bölge adayı (kısa)

### Doğrulanmış

| Aday | İstanbul'dan süre | Kaynaklı not |
| --- | --- | --- |
| Şile–Ağva | 97 km, araçla yaklaşık 1,5 saat ([Wikipedia](https://tr.wikipedia.org/wiki/A%C4%9Fva,_%C5%9Eile)); Anadolu yakasından 1,5–2 saat ([Gazete Oksijen](https://gazeteoksijen.com/seyahat/istanbula-yakin-hafta-sonu-kacis-rotalari-282977)) | Koylar, şelaleler (Teke, Hacıllı) ve 11 Göller vadisi. Kaynaklarda pansiyon, bungalov ya da kano arzına dair veri bulunamadı. |
| Abant (Bolu) | 258 km ([Wikipedia](https://tr.wikipedia.org/wiki/Abant_G%C3%B6l%C3%BC)); araçla 3–3,5 saat ([Gazete Oksijen](https://gazeteoksijen.com/seyahat/istanbula-yakin-hafta-sonu-kacis-rotalari-282977)) | 9.6.2022'de milli park ilan edildi (48.). Samat Yaylası kamp alanı günde 330 çadır kapasiteli; 4 günübirlik alan var; göl çevresinde oteller var. |
| Kazdağları | Doğrulanamadı | Kazdağı Milli Parkı 1993'te kuruldu; 21.450 ha; Edremit, Balıkesir. Ziyaretçi alanı olarak Pınarbaşı ve Hasanboğuldu piknik alanları geçiyor ([Wikipedia](https://tr.wikipedia.org/wiki/Kazda%C4%9F%C4%B1_Milli_Park%C4%B1)). |
| Polonezköy | 45 dk – 1 saat ([Gazete Oksijen](https://gazeteoksijen.com/seyahat/istanbula-yakin-hafta-sonu-kacis-rotalari-282977)) | Beykoz'da. 1980'lerden beri pansiyon, restoran ve çay bahçeleri var ([Wikipedia](https://tr.wikipedia.org/wiki/Polonezk%C3%B6y)). |

Tüm kaynaklara erişim: 10.12.2026.

### Varsayım

- Kazdağları, İstanbul çıkışlı 2–3 saatlik hafta sonu menzilinin dışında. Süre kaynakla doğrulanmadı.
- Polonezköy günübirlik ağırlıklı ve küçük; hafta sonu konaklama testi için arz derinliği yetersiz olabilir.

### Öneri

- **Şile–Ağva** 3. pilot olarak öne çıkıyor:
  - 2 saat menzil içinde.
  - Kullanıcıların çıkış noktası İğneada'dan (Avrupa yakası, 3+ saat) farklı (Anadolu yakası).
  - Sapanca'ya alternatif bir "yakın deniz ve orman" profili sunuyor.
- **Abant**, milli park kamp alanı kapasitesi sayesinde kamp segmentini resmi bir alanla test etmek için güçlü bir yedek. Mesafesi (3–3,5 saat) İğneada'ya benziyor.
- Karar, Ağva'da §2'deki kanal taramasının küçük bir sürümü (10–15 işletme) yapıldıktan sonra verilmeli.

### Açık soru

- Ağva'daki bungalov, pansiyon ve kano arzının ölçeği ve kanal yapısı ne?
- Abant kamp alanının rezervasyonu Milli Parklar Uygulaması'ndan mı yapılıyor?
