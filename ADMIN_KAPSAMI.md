# Yönetim paneli kapsam envanteri

Amaç: backend'de, AI servisinde ve arka planda ne varsa panelde görünsün; panelin gerisinde kalan uç ya da iş kalmasın (`yonetim-paneli` kuralı).

Son güncelleme: 24.12.2026, ADM-10 panel ekranları (A-14, A-19, A-20) ve bildirim zili.

## Nasıl güncel kalır

Üç test bu belgeyi kodla eşit tutar. Biri düşerse bu belge de güncellenir. Veritabanı kuralları ayrıca `packages/db/test/migrations.int.test.ts` içindeki 0060 ve 0062 testlerinde denetlenir.

| Denetim | Dosya | Ne yakalar |
| --- | --- | --- |
| Rota ↔ admin sözleşmesi | `apps/api/test/contract/admin-routes.unit.test.ts` | api-admin'de sözleşmede olmayan rota; sözleşmede olup ne uygulanmış ne bekleyen listesinde olan işlem; panelde kullanılmayan ve ekran bekleyen listesinde yazılı olmayan uygulanmış uç |
| Bekleyen işlemler | `apps/api/test/contract/pending-admin-operations.json` | Uygulanan işlem listeden çıkarılmazsa test düşer |
| Ekranı bekleyen uçlar (23.12.2026) | `apps/api/test/contract/awaiting-panel-operations.json` | Ucu hazır, panel ekranı yazılmamış işlemler (tam eşitlik): ekran yazılınca listeden çıkarılmazsa ya da listede olmayan bir uç panelde kullanılmıyorsa test düşer. ADM-10 ile boşaldı (24.12.2026) |
| Panel adı olmayan kod (24.12.2026) | `apps/api/test/contract/panel-labels.unit.test.ts` | Kuyruk, zamanlama, saklama adımı, ileti şablonu, ölçüm olayı, komut sonucu ve kalıcı iş hatası kodlarının panelde TR ve EN adı var; ad yazılmazsa test düşer, panelde ham kod görünmez |
| Menü ↔ sözleşme rolleri | `apps/admin/lib/nav.test.ts` | Menü öğesinin rolü, bağlı işlemin `x-admin-roles` değerinden farklıysa; menüdeki her bağlantının sayfası yoksa |

## Sayılar (23.12.2026)

| Ölçü | Değer |
| --- | --- |
| Admin sözleşmesindeki işlem (`docs/43-openapi-admin.yaml`) | 124 (ADM-07'de `adminListMyAuditLogs`; 21.12.2026'da şifreli girişin üç işlemi, kayıt ve şifre yenilemenin dört işlemi, `adminAuthMethods`, telefonla girişin iki işlemi; ADM-16'da giriş yollarının anahtarları için dört, Google ve Apple ile giriş için beş işlem; ADM-10'da sistem, gönderim ve raporlar için 11 işlem eklendi) |
| api-admin'de uygulanan | 47 (ADM-S 7, ADM-07 10, şifreli giriş 3, kayıt ve şifre yenileme 5, telefonla giriş 2, giriş yollarının anahtarları 4, Google ve Apple ile giriş 5, ADM-10 11) |
| Panelin kullandığı (uygulananlardan) | 46 / 47; ekranını bekleyen yok; kalan bir işlem `adminAppleCallback`: Apple'ın tarayıcı üzerinden gönderdiği form, panel çağırmaz (sözleşmede `crossSiteCallback`) |
| Bekleyen (dilime bağlı) | 77 |
| İstemci sözleşmesindeki işlem (`docs/43-openapi.yaml`) | 106; hepsi uygulandı. Bilerek panel dışı: müşteri uçlarıdır, panel bunları çağırmaz. Yönetimleri admin sözleşmesindeki karşılıklarıyla (katalog, bildirim, destek, beta) yapılır. |
| Menü öğesi | 20; 5'i çalışan ekran (A-01, A-16 Giriş yolları, A-17, A-18, A-21), 15'i yer tutucu sayfa (dilim kodu ve gereken rol yazılı) |
| Kuyruk (`apps/api/src/platform/queues.ts`, `QUEUES`) | 24; durumu, geçmişi ve komutları A-14'te (ADM-10) |
| Zamanlanmış iş (`SCHEDULES`) | 18; sıradaki çalışma, son başarı ve "şimdi çalıştır" A-14'te (ADM-10) |

A-01 Genel bakış, arka plan işlerinden şu özetleri gösterir: olay kutusunda bekleyen ve en eski bekleme süresi, başarısız e-posta, saklama işinin son 24 saatteki hatası ve son başarılı çalışması, bugünkü AI harcaması. 23.12.2026'dan beri `AdminOverview.jobs` da döner: son 24 saatte ölen iş, duraklatılmış kuyruk, worker çalışıyor mu; kartı 24.12.2026'da çizildi. İş başına liste, yeniden deneme ve duraklatma A-14'tedir. Üst çubuktaki bildirim zili bu sayılardan bakılması gerekenleri listeler ve ilgili ekrana götürür (`apps/admin/lib/attention.ts`; kartların rozeti de aynı kuraldan).

## Özellik tablosu

Durum: **Var** (çalışıyor ve testli), **Yarım** (bir parçası eksik; eksik yazılı), **Yok**.

| Özellik | API uçları | Panel ekranı | Arka plan işi | Örnek veri | Test | Durum |
| --- | --- | --- | --- | --- | --- | --- |
| Oturum: SSO + MFA, yeniden doğrulama, çıkış, CSRF | 5 / 5 (`Oturum`) | `/giris` (görünümler: giriş, kayıt, şifremi unuttum, gizlilik, hizmet sözleşmesi), `/giris/donus`, A-21 Hesabım | Saatlik saklama işi: biten girişim 1 gün, oturum 90 gün sonra silinir (`admin_oidc_attempt`, `admin_session` adımları); sonucu A-14 Saklama sekmesinde | Yerel IdP (`admin-dev-idp`) + `admin-grant` CLI | admin.unit (9), admin.int (12), migrations.int (0060), tarayıcı turu | Var |
| Oturum: şifreli giriş (kullanıcı adı ya da e-posta + şifre, zorunlu doğrulama kodu), şifreyle yeniden doğrulama (21.12.2026; Karar 30, G-103) | 3 / 3 (`Oturum`) | `/giris` (şifre adımı, kod adımı, ilk girişte doğrulayıcı kurulumu), yeniden doğrulama penceresi (A-18, A-21) | Saatlik saklama işi: biten giriş bileti 1 gün sonra silinir (`admin_password_attempt` adımı) | `admin-local` CLI (hesap aç, şifre değiştir, doğrulayıcıyı sıfırla); hazır örnek hesap yok, yerelde komutla açılır | admin-password.int (11), password-hash.unit, password-policy.unit, totp.unit, migrations.int (0064), tarayıcı turu | Kısmen: kurtarma kodu, yerel hesapların panelden yönetimi ve QR yok |
| Oturum: kayıt ve e-postayla şifre yenileme, açık giriş yolları (21.12.2026; ADM-14, G-103, G-106) | 5 / 5 (`Oturum`: `adminAuthMethods`, `adminPasswordForgot`, `adminPasswordReset`, `adminPasswordRegister`, `adminPasswordRegisterConfirm`) | `/giris` (kayıt ve şifremi unuttum gerçek istekle), `/giris/dogrula`, `/giris/sifre-yenile`; SSO kapalıysa şirket hesabı düğmesi çizilmez | Worker dört güvenlik e-postasını gönderir (doğrulama, hesap zaten var, yenileme, şifre değişti); saatlik saklama işi biten bağlantıyı ve kaydı 1 gün sonra siler | Yerelde panelden kayıtla açılır; hazır örnek hesap yok | admin-account-recovery.int (12), admin-sso-off.int (4), migrations.int (0065), admin.unit, worker.unit, panel auth-errors.test; tarayıcı turu (kayıt → bağlantı → hesap; kullanılmış bağlantı ret; yenileme → yeni şifre → giriş) | Var (üretimde kayıt alan adı listesi girilene kadar kapalı) |
| A-21 Hesabım | `GET /admin/v1/me`, `DELETE /admin/v1/me/identities/{provider}` (ADM-16) | A-21: kimlik, oturum, yeniden doğrulama, bağlı Google ve Apple hesapları (maskeli adres, bağı kaldırma onay + yeniden doğrulama ister) | — | Oturum açan kişi | admin.int, admin-social-login.int; tarayıcı turu (§21) | Var |
| A-01 Genel bakış | `GET /admin/v1/overview` | A-01 | Olay kutusu, e-posta, saklama, AI harcaması özetleri | Gerçek sayılar (boş veritabanında sıfır) | admin.int; tarayıcı turu | Yarım: kartlar sayı gösterir, yönetim ekranlarına bağlantılar yer tutucu sayfaya gider |
| Admin kullanıcıları, rol değişikliği, dört göz, devre dışı bırakma | 7 / 7 (`Admin kullanıcıları`) | A-18 Yöneticiler ve roller: liste, ayrıntı çekmecesi, rol talebi, onay ve ret (not), devre dışı bırakma, CSV | Talep 72 saatte düşer: her listeleme ve karar önce `admin_role_requests_expire()` çağırır (ayrı zamanlanmış iş yok) | Seed: üç sentetik admin, bekleyen, reddedilmiş ve süresi dolmuş talep | admin.int (rol akışı, admin listesi), migrations.int (0062, eşzamanlı karar yarışı), tarayıcı turu | Var |
| Denetim kaydı | 3 / 3 (`Denetim`; kendi kaydım dahil) | A-17 Denetim kaydı: admin herkesi süzer (sorgu ve ayrıntı görüntüleme de kayda yazılır); diğer roller yalnız kendi kaydını görür; önce/sonra, maskeli IP, CSV | — | Her admin işlemi kayıt yazar; seed talepleri de kayıtlı | admin.int (denetim), csv.test (3), tarayıcı turu | Var |
| Sistem durumu, kuyruklar, iş geçmişi, komutlar, saklama (23.12.2026; ADM-10) | 5 / 5 (`Sistem`: `GET /admin/v1/system/status`, `job-runs`, `job-commands`, `retention`; `POST /admin/v1/system/queues/{queue}/commands`) | A-14: altı servis kartı; sekmeler Kuyruklar, İş geçmişi, Komutlar, Saklama; ayrıntı çekmeceleri (adresleri kalıcı); duraklat, sürdür, şimdi çalıştır, yeniden dene (gerekçe ve yeniden doğrulamayla); CSV | 24 kuyruk ve 18 zamanlanmış iş; worker 30 saniyede bir durum yazar, her denemeyi geçmişe yazar (30 gün), komutu veritabanından alır | `seed-operations.ts` (yalnız local ve ci); canlı durum için worker çalışmalı | admin-operations.int, system-health.unit, migrations.int (0063, 0069), panel-labels.unit, ops.test; tarayıcı turu (§24) | Var; AI servisinin sağlığı yok (ADM-11) |
| Gönderimler: e-posta, SMS, İYS, push sayıları (23.12.2026; ADM-10) | 4 / 4 (`Gönderimler`: `GET /admin/v1/deliveries/summary`, `emails`, `sms`, `iys`) | A-19: dört kanal kartı; E-posta, SMS ve İYS sekmeleri (süzgeç, arama, ayrıntı, CSV); başarısız e-postayı yeniden dene | `email-send`, `sms-send`, `iys-sync`, `push-send`; ölü iletinin yeniden denenmesi sistem komutuyla | `seed-operations.ts`; adresler `.invalid`, telefonlar kurgusal | admin-operations.int, migrations.int (0070), panel-labels.unit; tarayıcı turu (§24) | Yarım: push için yalnız sayı var, tek tek liste yok; adrese göre son pazarlama kararı araması yok |
| Raporlar: analitik sayaçları ve talep haritası (23.12.2026; ADM-10, G-16) | 2 / 2 (`Raporlar`: `GET /admin/v1/analytics/summary`, `demand`) | A-20: Ürün ölçümleri (haftalık kararlaşan plan grafiği, 24 olay, olay ayrıntısı) ve Talep haritası (boş sonuç, bölge dışı, beş dağılım); her grafiğin tablo hâli; CSV | `analytics-retention`, `radar-retention` | `seed-operations.ts` (90 gün sayaç, 279 arama, 8 haftaya yayılan 34 karar) | admin-operations.int, migrations.int (0071), panel-labels.unit, ops.test; tarayıcı turu (§24) | Var |
| Katalog veri girişi ve belge | 27 (`Katalog taslağı`) | A-02, A-03, A-05 yer tutucu | — | — | — | Yok (ADM-01, ADM-02) |
| Dört göz revizyon | 6 (`Dört göz`) | A-04 yer tutucu | — | — | — | Yok (ADM-02) |
| Kaldırma ve askıya alma | 3 (`Kaldırma`) | A-03 içinde (tesis ayrıntısı; menüde A-02 Tesisler) | — | — | — | Yok (ADM-06) |
| Medya | 7 (`Medya`) | A-07 yer tutucu | Tarama ve yeniden kodlama işçisi | — | — | Yok (ADM-03) |
| Bildirim kuyruğu | 4 (`Bildirim kuyruğu`) | A-06 yer tutucu | — | — | — | Yok (ADM-06) |
| Tazelik | 1 (`Tazelik`) | A-09 yer tutucu | Tazelik zamanlanmış işi | — | — | Yok (ADM-04) |
| Dış bağlantı ve affiliate | 7 (`Dış bağlantı`) | A-13 yer tutucu | — | — | — | Yok (ADM-05) |
| Kapalı beta | 4 (`Kapalı beta`) | A-12 yer tutucu | — | — | — | Yok (ADM-09) |
| Bayrak, ayar, sıralama sürümü, AI bütçesi | 12 (`Bayrak ve ayar`) | A-10, A-11, A-15 yer tutucu | — | — | — | Yok (ADM-09, ADM-11) |
| Destek (maskeli) | 6 (`Destek`) | A-08 yer tutucu | — | — | — | Yok (ADM-08) |
| AI yönetimi (istek kaydı, doğrulayıcı, eval) | Sözleşmede yalnız bütçe ve kullanım | A-15 yer tutucu | AI servisi | — | — | Yok (ADM-11; önce sözleşme) |
| Oturum: Google ve Apple ile giriş (21.12.2026; ADM-16, G-104, G-108) | 5 / 5 (`Oturum`: `adminSocialStart`, `adminGoogleCallback`, `adminAppleCallback`, `adminAppleFinish`, `adminUnlinkIdentity`) | `/giris` Google ve Apple düğmeleri, dönüş sayfaları `/giris/google` ve `/giris/apple`, ardından doğrulayıcı kodu; A-21 bağlı hesaplar | Saklama işi biten girişimleri siler (migration 0068) | — (yalnız var olan yerel hesaba bağlanır; yeni hesap açılmaz) | admin-social-login.int (8); tarayıcı turu (§21; Google'ın kendi sayfası denenmedi) | Yarım: üretimde anahtarlar girilmedi; Apple özel ağdaki adresi kabul ediyor mu doğrulanmadı |
| A-16 Giriş yolları: Google, Apple ve SMS anahtarları (21.12.2026; ADM-16, Karar 33) | 4 / 4 (`Entegrasyonlar`: `adminListLoginProviders`, `adminUpdateLoginProvider`, `adminDeleteLoginProvider`, `adminTestSmsProvider`) | A-16: sağlayıcı başına kart, dönüş adresi, maskeli anahtar (son 4 karakter), giriş ekranında aç/kapat, deneme SMS'i, bağlantıyı kaldır; A-01'de "Giriş yolları" kartı | SMS kuyruğu sağlayıcıyı ve anahtarı veritabanından okur | — | admin-login-providers.int, login-providers.unit, sms-providers.unit; tarayıcı turu (§21) | Var (yalnız admin; değişiklik yeniden doğrulama ister) |
| Entegrasyon durumu ve güvenlik olayları | Giriş yolları dışında sözleşmede yok | A-16'da yalnız giriş yolları | — | — | — | Yarım (kalanı ADM-12; önce sözleşme) |

Ekran kodları: [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md). Dilim sırası: [docs/53-uygulama-plani.md](docs/53-uygulama-plani.md).

## Açık kalanlar

- ADM-10'dan kalan: AI servisinin sağlığı, push için tek tek liste, adrese göre son pazarlama kararı (EKSIKLER, G-07).
- Bildirim zilinde "okundu" işareti yalnız açık sayfada tutulur; sayfa yenilenince bakılması gerekenler yeniden sayılır. Kişiye özel, kalıcı bildirim kaydı sözleşmede yok.
- Denetim kaydında eylem kodu ham görünür (`admin.job.retry_job`); TR ve EN adı yok (denetim raporu, A-D5).
- Örnek veri: roller `packages/db/src/seed-synthetic.ts`, işletim ekranları `packages/db/src/seed-operations.ts` içinde; ikisi de `pnpm db:seed` ile yüklenir. Kuyruk durumu ve nabız örneklenmez, worker çalışınca gelir. Her yeni dilim kendi örnek verisini getirir (`yonetim-paneli` §5).
- Üretim IdP'si ve zero-trust ağ geçidi seçilmedi (docs/53, Açık soru). Yerelde ve CI'da yalnız loopback IdP çalışır.
- Admin yazmalarında `Idempotency-Key` saklanmıyor; tekrar eden istek sürüm (`version`) ve kısmi benzersiz indeksle reddedilir (EKSIKLER, G-29).
