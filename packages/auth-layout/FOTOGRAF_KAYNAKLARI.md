# Fotoğraf kaynakları (fotoğraflı giriş kalıbı)

Bu paketteki fotoğrafların hepsi Unsplash'ten, ücretsiz Unsplash Lisansı ile alındı. Unsplash+ fotoğrafı yok. Teknik bilgiler (alt metin, kırpma odağı, dosyalar) [src/catalog.ts](src/catalog.ts) içinde; bu liste ile katalog aynı kalır ve `test/catalog.test.ts` bunu denetler.

## Liste

İndirme tarihi: 20.12.2026. Dosyalar images.unsplash.com'dan JPG olarak indirildi (uzun kenar en fazla 2000 px), sonra yeniden kodlandı. Konum sütunu, Unsplash sayfasında yazanın aynısı; sayfada konum yoksa "yazmıyor".

| Dosya adı | Konu | Fotoğrafçı | Unsplash sayfası | Konum (Unsplash'ta) | Kullanıldığı sayfa |
|---|---|---|---|---|---|
| sapanca-gol-iskele | Göl kıyısı | Süleyman Can Sezgi | https://unsplash.com/photos/Gz1kQFYR-3o | Sapanca, Sakarya, Turkey | Yönetim paneli girişi (/giris, /giris/donus) |
| igneada-kiyi-kanolar | İğneada | İrem Seçkiner | https://unsplash.com/photos/VrHmhu6roHQ | Igneada, İğneada/Demirköy/Kırklareli, Türkiye | Web girişi (/giris, /giris/baglanti) |
| ahsap-bungalov-orman | Ahşap bungalov | Mert Ceyhan | https://unsplash.com/photos/J18StJiiqKA | yazmıyor | Web e-posta izni onayı (/bekleme/onay) |
| ayvalik-aksamustu-cadir | Akşamüstü çadır | Mert Kahveci | https://unsplash.com/photos/odSB8nDwspo | Ayvalık, Balıkesir, Türkiye | Web abonelikten çıkış (/eposta/cik) |
| kartepe-sisli-orman | Sapanca–Kartepe | Mert Kahveci | https://unsplash.com/photos/T0pZAok5wQM | Kartepe, Kocaeli, Türkiye | Henüz yok (kayıt, üyelik, gizlilik sayfaları için) |
| sapanca-orman-isik | Orman (longoz yerine) | Ezgi Kaya | https://unsplash.com/photos/GKRzuhky0_w | Sapanca, Sapanca, Turkey | Henüz yok (kayıt, üyelik, gizlilik sayfaları için) |

Her fotoğraftan dört dosya var:

- AVIF, uzun kenar 960 ve 1600 px.
- WebP ve JPG, uzun kenar 1280 px; eski tarayıcılar için yedek.

Toplam yaklaşık 2,5 MB. Dosyalarda EXIF ve konum meta verisi yok; yeniden kodlarken silindi.

Sayfada kaynak satırı: "Fotoğraf: <fotoğrafçı> · Unsplash". Fotoğrafçı adı Unsplash sayfasına, "Unsplash" lisans sayfasına bağlanır.

## Doğrulanmış

- Unsplash Lisansı fotoğrafları ticari ve ticari olmayan işlerde ücretsiz kullanmaya izin verir. İzin gerekmez; atıf zorunlu değil ama beklenir. Değiştirilmeden satmak ve Unsplash'e benzer ya da rakip bir hizmet kurmak için toplamak yasak. https://unsplash.com/license (erişim 20.12.2026)
- Altı fotoğrafın sayfasında "Free to use under the Unsplash License" yazıyor; hiçbiri Unsplash+ değil. Kontrol: yukarıdaki sayfalar ve her sayfanın schema.org verisindeki `license: https://unsplash.com/license` alanı (erişim 20.12.2026).
- Fotoğraflarda tanınabilir yüz ya da marka logosu yok (gözle kontrol, 20.12.2026).
  - sapanca-gol-iskele: arkada uzakta tanınamayacak küçük bir kişi ve bir araç var.
  - igneada-kiyi-kanolar: kanonun gövdesinde elle boyanmış küçük bir numara var; marka logosu değil.

## Varsayım

- Fotoğrafın gerçekten o konumda çekildiği doğrulanamadı. Yalnız Unsplash sayfasında yazanı aktardık.
- Giriş sayfasında fotoğraf kullanmak "benzer ya da rakip hizmet için toplama" sayılmaz; fotoğraflar sayfa süsü olarak kullanılıyor, arşiv olarak sunulmuyor.

## Öneri

- Pilot bölgelerde (Sapanca–Kartepe, İğneada) kendi çekimimiz ya da izinli tesis fotoğrafları gelince bunlar değiştirilsin. Kendi fotoğrafımız markayı daha iyi anlatır.
- Yeni fotoğraf eklerken aynı akış izlenir:
  1. Ücretsiz Unsplash Lisansı kontrol edilir; Unsplash+ alınmaz.
  2. Yüz, logo ve plaka olmamalı.
  3. Sahibe dosya adı, kaynak ve boyut gösterilir, onayı alınır.
  4. İndirilir, meta veri silinerek yeniden kodlanır.
  5. Kataloğa ve bu listeye eklenir.

## Açık soru

- Unsplash Lisansı model ve mülk izni (release) sağlamaz. Ahşap ev ve iskele gibi tanınabilir özel mülk görünen fotoğrafların reklam ya da pazarlama malzemesinde kullanılması ayrıca değerlendirilmeli **[HUKUK-UZMAN]**. Giriş sayfasındaki dekoratif kullanım için şu an engel görülmedi.
- Longoz ormanı için ücretsiz lisanslı uygun bir fotoğraf bulunamadı ("longoz", "igneada forest" aramaları, 20.12.2026). Yerine Sapanca'dan bir orman fotoğrafı kondu; İğneada longozu için kendi çekimimiz gerekiyor.
