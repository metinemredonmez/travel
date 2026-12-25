# 12 — Hukuki çerçeve

Tarih: 10 Aralık 2026 · Hazırlayan: Claude · Faz 0 · Bu doküman hukuki görüş değildir.

## Okuma notu

- **Amaç:** Avukata götürülecek soruları ve riskleri netleştirmek. Kesin hukuki sonuç bildirilmez; yorum gerektiren her nokta **[HUKUK-UZMAN]** ile işaretlidir.
- **Yöntem:** Kanun ve yönetmelik metinleri öncelikle mevzuat.gov.tr konsolide metinlerinden ve Resmî Gazete'den okundu. Üçüncü taraf kaynaklar "(üçüncü taraf)" olarak işaretlendi. Tüm bağlantılara erişim tarihi 10.12.2026.
- **Para cezaları:** Kanunlardaki tutarlar nominaldir ve çoğu her yıl yeniden değerleme oranıyla artar. 2026 tutarını yalnızca bir kaynakta bulduğumda verdim; diğerleri "nominal" diye işaretli.
- **Sınırlar:** (1) Araştırmanın ortasında web arama kotası doldu; sonrasında yalnızca adresi bilinen sayfalar okunabildi. (2) kvkk.gov.tr ve verbis.kvkk.gov.tr TLS sertifika hatası verdiği için açılamadı. (3) EUR-Lex metinleri okunamadı. Bu nedenle bazı başlıklar "doğrulanamadı" olarak kaldı (en sonda liste var).
- **Model ayrımı:** Affiliate yönlendirme (rezervasyon üçüncü taraf sitede) ile platform içi rezervasyon (sözleşme ve/veya ödeme bizde) her bölümde ayrı ele alındı.

## Yönetici özeti: MVP kapsamını değiştiren bulgular

1. **Belgesiz konaklama listelemek MVP'de yapılamaz.** 7565 sayılı Kanun 2634 sayılı Kanun'un 33. maddesine iki fıkra ekledi; 31.12.2025 tarihli KTB Tebliği de belgesiz tesislerin elektronik ortamda *tanıtımını* açıkça yasakladı. Rezervasyon almadan "bilgi + iletişim linki" vermek de kapsama giriyor gibi görünüyor **[HUKUK-UZMAN]**.
2. **Her konaklama kartında KTB belge numarası gösterilmeli.** Kural yalnızca belgesiz tesisler için değil: konaklamanın e-ticaretine veya *tanıtımına* imkân sağlayan herkes, belge numarasını Bakanlık veri tabanından doğrulayıp göstermek zorunda. Affiliate otel kartları da buna dahil olabilir **[HUKUK-UZMAN]**.
3. **Herkese açık kullanıcı yorumu MVP'de riskli.** Reklam Yönetmeliği'nin 1 Ağustos 2026'da yürürlüğe giren değişikliğine göre yalnızca satın alma doğrulaması yapılmış kişiler yorum yapabiliyor. Satışı partner sitede gerçekleşen bir platform bu doğrulamayı yapamaz.
4. **Sıralama şeffaflığı zorunlu.** Fiyata veya niteliğe göre karşılaştırmalı sıralamada ölçütler gösterilmeli; reklam veya sponsorluk anlaşmasına dayalı sıralamada "reklam" ibaresi zorunlu (Reklam Yönetmeliği md. 28/A).
5. **"Hazır plan" paket tur sayılmamalı.** Tek toplam fiyat, tek checkout ve "paket" adlandırması riski artırır. Türk hukukunda AB'deki "linked travel arrangement" karşılığı bulunamadı.
6. **Grup adına para toplamak MVP'de yapılamaz.** 6493 sayılı Kanun'a göre izinsiz ödeme hizmeti suçtur (1–3 yıl hapis). Masraf defteri tutmak (para hareketi olmadan) düşük riskli.
7. **Platform içi rezervasyon için A grubu seyahat acentası belgesi büyük olasılıkla gerekli.** Booking.com emsali var; 7464 sayılı Kanun'a göre konutlar ise yalnızca A grubu acentalar aracılığıyla kiralanabiliyor.
8. **ABD'deki LLM'e veri göndermek için standart sözleşme gerekiyor.** 2024 KVKK değişikliğinden sonra sürekli aktarımda açık rıza tek başına dayanak değil. Kurul'un ilan ettiği standart sözleşme değiştirilmeden kullanılmalı ve 5 iş günü içinde Kurum'a bildirilmeli.
9. **Aracıların sorumluluk muafiyeti daralıyor (marketplace fazını etkiler).** Anayasa Mahkemesi, aracı hizmet sağlayıcının sorumsuzluğunu düzenleyen 6563 md. 9(1)'i tüketici sözleşmeleri yönünden iptal etti; iptal 2 Mart 2027'de yürürlüğe giriyor.

## Risk matrisi

Risk seviyesi, MVP tasarımına göre değil, modelin kendisine göre verilmiştir. "MVP'de yapılabilir mi?" sütunu, aşağıdaki asgari gerekliliklere uyulduğunu varsayar.

| İş modeli | İlgili mevzuat | Gereken belge/lisans | Risk seviyesi ve gerekçe | MVP'de yapılabilir mi? |
| --- | --- | --- | --- | --- |
| **Affiliate yönlendirme** (Booking, Viator, GetYourGuide vb. linkleri) | 6502 md. 61–62; Reklam Yön. md. 6, 9, 22–23, 28/A, 28/B; 2634 md. 33/10 ve KTB Tebliği (konaklama kartında belge no); 7464 md. 4(1)(e); 6563 md. 6 (ileti); KVKK (çerez, izleme) | Platform için lisans gerekmiyor (varsayım). Konaklama kartları için KTB belge no doğrulaması | **Orta.** Acenta belgesi gerekmediği görüşü baskın: Seyahat Acentaları Yön. md. 17(4) acenta ürünlerine yönlendiren reklam ve ilanı tanıyor. Ancak Reklam Kurulu 2018'de Booking.com için "acenta belgesi olmadan komisyonla konaklama satışı" tespiti yapmıştı. Belge no gösterilmezse ilan başına ceza, ifşa yapılmazsa reklam cezası riski | **Evet, şartlı.** Affiliate ifşası, sıralama ölçütleri, belge no gösterimi ve "en ucuz" iddiası kullanmamak şartıyla |
| *(Ek satır)* **Weekend Radar hazır planı** (bileşenler ayrı sitelerde ayrı sözleşmelerle rezerve ediliyor) | 6502 md. 51; Paket Tur Sözleşmeleri Yön.; Seyahat Acentaları Yön. md. 5(1)(a)(1) | Satış yapılmıyor ve "her şey dahil fiyat" sunulmuyorsa gerekmiyor (varsayım) | **Orta.** Tek toplam fiyat, tek ödeme veya plana özel indirim paket tur niteliği kazandırabilir. Yönetmelikte "tur veya paket turları tanıtır, oluşturur" ifadesi acentalara münhasır faaliyetler arasında **[HUKUK-UZMAN]** | **Evet, şartlı.** Bileşen bazlı ve "tahmini" etiketli fiyat, "paket" adı yok, ayrı sözleşme beyanı var |
| **Belgeli tesisleri bilgi olarak listeleme** (tesisin kendi sitesine veya WhatsApp'ına link) | 2634 md. 5 ve 33/10; KTB Tebliği md. 3(2); 7464 md. 3–4; Reklam Yön. md. 22–23 (ücretli listelemede) | Tesisin KTB turizm işletmesi belgesi, basit konaklama belgesi veya 7464 izin belgesi. Platforma lisans gerekmiyor | **Düşük.** Belge no doğrulanıp her ilanda gösterilir ve Bakanlık uyarısına hızlı yanıt verilirse. Ücretli öne çıkarma varsa "reklam" etiketi gerekli | **Evet** |
| **Belgesiz tesisleri listeleme** | 2634 md. 33 dokuzuncu ve onuncu fıkra (7565 sayılı Kanunla eklendi); KTB Tebliği md. 3(1), 3(3); 7464 md. 4(1)(d)–(e) | Mümkün değil: tesisin belgesi şart | **Yüksek.** Açık yasak var. Platforma uyarıdan sonra 24 saat içinde kaldırılmayan her ilan için 31.372 TL (2026), izinsiz konutta konut başına 180.617 TL (2026) ceza, ayrıca erişim engeli. Rezervasyon almamak kapsam dışı bırakmıyor görünüyor **[HUKUK-UZMAN]** | **Hayır** |
| **Grup masraf kaydı (para hareketi yok)** | KVKK; 6493 md. 12 (fon hareketi olmadığı için uygulanmadığı varsayılıyor) | Gerekmiyor | **Düşük.** Platform fon tutmuyor ve transfer yapmıyor. Ödeme emri başlatma veya banka hesap bilgisi toplama yapılmamalı (6493 md. 12(1)(f)–(g)) | **Evet** |
| **Grup adına ödeme toplama** (üyelerden tahsil edip tesise aktarma) | 6493 md. 12–14, 28; 6563; tesise aracılık açısından 1618 | TCMB'den ödeme kuruluşu veya e-para kuruluşu izni, ya da lisanslı kuruluş altyapısı (alt üye işyeri veya emanet modeli) **[HUKUK-UZMAN]** | **Yüksek.** İzinsiz ödeme hizmeti 1–3 yıl hapis ve adli para cezası gerektiren bir suç | **Hayır** |
| **Platform içi rezervasyon** | 1618 md. 1, 4, 29–30; Seyahat Acentaları Yön. md. 5, 17; 7464 md. 3(5), 4(1)(d); 6502 md. 48(6); Mesafeli Sözleşmeler Yön.; 6563 (ETBİS, ETAHS, md. 1(3)); GVK 94/1-(19); 6493 | A grubu seyahat acentası işletme belgesi (TÜRSAB üyeliği, teminat, işyeri şartları). Acenta değilse ETBİS kaydı; ödeme için lisanslı ödeme kuruluşu | **Yüksek.** Belgesiz acentalığa faaliyetten men ve para cezası uygulanır. Booking.com emsali var. Konutlar yalnızca A grubu acenta aracılığıyla kiralanabilir; izinsiz konutta sözleşme başına ceza var | **Hayır** |
| **Dinamik paket** | 6502 md. 51; Paket Tur Sözleşmeleri Yön.; 1618 (zorunlu sigorta, rehber); Seyahat Acentaları Yön. md. 5(1)(a)(1), (5) | A grubu acenta belgesi, paket tur zorunlu sigortası, broşür ve sözleşme altyapısı | **Yüksek.** Düzenleyici her türlü zarardan sorumlu; tüketicinin dönme ve bedel indirimi hakları var | **Hayır** |

---

## 1. Affiliate ve reklam

### Doğrulanmış

- **Genel çerçeve:** Ticari reklam 6502 sayılı Kanun md. 61'de, haksız ticari uygulama yasağı md. 62'de düzenleniyor ([6502 konsolide](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6502.pdf), erişim: 10.12.2026). Uygulama yönetmeliği, 10.01.2015 tarihli ve 29232 sayılı RG'de yayımlanan Ticari Reklam ve Haksız Ticari Uygulamalar Yönetmeliği ([Lexpera konsolide metin](https://www.lexpera.com.tr/mevzuat/yonetmelikler/ticari-reklam-ve-haksiz-ticari-uygulamalar-yonetmeligi) (üçüncü taraf), erişim: 10.12.2026). Bu yönetmelikte:
  - **md. 6(1):** Biçimi ve mecrası ne olursa olsun bir reklamın reklam olduğu açıkça anlaşılmalı.
  - **md. 4(k) ve md. 22(1):** Örtülü reklam yasak. Tanım: reklam olduğu açıkça belirtilmeden mal, hizmet, marka veya işletme adının içerikte tanıtıcı biçimde yer alması.
  - **md. 23:** Örtülü reklamın değerlendirme ölçütleri. Biri doğrudan turizm içeriğiyle ilgili: turizm, folklor ve benzeri içeriklerde ayrıntılı iletişim bilgisine yer verilmemesi.
  - **md. 9:** Reklam veren, iddiaların doğruluğunu ispatla yükümlü. Karşılaştırmalı iddialar üniversite veya akredite/bağımsız kuruluş belgeleriyle kanıtlanmalı.
  - **md. 8:** Karşılaştırmalı reklamın şartları (doğrulanabilir özellikler, aldatıcı olmama vb.).
  - **md. 28/A (RG 01.02.2022/31737 ile eklendi):** (1) İnternette fiyat veya nitelik gibi özelliklere göre karşılaştırmalı sıralama yapılıyorsa, sıralama ölçütleri tüketicinin kolayca ulaşabileceği yerde gösterilmeli. (2) Reklam, sponsorluk veya benzeri anlaşmaya dayalı sıralama sonuçlarında "reklam" ibaresi zorunlu.
- **2026 değişikliği** (RG 01.07.2026/33297, yürürlük 01.08.2026) ([RG metni](https://www.resmigazete.gov.tr/eskiler/2026/07/20260701-9.htm), erişim: 10.12.2026):
  - **md. 28/B(1):** Değerlendirmeyi yalnızca ilgili mal veya hizmeti satın alanlar yapabilir. Satın alma doğrulaması yapılamayan mecralardan alınan değerlendirmeler yayımlanamaz. Fıkra aracı hizmet sağlayıcıları açıkça muhatap alıyor.
  - **md. 28/B(4):** Değerlendirmeler olumlu/olumsuz ayrımı yapılmadan, en az bir yıl, objektif bir ölçüte göre yayımlanır.
  - **md. 28/B(6):** Satın alması doğrulanmamış değerlendirmeler reklamda kullanılamaz.
  - **md. 28/B(8):** Satışı artırmak için doğru olmayan değerlendirme yaptırma anlaşması yasak.
  - **md. 23/A:** Sosyal medya etkileyicilerinin reklamları ayırt edilebilir olmalı; "Reklam" veya "Tanıtım" ibaresi ve reklam verenin adı yer almalı. 23/A(2), reklam verenden kazanç veya ücretsiz ürün gibi fayda sağlanan paylaşımları da kapsıyor; affiliate komisyonu bu kapsama girer.
  - **md. 18(8):** Yapay zekâ kullanımının, tüketici davranışını önemli ölçüde etkilediği durumlarda belirtilmesi zorunlu.
  - **md. 25/A:** Hedefli reklamda reklamın hangi kriterlerle gösterildiği tüketiciye sunulmalı; çocuklara profilleme ile hedefli reklam yasak.
  - **md. 28/C(1)(a):** Satıcının değerlendirmeye yanıt süresi 48 saat olarak düzenlendi. Değişiklikten önceki süre **doğrulanamadı** (özet: [alomaliye](https://www.alomaliye.com/2026/07/01/sosyal-medya-ve-indirim-reklamlarina-yeni-kurallar/) (üçüncü taraf), erişim: 10.12.2026).
- **Yaptırım (2026 tutarları)** (RG 23.12.2025/33116 Tebliğ; [6502 konsolide, ek tablo](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6502.pdf), erişim: 10.12.2026):
  - İnternet aracılığıyla yapılan aykırı reklam (md. 77(12)(e)): 1.083.706 – 10.837.065 TL.
  - Haksız ticari uygulama, ülke genelinde (md. 77(13)): 1.083.706 – 10.837.065 TL.
  - Reklam Kurulu, bildirimden sonra 24 saat içinde kaldırılmayan içerik için erişim engeli kararı verebilir (md. 77(12)).
- **Emsal 1 (Booking.com, 2018):** Bir habere göre Reklam Kurulu, Booking.com'un "en düşük fiyatlar" ve "en iyi otel fiyatlarını garanti" iddialarını, ispat belgesi sunulmadığı için yanıltıcı buldu ve reklam durdurma cezası verdi. Aynı habere göre kurul, izinli acenta belgesi olmadan komisyon sistemiyle konaklama satışını 1618 sayılı Kanun'a aykırı saydı ([karar.com, 01.03.2018](https://www.karar.com/booking-com-ve-googlea-reklam-cezasi-771997) (üçüncü taraf), erişim: 10.12.2026). Karar metni doğrulanamadı.
- **Emsal 2 (yorumlar, 2024):** Reklam Kurulu'nun 347. toplantısında (09.07.2024), turizm ve yeme-içme gibi sektörlerde sıralama koşullarını açıklamadan yorum gösteren veya satın almayanlara yorum izni veren sitelere ceza verildi ([Ticaret Bakanlığı, 22.07.2024](https://ticaret.gov.tr/haberler/ticaret-bakanligi-reklam-kuruludan-149-milyona-yakin-idari-para-cezasi), erişim: 10.12.2026).

### Varsayım

- Affiliate komisyonu alınan tesis önerileri "ticari reklam" niteliği taşıyabilir. Editoryal görünümlü bir "hafta sonu planı" içinde ifşa yapılmazsa örtülü reklam riski doğar **[HUKUK-UZMAN]**.
- Weekend Radar'ın fiyat, mesafe ve niteliğe göre sıralaması md. 28/A(1) kapsamında "karşılaştırmalı sıralama" sayılabilir.
- md. 28/B'nin, kendisi satış yapmayan bir rehber/affiliate platformuna uygulanıp uygulanmadığı belirsiz. Uygulanırsa, satın alma doğrulaması yapılamadığı için herkese açık tesis yorumu sunulamaz **[HUKUK-UZMAN]**.
- Reklam Kurulu'nun 2021 tarihli bir "Sosyal Medya Etkileyicileri Kılavuzu" olduğu biliniyor; bağlantısı ve güncel sürümü doğrulanamadı. Etiketleme kuralları 2026'da md. 23/A ile yönetmelik düzeyine taşındı (bu kısım doğrulandı).
- Reklam Kurulu'nun seyahat karşılaştırma sitelerine özgü bir "en ucuz / en uygun fiyat" ilke kararı **bulunamadı (doğrulanamadı)**.

### Öneri

- **İfşa:** Her öneri kartının yakınında ve sayfa altında şu tür bir metin: "Bazı bağlantılar affiliate bağlantısıdır; rezervasyon yaparsanız komisyon alabiliriz." Ücretli veya sponsorlu yerleşimlerde ayrıca "Reklam" etiketi.
- **Sıralama ölçütleri sayfası (md. 28/A(1)):** Hava, yol süresi, bütçe uyumu, doğrulanmış özellikler. Komisyonun sıralamaya etkisi yoksa bunu yaz; varsa açıkla.
- **Fiyat iddiaları:** "En ucuz", "en uygun" ve "fiyat garantisi" kullanma. Fiyatı "kaynak + çekildiği saat + tahmini" olarak göster.
- **Yorumlar:** MVP'de herkese açık tesis yorumu veya puanı olmasın. Onun yerine ekibin doğruladığı nitelikler: "Aralık 2026'da doğrulandı: sıcak duş var, köpek kabul ediliyor."
- **Etkileyici iş birlikleri:** md. 23/A etiketlerini sözleşmeye yaz.
- **Yapay zekâ:** AI ile üretilen reklam görsellerinde ve metinlerinde md. 18(8) kapsamında ifşa yap.

### Açık soru

- md. 28/A(2)'deki "reklam" ibaresi, ücretli yerleşim olmayan ama komisyon getiren organik listelerde de gerekir mi?
- md. 28/B, grup içi (kapalı, herkese açık olmayan) yorumlara uygulanır mı?
- Booking.com hakkındaki 2018 Reklam Kurulu kararının tam metni ve sonraki yargı süreci ne?

---

## 2. E-ticaret aracılığı (6563)

### Doğrulanmış

Kaynak, aksi belirtilmedikçe [6563 konsolide](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6563.pdf) (erişim: 10.12.2026).

- **Tanımlar (md. 2(1)):**
  - (d) **Aracı hizmet sağlayıcı:** "Başkalarına ait iktisadi ve ticari faaliyetlerin yapılmasına elektronik ticaret ortamını sağlayan gerçek ve tüzel kişiler."
  - (f) **Elektronik ticaret aracı hizmet sağlayıcı (ETAHS):** Pazar yerinde elektronik ticaret hizmet sağlayıcıların mal veya hizmetleri için "sözleşme yapılmasına ya da sipariş verilmesine imkân sağlayan" aracı.
  - (i) **Net işlem hacmi:** Pazar yerinde düzenlenen fatura değerlerinin toplamı (iptal ve iadeler hariç).
- **Seyahat acentası istisnası (md. 1(3), 7416 sayılı Kanunla eklendi):** 1618 sayılı Kanun'a göre yetkilendirilen seyahat acentaları ve 6493 sayılı Kanun'a göre yetkilendirilen ödeme kuruluşları, "münhasıran yetkilendirildikleri konularda" ETAHS veya ETHS sayılmaz.
- **Yönetmelik** (RG 29.12.2022/32058) ([RG metni](https://www.resmigazete.gov.tr/eskiler/2022/12/20221229-5.htm), erişim: 10.12.2026):
  - md. 2(2) aynı istisnayı tekrarlıyor.
  - İlan siteleri, yönlendirme siteleri ve fiyat karşılaştırma siteleri ne kapsam dışı bırakılmış ne de ayrıca tanımlanmış.
  - md. 15(1)(ı): ETAHS, sıralama ve tavsiye parametrelerini aracılık sözleşmesinde belirtmek zorunda.
- **ETBİS kaydı:** Ticaret Bakanlığı SSS'sine göre sözleşme yapılmasını veya sipariş verilmesini sağlayan hizmet sağlayıcılar ve aracı hizmet sağlayıcılar, faaliyete başlamadan önce ETBİS'e kaydolmak zorunda. Yalnızca e-posta, telefon veya SMS ile kurulan sözleşmeler tebliğ kapsamı dışında; sanal POS altyapısı sağlayıp sipariş imkânı sunmayanların da yükümlülüğü yok ([SSS](https://ticaret.gov.tr/ic-ticaret/sikca-sorulan-sorular/elektronik-ticaret); [ETBİS duyurusu](https://ticaret.gov.tr/duyurular/elektronik-ticaret-bilgi-sistemine-etbis-kayit-ve-bildirim-esaslari), erişim: 10.12.2026). Dayanak: Elektronik Ticaret Bilgi Sistemi ve Bildirim Yükümlülükleri Hakkında Tebliğ (2017).
  - **Ceza:** SSS, md. 12/1-(d)'yi gösteriyor. Bu bent için 2026 tablosundaki tutar her aykırılık başına 28.620 – 286.206 TL. SSS'de yazan tutar güncel tabloyla örtüşmüyor.
- **Lisans eşiği (ek md. 4):** Kanundaki nominal eşik, bir takvim yılında net işlem hacmi **10 milyar TL ve** işlem sayısı **100.000** üstü olan ETAHS. Eşikler her yıl ETBİS verilerine göre artırılıyor (ek md. 4(6)).
  - Ticaret Bakanlığı'nın 27.02.2026 duyurusuna göre 2025 sonu itibarıyla e-ticaret hacmindeki yıllık değişim %48,07. Güncel tablo yalnızca görsel olarak yayımlandığı için okunamadı ([duyuru](https://ticaret.gov.tr/duyurular/6563-sayili-elektronik-ticaretin-duzenlemesi-hakkinda-kanundaki-parasal-esiklerin-guncellenmesine-iliskin-aciklama), erişim: 10.12.2026).
  - Bir üçüncü taraf tabloda "orta ölçek" eşiği 53.475.366.450 TL'den 79.180.975.103 TL'ye çıkmış görünüyor ([alomaliye](https://www.alomaliye.com/2026/03/13/6563-sayili-elektronik-ticaretin-duzenlemesi-hakkinda-kanunda-yer-alan-parasal-esikler-guncellendi/) (üçüncü taraf), erişim: 10.12.2026). Bu rakamın hangi fıkraya karşılık geldiği **doğrulanamadı**.
- **Tevkifat:**
  - **Dayanak:** GVK md. 94/1-(19), 7524 sayılı Kanun md. 4 ile eklendi.
  - **Oran:** %1 (21.12.2024 tarihli ve 9284 sayılı Cumhurbaşkanı Kararı). Kanun %25 öngörüyor; Cumhurbaşkanı oranı sıfıra indirebilir veya artırabilir.
  - **Yürürlük:** 01.01.2025.
  - **Matrah:** KDV ve konaklama vergisi hariç bedel.
  - **Yükümlüler:** 6563 kapsamındaki faaliyetleri nedeniyle hizmet sağlayıcılara ödeme yapan aracı hizmet sağlayıcılar ve ETAHS.
  - **Kapsam dışı:** Vergi mükellefi olmayanlara, muaf esnafa ve basit usul mükelleflerine yapılan ödemeler vb.
  - Kaynak: Gelir Vergisi Genel Tebliği Seri No 330 (RG 30.12.2024/32768, 2. mükerrer) ([Lexpera](https://www.lexpera.com.tr/resmi-gazete/metin/gelir-vergisi-genel-tebligi-seri-no-330) (üçüncü taraf), erişim: 10.12.2026).
- **AYM E.2024/187, K.2026/42 (12.02.2026):**
  - 6563 md. 9(1) "tüketici sözleşmeleri" yönünden iptal edildi. Bu fıkra, aracı hizmet sağlayıcıyı hizmet sağlayıcının içeriğinden ve mal/hizmetinden sorumlu tutmuyordu. İptal 02.03.2027'de yürürlüğe giriyor (mevzuat.gov.tr dipnotu).
  - Aynı kararla 6502 md. 48(6)(d)'deki "…ile 11 inci…" ibaresi de iptal edildi.
  - RG tarihi bir üçüncü taraf kaynağa göre 02.06.2026, sayı 33268 ([alomaliye](https://www.alomaliye.com/2026/06/02/aymden-e-ticarette-araci-hizmet-saglayicilarin-sorumluluguna-iliskin-iptal-karari/amp/) (üçüncü taraf), erişim: 10.12.2026).
- **AYM E.2024/229, K.2026/35 (RG 30.04.2026/33239):**
  - 6502 md. 47/A'daki (doğrudan satış) "yönetmelik" ibareleri iptal edildi; iptal 30.01.2027'de yürürlüğe giriyor.
  - 6563 ek md. 4(7)(b)–(c) ve geçici md. 2(5)–(6)'daki lisans ücreti indirimlerine yönelik iptal talepleri reddedildi.
  - **Lisans eşikleriyle ilgisi yok** ([alomaliye](https://www.alomaliye.com/2026/04/30/anayasa-mahkemesinin-e-2024-229-sayili-karari-6502-6563-ve-3621-sayili-kanunlar-hk/) (üçüncü taraf), erişim: 10.12.2026).

### Varsayım

- Rezervasyon ve siparişin partner sitede tamamlandığı salt yönlendirme modeli, ETAHS tanımına girmiyor gibi görünüyor, çünkü platform sözleşme veya sipariş imkânı sağlamıyor. Bu durumda lisans, ek md. 1–2 yükümlülükleri ve ETBİS kaydı büyük olasılıkla gündeme gelmez.
- Ancak md. 2(1)(d)'deki genel "aracı hizmet sağlayıcı" tanımı geniş. 7464 md. 4(1)(e) de doğrudan bu tanıma atıf yapıyor; bu yüzden platform o yönden "aracı" sayılabilir **[HUKUK-UZMAN]**.
- **Tevkifat:** Affiliate modelde tesise ödeme yapılmadığı için uygulanmaz. Marketplace fazında uygulanır. Platform A grubu acenta olarak çalışırsa, 6563 md. 1(3) nedeniyle tevkifat kapsamı dışında kalıp kalmayacağı belirsiz **[HUKUK-UZMAN]**.
- AYM K.2026/42 sonrasında marketplace fazında tüketiciye karşı sorumluluk genişleyecek; kapsamını yargı kararları belirleyecek.

### Öneri

- MVP'de site içinde sipariş, sözleşme veya ödeme alınmasın. Akış: "Rezervasyonu X sitesinde tamamla."
- Affiliate rehberin ETBİS kaydı gerekip gerekmediği konusunda Ticaret Bakanlığı'ndan yazılı görüş alınabilir.
- Marketplace fazından önce tasarlanması gerekenler: ETBİS kaydı, aracılık sözleşmesinin zorunlu unsurları (Yönetmelik md. 15), %1 tevkifat akışı, ödeme kuruluşu entegrasyonu ve AYM K.2026/42 sonrası sorumluluk modeli.

### Açık soru

- Yalnızca yönlendirme yapan bir meta-arama/affiliate sitesinin ETBİS kaydı zorunlu mu?
- 2026 eşik tablosundaki rakamlar hangi fıkralara karşılık geliyor? (Lisans açısından MVP'yi etkilemiyor.)

---

## 3. Seyahat acentalığı

### Doğrulanmış

Kaynak, aksi belirtilmedikçe [1618 konsolide](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.1618.pdf) (erişim: 10.12.2026) ve Seyahat Acentaları Yönetmeliği (RG 05.10.2007/26664; [TÜRSAB'ın yayımladığı 2021 tarihli konsolide metin](https://www.tursab.org.tr/assets/assets/uploads/yonetmelikler/seyahat-acentalari-yonetmeligi.pdf), erişim: 10.12.2026; bu metin 2024 değişikliğini içermiyor).

- **Tanımlar (1618 md. 1):**
  - (e) **Seyahat acentası:** Kâr amacıyla turistlere bilgi vermeye, paket tur ve tur oluşturmaya, "turizm amaçlı konaklama, ulaştırma, gezi, spor ve eğlence hizmetlerini görmeye yetkili" ticari kuruluş.
  - (d) **Tur:** Tanıtma ve ulaştırmayı birlikte kapsayan, tek fiyatla satılan ve 24 saatten kısa süren ticari faaliyet.
- **Belge zorunluluğu (md. 4):** Türkiye'de seyahat acentalığı faaliyeti için Bakanlıktan işletme belgesi zorunlu; belge yalnızca tüzel kişilere veriliyor.
- **Gruplar:** Kanun md. 3 ve Yönetmelik md. 7 A, B ve C grubunu sayıyor. Yalnızca A grubu tüm acentalık hizmetlerini yapabiliyor.
- **Teminat:** 1618 md. 10(e) ve Yönetmelik md. 30'a göre nominal tutarlar A grubu 7.000, B grubu 6.000, C grubu 5.000 YTL; her şube için bu tutarın %25'i. Bakanlık tutarları yeniden değerleme ile artırabiliyor. **2026 tutarı doğrulanamadı.**
- **Yaptırımlar:**
  - md. 29: Belgesiz acentalık yapan, mülki amir tarafından derhal faaliyetten men edilir.
  - md. 30: Belge almadan acenta faaliyetinde bulunana 2.000 – 5.000 TL idari para cezası (nominal; 2026 tutarı doğrulanamadı).
  - md. 27: Yanıltıcı reklam (md. 19) dahil çeşitli aykırılıklarda idari para cezası ve belge iptali.
- **Münhasır hizmetler (Yönetmelik md. 5(1)(a)):** "Tüketiciye yönelik olarak bir bedel karşılığında" acentalığa münhasır hizmetlerin acenta olmayanlarca yapılması yasak. Bunlar arasında:
  - (1) "programa bağlı ya da programsız gecelemeli veya gecelemesiz yurt içi/yurt dışı tur veya paket turları **tanıtır, oluşturur**, pazarlar veya satar"
  - (2) Ulaştırma rezervasyonu ve bilet satışı
  - (4) Transfer
  - (5) Konaklama, gezi ve eğlence gibi hizmetleri içeren paket tur veya turların düzenlenmesi ve satışı
- **Acentalık sayılmayanlar (md. 6(1)(b)):** Konaklama ve benzeri işletmelerin kendi ürünlerini pazarlaması ve satması.
- **Online satış kanalları (md. 17(2)–(5), RG 14.01.2021/31364):**
  - Acentanın online satış kanalında acenta hizmetleri dışında faaliyet yürütülemez.
  - Acenta ürünleri, acenta dışı mal ve hizmet satılan e-ticaret alanlarında satışa sunulamaz. Ancak acentalar bu alanlara "reklam ve ilan verebilir"; kullanıcılar bu alanlardan acentanın online satış kanalına bağlanabilir.
  - Belge numarası ve unvan açılış sayfasında gösterilmeli; kanallar Bakanlığa ve TÜRSAB'a bildirilmeli.
- **2024 değişikliği (RG 26.07.2024/32613, md. 17(3)'e eklenen cümleler):** Acenta, 2634 kapsamındaki konaklama tesislerinin ve 7464 kapsamındaki konutların belge numaralarını Bakanlık veri tabanından doğrulayıp satış ve pazarlamada göstermek zorunda; belgesiz tesis ve konutları pazarlayıp satamaz ([alomaliye](https://www.alomaliye.com/2024/07/26/seyahat-acentalari-yonetmeliginde-degisiklik-26-07-2024/) (üçüncü taraf), erişim: 10.12.2026). KTB'nin 31.12.2025 tarihli Tebliği (md. 3(5)) aynı yasağı 1618 md. 19 ve 27'deki yaptırımlara bağlıyor (Bölüm 4).
- **Konut kiralama (7464 md. 3(5)):** Kiraya veren dışındaki kişilerin yürüttüğü turizm amaçlı konut kiralamaları "münhasıran" A grubu seyahat acentaları aracılığıyla yapılabilir ([7464](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.7464.pdf), erişim: 10.12.2026).
- **Booking.com emsali:** TÜRSAB'ın haksız rekabet davasında Booking.com'un Türkiye faaliyetleri tedbiren durduruldu; habere göre itirazlar 2018 itibarıyla reddedilmişti ([Diken, 11.07.2018](https://www.diken.com.tr/?p=585764) (üçüncü taraf), erişim: 10.12.2026). 2018 tarihli Reklam Kurulu kararı haberi için Bölüm 1'e bakın. Davanın güncel durumu **doğrulanamadı**.

### Varsayım

- **Affiliate yönlendirme:** Platform satış yapmadığı ve tüketiciden bedel almadığı için acenta belgesi gerektirmiyor gibi görünüyor. Yönetmelik md. 17(4)'teki "reklam ve ilan verebilir … online satış kanallarına bağlanabilir" ifadesi de yönlendirme modelini tanıyor. Ancak Booking emsalinde "komisyon sistemiyle konaklama satışı" acentalık sayılmıştı; komisyon almak tartışma yaratabilir **[HUKUK-UZMAN]**.
- **Platform içi rezervasyon:** Konaklama veya aktivitenin platformda satılması (kendi adına ya da tesis adına tahsilatla) büyük olasılıkla acentalık faaliyeti; A grubu belge gerekir **[HUKUK-UZMAN]**.
- **Hazır plan:** md. 5(1)(a)(1)'deki "tanıtır, oluşturur" ifadesi hazır planı münhasır faaliyete yaklaştırabilir. Belirleyici olan "tüketiciye yönelik" ve "bir bedel karşılığında" şartları. Tüketiciden bedel alınmaması lehimize bir argüman **[HUKUK-UZMAN]**.
- B ve C grubu belgelerin bugün hâlâ verilip verilmediği **doğrulanamadı**.

### Öneri

- **MVP:** Satış yok, acenta belgesi yok. Türk acentalarla (ör. TÜRSAB üyesi OTA'lar) affiliate ilişki kurulursa her ürünün hangi acentaya ait olduğu ile acentanın unvanı ve belge numarası gösterilsin.
- **Marketplace fazı için iki seçenek:**
  - (a) Kendi A grubu acentasını kurmak. Gerekenler: tüzel kişilik, md. 17(1)'deki işyeri şartları (fiziki işyeri ve dışarıdan görülebilir tabela dahil), teminat, TÜRSAB üyeliği ve paket tur zorunlu sigortası.
  - (b) Lisanslı bir acentayla iş birliği. md. 17(3)'e göre acentanın online satış kanalında acenta dışı faaliyet yürütülemiyor; grup planlama ve sohbet gibi işlevleri olan bir platform bu yüzden sorun çıkarabilir **[HUKUK-UZMAN]**.

### Açık soru

- md. 17(1)'deki fiziki işyeri şartı yalnızca online çalışan bir girişime nasıl uygulanır?
- Tek başına aktivite rezervasyonu (kano, rafting) münhasır faaliyet mi? md. 5 listesinde tek başına aktivite yok; ancak ulaştırma içeriyorsa "tur" tanımına girer.

---

## 4. Belgesiz tesis ve platform sorumluluğu

### Doğrulanmış

- **Belge zorunluluğu (2634 md. 5):** İşyeri açma ve çalışma ruhsatı alan konaklama işletmeleri, ruhsat tarihinden itibaren **altı ay** içinde KTB'den turizm işletmesi belgesi almak zorunda. Süre 7464 md. 13 ile "bir yıl"dan "altı ay"a indirildi ([2634 konsolide](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.2634.pdf), erişim: 10.12.2026).
  - **Geçici md. 19 (7464 ile eklendi):** 7464 öncesinde ruhsat almış ve henüz belgesi olmayan işletmeler üç ay içinde başvurmak ve altı ay içinde belge almak zorundaydı. Alamayanlar faaliyette bulunamaz ve ruhsatları iptal edilir.
- **Basit konaklama turizm işletmesi belgesi (md. 3(1)(n), geçici md. 11):** 2021'de bir yıllık başvuru penceresiyle getirildi.
  - AYM E.2021/100, K.2024/174 kararıyla md. 5'in yedinci fıkrası ile geçici md. 11'in üçüncü ve dördüncü fıkraları (ve başka hükümler) iptal edildi; iptal 24.12.2025'te yürürlüğe girdi.
  - İptal edilen fıkraların içeriği konsolide metinde görünmüyor.
- **7565 sayılı Kanun md. 7:** Kabul tarihi 20.11.2025; mevzuat.gov.tr listesine göre yürürlük 05.12.2025 (RG tarihi ayrıca açılamadı). 2634 md. 33'e iki fıkra ekledi:
  - **Dokuzuncu fıkra (işletmeye):** Belgesiz konaklama işletmesinin elektronik ortamda tanıtım, pazarlama veya satış amacıyla ilan vermesi halinde, işletmeye mülki amir tarafından **her bir ilan için 25.000 TL** idari para cezası.
  - **Onuncu fıkra (platforma):** "Konaklama işletmelerinin elektronik ticaretine **ve tanıtımına** imkân sağlayanlar", belge numaralarını Bakanlık veri tabanından doğrulayarak faaliyetlerinde göstermek zorunda.
    - Ceza kimlere uygulanıyor: Geçerli belge numarasına yer vermeyenler ile belgesiz işletmelerin e-ticaretine ve tanıtımına imkân sağlayıp Bakanlık uyarısına rağmen içeriği 24 saat içinde çıkarmayanlar.
    - Tutar: **her bir ilan için 25.000 TL**.
    - Ayrıca Bakanlık içeriğin çıkarılmasına veya erişimin engellenmesine karar verir ve kararı Erişim Sağlayıcıları Birliği'ne gönderir. Karar 24 saat içinde sulh ceza hâkiminin onayına sunulur; hâkim 48 saat içinde karar verir.
  - Tutarlar her yıl yeniden değerleme oranıyla artıyor. **2026 tutarı: ilan başına 31.372 TL.** Kaynak: KTB'nin 23.12.2025 tarihli yazısını aktaran sirküler ([İMEAK DTO](https://www.denizticaretodasi.org.tr/tr/sirkuler/turizm-tesvik-kanunu-kapsaminda-2026-yilinda-uygulanacak-idari-para-cezalari-23483) (üçüncü taraf), erişim: 10.12.2026).
- **KTB Tebliği (RG 31.12.2025/33124)** ([RG metni](https://www.resmigazete.gov.tr/eskiler/2025/12/20251231-7.htm), erişim: 10.12.2026):
  - **md. 3(1):** Belgesiz işletmelerin ve izinsiz konutların elektronik ortamda **tanıtımı**, pazarlaması ve satışı yasaktır.
  - **md. 3(2):** Seyahat acentaları dahil, ilan verilirken belge numarası Bakanlık veri tabanından doğrulanmalı ve ilanda kolayca görülebilir olmalı.
  - **md. 3(3):** Geçerli belge numarası olmayan ilanlarda ve belgesiz işletmelerin aracı, içerik veya yer sağlayıcı aracılığıyla yer aldığı tanıtımlarda iki aşamalı yaptırım uygulanır. İşletmeye md. 33'ün dokuzuncu fıkrası uygulanır. Platforma önce Bakanlık uyarısı gider; içerik 24 saat içinde kaldırılmazsa onuncu fıkra uygulanır.
  - **md. 3(4):** Konutlarda 7464 md. 4(1)(e) uygulanır.
  - **md. 3(5):** Acentalar belgesiz tesis ve konut satamaz.
- **7464 sayılı Kanun** (RG 02.11.2023/32357; md. 1–6 yürürlük 01.01.2024) ([7464](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.7464.pdf), erişim: 10.12.2026):
  - **Kapsam:** Konutun en fazla 100 gün süreyle kiralanması.
  - **İzin şartları:** İzin belgesi ve plaket zorunlu; binadaki tüm kat maliklerinin oybirliğiyle kararı gerekiyor.
  - **Yaptırımlar (md. 4(1), nominal):**
    - (a) İzinsiz kiraya verene konut başına 100.000 TL.
    - (d) İzinsiz konutun kiralanmasına aracılık edene sözleşme başına 100.000 TL.
    - (e) Bu faaliyetlerin e-ticaretine ve tanıtımına imkân sağlayan ve uyarıya rağmen içeriği 24 saat içinde çıkarmayan, 6563'te tanımlanan aracı hizmet sağlayıcıya konut başına 100.000 TL. Ayrıca içerik çıkarma veya erişim engeli kararı verilir; karara uyulmazsa konut başına 100.000 TL daha.
  - **2026 tutarı:** Bu bentlerin her biri için 180.617 TL. Kaynak: KTB'nin 19.12.2025 tarihli yazısını aktaran sayfa ([alomaliye](https://www.alomaliye.com/?p=194477) (üçüncü taraf), erişim: 10.12.2026).
- **Kamping tanımı:** Turizm Tesislerinin Niteliklerine İlişkin Yönetmelik (31.05.2019 tarihli ve 1134 sayılı CK; RG 01.06.2019/30791) ([metin](https://www.mevzuat.gov.tr/MevzuatMetin/21.5.1134.pdf), erişim: 10.12.2026):
  - **md. 36(1):** Kampingler doğal güzelliği olan yerlerde kurulan, müşterilerin "genellikle kendi imkânlarıyla" konakladığı, **en az on üniteli** tesisler.
  - Kampçı ünitesi çadır, çadır-araba, karavan, motokaravan veya bungalov olabilir. **Bungalov sayısı toplam ünitelerin %20'sini aşamaz** ve bungalovlarda mutfak düzenlemesi yapılamaz.
  - **md. 36(2)–(3):** Orman rejimine tabi tahsisli alanlardaki konaklama amaçlı mesire yerleri ve konaklamalı orman parkları için ayrı kurallar var (bu tesislerde en fazla 30 bungalov). Sabit yapı içermeyen türler 29.08.2024 tarihli ve 8864 sayılı CK ile eklendi.
- **Lüks çadır (glamping):** Lüks Çadır Tesisleri Nitelikler Yönetmeliği (RG 23.09.2022/31962). En fazla 49 ünite, üniteler arasında en az 20 metre, temelsiz ve kalıcı yapı içermeyen tesisler ([metin](https://www.mevzuat.gov.tr/MevzuatMetin/yonetmelik/7.5.39733.pdf); [KTB listesi](https://teftis.ktb.gov.tr/TR-267808/yonetmelikler.html), erişim: 10.12.2026).
- **Orman alanlarında kamp (2634 ek md. 5, 7464 ile değişik):** Orman sayılan alanlarda yalnızca çadır ve karavan içeren kamp alanları için Orman Genel Müdürlüğü kiralama yapabilir.
- **Sportif faaliyetler (2634 md. 33):** İzinsiz turizm amaçlı sportif faaliyette bulunanlara mülki amir tarafından 10.000 TL (nominal) ceza.
- **Belge sorgulama:** KTB YİGM sayfası, "Bakanlık belgeli ve Bakanlığa başvurusu olan tesisler" için bir arama sayfasına bağlantı veriyor (ktb.gov.tr/genel/searchhotelgenel.aspx); veriler Turizm İstatistikleri Sistemi'nden geliyor ([YİGM Turizm Tesisleri](https://yigm.ktb.gov.tr/TR-9579/turizm-tesisleri.html), erişim: 10.12.2026). Sayfa bu aracı "belge numarası doğrulama" aracı olarak tanımlamıyor; araç ayrıca test edilmedi.

### Varsayım

- **Kritik soru: belgesiz tesisi "bilgi + iletişim linki" olarak listelemek risk taşır mı?** Büyük olasılıkla evet, yüksek risk. md. 33'ün onuncu fıkrası "satış"ı değil "**tanıtımına** imkân sağlama"yı yaptırıma bağlıyor. Tebliğ md. 3(1) de tanıtımı açıkça yasaklıyor. Rezervasyon almamak veya komisyon almamak, metne göre kapsam dışı bırakmıyor.
- Link veya iletişim bilgisi içermeyen, ticari olmayan editoryal bir anma farklı değerlendirilebilir. Ancak Reklam Yönetmeliği md. 23, turizm içeriğinde ayrıntılı iletişim bilgisi verilmesini örtülü reklam ölçütleri arasında sayıyor **[HUKUK-UZMAN]**.
- Belediyeden ruhsatı olan ama KTB belgesi olmayan bir tesis, md. 5'teki altı aylık süre geçtiyse "belgesiz" sayılır **[HUKUK-UZMAN]**.
- **Arz riski:** Yalnızca bungalovlardan oluşan küçük tesisler kamping tanımına (en az 10 ünite, en fazla %20 bungalov) uymayabilir. Bu tesislerin hangi türde belge alabileceği belirsiz; basit konaklama başvuru penceresi kapandı. Pilot bölgelerdeki arzın önemli bir kısmı bu yüzden listelenemeyebilir.
- Milli park veya Orman Genel Müdürlüğü yönetimindeki kamp alanları KTB belgesi yerine kendi mevzuatlarına tabi olabilir. md. 33'ün onuncu fıkrasının bunlara nasıl uygulanacağı belirsiz.
- md. 33'ün onuncu fıkrası belgeli otelleri de kapsıyor. Bu nedenle affiliate otel kartlarında (Booking vb.) da belge numarası gösterilmesi gerekebilir.

### Öneri

- **Listeleme kuralı:** MVP'de yalnızca geçerli KTB turizm işletmesi belgesi, basit konaklama turizm işletmesi belgesi veya 7464 izin belgesi olan konaklamalar listelensin.
- **Belge no gösterimi:** Belge numarası hem kartta hem detay sayfasında görünsün.
- **Kanıt arşivi:** Doğrulama tarihi, kaynağı ve ekran görüntüsü saklansın; doğrulama periyodik olarak tekrarlansın.
- **Belgesiz tesisler:** "Belge başvurusu yapıldı" gibi bir ara statü olmasın. Bu tesislere listelenmeme gerekçesi ve belge sürecine dair bilgi verilebilir; bu ileride bir onboarding fırsatı da olabilir.
- **Bakanlık uyarıları:** Sürekli izlenen bir iletişim kanalı (KEP, e-posta) kurulsun. Runbook hedefi: uyarıdan sonra 1 saat içinde içeriği yayından kaldırmak (yasal süre 24 saat).
- **Aktivite sağlayıcıları:** Turizm amaçlı sportif faaliyet izni bilgisi toplansın ve varsa gösterilsin.

### Açık soru

- Kanundaki "Bakanlık veri tabanı" tam olarak hangisi; bir API'si var mı? 7464 izin numaraları için herkese açık bir sorgulama aracı var mı?
- md. 33'ün onuncu fıkrasında "belge numarasına yer vermeyenler" için de uyarı ve 24 saat şartı var mı, yoksa uyarı şartı yalnızca belgesiz işletmeler için mi? Cümle yapısı iki yöne de okunabiliyor.
- AYM K.2024/174 ile iptal edilen md. 5 yedinci fıkrası ve geçici md. 11 fıkraları neydi? 24.12.2025 sonrasında mevcut basit konaklama belgelerinin durumu ne?

---

## 5. Paket tur

### Doğrulanmış

- **Tanım (6502 md. 51(1)):** Paket tur sözleşmesi, paket tur düzenleyicileri veya aracılarının; ulaştırma, konaklama ve bunlara bağlı olmayan diğer turizm hizmetlerinden **en az ikisini** "birlikte, her şeyin dâhil olduğu fiyatla" sattığı veya satmayı vaat ettiği ve 24 saatten uzun süren ya da gecelik konaklama içeren sözleşmedir ([6502](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6502.pdf), erişim: 10.12.2026).
- **md. 51(2):** Turun ayrıntılarının düzenleyici, aracı veya **tüketici tarafından belirlenmiş olması** ya da hizmetlerin **ayrı ayrı faturalandırılması** halinde de madde uygulanır.
- **Diğer yükümlülükler (md. 51):** Broşür verme (4), sözleşme nüshası verme (5), tüketicinin dönme hakkı (6), bedel indirimi (7). Düzenleyici sözleşmenin hiç veya gereği gibi ifa edilmemesinden doğan **her türlü zarardan** sorumludur (8); 1618'deki zorunlu sigorta hükümleri saklıdır.
- **Paket Tur Sözleşmeleri Yönetmeliği** (RG 14.01.2015/29236) ([metin](https://ticaret.gov.tr/data/5d42aa1613b87632542a2db3/7116bd5e841e481e2e7c32f8146646d4.pdf), erişim: 10.12.2026):
  - md. 2(2)(a) kanundaki ayrı faturalandırma kuralını tekrarlıyor.
  - md. 4(b) "başka turizm hizmetleri"ni sayıyor: araç kiralama, kültürel/turistik yer gezdirme, gösteri, konser veya spor faaliyetlerinin düzenlenmesi ya da izletilmesi, rehberlik.
  - md. 4(d)–(e) aracı ve düzenleyiciyi tanımlıyor; md. 5 broşür, md. 6 sözleşme zorunluluğunu düzenliyor.
- **"Linked travel arrangement" karşılığı:** AB'deki bu kavramın karşılığı 6502 md. 51'de ve Yönetmelik md. 2 ile 4'te **bulunamadı** (metinler okundu). 2024–2026 arasında Paket Tur Yönetmeliği'nde değişiklik de bulunamadı; ancak bu arama sınırlı kaldı.
- **Mesafeli Sözleşmeler Yönetmeliği ile ilişki:** Paket turlar o yönetmeliğin kapsamı dışında (md. 2(2)(f)); kendi rejimine tabi (Bölüm 6).
- **Rehber şartı (1618 md. 10(a)):** Paket turlarda rehber bulundurma zorunluluğu var; yalnızca tek otelde konaklama ve o otele ulaşımı içeren turlar hariç.

### Varsayım

- **Hazır plan:** Bileşenleri ayrı sitelerde ayrı sözleşmelerle rezerve edilen, fiyatı platform tarafından paketlenmeyen ve satılmayan bir plan önerisi büyük olasılıkla paket tur değildir; "her şeyin dâhil olduğu fiyatla satış veya satış vaadi" unsuru eksik. md. 51(2)'deki ayrı faturalandırma kuralı, birlikte satılan hizmetler için yazılmış.
- **Riski artıran tasarım unsurları:**
  - Tek bir toplam fiyat ("kişi başı 2.950 TL, her şey dahil")
  - Tek tıkla birden fazla rezervasyon
  - Plana özel indirim
  - Bileşenlerden birini platformun kendisinin satması
  - "Paket" veya "tur" adlandırması
  - **[HUKUK-UZMAN]**
- Konaklama + aktivite (ör. kano turu) birleşimi "başka turizm hizmeti" şartını karşılar. Bu ikisi birlikte satılırsa paket tur olur.
- **AB:** "Linked travel arrangement" kavramı Direktif 2015/2302 md. 3(5)'te ([EUR-Lex](https://eur-lex.europa.eu/eli/dir/2015/2302/oj), erişim: 10.12.2026; metin bu çalışmada okunamadı). Genel bilgiye göre aynı seyahat için ayrı sözleşmelerle alınan hizmetler tek bir ziyaret veya temas noktasında seçildiğinde ya da hedefli yönlendirmeyle (ilk rezervasyondan sonraki 24 saat içinde) alındığında, aracıya iflas koruması ve bilgilendirme yükümlülüğü getiriyor. AB açılışında Weekend Radar'ın "plan içi linkler" akışı bu tanıma yakın düşebilir. **Doğrulanmalı.**

### Öneri

- **Fiyat gösterimi:** Bileşen fiyatları ayrı ayrı, kaynağıyla ve "tahmini" etiketiyle gösterilsin. Toplam yalnızca "tahmini bütçe hesabı" olarak sunulsun; "her şey dahil" ifadesi kullanılmasın.
- **Bilgilendirme:** "Bu plan bir paket tur değildir; her rezervasyon ilgili sağlayıcıyla ayrı bir sözleşmedir."
- **Adlandırma:** "Paket", "tur" ve "paket fiyat" kelimeleri kullanılmasın; "plan" veya "öneri" kullanılsın.
- **Dinamik paket:** A grubu acenta belgesi, zorunlu sigorta ve paket tur sözleşme/broşür altyapısı kurulmadan yapılmamalı.

### Açık soru

- Grup planında organizatörün bütün bileşenleri planlayıp kişi başı maliyeti paylaştırması, organizatörü veya platformu "paket tur düzenleyicisi" yapar mı?
- Türk mahkemeleri, tüketicinin kendi kurduğu ama platformun önerdiği kombinasyonlara md. 51(2)'yi nasıl uyguluyor? Bu konuda içtihat araştırılmadı.

---

## 6. Mesafeli satış ve tüketici

*Bu bölüm platform içi rezervasyon fazını ilgilendiriyor. Affiliate modelde mesafeli sözleşme partner siteyle kurulur.*

### Doğrulanmış

- **Cayma hakkı istisnası:** Mesafeli Sözleşmeler Yönetmeliği (RG 27.11.2014/29188) md. 15(1)(g). Taraflarca aksi kararlaştırılmadıkça tüketici şu sözleşmelerde cayma hakkını kullanamaz: "Belirli bir tarihte veya dönemde yapılması gereken, konaklama, eşya taşıma, araba kiralama, yiyecek-içecek tedariki ve eğlence veya dinlenme amacıyla yapılan boş zamanın değerlendirilmesine ilişkin sözleşmeler" ([RG metni](https://resmigazete.gov.tr/eskiler/2014/11/20141127-6.htm), erişim: 10.12.2026).
- **Kapsam dışı sözleşmeler (md. 2(2)):** (e) konut kiralama, (f) paket turlar, (g) devre mülk ve devre tatil, (h) yolcu taşıma (bazı bilgilendirme hükümleri saklı).
- **Ön bilgilendirme (md. 5(1)):** Hizmetin temel nitelikleri; satıcının kimliği ve MERSİS numarası; iletişim bilgileri; vergiler dahil toplam fiyat; ödeme ve ifa bilgisi; cayma hakkının koşulları **ve kullanılamayacağı durumlar**; tüketici hakem heyeti ve mahkemeye başvuru imkânı.
- **2022 değişikliği** (RG 31932, Ağustos 2022; yürürlük 01.10.2022) ([RG kopyası](https://www.turmob.org.tr/arsiv/mbs/resmigazete/31932-1.pdf) (üçüncü taraf kopyası), erişim: 10.12.2026):
  - md. 4: "Aracı hizmet sağlayıcı" (satıcı veya sağlayıcı adına mesafeli sözleşme kurulmasına aracılık eden) ve "platform" tanımları eklendi.
  - md. 5(7): Aracı, ön bilgilendirmeden satıcıyla birlikte müteselsilen sorumlu.
  - md. 12/A: Aracı hizmet sağlayıcının yükümlülükleri; bedel tahsil eden aracının iade yükümlülükleri.
  - md. 20: Kayıtların üç yıl saklanması.
- **Kanun düzeyi (6502 md. 48(6)):** Aracı hizmet sağlayıcının sorumlulukları (a)–(f) bentlerinde sayılıyor. AYM K.2026/42 ile (d) bendindeki "…ile 11 inci…" ibaresi iptal edildi; iptal 02.03.2027'de yürürlüğe giriyor ([6502](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6502.pdf), erişim: 10.12.2026).

### Varsayım

- MVP'de (affiliate modelde) sözleşme platformun sisteminde kurulmadığı için platform, Mesafeli Sözleşmeler Yönetmeliği'ndeki "aracı hizmet sağlayıcı" tanımına girmeyebilir **[HUKUK-UZMAN]**.
- 7464 kapsamındaki kısa süreli konut kiralamasının md. 2(2)(e)'deki "konut kiralama" istisnasına girip girmediği belirsiz **[HUKUK-UZMAN]**.
- 2022'den sonra Mesafeli Sözleşmeler Yönetmeliği'nde md. 15(1)(g)'yi etkileyen başka bir değişiklik olup olmadığı tam **doğrulanamadı**.

### Öneri

Platform içi faza geçerken hazırlanması gerekenler:

- Ön bilgilendirme şablonu
- Cayma hakkının kullanılamayacağının açıkça bildirilmesi
- Tesisin iptal politikasının gösterimi
- Kalıcı veri saklayıcısıyla (e-posta vb.) sözleşme teyidi
- Üç yıllık kayıt saklama

### Açık soru

- Aynı plan içinde bazı bileşenlerde cayma hakkı varken (ör. ekipman kiralama) bazılarında yoksa, bilgilendirme nasıl kurgulanmalı?

---

## 7. Ödeme ve masraf paylaşımı

### Doğrulanmış

Kaynak: [6493 konsolide](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6493.pdf) (erişim: 10.12.2026).

- **Ödeme hizmetleri (md. 12(1)):** Ödeme hesabının işletilmesi, para transferi, ödeme aracının ihracı ve kabulü, para havalesi, fatura ödemelerine aracılık, (f) ödeme emri başlatma hizmeti, (g) hesap bilgisi hizmeti vb.
- **Ödeme hizmeti sayılmayanlar (md. 12(2)):** (b) "Ödeme işleminin, gönderen ya da alıcı namına mal veya hizmet pazarlığına ya da alım satımına yetkili olan ticari temsilci aracılığıyla yapılması."
- **Kim sunabilir (md. 13(2)):** Banka ve ödeme hizmeti sağlayıcısı dışındaki kişiler ödeme hizmeti sunamaz.
- **Ödeme kuruluşu (md. 14):** TCMB izni gerekir; anonim şirket olma, kurucu nitelikleri gibi şartlar var.
- **İzinsiz faaliyet (md. 28):** İzin almadan ödeme kuruluşu veya e-para kuruluşu gibi faaliyet göstermek **1–3 yıl hapis ve 5.000 güne kadar adli para cezası** gerektirir. Ticaret unvanında, belgelerde veya reklamlarda böyle bir izlenim yaratmak da aynı cezaya tabi. İş yeri iki ila altı ay, tekrarda sürekli olarak kapatılabilir.
- **6563 md. 1(3):** 6493'e göre yetkilendirilenler, münhasır alanlarında ETAHS sayılmaz ([6563](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6563.pdf), erişim: 10.12.2026).

### Varsayım

- **Masraf defteri:** Kim ne harcadı, kim kime ne borçlu gibi yalnızca kayıt tutan bir defter (Splitwise tipi), fon hareketi olmadığı için ödeme hizmeti değildir.
- **Banka uygulamasına yönlendirme:** Kullanıcıyı IBAN ve tutar bilgisiyle kendi bankacılık uygulamasına yönlendirmek de büyük olasılıkla ödeme hizmeti değildir.
- **Ödeme emri başlatma ve hesap bilgisi:** Platformun kullanıcının hesabından ödeme emri başlatması (md. 12(1)(f)) veya hesap bilgisi toplaması (md. 12(1)(g)) lisans gerektirir **[HUKUK-UZMAN]**.
- **Grup adına toplama:** Üyelerden para toplayıp tesise aktarmak, fon kabulü ve transferi demektir; ödeme hizmeti sayılır. Ticari temsilci istisnasının (md. 12(2)(b)) dar yorumlanması muhtemel; AB'deki karşılığının nasıl yorumlandığı bu çalışmada doğrulanamadı **[HUKUK-UZMAN]**.
- **Lisanslı kuruluş modeli:** Lisanslı bir ödeme/e-para kuruluşu üzerinden "pazaryeri / alt üye işyeri" veya emanet (escrow) modelinde fonlar lisanslı kuruluşta kalır. TCMB'nin bu modele ilişkin ikincil düzenlemeleri bu çalışmada **doğrulanamadı** **[HUKUK-UZMAN]**.
- **Organizatörün kendi toplaması:** Grup organizatörünün kendi banka hesabına arkadaşlarından para toplaması bireysel bir işlemdir. Platform fonları yönlendirmediği sürece platform için risk oluşturmaz.

### Öneri

- **MVP:** Platform para tutmaz ve ödeme başlatmaz. Sunulacaklar: "kim kime borçlu" hesabı, "ödendi" işaretleme, isteğe bağlı olarak kullanıcının kendi IBAN'ını grupla paylaşması (KVKK aydınlatmasıyla).
- **Dil:** md. 28(2)'deki "izlenim yaratma" suçu nedeniyle "cüzdan", "bakiye", "ödeme hesabı" gibi ifadeler kullanılmasın.
- **Sonraki faz:** Lisanslı bir ödeme kuruluşuyla entegrasyon tasarlansın. Tesis tarafında tevkifat ve fatura akışı da birlikte ele alınsın (Bölüm 2).

### Açık soru

- TCMB'nin alt üye işyeri ve pazaryeri modeline ilişkin güncel kuralları ne?
- Grup ödemesi senaryosunda tesis "elektronik ticaret hizmet sağlayıcı" sayılır mı?

---

## 8. KVKK

### Doğrulanmış

Kaynak, aksi belirtilmedikçe [6698 konsolide](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6698.pdf) (erişim: 10.12.2026).

- **2024 değişikliği:** 7499 sayılı Kanun (kabul 02.03.2024) md. 6, 9 ve 18'i değiştirdi; yürürlük 01.06.2024. Eski md. 9(1), yeni hükümle birlikte 01.09.2024'e kadar uygulanmaya devam etti (geçici md. 3).
- **Özel nitelikli veri (md. 6):**
  - (1) Liste: ırk, etnik köken, siyasi düşünce, felsefi inanç, din, mezhep, kılık kıyafet, dernek/vakıf/sendika üyeliği, sağlık, cinsel hayat, ceza mahkûmiyeti, biyometrik ve genetik veri. **Konum verisi listede yok.**
  - (3) İşleme şartları: açık rıza, kanunlarda açıkça öngörülme, alenileştirme, bir hakkın tesisi vb.
  - (4) Kurul'un belirlediği yeterli önlemlerin alınması şart.
- **Yurt dışına aktarım (md. 9):**
  - **(1)** md. 5 veya 6'daki şartlardan biri ve aktarım yapılacak ülke için **yeterlilik kararı**.
  - **(4)** Yeterlilik kararı yoksa uygun güvencelerden biri: bağlayıcı şirket kuralları, **Kurul'un ilan ettiği standart sözleşme**, yazılı taahhütname ve Kurul izni vb. Ayrıca ilgili kişinin aktarılan ülkede de haklarını kullanabilmesi ve etkili kanun yollarına başvurabilmesi gerekiyor.
  - **(5)** Standart sözleşme imzalandıktan sonra **5 iş günü** içinde Kurum'a bildirilir.
  - **(6)** Yeterlilik kararı ve uygun güvence yoksa, yalnızca **arızi** olmak kaydıyla şu hallerde aktarım yapılabilir: (a) açık rıza, (b) sözleşmenin ifası vb.
- **Aktarım Yönetmeliği** (RG 10.07.2024/32598) ([RG metni](https://www.resmigazete.gov.tr/eskiler/2024/07/20240710-2.htm), erişim: 10.12.2026):
  - md. 14(3): Standart sözleşme metni **değiştirilmeden** kullanılmalı.
  - md. 14(5): Bildirim 5 iş günü içinde fiziki olarak, KEP ile veya Kurul'un belirlediği diğer yollarla yapılır.
  - md. 16(1): Arızi aktarım "düzenli olmayan, tek veya birkaç sefer gerçekleşen, süreklilik arz etmeyen" aktarım.
  - md. 2(1): Yönetmelik veri işleyenlere de uygulanır.
- **İdari para cezaları (md. 18, nominal):**

  | Aykırılık | Nominal aralık |
  | --- | --- |
  | Aydınlatma yükümlülüğü | 5.000 – 100.000 TL |
  | Veri güvenliği | 15.000 – 1.000.000 TL |
  | VERBİS kayıt ve bildirim | 20.000 – 1.000.000 TL |
  | Standart sözleşmenin bildirilmemesi (7499 ile eklendi) | 50.000 – 1.000.000 TL |

  2026 tutarları **doğrulanamadı**. Kurul'un cezalarına karşı idare mahkemesinde dava açılıyor (7499 ile değişti).
- **VERBİS (md. 16):** Kişisel veri işleyenler, işlemeye başlamadan önce Veri Sorumluları Siciline kaydolmak zorunda. Kurul, objektif kriterlere göre kayıt istisnası getirebiliyor.
- **Aydınlatma (md. 10 ve Aydınlatma Tebliği, RG 10.03.2018)** ([Tebliğ](https://www.resmigazete.gov.tr/eskiler/2018/03/20180310-5.htm), erişim: 10.12.2026):
  - Tebliğ md. 6: Veri ilgili kişiden elde edilmediyse aydınlatma (a) makul bir süre içinde, (b) veri iletişim için kullanılacaksa ilk iletişimde, (c) veri aktarılacaksa en geç ilk aktarımda yapılır.
  - Tebliğ md. 5(f): Aydınlatma ve açık rıza **ayrı ayrı** yapılmalı.
- **Kişisel/ev içi istisna (md. 28(1)(a)):** Gerçek kişilerin tamamen kendileri veya aynı konutta yaşayan aile fertleriyle ilgili faaliyetleri, üçüncü kişilere verilmemek ve veri güvenliği sağlanmak kaydıyla Kanun kapsamı dışında.
- **Ticari elektronik ileti ve İYS** ([6563](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6563.pdf), erişim: 10.12.2026):
  - md. 6: Ticari elektronik ileti ancak önceden onay alınarak gönderilebilir. Alınan hizmetle ilgili değişiklik, kullanım ve bakım iletileri için ayrıca onay gerekmez; esnaf ve tacirlere onaysız gönderilebilir.
  - md. 8: Alıcı her zaman reddedebilir; gönderim üç iş günü içinde durdurulmalı.
  - md. 11(5): İleti Yönetim Sistemi'ne (İYS) aktarılmayan onaylar geçersiz.
  - Ceza (md. 12/1-(a), 2026): 2.859 – 14.309 TL.

### Varsayım

- **Doğrulanamayan Kurum içerikleri:** kvkk.gov.tr açılamadığı için aşağıdakiler **doğrulanamadı**:
  - **VERBİS istisna eşikleri.** Bilinen kriterler: çalışan sayısının 50'den az olması, belirli bir yıllık mali bilanço eşiğinin altında kalınması ve ana faaliyetin özel nitelikli veri işleme olmaması. Güncel TL eşiği doğrulanamadı.
  - **Kurul'un ABD için yeterlilik kararı:** Bu çalışmada bulunamadı. Varsayım: yok.
  - **Kurum rehberleri:** KVKK'nın Çerez Uygulamaları Hakkında Rehberi (2022) ve üretken yapay zekâya ilişkin yayınları olduğu biliniyor; içerik ve bağlantıları doğrulanamadı.
  - **İhlal bildirimi:** 72 saatlik veri ihlali bildirim süresi (bir Kurul kararına dayanıyor) doğrulanamadı.
- **ABD'deki LLM:**
  - Kullanıcı mesajları kişisel veri içerebilir: isim, konum, grup üyelerinin adları. "Annem yürüyemiyor" gibi ifadelerle sağlık verisi, yani özel nitelikli veri de gelebilir.
  - Sürekli API çağrısı md. 16(1)'e göre "arızi" sayılmaz. Bu yüzden md. 9(6)(a)'daki açık rıza **düzenli aktarımın dayanağı olarak kullanılamaz**.
  - Gerekenler: veri sorumlusundan veri işleyene türünde Kurul standart sözleşmesi ve 5 iş günü içinde bildirim.
  - Pratik engel: Sağlayıcının Türk standart sözleşmesini **hiç değiştirmeden** imzalaması gerekiyor; büyük sağlayıcılar buna yanaşmayabilir **[HUKUK-UZMAN]**.
  - AB'deki sunuculara aktarım da yurt dışı aktarımdır; AB için de yeterlilik kararı doğrulanamadı.
- **Davet edilen üçüncü kişiler:** Grup organizatörünün kendisi md. 28(1)(a)'daki kişisel istisnaya girebilir; ancak platform bu verinin veri sorumlusudur. Hukuki sebep meşru menfaat ya da sözleşmenin kurulmasıyla doğrudan ilgili olma olabilir **[HUKUK-UZMAN]**. Aydınlatma ilk iletişimde yapılmalı (Tebliğ md. 6(b)).
- **Davet mesajları:** Platformun gönderdiği davet SMS'i veya e-postası, pazarlama içeriği taşıyorsa ticari elektronik ileti sayılabilir; o zaman onay ve İYS gerekir **[HUKUK-UZMAN]**.
- **Konum verisi:** Özel nitelikli değil ama hassas. "Çıkış noktası ve menzil" için tek seferlik, yaklaşık konum yeterli.

### Uygulama (25.12.2026; 0093)

- Sahip KVKK kararlarını devretti; en temkinli seçenekler uygulandı. Envanter, saklama ve imha politikası, başvuru ve ihlal süreci: [57-kvkk-envanteri.md](57-kvkk-envanteri.md). Avukat incelemesi yapılmadı **[HUKUK-UZMAN]**.
- Beş yasal sayfa (`/aydinlatma`, `/gizlilik`, `/cerezler`, `/kosullar`, `/iletisim`) gerçek sürelerle, hukuki sebeplerle ve başvuru yoluyla yazıldı; taslak notu duruyor. Veri sorumlusunun bilgisi panelden girilir; girilmeden "henüz girilmedi" yazar.
- Aydınlatma onaya bağlanmaz: kayıtta yalnız hizmet sözleşmesi kabul edilir, aydınlatma metni ayrı cümlede gösterilir.
- Yukarıdaki "72 saat" ve "VERBİS eşiği" satırları artık ikincil kaynakla bilinir (57 §1, §5); birincil metin hâlâ okunamadı.

### Öneri

- **Temel belgeler:** Aydınlatma metni; açık rıza gereken işlemler için ayrı onay; çerez yönetimi (zorunlu olmayan çerezler için rıza); saklama ve imha politikası; veri işleyen sözleşmeleri.
- **LLM katmanı:**
  - LLM'e giden metinde kişisel veriyi maskelemek veya takma adlandırmak (isim, telefon ve tam adres yerine yer tutucu).
  - Sağlayıcıyla Türk standart sözleşmesini imzalamak ve 5 iş günü içinde Kurum'a bildirmek.
  - Sağlayıcının eğitim amaçlı veri kullanımının kapalı olduğunu sözleşmeyle güvenceye almak.
- **Davet modeli:** Platformun üçüncü kişilere SMS göndermesi yerine organizatörün "paylaş linki"ni kendi WhatsApp'ından göndermesi. Bu hem KVKK hem İYS riskini azaltır.
- **İYS:** Pazarlama iletisi göndermeden önce onay alınsın ve İYS'ye kayıt yapılsın. İşlem iletileri ile pazarlama iletileri ayrı tutulsun.
- **VERBİS:** İstisnaya girilip girilmediği şirket kurulunca değerlendirilsin.

### Açık soru

- Hangi standart sözleşme türü ve hangi imza ve bildirim süreci uygulanmalı? Maskeleme ve anonimleştirme, aktarım rejimini tamamen dışarıda bırakmaya yeter mi?
- Davet edilen kişilerin verisi için hukuki sebep ne? Bu kişiler davetten sonra platforma katılmazsa veri ne zaman silinmeli?

---

## 9. Yapay zekâ

### Doğrulanmış

- **Türkiye'deki AI'a özgü sektörel hükümler** (Reklam Yönetmeliği, RG 01.07.2026) ([RG metni](https://www.resmigazete.gov.tr/eskiler/2026/07/20260701-9.htm), erişim: 10.12.2026):
  - md. 18(8): Reklamda yapay zekâ veya insandan ayırt edilemeyen dijital karakter kullanımı, tüketici davranışını önemli ölçüde etkiliyorsa belirtilmeli.
  - md. 27(12): Gerçek kişilerin AI ile üretilmiş dijital kopyalarıyla, gerçeğe aykırı şekilde deneyimleme veya tavsiye izlenimi veren reklamlar yasak.
- **AB AI Act** (Tüzük 2024/1689), Article 50 ([madde özeti](https://artificialintelligenceact.eu/article/50/) (üçüncü taraf), erişim: 10.12.2026):
  - **50(1):** Doğrudan insanlarla etkileşen sistemler, kişinin bir AI ile etkileştiğini bilmesini sağlamalı (bu açıkça belli değilse).
  - **50(2):** Sentetik metin, ses veya görüntü üreten sistemlerin sağlayıcıları çıktıyı makine tarafından okunabilir biçimde işaretlemeli. Standart düzenlemeye yardımcı olan veya girdiyi esaslı biçimde değiştirmeyen sistemler istisna.
  - **50(4):** Kamuyu bilgilendirme amacıyla yayımlanan AI üretimi metin ifşa edilmeli; insan editoryal kontrolünden geçmiş içerik istisna.
  - **50(5):** Bilgi en geç ilk etkileşimde verilmeli.
- **AI Act tarihleri** (üçüncü taraf takvim, son güncelleme 31.08.2026) ([takvim](https://artificialintelligenceact.eu/implementation-timeline/), erişim: 10.12.2026):

  | Tarih | Uygulanmaya başlayan |
  | --- | --- |
  | 02.02.2025 | Yasaklar ve AI okuryazarlığı |
  | 02.08.2025 | Genel amaçlı AI (GPAI) kuralları |
  | 02.08.2026 | Article 50 dahil tüzüğün geri kalanı |
  | 02.12.2026 | 02.08.2026'dan önce piyasaya sürülmüş sentetik içerik sistemlerinin 50(2) uyumu |
  | 02.12.2027 | Annex III yüksek riskli sistemler |
  | 02.08.2028 | Annex I yüksek riskli sistemler |

- **GDPR:**
  - Art. 3(2): AB'de yerleşik olmayan bir veri sorumlusu, AB'deki kişilere mal veya hizmet sunuyorsa ya da AB'deki davranışlarını izliyorsa GDPR'a tabidir ([gdpr-info, Art. 3](https://gdpr-info.eu/art-3-gdpr/) (üçüncü taraf), erişim: 10.12.2026).
  - Art. 27: Bu durumdaki veri sorumlusu AB'de yazılı olarak bir temsilci atamalı. İstisna: arızi olan, büyük ölçekli özel nitelikli veri içermeyen ve düşük riskli işleme ([gdpr-info, Art. 27](https://gdpr-info.eu/art-27-gdpr/) (üçüncü taraf), erişim: 10.12.2026).

### Varsayım

- **Türkiye'de genel AI kanunu:** Bu çalışmada yasalaşmış bir genel yapay zekâ kanunu **bulunamadı**. 2024'te TBMM'ye bir "Yapay Zekâ Kanunu Teklifi" sunulduğu biliniyor; güncel durumu **doğrulanamadı** (web arama kotası doldu).
- **AI Act ertelemeleri:** Yüksek riskli sistemlerin tarihlerini öne alan veya erteleyen AB düzenlemesinin ("Digital Omnibus") resmi metni **doğrulanamadı**.
- **Risk sınıfı:** Weekend Radar öneri sistemi, AI Act'in yüksek riskli listelerinde yer almıyor gibi görünüyor (doğrulanmadı).
- **50(2) uygulanır mı:** LLM'in ürettiği plan metinlerinin 50(2) kapsamında işaretlenmesi gerekip gerekmediği, platformun "sağlayıcı" mı "kullanıcı (deployer)" mı sayıldığına bağlı **[HUKUK-UZMAN]**.

### Öneri

- **Türkiye'de de (iyi uygulama):** Sohbet arayüzünde "AI asistanı" etiketi; fiyat ve müsaitlik yalnızca araç (tool) çıktılarından gelsin; AI'ın yazdığı plan metinlerinde görünür bir not.
- **AB açılışı için hazırlık listesi:**
  - Article 50 uyumu
  - GDPR temsilcisi
  - Veri işleme sözleşmeleri (DPA)
  - AB–ABD veri aktarım dayanağı
  - Paket Seyahat Direktifi'ndeki "linked travel arrangement" analizi (Bölüm 5)

### Açık soru

- AB açılışında AI Act'in kendisi dışında, öneri ve sıralama şeffaflığına ilişkin AB düzenlemeleri (P2B Tüzüğü, DSA, Omnibus Direktifi) ne getiriyor? Bunlar bu çalışmada incelenmedi.

---

## 10. İçerik ve yer sağlayıcılık (5651)

### Doğrulanmış

Kaynak: [5651 konsolide](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.5651.pdf) (erişim: 10.12.2026).

- **Tanımlar (md. 2(1)):** (f) içerik sağlayıcı, (m) yer sağlayıcı ("hizmet ve içerikleri barındıran sistemleri sağlayan veya işleten"), (s) sosyal ağ sağlayıcı (7253 sayılı Kanunla eklendi).
- **md. 3:** İçerik, yer ve erişim sağlayıcıları tanıtıcı bilgilerini sitelerinde güncel olarak bulundurmak zorunda. Aykırılıkta 2.000 – 50.000 TL (nominal).
- **md. 4:** İçerik sağlayıcı, kullanıma sunduğu içerikten sorumlu.
- **md. 5:**
  - (1) Yer sağlayıcı, yer sağladığı içeriği kontrol etmek veya hukuka aykırılık araştırmakla yükümlü değil.
  - (2) md. 8 ve 9'a göre haberdar edilince içeriği yayından çıkarmakla yükümlü.
  - (3) Trafik bilgilerini, yönetmelikte belirlenecek bir yıl ile iki yıl arasındaki süre boyunca saklamakla yükümlü.
- **md. 9:** AYM E.2020/76, K.2023/172 kararıyla iptal edildi (iptal, kararın yayımlanmasından dokuz ay sonra yürürlüğe girdi). Özel hayatın gizliliğine ilişkin md. 9/A yürürlükte.
- **Ek md. 4:** Türkiye'den günlük erişimi 1 milyonu aşan yurt dışı kaynaklı sosyal ağ sağlayıcılara temsilci atama vb. yükümlülükler getiriyor. MVP için ilgisiz.

### Varsayım

- Grup sohbeti ve kullanıcı yorumları bakımından platform **yer sağlayıcı**; kendi ürettiği plan ve tesis içerikleri bakımından **içerik sağlayıcı** (içeriğin doğruluğundan sorumlu).
- Ölçek büyüdükçe "sosyal ağ sağlayıcı" tanımına girme ihtimali var **[HUKUK-UZMAN]**.
- Yer sağlayıcılar için BTK'ya bildirim veya faaliyet belgesi yükümlülüğü olup olmadığı **doğrulanamadı**.

### Öneri

- Künye sayfası (unvan, adres, iletişim)
- Hukuka aykırı içerik bildirim ve kaldırma süreci
- Trafik loglarının saklanması
- Grup içi taciz ve spam için temel moderasyon araçları

### Açık soru

- Yer sağlayıcı yönetmeliğindeki güncel trafik bilgisi saklama süresi ve sınıflandırma ne?

---

## 01-analysis.md ve CLAUDE.md'ye göre değişenler

| Konu | 01-analysis / CLAUDE.md'deki bilgi | Bu çalışmadaki durum |
| --- | --- | --- |
| 6563 lisans eşiği | "10 milyar TL ve 100.000 işlem; eşikler her yıl güncelleniyor"; kaynak olarak AYM K.2026/35 gösterilmiş | **Kısmen düzeltme.** Rakamlar Kanun'daki (ek md. 4(1)) nominal tutarlar; Bakanlık bunları her yıl artırıyor. Üçüncü taraf tabloya göre 2025 hacmine uygulanan eşik çok daha yüksek (~79 milyar TL seviyesinde; fıkra eşleşmesi doğrulanamadı). AYM K.2026/35 eşiklerle ilgili değil: 6502 md. 47/A'yı (doğrudan satış) kısmen iptal etti ve lisans ücreti indirimlerine yönelik iptal talebini reddetti. Kaynak olarak 6563 konsolide metni gösterilmeli |
| Tevkifat | "2025'ten itibaren tevkifat var" | **Teyit ve ayrıntı.** Dayanak GVK 94/1-(19) (7524 sayılı Kanun); oran %1 (CK 9284); başlangıç 01.01.2025; matrah KDV ve konaklama vergisi hariç. Platform A grubu acenta olarak çalışırsa kapsam dışı kalıp kalmayacağı açık **[HUKUK-UZMAN]** |
| Paket tur | Ayrı faturalandırılsa da kapsama giriyor | **Teyit.** 6502 md. 51(2) ve Yönetmelik md. 2(2)(a). **Yeni:** Türk hukukunda "linked travel arrangement" karşılığı bulunamadı. Seyahat Acentaları Yönetmeliği'nde "tur veya paket turları tanıtır, oluşturur" münhasır acenta faaliyeti olarak sayılıyor |
| Belgesiz tesis | 01-analysis'te yok; arz katmanında "bir kısmı belgesiz olabilir" | **Yeni ve MVP'yi değiştiriyor.** 7565 sayılı Kanun ve 31.12.2025 tarihli KTB Tebliği: belgesiz tesislerin tanıtımı yasak; platformlar her konaklama ilanında doğrulanmış belge numarası göstermek zorunda; ilan başına 31.372 TL (2026) ceza ve erişim engeli |
| Konut (7464) | Yok | **Yeni.** Kiraya veren dışındaki kişiler konut kiralamalarına yalnızca A grubu acenta olarak aracılık edebilir; aracı hizmet sağlayıcıya konut başına 180.617 TL (2026) ceza |
| Kullanıcı yorumları | ChatGPT çıktısında platform içi yorum ve puan fikri vardı | **Yeni kısıt.** 01.08.2026'dan itibaren yalnızca satın alması doğrulanmış kişiler yorum yapabiliyor (md. 28/B) |
| Sponsorlu sonuçlar | "Açıkça işaretlenmesi" doğru bulunmuştu | **Teyit ve genişletme.** md. 28/A: sıralama ölçütlerinin gösterilmesi de zorunlu |
| Aracı sorumluluğu | Yok | **Yeni (marketplace fazı).** AYM K.2026/42 ile 6563 md. 9(1), tüketici sözleşmeleri yönünden 02.03.2027 itibarıyla iptal |
| Platform içi rezervasyon | "Hukuki yapı netleşince" | **Netleşme.** Büyük olasılıkla A grubu acenta belgesi gerekiyor. Booking.com emsali (TÜRSAB davası ve 2018 Reklam Kurulu kararı) var |

---

## Avukata sorulacak sorular

Öncelik sırasıyla.

1. **Belgesiz tesis listeleme:** Rezervasyon almayan ve komisyon almayan bir bilgi/rehber sitesi, 2634 md. 33'ün onuncu fıkrasındaki "konaklama işletmelerinin … **tanıtımına** imkân sağlayanlar" kapsamına girer mi? Belgesiz bir bungalovu link veya iletişim bilgisi vermeden editoryal olarak anmak farklı değerlendirilir mi?
2. **Belge numarası yükümlülüğü:** Affiliate otel kartları (Booking vb.) için de KTB belge numarası göstermek zorunlu mu? "Bakanlık veri tabanı" hangisi ve doğrulama nasıl belgelenir? Belge numarası göstermemek uyarı olmadan doğrudan cezaya yol açar mı?
3. **Hazır plan ve paket tur:** Bileşen fiyatları ve tahmini "kişi başı toplam" gösterilen, rezervasyonları ayrı sitelerde yapılan bir plan, 6502 md. 51 anlamında paket tur sayılır mı? Seyahat Acentaları Yönetmeliği md. 5(1)(a)(1)'deki "tanıtır, oluşturur" ve "bir bedel karşılığında" ifadeleri affiliate komisyonunu kapsar mı?
4. **Affiliate ve acentalık:** Affiliate modelde 1618 kapsamında acenta belgesi gerekir mi? 2018 tarihli Booking.com Reklam Kurulu kararındaki "komisyon sistemiyle konaklama satışı" yaklaşımı yönlendirme modeline uygulanabilir mi? Komisyonun tıklama başına mı rezervasyon başına mı olduğu fark yaratır mı?
5. **Platform içi rezervasyon yolu:** Kendi A grubu acentamızı kurmak mı, lisanslı bir acentayla iş birliği mi? md. 17(1)'deki fiziki işyeri şartı ve md. 17(3)'teki "online satış kanalında acenta dışı faaliyet yürütülemez" kuralı (platformda grup sohbeti ve planlama da var) nasıl aşılır?
6. **Grup ödemesi:** Lisanssız toplama 6493 md. 28 kapsamında suç oluşturur mu? md. 12(2)(b)'deki ticari temsilci istisnası uygulanabilir mi? Lisanslı ödeme kuruluşu üzerinden alt üye işyeri veya emanet modelinin şartları ne? Organizatörün kendi IBAN'ına topladığı, bizim yalnızca kayıt tuttuğumuz model güvenli mi?
7. **ABD'deki LLM:** Hangi standart sözleşme türü kullanılmalı? Sağlayıcının sözleşmeyi değiştirmeden imzalaması pratikte nasıl sağlanır? Maskeleme veya anonimleştirme aktarım rejimini dışarıda bırakır mı? Açık rızanın hiçbir rolü kalmadı mı?
8. **Davetler:** Davet edilen üçüncü kişilerin telefon ve e-postası için hukuki sebep ne? Platformun gönderdiği davet "ticari elektronik ileti" sayılır mı ve İYS gerekir mi?
9. **Yorumlar:** md. 28/B, kendisi satış yapmayan bir rehber/affiliate platformuna ve kapalı grup içi yorumlara uygulanır mı?
10. **Aracı hizmet sağlayıcı statüsü:** Platform 6563 md. 2(1)(d) anlamında "aracı hizmet sağlayıcı" sayılır mı (bu, 7464 md. 4(1)(e)'nin uygulanmasını belirliyor)? ETBİS kaydı gerekli mi?
11. **Aktivite sağlayıcıları:** Kano, rafting ve yamaç paraşütü gibi aktivite sağlayıcılarının hangi izinlere (Turizm Amaçlı Sportif Faaliyet Yönetmeliği) sahip olması gerekiyor? İzinsiz bir sağlayıcıyı listelemenin platform açısından sonucu ne?
12. **Tesis belge türleri:** Kamping tanımına uymayan bungalov tesisleri hangi belgeyi alabilir? Milli park ve Orman Genel Müdürlüğü kamp alanları md. 33'ün onuncu fıkrası açısından nasıl değerlendirilir? AYM K.2024/174'ün basit konaklama belgelerine etkisi ne?
13. **Marketplace sorumluluğu:** AYM K.2026/42'den sonra (02.03.2027) marketplace'in tüketiciye karşı sorumluluğu nasıl şekillenir? Sözleşmelere hangi rücu hükümleri konmalı?
14. **Vergi:** Platform A grubu acenta olarak çalışırsa tesise yaptığı ödemelerde GVK 94/1-(19) tevkifatı uygulanır mı?
15. **Mesafeli sözleşmeler:** 7464 kapsamındaki konut kiralamaları Mesafeli Sözleşmeler Yönetmeliği md. 2(2)(e)'deki "konut kiralama" istisnasına girer mi? md. 15(1)(g)'deki cayma istisnası grup rezervasyonlarında nasıl uygulanır?
16. **AB açılışı:** GDPR temsilcisi, AI Act Article 50'de sağlayıcı/kullanıcı ayrımı, Paket Seyahat Direktifi'ndeki "linked travel arrangement", P2B ve DSA yükümlülükleri.
17. **VERBİS:** Şirket kuruluşu aşamasında güncel kayıt istisnasına girilip girilmediği.

---

## MVP için hukuki asgari gereklilikler

**Arz ve listeleme**

1. Yalnızca geçerli KTB turizm işletmesi belgesi, basit konaklama turizm işletmesi belgesi veya 7464 izin belgesi olan konaklamaları listele. Belgesiz tesis yok; "başvurusu var" gibi bir ara statü de yok.
2. Her konaklama ilanında (affiliate otel kartları dahil) belge numarasını görünür göster. Numarayı Bakanlık veri tabanından doğrula; doğrulama tarihini ve kanıtını sakla; periyodik olarak yeniden doğrula.
3. Bakanlık uyarıları için sürekli izlenen bir kanal (KEP adresi, e-posta) kur. Kaldırma runbook'u hazırla: hedef 1 saat, yasal üst sınır 24 saat.
4. Aktivite sağlayıcılarından izin ve belge bilgisini topla.

**Ürün ve arayüz**

5. Satış, sipariş veya ödeme yok. Rezervasyon her zaman partner sitede tamamlanır.
6. Planda fiyatlar bileşen bazında, kaynağıyla, çekildiği saatle ve "tahmini" etiketiyle gösterilsin. Tek "her şey dahil" fiyat, tek checkout ve "paket/tur" adlandırması olmasın. "Bu plan paket tur değildir; her rezervasyon ayrı bir sözleşmedir" bilgilendirmesi yer alsın.
7. Affiliate ifşası, ücretli yerleşimlerde "Reklam" etiketi ve erişilebilir bir sıralama ölçütleri sayfası (md. 28/A).
8. "En ucuz", "en uygun" ve "fiyat garantisi" iddiaları kullanılmasın.
9. Herkese açık tesis yorumu veya puanı olmasın. Onun yerine ekip tarafından doğrulanmış nitelikler gösterilsin.
10. Masraf paylaşımı yalnızca kayıt olarak sunulsun. Ödeme başlatma ve banka hesabı bağlama yok; "cüzdan" veya "bakiye" dili kullanılmasın.

**Veri ve iletişim**

11. KVKK temel belgeleri: aydınlatma metni, ayrı açık rıza akışları, çerez yönetimi, saklama ve imha politikası, veri işleyen sözleşmeleri, VERBİS değerlendirmesi.
12. LLM katmanında kişisel veri maskeleme; ABD sağlayıcısıyla Kurul standart sözleşmesi ve 5 iş günü içinde bildirim. Bu tamamlanmadan gerçek kullanıcı verisi gönderilmesin.
13. Davetler organizatörün paylaştığı link üzerinden gitsin; platform üçüncü kişilere doğrudan SMS veya e-posta göndermesin.
14. Pazarlama iletileri için önceden onay ve İYS kaydı. İşlem iletileri pazarlama içeriği taşımasın.
15. Sohbet arayüzünde AI etiketi. AI ile üretilen reklamlarda md. 18(8) kapsamında ifşa.

**Şirket ve platform**

16. 5651 için künye (tanıtıcı bilgiler) sayfası, içerik bildirim ve kaldırma süreci, trafik loglarının saklanması.
17. Affiliate program şartlarına uyum (Booking, Viator vb.). Bunların kullanım şartları ayrıca incelenmedi.

---

## Doğrulanamayanlar (özet)

**Kurum sitelerine erişilemediği için (kvkk.gov.tr, EUR-Lex)**

- VERBİS istisnasının güncel TL eşiği ve dayandığı Kurul kararı.
- KVKK'nın çerez rehberi ve üretken yapay zekâ yayınlarının içeriği.
- 72 saatlik ihlal bildirim süresi.
- KVKK Kurulu'nun herhangi bir yeterlilik kararı olup olmadığı.
- AB Paket Seyahat Direktifi md. 3(5) ve md. 19'un resmi metni.

**Web arama kotası dolduğu için**

- Türkiye'de yapay zekâ kanun teklifinin güncel durumu.
- AI Act tarihlerini değiştiren AB düzenlemesinin resmi metni.
- Booking.com–TÜRSAB davasının güncel durumu ve 2018 Reklam Kurulu kararının tam metni.
- Reklam Kurulu'nun seyahat karşılaştırma sitelerine özgü "en ucuz" kararları.
- Sosyal Medya Etkileyicileri Kılavuzu'nun bağlantısı.
- TCMB'nin alt üye işyeri ve pazaryeri düzenlemeleri.

**Diğer**

- 6563 eşik tablosunun fıkra eşleşmesi (tablo görsel olarak yayımlandı).
- 7565 sayılı Kanun'un RG tarihi.
- 1618'deki teminat ve belgesiz acentalık cezasının 2026 tutarları; KVKK idari para cezalarının 2026 tutarları.
- B ve C grubu acenta belgelerinin bugün hâlâ verilip verilmediği.
- Mesafeli Sözleşmeler Yönetmeliği'nde 2022 sonrası değişiklik olup olmadığı.
- AYM K.2024/174 ile iptal edilen 2634 hükümlerinin içeriği.
