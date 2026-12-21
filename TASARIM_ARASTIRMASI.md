# Tasarım araştırması: web sitesi, mobil ve yönetim paneli (18.12.2026)

Bu belge ürünün **görünüşünü** inceler: düzen, gezinme, renk, yazı, simge, fotoğraf, harita, yoğunluk. Özellik kıyası ayrı belgede: [DUNYA_ORNEKLERI_VE_RAKIP_ANALIZI.md](DUNYA_ORNEKLERI_VE_RAKIP_ANALIZI.md). Ekranların listesi: [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md). Bu aşamada kod yok.

**Sahibin kararı (18.12.2026):** Tasarım **minimalist** olacak.

**Ürün karışımı (CLAUDE.md, kaynak fikir):**
- Trivago: karşılaştırma;
- Airbnb ve Hipcamp: konaklama;
- GetYourGuide: aktivite;
- TheFork: restoran;
- Wanderlog, Splitwise ve Partiful: grup planı.

Bu belge her yüzey için bu örneklerden hangisine bakılacağını söyler.

**Yöntem:**
- 18.12.2026'da sekiz sayfa tarayıcıda açıldı. Masaüstünde, oturum açmadan bakıldı; çerez pencerelerine dokunulmadı. Açılan sayfalar:
  - Airbnb: Türkiye ana sayfası ve Sapanca araması;
  - Hipcamp: ana sayfa ve arama;
  - Wanderlog, Partiful, Komoot, Etstur ve Obilet: ana sayfalar.
- Yayımlanmış yazılar, sürüm notları ve tasarım sistemi sayfaları okundu.
- Ingot UI tasarım sistemleri MCP ile yalnız okundu.
- Ekran görüntüleri depoya konmadı; başkalarına ait içerik.

Kaynak işaretleri: (Ü) üreticinin kendi sayfası, (B) bağımsız kaynak, (T) tarayıcıda görüldü. Bütün erişimler 18.12.2026.

## 1. Kısa sonuç: neye benzesin

| Yüzey | Ana örnek | Alınacak | Alınmayacak |
|---|---|---|---|
| Web: ana sayfa ve arama | Airbnb, Hipcamp | Ortada tek arama çubuğu, büyük başlık, tek birincil düğme; sonuçta solda kartlar, sağda harita; süzgeç çipleri | Airbnb'nin 3B simgeleri; kampanya şeritleri |
| Web: tesis sayfası | Airbnb, Hipcamp, Etstur'un belge rozeti | Büyük fotoğraf, belge ve doğrulama tarihi en üstte | Yoğun fiyat ve kampanya kutuları |
| Web: grup planı | Wanderlog | Solda program, sağda harita; renkli gün katmanı | Her şeyi tek ekrana sığdırma |
| Web: davet sayfası | Partiful | Sayfanın kendisi ürün: büyük başlık, kim geliyor, üç RSVP düğmesi; uygulama indirmeden katılım | Parti estetiği (siyah zemin, meme şablonları) |
| Web: masraf | Splitwise | Bakiye bir bakışta, artı ve eksi ayrımı | Yalnız renge dayanan anlam |
| Mobil | Airbnb uygulaması, Komoot | Alt menü, fotoğraf ağırlıklı kartlar, haritaya tek dokunuş | Hareketli 3B süsler |
| Admin | Shopify admin (2026), Linear, Stripe, Airbnb ev sahibi "Bugün" | Sakin ve daralabilen kenar menü; "bugün ne yapılmalı" listesiyle açılan ana sayfa; kısayollar; yoğun ama okunur tablolar | Renkli, grafik ağırlıklı gösterge panosu |
| Kaçınılacak | Etstur ve Obilet ana sayfaları | Belge rozeti gibi güven öğeleri | Kampanya daireleri, ünlü yüzler, çok sayıda renkli bant |

## 2. Web sitesi ve mobil (kullanıcı yüzü)

### Doğrulanmış

**Airbnb**
- Ana sayfa (T):
  - üstte simgeli kategori sekmeleri: Hepsi, Evler, Deneyimler, Hizmetler;
  - ortada hap biçimli tek arama çubuğu (Yer | Ne zaman | Kişiler) ve yuvarlak arama düğmesi;
  - altında yatay kayan fotoğraf kartları: köşede rozet ("Misafirlerin favorisi"), kalp, puan, toplam fiyat.
- Türkiye sitesinde ilk açılışta toplam fiyat penceresi çıktı: fiyatlara bütün ücretler dahil (T).
- Sapanca araması (T):
  - solda iki sütun kart, sağda harita; haritada fiyat hapları;
  - üstte süzgeç çipleri (Mutfak, Havuz, Wifi, Ücretsiz otopark …);
  - başlıkta sonuç sayısı ("1.000'den fazla ev").
- 2025 yeniden tasarımı:
  - konaklama, deneyim ve hizmet tek uygulamada;
  - yumuşak köşeler, akıcı animasyon;
  - yaklaşık iki yılda kurulan oyuncu bir simge seti;
  - Seyahatler sekmesi rezervasyon listesinden "yaşayan bir programa" dönüştü;
  - tasarım, 3B ve illüstrasyon şirket içinde yapıldı.

  Kaynak: It's Nice That, 14.05.2025 (B).
- Bloomberg bu simgeleri düz tasarımdan boyutlu tasarıma geçişin parçası olarak yorumladı (13.06.2025, B).

**Hipcamp**
- Ana sayfa (T):
  - solda dar simge şeridi: Keşfet, Kaydedilenler, Seyahatler, Gelen kutusu, Ev sahipliği, Yakınımda, Destek;
  - ortada büyük başlık; altında "Varış noktası / Yol gezisi" anahtarı;
  - hap arama çubuğu ve turuncu yuvarlak düğme;
  - sıcak, illüstrasyonlu tanıtım kartları.
- Arama (T):
  - süzgeç çipleri: Süzgeçler, Sıralama, Yer türü, Olanaklar, Evcil hayvan, Anında rezervasyon;
  - sağda harita ve katman düğmesi (milli park, orman);
  - sonuç yoksa "Tam eşleşme yok" yazısı ve "Süzgeçleri kaldır" düğmesi.
- Logo yenilendi (Ü). Tanıtım ve illüstrasyonlarda el çizimi tarz var (T).

**Wanderlog** (T)
- Beyaz zemin, ortalanmış başlık, tek mercan renkli hap düğme ("Start planning").
- Tanıtım görselinde solda program listesi, sağda harita.
- App Store notlarına göre program güne ya da kategoriye göre renklendiriliyor; duraklar arası süre ve mesafe gösteriliyor (Ü).

**Partiful**
- Ana sayfa (T): siyah zemin, çok büyük ve sıkışık büyük harfli başlık, yüzen hap menü, iki düğme ("Create event", "Get the app").
- Uygulama (Pratt tasarım eleştirisi, 11.02.2025, B):
  - üç alt sekme: ana sayfa, ortada davet oluştur, profil;
  - telefon numarasıyla giriş;
  - RSVP sırası Geliyorum, Belki, Gelemem;
  - davet her kanaldan (mesaj, e-posta, Instagram, WhatsApp) paylaşılıyor.
- Aynı eleştirideki zayıf yanlar:
  - yatay kayan etkinlik satırı çok boşluk bırakıyor;
  - otomatik hatırlatma kutusu düzenlenebilir görünüyor ama değil.

**Komoot**
- Ana sayfa (T): tam ekran orman fotoğrafı, büyük beyaz başlık, koyu yeşil düğme.
- Eylül 2025 yeniden tasarımı (Ü, 15.09.2025):
  - renk, yazı tipi, simge ve illüstrasyon yenilendi;
  - aralık ve kontrast iyileştirildi;
  - rota önizlemesinde fotoğraflar öne alındı;
  - temel gezinme değişmedi;
  - 110 yüz yüze görüşme ve 3.000'den fazla anketle yapıldı;
  - "%80'den fazlası yeni tasarımı tercih etti" (şirket iddiası).

**Splitwise**
- Grup sayfasında bakiye yeşil ve kırmızı metinle gösteriliyor.
- Çok para birimli ya da kalabalık gruplarda "artı 2 bakiye daha" gibi özet çıkıyor.

Kaynak: Pratt tasarım eleştirisi, 02.2026 (B).

**Türkiye**
- Etstur ana sayfası (T):
  - plaj fotoğraflı üst alan;
  - beyaz arama kartı içinde seçim düğmeleri (Otel, Tur, Uçak, Villa, Otobüs) ve mavi kare arama düğmesi;
  - altında ünlü yüzlü kampanya "hikâye" daireleri;
  - sol üstte seyahat acentası belge numarası rozeti.
- Obilet ana sayfası (T):
  - kırmızı marka bandı;
  - simgeli hap sekmeler (Otobüs, Uçak, Otel, Araç, Feribot);
  - Nereden / Nereye ve yer değiştirme düğmesi, "Bugün / Yarın" seçimi, yeşil "Otobüs Ara" düğmesi;
  - QR kodlu uygulama bandı.
- İkisi de yoğun ve kampanya ağırlıklı.
- İkisinde de 2025–2026 için duyurulmuş bir yeniden tasarım bulunamadı.

### Varsayım
- Sayfalara masaüstünden ve oturum açmadan bakıldı. Mobil uygulamalar açılmadı; mobil bilgileri yazılardan ve App Store notlarından geliyor.
- Airbnb'nin toplam fiyat penceresinin Türkiye'deki bir kurala bağlı olup olmadığı doğrulanmadı.
- GetYourGuide, TheFork ve Trivago için güncel ve güvenilir bir tasarım kaynağı bulunamadı. Trivago'nun marka sayfası 403 döndü. Bu üçünün görünümü bu belgede değerlendirilmedi.

### Öneri (minimalist yön)

**Genel**
- Zemin kırık beyaz. Tek vurgu rengi var; renk fotoğraflardan gelir.
- Tek yazı tipi, iki ağırlık.
- Her ekranda büyük başlık ve tek birincil düğme (EKRAN'daki ortak kural: "Bir birincil eylem").
- Simgeler tek çizgi kalınlığında ve sade.
- Airbnb'nin 3B simgeleri minimalist kararla çelişir; kullanılmaz. En çok boş durumlarda tek bir sade illüstrasyon olur.
- Hareket kısa ve işlevseldir: yükleniyor, açılıyor, kaydedildi. "Hareketi azalt" ayarına uyulur.

**Ana sayfa (U-01)**
- Airbnb ve Hipcamp gibi ortada tek hap arama: Nereden | Ne zaman | Kaç kişi | Bütçe.
- Altında birkaç "his" çipi ("sakin", "doğa yürüyüşü", "göl kenarı").
- Kampanya şeridi, hikâye dairesi, ünlü yüzü yok.

**Sonuçlar (U-03)**
- Solda kartlar, sağda harita.
- Haritadaki haplarda fiyat yerine sürüş süresi ön planda: ürünün farkı menzil.
- Üstte süzgeç çipleri.
- Sonuç yoksa Hipcamp gibi "Süzgeçleri kaldır" düğmesi; "kesin eleme" uyarısıyla birlikte.

**Kart**
- 4:3 fotoğraf.
- "Doğrulandı · tarih" rozeti, sürüş süresi, hava simgesi, kişi başı tahmin.
- Kalp yerine "Plana ekle".

**Tesis sayfası (U-07)**
- Belge ve doğrulama tarihi en üstte. Etstur'daki belge rozetinin sade hâli.
- Sonra büyük fotoğraf, harita ve kurallar.

**Grup planı (U-15)**
- Wanderlog gibi: solda program, sağda harita.
- Masrafta Splitwise gibi bakiye bir bakışta. Yalnız renge güvenilmez; "+ / −" işareti ve "alacaklısın / borçlusun" metni olur (erişilebilirlik).

**Davet sayfası (U-16)**
- Partiful gibi tek sayfa: büyük plan adı, tarih ve yer durumu, kim geliyor, üç RSVP düğmesi.
- Uygulama indirmeden katılım.
- Görsel dil parti değil, doğa: bölge fotoğrafı ve sade yazı.

**Giriş ve tek işlemli sayfalar (uygulandı, 20.12.2026)**
- Kalıp: geniş ekranda yarı yarıya bölge fotoğrafı ve form; dar ekranda üstte fotoğraf şeridi. Ayrıntı: [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md) §2.2.
- Görseller sade doğa ve konaklama sahneleri: sisli göl, sisli sabahta kamp, kıyıda ve gece ormanda çadırlar. Hepsi Pexels Lisansı ile; sahip seçti (20.12.2026). Kaynak listesi: [packages/auth-layout/FOTOGRAF_KAYNAKLARI.md](packages/auth-layout/FOTOGRAF_KAYNAKLARI.md).
- Giriş sayfalarında geniş ekranda sessiz, döngülü bir doğa videosu (sahip kararı, 20.12.2026). Dar ekranda, hareket azaltmada ve veri tasarrufunda poster karesi; durdurma düğmesi var.
- Form klasik giriş sayfası gibi: başlık, e-posta, tam genişlikte "Devam et"; panelde "veya" çizgisi ve "Google ile devam et". Parola alanı o gün yoktu; 21.12.2026'dan beri kullanıcı adı ve şifre alanı var, ardından doğrulayıcı kodu (karar 30; UYGULAMA_DENETIM_RAPORU §18).
- Sayfada fotoğrafçı satırı yok (sahip kararı, 20.12.2026).
- Renk fotoğraftan gelir. Arayüzde tek vurgu rengi (airbnb paletinin ana tonu; EKSIKLER karar 29) yalnız birincil düğmede ve bağlantıda.
- **Öneri:** Pilot bölgelerde kendi çekimimiz olunca stok fotoğraflar değiştirilsin.

**Mobil**
- Alt menü EKRAN §2'deki kararla aynı: Keşfet, Planlar, Bildirimler, Hesap.
- Seçenek: Partiful gibi ortada "Yeni plan" düğmesi.

**Koyu tema**
- Ortak kural (EKRAN). Renk değerleri baştan açık ve koyu iki takım olarak tanımlanır.

**Vurgu rengi seçenekleri** (marka adı seçilmediği için geçici):

| Seçenek | Çağrışım | Örnek | Not |
|---|---|---|---|
| A. Koyu orman yeşili | Doğa, outdoor, sakinlik | Komoot | Minimalist zeminle en sakin seçenek. Öneri bu. |
| B. Kamp ateşi turuncusu | Sıcaklık, kamp | Hipcamp, Wanderlog | Dikkat çekici; uyarı rengiyle karışabilir. |
| C. Göl mavisi | Sapanca, İğneada, su | — | Bağlantı ve bilgi rengiyle karışabilir. |

**Yazı tipi**
- Türkçe karakterleri (ğ, ş, ı, İ) tam destekleyen tek bir sans-serif. Adaylar Geist ve Inter.
- Destek, seçimden önce örnek metinle denenecek.
- Yazı tipi kendi sunucumuzdan sunulur. Böylece dış font servisine istek gitmez, CSP sıkı kalır.

### Açık soru
- Vurgu rengi A mı, B mi, C mi? Marka adı seçilene kadar geçici mi kalsın?
- Haritadaki haplarda sürüş süresi mi, fiyat mı önde olsun?
- Ana sayfada "his" çipleri mi, AI'ya serbest cümle kutusu mu, ikisi birlikte mi?

## 3. Yönetim paneli (admin)

### Doğrulanmış

**Shopify admin, yeni görünüm** (Ü; sayfadaki tarih 24.09.2026)
- Kenar menü koyu ve simgelere daralabiliyor.
- Arama, bildirim ve mağaza seçici üst çubuktan kenar menüye taşındı.
- Her sayfa en önemli bilgiyle başlıyor.
- Yazılı ilkeler: odak, doğrudanlık (nesnenin üstünde çalışma), katman azaltma, kişilik, ileriye hazırlık.
- AI yardımcısı kısa işlerde yüzen sohbet; uzun işlerde yan panel.
- Kullanıcıların alışkanlıklarına dokunmadan yenilemek açık hedef.

**Shopify Polaris "Pro" tasarım dili** (arama özeti; sayfa başka adrese yönlendiği için okunamadı)
- Hedef verimlilik.
- Yoğunluk artarken kullanılabilirlik korunur.
- Görsellerin bir anlamı olur.

**Linear** (Ü)
- 12.03.2026 yenilemesi:
  - daha sakin ve tutarlı arayüz;
  - kenar menü, hedefe varıldıktan sonra öne çıkmasın diye soluklaştırıldı;
  - küçük simgeler, soluk pasif metin, daha çok dikey boşluk.
- 16.10.2025'te mobil uygulama yeniden tasarlandı.

**Stripe** (Ü; destek sayfası Mayıs 2024 ve güncel belgeler)
- Kenar menüde "Kısayollar": sabitlenen ve son ziyaret edilen sayfalar.
- Ürünler ayrı bölümde; az kullanılanlar "Daha fazla" menüsünde.

**Airbnb ev sahibi uygulaması** (Ü, Mayıs ve Yaz 2025)
- Uygulama "Bugün" sekmesiyle açılıyor: rezervasyonlar bir bakışta.
- Takvimde saat saat günlük görünüm var; fiyat ve kurallar takvimden ayarlanıyor.
- Araçlar beş sekmede.

**Ingot UI** (MCP, salt okunur)

On bir sistem var; Loopo ücretsiz, gerisi Pro. Bize uygun olanlar:

| Sistem | Tanımı | Vurgu, yazı tipi | Bizde nereye uyar | Not |
|---|---|---|---|---|
| Loopo (ücretsiz) | Sıcak analitik, yumuşak yüzeyler | #fd4b23, Geist | Temel kabuk ve bileşenler | Token dosyasında koyu tema değerleri var; kurallar "şimdilik yalnız açık" diyor (çelişki, doğrulanacak) |
| Axon (Pro) | Yoğun veri, sakin çerçeve | #0f766e, Geist | Liste ve ayrıntı sayfalarının görünümü | Yalnız açık tema |
| Vantage (Pro) | Admin bir bakışta | #e11d48, Geist | Genel bakış | Yalnız açık tema |
| Veriq (Pro) | Güven ve doğrulama | #4f46e5, Geist + Inter | Dört göz ve belge doğrulama (A-04, A-05) | Yalnız açık tema |
| Auton (Pro) | Otomasyon kontrol odası | #2563eb, Geist | Arka plan işleri (ADM-10) | Yalnız açık tema |
| Hue (Pro) | AI ajan değerlendirmesi | #20b65a, Inter | AI işleri ve maliyet | Yalnız açık tema |

Pro sistemlerin kuralı: "bileşenleri başka renklerle yeniden boyama".

Aynı gün yapılan önceki inceleme:
- Pro dosyalarda çok sayıda satır içi stil var; bu, sıkı CSP ile çakışır.
- Lisansın 8.3. maddesi, yazılı izin olmadan Pro kodun herkese açık depoya konmasına izin vermiyor.

### Varsayım
- Türkiye'deki yönetim ve satıcı panelleri giriş gerektirdiği için incelenmedi.
- Shopify ve Pratt sayfalarının tarihleri alt ajanın sayfa okumasından alındı.

### Öneri (minimalist admin)

**Çerçeve** (Linear ve Shopify çizgisi)
- Sakin, simgelere daralabilen kenar menü. EKRAN §3'teki menü grupları korunur: sayfa saklanmaz.
- Üstte konum yolu ve ⌘K arama.
- İçerik açık zeminde, ince çizgili kartlarla.
- Vurgu rengi web ile aynı token'dan gelir.

**Genel bakış (A-01)**
- Airbnb'nin "Bugün" sekmesi gibi bir iş listesiyle açılır. Grafikler sonra gelir. Listede:
  - bekleyen dört göz onayları;
  - süresi yaklaşan belgeler;
  - başarısız arka plan işleri;
  - SLA'sı yaklaşan bildirimler;
  - AI bütçesi.

**Kısayollar**
- Stripe gibi sabitlenen ve son açılan sayfalar kenar menüde durur.

**Yoğunluk**
- Tablolarda sıkı satır (Polaris Pro çizgisi).
- Ayrıntı sayfasında üstte ad, durum, engel ve sıradaki adım; bu, mevcut kuralla aynı.

**Ingot**
- Temel Loopo olsun. Vurgu rengi token değeriyle web rengine çekilir. Loopo'nun kuralı yalnız `--fu-*` token kullanmak; token değerini değiştirmek bu kurala aykırı değil.
- Axon (sakin çerçeve) ve Veriq (doğrulama ekranları) yalnız görsel referans olsun.
- Bu öneri aynı günkü önceki incelemeyle aynı yönde.

**Koyu tema**
- Shopify gibi kenar menü koyu, içerik açık olabilir. Tam koyu tema Loopo token'larıyla sonra eklenir.

**AI yardımcısı**
- Yönetimde ileride AI yardımcısı olursa Shopify gibi yan panelde çalışır. Şimdilik kapsam dışı.

### Karar (sahip, 19.12.2026) ve uygulanışı (ADM-S)
- **Vurgu rengi:** ~~A. Orman yeşili~~ → ~~Okyanus mavisi~~ (sahip, 20.12.2026: "yeşil kullanma") → **airbnb paletleri** (sahip, 21.12.2026: "mavi istemiyorum, Airbnb paletlerini kullan"; EKSIKLER karar 29). Panelde ana renk `#872B48`, menü koyu bordo `#481E33`; sitede ana renk `#B92847`. Token değerleri `apps/admin/styles/ingot/travel.css`'te; `loopo.css` Ingot'tan geldiği gibi kalır.
- **Kenar menü:** koyu menü, açık içerik. Açık temada da menü koyu kalır; içerik açık ya da koyu temaya uyar.
- **Ingot:** sahip kullanım izni olduğunu bildirdi ("izin verdim, iznim var"). Loopo kabuğu `scaffold_screen` ile alındı (`apps/admin/components/ingot/`). Kayıt: [EKSIKLER](EKSIKLER_VE_GELISTIRME_PLANI.md) karar kaydı.
- **Ana sayfa araması (web):** ikisi birlikte (hap biçimli arama + his çipleri + AI cümle kutusu). W-1'de uygulanır.
- **CSP ile uyum:** panel statik HTML olarak sunulur ve `style-src 'self'` altında çalışır; HTML'de `style` özniteliği ve `<style>` yok, satır içi betikler özetle izinli (`lib/static-output.test.ts`). Simgeler `dangerouslySetInnerHTML` yerine JSX yollarıyla çizilir (WEB-01).
- **Mobil (375 px):** kenar menü yatay sekme şeridine döner.

### Açık soru
- ~~Ingot lisansı~~ ve ~~admin kenar menüsünün rengi~~: 19.12.2026'da karar verildi (yukarıda).

## 4. Ortak tasarım temeli (üç yüzey)

### Öneri
- **Tek token takımı:** renk, yazı, köşe, gölge ve aralık web, mobil ve adminde aynı adlarla tanımlanır.
  - Web ve admin Tailwind v4 ile aynı CSS değişkenlerini okur.
  - Mobil (Expo) aynı değerleri bir JSON'dan alır.
  - Mobil stil kütüphanesi kararı açık.
- **Bileşenler:** erişilebilir, stilsiz temel bileşenler (Radix ya da Base UI) ve sınıfla stil. Satır içi stil yok (CSP; WEB kontrolleri).
- **Erişilebilirlik:**
  - 44 px dokunma alanı;
  - AA kontrast;
  - "Hareketi azalt" ayarına uyum;
  - landmark ve atlama bağlantısı (EKRAN'daki mevcut kurallar).
- **Dış istek yok:** yazı tipi, simge ve görseller kendi sunucumuzdan.

### Açık soru
- ~~Yazı tipi Geist mi, Inter mi?~~ Karar verildi (20.12.2026): Inter.

## 5. Sıradaki adımlar

- ~~**Sahibin kararları:** vurgu rengi, admin kenar menüsünün rengi, Ingot lisans yolu.~~ Verildi (19.12.2026).
- ~~**ADM-S** (admin kabuğu ve MFA'lı giriş)~~: yapıldı (19.12.2026). Ekran görüntüleri: `docs/denetim/2026-12-19/`.
- **Yazı tipi:** Inter (sahip, 20.12.2026). Web, admin ve mobilde ortak token; dosyalar kendi sunucumuzdan sunulur, dış yazı tipi servisi yok. Web W-1'de geçer; panel sonraki admin dilimine kadar sistem yazı tipiyle.
- **W-1** (tasarım sistemi ve ana sayfa): token dosyası, ana sayfa ve sonuç sayfası; 2. ve 4. bölümlere göre.
- **Mobil:** web token'ları kesinleşince MOB-1.

## 6. Sahibin gösterdiği üç referans ve sitenin ilk ekranı (20.12.2026)

Sahip üç bağlantı gösterdi: panel girişi için bir giriş sayfası ("burası gibi; sağda solda boş yerde göndereceğim fotoğraflar"), site için bir ana sayfa ("bu da tasarım, web tarafı") ve bir açık kaynak yönetim paneli şablonu ("lazım olur mu bilmiyorum"). Üçünden de yalnız yerleşim ve his alındı; kod, görsel ve ikon alınmadı, hiçbir şey indirilmedi.

### Doğrulanmış

Tarayıcıda görülenler (erişim 20.12.2026):

- **Referans 1, panel girişi:** https://admin.staybnb.reactbd.com/login
  - beyaz sayfa, ortada 480 px genişliğinde kart (köşe yarıçapı 24 px);
  - kartta ortalı logo, ortalı ve kalın başlık (26 px), 48 px yüksekliğinde alanlar ve düğme, "veya" ayırıcısı, çerçeveli Google düğmesi;
  - giriş e-posta ve parolayla; kartın sağı ve solu boş.
- **Referans 2, site:** https://chisfis-nextjs.vercel.app/
  - üst çubuk; solda büyük başlık (72 px), açıklama ve düğme; sağda üç fotoğraflı kolaj;
  - altında sekmeler ve hap biçimli arama (yer | tarih | kişi | yuvarlak arama düğmesi);
  - sonra bölümler: varış yeri kartları, öne çıkan konaklamalar (süzgeç çipleri, dört sütun kart), nasıl çalışır, bülten, blog.
- **Referans 3, panel şablonu:** https://github.com/TailAdmin/free-nextjs-admin-dashboard
  - lisans MIT (depodaki LICENSE dosyası); Next.js 16, React 19, Tailwind v4;
  - ücretsiz sürümün yanında ücretli bir sürümü var.
- Referans 1 ve 2 satılan şablonlardır; fiyat ve lisans ifadeleri §7'de.
- Bizim durumumuz: panel girişi 20.12.2026'da kartlı düzene (iki yanda fotoğraf) geçmişti; sahip 21.12.2026'da bunu reddetti. Şimdi solda tek fotoğraf, üstünde yarı saydam katmanda uygulamayı anlatan kısa yazı, sağda form kartı var (EKRAN_VE_DETAY_PLANI §2.2; görüntüler `docs/denetim/2026-12-21/`). `foto-62…71` eski düzeni gösterir. Sitenin ana sayfası hâlâ iskelet (başlık ve etiket sözlüğü listesi).

### Varsayım

- Referans 1 ve 2 satın alınmadığı için koddan ve görselden uzak duruldu (§7).
- 20.12.2026'daki "sağda solda fotoğraflar" sözü iki yanda fotoğraf diye yorumlanmıştı; yanlıştı (sahip, 21.12.2026: "bir tarafa resim olacak").
- Sahibin "iki kadın vardı" dediği fotoğraf `kapida-bavul` çıktı; sahip 21.12.2026'da gönderdi ve kullanıldı (EKSIKLER §5 karar 22).

### Öneri

- **Panel girişi:** solda tek fotoğraf, sağda kart; ince yazı, 40 px alan ve düğme, yalnız SSO. Uygulandı (21.12.2026). Kalın punto bütün uygulamada yasak (EKSIKLER §5 karar 21), bu yüzden referanstaki kalın ve büyük seçenek düştü.
- **Sitenin ilk ekranı (U-01), kod yazılmadan önceki plan:**
  1. Üst çubuk: marka, "Keşfet", "Grup planı", "Tesisler"; sağda dil ve "Giriş yap".
  2. Solda başlık ("Bu hafta sonu nereye?"), tek cümle açıklama ve "Nasıl çalışır" bağlantısı; sağda kendi fotoğraflarımızdan üçlü kolaj.
  3. Kolajın altına taşan hap biçimli arama: Nereden | Ne zaman | Kaç kişi | Bütçe ve yuvarlak arama düğmesi (19.12.2026 kararı).
  4. Altında his çipleri ve AI cümle kutusu ("AI" etiketiyle; LLM yalnız niyeti yapılandırır, plan ve fiyat uydurmaz).
  5. Sayfanın devamı: üç hazır hafta sonu planı, pilot bölgeler (Sapanca–Kartepe, İğneada), üç adımda nasıl çalışır, grup planı, doğrulanmış tesis notu (belge ve tarih), alt bilgide gizlilik ve hizmet sözleşmesi.
  - Taslak: `foto-72-web-ana-sayfa-taslak-A-B.jpg` (durağan taslak; uygulama kodu değil). A ince ve küçük, B referanstaki gibi kalın ve büyük (EKSIKLER §5 karar 23). Yalnız açık tema ve 1440 px çizildi.
  - Kartlarda fiyat, puan ve sayı yalnız veritabanındaki doğrulanmış değerlerden gelir; değer yoksa alan gösterilmez.
  - Referansta olup bizde olmayacaklar (kapsam dışı): para birimi seçici, "ev sahibi ol", araç, uçuş ve emlak sekmeleri, video ve blog bölümleri.
  - Sıra (W-1): airbnb site paleti belirteç dosyası, üst çubuk ve alt bilgi, ana sayfa, sonuç sayfası. Ön koşullar: genel API'nin radar uçları ve Inter yazı tipi dosyaları (indirme izni ayrıca istenir).
- **Referans 3:** alınmasın. Panelde satın alınmış Ingot UI var; ikinci bir bileşen takımı iki ayrı görünüş ve yeni bağımlılıklar getirir. MIT lisansı ileride tek bir ekranın alınmasına izin verir; o zaman lisans ve kaynak karar kaydına yazılır (EKSIKLER §5 karar 24).

### Açık soru

- Sitenin ilk ekranının yerleşimi (karar 23); yazı kalın olmayacak.
- Paneldeki üç fotoğrafın sayfalara dağılımı bir yorumdur (EKRAN_VE_DETAY_PLANI §2.2); sahip başka bir dağılım isteyebilir.

## 7. Hazır şablon seçenekleri (20.12.2026)

Sahip, §6'daki üç bağlantıyı bir yapay zekâ asistanına yaptırdığı şablon araştırmasından aldığını söyledi ("Airbnb tarzı şablon lazım, Next.js olabilir, paralı olabilir; ön yüz için, admin için de olsun"). Listedeki altı şablonun satış sayfalarına bakıldı. Hiçbir şey satın alınmadı, indirilmedi, hesap açılmadı.

Bizim yığın (depodan): site ve panel Next.js 16 ve React 19; panel Tailwind v4, Base UI ve satın alınmış Ingot UI; API NestJS 12. Site henüz Tailwind kullanmıyor.

### Doğrulanmış

Satıcıların kendi sayfaları (erişim 20.12.2026). Fiyatlar o günkü sayfa fiyatıdır; yığın bilgisi satıcının beyanıdır.

| Şablon | Ne veriyor | Fiyat | Yığın | Sayfadaki lisans ifadesi | Bize uyumu |
|---|---|---|---|---|---|
| Staybnb | Site, panel ve API birlikte (kiralama pazaryeri) | 69,99 $ | Site: Next.js 16, React 19, Tailwind. Panel: Vite, React 19, shadcn/ui. API: Express 5, Prisma 7, PostgreSQL | "Template license for one end product"; tam metin sayfada yok (doğrulanamadı) | Site kısmı uyar. Panel ve API uymaz: bizde Next.js + Ingot ve NestJS var |
| Chisfis | Yalnız ön yüz; arka uç ve veritabanı yok | 39 $ (Regular), 900 $ (Extended) | Next.js 16; ayrıca düz HTML sürümü (Tailwind CSS 4, Alpine.js). Son güncelleme 27.10.2026 | Regular: tek son ürün, son kullanıcıdan ücret alınmayan. Extended: son kullanıcıdan ücret alınabilen | Uyar; arka uca karışmaz. Next.js sürümündeki Tailwind sürümü: doğrulanamadı |
| Sojourn (20 şablonluk paketin içinde) | 11 sayfalık seyahat uygulaması ekranları ve genel panel takımı | 129 $, tek ödeme | Next.js 16, React 19, Tailwind v4; Radix UI ve Base UI sürümleri | Ticari lisans, sınırsız proje; şablon olarak yeniden satış ve dağıtım yasak | Yığına en yakın olan. Tanıtım sayfası değil, uygulama içi ekranlar |
| TripNest | Site, kullanıcı paneli, yönetim paneli (yalnız ön yüz) | 45 $ | Next.js 14, Tailwind, shadcn/ui. Tek sürüm: v1.0.0, 19.03.2024 | Sayfada lisans metni yok (doğrulanamadı) | Uymaz: eski Next.js, 2024'ten beri güncelleme kaydı yok |
| Minimal | Yönetim paneli takımı | 69 $, 129 $, 599 $ (üç plan; her biri tek son ürün) | MUI tabanlı | Hangi planın ticari kullanımı kapsadığı sayfa metninden ayırt edilemedi (doğrulanamadı) | Uymaz: MUI, Tailwind ve Ingot ile ayrı bir dünya |
| TailAdmin | Yönetim paneli şablonu | Ücretsiz sürüm; ücretli paketler 149 $, 289 $, 699 $ | Next.js 16, React 19, Tailwind v4 | Ücretsiz sürüm MIT | Yığına uyar; Ingot ile aynı işi yapar |

Satış sayfaları:
- Staybnb: https://buymeacoffee.com/reactbd/e/559683 (sayfada "3 people bought this" yazıyor)
- Chisfis: https://themeforest.net/item/chisfis-online-booking-nextjs-template/43399526 (sayfada 931 satış)
- Sojourn: https://shadcndashboard.com/templates/sojourn ve https://shadcndashboard.com/pricing
- TripNest: https://sleek-templates.vercel.app/explore/tripnest-nextjs-accommodation-booking-template-user-dashboard-and-admin-dashboard
- Minimal: https://minimals.cc/
- TailAdmin: https://tailadmin.com/pricing ve https://github.com/TailAdmin/free-nextjs-admin-dashboard

Depomuz GitHub'da herkese açık (`gh repo view`, 20.12.2026).

### Varsayım

- "Tek son ürün" lisanslarının (Staybnb, Chisfis Regular) rezervasyon ya da komisyon geliri olan bir siteyi kapsayıp kapsamadığı satıcı sayfalarından anlaşılmıyor **[HUKUK-UZMAN]**.
- Bugün son kullanıcıdan ücret almıyoruz (affiliate yönlendirme); platform içi ödeme ertelenenler listesinde. Ödeme açılırsa Chisfis'te Extended lisans gerekebilir **[HUKUK-UZMAN]**.

### Öneri

- **Site:** Chisfis. Sahibin beğendiği görünüm bu; yalnız ön yüz olduğu için bizim API'mize ve veri modelimize dokunmaz; fiyatı en düşük olan.
  - Satın alınırsa yalnız gereken sayfalar alınır (ana sayfa, liste, detay, haritalı arama); renkler airbnb site paletine, görseller kendi kataloğumuza çevrilir; para birimi seçici, "ev sahibi ol", araç ve uçuş sekmeleri alınmaz.
  - Satın alınmazsa aynı yerleşim kendi kodumuzla yazılır (§6'daki plan ve taslak). Daha uzun sürer; lisans sorusu doğmaz.
- **Panel:** bir şey alınmasın. Yirmi sayfalık panel Ingot UI ile yazıldı; ikinci bir takım iki ayrı görünüş getirir. Staybnb'den yalnız giriş sayfasının yerleşimi örnek alındı (uygulandı). TailAdmin'den ileride tek bir ekran (ör. takvim) gerekirse MIT ile alınabilir.
- **Staybnb'nin kodu alınmasın:** API'si Express ve Prisma, paneli Vite; iş kuralları ev sahibi, cüzdan ve ödeme üzerine. Bunlar bizde ya farklı ya ertelenmiş.
- **Sojourn ikinci seçenek:** lisansı en geniş, yığına en yakın. Kullanıcının kendi ekranları (planlarım, favoriler, mesajlar) için işe yarar; ana sayfa için değil.
- **TripNest ve Minimal önerilmez.**
- Asistanın önerisi "Chisfis + TailAdmin + NestJS" idi; bizim önerimiz "Chisfis + Ingot (eldeki panel) + NestJS".
- **Satın almadan önce çözülmesi gereken:** depo herkese açık. Satın alınan şablonun kodu açık depoya konursa yeniden dağıtım sayılabilir **[HUKUK-UZMAN]**. Önce depo gizli yapılmalı ya da şablon kodu ayrı, gizli bir yerde tutulmalı.
- Alınan her kod güvenlik P0 kontrollerinden, bağımlılık ve lisans kapılarından ve testten geçer; kaynağı ve lisansı karar kaydına yazılır. Satın alınmamış şablondan kod ya da görsel alınmaz.

### Açık soru

- Site için şablon satın alınsın mı, alınacaksa hangi lisansla (EKSIKLER §5 karar 25)? Satın alma ve hesap açma sahibin işidir.
- Depo gizli yapılacak mı?

## Kaynaklar (erişim 18.12.2026)

Tarayıcıda görülenler (T):
- https://www.airbnb.com.tr/ ve https://www.airbnb.com.tr/s/Sapanca/homes (Ü)
- https://www.hipcamp.com/en-US ve arama sayfası (Ü)
- https://wanderlog.com/ (Ü)
- https://partiful.com/ (Ü)
- https://www.komoot.com/ (Ü)
- https://www.etstur.com/ (Ü)
- https://www.obilet.com/ (Ü)

Yazılar ve belgeler:
- https://www.itsnicethat.com/articles/airbnb-app-redesign-140525 (B, 14.05.2025)
- https://9to5mac.com/2025/05/13/airbnb-app-redesign-services-experiences-originals/ (B, 13.05.2025)
- https://www.bloomberg.com/news/articles/2025-06-13/apple-airbnb-ditch-flat-app-icons-for-new-3d-ui-design (B, 13.06.2025)
- https://www.airbnb.com/d/mayhostnews (Ü, Mayıs 2025)
- https://news.airbnb.com/en-uk/2025-summer-release-now-you-can-airbnb-more-than-an-airbnb (Ü, 2025)
- https://www.hipcamp.com/journal/company-news/an-updated-logo-for-hipcamp (Ü)
- https://apps.apple.com/us/app/wanderlog/id1476732439 (Ü)
- https://ixd.prattsi.org/2025/02/design-critique-partiful/ (B, 11.02.2025)
- https://ixd.prattsi.org/2026/02/design-critique-splitwise-mobile-app/ (B, 02.2026)
- https://newsroom.komoot.com/254252-komoot-unveils-modern-design-as-part-of-ambitious-product-roadmap/ (Ü, 15.09.2025)
- https://www.shopify.com/blog/admin-new-look (Ü)
- https://polaris.shopify.com/design/pro-design-language (Ü; yönlendirme nedeniyle okunamadı, arama özeti)
- https://linear.app/changelog/2026-03-12-ui-refresh (Ü, 12.03.2026)
- https://linear.app/changelog/2025-10-16-mobile-app-redesign (Ü, 16.10.2025)
- https://support.stripe.com/questions/dashboard-update-may-2024 (Ü, Mayıs 2024)
- https://docs.stripe.com/dashboard/basics (Ü)
- https://careers.trivago.com/how-the-new-trivago-logo-and-brand-identity-came-to-life/ (Ü; 403, okunamadı)
- Ingot UI MCP: `list_design_systems`, `get_design_system` (loopo, axon, vantage, veriq) (Ü)
