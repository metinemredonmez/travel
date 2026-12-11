# 51 — Finansal model: maliyet, gelir senaryoları ve finansman ihtiyacı

Tarih: 11 Aralık 2026 · Hazırlayan: Claude · Faz 4 · Durum: İlk tur onaylandı (11.12.2026)

**Okuma notu.** Bu doküman, [50-roadmap.md](50-roadmap.md)'deki üç ekip senaryosunun (A, B, C) nakit ihtiyacını hesaplar. Takvim ve ekip varsayımları 50 §8 ile aynıdır. İkisi ayrışırsa 50 geçerlidir.
- **Birimler.** Tutarlar nominal TL'dir. "M TL" milyon TL, "bin TL" bin TL demektir. USD kalemler her ayın varsayılan kuruyla TL'ye çevrilir. "bin USD" sütunları, her ayın TL açığının o ayın kuruyla çevrilip toplanmasıdır.
- **Kısaltmalar.** KB kapalı beta, AB açık beta, İA iç alfa, G geliştirme dönemidir. "AB+12" açık beta ayından 12 ay sonraki ayın sonudur. NS, North Star'dır: haftalık karara bağlanan grup planı sayısı ([30-prd.md](30-prd.md) §13).
- **Senaryolar.** **Düşük** olumsuz durumdur: P85 takvimi, üst maliyet bandı, düşük büyüme. **Orta** temel durumdur: P50, orta bant, orta büyüme. **Yüksek** olumlu durumdur: P50, alt maliyet bandı, yüksek büyüme. [52-risks.md](52-risks.md) §9.5 düşük senaryoyu temel plan sayar. Bu yüzden finansman önerisi düşük senaryoyla da sınanır.
- **Etiketler.** Tablolarda **V** varsayımdır. Resmî kaynaktan okunan değerler "Doğrulanmış" altında, URL ve erişim tarihiyle verilir. Bu turda okunan web kaynaklarının erişim tarihi 11.12.2026'dır. Faz 0–3 dokümanlarındaki bilgiler bölüm numarasıyla bağlanır.
- **Hesap.** Bütün sayılar python ile hesaplandı ve doğrulandı (§6 "Doğrulanmış"). Python yalnız hesap için kullanıldı. Projeye kod ya da ek dosya eklenmedi.
- **Kapsam dışı.** MVP'de platform içi rezervasyon ve ödeme yoktur ([30-prd.md](30-prd.md) İL-03, İL-04). Affiliate yönlendirme ile platform içi rezervasyon bu dokümanda her yerde ayrı modeldir.

**Web kaynakları (erişim: 11.12.2026).**

| Kod | Kaynak | Kullanıldığı yer |
| --- | --- | --- |
| W1 | TCMB gösterge kurları, 10.12.2026 bülteni (No 2026/233) — https://www.tcmb.gov.tr/kurlar/today.xml | F-01, F-02 |
| W2 | SBB, "2026 yılı Kasım ayı tüketici ve üretici fiyat gelişmeleri açıklandı" (TÜİK verisi) — https://www.sbb.gov.tr/2026-yili-kasim-ayi-tuketici-ve-uretici-fiyat-gelismeleri-aciklandi/ | F-04 |
| W3 | TCMB Enflasyon Raporu 2026-IV (12.11.2026) — https://www.tcmb.gov.tr/wps/wcm/connect/77e51296-e41a-4874-9ca0-3c2f466f66c8/enf26_iv_tam.pdf?MOD=AJPERES | F-05 (yalnız içindekiler okundu) |
| W4 | ÇSGB, Asgari ücret sayfası (2026; RG 26.12.2025/33119) — https://csgb.gov.tr/poco-pages/asgari-ucret/ | F-06, F-07 |
| W5 | KPMG Türkiye, 2026 gelir vergisi dilimleri (332 sıra no.lu GV Genel Tebliği özeti; RG 31.12.2025/33124) — https://kpmgvergi.com/yayinlar/mali-bultenler/vergi/2026-yili-gelir-vergisi-dilimleri-ile-dikkate-alinacak-bazi-had-ve-tutarlar-belirlendi/3351 | F-08 |
| W6 | Cloudflare, Network & CDN plans — https://www.cloudflare.com/plans/network-cdn.md | F-13 |
| W7 | Cloudflare, Data Localization Suite — https://developers.cloudflare.com/data-localization/ | F-14 |
| W8 | Cloudflare Turnstile, Plans — https://developers.cloudflare.com/turnstile/plans/ | F-15 |
| W9 | Amazon SES, Pricing — https://aws.amazon.com/ses/pricing/ | F-16 |
| W10 | Google Play Console, kayıt ücreti — https://support.google.com/googleplay/android-developer/answer/6112435 | F-17 |
| W11 | GitHub, Pricing — https://github.com/pricing | F-18 |
| W12 | Open-Meteo, Pricing — https://open-meteo.com/en/pricing | F-19 |
| W13 | Huawei Cloud, fiyat hesaplama örneği (TR-Istanbul, 09.05.2024 tarihli) — https://support.huaweicloud.com/intl/en-us/bpwbw-ctf/bpwbw_02.html | F-20 |
| W14 | Avukatlık Asgari Ücret Tarifesi (RG 03.11.2026/33419) — https://www.resmigazete.gov.tr/eskiler/2026/11/20261103-3.htm ; ek tablo: https://www.resmigazete.gov.tr/eskiler/2026/11/20261103-3-1.pdf | F-21 |
| W15 | TÜRKPATENT, Trademark fees (2026) — https://www.turkpatent.gov.tr/en/trademark-fees | F-22 |
| W16 | 2026 Yılı SM, SMMM ve YMM Asgari Ücret Tarifesi (RG 17.12.2025/33110), ek tablo — https://www.resmigazete.gov.tr/eskiler/2025/12/20251217-2-1.pdf | F-23 |
| W17 | TÜBİTAK, "1812 … 2026-1 Tohum Öncesi Yatırım Çağrısı Başvuruya Açıldı" — https://tubitak.gov.tr/tr/duyuru/1812-yatirim-tabanli-girisimcilik-destek-programi-2026-1-tohum-oncesi-yatirim-cagrisi-basvuruya-acildi?H=2030 | F-25 |
| W18 | TÜBİTAK, 1812 "2026-1 BİGG+ Tohum Yatırım Çağrısı" duyuru metni — https://tubitak.gov.tr/sites/default/files/2026-08/2026_1_BIGG_Tohum_Yatirim_Cagri_Duyuru_Metni.pdf | F-26 |
| W19 | TÜBİTAK, 1512 Girişimcilik Destek Programı Uygulama Esasları (işlenmiş metin) — https://tubitak.gov.tr/sites/default/files/2026-09/1512_67YK_BaskanlikYetkisi_25.10.2024_665159_BaskanlikOLURu_islenmis.pdf | F-27 |
| W20 | Türkgün, "KOSGEB 2,25 milyon TL destek şartları ve başvuru tarihleri" (haber; ikincil) — https://www.turkgun.com/ekonomi/kosgeb-225-milyon-tl-girisimci-destegi-basvuru/417317 | §10 (doğrulanamadı) |
| W21 | Bloomberg HT, "Anonim ve limited şirketlerde asgari sermaye tutarı artırıldı" (Cumhurbaşkanı Kararı 7887; ikincil) — https://www.bloomberght.com/anonim-ve-limited-sirketlerde-asgari-sermaye-tutari-artirildi-2342763 | F-24 |
| W22 | Hukuki Haber, "Avukatla çalışması gereken anonim şirketlerin esas sermayesi 1 milyon 250 bin liraya yükseltildi" (yalnız başlık görüldü; metin okunmadı) — https://www.hukukihaber.net/avukatla-calismasi-gereken-anonim-sirketlerin-esas-sermayesi-1-milyon-250-bin-liraya-yukseltildi | §9 (doğrulanacak) |

---

## 1. Yönetici özeti

### Doğrulanmış
- **Kur.** TCMB 10.12.2026 bülteninde USD döviz satış kuru 51,0954 TL'dir (W1). Bir yıl önce 42,5945 TL idi ([52-risks.md](52-risks.md) W4). Yıllık artış ≈ %20'dir.
- **Enflasyon.** TÜİK'e göre Kasım 2026'da TÜFE yıllık %30,08, aylık %1,11'dir (W2).
- **Asgari ücret 2026.** Brüt 33.030 TL'dir. İşverene toplam maliyeti, 2 puan prim indirimiyle 40.214,03 TL'dir; yani brüt × 1,2175 (W4).
- **Takvim ve ekip.** Takvim ve ekip [50-roadmap.md](50-roadmap.md) §8'den alındı. Modelin kişi-ay hesabı 50'nin aralıklarıyla örtüşür (§6 "Doğrulanmış").
- **Gelir tarafı.** MVP'de açık olan tek gelir modeli aktivite affiliate'idir: Viator, %8 komisyon, 30 gün çerez ([10-api-feasibility.md](10-api-feasibility.md) A2.1). İğneada için Viator, GetYourGuide, Civitatis ve Klook'ta ürün yoktur ([20-competitors.md](20-competitors.md) §6). Konaklama affiliate'i kapalı başlar ([30-prd.md](30-prd.md) S-02; [52-risks.md](52-risks.md) HUK-03, HUK-06).

### Varsayım
**3×3 sonuç: kümülatif nakit açığı, M TL (V).** Hücrelerde sırasıyla şunlar var: AB ayı sonuna kadar → **AB+12 ayı sonuna kadar** (öneri: AB+12 açığı + 6 ay yakım tamponu). Kurucu maaşı dahil, başlangıç nakdi sıfır.

| Ekip | Düşük (P85, üst maliyet, düşük büyüme) | Orta (P50, orta maliyet, orta büyüme) | Yüksek (P50, alt maliyet, yüksek büyüme) |
| --- | ---: | ---: | ---: |
| A | 24,8 → **46,3** (öneri 57,8) | 14,1 → **27,2** (öneri 33,7) | 9,8 → **18,5** (öneri 22,8) |
| B | 25,3 → **49,6** (öneri 62,6) | 15,1 → **30,6** (öneri 38,9) | 10,7 → **21,2** (öneri 26,7) |
| C | 31,5 → **64,2** (öneri 82,3) | 19,5 → **41,1** (öneri 52,9) | 14,2 → **29,2** (öneri 37,2) |

- **Dolar karşılığı (AB+12'ye, orta).** A 395 bin USD, B 470 bin USD, C 640 bin USD.
- **Aylık yakım (orta).**
  - Geliştirme döneminde (Mart 2027'den iç alfaya kadar ortalama) A 0,47, B 0,71, C 1,18 M TL'dir.
  - AB+12 ayında A 1,09, B 1,38, C 1,97 M TL'dir.
- **Kurucu maaşı.** Dev-1 ve ürün sahibi maaş almazsa B ortada açık 11,2 M TL azalır ve 19,3 M TL olur.
- **Başa baş.** **MVP modelinde başa baş yok.**
  - B ortada AB+12'ye kadar toplam affiliate geliri ≈ 1.009 TL'dir. AB+12 ayında aylık gelir ≈ 2,40 USD'dir.
  - Gider tarafında aynı ayın yakımı 1,38 M TL'dir.
  - Başa baş ancak MVP dışı bir gelir modeliyle olur. Örnek: B ortada ayda ≈ 531 ödeyen tesis (1.500 TL/ay, 2026 fiyatı) gerekir. Pilot evren ≈ 80–120 tesistir (§8).
- **Belirleyiciler.**
  - Ekip, giderin %61–75'ini oluşturur (A–C, orta).
  - USD'ye bağlı kalemler giderin %9–14'üdür.
  - LLM, giderin %0,2'sinden azdır. AI'yı kapatmak bir maliyet kararı değildir (§7).
- **En düşük nakit noktası.** Her senaryoda AB+12 ayının sonudur. Kümülatif açık her ay büyür (§6).

### Öneri
- **Ekip.** B (2 geliştirici) temel senaryo olsun.
  - B açık betaya, A'nın açık betaya vardığı nakdin yalnız ≈ 1 M TL fazlasıyla varır: B 15,1 M TL ile Mayıs 2028'de, A 14,1 M TL ile Aralık 2028'de.
  - Fark 7 ay ve bir yaz sezonudur (§11).
- **Finansman büyüklüğü.** Finansman B ortaya göre planlansın: 38,9 M TL. Bu, AB+12 açığı ile 6 aylık tamponun toplamıdır.
- **Sınama.** Plan, B düşük senaryosuyla (49,6 M TL; öneri 62,6 M TL) sınansın.
- **Dilimler.** Finansman iki dilimde bağlansın: AB'ye kadar 15,1 M TL, sonrası KB metriklerine bağlı (§11).
- **Önce kapatılacak girdiler.** Kurucu maaşı kararı, geliştirici ücret bandı, barındırma teklifi ve avukat teklifi. Bunlar tornado'nun ilk 8 değişkeni arasındadır (§7).

### Açık soru
- Kurucular maaş alacak mı? Açık 11 M TL değişir. Sahibi: Kullanıcı.
- Toplam 38,9 M TL (B orta) finansman hangi karışımla bulunacak: öz kaynak, melek yatırımcı, TÜBİTAK? (§10)
- Gelir hipotezi MVP'de test edilecek mi? Tesis tarafı ücret testi açık betadan önce mi yapılacak? ([52-risks.md](52-risks.md) A-17, FIN-01, FIN-04)

---

## 2. Varsayım kaydı

### Doğrulanmış
Resmî ya da birincil kaynaktan okunan girdiler. "İkincil" yazanlar resmî metinden teyit edilmedi.

| ID | Girdi | Değer | Birim | Kaynak |
| --- | --- | --- | --- | --- |
| F-01 | USD/TRY döviz satış, 10.12.2026 | 51,0954 | TL | W1 (TCMB) |
| F-02 | EUR/TRY döviz satış, 10.12.2026 | 55,5253 | TL | W1 (TCMB) |
| F-03 | USD/TRY, 10.12.2025 | 42,5945 (yıllık +%20,0) | TL | [52-risks.md](52-risks.md) W4 (TCMB) |
| F-04 | TÜFE Kasım 2026 | yıllık %30,08; aylık %1,11; 12 ay ort. %31,13 | % | W2 (SBB; TÜİK bülteni doğrudan okunmadı) |
| F-05 | TCMB 2027 ara hedefi | %21 (haber aktarımı) | % | W3; rapor tablosu okunmadı, **doğrulanacak** |
| F-06 | Asgari ücret 2026 | brüt 33.030,00; net 28.075,50 | TL/ay | W4 (ÇSGB) |
| F-07 | İşveren SGK + işsizlik, 2026 | %19,75 + %2 (2 puan indirimli) → brüt × 1,2175; indirimsiz %21,75 + %2 → × 1,2375 | % | W4. Sayfa dipnotunda "%20,75" geçiyor; tabloyla çelişiyor, mali müşavire sorulmalı |
| F-08 | Ücret GV tarifesi 2026 | 190 bin %15; 400 bin %20; 1,5 M %27; 5,3 M %35; üstü %40 | TL/yıl | W5 (ikincil özet; RG 31.12.2025/33124) |
| F-09 | Viator komisyonu | %8; 30 gün çerez; deneyim sonrası ödeme | — | [10-api-feasibility.md](10-api-feasibility.md) A2.1 |
| F-10 | Agoda komisyonu | %4 / %4,5 / %5; md. 4.3.2 veri birleştirme yasağı | — | [10-api-feasibility.md](10-api-feasibility.md) A1.3 |
| F-11 | LLM fiyatı ve çağrı maliyeti | Haiku 5.5 0,10 / 0,50 USD/1M token; ayrıştırma ≈ 449, Haiku anlatım ≈ 195, Sonnet anlatım ≈ 3.900, hakem ≈ 5.000 mikro-USD | — | [42-ai-architecture.md](42-ai-architecture.md) §9–§10 (K1) |
| F-12 | LLM global bütçe tavanı | 300 | USD/ay | [42-ai-architecture.md](42-ai-architecture.md) §10 |
| F-13 | Cloudflare Pro / Business | 25 (aylık) ya da 20 (yıllık) / 250 ya da 200 | USD/ay | W6 |
| F-14 | Cloudflare Data Localization Suite (Regional Services dahil) | Yalnız Enterprise, ücretli eklenti; fiyat yayımlanmıyor | — | W7 |
| F-15 | Turnstile | Ücretsiz katman (20 widget) | — | W8 |
| F-16 | Amazon SES | 0,10 USD / 1.000 e-posta | USD | W9 |
| F-17 | Google Play / Apple Developer | 25 USD tek sefer / 99 USD yıllık | USD | W10; [50-roadmap.md](50-roadmap.md) W6 |
| F-18 | GitHub Team | 4 USD/kullanıcı/ay; 3.000 CI dakikası | USD | W11 |
| F-19 | Open-Meteo ticari planlar | Standard 1 M, Professional 5 M çağrı/ay; **fiyat sayfada yok** | — | W12 |
| F-20 | Huawei TR-Istanbul fiyat örneği | t6.medium.2 (1 vCPU / 2 GiB) 0,06 USD/saat; 09.05.2024 tarihli "tahmini" örnek | USD | W13 (güncel fiyat değil) |
| F-21 | Avukatlık asgari ücretleri (03.11.2026) | büroda sözlü danışma 5.500 (+2.400/saat); yazılı danışma 9.000 (+4.500/saat); ticari sözleşme 27.000; tüzük/yönetmelik 40.000; AŞ sözleşmeli avukat 58.000/ay; özel/tüzel kişi sözleşmeli avukat 43.000/ay | TL | W14 |
| F-22 | Marka ücretleri 2026 | başvuru 1. ve 2. sınıf 2.820'şer; 3. sınıftan itibaren 3.150; tescil 7.010 | TL | W15 |
| F-23 | SMMM asgari ücreti 2026, 1. grup | Ltd bilanço, hizmet: işçisiz 3.606; 1–3 işçi 3.864; 4–9 işçi 4.179 TL/ay; Ltd kuruluş 5.209; KV beyannamesi 3.864; KDV ya da muhtasar e-beyanı 200 | TL | W16 (İstanbul'un grubu doğrulanmadı) |
| F-24 | Asgari esas sermaye | Ltd 50.000; AŞ 250.000 (Karar 7887, yürürlük 01.01.2024) | TL | W21 (ikincil) |
| F-25 | TÜBİTAK 1812 tohum öncesi | Mükemmeliyet Mührü alana %3 hisseye 1.350.000 TL; izlemede 1.350.000 TL'ye kadar devam yatırımı | TL | W17 |
| F-26 | TÜBİTAK BiGG+ tohum (1812 Aşama 3) | Üst sınır 8 M TL; pay ≤ %10; 1512 ya da 1812 tohum öncesi projesini tamamlamış, 01.01.2016'dan sonra kurulmuş şirket; Ltd, AŞ'ye dönüşmeli | TL | W18 |
| F-27 | TÜBİTAK 1512 kuralları | Aşama 2 en fazla 18 ay; üst sınır çağrıda ilan edilir; personel gideri tavanı brüt asgari ücretin 3× (lisans, < 48 ay), 4× (≥ 48 ay), 7× (doktora) katı | — | W19 |
| F-28 | Takvim, FTE, kişi-ay | §8 tabloları | — | [50-roadmap.md](50-roadmap.md) §8 |
| F-29 | 6563 tevkifatı | %1; yalnız pazaryerinin tesise ödemesinde; affiliate'te yok | — | [12-legal.md](12-legal.md) §2 |
| F-30 | Pilot arz kanalları | 6/6 aktivite işletmesi yalnız doğrudan satıyor; 0/8 online ödeme; bölge başına 40–60 tesis | — | [11-turkey-supply.md](11-turkey-supply.md) Özet, §3, §5 |

### Varsayım
Bütün değerler **V**'dir. 2026 TL değerleri Ocak ayı artışlarıyla F-41 yolundan endekslenir. Senaryo bağı şöyledir: Düşük → üst bant ve üst yollar; Orta → orta; Yüksek → alt bant ve alt yollar.

| ID | Girdi | Alt / Orta / Üst | Birim | Gerekçe |
| --- | --- | --- | --- | --- |
| F-40 | USD/TRY yıllık artışı 2027 / 2028 / 2029 / 2030 | %18-12-8-6 / %22-16-11-8 / %30-24-18-14 | % | Son yıl +%20 (F-03), enflasyon %30 (F-04): reel değerlenme sürüyor. Orta yol bunu yavaşlayarak sürdürür |
| F-41 | Ücret ve TL fiyat artışı (Ocak) 2027 / 2028 / 2029 / 2030 | %21-13,5-9-7 / %27-20-14-10 / %33-27-20-15 | % | Alt yol TCMB ara hedeflerine yakın (F-05). Orta, gerçekleşmenin hedefi aşma alışkanlığını yansıtır (Kasım 2026: %30,08 > 2026 ara hedefi) |
| F-42 | Ücret bantları (brüt, 2026 TL/ay, tam zaman) | §3(a) tablosu | TL | **Piyasa kaynağı yok; açık varsayım.** Çapa olarak: orta kıdemli geliştirici brütü asgari ücretin 5,3 katı. TÜBİTAK 1512'nin desteklediği tavan 4 kattır (F-27); bu tavan bir piyasa ücreti değildir |
| F-43 | İşveren maliyet çarpanı | 1,2175 / 1,2175 / 1,2375 | × brüt | F-07. Üst bantta 2 puanlık indirimin kaybı varsayılır |
| F-44 | Serbest tasarımcı gün ücreti (KDV hariç) | 6.000 / 8.500 / 12.000 | TL/gün 2026 | Kaynak yok |
| F-45 | Tasarımcı günleri | A 35 (+8 mobil); B 50 + 8 mobil; C 0 (içeride); A ve B'de AB'den sonra 2 gün/ay | gün | 50 §5–§8; AB sonrası bakım V |
| F-46 | Altyapı (USD/ay): geliştirme / üretim topolojisi (İA'dan) / büyüme aşaması B (AB'den) | 50-100-200 / 900-1.500-2.400 / 1.500-2.400-3.800 | USD/ay | 40 §9.3–§9.4 bileşenleri. Fiyatlar **doğrulanamadı** (F-20 eski ve tek örnek). Yazılı teklifle değişecek |
| F-47 | Open-Meteo ticari plan | 29 USD / 29 EUR / 99 EUR (Professional) | /ay | Fiyat **doğrulanamadı** (F-19). 10-api'deki 2023 blogu ve üçüncü taraf kaynak ([10-api-feasibility.md](10-api-feasibility.md) B1.1). İA'dan 3 ay önce başlar |
| F-48 | İşlem e-postası (yurt içi sağlayıcı) | 15 / 30 / 60 | USD/ay | Yurt içi fiyat doğrulanamadı; SES fiyatı (F-16) bu hacimde 5 USD'nin altında |
| F-49 | AI kodlama aracı | 100 / 150 / 200 | USD/geliştirici/ay | Fiyat bu turda doğrulanmadı. 50'nin 1,25 çarpanı bu araçlara dayanır |
| F-50 | Yazılım araçları (tasarım, parola kasası, kurumsal e-posta, alan adı) | 60 / 100 / 160 | USD/ay | Fiyatlar doğrulanmadı |
| F-51 | LLM kullanımı | MAU başına 3 ayrıştırma + 9 anlatım; eval 44 USD/ay; tavan 300 USD/ay | — | 42 §10. Başlangıç: A'da eval AB'de, üretim AB+2; B'de eval KB−3, üretim KB+1; C'de eval KB−5, üretim KB |
| F-52 | Başlangıç hukuk paketi (Oca–Mar 2027) | 320.000 / 500.000 / 900.000 | TL | Alt = AAÜT tabanı: ≈ 40 saat yazılı mütalaa + 5 metin (F-21) ≈ 320 bin. Orta ≈ 1,6×, üst ≈ 2,8× taban |
| F-53 | Süreğen hukuk (KB−3 aydan) | 10.000 / 30.000 / 43.000 | TL/ay 2026 | Alt ≈ 3 saat danışma; üst = AAÜT aylık sözleşmeli avukat tabanı |
| F-54 | Sızma testi (İA ayında) | 150.000 / 300.000 / 600.000 | TL 2026 | Kaynak yok. 5–10 test günü varsayımı |
| F-55 | Marka: 4 sınıf + vekil | 11.940 + 7.010 tescil + 10.000 / 15.000 / 25.000 vekil | TL 2026 | F-22; vekil ücreti V. Başvuru Şubat, tescil Kasım 2027 |
| F-56 | Saha günü (yol, konaklama, yemek) | 3.000 / 4.500 / 7.000 | TL/gün 2026 | Kaynak yok. İlk toplama 16 saha günü (2 bölge × 8), KB'den sonra ayda 2 gün; masa başı iş editör maaşında |
| F-57 | Pazarlama ve edinim | görüşme teşekkürü 20.000 (KB−3); içerik 60.000 (KB−2); organizatör teşviki 60.000 (KB boyunca); KB'de ücretli test 20.000/ay; AB'den sonra 75.000/ay | TL 2026 | 50 §10 davet dalgaları (≈ 60 organizatör). Bütün bantlarda aynı; tornado'da ×0,5 / ×2 |
| F-58 | SMMM (bordro dahil) | 6.500 / 10.000 / 16.000 | TL/ay 2026 | F-23 tabanının ≈ 1,5 / 2,5 / 4 katı |
| F-59 | Şirket sabit giderleri (banka, e-fatura, KEP, mali mühür, oda) | 3.000 / 4.000 / 6.000 | TL/ay 2026 | Kaynak yok |
| F-60 | Kuruluş masrafı | 20.000 + 5.209 (SMMM, F-23) | TL | Noter, sicil ve gazete tutarları doğrulanmadı |
| F-61 | Dizüstü (işe alınan rol başına) | geliştirici ve ürün/tasarım 90.000; editör ve operasyon 45.000 | TL 2026 | Kaynak yok. Kurucular kendi ekipmanını kullanır |
| F-62 | KDV | %20; indirilemez gibi davranır | — | Genel oran bu turda resmî metinden okunmadı. Çıkış KDV'si olmayan şirkette indirilecek KDV devreder; nakit etkisi olarak sayıldı |
| F-63 | NS büyümesi | §5 tablosu | karar/hafta | PRD hipotezleri (≥ 3 ve ≥ 8) ve V oranlar |
| F-64 | Mevsimsellik | Oca 0,8 … Tem–Ağu 1,3 … Kas 0,8 (ortalaması 1) | × | Kaynak yok. İğneada yaz, Kartepe kış ağırlıklı |
| F-65 | MAU / karar | 15 | kişi | Grup başına ≈ 6 kişi × gezinen ama karar vermeyenler. 42'nin 2.000 MAU varsayımıyla aynı büyüklük |
| F-66 | Aktif plan / karara bağlanan plan | 2,5 | × | Planların %40'ı karara bağlanır |
| F-67 | Dış tıklama / karar | 1 / 2 / 3 | tıklama | PRD hedefi ≥ 2 ([30-prd.md](30-prd.md) §13; K-31) |
| F-68 | Affiliate kapsama oranı | %2 / %5 / %10 | % | Pilotta affiliate ürünü çok az (F-30; İğneada'da Viator yok) |
| F-69 | Affiliate tıklama → rezervasyon | %1 / %3 / %5 | % | Kaynak yok |
| F-70 | Rezervasyon tutarı | 60 / 100 / 160 | USD | Viator Sapanca ürün fiyatı bu turda doğrulanmadı |
| F-71 | İptal; ödeme gecikmesi | %10; 2 ay | — | Viator deneyimden sonra öder (F-09); süre V |
| F-72 | Nakit tamponu | 6 ay (AB+12 ayı yakımıyla) | ay | K-33 "runway < 6 ay" eşiği ([52-risks.md](52-risks.md) §10) |
| F-73 | Kurucu maaşı | Tabanda ödenir (piyasa maliyeti); varyantta 0 | — | 50 §8 Açık soru bu kararı 51'e bırakır |
| F-74 | Takvim | Orta ve Yüksek P50; Düşük P85; duyarlılıkta "AI çarpanı 1,25" | — | 50 §8. 1,25 çarpanlı B takvimi: KB 25 Ara 2027, AB 4 Mar 2028 (V, 50'nin 11,7 ayından türetildi) |
| F-75 | Ekip AB+12'ye kadar sabit | Yeni alım yok | — | Gelir alım gerekçesi üretmiyor. Operatör paneli gibi işler aynı ekiple yapılır (50 §12) |

### Öneri
- **İlk beş V'yi kapat.** Ücret bandı (F-42), kurucu maaşı (F-73), altyapı teklifi (F-46), avukat teklifi (F-52) ve sızma testi teklifi (F-54) Mart 2027 sonuna kadar kapatılsın. Beşi de §7'deki en etkili 8 değişkenle ilgilidir.
- **2027 parametrelerini güncelle.** 2027 asgari ücreti ve SGK oranları açıklanınca F-06, F-07 ve F-41 güncellensin.
- **Kur yolunu izle.** F-40, K-32 ile aylık izlensin.
- **KB'de ölç.** F-65–F-70 kapalı betada ölçülecek değerlerle değiştirilsin. Ölçüm olay şeması [30-prd.md](30-prd.md) §13'tedir.

### Açık soru
- F-07'deki %20,75 dipnotu hangi işverenler içindir? Model %19,75'i kullanır; fark AB+12'ye ≈ 0,3 M TL'dir (§7).
- İstanbul, TÜRMOB tarifesinde 1. grupta mı (F-23)?
- 2027 için asgari ücret ve AAÜT dışındaki tarifeler (TÜRMOB 2027, TÜRKPATENT 2027) ne olacak?

---

## 3. Maliyet modeli

### Doğrulanmış
- **Fiyat listesinden okunanlar.** Cloudflare Pro (F-13), Turnstile (F-15), SES (F-16), mağaza ücretleri (F-17), GitHub (F-18), LLM fiyatları (F-11), avukatlık, SMMM ve marka asgari ücretleri (F-21–F-23), asgari ücret ve SGK oranları (F-06–F-07).
- **Barındırma.** 40 §9.3'teki ilk topolojinin bileşenleri belli: yönetilen PG (primary + standby, PITR), app-1, app-2, int-1 (Valhalla, ai, api-admin, admin-web, otel), Redis, S3 uyumlu depo, LB, Cloudflare, Türkiye'de kendi barındırdığımız gözlemlenebilirlik ([40-architecture.md](40-architecture.md) §9.3, §16).
- **Büyüme aşaması B.** Ayrı worker VM, okuma replikası, ayrı Valhalla VM ve yönetilen Redis ekler ([40-architecture.md](40-architecture.md) §9.4). Barındırma fiyatlarının hiçbiri doğrulanamadı ([52-risks.md](52-risks.md) FIN-03).
- **Lisans maliyeti olmayanlar.** Harita karoları (Protomaps PMTiles), OSM verisi ve Valhalla kendi sunucumuzda çalışır ([40-architecture.md](40-architecture.md) §10). Hava için Open-Meteo'nun ticari planı gerekir ve lansman engelidir ([30-prd.md](30-prd.md) §15).
- **Kişi-ay dışı kalemler.** 50, dış avukat ve sızma testini kişi-aya katmaz. Bunlar burada (e) kalemindedir ([50-roadmap.md](50-roadmap.md) §8).

### Varsayım
**(a) Ekip.** FTE ve başlangıç tarihleri 50 §8'den alındı. Ücretler V (F-42, F-43). Net değerler yaklaşıktır: 2026 GV dilimleri (F-08), asgari ücret istisnası ve binde 7,59 damga vergisi (oran bu turda doğrulanmadı) ile, SGK tavanı yok sayılarak hesaplandı. Bordro mali müşavirle teyit edilmelidir.

| Rol | Bant | Brüt 2026 (TL/ay) | Yaklaşık net, yıl ortalaması (TL/ay) | İşveren maliyeti 2026 (TL/ay) | İşveren maliyeti 2027, orta yol (TL/ay) |
| --- | --- | ---: | ---: | ---: | ---: |
| Kıdemli geliştirici (Dev-1) | alt | 140.000 | 94.007 | 170.450 | 216.472 |
| Kıdemli geliştirici (Dev-1) | orta | 175.000 | 113.558 | 213.062 | 270.589 |
| Kıdemli geliştirici (Dev-1) | üst | 220.000 | 138.079 | 272.250 | 345.758 |
| Geliştirici (Dev-2, Dev-3) | alt | 110.000 | 75.619 | 133.925 | 170.085 |
| Geliştirici (Dev-2, Dev-3) | orta | 140.000 | 94.007 | 170.450 | 216.472 |
| Geliştirici (Dev-2, Dev-3) | üst | 175.000 | 113.558 | 216.562 | 275.034 |
| Ürün sahibi (tam zaman karşılığı) | alt | 140.000 | 94.007 | 170.450 | 216.472 |
| Ürün sahibi (tam zaman karşılığı) | orta | 175.000 | 113.558 | 213.062 | 270.589 |
| Ürün sahibi (tam zaman karşılığı) | üst | 220.000 | 138.079 | 272.250 | 345.758 |
| Ürün/tasarım (C) | alt | 130.000 | 87.877 | 158.275 | 201.009 |
| Ürün/tasarım (C) | orta | 160.000 | 105.385 | 194.800 | 247.396 |
| Ürün/tasarım (C) | üst | 200.000 | 127.181 | 247.500 | 314.325 |
| Veri editörü (tam zaman karşılığı) | alt | 45.000 | 35.780 | 54.788 | 69.580 |
| Veri editörü (tam zaman karşılığı) | orta | 55.000 | 41.909 | 66.962 | 85.042 |
| Veri editörü (tam zaman karşılığı) | üst | 70.000 | 51.103 | 86.625 | 110.014 |
| Operasyon (C) | alt | 50.000 | 38.845 | 60.875 | 77.311 |
| Operasyon (C) | orta | 62.000 | 46.200 | 75.485 | 95.866 |
| Operasyon (C) | üst | 78.000 | 56.006 | 96.525 | 122.587 |

- **A:**
  - Dev-1, 4 Ocak 2027'den.
  - Ürün sahibi 0,25 FTE, 14 Aralık 2026'dan.
  - Editör 0,5 FTE, KB−26 haftadan: P50'de 3 Nisan 2028, P85'te 17 Temmuz 2028.
  - Tasarımcı 35 gün, 8 gün mobil (AB+4) ve AB'den sonra ayda 2 gün.
- **B:**
  - A'daki roller, ayrıca Dev-2 1 Şubat 2027'den.
  - Editör KB−26 haftadan: P50'de 6 Eylül 2027, P85'te 8 Kasım 2027.
  - Tasarımcı 50 + 8 gün.
- **C:** Dev-1 4 Ocak; Dev-2 ve ürün/tasarım 1 Şubat; Dev-3 ve operasyon 1 Mart 2027. C'de 0,25 ürün sahibi ve dış tasarımcı yoktur (50 §7).

**(b) Altyapı (USD/ay, V; F-46).**

| Faz | Başlangıç | Bileşenler | Alt | Orta | Üst |
| --- | --- | --- | ---: | ---: | ---: |
| Geliştirme | T0 | Küçük geliştirme/staging VM'i, yedek | 50 | 100 | 200 |
| Üretim topolojisi | İç alfa ayı | 40 §9.3: yönetilen PG HA, 2 uygulama VM'i, int-1, gözlem VM'i, LB, depo ve yedek, staging; + Cloudflare Pro 25 USD | 925 | 1.525 | 2.425 |
| Büyüme aşaması B | AB ayı | + worker VM, okuma replikası, Valhalla VM, yönetilen Redis | 1.525 | 2.425 | 3.825 |

Cloudflare Regional Services (DLS) tabana dahil değildir. Fiyatı yayımlanmıyor (F-14). Etkisi §7'de "her 1.000 USD/ay" için verilir.

**(c) Üçüncü taraf (USD/ay, V).**
- **Baştan beri:** GitHub Team (4 USD × kişi), AI kodlama aracı (geliştirici başına 100–200) ve yazılım araçları (60–160).
- **İç alfadan önce:** Open-Meteo İA−3 aydan (29 USD – 99 EUR), e-posta İA'dan (15–60).
- **Mobil:** Apple 99 USD/yıl ve Google Play 25 USD. A'da AB+5, B ve C'de KB ayında.

**(d) LLM (F-51).**
- Orta ve AB+12'de aylık LLM gideri ≈ 50 USD'dir. Global tavan 300 USD'dir (F-12).
- AI kapalı senaryoda (AI-03 kapalı yol) LLM gideri sıfırdır.
- Varyant tablosu §7'dedir.

**(e) Hukuk ve uyum (F-52–F-55).**
- Başlangıç paketi Ocak–Mart 2027'dedir. 12-legal'in 17 sorusu ve MVP asgari metinlerini kapsar ([12-legal.md](12-legal.md) "Avukata sorulacak sorular", "MVP için hukuki asgari gereklilikler").
- Süreğen danışmanlık KB−3 aydan başlar.
- Sızma testi iç alfa ayındadır.
- Marka tescili de bu kalemdedir.
- KVKK VERBİS ve ETBİS için ücret varsayılmadı; eşikler ve ücretler doğrulanamadı ([12-legal.md](12-legal.md) §8).

**(f) Veri operasyonu (F-56).**
- Editör maaşı (a) kalemindedir.
- Burada saha günleri ile hat ve küçük giderler (1.500 TL/ay) vardır.
- OSM, Valhalla ve Protomaps lisans ücreti doğurmaz.

**(g) Pazarlama ve kapalı beta edinimi (F-57).** Davet dalgaları ve organizatör teşvikleri buradadır. AB'den sonra ayda 75.000 TL (2026) içerik ve küçük ücretli test bütçesi vardır.

**(h) Şirket ve muhasebe (F-58–F-61).**
- Kuruluş Aralık 2026'dadır. Ltd sermayesi (50.000 TL) gider değil, finansmandır.
- SMMM ve sabit giderler aylıktır. Dizüstüler işe alım ayında alınır.

**KDV nakit etkisi (F-62).** Bordro, saha ve marka harçları dışındaki alımların %20'sidir. Mahsup ya da iade belirsizdir (§9).

**Faz × kalem, orta senaryo (M TL).**

A — 1 geliştirici:

| Kalem | Geliştirme | İç alfa | Kapalı beta | AB → AB+12 | Toplam | Pay |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| (a) Ekip | 7,48 | 0,91 | 0,91 | 7,21 | 16,52 | %60,8 |
| (b) Altyapı | 0,12 | 0,21 | 0,22 | 2,40 | 2,95 | %10,9 |
| (c) Üçüncü taraf | 0,32 | 0,04 | 0,05 | 0,33 | 0,74 | %2,7 |
| (d) LLM | 0,00 | 0,00 | 0,00 | 0,05 | 0,05 | %0,2 |
| (e) Hukuk/uyum | 0,59 | 0,55 | 0,09 | 0,67 | 1,90 | %7,0 |
| (f) Veri operasyonu | 0,08 | 0,04 | 0,03 | 0,23 | 0,39 | %1,4 |
| (g) Pazarlama/edinim | 0,03 | 0,09 | 0,15 | 1,68 | 1,95 | %7,2 |
| (h) Şirket/muhasebe | 0,46 | 0,04 | 0,04 | 0,31 | 0,86 | %3,1 |
| KDV nakit etkisi | 0,35 | 0,19 | 0,11 | 1,17 | 1,81 | %6,7 |
| **Toplam gider** | **9,43** | **2,08** | **1,60** | **14,05** | **27,16** | %100 |
| Ay sayısı | 20 | 2 | 2 | 13 | 37 | |
| Aylık ortalama | 0,47 | 1,04 | 0,80 | 1,08 | 0,73 | |

B — 2 geliştirici:

| Kalem | Geliştirme | İç alfa | Kapalı beta | AB → AB+12 | Toplam | Pay |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| (a) Ekip | 7,15 | 1,49 | 1,49 | 10,17 | 20,29 | %66,4 |
| (b) Altyapı | 0,07 | 0,19 | 0,20 | 2,24 | 2,71 | %8,9 |
| (c) Üçüncü taraf | 0,31 | 0,06 | 0,07 | 0,45 | 0,89 | %2,9 |
| (d) LLM | 0,00 | 0,01 | 0,01 | 0,04 | 0,06 | %0,2 |
| (e) Hukuk/uyum | 0,58 | 0,55 | 0,09 | 0,63 | 1,85 | %6,0 |
| (f) Veri operasyonu | 0,07 | 0,04 | 0,03 | 0,22 | 0,36 | %1,2 |
| (g) Pazarlama/edinim | 0,03 | 0,09 | 0,15 | 1,57 | 1,84 | %6,0 |
| (h) Şirket/muhasebe | 0,41 | 0,04 | 0,04 | 0,29 | 0,79 | %2,6 |
| KDV nakit etkisi | 0,37 | 0,20 | 0,12 | 1,10 | 1,78 | %5,8 |
| **Toplam gider** | **8,99** | **2,67** | **2,20** | **16,71** | **30,56** | %100 |
| Ay sayısı | 13 | 2 | 2 | 13 | 30 | |
| Aylık ortalama | 0,69 | 1,33 | 1,10 | 1,29 | 1,02 | |

C — 5 kişi:

| Kalem | Geliştirme | İç alfa | Kapalı beta | AB → AB+12 | Toplam | Pay |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| (a) Ekip | 9,35 | 2,09 | 2,51 | 16,86 | 30,82 | %75,0 |
| (b) Altyapı | 0,06 | 0,19 | 0,19 | 2,19 | 2,64 | %6,4 |
| (c) Üçüncü taraf | 0,35 | 0,08 | 0,09 | 0,58 | 1,10 | %2,7 |
| (d) LLM | 0,01 | 0,01 | 0,01 | 0,04 | 0,06 | %0,1 |
| (e) Hukuk/uyum | 0,57 | 0,47 | 0,09 | 0,61 | 1,74 | %4,2 |
| (f) Veri operasyonu | 0,08 | 0,03 | 0,03 | 0,21 | 0,36 | %0,9 |
| (g) Pazarlama/edinim | 0,03 | 0,08 | 0,15 | 1,53 | 1,79 | %4,4 |
| (h) Şirket/muhasebe | 0,60 | 0,04 | 0,04 | 0,29 | 0,97 | %2,4 |
| KDV nakit etkisi | 0,31 | 0,17 | 0,11 | 1,03 | 1,62 | %3,9 |
| **Toplam gider** | **11,36** | **3,14** | **3,23** | **23,36** | **41,09** | %100 |
| Ay sayısı | 11 | 2 | 2 | 13 | 28 | |
| Aylık ortalama | 1,03 | 1,57 | 1,62 | 1,80 | 1,47 | |

**B orta, aylık kalem kırılımı (bin TL; gelir TL).**

| Ay | Faz | Ekip | Altyapı | 3P | LLM | Hukuk | Veri | Pazarlama | Şirket | KDV | Gider | Gelir (TL) | Küm. açık |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ara 2026 | G | 31 | 5 | 21 | 0 | 0 | 0 | 0 | 25 | 5 | 88 | 0 | 88 |
| Oca 2027 | G | 420 | 5 | 22 | 0 | 167 | 0 | 0 | 18 | 63 | 694 | 0 | 782 |
| Şub 2027 | G | 663 | 5 | 22 | 0 | 201 | 0 | 0 | 132 | 90 | 1.112 | 0 | 1.894 |
| Mar 2027 | G | 663 | 5 | 22 | 0 | 167 | 0 | 0 | 18 | 63 | 938 | 0 | 2.832 |
| Nis 2027 | G | 663 | 5 | 23 | 0 | 0 | 0 | 0 | 18 | 30 | 738 | 0 | 3.571 |
| May 2027 | G | 663 | 6 | 23 | 0 | 0 | 0 | 0 | 18 | 30 | 739 | 0 | 4.309 |
| Haz 2027 | G | 555 | 6 | 23 | 0 | 0 | 0 | 0 | 18 | 8 | 610 | 0 | 4.919 |
| Tem 2027 | G | 555 | 6 | 24 | 0 | 0 | 0 | 0 | 18 | 8 | 611 | 0 | 5.530 |
| Ağu 2027 | G | 555 | 6 | 24 | 0 | 0 | 0 | 0 | 18 | 9 | 611 | 0 | 6.141 |
| Eyl 2027 | G | 590 | 6 | 25 | 0 | 0 | 17 | 0 | 75 | 20 | 733 | 0 | 6.874 |
| Eki 2027 | G | 597 | 6 | 27 | 0 | 0 | 17 | 0 | 18 | 9 | 674 | 0 | 7.548 |
| Kas 2027 | G | 597 | 6 | 27 | 0 | 9 | 17 | 0 | 18 | 9 | 684 | 0 | 8.232 |
| Ara 2027 | G | 597 | 6 | 28 | 3 | 38 | 17 | 25 | 18 | 23 | 755 | 0 | 8.987 |
| Oca 2028 | İA | 717 | 96 | 30 | 3 | 503 | 21 | 91 | 21 | 148 | 1.630 | 0 | 10.617 |
| Şub 2028 | İA | 768 | 97 | 31 | 3 | 46 | 21 | 0 | 21 | 49 | 1.036 | 0 | 11.653 |
| Mar 2028 | KB | 768 | 99 | 39 | 3 | 46 | 16 | 76 | 21 | 66 | 1.134 | 0 | 12.787 |
| Nis 2028 | KB | 717 | 100 | 31 | 3 | 46 | 16 | 76 | 21 | 54 | 1.064 | 0 | 13.851 |
| May 2028 | AB | 743 | 161 | 32 | 3 | 46 | 16 | 114 | 21 | 79 | 1.215 | 0 | 15.066 |
| Haz 2028 | AB | 743 | 163 | 32 | 3 | 46 | 16 | 114 | 21 | 80 | 1.218 | 0 | 16.284 |
| Tem 2028 | AB | 743 | 165 | 32 | 3 | 46 | 16 | 114 | 21 | 80 | 1.221 | 55 | 17.504 |
| Ağu 2028 | AB | 743 | 167 | 33 | 3 | 46 | 16 | 114 | 21 | 81 | 1.224 | 68 | 18.728 |
| Eyl 2028 | AB | 743 | 169 | 33 | 3 | 46 | 16 | 114 | 21 | 81 | 1.227 | 84 | 19.955 |
| Eki 2028 | AB | 743 | 171 | 34 | 3 | 46 | 16 | 114 | 21 | 82 | 1.230 | 95 | 21.184 |
| Kas 2028 | AB | 743 | 173 | 34 | 3 | 46 | 16 | 114 | 21 | 82 | 1.233 | 91 | 22.417 |
| Ara 2028 | AB | 743 | 175 | 35 | 3 | 46 | 16 | 114 | 21 | 83 | 1.236 | 94 | 23.653 |
| Oca 2029 | AB | 847 | 177 | 35 | 3 | 52 | 18 | 130 | 24 | 89 | 1.376 | 85 | 25.029 |
| Şub 2029 | AB | 847 | 178 | 35 | 3 | 52 | 18 | 130 | 24 | 89 | 1.378 | 103 | 26.407 |
| Mar 2029 | AB | 847 | 180 | 43 | 4 | 52 | 18 | 130 | 24 | 91 | 1.389 | 99 | 27.795 |
| Nis 2029 | AB | 847 | 182 | 36 | 4 | 52 | 18 | 130 | 24 | 90 | 1.383 | 107 | 29.178 |
| May 2029 | AB | 847 | 183 | 36 | 4 | 52 | 18 | 130 | 24 | 90 | 1.385 | 129 | 30.563 |

### Öneri
- **Barındırma teklifi.** 26.02.2027'ye kadar üç sağlayıcıdan yazılı teklif alınsın ([52-risks.md](52-risks.md) FIN-03). Teklif üretim topolojisinde 2.400 USD/ay'ı (üst bant) aşarsa 40 §9.3 sadeleştirilsin. Örneğin gözlemlenebilirlik int-1'e taşınabilir ya da staging küçültülebilir.
- **Avukat teklifi.** Sabit ücretli paket istensin; ≥ 2 teklif alınsın ([52-risks.md](52-risks.md) FIN-05). Paket F-52 orta bandını aşarsa sorular 12-legal önceliğiyle bölünsün.
- **Sızma testi.** Firma, iç alfadan 8 hafta önce rezerve edilsin (50 §6).
- **USD giderleri.** Yıllık ön ödeme indirimi olan kalemlerde (Cloudflare Pro, F-13) yıllık faturalama seçilsin.

### Açık soru
- 40 §9.5, KVKK için Cloudflare Regional Services'a dayanır. Bu yalnız Enterprise'da var (F-14). Enterprise gerekirse aylık maliyet nedir? Gerekmiyorsa veri yerleşimi başka nasıl sağlanır? **[HUKUK-UZMAN]**
- Huawei TR-Istanbul'da yönetilen PostgreSQL var mı ve fiyatı nedir? AWS Istanbul Local Zone'da RDS yoktur ([40-architecture.md](40-architecture.md) §9).
- Yurt içi e-posta sağlayıcısının fiyatı ve sözleşmesi ne olacak ([52-risks.md](52-risks.md) HUK-08)?

---

## 4. Gelir modelleri

### Doğrulanmış
- **Aktivite affiliate'i.**
  - Viator: %8 komisyon ve 30 gün çerez. Basic Access hemen verilir; rezervasyon viator.com'da tamamlanır ([10-api-feasibility.md](10-api-feasibility.md) A2.1).
  - GetYourGuide'ın affiliate komisyonu resmî olarak doğrulanamadı (A2.2). Civitatis %8–10 öder ama Sapanca ürünü yok (A2.4).
  - Viator'da bir Sapanca günübirlik turu var. İğneada için dört pazaryerinde de ürün yok ([20-competitors.md](20-competitors.md) §6).
- **Konaklama affiliate'i.**
  - Booking'in doğrudan programı kapandı; Demand API Managed Affiliate Partner olmayı ister (A1.1).
  - trivago MCP yalnız kişisel ve ticari olmayan kullanım içindir (A1.4).
  - Agoda %4–5 öder ama veri birleştirmeyi yasaklar (A1.3).
  - Türk OTA'larının açık programı yok (A1.7).
  - PRD konaklama affiliate'ini kapalı başlatır ([30-prd.md](30-prd.md) S-02).
- **Tesis tarafı.** 6/6 aktivite işletmesi yalnız doğrudan satıyor ([11-turkey-supply.md](11-turkey-supply.md) Özet).
- **İlkeler.**
  - İL-03: platform para tutmaz.
  - İL-06: ücretli sıralama yoktur; olursa "Reklam" etiketi taşır.
  - İL-07: affiliate açıklaması yapılır.
  - İL-12: dışarıya kapalı sistem, açık API yoktur ([30-prd.md](30-prd.md) §2).
- **Rakip fiyat referansları** ([20-competitors.md](20-competitors.md) §3–§4, §10):
  - SquadTrip: ödeme başına %6.
  - Splitwise Pro "Trip Pass".
  - park4night: ücretli listeleme yılda 0–3.000 €; park4night+ yılda 9,99 €.
  - Layla Premium: 9,99 USD/ay.
  - Roadtrippers: yılda 35,99–59,99 USD.

### Varsayım
Her model ayrıdır. "MVP'de" sütunu PRD ve 12-legal ile uyumludur.

| Model | MVP'de | Mekanizma | Birim gelir (V) | Kısıt |
| --- | --- | --- | --- | --- |
| 1. Aktivite affiliate (Viator) | **AÇIK** (AB'den; KB'de önemsiz) | Dış tıklama → viator.com → %8 komisyon | 100 USD × %8 × 0,9 ≈ 7,2 USD/rezervasyon | Pilotta ürün kıtlığı (F-68); İL-07 açıklaması |
| 2. Konaklama affiliate (Agoda, Expedia) | **KAPALI** | Dış link; veri birleştirme yok | 13.000 TL × %4 ≈ 520 TL/rezervasyon (13.000 = Phalesia glamping 2 gece, [11-turkey-supply.md](11-turkey-supply.md) §3) | S-02, HUK-03, HUK-06; Booking ve trivago kapalı |
| 3. Platform içi rezervasyon | **ERTELENDİ** | Tahsilat + komisyon; acenta | ≈ 1.000 TL net/rezervasyon (aşağıdaki taslak) | A grubu acenta, 6563, ödeme kuruluşu; en erken AB + 2 çeyrek (50 §12) **[HUKUK-UZMAN]** |
| 4. B2B SaaS (tesis paneli, talep yönetimi) | **KAPALI** (operatör paneli AB + 2 çeyrek) | Aylık abonelik; **sıralamaya etkisi yok** (İL-06) | 750 / 1.500 / 3.000 TL/tesis/ay (2026) | Pilot evren 80–120 tesis; ödeme istekliliği bilinmiyor ([11-turkey-supply.md](11-turkey-supply.md) §5) |
| 5. Grup premium (Trip Pass) | **KAPALI** | Plan başına süreli premium; platform kendi hizmetini satar, grup parasını tutmaz (İL-03) | 199 TL/plan (2026) | Mağaza ve ödeme altyapısı; İL-03 yorumu **[HUKUK-UZMAN]** |
| 6. Sponsorlu içerik | **KAPALI** | Tesis ya da marka sponsorluğu | — | İL-06 ile çatışır; açılırsa yalnız "Reklam" etiketli ve sıralama dışı |
| 7. Veri / API lisanslama | **KAPALI** | Doğrulanmış veri setinin satışı | — | İL-12 ile çatışır; tesis ve OSM lisansları (ODbL) ayrıca engel olabilir |

**Affiliate hunisi (model 1).** Aylık gelir = karar/ay × dış tıklama/karar (F-67) × affiliate kapsama oranı (F-68) × dönüşüm (F-69) × rezervasyon tutarı (F-70) × %8 × (1 − iptal). Nakit 2 ay gecikmeyle gelir (F-71).

**Platform içi rezervasyon taslağı (model 3; yalnız birim ekonomi, nakit modelinde yok).**

| Kalem | Değer (V) | Not |
| --- | --- | --- |
| Rezervasyon tutarı | 13.000 TL | Glamping 2 gece, gözlenen fiyat ₺6.000–7.000/gece ([11-turkey-supply.md](11-turkey-supply.md) §3) |
| Komisyon oranı | %10–15 | Kaynak yok; tesisin kabulü bilinmiyor |
| Brüt komisyon | 1.300–1.950 TL | |
| Ödeme kuruluşu maliyeti | GMV'nin %2–3'ü (260–390 TL) | Fiyat doğrulanmadı |
| Destek, iade, ters ibraz | 150–300 TL | V |
| **Net katkı** | **≈ 800–1.400 TL** (tabloda ≈ 1.000) | Acenta teminatı (2026 tutarı doğrulanamadı, [12-legal.md](12-legal.md) §3), ETBİS ve %1 tevkifat akışı ([12-legal.md](12-legal.md) §2) hariç **[HUKUK-UZMAN]** |

### Öneri
- **MVP gelir planı.** MVP'de gelir planı sıfıra yakın kurulsun ([52-risks.md](52-risks.md) FIN-01). Affiliate yalnız "sinyal" olarak ölçülsün: K-31 dış tıklama/karar ve affiliate kapsama oranı.
- **İlk gelir testi.** Ödeme gerektirmeyen tesis tarafı model 4 olsun.
  - KB sırasında ≥ 10 tesisle ücret ve niyet görüşmesi yapılsın. Ücretsiz listeleme mevcut haliyle kalsın.
  - Ücretli katman yalnız talep yönetimi araçlarını içersin; sıralamayı etkilemesin (İL-06).
- **Model 5.** Mağaza içi satın alma ile açılabilir. Bunun için İL-03 yorumu avukata sorulsun.
- **Model 3.** 50 §12 tetikleyicileri sağlanmadan açılmasın.
- **Model 6 ve 7.** İlkelerle çatıştığı için gelir planına girmesin.

### Açık soru
- Tesisler ayda ne öder: listeleme mi, talep başına ücret mi, abonelik mi ([11-turkey-supply.md](11-turkey-supply.md) §5)?
- Viator'ın Sapanca ürününün fiyatı ve komisyona esas tutarı nedir? Ürün sayısı artıyor mu?
- GetYourGuide affiliate komisyonu resmî olarak nedir? Eklenirse kapsama oranı ne kadar artar?
- Trip Pass tipi ücretli plan İL-03 ve 6493 açısından sorunsuz mu? **[HUKUK-UZMAN]**

---

## 5. Gelir senaryoları

### Doğrulanmış
- **North Star.** Haftalık karara bağlanan grup planı sayısıdır. Ölçüt: kilitli plan ve ≥ 3 "Geliyorum" ([30-prd.md](30-prd.md) §13).
- **PRD hipotezleri.**
  - KB 4. haftada ≥ 3 karar/hafta, 10. haftada ≥ 8 karar/hafta.
  - Karar başına yeni katılımcı ≥ 4.
  - Karar başına dış tıklama ≥ 2 ([30-prd.md](30-prd.md) §13–§14).
- **Davet dalgaları.** ≈ 60 organizatör ve 300–500 kişi hedeflenir. KB süresi P50'de 10, P85'te 14 haftadır ([50-roadmap.md](50-roadmap.md) §8, §10).
- **Sezon.**
  - B'nin AB'si 2028 yazına denk gelir.
  - A'nın AB'si kışa düşer; ilk tam yaz 2029'dur ([50-roadmap.md](50-roadmap.md) §8).

### Varsayım
Bütün oranlar **V**'dir. Dış kaynakla kıyaslanacak bir ölçü bulunmadı; değerler doğrulanamadı.

- **KB.** NS, KB başından 10. haftaya kadar doğrusal artar, AB'ye kadar sabit kalır:
  - Düşük: 3 (PRD eşiğinin altı).
  - Orta: 8 (PRD hipotezi).
  - Yüksek: 12.
- **AB'den sonra aylık büyüme.**
  - Düşük: %5 (yalnız organik).
  - Orta: ilk 6 ay %12, sonra %7. Grup döngüsü çalışır ama iki bölge ve 80–120 tesis tavanı vardır.
  - Yüksek: ilk 6 ay %22, sonra %12. Güçlü davet döngüsü ve yaz etkisi.
- **Mevsim.** Mevsim çarpanı (F-64) aylık karar sayısına uygulanır.
- **Tavan.** Bölgesel arz tavanı modellenmedi. Yüksek senaryo bu yüzden iyimser kalır.

**B takvimiyle büyüme ve affiliate geliri.**

| Senaryo | NS KB 4. hafta | NS KB 10. hafta | NS AB+6 (mevsimsiz) | NS AB+12 (mevsimsiz) | Karar/ay AB+12 | MAU AB+12 | Affiliate geliri AB+12 ayı (USD) | AB+12'ye toplam gelir (TL) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Düşük | 1,2 | 3 | 4,0 | 5,4 | 30 | 447 | 0,03 | 13 |
| Orta | 3,2 | 8 | 15,8 | 23,7 | 111 | 1.665 | 2,40 | 1.009 |
| Yüksek | 4,8 | 12 | 39,6 | 78,1 | 366 | 5.488 | 63,23 | 17.767 |

- **Orta.** AB+12'de ≈ 1.665 MAU vardır. 42 §10'un 2.000 MAU varsayımıyla aynı büyüklüktedir.
- **Gelir.** Dokuz senaryonun hiçbirinde affiliate geliri giderin %1'ini geçmez (§8).

### Öneri
- **Ölçümün tetiği.** Senaryolar KB'nin 4. ve 8. haftasında gerçek NS ile değiştirilsin. Düşük senaryonun KB değeri (10. haftada 3) PRD'nin durdurma eşiğine yakındır. Bu durumda §11'deki dur/pivot kuralı işler.
- **Kapsama oranı.** Affiliate kapsama oranı, KB'de ayrı bir metrik olarak ölçülsün: affiliate etiketli dış tıklama / tüm dış tıklama.

### Açık soru
- Bölgesel arz tavanı (iki bölgede 80–120 tesis) yüksek senaryoyu ne zaman durdurur?
- 3. bölge ne zaman açılır ([11-turkey-supply.md](11-turkey-supply.md) §6)? Bu, ekip ve veri maliyetini nasıl değiştirir?

---

## 6. 3×3 sonuç matrisi

### Doğrulanmış
Modelin iç doğrulaması (python, 11.12.2026):
- **Kalem toplamı.** Her ayda kalem toplamı toplam gidere eşittir. Aylık net akışların toplamı kümülatif açığa eşittir.
- **Elle kontrol.** B orta, Mart 2027 ekip maliyeti: 662.658 TL (elle) = 662.658 TL (model).
- **Kümülatif açık.** Her senaryoda monoton artar. Bu yüzden en düşük nakit noktası AB+12 ayıdır.
- **Kişi-ay.** KB'ye kadar kişi-ay 50 §8 ile örtüşür:

| Ekip | Model, KB'ye kişi-ay P50 (toplam / geliştirici) | Model P85 | 50 §8 (P50–P85) |
| --- | --- | --- | --- |
| A | 31,0 / 20,9 | 35,3 / 24,4 | 31–35 / 21–24 |
| B | 36,2 / 27,1 | 40,9 / 31,3 | 36–41 / 27–31 |
| C | 54,3 / 33,1 | 62,3 / 37,9 | 54–62 / 33–38 |

### Varsayım
**Özet (V).**
- "Önerilen finansman", AB+12 açığına AB+12 ayı yakımının 6 katı eklenerek bulunur (F-72).
- "Kurucu maaşsız" sütunu Dev-1 ve ürün sahibi için ücret yazmaz. C'de yalnız Dev-1 kurucudur.

| Ekip | Senaryo | AB ayı | AB+12 ayı | AB'ye kümülatif açık (M TL) | AB+12'ye kümülatif açık (M TL) | AB+12'ye (bin USD) | Geliştirme dönemi aylık yakım (M TL) | AB+12 ayı yakım (M TL) | Önerilen finansman: açık + 6 ay tampon (M TL) | Kurucu maaşsız, AB+12'ye (M TL) |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | Düşük | Nis 2029 | Nis 2030 | 24,8 | **46,3** | 578 | 0,67 | 1,92 | 57,8 | 22,5 |
| A | Orta | Ara 2028 | Ara 2029 | 14,1 | **27,2** | 395 | 0,47 | 1,09 | 33,7 | 12,7 |
| A | Yüksek | Ara 2028 | Ara 2029 | 9,8 | **18,5** | 286 | 0,34 | 0,72 | 22,8 | 8,0 |
| B | Düşük | Ağu 2028 | Ağu 2029 | 25,3 | **49,6** | 677 | 1,02 | 2,15 | 62,6 | 31,8 |
| B | Orta | May 2028 | May 2029 | 15,1 | **30,6** | 470 | 0,71 | 1,38 | 38,9 | 19,3 |
| B | Yüksek | May 2028 | May 2029 | 10,7 | **21,2** | 342 | 0,52 | 0,92 | 26,7 | 13,0 |
| C | Düşük | May 2028 | May 2029 | 31,5 | **64,2** | 902 | 1,60 | 3,01 | 82,3 | 51,6 |
| C | Orta | Mar 2028 | Mar 2029 | 19,5 | **41,1** | 640 | 1,18 | 1,97 | 52,9 | 32,9 |
| C | Yüksek | Mar 2028 | Mar 2029 | 14,2 | **29,2** | 476 | 0,89 | 1,33 | 37,2 | 23,2 |

**Sabit tarihe kümülatif açık (orta, M TL).** Ekipleri aynı takvim gününde karşılaştırır.

| Tarih (ay sonu) | A orta (M TL) | B orta (M TL) | C orta (M TL) | Not |
| --- | ---: | ---: | ---: | --- |
| Ara 2027 | 5,8 | 9,0 | 14,5 |  |
| May 2028 | 8,3 | 15,1 | 22,9 | B açık beta ayı |
| Ara 2028 | 14,1 | 23,7 | 35,2 | A açık beta ayı |
| May 2029 | 19,6 | 30,6 | — | B AB+12 |

**Aylık tablolar.**
- Net, o ayın nakit çıkışıdır: gider eksi gelir.
- Küm., kümülatif açıktır.
- Değerler M TL'dir.
- dş = düşük, or = orta, yk = yüksek. Orta ve yüksek aynı takvimdedir (P50); düşük P85'tir.

A — 1 geliştirici:

| Ay | Faz (dş) | Net dş | Küm. dş | Faz (or/yk) | Net or | Küm. or | Net yk | Küm. yk |
| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| Ara 2026 | G | 0,10 | 0,1 | G | 0,08 | 0,1 | 0,06 | 0,1 |
| Oca 2027 | G | 0,94 | 1,0 | G | 0,62 | 0,7 | 0,44 | 0,5 |
| Şub 2027 | G | 1,03 | 2,1 | G | 0,68 | 1,4 | 0,49 | 1,0 |
| Mar 2027 | G | 0,98 | 3,1 | G | 0,65 | 2,0 | 0,46 | 1,4 |
| Nis 2027 | G | 0,62 | 3,7 | G | 0,45 | 2,5 | 0,33 | 1,8 |
| May 2027 | G | 0,53 | 4,2 | G | 0,38 | 2,9 | 0,29 | 2,1 |
| Haz 2027 | G | 0,53 | 4,7 | G | 0,38 | 3,2 | 0,29 | 2,3 |
| Tem 2027 | G | 0,53 | 5,3 | G | 0,38 | 3,6 | 0,29 | 2,6 |
| Ağu 2027 | G | 0,62 | 5,9 | G | 0,45 | 4,1 | 0,33 | 3,0 |
| Eyl 2027 | G | 0,62 | 6,5 | G | 0,45 | 4,5 | 0,33 | 3,3 |
| Eki 2027 | G | 0,63 | 7,1 | G | 0,45 | 5,0 | 0,33 | 3,6 |
| Kas 2027 | G | 0,54 | 7,7 | G | 0,39 | 5,4 | 0,30 | 3,9 |
| Ara 2027 | G | 0,53 | 8,2 | G | 0,39 | 5,8 | 0,29 | 4,2 |
| Oca 2028 | G | 0,66 | 8,9 | G | 0,46 | 6,2 | 0,32 | 4,5 |
| Şub 2028 | G | 0,66 | 9,5 | G | 0,46 | 6,7 | 0,32 | 4,8 |
| Mar 2028 | G | 0,67 | 10,2 | G | 0,46 | 7,1 | 0,32 | 5,2 |
| Nis 2028 | G | 0,67 | 10,9 | G | 0,61 | 7,7 | 0,45 | 5,6 |
| May 2028 | G | 0,67 | 11,5 | G | 0,53 | 8,3 | 0,38 | 6,0 |
| Haz 2028 | G | 0,67 | 12,2 | G | 0,53 | 8,8 | 0,38 | 6,4 |
| Tem 2028 | G | 0,83 | 13,0 | G | 0,63 | 9,4 | 0,43 | 6,8 |
| Ağu 2028 | G | 0,79 | 13,8 | İA | 1,37 | 10,8 | 0,81 | 7,6 |
| Eyl 2028 | G | 0,79 | 14,6 | İA | 0,71 | 11,5 | 0,46 | 8,1 |
| Eki 2028 | G | 0,92 | 15,5 | KB | 0,80 | 12,3 | 0,54 | 8,6 |
| Kas 2028 | İA | 2,44 | 18,0 | KB | 0,80 | 13,1 | 0,55 | 9,2 |
| Ara 2028 | İA | 1,10 | 19,1 | AB | 0,96 | 14,1 | 0,66 | 9,8 |
| Oca 2029 | KB | 1,36 | 20,4 | AB+1 | 1,07 | 15,1 | 0,71 | 10,5 |
| Şub 2029 | KB | 1,36 | 21,8 | AB+2 | 1,07 | 16,2 | 0,71 | 11,2 |
| Mar 2029 | KB | 1,37 | 23,1 | AB+3 | 1,07 | 17,3 | 0,71 | 11,9 |
| Nis 2029 | AB | 1,67 | 24,8 | AB+4 | 1,14 | 18,4 | 0,75 | 12,7 |
| May 2029 | AB+1 | 1,67 | 26,5 | AB+5 | 1,16 | 19,6 | 0,76 | 13,5 |
| Haz 2029 | AB+2 | 1,68 | 28,2 | AB+6 | 1,08 | 20,7 | 0,71 | 14,2 |
| Tem 2029 | AB+3 | 1,69 | 29,9 | AB+7 | 1,08 | 21,7 | 0,71 | 14,9 |
| Ağu 2029 | AB+4 | 1,81 | 31,7 | AB+8 | 1,08 | 22,8 | 0,71 | 15,6 |
| Eyl 2029 | AB+5 | 1,83 | 33,5 | AB+9 | 1,08 | 23,9 | 0,71 | 16,3 |
| Eki 2029 | AB+6 | 1,71 | 35,2 | AB+10 | 1,09 | 25,0 | 0,71 | 17,0 |
| Kas 2029 | AB+7 | 1,71 | 36,9 | AB+11 | 1,09 | 26,1 | 0,71 | 17,7 |
| Ara 2029 | AB+8 | 1,72 | 38,6 | AB+12 | 1,09 | 27,2 | 0,72 | 18,5 |
| Oca 2030 | AB+9 | 1,91 | 40,5 | — |  |  |  |  |
| Şub 2030 | AB+10 | 1,91 | 42,4 | — |  |  |  |  |
| Mar 2030 | AB+11 | 1,92 | 44,4 | — |  |  |  |  |
| Nis 2030 | AB+12 | 1,92 | 46,3 | — |  |  |  |  |

B — 2 geliştirici:

| Ay | Faz (dş) | Net dş | Küm. dş | Faz (or/yk) | Net or | Küm. or | Net yk | Küm. yk |
| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| Ara 2026 | G | 0,11 | 0,1 | G | 0,09 | 0,1 | 0,07 | 0,1 |
| Oca 2027 | G | 1,05 | 1,2 | G | 0,69 | 0,8 | 0,49 | 0,6 |
| Şub 2027 | G | 1,57 | 2,7 | G | 1,11 | 1,9 | 0,83 | 1,4 |
| Mar 2027 | G | 1,38 | 4,1 | G | 0,94 | 2,8 | 0,67 | 2,1 |
| Nis 2027 | G | 1,02 | 5,1 | G | 0,74 | 3,6 | 0,54 | 2,6 |
| May 2027 | G | 1,02 | 6,2 | G | 0,74 | 4,3 | 0,54 | 3,1 |
| Haz 2027 | G | 0,83 | 7,0 | G | 0,61 | 4,9 | 0,45 | 3,6 |
| Tem 2027 | G | 0,83 | 7,8 | G | 0,61 | 5,5 | 0,45 | 4,0 |
| Ağu 2027 | G | 0,83 | 8,6 | G | 0,61 | 6,1 | 0,46 | 4,5 |
| Eyl 2027 | G | 0,83 | 9,5 | G | 0,73 | 6,9 | 0,56 | 5,1 |
| Eki 2027 | G | 0,83 | 10,3 | G | 0,67 | 7,5 | 0,50 | 5,6 |
| Kas 2027 | G | 0,99 | 11,3 | G | 0,68 | 8,2 | 0,51 | 6,1 |
| Ara 2027 | G | 0,92 | 12,2 | G | 0,76 | 9,0 | 0,55 | 6,6 |
| Oca 2028 | G | 1,16 | 13,4 | İA | 1,63 | 10,6 | 1,00 | 7,6 |
| Şub 2028 | G | 1,29 | 14,7 | İA | 1,04 | 11,7 | 0,69 | 8,3 |
| Mar 2028 | G | 1,38 | 16,0 | KB | 1,13 | 12,8 | 0,78 | 9,1 |
| Nis 2028 | İA | 2,77 | 18,8 | KB | 1,06 | 13,9 | 0,74 | 9,8 |
| May 2028 | KB | 1,64 | 20,5 | AB | 1,21 | 15,1 | 0,84 | 10,7 |
| Haz 2028 | KB | 1,54 | 22,0 | AB+1 | 1,22 | 16,3 | 0,84 | 11,5 |
| Tem 2028 | KB | 1,54 | 23,5 | AB+2 | 1,22 | 17,5 | 0,84 | 12,4 |
| Ağu 2028 | AB | 1,79 | 25,3 | AB+3 | 1,22 | 18,7 | 0,85 | 13,2 |
| Eyl 2028 | AB+1 | 1,80 | 27,1 | AB+4 | 1,23 | 20,0 | 0,85 | 14,1 |
| Eki 2028 | AB+2 | 1,81 | 28,9 | AB+5 | 1,23 | 21,2 | 0,85 | 14,9 |
| Kas 2028 | AB+3 | 1,82 | 30,8 | AB+6 | 1,23 | 22,4 | 0,85 | 15,8 |
| Ara 2028 | AB+4 | 1,83 | 32,6 | AB+7 | 1,24 | 23,7 | 0,85 | 16,6 |
| Oca 2029 | AB+5 | 2,11 | 34,7 | AB+8 | 1,38 | 25,0 | 0,92 | 17,5 |
| Şub 2029 | AB+6 | 2,11 | 36,8 | AB+9 | 1,38 | 26,4 | 0,92 | 18,4 |
| Mar 2029 | AB+7 | 2,12 | 38,9 | AB+10 | 1,39 | 27,8 | 0,93 | 19,4 |
| Nis 2029 | AB+8 | 2,13 | 41,0 | AB+11 | 1,38 | 29,2 | 0,92 | 20,3 |
| May 2029 | AB+9 | 2,14 | 43,2 | AB+12 | 1,38 | 30,6 | 0,92 | 21,2 |
| Haz 2029 | AB+10 | 2,14 | 45,3 | — |  |  |  |  |
| Tem 2029 | AB+11 | 2,15 | 47,5 | — |  |  |  |  |
| Ağu 2029 | AB+12 | 2,15 | 49,6 | — |  |  |  |  |

C — 5 kişi:

| Ay | Faz (dş) | Net dş | Küm. dş | Faz (or/yk) | Net or | Küm. or | Net yk | Küm. yk |
| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| Ara 2026 | G | 0,09 | 0,1 | G | 0,07 | 0,1 | 0,05 | 0,1 |
| Oca 2027 | G | 0,78 | 0,9 | G | 0,51 | 0,6 | 0,35 | 0,4 |
| Şub 2027 | G | 1,78 | 2,6 | G | 1,31 | 1,9 | 1,02 | 1,4 |
| Mar 2027 | G | 2,07 | 4,7 | G | 1,52 | 3,4 | 1,16 | 2,6 |
| Nis 2027 | G | 1,50 | 6,2 | G | 1,11 | 4,5 | 0,84 | 3,4 |
| May 2027 | G | 1,50 | 7,7 | G | 1,11 | 5,6 | 0,84 | 4,3 |
| Haz 2027 | G | 1,50 | 9,2 | G | 1,11 | 6,7 | 0,84 | 5,1 |
| Tem 2027 | G | 1,50 | 10,7 | G | 1,13 | 7,9 | 0,85 | 6,0 |
| Ağu 2027 | G | 1,53 | 12,2 | G | 1,14 | 9,0 | 0,85 | 6,8 |
| Eyl 2027 | G | 1,53 | 13,8 | G | 1,14 | 10,1 | 0,85 | 7,7 |
| Eki 2027 | G | 1,54 | 15,3 | G | 1,21 | 11,4 | 0,90 | 8,6 |
| Kas 2027 | G | 1,65 | 17,0 | İA | 1,85 | 13,2 | 1,25 | 9,8 |
| Ara 2027 | G | 1,71 | 18,7 | İA | 1,29 | 14,5 | 0,94 | 10,7 |
| Oca 2028 | İA | 3,43 | 22,1 | KB | 1,62 | 16,1 | 1,14 | 11,9 |
| Şub 2028 | KB | 2,30 | 24,4 | KB | 1,61 | 17,7 | 1,13 | 13,0 |
| Mar 2028 | KB | 2,30 | 26,7 | AB | 1,73 | 19,5 | 1,22 | 14,2 |
| Nis 2028 | KB | 2,30 | 29,0 | AB+1 | 1,73 | 21,2 | 1,22 | 15,4 |
| May 2028 | AB | 2,50 | 31,5 | AB+2 | 1,74 | 22,9 | 1,22 | 16,7 |
| Haz 2028 | AB+1 | 2,51 | 34,0 | AB+3 | 1,74 | 24,7 | 1,22 | 17,9 |
| Tem 2028 | AB+2 | 2,52 | 36,5 | AB+4 | 1,74 | 26,4 | 1,22 | 19,1 |
| Ağu 2028 | AB+3 | 2,52 | 39,1 | AB+5 | 1,74 | 28,2 | 1,22 | 20,3 |
| Eyl 2028 | AB+4 | 2,53 | 41,6 | AB+6 | 1,75 | 29,9 | 1,22 | 21,6 |
| Eki 2028 | AB+5 | 2,54 | 44,1 | AB+7 | 1,75 | 31,7 | 1,23 | 22,8 |
| Kas 2028 | AB+6 | 2,55 | 46,7 | AB+8 | 1,75 | 33,4 | 1,23 | 24,0 |
| Ara 2028 | AB+7 | 2,56 | 49,2 | AB+9 | 1,76 | 35,2 | 1,23 | 25,2 |
| Oca 2029 | AB+8 | 2,98 | 52,2 | AB+10 | 1,98 | 37,1 | 1,33 | 26,6 |
| Şub 2029 | AB+9 | 3,00 | 55,2 | AB+11 | 1,97 | 39,1 | 1,33 | 27,9 |
| Mar 2029 | AB+10 | 2,99 | 58,2 | AB+12 | 1,97 | 41,1 | 1,33 | 29,2 |
| Nis 2029 | AB+11 | 3,00 | 61,2 | — |  |  |  |  |
| May 2029 | AB+12 | 3,01 | 64,2 | — |  |  |  |  |

### Öneri
- **Finansmanı dilimle.** Dilim 1, AB'ye kadar: B orta 15,1 M TL, düşük 25,3 M TL. Dilim 2, AB → AB+12 ve tampon: koşulludur.
- **Dilim 2'nin koşulu.** KB'de NS ≥ 8/hafta ve dış tıklama/karar ≥ 2 (§11).
- **Runway kuralı.** Runway her ay "kalan nakit / son 3 ayın ortalama yakımı" ile hesaplansın. 6 ayın altına inerse K-33 kırmızı olur ([52-risks.md](52-risks.md) §10).

### Açık soru
- Düşük senaryonun takvimi (P85) gerçekleşirse ikinci dilim kimden ve hangi metrikle alınacak?
- Yüksek senaryonun alt maliyet bandı (ücretler ve barındırma) gerçekçi mi? İlk iş teklifleri bunu gösterecek (EKP-04).

---

## 7. Duyarlılık

### Doğrulanmış
- **Kur.** USD/TRY bir yılda %20 arttı (F-01, F-03). [52-risks.md](52-risks.md) FIN-02 bu riski izler; K-32 eşiği aylık %5'tir.
- **LLM.** Haiku ile toplam LLM gideri ayda ≈ 6 USD'dir (2.000 MAU). Anlatım Sonnet'te kalırsa ≈ 73 USD'dir ([42-ai-architecture.md](42-ai-architecture.md) §10).

### Varsayım
**Tornado: B orta, AB+12 kümülatif açığı (taban 30,6 M TL; V).** Her satırda yalnız bir değişken oynatıldı. İlk 8 satır "en etkili 8 değişken"dir.

| Sıra | Değişken | Düşük uç (M TL) | Yüksek uç (M TL) | Aralık (M TL) | Tabana göre | Çubuk |
| ---: | --- | ---: | ---: | ---: | --- | --- |
| 1 | Kurucu maaşı (Dev-1 + ürün sahibi ödenmez / ödenir) | 19,3 | 30,6 | 11,2 | -11,2 / +0,0 | ████████████████████ |
| 2 | Ücret seviyesi (bütün roller, alt/üst bant) | 26,3 | 36,0 | 9,7 | -4,3 / +5,4 | █████████████████ |
| 3 | Ücret/fiyat artış yolu (alt/üst) | 28,2 | 33,2 | 4,9 | -2,3 / +2,6 | █████████ |
| 4 | Takvim (AI çarpanı 1,25 / P85) | 28,7 | 33,5 | 4,8 | -1,9 / +2,9 | █████████ |
| 5 | Pazarlama bütçesi (×0,5 / ×2) | 29,5 | 32,8 | 3,3 | -1,1 / +2,2 | ██████ |
| 6 | Altyapı fiyatı (alt/üst bant) | 29,3 | 32,6 | 3,3 | -1,2 / +2,0 | ██████ |
| 7 | Hukuk + sızma testi (alt/üst) | 29,4 | 32,0 | 2,7 | -1,2 / +1,5 | █████ |
| 8 | USD/TRY yolu (alt/üst) | 30,3 | 31,1 | 0,7 | -0,2 / +0,5 | █ |
| 9 | Muhasebe ve şirket gideri (alt/üst) | 30,3 | 31,0 | 0,6 | -0,2 / +0,4 | █ |
| 10 | İşveren SGK indirimi (var / yok) | 30,6 | 30,9 | 0,3 | +0,0 / +0,3 | █ |
| 11 | LLM (AI kapalı / Sonnet anlatım) | 30,5 | 30,6 | 0,1 | -0,1 / +0,0 | █ |
| 12 | Affiliate gelir hunisi (yüksek / düşük) | 30,5 | 30,6 | 0,0 | -0,0 / +-0,0 | █ |

- **Kalan değişkenlerin etkisi küçüktür:** Muhasebe ve şirket gideri (alt/üst) (0,61 M TL), İşveren SGK indirimi (var / yok) (0,32 M TL), LLM (AI kapalı / Sonnet anlatım) (0,11 M TL), Affiliate gelir hunisi (yüksek / düşük) (0,01 M TL).
- **Kur şoku.** USD/TRY, KB ayında orta yolun %30 ya da %50 üstüne sıçrar ve öyle kalır. Yalnız USD kalemler etkilenir; şokun enflasyon üzerinden ücrete geçişi modellenmedi.

| Ekip (orta) | Taban AB+12 açık (M TL) | +%30 şok KB ayında | Fark | +%50 şok KB ayında | Fark | USD kalemlerin taban payı |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 27,2 | 28,3 | +1,09 | 29,0 | +1,82 | %14 |
| B | 30,6 | 31,6 | +1,08 | 32,4 | +1,81 | %12 |
| C | 41,1 | 42,2 | +1,12 | 43,0 | +1,86 | %9 |

- **LLM varyantları.** AB+12'ye toplam LLM gideri:

| Ekip (orta) | AI kapalı: LLM toplamı (TL) | Haiku (taban): LLM toplamı (TL) | Sonnet anlatım: LLM toplamı (TL) | Haiku: AB+12 ayı LLM (USD) | Sonnet: AB+12 ayı LLM (USD) | Haiku'nun toplam gidere oranı |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 0 | 46.538 | 78.123 | 48,2 | 93,7 | %0,17 |
| B | 0 | 57.680 | 88.912 | 49,2 | 104,7 | %0,19 |
| C | 0 | 61.493 | 91.685 | 48,2 | 93,7 | %0,15 |

- **Birim etkiler (B orta, AB+12'ye).**
  - Her 1.000 USD/ay'lık ek altyapı ya da Cloudflare Enterprise (DLS) maliyeti, iç alfadan itibaren açığı +1,42 M TL artırır.
  - Bordroda %10'luk düşüş (ör. teknokent ya da Ar-Ge teşviki; tutarı bu turda doğrulanmadı) açığı −1,93 M TL azaltır.
  - B+ (B + tam zamanlı ürün/tasarım, aynı takvim) açığı +7,18 M TL artırır; toplam 37,7 M TL olur.

### Öneri
- **Önce dört girdiyi kapat.** Kurucu maaşı, ücret bandı, takvim ve ücret artış yolu en etkili dört değişkendir. Bütçe kararı bunlar netleşmeden verilmesin.
- **Takvimi koru.** Takvim kayması B'de AB'ye kadar ≈ 2,4 M TL ekler (P85 − P50). Kapsam vanası (50 §14) takvimi koruyorsa finansal olarak doğrudur.
- **AI kapsamı.** AI'yı kapatmak nakit sağlamaz. AI kapsamı yalnız takvim, risk ve ürün değeriyle tartılsın.
- **Kur.** USD kalemler küçük olduğu için kur riski düşüktür. Yine de barındırma TL faturalı seçilirse FIN-02 daha da azalır.

### Açık soru
- Teknokent ya da Ar-Ge merkezi teşvikleri bu şirkete uygulanabilir mi? Bordroya etkisi nedir (§9)?
- B+ seçeneği takvimi 0,5–1 ay kısaltırsa ek maliyeti karşılar mı? 50 bu kısalmayı hesaplamadı.

---

## 8. Birim ekonomi

### Doğrulanmış
- **Affiliate komisyonu.** Viator'ın %8'i (F-09) MVP'deki tek komisyon oranıdır.
- **LLM birim maliyeti.** Ayrıştırma başına ≈ 449 mikro-USD, Haiku anlatım başına ≈ 195 mikro-USD ([42-ai-architecture.md](42-ai-architecture.md) §10). MAU başına aylık LLM ≈ 0,003 USD'dir (Haiku).

### Varsayım
**AB+12 ayında birim ekonomi (V).**
- Aktif plan = karar × 2,5 (F-66).
- Değişken gider yalnız LLM'dir. Altyapı ve e-posta faz bazında sabit sayıldı.
- "Gelir / gider" aylık orandır.

| Ekip · senaryo | Gider AB+12 ayı (bin TL) | Karar/ay | Aktif plan/ay | Gider / aktif plan (TL) | Gider / karar (TL) | MAU | Gider / MAU (TL) | LLM / MAU (TL) | Gelir / karar (TL) | Gelir / gider |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A · Orta | 1.091 | 91 | 227 | 4.803 | 12.007 | 1.363 | 800 | 2,84 | 1,73 | %0,0144 |
| A · Yüksek | 719 | 299 | 748 | 961 | 2.402 | 4.490 | 160 | 0,94 | 12,60 | %0,5247 |
| B · Orta | 1.385 | 111 | 278 | 4.990 | 12.474 | 1.665 | 832 | 2,23 | 1,63 | %0,0131 |
| B · Yüksek | 922 | 366 | 915 | 1.007 | 2.519 | 5.488 | 168 | 0,78 | 12,05 | %0,4784 |
| C · Orta | 1.973 | 91 | 227 | 8.690 | 21.726 | 1.363 | 1.448 | 2,63 | 1,60 | %0,0074 |
| C · Yüksek | 1.330 | 299 | 748 | 1.777 | 4.443 | 4.490 | 296 | 0,89 | 11,90 | %0,2677 |

- **Plan ve kullanıcı başına gider.** B ortada aktif plan başına gider ≈ 4.990 TL, MAU başına ≈ 832 TL'dir.
- **Karar başına gelir.** Karar başına affiliate geliri ≈ 1,63 TL'dir (kur 75,52).
- **Değişken maliyet.** Sabit gider yüksek, değişken gider çok düşüktür. Ölçek, birim maliyeti hızla düşürür; ama bu hacimde gelir modeli yoktur.
- **Affiliate kapsama oranı.** Dış tıklamaların affiliate etiketli teklife gitme payıdır. Orta senaryoda %5'tir (F-68). Bu oran %100 olsa bile orta hunide aylık gelir ≈ 20 kat artar ve yine giderin binde 3'ü civarında kalır.

**Başa baş için gereken hacim (AB+12 ayı yakımı; birim gelir 2026 fiyatı, AB+12 yılına endekslendi; V).**

| Model (MVP'de kapalı) | Birim gelir varsayımı (2026 TL, V) | A orta: gereken hacim/ay | B orta: gereken hacim/ay | C orta: gereken hacim/ay | Karşılaştırma |
| --- | --- | ---: | ---: | ---: | --- |
| B2B tesis aboneliği (İL-06: sıralamaya etkisiz) | 1.500 TL/tesis/ay | 419 ödeyen tesis | 531 ödeyen tesis | 757 ödeyen tesis | Pilot evren ≈ 80–120 tesis (bölge başına 40–60) |
| Grup premium (Trip Pass; İL-03 içinde) | 199 TL/plan | 3.155 ücretli plan | 4.006 ücretli plan | 5.708 ücretli plan | B orta AB+12: ≈ 111 karar/ay |
| Platform içi rezervasyon (ERTELENDİ) | ≈ 1.000 TL net/rezervasyon | 628 rezervasyon | 797 rezervasyon | 1.136 rezervasyon | Acenta, 6563 ve ödeme kuruluşu şartı; [HUKUK-UZMAN] |
| Konaklama affiliate (Agoda %4; kapalı) | 13.000 TL × %4 = 520 TL | 1.207 rezervasyon | 1.533 rezervasyon | 2.184 rezervasyon | S-02/HUK-03 nedeniyle kapalı |
| Aktivite affiliate (Viator %8; MVP'de açık) | 100 USD × %8 × 0,9 ≈ 7,2 USD | 1.887 rezervasyon | 2.547 rezervasyon | 3.693 rezervasyon | Mevcut huniyle ≈ 0,33 rezervasyon/ay |

### Öneri
- **Birim ekonomiyi ölç.** "Aktif plan başına gider" ve "karar başına gelir" KB'den itibaren aylık raporlansın. North Star panosuna eklensin ([30-prd.md](30-prd.md) §13).
- **Ölçek yolu.** Başa baş için ya bölge sayısı ya da tesis tarafı fiyatlama gerekir. Pilot evrenin tamamı (80–120 tesis) ödese bile B orta yakımının yalnız %15–23'ünü karşılar. Bu yüzden 3. bölge kararı gelir modeliyle birlikte verilsin.

### Açık soru
- Tesis başına bakım maliyeti nedir ([52-risks.md](52-risks.md) FIN-06)? Bölge eklemenin marjinal maliyeti, B2B gelirini aşar mı?
- Ücretli plan (Trip Pass) dönüşüm oranı nedir? Bu turda kıyaslanabilir bir kaynak bulunamadı.

---

## 9. Vergi ve muhasebe

### Doğrulanmış
- **Ücret vergisi.** 2026 ücret GV tarifesi (F-08) ile asgari ücret ve SGK oranları (F-06, F-07) bordro hesabına girer.
- **6563 tevkifatı.** Oran %1'dir (GVK 94/1-19, CK 9284, 01.01.2025'ten). Yalnız pazaryerinin tesise ödemesinde uygulanır; affiliate modelinde uygulanmaz ([12-legal.md](12-legal.md) §2).
- **Asgari sermaye.** Ltd 50.000 TL, AŞ 250.000 TL'dir (F-24, ikincil).
- **AŞ dönüşümü.** TÜBİTAK BiGG+ yatırımı için Ltd'nin AŞ'ye dönüşmesi gerekir (F-26).
- **AŞ'de sözleşmeli avukat.** AAÜT'de sözleşmeli avukat aylık asgari ücreti AŞ'ler için 58.000 TL'dir (F-21). Hangi AŞ'lerin avukat tutmak zorunda olduğu eşiğe bağlıdır. Haber başlığına göre eşik 1.250.000 TL esas sermayedir (W22); metin okunmadı, **doğrulanacak**.
- **Muhasebe tabanı.** TÜRMOB 2026 asgari ücretleri F-23'tedir.

### Varsayım
- **Şirket türü.** Ltd (V). Kuruluşu ve muhasebesi ucuzdur; avukat zorunluluğu yoktur. Yatırım turunda AŞ'ye dönüşüm gerekebilir.
- **KDV.** Gider tarafında KDV indirilemez gibi davranır (F-62). Çıkış KDV'si yoksa devreder. B ortada AB+12'ye etkisi 1,78 M TL'dir.
- **Kurumlar vergisi.** Ufukta kâr yok; kurumlar vergisi ödenmez (V). Zararlar gelecek yıllara devreder; süre ve kuralı doğrulanmadı.
- **Yurt dışı hizmet alımları.** Barındırma dışındaki USD kalemleri (LLM, Cloudflare, GitHub) için KDV sorumlu sıfatıyla ödenir. Nakit etkisi KDV satırındadır (V).
- **Kur farkları.** USD affiliate alacağından doğan kur farkı ihmal edildi (tutar küçük).

### Öneri
- **Mali müşavir.** Ocak 2027'de sözleşme yapılsın. Aşağıdaki soruların yazılı yanıtı Mart 2027 sonuna kadar alınsın. Bu sorular 12-legal'in 14. avukat sorusuyla birleştirilsin.
- **Kuruluş zamanı.** Şirket kuruluşu TÜBİTAK 1812/1512 başvuru takvimiyle birlikte planlansın (§10). Kuruluş tarihi uygunluğu etkileyebilir.

### Açık soru
Resmî kaynak bu turda okunmadığı için hepsi soru olarak yazıldı. **[HUKUK-UZMAN]** ve mali müşavir.
1. Viator'dan (yurt dışı) alınan affiliate komisyonu KDV'de hizmet ihracatı istisnası kapsamında mı (KDVK 11/1-a, 12/2)? Kullanıcı ve tur Türkiye'deyken "hizmetten yurt dışında yararlanma" şartı sağlanır mı?
2. İstisna uygulanırsa, yüklenilen KDV'nin iadesi affiliate gelirine oranla mı sınırlanır?
3. Viator ödemesinde kaynak ülkede stopaj kesilir mi? ABD vergi formu ve çifte vergilendirme anlaşması etkisi nedir?
4. Yurt dışından alınan yazılım ve bulut hizmetlerinde KDV sorumluluğu dışında kurumlar vergisi stopajı doğar mı?
5. Serbest tasarımcı ödemelerinde stopaj oranı ve fatura türü ne olmalı?
6. Kurucu ortakların SGK statüsü (müdür ortak) ve maliyeti ne olur? Kurucular bordrolu mu çalışır?
7. Teknokent (4691) ya da Ar-Ge merkezi (5746) teşvikleri bu ürün için uygulanabilir mi? Personel GV istisnası ve SGK işveren desteği ne sağlar?
8. AŞ'ye dönüşümde sözleşmeli avukat zorunluluğunun güncel eşiği nedir (W22)?
9. e-Fatura ve e-Arşiv zorunluluğu hangi tarihte başlar?
10. Platform içi rezervasyon fazında, A grubu acenta olunursa %1 tevkifat kapsamı ne olur ([12-legal.md](12-legal.md) §2)?

---

## 10. Finansman

### Doğrulanmış
- **TÜBİTAK 1812, tohum öncesi (2026-1).**
  - Mükemmeliyet Mührü alan girişimcilere %3 hisse karşılığında 1.350.000 TL yatırım yapılır. İzlemede 1.350.000 TL'ye kadar devam yatırımı istenebilir.
  - Girişimciler uygulayıcı kuruluşların hızlandırma programlarıyla başvurur.
  - 2026-1 Aşama 2 başvuruları 3 Temmuz 2026'da kapandı. Şirket kuruluşu ve sözleşme için son tarih 30 Eylül 2026 idi (W17).
- **TÜBİTAK BiGG+ tohum (1812 Aşama 3, 2026-1).**
  - Üst sınır 8 M TL'dir; fonun payı en çok %10'dur.
  - Başvurabilmek için 1512 ya da 1812 tohum öncesi projesini tamamlamış olmak gerekir. Şirket 01.01.2016'dan sonra kurulmuş olmalıdır (W18).
- **TÜBİTAK 1512.**
  - Aşama 2 en fazla 18 aydır. Üst sınır Yönetim Kurulu kararıyla çağrıda ilan edilir.
  - **2026 tutarı doğrulanamadı.**
  - Personel gideri tavanı, lisans mezunu ve ≥ 48 ay deneyimli kişide brüt asgari ücretin 4 katıdır: 2026'da 132.120 TL (W19). Modeldeki Dev-1'in 2026 işveren maliyeti 213.062 TL'dir. Desteklenebilir tutar bunun altında kalır.
- **KOSGEB Girişimci Destek Programı.** Haber kaynağına göre İş Geliştirme Desteği 2.250.000 TL'dir (bazı gruplar için +250.000), %80 oranlı ve geri ödemelidir (W20). Resmî yönerge bu turda okunmadı; **doğrulanamadı**.
- **TÜBİTAK 1507.** KOBİ Ar-Ge Başlangıç programının 2026/2 çağrısı var. Limitleri bu turda **doğrulanamadı**.

### Varsayım
**Kamu programlarının B orta ihtiyacına oranı (30,6 M TL; V).**

| Kaynak | Tutar | Payı | Not |
| --- | ---: | ---: | --- |
| 1812 tohum öncesi | 1,35 M TL | %4,4 | %3 hisse. Örtük değerleme 45,0 M TL'dir; bu programın sabit koşuludur, piyasa değerlemesi değildir |
| BiGG+ tohum (üst sınır) | 8 M TL | %26,2 | Önce 1512 ya da 1812 tamamlanmalı. En erken KB civarı |
| KOSGEB İş Geliştirme (haber) | 2,25 M TL | %7,4 | Geri ödemeli; doğrulanamadı |

- **Kamu desteği yetmez.** Kamu programları en iyi durumda ihtiyacın üçte birinden azını karşılar. Geri kalan öz kaynak ya da melek yatırımla bulunmalıdır.
- **Melek yatırım.** Tutar, değerleme ve şartlar için kaynak yok; uydurulmadı.
- **Uygunluk varsayımları (V).**
  - Kurucu ekip "teknoloji ve yenilik odaklı iş fikri" ölçütünü karşılar.
  - Şirket 2027'de kurulur.
  - 1512/1812 çağrısı 2027'de açılır; takvimi doğrulanamadı.

### Öneri
- **Dilim 1 (AB'ye kadar).** B orta 15,1 M TL. Kaynak: kurucu öz kaynağı, melek yatırım ve varsa 1812 tohum öncesi.
  - Kurucu maaşı ertelenirse AB+12'ye kadarki ihtiyaç ≈ 11 M TL azalır.
- **Dilim 2 (AB → AB+12 + tampon).** Kalan ≈ 30,6 − 15,1 M TL ve tampon.
  - Koşul: KB metrikleri (§11) ve tesis tarafı gelir sinyali.
  - Kaynak: BiGG+ tohum ya da melek turu.
- **Başvuru takvimi.** 1812/1512'nin 2027 çağrıları şirket kuruluşundan önce kontrol edilsin. Kuruluş Aralık 2026 yerine çağrıya göre ayarlanabilir.

### Açık soru
- 1512'nin ya da 1812'nin 2027 çağrısı ne zaman açılır? Tutar ve koşullar nelerdir? Şirketi önceden kurmak uygunluğu bozar mı?
- KOSGEB Girişimci Destek Programı'nın güncel (Rev.15) resmî limitleri ve "teknoloji girişimi" koşulları nelerdir?
- Kurucunun öz kaynak tavanı nedir? Kurucu ne kadar süre maaşsız çalışabilir?

---

## 11. Karar önerisi

### Doğrulanmış
- **Senaryo kararı.** PRD S-16 senaryo seçimini Kullanıcı'ya bırakır. 51'e bağlıdır ([30-prd.md](30-prd.md) S-16).
- **Takvim gerçeği.** 50'ye göre kapalı betaya varış, ilk tahminin yaklaşık üç katıdır. Kapsam vanası sırası 50 §14'tedir.
- **Risk göstergeleri.** [52-risks.md](52-risks.md) şu riskleri ve göstergeleri tanımlar:
  - FIN-01: affiliate düşük kalır.
  - FIN-04: nakit biter.
  - K-31: dış tıklama/karar.
  - K-32: aylık kur artışı.
  - K-33: runway.
  - K-34: takvim ve ekip.

### Varsayım
**Senaryo karşılaştırması (orta; V).**

| Ölçüt | A | B | C |
| --- | --- | --- | --- |
| AB ayı (P50) | Ara 2028 | May 2028 | Mar 2028 |
| AB'ye açık | 14,1 M TL | 15,1 M TL | 19,5 M TL |
| AB+12'ye açık | 27,2 M TL | 30,6 M TL | 41,1 M TL |
| Düşük senaryoda AB+12'ye | 46,3 M TL | 49,6 M TL | 64,2 M TL |
| AB+12 aylık yakım | 1,09 M TL | 1,38 M TL | 1,97 M TL |
| İlk tam yaz (AB ile) | 2029 | 2028 | 2028 |
| Bus factor | 1 | 2 (kısmi) | 2–3 |

- **B ile A.** B, A'nın AB'ye vardığı nakde çok yakın bir tutarla (≈ 1 M TL fazlasıyla) 7 ay önce AB'ye varır.
- **C ile B.** C, B'den 2 ay önce varır, ama AB'ye kadar ≈ 4,4 M TL daha fazla harcar. AB sonrası yakımı da ≈ %40 yüksektir.

### Öneri
**Karar: B ekibi, 50 §6'daki B kapsamı.**
- Kapsam: Must + web Should; AI F1 ve mobil KB sırasında.
- Finansman B ortaya göre planlansın (38,9 M TL) ve B düşükle (62,6 M TL) sınansın.
- Kapsam vanası (50 §14) takvimi korumak için kullanılsın, maliyet için değil.

**Kilometre taşı başına devam/dur ölçütleri.**

| Kilometre taşı | Tarih (B P50) | Devam koşulu | Dur, kıs ya da pivot tetiği |
| --- | --- | --- | --- |
| M0 — maliyet girdileri | 31 Mart 2027 | Barındırma teklifi ≤ üst bant (F-46); avukat paketi ≤ üst bant (F-52); 2. geliştirici teklifi kabul edildi | Teklifler üst bandın > %30 üstünde (FIN-03): 40 §9.3'ü sadeleştir. 15.01.2027'ye kadar Dev-2 yok (EKP-04): A takvimine dön |
| 3. ve 6. sprint | Mart ve Mayıs 2027 | Hız ≥ plan × 0,85 | Hız düşükse takvim P85'e çekilir; finansman düşük senaryoya göre yenilenir (TEK-12) |
| İç alfa | 31 Oca 2028 | 3 gerçek grup kararı ([30-prd.md](30-prd.md) §14) | Karar yoksa KB ertelenir. Her ay ≈ 1 M TL ek maliyet getirir (§7) |
| KB 4. hafta | Nis 2028 | NS ≥ 3; karar başına yeni katılımcı ≥ 4 | NS < 2: davet dalgasını durdur, ürünü düzelt |
| KB 8.–10. hafta | May 2028 | NS ≥ 8; dış tıklama/karar ≥ 2 (K-31); ≥ 10 tesisle ücret görüşmesi yapılmış | NS 8. haftada < 3: dur ya da pivot ([52-risks.md](52-risks.md) FIN-04, PAZ-01). Dilim 2 alınmaz |
| AB+3 | Ağu 2028 | NS büyümesi ≥ %8/ay; ≥ 10 tesisten yazılı talep (50 §12) | Gelir sinyali yoksa AB sonrası pazarlama ×0,5; yeni bölge yok |
| AB+6 | Kas 2028 | Tesis tarafı ücretli pilot ≥ 10 tesis ya da AB+12 sonrası için bağlı finansman | Runway < 6 ay ve gelir sinyali yok (K-33): kapsam dondurulur, yalnız veri işletmesi sürer |
| Sürekli | Aylık | K-32 aylık kur artışı ≤ %5 | > %5: USD kalemleri gözden geçir (FIN-02) |

**PRD S-16 için finansal görüş.**
- Kapsamı daraltmak, yalnız takvimi kısaltıyorsa nakit kazandırır. B'de her ay gecikme ≈ 0,8–1 M TL'dir.
- AI'yı ya da mobili çıkarmak doğrudan nakit kazandırmaz. AI gideri giderin %0,2'sidir; mobilin doğrudan gideri mağaza ücretleri ve tasarım günleridir.
- Ekip büyütme (C) takvimi B'ye göre yalnız ≈ 2 ay kısaltır ama AB+12 açığını ≈ 10,5 M TL artırır. Bu, orta senaryoda başa baş getirmeyen bir hızlanmadır.
- **Önerilen yanıt:** B; tek bölgeyle KB seçeneği açık tutulur; finansman dilimli.

### Açık soru
- Kullanıcı B kararını onaylıyor mu? Kurucu maaşı kararı ne?
- Dilim 2 için hangi yatırımcı ya da program hedeflenecek? KB metriklerinin eşikleri yatırımcıyla birlikte mi belirlenecek?

---

## 12. Açık sorular

### Doğrulanmış
Bu turda kapananlar:
- **Kur ve enflasyon.** 10.12.2026 kuru (F-01) ve Kasım 2026 TÜFE'si (F-04).
- **Bordro girdileri.** 2026 asgari ücret ve SGK işveren oranları (F-06, F-07) ve 2026 GV dilimleri (F-08).
- **Tarifeler.** AAÜT (F-21), TÜRKPATENT (F-22) ve TÜRMOB (F-23).
- **Cloudflare DLS.** Yalnız Enterprise'da var (F-14).
- **TÜBİTAK.** 1812 tohum öncesi ve BiGG+ tohum tutarları (F-25, F-26).

### Varsayım
Aşağıdaki sorular kapanınca §6 ve §7 yeniden hesaplanmalıdır. En büyük etki sırası, §7 tornado'sundaki sıradır.

### Öneri
Soruların sahibi ve son tarihi ([52-risks.md](52-risks.md) §11 takvimiyle uyumlu):

| No | Soru | Sahip | Son tarih |
| --- | --- | --- | --- |
| 1 | Kurucu maaşı ve ortaklık yapısı (F-73) | Kullanıcı | 31.12.2026 |
| 2 | Geliştirici ücret bandı: ilk teklif (F-42) | Kullanıcı | 15.01.2027 |
| 3 | Barındırma yazılı teklifi; Huawei'de yönetilen PG (F-46) | FS | 26.02.2027 |
| 4 | Open-Meteo ticari plan fiyatı (F-47) | FS | İA − 3 ay |
| 5 | DLS/Regional Services gerekli mi, fiyatı ne? **[HUKUK-UZMAN]** | HD + FS | 31.03.2027 |
| 6 | Sabit ücretli avukat paketi (F-52) | PO | 31.01.2027 |
| 7 | Sızma testi teklifi (F-54) | FS | İA − 8 hafta |
| 8 | KDV hizmet ihracatı, stopaj, teknokent (§9 soru 1–7) **[HUKUK-UZMAN]** / mali müşavir | PO | 31.03.2027 |
| 9 | 1512/1812 ve KOSGEB 2027 çağrıları; kuruluş zamanı (§10) | Kullanıcı | 31.01.2027 |
| 10 | Tesis ödeme istekliliği (model 4) | VO | KB 8. hafta |
| 11 | Viator Sapanca ürün fiyatı; GYG komisyonu (F-70) | FS | KB öncesi |
| 12 | 2027 asgari ücreti, SGK oranları, TÜRMOB 2027 (F-06, F-07, F-23) | FS | Ocak 2027 |

### Açık soru
- **Kurucu maaşı.** 11 M TL'lik fark yalnız Kullanıcı'nın kararıyla kapanır. Model bu karar olmadan tek bir bütçe rakamı veremez.
- **Gelir modeli.** MVP'de başa baş yoksa, AB+12'den sonraki dönem için hangi gelir modeli (B2B, premium ya da ertelenmiş platform içi rezervasyon) önceliklendirilecek? Bu soru Faz 4 sonrası ürün kararıdır.
- **Veri yerleşimi.** 40 §9.5 ile 51 arasındaki DLS maliyet belirsizliği nasıl kapanacak? Mimari değişirse 40 güncellenmelidir.
