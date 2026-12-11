# 31 — Grup gezisi kullanıcı yolculuğu: 12 kişilik İğneada hafta sonu

Tarih: 11 Aralık 2026 · Hazırlayan: Claude · Faz 2 · Durum: İlk tur onaylandı (11.12.2026)

> Bu doküman yeni bir web kaynağı kullanmadı. Olgular [30-prd.md](30-prd.md) (bağlayıcı) ve Faz 0/1 dokümanlarından geliyor; Faz 0/1 kaynaklarına **erişim: 10.12.2026**. Güvenlik kontrol kimlikleri red-team kataloğundan (`/Users/emre/Code/red-team`, `redteam controls`, erişim: 11.12.2026). Bu aşamada kod olmadığı için hiçbir kontrol "Geçti" değildir; hepsinin durumu **Doğrulanacak**.

**Okuma notu**

- Bu doküman, PRD'deki grup planı akışını ([30-prd.md](30-prd.md) §6.1) 12 kişilik kurgusal bir arkadaş grubunun gözünden, adım adım ve uçtan uca sınar. Amaç iki: (1) her adımda hangi ekranın, API ucunun, verinin, bildirimin ve kabul kriterinin devreye girdiğini göstermek; (2) PRD'deki boşlukları ve çelişkileri somut bir senaryoyla bulmak (§19).
- **Kurgusal içerik.** Kişiler, tesisler, aktivite operatörü, sürüş süreleri, hava tahmini ve bütün tutarlar kurgusaldır. Tesis adları "Örnek …" önekiyle yazıldı; gerçek bir tesisi temsil etmez. Belge numaraları da kurgusaldır (`ÖRN-…`).
- **Rakamlar örnek, gerçek fiyat değildir.** Bu uyarı fiyat içeren her tablonun başında tekrarlanır.
- **Gösterim:** G = gezinin başladığı gün, **10.09.2027 Cuma**. G-21 = 20.08.2027, G+7 = 17.09.2027. Saatler Europe/Istanbul. Tutarlar API ve veritabanında tam sayı **kuruş** (Ek A.7); metinde "5.874,60 TL" biçiminde.
- **Adım kartı sütunları:** No · Zaman · Kim ve ekran · Eylem · API ucu (PRD Ek A.8) · Veri (Ek A.2 varlık adları) · Bildirim (PRD §11 tablosu) · PRD hikâyesi ve kabul kriteri · Güvenlik kontrolü. "—" o sütunda bir şey olmadığını gösterir. "(boşluk)" işareti, PRD'de karşılığı olmayan bir ihtiyacı gösterir; hepsi §19'da toplanır.
- Bütün aritmetik Python 3 ile ayrıca hesaplandı ve metindeki değerlerle karşılaştırıldı (§12).

---

## Yönetici özeti

### Doğrulanmış
- PRD, grup planını büyüme motoru olarak tanımlıyor: link, misafir katılımı, RSVP, tarih ve plan oylaması, karar kilidi, kişi başı maliyet, masraf defteri ve ortak program Must ([30-prd.md](30-prd.md) Yönetici özeti, §3).
- H-3 hedefi: 12 kişilik bir grup uygulama indirmeden tarih ve yer kararı verebilmeli ve kişi başı maliyeti görebilmeli. H-4: gezi sonrası "kim kime ne kadar borçlu" listesi çıkabilmeli ([30-prd.md](30-prd.md) §1).
- İğneada, İstanbul'dan yaklaşık 225–230 km ve araçla 3–3,5 saat; OTA'larda ve yerli dizinlerde neredeyse görünmüyor ([11-turkey-supply.md](11-turkey-supply.md) §1.2; [20-competitors.md](20-competitors.md) §10 boşluk 5).
- Türkiye'de grup planlamanın fiili aracı WhatsApp; masraf tarafı Splitwise ya da Payla gibi ayrı araçlarda ([20-competitors.md](20-competitors.md) §3).

### Varsayım
- Senaryodaki 12 kişi, davranışları ve tercihleri kurgusal; kullanıcı görüşmesiyle doğrulanmadı (PRD S-13).
- Sürüş süreleri örnek rotalama çıktısıdır. Faz 0 kaynaklarındaki 3–3,5 saatlik aralığa (180–210 dk) uyacak şekilde seçildi.

### Öneri
- **Yolculuk 64 adımda, 8 aşamada uçtan uca çalışıyor.** Karar G-21'den G-16'ya 5 günde kilitleniyor (North Star hedefi ≤ 5 gün; PRD §13). 4 hesapsız misafir uygulama indirmeden katılıyor. 11 kişilik defter 7 aktif harcama ve 10 transferle sıfırlanıyor.
- **Öne çıkan hesaplar (§12):** Kişi başı tahmin karar anında 3.250–3.820 TL (N=10); manuel kalemler ve kadro değişikliğiyle 3.390–3.910 TL (N=11). Gerçekleşen ortalama 4.624,60 TL. Farkın ana nedeni yeme-içmenin GRP-09 formülünde olmaması.
- **PRD'ye 36 geri bildirim (§19).** En kritik beşi:
  1. Karar sonrası maliyet hem "sabitlenir" (§6.3) hem "anında yeniden hesaplanır" (GRP-04 AC2) deniyor.
  2. Kilitli kararın tesisi yayından kalkınca İL-01 ("hiçbir yüzeyde görünmez") ile üyelerin adres ve iletişim ihtiyacı çatışıyor **[HUKUK-UZMAN]**.
  3. GRP-09 ünite kombinasyonu tür tercihini (bungalov/çadır) bilmiyor; 12 kişiyi 4 çadır parseline yerleştiriyor.
  4. Bildirim tablosunda RSVP değişikliği, "Almadım" itirazı, oylamanın kapanması ve tesisin yeniden yayına alınması yok.
  5. Ek A.8'de misafiri hesaba yükseltme, itiraz sonrası yeniden "Gönderdim", manuel maliyet kalemi ve iki cihaz bağlama uçları yok.

### Açık soru
- PRD'deki çelişkiler (§19 J-01…J-36) Faz 3 dokümanları ([40-architecture.md](40-architecture.md), [41-data-model.md](41-data-model.md), [43-api.md](43-api.md)) yazılırken çözülmeli. Hangisinin PRD'yi değiştireceği ürün sahibinin kararı.

---

## 1. Senaryo ve bağlam

### Doğrulanmış
- **İğneada (Kırklareli, Demirköy):** İstanbul'dan yaklaşık 225 km ve 3 saat (NTV), yaklaşık 230 km ve araçla 3–3,5 saat (Gazete Oksijen). İğneada Longoz Ormanları Milli Parkı 3.155 ha; göller Erikli, Mert, Hamam, Pedina ve Saka. Mert Gölü'nde kano ve kuş gözlem kulesi var ([11-turkey-supply.md](11-turkey-supply.md) §1.2).
- **Arz:** Örneklemde İğneada'da 22 konaklama ve 1 aktivite işletmesi var. Klasik kamp alanları yalnız doğrudan kanaldan (telefon, WhatsApp) satıyor. Bağımsız yerel aktivite operatörü olarak tek işletme bulundu ([11-turkey-supply.md](11-turkey-supply.md) §1.2, §2.5, §2.6).
- **Görünürlük:** İğneada Kampyeri.org'da 1 ilan, Tatilsepeti "İstanbul'a yakın" listesinde 4 tesis; Viator, GetYourGuide, Civitatis ve Klook'ta ürün görülmedi ([20-competitors.md](20-competitors.md) §10 boşluk 5).
- **Doğrulanmayan kurallar:** Kanoda 15 Nisan–30 Haziran kuş üreme yasağı ve orman içinde kamp yasağı yalnız arama özetinden görüldü. Faz 0 önerisi: DKMP teyidi olmadan üründe gösterilmemeli ([11-turkey-supply.md](11-turkey-supply.md) §1.2).
- **Sezon:** Faz 0'a göre İğneada'da yaz sezonu güçlü, kışın arz daralıyor (aynı bölüm, Varsayım).

### Varsayım
- **Tarih seçimi:** Senaryo Eylül 2027'de geçiyor. Yaz sezonunun sonu; doğrulanmamış kano yasağı aralığının dışında. Ürünün o tarihte kapalı betada olduğu varsayıldı ([30-prd.md](30-prd.md) §14).
- **Kurgusal tesisler** (hepsi belgeli ve yayında varsayıldı; İL-01):

| Kod | Kurgusal tesis | Tür | Etiketler | Evcil hayvan | Belge (kurgusal) |
| --- | --- | --- | --- | --- | --- |
| P1 | Örnek Göl Bungalov | Bungalov + çadır parseli | `longoz`, `lakeside`, `pet_friendly`, `campfire`, `bbq`, `forest` | 1 köpek, ≤ 20 kg, ücretli | Turizm İşletmesi Belgesi, ÖRN-0001 |
| P2 | Örnek Longoz Kamp | Kamp alanı + 2 bungalov | `longoz`, `forest`, `tent_pitch`, `campfire`, `quiet`, `shower_wc` | **Bilinmiyor** (`allowed = null`) | Turizm İşletmesi Belgesi, ÖRN-0002 |
| P3 | Örnek Dere Kamp | Yalnız çadır alanı | `longoz`, `river`, `tent_pitch`, `campfire`, `pet_friendly` | Kabul | Turizm İşletmesi Belgesi, ÖRN-0003 |
| — | Örnek Kano | Aktivite (kano turu) | `watersports` | — | — |
| — | Örnek Balık Evi | Yeme-içme | — | — | — |

- **P1 ünite ve fiyat gözlemleri.** Rakamlar örnek, gerçek fiyat değildir.

| Ünite (`Unit`) | Kapasite | Adet | Hafta sonu ünite-gece fiyatı (min–max) | `basis` |
| --- | --- | --- | --- | --- |
| B4 — Göl bungalovu | 4 yetişkin | 2 | 4.800,00 – 5.600,00 TL | `per_unit_night` |
| B2 — Orman bungalovu | 2 yetişkin | 3 | 2.600,00 – 3.100,00 TL | `per_unit_night` |
| CP — Çadır parseli (kendi çadırınla) | 3 kişi | 6 | 400,00 – 550,00 TL | `per_unit_night` |
| Evcil hayvan ücreti (`petPolicy.feeKurus`) | — | — | 250,00 TL / gece (varsayım: gece başına) | — |
| Örnek Kano (aktivite) | — | — | 850,00 – 1.000,00 TL / kişi | `per_person` |

- Fiyat gözlemleri 20 gün önce "tesisle görüşme" kaynağıyla alınmış (`source = phone`); tazelik SLA'sı içinde (Ek A.6).

### Öneri
- Senaryo, PRD'nin her Must grup hikâyesini (GRP-01…GRP-10, GRP-12, GRP-14; LED-01…LED-03) en az bir kez ve en az bir olumsuz dalla çalıştıracak şekilde kuruldu. Should hikâyeler (GRP-11, GRP-13, LED-04) de dahil.
- Kriz dalları gerçekçi seçildi: belge bildirimiyle acil yayından kaldırma (ADM-06) ve gezi öncesi fırtına tahmini (RAD-06 AC2).

### Açık soru
- Kapalı betanın Eylül 2027'de açık olup olmayacağı [50-roadmap.md](50-roadmap.md)'ye bağlı. Kış senaryosu (kapalı tesisler, `season = closed`) ayrı bir yolculukla sınanmalı.

---

## 2. Kadro

### Doğrulanmış
- PRD personaları: PR-1 Organizatör "Ece", PR-2 Katılımcı "Mert", PR-3 köpekli çift "Zeynep ve Can", PR-4 kampçı grup lideri "Barış" ([30-prd.md](30-prd.md) §2). Bu dokümandaki adlar bu personalara bilerek eşlendi.
- Plan bazlı roller `organizer`, `co_organizer`, `member`, `guest`; ortak organizatör en fazla 3; plan en fazla 30 üye ([30-prd.md](30-prd.md) §6.2, GRP-02 AC4, GRP-14 AC1, Ek A.9).

### Varsayım
- Kayıtlı üyeler hesaplarını daha önceki bir planda misafirden yükselterek (ACC-03 AC2) ya da beta davet koduyla açtı.
- `memberId` değerleri UUIDv7 olduğu için katılım sırasına göre sıralanır (Ek A.7). Aşağıdaki `m01…m14` kısa adları bu sırayı temsil eder; kuruş kalanı dağıtımında (LED-01 AC3) bu sıra kullanılır.

### Öneri

**Kadro tablosu (kurgusal).** Rakamlar örnek, gerçek fiyat değildir. Bütçe tutarları yalnız üyenin kendisine görünür (GRP-05 AC2); tabloda senaryoyu izlemek için yazıldı.

| Üye | Ad | Persona | Rol | Hesap ve cihaz | Çıkış ilçesi (yaka) | Araç (`carSeats`) | Menzil | Bütçe kısıtı | Evcil | RSVP seyri | Senaryodaki işlevi |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| m01 | Ece | PR-1 | `organizer` | Kayıtlı · web (dizüstü) + mobil | Kadıköy (Anadolu) | Var (3) | 210 dk | Var: 3.500 TL esnek | — | Geliyorum | Radar araması, planı açar, kararı kilitler, kaporayı öder, rezervasyonu yapar |
| m02 | Barış | PR-4 | `co_organizer` | Kayıtlı · web | Beşiktaş (Avrupa) | Var (3) | 240 dk | — | — | Geliyorum | Kamp şablonu, plan B, kalan konaklama ödemesi; en büyük alacaklı |
| m03 | Zeynep | PR-3 | `member` | Kayıtlı · mobil | Ataşehir (Anadolu) | Var (1; köpek yer kaplıyor) | 210 dk | — | 1 köpek, orta (18 kg) | Geliyorum | Köpek şartı (`pet_friendly` zorunlu) |
| m04 | Mert | PR-2 | `guest` | **Hesapsız** · telefon (web) **ve** iş dizüstüsü (WhatsApp Web) | Şişli (Avrupa) | Yok | 240 dk | — | — | Geliyorum | İki cihazdan katılır → birleştirme; itirazlı transfer |
| m05 | Elif | — | `member` | Kayıtlı · web | Sarıyer (Avrupa) | Var (3) | 210 dk | — | — | Geliyorum | Kano operatörüyle konuşur, kanoyu öder |
| m06 | Can | PR-3 | `member` | Kayıtlı · web | Ataşehir (Anadolu) | Zeynep'in aracı | Girmedi | — | (Zeynep'le) | Geliyorum | Kısıt girmeyen üye; hatırlatmayla oy verir |
| m07 | Defne | PR-2 | `guest` | **Hesapsız**, e-posta vermedi · telefon (web) | Üsküdar (Anadolu) | Yok | 210 dk | **Var: 3.000 TL sıkı** | — | Geliyorum | En düşük bütçe; bildirimleri kaçırır, plan oyunu vermez |
| m08 | Kaan | — | `member` | Kayıtlı · mobil | Bakırköy (Avrupa) | Yok | 150 → 195 dk | — | — | Geliyorum → **Gelemiyorum** (G-5) | Menzil çatışması; linki yanlış gruba iletir; **sonradan vazgeçer** |
| m10 | Ozan | — | `member` | Kayıtlı · web | Kartal (Anadolu) | Var (3) | 210 dk | — | — | Geliyorum | Menzil sınırında (210 = 210); akşam yemeğini öder (tutar bölüşümü) |
| m11 | Tolga | — | `guest` → hesap (G+3) | **Hesapsız**, e-posta verdi · telefon (web) | Maltepe (Anadolu) | Yok | 240 dk | — | — | Geliyorum | Marketi öder (Idempotency-Key tekrarı); alacaklı olunca hesaba yükselir |
| m12 | Burcu | — | `member` | Kayıtlı · **mobil uygulama** | Beylikdüzü (Avrupa) | Yok | 210 dk | Var: 3.500 TL esnek | — | **Belki** → Geliyorum (G-12) | Belki senaryosu; mükerrer harcama girip siler; 4 transfer yapar |
| m14 | Deniz | — | `guest` | **Hesapsız** · telefon (web) | Başakşehir (Avrupa) | Yok | 240 dk | — | — | Geliyorum (G-9) | **Sonradan katılır** (kararın ardından, ikinci linkle) |

- m09 Mert'in ikinci cihazındaki mükerrer üye kaydıdır; G-19'da m04'e birleştirilir (`mergedIntoMemberId = m04`).
- m13 kadroda değildir: link yanlışlıkla büyük bir topluluğa iletilince katılan yabancıdır; G-18'de çıkarılır (§5, Y-21).
- **Özet:** 12 kişi; 1 organizatör, 1 ortak organizatör, 6 kayıtlı üye, 4 misafir (biri iki cihazlı). Avrupa yakasından 6, Anadolu yakasından 6 kişi. 6 araçsız üye (Mert, Defne, Kaan, Tolga, Burcu, Deniz). 1 köpekli üye. 1 vazgeçen (Kaan), 1 sonradan katılan (Deniz). Gezide 11 kişi.
- **Araç planı** (üründe değil, WhatsApp'ta kararlaştırıldı; §19 J-29): Ece + Defne; Ozan + Tolga; Zeynep + Can + köpek; Barış + Mert + Deniz; Elif + Burcu.

### Açık soru
- Can gibi kısıt girmeyen üyeler grup radarına hiç katılmıyor mu, yoksa organizatörün kısıtları mı varsayılıyor? PRD tanımlamıyor (§19 J-30).
- `carSeats` toplanıyor (GRP-04 AC1) ama hiçbir hikâyede kullanılmıyor (§19 J-29).

---

## 3. Zaman çizelgesi (genel bakış)

### Doğrulanmış
- Plan durumu `draft → planning → decided → completed → archived` yolunu izler; `decided → planning` gerekçeyle mümkün ([30-prd.md](30-prd.md) §6.3).
- Davet linki varsayılan 14 gün geçerli (GRP-02 AC2). Hava tahmini 0–7 gün tam, 8–16 gün yarı ağırlıklı; ufuk dışında nötr ([30-prd.md](30-prd.md) §4.3, RAD-06).

### Varsayım
- Günler ve saatler kurgusal. Hafta içi günler Python takvim hesabıyla kontrol edildi (10.09.2027 Cuma).

### Öneri

| Gün | Tarih | Aşama | Olaylar | "Geliyorum" (N) | `Trip.status` |
| --- | --- | --- | --- | --- | --- |
| G-21 | 20.08 Cuma | A, B | Radar araması (hava ufuk dışında → nötr). Grup planı açılır, 3 tarih ve 3 plan seçeneği eklenir. Davet linki WhatsApp'a paylaşılır. İlk 5 katılım. Barış ortak organizatör olur. | 6 | `draft → planning` |
| G-20 | 21.08 Cmt | B, C | Defne, Kaan, Ozan, Tolga katılır. Mert iş dizüstüsünden ikinci kez katılır. RSVP ve kısıtlar girilir. Oylar başlar. | 10 | `planning` |
| G-19 | 22.08 Paz | B, C | Burcu mobil uygulamadan "Belki". Mert'in iki kaydı birleştirilir. Grup radarı: Kaan menzil dışında; Kaan menzilini 195 dk'ya çıkarır. | 10 (+1 Belki) | `planning` |
| G-18 | 23.08 Pzt | B, C | Link yanlış topluluğa iletilir; yabancı katılır; organizatör onu çıkarır ve linki iptal eder. "Son 24 saat" hatırlatmaları. | 10 (+1) | `planning` |
| G-17 | 24.08 Salı | C | Oylamalar 20:00'de kapanır. Tarih: B (C ile eşitlik, erken tarih kazanır). Plan: P1 (25 puan). | 10 (+1) | `planning` |
| G-16 | 25.08 Çrş | D | Ece ve Barış aynı anda kilitler; Barış `409` alır. Ünite kombinasyonu seçilir. Rezervasyon sahibi Ece. | 10 (+1) | `planning → decided` |
| G-15 | 26.08 Prş | E | Manuel maliyet kalemleri, ortak program, "kim ne getiriyor" listesi. | 10 (+1) | `decided` |
| G-14 | 27.08 Cuma | E | Ece tesisin WhatsApp'ına yönlendirilir; müsaitlik teyidi (platform dışı). | 10 (+1) | `decided` |
| G-12 | 29.08 Paz | E | Burcu "Geliyorum". Ece kaporayı kendi bankasından öder ve deftere girer. | 11 | `decided` |
| G-9 | 01.09 Çrş | E | Deniz ikinci linkle katılır. | 12 | `decided` |
| G-6 | 04.09 Cmt | F | Dışarıdan "belge" bildirimi; moderatör P1'i acil yayından kaldırır; Ece'ye bildirim. | 12 | `decided` |
| G-5 | 05.09 Paz | E | Kaan "Gelemiyorum". | 11 | `decided` |
| G-4 | 06.09 Pzt | F | Doğrulayıcı belgeyi yeniden doğrular; dört gözle yeniden yayın. | 11 | `decided` |
| G-2 | 08.09 Çrş | F | Fırtına uyarısı (Cumartesi öğleden sonra). Plan B: kano Pazar'a, akşam yemeği kapalı mekâna. | 11 | `decided` |
| G | 10.09 Cuma | G | Yola çıkış. Market harcaması; zayıf şebekede Idempotency-Key tekrarı. | 11 | `decided` |
| G+1 | 11.09 Cmt | G | Fırtına. Restoranda akşam yemeği (tutar bölüşümü). Kapora harcaması düzeltilir (Kaan çıkar, Deniz girer). | 11 | `decided` |
| G+2 | 12.09 Paz | G, H | Kahvaltı, mükerrer harcama silinir, kano, kalan konaklama ödemesi. Hesaplaşma önerisi: 10 transfer. | 11 | `decided` |
| G+3 | 13.09 Pzt | H | Tolga hesaba yükselir ve IBAN ekler. 9 transfer "Gönderdim". Sistem planı tamamlar. | — | `decided → completed` |
| G+4 | 14.09 Salı | H | Ece bir transfere "Almadım" der (itiraz). | — | `completed` |
| G+5 | 15.09 Çrş | H | İtiraz çözülür, transfer onaylanır. | — | `completed` |
| G+7 | 17.09 Cuma | H | 10 transferin hepsi onaylı; Ece planı arşivler. | — | `completed → archived` |

### Açık soru
- "Bitiş tarihi + 24 saat" (§6.3) için kesin an tanımsız: tarih `date` türünde (Ek A.7). Varsayım: bitiş günü 23:59 Europe/Istanbul + 24 saat, yani G+3 sonu (§19 J-22).

---

## 4. Aşama A — Keşif: Radar araması (G-21)

### Doğrulanmış
- Radar girdileri, sert filtreler, skor formülü ve ufuk dışı hava kuralı [30-prd.md](30-prd.md) §4.1–§4.7'de. Skor: `100 × (0,30·his + 0,25·hava + 0,15·bütçe + 0,15·yol + 0,10·tazelik + 0,05·çeşitlilik)`.
- Ufuk dışında hava bileşeni 0,5 ve "Tahmin X gün önce netleşir" bilgisi (§4.7). Hava servisi hata verirse arama yine 200 döner (RAD-06 AC3).
- Kapalı betada AI kapalı başlayabilir; bütün Must akışlar formla çalışır (AI-03 AC1; §9 Lansman ön koşulu).

### Varsayım
- `ai.enabled = false`: LLM aktarımı için KVKK çözümü henüz yok (PRD S-03). Ece serbest metin kutusunu görmez; formu kullanır.
- Sürüş süreleri ve skor bileşen değerleri örnektir (§12.1).

### Öneri

| No | Zaman | Kim · ekran | Eylem | API (Ek A.8) | Veri (Ek A.2) | Bildirim | PRD | Kontrol |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Y-01 | G-21 19:40 | Ece · web · **Radar formu** | Form varsayılanlarla açılır (bu hafta sonu, 120 dk, 2 yetişkin). Ece değiştirir: 10.09 18:00 – 12.09 19:00; çıkış "Kadıköy" (ilçe seçimi, konum izni istenmez); menzil 210 dk; 12 yetişkin + 1 köpek (orta); bütçe 3.500 TL/kişi **esnek**; 2 gece, bungalov + kamp alanı; his: `longoz` (şart), `pet_friendly` (şart), `lakeside`, `campfire`, `quiet` (tercih). | `GET /v1/tags`, `GET /v1/districts?q=kad` | — | — | RAD-01 AC1, RAD-02 AC1, RAD-03 AC2 (köpek sayı/boyut zorunlu), RAD-04 AC1 | INP-01 |
| Y-02 | 19:42 | Ece · **Sonuç listesi** | "Ara". `longoz` şartı Sapanca adaylarını eler. Yalnız İğneada'dan 3 plan döner (en az 3; §4.4). Her kartta: "Hava henüz bilinmiyor — tahmin 5 gün sonra netleşir" (G-21'de B tarihi 21 gün uzakta; 21 − 16 = 5). Kartlarda "trafiksiz tahmini süre". | `POST /v1/radar/searches` | `RadarSearch` (`originCellId`, `rankingVersion`; 30 gün saklama, NFR-10), `PlanSuggestion` ×3, `TravelTimeCache` (7 gün) | — | RAD-01 AC1, RAD-05 AC1–AC2, RAD-06 (ufuk dışı), RAD-07 AC1, §4.7 | RES-01, AZ-02 (yayın filtresi iki katmanda), ARC-05 |
| Y-03 | 19:44 | Ece · **Plan kartı → "Neden bu sırada?"** | P1 skoru 52. Katkılar: hava 12,5 (nötr), bütçe 15,0, tazelik 10,0, his 8,6, çeşitlilik 5,0, yol 1,1 (§12.1). Ece "Nasıl sıralıyoruz?" sayfasını açar. | `GET /v1/radar/searches/{searchId}/plans/{planId}`, `GET /v1/radar/ranking` | — | — | RAD-08 AC1–AC2, İL-06 | — |
| Y-04 | 19:50 | Ece · **Plan detayı (P1)** | Zaman çizelgesi, yol süresi (Kadıköy → P1: 3 sa 20 dk), bileşen maliyet aralıkları, fiyat gözlem tarihi ve kaynağı, belge türü + ÖRN-0001 + doğrulama tarihi. Altta sabit beyan: "Bu plan bir öneridir… rezervasyon ya da ödeme almaz." | (Y-03'teki uç) | — | — | PLC-01 AC1, PLC-02 AC1–AC3, PLC-05 AC1–AC2, İL-02, İL-04 | INP-03 |
| Y-05 | 19:55 | Ece · **Plan kartı (P2)** | "Köpek politikası doğrulanmadı" uyarısı ve skor cezası. Ece yine de P2'yi grup seçeneği yapmaya karar verir. | — | — | — | RAD-04 AC2 | — |

- **Analitik:** `radar_search_submitted` ×1, `plan_viewed` ×3, `plan_reason_expanded` ×1 (Ece analitik çerezine rıza verdi).
- **Duygu:** Ece İğneada'yı ilk kez tek ekranda belge no ve yol süresiyle görüyor (+). Hava bilinmiyor (nötr). Yol bileşeninin düşüklüğü ("menzilin sınırında") kafa karıştırabilir (−).

### Açık soru
- His bileşeni "eşleşme oranı (Jaccard)" diye tanımlı. Jaccard, çok etiketli tesisleri cezalandırıyor: P1 için Jaccard 2/7 = 0,29; "tercihlerin karşılanma oranı" 2/3 = 0,67 (§12.1, §19 J-32).
- P2'deki "doğrulanmamış şart" cezasının büyüklüğü tanımsız (RAD-04 AC2; §19 J-32).

---

## 5. Aşama B — Grup planı, davet ve katılım (G-21 … G-18)

### Doğrulanmış
- Akış: organizatör Radar planından "Grupla planla"ya basar, adı verir, seçenekleri ekler, linki kendi WhatsApp grubuna yapıştırır; katılımcı web'de adını yazarak misafir olarak katılır ([30-prd.md](30-prd.md) §6.1).
- Davet token'ı ≥ 128 bit, yalnız hash'i saklanır; amaç ayrımı var; iptal anında geçersiz; Open Graph kartında üye adı ve sayısı yok (GRP-02 AC1–AC5). Platform üçüncü kişilere davet göndermez (İL-09).
- Misafir yalnız görünen ad girer; aydınlatma katılım ekranında; oturum plana bağlı, 30 gün; başka plana erişim `404` (GRP-03 AC1–AC3, §6.2).
- Aynı kişinin iki cihazdan katılması: organizatör üyeleri birleştirir; çakışan oyda yenisi kalır (§6.5).
- Partiful'un uygulama indirmeden açılan link modeli ve WhatsApp etkinlik kartının dış davet kısıtı ([20-competitors.md](20-competitors.md) §3.3, §3.5).

### Varsayım
- WhatsApp'ın link önizlemesi Open Graph etiketlerini okur. WhatsApp'ın önizleme davranışı bu araştırmada doğrulanmadı.
- Link yanlışlıkla 300 kişilik bir WhatsApp topluluğuna iletilir. Bu, §6.5'teki "link WhatsApp dışında yayılır" satırının gerçekçi bir biçimidir.

### Öneri

| No | Zaman | Kim · ekran | Eylem | API (Ek A.8) | Veri (Ek A.2) | Bildirim (§11) | PRD | Kontrol |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Y-06 | G-21 20:05 | Ece · **Plan detayı → "Grupla planla"** | Ad: "İğneada kampı – Eylül" (3–80 karakter). P1 ilk plan seçeneği, B (10–12 Eylül) ilk tarih seçeneği olur. Radar girdileri Ece'nin kısıtlarına kopyalanır. | `POST /v1/trips` (`Idempotency-Key`) | `Trip` (`draft`, `version`), `TripMember` m01 (`organizer`), `Poll` (`date`) + `PollOption` B, `Poll` (`plan`) + `PollOption` P1 (`planSnapshot`), `IdempotencyKey` | — | GRP-01 AC1–AC3, PLC-05 AC3 | BUS-02, WEB-01 (ad düz metin) |
| Y-07 | 20:08 | Ece · **Oylamalar** | Tarih seçenekleri A (3–5 Eylül) ve C (17–19 Eylül); plan seçenekleri P2 ve P3. Son tarih: 24.08 20:00. Ayarlar: üyeler seçenek ekleyemez, oylar isimli. | `POST /v1/trips/{tripId}/polls/{pollId}/options` ×4, `PATCH /v1/trips/{tripId}/polls/{pollId}` (`closesAt`) | `PollOption` ×4, `Trip.settings` {`membersCanAddOptions: false`, `anonymousVotes: false`} | — | GRP-06 AC1, AC4, AC5; GRP-07 AC1 | AZ-01 |
| Y-08 | 20:10 | Ece · **Davet paylaş** | Link üretilir: 14 gün (03.09'a kadar), en fazla 15 katılım. İlk link plan durumunu `planning`'e geçirir. | `POST /v1/trips/{tripId}/invites` (`Idempotency-Key`) | `TripInvite` #1 (`tokenHash`, `expiresAt`, `maxUses = 15`, `useCount = 0`); `Trip.status = planning` | — | GRP-02 AC1–AC3, §6.3 | AUT-03 |
| Y-09 | 20:11 | Ece · işletim sistemi paylaşım sayfası → WhatsApp "Kamp Ekibi" grubu | Link yapıştırılır. WhatsApp önizlemesi: plan adı, "3–19 Eylül 2027", "İğneada". Üye adı yok. | `GET /v1/invites/{token}` (önizleme), `GET /og/invites/{inviteId}.{sig}.png` | — | — | GRP-02 AC5, GRP-12 AC1–AC2, İL-09 | AZ-03 (OG önbelleği), WEB-01 |
| Y-10 | 20:31 | Barış · web (oturum açık) · **Davet önizleme** → "Katıl" | Kayıtlı kullanıcı olarak katılır. | `POST /v1/invites/{token}/join` (`Idempotency-Key`) | `TripMember` m02 (`member`, `userId`), `TripInvite.useCount = 1` | Ece: "Plana yeni üye katıldı" (uygulama içi + push; e-posta günlük özette) | GRP-03 | AUT-03, WEB-03 |
| Y-11 | 20:40 | Zeynep · mobil uygulama (evrensel link) | Kayıtlı olarak katılır. | Aynı | m03 | Aynı | GRP-03 | SES-01 (mobilde bearer) |
| Y-12 | 21:02 | Mert · telefon tarayıcısı · **Katılım ekranı** | Çerez bandında "Reddet" (zorunlu çerez dışında). Aydınlatma metni görünür. Görünen ad "Mert"; e-posta boş. | `POST /v1/invites/{token}/join` | m04 (`guest`, `userId = null`); `Session` (misafir, `tripId`'ye bağlı, 30 gün); `ConsentRecord` (analitik: ret) | Ece: yeni üye | GRP-03 AC1–AC3, ACC-06 AC1–AC2 | SES-01 (`__Host-`, HttpOnly, Secure), WEB-03, RES-01 |
| Y-13 | 21:15 / 22:05 | Elif (web), Can (web) | Kayıtlı katılım. | Aynı | m05, m06 | Ece: yeni üye | GRP-03 | — |
| Y-14 | 22:10 | Ece · **Üyeler** | Barış'ı ortak organizatör yapar. | `PATCH /v1/trips/{tripId}/members/{memberId}` (`role`, `version`) | m02 `role = co_organizer` | (boşluk) Barış'a rol bildirimi yok | GRP-14 AC1, §6.2 | AZ-01, SES-02 (yetki değişince oturum yenileme) |
| Y-15 | G-20 09:12 | Defne · telefon · **Katılım ekranı** | Misafir; e-posta vermez. | `POST /v1/invites/{token}/join` | m07 (`guest`) | Ece: yeni üye | GRP-03 AC1 | RES-01 |
| Y-16 | 10:30 | Kaan · mobil | Kayıtlı katılım. | Aynı | m08 | Ece: yeni üye | GRP-03 | — |
| Y-17 | 11:45 | Mert · **iş dizüstüsü** (WhatsApp Web'den) | Farklı tarayıcı; misafir çerezi yok. "Ben zaten katıldım" seçeneği e-posta ister; Mert e-posta vermediği için kullanamaz. Yeniden "Mert" adıyla katılır. | `POST /v1/invites/{token}/join` | m09 (`guest`, mükerrer) | Ece: yeni üye | GRP-03 AC4 | AUT-03 |
| Y-18 | 13:20 / 19:05 | Ozan (web), Tolga (telefon, misafir, e-posta verir) | Katılım. Tolga'nın e-postası yalnız işlem bildirimleri içindir. | Aynı | m10, m11 (`guest`) | Ece: yeni üye | GRP-03 AC1, §11 dipnot | — |
| Y-19 | G-19 08:40 | Burcu · mobil uygulama | Katılır; push izni verir. | `POST /v1/invites/{token}/join`, `POST /v1/devices` | m12, `DeviceToken` | Ece: yeni üye | GRP-03, NOT-03 | SES-05 |
| Y-20 | G-19 09:30 | Ece · **Üyeler** | İki "Mert" görür; WhatsApp'tan sorar; m09'u m04'e birleştirir. Tarih oylamasında A için iki oy vardı (telefon "Uygun" 21:05, dizüstü "Olabilir" 11:50); **yeni olan** ("Olabilir") kalır. Dizüstüde girilen kısıtlar (Şişli, 240 dk) m04'e taşınır. | `POST /v1/trips/{tripId}/members/merge` | m09 `mergedIntoMemberId = m04`; `Vote` taşınır/silinir; `AuditLog` | (boşluk) Mert'e bildirim yok | §6.5 satır 3 | AZ-04, BUS-02, LOG-01 |
| Y-21 | G-18 10:05 → 10:40 | Kaan → Ece · **Bildirimler**, **Üyeler**, **Davet paylaş** | Kaan linki yanlışlıkla 300 kişilik bir kamp topluluğuna iletir. 10:20'de tanımadıkları "Ahmet" katılır (m13). Ece 10:38'de bildirimi görür. Ahmet'i çıkarır; linki iptal eder. Eski link artık "Bu davet geçerli değil" sayfası gösterir. Mevcut üyeler etkilenmez. | `DELETE /v1/trips/{tripId}/members/{memberId}`, `DELETE /v1/trips/{tripId}/invites/{inviteId}` | m13 `removedAt`, oyları silinir; `Session` (m13) iptal; `TripInvite` #1 `revokedAt` (`useCount = 12`) | Ece: yeni üye (alarmı tetikleyen bildirim) | GRP-14 AC3, GRP-02 AC2, §6.5 satır 4 | SES-04, AUT-03, AZ-04, LOG-01 |

- **Analitik:** `trip_created` ×1, `invite_link_created` ×1, `invite_opened` (rızalı oturumlarda), `trip_joined` ×12 (m02–m13).
- **Ölçüt:** H-2 (5 dakikanın altında plan açıp link paylaşma) karşılanır: Y-06 → Y-09 arası 6 dakika.

### Açık soru
- Mert'in dizüstüsündeki misafir oturumu birleştirmeden sonra ne olur? PRD tanımlamıyor. Öneri: kaynak üyenin (m09) oturumları iptal edilir; telefondan üretilen kısa ömürlü "cihaz bağlama kodu" ile dizüstü m04'e bağlanır (§19 J-15).
- Birleştirme yalnız organizatör kararıyla mı yapılmalı? Organizatör yanlış iki kişiyi birleştirirse bir misafir başkasının adına oy verebilir. Birleştirilen kişinin onayı gerekmeli mi? (§19 J-15)
- İptal edilmiş linkin yanıt kodu (`404` mü `410` mu) ve sayfa metni tanımsız. Öneri: `404` ve "Bu davet geçerli değil; organizatörden yeni link isteyin" (varlık sızdırmama; §19 J-27).
- Ortak organizatöre rol bildirimi ve rol değişince oturum yenileme (SES-02) PRD'de yok.

---

## 6. Aşama C — Kısıtlar, grup radarı ve oylamalar (G-21 … G-17)

### Doğrulanmış
- Üye kısıtları: çıkış noktası, menzil (30–240 dk), kişi başı bütçe, evcil hayvan, şart etiketleri. Üyeler birbirini yalnız **ilçe adı ve menzil** düzeyinde görür; bütçe tutarı organizatöre de gösterilmez (GRP-05 AC1–AC2).
- Grup radarı "Geliyorum" ve "Belki" üyelerin kısıtlarıyla çalışır: sert filtre her üyenin kendi menzili; yol bileşeni en uzun ve ortalama sürenin ortalaması; bütçe en düşük sınır; hiçbir aday herkese uymuyorsa çoğunluğa uyan en iyi 3 aday "X kişi için menzil dışında" uyarısıyla (GRP-05 AC3–AC4).
- Tarih oyu üç düzeyli; sıralama önce az "Uygun değil", sonra çok "Uygun", eşitlikte erken tarih; son tarihte sistem kapatır ve organizatöre bildirir (GRP-06 AC2–AC4).
- Plan oyu: en fazla 3 sıralı tercih, 3/2/1 puan; kartta kişi başı tahmin, en uzun yol süresi, hava ve belge no (GRP-07 AC2–AC3).
- "Oylama açıldı / son 24 saat" bildirimi oy vermemiş üyelere: uygulama içi, e-posta (kayıtlı üye), push ([30-prd.md](30-prd.md) §11).

### Varsayım
- Grup radarı, birden çok tarih seçeneği varken hangi zaman penceresiyle çalışır? PRD söylemiyor. Bu senaryoda organizatörün seçtiği tarih seçeneğiyle (B) çalıştığı varsayıldı (§19 J-01).
- Kısıtlarda bütçe kipi (sıkı/esnek) üye bazında; grup radarında üyelerden biri "sıkı" seçtiyse grup bütçesinin sıkı uygulandığı varsayıldı (§19 J-03).

### Öneri

**Üye kısıtları (G-21…G-19).** Diğer üyelerin gördüğü: ilçe + menzil + "bütçe kısıtı var". Rakamlar örnek; P1'e sürüş süreleri örnek rotalama çıktısıdır.

| Üye | İlçe | Menzil | Bütçe (yalnız kendisi görür) | Şart etiketleri | P1'e süre (örnek) | Sert filtre |
| --- | --- | --- | --- | --- | --- | --- |
| Ece | Kadıköy | 210 | 3.500 TL esnek | `longoz`, `pet_friendly` | 200 | Geçer |
| Barış | Beşiktaş | 240 | — | `campfire` | 190 | Geçer |
| Zeynep | Ataşehir | 210 | — | `pet_friendly` | 204 | Geçer |
| Can | (girmedi) | — | — | — | (204) | Uygulanmaz |
| Mert | Şişli | 240 | — | — | 188 | Geçer |
| Elif | Sarıyer | 210 | — | — | 186 | Geçer |
| Defne | Üsküdar | 210 | 3.000 TL **sıkı** | — | 197 | Geçer |
| Kaan | Bakırköy | **150** → 195 | — | — | 183 | **Elenir** → Geçer |
| Ozan | Kartal | 210 | — | — | 210 | Geçer (210 ≤ 210, sınırda) |
| Tolga | Maltepe | 240 | — | — | 207 | Geçer |
| Burcu | Beylikdüzü | 210 | 3.500 TL esnek | `tent_pitch` (tercih) | 180 | Geçer |

| No | Zaman | Kim · ekran | Eylem | API (Ek A.8) | Veri (Ek A.2) | Bildirim (§11) | PRD | Kontrol |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Y-22 | G-21…G-19 | Her üye · **Plan ana sayfası → RSVP** | 10 kişi "Geliyorum", Burcu "Belki". Zeynep "+ evcil hayvan: 1, orta"; sürücüler koltuk sayısını girer. | `PUT /v1/trips/{tripId}/members/me/rsvp` | `TripMember.rsvp`, `pets`, `carSeats` | — | GRP-04 AC1–AC2 | AZ-01 (yalnız kendi üyeliği) |
| Y-23 | G-21…G-19 | Her üye · **Kısıtlarım** | Yukarıdaki tablo. Defne bütçesini "sıkı" işaretler. Diğerleri Defne için yalnız "bütçe kısıtı var" görür. | `PUT /v1/trips/{tripId}/members/me/constraints` | `TripMember.constraints` {`originCellId`, `districtName`, `maxDriveMinutes`, `budgetPerPersonKurus`, `requiredTags[]`} | — | GRP-05 AC1–AC2, RAD-02 AC2, İL-10 | API-02 (bütçe alanı yanıtta yok), INP-01 |
| Y-24 | G-19 10:00 | Ece · **Grup radarı** | Grup radarı B tarihi için çalışır. Kaan'ın menzili (150) hiçbir İğneada adayına yetmez; hiçbir aday herkese uymaz. P1, P2, P3 "1 kişi için menzil dışında" uyarısıyla gelir. Hava: B 19 gün uzakta → nötr. | `POST /v1/trips/{tripId}/radar` | `RadarSearch` (plana bağlı), `PlanSuggestion` ×3, `TravelTimeCache` | — | GRP-05 AC3–AC4, RAD-06 | RES-01 |
| Y-25 | G-19 12:15 → 12:30 | Kaan · **Kısıtlarım**; Ece · **Grup radarı** | Kaan uyarıyı görür, WhatsApp'ta "Barış'ın arabasıyla 3 saate razıyım" yazar, menzilini 195 dk'ya çıkarır (15'in katı). Ece radarı yeniden çalıştırır: 3 aday herkese uyar. Ozan 210 dk ile tam sınırda kalır. | `PUT .../members/me/constraints`, `POST /v1/trips/{tripId}/radar` | `TripMember.constraints` (m08) | — | GRP-05 AC3 (sert filtre), RAD-05 AC1 | — |
| Y-26 | G-21…G-18 | Her üye · **Oylama: Tarih** | Üç düzeyli oy (tablo §12.3). Oylar isimli görünür. | `PUT /v1/trips/{tripId}/polls/{pollId}/votes/me` | `Vote` (`value`: `yes` / `maybe` / `no`; tekillik: `pollId` + `optionId` + `memberId`) | — | GRP-06 AC2, AC5 | BUS-02 |
| Y-27 | G-20…G-18 | Üyeler · **Oylama: Yer** | Seçenek kartları: kişi başı tahmin (N = 10), en uzun yol (P1: 210 dk), hava (A için "düşük güven"; B ve C için "henüz bilinmiyor"), belge no. 10 üye sıralı oy verir (tablo §12.4). | `PUT /v1/trips/{tripId}/polls/{pollId}/votes/me` | `Vote` (`rank` 1–3) | — | GRP-07 AC2–AC3, İL-02 | BUS-02 |
| Y-28 | G-18 20:00 | worker → Can, Defne | Oy vermemiş üyelere "son 24 saat" hatırlatması. Can (kayıtlı) uygulama içi + e-posta + push alır; 21:10'da oy verir. Defne (misafir, e-posta yok) yalnız uygulama içinde görür; linki açmadığı için plan oyunu vermez. | (iş kuyruğu) | `Notification`, `EmailOutbox` | "Oylama son 24 saat" | §11 satır 2 | BUS-05 (worker güncel yetkiyle, tekil etki) |
| Y-29 | G-17 20:00 | worker → Ece | Son tarih geldi; iki oylama kapanır. Tarih: B ve C eşit (1 "Uygun değil", 8 "Uygun"); **erken tarih kuralıyla B**. Plan: P1 25 puan, P2 19, P3 14. Ece'ye bildirim. | (iş kuyruğu; organizatör elle kapatırsa `PATCH /v1/trips/{tripId}/polls/{pollId}`) | `Poll.status = closed` ×2 | "Oylama kapandı" (boşluk: §11 tablosunda yok) | GRP-06 AC3–AC4, GRP-07 AC3 | BUS-05 |

- **Analitik:** `rsvp_set` ×11, `vote_cast` (tarih: 11 üye; Mert'in mükerrer oyu birleştirmede düştü; m13'ün oyu çıkarılınca silindi), `vote_cast` (plan: 10 üye).
- **Oy verme oranı (PRD §13):** tarih 11/11 = %100 (hatırlatmayla); plan 10/11 = %90,9. Hedef ≥ %70 karşılanır.

### Açık soru
- Grup radarında yol bileşeninin menzil referansı tanımsız. "En uzun + ortalama" süre 202,25 dk; en düşük menzil (195) referans alınırsa bileşen negatif çıkıyor (−0,0563). Alt sınır 0 ile kırpılmalı ve referans tanımlanmalı (§12.2, §19 J-02).
- Plan seçeneği kartındaki kişi başı tahmin hangi ünite kombinasyonuyla hesaplanıyor? Grup radarı en düşük maliyetli kombinasyonu (4 çadır parseli) kullanırsa Defne'nin sıkı bütçesi filtreden geçer, ama grubun sonra seçtiği bungalov kombinasyonu bütçeyi aşar (§12.5–§12.6, §19 J-03).
- Misafire e-posta: §11 tablosunda oylama e-postası "kayıtlı üye" için; tablonun dipnotu ise "misafirler e-posta verdiyse e-postayla bilgilendirilir" diyor. Tolga oylama e-postası alır mı? (§19 J-11)
- Seçenek ekleme sırasında üyelerin sert kısıtları (ör. köpek kabul etmeyen tesis) kontrol ediliyor mu? Barış "Örnek Orman Glamping"i eklemek istese köpek şartı nedeniyle uyarı görmeli (§19 J-31).

---

## 7. Aşama D — Karar kilidi, ünite kombinasyonu ve kişi başı maliyet (G-16)

### Doğrulanmış
- Karar: organizatör ya da ortak organizatör tarih ve plan seçeneğini seçip kilitler; kazanandan farklı seçimde gerekçe zorunlu; kilitte "Rezervasyonu kim yapıyor?" alanı (GRP-08 AC1–AC2).
- Geçişler tek transaction'da `version` ile; aynı anda iki "karar kilitle" isteğinden biri `409` alır (§6.3, BUS-01, BUS-02).
- Kişi başı tahmin: N "Geliyorum"lardan; "Belki" senaryosu ayrı; en düşük toplam maliyet ve en az ünite kombinasyonu; organizatör elle değiştirebilir; formül `(Σ ünite_gecelik × gece + Σ evcil_hayvan_ücreti + Σ aktivite_kişi_başı × katılan + manuel_kalemler) / N`; kuruş tam sayı; sabit uyarı "Tahmini tutardır; fiyatı tesisle teyit edin." (GRP-09 AC1–AC6).
- "Karar kilitlendi" bildirimi tüm üyelere uygulama içi, e-posta ve push (§11).

### Varsayım
- Kano katılımcı sayısı (8) organizatör tarafından giriliyor. `CostEstimate` varlığında bu alan yok (§19 J-05).
- Kişi başı aralıkta alt sınır aşağı, üst sınır yukarı yuvarlanıyor (aralık daralmasın diye). PRD yön belirtmiyor (§19 J-06).

### Öneri

**Rakamlar örnek, gerçek fiyat değildir.**

| No | Zaman | Kim · ekran | Eylem | API (Ek A.8) | Veri (Ek A.2) | Bildirim (§11) | PRD | Kontrol |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Y-30 | G-16 21:05:12 | Ece (web) ve Barış (web) · **Karar kartı → "Kararı kilitle"** | İkisi de 2 saniye arayla B + P1'i kilitler. İki istek de `version = 14` taşır. Ece'ninki işlenir (`201`). Barış `409 version-conflict` alır; istemci planı yeniden çeker ve "Karar Ece tarafından kilitlendi" gösterir. Seçim oylama kazananları olduğu için gerekçe istenmez. | `POST /v1/trips/{tripId}/decision` | `TripDecision` (v1: `dateOptionId = B`, `planOptionId = P1`, `decidedByMemberId = m01`); `Trip.status = decided`, `currentDecisionId`, `version = 15` | Tüm üyeler: "Karar kilitlendi" (uygulama içi + push; e-posta kayıtlılara ve e-posta veren misafire) | GRP-08 AC1, §6.3 | BUS-01, BUS-02 |
| Y-31 | 21:07 | Ece · **Maliyet** | Sistem iki öneri gösterir (§12.5): **en düşük maliyet** 4 × çadır parseli; **en az ünite** 1 × B4 + 2 × çadır parseli (N = 10). Grup bungalov istiyor; Barış ve Burcu kendi çadırında kalacak. Ece elle seçer: **2 × B4 + 1 × B2 + 1 × çadır parseli** (kapasite 13). Ekranda: N = 10 için kişi başı **3.250 – 3.820 TL**; "Belki'ler de gelirse (N = 11) kişi başı **2.954 – 3.473 TL**". Sabit uyarı görünür. | `GET /v1/trips/{tripId}/cost-estimate`, `PUT /v1/trips/{tripId}/cost-estimate/allocation` | `CostEstimate` (`decisionId`, `headcountGoing = 10`, `headcountMaybe = 1`, `unitAllocation[]`, `perPersonMinKurus`, `perPersonMaxKurus`, `computedAt`) | — | GRP-09 AC1–AC3, AC5–AC6, İL-04 | AZ-01 (yalnız organizatör/ortak organizatör) |
| Y-32 | 21:10 | Ece · **Karar kartı** | "Rezervasyonu kim yapıyor?" → Ece. Kart: tarih, P1 adı, belge türü + ÖRN-0001 + doğrulama tarihi, kişi başı tahmin aralığı, PLC-05 beyanı. | `PATCH /v1/trips/{tripId}` (`bookingOwnerMemberId`, `version`) | `Trip.bookingOwnerMemberId = m01` | — | GRP-08 AC2, PLC-05 AC2, İL-02 | — |
| Y-33 | 21:12 | Elif · **Karar kartı → Takvime ekle**; Mert · **Paylaş** | Elif `.ics` indirir (konum: tesis adı ve ilçe; üye adı yok). Mert karar kartını WhatsApp grubuna paylaşır (OG görselinde plan adı, bölge, tarih, tesis adı). | `GET /v1/trips/{tripId}/calendar.ics`, `GET /og/trips/{tripId}.png` | — | — | GRP-13 AC1, GRP-12 AC1 | DAT-02, AZ-03 |
| Y-34 | G-15 08:30 | Defne · **Maliyet** (misafir) | Linki açar, kararı görür. Kendine özel uyarı: "Tahmini alt sınır (3.250 TL) bütçe kısıtının %8 üstünde. Bunu yalnız sen görüyorsun." Diğer üyeler bunu görmez. | `GET /v1/trips/{tripId}/cost-estimate` | — | — | GRP-05 AC2, RAD-03 AC1 (benzeri; boşluk) | API-02 |

- **Analitik:** `trip_decided` ×1 → **North Star'a +1** (karar kilitli ve 10 "Geliyorum" ≥ 3; §17).
- **Karar süresi:** G-21 20:05 → G-16 21:05 = 5 gün 1 saat. PRD §13 hedefi (medyan ≤ 5 gün) sınırda.

### Açık soru
- §6.3 kararda kişi başı maliyetin "karar sürümüyle sabitlendiğini" söylüyor; GRP-04 AC2 RSVP değişince "anında yeniden hesaplanır" diyor. İki sayı mı gösterilmeli ("karar anındaki" ve "güncel")? (§19 J-10)
- GRP-09 kombinasyon önerileri tür tercihini (bungalov / çadır) bilmiyor. 12 kişi için "en az ünite" de "en düşük maliyet" de 4 çadır parseli çıkıyor (§12.5, §19 J-04).
- Aktivite maliyeti ve evcil hayvan ücreti formülde N'ye bölünüyor; kanoya katılmayan 3 kişi ve köpeği olmayan 9 kişi bu payı tahminde taşıyor (§19 J-05).

---

## 8. Aşama E — Hazırlık ve kadro değişiklikleri (G-15 … G-3)

### Doğrulanmış
- Manuel kalemler (yakıt, market) organizatör tarafından eklenir, "tahmini" işaretlenir, deftere otomatik aktarılmaz (GRP-09 AC4).
- Program öğesi alanları ve eşzamanlı düzenlemede `409`; karar sonrası plan zaman çizelgesi programa taslak aktarılabilir (GRP-10 AC1–AC3). "Kim ne getiriyor" listesi ve kamp şablonu (GRP-11 AC1).
- Tesisin kendi kanalına yönlendirme `/r/{token}` üzerinden; WhatsApp hazır mesajında kullanıcı adı ve iletişim bilgisi yok (PLC-03 AC1–AC3, OUT-02).
- Harcama ekleme `Idempotency-Key` ister; bölüşüme dahil üyelere bildirim (LED-01 AC4, §11).
- Platform rezervasyon ve ödeme almaz; para tutmaz, toplamaz, aktarmaz (İL-03, PLC-05 AC2; [12-legal.md](12-legal.md) §7).

### Varsayım
- Tesis kapora istiyor ve Ece kaporayı kendi bankasından gönderiyor. Bu, platform dışı ve kişisel bir işlemdir ([12-legal.md](12-legal.md) §7 Varsayım: organizatörün kendi toplaması).

### Öneri

**Rakamlar örnek, gerçek fiyat değildir.**

| No | Zaman | Kim · ekran | Eylem | API (Ek A.8) | Veri (Ek A.2) | Bildirim (§11) | PRD | Kontrol |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Y-35 | G-15 09:00 | Ece · **Maliyet → Manuel kalem** | "Market (tahmini) 4.000 TL", "Odun ve tüp (tahmini) 800 TL". N = 10 için kişi başı 3.730 – 4.300 TL. Defne'nin özel uyarısı "%24 üstünde"ye çıkar. | (boşluk) Manuel kalem ucu yok; varsayım: `PUT /v1/trips/{tripId}/cost-estimate/allocation` gövdesinde `manualItems[]` | `CostEstimate.manualItems[]` | — | GRP-09 AC4 | AZ-01 |
| Y-36 | G-15 09:20 | Ece · **Program → "Plandan aktar"**; Barış, Defne · **Program** | Plan zaman çizelgesi taslak olarak aktarılır (Cuma varış, Cumartesi Mert Gölü yürüyüşü, Cumartesi 14:00 kano, Cumartesi 20:00 kamp ateşi, Pazar kahvaltı ve dönüş). Barış "Cuma 21:30 mangal (sorumlu: Barış)" ekler. Defne (misafir) "Cumartesi 11:00 kuş gözlem kulesi" ekler. | `POST /v1/trips/{tripId}/itinerary-items` ×9 | `ItineraryItem` (gün, saat, başlık, not, bağlı tesis, sorumlu, `version`) | — | GRP-10 AC1–AC2, §6.2 (misafir program ekleyebilir) | WEB-01 (not düz metin) |
| Y-37 | G-15 10:00 → 12:40 | Barış · **Liste → Kamp şablonu**; üyeler | Şablon 12 öğe ekler. Üyeler üstlenir: Barış çadır + tüp + ocak; Burcu 2 mat; Ozan mangal kömürü; Tolga 20 L su; Elif ilk yardım çantası; Zeynep köpek maması; Ece uzatma kablosu; Mert powerbank; Defne sinek kovucu; Can çöp poşeti; Kaan Bluetooth hoparlör. Mert ve Tolga aynı anda "mangal kömürü"nü üstlenir: Tolga `409` alır, güncel hali görür, "su"yu seçer. | `POST /v1/trips/{tripId}/checklist-items`, `PATCH .../checklist-items/{itemId}` (`version`) | `ChecklistItem` (ad, adet, üstlenen üye, tamamlandı) | — | GRP-11 AC1 | BUS-02 |
| Y-38 | G-14 19:00 | Ece · **Karar kartı → "Tesisle iletişim: WhatsApp"** | Yönlendirme ucu `wa.me` hedefine 302 verir. Hazır mesaj: "10–12 Eylül, 11 kişi, 1 köpek (orta)". Ad ve telefon yok. Müsaitlik ve kapora konuşması platform dışında. | `GET /r/{token}` | `OutboundClick` (kaynak yüzey: grup kararı; analitik rızası olduğu için kullanıcıya bağlı) | — | PLC-03 AC1–AC3, OUT-02 AC1–AC2 | EXT-01 |
| Y-39 | G-12 10:15 | Burcu · mobil · **RSVP** | Vardiyasını değiştirir: "Belki" → "Geliyorum". N = 11 → kişi başı 3.390 – 3.910 TL. | `PUT /v1/trips/{tripId}/members/me/rsvp` | `TripMember.rsvp`, `CostEstimate` (yeniden hesap) | (boşluk) Organizatöre RSVP bildirimi yok | GRP-04 AC2, GRP-09 AC1 | — |
| Y-40 | G-12 11:00 | Ece · **Defter → Harcama ekle** | Kaporayı (6.000 TL) kendi bankasından tesise gönderdi. Deftere girer: E1, eşit, o an "Geliyorum" olan 11 kişi (Kaan dahil; Deniz henüz yok). | `POST /v1/trips/{tripId}/expenses` (`Idempotency-Key`) | `Expense` E1 v1, `shares[]` ×11 | Bölüşümdekiler: "Harcama eklendi" (uygulama içi; e-posta günlük özet) | LED-01 AC1–AC4, İL-03 | BUS-02 |
| Y-41 | G-9 18:30 | Deniz WhatsApp'tan sorar → Ece · **Davet paylaş** | Eski link iptal edilmişti. Ece yeni link üretir: 7 gün, en fazla 1 katılım; Deniz'e özelden gönderir. Deniz misafir olarak katılır (m14), "Geliyorum" der, Başakşehir/240 dk girer. Oylamalar kapalı; Deniz sonuçları ve kararı görür. N = 12 → kişi başı 3.108 – 3.584 TL. | `POST /v1/trips/{tripId}/invites`, `POST /v1/invites/{token}/join`, `PUT .../rsvp`, `PUT .../constraints` | `TripInvite` #2 (`maxUses = 1`), m14, `CostEstimate` | Ece ve Barış: "Plana yeni üye katıldı" | GRP-02 AC2, GRP-03, GRP-09 | AUT-03, RES-01 |
| Y-42 | G-5 20:00 | Kaan · mobil · **RSVP** | İş çıkar: "Gelemiyorum". N = 11 → 3.390 – 3.910 TL. Kaan'ın listedeki hoparlörü üstlenen yok kalır; Deniz G-4'te üstlenir. E1 hâlâ Kaan'ı içeriyor. | `PUT /v1/trips/{tripId}/members/me/rsvp` | `TripMember.rsvp = not_going`, `CostEstimate` | (boşluk) Organizatöre bildirim yok; Ece WhatsApp'tan öğrenir | GRP-04 AC2 | — |

- **Analitik:** `itinerary_item_added` ×9, `outbound_clicked` ×1, `rsvp_set` ×3, `expense_added` ×1, `invite_link_created` ×1, `trip_joined` ×1.

### Açık soru
- Gelmeyeceğini bildiren üyenin üstlendiği liste öğeleri ve dahil olduğu harcama bölüşümleri için uyarı yok (§19 J-21, J-35).
- RSVP plan düzeyinde, tarih düzeyinde değil. Burcu tarih oylamasında B'ye "Uygun değil" demişti; karar B olunca "Belki"si kendiliğinden anlam değiştirdi. Karar sonrasında, seçilen tarihe "Uygun değil/Olabilir" diyenlerden RSVP teyidi istenmeli mi? (§19 J-09)

---

## 9. Aşama F — Kriz dalları: tesis yayından kalkar, hava bozar (G-6 … G-1)

### Doğrulanmış
- Kilitlemeden sonra tesis yayından kalkarsa plan "Tesis artık listelenmiyor" uyarısı alır; organizatöre bildirim gider (GRP-08 AC3; §11 "Seçilen tesis yayından kalktı" → organizatör: uygulama içi, e-posta, push).
- "Belge" nedenli bildirim yüksek öncelikli; "acil yayından kaldır" tek kişiyle yapılabilir; yeniden yayın dört göz ister (PLC-04 AC2, ADM-06 AC1–AC2, ADM-02 AC3).
- Belgesiz tesisin elektronik ortamda tanıtımı yasak; platform Bakanlık uyarısından sonra 24 saat içinde kaldırmazsa ilan başına ceza ([12-legal.md](12-legal.md) §4).
- Fırtına kodunda kırmızı uyarı; "Resmî meteorolojik uyarı değildir; MGM uyarılarını kontrol edin." notu; "Tarih geldi, hava uyarısı" tüm üyelere uygulama içi ve push, e-posta yok (RAD-06 AC2, §4.6, §11).

### Varsayım
- Bildirim, grup dışından bir kullanıcının başka bir tesisin belge numarasıyla karıştırmasından kaynaklanıyor. Belge geçerli çıkıyor (ana yol). Belge geçersiz çıkarsa dal B2 işler.
- Hava tahmini kurgusal: Cumartesi 11.09 15:00–23:00 arası fırtına kodu ve kuvvetli rüzgâr hamlesi.

### Öneri

| No | Zaman | Kim · ekran | Eylem | API | Veri (Ek A.2) | Bildirim (§11) | PRD | Kontrol |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Y-43 | G-6 11:20 | Grup dışı bir kullanıcı · **Tesis kartı → "Bu bilgi yanlış"** | Neden: "belge". | `POST /v1/places/{placeId}/reports` | `Report` (`open`, yüksek öncelik) | — | PLC-04 AC1–AC2 | RES-01 (günde 3 bildirim sınırı) |
| Y-44 | G-6 12:05 | Moderatör · admin paneli (iç ağ) | "Acil yayından kaldır". P1 aramadan, haritadan, plan ve paylaşım kartlarından düşer. Ece'nin planında karar kartı: "Tesis artık listelenmiyor". | Admin API (`/admin/v1`, uç adları [43-api.md](43-api.md)'de) | `Place.status = suspended`, `AuditLog` | Ece: "Seçilen tesis yayından kalktı" (uygulama içi + e-posta + push). (boşluk) Barış'a gitmez | GRP-08 AC3, ADM-06 AC2, İL-01 | AZ-02, LOG-01, NET-02 |
| Y-45 | G-6 12:30 | Ece · **Karar kartı** | İki seçenek görür: "Bekle" ve "Kararı yeniden aç". Kapora ödendiği için bekler; WhatsApp'tan grubu bilgilendirir. Karar kartında belge no ve tesis iletişim düğmesi görünmez (İL-01). Grup adres ve telefonu WhatsApp geçmişinden bulur. | `GET /v1/trips/{tripId}` | — | — | GRP-08 AC3 | — |
| Y-46 | G-4 10:00 → 15:30 | Doğrulayıcı Okan (`ops_verifier`) + ikinci doğrulayıcı · admin paneli | Okan KTB sorgu ekranında belgeyi elle yeniden sorgular; eşleşir. Kanıtı kaydeder. Yeniden yayın için ikinci doğrulayıcı onaylar (dört göz). `Report` çözülür. Karar kartındaki uyarı kalkar. | Admin API | `License.verifiedAt` yenilenir, `Place.status = published`, `Report = resolved`, `AuditLog` | (boşluk) "Tesis yeniden yayında" bildirimi yok | ADM-02 AC1, AC3; ADM-06 AC2 | BUS-01, LOG-01 |
| Y-47 | G-2 07:00 | worker → tüm üyeler | Kararlı planlar için günlük hava kontrolü. P1 hücresinde Cumartesi öğleden sonrası fırtına kodu. Karar kartında kırmızı uyarı ve MGM notu. Kayıtlı üyeler push alır; misafirler (Mert, Defne, Deniz) yalnız linki açınca görür. | `GET /v1/places/{placeId}/weather` (istemci); iş kuyruğu | `ForecastCache` (0,1° hücre, 3 saat), `Notification` | "Tarih geldi, hava uyarısı" (uygulama içi + push) | RAD-06 AC2, §4.6 | BUS-05, ARC-05 |
| Y-48 | G-2 09:10 | Barış (ortak organizatör) · **Program** | Plan B: kano Cumartesi 14:00 → **Pazar 10:00**. "Cumartesi 20:00 kamp ateşi" yerine "Kapalı mekânda akşam yemeği (Örnek Balık Evi)". Not: "Fırtınada çadırdakiler B4'teki boş yatağa geçebilir (tesisle konuşuldu)". Aynı anda Ece kano öğesinin notunu düzenler: `409`; istemci güncel hali gösterir, Ece notunu yeniden ekler. | `PATCH /v1/trips/{tripId}/itinerary-items/{itemId}` (`version`), `POST .../itinerary-items` | `ItineraryItem` (`version` 3 → 4) | — | GRP-10 AC3 | BUS-02 |
| Y-49 | G-1 18:00 | Elif · **Plan detayı → Kano: telefon**; grup WhatsApp'ta | Elif operatörü arar, kanoyu Pazar 10:00'a alır (platform dışı). Grup tarih değiştirmeyi (C'ye geçmeyi) tartışır ama kararı yeniden açmaz. | `GET /r/{token}` | `OutboundClick` | — | PLC-03, OUT-02 | EXT-01 |

**Dal B2 — belge geçersiz çıkarsa (ana yolda yaşanmaz):**
1. P1 `suspended` kalır ya da `archived` olur. Ece kararı yeniden açar: `POST /v1/trips/{tripId}/status` (`to = planning`, gerekçe ≤ 280 karakter: "Tesisin belgesi geçersiz çıktı"). Eski `TripDecision` saklanır (`supersededAt`). Tüm üyelere "Karar açıldı" bildirimi (§11). Analitik: `trip_reopened`.
2. Plan oylamasında ikinci gelen P2 (19 puan) seçilir. P2 kazanan değildi; ama kazanan artık listelenmiyor. GRP-08 AC1 gereği gerekçe istenir. `POST /v1/trips/{tripId}/decision` → `TripDecision` v2. Analitik: `trip_decided` (ikinci kez; §19 J-26).
3. P2'nin köpek politikası doğrulanmamış; Zeynep'in şartı nedeniyle kartta uyarı çıkar. Ece P2'yi WhatsApp'tan arar (`/r/{token}`).
4. Ödenen kaporanın iadesi Ece ile tesis arasındadır; platform taraf değildir **[HUKUK-UZMAN]**.

### Açık soru
- İL-01'e göre belgesi doğrulanmamış tesis "plan ve paylaşım kartı dahil hiçbir yüzeyde" görünmez. Kilitli karar kartı da bir yüzey mi? Üyelerin adres ve iletişim bilgisine ihtiyacı var. Öneri: yalnız plan üyelerine, salt okunur "karar anı özeti" (ad + ilçe; belge no ve iletişim düğmesi yok) ve açık bir uyarı. Bunun "tanıtım" sayılıp sayılmayacağı **[HUKUK-UZMAN]** (§19 J-14).
- Tesis yeniden yayına girince organizatöre ve ortak organizatöre bildirim gitmeli mi? (§19 J-11)
- "Tarih geldi, hava uyarısı" ne zaman ve hangi eşikle tetiklenir? PRD tanımlamıyor. Bu senaryoda G-3'ten itibaren günlük kontrol varsayıldı (§19 J-12).
- Misafirler hava uyarısını e-postayla bile alamıyor (§11 tablosu: e-posta "—"). Tolga e-posta verdiği halde alamaz (§19 J-11).

---

## 10. Aşama G — Gezi (G … G+2)

### Doğrulanmış
- Harcama alanları, üç bölüşüm tipi, alt küme, tutar bölüşümünde toplam eşitliği (`422`), kuruş kalanı kuralı, `Idempotency-Key`, yumuşak silme ve düzenleme kaydı (LED-01 AC1–AC5).
- Herkes harcama ekleyebilir ve kendi harcamasını düzenleyip silebilir; başkasınınkini yalnız organizatör ve ortak organizatör (§6.2).

### Varsayım
- İğneada'da mobil şebeke zayıf; Tolga'nın ilk isteğinin yanıtı kaybolur. Şebeke kapsamı bu araştırmada doğrulanmadı; senaryo gereği varsayıldı.

### Öneri

**Rakamlar örnek, gerçek fiyat değildir.**

| No | Zaman | Kim · ekran | Eylem | API (Ek A.8) | Veri (Ek A.2) | Bildirim (§11) | PRD | Kontrol |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Y-50 | G 20:40 | Tolga (misafir) · **Defter → Harcama ekle** | İğneada'da market: 5.874,60 TL, eşit, 11 kişi. İstemci `Idempotency-Key` üretir ve gönderir. Yanıt zayıf şebekede kaybolur. İstemci **aynı anahtar ve aynı gövdeyle** yeniden dener. Sunucu ilk yanıtı döner (aynı `expenseId`); ikinci kayıt oluşmaz. | `POST /v1/trips/{tripId}/expenses` (`Idempotency-Key`) ×2 | `Expense` E4 (tek kayıt), `IdempotencyKey` (aktöre bağlı, 24 saat) | Bölüşümdekiler: "Harcama eklendi" | LED-01 AC1–AC4, Ek A.8 | BUS-02 |
| Y-51 | G+1 23:10 | Ozan · **Defter → Harcama ekle (tutar)** | Plan B akşam yemeği, 5.866,00 TL. Herkesin kendi siparişi ayrı tutar. Ozan Tolga'nınkini 651,50 yazar (doğrusu 615,50). Toplam 5.902,00 ≠ 5.866,00 → `422`, alan bazında hata ("Paylar toplamı tutardan 36,00 TL fazla"). Düzeltir; kaydedilir. | `POST /v1/trips/{tripId}/expenses` | `Expense` E6 (`splitType = exact`) | Bölüşümdekiler: "Harcama eklendi" | LED-01 AC2 | INP-01 |
| Y-52 | G+1 23:30 | Ece · **Defter → E1 düzenle** | Kapora bölüşümünden Kaan'ı çıkarır, Deniz'i ekler (Deniz Kaan'ın yatağını kullandı; grup böyle kararlaştırdı). Sunucu `version` 1 → 2; önceki değer ve düzenleyen kaydedilir. | `PATCH /v1/trips/{tripId}/expenses/{expenseId}` (`version`) | `Expense` E1 v2, `AuditLog` | (boşluk) Düzenleme bildirimi yok; Kaan çıkarıldığını görmez | LED-01 AC5 | BUS-02, AZ-01 |
| Y-53 | G+2 09:00 → 09:40 | Mert (misafir) ve Burcu · **Defter** | Mert köy kahvaltısını öder: 3.630,00 TL, eşit, 11 kişi (E7). 09:20'de Burcu aynı kahvaltıyı ayrıca girer (E8). 09:40'ta fark eder ve kendi kaydını siler. E8 defter geçmişinde "silindi" olarak görünür; hesaba girmez. | `POST .../expenses`, `DELETE /v1/trips/{tripId}/expenses/{expenseId}` | `Expense` E7; E8 `deletedAt` | E7 ve E8 için "Harcama eklendi" (E8 için gereksiz bildirim) | LED-01 AC5, §6.2 | AZ-01 |
| Y-54 | G+2 12:00 | Elif · **Defter** | Kano, 8 kişi × 950,00 = 7.600,00 TL; eşit, alt küme (Zeynep, Can ve Defne katılmadı). | `POST .../expenses` | `Expense` E5 | Bölüşümdeki 7 kişi | LED-01 AC1–AC2 | — |
| Y-55 | G+2 13:00 | Barış · **Defter** | Çıkışta tesise kalan konaklama 21.400,00 TL ve köpek ücreti 500,00 TL öder. E2: **paylı** (bungalovda kalanlar 3 pay, çadırda kalanlar 1 pay). E3: eşit, alt küme {Zeynep, Can}. | `POST .../expenses` ×2 | `Expense` E2 (`splitType = shares`), E3 | Bölüşümdekiler | LED-01 AC2 | — |
| Y-56 | G+2 13:30 | Ece · **Hesaplaşma** | Net durumlar ve 10 transferlik öneri (§12.8). Dil: "Borç durumu", "Hesaplaşma", "Deniz, Barış'a 5.113,29 TL gönderecek". "Öde" düğmesi yok. Üstte: "Transfer kendi bankanız üzerinden yapılır; [marka] para tutmaz ve aktarmaz." | `GET /v1/trips/{tripId}/settlement` | (hesaplanan görünüm) | — | LED-02 AC1–AC3, LED-03 AC2, İL-03 | — |

- **Analitik:** `expense_added` ×7 (E2–E8), `outbound_clicked` ×1 (Y-49'a ek olarak gezi sırasında Barış tesis telefonu).

### Açık soru
- E8 gibi aynı harcamanın iki kez girilmesini (farklı `Idempotency-Key`) yakalayan bir "olası mükerrer" uyarısı (aynı gün, aynı tutar, aynı kategori) Should olmalı mı? (§19 J-21)
- Harcama düzenlenince ya da silinince bölüşümdeki üyelere bildirim gitmeli mi? Kaan E1'den çıkarıldığını bilmiyor (§19 J-11).

---

## 11. Aşama H — Hesaplaşma, itiraz ve arşiv (G+3 … G+7)

### Doğrulanmış
- Borçlu "Gönderdim" işaretler; alacaklı "Aldım" ya da "Almadım" der; onaylanan transfer borç durumundan düşer; platform transferi doğrulamaz (LED-03 AC1–AC2). Transfer durumları `marked_sent → confirmed`, `marked_sent → disputed → marked_sent`, `marked_sent → cancelled` (Ek A.3).
- IBAN yalnız kayıtlı kullanıcı ekler; mod-97 doğrulaması; uygulama düzeyinde şifreli; yalnız o kullanıcıya borcu olan üyelere, "kopyala" ile; listelerde maskeli; LLM'e ve analitiğe gitmez; ödeme başlatan derin bağlantı yok (LED-04 AC1–AC5). Misafir IBAN paylaşamaz, önce hesaba yükselir (§6.2).
- Misafir e-posta koduyla doğrulanınca hesaba bağlanır; grup daveti beta davet kodunun yerine geçer; oturum kimliği yenilenir (ACC-04 AC1–AC2, ACC-03 AC2).
- `decided → completed` sistemce, bitiş tarihi + 24 saat; `completed → archived` 90 gün sonra ya da elle; arşivde plan ve defter salt okunur (§6.3).

### Varsayım
- Ozan IBAN'ını uygulamada paylaşmamayı seçer; Burcu ona IBAN'ı WhatsApp'tan sorar.
- Mert'in "Gönderdim"i hatalı: bankasında transferi onaylamayı unutmuştur.

### Öneri

**Rakamlar örnek, gerçek fiyat değildir.**

| No | Zaman | Kim · ekran | Eylem | API (Ek A.8) | Veri (Ek A.2) | Bildirim (§11) | PRD | Kontrol |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Y-57 | G+3 09:00 | Barış · **Ayarlar → Ödeme bilgisi** | IBAN'ını ekler (TR biçimi + mod-97). Ece ve Elif'in IBAN'ı zaten kayıtlı. | `PUT /v1/me/payout-info` | `PayoutInfo` (`ibanCiphertext`, `ibanLast4`, `keyVersion`) | — | LED-04 AC1–AC2 | KEY-02, LOG-02 |
| Y-58 | G+3 09:30 | Tolga (misafir, alacaklı) · **Hesaplaşma → "IBAN paylaş"** | Misafir olduğu için "Önce hesap aç" görür. E-posta koduyla doğrular; beta davet kodu istenmez; misafir üyeliği (m11) yeni hesaba bağlanır; oturum yenilenir. IBAN'ını ekler. | `POST /v1/auth/otp/request`, `POST /v1/auth/otp/verify` (misafir oturumu varken), `POST /v1/me/guest-memberships/claim` (11.12.2026'da Ek A.8'e eklendi; [43-api.md](43-api.md) §3), `PUT /v1/me/payout-info` | `User`, `OtpChallenge`, `TripMember.userId` (m11), `Session` (yeni), `ConsentRecord`, `PayoutInfo` | Tolga: giriş kodu (e-posta) | ACC-01, ACC-03 AC2, ACC-04 AC1–AC2, ACC-06 AC1 | AUT-02, AUT-03, SES-02, PRS-01, BUS-02 |
| Y-59 | G+3 10:00 → 19:00 | Deniz, Can, Zeynep, Defne · **Hesaplaşma** | Her biri Barış'ın IBAN'ını görür (yalnız borçlu oldukları için), kopyalar, kendi bankasından gönderir, "Gönderdim" der. Barış dördünü "Aldım" ile onaylar. | `GET /v1/trips/{tripId}/members/{memberId}/payout-info`, `POST /v1/trips/{tripId}/transfers` (`Idempotency-Key`), `POST .../transfers/{transferId}/confirm` | `Transfer` T01–T04 (`marked_sent → confirmed`) | Barış: "Gönderdim işaretlendi" ×4 (uygulama içi + push) | LED-03 AC1, LED-04 AC2, AC4 | AZ-01, AZ-04, BUS-02 |
| Y-60 | G+3 11:00 → 21:00 | Burcu · mobil · **Hesaplaşma** | Dört transfer: Elif'e 2.521,69; Ozan'a 732,71 (IBAN'ı WhatsApp'tan alır); Barış'a 253,85; Tolga'ya 59,18. Alacaklılar onaylar. | Aynı uçlar | T05, T07, T09, T10 | Alacaklılar: "Gönderdim işaretlendi" | LED-02 AC2, LED-03 | — |
| Y-61 | G+3 23:59 sonrası | Sistem | Bitiş tarihi (12.09) + 24 saat geçti: `decided → completed`. Masraf defteri hatırlatması. | (iş kuyruğu) | `Trip.status = completed` | (boşluk) "Masraf defteri hatırlatması" §11 tablosunda yok | §6.3 | BUS-01, BUS-05 |
| Y-62 | G+3 → G+5 | Mert (misafir) → Ece | G+3: Mert Ece'ye 906,68 TL için "Gönderdim" der. G+4 10:00: Ece hesabında görmez, "Almadım" der → `disputed`. Mert bankasında onaylanmamış transferi fark eder, G+5'te tamamlar, yeniden "Gönderdim" der (`disputed → marked_sent`). Ece onaylar. | `POST /v1/trips/{tripId}/transfers`, `POST .../transfers/{transferId}/dispute`, (boşluk) yeniden işaretleme ucu yok, `POST .../confirm` | T06: `marked_sent → disputed → marked_sent → confirmed` | Ece: "Gönderdim" ×2. (boşluk) Mert'e "Almadım" bildirimi yok; linki açınca görür | LED-03 AC1, Ek A.3 | BUS-02, LOG-01 |
| Y-63 | G+4 | Mert → Tolga | 626,63 TL; Tolga artık hesaplı ve IBAN'ı görünür. Onaylanır. | Aynı | T08 | Tolga: "Gönderdim" | LED-03 | — |
| Y-64 | G+7 18:00 | Ece · **Plan ayarları → Arşivle** | 10 transfer onaylı; herkesin net durumu 0,00. Ece planı arşivler. Plan ve defter salt okunur. Plan 24 ay sonra silinecek (30 gün önce Ece'ye bildirim). | `POST /v1/trips/{tripId}/status` (`to = archived`) | `Trip.status = archived` | (boşluk) Üyelere arşiv bildirimi yok | §6.3, NFR-10 | BUS-01 |

- **Analitik:** `transfer_marked_sent` ×11 (10 + 1 yeniden işaretleme), `transfer_confirmed` ×10. İtiraz ve arşiv için sözlükte olay yok (§19 J-25).

### Açık soru
- `disputed → marked_sent` ve `marked_sent → cancelled` geçişleri için Ek A.8'de uç yok. `confirm` ve `dispute` uçları `Idempotency-Key` listesinde değil (§19 J-17).
- Arşivlemeden önce açık (`marked_sent` ya da `disputed`) transfer varsa arşiv engellenmeli mi, uyarı mı verilmeli? (§19 J-23)
- Alacaklı bir organizatör hesabını silerse (IBAN silinir, kayıt "Silinmiş üye" olur) borçlular parayı kime ve nasıl gönderir? (§13 SD-03, §19 J-24)

---

## 12. Hesaplar (doğrulanabilir aritmetik)

### Doğrulanmış
- Skor formülü ve bileşen tanımları: [30-prd.md](30-prd.md) §4.3. Yol bileşeni `1 − (süre / menzil)^1,5`.
- Tarih oyu sıralaması (GRP-06 AC3), plan oyu puanları 3/2/1 (GRP-07 AC3), kişi başı formül ve kuruş kuralı (GRP-09 AC3, AC5; Ek A.7).
- Masraf: bölüşüm tipleri ve kuruş kalanı kuralı "kalan, bölüşümdeki üyelere sabit sırayla (üye kimliğine göre) birer kuruş" (LED-01 AC2–AC3); net = ödediği − payına düşen, toplam net = 0; açgözlü eşleştirme, en fazla N−1 transfer (LED-02 AC1–AC2).

### Varsayım
- **Rakamlar örnek, gerçek fiyat değildir.** Bu bölümdeki bütün tutarlar, süreler ve skor bileşenleri kurgusaldır.
- Paylı bölüşümde her üyenin taban payı `⌊tutar × pay / Σpay⌋` kuruş; kalan LED-01 AC3'e göre üye kimliği sırasıyla birer kuruş dağıtılır. PRD paylı bölüşüm için tabanı açıkça tanımlamıyor; bu yorum §19 J-20'de.
- Kişi başı tahmin aralığında alt sınır aşağı (`⌊⌋`), üst sınır yukarı (`⌈⌉`) yuvarlanır; önce kuruşa, gösterimde TL'ye (§19 J-06).
- Bütün değerler Python 3 ile ayrıca hesaplandı; metindeki her toplam ve fark bu hesapla aynı.

### Öneri

#### 12.1 Radar skoru (Y-03; G-21, Kadıköy, menzil 210 dk)

Rakamlar örnek, gerçek fiyat değildir. Tercih edilen etiketler: {`lakeside`, `campfire`, `quiet`}.

| Plan | his (Jaccard) | hava | bütçe | yol | tazelik | çeşitlilik | Skor |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 Örnek Göl Bungalov | 2/7 = 0,2857 | 0,5 (ufuk dışı) | 1,0 | 1 − (200/210)^1,5 = 0,0706 | 1,0 | 1,0 | **52,13 → 52** |
| P2 Örnek Longoz Kamp | 2/7 = 0,2857 | 0,5 | 1,0 | 1 − (196/210)^1,5 = 0,0983 | 0,8 | 1,0 | 50,55 − ceza (tanımsız) |
| P3 Örnek Dere Kamp | 1/7 = 0,1429 | 0,5 | 1,0 | 1 − (207/210)^1,5 = 0,0214 | 1,0 | 0,5 | 44,61 → 45 |

- **P1 adım adım:** 100 × (0,30 × 0,2857 + 0,25 × 0,5 + 0,15 × 1,0 + 0,15 × 0,0706 + 0,10 × 1,0 + 0,05 × 1,0) = 100 × (0,0857 + 0,1250 + 0,1500 + 0,0106 + 0,1000 + 0,0500) = **52,13**.
- **Bütçe = 1,0:** Radar plan maliyetinin alt sınırı (12 kişi, en düşük maliyetli kombinasyon 4 çadır parseli, herkes kanoda) kişi başı 1.158,33 TL; bütçeye oranı 0,33 ≤ 0,8.
- **Hava ufka girerse:** Hava bileşeni 0,9 olsaydı P1 skoru 62,13 olurdu. Yani G-21'de "hava henüz bilinmiyor" skoru 10 puan aşağı ya da yukarı oynatabilir.
- **Jaccard yerine "karşılanma oranı"** (kesişim / tercih sayısı) kullanılsaydı his P1 ve P2 için 0,6667, P3 için 0,3333 olurdu (§19 J-32).

#### 12.2 Grup radarı yol bileşeni (Y-25; Kaan 195 dk sonrası)

- Kısıt giren 10 üyenin P1'e süreleri (dk): 200, 190, 204, 188, 186, 197, 183, 210, 207, 180. Toplam 1.945; ortalama 194,5; en uzun 210 (Ozan).
- GRP-05 AC3 referans süresi: (210 + 194,5) / 2 = **202,25 dk**.
- Menzil referansı tanımsız. İki okuma:
  - En düşük menzil (Kaan, 195): 1 − (202,25 / 195)^1,5 = 1 − 1,0563 = **−0,0563** → bileşen negatif; 0'a kırpılmalı.
  - Organizatörün menzili (210): 1 − (202,25 / 210)^1,5 = 1 − 0,9452 = **0,0548**.
  - Üye bazında kendi menziliyle hesaplanıp ortalaması alınırsa 0,1470 (en düşük: Ozan 0,0).
- Sonuç: aynı veriyle yol bileşeni 0 ile 0,147 arasında değişiyor (§19 J-02).

#### 12.3 Tarih oylaması (Y-26, Y-29)

Değerler: U = Uygun (`yes`), O = Olabilir (`maybe`), D = Uygun değil (`no`). Mert'in satırı birleştirme sonrası (A için yeni oy "O" kaldı).

| Üye | A: 3–5 Eylül | B: 10–12 Eylül | C: 17–19 Eylül |
| --- | --- | --- | --- |
| Ece | D | U | U |
| Barış | U | U | O |
| Zeynep | D | U | U |
| Mert | O | U | U |
| Elif | U | U | U |
| Can | D | U | U |
| Defne | U | O | U |
| Kaan | O | U | D |
| Ozan | U | O | U |
| Tolga | O | U | U |
| Burcu | D | D | O |
| **Toplam (U / O / D)** | 4 / 3 / 4 | **8 / 2 / 1** | **8 / 2 / 1** |

- Sıralama (GRP-06 AC3): (1) en az D: B = 1, C = 1, A = 4. (2) en çok U: B = 8, C = 8 → eşit. (3) erken tarih: **B kazanır.** Kontrol: her seçenekte U + O + D = 11.

#### 12.4 Plan oylaması (Y-27, Y-29)

| Üye | 1. tercih (3) | 2. tercih (2) | 3. tercih (1) |
| --- | --- | --- | --- |
| Ece | P1 | P2 | P3 |
| Barış | P3 | P1 | P2 |
| Zeynep | P1 | P2 | — |
| Mert | P2 | P1 | P3 |
| Elif | P1 | P3 | P2 |
| Can | P1 | P2 | — |
| Kaan | P1 | P2 | P3 |
| Ozan | P2 | P1 | P3 |
| Tolga | P1 | P3 | P2 |
| Burcu | P3 | P2 | P1 |
| Defne | (oy yok) | | |

| Seçenek | Puan hesabı | Toplam | 1. tercih sayısı |
| --- | --- | --- | --- |
| P1 | 3 × 6 (Ece, Zeynep, Elif, Can, Kaan, Tolga) + 2 × 3 (Barış, Mert, Ozan) + 1 × 1 (Burcu) | **25** | 6 |
| P2 | 3 × 2 (Mert, Ozan) + 2 × 5 (Ece, Zeynep, Can, Kaan, Burcu) + 1 × 3 (Barış, Elif, Tolga) | 19 | 2 |
| P3 | 3 × 2 (Barış, Burcu) + 2 × 2 (Elif, Tolga) + 1 × 4 (Ece, Mert, Kaan, Ozan) | 14 | 2 |

- Kontrol: 8 üye 3 tercih (8 × 6 = 48) + 2 üye 2 tercih (2 × 5 = 10) = **58** = 25 + 19 + 14.

#### 12.5 Ünite kombinasyonları (Y-31; P1, 2 gece)

Rakamlar örnek, gerçek fiyat değildir. Kapasite: B4 = 4, B2 = 2, çadır parseli (CP) = 3. Stok: 2 B4, 3 B2, 6 CP. Bütün kombinasyonlar tarandı; "en düşük maliyet" minimum fiyatla sıralandı, eşitlikte maksimum fiyat ve ünite sayısı.

| N | En düşük toplam maliyet | En az ünite | Yalnız bungalov, en düşük maliyet | Seçilen (elle) |
| --- | --- | --- | --- | --- |
| 10 | 4 CP (kap. 12): 3.200,00 – 4.400,00 TL | 3 ünite; adaylar 1 B4 + 2 CP (11.200,00), 2 B4 + 1 CP (20.000,00), 2 B4 + 1 B2 (24.400,00) → ucuz olan **1 B4 + 2 CP**: 11.200,00 – 13.400,00 TL | 2 B4 + 1 B2 (kap. 10): 24.400,00 – 28.600,00 TL | — |
| 11 | 4 CP: 3.200,00 – 4.400,00 TL | **2 B4 + 1 CP** (kap. 11): 20.000,00 – 23.500,00 TL | 2 B4 + 2 B2 (kap. 12): 29.600,00 – 34.800,00 TL | — |
| 12 | 4 CP: 3.200,00 – 4.400,00 TL | 4 ünite gerekir (3 ünitenin en büyük kapasitesi 11); en düşük maliyetli 4 ünite yine **4 CP** | 2 B4 + 2 B2: 29.600,00 – 34.800,00 TL | — |
| 10–13 | — | — | — | **2 B4 + 1 B2 + 1 CP** (kap. 13): gece 12.600,00 – 14.850,00; 2 gece **25.200,00 – 29.700,00 TL** |

- Gözlem: Algoritma 12 kişiyi 4 çadır parseline yerleştiriyor; "en az ünite" N = 12'de "en düşük maliyet" ile aynı. Grup bungalov istediği için Ece elle seçmek zorunda kalıyor (§19 J-04).
- Seçilen kombinasyon kapasitesi 13; N 10 → 11 → 12 → 11 değişimlerinde yeniden seçim gerekmiyor. N 14'e çıksaydı PRD davranışı tanımsız (§19 J-04).

#### 12.6 Kişi başı maliyet tahmini (GRP-09)

Rakamlar örnek, gerçek fiyat değildir. Bileşenler (2 gece):

| Bileşen | Min | Max | Not |
| --- | --- | --- | --- |
| Konaklama (2 B4 + 1 B2 + 1 CP) | 25.200,00 | 29.700,00 | (2 × 4.800 + 2.600 + 400) × 2 ve (2 × 5.600 + 3.100 + 550) × 2 |
| Köpek ücreti | 500,00 | 500,00 | 250,00 × 2 gece (varsayım: gece başına) |
| Kano, 8 katılımcı | 6.800,00 | 8.000,00 | 8 × 850,00 ve 8 × 1.000,00 |
| **Ara toplam (karar anı, G-16)** | **32.500,00** | **38.200,00** | |
| Manuel: Market (tahmini) | 4.000,00 | 4.000,00 | G-15'te eklendi |
| Manuel: Odun ve tüp (tahmini) | 800,00 | 800,00 | G-15'te eklendi |
| **Toplam (G-15 sonrası)** | **37.300,00** | **43.000,00** | |

| An | N | Toplam (kuruş) | Kişi başı min = ⌊toplam_min / N⌋ | Kişi başı max = ⌈toplam_max / N⌉ | Gösterim (TL) | Defne'ye özel uyarı (3.000 TL sıkı) |
| --- | --- | --- | --- | --- | --- | --- |
| G-16 karar | 10 | 3.250.000 – 3.820.000 | 325.000 → 3.250,00 | 382.000 → 3.820,00 | **3.250 – 3.820** | %8 üstünde |
| G-16 "Belki'ler de gelirse" | 11 | aynı | 295.454 → 2.954,54 (kalan 6) | 347.273 → 3.472,73 | **2.954 – 3.473** | — |
| G-15 manuel sonrası | 10 | 3.730.000 – 4.300.000 | 373.000 → 3.730,00 | 430.000 → 4.300,00 | **3.730 – 4.300** | %24 üstünde |
| G-12 Burcu geliyor | 11 | aynı | 339.090 → 3.390,90 (kalan 10) | 390.910 → 3.909,10 | **3.390 – 3.910** | %13 üstünde |
| G-9 Deniz katıldı | 12 | aynı | 310.833 → 3.108,33 (kalan 4) | 358.334 → 3.583,34 | **3.108 – 3.584** | %4 üstünde |
| G-5 Kaan vazgeçti | 11 | aynı | 3.390,90 | 3.909,10 | **3.390 – 3.910** | %13 üstünde |

- Yüzde = kişi başı alt sınır / 3.000 TL − 1, tam sayıya yuvarlanmış (ör. 3.730 / 3.000 = 1,2433 → %24).

#### 12.7 Masraf defteri (G-12 … G+2)

Rakamlar örnek, gerçek fiyat değildir. Gezide 11 kişi; üye kimliği sırası: Ece (m01), Barış (m02), Zeynep (m03), Mert (m04), Elif (m05), Can (m06), Defne (m07), Ozan (m10), Tolga (m11), Burcu (m12), Deniz (m14).

| Harcama | Ödeyen | Tutar (kuruş) | Tutar (TL) | Bölüşüm | Dahil olanlar |
| --- | --- | --- | --- | --- | --- |
| E1 Konaklama kaporası (v2) | Ece | 600.000 | 6.000,00 | Eşit | 11 kişi (v1'de Kaan vardı, Deniz yoktu; Y-52'de düzeltildi) |
| E2 Konaklama kalan ödeme | Barış | 2.140.000 | 21.400,00 | Paylı: bungalov 3, çadır 1 | 9 bungalov (× 3) + Barış, Burcu (× 1); Σpay = 29 |
| E3 Köpek ücreti | Barış | 50.000 | 500,00 | Eşit, alt küme | Zeynep, Can |
| E4 Market | Tolga | 587.460 | 5.874,60 | Eşit | 11 kişi |
| E5 Kano turu | Elif | 760.000 | 7.600,00 | Eşit, alt küme | Ece, Barış, Mert, Elif, Ozan, Tolga, Burcu, Deniz (8) |
| E6 Akşam yemeği (plan B) | Ozan | 586.600 | 5.866,00 | Tutar | 11 kişi, kişiye özel tutar |
| E7 Köy kahvaltısı | Mert | 363.000 | 3.630,00 | Eşit | 11 kişi |
| ~~E8 Köy kahvaltısı (mükerrer)~~ | Burcu | 363.000 | 3.630,00 | — | **Silindi** (yumuşak silme; hesaba girmez) |
| **Toplam (aktif)** | | **5.087.060** | **50.870,60** | | |

- Konaklama tutarlılık kontrolü: E1 + E2 = 27.400,00 TL = 2 gece × (2 × 5.200,00 + 2.800,00 + 500,00). Bu fiyatlar §1'deki gözlem aralıklarının içinde.

**Bölüşüm ayrıntısı ve kuruş kalanı (LED-01 AC3):**

| Harcama | Hesap | Kalan | Kalanı alan (üye kimliği sırası) |
| --- | --- | --- | --- |
| E1 | 600.000 ÷ 11 = 54.545, kalan 5 | 5 kuruş | Ece, Barış, Zeynep, Mert, Elif → 54.546; diğer 6 → 54.545. Kontrol: 5 × 54.546 + 6 × 54.545 = 600.000 |
| E2 | Bungalov tabanı ⌊2.140.000 × 3 / 29⌋ = 221.379; çadır tabanı ⌊2.140.000 × 1 / 29⌋ = 73.793. Taban toplamı 9 × 221.379 + 2 × 73.793 = 2.139.997 | 3 kuruş | Ece, Barış, Zeynep → +1 (Ece 221.380, Barış 73.794, Zeynep 221.380). Kontrol: 2.139.997 + 3 = 2.140.000 |
| E3 | 50.000 ÷ 2 = 25.000 | 0 | — |
| E4 | 587.460 ÷ 11 = 53.405, kalan 5 | 5 kuruş | Ece, Barış, Zeynep, Mert, Elif → 53.406; diğer 6 → 53.405. Kontrol: 5 × 53.406 + 6 × 53.405 = 587.460 |
| E5 | 760.000 ÷ 8 = 95.000 | 0 | — |
| E6 | Tutar bölüşümü; toplam eşitliği zorunlu. İlk denemede Tolga 651,50 yazıldı: toplam 590.200 ≠ 586.600 → `422` | — | Düzeltilmiş tutarlar aşağıdaki matriste |
| E7 | 363.000 ÷ 11 = 33.000 | 0 | — |

**Üye × harcama matrisi (TL).** "—" = bölüşümde değil.

| Üye | E1 | E2 | E3 | E4 | E5 | E6 | E7 | Payına düşen | Ödediği | Net |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ece (m01) | 545,46 | 2.213,80 | — | 534,06 | 950,00 | 520,00 | 330,00 | 5.093,32 | 6.000,00 | **+906,68** |
| Barış (m02) | 545,46 | 737,94 | — | 534,06 | 950,00 | 610,50 | 330,00 | 3.707,96 | 21.900,00 | **+18.192,04** |
| Zeynep (m03) | 545,46 | 2.213,80 | 250,00 | 534,06 | — | 480,00 | 330,00 | 4.353,32 | 0,00 | **−4.353,32** |
| Mert (m04) | 545,46 | 2.213,79 | — | 534,06 | 950,00 | 590,00 | 330,00 | 5.163,31 | 3.630,00 | **−1.533,31** |
| Elif (m05) | 545,46 | 2.213,79 | — | 534,06 | 950,00 | 505,00 | 330,00 | 5.078,31 | 7.600,00 | **+2.521,69** |
| Can (m06) | 545,45 | 2.213,79 | 250,00 | 534,05 | — | 545,00 | 330,00 | 4.418,29 | 0,00 | **−4.418,29** |
| Defne (m07) | 545,45 | 2.213,79 | — | 534,05 | — | 430,00 | 330,00 | 4.053,29 | 0,00 | **−4.053,29** |
| Ozan (m10) | 545,45 | 2.213,79 | — | 534,05 | 950,00 | 560,00 | 330,00 | 5.133,29 | 5.866,00 | **+732,71** |
| Tolga (m11) | 545,45 | 2.213,79 | — | 534,05 | 950,00 | 615,50 | 330,00 | 5.188,79 | 5.874,60 | **+685,81** |
| Burcu (m12) | 545,45 | 737,93 | — | 534,05 | 950,00 | 470,00 | 330,00 | 3.567,43 | 0,00 | **−3.567,43** |
| Deniz (m14) | 545,45 | 2.213,79 | — | 534,05 | 950,00 | 540,00 | 330,00 | 5.113,29 | 0,00 | **−5.113,29** |
| **Sütun toplamı** | 6.000,00 | 21.400,00 | 500,00 | 5.874,60 | 7.600,00 | 5.866,00 | 3.630,00 | **50.870,60** | **50.870,60** | **0,00** |

**Toplam net = 0 kontrolü (LED-02 AC1):**
- Alacaklılar: 906,68 + 18.192,04 + 2.521,69 + 732,71 + 685,81 = **23.038,93 TL** (2.303.893 kuruş).
- Borçlular: 4.353,32 + 1.533,31 + 4.418,29 + 4.053,29 + 3.567,43 + 5.113,29 = **23.038,93 TL** (2.303.893 kuruş).
- Σ net = 2.303.893 − 2.303.893 = **0**. Ayrıca Σ payına düşen = Σ ödediği = 5.087.060 kuruş.

#### 12.8 Hesaplaşma önerisi: açgözlü algoritma (Y-56)

**Kural:** Her adımda kalan borcu en büyük borçlu ile kalan alacağı en büyük alacaklı eşleştirilir; transfer = ikisinin küçüğü. Eşitlikte küçük üye kimliği önce gelir (deterministik). Sıfırlanan taraf listeden çıkar.

| Adım | Borçlu (kalan borç) | Alacaklı (kalan alacak) | Transfer | Sonra |
| --- | --- | --- | --- | --- |
| T01 | Deniz (5.113,29) | Barış (18.192,04) | **5.113,29** | Deniz 0; Barış 13.078,75 |
| T02 | Can (4.418,29) | Barış (13.078,75) | **4.418,29** | Can 0; Barış 8.660,46 |
| T03 | Zeynep (4.353,32) | Barış (8.660,46) | **4.353,32** | Zeynep 0; Barış 4.307,14 |
| T04 | Defne (4.053,29) | Barış (4.307,14) | **4.053,29** | Defne 0; Barış 253,85 |
| T05 | Burcu (3.567,43) | Elif (2.521,69) | **2.521,69** | Burcu 1.045,74; Elif 0 |
| T06 | Mert (1.533,31) | Ece (906,68) | **906,68** | Mert 626,63; Ece 0 |
| T07 | Burcu (1.045,74) | Ozan (732,71) | **732,71** | Burcu 313,03; Ozan 0 |
| T08 | Mert (626,63) | Tolga (685,81) | **626,63** | Mert 0; Tolga 59,18 |
| T09 | Burcu (313,03) | Barış (253,85) | **253,85** | Burcu 59,18; Barış 0 |
| T10 | Burcu (59,18) | Tolga (59,18) | **59,18** | İkisi de 0 |

- **10 transfer = N − 1** (N = 11). LED-02 AC2'deki üst sınıra eşit.
- **Bu örnekte daha azı mümkün değil:** En az transfer sayısı, N eksi "net toplamı 0 olan ayrık alt grup sayısı"dır. 11 üyenin 2.046 boş olmayan özalt kümesi tarandı; net toplamı 0 olan hiçbiri yok. Bu yüzden en az 10 transfer gerekir; açgözlü algoritma da 10 buldu. Genel durumda açgözlü algoritma en azı garanti etmez (§19 J-19).
- **Transfer sonrası kontrol:** Her üyenin net durumu + gönderdiği − aldığı = 0,00.
- **Sürtünme:** Burcu 4 transfer yapıyor; biri 59,18 TL. Toplam sayı aynı kalırken kişi başına transfer sayısını azaltan bir ikinci ölçüt düşünülmeli (§19 J-19).

#### 12.9 Tahmin ve gerçekleşen

Rakamlar örnek, gerçek fiyat değildir.

| Kalem | Tahmin (G-5, N = 11) | Gerçekleşen | Fark nedeni |
| --- | --- | --- | --- |
| Konaklama | 25.200,00 – 29.700,00 | 27.400,00 (E1 + E2) | Aralık içinde |
| Köpek ücreti | 500,00 | 500,00 (E3) | — |
| Kano (8 kişi) | 6.800,00 – 8.000,00 | 7.600,00 (E5) | Aralık içinde |
| Market (manuel) | 4.000,00 | 5.874,60 (E4) | Tahmin düşük |
| Odun ve tüp (manuel) | 800,00 | 0,00 | Barış kendi getirdi; deftere girilmedi |
| Yeme-içme | Formülde yok | 9.496,00 (E6 + E7) | GRP-09 formülünde yeme-içme terimi yok |
| **Toplam** | **37.300,00 – 43.000,00** | **50.870,60** | |
| **Kişi başı** | **3.390 – 3.910** | **4.624,60** (ortalama; 3.567,43 – 5.188,79 arası) | Yeme-içme hariç ortalama 3.761,33 → aralık içinde |

### Açık soru
- Paylı bölüşümde taban ve kalan için yukarıdaki yorum doğru mu? (§19 J-20)
- Hesaplaşma önerisi tam sayı TL'ye yuvarlanmalı mı? Yuvarlama "toplam net = 0" değişmezini bozar; MVP'de kuruş hassasiyeti korunmalı (§19 J-19).

---

## 13. Sınır durumları ve hata dalları

### Doğrulanmış
- PRD sınır durumları: organizatörün hesap silmesi, misafirin sonradan hesap açması, iki cihaz, linkin yayılması, karar olmadan geçen tarih (§6.5); hava, rotalama ve AI bozulmaları (§4.6, §4.7, AI-03); `409`, `Idempotency-Key`, `422` kuralları (Ek A.8).
- Kritik olmayan bağımlılıklarda kontrollü bozulma: hava, AI, rotalama (NFR-03; ARC-05, EXC-01).

### Varsayım
- Aşağıdaki dalların bir kısmı ana yolda yaşandı (adım numarası verildi); diğerleri aynı senaryonun varyantı olarak kurgulandı.

### Öneri

| Kod | Durum | Senaryoda | Sistem davranışı | HTTP / uç | Kullanıcı ne görür | PRD | Kontrol | Boşluk |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SD-01 | **Link iptali** | Y-21 | `revokedAt` dolar; token anında geçersiz. Mevcut üyeler ve oturumları etkilenmez. | `DELETE /v1/trips/{tripId}/invites/{inviteId}`; eski link `GET /v1/invites/{token}` → `404` (öneri) | "Bu davet geçerli değil; organizatörden yeni link isteyin." | GRP-02 AC2, §6.5 | AUT-03, LOG-01 | J-27 |
| SD-02 | Süresi dolmuş ya da kullanımı dolmuş link | Deniz'in linki (`maxUses = 1`) G-8'de bir arkadaşına iletilir | `useCount = maxUses`; katılım reddedilir. | `POST /v1/invites/{token}/join` → `404` (öneri) | Aynı genel mesaj; linkin var olup olmadığı sızmaz | GRP-02 AC2 | AUT-03, BUS-02 (paralel son kullanım) | J-27 |
| SD-03 | **Organizatör hesabını siler** | Varyant: Ece G+3'te, transferler bitmeden siler | 14 gün geri alma süresi. Süre dolunca sahiplik Barış'a (ortak organizatör) geçer. Harcama ve oylar "Silinmiş üye" adıyla kalır. Ece'nin IBAN'ı silinir. Ece alacaklı (906,68 TL) olduğu için Mert'in T06'sı alıcısız kalır. | `DELETE /v1/me` | Mert: "Alacaklı hesabını sildi; IBAN görünmüyor." (öneri) | §6.5 satır 1, ACC-05 AC1–AC3 | SES-04, AZ-04 | J-24 |
| SD-04 | **Misafir birleştirme** | Y-20 | Tek transaction: oylar, kısıtlar, harcamalar hedefe taşınır; çakışan oyda yenisi kalır; kaynak `mergedIntoMemberId`. | `POST /v1/trips/{tripId}/members/merge` | Üye listesinde tek "Mert" | §6.5 satır 3 | AZ-04, BUS-02, LOG-01 | J-15 |
| SD-05 | Misafir çerezini kaybeder (e-posta yok) | Varyant: Defne telefonunu değiştirir | Eski üyeliğe dönüş yolu yok; yeni misafir olarak katılır; organizatör birleştirme önerir, Defne yeni cihazdan onaylar (PRD §6.5, 11.12.2026). | `POST /v1/invites/{token}/join`, `POST /v1/trips/{tripId}/members/merge`, `POST .../merge-requests/{requestId}/accept` | İki "Defne" | GRP-03 AC4 | SES-01 | J-15, J-16 |
| SD-06 | **Oylama eşitliği** | Y-29 (tarih: B = C) ve varyant (plan: P1 = P2 = 22 puan) | Tarihte kural var: erken tarih (B). Planda kural yok. Öneri: (1) 1. tercih sayısı çok olan, (2) en uzun yol süresi kısa olan, (3) organizatör seçer, gerekçe istenmez. | — | "Eşitlik: kuralla B seçildi" açıklaması | GRP-06 AC3, GRP-07 AC3 | — | J-08 |
| SD-07 | **Eşzamanlı karar kilitleme** | Y-30 | Tek transaction, `version` koşullu güncelleme; ikinci istek `409`. | `POST /v1/trips/{tripId}/decision` → `409` `type: .../version-conflict` | Barış: "Karar Ece tarafından kilitlendi" ve güncel kart | §6.3, GRP-08 | BUS-01, BUS-02 | — |
| SD-08 | **Idempotency-Key tekrarı** | Y-50 | Aynı anahtar + aynı gövde → ilk yanıt döner. Aynı anahtar + farklı gövde → `422`. Farklı anahtar + aynı gövde → yeni kayıt (E8 gibi). | `POST /v1/trips/{tripId}/expenses` | Tek harcama | LED-01 AC4, Ek A.8 | BUS-02 | J-21 |
| SD-09 | **AI kapalı** | Y-01 (`ai.enabled = false`); varyant: açık ama 4 sn'de yanıt yok | Serbest metin kutusu görünmez; form tam çalışır. Açıksa ve zaman aşımı olursa istemci forma döner, hata ekranı yok. Plan anlatımı yerine şablon metin. | `POST /v1/assistant/parse` çağrılmaz ya da zaman aşımı | Form ve şablon metin | AI-03 AC1–AC2, AI-02 AC2 | AI-03, ARC-05 | — |
| SD-10 | **Rotalama servisi yok** | Varyant: G-19 grup radarı sırasında rotalama motoru çalışmıyor | Süre kuş uçuşu mesafeden türetilir, "yaklaşık" etiketlenir; sert filtre × 1,2 gevşer. Kaan'ın 150 dk menzili 180 dk'ya çıkar; gerçek süresi 183 dk olsa da yaklaşık süre altında kalırsa P1 "uyar" görünebilir. | `POST /v1/trips/{tripId}/radar` → `200` + uyarı | "Süreler yaklaşık; yol servisi şu an çalışmıyor" | §4.7 | ARC-05, EXC-01 | J-33 |
| SD-11 | **Hava servisi yok** | Varyant: G-2'de birincil ve yedek hava kaynağı hata veriyor | Arama ve plan sayfası `200`; `weatherStatus = unavailable`; hava bileşeni nötr. Uyarı işi fırtınayı yakalayamaz. Öneri: son bilinen tahmin zaman damgasıyla gösterilsin. | `GET /v1/places/{placeId}/weather` → `200` (`unavailable`) | "Hava verisi şu an alınamıyor" | §4.6, RAD-06 AC3 | ARC-05, EXC-01 | J-12 |
| SD-12 | Eşzamanlı program ve liste düzenleme | Y-37, Y-48 | Eski `version` ile yazma `409`; istemci güncel hali gösterir. | `PATCH .../itinerary-items/{itemId}`, `PATCH .../checklist-items/{itemId}` | "Bu öğe az önce değişti" | GRP-10 AC3 | BUS-02 | — |
| SD-13 | Başka planın kimliğini deneme | Varyant: Deniz URL'deki `tripId`'yi değiştirir | Misafir oturumu yalnız kendi planına bağlı; `404` (403 değil). | `GET /v1/trips/{başka}` → `404` | Genel "bulunamadı" | §6.2, GRP-03 AC3 | AZ-01, AZ-04 | — |
| SD-14 | Harcamada başka plandan üye kimliği | Varyant: istemci hatası `shares[]` içine başka plandaki bir `memberId` koyar | Gövdedeki her üye kimliği aynı `tripId` kapsamında doğrulanır; değilse `422`. | `POST .../expenses` → `422` | Alan hatası | LED-01, AZ-04 | AZ-04, INP-01 | — |
| SD-15 | Çıkarılan üye eski çerezle yazar | Y-21 sonrası m13 oy vermeyi dener | Oturum iptal edildi; istek reddedilir; oyları zaten silindi. | `PUT .../votes/me` → `404` | "Bu plana erişimin yok" | GRP-14 AC3 | SES-04 | — |
| SD-16 | Katılım kötüye kullanımı | Y-21 sırasında topluluktan çok sayıda deneme | Aynı IP ya da cihazdan saatte 10'dan fazla katılım denemesi reddedilir. | `POST /v1/invites/{token}/join` → `429` + `Retry-After` | "Çok fazla deneme" | GRP-03 AC5 | RES-01, AUT-02 | — |
| SD-17 | Misafir IBAN paylaşmak ister | Y-58 | İzin matrisi gereği reddedilir; hesaba yükseltmeye yönlendirilir. | `PUT /v1/me/payout-info` misafir oturumuyla → `403` | "IBAN paylaşmak için hesap aç" | §6.2, LED-04 AC1 | AZ-01 | J-16 |
| SD-18 | Tutar bölüşümünde toplam uyuşmazlığı | Y-51 | `422`, alan bazında hata. | `POST .../expenses` → `422` | "Paylar toplamı tutardan 36,00 TL fazla" | LED-01 AC2 | INP-01 | — |

### Açık soru
- SD-03'te alacaklı organizatörün hesap silmesi borçluları çıkmaza sokuyor. Öneri: açık alacak varsa hesap silme ekranı uyarsın; silmeden önce IBAN'ı ilgili borçlulara gösterme süresi tanınsın ya da defter "dış hesaplaşma yapıldı" diye kapatılabilsin (§19 J-24).
- SD-10'da kuş uçuşu mesafeden süreye dönüşüm katsayısı tanımsız (§19 J-33).

---

## 14. Güvenlik temas noktaları (red-team)

### Doğrulanmış
- PRD Ek B, grup hikâyeleri için şu P0 kontrolleri listeliyor: AUT-03, SES-01, SES-04, AZ-01, AZ-04, BUS-01, BUS-02, API-02, RES-01, WEB-01, WEB-03; defter için BUS-02, BUS-04, KEY-02, LOG-02, DAT-02, FIL-04 ([30-prd.md](30-prd.md) Ek B).
- Kontrol kartları (erişim: 11.12.2026): AUT-03 "token'ı kullanıcı, amaç, süre ve tekil kimliğe bağla"; BUS-02 "kontrol ile güncellemeyi aynı transaction içinde yürüt… en fazla bir geçerli etki"; AZ-04 "body içindeki her referansı kapsamla"; BUS-05 "beklerken yetki kaybını ele al… çift yan etki oluşmaz" (`redteam controls AUT-03 BUS-02 AZ-04 BUS-05 --full`).

### Varsayım
- Kod olmadığı için her satırın durumu **Doğrulanacak**. Test senaryoları [43-api.md](43-api.md) ve [40-architecture.md](40-architecture.md)'deki güvenlik eşlemesine girdi olarak önerilir.

### Öneri

| Adım | Tehdit | Kontrol (P0) | Beklenen davranış ve test fikri | Durum |
| --- | --- | --- | --- | --- |
| Y-08, Y-41 | Davet token'ının tahmini, yeniden kullanımı, yanlış amaçla kullanımı | AUT-03 | ≥ 128 bit, yalnız hash saklanır; yalnız "bu plana katıl" amacı. Test: link #2'ye (`maxUses = 1`) iki paralel katılım → yalnız biri başarılı; token ile giriş ya da başka plan denemesi → red. | Doğrulanacak |
| Y-12 | Misafir oturumunun çalınması ya da plan dışına taşması | SES-01, AZ-01 | `__Host-`, HttpOnly, Secure, SameSite=Lax; oturum tek `tripId`'ye bağlı. Çerez ve bearer birlikte → `400`. | Doğrulanacak |
| Y-12…Y-64 | Çerezli yazma isteklerinde CSRF | WEB-03 | Oy, RSVP, harcama, transfer isteklerinde çift gönderimli token + `Origin` kontrolü. Test: yabancı origin'den oy → red. | Doğrulanacak |
| Y-20, SD-14 | İç içe kimlikle başka plana yazma | AZ-04 | `merge` gövdesindeki iki üye, `shares[].memberId`, `payerMemberId`, transferdeki `toMemberId` aynı `tripId`'de olmalı. | Doğrulanacak |
| Y-21, SD-15 | Çıkarılan üyenin erişimi sürmesi | SES-04 | Çıkarma anında o plana bağlı bütün oturumlar geçersiz; kuyruktaki bildirimleri de gönderilmez (BUS-05). | Doğrulanacak |
| Y-23, Y-26 | Bütçe tutarı ve anonim oyların sızması | API-02 | Bütçe tutarı yalnız sahibine dönen yanıtta; diğerlerine yalnız `hasBudget`. Anonim oylamada oy–seçenek eşleşmesi hiçbir uçta yok. | Doğrulanacak |
| Y-26, Y-30, Y-37, Y-48, Y-50 | Yarış koşulu ve çift etki | BUS-02 | Oy tekilliği (veritabanı kısıtı), karar için koşullu güncelleme, program ve liste için `version`, harcama ve transfer için `Idempotency-Key`. Test: iki replika üzerinden paralel karar → bir `201`, bir `409`. | Doğrulanacak |
| Y-29, Y-47, Y-61 | Worker'ın eski yetkiyle iş yapması, çift bildirim | BUS-05 | Oylama kapanışı, hava uyarısı ve `completed` geçişi güncel üyelik ve durumla çalışır; tekrar teslimde tek bildirim. | Doğrulanacak |
| Y-30, Y-46, Y-64 | Durum makinesi atlatma, görevler ayrılığı | BUS-01 | `decided`'da seçenek eklenemez, `archived`'da defter salt okunur; yeniden yayın dört göz. | Doğrulanacak |
| Y-06, Y-36, Y-51 | Kullanıcı metninin HTML ya da betik olarak işlenmesi | WEB-01, INP-03 | Plan adı, program notu, harcama açıklaması düz metin; OG görselinde kaçışlı çizim. | Doğrulanacak |
| Y-09, Y-33 | Paylaşım görselinde ve takvim dosyasında veri sızıntısı | AZ-03, DAT-02 | OG görseli ve `.ics` üye adı içermez; önbellek anahtarı plan durumu değişince geçersizleşir. | Doğrulanacak |
| Y-38, Y-49 | Açık yönlendirme | EXT-01 | `/r/{token}` yalnız katalogda kayıtlı hedefe 302. | Doğrulanacak |
| Y-57, Y-59 | IBAN sızıntısı | KEY-02, LOG-02 | Uygulama düzeyinde şifreleme; yalnız borçluya; loglarda maskeli; analitiğe ve LLM'e gitmez. | Doğrulanacak |
| Y-58 | Kod tahmini, kilitleme istismarı | AUT-02, AUT-05, PRS-01, SES-02 | Kod başına 5 deneme; e-posta ve IP başına sınır; CAPTCHA atomik; e-posta NFKC + küçük harf; yükseltmede oturum yenilenir. | Doğrulanacak |
| Y-21, Y-44, Y-46 | İz bırakmayan kritik işlem | LOG-01 | Üye çıkarma, link iptali, birleştirme, acil kaldırma ve yeniden yayın yapılandırılmış olay olarak kaydedilir. | Doğrulanacak |
| Y-44, Y-46 | Admin yüzeyine internetten erişim | NET-02, AUT-01 | Admin paneli yalnız iç ağ; SSO + MFA. | Doğrulanacak |
| Y-02, Y-44 | Yayından kalkmış tesisin görünmesi | AZ-02 | Yayın filtresi hem sorguda hem veritabanı görünümünde. Test: `suspended` tesis grup radarında da dönmez. | Doğrulanacak |
| Y-24, SD-16 | Kaynak tüketimi | RES-01 | Grup radarı, katılım ve bildirim için çok boyutlu kota. | Doğrulanacak |

### Açık soru
- Organizatörün tek başına birleştirme yapabilmesi bir kimliğe bürünme yolu açar mı (bir misafirin cihazı başka bir üye adına oy verir hale gelir)? Katalogda bu senaryoya doğrudan uyan kontrol yok; AZ-04 ve SES-02 en yakını. Kataloğa "plan içi kimlik birleştirme" için bir kontrol eklenmesi kullanıcıya önerilebilir (katalog değiştirilmedi; §19 J-15).

---

## 15. KVKK ve hukuki temas noktaları

### Doğrulanmış
- Aydınlatma ilk iletişimde yapılmalı; aydınlatma ve açık rıza ayrı alınmalı; ticari elektronik ileti önceden onay ve İYS gerektirir; işlem iletileri için ayrı onay gerekmez ([12-legal.md](12-legal.md) §8).
- Davet modeli: platformun üçüncü kişilere SMS ya da e-posta göndermesi yerine organizatörün linki kendi kanalından paylaşması önerildi ([12-legal.md](12-legal.md) §8 Öneri; PRD İL-09).
- Para hareketi olmayan masraf defteri düşük riskli; ödeme emri başlatma ya da hesap bilgisi hizmeti lisans gerektirir; "cüzdan", "bakiye" gibi ifadeler izlenim riski taşır ([12-legal.md](12-legal.md) §7).
- Konaklama tanıtımında belge no zorunlu; belgesiz tesisin tanıtımı yasak; Bakanlık uyarısından sonra 24 saat ([12-legal.md](12-legal.md) §4).
- Tek toplam fiyatlı birleşik düzenlemeler paket tur riski taşır ([12-legal.md](12-legal.md) Risk matrisi; PRD İL-04).

### Varsayım
- Grup içindeki ad, ilçe ve RSVP bilgisinin üyelerle paylaşılması grup planının doğası gereği; hukuki sebebi henüz belirlenmedi (PRD S-05).

### Öneri

| Temas noktası | Adım | Ne işlenir / ne gösterilir | Dayanak | Not |
| --- | --- | --- | --- | --- |
| Aydınlatma — misafir katılımı | Y-12, Y-15, Y-17, Y-18, Y-41 | Katılım ekranında, "Katıl" düğmesinden önce kısa aydınlatma + tam metin bağlantısı | GRP-03 AC1, ACC-06 AC1; Tebliğ md. 6 ([12-legal.md](12-legal.md) §8) | Misafir verisinin hukuki sebebi **[HUKUK-UZMAN]** (S-05) |
| Aydınlatma — hesaba yükseltme | Y-58 | Kayıt aydınlatması; pazarlama izni ayrı kutucuk, varsayılan işaretsiz | ACC-03 AC3, ACC-06 AC1, AC3 | İYS kaydı yalnız pazarlama izni için |
| Çerez bandı | Y-12 | "Reddet" ve "Kabul et" eşit; misafir oturum çerezi zorunlu çerez | ACC-06 AC2 | Mert, Defne, Zeynep, Can, Kaan analitiği reddetti; olayları yalnız sunucu sayacında |
| Davet | Y-08, Y-09, Y-41 | Platform mesaj göndermez; link organizatörün kanalından | İL-09 | Davet edilip katılmayanın verisi yok |
| Konum | Y-01, Y-23 | İlçe seçimi; H3 hücresi; ham koordinat yok; diğer üyeler yalnız ilçe görür | İL-10, RAD-02 AC2, GRP-05 AC2 | — |
| Bütçe | Y-23, Y-34 | Tutar yalnız sahibine; diğerlerine "bütçe kısıtı var" | GRP-05 AC2 | Defne'ye özel uyarı öneri; PRD'de yok |
| Serbest metin | Y-36, Y-51 | Program notu, liste ve harcama açıklaması özel nitelikli veri içerebilir (ör. sağlık) | [12-legal.md](12-legal.md) §8 Varsayım | Engellenemez; LLM'e ve analitiğe gönderilmez; uyarı metni gerekip gerekmediği **[HUKUK-UZMAN]** |
| İsimli oylar | Y-26, Y-27 | Oylar plan üyelerine isimli; anonim seçenek var | GRP-06 AC5 | — |
| Paylaşım görselleri ve takvim | Y-09, Y-33 | Üye adı ve sayısı yok | GRP-02 AC5, GRP-12, GRP-13 | — |
| Tesisle iletişim | Y-38 | WhatsApp hazır mesajında ad ve telefon yok; tıklama kaydında kişisel veri yok | PLC-03 AC2, OUT-02 AC2 | Rezervasyon için ad, telefon ve kişi listesini Ece tesise kendisi verir; platform dışı |
| Plan beyanı | Y-04, Y-32 | "Bu plan bir öneridir… rezervasyon ya da ödeme almaz." Plan detayında ve karar kartında | PLC-05 AC2, İL-04 | Beyan metni avukat onayı (PRD §14 yayın kapısı 2) **[HUKUK-UZMAN]** |
| Kişi başı toplam tahmin | Y-31, Y-35 | Aralık, "tahmini" etiketi, bileşen dökümü, sabit uyarı | GRP-09 AC6, İL-04 | Kişi başı **toplam** gösterimi "tek toplam fiyat" algısı yaratır mı? **[HUKUK-UZMAN]** (J-28) |
| Belge no | Y-04, Y-27, Y-32 | Tesis kartı, plan seçeneği kartı ve karar kartında belge türü, no, doğrulama tarihi | PLC-01 AC1, GRP-07 AC2, İL-02 | — |
| Askıya alınan tesis | Y-44 → Y-46 | Aramadan düşer; karar kartında yalnız uyarı | GRP-08 AC3, İL-01; [12-legal.md](12-legal.md) §4 | Kilitli kararda ad ve ilçe gösterimi **[HUKUK-UZMAN]** (J-14) |
| Para hareketi | Y-40, Y-59…Y-63 | Kapora ve transferler platform dışında; "Gönderdim / Aldım" yalnız kayıt; dil "borç durumu", "hesaplaşma" | İL-03, LED-02 AC3, LED-03 AC2 | — |
| IBAN | Y-57…Y-60 | Yalnız borçluya, kopyala; maskeli liste; derin bağlantı yok | LED-04 AC1–AC5 | 6493 md. 12(1)(f) açısından **[HUKUK-UZMAN]** (S-04) |
| Hava uyarısı | Y-47 | "Resmî meteorolojik uyarı değildir; MGM uyarılarını kontrol edin." | §4.6 | — |
| Kapora iadesi (dal B2) | Y-46 B2 | Platform taraf değil | PLC-05 AC2 | Tüketici hakları ve platformun bilgilendirme yükü **[HUKUK-UZMAN]** |
| Saklama | Y-64 | Arşivlenen plan 24 ay sonra silinir; misafir verisi plan silinince; arama kaydı 30 gün | NFR-10 | Sürelerin yeterliliği **[HUKUK-UZMAN]** |
| Hesap silme | SD-03 | Profil, e-posta, IBAN silinir; harcama ve oylar anonimleşir | ACC-05 AC2 | — |
| Yurt dışı aktarım | Y-28, Y-30 | Bildirim e-postaları sağlayıcıya gider | PRD §8 Açık soru | Sağlayıcının konumu **[HUKUK-UZMAN]** |

### Açık soru
- Organizatörün grup verisi üzerindeki kişisel/ev içi istisnası (KVKK md. 28(1)(a)) platformun veri sorumluluğunu değiştirmez; misafir verisinin hukuki sebebi meşru menfaat mi, sözleşmenin kurulması mı? **[HUKUK-UZMAN]** ([12-legal.md](12-legal.md) §8 Varsayım; PRD S-05)
- Misafirin verdiği e-posta doğrulanmadan bildirim gönderilirse yanlış adrese grup bilgisi gidebilir. Bildirim öncesi e-posta doğrulaması gerekli mi? (§19 J-34)

---

## 16. Duygusal yolculuk, sürtünme ve bugünkü akışla karşılaştırma

### Doğrulanmış
- Bugünkü fiili akış parçaları:
  - WhatsApp anketi en fazla 12 seçenek alıyor; çoklu seçim, gizli oy ve bitiş zamanı var.
  - WhatsApp etkinlik kartında sohbette olmayan kişi davet edilemiyor; gruba sonradan katılan eski etkinliği göremiyor; etkinliği tek kişi düzenliyor; masraf defteri, kişi başı maliyet ve çok günlük program yok.
  - Kaynak: [20-competitors.md](20-competitors.md) §3.5.
- Splitwise'ın ücretsiz katmanı günde 4 harcamayla sınırlı; arayüz Türkçe değil; para transferi Türkiye'de yok ([20-competitors.md](20-competitors.md) §3.1).
- Payla Türkçe, TL ve IBAN akışıyla çalışıyor; oylama ve program yok ([20-competitors.md](20-competitors.md) §3.6).
- Hiçbir rakip sürüş süresi menzili, hava ile Türkiye konaklama önerisi ve kişi başı toplam plan maliyetini birleştirmiyor ([20-competitors.md](20-competitors.md) §10 boşluk 1, 2, 7).

### Varsayım
- His puanları (1–5) bu senaryonun kurgusal tahminidir; kullanıcı araştırmasıyla ölçülmedi.

### Öneri

**Duygusal yolculuk ve sürtünme**

| Aşama | Kim | His (1–5) | Sürtünme / risk | Ürünün cevabı | Kalan açık |
| --- | --- | --- | --- | --- | --- |
| Keşif (G-21) | Ece | 4 | Hava bilinmiyor; yol bileşeni düşük, kafa karıştırıcı | Belge no, yol süresi, "neden bu sırada", ufuk dışı açıklaması | J-32 |
| Davet (G-21) | Ece | 5 | Linki paylaşmak tek dokunuş | OG kartı, 6 dakikada paylaşım | — |
| Katılım (G-21…G-19) | Mert, Defne, Tolga | 5 | Uygulama indirmeden ad yazıp katılmak | Misafir oturumu | — |
| İkinci cihaz (G-20) | Mert | 2 | E-posta vermediği için ikinci kez katılmak zorunda | Organizatör birleştirmesi | J-15, J-16 |
| Link yayılması (G-18) | Ece, Kaan | 1 | Yabancı plana girdi, oyları gördü | Bildirim, üye çıkarma, link iptali | J-27 |
| Kısıtlar (G-19) | Kaan | 2 | "Menzil dışında" uyarısı kişiyi hedef gösterir | Yalnız ilçe ve menzil görünür; bütçe gizli | — |
| Oylama (G-20…G-17) | Can, Burcu | 4 | Hatırlatma gerektiren üyeler | Üç düzeyli tarih oyu; sıralı plan oyu | — |
| Oylama (G-18) | Defne | 2 | Misafir, e-posta yok; hatırlatmayı görmedi | Yok (yalnız uygulama içi) | J-11 |
| Karar (G-16) | Barış | 3 | Aynı anda kilitledi, `409` gördü | Güncel kart ve açıklama | — |
| Karar (G-16) | Ece, Mert | 5 | "Ne kadar tutacak?" sorusunun cevabı | Kişi başı aralık, Belki senaryosu | J-10 |
| Bütçe (G-15) | Defne | 2 | Tahmin bütçesinin üstünde | Yalnız ona görünen uyarı (öneri) | J-03 |
| Hazırlık (G-15…G-3) | Barış, Zeynep | 4 | Program ve liste WhatsApp'ta kaybolmuyor | Program, kamp şablonu, `409` | — |
| Sonradan katılma (G-9) | Deniz | 5 | Eski mesajları okumadan her şeyi görmek | Karar, maliyet, program görünür | — |
| Vazgeçme (G-5) | Kaan, Ece | 2 | Kimse fark etmedi; harcama ve liste güncellenmedi | Maliyet yeniden hesaplandı | J-11, J-21, J-35 |
| Tesis krizi (G-6) | Ece | 1 | Kapora ödenmiş tesis "listelenmiyor" | Uyarı + bildirim | J-14, J-36 |
| Hava (G-2) | Barış, Elif | 3 | Fırtına; plan değişmeli | Kırmızı uyarı, program düzenleme | J-12 |
| Gezi (G) | Tolga | 4 | Zayıf şebekede çift kayıt korkusu | `Idempotency-Key` | — |
| Defter (G+1) | Ozan | 3 | Tutar bölüşümünde `422` | Alan bazında hata ve fark tutarı | — |
| Hesaplaşma (G+3) | Deniz, Can | 5 | "Kime ne göndereceğim?" | Tek transfer, IBAN kopyala | — |
| Hesaplaşma (G+3) | Burcu | 2 | 4 transfer, biri 59,18 TL | Yok | J-19 |
| İtiraz (G+4) | Mert, Ece | 2 | "Almadım" tatsızlığı; Mert'e bildirim yok | Durum geçişi | J-11, J-17 |
| Arşiv (G+7) | Ece | 5 | Herkes sıfır | Arşiv | J-23 |

```mermaid
journey
    title İğneada hafta sonu duygusal yolculuğu (1 kötü, 5 iyi)
    section Keşif G-21
      Radar İğneada'yı belge no ve yol süresiyle buldu: 4: Ece
      Hava henüz bilinmiyor: 3: Ece
    section Davet ve katılım
      Uygulama indirmeden katıldı: 5: Mert, Defne, Tolga
      İkinci cihazda yeniden katılmak zorunda kaldı: 2: Mert
      Link yanlış topluluğa yayıldı: 1: Ece, Kaan
    section Kısıt ve oylama
      Menzil dışında uyarısı: 2: Kaan
      Üç düzeyli tarih oyu: 4: Burcu, Can
      Hatırlatmayı göremedi: 2: Defne
    section Karar G-16
      Aynı anda kilitleme ve 409: 3: Barış
      Kişi başı tahmin göründü: 5: Ece, Mert
      Bütçemin üstünde ve bunu yalnız ben görüyorum: 2: Defne
    section Hazırlık
      Program ve liste tek yerde: 4: Barış, Zeynep
      Sonradan katıldı ve her şeyi gördü: 5: Deniz
      Vazgeçtiğini kimse fark etmedi: 2: Kaan, Ece
    section Kriz
      Tesis artık listelenmiyor: 1: Ece
      Fırtına uyarısı ve plan B: 3: Barış, Elif
    section Gezi
      Zayıf şebekede çift kayıt olmadı: 4: Tolga
      Tutar bölüşümünde hata: 3: Ozan
    section Hesaplaşma
      Kime ne göndereceğim net: 5: Deniz, Can
      Dört ayrı transfer biri 59 TL: 2: Burcu
      Almadım itirazı: 2: Mert, Ece
      Arşiv ve herkes sıfır: 5: Ece
```

**Bugünkü akışla karşılaştırma (WhatsApp + Splitwise/Payla)**

| İş | Bugün | Bu yolculukta | Dayanak |
| --- | --- | --- | --- |
| Nereye gidelim? | Biri Google Maps'e ve OTA'lara bakar; "İstanbul'a yakın" listeleri menzil tanımlamaz; İğneada neredeyse hiç çıkmaz | Radar: menzil sert filtresi, belge no, ufuk dışı hava açıklaması; 3 İğneada planı | [20-competitors.md](20-competitors.md) §5, §10 boşluk 1, 5 |
| Gruba davet | WhatsApp grubu zaten var; etkinlik kartına sohbette olmayan davet edilemez | Link herkese çalışır; Deniz kararın ardından ikinci linkle katılır | §3.5 |
| Sonradan katılan | Eski etkinliği ve anket geçmişini göremez | Deniz kararı, maliyeti, programı ve listeyi görür | §3.5 |
| Tarih anketi | Tek düzeyli seçim; "olabilir" ayrımı yok; çoklu seçimle yaklaşılır | Üç düzeyli oy ve kurallı sıralama (B = C eşitliği erken tarihle çözüldü) | §3.5; GRP-06 |
| Yer anketi | Link mesajları + anket; maliyet ve yol süresi yan yana yok | Seçenek kartında kişi başı tahmin, en uzun yol, hava, belge no; sıralı puan | §3.5, §10 boşluk 7; GRP-07 |
| Düzenleme yetkisi | Etkinliği tek kişi düzenler | Organizatör + ortak organizatör; program herkese açık | §3.5; §6.2 |
| Kişi başı maliyet | Excel ya da kafadan hesap | GRP-09: aralık, Belki senaryosu, ünite kombinasyonu | §10 boşluk 7 |
| Ortak program ve liste | Sabitlenmiş mesaj, not | Program (`409` korumalı), kamp şablonu | §3.5 |
| Masraf | Splitwise (İngilizce arayüz, ücretsiz katmanda günlük 4 harcama sınırı) ya da Payla (oylama yok) ayrı uygulama; herkes ayrıca indirmeli | Aynı link içinde defter; misafirler de harcama girer (Tolga, Mert) | §3.1, §3.6 |
| Hesaplaşma | Splitwise'ta öneri var ama Türkiye'de transfer yok; IBAN WhatsApp'tan sorulur | Öneri + IBAN kopyala + "Gönderdim/Aldım"; platform para taşımaz | §3.1, §3.6; [12-legal.md](12-legal.md) §7 |
| Hava değişikliği | Biri hava uygulamasına bakıp gruba yazar | Karar kartında uyarı ve bildirim; program düzenleme | §10 boşluk 2 |

### Açık soru
- Bugünkü akışın sürtünmesi kullanıcı görüşmesiyle ölçülmedi ([20-competitors.md](20-competitors.md) §3 Açık soru). Bu tablo görüşme rehberine girdi olmalı.

---

## 17. Analitik olaylar ve North Star katkısı

### Doğrulanmış
- North Star: haftalık karara bağlanan grup planı; tanım: kararı kilitlenmiş ve en az 3 "Geliyorum" yanıtı almış plan ([30-prd.md](30-prd.md) §13).
- Olay sözlüğü (rızaya bağlı) ve kural: olaylar kişisel veri taşımaz; plan adı, üye adı ve serbest metin olaya yazılmaz; rıza yoksa yalnız sunucu tarafında kullanıcıya bağlanmayan toplam sayaçlar (§13).

### Varsayım
- Analitiğe rıza verenler: Ece, Barış, Elif, Ozan, Tolga, Burcu, Deniz. Reddedenler: Zeynep, Can, Mert, Defne, Kaan. Aşağıdaki sayılar gerçekleşen eylem sayısıdır; rızasız eylemler yalnız sunucu sayacına yansır.

### Öneri

| Olay (PRD §13) | Adım | Eylem sayısı | Örnek özellikler (kişisel veri yok) |
| --- | --- | --- | --- |
| `radar_search_submitted` | Y-02 | 1 | `rankingVersion`, `resultCount = 3`, `weatherStatus = out_of_range`, `aiUsed = false` |
| `plan_viewed` | Y-03…Y-05 | ≥ 3 | `rank`, `regionCode` |
| `plan_reason_expanded` | Y-03 | 1 | `rank` |
| `trip_created` | Y-06 | 1 | `source = radar_plan` |
| `invite_link_created` | Y-08, Y-41 | 2 | `ttlDays` (14, 7), `maxUses` (15, 1) |
| `invite_opened` | Y-10…Y-21, Y-41 | ≥ 13 | `sessionType` (guest / user) |
| `trip_joined` | Y-10…Y-21, Y-41 | 13 (m02–m14; m09 mükerrer, m13 yabancı dahil) | `memberRole`, `client` (web / mobile) |
| `rsvp_set` | Y-22, Y-39, Y-41, Y-42 | 14 | `value` |
| `vote_cast` | Y-26, Y-27 | tarih 13 (2'si sonra silindi), plan 10 | `pollType` |
| `trip_decided` | Y-30 | 1 | `matchesPollWinner = true`, `daysSinceCreated = 5` |
| `trip_reopened` | (dal B2) | 0 | `reasonProvided` |
| `itinerary_item_added` | Y-36, Y-48 | 10 | `fromPlan` |
| `expense_added` | Y-40, Y-50…Y-55 | 8 (E1–E8) | `category`, `splitType`, `memberCount`; tutar yazılmaz (öneri) |
| `transfer_marked_sent` | Y-59…Y-63 | 11 | — |
| `transfer_confirmed` | Y-59…Y-63 | 10 | — |
| `outbound_clicked` | Y-38, Y-49 ve gezi | 3 | `surface` (trip_decision, plan_detail), `kind = direct` |
| `report_submitted` | Y-43 | 1 (grup dışı) | `reason = license` |
| `ai_parse_used`, `ai_parse_corrected` | — | 0 | AI kapalı |

**North Star katkısı:** Plan, ISO 2027-W34 haftasında (Y-30, 25.08.2027) karara bağlandı ve 10 "Geliyorum" aldı → **+1**.

| PRD §13 metriği | Bu plandaki değer | Beta hedefi | Sonuç |
| --- | --- | --- | --- |
| Radar araması → plan detayı | 1 arama, 3 detay | ≥ %40 | Karşılar |
| Plan detayı → "Grupla planla" | 3 detaydan 1 | ≥ %10 | Karşılar (%33) |
| Davet açılışı → katılım | Link #1: 12 katılım; açılış sayısı rızaya bağlı | ≥ %50 | Ölçülemez (rızasız açılışlar sayaçta) |
| Oy verme oranı | Tarih %100, plan %90,9 | ≥ %70 | Karşılar |
| Açılıştan karara süre | 5 gün 1 saat | Medyan ≤ 5 gün | Sınırda (1 saat aşar) |
| Plan başına yeni katılımcı | Kararda 3 misafir; G-9'da 4 | ≥ 4 | Tanıma göre değişir (§19 J-26) |
| Misafirin 60 günde hesap açması | 1 / 4 (Tolga) | ≥ %15 | Karşılar (%25) |
| ≥ 1 harcama | 7 aktif | ≥ %40 plan | Karşılar |
| Plan başına dış tıklama | 3 | ≥ 2 | Karşılar |
| Organizatörün 60 günde ikinci planı | Bilinmiyor | ≥ %25 | — |

### Açık soru
- Sözlükte bu yolculukta gereken olaylar yok: `group_radar_run`, `invite_revoked`, `member_removed`, `members_merged`, `poll_closed`, `cost_allocation_changed`, `checklist_item_claimed`, `expense_edited`, `expense_deleted`, `transfer_disputed`, `guest_upgraded`, `weather_alert_sent`, `trip_place_unlisted`, `trip_completed`, `trip_archived` (§19 J-25).
- Karar yeniden açılıp başka haftada tekrar kilitlenirse North Star iki kez mi sayılır? İptal edilen kararlı plan sayılır mı? "Plan başına yeni katılımcı" karar anında mı, gezi sonunda mı ölçülür? (§19 J-26)

---

## 18. Diyagramlar

### Doğrulanmış
- Diyagramlardaki uçlar PRD Ek A.8'den, varlık adları Ek A.2'den, durum geçişleri §6.3 ve Ek A.3'ten alındı. Dağıtım birimleri (web, api, worker, PostgreSQL, outbox) ortak teknik kararlarla uyumlu: olaylar Postgres transactional outbox → BullMQ ([40-architecture.md](40-architecture.md)).

### Varsayım
- Diyagramlar mantıksal akışı gösterir; CDN/WAF, önbellek ve servis kimliği katmanları sadelik için çizilmedi.

### Öneri

#### 18.1 Davet ve katılım (Y-08 … Y-21)

```mermaid
sequenceDiagram
    autonumber
    actor Ece as Ece (organizatör)
    participant WA as WhatsApp grubu
    actor Mert as Mert (misafir)
    participant WEB as web (Next.js)
    participant API as api (/v1)
    participant DB as PostgreSQL
    participant Q as outbox ve worker
    Ece->>API: POST /v1/trips/{tripId}/invites (Idempotency-Key)
    API->>DB: TripInvite (tokenHash, expiresAt 14 gün, maxUses 15)
    API-->>Ece: 201 ve link /j/{token} (ham token yalnız bu yanıtta)
    Ece->>WA: Linki kendi grubuna yapıştırır (platform mesaj göndermez)
    WA->>WEB: Önizleme isteği /j/{token}
    WEB->>API: GET /v1/invites/{token}
    API-->>WEB: Plan adı, tarih aralığı, bölge (üye adı ve sayısı yok)
    WEB-->>WA: Open Graph kartı (GET /og/invites/{inviteId}.{sig}.png)
    Mert->>WEB: Linke dokunur (telefon)
    WEB-->>Mert: Katılım ekranı, aydınlatma metni, çerez bandı
    Mert->>API: POST /v1/invites/{token}/join (ad Mert, Idempotency-Key)
    API->>DB: Tek transaction: hash eşleşmesi, süre, iptal, kullanım sınırı, useCount artışı, TripMember guest
    API->>DB: Session (misafir, yalnız bu tripId)
    API->>Q: outbox kaydı: üye katıldı
    API-->>Mert: 201 ve __Host- çerezi (HttpOnly, Secure, SameSite=Lax)
    Q-->>Ece: Uygulama içi ve push: Plana yeni üye katıldı
    Mert->>API: Ertesi gün iş dizüstüsünden aynı link (çerez yok)
    API->>DB: TripMember m09 (mükerrer guest)
    Ece->>API: POST /v1/trips/{tripId}/members/merge (m09 kaynak, m04 hedef)
    API->>DB: Tek transaction: oylar ve kısıtlar taşınır, çakışan oyda yenisi kalır, mergedIntoMemberId
    Note over Ece,DB: G-18: link yanlış topluluğa yayıldı, yabancı m13 katıldı
    Ece->>API: DELETE /v1/trips/{tripId}/members/{m13}
    API->>DB: removedAt, oylar silinir, m13 oturumları iptal
    Ece->>API: DELETE /v1/trips/{tripId}/invites/{inviteId}
    API->>DB: revokedAt (eski link artık geçersiz)
```

#### 18.2 Oylama ve karar (Y-26 … Y-31)

```mermaid
sequenceDiagram
    autonumber
    actor U as Üyeler (11)
    actor Ece as Ece (organizatör)
    actor Baris as Barış (ortak organizatör)
    participant API as api (/v1)
    participant DB as PostgreSQL
    participant W as worker (BullMQ)
    U->>API: PUT /v1/trips/{tripId}/polls/{datePollId}/votes/me (yes, maybe, no)
    API->>DB: Vote upsert (pollId, optionId, memberId tekil)
    U->>API: PUT /v1/trips/{tripId}/polls/{planPollId}/votes/me (rank 1-3)
    API->>DB: Vote upsert
    W->>DB: G-18 20:00 oy vermeyenleri güncel üyelikle bul
    W-->>U: Son 24 saat (Can e-posta ve push, Defne yalnız uygulama içi)
    W->>DB: G-17 20:00 iki oylama open durumundan closed durumuna
    W-->>Ece: Oylama kapandı (tarih B, plan P1)
    par İki organizatör aynı anda
        Ece->>API: POST /v1/trips/{tripId}/decision (B, P1, version 14)
    and
        Baris->>API: POST /v1/trips/{tripId}/decision (B, P1, version 14)
    end
    API->>DB: Koşullu güncelleme, version 14 ise 15 yap (tek satır etkilenir)
    API-->>Ece: 201 TripDecision v1, status decided
    API-->>Baris: 409 problem+json, version-conflict
    Baris->>API: GET /v1/trips/{tripId}
    API-->>Baris: Güncel karar (Ece kilitledi)
    API->>DB: CostEstimate (decisionId, going 10, maybe 1)
    API->>W: outbox kaydı: karar kilitlendi
    W-->>U: Karar kilitlendi (uygulama içi, e-posta, push)
    Ece->>API: PUT /v1/trips/{tripId}/cost-estimate/allocation (2 B4, 1 B2, 1 CP)
    API-->>Ece: Kişi başı 3.250 - 3.820 TL, Belki senaryosu 2.954 - 3.473 TL
```

#### 18.3 Masraf ve hesaplaşma (Y-50 … Y-63)

```mermaid
sequenceDiagram
    autonumber
    actor Tolga as Tolga (misafir)
    actor Burcu as Burcu (mobil)
    actor Elif as Elif
    actor Mert as Mert (misafir)
    actor Ece as Ece
    participant API as api (/v1)
    participant DB as PostgreSQL
    Tolga->>API: POST /v1/trips/{tripId}/expenses (Idempotency-Key K1, 587460 kuruş, eşit 11)
    API->>DB: Expense E4, 11 pay, IdempotencyKey K1 ve yanıtı
    API--xTolga: 201 (yanıt zayıf şebekede kaybolur)
    Tolga->>API: Aynı gövde, aynı K1
    API->>DB: K1 bulundu, gövde özeti aynı
    API-->>Tolga: İlk yanıtın aynısı (aynı expenseId, yeni kayıt yok)
    Burcu->>API: GET /v1/trips/{tripId}/settlement
    API-->>Burcu: Net durumlar ve 10 transferlik öneri (toplam net 0)
    Burcu->>API: GET /v1/trips/{tripId}/members/{elifId}/payout-info
    API-->>Burcu: Elif'in IBAN'ı (yalnız borçluya, kopyala)
    Note over Burcu: Para kendi bankasından gider, platform dışında
    Burcu->>API: POST /v1/trips/{tripId}/transfers (Elif'e 252169 kuruş, Idempotency-Key)
    API->>DB: Transfer T05 marked_sent
    API-->>Elif: Bildirim: Gönderdim işaretlendi
    Elif->>API: POST /v1/trips/{tripId}/transfers/{T05}/confirm
    API->>DB: T05 confirmed
    Mert->>API: POST /v1/trips/{tripId}/transfers (Ece'ye 90668 kuruş)
    API->>DB: T06 marked_sent
    alt Ece parayı görmedi
        Ece->>API: POST /v1/trips/{tripId}/transfers/{T06}/dispute
        API->>DB: T06 disputed
        Note over Mert,API: Yeniden işaretleme ucu Ek A.8'de yok (J-17)
        Mert->>API: T06 yeniden marked_sent
        Ece->>API: POST /v1/trips/{tripId}/transfers/{T06}/confirm
        API->>DB: T06 confirmed
    else Ece parayı gördü
        Ece->>API: POST /v1/trips/{tripId}/transfers/{T06}/confirm
        API->>DB: T06 confirmed
    end
```

#### 18.4 Kriz dalları (Y-43 … Y-49)

```mermaid
flowchart TD
    A["G-6: belge nedenli bildirim, Report open"] --> B["Moderatör: acil yayından kaldır, Place suspended"]
    B --> C["Karar kartı: Tesis artık listelenmiyor, Ece'ye bildirim"]
    C --> D{"Ece ne yapar?"}
    D -->|Bekle| E{"G-4: doğrulayıcı KTB sorgusu"}
    D -->|Kararı yeniden aç| R
    E -->|Belge geçerli| F["İkinci doğrulayıcı onayı, dört göz, published"]
    F --> G["Uyarı kalkar, karar geçerli (ana yol)"]
    E -->|Belge geçersiz| R["decided durumundan planning durumuna, gerekçeyle (dal B2)"]
    R --> S["P2 seçilir, gerekçeli karar v2"]
    S --> T["Kapora iadesi Ece ile tesis arasında, platform dışı"]
    G --> H{"G-2: günlük hava kontrolü"}
    H -->|Fırtına kodu| I["Kırmızı uyarı, MGM notu, bildirim"]
    H -->|Sorun yok| K["Program aynen"]
    H -->|Hava servisi yok| L["weatherStatus unavailable, nötr, son bilinen tahmin (öneri)"]
    I --> J{"Plan B mi, tarih değişikliği mi?"}
    J -->|Plan B| M["Program: kano Pazar'a, akşam yemeği kapalı mekâna, 409 korumalı"]
    J -->|Tarih değişikliği| R
```

### Açık soru
- Sıra diyagramlarındaki "yeniden işaretleme" ve "manuel maliyet kalemi" adımlarının uçları [43-api.md](43-api.md)'de tanımlanmalı (§19 J-17, J-18).

---

## 19. Yolculuktan PRD'ye geri bildirim

### Doğrulanmış
- PRD Ek A "bağlayıcı isimlendirme sözleşmesi"; bir doküman buradan saparsa gerekçesini yazmak zorunda ([30-prd.md](30-prd.md) Ek A). Bu doküman PRD'yi değiştirmez; bulguları aşağıda listeler.

### Varsayım
- Öncelik (Y = yüksek, O = orta, D = düşük) bu yolculuktaki etkiye göre verildi: Y = Must bir hikâyede veri bozulması, hukuki risk ya da çıkmaz; O = yanlış ya da eksik bilgi; D = sürtünme.

### Öneri
- **Faz 3'ten önce kapatılması önerilenler (Y):** J-03, J-04, J-05, J-10, J-11, J-14, J-15, J-16, J-17, J-24, J-28.
- Uç eksikleri (J-16, J-17, J-18) [43-api.md](43-api.md) ve OpenAPI belgesinde; varlık eksikleri (J-05, J-36) [41-data-model.md](41-data-model.md)'de kapatılabilir.
- **PRD revizyonu (11.12.2026, aynı gün) sonrası durum** ([30-prd.md](30-prd.md) S-14):
  - **PRD'de kapatıldı:** J-01 (GRP-05 AC5), J-02 (§4.3 yol), J-03 (GRP-05 AC7), J-06 (GRP-09 AC3), J-10 (GRP-09 AC7, GRP-04 AC2), J-14 (GRP-08 AC3; **[HUKUK-UZMAN]** kaldı), J-15 (§6.5 birleştirme onayı), J-16 ve J-17 (Ek A.8 yeni uçlar), J-20 (LED-01 AC6), J-22 (§6.3), J-23 (LED-03 AC4), J-24 (§6.5), J-27 (GRP-02 AC6), J-30 (GRP-05 AC6), J-31 (GRP-07 AC5), J-32 (§4.3 his).
  - **Kısmen kapatıldı:** J-04 (tür tercihi ve N aşımı eklendi; eşitlik bozma kuralı yok), J-05 (kişiye özel kalemler ve katılımcı sayısı eklendi; yeme-içme manuel kalem), J-09 (GRP-04 AC3, Should), J-11 (§11 tablosuna satırlar eklendi; rol atama, birleştirme ve RSVP değişikliği bildirimleri yok), J-12 (eşik ve zaman eklendi; hava servisi yokken davranış yok), J-18 (yalnız manuel maliyet kalemi ucu), J-19 (kuruş hassasiyeti ve ikincil ölçüt Could), J-21 (mükerrer uyarısı Should; "gelmeyen üye bölüşümde" uyarısı §6.5), J-25 (5 olay eklendi), J-29 (araç özeti Should), J-34 (doğrulanmış e-posta şartı §11), J-35 (organizatöre uyarı).
  - **Açık:** J-07, J-08, J-13, J-26, J-28, J-33, J-36.

### Açık soru

| Kod | Ö. | PRD yeri | Yolculukta | Sorun | Öneri |
| --- | --- | --- | --- | --- | --- |
| J-01 | O | GRP-05 AC3 | Y-24 | Birden çok tarih seçeneği varken grup radarının hangi zaman penceresiyle çalıştığı (hava, sezon) tanımsız. | Organizatör bir tarih seçeneği seçer; varsayılan: tarih oylamasında önde olan. Sonuç kartında hangi tarihle hesaplandığı yazar. |
| J-02 | O | GRP-05 AC3, §4.3 | §12.2 | Grup yol bileşeninde menzil referansı tanımsız; en düşük menzil referans alınırsa bileşen negatif (−0,0563). | Bileşeni üye bazında kendi menziliyle hesapla, ortalamasını al, [0, 1] aralığına kırp. |
| J-03 | Y | GRP-05 AC3, GRP-07 AC2, GRP-09, §4.2 adım 7 | Y-24, Y-34, §12.6 | Üyelerin bütçe kipleri farklıyken grup kipi tanımsız. Grup radarı plan maliyetini en düşük maliyetli kombinasyonla (çadır) hesaplarsa sıkı bütçe filtresi geçer; grubun seçtiği kombinasyon ise Defne'nin bütçesini %4–%24 aşar. Üyeye özel bütçe uyarısı yok. | Kip: herhangi bir üye "sıkı" ise sıkı. Grup radarı ve seçenek kartı, Radar'daki konaklama türü tercihini dikkate alan kombinasyonla hesaplasın. Bütçesi aşılan üyeye yalnız kendisine görünen uyarı (RAD-03 AC1 benzeri). |
| J-04 | Y | GRP-09 AC2 | Y-31, §12.5 | Kombinasyon önerisi ünite türü tercihini bilmiyor (12 kişi → 4 çadır parseli). "En düşük toplam maliyet" min mi max fiyata göre, aynı ünite sayısında eşitlik nasıl bozulur, tanımsız. Elle seçilen kombinasyon N artınca kapasiteyi aşarsa davranış yok. | Kombinasyon girdisine tür tercihi ve "kim çadırda" sayısı eklensin. Sıralama: min fiyat, sonra max fiyat, sonra ünite sayısı. Kapasite aşılınca organizatöre uyarı ve öneri. |
| J-05 | Y | GRP-09 AC3, Ek A.2 `CostEstimate`, §4.4 | Y-31, §12.9 | (1) Aktivite ve evcil hayvan ücreti N'ye bölünüyor; katılmayanlar da pay alıyor. (2) Aktivite katılımcı sayısı için alan yok. (3) Yeme-içme planın bileşeni ama formülde yok; tahmin gerçekleşenin %15–%27 altında kaldı. | `CostEstimate`'e `activityParticipants[]` ve "yeme-içme (tahmini)" kalemi. Kişi başı gösterim iki satır: "herkes için" ve "katılana göre ek". |
| J-06 | D | GRP-09 AC5, Ek A.7 | §12.6 | Kişi başı aralığın TL'ye yuvarlama yönü tanımsız. | Alt sınır aşağı, üst sınır yukarı; önce kuruş, sonra TL. |
| J-07 | O | Ek A.2 `petPolicy`, §4.2 adım 5, Ek A.4 | Y-01, Y-31 | `feeKurus` gece başına mı, konaklama başına mı, hayvan başına mı belli değil. Arama girdisi boyut (küçük/orta/büyük), tesis politikası kilo (`maxWeightKg`) kullanıyor; eşleme yok. | `feeBasis` alanı (`per_night`, `per_stay`, `per_pet_night`). Boyut–kilo eşleme tablosu admin ayarı olsun. |
| J-08 | O | GRP-07 AC3 | SD-06 | Plan oylamasında eşitlik kuralı yok. | 1. tercih sayısı, sonra en uzun yol süresi kısa olan, sonra organizatör. |
| J-09 | O | GRP-04, GRP-06 | Y-39 | RSVP plan düzeyinde; kişi karar verilen tarihe "Uygun değil" demiş olsa da "Geliyorum" kalabiliyor. | Karar kilitlenince seçilen tarihe "Uygun değil" ya da "Olabilir" diyen üyelerden RSVP teyidi istensin. |
| J-10 | Y | §6.3 ve GRP-04 AC2 | Y-31, Y-39, Y-41, Y-42 | §6.3 kararda kişi başı maliyetin "karar sürümüyle sabitlendiğini", GRP-04 AC2 RSVP değişince "anında yeniden hesaplandığını" söylüyor. | İki değer: "karar anındaki tahmin" (`decisionId`'ye bağlı, değişmez) ve "güncel tahmin". Karar kartı ikisini ve farkı gösterir. |
| J-11 | Y | §11 tablosu | Y-14, Y-20, Y-28, Y-29, Y-39, Y-42, Y-44, Y-46, Y-47, Y-52, Y-61, Y-62, Y-64 | Bildirim boşlukları ve çelişkiler: RSVP değişikliği (organizatöre); rol atama; birleştirme; oylamanın kapanması (GRP-06 AC4'te var, tabloda yok); ortak organizatöre "tesis yayından kalktı"; tesisin yeniden yayına girmesi; harcama düzenleme ve silme; "Almadım" itirazı (borçluya); "Aldım" onayı; `completed` geçişindeki defter hatırlatması (§6.3'te var, tabloda yok); arşiv. Misafir e-postası: oylama satırı "kayıtlı üye" diyor, dipnot "e-posta verdiyse" diyor. Hava uyarısında e-posta yok; e-postalı misafir bile alamıyor. | §11 tablosu bu olaylarla genişletilsin. Kural: e-posta veren misafir, kayıtlı üyeyle aynı işlem e-postalarını alır. Hava uyarısı e-postayla da gitsin. |
| J-12 | O | §11 "Tarih geldi, hava uyarısı", §4.6 | Y-47, SD-11 | Uyarının ne zaman (kaç gün önce, hangi sıklıkta) ve hangi eşikle tetiklendiği tanımsız. Hava servisi yokken uyarı işi sessizce atlanıyor. | G-3'ten itibaren günde iki kontrol; fırtına kodu ya da eşik üstü rüzgâr/yağışta tek bildirim (aynı uyarı tekrar gönderilmez). Servis yoksa son bilinen tahmin ve zaman damgası. |
| J-13 | D | §4.3, RAD-06 AC1 | Y-29, Y-31 | Gezi ufkun içinde başlayıp dışında bitiyor (G-16'da Cuma 16, Pazar 18 gün uzakta). Kısmi kapsama kuralı yok. | Gün bazında ağırlık: ufuk içindeki günler kendi ağırlığıyla, dışındakiler nötr; kartta "Pazar için tahmin yok". |
| J-14 | Y | İL-01, GRP-08 AC3 | Y-44, Y-45 | Yayından kalkan tesis "hiçbir yüzeyde" görünmez; ama kilitli kararın üyeleri adres ve iletişim bilgisine ihtiyaç duyuyor (kapora ödenmiş). | Plan üyelerine salt okunur "karar anı özeti" (ad + ilçe; belge no ve iletişim düğmesi yok) ve açık uyarı. Bunun tanıtım sayılıp sayılmadığı **[HUKUK-UZMAN]**. |
| J-15 | Y | §6.5 satır 3, GRP-03 AC4 | Y-17, Y-20, SD-04, SD-05 | Birleştirmede (1) kaynak üyenin oturumları, (2) kısıt, RSVP, program ve liste çakışmaları, (3) birleştirilen kişinin onayı tanımsız. E-posta vermeyen misafir için "Ben zaten katıldım" yolu yok. | Kaynak oturumlar iptal; kısıt ve RSVP'de yenisi kalır; program ve liste öğeleri taşınır. Misafire e-postasız "cihaz bağlama kodu" (ilk cihazda üretilen, 10 dk geçerli, tek kullanımlık, AUT-03 kurallarıyla). Birleştirme hedef cihazdan onay ister. |
| J-16 | Y | Ek A.8, ACC-04, GRP-03 AC4 | Y-58, SD-05, SD-17 | Misafiri hesaba bağlayan çağrı ve "Ben zaten katıldım" çağrısı uç listesinde yok. | Örn. `POST /v1/trips/{tripId}/members/me/claim` (e-posta kodu ya da cihaz kodu) ve `POST /v1/auth/otp/verify` yanıtında misafir bağlama sonucu. |
| J-17 | Y | Ek A.3 `Transfer`, Ek A.8 | Y-62 | `disputed → marked_sent` ve `marked_sent → cancelled` için uç yok. `confirm` ve `dispute` `Idempotency-Key` listesinde değil. | `POST .../transfers/{transferId}/resend` ve `.../cancel`; dört geçiş ucu da `version` ya da `Idempotency-Key` ile. |
| J-18 | O | Ek A.8, §6.2 | Y-24, Y-35, Y-36, Y-37 | Manuel maliyet kalemi, plandan programa aktarma, kamp şablonu ve sahiplik devri için uç yok. Grup radarını kimin çalıştırabileceği §6.2 izin matrisinde yok. | `PUT .../cost-estimate/manual-items`, `POST .../itinerary-items:import`, `POST .../checklist-items:template`, `POST .../ownership-transfer`. Grup radarı: herkes çalıştırabilir, sonucu yalnız organizatör seçeneğe ekler. |
| J-19 | O | LED-02 AC2 | Y-56, Y-60, §12.8 | Açgözlü eşleştirme genel durumda en az transferi garanti etmez (bu örnekte en az = 10 ile eşit çıktı). Kişi başına transfer sayısı dengesiz (Burcu 4, biri 59,18 TL). Kısmi onaydan sonra yeni harcama gelirse öneri nasıl değişir, tanımsız. | Hedef: önce transfer sayısı, sonra kişi başı en fazla transfer. Onaylı transferler net durumda kalır; öneri yalnız kalan borç için yeniden hesaplanır. Kuruş hassasiyeti korunur. |
| J-20 | D | LED-01 AC3 | §12.7 | Paylı bölüşümde taban hesabı tanımsız. Kalan her zaman üye kimliği sırasıyla dağıtıldığı ve UUIDv7 katılım sırasını izlediği için ilk katılanlar her harcamada fazladan kuruş alıyor. | Taban = `⌊tutar × pay / Σpay⌋`. Kalanın başlangıç noktası harcama kimliğiyle döndürülsün (deterministik kalır, yük dağılır). |
| J-21 | O | LED-01 | Y-42, Y-52, Y-53, SD-08 | RSVP "Gelemiyorum" olan üye harcama bölüşümünde kalıyor (Kaan, E1). Farklı anahtarla aynı harcamanın iki kez girilmesi (E8) uyarısız. | "Bölüşümde gelmeyen üye var" uyarısı. Aynı gün, aynı tutar, aynı kategori için "olası mükerrer" uyarısı (Should). |
| J-22 | D | §6.3 | Y-61 | `decided → completed` için "bitiş tarihi + 24 saat"; tarih `date` türünde, kesin an yok. | Bitiş gününün 23:59:59'u (Europe/Istanbul) + 24 saat. |
| J-23 | O | §6.3 | Y-64 | Açık (`marked_sent`, `disputed`) transfer varken arşivleme izinli mi? | Arşiv engellenmez ama uyarır; açık transferler arşivden sonra da onaylanabilir ya da arşiv açık transfer varken yalnız sistemce (90 gün) yapılır. |
| J-24 | Y | §6.5 satır 1, ACC-05 | SD-03 | Alacaklı üye hesabını silerse IBAN'ı silinir; borçlular "Silinmiş üye"ye borçlu kalır. | Açık alacak/borç varken silme ekranında uyarı; 14 günlük geri alma süresinde IBAN ilgili borçlulara görünmeye devam eder; defterde "dış hesaplaşma yapıldı" kapanışı. |
| J-25 | O | §13 olay sözlüğü | §17 | Yolculukta gereken 15 olay sözlükte yok (liste §17 Açık soru). | Sözlük genişletilsin; aynı kişisel veri yasağı geçerli. |
| J-26 | O | §13 North Star | Y-30, dal B2 | Yeniden açılıp tekrar kilitlenen plan iki kez sayılabilir; iptal edilen kararlı plan sayılıyor mu belli değil; "plan başına yeni katılımcı"nın ölçüm anı belli değil. | North Star plan başına bir kez (ilk kilit haftası); iptal edilen plan sayımdan düşer; yeni katılımcı gezi bitiminde ölçülür. |
| J-27 | D | GRP-02 AC2, AC3 | SD-01, SD-02 | İptal edilmiş, süresi dolmuş ya da kullanımı dolmuş linkin yanıt kodu ve sayfa metni tanımsız. | Hepsi `404` ve aynı genel metin; neden ayrımı yalnız organizatöre (davet listesinde). |
| J-28 | Y | İL-04, GRP-09 | Y-31, Y-35 | İL-04 "tek toplam fiyat yok" diyor; GRP-09 konaklama + aktivite + manuel kalemleri tek bir kişi başı aralıkta topluyor. | Kişi başı tahmin bileşen dökümüyle birlikte ve "Her bileşen ayrı sağlayıcıyla ayrı sözleşmedir" notuyla gösterilsin. Paket tur algısı **[HUKUK-UZMAN]**. |
| J-29 | D | GRP-04 AC1 | §2 araç planı | `carSeats` toplanıyor ama hiçbir hikâyede kullanılmıyor; araç paylaşımı WhatsApp'ta kalıyor. | Could: "Araç dağılımı" görünümü (yaka ve koltuk eşleşmesi). |
| J-30 | D | GRP-05 | Y-23 (Can) | Kısıt girmeyen üyenin grup radarındaki yeri tanımsız. | Kısıtsız üye sert filtreye girmez; kartta "1 kişinin kısıtı yok" bilgisi. |
| J-31 | O | GRP-07 AC1 | Y-27 | Seçenek eklerken üyelerin sert kısıtları (köpek, menzil) kontrol edilmiyor. | Seçenek eklenebilir ama kartta "Zeynep'in şartına uymuyor: köpek kabul etmiyor" gibi uyarı. |
| J-32 | D | §4.3 his, RAD-04 AC2 | Y-03, Y-05, §12.1 | Jaccard çok etiketli tesisi cezalandırıyor (P1 0,29; karşılanma oranı 0,67). Doğrulanmamış şart cezasının büyüklüğü tanımsız. | His = karşılanan tercih / tercih sayısı. Ceza: his bileşeninden sabit 0,2 düşüş (sürümlü ayar). |
| J-33 | O | §4.7 rotalama yok | SD-10 | Kuş uçuşu mesafeden süreye dönüşüm katsayısı tanımsız; × 1,2 gevşeme grup radarında menzil dışındaki adayı "uyar" gösterebilir. | Dönüşüm katsayısı bölge bazında ayar; grup radarında gevşeme uygulanmaz, yalnız uyarı. |
| J-34 | O | GRP-03 AC1, §11 dipnot | Y-18 | Misafirin isteğe bağlı e-postası doğrulanmadan işlem e-postası gönderiliyor olabilir; yanlış adrese grup bilgisi gider. | İlk e-postadan önce doğrulama kodu ya da bağlantısı. |
| J-35 | D | GRP-11 | Y-42 | "Gelemiyorum" diyen üyenin üstlendiği liste öğeleri atanmış kalıyor. | Öğe "üstlenen yok" durumuna düşsün ve listede vurgulansın. |
| J-36 | O | Ek A.2 `Trip`, GRP-08 | Y-40, Y-45, dal B2 | Rezervasyonun ya da kaporanın yapıldığı bilgisi tutulmuyor; kapora ödendikten sonra karar uyarısız yeniden açılabiliyor. | `Trip.bookingStatus` (`not_started`, `deposit_paid`, `confirmed`; yalnız bilgi, platform dışı). `deposit_paid` iken kararı yeniden açmada uyarı. |
