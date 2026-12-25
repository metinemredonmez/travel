# 58 — Firma paneli: tesis sahibinin kendi ekranları (G-107, G-43)

Durum: plan 25.12.2026. Sahibin sözleri: "hem kullanıcı, hem firma, hem de bizim admin için" (21.12.2026), "devam et, başla her şeye" (25.12.2026). Kapsam kararları bu yetkiyle, en temkinli seçenekle verildi (Karar 41). Kod dilim dilim yazılır; her dilimin durumu §9'da.

Bağlı belgeler: [PAZAR_ARASTIRMASI.md §14](../PAZAR_ARASTIRMASI.md) (kıyas ve iki liste), [41-data-model.md](41-data-model.md), [43-api.md](43-api.md), [57-kvkk-envanteri.md](57-kvkk-envanteri.md).

## 1. Ne yapar, ne yapmaz

| Açılan iş | Kim karar verir |
|---|---|
| "Bu tesis benim" başvurusu; listede olmayan tesisi önermek | Yönetim (doğrulayıcı) |
| Tesis bilgisini değiştirme önerisi: ad, açıklama, konum, adres, etiket, evcil hayvan, kapasite, sezon, iletişim | Yönetim; iki kişilik yayın onayı aynen sürer |
| Fotoğraf ve işletme belgesi yükleme | Yönetim |
| "Bu bilgi yanlış" bildirimine yanıt | Yönetim iletir, işletme yanıtlar |
| Ekip: yönetici ve editör daveti, çıkarma, sahiplik devri | Tesisin sahibi |
| Kendi tesisinin kişisiz sayıları | — |

**Bilerek yok:** fiyat ve müsaitlik girişi (G-117), rezervasyon ve ödeme, plan ya da kullanıcı verisi, herkese açık yorum ve yanıt, ücretli öne çıkma. İşletme hiçbir ekranda bir kullanıcının adını, e-postasını, planını ya da bildirim metnini görmez.

## 2. Kararlar

### Öneri (uygulanan seçimler)

1. **İşletme hiçbir şeyi doğrudan yayımlamaz.** Kıyasta açıklama ve sezon genelde doğrudan yayına çıkıyor. Bizim farkımız doğrulanmış bilgi olduğu için ilk sürümde her değişiklik öneridir. Editör öneriyi taslağa alır, ikinci kişi yayımlar; eski değer o ana kadar yayında kalır.
2. **Başvuru iki bağımsız kanıt ister:** bir belge kanıtı (belge numarası kayıtlı belgeyle aynı ya da yüklenen belge incelendi) ve bir iletişim kanıtı (hesabın doğrulanmış e-postası tesisin yayındaki sitesinin alan adında ya da resmî listedeki numara arandı ve kişi teyit etti). Başvuranın kendi yazdığı numara kanıt sayılmaz. Kuralı veritabanı uygular.
3. **Belgenin tutması yetkiyi göstermez.** Belge numarası herkese açık listede vardır; onay kararını her zaman bir kişi verir.
4. **Tesiste tek sahip vardır.** Sahipli tesise gelen başvuru itiraz dosyasıdır. Bugünkü sahibe haber gider ve 7 gün dolmadan karar verilemez. Susması devir nedeni değildir.
5. **Ret gerekçelidir ve bir kez itiraz edilir;** itiraza ilk kararı veren kişi bakamaz.
6. **Davette bağlantı ya da kod yoktur.** Davet bir e-posta adresine bağlıdır. O adresi doğrulamış hesap daveti kendi ekranında görür ve yanıtlar. Davet 7 gün geçerlidir. Model sahibin `sheduhq` projesinden uyarlandı (`services/backend/migrations/20261127000005_members_invitations.sql`, `…06_ownership_operator.sql`).
7. **Hassas işlemler son 10 dakikada e-posta koduyla (ya da Google, Apple ile) giriş ister:** başvuru gönderme, ekip değişikliği, sahiplik devri. Yalnız şifreyle açılan oturum yetmez (AUT-05).
8. **Yeni sahip ve yönetici ilk 7 gün ekip çıkaramaz ve sahipliği devredemez.** Çalınan hesapla ele geçirmeyi yavaşlatır.
9. **Bütün panel tek anahtarla kapanır:** `business.enabled`. Başlangıçta kapalıdır; sahibi panelden açar.
10. **İlk sürüm ücretsizdir.** Rozet "İşletme yönetiyor" der, "doğrulanmış tesis" demez.
11. **Kendi girişi vardır:** `/isletme/giris` (Karar 34). Hesap altyapısı siteyle aynıdır; ayrı bir şifre deposu açılmaz.

### Varsayım

- İşletme hesabı kişiye özeldir; ortak kullanılan hesap istenmez.
- Tesis başına 10 üye, başvuru başına 6 belge, kişi başına aynı anda 5 açık başvuru yeter.

### Açık soru

- **[HUKUK-UZMAN]** İşletmeyle kullanım sözleşmesi ve yüklenen fotoğrafın kullanım izni metni.
- **[HUKUK-UZMAN]** İmza sirküsü ve vergi levhasının saklama süresi. Vergi levhasında T.C. kimlik numarası olabilir; form numaranın kapatılmasını ister.
- **[HUKUK-UZMAN]** 6563 kapsamında bu ekranların bizi aracı hizmet sağlayıcı yapıp yapmadığı (satış ve ödeme yok).

## 3. Roller ve yetkiler

Kiracı birimi tesistir. Yetki her istekte veritabanındaki etkin üyelikten okunur; oturumda ya da istekte rol taşınmaz (AZ-01, AZ-02).

| İşlem | Sahip | Yönetici | Editör | Yönetim paneli |
|---|---|---|---|---|
| Tesisi, durumunu ve sayılarını görmek | ✓ | ✓ | ✓ | ✓ |
| Değişiklik önermek, kendi önerisini geri çekmek | ✓ | ✓ | ✓ | Karar verir |
| Fotoğraf yüklemek | ✓ | ✓ | ✓ | Karar verir |
| İşletme belgesi yüklemek | ✓ | ✓ | — | Karar verir |
| Bildirime yanıt vermek | ✓ | ✓ | — | İletir, sonuçlandırır |
| Editör davet etmek ve çıkarmak | ✓ | ✓ | — | — |
| Yönetici davet etmek ve çıkarmak | ✓ | — | — | — |
| Sahipliği devretmek (yalnız bir yöneticiye) | ✓ | — | — | — |
| Tesisten ayrılmak | Önce devreder | ✓ | ✓ | — |
| Üyeliği gerekçeyle kaldırmak | — | — | — | Yönetici, yeniden doğrulama ile |

Üye olmayan kişi tesisin varlığını bu uçlardan öğrenemez: yanıt her durumda aynı 404'tür (AZ-04).

## 4. Başvurunun yaşamı

```mermaid
stateDiagram-v2
  [*] --> draft: form
  draft --> submitted: belge taranmış, gönderildi
  submitted --> info_requested: eksik soruldu
  info_requested --> submitted: tamamlandı
  submitted --> approved: iki kanıt
  submitted --> rejected: gerekçe
  rejected --> submitted: bir kez itiraz (başka kişi bakar)
  draft --> withdrawn
  submitted --> withdrawn
  info_requested --> withdrawn
```

Listede olmayan tesis için başvuruda yönetim önce tesisin taslağını açar, sonra başvuruyu o taslağa bağlayıp onaylar. Belgesiz konaklama tesisi yayına çıkamaz (41 §4.1); başvurabilir.

## 5. Veri modeli (0095 ve sonrası)

| Tablo | İçerik |
|---|---|
| `catalog.business_claim` | Başvuru, başvuranın beyanı, telefon teyidi, kanıtlar, karar |
| `catalog.business_claim_document` | Başvurunun belgeleri (`media.media`, tür `business_document`) |
| `catalog.place_member` | Tesis üyeliği; tesiste tek etkin sahip, kişi başına tek etkin üyelik |
| `catalog.place_member_invite` | Adrese bağlı davet; aynı adrese tek açık davet |
| `catalog.business_change` | Değişiklik önerisi: alanlar, eski değer, karar, taslak sürümü |
| `catalog.report_question` | Yönetimin işletmeye ilettiği soru ve işletmenin yanıtı |
| `catalog.place_view_day` | Tesis sayfasının günlük kişisiz görüntüleme sayısı |

- Yazmalar `SECURITY DEFINER` fonksiyonlarındadır; `app_api` bu tablolara doğrudan yazamaz.
- Okumalar da fonksiyonlardan geçer. Satır güvenliği (RLS) üç tabloda politikasız açıktır: yanlışlıkla verilen bir tablo yetkisi de satır göstermez.
- Öneri kuralları (0096): tesiste tek bekleyen bilgi önerisi; hesap başına 24 saatte 10 bilgi önerisi ve 60 yükleme; tesiste en çok 20 bekleyen fotoğraf ve 6 bekleyen belge. Yalnız gerçekten değişen alan, o anki değeriyle saklanır.
- Karar türüne göredir: bilgi ve fotoğrafa editör, belgeye doğrulayıcı bakar. Kabul edilen bilgi ve fotoğraf tesisin taslağına girer; yayın yine iki kişinin onayıyla olur. Belge kabulü ruhsat kaydını kendiliğinden değiştirmez.
- Yükleyen artık yönetici ya da kullanıcıdır: `media.media.uploaded_by_user_id`; ikisinden tam olarak biri doludur.

## 6. Ekranlar

**Sitede (görünüm: Karar 32, açık yüzey, ince çizgili kart, hap düğme):**

| Adres | İçerik |
|---|---|
| `/isletme/giris` | İşletme girişi; site girişiyle aynı kart, ayrı metin |
| `/isletme` | Tesislerim, başvurularım, davetlerim; hiçbiri yoksa ilk adım |
| `/isletme/basvuru` | Tesisi bul ya da "listede yok"; form |
| `/isletme/basvuru/{id}` | Belgeler, durum, eksik isteği, itiraz |
| `/isletme/{tesis}` | Özet: yayın durumu, bekleyen öneri, sorular, sayılar |
| `/isletme/{tesis}/bilgiler` | Alanlar ve değişiklik önerisi |
| `/isletme/{tesis}/fotograflar` | Fotoğraf yükleme ve durum |
| `/isletme/{tesis}/belgeler` | Belgenin durumu ve bitişi, yeni belge |
| `/isletme/{tesis}/bildirimler` | Yönetimin ilettiği sorular ve yanıtlar |
| `/isletme/{tesis}/ekip` | Üyeler, davetler, devir |

Tesis sayfasında "Bu tesis senin mi?" bağlantısı; onaylı işletmede "İşletme yönetiyor" rozeti.

**Yönetim panelinde:** `/isletmeler` sayfası: başvurular, değişiklik önerileri, üyeler. Bildirim ayrıntısında "İşletmeye sor". Kanıt dosyası yalnız doğrulayıcı ve yöneticiye, 60 saniyelik kişiye bağlı biletle açılır.

**Mobil:** — (kapsam dışı). **AI:** — (bilinçli; öneri metnini yapay zekâ yazmaz ve denetlemez).

## 7. Güvenlik

| Kontrol | Uygulama |
|---|---|
| AZ-01, AZ-02, AZ-04, AZ-05 | Üyelik + rol + tesis durumu tek fonksiyonda; RLS; aynı 404; son sahip korunur, kendine yetki verilemez |
| AUT-05 | Hassas işlemde son 10 dakikada kodla giriş |
| FIL-01, FIL-02, FIL-04 | Yalnız JPEG, PNG, WebP; karantina; ağsız birimde yeniden kodlama; belge asla herkese açık adreste değil. PDF alınmaz |
| BUS-02, BUS-05 | Sürüm denetimi, tekrar anahtarı, tek açık başvuru; davet ve başvuru tek kez sonuçlanır |
| RES-01 | Kişi, başvuru ve tesis başına sınırlar; ayrı hız sınıfı |
| INP-01, PRS-01 | Düz metin, tek biçim telefon ve adres; site adresi `https` |
| LOG-01 | Her karar ve üyelik değişikliği denetim kaydında |
| DAT-01, DAT-02 | Belge ve başvuru bilgisi süreyle silinir (§8) |

E-postalar şifre, kod ya da belge istemez; yalnız "panelinde bekleyen bir iş var" der ve giriş sayfasına götürür. Sahiplik onayı e-postadan verilemez.

## 8. Kişisel veri

| Veri | Süre |
|---|---|
| Reddedilen, geri çekilen ya da yarım kalan başvurunun belgesi, adı ve telefonu | Karardan (yarım kalanda son işlemden) 90 gün sonra silinir |
| Onaylanan başvurunun belgesi | Üyelik sürdükçe; bittikten 1 yıl sonra silinir **[HUKUK-UZMAN]** |
| Üyelik kaydı | Bittikten 2 yıl sonra kişi bilgisi silinir |
| Reddedilen ya da geri çekilen öneri | Kapandıktan 90 gün sonra silinir; dosyası karar anında kaldırılır |
| Kabul edilen öneri | 1 yıl sonra silinir; kabul edilen bilgi ve fotoğraf tesiste kalır |
| Yarım kalan yükleme | 1 gün sonra silinir |
| Davetin e-posta adresi | Sonuçlandıktan ya da süresi dolduktan 30 gün sonra silinir |
| İşletmenin bildirime yanıtı | Bildirimle aynı: sonuçtan 12 ay sonra |

Hesap silinince üyelik biter; sahipsiz kalan tesis yeniden başvuruya açılır.

## 9. Dilimler

| Dilim | İçerik | Durum |
|---|---|---|
| F1 | Başvuru, belge, karar, üyelik; işletme girişi ve ilk ekranlar; yönetim kuyruğu | **Bitti (26.12.2026), bayrak kapalı:** veritabanı, API, bildirim, site ve panel ekranları, örnek veri, testler, tarayıcıda gezme |
| F2 | Değişiklik önerisi, fotoğraf, işletme belgesi | **Bitti (26.12.2026), bayrak kapalı:** migration 0096, 7 site ucu, 3 yönetim ucu, site `/isletme/{tesis}` ve üç alt sayfası, panelde Öneriler sekmesi, Genel bakışta sayı, bildirim, saklama, örnek veri, testler, tarayıcıda gezme |
| F3 | Ekip ve davet, bildirime yanıt, sayılar, rozet | Bekliyor; başlanmadı |

**F3'ün planı (26.12.2026, kod yok):**

- **Ekip** (`/isletme/{tesis}/ekip`): `catalog.place_member_invite`. Davet e-posta adresine bağlıdır; bağlantı ya da kod taşımaz, 7 gün geçerlidir, aynı adrese tek açık davet olur. Daveti yalnız o adresi doğrulamış hesap görür ve yanıtlar. Tesiste en çok 10 üye. Rol, çıkarma ve devir kuralları §3'te; hepsi son 10 dakikada kodla giriş ister. Yeni sahip ve yönetici 7 gün kimseyi çıkaramaz (`restricted_until`, 0095'te var).
- **Bildirime yanıt** (`/isletme/{tesis}/bildirimler`): `catalog.report_question`. Moderatör bildirim ayrıntısında "İşletmeye sor" der ve soruyu kendi yazar; bildirimin metni ve gönderen işletmeye geçmez. Yanıt moderatöre döner.
- **Sayılar** (özet sayfası): `catalog.place_view_day`, günlük kişisiz görüntüleme; dış bağlantı tıklaması bugünkü kayıttan.
- **Rozet:** tesis sayfasında "İşletme yönetiyor"; "doğrulanmış tesis" demez.
- **Panel:** Tesis üyeleri sekmesinde bekleyen davetler; bildirim ayrıntısında soru ve yanıt.
- **Sırası:** migration 0097, API ve testleri, bildirim ve e-posta, site ekranları, panel ekranları, örnek veri, saklama adımları, gezme.

**F1'in açılması için kalanlar:**

- Canlı sunucuda api biriminin karantina dizinine yazma izni: kod ve denetimi hazır (`infra/prod/setup.sh`, `prob.cjs`), sunucuya sahibin sözüyle uygulanır. Bu olmadan canlıda belge yüklenemez.
- Avukatın görüşü **[HUKUK-UZMAN]**, sonra bayrak (`business.enabled`).

Her dilimde: migration ve sınaması, API sözleşmesi, site ekranı, panel ekranı, bildirim, örnek veri, metinler, güvenlik denemesi, tarayıcıda gezme.

## 10. Kıyasta olup ilk sürümde olmayanlar

| Özellik | Kimde | Ne zaman |
|---|---|---|
| Uygulama kodu (TOTP) ya da passkey ile iki adımlı giriş | Booking, Google | P9: site hesabının tümü için |
| Yerinde video ya da posta koduyla doğrulama | Google | P10, başvuru sayısı artınca |
| Bakanlık sorgusunun kendiliğinden yapılması | — | K2 başvurusu onaylanınca |
| Çok tesisli işletme, toplu düzenleme | Booking, Google | P10 |
| Açıklama ve sezonun onaysız yayını | Google, Booking | Öneri kabul oranı ölçülünce |
| Bölge ortalamasıyla kıyas | Booking, TheFork | P10; en az 10 işletme olunca (tek işletme tanınmasın) |
| Müsaitlik ve fiyat bağlantısı | Bütün OTA'lar | G-117 |
| Herkese açık yorum ve yanıt | Google, Tripadvisor, Yemeksepeti | P11 **[HUKUK-UZMAN]** |
| Etiketli ücretli tanıtım | park4night, Yelp | P13 **[HUKUK-UZMAN]** |
| PDF belge | Yaygın | Ağsız birimde PDF çözücü denenince |
