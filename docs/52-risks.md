# 52 — Risk kaydı

Tarih: 11 Aralık 2026 · Hazırlayan: Claude · Faz 4 · Durum: İlk tur onaylandı (11.12.2026)

**Okuma notu.** Bu doküman projenin risk kaydıdır. Pazar, arz/veri, hukuk, teknik, güvenlik, AI, operasyon, finans, ekip, partner/bağımlılık ve itibar risklerini tek bir tabloda toplar, puanlar, sahiplendirir ve her biri için erken uyarı göstergesi (KRI) tanımlar. Uygulama kodu yoktur. Bütün olasılık, etki ve puan değerleri **varsayımdır (V)**; ölçülmüş değil, bu turdaki dokümanlara dayanan bir değerlendirmedir. Hukuki yorum gerektiren her nokta **[HUKUK-UZMAN]** ile işaretlidir; bu doküman hukuki görüş değildir.

**Bağlayıcı girdiler.** [30-prd.md](30-prd.md) (İL-01…İL-12, §12 NFR, §13 metrikler ve olay sözlüğü, §14 yayın kapıları, §15 bağımlılıklar, §16 S-01…S-15), [31-group-trip-journey.md](31-group-trip-journey.md) (§14, §15, §19 J-01…J-36), [40-architecture.md](40-architecture.md) (§9 barındırma, §14 güvenlik eşlemesi, §15 tehdit modeli, §18 bozulma matrisi, §19 ADR, §20 açık sorular), [41-data-model.md](41-data-model.md), [42-ai-architecture.md](42-ai-architecture.md). Faz 0/1: [01-analysis.md](01-analysis.md), [10-api-feasibility.md](10-api-feasibility.md), [11-turkey-supply.md](11-turkey-supply.md), [12-legal.md](12-legal.md), [20-competitors.md](20-competitors.md).

**Kardeş dokümanların durumu (11.12.2026).** [43-api.md](43-api.md) ve [50-roadmap.md](50-roadmap.md) yazıldı; bu kayıt ikisine bağlandı (§11.4). Takvim varsayımları (§1, §7, §8, §9, §11) 50'deki A/B/C senaryolarına göre güncellendi. [51-financials.md](51-financials.md) de yazıldı (koordinatör notu, 11.12.2026). 51'in bulguları FIN-01 ve FIN-04'ü destekliyor: MVP modelinde başa baş yok; dokuz senaryo hücresinin hepsinde affiliate geliri maliyetin %1'inin altında; B orta senaryoda açık beta + 12 aya kadar kümülatif açık ≈ 30,6 M TL (V).

**Bu turda okunan web kaynakları (hepsi erişim: 11.12.2026).**

| Kod | Kaynak | Kullanıldığı yer |
| --- | --- | --- |
| W1 | Apple, App Review Guidelines — https://developer.apple.com/app-store/review/guidelines/ | PAR-07, §5, §7 |
| W2 | Google Play Console Yardım, hesap silme şartı — https://support.google.com/googleplay/android-developer/answer/13327111 | PAR-07 |
| W3 | TCMB gösterge kurları, 10.12.2026 bülteni — https://www.tcmb.gov.tr/kurlar/today.xml | FIN-02, §10 |
| W4 | TCMB gösterge kurları, 10.12.2025 bülteni — https://www.tcmb.gov.tr/kurlar/202512/10122025.xml | FIN-02 |
| W5 | Open-Meteo, Pricing — https://open-meteo.com/en/pricing | PAR-01, FIN-03, §7 |
| RT | Red-team kataloğu, yerel CLI: `uv run --project <red-team kopyası> redteam controls --priority P0` ve aile özetleri (LOG, DAT, OPS, PKY, VDP, ASM, DSY, CLI) | §3 güvenlik satırları, §6 |

---

## 1. Yönetici özeti

### Doğrulanmış
- Kayıtta **106 risk** var: pazar 9, arz/veri 9, hukuk 16, teknik 12, güvenlik 20, AI 8, operasyon 5, finans 6, ekip 6, partner/bağımlılık 8, itibar 7 (§3).
- Hukuki yaptırımlar gerçek ve ölçülebilir:
  - Belgesiz konaklamanın tanıtımına imkân verip Bakanlık uyarısından sonra 24 saat içinde kaldırmayan platforma 2026'da **ilan başına 31.372 TL**; izinsiz konutta **konut başına 180.617 TL** ([12-legal.md](12-legal.md) §4, Risk matrisi).
  - İzinsiz ödeme hizmeti ve "ödeme kuruluşu izlenimi yaratmak" **1–3 yıl hapis** ([12-legal.md](12-legal.md) §7, 6493 md. 28).
- Arz zayıf ve görünmez:
  - Pilot örneklemde klasik kamp alanlarının **10'da 0'ı** çok kanallı; aktivite operatörlerinin kanıtı yeterli **6'sının 6'sı** yalnız doğrudan kanaldan satıyor ([11-turkey-supply.md](11-turkey-supply.md) Özet).
  - İğneada neredeyse hiçbir kanalda görünmüyor; Kampyeri.org'da Sapanca'daki 44 ilanın 2'sinde fiyat var, hiçbirinde belge no yok ([30-prd.md](30-prd.md) §1).
- Red-team kataloğunda kapalı beta öncesi zorunlu **68 P0 kontrol** var. Kod olmadığı için hiçbiri "Geçti" değil (RT; [30-prd.md](30-prd.md) NFR-04).
- AI ve döviz:
  - Ayrıştırma için seçilen modelin (Claude Haiku 5.5) en erken emeklilik tarihi **07.10.2027**; bu tarih risk ufkunun içinde ve her senaryoda kapalı betadan önce ([42-ai-architecture.md](42-ai-architecture.md) §9).
  - TCMB ABD doları döviz satış kuru 10.12.2025'te **42,5945 TL**, 10.12.2026'da **51,0954 TL**; bir yılda yaklaşık **%20** artış (W3, W4).
- Rakipler parçaları zaten yapıyor: Airbnb'nin AI ajanı 2027 ilk yarısına planlı; Google Türkçe AI Modu 18.02.2026'dan beri açılıyor; Enuygun'un MCP sunucusu var ([20-competitors.md](20-competitors.md) §11, §12).

### Varsayım
- **Risk ufku: B esas, A için +10 ay.** Kod başlangıcı T0 = 4 Ocak 2027 ([50-roadmap.md](50-roadmap.md) §1). Ufuk, Senaryo B'nin açık beta kararına kadar **18 ay** (Haziran 2028); A seçilirse A'nın P85 açık beta tarihine kadar **28 ay** (Nisan 2029; [50-roadmap.md](50-roadmap.md) §8). Koordinatör düzeltmesi (11.12.2026): önceki "+7 ay / Ocak 2029" A'nın kapalı beta tarihine denk geliyordu.
- [50-roadmap.md](50-roadmap.md) takvimi (P50–P85, hepsi V; ay sayısı T0'dan):

  | Senaryo | Ekip | Kapalı beta | Açık beta | Kişi-ay (kapalı betaya kadar) |
  | --- | --- | --- | --- | --- |
  | A | 1 geliştirici + 0,5 veri editörü + 0,25 ürün sahibi + serbest tasarımcı | 21–24 ay (Ekim 2028 – Ocak 2029) | 24–28 ay | 31–35 |
  | B (50'nin önerdiği temel senaryo) | 2 geliştirici + 0,5 veri editörü + 0,25 ürün sahibi + tasarımcı | 14–16 ay (Mart – Mayıs 2028) | 16–19 ay | 36–41 |
  | C | 3 geliştirici + 1 ürün/tasarım + 1 operasyon | 12–14 ay (Ocak – Şubat 2028) | 14–17 ay | 54–62 |

  A'da kapsam yalnız Must + PWA ve tek bölge (Sapanca–Kartepe); AI ve mobil açık betadan sonra. PRD'nin ilk tahmini (Must: 1 geliştiricide 6–8 ay, 2'de 4–5 ay) bu planın yaklaşık üçte biri; bu fark ayrı bir risk olarak kayıtta (TEK-12; PRD S-16).
- Kritik tarihler ([50-roadmap.md](50-roadmap.md) §14): barındırma yazılı teyidi (S-10) en geç **26.02.2027**; avukat görüşü en geç **31.03.2027**.
- Puanlar "dokümanlarda planlanan önlemler var ama henüz uygulanmadı" durumunu ölçer. Hedef puan, önleme adımları uygulanınca beklenen kalan risktir.
- **Puanlama tabanı Senaryo A'nın ekip yapısıdır** (1 geliştirici + yarı zamanlı veri operasyonu): en ihtiyatlı ekip. B ve C'deki puan farkları §8'de. Takvim ufku ise B'ye göre.

### Öneri

**En kritik 10 risk** (sıralama: puan, eşitlikte etki, sonra yayın kapısını engelleme).

| Sıra | Kimlik | Risk | P (V) | Neden kritik | Bugünkü ilk adım |
| --- | --- | --- | --- | --- | --- |
| 1 | PAZ-01 | Grup planı büyüme motoru olmaz | 20 | Ürünün büyüme tezi ölçülmedi; Troupe örneği ayakta değil | Grup modülü kodlanmadan önce 10 gerçek grupla "concierge" testi (V: 31.03.2027; §9 Hikâye 2) |
| 2 | ARZ-01 | Pilot bölgede yayın kapısına yetecek belgeli tesis yok | 20 | Kapı 3: bölge başına ≥ 25 belgeli konaklama; İğneada görünmez | Elle KTB sayımı ve 20 tesisle görüşme, 26.02.2027'ye kadar |
| 3 | ARZ-02 | Belge doğrulaması elle ölçeklenmez | 16 | 180 günde bir yenileme + dört göz; otomatik sorgu belirsiz | Zaman–hareket ölçümü: 10 tesisi kronometreyle doğrula |
| 4 | ARZ-05 | Veri tazeliği bozulur | 16 | Fiyat 45/90 gün, belge 180 gün SLA'ları; bakım maliyeti bilinmiyor | Tazelik panosu Must; bölge başına haftalık kapasite planı |
| 5 | ARZ-03 | Mikro tesisler belge türüne uymaz; listelenebilir evren dar | 16 | Kamping tanımı ≥ 10 ünite, bungalov ≤ %20; basit konaklama penceresi kapandı | Avukat sorusu 12; evren sayımında belge türü sütunu |
| 6 | ITB-03 | Yanlış tesis bilgisi grubu yolda bırakır | 16 | Köpek kabulü, açıklık, yol durumu; grup güveni tek olayda kaybolur | "Bu bilgi yanlış" akışı ve 24 saat düzeltme SLA'sı |
| 7 | PAZ-03 | Katılımcılar WhatsApp'tan çıkmaz; link açılır, oy verilmez | 16 | Ağ etkisi davetlinin katılımına bağlı | WhatsApp içinde tek dokunuşla oy; uygulamasız akış ölçümü |
| 8 | TEK-05 | Mimari 1 geliştirici için ağır; takvim kayar | 16 | İki API süreci, ayrı AI servisi, RLS, outbox, 68 P0 | Kapalı beta kapsamından mobil ve AI'ı çıkar (§9 Hikâye 3) |
| 9 | EKP-02 | Kurucu tükenir, odak dağılır | 16 | Ürün + veri + kod + hukuk takibi tek kişide | Haftalık kapasite sınırı; veri operasyonuna ikinci kişi |
| 10 | HUK-05 | Hazır plan + kişi başı toplam paket tur sayılır | 15 | Ürünün çekirdeği; A grubu acenta belgesi gerektirebilir | Avukat sorusu 3, en geç 31.03.2027; ihtiyatlı varsayılan: toplam yok |

**Öldürücü riskler** (etki 5; gerçekleşirse proje durur ya da çekirdek tez değişir).

| Grup | Kimlik | Risk | P (V) | Plan B var mı? |
| --- | --- | --- | --- | --- |
| Olası ve öldürücü | PAZ-01 | Grup döngüsü büyüme üretmez | 20 | Kısmen: Radar-yalnız ürün ya da tesis tarafı (B2B lead) pivotu |
| | ARZ-01 | Yeterli belgeli arz yok | 20 | Kısmen: pilot bölge değiştir ([11-turkey-supply.md](11-turkey-supply.md) §6) |
| | HUK-05 | Hazır plan paket tur sayılır | 15 | Kısmen: yalnız bileşen dökümü; ya da A grubu acentayla iş birliği |
| | FIN-04 | Sürdürülebilir gelir modeli bulunamaz, nakit biter | 15 | Hayır (yalnız erken kill kriteri) |
| | EKP-01 | Tek geliştirici ayrılır ya da uzun süre çalışamaz (bus factor = 1) | 15 | Zayıf: dokümantasyon + runbook + erişim emaneti |
| Düşük olasılıklı ama öldürücü | HUK-01 | Belgesiz ya da süresi geçmiş belgeli tesis yayında kalır | 10 | Evet: üç katmanlı yayın kuralı (41 VM-08) |
| | HUK-10 | IBAN arayüzü "ödeme hizmeti" ya da "izlenim" sayılır | 10 | Evet: LED-04 kapalı başlar |
| | TEK-07 | Veri kaybı; geri yükleme RTO'yu tutmaz | 10 | Evet: PITR + tatbikat |
| | GUV-04 | Admin hesabı ele geçirilir | 10 | Evet: SSO + MFA + zero-trust + break-glass |
| | GUV-08 | Tedarik zinciri saldırısı (bağımlılık, CI eylemi) | 10 | Evet: SHA sabitleme, imzalı build |
| | ITB-05 | Kişisel veri ihlali kamuya yansır | 10 | Kısmen: olay müdahalesi + bildirim |

**Bugün verilmesi gereken beş karar** (ayrıntı §9).
1. **Arz sayımı ve tesis görüşmesi** kodla paralel yürür ve 26.02.2027'de biter; bölge başına go/no-go eşiği ([50-roadmap.md](50-roadmap.md) §11; ARZ-01, ARZ-03, ARZ-04).
2. Grup modülü kodlanmadan önce 10 gerçek grupla **elle yürütülen grup planı testi** (V: 31.03.2027); plan başına yeni katılımcı ölçülür (PAZ-01, PAZ-03).
3. **Senaryoyu ve kapsamı seç:** takvim ve bütçe PRD tahminiyle değil, [50-roadmap.md](50-roadmap.md)'nin P85'iyle yapılır (TEK-12). B temel senaryo; A seçilirse Must + PWA + tek bölge. Her senaryoda mobil, AI ve IBAN kapalı betanın ilk sürümünde yok (TEK-05, EKP-02, HUK-07, HUK-10).
4. **Avukat görüşlerini en geç 31.03.2027'de al** ve bütçele: [12-legal.md](12-legal.md) soruları 1, 2, 3, 6, 7 ve 10 öncelikli (HUK-01…HUK-10, FIN-05).
5. **Kill ve pivot kriterlerini şimdi yaz:** kapalı betanın 8. haftasında North Star ve "plan başına yeni katılımcı" eşiği tutmazsa ne yapılacağı (FIN-04, PAZ-01).

### Açık soru
- Temel senaryo B mi (50'nin önerisi), A mı? A seçilirse risk ufku Nisan 2029'a uzar (A'nın P85 açık beta tarihi). (Sahip: PO; PRD S-16.)
- Risk kabul yetkisi kimde? Bu doküman, hukuk ve güvenlik risklerinde kabul yetkisini yalnız ürün sahibine (kullanıcı) veriyor (§2, §6).

---

## 2. Yöntem

### Doğrulanmış
- Red-team durum dili: Doğrulanacak / Geçti / Kaldı / Uygulanmaz / Risk kabul edildi / Engellendi. Kanıtsız "Geçti" yok (RT; [40-architecture.md](40-architecture.md) §14).
- PRD yayın kapısı: kapalı beta öncesi her P0 kontrol "Geçti" ya da gerekçeli "Uygulanmaz", kanıtlı ([30-prd.md](30-prd.md) NFR-04, §14 kapı 1).
- PRD koruma metrikleri (guardrail) ve olay sözlüğü KRI'ların veri kaynağıdır ([30-prd.md](30-prd.md) §13).
- [40-architecture.md](40-architecture.md) §15 tehdit modelindeki "kalan risk" nitel bir değerlendirmedir (Düşük / Orta / Yüksek); olasılık ve etki ölçülmedi.

### Varsayım
- Olasılık ve etki ölçekleri bu doküman için tanımlandı; sektör standardı değil, 5×5 matrisin yaygın bir uyarlaması.
- Bütün O, E, P ve hedef puanları **V** (varsayım). İlk gözden geçirmede (§11) ürün sahibi ve teknik lider birlikte yeniden puanlamalı.
- Ekip küçük olduğu için sahip alanında **rol** yazıldı, kişi adı yazılmadı.

### Öneri

#### 2.1 Olasılık ölçeği (O), risk ufku içinde (B: 18 ay; A: 25 ay)

| O | Ad | Tanım | Kaba aralık (V) |
| --- | --- | --- | --- |
| 1 | Çok düşük | Benzeri görülmedi; birden çok bağımsız arızanın birlikte olması gerekir | < %5 |
| 2 | Düşük | Mümkün; tasarımdaki önlemler uygulanırsa beklenmez | %5–20 |
| 3 | Orta | Benzer projelerde sık; bizde de olabilir | %20–50 |
| 4 | Yüksek | Bugünkü kanıtlar gerçekleşeceğini gösteriyor | %50–80 |
| 5 | Çok yüksek | Neredeyse kesin ya da tarihi belli (ör. model emekliliği) | > %80 |

#### 2.2 Etki ölçeği (E)

Etki, gerçekleşirse en ağır boyuta göre verilir.

| E | Ad | Takvim | Maliyet (V) | Hukuk / uyum | Kullanıcı / itibar | Veri / güvenlik |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | İhmal edilebilir | < 1 hafta | Bütçe içinde | — | Fark edilmez | Kişisel veri yok |
| 2 | Küçük | 1–4 hafta | Aylık giderin < %10'u | Düzeltilebilir uyarı | Tek tük şikâyet | İç tespit, dışa yansımaz |
| 3 | Orta | 1–3 ay ya da bir Should özelliği kapanır | Aylık giderin %10–30'u | İdari para cezası riski (tekil) | Bir grubun planı bozulur; sosyal medyada tekil şikâyet | Sınırlı kişisel veri sızıntısı, bildirim gerekebilir |
| 4 | Ciddi | 3–6 ay ya da bir yayın kapısı kapanır | Aylık giderin > %30'u | Tekrarlayan ceza, erişim engeli riski | Pilot bölgede güven kaybı | Çok kullanıcılı sızıntı; admin ya da IBAN etkilenir |
| 5 | Öldürücü | > 6 ay ya da çekirdek tez değişir | Nakit biter | Cezai sorumluluk, faaliyetten men, çekirdek özelliğin yasaklanması | Marka kurtarılamaz | Toplu ihlal, Kurul bildirimi, kamuoyu |

#### 2.3 Puan ve bantlar

- **P = O × E** (1–25).
- **Kritik:** 15–25 (kırmızı). İki haftada bir gözden geçirilir; her birinin ayrıntılı kartı var (§4).
- **Yüksek:** 10–14 (turuncu). Aylık gözden geçirilir; önleme işi yol haritasında olmalı.
- **Orta:** 5–9 (sarı). Aylık KRI ile izlenir.
- **Düşük:** 1–4 (yeşil). Çeyrekte bir bakılır.
- **Hedef:** Önleme adımları uygulanınca beklenen puan (V). Hedefe ulaşılamazsa risk ya "Risk kabul edildi" olur ya da yayın kapısı kapanır.

#### 2.4 Risk iştahı

| Kategori | İştah | Kapalı beta öncesi kural |
| --- | --- | --- |
| Hukuk (HUK) | Düşük | E = 5 olan hukuk riski için hedef ≤ 5. P ≥ 10 olan ve avukat görüşü alınmamış hukuk riski varken ilgili özellik **kapalı başlar**. |
| Güvenlik (GUV) | Düşük | P0 kontrollerin her biri "Geçti" ya da gerekçeli "Uygulanmaz" (NFR-04). Kontrolün kendisi "Risk kabul edildi" olamaz; yalnız kontrolden sonra **kalan** risk kabul edilebilir (§6). |
| Para hareketi (İL-03) | Sıfır | Para tutan, toplayan, aktaran ya da ödeme başlatan hiçbir akış yok. İstisna yok. |
| AI | Düşük–orta | AI kapalıyken ürün tam çalışır (AI-03). Hedef ≤ 6; değilse `ai.enabled=false`. |
| Arz / veri | Orta | Hedef ≤ 9; kapı 3 eşikleri sağlanmadan bölge açılmaz. |
| Teknik ve operasyon | Orta | Hedef ≤ 9; yedekten dönüş ve 24 saat kaldırma tatbik edilmiş olmalı (kapı 4). |
| Finans | Orta | Aylık harcama tavanı ve kill kriteri yazılı olmalı. |
| Pazar | Yüksek | Pazar riskleri öğrenme maliyetidir; ölçülür, ama öldürücü olanlar için tarihli karar noktası (pivot/kill) zorunlu. |
| Ekip | Orta | Bus factor > 1 için asgari önlemler (erişim emaneti, runbook) kapalı beta öncesi tamam. |

#### 2.5 Sahiplik

| Kısaltma | Rol | 1 geliştirici senaryosunda kim |
| --- | --- | --- |
| PO | Ürün sahibi / kurucu; risk kabul yetkisi | Kullanıcı |
| TL | Teknik lider | Tek geliştirici |
| GS | Güvenlik sorumlusu | Tek geliştirici (TL ile aynı kişi; çıkar çatışması not edilir) |
| VO | Veri operasyonu sorumlusu (editör/doğrulayıcı koordinasyonu) | Yarı zamanlı ikinci kişi (V) |
| HD | Hukuk danışmanı (dış) | Sözleşmeli avukat |
| FS | Finans sorumlusu | Kurucu (PO ile aynı kişi) |

- Her riskin **tek** birincil sahibi vardır. Sahip, KRI'yı izler, önleme işinin yol haritasında olmasını sağlar ve tetiklenince ilk 72 saat planını yürütür.
- PO = FS ve TL = GS çakışması 1 geliştirici senaryosunda kaçınılmaz; bu çakışma EKP-01 ve EKP-02'nin nedenlerinden biri.

#### 2.6 Gözden geçirme sıklığı

| Ne | Sıklık | Kim | Çıktı |
| --- | --- | --- | --- |
| KRI panosu (§10) | Haftalık, otomatik | TL | Eşik aşan KRI listesi |
| Kritik riskler (P ≥ 15) | İki haftada bir | PO + TL | Kart güncellemesi (§4) |
| Tam kayıt | Aylık | PO + TL + VO | Puan değişiklikleri, yeni riskler |
| Faz kapıları | Kod başlangıcı, iç alfa, kapalı beta, açık beta | PO + TL + HD | Kapı kararı ve yeniden puanlama |
| Olay tetiklemeli | Anında | Riskin sahibi | 72 saat planı (§4) |

#### 2.7 Erken uyarı göstergesi (KRI)

- KRI, riskin gerçekleşmeden önce yükseldiğini gösteren ölçülebilir bir sayıdır. Her KRI'nın tanımı, veri kaynağı, yeşil/sarı/kırmızı eşiği ve sahibi vardır (§10).
- Kaynak önceliği: (1) sunucu tarafı sayaçlar ve veritabanı görünümleri (rızadan bağımsız, kişisel veri içermez; [41-data-model.md](41-data-model.md) `platform.analytics_counter`), (2) rızaya bağlı analitik olaylar ([30-prd.md](30-prd.md) §13), (3) admin panosu, (4) dış kaynak (TCMB, sağlayıcı faturası, rakip izleme).
- Sarı eşik = sahibi inceler. Kırmızı eşik = risk "Tetiklendi" durumuna geçer ve 72 saat planı başlar.

#### 2.8 Risk durumları

`Açık` → `Azaltılıyor` → `İzleniyor` → `Kapandı`; yan dallar `Tetiklendi` (gerçekleşti, müdahale sürüyor) ve `Kabul edildi` (gerekçe, kabul eden ve geçerlilik tarihiyle). Kayıttaki 106 riskin hepsi bugün `Açık`.

#### 2.9 Riskler nasıl bulundu

1. Faz 0–3 dokümanlarındaki her **Varsayım** ve **Açık soru** başlığı tarandı; ölçülmemiş varsayımlar §7'ye, sonuçları büyük olanlar §3'e alındı.
2. [12-legal.md](12-legal.md) Risk matrisi ve "Avukata sorulacak sorular" listesi hukuk satırlarına eşlendi (§5).
3. [40-architecture.md](40-architecture.md) §15 STRIDE tablosu ve §18 bozulma matrisi güvenlik ve teknik satırlarına eşlendi (§6).
4. [31-group-trip-journey.md](31-group-trip-journey.md) §19'daki açık J-kalemleri itibar ve hukuk satırlarına bağlandı.
5. Kullanıcının istediği zorunlu başlıklar ayrıca kontrol edildi (§11 kapsama tablosu).

### Açık soru
- Etki ölçeğindeki maliyet bantları (aylık giderin yüzdesi) [51-financials.md](51-financials.md) yazılınca TL'ye çevrilmeli mi?
- Risk kabulünü PO tek başına mı verir, yoksa hukuk risklerinde HD'nin yazılı görüşü şart mı? Bu doküman "şart" öneriyor.

---
## 3. Risk kaydı (ana tablo)

### Doğrulanmış
- Her satırın "Kaynak" sütunu, dayanağın bulunduğu dokümanı ve bölümü gösterir. Faz 0/1 dokümanlarındaki web kaynaklarının erişim tarihi 10.12.2026; Faz 3 dokümanlarınınki ve bu dokümandaki W1–W5 kaynaklarınınki 11.12.2026.
- Güvenlik satırlarındaki kontrol kimlikleri red-team kataloğundan alındı; P0 listesi 68 kontrol, aile özetleri LOG, DAT, OPS, PKY, VDP, ASM, DSY ve CLI için okundu (RT, erişim: 11.12.2026). P1 olanlar satırda "(P1)" diye işaretli.
- Hukuki yaptırım tutarları [12-legal.md](12-legal.md)'den; o dokümanda da 2026 tutarları kısmen üçüncü taraf kaynaktan geliyor ve öyle işaretli.

### Varsayım
- **O, E, P ve Hedef sütunlarının hepsi V (varsayım).** P = O × E. Hedef, "Önleme" sütunu uygulanınca beklenen puandır.
- KRI sütunundaki kodlar §10'daki panoya aittir (K-01…K-40).
- Sahip sütunu §2.5'teki rollerdir.

### Öneri

Sütunlar: **Kimlik · Risk (açıklama) · Tetikleyici · O · E · P · Hedef · KRI · Önleme · Hafifletme / plan B · Sahip · Kaynak**.

#### 3.1 Pazar (R-PAZ)

| Kimlik | Risk (açıklama) | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PAZ-01 | Grup planı büyüme motoru olmaz: davet döngüsü yeni kullanıcı getirmez (plan başına yeni katılımcı < 4, misafir → hesap < %15). | Kapalı betanın 4.–8. haftasında K-10 ve K-12 hedefin altında | 4 | 5 | 20 | 12 | K-10, K-11, K-12 | Grup modülü kodlanmadan önce (V: 31.03.2027) 10 gerçek grupla elle yürütülen (concierge) test; davet akışı uygulamasız kalır; paylaşım kartı (GRP-12) | Radar-yalnız ürün; tesis tarafına talep (lead) yönlendirme modeli; grup özelliklerini sadeleştir | PO | [01](01-analysis.md) "Önerilen konumlandırma"; [20](20-competitors.md) §11; [30](30-prd.md) Yönetici özeti Varsayım, §13 |
| PAZ-02 | Soğuk başlangıç: davet kodlu beta kullanıcılarının azı grup planı açar; ağ etkisi başlamaz. | İlk 4 haftada K-07 < %5 | 3 | 4 | 12 | 8 | K-07, K-14 | Beta davetlerini organizatör profiline (PR-1, PR-4) dağıt; her plan kartında "Grupla planla" çağrısı | Kamp grupları, yürüyüş kulüpleri gibi organizatör topluluklarıyla ortak etkinlik; beta davetini grup linkine bağla | PO | [30](30-prd.md) §2, §13, §14 |
| PAZ-03 | WhatsApp statükosu: katılımcılar linki açar ama katılmaz, oy vermez; karar yine WhatsApp anketinde verilir. | K-08 < %50 ya da K-09 < %70, iki hafta üst üste | 4 | 4 | 16 | 9 | K-08, K-09 | Hesapsız web misafir akışı (GRP-03, NFR-13); az dokunuşla oy; OG kartı; WhatsApp'a hazır özet metni | Oylamayı WhatsApp anketine bırak; yalnız karar, maliyet ve defteri tut (daraltılmış grup ürünü) | PO | [20](20-competitors.md) §3.5, §12; [31](31-group-trip-journey.md) §16 |
| PAZ-04 | Küresel büyük oyuncu (Google, Airbnb, Booking) Türkiye'de sürüş menzili + hava + grup oylaması özelliğini açar. | Airbnb AI ajanının ya da Google Explore benzeri menzil + hava görünümünün Türkiye'de açılması | 3 | 4 | 12 | 9 | K-36 | Hendek veride: belge no, doğrulama tarihi, kamp/aktivite/İğneada derinliği; ilk 2 bölgeyi eksiksiz kapsa | Niş (outdoor, köpekli, kamp) ve yerel derinlik; ortaklık ya da dağıtım kanalı olarak onların ekosistemine gir | PO | [20](20-competitors.md) §11, §12 |
| PAZ-05 | Mesajlaşma ve AI asistanları (WhatsApp/Meta AI, ChatGPT grup sohbeti) planlamayı sohbetin içinde yapar; ayrı link gereksizleşir. | Meta AI'ın Türkiye'de grup planlama ya da ChatGPT'nin grup seyahat özelliği duyurusu | 3 | 4 | 12 | 9 | K-36, K-08 | "Yerine geçme, içine gir": paylaşılabilir plan kartı; doğrulanmış veri tek kaynak | Veriyi bu kanallara dağıtım (MCP/uygulama) olarak sun; kod onaya ve İL-12 istisnasına bağlı (AI-Q15) | PO | [20](20-competitors.md) §12 izleme listesi; [42](42-ai-architecture.md) Ek B |
| PAZ-06 | Türk OTA'ları (Enuygun, Tatilsepeti) ve Kampyeri.org eksiklerini kapatır: grup, mesafe filtresi, fiyat, belge no. | Rakipte mesafe filtresi ya da grup özelliği; Kampyeri'de fiyat/rezervasyon | 3 | 3 | 9 | 6 | K-36 | Kampyeri.org ve Enuygun ile ortaklık görüşmesi | Daha derin ve fiyatlı veriyle ayrış; rakip verisini izinsiz kaynak olarak kullanma | PO | [20](20-competitors.md) §12 |
| PAZ-07 | Mevsimsellik: İğneada kışın daralır; Kartepe kış, göl çevresi yaz sezonlu. Kapalı beta düşük sezona denk gelirse metrikler yanlış negatif verir. A'da kapalı beta Ekim 2028 – Ocak 2029'a, yani kışa düşüyor. | Betanın Ekim–Mart arasına düşmesi; K-15'te aydan aya > %40 düşüş | 4 | 3 | 12 | 6 | K-15, K-05 | Lansman zamanlaması [50-roadmap.md](50-roadmap.md) §11'e göre (B: açık beta Mayıs–Ağustos 2028); bayram haftasında sürüm yok; hedefleri bölge × ay bazında koy; kışın Sapanca–Kartepe bungalov ağırlığı | Değerlendirmeyi mevsime göre düzeltilmiş eşiklerle yap; 3. pilot bölge | PO | [11](11-turkey-supply.md) §1.1, §1.2, §6; [31](31-group-trip-journey.md) §1; [50](50-roadmap.md) §11 |
| PAZ-08 | "Dışarıya kapalı" politika büyümeyi yavaşlatır: davet kodu, `noindex`, SEO yok, public API yok. | Bekleme listesi büyürken aktif kullanıcı düz; organik edinim yok | 4 | 3 | 12 | 6 | K-14, K-11 | Misafir → hesap yükseltmesinde davet kodu baypası (`trips.guest_upgrade_bypasses_invite`); organizatöre davet kotası | Açık beta kararını öne çek (kapı ölçütleri sağlanırsa); bölge ve tesis sayfalarını dizine aç | PO | [30](30-prd.md) Okuma notu, İL-12, §14, ADM-09; [40](40-architecture.md) §8 |
| PAZ-09 | Persona ve değer önerisi yanlış: asıl acı fiyat/indirim çıkar; pilot bölgeler için talep hacmi küçük. | Görüşmelerde "nereye gidelim" acısının ilk üçte çıkmaması; K-13 < %25 | 3 | 4 | 12 | 8 | K-13, K-05 | 8–12 kullanıcı görüşmesi (S-13); anahtar kelime hacmi ölçümü | Konumlandırmayı köpekli/kamp nişine daralt; bölge değiştir | PO | [30](30-prd.md) §1, §2, S-13; [20](20-competitors.md) §13 |

#### 3.2 Arz ve veri (R-ARZ)

| Kimlik | Risk (açıklama) | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ARZ-01 | Pilot bölgede yayın kapısına yetecek belgeli arz yok: bölge başına ≥ 25 belgeli konaklama (fiyatı 45 günden yeni), ≥ 5 aktivite, ≥ 10 yeme-içme sağlanamaz. İğneada özellikle zayıf. | Evren sayımında (26.02.2027) belgeli konaklama < 25 | 4 | 5 | 20 | 9 | K-01, K-02, K-39 | Elle KTB sayımı (26.02.2027'ye kadar); 20 tesisle görüşme; evren listesi (SAVİBU, Kartepe rehberi, OTA liste sayfaları) | Bölge sınırını genişlet (V: Maşukiye, Demirköy çevresi); 3. bölge adayı; kapı 3 eşiğini PO kararıyla düşür | VO | [30](30-prd.md) §14 kapı 3; [11](11-turkey-supply.md) Özet, §3, §6 |
| ARZ-02 | Belge doğrulaması elle ölçeklenmez: her konaklama için dört göz, KTB ekranında tekil sorgu ve kanıt; 180 günde bir yenileme. | Doğrulama kuyruğu yaşı > 14 gün; haftalık kapasite < yenileme ihtiyacı | 4 | 4 | 16 | 9 | K-03, K-04 | Zaman–hareket ölçümü; doğrulama kontrol listesi; yenilemeleri 150. günden itibaren yay (ADM-04) | Tesisin kendi belge görüntüsünü yüklemesi (faz 2); Bakanlıktan yazılı toplu doğrulama talebi (HUK-02) | VO | [30](30-prd.md) ADM-02, Ek A.6; [12](12-legal.md) §4; [10](10-api-feasibility.md) B4 |
| ARZ-03 | Mikro tesisler belge türüne uymaz: kamping ≥ 10 ünite ve bungalov ≤ %20; basit konaklama başvuru penceresi kapandı. Arzın büyük kısmı listelenemez. | Sayımda "belgesi yok / türü belirsiz" oranı > %50 | 4 | 4 | 16 | 12 | K-01, K-39 | Avukat sorusu 12; sayımda belge türü sütunu; 7464 izinli konutlar ayrı tür | Otel, pansiyon ve büyük kompleks ağırlığı; belgesiz tesise belge süreci bilgisi (ileride onboarding) | VO | [12](12-legal.md) §4 Varsayım, soru 12; [11](11-turkey-supply.md) §4 |
| ARZ-04 | Tesisler iş birliğine isteksiz: belge no, fiyat, sezon, köpek politikası ve fotoğraf lisansı vermez; WhatsApp'ta yanıt vermez. | K-39 < %50 | 3 | 4 | 12 | 8 | K-39 | Karşılık teklifi (ücretsiz listeleme, WhatsApp talebi, doğrulama rozeti); standart soru listesi | Yalnız kamuya açık kaynakla (tesis sitesi + KTB) doğrulanan asgari kart; fotoğrafsız kart | VO | [11](11-turkey-supply.md) §5; [30](30-prd.md) §15 |
| ARZ-05 | Veri tazeliği bozulur: fiyat 45. günde "güncel olmayabilir", 90. günde gizlenir; belge 180. günde yayından düşer; açıklık 90 gün. | K-04 < %95 (koruma metriği) | 4 | 4 | 16 | 9 | K-04, K-03 | Tazelik panosu ve haftalık özet (ADM-04; yapıldı 24.12.2026); tazelik sıralamada %10 ağırlık | Tazeliği tutulamayan bölgede yayın sayısını kıs; fiyat yerine "fiyat için tesise sorun" | VO | [30](30-prd.md) Ek A.6, §13; [11](11-turkey-supply.md) §5 |
| ARZ-06 | Kişi başı maliyet tahmini gerçekleşenden sapar; yolculuk senaryosunda tahmin gerçekleşenin %15–27 altında kaldı. | K-16 > %20 | 4 | 3 | 12 | 6 | K-16 | J-05 düzeltmeleri; "tahmini" etiketi ve aralık; bileşen dökümü | Kişi başı gösterimi yalnız konaklama + bileşen dökümü olarak bırak (HUK-05 ile uyumlu) | PO | [31](31-group-trip-journey.md) §12, J-05; [30](30-prd.md) GRP-09 |
| ARZ-07 | Aktivite arzı az ve izin durumu belirsiz: operatörler yalnız doğrudan kanalda; sportif faaliyet izni olmayan operatör listelenir. | Bölge başına < 5 aktivite; izinsiz operatör bildirimi | 3 | 3 | 9 | 6 | K-02 | İzin bilgisini topla ve göster; Sapanca için Viator ürünleri | Planı "konaklama + yeme-içme + doğa noktası" olarak kur; aktivite isteğe bağlı bileşen | VO | [11](11-turkey-supply.md) Özet; [12](12-legal.md) soru 11 |
| ARZ-08 | Fotoğraf hakkı yok: OTA/Instagram görselleri kullanılamaz; tesis lisans vermez; kişi içeren fotoğraf KVKK riski. **[HUKUK-UZMAN]** | Yayındaki kartların > %40'ı fotoğrafsız; telif şikâyeti | 3 | 3 | 9 | 4 | K-40 | Hak kaydı zorunlu (ADM-03 AC3); saha çekimi; yüz bulanıklaştırma | Nitelik odaklı fotoğrafsız kart; tesisten yazılı lisans şablonu | VO | [11](11-turkey-supply.md) §5; [30](30-prd.md) ADM-03 |
| ARZ-09 | Kaynak lisansı ihlali: OSM, Overture, Google Places, OTA ya da Kampyeri.org verisi tesis veritabanına kopyalanır (İL-11). | Admin kaydında kaynak "OTA/OSM"; toplu içe aktarma girişimi | 2 | 4 | 8 | 4 | K-40 | ADM-01 AC3; kaynak alanı zorunlu; gerçek veri seed ile girilmez (41 VM-17) | Kirli kayıtları geri çek; kaynaktan yeniden doğrula | VO | [10](10-api-feasibility.md) Öneri 1–2; [41](41-data-model.md) §18 |

#### 3.3 Hukuk ve uyum (R-HUK)

| Kimlik | Risk (açıklama) | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| HUK-01 | Belgesiz ya da belgesi süresi geçmiş konaklama bir yüzeyde (arama, harita, plan, paylaşım ya da karar kartı) görünür. | Bakanlık uyarısı; iç denetimde yayın görünümü dışında yayın > 0 | 2 | 5 | 10 | 5 | K-04, K-27 | İL-01; üç katmanlı yayın kuralı (41 VM-08, ADR-021); dört göz; kanıt arşivi | Tek kişiyle acil kaldırma (ADM-06 AC2); 24 saat runbook'u; avukat | VO | [12](12-legal.md) §4, Risk matrisi; [30](30-prd.md) İL-01, §13 |
| HUK-02 | KTB tesis arama ekranının otomatik sorgulanması kullanım koşullarına aykırı ya da yasak; toplu doğrulama yapılamaz, yapılırsa hukuki risk. **[HUKUK-UZMAN]** | Yasal Uyarı metninde otomasyon yasağı; avukat görüşü "yalnız elle" | 3 | 4 | 12 | 6 | K-35, K-03 | Otomasyon yok, elle tekil sorgu varsayılan (S-06); Bakanlığa yazılı başvuru ya da bilgi edinme yoluyla toplu doğrulama talebi | Doğrulamayı tesisin belge görüntüsü + OTA'da görünen belge no + elle sorgu ile üçle | HD | [30](30-prd.md) S-06, ADM-02; [10](10-api-feasibility.md) B4; [12](12-legal.md) §4 |
| HUK-03 | Affiliate otel kartlarında da KTB belge no zorunlu; partner verisinden alınamaz ya da birleştirme yasağına takılır. **[HUKUK-UZMAN]** | Avukat görüşü "zorunlu" | 4 | 3 | 12 | 4 | K-35 | Affiliate otel kartları kapalı başlar (S-02); yalnız kendi doğruladığımız tesisler | Otel affiliate'ini hiç kullanma; affiliate geliri aktiviteden | HD | [12](12-legal.md) soru 2; [30](30-prd.md) İL-02, S-02 |
| HUK-04 | Platform 6563 md. 2(1)(d) anlamında "aracı hizmet sağlayıcı" sayılır: 7464 md. 4(1)(e) konut cezası (konut başına 180.617 TL), ETBİS kaydı yükümlülüğü. **[HUKUK-UZMAN]** | Avukat görüşü; Ticaret Bakanlığı yazısı | 3 | 4 | 12 | 6 | K-35 | 7464 izinli konutları ayrı tür ve izin no ile göster ya da MVP'de hiç gösterme; ETBİS için yazılı görüş | ETBİS kaydı yap; konut listelemesini kapat | HD | [12](12-legal.md) §2, §4, soru 10 |
| HUK-05 | Hazır plan + kişi başı toplam tahmin "paket tur" ya da acentaya münhasır "tur tanıtma/oluşturma" sayılır. **[HUKUK-UZMAN]** | Avukat görüşü; şikâyet; Bakanlık ya da TÜRSAB yazısı | 3 | 5 | 15 | 5 | K-35 | İL-04 (bileşen bazlı, "tahmini", "paket" yok, ayrı sözleşme beyanı); J-28; avukat sorusu 3 en geç 31.03.2027 | Kişi başı toplamı kaldır, yalnız bileşen dökümü; A grubu acentayla iş birliği; hazır planı "fikir listesi"ne indir | HD | [12](12-legal.md) Risk matrisi, §5, soru 3; [31](31-group-trip-journey.md) J-28 |
| HUK-06 | Affiliate yönlendirme modelinde de acenta belgesi aranır (2018 Booking.com Reklam Kurulu yaklaşımı). **[HUKUK-UZMAN]** | Avukat görüşü; Reklam Kurulu kararı | 2 | 4 | 8 | 4 | K-35 | Yalnız aktivite affiliate'i (Viator); konaklama affiliate'i kapalı başlar | Affiliate'i tamamen kapat; tesisin kendi kanalına yönlendirme kalır | HD | [12](12-legal.md) Risk matrisi, soru 4 |
| HUK-07 | KVKK yurt dışı aktarım (LLM): Kurul standart sözleşmesi değiştirilmeden imzalanamaz; maskeleme aktarımı kapsam dışına çıkarmayabilir. **[HUKUK-UZMAN]** | Sağlayıcının sözleşmeyi değiştirmeden imzalamayı reddetmesi | 4 | 3 | 12 | 4 | K-35, K-22 | AI kapalı başlar; maskeleme fail-closed; kişisel veri göndermeyen tasarım | Türkiye'de self-host model (Türkçe kalitesi ölçülmeli, AI-Q06); AI'sız ürün | HD | [12](12-legal.md) Yönetici özeti 8, §8, soru 7; [30](30-prd.md) S-03; [42](42-ai-architecture.md) §8 |
| HUK-08 | KVKK yurt dışı aktarım (e-posta, push, CAPTCHA, CDN'de TLS sonlandırma, hata izleme); NFR-09 veri yerleşiminin hukuken zorunlu olup olmadığı belirsiz. **[HUKUK-UZMAN]** | Avukat görüşü; e-posta sağlayıcısının sözleşmeyi reddi | 3 | 4 | 12 | 6 | K-35 | Yurt içi e-posta sağlayıcısı tercih; e-posta içeriğinde asgari veri; Cloudflare Regional Services değerlendirmesi; push Should | Yerli CDN/WAF; push kapalı; CAPTCHA yalnız eşik aşımında | HD | [40](40-architecture.md) §9.5, §20.2; [30](30-prd.md) NFR-09 |
| HUK-09 | Misafir verisi: hukuki sebep, aydınlatma anı ve saklama süresi belirsiz; doğrulanmamış misafir e-postasına grup bilgisi gidebilir. **[HUKUK-UZMAN]** | Avukat görüşü; ilgili kişi başvurusu | 3 | 3 | 9 | 4 | K-35 | Katılım ekranında aydınlatma (GRP-03 AC1); veri minimizasyonu; e-posta doğrulaması (J-34) | Misafir e-postasını kaldır; yalnız görünen ad | HD | [30](30-prd.md) S-05; [31](31-group-trip-journey.md) §15, J-34; [12](12-legal.md) §8, soru 8 |
| HUK-10 | IBAN gösterimi 6493 md. 12(1)(g) "hesap bilgisi hizmeti" ya da md. 28(2) "izlenim yaratma" sayılır. **[HUKUK-UZMAN]** | Avukat görüşü; arayüzde "öde" dili | 2 | 5 | 10 | 3 | K-35 | LED-04 Should, kapalı başlar; yalnız kopyala, derin bağlantı yok; İL-03 dil kuralları | IBAN özelliğini hiç açma; borç listesi + "kendi bankanızdan" metni | HD | [12](12-legal.md) §7, soru 6; [30](30-prd.md) LED-04, S-04 |
| HUK-11 | Reklam Yönetmeliği ihlali: sıralama ölçütü gösterilmez, affiliate ifşası eksik, "en ucuz" iddiası, yorum/puan (md. 28/A, 28/B). | Reklam Kurulu şikâyeti; denetimde eksik ifşa | 2 | 3 | 6 | 3 | K-35 | İL-05, İL-06, İL-07; yasak terim filtresi (AI-02 AC3) | Eksik metni düzelt; ilgili kartları kaldır | PO | [12](12-legal.md) §1, Yönetici özeti 3–4 |
| HUK-12 | Yayından kalkan tesisin kilitli karardaki "karar anı özeti" tanıtım sayılır. **[HUKUK-UZMAN]** | Avukat görüşü; Bakanlık uyarısı | 3 | 2 | 6 | 2 | K-35 | Yalnız ad + ilçe; belge no ve iletişim düğmesi yok (J-14 önerisi) | Özeti tamamen gizle; üyelere yalnız "tesis yayından kalktı" uyarısı | HD | [31](31-group-trip-journey.md) J-14; [30](30-prd.md) GRP-08 AC3 |
| HUK-13 | ODbL share-alike: `travel_time_cache` türetilmiş veritabanı sayılır; ilçe sınırı OSM'den gelirse kolektif veritabanı sorusu. **[HUKUK-UZMAN]** | Avukat görüşü; OSMF uyarısı | 2 | 3 | 6 | 3 | K-35 | Önbellek 7 gün; toplu sunum yok; atıf; tesis veritabanı OSM'den bağımsız (İL-11) | Önbelleği ODbL altında yayımlamaya hazır ol; ilçe verisini resmi kaynaktan al | HD | [40](40-architecture.md) §10.5, §20.2 |
| HUK-14 | OTA ve partner şartları ihlali (veri birleştirme, partner içeriğinin LLM'e verilmesi); affiliate hesabı kapanır. | Partner uyarısı | 2 | 2 | 4 | 2 | K-37 | İL-11; OUT-01 AC2; partner içeriği LLM'e gitmez | Partneri kaldır | PO | [10](10-api-feasibility.md) Yönetici özeti; [30](30-prd.md) OUT-01 |
| HUK-15 | Temel uyum boşlukları: 5651 künye ve bildirim süreci, İYS, VERBİS değerlendirmesi, aydınlatma ve çerez metinleri, ihlal bildirim prosedürü (72 saat süresi doğrulanamadı). | Kapı 2 tarihinde eksik metin | 3 | 3 | 9 | 3 | K-35 | Asgari gereklilikler 11, 14, 16 için kontrol listesi; avukat onayı | Eksikler tamamlanana kadar kapalı beta ertelenir | HD | [12](12-legal.md) "MVP için hukuki asgari gereklilikler", §8, §10 |
| HUK-16 | Mevzuat değişikliği: KTB tebliği, 6563 eşikleri, AYM K.2026/42 (02.03.2027'de yürürlük), reklam ve yapay zekâ düzenlemeleri kapsamı değiştirir. | Resmî Gazete'de yeni düzenleme | 3 | 3 | 9 | 6 | K-35 | Aylık mevzuat taraması (Resmî Gazete, KTB, Ticaret Bakanlığı) | Etkilenen özelliği bayrakla kapat | HD | [12](12-legal.md) §2, Yönetici özeti 9 |

#### 3.4 Teknik (R-TEK)

| Kimlik | Risk (açıklama) | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TEK-01 | Türkiye barındırmasında yönetilen PostgreSQL + PostGIS (+ pg_trgm, pgvector) yok ya da eski sürüm; Postgres'i VM'de kendimiz işletmek zorunda kalırız. | 26.02.2027'ye kadar Huawei ve Bulutistan'dan yazılı teyit gelmemesi (S-10; [50](50-roadmap.md) TR-04) | 3 | 4 | 12 | 6 | K-28 | Yazılı teyit en geç 26.02.2027 (40 §20.2 #1; S-10); karar kuralı (40 §9.2); h3 uygulamada (41 VM-09); pgvector MVP'de yok (41 VM-10) | VM'de PostgreSQL + yedek ajanı; RPO/RTO riskini ADR ile açıkça kabul et | TL | [40](40-architecture.md) §9, ADR-013; [41](41-data-model.md) §1 |
| TEK-02 | KMS yok (Bulutistan) ya da yurt dışında (AWS senaryosu); IBAN zarf şifrelemesinin anahtar yönetimi çözülemez. | Seçilen sağlayıcıda bölgesel KMS yok | 3 | 3 | 9 | 4 | K-28 | KMS'i seçim ölçütüne koy (40 §9.1); IBAN Should | IBAN özelliğini kapalı tut (HUK-10 ile aynı varsayılan) | TL | [40](40-architecture.md) §9, §20.2 #6, ADR-017 |
| TEK-03 | Valhalla kaynak ihtiyacı (bellek, karo derleme) ölçülmedi; çökme ya da gecikmede haversine × 1,4 yaklaşık süre, menzil dışı öneri üretebilir. | K-30'da `approximate` oranı > %5 | 3 | 3 | 9 | 4 | K-30, K-38 | Erken prototipte Türkiye karolarıyla ölçüm; süre önbelleği; devre kesici | Yalnız pilot bölge çevresinin extract'ı; gece ön hesaplanan matris | TL | [40](40-architecture.md) §10, §18; [31](31-group-trip-journey.md) J-33 |
| TEK-04 | Tek e-posta sağlayıcısı = tek giriş kanalı: OTP gecikir ya da spam'e düşer; kesintide kimse giriş yapamaz. | OTP teslim p95 > 60 sn ya da geri dönme > %2 | 3 | 4 | 12 | 6 | K-29, K-38 | SPF/DKIM/DMARC; işlem e-postası için ayrı alan; yedek sağlayıcı kararı (40 §18) | İkinci sağlayıcıya geçiş runbook'u; Apple/Google girişi (Should) | TL | [40](40-architecture.md) §18, §20.2 #7 |
| TEK-05 | Mimari 1 geliştirici için ağır: iki API süreci, ayrı Python AI servisi, RLS, outbox, iki OpenAPI belgesi, mobil ve 68 P0. Kapsam genişliği takvimi PRD tahmininin yaklaşık üç katına çıkarıyor (A: kapalı betaya 21–24 ay, V; TEK-12). | Planlanan/gerçekleşen iş < %70, üç sprint üst üste | 4 | 4 | 16 | 9 | K-34, K-25 | Kapsam kesme: mobil, AI servisi ve IBAN kapalı betanın ilk sürümünde yok; ADR'lerde "en basit güvenli" seçenek | `ai` servisini dağıtma (bayrak kapalı); admin statik SPA; gerekirse ADR değişikliğiyle sadeleştirme | TL | [40](40-architecture.md) §3.1, §3.2, ADR-001…006; [30](30-prd.md) §3 Varsayım; [50](50-roadmap.md) §1, §8 |
| TEK-06 | Performans hedefi (Radar p95 ≤ 2 sn sıcak, ≤ 4 sn soğuk) tutmaz. | K-30 eşik aşımı | 2 | 3 | 6 | 3 | K-30 | Önbellek stratejisi; sonuç ≤ 20; matris parti sınırı | Gece ön hesaplanan planlar; sonuçları kademeli yükle | TL | [30](30-prd.md) NFR-01; [40](40-architecture.md) §13 |
| TEK-07 | Veri kaybı ya da geri yükleme RTO 4 saati tutmaz; yönetilen DB'nin geri yükleme süresi doğrulanmadı. | Tatbikatta RTO > 4 saat ya da RPO > 15 dk | 2 | 5 | 10 | 4 | K-28 | PITR, `archive_timeout = 60s`, nesne kilitli ayrı yedek hesabı; kapalı beta öncesi tatbikat (kapı 4) | İkinci konumda gece mantıksal yedek; bakım sayfası ve kullanıcı iletişimi | TL | [41](41-data-model.md) §17; [40](40-architecture.md) §18; [30](30-prd.md) NFR-03 |
| TEK-08 | Sıralama skoru kötü kalibre: ağırlıklar hipotez (his %30, hava %25 …); kullanıcıya alakasız planlar gelir. | Radar → plan detayı oranı < %40 | 3 | 3 | 9 | 4 | K-05, K-07 | Deterministik ve sürümlü ağırlıklar (S-08); "neden bu sırada?" açıklaması | Ağırlık sürümünü geri al | PO | [30](30-prd.md) §4.3, S-08 |
| TEK-09 | Masraf defteri hesap hatası: kuruş yuvarlaması, Σnet ≠ 0 ya da açgözlü eşleştirmenin beklenmedik sonucu. | Destekte hesap hatası; değişmez testi kırmızı | 2 | 4 | 8 | 3 | K-17 | Özellik tabanlı testler (NFR-16); deterministik dağıtım (LED-01 AC3, AC6); J-19, J-20 | Hesaplaşma önerisini kapat, yalnız net durumu göster | TL | [30](30-prd.md) LED-01, LED-02; [31](31-group-trip-journey.md) §12 |
| TEK-10 | Mobil (Expo) zorlukları: MapLibre yerel modülü, `@expo/app-integrity` alpha, Expo sürüm ritmi; mobil takvimi kayar. | Mobil build'in iki Expo sürümü geride kalması | 3 | 2 | 6 | 3 | K-34 | Mobil Should; misafir akışı web'de tam (NFR-13); harita önce web'de | Kapalı betayı yalnız web ile yürüt | TL | [40](40-architecture.md) §3.1, §8.5 |
| TEK-11 | OpenAPI (design-first) ile kod sapar; iki spec dosyası (istemci + admin) bakım yükü; CI rota ↔ spec testi kırılgan. | Spec farkı nedeniyle haftada > 2 kırık build | 3 | 2 | 6 | 3 | K-34 | Tipleri spec'ten üret; rota ↔ spec testi (API-01) | Admin spec'ini daralt; yalnız istemci spec'i zorunlu | TL | [30](30-prd.md) NFR-06; [40](40-architecture.md) ADR-007; [43](43-api.md) §2 |
| TEK-12 | **Takvim ve kapsam tahmini iyimser:** PRD'nin ilk tahmini (Must: 1 geliştiricide 6–8 ay, 2'de 4–5 ay) [50-roadmap.md](50-roadmap.md)'nin iş kırılımına göre yaklaşık üç kat iyimser (kapalı betaya A 21–24 ay, B 14–16 ay; P50–P85, V). Bütçe, runway, işe alım ve sezon kararları eski tahminle verilirse ya da 50'nin P85'i de aşılırsa nakit (FIN-04), sezon (PAZ-07) ve ekip (EKP-02) riskleri birlikte tetiklenir. | 3. ya da 6. sprint sonunda hız < plan × 0,85; proje tamponu kırmızı; bir karar belgesinde PRD'nin 6–8 aylık tahmininin kullanılması | 3 | 4 | 12 | 6 | K-34 | Plan ve bütçe 50'nin P85'ine göre yapılır, PRD tahminine göre değil; PRD S-16 kararı (senaryo seçimi); 3. ve 6. sprintte hız ölçümü ve takvimin yeniden yayımı (50 §2, §13); proje tamponunun izlenmesi (50 §14) | Kapsam vanası (50 §14 sırasıyla); tek bölgeyle kapalı beta; A'dan B'ye geçiş (ikinci geliştirici), ama 50'ye göre M5'ten sonra ekip büyütülmez | PO | [50](50-roadmap.md) §1, §8, §14 (TR-01, TR-12); [30](30-prd.md) §3, S-16 |

#### 3.5 Güvenlik (R-GUV)

Kontrol kimlikleri red-team kataloğundan; P1 olanlar işaretli. Bu aşamada her kontrolün durumu **Doğrulanacak**.

| Kimlik | Risk (açıklama) ve kontroller | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| GUV-01 | **Davet linki sızıntısı:** link WhatsApp dışına yayılır; yabancı plana katılır; ad, ilçe, RSVP ve harcamaları görür. AUT-03, SES-04, RES-01, AZ-01, AUT-02, AUT-05. | Plana beklenmedik katılım; organizatörün üye çıkarması | 4 | 3 | 12 | 6 | K-24 | ≥ 128 bit token, yalnız hash; 14 gün varsayılan, en çok 60; kullanım sınırı; iptal/yenileme; `noindex`; `Referrer-Policy: no-referrer`; OG URL'inde token yok | Linki iptal et + üyeyi çıkar (oturumlar anında düşer); isteğe bağlı ikinci faktör (4 haneli kod) | GS | [40](40-architecture.md) §15; [30](30-prd.md) GRP-02; [31](31-group-trip-journey.md) §14 |
| GUV-02 | **Misafir oturumu çalınır** (XSS, paylaşılan cihaz); çerez 30 gün geçerli. SES-01, SES-04, WEB-01, AZ-01. | Aynı misafir oturumunun farklı ağlardan eşzamanlı kullanımı | 2 | 3 | 6 | 4 | K-23 | `__Host-`, HttpOnly, Secure, SameSite=Lax; CSP; oturum tek plana bağlı | Üye çıkarma ile iptal; oturum ömrünü kısalt | GS | [40](40-architecture.md) §15; [30](30-prd.md) GRP-03 |
| GUV-03 | **Yetki hatası (BOLA/BFLA/BOPLA):** başka planın oyu, harcaması, bütçesi ya da IBAN'ı okunur/yazılır. AZ-01, AZ-02, AZ-04, API-02, ARC-02. | Bir aktörde 403/404 olaylarında ani artış | 3 | 4 | 12 | 4 | K-23, K-25 | Merkezi `TripPolicy`; RLS ikinci bariyer (41 VM-07); gövdedeki kimliklerin kapsamlanması; rol bazlı yanıt şeması; her uçta olumlu + olumsuz test | Etkilenen ucu bayrakla kapat; oturumları toplu iptal; ilgili kişilere bildirim | GS | [40](40-architecture.md) §14.1, §15; [41](41-data-model.md) §5 |
| GUV-04 | **Admin hesabı ele geçirilir** (oltalama, MFA yorgunluğu): sahte belge onayı, toplu kaldırma, kişisel veri erişimi. AUT-01, AUT-04, AZ-05, NET-02, TOK-05; PKY-01 (P1). | Anormal admin girişi; rol değişikliği isteği | 2 | 5 | 10 | 4 | K-23 | SSO + MFA (tercihen passkey); zero-trust; dört göz; kendine rol yok; hassas işlemde yeniden doğrulama | Break-glass; IdP'de hesabı kapat; denetim kaydından geri alma | GS | [40](40-architecture.md) §8.7, §15; [30](30-prd.md) ADM-07 |
| GUV-05 | **IBAN sızıntısı:** borcu olmayan üyeye, loglara, analitiğe ya da LLM'e gider; DB dökümünde okunur. KEY-02, KEY-03, API-02, LOG-02, DAT-04. | Log taramasında TR IBAN deseni; KMS çağrı anomalisi | 2 | 4 | 8 | 3 | K-23 | Zarf şifreleme (ADR-017); yalnız borçluya; listede maske; log yasaklı alanı | Anahtar rotasyonu; IBAN özelliğini kapat; ilgili kişiye bildirim | GS | [30](30-prd.md) LED-04; [40](40-architecture.md) §14.5, §15 |
| GUV-06 | **Yarış koşulu ve çift etki:** iki karar kilidi, çift harcama, çift bildirim, davet kullanım sınırının aşılması. BUS-02, BUS-05, BUS-01. | `409` ve idempotency tekrarlarında anormallik | 3 | 2 | 6 | 2 | K-23 | `version` iyimser kilit; `Idempotency-Key`; tekillik kısıtları; `FOR UPDATE`; işçide güncel yetki | Denetim kaydıyla veri düzeltme | TL | [40](40-architecture.md) §14.1; [41](41-data-model.md) §9, §10 |
| GUV-07 | **XSS ya da CSRF:** plan adı, program notu, harcama açıklaması, AI anlatımı ya da OG görseli üzerinden betik; çerezli yazmada CSRF. WEB-01, WEB-03, INP-03. | CSP ihlal raporlarında artış | 2 | 4 | 8 | 3 | K-23 | Düz metin render; `dangerouslySetInnerHTML` lint yasağı; CSP; imzalı çift gönderim + `Origin` | Alanı temizle; oturumları iptal | GS | [40](40-architecture.md) §14.1, §15 |
| GUV-08 | **Tedarik zinciri saldırısı:** npm/PyPI bağımlılığı ya da GitHub Actions eylemi zararlı sürüm yayınlar (Trivy örneği, CVE-2026-33634). OPS-04; OPS-05 (P1). | Bağımlılık uyarısı; etiketi değişen eylem | 2 | 5 | 10 | 4 | K-26 | Eylemler commit SHA ile sabit; lockfile; imaj özeti; üretim dağıtımı ayrı onaylı ortamdan | Sırları döndür (KEY-03); temiz build'den yeniden dağıt | GS | [40](40-architecture.md) §3, §17 |
| GUV-09 | **Framework ya da kütüphanede kritik açık** (ör. React Server Components RCE, CVE-2025-55182, CVSS 10.0); yama penceresi kaçırılır. OPS-04, ARC-01, OPS-01. | Kritik CVE duyurusu | 4 | 3 | 12 | 6 | K-26 | 72 saat yama kuralı; Next.js yalnız sunum katmanı, Server Actions yok; admin statik SPA | Etkilenen yüzeyi WAF kuralıyla geçici kapat | GS | [40](40-architecture.md) §3, §3.1, §17 |
| GUV-10 | **"Dışarıya kapalı" ihlali:** Swagger/OpenAPI üretimde açılır; admin ya da `ai` internete açılır; origin doğrudan erişilebilir. API-01, NET-02, NET-04, OPS-01. | Dış taramada `/docs`, `/openapi.json` ya da admin alan adının yanıt vermesi | 2 | 4 | 8 | 2 | K-25 | Prod build'de doküman modülü yok + başlangıç kontrolü (ADR-007); ayrı süreç (ADR-006); origin kilidi (ADR-019); prod duman testi | Rotayı kapat; ağ kuralını düzelt; erişim loglarını incele | GS | [30](30-prd.md) İL-12, NFR-05, NFR-07; [40](40-architecture.md) §8 |
| GUV-11 | **Fotoğraf yükleme:** zararlı dosya ya da görsel çözücü açığıyla işçi ele geçirilir; EXIF konumu yayımlanır. FIL-01, FIL-02, FIL-04. | Çözücü kütüphanesinde CVE | 1 | 4 | 4 | 2 | K-26 | Yalnız admin yükler; karantina; ağsız alt süreçte yeniden kodlama; EXIF silme | Medya işlemeyi durdur; çözücüyü güncelle | GS | [40](40-architecture.md) §15; [30](30-prd.md) ADM-03 |
| GUV-12 | **OTP ve hesap ele geçirme:** kod tahmini, kilitleme istismarı, e-posta kanalının ele geçirilmesi; misafir → hesap yükseltmede kimlik karışması. AUT-02, AUT-05, PRS-01, SES-02, MAIL-01. | Kod deneme sayaçlarında artış | 2 | 3 | 6 | 3 | K-23, K-29 | Kod başına 5 deneme; çok boyutlu sayaç; atomik CAPTCHA; NFKC + küçük harf; kanonik bağlantı | Hesabın oturumlarını iptal | GS | [31](31-group-trip-journey.md) §14; [40](40-architecture.md) §14.1 |
| GUV-13 | **Veri kazıma ve bot:** doğrulanmış katalog (hendeğimiz) toplu çekilir; anonim Radar ve AI kaynakları tüketilir. RES-01, NET-03, AI-03. | Tek IP/ASN'den katalog uçlarına yoğun istek; anonim AI havuzunun dolması | 4 | 3 | 12 | 6 | K-21, K-23 | WAF bot skoru; çok boyutlu kota; sonuç ≤ 20; anonim Radar bayrakla kapatılabilir; kullanım koşullarında kazıma yasağı **[HUKUK-UZMAN]** | Anonim Radar'ı kapat (`radar.anonymous.enabled=false`); hukuki ihtar | GS | [40](40-architecture.md) §8.6; [30](30-prd.md) ADM-09 |
| GUV-14 | **Log ve izlerde kişisel veri ya da sır:** token, e-posta, IBAN ya da serbest metin loglara veya iz deposuna düşer. LOG-02; DAT-01 (P1). | Log taramasında yasaklı desen | 3 | 3 | 9 | 3 | K-23 | Yol maskeleme; yasaklı alan listesi; ham prompt loglanmaz (42 K-09) | Logları temizle; saklama süresini kısalt | GS | [40](40-architecture.md) §16; [42](42-ai-architecture.md) §13 |
| GUV-15 | **Açık yönlendirme ya da partner/tesis alan adının ele geçirilmesi;** kullanıcı oltalama sitesine gider. EXT-01, EXT-02. | Dış bağlantı taramasında alan adı değişikliği | 2 | 3 | 6 | 3 | K-40 | `/r/{token}` yalnız kayıtlı hedefe; izinli alan adı listesi; 180 günlük iletişim tazeliği | Bağlantıyı devre dışı bırak; kullanıcıya uyarı | GS | [40](40-architecture.md) §15; [30](30-prd.md) OUT-02, ADM-05 |
| GUV-16 | **İçeriden tehdit:** destek ya da editör rolü kişisel veriyi toplu görür, dışa aktarır ya da sahte kayıt girer. API-02, AZ-05, LOG-01, BUS-01. | Maskesiz görüntüleme sayısında artış | 1 | 4 | 4 | 2 | K-23 | Maskeli görünüm; gerekçe + denetim; destekte dışa aktarma yok; dört göz | Rolü düşür; denetim kaydından inceleme | GS | [40](40-architecture.md) §15; [30](30-prd.md) ADM-08 |
| GUV-17 | **Yedekten geri dönüşte silinmiş veri canlanır** (hesap, iptal edilmiş oturum ya da davet). DAT-05 (P1), SES-04. | Geri yükleme sonrası kontrol listesinde fark | 2 | 3 | 6 | 2 | K-28 | Geri yükleme runbook'u adım 2–3 (41 §17.2); tatbikat | Toplu oturum iptali; silmeleri yeniden uygula | TL | [41](41-data-model.md) §17 |
| GUV-18 | **Güvenlik olayı fark edilmez:** olay alanları eksik, alarm yok, izleyen tek kişi. LOG-01; LOG-03, LOG-04, LOG-05 (P1). | Olay incelemesinde tespit süresi > 24 saat | 3 | 4 | 12 | 6 | K-23 | Yapılandırılmış güvenlik olayı; temel alarm kuralları; haftalık olay özeti | Kapalı beta öncesi dış güvenlik incelemesi | GS | [40](40-architecture.md) §16; RT LOG ailesi |
| GUV-19 | **Misafir birleştirme ile kimliğe bürünme:** bir cihaz başka üye adına oy verir. Katalogda doğrudan kontrol yok; en yakını AZ-04, SES-02. | Birleştirme itirazı | 2 | 2 | 4 | 2 | K-24 | İki aşamalı birleştirme ve hedef cihaz onayı (41 VM-19); cihaz bağlama kodu | Birleştirmeyi geri al; oyları yeniden aç | GS | [31](31-group-trip-journey.md) §14, J-15; [41](41-data-model.md) VM-19 |
| GUV-20 | **P0 kapısı takvimi aşar:** 68 P0 kontrolün kanıtlı "Geçti" durumuna getirilmesi gecikir; kapalı beta ertelenir ya da kapı gevşetilmek istenir. | K-25 planın %20 gerisinde | 4 | 3 | 12 | 6 | K-25 | Kontrolleri ilk sprintten hikâyelere göm (PRD Ek B); `redteam report` CI'da | Kapsamı daralt (mobil, AI, IBAN yoksa ilgili kontroller gerekçeli "Uygulanmaz") | GS | [30](30-prd.md) NFR-04, §14 kapı 1; [40](40-architecture.md) §14 |

#### 3.6 AI (R-AI)

| Kimlik | Risk (açıklama) | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AI-01 | **AI uydurması:** anlatımda fiyat, belge no, mesafe ya da var olmayan tesis/plaj adı; ayrıştırmada uydurulmuş kısıt. | K-19 > %5; eval'de uydurma | 2 | 4 | 8 | 3 | K-19 | İL-08; slot yöntemi; tolerans 0 sayı doğrulayıcısı; çip onayı; şablon metne düşüş | Anlatımı kapat (`ai.narration.enabled=false`) | TL | [42](42-ai-architecture.md) §1, §6; [30](30-prd.md) AI-02 |
| AI-02 | **Prompt injection:** kullanıcı metniyle görev değiştirme, sistem prompt'unu sızdırma, araç döngüsü. Kontroller: AI-01, AI-02, INP-01. | `ai.injection.suspected` oranında artış | 3 | 2 | 6 | 2 | K-22 | `ai` DB'siz; salt okunur araçlar; yapılandırılmış çıktı; T-INJ-01…13 testleri | Ayrıştırmayı kapat; formla devam | GS | [42](42-ai-architecture.md) §7; [40](40-architecture.md) §15 |
| AI-03 | **Maliyet patlaması:** bütçe hatası, eval maliyeti, model fiyat değişikliği, anonim kötüye kullanım. Kontroller: AI-03, RES-01. | Günlük global bütçe kullanımı üç gün > %80 | 2 | 3 | 6 | 2 | K-21 | Rezervasyonlu defter (ADR-018); kullanıcı/misafir/anonim/global sınırlar; fiyatsız modelle çağrı yok; eval ayrı bütçe | AI'ı ya da yalnız anonim AI'ı kapat | TL | [42](42-ai-architecture.md) §10 |
| AI-04 | **Maskeleme yetersiz:** Türkçe adlar, takma adlar, sağlık ifadeleri yakalanmaz; kişisel veri LLM sağlayıcısına gider. **[HUKUK-UZMAN]** | Maskeleme eval'inde sızan varlık > 0 | 4 | 3 | 12 | 4 | K-22 | Fail-closed maskeleme; özel nitelikli veri yapılandırılmaz; maskeleme eval seti | AI kapalı başlar (HUK-07); yalnız form | TL | [42](42-ai-architecture.md) §8, Ek B; [40](40-architecture.md) §15 |
| AI-05 | **Model emekliliği ve fiyat değişikliği:** Haiku 5.5 en erken 07.10.2027, Sonnet 5.5 28.09.2027; Gemini 3.8 Flash fiyatı 01.01.2027'de iki katına çıkıyor. | Emeklilik ya da fiyat duyurusu | 5 | 2 | 10 | 4 | K-37 | `LlmPort` ile sağlayıcı bağımsızlığı; yetenek kaydı; eval kapısı; sürümlü `model_price` | Bir sonraki küçük modele geçiş; AI kapalı | TL | [42](42-ai-architecture.md) §9, §10 |
| AI-06 | **Türkçe ayrıştırma kalitesi düşük:** ilçe, tarih ve "Bayram" gibi ifadeler yanlış çözülür; kullanıcı çipleri sürekli düzeltir. | K-20 > %30 | 3 | 2 | 6 | 3 | K-20 | EV-P1 eval eşikleri; model seçim kapısı | Formu varsayılan yap; AI'ı "deneysel" etiketle | TL | [42](42-ai-architecture.md) §9, §12 |
| AI-07 | **Anlatım reddi oranı > %5:** koruma metriği gereği anlatım kapanır; AI katkısı görünmez. | K-19 bir hafta > %5 | 3 | 2 | 6 | 3 | K-19 | Slot yöntemi; prompt eval kapısı | Şablon metin (ürün zaten tam işlevli) | TL | [30](30-prd.md) §13; [42](42-ai-architecture.md) §6 |
| AI-08 | **Yasak terim filtresi kaçırır:** "paket", "en ucuz", "garanti", rezervasyon vaadi. | Eval'de ya da kullanıcı bildiriminde yasak terim | 2 | 3 | 6 | 2 | K-19 | Yasak sözcük listesi (sahibi AI-Q13); çıktı doğrulayıcıları | Anlatımı kapat | HD | [42](42-ai-architecture.md) §6, Ek B; [30](30-prd.md) AI-02 AC3 |

#### 3.7 Operasyon (R-OPS)

| Kimlik | Risk (açıklama) | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| OPS-01 | **24 saat kaldırma SLA'sı kaçırılır:** Bakanlık uyarısı KEP ya da e-postada görülmez; tatil ya da tek kişi. | Resmi uyarının 12. saatte hâlâ kuyrukta olması | 2 | 4 | 8 | 3 | K-27 | KEP ve e-posta sürekli izleme; 12/20 saat alarmı (ADM-06); tek kişiyle acil kaldırma; tatbikat (kapı 4) | İkinci nöbetçi; avukat | VO | [12](12-legal.md) §4; [30](30-prd.md) ADM-06, §14 kapı 4 |
| OPS-02 | **Dört göz için ikinci kişi yok:** taslağı giren ile onaylayan aynı olamaz (DB `CHECK`); tek kişilik ekipte hiçbir tesis yayına alınamaz. | Doğrulama kuyruğunda "onaycı bekliyor" > 7 gün | 3 | 4 | 12 | 4 | K-03 | Yarı zamanlı ikinci kişi (VO) bütçesi; editör ve doğrulayıcı ayrı kişiler | Sözleşmeli dış doğrulayıcı; geçici olarak kurucu + VO | PO | [30](30-prd.md) ADM-02 AC3, §10 Varsayım; [40](40-architecture.md) §15 |
| OPS-03 | **Destek yükü:** birleştirme talepleri, "yanlış bilgi" bildirimleri, hesaplaşma itirazları ve silme talepleri küçük ekibi boğar. | Haftalık destek talebi / aktif plan > 0,3 (V) | 3 | 3 | 9 | 4 | K-06, K-17 | Self-servis akışlar (birleştirme onayı, transfer geri alma); hazır yanıtlar | Destek saatlerini daralt; SSS | VO | [30](30-prd.md) ADM-08; [31](31-group-trip-journey.md) §13 |
| OPS-04 | **Olay müdahalesi yok:** tek kişi nöbet tutamaz; gece ya da tatilde kesinti, güvenlik olayı ya da Bakanlık uyarısı karşılanmaz. | Alarm yanıt süresi > 4 saat | 4 | 3 | 12 | 6 | K-27, K-38 | Runbook'lar; alarm önceliklendirme; kritik olmayan bağımlılıklarda fail-soft (ADR-020) | Sözleşmeli ikinci nöbetçi; bakım sayfası | TL | [40](40-architecture.md) §18; [30](30-prd.md) NFR-03 |
| OPS-05 | **Veri toplama lojistiği:** saha ziyaretleri (bölge başına 15–20 tesis), WhatsApp görüşmeleri ve fotoğraf çekimi planlanandan uzun sürer. | Bölge veri planı %30 geride | 3 | 3 | 9 | 4 | K-01, K-39 | Zaman–hareket ölçümü; bölge başına veri sprinti | Saha ziyaretini en çok önerilen 10 tesisle sınırla | VO | [11](11-turkey-supply.md) §5 |

#### 3.8 Finans (R-FIN)

Affiliate geliri ile platform içi rezervasyon/ödeme geliri ayrı modellerdir; MVP'de platform içi rezervasyon ve ödeme yok ([30-prd.md](30-prd.md) §3). Bu bölümdeki gelir riskleri yalnız affiliate ve (ileride) tesis tarafı ücret modelleri içindir.

| Kimlik | Risk (açıklama) | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FIN-01 | **Affiliate geliri düşük kalır:** Viator %8 komisyon, pilot bölgelerde az ürün (İğneada'da yok); Booking doğrudan programı kapandı; Türk OTA'larında açık program yok. | K-31 < 2 dış tıklama / karar | 5 | 3 | 15 | 9 | K-31 | MVP'de affiliate gelirini sıfıra yakın planla; tesis tarafı gelir hipotezini (talep başına ücret, abonelik) erken test et | Tesis tarafı ücret modeli (affiliate'ten ayrı; platform içi rezervasyon değil) | FS | [10](10-api-feasibility.md) Yönetici özeti, A2.1; [30](30-prd.md) §11 Varsayım; [01](01-analysis.md) "Stratejik sorunlar" 3 |
| FIN-02 | **Döviz kuru:** LLM, Open-Meteo, CDN, e-posta, GitHub ve mağaza ücretleri USD/EUR; TL karşılığı yükselir (USD/TRY bir yılda ~%20). | K-32: aylık kur artışı > %5 | 4 | 2 | 8 | 4 | K-32 | USD giderlerini küçük tut (Haiku ile AI ~6 USD/ay, V); TL faturalı Türkiye barındırması | AI ve yedek sağlayıcıları kapat; yıllık ön ödeme | FS | W3, W4; [42](42-ai-architecture.md) §10 |
| FIN-03 | **Türkiye barındırma ve hizmet fiyatları doğrulanamadı** (Huawei, Bulutistan, Open-Meteo ticari plan); bütçe tutmaz. | Teklif bütçenin > %30 üstünde | 3 | 3 | 9 | 4 | K-33 | 26.02.2027'ye kadar yazılı teklif (S-10 ile birlikte); 3 VM'lik küçük topoloji (40 §9.3) | Bileşen azalt (tek VM + yönetilen PG); AB bölgesi (hukuki koşulla) | FS | [40](40-architecture.md) §9; W5 |
| FIN-04 | **Sürdürülebilir gelir modeli bulunamaz;** nakit (runway) gelir doğmadan biter. | K-33 < 6 ay ve gelir sinyali yok | 3 | 5 | 15 | 9 | K-33, K-31 | Aylık harcama tavanı; yazılı kill/pivot kriteri (§9); tesislerle ödeme istekliliği görüşmesi | Kapsamı dondur, yalnız veri işletmesi; ortaklık görüşmesi | FS | [01](01-analysis.md) "Stratejik sorunlar" 3; [20](20-competitors.md) §11 |
| FIN-05 | **Hukuk danışmanlığı pahalı ya da yavaş:** 17'den fazla soru; görüşler gecikirse kapı 2 açılmaz. | Kapı 2'ye 8 hafta kala soruların %50'si yanıtsız | 3 | 4 | 12 | 6 | K-35 | Soruları önceliklendir (§5); sabit ücretli paket; kod öncesi başla | İhtiyatlı varsayılanlarla aç (ilgili özellikler kapalı) | FS | [12](12-legal.md) "Avukata sorulacak sorular"; [30](30-prd.md) §14 kapı 2 |
| FIN-06 | **Veri operasyonu maliyeti:** tesis başına bakım (fiyat, belge, açıklık, fotoğraf) bilinmiyor; her yeni bölge doğrusal pahalanır. | Tesis başına aylık bakım > 1 saat (V) | 4 | 3 | 12 | 6 | K-03, K-04 | Zaman–hareket ölçümü; tazelik SLA'larını gerçek maliyete göre ayarla | Bölge sayısını sabit tut; tesis self-serve (faz 2) | FS | [20](20-competitors.md) §11; [11](11-turkey-supply.md) §5 |

#### 3.9 Ekip ve kişi (R-EKP)

| Kimlik | Risk (açıklama) | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| EKP-01 | **Bus factor = 1:** tek geliştirici hastalanır, ayrılır ya da başka işe geçer; sistem, sırlar ve bilgi tek kişide. | Planlanmamış, 2 haftadan uzun yokluk | 3 | 5 | 15 | 8 | K-34 | Erişim emaneti (sır kasası, IdP, alan adı, sağlayıcı hesapları iki kişide); runbook; ADR ve dokümanlar güncel | Sözleşmeli yedek geliştirici; ürünü bakım moduna al | PO | [40](40-architecture.md) §3.1; [01](01-analysis.md) "Sonraki adım" |
| EKP-02 | **Tükenmişlik ve odak kaybı:** ürün, veri operasyonu, kod, güvenlik ve hukuk takibi aynı kişide. | Dört hafta üst üste haftalık > 55 saat (V) | 4 | 4 | 16 | 8 | K-34 | Kapsam kesme; veri operasyonunu ayrı kişiye ver; haftalık kapasite sınırı | Takvimi ertele (tarihten vazgeç, kaliteden değil) | PO | [30](30-prd.md) §10 Varsayım; [40](40-architecture.md) §3.1 |
| EKP-03 | **Yetkinlik açığı:** PostGIS, Valhalla, RLS, OIDC/zero-trust, Python AI servisi, mobil, güvenlik kanıtı. | Bir alanda tahminin iki katı süre | 3 | 3 | 9 | 4 | K-34 | Yeni teknoloji başına zaman kutulu prototip; ADR'de "en basit" seçenek | Danışman saatleri; yönetilen servis | TL | [40](40-architecture.md) §3.1 |
| EKP-04 | **İşe alım gecikmesi** (B ve C senaryolarında): uygun kişi bulunmaz ya da maaş bütçesi tutmaz. | 15.01.2027'ye kadar teklif kabul edilmedi ([50](50-roadmap.md) TR-02) | 3 | 3 | 9 | 6 | K-34 | Rol tanımı (TypeScript + Postgres); sözleşmeli başlangıç | A senaryosuna dön (kapsam: Must + PWA + tek bölge) | PO | [50-roadmap.md](50-roadmap.md) §1, §14 TR-02 |
| EKP-05 | **AI destekli kodlamaya aşırı güven:** kod hızlı üretilir; yetki, yarış ve gizlilik hataları gözden kaçar; kanıtsız "Geçti". | İncelemede P0 bulgusu; düşük test kapsamı | 3 | 4 | 12 | 6 | K-25 | Her PR'da kontrol kimliği + olumlu ve olumsuz test; semgrep kuralları; insan incelemesi | Dış kod ve güvenlik incelemesi; yayın kapısı | GS | [01](01-analysis.md) "Sonraki adım"; RT |
| EKP-06 | **Doküman hacmi ve çelişkiler:** 15.000+ satır; Faz 2–3 dokümanları arasında açık noktalar; yeni gelen kişi yanlış kaynağı okur. | İkinci turda kapanmayan çelişki > 10 | 4 | 2 | 8 | 4 | K-34 | PRD Ek A bağlayıcı sözleşme; ADR tablosu; konsolide açık sorular | Kod aşamasında spec ve ADR'leri tek doğruluk kaynağı yap | PO | [40](40-architecture.md) §20; [31](31-group-trip-journey.md) §19 |

#### 3.10 Partner ve bağımlılık (R-PAR)

| Kimlik | Risk (açıklama) | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PAR-01 | **Open-Meteo:** ticari plan fiyatı resmi sayfada görünmüyor; şart, kota ya da fiyat değişebilir; tek sağlayıcı. | Fiyat ya da şart değişikliği duyurusu | 2 | 3 | 6 | 3 | K-37, K-38 | Standard plan (1M çağrı/ay, ticari kullanım dahil; W5); 0,1° ızgara önbelleği; nötr bozulma | OpenWeather yedeği (yalnız Redis'te, ODbL); hava bileşenini nötr bırak | TL | W5; [40](40-architecture.md) §11, ADR-011 |
| PAR-02 | **OSM/ODbL, Valhalla (MIT) ya da Protomaps** lisans veya bakım değişikliği (MinIO deposunun arşivlenmesi örneği). | Lisans değişikliği; depo arşivlenmesi | 1 | 4 | 4 | 2 | K-37 | Lisans envanteri; sürüm sabitleme | OSRM + ayrı isokron; ticari harita API'si | TL | [40](40-architecture.md) §3, §10, ADR-009, ADR-012, ADR-015 |
| PAR-03 | **Viator ya da diğer affiliate programları** şart değiştirir, komisyonu düşürür, hesabı kapatır. | Program bildirimi | 2 | 2 | 4 | 2 | K-37 | Partner şartlarını yılda bir oku; tek partnere bağımlı gelir yok | Aktivite kartını tesisin kendi kanalına çevir | PO | [10](10-api-feasibility.md) A2.1 |
| PAR-04 | **LLM sağlayıcısı** politika, bölge, veri saklama (ZDR) ya da kullanım şartı değiştirir. | Sağlayıcı duyurusu | 3 | 2 | 6 | 3 | K-37 | `LlmPort`; yetenek kaydında `dataPolicy`; eğitim kapalı | Başka sağlayıcı ya da self-host; AI kapalı | TL | [42](42-ai-architecture.md) §9 |
| PAR-05 | **Barındırma sağlayıcısı riski:** bölge kesintisi, sözleşme değişikliği, tedarikçi politikası, taşınma maliyeti. | Bölge kesintisi; sözleşme değişikliği | 2 | 4 | 8 | 4 | K-38 | Taşınabilir bileşenler (S3 API, Postgres, OCI imaj); altyapı kod olarak | İkinci aday sağlayıcıya göç planı | TL | [40](40-architecture.md) §9.2, §9.4 |
| PAR-06 | **CDN/WAF kesintisi** ya da Türkiye'den erişim sorunu; origin kilidi nedeniyle bypass yok. | CDN kesintisi > 30 dk | 3 | 3 | 9 | 6 | K-38 | Sağlayıcı SLA'sı; durum sayfası izleme | İkinci CDN (büyüme aşaması); bakım iletişimi | TL | [40](40-architecture.md) §18, ADR-019 |
| PAR-07 | **Uygulama mağazası reddi:** üçüncü taraf girişte eşdeğer giriş seçeneği (Apple 4.8); "yeniden paketlenmiş web sitesi" (4.2); uygulama içi hesap silme (5.1.1(v)); Google Play'de uygulama içi + web silme yolu. | İnceleme reddi | 3 | 2 | 6 | 2 | K-34 | Mobil Should; ACC-05 uygulama içinde + web bağlantısı; ilk mobil sürümde yalnız e-posta OTP (4.8'i tetiklemez) ya da Apple ile giriş | Web/PWA ile devam | TL | W1, W2; [30](30-prd.md) ACC-02, ACC-05, S-11 |
| PAR-08 | **KTB tesis arama ekranı** değişir, kapanır, erişilemez ya da sonuçları gecikmeli günceller (sayfa "işlemi sonuçlanmamış tesisler görünmeyebilir" diyor). | Ekranın bir günden uzun hata vermesi | 2 | 4 | 8 | 4 | K-03 | Kanıt arşivi; alternatif kanıt (OTA'da görünen belge no, tesis belgesi görüntüsü); Bakanlığa yazılı başvuru yolu | Yeni doğrulamayı durdur; süre dolumu ertelenmez (İL-01) | VO | [10](10-api-feasibility.md) B4; [12](12-legal.md) §4 |

#### 3.11 İtibar ve marka (R-ITB)

| Kimlik | Risk (açıklama) | Tetikleyici | O | E | P | Hedef | KRI | Önleme | Hafifletme / plan B | Sahip | Kaynak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ITB-01 | **Hava tahmini yanlış çıkar** ("yağmur yok dediniz"): grup kötü hafta sonu geçirir, ürün suçlanır. | K-18 artışı; sosyal medyada şikâyet | 4 | 3 | 12 | 6 | K-18 | 8–16 gün için "düşük güven" etiketi; "Resmî meteorolojik uyarı değildir; MGM uyarılarını kontrol edin." notu; G-3'ten itibaren hava uyarısı | Hava ağırlığını düşür; kartta tahmin zamanı ve kaynağı | PO | [30](30-prd.md) §4.3, §4.6, §11; [31](31-group-trip-journey.md) J-12 |
| ITB-02 | **Hesaplaşma anlaşmazlıkları ve "platform parayı tuttu" algısı:** "Gönderdim/Aldım" inkârı; kullanıcı ödemeyi platformdan bekler. | K-17 > %10 | 3 | 3 | 9 | 4 | K-17 | İL-03 dili; "Transfer kendi bankanız üzerinden yapılır; [marka] para tutmaz ve aktarmaz." metni; durum geçmişi; geri alma | Hesaplaşma önerisini kapat; yalnız defter | PO | [30](30-prd.md) LED-02, LED-03; [40](40-architecture.md) §15 |
| ITB-03 | **Yanlış tesis bilgisi:** köpek kabulü, açıklık, yol durumu ya da fiyat yanlış; grup yolda kalır ya da kapıdan döner. | K-06 > 2 / 100 plan görüntüleme | 4 | 4 | 16 | 8 | K-06, K-04 | Alan bazında kaynak ve tarih; tazelik SLA'sı; "Bu bilgi yanlış" (PLC-04); şart olarak seçilen nitelik doğrulanmamışsa ceza | 24 saat içinde düzeltme; tesisi askıya al; etkilenen planlara bildirim | VO | [30](30-prd.md) PLC-04, Ek A.6; [11](11-turkey-supply.md) §5 |
| ITB-04 | **Kapora kaybı ya da tesis iptali:** platform taraf değil ama kullanıcı sorumlu tutar; tüketici şikâyeti. **[HUKUK-UZMAN]** | Kapora kaybı şikâyeti | 3 | 3 | 9 | 4 | K-06 | Plan beyanı (PLC-05 AC2); `bookingStatus` bilgisi (J-36) | Tesisi askıya al; kullanıcıya rehberlik | PO | [31](31-group-trip-journey.md) §15, J-36 |
| ITB-05 | **Kişisel veri ihlali kamuya yansır** (davet linki, IBAN, misafir verisi). | Güvenlik olayı + basın ya da sosyal medya | 2 | 5 | 10 | 4 | K-23 | §6 güvenlik önlemleri; olay müdahale planı; bildirim prosedürü (HUK-15) | Şeffaf bildirim; etkilenen özelliği kapat | GS | [12](12-legal.md) §8; [40](40-architecture.md) §15 |
| ITB-06 | **Marka ve alan adı:** isim seçilmedi; `.app` alanı ya da marka tescili çakışır; geç değişiklik maliyetli. | Tescil itirazı | 3 | 2 | 6 | 2 | K-35 | Kod ve paketlerde `travel`, `weekend-radar`; kapalı beta öncesi marka araştırması | Yeniden adlandırma | PO | [03](03-naming.md); CLAUDE.md |
| ITB-07 | **Tarafsızlık şüphesi:** affiliate kartlarının sıralamayı etkilediği ya da reklamın gizlendiği algısı. | Kullanıcı şikâyeti | 2 | 3 | 6 | 2 | K-31 | Ücretli sıralama yok; sıralama ölçütü görünür; affiliate kartı ayrı bileşen | Affiliate kartlarını kaldır | PO | [30](30-prd.md) İL-06, İL-07, OUT-01 |

### Açık soru
- Bazı riskler birbirinin nedenidir (ARZ-03 → ARZ-01; OPS-02 → ARZ-02; HUK-07 → AI kapalı lansman). Kayıt nedenleri ayrı satırda tutuyor; ikinci turda neden–sonuç bağları ayrı bir sütunla mı gösterilmeli?
- Hedef puanlar, ilgili önleme işlerinin [50-roadmap.md](50-roadmap.md)'de takvime girdiğini varsayıyor. 50 yazıldı ve §14'te takvim risklerini (TR-01…TR-14) bu kayda bağladı; her Kritik ve Yüksek riskin önleme işinin 50 §3 iş kırılımında bir kaleme bağlanması ikinci turun işi.

---
## 4. Isı haritası ve en yüksek 15 risk

### Doğrulanmış
- Isı haritası §3'teki 106 satırdan üretildi; her kimlik haritada bir kez geçer. Satır sayıları ve P = O × E çarpımları dokümanın kendi tablolarından yeniden hesaplanarak kontrol edildi.
- Kartlardaki olgular (eşikler, SLA'lar, yaptırımlar) ilgili satırın "Kaynak" sütunundaki dokümanlardan alındı.

### Varsayım
- Bütün puanlar V. Kartlardaki "ilk 72 saat" planları, ekibin 1 geliştirici + yarı zamanlı veri operasyonu olduğu varsayımıyla yazıldı.
- Bant dağılımı (V): **Kritik 13, Yüksek 36, Orta 51, Düşük 6**. Önlemler uygulanırsa hedef dağılım (V): Yüksek 2 (PAZ-01, ARZ-03), Orta 41, Düşük 63; kalan puanı 15 ve üstü olan risk yok.

### Öneri

#### 4.1 Isı haritası (5 × 5)

Satırlar etki (E), sütunlar olasılık (O). Hücredeki kalın sayı P'dir. Bant: Kritik 15–25, Yüksek 10–14, Orta 5–9, Düşük 1–4.

| E \ O | O1 Çok düşük | O2 Düşük | O3 Orta | O4 Yüksek | O5 Çok yüksek |
| --- | --- | --- | --- | --- | --- |
| **E5 Öldürücü** | **5** · — | **10** · HUK-01, HUK-10, TEK-07, GUV-04, GUV-08, ITB-05 | **15** · HUK-05, FIN-04, EKP-01 | **20** · PAZ-01, ARZ-01 | **25** · — |
| **E4 Ciddi** | **4** · GUV-11, GUV-16, PAR-02 | **8** · ARZ-09, HUK-06, TEK-09, GUV-05, GUV-07, GUV-10, AI-01, OPS-01, PAR-05, PAR-08 | **12** · PAZ-02, PAZ-04, PAZ-05, PAZ-09, ARZ-04, HUK-02, HUK-04, HUK-08, TEK-01, TEK-04, TEK-12, GUV-03, GUV-18, OPS-02, FIN-05, EKP-05 | **16** · PAZ-03, ARZ-02, ARZ-03, ARZ-05, TEK-05, EKP-02, ITB-03 | **20** · — |
| **E3 Orta** | **3** · — | **6** · HUK-11, HUK-13, TEK-06, GUV-02, GUV-12, GUV-15, GUV-17, AI-03, AI-08, PAR-01, ITB-07 | **9** · PAZ-06, ARZ-07, ARZ-08, HUK-09, HUK-15, HUK-16, TEK-02, TEK-03, TEK-08, GUV-14, OPS-03, OPS-05, FIN-03, EKP-03, EKP-04, PAR-06, ITB-02, ITB-04 | **12** · PAZ-07, PAZ-08, ARZ-06, HUK-03, HUK-07, GUV-01, GUV-09, GUV-13, GUV-20, AI-04, OPS-04, FIN-06, ITB-01 | **15** · FIN-01 |
| **E2 Küçük** | **2** · — | **4** · HUK-14, GUV-19, PAR-03 | **6** · HUK-12, TEK-10, TEK-11, GUV-06, AI-02, AI-06, AI-07, PAR-04, PAR-07, ITB-06 | **8** · FIN-02, EKP-06 | **10** · AI-05 |
| **E1 İhmal edilebilir** | **1** · — | **2** · — | **3** · — | **4** · — | **5** · — |

**Okuma.** Ağırlık merkezi O3–O4 × E3–E4 bölgesinde. Kırmızı köşede (O ≥ 4, E ≥ 4) dokuz risk var: yedisi arz, pazar ve ekip kaynaklı, biri itibar (ITB-03); teknik kaynaklı olan yalnız TEK-05 (mimari yük), güvenlik kaynaklı yok. Güvenlik riskleri çoğunlukla O2 × E4–E5'te: tasarım güçlü, ama uygulama ve kanıt henüz yok.

#### 4.2 En yüksek 15 riskin seçimi

| Sıra | Kimlik | P | Hedef | Seçim gerekçesi |
| --- | --- | --- | --- | --- |
| 1 | PAZ-01 | 20 | 12 | Kritik |
| 2 | ARZ-01 | 20 | 9 | Kritik; kapı 3'ü engeller |
| 3 | ARZ-02 | 16 | 9 | Kritik |
| 4 | ARZ-05 | 16 | 9 | Kritik; koruma metriği |
| 5 | ARZ-03 | 16 | 12 | Kritik |
| 6 | ITB-03 | 16 | 8 | Kritik |
| 7 | PAZ-03 | 16 | 9 | Kritik |
| 8 | TEK-05 | 16 | 9 | Kritik |
| 9 | EKP-02 | 16 | 8 | Kritik |
| 10 | HUK-05 | 15 | 5 | Kritik; E5; kapı 2'yi engeller |
| 11 | FIN-04 | 15 | 9 | Kritik; E5 |
| 12 | EKP-01 | 15 | 8 | Kritik; E5 |
| 13 | FIN-01 | 15 | 9 | Kritik |
| 14 | HUK-02 | 12 | 6 | 12 puanlı 29 risk arasından: E4 ve doğrulama sürecinin tamamını belirliyor (kapı 2 ve 3) |
| 15 | TEK-01 | 12 | 6 | 12 puanlı riskler arasından: E4 ve en geç 26.02.2027'de karar gerektiriyor (S-10; 40 §20.2 #1) |

Eşitlik kuralı: önce P, sonra E, sonra "bir yayın kapısını ya da kod başlangıcını engelliyor mu", sonra sahibin bugün eyleme geçebilmesi.

#### 4.3 Kart PAZ-01 — Grup planı büyüme motoru olmaz

- **Senaryo.** Kapalı betada organizatörler plan açar ve linki WhatsApp grubuna atar. Davetlilerin yarısı linki açar, azı katılır, neredeyse hiçbiri sonraki hafta sonu için kendi planını açmaz. Plan başına yeni katılımcı 1–2'de kalır. Edinim tamamen davet koduna bağlı kalır; büyüme durur.
- **Öncü göstergeler.** K-10 (plan başına yeni katılımcı) < 4; K-12 (misafir → hesap, 60 gün) < %15; K-11 (davetten gelen yeni organizatör) düşük; K-08 (davet açılışı → katılım) < %50.
- **Önleme adımları.**
  1. Grup modülü kodlanmadan önce (V: 31.03.2027), 10 gerçek grupla elle yürütülen (concierge) test: plan PDF/WhatsApp metni olarak elle hazırlanır, oylama Google Form ya da WhatsApp anketiyle yapılır; plan başına yeni katılımcı ve "ikinci plan" niyeti ölçülür (V: 4 hafta).
  2. Misafir akışı hesapsız ve uygulamasız (GRP-03, NFR-13); oy tek dokunuş.
  3. Paylaşım kartı ve WhatsApp'a hazır karar özeti (GRP-12).
  4. Kill/pivot eşiği yazılı: kapalı betanın 8. haftasında K-10 < 2 ve K-12 < %5 ise grup modülü dondurulur (V).
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Huni (davet açılışı → katılım → oy → karar) bölge ve organizatör tipine göre kırılır; tek bir adımın mı çöktüğü bulunur.
  - 24–48 saat: 5 organizatör ve 5 davetliyle 20 dakikalık görüşme; "neden katılmadın" sorusu.
  - 48–72 saat: PO, üç seçenekten birini yazılı seçer: (a) en çok düşen adımı düzelt ve 4 hafta daha ölç, (b) grup özelliğini "karar + maliyet + defter"e daralt (PAZ-03 plan B), (c) Radar-yalnız ürün ya da tesis tarafı pivotu için §9 Hikâye 2 kararını uygula.

#### 4.4 Kart ARZ-01 — Pilot bölgede yeterli belgeli arz yok

- **Senaryo.** Kod başladıktan 5 ay sonra veri girişi hızlanır, ama İğneada'da belge numarası doğrulanabilen konaklama 12'de kalır. Kapı 3 (bölge başına ≥ 25 belgeli konaklama, fiyatı 45 günden yeni; ≥ 5 aktivite; ≥ 10 yeme-içme) sağlanmaz. Kapalı beta tek bölgeyle açılır ya da ertelenir; Radar boş sonuç oranı %10'u aşar.
- **Öncü göstergeler.** K-01 (bölge başına belgeli konaklama), K-02 (aktivite, yeme-içme), K-39 (tesis görüşmesi iş birliği oranı); boş sonuç oranı > %10 ([30-prd.md](30-prd.md) §13).
- **Önleme adımları.**
  1. Elle sayım, 26.02.2027'ye kadar ([50-roadmap.md](50-roadmap.md) §11): her bölgede evren listesi (SAVİBU, Kartepe rehberi, OTA liste sayfalarındaki adlar yalnız aday listesi için, veri kopyalanmadan) → KTB ekranında tekil elle sorgu → belge türü sütunu.
  2. 20 tesisle görüşme: belge no, fiyat, sezon, köpek politikası, fotoğraf lisansı vermeye istekli mi? (A-03, §7).
  3. Bölge başına go/no-go eşiği: sayım < 25 ise bölge sınırı genişletilir ya da 3. aday bölge açılır ([11-turkey-supply.md](11-turkey-supply.md) §6).
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: VO bölge başına açığı çıkarır (kaç tesis, hangi alan eksik: belge, fiyat, fotoğraf).
  - 24–48 saat: Açığın kaynağı sınıflandırılır: arz gerçekten yok (ARZ-03) mu, tesis isteksiz (ARZ-04) mi, kapasite yok (ARZ-02) mu?
  - 48–72 saat: PO kararı: bölgeyi genişlet, bölgeyi ertele ya da kapı 3 eşiğini yazılı gerekçeyle düşür (yalnız konaklama sayısı; belge kuralı asla gevşemez, İL-01).

#### 4.5 Kart ARZ-02 — Belge doğrulaması elle ölçeklenmez

- **Senaryo.** Her tesis için KTB ekranında tekil sorgu, kanıt ekran görüntüsü, dört göz onayı ve 180 günde bir yenileme gerekir. İki bölgede 70 tesis olduğunda yenilemeler, yeni girişlerle aynı kapasiteyi yer. Kuyruk büyür, belge süresi dolan tesisler yayından düşer.
- **Öncü göstergeler.** K-03 (kuyruk yaşı, onaycı bekleyen kayıt), K-04 (tazelik), haftalık doğrulama kapasitesi / 150. günü geçen tesis sayısı.
- **Önleme adımları.**
  1. Zaman–hareket ölçümü: 10 tesis kronometreyle doğrulanır; tesis başına dakika ve hata oranı kaydedilir (A-05).
  2. Yenilemeleri 150. günden itibaren takvime yay (ADM-04); aynı gün dolan tesisleri dağıt.
  3. Doğrulama kontrol listesi ve kanıt şablonu; editör ve doğrulayıcı ayrı kişi (OPS-02).
  4. Bakanlıktan toplu doğrulama yolu için yazılı başvuru (HUK-02).
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Kuyruk, belge süresi en yakın dolacak sıraya göre yeniden sıralanır; yeni tesis girişi durdurulur.
  - 24–48 saat: Sözleşmeli ikinci doğrulayıcı (V) devreye alınır; PO geçici olarak onaycı olur.
  - 48–72 saat: Bölge başına aktif tesis sayısı sınırı belirlenir (V: kapasiteye göre); en az önerilen tesisler "yayında değil" durumuna alınır.

#### 4.6 Kart ARZ-05 — Veri tazeliği bozulur

- **Senaryo.** Fiyatlar 45 günde "güncel olmayabilir" etiketi alır, 90 günde gizlenir; açıklık 90 gün, iletişim 180 gün. Sezon geçişinde (Nisan, Eylül) fiyatların çoğu aynı anda eskir. Tazelik koruma metriği %95'in altına iner; kartların fiyatsız kalması planları değersizleştirir.
- **Öncü göstergeler.** K-04 (alan bazında tazelik); 30 gün içinde eskiyecek alan sayısı; sezon başlangıcına kalan gün.
- **Önleme adımları.**
  1. Tazelik panosu ve haftalık özet Must (ADM-04).
  2. Sezon öncesi "toplu fiyat turu" takvimi (V: Mart ve Ağustos sonu).
  3. Tesisle standart WhatsApp mesajı ve yanıt kaydı (yalnız tesisin kendi beyanı; scraping yok).
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Eskiyen alanlar önerilme sıklığına göre sıralanır; en çok görünen 20 tesis önce.
  - 24–48 saat: VO + PO toplu arama/mesaj turu.
  - 48–72 saat: Tazelenemeyen tesislerde fiyat yerine "fiyat için tesise sorun" gösterilir; kişi başı maliyet hesabı bu tesislerde kapanır.

#### 4.7 Kart ARZ-03 — Mikro tesisler belge türüne uymaz

- **Senaryo.** Pilot bölgelerdeki küçük kamp alanları ve bungalov işletmeleri KTB'nin kamping tanımına (≥ 10 ünite, bungalov ≤ %20) uymaz; basit konaklama başvuru penceresi kapanmış. Listelenebilir evren ürünün vaat ettiği "kamp ve bungalov" arzının küçük bir kısmı kalır. Ürün, otelleri listeleyen sıradan bir rehbere döner.
- **Öncü göstergeler.** K-01 içinde belge türü dağılımı; sayımda "belgesi yok / türü belirsiz" oranı; K-39.
- **Önleme adımları.**
  1. Avukat sorusu 12, en geç 31.03.2027: hangi belge türleri hangi tesis tipini kapsar? **[HUKUK-UZMAN]**
  2. Sayımda belge türü ve ünite sayısı sütunu.
  3. Konumlandırma kararı: "belgeli kamp/bungalov" vaadi yerine "belgeli konaklama + doğa planı" dili.
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Sayım belge türüne göre raporlanır; hangi tiplerin yasal olarak listelenebildiği netleşir.
  - 24–48 saat: Avukatla kısa görüşme; 7464 izinli konutların ayrı tür olarak gösterilip gösterilemeyeceği (HUK-04).
  - 48–72 saat: PO, pazarlama vaadini ve Radar "his" seçeneklerini mevcut arza göre günceller; belgesiz tesis listelenmez (İL-01).

#### 4.8 Kart ITB-03 — Yanlış tesis bilgisi grubu yolda bırakır

- **Senaryo.** "Köpek kabul edilir" bilgisi 170 gün önce doğrulanmış; tesis politikasını değiştirmiş. 12 kişilik grup köpekle kapıdan döner; olay sosyal medyada paylaşılır. Pilot bölgede güven tek olayla kaybolur.
- **Öncü göstergeler.** K-06 ("Bu bilgi yanlış" bildirimi / 100 plan görüntüleme), K-04 (tazelik); şart olarak seçilen niteliklerin (evcil, açıklık) doğrulama yaşı.
- **Önleme adımları.**
  1. Alan bazında kaynak ve doğrulama tarihi kullanıcıya görünür (PLC-04, Ek A.6).
  2. Şart olarak seçilen nitelik doğrulanmamışsa ya da SLA'sı geçmişse plan elenir ya da cezalandırılır.
  3. Karar kilitlendiğinde organizatöre "tesisi arayıp teyit edin" kontrol listesi (J-36).
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Tesis askıya alınır; etkilenen açık planlara bildirim; bildiren kullanıcıya yanıt.
  - 24–48 saat: Kök neden: kaynak yanlış mı, eskimiş mi, girişte mi hata? Aynı alan bölgedeki diğer tesislerde de kontrol edilir.
  - 48–72 saat: Düzeltme, kanıt ve kamuya açık kısa açıklama (gerekirse); tazelik SLA'sı o alan için kısaltılır.

#### 4.9 Kart PAZ-03 — Katılımcılar WhatsApp'tan çıkmaz

- **Senaryo.** Link açılır, ama katılım ekranı, ad girme ve oy adımları WhatsApp anketine göre ağır gelir. Organizatör "herkes WhatsApp'ta oy versin" der; platform yalnız organizatörün not defteri olur. Ağ etkisi başlamaz.
- **Öncü göstergeler.** K-08 (davet açılışı → katılım) < %50; K-09 (oy katılımı) < %70; katılım ekranında terk oranı.
- **Önleme adımları.**
  1. Davet açılışından oya en çok 2 dokunuş (V); hesap, uygulama ve e-posta gerekmez.
  2. OG kartı ve WhatsApp'a hazır metin: "Oy vermek için dokun".
  3. Concierge testinde (PAZ-01 adım 1) WhatsApp anketi ile karşılaştırmalı ölçüm.
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Katılım hunisi adım adım; en çok terk edilen ekran bulunur.
  - 24–48 saat: 5 davetliyle görüşme; ekran kaydı (rızayla) ya da kullanılabilirlik testi.
  - 48–72 saat: En çok terk edilen adım kaldırılır ya da birleştirilir; gerekirse "oylamayı WhatsApp'a bırak, karar ve maliyeti burada tut" daraltması.

#### 4.10 Kart TEK-05 — Mimari tek geliştirici için ağır

- **Senaryo.** PRD, Must kapsamını 1 geliştiricide 6–8 ay varsaymıştı ([30-prd.md](30-prd.md) §3). [50-roadmap.md](50-roadmap.md) iş kırılımıyla A'da kapalı betaya 21–24 ay (P50–P85, V) buldu (TEK-12). İki API süreci, ayrı Python `ai` servisi, RLS, outbox, iki OpenAPI belgesi, Valhalla, karo sunucusu ve 68 P0 kanıtı bu süreyi daha da uzatabilir. A'da kapalı beta kışa düşer (PAZ-07), nakit erir (FIN-04).
- **Öncü göstergeler.** K-34 (planlanan / gerçekleşen iş), K-25 (P0 ilerlemesi); "altyapıya harcanan süre / özelliğe harcanan süre" oranı.
- **Önleme adımları.**
  1. Kapalı betanın ilk sürümünden mobil uygulamayı, `ai` servisini ve IBAN'ı çıkar (bayraklar zaten var).
  2. Valhalla yerine ilk ayda gece ön hesaplanan süre matrisi seçeneğini değerlendir (TEK-03 plan B; ADR değişikliği gerekir, Açık soru).
  3. Altyapıyı kod olarak, ama en küçük topolojiyle kur (40 §9.3).
  4. Her ay "kapsam kesme" toplantısı; kesilen her şey PRD MoSCoW'da Should/Could'a iner.
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Kalan iş Must/Should olarak yeniden sayılır; kritik yol çıkarılır.
  - 24–48 saat: TL, sadeleştirme ADR'si önerir (ör. admin API'yi ayrı süreç yerine aynı süreçte ayrı port; bu paylaşılan kararı değiştirir, PO onayı ve 40 güncellemesi gerekir).
  - 48–72 saat: PO yeni tarih ya da yeni kapsam seçer; [50-roadmap.md](50-roadmap.md) güncellenir.

#### 4.11 Kart EKP-02 — Tükenmişlik ve odak kaybı

- **Senaryo.** Kurucu hem ürün sahibi, hem veri operasyonunun yarısı, hem hukuk takibi, hem finans; tek geliştirici hem TL hem GS. Haftalar 60 saate çıkar; güvenlik kanıtları ve tazelik turları atlanır. Üç ay sonra ekip yavaşlar ya da proje askıya alınır.
- **Öncü göstergeler.** K-34 (haftalık saat, planlanan/gerçekleşen); atlanan rutinler (haftalık tazelik özeti, olay özeti) sayısı.
- **Önleme adımları.**
  1. Haftalık kapasite sınırı (V: 45 saat) ve yazılı "yapmayacağımız işler" listesi.
  2. Veri operasyonunu yarı zamanlı ikinci kişiye ver (OPS-02 ile aynı çözüm).
  3. Rutinleri otomatikleştir (tazelik ve olay özetleri e-postayla gelir).
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Bir hafta yalnız bakım; yeni özellik yok.
  - 24–48 saat: Açık işlerin üçte biri ertelenir ya da kesilir.
  - 48–72 saat: Destek ve veri operasyonu için dış yardım bütçesi kararı (FS).

#### 4.12 Kart HUK-05 — Hazır plan paket tur sayılır **[HUKUK-UZMAN]**

- **Senaryo.** Radar'ın "konaklama + aktivite + yeme-içme + kişi başı toplam" planı, Paket Tur Sözleşmeleri Yönetmeliği'ndeki "bağlantılı/birleşik düzenleme" ya da 1618 sayılı Kanun kapsamında acentaya münhasır "tur oluşturma/tanıtma" sayılır. Bakanlık ya da rakip şikâyetiyle çekirdek özellik durur.
- **Öncü göstergeler.** K-35 (avukat sorusu 3 yanıtlandı mı?); rakip ya da meslek örgütü yazısı; kullanıcı şikâyetinde "paket" kelimesi.
- **Önleme adımları.**
  1. Avukat sorusu 3, en geç 31.03.2027 ([50-roadmap.md](50-roadmap.md) TR-03); yanıt gelmeden kişi başı toplam gösterilmez.
  2. İL-04: bileşen bazlı gösterim, "tahmini" etiketi, "paket" ve "tur" kelimeleri yasak, ayrı sözleşme beyanı; J-28.
  3. Platform rezervasyon almaz, fiyat paketlemez, ödeme tutmaz (İL-03; MVP'de rezervasyon ve ödeme yok).
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Kişi başı toplam ve "hazır plan" etiketi bayrakla kapatılır; yalnız bileşen dökümü kalır.
  - 24–48 saat: Avukatla görüşme; resmi yazıya yanıt taslağı.
  - 48–72 saat: PO kararı: (a) bileşen dökümüyle devam, (b) A grubu acentayla iş birliği, (c) hazır planı "fikir listesi"ne indir.

#### 4.13 Kart FIN-04 — Gelir modeli bulunamaz, nakit biter

- **Senaryo.** MVP gelir üretmez (affiliate düşük, FIN-01; rezervasyon ve ödeme yok). Barındırma, avukat, veri operasyonu ve geliştirici maliyeti sürer. Kapalı beta sonunda yatırım ya da gelir sinyali yoktur; proje durur.
- **Öncü göstergeler.** K-33 (runway, ay); K-31 (dış tıklama / karar); tesislerden ücret ödeme niyeti (görüşme notları).
- **Önleme adımları.**
  1. Aylık harcama tavanı ve yazılı kill/pivot tarihi (V: runway 6 ayın altına indiğinde karar toplantısı).
  2. Tesis tarafı gelir hipotezini 26.02.2027'ye kadar 20 görüşmeyle test et (A-17; affiliate'ten ve platform içi rezervasyondan ayrı model).
  3. [51-financials.md](51-financials.md) düşük senaryosunu taban plan say.
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Bütün değişken giderler listelenir; kesilebilecekler (AI, yedek sağlayıcılar, mobil) kapatılır.
  - 24–48 saat: Bakım modu maliyeti hesaplanır (yalnız veri + web).
  - 48–72 saat: PO kararı: bakım modu, ortaklık görüşmesi ya da kapatma; kapatma durumunda KVKK silme planı (41 §15).

#### 4.14 Kart EKP-01 — Bus factor = 1

- **Senaryo.** Tek geliştirici iki ay hastalanır ya da başka işe geçer. Sırlar, sağlayıcı hesapları, alan adı ve dağıtım bilgisi tek kişidedir. Kesinti olur, kimse müdahale edemez; Bakanlık uyarısı 24 saatte uygulanamaz (OPS-01).
- **Öncü göstergeler.** K-34; "yalnız bir kişinin erişebildiği" kritik varlık sayısı (V: hedef 0); güncel olmayan runbook sayısı.
- **Önleme adımları.**
  1. Erişim emaneti: sır kasası, IdP, alan adı, barındırma ve e-posta sağlayıcısı hesaplarında ikinci yetkili (PO); break-glass prosedürü.
  2. Runbook'lar: dağıtım, geri alma, geri yükleme, 24 saat kaldırma, anahtar rotasyonu.
  3. Sözleşmeli yedek geliştirici ile tanışma ve erişim provası (V: kapalı beta öncesi).
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: PO break-glass ile erişimi doğrular; dağıtımlar dondurulur.
  - 24–48 saat: Yedek geliştirici devreye alınır; yalnız runbook'taki işlemler yapılır.
  - 48–72 saat: Kapsam bakım moduna indirilir; kullanıcılara gerekiyorsa bilgi verilir.

#### 4.15 Kart FIN-01 — Affiliate geliri düşük kalır

- **Senaryo.** Viator'ın %8 komisyonu ve 30 günlük çerezi, Sapanca'daki az sayıda ürünle sınırlı; İğneada'da ürün yok. Booking'in doğrudan programı kapalı; Türk OTA'larında açık program yok. Affiliate geliri barındırma giderini bile karşılamaz.
- **Öncü göstergeler.** K-31 (dış tıklama / karar < 2); affiliate dönüşümü (partner raporu); partnerin ürün sayısı.
- **Önleme adımları.**
  1. Affiliate gelirini planlarda sıfıra yakın varsay (V); [51-financials.md](51-financials.md) ile karşılaştır.
  2. Tesis tarafı model (talep yönlendirme, abonelik) için ayrı hipotez ve test (affiliate değil; platform içi rezervasyon da değil).
  3. Affiliate otel kartları HUK-03 nedeniyle zaten kapalı başlar.
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Tıklama → dönüşüm hunisi partner raporlarıyla karşılaştırılır.
  - 24–48 saat: Kart yerleşimi ve ifşa metni gözden geçirilir (tarafsızlık bozulmadan, ITB-07).
  - 48–72 saat: Gelir planı FIN-04'e devredilir; affiliate "yan gelir" olarak yeniden sınıflanır.

#### 4.16 Kart HUK-02 — KTB sorgusunun otomasyonu yasak ya da riskli **[HUKUK-UZMAN]**

- **Senaryo.** Doğrulama ölçeklenmediği için (ARZ-02) KTB tesis arama ekranını otomatik sorgulama fikri gelir. Ekranın Yasal Uyarı metni otomatik ve toplu erişimi yasaklıyorsa bu, hem kullanım koşulu ihlali hem de olası ceza hukuku riski olur; Faz 0'da Yasal Uyarı metni okunmadı ([10-api-feasibility.md](10-api-feasibility.md) B4).
- **Öncü göstergeler.** K-35 (avukat görüşü alındı mı?); K-03 (kuyruk baskısı otomasyon talebini artırır).
- **Önleme adımları.**
  1. Varsayılan: otomasyon yok, yalnız elle tekil sorgu ve kanıt (S-06).
  2. Avukat: Yasal Uyarı metni ve otomasyonun hukuki durumu; Bakanlıktan yazılı toplu doğrulama ya da veri paylaşımı izni istenebilir mi?
  3. Alternatif kanıtlar: tesisin kendi belge görüntüsü + OTA'da görünen belge no + elle sorgu.
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Varsa otomatik sorgu girişimi durdurulur; loglar saklanır.
  - 24–48 saat: Avukat görüşü; gerekirse Bakanlığa açıklama.
  - 48–72 saat: Doğrulama süreci yalnız elle yürütülür; kapasite planı ARZ-02'ye göre güncellenir.

#### 4.17 Kart TEK-01 — PostGIS/pgvector Türkiye barındırmasında yok

- **Senaryo.** Huawei TR-Istanbul'da yönetilen PostgreSQL'de PostGIS (ve pg_trgm) yok ya da eski sürüm; Bulutistan'da yönetilen DB ve KMS yok. Postgres VM'de işletilir: yedek, PITR, güncelleme ve izleme ekibin üstüne biner (TEK-05, TEK-07 artar).
- **Öncü göstergeler.** K-28 (sağlayıcıdan yazılı teyit geldi mi, geri yükleme tatbikatı sonucu).
- **Önleme adımları.**
  1. Yazılı teyit en geç 26.02.2027 (S-10; [50-roadmap.md](50-roadmap.md) TR-04): PG16+, PostGIS 3.4+, pg_trgm, (ileride) pgvector, PITR, bölgesel KMS, fiyat ([40-architecture.md](40-architecture.md) §20.2 #1).
  2. h3 uzantısına bağımlılık yok (41 VM-09); pgvector MVP'de yok (41 VM-10).
  3. Karar kuralı 40 §9.2'ye göre; hukuki şart (NFR-09) netleşmeden AB bölgesi seçilmez.
- **Tetiklenirse ilk 72 saat.**
  - 0–24 saat: Sağlayıcı yanıtı ADR taslağına işlenir.
  - 24–48 saat: VM'de Postgres + yedek ajanı için iş yükü tahmini; RPO/RTO etkisi.
  - 48–72 saat: PO + TL kararı: VM'de işlet (riski ADR ile kabul et), ikinci sağlayıcı, ya da NFR-09 için avukat görüşüne göre başka bölge.

### Açık soru
- Kart sayısı 15 ile sınırlı; 12 puanlı 29 riskten 27'si kart dışında kaldı. Bunlar (ör. HUK-04, HUK-08, GUV-03, OPS-02, FIN-05, TEK-12) için kısa kart gerekli mi?
- Kartlardaki kill/pivot eşikleri (PAZ-01, FIN-04) PO tarafından onaylanmadı; onaylanmadan "Tetiklendi" kararı kimin?
- TEK-05 kartındaki sadeleştirme seçenekleri (admin API'nin ayrı süreçten çıkması, Valhalla yerine ön hesaplanan matris) paylaşılan teknik kararları değiştirir; bu doküman değiştirmez, yalnız soru olarak bırakır.

---
## 5. Hukuk riskleri

**Bu bölüm hukuki görüş değildir.** Her satır bir avukata sorulacak somut soruyu ve görüş gelmeden önce hangi ihtiyatlı varsayılanla yayına çıkılacağını yazar. Yayın kapısı: [30-prd.md](30-prd.md) §14 kapı 2 (hukuk).

### Doğrulanmış
- [12-legal.md](12-legal.md) Risk matrisi sekiz iş modelini (affiliate yönlendirme, Weekend Radar hazır planı, belgeli tesisleri bilgi olarak listeleme, belgesiz tesisleri listeleme, grup masraf kaydı, grup adına ödeme toplama, platform içi rezervasyon, dinamik paket) ayrı satırlarda değerlendiriyor. "Grup adına ödeme toplama", "platform içi rezervasyon" ve "dinamik paket" için "MVP'de yapılabilir mi?" sütunu **Hayır**.
- Aynı doküman avukata 17 soruyu öncelik sırasıyla listeliyor ve 17 maddelik "MVP için hukuki asgari gereklilikler" veriyor ([12-legal.md](12-legal.md) "Avukata sorulacak sorular", "MVP için hukuki asgari gereklilikler").
- Platformun Bakanlık uyarısından sonra 24 saat içinde kaldırma yükümlülüğü ve ilan başına idari para cezası ([12-legal.md](12-legal.md) §4); 6493 md. 28 kapsamında izinsiz ödeme hizmeti için hapis cezası ([12-legal.md](12-legal.md) §7).
- AYM K.2026/42 iptal kararı 02.03.2027'de yürürlüğe giriyor ([12-legal.md](12-legal.md) §2, soru 13).
- PRD, KVKK yurt dışı aktarımın çözülmesini AI için lansman ön koşulu sayıyor; çözülmezse AI kapalı başlar ([30-prd.md](30-prd.md) §9, S-03).

### Varsayım
- Avukat görüşlerinin gelme süresi (V): öncelikli 6 soru için 4–6 hafta, tamamı için 8–12 hafta. Maliyet doğrulanamadı (FIN-05). [50-roadmap.md](50-roadmap.md) avukat görüşü için son tarihi 31.03.2027 olarak koyuyor (TR-03); "Karar tarihi" sütunu buna göre.
- "İhtiyatlı varsayılan" sütunundaki her seçenek, ürünün çekirdeğini (belgeli tesis listesi + Radar + grup kararı + masraf kaydı) çalışır bırakır; bu, [30-prd.md](30-prd.md) bayraklarına ve MoSCoW'a göre değerlendirildi.

### Öneri

#### 5.1 Hukuk riskleri ↔ [12-legal.md](12-legal.md) eşlemesi

Durum sütunu: **Açılabilir** = görüş beklenmeden, ihtiyatlı varsayılanla kapı 2 için engel değil. **Koşullu** = belirtilen koşul sağlanırsa açılabilir. **Kapalı** = görüş ya da iş tamamlanmadan kapı 2 açılmaz.

| Kimlik | [12-legal.md](12-legal.md) eşleşmesi | Avukata sorulacak somut soru | Görüş gelmeden ihtiyatlı varsayılan | Kapı 2 durumu | Karar tarihi (V) |
| --- | --- | --- | --- | --- | --- |
| HUK-01 | Risk matrisi "Belgesiz tesisleri listeleme" (Yüksek); §4; soru 1 ve 12 | Rezervasyon ve komisyon almayan bir rehber, 2634 md. 33/10'daki "tanıtımına imkân sağlayanlar" kapsamında mı? Belgesi süresi dolmuş tesisin kilitli bir grup kararında (yalnız grup üyelerine) görünmesi "tanıtım" sayılır mı? | Belgesiz tesis hiçbir yüzeyde yok (İL-01); üç katmanlı yayın kuralı | Açılabilir (yayın kuralı ve 24 saat runbook'u tatbik edilmiş olmalı, kapı 4) | 31.03.2027 |
| HUK-02 | §4; [10-api-feasibility.md](10-api-feasibility.md) B4 | KTB tesis arama ekranının Yasal Uyarı metni otomatik ya da toplu sorguyu yasaklıyor mu? Bakanlıktan yazılı toplu doğrulama ya da veri paylaşımı izni hangi yolla istenir? Kanıt olarak ekran görüntüsü saklamak yeterli mi? | Yalnız elle tekil sorgu; otomasyon yok | Açılabilir | 31.03.2027 |
| HUK-03 | Risk matrisi "Affiliate yönlendirme"; soru 2 | Affiliate otel kartlarında belge no göstermek zorunlu mu; partner verisinden gelmiyorsa ne yapılır; uyarı olmadan doğrudan ceza mümkün mü? | Affiliate otel kartı yok (S-02); affiliate yalnız aktivite | Açılabilir | Kapalı beta öncesi |
| HUK-04 | §2 (6563), §4 (7464); soru 10 | Platform 6563 md. 2(1)(d) "aracı hizmet sağlayıcı" mı? ETBİS kaydı gerekli mi? 7464 izinli konutları göstermek 7464 md. 4(1)(e)'yi tetikler mi? | 7464 konut listelemesi kapalı; ETBİS kaydı yapılmaz (görüşe göre) | Koşullu: konut listelemesi kapalı kalırsa | 31.03.2027 |
| HUK-05 | Risk matrisi "Weekend Radar hazır planı" (ek satır); §5; soru 3 | Bileşen fiyatları ve tahmini kişi başı toplam gösterilen, rezervasyonu ayrı sitelerde yapılan plan 6502 md. 51 paket tur ya da Seyahat Acentaları Yön. md. 5(1)(a)(1) "tanıtır, oluşturur" kapsamında mı? Kişi başı toplamın kaldırılması sonucu değiştirir mi? | Kişi başı toplam gösterilmez; yalnız bileşen dökümü, "tahmini", "paket değildir" beyanı (İL-04) | Koşullu: kişi başı toplam kapalı | 31.03.2027 (en yüksek öncelik) |
| HUK-06 | Risk matrisi "Affiliate yönlendirme"; §1, §3; soru 4 | Affiliate modelde 1618 kapsamında acenta belgesi gerekir mi? 2018 Booking.com yaklaşımı yönlendirmeye uygulanır mı? Tıklama başına ve rezervasyon başına komisyon farkı var mı? | Affiliate yalnız aktivite (Viator); konaklama affiliate'i yok | Açılabilir | Kapalı beta öncesi |
| HUK-07 | §8, §9; soru 7 | Hangi standart sözleşme türü? Sağlayıcı değiştirmeden imzalamazsa ne olur? Fail-closed maskeleme, aktarımı kapsam dışına çıkarır mı? | `ai.enabled=false`; ürün AI'sız tam çalışır | Açılabilir (AI kapalı) | Açık beta öncesi |
| HUK-08 | §8 | E-posta (OTP), push, CAPTCHA, hata izleme ve CDN'de TLS sonlandırma yurt dışı aktarım mı? NFR-09 (veri Türkiye'de) hukuken zorunlu mu, yoksa tercih mi? KMS anahtarının yurt dışında olması aktarım sayılır mı? | Yurt içi e-posta sağlayıcısı; push yok; CAPTCHA yalnız eşikte; hata izleme kendi barındırmamızda | Koşullu: e-posta ve CDN kararları yazılı | 31.03.2027 |
| HUK-09 | §8; soru 8 | Davet edilen kişinin (misafir) verisi için hukuki sebep ne? Aydınlatma katılım ekranında yeterli mi? Davet linki "ticari elektronik ileti" sayılır mı? | Misafirden yalnız görünen ad; e-posta isteğe bağlı ve doğrulanır; platform üçüncü kişiye doğrudan ileti göndermez (asgari gereklilik 13) | Açılabilir | Kapalı beta öncesi |
| HUK-10 | Risk matrisi "Grup masraf kaydı" (Düşük) ve "Grup adına ödeme toplama" (Yüksek); §7; soru 6 | Organizatörün IBAN'ını yalnız borçlu üyeye kopyalanabilir metin olarak göstermek 6493 md. 12(1)(g) "hesap bilgisi hizmeti" ya da md. 28(2) "izlenim yaratma" sayılır mı? | LED-04 kapalı; borç listesi + "kendi bankanızdan" metni | Açılabilir (IBAN kapalı) | Kapalı beta sonrası |
| HUK-11 | §1 (Reklam Yön. md. 28/A, 28/B); soru 9 | Sıralama ölçütü sayfası ve affiliate ifşası yeterli mi? Kapalı grup içi notlar md. 28/B "yorum" sayılır mı? | İL-05/06/07; herkese açık yorum yok | Koşullu: sıralama ölçütü sayfası yayında | Kapalı beta öncesi |
| HUK-12 | §4; [31-group-trip-journey.md](31-group-trip-journey.md) J-14 | Yayından kalkan tesisin kilitli karardaki "karar anı özeti" (ad + ilçe) tanıtım sayılır mı? | Yalnız ad + ilçe; belge no ve iletişim düğmesi yok | Açılabilir | Kapalı beta öncesi |
| HUK-13 | — ([40-architecture.md](40-architecture.md) §10.5) | `travel_time_cache` ODbL anlamında türetilmiş veritabanı mı? Kullanıcıya gösterilen süre "produced work" mü? | Önbellek 7 gün; toplu sunum yok; OSM atfı | Açılabilir | Açık beta öncesi |
| HUK-14 | Asgari gereklilik 17 | Viator ve diğer partner şartları içeriğin LLM'e verilmesini ve önbelleklenmesini yasaklıyor mu? (Hukuktan çok sözleşme okuması.) | Partner içeriği LLM'e gitmez; önbellek yok | Açılabilir | Partner açılmadan |
| HUK-15 | §8, §10; asgari gereklilik 11, 14, 16; soru 17 | Künye, bildirim ve kaldırma süreci, trafik logu, aydınlatma ve çerez metinleri, VERBİS ve İYS durumu yeterli mi? İhlal bildirim süresi ve prosedürü ne? | — (ertelenemez) | **Kapalı**: metinler ve süreçler avukat onayıyla tamamlanmalı | Kapalı beta öncesi |
| HUK-16 | §2; Yönetici özeti 9; soru 13 | AYM K.2026/42 sonrası (02.03.2027) marketplace sorumluluğu ne olur? Hangi mevzuat değişiklikleri izlenmeli? | Aylık mevzuat taraması | Açılabilir | 02.03.2027 sonrası ilk gözden geçirme |

#### 5.2 Hukukla bağlantılı diğer riskler

| Kimlik | Hukuki boyut | Avukata soru | İhtiyatlı varsayılan | Kapı 2 durumu |
| --- | --- | --- | --- | --- |
| ARZ-03 | Tesis belge türleri, kamping tanımı | [12-legal.md](12-legal.md) soru 12 | Belge türüne uymayan tesis listelenmez | Açılabilir (ama ARZ-01 kapı 3'ü etkiler) |
| ARZ-07 | Aktivite sağlayıcı izinleri | [12-legal.md](12-legal.md) soru 11 | İzin bilgisi olmayan aktivite listelenmez (V) | Açılabilir |
| ARZ-08 | Fotoğraf telif hakkı ve fotoğraftaki kişiler | HS-24 (aşağıda) | Hak kaydı olmayan görsel yok | Açılabilir |
| AI-04 | Maskelemenin yetersizliği, özel nitelikli veri | [12-legal.md](12-legal.md) soru 7; HS-23 | AI kapalı | Açılabilir (AI kapalı) |
| AI-08 | Yasak terimler (paket, en ucuz, garanti) | [12-legal.md](12-legal.md) soru 3 ve asgari gereklilik 8 | Yasak terim listesi | Açılabilir |
| GUV-13 | Kullanım koşullarında kazıma yasağı ve veritabanı hakkı | HS-26 | Teknik önlemler (RES-01, NET-03) | Açılabilir |
| ITB-04 | Kapora kaybında platformun konumu | HS-25 | Plan beyanı ve "rezervasyon tesisle yapılır" metni | Açılabilir |
| ITB-06 | Marka tescili | HS-27 | Kodda `travel`, `weekend-radar` | Açılabilir (marka seçimi ayrı karar) |

#### 5.3 Avukata yeni sorular ([12-legal.md](12-legal.md) listesine ek)

[12-legal.md](12-legal.md) 1–17 numaralı soruları korur. Aşağıdakiler bu dokümanın eklediği sorulardır; numara 18'den devam eder ve "HS" önekiyle anılır.

| No | Soru | Bağlı risk | Öncelik (V) |
| --- | --- | --- | --- |
| HS-18 | KTB tesis arama ekranının Yasal Uyarı metni otomatik ve toplu sorguya izin veriyor mu? Bakanlıktan yazılı izin ya da toplu veri talebi hangi yolla yapılır? | HUK-02, ARZ-02 | 1 |
| HS-19 | Doğrulama kanıtı olarak KTB ekran görüntüsünü ve tesisin belge görüntüsünü saklamak KVKK ve fikri haklar açısından uygun mu; ne kadar saklanmalı? | HUK-01, ARZ-02 | 2 |
| HS-20 | Yayından kalkan tesisin kilitli karardaki "karar anı özeti" tanıtım sayılır mı? (J-14) | HUK-12 | 3 |
| HS-21 | CDN'de TLS sonlandırma, yurt dışında KMS anahtarı ve hata izleme hizmeti KVKK md. 9 anlamında aktarım mı? NFR-09 zorunlu mu? | HUK-08, TEK-02 | 1 |
| HS-22 | [30-prd.md](30-prd.md) NFR-10 ve [41-data-model.md](41-data-model.md) §15 saklama süreleri (oturum, misafir, defter, denetim, 5651 trafik logu) uygun mu? | HUK-15, GUV-14 | 2 |
| HS-23 | Kullanıcının serbest metinde yazdığı sağlık ya da diyet bilgisi (özel nitelikli veri) için ayrı açık rıza gerekir mi; yapılandırmamak yeterli mi? | AI-04, HUK-07 | 2 |
| HS-24 | Tesisin verdiği fotoğrafların lisans şablonu nasıl olmalı? Fotoğrafta tanınabilir kişi varsa ne yapılır? | ARZ-08 | 3 |
| HS-25 | Kapora kaybı ya da tesis iptalinde, rezervasyon almayan ve ödeme tutmayan platformun sorumluluğu var mı? Hangi bilgilendirme metni yeterli? | ITB-04 | 3 |
| HS-26 | Doğrulanmış tesis veritabanı 5846 kapsamında veritabanı hakkıyla korunur mu? Kullanım koşullarındaki kazıma yasağı nasıl yazılmalı? | GUV-13 | 4 |
| HS-27 | Marka adı ve `.app` alan adı için tescil ve çakışma araştırması (marka seçildiğinde). | ITB-06 | 4 |
| HS-28 | ODbL: `travel_time_cache` ve ilçe sınırları için share-alike yükümlülüğü doğar mı? | HUK-13 | 4 |

#### 5.4 Kapı 2 özeti

| Durum | Riskler |
| --- | --- |
| Açılabilir (ihtiyatlı varsayılanla) | HUK-01, HUK-02, HUK-03, HUK-06, HUK-07, HUK-09, HUK-10, HUK-12, HUK-13, HUK-14, HUK-16 |
| Koşullu | HUK-04 (konut listelemesi kapalı), HUK-05 (kişi başı toplam kapalı), HUK-08 (yurt içi e-posta ve CDN kararı yazılı), HUK-11 (sıralama ölçütü sayfası yayında) |
| Kapalı (iş bitmeden açılmaz) | HUK-15 (temel uyum metinleri ve süreçleri) |

Sonuç: Kapı 2 için **31.03.2027'ye kadar zorunlu avukat işleri** ([50-roadmap.md](50-roadmap.md) TR-03) [12-legal.md](12-legal.md) soru 3, 10 ve HS-18, HS-21'dir; **kapalı beta öncesi zorunlu iş** HUK-15'in tamamlanmasıdır. Diğer görüşler gelene kadar ilgili özellikler kapalı kalır.

### Açık soru
- Avukat bütçesi ve takvimi kimde? (FIN-05; [51-financials.md](51-financials.md).)
- HUK-05 için ihtiyatlı varsayılan (kişi başı toplam yok) ürünün "kişi başı maliyet" vaadini zayıflatıyor. Görüş olumsuz gelirse PRD GRP-09 ve [31-group-trip-journey.md](31-group-trip-journey.md) §12 yeniden yazılmalı mı?
- [12-legal.md](12-legal.md) soru 5 ve 14 (platform içi rezervasyon, tevkifat) MVP dışında; ama ertelenen rezervasyon modeline geçiş kararı için ne zaman sorulmalı?

---
## 6. Güvenlik riskleri

**Bu bölüm güvenlik risklerini [40-architecture.md](40-architecture.md) §15 tehdit modeline ve red-team kataloğunun P0 kontrollerine bağlar.** Kod olmadığı için bütün kontrollerin durumu **Doğrulanacak**; gerekçeli "Uygulanmaz" olanlar ayrıca yazıldı. Katalog değiştirilmedi.

### Doğrulanmış
- [40-architecture.md](40-architecture.md) §15 STRIDE tablosunda yedi yüzey (davet linki, misafir oturumu, masraf defteri, admin paneli, AI ayrıştırma, dış yönlendirme, fotoğraf yükleme) ve 36 tehdit satırı var. Kalan riski **Orta** olan 11 satır, **Düşük** olan 25 satır; **Yüksek** yok.
- [40-architecture.md](40-architecture.md) §14: 68 P0 kontrolün 64'ü bir bileşene bağlandı ve "Doğrulanacak"; 4'ü (TOK-04, PWD-01, PWD-03, PWD-04) gerekçeli "Uygulanmaz" (uygulamada son kullanıcı parolası yok).
- [42-ai-architecture.md](42-ai-architecture.md): AI-02'nin kiracı izolasyonu kısmı MVP'de RAG olmadığı için "Uygulanmaz", çıktı işleme kısmı "Doğrulanacak".
- Red-team kataloğu: AUT-01 "Yönetici için tamamlanmış MFA", AUT-03 "Reset ve davet token'ları", AI-01 "Dolaylı prompt injection ve araç yetkisi", AI-02 "RAG tenant izolasyonu ve çıktı işleme", AI-03 "LLM maliyet bütçesi ve sınırsız tüketim" P0; PKY-01 (oltalamaya dayanıklı MFA), DAT-05 (yedek/geri yükleme) ve OPS-05 P1 (RT, erişim: 11.12.2026).
- PRD yayın kapısı: kapalı beta öncesi her P0 kontrol kanıtlı "Geçti" ya da gerekçeli "Uygulanmaz" ([30-prd.md](30-prd.md) NFR-04, §14 kapı 1).

### Varsayım
- §3.5'teki O ve E değerleri (V), §15'teki nitel "kalan risk" değerlendirmesinden **önceki** durumu ölçer: tasarım var, uygulama ve kanıt yok. Hedef puan, kontrollerin "Geçti" olduğu durumdur.
- 1 geliştirici senaryosunda GS ve TL aynı kişidir. Bu nedenle güvenlik kanıtlarının bağımsız gözden geçirilmesi yoktur (EKP-05); kapalı beta öncesi dış güvenlik incelemesi önerisi bu varsayıma dayanır.

### Öneri

#### 6.1 [40-architecture.md](40-architecture.md) §15 ↔ risk kaydı eşlemesi

| Yüzey | STRIDE (40 §15) | 40 §15 kalan risk | Bu kayıttaki risk | P (V) → Hedef | Ana kontroller | Kontrollerden sonra kalan risk (bu doküman) |
| --- | --- | --- | --- | --- | --- | --- |
| Davet linki | S | Orta | GUV-01 | 12 → 6 | AUT-03, SES-04, RES-01, AZ-01 | Link taşıyıcı sırdır; iptale kadar katılım mümkün → **kabul adayı RKA-01** |
| Davet linki | I (OG, önizleme; log, Referer, CDN) | Düşük | GUV-01, GUV-14 | 12 → 6; 9 → 3 | LOG-02, WEB-03, DSY ailesi (P1) | 40'ta öneri olan "OG URL'inde token yok" kuralı [43-api.md](43-api.md) §1 (kural 10) ve §9'da bağlayıcı: `/og/...` görseli davet token'ı taşımaz |
| Davet linki | D, E | Düşük | GUV-01, GUV-13 | — | AUT-02, AUT-05, TOK-02, RES-01 | Düşük |
| Misafir oturumu | S | Orta | GUV-02 | 6 → 4 | SES-01, SES-04, WEB-01 | Çalınan çerez 30 gün geçerli; organizatör çıkarınca düşer |
| Misafir oturumu | E (BOLA, BFLA) | Düşük | GUV-03 | 12 → 4 | AZ-01, AZ-02, AZ-04, BUS-01, API-02 | Düşük; olumsuz testlerle kanıtlanmalı |
| Misafir oturumu | T (çift katılım) | Orta | GUV-19 | 4 → 2 | AZ-04, SES-02 (doğrudan kontrol yok) | Farklı cihazdan çift katılım engellenemez → **kabul adayı RKA-02** |
| Misafir oturumu | R | Düşük | ITB-02 | 9 → 4 | LOG-01 | Değişiklik geçmişi |
| Masraf defteri | T (kurcalama, çift ekleme, yuvarlama) | Düşük | GUV-06, TEK-09 | 6 → 2; 8 → 3 | AZ-01, BUS-02, BUS-05 | Düşük |
| Masraf defteri | I (IBAN) | Düşük | GUV-05 | 8 → 3 | KEY-02, KEY-03, API-02, LOG-02, DAT-04 | IBAN özelliği kapalı başlarsa kalan risk yok |
| Masraf defteri | R (Gönderdim/Aldım) | Orta | ITB-02 | 9 → 4 | LOG-01 (durum geçmişi) | Platform gerçek transferi göremez (İL-03) → **kabul adayı RKA-03** |
| Masraf defteri | E (ödeme izlenimi) **[HUKUK-UZMAN]** | Orta | HUK-10 | 10 → 3 | — (dil kuralları, İL-03) | Hukuk riski; güvenlik kabulüyle kapanmaz (§5) |
| Admin paneli | S (oltalama) | Orta | GUV-04 | 10 → 4 | AUT-01, AUT-04, NET-02, TOK-05; PKY-01 (P1) | Passkey zorunlu değilse orta → **kabul adayı RKA-07** |
| Admin paneli | E (dört göz, rol) | Düşük | GUV-04, HUK-01 | — | BUS-01, AZ-05 | Düşük |
| Admin paneli | I (destek, içeriden) | Orta | GUV-16 | 4 → 2 | API-02, AZ-05, LOG-01 | İçeriden tehdit sıfırlanamaz → **kabul adayı RKA-06** |
| Admin paneli | R, D | Düşük | GUV-10, GUV-18 | 8 → 2 | LOG-01, NET-02, NET-04 | Düşük |
| AI ayrıştırma | T (prompt injection) | Düşük | AI-02 | 6 → 2 | AI-01, INP-01 | Düşük |
| AI ayrıştırma | I (kişisel veri LLM'e) **[HUKUK-UZMAN]** | Orta | AI-04, HUK-07 | 12 → 4 | AI-01, DAT-02 | Maskeleme kusursuz değil → **kabul adayı RKA-05** (yalnız HD görüşüyle) |
| AI ayrıştırma | I (uydurma), D (maliyet), T (XSS) | Düşük | AI-01, AI-03, GUV-07 | 8 → 3; 6 → 2; 8 → 3 | AI-02, AI-03, RES-01, WEB-01 | Düşük |
| Dış yönlendirme | T (açık yönlendirme), I (Referer), R (tıklama şişirme) | Düşük | GUV-15, ITB-07 | 6 → 3 | EXT-01, EXT-02, RES-01 | Düşük |
| Dış yönlendirme | T (partner/tesis alan adı) | Orta | GUV-15 | 6 → 3 | EXT-02 | Üçüncü taraf siteyi kontrol edemeyiz → **kabul adayı RKA-04** |
| Fotoğraf yükleme | T, I (EXIF, kanıt görüntüsü) | Düşük | GUV-11 | 4 → 2 | FIL-01, FIL-02, FIL-04 | Düşük |
| Fotoğraf yükleme | E (çözücü sıfırıncı gün) | Orta | GUV-11 | 4 → 2 | FIL-02, OPS-03 | Sıfırıncı gün önlenemez, yalnız sınırlanır → **kabul adayı RKA-08** |
| Fotoğraf yükleme | R (kullanım hakkı) **[HUKUK-UZMAN]** | Orta | ARZ-08 | 9 → 4 | — (hak kaydı) | Hukuk riski (§5 HS-24) |

#### 6.2 §15'te tehdit satırı olmayan güvenlik riskleri

Bu riskler [40-architecture.md](40-architecture.md)'nin başka bölümlerinde ele alınıyor, ama §15 STRIDE tablosunda ayrı satırları yok. 40 değiştirilmedi; eklenip eklenmeyeceği §6 Açık soruda.

| Risk | 40'taki yeri | Kontroller | P (V) → Hedef |
| --- | --- | --- | --- |
| GUV-07 XSS/CSRF (genel) | §14.1 | WEB-01, WEB-03, INP-03 | 8 → 3 |
| GUV-08 Tedarik zinciri | §3, §17 | OPS-04; OPS-05 (P1) | 10 → 4 |
| GUV-09 Framework kritik CVE | §3, §3.1, §17 | OPS-04, ARC-01, OPS-01 | 12 → 6 |
| GUV-10 "Dışarıya kapalı" ihlali | §8 | API-01, NET-02, NET-04, OPS-01 | 8 → 2 |
| GUV-12 OTP ve hesap ele geçirme | §14.1 | AUT-02, AUT-05, PRS-01, SES-02, MAIL-01 | 6 → 3 |
| GUV-13 Veri kazıma ve bot | §8.6 | RES-01, NET-03, AI-03 | 12 → 6 |
| GUV-14 Log ve izlerde kişisel veri | §16 | LOG-02; DAT-01 (P1) | 9 → 3 |
| GUV-17 Geri yüklemede silinenin canlanması | [41-data-model.md](41-data-model.md) §17 | DAT-05 (P1), SES-04 | 6 → 2 |
| GUV-18 Olayın fark edilmemesi | §16 | LOG-01; LOG-03, LOG-04, LOG-05 (P1) | 12 → 6 |
| GUV-20 P0 kapısının takvimi aşması | §14 | 68 P0 | 12 → 6 |

#### 6.3 P0 aileleri ↔ risk kaydı

| Aile | P0 kontroller | Bağlı riskler | Durum |
| --- | --- | --- | --- |
| ARC | ARC-01, 02, 04, 05 | GUV-03, GUV-09, TEK-05 | Doğrulanacak |
| INP | INP-01…04 | GUV-07, AI-02 | Doğrulanacak |
| BUS | BUS-01, 02, 04, 05 | GUV-06, GUV-16, TEK-09, HUK-01 (dört göz) | Doğrulanacak |
| WEB | WEB-01, 03 | GUV-02, GUV-07 | Doğrulanacak |
| API | API-01, 02, 04 | GUV-03, GUV-05, GUV-10, GUV-16 | Doğrulanacak |
| FIL | FIL-01, 02, 04 | GUV-11 | Doğrulanacak |
| AUT | AUT-01…05 | GUV-01, GUV-04, GUV-12 | Doğrulanacak |
| SES | SES-01, 02, 04, 05 | GUV-01, GUV-02, GUV-12, GUV-17 | Doğrulanacak |
| AZ | AZ-01…05 | GUV-01, GUV-03, GUV-04, GUV-16, GUV-19 | Doğrulanacak |
| TOK | TOK-01…05 | GUV-04 | Doğrulanacak; TOK-04 gerekçeli Uygulanmaz (40 §14) |
| KEY | KEY-01…03 | GUV-05, TEK-02 | Doğrulanacak |
| NET | NET-01…04 | GUV-04, GUV-10, GUV-13 | Doğrulanacak |
| OPS | OPS-01…04 | GUV-08, GUV-09, GUV-10 | Doğrulanacak |
| DAT | DAT-02, 04 | GUV-05, AI-04 | Doğrulanacak |
| LOG | LOG-01, 02 | GUV-14, GUV-16, GUV-18 | Doğrulanacak |
| EXT | EXT-01, 02, 04, 05 | GUV-15, PAR-01 (dış çağrılar) | Doğrulanacak |
| RES | RES-01 | GUV-01, GUV-13, AI-03 | Doğrulanacak |
| PWD | PWD-01, 03, 04 | — | Uygulanmaz (gerekçeli; son kullanıcı parolası yok, admin IdP) |
| PRS | PRS-01 | GUV-12 | Doğrulanacak |
| MAIL | MAIL-01 | GUV-12, TEK-04 | Doğrulanacak |
| EXC | EXC-01 | TEK-04 (fail-closed OTP), AI-04 (fail-closed maskeleme) | Doğrulanacak |
| AI | AI-01, 02, 03 | AI-02, AI-03, AI-04 | Doğrulanacak; AI-02 kiracı izolasyonu Uygulanmaz (MVP'de RAG yok) |

#### 6.4 "Risk kabul edildi" adayları

Kural: **P0 kontrolün kendisi kabul edilemez** ([30-prd.md](30-prd.md) NFR-04). Yalnız kontrol "Geçti" olduktan sonra kalan risk kabul edilebilir. Kabul yazılıdır; kabul eden, gerekçe, geçerlilik tarihi ve yeniden değerlendirme tetikleyicisi kayda girer.

| Aday | Kalan risk | Bağlı risk | Gerekçe | Kim kabul edebilir | Ön koşul | Geçerlilik / yeniden değerlendirme |
| --- | --- | --- | --- | --- | --- | --- |
| RKA-01 | Davet linki taşıyıcı sırdır; iptal edilene kadar linki bilen katılabilir | GUV-01 | "Tek linkle katılım" ürünün büyüme tezinin parçası (PAZ-03); ikinci faktör sürtünmeyi artırır | PO + GS | AUT-03, SES-04, RES-01 Geçti; iptal ve üye çıkarma çalışıyor | Kapalı beta sonu ya da ilk yabancı katılım olayı |
| RKA-02 | Farklı cihazlardan aynı kişinin çift katılımı | GUV-19 | Hesapsız misafir akışında teknik olarak engellenemez; etkisi oy şişirme ile sınırlı | PO + GS | Organizatör birleştirmesi ve üye çıkarma çalışıyor | Oy itirazı > 2 / ay (V) |
| RKA-03 | "Gönderdim/Aldım" inkârı | ITB-02 | Platform para hareketini görmez ve görmemelidir (İL-03) | PO | Durum geçmişi değiştirilemez; arayüz metni İL-03'e uygun | K-17 > %10 |
| RKA-04 | Partner ya da tesis sitesinin ele geçirilmesi | GUV-15 | Üçüncü taraf site kontrolümüz dışında | PO + GS | EXT-01, EXT-02 Geçti; izinli alan adı listesi; 180 günlük iletişim tazeliği | Her alan adı değişikliği bildiriminde |
| RKA-05 | AI maskelemesinin kusursuz olmaması | AI-04, HUK-07 | Hiçbir maskeleme %100 değil; fail-closed ve veri minimizasyonu ile sınırlı | PO + **HD yazılı görüşü** | AI-01, DAT-02 Geçti; maskeleme eval'i; standart sözleşme | AI açılmadan önce; AI kapalıyken kabul gerekmez |
| RKA-06 | İçeriden tehdit (destek rolü) | GUV-16 | Ekip küçük; maskeli görünüm ve denetim kaydı var | PO | API-02, AZ-05, LOG-01 Geçti | Rol sayısı > 3 kişi olduğunda |
| RKA-07 | Admin için passkey zorunlu değil (PKY-01, P1) | GUV-04 | Kapalı betada admin sayısı 2–3 (V); IdP MFA zorunlu | PO + GS | AUT-01, AUT-04 Geçti | Açık beta öncesi; zorunlu hale getirilmesi önerilir |
| RKA-08 | Görsel çözücüde sıfırıncı gün açığı | GUV-11 | Önlenemez; ağsız, yetkisiz alt süreçle sınırlanır | PO + GS | FIL-02, OPS-03 Geçti | Çözücü kütüphanesinde CVE duyurusu |
| RKA-09 | Redis kesintisinde OTP girişinin 503 vermesi (fail-closed) | TEK-04 | EXC-01 gereği güvenli davranış budur; kalan risk erişilebilirlik | PO + TL | EXC-01 Geçti; durum sayfası | Kesinti > 30 dk ya da ayda > 1 |
| RKA-10 | Tek e-posta sağlayıcısı | TEK-04 | Kapalı beta ölçeğinde ikinci sağlayıcının maliyeti ve aktarım riski (HUK-08) daha büyük | PO + TL | MAIL-01 Geçti; geçiş runbook'u | OTP teslim p95 > 60 sn iki hafta |
| RKA-11 | Tek CDN/WAF | PAR-06 | Origin kilidi bypass'ı önler; ikinci CDN karmaşıklığı ve maliyeti erken | PO + TL | NET-02, NET-04 Geçti | CDN kesintisi > 30 dk |

**Kabul edilemezler (bu doküman önerisi):** HUK-10 (ödeme izlenimi) ve diğer hukuk riskleri güvenlik kabulüyle kapanmaz; PO + HD gerekir (§5). P ≥ 10 olan bir güvenlik riskinin kalan riski PO + GS ile değil, PO + dış güvenlik incelemesiyle kabul edilir; çünkü 1 geliştirici senaryosunda GS ve TL aynı kişidir.

### Açık soru
- [40-architecture.md](40-architecture.md) §15'e GUV-08, GUV-09, GUV-13, GUV-14, GUV-17 ve GUV-18 için STRIDE satırları eklenmeli mi? (40'ın sahibi karar verir; bu doküman değiştirmez.)
- Kataloğa önerilen kontrol (kullanıcı onayı olmadan eklenmez): **"Hesapsız misafir kimliğinin hesaba birleştirilmesi"** (önek önerisi SES ya da AZ, öncelik P1). Uygula: iki aşamalı birleştirme, hedef cihaz onayı, birleştirme denetimi. Test et: başka üyenin misafir kimliğini kendi hesabına bağlama girişimi reddedilir. Kanıt: olumlu + olumsuz test ve denetim kaydı. ASVS eşlemesi doğrulanacak.
- RKA-01 için ikinci faktör (4 haneli kod) isteğe bağlı mı olmalı? ([40-architecture.md](40-architecture.md) §15 Açık soru ile aynı.)
- Kapalı beta öncesi dış güvenlik incelemesinin (sızma testi) bütçesi ve kapsamı ([51-financials.md](51-financials.md)).

---
## 7. Varsayım kaydı (assumption log)

**Bu bölüm, bütün dokümanlarda ölçülmeden kabul edilen kritik varsayımları tek yerde toplar.** Her varsayım için test yöntemi, son tarih ve geçersiz çıkarsa ne olacağı yazılıdır. Varsayımlar risklerin kaynağıdır; bir varsayım geçersiz çıkınca bağlı risklerin O değeri yeniden puanlanır.

### Doğrulanmış
- Aşağıdaki varsayımların her biri kaynak dokümanda açıkça "varsayım", "ölçülmedi" ya da "doğrulanamadı" olarak işaretli; kaynak sütunu o yeri gösterir.
- Open-Meteo Standard planı ticari kullanıma izin veriyor ve ayda 1 milyon çağrı içeriyor; historical, climate ve ensemble API'leri Standard'da yok, Professional'da var; fiyatlar sayfada yayımlanmıyor (W5).
- Apple, uygulama içinde hesap açılabiliyorsa uygulama içinden hesap silmeyi istiyor (5.1.1(v)); üçüncü taraf ya da sosyal giriş kullanan uygulamadan eşdeğer bir giriş seçeneği istiyor (4.8) (W1). Google Play, uygulama içi silme yolu ve web üzerinden silme talebi bağlantısı istiyor (W2).

### Varsayım
- Son tarihler (V), [50-roadmap.md](50-roadmap.md)'nin takvimine göre verildi: T0 = 4 Ocak 2027; evren sayımı ve barındırma teyidi (S-10) 26.02.2027; avukat görüşü 31.03.2027; kapalı beta B'de Mart–Mayıs 2028, A'da Ekim 2028 – Ocak 2029.

### Öneri

| Kimlik | Varsayım | Kaynak | Bağlı riskler | Nasıl test edilir | Son tarih (V) | Sahip | Geçersiz çıkarsa |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A-01 | Grup planı büyüme motoru olur: davetliler yeni organizatöre dönüşür | [01-analysis.md](01-analysis.md) "Önerilen konumlandırma"; [30-prd.md](30-prd.md) §13 | PAZ-01, PAZ-02, FIN-04 | 10 gerçek grupla elle yürütülen (concierge) test; kapalı betada K-10, K-11, K-12 | Concierge: 31.03.2027 (V); beta: 8. hafta | PO | Radar-yalnız ürün ya da tesis tarafı pivotu (§9 Hikâye 2) |
| A-02 | Her plan 5–12 kişi davet eder; plan başına ≥ 4 yeni katılımcı | [01-analysis.md](01-analysis.md) tablo "Büyüme motoru"; [30-prd.md](30-prd.md) §13 | PAZ-01, FIN-04 | Concierge testinde grup büyüklüğü dağılımı; betada K-10 | 31.03.2027 | PO | Edinim modeli ve [51-financials.md](51-financials.md) yeniden hesaplanır |
| A-03 | Tesisler belge no, fiyat, sezon ve köpek politikasını vermeye istekli | [11-turkey-supply.md](11-turkey-supply.md) §5; [30-prd.md](30-prd.md) §15 | ARZ-01, ARZ-04, ARZ-05 | 20 tesisle görüşme; yanıt ve iş birliği oranı (K-39) | 28.02.2027 | VO | Asgari kart (yalnız kamuya açık kaynak + KTB); bölge değişikliği |
| A-04 | Her pilot bölgede ≥ 25 belgeli konaklama, ≥ 5 aktivite, ≥ 10 yeme-içme var | [30-prd.md](30-prd.md) §14 kapı 3 | ARZ-01, ARZ-03 | Elle evren sayımı ve KTB'de tekil sorgu | 26.02.2027 | VO | Bölge sınırı genişler ya da 3. bölge (ARZ-01 kartı) |
| A-05 | Pilot bölge başına 40–60 tesisin elle doğrulanması tek kişiyle birkaç hafta sürer | [11-turkey-supply.md](11-turkey-supply.md) §5 Varsayım | ARZ-02, OPS-05, FIN-06 | 10 tesisi kronometreyle doğrula; tesis başına dakika | 26.02.2027 | VO | Bölge başına tesis sınırı; ikinci doğrulayıcı bütçesi |
| A-06 | Hedef kullanıcının asıl acısı "nereye gidelim" ve grup koordinasyonu (fiyat değil) | [30-prd.md](30-prd.md) §1, §2, S-13 | PAZ-09, PAZ-03 | 8–12 kullanıcı görüşmesi; acıların sıralaması | 28.02.2027 | PO | Konumlandırma daraltılır (köpekli/kamp nişi) |
| A-07 | Kullanıcılar KTB belge no ve doğrulama tarihine güven değeri verir | [30-prd.md](30-prd.md) İL-01, §1 | PAZ-04, PAZ-06 | Görüşmelerde kart A/B (rozetli/rozetsiz) tercih testi | 28.02.2027 | PO | Hendek iddiası zayıflar; veri derinliği (köpek, yol, sezon) öne çıkar |
| A-08 | Personalar (PR-1…PR-4) doğru; organizatör profili gerçekten var | [30-prd.md](30-prd.md) §2 | PAZ-02, PAZ-09 | Görüşmeler ve beta davet dağılımı | 28.02.2027 | PO | Beta davet stratejisi değişir |
| A-09 | Kullanıcılar doğal dil girişini formdan daha çok tercih eder | [30-prd.md](30-prd.md) AI-01; [42-ai-architecture.md](42-ai-architecture.md) §1 | AI-06, HUK-07 | Betada `ai_parse_used` / Radar araması; çip düzeltme oranı (K-20) | Betanın 6. haftası | PO | AI kapsamı yalnız anlatıma iner ya da kaldırılır |
| A-10 | Grup, hesaplaşmayı IBAN paylaşımı olmadan da tamamlar | [30-prd.md](30-prd.md) LED-04 (Should), S-04 | HUK-10, ITB-02 | Betada `transfer_confirmed` / hesaplaşma önerisi; kullanıcı geri bildirimi | Betanın 8. haftası | PO | LED-04'ü açmak için HD görüşü zorunlu hale gelir |
| A-11 | Kapalı beta trafiği düşük (yüzlerce–birkaç bin aylık aktif kullanıcı; maliyet örneklerinde 2.000) | [42-ai-architecture.md](42-ai-architecture.md) Varsayım, §10 | AI-03, FIN-03, TEK-06 | Sunucu sayaçları | Betanın 4. haftası | TL | Bütçeler ve kotalar yeniden hesaplanır |
| A-12 | Open-Meteo Standard planı (1M çağrı/ay, ticari) yeter; hava isabeti backtest'i ayrı ihtiyaç | [40-architecture.md](40-architecture.md) §11; W5 | PAR-01, ITB-01, FIN-03 | Önbellek isabet oranıyla çağrı sayısı ölçümü; Open-Meteo'dan yazılı fiyat | 26.02.2027'ye kadar fiyat; betanın 4. haftası çağrı | TL | Professional plan (historical API için) ya da backtest'ten vazgeçilir |
| A-13 | Huawei TR-Istanbul ya da Bulutistan yönetilen PostgreSQL + PostGIS + PITR + KMS sunar | [40-architecture.md](40-architecture.md) §9, §20.2 | TEK-01, TEK-02, TEK-07 | Sağlayıcılardan yazılı teyit ve teklif (S-10) | 26.02.2027 | TL | VM'de Postgres ya da başka bölge (NFR-09 görüşüne bağlı) |
| A-14 | Pilot veritabanı 50 GB altında; tam geri yükleme 4 saatlik RTO içinde | [41-data-model.md](41-data-model.md) §17 Varsayım | TEK-07, GUV-17 | Geri yükleme tatbikatı (kapı 4) | Kapalı beta öncesi | TL | RTO hedefi ya da yedek stratejisi değişir |
| A-15 | Küçük model (Haiku 5.5 sınıfı) Türkçe ayrıştırmada yeterli | [42-ai-architecture.md](42-ai-architecture.md) §9, §12 | AI-06, AI-03 | EV-P1 eval seti | AI açılmadan önce | TL | Daha büyük model (maliyet artar) ya da AI kapalı |
| A-16 | Token ve çağrı tahminleri (aylık ~6 USD ayrıştırma, ~73 USD Sonnet anlatım; eval ~44 USD) doğru büyüklükte | [42-ai-architecture.md](42-ai-architecture.md) §10 | AI-03, FIN-02 | Bütçe defteri gerçek kullanımı | AI açıldıktan 4 hafta sonra | TL | Kotalar ve model seçimi değişir |
| A-17 | Affiliate geliri anlamlı değil; tesis tarafı ücret modeli test edilebilir | [30-prd.md](30-prd.md) §11; [10-api-feasibility.md](10-api-feasibility.md) A2.1 | FIN-01, FIN-04 | 20 tesis görüşmesinde ödeme istekliliği sorusu; betada K-31 | 28.02.2027 | FS | Gelir modeli araştırması yeniden açılır; runway kararı öne çekilir |
| A-18 | Kampyeri.org ile ortaklık mümkün | [20-competitors.md](20-competitors.md) §12 | PAZ-06, ARZ-01 | Görüşme talebi | 31.03.2027 | PO | Rakip olarak izlenir |
| A-19 | Hava tahmini 0–7 gün için plan kararına yetecek kadar güvenilir; 8–16 gün "düşük güven" | [30-prd.md](30-prd.md) §4.3, §4.6 | ITB-01, TEK-08 | Betada K-18; (Professional planla) geriye dönük isabet ölçümü | Betanın 8. haftası | PO | Hava ağırlığı düşer; ufuk kısalır |
| A-20 | [50-roadmap.md](50-roadmap.md)'nin takvimi tutar: kapalı betaya A 21–24 ay, B 14–16 ay, C 12–14 ay (P50–P85). PRD'nin ilk tahmini (6–8 / 4–5 ay) 50 ile karşılaştırıldı ve yaklaşık üç kat iyimser çıktı | [50-roadmap.md](50-roadmap.md) §1, §2, §8; [30-prd.md](30-prd.md) §3, S-16 | TEK-12, TEK-05, EKP-02, FIN-04, PAZ-07 | 3. ve 6. sprint sonunda hız ölçümü; proje tamponu tüketimi (K-34; 50 §14) | 6. sprint sonu (V: T0 + ~3 ay) | TL | Sapma > %15 ise takvim yeniden yayımlanır; kapsam vanası (50 §14) |
| A-21 | Dışarıya kapalı politika saldırı yüzeyini anlamlı biçimde küçültür, büyümeyi az yavaşlatır | [30-prd.md](30-prd.md) İL-12; [40-architecture.md](40-architecture.md) §8 | PAZ-08, GUV-10, GUV-13 | Bekleme listesi / aktif kullanıcı; dış tarama bulguları | Betanın 8. haftası | PO | Açık beta öne çekilir ya da politika gevşer |
| A-22 | Masraf defteri hukuken düşük riskli (para hareketi yok) | [12-legal.md](12-legal.md) Risk matrisi "Grup masraf kaydı" | HUK-10, ITB-02 | Avukat sorusu 6 | Kapalı beta öncesi | HD | Defter yalnız kayıt modunda kalır; hesaplaşma önerisi kapanır |
| A-23 | Platform ETAHS sayılmaz; aracı hizmet sağlayıcı statüsü sınırlı | [12-legal.md](12-legal.md) §2 | HUK-04 | Avukat sorusu 10 | 31.03.2027 | HD | ETBİS kaydı ve ek yükümlülükler |
| A-24 | Misafir verisi az ve düşük hassasiyette (görünen ad, isteğe bağlı e-posta) | [31-group-trip-journey.md](31-group-trip-journey.md) §15 | HUK-09, GUV-02 | Veri envanteri; avukat sorusu 8 | Kapalı beta öncesi | HD | Aydınlatma ve saklama değişir |
| A-25 | Bağımlılık kesintileri kısa ve fail-soft ile tolere edilir | [40-architecture.md](40-architecture.md) §18 | TEK-03, TEK-04, PAR-06, OPS-04 | Kaos tatbikatı (bağımlılığı kapat, davranışı gözle) | Kapalı beta öncesi | TL | Yedek sağlayıcılar öne çekilir |
| A-26 | Bir plan için 30 üye sınırı yeterli | [30-prd.md](30-prd.md) GRP-02 | PAZ-01 | Betada üye sayısı dağılımı | Betanın 8. haftası | PO | Sınır ve kotalar yükseltilir |
| A-27 | Kişi başı maliyet tahmini gerçekleşene yeterince yakın (sapma ≤ %20) | [31-group-trip-journey.md](31-group-trip-journey.md) §12, J-05 | ARZ-06, HUK-05 | Defterdeki gerçekleşen ile karar anı tahmini karşılaştırması (K-16) | Betanın 8. haftası | PO | Tahmin yalnız konaklama + aralık olarak gösterilir |
| A-28 | İlk mobil sürüm yalnız e-posta OTP ile giriş sunarsa Apple 4.8 tetiklenmez; uygulama içi hesap silme (ACC-05) Apple 5.1.1(v) ve Google şartını karşılar | W1, W2; [30-prd.md](30-prd.md) ACC-05 | PAR-07 | Mağaza inceleme kontrol listesi; TestFlight/iç test | Mobil yayın öncesi | TL | Apple ile giriş eklenir ya da mobil ertelenir |

### Açık soru
- A-01 ve A-02'nin concierge testi ne zaman yapılmalı? Bu doküman grup modülü kodlanmadan önce, kodla paralel (V: Ocak–Mart 2027) öneriyor; takvimi kaydırmaz. [50-roadmap.md](50-roadmap.md) §5 ve §11 ise kodsuz concierge pilotunu 2027 yazında isteğe bağlı görüyor **[HUKUK-UZMAN]**.
- Varsayım kaydının sahibi kim olmalı? Öneri: PO; aylık tam kayıt gözden geçirmesinde güncellenir.

---

## 8. Ekip senaryolarına göre risk profili

**Bu bölüm [50-roadmap.md](50-roadmap.md)'nin üç ekip senaryosunda (A, B, C) risk profilinin nasıl değiştiğini gösterir.** §3'teki puanlar A'nın ekip yapısına göre verildi (en ihtiyatlı); 50 temel senaryo olarak B'yi öneriyor.

### Doğrulanmış
- [50-roadmap.md](50-roadmap.md) üç senaryo tanımlıyor ve temel senaryo olarak B'yi öneriyor; gerekçeleri: açık betanın 2028 yaz sezonuna denk gelmesi, kişi-ayın A'dan yalnız yaklaşık %15–20 fazla olması ve tek kişiye bağımlılığın azalması ([50-roadmap.md](50-roadmap.md) §1).
- PRD'nin ilk tahmini (Must: 1 geliştiricide 6–8 ay, 2'de 4–5 ay) PRD'de düzeltme notuyla işaretlendi ve S-16 açık sorusu eklendi ([30-prd.md](30-prd.md) §3, §16).
- [40-architecture.md](40-architecture.md) §3.1 her stack bileşeninin yükünü 1/2/5 geliştirici için ayrı sütunlarda değerlendiriyor; ör. Kubernetes 1 geliştiricide "Yüksek", 5 geliştiricide "Düşük"; VM + konteyner ile başlayıp ekip 3+ olunca yönetilen Kubernetes'e geçme kararı var.
- 50, takvim risklerini (TR-01…TR-14) ve proje tamponlarını (A 15 hafta, B 9 hafta, C 7 hafta) §14'te tanımlıyor; olasılık ve etki puanlarını bu kayda bırakıyor.

### Varsayım
- Senaryolar ([50-roadmap.md](50-roadmap.md) §1; P50–P85; hepsi V; T0 = 4 Ocak 2027):

  | Senaryo | Ekip | Kapalı beta | Açık beta | Kişi-ay (kapalı betaya kadar) | Kapalı beta kapsamı |
  | --- | --- | --- | --- | --- | --- |
  | A | 1 geliştirici + 0,5 veri editörü + 0,25 ürün sahibi + serbest tasarımcı | 21–24 ay (Ekim 2028 – Ocak 2029) | 24–28 ay | 31–35 | Yalnız Must + PWA; tek bölge (Sapanca–Kartepe); AI ve mobil açık betadan sonra |
  | B | 2 geliştirici + 0,5 veri editörü + 0,25 ürün sahibi + tasarımcı | 14–16 ay (Mart – Mayıs 2028) | 16–19 ay | 36–41 | Must + web Should'ları; AI F1 ve mobil kapalı beta sırasında |
  | C | 3 geliştirici + 1 ürün/tasarım + 1 operasyon | 12–14 ay (Ocak – Şubat 2028) | 14–17 ay | 54–62 | Must + web Should'ları + AI F1; mobil kapalı beta sırasında |

- Rol eşlemesi: A'da TL = GS ve PO = FS. B'de GS rolü ikinci geliştiriciye verilebilir (çapraz inceleme). C'de GS bir geliştiricide; operasyon kişisi VO ve destek rolünü üstlenir.
- Aylık nakit yakma (V) kabaca ekip büyüklüğüyle orantılı; tutarlar [51-financials.md](51-financials.md)'de (B orta senaryoda açık beta + 12 aya kadar kümülatif açık ≈ 30,6 M TL; V).

### Öneri

#### 8.1 Seçili risklerde puan farkı (V)

| Risk | A | B | C | Değişimin nedeni |
| --- | --- | --- | --- | --- |
| EKP-01 Bus factor | 15 (3×5) | 8 (2×4) | 3 (1×3) | İkinci kişi bilgiyi ve erişimi paylaşır |
| EKP-02 Tükenmişlik | 16 (4×4) | 9 (3×3) | 6 (2×3) | Rol çakışmaları azalır |
| TEK-05 Mimari yük | 16 (4×4) | 9 (3×3) | 6 (2×3) | Mimari 1–5 kişilik ekip için tasarlandı; A'da kapsam zaten daraltıldı |
| TEK-12 Takvim ve kapsam tahmini | 12 (3×4) | 9 (3×3) | 9 (3×3) | A'nın tamponu en uzun (15 hafta) ve tek kişinin hız varyansı yüksek; C'de koordinasyon gecikmesi |
| GUV-20 P0 kapısı takvimi | 12 (4×3) | 9 (3×3) | 6 (2×3) | Kanıt üretimi paralelleşir; GS ayrı kişi |
| OPS-02 Dört göz için ikinci kişi | 12 (3×4) | 8 (2×4) | 4 (1×4) | C'de tam zamanlı operasyon kişisi var |
| OPS-04 Olay müdahalesi | 12 (4×3) | 9 (3×3) | 6 (2×3) | Nöbet rotasyonu mümkün |
| EKP-05 AI destekli kodlamaya aşırı güven | 12 (3×4) | 8 (2×4) | 8 (2×4) | Çapraz inceleme gelir; ama kod hacmi de artar |
| EKP-04 İşe alım gecikmesi | Uygulanmaz | 9 (3×3) | 16 (4×4) | B'de Geliştirici-2 için 15.01.2027 eşiği (50 TR-02); C'de üç geliştirici ve iki ek rol |
| FIN-04 Nakit biter | 15 (3×5) | 15 (3×5) | 20 (4×5) | C'de kişi-ay yaklaşık 1,5 kat; gelir sinyali aynı hızda gelmez |
| PAZ-04 Büyük oyuncu pencereyi kapatır | 12 (3×4) | 12 (3×4) | 9 (3×3) | C 2–3 ay erken çıkar; A'da pencere daha uzun kalır, ama kapsam dar |
| PAZ-07 Mevsimsellik | 12 (4×3) | 6 (2×3) | 9 (3×3) | A: kapalı beta kışa düşer; B: açık beta 2028 yazına denk gelir; C: kapalı beta kış, açık beta bahar |
| Koordinasyon ve mimari sapma (yeni) | 2 (1×2) | 4 (2×2) | 9 (3×3) | İletişim yolu sayısı artar; modül sınırları ihlal edilebilir |
| AI servisi (ayrı Python) işletimi (TEK-05'in parçası) | Açık betadan sonra | Kapalı beta sırasında | Kapalı betadan önce (AI F1) | Ayrı dil ve dağıtım birimi; AI-05 model emeklilikleri (Eylül–Ekim 2027) her senaryoda AI işinden önce |
| ARZ-01, ARZ-02, PAZ-01 | 20, 16, 20 | 20, 16, 20 | 20, 16, 20 | **Değişmez**: ekip büyüklüğü arz ve talep riskini azaltmaz. A'da kapı 3 yalnız Sapanca–Kartepe için aranır; İğneada riski ertelenir, kalkmaz |

#### 8.2 Profil özeti

| Senaryo | Baskın risk ailesi | En öldürücü risk | Önerilen ilk önlem |
| --- | --- | --- | --- |
| A | Ekip, takvim ve teknik (EKP-01, EKP-02, TEK-05, TEK-12) + arz | EKP-01 | Erişim emaneti ve yedek geliştirici; kapsam 50 §5'teki gibi; bütçe P85'e göre |
| B | Arz ve pazar; ekip riski orta | ARZ-01 / PAZ-01 | Geliştiricilerden biri ilk aylarda arz araçlarına (admin, tazelik) odaklanır; Geliştirici-2 ilanı Aralık 2026'da açılır (50 TR-02) |
| C | Finans ve pazar (FIN-04, EKP-04, PAZ-01) | FIN-04 | Yalnız finansman hazırsa; A-01 ve A-04 doğrulanmadan ekip büyütülmez |

**Öneri:** Ekip büyüklüğü arz ve talep risklerini azaltmaz. Bu yüzden C'ye ya da B'den C'ye geçiş, PAZ-01 (A-01, A-02) ve ARZ-01 (A-04) varsayımları test edilmeden yapılmamalı. 50'nin kuralı da geçerlidir: takvimi kısaltmak için M5'ten sonra ekibe kişi eklenmez.

### Açık soru
- A'dan B'ye ya da B'den C'ye geçişin tetikleyicisi ne olmalı? Öneri: concierge testinde (A-01, A-02) ve evren sayımında (A-04) eşikler sağlanmış ve 3. sprint hız ölçümü plana uygun.
- C'de yönetilen Kubernetes'e geçiş ([40-architecture.md](40-architecture.md) §3.1) yeni bir işletim riski doğurur; ayrı risk satırı gerekir mi?

---

## 9. Ön ölüm (pre-mortem)

**Varsayalım ki bugün Haziran 2028 (Senaryo B'nin açık beta karar penceresi; A seçildiyse bu an Nisan 2029) ve proje başarısız oldu.** Aşağıda en olası beş hikâye var. Her hikâyenin sonunda, onu önleyecek ve **bugün** verilebilecek bir karar yazılı.

### Doğrulanmış
- Hikâyelerdeki olgusal dayanaklar (arz görünürlüğü, hukuki yaptırımlar, model emeklilik tarihleri, rakip hamleleri) §1 Doğrulanmış ve §3 kaynak sütunundaki dokümanlara dayanır.
- Grup planlama alanında ayakta kalamayan örnekler [20-competitors.md](20-competitors.md)'de anılıyor (§1 tablosundaki "Troupe örneği"); kopyalanabilirlik "orta" ([20-competitors.md](20-competitors.md) §11).

### Varsayım
- Hikâyeler kurgudur; olasılık sırası (V) §3 puanlarına göre: 1 ve 2 en olası, 5 en uzun vadeli.
- Başarısızlık tanımı (V): Haziran 2028'de (A'da Nisan 2029'da) açık beta kararı verilemiyor ya da North Star 8 hafta üst üste büyümüyor ve nakit 6 ayın altında.

### Öneri

#### 9.1 Hikâye 1 — "Boş raf" (arz)

Kapalı beta kapısına gelindi (B: Mart 2028). Ama İğneada'da 11, Sapanca–Kartepe'de 19 belgeli konaklama yayına alınabildi; kamp alanlarının çoğu belge türüne uymadı. Radar çoğu aramada aynı 4–5 oteli gösterdi; boş sonuç oranı %25'e çıktı. Kullanıcılar "bunu Google'da da bulurum" dedi. Veri operasyonu yenilemelere yetişemedi; tazelik %80'e düştü.

- **Bağlı riskler:** ARZ-01, ARZ-02, ARZ-03, ARZ-05, OPS-02, FIN-06.
- **Bugünkü karar:** **Arz sayımı ve 20 tesis görüşmesi** kodla paralel yürür ve 26.02.2027'de biter ([50-roadmap.md](50-roadmap.md) §11); her bölge için yazılı go/no-go eşiği konur (A-03, A-04, A-05). Eşik tutmayan bölgede kod değil bölge değişir (50: İğneada için ≥ 15 eşiği ya da yedek bölge).

#### 9.2 Hikâye 2 — "Grup gelmedi" (talep ve ağ etkisi)

Kapalı betada 300 organizatör davet edildi. Plan açanların %12'si grup kurdu; davet linkini açanların %35'i katıldı; oylamaların çoğu WhatsApp anketinde kaldı. Plan başına yeni katılımcı 1,3. Edinim davet koduna bağlı kaldı ve büyüme hiç başlamadı. Grup özellikleri, ekibin zamanının yarısını almıştı.

- **Bağlı riskler:** PAZ-01, PAZ-02, PAZ-03, PAZ-08, PAZ-09.
- **Bugünkü karar:** Grup döngüsü, grup modülü kodlanmadan önce **10 gerçek grupla elle** test edilir (V: 31.03.2027; A-01, A-02); kapalı betanın 8. haftası için yazılı kill/pivot eşiği konur (öneri: K-10 < 2 ve K-12 < %5 → grup modülü dondurulur, Radar-yalnız ya da tesis tarafı pivotu).

#### 9.3 Hikâye 3 — "Takvim üç kat uzadı, tek kişi tükendi" (kapsam, ekip ve mimari)

Bütçe ve runway PRD'nin ilk tahminine (Must 6–8 ay) göre yapıldı ve bütçe nedeniyle Senaryo A seçildi. Haziran 2028'de, kodun 18. ayında, kapalı beta hâlâ yoktu. [50-roadmap.md](50-roadmap.md) zaten Ekim 2028'den önce beklemiyordu, ama nakit ve motivasyon buna göre planlanmamıştı. Tek geliştirici iki API süreci, Valhalla, karo sunucusu ve 68 P0 kanıtıyla uğraştı; kurucu veri operasyonunun yarısını da yaptı. Bir hastalıktan sonra proje üç ay durdu; sırlar ve sağlayıcı hesapları tek kişideydi.

- **Bağlı riskler:** TEK-12, TEK-05, EKP-01, EKP-02, GUV-20, FIN-04, OPS-04.
- **Bugünkü karar:** **Takvim ve bütçe 50'nin P85'ine göre yapılır**, PRD tahminine göre değil (PRD S-16). Temel senaryo B (50'nin önerisi). A seçilirse kapsam 50 §5'teki gibidir: Must + PWA ve tek bölge (Sapanca–Kartepe); AI ve mobil açık betadan sonra. Erişim emaneti ve runbook'lar kapalı beta kapısı olur; 3. ve 6. sprintte hız ölçülür.

#### 9.4 Hikâye 4 — "Hukuki duvar"

Kapalı betadan iki ay sonra bir rakip ya da meslek örgütü şikâyetiyle Bakanlık yazısı geldi: "kişi başı toplamlı hazır plan" acenta faaliyeti sayıldı. Aynı dönemde e-posta sağlayıcısının yurt dışı aktarımı ve LLM için standart sözleşme çözülemedi. Çekirdek özellik kapatıldı, avukat masrafı bütçeyi aştı.

- **Bağlı riskler:** HUK-05, HUK-04, HUK-07, HUK-08, HUK-15, FIN-05.
- **Bugünkü karar:** **Avukat görüşleri en geç 31.03.2027'de alınır ve bütçelenir** ([50-roadmap.md](50-roadmap.md) TR-03; öncelik: [12-legal.md](12-legal.md) soru 3 ve 10; HS-18, HS-21). Görüş gelene kadar ihtiyatlı varsayılanlar (§5.1) ürünün varsayılan davranışı olur: kişi başı toplam yok, AI kapalı, IBAN kapalı, yurt içi e-posta.

#### 9.5 Hikâye 5 — "Para yok" (finans)

Affiliate geliri ayda birkaç yüz lirada kaldı (Viator ürünleri az, otel affiliate'i hukuken kapalı). Barındırma, avukat, veri operasyonu ve USD bazlı servisler kurla birlikte büyüdü. Tesis tarafı ücret modeli hiç test edilmemişti. Runway 4 aya düştüğünde yatırımcıya gösterilecek gelir sinyali yoktu.

- **Bağlı riskler:** FIN-01, FIN-04, FIN-02, FIN-03, FIN-06.
- **Bugünkü karar:** **Aylık harcama tavanı ve kill tarihi yazılır**; tesis tarafı gelir hipotezi (affiliate'ten ve platform içi rezervasyondan ayrı bir model) 26.02.2027'ye kadar süren tesis görüşmelerinde sorulur (A-17). [51-financials.md](51-financials.md)'nin düşük senaryosu taban plan sayılır.

#### 9.6 Kısa notlar: daha az olası ama akılda tutulacak iki hikâye

- **"Yağmur yok demiştiniz":** Bir uzun hafta sonu tahmini yanlış çıktı, 12 kişilik grup kampı yarıda bıraktı ve paylaşım viral oldu (ITB-01). Bugünkü karar: 8–16 gün için "düşük güven" etiketi ve MGM uyarı notu Must kalır.
- **"Davet linki sızdı":** Bir plan linki herkese açık bir gruba düştü; yabancılar ad ve harcamaları gördü (GUV-01, ITB-05). Bugünkü karar: AUT-03, SES-04 ve RES-01 kapalı beta kapısında kanıtlı "Geçti" olmadan beta açılmaz; organizatörün tek dokunuşla linki yenilemesi Must.

### Açık soru
- Kill/pivot eşikleri (9.2, 9.5) PO tarafından onaylanmalı. Onaylanmazsa §4 kartlarındaki "Tetiklendi" kararları kime ait olur?
- Pre-mortem bir çalıştayla (PO + TL + VO + HD) tekrarlanmalı mı? Öneri: kod başlangıcından önce bir kez, kapalı beta öncesi bir kez.

---

## 10. Erken uyarı panosu (KRI)

**Bu bölüm §3'teki her riskin KRI sütununda anılan göstergeleri tanımlar.** Ürün metrikleri [30-prd.md](30-prd.md) §13 olay sözlüğünden, koruma metrikleri aynı bölümden, diğerleri sunucu sayaçları, admin panosu ve dış kaynaklardan gelir.

### Doğrulanmış
- PRD olay sözlüğü (rızaya bağlı analitik): `radar_search_submitted`, `plan_viewed`, `plan_reason_expanded`, `trip_created`, `invite_link_created`, `invite_opened`, `trip_joined`, `rsvp_set`, `vote_cast`, `trip_decided`, `trip_reopened`, `itinerary_item_added`, `expense_added`, `expense_edited`, `transfer_marked_sent`, `transfer_confirmed`, `transfer_disputed`, `trip_archived`, `guest_upgraded`, `cost_estimate_viewed`, `outbound_clicked`, `report_submitted`, `ai_parse_used`, `ai_parse_corrected` ([30-prd.md](30-prd.md) §13).
- Rıza yoksa yalnız sunucu tarafında, kullanıcıya bağlanmayan toplam sayaçlar tutulur; olaylar kişisel veri taşımaz ([30-prd.md](30-prd.md) §13).
- PRD beta hedefleri ve koruma metrikleri: Radar → plan detayı ≥ %40; boş sonuç ≤ %10; plan detayı → "Grupla planla" ≥ %10; davet açılışı → katılım ≥ %50; oy ≥ %70; karar süresi medyanı ≤ 5 gün; plan başına yeni katılımcı ≥ 4; misafir → hesap (60 gün) ≥ %15; defter ≥ %40; dış tıklama / karar ≥ 2; ikinci plan (60 gün) ≥ %25; belgesiz yayın 0; 24 saat SLA ihlali 0; tazelik ≥ %95; AI anlatım reddi ≤ %5 ([30-prd.md](30-prd.md) §13).
- TCMB gösterge kurları günlük yayımlanır (W3).

### Varsayım
- Ürün KRI'larının eşikleri PRD beta hedeflerinden türetildi: **yeşil = hedef**, **sarı = hedefin %25 altına kadar**, **kırmızı = daha aşağısı** (V). PRD'nin dediği gibi hedefler betanın ilk 4 haftasında yeniden belirlenmeli; KRI eşikleri de onlarla birlikte güncellenir.
- Rızaya bağlı olaylarla hesaplanan oranlar örneklem yanlılığı taşır (yalnız rıza verenler). Kritik olanlar (K-07, K-08, K-10) için sunucu tarafı toplam sayaçla çapraz kontrol önerilir.

### Öneri

#### 10.1 KRI tanımları

Veri kaynağı kodları: **E** = PRD §13 olayları (rızaya bağlı), **S** = sunucu tarafı sayaç ya da veritabanı görünümü, **A** = admin panosu, **D** = dış kaynak, **M** = elle kayıt (toplantı notu, görüşme).

| KRI | Tanım ve formül | Bağlı riskler | Kaynak | Yeşil | Sarı | Kırmızı | Sıklık | Sahip |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| K-01 | Bölge başına yayındaki belgeli konaklama (fiyatı ≤ 45 gün) | ARZ-01, ARZ-03, OPS-05 | A | ≥ 25 | 19–24 | < 19 | Haftalık | VO |
| K-02 | Bölge başına yayındaki aktivite ve yeme-içme sayısı | ARZ-01, ARZ-07 | A | ≥ 5 ve ≥ 10 | biri eksik | ikisi eksik | Haftalık | VO |
| K-03 | Doğrulama kuyruğu: en eski kaydın yaşı; "onaycı bekliyor" kayıt sayısı | ARZ-02, ARZ-05, HUK-02, OPS-02, FIN-06, PAR-08 | A | ≤ 7 gün | 8–14 gün | > 14 gün | Haftalık | VO |
| K-04 | Tazelik SLA'sı içindeki yayın oranı (koruma metriği) | ARZ-02, ARZ-05, HUK-01, FIN-06, ITB-03 | A, S | ≥ %95 | %90–95 | < %90 | Haftalık | VO |
| K-05 | `plan_viewed` / `radar_search_submitted`; boş sonuç oranı (S) | PAZ-07, PAZ-09, TEK-08 | E, S | ≥ %40; boş ≤ %10 | %30–40; boş %10–15 | < %30; boş > %15 | Haftalık | PO |
| K-06 | "Bu bilgi yanlış" bildirimi (`report_submitted`) / 100 plan görüntüleme | OPS-03, ITB-03, ITB-04 | E, A | ≤ 1 | 1–2 | > 2 | Haftalık | VO |
| K-07 | Plan detayı → "Grupla planla" (`trip_created` / `plan_viewed`) | PAZ-02, TEK-08 | E, S | ≥ %10 | %7,5–10 | < %7,5 | Haftalık | PO |
| K-08 | Davet açılışı → katılım (`trip_joined` / `invite_opened`) | PAZ-03, PAZ-05 | E, S | ≥ %50 | %37,5–50 | < %37,5 | Haftalık | PO |
| K-09 | Katılan üyelerin oy verme oranı (`vote_cast` yapan üye / üye) | PAZ-03 | E, S | ≥ %70 | %52,5–70 | < %52,5 | Haftalık | PO |
| K-10 | Karara bağlanan plan başına yeni katılımcı (misafir + yeni hesap) | PAZ-01 | S | ≥ 4 | 3–4 | < 3 | Haftalık | PO |
| K-11 | Davet yoluyla gelen ve 60 gün içinde kendi planını açan yeni organizatör oranı | PAZ-01, PAZ-08 | S | ≥ %10 (V) | %5–10 | < %5 | Aylık | PO |
| K-12 | Misafirin 60 gün içinde hesap açma oranı (`guest_upgraded`) | PAZ-01 | E, S | ≥ %15 | %11–15 | < %11 | Aylık | PO |
| K-13 | Organizatörün 60 gün içinde ikinci plan açma oranı | PAZ-09 | S | ≥ %25 | %19–25 | < %19 | Aylık | PO |
| K-14 | Beta davetiyle gelenlerden 4 hafta içinde grup planı açanların oranı; bekleme listesi / aktif kullanıcı | PAZ-02, PAZ-08 | S | ≥ %10 (V) | %5–10 | < %5 | Haftalık | PO |
| K-15 | Haftalık Radar araması ve North Star (karara bağlanan plan), bölge × ay | PAZ-07 | S | Önceki aya göre ≥ %0 | -%20–0 | < -%20 (mevsim düzeltmesiz) | Haftalık | PO |
| K-16 | Maliyet tahmini sapması: (defterdeki gerçekleşen − karar anı tahmini) / tahmin, medyan | ARZ-06 | S | ≤ %10 | %10–20 | > %20 | Aylık | PO |
| K-17 | Transfer itiraz oranı (`transfer_disputed` / `transfer_marked_sent`); hesap hatası destek talebi | TEK-09, OPS-03, ITB-02 | E, S, A | ≤ %3 | %3–10 | > %10 | Haftalık | PO |
| K-18 | Hava kaynaklı şikâyet ya da plan yeniden açma (`trip_reopened`, neden: hava) / karara bağlanan plan | ITB-01 | E, A | ≤ %2 (V) | %2–5 | > %5 | Aylık | PO |
| K-19 | AI anlatım reddi oranı (koruma metriği); yasak terim yakalaması | AI-01, AI-07, AI-08 | S | ≤ %2 | %2–5 | > %5 (anlatım kapanır) | Günlük | TL |
| K-20 | Çip düzeltme oranı (`ai_parse_corrected` / `ai_parse_used`) | AI-06 | E, S | ≤ %15 (V) | %15–30 | > %30 | Haftalık | TL |
| K-21 | Günlük global AI bütçe kullanımı; anonim havuz doluluğu | GUV-13, AI-03 | S | ≤ %60 | %60–80 | > %80 üç gün | Günlük | TL |
| K-22 | Maskeleme eval'inde sızan varlık; `ai.injection.suspected` oranı | HUK-07, AI-02, AI-04 | S | 0; taban | 0; taban × 2 | > 0; taban × 5 | Her sürüm; günlük | TL |
| K-23 | Güvenlik olay sinyalleri: aktör başına 403/404 anomalisi, kimlik doğrulama hatası, CSP ihlal raporu, log taramasında yasaklı desen, maskesiz görüntüleme | GUV-02…07, GUV-12…14, GUV-16, GUV-18, ITB-05 | S | Taban içinde | Taban × 3 | Taban × 10 ya da tek bir doğrulanmış olay | Günlük | GS |
| K-24 | Davet linki anomalisi: link başına beklenmeyen katılım, iptal edilen link, organizatörün üye çıkarması, birleştirme itirazı | GUV-01, GUV-19 | S | Taban içinde | Haftada > 3 olay | Tek bir doğrulanmış yabancı katılım | Haftalık | GS |
| K-25 | P0 ilerlemesi: kanıtlı "Geçti" + gerekçeli "Uygulanmaz" / 68 (`redteam report`) | TEK-05, GUV-03, GUV-10, GUV-20, EKP-05 | S (CI) | Plana göre ≥ %100 | %80–100 | < %80 | İki haftada bir | GS |
| K-26 | Açık kritik/yüksek CVE sayısı ve en eski açığın yaşı | GUV-08, GUV-09, GUV-11 | S (CI, bağımlılık tarayıcısı) | 0 | ≤ 72 saat | > 72 saat | Günlük | GS |
| K-27 | 24 saat kaldırma SLA'sı: resmi uyarının kuyrukta kalma süresi (koruma metriği) | HUK-01, OPS-01, OPS-04 | A | < 12 saat | 12–20 saat | > 20 saat ya da ihlal | Sürekli | VO |
| K-28 | Altyapı güvencesi: sağlayıcı teyitleri, son geri yükleme tatbikatı (RPO/RTO) | TEK-01, TEK-02, TEK-07, GUV-17 | M, S | Tatbikat ≤ 90 gün önce, hedef içinde | 90–180 gün | > 180 gün ya da hedef dışı | Çeyreklik | TL |
| K-29 | OTP e-posta teslim süresi p95 ve geri dönme oranı | TEK-04, GUV-12 | S, D | ≤ 30 sn; ≤ %1 | 30–60 sn; %1–2 | > 60 sn; > %2 | Günlük | TL |
| K-30 | Radar p95 gecikme (sıcak/soğuk) ve `approximate` süre oranı | TEK-03, TEK-06 | S | ≤ 2 / 4 sn; ≤ %2 | +%25; %2–5 | daha kötü; > %5 | Günlük | TL |
| K-31 | Karara bağlanan plan başına dış tıklama (`outbound_clicked`); affiliate geliri (partner raporu) | FIN-01, FIN-04, ITB-07 | E, D | ≥ 2 | 1,5–2 | < 1,5 | Aylık | FS |
| K-32 | USD/TRY aylık değişim (TCMB döviz satış) | FIN-02 | D (W3) | ≤ %2 | %2–5 | > %5 | Aylık | FS |
| K-33 | Runway (ay) ve aylık harcama / bütçe | FIN-03, FIN-04 | M | ≥ 12 ay; ≤ %100 | 6–12 ay; %100–120 | < 6 ay; > %120 | Aylık | FS |
| K-34 | Ekip kapasitesi ve takvim: planlanan / gerçekleşen iş (sprint hızı); proje tamponu tüketimi ([50-roadmap.md](50-roadmap.md) §14); haftalık saat; tek kişide kalan kritik erişim sayısı | TEK-05, TEK-10, TEK-11, TEK-12, EKP-01…04, EKP-06, PAR-07 | M | ≥ %85; tampon yeşil; ≤ 45 saat; 0 | %70–85; tampon sarı; 45–55 saat; 1–2 | < %70; tampon kırmızı; > 55 saat; > 2 | İki haftada bir | PO |
| K-35 | Hukuk: yanıtlanmış avukat sorusu oranı (öncelikli 6 + HS); açık [HUKUK-UZMAN] işareti sayısı | HUK-02…16, FIN-05, ITB-06 | M | Plana göre | 4 hafta gecikme | 8 hafta gecikme ya da kapı 2'ye < 8 hafta kala %50 yanıtsız | Aylık | HD |
| K-36 | Rakip izleme: §12'deki 5 rakip ve izleme listesinde yeni ilgili özellik | PAZ-04, PAZ-05, PAZ-06 | M, D | Değişiklik yok | Duyuru | Türkiye'de yayında | Aylık | PO |
| K-37 | Partner ve bağımlılık şart/fiyat değişikliği bildirimi; model emeklilik takvimi | HUK-14, AI-05, PAR-01…04 | D | Değişiklik yok | Duyuru | Yürürlüğe < 90 gün | Aylık | TL |
| K-38 | Dış bağımlılık kullanılabilirliği: hata oranı, devre kesici açılma süresi (Open-Meteo, Valhalla, e-posta, CDN, barındırma) | TEK-03, TEK-04, OPS-04, PAR-01, PAR-05, PAR-06 | S | ≥ %99,5 | %99–99,5 | < %99 ya da kesinti > 30 dk | Günlük | TL |
| K-39 | Tesis görüşmesi iş birliği oranı (belge no + fiyat + sezon verenler / görüşülen) | ARZ-01, ARZ-03, ARZ-04, OPS-05 | M | ≥ %70 | %50–70 | < %50 | Haftalık (sayım dönemi) | VO |
| K-40 | Kart ve bağlantı kalitesi: fotoğrafı ve hak kaydı tam kart oranı; kaynağı eksik kayıt; alan adı değişen ya da kırık dış bağlantı | ARZ-08, ARZ-09, GUV-15 | A, S | ≥ %60; 0; 0 | %40–60; 1–2; 1–2 | < %40; > 2; > 2 | Aylık | VO |

#### 10.2 Pano düzeni (öneri)

| Pano bölümü | KRI'lar | Kim bakar |
| --- | --- | --- |
| Arz sağlığı | K-01, K-02, K-03, K-04, K-06, K-39, K-40 | VO, haftalık |
| Talep ve ağ etkisi | K-05, K-07, K-08, K-09, K-10, K-11, K-12, K-13, K-14, K-15 | PO, haftalık |
| Grup ve defter | K-16, K-17, K-18 | PO, aylık |
| AI | K-19, K-20, K-21, K-22 | TL, günlük özet |
| Güvenlik | K-23, K-24, K-25, K-26 | GS, günlük özet |
| Operasyon ve altyapı | K-27, K-28, K-29, K-30, K-38 | TL, günlük özet |
| Finans, ekip, hukuk, dış çevre | K-31, K-32, K-33, K-34, K-35, K-36, K-37 | PO, aylık |

- Kırmızıya dönen her KRI, bağlı risklerin sahibine otomatik bildirim üretir ve ilgili §4 kartının 72 saat planını başlatır.
- KRI panosu kişisel veri göstermez; yalnız toplam sayılar ve oranlar (NFR-09, [30-prd.md](30-prd.md) §13).

### Açık soru
- Analitik aracı (kendi barındırma mı, SaaS mı) seçilmedi ([30-prd.md](30-prd.md) §13 Açık soru). SaaS seçilirse KVKK aktarımı HUK-08'e eklenir.
- K-11 ve K-14'ün hedefleri PRD'de yok; bu doküman V olarak önerdi. PRD sahibi onaylamalı.
- K-23 ve K-24 için "taban" değeri kapalı betanın ilk 2 haftasında ölçülmeli.

---
## 11. Açık sorular ve risk gözden geçirme takvimi

### Doğrulanmış
- Tarihi belli dış olaylar:
  - Gemini 3.8 Flash fiyatı 01.01.2027'de iki katına çıkıyor ([42-ai-architecture.md](42-ai-architecture.md) §9).
  - AYM K.2026/42 iptal kararı 02.03.2027'de yürürlüğe giriyor ([12-legal.md](12-legal.md) §2).
  - En erken model emeklilikleri: Claude Opus 22.09.2027, Sonnet 5.5 28.09.2027, Haiku 5.5 07.10.2027 ([42-ai-architecture.md](42-ai-architecture.md) §9).
  - 6563 aracı hizmet sağlayıcı eşikleri her yıl güncelleniyor ([12-legal.md](12-legal.md) §2).
  - 2027 Kurban Bayramı 16–19 Mayıs ([50-roadmap.md](50-roadmap.md) §11, W2 kaynağıyla).
- Kartepe kayak sezonu için kaynaklar çelişiyor: "Aralık sonu – Şubat sonu" ve "kar Kasım ortası – Nisan sonu" ([11-turkey-supply.md](11-turkey-supply.md) §1.1). İğneada'da güçlü yaz sezonu var; bazı tesisler yalnız yazın açık ([11-turkey-supply.md](11-turkey-supply.md) §1.2). İğneada'daki 15 Nisan – 30 Haziran kano yasağı doğrulanamadı ([50-roadmap.md](50-roadmap.md) §11).
- Belge yenileme döngüsü 180 gün, uyarı 150. günde; fiyat tazeliği 45/90 gün ([30-prd.md](30-prd.md) Ek A.6).
- Kardeş dokümanlar (kontrol: 11.12.2026, bu dokümanın sonunda): [43-api.md](43-api.md) yazıldı (13 bölüm; ayrıca `43-openapi.yaml` ve `43-openapi-admin.yaml`). [50-roadmap.md](50-roadmap.md) yazıldı (14 bölüm). [51-financials.md](51-financials.md) yazıldı (12 bölüm; koordinatör notu).

### Varsayım
- Takvim [50-roadmap.md](50-roadmap.md)'den alındı (P50–P85, hepsi V): T0 = 4 Ocak 2027. Kapalı beta B'de Mart–Mayıs 2028, A'da Ekim 2028 – Ocak 2029, C'de Ocak–Şubat 2028. Açık beta B'de Mayıs–Ağustos 2028, A'da Aralık 2028 – Nisan 2029, C'de Mart–Mayıs 2028.
- Risk ufku B esas (Haziran 2028), A için +10 ay (Nisan 2029) (§1).
- Model emeklilik penceresi (Eylül–Ekim 2027) her senaryoda kapalı betadan önce; AI işinin model seçimi bu pencereden sonra yapılmalı (AI-05).
- 2027 yazı her senaryoda ürünsüz geçer ([50-roadmap.md](50-roadmap.md) §11); bu yaz arz verisi (İğneada tesisleri açıkken) ve isteğe bağlı concierge pilotu için kullanılabilir.

### Öneri

#### 11.1 Gözden geçirme takvimi

| Tarih (V) | Olay | Gözden geçirilecek riskler | Kim |
| --- | --- | --- | --- |
| Aralık 2026 (bu tur sonrası) | PO bu kaydı okur; §1 "Bugün verilmesi gereken beş karar"; senaryo seçimi (PRD S-16) | Tümü; TEK-12 | PO + TL |
| 14.12.2026 haftası | Teknik olmayan kritik yol başlar: marka, avukat, evren sayımı, kullanıcı görüşmeleri, barındırma teyidi ([50-roadmap.md](50-roadmap.md) §1) | ARZ-01, HUK-*, TEK-01, PAZ-09 | PO + VO |
| 31.12.2026 | Kod onayı ([50-roadmap.md](50-roadmap.md) TR-12) | TEK-12 | Kullanıcı |
| 01.01.2027 | Gemini 3.8 Flash fiyat değişikliği | AI-05, AI-03 (K-37) | TL |
| 04.01.2027 | T0: kod başlangıcı | Kritik riskler | PO + TL |
| 15.01.2027 | B ve C için Geliştirici-2 teklif kabulü eşiği ([50-roadmap.md](50-roadmap.md) TR-02) | EKP-04 | PO |
| Ocak 2027 sonu | **İlk aylık tam kayıt gözden geçirmesi** | Tümü | PO + TL + VO |
| 26.02.2027 | Barındırma yazılı teyidi (S-10) son tarihi; evren sayımı ve İğneada go/no-go; zaman–hareket ölçümü; tesis görüşmeleri (A-03, A-04, A-05, A-13, A-17) | TEK-01, TEK-02, ARZ-01…05, FIN-01, FIN-04 | PO + TL + VO |
| 02.03.2027 | AYM K.2026/42 yürürlükte | HUK-16, HUK-04 | HD |
| 31.03.2027 | **Avukat görüşü son tarihi** ([50-roadmap.md](50-roadmap.md) TR-03); concierge grup testi (A-01, A-02; V); kullanıcı görüşmeleri (A-06, A-07, A-08) | HUK-01…16, PAZ-01, PAZ-03, PAZ-09 | PO + HD |
| 3. ve 6. sprint sonu | Hız ölçümü; sapma > %15 ise takvim yeniden yayımlanır ([50-roadmap.md](50-roadmap.md) §2, §13) | TEK-12, TEK-05, EKP-02 | PO + TL |
| Her ay | Tam kayıt; mevzuat taraması; rakip izleme; kur; proje tamponu | Tümü; HUK-16; PAZ-04…06; FIN-02; TEK-12 | PO + TL + VO |
| İki haftada bir | Kritik riskler ve §4 kartları; P0 ilerlemesi | P ≥ 15; GUV-20 | PO + TL |
| Mart ve Ağustos sonu (her yıl) | Sezon öncesi toplu fiyat turu | ARZ-05, ARZ-06 | VO |
| Belge onayından itibaren 150. gün (sürekli) | Belge yenileme dalgası | ARZ-02, HUK-01 | VO |
| 2027 yazı | İğneada'da arz, belge ve fotoğraf lisansı toplama; isteğe bağlı concierge pilotu ([50-roadmap.md](50-roadmap.md) §11) | ARZ-01, ARZ-08, PAZ-01 | VO + PO |
| 22.09–07.10.2027 | Model emeklilik penceresi | AI-05 | TL |
| İç alfa öncesi ([50-roadmap.md](50-roadmap.md) §9) | Faz kapısı: yeniden puanlama | Tümü | PO + TL |
| Kapalı beta öncesi (B: Mart–Mayıs 2028; A: Ekim 2028 – Ocak 2029; C: Ocak–Şubat 2028) | Kapı 1–6; geri yükleme ve 24 saat kaldırma tatbikatı; dış güvenlik incelemesi (8 hafta önce rezerve, 50 TR-07); risk kabulleri (§6.4) | GUV-*, TEK-07, OPS-01, HUK-15 | PO + TL + GS + HD |
| Kapalı betanın 4. ve 8. haftası | PRD hedeflerinin ve KRI eşiklerinin yeniden belirlenmesi; kill/pivot eşiği | PAZ-01…03, PAZ-07, FIN-04 | PO |
| Ocak 2028 (yıllık) | 6563 eşik güncellemesi; tebliğ ve ceza tutarlarının yeniden değerlemesi | HUK-04, HUK-16 | HD |
| Açık beta kararı (B: Haziran 2028 civarı; A: Nisan 2029 civarı) | Faz kapısı; "dışarıya kapalı" politikasının gözden geçirilmesi; risk ufkunun yenilenmesi | PAZ-08, GUV-10, GUV-13 | PO + TL + HD |

#### 11.2 Açık sorular (konsolide)

| No | Soru | Bölüm | Sahip | Ne zamana kadar (V) |
| --- | --- | --- | --- | --- |
| R-Q01 | Temel senaryo hangisi: B (50'nin önerisi), A ya da C? Seçim TEK-12, EKP-01, FIN-04 ve PAZ-07'nin puanını değiştirir (§8.1). (PRD S-16) | §1, §8 | PO | 31.12.2026 |
| R-Q02 | Concierge grup testi ne zaman: grup modülü kodlanmadan önce, kodla paralel (bu doküman, V: 31.03.2027) mi, 2027 yazında isteğe bağlı (50 §11) mi? **[HUKUK-UZMAN]** | §7, §9 | PO | 31.01.2027 |
| R-Q03 | Kill/pivot eşikleri (PAZ-01: K-10 < 2 ve K-12 < %5; FIN-04: runway < 6 ay) onaylanıyor mu? | §4, §9 | PO | T0 |
| R-Q04 | Risk kabul yetkisi: PO tek başına mı, yoksa hukuk risklerinde HD yazılı görüşü ve P ≥ 10 güvenlik risklerinde dış inceleme şart mı? (Bu doküman: şart.) | §2, §6 | PO | T0 |
| R-Q05 | Avukat bütçesi ve öncelik sırası: [12-legal.md](12-legal.md) 3, 10 ve HS-18, HS-21 önce; hepsi en geç 31.03.2027. | §5 | PO + HD | 31.12.2026 |
| R-Q06 | Yarı zamanlı veri operasyonu kişisi bütçelenebilir mi? Yoksa dört göz kuralı (OPS-02) nasıl sağlanır? (50'de A ve B'de 0,5 veri editörü var.) | §3.7, §8 | PO | 31.01.2027 |
| R-Q07 | TEK-05 için sadeleştirme: kapalı betada `ai` servisi dağıtılmaz; admin API ayrı süreç mi kalır; Valhalla yerine ön hesaplanmış matris değerlendirilir mi (50 TR-08 yedeği)? (Paylaşılan teknik kararlar; bu doküman değiştirmez.) | §4.10 | TL | T0 |
| R-Q08 | [40-architecture.md](40-architecture.md) §15'e eksik STRIDE satırları (tedarik zinciri, CVE, kazıma, log, geri yükleme, tespit) eklensin mi? | §6 | TL | İç alfa |
| R-Q09 | Red-team kataloğuna "misafir kimliğinin hesaba birleştirilmesi" kontrolü önerilsin mi? (Katalog kullanıcı onayı olmadan değişmez.) | §6 | Kullanıcı | İç alfa |
| R-Q10 | K-11 ve K-14 hedefleri ile ürün KRI'larının sarı/kırmızı kuralı (hedefin %25 altı) PRD sahibince onaylanıyor mu? | §10 | PO | Kapalı beta öncesi |
| R-Q11 | Tesis tarafı gelir modeli hangi biçimde test edilecek (talep yönlendirme ücreti, abonelik)? Affiliate ve platform içi rezervasyondan ayrı model olarak [51-financials.md](51-financials.md)'de yer almalı. | §3.8, §9 | FS | 26.02.2027 |
| R-Q12 | HUK-05 olumsuz çıkarsa "kişi başı maliyet" vaadi nasıl yeniden tanımlanır (GRP-09, [31-group-trip-journey.md](31-group-trip-journey.md) §12)? | §5 | PO + HD | Avukat görüşüyle (≤ 31.03.2027) |
| R-Q13 | Kartepe kayak sezonu kaynakları çelişiyor; A'da kapalı beta kışa düştüğü için doğru sezon nasıl teyit edilir? | §11 | VO | A seçilirse 2027 sonu |
| R-Q14 | ~~A seçilirse risk ufku Ocak 2029 mı, Nisan 2029 mı?~~ Kapandı (11.12.2026): A'nın P85 açık beta tarihi Nisan 2029 esas alındı ([50-roadmap.md](50-roadmap.md) §8). | §1 | PO | Kapandı |

#### 11.3 Zorunlu konuların kapsama tablosu

| Zorunlu konu (görev tanımı) | Risk kimliği |
| --- | --- |
| Pilot bölgede yetersiz doğrulanmış tesis | ARZ-01 (kart §4.4) |
| Belge doğrulamanın elle ölçeklenememesi | ARZ-02 (kart §4.5), OPS-02 |
| KTB sorgusunun otomasyon yasağı **[HUKUK-UZMAN]** | HUK-02 (kart §4.16), PAR-08 |
| 6563 / aracı hizmet sağlayıcı **[HUKUK-UZMAN]** | HUK-04 |
| Paket tur yönetmeliği **[HUKUK-UZMAN]** | HUK-05 (kart §4.12) |
| KVKK yurt dışı aktarım (LLM, bulut) **[HUKUK-UZMAN]** | HUK-07, HUK-08, AI-04 |
| Misafir verisi | HUK-09, GUV-02 |
| IBAN gösterimi ve 6493 **[HUKUK-UZMAN]** | HUK-10, GUV-05, TEK-02 |
| Affiliate gelirinin düşük kalması | FIN-01 (kart §4.15) |
| Open-Meteo / Valhalla / OSM lisans değişikliği | PAR-01, PAR-02, HUK-13 |
| Hava tahmininin yanlış çıkması ve itibar | ITB-01 |
| AI uydurması | AI-01 |
| Prompt injection | AI-02 |
| Maliyet patlaması | AI-03, FIN-02 |
| Davet linki sızıntısı | GUV-01 |
| Hesaplaşma anlaşmazlıkları ve "platform parayı tuttu" algısı | ITB-02, TEK-09 |
| Büyük oyuncunun benzer özellik eklemesi (Google, Booking, Airbnb, WhatsApp, Türk OTA'ları) | PAZ-04, PAZ-05, PAZ-06 |
| Mevsimsellik | PAZ-07 |
| Tek geliştirici bağımlılığı (bus factor) | EKP-01 (kart §4.14) |
| Barındırma sağlayıcısında PostGIS/pgvector eksikliği | TEK-01 (kart §4.17) |
| Türkiye barındırma maliyeti | FIN-03 |
| Döviz kuru (USD bazlı LLM/servis giderleri) | FIN-02 |
| Mağaza (Apple/Google) red riski | PAR-07 |
| "Dışarıya kapalı" politikasının büyümeyi yavaşlatması | PAZ-08 |
| Beta kullanıcılarının gruba ulaşamaması (ağ etkisi başlamaz) | PAZ-02, PAZ-03 (kart §4.9) |
| Veri tazeliğinin bozulması | ARZ-05 (kart §4.6) |
| Takvim ve kapsam tahmininin iyimser olması (PRD S-16; 50 sonrası ek) | TEK-12, TEK-05 (kart §4.10) |

#### 11.4 Kardeş dokümanlarla arayüz

| Doküman | Durum (11.12.2026) | Bağlantı |
| --- | --- | --- |
| [43-api.md](43-api.md) | Yazıldı (13 bölüm) | §1 dışarıya kapalı politikası ve §2 Swagger/OpenAPI → GUV-10, TEK-11, PAZ-08. §3 kimlik ve oturum → GUV-02, GUV-12. §4 yetkilendirme → GUV-03. §6 idempotency → GUV-06. §7 hız sınırları → GUV-01, GUV-13, AI-03. §8 SSE anlatım → AI-01, AI-07. §9 uç katalogları (`/r`, `/og`; OG görseli davet token'ı taşımaz) → GUV-01, GUV-15. §10 Admin API → GUV-04, GUV-16. §11 sürümleme ve mobil uyumluluk → TEK-10, PAR-07. §12 gözlemlenebilirlik → GUV-14, GUV-18. |
| [50-roadmap.md](50-roadmap.md) | Yazıldı (14 bölüm) | Takvim ve senaryolar §1, §7, §8, §9, §11'e işlendi. 50 §14 takvim riskleri ↔ bu kayıt: TR-01 → TEK-12, TEK-05; TR-02 → EKP-04; TR-03 → HUK-05, FIN-05; TR-04 → TEK-01; TR-05 → ARZ-01; TR-06 → ARZ-05; TR-07 → GUV-20; TR-08 → TEK-03; TR-09 → PAR-07; TR-10 → EKP-01; TR-11 → TEK-12; TR-12 → TEK-12; TR-13 → EKP-02; TR-14 → PAZ-07. Kalan iş: her Kritik ve Yüksek riskin önleme işini 50 §3 iş kırılımında bir kaleme bağlamak. |
| [51-financials.md](51-financials.md) | **Henüz yazılmadı** | FIN-01…FIN-06, TEK-12 ve K-31…K-33. Affiliate geliri ile (ertelenen) platform içi rezervasyon geliri ve tesis tarafı ücret modeli ayrı satırlar. Avukat, dış güvenlik incelemesi, veri operasyonu ve USD bazlı servis giderleri (kur: W3) ayrı kalemler. Senaryolar 50'nin A/B/C kişi-aylarıyla tutarlı olmalı; düşük senaryo taban plan (§9.5). |

### Açık soru
- [51-financials.md](51-financials.md) yazıldığında FIN riskleri ve TEK-12'nin hedef puanı kimin tarafından, hangi turda güncellenecek? Öneri: Faz 4 sonu tutarlılık turunda PO + TL.
- [43-api.md](43-api.md) §7'deki hız sınırı değerleri çoğunlukla varsayım; GUV-01 ve GUV-13'ün hedef puanları bu değerlerin betada ölçülmesine bağlı. Ölçüm sahibi TL mi?
