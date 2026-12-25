# Uygulama denetim raporu: gerçek ekranlar, sayfa sayfa

**Tarih:** 18.12.2026
**Kod sürümü:** `ac9942b`
**Kurallar:** ürün geliştirme kurallarının 30–47. maddeleri (gerçek uygulama denetimi)
**Bu denetimde kod değiştirilmedi.**
**Ek tur (19.12.2026):** admin paneli, `adm-s` dalı (ADM-S dilimi); sonuçlar [9. bölüm](#9-admin-paneli-denetimi-19122026-adm-s).

Bu rapor uygulamayı gerçekten çalıştırıp ekranları tek tek gezerek hazırlandı. Kanıt ekran görüntüleri `docs/denetim/2026-12-18/` klasöründe. Raporda token, giriş kodu, imza ve oturum değeri yok; gerekli yerlerde `***` ile maskelendi.

Platform durumu:
- **Admin paneli ve mobil uygulama henüz yazılmadı.** Bu yüzden "Erişilemedi / henüz yok" olarak geçiyorlar ve puanlanmadılar (7. bölüm).
- **Web bugün plandaki ilk dilimden (W-1) önceki "yürüyen iskelet" aşamasında.** Admin → web → mobil sırasında web henüz başlamadı ([docs/53-uygulama-plani.md](docs/53-uygulama-plani.md)).

Bulgular bu bağlamda okunmalı. Çoğu "bozuk" değil, "henüz yapılmadı" anlamına geliyor. İkisi ayrı ayrı işaretlendi.

---

## İlerleme takibi (madde 45)

Yeni bir oturum buradan devam eder.

| Bölüm | Durum |
|---|---|
| Ortamı kur, uygulamayı çalıştır | Doğrulandı |
| Ekran envanteri (madde 31) | Doğrulandı |
| Ana sayfa | Doğrulandı |
| Tesis listesi | Doğrulandı |
| Tesis detayı (6 kayıt) | Doğrulandı |
| Giriş (e-posta, kod, davet, girişli, çıkış) | Doğrulandı |
| 404 ve hata sayfası | Doğrulandı |
| Paylaşım kartı (OG) ve dış yönlendirme (`/r`) | Doğrulandı |
| Yerel API belgesi (iç araç) | Sorun bulundu |
| Backend'in verdiği ama web'de olmayan adresler | Doğrulandı (404) |
| Mobil (375 px), tablet (768 px), koyu tema, klavye | Doğrulandı |
| Admin paneli | Doğrulandı (19.12.2026, 9. bölüm; ADM-10 24. bölüm; ADM-01, ADM-02, ADM-03 25. bölüm, 24.12.2026) |
| Fotoğraflı giriş sayfaları (web 4, panel 2) | Doğrulandı (20.12.2026, 11. bölüm); web formunun başarılı yolu denenmedi |
| Mobil uygulama | Erişilemedi / henüz yok |
| Dünya kıyası | Doğrulandı (3 araştırma, erişim 18.12.2026) |
| Rapor | Tamamlandı |

**Yarım kalan iş yok.** Mobil yazıldığında 7. bölümdeki kontrol listesiyle aynı denetim tekrarlanır; admin paneli her dilimde yeniden gezilir (9. bölüm).

---

## 0. Ortam ve yöntem

### Doğrulanmış

**Çalışan parçalar (hepsi bu bilgisayarda yerel):**
- PostgreSQL ve Valkey (Apple `container`);
- API: derlenmiş `dist`, port 8080;
- arka plan işçisi (worker);
- web: `next dev`, Turbopack;
- yerel e-posta kutusu (`.local/mail`);
- kendi tarayıcı panelim: masaüstü 1024 px, mobil 375×812, tablet 768×1024; koyu tema isteği de denendi.

**Veri:** `pnpm db:seed` ile yüklenen sentetik `[TEST]` kayıtlar: 7 tesis (6'sı yayında), 4 ünite, 6 fiyat gözlemi, 8 iletişim kanalı, 8 dış bağlantı. Gerçek müşteri verisi yok, dış servis çağrısı yok, LLM yok.

**Roller:**
- anonim ziyaretçi;
- davetli kullanıcı: `@example.test` alan adlı yerel test hesabı, komut satırından üretilen tek kullanımlık kapalı beta davetiyle açıldı.

Misafir üye ve admin rolleri için ekran yok.

**Kanıt yöntemi:**
- her sayfada ekran görüntüsü ve sayfa metni;
- Network ve konsol kaydı;
- form gönderimi;
- `curl` ile HTTP durum kodu ve başlıklar.

**Ortam sorunu (D-06):** Yerel geliştirme `.env` dosyasında `PAYOUT_KEK_VERSION` eksik olduğu için API ilk denemede açılmadı ("Yapılandırma eksik"). API, yalnız o sürecin ortamına verilen geçici bir değerle başlatıldı; `.env` dosyası açılmadı ve değiştirilmedi.

### Varsayım
- Web geliştirme modunda çalıştı. Hız ölçümleri ve önbellek davranışı üretim derlemesinde farklı olabilir (Y-01 ve D-05 bu yüzden "üretimde doğrulanmalı" diye işaretli).

### Açık soru
- Üretim derlemesi (`next build && next start`) ile aynı denetimin tekrarı. Bu turda yapılmadı.

---

## 1. Kısa sonuç

1. **Backend ile ekran arasında büyük boşluk var (K-01).** Kullanıcı API'sinde 101 işlem var; web bunların yalnız 8'ini kullanıyor (%7,9). Ürünün çekirdeği hiçbir ekranda yok:
   - Weekend Radar araması;
   - plan detayı;
   - grup planı;
   - masraf defteri;
   - bildirimler;
   - hesap yönetimi;
   - AI.

   Bugün bir ziyaretçi yalnız tesis kataloğunu görebiliyor ve giriş yapabiliyor.
2. **Mevcut ekranlar teknik olarak sağlam:**
   - güvenlik başlıkları ve nonce'lu CSP var;
   - form alanlarının etiketleri doğru;
   - klavye odağı görünüyor;
   - 404 ve hata sınırı çalışıyor;
   - 375 px'te yatay taşma yok;
   - hatada "Yeniden dene" sayfayı toparlıyor.
3. **Ürün olarak kullanıma hazır sayfa yok.** Nedenleri:
   - tasarım sistemi ve gezinme yok, ana sayfa geliştirici iskeleti (Y-02, Y-03);
   - tesis detayında iletişim ya da rezervasyon yolu yok (K-03);
   - backend'in e-postayla gönderdiği giriş bağlantısı ve davet bağlantısı 404'e gidiyor (K-02).
4. **Gerçek bir hata:** Katalog önbelleği ilk açılışta 7 gün eski veriyi gösterdi (Y-01). Kaldırılan bir tesisin bir süre görünmeye devam etmesi riski taşıyor.
5. **İç araç bozuk:** Yerel API belgesi (Swagger UI) boş açılıyor (O-07).

**Önce düzeltilmesi gerekenler** (sıra sahibin kararı; plan sırası Codex → admin → web → mobil):

| Sıra | İş | Bulgular |
|---|---|---|
| 1 | Giriş bağlantısı ve davet sayfası | K-02 |
| 2 | Tesis sayfasını tamamlama: iletişim kanalları, dış bağlantılar, "Bu bilgi yanlış", konum | K-03, Y-07, O-01 |
| 3 | Önbellek tazeliği ve kaldırma | Y-01 |
| 4 | Tasarım sistemi ve ana sayfa (W-1) | Y-02, Y-03 |
| 5 | Giriş sonrası akış, bekleme listesi, hukuki metinler | Y-04, Y-05, Y-06 |
| 6 | Yerel API belgesi: küçük iş, Codex denetiminden önce yapılabilir | O-07 |

---

## 2. Ekran envanteri (madde 31)

### Çalışan uygulamada bulunan ekranlar

| # | Ekran | Platform | Adres | Rol | Açıldı mı | Sınıf (madde 46) |
|---|---|---|---|---|---|---|
| P1 | Ana sayfa | Web | `/` | Herkes | Evet | Yeniden tasarlanmalı |
| P2 | Tesis listesi | Web | `/tesisler` | Herkes | Evet | Fonksiyonel eksikler var |
| P3 | Tesis detayı | Web | `/tesisler/{id}` | Herkes | Evet; 6 kayıt (f01–f06) ve 2 hatalı id | Fonksiyonel eksikler var |
| P4 | Giriş | Web | `/giris` | Ziyaretçi, kullanıcı | Evet; 5 durum | Fonksiyonel eksikler var |
| P5 | Sayfa bulunamadı | Web | Her bilinmeyen adres | Herkes | Evet | Küçük iyileştirme gerekli |
| P6 | Hata sayfası | Web | API kapalıyken | Herkes | Evet | Küçük iyileştirme gerekli |
| P7 | Paylaşım kartı | API | `/og/trips/{id}.png?sig=***` | Bağlantıyı alan herkes | Evet | Küçük iyileştirme gerekli |
| P8 | Dış bağlantı yönlendirmesi | API | `/r/{token}` | Herkes | `curl` ile (302) | Kullanıma hazır; ama hiçbir ekranda bağlantısı yok |
| P9 | Yerel API belgesi | İç araç | `127.0.0.1:8088` | Geliştirici | Evet | Fonksiyonel eksikler var |

### Backend'in bağlantısını verdiği ama web'de olmayan adresler (hepsi 404, doğrulandı)

| Adres | Nereden geliyor | Bulgu |
|---|---|---|
| `/giris/baglanti#***` | Giriş kodu e-postası (`login_code@2`, D2-01) | K-02 |
| `/j/{token}` | Davet bağlantısı (`apps/api/src/modules/trips/invite-token.ts:28-30`) | K-02 |
| `/gizlilik`, `/aydinlatma`, `/cerezler`, `/kvkk`, `/kosullar`, `/sss`, `/hakkimizda`, `/iletisim` | Giriş formundaki KVKK cümlesi bunlara işaret etmeli | Y-06 |
| `/plan/x`, `/planlar` (W-4'te açıldı), `/hesap`, `/bildirimler`, `/radar` | Ürün akışlarının olası adresleri (denendi) | K-01 |
| `/robots.txt`, `/sitemap.xml`, `/favicon.ico`, `/manifest.webmanifest` | Site temel dosyaları | O-10 |

### Henüz yazılmamış ekranlar (Erişilemedi / henüz yok)

- **Web:** API ve PRD'ye göre en az 27 kullanıcı ekranı. Liste Ek A'da. Plan dilimleri W-2…W-9.
- **Admin paneli:** `docs/43-openapi-admin.yaml` dosyasında 92 işlem var; `api-admin` ve `admin-web` yazılmadı. Worker'daki 20 arka plan işinin hiçbiri bir ekranda görünmüyor.
- **Mobil uygulama:** MOB-1…7; Expo uygulaması yok.

---

## 3. Sayfa sayfa denetim (madde 32–44)

Puan tablosu (madde 44) yalnız denenen bileşenleri puanlar:
- **"—":** Bileşen o sayfada olmamalı.
- **"Yok":** Bileşen olmalı ama yok; puan verilmedi, bulgu olarak yazıldı.
- **"Denenmedi":** Bu turda bakılmadı.

### P1. Ana sayfa (`/`)

**Sayfa bilgileri**
- Platform: Web. Rol: herkes.
- Amaç bugün: etiket sözlüğünü göstermek. Olması gereken amaç: Radar araması.
- Erişim: doğrudan adres.
- Ekran görüntüleri: [01](docs/denetim/2026-12-18/01-ana-sayfa.jpg), [16 mobil](docs/denetim/2026-12-18/16-mobil-ana-sayfa.jpg).

**Doğrulanmış**
- Başlıkta "Weekend Radar" yazıyor; altında "Tesisler · Giriş yap" bağlantıları var.
- Sonra şu cümle geliyor: "Yürüyen iskelet: bu sayfa etiket sözlüğünü PostgreSQL → api → web yolundan okur."
- Ardından "His etiketleri (sözlük sürümü 1)" başlığı altında, kategoriye göre gruplu düz madde listeleri (Doğa, Atmosfer, …) var.
- İki bağlantı da çalışıyor.
- Giriş yapılmışken de "Giriş yap" görünüyor (O-09).
- Görünüm tarayıcı varsayılanı: sistem yazı tipi, mavi altı çizili bağlantılar, logo ya da renk yok.
- Sayfa `noindex, nofollow` ve `lang="tr"` taşıyor.
- Mobilde taşma yok; sayfa uzunluğu 1830 px.

**Değerlendirme**
- İlk izlenim bir geliştirici test sayfası. Ürün vaadi, arama formu, örnek plan ya da "nasıl çalışır" anlatımı yok.
- Profesyonel ürün seviyesinde değil; kullanıma hazır değil.
- Eksik özellikler:
  - Radar arama formu (RAD-01…04, Must);
  - üst menü ve alt bilgi;
  - oturum durumu;
  - tanıtım ve güven öğeleri.
- Eksik API bağlantıları: `POST /v1/radar/searches`, `GET /v1/me` (oturum durumu), `POST /v1/assistant/parse`.

| Değerlendirme | Puan | Gerekçe |
|---|---|---|
| Görsel tasarım | 1/10 | Tarayıcı varsayılan stili; marka, düzen ve görsel yok |
| Kullanım kolaylığı | 2/10 | İki bağlantı dışında yapılacak bir şey yok; amaç anlatılmıyor |
| İçerik kalitesi | 2/10 | Geliştirici cümlesi ve 36 etiketin bağlamsız listesi |
| Fonksiyonellik | 2/10 | Tek işlev etiket listelemek; çalışıyor |
| Form kalitesi | Yok | Radar formu olmalı (K-01) |
| Liste ve tablo kalitesi | 3/10 | Etiketler gruplu ama etkileşimsiz |
| Backend bağlantıları | 3/10 | Yalnız `GET /v1/tags`; oturum bilgisi okunmuyor |
| Kullanıcı deneyimi | 1/10 | Ziyaretçi ne yapacağını bilemez |
| Mobil uyumluluk | 6/10 | Taşma yok, okunur; tasarım olmadığı için üst puan verilmedi |
| Genel değerlendirme | 2/10 | Ürün ana sayfası değil |

**Öneri**
- **Korunacaklar:** `lang`, `noindex` (kapalı beta), sunucuda okunan etiket sözlüğü (form seçenekleri buradan gelmeli).
- **Yeniden tasarlanacak:** Ana sayfa doğrudan Radar olmalı. Dört girdi kısa bir formda: zaman, çıkış noktası ve menzil, kişi sayısı ve bütçe, his. Üstüne tek satırlık cümle kutusu gelmeli (F-01).
- **Dünya örnekleri:**
  - Booking Smart Filter cümleyi görünür filtrelere çeviriyor (hospitalitynet.org/news/4124415.html).
  - Airbnb'de anahtar kelime yazınca filtreler beliriyor (news.airbnb.com/airbnb-2026-fall-update/).
  - Obilet tarih alanında "Bugün/Yarın" kısayolu sunuyor (obilet.com). Bizde karşılığı "Bu hafta sonu / Gelecek hafta sonu" olur (F-02).
  - Türk OTA'larının hiçbirinde hava, yol süresi ya da his ile arama yok (Etstur, Enuygun, Tatilsepeti ana sayfaları). Bu ekran bizim en güçlü farkımızı gösterecek yer.
- **Özgün öneri:** Uzun hafta sonu kartı. Bayram ve köprü günleri python-holidays (MIT) ile hesaplanır; idari izin panelden elle girilir (F-02).

### P2. Tesis listesi (`/tesisler`)

**Sayfa bilgileri**
- Platform: Web. Rol: herkes.
- Amaç: pilot bölgelerdeki tesisleri süzmek.
- Erişim: ana sayfadaki "Tesisler" bağlantısı.
- Ekran görüntüleri: [02](docs/denetim/2026-12-18/02-tesisler-liste.jpg), [08 mobil](docs/denetim/2026-12-18/08-mobil-liste.jpg), [18 tablet](docs/denetim/2026-12-18/18-tablet-liste.jpg), [10 koyu tema isteği](docs/denetim/2026-12-18/10-koyu-tema-istegi-uygulanmiyor.jpg), [15 klavye odağı](docs/denetim/2026-12-18/15-klavye-odak.png).

**Doğrulanmış**
- **Form öğeleri:** Bölge (Tümü, İğneada, Sapanca–Kartepe), Tür (Tümü, Konaklama, Aktivite, Yeme-içme, Doğa noktası), Sıralama (Ada göre, En yeni doğrulanan); açılır "His etiketleri (en fazla 8)" bölümünde 36 onay kutusu; "Filtrele" düğmesi.
- **Filtreler çalışıyor:**
  - İğneada + Konaklama → 1 sonuç.
  - Doğa noktası + En yeni doğrulanan → Longoz Patikası.
  - Sıralama değişiyor.
  - İmleçli sayfalama ("Sonraki sayfa") adres üzerinden çalışıyor.
- **Hata durumları:**
  - Bozuk sayfa bağlantısı ya da 9 etiket seçilince genel bir mesaj çıkıyor: "Filtreler ya da sayfa bağlantısı geçersiz. Filtreleri sıfırla".
  - Boş sonuçta yalnız "Bu filtrelere uyan tesis yok." yazıyor.
- **Kart içeriği:** ad, tür · alt tür · ilçe · bölge; belge kutusu (belge türü, numara, doğrulama tarihi, "KTB kayıtlarından doğrulandı"); fiyat ve gözlem tarihi; evcil hayvan satırı; etiket çipleri.
- **Bayat önbellek (Y-01):**
  - İlk açılışta Glamping kartı "Doğrulama: 11 Kasım", "Fiyat gözlemi: 21 Kasım" gösterdi.
  - API aynı anda 18 Kasım ve 28 Kasım döndürüyordu: 7 gün eski veri.
  - Yeniden yüklemede düzeldi.
- **Network:** `GET /v1/regions`, `GET /v1/tags`, `GET /v1/places` sunucu tarafında çağrılıyor. Sayfa `Cache-Control: no-store`, CSP, `X-Frame-Options: DENY` ve `nosniff` taşıyor.
- **Mobil:** 375 px'te taşma yok, select'ler tam genişlik (311 px), "Filtrele" düğmesi 41 px. "Ana sayfa" bağlantısının yüksekliği 18 px (D-01).
- **Tablet:** 768 px'te tek sütun, düzgün.
- **Masaüstü:** 1024 px'te içerik yaklaşık 680 px'te kalıyor, sağ taraf boş (D-07).
- **Klavye:** Tab ile odak sırası doğru; odak çerçevesi görünüyor; her girdinin etiketi var.
- **Koyu tema:** `prefers-color-scheme: dark` isteğinde sayfa beyaz kalıyor; koyu tema yok.
- **Hata ve kurtarma:** API kapalıyken bu sayfa hata sayfasına düştü (P6); "Yeniden dene" ile toparlandı.

**Değerlendirme**
- Katalogun bilgi modeli güçlü ve dürüst: belge numarası, doğrulama ve gözlem tarihleri kartta görünüyor. Bu, rakiplerin çoğunda yok.
- Ama sayfa bir veri listesi gibi duruyor; görsel, harita ve sonuç sayısı yok.
- Eksik özellikler: sonuç sayısı, önceki ya da ilk sayfa, ilçe süzgeci, arama kutusu, harita, fotoğraf, gruplu etiket süzgeci, istemcide 8 etiket sınırı, boş sonuçta öneri.
- Eksik API bağlantıları: `GET /v1/districts`.
- Adreste boş parametreler kalıyor (`regionId=&category=&sort=`).

| Değerlendirme | Puan | Gerekçe |
|---|---|---|
| Görsel tasarım | 3/10 | Kartlar okunur, belge kutusu ayırt edici; varsayılan stil, görsel yok |
| Kullanım kolaylığı | 5/10 | Süzgeçler anlaşılır; sayı, önceki sayfa ve özel hata mesajı yok |
| İçerik kalitesi | 6/10 | Tarihli belge ve fiyat güven veriyor |
| Fonksiyonellik | 5/10 | Süzme, sıralama, sayfalama çalışıyor; bayat önbellek hatası var |
| Form kalitesi | 5/10 | Etiketli yerel öğeler; sınır ve hata mesajı genel |
| Liste ve tablo kalitesi | 5/10 | Kart listesi düzgün; sayı, harita, görsel yok |
| Backend bağlantıları | 5/10 | 3 uç doğru; ilçe ucu kullanılmıyor; önbellek tazeliği hatalı |
| Kullanıcı deneyimi | 4/10 | Bilgi var ama karar vermeye yardım etmiyor |
| Mobil uyumluluk | 7/10 | Taşma yok, dokunma hedefleri çoğunlukla yeterli |
| Genel değerlendirme | 5/10 | Çalışan bir iskelet |

**Öneri**
- **Korunacaklar:** belge kutusu ve tarihli fiyat; sunucuda süzme; adresle paylaşılabilen süzgeç.
- **İyileştirilecekler:**
  - süzgeç değişince otomatik uygulama ya da sonuç sayılı "Göster (N)" düğmesi;
  - etiketlerin ana sayfadaki gibi gruplanması;
  - 8 sınırının istemcide gösterilmesi;
  - boş sonuçta "şu süzgeci kaldır" önerisi.
- **Dünya örnekleri:**
  - Enuygun bungalov listesi kartlarda "Mahremiyet / Konfor / Güven" satırları ("Kültür Bakanlığı Belgeli Tesis"), mesafe ve "Haritada göster" sunuyor (enuygun.com/otel/tema/bungalov-oteller/). Bizde güven satırı doğrulanmış veriyle daha güçlü olur (F-03).
  - Hipcamp ve Araçlo harita ve listeyi birlikte gösteriyor. Araçlo "Filtreler kesin eleme yapar" diye açıkça uyarıyor (araclo.com/kamp-alanlari-haritasi) (F-04).
  - Tatilsepeti'nde "Sadece Müsait Oteller" seçeneği var (tatilsepeti.com). Bizde karşılığı "o hafta sonu açık" süzgeci olur.

### P3. Tesis detayı (`/tesisler/{id}`)

**Sayfa bilgileri**
- Platform: Web. Rol: herkes.
- Amaç: tesisi tanımak ve tesisle iletişime geçmek.
- Erişim: liste kartındaki bağlantı.
- Açılan kayıtlar: Göl Kenarı Bungalov (f01), Orman Kampı (f02), ATV Parkuru (f03), Kafe (f04), Longoz Patikası (f05), Deniz Kenarı Glamping (f06). Bilinmeyen id ve biçimsiz id 404 verdi.
- Ekran görüntüleri: [03 üst](docs/denetim/2026-12-18/03-tesis-detay-ust.jpg), [04 alt](docs/denetim/2026-12-18/04-tesis-detay-alt-iletisim-yok.jpg), [05 doğa noktası](docs/denetim/2026-12-18/05-doga-noktasi-detay.jpg), [09 mobil](docs/denetim/2026-12-18/09-mobil-detay.jpg).

**Doğrulanmış**
- **Sayfada görünenler:** belge kutusu, uyarı kutuları, açıklama, fiyat aralığı ve gözlem tarihi, etiketler, "Konaklama bilgileri" (toplam kapasite, evcil hayvan koşulu ve tarihi), "Üniteler ve fiyatlar" (hafta içi ve hafta sonu, kişi başı tahmin, gözlem tarihi, geçerlilik aralığı, "Fiyat güncel olmayabilir" rozeti), "Açık olduğu dönemler", "İletişim".
- **İletişim bölümünde tek cümle var:** "İletişim kanalları bu sürümde henüz gösterilmiyor." (K-03)
- **API'nin döndürdüğü ama ekranda olmayan alanlar** (f01 ve f06'da ayrıca okundu): `contactChannels` (WhatsApp, telefon, site; `/r/` yönlendirmeli), `outboundLinks` (doğrudan rezervasyon, partner ifşası), `location` (enlem, boylam), `media` ve `heroMedia` (tohum verisinde boş), `experiences`.
- **Kullanılmayan uçlar:** `GET /v1/places/{id}/weather`, `POST /v1/places/{id}/reports`.
- **Doğa noktası (f05):** Başlık, tür satırı, bir açıklama cümlesi ve etiketler var. Konum, nasıl gidilir, uzunluk ya da zorluk yok (O-01).
- **Çelişkili metinler (O-03):**
  - Üstte "Fiyat güncel olmayabilir." ve "Fiyatı tesisten sorun." yazarken hemen altında fiyat gösteriliyor.
  - Glamping'de "Açıklık doğrulanmadı" ile gözlem tarihli açık dönem birlikte görünüyor.
  - Bir yerde "Köpek politikası doğrulanmadı", başka yerde "Evcil hayvan politikası bilinmiyor" yazıyor.
  - Tesis sayfasının altında "Bu plan bir öneridir…" notu var.
  - Dönem "1 Ocak 2026 – 31 Aralık 2026 (her yıl)" diye yazılıyor.
  - Kişi başı tahmin kuruşlu (₺833,25).
- **Gezinme:** Yalnız "Tüm tesisler" bağlantısı var.
- **Mobil:** Taşma yok; sayfa uzunluğu 2138 px.

**Değerlendirme**
- Bilgi derinliği iyi; dönüşüm yolu kapalı. Kullanıcı tesisi beğense bile ne arayabiliyor, ne yazabiliyor, ne rezervasyon sayfasına gidebiliyor, ne de tesisi bir plana ekleyebiliyor.
- PLC-03 ("İletişim ve yönlendirme", Must) ekranda karşılanmıyor.
- Eksik özellikler:
  - iletişim düğmeleri;
  - dış bağlantılar ve partner ifşası (OUT-01);
  - "Bu bilgi yanlış" (PLC-04, Must);
  - harita ve konum;
  - hava durumu;
  - fotoğraf galerisi;
  - paylaş;
  - "Grupla planla";
  - "Radar'da bu tesisle plan kur".

| Değerlendirme | Puan | Gerekçe |
|---|---|---|
| Görsel tasarım | 4/10 | Belge ve uyarı kutuları ayırt edici; fotoğraf yok, hiyerarşi düz, üstte uyarı kalabalığı |
| Kullanım kolaylığı | 3/10 | Okunabiliyor ama sonraki adım yok |
| İçerik kalitesi | 5/10 | Zengin ve tarihli; çelişkili ve yanlış bağlamda metinler var |
| Fonksiyonellik | 2/10 | İletişim, dış bağlantı, bildirim, konum, hava yok |
| Form kalitesi | Yok | "Bu bilgi yanlış" formu olmalı (Y-07) |
| Liste ve tablo kalitesi | 5/10 | Ünite ve fiyat listeleri okunur |
| Backend bağlantıları | 2/10 | API'nin döndürdüğü 5 alan ve 2 uç ekranda kullanılmıyor |
| Kullanıcı deneyimi | 3/10 | Kullanıcı sayfada kalıyor |
| Mobil uyumluluk | 7/10 | Taşma yok, okunur |
| Genel değerlendirme | 3/10 | Dönüşüm noktası olması gereken sayfa kapalı |

**Öneri**
- **Korunacaklar:** belge ve tarih dürüstlüğü, ünite bazında fiyat, "kişi başı (tahmini)" fikri (kuruşsuz yuvarlanarak).
- **Sadeleştirilecekler:** Üstteki iki uyarı tek kutuda birleşmeli ("Fiyat 29 Ekim'de tesisten alındı; değişmiş olabilir"). Tesis sayfasındaki plan notu kaldırılmalı.
- **Eklenecekler:**
  - iletişim düğmeleri: WhatsApp, Ara, Site;
  - partner bağlantıları "Partner bağlantısı" etiketiyle; affiliate yönlendirme ile platform içi rezervasyon ayrı modeller olarak gösterilmeli;
  - "Bu bilgi yanlış";
  - konum ve harita;
  - o hafta sonunun hava durumu;
  - "Grupla planla".
- **Dünya örnekleri:**
  - Etstur'un glamping detayında sıra şöyle: tarih seçimi, en üstte KTB belge numarası, galeri, puan, haritada gör, çevre ve konum, SSS (etstur.com/Longosphere-Glamping). Türk kullanıcının alıştığı bu sıra bizim belge önceliğimizle örtüşüyor.
  - Tatilsepeti kiralık detayında Kurallar, Olanaklar, Konum ve Müsaitlik Takvimi sekmeleri var; iptal kuralı tipi açıkça yazıyor (tatilsepeti.com, glamping ilanı).
  - Hipcamp iptal son tarihini saat olarak hesaplıyor (support.hipcamp.com) (F-05).
  - GetYourGuide buluşma noktası fotoğrafı ekledi (getyourguide.supply/spring2026); Vrbo "Arrival Experience" ile giriş saati, yol tarifi ve kuralları tek kartta topluyor (hospitalitynet.org/news/4135182.html) (F-06).
  - Booking Property Q&A ilan ve yorumlardan cevap veriyor (F-07). Bizde cevap yalnız doğrulanmış alanlardan, kaynak ve tarihle verilmeli.
- **Özgün öneri:** "O hafta sonu açık mı?" rozeti. Bağımsız bir testte AI planlarının hataları mevsimlik ve küçük işletmelerde yoğunlaşıyor (mightytravels.com, 2026/09; hakemsiz). Tarihli açık dönem verimiz bu boşluğu doğrudan kapatır (F-03).

### P4. Giriş (`/giris`)

**Sayfa bilgileri**
- Platform: Web. Rol: ziyaretçi ve kullanıcı.
- Amaç: e-postayla tek kullanımlık kod girişi.
- Erişim: ana sayfadaki "Giriş yap".
- Ekran görüntüleri: [07](docs/denetim/2026-12-18/07-giris-formu.jpg), [17 mobil, girişli](docs/denetim/2026-12-18/17-mobil-giris-sonrasi.jpg).

**Doğrulanmış (beş durum gezildi)**
1. **E-posta adımı:**
   - Boş ya da geçersiz e-postada tarayıcının yerel uyarısı çıkıyor.
   - Geçerli e-posta → `POST /v1/auth/otp/request` 202 ve kod adımı.
   - Alan `autocomplete="email"` ve `maxlength=254` taşıyor.
   - Alt satırda "Devam ederek kişisel verilerin işlenmesine ilişkin aydınlatma metnini (taslak) okuduğunuzu kabul edersiniz." yazıyor; bağlantı yok (Y-06).
2. **Kod adımı:**
   - "Kod 10 dakika geçerli" bilgisi ve "Farklı e-posta / yeni kod" düğmesi var.
   - Alan `inputmode="numeric"`, `autocomplete="one-time-code"`, `pattern="[0-9]{6}"` taşıyor.
   - Yanlış kod → 400 ve "Kod yanlış, süresi geçmiş ya da kullanılmış. Yeni kod isteyin." Kalan deneme gösterilmiyor (O-05).
3. **Davet adımı:** Yeni kullanıcı doğru kodu girince 403 alıyor ve "Davet kodu" alanı kırmızı hatayla açılıyor. Davet şartı daha önce hiçbir yerde söylenmiyor (Y-05).
4. **Girişli durum:**
   - Geçerli davetle 200 alındı. Ekranda yalnız "Giriş yapıldı: <e-posta>" ve "Çıkış yap" var (Y-04).
   - Ana sayfa bu sırada hâlâ "Giriş yap" gösteriyor (O-09).
5. **Çıkış:** "Çıkış yap" tıklandı; form e-posta adımına döndü; ardından `GET /v1/me` 401 verdi. Çıkış doğrulandı, ama "Çıkış yapıldı" bilgisi yok.

**Diğer doğrulananlar**
- Giriş e-postasındaki bağlantı `/giris/baglanti#***` 404'e gidiyor (K-02, [06](docs/denetim/2026-12-18/06-giris-baglantisi-404.jpg)).
- `GET /v1/me` sayfa açılışında iki kez çağrılıyor (D-05; geliştirme modu olabilir).
- Mobil: 375 px'te taşma yok, düğme 41 px, girdi yazı boyu 16 px (iOS'ta yakınlaştırma yapmaz).
- Hata mesajları `role="alert"` ile okunuyor.

**Değerlendirme**
- Güvenlik tarafı olgun: CSRF başlığı, tek kullanımlık kod, davet kapısı.
- Kullanıcı tarafı yarım: davet şartı sürpriz, giriş sonrası çıkmaz sokak, hukuki metin yok, bekleme listesi yok.
- Eksik API bağlantıları:
  - `POST /v1/auth/otp/link` (giriş bağlantısı);
  - `POST /v1/auth/oidc/{provider}/start|callback` (Apple ve Google, ACC-02);
  - `POST /v1/waitlist` (yalnız spec'te; API'de henüz yok);
  - `PUT /v1/me/consents` (İYS ve izinler, ACC-06);
  - `PATCH /v1/me` (ad; yalnız spec'te);
  - `POST /v1/me/guest-memberships/claim` (misafiri hesaba yükseltme, ACC-04).

| Değerlendirme | Puan | Gerekçe |
|---|---|---|
| Görsel tasarım | 2/10 | Varsayılan stil, marka yok |
| Kullanım kolaylığı | 5/10 | Kısa ve tek alanlı; davet sürprizi ve çıkmaz sokak |
| İçerik kalitesi | 4/10 | Hata metinleri açık ama yanlış kodda yanıltıcı; KVKK metni bağlantısız |
| Fonksiyonellik | 6/10 | İste, doğrula, davet ve çıkış çalışıyor; giriş bağlantısı yok |
| Form kalitesi | 6/10 | Doğru `autocomplete` ve `inputmode`, uzunluk sınırları; kalan deneme yok |
| Liste ve tablo kalitesi | — | Sayfada liste yok |
| Backend bağlantıları | 5/10 | 4 uç doğru; 6 ilgili uç kullanılmıyor |
| Kullanıcı deneyimi | 3/10 | Girişten sonra gidilecek yer yok |
| Mobil uyumluluk | 7/10 | Taşma yok, dokunma hedefleri yeterli |
| Genel değerlendirme | 4/10 | Güvenli ama yarım |

**Öneri**
- Giriş bağlantısı sayfası eklenmeli; e-postadaki tek dokunuşla giriş backend'de zaten hazır.
- Davet şartı ilk ekranda bir cümleyle söylenmeli; davetsiz kullanıcıya bekleme listesi sunulmalı.
- Girişten sonra kısa bir kurulum: ad, iletişim izni (İYS; açık rıza ayrı kutuda) ve "Genelde nereden çıkıyorsun?" (`/v1/me/saved-origins`). Ardından Radar'a yönlendirme.
- Yanlış kodda "Kodu kontrol edin (X deneme hakkınız kaldı)" denmeli.
- **Dünya örnekleri:** Partiful indirmesiz, telefonla katılım sunuyor (apps.apple.com, Partiful). Mindtrip tercih profilini kısa sorularla kuruyor; kullanıcı profili görüp düzeltebiliyor (mindtrip.ai/what-mindtrip-does).
- **[HUKUK-UZMAN]:** Aydınlatma metni, açık rıza ve İYS izinlerinin ayrı ayrı alınması.

### P5. Sayfa bulunamadı (404)

**Sayfa bilgileri**
- Platform: Web. Rol: herkes.
- Ekran görüntüsü: [06](docs/denetim/2026-12-18/06-giris-baglantisi-404.jpg).

**Doğrulanmış**
- Bilinmeyen tesis id'si, biçimsiz id ve bilinmeyen yollar HTTP 404 ve "Sayfa bulunamadı / Aradığınız sayfa yok ya da artık yayında değil. / Tesislere dön" ile karşılanıyor.
- Mobilde düzgün.
- Sekme başlığı genel: "travel — Weekend Radar" (D-03).

| Değerlendirme | Puan | Gerekçe |
|---|---|---|
| Görsel tasarım | 2/10 | Varsayılan stil |
| Kullanım kolaylığı | 5/10 | Tek çıkış yolu var |
| İçerik kalitesi | 6/10 | Kısa ve doğru; "artık yayında değil" kaldırılan tesis için uygun |
| Fonksiyonellik | 8/10 | Doğru durum kodu, her türlü hatalı adreste çalışıyor |
| Form kalitesi | — | |
| Liste ve tablo kalitesi | — | |
| Backend bağlantıları | 7/10 | API 404'ü sayfaya doğru taşınıyor |
| Kullanıcı deneyimi | 4/10 | Arama ya da benzer tesis önerisi yok |
| Mobil uyumluluk | 7/10 | Okunur |
| Genel değerlendirme | 5/10 | İşini yapıyor |

**Öneri:** Başlık "Sayfa bulunamadı" olmalı. "Ana sayfa" ve "Radar'da ara" bağlantıları eklenmeli. Kaldırılan tesiste "Bu tesis listeden çıkarıldı; benzerleri" önerisi gösterilmeli.

### P6. Hata sayfası (sunucu hatası)

**Sayfa bilgileri**
- Platform: Web. Rol: herkes.
- Ekran görüntüleri: [11](docs/denetim/2026-12-18/11-hata-sayfasi-500.jpg), [12 Yeniden dene sonrası](docs/denetim/2026-12-18/12-yeniden-dene-sonrasi.jpg).

**Doğrulanmış**
- API durdurulup `/tesisler?category=poi&sort=-verifiedAt` açıldı. HTTP 500 ile "Bir sorun oluştu / Sayfa şu anda yüklenemedi. Biraz sonra yeniden deneyin. / Yeniden dene" çıktı.
- API yeniden başlatılıp "Yeniden dene" tıklandı; sayfa süzgeçleri korunarak yüklendi.
- Konsolda React hata sınırı kaydı var (`TypeError: fetch failed`); kullanıcıya teknik ayrıntı gösterilmiyor (doğru).

| Değerlendirme | Puan | Gerekçe |
|---|---|---|
| Görsel tasarım | 2/10 | Varsayılan stil |
| Kullanım kolaylığı | 7/10 | Tek ve doğru eylem |
| İçerik kalitesi | 6/10 | Sade; durum bilgisi yok |
| Fonksiyonellik | 8/10 | Toparlanma doğrulandı |
| Form kalitesi | — | |
| Liste ve tablo kalitesi | — | |
| Backend bağlantıları | 6/10 | Bağımlılık yokken 500 dönüyor; 503 daha doğru (D-04) |
| Kullanıcı deneyimi | 6/10 | Panik yaratmıyor |
| Mobil uyumluluk | Denenmedi | |
| Genel değerlendirme | 6/10 | İyi bir temel |

**Öneri:** Bağımlılık yokken 503 ve `Retry-After` döndürülmeli. Uzun kesintide durum sayfasına bağlantı verilmeli.

### P7. Paylaşım kartı (`/og/trips/{id}.png`)

**Sayfa bilgileri**
- Platform: API'nin çizdiği görsel, web adresinden sunuluyor.
- Rol: plan bağlantısını WhatsApp'ta alan herkes (GRP-12).
- Ekran görüntüsü: [13](docs/denetim/2026-12-18/13-paylasim-karti-og.jpg).

**Doğrulanmış**
- Yerel test hesabıyla API üzerinden bir taslak plan oluşturuldu: `POST /v1/trips` 201, CSRF ve idempotency anahtarıyla. Ardından davet oluşturuldu: `POST /v1/trips/{id}/invites` 201. Bu akışların web ekranı yok; doğrudan API'ye istek atıldı.
- Plan cevabındaki `ogImageUrl` açıldı. 1200×630 PNG çizildi: üstte "Grup planı" etiketi, plan adı ("Denetim İğneada hafta sonu"), Türkçe karakterler doğru, sol kenarda vurgu çizgisi.
- Kartın alt yarısı boş siyah; marka, tarih, bölge ve kişi sayısı yok. Taslak planda bu veriler yok ve yerlerine bir şey konmamış (O-08).
- Davet cevabındaki `url` alanı `/j/***` biçiminde ve web'de 404 (K-02).

| Değerlendirme | Puan | Gerekçe |
|---|---|---|
| Görsel tasarım | 5/10 | Okunaklı başlık, renkli zemin; alt yarı boş |
| Kullanım kolaylığı | — | Görsel |
| İçerik kalitesi | 4/10 | Yalnız ad var |
| Fonksiyonellik | 8/10 | İmzalı adresle çizildi |
| Form kalitesi | — | |
| Liste ve tablo kalitesi | — | |
| Backend bağlantıları | 8/10 | Plan cevabıyla tutarlı |
| Kullanıcı deneyimi | 4/10 | Bağlantıyı alan kişi neye davet edildiğini anlamaz |
| Mobil uyumluluk | — | |
| Genel değerlendirme | 6/10 | Kısmen doğrulandı: tarihli ve bölgeli plan denenmedi |

**Öneri:** Tarih aralığı, bölge, "8 kişi · 5 katılıyor", oylama durumu ve marka eklenmeli. Boş alanlar için yer tutucu konmalı. **Dünya örneği:** Partiful davetlerinde tarih oylaması ve RSVP sayısı ilk bakışta görünüyor (F-13).

### P8. Dış bağlantı yönlendirmesi (`/r/{token}`)

**Doğrulanmış:** ATV kaydının dış bağlantısı `curl` ile istendi (yönlendirme izlenmedi). Cevap:
- `302 Found`;
- `Location: https://www.partner.test/...` (tohum verisindeki sahte partner);
- `Referrer-Policy: no-referrer`;
- `Cache-Control: no-store`.

**Değerlendirme:**
- Yönlendirme güvenli ve doğru.
- Ama web'de bu bağlantıyı gösteren hiçbir düğme yok (K-03), yani kullanıcı için erişilemez.
- Partner ifşası API'de metin olarak var, ekranda yok.

Puan tablosu uygulanmadı; bu bir ekran değil, yönlendirme.

### P9. Yerel API belgesi (iç araç, `pnpm docs:api`)

**Sayfa bilgileri**
- Platform: geliştirici aracı. Rol: geliştirici ve denetçi (Codex).
- Ekran görüntüsü: [14](docs/denetim/2026-12-18/14-yerel-api-belgesi-bos.jpg).

**Doğrulanmış**
- Sayfa açılıyor ("travel API — yerel belge") ama yalnız "No API definition provided." yazıyor; hiç işlem görünmüyor.
- Spec dosyası sunucudan 200 dönüyor (`/specs/43-openapi.yaml`, 598.673 bayt).
- `init.js` iki spec'i `urls` ile veriyor ve `layout: 'BaseLayout'` kullanıyor.

**Varsayım (olası neden):** Swagger UI'da `urls` ile verilen çoklu spec seçicisi `StandaloneLayout`'un üst çubuğunda yükleniyor. `BaseLayout` ile hiçbir spec yüklenmiyor. Kod değiştirilmedi; düzeltme sonrası tarayıcıda yeniden doğrulanmalı.

| Değerlendirme | Puan | Gerekçe |
|---|---|---|
| Fonksiyonellik | 1/10 | Hiçbir işlem görüntülenmiyor |
| Backend bağlantıları | 3/10 | Spec servis ediliyor, arayüz yüklemiyor |
| Diğer satırlar | — | İç araç |
| Genel değerlendirme | 2/10 | Codex denetiminden önce düzeltilmesi yararlı |

---

## 4. Takip listesi (madde 45)

**Sütunlar:** P1 Ana sayfa, P2 Liste, P3 Detay, P4 Giriş, P5 404, P6 Hata, P7 OG kartı, P8 `/r`, P9 API belgesi.

**Durum kısaltmaları:** D = Doğrulandı · S = Sorun bulundu · K = Kısmen doğrulandı · N = Denenmedi · E = Erişilemedi · X = Kapsam dışı (o sayfada yok).

| Kontrol | P1 | P2 | P3 | P4 | P5 | P6 | P7 | P8 | P9 |
|---|---|---|---|---|---|---|---|---|---|
| Sayfa gerçekten açıldı | D | D | D | D | D | D | D | K (`curl`) | D |
| Ekran görüntüsü alındı ve incelendi | D | D | D | D | D | D | D | X | D |
| Sayfanın tamamı kaydırılarak kontrol edildi | K (metnin tamamı okundu, görsel üst kısım) | K (metin tamamı, görsel üst kısım) | D | D | D | D | D | X | D |
| Tasarım değerlendirildi | D | D | D | D | D | D | D | X | D |
| Bütün içerikler okundu | D | D | D | D | D | D | D | D | D |
| Bütün sekmeler açıldı | X | D (açılır etiket bölümü) | X | X | X | X | X | X | S (spec seçici yok) |
| Alt sayfalar incelendi | D | D | X | X | X | X | X | X | X |
| Detay ekranları incelendi | X | D | D (6 kayıt) | X | X | X | X | X | X |
| Butonlar denendi | D (bağlantılar) | D | D | K (yeni kod düğmesi denenmedi) | K | D | X | X | X |
| Formlar dolduruldu | X | D | X | D | X | X | X | X | X |
| Input alanları denendi | X | D | X | D | X | X | X | X | X |
| Select box seçenekleri incelendi | X | D | X | X | X | X | X | X | X |
| Tablolar ve listeler denendi | D | D | D | X | X | X | X | X | X |
| Oluşturma işlemleri denendi | X | X | E (bildirim formu yok) | D (oturum, davetli hesap) | X | X | D (API ile) | X | X |
| Düzenleme işlemleri denendi | X | X | X | E (ad düzenleme ekranı yok) | X | X | X | X | X |
| API bağlantıları kontrol edildi | D | D | S | D | D | D | D | D | S |
| Veri kalıcılığı doğrulandı | X | S (bayat önbellek) | S | D (çıkış sonrası 401) | X | X | D | X | X |
| Yetkiler kontrol edildi | D (anonim) | D (anonim) | D (anonim) | D (401, 403) | X | X | K (yanlış imza denenmedi) | X | X |
| Hata durumları denendi | N | D | D | D | D | D | N | N | S |
| Boş durumlar incelendi | X | D | D | X | X | X | D (taslak plan) | X | X |
| Farklı ekran boyutları kontrol edildi | D | D (mobil, tablet) | D | D | D | N | X | X | N |
| Kullanım kolaylığı değerlendirildi | D | D | D | D | D | D | D | X | D |
| Dünya örnekleriyle karşılaştırıldı | D | D | D | D | D | D | D | X | X |
| Yeni özellik önerileri oluşturuldu | D | D | D | D | D | D | D | X | X |
| Sayfa raporu hazırlandı | D | D | D | D | D | D | D | D | D |

---

## 5. Backend–ekran bütünlüğü (madde 37)

Kaynak: `docs/43-openapi.yaml` (101 işlem; 3'ü yalnız spec'te: `DELETE /v1/trips/{tripId}`, `PATCH /v1/me`, `POST /v1/waitlist`). Web kullanımı kaynak koddaki çağrılardan sayıldı (`apps/web/app`, `apps/web/lib`).

| Alan | İşlem | Web'de kullanılan | Ekranı olmayan önemli yetenekler |
|---|---|---|---|
| Katalog (`regions`, `districts`, `places`, `tags`) | 7 | 4 | İlçe süzgeci, tesis havası, "Bu bilgi yanlış" |
| Kimlik (`auth`) | 7 | 3 | E-posta bağlantısıyla giriş, Apple ve Google, oturum yenileme |
| Hesap (`me`, `data-exports`, `waitlist`) | 16 | 1 | Ad, hesap silme ve geri alma, IBAN, kayıtlı çıkış noktaları, dışa aktarma, izinler, misafiri yükseltme, bekleme listesi |
| Radar | 5 | 0 | Arama, sonuç, plan detayı, sıralama açıklaması, plan paylaşımı |
| AI (`assistant`) | 2 | 0 | Cümleden arama, plan anlatımı |
| Paylaşım (`share`) | 1 | 0 | Salt okunur plan sayfası |
| Grup planı (`trips`, `invites`) | 55 | 0 | Plan, davet, misafir katılımı, RSVP, kısıtlar, oylamalar, karar, maliyet, program, kontrol listesi, roller, takvim (.ics), cihaz bağlama, üye birleştirme |
| Masraf (`trips/.../expenses`, `settlement`, `transfers`, `ledger-exports`) | yukarıdaki 55'in içinde ve +1 | 0 | Harcama, hesaplaşma, ödendi ve onay, itiraz, CSV |
| Bildirim (`notifications`, `devices`) | 4 | 0 | Bildirim merkezi, push cihazı |
| Kenar (`/r`, `/og`) | 3 | 0 (ekranda bağlantı yok) | Dış bağlantı düğmeleri, paylaşım kartı (yalnız plan cevabında) |
| **Toplam** | **101** | **8** | |

**Arka plan işleri:** Worker'da 20 iş var (bildirim gönderimi, oylama hatırlatma ve kapanış, hava uyarısı, plan yaşam döngüsü, hesap silme, İYS senkronu, AI kaydı …). Hiçbiri bir ekranda görünmüyor. Kullanıcı tarafında etkileri (hatırlatma, hava uyarısı, oylama kapanışı) bildirim merkezi olmadan görülemiyor. Yönetim tarafında yönetim paneli kuralı gereği panelde görünmeleri gerekiyor; admin henüz yok (7. bölüm).

---

## 6. Bulgular (madde 46)

**Tür:** Eksik (özellik yok) · Hata (yanlış çalışıyor) · Tasarım · İçerik · Kullanılabilirlik · Ortam.

### Kritik

| No | Tür | Bulgu | Kanıt | Plan bağı |
|---|---|---|---|---|
| K-01 | Eksik | Çekirdek ürünün hiçbir ekranı yok: Radar, plan detayı, grup planı, masraf, bildirim, hesap ve AI. 101 işlemin 8'i ekranda. | 5. bölüm; denenen adresler 404 | W-2…W-6, MOB-2…4 |
| K-02 | Hata | Backend'in e-postayla gönderdiği iki bağlantı 404: giriş bağlantısı (`/giris/baglanti#***`) ve davet bağlantısı (`/j/***`). Backend bu haliyle yayına çıkarsa her giriş e-postası ve her davet kırık bağlantı taşır. | [06](docs/denetim/2026-12-18/06-giris-baglantisi-404.jpg); `curl` 404; `invite-token.ts:28-30` | W-4 (`/j`), D2-01 |
| K-03 | Eksik | Tesis detayında iletişim ve rezervasyon yolu yok ("İletişim kanalları bu sürümde henüz gösterilmiyor."). API iletişim kanallarını ve dış bağlantıları `/r/` yönlendirmeli, ifşalı olarak döndürüyor. | [04](docs/denetim/2026-12-18/04-tesis-detay-alt-iletisim-yok.jpg); API cevabı | PLC-03 (Must), OUT-01 |

### Yüksek

| No | Tür | Bulgu | Kanıt | Plan bağı |
|---|---|---|---|---|
| Y-01 | Hata | Katalog önbelleği ilk açılışta 7 gün eski veriyi gösterdi (Glamping: belge 11 Kasım ve fiyat 21 Kasım; API'de 18 ve 28 Kasım). Neden: `api-client.ts` içinde `revalidate: 300` ile süresi geçen önbellek, yenilenirken ilk isteğe eskisini veriyor; `.next` önbelleği 11.12'den kalmış. Risk: kaldırılan (ADM-06, 24 saat) ya da hukuken gizlenen tesis bir süre görünmeye devam eder. Geliştirme modunda gözlendi; üretimde doğrulanmalı. | Önceki ve sonraki ekran; API cevabı | ADM-06, W-1 |
| Y-02 | Tasarım | Tasarım sistemi, marka, üst menü, alt bilgi ve koyu tema yok; bütün sayfalar tarayıcı varsayılan stili. | [01](docs/denetim/2026-12-18/01-ana-sayfa.jpg), [02](docs/denetim/2026-12-18/02-tesisler-liste.jpg), [10](docs/denetim/2026-12-18/10-koyu-tema-istegi-uygulanmiyor.jpg) | W-1 |
| Y-03 | Tasarım | Ana sayfa geliştirici iskeleti: altyapı cümlesi ve etiket listesi; ürün vaadi ve arama yok. | [01](docs/denetim/2026-12-18/01-ana-sayfa.jpg), [16](docs/denetim/2026-12-18/16-mobil-ana-sayfa.jpg) | W-1, W-2 |
| Y-04 | Kullanılabilirlik | Giriş sonrası çıkmaz sokak: yalnız "Giriş yapıldı" ve "Çıkış yap"; ad, izin ve sonraki adım yok. | [17](docs/denetim/2026-12-18/17-mobil-giris-sonrasi.jpg) | W-6, ACC-06 |
| Y-05 | Kullanılabilirlik | Kapalı beta şartı önceden söylenmiyor; kod girildikten sonra kırmızı hatayla "Davet kodu" alanı çıkıyor; davetsize bekleme listesi yok. | Giriş akışı (403) | ACC-03 (Must) |
| Y-06 | Eksik | Aydınlatma, çerez, gizlilik ve koşullar sayfaları yok; KVKK cümlesi bağlantısız ve "(taslak)"; çerez tercih bandı yok. **[HUKUK-UZMAN]** | 404 adresleri; [07](docs/denetim/2026-12-18/07-giris-formu.jpg) | ACC-06 (Must), W-6 |
| Y-07 | Eksik | "Bu bilgi yanlış" bildirimi yok; uç (`POST /v1/places/{id}/reports`) hazır. | P3 | PLC-04 (Must) |

### Orta

| No | Tür | Bulgu | Plan bağı |
|---|---|---|---|
| O-01 | Eksik | Tesiste konum ve harita yok (API `location` döndürüyor); doğa noktası sayfası neredeyse boş ([05](docs/denetim/2026-12-18/05-doga-noktasi-detay.jpg)). | RAD-10, W-7 |
| O-02 | Eksik | Tesiste hava durumu yok (`GET /v1/places/{id}/weather` hazır). | WX-01 |
| O-03 | İçerik | Detayda çelişkili ya da yanlış bağlamda metinler (P3'teki 6 madde). | W-1 |
| O-04 | Kullanılabilirlik | Listede sonuç sayısı, önceki sayfa, ilçe süzgeci ve arama yok; etiketler gruplanmamış; 8 sınırı istemcide yok; hata mesajı genel; boş sonuçta öneri yok; adreste boş parametreler kalıyor. | W-2 |
| O-05 | Kullanılabilirlik | Yanlış kodda "yeni kod iste" yönlendirmesi ve kalan deneme bilgisinin yokluğu; Apple ve Google ile giriş düğmesi yok. | ACC-01, ACC-02 |
| O-06 | Eksik | **Panel tarafı var (24.12.2026, §25); sitede galeri yok.** Fotoğraf ve galeri yok (`media`, `heroMedia` alanları kullanılmıyor; tohum verisinde de boş). | PLC-01, ADM-03 |
| O-07 | Hata | Yerel API belgesi boş açılıyor ("No API definition provided."). | İç araç |
| O-08 | Tasarım | Paylaşım kartında alt yarı boş; tarih, bölge, kişi ve marka yok. | GRP-12 |
| O-09 | Hata | Girişliyken ana sayfa "Giriş yap" gösteriyor (oturum durumu okunmuyor). | W-1 |
| O-10 | Eksik | Tesis sayfalarında `description`, `og:*` ve JSON-LD yok; web manifest 404 (favicon 23.12.2026'da eklendi, bölüm 22). `noindex` kapalı beta için bilinçli, ama WhatsApp'ta paylaşılan tesis bağlantısı önizlemesiz kalıyor. | W-9 |

### Düşük

| No | Tür | Bulgu |
|---|---|---|
| D-01 | Tasarım | "Ana sayfa" ve "Tüm tesisler" bağlantılarının yüksekliği 18 px; WCAG 2.2 hedef boyutu (2.5.8) için 24 px önerilir. |
| D-02 | Tasarım | `header`, `nav` ve `footer` bölgeleri ve atlama bağlantısı yok. Etiketler ve odak görünürlüğü doğru. |
| D-03 | İçerik | 404 sekme başlığı genel ("travel — Weekend Radar"). |
| D-04 | Hata | API kapalıyken sayfa 500 dönüyor; 503 ve `Retry-After` daha doğru. |
| D-05 | Hata (doğrulanacak) | `GET /v1/me` açılışta iki kez çağrılıyor. Geliştirme modundaki çift çizim olabilir; üretimde bakılmalı. |
| D-06 | Ortam | Yerel `.env` dosyasında `PAYOUT_KEK_VERSION` eksik; API açılmıyor. README değişkeni anlatıyor; yerel dosyayı sahip güncellemeli. |
| D-07 | Tasarım | Masaüstünde içerik yaklaşık 680 px'te kalıyor; geniş ekranda harita ya da ikinci sütun için yer kullanılmıyor. |

### Geliştirme fırsatları (madde 43; yeni özellik önerileri)

| No | Sayfa | Öneri | Dünya örneği (erişim 18.12.2026) |
|---|---|---|---|
| F-01 | Ana sayfa / Radar | Cümleden görünür ve düzeltilebilir süzgeç (AI-01) | Booking Smart Filter (hospitalitynet.org/news/4124415.html), Airbnb AI filtre (news.airbnb.com/airbnb-2026-fall-update/) |
| F-02 | Ana sayfa | "Bu hafta sonu / uzun hafta sonu" kısayolları; bayram ve köprü kartı | Obilet "Bugün/Yarın" (obilet.com); python-holidays, MIT (github.com/vacanza/holidays) |
| F-03 | Liste, detay | Kartta güven satırı: belge, son doğrulama, "o hafta sonu açık" | Enuygun güven satırları (enuygun.com/otel/tema/bungalov-oteller/); Ask Maps hata testi (mightytravels.com, hakemsiz) |
| F-04 | Liste | Liste ve harita tek ekranda | Hipcamp, Araçlo (araclo.com/kamp-alanlari-haritasi), Wanderlog |
| F-05 | Detay | İptal son tarihini gün ve saat olarak hesaplama | Hipcamp (support.hipcamp.com/hc/en-us/articles/360024822272) |
| F-06 | Detay, plan | Varış kartı: buluşma noktası, son km, kapsama, kurallar; çevrimdışı | Vrbo Arrival Experience (hospitalitynet.org/news/4135182.html), GetYourGuide (getyourguide.supply/spring2026) |
| F-07 | Detay | Tesis soru-cevabı, yalnız doğrulanmış alanlardan, kaynak ve tarihle | Booking Property Q&A, Expedia Property Expert |
| F-08 | Liste, plan | Kısa listeyi yan yana kıyas (kendi doğrulanmış verimizle; ertelenen fiyat karşılaştırma motoru değil) | Hotels.com AI Compare, Airbnb istek listesi kıyası |
| F-09 | Detay, plan | Tek dokunuşla "Grupla planla" ve indirmesiz davet sayfası | Partiful, Expedia Trip Planner |
| F-10 | Plan | Hava bozulunca B planı ve tek dokunuşla grup oylaması | İncelenen ürünlerin hiçbirinde yok |
| F-11 | Tüm AI ekranları | AI işlem kaydı, geri alma ve onaylayanın adı; AI etiketi ve kapatma anahtarı | TripIt + Apple Intelligence (tripit.com blog, 01.04.2026); işlem kaydı hiçbirinde yok |
| F-12 | Detay, Radar | Doğa güvenliği katmanı: orman giriş yasağı, DKMP giriş ücreti uyarısı, yangın riski | Araçlo yangın uyarısı; valilik duyuruları; EFFIS (CC BY 4.0) |
| F-13 | Paylaşım kartı | Kartta tarih, bölge, katılım ve oy durumu | Partiful |
| F-14 | Plan | Çevrimdışı plan, PDF ve acil kart (112, en yakın sağlık noktası) | Lambus, Mindtrip, TripIt |

**Erteleme çakışması kontrolü:**
- F-08 fiyat karşılaştırma motoru değildir; yalnız kendi doğrulanmış tesis alanlarımızı yan yana koyar.
- "Uygulama içinde rezervasyon" önerilmedi (örneğin Mindtrip Book Anything); doğrudan ödeme ve marketplace ertelendi.

---

## 7. Erişilemeyen platformlar (Erişilemedi / henüz yok)

### Admin paneli
- **Durum (19.12.2026):** ADM-S dilimiyle `api-admin` ve `admin-web` çalışıyor; gezinti ve puanlar [9. bölüm](#9-admin-paneli-denetimi-19122026-adm-s)'de.
- 18.12.2026'daki kontrol listesinden bu dilimde gezilenler: giriş ve MFA, menünün her sayfada aynı kalması, kalıcı adresli sayfalar. Liste, dört göz, kaldırma, tazelik, karantina, arka plan işleri ve denetim kaydı ekranları kendi dilimleriyle gelir (ADM-01…ADM-12); her biri geldiğinde aynı liste uygulanır.

### Mobil uygulama
- **Durum:** Expo uygulaması yok (MOB-1…7). Web sayfalarının 375 px görünümü denendi (P1–P5); bu, mobil uygulama denetimi yerine geçmez.

---

## 8. Sonuç sayıları (madde 46)

| Soru | Cevap |
|---|---|
| Toplam kaç sayfa bulundu? | Çalışan uygulamada 9 ekran (6 web sayfası, 2 API yüzeyi, 1 iç araç). Ayrıca bağlantısı verilen ama olmayan 5 adres grubu (19 adres denendi). Spec ve plandan yazılmamış en az 27 web ekranı (Ek A), admin ve mobil. |
| Kaç sayfa gerçekten açıldı? | 9/9 (P8 yalnız `curl` ile) ve 19 kırık adres |
| Kaç detay ekranı incelendi? | 6 tesis detayı ve 2 hatalı id; 1 paylaşım kartı |
| Kaç form denendi? | 3: tesis süzgeci (geçerli, boş sonuç, 9 etiket, bozuk sayfa bağlantısı), giriş (e-posta, kod, davet), çıkış. Ayrıca API ile plan ve davet oluşturma (ekransız). |
| Kaç bileşen kontrol edildi? | 18 tür: select, onay kutusu grubu, açılır bölüm, metin, e-posta ve kod girdileri, 6 düğme türü, kart, belge kutusu, uyarı kutusu, fiyat rozeti, etiket çipi, sayfalama bağlantısı, boş durum, satır içi hata (`role=alert`), 404, hata sınırı, paylaşım kartı görseli |
| Kaç API bağlantısı doğrulandı? | Ekrandan 8 (web'in kullandığının tamamı); doğrudan 4 (`/r` 302, `/og/trips` PNG, plan oluşturma 201, davet oluşturma 201) |
| Kaç eksik özellik bulundu? | 22 (Ek B) |
| Kaç tasarım problemi bulundu? | 8 (6 tasarım, 2 içerik) |
| Kaç fonksiyonel hata bulundu? | 6 (K-02, Y-01, O-07, O-09, D-04, D-05; D-05 doğrulanacak). Ayrıca 1 ortam sorunu (D-06). |
| Kaç kullanım zorluğu tespit edildi? | 4 bulgu (Y-04, Y-05, O-04, O-05); içlerinde 14 ayrı madde |
| Kaç yeni özellik önerildi? | 14 (F-01…F-14) |
| Hangi işlemler doğrulanamadı? | Admin paneli; mobil uygulama; misafir üye rolü; e-posta giriş bağlantısına tıklama (sayfa yok); Apple ve Google girişi; üretim derlemesinde hız ve önbellek; gerçek e-posta teslimi (yalnız yerel dosya); push; AI anlatımı (ekran ve LLM yok); ekran okuyucuyla gerçek test (yalnız DOM denetimi); tarihli ve bölgeli paylaşım kartı; yanlış imzalı kart adresi; hata sayfası ve API belgesinin mobil görünümü |
| Hangi sayfalar kullanıma hazır? | Kullanıcıya açık sayfalardan hiçbiri. `/r` yönlendirmesi teknik olarak hazır, ama ekranda bağlantısı yok. |
| Öncelikle hangi sorunlar düzeltilmeli? | 1. K-02; 2. K-03 + Y-07 + O-01; 3. Y-01; 4. Y-02 + Y-03 (W-1); 5. Y-04 + Y-05 + Y-06; 6. O-07. Çekirdek ekranlar (K-01) plan sırasıyla: W-2…W-6. |

---

## 9. Admin paneli denetimi (19.12.2026, ADM-S)

**Kod sürümü:** `adm-s` dalı (ADM-S 1/3 `3063655`, 2/3 `314905e` ve 3/3'ün test değişiklikleri). **Ortam:** yerel, ayrı veritabanı ve Valkey birimi, `api-admin` 127.0.0.1:3100, yerel deneme kimlik sağlayıcısı 127.0.0.1:3190. Kimlikler test adlarıdır (Deniz, Ada, Kerem; `@example.com`). Ekran görüntüleri: `docs/denetim/2026-12-19/adm-s-01` … `adm-s-20`.

### Doğrulanmış

**Ekran envanteri.** Menüde 20 öğe var. Hepsi tarayıcıda açıldı:
- 2 çalışan ekran: A-01 Genel bakış ve A-21 Hesabım;
- 18 planlı ekran: başlık, amaç, ekran kodu, dilim ve gereken rol yazılı; etkin menü öğesi doğru.

Ayrıca 4 akış ekranı gezildi: giriş, giriş hatası, rol bekleniyor, 404.

| # | Sayfa | Adres | Ne denendi | Görüntü |
|---|---|---|---|---|
| Y1 | Giriş | `/giris` | Kurumsal hesapla giriş düğmesi; dil düğmesi; yerel IdP'de MFA'lı giriş ve MFA'sız giriş denemesi | 01, 02 |
| Y2 | Rol bekleniyor | `/` (rolsüz admin) | Rolsüz girişte yalnız açıklama; menü görünür ama içerik yok (genel bakış ucu rolsüz admine 403 verir: `admin.int`) | 03 |
| Y3 | Genel bakış (A-01) | `/` | 6 kart (şikâyet, belge, tazelik, olay kutusu, e-posta, saklama işi); "Yenile" yeni `GET /admin/v1/overview` 200 attı; koyu ve açık tema; TR ve EN | 04, 11, 15 |
| Y4 | Hesabım (A-21) | `/hesabim` | Kimlik, rol, son MFA, yöntemler, boşta ve mutlak bitiş (30 dk / 8 sa); başka hesapla yeniden doğrulama reddi; aynı hesapla geçerli 5 dakikalık pencere; çıkış (bu turda) | 05, 06, 07, 10, 18 |
| Y5 | Planlı ekranlar (18) | `/tesisler` … `/yoneticiler` | Her biri açıldı; başlık, açıklama, "bu ekran ADM-xx diliminde gelir", rol çipleri | 08 |
| Y6 | 404 | olmayan adres | "Sayfa bulunamadı" ve genel bakışa dönüş düğmesi | 09 |
| Y7 | Kabuk | her sayfa | Konum yolu; ⌘K açılır, bütün sayfaları listeler, klavyeyle arama + Enter sayfaya gider; bildirim menüsü; hesap menüsü (Hesabım, dil, tema, çıkış); menü daraltma; tema yenilemede kalır | 13, 14, 16, 17 |
| Y8 | Mobil (375 px) | `/`, `/hesabim`, `/tesisler` | Yatay taşma yok (`scrollWidth` 375); menü kaydırılabilir şeride dönüşür | 12, 19, 20 |

**Backend bağlantıları.** Panel 7 admin ucunun 7'sini kullanıyor. Ağ sekmesinde görülenler:
- `GET /admin/v1/me` oturumsuzken 401, girişten sonra 200;
- `POST /admin/v1/auth/oidc/start` 201;
- `POST /admin/v1/auth/oidc/callback` 200;
- `GET /admin/v1/overview` 200.

Çıkış bu turda tıklandı: `GET /admin/v1/auth/csrf` 200, `POST /admin/v1/auth/logout` 204, ardından `GET /admin/v1/me` 401 ve giriş sayfası. Yeniden doğrulama (`POST /admin/v1/auth/reauth`) aynı gün önceki turda denendi (görüntü 06, 07). Sözleşmedeki 93 işlemin 86'sı kendi dilimini bekliyor ve `pending-admin-operations.json`'da listeli (kapı testi `admin-routes.unit`).

**Güvenlik davranışı (tarayıcıda görülen).**
- MFA'sız giriş "Giriş tamamlanamadı" ekranında kalıyor; oturum açılmıyor.
- Başka hesapla yeniden doğrulama reddediliyor ve oturum açık kalıyor.
- Rolsüz admin yalnız kendi oturumunu görüyor.

Kodda karşılıkları `admin.int` testlerinde var: 12 test; 4 API mutasyonu yakalandı.

### Puanlar (madde 44)

"—": sayfada o öğe yok. Planlı ekranlar tek satırda puanlandı (18'i aynı bileşen).

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| Y1 Giriş | 8 | 9 | 8 | 9 | — | — | 9 | 8 | denenmedi | 8 |
| Y2 Rol bekleniyor | 7 | 7 | 8 | 8 | — | — | 9 | 6 | denenmedi | 7 |
| Y3 Genel bakış | 8 | 7 | 7 | 6 | — | — | 8 | 6 | 8 | 7 |
| Y4 Hesabım | 8 | 8 | 9 | 9 | — | — | 9 | 8 | 8 | 8 |
| Y5 Planlı ekranlar | 7 | 6 | 8 | 3 | — | — | — | 5 | 8 | 5 |
| Y6 404 | 7 | 8 | 7 | 8 | — | — | — | 7 | denenmedi | 7 |
| Y7 Kabuk | 8 | 8 | 7 | 7 | — | — | 5 | 8 | 7 | 7 |

Gerekçeler:
- **Y3:** Sayılar gerçek ama boş veritabanında hepsi 0 ve "Sorun yok"; kartların "Ekranı aç" bağlantıları planlı ekrana gidiyor.
- **Y5:** Bilerek yer tutucu: yetki ve yer belli, iş yapılamıyor.
- **Y7:** Bildirim zili veriye bağlı değil (A-O1).

### Bulgular

| Kimlik | Önem | Bulgu | Öneri | Dilim |
|---|---|---|---|---|
| A-O1 | Orta | **Düzeltildi (24.12.2026, §24).** Bildirim zili hiçbir kaynağa bağlı değil: `admin-shell.tsx` kabuğa bildirim listesi vermiyor, menü her zaman "Yeni bildirim yok" diyor; boş listede de "Tümünü okundu say" görünüyor. | Kısa vadede A-01 sayılarından türet (SLA'sı geçen şikâyet, başarısız e-posta, saklama hatası); kalıcı çözüm sözleşmeye admin bildirim ucu. | ADM-10 |
| A-O2 | Orta | **Kısmen kapandı (24.12.2026, §25).** Belgeler ve onay kuyruğu gerçek ekrana gider; ekranı olmayan kart hangi dilimle geleceğini yazar (ADM-06). Tazelik kartı 24.12.2026'da panoya bağlandı (§28). Genel bakış kartlarındaki "Ekranı aç" bağlantıları planlı ekranlara gidiyor; sayı görülüyor ama işlem yapılamıyor. | Dilim sırasıyla kapanır: ADM-01 → ADM-06; kart, ekranı gelene kadar "ADM-xx ile gelir" diyebilir. | ADM-01…06 |
| A-O3 | Orta | **Düzeltildi (24.12.2026, §24 ve §25).** İşletim ve katalog ekranlarının örnek verisi var. Panel için örnek veri yok; boş veritabanında bütün kartlar 0 ("yönetim sayfası boş açılmaz" kuralı, `yonetim-paneli` §5). | Her liste dilimi kendi seed'ini getirir; A-01 için her durumu temsil eden geliştirme seed'i. | ADM-01 ile |
| A-D1 | Düşük | **Düzeltildi (24.12.2026, §25).** Sekme başlığı her sayfada "travel yönetim"; sayfa adını ve seçili dili izlemiyor. | `<title>` sayfa adı + panel adı, iki dilde. | ADM-01 ile |
| A-D2 | Düşük | **Düzeltildi (24.12.2026, §25).** ⌘K araması yalnız arayüz dilinde eşleşiyor: EN'de "deneti" sonuç vermedi, "audit" verdi. | İki dildeki adla ve ekran koduyla (A-17) de eşleştir. | ADM-01 ile |
| A-D3 | Düşük | Mobil şeritte menü öğeleri 28 px yüksekliğinde (WCAG 2.5.8'in 24 px alt sınırının üstünde, platformların önerdiği 44 px'in altında). Etkin öğe `aria-current` taşımıyor; masaüstü menü taşıyor. | Şerit öğesine `aria-current="page"` ve 40–44 px dokunma alanı. | ADM-01 ile |

### Varsayım

- Kurumsal kimlik sağlayıcısı yerine yerel deneme sağlayıcısı kullanıldı (`admin-dev-idp`, staging ve prod'da başlamaz). Gerçek IdP'de MFA bilgisinin (`amr`) aynı biçimde geldiği varsayıldı (EKSIKLER karar 16).

### Açık soru

- Üretim kimlik sağlayıcısı ve ağ erişimi (ZTNA) seçilmedi: EKSIKLER karar 15.
- Rol matrisi ile sözleşme arasındaki 3 fark: EKSIKLER karar 17.

### Öneri

- Sıradaki dilim (ADM-07 ya da ADM-01) gelince bu tablo yeniden doldurulur. Liste ekranlarında madde 36 uygulanır: arama, süzgeç, sıralama, sayfalama, dışa aktarma ve kalıcı adresli ayrıntı.
- A-O1 ve A-D1…A-D3 küçük; ADM-01 ile birlikte kapatılabilir.

---

## 10. Admin paneli denetimi (20.12.2026, ADM-07)

**Kod sürümü:** `817d3c0` üstüne ADM-07 değişiklikleri (bu bölümle aynı commit). **Ortam:** yerel, ayrı veritabanı ve Valkey birimi (0062 uygulanmış, sentetik seed yüklü), `api-admin` 127.0.0.1:3100, yerel deneme kimlik sağlayıcısı 127.0.0.1:3190. Kimlikler test adlarıdır (Deniz, Ada, Kerem; `@example.com`; seed'de `[TEST] Giren`, `[TEST] Doğrulayan`, `[TEST] Onaylayan`, `@synthetic.invalid`). Ekran görüntüleri: `docs/denetim/2026-12-20/adm-07-01` … `adm-07-15`.

### Doğrulanmış

**Ekranlar.** İki yeni ekran çalışıyor: A-18 Yöneticiler ve roller (`/yoneticiler`), A-17 Denetim kaydı (`/denetim`). Menüde 20 öğeden 4'ü çalışan ekran oldu (A-01, A-17, A-18, A-21).

| # | Sayfa | Adres | Ne denendi | Görüntü |
|---|---|---|---|---|
| Y9 | Yöneticiler listesi (A-18) | `/yoneticiler` | 6 yönetici; durum sekmeleri (Tümü, Etkin, Devre dışı), arama, sıralama, sayfalama, CSV; yeniden doğrulama kartı (geçerlilik saati ve dört göz notu); TR ve EN; koyu tema; 375 px (yatay taşma yok, `scrollWidth` 375) | 01, 11, 13 |
| Y10 | Rol talebi ve karar | `/yoneticiler`, Rol talepleri sekmesi | Deniz talep açtı (Onaylayan → Katalog editörü); kendi talebinde satır menüsü yok; süresi geçmiş yeniden doğrulamayla onay "yeniden doğrulama gerekli" dedi ve pencerede doğrulama düğmesi çıktı; doğrulamadan sonra seed talebi onaylandı (Giren'e Moderatör; denetimde `admin.role.granted`); Ada (ikinci admin, `admin-grant` ile) Deniz'in talebini onayladı; Ada'nın açtığı talebi Deniz notla, yeniden doğrulamasız reddetti; Deniz'in açtığı Kerem → Destek talebini Ada onayladı | 02, 03, 04, 05 |
| Y11 | Ayrıntı çekmecesi ve devre dışı bırakma | `/yoneticiler`, satır | Çekmece: durum, roller, son giriş, kayıt, rol talepleri; admin rolündeki kişide "önce rol talebiyle admin rolünden çıkarılır" notu ve devre dışı düğmesi yok. Kerem devre dışı bırakıldı (gerekçe 10–500 karakter): "Devre dışı bırakıldı; oturumlar kapandı", durum "Devre dışı", denetimde `admin.user.deactivated`. Kerem o sırada çıkış yapmıştı; açık oturumun düşmesi `admin.int` testinde denetleniyor | 09, 10, 14 |
| Y12 | Denetim kaydı, admin (A-17) | `/denetim` | "Tüm kayıt" ve "Kendi kaydım" sekmeleri (`GET /admin/v1/me/audit-logs` 200, yalnız Deniz'in satırları, kişi süzgeci yok); süzgeç: aralık, kişi, eylem öneki (`admin.role.` → 7 satır), nesne, istek kimliği; her "Uygula" kayda yazıldı (`backoffice.audit_log.queried`); "Daha eski kayıtlar" 50 → 56, sonra düğme kalktı; çekmece: o anki roller, maskeli IP (127.0.0.x), istek kimliği, önce ve sonra JSON; CSV başlık + 7 satır, IP maskeli; nesne sütununda yönetici kimliği yerine ad; TR, koyu tema, 375 px (`scrollWidth` 375) | 06, 07, 12, 15 |
| Y13 | Denetim kaydı, destek rolü | `/denetim` (Kerem, destek) | Alt başlık "Kendi eylemlerin. Salt okunur." (EN "Your own actions. Read-only."); sekme ve kişi süzgeci yok; 4 satır, hepsi Kerem'in (giriş, çıkış, giriş, ilk kayıt); `GET /admin/v1/audit-logs` doğrudan çağrıldı: 403 `forbidden` | 08 |
| Y14 | Yöneticiler, destek rolü | `/yoneticiler` (Kerem) | "Gerekli rol: Yönetici" kartı; liste ve işlem yok | — (görüntü kaydedilmedi) |

**Backend bağlantıları.** Panel ADM-07'nin 10 ucunun 10'unu kullanıyor (17/17 admin ucu; [ADMIN_KAPSAMI.md](ADMIN_KAPSAMI.md)). Ağ sekmesinde görülenler: `GET /admin/v1/admin-users` 200, `GET /admin/v1/role-change-requests` 200, `POST /admin/v1/role-change-requests` 201, `…/approve` 200 (yeniden doğrulama yokken 403 `reauth-required`), `…/reject` 200, `POST /admin/v1/admin-users/{id}/deactivate` 200, `GET /admin/v1/audit-logs` 200, `GET /admin/v1/audit-logs/{id}` 200, `GET /admin/v1/me/audit-logs` 200; destek rolüyle `GET /admin/v1/audit-logs` 403.

**Testler (yerel, 20.12.2026).** Admin `pnpm test` 7/7 (`nav`, `static-output`, `csv` 3); API birim 311/311 (panel kullanım testi dahil); API entegrasyon 338/338 (`admin.int` içinde ADM-07'nin 3 testi); veritabanı entegrasyon 85 geçti, 1 atlandı (0062 testi ve eşzamanlı karşılıklı rol alma yarışı); tsc, eslint, panel derlemesi; kapılar: secrets 0, deps 0, licenses 0 hata (4 bilinen MPL uyarısı), migrations 0 hata; Ingot `audit_ui` iki sayfada 0 bulgu. SAST ilk yerel koşuda 0 dedi, ama yeni dosyalar git'e eklenmeden koşulmuştu; CI'da 1 bulgu çıktı (`sql.raw` içinde sütun adı) ve `d97a394` ile düzeltildi. CI koşusu 50607351047 ve CodeQL koşusu 50607351098 yeşil (API entegrasyon 338/338, `migrations.int` 86/86, panel derleme ve statik çıktı 7/7).

### Turda bulunup düzeltilenler

| Kimlik | Bulgu | Düzeltme |
|---|---|---|
| A-07-F1 | Çekmeceden açılan rol ve devre dışı pencereleri çekmecenin altında kalıyordu | Pencere açılırken çekmece kapanır (`yoneticiler/page.tsx`); görüntü 14 |
| A-07-F2 | Bütün işlemleri gizli satırda (ör. kendi talebi) boş satır menüsü açılıyordu | `RowMenu` görünür işlem yoksa çizilmez (`kit.tsx`) |
| A-07-F3 | Talep listesinde "Geçerlilik" sütununda karar verenin adı görünüyordu | Ayrı "Karar veren" sütunu; geçerlilik yalnız bekleyen talepte |
| A-07-F4 | Kişi ya da işlem değişince rol seçimi geçersiz kalabiliyordu (ör. sahip olmadığı rolü alma) | Rol, kişi ve işleme göre geçerli ilk role kayar |
| A-07-F5 | Üst düğme "Yeniden dene" diyordu (hata yokken) | "Yenile"; hata kartında "Yeniden dene" kalır |
| A-07-F6 | Denetim tablosunda yönetici nesnesi kısaltılmış kimlikle görünüyordu | Admin listede adı görür (çekmecede ad ve kimlik) |

### Puanlar (madde 44)

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| Y9 Yöneticiler listesi | 8 | 8 | 8 | 9 | — | 8 | 9 | 8 | 7 | 8 |
| Y10 Rol talebi ve karar | 8 | 8 | 8 | 9 | 8 | 8 | 9 | 7 | denenmedi | 8 |
| Y11 Çekmece ve devre dışı | 8 | 8 | 8 | 9 | 8 | — | 9 | 7 | denenmedi | 8 |
| Y12 Denetim kaydı (admin) | 8 | 8 | 7 | 9 | 8 | 8 | 9 | 7 | 6 | 8 |
| Y13 Denetim kaydı (kendi) | 8 | 8 | 7 | 8 | 8 | 8 | 9 | 8 | denenmedi | 8 |
| Y14 Rol gerekli kapısı | 7 | 7 | 8 | 8 | — | — | 9 | 6 | denenmedi | 7 |

Gerekçeler:
- **Y10, Y11:** Akış ve sunucu kuralları tam; reddedilen talebin notu listede görünmüyor (A-O4).
- **Y12:** Eylem kodu ham gösteriliyor (A-D5); dar ekranda süzgeç kartı ilk ekranı dolduruyor (A-D4).
- **Y14:** Rol gerekli kartı ne yapılacağını söylüyor ama kimden rol isteneceğini göstermiyor.

### Açık bulgular

| Kimlik | Önem | Bulgu | Öneri | Dilim |
|---|---|---|---|---|
| A-O4 | Orta | **Düzeltildi (24.12.2026, §24).** Rol talebinin karar notu veritabanında ve denetim kaydında var, ama `RoleChangeRequest` sözleşmesinde alanı yok; panel ret nedenini gösteremiyor | Sözleşmeye `decisionNote`; listede ve çekmecede göster (EKSIKLER G-44) | ADM-10 ile |
| A-O5 | Düşük | Yönetici ve denetim ayrıntısı çekmecede; kalıcı adresi yok (madde 36: satır tıklanınca kalıcı adresli ayrıntı) | Statik çıktıda sorgu parametresiyle (`?id=`) çekmeceyi aç; bağlantı paylaşılabilir olsun | ADM-10 ile |
| A-D4 | Düşük | 375 px'te denetim süzgeç kartı ilk ekranı dolduruyor; tablo aşağıda kalıyor | Dar ekranda süzgeçleri katlanır bölüme al (uygulanan süzgeç sayısı başlıkta) | ADM-10 ile |
| A-D5 | Düşük | **Kısmen (24.12.2026, §25):** tesisin Denetim kaydı sekmesinde okunur ad var; A-17'de kod hâlâ ham. Denetim tablosunda eylem kodu ham (`admin.user.deactivated`); TR/EN etiket yok | Eylem sözlüğü (kod + iki dilde ad); süzgeçte de seçilebilir liste | ADM-10 ile |

### Varsayım

- Kendi kaydını okumak (`GET /admin/v1/me/audit-logs`) denetim kaydına yazılmaz; yalnız admin sorgusu ve ayrıntı görüntülemesi yazılır (kişi kendi izini okur, başkasının verisine erişmez).
- Kayıtta istek kimliği yoksa yanıtta boş metin (`requestId: ""`) döner; panel "—" gösterir. Sözleşme alanı zorunlu tuttuğu için boş metin seçildi.
- Rol talebinde `Idempotency-Key` kabul edilir ama yanıt saklanmaz; tekrar 409 alır (EKSIKLER G-29).

### Açık soru

- Yok (ADM-07 için). Karar 17 uygulandı: sözleşme esas, "kendi kaydım" ucu eklendi.

### Öneri

- A-O4 kapandı (24.12.2026). A-O5 ve A-D5 açık; sonraki panel dilimiyle. A-D4 telefon genişliği işi, kapsam dışında (sahip kararı, 23.12.2026).

---

## 11. Fotoğraflı giriş sayfaları (20.12.2026)

**Kod sürümü:** `346b644` üstüne fotoğraflı kalıp değişiklikleri (bu bölümle aynı commit).

**Ortam:**
- Web üretim derlemesi (`next start`) 127.0.0.1:3000.
- `api-admin` 127.0.0.1:3100: ayrı veritabanı, yerel deneme kimlik sağlayıcısı 127.0.0.1:3190.
- Ana API yerelde başlamadı. Yerel yapılandırmada `PAYOUT_KEK_VERSION` yok. Web'in `/v1` istekleri 500 döndü.

**Araçlar:**
- Etkileşim, konsol ve ağ için uygulama içi tarayıcı.
- Görüntüler için geçici profilli headless Chrome. Cihaz, renk teması ve hareket azaltma CDP ile öykünüldü.

Kimlikler test adlarıdır (Deniz, `ada@example.test`). Ekran görüntüleri: `docs/denetim/2026-12-20/foto-01` … `foto-12`.

### Doğrulanmış

**Sayfalar.**

| # | Sayfa | Adres | Ne denendi | Görüntü |
|---|---|---|---|---|
| F1 | Web girişi (U-10) | `/giris` | Açık ve koyu tema. 1440, 768 ve 375 px. İlk Tab e-posta alanına gider. `ada@example.test` ile "Kod gönder": API kapalı olduğu için "Beklenmeyen bir hata oluştu." | 01, 02, 03, 07 |
| F2 | Giriş bağlantısı (U-11) | `/giris/baglanti` | Bağlantısız açılış: "Bağlantı eksik ya da bozuk" ve "Giriş sayfasına git". Koyu tema, 390 px | 04 |
| F3 | E-posta izni onayı (U-12a) | `/bekleme/onay` | Bağlantısız açılış: tek tip mesaj ve "Ana sayfaya dön". 1440 px, açık tema | 05 |
| F4 | Abonelikten çıkış (U-12b) | `/eposta/cik` | Bağlantısız açılış: tek tip mesaj. Koyu tema, 390 px | 06 |
| F5 | Panel girişi | `/giris` | Açık ve koyu tema. TR ve EN: dil düğmesi alt metni ve kaynak satırını da değiştirir. 1440 ve 390 px. Uçtan uca giriş: yerel IdP'de Deniz, MFA ile → `/giris/donus` → Genel bakış | 08, 09, 10 |
| F6 | Panel IdP dönüşü | `/giris/donus` | Parametresiz açılış: "Giriş tamamlanamadı" ve "Giriş sayfasına dön". Koyu tema, 1440 ve 390 px | 11, 12 |

**Fotoğraf ve ağ.**
- Her sayfada yalnız bir fotoğraf iniyor: önceden yüklenen AVIF, 64–66 KB.
- `<img>` önceden yüklenen dosyayı kullanıyor. Aynı fotoğraf iki kez inmiyor.
- Yanıt başlıkları: `Content-Type: image/avif`, `Cache-Control: public, max-age=31536000, immutable`. Bu hem web'de hem `api-admin`'de böyle.
- Fotoğraflar uygulamanın kendi origin'inden geliyor. Dış görsel adresi yok.

**CSP.**
- Web: `img-src 'self' data: blob:`, `style-src 'self' 'nonce-…'`.
- Panel: `img-src 'self' data:`, `style-src 'self'`.
- Konsolda CSP ihlali yok.
- HTML'deki tek `style` özniteliği Next'in yol duyurucusu (`next-route-announcer`). Bu öznitelik betikle CSSOM üzerinden konuyor ve CSP'yi ihlal etmiyor.
- Panelin statik çıktı testi (satır içi stil yok, dış kaynak yok) geçti.

**Konsoldaki hatalar.** İkisi de beklenen durum:
- web `/v1/me` 500: API kapalı;
- panel `/admin/v1/me` 401: oturum yok.

**Erişilebilirlik.**
- İçerik DOM'da fotoğraftan önce geliyor, ilk Tab forma gidiyor.
- Fotoğraf bölgesinin etiketi "Fotoğraf" (EN "Photo").
- Alt metin TR ve EN.
- Hareket azaltma açıkken solma geçişi yok (`animation-name: none`); kapalıyken `ap-fade` (420 ms).

**Dar ekran (375 px).**
- Yatay taşma yok (`scrollWidth` 375).
- Fotoğraf şeridi 260 px.
- Kaynak satırı görünüyor; açıklama cümlesi gizli.

**Fotoğraf içeriği.**
- Panel fotoğrafında sağdaki beyaz nesne kıyıdaki bir teknenin kabini. Plaka ya da logo yok.
- Kırmızılı kişi uzakta ve tanınmıyor.

**Testler (yerel, 20.12.2026):**

| Test | Sonuç |
|---|---|
| Paket testi (`packages/auth-layout`) | 5/5. Katalog, dosyalar ve boyut bütçesi, kaynak listesi, CSS ile katalog uyumu, DOM sırası |
| Panel `pnpm test` | 7/7 (statik çıktı dahil) |
| Web `pnpm test` | 13/13 |
| API birim | 312/312; yeni test: AVIF, WebP ve JPG türü ve değişmez önbellek |
| ci-gates | 19/19 |
| tsc | Paket, panel ve web |
| eslint | 0 |
| Kapılar | secrets 0, sast 0, deps 0, licenses 0 hata (bilinen MPL uyarıları) |
| Ingot `audit_ui` | İki panel sayfasında 0 bulgu |

### Turda bulunup düzeltilenler

| Kimlik | Bulgu | Düzeltme |
|---|---|---|
| F-F1 | Tab önce fotoğrafın iki kaynak bağlantısına gidiyordu, sonra forma | İçerik DOM'da önce. Fotoğraf CSS ızgarasıyla solda ya da üstte. Paket testi sırayı denetler |
| F-F2 | Koyu temada web bağlantıları tarayıcının varsayılan morundaydı | Bağlantılar vurgu rengini kullanır (`apps/web/app/globals.css`); görüntü 04, 06 |

### Puanlar (madde 44)

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| F1 Web girişi | 8 | 8 | 7 | 7 | 7 | — | denenmedi | 8 | 8 | 8 |
| F2 Giriş bağlantısı | 8 | 8 | 7 | 8 | — | — | denenmedi | 7 | 8 | 8 |
| F3 E-posta izni onayı | 8 | 8 | 7 | 8 | — | — | denenmedi | 7 | 8 | 8 |
| F4 Abonelikten çıkış | 8 | 8 | 7 | 8 | — | — | denenmedi | 7 | 8 | 8 |
| F5 Panel girişi | 9 | 8 | 8 | 9 | — | — | 9 | 8 | 8 | 9 |
| F6 Panel IdP dönüşü | 8 | 8 | 8 | 8 | — | — | 9 | 7 | 8 | 8 |

Gerekçeler:
- **F1–F4:** Web'in başarılı yolu bu turda denenmedi, çünkü ana API başlamadı. Bunlar: kod adımı, davet kodu, geçerli bağlantıyla onay ve çıkış. Bu akışlar kalıptan önce P4 ve 18.12.2026 turlarında doğrulanmıştı; bu turda yalnız düzen değişti.
- **İçerik:** Web başlığı ("Hafta sonu planı doğadan başlar") ve marka (`travel`) yer tutucu. Marka adı seçilmedi.

### Açık bulgular

| Kimlik | Önem | Bulgu | Öneri | Dilim |
|---|---|---|---|---|
| F-O1 | Düşük | Turbopack her derlemede AVIF dosyası başına bir "AVIF image not supported" uyarısı veriyor (web ve panelde 12'şer). Dosya yine çıkıyor ve adresi doğru; boyutlar katalogdan geliyor | Uyarı zararsız, ama günlüğü kalabalıklaştırıyor. Next AVIF boyut okumayı desteklerse kendiliğinden kalkar; şimdilik kod açıklamasında yazıyor (`sources.ts`) | — |
| F-O2 | Düşük | Ana API yerelde başlamıyor: açılışta "Yapılandırma eksik: PAYOUT_KEK_VERSION" diyor (yerel ortam dosyasında bu anahtar yok). Web akışlarının başarılı yolu bu yüzden yerelde gezilemedi | Sahip yerel ortam dosyasına bu anahtarın deneme değerini ekler. Örnek dosyada olup olmadığı bu turda bakılmadı; ortam dosyaları açılmıyor | G-45 |
| F-O3 | Düşük | Web metinleri TR sabit; kalıbın başlığı ve açıklaması da öyle. Web'de i18n yok | W-1'de web i18n gelince kalıp metinleri sözlüğe taşınır. Alt metinler pakette zaten TR ve EN | W-1 |

### Varsayım

- Fotoğrafın sayfada süs olarak kullanılması Unsplash Lisansı'ndaki "benzer ya da rakip hizmet için toplama" yasağına girmiyor. (İlk tur. Aynı gün görseller Pexels'e geçti; bkz. §12.)
- Alt metinler paylaşılan katalogda tutuldu, panelin sözlüğünde değil. Web'de sözlük yok ve tek kaynak iki uygulamaya da yetiyor. Panel dili `lang` ile seçiliyor.

### Açık soru

- Ahşap ev ve iskele gibi özel mülk görünen fotoğrafların reklam ve pazarlamada kullanılması için mülk izni gerekir mi? **[HUKUK-UZMAN]** Giriş sayfasındaki süs kullanımı için şu an engel görülmedi.

### Öneri

- Pilot bölgelerden kendi çekimimiz gelince stok fotoğraflar değiştirilsin. İğneada longozu için uygun ücretsiz fotoğraf bulunamadı.
- Kayıt, üyelik ve gizlilik sayfaları yazılınca aynı kalıp kullanılsın. Kartepe ve Sapanca orman fotoğrafları bu sayfalar için ayrıldı.

---

## 12. Giriş sayfaları ikinci tur: video, yeni görseller, klasik form (20.12.2026)

**Sahip kararları (20.12.2026):**
- Fotoğrafçı satırı kaldırıldı.
- Görseller sahibin seçtiği yedi Pexels görseli. Yüz içermeyen altı fotoğraf ve bir video; video poster karesi de görsel sayılıyor.
- Giriş sayfalarında geniş ekranda sessiz döngülü video.
- Form klasik giriş sayfası gibi, parolasız.

Ayrıntı: [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md) §2.2 ve [packages/auth-layout/FOTOGRAF_KAYNAKLARI.md](packages/auth-layout/FOTOGRAF_KAYNAKLARI.md).

**Ortam:**
- Yerel üretim derlemesi. Panel `api-admin` (:3100) üzerinden, web `next start` (:3000) ile sunuldu.
- Yerel deneme IdP'si (:3190) çalışıyordu.
- Ana API yerelde yine başlamadı (F-O2).

**Araçlar:** Geçici profilli headless Chrome. Cihaz, tema ve hareket azaltma CDP ile öykünüldü; formlar betikle dolduruldu.

Kimlikler test adlarıdır (Deniz, `deniz@ornek.com`). Ekran görüntüleri: `docs/denetim/2026-12-20/foto-13` … `foto-22`.

### Doğrulanmış

**Sayfalar.**

| # | Sayfa | Adres | Ne denendi | Görüntü |
|---|---|---|---|---|
| G1 | Panel girişi | `/giris` | Açık ve koyu tema, 1440 px: video oynuyor (WebM seçildi), poster altta. 390 px: video yok, poster var. Hareket azaltma: video ve düğme yok | 13, 14, 15, 18 |
| G2 | Panel girişi, form | `/giris` | `deniz-sirket` → "Geçerli bir e-posta yaz"; alan `aria-invalid`, hata `aria-describedby` ile bağlı, istek gitmedi. `deniz@ornek.com` ile "Devam et" → istek gövdesi `{"loginHint":"deniz@ornek.com"}`, yanıt 201, IdP adresinde `login_hint=deniz@ornek.com`, düğme "Yönlendiriliyor…" ve alan kilitli. Ardından yerel IdP sayfası açıldı | 16 |
| G3 | Panel girişi, video düğmesi | `/giris` | Durdur: video duruyor, etiket "Arka plan videosunu oynat", tercih sekmede saklanıyor | 16 |
| G4 | Panel girişi, EN | `/giris` | Başlık, alan, düğmeler, "veya", davet satırı ve video düğmesinin etiketi İngilizce | 17 |
| G5 | Web girişi (U-10) | `/giris` | "Giriş yap veya kaydol"; 1440 px'te video oynuyor, 390 px'te poster. Düğmeler: "Devam et", "Davet kodum var" (Google düğmesi yok) | 19, 20 |
| G6 | Web girişi, davet kodu | `/giris` | "Davet kodum var" → "Davet kodu" alanı açılıyor (zorunlu değil), bağlantı kayboluyor | 21 |
| G7 | Giriş bağlantısı, onay, çıkış | `/giris/baglanti`, `/bekleme/onay`, `/eposta/cik` | Doğru fotoğraf (sisli kamp, kıyı kampı, gece kampı), video yok, sayfa metinleri aynı | 22 |

**Video ve ağ.**
- `api-admin`:
  - `Range: bytes=0-1023` → 206, `Content-Range: bytes 0-1023/2060541`, `Accept-Ranges: bytes`, `Content-Type: video/mp4`;
  - aralık dışı istek → 416, `Content-Range: bytes */1369903`;
  - Range'siz istek → 200 ve tam dosya.
- Web (`next start`): aynı `Range` isteğine 206.
- İki uygulamada da `Cache-Control: public, max-age=31536000, immutable` (ad sürümlü: `sisli-gol-v1`).
- CSP:
  - Panel HTML'inde `media-src 'self'` var; geri kalanı aynı (`default-src 'none'`).
  - Web'de `default-src 'self'` videoyu kapsıyor.
- Video dosyaları 1,3 MB (WebM) ve 2,0 MB (MP4). Dar ekranda, hareket azaltmada ve veri tasarrufunda hiç indirilmiyor; bileşen `<video>` öğesini eklemiyor.

**Görsel içeriği.**
- Tanınabilir yüz yok.
- Yemek köşesi fotoğrafında QR kodlu kart, hoparlör markası ve aynadaki neon yazı bulanıklaştırıldı (henüz bir sayfada kullanılmıyor).
- Dosyalarda EXIF ve konum verisi yok.

**Testler (yerel, 20.12.2026):**

| Test | Sonuç |
|---|---|
| Paket testi (`packages/auth-layout`) | 7/7. Yeni: Pexels kaynak deseni, video dosyaları ve bütçesi, video bileşeninin koşulları (geniş ekran, hareket azaltma, veri tasarrufu, sessiz, durdurulabilir) |
| Panel `pnpm test` | 7/7 |
| Web `pnpm test` | 13/13 |
| API birim | 316/316. Yeni: `login_hint` (yalnız verilince, kodlanmış, ek parametre sızdırmaz); MP4 ve WebM türü, sürümlü adla değişmez önbellek; `Range` çözümü; 206, 416 ve 200 yanıtları |
| Panel tümleşik (`admin.int.test.ts`, yerel veritabanı) | 16/16. Yeni: ipucu IdP adresine gider; IdP başka hesapla dönerse oturum o hesaba açılır; şemaya uymayan gövde 422 |
| ci-gates | 19/19 |
| tsc | Paket; panel ve web derlemesi |
| eslint | 0 |
| Kapılar | secrets 0, sast 0, deps 0, licenses 0 hata (bilinen MPL uyarıları) |
| Ingot `audit_ui` | Panel girişinde 0 bulgu |

**Güvenlik (AUT-01, WEB-02, INP).**
- E-posta yalnız IdP'ye hesap seçimi ipucudur; yetki kararına girmez. Tümleşik test bunu gösteriyor: ipucu `deniz@ornek.com` iken IdP başka hesapla döndü ve oturum o hesaba açıldı.
- Gövde şeması sözleşmeden gelir:
  - `additionalProperties: false`;
  - 3–254 karakter;
  - boşluksuz, tek `@`.
- İpucu `URLSearchParams` ile eklenir; `&prompt=none` gibi bir değer ayrı parametreye dönüşmez (birim testi).

### Turda bulunup düzeltilenler

| Kimlik | Bulgu | Düzeltme |
|---|---|---|
| F-F3 | Web'deki yeni açıklama satırı paketin görsel üstü açıklamasıyla aynı sınıf adını (`ap-lead`) kullanıyordu; paket kuralı onu dar ekranda gizlerdi | Web sınıfı `auth-lead` oldu |
| F-F4 | Tümleşik test ilk koşuda eski derlemeyle çalıştı (`pnpm build` yalnız kaynağı derler) | Testler `tsc -p tsconfig.json` ile derlenip yeniden koşuldu; sonuç yukarıda |

### Puanlar (madde 44)

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| G1–G4 Panel girişi | 9 | 9 | 8 | 9 | 9 | — | 9 | 9 | 8 | 9 |
| G5–G6 Web girişi | 9 | 8 | 8 | 8 | 8 | — | denenmedi | 8 | 8 | 8 |
| G7 Bağlantı, onay, çıkış | 8 | 8 | 7 | 8 | — | — | denenmedi | 7 | 8 | 8 |

Gerekçeler:
- **Web:** Başarılı yol (kod adımı, davet koduyla hesap açma) bu turda denenmedi, çünkü ana API başlamadı (F-O2). Formun istek gövdesi değişmedi; yalnız davet kodu baştan da girilebiliyor.
- **İçerik:** Marka (`travel`) ve web başlığı yer tutucu (20.12.2026'da birezerve oldu, §13).

### Açık bulgular

| Kimlik | Önem | Bulgu | Öneri | Dilim |
|---|---|---|---|---|
| F-O4 | Düşük | Yerel deneme IdP'si `login_hint` değerini kullanmıyor; hesap listesini her zaman aynı gösteriyor | Gerek yok: Google Workspace ipucuyla hesabı seçer. Yerel IdP yalnız akış denemesi içindir | — |
| F-O5 | Düşük | Safari'de video oynatma gerçek Safari ile denenmedi; `Range` desteği yalnız istekle doğrulandı | Staging'de gerçek Safari ile bakılsın (madde 30–47 turu) | W-1 |

F-O1, F-O2 ve F-O3 açık kalıyor (§11).

### Varsayım

- Görselin sayfada süs olarak kullanılması Pexels Lisansı'ndaki yeniden dağıtma yasağına girmiyor.
- Sisli göl videosu bir göl sahnesi; pilot bölgede çekilmedi. Konum iddiası yok.

### Açık soru

- Mülk ve model izni olmayan stok görsellerin reklamda kullanılması **[HUKUK-UZMAN]**. Ayrıntı: [packages/auth-layout/FOTOGRAF_KAYNAKLARI.md](packages/auth-layout/FOTOGRAF_KAYNAKLARI.md).

### Öneri

- Pilot bölgelerden kendi kısa videomuz ve fotoğraflarımız gelince bunlar değiştirilsin; ad sürümü artırılır (`-v2`).
- Web'de Google ile giriş (U-10 OIDC) yazılınca aynı "veya" çizgisi ve düğme panel gibi eklensin.

---

## 13. Panel girişinde sekmeler ve birezerve markası (20.12.2026)

Sahip kararları (20.12.2026):
- Marka **birezerve**.
- Panelde SSO kalır; giriş, kayıt ve şifremi unuttum görünümleri eklenir.
- Sitede parolalı klasik giriş gelecek (ayrı dilim, EKSIKLER G-69).

Ayrıntı: [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md) §2.2 ve [docs/03-naming.md](docs/03-naming.md) "Karar".

**Ortam:** Yerel üretim derlemesi; panel `api-admin` (:3100) üzerinden sunuldu, yerel deneme IdP'si (:3190) açıktı. Ekran görüntüleri headless Chrome ile alındı, tıklama ve klavye denemeleri uygulamanın tarayıcı panelinde yapıldı. Kimlikler test adlarıdır (Zeynep, `zeynep@ornek.com`). Görüntüler: `docs/denetim/2026-12-20/foto-23` … `foto-27`.

### Doğrulanmış

| # | Sayfa | Adres | Ne denendi | Görüntü |
|---|---|---|---|---|
| H1 | Panel girişi | `/giris` | Üstte "Giriş yap" ve "Kayıt ol" sekmeleri; logo `b`, marka "birezerve yönetim", sekme başlığı "birezerve yönetim". Alanın sağında "Şifremi unuttum", altta "Hesabın yok mu? Kayıt ol" | 23 |
| H2 | Kayıt ol | `/giris#kayit` | Sekmeye tıklayınca adres `#kayit`, başlık "Panel hesabı oluştur", seçili sekme `aria-selected`, odak sekmede. Sol ok tuşu "Giriş yap" sekmesine geçirip odağı taşıdı. Açık ve koyu tema | 24, 25 |
| H3 | Kayıt akışı | `/giris#kayit` | `zeynep@ornek.com` ile "Şirket hesabımla kayıt ol" → yerel IdP açıldı, adreste `login_hint=zeynep@ornek.com` (girişle aynı SSO akışı) | — |
| H4 | Şifremi unuttum | `/giris#sifremi-unuttum` | Bağlantıya tıklayınca adres `#sifremi-unuttum`, başlık "Şifreni mi unuttun?". "Google hesabımı kurtar" bağlantısı `https://accounts.google.com/signin/recovery`, `target="_blank"`, `rel="noopener noreferrer"`, ekran okuyucuya "yeni sekmede açılır". "Girişe dön" ilk görünüme döndü, adres parçası silindi. 1440 ve 390 px | 26, 27 |

**Testler (yerel, 20.12.2026):**

| Test | Sonuç |
|---|---|
| Panel `tsc --noEmit`, eslint | 0 hata |
| Panel `pnpm build` | Geçti |
| Panel `pnpm test` | 7/7 |
| Ingot `audit_ui` | İlk koşuda 1 bulgu (öneri listesinde süs nokta); metin paragrafa çevrildi, ikinci koşu 0 |

**Güvenlik.** Güvenlik modeli değişmedi:
- Kayıt düğmesi yeni bir uç çağırmaz; aynı `POST /admin/v1/auth/oidc/start` akışını başlatır.
- İlk girişte rolsüz hesap açılır; rolü bir yönetici verir, ikinci bir yönetici onaylar (ADM-07, AZ-05).
- Panel parola tutmaz (AUT-01). Kurtarma bağlantısı sabit bir dış adrestir; kullanıcı girdisi içermez.

### Puanlar (madde 44)

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| H1–H4 Panel girişi | 9 | 9 | 9 | 9 | 9 | — | 9 | 9 | 9 | 9 |

### Açık bulgular

| Kimlik | Önem | Bulgu | Öneri | Dilim |
|---|---|---|---|---|
| F-O6 | Düşük | Gerçek Google hesap kurtarma sayfası bu turda açılmadı (dış site); yalnız bağlantının adresi ve öznitelikleri doğrulandı | Staging turunda bir kez açılıp bakılsın | W-1 |
| F-O7 | Orta | Web girişi hâlâ kodla (parolasız); sahip parolalı klasik giriş istedi | G-69 dilimi: PWD-01, PWD-03, PWD-04, AUT-02 ve AUT-03 P0 kontrolleri, sahibin diğer projelerindeki parola kodu taraması | W-1 |

### Öneri

- Web girişi G-69 ile yeniden yapılınca aynı sekme düzeni ("Giriş yap", "Kayıt ol", "Şifremi unuttum") web'e de gelsin; iki uygulama aynı görünür.

## 14. Giriş ekranlarının sade düzeni ve renk paletleri (20.12.2026)

Sahip, §13'teki sekmeli girişi beğenmedi ("daha minimalist", "renkler çok kötü") ve bir renk paketi verdi (37 tasarım referansı için üç arayüzde 111 öneri). Düzeni ve palet seçiciyi ikinci bir kodlama aracı yazdı; bu bölüm onun çıktısının gerçek uygulamada gezilmesi ve düzeltilmesidir. Ayrıntı: [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md) §2.2.

**Ortam:** Yerel üretim derlemeleri. Panel `api-admin` (:3100), yerel deneme IdP'si (:3190), site `next start` (:3000). Sitenin arka ucu (genel API) bu turda **çalışmıyordu**. Tıklama ve klavye denemeleri uygulamanın tarayıcı panelinde, 20 ekran görüntüsü headless Chrome ile alındı. Kimlikler deneme adlarıdır (Deniz, Ada, Kerem; `example.com`). Görüntüler: `docs/denetim/2026-12-20/foto-28…47`.

### Doğrulanmış

| # | Sayfa | Adres | Ne denendi | Görüntü |
|---|---|---|---|---|
| J1 | Panel girişi | `/giris` | Sekme yok; başlık, tek satır açıklama, alan, "Devam et", "veya", "Deneme hesabı seç", "Hesabın yok mu? Kayıt ol". Sağ üstte palet seçici, tema ve dil düğmesi. Açık ve koyu, 1440 ve 390 px | 28–31 |
| J2 | Kayıt ol | `/giris#kayit` | Bağlantıyla geçiş, adres `#kayit`, odak başlıkta. Geçersiz e-posta ("gecersiz adres") → alanın altında hata, `aria-invalid`, istek gitmedi | 32–35 |
| J3 | Şifremi unuttum | `/giris#sifremi-unuttum` | İngilizcede başlık ve metinler; kurtarma bağlantısı `accounts.google.com/signin/recovery`, `target="_blank"`, `rel="noopener noreferrer"`; "Girişe dön" giriş görünümüne döndürdü | 36–39 |
| J4 | Palet, tema, dil | `/giris` | Palet değişince zemin ve düğme rengi değişti, tercih `localStorage`'a yazıldı; tema düğmesi koyu temaya geçirdi; dil düğmesi tüm metinleri ve araç etiketlerini çevirdi | — |
| J5 | Yerel IdP | `:3190/authorize` | Hesap seçici açıldı; sayfada betik yok, konsolda CSP ihlali yok. "MFA olmadan" → panel "Giriş tamamlanamadı … MFA tamamlanmadı" ekranını gösterdi (AUT-01 olumsuz). "MFA ile giriş" → panel açıldı | 40–43 |
| J6 | Yeniden doğrulama | `/hesabim` | "Şimdi yeniden doğrula" → IdP başlığı "Hesabını yeniden doğrula" → MFA ile dönüşte kart "Geçerli: … saatine kadar" gösterdi (SES-03) | — |
| J7 | Site girişi | `:3000/giris` | Aynı çerçeve ve araçlar; palet, tema ve dil değişti. Arka uç kapalıyken "Devam et" → "Bir şeyler ters gitti…" hatası göründü, sayfa çökmedi | 44–47 |
| J8 | Sitenin kardeş sayfaları | `/giris/baglanti`, `/bekleme/onay`, `/eposta/cik` | Dördü de 200 döndü; eksik bağlantı durumunda hata metni ve dönüş bağlantısı göründü | — |

**Turda bulunup düzeltilenler:**

| # | Bulgu | Düzeltme |
|---|---|---|
| 1 | Varsayılan palet gri (Gece Arduvazı) idi; sahibin paketindeki önerilen renkler açılır listede kalıyordu | Varsayılan: panelde paketin önerdiği Gece mavisi, sitede paketin Okyanus paleti; yerel IdP panelle aynı |
| 2 | Panelin içindeki üç "yeniden doğrula" düğmesi giriş paletiyle ve tam genişlikte çiziliyordu (Hesabım kartı, Yöneticiler satırı ve iletişim kutusu) | İki panel sayfası eski hâline döndü; panelin içi kendi düğme sınıflarını kullanır |
| 3 | Fotoğraf tarafındaki metin "Tesisleri ve rezervasyonları tek yerden yönet" idi; panelde rezervasyon yönetimi yok | "Tesisleri ve doğrulamaları tek yerden yönet." (TR ve EN) |
| 4 | Sitede tema ve dil tercihi `localStorage`'a korumasız erişiyordu; depolama engelliyken giriş sayfası açılmazdı | Okuma ve yazma `try/catch` içinde; depolama yoksa varsayılanla açılır |
| 5 | Koyu fotoğraflar (gece kampı) güçlü karartmanın altında görünmüyordu | Koyu fotoğraflarda karartma hafifletildi; açık ve sisli fotoğraflarda beyaz yazının kontrastı için güçlü kaldı |
| 6 | Palet listesi üç ayrı yerde (ad listesi, CSS, yerel IdP) elle tutuluyordu | Sıra ve renk tutarlılığını denetleyen test eklendi |
| 7 | İngilizce marka metni "birezerve yönetim" olmuştu | "birezerve admin" (önceki karar) |

**Testler (yerel, 20.12.2026):**

| Test | Sonuç |
|---|---|
| Panel `tsc --noEmit`, `pnpm build` | Geçti |
| Panel birim testleri | 7/7 |
| Site `pnpm build`, birim testleri | Geçti, 13/13 |
| `@travel/auth-layout` testleri | 10/10 (3 yeni: palet tutarlılığı) |
| API derleme ve birim testleri (yerel IdP'nin üretimde başlamaması dahil) | 316/316 |
| eslint (değişen dosyalar) | 0 hata |
| Ingot `audit_ui` (giriş ve dönüş ekranı) | 0 bulgu |
| Kontrast hesabı (45 palet × açık/koyu, panel ve site) | Eşiğin altında değer yok |

**Güvenlik.** Güvenlik modeli değişmedi; yeni uç yok.
- Panel yalnız kurumsal SSO; parola alanı yok, e-posta yalnız `login_hint` (AUT-01). MFA'sız dönüş reddedildi.
- Yerel IdP yalnız `APP_PROFILE=local|ci` ile başlar (OPS-01, testte). Sayfada betik yok; CSP `default-src 'none'`, stil yalnız açılışta hesaplanan özetle izinli (WEB). `'unsafe-inline'` yok.
- Palet, tema ve dil tercihi `localStorage`'da yalnız görünüm değeridir; kimlik ya da sır içermez.

**Test edilmedi:**
- Sitede e-posta kodu akışı (genel API kapalıydı); yalnız hata durumu görüldü.
- Gerçek Google girişi ve hesap kurtarma sayfası (F-O6).
- Safari ve Firefox; `light-dark()` ve `:has()` desteği yalnız Chromium'da görüldü.

### Puanlar (madde 44)

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| J1–J4 Panel girişi | 8 | 9 | 9 | 9 | 9 | — | 9 | 9 | 9 | 9 |
| J5 Yerel IdP | 8 | 9 | 9 | 9 | 9 | — | 9 | 9 | 9 | 9 |
| J7–J8 Site girişi ve kardeşleri | 8 | 9 | 9 | 7 | 8 | — | test edilmedi | 8 | 9 | 8 |

Görsel puanı kesin palet seçilene kadar 8'de kalır.

### Açık bulgular

| Kimlik | Önem | Bulgu | Öneri | Dilim |
|---|---|---|---|---|
| F-O8 | Orta | Kesin palet seçilmedi; giriş ekranında 45 seçenekli seçici duruyor | **Kapandı (20.12.2026, §15):** sahip seçti, seçici ve 44 palet kaldırıldı | W-1 / ADM |
| F-O9 | Orta | Panelin içi eski renklerde (okyanus mavisi vurgu, lacivert menü); giriş ekranıyla uyumsuz | **Kapandı (20.12.2026, §15):** Gece mavisi panelin içine uygulandı, 20 menü sayfası gezildi | ADM |
| F-O10 | Düşük | Sitede dil İngilizceye geçince sekme başlığı ve `<html lang>` Türkçe kalıyor (içerik `main lang="en"` ile işaretli) | Site geneli dil desteği gelince başlık ve kök dil de çevrilsin | W-1 |
| F-O11 | Düşük | Panelde koyu tema sayfa açıldıktan sonra uygulanıyor; koyu tema kullananlar kısa bir açık kare görür (bu dilimden önce de vardı) | Tema, sayfa çizilmeden önce uygulanmalı (nonce'lu küçük betik ya da sunucu çerezi) | ADM |
| F-O12 | Düşük | Yerel IdP'de palet seçimi panelden taşınmaz (sayfa betiksiz ve depolamasız); yalnız yerel geliştirme | **Kapandı (20.12.2026, §15):** IdP tek palete indi | ADM |

### Öneri

- Sahibin paketi site için çam yeşili öneriyor; aynı günkü "yeşil kullanma" kararı nedeniyle sitede varsayılan mavi (Okyanus) bırakıldı. Karar sahibindir.
- Paketin işlev renkleri (rota mavisi, grup planı moru, fiyat kehribarı) giriş ekranlarında kullanılmadı; ilgili ekranlar (harita, grup planı, fiyat rozeti) yazılırken belirteç olarak eklenmeli.

## 15. Giriş ekranlarında sade ölçüler, sabit palet, sayfa başına fotoğraf ve yasal sayfalar (20.12.2026)

Sahip §14'teki düzeni yine büyük ve kalın buldu ("kalın punto, büyük logo, büyük düğme ve büyük yazı alanı istemiyorum"), kesin paleti seçti ("Evet, bunlar olsun": panelde Gece mavisi, sitede Okyanus) ve her sayfanın solunda ayrı bir fotoğraf ile gizlilik ve hizmet sözleşmesi sayfalarını istedi.

**Ortam:** Yerel üretim derlemeleri. Panel `api-admin` (:3100), yerel deneme IdP'si (:3190), site `next start` (:3000). Sitenin arka ucu (genel API) bu turda **çalışmıyordu**. Giriş ekranı görüntüleri başsız Chrome ile, panelin içi uygulamanın tarayıcı panelinde deneme hesabıyla gezildi.

### Doğrulanmış

| # | Sayfa | Adres | Ne denendi | Görüntü |
|---|---|---|---|---|
| K1 | Panel girişi | `/giris` | Ölçüm: başlık 24 px ve 400 ağırlık; alan ve düğme 40 px; marka işareti 24 px; sayfada 400'den kalın yazı yok; `<select>` (palet seçici) yok. Açık ve koyu, 1440 ve 390 px | 28–31 |
| K2 | Kayıt ol | `/giris#kayit` | Kendi fotoğrafı (sisli kamp sabahı); altta "Gizlilik" ve "Hizmet sözleşmesi" bağlantıları. Açık ve koyu, 1440 ve 390 px | 32–35 |
| K3 | Şifremi unuttum | `/giris#sifremi-unuttum` | Kendi fotoğrafı (ormandaki uçak). Açık ve koyu, 1440 ve 390 px | 36–39 |
| K4 | Panel gizlilik, hizmet sözleşmesi | `/giris#gizlilik`, `/giris#kosullar` | Kısa başlıklar, tek cümlelik maddeler, "Taslak metin" notu, "Girişe dön". Açık 1440, koyu 390; koyu 1440, açık 390 | 48–51 |
| K5 | Giriş dönüşü | `/giris/donus` | Kendi fotoğrafı (kıyı kampı); belirteçsiz açılışta hata durumu | 59 |
| K6 | Yerel IdP | `:3190/authorize` | Tek palet; palet seçici yok, tema ve dil seçimi duruyor. "MFA ile giriş" ile panele girildi. Açık ve koyu, 1440 ve 390 px | 40–43 |
| K7 | Site girişi | `/giris` | Okyanus paleti; formun altında gizlilik ve hizmet sözleşmesi bağlantıları. Açık ve koyu, 1440 ve 390 px | 44–47 |
| K8 | Site gizlilik, hizmet sözleşmesi | `/gizlilik`, `/kosullar` | Kendi fotoğrafları; "Taslak metin" notu; "Girişe dön". Açık 1440, koyu 390 | 52–55 |
| K9 | Site giriş bağlantısı, e-posta izni, abonelikten çıkış | `/giris/baglanti`, `/bekleme/onay`, `/eposta/cik` | Kendi fotoğrafları (palmiye ve uçak, sahil ve uçak, gece orman kampı); belirteçsiz açılışta hata metni | 56–58 |
| K10 | Panelin içi, açık tema | 20 menü sayfası | Hepsi açıldı: Genel bakış, Tesisler, Medya, Tazelik, Dört göz, Belge doğrulama, Bildirim kuyruğu, Destek, Kapalı beta, Dış bağlantılar, Bayraklar ve ayarlar, Entegrasyonlar, Analitik, Sıralama, Sistem, Gönderimler, AI, Yöneticiler, Denetim, Hesabım. Menü `#28334A`, sayfa zemini `#F5F7FC` (hesaplanan stil) | 60 |
| K11 | Panelin içi, koyu tema | Hesabım, Yöneticiler, Genel bakış, Denetim | "Koyu temaya geç" düğmesiyle geçildi; zemin, kart, tablo, rozet ve ana düğme okunur. Sonra açık temaya dönüldü ve çıkış yapıldı | 61 |

**Testler:** `@travel/auth-layout` 12/12 (katalog, palet kilidi, kontrast); panel 7/7; site 13/13; API 316/316; `tsc` ve üç derleme hatasız; değişen dosyalarda ESLint hatasız.

**Güvenlik:** Kimlik modeli değişmedi (panel yalnız SSO, parola alanı yok). Yeni sayfalar durağandır, form içermez. Satır içi stil ve betik eklenmedi; yerel IdP'nin CSS özeti (CSP `style-src`) sayfayla birlikte yeniden hesaplanır. Fotoğraflarda yüz, QR kod ve okunur marka yok (`sade-masa` fotoğrafında QR kodlu kart ve neon yazı bulanık).

### Test edilmedi

- Gerçek telefon ve tablet; Safari ve Firefox; ekran okuyucu.
- İngilizce metinler ekranda tek tek okunmadı (derleme ve tip denetimi geçti).
- Panelin içi 390 px genişlikte yeni paletle gezilmedi; koyu temada 20 sayfanın 4'ü gezildi.
- Sitenin genel API'si kapalıyken form gönderimleri (kod isteme, bağlantıyla giriş, izin onayı).
- Yasal metinler hukukçu tarafından okunmadı **[HUKUK-UZMAN]**.

### Puan (10 üzerinden)

| Sayfa | Görsel | Düzen | Erişilebilirlik | Metin | Not |
|---|---|---|---|---|---|
| K1–K5 Panel giriş görünümleri | 9 | 9 | 9 | 8 | Yasal metin taslak |
| K6 Yerel IdP | 8 | 9 | 9 | 8 | Yalnız yerel geliştirme |
| K7–K9 Site giriş sayfaları | 9 | 9 | 9 | 8 | Arka uç kapalıyken hata durumları görüldü |
| K10–K11 Panelin içi | 8 | 8 | 8 | — | Çoğu sayfa henüz yer tutucu (ADM dilimleri) |

### Açık bulgular

| Kimlik | Önem | Bulgu | Öneri | Dilim |
|---|---|---|---|---|
| F-O13 | Orta | Gizlilik ve hizmet sözleşmesi metinleri taslak; veri sorumlusu, hukuki sebep, saklama süresi ve başvuru yolu yok **[HUKUK-UZMAN]** | Metinler hukuktan gelsin; çerez ve aydınlatma sayfaları eklensin (G-60) | W-6 (metinler hukuktan bekliyor) |
| F-O14 | Düşük | Sitenin giriş dışındaki sayfaları (`/`, `/tesisler`) henüz Okyanus paletinde ve sade ölçülerde değil | W-1'de aynı belirteçlerle yazılsın | W-1 |
| F-O10, F-O11 | Düşük | §14'teki iki bulgu açık (site kök dili, koyu temada kısa açık kare) | §14'teki öneriler | W-1 / ADM |

### Varsayım

- Sahibin "resimlere özgü" sözü, fotoğrafın öne çıktığı ve üstünde yazı olmayan bir düzen olarak yorumlandı; sahip doğrulamadı.

### Öneri

- Yasal metinler geldiğinde onay sürümü (`PRIVACY_NOTICE_VERSION`) yeni metinle birlikte artırılmalı.

### Açık soru

- Hizmet sözleşmesi panelde de gösterilsin mi, yoksa çalışanlar için ayrı bir iç belge mi olacak? **[HUKUK-UZMAN]**

## 16. Panel girişinde kartlı düzen ve sitenin ilk ekran taslağı (20.12.2026)

> **Not (21.12.2026):** Bu bölümdeki kartlı düzeni (iki yanda fotoğraf) sahip reddetti; yerine tek fotoğraflı düzen geldi ([17. bölüm](#17-panel-girişinde-tek-fotoğraflı-düzen-ve-kalın-punto-yasağı-21122026)). `foto-62…71` eski düzeni gösterir.

Sahip panel girişi için bir referans sayfa gösterdi ("burası gibi; sağda solda boş yerde fotoğraflar"), site için ayrı bir referans verdi ve bir açık kaynak panel şablonunu sordu. Panel girişi referanstaki yerleşime geçti; site için kod yazılmadı, plan ve ilk ekranın taslağı hazırlandı (TASARIM_ARASTIRMASI §6).

**Ortam:** Yerel üretim derlemeleri. Panel `api-admin` (:3100), yerel deneme IdP'si (:3190), site `next start` (:3000). Sitenin arka ucu (genel API) bu turda **çalışmıyordu**. Görüntüler başsız Chrome ile, tıklama ve form denemesi uygulamanın tarayıcısında (1024 px) yapıldı. Ekran görüntüleri: `docs/denetim/2026-12-20/foto-62…72`.

### Doğrulanmış

| # | Sayfa | Adres | Ne denendi | Görüntü |
|---|---|---|---|---|
| L1 | Panel girişi | `/giris` | Ortada kart, iki yanda fotoğraf (solda video). Ölçüm (1024 px): kart 432 px, yan fotoğraflar 248 px; başlık ortalı; alan ve düğme 40 px; marka işareti 24 px; 400'den kalın yazı yok. Klavye sırası: tema, dil, şifremi unuttum, e-posta, devam, deneme hesabı, kayıt, yasal bağlantılar, video düğmesi. Açık ve koyu 1440, açık 1024, açık 390 | 62–64, 70 |
| L2 | Kayıt ol | `/giris#kayit` | Bağlantıya tıklandı: başlık "Kayıt ol", odak başlıkta, fotoğraf çifti değişti, video yok. Geçersiz e-postayla gönderildi: alanın altında hata metni, `aria-invalid`, sayfa değişmedi. Koyu 1440 | 65 |
| L3 | Şifremi unuttum | `/giris#sifremi-unuttum` | Kendi fotoğraf çifti; kart içeriğe göre kısalıyor. Açık 1440 | 66 |
| L4 | Gizlilik, hizmet sözleşmesi | `/giris#gizlilik`, `/giris#kosullar` | Uzun metin kartta; fotoğraflar yerinde kalıyor. Dar ekranda kart çerçevesiz, sağdaki fotoğraf yok. Açık 1440, koyu 390 | 67, 68 |
| L5 | Giriş dönüşü | `/giris/donus` | Belirteçsiz açılışta hata durumu, kartta ortalı | 69 |
| L6 | Site girişi | `/giris` | Ortak fotoğraf bileşeni ayrıldıktan sonra eski iki sütunlu düzen aynı: fotoğraf yükleniyor, iki `<source>`, başlık yerinde | — |

Otomatik denetimler: `@travel/auth-layout` tip denetimi ve 13 test (kart üstünde kontrast denetimi eklendi); panel tip denetimi, 7 test ve derleme; site derlemesi ve 13 test; ESLint; Ingot `audit_ui` (0 bulgu).

**Test edilmedi:** gerçek telefon ve tablet, Safari, Firefox, ekran okuyucu, İngilizce metinler, kartlı düzende hareket azaltma ayarı, 1024–1100 px arasındaki ara genişlikler, yavaş bağlantıda sağdaki fotoğrafın geç yüklenmesi. Site taslağı durağan bir görüntüdür; tarayıcıda çalışan bir sayfa değildir.

| Bulgu | Önem | Ne | Öneri | Dilim |
|---|---|---|---|---|
| F-O15 | Düşük | Paneldeki fotoğraf çiftleri eldeki fotoğraflarla kuruldu; sahip bu düzen için yeni fotoğraflar gönderecek | Fotoğraflar gelince çiftler ve kaynak listesi güncellensin | ADM |
| F-O16 | Düşük | 1024 px genişlikte yan fotoğraflar dar (248 px); fotoğrafın yalnız bir şeridi görünüyor | Fotoğraflar seçilirken dikey kadraja uygun olanlar tercih edilsin; gerekirse kırpma odağı fotoğraf başına ayarlansın | ADM |
| F-O14 | Düşük | §15'teki bulgu açık: sitenin giriş dışındaki sayfaları iskelet | Plan ve taslak hazır (TASARIM_ARASTIRMASI §6); karar 23'ten sonra W-1 | W-1 |

### Varsayım

- "Sağda solda" sözü, kartın iki yanında birer fotoğraf olarak yorumlandı; sahip doğrulamadı.

### Öneri

- Yazı ve ölçüde şimdiki ince ve küçük seçenek kalsın; sahibin aynı günkü kararı bu yönde. İki seçeneğin görüntüsü: `foto-71` (panel), `foto-72` (site).

### Açık soru

- EKSIKLER §5 kararları 21–24: yazı ve ölçü, fotoğraflarda yüz, sitenin görünümü, ikinci şablon.

## 17. Panel girişinde tek fotoğraflı düzen ve kalın punto yasağı (21.12.2026)

Sahip 20.12.2026'daki kartlı düzeni (ortada kart, iki yanda fotoğraf) reddetti. Sözleri, sırasıyla: "bir tarafa resim olacak", "bunları kullan" (üç fotoğraf), "resim olsun sadece, üstünde yazılar olsun şeffaf", "arada resim şeffaf gelecek", "sana attıklarımı kullan". Aynı gün: "kalın punto istemiyorum, bu uygulamada yasak".

Yapılanlar:
- Panelin altı giriş sayfası (giriş, kayıt, şifremi unuttum, gizlilik, hizmet sözleşmesi, dönüş) tek fotoğraflı düzene geçti: geniş ekranda solda fotoğraf, sağda form kartı; dar ekranda fotoğraf üstte şerit.
- Fotoğrafın üstünde yarı saydam bir katmanda uygulamanın ne yaptığını anlatan kısa yazı var (TR ve EN). Yazı ince (300).
- Sahibin üç fotoğrafı kullanılıyor; kamp ve çadır fotoğrafları panelden çıktı (sitede duruyor).
- Kalın punto panelde ve sitede kapatıldı: ağırlık en çok 400; kural testle korunuyor.
- **Site girişine (`apps/web`, `/giris`) dokunulmadı.** Sitede yalnız genel stile kalın punto yasağı eklendi.
- Aynı gün sahibin sonraki notlarıyla ("mavi istemiyorum, Airbnb paletlerini kullan", "resim tam kaplasın", "ince ama renkli olsun", "düz kutu değil, modern, hareketli", "sadece birezerve yazacaksın") ikinci tur yapıldı:
  - palet airbnb (panel, giriş, yerel IdP; sitede giriş belirteçleri);
  - fotoğraf sol yarıyı kenardan kenara kaplıyor;
  - üç fotoğraf yavaşça birbirine geçiyor; yazı kutusuz, beyaz ve ince, fotoğrafın üstünde; durdurma düğmesi var;
  - form kartı ana düğme tonunun açık iziyle renkli;
  - marka yalnız "birezerve" (kart, panel menüsü, sekme başlığı, yerel IdP).
  - Bu turun görüntüleri `foto-01…10`'un yerini aldı (geçiş 4. saniyede durdurulup çekildi; foto-10 12. saniyede).
- **Kullanıcı adı ve şifre alanı yok:** sahip sordu (21.12.2026). Panel girişi bugün yalnız SSO. Parolalı girişin arka ucu başka bir oturumda yazılıyor (commit edilmedi); form alanları o uç hazır olunca eklenecek. **Geldi: §18.**

**Ortam:** Yerel üretim derlemeleri. Panel `api-admin` (:3100), yerel deneme IdP'si (:3190), site `next start` (:3000). Sitenin arka ucu (genel API) **çalışmıyordu**; `/tesisler` bu yüzden 500 ve "Bir sorun oluştu" döndü (bu değişiklikten bağımsız). Tıklama ve form denemesi uygulamanın tarayıcısında (1024 px ve 375×812 telefon görünümü), görüntüler başsız Chrome ile. Ekran görüntüleri: `docs/denetim/2026-12-21/foto-01…10`.

### Doğrulanmış

| # | Sayfa | Adres | Ne denendi | Görüntü |
|---|---|---|---|---|
| T1 | Panel girişi | `/giris` | Tek fotoğraf solda (1024 px: fotoğraf 476 px, kart 432 px), yarı saydam katman fotoğrafın içinde. Alan ve düğme 40 px, marka işareti 24 px, başlık 24 px. Klavye sırası: tema, dil, şifremi unuttum, e-posta, devam, deneme hesabı, kayıt, gizlilik, hizmet sözleşmesi. Video yok | 01, 02, 09 |
| T2 | Kayıt ol | `/giris#kayit` | Bağlantıya tıklandı: başlık "Kayıt ol", odak başlıkta, fotoğraf `sade-yemek-odasi`. Geçersiz e-postayla gönderildi: alanın altında hata metni, `aria-invalid="true"`, sayfa değişmedi | 04 |
| T3 | Şifremi unuttum | `/giris#sifremi-unuttum` | Fotoğraf `sade-masa`; kurtarma bağlantısı yeni sekmede ve `noopener noreferrer`; "Girişe dön" girişe döndü | 05 |
| T4 | Gizlilik, hizmet sözleşmesi | `/giris#gizlilik`, `/giris#kosullar` | Beş madde ve "Taslak metin" notu; sayfa kaymadan sığıyor (1024×768). Telefonda kart çerçevesiz, metin fotoğraf şeridinin altında, yatay kaydırma yok | 06, 07 |
| T5 | Giriş dönüşü | `/giris/donus` | Belirteçsiz açılışta hata durumu; "Giriş sayfasına dön" girişe götürdü | 08 |
| T6 | Dil ve tema | `/giris#kosullar` | EN'e geçince başlık, katman yazısı ve fotoğraf alt metni İngilizce; koyu temada katman koyu (`rgb(17 23 34 / 0.66)`), yazı açık. TR ve açık temaya geri dönüldü | 10 |
| T7 | Uçtan uca giriş | `/giris` → IdP → `/` | Deneme hesabıyla (MFA ile) giriş, "Genel bakış" açıldı; çıkış yapınca `/giris` | — |
| T8 | Telefon | 375×812 | Fotoğraf şeridi 292 px, katman şeridin içinde, alan ve düğme 44 px, alan yazısı 16 px; 44 px'ten küçük dokunma hedefi yok; yatay kaydırma yok | 03, 07 |
| T9 | Kalın punto | panel `/`, `/tesisler`, giriş sayfaları, IdP; site `/giris` | Sayfadaki her öğenin hesaplanan ağırlığı ölçüldü: 400'ün üstünde öğe yok. Fotoğraf yazısı 300 | — |
| T11 | Koleksiyon | `/giris` | Üç fotoğraf ve üç yazı sırayla geçiyor (4. saniyede birinci, 12. saniyede ikinci; başsız Chrome'da zaman sabitlenerek). Durdurma düğmesinin etiketi "Fotoğraf geçişini durdur". Fotoğrafın kenar boşluğu ve köşe yarıçapı 0; kart zemini `#FBF4F7`, ana düğme `#872B48`; marka "birezerve" | 01–10 |
| T10 | Hareket azaltma | `/giris` | İlk turda `prefers-reduced-motion` açıkken fotoğrafın solma geçişi yoktu. İkinci turdaki koleksiyon için kural testte var (geçiş yok, yalnız ilk fotoğraf); tarayıcıda denenmedi | — |

Otomatik denetimler: `@travel/auth-layout` tip denetimi ve 14 test (fotoğraf üstündeki yarı saydam katmanda kontrast testi eklendi: en açık ve en koyu fotoğrafta da 4.5:1); panel tip denetimi, 8 test (kalın punto testi eklendi) ve derleme; site tip denetimi, 14 test ve derleme.

**Test edilmedi:** gerçek telefon ve tablet, Safari, Firefox, ekran okuyucu (geçen yazıların okunuşu dahil), Windows'ta sistem yazı tipinin 300 ağırlığı, ikinci turda hareket azaltma ayarı ve panelin içindeki yeni paletin sayfa sayfa görünümü, yavaş bağlantıda fotoğrafın geç yüklenmesi. Panelin giriş dışındaki sayfalarından yalnız "Genel bakış" ve "Tesisler" açıldı; kalın punto yasağının öteki panel sayfalarındaki görünümü gözle bakılmadı (kural bütün öğelere uygulanıyor). Sitenin giriş dışındaki sayfaları genel API çalışmadığı için açılamadı.

| Bulgu | Önem | Ne | Öneri | Dilim |
|---|---|---|---|---|
| F-O17 | Düşük | Kalın punto kalkınca panelde kart başlıkları ve KPI değerleri gövde yazısıyla aynı ağırlıkta; ayrım yalnız boyut ve renkle | Panel sayfaları gezilirken başlıkların ayrıldığı kontrol edilsin; gerekirse boyut ve renkle ayrılsın (kalın punto yok) | ADM |
| F-O14 | Düşük | §15'teki bulgu açık: sitenin giriş dışındaki sayfaları iskelet | Karar 23'ten sonra W-1 | W-1 |

F-O15 ve F-O16 (iki yanlı düzende fotoğraf çiftleri ve dar yan fotoğraf) düzen kalktığı için kapandı.

### Varsayım (yorum; sahip doğrulamadı)

- Fotoğraf solda: sahibin 20.12.2026'daki "her sayfa için bir resim solunda" sözünden.
- "Collection geçsin ama burada değil": fotoğraflar koleksiyon olarak geçiyor; yazı kutuda değil, doğrudan fotoğrafın üstünde.
- Panelin içinde menü koyu bordo (`#481E33`, paketin ikinci tonu); sahip yalnız "Airbnb paletlerini kullan" dedi.
- Form kartın içinde kaldı.
- Aynı yazı altı sayfada da duruyor.
- Fotoğraf dağılımı: giriş ve dönüş `kapida-bavul`, kayıt ve hizmet sözleşmesi `sade-yemek-odasi`, şifremi unuttum ve gizlilik `sade-masa`.

### Öneri

- Sahip görünümü onaylarsa sitenin girişi de aynı düzene alınabilir (karar 23 ile birlikte).

### Açık soru

- EKSIKLER §5 kararları 23–25: sitenin görünümü, ikinci şablon, site şablonu.
- `kapida-bavul` fotoğrafındaki kişiler için model izni ve fotoğraf üstündeki yazının ticari kullanımı **[HUKUK-UZMAN]**.

## 18. Panelde kullanıcı adı ve şifreyle giriş (21.12.2026)

Sahibin sözü: "kullanıcı adı ve şifre neden yok" (karar 30). Arka uç (`/admin/v1/auth/password/login`, `/verify`, `/reauth`; tablo 0064) ve panel formu aynı commit'te (`caece3d`).

Yapılanlar:
- Giriş: "Kullanıcı adı" ve "Şifre" alanları, şifreyi göster ya da gizle düğmesi, "Giriş yap". Şifreden sonra doğrulayıcı kodu her girişte zorunlu (AUT-01). Hatalı kullanıcı adı ya da şifrede tek metin: "Kullanıcı adı ya da şifre hatalı." (AUT-02). Çok denemede kalan süre yazılıyor (`RateLimit-Reset`).
- İlk giriş: doğrulayıcı kaydı. Anahtar dörtlü gruplar hâlinde ve "Uygulamada aç" (`otpauth://`) bağlantısı; anahtar yalnız sayfanın belleğinde, adrese ve tarayıcı deposuna yazılmıyor. Karekod yok (yeni bağımlılık eklenmedi).
- Yeniden doğrulama (Hesabım, Yöneticiler): şifreli hesapta sayfadan ayrılmadan şifre + kod penceresi; şirket hesabı (SSO) eskisi gibi kimlik sağlayıcıya gider.
- "Kayıt ol" ve "Şifremi unuttum": formlar duruyor, gönderince "henüz açılmadı" notu çıkıyor ve istek gitmiyor (arka uçları sıradaki dilim). **Yarım.**
- "Telefonla giriş" ve "Apple ile giriş": "veya" altında, yalnız yerel adreste görünüyor; tıklanınca "Bu giriş yolu henüz açılmadı." (karar 31: SMS sağlayıcısı ve Apple geliştirici hesabı bekleniyor). **Yarım.**

**Ortam:** Yerel üretim derlemeleri; panel `api-admin` (:3100), yalıtılmış yerel veritabanı. Uçtan uca deneme başsız Chrome'da, yerel deneme hesabıyla (`deniz`, rol admin); şifre ve doğrulayıcı anahtarı deneme betiğinin belleğinde kaldı, kodlar sayfada hesaplandı. Görüntü: `docs/denetim/2026-12-21/giris-sifre-formu.png` (boş form).

### Doğrulanmış

| # | Ne denendi | Sonuç |
|---|---|---|
| P1 | Giriş formu | Etiketler "Kullanıcı adı", "Şifre"; `autocomplete` `username` ve `current-password`; boş gönderimde "Kullanıcı adını ve şifreni yaz." |
| P2 | İlk giriş | Şifre → "Doğrulayıcıyı kur"; anahtar dörtlü gruplarda, bağlantı `otpauth://`; adreste ve tarayıcı deposunda anahtar yok. Yanlış kod → "Kod doğru değil. Yeniden dene.", adımda kaldı. Doğru kod → panel; `/me` `authMethod=password`, rol admin |
| P3 | Yeniden doğrulama (Hesabım) | "Şimdi yeniden doğrula" → "Yeniden doğrula" penceresi, adres değişmedi. Yanlış şifre ve kod → "Şifre ya da kod yanlış.", pencere açık, oturum açık (`/me` 200), alanlar temizlendi. Doğru → pencere kapandı, "Yeniden doğrulandı", geçerlilik süresi yazıldı |
| P4 | Çıkış | Hesap menüsünden "Çıkış yap" → `/giris`; `/me` 401 |
| P5 | İkinci giriş | Şifre → "Doğrulama kodu" (kayıt istenmedi); yanlış kod reddedildi, doğru kodla panel |
| P6 | Kayıt ol, Şifremi unuttum | Gönderince "Şifreyle kayıt henüz açılmadı." ve "Şifre yenileme henüz açılmadı."; `/auth/password` isteği 0 |
| P7 | Telefon, Apple | Tıklanınca "Bu giriş yolu henüz açılmadı."; istek yok |
| P8 | Hareket azaltma | F-O18 bulundu ve düzeltildi: fotoğraf artık 10. saniyede de görünüyor, geçiş yok; ayar kapalıyken geçiş sürüyor |

Otomatik denetimler: panel tip denetimi, ESLint, 8 test ve derleme; `@travel/auth-layout` 14 test (hareket azaltma kuralının koleksiyon kuralını ezdiği testi eklendi); API tip denetimi ve "uygulanan her admin ucu panelde kullanılıyor" sözleşme testi (3/3).

**Test edilmedi:** çok denemede bekleme metni (429), beş yanlış koddan sonra biletin düşmesi, 10 dakikalık bilet süresinin dolması, rolsüz hesapta yeniden doğrulama (403), şirket hesabıyla yeniden doğrulamanın bu sürümde yeniden denenmesi, İngilizce metinler ve koyu tema pencerede, telefon genişliğinde pencere, telefondaki gerçek bir doğrulayıcı uygulaması (kodu betik hesapladı), Safari, Firefox, ekran okuyucu, telefon ve Apple düğmelerinin canlı adreste gizlenmesi, sitenin girişinde F-O18 düzeltmesi (aynı parça; site yeniden derlenmedi).

| Bulgu | Önem | Ne | Öneri | Dilim |
|---|---|---|---|---|
| F-O18 | Orta (düzeltildi) | Hareket azaltma açıkken koleksiyon kuralı daha ağır seçiciyle geçişi sürdürüyordu: tek görünen fotoğraf 7. saniyede soluyor, sol yarı 16 saniye boş kalıyordu (panel ve site girişi; 4932e00'dan beri) | Kural aynı ağırlıkta ve sonra yazıldı; testle korunuyor | ADM, W-1 |
| F-O19 | Düşük | Doğrulayıcı kaydında karekod yok; anahtar elle ya da bağlantıyla giriliyor | Karekod için bağımlılık onayı istenirse eklensin | ADM |
| F-O20 | Düşük | Telefon ve Apple düğmeleri adres kontrolüyle gizleniyor (derleme sabiti değil) | Yol açılınca `OPEN_METHODS` listesine girer; canlı adreste bir kez bakılsın | ADM |

### Varsayım (yorum; sahip doğrulamadı)

- Kayıt ve şifre yenileme formları kaldırılmadı, dürüst notla duruyor (sahip "login, register, her şey olması lazım" demişti).
- Yeniden doğrulama penceresi ayrı sayfa değil, açık sayfanın üstünde.

### Öneri

- Kayıt ve şifre yenileme arka ucu gelince aynı formlar bağlanır; not kalkar.

### Açık soru

- Karar 31: telefon için SMS sağlayıcısı, Apple için geliştirici hesabı ve açık https adresi.

## 19. Panelde kayıt ve şifre yenileme, Loopo görünümlü iç ekran (21.12.2026)

Sahibin sözleri: "login, register, her şey olması lazım", "şifremi unuttum ... her şeye kadar" (karar 30); iç ekran için "bak minimalist admin", "çok kötü içerisi, bu nasıl bir renk" (karar 32). Arka uç ADM-14 (migration 0065), panel formları 18. bölümdeki formların gerçek isteğe bağlanmış hâli.

**Ortam:** Yerel üretim derlemeleri; panel `api-admin` (:3100), yalıtılmış yerel veritabanı, yerel worker (e-postaları dosyaya yazıyor, dışarı ileti yok). Tarayıcı: uygulamanın kendi tarayıcısı ve sahibin Chrome'u. Deneme hesapları `ece` (kayıtla açıldı, rolsüz) ve `deniz` (admin); şifreler, doğrulayıcı anahtarı ve bağlantı kodları depoda yok.

### Doğrulanmış

| # | Ne denendi | Sonuç |
|---|---|---|
| K1 | Kayıt formu (`/giris#kayit`) | Kullanıcı adı, e-posta, ad soyad, şifre; gönderince "E-postanı kontrol et" ([foto](docs/denetim/2026-12-21/adm-14-02-kayit-eposta-gonderildi.jpg)). Worker "Yönetim paneli hesabınızı doğrulayın" iletisini yazdı; bağlantı yapılandırılmış panel adresiyle başlıyor |
| K2 | Doğrulama bağlantısı | `/giris/dogrula`: kod adres çubuğundan hemen silindi; hesap ancak "Hesabı doğrula"ya basınca açıldı → "Hesabın açıldı" ([foto](docs/denetim/2026-12-21/adm-14-04-hesap-acildi.jpg)) |
| K3 | Aynı bağlantı ikinci kez | "Bağlantı geçersiz. Bağlantı geçersiz ya da süresi dolmuş." + Yeniden kayıt ol |
| K4 | Şifremi unuttum | Kullanıcı adıyla istek → hesap olsun olmasın aynı "E-postanı kontrol et" metni; worker "Yönetim paneli şifrenizi yenileyin" iletisini yazdı |
| K5 | Şifre yenileme | `/giris/sifre-yenile`: yeni şifre ve tekrarı → "Şifren yenilendi; doğrulama kodu yine istenir; açık oturumların kapatıldı" ([foto](docs/denetim/2026-12-21/adm-14-05-sifre-yenilendi.jpg)); "Yönetim paneli şifreniz değişti" bildirimi yazıldı |
| K6 | Eski şifre | Yenilemeden sonra eski şifreyle giriş isteği 401 |
| K7 | Yeni şifreyle giriş | Şifre → "Doğrulayıcıyı kur" (rolsüz yeni hesabın ilk girişi) |
| K8 | Giriş yolları | `GET /admin/v1/auth/methods` → `sso` ve `register` açık (yerel profil) |
| K9 | İç ekran (Genel bakış) | Açık menü, beyaz içerik paneli, ince çizgili kartlar; "Sorun yok" gri-mor, "Bakılmalı" kehribar; yeşil yok; Türkçe ([foto](docs/denetim/2026-12-21/adm-14-06-panel-ic-acik.jpg)). Sistem koyu modda olsa da açık açılıyor |
| K10 | Sahibin Chrome'unda giriş | Yeni sekmede şifre + kodla panel açıldı; sahip: "evet girildi" |

Otomatik denetimler: API birim 351/351, API entegrasyon 367/367 (yeni: admin-account-recovery 12, admin-sso-off 4), panel 11, `@travel/auth-layout` 15 (yeni: panelin içinde yeşil durum rengi yok), SAST 0, sır taraması 0, göç denetimi 0 hata, modül sınırları ihlalsiz.

**Test edilmedi (tarayıcıda):** üretim profilinde kapalı kayıt (`register:false`, birim ve entegrasyon testinde var), SSO kapalı panelin görünüşü (entegrasyon testinde var), hız sınırı metinleri, süresi dolmuş bağlantı, mobil genişlik ve koyu tema bu turda.

| Bulgu | Önem | Ne | Öneri | Dilim |
|---|---|---|---|---|
| F-O21 | Orta | Yeni sürüm yayınlanınca önceden açık kalmış sekme eski ekranları göstermeyi sürdürüyor (sahibin Chrome'unda eski koyu, İngilizce giriş ekranı göründü; yeni sekmede doğru sürüm açıldı). Sayfa HTML'i `no-cache`, sorun bellekteki eski uygulama | Panel her istekte derleme kimliğini karşılaştırsın; değişmişse giriş ve sayfa geçişinde tam yeniden yükleme | ADM |
| F-O23 | Orta (düzeltildi) | Şifreyle yeniden doğrulama penceresi kabuğun dışında çiziliyor, kabuğun renk değişkenlerini alamıyordu: pencerenin zemini ve alanları görünmüyor, yazılar sayfanın üstüne biniyordu (Yöneticiler, Hesabım) | `--ig-*` değişkenleri `.ig-overlay` ve `.ig-drawer` için de tanımlandı; tarayıcıda pencere beyaz zeminle göründü, rol talebi ve onayı bu pencereden geçti | ADM |
| F-O22 | Düşük | Yerelde kayıt açık ve e-posta dosyaya yazılıyor; deneyen kişi doğrulama bağlantısını göremiyor | Yerel geliştirme için e-posta önizleme sayfası (yalnız `local` profilde) | ADM |

### Varsayım (yorum; sahip doğrulamadı)

- Kayıtla açılan hesap rolsüz: rolü bir admin verir (A-18). Kayıt üretimde alan adı listesi girilene kadar kapalı.
- Loopo görünümünden yalnız düzen ve his alındı; renkler karar 29'daki airbnb paleti.

### Öneri

- F-O21 sunucuya ilk gerçek yayından önce kapansın; yoksa her güncellemede eski sekme karışıklık yaratır.

### Açık soru

- Üretimde panelden kayıt açılacak mı; açılacaksa hangi e-posta alan adları (`ADMIN_REGISTER_EMAIL_DOMAINS`)?

## 20. Panelde telefonla giriş; Google, Apple ve Telefon düğmeleri (21.12.2026)

Sahibin sözleri: "telefon girişine basıyorum açılmıyor", "google ve apple için gerçek ikon kullan", "deneme hesabını geç sil", "google apple telefon ve mail olacak" (karar 31, G-104).

**Ortam:** Yerel üretim derlemeleri; panel `api-admin` (:3100), yalıtılmış yerel veritabanı (migration 0066), yerel worker (SMS ve e-postaları dosyaya yazıyor, dışarı ileti yok). Tarayıcı: uygulamanın kendi tarayıcısı. Deneme hesabına (Deniz) sahte bir numara bağlandı (`admin-local set-phone`).

### Doğrulanmış

| # | Ne denendi | Sonuç |
|---|---|---|
| T1 | Giriş ekranı | Üstte kullanıcı adı ya da e-posta ve şifre; "veya"nın altında Google (renkli G), Apple (tek renk) ve Telefon düğmeleri; "Deneme hesabı seç" yok ([foto](docs/denetim/2026-12-21/adm-15-01-giris-uc-dugme.jpg)) |
| T2 | Telefon görünümü (`#telefon`) | "+90" kutusu ve "5XX XXX XX XX" alanı, "Kod gönder", "Kullanıcı adı ve şifreyle gir" ([foto](docs/denetim/2026-12-21/adm-15-02-telefon-numara.jpg)) |
| T3 | Kod isteği | "SMS kodunu yaz": "Bu numara bir hesaba bağlıysa +90 5** *** ** 12 numarasına kod gönderdik" ([foto](docs/denetim/2026-12-21/adm-15-03-sms-kodu.jpg)); worker SMS'i dosyaya yazdı |
| T4 | Yanlış kod | "Kod doğru değil ya da süresi doldu."; aynı adımda kalındı ([foto](docs/denetim/2026-12-21/adm-15-04-yanlis-kod.jpg)) |
| T5 | Doğru kod | Oturum açılmadı; "Doğrulama kodu" adımı geldi ([foto](docs/denetim/2026-12-21/adm-15-05-dogrulayici-adimi.jpg)) |
| T6 | Doğrulayıcı kodu | Panel açıldı: "Merhaba Deniz" |
| T7 | Giriş yolları | `GET /admin/v1/auth/methods` → `{"sso":true,"register":true,"phone":true}` (yerel profil) |

Otomatik denetimler: API birim 358/358, API entegrasyon 379/379 (yeni: admin-phone-login 12), migrations 86/86, panel 11, SAST 0, sır taraması 0, migration kapısı 0 hata (3 uyarı: indeks `CONCURRENTLY` değil; tablolar yeni ve boş), sınır kapısı ve eslint temiz.

**Test edilmedi (tarayıcıda):** "Numarayı değiştir" ve "Yeni kod iste" düğmeleri, hız sınırı metinleri, karanlık tema ve dar ekran, üretim profilinde kapalı telefon girişi (entegrasyon testinde var), İngilizce metinler.

| Bulgu | Önem | Ne | Öneri | Dilim |
|---|---|---|---|---|
| F-O24 | Yüksek (düzeltildi) | Telefon düğmesine basınca kod isteği "Şu an yapılamıyor" ile düşüyordu: panel telefon uçlarını oturum öncesi uç saymıyor, önce oturum belirteci istiyor ve 401 alıyordu | Telefon uçları oturum öncesi uç listesine eklendi (`apps/admin/lib/api.ts`) | ADM-15 |
| F-O25 | Düşük (düzeltildi) | "+90" kutusu bütün satırı kaplıyor, numara alanı sağa sıkışıyordu (ortak alan sınıfındaki `w-full`) | Kutuya kendi sınıfları verildi | ADM-15 |
| F-O26 | Düşük | Oturum öncesi uç listesi elle tutuluyor; yeni bir giriş ucu eklenince unutulabiliyor (F-O24'ün kökü) | Listeyi sözleşmeden üreten ya da sınayan bir panel testi | ADM |

### Varsayım (yorum; sahip doğrulamadı)

- Telefon, doğrulayıcı kodunun yerine geçmez; ikinci adım olarak kalır (AUT-01). Sahip "telefondan olması lazım" dedi; tek adımlı SMS girişi istemedi.
- SMS metni yalnız marka adıyla başlar ("birezerve giriş kodun: …"), giriş ekranındaki "yalnız birezerve" kararına uyar.

### Öneri

- SMS sağlayıcısı seçilmeden üretimde telefonla giriş açılmasın (K9); açık bırakılırsa süreç uyarı yazıyor, kod gitmiyor.

### Açık soru

- SMS sağlayıcısı hangisi olacak (K9)? İYS ve ileti başı ücret sağlayıcıya göre değişir **[HUKUK-UZMAN]**.
- Üretimde telefonla giriş açıkken sağlayıcı yoksa süreç dursun mu, yoksa yalnız uyarı mı yazsın?

## 21. Giriş yollarının anahtarları panelden (ADM-16, 21.12.2026)

Sahibin sözleri: "sen bağla, yanlış yere gitmesin, google apple ve telefon için", "son hâl API bilgilerini girmek olsun, panele adminin göreceği yere koyarsın" (Karar 33, G-108).

**Ortam:** Yerel üretim derlemeleri; panel `api-admin` (:3100), yalıtılmış yerel veritabanı (migration 0067), yerel worker (SMS ve e-postaları dosyaya yazıyor, dışarı ileti yok). Tarayıcı: uygulamanın kendi tarayıcısı. Girilen bütün anahtarlar sahte deneme değerleri; Apple anahtarı yerelde üretilip denemeden sonra silinen geçici bir P-256 anahtarı.

### Doğrulanmış

| # | Ne denendi | Sonuç |
|---|---|---|
| T1 | Genel bakış (admin) | En üstte "Giriş yolları" kartı: Google, Apple, Telefon (SMS) için "Eksik"; "Anahtarları gir" bağlantısı A-16'ya gidiyor ([foto](docs/denetim/2026-12-21/adm-16-01-genel-bakis-giris-yollari.jpg)) |
| T2 | A-16 Entegrasyonlar | Google, Apple ve SMS kartları; her birinde sağlayıcıda nereden alınacağını anlatan metin, sağlayıcıya yazılacak dönüş adresi ve kopyala düğmesi. Değiştirmeden önce "Yeniden doğrula" isteniyor |
| T3 | Google: boş alanlarla "Giriş ekranında aç" + Kaydet | "Açmak için eksik alan var: İstemci kimliği (Client ID), Gizli anahtar (Client secret)" ([foto](docs/denetim/2026-12-21/adm-16-02-google-eksik-alan.jpg)) |
| T4 | Google: biçimi yanlış istemci kimliği | Alanın altında "Bu alanı kontrol et."; kayıt olmadı |
| T5 | Google: doğru biçimli sahte değerler | "Kaydedildi"; durum "Girişte açık"; gizli anahtar yalnız "Kayıtlı · ••••7f3a"; son değiştiren ve saat görünüyor ([foto](docs/denetim/2026-12-21/adm-16-03-google-kaydedildi-maskeli.jpg)). `GET …/login-providers` yanıtında anahtarın kendisi yok, yalnız `set` ve son 4 karakter; `Cache-Control: private, no-store` |
| T6 | SMS (Netgsm): gönderici adı, abone numarası, API kullanıcısı şifresi | "Kaydedildi", "Girişte açık", şifre "Kayıtlı · ••••91c2" |
| T7 | "Deneme SMS'i gönder" | "Deneme SMS'i +90 5** *** ** 12 numarasına gönderildi"; worker iletiyi dosyaya yazdı (Türkçe karaktersiz: "birezerve deneme mesaji. Bu bir giris kodu degil."), kayıtta `sms.sent` ([foto](docs/denetim/2026-12-21/adm-16-04-sms-deneme-gonderildi.jpg)). Deneme dosyası sonra silindi |
| T8 | Apple: Services ID, Team ID, Key ID ve .p8 dosyası | Dosya okundu ("kaydedince gönderilir"); kaydedince anahtar "Kayıtlı · ••••1829" (açık anahtarın özetinin son 4 karakteri) ([foto](docs/denetim/2026-12-21/adm-16-05-apple-anahtar-maskeli.jpg)) |
| T9 | Apple: "Bağlantıyı kaldır" | Onay penceresi ([foto](docs/denetim/2026-12-21/adm-16-06-baglantiyi-kaldir-onay.jpg)); onaylanınca alanlar boşaldı, anahtar "Girilmedi", "Kaldırıldı" bildirimi |
| T10 | Giriş yolları (Google açık, Apple kaldırılmış) | `GET /admin/v1/auth/methods` → `google: true`, `apple: false` |
| T11 | Google başlangıcı (sayfa Google'a götürülmedi; istek sayfa içinden) | Adres `accounts.google.com/o/oauth2/v2/auth`; dönüş `…/giris/google`, kapsam `openid email profile`, PKCE `S256`, 43 karakterlik state ve nonce. Apple kapalıyken başlangıç 403 `provider-disabled` |
| T12 | Apple düğmesi (Apple kapalı) | Hiçbir yere gitmedi; "Apple ile giriş henüz bağlanmadı…" notu ([foto](docs/denetim/2026-12-21/adm-16-07-apple-kapali-not.jpg)) |
| T13 | Dönüş sayfaları | `/giris/google?error=…` → "Giriş iptal edildi."; `/giris/apple#hata` → "Giriş tamamlanamadı…"; sahte kod ve state ile `/giris/google` → aynı hata, oturum açılmadı ([foto](docs/denetim/2026-12-21/adm-16-08-google-donus-sahte-kod.jpg)). Üçünde de adres çubuğundaki kod, state ve `#` kısmı silindi |
| T14 | A-21 Bağlı hesaplar (yerel veritabanına elle yazılmış sahte Google bağı) | "Google", maskeli adres `d***@e***.com`, bağlanma saati ([foto](docs/denetim/2026-12-21/adm-16-09-hesabim-bagli-hesap.jpg)) |
| T15 | "Bağı kaldır" | Onay penceresi, ardından "Yeniden doğrula" (şifre + kod) istendi ([foto](docs/denetim/2026-12-21/adm-16-10-bag-kaldir-yeniden-dogrula.jpg)) |
| T16 | Yeniden doğrulamadan sonra | Bağ kalktı: "Bağlı Google ya da Apple hesabı yok." ([foto](docs/denetim/2026-12-21/adm-16-11-bag-kaldirildi.jpg)) |

Otomatik denetimler: API birim 381/381, API entegrasyon 396/396 (yeni: admin-login-providers, admin-social-login 8, client-ip 3), migrations 88/88, panel 11, SAST 0, sır taraması 0, migration kapısı 0 hata, sınır kapısı ve eslint temiz.

**Test edilmedi (tarayıcıda):** Google'ın ve Apple'ın kendi giriş sayfalarıyla uçtan uca giriş (gerçek anahtar yok; entegrasyon testinde sahte sağlayıcıyla var), İleti Merkezi seçimi, sürüm çakışması (iki sekmede aynı anda kaydetme), deneme SMS'inin hız sınırı, admin olmayan rolün sayfayı açması (entegrasyon testinde var), karanlık tema ve dar ekran, İngilizce metinler.

| Bulgu | Önem | Ne | Öneri | Dilim |
|---|---|---|---|---|
| F-O27 | Düşük (düzeltildi) | A-21 Bağlı hesaplar kartında dar sütunda maskeli adres "d***" diye kesiliyordu | Adres ve bağlanma saati ikinci satıra alındı | ADM-16 |

### Varsayım (yorum; sahip doğrulamadı)

- Anahtarlar veritabanında zarf şifrelemesiyle durur; ana anahtar (`INTEGRATION_SECRET_KEK`) sunucudaki gizli dosyadadır, veritabanı yedeği tek başına anahtarları açmaz (KEY).

### Öneri

- Üretimde ilk iş SMS sağlayıcısının anahtarlarını girip deneme SMS'i göndermek; telefonla giriş ancak bundan sonra açılır.

### Açık soru

- Apple, özel ağdaki bir alan adını (yalnız özel ağdan açılan panel adresi) dönüş adresi olarak kabul ediyor mu? Doğrulanamadı; Apple en sona bırakıldı.

## 22. Sitenin giriş ekranı: hata, odak, tema geçişi ve sekme simgesi (23.12.2026)

Codex'in giriş tasarımı incelendi, bulunan hatalar düzeltildi. Yerleşim ve renk paleti değişmedi (Karar 29 geçerli);
CSP'ye izin eklenmedi, yeni bağımlılık yok. Ortam: üretim derlemeleri (`next build`) ve bu Mac'teki Chrome (başsız);
site 3000, panelin statik çıktısı api-admin'in hesapladığı CSP ile 3103, yerel IdP 3190. Giriş yanıtları tarayıcıda
taklit edildi.

### Doğrulanmış

| Bulgu (önce) | Şimdi | Kanıt |
|---|---|---|
| Yanlış koddan sonra "Farklı e-posta / yeni kod" ile dönünce "Kod yanlış" e-posta adımında kalıyordu | Hata adımla birlikte tutulur; adım değişince silinir | `docs/denetim/2026-12-23/giris-04-eposta-adimina-donus-1440-acik.jpg`, `apps/web/lib/login-form.test.ts` |
| Kod adımına geçince odak sayfanın başına düşüyordu | Odak kod alanına, dönüşte e-posta alanına, davet kodu istenince o alana gider | `docs/denetim/2026-12-23/giris-01-kod-adimi-1440-acik.jpg` |
| Kod adımında "E-postanı yaz…" açıklaması duruyordu | Açıklama yalnız e-posta adımında | aynı görüntü |
| Hatalı alan ekran okuyucuya bildirilmiyordu | `aria-invalid`, `aria-describedby` ve kırmızı kenar; hata metni alanın altında, düğmenin üstünde. Hız sınırı gibi alansız hatada alan işaretlenmez | `docs/denetim/2026-12-23/giris-02-yanlis-kod-1440-acik.jpg`, `docs/denetim/2026-12-23/giris-05-yanlis-kod-390-koyu.jpg` |
| Koyu temada hata metni neredeyse beyazdı (`#fde6e9`) | `#ffa3a3`; site, panel ve yerel IdP'de aynı. Kontrast ve gövde yazısından ayrım testte | `docs/denetim/2026-12-23/giris-03-yanlis-kod-1440-koyu.jpg`, `docs/denetim/2026-12-23/giris-08-panel-hata-1440-koyu.jpg`, `palettes.test.ts` |
| Tema ilk çizimden sonra değişiyordu (sitede 61–177 ms), koyu seçen kişi bir an açık sayfa görüyordu | Kayıtlı tema `public/theme.js` ile çizimden önce yazılır; ölçülen bütün açılışlarda sayfa tek renkle açıldı (site ve panel) | `packages/auth-layout/test/theme-script.test.ts` |
| İngilizcede sekme başlığı ve `<html lang>` Türkçe kalıyordu (WCAG 3.1.1, 2.4.2) | İkisi de İngilizce; Türkçeye dönünce ve sayfa değişince doğru başlık geri gelir | `docs/denetim/2026-12-23/giris-06-ingilizce-gizlilik-1440-acik.jpg` |
| `/favicon.ico` sitede ve panelde 404 | `icon.svg` ve `favicon.ico` (16, 32, 48 px) iki uygulamada | aynı test dosyası |

- Taşma yok, 400'den kalın yazı yok (1440 ve 390 px).
- Testler: auth-layout 20/20, web 18/18, panel 11/11 (`ADMIN_REQUIRE_OUT=1`), API birim 386/386; lint ve tip kontrolü temiz.

### Varsayım (yorum; sahip doğrulamadı)

- Siteyi ilk kez açan kişi işletim sisteminin temasını görür; panel her zaman açık başlar (21.12.2026 kararı). Bu
  davranış değişmedi.

### Test edilmedi

- Safari, gerçek telefon, ekran okuyucu programı ve gerçek arka uçla uçtan uca giriş.

### Öneri

- ~~Sitenin girişini panelin yerleşimine ve sahibin fotoğraflarına taşımak~~ Yapıldı (bölüm 23).
- Panelin telefondaki fotoğraf şeridini kısaltmak.

## 23. Sitenin girişi panelin düzeninde (23.12.2026)

Sitenin girişi ve öbür beş fotoğraflı sayfası panelin kartlı düzenine geçti (EKSIKLER §5 karar 35). Ekran görüntüleri
sahibe gösterildi, onaydan sonra commit edildi. Kullanılmayan eski kalıp kaldırıldı. Ortam: üretim derlemesi, bu
Mac'teki Chrome (başsız), giriş yanıtları tarayıcıda taklit edildi.

### Doğrulanmış

- `/giris`: üç fotoğraf ve üç yazı, açık ve koyu tema, 1440, 1024, 390 ve 320 px; taşma yok, 400'den kalın yazı yok,
  düşük kontrastlı yazı yok (`docs/denetim/2026-12-23/site-01-giris-masaustu.jpg`, `docs/denetim/2026-12-23/site-02-giris-telefon.jpg`).
- Bölüm 22'deki düzeltmeler yeni düzende de çalışıyor: yanlış kodda odak kod alanında, hata alana bağlı, kod adımında
  e-posta açıklaması yok.
- Geçişi durdurma düğmesi çalışıyor ve adı "Fotoğraf geçişini sürdür" oluyor (WCAG 2.2.2).
- Giriş bağlantısı, e-posta izni, abonelikten çıkış, gizlilik ve hizmet sözleşmesi sayfaları aynı kartta
  (`docs/denetim/2026-12-23/site-03-diger-sayfalar.jpg`).
- Kart üstündeki yazı, alan kenarı ve fotoğraf üstündeki yazının kontrastı site için de testte (`palettes.test.ts`).

### Test edilmedi

- Safari, gerçek telefon, ekran okuyucu programı, gerçek arka uçla giriş.
- Giriş bağlantısı, onay ve abonelikten çıkış formları deneme bağlantısıyla açıldı; düğmeleri gerçek arka uca karşı
  denenmedi.

### Açık soru

- `kapida-bavul` fotoğrafında yüzü kısmen seçilen kişinin model izni yok; fotoğraf artık herkese açık olacak sitede,
  üstünde tanıtım yazısıyla görünüyor. Yayından önce hukukçuya sorulmalı **[HUKUK-UZMAN]**.

## 24. Sistem durumu, Gönderimler ve Analitik ekranları (ADM-10, 24.12.2026)

Panelin uçları hazır bekleyen üç ekranı yazıldı: A-14 Sistem durumu, A-19 Gönderimler, A-20 Analitik ve talep haritası.
Yanında A-01'e iş kartı, üst çubuğa veriye bağlı bildirim zili, A-18'e rol talebinin karar notu geldi. Ortam: üretim
derlemesi, yerel ve yalıtılmış veritabanı, gerçek `api-admin`, `api` ve worker süreçleri, bu Mac'teki Chrome (başsız),
örnek veri (`packages/db/src/seed-operations.ts`), şifre ve doğrulama koduyla giren yerel admin hesabı.

### Doğrulanmış

| Sayfa | Denenen | Sonuç |
|---|---|---|
| A-01 Genel bakış | İş kartı; bildirim zili: sayı, satıra tıklayınca ilgili ekran, "Tümünü okundu say" | Çalışıyor (`docs/denetim/2026-12-24/adm-10-01-genel-bakis-zil.jpg`) |
| A-14 Kuyruklar | Süzgeç, arama, ayrıntı çekmecesi, Esc, kalıcı adres; "Şimdi çalıştır", "Duraklat", "Sürdür" gerekçe ve yeniden doğrulamayla gönderildi | Üç komutu da worker uyguladı, durum ekranda değişti, istek denetim kaydına yazıldı (`docs/denetim/2026-12-24/adm-10-02-sistem-kuyruklar.jpg`, `docs/denetim/2026-12-24/adm-10-04-komut-gerekce-dogrulama.jpg`) |
| A-14 İş geçmişi, Komutlar, Saklama | Süzgeçler, "Daha eskileri getir", ayrıntı | Çalışıyor (`docs/denetim/2026-12-24/adm-10-05-is-gecmisi.jpg`, `docs/denetim/2026-12-24/adm-10-06-saklama.jpg`) |
| A-19 Gönderimler | E-posta, SMS ve İYS sekmeleri, süzgeç, ayrıntı, başarısız e-postayı yeniden deneme | Alıcı hep maskeli. Örnek ileti gerçek kuyrukta olmadığı için komut "İş kuyrukta bulunamadı" ile kapandı; beklenen sonuç (`docs/denetim/2026-12-24/adm-10-07-gonderimler.jpg`) |
| A-20 Ürün ölçümleri | 8 ve 52 hafta, 28 ve 90 gün, olay ayrıntısı, grafikte ok tuşları ve ipucu, tablo görünümü | Çalışıyor (`docs/denetim/2026-12-24/adm-10-08-urun-olcumleri.jpg`, `docs/denetim/2026-12-24/adm-10-09-olay-ayrinti.jpg`) |
| A-20 Talep haritası | Günlük grafik, beş dağılım, CSV | Çalışıyor (`docs/denetim/2026-12-24/adm-10-10-talep-haritasi.jpg`) |
| A-18 Rol talebi | Reddedilen talebin ayrıntısı | Karar notu görünüyor |

- Koyu tema ve İngilizce (`docs/denetim/2026-12-24/adm-10-11-talep-haritasi-koyu-en.jpg`, `docs/denetim/2026-12-24/adm-10-12-sistem-koyu-en.jpg`); 1440, 1280 ve 1024 px'te sayfa yana taşmıyor.
- Bütün istekler 200 döndü; konsolda hata yok (giriş öncesi `GET /me` isteğinin beklenen 401'i dışında). 400'den kalın yazı yok.

### Turda bulunan ve düzeltilen

| Bulgu | Önem | Düzeltme |
|---|---|---|
| Kendini yenileyen ekran açık kaldıkça oturumun 30 dakikalık boşta kalma süresi hiç dolmuyordu; başında kimse olmayan panel 8 saate kadar açık kalabilirdi (SES-03). Bu ekranlarla geldi, yayına çıkmadı | Yüksek | Zamanlayıcının isteği `X-Background-Refresh: 1` taşır ve sunucu süreyi uzatmaz. Panelde istek atan her zamanlayıcı `lib/use-refresh.ts` içinden geçer; ikisi de testte |
| Örnek komutların sonucu işçinin yazmadığı bir koddu; ekranda ham `done` görünüyordu | Düşük | Örnek veri düzeltildi; komut sonucu kodları sözleşme testine eklendi |
| Grafik ekseninde yalnız üç tarih vardı, ortadaki kendi sütununun altında değildi | Düşük | Her tarih kendi sütununun altında |
| Boş sonuç payı "koyu" diye anlatılıyordu; koyu temada tersine açık görünüyor | Düşük | Metin parçanın yerini söylüyor (sütunun alt parçası) |
| Menüdeki "Bildirim ve e-posta gönderimleri" adı menüye sığmıyordu | Düşük | "Gönderimler" |
| Gerekçe kutusu tek satır yüksekliğindeydi | Düşük | Çok satırlı alan yaklaşık dört satır boyunda |

### Test edilmedi

- Üretim sunucusu: bu sürüm kurulmadı.
- Gerçek kuyrukta ölmüş bir e-postanın tarayıcıdan yeniden denenmesi (entegrasyon testinde var).
- Safari, Firefox ve ekran okuyucu programı.
- 30 dakikalık boşta kalma süresinin gerçek saatle dolması (testte zaman ileri alınarak denendi).

### Kalan

- AI servisinin sağlığı, push için tek tek liste, adrese göre son pazarlama kararı (EKSIKLER, G-07).
- Etiketlerin İngilizcesi veritabanında boş olduğundan "Ne arıyorlar" dağılımı İngilizcede de Türkçe görünür.
- A-O5 (yönetici ve denetim ayrıntısının kalıcı adresi) ve A-D5 (denetim eylemlerinin okunur adı).

## 25. Tesisler, Dört göz kuyruğu, Belge doğrulama ve Medya ekranları (ADM-01, ADM-02, ADM-03; 24.12.2026)

Dört ekran ve tesis ayrıntısı (11 sekme) yazıldı ve gerçek `api-admin`, worker, PostgreSQL ve Valkey üzerinde baştan sona
gezildi. Ortam: üretim derlemesi, yerel ve yalıtılmış veritabanı, bu Mac'teki Chrome (başsız), 1440 px. Üç ayrı yerel hesapla
girildi (editör, doğrulayıcı, yönetici); moderatör ve destek rolü aynı deneme hesabına geçici verilerek denendi.
Örnek veri: `packages/db/src/seed-catalog.ts` (12 tesis, her durumdan en az biri; 11 örnek görüntü).

### Doğrulanmış

| Sayfa | Denenen | Sonuç | Puan (10 üzerinden) |
|---|---|---|---|
| A-02 Tesisler | Arama (Türkçe harfe duyarsız), beş süzgeç, sıralama, sonuçsuz arama, CSV düğmesi, satırdan ayrıntı | Çalışıyor (`docs/denetim/2026-12-24/adm-01-01-tesis-listesi.jpg`) | 9 |
| A-02 Yeni tesis | Boş gönderim, eksik alanlar, kayıt | Hatalı ilk alana odaklanır, hepsi alanın altında yazar | 9 |
| A-03 Genel | Kaydetme, alan başına kaynak ve tarih, iki oturumda aynı anda kayıt | İkinci kayıt 409 aldı; yazılan değer ekranda kaldı, güncel hâl yüklendi, yeniden kaydedilince geçti (`docs/denetim/2026-12-24/adm-01-02-tesis-genel.jpg`, `docs/denetim/2026-12-24/adm-01-03-surum-cakismasi.jpg`) | 9 |
| A-03 Birimler, Sezonlar, İletişim, Fiyat gözlemleri, Belge | Ekleme ve doğrulama; telefon `+90` biçimine çevrildi; bütün tesis için birim fiyatı reddedildi | Çalışıyor | 9 |
| A-03 Medya ve A-07 Medya | İçeriği JPEG olmayan dosya, gerçek fotoğraf, açıklama, silme, ayrıntı | Sahte dosya "Dosyanın içeriği türüyle uyuşmuyor" ile reddedildi; gerçek fotoğraf worker'dan geçip "Hazır" oldu, konum ve kamera bilgisi silindi (`docs/denetim/2026-12-24/adm-01-04-sahte-dosya-ret.jpg`, `docs/denetim/2026-12-24/adm-01-10-medya-ayrinti.jpg`) | 9 |
| A-05 Belge doğrulama | Ekran görüntüsü yükleme, sonuç yazma, kanıtı açma | Belge doğrulandı, 180 günlük süre ve 150. gün hatırlatması yazıldı; kanıt adresi 60 saniyelik ve her açılış denetim kaydında (`docs/denetim/2026-12-24/adm-01-05-belge-dogrulama.jpg`, `docs/denetim/2026-12-24/adm-01-06-kanit-goruntusu.jpg`) | 9 |
| A-04 Dört göz kuyruğu | Önce/sonra farkı, fotoğraf önizlemesi, onay, gerekçesiz ret, gerekçeli ret, geri çekme, bayat revizyon | Editör karar düğmesini görmez. Gönderimden sonra değişen tesis onaylanamaz. Onayla tesis yayına çıktı (`docs/denetim/2026-12-24/adm-01-07-onay-farki.jpg`, `docs/denetim/2026-12-24/adm-01-08-bayat-revizyon.jpg`) | 9 |
| A-03 Yayından kaldırma ve arşiv | Neden seçmeden, seçerek; arşiv penceresi | Tesis hemen askıya alındı, yeniden yayın onay istiyor (`docs/denetim/2026-12-24/adm-01-09-yayindan-kaldir.jpg`). Arşivleme düğmesine basılmadı; entegrasyon testinde var | 9 |
| A-03 Denetim kaydı | Yönetici hesabıyla tesisin bütün kayıtları | 30 kayıt, okunur eylem adlarıyla (`docs/denetim/2026-12-24/adm-01-11-tesis-denetim-kaydi.jpg`) | 8 (kişi kısaltılmış kimlikle görünür) |
| A-03 Dış bağlantılar, Bildirimler | Sekmeler açıldı | Hangi dilimle geleceğini yazar (ADM-05, ADM-06) | — |
| A-01 Genel bakış | "Onay kuyruğu" kartı ve zil satırı | Bekleyen sayı ve en eskisi; ilgili ekrana götürür | 9 |

- **Roller:** editör veri girer, doğrulayıcı karar verir ve belge doğrular, moderatör yalnız yayından kaldırır ve resmî bildirim kanıtı yükler, yönetici yalnız görüntüler (açık form alanı 0), destek rolü bu ekranların hiçbirini açamaz.
- İngilizce ve koyu tema altı ekranda denendi (`docs/denetim/2026-12-24/adm-01-12-tesisler-koyu-en.jpg`): arayüzde Türkçe metin kalmadı, sayfa yana taşmadı. 400'den kalın yazı yok.
- Konsolda beklenen 401 (giriş öncesi `GET /me`), 404 (bilinmeyen kayıt, girilmemiş belge) ve 409 (çakışma denemesi) dışında hata yok.

### Turda bulunan ve düzeltilen

| Bulgu | Önem | Düzeltme |
|---|---|---|
| Onaylayan kişi onayladığı fotoğrafı göremiyordu; farkta yalnız dosya kimliği ve açıklama vardı | Yüksek | Farkta önizleme ve medya kaydına bağlantı |
| Genel bakışta onay bekleyen değişiklik görünmüyordu; doğrulayıcı kuyruğu açmadan bilemezdi | Orta | Kart ve zil satırı (`AdminOverview.revisions`) |
| Tesisi doğrulayıcı kaldırınca "Son değişiklik" satırı editörün adına yeni saat yazıyordu (LOG-01) | Orta | Ad ve saat aynı satırdan okunur; onay, belge doğrulaması ve askı onu değiştirmez |
| Uzun formda hata olunca ekranda bir şey olmuyor gibi görünüyordu | Orta | İlk hatalı alana odak |
| Etiket düğmelerinde seçili olan belli değildi | Orta | Seçili görünüm; panelin düğme sıfırlaması düzeltildi |
| Gönderdikten sonra da "Gönderebilirsiniz" yazıyordu; veri girmeyen role "değişiklik yapınca" deniyordu | Düşük | Metin duruma ve role göre |
| Farkta sezon tarihleri `2026-05-01` biçimindeydi | Düşük | "1 May 2026 – 31 Eki 2026" |
| Bir entegrasyon testi, belge süresi testinin saydığı kayıtları kirletiyordu | Düşük | Test kendi değişikliğini geri alır |

### Test edilmedi

- Üretim sunucusu: bu sürüm ve medya klasörü kurulmadı; kurulum betiklerindeki değişiklik sunucuda denenmedi.
- Aynı anda çok sayıda büyük dosya; Safari, Firefox ve ekran okuyucu programı.
- Diskte yer kalmadığında yükleme (sunucu 503 döner; yalnız birim testinde).

### Kalan

- Dış bağlantılar sekmesi ADM-05 ile doldu (24.12.2026, §29); Bildirimler sekmesi ADM-06 ile dolar.
- CSV ekranda yüklü satırları indirir; bütün kayıtlar için "Daha fazla" ile yüklenmelidir.
- Zararlı yazılım tarayıcısı yok. Koruma: yalnız JPEG, PNG ve WebP, içerik denetimi ve ayrı, yetkisiz süreçte baştan kodlama; PDF kabul edilmez.
- Medya klasörü veritabanı yedeğine girmez (G-102).

## 26. Codex denetimi 7: formların çakışması, kaydedilmemiş bilgi ve kapsam denetimi (24.12.2026)

Codex 7. tur raporu ADM-01, ADM-02, ADM-03 ve ADM-10'da beş işlev bulgusu yazdı. Beşi de kodda doğrulandı ve düzeltildi. Aynı kök
nedenle dört yer daha bulundu. Ortam: §25 ile aynı (yerel `api-admin`, worker, PostgreSQL, Valkey; başsız Chrome, 1440 px).

**Kapsam uyarısı:** Raporda kapsamın kullanıcıyla birlikte daraltıldığı yazıyor. Yeni güvenlik açığı araştırması, saldırı senaryoları ve işlem başına çalışan
yetki denemesi yapılmadı; entegrasyon testleri Codex tarafından koşulmadı. Bu tur, yeni ekranların güvenlik incelemesi sayılmaz.

### Doğrulanmış

| Bulgu | Önem | Düzeltme | Kanıt |
|---|---|---|---|
| D7-01: iki editör aynı anda konumu değiştirince birinin enlemi ile ötekinin boylamı birleşiyordu | Orta | Birlikte anlam taşıyan alanlar bütün olarak birleşir. İki taraf da değiştirdiyse iki değer yan yana yazılır, kişi seçer, seçmeden kaydedilmez | `apps/admin/lib/catalog.test.ts`; tarayıcı (`docs/denetim/2026-12-24/codex7-01-konum-cakismasi.jpg`) |
| D7-02: Genel formunda kaydedilmemiş bilgi varken eski taslak onaya gönderilebiliyordu; sekme değişince yazılan siliniyordu | Orta | Gönder düğmesi kapanır, nedeni ve ilgili bölümün bağlantısı yazar. Genel ve Belge formları sekme değişince durur. Çıkışta sorulur | Tarayıcı (`docs/denetim/2026-12-24/codex7-02-kaydedilmemis-bilgi.jpg`, `docs/denetim/2026-12-24/codex7-03-cikis-sorusu.jpg`); `apps/admin/lib/leave.test.ts` |
| D7-03: kayıt sürerken yazılanlar yanıt gelince siliniyordu | Orta | Kayıt bitene kadar girişler kapalıdır, sonra imleç yerine döner | Tarayıcı: yanıt 1,5 saniye geciktirildi |
| D7-04: panel kapsam testi yalnız yol önekine bakıyordu | Düşük | Yöntem ve tam yol, `lib/api.ts` sözdizimi ağacından okunur; sarmalayıcıyı bir ekranın kullanması da gerekir | `apps/api/test/contract/admin-routes.unit.test.ts` (olumsuz denemelerle) |
| D7-05: "12 34" 1.234 TL sayılıyordu | Düşük | Boşluk yalnız binlik ayracı olarak kabul edilir | `apps/admin/lib/money.test.ts`; tarayıcı |

**Aynı kök nedenle bulunan dört yer:**
- **İletişim kanalı:** birinin yeni yazdığı numara, başkasının eski numara için yaptığı doğrulamayı alabiliyordu. Değer ve doğrulaması artık tek gruptur (`docs/denetim/2026-12-24/codex7-04-iletisim-cakismasi.jpg`).
- **Belge doğrulama:** doğrulayıcı sorgularken editör belge numarasını değiştirirse eski belgenin ekran görüntüsü yeni numara için gönderilebiliyordu. Artık sorgu ve görüntü düşer, nedeni yazar (BUS-01; `docs/denetim/2026-12-24/codex7-05-belge-degisti.jpg`).
- **Birim, aktivite ve sezon:** birinin kaynağı, başkasının değiştirdiği bilgiye yapışabiliyordu. Kaynak anlattığı alanlarla birlikte sorulur.
- **Entegrasyonlar:** bir sağlayıcıda çakışma ya da silme, öteki kartlarda yazılanı da siliyordu. Artık yalnız o kart yenilenir.

**Sıkılaşan kapsam testinin bulduğu iki uç:**
- `GET /admin/v1/admin-users/{adminUserId}`: yönetici ayrıntısı listedeki eski kayıtla açılıyordu; artık güncel kayıt okunur.
- `POST /admin/v1/auth/oidc/start`: kurumsal SSO girişinin panelde düğmesi yok. Açıkça "ekranı yok" listesine yazıldı (G-109).

Bütün menü sayfaları yönetici hesabıyla yeniden açıldı; konsolda beklenmeyen hata yok. Testler: API birim 420/420, API entegrasyon
430/430, panel 58/58.

### Test edilmedi

- Entegrasyonlar kartındaki çakışma sahte 409 yanıtıyla denendi; gerçek iki yönetici ile denenmedi.
- Sezon ve aktivite formunun çakışması yalnız ortak birim testinde; tarayıcıda birim ve iletişim denendi.
- Safari ve Firefox.

### Kalan

- Başka bir panel sayfasından gelindiyse tarayıcının geri düğmesi soru sormadan çıkar; aynı sayfa içindeki geri dönüşte sorulur.
- Çekmecedeki form (birim, sezon, iletişim) kapatılınca yazılanlar sorulmadan silinir.

## 27. Panel ekranlarının güvenlik incelemesi (24.12.2026)

Codex 7. turda bu bölümü yapmamıştı (§26 "Kapsam uyarısı"); inceleme bu depoda Claude tarafından yapıldı. Bağımsız bir üçüncü tarafın
incelemesi değildir. Kapsam: ADM-01, ADM-02, ADM-03, ADM-07 ve ADM-10 uçları, arkasındaki veritabanı fonksiyonları, worker işleri ve
panel ekranları. Ortam: yerel `api-admin`, worker, PostgreSQL ve Valkey. Üretim sunucusuna, alan adına ve üçüncü taraflara istek
atılmadı. Önce meşru işlemin çalıştığı görüldü, sonra tek değişken değiştirildi; yanıt kodu, gövde ve veritabanındaki etki birlikte bakıldı.

Oturumsuz birinin veri okuyabildiği ya da değiştirebildiği bir açık bulunmadı. En ağır bulgu orta önemde (GI-01) ve iki role birden
sahip, içeriden bir kişiyi gerektiriyordu.

### Doğrulanmış

**Güvenlik bulguları (hepsi düzeltildi, testli; migration 0073):**

| No | Bulgu ve ön koşul | Sınıf | CVSS 3.1 / 4.0 | Düzeltme | Kanıt |
|---|---|---|---|---|---|
| GI-01 | Hem veri girişi hem doğrulayıcı rolü olan kişi belge numarasını yazıp, başka bir editör küçük bir düzeltme yaptıktan sonra kendi yazdığı numarayı doğrulayabiliyordu | BUS-01; CWE-841; V2.3.5 | 4.2 `AV:N/AC:H/PR:H/UI:R/S:U/C:N/I:H/A:N`; `AV:N/AC:L/AT:P/PR:H/UI:P/VC:N/VI:H/VA:N/SC:N/SI:N/SA:N` | Bilgiyi yazan herkes tutulur, hiçbiri doğrulayamaz; ekran nedenini yazar | `admin-catalog.int`; `migrations.int` (0073); `docs/denetim/2026-12-24/guvenlik-01-belge-dort-goz.jpg` |
| GI-02 | Rol talebi, talebi açan kişi adminlikten çıkarıldıktan sonra da onaylanabiliyordu | AZ-05; CWE-863; V8.3.2 | 3.1 `AV:N/AC:H/PR:H/UI:R/S:U/C:L/I:L/A:N`; `AV:N/AC:L/AT:P/PR:H/UI:A/VC:L/VI:L/VA:N/SC:N/SI:N/SA:N` | Onay anında talep sahibi yeniden denetlenir | `migrations.int` (0073) |
| GI-03 | Yeni rol verilen kişinin eski oturumu açık kalıyor, eski oturum kimliği yeni yetkiyi kazanıyordu | SES-02; CWE-613; V7.2.4 | 3.7 `AV:N/AC:H/PR:L/UI:R/S:U/C:L/I:L/A:N`; `AV:N/AC:L/AT:P/PR:L/UI:P/VC:L/VI:L/VA:N/SC:N/SI:N/SA:N` | Rol verilince açık oturumlar kapanır, kişi yeniden girer | `admin.int`; `migrations.int` (0062, 0073) |
| GI-04 | Bir hesabın şifresini bilen kişi kod adımındaki sayacı doldurup sahibini girişten ve yeniden doğrulamadan alıkoyabiliyordu | AUT-02; CWE-645; V6.3.1 | 3.7 `AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:L`; `AV:N/AC:L/AT:P/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N` | Bilinen cihaz ve açık oturum kendi sayacını kullanır | `admin-password.int` |
| GI-05 | Adminliği düşen kişinin bekleyen kuyruk komutu yine de uygulanıyordu | AZ-05; CWE-863; V8.3.2 | 3.3 `AV:N/AC:H/PR:H/UI:N/S:U/C:N/I:L/A:L`; `AV:N/AC:L/AT:P/PR:H/UI:N/VC:N/VI:L/VA:L/SC:N/SI:N/SA:N` | Worker komutu alırken isteyeni denetler | `migrations.int` (0073) |
| GI-06 | Gerekçe alanına yazılan telefon ve e-posta, silinemeyen denetim kaydına giriyordu | LOG-02; CWE-532; V16.2.5 | 2.4 `AV:N/AC:L/PR:H/UI:R/S:U/C:L/I:N/A:N`; `AV:N/AC:L/AT:N/PR:H/UI:P/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N` | Hem API'de hem veritabanında maskelenir | `redaction.unit`; `migrations.int` (0073) |
| GI-07 | Talep haritasındaki "en az 3" eşiği kişi değil arama sayıyordu; üç kez arayan tek kişi görünür oluyordu | DAT-01; CWE-359; V14.2.4 | 2.7 `AV:N/AC:L/PR:H/UI:N/S:U/C:L/I:N/A:N`; `AV:N/AC:L/AT:N/PR:H/UI:N/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N` | Eşik ayrı kişi sayar | `migrations.int` (0073) |
| GI-08 | CSV hücresinin içinde `;` ya da sekmeden sonra gelen formül, o ayırıcıyla açılan dosyada çalışabiliyordu | INP-03; CWE-1236; V1.2.10 | 3.1 `AV:N/AC:H/PR:H/UI:R/S:U/C:L/I:L/A:N`; `AV:N/AC:L/AT:P/PR:H/UI:A/VC:L/VI:L/VA:N/SC:N/SI:N/SA:N` | Üç ayırıcı için de metne çevrilir | `apps/admin/lib/csv.test.ts` |
| GI-09 | Sınırdaki PNG ve WebP dosyası işlenirken yaklaşık 1,1 GB bellek kullanıyordu; tesis başına belge ve günlük yükleme sınırı yoktu | RES-01, FIL-02; CWE-770; V2.4.1 | 2.7 `AV:N/AC:L/PR:H/UI:N/S:U/C:N/I:N/A:L`; `AV:N/AC:L/AT:N/PR:H/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N` | PNG ve WebP 25 milyon piksel; 900 MB'ı aşan süreç öldürülür; tesis başına 60 belge, günde 900 yükleme isteği | `media.unit`; `media.int` |

**Kayıt ve sağlamlık düzeltmeleri (tek başına saldırı etkisi gösterilemediği için puan verilmedi):**

- **GI-10, istemci adresi (LOG-01, NET-03; CWE-778):** veritabanı fonksiyonlarının yazdığı denetim satırlarında yalnız vekilin adresi vardı; gerçek istemci adresi artık yazılır, ekranda maskelidir. Adresteki `%` bölge eki kabul edilmez, IPv6 maskesi düzeltildi.
- **GI-11, bozuk metin (INP-01, INP-04; CWE-20):** NUL ya da yarım karakter içeren istek 500 dönüyordu, artık 422. Boşluk ya da görünmeyen karakterle doldurulan gerekçe kabul edilmez.
- **GI-12, arka plan işleri (BUS-05, FIL-02):** geç işlenen olay kapanmış oylamayı ya da geçmiş günü duyurmaz; plan e-postası 48 saat sonra bayattır. Görsel sürecinin biçimsiz yanıtı worker'ı düşürmez. Yarım kalan yükleme dosyaları süpürülür. SMS kuyruğunda işe yaramayan "yeniden dene" düğmesi kapatıldı.

**Sağlam çıkanlar (çalıştırılarak):** yönetim sözleşmesinde yazılmış bütün uçlar gezildi (`admin-security-matrix.int`): oturumsuz ve sahte çerez
401, sözleşme dışı rol 403, altı CSRF biçimi 403, yeniden doğrulama isteyen uçlar 401, okumalar `no-store`, alınan rol ve kapatılan oturum
sonraki istekte geçersiz; reddedilen isteklerde yan etki yok. Onay ile düzenleme ve doğrulama ile düzenleme yarışları, kendi
gönderdiğini onaylama ve başka tesisin kanıtını kullanma denemeleri reddedildi.

**Testler:** API birim 427/427, API entegrasyon 441/441, veritabanı 106/106, panel 59/59; CI koşusu 51562848123, CodeQL koşusu 51562848257, `2e65977`. Tarayıcıda 20 panel sayfası yönetici hesabıyla
açıldı; konsol hatası ve başarısız istek yok.

### Test edilmedi

- Üretim sunucusunda hiçbir deneme yapılmadı; vekil arkasındaki adres (G-101) yalnız yerelde denendi.
- Safari ve Firefox.
- Yerel görsel çözücüye (libvips) yönelik bozuk dosya üretimi (fuzz) yapılmadı.

### Kalan

- **İşletim sistemi sınırı (G-111):** Node izin modeli yerel görsel çözücüyü bağlamaz ve sunucudaki süreçler aynı sistem kullanıcısıyla çalışır. Karar 36'nın gerekçesi bu yüzden düzeltildi, FIL-02 Geçti'den Engellendi'ye alındı. Sunucu düzeni değişeceği için sahibin onayı gerekir.
- **Panelden kayıt (G-112):** üretimde kapalı; açılmadan önce onay sayfası şifreyi yeniden sormalı.
- **Kanıt silme (G-113):** yanlış yüklenen kanıt kaldırılamıyor.
- **Küçük notlar:** talep haritasında görünen bir satırın alt kırılımı 1–2 kişi olabilir; Google ya da Apple bağını kaldırmak aynı kimliğin yeniden bağlanmasını engellemez; `reset-mfa` sonrası ilk giriş yeni doğrulayıcıyı kaydeder, komuttan sonra giriş hemen yapılmalı; genel bakıştaki AI harcaması ve worker sayıları bütün rollere açık (sözleşme böyle).
- 0073'ten önceki denetim satırlarında gerekçe ve adres olduğu gibi durur; kayıt değiştirilemez.

## 28. Tazelik panosu ve haftalık özet (ADM-04; 24.12.2026)

Ortam: yerel `api-admin`, worker, PostgreSQL ve Valkey; başsız Chrome. Hesaplar: veri giren, doğrulayan ve yönetici. E-posta
yerelde dosyaya yazıldı; dışarıya ileti gitmedi.

### Doğrulanmış

| Sayfa | Denenen | Sonuç |
|---|---|---|
| A-09 Tazelik panosu | Bölge × bilgi tablosu, hücreye tıklayıp listeyi süzme, durum ve bilgi süzgeçleri, arama, boş sonuç, süzgeçleri temizleme, satırdan tesisin ilgili sekmesine geçiş, İngilizce | Çalışıyor; liste, tablo ve genel bakıştaki sayı aynı |
| A-03 Medya sekmesi | "Fotoğrafları gözden geçirdim": onay penceresi, vazgeçme, onaylama | Gün bir yıl ileri alındı, panodaki satır düştü, denetim kaydına yazıldı; yönetici rolünde düğme görünmüyor |
| A-01 Genel bakış | Geciken kontrol kartı | Sayı panoyla aynı, bağlantı panoya gidiyor |
| A-14 Sistem durumu | "Haftalık tazelik özeti" işi: ayrıntı, gerekçe ve yeniden doğrulamayla "Şimdi çalıştır" | Komut worker'da çalıştı, on alıcıya birer ileti yazıldı |
| A-19 Gönderimler | Yeni ileti türü, süzgeç, maskeli adres | Çalışıyor |
| Diğer panel sayfaları | 20 menü sayfası yönetici hesabıyla açıldı | Konsol hatası ve başarısız istek yok |

**Turda bulunup düzeltilenler:** tesis başlığı, bilgisi gecikmişken "Yayındaki bilgi güncel" yazıyordu; metin "Yayına alınmayı
bekleyen değişiklik yok" oldu. Tablodaki sayılar sütun başlığıyla hizalandı.

**Testler:** API birim 430 (ilk koşuda biri zaman aşımına uğradı, tek başına üç koşuda geçti), API entegrasyon 445/445, veritabanı 107/107,
panel 61/61. Tür denetimi, eslint, modül sınırları, SAST, migration, lisans ve bağımlılık kapıları geçti. CI koşusu 51619715283,
CodeQL koşusu 51619715410, `2caa313`: ikisi de yeşil.

**Yetki değişikliği (AZ-05):** worker ilk kez bir yönetici fonksiyonunu çalıştırabiliyor: `identity.admin_digest_recipients()` özetin gideceği
kimlik ve adresleri döner. Yönetici tablolarını okuyamadığı ayrıca sınanır; yetki envanteri testi bu tek fonksiyonu adıyla sabitler.

Ekran görüntüleri: `docs/denetim/2026-12-24/adm-04-01-tazelik-panosu.jpg` … `adm-04-06-tazelik-en.jpg`.

### Test edilmedi

- Üretim sunucusu ve gerçek e-posta gönderimi. Zamanlanmış saat (pazartesi 08:00) beklenmedi; zamanlama ayarı testle, iş elle çalıştırmayla doğrulandı.
- Safari, Firefox ve CSV dosyasının indirilip Excel'de açılışı.

### Kalan

- Tazelik oranı (K-04, hedef %95) panoda gösterilmiyor; yalnız geciken ve yaklaşan sayısı var.
- Özet e-postası düz metindir ve kişi başına kapatılamaz.

## 29. Dış bağlantı ve affiliate (ADM-05; 24.12.2026)

Ortam: yerel `api-admin`, worker, PostgreSQL ve Valkey; başsız Chrome. Hesaplar: veri giren, doğrulayan ve yönetici; üçü aynı
anda açık. Alan adları `.test`; dışarıya istek gitmedi.

### Doğrulanmış

| Sayfa | Denenen | Sonuç |
|---|---|---|
| A-13 Partnerler | Boş form, partner ekleme (alan adı ve takip kodu yapıştırılan adresten ayıklanır), bozuk takip kodu, kodu değiştirme, alan adı çıkarınca ve partneri kapatınca uyarı | Çalışıyor; yeni takip kodu açık bağlantının adresine hemen yansıdı |
| A-13 Alan adları | İsteme, geri çekme, onay, gerekçesiz ret (düğme kapalı), gerekçeli ret, iptal | İsteyen yalnız "Geri çek" görür; iptal önce şifre ve kod ister, sonra uygulanır |
| A-13 Bağlantılar | Onaysız alan adıyla kaydetme, onaydan sonra aynı formla kaydetme, kapatma, yeniden açma, silme; süzgeç, arama, boş sonuç | Onaysız alan adını sunucu reddetti (422), form açık kaldı; onaydan sonra kaydoldu |
| A-13, kanaldan gelen bağlantı | WhatsApp, Instagram ve web sitesi satırı | Salt okunur; İletişim sekmesine götürür |
| A-03 Dış bağlantılar sekmesi | Tesisin bağlantıları | Çalışıyor; yer tutucu kalktı |
| A-03 Denetim kaydı | Bağlantı değişikliğinin önce ve sonra değeri | Türkçe adlarla görünüyor |
| Görünüm | İngilizce ve koyu tema | Çalışıyor |
| Diğer panel sayfaları | 20 menü sayfası yönetici hesabıyla açıldı | Konsol hatası ve başarısız istek yok |

**Turda bulunup düzeltilenler:**
- "Bağlantı ekle" adresle doğrudan açılınca tür "Doğrudan"da kalıyordu; form partner listesi gelince çiziliyor.
- Alan adı başka bir ekranda onaylanınca açık form eski listeye bakıp kaydetmeyi durduruyordu; izin kararını artık yalnız sunucu verir.
- Açık bağlantısı olmayan alan adının iptalinde "0 bağlantı kapanır" yazıyordu; ayrı metin eklendi.

**Testler:** API entegrasyon 454/454, veritabanı 108/108, API birim 434/434, panel 66/66. Tür denetimi, eslint, modül sınırları, SAST, migration,
lisans ve bağımlılık kapıları geçti. CI koşusu 51630024408 ve CodeQL koşusu 51630024638 geçti (`bb40f21`).

Ekran görüntüleri: `docs/denetim/2026-12-24/adm-05-01-baglantilar.jpg` … `adm-05-08-ingilizce-koyu.jpg`.

### Test edilmedi

- Üretim sunucusu ve gerçek bir partner programı: partner hesabı yok, takip kodunun karşı tarafta sayıldığı doğrulanmadı.
- Safari, Firefox ve CSV dosyasının indirilip Excel'de açılışı.

### Kalan

- Rezervasyon ve komisyon tutarı panele gelmez; partnerin kendi panelinde izlenir. Partner API'si (Viator, G-24) hesap bekliyor.
- Tıklama ham sayıdır; bot ve önizleme tıklamaları ayrılmaz.
- Partner silinmez, kapatılır.

## 30. Aday tesisler (ADM-17; 24.12.2026)

Ortam: yerel `api-admin`, worker, PostgreSQL ve Valkey; başsız Chrome. Hesaplar: veri giren, doğrulayan ve yönetici; üçü aynı
anda açık. Kaynak verisi örnektir (15 yer, `.test` adresleri); dışarıya istek gitmedi.

### Doğrulanmış

| Sayfa | Denenen | Sonuç |
|---|---|---|
| A-22 Adaylar | Arama, durum süzgeci, güvene göre sıralama, boş sonuç, süzgeç temizleme, CSV içeriği | Çalışıyor |
| A-22 Aday kararı | Nedenle ret, geri alma, olası tekrarı "Ayrı tesis" yapma | Ret telefonu, siteyi ve adresi sildi; geri alınca kaynaktan yeniden geldi |
| A-22 → A-02 Yeni tesis | "Taslağa dönüştür": ad, konum ve adres dolu gelir, kaynak boş gelir | Kaynak seçilmeden kaydolmadı; seçilince taslak açıldı ve aday "Taslak açıldı" oldu. Aynı aday ikinci kez açılamadı |
| A-22 Kurallar | Boş form, sınır dışı uzaklık, tür kodu seçme ve yazma, kaydetme, düzenleme, çalıştırma, silme | Çalışıyor; kaydedilmemiş değişiklik varken çalıştırma kapalı |
| Zamanlanmış iş | Sırası gelen üç kural | 20:45:00'te kendiliğinden çalıştı (66 ms), sıradaki tarihler yazıldı; A-14'te ve Çalışmalar sekmesinde görünüyor |
| Tekrar ayıklama | Adaydan açılan taslaktan sonra örnek verinin yeniden yüklenmesi | Aynı yer bu kez "Tekrar olabilir" geldi ve taslağı gösterdi |
| Roller | Yönetici adaya karar veremez, doğrulayan hiçbirini değiştiremez, tesis formunu açamaz | Ekran nedenini yazıyor; sunucu da reddediyor (`admin-candidates.int`) |
| Görünüm | İngilizce ve koyu tema | Çalışıyor |
| Diğer panel sayfaları | 21 menü sayfası yönetici hesabıyla açıldı | Konsol hatası ve başarısız istek yok (girişten önceki beklenen 401 hariç) |

**Yazım ve tur sırasında bulunup düzeltilenler:**
- Panel rolü bölge tablosunu ve konum işlevlerini okuyamadığı için liste ve kural uçları 500 dönüyordu; yetki genişletilmedi, hazır enlem ve boylam veren görünüm eklendi.
- Listede kaynağın genel başlıkları ("travel and transportation, accommodation") asıl türü gizliyordu; listede yalnız asıl tür kaldı, genel başlıklar Türkçeleştirildi.
- Kural adındaki ve kelimelerdeki art arda boşluklar kaydediliyordu; teke iniyor.

**Testler:** API birim 437/437, veritabanı 112/112, panel 74/74, API entegrasyon 461/462. Geçmeyen test `oidc.int` TOK-03'tür ve bu işle ilgisi yok:
test başlangıç anını bilgisayarın saatinden, olay kaydı veritabanı kabının saatinden alıyor; ölçümde kap 4–5 ms gerideydi. Dosya tek başına art arda dört kez
7/7 geçti; test değiştirilmedi. CI koşusu 51637869751 ve CodeQL koşusu 51637869798 geçti (`19cfc3c`).

Ekran görüntüleri: `docs/denetim/2026-12-24/adm-17-01-adaylar.jpg` … `adm-17-08-ingilizce-koyu.jpg`.

### Test edilmedi

- Gerçek Overture verisi: dosya indirilmedi (sahibin onayı gerekir). Bölgelerimizde kaç yer çıkacağı ve güven puanının ne kadar tuttuğu bilinmiyor.
- Üretim sunucusu; Safari ve Firefox; CSV dosyasının Excel'de açılışı.

### Kalan

- Kaynak verisi operatör komutuyla yüklenir; panelden yükleme bilerek yok.
- Kaynağın yeni sürümü elle yüklenir; kendiliğinden indirme yok.
- Aday yalnız ipucudur: fiyat, fotoğraf ve müsaitlik getirmez. Canlı fiyat G-24 ve G-116 ile gelir.

## 31. Sağlayıcılar (ADM-18; 24.12.2026)

Ortam: yerel `api-admin`, worker, PostgreSQL ve Valkey; başsız Chrome. Hesaplar: veri giren, doğrulayan ve yönetici; üçü aynı
anda açık. Viator'ın yerinde bu makinede çalışan sahte bir sunucu vardı; gerçek Viator'a istek gitmedi, anahtar örnektir.

### Doğrulanmış

| Sayfa | Denenen | Sonuç |
|---|---|---|
| A-23 Bağlantı | Partner ve anahtar olmadan açma, sınır dışı sayı, yanlış anahtar, doğru anahtar, deneme ve gerçek ortam, "Bağlantıyı dene" | Eksikler alanın altında yazıyor; yanlış anahtarda "Hata var", doğruda "Çalışıyor"; Türkiye'deki yerler listelendi |
| A-23 Anahtar | Kaydettikten sonra alan, silme onayı | Alan boş, yalnız son dört karakter görünüyor; silince bağlantı kapandı |
| A-23 Ürün bul | Boş form, yer ve kelimeyle arama, sonucu tesise bağlama, adsız bağlama, sekme değiştirip dönme | Çalışıyor; deneme ortamının sonucu bağlanamıyor ve nedeni yazıyor |
| A-23 Bağlı ürünler | Arama, durum süzgeci, "Fiyata bak", kaldırma, CSV | Çalışıyor; kaldırma onayla |
| A-13 Dış bağlantılar | Sağlayıcı ürününün bağlantısı | Adı ve açık olup olmadığı değişir, adresi değişmez; ürüne bağlantı var |
| Satıştan kalkan ürün | Sahte sunucuda ürün kapatıldı, takip işi A-14'ten elle çalıştırıldı | Bağlantı "Ürün satışta değil" oldu ve sitedeki listeden çıktı |
| Satış bildirimleri | Tesisi belli, tesisi belirsiz ve iptal edilen satış | Üçü de geldi; tesis kampanya kodundan bulundu |
| Çağrı kaydı | Süzgeç, ayrıntı, CSV | Çalışıyor; anahtar ve içerik yazmıyor |
| Sağlayıcı "yavaşla" derse (429) | 45 saniyelik bekleme isteği | Kart "Bekliyor" oldu; ikinci deneme sağlayıcıya hiç gitmedi |
| İki kişi aynı ayarı değiştirirse | Başka oturumda kaydedilen ayar | 409; güncel hâl yüklendi, kişiye söylendi |
| Roller | Veri giren ayarı değiştiremez, yönetici ürün bağlayamaz | Ekran nedenini yazıyor; sunucu da reddediyor (`admin-providers.int`, `admin-security-matrix.int`) |
| Görünüm | İngilizce ve koyu tema | Çalışıyor; Türkçe kalan metin yok |
| Diğer panel sayfaları | 22 menü sayfası yönetici hesabıyla açıldı | Konsol hatası ve başarısız istek yok (girişten önceki beklenen 401 ve çakışma denemesindeki 409 hariç) |

**Tur sırasında bulunup düzeltilenler:**
- **Kaydedilmemiş ayar varken sekme değiştirilince soru çıkmıyordu.** Sayfa adresi sekmesiz açıldığında (`/saglayicilar`) ilk geçiş denetlenmiyordu. Hata ortak adres yardımcısındaydı (`apps/admin/lib/use-hash.ts`); sekmeli bütün sayfaları etkiliyordu, orada düzeltildi.
- Bağlantı sayfasında ayarlar ekranın altında kalıyordu; yönetici için sol sütuna alındı.
- Arama düğmesinin yanında "3 ürün var; ilk 3 tanesi" gibi gereksiz sayı yazıyordu; hepsi gösteriliyorsa yalnız sayı yazıyor.
- CSV'de iki sütunun adı da "Satış" idi; "Satış durumu" ve "Satıldı bildirimi" oldu.
- Fiyatın aramada TL, tek ürün bakışında turu düzenleyenin para biriminde geldiği ekranda yazıyor; çevrilmiyor.

**Testler:** API birim 447/447, API entegrasyon 472/472, veritabanı 113/113, panel 79/79. CI koşusu 51647068877 ve CodeQL koşusu 51647068974 geçti (`3153fb2`).

Ekran görüntüleri: `docs/denetim/2026-12-24/adm-18-01-baglanti.jpg` … `adm-18-11-ingilizce-koyu.jpg`.

### Test edilmedi

- **Gerçek Viator.** Hesap ve anahtar yok; gerçek yanıtın belgedekiyle aynı olduğu, pilot bölgede kaç ürün çıktığı ve satış bildiriminin gelişi görülmedi.
- Üretim sunucusu; Safari ve Firefox; CSV dosyasının Excel'de açılışı.

### Kalan

- Fiyat ve teklif kutusu sitede yok; ürün sitede yalnız bağlantı olarak görünür.
- İkinci sağlayıcı (Nuitée, G-116) aynı katmana bağdaştırıcı olarak eklenir.
- Viator'ın affiliate sözleşmesi okunmadı; kıyas ve yapay zekâ izni "Bilinmiyor" durur **[HUKUK-UZMAN]**.
- TÜRSAB'ın erişim engeli istediği siteler arasında Viator da var (PAZAR §13.5); canlıya açmadan önce avukata sorulmalı **[HUKUK-UZMAN]**.

## 32. Bildirim kuyruğu ve acil kaldırma (ADM-06; 24.12.2026)

Ortam: yerel `api-admin`, worker, PostgreSQL ve Valkey; başsız Chrome. Hesaplar: moderatör, doğrulayan, veri giren ve
yönetici. Bildirimler ve resmî yazılar örnektir; e-postalar bu makinede dosyaya yazıldı, dışarı ileti gitmedi.

### Doğrulanmış

| Sayfa | Denenen | Sonuç |
|---|---|---|
| A-06 Bekleyen | Sıra, konu, süre ve ilgilenen süzgeçleri, boş sonuç, süzgeç temizleme | Resmî yazı, belge sorunu, ötekiler; her grupta süresi önce dolan önce. Çalışıyor |
| A-06 Bildirim | "Ben bakıyorum", devralma, devretme, kuyruğa bırakma, sonuçlandırma | Sonuç seçilmeden ve zorunlu not yazılmadan düğme kapalı; tesis yayındayken "yayından kaldırıldı" sonucu verilemiyor ve nedeni yazıyor |
| A-06 Resmî yazı | Sahte görüntü, gerçek görüntü, aynı yazıyı ikinci kez, yazıp çıkma | Sahte dosya nedeniyle reddedildi; ikinci kayıt "zaten kayıtlı" dedi; kaydedilmemiş bilgi soruldu |
| A-06 Acil kaldırma | Bildirimden açma, ikinci tesisi ekleme, onay, yeniden doğrulama, kaldırma | İki tesis yayından kalktı; sonuç tesis başına yazdı; bildirimin sayfasında "Bu bildirimle yayından kaldırılanlar" göründü |
| Uyarı e-postası | Yeni resmî yazı | Moderatör ve yöneticilere birer ileti yazıldı; A-19'da "Bildirim uyarısı" olarak görünüyor |
| A-14 Sistem | İki yeni iş | "Bildirim uyarısı" ve "Bildirim süresi takibi" çalışıyor |
| A-03 Bildirimler sekmesi | Tesisin bekleyen ve sonuçlanan bildirimleri | Çalışıyor; satır bildirimin sayfasını açıyor |
| İki kişi aynı bildirimi değiştirirse | Araya giren değişiklik | 409; güncel hâl yüklendi, kişiye söylendi |
| Denetim kaydı | Yazı ekleme, görüntü açma, kaldırma, üstlenme, sonuç | Hepsi kayıtlı; tesisin denetim sekmesinde Türkçe adlarıyla görünüyor |
| Roller | Doğrulayan yalnız okur; veri girenin menüsünde sayfa yok, adresle girince gereken rol yazıyor | Sunucu da reddediyor (`admin-reports.int`, `admin-security-matrix.int`) |
| Görünüm | İngilizce ve koyu tema | Çalışıyor; Türkçe kalan metin yok (örnek veri hariç) |
| Diğer panel sayfaları | 22 menü sayfası yönetici hesabıyla açıldı | Konsol hatası ve başarısız istek yok |

**Tur ve test sırasında bulunup düzeltilenler:**
- **Resmî yazı kaydedildikten sonra "Kaydedilmemiş bilgi var" sorusu açılıyordu.** Kayıttan sonraki geçiş artık sorulmuyor.
- **Kuyruğa bırakılan bildirim "Kimse almadı" yazarken durumu "İlgileniliyor" görünüyordu.** Artık "Yeniden sırada" yazıyor; CSV'de de.
- **Panel listelerinin satırları klavyeyle açılamıyordu.** Ortak tabloda düzeltildi: satıra Tab ile gelinir, Enter ile açılır; bütün listelerde geçerli.
- Toplu kaldırmada ortada hata denemesi yoktu; test eklendi, hiçbir tesis kalkmıyor ve iz kalmıyor (BUS-04).

**Testler:** API birim 451/451, API entegrasyon 479/479, veritabanı entegrasyon 103/103 (yedek rolü sınaması yerelde atlandı, CI'da geçti) ve birim 15/15, panel 87/87. İlk tam API koşusunda iki dosyada birer test düştü: matris testi yeni ucun zorunlu tekrar anahtarını göndermiyordu (test düzeltildi); `oidc.int` TOK-03 §30'daki saat farkıdır, yeniden koşunca geçti. CI koşusu 51655550535 ve CodeQL koşusu 51655550418 geçti (`5c44b02`).

Ekran görüntüleri: `docs/denetim/2026-12-24/adm-06-1-kuyruk.jpg` … `adm-06-8-en-koyu.jpg`.

### Test edilmedi

- 12. ve 20. saat uyarısı ekranda beklenerek görülmedi; saatleri değiştirilmiş kayıtlarla testte denendi (`admin-reports.int`, `migrations.int`).
- Gerçek e-posta gönderimi; üretim sunucusu; Safari ve Firefox; CSV dosyasının Excel'de açılışı.

### Kalan

- Bildirim kayıtlarının saklama süresi belirlenmedi (G-118) **[HUKUK-UZMAN]**.
- 12. ve 20. saat uyarısı yalnız resmî yazıda gider (PRD ADM-06 AC3). Kullanıcı bildiriminin süresi kuyrukta, genel bakışta ve zilde görünür; ayrıca e-posta gitmez.
- Bildiren kişiye giden sonuç, sitede ve mobilde bildirim ekranı gelince görünür.

## 33. Bayraklar, ayarlar, sıralama ve kapalı beta (ADM-09; 25.12.2026)

Ortam: yerel `api-admin`, worker, PostgreSQL ve Valkey; başsız Chrome. Hesaplar: yönetici ve veri giren. Bekleme
listesindeki kişiler örnektir; davet e-postası bu makinede dosyaya yazıldı, dışarı ileti gitmedi.

### Doğrulanmış

| Sayfa | Denenen | Sonuç |
|---|---|---|
| A-10 Bayraklar | Açma, kapatma, kısa gerekçe, yeniden doğrulama, hukuk görüşü bekleyen bayrak | Onay penceresi ne değişeceğini yazıyor; gerekçe 10 karakterden kısaysa düğme kapalı; AI ve IBAN bayrağında hukuk uyarısı çıkıyor |
| A-10 Ayarlar | Sınır dışı sayı, uzun sürede kısa süreden küçük sınır, değişiklik olmadan kaydetme, varsayılana dönme, yazıp çıkma, en eski mobil sürüm | Hatalar alanın altında; değişiklik yoksa kaydedilmiyor; kaydedilmemiş bilgi soruluyor; sürüm sınırı kime güncelleme ekranı çıkacağını yazıyor |
| A-10 Geçmiş | Süzgeç, eski değere dönüş | Eski değer yeni sürüm olarak yazıldı; satırda hangi sürümden dönüldüğü görünüyor |
| İki kişi aynı bayrağı değiştirirse | Araya giren değişiklik | 409; güncel değer yüklendi, kişiye söylendi |
| A-11 Sıralama | Toplamı 101 olan taslak, eksi değer, kısa gerekçe, karşılaştırma, etkinleştirme, ilk sürüme dönüş | Toplam 100 olmadan kaydedilmiyor; karşılaştırma ağırlıkları yan yana gösteriyor; tek etkin sürüm kalıyor |
| A-12 Davet kodları | Üretme, kopyalama, kodu kopyalamadan kapatma, iptal, süzgeçler | Kod bir kez görünüyor; kopyalanmadan Esc ya da dışarı tıklama pencereyi kapatmıyor. Kod adreste, sayfada, günlükte ve denetim kaydında yok |
| A-12 Bekleme listesi | Hızlı seçimle altı kişi, beş davet, 61 gün, çıkarma, geri alma | Kişi başına sonuç yazıyor; 61 gün reddedildi; davet yaklaşık beş saniyede hazırlandı ve ekran kendiliğinden yenilendi |
| Davet e-postası | Dosyaya yazılan ileti | Kod, son gün ve kayıt bağlantısı doğru; tanıtım metni yok |
| Denetim kaydı | Bayrak, ayar, sıralama, kod ve liste işlemleri | Hepsi kayıtlı |
| Roller | Veri giren hesabı | Üç sayfada "rolünüz yok"; altı uç 403. Bütün uçlar `admin-security-matrix.int` ile de sınandı |
| Görünüm ve klavye | İngilizce, koyu tema, Enter ve Esc | Çalışıyor; Türkçe kalan metin yok (örnek veri hariç) |
| Diğer panel sayfaları | 22 menü sayfası yönetici hesabıyla açıldı | Konsol hatası ve başarısız istek yok |

**Tur sırasında bulunup düzeltilenler:**
- **Bayrak onayında iki düğmenin de adı "Kapat"tı.** Onay düğmesi artık "Bayrağı kapat" ya da "Bayrağı aç".
- **Sıralama taslağı kaydedildikten sonra "Kaydedilmemiş bilgi var" sorusu açılıyordu.** Artık sorulmuyor.
- **Etkin sürüm kendisiyle karşılaştırılıyordu.** Etkin sürüm seçilince yalnız ağırlıkları görünüyor.
- **Sıralama sayfasının sağ yarısı boş açılıyordu.** En yeni taslak, yoksa son emekli sürüm seçili geliyor.
- **Seçim yokken düğmede "0 kişiyi davet et" yazıyordu.** Artık "Davet et" ve kapalı.
- **Listedeki kod başı kişinin elindeki koda benzemiyordu.** Artık `BETA-XXXX…` biçiminde.

**Testler:** API birim 456/456, API entegrasyon 488/488, veritabanı entegrasyon 103/103 (yedek rolü sınaması yerelde atlandı) ve birim 15/15, panel 98/98. CI koşusu 51670132831 ve CodeQL koşusu 51670132791 geçti (`bfaf2a1`). Önceki iki CI koşusu veritabanı testlerinde düştü, ikisi de testin kendisindeydi: örnek bekleme listesinin sırası değişmişti ama test eski sırayı bekliyordu (`e4adbea`); eşzamanlı davet sınırı testinde beklenen ret, dinleyicisi bağlanmadan gelebiliyordu (`2c5dbb9`; aynı kalıp plan sınırı testinde de düzeltildi).

Ekran görüntüleri: `docs/denetim/2026-12-25/adm-09-1-bayraklar.jpg` … `adm-09-9-kodlar-en-koyu.jpg`. Kod maskelidir.

### Test edilmedi

- Bayrak ve ayarların siteye etkisi tarayıcıda görülmedi; api üzerinden entegrasyon testiyle denendi (`admin-settings.int`, `admin-beta.int`).
- Gerçek e-posta gönderimi; üretim sunucusu; Safari ve Firefox; CSV dosyasının Excel'de açılışı.

### Kalan

- Davet e-postasının ticari ileti sayılıp sayılmadığı sorulacak (G-119) **[HUKUK-UZMAN]**. İlk gerçek davetten önce gerekir.
- AI günlük bütçesi (PRD ADM-09 AC2) ADM-11'de (25.12.2026'da bitti, §35).
- Listeden çıkarılan adres yeniden yazılırsa çıkarılmış kalır; yönetici geri alabilir (Varsayım).

## 34. Kullanıcı ve plan desteği (ADM-08; 25.12.2026)

Ortam: yerel `api-admin`, api, worker, PostgreSQL ve Valkey; başsız Chrome. Hesaplar: destek, yönetici ve veri giren.
Kullanıcılar ve plan örnektir (`seed-operations.ts`); dışarı ileti gitmedi.

### Doğrulanmış

| Sayfa | Denenen | Sonuç |
|---|---|---|
| A-08 giriş | Tam e-postayla arama, bozuk adres, kayıtlı olmayan adres, yapıştırılan plan bağlantısı, bozuk bağlantı | Yalnız tam adres hesap açıyor; yanlış yazım alanın altında söyleniyor. Aranan adres sayfa adresinde yok |
| A-08 hesap (destek) | Kart, planları, geri dönüş | E-posta maskeli; giriş yolu, tarih, süren plan sayısı ve IBAN'ın kayıtlı olup olmadığı görünüyor |
| A-08 plan | Üyeler, yanıtlar, harcama sayısı | Adların yalnız ilk harfi görünüyor; tutar, oy ve kişisel tercih yok. |
| Kayıt birleştirme (destek) | Yanlış ad, doğru ad, onay kutusu işaretsiz | Yanlış adda birleşmedi ve neden yazıldı; doğru adla iki misafir kaydı bire indi |
| Silme isteği (destek) | Kanal, kayıt numarası, gerekçe, yeniden doğrulama | Silinme tarihi 14 gün sonrası olarak karta yazıldı; `account-deletion-notice` işi çalıştı |
| Adresi gösterme (yönetici) | Gerekçe, kayıt numarası, yeniden doğrulama, gizleme | Adres yalnız ekranda; sayfa adresinde ve tarayıcı deposunda yok; Gizle'ye basınca yeniden maskeli |
| A-14 Saklama | Ölçüm kayıtlarının silinmesi | Tabloda "Destekten silinen hesabın ölçüm kayıtları" satırı var (kayıt elle eklendi) |
| Denetim kaydı | Arama, bakış, maske, birleştirme, silme | Hepsi kayıtlı, hiçbirinde açık adres yok |
| Roller | Veri giren hesabı | Menüde yok; adresi elle yazınca "rolünüz yok". Altı uç bütün roller için `admin-security-matrix.int` ile de sınandı |
| Görünüm ve klavye | İngilizce, koyu tema, Enter ve Esc | Çalışıyor |
| Başka sayfaların pencereleri | Davet kodu, bekleme listesi daveti, rol talebi | Aşağıdaki pencere düzeltmesinden sonra düğmeleri görünüyor |

**Tur ve testlerde bulunup düzeltilenler:**
- **Uzun pencerenin düğmeleri ekranın altında kalıyordu.** Birleştirme penceresinde "Birleştir" düğmesine ulaşılamıyordu. Pencere artık ekrana sığıyor, içi kayıyor, düğmeler altta sabit. Kabuktaki bütün pencereleri etkiler.
- **Hata yazısı kayan bölümün altında kalıyordu.** Hata çıkınca kendiliğinden görünür yere geliyor.
- **Destek rolüne kendi yapabildiği iş "yalnız destek yapar" diye yazılıyordu.** Artık yalnız yapamadığı iş yazıyor.
- **Yinelenen silme isteği güvenlik olayını iki kez yazıyordu.** Artık bir kez (`admin-support.int`).
- **Ölçüm kayıtlarının silinmesi panelde görünmüyordu.** Artık A-14 Saklama tablosuna yazılıyor; bir saat gecikirse hata olarak görünüyor.

**Testler:** API birim 456/456, API entegrasyon 494/494, veritabanı entegrasyon 104/104 (yedek rolü sınaması yerelde atlandı) ve birim 15/15, panel 104/104. CI koşusu 51679250022 ve CodeQL koşusu 51679250164 geçti (`3ad7931`).

Ekran görüntüleri: `docs/denetim/2026-12-25/adm-08-1-giris.jpg` … `adm-08-9-hesap-en-koyu.jpg`. Kişiler örnektir; açık görünen adres `.invalid` uzantılı bir örnek adrestir.

### Test edilmedi

- Destekten silinen hesabın kişisinin siteye girip vazgeçmesi tarayıcıda denenmedi; api üzerinden test edildi (`admin-support.int`).
- Gerçek e-posta gönderimi; üretim sunucusu; Safari ve Firefox.

### Kalan

- Adresin gösterilmesinin hukuki sebebi ve kişiye haber verilip verilmeyeceği sorulacak (G-120) **[HUKUK-UZMAN]**. İlk gerçek destek talebinden önce gerekir.
- Destek taleplerinin kendisi panelde tutulmaz; yalnız dışarıdaki kaydın numarası yazılır (Varsayım).

## 35. AI yönetimi (ADM-11; 25.12.2026)

Ortam: yerel `api-admin`, api, AI servisi, PostgreSQL ve Valkey; başsız Chrome. AI servisi gerçekten çalıştı ama modele bağlı değildi: hiçbir ücretli çağrı yapılmadı.
Çağrı kayıtları ve fiyat örnektir (`seed-operations.ts`). Hesaplar: yönetici, doğrulayıcı, veri giren ve destek.

### Doğrulanmış

| Sayfa | Denenen | Sonuç |
|---|---|---|
| A-15 Durum | Servis açıkken, model ve bayrak kapalıyken | "Çalışıyor" yazıyor; "Model bağlı değil" ve "bayrak kapalı" engelleri nedeniyle söyleniyor. Eval ölçütleri tabloda |
| A-15 Durum, devre kesici | Kesici veritabanından açıldı, panelden kapatıldı | Açıldığı an ve sayılar görünüyor; kapatma gerekçe istiyor, kapatanı ve nedeni yazıyor |
| A-15 Kullanım | Gün, amaç ve neden tabloları; satırdan kayda geçiş | Satıra basınca Çağrılar sekmesi o süzgeçle açılıyor |
| A-15 Çağrılar | Süzgeç, ayrıntı, CSV, elle bozulmuş adres | Metin ve kişi yok; bozuk adres yok sayılıyor |
| A-15 Bütçe | "1.500" gibi iki anlamlı yazım, ayı aşan gün, kayıt, aynı değer | Hata alanın altında; onay penceresinde yalnız değişen sınırlar ve yükselme uyarısı var; değişiklik yoksa kayıt yok |
| A-15 Bütçe, çakışma | Aynı anda başka sekmeden değişiklik | Üzerine yazmadı; iki tarafın da değiştirdiği alanı kişi seçiyor, ötekiler korundu |
| Bütçe geçmişi | `/ayarlar#gecmis/ai.budget`, "Bu değere dön" | Sürümler, kişi ve gerekçe okunuyor; dönüş çalışıyor |
| A-15 Fiyatlar | Boş form, on kat sıçrayan fiyat, yeni fiyat | Eksik alan söyleniyor; birim uyarısı çıkıyor; yeni fiyat eskisini kapattı |
| Uyarılar | Bayrak açık, bütçenin %91'i dolu | A-01 kartı "Bakılmalı"; zilde "AI günlük bütçesinin %91 kadarı kullanıldı" |
| A-14 Sistem | AI servisi kartı | Yedi kart tek satırda; AI servisi açıkken "Çalışıyor", servisler kapatılınca "Bilinmiyor" (ekran görüntüsü kapalıyken alındı) |
| Roller | Doğrulayıcı, veri giren, destek | Menüde yok; adresi elle yazınca "rolünüz yok"; sekiz uç 403 |
| İngilizce ve koyu tema | İngilizcede beş, koyu temada dört sekme (Çağrılar hariç) | Türkçe kalmış yazı yok; koyu temada yazılar, grafik ve çubuklar okunuyor |
| Ağ ve günlük | Bütün tur | Beklenen 401 (giriş öncesi), 403 (rol denemesi) ve 409 (çakışma) dışında hata yok |

**Tur ve testlerde bulunup düzeltilenler:**
- **İmza anahtarı değişince AI servisi hazır olamıyordu.** Referans paketinin içeriği aynı kaldığı için paket yeni anahtarla yeniden imzalanmıyordu. Artık imza geçerli değilse paket yeniden yazılıyor; testi eklendi.
- **Boş bütçe çubuğu dolu görünüyordu.** Çubuğun zemini doluluk rengindeydi; nötr yapıldı.
- **Model hiç seçilmemişken "Model fiyatı yok" yazıyordu.** Ayrı bir engel oldu: "model seçilmedi".
- **Eski fiyat satırlarında da "Kullanılan model" etiketi vardı.** Artık yalnız geçerli fiyatta.
- **Kapalı devre kesicide "Açıldı" yazıyordu.** "Son açılma" oldu.
- **Sistem durumunda yedinci kart alt satırda tek kalıyordu.** Yedi sütun oldu.

**Testler:** API birim ve sözleşme 463/463, API entegrasyon 500/500, veritabanı 105/105 (yedek rolü sınaması yerelde atlandı), panel 115/115, AI servisi pytest 188/188, eval kapısı geçti. CI koşusu 51739829546 ve CodeQL koşusu 51739829270 geçti (`3524c89`).

Ekran görüntüleri: `docs/denetim/2026-12-25/adm-11-1-durum.jpg` … `adm-11-14-sistem.jpg`. Tutarlar, sağlayıcı ve model adı örnektir.

### Test edilmedi

- Gerçek model ve gerçek harcama: sağlayıcı seçilmedi, anahtar yok.
- Devre kesicinin gerçek trafikle açılması tarayıcıda denenmedi; api üzerinden test edildi (`assistant-narrate.int`).
- Üretim sunucusu; Safari ve Firefox.

### Kalan

- Bütçe sayıları ve fiyatta ikinci onay sahip kararı bekliyor (G-121).
- Uyarılar yalnız panelde; e-postayla alarm yok (P-08).

## 36. Bağlantı durumu ve güvenlik olayları (ADM-12; 25.12.2026)

Ortam: yerel `api-admin`, PostgreSQL ve Valkey; başsız Chrome. Hiçbir gerçek dış servis çağrılmadı. Site sunucusu ve arka plan işçisi kısa süre gerçekten çalıştırıldı, durumlarını yazdıkları veritabanında görüldü.
Ekrandaki "çalışıyor", "hata veriyor" ve "durduruldu" satırlarını deneme için yazan bir betik üretti. Güvenlik olaylarının bir bölümü örnek (`seed-operations.ts`), bir bölümü bu bilgisayardaki denemelerden.

### Doğrulanmış

| Sayfa | Denenen | Sonuç |
|---|---|---|
| A-16 Bağlantılar | 13 bağlantı, altı durumdan beşi | Durum, sağlayıcı, deneme etiketi, son başarı ve son hata okunuyor; kapalı olanın nedeni yazıyor |
| Bağlantı ayrıntısı | Yol süresi satırı, Esc | Süreç başına kopya sayısı, son bildirim, devre kesici ve hata sayısı; pencere Esc ile kapanıyor |
| A-16 Giriş yolları | Sekmeye taşınan kartlar | Google, Apple ve SMS kartları yerinde; Genel bakış'taki bağlantı bu sekmeyi açıyor |
| A-16 Güvenlik olayları | Dönem, dört özet kartı, süzgeç, boş sonuç | Karta basınca liste o gruba süzülüyor; süzgeç adreste duruyor; sonuç yoksa ne yapılacağı yazıyor |
| Olay ayrıntısı | Satır, "Göster", olmayan ve elle bozulmuş adres | Aynı adrese yapılan dört deneme listelendi; olmayan olayda "bulunamadı"; bozuk adres yok sayılıyor |
| CSV | Bağlantılar ve olaylar | 13 bağlantı satırı ve süzülmüş olaylar; IP maskeli, anahtar yok |
| Uyarılar | İki hatalı bağlantı, bir önemli olay | A-01 kartı "Bakılmalı"; zilde iki uyarı, tıklayınca süzülmüş liste açılıyor |
| Roller | Doğrulayıcı, veri giren, destek | Menüde yok; adresi elle yazınca "rolünüz yok"; dört uç 403 |
| İngilizce ve koyu tema | İngilizcede üç sekme; koyu temada Bağlantılar ve Güvenlik olayları | İngilizcede çevrilmemiş yazı yok (yalnız "İleti Merkezi" özel adı); koyu temada tablo ve grafik okunuyor |
| Ağ | Bütün tur | Beklenen 401 (giriş öncesi), 403 (rol denemesi) ve 404 (olmayan olay) dışında hata yok |

**Tur ve testlerde bulunup düzeltilenler:**
- **Hiç yapılmamış çağrı "şimdi başarılı" yazılıyordu.** Veritabanı testi buldu; boş zaman artık boş kalıyor.
- **Tablolarda "Son hata" sütunu taşıyordu ve üç tablonun sütunları hizasızdı.** Sütunlar sabitlendi, tarih alt satıra indi.
- **Uzun sağlayıcı adı durum rozetine değiyordu.** Artık satır kırıyor.
- **Genel bakış kartının uzun başlığı rozeti alta itiyordu.** Başlık "Bağlantılar" oldu.
- **Altı ret nedeninin panelde adı yoktu.** Sözleşme testi buldu; iki dile eklendi.
- **Sınır testleri saate bağlıydı (ilk CI koşusu 51749608633 bu yüzden düştü).** Sayaç pencereleri saate hizalı; test tam pencere dönerken çalışınca sayaç sıfırlandı ve beklenen 429 gelmedi. Uygulama kusuru değil. Sınırı dolduran 37 test artık pencere bitmek üzereyse yenisini bekliyor.

**Testler:** API birim ve sözleşme 474/474, API entegrasyon 506/506, veritabanı 106/106 (yedek rolü sınaması yerelde atlandı), panel 122/122, AI servisi pytest 188/188, eval kapısı geçti. CI koşusu 51751897583 ve CodeQL koşusu 51751897552 geçti (`8668856`, test düzeltmesi `7badc32`).

Ekran görüntüleri: `docs/denetim/2026-12-25/adm-12-1-baglantilar.jpg` … `adm-12-10-koyu.jpg`.

### Test edilmedi

- Gerçek sağlayıcıyla durum: bugün hiçbirinin anahtarı yok. İlk anahtar girilince ekran gerçek çağrıyla yeniden denenecek.
- "Bilinmiyor" durumu tarayıcıda denenmedi; uçtan uca testte denendi (`admin-integrations.int`).
- Üretim sunucusu; Safari ve Firefox.

### Kalan

- Panelden "bağlantıyı şimdi dene" düğmesi yok: panel dış servise çıkmaz. Hava ve yol süresi için A-14'teki ön hesap işi elle çalıştırılabilir.
- Uyarılar yalnız panelde; e-postayla alarm yok (P-08).
- Moderatör rolüyle ekran tarayıcıda gezilmedi; uçları testte 403.

## 37. Codex denetimi 8: açık formun ömrü, silme penceresi ve seçim kutuları (25.12.2026)

Codex 8. tur raporu ADM-04, 05, 06, 08, 09, 11, 12, 17 ve 18 dilimlerinde dört işlev bulgusu yazdı. Dördü de kodda doğrulandı ve düzeltildi. Aynı kök nedenle başka ekranlar da bulundu.
Sunucu kodu ve veritabanı değişmedi. Ortam: yerel `api-admin`, PostgreSQL ve Valkey; başsız Chrome, 1440 px. Tur için 70 bağlantı ve 101 partner geçici olarak eklendi, sonunda silindi.

**Kapsam uyarısı:** Codex bu turda da yeni açık araması yapmadı ve değişen dosyaların bir bölümünü okumadığını yazdı. Bu tur, yeni ekranların güvenlik incelemesi sayılmaz (G-122).

### Doğrulanmış

| Bulgu | Önem | Düzeltme | Kanıt |
|---|---|---|---|
| D8-01: ikinci sayfadan açılan kayıt başka biri değiştirince kapanıyor, yazılanlar siliniyordu | Orta | Liste yenilenince açılmış bütün sayfalar okunur. Kayıt listeden düşse de form durur; nedeni yazar, kaydet ve sil kapanır | `apps/admin/lib/pages.test.ts`; tarayıcı: ikinci sayfadaki bağlantı veritabanında değiştirildi, silindi ve süzgecin dışına alındı (`docs/denetim/2026-12-25/codex8-01-cakisma.jpg`, `codex8-03-listeden-dustu.jpg`) |
| D8-02: silme penceresinde "Vazgeç" deyince formda yazılanlar siliniyordu | Orta | Form pencerenin altında durur, tıklanamaz. Esc yalnız en üstteki pencereyi kapatır | `pages.test.ts` bu kalıbı bütün ekranlarda yasaklar; tarayıcı (`codex8-02-silme-penceresi.jpg`) |
| D8-03: partner seçim kutuları yalnız ilk 100 partneri gösteriyordu | Orta | Bütün sayfalar okunur; seçili partner listede yoksa da adıyla görünür | `pages.test.ts` (100 ve 101 kayıt, ikinci sayfada hata); tarayıcı: 101. partner iki ekranın kutusunda da var |
| D8-04: bütçe çubuğunun ekran okuyucu metni ayrılan tutarı saymıyordu | Düşük | Metin toplamı, harcananı ve ayrılanı iki dilde söyler; sınır sıfırsa "çağrı yok" der | `apps/admin/lib/ai.test.ts` |

**Aynı kök nedenle düzeltilen yerler:**
- **Silme penceresi:** aday kuralları, tesisin birim, aktivite, sezon ve iletişim sekmeleri, fotoğraf bilgisi. Yalnız okunan yedi çekmece de aynı kurala bağlandı.
- **Kapatınca silinen yazı:** bu çekmeceler kaydedilmemiş bilgi varken artık sorar (§26'da "Kalan" yazılmıştı).
- **Aday kuralı süzgeci:** aday ve çalışma listeleri kuralların yalnız ilk 100'ünü gösteriyordu.
- **"Şimdi çalıştır" düğmesi:** kural formundan kaydetmeden çıkınca başka kuralda kapalı kalabiliyordu.
- **Komut paleti (⌘K):** açık çekmecenin altında kalıyordu; artık üstünde açılır.
- **Onay kutuları:** tarayıcının mavisiyle çıkıyordu; panelin rengini aldı.

**Testler:** panel 131/131, API birim ve sözleşme 474/474; tip denetimi, lint, sınır denetimi, derleme ve SAST geçti. Tarayıcı turu 15 adım, konsolda beklenmeyen hata yok. CI koşusu 51757205548 ve CodeQL koşusu 51757205450 geçti (`20bae4c`).

### Test edilmedi

- Ayrılmış tutarlı bütçe çubuğu tarayıcıda görülmedi (yerelde süren çağrı yok); yalnız birim testinde.
- Tesisin aktivite, sezon ve iletişim sekmeleri ile partner formu tarayıcıda tek tek denenmedi; aynı ortak formu kullanan birim sekmesi, bağlantı, aday kuralı ve fotoğraf denendi.
- Gerçek ekran okuyucu; Safari ve Firefox.
- API entegrasyon ve veritabanı testleri yerelde yeniden koşulmadı, çünkü o kod değişmedi; CI'da koştu ve geçti.

### Kalan

- Alan adı isteği, fiyat ve dosya yükleme çekmeceleri kapatılınca yazılanlar sorulmadan silinir.
- Kaydederken "kayıt bulunamadı" yanıtı gelirse form durur ve nedeni yazar; arkadaki liste kendiliğinden yenilenmez.

---

## 38. Kalan panel dilimlerinin güvenlik incelemesi (G-122; 25.12.2026)

Codex bu bölümü iki turda da yapmamıştı; inceleme bu depoda Claude tarafından yapıldı. Bağımsız bir üçüncü tarafın incelemesi değildir.
Kapsam: ADM-04, 05, 06, 08, 09, 11, 12, 17 ve 18 uçları, arkasındaki veritabanı fonksiyonları, worker işleri ve panel ekranları.
Ortam: yerel `api`, `api-admin`, worker, PostgreSQL ve Valkey. Üretim sunucusuna ve üçüncü taraflara istek atılmadı.

Oturumsuz birinin veri okuyabildiği ya da değiştirebildiği bir açık bulunmadı. Oturumsuz etkisi olan üç bulgu yalnız gürültü ya da ortak payın tükenmesiydi (GJ-03, GJ-06, GJ-09).

### Doğrulanmış

**Güvenlik bulguları (hepsi düzeltildi, testli; migration 0084):**

| No | Bulgu ve ön koşul | Sınıf | CVSS 3.1 / 4.0 | Düzeltme | Kanıt |
|---|---|---|---|---|---|
| GJ-01 | Bir tesisin web sitesi, WhatsApp ya da Instagram kanalından gelen alan adı, ayrı onay olmadan elle eklenen bağlantılara da açılıyordu | EXT-01, BUS-01; CWE-601 | 4.2 `AV:N/AC:H/PR:H/UI:R/S:U/C:N/I:H/A:N`; `AV:N/AC:L/AT:P/PR:H/UI:P/VC:N/VI:H/VA:N/SC:N/SI:N/SA:N` | Yeni kullanım türü `channel`: yalnız kanalın kendi bağlantısını açar; WhatsApp ve Instagram elle hiç eklenemez | `migrations.int` (0084); `admin-outbound.int` |
| GJ-02 | İptal edilen alt alan adı, üst alan adı onaylıysa açık kalıyordu; `com.tr` gibi uzantı kanal yolundan izinli olabiliyordu | EXT-01; CWE-183 | 4.2 `AV:N/AC:H/PR:H/UI:R/S:U/C:N/I:H/A:N`; `AV:N/AC:L/AT:P/PR:H/UI:P/VC:N/VI:H/VA:N/SC:N/SI:N/SA:N` | En uzun eşleşme geçerlidir; uzantı veritabanı kısıtıyla yasak | `migrations.int` (0084) |
| GJ-03 | Herkese açık belge bildirimi her seferinde bütün ekibe e-posta yazıyordu | RES-01, LOG-03; CWE-799 | 5.3 `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L`; `AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N` | 15 dakikada en çok bir ileti; aradakiler tek iletide birleşir. Resmî yazı hiç beklemez | `admin-reports.int`; `migrations.int` (0084) |
| GJ-04 | Alan adı ya da tesis değişikliği isteyenin rolü alındıktan sonra da onaylanabiliyordu | AZ-05; CWE-863 | 2.0 `AV:N/AC:H/PR:H/UI:R/S:U/C:N/I:L/A:N`; `AV:N/AC:L/AT:P/PR:H/UI:A/VC:N/VI:L/VA:N/SC:N/SI:N/SA:N` | Onay anında isteyen yeniden denetlenir; ret serbesttir | `admin-outbound.int`; `migrations.int` (0084) |
| GJ-05 | Partnerin takip kodunu değiştirmek (satışın kime yazılacağı) ve 1000 kişilik davet kodu üretmek yeniden doğrulama istemiyordu | SES-03, AZ-05; CWE-306 | 4.4 `AV:N/AC:H/PR:H/UI:N/S:U/C:N/I:H/A:N`; `AV:N/AC:L/AT:P/PR:H/UI:N/VC:N/VI:H/VA:N/SC:N/SI:N/SA:N` | İkisi de son 5 dakikada yeniden doğrulama ister | `admin-outbound.int`; `admin-beta.int` |
| GJ-06 | Uydurma jetonla gelen her istek güvenlik kaydına satır yazıyordu; hız sınırından önce | LOG-02, RES-01; CWE-779 | 5.3 `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L`; `AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N` | Olay hız sınırından sonra, adres başına 10 dakikada bir yazılır | `mobile-sessions.int` |
| GJ-07 | Gerekçe ve notların bir bölümü (ayar, fiyat, davet notu, resmî yazı numarası, arama metni) maskelenmeden saklanıyordu; maske IBAN ve uzun anahtarı tanımıyordu | LOG-02; CWE-532 | 2.4 `AV:N/AC:L/PR:H/UI:R/S:U/C:L/I:N/A:N`; `AV:N/AC:L/AT:N/PR:H/UI:P/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N` | Bütün yazma yerleri aynı maskeyi kullanır; eski kayıtlar bir kez temizlendi | `migrations.int` (0084) |
| GJ-08 | Tek kişi aynı planı yineleyip reddettirerek yapay zekâ anlatımını herkese kapatabiliyordu; misafir yeni oturum açarak günlük sayacını sıfırlıyordu | RES-01, BUS-05, AI-03; CWE-770 | 4.3 `AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:N/A:L`; `AV:N/AC:L/AT:N/PR:L/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N` | Aynı kişinin aynı plandaki reddi saatte bir sayılır; misafirin sayacı üyeliğe bağlı | `admin-ai.int`; `assistant.unit` |
| GJ-09 | Anonim yapay zekâ payı herkesin ortak havuzu; tek adres günün payını bitirebiliyordu | RES-01, AI-03; CWE-770 | 5.3 `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L`; `AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N` | Adres başına günde 100 (Varsayım) | `runtime-settings.unit`; `migrations.int` (0084, kayıtlı ayar) |
| GJ-10 | Bekleme listesi daveti, gönderen yöneticinin yetkisi alındıktan sonra da gidiyordu | AZ-05, BUS-05; CWE-863 | 2.0 `AV:N/AC:H/PR:H/UI:R/S:U/C:N/I:L/A:N`; `AV:N/AC:L/AT:P/PR:H/UI:A/VC:N/VI:L/VA:N/SC:N/SI:N/SA:N` | Gönderimden hemen önce denetlenir; kod iptal olur, kişi yeniden bekler | `admin-beta.int`; `migrations.int` (0084) |
| GJ-11 | Sağlayıcıda ortam değişirken bekleyen istek deneme ortamının yanıtını gerçek ürüne yazabiliyordu; panel aramaları günlük sınırı bitirip satış denetimini durdurabiliyordu | EXT-02, RES-01; CWE-367 | 3.3 `AV:N/AC:H/PR:H/UI:N/S:U/C:N/I:L/A:L`; `AV:N/AC:L/AT:P/PR:H/UI:N/VC:N/VI:L/VA:L/SC:N/SI:N/SA:N` | Çağrı isteğin ortamıyla yapılır, değiştiyse yapılmaz; günlük sınırın %20'si denetimlere ayrılır | `admin-providers.int` |

**Sağlamlık düzeltmeleri (tek başına saldırı etkisi gösterilemediği için puan verilmedi):**

- **GJ-12, kaybolan uyarı (LOG-03):** hiçbir alıcıya gidemeyen süre uyarısı bir daha yazılmıyordu. Artık 15 dakikadan başlayan aralıklarla yeniden yazılır; bildirim ekranı "Gönderilemedi" der.
- **GJ-13, hesap silme iletisi (ACC-05, BUS-05):** talep geri alındıktan sonra bekleyen "hesabınız silinecek" iletisi gidebiliyordu. Gönderimden hemen önce talep yeniden okunur.
- **GJ-14, kapanmış bildirim (BUS-05):** yayından kaldırma, sonuçlanmış bildirime bağlanabiliyordu.
- **GJ-15, sağlayıcı verisi (EXT-02):** takvimde olmayan gün, sınır dışı yıl, eşi olmayan yarım karakter ve tanımadığımız kampanya metni bütün satış denetimini durdurabiliyordu. Bozuk kayıt atlanır, gerisi yazılır.
- **GJ-16, AI defteri (AI-03):** sağlayıcı jeton sayısı vermeden hata dönerse çağrı sıfır maliyet yazılıyordu; artık ayrılan tutar sayılır.
- **GJ-17, kişi arama (API-02, LOG-03):** destekte e-postayla kişi arama günde 200 ile sınırlandı (Varsayım); aşım güvenlik olayı yazar.
- **GJ-18, model fiyatı (INP-01):** olmayan gün ve boşluklu adres kabul edilmez.

**Panelde görünen değişiklikler:** alan adı listesinde "Yalnız iletişim kanalı", partner ve davet kodu formunda yeniden doğrulama adımı, bildirim ayrıntısında uyarının durumu, sağlayıcı ayarında %20 payın açıklaması.

**Testler:** API birim ve sözleşme 480/480, veritabanı 108/108, panel 131/131; API entegrasyon 85 dosyanın hepsi geçti (değişen dört test düzeltildikten sonra üç dosya yeniden koştu); lint, sınır denetimi, tip denetimi ve panel derlemesi geçti. Tarayıcı: alan adı çekmecesi, davet kodunun yeniden doğrulaması, gönderilemeyen uyarı, sağlayıcı ve istek sınırı ekranları (`docs/denetim/2026-12-25/guvenlik2-01…03`); konsol ve ağ hatası yok. Partner formunun yeniden doğrulama adımı yalnız API testiyle kanıtlı.

### Test edilmedi

- Üretim sunucusunda hiçbir deneme yapılmadı.
- Gerçek Viator hesabı ve gerçek dil modeli bağlı değil; ikisi de yerel taklitle denendi.
- Safari ve Firefox.

### Kalan

- **Yapay zekâ servisinin kendi sınırı:** `ai` servisi, jetondaki en yüksek tutarı biçim olarak denetler ama çağrı sırasında uygulamaz; sınırı `api` tarafındaki rezervasyon tutar. Gerçek model bağlanırken sağlayıcı bağlayıcısı giriş jetonunu ve tutarı da denetlemeli (G-119 ile birlikte).
- **Servis anahtarının kapsamı:** `api` ile `ai` arasındaki anahtar bütün kapsamlara açık. Bugün anahtarı yalnız `api` taşıdığı için etkisi yok; ikinci bir çağıran eklenirse anahtar başına kapsam gerekir.
- Hesap silindikten sonra bildirimin serbest metni ve bildirenin anahtarlı özeti kayıtta kalır; saklama süresi kararı bekliyor (G-118) **[HUKUK-UZMAN]**.

---

## 39. Takılan İYS kararı, telefon bildirimi listesi ve adrese göre izin (G-07, G-26, G-28; 25.12.2026)

Yerel panelde örnek veriyle gezildi (`/gonderimler`). Ekran görüntüleri: `docs/denetim/2026-12-25/g-26-1…4`.

| Adım | Sonuç |
|---|---|
| Özet kartları | Dört kanal kartı veriyle geldi; İYS kartında "Elle çözüm bekleyen" sayısı görünüyor |
| Telefon bildirimi sekmesi | Liste, süzgeç ve ayrıntı açıldı; alıcı maskeli, bildirim metni yok |
| İYS sekmesi, takılan karar | Ayrıntı: 5 deneme, bekleyen sonraki karar 1. "Yeniden dene" gerekçe ve yeniden doğrulama istedi, tamamlandı; satır "Aktarılacak" oldu, denetim kaydında `identity.iys.retry` |
| Adrese göre izin | Boş alan uyarısı, sonra maskeli sonuç; sorgu denetim kaydında `identity.marketing.lookup` |
| Editör rolü | "Bu ekran için rolünüz yok" |
| Ağ ve konsol | Hata yok |

Tarayıcıda denenmedi: geçersiz sayma talebi ve ikinci yöneticinin onayı (API testinde doğrulandı: `admin-consents.int`). Gerçek İYS ve Expo gönderimi yapılmadı.

## 40. Site: ana sayfa, arama ve sonuçlar (W-1, W-2; 25.12.2026)

**Ortam:** yerel üretim derlemesi (site :3000, API :8080), örnek tesisler. Masaüstü 1280, telefon 390 px; koyu ve açık tema. Hava servisi ve yapay zekâ servisi kapalıydı.

### Doğrulanmış

| Sayfa | Ne denendi | Görüntü |
|---|---|---|
| Ana sayfa `/` | Hazır tarih, istek ve bölge bağlantıları formu dolu açar. Yapay zekâ kapalıysa cümle kutusu görünmez, açıksa cümle forma geçer; adrese yazılmaz | 01, 08 |
| Arama formu `/radar` | Boş gönderim → "Nereden yola çıkacağını seç." ve odak alanda; ilçe araması fareyle ve klavyeyle; çıkış noktası kaydı; bütçe, istek ve "Şart"; cümle yorumlanamazsa form çalışmaya devam eder | 02, 05, 09, 14 |
| Sonuçlar `/radar/[searchId]` | Program, hava, maliyet, "Neden bu sırada?" (bileşenlerin toplamı plan puanına eşit); sürpriz ve "Başka bir tane"; iki planı yan yana kıyas; aramayı kaydetme, düzenleme ve yeniden arama | 03, 04, 10 |
| Tesisler `/tesisler` ve ayrıntı | Ad ve ilçe araması, özellik seçimi (`?tag=forest`; boş alan adreste yok), boş sonuç önerisi | 06, 07 |
| Giriş `/giris?next=/radar` | Kod ve davet koduyla yeni hesap; girişten sonra `/radar` açıldı | — |
| Bekleme listesi, 404, kesinti | API kapatıldı: dört sayfa 503 ve `Retry-After: 30` döndü, `/gizlilik` 200 kaldı; API açılınca kendiliğinden düzeldi | 11–13 |

Bütün sayfalarda yatay taşma yok, dokunma alanları en az 44 px, konsolda hata yok. Görüntüler: `docs/denetim/2026-12-25/site-01-ana.jpg` … `site-14-radar-cumle.jpg`.

### Turda bulunup düzeltilenler

| # | Bulgu | Düzeltme |
|---|---|---|
| 1 | Giriş kodu istenince sayfa hata verdi: ortak istemci 202 yanıtının gövdesini atıyordu | Gövde her başarılı yanıtta okunur; testi yazıldı |
| 2 | Kesinti sayfası 503 yerine 200 dönüyordu: Next yönlendirilen yanıtın durumunu yok sayıyor | Sayfayı ara katman kendisi 503 ile verir |
| 3 | Ana sayfadaki sis fotoğrafı bu kırpmada boş görünüyordu; not kutularının iç boşluğu kaybolmuştu; tarayıcının gri kutuları palete uymuyordu | Fotoğraf değişti; stil sıfırlaması ve form öğeleri düzeltildi |

### Puanlar (madde 44)

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| Ana sayfa | 9 | 9 | 7 | 9 | 8 | — | 9 | 8 | 9 | 8 |
| Arama formu | 9 | 9 | 9 | 9 | 9 | — | 9 | 9 | 9 | 9 |
| Sonuçlar | 8 | 9 | 9 | 9 | — | 8 | 9 | 8 | 9 | 9 |
| Tesisler | 8 | 8 | 7 | 9 | 9 | 8 | 9 | 8 | 9 | 8 |

### Yarım ve test edilmedi

- **Yarım:** fotoğraf yok (sitede tesis fotoğrafı W-3'te gelir); harita W-7; "Devam eden planın" W-4; plan ayrıntısı ve paylaşılan plan W-3.
- **Test edilmedi:** gerçek yapay zekâ yanıtıyla cümle yorumu (tarayıcıda örnek yanıtla denendi), hava tahmini olan plan kartı, gevşetme düğmesi (örnek veride öneri çıkmadı; yaması birim testinde), tarayıcının konum izni, ekran okuyucu.

## 41. Site: tesis, plan ayrıntısı ve paylaşım (W-3; 25.12.2026)

**Ortam:** yerel üretim derlemesi (site :3000, API :8080), örnek tesisler. Masaüstü 1280, telefon 390 px; koyu ve açık tema. Hava servisi kapalıydı.

### Doğrulanmış

| Sayfa | Ne denendi | Görüntü |
|---|---|---|
| Tesis `/tesisler/[placeId]` | Fotoğraf şeridi ve büyütme (ok tuşu, kapat); belge; doğa uyarısı ve kaynağı; fiyat ve iletişim yan sütunda, telefonda üstte; iş ortağı bağlantısında komisyon yazısı; kapora ve iptal kuralı; gün batımı, karanlık ve ay; soru-cevap; yol tarifi | 20, 23 |
| "Bu bilgi yanlış mı?" | Misafire giriş bağlantısı; üye bildirimi gönderdi, "bildirimin ekibe ulaştı" yazdı | — |
| Sonuçlar | Plan kartında fotoğraf; "Planı aç" ayrıntıya götürür | 21 |
| Plan `/radar/[searchId]/[planId]` | Kalacağın yer, yerleşim, her bileşenin rezervasyon bağlantısı kendi yanında, program, maliyet, puan dökümü; misafire "Paylaşmak için giriş yap" | 22, 23 |
| Yapay zekâ anlatımı | Cümleler geldikçe yazılır ve etiketlidir (tarayıcıda örnek akışla); servis kapalıyken 503 → "Anlatım şu an yazılamadı", plan eksiksiz | — |
| Paylaşım `/p/[shareId]` | Bağlantı üretildi, girişsiz açıldı; yol süresi, puan, çıkış yeri ve saatler yok; başlık ve özet mesajlaşma önizlemesi için var; yanlış bağlantı 404 ve kendi açıklaması | 24 |

Yatay taşma yok, dokunma alanları en az 44 px, konsolda beklenmeyen hata yok. Görüntüler: `docs/denetim/2026-12-25/site-20-tesis.jpg` … `site-24-paylasilan.jpg`.

### Turda bulunup düzeltilenler

| # | Bulgu | Düzeltme |
|---|---|---|
| 1 | Panelde onaylanan fotoğraf hiçbir yerden siteye gelmiyordu: API'de ucu yoktu | `GET /v1/photos/…` yazıldı; büyük dosya yerine iki küçük boy |
| 2 | Telefonda tesis sayfası 107 px yana taşıyordu: görünmez "Büyüt" etiketi kaydırma kutusunun dışına ölçülüyordu | Kaydırma kutuları konumlu yapıldı |
| 3 | Soru önerisi düğmelerinden üçü ("Su kenarı", "Ödeme yolu", "Açık olduğu dönem") kendi konusunu bulamıyordu | Sözcükler eklendi; her öneri adının kendi konusunu bulduğu testle korunuyor |

### Puanlar (madde 44)

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| Tesis | 8 | 9 | 9 | 9 | 9 | — | 9 | 8 | 9 | 9 |
| Plan ayrıntısı | 8 | 9 | 9 | 8 | — | — | 9 | 8 | 9 | 8 |
| Paylaşılan plan | 8 | 9 | 9 | 9 | — | — | 9 | 9 | 9 | 9 |

### Yarım ve test edilmedi

- **Yarım:** sayfa içi harita W-7'de; plandan grup açma W-4'te.
- **Test edilmedi:** gerçek yapay zekâ yanıtıyla anlatım; hava tahmini, saatlik hava, hava kalitesi ve deniz sütunları dolu ekran (hava servisi kapalı; biçimleri birim testinde); panoya kopyalama (deneme tarayıcısı izin vermedi, "elle kopyala" yolu çalıştı); WhatsApp'taki gerçek önizleme; ekran okuyucu.

## 42. Site: grup planı ve davet (W-4; 25.12.2026)

**Ortam:** yerel üretim derlemesi (site :3000, API :8080), örnek tesisler. Üç hesap ve beş misafir, ayrı tarayıcı oturumlarında; masaüstü 1280, telefon 390 px. Hava servisi ve yapay zekâ servisi kapalıydı.

### Doğrulanmış

| Sayfa | Ne denendi | Görüntü |
|---|---|---|
| "Grupla planla" | Arama planından ve tesisten yeni plan; var olan planın oylamasına ekleme; adı olmayan hesaba ad sorma | 30 |
| Planlarım ve ana sayfa | Plan açma, durum ve rol etiketi, "Devam eden planların" | 40, 44 |
| Özet | Sıradaki adım duruma göre değişti; geliyorum / belki / gelemiyorum; çıkış yeri, yol sınırı, bütçe | 31, 41 |
| Üyeler | Davet bağlantısı oluşturma ve kapatma, ortak organizatör yapma, cihaz kodu | 38, 42 |
| Davet `/j/[token]` | Misafir ve hesapla katılım; e-posta koduyla geri dönüş; başka cihazı kodla bağlama; kapatılan bağlantıda tek açıklama | 41, 42, 43 |
| Misafiri hesaba bağlama, kayıt birleştirme | Girişten sonra onay ekranı; organizatörün önerisi, kişinin onayı; tek kayıt kaldı | 42, 43 |
| Oylama | Tarih ve yer oyu, grup araması, sonuçtan seçenek ekleme, oylamayı kapatma | 32, 40 |
| Karar | Önde olmayan yer için gerekçe istendi; sorumlu; yeniden açma gerekçesi önceki kararda göründü | 33 |
| Rezervasyon | Yapıştırılan mesajdan tarih, kişi, tutar ve iptal günü okundu; geçmiş tarih uyarısı; durum kaydı | 34 |
| B planı | Doğa uyarısı görüldü; öteki yerle 24 saatlik oylama açıldı | 33 |
| Maliyet | Karar günü ve güncel hesap; gider ekleme (1.250,50 TL) | 35 |
| Program, getirilecekler | Karardan program; ekle, düzenle, sil; kamp listesi, üstlenme, işaretleme; takvim dosyası | 36, 37 |
| Ayarlar | Ad değişikliği, iptal, silme | 39 |
| Yapay zekâ kaydı | Örnek kayıtla taslak → paylaş → yayından kaldır; geçmişte kim ne yaptı | 45 |

Sekiz bölümde telefonda yatay taşma yok, dokunma alanları en az 40 px, konsolda beklenmeyen hata yok. Görüntüler: `docs/denetim/2026-12-25/site-30-grupla-planla.jpg` … `site-45-ai-kaydi.jpg`.

### Turda bulunup düzeltilenler

| # | Bulgu | Düzeltme |
|---|---|---|
| 1 | Adı olmayan hesap grupta "Organizatör" diye görünüyordu; katılırken e-posta adresi yazıyordu | Ad bir kez soruluyor |
| 2 | Tarih oylaması varken grup araması "Bu hafta sonu"nu seçili getiriyordu | Oylamadaki ilk tarih seçili |
| 3 | Oylamadaki yer, aramada yine "Oylamaya ekle" diyordu; basınca 422 | "Oylamada" etiketi |
| 4 | Tutarlar "₺1.250,5" yazıyordu | "₺1.250,50" |
| 5 | Birleştirmeyi onaylayan girişli kişi giriş sayfasına düşüyordu | Üyeler sayfasında kalıyor |
| 6 | Kapanan tarih oylamasının altında yeni oylama formu açık duruyordu | Kapalı geliyor, adı "Yeniden tarih oyla" |

### Puanlar (madde 44)

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| Planlarım, özet | 8 | 9 | 9 | 9 | 9 | 8 | 9 | 9 | 9 | 9 |
| Üyeler, davet | 8 | 9 | 9 | 9 | 9 | 8 | 9 | 9 | 9 | 9 |
| Oylama, karar | 8 | 8 | 9 | 9 | 8 | — | 9 | 8 | 8 | 8 |
| Maliyet, program, liste | 8 | 9 | 8 | 9 | 8 | 8 | 9 | 8 | 9 | 8 |

### Yarım ve test edilmedi

- **Yarım:** programda gün batımı, listede hava önerisi ve kategori yok; birleştirme isteğinin bildirimi W-6'daki bildirim ekranına kadar siteden açılmaz; masraf ve hesaplaşma W-5'te.
- **Test edilmedi:** tarayıcıda planı devretme, üyeyi çıkarma, plandan ayrılma, arşivleme (yalnız biten planda), iki farklı misafir oturumunun çakışması ve katılım sınırında CAPTCHA (API testleri var); gerçek yapay zekâ yanıtıyla özet; WhatsApp'taki gerçek önizleme; takvim dosyasının Google ve Apple takvimde açılması; ekran okuyucu.

## 43. Site: masraf, giriş, hesap ve bildirimler (W-5, W-6; 25.12.2026)

**Ortam:** yerel üretim derlemesi (site :3000, API :8080, worker), örnek veri. Google ve Apple için testlerdeki taklit sağlayıcı kullanıldı. Masaüstü 1280, telefon 390 px; açık ve koyu tema.

### Doğrulanmış

| Sayfa | Ne denendi | Görüntü |
|---|---|---|
| Masraflar | Eşit, paylı ve tutarla bölüşüm; iki ödeyen; düzenleme, silme, silinenleri gösterme, geçmiş; mükerrer uyarısı; tablo indirme; "Daha eskiler" (küçük sayfa boyuyla) | 50, 51 |
| Hesaplaşma | Kim kime; "Gönderdim", "Geri al", "Almadım", "Yeniden gönderdim", "Aldım", "Hesabın kapalı"; IBAN'ı gösterme (bayrak açılıp denendi, sonra kapatıldı) | 52, 53 |
| Borç bağlantısı `/borc` | Girişsiz telefonda borcu görme ve "Gönderdim"; bağlantı kapatılınca aynı adres "geçerli değil" dedi | 54 |
| Giriş | Şifreyle giriş, yanlış şifre, kayıt ve davet kodu, yanlış davet kodu, yanlış e-posta kodu, "Şifremi unuttum", kısa ve yaygın şifre | 55, 56 |
| Google ve Apple | Yeni hesap ve davet, ikinci giriş, var olan hesaba bağlama, vazgeçme, sahte dönüş, bilinmeyen sağlayıcı | 57 |
| Hesap | Ad, çıkış noktası, AI ve kullanım verisi anahtarları, IBAN kaydı (e-posta koduyla), veri dökümü, şifre değiştirme (öbür cihaz kapandı), bütün cihazlardan çıkış, silme ve geri alma | 58, 59, 60 |
| Bildirimler | Zildeki sayı, liste, tek tek ve topluca okundu; bildirimden ilgili bölüme geçiş; kayıt birleştirme önerisi: öneri → zil → plan → onay | 61, 62 |
| Yasal sayfalar | Aydınlatma, gizlilik, çerezler, hizmet sözleşmesi (taslak) | 63 |

Yatay taşma yok; konsolda beklenmeyen hata yok. Görüntüler: `docs/denetim/2026-12-25/site-50-masraflar.jpg` … `site-63-yasal-sayfalar.jpg`.

### Turda bulunup düzeltilenler

| # | Bulgu | Düzeltme |
|---|---|---|
| 1 | Kayıt birleştirme önerisinin bildirimi hiç üretilmiyordu; onaylayacak kişi habersiz kalıyordu | Olay, bildirim ve e-posta eklendi (0090) |
| 2 | Yanlış davet kodunda "davet kodu gerekir" yazıyordu | "Bu davet kodu geçerli değil" |
| 3 | Silinmeyi bekleyen hesap "Şifremi unuttum"da boşuna şifre adımına giriyordu | Doğrudan geri alma ekranı |
| 4 | IBAN hatası ancak e-posta kodu girildikten sonra görünüyordu | Kod istenmeden önce denetleniyor |
| 5 | Telefonda seçili sekme ekranın dışında kalıyordu (plan ve hesap) | Sekme çubuğu seçili olana kayıyor |
| 6 | "Almadım" denen borçta hem "Gönderdim" hem "Yeniden gönderdim" çıkıyordu; aynı borç iki kez işaretlenebilirdi | Yalnız gönderimin kendi satırından sürüyor |
| 7 | Yasal metinlerde başlıklar ekran okuyucuya başlık olarak görünmüyordu | Gerçek başlık etiketleri |

### Puanlar (madde 44)

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| Masraflar, hesaplaşma | 8 | 8 | 9 | 9 | 9 | 8 | 9 | 8 | 9 | 9 |
| Borç bağlantısı | 8 | 9 | 9 | 9 | 9 | — | 9 | 9 | 9 | 9 |
| Giriş | 9 | 9 | 9 | 9 | 9 | — | 9 | 9 | 9 | 9 |
| Hesap | 8 | 9 | 9 | 9 | 9 | 8 | 9 | 9 | 9 | 9 |
| Bildirimler | 8 | 9 | 9 | 9 | — | 8 | 9 | 8 | 9 | 9 |
| Yasal sayfalar | 8 | 8 | 5 | 9 | — | — | — | 8 | 9 | 7 |

### Yarım ve test edilmedi

- **Yarım:** yasal metinler taslak; veri sorumlusu, başvuru adresi ve saklama süreleri hukuktan bekleniyor **[HUKUK-UZMAN]**. Plandan çıkarılan üyeye bildirim gitmiyor.
- **Test edilmedi:** gerçek Google ve Apple anahtarı; Safari; ekran okuyucu; gerçek e-posta teslimi (yerelde dosyaya yazıldı).

## 44. Site: harita, arama motoru dosyaları, uçtan uca ve erişilebilirlik testleri (W-7, W-8, W-9; 25.12.2026)

**Ortam:** yerel üretim derlemesi (site, API, worker), örnek veri, yerelde kurulu Chrome. Masaüstü 1280, telefon 390, dar ekran 320 px; açık ve koyu tema. Menzil alanı gerçek rota servisiyle (yerel Valhalla, OpenStreetMap verisi) denendi.

### Doğrulanmış

| Konu | Ne denendi | Kanıt |
|---|---|---|
| Harita | Sonuçlar, plan ayrıntısı, paylaşılan plan, tesis listesi, tesis sayfası; fare, dokunma ve klavye; bir arada duran yerler; altlık gelmeyince yeniden deneme | `misafir.e2e`, görüntü 65, 66 |
| Menzil alanı | Hesabıyla arayan görür; misafir, grup ve başkası görmez; rota servisi kapalıyken yaklaşık daire | `routing.int` |
| Bölge sayfaları, "Nasıl çalışır" | Liste, bölge ayrıntısı, bilinmeyen bölge, kırıntı yolu | görüntü 67, 68, 69 |
| Arama motorları | Bayrak kapalı: her sayfa `noindex`, `sitemap.xml` 404. Açık: 12 adresli site haritası, açık sayfalarda `noindex` yok. Deneme sonunda yeniden kapatıldı | `misafir.e2e`, elle `curl`, görüntü 70 |
| Uçtan uca akışlar | 12 test: misafir araması, tesisler, giriş ve çıkış, şifre, iki tarayıcıda grup planı (davet, oy, karar, masraf, hesaplaşma, borç bağlantısı), betik denemesi | `tools/e2e`; CI'da her itişte |
| Erişilebilirlik (WCAG 2.2 AA) | 34 sayfa: ad ve etiket, başlık sırası, renk karşıtlığı, hedef boyu, 320 px, geniş yazı aralığı, klavye sırası, odağın görünmesi. Denetimin kendisi 12 bilerek bozulmuş kuralla sınanır | `erisilebilirlik.e2e`, `grup.e2e`, `denetim-calisiyor.e2e` |
| Oturum çerezi (SES-01) | `__Host-`, Secure, HttpOnly, SameSite; betikten okunamıyor; çıkışta sunucuda da ölüyor | `oturum.e2e` |
| Kullanıcı metni (WEB-01) | Plan, üye, masraf, program, liste, davet ve adres çubuğuna konan betik işaretleri 18 sayfada düz yazı kaldı | `betik.e2e` |

### Denetimin bulup düzelttirdikleri

| # | Bulgu | Düzeltme |
|---|---|---|
| 1 | Çıkış noktası alanı, kapalıyken var olmayan bir listeyi gösteriyordu | Bağ yalnız liste açıkken kuruluyor |
| 2 | Tesis sayfasının yan sütunu ekrandan uzunsa ayırma düğmesi görünmüyordu | Sütun ekran boyuna sığıyor ve kendi içinde kayıyor |
| 3 | Klavyeyle gezerken odak, çerez bandının ve alttaki düğme çubuğunun arkasında kalıyordu | Sayfa odağı onların üstüne kaydırıyor |
| 4 | "Harita yükleniyor" yazısı işaretlerin üstünü kapatıyordu; altlık gelmezse işaretlere tıklanamıyordu | Yazı haritanın alt köşesinde |

### Puanlar (madde 44)

| Sayfa | Görsel | Kullanım | İçerik | Fonksiyon | Form | Liste | Backend | UX | Mobil | Genel |
|---|---|---|---|---|---|---|---|---|---|---|
| Sonuç ve tesis haritası | 8 | 9 | 8 | 9 | — | 9 | 9 | 8 | 9 | 9 |
| Bölge sayfaları | 8 | 9 | 7 | 9 | — | 9 | 9 | 8 | 9 | 8 |
| Nasıl çalışır | 8 | 9 | 9 | 9 | — | — | — | 9 | 9 | 9 |

### Yarım ve test edilmedi

- **Yarım:** harita sokak ayrıntısı göstermez (K6 kararı ve paket onayı ister). Bölge tanıtım metinleri kısa; veri editörü yazar.
- **Test edilmedi:** ekran okuyucu (VoiceOver, NVDA), Safari ve Firefox, gerçek telefon, arama motorunun gerçekten dizine alması, panelde uçtan uca test.

## 45. Kapanış turu: backend, arka servisler, AI, panel ve site (25.12.2026)

### Doğrulanmış

- **Panel:** 24 menü sayfasının hepsi 1280 ve 390 px genişlikte açıldı. Taşma, takılı kalan yükleme, hata yazısı ve konsol hatası yok.
- **Site:** 34 sayfa gerçek Chrome'da iki temada, 320 px'te ve klavyeyle otomatik denetleniyor; akış testleri iki ayrı kişiyle koşuyor (§44).
- **Panelde ziyaretçi metni (WEB-01):** bir tesis bildirimine betik işareti yazıldı; liste ve ayrıntıda düz yazı kaldı. Panelde HTML yazan kod yok, CI kapısı yenisini durdurur.
- **Süreçler:** api ve worker yalnız veritabanına ve kuyruk deposuna, site yalnız API'ye bağlanıyor. Depoda her süreç kendi kullanıcısıyla çalışıyor; yetkisiz deneme kaydı yok.
- **Kota:** eşzamanlı yükte geçen istek sayısı tavana tam eşit (`quota-load.int`).

### Sayılar

| Ölçü | Değer |
|---|---|
| Site uçları | 131; 121'i sitede, 10'u bilerek site dışı |
| Yönetim uçları | 182; 180'i panelde, biri bilerek panel dışı, biri karar bekliyor (G-109) |
| Site sayfası, panel sayfası | 40, 24 |
| Kuyruk, zamanlanmış iş | 37, 26; hepsi panelde görünür |
| Migration | 92 |
| Test | API entegrasyon 564, API birim ve sözleşme 530, veritabanı 116, panel 142, site 94, uçtan uca 12 |

### Bulunan ve düzeltilen

- **S10'un ilk CI koşusu kırmızıydı** (`285a311`): uçtan uca testin 12 adımından ikisi GitHub'ın Linux makinesinde düştü; bu bilgisayarda geçiyordu. Neden, Linux'un daha geniş sistem yazı tipi.
- **Gerçek hata:** hesap sayfasında uzun e-posta adresi satır kırmıyor, dar telefonda sayfayı yana itiyordu. Düzeltildi. Aynı hata uzun plan adı, kişi adı ve notla 16 sayfada, 320 ve 390 pikselde arandı; çıkmadı. Erişilebilirlik testi artık uzun adresle ve geniş yazı tipiyle ölçüyor.
- **İkinci gerçek hata:** harita yüklenemediğinde çıkan "Yeniden dene" düğmesinin üstüne, geniş yazı tipinde "© OpenStreetMap" bağlantısı biniyordu; kişi düğme yerine başka siteye giderdi. İlk tahmin (düğme kayıyor) yanlıştı, `7b97ab2`'nin CI koşusu da bu yüzden kırmızı oldu; tıklamaya eklenen "üstü kapalı mı" denetimi nedeni gösterdi. Uyarı haritanın sol üstüne alındı.
- **Aynı sürprizin önü:** uçtan uca testin tamamı `E2E_WIDE_FONT=1` ile bu bilgisayarda da geniş yazı tipinde koşar; 12/12 geçti.

### Yarım ya da bekleyen

- **Sahibin anahtarı ve hesabı:** Viator, Google, Apple, SMS, AI sağlayıcısı, CAPTCHA. Kod taklit sağlayıcıyla sınandı, gerçeğiyle denenmedi.
- **Sahibin kararı:** G-107 ve G-43 (firma paneli), G-109, G-111, G-112, G-113, G-118, G-119, G-120, G-121; sokak ayrıntılı harita (K6); site şablonu (Karar 23 ve 25).
- **Hukuk [HUKUK-UZMAN]:** dört yasal sayfanın metni, G-118, G-119, G-120.
- **Sunucu:** son sürüm kurulmadı. Yayın alan adı ve ortam değerlerini bekliyor.
- **Kapsam dışı bırakılan:** mobil uygulama (G-80…G-84), İngilizce site (G-68), Ö4 maddeleri.

### Test edilmedi

Ekran okuyucu, Safari ve Firefox, gerçek telefon, gerçek e-posta ve SMS teslimi, gerçek AI yanıtıyla ekranlar, canlı hava ve deprem servisleri, gerçek takvim uygulamasına aktarma.

## 46. KVKK ve gizlilik (G-60, G-113, G-118, G-119, G-120; 25.12.2026)

Kod: `0093_privacy_decisions.sql`. Kararlar: EKSIKLER Karar 38, [docs/57-kvkk-envanteri.md](docs/57-kvkk-envanteri.md). Görüntüler: `docs/denetim/2026-12-25/kvkk-*.png`.

### Doğrulanmış

- **Yasal sayfalar:** `/aydinlatma`, `/gizlilik`, `/cerezler`, `/kosullar`, `/iletisim` 1280 ve 375 pikselde açıldı; taşma, konsol hatası ve başarısız istek yok. İkinci dil ve iki tema otomatik erişilebilirlik testinde.
- **Veri sorumlusu:** panelde boş formda eksik alan uyarısı, hatalı e-postada alan hatası, kimlik doğrulama ve gerekçeyle kayıt denendi; örnek bilgi sitenin aydınlatma ve iletişim sayfasında göründü.
- **Kanıt silme:** geçerli bir kaydın dayanağı olan belge açık bir uyarıyla reddedildi, kullanılmayan belge silindi. Editör, moderatör ve doğrulayıcı 403 alıyor.
- **Destek erişimi:** adres açılınca kişiye bildirim yazılıyor; reddedilen denemede yazılmıyor; bildirimde talep numarası ve adres yok.
- **Kullanılmayan plan:** 24 ay sonunda bütün üyelere 30 gün önceden haber gidiyor, gününe kadar açılıyor; arada kullanılırsa silinmiyor.
- **Panel:** 24 sayfanın hepsi iki genişlikte yeniden gezildi; sorun yok.

### Bulunan ve düzeltilen

- **Yazılı ama çalışmayan üç silme kuralı vardı:** biten planın 24 ay sonra silinmesi, arşivlenen tesisin iletişim bilgisi, 3 yıllık silme kayıtları. Üçü de çalışır hale geldi.
- **Kayıt formu aydınlatma metnini onaya bağlıyordu** ("okuduğunu ve kabul ettiğini"). Artık yalnız hizmet sözleşmesi kabul edilir; aydınlatma ayrı cümlede.
- **Metinde yanlış ölçü:** saklanan konum "birkaç kilometre" yazılmıştı; gerçek alan yaklaşık bir kilometredir.

### Sayılar

Yönetim uçları 183 (181'i panelde), site sayfası 41, saklama adımı 38, migration 93. Test: API entegrasyon 566, API birim ve sözleşme 531, veritabanı 117, panel 143, site 94, uçtan uca 12.

### Yarım ya da bekleyen

- Avukat incelemesi **[HUKUK-UZMAN]**; sorular 57 §8'de.
- Sahibin gireceği bilgiler: ad ya da unvan, adres, başvuru e-postası, sunucu sağlayıcısı.
- Dört göz kaydında kalan eski işletme iletişimi silinmez; yayının kanıtıdır, süresi avukata soruldu.

### Test edilmedi

Gerçek başvuru ve ihlal süreci (yalnız yazıldı); İYS'ye gerçek bildirim.

## 47. Firma paneli F1 ve sayfa düzeni (G-107; Karar 41, 42; 26.12.2026)

Görüntüler: `docs/denetim/2026-12-26/`. Bayrak `business.enabled` yalnız yerelde açıldı.

### Doğrulanmış

- **Site, işletme ekranları:** `/isletme`, `/isletme/giris`, `/isletme/basvuru`, `/isletme/basvuru/[claimId]` 390, 768 ve 1280 pikselde açıldı; taşma, konsol hatası ve başarısız istek yok. Tanıtım → giriş → başvuru → belge → gönderme uçtan uca testte; başkasının başvurusu görünmüyor (AZ-04).
- **Panel, İşletmeler (A-26):** kuyruk, ayrıntı ve üyeler 1440 ve 390 pikselde. Telefon sonucu yazma, belge açma, şifre ve kodla onay, bilgi isteme, ret (doğrulayıcı) ve üye çıkarma (yönetici) gerçekten yapıldı.
- **Öteki site sayfaları:** 15 açık sayfa 390 ve 1280, 7 üye sayfası 390 pikselde yeniden gezildi; içerik, başlık ve altlık aynı kenardan başlıyor.
- **Erişilebilirlik:** işletme sayfaları otomatik denetime eklendi: açık ve koyu tema, 320 piksel, klavye.

### Bulunan ve düzeltilen

- Başvuru sayfası dar bir sütundaydı, sağı boştu; form iki sütun, adımlar yanda oldu.
- Açılır listelerin oku, dosya düğmesinin yüksekliği ve yazı düğmelerinin kenarı öteki alanlarla hizalı değildi.
- Tesis sayfasında üç düğme geniş ekranda iki satıra bölünüyordu. Kaydırma çubuğu olan ve olmayan sayfa arasında içerik 7 piksel kayıyordu.
- Örnek adlardaki "[TEST]" yazısı kaldırıldı (Karar 42).
- Paneldeki ret penceresi, itirazı reddedilen başvurana da yeniden itiraz edebileceğini yazıyordu.
- İki API testi yerelde düştü: başlangıç anı ana makinenin saatinden alınıyordu, veritabanı kabının saati 5,5 ms gerideydi (ölçüldü). Aynı kalıbı kullanan altı test dosyası artık veritabanının saatini okur.

### Sayılar

Site uçları 141 (131'i sitede), yönetim uçları 189 (188'i panelde), site sayfası 45, panel menüsü 25, migration 95. Test: API entegrasyon 576, API birim ve sözleşme 537, veritabanı 115, panel 149, site 101, uçtan uca 13.

### Yarım ya da bekleyen

- F2 (bilgi, fotoğraf ve belge önerileri; Genel bakışta bekleyen başvuru sayısı) ve F3 (ekip, bildirime yanıt, sayılar, rozet).
- Avukatın görüşü **[HUKUK-UZMAN]**; bayrak ondan sonra açılır.

### Test edilmedi

Canlı sunucuda belge yükleme (api biriminin izni yalnız CI'daki systemd denemesinde); gerçek bir işletmenin başvurusu.

## 48. Firma paneli F2: bilgi, fotoğraf ve belge önerileri (G-107; 26.12.2026)

Görüntüler: `docs/denetim/2026-12-26/isletme-8…12`. Bayrak `business.enabled` yalnız yerelde açıldı.

### Doğrulanmış

- **Site:** `/isletme/{tesis}` ve Bilgiler, Fotoğraflar, Belgeler sayfaları 390 ve 1280 pikselde açıldı; yatay taşma ve konsol hatası yok. Boş form, hatalı konum ve hatalı telefon uyarı verdi; öneri gönderildi ve geri çekildi; fotoğraf ve belge yüklendi ve tarandı.
- **Panel:** Öneriler listesi, bilgi, fotoğraf ve belge ayrıntısı 1440 (editör) ve 390 pikselde (doğrulayıcı). Editör üç alandan ikisini kabul etti ve bir fotoğrafı nedeniyle reddetti; dosya silindi. Editör belgede karar düğmesi görmüyor, doğrulayıcı görüyor.
- **Yetki (AZ-01, AZ-04, AZ-05):** üye olmayan ile olmayan tesis aynı yanıtı alır; editör üye belge gönderemez; editör yönetici belgeye, doğrulayıcı bilgiye karar veremez.

### Bulunan ve düzeltilen

- Karardan sonra "Bugünkü" sütunu kabul edilen yeni değeri gösteriyor ve "öneriden sonra değişmiş" diyordu. Karara bağlanan öneride sütun artık önceki değeri gösterir ve adı "Önceki" olur.
- Fotoğraf önerileri listede yalnız "Fotoğraf" yazıyordu; açıklaması görünür oldu.
- Editör, göremediği başvuruların sayısını Genel bakışta görüyordu; kaldırıldı.
- Öneri ucunun sözleşmede örneği yoktu; güvenlik matrisi bu yüzden düştü.

### Sayılar

Site uçları 148 (137'si sitede), yönetim uçları 192 (191'i panelde), site sayfası 49, panel menüsü 25, migration 96.

### Test edilmedi

Canlı sunucuda yükleme. Doğrulayıcının belge kararı panelde pencereye kadar açıldı; kararın kendisi API ve veritabanı testinde.

## Ek A. Spec ve plana göre yazılmamış web ekranları

| # | Ekran | Ana uçlar | Plan |
|---|---|---|---|
| 1 | Radar arama | `POST /v1/radar/searches`, `POST /v1/assistant/parse` | W-2 (bitti, 25.12.2026) |
| 2 | Radar sonuçları ve "Neden bu sırada?" | `GET /v1/radar/searches/{id}`, `GET /v1/radar/ranking` | W-2 (bitti, 25.12.2026) |
| 3 | Plan detayı | `GET /v1/radar/searches/{id}/plans/{planId}`, `POST /v1/assistant/narrate` | W-3 (bitti, 25.12.2026) |
| 4 | Salt okunur plan paylaşımı | `GET /v1/share/plans/{shareId}` | W-3 (bitti, 25.12.2026) |
| 5 | Planlarım | `GET /v1/trips` | W-4 (bitti, 25.12.2026) |
| 6 | Plan oluştur | `POST /v1/trips` | W-4 (bitti, 25.12.2026) |
| 7 | Plan genel bakış ve durum | `GET/PATCH /v1/trips/{id}`, `POST .../status` | W-4 (bitti, 25.12.2026) |
| 8 | Davet sayfası `/j` ve misafir katılımı | `GET /v1/invites/{token}`, `POST .../join` | W-4 (bitti, 25.12.2026) |
| 9 | Davet yönetimi | `.../invites` | W-4 (bitti, 25.12.2026) |
| 10 | Üyeler ve roller | `.../members` | W-4 (bitti, 25.12.2026) |
| 11 | RSVP ve kısıtlarım | `.../members/me/rsvp`, `.../constraints` | W-4 (bitti, 25.12.2026) |
| 12 | Grup radarı | `POST .../radar` | W-4 (bitti, 25.12.2026) |
| 13 | Oylamalar (tarih, yer) | `.../polls`, `.../votes/me` | W-4 (bitti, 25.12.2026) |
| 14 | Karar ve karar özeti | `.../decision`, `.../decisions`, `.../decision-summary` | W-4 (bitti, 25.12.2026) |
| 15 | Kişi başı maliyet | `.../cost-estimate` | W-4 (bitti, 25.12.2026) |
| 16 | Ortak program | `.../itinerary-items`, `.../calendar.ics` | W-4 (bitti, 25.12.2026) |
| 17 | Kim ne getiriyor | `.../checklist-items` | W-4 (bitti, 25.12.2026) |
| 18 | Cihaz bağlama ve üye birleştirme | `.../device-link-codes`, `.../device-links`, `.../members/merge` | W-4 (bitti, 25.12.2026) |
| 19 | Masraflar | `.../expenses` | W-5 (bitti, 25.12.2026) |
| 20 | Hesaplaşma ve transferler | `.../settlement`, `.../transfers/...` | W-5 (bitti, 25.12.2026) |
| 21 | Masraf dışa aktarma | `.../ledger-exports`, `GET /v1/ledger-exports/{token}` | W-5 (bitti, 25.12.2026) |
| 22 | Ödeme bilgisi (IBAN) | `/v1/me/payout-info`, `.../members/{id}/payout-info` | W-5 (bitti, 25.12.2026) |
| 23 | Bildirim merkezi | `/v1/notifications`, `/v1/notifications/read` | W-6 (bitti, 25.12.2026) |
| 24 | Hesap ve profil | `GET/PATCH/DELETE /v1/me`, `POST /v1/me/restore` | W-6 (bitti, 25.12.2026) |
| 25 | Kayıtlı çıkış noktaları | `/v1/me/saved-origins` | W-6 (bitti, 25.12.2026) |
| 26 | Gizlilik, izinler ve çerez | `PUT /v1/me/consents` | W-6 (bitti, 25.12.2026) |
| 27 | Veri dışa aktarma | `POST /v1/me/export`, `GET /v1/me/exports/{id}`, `GET /v1/data-exports/{token}` | W-6 (bitti, 25.12.2026) |

Ayrıca: e-posta giriş bağlantısı sayfası (`POST /v1/auth/otp/link`), bekleme listesi (`POST /v1/waitlist`), Apple ve Google ile giriş (`/v1/auth/oidc/...`).

## Ek B. Eksik özellik listesi (22)

| No | Eksik | Plan bağı |
|---|---|---|
| E-01 | Radar arama ve sonuçlar | RAD-01…09, W-2 |
| E-02 | Plan detayı ve paylaşım sayfası | PLC-05, PLC-06, W-3 |
| E-03 | Grup planı ekranları (davet sayfası dahil) | GRP-01…14, W-4 |
| E-04 | Masraf defteri | LED-01…05, W-5 |
| E-05 | Bildirim merkezi | NOT-01, W-6 |
| E-06 | Hesap: ad, izinler, çıkış noktaları, IBAN, dışa aktarma, silme | ACC-04…07, W-6 |
| E-07 | E-posta giriş bağlantısı sayfası | D2-01 |
| E-08 | Bekleme listesi | ACC-03 |
| E-09 | Apple ve Google ile giriş | ACC-02 |
| E-10 | Hukuki sayfalar ve çerez tercihleri | ACC-06 |
| E-11 | Tesis iletişim kanalları ve dış bağlantılar | PLC-03, OUT-01 |
| E-12 | "Bu bilgi yanlış" | PLC-04 |
| E-13 | Tesis konumu ve harita | RAD-10, W-7 (bitti, 25.12.2026) |
| E-14 | Tesis hava durumu | WX-01 |
| E-15 | Fotoğraf galerisi | PLC-01 |
| E-16 | Listede sonuç sayısı, önceki sayfa, ilçe süzgeci, arama | W-2 (bitti, 25.12.2026) |
| E-17 | Site gezinmesi ve oturum durumu | W-1 |
| E-18 | Tasarım sistemi ve koyu tema | W-1 |
| E-19 | SEO ve paylaşım meta verisi, manifest (favicon eklendi, 23.12.2026) | W-9 (bitti, 25.12.2026) |
| E-20 | AI ekranları (cümleden arama, plan anlatımı) | AI-01, AI-02 |
| E-21 | Admin paneli | ADM-* |
| E-22 | Mobil uygulama | MOB-* |

## Kaynaklar

Hepsine erişim 18.12.2026. **Ü:** üreticinin kendi sayfası. **B:** bağımsız kaynak.

- Etstur ana sayfa ve glamping detayı: https://www.etstur.com/ , https://www.etstur.com/Longosphere-Glamping (Ü)
- Enuygun bungalov listesi: https://www.enuygun.com/otel/tema/bungalov-oteller/ (Ü)
- Tatilsepeti ana sayfa ve dijital tatil asistanı: https://www.tatilsepeti.com/ , https://www.tatilsepeti.com/dijitaltatilasistani (Ü)
- Obilet: https://www.obilet.com/ (Ü)
- Araçlo kamp alanları haritası: https://www.araclo.com/kamp-alanlari-haritasi (Ü)
- Booking Smart Filter ve Property Q&A: https://www.hospitalitynet.org/news/4124415.html (Ü)
- Airbnb sonbahar 2026 güncellemesi: https://news.airbnb.com/airbnb-2026-fall-update/ (Ü)
- Expedia sonbahar 2026 sürümü: https://www.hospitalitynet.org/news/4135182.html (Ü)
- GetYourGuide bahar 2026: https://getyourguide.supply/spring2026 (Ü)
- Hipcamp iptal politikaları: https://support.hipcamp.com/hc/en-us/articles/360024822272 (Ü)
- Mindtrip: https://mindtrip.ai/what-mindtrip-does (Ü)
- TripIt ve Apple Intelligence: https://www.tripit.com/web/blog/news-culture/automate-travel-plans-tripit-pro-apple-intelligence (Ü)
- Ask Maps plan testi: https://www.mightytravels.com/2026/09/we-tested-30-ask-maps-2026-trip-plans-where-they-break/ (B, hakemsiz)
- python-holidays: https://github.com/vacanza/holidays (Ü, MIT)
- EFFIS veri lisansı: https://forest-fire.emergency.copernicus.eu/about-effis/data-license (Ü)
