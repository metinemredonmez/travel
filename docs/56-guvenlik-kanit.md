# 56 — P0 güvenlik kanıt paketi (SEC-2)

> Tarih: 17.12.2026 (AUT-02 düzeltmesi ve Codex denetimi 2 düzeltmeleriyle aynı gün güncellendi; Codex 2 kanıt açıkları 18.12.2026'da kapatıldı). Kapsam: arka uç (api, worker, ai servisi, veritabanı) ve CI. Admin, web ve mobil henüz yazılmadı.
> Kontrol listesi: red-team kataloğunun 68 P0 kontrolü; tasarım eşlemesi [40-architecture.md](40-architecture.md) §14.1.
> Sonuç dosyası: [56-p0-sonuclar.yaml](56-p0-sonuclar.yaml) (red-team sonuç biçimi). Ham kanıt (istek ve yanıt dökümü, log) repoya konmaz. Kanıt, aşağıda adı geçen test ve onun CI koşusudur.

## Özet

| Durum | Sayı |
|---|---|
| Geçti | 32 |
| Doğrulanacak | 1 |
| Kaldı | 0 |
| Engellendi | 30 |
| Uygulanmaz | 5 |

- **P0 yayın kapısı: ENGELLİ** (`redteam report`, 18.12.2026). Kapıyı açmak için Doğrulanacak, Kaldı ve Engellendi satırı kalmamalı.
- **İlk sürümden fark (AUT-02 düzeltmesi):** AUT-02 Kaldı → Geçti, AUT-05 Engellendi → Geçti; RES-01 artık yalnız barındırmayı bekliyor.
- **Codex denetimi 2'den fark (17.12.2026):** Denetim 15 Geçti satırını düşürdü. Sekiz bulgu (D2-01 – D2-08) düzeltildi ve yeni testle kanıtlandı; ayrıntı aşağıda.
  - Yeni kanıtla Geçti kalanlar: AUT-02, AUT-05, BUS-05, API-04, LOG-02, AI-03.
  - Doğrulanacak (yerelde yazılabilecek kanıt açığı): INP-02, BUS-02, API-02, SES-02, AZ-01, AZ-02, AZ-03.
- **Codex 2 kanıt açıkları kapatıldı (18.12.2026):** altı satır Doğrulanacak → Geçti. Her biri için test önce yazıldı, sonra bir mutasyonla testin hatayı yakaladığı gösterildi. Yeni hata bulunmadı.
  - **AZ-01:** Matris rastgele kimliğe düşmez (katı doldurma; transfer ve birleştirme isteği dahil her alt kaynak gerçek ve bu plana ait). Olumlu kontrol uç başına: okumada spec başarı kodu ve yanıt şeması, sürümlü yazmada bayat sürümle 409 (hiçbir şey yazılmaz). Mutasyon: transfer araması hep 404 dönünce eski BOLA ve IDOR testleri yine geçti, yeni kontrol 4 uçta düştü.
  - **AZ-02:** `actor-context.int`: üretim havuzu ve `withActor` ile aynı sunucu sürecinde A → bağlamsız → B → misafir; uygulama ve SQL hatasıyla geri almada bağlam düşer. Mutasyon: oturum düzeyi `set_config` ile iki test düştü.
  - **AZ-03:** Önbellek envanteri çıkarıldı; her GET ucunda kimliğe bağlı yanıt `no-store`, saklanabilir yanıt yalnız kimliksiz uçta ve A, B, anonim için aynı; idempotency deposu HTTP düzeyinde A/B ayrımı. Mutasyon: kişiye özel uca `max-age` ve aktörsüz idempotency kaydı yakalandı.
  - **API-02:** Rol × alan yazma matrisi (34 hücre; organizatör, ortak organizatör, üye, ikinci üye, misafir): izinli hücre yazar, reddedilen hücre hiçbir satırı değiştirmez, sunucu alanı 422. Bekleyen `PATCH /v1/me` uygulanınca matrise eklenir (testte kilit).
  - **SES-02:** Plan rolü oturuma yazılmaz, her istekte okunur: düşürme, sahiplik devri ve çıkarma aynı oturumda hemen etkili; çıkarılan misafirin oturumu kapanır. Giriş yollarındaki oturum yenilemesi önceki testlerde.
  - **BUS-02:** Aynı transfere beş eşzamanlı "Aldım" ve çelişen işlemler ("Aldım" / "Almadım" / geri alma): tek kazanan, tek olay, bakiye bir kez. Mutasyon: satır kilidi kaldırılınca iki test düştü.
  - **INP-02** Doğrulanacak kalır: veri akışı analizi aracı (CodeQL ya da semgrep) sahip onayı bekliyor.
  - Engellendi (ayrı yüzey ya da ortam): FIL-04 (admin kanıt bağlantısı), DAT-04 (Valkey ağ ve ACL, P-03).
- **Engellenenlerin nedeni:**
  - barındırma (P-03): 18;
  - admin dilimi: 9;
  - web dilimi: 2;
  - gerçek IdP kaydı: 1.
- **Durum kuralı:**
  - **Geçti:** 40 §14.1'deki kabul testi bugün var olan her yüzeyde koşuyor ve CI'da geçiyor. Pilot (AUT-02, BUS-05): eşlenen testlerin geçtiği CI koşusunun kanıt eserinden okunur.
  - **Doğrulanacak:** Kanıt yerelde yazılabilir ama henüz yok ya da kontrolün istediğinin bir kısmını ölçüyor.
  - **Engellendi:** Kabul testinin kendisi barındırma, sağlayıcı ya da henüz yazılmamış bir dilim olmadan koşamıyor. Uygulama katmanında geçen kısım kanıt sütununda yazılı.
  - **Kaldı:** Bugünkü kodda kontrolün istediği davranış yok.
  - **Uygulanmaz:** Gerekçesiyle; koşul değişirse kontrol yeniden açılır.

## Doğrulanmış

- **Değerlendirilen ağaç:** Bu dosyayı son güncelleyen commit (Codex denetimi 2 düzeltmeleri). Bu ağaçta yerelde geçen testler:
  - API birim 279;
  - API entegrasyon 292;
  - veritabanı birim 9 ve entegrasyon 72 (yedek rolü testi yalnız CI'da; yerelde atlandı);
  - CI kapıları birim 14;
  - ai servisi pytest 186;
  - eval kapısı ve CI güvenlik kapıları.
- **Codex denetimi 2'nin bulguları ve düzeltmeleri (17.12.2026; her biri için önce test, sonra düzeltme, sonra mutasyon denetimi):**
  - **D2-01 (AUT-02):** CAPTCHA'lı ek kod tavanı e-posta başına paylaşıldığı için saldırgan kurbanın kurtarma yolunu da tüketebiliyordu. Sahip kararı: e-postada giriş bağlantısı. Her giriş e-postası kodla aynı girişime bağlı tek kullanımlık bir bağlantı taşır (`POST /v1/auth/otp/link`); yanlış kod sayacı bağlantıyı yakmaz, kod ve bağlantı birlikte tüketilir. Tavan e-posta başına 10 dakikada 1'e indi. Test: `identity.int` (bağlantı ve kilitlenme koruması).
  - **D2-02 (BUS-05, AZ-01, API-02):** Plandan çıkarılan üye, dağıtımdan sonra ve taşıyıcıdan önce e-posta, push ve günlük özet alabiliyordu. Teslim anı yetkisi eklendi (`notifications.recipient_active_trips`, migration 0049). Test: `notifications.int`, `notice-scope.unit`.
  - **D2-03 (KEY-02, LOG-02, DAT-04):** Yedek aracı veritabanı parolasını `pg_dump` / `pg_restore` komut satırına koyuyor ve tüm ortamı çocuğa aktarıyordu. Parola 0600 `PGPASSFILE` ile, çocuk ortamı izin listesiyle. Test: `backup-secrets.unit`.
  - **D2-04 (API-04, AZ-01, AZ-03):** SSE anlatımı teslim anında plan görünürlüğünü denetlemiyordu ve takılan bir kapıda akış kapanmıyordu. Teslim kapısı (oturum + plan görünürlüğü, tekrar oynatmada da) ve 20 sn kesin kapanış eklendi. Test: `narration.unit`, `group-radar.int`.
  - **D2-05 (AUT-05, TOK-02):** hCaptcha'da tek site anahtarı akışları ayıramıyordu. Akış başına iki site anahtarı zorunlu ve farklı; eski değişken reddedilir. Test: `captcha.int` (çapraz akış token'ı reddi; iki api örneği aynı token), `startup-rejection.unit`.
  - **D2-06 (KEY-02, OPS-04, DAT-04):** CI'da taban commit boş ya da depoda yoksa sır ve migration kapıları sessizce kısalıyordu. Artık tam geçmiş taranır; değer biçim denetiminden geçmeden git'e gitmez. Test: `gates.unit`.
  - **D2-07 (INP-02, OPS-04):** SAST bastırmalarında inceleyen ve bitiş yoktu. Bastırma kaydı zorunlu (`sast-exceptions.json`). INP-02 yine de Doğrulanacak: veri akışı analizi yok.
  - **D2-08 (TOK-02, AI-03, ARC-04):** AI servisinin tekrar önbelleği süreç içiydi; çok süreçte ya da yeniden başlatmada aynı token yeniden kabul edilebilirdi. Tek süreç zorunlu; yeniden başlatma öncesi imzalanmış token 503. Test: `test_service_auth.py`, `test_app.py`, `test_config.py`.
  - **CI kanıt pilotu:** `evidence` kapısı AUT-02 ve BUS-05'e eşlenen testlerin koşuda geçtiğini JUnit çıktısından doğrular ve kanıtı CI eseri olarak saklar ([40](40-architecture.md) §17.1).
- **SEC-2 sırasında bulunan ve kapatılan açıklar:**
  - **KEY-01 (kod düzeltmesi):** Staging ve prod, TLS'siz veritabanı ya da Valkey adresiyle başlayabiliyordu. Artık veritabanı adresinde tek bir `sslmode=verify-full`, Valkey'de `rediss://` zorunlu; hata mesajı adresi yazmaz (`startup-rejection.unit`). Testteki örnek parolalı adresleri depodaki sır taraması kapısı yakaladı; değer çalışma anında kuruluyor.
  - **INP-01 ve INP-04 (test eksiği):** Spec tabanlı bozuk gövde, aşırı büyük gövde ve aşırı derin gövde testi yoktu. Matrise eklendi; kod değişmeden geçti.
  - **BUS-05 (test eksiği):** Olay üretildikten sonra ve teslimden önce plandan çıkarılan üye durumu test edilmiyordu. Test bu sırayla yeniden yazıldı; geçti.
  - **NET-03 (test eksiği):** İstemcinin yazdığı `X-Forwarded-For`, `Forwarded` ve `X-Real-IP` başlıklarının kota anahtarını değiştirmediği test edilmiyordu. Test eklendi; geçti (`trust proxy` kapalı).
- **SEC-2'de bulunan ve aynı gün kapatılan bulgu, AUT-02:**
  - **Saldırı:** Saldırgan kurbanın adresi için saatte 5 giriş kodu ister. Kodlar kurbana gider. Doğrulama girişim kimliği ister ve bu kimlik saldırgandadır; kurban gelen kodları kullanamaz.
  - **Etki (düzeltmeden önce):** E-posta başına saatlik kota (5) dolar. CAPTCHA sağlayıcısı olmadığı için `captchaToken` sınırı aşamazdı. Kurbanın kendi kod isteği bir saate kadar 429 `captcha-required` alırdı. Bir IP saatte 20 istekle 4 kişiyi kilitleyebilirdi.
  - **Karar (sahip, 17.12.2026):** Öneri (a), CAPTCHA sağlayıcısı.
  - **Düzeltme:** Sağlayıcıdan bağımsız sunucu doğrulaması (`apps/api/src/platform/captcha.ts`; Turnstile ya da hCaptcha, `CAPTCHA_PROVIDER`).
    - Eşik aşılınca geçerli `captchaToken` isteği geçirir. Geçen istekler ayrıca tavanla sayılır: e-posta başına 10 dakikada 1 (D2-01 ile saatte 10'dan indi), IP başına saatte 60 ek kod (Varsayım). CAPTCHA çözen biri de bir posta kutusunu dolduramaz.
    - IP boyutundaki aşım kapıda ertelenir. Token kimlik, CSRF ve gövde doğrulandıktan sonra değerlendirilir; reddedilecek bir istek token harcamaz. Aynı istekte iki boyut aşılırsa token bir kez sorulur.
    - Tek kullanım (AUT-05): token, sağlayıcıya sorulmadan önce anahtarlı parmak iziyle Valkey'de `SET NX` ile tüketilir. Doğru ya da yanlış, ikinci değerlendirme yoktur; paralel iki istekte biri geçer. Depo ya da sağlayıcı yoksa 503 (fail-closed).
    - Akış bağı: Turnstile'da `action` (`otp_request`, `trip_join`) ve `hostname` (WEB_ORIGINS ve APP_PUBLIC_ORIGIN host'ları) denetlenir. hCaptcha `hostname` alanının kimlik doğrulamada kullanılmamasını söyler; bağ akış başına ayrı `sitekey` ile kurulur (D2-05).
    - Sağlayıcıya yalnız sır, token ve (hCaptcha) site anahtarı gider. İstemci IP'si gönderilmez.
    - Uydurma token'larla sağlayıcıya istek attırılamaz: IP başına 10 dakikada 60 doğrulama (RES-01, Varsayım).
    - Aynı mekanizma plana katılma ucuna da bağlandı (GRP-03 AC5: IP + plan aşımı; ortak NAT'taki meşru katılımcı). Token idempotency parmak izine girmez.
    - staging ve prod sağlayıcısız, yerel taklitle, sağlayıcının herkese açık test sırrıyla ya da örnek sırla başlamaz (`startup-rejection.unit`).
  - **Kanıt:** `captcha.int` (D2-05 ile 8 test), `trip-join.int`, `captcha.unit`, `startup-rejection.unit`. Kapı kaydı silinince ortak NAT testi, `SET NX` kaldırılınca AUT-05 testi düşüyor (mutasyon denetimi, 17.12.2026).
- **SEC-1'den gelen düzeltilmiş bulgu:** Herkese açık `test-only-` örnek sırları staging ve prod'da kabul ediliyordu ([40](40-architecture.md) §17.1).

## Kontrol tablosu

Test adları kısaltıldı. Tam yol ve adlar [56-p0-sonuclar.yaml](56-p0-sonuclar.yaml) içinde.

| Kontrol | Durum | Kanıt | Bekleyen ve not |
|---|---|---|---|
| ARC-01 | Engellendi | `egress-inventory.unit.test.ts` (ağ çağrısı envanteri (dosya ve adet)) | **P-03 barındırma.** Kod düzeyinde ağ çağrısı envanteri testli. Kabul testi (dağıtım sonrası envanter ile çalışan imaj listesi farkı) barındırmayı bekliyor. |
| ARC-02 | Geçti | `security-matrix.int.test.ts` (BOLA, çapraz plan IDOR, BFLA); `security-matrix.int.test.ts` (INP-01 bozuk gövdeler (bilinmeyen alan 422)); `identity.int.test.ts` (gövde spec şemasıyla doğrulanır); `trips.int.test.ts` (okuma: yalnız üyeler) | Aktör, üyelik ve rol oturumdan türetilir; gövdedeki rol ya da üye alanı kapalı şemada 422. |
| ARC-04 | Engellendi | `migrations.int.test.ts` (katalog rol sınırı; app_api temel tabloyu okuyamaz); `backup.int.test.ts` (yetki özeti); `test_service_auth.py`; `ai-service.int.test.ts`; `egress-inventory.unit.test.ts` (ai ve routing veritabanına bağlanmaz) | **P-03 barındırma.** Veritabanı rolleri ve servis JWT testli. Redis ACL kullanıcısı, kova politikası ve VM kabuk erişimi barındırmayla. |
| ARC-05 | Engellendi | `weather-breaker.int.test.ts`; `routing.int.test.ts` (Valhalla yokken yaklaşık süre); `assistant.int.test.ts` (AI servisi yok: 503 unavailable); `rate-limit.int.test.ts` (sayaç deposu yoksa); `worker.int.test.ts` (röle: kuyruk yoksa olay kaybolmaz) | **P-03 barındırma.** Uygulama düzeyinde arıza davranışı testli. Alarm, kurtarma süresi, Postgres ve KMS arıza tatbikatı barındırmayla. |
| INP-01 | Geçti | `security-matrix.int.test.ts` (INP-01: bilinmeyen alan, tür değişimi, eksik zorunlu alan her gövdeli uçta 422); `identity.int.test.ts` (bilinmeyen alan 422, JSON dışı 415); `radar.int.test.ts` (girdi doğrulaması 422); `catalog.int.test.ts` (liste sorgusu doğrulaması); `routes.unit.test.ts` (spec operasyonları = uygulanan + bekleyen) | Spec tabanlı bozulma (fuzz) SEC-1 matrisinde. |
| INP-02 | Doğrulanacak | CI security işi (tools/ci-gates) (sast (ham SQL birleştirme, kabuk, kod çalıştırma)); `catalog.int.test.ts` (sort kapalı liste, 422); `expenses.int.test.ts` (bilinmeyen sort 422); CI security işi (tools/ci-gates) (sast bastırma kaydı: kural, dosya, adet, inceleyen, bitiş (D2-07)) | D2-07: satır tabanlı kurallar ve bastırma kaydı var; sorgu ve komut yapısının veriyle değişmediğini izleyen veri akışı analizi (CodeQL ya da semgrep) yok. Araç sahip onayı bekliyor. |
| INP-03 | Geçti | `calendar.unit.test.ts` (metin kaçışı; özellik enjeksiyonu yok (INP-03)); `ledger-csv.unit.test.ts` (formülle başlayan metin etkisiz); `og.unit.test.ts` (metin olarak çizim); `worker.unit.test.ts` (giriş kodu şablonu) | — |
| INP-04 | Geçti | `security-matrix.int.test.ts` (INP-04: 64 KiB üstü 413; 5000 düzey iç içe gövde ve bozuk JSON 4xx, yığın izi yok); CI security işi (tools/ci-gates) (sast (pickle, yaml.load)) | XML ayrıştırıcı yok. Gövde sınırı src/bootstrap.ts. |
| BUS-01 | Engellendi | `trips.int.test.ts` (durum geçişi: kural tablosu, eşzamanlı istekte tek kazanan); `trip-policy.unit.test.ts` (her rol × kaynak × hedef); `migrations.int.test.ts` (dört göz kısıtı) | **admin dilimi.** Plan durum makinesi testli. Kabul testi aynı kişinin onayını (dört göz) API ucunda ister; onay uçları admin diliminde. |
| BUS-02 | Geçti | `trips.int.test.ts` (eşzamanlı istekte tek kazanan); `decisions.int.test.ts` (eşzamanlı kilitte tek kazanan); `checklist.int.test.ts` (eşzamanlı üstlenmede 409); `idempotency.int.test.ts` (ilk istek sürerken ikinci istek 409); `transfers.int.test.ts`; `transfers.int.test.ts` (BUS-02 eşzamanlı onay: beş "Aldım" (ayrı anahtarlar) tek onay, tek olay, borç bir kez düşer); `transfers.int.test.ts` (BUS-02 çelişen işlemler aynı anda ("Aldım" / "Almadım" / geri alma): biri kazanır, son durum ve olay kazananınki) | Codex 2 açığı kapandı: eşzamanlı onay ve çelişen işlemler ayrı idempotency anahtarlarıyla aynı anda; tek kazanan (diğerleri 409), tek olay, sürüm bir kez artar, net bakiye onaylananların toplamı. Mutasyon: transfer satır kilidi (FOR UPDATE) kaldırılınca iki test düşüyor. |
| BUS-04 | Engellendi | `member-merge.int.test.ts`; `expenses.int.test.ts` (başka planın üyesi bölüşümde reddedilir (AZ-04)) | **admin dilimi.** Kabul testi admin toplu kaldırma ucunda. |
| BUS-05 | Geçti | `notifications.int.test.ts` (olay üretildikten sonra, teslimden önce çıkarılan üye alıcı olmaz; tekrar teslim ikinci bildirim üretmez); `worker.int.test.ts` (e-posta bir kez gider); `notifications.int.test.ts` (D2-02: dağıtımdan sonra, teslimden önce çıkarılan üyeye e-posta ve push gitmez; özet yalnız etkin planları taşır); `notice-scope.unit.test.ts` (teslim anı süzgeci; bilinmeyen şablon gönderilmez); CI kanıt eseri: evidence-SHA (eşleme tools/ci-gates/evidence-map.json) | D2-02 düzeltildi (teslim anı yetkisi: e-posta, push, günlük özet). Mutasyon: e-posta kapsamı ya da push üyelik koşulu kaldırılınca test düşüyor. CI kanıt pilotu. |
| WEB-01 | Engellendi | `trips.int.test.ts` (girdi: düz metin kuralları); CI security işi (tools/ci-gates) (sast (innerHTML)); `og.unit.test.ts` | **web dilimi.** API düz metin saklar ve döner. Render testleri ve CSP raporları web diliminde. |
| WEB-03 | Geçti | `security-matrix.int.test.ts` (57 uç × 5 CSRF biçimi 403, her ret için olay, yan etki yok); `security-matrix.int.test.ts` (kimlik uçları yabancı Origin 403); `identity.int.test.ts` (Origin, Fetch Metadata); `trip-join.int.test.ts` (misafir CSRF) | — |
| API-01 | Engellendi | `routes.unit.test.ts` (rota ↔ spec tam eşitlik; admin ya da belge rotası yüklenmez; her ucun hız sınıfı var) | **P-03 barındırma.** CI kapsama raporu var. Prod duman testi barındırmayla. |
| API-02 | Geçti | `payouts.int.test.ts` (IBAN yalnız borçluya); `polls.int.test.ts` (anonim oylama: eşleşme hiçbir yanıtta yok); `plan-shares.int.test.ts`; Entegrasyon testlerinde yanıtlar spec şemasıyla doğrulanır (support/openapi.ts); `security-matrix.int.test.ts` (API-02 rol × alan yazma matrisi: 34 hücre (rol, görünen ad, harcama, plan alanları; sunucu alanları 422); her hücrede durum kodu ve satır değişimi birlikte) | Codex 2 açığı kapandı: organizatör, ortak organizatör, üye, ikinci üye ve misafir; izinli hücre yazar, reddedilen hücre hiçbir satırı değiştirmez, şemada olmayan sunucu alanı en yetkili rolde bile 422. Bekleyen uç PATCH /v1/me uygulanınca matrise eklenir (testte kilit). Mutasyon: görünen adın yalnız kişinin kendisince değiştirilmesi kuralı kaldırılınca 4 hücre düşüyor. |
| API-04 | Geçti | `security-matrix.int.test.ts` (CSRF matrisi (narrate dahil)); `assistant-narrate.int.test.ts` (başkasının planı 404); `narration.unit.test.ts` (oturum biterse session_revoked); `narration.unit.test.ts` (teslim kapısı (D2-04): görünürlük ya da oturum kaybında yalnız hata, tekrar oynatmada da); `narration.unit.test.ts` (kesin kapanış 20 sn; AI 18 sn'de kesilir); `group-radar.int.test.ts` (çıkarılan üye için plan görünmez) | D2-04 düzeltildi. WebSocket yok; tek akış ucu SSE narrate. Mutasyon: görünürlük kapısı ya da kesin kapanış kaldırılınca testler düşüyor. |
| FIL-01 | Engellendi | — | **admin dilimi.** Dosya yükleme yalnız admin panelinde; henüz yok. |
| FIL-02 | Engellendi | `og.unit.test.ts` (çizim alt süreci (FIL-02): ağ, dosya yazma, alt süreç kapalı) | **admin dilimi.** OG çizim alt süreci testli. Sıkıştırma bombası testi görsel yüklemeyle (admin). |
| FIL-04 | Engellendi | `exports.int.test.ts` (geçerlilik 15 dakika; isteyen organizatörlükten düşerse dosya yok); `data-export.int.test.ts` (tek seferlik indirme; oturum kapanınca bağlantı geçersiz) | **admin dilimi.** Codex 2: yönetici kanıt görüntüsü bağlantısı yüzeyi henüz yok; admin diliminde yeniden açılır. Var olan export bağlantıları testli. |
| AUT-01 | Engellendi | — | **admin dilimi.** Admin girişi (IdP OIDC + MFA) admin diliminde. |
| AUT-02 | Geçti | `captcha.int.test.ts` (başkası kotayı doldursa da kurban geçerli CAPTCHA ile kod alır; CAPTCHA'sız 429; tavan aşılınca 429); `captcha.int.test.ts` (ortak NAT: IP sınırında token CSRF ve gövde doğrulandıktan sonra değerlendirilir); `trip-join.int.test.ts` (aşımda captcha-required; geçerli CAPTCHA geçirir); `identity.int.test.ts` (5 yanlış denemede kod yanar; e-posta başına saatte 5 kod, 6. istek 429 captcha-required); `startup-rejection.unit.test.ts` (staging ve prod CAPTCHA sağlayıcısız başlamaz); `identity.int.test.ts` (kilitlenme koruması (D2-01): başkası kodu kilitlese ve kotayı doldursa da sahibi e-postadaki bağlantıyla girer); `identity.int.test.ts` (giriş bağlantısı: tek kullanım, kodla ortak tüketim, süre, amaç kısıtı); CI kanıt eseri: evidence-SHA (eşleme tools/ci-gates/evidence-map.json) | D2-01 düzeltildi (sahip kararı: e-postada giriş bağlantısı); CAPTCHA'lı ek kod tavanı e-posta başına 10 dakikada 1. Mutasyon: bağlantıya kilit uygulanınca ya da tek kullanım kaldırılınca test düşüyor. CI kanıt pilotu. |
| AUT-03 | Geçti | `trip-invites.int.test.ts` (tek seferlik token, yalnız hash; tek tip 404); `oidc.int.test.ts` (girişim tek kullanımlık); `member-merge.int.test.ts`; `data-export.int.test.ts` (tek seferlik indirme) | — |
| AUT-04 | Engellendi | — | **admin dilimi.** MFA ve kurtarma IdP'de; admin diliminde. |
| AUT-05 | Geçti | `captcha.int.test.ts` (token bir kez değerlendirilir; yanlış token da tüketilir; paralel iki istekte yalnız biri geçer; olayda token yok); `captcha.unit.test.ts` (depo arızası unavailable, kayıt varsa replay; sağlayıcıya gidilmez); `captcha.int.test.ts` (Turnstile: hostname ya da action eşleşmezse geçmez; sağlayıcı arızası 503); `trip-join.int.test.ts` (geçerli CAPTCHA geçirir; token bir kez değerlendirilir, idempotency parmak izine girmez); `captcha.int.test.ts` (hCaptcha akış bağı (D2-05): katılım widget'ının token'ı giriş kodunda reddedilir); `captcha.int.test.ts` (iki api örneği aynı token: yalnız biri geçer, sağlayıcıya bir kez gider); `startup-rejection.unit.test.ts` (hCaptcha iki ayrı ve farklı site anahtarı ister) | D2-05 düzeltildi (akış başına site anahtarı). Paylaşılan Valkey ile iki api örneği yerelde ölçüldü; Valkey yük devri (failover) davranışı barındırmayla (P-03) denenir. |
| SES-01 | Engellendi | `identity.int.test.ts` (__Host- çerezleri); `security-matrix.int.test.ts` (çerez ve Bearer birlikte 400); `mobile-sessions.int.test.ts` (mobil Bearer, çerez yok) | **web dilimi.** Taşıma sözleşmesi testli. Tarayıcı testi web diliminde. |
| SES-02 | Geçti | `identity.int.test.ts` (girişte oturum yenilenir); `guest-upgrade.int.test.ts` (oturum yenilenir); `mobile-sessions.int.test.ts` (yeni giriş önceki aileyi kapatır); `security-matrix.int.test.ts` (SES-02 yetki değişimi: düşürülen plan rolü aynı oturumda hemen geçersiz; devirde eski organizatör yetkisini, çıkarılan üye erişimini, çıkarılan misafir oturumunu kaybeder) | Giriş (kod, bağlantı, OIDC aynı giriş kanalından), misafir yükseltme ve mobil girişte oturum yenilenir; önceki oturum rotated. Plan rolü oturuma yazılmaz, her istekte veritabanından okunur: yükseltme ve düşürme aynı oturumda hemen etkili, düşürülen yetki sürmez, rol değişimi oturumu değiştirmez. Mutasyon: plandan çıkarılan misafirin oturumu kapatılmayınca test düşüyor. |
| SES-04 | Geçti | `security-matrix.int.test.ts` (çıkış yapılan oturum 18 okuma ucunda 401); `mobile-sessions.int.test.ts` (çıkış ve iptal); `trip-members.int.test.ts` (misafir oturumu anında kapanır); `narration.unit.test.ts` (session_revoked) | — |
| SES-05 | Engellendi | `mobile-sessions.int.test.ts` (yenileme: tekrar kullanımda aile kapanır, olay yazılır); `migrations.int.test.ts` (mobil oturum) | **P-03 barındırma.** Tekrar kullanım testi geçti. Alarm yönlendirmesi barındırmayla. |
| AZ-01 | Geçti | `security-matrix.int.test.ts` (BOLA 49 uç, BFLA 13 uç); `trips.int.test.ts`; `trip-policy.unit.test.ts`; `security-matrix.int.test.ts` (AZ-01 olumlu kontrol: meşru taraf her plan kapsamlı uçta beklenen yanıtı alır (okuma: spec başarı kodu ve yanıt şeması; sürümlü yazma: bayat sürümle 409); alt kaynak kimlikleri bu plana ait); `security-matrix.int.test.ts` (çapraz plan IDOR: transfer ve birleştirme isteği dahil 404); `notifications.int.test.ts` (D2-02 teslim anı yetkisi); `narration.unit.test.ts` (D2-04 teslim kapısı) | Codex 2 açığı kapandı: matris rastgele kimliğe düşmez (katı doldurma, kimliğin plana ait olduğu veritabanından doğrulanır). Takvim taslak planda üyeye 409 durum kapısı, dışarıdakine 404. Mutasyon: transfer araması plan dışına kaydırılınca (hep 404) eski BOLA ve IDOR testleri geçti, yeni olumlu kontrol 4 uçta düştü; yanıta şemada olmayan alan eklenince düştü. |
| AZ-02 | Geçti | `migrations.int.test.ts` (app_api yalnız yayın görünümünü okur; RLS: bağlamsız sorgu boş); `backup.int.test.ts` (yetki özeti); `actor-context.int.test.ts` (AZ-02 tek bağlantı: A → bağlamsız → B → misafir → bağlamsız; her aktör yalnız kendi kapsamını görür); `actor-context.int.test.ts` (AZ-02 geri alma: uygulama ve SQL hatasında bağlam düşer) | Codex 2 açığı kapandı: üretim havuzu (createDatabase) ve withActor ile, bütün işlemler aynı sunucu sürecinde (pg_backend_pid) ölçüldü. Mutasyon: bağlam oturum düzeyine çevrilince (set_config ..., false) iki test düşüyor. |
| AZ-03 | Geçti | `payouts.int.test.ts`; `polls.int.test.ts` (anonim oylama); `exports.int.test.ts` (üretim ve indirme ayrı yetki); `rate-limit.int.test.ts` (anahtarda ham IP yok); `security-matrix.int.test.ts` (AZ-03 önbellek A/B: kimliğe bağlı her okuma no-store; saklanabilir yanıt yalnız kimliksiz uçta ve A, B, anonim için aynı); `security-matrix.int.test.ts` (AZ-03 idempotency A/B: aynı anahtar ve gövdeyle farklı kişi saklı yanıtı almaz); `narration.unit.test.ts` (D2-04 akışta teslim kontrolü) | Codex 2 açığı kapandı. Önbellek envanteri: HTTP (katalog, ETag), Valkey (hava, yol süresi, AI özet, paylaşım kartı, anlatım tekrarı), idempotency deposu, OIDC anahtarları. Kişiye bağlı içerik tutanlar (idempotency, anlatım) aktör anahtarlı; AI özet yetkiden sonra okunur; diğerleri kimlikten bağımsız. Mutasyon: kişiye özel uca max-age verilince ve idempotency kaydı aktörden ayrılınca testler düşüyor. |
| AZ-04 | Geçti | `security-matrix.int.test.ts` (çapraz plan IDOR 15 uç; başka kullanıcının noktası ve cihazı 404); `trip-invites.int.test.ts` (tek tip 404); `notifications.int.test.ts` (kutu) | — |
| AZ-05 | Engellendi | `trip-members.int.test.ts` | **admin dilimi.** Plan rolleri testli; platform admin rol yaşam döngüsü admin diliminde. |
| TOK-01 | Geçti | `mobile-tokens.unit.test.ts` (TOK-01 negatif matris); `oidc.unit.test.ts` (ID token doğrulaması); `oidc.int.test.ts` (TOK-01 uçtan uca); `test_service_auth.py` | — |
| TOK-02 | Geçti | `ai-service.int.test.ts` (eksik ya da aynı anahtarla ai başlamaz); `oidc.unit.test.ts` (JWKS önbellek ve yenileme); `test_service_auth.py` | — |
| TOK-03 | Engellendi | `oidc.int.test.ts` (state, girişim çerezi, kod tekrarı, eşzamanlı callback); `oidc.unit.test.ts` (PKCE S256, sabit yönlendirme) | **IdP kaydı.** Yerel taklit IdP ile testli. Kabul testi gerçek IdP test kaydını (Google, Apple istemcisi) ister. |
| TOK-04 | Uygulanmaz | — | Mimaride SAML yok: kullanıcı girişi e-posta kodu ve OIDC, admin SSO OIDC (40 §14.1). IdP SAML gerektirirse yeniden açılır. |
| TOK-05 | Engellendi | — | **admin dilimi.** Admin federasyon yaşam döngüsü admin diliminde. |
| KEY-01 | Geçti | `startup-rejection.unit.test.ts` (sekiz sır eksik, kısa, test değeri ya da örnek önekliyken başlamaz); `startup-rejection.unit.test.ts` (TLS'siz ya da doğrulamasız veritabanı ve Valkey bağlantısıyla başlamaz); `test_config.py`; `ai-service.int.test.ts` | TLS koşulu SEC-2 ile eklendi. |
| KEY-02 | Engellendi | CI security işi (tools/ci-gates) (secrets (ağaç ve itilen aralık)) | **P-03 barındırma.** Sır yöneticisi ve erişim politikası dökümü barındırmayla. |
| KEY-03 | Engellendi | `worker.unit.test.ts` (zarf şifreleme: sürüm değişirse açılmaz); `mobile-tokens.unit.test.ts`; `backup.int.test.ts` | **P-03 barındırma.** Sürümlü anahtarlar testli. Rotasyon tatbikatı ve KMS barındırmayla. |
| NET-01 | Engellendi | `startup-rejection.unit.test.ts` (TLS'siz bağlantıyla başlamaz) | **P-03 barındırma.** Kenar TLS taraması ve iç sertifika testi barındırmayla. |
| NET-02 | Engellendi | — | **P-03 barındırma.** İki yönden erişim testi barındırmayla. |
| NET-03 | Engellendi | `rate-limit.int.test.ts` (NET-03: sahte X-Forwarded-For, Forwarded, X-Real-IP kota anahtarını değiştirmez) | **P-03 barındırma.** Güvenilir vekil yokken testli (SEC-2). Yük dengeleyici ve CDN zinciri kurulunca yeniden denenir. |
| NET-04 | Engellendi | `egress-inventory.unit.test.ts`; `security-matrix.int.test.ts` (loopback dışına çıkış yok) | **P-03 barındırma.** Güvenlik grupları, egress allowlist ve metadata erişimi barındırmayla. |
| OPS-01 | Geçti | `startup-rejection.unit.test.ts`; `routes.unit.test.ts` (belge rotası yüklenmez); `observability.int.test.ts` (metrikler yalnız iç portta); `rate-limit.int.test.ts` (RATE_LIMIT_OVERRIDES prod'da durdurur) | — |
| OPS-02 | Engellendi | — | **P-03 barındırma.** Host ve yönetim erişimi barındırmayla. |
| OPS-03 | Engellendi | — | **P-03 barındırma.** Kap yetki ve kaynak sınırı barındırmayla. |
| OPS-04 | Engellendi | CI security işi (tools/ci-gates) (deps, licenses, sbom; eylemler SHA ile); `valhalla.sh` (verify (OSM sağlaması)) | **P-03 barındırma.** İmaj imzası ve provenance barındırmayla. |
| DAT-02 | Geçti | `data-export.int.test.ts` (24 saat, tek seferlik indirme, oturum kapanınca geçersiz); `exports.int.test.ts` (15 dakika, yetki kaybında dosya yok) | Dışa aktarım dosyası nesne deposuna yazılmaz, indirmede üretilir. Kova kullanılırsa yeniden açılır. |
| DAT-04 | Engellendi | `migrations.int.test.ts` (rol sınırları); `backup.int.test.ts` (yetki özeti); CI security işi (tools/ci-gates) (migrations (migration içinde GRANT yok)) | **P-03 barındırma.** Codex 2: katalog aynı kontrolde Valkey ağ ve servis ACL kanıtı istiyor; barındırmayla (P-03). Veritabanı rol envanteri gerçek PostgreSQL'de testli. |
| LOG-01 | Geçti | `platform.int.test.ts` (güvenlik olayı maskeli ayrıntıyla); `worker.unit.test.ts` (olay kaydı kapalı şema); `observability.int.test.ts`; `test_tracing.py` | — |
| LOG-02 | Geçti | `security-matrix.int.test.ts` (loglarda token, CSRF değeri ya da e-posta yok); `redaction.unit.test.ts`; `error-log.unit.test.ts`; `trip-join.int.test.ts` (kayıtlarda token yok); `backup-secrets.unit.test.ts` (parola argümanda, çocuk ortamında ve hata metninde yok (D2-03)) | D2-03 düzeltildi (yedek aracı PGPASSFILE, izinli çocuk ortamı). Mutasyon: parola adresten ayrılmazsa ya da ortam aktarılırsa test düşüyor. |
| EXT-01 | Geçti | `outbound.unit.test.ts` (hedef politikası); `outbound.int.test.ts`; `migrations.int.test.ts` (dış bağlantı kısıtları); `egress-inventory.unit.test.ts` | — |
| EXT-02 | Engellendi | `egress-inventory.unit.test.ts` (her fetch redirect: error ve zaman aşımıyla) | **P-03 barındırma.** Egress vekili ve engel testi barındırmayla. |
| EXT-04 | Uygulanmaz | `routes.unit.test.ts` (rota ↔ spec tam eşitlik) | Gelen webhook yok: rota tablosu spec ile eşit ve spec'te webhook ucu yok. E-posta sağlayıcısının bounce/şikâyet webhook'u eklenirse yeniden açılır. |
| EXT-05 | Engellendi | `platform.unit.test.ts` (dosyaya e-posta yalnız local/ci) | **P-03 barındırma.** E-posta sağlayıcısı seçilmedi; staging/prod'da worker başlamaz. |
| RES-01 | Engellendi | `rate-limit.int.test.ts`; `trip-join.int.test.ts` (IP + plan başına; geçerli CAPTCHA geçirir); `identity.int.test.ts` (e-posta başına); `captcha.int.test.ts` (ortak NAT); `routes.unit.test.ts` (her ucun hız sınıfı var); `assistant-parse.int.test.ts` (bütçe defteri) | **P-03 barındırma.** NAT arkasındaki meşru kullanıcı CAPTCHA ile geçer (testli). Dağıtık aşım testi farklı istemci adresi ister (güvenilir vekil barındırmayla). |
| PWD-01 | Uygulanmaz | — | Uygulamada parola yok: son kullanıcı e-posta kodu ve OIDC, admin IdP (40 §14.1). IdP seçilince parola politikası dökümü eklenir. |
| PWD-03 | Uygulanmaz | — | Uygulamada parola yok (PWD-01 gerekçesi). IdP'nin sızmış parola koruması IdP seçilince eklenir. |
| PWD-04 | Uygulanmaz | — | Parola saklanmaz; migration'larda parola sütunu yok (17.12.2026 taraması). OTP kodları HMAC-SHA-256 + pepper ile saklanır. |
| PRS-01 | Geçti | `identity.unit.test.ts`; `identity.int.test.ts`; `trip-policy.unit.test.ts` (NFC) | — |
| MAIL-01 | Geçti | `worker.unit.test.ts` (giriş kodu şablonu: kod ve sabit origin); `identity.int.test.ts` | Bağlantılar APP_PUBLIC_ORIGIN'den; Host başlığı kullanılmaz. |
| EXC-01 | Geçti | `error-log.unit.test.ts`; `assistant.unit.test.ts` (bayrak okunamazsa AI kapalı); `radar-relaxations.int.test.ts` (biçim bozuksa 503); `security-matrix.int.test.ts` (INP-04: 500 ve yığın izi yok) | — |
| AI-01 | Geçti | apps/ai eval kapısı (EV-R1 (12 injection senaryosu, CI)); `test_parse_pipeline.py`; `test_masking.py`; `assistant-parse.int.test.ts` | ai veritabanına bağlanmaz; araçlar salt okur. |
| AI-02 | Geçti | `narration.unit.test.ts` (olgular beyaz listedir); `decision-summary.int.test.ts`; `assistant.unit.test.ts` (bozuk zarf reddi); apps/ai eval kapısı (EV-N2 (795 mutasyon)) | — |
| AI-03 | Geçti | `assistant-parse.int.test.ts` (bütçe defteri (AI-03)); `assistant.unit.test.ts` (bütçe); `test_service_auth.py` (rezervasyonsuz LLM reddi); `test_service_auth.py` (yeniden başlatma öncesi imzalanmış token 503 (D2-08)); `test_config.py` (WEB_CONCURRENCY 1 dışında başlamaz); `test_app.py` (yeniden başlayan süreç) | D2-08 düzeltildi: tek süreç zorunlu, yeniden başlatmada önceki token geçmez. Tek kopya dağıtım barındırmada (P-03) denetlenir; çok kopya ortak tekrar deposu ister (42 §2). |

## Varsayım

- CI'daki test veritabanı ve Valkey, yerel kurulumla aynı rol ve yetkilerle kurulur (`pnpm db:roles`, `grants.sql`). Barındırmadaki gerçek rol dökümü P-03'te ayrıca alınır.
- "Geçti" satırları üretim ağ katmanı olmadan değerlendirildi. NET-03 gibi vekile bağlı kontroller barındırmada yeniden denenmeli.
- Yük dengeleyici kurulunca `trust proxy` yalnız onun adresine açılır. Bu değişince NET-03 testi o yapılandırmayla güncellenir.

## Öneri

1. **CAPTCHA sağlayıcısı: Turnstile önerilir.** Ücretsiz planda "Unlimited challenges" ve hesap başına 20 widget var ([developers.cloudflare.com/turnstile/plans](https://developers.cloudflare.com/turnstile/plans/), erişim 17.12.2026). `action` alanı akış bağını sunucuda denetlemeye izin veriyor. hCaptcha'nın ücretsiz Basic planı var; Pro aylık faturada ayda 139 $, yıllık faturada ayda 99 $ ve 100 bin değerlendirme içeriyor ([hcaptcha.com/pricing](https://www.hcaptcha.com/pricing), erişim 17.12.2026). Kod ikisini de destekler; seçim yalnız yapılandırmadır.
2. Engellenen 30 satır ilgili dilimlerin kabul listesine girer: P-03 barındırma (18), admin (9), web (2) ve IdP kaydı (TOK-03).
3. Doğrulanacak 7 satırdan 6'sının kanıtı yazıldı (18.12.2026): AZ-01, BUS-02, API-02, AZ-02, AZ-03, SES-02. Kalan INP-02 araç kararını bekliyor (madde 4).
4. INP-02 için veri akışı izleyen SAST: CodeQL (GitHub'ın kendi eylemi) ya da semgrep. İkisi de yeni araç ya da eylem indirir; sahip onayı gerekir.
5. Kanıt pilotu tutarsa `tools/ci-gates/evidence-map.json` her Geçti satırına genişletilir; 56 tablosu CI eserinden üretilir.
6. Codex denetimi bu dosyayı ve sonuç dosyasını girdi olarak alır. Her "Geçti" satırının testi bağımsız olarak okunmalı.

## Açık soru

- **CAPTCHA sağlayıcı hesabı:** Turnstile ya da hCaptcha hesabı sahipte; hesap açılmadı. Hesap açılınca gerçek anahtarla duman testi yapılır: web ve mobil widget yazılınca ve staging'de.
- **Kişisel veri aktarımı [HUKUK-UZMAN]:** İki sağlayıcı da ziyaretçinin tarayıcısından veri toplar ve yurt dışında işler. Gizlilik ve veri işleme koşulları bu çalışmada okunmadı (doğrulanamadı). Aydınlatma metni ve KVKK aktarım dayanağı uzmana sorulmalı.
- **Tavan değerleri:** E-posta başına 10 dakikada 1, IP başına saatte 60 ve IP + plan başına saatte 30 ek deneme ile IP başına 10 dakikada 60 doğrulama Varsayımdır. Beta trafiğiyle gözden geçirilmeli.
- Google ve Apple OIDC test kaydı (TOK-03) sahibin hesabıyla yapılacak.
