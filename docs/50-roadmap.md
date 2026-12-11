# 50 — Yol haritası ve teslim planı

Tarih: 11 Aralık 2026 · Hazırlayan: Claude · Faz 4 · Durum: İlk tur onaylandı (11.12.2026)

**Okuma notu.** Bu doküman MVP'nin teslim takvimini üç ekip senaryosu için çıkarır: **A** (1 geliştirici), **B** (2 geliştirici), **C** (5 kişilik ekip). İş kırılımı, kritik yol, yayın kapıları, kapalı beta planı, sezon etkisi ve MVP sonrası tetikleyiciler buradadır. Kod yoktur.

- Bütün süre, efor, kişi sayısı ve tarih değerleri **varsayımdır (V)**. Ölçülmüş hız yok; ilk 3 sprintten sonra yeniden hesaplanmalı (§2 Öneri).
- **P50**, tahminin yarı yarıya tutacağı tarihtir. **P85**, ihtiyatlı tarihtir: işler kötü giderse bile 100 denemenin yaklaşık 85'inde bu tarihe yetişilir.
- Tarihler **T0 = 4 Ocak 2027 Pazartesi** kod başlangıcına göredir (V). Kod yazmak kullanıcının açık onayına bağlıdır ([CLAUDE.md](../CLAUDE.md) kural 1). Onay gecikirse bütün tarihler aynı süre kadar kayar.
- Bağlayıcı girdiler:
  - [30-prd.md](30-prd.md): §3 MoSCoW, hikâyeler, §12 NFR, §13 metrikler, §14 aşamalar ve kapılar, §15 bağımlılıklar, §16 açık sorular.
  - [40-architecture.md](40-architecture.md): §3.1 bileşen yükü, §9.4 büyüme aşamaları, §14 güvenlik, §17 CI/CD, §19 ADR, §20 açık sorular.
  - [31-group-trip-journey.md](31-group-trip-journey.md) §19, [11-turkey-supply.md](11-turkey-supply.md) §5–§6 ve [12-legal.md](12-legal.md) "Avukata sorulacak sorular" ile "MVP için hukuki asgari gereklilikler".
  - [41-data-model.md](41-data-model.md), [42-ai-architecture.md](42-ai-architecture.md) ve [43-api.md](43-api.md) yalnız başlık ve ölçek için kullanıldı.
- **Finansal model** ([51-financials.md](51-financials.md)) bu dokümanın takvimini ve ekip tablolarını (§5–§8) kullanır. [52-risks.md](52-risks.md) risk ufku bu planla hizalandı: B esas (Haziran 2028), A için Nisan 2029 (koordinatör notu, 11.12.2026).

**Bu turda okunan web kaynakları** (hepsine erişim: 11.12.2026):

| Kod | Kaynak | Kullanıldığı yer |
| --- | --- | --- |
| W1 | Diyanet, 2429 sayılı Ulusal Bayram ve Genel Tatiller Kanunu — https://vakithesaplama.diyanet.gov.tr/2429_kanun.php | §2 |
| W2 | Diyanet, 2027 dini günler — https://vakithesaplama.diyanet.gov.tr/icerik.php?icerik=154 | §2, §11 |
| W3 | 4857 sayılı İş Kanunu (md. 53, md. 63) — https://www.mevzuat.gov.tr/mevzuatmetin/1.5.4857.pdf | §2 |
| W4 | MGM, Kırklareli uzun yıllar istatistikleri — https://www.mgm.gov.tr/veridegerlendirme/il-ve-ilceler-istatistik.aspx?m=KIRKLARELI | §11 |
| W5 | MGM, Sakarya uzun yıllar istatistikleri — https://www.mgm.gov.tr/veridegerlendirme/il-ve-ilceler-istatistik.aspx?m=SAKARYA | §11 |
| W6 | Apple Developer Program, kayıt — https://developer.apple.com/programs/enroll/ | §4, §6, §7 |
| W7 | Google Play Console Yardım, yeni kişisel hesaplar için test şartı — https://support.google.com/googleplay/android-developer/answer/14151465 | §4 |
| W8 | Google Play Console Yardım, hesap türü ve D-U-N-S — https://support.google.com/googleplay/android-developer/answer/13628312 | §4 |
| W9 | Three-point estimation (PERT) — https://en.wikipedia.org/wiki/Three-point_estimation | §2 |
| W10 | Brooks's law — https://en.wikipedia.org/wiki/Brooks%27s_law | §7 |
| W11 | METR, "Measuring the Impact of Early-2025 AI on Experienced Open-Source Developer Productivity" (10.07.2025) — https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/ | §2 |

Güvenlik kontrol sayıları red-team kataloğundan alındı (`redteam controls --priority P0`, yerel çalıştırma, 11.12.2026). Bu aşamada hiçbir kontrol "Geçti" değildir; hepsi **Doğrulanacak** durumundadır.

---

## 1. Yönetici özeti

### Doğrulanmış
- PRD üç aşama tanımlar: **0 — İç alfa**, **1 — Kapalı beta**, **2 — Açık beta**. Kapalı betaya girmek için altı kapının hepsi geçilmelidir: güvenlik, hukuk, veri, operasyon, lisans ve (açılacaksa) AI ([30-prd.md](30-prd.md) §14).
- PRD'deki ilk tahmin şöyledir: "Must listesi 1 geliştiricide yaklaşık 6–8 ayda, 2 geliştiricide 4–5 ayda çıkar. Tahmin 50'de ayrıntılandırıldı." ([30-prd.md](30-prd.md) §3 Varsayım).
- Must kapsamının genişliği:
  - Kullanıcı API'si 95, admin API'si 92 operasyondur ([43-openapi.yaml](43-openapi.yaml), [43-openapi-admin.yaml](43-openapi-admin.yaml)).
  - Kapalı beta güvenlik kapısı 68 P0 kontrolü kapsar: 64'ü uygulanacak, 4'ü gerekçeli "Uygulanmaz" (TOK-04, PWD-01, PWD-03, PWD-04) ([40-architecture.md](40-architecture.md) §14.1).
- 2027'de 249 net iş günü vardır (§2).

### Varsayım
Takvim özeti. Bütün değerler **V**. Aralık P50–P85'tir. Ay sayısı T0'dan (4 Ocak 2027) itibarendir.

| Senaryo | Ekip | Kapalı beta (Aşama 1) | Açık beta (Aşama 2) |
| --- | --- | --- | --- |
| **A — 1 geliştirici** | 1 geliştirici (tam zamanlı) + yarı zamanlı veri editörü + ürün sahibi (çeyrek zaman, ikinci admin) + serbest tasarımcı | **21–24 ay** · 2 Ekim 2028 – 15 Ocak 2029 | **24–28 ay** · 25 Aralık 2028 – 23 Nisan 2029 |
| **B — 2 geliştirici** | 2 geliştirici + yarı zamanlı veri editörü + ürün sahibi (çeyrek zaman) + serbest tasarımcı | **14–16 ay** · 6 Mart – 8 Mayıs 2028 | **16–19 ay** · 15 Mayıs – 14 Ağustos 2028 |
| **C — 5 kişi** | 3 geliştirici + 1 ürün/tasarım + 1 operasyon (veri, QA, destek) | **12–14 ay** · 3 Ocak – 21 Şubat 2028 | **14–17 ay** · 13 Mart – 29 Mayıs 2028 |

- Kapsam farkı:
  - **A:** Yalnız Must, web ve PWA. Mobil uygulama ve AI açık betadan sonra gelir.
  - **B:** Must ve web Should'ları kapalı betadan önce çıkar. AI F1 ve mobil kapalı beta sırasında yapılır.
  - **C:** Kapalı betadan önce Must, web Should'ları ve AI F1 çıkar. Mobil kapalı beta sırasında yapılır.
- Kapalı betaya kadar toplam kişi-ay (P50–P85): A 31–35, B 36–41, C 54–62 (§8).
- AI kodlama araçları hızı 1,25 kat artırırsa kapalı beta şu aralıklara çekilir: A 17–19,5 ay, B 11,7–13,1 ay, C 10,1–11,5 ay (§2).
- **Çelişki riski:** PRD §3'teki 6–8 ay (1 geliştirici) ve 4–5 ay (2 geliştirici) bu planın yaklaşık üçte biridir. Fark şu işlerden gelir:
  - platform ve altyapı (E0),
  - P0 doğrulaması (E11),
  - admin genişliği (E7),
  - iç alfa ve kapılar,
  - izin, tatil ve odak payı.

  PRD tahmininin bunları içerdiğine dair iz yok (§3, §8).

### Öneri
- **Temel senaryo olarak B'yi seçin.**
  - Açık beta 2028 yaz sezonuna denk gelir (§11).
  - Kişi-ay A'dan yalnız yaklaşık %15–20 fazladır (§8).
  - Tek kişiye bağımlılığı (bus factor 1) azaltır.
- A'yı yalnız bütçe zorunluysa seçin.
  - A'da ilk tam yaz sezonu 2029'dur.
  - Kapalı beta önce yalnız Sapanca–Kartepe ile açılmalıdır (§11).
- C, B'ye göre yaklaşık 2–3 ay kazandırır ve AI ile mobili erkene çeker. Buna karşılık kişi-ayı yaklaşık 1,5 katına çıkarır. Yalnız finansman hazırsa ve 2028 baharı hedefi kritikse anlamlıdır.
- Senaryodan bağımsız olarak **teknik olmayan kritik yolu hemen başlatın** (14 Aralık 2026 haftası):
  - marka ve alan adı kararı,
  - avukat görüşü (17 soru),
  - pilot bölgelerde evren sayımı,
  - 8–12 kullanıcı görüşmesi,
  - barındırmada PostGIS için yazılı teyit (S-10).

  Bunlar koddan önce bitebilir ve hiçbiri kod onayı gerektirmez (§4).
- 3. ve 6. sprintten sonra gerçek hızı ölçün. Sapma %15'i geçerse bu takvimi yeniden yayımlayın (§2, §13).

### Açık soru
- PRD §3'teki tahmin bu planla değiştirilsin mi? Değiştirilmezse hangi Must'lar çıkarılmalı? Kaba kural: A'da her ~14 ideal gün iş yaklaşık 1 takvim ayıdır (§2).
- Kullanıcı geliştirici mi? Üç senaryo da kurucunun Geliştirici-1 olduğunu varsayar. Değilse A'da ayrıca ikinci bir admin gerekir (dört göz, BUS-01; ikinci admin onayı, AZ-05).
- Kapalı beta her pilot bölgede aynı anda mı açılmalı, yoksa bölge bölge mi? Bu doküman, kapının yalnız açılan bölge için aranmasını öneriyor (§9, §11).

---

## 2. Planlama varsayımları

### Doğrulanmış
- **Resmî tatiller (2429 sayılı Kanun, W1):**
  - 1 Ocak, 23 Nisan, 1 Mayıs, 19 Mayıs, 15 Temmuz, 30 Ağustos ve 29 Ekim (28 Ekim saat 13.00'ten itibaren).
  - Ramazan Bayramı 3,5 gün, Kurban Bayramı 4,5 gündür; ikisi de arefe günü saat 13.00'te başlar.
- **2027 dini bayramları (W2):**
  - Ramazan Bayramı: arefe 8 Mart Pazartesi; bayram 9–11 Mart (Salı–Perşembe).
  - Kurban Bayramı: arefe 15 Mayıs Cumartesi; bayram 16–19 Mayıs (Pazar–Çarşamba).
- **2027 iş günü hesabı (W1 + W2 + takvim):**
  - 261 hafta içi gün vardır. Bunların 12'si tatildir (iki yarım gün dahil), net 249 iş günü kalır.
  - Hafta içine düşen tatiller: 1 Ocak (Cuma), 8 Mart (yarım gün), 9–11 Mart, 23 Nisan (Cuma), 17–19 Mayıs (19 Mayıs bayramla çakışır), 15 Temmuz (Perşembe), 30 Ağustos (Pazartesi), 28 Ekim (yarım gün) ve 29 Ekim (Cuma).
  - 1 Mayıs 2027 Cumartesiye düşer.
- **2028 sabit tatilleri (W1 + takvim):**
  - 1 Ocak Cumartesi, 23 Nisan Pazar, 15 Temmuz Cumartesi, 28–29 Ekim Cumartesi–Pazar.
  - Hafta içine düşenler: 1 Mayıs Pazartesi, 19 Mayıs Cuma, 30 Ağustos Çarşamba.
- **4857 sayılı İş Kanunu (W3):**
  - md. 63'e göre çalışma süresi haftada en çok 45 saattir.
  - md. 53'e göre yıllık izin hizmet süresine bağlıdır: 1–5 yıl için 14 gün, 5–15 yıl için 20 gün, 15 yıl ve üstü için 26 gün. Hak, en az 1 yıl çalışmadan sonra doğar.
- **PERT üç nokta tahmini (W9):** Beklenen değer E = (a + 4m + b) / 6, standart sapma σ = (b − a) / 6. Klasik yöntem işleri bağımsız sayar ve varyansları toplar.
- **AI araçlarının etkisi (W11, METR):**
  - Kontrollü bir deneyde deneyimli açık kaynak geliştiricileri AI araçlarıyla **%19 daha yavaş** çalıştı.
  - Aynı geliştiriciler %24 hızlanma beklemişti.
  - Deney, geliştiricilerin kendi olgun depolarında yapıldı; sıfırdan kurulan bir projeye doğrudan genellenemez.

### Varsayım
Bütün parametreler **V**.

**Boy ölçeği.** Birimi ideal geliştirici-günüdür. Bir iş dikey dilimdir: API, web arayüzü, testler, OpenAPI sözleşmesi ve ilgili P0 kontrolleri dahildir.

| Boy | min (a) | olası (m) | max (b) | PERT E | Örnek |
| --- | --- | --- | --- | --- | --- |
| S | 0,5 | 1 | 2 | 1,08 | PLC-04 "Bu bilgi yanlış" |
| M | 1,5 | 2,5 | 4 | 2,58 | GRP-06 tarih oylaması |
| L | 3 | 5 | 8 | 5,17 | GRP-08 karar kilidi |
| XL | 6 | 8 | 13 | 8,50 | GEO-02 Valhalla matrisi |

**Kapasite parametreleri.**

| Parametre | Değer (V) | Gerekçe |
| --- | --- | --- |
| Haftalık çalışma | 40 saat; fazla mesai planlanmaz | md. 63 üst sınırı 45 saat (W3); fazla mesai tampon sayılmaz |
| Yıllık izin + hastalık | 14 + 4 = 18 gün/kişi | md. 53'teki 14 gün alt basamağı (W3); hastalık payı V |
| Kullanılabilir gün (2027) | 249 − 18 = 231 gün · ayda ≈ 19,25 gün | §2 Doğrulanmış |
| Odak katsayısı | A 0,70 · B 0,65 · C 0,60 | Toplantı, destek, operasyon, satıcı yazışması, kod incelemesi; ekip büyüdükçe koordinasyon artar |
| Geliştirici başına aylık ideal gün | A 13,5 · B 12,5 · C 11,6 | 19,25 × odak |
| Ekip aylık kapasitesi (tam kadro) | A ≈ 13,5 · B ≈ 25 · C ≈ 35 | Tam kadro |
| İşe başlama rampası | Kurucu ilk 2 hafta %60; yeni katılan ilk 4 hafta %50 | Ortam kurulumu, alan bilgisi |
| İşe alım tarihleri | B: Geliştirici-2 1 Şubat 2027 · C: Geliştirici-2 ve ürün/tasarım 1 Şubat, Geliştirici-3 ve operasyon 1 Mart 2027 | Türkiye'de kıdemli geliştirici alım süresi ölçülmedi |
| Belirsizlik katsayısı | 1,10 | Listede olmayan işler: entegrasyon sürprizleri, satıcı değişikliği, yeniden çalışma |
| P85 hesabı | 1,10 × (ΣE + 1,04 × Σσ) | σ'lar **toplandı**, yani işler ilişkili sayıldı; aynı kişi aynı ölçekle tahmin ettiği için hatalar birlikte kayar. Bağımsızlık varsayımı (W9) aralığı gerçekdışı derecede daraltır |
| İç alfa | Özellikler bittikten sonra en az 4 hafta; kapı değerlendirmesi 1 hafta | PRD §14 Aşama 0; 3 gerçek karar gerekir |
| Kapalı beta süresi | P50 10 hafta · P85 14 hafta (en az) | PRD çıkış ölçütü 4 hafta artan North Star; davet dalgaları için 6+ hafta (§10) |
| AI kodlama aracı çarpanı | Temel 1,0 · duyarlılık 1,25 ve 1,5 | METR bulgusu (W11) kazanç varsaymamayı haklı kılıyor; sıfırdan projede kazanç olabilir |
| 2028 dini bayramları | Hafta içine düşen 6 gün yer tutucu | 2028 tarihleri Diyanet'te bulunamadı; **doğrulanamadı** |

**Duyarlılık (kapalı beta, P50–P85, ay).**

| Çarpan | A | B | C |
| --- | --- | --- | --- |
| 1,0 (temel) | 20,9–24,4 | 14,0–16,1 | 12,0–13,6 |
| 1,25 | 17,0–19,5 | 11,7–13,1 | 10,1–11,5 |
| 1,5 | 14,0–16,6 | 10,1–11,5 | 9,0–9,9 |

**Teknik olmayan üretkenlik (V).** Kaynak: [11-turkey-supply.md](11-turkey-supply.md) §5 süreci.

| İş | Süre |
| --- | --- |
| Yayınlanan konaklama başına toplam | ≈ 3,5–4 saat (evren, belge ön kontrolü, görüşme, rıza, fotoğraf lisansı, giriş, dört göz) |
| Elenen tesis | ≈ 1–1,5 saat |
| Aktivite | ≈ 3 saat |
| Yeme-içme | ≈ 1,5 saat |
| Saha ziyareti | Bölge başına 2–3 gün |
| İlk toplama, bölge başına | ≈ 24 kişi-gün |
| Sürekli tazelik | Haftada ≈ 1 gün |

### Öneri
- **Kalibrasyon protokolü.**
  - Her sprintte biten işlerin ideal gün toplamını "hız" olarak kaydedin.
  - 3. sprintin sonunda (12 Şubat 2027) ve 6. sprintin sonunda (26 Mart 2027) P50 ve P85'i bu ölçümle yeniden hesaplayın.
  - Ölçülen hız varsayımdan %15'ten fazla saparsa §5–§8 tablolarını ve `51-financials.md`'yi güncelleyin.
- Fazla mesaiyi tampon olarak kullanmayın. Tek geliştiricide tükenme takvim riskidir ([52-risks.md](52-risks.md) EKP-02).
- AI kodlama araçlarının kazancını **ölçerek** plana katın. Çarpanı, ölçüm gelmeden 1,0'ın üstüne çıkarmayın.

### Açık soru
- Kurucu için izin ve hastalık payı ne olmalı? Kurucu md. 53'e tabi değilse plan yine 18 gün dinlenme ayırır.
- 2028 Ramazan ve Kurban Bayramı tarihleri resmî kaynaktan alınınca 2028 takvimi düzeltilmeli.
- Odak katsayıları sektör ölçümüne değil, gerekçeli tahmine dayanıyor. İlk 6 sprintin verisi bunun yerine geçmeli.

---

## 3. İş kırılımı (WBS)

### Doğrulanmış
- Hikâyeler ve MoSCoW sınıfları [30-prd.md](30-prd.md) §3 ve §5–§11'den alındı:
  - **Must:** RAD-01…09, PLC-01…05, GRP-01…10/12/14, LED-01…03, ACC-01/03…06, AI-03, NOT-01/02, ADM-01…07/09, OUT-02, PLT-01.
  - **Should:** RAD-10, PLC-06, GRP-11/13, LED-04, ACC-02/07, AI-01/02, NOT-03, ADM-08, OUT-01 ve mobil.
- Bileşenler [40-architecture.md](40-architecture.md) §3.1 ve §7'den alındı: `web`, `admin-web`, `api`, `api-admin`, `worker`, `ai`, `routing`, PostgreSQL + PostGIS, Redis, S3.
- CI hattı 17 aşamadır ([40-architecture.md](40-architecture.md) §17.1).
- Yedekleme hedefi: PITR, RPO 15 dakika, RTO 4 saat. Haftalık backup-verify ve üç ayda bir RTO tatbikatı yapılır ([40-architecture.md](40-architecture.md) §14.9; [30-prd.md](30-prd.md) NFR-03).
- AI eval setleri: EV-P1 ≥ 300, EV-N1 ≥ 150, EV-N2 ≥ 500, EV-M1 ≥ 400, EV-R1 ≥ 60 örnek ([42-ai-architecture.md](42-ai-architecture.md) §12).
- Veri kapısı: bölge başına ≥ 25 konaklama, ≥ 5 aktivite, ≥ 10 yeme-içme ([30-prd.md](30-prd.md) §14 kapı 3).

### Varsayım
**Epik özeti.** Birim ideal geliştirici-günüdür; bütün değerler **V**.

- "min / olası / max / PERT E" sütunları **tam kapsamdır**: 95 iş, PWA ve GEO-3b hariç.
- Senaryo sütunları yalnız kapalı betadan önceki işi gösterir ve belirsizlik katsayısı (1,10) uygulanmamıştır. A sütununda E12'ye PWA işi (1,1) dahildir.
- A'da bazı işler küçültülmüştür; ayrıntısı aşağıdaki tablodadır.

| Epik | Ad | İş sayısı | min | olası | max | PERT E | A KB öncesi E | B KB öncesi E | C KB öncesi E |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E0 | Platform ve altyapı | 11 | 30 | 48 | 77 | 49,8 | 44,7 | 49,8 | 49,8 |
| E1 | Kimlik, oturum, gizlilik | 9 | 16,5 | 27,5 | 44 | 28,4 | 20,7 | 20,7 | 23,2 |
| E2 | Katalog, coğrafya, hava | 9 | 21,5 | 34 | 55 | 35,4 | 28,8 | 35,4 | 35,4 |
| E3 | Radar | 8 | 18,5 | 29 | 47 | 30,2 | 24 | 30,2 | 30,2 |
| E4 | Grup planı | 15 | 31,5 | 51 | 83 | 53,1 | 45 | 53,1 | 53,1 |
| E5 | Masraf defteri | 4 | 7,5 | 12,5 | 20 | 12,9 | 10,3 | 12,9 | 12,9 |
| E6 | Bildirim | 4 | 6 | 10 | 16 | 10,3 | 7,8 | 7,8 | 7,8 |
| E7 | Admin ve veri araçları | 10 | 25,5 | 40,5 | 65 | 42,1 | 36,2 | 42,1 | 42,1 |
| E8 | AI (Should) | 6 | 14 | 23,5 | 38 | 24,3 | 1,1 | 1,1 | 24,3 |
| E9 | Mobil (Should) | 7 | 21 | 33 | 53 | 34,3 | — | — | — |
| E10 | Analitik ve North Star | 1 | 3 | 5 | 8 | 5,2 | 2,6 | 5,2 | 5,2 |
| E11 | P0 güvenlik doğrulaması | 3 | 10,5 | 15,5 | 25 | 16,2 | 12,9 | 16,2 | 16,2 |
| E12 | QA ve stabilizasyon | 3 | 12 | 18 | 29 | 18,8 | 17,3 | 18,8 | 18,8 |
| E13 | Açık beta hazırlığı | 5 | 15 | 23 | 37 | 24 | — | — | — |
| | **Toplam** | 95 | 232,5 | 370,5 | 597 | 385,2 | 251,3 | 293,3 | 319,2 |

- Kapalı betadan önceki iş, belirsizlik katsayısıyla birlikte (P50 → P85):
  - A: 276 → 322 ideal gün
  - B: 323 → 376 ideal gün
  - C: 351 → 409 ideal gün
- Sertleştirme payı: QA-2, QA-3, SEC-2 ve SEC-3 kapalı betadan önceki işin yaklaşık %8–9'udur. Belirsizlik katsayısıyla birlikte özellik dışı pay yaklaşık %18–19'dur.

**İş listesi.** "Boy" sütunu §2'deki ölçektir; "A: X", A senaryosunda küçültülmüş boyu gösterir.

Senaryo sütunlarındaki kısaltmalar:

| Kısaltma | Anlamı |
| --- | --- |
| **KB** | Kapalı betadan önce |
| **KBS** | Kapalı beta sırasında; açık beta kapısı değil |
| **AB** | Açık beta kapısı |
| **AS** | Açık betadan sonra (Faz 2) |
| **—** | Kapsam dışı |

| Kod | İş | PRD / mimari | Boy | A | B | C |
| --- | --- | --- | --- | --- | --- | --- |
| **E0** | **Platform ve altyapı** | | | | | |
| P-01 | Monorepo, yerel ortam, modül sınır kuralları | 40 §4.4, §7.1 | L | KB | KB | KB |
| P-02 | CI hattı aşama 1–15 (kilit, lint, tip, sınır, test, SAST, gizli/bağımlılık/lisans taraması, migration, imaj, SBOM+imza) | 40 §17.1, OPS-04 | L | KB | KB | KB |
| P-03 | staging + prod altyapısı (3 VM, yönetilen PG, LB, CDN/WAF+AOP mTLS, zero-trust, egress, KMS, sır yöneticisi, bucketlar) | 40 §7, §9.3 | XL | KB | KB | KB |
| P-04 | platform ara katmanları (problem+json, Idempotency-Key, kota, version/409, ActorContext, istisna filtresi, KEY-01, bayrak okuma) | Ek A.8, 40 §14 | L | KB | KB | KB |
| P-05 | Veri katmanı: migration hattı, DB rolleri, RLS, v_published görünümleri, seed | 41 §4, §5, §16, §18 | L | KB | KB | KB |
| P-06 | Outbox rölesi, BullMQ işçi çatısı, zamanlayıcı mutabakatı | 40 §12, ADR-004 | M | KB | KB | KB |
| P-07 | OpenAPI tip üretimi, rota↔spec ve yanıt şeması testi, istek doğrulayıcı | NFR-06, API-01 | M | KB | KB | KB |
| P-08 | Gözlemlenebilirlik: OTel, redaksiyon, arka uç, SLO panoları, alarmlar | 40 §16, NFR-14 | L (A: M) | KB | KB | KB |
| P-09 | Web güvenliği: başlıklar, CSP nonce, CSRF, aynı origin yönlendirme | 40 §14.2, ADR-008 | M | KB | KB | KB |
| P-10 | Yedek/PITR doğrulama, backup-verify, RTO tatbikatı, runbook (24 saat kaldırma, olay) | 40 §14.9, PRD §14 kapı 4 | M | KB | KB | KB |
| P-11 | Web kabuğu: tasarım sistemi bileşenleri, i18n tr-TR, boş/hata durumları, noindex, a11y temeli | NFR-11, NFR-12 | L (A: M) | KB | KB | KB |
| **E1** | **Kimlik, oturum, gizlilik** | | | | | |
| ACC-01 | E-posta OTP girişi (+e-posta sağlayıcı, CAPTCHA, normalizasyon, kanonik link) | ACC-01 | L | KB | KB | KB |
| SES-W | Web oturumu, CSRF bağı, iptal, yenileme | §8 oturum modeli | M | KB | KB | KB |
| ACC-03 | Beta davet kodu + bekleme listesi | ACC-03 | M | KB | KB | KB |
| ACC-04 | Misafiri hesaba yükseltme / claim | ACC-04, J-16 | M | KB | KB | KB |
| ACC-05 | Hesap silme (14 gün, anonimleştirme, devir) | ACC-05 | L | KB | KB | KB |
| ACC-06 | Aydınlatma, çerez bandı, İYS onayı | ACC-06 | M | KB | KB | KB |
| ACC-02 | Apple ve Google ile giriş (OIDC) | ACC-02 | M | AS | KBS | KBS |
| ACC-07 | Veri dışa aktarma (KVKK) | ACC-07 | M | AS | KBS | KB |
| SES-M | Mobil JWT + dönen refresh ailesi | SES-05, TOK-01 | M | AS | KBS | KBS |
| **E2** | **Katalog, coğrafya, hava** | | | | | |
| CAT-01 | Katalog modeli, yayın kuralı (3 katman), tesis kartı | PLC-01, İL-01, ADR-021 | L | KB | KB | KB |
| PLC-02 | Fiyat gösterimi ve tazelik etiketleri | PLC-02, Ek A.6 | M | KB | KB | KB |
| PLC-03 | İletişim, WhatsApp şablonu, /r/{token}, tıklama ölçümü | PLC-03, OUT-02, EXT-01 | M | KB | KB | KB |
| PLC-04 | "Bu bilgi yanlış" bildirimi | PLC-04 | S | KB | KB | KB |
| GEO-01 | H3 r8, ilçe tablosu, çıkış noktası çözümleme | RAD-02, ADR-010 | M | KB | KB | KB |
| GEO-02 | Valhalla: kurulum, 1×N/M×N matris, süre önbelleği, ön hesap, bozulma | RAD-05, ADR-009, 40 §10 | XL | KB | KB | KB |
| GEO-03 | OSM haftalık hattı (sağlama, karo derleme, duman testi, mavi/yeşil) | 40 §10.3 | L (A: S) | KB | KB | KB |
| WX-01 | Open-Meteo entegrasyonu, önbellek, ön ısıtma, devre kesici, hava skoru | RAD-06, ADR-011 | L | KB | KB | KB |
| OUT-01 | Affiliate aktivite kartları (Viator) | OUT-01 | M | AS | KB | KB |
| **E3** | **Radar** | | | | | |
| RAD-A | Arama formu ve girdiler (RAD-01…04), şema, anonim sınır | RAD-01…04 | L | KB | KB | KB |
| RAD-B | Aday üretimi, sert filtreler, skor, plan bileşimi (RAD-05…07) | RAD-05…07, PRD §4.2–4.4 | XL | KB | KB | KB |
| RAD-08 | "Neden bu sırada?" ve "Nasıl sıralıyoruz?" | RAD-08 | M | KB | KB | KB |
| RAD-09 | Gevşetme önerileri (gerçek sorguyla) | RAD-09 | M | KB | KB | KB |
| PLC-05 | Plan detayı ve sabit beyan | PLC-05, İL-04 | M | KB | KB | KB |
| PERF | NFR-01 performans bütçesi, yük testi, önbellek ayarı | NFR-01, 40 §13.4 | M | KB | KB | KB |
| PLC-06 | Plan paylaşım linki | PLC-06 | S | AS | KB | KB |
| RAD-10 | Harita, isokron, PMTiles hattı (web) | RAD-10, ADR-012 | L | AS | KB | KB |
| **E4** | **Grup planı** | | | | | |
| GRP-C | Durum makinesi, TripPolicy, izin matrisi testleri | §6.2–6.3, AZ-01, BUS-01 | L | KB | KB | KB |
| GRP-01 | Grup planı oluşturma | GRP-01 | M | KB | KB | KB |
| GRP-02 | Davet linki (token, süre, sınır, iptal) | GRP-02, AUT-03 | M | KB | KB | KB |
| GRP-03 | Misafir katılımı ve plana bağlı oturum | GRP-03, SES-01 | L | KB | KB | KB |
| GRP-04 | RSVP | GRP-04 | S | KB | KB | KB |
| GRP-05 | Üye kısıtları ve grup radarı (M×N) | GRP-05 | XL (A: L) | KB | KB | KB |
| GRP-06 | Tarih oylaması | GRP-06 | M | KB | KB | KB |
| GRP-07 | Plan/yer oylaması | GRP-07 | M | KB | KB | KB |
| GRP-08 | Karar kilidi, yeniden açma, yayından kalkan tesis özeti | GRP-08 | L | KB | KB | KB |
| GRP-09 | Kişi başı maliyet (kombinasyon, güncel/karar anı) | GRP-09 | L | KB | KB | KB |
| GRP-10 | Ortak program | GRP-10 | M | KB | KB | KB |
| GRP-12 | WhatsApp paylaşım kartı (OG görseli, izole işçi) | GRP-12, FIL-02 | M | KB | KB | KB |
| GRP-14 | Rol/üyelik yönetimi, sahiplik devri, misafir birleştirme | GRP-14, §6.5 | L (A: M) | KB | KB | KB |
| GRP-11 | "Kim ne getiriyor" listesi | GRP-11 | S | AS | KB | KB |
| GRP-13 | Takvime ekle (.ics) | GRP-13 | S | AS | KB | KB |
| **E5** | **Masraf defteri** | | | | | |
| LED-01 | Harcama ekleme (eşit/paylı/tutar, idempotent) | LED-01 | L | KB | KB | KB |
| LED-02 | Borç durumu ve hesaplaşma önerisi | LED-02 | M | KB | KB | KB |
| LED-03 | Gönderdim/Aldım/Almadım ve geçişler | LED-03, J-17 | M | KB | KB | KB |
| LED-04 | IBAN paylaşımı (zarf şifreleme, KMS) | LED-04, ADR-017 | M | AS | KB | KB |
| **E6** | **Bildirim** | | | | | |
| NOT-01 | Uygulama içi bildirim | NOT-01 | M | KB | KB | KB |
| NOT-02 | E-posta işlem iletileri, şablonlar, günlük özet | NOT-02, BUS-05 | M | KB | KB | KB |
| NOT-J | Zamanlanmış işler: oylama kapanışı, hava uyarısı, tamamlanma | §6.3, §11 | M | KB | KB | KB |
| NOT-03 | Mobil push (sunucu tarafı) | NOT-03 | M | AS | KBS | KBS |
| **E7** | **Admin ve veri araçları** | | | | | |
| ADM-S | admin-web (statik SPA) + api-admin + SSO/MFA + yeniden doğrulama | ADM-07, AUT-01, ADR-006 | L | KB | KB | KB |
| ADM-01 | Veri girişi formları (tesis, ünite, aktivite, yeme-içme, fiyat, sezon, kaynak) | ADM-01 | XL (A: L) | KB | KB | KB |
| ADM-02 | Belge doğrulama (dört göz, kanıt) | ADM-02, BUS-01 | L | KB | KB | KB |
| ADM-03 | Fotoğraf yükleme, karantina, yeniden kodlama | ADM-03, FIL-01/02 | L | KB | KB | KB |
| ADM-04 | Tazelik panosu ve haftalık özet | ADM-04 | M | KB | KB | KB |
| ADM-05 | Dış bağlantı ve affiliate yönetimi | ADM-05 | M | KB | KB | KB |
| ADM-06 | Bildirim kuyruğu, 24 saat SLA, acil kaldırma | ADM-06 | M | KB | KB | KB |
| ADM-07 | Rol yönetimi, ikinci admin onayı, denetim kaydı | ADM-07, AZ-05, LOG-01 | L | KB | KB | KB |
| ADM-09 | Bayraklar, ayarlar, sürüm ve geri dönüş; beta kodu üretimi | ADM-09, ACC-03 | M | KB | KB | KB |
| ADM-08 | Destek görünümü (maskeli) | ADM-08 | M | AS | KB | KB |
| **E8** | **AI (Should)** | | | | | |
| AI-0 | AI kapalı yolu (bayrak, form geri dönüşü) | AI-03 AC1–2 | S | KB | KB | KB |
| AI-S | ai servisi iskeleti, servis kimliği, imzalı referans paketi, maskeleme | 42 §2, ADR-002 | L | AS | KBS | KB |
| AI-01 | Doğal dili aramaya çevirme + çipler | AI-01 | L | AS | KBS | KB |
| AI-02 | Plan anlatımı + sayı doğrulayıcı + SSE | AI-02 | L | AS | KBS | KB |
| AI-03 | Bütçe defteri (rezervasyon modeli), mutabakat | AI-03, ADR-018 | M | AS | KBS | KB |
| AI-E | Eval altyapısı ve CI eval kapısı | 42 §12 | L | AS | KBS | KB |
| **E9** | **Mobil (Should)** | | | | | |
| MOB-1 | Expo iskeleti, EAS, kimlik, güvenli depo, API istemcisi, sürüm kontrolü | NFR-13 | L | AS | KBS | KBS |
| MOB-2 | Radar ve plan detayı ekranları | RAD, PLC | L | AS | KBS | KBS |
| MOB-3 | Grup planı ekranları | GRP | XL | AS | KBS | KBS |
| MOB-4 | Defter ekranları | LED | L | AS | KBS | KBS |
| MOB-5 | Push ve Apple ile giriş entegrasyonu | NOT-03, S-11 | M | AS | KBS | KBS |
| MOB-6 | Mobil harita (MapLibre Native) | RAD-10 | L | AS | AS | AS |
| MOB-7 | Mağaza hazırlığı ve inceleme düzeltmeleri | 40 §17 aşama 17 | M | AS | KBS | KBS |
| **E10** | **Analitik ve North Star** | | | | | |
| PLT-01 | Rızaya bağlı analitik, sunucu sayaçları, North Star panosu | PLT-01, PRD §13 | L (A: M) | KB | KB | KB |
| **E11** | **P0 güvenlik doğrulaması** | | | | | |
| SEC-1 | P0 çapraz test seti (BOLA/BFLA, CSRF, oturum iptali, tekrar kullanım, başlangıç reddi, redaksiyon, egress) | 40 §14.1, §17.1 aşama 8 | XL (A: L) | KB | KB | KB |
| SEC-2 | P0 kanıt paketi, redteam report, Uygulanmaz gerekçeleri | NFR-04 | M | KB | KB | KB |
| SEC-3 | Dış sızma testi bulgularının kapatılması | PRD §14 kapı 1 | L | KB | KB | KB |
| **E12** | **QA ve stabilizasyon** | | | | | |
| QA-1 | Uçtan uca test paketi (kritik akışlar) | NFR-16 | L | KB | KB | KB |
| QA-2 | WCAG 2.2 AA denetimi ve düzeltmeler | NFR-11 | L (A: M) | KB | KB | KB |
| QA-3 | İç alfa stabilizasyonu ve hata düzeltme | PRD §14 Aşama 0 | XL | KB | KB | KB |
| PWA | PWA manifesti ve mobil web uyumu (A senaryosunda mobil yerine) | NFR-13 | S | KB | — | — |
| **E13** | **Açık beta hazırlığı** | | | | | |
| OB-1 | Bölge ve tesis sayfaları: SSR, sitemap, yapılandırılmış veri; noindex kaldırma | PRD §14 Aşama 2 | L | AB | AB | AB |
| OB-2 | Ölçek aşaması B: worker ve Valhalla ayrı VM, okuma kopyası, yönetilen Redis | 40 §9.4 | M | AB | AB | AB |
| OB-3 | Davet kodsuz kayıt, bot/WAF sertleştirme, kota yeniden ayarı | ACC-03, RES-01 | M | AB | AB | AB |
| OB-4 | P1 güvenlik dalgası (LOG-03…05, DAT-01/03/05, VDP-01, security.txt) | red-team P1 | L | AB | AB | AB |
| OB-5 | Kapalı beta geri bildirimi düzeltmeleri ve skor ağırlığı ayarı | S-08, PRD §13 | XL | AB | AB | AB |
| GEO-3b | OSM haftalık otomatik hat (A senaryosunda ertelenen kısım) | 40 §10.3 | M | AB | — | — |

**A senaryosundaki küçültmeler (V):**

| İş | Küçültme |
| --- | --- |
| GEO-03 | Aylık elle OSM güncellemesi. Otomatik haftalık hat (GEO-3b) açık betaya kalır. |
| ADM-01 | Hazır admin çatısıyla üretilen formlar. |
| P-08 | Yönetilen arka uç ve varsayılan panolar. |
| PLT-01 | Yalnız sunucu sayaçları ve basit pano. |
| QA-2 | Otomatik tarama + 5 kritik akışın elle denetimi. |
| SEC-1 | Mobil token ve AI yüzeyi yok, bu yüzden test seti küçük. |
| GRP-05 | RAD-B'yi yeniden kullanır. |
| GRP-14 | Sahiplik devri + basit birleştirme. |

**Teknik olmayan işler.** Birim kişi-gündür; bütün değerler **V**. Bu işler geliştirici kapasitesinden düşülmez; §5–§7'deki rollere yüklenir.

| Kod | İş | Rol | min | olası | max | E | Kaynak / not |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **N1** | **Veri operasyonu (2 bölge)** | | | | | | [11-turkey-supply.md](11-turkey-supply.md) §5 |
| N1.1 | Evren listesi ve eşleştirme (SAVİBU, Kartepe rehberi, OTA listeleri) | Veri editörü / kurucu | 4 | 7 | 12 | 7,3 | Kod öncesi yapılabilir |
| N1.2 | Masa başı belge ön kontrolü (≈ 100–120 tesis) | Veri editörü | 4 | 6 | 10 | 6,3 | KTB sorgusu elle (S-06) |
| N1.3 | Telefon/WhatsApp görüşmesi, açık rıza, fotoğraf lisansı, fiyat | Veri editörü | 8 | 13 | 20 | 13,3 | ≥ 50 yayın + elenenler |
| N1.4 | Saha ziyareti (bölge başına 2–3 gün + yol) | Veri editörü | 4 | 6 | 9 | 6,2 | 15–20 tesis/bölge |
| N1.5 | Admin'e giriş ve dört göz doğrulama | Editör + doğrulayıcı | 5 | 8 | 13 | 8,3 | BUS-01 |
| N1.6 | Aktivite (≥ 10) ve yeme-içme (≥ 20) | Veri editörü | 3 | 5 | 8 | 5,2 | |
| N1.7 | Fiyat tazeleme taraması (kapıdan önceki 45 gün) | Veri editörü | 2 | 3 | 5 | 3,2 | Kapı 3 |
| N1.8 | Sürekli tazelik | Veri editörü | — | haftada 1 gün | — | — | 45 gün kuralı |
| **N2** | **Hukuk** | | | | | | [12-legal.md](12-legal.md) |
| N2.1 | Avukat seçimi; 17 soruluk görüş paketinin hazırlanması ve takibi | Ürün sahibi | 3 | 5 | 8 | 5,2 | Avukat saati `51-financials.md`'de |
| N2.2 | KVKK metinleri: aydınlatma, ayrı rıza akışları, çerez politikası, saklama-imha politikası, veri işleyen sözleşmeleri | Avukat + ürün | 4 | 6 | 10 | 6,3 | Kapı 2 **[HUKUK-UZMAN]** |
| N2.3 | VERBİS değerlendirmesi; gerekirse kayıt | Avukat | 1 | 2 | 4 | 2,2 | Avukat sorusu 17 **[HUKUK-UZMAN]** |
| N2.4 | Kullanım koşulları, plan beyanı (İL-04), affiliate ifşası, sıralama ölçütleri sayfası | Avukat + ürün | 2 | 4 | 6 | 4,0 | Kapı 2 |
| N2.5 | 5651 künye, KEP adresi, İYS kaydı, ETBİS değerlendirmesi | Ürün sahibi + avukat | 2 | 3 | 5 | 3,2 | [12-legal.md](12-legal.md) asgari gereklilikler 3, 14, 16 |
| N2.6 | 24 saat kaldırma runbook'u tatbikatı | Operasyon + geliştirici | 0,5 | 1 | 2 | 1,1 | Kapı 4 |
| N2.7 | Açık beta hukuki değerlendirmesi (`noindex` kalkışı, herkese açık sayfalar) | Avukat | 1 | 2 | 4 | 2,2 | Aşama 2 girişi **[HUKUK-UZMAN]** |
| **N3** | **Tedarik ve hesaplar** | | | | | | |
| N3.1 | Marka kararı, TÜRKPATENT ön araştırması, alan adı | Kullanıcı | 2 | 4 | 8 | 4,3 | [03-naming.md](03-naming.md) |
| N3.2 | Şirket, muhasebe, banka (yoksa) | Kullanıcı | 2 | 4 | 8 | 4,3 | Süre **doğrulanamadı** |
| N3.3 | Barındırma sözleşmesi + PG/PostGIS yazılı teyidi (S-10) | Teknik lider | 1 | 2 | 4 | 2,2 | [40-architecture.md](40-architecture.md) §20.2 |
| N3.4 | E-posta sağlayıcı + DPA + SPF/DKIM/DMARC | Teknik lider | 1 | 2 | 3 | 2,0 | MAIL-01 |
| N3.5 | Open-Meteo ticari plan | Ürün sahibi | 0,5 | 1 | 2 | 1,1 | Kapı 5 |
| N3.6 | Viator Basic Access (B, C) | Ürün sahibi | 0,5 | 1 | 2 | 1,1 | Kapı 5 |
| N3.7 | D-U-N-S + Apple/Google kurumsal geliştirici hesabı (B, C) | Kullanıcı | 1 | 2 | 4 | 2,2 | Takvim süresi §4 |
| N3.8 | Sızma testi firması seçimi ve kapsam | Teknik lider | 1 | 2 | 4 | 2,2 | §13 |
| **N4** | **Ürün** | | | | | | |
| N4.1 | 8–12 kullanıcı görüşmesi ve sentez | Ürün sahibi | 6 | 9 | 14 | 9,3 | S-13, S-12 |
| N4.2 | S-14, S-15 onayları ve açık J-xx kararları | Ürün sahibi | 2 | 3 | 5 | 3,2 | §13 |
| N4.3 | Backlog bakımı ve kabul (sprint başına ≈ 0,5 gün) | Ürün sahibi | — | sürekli | — | — | |
| N4.4 | Beta operasyonu: davet dalgaları, destek, geri bildirim triyajı | Ürün + operasyon | — | beta boyunca ≈ 0,2–0,3 kişi | — | — | §10 |
| **N5** | **Tasarım** | | | | | | |
| N5.1 | Tasarım sistemi ve erişilebilirlik temeli | Tasarımcı | 8 | 12 | 18 | 12,3 | NFR-11 |
| N5.2 | Ana akışlar: Radar, plan detayı, grup, defter | Tasarımcı | 15 | 22 | 30 | 22,2 | |
| N5.3 | Admin akışları: veri girişi, doğrulama | Tasarımcı | 4 | 6 | 10 | 6,3 | A'da hazır çatı ile 2–3 gün |
| N5.4 | Paylaşım kartı, boş ve hata durumları, e-posta şablonları | Tasarımcı | 3 | 5 | 8 | 5,2 | |
| N5.5 | Mobil uyarlama ve mağaza görselleri (B, C) | Tasarımcı | 5 | 8 | 12 | 8,2 | |
| **N6** | **AI eval etiketleme (B, C)** | Ürün + operasyon | 10 | 15 | 25 | 15,8 | 2 etiketçi, ≈ 1.410 örnek ([42-ai-architecture.md](42-ai-architecture.md) §12) |
| **N7** | **Mağaza süreçleri (B, C)** | Geliştirici + ürün | 3 | 5 | 10 | 5,5 | İnceleme turları; takvim 2–4 hafta |

- Veri operasyonu toplamı (N1.1–N1.7): ≈ 30–48–77 kişi-gün. PERT E ≈ 50. Bu, 0,5 kişilik bir editörle yaklaşık 5 aylık iştir.
- Tasarım toplamı (N5.1–N5.4): ≈ 30–45–66 tasarımcı-günü. A'da hazır UI kitiyle ≈ 35 gün, B'de ≈ 50 gün (V).

### Öneri
**Her işin "bitti" tanımı:**
- OpenAPI sözleşme testi yeşil (NFR-06).
- Dokunulan kontrol ailesinin P0 maddeleri uygulanmış; olumlu ve olumsuz testleri yazılmış. Durum: Doğrulanacak.
- Gözlemlenebilirlik alanları ve redaksiyon yerinde (LOG-01).
- Klavye ve ekran okuyucu kontrolü yapılmış (NFR-11).
- Migration'lar up/down/up olarak CI'da sınanmış ([41-data-model.md](41-data-model.md) §18).

**Diğer öneriler:**
- P0 kontrolleri hikâyelerin içinde uygulansın. SEC-1 yalnız çapraz testleri ve kanıt paketini üstlensin. Böylece güvenlik sona yığılmaz.
- Veri operasyonu (N1) admin hazır olmadan tabloda başlayabilir. Yayın ancak admin ve dört göz hazır olunca yapılır (M4, §9).

### Açık soru
- A'da hazır bir admin çatısı (ör. üretilmiş CRUD ekranları) kullanmak [40-architecture.md](40-architecture.md) ADR-006'daki statik SPA kararıyla uyumlu mu? Uyumsuzsa ADM-01 yeniden XL olur (+3,3 ideal gün).
- A'da PWA, NFR-13'teki "misafir akışı yalnız web" ilkesiyle uyumlu. Ama PWA kurulumu mağaza dışı bir kanal olduğu için mobil kabulü düşük olabilir. Ürün sahibi kabul ediyor mu?

---

## 4. Kritik yol ve bağımlılık grafiği

### Doğrulanmış
- PRD'de engelleyici bağımlılıklar ([30-prd.md](30-prd.md) §15):
  - Open-Meteo ticari plan
  - OSM + rotalama
  - KTB belge sorgusu
  - e-posta sağlayıcısı
  - avukat görüşleri
- Ücretsiz Open-Meteo API'si yalnız ticari olmayan kullanım içindir ([10-api-feasibility.md](10-api-feasibility.md) B1.1).
- Barındırma teyidi altyapı işini bloke eder ([40-architecture.md](40-architecture.md) §20.2). S-09 kapandı: rotalamada Valhalla kullanılacak ([40-architecture.md](40-architecture.md) ADR-009).
- **Apple (W6):**
  - Kurumsal kayıt tüzel kişilik ister (DBA kabul edilmez).
  - D-U-N-S numarası, kurum alan adında bir iş e-postası ve kurum alan adında herkese açık, işlevsel bir web sitesi gerekir.
  - Üyelik yıllık 99 USD'dir; yerel fiyat değişebilir.
- **Google, kişisel hesap (W7):** 13 Kasım 2023'ten sonra açılan kişisel hesaplar, üretime başvurmadan önce en az 12 test kullanıcısıyla 14 gün kesintisiz kapalı test yapmalıdır. Sayfa kurumsal hesapları ele almıyor.
- **Google, kurumsal hesap (W8):** D-U-N-S numarası gerekir ve D&B'den ücretsiz alınır; sayfaya göre bu "30 güne kadar" sürebilir. Tek seferlik kayıt ücretinin tutarı sayfada yazmıyor, **doğrulanamadı**.

### Varsayım
**Takvim süreleri (V):**

| Bağımlılık | Takvim süresi | En geç bitiş | Gerekçe |
| --- | --- | --- | --- |
| Marka ve alan adı kararı | 2–6 hafta | 26 Şubat 2027 | E-posta gönderen alan adı (MAIL-01), Apple web sitesi şartı, KEP ve künye buna bağlı |
| Şirket (yoksa) | 2–6 hafta; **doğrulanamadı** | 31 Mart 2027 | Sözleşmeler, ticari plan, Apple kurumsal hesabı |
| Avukat görüşü (17 soru) | 6–12 hafta | 31 Mart 2027 | S-02, S-05 ve J-28 (soru 3) katalog ve grup işinden önce gerekir |
| Barındırma teyidi (S-10) | 2–6 hafta | 28 Şubat 2027 | P-03 en erken Mart 2027'de başlar (B, C) |
| E-posta sağlayıcı + DPA | 2–4 hafta | 31 Mart 2027 | ACC-01'in staging'de çalışması için |
| Evren sayımı (N1.1) | 4–6 hafta | 26 Şubat 2027 | İğneada için go/no-go (§11) |
| D-U-N-S → Apple/Google kurumsal hesap | 4–8 hafta toplam | Mağaza gönderiminden 8 hafta önce | W6, W8 |
| Sızma testi firması | 6–8 hafta önceden rezervasyon | İç alfa başlangıcından 8 hafta önce | Takvim sıkışıklığı |
| Open-Meteo ticari plan | 1–2 hafta | İç alfadan önce | Kapı 5 |
| KVKK metinlerinin son hali | 4–8 hafta | Kapalı beta kapısından 6 hafta önce | Kapı 2 |

**Teknik kritik yol.**
- **A'da** tek geliştirici olduğu için bütün işler kritik yoldadır. Sıra: E0 → P-03 → E2 → E3 → E7 → E4 → E5/E6 → E11 → iç alfa.
- **B ve C'de** kritik yol Geliştirici-1 hattıdır: platform → altyapı → geo/Valhalla → Radar motoru → grup radarı (GRP-05) → P0 test seti. Grup planı arayüzü (Geliştirici-2) ikinci kritik hattır.

### Öneri

```mermaid
flowchart LR
  subgraph NT["Teknik olmayan"]
    K0["Kod yazma onayı"]
    BR["Marka ve alan adı"]
    CO["Şirket, KEP, muhasebe"]
    HS["Barındırma sözleşmesi ve S-10 teyidi"]
    LW["Avukat görüşü, 17 soru"]
    KV["KVKK metinleri ve VERBİS değerlendirmesi"]
    EV["Evren sayımı, bölge go/no-go"]
    EM["E-posta sağlayıcı, SPF DKIM DMARC"]
    DU["D-U-N-S"]
    AP["Apple ve Google kurumsal hesap"]
    OM["Open-Meteo ticari plan"]
    PT["Sızma testi firması"]
    DO["Veri toplama, 2 bölge"]
    PR["Fiyat taraması, son 45 gün"]
  end
  subgraph TK["Teknik"]
    E0["E0 temel platform"]
    INF["P-03 staging ve prod"]
    CAT["E2 katalog, geo, hava"]
    RAD["E3 Radar"]
    ADM["E7 admin ve dört göz"]
    GRP["E4 grup planı"]
    LED["E5 defter ve E6 bildirim"]
    SEC["E11 P0 test seti ve redteam report"]
    ALF["İç alfa ve sızma testi"]
    MOB["E9 mobil (B, C)"]
  end
  K0 --> E0 --> INF --> CAT --> RAD --> GRP --> LED --> SEC --> ALF
  CO --> HS --> INF
  BR --> CO
  BR --> EM --> ALF
  CO --> DU --> AP --> MOB
  BR --> AP
  LW --> CAT
  LW --> GRP
  LW --> KV
  CAT --> ADM --> DO
  EV --> DO --> PR
  PT --> ALF
  ALF --> G1["Kapı 1 güvenlik"]
  KV --> G2["Kapı 2 hukuk"]
  PR --> G3["Kapı 3 veri"]
  ALF --> G4["Kapı 4 operasyon tatbikatları"]
  OM --> G5["Kapı 5 lisanslar"]
  G1 & G2 & G3 & G4 & G5 --> KB(("Kapalı beta"))
  KB --> AB(("Açık beta"))
  MOB -.-> AB
  classDef kritik fill:#fde2e2,stroke:#b42318,color:#000
  class E0,INF,CAT,RAD,GRP,LED,SEC,ALF,PR kritik
```

- Kırmızı düğümler teknik kritik yoldur. PR (fiyat taraması) de kritiktir, çünkü kapıdan önceki 45 güne sıkışır.
- Kapı 6 (AI) yalnız C'de kapalı betadan önce aranır. Bağımlılıkları S-03, eval eşikleri ve DVT-19'dur ([42-ai-architecture.md](42-ai-architecture.md) §12, §16).
- **Teknik olmayan yolun ilk 8 haftası** (14 Aralık 2026 – 26 Şubat 2027):
  - marka/alan adı,
  - avukat görevlendirmesi,
  - evren sayımı,
  - kullanıcı görüşmeleri,
  - S-10 teyidi,
  - e-posta sağlayıcı seçimi.

  Bunlar geciktiğinde geliştirme beklemez. Ama kapı tarihinde birikir.

### Açık soru
- Şirket var mı? Yoksa kuruluş süresi ve maliyeti **doğrulanamadı**. Bu iş Apple kurumsal hesabını, ticari planları ve sözleşmeleri bloke eder.
- Marka kararı ne zaman verilecek? [03-naming.md](03-naming.md)'deki adaylar için TÜRKPATENT kontrolü yapılmadı.
- Google kurumsal hesapta 14 günlük kapalı test şartı var mı? W7 yalnız kişisel hesapları anlatıyor; **doğrulanamadı**.

---

## 5. Senaryo A — 1 geliştirici

### Doğrulanmış
- [40-architecture.md](40-architecture.md) §3.1, tek geliştirici için şunları söyler:
  - Mobil, web Must'ları bittikten sonra başlar.
  - `ai` servisi kapalı betanın ikinci yarısına kadar dağıtılmayabilir.
- Misafir akışı yalnız web'dir ([30-prd.md](30-prd.md) NFR-13).
- AI kapalıyken bütün akışlar çalışmalıdır ([30-prd.md](30-prd.md) AI-03 AC1–2).
- Admin işlerinde iki kişi şarttır:
  - Belge doğrulamasında dört göz gerekir: editör ile doğrulayıcı farklı kişidir (ADM-02, BUS-01).
  - Rol değişikliği ikinci bir adminin onayını ister (ADM-07, AZ-05).
  - Bu yüzden tek geliştiricili senaryoda bile admin tarafında en az iki kişi gerekir.

### Varsayım
**Ekip (V):**

| Rol | FTE | Başlangıç | Not |
| --- | --- | --- | --- |
| Geliştirici (kurucu varsayımı) | 1,0 | 4 Ocak 2027 | Tam yığın + altyapı + güvenlik |
| Ürün sahibi / ikinci admin / `ops_verifier` | 0,25 | 14 Aralık 2026 | Kullanıcı ya da ortak; hukuk ve satıcı takibi |
| Veri editörü (`ops_editor`) | 0,5 | Kapalı betadan 26 hafta önce: P50 3 Nisan 2028, P85 17 Temmuz 2028 | Sonra sürekli tazelik |
| Serbest tasarımcı | ≈ 35 gün | Yoğun dönem Ocak–Nisan 2027; Ağustos–Ekim 2027'de admin ve grup akışları | Hazır UI kiti üstüne |
| Avukat, sızma testi (dış) | — | Avukat Ocak 2027; sızma testi iç alfada | Maliyet `51-financials.md`'de |

**Kapsam (V):**
- **Korunan:** Bütün Must'lar.
- **Mobil yerine PWA:** Mobil web uyumu ve PWA manifesti (iş kodu "PWA"). Expo uygulaması açık betadan sonra gelir.
- **AI:** Lansmanda kapalı; yalnız AI-03'ün AI kapalı yolu yapılır. AI F1 açık betadan sonra gelir.
- **Açık betadan sonraya kalan Should'lar:**
  - OUT-01 (Viator kartları)
  - PLC-06 (paylaşım linki)
  - RAD-10 (harita/isokron)
  - GRP-11, GRP-13
  - LED-04 (IBAN; S-04 de açık)
  - NOT-03 (push)
  - ACC-02 (Apple/Google ile giriş)
  - ACC-07 (veri dışa aktarma)
  - ADM-08 (destek görünümü)
- **Küçültülen işler:** §3'teki tabloda.
- **Açık betadan sonraki iş yükü:** Mobil, AI ve ertelenen Should'lar ≈ 84 ideal gündür (PERT E). Tek geliştiriciyle yaklaşık 6–7 aydır. Mobil uygulama bu yüzden en erken 2029 ortasında çıkar.

**Sprint ve kilometre taşı planı (P50, V).** Sprintler 2 haftalıktır; S1 = 4–15 Ocak 2027.

| Sprint | Tarih | Odak | Kilometre taşı (§9) |
| --- | --- | --- | --- |
| S1–S4 | 4 Oca – 26 Şub 2027 | Monorepo, CI aşama 1–15, ara katmanlar, veri katmanı ve RLS, OpenAPI sözleşme testi | **M1** yürüyen iskelet |
| S5–S7 | 1 Mar – 9 Nis 2027 | Web kabuğu, e-posta OTP girişi, web oturumu, güvenlik başlıkları | — |
| S8–S9 | 12 Nis – 7 May 2027 | staging/prod altyapısı, outbox ve işçi | **M2** staging canlı |
| S10–S14 | 10 May – 16 Tem 2027 | Katalog modeli, fiyat ve tazelik, H3, Valhalla, aylık OSM, Open-Meteo | — |
| S15–S18 | 19 Tem – 10 Eyl 2027 | Radar uçtan uca, gevşetme, plan detayı, AI kapalı yolu | **M3** Radar staging'de |
| S19–S25 | 13 Eyl – 17 Ara 2027 | admin-web, veri girişi, dört göz, medya karantinası, kaldırma kuyruğu | **M4** veri girişi açık |
| S26–S33 | 20 Ara 2027 – 7 Nis 2028 | Grup planı: durum makinesi, davet, misafir, oylamalar, karar, maliyet | **M5** grup planı uçtan uca |
| S33–S36 | Nisan – Mayıs 2028 | Masraf defteri, bildirimler, zamanlanmış işler | — |
| S36–S39 | Mayıs – Haziran 2028 | Hesap silme, rıza, davet kodu, analitik, PWA | — |
| S39–S42 | Haziran – Ağustos 2028 | SLO panoları, yedek ve RTO tatbikatı, performans, E2E | — |
| S43–S46 | 14 Ağu – 2 Eki 2028 | İç alfa, sızma testi, P0 kanıt paketi, WCAG, stabilizasyon | **M6** iç alfa (14 Ağu) → **M7** kapalı beta P50 (2 Eki) |
| S47–S52 | Ekim – Aralık 2028 | Kapalı beta, E13 açık beta işleri | **M8** açık beta P50 (25 Ara 2028) |
| S47–S54 | Ekim 2028 – Ocak 2029 | Proje tamponu (P85 kapalı beta: 15 Oca 2029) | — |

```mermaid
gantt
    title Senaryo A, 1 geliştirici, P50 planı (V)
    dateFormat YYYY-MM-DD
    axisFormat %m.%y
    section Geliştirici
    Temel platform                  :a1, 2027-01-04, 2027-02-27
    Web kabuğu ve kimlik            :a2, 2027-02-27, 2027-04-03
    Staging altyapısı ve outbox     :a3, 2027-04-03, 2027-05-01
    Katalog geo hava                :crit, a4, 2027-05-01, 2027-07-14
    Radar                           :crit, a5, 2027-07-14, 2027-09-09
    Admin ve veri girişi            :crit, a6, 2027-09-09, 2027-12-07
    Grup planı                      :crit, a7, 2027-12-07, 2028-03-28
    Defter ve bildirim              :a8, 2028-03-28, 2028-05-16
    Gizlilik analitik PWA           :a9, 2028-05-16, 2028-06-27
    Gözlem yedek performans E2E     :a10, 2028-06-27, 2028-08-14
    İç alfa ve sertleştirme         :crit, a11, 2028-08-14, 2028-10-02
    Açık beta işleri E13            :a12, 2028-10-02, 2028-12-25
    section Kilometre taşları
    Kapalı beta P50                 :milestone, m1, 2028-10-02, 0d
    Tampon P50 - P85                :b1, 2028-10-02, 2029-01-15
    Açık beta P50                   :milestone, m2, 2028-12-25, 0d
    section Ürün ve hukuk
    Kullanıcı görüşmeleri           :n1, 2026-12-14, 2027-02-26
    Avukat görüşü                   :crit, n2, 2027-01-04, 2027-03-31
    KVKK metinleri ve VERBİS        :n3, 2028-05-01, 2028-08-21
    section Tedarik
    Marka alan adı şirket           :crit, p1, 2026-12-14, 2027-02-26
    Barındırma ve S-10 teyidi       :p2, 2027-01-11, 2027-02-26
    E-posta sağlayıcı               :p3, 2027-02-01, 2027-03-31
    Sızma testi rezervasyonu        :p4, 2028-06-15, 2028-08-14
    Open-Meteo ticari plan          :p5, 2028-07-15, 2028-08-14
    section Veri operasyonu
    Evren sayımı                    :crit, d0, 2026-12-14, 2027-02-26
    Veri toplama                    :d1, 2028-04-03, 2028-08-18
    Fiyat taraması                  :crit, d2, 2028-08-18, 2028-09-25
    section Tasarım
    Tasarım sistemi ve ana akışlar  :t1, 2027-01-11, 2027-04-30
    Admin ve grup akışları          :t2, 2027-08-02, 2027-10-29
```

**A'ya özgü takvim riskleri (V):**
- **Bus factor 1.** Geliştirici 4 hafta çalışamazsa kapalı beta en az 4 hafta kayar. Paralel hat yoktur ([52-risks.md](52-risks.md) EKP-01).
- **Tükenme.** Ürün, kod, altyapı, güvenlik ve satıcı takibi tek kişide toplanır (EKP-02).
- **Uzun ufuk.** 21–24 ay boyunca şunlar değişebilir:
  - mevzuat (6563 eşikleri her yıl güncellenir; 02.03.2027 sonrası pazar yeri sorumluluğu, [12-legal.md](12-legal.md) soru 13),
  - bağımlılık sürümleri,
  - rakipler.
- **Sezon kaybı.** 2027 ve 2028 yazları ürünsüz geçer (§11).

### Öneri
- A seçilirse kapalı beta **yalnız Sapanca–Kartepe** ile açılsın. İğneada 2029 baharında eklensin (§11). Bu, veri kapısını yarıya indirir.
- Gözlemlenebilirliğin temeli (yapılandırılmış log, hata izleme) S8–S9'da P-03 ile birlikte kurulsun. Plandaki S39–S42 yalnız SLO panolarını ve alarmları kapsar.
- Her 4 sprintte bir "kapsam vanası" kontrolü yapılsın (§14). Tampon tüketimi %50'yi geçerse sıradaki Should değil, bir sonraki küçültme devreye girsin.
- 2027 yazında kodsuz bir **concierge pilotu** düşünülebilir: kurucu ve ürün sahibi 5–10 grubun planını elle, mevcut doğrulanmış veriyle hazırlar. Böylece talep, karar süresi ve veri alanları sınanır. Rezervasyon ve ödeme olmaz; bağlantılar partner sitelere gider. Elle plan hazırlamanın acentalık sayılıp sayılmayacağı **[HUKUK-UZMAN]** ([12-legal.md](12-legal.md) §3).

### Açık soru
- A'da AI F1'in açık betadan sonraya kalması, [40-architecture.md](40-architecture.md) §3.1'deki "kapalı betanın ikinci yarısı" ifadesinden ve [42-ai-architecture.md](42-ai-architecture.md) §16'daki F1 = kapalı beta planından daha geç. Bu ortak karar değiştirilmedi; ürün sahibi hangisini kabul ediyor?
- Veri editörü kapalı betadan 26 hafta önce başlıyor. Evren sayımı ise kod öncesi kurucu tarafından yapılıyor. Bu ikisi arasındaki ~14 aylık boşlukta evren bilgisi eskir mi?

---

## 6. Senaryo B — 2 geliştirici

### Doğrulanmış
- Mimari, domain modüllerini ayrı sınırlarla tanımlar ve kullanıcı API'si ile admin API'sini aynı kod tabanından iki ayrı süreç olarak çalıştırır (`api`, `api-admin`) ([40-architecture.md](40-architecture.md) §4, ADR-006).
- OpenAPI sözleşmesi iki tarafın birbirini beklemeden çalışmasını sağlar: rota ↔ spec sözleşme testi ([30-prd.md](30-prd.md) NFR-06; [40-architecture.md](40-architecture.md) §17.1).
- Kurumsal Apple hesabı tüzel kişilik, D-U-N-S ve kurum alan adında web sitesi ister (W6).

### Varsayım
**Ekip (V):**

| Rol | FTE | Başlangıç | Sorumluluk |
| --- | --- | --- | --- |
| Geliştirici-1 (kurucu; teknik lider) | 1,0 | 4 Ocak 2027 | Platform, altyapı, geo ve Valhalla, Radar motoru, grup radarı, defter, bildirim, gözlemlenebilirlik, P0 test seti |
| Geliştirici-2 (web full-stack) | 1,0 | 1 Şubat 2027 | Web kabuğu, kimlik, katalog kartları, admin-web, grup planı arayüzü, E2E, WCAG |
| Ürün sahibi / ikinci admin | 0,25 | 14 Aralık 2026 | Backlog, kabul, hukuk ve satıcı takibi, `ops_verifier` |
| Veri editörü | 0,5 | Kapalı betadan 26 hafta önce: P50 6 Eylül 2027, P85 8 Kasım 2027 | `ops_editor` |
| Serbest tasarımcı | ≈ 50 gün + 8 gün mobil | Yoğun dönem Ocak–Mayıs 2027 | |

**Kapsam (V):**
- **Kapalı betadan önce:** Must + web Should'ları (OUT-01, PLC-06, RAD-10, GRP-11, GRP-13, LED-04, ADM-08). LED-04 bayrağı S-04 kapanana kadar kapalı kalır.
- **Kapalı beta sırasında:**
  - AI F1 (AI-01/02/03, eval kapısı)
  - mobil (MOB-1…5, MOB-7)
  - ACC-02, ACC-07, NOT-03
  - mobil oturum (SES-M)
  - Bunlar açık beta kapısı değildir. Önce E13 açık beta işleri yapılır.
- **Açık betadan sonra:** Mobil harita (MOB-6).
- **Paralel hatlar:**
  - Geliştirici-1 kritik yoldadır: platform → geo → Radar motoru → grup radarı → P0.
  - Geliştirici-2 ikinci kritik hattadır: admin → grup planı arayüzü.
  - Entegrasyon noktaları: M3 (Radar), M5 (grup planı), M6 (iç alfa).
- **Takvim duyarlılığı:** Geliştirici-2'nin her 1 haftalık gecikmesi kapalı betayı yaklaşık 0,5 hafta kaydırır.

```mermaid
gantt
    title Senaryo B, 2 geliştirici, P50 planı (V)
    dateFormat YYYY-MM-DD
    axisFormat %m.%y
    section Geliştirici-1
    Temel platform                   :b11, 2027-01-04, 2027-03-16
    Staging ve prod altyapısı        :b12, 2027-03-16, 2027-04-07
    Geo ve hava                      :crit, b13, 2027-04-07, 2027-06-08
    Radar motoru                     :crit, b14, 2027-06-08, 2027-08-12
    Admin arka uç                    :b15, 2027-08-12, 2027-09-09
    Grup radarı ve defter            :crit, b16, 2027-09-09, 2027-11-05
    Bildirim gözlem yedek            :b17, 2027-11-05, 2027-12-16
    Harita P0 test seti hesap silme  :crit, b18, 2027-12-16, 2028-02-03
    section Geliştirici-2
    Web kabuğu ve kimlik             :b21, 2027-02-01, 2027-04-13
    Katalog kartları ve admin        :b22, 2027-04-13, 2027-08-14
    Grup planı                       :crit, b23, 2027-08-14, 2027-12-14
    Gizlilik analitik E2E            :b24, 2027-12-14, 2028-01-15
    section Alfa ve beta
    İç alfa ve sertleştirme          :crit, b31, 2028-01-31, 2028-03-06
    Kapalı beta P50                  :milestone, bm1, 2028-03-06, 0d
    Tampon P50 - P85                 :b32, 2028-03-06, 2028-05-08
    Açık beta işleri E13             :b33, 2028-03-06, 2028-05-15
    AI F1 ve mobil dalgası           :b34, 2028-04-03, 2028-07-10
    Açık beta P50                    :milestone, bm2, 2028-05-15, 0d
    section Teknik olmayan
    Marka alan adı şirket            :crit, bn1, 2026-12-14, 2027-02-26
    Avukat görüşü                    :crit, bn2, 2027-01-04, 2027-03-31
    Evren sayımı                     :crit, bn3, 2026-12-14, 2027-02-26
    Tasarım sistemi ve akışlar       :bn9, 2027-01-11, 2027-05-28
    Veri toplama                     :bn4, 2027-09-06, 2028-01-21
    Fiyat taraması                   :crit, bn5, 2028-01-21, 2028-02-28
    KVKK metinleri ve VERBİS         :bn6, 2027-10-01, 2028-01-24
    D-U-N-S ve mağaza hesapları      :bn7, 2027-12-01, 2028-02-29
    Sızma testi rezervasyonu         :bn8, 2027-12-01, 2028-01-31
```

**Kilometre taşları (P50, V):**

| Taş | Tarih | Sprint |
| --- | --- | --- |
| M1 | Mart 2027 ortası | S6 |
| M2 | Nisan 2027 | S8 |
| M3 | Ağustos 2027 | S16 |
| M4 | Ağustos–Eylül 2027 | S16–S18 |
| M5 | Aralık 2027 | S25 |
| M6 iç alfa | 31 Ocak 2028 | S29 |
| M7 kapalı beta | 6 Mart – 8 Mayıs 2028 | S31–S36 |
| M8 açık beta | 15 Mayıs – 14 Ağustos 2028 | S36–S43 |

**B'ye özgü takvim riskleri (V):**
- Geliştirici-2'nin işe alımı Şubat 2027'ye yetişmeyebilir.
- Geliştirici-1, kritik yol ile teknik liderlik (kod incelemesi, ADR) arasında bölünür.
- Mobil mağaza hesabı zinciri (şirket → D-U-N-S → web sitesi → Apple) gecikirse mobil açık betadan sonraya kalır. Bu açık betayı bloke etmez.

### Öneri
- İşe alım ilanı **Aralık 2026'da** açılsın. Geliştirici-2 için ilk 4 haftanın görevleri hazır olsun: web kabuğu ve tasarım sistemi bileşenleri. Bu işler kritik yolda değildir ve rampayı tolere eder.
- Hatlar arası sözleşme önce yazılsın: OpenAPI değişikliği PR'ı → üretilen tipler → iki taraf paralel çalışır.
- Kapalı beta, Mart–Mayıs 2028'de **iki bölgeyle** açılabilir. İğneada verisi Ocak–Şubat 2028'de toplanır; kış kapanışları nedeniyle fiyat teyidi zorsa İğneada 3. davet dalgasında (Nisan 2028) eklensin (§11).

### Açık soru
- Geliştirici-2 kıdemli mi olmalı, orta seviye mi? Orta seviyede odak katsayısı ve rampa daha düşük olur; takvim ≈ 1 ay uzar (V).
- AI F1'in kapalı beta sırasında açılması S-03'e (KVKK aktarımı) bağlı. S-03 kapanmazsa AI açık betadan sonraya kalır; bu takvimi etkilemez.

---

## 7. Senaryo C — 5 kişilik ekip

### Doğrulanmış
- **Brooks yasası (W10):** "Gecikmiş bir yazılım projesine insan eklemek onu daha da geciktirir." Nedenleri rampa süresi ve iletişim yüküdür.
- **İletişim kanalı sayısı** n(n−1)/2'dir:
  - 3 kişi → 3 kanal
  - 4 kişi → 6 kanal
  - 5 kişi → 10 kanal
- [40-architecture.md](40-architecture.md) §20.1, 1/2/5 geliştirici tablosunun 50'de kullanılmasını ister. §9.4'e göre ekip ≥ 3 olunca büyüme aşaması B (ayrı işçi VM'i, okuma kopyası, yönetilen Redis) tetiklenebilir.

### Varsayım
**Ekip (V).** 3 geliştirici + 1 ürün/tasarım + 1 operasyon:

| Rol | FTE | Başlangıç | Sorumluluk |
| --- | --- | --- | --- |
| Geliştirici-1 (kurucu; platform ve backend lideri) | 1,0 | 4 Ocak 2027 | Platform, altyapı, gözlemlenebilirlik, yedek, geo, Radar motoru, grup radarı, defter, harita, P0 test seti |
| Geliştirici-2 (web full-stack) | 1,0 | 1 Şubat 2027 | Web kabuğu, kimlik ve gizlilik, Radar arayüzü, katalog kartları, grup planı, WCAG |
| Geliştirici-3 (full-stack) | 1,0 | 1 Mart 2027 | Admin, bildirim, analitik, AI F1, E2E; kapalı betada mobil |
| Ürün/tasarım | 1,0 | 1 Şubat 2027 | Ürün sahibi vekili, tasarım sistemi, akışlar, kullanıcı araştırması, North Star panosu, `ops_verifier`, ikinci admin |
| Operasyon | 1,0 | 1 Mart 2027 | Veri editörü (`ops_editor`), elle QA, destek, kaldırma kuyruğu, satıcı ve hukuk takibi, AI eval etiketleme |

**Neden bu karışım (V):**
- **4 geliştirici + 1 operasyon reddedildi.** Tasarım ve ürün araştırması dışarıda kalır. Dev kanal sayısı 6'ya çıkar. Platform işi sıralı olduğu için 4. geliştirici kritik yolu kısaltmaz.
- **2 geliştirici + 1 tasarım + 2 operasyon reddedildi.** Darboğaz geliştirmededir. Veri operasyonu 2 bölge için 0,5 kişiyle yetiyor (§3).
- **Seçilen karışımda** operasyon kişisi veri işini Temmuz 2027'de başlatır. Öncesinde QA, satıcı/hukuk takibi ve evren sayımının derinleştirilmesini yapar.

**Kapsam (V):**
- **Kapalı betadan önce:** Must + bütün web Should'ları + AI F1 + ACC-07.
- **Kapalı beta sırasında:** Mobil (MOB-1…5, MOB-7), ACC-02, NOT-03.
- **Açık betadan sonra:** MOB-6.

**Koordinasyon maliyeti (V):**
- Odak katsayısı 0,60'tır; B'de 0,65, A'da 0,70.
- C'nin kapalı beta öncesi kapsamı B'den ≈ 26 ideal gün fazladır (AI F1, ACC-07).
- **Aynı kapsamla karşılaştırma:** C, B'nin kapsamıyla çalışsaydı kapalı beta 11,3–12,6 ayda olurdu; B'de bu 14,0–16,1 aydır. Yani 1,5 kat geliştirici kapasitesi takvimi yalnız ≈ %20 kısaltıyor. Nedenleri:
  - Platform işinin sıralı olması
  - Rampa
  - Koordinasyon yükü

```mermaid
gantt
    title Senaryo C, 5 kişi, P50 planı (V)
    dateFormat YYYY-MM-DD
    axisFormat %m.%y
    section Geliştirici-1
    Temel platform                   :c11, 2027-01-04, 2027-03-20
    Altyapı gözlem yedek             :c12, 2027-03-20, 2027-05-07
    Geo hava Radar motoru            :crit, c13, 2027-05-07, 2027-08-19
    Grup radarı ve defter            :crit, c14, 2027-08-19, 2027-10-20
    Harita                           :c15, 2027-10-20, 2027-11-05
    P0 test seti ve kanıt            :crit, c16, 2027-11-05, 2027-12-22
    section Geliştirici-2
    Web kabuğu ve kimlik             :c21, 2027-02-01, 2027-05-21
    Radar arayüzü ve katalog         :c22, 2027-05-21, 2027-08-03
    Grup planı                       :crit, c23, 2027-08-03, 2027-12-01
    section Geliştirici-3
    Admin                            :c31, 2027-03-01, 2027-07-17
    Bildirim analitik küçük Should   :c32, 2027-07-17, 2027-09-02
    AI F1                            :c33, 2027-09-02, 2027-11-06
    E2E ve stabilizasyon             :c34, 2027-11-06, 2027-12-16
    section Ürün ve operasyon
    Kullanıcı görüşmeleri            :c41, 2026-12-14, 2027-02-26
    Tasarım sistemi ve akışlar       :c42, 2027-02-01, 2027-06-30
    AI eval etiketleme               :c43, 2027-09-01, 2027-10-29
    Veri toplama Sapanca-Kartepe     :c44, 2027-07-05, 2027-11-19
    Fiyat taraması                   :crit, c45, 2027-11-19, 2027-12-31
    İğneada veri dalgası             :c46, 2028-02-14, 2028-04-14
    section Alfa ve beta
    İç alfa ve sertleştirme          :crit, c51, 2027-11-29, 2028-01-03
    Kapalı beta P50                  :milestone, cm1, 2028-01-03, 0d
    Tampon P50 - P85                 :c52, 2028-01-03, 2028-02-21
    Mobil dalgası ve açık beta işleri :c53, 2028-01-03, 2028-03-13
    Açık beta P50                    :milestone, cm2, 2028-03-13, 0d
```

**Kilometre taşları (P50, V):**

| Taş | Tarih | Sprint |
| --- | --- | --- |
| M1 | Mart 2027 | S6 |
| M2 | Mayıs 2027 | S9 |
| M4 | Temmuz 2027 (admin, M3'ten önce) | S14 |
| M3 | Ağustos 2027 | S17 |
| M5 ve M6 iç alfa | 29 Kasım – Aralık 2027 | S24 |
| M7 kapalı beta | 3 Ocak – 21 Şubat 2028 | S27–S30 |
| M8 açık beta | 13 Mart – 29 Mayıs 2028 | S32–S37 |

**C'ye özgü takvim riskleri (V):**
- Dört kişiyi Şubat–Mart 2027'de işe almak gerekir. Geç kalan her rol rampayı kaydırır.
- Geliştirici-1 hâlâ kritik yoldadır; liderlik yükü odak katsayısını düşürür.
- Aylık nakit yakımı en yüksek senaryodur; finansman gecikmesi takvimi doğrudan durdurur (`51-financials.md`).
- AI F1, S-03 ve eval eşiklerine bağlıdır. Bunlar tutmazsa AI kapalı açılır; takvim değişmez.

### Öneri
- **İşe alım sırası:** Geliştirici-2 ve ürün/tasarım ilk sırada (Şubat), Geliştirici-3 ve operasyon ikinci sırada (Mart).
- **M5'ten sonra ekibe kişi eklenmesin** (Brooks). Gecikme olursa kapsam vanası (§14) kullanılsın.
- Modül sahipliği yazılı olsun: her modülün bir birincil sahibi olur ([40-architecture.md](40-architecture.md) §4 modül sınırları). Sahiplik değişikliği ADR ile yapılsın.
- Kapalı beta Ocak 2028'de **yalnız Sapanca–Kartepe** ile açılsın. İğneada Nisan 2028'de, açık beta ve Kurban Bayramı öncesinde eklensin (§11).

### Açık soru
- Ürün/tasarım rolü tek kişide birleşebilir mi, yoksa yarı zamanlı iki uzman mı daha iyi? Tek kişi, kullanıcı araştırmasıyla UI üretimi arasında sıkışabilir.
- Operasyon rolü Temmuz 2027'den önce tam dolu mu? Değilse bu rol 1 Mart yerine 1 Mayıs 2027'de başlayabilir. Bu kişi-ayı ≈ 2 azaltır ve takvimi değiştirmez.

---

## 8. Senaryo karşılaştırması

### Doğrulanmış
- Senaryoların ortak girdileri:
  - Aynı Must listesi ([30-prd.md](30-prd.md) §3)
  - Aynı yayın kapıları (§14)
  - Aynı mimari ([40-architecture.md](40-architecture.md))
- Kapsam ve ekip farkları §5–§7'de yazılıdır.

### Varsayım
Bütün değerler **V**. Aralıklar P50–P85'tir. Kişi-ay, T0'dan ilgili aşamaya kadar FTE × süre toplamıdır. Tasarımcı günleri ayda 19,25 günle çevrildi. Dış avukat ve sızma testi kişi-aya dahil değildir.

| Ölçüt | A — 1 geliştirici | B — 2 geliştirici | C — 5 kişi |
| --- | --- | --- | --- |
| Ekip | 1 geliştirici; 0,5 veri editörü; 0,25 ürün sahibi; ≈ 35 gün tasarımcı | 2 geliştirici; 0,5 veri editörü; 0,25 ürün sahibi; ≈ 58 gün tasarımcı | 3 geliştirici; 1 ürün/tasarım; 1 operasyon |
| Kapalı beta öncesi iş (PERT E, ideal gün) | 251 | 293 | 319 |
| Tam kadro aylık kapasite (ideal gün) | ≈ 13,5 | ≈ 25 | ≈ 35 |
| İç alfa başlangıcı | Ağustos – Kasım 2028 | Ocak – Mart 2028 | Kasım 2027 – Ocak 2028 |
| **Kapalı beta** | **2 Eki 2028 – 15 Oca 2029 (20,9–24,4 ay)** | **6 Mar – 8 May 2028 (14,0–16,1 ay)** | **3 Oca – 21 Şub 2028 (12,0–13,6 ay)** |
| **Açık beta** | **25 Ara 2028 – 23 Nis 2029 (23,7–27,6 ay)** | **15 May – 14 Ağu 2028 (16,3–19,3 ay)** | **13 Mar – 29 May 2028 (14,3–16,8 ay)** |
| Kapalı beta, AI aracı çarpanı 1,25 | 17,0–19,5 ay | 11,7–13,1 ay | 10,1–11,5 ay |
| Kapsam farkı | Must + PWA; AI ve mobil açık betadan sonra | Must + web Should; AI F1 ve mobil kapalı beta sırasında | Must + web Should + AI F1; mobil kapalı beta sırasında |
| Mobil uygulama | ≈ 2029 ortası | Temmuz – Eylül 2028 | Mart – Mayıs 2028 |
| Kişi-ay, kapalı betaya (toplam / geliştirici) | 31–35 / 21–24 | 36–41 / 27–31 | 54–62 / 33–38 |
| Kişi-ay, açık betaya (toplam / geliştirici) | 36–41 / 24–28 | 43–50 / 32–38 | 66–78 / 40–48 |
| İletişim kanalı | 3 (3 kişi) | 6 (4 kişi) | 10 (5 kişi) |
| Bus factor | 1 | 2 (kısmi) | 2–3 |
| İlk tam yaz sezonu (açık beta ile) | 2029 | 2028 | 2028 |
| Ana takvim riski | Tek kişi, uzun ufuk, iki sezon kaybı | Geliştirici-2 alımı, Geliştirici-1 yükü | 4 alım, koordinasyon, nakit yakımı |

**`51-financials.md` için FTE takvimi (V).** Bitiş "sürekli" ise rol açık betadan sonra da devam eder.

| Senaryo | Rol | FTE | Başlangıç | Kapalı betaya kişi-ay (P50–P85) |
| --- | --- | --- | --- | --- |
| A | Geliştirici | 1,0 | 4 Oca 2027 | 20,9–24,4 |
| A | Veri editörü | 0,5 | KB − 26 hafta | 3,0 |
| A | Ürün sahibi | 0,25 | 14 Ara 2026* | 5,2–6,1 |
| A | Tasarımcı | ≈ 35 gün | Oca 2027 | 1,8 |
| B | Geliştirici-1 | 1,0 | 4 Oca 2027 | 14,0–16,1 |
| B | Geliştirici-2 | 1,0 | 1 Şub 2027 | 13,1–15,2 |
| B | Veri editörü | 0,5 | KB − 26 hafta | 3,0 |
| B | Ürün sahibi | 0,25 | 14 Ara 2026* | 3,5–4,0 |
| B | Tasarımcı | ≈ 50 gün | Oca 2027 | 2,6 |
| C | Geliştirici-1 | 1,0 | 4 Oca 2027 | 12,0–13,6 |
| C | Geliştirici-2 | 1,0 | 1 Şub 2027 | 11,0–12,6 |
| C | Geliştirici-3 | 1,0 | 1 Mar 2027 | 10,1–11,7 |
| C | Ürün/tasarım | 1,0 | 1 Şub 2027 | 11,0–12,6 |
| C | Operasyon | 1,0 | 1 Mar 2027 | 10,1–11,7 |

\* Ürün sahibi kişi-ayı T0'dan sayıldı; 14 Aralık 2026 – 3 Ocak 2027 arası (≈ 0,2 kişi-ay) dahil değil.

### Öneri
- `51-financials.md`, kapalı beta ve açık beta tarihleri için **P50'yi temel**, **P85'i ihtiyatlı senaryo** olarak kullansın. Gelir başlangıcı (affiliate) açık betaya bağlanmalı. Kapalı betadaki affiliate tıklamaları hacim olarak önemsiz sayılmalı (V).
- Senaryo seçimi bir karar kaydıyla (ADR veya ürün kararı) yazılsın. Seçimden sonra §2'deki kalibrasyon protokolü uygulansın.

### Açık soru
- Kişi-ay hesabında kurucu maaşı sayılacak mı? Bu, `51-financials.md`'nin kararıdır; 50 yalnız FTE ve süre verir.
- B ile C arasında bir "B+" seçeneği (2 geliştirici + tam zamanlı ürün/tasarım) değerlendirilsin mi? Tasarım darboğazını çözer, takvimi ≈ 0,5–1 ay kısaltabilir (V, hesaplanmadı).

---

## 9. Kilometre taşları ve yayın kapıları

### Doğrulanmış
- PRD §14'teki aşamalar:
  - **Aşama 0 (iç alfa)** girişi: staging'de uçtan uca akış ve P0 kontrollerin en az yarısının "Geçti" olması. Çıkışı: kritik hata olmaması ve 3 gerçek grup planının karara bağlanması.
  - **Aşama 1 (kapalı beta):** altı kapının hepsi. Çıkışı: 4 hafta boyunca North Star'ın haftalık artması ve koruma metriklerinin temiz kalması.
  - **Aşama 2 (açık beta):** kapalı beta çıkışı ve hukuki değerlendirme.
  - Kaynak: [30-prd.md](30-prd.md) §14.
- **North Star:** kilitli kararı ve en az 3 "Geliyorum" yanıtı olan grup planlarının haftalık sayısı ([30-prd.md](30-prd.md) §13).
- **Koruma metrikleri** ([30-prd.md](30-prd.md) §13):
  - yayında belgesiz konaklama 0,
  - kaldırma SLA ihlali 0,
  - tazelik ≥ %95,
  - AI anlatımı ret oranı ≤ %5,
  - P0 olayı 0.
- **AI için sert CI kapıları** ([42-ai-architecture.md](42-ai-architecture.md) §12):
  - kişisel veri sızıntısı 0,
  - desteksiz kabul 0,
  - mutasyon yakalama %100,
  - yasaklı kelime 0,
  - sert kısıt kaçırma ≤ %1.
- Yedekleme hedefi RPO 15 dakika, RTO 4 saattir ([30-prd.md](30-prd.md) NFR-03).
- PRD, veri kapısı eşiklerinin gerekçesini 50'ye bırakmıştır (§14 kapı 3).
- İğneada örnekleminde 22 konaklama bulundu; bunların belge durumu tek tek doğrulanmadı ([11-turkey-supply.md](11-turkey-supply.md) Özet).

### Varsayım
**Veri eşiklerinin gerekçesi (V):**
- **≥ 25 konaklama.** Tipik bir grup sorgusu (6–12 kişi, tarih, bütçe, evcil hayvan) sert filtrelerle adayların yaklaşık %40–60'ını eler. 25 tesisten 10–15 aday kalır. Sezon ve kapasiteden sonra 6–10 aday, 3 plan ve gevşetme önerisi için yeterlidir. Boş sonuç hedefi ≤ %10'dur ([30-prd.md](30-prd.md) §13). Bu derinlik olmadan tutmaz.
- **≥ 5 aktivite.** Her plan türüne (su, yürüyüş, macera, aile) en az bir seçenek düşer.
- **≥ 10 yeme-içme.** Üç planın her birine 1–2 yer ve iki bütçe seviyesi sağlar.
- **İğneada riski.** Örneklemdeki 22 konaklamanın tamamı belgeli olsa bile eşiğin altında kalır. Evren sayımı (N1.1) bu yüzden go/no-go adımıdır (§11).

**İç kilometre taşları.** Tarihler senaryoya göre §5–§7'dedir.

| Taş | Ad | Ölçülebilir çıkış ölçütü |
| --- | --- | --- |
| M0 | Kod öncesi hazırlık | Kod onayı verildi; marka ve alan adı seçildi; avukat görevlendirildi; evren sayımı başladı; S-14 ve S-15 onaylandı |
| M1 | Yürüyen iskelet | CI aşama 1–15 yeşil; rota ↔ spec sözleşme testi çalışıyor; bir uç nokta uçtan uca (DB → API → web) |
| M2 | staging canlı | staging otomatik dağıtılıyor; e-posta OTP girişi staging'de çalışıyor; `redteam headers` taban çizgisi kaydedildi (yalnız kendi staging'imiz) |
| M3 | Radar staging'de | 20 sorguluk test setinde p95 süre NFR-01 bütçesi içinde; boş sonuç oranı ölçülüyor |
| M4 | Veri girişi açık | admin-web zero-trust arkasında; dört göz doğrulaması ve fotoğraf karantinası çalışıyor; ilk 5 tesis girildi |
| M5 | Grup planı uçtan uca | Davet → misafir katılımı → tarih ve plan oylaması → karar kilidi → maliyet; staging'de E2E yeşil |
| M6 | Aşama 0 girişi | Must'lar tamam; ≥ 34/68 P0 "Geçti" (kanıtlı); haftalık backup-verify çalışıyor |
| M7 | Aşama 1 girişi | Aşağıdaki kapı tablosunun hepsi |
| M8 | Aşama 2 girişi | Kapalı beta çıkış ölçütleri + E13 işleri |

**Yayın kapıları (ölçülebilir ölçütler, V):**

| Kategori | Aşama 0 — iç alfa girişi | Aşama 1 — kapalı beta girişi | Aşama 2 — açık beta girişi |
| --- | --- | --- | --- |
| **P0 güvenlik** | ≥ 34/68 "Geçti"; AUT, SES, AZ ailelerinde "Kaldı" yok | `redteam report`: 64 "Geçti" + 4 gerekçeli "Uygulanmaz" = 68/68; "Kaldı" 0; dış sızma testinin kritik ve yüksek bulguları kapalı; SBOM imzalı | P1 dalgası: VDP-01 (security.txt ve bildirim süreci), LOG-03/04/05, DAT-01/03/05 "Geçti"; ilk üç aylık RTO tatbikatı yapıldı |
| **Hukuk** | Aydınlatma metni taslağı; test kullanıcılarına bilgi | 17 soruya yazılı avukat görüşü; S-02 kararı; aydınlatma, çerez politikası, kullanım koşulları, plan beyanı (İL-04) yayında; VERBİS değerlendirmesi yazılı; KEP ve künye canlı **[HUKUK-UZMAN]** | `noindex` kalkışı ve herkese açık sayfalar için hukuki değerlendirme (N2.7) **[HUKUK-UZMAN]** |
| **Veri** | Bir bölgede ≥ 10 gerçek konaklama | Açılan her bölgede ≥ 25 konaklama (belge no dört gözle doğrulanmış, fiyat ≤ 45 gün), ≥ 5 aktivite, ≥ 10 yeme-içme; yayında belgesiz konaklama 0; 50 sorguluk sette boş sonuç ≤ %10 | Tazelik ≥ %95, art arda 4 hafta |
| **Operasyon** | staging E2E yeşil; alarm yönlendirmesi test edildi | Kaldırma tatbikatı ≤ 24 saat (hedef 1 saat), süre kayıtlı; geri yükleme tatbikatı RTO ≤ 4 saat ve RPO ≤ 15 dakika ölçüldü; destek kanalı açık | Bölge başına veri operasyonu ≤ 0,5 kişi, 4 hafta boyunca; büyüme aşaması B kararı verildi ([40-architecture.md](40-architecture.md) §9.4) |
| **Lisans** | — | Open-Meteo ticari plan aktif; ODbL ve Open-Meteo atıfları görünür; Viator hesabı (OUT-01 varsa) | Herkese açık sayfalarda atıflar denetlendi |
| **AI** | Kapalı | Açılacaksa: S-03 uygulandı; CI eval sert kapıları geçti; DVT-19 bütçe testi geçti | AI ret oranı ≤ %5, art arda 4 hafta |
| **North Star ölçümü** | Karar ve RSVP olayları üretiliyor; pano taslağı | J-26 kapandı; sunucu sayacı DB sorgusuyla örneklemli mutabık; haftalık pano North Star, 11 metrik ve 5 koruma metriğini gösteriyor | 4 haftalık hareketli ortalama art arda 4 hafta artıyor; son 2 haftada haftada ≥ 5 karar (V); koruma metrikleri temiz |

### Öneri
- Kapı değerlendirmesi bir toplantı değil, **kanıt paketi** olsun:
  - `redteam report` çıktısı,
  - avukat görüşü,
  - veri tazelik raporu (ADM-04),
  - tatbikat kayıtları,
  - lisans ekran görüntüleri.

  Paketi ürün sahibi ve teknik lider birlikte imzalasın.
- Veri kapısı **açılan bölge için** aransın. İkinci bölge, kendi veri kapısını geçince bayrakla açılsın (ADM-09).
- Aşama 0 girişinde AUT, SES ve AZ ailelerinde "Kaldı" olmaması, PRD'nin "yarısı Geçti" ölçütüne bu dokümanın eklediği bir sıkılaştırmadır. Gerçek kişiler (tanıdıklar) iç alfada veri girer.

### Açık soru
- "4 hafta boyunca North Star haftalık artıyor" ölçütü, haftada birkaç kararla gürültülüdür ve sezondan etkilenir. Hareketli ortalama ve taban (≥ 5/hafta) önerisi PRD'ye işlensin mi? (§10, §11)
- Veri eşikleri bölgeye göre farklılaşsın mı? Örneğin evren sayımı yetersiz çıkarsa İğneada için ≥ 15 konaklama.

---

## 10. Kapalı beta planı

### Doğrulanmış
- Kapalı betaya davet kodlu kullanıcılar ve onların grup misafirleri katılır ([30-prd.md](30-prd.md) §14 Aşama 1). Davet kodu ve bekleme listesi ACC-03 ile, kod üretimi ADM-09 ile yapılır.
- Analitik rızaya bağlıdır; sunucu sayaçları ayrıca tutulur ([30-prd.md](30-prd.md) PLT-01).
- North Star sayımının ayrıntısı açıktır ([31-group-trip-journey.md](31-group-trip-journey.md) §19 J-26).
- PRD §13 hedefleri:
  - arama → detay ≥ %40
  - boş sonuç ≤ %10
  - detay → grup ≥ %10
  - davet → katılım ≥ %50
  - oy kullanma ≥ %70
  - karara medyan süre ≤ 5 gün
  - karar başına yeni katılımcı ≥ 4
  - misafir → hesap (60 gün) ≥ %15
  - defter kullanımı ≥ %40
  - karar başına dış tıklama ≥ 2
  - organizatörün 60 gün içinde ikinci planı ≥ %25

### Varsayım
**Davet dalgaları (V).** Ortalama grup büyüklüğü 6–8 kişi varsayıldı; [31-group-trip-journey.md](31-group-trip-journey.md) senaryosu 12 kişiliktir.

| Dalga | Zaman | Yeni organizatör | Kümülatif kişi (misafir dahil) | Kaynak | Bölge |
| --- | --- | --- | --- | --- | --- |
| 0 | Aşama 0, 4–6 hafta | 5–10 | 10–20 | Ekip ve tanıdıklar | İlk açılan bölge |
| 1 | Kapalı beta hafta 1–2 | 10 | 50–80 | Görüşmeye katılanlar (S-13), iç alfa | Açılan bölge(ler) |
| 2 | Hafta 3–6 | +20 | 150–250 | Bekleme listesi, outdoor kulüpleri, şirket grupları | Aynı |
| 3 | Hafta 7–12 | +30 | 300–500 | Bekleme listesi | İğneada eklenebilir (§11) |

- **Hedef (V):** ≈ 60 organizatör ve 300–500 kişi.
- **North Star hipotezi** (hedef değil): 4. haftada haftada ≥ 3 karar, 10. haftada haftada ≥ 8 karar.
- **Süre:** P50 10 hafta, P85 14 hafta (§2).

### Öneri
**Geri bildirim döngüsü (haftalık):**

| Gün | İş |
| --- | --- |
| Pazartesi | Metrik incelemesi (30 dk): North Star, 11 metrik, 5 koruma metriği, veri tazeliği |
| Çarşamba | 3–5 organizatörle 30'ar dakikalık görüşme. Ürün sahibi yapar; notlar tek bir sentez dosyasında toplanır. |
| Cuma | Triyaj: uygulama içi geri bildirim, "Bu bilgi yanlış" (PLC-04), destek e-postası ve WhatsApp hattı. Etiketler: hata / veri / özellik. |

- Kritik hata 48 saatte düzeltilir (V). Sürüm 2 haftada bir çıkar; acil düzeltme her zaman yapılabilir.
- Bildiren kişiye "düzeltildi" bildirimi gider.
- Skor ağırlıkları (S-08) ilk kez 6. haftada, en az 4 haftalık veriyle ayarlanır. Değişiklik ADR'ye yazılır.

**Ölçüm planı:**
- **North Star**, sunucu tarafında işlem verisinden toplu sayılır. Rızaya bağlı değildir.
- **Huni metrikleri** rızaya bağlı analitikten gelir. Örneklem yanlıdır; panoda rıza oranı da gösterilir.
- **Kapalı betadan önce** olay sözlüğü testi yapılır ([30-prd.md](30-prd.md) §13). Sunucu sayacı DB sorgusuyla haftalık mutabık tutulur.
- **Dalga kontrolü:** Her dalga, önceki dalganın koruma metrikleri temizse açılır. Kaldırma SLA ihlali ya da P0 olayı olursa yeni dalga durur.

**Çıkış ölçütleri** §9'daki "Aşama 2 girişi" sütunudur. Ayrıca E13 işleri tamamlanmış olmalı.

### Açık soru
- Misafirler "kullanıcı sayısı" hedefine dahil mi? Hesapsız misafir sayımı KVKK açısından S-05'e bağlı **[HUKUK-UZMAN]**.
- Kapalı betada anonim Radar açık mı kalacak (S-01)? Açık kalırsa davet dışı trafik ölçümü ayrıştırılmalı.
- Rıza oranı düşük çıkarsa huni metrikleri karar için yeterli olur mu?

---

## 11. Sezon etkisi ve lansman zamanlaması

### Doğrulanmış
**MGM uzun yıllar aylık ortalamaları** (W4: Kırklareli 1959–2025; W5: Sakarya 1951–2025).

İstasyon notu: Kırklareli istasyonu il merkezidir, İğneada kıyısı değildir. Sakarya istasyonu Sapanca ve Kartepe değildir. Bu yüzden tablo bölge iklimine yalnız yaklaşık bir göstergedir.

| Ay | Kırklareli sıcaklık °C | Kırklareli yağışlı gün | Kırklareli yağış mm | Sakarya sıcaklık °C | Sakarya yağışlı gün | Sakarya yağış mm |
| --- | --- | --- | --- | --- | --- | --- |
| Ocak | 3,0 | 11,00 | 64,4 | 6,3 | 15,40 | 93,4 |
| Nisan | 12,0 | 10,33 | 45,4 | — | — | — |
| Mayıs | 17,1 | 9,96 | 49,6 | 17,4 | 10,14 | 53,4 |
| Haziran | 21,5 | 8,46 | 51,3 | 21,5 | 8,54 | 73,9 |
| Temmuz | 23,9 | 4,67 | 27,0 | 23,6 | 5,74 | 50,1 |
| Ağustos | 23,7 | 3,60 | 21,4 | 23,5 | 5,72 | 48,1 |
| Eylül | 19,4 | 4,81 | 32,7 | 19,9 | 7,47 | 51,5 |
| Ekim | 14,1 | 7,00 | 51,5 | 15,6 | 10,92 | 79,2 |
| Aralık | 5,2 | 11,24 | 70,4 | 8,4 | 15,51 | 106,0 |

"—": Bu turda kaydedilmedi.

**Diğer doğrulanmış bilgiler:**
- 2027 Kurban Bayramı 16–19 Mayıs'tır; arefe 15 Mayıs Cumartesi. Bu, Cumartesi'den Çarşamba'ya uzun bir hafta sonu demektir (W2). Perşembe–Cuma için idari izin kararı bu turda **doğrulanamadı**.
- Kartepe kayak sezonu için kaynaklar çelişiyor: Go Türkiye Aralık sonu – Şubat sonu diyor, belediye kasım ortası – nisan sonu kar diyor ([11-turkey-supply.md](11-turkey-supply.md) §1.1).
- İğneada'da bazı tesisler yalnız yazın açıktır; bazıları kışın da açıktır ([11-turkey-supply.md](11-turkey-supply.md) §1.2, §2.5).
- İğneada'daki 15 Nisan – 30 Haziran kano yasağı doğrulanamadı.

### Varsayım
- İğneada talebi yaz ağırlıklıdır (Haziran–Eylül). Sapanca–Kartepe dört mevsim çalışır ve iki tepelidir: yaz, ayrıca kış (şömine/jakuzi bungalov ve kayak) ([11-turkey-supply.md](11-turkey-supply.md) §1).
- Tablo bunu destekliyor: Temmuz–Eylül en az yağışlı aylar, Aralık–Ocak en yağışlı aylar.
- Kışın İğneada'da fiyat teyidi zordur: tesisler kapalıdır, yaz fiyatı belli değildir, telefona dönüş azdır. Bu, 45 günlük tazelik penceresini riskli kılar.
- Grup kararı genellikle hedef hafta sonundan 2–4 hafta önce verilir. Bu yüzden bir dalga, uzun hafta sonundan 3–4 hafta önce açılmalıdır.

### Öneri
**Senaryoya göre lansman zamanlaması:**

| Senaryo | Kapalı beta | Bölge sırası | Açık beta | Gerekçe |
| --- | --- | --- | --- | --- |
| A | Ekim 2028 – Ocak 2029 | Önce Sapanca–Kartepe; İğneada Nisan–Mayıs 2029 | Hazır olsa bile **Mart 2029'dan önce değil** | Kış açık betası zayıf sinyal verir; aradaki süre mobil ve AI işine kullanılır |
| B | Mart – Mayıs 2028 | İki bölge; İğneada fiyat teyidi zorsa 3. dalgada (Nisan 2028) | Mayıs – Ağustos 2028 | Açık beta yaz zirvesine denk gelir; en iyi uyum |
| C | Ocak – Şubat 2028 | Önce Sapanca–Kartepe (kış ürünü); İğneada Nisan 2028 | Mart – Mayıs 2028 | Açık beta, 2028 Kurban Bayramı ve yaz öncesi |

- **2027 yazı ürünsüz geçer** (her senaryoda). Bu yaz şunlar için kullanılsın:
  - İğneada'da tesisler açıkken evren, belge ve fotoğraf lisansı toplanır. Fiyatlar kapıdan önce yeniden teyit edilir.
  - İsteğe bağlı concierge pilotu yapılır (§5) **[HUKUK-UZMAN]**.
- **Bayram haftalarında sürüm çıkılmasın.** Uzun hafta sonlarından 3–4 hafta önce bir davet dalgası açılsın.
- **İğneada için go/no-go:** Evren sayımı (26 Şubat 2027'ye kadar) belgeli aday sayısını gösterir. 35'ten azsa (V) İğneada pilotu ya ≥ 15 eşiğiyle sürer ya da yedek bölgeyle (Şile–Ağva, [11-turkey-supply.md](11-turkey-supply.md) §6) değiştirilir.

### Açık soru
- 2028 Ramazan ve Kurban Bayramı tarihleri doğrulanmadı. C ve B'nin açık beta zamanlaması bu tarihlere göre ince ayar ister.
- North Star'ın sezon etkisi: Bahar dalgaları doğal olarak yükselir, sonbahar dalgaları düşer. Çıkış ölçütü aynı sezonun tabanıyla mı karşılaştırılsın?
- İğneada'daki kano yasağı ve milli park kuralları aktivite verisini sezonluk kısıtlar mı? Doğrulanamadı.

---

## 12. MVP sonrası yol haritası ve tetikleyiciler

### Doğrulanmış
- **PRD'nin Won't listesi** ([30-prd.md](30-prd.md) §3):
  - ödeme,
  - platform içi rezervasyon,
  - paket,
  - herkese açık yorum,
  - yol arkadaşı eşleştirme,
  - fiyat karşılaştırma,
  - public API.
- **Operatör paneli** "W (faz 2)" olarak işaretli.
- **İL-12:** Sistem dışarıya kapalıdır: public API yok, üretimde Swagger yok ([30-prd.md](30-prd.md) İL-12).
- **AI yol haritası:** F0 lansmanda kapalı, F1 kapalı beta, F2 kalite, F3 grup asistanı, F4 MCP/dış kanal. F4, İL-12 ile çelişir; kullanıcı kararı gerekir ([42-ai-architecture.md](42-ai-architecture.md) §16).
- **Büyüme aşamaları** ([40-architecture.md](40-architecture.md) §9.4):
  - **B:** NFR-02'nin %50'sine ulaşılınca ya da ekip ≥ 3 olunca.
  - **C:** Saniyede 20 aramanın üstünde Kubernetes.
  - **D:** Servis ayrıştırma.
  - **E:** Çok bölge.
- **Booking Demand API** Managed Affiliate Partner olmayı ve sözleşmeyi gerektirir. **trivago'nun direct API'si** yalnız davetle verilir ([CLAUDE.md](../CLAUDE.md) doğrulanmış bulgular; [10-api-feasibility.md](10-api-feasibility.md) A bölümü).
- **3. bölge adayları:** Şile–Ağva (≈ 1,5 saat), Abant, Polonezköy, Kazdağları ([11-turkey-supply.md](11-turkey-supply.md) §6).

### Varsayım
Bütün eşikler **V**. Her satır ayrı bir karar kaydı (ADR veya ürün kararı) gerektirir.

| İş | Model | Tetikleyici (ölçülebilir) | Ön koşul | En erken |
| --- | --- | --- | --- | --- |
| **3. bölge** (öneri Şile–Ağva; yedek Abant) | Mevcut model | İki bölgede tazelik ≥ %95, art arda 8 hafta · bölge başına veri operasyonu ≤ 0,5 kişi · boş sonuç ≤ %10 · Radar aramalarının ≥ %20'si kapsam dışı ya da 3'ten az plan döndürüyor | Evren sayımı; N1 süreci (≈ 24 kişi-gün) | Açık beta + 1 çeyrek |
| **Platform içi rezervasyon** | **Ayrı model** (affiliate yönlendirmeden ayrı; envanter tutma, idempotency, iade) | Karar başına dış tıklama ≥ 2, art arda 8 hafta · ≥ 10 tesisten yazılı doğrudan rezervasyon talebi · ekip ≥ 3 geliştirici | A grubu acenta belgesi ya da belgeli acentayla iş birliği ([12-legal.md](12-legal.md) §3); 6563 aracı yükümlülükleri (§2); mesafeli satış (§6); paket tur (§5); lisanslı ödeme kuruluşu (§7) **[HUKUK-UZMAN]**; ödeme ile ilgili güvenlik kontrolleri | Açık beta + 2 çeyrek |
| **Fiyat karşılaştırma** | Affiliate (yönlendirme) | ≥ 2 resmî canlı fiyat kaynağıyla sözleşme · affiliate otel kartlarının dış tıklamalardaki payı ≥ %30 · scraping yok | Booking Demand API için Managed Affiliate Partner statüsü ya da eşdeğeri | Trafik kanıtından sonra |
| **MCP / AI asistan kanalı (F4)** | AI kanalı | F1/F2 sert eval kapıları art arda 8 hafta yeşil · AI ret oranı ≤ %5 · karar başına AI maliyeti bütçede (DVT-19) | Kullanıcının İL-12 istisna kararı; KVKK aktarım çözümü **[HUKUK-UZMAN]**; AI ailesi P0 kontrolleri | Açık betadan sonra |
| **Operatör paneli** | Mevcut model + tesis hesabı | Yayındaki tesislerin ≥ %30'u kendi güncellemesini istiyor ya da veri operasyonu bölge başına 0,5 kişiyi aşıyor | Tesis hesabının aracı hizmet sağlayıcı statüsüne etkisi (6563) **[HUKUK-UZMAN]**; kiracı izolasyonu (AZ), tesis kimliği (AUT) | Açık beta + 2 çeyrek |
| **Partner API** | Dış API | Somut kullanım senaryosu olan ≥ 3 yazılı partner talebi | İL-12 istisna kararı; ODbL türev veritabanı sorusu ([40-architecture.md](40-architecture.md) §20.2) **[HUKUK-UZMAN]**; API ailesi kontrolleri | Operatör panelinden sonra |
| **Mobil (A)** | — | Açık beta yapıldı | Mağaza hesapları (W6, W8); MASVS | Açık beta + ≈ 6 ay |
| **AI F1 (A)** | — | Açık beta yapıldı; S-03 kapandı | Eval setleri | Açık beta + ≈ 2 ay |
| **Büyüme aşaması B** | Altyapı | NFR-02'nin %50'si ya da ekip ≥ 3 | [40-architecture.md](40-architecture.md) §9.4 | Açık beta girişinde karar |

### Öneri
- Tetikleyici metrikler §10'daki haftalık panoya baştan konsun. Böylece MVP sonrası kararlar veriyle verilir.
- Platform içi rezervasyon **ayrı bir ürün projesi** olarak ele alınsın: ayrı PRD, ayrı veri modeli, ayrı hukuki görüş. Affiliate gelirine dayalı finansal modelle karıştırılmasın.
- Won't listesindeki diğer maddeler (yol arkadaşı eşleştirme, herkese açık yorum, dinamik paket) için bu dokümanda tetikleyici yok. Bunlar PRD değişikliği gerektirir.

### Açık soru
- İL-12 (dışarıya kapalı) kalıcı bir ilke mi, MVP kısıtı mı? MCP kanalı ve partner API buna bağlı.
- 3. bölge, operatör paneli olmadan sürdürülebilir mi? Bölge başına sürekli tazelik yükü haftada ≈ 1 gün (V).

---

## 13. Ritüeller ve yönetişim

### Doğrulanmış
- ADR kaydı [40-architecture.md](40-architecture.md) §19'da başladı (ADR-001…021).
- **red-team aracı** şu alt komutları sunar: `validate`, `controls`, `report`, `headers`, `prioritize`, `lab`.
  - `report`, P0 yayın kapısını hesaplar.
  - `prioritize`, CVE'leri CISA KEV → EPSS → CVSS sırasıyla dizer.
  - `headers` yalnız yetkili hedefte çalıştırılır (red-team deposu, `docs/03-test-kurallari.md`).
- PRD §16, açık soruların (S-01…S-15) sahip ve son tarih atamasını 50'ye bıraktı. S-15, PRD'ye 11.12.2026'da eklendi ([30-prd.md](30-prd.md) §16).

### Varsayım
**Ritimler (V):**

| Ritüel | Sıklık | Süre | Katılım | Çıktı |
| --- | --- | --- | --- | --- |
| Sprint planlama | 2 haftada bir, Pazartesi | A 1 saat · B/C 2 saat | Geliştiriciler + ürün | Sprint hedefi, ideal gün taahhüdü |
| Sprint gözden geçirme + demo | 2 haftada bir, Cuma | 1 saat | Tüm ekip | Kabul edilen işler, hız kaydı |
| Retro | 2 haftada bir | 30 dk | Tüm ekip | En çok 2 aksiyon |
| Haftalık metrik incelemesi | Her Pazartesi | 30 dk | Ürün + teknik lider | Alfa öncesi: hız, tampon tüketimi, P0 durum sayıları, açık soruların yaşı. Alfadan sonra: §10 panosu |
| ADR | Gerektikçe | — | Teknik lider | ADR-022'den devam |
| Açık soru gözden geçirme | 2 haftada bir (sprint planlamada) | 15 dk | Ürün sahibi | Süresi geçen sorular kırmızı |

**Bekleyen ADR'ler (V):**
- ADR-022: senaryo seçimi
- ADR-023: gözlemlenebilirlik arka ucu ([40-architecture.md](40-architecture.md) §20.2)
- ADR-024: e-posta sağlayıcı
- ADR-025: bölge bazlı veri kapısı
- A seçilirse: ADR-026 admin çatısı ve ADR-027 PWA

### Öneri
**Güvenlik gözden geçirme takvimi.** Durum dili: Doğrulanacak / Geçti / Kaldı / Uygulanmaz / Risk kabul edildi / Engellendi. Kanıtsız "Geçti" yoktur.

| Olay | Ne zaman | Çıktı |
| --- | --- | --- |
| P0 kontrol listesi | Her sprint sonu | Dokunulan ailelerin P0 durumu güncellenir; "Geçti" yalnız kanıtla |
| Bağımlılık ve CVE triyajı | Ayda bir; kritik uyarıda hemen | `redteam prioritize` sırası; KEV'deki her CVE aynı sprintte |
| Tehdit modeli gözden geçirme | M2, M5, M6 | [40-architecture.md](40-architecture.md) §15 güncel |
| Başlık taban çizgisi | M2'den sonra her staging sürümünde | `redteam headers` (yalnız kendi staging'imiz) ile değişiklik tespiti |
| P0 ara kapı | M6 | ≥ 34/68 "Geçti"; `redteam report` |
| Red-team tatbikatı + dış sızma testi | İç alfa sırasında (≈ 2 hafta) | Bulgular `templates/bulgu.md` alanlarıyla; tatbikat şablonu `docs/06-red-team-tatbikat-plani.md` |
| P0 yayın kapısı | Kapalı beta kapısı | 68/68; `redteam report` |
| Mobil MASVS | Mağaza gönderiminden önce (B, C; A'da Faz 2) | `docs/07-mobil-masvs.md` kontrol listesi |
| RTO tatbikatı | Üç ayda bir; ilki kapalı beta kapısından önce | Ölçülen RTO ve RPO |
| Erişim gözden geçirme | Üç ayda bir | Admin rolleri, ikinci admin onay kayıtları (AZ-05) |
| P1 dalgası + VDP-01 | Açık betadan önce | security.txt, bildirim süreci (`docs/04-zafiyet-bildirim-sureci.md`) |

**Açık sorular: sahip ve son tarih.** Son tarih, senaryolar arasında en erken ihtiyaca (genelde C) göre seçildi. Erken kapatmak ucuzdur.

| ID | Konu | Sahip | Son tarih | Bloke ettiği |
| --- | --- | --- | --- | --- |
| S-01 | "Dışarıya kapalı" yorumu; kapalı betada anonim Radar | Kullanıcı | 29 Ocak 2027 | RAD-A, ACC-03, NFR-05 |
| S-02 | Affiliate otel kartında belge no **[HUKUK-UZMAN]** | Avukat (takip: ürün sahibi) | 31 Mart 2027 | CAT-01, OUT-02, Kapı 2 |
| S-03 | LLM'e aktarım için KVKK çözümü **[HUKUK-UZMAN]** | Avukat + teknik lider | Görüş 31 Mart 2027 · uygulama: C 31 Ağustos 2027, B 29 Şubat 2028, A açık betadan sonra | AI F1, Kapı 6 |
| S-04 | IBAN paylaşımı ve 6493 **[HUKUK-UZMAN]** | Avukat | 31 Mart 2027 | LED-04 (bayrak kapalı başlar) |
| S-05 | Misafir verisinin hukuki sebebi ve saklama süresi **[HUKUK-UZMAN]** | Avukat | 31 Mart 2027 | GRP-03, NFR-10 |
| S-06 | KTB belge sorgusunda otomatik sorgu **[HUKUK-UZMAN]** | Avukat + operasyon | 31 Mart 2027 (varsayılan: elle) | ADM-02 ölçeği |
| S-07 | 7464 izin belgesinin gösterimi **[HUKUK-UZMAN]** | Avukat | 31 Mart 2027 | PLC-01, CAT-01 |
| S-08 | Skor ağırlıkları | Ürün sahibi | İlk değerler 30 Nisan 2027 · beta ayarı kapalı beta 6. hafta | RAD-B, RAD-08 |
| S-09 | OSRM mi Valhalla mı | — | **Kapandı:** Valhalla ([40-architecture.md](40-architecture.md) ADR-009) | — |
| S-10 | Barındırma ve veri yerleşimi; PG + PostGIS yazılı teyidi | Teknik lider + avukat | 26 Şubat 2027 | P-03 |
| S-11 | Apple ile giriş zorunluluğu | Ürün sahibi | 30 Kasım 2027 (C'de mobil Aralık'ta başlar) | ACC-02, MOB-5 |
| S-12 | Üye sınırı 30 mu, 50 mi | Ürün sahibi (görüşmelere göre) | 26 Şubat 2027 | GRP-02, GRP-05 |
| S-13 | Persona ve metriklerin 8–12 görüşmeyle doğrulanması | Ürün sahibi | 26 Şubat 2027 | Tüm PRD |
| S-14 | Yolculuk dokümanından gelen düzeltmelerin onayı | Ürün sahibi | 15 Ocak 2027 | GRP, LED, RAD |
| S-15 | AI mimarisinden gelen sapmaların onayı | Ürün sahibi | 15 Ocak 2027 | AI-01, AI-02, NFR-01 |

**Açık J-xx soruları** ([31-group-trip-journey.md](31-group-trip-journey.md) §19):

| ID | Konu | Sahip | Son tarih | Bloke ettiği |
| --- | --- | --- | --- | --- |
| J-07 | Evcil hayvan ücret temeli ve boy/kilo eşlemesi | Ürün + veri operasyonu | 26 Şubat 2027 | ADM-01 formu, N1.3 görüşme formu |
| J-08 | Plan oylamasında eşitlik kuralı | Ürün sahibi | 30 Haziran 2027 | GRP-07 |
| J-13 | Kısmi tahmin ufku | Ürün + teknik lider | 30 Nisan 2027 | WX-01 |
| J-26 | North Star sayım kuralları | Ürün sahibi | 30 Haziran 2027 (en geç M6) | PLT-01, Kapı ölçümü |
| J-28 | Tek kişi başı toplam ile İL-04 çelişkisi **[HUKUK-UZMAN]** | Avukat (soru 3) | 31 Mart 2027 | GRP-09, PLC-05 |
| J-33 | Kuş uçuşu katsayısı | Teknik lider | 30 Nisan 2027 | GEO-02 |
| J-36 | `Trip.bookingStatus` alanı | Ürün + teknik lider | 31 Mart 2027 | GRP-C, [41-data-model.md](41-data-model.md) |
| J-04, J-05, J-09, J-11, J-12, J-18, J-19, J-21, J-25, J-29, J-34, J-35 (kısmen kapalı) | Kalan alt sorular | Ürün sahibi | Toplu gözden geçirme 26 Şubat 2027; her biri ilgili epik başlamadan | İlgili epik |

### Açık soru
- Kurucu hem ürün sahibi hem Geliştirici-1 ise (A, B) kararlar sprint akışında gecikebilir. Ürün kararları için haftalık sabit bir zaman ayrılsın mı?
- ADR'ler [40-architecture.md](40-architecture.md) §19'da mı tutulsun, yoksa ayrı bir `docs/adr/` dizininde mi? 40'ın yapısını değiştirmek ortak bir karardır.

---

## 14. Takvim riskleri ve tampon stratejisi

### Doğrulanmış
- [52-risks.md](52-risks.md) genel risk kaydıdır. Takvimle ilgili maddeleri:
  - TEK-05: Mimari 1 geliştirici için ağır.
  - EKP-01: Bus factor.
  - EKP-02: Kurucunun tükenmesi.
  - ARZ-01: Yayın kapısına yetecek belgeli tesis yok.
  - HUK-05: Hazır plan paket tur sayılabilir.
- [52-risks.md](52-risks.md)'nin risk ufku "kapalı beta sonu ve açık beta kararı V: Haziran 2028" varsayımıyla yazıldı. Bu, B'nin P50'siyle uyumludur. A ile uyumlu değildir.
- Barındırma adayları sırasıyla Huawei TR-İstanbul, Bulutistan ve AWS İstanbul Local Zone'dur ([40-architecture.md](40-architecture.md) ADR-013).

### Varsayım
**Takvim riskleri (V).** Yalnız takvim etkisi yazıldı; olasılık ve etki puanları [52-risks.md](52-risks.md)'dedir.

| ID | Risk | Erken uyarı | Takvim etkisi | Yanıt | 52 bağı |
| --- | --- | --- | --- | --- | --- |
| TR-01 | Ölçülen hız varsayımın altında | S3/S6 sonunda hız < plan × 0,85 | Oransal kayma | Yeniden kalibrasyon; kapsam vanası | TEK-05 |
| TR-02 | Geliştirici-2/3 geç işe başlar (B, C) | 15 Ocak 2027'ye kadar teklif kabul edilmedi | B: gecikmenin ≈ yarısı | İlanı Aralık 2026'da aç; rampa görevlerini hazırla | — |
| TR-03 | Avukat görüşü gecikir | 31 Mart 2027'de yazılı görüş yok | Kapı 2 ve J-28 kararları | İhtiyatlı varsayılanlarla devam: toplam fiyat yok, belge no her kartta | HUK-05 |
| TR-04 | Barındırma teyidi alınamaz | 26 Şubat 2027'de yazılı PostGIS teyidi yok | P-03'te +2–4 hafta | Sıradaki aday (ADR-013) | — |
| TR-05 | İğneada arzı kapıya yetmez | Evren sayımında belgeli aday < 35 | Kapı 3 | Bölge bazlı kapı; ≥ 15 eşiği ya da yedek bölge | ARZ-01 |
| TR-06 | 45 günlük fiyat penceresi kaçar | Taramada tesislerin < %80'ine ulaşıldı | Kapalı beta 2–4 hafta | Taramayı kapıdan 45 gün önce başlat; bölge bazlı kapı | ARZ-01 |
| TR-07 | Sızma testi geç yüksek bulgu çıkarır | İç alfanın 2. haftasında kritik/yüksek bulgu | 2–3 hafta | Önce SEC-1 iç testleri; firmayı 8 hafta önce rezerve et | — |
| TR-08 | Valhalla ve OSM hattı beklenenden zor | GEO-02'nin ilk haftasında matris süreleri bütçe dışı | 2–4 hafta | E2'nin ilk sprintinde teknik deneme (spike); ön hesaplı matris yedeği | — |
| TR-09 | Mağaza hesabı ya da inceleme gecikir (B, C) | D-U-N-S 30 günde gelmedi | Mobil tarihi (açık beta değil) | Zinciri açık betadan 12 hafta önce başlat | — |
| TR-10 | Tek geliştirici uzun süre çalışamaz (A) | 2 haftadan uzun yokluk | 1:1 kayma | Runbook, erişim emaneti, dokümantasyon | EKP-01 |
| TR-11 | Kapalı beta geri bildirimi kapsamı şişirir | OB-5 bütçesinin %50'si 4. haftada bitti | Açık beta 2–6 hafta | OB-5 dışı istekler açık betadan sonraya | — |
| TR-12 | Kod onayı geç gelir | 31 Aralık 2026'da onay yok | 1:1 kayma | Teknik olmayan kritik yol yine başlasın | — |
| TR-13 | Kurucunun çift rolü kararları geciktirir (A, B) | Süresi geçmiş açık soru sayısı ≥ 3 | Bağlı epikler | Haftalık karar zamanı; varsayılan kararlarla ilerleme | EKP-02 |
| TR-14 | Tatil ve yıl sonu kümeleri | Kurban Bayramı 2027 (17–19 Mayıs), yıl sonu | Takvimde zaten var | O haftalarda sürüm yok | — |

### Öneri
**Proje tamponu.**
- Plan P50'ye göre yürütülür. P50 ile P85 arasındaki fark tek bir proje tamponudur; işlere dağıtılmaz:
  - A: 15 hafta
  - B: 9 hafta
  - C: 7 hafta
- Tampon tüketimi her sprint sonunda ilerlemeyle karşılaştırılır (V):
  - **Yeşil:** tüketilen tampon yüzdesi ≤ tamamlanan iş yüzdesi.
  - **Sarı:** ≤ tamamlanan iş + 15 puan.
  - **Kırmızı:** daha fazlası. Kırmızıda kapsam vanası açılır.

**Besleyici tamponlar.** Teknik olmayan zincirler kritik yola girmeden bitecek şekilde erken başlatılır:
- Avukat: ihtiyaçtan 3 ay önce.
- Veri operasyonu: kapıdan 26 hafta önce.
- Sızma testi rezervasyonu: 8 hafta önce.
- Mağaza zinciri: 12 hafta önce.

**Kapsam vanası (bu sırayla).** Must'lar PRD değişikliği olmadan kesilmez.

| Sıra | Kesilen iş | Kazanç (PERT E) |
| --- | --- | --- |
| 1 | RAD-10 harita | 5,2 |
| 2 | OUT-01 | 2,6 |
| 3 | PLC-06 | 1,1 |
| 4 | GRP-11 + GRP-13 | 2,2 |
| 5 | ADM-08 | 2,6 |
| 6 | LED-04 | 2,6 |
| 7 | (C) AI F1 kapalı betadan sonraya | 23,2 |
| 8 | Tek bölgeyle kapalı beta | ≈ 24 kişi-gün veri işi; geliştirme işi değil |

- B'de web Should'larının toplamı ≈ 16 ideal gündür; vana en çok ≈ 3 hafta kazandırır.
- A'da Should'lar zaten kesildiği için vana küçültmelerle (§3) ve tek bölgeyle sınırlıdır.

**Diğer kurallar:**
- Fazla mesai tampon değildir.
- Takvimi kısaltmak için M5'ten sonra ekibe kişi eklenmez (Brooks, §7).

### Açık soru
- [52-risks.md](52-risks.md)'nin risk ufku, seçilen senaryonun P85 açık beta tarihine göre güncellensin mi? A için bu Nisan 2029'dur.
- Tampon kırmızıya döndüğünde karar kimin? Öneri: ürün sahibi kapsamı, teknik lider sırayı belirler. Must kesintisi kullanıcı onayı ister.
