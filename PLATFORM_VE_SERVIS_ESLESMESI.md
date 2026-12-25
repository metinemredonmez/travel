# Platform ve servis eşleşmesi (18.12.2026)

Ürün geliştirme kurallarının 24–29. maddeleri için hazırlanan beş belgeden biridir. Bu belge her özelliğin hangi platformda ne iş gerektirdiğini gösterir:
- backend (API ve veritabanı);
- arka servis (worker);
- AI servisi;
- yönetim paneli;
- web;
- mobil;
- test.

Ayrıca API ile ekran eşleşmesini, arka plan işlerinin panelde görünürlüğünü ve rol–yetki matrisini verir.

**Kaynaklar:**
- [docs/30-prd.md](docs/30-prd.md) §3 (MoSCoW) ve §6.2 (rol matrisi);
- [docs/53-uygulama-plani.md](docs/53-uygulama-plani.md);
- `docs/43-openapi.yaml`, `docs/43-openapi-admin.yaml`;
- `apps/api/src/platform/queues.ts`;
- `apps/api/src/modules/trips/policy.ts`;
- [UYGULAMA_DENETIM_RAPORU.md](UYGULAMA_DENETIM_RAPORU.md).

**Hücre değerleri:**
- **Var:** yazılmış ve testli.
- **Kısmen:** bir parçası eksik.
- **Yok:** iş gerekiyor ama yapılmadı.
- **Sözleşmede:** OpenAPI'de tanımlı, kod yok.
- **—:** bu platformda iş gerekmez (bilinçli karar).

---

## 1. Özellik × platform matrisi (PRD hikâyeleri)

### Doğrulanmış

**Hücrelerin kaynağı:**
- Backend ve arka servis: docs/53 "Bitmiş iş" tablosu ve kod.
- Web: 18.12.2026 denetimi.
- Yönetim ve mobil: kod yok.
- AI: `apps/ai/travel_ai` (`parse`, `narrate`, `summary`).

| Hikâye | M/S/C | Backend | Arka servis | AI | Yönetim | Web | Mobil | Test |
|---|---|---|---|---|---|---|---|---|
| RAD-01…04 Radar formu | M | Var | — | AI-01 ile | Sıralama ve his etiketleri (Var) | Var (25.12.2026) | Yok | API, panel ve web var |
| RAD-05 Sürüş süresi | M | Var | Var (`travel-matrix-prewarm`, `travel-time-invalidate`) | — | Sistem durumu (Yok) | Yok | Yok | API var |
| RAD-06 Hava skoru | M | Var | Var (`weather-prewarm`) | — | Entegrasyon durumu (Yok) | Yok | Yok | API var |
| RAD-07 Sıralı planlar | M | Var | — | — | Sıralama sürümü (Var) | Var (25.12.2026) | Yok | API, panel ve web var |
| RAD-08 "Neden bu sırada?" | M | Var | — | — | — | Var (25.12.2026) | Yok | API ve web var |
| RAD-09 Gevşetme | M | Var | — | — | — | Var (25.12.2026) | Yok | API ve web var |
| RAD-10 Harita | S | Var (konum, menzil alanı; 0091) | — | — | Harita dosyası ve rota sürümü sistem durumunda | Var (25.12.2026) | Yok | — |
| RAD-11 Kayıtlı arama | C | Var (25.12.2026) | Var (`radar-retention`) | — | Raporlar A-20: toplam sayı (Var) | Var (25.12.2026) | Yok | API, panel ve web var |
| RAD-12 Sürpriz yap | C | Var (25.12.2026) | — | — | — | Var (25.12.2026) | Yok | API ve web var |
| RAD-13 Uzun hafta sonu ve bayram takvimi | S | Var (25.12.2026) | `ai-reference` paketinde | Tatil adları (Var) | Tatil takvimi A-24 (Var) | Var (25.12.2026) | Yok | API, AI, panel ve web var |
| WX-02 Doğa uyarıları | S | Var (25.12.2026) | Var (`nature-earthquakes`, `trip-nature-alert`) | — | Doğa uyarıları A-25 (Var) | Var (25.12.2026; grup planında da) | Yok | API, panel ve web var |
| WX-03 Gökyüzü, hava kalitesi, deniz | C | Var (25.12.2026) | — (istek anında, önbellekli) | — | Entegrasyonlar A-16 (Var) | Var (25.12.2026) | Yok | API, panel ve web var |
| PLC-01, 02 Tesis kartı | M | Var | Var (`license-expiry`) | — | Katalog (Sözleşmede) | Var (25.12.2026) | Yok | API ve web var |
| PLC-03 İletişim ve `/r` | M | Var | — | — | Dış bağlantı (Var, 24.12.2026) | Var (25.12.2026) | Yok | API, panel ve web var |
| PLC-04 "Bu bilgi yanlış" | M | Var | Var (`report-alert`, `report-sla-watch`, sonuç bildirimi; 24.12.2026) | — | Bildirim kuyruğu (Var; 24.12.2026) | Var (25.12.2026) | Yok | API, panel ve web var |
| PLC-05 Plan detayı | M | Var | — | AI-02 ile | — | Var (25.12.2026) | Yok | API ve web var |
| PLC-06 Paylaşım linki | S | Var | — | — | — | Var (25.12.2026) | Yok | API ve web var |
| OUT-01 Affiliate (Viator) | S | Yok (hesap bekliyor) | — | — | Affiliate (Sözleşmede) | Yok | Yok | — |
| GRP-01…14 Grup planı | M/S | Var | Var (`poll-close`, `poll-reminder`, `trip-lifecycle`, `trip-place-listing`, `trip-weather-alert`, `trip-purge`) | AI-04 ile | Destek plan görünümü (Sözleşmede) | Var (25.12.2026) | Yok | API ve web var |
| GRP-12 Paylaşım kartı | M | Var (OG çizimi; 18.12.2026 BE-A G-03: oylama durumu, kararda katılım sayısı, davet yanıtında `ogImageUrl`) | — | — | — | Var (25.12.2026) | Yok | API ve web var |
| AI-05 Rezervasyon mesajından taslak | C | Var (25.12.2026; kural tabanlı) | — | — (bilerek: metin modele gitmez) | — (metin saklanmaz) | Var (25.12.2026) | Yok | API ve web var; görüntü ve PDF yok |
| AI-06 Tesis soru-cevabı | C | Var (25.12.2026; kural tabanlı) | — | — (bilerek: metin üretilmez) | Raporlar A-20: Tesis soruları (Var) | Var (25.12.2026) | Yok | API, panel ve web var |
| GRP-16 Rezervasyon durumu ve son günler | S | Var (25.12.2026) | Var (`trip-booking-reminder`) | — | Destek plan kartında durum ve günler | Var (25.12.2026) | Yok | API, panel ve web var |
| GRP-15 Hava bozulunca B planı | S | Var (25.12.2026) | Bildirim (`notify-fanout`) | — | — (plan içi iş; bilerek panel dışı) | Var (25.12.2026) | Yok | API ve web var |
| LED-01…06 Masraf defteri (LED-06: birden fazla ödeyen) | M/S/C | Var (LED-04 bayrak kapalı) | — | — | — | Var (25.12.2026) | Yok | API ve web var |
| LED-07 Uygulamasız üyenin borç bağlantısı | S | Var (25.12.2026) | Saklama adımı | — | Kapatma, sayı, güvenlik olayı | Var (25.12.2026) | — | API, panel ve web var |
| ACC-01 E-posta kodu | M | Var | Var (`email-send`, `email-sweep`) | — | E-posta kutusu (Yok) | Var (25.12.2026); şifreyle giriş de (G-69) | Yok | API, panel (A-15 bayrağı) ve web var |
| ACC-02 Apple ve Google | S | Var (web) | — | — | Entegrasyon (Yok); A-16'da panel girişinin anahtarları (ADM-16) | Var (25.12.2026); anahtar bekliyor | Yok | API, web ve panel girişi var; gerçek anahtarla denenmedi |
| ACC-03 Beta kodu ve bekleme listesi | M | Kısmen (kod var; `POST /v1/waitlist` Sözleşmede) | — | — | Kapalı beta (Sözleşmede); bugün CLI | Kısmen | Yok | API var |
| ACC-04 Misafiri yükseltme | M | Var | — | — | — | Var (25.12.2026) | Yok | API ve web var |
| ACC-05 Hesap silme | M | Var | Var (`account-purge`, `account-deletion-notice`) | — | Destek: silme isteği (Var, 25.12.2026) | Var (25.12.2026) | Yok | API, panel ve web var |
| ACC-06 Aydınlatma ve İYS | M | Var (0058: e-postadan çıkma ucu, ret adrese) | Var (`iys-sync`; worker çıkma bağlantısını ve tek tıkla ret başlıklarını ekler; saklama adımı) | — | İYS durumu ve çıkma kayıtları (Yok) | Var (25.12.2026); yasal metinler taslak | Yok | API ve web var |
| ACC-07 Veri dışa aktarma | S | Var | — | — | — | Var (25.12.2026) | Yok | API ve web var |
| AI-01 Cümleden arama | S | Var | — | Var | AI yönetimi (Var) | Var (25.12.2026) | Yok | API, web, pytest, eval |
| AI-02 Plan anlatımı | S | Var | — | Var | Aynı | Var (25.12.2026) | Yok | Aynı; web örnek yanıtla denendi |
| AI-03 AI kapalı yolu | M | Var | — | — | Bayrak (Sözleşmede) | Var (25.12.2026); hesapta kişisel anahtar | Yok | API ve web var |
| AI-04 Karar özeti | C | Var | Var (`ai-reference`, `ai-ledger-sweep`) | Var | Aynı | Var (25.12.2026); örnek kayıtla denendi | Yok | API, web, pytest |
| NOT-01 Uygulama içi | M | Var | Var (`notify-fanout`) | — | Gönderimler (Yok) | Var (25.12.2026) | Yok | API ve web var |
| NOT-02 E-posta | M | Var | Var (`email-send`, `notification-digest`) | — | E-posta kutusu (Yok) | — | — | API var |
| NOT-03 Push | S | Var (sağlayıcı seçilmedi) | Var (`push-send`) | — | Gönderimler (Yok) | — | Yok | API var |
| ADM-01 Veri girişi | M | Var (24.12.2026) | — | — | Tesisler, tesis ayrıntısı (Var) | — | — | API ve panel var |
| ADM-02 Belge ve dört göz | M | Var (24.12.2026) | Var (`license-expiry`) | — | Doğrulama, Belgeler (Var) | — | — | API ve panel var |
| ADM-03 Medya | M | Var (24.12.2026) | Var (`media-process`, `media-sweep`) | — | Medya (Var) | Var (25.12.2026) | Yok | API, panel ve web var |
| ADM-04 Tazelik panosu ve haftalık özet | M | Var (24.12.2026) | Var (`weekly-freshness-digest`) | — | Tazelik panosu (Var) | — | — | API, iş ve panel var |
| ADM-05 Dış bağlantı ve affiliate | M | Var (24.12.2026) | — (yönlendirme ve tıklama sayımı API'de) | — | Dış bağlantılar; tesiste Dış bağlantılar sekmesi (Var) | — | — | API ve panel var |
| ADM-17 Aday tesisler (G-114) | — (sahip isteği, 24.12.2026) | Var (24.12.2026) | Var (`candidate-import`) | — (bilerek: tekrar ayıklama kuralla yapılır) | Aday tesisler (Var) | — | — | API, iş ve panel var; gerçek veri yüklenmedi |
| ADM-18 Sağlayıcı katmanı ve Viator (G-115, G-24) | — (sahip isteği, 24.12.2026) | Var (24.12.2026) | Var (`provider-request`, `provider-sync`) | — (bilerek: sağlayıcı içeriği yapay zekâya verilmez) | Sağlayıcılar (Var) | — (ürün bağlantısı mevcut dış bağlantı olarak çıkar; fiyat gösterimi yazılmadı) | — | Backend ve panel var; Viator hesabı ve anahtarı sahipte |
| ADM-06…09 Yönetim | M/S | Var (ADM-08 25.12.2026) | ADM-06: `report-alert`, `report-sla-watch`; ADM-08: `account-deletion-notice`; ADM-09: `waitlist-invite` | — (bilerek: destek verisi yapay zekâya verilmez) | Var: bildirim kuyruğu, yöneticiler ve denetim kaydı, destek, bayraklar, ayarlar, sıralama, kapalı beta | — | — | Backend ve panel var |
| PLT-01 Analitik | M | Var (sunucu sayaçları) | Var (`analytics-retention`) | — | Raporlar (Yok; bugün CLI) | Yok (istemci olayları) | Yok | API var |
| PLT-02 İngilizce | C | — | — | — | Yok | Yok | Yok | — |

**Platform dışı iş:** `partition-maintenance` (veritabanı bölüm bakımı) ve outbox rölesi her özelliğe hizmet eder; A-14 sistem durumunda görünmeli.

### Varsayım
- "Test" sütununda "API var", entegrasyon testlerinin o hikâyeyi kapsadığı anlamında. Ekran testi (e2e, 25.12.2026) web'de arama, harita, giriş, grup planı, masraf ve hesaplaşmayı kapsar; panel ve mobilde yok.

### Öneri
- "Yönetim" sütunundaki "Yok" hücreleri ADM-10/11/12 dilimleriyle kapanır ([EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md) A-14, A-15, A-16, A-19, A-20).

### Açık soru
- Yok.

---

## 2. API ↔ ekran eşleşmesi

### Doğrulanmış
- Kullanıcı API'si: 104 işlem, hepsi kodda (son altısı BE-A G-01 ve G-02 ile, 18.12.2026). Web bugün 8'ini kullanıyor:
  - `GET /v1/tags`, `GET /v1/regions`, `GET /v1/places`, `GET /v1/places/{placeId}`;
  - `GET /v1/me`;
  - `POST /v1/auth/otp/request`, `POST /v1/auth/otp/verify`, `POST /v1/auth/logout`.
- Yönetim API'si: 93 işlem; 7'si kodda ve panelde (ADM-S, 19.12.2026), 86'sı bekliyor ([ADMIN_KAPSAMI.md](ADMIN_KAPSAMI.md)).

| Alan | İşlem | Web bugün | Planlanan ekran (EKRAN_VE_DETAY_PLANI) | Bilerek ekran dışı |
|---|---|---|---|---|
| auth | 7 | 3 | U-10, U-11 | `POST /v1/auth/refresh` (mobil oturum, M-05) |
| me | 14 | 1 | U-26, U-27, U-17 (misafir hak talebi) | — |
| data-exports | 1 | 0 | U-27 | — |
| waitlist | 2 | 1 | U-12, U-12a (onay sayfası var, 0056) | — |
| regions, districts, tags | 3 | 3 | U-02, U-06, U-41 | — |
| places | 4 | 2 | U-06, U-07, U-08 | — |
| radar | 5 | 0 | U-02, U-03, U-04 | — |
| share | 1 | 0 | U-05 | — |
| assistant | 2 | 0 | U-02 (parse), U-04 (narrate) | — |
| trips | 56 | 0 | U-13…U-24, U-30 (AI işlem kaydı) | `GET …/calendar.ics` (dosya indirme düğmesi) |
| invites | 2 | 0 | U-16 | — |
| ledger-exports | 1 | 0 | U-23 (indirme) | — |
| notifications | 2 | 0 | U-25 | — |
| devices | 2 | 0 | M-01 | Web'de yok (bilinçli: web push MVP dışı) |
| `/r` | 1 | 0 | U-07 düğmeleri | — |
| `/og` | 2 | 0 | Paylaşım kartı (tarayıcı değil, WhatsApp ve sosyal ağ tarayıcısı okur) | Evet |
| **Toplam** | **104** | **8** | **96 uç ekrana bağlanacak** | Ekran dışı: refresh, iki `/og`, cihaz uçları (yalnız mobil) |

**Envanter kapısı önerisi (`yonetim-paneli` §4):** Bir betik kullanıcı ve yönetim sözleşmelerinden bütün yolları çıkarır. Her yol için web, mobil ya da panel kullanımını ya da "bilerek ekran dışı" işaretini denetler. İşaretsiz ve kullanılmayan uç kapıyı düşürür. **Kuruldu:** panel için `admin-routes`, site için `site-routes` sözleşme testi (25.12.2026); bekleyen ve bilerek site dışı uçlar `apps/api/test/contract/site-operations.json` içinde.

### Varsayım
- Yok.

### Açık soru
- Yok.

---

## 3. Arka plan işleri ↔ panel görünürlüğü

### Doğrulanmış
- `apps/api/src/platform/queues.ts`:
  - **22 kuyruk** var;
  - bunların **17'si zamanlanmış** (Europe/Istanbul);
  - her kuyrukta deneme sayısı, süre sınırı ve eşzamanlılık tanımlı;
  - iş gövdesi yalnız kimlik taşıyor (LOG-02).
- Outbox rölesi ayrı bir döngü.
- **Panelde bugün hiçbiri görünmüyor.** Panel yok; uçları da sözleşmede yok.

| Kuyruk | Zaman | Ne yapar | Panelde görünmesi gereken yer | Panel işlemi |
|---|---|---|---|---|
| `email-send` | Olayla | E-posta gönderir | A-19 e-posta kutusu | Yeniden dene, iptal |
| `email-sweep` | Her dakika | Takılanı yeniden kuyruğa alır, süresi geçeni kapatır | A-14 | Duraklat |
| `notify-fanout` | Olayla | Bildirim dağıtır | A-19 | Yeniden dene |
| `notification-digest` | 19:00 | Günlük özet | A-19 | Şimdi çalıştır |
| `push-send` | Olayla | Push | A-19 | Yeniden dene |
| `iys-sync` | 15 dk | İYS aktarımı | A-19 ve A-16 | Şimdi çalıştır, hata listesi; beş kez geri çevrilen kararı yeniden dene ya da geçersiz say (25.12.2026) |
| `license-expiry` | Saatlik | Süresi biten belgeyle tesisi askıya alır | A-05, A-01 | Sonuç listesi |
| `trip-place-listing` | Olayla | Yayından kalkan tesisi plana bildirir | A-14 | Yeniden dene |
| `weather-prewarm` | 3 saatte bir | Hava önbelleği | A-16 Open-Meteo | Şimdi çalıştır |
| `travel-matrix-prewarm` | Gece 01:10–06:10 | Sürüş süresi ön hesabı | A-16 Valhalla | Şimdi çalıştır |
| `travel-time-invalidate` | Olayla | Konum değişince süreleri siler | A-14 | Yeniden dene |
| `radar-retention` | 03:45 | 30 gün sonra arama kaydını siler | A-14 | Sonuç |
| `poll-close` | Her dakika | Süresi biten oylamayı kapatır | A-14 | Sonuç |
| `poll-reminder` | 5 dk | Oylama hatırlatması | A-19 | Sonuç |
| `trip-lifecycle` | Saatlik | Plan durumunu ilerletir | A-14 | Sonuç |
| `trip-weather-alert` | 08:00 | Hava uyarısı | A-19 | Sonuç |
| `trip-booking-reminder` | 09:05 | Kapora ve ücretsiz iptal hatırlatması | A-14; ileti A-19 | Sonuç |
| `nature-earthquakes` | 30 dakikada bir | Deprem kaydı (EMSC) | A-14, A-16; sonuç A-25 | Sonuç |
| `trip-nature-alert` | 08–21 saatlik | Doğa uyarısı bildirimi | A-14; ileti A-19 | Sonuç |
| `trip-purge` | 03:50 | Süresi geçen planı siler | A-14 | Sonuç |
| `account-purge` | Saatlik | 14 günü dolan hesabı siler | A-14; silinme tarihi A-08 hesap kartında | Sonuç |
| `account-deletion-notice` | Olayla | Destekten silinmesi planlanan hesabın sahibine e-posta | A-14; ileti A-19 | Yeniden dene |
| `analytics-retention` | 03:55 | Analitik saklaması | A-20 | Sonuç |
| `data-retention` | Saatlik :35 | Saklama (41 §15, 0057; 0058 ile 19 adım, süresi geçen çıkma bağlantıları dahil): kısa ömürlü kimlik kayıtları, eski oturumlar, e-posta adresleri, olay kutusu, önbellek; dış tıklama anonimleştirme; süresi dolan bölümler | A-14 (`platform.retention_run`: adım, etkilenen satır, sonuç) | Sonuç, hata listesi |
| `partition-maintenance` | 03:15 | Denetim ve olay tablolarında bölüm açar | A-14 (kritik: eksik bölüm yazmayı durdurur) | Uyarı |
| `ai-reference` | 02:35 | AI referans verisi | A-15 | Şimdi çalıştır |
| `ai-ledger-sweep` | 5 dk | AI bütçe defteri süpürmesi | A-15 | Sonuç |
| Outbox rölesi | Sürekli | Olayları kuyruğa taşır | A-14 gecikme | Uyarı |

### Varsayım
- "Şimdi çalıştır" ve "duraklat" için yeni yönetim uçları gerekir. Her biri denetim kaydına yazılır ve yeniden doğrulama ister (LOG-01, AZ-05).

### Öneri
- ADM-10 (sistem durumu ve işler), ADM-07'den hemen sonra (sahip kararı, 18.12.2026; docs/53 §3). Arka uç 23.12.2026'da, ekranlar 24.12.2026'da bitti.

### Açık soru
- ~~İş geçmişi nerede tutulacak?~~ **Karar verildi (20.12.2026, Karar 10):** veritabanında `job_run` tablosu, 30 gün (denetim ve SLA için). BullMQ kaydı yalnız kısa süreli iç durum.

---

## 4. Rol ve yetki matrisi

### Doğrulanmış (kullanıcı tarafı)

Kaynak: `apps/api/src/modules/trips/policy.ts` `PRD_ROLE_MATRIX` (PRD §6.2 ile birim testinde eşleşiyor).

| İşlem | Organizatör | Ortak organizatör | Üye | Misafir |
|---|---|---|---|---|
| Planı görmek | ✓ | ✓ | ✓ | ✓ |
| Planı düzenlemek (ad, maliyet kalemi, dağıtım) | ✓ | ✓ | — | — |
| Davet yönetimi | ✓ | ✓ | — | — |
| Üye çıkarmak | ✓ | ✓ (organizatörü çıkaramaz) | — | — |
| Rol yönetimi, sahiplik devri, planı silmek | ✓ | — | — | — |
| Kendi RSVP'si ve kısıtları | ✓ | ✓ | ✓ | ✓ |
| Oylama seçeneği eklemek | ✓ | ✓ | Koşullu (ayar açıksa) | Koşullu |
| Oy vermek | ✓ | ✓ | ✓ | ✓ |
| Oylamayı açmak, kapatmak, karar kilitlemek | ✓ | ✓ | — | — |
| Program ve getirilecekler: eklemek, düzenlemek | ✓ | ✓ | ✓ | ✓ |
| Başkasının program öğesini silmek | ✓ | ✓ | — | — |
| Masraf eklemek, kendi masrafını düzenlemek | ✓ | ✓ | ✓ | ✓ |
| Başkasının masrafını düzenlemek, CSV dışa aktarmak | ✓ | ✓ | — | — |
| Rezervasyon durumunu ve son günleri yazmak | ✓ | ✓ | yalnız rezervasyon sorumlusuysa | yalnız rezervasyon sorumlusuysa |
| Her üye için borç bağlantısı açmak | ✓ | ✓ | — | — |
| Kendisi ve kendisine borçlu üye için borç bağlantısı açmak | ✓ | ✓ | ✓ | ✓ |
| IBAN paylaşmak | ✓ | ✓ | ✓ | — |
| Taslak → planlama, iptal, arşiv | ✓ | — | — | — |

**Plan dışı işlemler:**
- Radar, tesis ve paylaşılan plan: herkes.
- Hesap ekranları: yalnız hesap sahibi.
- Misafir oturumu yalnız bağlı olduğu planı görür (GRP-03).

### Öneri (yönetim tarafı: menü, sayfa, veri, işlem)

Roller sözleşmeden (`ops_editor, ops_verifier, moderator, support, admin`). Hücreler öneridir; A-17 ve A-18 satırları ADM-07'de (20.12.2026) uygulandı, diğerleri kendi dilimlerinde kesinleşir. Karar 17 (20.12.2026): sözleşme (`x-admin-roles`) esas; aşağıdaki üç fark sözleşmeye göre düzeltildi.

| Menü ve sayfa | ops_editor | ops_verifier | moderator | support | admin |
|---|---|---|---|---|---|
| Genel bakış (A-01) | Kendi kartları | Kendi kartları | Kendi kartları | Kendi kartları | Hepsi |
| Katalog: liste ve ayrıntı (A-02, A-03) | Görür, revizyon yazar | Görür | Görür | — | Görür |
| Dört göz (A-04) | Kendi revizyonları, geri çeker | Onaylar, reddeder (kendi revizyonu hariç) | — | — | Görür |
| Belge (A-05) | Kanıt ekler | Doğrular | — | — | Görür |
| Medya (A-07) | Yükler | Onaylar | Kaldırır | — | Görür |
| Tazelik (A-09) | Görev alır | Görür | — | — | Görür |
| Bildirim kuyruğu (A-06) | — | Görür | Karar verir, resmî yazı ekler, toplu kaldırır | — | Karar verir, resmî yazı ekler, toplu kaldırır |
| Destek (A-08) | — | — | — | Maskeli görür; misafir kayıtlarını birleştirir, silme isteğini işler (ikisi de yeniden doğrulama) | Maskeli görür; e-posta adresini gerekçe ve yeniden doğrulamayla açar |
| Bayrak, ayar, sıralama, beta (A-10…A-12) | — | — | — | — | Yazar (bayrak, ayar, sıralamayı etkinleştirme, bekleme listesi yeniden doğrulamayla; taslak ve davet kodu onsuz) |
| Dış bağlantı ve affiliate (A-13) | Bağlantı yazar, alan adı ister | Bağlantı yazar; alan adını onaylar, reddeder, iptal eder (iptal yeniden doğrulama) | — | — | Partner yazar; alan adını onaylar, reddeder, iptal eder (iptal yeniden doğrulama); bağlantıyı okur. İsteyen kendi isteğini onaylayamaz |
| Aday tesisler (A-22) | Kural yazar ve çalıştırır; adayı taslağa dönüştürür, reddeder, geri alır | Görür | — | — | Kural yazar ve çalıştırır; adayı görür |
| Tatil takvimi (A-24) | Ekler, düzeltir, iptal eder | Okur | — | — | Ekler, düzeltir, iptal eder |
| Doğa uyarıları (A-25) | Ekler, düzeltir, kaldırır | Okur | — | — | Ekler, düzeltir, kaldırır |
| İşletme önerileri (A-26) | Bilgi ve fotoğrafa karar verir; belgeyi görür | Belgeye karar verir; bilgi ve fotoğrafı görür | — | — | İkisi de |
| İşletmeler (A-26) | — | Başvuruyu görür, telefonla doğrular, karar verir; üyeleri görür | — | — | Doğrulayıcının yaptıkları; üyeyi çıkarır (yeniden doğrulama) |
| Sağlayıcılar (A-23) | Ürün arar, bağlar, kaldırır; fiyata bakar | Ürün arar, bağlar, kaldırır; fiyata bakar | — | — | Ayarı ve anahtarı yazar (yeniden doğrulama), bağlantıyı dener, ürün arar; bağlamaz |
| Sistem, AI, entegrasyon, gönderimler (A-14…A-20) | — | — | — | Gönderim durumunu görür (alıcı maskeli) | Yazar |
| Denetim kaydı (A-17) | Kendi kaydı (`adminListMyAuditLogs`) | Kendi kaydı | Kendi kaydı | Kendi kaydı | Hepsi; sorgu ve ayrıntı görüntüleme de kayda yazılır |
| Yöneticiler (A-18) | — | — | — | — | İster; başka bir admin onaylar ya da reddeder (kendi talebi ve kendisi hedefse karar veremez); devre dışı bırakır (yeniden doğrulama; kendisi, son admin ve admin rolündeki kişi hariç) |

**Menüde uygulanan (ADM-S, 19.12.2026):** menü görünürlüğü bu matristen değil, her menü öğesinin bağlı olduğu sözleşme işleminin `x-admin-roles` değerinden gelir (`apps/admin/lib/nav.ts`, `nav.test.ts`); sunucu her istekte aynı rolü yeniden denetler. Matrisle sözleşme şu üç yerde ayrışıyordu. Karar 17 (20.12.2026) ile sözleşme esas alındı; matris eşitlendi, A-17 için "kendi kaydım" ucu ADM-07'de eklendi (`GET /admin/v1/me/audit-logs`, bütün roller):
- Bildirim kuyruğu (A-06): matriste ops_editor "görür"; sözleşmede (`adminListReports`) yalnız moderator, ops_verifier ve admin.
- Dış bağlantı (A-13): matriste yalnız admin; sözleşmede (`adminListOutboundLinks`) ops_editor ve ops_verifier da okur. ADM-05 ile (24.12.2026) matris sözleşmeye eşitlendi.
- Denetim kaydı (A-17): matriste herkes kendi kaydını görür; sözleşmede (`adminListAuditLogs`) yalnız admin. "Kendi kaydı" için ayrı bir uç gerekir.

**Veri düzeyi:**
- Kişisel veri (e-posta, ad, IBAN) yönetimde varsayılan olarak maskeli.
- Maskeyi açmak ayrı işlem, gerekçe ister ve güvenlik olayı olarak kaydedilir (AZ-03, LOG-01).

### Varsayım
- `admin` rolü veri girişi yapmaz, yalnız okur ve kaldırır (dört göz bütünlüğü). ADM-01'de sözleşmedeki hâliyle uygulandı (24.12.2026): tek başına çalışan sahip için veri giren ve doğrulayan iki ayrı hesap gerekir. Sahibin onayı bekleniyor.

### Açık soru
- Yönetim rolleri birleşebilir mi (ör. hem `ops_editor` hem `moderator`)? Öneri: evet, ama dört gözde aynı kişi hem yazıp hem onaylayamaz.

---

## 5. Platform platform değerlendirme

### Doğrulanmış ve Öneri

| Platform | Bugün | Güçlü yan | Eksik | Sıradaki |
|---|---|---|---|---|
| **Backend (API ve DB)** | Kullanıcı uçlarının 98'i yazılmış (3'ü sözleşmede); SEC-3 P0 kapısında 32 "Geçti", 1 "Doğrulanacak" (INP-02) | Yetki matrisi kodda ve testte; idempotency; denetim kaydı; maskeleme | `DELETE /v1/trips/{tripId}`, `PATCH /v1/me`, `POST /v1/waitlist`; birden fazla ödeyen (A-11); AI işlem kaydı (A-09); yönetim uçlarının hepsi | Codex 3. tur denetimi, sonra ADM-S |
| **Arka servis** | 32 kuyruk, 23 zamanlanmış iş, outbox; iş geçmişi (30 gün), kuyruk durumu, nabız ve panel komutları; panelde A-14 (24.12.2026, ADM-10); dış bağlantıların durumu ve devre kesicileri A-16'da (25.12.2026, ADM-12) | Sonlu deneme, süre sınırı, kimlik dışı veri taşımama | — (AI servisinin nabzı 25.12.2026'da geldi, ADM-11) | — |
| **AI servisi** | Ayrıştırma, anlatım, karar özeti, bütçe defteri, doğrulayıcılar, eval kapısı; yönetim ekranı A-15 (25.12.2026, ADM-11) | LLM yalnız yapılandırıyor ve anlatıyor; AI kapalıyken tam işlev | Gerçek model bağlı değil; kullanıcıya görünür etiketin ekranı (U-30) | Sağlayıcı seçimi ve KVKK görüşü |
| **Yönetim paneli** | ADM-S yapıldı (19.12.2026): ayrı `api-admin` süreci ve `admin-web`; kurumsal SSO + MFA, yeniden doğrulama, A-01 Genel bakış, A-21 Hesabım. ADM-07 yapıldı (20.12.2026): A-18 Yöneticiler ve roller (rol talebi, ikinci admin onayı, devre dışı bırakma), A-17 Denetim kaydı (kendi kaydım dahil); 20 öğeli menünün 8'i yer tutucu sayfa (24.12.2026). ADM-10 yapıldı (24.12.2026): A-14 Sistem durumu, A-19 Gönderimler, A-20 Analitik ve talep haritası, bildirim zili. ADM-01, ADM-02 ve ADM-03 yapıldı (24.12.2026): A-02 Tesisler, A-03 tesis ayrıntısı, A-04 Dört göz kuyruğu, A-05 Belge doğrulama, A-07 Medya. Şifreli giriş (21.12.2026; Karar 30): kullanıcı adı ya da e-posta + şifre, zorunlu doğrulama kodu, şifreyle yeniden doğrulama; hesabı operatör komutu açar. Kayıt ve e-postayla şifre yenileme (ADM-14, 21.12.2026): panelden kayıt rolsüz hesap açar, SSO isteğe bağlı. İçerisi Loopo gibi açık menü ve beyaz içerik (21.12.2026); ADM-15 yapıldı (21.12.2026): panelde telefonla giriş (SMS kodu + doğrulayıcı kodu). ADM-16 yapıldı (21.12.2026): Google, Apple ve SMS anahtarları panelde A-16'dan girilir (maskeli, yalnız admin), A-01'de "Giriş yolları" kartı; panelde Google ve Apple ile giriş (ardından doğrulayıcı kodu), A-21'de bağlı hesaplar; vekil arkasında istemci adresi (G-101) | Sözleşme 124 işlem; 47'si uygulandı, 46'sı panelde kullanılıyor, biri panel dışı (Apple'ın form dönüşü) ([ADMIN_KAPSAMI.md](ADMIN_KAPSAMI.md)) | 77 işlemin ekranı; kurtarma kodu (G-103); firma paneli (G-107: API bitti ve bayrakla kapalı, site ve panel ekranı yok; [docs/58](docs/58-firma-paneli.md)); AI ve entegrasyon ekranları sözleşmede de yok; Google Workspace bağlantısı (G-27) | ADM-01… |
| **Tanıtım sitesi** | Ana sayfa, nasıl çalışır, bölge sayfaları, SEO dosyaları (25.12.2026) | Arama motorlarına açılış panelden | Yasal metinlerin son hâli, SSS | — |
| **Web uygulaması** | 45 sayfa; 131 uç kullanılıyor, 10'u bilerek site dışı (26.12.2026) | Güvenlik başlıkları ve CSP doğru; tasarım sistemi, koyu tema; arama, plan, tesis, paylaşım, grup planı, masraf, giriş, hesap ve bildirimler uçtan uca ; harita, arama motoru dosyaları, uçtan uca ve erişilebilirlik testleri | Yasal metinler; İngilizce (G-68); sokak ayrıntılı harita (K6) | — |
| **Mobil** | Yok | Sunucu tarafı hazır (SES-M, NOT-03, ACC-02 sunucu) | Uygulamanın kendisi | MOB-1…7 |

### Varsayım
- Yok.

### Açık soru
- Yok.

---

## 6. Dış veri kaynakları

### Doğrulanmış

Hepsine erişim 18.12.2026. Kaynaklar ve ayrıntı: [DUNYA_ORNEKLERI_VE_RAKIP_ANALIZI.md](DUNYA_ORNEKLERI_VE_RAKIP_ANALIZI.md) kaynak listesi ve [AKILLI_OZELLIKLER_VE_AI_ONERILERI.md](AKILLI_OZELLIKLER_VE_AI_ONERILERI.md).

| Kaynak | Ne için | Lisans ve erişim | Platform | Durum |
|---|---|---|---|---|
| Open-Meteo Forecast | Hava (RAD-06, WX-01) | Ticari kullanım için ücretli plan (K8) | Arka servis | Kullanılıyor |
| Open-Meteo Air Quality, Marine | Hava kalitesi, deniz (A-21) | Aynı plan | Arka servis | Yok |
| OSM ve yerel Valhalla | Sürüş süresi | ODbL | Arka servis | Kullanılıyor |
| OpenFreeMap | Harita karosu (RAD-10) | Anahtarsız, ticari kullanım serbest, atıf zorunlu, SLA yok; 17.12.2026 koşullarında çevrimdışı indirme sınırı var (**doğrulanacak**) | Web, mobil | Yok |
| Tatil takvimi (kendi tablomuz; panelden) | Bayram ve köprü (A-02) | Kanun metni ve Diyanet takvimi elle girilir; dış servis yok | Backend, AI, yönetim | Var (25.12.2026, A-24) |
| suncalc (BSD-2) | Gün doğumu ve batımı (A-18) | Açık | Backend | Yok |
| EFFIS (CC BY 4.0), NASA FIRMS (anahtar ve kota) | Yangın (A-15) | Açık; atıf. EFFIS nokta sorgusu değer döndürmüyor (25.12.2026 denendi) | Arka servis | Yok; uyarı panelden elle girilir |
| EMSC FDSN (CC BY 4.0) | Deprem (A-15) | Açık; atıf zorunlu | Arka servis | Var (25.12.2026); varsayılan kapalı, `EARTHQUAKE_PROVIDER=emsc` ile açılır |
| AFAD | Deprem ve afet | Ticari gösterim izin ister **[HUKUK-UZMAN]** | — | Kullanılmamalı (izin yoksa) |
| Orman giriş yasakları | A-15 | Valilik duyuruları; API yok, elle girilir | Yönetim | Yok |
| DKMP giriş ücreti | A-15 | Resmî Gazete 19.03.2026; çevrimiçi bilet yok | Yönetim (elle) | Yok |
| EPDK akaryakıt bülteni, KGM ücret tablosu | Yakıt ve otoyol payı (A-13) | API yok; gösterim **[HUKUK-UZMAN]** | — | Ö4 |
| TCDD | Arabasız radar (A-19) | Açık API yok | — | Ö4 |
| FlixBus (Awin, API başvurusu), Ferryhopper (affiliate, API, MCP), Omio | Ulaşım önerisi | **Affiliate yönlendirme**: rezervasyon onların sitesinde. **Platform içi satış**: acentelik **[HUKUK-UZMAN]** | — | Sahip kararı (AKILLI §8) |
| Biletix (Impact affiliate), Ticketmaster Discovery (günde 5.000 istek; TR kapsamı doğrulanmadı) | Etkinlik | Affiliate | — | Ertelendi |

### Açık soru
- Yok.
