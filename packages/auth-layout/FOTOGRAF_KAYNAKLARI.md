# Görsel kaynakları (fotoğraflı giriş kalıbı)

Bu paketteki fotoğrafların ve videonun hepsi Pexels'ten, Pexels Lisansı ile alındı (sahip seçti, 20 ve 21.12.2026). Teknik bilgiler (alt metin, kırpma odağı, dosyalar) [src/catalog.ts](src/catalog.ts) içinde; bu liste ile katalog aynı kalır ve `test/catalog.test.ts` bunu denetler.

Sayfada fotoğrafçı satırı yok (sahip kararı, 20.12.2026). Pexels Lisansı atıf istemez; kaynak bu listede tutulur.

## Liste

Tarih: 20.12.2026; panel sütunu ve `kapida-bavul` satırı 21.12.2026; web girişi ve hizmet sözleşmesi 23.12.2026.

- Fotoğrafları sahip Pexels'ten indirdi (dosya adları `pexels-<fotoğrafçı>-<kimlik>.jpg`). Her dosya, adındaki kimlikle Pexels sayfasına eşlendi ve görselle karşılaştırıldı.
- Videoyu sahibin onayıyla biz indirdik (Pexels'in 1080×1920 dosyası).
- 21.12.2026: sahip üç fotoğraf iletti ("bunları kullan"). Panelin giriş sayfalarında artık yalnız bu üçü görünür, her sayfada biri:
  - `kapida-bavul` (yeni): sahibin daha önce indirdiği dosyayla aynı görsel (iki dosya piksel piksel karşılaştırıldı); Pexels sayfası 21.12.2026'da açıldı, fotoğrafçı ve boyut (2764×4146) tutuyor.
  - `sade-yemek-odasi` ve `sade-masa`: katalogda zaten vardı; QR kod, marka ve neon yazı bulanık olan sürümler kullanılıyor.

| Dosya adı | Konu | Fotoğrafçı | Pexels sayfası | Kullanıldığı sayfa |
|---|---|---|---|---|
| kapida-bavul | Kapıdan bavulla giren iki kişi | cottonbro studio | https://www.pexels.com/photo/two-women-inside-the-house-7128343/ | Panel girişi (/giris); panel giriş dönüşü (/giris/donus); web girişi (/giris), ilk sırada |
| sade-yemek-odasi | Sade yemek köşesi | Juan Tapias | https://www.pexels.com/photo/modern-minimalist-dining-room-with-wooden-accents-29559667/ | Panel kayıt (/giris#kayit); panel hizmet sözleşmesi (/giris#kosullar); web girişi (/giris) |
| sade-masa | Ahşap yemek masası, yakın çekim | Juan Tapias | https://www.pexels.com/photo/elegant-scandinavian-dining-room-interior-design-29559675/ | Panel şifremi unuttum (/giris#sifremi-unuttum); panel gizlilik (/giris#gizlilik); web girişi (/giris) |
| sisli-gol | Sisli göl (videonun ilk karesi, poster) | Ksenya Loboda | https://www.pexels.com/video/serene-morning-fog-over-calm-lake-waters-29007218/ | Web hizmet sözleşmesi (/kosullar) |
| gece-orman-kampi | Gece ormanda kamp ateşi | Diego Santiago | https://www.pexels.com/photo/people-camping-in-forest-4063476/ | Web abonelikten çıkış (/eposta/cik) |
| sade-oturma-odasi | Sade oturma odası | Andrea Davis | https://www.pexels.com/photo/brown-wooden-table-near-brown-couch-12931939/ | Web gizlilik (/gizlilik) |
| palmiye-ucak | Palmiyelerin üstünden geçen uçak | Javon Swaby | https://www.pexels.com/photo/low-angle-view-of-plane-passing-above-coconut-trees-2805672/ | Web giriş bağlantısı (/giris/baglanti) |
| sahilde-ucak | Alacakaranlıkta sahil ve alçalan uçak | Lucas Allmann | https://www.pexels.com/photo/grayscale-photography-of-woman-on-seashore-612875/ | Web e-posta izni onayı (/bekleme/onay) |
| sisli-kamp-sabahi | Sisli sabah, çayırda çadırlar | Евгения Егорова | https://www.pexels.com/photo/a-camp-site-beside-a-mountain-with-green-trees-8985295/ | Şu an hiçbir sayfada değil (site için ayrılmış) |
| kiyi-kampi | Deniz kıyısında çadırlar | Petra G | https://www.pexels.com/photo/people-camping-on-sea-coast-12921226/ | Şu an hiçbir sayfada değil (site için ayrılmış) |
| ormanda-ucak | Ormanın ortasında uçak gövdesi | Mohan Reddy | https://www.pexels.com/photo/airplane-among-green-trees-of-forest-4165992/ | Şu an hiçbir sayfada değil (site için ayrılmış) |

### Video

Kaynak: `sisli-gol` satırındaki Pexels sayfası. Kaynak dosya 21,6 saniye, 1080×1920, 30 kare/sn.

- 12 saniyelik kesintisiz bir döngüye kısaltıldı. Son 1,5 saniye başa bindirildi; ses ve meta veri silindi.
- Dosyalar:
  - `sisli-gol-v1.webm`: AV1, yaklaşık 1,3 MB.
  - `sisli-gol-v1.mp4`: H.264, yaklaşık 2,0 MB; WebM oynatamayan tarayıcılar için.
- Ad sürümlüdür (-v1). İçerik değişirse ad da değişir; böylece tarayıcı önbelleği bir yıl tutulabilir.
- Videoyu yalnız geniş ekran (en az 1024 px) oynatır, o da hareket azaltma ve veri tasarrufu kapalıyken. Dar ekranda yalnız `sisli-gol` poster karesi görünür.
- Durdurma düğmesi var (WCAG 2.2.2).

### Fotoğraf dosyaları

Her fotoğraftan dört dosya var:

- AVIF, uzun kenar 960 ve 1600 px.
- WebP ve JPG, uzun kenar 1280 px; eski tarayıcılar için yedek.

Toplam yaklaşık 3,3 MB (bütçe 3,5 MB; 21.12.2026'da `kapida-bavul` eklenince 3 MB'tan çıkarıldı, dosya başına sınır 320 KB aynı). Dosyalarda EXIF ve konum meta verisi yok; yeniden kodlarken silindi.

### Görsellerde yapılan değişiklik

`sade-yemek-odasi` fotoğrafında üç yer bulanıklaştırıldı:

- masadaki QR kodlu kart;
- raftaki hoparlörün marka yazısı;
- aynadaki neon yazı.

`sade-masa` fotoğrafında iki yer bulanıklaştırıldı:

- masadaki QR kodlu kart;
- aynadaki neon yazı.

`kapida-bavul` fotoğrafında değişiklik yapılmadı; okunabilir marka, plaka ya da QR kod yok (gözle kontrol, 21.12.2026).

Sahibin 21.12.2026'da ilettiği iki iç mekân dosyasında QR kod okunabilir durumdaydı; o dosyalar depoya girmedi, katalogdaki bulanık sürümler kullanıldı.

Pexels Lisansı değiştirmeye izin verir.

## Doğrulanmış

- Pexels Lisansı, Pexels'teki bütün fotoğraf ve videoları ücretsiz kullanmaya izin verir (https://www.pexels.com/license/, erişim 20.12.2026):
  - atıf zorunlu değil;
  - değiştirmeye izin var.
- Pexels Lisansında yasak olanlar (aynı sayfa):
  - değiştirilmemiş kopyayı satmak;
  - kişi ya da markanın onayı varmış gibi göstermek;
  - görselleri stok ya da duvar kâğıdı platformunda yeniden dağıtmak;
  - görseli ticari markada kullanmak;
  - tanınabilir kişiyi kötü ya da rahatsız edici biçimde göstermek.
- On kaynak sayfası açıldı; fotoğrafçı adı ve konu tablodakiyle aynı (erişim 20.12.2026). `kapida-bavul` sayfası 21.12.2026'da açıldı: fotoğrafçı "cottonbro studio", lisans "Free", boyut 2764×4146.
- `kapida-bavul`: iki kişi görünüyor; biri arkası dönük, diğerinin yüzü kısmen seçiliyor (başı öne eğik, gözlüklü). Sahip bu fotoğrafı özellikle istedi ("iki kadın vardı", 20.12.2026; "bunları kullan", "sana attıklarımı kullan", 21.12.2026). "Yalnız yüz içermeyenler" kararının bu fotoğraf için istisnasıdır (EKSIKLER §5 karar 22).
- Gözle kontrol (20.12.2026): diğer görsellerde tanınabilir yüz yok.
  - `gece-orman-kampi`: ateşin çevresindeki kişiler karanlıkta, yüzleri seçilmiyor.
  - `kiyi-kampi`: kişiler çok küçük.
  - `sade-yemek-odasi` ve `sade-masa`: okunabilir marka, QR kod ve neon yazı yukarıda yazıldığı gibi bulanık.
  - `sahilde-ucak`: kişi arkası dönük ve uzakta, karanlık bir siluet; yüzü görünmüyor.
- Sahibin 20.12.2026'da gönderdiği, yüzün açıkça göründüğü iki fotoğraftan biri (`kapida-bavul`) sahibin 21.12.2026'daki isteğiyle kataloğa alındı; diğeri (dizüstü bilgisayarlı kişi, yüz yakından görünüyor) alınmadı.

## Varsayım

- Fotoğrafın çekildiği yer bilinmiyor; Pexels sayfaları konum vermiyor. Görseller pilot bölgeleri değil, genel doğa ve konaklama havasını anlatıyor.
- Giriş sayfasında görsel kullanmak lisansın yasakladığı "yeniden dağıtma" sayılmaz. Görseller sayfa süsü olarak kullanılıyor, indirilebilir arşiv olarak sunulmuyor.

## Öneri

- Pilot bölgelerden (Sapanca–Kartepe, İğneada) kendi çekimimiz ya da izinli tesis fotoğrafları gelince bunlar değiştirilsin. Kendi görselimiz markayı daha iyi anlatır.
- Yeni görsel eklerken aynı akış izlenir:
  1. Lisans kontrol edilir. Canva Pro ya da Unsplash+ gibi ücretli içerik tek başına kullanılmaz.
  2. Görselde tanınabilir yüz, logo, plaka ve QR kod olmamalı; varsa bulanıklaştırılır. Yüz için istisnayı yalnız sahip verir ve karar kaydına yazılır (karar 22).
  3. Sahibe dosya adı, kaynak ve boyut gösterilir, onayı alınır.
  4. İndirilir, meta veri silinerek yeniden kodlanır.
  5. Kataloğa ve bu listeye eklenir.

## Açık soru

- Pexels Lisansı model ve mülk izni (release) sağlamaz. Bu yüzden iki kullanım ayrıca değerlendirilmeli **[HUKUK-UZMAN]**:
  - iç mekân fotoğrafları ve ormandaki uçak gövdesi gibi tanınabilir özel mülk görünen görsellerin reklam ya da pazarlama malzemesinde kullanılması;
  - kişi görünen kamp fotoğraflarının aynı amaçla kullanılması;
  - `kapida-bavul`: yüzü kısmen seçilen kişinin model izni yok; fotoğrafın üstünde ürünü anlatan yazı duruyor. Pexels Lisansı "kişinin onayı varmış gibi göstermeyi" yasaklar; giriş sayfasındaki bu kullanımın (23.12.2026'dan beri herkese açık olacak sitede de) sınırda olup olmadığı yayından önce değerlendirilmeli.

  Giriş sayfasındaki dekoratif kullanım için şu an engel görülmedi.
