# Akıllı özellikler ve AI önerileri (18.12.2026)

Ürün geliştirme kurallarının 24–29. maddelerinin bu projeye uygulanmasıdır. Kod yok; öneri ve plan.

**Kapsam ayrımı:**
- AI'nın teknik mimarisi (araç çağırma, uydurmayı engelleme, eval) [docs/42-ai-architecture.md](docs/42-ai-architecture.md) dosyasında; burada tekrar edilmedi.
- [PAZAR_ARASTIRMASI.md](PAZAR_ARASTIRMASI.md) §7.2'deki P6–P7 maddeleri (hava uyarısı, linkten plan, fiş fotoğrafı, ekipman listesi, AI etiketi) yeniden yazılmadı. Bu belge onları ya genişletiyor ya da "aynı madde" diye işaret ediyor.

**Temel ilke ([CLAUDE.md](CLAUDE.md) ve docs/42):** Motorun gücü veriden gelir. LLM yalnız niyeti yapılandırır ve sonucu anlatır. Aşağıdaki her AI önerisi bu ilkeye göre tanımlandı: AI çıktısı ya bir araç sonucunu anlatır ya da kullanıcının onaylayacağı bir taslak üretir.

**Puan ölçeği (7. bölüm):**
- Fayda: 1–5.
- Maliyet: S (birkaç gün), M (1–2 hafta), L (2–4 hafta), XL (1 aydan uzun).
- Uygulanabilirlik: 1–5 (veri, hukuk ve dış bağımlılık riski düştükçe yükselir).
- Öncelik:
  - **Ö1:** Ekranlarla birlikte, ilk sürüm;
  - **Ö2:** Açık beta öncesi;
  - **Ö3:** Açık beta sonrası;
  - **Ö4:** Karar bekliyor.

---

## 1. Kullanıcıyı ve işi tanımak (madde 24'ün on sorusu)

### Doğrulanmış

Kullanıcılar ve roller:
- **Organizatör:** planı açan ve yöneten kişi.
- **Ortak organizatör ve üye.**
- **Misafir:** hesapsız, plana bağlı oturumla katılan kişi. Ayrıntı: `docs/43-openapi.yaml`, rol listesi `organizer, co_organizer, member, guest`.
- **Tesis:** doğrudan kullanıcı değil, ama verinin kaynağı.
- **Operasyon ekibi:** admin rolleri `ops_editor, ops_verifier, moderator, support, admin` (`docs/43-openapi-admin.yaml`).

| Soru | Bu ürün için cevap | Bugün backend'de |
|---|---|---|
| Kullanıcı neyi sürekli tekrarlıyor? | Her hafta "nereye gidelim" araması; WhatsApp grubunda anket ve "kim geliyor" sayımı; tesisi arayıp açık mı, fiyat ne diye sormak; masraf toplama | Radar, oylama, RSVP, koltuk özeti, masraf defteri var |
| Nerede zorlanıyor? | Gruptan karar çıkarmak; küçük ve mevsimlik tesisin o hafta sonu açık olup olmadığını bilmek; havayı izlemek; kişi başı maliyeti hesaplamak; borç takibi | Karar kilidi, tesis havası, kişi başı maliyet, hesaplaşma var |
| Hangi konuda profesyonel desteğe ihtiyaç duyuyor? | Tesisin güvenilirliği (belge); doğa güvenliği (yangın yasağı, hava, yol) | Belge zorunluluğu ve otomatik askı var; doğa güvenliği katmanı yok |
| Uygulama kullanıcı adına neyi hazırlayabilir? | Plan taslağı, oylama, hatırlatma, tesise sorulacak hazır mesaj, takvim, kontrol listesi, karar özeti | Hepsi backend'de var (GRP-06…13, AI-04, hazır WhatsApp mesajı) |
| Hangi kişiselleştirilmiş öneriler sunulabilir? | Çıkış noktası, his geçmişi, bütçe, evcil hayvan ve çocuk, grup büyüklüğü | Yalnız kayıtlı çıkış noktası var |
| Hangi hesaplar otomatik yapılabilir? | Kişi başı maliyet, sürüş süresi, hesaplaşma, koltuk açığı (var); iptal ve kapora son tarihi, yakıt ve otoyol payı (yok) | Kısmen |
| AI hangi işi kolaylaştırır? | Cümleden arama ve plan anlatımı (var); karar özeti (var); rezervasyon kanıtından plan öğesi, tesis soru-cevabı, cümleden masraf (yok) | Kısmen |
| Hangi veriden fırsat çıkar? | Boş sonuç veren aramalar → hangi bölgeye tesis toplanmalı; tazelik verisi → hangi tesis önce aranmalı | Arama kaydı ve tazelik görevleri var; analiz ekranı yok |
| Hangi dış API ürünü zenginleştirir? | Bayram takvimi (python-holidays), gün doğumu ve batımı (suncalc), yangın (EFFIS, NASA FIRMS), deprem (EMSC), harita (OpenFreeMap), hava kalitesi ve deniz (Open-Meteo) | Yalnız Open-Meteo ve OSM/Valhalla |
| Rakiplerde olmayan ne yapılabilir? | AI işlem kaydı ve geri alma; Türkçe rezervasyon kanıtı ayrıştırma; hava bozulunca B planı oylaması; grup kararını kapatan tek akış | Karar akışı var; diğerleri yok |

Dış kaynakların lisansı ve erişimi için bkz. [PLATFORM_VE_SERVIS_ESLESMESI.md](PLATFORM_VE_SERVIS_ESLESMESI.md) §6.

### Varsayım
- Kullanıcının en sık tekrarladığı iş "nereye gidelim" araması. Bu bir varsayım; kapalı betada PLT-01 sayaçlarıyla doğrulanmalı.

### Öneri
- 7. bölümdeki listeyle sıraya konur.

### Açık soru
- Yok.

---

## 2. Kişiselleştirme (madde 25)

### Doğrulanmış (bugün backend'de)
- **Kayıtlı çıkış noktaları:** `GET/POST/DELETE /v1/me/saved-origins`. Konum H3 r8 hücresine yuvarlanıyor.
- **Üye kısıtları:** çıkış noktası, menzil, bütçe, his. Grup radarı bunları birleştiriyor (GRP-05).
- **Rıza tercihleri:** analitik ve pazarlama ayrı (ACC-06).
- **Radar arama kayıtları:** tutuluyor ve saklama süresiyle siliniyor (`radar/retention`).

### Öneri

| Sinyal | Nereden | Ne için | Kullanıcının kontrolü |
|---|---|---|---|
| Varsayılan çıkış noktası | Kayıtlı çıkış noktası | Radar formunda önceden dolu | Hesap ekranında değiştir ya da sil |
| His geçmişi | Son 5 aramanın his etiketleri | "Geçen sefer: göl kenarı, sakin" kısayolu | Göster, gizle, temizle |
| Bütçe aralığı | Son aramalar | Varsayılan bütçe | Tek dokunuşla değiştir |
| Kiminle | Son planların kişi sayısı, çocuk ve evcil hayvan etiketleri | "Aile ile" ya da "8 kişilik grup" kısayolu | Profilde görünür ve düzeltilebilir |
| Geçmiş planlar | Kilitlenmiş kararlar | "Geçen sonbahar Sapanca'ya gittiniz; bu kez İğneada?" | Kapatılabilir öneri |
| Mevsim ve takvim | Bayram ve köprü takvimi | "Gelecek ay 4 günlük hafta sonu var" | Bildirim izniyle |

**Kurallar:**
- Profil bir ekranda görünür ve düzeltilebilir olmalı. Mindtrip de tercih profilini kullanıcıya gösterip düzelttiriyor (mindtrip.ai/what-mindtrip-does, erişim 18.12.2026).
- Kişiselleştirme ayrı bir izinle kapatılabilmeli.
- AI servisine giden veri mevcut maskeleme katmanından geçmeli (`apps/ai/travel_ai/masking.py`).

### Varsayım
- Son 5 arama yeterli bir sinyal olabilir. Bu bir varsayım; kapalı betada ölçülecek.

### Açık soru
- Geçmiş aramalardan profil çıkarmak KVKK'da "profilleme" sayılır mı? Aydınlatma metnine ayrı madde gerekir mi? **[HUKUK-UZMAN]**

---

## 3. Az girdiyle zengin sonuç (madde 26)

### Doğrulanmış (bugün backend'de)
- Radar planından tek istekle grup planı açılıyor (`POST /v1/trips` ve `fromPlan`): plan ilk plan seçeneği, tarih ilk tarih seçeneği oluyor.
- Karar kilitlenince takvim dosyası (`calendar.ics`), karar anı maliyet görüntüsü ve program taslağı aktarımı var.

### Öneri: altı senaryo

| No | Kullanıcının verdiği | Sistemin hazırladığı | Onay |
|---|---|---|---|
| S1 | Tek cümle: "Bu hafta sonu 6 kişi Sapanca civarı, kişi başı 2.000" | Radar süzgeçleri (görünür etiket), sıralı planlar, "Grupla planla" düğmesi | Süzgeçleri kullanıcı düzeltir |
| S2 | "Grupla planla" | Grup planı, tarih ve yer oylaması, davet kartı ve WhatsApp metni | Organizatör gönderir |
| S3 | Tesisin WhatsApp cevabının ekran görüntüsü ya da metni | Plan öğesi taslağı: fiyat, giriş saati, kapora, iptal son tarihi; maliyet tahmini güncellenir | Organizatör onaylar. **[HUKUK-UZMAN]** KVKK |
| S4 | Karar kilidi | Takvim, program taslağı, havaya ve aktiviteye göre "yanına al" önerisi, kapora için masraf kalemi taslağı | Her taslak tek dokunuşla kabul |
| S5 | "Benzin 1.800, Can ödedi, 4 kişiye" | Yapılandırılmış masraf taslağı (ödeyen, tutar, bölüşüm) | Kaydeden kişi onaylar; para hareketi yok |
| S6 | Dönüş günü | Hesaplaşma önerisi, IBAN paylaşım isteği, uygulamasız üyeye borç bağlantısı | Her üye kendi adımını yapar |

### Varsayım
- S3 ve S5 AI servisinin yeni araçlarıyla yapılır. Docs/42'deki "kanıt kuralları" bu araçlara da uygulanır.

### Açık soru
- S3'te ekran görüntüsünü AI'ya göndermek için kullanıcıdan ayrı onay mı alınacak, yoksa AI izni yeterli mi? Bu karar sahibin. **[HUKUK-UZMAN]**

---

## 4. Basit kullanım, zengin işlev (madde 27)

### Öneri

| İlke | Bu üründe karşılığı |
|---|---|
| Az adımda işlem | Arama → plan → "Grupla planla" → WhatsApp'ta paylaş: dört dokunuş |
| Akıllı varsayılan | Kayıtlı çıkış noktası, son bütçe, "Bu hafta sonu" |
| Hazır seçenekler | His etiketleri çip olarak; "Aile", "Arkadaşlar", "Çift" kısayolları |
| Kişiselleştirilmiş ana ekran | Girişliyse ilk kart "Devam eden planın: oylama yarın kapanıyor" |
| Tek dokunuşla ana işler | Tesisi ara, WhatsApp'tan yaz, oy ver, "Gönderdim" |
| Gelişmiş ayar gerektiğinde açılsın | Menzil, araç, sıralama ağırlıkları katlanır bölümde |
| Anlaşılır sonuç | Her planda "Neden bu sırada?" (RAD-08, backend var) |
| Sonraki adım önerisi | Her ekranın altında tek bir birincil eylem |

Ayrıntılı ekran planı: [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md).

### Doğrulanmış, Varsayım, Açık soru
- Bugünkü web bu ilkelerin hiçbirini taşımıyor ([UYGULAMA_DENETIM_RAPORU.md](UYGULAMA_DENETIM_RAPORU.md) Y-02…Y-04).

---

## 5. AI'nın dört çalışma biçimi, modül modül (madde 28)

**Biçimler:**
1. Manuel.
2. Öneri.
3. Kullanıcı onaylı otomasyon.
4. Önceden izin verilmiş sınırlar içinde tam otomasyon.

"İzleme" sütunu AI işlem kaydında ne tutulacağını söyler (bkz. 5.1).

### Doğrulanmış
Bugün backend'de olanlar:
- AI-01 cümleden arama (öneri);
- AI-02 plan anlatımı (öneri);
- AI-03 AI kapalıyken tam işlev (manuel yol);
- AI-04 karar özeti (bayrak arkasında, şablon yedekli);
- oylama kapanışı ve hatırlatma, hava uyarısı, lisans bitişinde askı (kural tabanlı tam otomasyon, AI değil);
- AI bütçe defteri.

### Öneri

| Modül | 1 Manuel | 2 Öneri | 3 Onaylı otomasyon | 4 İzinli tam otomasyon | İzleme ve geri alma |
|---|---|---|---|---|---|
| Radar | Dört girdili form | Cümleden süzgeç (AI-01); "Sürpriz yap" (RAD-12) | — | — | Süzgeçler görünür; kullanıcı kaldırır |
| Tesis detayı | Bilgiyi okumak | Doğrulanmış alanlardan soru-cevap (A-05) | — | — | Cevapta kaynak alan ve tarih |
| Plan detayı | Planı okumak | Plan anlatımı (AI-02) | — | — | Anlatımda "AI" etiketi |
| Grup oylama | Oy vermek | "Bu seçenek grubun %70 kısıtına uyuyor" notu | Organizatör B planını tek dokunuşla oylamaya açar (A-08) | Hava eşiği aşılınca B planı oylaması kendiliğinden açılır (organizatör önceden izin verdiyse) | Kim açtı, hangi hava verisi, geri al |
| Karar | Kilitlemek | Kazanan ve gerekçe | Karar özeti, organizatör onaylayınca gruba gider (AI-04) | — | Özet sürümü, onaylayan |
| Maliyet | Elle kalem | İki kombinasyon önerisi (var) | Kanıttan kalem taslağı (A-07) | — | Kaynak ekran görüntüsü, onaylayan |
| Program | Elle öğe | Karardan taslak (var) | Varış saati ve gün batımına göre sıralama önerisi (A-18) | — | Değişiklik kaydı (var) |
| Kim ne getiriyor | Elle | Kamp şablonu (var) | Hava ve aktiviteye göre ekleme önerisi | — | Kim ekledi |
| Masraf | Elle | Olası mükerrer uyarısı (var) | Cümleden masraf taslağı (A-11'in AI yarısı) | Para hareketi asla otomatik değil | Değişiklik kaydı (var) |
| Bildirim | Ayarlar | Hangi bildirimin açılacağı önerisi | — | Hatırlatma, özet, hava uyarısı (var) | Gönderim kaydı (var) |
| Admin: katalog | Veri girişi | Tesis açıklamasından alan önerisi | KTB belge sorgusu sonucu onaylanır (PAZAR P2) | Belge süresi bitince askı (var) | Dört göz kaydı (spec'te var) |
| Admin: tazelik | Görev listesi | Önce aranacak tesis sırası | Tesise gidecek WhatsApp mesajı taslağı | — | Görev geçmişi |
| Admin: bildirim kuyruğu | İnceleme | Sınıf ve öncelik önerisi | Kaldırma önerisi, dört göz onayıyla | — | Denetim kaydı (spec'te var) |
| Admin: destek | Kayıt okuma | Talep özeti | — | — | Maskeli görünüm (spec'te var) |

#### 5.1 AI işlem kaydı (A-09)

İncelenen rakiplerin hiçbirinde görülmedi; en yakın örnek TripIt'in AI etiketi ve kapatma anahtarı (tripit.com blog, 01.04.2026, erişim 18.12.2026). Her AI çıktısı için:
- kim istedi (kullanıcı ya da sistem kuralı);
- hangi özellik ve model sürümü;
- girdi özeti (maskeli);
- çıktı;
- kim onayladı ve ne zaman;
- geri al bağlantısı (geri alınabiliyorsa);
- maliyet.

Kullanıcı tarafında: "AI tarafından hazırlandı, Ayla onayladı" satırı. Admin tarafında: AI yönetimi ekranı ([EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md) A-15). Bu madde AB Yapay Zekâ Yasası md. 50 şeffaflık yükümlülüğüyle (PAZAR P7) aynı yönde.

**Backend'de uygulandı (BE-A G-02, 18.12.2026; ayrıntı [docs/42-ai-architecture.md](docs/42-ai-architecture.md) AI-04 altında G-02 notu):**
- Kayıt, onay ve geri alma uçları: `GET /v1/trips/{tripId}/ai-actions`, `POST …/{actionId}/approve`, `POST …/{actionId}/undo`.
- Plan anahtarı `settings.aiEnabled` ve kişisel anahtar `PATCH /v1/me` `aiEnabled`.
- Kapsam bugün grup kararı özeti. Ayrıştırma ve anlatım kişiye özel olduğu ve saklanmadığı için kayda girmez.
- Maliyet kayıtta tutulur, kullanıcıya dönmez; yönetim ekranı (A-15) ADM diliminde.
- Ekran (U-30, G-67) web diliminde.

### Varsayım
- Dördüncü biçim (tam otomasyon) yalnız para ve dış gönderim içermeyen işlerde önerildi. Para ve gönderim her zaman bir kişinin onayını ister.

### Açık soru
- AI çıktılarının ne kadar süre saklanacağı (saklama politikası, DAT). **[HUKUK-UZMAN]**

---

## 6. Proaktif öneriler (madde 28 devamı)

### Doğrulanmış (bugün backend'de)
- `trips/weather-alert`: hava uyarısı.
- `trips/poll-reminder` ve `trips/poll-close`: oylama hatırlatma ve kapanış.
- `notifications/digest`: 19:00 özeti.
- `trips/place-listing`: tesis yayından kalkınca plan bildirimi.
- `catalog/license-expiry`: lisans bitişinde askı.

### Öneri (yeni tetikleyiciler)

| Tetik | Kime | Ne önerilir | Bağlı öneri |
|---|---|---|---|
| Plan tarihinde hava bozuldu | Organizatör | B planı oylamasını aç | A-08 |
| Kararlaştırılan tesis yayından kalktı | Organizatör | Aynı bölgede 3 benzer tesis | A-08'in genişletmesi |
| Tesisin fiyat gözlemi 30 günden eski | Organizatör | "Tesise sor" hazır mesajı | Tazelik |
| Kapora veya iptal son tarihi yaklaşıyor | Rezervasyon sorumlusu | Hatırlatma | A-04 |
| Uzun hafta sonu 4 hafta sonra | Bildirim izni olan kullanıcı | "4 günlük hafta sonu için öneriler" | A-02 |
| Bölgede orman giriş yasağı ya da yüksek yangın riski | Plan üyeleri | Uyarı ve alternatif | A-15 |
| Dönüş günü | Plan üyeleri | Hesaplaşma ve IBAN isteği | S6 |
| Planlanan dönüşten X saat sonra ses yok | Kullanıcının seçtiği güvenlik kişisi | Bildirim (açık rızayla) | A-17 |

### Varsayım
- Pazarlama niteliğindeki tetikler (uzun hafta sonu önerisi) İYS ve ticari ileti iznine tabidir; işlem iletisi değildir.

### Açık soru
- Uzun hafta sonu önerisi ticari ileti mi sayılır? **[HUKUK-UZMAN]**

---

## 7. Ürüne özel yenilik listesi ve puanlama (madde 29)

**Platform sütunları:** B = backend (API ve DB) · Ad = admin paneli · W = web · M = mobil · AI = AI servisi · AS = arka servis (worker).

**Hücre değerleri:**
- ✓ iş var;
- (✓) küçük iş;
- — gerekmez.

### Öneri

| No | Öneri | Fayda | Maliyet | Uyg. | Öncelik | B | Ad | W | M | AI | AS | Not ve çakışma |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A-01 | Cümleden görünür süzgeç (AI-01'in ekranı) | 5 | S | 5 | Ö1 | — | (✓) bayrak | ✓ | ✓ | — | — | Backend var |
| A-02 | Uzun hafta sonu ve bayram radarı | 4 | M | 5 | Ö2 | ✓ | ✓ idari izin girişi | ✓ | ✓ | — | ✓ bildirim | python-holidays, MIT |
| A-03 | "O hafta sonu açık mı" kanıt rozeti | 5 | S | 5 | Ö1 | (✓) | (✓) | ✓ | ✓ | — | — | Açık dönem verisi var |
| A-04 | Hesaplanmış iptal ve kapora son tarihi | 4 | M | 4 | Ö2 | ✓ alan | ✓ giriş | ✓ | ✓ | — | ✓ hatırlatma | PAZAR P2 "iptal koşulu"nun genişletmesi |
| A-05 | Tesis soru-cevabı (yalnız doğrulanmış alanlardan) | 3 | M | 4 | Ö3 | ✓ araç | — | ✓ | ✓ | ✓ | — | Docs/42 kanıt kuralları |
| A-06 | Kısa liste yan yana kıyas | 4 | M | 5 | Ö2 | (✓) | — | ✓ | ✓ | (✓) özet | — | Fiyat karşılaştırma motoru değil |
| A-07 | Rezervasyon kanıtından plan öğesi (Türkçe WhatsApp mesajı, ekran görüntüsü, PDF) | 4 | L | 3 | Ö3 | ✓ | — | ✓ | ✓ | ✓ | ✓ medya | KVKK **[HUKUK-UZMAN]**; masraf için kullanılırsa PRD'deki "Fiş fotoğrafı (W)" ile çakışır |
| A-08 | Hava bozulunca B planı ve grup oylaması | 5 | M | 5 | Ö2 | ✓ | — | ✓ | ✓ | — | ✓ | Hava uyarısı ve oylama var; PAZAR P6'nın genişletmesi |
| A-09 | AI işlem kaydı, geri alma, onaylayan adı, AI etiketi, kapatma anahtarı | 4 | M | 5 | Ö1 | ✓ | ✓ | ✓ | ✓ | ✓ | — | AB md. 50 (PAZAR P7) |
| A-10 | Yalnız çağrılınca konuşan grup asistanı | 3 | L | 3 | Ö4 | ✓ | ✓ bütçe | ✓ | ✓ | ✓ | — | Grup sohbeti PRD'de Won't; karar sahibin |
| A-11 | Birden fazla ödeyenli masraf | 4 | M | 5 | Ö2 | ✓ | — | ✓ | ✓ | (✓) | — | LED-01 tek ödeyen; Splitwise'da var |
| A-12 | Uygulamasız üyenin borcunu görüp kapatması | 4 | M | 4 | Ö2 | ✓ token | — | ✓ | — | — | — | Tricount 14.3.0 |
| A-13 | Yakıt, köprü ve otoyol payı (koltuk özeti var) | 3 | M | 3 | Ö4 | ✓ | — | ✓ | ✓ | — | — | Ücretli yolcu taşıma riski **[HUKUK-UZMAN]** |
| A-14 | Ortak ekipman havuzu | 3 | S | 5 | Ö3 | (✓) | — | ✓ | ✓ | — | — | "Kim ne getiriyor" var; genişletme |
| A-15 | Doğa güvenliği katmanı: orman giriş yasağı, yangın riski, DKMP giriş ücreti, deprem | 5 | L | 3 | Ö2 | ✓ | ✓ kamu verisi girişi | ✓ | ✓ | — | ✓ çekme işleri | EFFIS ve EMSC CC BY 4.0; AFAD ticari izin ister; yasaklar elle girilir |
| A-16 | Çevrimdışı varış ve acil kart (112, en yakın sağlık noktası) | 4 | M | 4 | Ö2 | (✓) | — | (✓) PDF | ✓ | — | — | PAZAR P9 "offline plan"ın genişletmesi |
| A-17 | Dönüş saati bekçisi | 3 | M | 3 | Ö4 | ✓ | — | — | ✓ | — | ✓ | Açık rıza; yanlış alarm riski |
| A-18 | Gün batımı ve yıldız gözlemi zamanlaması | 3 | S | 5 | Ö3 | ✓ | — | ✓ | ✓ | — | — | suncalc, BSD-2; "yıldız gözlemi" etiketi var |
| A-19 | Arabasız radar | 3 | XL | 2 | Ö4 | ✓ | ✓ | ✓ | ✓ | — | ✓ | PRD'de "Toplu taşıma ile menzil" Won't; TCDD ve otobüs verisi yok |
| A-20 | Talep haritası: boş sonuç veren aramalar | 4 | M | 5 | Ö2 | ✓ | ✓ | — | — | — | ✓ | Arz toplama önceliği; kişisel veri yok |
| A-21 | Hava kalitesi, polen ve deniz durumu | 2 | S | 4 | Ö3 | ✓ | — | ✓ | ✓ | — | ✓ | Open-Meteo ticari planı (K8) |
| A-22 | Paylaşım kartında tarih, bölge, katılım ve oy durumu | 4 | S | 5 | Ö1 | ✓ | — | — | — | — | ✓ | Denetim O-08 |

**Ö1 seti (ekranlarla birlikte):** A-01, A-03, A-09, A-22. Dördü de mevcut backend'in üstüne küçük iş.

**Backend'de uygulananlar (18.12.2026):** A-09 (BE-A G-02) ve A-22 (BE-A G-03, migration 0054). A-22'de sahip kararı "PRD'ye uy": davet kartında katılım sayısı yok (GRP-02 AC5), boş tarih ve bölge yerine açık oylama yazılır; plan kartında alt satır oylama durumu, karar verilmişse katılım sayısı. Kart API'de çizildiği için ayrı ekran yok; web `/j/<token>` sayfası kartı önizleme yanıtından alır.

### Varsayım
- Maliyetler tek geliştirici için kaba tahmindir. Docs/50'deki iş kırılımıyla yeniden ölçülmeli.

### Açık soru
- A-10, A-13, A-17 ve A-19 Ö4: sahibin kararı olmadan sıraya girmez.

---

## 8. Sahibin örnek listesi ve proje kararları

Ürün kurallarındaki seyahat örneği proje kararlarıyla (kapsam, ertelenenler) karşılaştırıldı.

### Doğrulanmış (bizdeki karşılık) ve Açık soru (çakışmalar)

| Sahibin örneği | Bizdeki karşılığı | Durum | Çakışma |
|---|---|---|---|
| Kişiselleştirilmiş öneriler | §2 | Kısmen (kayıtlı çıkış noktası) | Yok |
| AI ile günlük gezi planı | Radar sıralı planı ve AI anlatımı; planı LLM değil motor üretir | Backend var | Yok (ilke gereği LLM plan uydurmaz) |
| Bütçeye göre planlama | Radar bütçe girdisi, kişi başı maliyet | Backend var | Yok |
| Rota optimizasyonu | Sürüş süresi süzgeci var; gün içi durak sıralaması yok | Kısmen | Yok; A-18 ile program önerisi |
| Konaklama, ulaşım ve transfer önerileri | Konaklama var. Ulaşım ancak affiliate yönlendirme olabilir (FlixBus, Ferryhopper) | Ulaşım yok | **Çakışma:** PRD'de "Toplu taşıma ile menzil" Won't; ulaşım satışı acentelik doğurabilir **[HUKUK-UZMAN]**. Affiliate yönlendirme ve platform içi satış ayrı modeller |
| Fiyat değişikliği bildirimleri | Canlı fiyat yok; yalnız tarihli fiyat gözlemi | Yok | **Çakışma:** fiyat karşılaştırma motoru ertelendi. Alternatif: "fiyat gözlemi eskidi" ve "tesis yeni fiyat bildirdi" bildirimi |
| Tercihe göre destinasyon keşfi | Radar "his" girdisi | Backend var | Yok |
| Hava durumuna göre alternatif program | A-08 | Yok | Yok |
| Rezervasyonlardan otomatik takvim | Platform içi rezervasyon yok. Karardan .ics var (GRP-13); kanıttan plan öğesi A-07 | Kısmen | **Çakışma:** platform içi rezervasyon ve ödeme ertelendi |
| Seyahat öncesi ve sırasında akıllı hatırlatmalar | Oylama hatırlatma, hava uyarısı, günlük özet var. Kapora ve iptal son tarihi, dönüşte hesaplaşma yok | Kısmen | Yok |

**Sahibe sorulacak üç karar:**
1. Ulaşım önerisi yalnız affiliate yönlendirme olarak eklensin mi, yoksa ertelensin mi?
2. "Fiyat değişikliği" yerine gözlem tabanlı tazelik bildirimi kabul mü?
3. Kanıttan plan öğesi (A-07) masrafa da uygulansın mı? Uygulanırsa PRD'deki "Fiş fotoğrafı (W)" kararı değişir.

### Varsayım
- Yok.

### Öneri
- Üç karar gelene kadar ilgili satırlar Ö4'te bekler.

---

## 9. Mevcut belgelerle çelişki ve tekrar

### Doğrulanmış

| Belge | İlişki |
|---|---|
| docs/42-ai-architecture.md | Çelişki yok. Bu belge ürün tarafını ekliyor; "LLM yalnız yapılandırır ve anlatır" ilkesi korunuyor |
| PAZAR_ARASTIRMASI §7.2 P6 "Hava bozulursa gruba uyarı" | A-08 bunun üstüne oylama ekliyor (genişletme) |
| PAZAR P7 "Linkten ve fotoğraftan plan", "Fiş fotoğrafından masraf" | A-07 Türkçe ve WhatsApp odaklı alt kümesi; masraf yanı PRD Won't ile çakışıyor |
| PAZAR P7 "AI etiketi" | A-09 aynı maddeyi işlem kaydı ve geri alma ile genişletiyor |
| PAZAR P9 "Offline plan ve harita" | A-16 acil kartla genişletiyor |
| PAZAR P6 "Tehlike ve yangın uyarısı (resmî kaynak doğrulanacak)" | A-15 kaynakları adlandırıyor (EFFIS, NASA FIRMS, EMSC, valilik duyuruları); AFAD için izin gerekli |
| PRD §3 Won't: toplu taşıma, fiş fotoğrafı, grup içi sohbet | A-19, A-07 (masraf) ve A-10 bunlarla çakışıyor; Ö4'te |
| CLAUDE.md ertelenenler | Fiyat karşılaştırma (sahibin "fiyat değişikliği" örneği), doğrudan ödeme (önerilmedi), seyahat arkadaşı eşleştirme (önerilmedi), dinamik paket (A-13 paket değildir ama konaklama ve ulaşım birlikte satılırsa paket tur riski **[HUKUK-UZMAN]**) |

### Açık soru
- Yok.

---

## Kaynaklar

Hepsine erişim 18.12.2026.
- Mindtrip tercih profili: https://mindtrip.ai/what-mindtrip-does (Ü)
- TripIt AI etiketi ve kapatma: https://www.tripit.com/web/blog/news-culture/automate-travel-plans-tripit-pro-apple-intelligence (Ü)
- Tricount uygulamasız hesaplaşma: https://apps.apple.com/us/app/tricount-split-settle-bills/id349866256 (Ü)
- Splitwise birden fazla ödeyen: https://apps.apple.com/us/app/splitwise/id458023433 (Ü)
- python-holidays (MIT; bayram ve arife): https://raw.githubusercontent.com/vacanza/holidays/main/holidays/countries/turkey.py (Ü)
- suncalc (BSD-2): https://github.com/mourner/suncalc (Ü)
- EFFIS veri lisansı (CC BY 4.0): https://forest-fire.emergency.copernicus.eu/about-effis/data-license (Ü)
- NASA FIRMS anahtar ve kota: https://firms.modaps.eosdis.nasa.gov/api/map_key (Ü, AÖ)
- EMSC FDSN (CC BY 4.0): https://www.seismicportal.eu/fdsn-wsevent.html (Ü)
- DKMP giriş ücreti düzenlemesi: https://www.tarimorman.gov.tr/DKMP/Haber/430/Milli-Parklara-Yonelik-Duzenlemeler-Resmi-Gazetede-Yayimlanarak-Yururluge-Girdi (Ü)
- Orman giriş yasakları (örnekler): https://www.milligazete.com.tr/2026-il-il-orman-yasagi-tarihleri-ne-hangi-sehirlerde-devam-ediyor-yasak-ne-zaman-kalkiyor (B)
- Open-Meteo Air Quality ve Marine: https://open-meteo.com/en/docs/air-quality-api , https://open-meteo.com/en/docs/marine-weather-api (Ü)
- FlixBus affiliate: https://global.flixbus.com/company/partners/affiliate-partners (Ü); Ferryhopper ortaklık: https://partners.ferryhopper.com (Ü)
