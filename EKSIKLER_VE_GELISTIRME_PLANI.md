# Eksikler ve geliştirme planı (18.12.2026)

Ürün geliştirme kurallarının 24–29. maddeleri için hazırlanan beş belgenin sonuncusu. Burada şunlar toplanıyor:
- diğer dört belgenin ve gerçek uygulama denetiminin ([UYGULAMA_DENETIM_RAPORU.md](UYGULAMA_DENETIM_RAPORU.md)) bulguları;
- [PAZAR_ARASTIRMASI.md](PAZAR_ARASTIRMASI.md) §7.2 eksik listesi.

Hepsi tek listede birleştirilip puanlandı ve dilimlere bağlandı.

**Kimlik önekleri:**

| Önek | Kaynak |
|---|---|
| K, Y, O, D | Denetim bulguları (kritik, yüksek, orta, düşük) |
| P1…P15 | PAZAR_ARASTIRMASI §7.2 eksik grupları |
| A-xx | [AKILLI_OZELLIKLER_VE_AI_ONERILERI.md](AKILLI_OZELLIKLER_VE_AI_ONERILERI.md) yenilik listesi |
| U-xx, A-xx (ekran), M-xx | [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md) (yönetim ekranları "Ekran A-14" diye yazıldı, karışmasın diye) |
| G-xx | Bu belgenin birleşik eksik kimliği |

Puan ölçeği AKILLI belgesindekiyle aynı:
- **Fayda:** 1–5.
- **Maliyet:** S, M, L, XL.
- **Uygulanabilirlik:** 1–5.
- **Öncelik:** Ö1 ekranlarla birlikte · Ö2 açık beta öncesi · Ö3 açık beta sonrası · Ö4 karar bekliyor.

---

## 0. Yönetici özeti

### Doğrulanmış

**Nerede duruyoruz:**
- Backend, arka servisler ve AI servisi büyük ölçüde bitti:
  - kullanıcı API'sinde 106 işlemin hepsi yazılmış ve testli (son altısı BE-A G-01 ve G-02 ile, 18.12.2026);
  - 32 kuyruk ve 23 zamanlanmış iş çalışıyor (24.12.2026);
  - AI servisi ayrıştırma, anlatım ve karar özetini doğrulayıcı ve eval kapısıyla yapıyor;
  - güvenlik P0 kapısında 40 kontrol "Geçti" (BUS-01, BUS-04, FIL-01, FIL-04 24.12.2026'da CI'da geçti), 26'sı "Engellendi" (FIL-02 güvenlik incelemesinde geri alındı, sunucuda işletim sistemi sınırını bekliyor, G-111; Codex 6 bulguları düzeltildi, migration 0061; BUS-02, INP-02, AZ-02 CI'da yeniden Geçti, 20.12.2026; şifreli admin girişiyle PWD-01 "Geçti", PWD-03 ve PWD-04 "Engellendi" oldu, 21.12.2026); "Engellendi" olanlar barındırma, web, IdP kaydı, sızmış şifre listesi kararı ve sunucuda ölçümü bekliyor; 2 "Uygulanmaz" ([56](docs/56-guvenlik-kanit.md));
  - yönetim panelinde 22 menü öğesinin 17'si çalışan ekran; admin sözleşmesindeki 160 işlemin 138'i yazıldı (24.12.2026; veri girişi, dört göz, belge doğrulama, medya, bildirim kuyruğu ve acil kaldırma, tazelik panosu, dış bağlantılar, aday tesisler ve sağlayıcılar dahil; [ADMIN_KAPSAMI.md](ADMIN_KAPSAMI.md)).
- Kullanıcının gördüğü taraf çok geride:
  - web'de 4 sayfa var ve 104 uçtan 8'ini kullanıyor;
  - davet (`/j`) ve plan paylaşımı (`/p`) 404 veriyor; giriş bağlantısı (`/giris/baglanti`) 18.12.2026'da eklendi (Codex 3, D3-01);
  - tesis sayfasında iletişim düğmesi yok;
  - yönetim paneli ve mobil uygulama yok; yönetim API'si (92 işlem) yalnız sözleşmede.
- Denetimin sonucu: hiçbir sayfa kullanıma hazır değil. Ürünün değeri backend'de duruyor ama ekrana çıkmıyor.

**En güçlü üç yanımız:**
1. Tarihli ve belgeli veri: belge zorunlu, fiyat gözlemi tarihli, belge süresi dolunca tesis otomatik askıya alınıyor.
2. Grup kararını kapatan uçtan uca akış backend'de hazır: oylama, karar kilidi, kişi başı maliyet, program, getirilecekler, masraf, hesaplaşma. Rakiplerin hiçbirinde bu akış marka bağımsız ve tek ürün içinde yok (Expedia tek marka şartı koşuyor; DUNYA belgesi §6).
3. Güvenli AI: LLM yalnız yapılandırıyor ve anlatıyor. AI kapalıyken tam işlev var; maliyet bütçesi ve doğrulayıcılar var.

**En kritik beş eksik:**
1. Çekirdek ekranlar yok (K-01): Radar, plan, grup, masraf.
2. Kırık bağlantılar (K-02): davet linki 404. E-postadaki giriş bağlantısının sayfası 18.12.2026'da eklendi (D3-01).
3. Tesis detayında iletişim yok (K-03). Komisyonsuz iletişim vaadi ekranda görünmüyor.
4. Yönetim paneli yok. Veri girişi, belge doğrulama ve bildirim kuyruğu yalnız komut satırında; arka plan işleri hiçbir yerde görünmüyor.
5. Güven ve yasal katman eksik: aydınlatma ve çerez sayfaları yok (Y-06), "Bu bilgi yanlış" ekranı yok (Y-07), web önbelleği 7 gün eski tarih gösterdi (Y-01).

**Bu beş belgenin eklediği:**
- 25 ürünün ekran düzeyinde incelemesi.
- 22 yenilik önerisi (A-01…A-22), puanlı ve platform platform.
- 30 kullanıcı ve 21 yönetim ekranının sayfa planı.
- Özellik × platform matrisi; 22 kuyruğun panel karşılığı; koddan alınmış rol matrisi.
- Dört belge çelişkisi.
- Bu belgede birleşik ve dilime bağlı eksik listesi.

### Varsayım
- Sıralama tek geliştirici varsayımıyla yapıldı.

### Öneri
- **Sıra:** Codex 3. tur denetimi → küçük backend işleri (G-01…G-06) → yönetim paneli (ADM-S, ADM-07, ADM-10, ADM-01…) → web (W-1…W-9) → mobil (MOB-1…7).
- Bu sıra sahibin "önce admin, sonra web sitesi, sonra mobil" kararıyla ve PAZAR K4 (a) ile aynı.

### Açık soru
- 5. bölümdeki kararların hepsi 20.12.2026'da verildi. Açık kalanlar: zero-trust ağ geçidi (Karar 15'in ikinci yarısı, barındırma kararıyla) ve önceden açık PAZAR kararları (K2, K5, K6, K8–K12).

---

## 1. Birleşik eksik listesi

### Doğrulanmış (kaynak sütunu) ve Öneri (puan ve dilim)

#### 1.1 Backend ve arka servis

| No | Eksik | Kaynak | Fayda | Maliyet | Uyg. | Öncelik | Dilim |
|---|---|---|---|---|---|---|---|
| G-01 | Sözleşmede kalan üç uç: `DELETE /v1/trips/{tripId}`, `PATCH /v1/me`, `POST /v1/waitlist` | Denetim §5, Y-05, P2 | 4 | M | 5 | Ö1 | **Backend bitti (BE-A, 18.12.2026)**; ekranlar W-*, panel bekleme listesi ADM-* |
| G-02 | AI işlem kaydı, geri alma, onaylayan adı, AI etiketi ve kapatma anahtarı | A-09, P7 (AB md. 50) | 4 | M | 5 | Ö1 | **Backend bitti (BE-A, 18.12.2026)**; ekran U-30 (G-67), panel A-15 ADM-* |
| G-03 | Paylaşım kartında tarih, bölge, katılım ve oy durumu; davet yanıtında `ogImageUrl` | O-08, A-22 | 4 | S | 5 | Ö1 | **Backend bitti (BE-A, 18.12.2026)**; kart API'de çizilir; davet kartında sayı yok (GRP-02 AC5, sahip kararı) |
| G-04 | Yerel API belgesi (Swagger) boş görünüyor | O-07 | 2 | S | 5 | Ö1 | **Bitti (BE-A, 18.12.2026)**; iç araç, iki sözleşme de açılıyor |
| G-05 | Bildirimi yapan kullanıcıya sonuç bildirimi — **bitti (24.12.2026, 0078)**: bildirim kapanınca üyeye uygulama içi bildirim gider; karar notu gitmez. Bildirimin sitede ve mobilde görünmesi NOT-01 ekranıyla | Ekran §4 (yeni) | 3 | S | 5 | Ö2 | ADM-06 |
| G-06 | API ↔ ekran envanter kapısı. **Bitti (25.12.2026).** Panelde `admin-routes` testi, sitede `site-routes` testi: her uç ya bir ekranda kullanılır ya `site-operations.json` içinde diliminde bekler ya da gerekçesiyle site dışıdır. Bugün 131 istemci ucundan 121'i sitede, bekleyen yok, 10'u bilerek site dışı | Platform §2, `yonetim-paneli` §4 (yeni) | 4 | S | 5 | Ö1 | W-1 |
| G-07 | Yönetim uçları: sistem durumu, kuyruklar, iş geçmişi (`job_run`), gönderimler, analitik raporu — **uçlar bitti (23.12.2026, migration 0063, 0069, 0070, 0071; 11 işlem), ekranları 24.12.2026'da**; AI servisinin sağlığı 25.12.2026'da (ADM-11); telefon bildirimi listesi ve adrese göre pazarlama kararı 25.12.2026'da (0087). **Bitti** | Platform §3, Ekran A-14/A-19/A-20 (yeni) | 5 | L | 4 | Ö1 | Yeni: ADM-10 |
| G-08 | Yönetim uçları: AI istek kaydı, doğrulayıcı oranları, model sürümü — **bitti (25.12.2026, 0081; 8 işlem)** | Ekran A-15 (yeni) | 4 | M | 4 | Ö2 | Yeni: ADM-11 |
| G-09 | Yönetim uçları: entegrasyon durumu ve güvenlik olayları — **bitti (25.12.2026, 0082; 4 işlem)** | Ekran A-16 (yeni) | 4 | M | 4 | Ö2 | Yeni: ADM-12 |
| G-10 | Birden fazla ödeyenli masraf — **bitti (25.12.2026, 0083; API ve site)** | A-11, P5 | 4 | M | 5 | Ö2 | LED-06 (yeni) |
| G-11 | Uygulamasız üyenin borcunu görüp kapatması — **bitti (25.12.2026, 0083; API, panel ve `/borc`)** | A-12 | 4 | M | 4 | Ö2 | LED-07 (yeni) |
| G-12 | Hesaplanmış iptal ve kapora son tarihi; hatırlatma — **API, arka plan işi ve panel bitti (25.12.2026, 0085)**; planda gösterim **bitti (25.12.2026, W-4)** | A-04, P2 | 4 | M | 4 | Ö2 | GRP-16 (yeni) |
| G-13 | Uzun hafta sonu ve bayram radarı — **bitti (25.12.2026, 0085; ana sayfa ve form kısayolu dahil)** | A-02 | 4 | M | 5 | Ö2 | RAD-13 (yeni) |
| G-14 | Hava bozulunca B planı ve grup oylaması — **bitti (25.12.2026, 0086; API, bildirim ve site)** | A-08, P6 | 5 | M | 5 | Ö2 | GRP-15 (yeni) |
| G-15 | Doğa güvenliği katmanı (orman yasağı, yangın, DKMP, deprem) — **bitti (25.12.2026, 0086; API, deprem işi, bildirim, panel A-25, tesis ve plan sayfaları)**; yangın riski elle girilir (otomatik kaynak yok); grup planının özetinde ve kararında da görünür (W-4) | A-15, P6 | 5 | L | 3 | Ö2 | WX-02 (yeni) |
| G-16 | Talep haritası (boş sonuç veren aramalar) — **uç bitti (23.12.2026: `GET /admin/v1/analytics/demand`; üçten az araması olan değer `other` satırında toplanır); ekranı A-20'de (24.12.2026)** | A-20 | 4 | M | 5 | Ö2 | ADM-10 ile |
| G-17 | "Sürpriz yap" — **bitti (25.12.2026; API ve site)** | RAD-12, P1 | 2 | S | 5 | Ö3 | RAD-12 |
| G-18 | Kayıtlı arama ve geçmiş — **bitti (25.12.2026, 0088; API, panel ve site)** | RAD-11, P2 | 3 | M | 5 | Ö3 | RAD-11 |
| G-19 | Gün batımı ve yıldız gözlemi zamanlaması — **bitti (25.12.2026; API ve site)** | A-18 | 3 | S | 5 | Ö3 | WX-03 (yeni) |
| G-20 | Hava kalitesi, polen ve deniz — **bitti (25.12.2026; API, panel ve site)**; canlı servis denenmedi | A-21 | 2 | S | 4 | Ö3 | WX-03 |
| G-21 | Rezervasyon kanıtından plan öğesi (Türkçe, WhatsApp) — **yarım (25.12.2026)**: yapıştırılan metin okunur; ekran görüntüsü ve PDF yok; site ekranı bitti (W-4) | A-07, P7 | 4 | L | 3 | Ö3 | AI-05 (yeni) |
| G-22 | Tesis soru-cevabı (yalnız doğrulanmış alanlardan) — **bitti (25.12.2026, 0088; API, panel ve site)** | A-05 | 3 | M | 4 | Ö3 | AI-06 (yeni) |
| G-23 | Yan yana kıyas. **Bitti (25.12.2026).** En çok üç plan | A-06, P2 | 4 | M | 5 | Ö2 | W-2 ile |
| G-24 | Viator affiliate — **bağlantı yazıldı (24.12.2026, ADM-18, 0077; Karar 37)**: ürün arama, tesise bağlama, fiyat, satışta mı denetimi, satış bildirimi. Kalan: sahibin Viator hesabı ve anahtarı; pilot bölgede kaç ürün çıktığının ölçümü | OUT-01, P11 | 3 | M | 3 | Ö2 | ADM-18 (sahip hesabı bekliyor) |
| G-25 | Engellendi satırlarından bugün yerelde ölçülebilenler (Codex 6 önerisi): ARC-01/EXT-02 çalışan süreçlerin dış çağrı envanteri ile kod envanteri farkı; NET-03 yerel vekil arkasında `trust proxy` ve XFF; DAT-04 Valkey ACL ve ağ sınırı yerel kapta; OPS-04 SBOM'un CI eseri olarak saklanması ve imzasız eserin reddi; RES-01 kota tavanlarının yük testiyle ölçümü; FIL-02 yükleme işleme hattının yerel kanıtı; SES-01 tarayıcıda çerez ve oturum kabul testi. **Yerelde ölçülebilenler bitti (25.12.2026):** DAT-04 süreç başına ayrı Valkey kullanıcısı (`infra/valkey/users.conf`; önceki kurulum üç sürece tek şifre veriyordu), RES-01 kota tavanları eşzamanlı yükte, ARC-01 ve EXT-02 çalışan süreçlerin gerçekten bağlandığı adresler, SES-01 ve sitede WEB-01 gerçek tarayıcıda (panelin otomatik render testi yok); NET-03, FIL-02 ve SBOM önceki dilimlerde. Kalan yalnız sunucuda ölçülür | Codex 6, [56](docs/56-guvenlik-kanit.md) | 4 | M | 4 | Ö1 | Güvenlik kanıtı; her satır kanıtıyla ayrı commit, barındırma gerektiren kısmı Engellendi kalır |
| G-26 | İYS'de uzun süre düşen eski kararın aynı adresin sonraki kararlarını bekletmesi: deneme sınırı, panelde görünür kuyruk ve elle karar — **bitti (25.12.2026, 0087)**: beş ret sonrası A-19'da elle çözüm, geçersiz sayma iki yöneticiyle | Codex 6 D6-01, [41](docs/41-data-model.md) | 3 | S | 4 | Ö2 | Karar 19 (a, 20.12.2026); ADM-* (İYS ekranı) |
| G-27 | Google Workspace ile admin girişi: yetki isteğinde `claims` parametresiyle `amr` ve `auth_time` istenir (Google `amr`'yi yalnız istenirse ve bilgi varsa döndürür; gelmezse giriş reddedilir, fail-closed); `hd` ile şirket alan adı denetlenir; `max_age=0` ile yeniden doğrulamanın Google'da çalıştığı staging'de denenir. **Kod bitti (25.12.2026):** `claims` isteği, zorunlu `hd` denetimi, testler. Google yeniden doğrulama isteğini desteklemiyor ([43](docs/43-api.md) §10); hassas işlem için panelin Google düğmesi (ADM-16, kendi doğrulayıcı kodu) uygun yol. Gerçek Workspace hesabıyla deneme sahibin hesabını bekler | Karar 15, 16; [Google, Sign in with Google security bundle](https://developers.google.com/identity/siwg/security-bundle) (erişim 20.12.2026); [RFC 8176](https://www.rfc-editor.org/rfc/rfc8176) | 5 | S | 4 | Ö1 | ADM-S devamı (staging öncesi) |
| G-28 | Pazarlama rızası küçük işleri: çıkma bağlantısıyla yapılan ret kişisel veri içermeyen ileti referansı taşır; bağlantıyla ret vermiş adres bekleme listesinden yeniden pazarlama isterse yeni onay bağlantısı gider (saatlik sınır ve kötüye kullanım koruması korunur) **[HUKUK-UZMAN]** — **bitti (25.12.2026, 0087)**; yeniden bağlantı en çok 7 günde bir | Karar 11, 13 | 3 | S | 4 | Ö2 | BE (identity, waitlist) |
| G-29 | Admin yazmaları için idempotency deposu (BUS-03): `Idempotency-Key` bugün rol talebinde kabul edilir ama yanıt saklanmaz; tekrar eden istek sürüm (`version`) ve bekleyen talep için kısmi benzersiz indeksle 409 alır. Aynı anahtarla gelen ikinci istek ilk yanıtı almalı; katalog ve medya yazmaları (ADM-01…03) gelmeden kurulur — **bitti (24.12.2026, 0072)**: aynı anahtar ve gövde ilk yanıtı döner (`Idempotent-Replayed` başlığı yönetim uçlarında yazılmaz), farklı gövde 422 alır; yönetim kayıtları satır güvenliğiyle istemci kayıtlarından ayrı | ADM-07 varsayımı (`apps/api/src/modules/backoffice/admin-roles.controller.ts`) | 3 | M | 5 | Ö2 | ADM-01 öncesi (BE, backoffice) |
| G-100 | Üretim e-posta aktarımı. **Aktarım yazıldı (21.12.2026, Karar 26 ve 28):** worker iletiyi aynı makinedeki posta aktarıcısına verir: aktarıcı yerel döngüden SMTP'yi kabul ediyorsa `MAIL_TRANSPORT=smtp`, reddediyorsa aktarıcının komutuyla `MAIL_TRANSPORT=sendmail`; üretim korumaları ve testleriyle; sunucuda DKIM anahtarı kuruldu. **Kalan:** alan adına SPF, DKIM ve DMARC kayıtlarının girilmesi (sahip; liste `<ad> dns`) ve ilk gerçek teslim sınaması (MAIL-02); geri dönen iletilerin (bounce) işlenmesi ve bastırma listesine yazılması; gönderim kaydı ve hata durumlarının panelde (A-14) görünmesi | [infra/prod](infra/prod/README.md) (20.12.2026) | 5 | M | 5 | Ö1 | NOT-02 (N3.4), Karar 26; yayın öncesi |
| G-101 | Vekil arkasında istemci adresi (NET-03, P0): API hız sınırında, CAPTCHA doğrulamasında ve istek bağlamında yalnız bağlantı adresini kullanır; tek sunuculu kurulumda nginx arkasında bütün istekler yerel döngü adresinden gelir ve adres başına sınırlar tek kovaya düşer. Yalnız tanımlı yerel vekilden gelen `X-Forwarded-For` kabul edilir, dışarıdan gelen değer yok sayılır; olumlu ve sahte başlık testleriyle. **Yapıldı (ADM-16 Faz C, 21.12.2026):** tek yardımcı (`clientIp`), `TRUSTED_PROXY_ADDRESSES` (setup.sh `127.0.0.1,::1` yazar), başlık yalnız güvenilen vekilden ve tek geçerli adresse kabul edilir; güvenlik olayı ve denetim kaydında bağlantı ve bildirilen adres ayrı; `src/` içinde doğrudan bağlantı adresi okuyan kod kalırsa birim testi düşer. Kalan (**doğrulanacak**): sunucuda iki ayrı istemcinin ayrı sayıldığını görmek; paylaşımlı sunucuda aynı makineden başlık yazılabilmesi (unix soketi ya da risk kabulü, açık karar). Veritabanı fonksiyonlarının yazdığı denetim satırları da bildirilen adresi taşır (0073, G-110) | [infra/prod](infra/prod/README.md) (20.12.2026), G-25 | 5 | S | 5 | Ö1 | Yayın öncesi |
| G-102 | Üretim sunucusunun işletimi: yedek zamanlaması ve sunucu dışı şifreli kopya (DAT-05, P-10), sır rotasyonu (KEY-03), iç sertifikaların yenilenmesi, izleme ve alarm (P-08), panelin özel ağdan yayını (OPS-02, Karar 15), AI servisinin kurulumu, ilçe verisinin yüklenmesi | [infra/prod](infra/prod/README.md) (20.12.2026), [55](docs/55-runbook.md) | 5 | L | 5 | Ö1 | P-03, P-10 |

#### 1.2 Yönetim paneli

| No | Eksik | Kaynak | Fayda | Maliyet | Uyg. | Öncelik | Dilim |
|---|---|---|---|---|---|---|---|
| G-30 | Panel kabuğu, OIDC ve MFA, yeniden doğrulama — **bitti (19.12.2026, ADM-S)**; üretim IdP'si seçilmedi | ADM-S, P10 | 5 | L | 4 | Ö1 | ADM-S |
| G-31 | Rol yönetimi, ikinci admin onayı, denetim kaydı — **bitti (20.12.2026, ADM-07)**: A-18 Yöneticiler ve roller, A-17 Denetim kaydı (kendi kaydım dahil), migration 0062; karar notu sözleşmede yok (G-44), idempotency deposu G-29 | ADM-07 | 5 | L | 5 | Ö1 | ADM-07 |
| G-32 | Sistem durumu, kuyruklar, gönderimler, raporlar (Ekran A-14, A-19, A-20) — **bitti (24.12.2026)**: üç ekran, A-01 iş kartı, bildirim zili, örnek veri, tarayıcı turu (denetim raporu §24). Sunucuya kurulmadı | G-07 | 5 | L | 4 | Ö1 | ADM-10 |
| G-33 | Veri girişi (tesis, birim, aktivite, sezon, iletişim, fiyat) — **bitti (24.12.2026)**: A-02 Tesisler, A-03 tesis ayrıntısı; her alanda kaynak, yayın eksikleri, tek taslak (denetim raporu §25). Dış bağlantılar sekmesi ADM-05 ile geldi, bildirimler sekmesi ADM-06 ile geldi. Sunucuya kurulmadı | ADM-01 | 5 | XL | 5 | Ö1 | ADM-01 |
| G-34 | Belge doğrulama ve dört göz — **bitti (24.12.2026)**: A-04 onay kuyruğu ve fark görünümü, A-05 belgeler; gönderen ve taslağı düzenleyen onaylayamaz (API, veritabanı fonksiyonu ve kısıt) | ADM-02 | 5 | L | 5 | Ö1 | ADM-02 |
| G-35 | Medya: karantina, yeniden kodlama, konum bilgisi silme — **bitti (24.12.2026)**: A-07 Medya; dosyalar sunucunun kendi diskinde (S3 uyumlu depo aynı arayüzle eklenir); zararlı yazılım tarayıcısı yok, koruma imza denetimi ve ayrı süreçte baştan kodlama | ADM-03, O-06 | 4 | L | 4 | Ö1 | ADM-03 |
| G-36 | Tazelik panosu — **bitti (24.12.2026)**: A-09 pano (bölge × bilgi, liste, CSV), fotoğraf gözden geçirme, pazartesi 08:00 özet e-postası; satırlar veriden hesaplanır, elle kapatma yok | ADM-04 | 4 | M | 5 | Ö2 | ADM-04 |
| G-37 | Dış bağlantı ve affiliate — **bitti (24.12.2026, 0075)**: A-13 Bağlantılar, Partnerler, Alan adları; tesis ayrıntısında Dış bağlantılar sekmesi. Takip kodu partnerde bir kez yazılır ve yönlendirmede eklenir; alan adı iki kişiyle onaylanır; iptal yeniden doğrulama ister (denetim raporu §29). Sunucuya kurulmadı | ADM-05 | 3 | M | 5 | Ö2 | ADM-05 |
| G-38 | Bildirim kuyruğu ve 24 saat süresi — **bitti (24.12.2026, 0078; A-06; denetim raporu §32)**: tek kuyruk, resmî yazı kaydı, üstlenme ve karar, toplu acil kaldırma, 12. ve 20. saat uyarısı. Sunucuya kurulmadı | ADM-06 | 5 | M | 5 | Ö1 | ADM-06 |
| G-39 | Bayrak, ayar, sıralama, beta — **bitti (25.12.2026, 0079; A-10, A-11, A-12; denetim raporu §33)**: sürümlü değişiklik ve geri dönüş, sıralama sürümleri, davet kodu, bekleme listesinden davet. AI günlük bütçesi (PRD ADM-09 AC2) ADM-11'de bitti. Sunucuya kurulmadı | ADM-09 | 4 | M | 5 | Ö1 | ADM-09 |
| G-40 | Destek görünümü (maskeli) — **bitti (25.12.2026, 0080; A-08; denetim raporu §34)**: tam e-postayla hesap bulma, maskeli kart ve plan, gerekçeyle adresi gösterme, misafir kayıtlarını birleştirme, silme isteği. Sunucuya kurulmadı | ADM-08 | 3 | M | 5 | Ö2 | ADM-08 |
| G-41 | AI yönetimi (Ekran A-15) — **bitti (25.12.2026, 0081; denetim raporu §35)**: durum ve engeller, kullanım, metinsiz çağrı kaydı, bütçe, model fiyatı, devre kesici. Gerçek model bağlı değil. Sunucuya kurulmadı | G-08 | 4 | M | 4 | Ö2 | ADM-11 |
| G-42 | Entegrasyon ve güvenlik olayları (Ekran A-16) — **bitti (25.12.2026, 0082; denetim raporu §36)**: 13 dış bağlantının durumu, güvenlik olaylarının özeti, listesi ve ayrıntısı. Gerçek sağlayıcı bağlı değil. Sunucuya kurulmadı | G-09 | 4 | M | 4 | Ö2 | ADM-12 |
| G-43 | Tesis sahibi paneli | P10 | 4 | XL | 3 | Ö4 | Karar (PRD'de W, faz 2) |
| G-44 | **Bitti (24.12.2026).** Rol talebinin karar notu sözleşmede (`RoleChangeRequest.decisionNote`, 23.12.2026) ve panelde: A-18 talep listesinde, talep ayrıntısında ve CSV'de | ADM-07 tarayıcı turu (20.12.2026) | 2 | S | 5 | Ö2 | ADM-10 ile |
| G-45 | Yerel ortamda ana API açılmıyor: "Yapılandırma eksik: PAYOUT_KEK_VERSION". Fotoğraflı giriş turunda web akışlarının başarılı yolu bu yüzden gezilemedi. **Bitti (25.12.2026):** neden, iki satırın `.env.example` şablonunda da olmamasıydı; eklendi, şablonla api ve worker'ın açıldığını denetleyen test var. Eski bir `.env` dosyasına iki satırı sahip kopyalar | Fotoğraflı giriş turu, F-O2 (20.12.2026) | 2 | S | 5 | Ö2 | W-1 öncesi |
| G-103 | Panelde şifreli giriş (sahip, 21.12.2026; Karar 30): kullanıcı adı ya da e-posta + şifre, ardından zorunlu doğrulama uygulaması kodu (AUT-01); kayıt ol ve şifremi unuttum. SSO ikinci yol olarak kalır. **1. dilim yapıldı (21.12.2026, migration 0064):** giriş formu, kod adımı ve ilk girişte doğrulayıcı kurulumu; şifreli hesapta yeniden doğrulama penceresi; şifre Argon2id özetiyle (PWD-04), politika en az 12 karakter (PWD-01); tek tip 401 ve kimlik, hesap, cihaz başına deneme sınırı (AUT-02, G-105); hesabı operatör komutu açar (`admin-local`). **2. dilim yapıldı (21.12.2026, migration 0065, ADM-14):** panelden kayıt (e-posta doğrulamalı; rolsüz hesap; üretimde `ADMIN_REGISTER_EMAIL_DOMAINS` girilene kadar kapalı) ve e-postayla şifre yenileme (AUT-03, MAIL-01: 256 bit tek kullanımlık bağlantı, yalnız özeti saklanır, panelin sabit adresinden; yenileme oturumları kapatır, doğrulayıcıya dokunmaz; "şifren değişti" bildirimi). **Yarım (başlanmadı):** kurtarma kodu ve müdahale bildirimi (AUT-04), yerel hesapların panelden yönetimi (A-18), kurulumda QR (yeni bağımlılık kararı), daha büyük sızmış şifre listesi (PWD-03), üretim sunucusunda özet ölçümü (PWD-04), sunucuda hesap açma adımı ([infra/prod](infra/prod/README.md)) | Sahip, 21.12.2026 ("kullanıcı adı ve şifre neden yok") | 5 | L | 5 | Ö1 | ADM-13 |
| G-105 | Şifreli panel girişinde kilitleme istismarı (AUT-02, P0): kullanıcı adını ya da e-postayı bilen biri hesabın deneme bütçesini doldurup sahibini girişten alıkoyabiliyordu. **Yapıldı (21.12.2026):** bu hesapla daha önce giriş tamamlamış tarayıcı (`__Host-adev` çerezi, 90 gün; imza hesaba ve şifrenin değişim anına bağlı) kendi sayacını kullanır; çerez hiçbir adımı atlatmaz. Kod adımı ve yeniden doğrulama 24.12.2026'da aynı yolla ayrıldı (G-110). **Kalan:** sahibin hiç giriş yapmadığı yeni tarayıcı pencere boyunca bekler; aynı çıkış IP'sini paylaşan biri IP sınıfını doldurabilir; sayaçları elle sıfırlayan operatör komutu yok; sınır değerleri üretim trafiğiyle ölçülmedi | [43-api](docs/43-api.md) §10, [56](docs/56-guvenlik-kanit.md) AUT-02 | 5 | S | 5 | Ö1 | ADM-13 |
| G-106 | Panel üretimde SSO ayarı olmadan başlamıyor (21.12.2026'da bulundu): `loadAdminConfig` bütün `ADMIN_OIDC_*` değerlerini zorunlu tutuyor. Şifreli giriş ana yol olduğu hâlde (Karar 30) kurumsal OIDC istemcisi girilmeden panel açılamıyor; sunucuda şifreli giriş kullanılamaz. **Yapılacak (ADM-14 içinde, yazılıyor):** OIDC değerlerinin hepsi boşsa SSO kapalı sayılır ve panel başlar; yalnız bir kısmı girilmişse süreç yine durur (EXC-01); SSO uçları `sso-disabled` döner; giriş öncesi `GET /admin/v1/auth/methods` ucu panele hangi yolların açık olduğunu söyler. **Yapıldı (21.12.2026, ADM-14):** altısı boşsa panel SSO'suz başlar, yarım ayar süreci durdurur; panel SSO kapalıyken şirket hesabı düğmesini çizmez (admin-sso-off.int, 4 test) | [infra/prod](infra/prod/README.md) §3, kod incelemesi | 5 | S | 5 | Ö1 | ADM-14 |
| G-107 | Firma paneli (tesis ya da işletme sahibinin kendi ekranları; sahip 21.12.2026: "hem kullanıcı, hem firma, hem de bizim admin için"). Bugün `apps/` altında ve planlarda yok: işletme sahibi rolü, kendi tesisini ve belgesini yönetmesi, bildirimleri. Görünüm Loopo gibi (açık yüzey, ince çizgili kart, hap düğme; Karar 32). Önce kapsam: hangi işler firmaya açılır, kimlik ve yetki (AZ-01, AZ-02; tesis başına kiracı yalıtımı), sözleşme | Sahip, 21.12.2026 | 4 | XL | 4 | Ö2 **25.12.2026:** kapsam ve kararlar yazıldı ([docs/58](docs/58-firma-paneli.md), Karar 41, PAZAR §14). İlk dilimin (F1) veritabanı (0095), API'si, bildirimi ve testleri bitti; **bayrağı kapalı (`business.enabled`)**. **26.12.2026: F1 bitti** (site `/isletme` ekranları, panel A-26 İşletmeler, sunucu izninin kodu, örnek veri, tarayıcıda gezme). **F2 de bitti** (bilgi, fotoğraf ve belge önerileri; 0096). Kalan: F3 (ekip, bildirime yanıt, sayılar, rozet) | F3 |
| G-108 | Giriş yollarının anahtarları panelden ve panelde Google ve Apple ile giriş (ADM-16; Karar 33). **Yapıldı (21.12.2026; migration 0067, 0068):** A-16'da Google, Apple ve SMS (Netgsm, İleti Merkezi) anahtarları zarf şifrelemesiyle saklanır, bir daha gösterilmez (son 4 karakter), yalnız admin ve yeniden doğrulamayla değişir, denetim kaydına değer yazılmaz; deneme SMS'i yöneticinin kendi numarasına; A-01'de "Giriş yolları" kartı. Google ve Apple yalnız ilk adım (state, nonce; Google'da PKCE), ardından doğrulayıcı kodu (AUT-01); hesap yalnız var olan yerel hesaba, doğrulanmış e-posta ya da önceki bağla eşleşir, yeni hesap açılmaz. A-21'de bağlı hesaplar ve bağı kaldırma. Kalan: üretimde anahtarların girilmesi (sahip), Apple'ın özel ağdaki dönüş adresini kabul edip etmediği (**doğrulanamadı**), Google'ın kendi sayfasıyla uçtan uca deneme (yalnız sahte sunucuyla sınandı), SMS gönderim hatalarının panelde listesi (ADM-10), site ve mobilde aynı girişler (G-69) | Sahip, 21.12.2026 | 5 | L | 5 | Ö1 | ADM-16 |
| G-109 | Kurumsal SSO ile giriş (`POST /admin/v1/auth/oidc/start`) panelde düğmesiz (24.12.2026, Codex 7 D7-04 ile sıkılaşan kapsam testi buldu): giriş ekranında şifre, telefon, Google ve Apple var; kurumsal OIDC yalnız yeniden doğrulamada kullanılıyor. **Yapıldı (25.12.2026; Karar 39):** "Şirket hesabıyla giriş yap" düğmesi yalnız kurumsal sağlayıcı bağlı kurulumda çizilir. Sağlayıcı girilmemişse düğme yok ve uç `403 sso-disabled` döner; bu bilgisayardaki deneme sağlayıcısı giriş ekranında görünmez | Codex 7, D7-04 | 2 | S | 5 | Ö4 | Yapıldı |
| G-110 | Panel ekranlarının ve arkasındaki uçların güvenlik incelemesi (Codex 7'nin yapmadığı bölüm) — **bitti (24.12.2026, 0073)**: belge doğrulamada dört göz açığı, rol talebi ve oturum yenileme, kod sayacıyla kilitleme, denetim kaydında istemci adresi ve kişisel veri, bozuk metin girdisi, görsel ve dosya sınırları, kuyruk komutları, CSV ve talep haritası düzeltildi; bütün yönetim uçları için rol, CSRF, yeniden doğrulama, girdi ve iptal matrisi testi eklendi | [Denetim raporu](UYGULAMA_DENETIM_RAPORU.md) §27 | 5 | L | 5 | Ö1 | ADM-01…03 sonrası |
| G-111 | Sunucuda işletim sistemi sınırı (FIL-02, OPS): süreç başına ayrı sistem kullanıcısı ve ortam dosyası, yalnız root'un yazabildiği kod dizini, görsel işleme için çekirdeğin koyduğu ağ ve bellek sınırı (ör. ayrı systemd birimi). Bugün görsel süreci Node izin modeli, piksel sınırı ve 100 ms'de bir bellek ölçümüyle sınırlı; bunlar yerel çözücüyü bağlayan bir yalıtım değildir. **Sahip onayı gerekir:** sunucu düzeni değişir. Öneri: panelden dosya yükleme canlıya açılmadan önce yapılır | §27, [infra/prod](infra/prod/README.md) | 4 | M | 5 | Ö2 **Kod bitti (25.12.2026; Karar 40):** süreç başına ayrı kullanıcı, systemd birimleri ve ağsız görsel birimi `infra/prod/setup.sh` içinde; gerçek systemd ile CI'da denendi (`prod-units`, CI koşusu 51839572628, `e4c5c91`). **Sunucuda uygulanmadı:** geçişi sahip isterse yapılır | Sahip isteyince |
| G-112 | Panelden kayıt açılmadan önce bir eksik (AUT-04): onay sayfası, hesabı açarken seçilen şifreyi yeniden sormalı; böylece hesabı yalnız başvuruyu yapan kişi etkinleştirir. **Yapıldı (25.12.2026, 0094; Karar 39):** onay sayfası şifreyi sorar; yanlış şifre bağlantıyı harcamaz, bağlantı başına saatte 5 deneme. Kayıt üretimde kapalı kalır; alan adı girilince açılır | §27 | 3 | S | 4 | Ö2 | Yapıldı |
| G-113 | Yanlış yüklenen kanıt belgesi kaldırılamıyor; arşivlenmiş tesisin fotoğrafı değiştirilemiyor (409). **Yapıldı (25.12.2026, 0093; Karar 38):** kanıtı yalnız yönetici, yeniden doğrulama ve gerekçeyle siler (A-04 Medya); kullanımdaki belge silinmez, satır ve denetim kaydı kalır, 24 aydır kullanılmayan kanıt kendiliğinden silinir. Arşivlenmiş tesisin fotoğrafının değişmemesi (409) bilinçli karardır | §27 | 2 | S | 4 | Ö3 | Yapıldı |
| G-114 | Aday tesisleri kurala göre kendiliğinden toplama — **bitti (24.12.2026, 0076; A-22; denetim raporu §30)**; gerçek Overture verisi henüz yüklenmedi, sunucuya kurulmadı (sahip, 24.12.2026: satın aldığı WordPress eklentisinin mantığı bizim sisteme çevrilsin). Kural (kaynak, bölge, tür, sınır, aralık) → zamanlanmış iş → tekrar ayıklama → **aday havuzu** → panelde "Taslağa dönüştür" ya da "Reddet". Kendiliğinden yayın yok: aday yalnız araştırma ipucudur, elle doğrulanmadan kayda dönüşmez (PRD AC3, İL-11). Kaynak bağdaştırıcısı ayrı durur; ilk kaynak Overture Places (docs/10 B2.5). Eklentinin kodu depoya alınmaz (lisans) | Sahip, docs/10 B2.10 | 4 | L | 4 | Ö1 | ADM-17 |
| G-115 | Sağlayıcı katmanı (ADM-18): Viator, Nuitée, Expedia ve ileride trivago için tek arayüz. Sağlayıcı başına hak kaydı (saklama, karşılaştırma, AI'ye verme), açma kapama düğmesi, süre ve kota sınırı, "şu saatte bakıldı" bilgisi, tesis ile sağlayıcı ürününü editörün eşlemesi, dönüşüm bildirimi. Teklif planın yanında ayrı kutuda durur; sıralamaya, kataloğa ve LLM'e girmez (İL-11, HUK-14). Sahte sağlayıcıyla testli yazılır; gerçek hesap gerekmez — **backend ve panel bitti (24.12.2026, 0077; A-23; denetim raporu §31)**. Kalan: teklif kutusunun sitede gösterimi (site kapsam dışı) ve ikinci sağlayıcı (G-116) | PAZAR §13 | 4 | L | 4 | Ö1 | ADM-18 |
| G-116 | Otelde canlı fiyat: Nuitée Connect (eski LiteAPI) bağdaştırıcısı. Deneme anahtarı ücretsiz ve kartsız; hesabı sahip açar. Önce ölçülür: Sapanca, Kartepe ve İğneada'da kaç otel var. Şart sayfası, TL ve Türkiye'ye ödeme sorulur **[HUKUK-UZMAN]** | PAZAR §13, docs/10 A8 | 4 | M | 4 | Ö2 | ADM-18 sonrası (sahip hesabı bekliyor) |
| G-117 | Tesisin kendi stokunu bağlaması: kanal yöneticisi (HotelRunner gibi) üzerinden müsaitlik. Ortaklık başvurusu ister | PAZAR §13 | 3 | L | 3 | Ö4 | Firma paneli (G-107) ile |
| G-118 | Bildirim kayıtlarının saklama süresi yok: bildirenin kimliği hesap silinince düşer, ama açıklama metni ve anahtarlı özet (`reporter_rate_key`) kayıtta kalır. **Yapıldı (25.12.2026, 0093; Karar 38):** kişisel bölüm çözümden 12 ay sonra silinir, resmî yazı 10 yıl kalır; süreler avukata soruldu **[HUKUK-UZMAN]** | §32 | 3 | S | 4 | Ö2 | Yapıldı |
| G-119 | Bekleme listesinden gönderilen davet e-postası ticari elektronik ileti sayılır mı? Bugün işlem iletisi gibi gider: kişi listeye kendi yazıldı, iletide tanıtım yok. Sayılırsa yalnız tanıtım izni verenlere gönderilmeli **[HUKUK-UZMAN]**. **Uygulama (25.12.2026; Karar 38):** kişinin isteğine tek yanıt; formda ve iletide başka ileti gönderilmediği ve silme süresi yazar. İlk gerçek davetten önce avukata sorulmalı | §33 | 3 | S | 5 | Ö1 | Avukat görüşü |
| G-120 | Destek için e-posta adresinin açılması: hukuki sebep, aydınlatma metnindeki karşılığı ve kişiye haber verilip verilmeyeceği sorulmalı **[HUKUK-UZMAN]**. **Yapıldı (25.12.2026, 0093; Karar 38):** yalnız yönetici açar, gerekçe yazar; kişiye aynı anda uygulama içi bildirim gider ve aydınlatma metni bunu anlatır | §34 | 3 | S | 5 | Ö1 | Yapıldı |
| G-121 | AI bütçesinin sayıları ve üst sınırları öneri: günde 15, ayda 300 dolar; ziyaretçiler günde 3 dolar; üst sınır günde 1.000, ayda 10.000 dolar. **Karar (25.12.2026; Karar 39):** sayılar kabul edildi. Model fiyatına dört göz konmadı: bütçeyi de tek yönetici değiştirir, yalnız fiyata konan ikinci onay koruma sağlamaz. Korumalar: yeniden doğrulama, gerekçe, kaynak adresi, denetim kaydı ve sağlayıcının kendi hesabındaki aylık sınır (panelin Bütçe sekmesi bunu söyler) | §35, 42 §10 | 3 | S | 5 | Ö2 | Karar verildi; anahtar girilirken sağlayıcı hesabına da sınır |
| G-122 | ADM-04, 05, 06, 08, 09, 11, 12, 17 ve 18 ekranlarının ve arkasındaki uçların güvenlik incelemesi — **bitti (25.12.2026, 0084)**: 11 güvenlik bulgusu (hepsi düşük ya da orta) ve 7 sağlamlık eksiği düzeltildi; oturumsuz birinin veri okuyabildiği ya da değiştirebildiği bir açık bulunmadı | [Denetim raporu](UYGULAMA_DENETIM_RAPORU.md) §38 | 4 | M | 5 | Ö2 | — |

#### 1.3 Web (tanıtım sitesi ve uygulama)

| No | Eksik | Kaynak | Fayda | Maliyet | Uyg. | Öncelik | Dilim |
|---|---|---|---|---|---|---|---|
| G-50 | Tasarım sistemi, koyu tema, landmark, 44 px dokunma alanı, geniş ekran düzeni. **Bitti (25.12.2026).** `app/site/site.css`; Karar 29 paleti, kalın yazı yok | Y-02, D-01, D-02, D-07 | 5 | L | 5 | Ö1 | W-1 |
| G-51 | Ana sayfa: değer önerisi, cümle kutusu, girişliyse "Devam eden planın". **Bitti (25.12.2026).** Girişliyse "Devam eden planların" görünür; örnek plan gösterilmez, yerine bölge kartları var | Y-03, O-09, U-01, A-01 | 5 | M | 5 | Ö1 | W-1, W-2 |
| G-52 | Giriş: bağlantı sayfası, OIDC düğmeleri, girişten sonra yönlendirme, yanlış kod mesajı; fotoğraflı sayfa kalıbı yapıldı (20.12.2026, `@travel/auth-layout`; giriş, bağlantı, izin onayı, abonelikten çıkış ve panel girişi; panelde "Giriş yap", "Kayıt ol" ve "Şifremi unuttum" görünümleri ve birezerve markası 20.12.2026). **Bitti (25.12.2026).** Girişten sonra gelinen sayfaya dönüş, yanlış kod ve yanlış davet kodu açıklaması, bekleme listesi bağlantısı, Google ve Apple ile giriş ve var olan hesaba bağlama (yerel taklit sağlayıcıyla denendi). Google ve Apple düğmesi, anahtarları sahip girince görünür | K-02, Y-04, O-05, U-10, U-11 | 5 | M | 5 | Ö1 | W-1 |
| G-53 | Radar formu, sonuçlar, plan detayı, paylaşılan plan. **Bitti (25.12.2026).** "Grupla planla" plandan ve tesisten yeni plan açar ya da var olan planın oylamasına ekler (W-4) | K-01, U-02…U-05, P8 | 5 | L | 5 | Ö1 | W-2, W-3 |
| G-54 | Tesis detayı: iletişim, konum, hava, fotoğraf, "Bu bilgi yanlış", "o hafta sonu açık" rozeti. **Bitti (25.12.2026).** Onaylı fotoğraflar siteye iki küçük boyla (`GET /v1/photos/…`) gelir; konum dış harita bağlantısıdır, sayfa içi harita W-7 | K-03, O-01, O-02, O-06, Y-07, A-03 | 5 | M | 5 | Ö1 | W-3 |
| G-55 | Web önbelleğinin yayında yenilenmesi (eski tarih sorunu). **Bitti (25.12.2026).** Süreç içi 30 saniyelik kesin süre; yayından kalkan tesis en geç yarım dakikada siteden kalkar | Y-01 | 5 | S | 5 | Ö1 | W-1 |
| G-56 | Grup planı ekranları ve davet (`/j`). **Bitti (25.12.2026).** Planlarım, plan (Özet, Üyeler, Oylama, Karar, Maliyet, Program, Getirilecekler, Ayarlar), davet, misafir dönüşü, cihaz bağlama, hesaba bağlama ve kayıt birleştirme. Programda gün batımı ve listede hava önerisi yok; birleştirme isteği zildeki bildirimden açılır (0090, W-6) | K-01, K-02, U-13…U-22 | 5 | XL | 5 | Ö1 | W-4 |
| G-57 | Masraf ve hesaplaşma. **Bitti (25.12.2026).** Masraf ekleme (eşit, paylı, tutarla; birden fazla ödeyen), düzenleme, silme, değişiklik geçmişi, olası mükerrer uyarısı, tablo olarak indirme; kim kime ne kadar, "Gönderdim / Aldım / Almadım / Geri al", IBAN'ı göster (bayrak kapalı), uygulamasız üyeye borç bağlantısı | U-23, U-24 | 5 | L | 5 | Ö1 | W-5 |
| G-58 | Hesap, bildirimler, çerez bandı, silme, dışa aktarma. **Bitti (25.12.2026).** `/hesap` beş bölüm: Profil, Tercihler ve izinler, Ödeme bilgisi, Şifre ve cihazlar, Veri ve silme. Zil ve `/bildirimler`. Kullanım verisi izni yalnız girişli kişiye sorulur: girişsiz ziyaretçiden izin gerektiren kayıt alınmaz **[HUKUK-UZMAN]** | U-25…U-27, P8 | 4 | L | 5 | Ö1 | W-6 |
| G-59 | Harita. **Bitti (25.12.2026, migration 0091).** Arama sonucunda, plan ayrıntısında, paylaşılan planda, tesis listesinde ve tesis sayfasında harita; hesabıyla arayan kendi aramasında menzil alanını da görür. Altlık kendi dosyamızdır (OpenStreetMap; kıyı, göl, il sınırı, ana yol, yerleşim), dışarıya istek gitmez. Misafir ve grup aramasında yalnız yerler görünür (alan çıkış noktasını ele verir). Sokak ayrıntılı harita K6 kararını bekler | RAD-10, P8 | 4 | L | 4 | Ö2 | W-7 (K6 kararı) |
| G-60 | Yasal sayfalar (aydınlatma, gizlilik, çerez, koşullar) | Y-06 **[HUKUK-UZMAN]** | 5 | S | 3 | Ö1 | **Yapıldı (25.12.2026, 0093; Karar 38):** beş sayfa gerçek süreler, hukuki sebepler ve başvuru yoluyla yazıldı; `/iletisim` yeni. Veri sorumlusu panelden girilir. Envanter ve politika: [57](docs/57-kvkk-envanteri.md). **Yarım:** avukat incelemesi ve sahibin gireceği kimlik bilgisi |
| G-61 | Bekleme listesi ve davet şartının açıklanması. **Bitti (25.12.2026).** | Y-05, U-12 | 4 | S | 5 | Ö1 | W-1 |
| G-62 | Hata sayfaları (404 başlığı, 503). **Bitti (25.12.2026).** | D-03, D-04 | 2 | S | 5 | Ö1 | W-1 |
| G-63 | `/v1/me` çift çağrısı. **Bitti (25.12.2026).** Oturum çerezi yoksa hiç çağrılmaz | D-05 | 1 | S | 5 | Ö1 | W-1 |
| G-64 | Çelişkili metinler, liste kullanılabilirliği. **Bitti (25.12.2026).** Site baştan sona "sen" der; ad ve ilçe araması, gruplu özellikler, önceki sayfa. Sonuç sayısı yok (API vermiyor); grup planı, masraf ve hesap uçlarının hata metinleri de "sen" diyor (W-4); e-posta şablonları da (W-6) | O-03, O-04 | 3 | S | 5 | Ö1 | W-1, W-3 |
| G-65 | Meta, favicon, manifest, `robots.txt`, `sitemap.xml`, bölge sayfaları, SEO ve GEO. **Bitti (25.12.2026, migration 0092).** Bölge sayfaları, "Nasıl çalışır", yapılandırılmış veri (Microdata), paylaşım görseli. Arama motorlarına açılış panelden bir bayrakla yapılır ve kapalı gelir: kapalıyken her sayfa `noindex`, site haritası yok. Sahip açık betada açar | O-10, U-41, U-45, P8 | 4 | M | 5 | Ö2 | W-9 |
| G-66 | e2e testleri ve WCAG 2.2 AA. **Bitti (25.12.2026).** Gerçek Chrome'da 12 test (`tools/e2e`, `pnpm test:e2e`, CI'da her itişte): arama, harita, giriş, grup planı (iki tarayıcı), masraf ve borç, oturum çerezi, betik denemesi; 34 sayfada erişilebilirlik denetimi. **Test edilmedi:** ekran okuyucu, Safari, gerçek telefon | W-8, P14 | 4 | L | 5 | Ö2 | W-8 |
| G-67 | AI işlem kaydı ekranı (U-30). **Bitti (25.12.2026).** Plan → Karar → "Yapay zekânın bu planda yaptıkları": kim istedi, ne gönderildi, paylaşıldı mı, kim geri aldı; kapatma plan ayarlarında | G-02 | 4 | S | 5 | Ö1 | W-4 |
| G-68 | İngilizce | PLT-02, P8 | 2 | M | 5 | Ö3 | W-9 sonrası |
| G-69 | **Bitti (25.12.2026, migration 0089).** E-posta ve şifreyle giriş ilk sırada, "Şifresiz gir" yanında; "Kayıt ol" ve "Şifremi unuttum" ekranları. Kayıt ve unuttum aynı yoldur: e-posta kodu, sonra yeni şifre (en az 15 karakter); ayrı sıfırlama bağlantısı yok, çalınacak belirteç de yok. Yeni şifre öbür cihazları kapatır ve e-posta gönderir. IBAN, veri dökümü ve silme şifreyle açılan oturumda ayrıca kod ister. Panelden kapatılır (A-15). Yeni paket yok. **Kalan:** daha büyük sızmış şifre listesi (PWD-03, sahibin indirme ve lisans kararı), sunucuda ölçüm (PWD-04). İlk istek: Parolalı klasik giriş (sahip kararı, 20.12.2026; kod girişinin yerine ya da yanına): e-posta + parola, kayıt, e-postayla tek kullanımlık şifre sıfırlama bağlantısı, yeni parola ekranı. Güvenlik: PWD (NIST 800-63B-4: en az 15 karakter ya da MFA'lı 8, sızmış parola listesi çevrimdışı, kompozisyon kuralı yok), AUT-03 (sıfırlama belirteci kullanıcıya, amaca ve süreye bağlı; önce tüketilir, oturumlar düşer), AUT-02 (dağıtık deneme, başkasını kilitleyememe), PWD-04 (argon2id, maliyet sürümü), hız sınırı, hesap var/yok sızdırmayan yanıt. Hazır kod (tarandı, 20.12.2026): sahibin başka bir projesinde testli parola modülü (NFKC, 15–128 karakter, kompozisyon kuralı yok, zxcvbn ile çevrimdışı sızmış/yaygın parola kontrolü, kontrol çalışmazsa reddeder, Argon2id 19 MiB t=2 p=1, eski profilde yeniden hash, eşzamanlı hash sınırı, bilinmeyen hesapta sahte hash) ve kuyruklu sıfırlama bağlantısı akışı; Prisma'dan Kysely/ham SQL'e uyarlanır. Argon2id Node 26'nın yerleşik `node:crypto` modülüyle yapılabilir (yeni paket gerekmez); zxcvbn paketleri yerel depoda yok, indirme izni gerekir | Sahip, 20.12.2026 ("giriş, kayıt, şifremi unuttum hepsi olsun") | 5 | L | 5 | Ö1 | W-1 (yeni dilim, panel sekmelerinden sonra) |

#### 1.4 Mobil

| No | Eksik | Kaynak | Fayda | Maliyet | Uyg. | Öncelik | Dilim |
|---|---|---|---|---|---|---|---|
| G-80 | Expo uygulaması, oturum, alt menü | P9 | 5 | XL | 4 | Ö2 | MOB-1…3 |
| G-81 | Push istemcisi ve izin akışı | M-01, P9 | 4 | M | 4 | Ö2 | MOB-4 (sağlayıcı kararı) |
| G-82 | Derin bağlantılar (`/j`, `/p`, `/giris/baglanti`) | M-02 | 5 | S | 4 | Ö2 | MOB-2 |
| G-83 | Çevrimdışı plan ve acil kart | A-16, M-03, P9 | 4 | M | 4 | Ö2 | MOB-6 |
| G-84 | Dönüş saati bekçisi | A-17 | 3 | M | 3 | Ö4 | Karar |

#### 1.5 Karar bekleyen ve ertelenen

Hiçbiri düşürülmedi. Her biri bir karar ya da dilim kimliğine bağlı.

| No | Eksik | Kaynak | Öncelik | Bağlı karar |
|---|---|---|---|---|
| G-90 | Grup asistanı (yalnız çağrılınca konuşan) | A-10 | Ö4 | PRD Won't: grup sohbeti |
| G-91 | Yakıt, köprü ve otoyol payı | A-13 | Ö4 | **[HUKUK-UZMAN]** ücretli yolcu taşıma |
| G-92 | Arabasız radar | A-19 | Ö4 | PRD Won't: toplu taşıma |
| G-93 | Ulaşım önerisi (yalnız affiliate) | AKILLI §8, P11 | Ö4 | Karar 1 (5. bölüm) |
| G-94 | Fiyat değişikliği bildirimi yerine tazelik bildirimi | AKILLI §8, P13 | Ö4 | Karar 2 |
| G-95 | Kanıttan masraf (fiş) | A-07, P7 | Ö4 | Karar 3; PRD Won't |
| G-96 | Yorumlar | P12 | Ö4 | K10 |
| G-97 | Platform içi rezervasyon ve ödeme, dinamik paket, ücretli üyelik | P13 | Ö4 | K5, K11; CLAUDE.md ertelenenler |
| G-98 | Kendi MCP sunucusu ve sohbet uygulamaları | P11 | Ö4 | Skift testi riski (DUNYA §7) |
| G-99 | P14–P15'teki diğer maddeler (kurumsal hesap, canlı konum, GPX, referral…) | P14, P15 | Ö4 | K11 |
| G-104 | Telefonla giriş (numara + SMS kodu) ve Apple ile giriş; giriş ekranlarında seçenek olarak. Panelde ikisinden sonra da doğrulama kodu adımı zorunlu kalır (AUT-01). **Panelde telefon yapıldı (ADM-15, 21.12.2026; migration 0066):** numara + 6 haneli SMS kodu (5 dakika, tek kullanım, en çok 5 deneme, yalnız özeti saklanır), ardından doğrulayıcı kodu; numara bağlı olsun olmasın aynı yanıt. Numarayı şimdilik yalnız operatör komutu bağlar (`admin-local set-phone`). Yerelde SMS dosyaya yazılır; üretimde SMS sağlayıcısı seçilene kadar kapalı (`ADMIN_PHONE_LOGIN=false`, K9). **ADM-16 (21.12.2026):** SMS sağlayıcısı (Netgsm ya da İleti Merkezi) panelden girilir ve hazır olunca telefonla giriş açılır (`ADMIN_PHONE_LOGIN` artık varsayılan açık; sağlayıcı hazır değilse 403 `phone-disabled`); panelde Apple ile giriş yazıldı (G-108). Kalan: üretimde SMS anahtarları, Hesabım'da numara ekleme, SMS hatalarının panelde görünmesi, site ve mobilde telefonla ve Apple ile giriş, Apple geliştirici hesabı (sahip). Güvenlik: AUT-02 (kod denemesi ve gönderim sınırı), RES (SMS maliyet sınırı), TOK (state, nonce, PKCE; hesap `sub` ile eşlenir) | Sahip, 21.12.2026 | Ö2 | Karar 31; K9 (SMS sağlayıcısı); Apple geliştirici hesabı (sahip) |

### Varsayım
- Maliyetler tek geliştirici için kaba tahmin.

### Açık soru
- BE-A ve ADM-10/11/12 docs/53'e eklendi (sahip kararı, 18.12.2026; Karar 4). Diğer yeni dilim kimlikleri (LED-06/07, RAD-13, GRP-15, WX-02/03, AI-05/06) Ö2 ve Ö3 sırası geldiğinde sahip onayıyla eklenir.

---

## 2. Dilim sırası

### Öneri

| Sıra | Dilim | İçerik (G) | Not |
|---|---|---|---|
| 0 | Codex 3. tur denetimi | — | İstem hazır; bulgular önce kapanır |
| 1 | BE-A | G-01, G-02, G-03, G-04 | Backend kapsamı; ekranlardan önce |
| 2 | ADM-S | G-30 | — |
| 3 | ADM-07 | G-31 | — |
| 4 | ADM-10 | G-07, G-32, G-16 | Arka plan işlerinin görünmesi; **bitti (uçlar 23.12.2026, ekranlar 24.12.2026)** |
| 5 | ADM-01…03 | G-29, G-33, G-34, G-35, G-12 (alan) | Pilot veri girişi; **bitti (24.12.2026)** |
| 6 | ADM-06, ADM-09 | G-38, G-39, G-05 | ADM-06 **bitti (24.12.2026)**, ADM-09 **bitti (25.12.2026)** |
| 7 | ADM-04, 05, 08, 11, 12 | G-36, G-37, G-40, G-41, G-42, G-08, G-09 | ADM-04 ve ADM-05 **bitti (24.12.2026)**; G-114 (ADM-17) ve G-115 (ADM-18, ilk sağlayıcı Viator) **bitti (24.12.2026)**; ADM-08, ADM-11 ve ADM-12 **bitti (25.12.2026)**; bu sıradaki dilimlerin hepsi bitti |
| 8 | W-1 | G-50, G-52, G-55, G-61, G-62, G-63, G-64, G-06, G-51 (kabuk) | Tasarım sistemi ve kırık bağlantılar; **bitti (25.12.2026)** |
| 9 | W-2, W-3 | G-51, G-53, G-54, G-23 | Radar ve tesis; **bitti (25.12.2026)** |
| 10 | W-4, W-5 | G-56, G-57, G-67 | Grup ve masraf; **bitti (25.12.2026)** |
| 11 | W-6 | G-58, G-60 | Ekranlar **bitti (25.12.2026)**; yasal metinler hukuktan |
| 12 | Ö2 backend | G-10, G-11, G-12, G-13, G-14, G-15, G-24 | **bitti (25.12.2026)**; G-24'te sahibin Viator anahtarı kaldı |
| 13 | W-7, W-8, W-9 | G-59, G-66, G-65 | **bitti (25.12.2026)** |
| 14 | MOB-1…7 | G-80…G-83 | — |
| 15 | Ö3 | G-17…G-22, G-68 | G-17…G-22 **bitti (25.12.2026)**; G-68 (İngilizce) açık |
| — | Ö4 | G-43, G-84, G-90…G-99 | Karar gelince sıraya girer |

### Doğrulanmış
- Sahibin kapsam kararına göre bu oturumun işi backend, arka servisler ve AI. Sıra 0–1 ve 12 bu kapsamda.
- Yönetim, web ve mobil dilimleri ayrı onayla başlar.

### Varsayım, Açık soru
- Yok.

---

## 3. Platform başına kısa durum

Ayrıntı: [PLATFORM_VE_SERVIS_ESLESMESI.md](PLATFORM_VE_SERVIS_ESLESMESI.md) §5.

| Platform | Hazır | Açık eksik sayısı (G) | İlk iş |
|---|---|---|---|
| Backend | 148 site ucu ve 192 yönetim ucu (26.12.2026; yirmi altısı firma panelinin, bayrağı kapalı) | 2: G-24 (sahibin Viator hesabı), G-116 (sahibin Nuitée hesabı) | Sunucu işleri: G-100, G-102, G-111 (kodu hazır) |
| Arka servis | 37 kuyruk, 26 zamanlanmış iş (25.12.2026, kodda); durumu, geçmişi ve komutları panelde (A-14, 24.12.2026); AI servisinin sağlığı ve dış bağlantıların durumu da görünür (25.12.2026) | — | G-07 (bitti, 25.12.2026) |
| AI | Cümleden arama, plan anlatımı, karar özeti, tesis soruları, rezervasyon metnini okuma; eval kapısı, bütçe, işlem kaydı ve kapatma anahtarları (25.12.2026) | G-121 (bütçe sayıları) | Sağlayıcı anahtarı ve KVKK görüşü (sahip) |
| Yönetim | 192 işlemin 191'i panelde (26.12.2026); biri bilerek panel dışı; 25 menü sayfası | Sahip kararı bekleyenler: yok; sıradaki iş G-107'nin F3 dilimi | Kararlar |
| Web | 49 sayfa, 137/148 uç; kalan 11'i bilerek site dışı (26.12.2026) | G-68 (İngilizce); G-60'ın metinleri; sokak ayrıntılı harita (K6) | — |
| Mobil | Yok | 5 (G-80…G-84) | MOB-1 |

---

## 4. Belgeler arası çelişki ve tekrar

### Doğrulanmış

| No | Çelişki | Nerede | Öneri |
|---|---|---|---|
| Ç-1 | Splitwise Itemize tarihi 16.10 ↔ 14.10.2026 | PAZAR ↔ docs/20 ve basın | PAZAR 14.10 olarak düzeltilsin |
| Ç-2 | Tatilsepeti'nde tüketici AI asistanı "bulunamadı" ↔ Tassis var | PAZAR §5.3 | Not düşülsün |
| Ç-3 | TCDD "araştırılamadı" ↔ açık API yok, "Boş Yer Takip" var | docs/10 §B5.2 | Güncellensin |
| Ç-4 | MCP önceliği ↔ ChatGPT'nin seyahat uygulamalarını sık devre dışı bırakması | PAZAR P11 | Risk notu eklensin |
| Ç-5 | Sahibin örnek listesi (fiyat bildirimi, ulaşım, rezervasyondan takvim) ↔ ertelenenler ve PRD Won't | AKILLI §8 | Karar 1–3 |
| Ç-6 | Kanıttan masraf ↔ PRD "Fiş fotoğrafı (W)" | AKILLI A-07 | Karar 3 |
| Ç-7 | CLAUDE.md "Bu aşama yalnızca araştırma ve dokümantasyon" ↔ 11.12.2026'dan beri kod yazılıyor (sahip onayıyla) | CLAUDE.md kural 1 | Karar 7 |
| Ç-8 | Yönetim sözleşmesinde AI kaydı ve entegrasyon uçları yok (sistem, gönderim ve rapor uçları 23.12.2026'da eklendi) ↔ `yonetim-paneli` kuralı | docs/43-openapi-admin | ADM-10/11/12 |

**Tekrar:** Beş belge bilerek ayrıldı:
- PAZAR fiyat, iş modeli ve Türkiye pazarını;
- denetim bugünkü ekranları;
- bu beş belge ekran, AI, platform ve plan boyutunu ele alıyor.

Kesişen maddeler (P6 hava, P7 AI etiketi, P9 çevrimdışı) "genişletme" diye işaretlendi.

### Varsayım
- Bu turda mevcut belgeler (PAZAR, docs/10, docs/20, docs/30, docs/53, CLAUDE.md kuralları) değiştirilmedi. Düzeltmeler sahip onayıyla yapılacak.

---

## 5. Sahipten beklenen kararlar

Önerilen seçenek ilk sırada.

| No | Karar | Seçenekler |
|---|---|---|
| 1 | Ulaşım önerisi | (a) Ertele; MVP'de yok. (b) Yalnız affiliate yönlendirme (FlixBus, Ferryhopper), ifşayla **[HUKUK-UZMAN]**. **Karar verildi (20.12.2026): (a)**, önerilen seçenek; sahip kalan kararlarda önerilenin uygulanmasını istedi |
| 2 | "Fiyat değişikliği bildirimi" | (a) Yerine gözlem tabanlı tazelik bildirimi ("tesis yeni fiyat bildirdi"). (b) Fiyat izleme; fiyat karşılaştırma motoru kararını açar. **Karar verildi (20.12.2026): (a)**, önerilen seçenek; sahip kalan kararlarda önerilenin uygulanmasını istedi |
| 3 | Kanıttan plan öğesi ve masraf | (a) Yalnız plan öğesi (A-07); masraf PRD'deki gibi Won't. (b) Masrafa da uygula. **Karar verildi (20.12.2026): (a)**, önerilen seçenek; sahip kalan kararlarda önerilenin uygulanmasını istedi |
| 4 | Yeni dilimler | **Karar verildi (18.12.2026): (a).** BE-A ve ADM-10/11/12 docs/53'e eklendi; ADM-10, ADM-07'den hemen sonra |
| 5 | Ö1 yenilik seti | (a) A-01, A-03, A-09, A-22 ekranlarla birlikte. (b) Yalnız PRD kapsamı. **Karar verildi (20.12.2026): (a)**; dördü web, mobil ve panel ekranlarıyla MVP'de |
| 6 | Tanıtım sitesi | (a) Aynı Next.js uygulamasında. (b) Ayrı statik site. **Karar verildi (20.12.2026): (a)** |
| 7 | CLAUDE.md "yalnızca araştırma" ifadesi | (a) Sahip güncellesin: "kod yazımı 11.12.2026'da onaylandı". (b) Olduğu gibi kalsın. **Karar verildi (20.12.2026): (a)**, önerilen seçenek; sahip kalan kararlarda önerilenin uygulanmasını istedi. CLAUDE.md sahibin dosyası; değiştirilmedi, sahip günceller |
| 8 | Belge düzeltmeleri (Ç-1…Ç-4) | (a) Ayrı küçük belge işi olarak yapılsın. (b) Bir sonraki pazar araştırması güncellemesinde. **Karar verildi (20.12.2026): (a)**, önerilen seçenek; sahip kalan kararlarda önerilenin uygulanmasını istedi |
| 9 | Yönetim rolleri | (a) Birleşebilir; dört gözde aynı kişi yazıp onaylayamaz. (b) Tek rol. **Karar verildi (20.12.2026): (a)**; bir yönetici birden çok rol alabilir (`admin_role_assignment`, 0060), dört gözde kendi yazdığını onaylayamaz |
| 10 | İş geçmişi | (a) Veritabanında `job_run`, 30 gün. (b) Yalnız BullMQ kaydı. **Karar verildi (20.12.2026): (a)**; G-07 (ADM-10) |
| 11 | Bekleme listesi pazarlama izni için adres doğrulama (Codex denetimi 4, D4-04; 18.12.2026) | **Karar verildi (18.12.2026): (a), uygulandı (migration 0056, `POST /v1/waitlist/marketing-confirmation`, web `/bekleme/onay`). Geri alma yolu da uygulandı (0058, `POST /v1/marketing-unsubscribe/{token}`, web `/eposta/cik`; ret adrese).** Açık soru: bağlantıyla reddetmiş adres bekleme listesine yeniden pazarlama isteğiyle gelirse yeniden onay bağlantısı gitsin mi (şimdilik gitmez)? (a) E-postada onay bağlantısı (çift onay): bağlantı tıklanınca rıza kaydı yazılır ve İYS'ye gider. (b) Rıza hesap açılırken yeniden sorulur; bekleme listesi isteği yalnız hatırlatma olur. **Açık sorunun kararı (20.12.2026):** yeniden pazarlama isteğiyle gelen adrese yeni onay bağlantısı gider; tıklanırsa izin yeniden yazılır (önerilen; sahip kalan kararlarda önerilenin uygulanmasını istedi) **[HUKUK-UZMAN]**. İş: G-28 |
| 12 | Paylaşım kartında dış önbellek gecikmesi (D4-06) | (a) Sıfır: `public, no-cache` ve ETag; önbellek her kullanımda origin'e sorar (uygulandı). (b) Kısa süre (ör. 60 sn) kabul edilir; origin yükü azalır. **Karar verildi (20.12.2026): (a)**, önerilen seçenek; sahip kalan kararlarda önerilenin uygulanmasını istedi |
| 13 | Pazarlama çıkma bağlantısının tekrar kullanımı (Codex denetimi 5, açık soru; 18.12.2026) | (a) Bağlantı bir yıl boyunca adresin güncel iznini kapatır; sonradan verilen yeni izni de geri alır (bugünkü davranış). (b) Bağlantı yalnız yaratıldığı andaki izni kapatır; sonraki izin yeni iletinin bağlantısını bekler. Ek soru: ret kaydı kişisel veri içermeyen bir kaynak ya da ileti referansı taşısın mı? **Karar verildi (20.12.2026): (a)**, bugünkü davranış kalır. Ek soru: evet, ret kaydı kişisel veri içermeyen ileti referansı taşır. İş: G-28 |
| 14 | Admin tasarımı ve Ingot (19.12.2026) | **Karar verildi (19.12.2026):** vurgu rengi A. Orman yeşili (**20.12.2026'da değişti: Okyanus mavisi `#014bae`**, sahip "yeşil kullanma"; giriş sayfası iki sütunlu: solda marka paneli, sağda "Google ile giriş yap"); koyu kenar menü, açık içerik; web ana sayfa araması ikisi birlikte (hap + his çipleri + AI cümle kutusu). Ingot: sahip kullanım izni olduğunu bildirdi ("izin verdim, iznim var"); Loopo kabuğu `apps/admin/components/ingot/` altında. Uygulandı (ADM-S) |
| 15 | Üretim IdP'si ve zero-trust ağ geçidi (ADM-S, docs/53 §3) | (a) Şirket e-postasının bulunduğu sağlayıcının IdP'si (ör. Google Workspace ya da Microsoft Entra); ayrı hesap gerekmez. (b) Ayrı bir IdP (ör. Okta). İkisinde de MFA zorunlu ve ID token'da `amr`/`acr` dönmeli. Yerelde ve CI'da yalnız döngü adresli yerel IdP çalışır; staging/prod bu karar olmadan başlamaz. **IdP kararı verildi (20.12.2026): (a) Google Workspace.** Bağlantı işi G-27. Zero-trust ağ geçidi açık; barındırma kararıyla birlikte sorulur |
| 16 | ADM-S varsayımları | (a) Olduğu gibi kalsın: MFA kanıtı `amr` içinde `mfa` (seçilen IdP'ye göre `ADMIN_OIDC_MFA_AMR` / `ADMIN_OIDC_MFA_ACR` ayarlanır); biten admin oturumu 90 gün, biten SSO girişimi 1 gün sonra silinir (0060). (b) Süreler değişsin. **Karar verildi (20.12.2026): (a)**; Google için MFA ayarı G-27'de |
| 17 | Menü rolleri ile öneri matrisi farkı (A-06, A-13, A-17; [PLATFORM](PLATFORM_VE_SERVIS_ESLESMESI.md) rol matrisi altı) | (a) Sözleşme esas; matris sözleşmeye eşitlenir, A-17 için "kendi kaydım" ucu ADM-07'de eklenir. (b) Matris esas; sözleşmedeki `x-admin-roles` ADM-07'de değişir. **Karar verildi (20.12.2026): (a)**; matris sözleşmeye eşitlendi ([PLATFORM](PLATFORM_VE_SERVIS_ESLESMESI.md)), "kendi kaydım" ucu ADM-07'de |
| 18 | Yazı tipi | (a) Inter. (b) Geist. İkisi de kendi sunucumuzdan sunulur; W-1'den önce Türkçe örnek metinle denenip seçilir. Panel şimdilik sistem yazı tipiyle. **Karar verildi (20.12.2026): (a) Inter**, kendi sunucumuzdan; web W-1'de, admin sonraki admin diliminde geçer |
| 19 | İYS'de düşen eski karar (Codex 6, D6-01; G-26) | (a) Sıra korunur: eski karar başarana dek sonraki bekler; 5 denemeden sonra panelde uyarı ve elle "yeniden dene / geçersiz say" (dört göz). (b) Yeni karar eskisini kendiliğinden geçersiz kılar (`not_applicable`). İYS'nin kendi sıralama kuralı doğrulanamadı **[HUKUK-UZMAN]**. **Karar verildi (20.12.2026): (a)**; iş G-26 |
| 20 | Kesin renk paleti (20.12.2026; sahibin renk paketi: üç arayüzde 111 öneri) | (a) Panelde paketin önerdiği Gece mavisi (indigo `#4756B5`), sitede paketin Okyanus paleti (`#0058C7`); mobilde paketin önerdiği Mercan. (b) Paketin tam önerisi: sitede çam yeşili arama, mercan rezervasyon düğmesi. (c) Başka bir palet. **Karar verildi (20.12.2026): (a).** Palet panelin içine ve giriş ekranlarına uygulandı, seçici ve kullanılmayan 44 palet kaldırıldı (UYGULAMA_DENETIM_RAPORU §15). Sitenin giriş dışındaki sayfaları ve mobil henüz bu palette değil (W-1, mobil dilimi) **Yerine geçti (21.12.2026):** karar 29 (airbnb paletleri). |
| 21 | Panel girişinde yazı ve ölçü (20.12.2026; sahibin gösterdiği referans sayfada başlık kalın, alan ve düğme 48 px) | (a) İnce yazı, 40 px alan ve düğme, küçük marka. (b) Referanstaki gibi kalın başlık, 48 px alan ve düğme, büyük marka. **Karar verildi (21.12.2026): (a)**, sahibin sözüyle: "kalın punto istemiyorum, bu uygulamada yasak". Kalın punto panelde ve sitede kapatıldı; ağırlık en çok 400, fotoğraf üstündeki yazı 300 (EKRAN_VE_DETAY_PLANI §2.2). Aynı gün sahip iki yanda fotoğraflı kartlı düzeni de reddetti; panel girişi tek fotoğraflı düzene geçti |
| 22 | Giriş fotoğraflarında tanınabilir yüz (20.12.2026; sahip yeni düzen için "iki kadın vardı" dediği fotoğrafı istiyor) | (a) Yüzü tanınan fotoğraf kullanılmaz. (b) Sahibin seçtiği fotoğraflarda yüz serbest; kaynak sayfası ve fotoğrafçı yine kataloğa yazılır. **Karar verildi (21.12.2026): (b), yalnız sahibin seçtiği fotoğraf için**, sahibin sözüyle: "bunları kullan", "sana attıklarımı kullan". Fotoğraf `kapida-bavul` (Pexels, cottonbro studio; kaynak sayfası 21.12.2026'da açıldı); iki kişiden birinin yüzü kısmen görünüyor. Diğer fotoğraflar için kural (a) sürer. Pexels Lisansı model izni (release) vermez; ticari kullanım ayrıca bakılacak **[HUKUK-UZMAN]** (`packages/auth-layout/FOTOGRAF_KAYNAKLARI.md`) |
| 23 | Sitenin genel görünümü (20.12.2026; sahibin gösterdiği referans: büyük başlık, sağda fotoğraf kolajı, altında hap biçimli arama) | (a) Aynı yerleşim, ince yazı ve küçük ölçülerle (Okyanus paleti, his çipleri ve AI cümle kutusuyla; TASARIM_ARASTIRMASI §6). (b) Aynı yerleşim, referanstaki gibi kalın ve büyük başlıkla; sahibin 21.12.2026 kararıyla (kalın punto yasak) bu seçenek düştü. **Yerleşim kararı bekliyor.** Kod yazılmadı; ilk ekranın iki seçenekli taslağı: `docs/denetim/2026-12-20/foto-72-web-ana-sayfa-taslak-A-B.jpg` |
| 24 | Panelde ikinci bir şablon (20.12.2026; sahibin sorduğu açık kaynak yönetim paneli şablonu, MIT) | (a) Alınmaz: panelde satın alınmış Ingot UI var; ikinci bir bileşen takımı iki ayrı görünüş ve yeni bağımlılıklar getirir (öneri). (b) Belirli bir ekran için parça alınır; lisans ve kaynak karar kaydına yazılır, indirme izni ayrıca istenir. **Bekliyor** |
| 25 | Site için hazır şablon (20.12.2026; altı şablonun satış sayfasına bakıldı, TASARIM_ARASTIRMASI §7) | (a) Chisfis satın alınır (39 $ Regular; ödeme açılırsa Extended gerekebilir **[HUKUK-UZMAN]**); yalnız gereken sayfalar alınır, Okyanus paletine çevrilir (öneri). (b) Satın alınmaz; aynı yerleşim kendi kodumuzla yazılır. (c) Sojourn paketi (129 $; lisansı en geniş). **Bekliyor.** Ön koşul: depo herkese açık; satın alınan kod açık depoya konmadan önce depo gizli yapılmalı ya da kod ayrı tutulmalı **[HUKUK-UZMAN]**. Satın alma sahibin işidir |
| 26 | Üretim e-posta gönderimi (G-100) | **Karar verildi (20.12.2026): (a)** kendi posta sunucumuz; ek ücret yok, teslim edilebilirlik bizim sorumluluğumuzda. Aktarım yazıldı, DKIM anahtarı sunucuda kuruldu (21.12.2026; [infra/prod](infra/prod/README.md) "E-posta"); sunucudaki aktarıcı yerel döngüden SMTP'yi reddettiği için ileti aktarıcının `sendmail` komutuna verilir (Karar 28). Alan adına SPF, DKIM ve DMARC kayıtlarını sahip girer; girilene kadar iletiler istenmeyen kutusuna düşebilir. Seçilmeyen: (b) işlemsel e-posta sağlayıcısı (API) |
| 27 | Üretim barındırma | **Karar verildi (20.12.2026):** sahibin kendi sunucusu (tek makine, başka projelerle paylaşımlı). İlk kurulum yapıldı ([infra/prod](infra/prod/README.md)); süreçler başlatılmadı, alan adı yönlendirilmedi. Mimari belgedeki CDN, yük dengeleyici ve özel ağ varsayımından sapar; sapma belgelendi |
| 28 | E-postanın sunucudaki aktarıcıya veriliş yolu (21.12.2026; G-100) | **Karar verildi (21.12.2026): (a)** worker iletiyi aktarıcının `sendmail` komutuna verir; sahibin sözü: "Evet, ekle". Sunucudaki aktarıcı yerel döngüden kimlik doğrulamasız SMTP'yi reddediyor; bu yolda paylaşımlı posta sunucusuna dokunulmaz. Uygulama kodunda süreç başlatıldığı için SAST kapısına tek dosyalık, gerekçeli ve süreli bir istisna kaydedildi (`tools/ci-gates/sast-exceptions.json`, bitiş 21.03.2027: kabuk yok, argümanlar sabit, alıcı doğrulanmış adres, çocuk ortamı boş; yedek aracındaki istisnayla aynı tür). Onay yalnız bu dosyayı kapsar; başka istisna ya da kapı değişikliği içermez. Bitiş tarihinde istisna yeniden incelenir. Seçilmeyen: (b) aktarıcıya yalnız yerel döngüde dinleyen ayrı bir giriş (paylaşımlı posta sunucusunun ayarına ek gerektirir) |
| 29 | Kesin renk paleti, ikinci karar (21.12.2026; karar 20'nin yerine geçer) | **Karar verildi (21.12.2026):** mavi yok; sahibin paletler paketindeki `airbnb` paletleri kullanılır. Sahibin sözü: "mavi istemiyorum, Airbnb paletlerini kullan". Panel (yönetim): `#1B1523 #481E33 #872B48 #B08B9E #DCD8E0 #F6F5F9`; site: `#2C1822 #7C2137 #B92847 #F7837C #FCD0CD #FFF8F5`; mobil: `#331421 #801F38 #C5324B #F67971 #FFD5C7 #FFF8F5`. Yeşil yok kuralı sürer. Uygulandı (`4932e00`): panelin içi, panel giriş ekranları, yerel IdP, sitenin giriş belirteçleri; kontrast testleri `packages/auth-layout/test/palettes.test.ts`. Henüz yok: sitenin genel belirteç dosyası (W-1 ile yazılacak) ve mobil uygulama. Yorum: panel menüsü paketin ikinci tonu `#481E33` (koyu bordo); sahip bunu ayrıca söylemedi |
| 30 | Panelde şifreli giriş (21.12.2026; G-103) | **Karar verildi (21.12.2026):** panel girişinde kullanıcı adı ve şifre olacak. Sahibin sözleri: "kullanıcı adı ve şifre neden yok", "normal minimalist bir giriş ekranı". 20.12.2026'daki "SSO kalır, sekmeler eklenir" seçiminin yerine geçer; SSO ikinci yol olarak kalır. Yönetici hesabı olduğu için şifreden sonra doğrulama uygulaması kodu zorunludur (AUT-01, P0); bu güvenlik temelinin gereğidir, ayrıca sorulmadı. Site için parolalı giriş kararı (G-69) değişmedi |
| 31 | Telefonla giriş ve Apple ile giriş (21.12.2026; G-104) | Sahibin sözleri (başka bir oturum üzerinden iletildi): "telefondan olması lazım", "tercih Apple da olması lazım". Okuma (doğrulanacak): giriş seçenekleri arasında telefon numarasıyla ve Apple hesabıyla giriş de olacak; hangi ekranlarda (panel, site, mobil) olacağı söylenmedi. **Sahip girdisi bekliyor:** (a) SMS sağlayıcısı ve hesabı (K9; sağlayıcı seçilmedi, ücret doğrulanmadı), (b) Apple geliştirici hesabı. Apple tarafının şartları (hesap türü, dönüş adresi kuralları) doğrulanmadı. Tek kullanımlık kod SMS'inin izin kaydı gerektirip gerektirmediği **[HUKUK-UZMAN]**. O zamana kadar ekranda iki seçenek yer tutucu olarak gösterilecek, üretim derlemesinde gizli kalacak |
| 32 | Panelin içi Loopo görünümü (21.12.2026; G-107) | **Karar verildi (21.12.2026):** sahibin sözleri, Ingot UI Loopo sayfasının ekran görüntüsüyle: "içerdekileri Loopo'da bakacaksın, değil mi", "bak minimalist admin", "hem kullanıcı, hem firma, hem de bizim admin için"; koyu ve yeşil iç ekran için: "çok kötü içerisi, bu nasıl bir renk". Uygulanan: menü açık (sayfa zemini), içerik beyaz panelde, kartlar ince çizgili; "sorun yok" rozeti yeşil değil gri-mor; panel sistem koyu modda olsa da açık temada açılır (koyu tema yalnız düğmeyle). Renkler Karar 29'daki airbnb paleti; Loopo'nun mavi ve yeşil tonları kullanılmaz (okuma, doğrulanacak). Aynı görünüm kullanıcı sitesine ve firma paneline de gelecek. |
| 33 | Giriş yollarının anahtarları panelden (21.12.2026; G-104, G-108) | **Karar verildi (21.12.2026):** sahibin sözleri: "sen bağla, yanlış yere gitmesin, google apple ve telefon için ok! sonra zaten api ne ise alacağım, admin'e maskeli gireriz, olur biter"; "son hal api bilgileri girmek olsun, panele admin'in göreceği yere koyarsın". Uygulanan (ADM-16): Google, Apple ve SMS sağlayıcısının anahtarları ortam dosyasına değil panelde Entegrasyonlar sayfasına girilir; Genel bakış'ın en üstünde yöneticiye "Giriş yolları" kartı çıkar. Sırlar zarf şifrelemesiyle, ayrı bir ana anahtarla saklanır ve bir daha gösterilmez (yalnız son 4 karakter); yalnız admin rolü, yeniden doğrulama, değer içermeyen denetim kaydı. Google ve Apple yalnız ilk adımdır, ardından doğrulayıcı kodu zorunlu (AUT-01); hesap yalnız panelde kayıtlı e-postayla eşleşir, Google ya da Apple ile yeni hesap açılmaz. SMS sağlayıcısı: Netgsm (OTP paketi; önerilen) ya da İleti Merkezi. **Sahibin yapacakları:** Netgsm aboneliği, OTP paketi, "API kullanıcısı" türünde alt kullanıcı ve onaylı gönderici adı (ya da İleti Merkezi'nde API anahtarı ve hash); Google Cloud'da OAuth istemcisi (dönüş adresi panelde yazılı); Apple Developer üyeliği (yıllık ücretli) ile Services ID, Team ID, Key ID ve .p8 dosyası. Apple dönüş adresi https ve alan adı ister: canlı alan adı açılmadan Apple denenemez. [HUKUK-UZMAN] SMS ve Google/Apple girişinde KVKK aydınlatması ve yurt dışına aktarım. |
| 34 | Panelin adresi ve erişim yolu (21.12.2026; Karar 15'in açık kalan "ağ geçidi" kısmı) | **Karar verildi (21.12.2026):** sahibin sözleri: "alt alan adı ile açılması lazım, yalnız özel ağda, ama kullanıcı ve firmalar girebilsin, onların girişi farklı; admin.birezerve.com olması lazım". Uygulanacak: yönetim paneli `https://admin.birezerve.com` (`ADMIN_PUBLIC_ORIGIN`); bu ad yalnız sunucunun özel ağ adresine çözülür, nginx'te bu site yalnız özel ağ aralığına açıktır (öteki adreslere 403), panel internetten açılmaz. Kullanıcılar ve firmalar herkese açık `birezerve.com` üzerinden kendi ayrı girişleriyle girer (site: G-69; firma paneli: G-107). Sertifika: Let's Encrypt'in HTTP doğrulaması özel adrese ulaşamaz; DNS doğrulaması (TXT kaydı) gerekir. **Doğrulanacak:** alan adının DNS sağlayıcısında otomatik yenileme için API var mı (yoksa her yenilemede TXT kaydı elle girilir); Apple ile girişin özel ağdaki bir adresle çalışıp çalışmadığı (Apple'ın alan adı doğrulaması istenirse çalışmaz). |
| 35 | Site girişinin düzeni (23.12.2026) | **Karar verildi (23.12.2026):** sitenin girişi ve öbür beş fotoğraflı sayfası panelin kartlı düzenine geçti; ekran görüntüleri gösterildi, sahibin sözü: "Evet, pushla". `/giris` sayfasında sahibin üç fotoğrafı sırayla geçer (`kapida-bavul`, `sade-yemek-odasi`, `sade-masa`); göl videosu `/kosullar` sayfasına taşındı. Yayından önce açık kalan: `kapida-bavul` artık herkese açık sitede, üstünde tanıtım yazısıyla görünüyor; kişinin model izni yok, hukukçuya sorulacak **[HUKUK-UZMAN]** (karar 22). Sitenin ana sayfası ve genel yerleşimi karar 23'te bekliyor |
| 36 | Yüklenen görseli işleyen ayrı süreç için SAST istisnası (24.12.2026; ADM-03) | **Karar verildi (24.12.2026): evet.** Tarama, ayrı süreç başlatmayı varsayılan olarak yasaklar. İstisna yalnız `apps/api/src/modules/media/image-processor.ts` için, 21.03.2027'ye kadar; ortamı boş ve süresi sınırlı. **Gerekçe düzeltmesi (24.12.2026, G-110):** karar sorulurken "süreç ağsız, dosya yazamaz" denmişti; bu yalnız JavaScript tarafı için doğru, yerel görsel çözücüyü bağlamaz. Kapsam ve bitiş tarihi değişmedi; eksik sınır G-111'de |
| 37 | İlk bağlanacak gerçek sağlayıcı (24.12.2026; PAZAR §13) | **Karar verildi (24.12.2026): (a), önce Viator.** Yazıldı: ADM-18. (a) Viator affiliate hesabı (önerilen): onaysız ve hemen açılıyor, canlı fiyat ve müsaitlik var, satış viator.com'da. (b) Nuitée Connect deneme hesabı: gerçek otel fiyatı, ücretsiz deneme; pilot bölge kapsamı ve şartları bilinmiyor. İkisi birlikte de olur. Hesabı sahip açar, anahtar panelden girilir (Karar 33 yolu). trivago ve Booking.com yazılı izin ya da sözleşme ister. Yabancı platform kanun teklifi 5–6 Ocak 2027'de Genel Kurul'da **[HUKUK-UZMAN]** |
| 38 | KVKK ve gizlilik kararları (25.12.2026; G-60, G-113, G-118, G-119, G-120) | **Yetki verildi (25.12.2026):** sahibin sözleri: "sordum sen ayarla bütün KVKK gizlilik olaylarını". En temkinli seçenekler uygulandı: kişisel bölüm 12 ay, resmî yazı 10 yıl, izin kaydı 3 yıl, kullanılmayan plan 24 ay (30 gün haberle), kanıtı yalnız yönetici gerekçeyle siler, destek adres açınca kişiye bildirim gider, davet tek iletidir. Tablo ve gerekçeler: [57 §6](docs/57-kvkk-envanteri.md). Avukat incelemesinin yerine geçmez **[HUKUK-UZMAN]** |
| 39 | Giriş ve AI bütçesi (25.12.2026; G-109, G-112, G-121) | **Yetki verildi (25.12.2026):** sahibin sözleri: "devam et, başla her şeye". (1) Şirket hesabı düğmesi yalnız kurumsal sağlayıcı bağlıysa görünür (Karar 30'daki ikinci yol korunur). (2) Panel kaydının onayı şifreyi de sorar. (3) AI bütçesi günde 15, ayda 300 dolar, ziyaretçiler günde 3 dolar; model fiyatına dört göz yok. İkinci yönetici gelince (3) yeniden bakılır |
| 40 | Sunucudaki süreçlerin düzeni (25.12.2026; G-111) | **Yetki verildi (25.12.2026):** sahibin sözleri: "devam et, başla her şeye". Her süreç ayrı sistem kullanıcısı ve systemd birimiyle çalışır; yüklenen görseli ağı ve belleği çekirdekte sınırlı ayrı bir birim çözer. Kod ve deneme hazır; canlı sunucuda uygulanması sahibin ayrı sözüne bağlı |
| 41 | Firma panelinin kapsamı (25.12.2026; G-107, G-43; PAZAR §14) | **Yetki verildi (25.12.2026):** aynı söz. En temkinli seçenekler: işletme hiçbir şeyi doğrudan yayımlamaz; başvuru iki bağımsız kanıt ister; sahipli tesiste 7 gün beklenir; itiraza başka kişi bakar; ilk sürüm ücretsizdir ve bayrakla kapalı başlar. On bir kararın tamamı: [docs/58 §2](docs/58-firma-paneli.md) |
| 42 | Örnek verinin adları ve sayfa düzeni (26.12.2026) | **Karar verildi (26.12.2026):** sahibin sözleri: "tasarım baştan aşağı eğimlik, ekikı bükük olmasın, responsive ve güzel görünsün, testleri kaldır". Örnek tesis ve kişi adlarında "[TEST]" yazısı yok; örnek veri `is_synthetic` alanıyla ayrılır ve üretim profilinde hiç yüklenmez. Her sayfada içerik, başlık ve altlık aynı kenardan başlar; 390, 768 ve 1280 pikselde taşma olmaz. Otomatik testler kaldırılmadı |

Önceden açık olan PAZAR kararları (K2 KTB başvurusu, K5 gelir modeli, K6 harita karosu, K8 Open-Meteo ticari plan, K9 SMS, K10 yorumlar, K11 ertelenenler, K12 AB) geçerliliğini koruyor.

---

## 6. Bu turda yapılmayanlar

| Konu | Neden |
|---|---|
| Uygulama kodu | İstek: "Şimdilik uygulama kodunu değiştirme" |
| Yönetim ve mobil ekran denetimi | Uygulamalar yok |
| Tatilbudur ve Jolly ekranları | Siteler otomatik erişime 403 döndü |
| Rakip uygulamalarda hesap açma ve form doldurma | Güvenlik kuralı; yalnız sayfa okuma |
| Mevcut belgelerdeki çelişkilerin düzeltilmesi | Sahip kararı (Karar 8) |
