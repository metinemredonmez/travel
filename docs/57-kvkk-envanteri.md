# 57 — KVKK: kişisel veri envanteri, saklama ve imha politikası, başvuru ve ihlal süreci

Durum: 25.12.2026, migration 0093. Sahip 25.12.2026'da KVKK ve gizlilik kararlarını devretti ("sen ayarla bütün KVKK, gizlilik olaylarını"). Seçimler en temkinli seçenekle yapıldı ve uygulandı. **Avukat incelemesi yapılmadı;** hukuki yorum gerektiren her satır **[HUKUK-UZMAN]** işaretini korur. Bu belge hukuki görüş değildir.

Sitedeki metin ([legal-text.tsx](../apps/web/app/legal-text.tsx)), saklama işleri (`platform.retention_steps()`) ve bu envanter aynı bilgiyi taşır. Biri değişince üçü birlikte değişir ve `PRIVACY_NOTICE_VERSION` artar.

## 1. Kurallar

### Doğrulanmış

| Kural | Kaynak (erişim: 25.12.2026) |
|---|---|
| Aydınlatma en az şunları içerir: veri sorumlusunun kimliği, amaç, kime ve neden aktarıldığı, toplama yöntemi ve hukuki sebep, md. 11 hakları. Açık rıza ile aydınlatma ayrı yapılır; amaç genel ve belirsiz olmaz; hukuki sebep açıkça yazılır | [Aydınlatma Tebliği md. 4, 5](https://resmigazete.gov.tr/eskiler/2018/03/20180310-5.htm) |
| Başvuru yazılı, KEP, güvenli elektronik imza, mobil imza ya da kişinin sistemde kayıtlı e-postasıyla yapılır; ad, kimlik numarası, adres ve konu zorunludur; yanıt en geç 30 günde ve ücretsizdir (10 sayfayı aşan yazılı yanıtta sayfa başına 1 TL) | [Başvuru Tebliği md. 5, 6, 7](https://resmigazete.gov.tr/eskiler/2018/03/20180310-6.htm) |
| Şikâyet: yanıttan sonra 30 gün, her durumda başvurudan sonra 60 gün | [KVKK md. 13, 14](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6698.pdf) |
| Ticari ileti onayının kaydı, onayın geçerliliği bittikten sonra 3 yıl saklanır | [Ticari İleti Yönetmeliği md. 13](https://resmigazete.gov.tr/eskiler/2015/07/20150715-4.htm), [değişiklik](https://www.turmob.org.tr/arsiv/mbs/resmigazete/30998-30998-1.pdf) |
| Silme işlemlerinin kaydı en az 3 yıl saklanır; periyodik imha aralığı 6 ayı geçemez; politika VERBİS'e kayıtla yükümlü olanlara zorunludur | [Silme Yönetmeliği md. 5, 6, 7, 11](https://www.resmigazete.gov.tr/eskiler/2017/10/20171028-10.htm) |
| Sunucusu, sağlayıcısı ya da destek ekibi yurt dışındaysa bu aktarımdır; standart sözleşme değiştirilmeden imzalanır ve 5 iş gününde bildirilir | [Aktarım Yönetmeliği md. 14](https://www.resmigazete.gov.tr/eskiler/2024/07/20240710-2.htm) |

### Varsayım

- Kurul'un 2026/347 sayılı ilke kararı yalnız ikincil kaynaktan okundu: aydınlatmada "okudum ve kabul ediyorum" yerine "okudum ve anladım" denir, metinler kopyalanmaz ([alomaliye](https://www.alomaliye.com/2026/03/24/kvkkdan-yeni-ilke-karari-acik-riza-metni-ile-aydinlatma-metni-artik-ayri-duzenlenmeli/amp/), erişim: 25.12.2026). Sitede aydınlatma onaya hiç bağlanmaz.
- İhlal bildiriminde 72 saat, Kurul'un 24.01.2019 tarihli 2019/10 kararına dayanır; kararın kendisi açılamadı, süre arama özetlerinden bilinir. Süreç buna göre kuruldu (§5).

## 2. Kişisel veri envanteri

Hukuki sebep sütunu KVKK md. 5'e göredir ve öneridir **[HUKUK-UZMAN]**.

| Grup | Alanlar | Amaç | Hukuki sebep | Kim görür | Süre | İş |
|---|---|---|---|---|---|---|
| Hesap | E-posta, ad, dil, şifre özeti, Google/Apple hesap numarası | Hesabı açmak, kişiyi tanımak | 5/2-c sözleşme | Kendisi; destek maskeli | Hesap silinene kadar; talep + 14 gün | `account-purge` |
| Oturum ve giriş | Oturum özeti, tarayıcı türü, giriş kodu özeti, giriş denemesi | Girişi sürdürmek ve korumak | 5/2-c, 5/2-f | Kendisi (Hesabım > Güvenlik) | Süre + 30 gün; kod ve deneme + 24 saat | `data-retention` |
| Güvenlik olayı | IP adresi, yol, karar, takma ad | Kötüye kullanımı bulmak | 5/2-f, 5/2-ç (md. 12) | Yönetici | 24 ay **[HUKUK-UZMAN]** (5651 süresi) | `data-retention` |
| Denetim kaydı | Yönetici işlemi, nesne, gerekçe | Hesap verebilirlik | 5/2-f, 5/2-ç | Yönetici | 24 ay | `data-retention` |
| Plan üyeliği | Ad, yanıt, çıkış ilçesi, yaklaşık alan, bütçe, sürüş süresi, evcil hayvan, araç koltuğu, tercih etiketleri; misafirde isteğe bağlı e-posta | Ortak karar | 5/2-c | Plan üyeleri (e-posta hariç) | Plan bitişi ya da son kullanım + 24 ay; 30 gün önce haber | `trip-lifecycle`, `trip-purge` |
| Oy, görev, masraf, aktarım | Plan içi kayıtlar | Karar ve hesaplaşma | 5/2-c | Plan üyeleri | Planla birlikte | `trip-purge` |
| IBAN | Şifreli IBAN, hesap sahibi adı | Borçlunun ödeyebilmesi | 5/2-c | Yalnız sahibine borcu olan üye | Kişi silene ya da hesap kapanana kadar | `account-purge` |
| Borç bağlantısı | Borçlunun adı, tutar | Uygulamayı kullanmayan kişiye borcunu göstermek | 5/2-f | Bağlantıyı alan kişi | 14 gün + 30 gün | `data-retention` |
| Radar araması | Yaklaşık çıkış alanı (H3 çözünürlük 8), ölçütler | Sonuç üretmek | 5/2-c | Kendisi | 30 gün | `radar-retention` |
| Kayıtlı yer ve arama | Etiket, ilçe ya da alan | Aramayı hızlandırmak | 5/2-c | Kendisi | Kişi silene kadar | `account-purge` |
| Bildirim ve e-posta | Alıcı, konu, metin | Haber vermek | 5/2-c | Kendisi | Bildirim 90 gün; adres kapanış + 7 gün, satır + 30 gün | `data-retention` |
| Dış bağlantı tıklaması | Hesap ve plan kimliği | Ölçüm ve gelir mutabakatı | 5/2-f | Yönetici, toplam olarak | Kimlik 90 gün; satır 13 ay | `data-retention` |
| Kullanım verisi | Takma adla olay adı | Siteyi geliştirmek | 5/1 açık rıza | Yönetici, toplam olarak | 13 ay ya da rıza geri alınana kadar | `analytics-retention` |
| Kampanya izni | Karar, tarih, kanal, İYS durumu | İzni kanıtlamak | 5/2-ç | Yönetici | Geçerlilik + 3 yıl | `data-retention` (`consent_record`) |
| Bekleme listesi | E-posta, şehir | İstenen tek daveti göndermek | 5/2-c (sözleşme öncesi) | Yönetici | Davet ya da çıkarılma + 12 ay; davet edilmezse 24 ay | `data-retention` |
| Tesis bildirimi | Açıklama, hesap, hız anahtarı | Yanlış ya da hukuka aykırı bilgiyi düzeltmek | 5/2-f; resmî yazıda 5/2-ç | Moderatör | Kişisel bölüm çözüm + 12 ay; hız anahtarı 30 gün; resmî yazı 10 yıl | `data-retention` (`report_personal`) |
| Kanıt belgesi | Belge görüntüsü; işletme sahibinin adı geçebilir | Belgesiz tesisi yayımlamamak | 5/2-ç, 5/2-f | Doğrulayıcı, yönetici | Kullanımdan çıkınca 24 ay; resmî yazı 10 yıl | `data-retention` (`evidence_file`) |
| İşletme başvurusu (G-107; bayrak kapalı) | Ad, görev, telefon, belge numarası, açıklama, belge görüntüsü (vergi levhası, imza sirküsü, yetki yazısı) | Tesisi yönetmek isteyenin yetkisini doğrulamak | 5/2-c, 5/2-f **[HUKUK-UZMAN]** | Doğrulayıcı, yönetici | Yarım kalan, geri çekilen ya da reddedilen 90 gün; onaylanan, erişim bittikten 1 yıl sonra | `data-retention` (`business_claim`, `evidence_file`) |
| Tesis üyeliği (G-107; bayrak kapalı) | Hesap, rol, giriş ve çıkış tarihi | Kimin hangi tesisi yönettiğini kanıtlamak | 5/2-c, 5/2-f **[HUKUK-UZMAN]** | Doğrulayıcı, yönetici | Erişim bittikten 2 yıl sonra | `data-retention` (`place_member`) |
| İşletmenin önerisi (G-107; bayrak kapalı) | Öneren hesap, not, fotoğraf, belge görüntüsü | Tesis bilgisini güncel ve doğru tutmak | 5/2-c, 5/2-f **[HUKUK-UZMAN]** | Editör (bilgi, fotoğraf), doğrulayıcı (belge), yönetici | Reddedilen ve geri çekilen 90 gün, kabul edilen 1 yıl; reddedilen dosya karar anında kaldırılır | `data-retention` (`business_change`) |
| Tesis iletişimi | Telefon, e-posta, sosyal hesap (şahıs işletmesinde kişisel) | Rezervasyon yolunu göstermek | 5/2-f | Herkes | Arşiv + 12 ay | `data-retention` (`place_contact`) |
| Yapay zekâ | Yazılan cümle (saklanmaz); takma adla çağrı sayısı ve maliyet | Cümleyi arama alanına çevirmek | 5/2-c **[HUKUK-UZMAN]** | Kimse; maliyet yönetici | Defter 24 ay; sayaç 90 gün | `data-retention` |
| Silme talebi | Takma kimlik, tarih | Silmeyi kanıtlamak | 5/2-ç | Yönetici | Sonuç + 3 yıl | `data-retention` (`deletion_record`) |

- **Özel nitelikli veri** istenmez ve alanı yoktur. Kişi serbest metne yazabilir (plan açıklaması, arama cümlesi). Erişilebilirlik gibi etiketler tesisin özelliğini süzer, kişinin sağlığını sormaz; yine de dolaylı bilgi sayılıp sayılmayacağı sorulmalı **[HUKUK-UZMAN]**.
- **Çocuk:** aramada yalnız çocuk sayısı yazılır; ad ve yaş yoktur.
- **Yedekler:** en geç 35 günde düşer. Geri yüklemeden sonra silme talepleri yeniden uygulanır ([55-runbook.md](55-runbook.md)).

## 3. Kime aktarılır

| Alıcı | Ne gider | Durum |
|---|---|---|
| Barındırma sağlayıcısı | Bütün veri (veri işleyen) | Adı ve ülkesi panelden girilir; veri işleyen sözleşmesi gerekir |
| Google, Apple | Kişi bu yolu seçerse giriş isteği | Hesaplar sahipten bekleniyor; yurt dışı |
| SMS sağlayıcısı | Panel yöneticisinin telefonu ve kod | Kapalı; site kullanıcısına SMS gitmez |
| CAPTCHA sağlayıcısı | Çok deneme olunca tarayıcı sağlayıcıya doğrudan bağlanır (IP adresini görür); sunucumuz IP adresi göndermez | Üretimde zorunlu, hesap bekleniyor; yurt dışı. **Açılmadan önce aydınlatma metnine adıyla yazılır** |
| İYS | Kampanya izni verenin e-postası ve kararı | Kapalı; ilk kampanyadan önce gerekir |
| Yapay zekâ sağlayıcısı | Maskelenmiş cümle | Kapalı. Standart sözleşme imzalanıp bildirilmeden ve sağlayıcı metne yazılmadan açılmaz; panel bayrakta uyarır |
| Hava, deprem, rota, etkinlik ortağı | Yalnız yer koordinatı ya da ürün; kişisel veri yok | Açık ya da kapalı |

## 4. Saklama ve imha politikası

Silme Yönetmeliği md. 6'daki başlıklar:

- **Ortam:** PostgreSQL, yüklenen dosya dizini, Valkey (en çok bir günlük sayaç), şifreli yedek. Kâğıt ortam yok.
- **Sebep:** §2'deki süre dolunca ya da kişi isteyince veri silinir. Ortak planda başkasının hakkı varsa ad kaldırılır, tutar kalır.
- **Güvenlik:** rol başına veritabanı yetkisi, satır düzeyi güvenlik, IBAN şifreleme, maskeli destek görünümü, denetim kaydı ([56-guvenlik-kanit.md](56-guvenlik-kanit.md)).
- **İmha yolu:** satır silme, bölüm düşürme, alanı boşaltma, dosyayı depodan kaldırma. Her adım `platform.retention_run`'a sayı ve sonuç yazar; panelde Sistem sayfasında (A-14) görünür.
- **Aralık:** saatlik; plan silme günlük. Yönetmelikteki 6 ay sınırının çok altında.
- **Sorumlu:** veri sorumlusu (sahip). Günlük izleme panelin yöneticisinde.
- **Elle silme:** yanlış yüklenen kanıt belgesini yalnız yönetici, yeniden kimlik doğrulayarak ve gerekçe yazarak siler. Kullanımdaki belge silinmez; kaydın kendisi ve dosyanın özeti kalır.

## 5. Süreçler

**Kişinin başvurusu (en geç 30 gün)**

1. Başvuru, panelde girilen e-postaya ya da adrese gelir. Geliş tarihi ve konu yazılır.
2. Kimlik kontrolü: başvuru hesabın e-postasından geldiyse yeterli sayılır; yazılı başvuruda ad ve adres hesapla karşılaştırılır. Kimlik belgesinin kopyası istenmez.
3. Silme isteği: Destek > Kullanıcı ve plan desteği > "Silme isteğini işle"; talep numarası yazılır, 14 gün sonra silinir.
4. Bilgi isteği: kişi verisini Hesabım sayfasından indirir; giremiyorsa yönetici adresi gerekçeyle açar (kişiye bildirim gider) ve yanıtlar.
5. Yanıt ve tarih kaydedilir. Ret gerekçeyle yazılır ve şikâyet yolu eklenir.

**Veri ihlali (ilk 72 saat)**

1. Fark eden kişi durumu yöneticiye bildirir; [55-runbook.md](55-runbook.md) "güvenlik olayı" adımları başlar (erişimi kes, kaydı koru).
2. İlk 24 saat: hangi veri, kaç kişi, hangi aralık. Kaynak: güvenlik olayları ve denetim kaydı.
3. En geç 72 saat: Kurul'a bildirim. Eksik bilgi sonradan tamamlanır.
4. Etkilenen kişiye en kısa sürede, sade dille: ne oldu, hangi veri, ne yapmalı, kime yazmalı.
5. Olay, etkisi ve alınan önlem kayda geçer.

**VERBİS:** Arama özetlerine göre çalışanı 50'den az ve yıllık bilançosu 100 milyon TL'nin altında olan, ana işi özel nitelikli veri işlemek olmayan veri sorumlusu kayıttan muaftır ([duyuru](https://kvkk.gov.tr/Icerik/8388/KAMUOYU-DUYURUSU), erişim: 25.12.2026; sayfanın kendisi okunamadı). Şirket kurulunca yeniden bakılır **[HUKUK-UZMAN]**.

## 6. Kararlar (25.12.2026, sahip yetki verdi)

| İş | Karar | Neden |
|---|---|---|
| G-60 | Veri sorumlusunun bilgisi panelden girilir; girilmeden site "henüz girilmedi" yazar | Kimlik uydurulmaz; sahip kod değiştirmeden girer |
| G-113 | Kanıtı yalnız yönetici, yeniden doğrulama ve gerekçeyle siler; satır ve kayıt kalır; kullanımdan çıkan kanıt 24 ayda kendiliğinden silinir | Yanlış belge gereksiz veridir; iz kaybolmaz |
| G-118 | Kişinin bildirimi: kişisel bölüm 12 ay; resmî yazı 10 yıl | Uyuşmazlık için yeterli en kısa süre (varsayım) |
| G-119 | Davet, kişinin kendi isteğine tek yanıttır; tanıtım içermez. Formda ve iletide tek ileti olduğu ve silme süresi yazar | Yanıt olarak kalması için en dar biçim **[HUKUK-UZMAN]** |
| G-120 | Adres açılınca kişiye uygulama içi bildirim gider; kimin baktığı ve talep numarası yazmaz | Şeffaflık; gizli erişim olmaz |
| Plan süresi | 24 ay kullanılmayan plan 30 gün haberle silinir | Kural yazılıydı, işletilmiyordu |
| İzin kaydı | 3 yıl; yaşayan kişinin son kararı kalır | Yönetmelikteki süre |

## 7. Yayından önce kalan

### Öneri

- Sahip: veri sorumlusunun adı, adresi, başvuru e-postası ve sunucu sağlayıcısı (panel > Bayraklar ve ayarlar > Ayarlar). Başvuru e-postası gerçekten okunan bir kutu olmalı.
- Sahip: barındırma sağlayıcısıyla veri işleyen sözleşmesi; sunucu yurt dışındaysa standart sözleşme ve bildirim.
- Avukat: §8'deki sorular ve beş sayfanın metni. Onaydan sonra "Taslak metin" notu kalkar ve `PRIVACY_NOTICE_VERSION` "taslak" sözünü taşımaz.

## 8. Avukata sorulacaklar

### Açık soru

1. §2'deki hukuki sebepler doğru mu; güvenlik kayıtlarında ve borç bağlantısında meşru menfaat dengesi nasıl yazılmalı?
2. IP adresi 5651'e göre trafik bilgisi mi; 24 ay uygun mu?
3. Bekleme listesinden giden tek davet ticari elektronik ileti sayılır mı?
4. Bildirimde 12 ay ve resmî yazıda 10 yıl uygun mu?
5. Hesabını silen kişinin tutarlarının planda "Silinmiş üye" adıyla kalması hangi sebebe dayanır?
6. Dört göz kaydında kalan eski işletme telefonu (şahıs işletmesi) ne kadar saklanabilir?
7. Maskelenmiş cümle hâlâ kişisel veri sayılır mı; hangi standart sözleşme türü gerekir?
8. CAPTCHA sağlayıcısı veri işleyen mi, ayrı veri sorumlusu mu?
