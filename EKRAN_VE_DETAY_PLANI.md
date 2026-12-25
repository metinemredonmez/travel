# Ekran ve detay planı: web, mobil ve yönetim paneli (18.12.2026)

Ürün geliştirme kurallarının 24–29. maddeleri için hazırlanan beş belgeden biridir. Bu belgede sayfa sayfa plan var:
- amaç;
- bileşenler ve sekmeler;
- form alanları ve düğmeler;
- boş, yükleniyor ve hata durumları;
- bağlı uçlar;
- rol;
- durum;
- dünya örneği.

**Kaynaklar:**
- Ekranların bugünkü durumu: [UYGULAMA_DENETIM_RAPORU.md](UYGULAMA_DENETIM_RAPORU.md). Ek A orada yazılmamış 27 ekranı listeliyor; bu belge o listeyi ayrıntılandırıyor.
- Uçlar: `docs/43-openapi.yaml` (kullanıcı, 106 işlem) ve `docs/43-openapi-admin.yaml` (yönetim, 93 işlem; 19.12.2026).
- Dilimler: [docs/53-uygulama-plani.md](docs/53-uygulama-plani.md) (W-1…W-9, MOB-1…7, ADM-S…ADM-09).
- Dünya örnekleri: [DUNYA_ORNEKLERI_VE_RAKIP_ANALIZI.md](DUNYA_ORNEKLERI_VE_RAKIP_ANALIZI.md).
- Görünüş (renk, yazı, düzen; sahip kararı: minimalist, 18.12.2026): [TASARIM_ARASTIRMASI.md](TASARIM_ARASTIRMASI.md).

**Durum sözlüğü:**

| Alan | Değerler |
|---|---|
| Ekran | **Var** (açılıyor) · **Kısmen** (açılıyor ama işlev eksik) · **Yok** |
| Backend | **Var** (uç yazılmış ve testli) · **Sözleşmede** (OpenAPI'de tanımlı, kod yok) · **Yeni** (uç da yok) |

---

## 1. Ekran haritası

### Doğrulanmış
- Bugün web'de 5 sayfa var: `/`, `/giris`, `/giris/baglanti`, `/tesisler`, `/tesisler/[placeId]` (`apps/web/app`). `/giris/baglanti` Codex denetimi 3 (D3-01) için 18.12.2026'da sahip kararıyla eklendi.
- API'nin ürettiği ama web'de karşılığı olmayan adresler:
  - davet `/j/<token>` (`apps/api/src/modules/radar/share-token.ts` ve davet modülü);
  - plan paylaşımı `/p/{token}`;
  - giriş bağlantısı `/giris/baglanti#…` (`apps/api/src/modules/notifications/templates.ts:51`).
  Denetimde (K-02) üçü de 404 döndürüyordu. Giriş bağlantısı 18.12.2026'da eklendi (D3-01); davet ve plan paylaşımı hâlâ 404.
- `/admin/v1` uçları yalnız sözleşmede. `apps/api/src/api.module.ts:1` yönetim denetleyicilerini bilerek yüklemiyor; `apps/api/src/modules` altında yönetim denetleyicisi yok. Yönetim paneli uygulaması (`admin-web`) yok.
- Mobil uygulama yok (`apps/` altında yalnız `ai`, `api`, `web`).

### Öneri

```mermaid
flowchart LR
  subgraph Tanitim[Tanıtım sitesi]
    T1[Ana sayfa] --> T2[Nasıl çalışır]
    T1 --> T3[SSS ve iletişim]
    T1 --> T4[Yasal sayfalar]
    T1 --> T5[Bölge sayfaları]
  end
  subgraph Uygulama[Web ve mobil uygulama]
    U2[Radar formu] --> U3[Sonuçlar ve harita] --> U4[Plan detayı]
    U4 --> U5[Paylaşılan plan /p]
    U4 --> U14[Grupla planla]
    U6[Tesisler] --> U7[Tesis detayı]
    U10[Giriş] --> U13[Planlarım] --> U15[Grup planı]
    U16[Davet /j] --> U15
    U15 --> U18[Oylama] & U19[Karar] & U20[Maliyet] & U21[Program] & U22[Getirilecekler] & U23[Masraf] & U24[Hesaplaşma]
    U25[Bildirimler]
    U26[Hesap]
  end
  subgraph Admin[Yönetim paneli]
    A1[Genel bakış]
    A2[Katalog] --> A3[Tesis ayrıntısı]
    A4[Dört göz ve belge]
    A6[Bildirim kuyruğu]
    A8[Destek]
    A10[Bayrak, ayar, sıralama]
    A13[Sistem durumu ve işler]
    A15[AI yönetimi]
    A17[Denetim kaydı]
  end
  A3 -. yayın .-> U7
  A6 -. karar .-> U7
  U7 -. "Bu bilgi yanlış" .-> A6
```

### Varsayım
- Web uygulaması ve tanıtım sitesi aynı Next.js uygulamasında kalır (`apps/web`). Tanıtım sayfaları dizine açık olur, uygulama sayfaları `noindex` kalır.

### Açık soru
- Tanıtım sitesi aynı uygulamada mı kalsın, ayrı bir statik site mi olsun? Öneri: aynı uygulama (W-9 SEO dilimi zaten orada).

---

## 2. Kullanıcı ekranları (web ve mobil)

### Doğrulanmış
- Aşağıdaki tablolarda "Backend" sütunu `docs/43-openapi.yaml` ve [docs/53-uygulama-plani.md](docs/53-uygulama-plani.md) "Bitmiş iş" tablosuna dayanıyor.
- "Ekran" sütunu 18.12.2026 denetimine dayanıyor.

### Öneri

**Rol adları:** "organizatörler" = organizatör ve ortak organizatör (`apps/api/src/modules/trips/policy.ts`). Ayrıntılı matris: [PLATFORM_VE_SERVIS_ESLESMESI.md](PLATFORM_VE_SERVIS_ESLESMESI.md) §4.

**Ortak kurallar (her ekranda):**
- Bir birincil eylem.
- Boş durum ilk adımı söyler. Hata durumunda "Yeniden dene" düğmesi ve hata kodu olur (denetimde çalıştığı görüldü).
- Yükleniyor durumunda iskelet gösterilir.
- Misafir oturumunda yalnız o planın ekranları açılır.
- AI çıktısında "AI" etiketi olur.
- Koyu tema, 44 px dokunma alanı, landmark ve atlama bağlantısı (denetim Y-02, D-01, D-02).

#### 2.1 Keşif

| Kod | Ekran ve adres | Amaç | Bileşenler ve sekmeler | Form alanları | Düğmeler | Boş ve hata | Uçlar | Rol | Ekran | Backend | Dünya örneği |
|---|---|---|---|---|---|---|---|---|---|---|---|
| U-01 | Ana sayfa `/` | Ne yaptığımızı 5 saniyede anlatmak; girişliyse devam eden planı göstermek | Hero, cümle kutusu, "Bu hafta sonu" ve yaklaşan uzun hafta sonu kısayolları (`GET /v1/calendar/long-weekends`), 3 örnek plan, güven satırı (belge, tarih), girişliyse "Devam eden planın" kartı | Cümle ya da his çipleri | "Radar'ı çalıştır", "Grupla planla" | Örnek plan yoksa bölge kartları | `GET /v1/me`, `GET /v1/tags`, `GET /v1/regions`, `GET /v1/trips` | Herkes | Var (25.12.2026; "Devam eden planın" W-4'te, örnek plan yok) | Var | Booking Smart Filter, Obilet "Bugün/Yarın" |
| U-02 | Radar formu `/radar` | Dört girdiden sıralı plan | Cümle kutusu ve görünür süzgeç etiketleri; tarih (bu ve gelecek hafta sonu, uzun hafta sonu); çıkış noktası (kayıtlı ya da ilçe arama); menzil; kişi ve bütçe; his çipleri; gelişmiş bölüm katlanır | Tarih, çıkış, menzil (dk), kişi, kişi başı bütçe, his (çoklu), araç var mı | "Plan bul" | Ayrıştırma başarısızsa form elle; AI kapalıysa cümle kutusu gizli | `POST /v1/assistant/parse`, `GET /v1/districts`, `GET /v1/me/saved-origins`, `GET /v1/tags`, `POST /v1/radar/searches` | Herkes (kayıtlı çıkış için hesap) | Var (25.12.2026) | Var | Booking, Tripadvisor formu |
| U-03 | Sonuçlar `/radar/[searchId]` | Sıralı planları kıyaslamak | Liste ve harita (RAD-10); kartta tesis, sürüş süresi, hava özeti, kişi başı tahmin, "o hafta sonu açık" rozeti, belge rozeti, "Neden bu sırada?"; gevşetme önerisi; yan yana kıyas (A-06) | Sıralama, süzgeç düzeltme | "Planı aç", "Grupla planla", "Kıyasla" | Sonuç yoksa gevşetme önerisi (backend var); hava yoksa "Hava bilgisi alınamadı" | `GET /v1/radar/searches/{searchId}`, `GET /v1/radar/ranking` | Herkes | Var (25.12.2026; liste ve harita, menzil alanıyla) | Var | Enuygun güven satırı, Hipcamp harita, Araçlo "kesin eleme" |
| U-04 | Plan detayı `/radar/[searchId]/[planId]` | Tek planı karar verecek kadar anlatmak | Üst özet; plan ve harita tek ekranda; tesis kartı; hava (saatlik); yol; tahmini maliyet; AI anlatımı (etiketli); "tesise sor" hazır mesajı | — | "Paylaş", "Grupla planla", "Tesisi ara", "WhatsApp'tan yaz" | Tesis yayından kalktıysa uyarı | `GET /v1/radar/searches/{searchId}/plans/{planId}`, `POST /v1/assistant/narrate` (SSE), `POST …/shares`, `POST /v1/trips` | Herkes | Var (25.12.2026; "Grupla planla" ile; sayfa içi harita) | Var | Ask Maps numaralı pin, Vrbo "neden uygun" |
| U-05 | Paylaşılan plan `/p/[token]` | Grup açmadan salt okunur paylaşım | U-04'ün salt okunur hali; "Kendi planını kur" | — | "Grupla planla" (girişe yönlendirir) | Süresi dolmuş ya da geçersiz: tek tip 404 sayfası | `GET /v1/share/plans/{shareId}` | Herkes | Var (25.12.2026) | Var | Partiful indirmesiz bağlantı |
| U-06 | Tesisler `/tesisler` | Katalog gezintisi | Süzgeç (bölge, kategori, sıralama), kart (belge, doğrulanma tarihi, fotoğraf) | Bölge, kategori, sıralama | "Daha fazla" | Boş liste; API kapalıysa 503 sayfası | `GET /v1/places`, `GET /v1/regions` | Herkes | Var (25.12.2026; ad ve ilçe araması, önceki sayfa, fotoğraf, harita görünümü) | Var | Enuygun kart satırları |
| U-07 | Tesis detayı `/tesisler/[placeId]` | Güven ve iletişim | Galeri; en üstte belge ve doğrulanma tarihi; fiyat gözlemi ve tarihi; açık dönemler; birimler; aktiviteler; konum ve harita (yaklaşık ya da tam); hava; iletişim kanalları; hesaplanmış iptal ve kapora son tarihi (A-04); "Bu bilgi yanlış" | — | "Ara", "WhatsApp", "Web sitesi" (`/r`), "Plana ekle" | İletişim yoksa "İletişim bilgisi doğrulanıyor" | `GET /v1/places/{placeId}`, `…/weather`, `POST …/reports`, `GET /r/{token}` | Herkes | Var (25.12.2026; "Grupla planla" ile; sayfa içi harita) | Var | Etstur belge en üstte, Tatilsepeti sekmeleri, GetYourGuide buluşma fotoğrafı |
| U-08 | "Bu bilgi yanlış" (pencere) | Kullanıcıdan düzeltme toplamak | Konu seçimi, açıklama | Konu (fiyat, iletişim, kapalı, belge, diğer), açıklama, iletişim izni | "Gönder" | Hız sınırında açıklama | `POST /v1/places/{placeId}/reports` | Herkes | Yok (Y-07) | Var | AllTrails topluluk raporu |

#### 2.2 Giriş ve hesap

| Kod | Ekran | Amaç | Bileşenler | Form | Düğmeler | Boş ve hata | Uçlar | Rol | Ekran | Backend | Dünya örneği |
|---|---|---|---|---|---|---|---|---|---|---|---|
| U-10 | Giriş `/giris` | E-posta ve şifreyle, e-posta koduyla ya da Apple/Google ile giriş; kayıt; şifre yenileme | "Giriş yap", "Kayıt ol", "Şifremi unuttum"; şifresiz yolda iki adım (e-posta, kod); kayıtta ve unuttumda koddan sonra yeni şifre; davet kodu alanı ("Davet kodum var" ya da sunucu isteyince; kapalı beta); Google ve Apple düğmeleri (anahtarı girilen görünür); dönüş sayfası `/giris/oidc` | E-posta, şifre, 6 haneli kod, davet kodu | "Devam et", "Davet kodum var", "Giriş yap", "Şifresiz gir", "Google ile", "Apple ile" | Yanlış kod mesajı (O-05); CAPTCHA gerektiğinde | `POST /v1/auth/password/login`, `PUT /v1/me/password`, `POST /v1/auth/otp/request`, `…/verify`, `POST /v1/auth/oidc/{provider}/start`, `…/callback` | Herkes | Var (25.12.2026); gerçek Google ve Apple anahtarıyla denenmedi | Var | — |
| U-11 | Giriş bağlantısı `/giris/baglanti` | E-postadaki tek kullanımlık bağlantıyla giriş | Bekleme ve sonuç | — | "Devam et" | Kullanılmış ya da süresi dolmuş: kodla girişe yönlendir | `POST /v1/auth/otp/link` | Herkes | Var (D3-01, 18.12.2026: açılınca istek yok, "Giriş yap" ile; fotoğraflı kalıp 20.12.2026) | Var | — |
| U-12 | Bekleme listesi `/bekleme-listesi` | Kapalı betada davetsiz kullanıcı | Açıklama, e-posta | E-posta, rıza | "Listeye yaz" | Her durumda aynı onay mesajı (adresin listede olup olmadığı söylenmez; ACC-03 AC3); saatte 5 deneme sınırı. Pazarlama kutucuğu işaretliyse mesaj "onay bağlantısı için e-postanıza bakın" der (0056) | `POST /v1/waitlist` | Herkes | Var (25.12.2026) | Var (G-01, 18.12.2026) | — |
| U-12a | E-posta izni onayı `/bekleme/onay` | E-postadaki çift onay bağlantısı (0056, D4-04) | Açıklama ve tek düğme | — | "Onaylıyorum" | Açılınca istek gitmez; geçersiz, kullanılmış ya da süresi geçmiş bağlantıda tek tip mesaj | `POST /v1/waitlist/marketing-confirmation` | Herkes | Var (18.12.2026, giriş bağlantısı sayfasının deseniyle; fotoğraflı kalıp 20.12.2026; kalan görsel tasarım W-1'de) | Var | Mailchimp, Substack çift onayı |
| U-12b | E-postalardan çık `/eposta/cik` | Pazarlama iletisinin sonundaki çıkma bağlantısı (0058, ACC-06 AC3) | Açıklama ve tek düğme; sonuç mesajı | — | "E-postalardan çık" | Açılınca istek gitmez (ön yükleme reti tetiklemez); token adres çubuğundan silinir; geçersiz ya da süresi geçmiş bağlantıda tek tip mesaj ve hesap ayarı / İYS yolu; tekrar kullanım aynı sonucu verir | `POST /v1/marketing-unsubscribe/{unsubscribeToken}` (posta sağlayıcısının tek tıkla reti de aynı uç) | Herkes | Var (18.12.2026, onay sayfasının deseniyle; fotoğraflı kalıp 20.12.2026; kalan görsel tasarım W-1'de) | Var | Gmail ve Yahoo tek tıkla ret kuralı (RFC 8058), Mailchimp çıkma sayfası |
| U-26 | Hesap `/hesap` ve `/hesap/{tercihler,odeme,guvenlik,veri}` | Profil, çıkış noktaları, izinler, IBAN, cihazlar | Beş bölüm: Profil (ad, çıkış noktaları), Tercihler ve izinler (AI, kullanım verisi, kampanya), Ödeme bilgisi (IBAN), Şifre ve cihazlar, Veri ve silme | Ad, kayıtlı çıkış (ilçe), analitik ve pazarlama izni, IBAN | "Kaydet", "Sil", "Verimi indir", "Hesabı sil", "Çıkış" | IBAN bayrak kapalıysa sekme gizli değil, açıklama | `GET/PATCH/DELETE /v1/me`, `…/saved-origins`, `PUT /v1/me/consents`, `…/payout-info`, `POST /v1/me/export`, `GET /v1/me/exports/{id}`, `POST /v1/me/restore`, `POST /v1/auth/logout` | Hesap sahibi | Var (25.12.2026) | Var (`PATCH /v1/me`, G-01; kişisel AI anahtarı `aiEnabled`, G-02; 18.12.2026) | Mindtrip düzeltilebilir profil, TripIt AI kapatma |
| U-27 | Dışa aktarma (ayrı sayfa yok; `/hesap/veri`) | 15 dk'lık tek kullanımlık bağlantı "Verimi indir" düğmesinden doğrudan iner: tarayıcı geçmişine ve e-postaya hiç girmez | İndirme ve süre | — | "İndir" | Süresi dolmuş | `GET /v1/data-exports/{exportToken}` | Bağlantıyı alan | Var (25.12.2026) | Var | — |


**Fotoğraflı sayfa kalıbı (20.12.2026; ikinci tur aynı gün, sahip kararı).** Giriş, giriş bağlantısı, e-posta izni onayı ve abonelikten çıkış sayfaları ortak `@travel/auth-layout` paketini kullanır. Yönetim panelinin `/giris` ve `/giris/donus` sayfaları da aynı paketi kullanır.

- **Düzen:** Panelde ve sitede aynı kalıp (site 23.12.2026'da geçti, EKSIKLER §5 karar 35): geniş ekranda (1024 px ve üstü) sol yarıda görsel, sağ yarıda form kartı. Dar ekranda görsel üstte bir şerittir.
- **Görsel:** Marka kartın başındadır. Giriş sayfalarında fotoğrafın üstünde kutusuz, beyaz ve ince bir yazı ile altında koyu bir geçiş var. Fotoğrafçı satırı yok (sahip kararı; Pexels Lisansı atıf istemez, kaynak listede).
- **Video (yalnız sitenin `/kosullar` sayfası; 23.12.2026'ya kadar site girişindeydi):**
  - Geniş ekranda sessiz, 12 saniyelik bir döngü oynar (sisli göl).
  - Dar ekranda, hareket azaltma açıkken ve veri tasarrufunda video hiç eklenmez; yalnız poster karesi görünür.
  - Sağ üstte durdurma ve oynatma düğmesi var (WCAG 2.2.2). Tercih sekme boyunca hatırlanır.
  - Sekme arka plana geçince video durur.
- **Erişilebilirlik:** İçerik DOM'da görselden önce gelir, böylece klavye odağı önce forma gider. Video ekran okuyucudan gizlidir; alt metin poster karesindedir.
- **Tema ve hareket:** Açık ve koyu tema var; hareket azaltma ayarında solma geçişi ve video kapanır.
- **Dosyalar:**
  - Fotoğraf ve video uygulamanın kendi origin'inden gelir (CSP `img-src 'self'`, panelde ayrıca `media-src 'self'`; web'de `default-src 'self'`).
  - AVIF önceden yüklenir; WebP ve JPG yedektir.
  - Video WebM (AV1) ve yedek MP4 (H.264). Adı sürümlüdür (`-v1`), bir yıl önbellekte kalır.
  - `api-admin` video için `Range` isteğine 206 döner (Safari bunu ister).
  - Kaynak listesi: [packages/auth-layout/FOTOGRAF_KAYNAKLARI.md](packages/auth-layout/FOTOGRAF_KAYNAKLARI.md).
- **Marka (sahip kararı, 20.12.2026):** görünen ad `birezerve`, logo işareti `b`; panelde "birezerve yönetim". Kod ve paket adları `travel` kalır (docs/03-naming.md "Karar").
- **Renk paleti, tema ve dil (20.12.2026; sahip kararı aynı gün: "Evet, bunlar olsun"):**
  - Palet sabittir (EKSIKLER karar 29, 21.12.2026: "mavi istemiyorum, Airbnb paletlerini kullan"): panelde airbnb yönetim paleti (`#1B1523 #481E33 #872B48 #B08B9E #DCD8E0 #F6F5F9`), sitede airbnb site paleti (`#2C1822 #7C2137 #B92847 #F7837C #FCD0CD #FFF8F5`). Palet seçici yok. Yeşil ve mavi yok.
  - Kartın sağ üst köşesinde iki araç var: açık/koyu tema düğmesi ve TR/EN düğmesi. Tercih tarayıcıda saklanır; depolama kapalıysa sayfa varsayılanla açılır.
  - Panelin içi de aynı palettedir: koyu menü `#28334A`, ana düğme `#4756B5`, sayfa zemini `#F5F7FC`, seçili alan `#D5DEF8`, yazı `#111722`. Koyu temada zemin `#111722`, ana düğme `#889AE6` (üstünde koyu yazı).
  - Yerel deneme IdP'si aynı tonların kopyasını taşır (sayfa betiksizdir, panelin CSS'ini yükleyemez).
  - Renkler belirteç dosyalarındadır (`apps/admin/styles/ingot/travel.css`, `apps/web/app/auth-tokens.css`, `apps/api/src/cli/idp-tokens.ts`); bileşende ham renk yok.
  - Kontrast (WCAG 2.2 AA) testle korunur (`packages/auth-layout/test/palettes.test.ts`): giriş ekranları ve panel içi, açık ve koyu; yazı, ikincil yazı, düğme yazısı, alan kenarı, odak ve menü oranları.
- **Sade ölçüler (sahip, 20.12.2026: "kalın punto, büyük logo, büyük düğme ve büyük yazı alanı istemiyorum"):**
  - Giriş ekranlarında kalın yazı yok: bütün metin 400 ağırlıkta. Başlık 24 px.
  - **Kalın punto bütün uygulamada yasak (sahip, 21.12.2026: "kalın punto istemiyorum, bu uygulamada yasak").** Panelde ve sitede ağırlık en çok 400'e sabitlenir (`apps/admin/styles/ingot/travel.css`, `apps/web/app/globals.css`; Ingot şablon dosyaları değiştirilmedi). Kural testle korunur (`apps/admin/lib/font-weight.test.ts`, `apps/web/lib/font-weight.test.ts`). Fotoğraf üstündeki yazı 300.
  - Marka işareti 24 px, marka yazısı 14 px.
  - Alan ve ana düğme geniş ekranda 40 px, dar ekranda 44 px yüksekliğinde (dokunma hedefi). Dar ekranda alan yazısı 16 px kalır (iOS odakta yakınlaştırmasın).
  - Form genişliği en çok 21rem.
  - Giriş sayfalarında fotoğrafın üstünde kısa bir yazı var (aşağıdaki maddeler). Sitenin öbür sayfalarında fotoğrafın üstünde yazı ve gölge yok.
- **Panel girişinde tek fotoğraflı düzen (sahip, 21.12.2026: "bir tarafa resim olacak", "üstünde yazılar olsun şeffaf", "sana attıklarımı kullan"):**
  - 20.12.2026'da kurulan düzeni (ortada kart, iki yanda fotoğraf) sahip reddetti; o düzen kaldırıldı.
  - Geniş ekranda (1024 px ve üstü) sayfa iki eşit sütundur:
    - solda fotoğraf: sol yarıyı kenardan kenara kaplar, boşluk ve yuvarlak köşe yok, sayfa kaydırılsa da yerinde (sahip: "resim tam kaplasın");
    - sağda form kartı: en çok 27rem, sütunun ortasında, renkli (ana düğme tonunun açık izi; sahip: "ince ama renkli olsun").
  - Dar ekranda fotoğraf üstte şerit olur (15–21rem); kart çerçevesizdir ve altında durur.
  - Fotoğraf tarafı bir koleksiyondur: sahibin üç fotoğrafı yavaşça birbirine geçer (her biri 8 saniye, hafif yaklaşma). Sayfanın kendi fotoğrafı ilk sıradadır.
  - Her fotoğrafın üstünde uygulamanın ne yaptığını anlatan kısa yazı belirir. Kutu yok; yazı beyaz ve ince (300), altında yalnız koyu bir geçiş var (sahip: "düz kutu değil, modern, minimalist, hareketli").
    - TR: "Hafta sonu planları tek yerde" / "Kamp, bungalov ve aktiviteler doğrulanmış veriyle bir arada."; "Tesisler ve doğrulama" / "Belgeler, tazelik ve dört göz onayı bu panelden yönetilir."; "Destek ve arka servisler" / "Bildirimler, kuyruklar ve e-posta işleri tek ekranda." EN karşılıkları var.
    - Başlık 22 px (dar ekranda 16 px), açıklama 15 px (dar ekranda 13 px).
    - Koyu geçiş, en açık fotoğrafta da beyaz yazıyı 4.5:1 üstünde tutar; testle korunur (`packages/auth-layout/test/palettes.test.ts`).
    - Fotoğrafın sağ üstünde küçük bir durdurma düğmesi var (WCAG 2.2.2). Hareket azaltma ayarı açıksa geçiş yok; yalnız ilk fotoğraf ve ilk yazı görünür.
  - Marka yalnız "birezerve" (sahip, 21.12.2026); sekme başlığı da "birezerve".
  - Kartın başında ortalı marka, sağ üst köşesinde tema ve dil düğmeleri; altında ortalı başlık, açıklama ve form. Form içeriği ve güvenlik modeli değişmedi (o gün yalnız SSO vardı; kullanıcı adı ve şifreyle giriş 21.12.2026'da eklendi, Karar 30).
  - Sahibin önceki kararları geçerli: kalın yazı yok, alan ve düğme 40 px, küçük marka, yeşil ve mavi yok, sayfada fotoğrafçı adı yok. Palet airbnb yönetim paleti (EKSIKLER §5 karar 20).
  - **Yorum (sahip doğrulamadı):**
    - fotoğraf solda (sahibin 20.12.2026'daki "her sayfa için bir resim solunda" sözünden);
    - "colelction geçsin ama burada değil" sözü: fotoğraflar koleksiyon olarak geçer, yazı kutuda değil doğrudan fotoğrafın üstünde;
    - form kartın içinde kaldı;
    - üç yazı altı sayfada da aynı sırayla geçiyor;
    - hangi fotoğrafın hangi sayfada olduğu (aşağıdaki tablo).
- **Site girişi panelin düzeninde (sahip onayı, 23.12.2026: "Evet, pushla"; EKSIKLER §5 karar 35):**
  - Yerleşim, ölçüler, koleksiyon geçişi ve durdurma düğmesi panelle aynıdır; renkler sitenin airbnb paletidir. Kart zemini açıkta `#fdeeea`, koyuda `#341d29`.
  - `/giris`: sahibin üç fotoğrafı sırayla geçer. Yazılar yalnız sitenin bugün yaptığı işi anlatır:
    - "Hafta sonu planların tek yerde" / "Kamp, bungalov ve aktiviteler doğrulanmış veriyle bir arada.";
    - "Yola çıkmadan önce bak" / "Tesis bilgisinin ne zaman doğrulandığı sayfasında yazar.";
    - "Rezervasyon tesisin kendi kanalından" / "Bu sitede ödeme alınmaz." EN karşılıkları var.
  - Öbür beş sayfa (giriş bağlantısı, e-posta izni, abonelikten çıkış, gizlilik, hizmet sözleşmesi) aynı karttadır; her birinde yalnız kendi fotoğrafı durur, geçiş ve yazı yok.
  - Eski kartsız kalıp (`AuthPhotoLayout`) kullanılmadığı için kaldırıldı.
- **Her sayfanın kendi fotoğrafı (sahip, 20.12.2026; panel sütunu 21.12.2026):**

  | Uygulama | Sayfa | Fotoğraf |
  |---|---|---|
  | Panel | `/giris` | kapida-bavul |
  | Panel | `/giris#kayit` | sade-yemek-odasi |
  | Panel | `/giris#sifremi-unuttum` | sade-masa |
  | Panel | `/giris#gizlilik` | sade-masa |
  | Panel | `/giris#kosullar` | sade-yemek-odasi |
  | Panel | `/giris/donus` | kapida-bavul |
  | Site | `/giris` | kapida-bavul (ardından sade-yemek-odasi, sade-masa) |
  | Site | `/giris/baglanti` | palmiye-ucak |
  | Site | `/bekleme/onay` | sahilde-ucak |
  | Site | `/eposta/cik` | gece-orman-kampi |
  | Site | `/gizlilik` | sade-oturma-odasi |
  | Site | `/kosullar` | sisli-gol (geniş ekranda video) |

  Panelde yalnız sahibin 21.12.2026'da gönderdiği üç fotoğraf kullanılır; altı sayfa bu üçünü paylaşır. Panel girişinde video yok.
  Katalogda on bir fotoğraf var; hepsi sahibin gönderdiği dosyalardır. `kapida-bavul` fotoğrafında iki kişi var, birinin yüzü kısmen görünüyor; sahibin isteğiyle kullanıldı (EKSIKLER §5 karar 22). Sahibin gönderdiği iki iç mekân dosyasındaki okunabilir QR kod depoya girmedi; katalogdaki bulanık sürümler kullanılıyor. Kaynaklar: `packages/auth-layout/FOTOGRAF_KAYNAKLARI.md`.
- **Gizlilik ve hizmet sözleşmesi (U-43, G-60; 20.12.2026):**
  - Aynı fotoğraflı kalıpta iki sayfa: sitede `/gizlilik` ve `/kosullar`, panelde `/giris#gizlilik` ve `/giris#kosullar`. Giriş ve kayıt formlarının altında bağlantıları var.
  - Metinler **taslaktır** ve sayfada "Taslak metin" notu durur. Yalnız uygulamanın bugün yaptığı işler anlatılır; veri sorumlusu, hukuki sebep, aktarım, saklama süresi ve başvuru yolu yazılmadı **[HUKUK-UZMAN]**.
  - **25.12.2026 (Karar 38):** beş sayfa var: `/aydinlatma`, `/gizlilik`, `/cerezler`, `/kosullar`, `/iletisim`. Aydınlatma 20 kısa başlıktır: veri sorumlusu, veri grubu başına amaç ve hukuki sebep, aktarım, süreler, haklar, başvuru. Veri sorumlusunun bilgisi panelden gelir (A-10 > Ayarlar > Veri sorumlusu); girilmediyse sayfa bunu yazar.
  - Panel: A-04 Medya'da kanıt ayrıntısında "Dosyayı kalıcı sil" (yalnız yönetici; gerekçe ve yeniden doğrulama).
- **Form (klasik görünüm):**
  - Panel (sahip kararı 21.12.2026, Karar 30: kullanıcı adı ve şifreyle giriş; SSO ikinci yol olarak kalır. 20.12.2026'daki "SSO kalır, parola yok" seçiminin yerine geçti):
    - Sade düzen (sahip, 20.12.2026: "daha minimalist"): sekme çubuğu, adım listesi ve dipnot yok. Her görünümde başlık, tek satır açıklama, tek ana düğme ve küçük bağlantılar var. Görünüm adreste paylaşılabilir: `#kayit`, `#sifremi-unuttum`, `#telefon`, `#gizlilik`, `#kosullar`; görünüm değişince odak yeni başlığa gider.
    - Giriş yap (şifreli, 21.12.2026; G-103): "Kullanıcı adı" (kullanıcı adı ya da e-posta) ve "Şifre" (göster/gizle), "Giriş yap", altında "Şifremi unuttum"; "veya" çizgisinden sonra yan yana küçük düğmeler, her biri kendi işaretiyle (sahip, 21.12.2026: "google apple telefon ve mail olacak", "deneme hesabını sil"): **Google** (renkli Google "G" işareti, Google'ın marka kuralı gereği renkleri değiştirilmez), **Apple** (tek renk Apple işareti), **Telefon**; üçü her ortamda görünür. Sağlayıcısı bağlanmamış düğme hiçbir yere gitmez; düğmelerin altında çerçeveli bir not "… henüz bağlanmadı; anahtar panelde Entegrasyonlar sayfasından girilince açılacak" der (sahip, 21.12.2026: "google'a basınca başka bir yer çıkıyor", "apple tık yok"). Anahtarlar panelde girilip yol açılınca (ADM-16) Google ve Apple düğmesi sağlayıcının kendi sayfasına gider; dönüş `/giris/google` ve `/giris/apple` sayfasından giriş ekranına gelir, kod adres çubuğundan silinir ve giriş doğrulama kodu adımıyla sürer. Hesap panelde kayıtlı e-postayla eşleşmezse "Giriş tamamlanamadı" der (hesabın varlığı sızmaz). Yerel deneme kimlik sağlayıcısı giriş ekranında yok ("Deneme hesabı seç" kalktı); en altta "Hesabın yok mu? Kayıt ol". Uçlar: `POST /admin/v1/auth/password/login`, ardından `…/password/verify`.
      - Kod adımı zorunludur (AUT-01): şifreden sonra "Doğrulama kodu" görünümü, 6 haneli kod, "Doğrula", "Geri". İlk girişte "Doğrulayıcıyı kur": anahtar dörtlü gruplarla yazılır, "Uygulamada aç" bağlantısı vardır; QR çizimi yok (yeni bağımlılık gerektirir, karar bekliyor).
      - Hatalar: kullanıcı adı ya da şifre hatalı (neden ayırt edilmez); kod yanlışsa aynı adımda yeniden sorulur; giriş süresi dolunca şifre adımına dönülür; çok fazla denemede kaç saniye ya da dakika bekleneceği yazılır.
      - Google ve Apple, panelde anahtarları girilince açılır (ADM-16, G-104, Karar 31); o zamana kadar not gösterir.
      - Telefon (ADM-15, 21.12.2026): `auth/methods` → `phone: true` ise görünüme gider; değilse not gösterir (üretimde SMS sağlayıcısı bağlanana kadar). `#telefon` görünümü: "+90" ve "Cep telefonu" (5 ile başlayan 10 rakam; boşluk, baştaki 0 ya da 90 kabul) → "Kod gönder" → "SMS kodunu yaz" ("Bu numara bir hesaba bağlıysa +90 5** *** ** 12 numarasına kod gönderdik"; numaranın kayıtlı olup olmadığı söylenmez, AUT-02), 6 haneli kod, "Doğrula", "Yeni kod iste", "Numarayı değiştir". Kod doğruysa şifreli girişteki gibi doğrulayıcı kodu adımı (ya da ilk girişte kurulum) gelir; telefon doğrulayıcının yerine geçmez (AUT-01). Altta "Kullanıcı adı ve şifreyle gir".
    - Kayıt ol ve Şifremi unuttum (ADM-14, 21.12.2026): gerçek istekle çalışır. Kayıt: kullanıcı adı, e-posta, ad soyad, şifre (en az 12 karakter) → "E-postanı kontrol et". Şifremi unuttum: kullanıcı adı ya da e-posta → hesap olsun olmasın aynı "E-postanı kontrol et" metni. Kayıt kapalıysa (`auth/methods` → `register:false`) Kayıt ol bağlantısı çizilmez. Alan hataları alanın altında (422 ya da 400 `errors[]`); hız sınırında süre yazılır.
    - `/giris/dogrula` (ADM-14): e-postadaki bağlantı; kod adres çubuğundan hemen silinir, "Hesabı doğrula" düğmesine basılınca tüketilir (e-posta önizleyicileri bağlantıyı açsa da hesap açılmaz). Kayıtta seçilen şifre de sorulur (G-112, 25.12.2026): yanlışsa alanın altında yazar, bağlantı harcanmaz. Sonuç: "Hesabın açıldı" (rolsüz; ilk girişte doğrulayıcı kurulur, rolü yönetici verir) ya da "Bağlantı geçersiz" + Yeniden kayıt ol.
    - `/giris/sifre-yenile` (ADM-14): yeni şifre ve tekrarı (göster/gizle) → "Şifren yenilendi" (açık oturumlar kapanır, doğrulama kodu yine istenir) ya da "Bağlantı geçersiz" + Yeni bağlantı iste. Operatör komutu (`admin-local`; 43-api §10) yine çalışır. Şirket hesabıyla girenler için "Google hesap kurtarma" bağlantısı durur (yeni sekme, `rel="noopener noreferrer"`).
    - Yeniden doğrulama (A-18 ve A-21'deki hassas işlemler): şifreli hesapta sayfadan ayrılmadan açılan pencere, şifre + 6 haneli kod (`POST /admin/v1/auth/password/reauth`); SSO hesabı IdP'ye gider. Rolsüz hesap yeniden doğrulama yapamaz.
    - IdP dönüşü (`/giris/donus`): bekleme, hata ve yeniden doğrulama sonucu aynı çerçevede; tek düğme ("Giriş sayfasına dön" ya da geldiği sayfaya dön).
    - Şirket hesabıyla girişte kimlik IdP'nin imzalı belirtecinden gelir (AUT-01); şifreli formdaki kullanıcı adı IdP'ye gönderilmez.
    - Yerelde Google düğmesi yerine "Deneme hesabı seç" görünür ve yerel deneme IdP'si açılır. IdP sayfası hesap seçicidir: üç deneme hesabı, "MFA ile giriş" ve "MFA olmadan (hata denemesi)". Sayfada betik yoktur; stil CSP'de özetiyle (`style-src 'sha256-…'`) izinlidir.
  - Web: bugün "Giriş yap veya kaydol" tek akış (e-posta → 6 haneli kod). **Sahip kararı (20.12.2026): parolalı klasik giriş** (e-posta + parola, kayıt, e-postayla şifre sıfırlama); ayrı dilim, EKSIKLER G-69.
    - Yeni hesap kapalı betada davet koduyla açılır. Kod baştan "Davet kodum var" ile ya da sunucu isteyince girilir.
    - Web'de Google ile giriş yok; arka ucu olmayan düğme konmadı (U-10 OIDC'si ayrı iş).
- **Sayfa ve görsel eşlemesi:**

| Sayfa | Görsel |
|---|---|
| Panel girişi ve IdP dönüşü | Sisli göl (video ve poster) |
| Web girişi | Sisli göl (video ve poster) |
| Web giriş bağlantısı | Sisli sabahta çayırda çadırlar |
| E-posta izni onayı | Deniz kıyısında çadırlar |
| Abonelikten çıkış | Gece ormanda kamp ateşi |

Ormandaki uçak, sade oturma odası ve sade yemek köşesi fotoğrafları ileride gelecek kayıt, üyelik ve gizlilik sayfaları için ayrıldı. Bu sayfalar yazılınca aynı kalıbı kullanır. Gizlilik ve aydınlatma metni hukuk incelemesini bekliyor **[HUKUK-UZMAN]**; kalıp metin içermez.

#### 2.3 Grup planı

| Kod | Ekran | Amaç | Bileşenler | Form | Düğmeler | Boş ve hata | Uçlar | Rol | Ekran | Backend | Dünya örneği |
|---|---|---|---|---|---|---|---|---|---|---|---|
| U-13 | Planlarım `/planlar` | Bütün planlar | Kart: ad, durum (taslak, oylama, karar, tamamlandı), tarih, katılım, bekleyen eylem | — | "Yeni plan" | Boş: "İlk planını Radar'dan kur" | `GET /v1/trips` | Hesap | Var (25.12.2026) | Var | Partiful etkinlik listesi |
| U-14 | Plan oluştur | Radar planından ya da boş | Ad, tarih aralığı, bölge; Radar'dan geldiyse dolu | Ad, tarih, kişi | "Oluştur ve davet et" | — | `POST /v1/trips` | Hesap | Var (25.12.2026); tarih ve bölge oylamada seçilir | Var | Expedia Trip Planner |
| U-15 | Grup planı `/planlar/[tripId]/…` | Grubun tek ekranı | Üstte durum, sıradaki adım, bekleyen kişi. Sekmeler: Özet, Üyeler, Oylama, Karar, Maliyet, Program, Getirilecekler, Masraf, Hesaplaşma, Ayarlar. AI işlem kaydı Karar sekmesinde (A-09) | Ayarlar: ad, açıklama, durum | "Davet et", "Oylamayı aç", "Kararı kilitle", "Takvime ekle" | Misafirde yalnız izinli sekmeler | `GET/PATCH /v1/trips/{tripId}`, `POST …/status`, `DELETE /v1/trips/{tripId}` (G-01; yalnız organizatör, onay penceresiyle, geri alınamaz), `GET …/calendar.ics` | Organizatör, ortak organizatör, üye, misafir | Var (25.12.2026); Masraf ve Hesaplaşma W-5 | Var | Wanderlog Trip Hub, Lambus |
| U-16 | Davet `/j/[token]` | Hesapsız katılım | Plan adı, tarih ve yer seçenekleri, kim geliyor, paylaşım kartı; ad ve isteğe bağlı e-posta | Ad, e-posta (isteğe bağlı), CAPTCHA (gerekirse) | "Katıl" | Geçersiz ya da iptal: tek tip 404 | `GET /v1/invites/{token}`, `POST /v1/invites/{token}/join`, `GET /og/invites/{inviteId}.{sig}.png` | Herkes | Var (25.12.2026) | Var | Partiful telefonla katılım |
| U-17 | Üyeler | RSVP, rol, kısıtlar, koltuk | Üye listesi (rol, RSVP, araç ve koltuk); kendi kısıtım (çıkış, menzil, bütçe); birleştirme isteği; cihaz bağlama kodu | RSVP (Geliyorum, Belki, Gelmiyorum), koltuk, kısıtlar | "Davet linki", "Rol değiştir", "Çıkar", "Ayrıl", "Birleştir" | Misafir uyarısı: "Başka cihazda devam etmek için e-posta ekle" | `GET …/members`, `PATCH/DELETE …/members/{memberId}`, `PUT …/members/me/rsvp`, `PUT …/members/me/constraints`, `POST …/members/me/device-link-codes`, `POST …/device-links`, `POST …/members/merge`, `POST …/merge-requests/{requestId}/accept`, `POST /v1/me/guest-memberships/claim`, davet uçları | Rol bazlı | Var (25.12.2026) | Var | Partiful ortak organizatör |
| U-18 | Oylama | Tarih ve plan oylaması | Seçenek kartları, üç seviyeli oy, sıralama, son tarih, anonim oy, "Bilgiler değişti" işareti, B planı oylaması (A-08) | Oy, yeni seçenek, son tarih | "Oy ver", "Seçenek ekle", "Kapat" | Oylama yok: "Oylamayı aç" | `POST/GET …/polls`, `PATCH …/polls/{pollId}`, `POST …/options`, `PUT …/votes/me`, `POST …/radar` | Oy: herkes; seçenek: organizatörler (üye ve misafir ayar açıksa); açma ve kapatma: organizatörler | Var (25.12.2026) | Var | Google listeleri emoji oy, Partiful tarih anketi |
| U-19 | Karar | Kazanan, gerekçe, rezervasyon sorumlusu | Karar kartı, karar anı maliyeti, rezervasyon durumu ve son günler (`PUT …/booking`), doğa uyarıları, hava bozulduysa B planı önerisi ve oylaması, geçmiş, karar özeti (AI etiketli, onaylı) | Gerekçe, sorumlu | "Kilitle", "Yeniden aç", "Özeti gönder" | — | `POST …/decision`, `GET …/decisions`, `GET …/backup-plan`, `POST …/backup-poll`, `POST …/decision-summary` | Kilit: organizatörler; okuma ve özet: herkes | Var (25.12.2026) | Var | — |
| U-20 | Maliyet | Kişi başı | Kombinasyon önerileri, ortak ve kişisel kalemler, "Belki" senaryosu, karar anı ile fark | Kalem adı, tutar, kime | "Kalem ekle", "Seç" | — | `GET …/cost-estimate`, `PUT …/allocation`, `POST/PATCH/DELETE …/manual-items` | Okuma herkes; yazma organizatörler | Var (25.12.2026) | Var | — |
| U-21 | Program | Gün gün akış | Gün çizgisi, öğe kartı, gün batımı (A-18), sürüm çakışması uyarısı | Saat, başlık, not | "Ekle", "Taşı" | Boş: "Karardan taslak al" | `GET/POST/PATCH/DELETE …/itinerary-items` | Herkes ekler; başkasınınkini organizatörler siler | Kısmen (25.12.2026; gün batımı yok, "Taşı" yerine gün ve saat düzenlenir) | Var | Wanderlog |
| U-22 | Kim ne getiriyor | Liste | Kategori, üstlenen, kamp şablonu, hava önerisi | Öğe, adet | "Ekle", "Ben getiririm" | Boş: "Şablonu yükle" | `GET/POST/PATCH/DELETE …/checklist-items` | Üye ve misafir | Kısmen (25.12.2026; kategori ve hava önerisi yok) | Var | Lambus ortak bavul |
| U-23 | Masraf | Harcama | Liste, ekleme formu (eşit, paylı, tutar), olası mükerrer uyarısı, değişiklik geçmişi, CSV | Tutar, açıklama, ödeyen, bölüşüm | "Ekle", "Düzenle", "Sil", "CSV" | Boş: "İlk masrafı ekle" | `GET/POST/PATCH/DELETE …/expenses`, `POST …/ledger-exports`, `GET /v1/ledger-exports/{exportToken}` | Herkes ekler; başkasınınkini ve CSV'yi organizatörler | Var (25.12.2026) | Var (birden fazla ödeyen 25.12.2026'da; A-11) | Splitwise, Tricount |
| U-24 | Hesaplaşma | Kim kime | Net durum, en çok N−1 transfer, "Gönderdim, Aldım, Almadım", maskeli IBAN | — | "Gönderdim", "Onayla", "İtiraz", "Geri al", "IBAN'ı göster" | Borç yoksa "Hesap kapalı" | `GET …/settlement`, `POST …/transfers`, `…/mark-sent`, `…/confirm`, `…/dispute`, `…/cancel`, `GET …/members/{memberId}/payout-info` | Üye | Var (25.12.2026) | Var (IBAN bayrağı kapalı) | Tricount uygulamasız hesaplaşma |
| U-24a | Borç bağlantısı `/borc#…` | Uygulamayı kullanmayan üye kendi borcunu görür | Plan adı, net durum, kime ne kadar, kendi transferleri; "para kendi bankanızdan gider" notu | Tutar, not | "Gönderdim", "Aldım", "Almadım", "Geri al" | Geçersiz bağlantı: "Bu bağlantı artık geçerli değil" | `POST /v1/settlement-links/view`, `…/transfers`, `…/transfers/{transferId}/action` | Bağlantıyı alan (giriş yok) | Var (25.12.2026) | Var (25.12.2026) | Tricount |
| U-25 | Bildirimler `/bildirimler` | Uygulama içi bildirim | Liste, okundu işareti, bildirim ayarına bağlantı | — | "Tümünü okundu say" | Boş: "Henüz bildirim yok" | `GET /v1/notifications`, `POST /v1/notifications/read` | Hesap ve misafir | Var (25.12.2026) | Var | — |
| U-30 | AI işlem kaydı (yeni) | AI'nın yaptığı ve önerdiği her şey | Satır: ne, kim istedi, kim onayladı, geri al | — | "Geri al", "AI'yı bu plan için kapat" | Boş: "Bu planda AI kullanılmadı" | `GET /v1/trips/{tripId}/ai-actions`, `POST …/ai-actions/{actionId}/approve`, `POST …/ai-actions/{actionId}/undo`; kapatma `PATCH /v1/trips/{tripId}` (`settings.aiEnabled`) | Plan üyeleri (geri al ve kapat yalnız organizatörler) | Var (25.12.2026); Karar sekmesinde | Var | Rakiplerde yok (en yakın TripIt) |

#### 2.4 Tanıtım ve yasal

| Kod | Ekran | Amaç | Durum | Not |
|---|---|---|---|---|
| U-40 | Nasıl çalışır | Radar ve grup akışı | Var (25.12.2026): `/nasil-calisir` | — |
| U-41 | Bölge sayfaları (Sapanca–Kartepe, İğneada) | SEO ve keşif | Var (25.12.2026): `/bolgeler`, `/bolgeler/[slug]` | `GET /v1/regions`, `GET /v1/places` |
| U-42 | SSS ve iletişim | — | Yok | — |
| U-43 | Aydınlatma, gizlilik, çerez, kullanım koşulları | Yasal zorunluluk | Kısmen (25.12.2026: dört sayfa da var, metinler taslak) | **[HUKUK-UZMAN]** metinleri; aydınlatma sürümü backend'de var (ACC-06) |
| U-44 | Hata sayfaları (404, 500, 503 bakım) | — | Kısmen (404 başlığı, 500 yerine 503; D-03, D-04) | — |
| U-45 | `robots.txt`, `sitemap.xml`, favicon, manifest, OG etiketleri | — | Var (25.12.2026). Arama motorlarına kapalı gelir; açılış panelde Bayraklar → "Arama motorlarına açık site" | — |
| U-46 | İşletme girişi `/isletme/giris` | İşletme sahibinin girişi (Karar 34) | Var (26.12.2026); bayrak kapalıyken 404 | Site girişiyle aynı uçlar |
| U-47 | İşletme paneli `/isletme` | Tesisler ve başvurular; üye olmayana tanıtım | Var (26.12.2026) | `GET /v1/business/places`, `GET /v1/business/claims` |
| U-48 | Başvuru `/isletme/basvuru`, `/isletme/basvuru/[claimId]` | Tesisi seçme ya da ekleme, belge, gönderme, geri çekme, itiraz | Var (26.12.2026) | Kalan 8 `business` ucu |
| U-49 | Tesis özeti `/isletme/{tesis}` | Yayın durumu, sıradaki adım, son öneriler | Var (26.12.2026) | `GET /v1/business/places/{placeId}`, `.../changes` |
| U-50 | Bilgiler, Fotoğraflar, Belgeler | Üç alt sayfa: öneri formu, fotoğraf ve belge yükleme, durum, geri çekme | Var (26.12.2026) | `POST .../changes`, `POST .../photos`, `POST .../documents`, `POST /v1/business/changes/{changeId}/withdraw` |

#### 2.5 Mobile özgü

| Kod | Ekran ya da davranış | Amaç | Backend | Not |
|---|---|---|---|---|
| M-01 | Push izni ve cihaz kaydı | Bildirim | Var (`POST/DELETE /v1/devices`, NOT-03) | İzin, ilk değer anında istenir; açılışta istenmez |
| M-02 | Derin bağlantı: `/j`, `/p`, `/giris/baglanti` | Davetten uygulamaya | Var (adresler) | Universal Links ve App Links ayarı MOB dilimlerinde |
| M-03 | Çevrimdışı plan ve acil kart (A-16) | Sinyalsiz bölge | Kısmen (plan verisi var) | 112 ve en yakın sağlık noktası; OpenFreeMap çevrimdışı karo sınırı **doğrulanacak** |
| M-04 | Cihaz bağlama kodu ile misafir devri | Misafirin telefona geçmesi | Var | — |
| M-05 | Mobil oturum (SES-M) | Yenileme token'ı | Var | — |

### Varsayım
- U-01…U-30 web ve mobilde aynı bilgi mimarisini kullanır. Mobilde sekmeler alt menüye taşınır: Keşfet, Planlar, Bildirimler, Hesap.

### Açık soru
- U-15'te 10 sekme mobilde çok. Seçenekler:
  - (a) Özet, Karar, Maliyet ve Masraf birincil; diğerleri "Daha fazla" altında (öneri);
  - (b) hepsi yatay kaydırmalı sekme.

---

## 3. Yönetim paneli ekranları

Menü, `yonetim-paneli` kuralına göre sabit ve her sayfada aynı. Hiçbir sayfa yalnız bir sekmenin içinde saklanmaz.

### Doğrulanmış
- 92 yönetim işlemi sözleşmede tanımlı (`docs/43-openapi-admin.yaml`). Hiçbiri kodda yok.
- Roller: `ops_editor`, `ops_verifier`, `moderator`, `support`, `admin`.
- Bugün yönetim işleri yalnız komut satırıyla yapılabiliyor (`apps/api/src/cli`):
  - `beta-invite.ts`: beta davet kodu;
  - `place-takedown.ts`: tesis kaldırma;
  - `analytics-report.ts`: analitik raporu;
  - `routing-dataset.ts` ve `routing-smoke.ts`: yol verisi.

### Öneri

| Kod | Menü grubu | Ekran | Bileşenler ve işlemler | Uçlar (sözleşmede) | Rol | Dilim |
|---|---|---|---|---|---|---|
| A-01 | Genel | Genel bakış | Bekleyen dört göz, açık bildirim (SLA), tazelik gecikmesi, süresi yaklaşan belgeler, iş hataları, AI bütçesi, günlük sayaçlar | `GET /admin/v1/overview` (yalnız sayı; 19.12.2026'da sözleşmeye eklendi) | Hepsi (role göre kart) | ADM-S: **yapıldı (19.12.2026)**; kartların bağlantıları ilgili dilime kadar yer tutucu sayfaya gider |
| A-02 | Katalog | Tesis listesi | Arama, süzgeç (bölge, durum, belge durumu, tazelik), sıralama, sayfalama, dışa aktarma | `GET /admin/v1/places`, `GET /admin/v1/catalog/options`, `POST /admin/v1/places` | ops_editor, ops_verifier, moderator, admin (yazma yalnız ops_editor) | ADM-01: **yapıldı (24.12.2026)** |
| A-03 | Katalog | Tesis ayrıntısı | Üstte ad, durum, engel, sıradaki adım. Sekmeler: Genel, Birimler, Aktiviteler, Sezonlar, İletişim, Fiyat gözlemleri, Belge, Medya, Dış bağlantılar, Bildirimler, Revizyonlar, Denetim kaydı. Sağ üstte: Askıya al, Arşivle, Revizyon gönder | `GET/POST/PATCH /admin/v1/places…`, `…/units`, `…/experiences`, `…/seasons`, `…/contact-channels`, `…/price-observations`, `…/license`, `…/media`, `POST …/revisions`, `POST …/suspend`, `POST …/archive` | ops_editor yazar; ops_verifier onaylar | ADM-01, ADM-02: **yapıldı (24.12.2026)**; Dış bağlantılar sekmesi ADM-05, Bildirimler sekmesi ADM-06 ile |
| A-04 | Doğrulama | Dört göz kuyruğu | Revizyon listesi, fark görünümü (önce ve sonra), onay ve red gerekçesi; kendi revizyonunu onaylama engeli | `GET /admin/v1/revisions`, `GET …/{revisionId}`, `POST …/approve`, `…/reject`, `…/withdraw` | ops_verifier (karar), ops_editor (geri çekme), admin (okuma) | ADM-02: **yapıldı (24.12.2026)** |
| A-05 | Doğrulama | Belge doğrulama | Belge türü, numara, kanıt (telefon, web sitesi, yerinde, KTB sorgusu, sahip belgesi), bitiş tarihi, geçmiş | `GET /admin/v1/licenses`, `GET/PUT …/license`, `POST/GET …/license/verifications` | ops_verifier | ADM-02: **yapıldı (24.12.2026)** |
| A-06 | Moderasyon | Bildirim kuyruğu | "Bu bilgi yanlış" bildirimleri ve resmî yazılar tek kuyrukta: önem, konu, kalan süre, durum, ilgilenen. Bekleyen ve Sonuçlanan görünümleri; ayrıntıda bildirim, sonuç, bu bildirimle kaldırılan tesisler ve ekibe giden uyarılar. "Ben bakıyorum", "Başkasına ver", "Sonuçlandır", "Yayından kaldır". Resmî yazı formu ve toplu acil kaldırma ayrı görünüm | `GET/POST /admin/v1/reports`, `GET /admin/v1/reports/assignees`, `GET/PATCH …/{reportId}`, `POST /admin/v1/takedowns/bulk` | Karar, resmî yazı ve kaldırma: moderator, admin. Okuma: ops_verifier | ADM-06: **yapıldı (24.12.2026)**; adresler `#<bildirim>`, `#sonuclanan`, `#resmi-yazi`, `#acil-kaldirma[/<bildirim>]` |
| A-07 | Katalog | Medya | Yükleme, karantina durumu, yeniden kodlama, konum bilgisi silindi mi, izin türü (kendi, yazılı izin, lisanslı) | `GET /admin/v1/media`, `POST /admin/v1/media/uploads`, `PUT …/content`, `…/complete`, `GET/PATCH/DELETE /admin/v1/media/{mediaId}`, `…/download-url` | ops_editor; kanıt ve hak belgesi ops_verifier ve admin | ADM-03: **yapıldı (24.12.2026)** |
| A-08 | Destek | Kullanıcı ve plan destek görünümü | Tam e-postayla hesap arama; maskeli hesap kartı ve planları; adresi gösterme (yalnız admin; gerekçe, kayıt numarası, yeniden doğrulama); maskeli plan ve üyeler; misafir kayıtlarını birleştirme ve silme isteği (yalnız support, yeniden doğrulama). **Yapıldı (25.12.2026)** | `POST /admin/v1/support/users/search`, `GET /admin/v1/support/users/{userId}`, `POST …/unmask`, `GET /admin/v1/support/trips/{tripId}`, `POST …/member-merges`, `POST /admin/v1/support/deletion-requests` | support, admin | ADM-08 |
| A-09 | Katalog | Tazelik panosu | Bölge × bilgi tablosu, geciken ve 14 gün içinde yaklaşan kontroller, son doğrulama, kontrol günü, yenilenmezse ne olacağı; haftalık özet e-postası | `GET /admin/v1/freshness-tasks`, `GET …/summary`, `POST /admin/v1/places/{placeId}/photo-review` | ops_editor, ops_verifier (fotoğraf onayı dahil); admin okur | ADM-04: **yapıldı (24.12.2026)** |
| A-10 | Platform | Bayraklar ve ayarlar | Bayrakların ne yaptığı, durumu, son değişikliği; sonucu yazan onay ve hukuk uyarısı. Arama sonucu sayısı, istek sınırları, en eski mobil sürüm. Değişiklik geçmişi ve eski değere dönüş. **Yapıldı (25.12.2026)** | `GET /admin/v1/flags`, `PUT …/{flagKey}`, `GET /admin/v1/settings`, `PUT …/{settingKey}`, `GET /admin/v1/config-versions`, `POST …/rollback` | admin | ADM-09 |
| A-11 | Platform | Sıralama sürümleri | Etkin ağırlıklar, sürümler, etkin sürümle karşılaştırma, yeni taslak (toplam 100), etkinleştirme ve önceki sürüme dönüş. **Yapıldı (25.12.2026)** | `GET/POST /admin/v1/ranking-versions`, `POST …/activate` | admin | ADM-09 |
| A-12 | Büyüme | Kapalı beta | Davet kodları (kod bir kez görünür, iptal); bekleme listesi (maskeli adres, tek ya da toplu davet, çıkarma, geri alma). **Yapıldı (25.12.2026)** | `GET/POST/DELETE /admin/v1/beta-invites…`, `GET /admin/v1/waitlist`, `POST …/invitations`, `DELETE …/{id}`, `POST …/{id}/restore` | admin | ADM-09 |
| A-13 | Büyüme | Dış bağlantı ve affiliate | Üç sekme. Bağlantılar: tesis, tür, durum ve neden görünmediği, son 30 günün tıklaması (kişisel veri yok). Partnerler: alan adları, takip kodu, açıklama metni, şartların okunduğu gün. Alan adları: onay istekleri (isteyen onaylayamaz) ve izinli liste. Aynı bağlantı listesi A-03'te tesisin sekmesinde | `GET/POST/PATCH /admin/v1/affiliate-partners…`, `GET/POST/PATCH/DELETE /admin/v1/outbound-links…`, `GET /admin/v1/outbound-domains`, `POST …/{domain}/revoke`, `GET/POST /admin/v1/outbound-domain-requests`, `POST …/{requestId}/approve`, `reject`, `withdraw` | Okuma: ops_editor, ops_verifier, admin. Partner: admin. Bağlantı: ops_editor, ops_verifier. Alan adı kararı: ops_verifier, admin | ADM-05: **yapıldı (24.12.2026)** |
| A-14 | Sistem | Sistem durumu, kuyruklar ve zamanlanmış işler | 32 kuyruk, 23 zamanlanmış iş (24.12.2026, `apps/api/src/platform/queues.ts` sayımı): son başarılı çalışma, bekleyen, hata, deneme, süre; yeniden dene, duraklat, sürdür; outbox gecikmesi; API, worker ve AI sağlığı; veritabanı ve Valkey; saklama sekmesi (`platform.retention_run`: adım, etkilenen satır, sonuç; 0057; 19 adım, 0058 çıkma bağlantıları) | **Hazır (23.12.2026):** `GET /admin/v1/system/status`, `job-runs`, `job-commands`, `retention`; `POST /admin/v1/system/queues/{queue}/commands` (yeniden doğrulama + gerekçe). AI servisinin sağlığı yok | admin | ADM-10: **yapıldı (24.12.2026)**; sekmeler Kuyruklar, İş geçmişi, Komutlar, Saklama (adresleri `#kuyruklar/<kuyruk>` biçiminde kalıcı) |
| A-15 | Sistem | AI yönetimi | Beş sekme: Durum (engeller, servis, model, devre kesici, sürümler, eval), Kullanım (gün, amaç, ret ve hata nedenleri), Çağrılar (metinsiz kayıt, CSV), Bütçe (sınırlar, doluluk, geçmiş), Fiyatlar | `/admin/v1/ai/*` (8 işlem) | admin | **Yapıldı: ADM-11 (25.12.2026)** |
| A-16 | Sistem | Entegrasyonlar ve güvenlik olayları | **Giriş yolları (ADM-16, 21.12.2026; Karar 33):** Google, Apple ve Telefon (SMS) kartları. Her kartta durum ("Girişte açık", "Hazır · kapalı", "Eksik"), sağlayıcıda nereye gidileceğini anlatan kısa not, sağlayıcıya yazılacak dönüş adresi ve (Apple) alan adı ile "Kopyala", alanlar ve maskeli gizli alanlar ("Kayıtlı · ••••abcd"; boş bırakılırsa kayıtlı anahtar kalır), Apple anahtarı .p8 dosyası seçilerek, "Giriş ekranında aç" anahtarı, "Kaydet", onaylı "Bağlantıyı kaldır"; SMS kartında sağlayıcı seçimi (Netgsm ya da İleti Merkezi) ve "Deneme SMS'i gönder" (yöneticinin kendi numarasına). Yazmalar yeniden doğrulama ister; çakışmada sayfa yenilenir. Genel bakış'ın en üstünde yöneticiye "Giriş yolları" kartı (üç yolun durumu, "Anahtarları gir"). **Bağlantılar (ADM-12, 25.12.2026):** hava, yol süresi, ürün sağlayıcısı, e-posta, SMS, push, İYS, CAPTCHA ve sitenin, panelin giriş sağlayıcıları; her birinde çalışıyor, hata veriyor, durduruldu, henüz kullanılmadı, kapalı ya da bilinmiyor; gerçek mi deneme mi, son başarı, son hata, süreç başına devre kesici. Anahtar gösterilmez. **Güvenlik olayları (ADM-12):** IBAN, maske açma, başarısız giriş ve hız sınırı özetleri, gün grafiği, süzgeçli liste, tek olay ve ilişkili olaylar | `GET`, `PUT`, `DELETE /admin/v1/integrations/login-providers[/{provider}]`, `POST …/sms/test`; `GET /admin/v1/integrations/status`; `GET /admin/v1/security-events[/summary, /{id}]` | admin | **Yapıldı: ADM-16 (21.12.2026), ADM-12 (25.12.2026)** |
| A-17 | Denetim | Denetim kaydı | Kim, ne, önce ve sonra, iz kimliği. Admin: "Tüm kayıt" ve "Kendi kaydım" sekmeleri; süzgeç (son 24 saat, 7 gün, 31 gün; kişi; eylem öneki; nesne türü ve kimliği; istek kimliği); "Daha eski kayıtlar" (imleç); ayrıntı çekmecesi (o anki roller, maskeli IP, gerekçe, önce ve sonra JSON); CSV. Admin sorgusu ve ayrıntı görüntüleme de kayda yazılır. Diğer roller yalnız kendi kaydını görür (sekme ve kişi süzgeci yok) | `GET /admin/v1/audit-logs`, `GET …/{auditLogId}`, `GET /admin/v1/me/audit-logs` (Karar 17; 20.12.2026'da sözleşmeye eklendi) | admin; kendi kaydını herkes | ADM-07: **yapıldı (20.12.2026)** |
| A-18 | Yöneticiler | Yöneticiler ve rol değişikliği | Sekmeler: Yöneticiler (durum süzgeci, arama, sıralama, sayfalama, CSV; satır menüsü ve ayrıntı çekmecesi: rol ver, rol al, devre dışı bırak) ve Rol talepleri (bekleyen sayısı; hedef, rol ve işlem, gerekçe, isteyen, geçerlilik, karar veren, durum). Onay ve ret (not ≤ 500) yalnız isteyen ve hedef dışındaki admine görünür; onay ve devre dışı bırakma yeniden doğrulama ister (kart: "Yeniden doğrulama geçerli: …"). Kendi rolü, son admin ve admin rolündeki kişiyi doğrudan kapatma engelli. Karar notu listede ve talep ayrıntısında (G-44, 24.12.2026) | `GET /admin/v1/admin-users`, `GET …/{adminUserId}`, `POST …/deactivate`, `POST/GET /admin/v1/role-change-requests`, `…/approve`, `…/reject` | admin | ADM-07: **yapıldı (20.12.2026)** |
| A-19 | Sistem | Gönderimler | E-posta kutusu (outbox), push gönderimi, günlük özet, İYS aktarımı; durum, deneme, hata (alıcı maskeli); pazarlama iletisinde çıkma bağlantısı var mı, bastırılan ileti ve nedeni (`unsubscribe_missing`, izin yok); adrese göre son pazarlama kararı ve kaynağı (hesap, bekleme listesi, bağlantıyla ret; token gösterilmez, 0058) | **Hazır (23 ve 25.12.2026):** `GET /admin/v1/deliveries/summary`, `emails`, `sms`, `iys`, `push`; `POST …/iys/{consentId}/commands` (yeniden dene, iki yöneticiyle geçersiz say), `POST …/marketing-decision` | admin | ADM-10: **yapıldı (24.12.2026)**; telefon bildirimi listesi, takılan İYS kararı ve adrese göre izin **25.12.2026'da** (0087) |
| A-20 | Raporlar | Analitik, talep haritası ve tesis soruları | PLT-01 sayaçları, haftalık kararlaşan plan, boş sonuç veren ve bölge dışı aramalar (A-20), kayıtlı arama sayısı, sorulup bilgisi olmayan konular | **Hazır (23 ve 25.12.2026):** `GET /admin/v1/analytics/summary`, `demand`, `place-questions` | admin | ADM-10: **yapıldı (24.12.2026)**; tesis soruları **yapıldı (25.12.2026)** |
| A-21 | Hesap | Hesabım | Oturum, MFA, yeniden doğrulama (SSO hesabında IdP, şifreli hesapta şifre + kod penceresi), çıkış; **bağlı hesaplar (ADM-16):** bağlı Google ve Apple kimlikleri (maskeli adres, bağlanma tarihi), "Bağı kaldır" onay penceresi ve yeniden doğrulama ister; rolsüz hesap kaldıramaz | `GET /admin/v1/me`, `POST /admin/v1/auth/…`, `DELETE /admin/v1/me/identities/{provider}` | Hepsi | ADM-S: **yapıldı (19.12.2026)**; şifreli hesap ve bağlı hesaplar: 21.12.2026 |
| A-22 | Katalog | Aday tesisler | Üstte kaynak kartı (yüklü yer sayısı, sürüm, lisans). Üç sekme. Adaylar: ad, bölge, tür, güven, durum; çekmecede telefon, site, konum, kural, kaynak; "Taslağa dönüştür", "Ayrı tesis", "Reddet", "Geri al". Kurallar: bölge, tür kodları, süzgeçler, sıklık, açık ya da kapalı, "Şimdi çalıştır". Çalışmalar: başlatan, sonuç, sayılar | `GET /admin/v1/import-sources…`, `GET/POST/PATCH/DELETE /admin/v1/import-rules…`, `POST …/run`, `GET /admin/v1/import-runs`, `GET /admin/v1/place-candidates…`, `POST …/reject`, `restore`; dönüştürme `POST /admin/v1/places` | Okuma: ops_editor, ops_verifier, admin. Kural: ops_editor, admin. Aday kararı: ops_editor | ADM-17: **yapıldı (24.12.2026)** |
| A-23 | Büyüme | Sağlayıcılar | Beş sekme. Bağlantı: durum kartı (çalışıyor, bekliyor, hata), kurulumda kalan adımlar, partner, ortam, API anahtarı, günlük sınır, saklama süresi, hak kaydı, açma kapama, "Bağlantıyı dene". Ürün bul: tesis, yer ve aranan; sonuçta fiyat, puan, süre; çekmecede "Tesise bağla". Bağlı ürünler: satış durumu, sitedeki durumu, tıklama, satıldı bildirimi; "Fiyata bak", "Tesisten kaldır". Satış bildirimleri. Çağrı kaydı | `GET /admin/v1/providers`, `PATCH …/{providerCode}`, `GET …/destinations`, `POST …/requests`, `GET /admin/v1/provider-requests/{requestId}`, `GET/POST /admin/v1/provider-products`, `GET /admin/v1/provider-calls`, `provider-bookings` | Okuma, arama ve fiyat: ops_editor, ops_verifier, admin. Bağlama ve kaldırma: ops_editor, ops_verifier. Ayar ve anahtar: admin (yeniden doğrulama) | ADM-18: **yapıldı (24.12.2026)**; gerçek hesap bekleniyor |
| A-24 | Katalog | Tatil takvimi | Resmî tatiller, dinî bayramlar, idari izinler (yıl, tür, durum süzgeci, arama, sıralama, CSV); ekleme, düzeltme, iptal ve yeniden açma; dinî bayramı girilmemiş yıl uyarısı; hesaplanan uzun hafta sonları (süre, izin günü, yarım gün) | `GET/POST /admin/v1/holidays`, `PATCH …/{holidayId}` | Yazma: ops_editor, admin. Okuma: ops_verifier de | S3 (G-13): **yapıldı (25.12.2026)** |
| A-25 | Katalog | Doğa uyarıları | Orman yasağı, yangın riski, korunan alan, kapalı yol, deprem (tür, seviye, durum süzgeci, arama, sıralama, CSV); ekleme, düzeltme, kaldırma ve yeniden açma; etkilenen tesis sayısı; otomatik deprem salt okunur, yalnız kaldırılır | `GET/POST /admin/v1/nature-alerts`, `PATCH …/{natureAlertId}` | Yazma: ops_editor, admin. Okuma: ops_verifier de | S4 (G-15): **yapıldı (25.12.2026)** |
| A-26 | Doğrulama | İşletmeler | Başvurular: durum ve tesis süzgeci, sıralama, CSV; ayrıntıda başvuran, belgeler, kanıt listesi, telefonla doğrulama, geçmiş; onay (iki bağımsız kanıt, yeniden doğrulama), bilgi isteme, nedenli ret. Öneriler: tür ve durum süzgeci; bugünkü ve önerilen değer yan yana, alan alan kabul; fotoğraf ve belge kararı. Tesis üyeleri: rol, katılma ve bitiş; yalnız yönetici çıkarır | **Hazır (26.12.2026):** `/isletmeler`; bayrak `business.enabled` kapalıyken de açılır |

**Panel kabuğu (ADM-S, 19.12.2026; ADM-07, 20.12.2026):** menüde 20 öğenin hepsi var ve her biri gerçek bir sayfa açar. A-01, A-16 (giriş yolları), A-17, A-18 ve A-21 çalışır; diğer 15 sayfa ekran kodunu, dilimini ve sözleşmedeki gereken rolleri gösterir. Menü rolleri sözleşmenin `x-admin-roles` değerinden gelir (`apps/admin/lib/nav.test.ts`). Giriş ekranları: `/giris` ve `/giris/donus` (yeniden doğrulama hatası ayrı ekran); ikisi de fotoğraflı sayfa kalıbını ve sisli göl videosunu kullanır. Giriş klasik görünümde: "Giriş yap" ve "Kayıt ol" sekmeleri, "Şifremi unuttum" (Google hesap kurtarma); iş e-postası (`login_hint`) ya da "Google ile devam et" (20.12.2026, §2.2). Uç ↔ ekran sayıları: [ADMIN_KAPSAMI.md](ADMIN_KAPSAMI.md).

**Dışarıda kalan alanlar (bilinçli karar gerekir):**
- Kullanıcı tarafı veri dışa aktarma talepleri ve hesap silme kuyruğu: A-08'e eklenebilir.
- Site içeriği (SSS, duyuru): yok.
- Yedek ve geri yükleme: yalnız komut satırı.
- Şablon yönetimi (e-posta şablonları): kodda sürümlü (`login_code@2` gibi).

### Varsayım
- ~~A-16'nın kalanı için yeni yönetim uçları gerekiyor.~~ Yapıldı (ADM-12, 25.12.2026); A-14, A-15, A-19 ve A-20 daha önce bitmişti. `yonetim-paneli` kuralındaki "arka planda ne varsa panelde görünür" şartının bilinen açığı kalmadı.

### Açık soru
- ~~ADM-10/11/12 dilimlerinin sırası~~ **Karar verildi (18.12.2026):** ADM-10, ADM-07'den hemen sonra (yazma işlemleri denetim kaydı ister); ADM-11 ve ADM-12 admin dilimlerinin sonunda. Ayrıntı: [docs/53-uygulama-plani.md](docs/53-uygulama-plani.md) §3.

---

## 4. Yönetim ↔ kullanıcı veri bağları

### Doğrulanmış (backend akışı) ve Öneri (ekran)

| Yönetimde yapılan | Kullanıcıda görünen yer | Yol | Gecikme ve dikkat |
|---|---|---|---|
| Tesis revizyonu onaylandı (A-04) | U-06, U-07, U-03 | Yayın görünümü | Web önbelleği 300 sn; tarihlerin 7 gün eski görünmesi (Y-01) web önbelleğinden. Yayın anında yeniden doğrulama gerekir |
| Belge süresi doldu (otomatik) | U-07'de tesis kalkar; U-15'te "Tesis artık listelenmiyor" | `catalog/license-expiry` → `trips/place-listing` | Organizatöre bildirim (var) |
| Tesis askıya alındı ya da kaldırıldı (A-03, A-06) | Aynı | `place-takedown` ve `trips/place-listing` | Aynı |
| Fiyat gözlemi eklendi (A-03) | U-07 fiyat ve tarihi; U-20 maliyet tahmini | Katalog | "Bilgiler değişti" işareti (GRP-07) |
| İletişim kanalı eklendi (A-03) | U-07 düğmeleri, `/r` yönlendirmesi | `outbound` | İmzalı yönlendirme (var) |
| Bildirim kararı (A-06) | Bildirimi yapan kullanıcıya sonuç | `report.closed` olayı → `notify-fanout` (24.12.2026, 0078) | Uygulama içi bildirim (`report_closed`); e-posta ve push yok. Karar notu kişiye gitmez |
| Bayrak değişti (A-10) | AI cümle kutusu, anlatım, IBAN sekmesi | `ai.enabled`, `ai.narration.enabled`, `ai.summary.enabled`, IBAN bayrağı | API değeri en geç 30 saniyede okur (0079, 25.12.2026) |
| Sıralama sürümü etkinleşti (A-11) | U-03 sırası, "Nasıl sıralıyoruz?" | `GET /v1/radar/ranking` | Sürüm numarası ekranda görünür |
| Beta daveti (A-12) | U-10 davet kodu alanı | `identity` | Bekleme listesinden davet edilen kişiye kod e-postayla gider; davet zorunluluğu kapalıysa kod alanı aranmaz |
| AI bütçesi doldu (A-15) | AI kutuları gizlenir; elle akış sürer (AI-03) | Bütçe defteri | Kullanıcıya "AI şu an kullanılamıyor"; yöneticiye %80'de ve dolunca A-01 kartında ve bildirim zilinde uyarı (25.12.2026) |
| Destek maskesi açıldı (A-08) | Kullanıcı görmez | Denetim kaydı (25.12.2026) | **[HUKUK-UZMAN]** kullanıcıya bildirilmeli mi (G-120) |
| Kullanıcı "Bu bilgi yanlış" dedi (U-08) | A-06 kuyruğu (24.12.2026) | `POST /v1/places/{placeId}/reports` | Her bildirim 24 saat içinde sonuçlanır; belge sorunu gelince ekibe hemen e-posta gider |
| Kullanıcı hesap silme istedi (U-26) | A-08 hesap kartında silinme tarihi (25.12.2026) | `identity/account-purge` | 14 gün geri alma |
| Destek silme isteğini işledi (A-08) | Kişinin oturumları kapanır, e-posta gelir | `notifications/account-deletion-notice`, ardından `account-purge` | 14 gün geri alma |
| Radar araması boş döndü | A-20 talep haritası | `radar/retention` öncesi toplam | Kişisel veri yok, yalnız hücre ve his |

### Varsayım
- Yok.

### Açık soru
- Bildirimi yapan kullanıcıya sonuç bildirimi istenir mi? Öneri: evet, kısa ve kişisel veri içermeyen bir bildirim.

---

## 5. Mevcut belgelerle çelişki ve tekrar

### Doğrulanmış

| Konu | Mevcut belge | Bu plan | Öneri |
|---|---|---|---|
| Web dilimleri | docs/53 W-1…W-9 | U-kodları W-dilimlerine bağlanıyor (eşleme: [EKSIKLER_VE_GELISTIRME_PLANI.md](EKSIKLER_VE_GELISTIRME_PLANI.md)) | Çelişki yok |
| Admin dilimleri | docs/53 ADM-S…ADM-09 | ADM-10/11/12 yeni | Sahip onayı |
| Denetim Ek A (27 ekran) | UYGULAMA_DENETIM_RAPORU | Bu belge ayrıntılandırıyor | Tekrar değil, genişletme |
| 12 kişilik İğneada yolculuğu | docs/31 | U-13…U-24 akışı onunla uyumlu | — |
| `DELETE /v1/trips/{tripId}`, `PATCH /v1/me`, `POST /v1/waitlist` | Kodda (BE-A G-01, 18.12.2026) | U-15, U-26, U-12 bunlara dayanıyor | Ekranlar W-* dilimlerinde; panel bekleme listesi A-12 yapıldı (ADM-09, 25.12.2026) |
| `POST /v1/waitlist/marketing-confirmation` | Kodda (0056, 18.12.2026) | U-12a (web'de var) | Panel A-12 listesinde pazarlama durumu sütunu: istemedi / onayı bekleniyor / verdi / geri aldı (yapıldı, 25.12.2026) |
| AI işlem kaydı ve kapatma anahtarları | Kodda (BE-A G-02, 18.12.2026) | U-30, U-26 (Tercihler ve AI), U-14 (plan ayarları) bunlara dayanıyor | Ekran bitti (W-4, 25.12.2026); maliyetli görünüm yönetimde A-15 (ADM dilimi, uç yok) |

### Varsayım, Öneri, Açık soru
- Yukarıda.
