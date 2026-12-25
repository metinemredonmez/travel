# Üretim kurulumu: tek sunucu

Durum: 21.12.2026. İlk kurulum ve e-posta adımı yapıldı; uygulama süreçleri **başlatılmadı**, alan adı sunucuya
**yönlendirilmedi**, e-posta için DNS kayıtları **girilmedi**. E-postanın aktarıcıya veriliş yolu kararlaştırıldı
(Karar 28: aktarıcının `sendmail` komutu).

Bu klasör, uygulamayı tek bir Ubuntu 24.04 (x86_64) sunucusuna kuran betikleri içerir. Sunucu başka projelerle
paylaşılıyor olabilir; betik bu yüzden yalnız ekler: ayrı sistem kullanıcısı, ayrı klasörler, ayrı portlar, ayrı
PostgreSQL kümesi, ayrı Redis örneği, ayrı nginx sitesi. Var olan bir siteye, sürece ya da veritabanına dokunmaz.

Kontroller: NET-01, NET-02, NET-03, NET-04, OPS-01, OPS-02, OPS-04, KEY-01, KEY-02, KEY-03, DAT-04, DAT-05, EXT-05, MAIL.

| Dosya | Ne yapar |
|---|---|
| `setup.sh` | Kurulum adımları. Tekrar çalıştırılabilir; var olan sır ve ortam dosyasını ezmez |
| `ctl.sh` | Günlük komutlar. Kurulum bunu `/usr/local/bin/<ad>` olarak kurar |
| `bakim.html` | Uygulama kapalıyken nginx'in gösterdiği sayfa (dış kaynak yüklemez) |

## 1. Ne nereye kurulur

`<ad>` kurulumda verilen uygulama adıdır (`APP_NAME`). Portlar `PORT_BASE` (varsayılan 3710) üzerinden hesaplanır.

| Parça | Yer | Dinlediği adres |
|---|---|---|
| Derleme kullanıcısı | `<ad>` (giriş kabuğu yok), ev: `/var/lib/<ad>`; kodun sahibi, süreç çalıştırmaz | — |
| Süreç kullanıcıları (G-111) | `<ad>-api`, `<ad>-worker`, `<ad>-admin`, `<ad>-web`, `<ad>-image` (giriş kabuğu ve evi yok); kodu yalnız okur | — |
| Kod | `/opt/<ad>/app` (sahibi derleme kullanıcısı) | — |
| Node.js ve pnpm | `/opt/<ad>/node` (sistemdeki Node'a dokunulmaz) | — |
| Kurulum betiklerinin kopyası | `/opt/<ad>/setup/infra` (sahibi root) | — |
| Ayarlar ve sırlar | `/etc/<ad>` | — |
| İç sertifika otoritesi | `/etc/<ad>/tls` (anahtarı yalnız root okur) | — |
| PostgreSQL 18 + PostGIS | küme `18/main`, veritabanı `travel` | `127.0.0.1:5433`, yalnız TLS |
| Redis (kuyruk, hız sınırı) | `redis-server@<ad>` | `127.0.0.1:6390`, yalnız TLS, süreç başına ayrı kullanıcı |
| API | systemd `<ad>-api.service` | `127.0.0.1:3710`, sağlık `3711` |
| Yönetim paneli | systemd `<ad>-admin.service` | `127.0.0.1:3712`, sağlık `3713` |
| Worker | systemd `<ad>-worker.service` | sağlık `127.0.0.1:3714` |
| Web | systemd `<ad>-web.service` | `127.0.0.1:3715` |
| Görsel çözücü (G-111) | systemd `<ad>-image.socket`; her görsele yeni süreç | `/run/<ad>-image.sock` (yalnız worker bağlanır; ağ yok) |
| nginx sitesi | `/etc/nginx/sites-available/<alan-adı>` | 80 (sertifikadan sonra 443) |
| Bakım sayfası, sertifika doğrulama yolu | `/var/www/<ad>` | — |
| Panelden yüklenen fotoğraf ve kanıtlar | `/var/lib/<ad>/media` (2770, `<ad>-media` grubu: panel ve worker yazar; API okur ve yalnız `quarantine/` dizinine yazar, işletme belgesi için (G-107); site göremez) | — |

`/etc/<ad>` içindeki dosyalar:

| Dosya | Kim okur | İçerik |
|---|---|---|
| `deploy.conf` | root, uygulama grubu | Alan adı, depo adresi, portlar (sır yok) |
| `secrets.env` | yalnız root | Sunucuda üretilen sırlar (veritabanı ve Redis parolaları, uygulama anahtarları) |
| `base.env`, `api.env`, `worker.env`, `admin.env`, `web.env` | yalnız root | Her sürecin kendi ortamı; değerleri sürece systemd verir, süreç yalnız kendi rolünün parolasını görür |
| `migrator.env` | yalnız root | Şema sahibi rolün bağlantısı; yalnız göç çalışırken sürece verilir |
| `tls/ca.crt`, `tls/ca.key` | herkes / yalnız root | Veritabanı ve Redis sertifikalarını imzalayan iç otorite |

## 2. Kurulum

Betikler sunucuya kopyalanır ve root olarak çalıştırılır. İlk çalıştırmada üç değer verilir; sonra
`/etc/<ad>/deploy.conf` dosyasından okunur.

```bash
APP_NAME=<ad> DOMAIN=<alan-adı> REPO_URL=<git adresi> bash infra/prod/setup.sh all
```

`all` şu adımları sırayla çalıştırır. Her adım tek başına da verilebilir.

| Adım | Ne yapar |
|---|---|
| `system` | Kullanıcı, klasörler, `deploy.conf` |
| `node` | Node.js'i nodejs.org'dan indirir, SHA-256 toplamını denetler (OPS-04); pnpm'i bu Node'un içine kurar |
| `secrets` | Sırları sunucuda üretir (`openssl rand`); var olanı değiştirmez. Değerler ekrana yazılmaz |
| `tls` | İç sertifika otoritesini üretir |
| `postgres` | PostgreSQL 18 ve PostGIS'i kurar, ayrı kümeyi açar, rolleri ve eklentileri kurar; TLS'in zorunlu olduğunu sınar |
| `valkey` | Ayrı, TLS'li Redis örneğini açar; api, worker ve panel için ayrı kullanıcı kurar (`infra/valkey/users.conf`) |
| `env` | Ortam dosyalarını yazar; var olan dosyayı ezmez (elle girilen değerler korunur) |
| `app` | Kodu çeker, bağımlılıkları kilit dosyasına göre kurar, derler (bellek sınırıyla, düşük öncelikle) |
| `migrate` | Göçleri şema sahibi rolle çalıştırır |
| `units` | Süreçlerin systemd birimlerini yazar, ortam dosyalarını yalnız root'a kapatır, medya dizinini ortak gruba açar; eski pm2 kayıtlarından yalnız bu uygulamanınkileri siler. Süreçleri **başlatmaz** |
| `nginx` | 80. portta bakım sayfası ve sertifika doğrulama yolu olan siteyi ekler |
| `ctl` | `/usr/local/bin/<ad>` komutunu kurar |
| `mail` | `all` içinde değildir. E-posta ayarı, DKIM anahtarı ve DNS kayıt listesi (aşağıda "E-posta") |
| `https` | `all` içinde değildir. Sertifika alındıktan sonra siteyi https'e çevirir (4. bölüm) |

Paylaşımlı sunucuda bilinmesi gerekenler:

- **PostgreSQL kurulumu ortak kitaplıkları yükseltir.** `postgresql-18-postgis-3`, PGDG deposundaki güncel GEOS, GDAL
  verisi ve `libpq5` sürümlerini ister. Başka bir ana sürümün (ör. 16) PostGIS paketi kuruluysa betik onu bulunduğu
  sürümde tutar; ama o paketin kullandığı GEOS kitaplığı yükselir. Kurulumdan önce `apt-get install -s` ile ne
  değişeceğine bakın, kurulumdan sonra öteki veritabanında `SELECT postgis_full_version()` ve basit bir geometri
  işlemi çalıştırın. Önceki sürümler `/etc/<ad>/apt-onceki-surumler.txt` dosyasına yazılır.
- Kurulum hiçbir servisi kendiliğinden yeniden başlatmaz (`NEEDRESTART_SUSPEND=1`). Öteki kümeler yeniden başlatılmaz.
- nginx sitesi eklenirken, bilinmeyen alan adlarına yanıt veren site (ilk yüklenen dosya) değişecekse ya da
  `nginx -t` düşerse değişiklik geri alınır.
- Docker kullanılmaz.

### E-posta

Karar 26 (20.12.2026): iletiler kendi posta sunucumuzdan çıkar. Makinede kurulu bir posta aktarıcısı (ör. Postfix)
gerekir; betik aktarıcının ayarını değiştirmez.

```bash
APP_NAME=<ad> bash /opt/<ad>/setup/infra/prod/setup.sh mail
```

- **Ayar.** `worker.env` içindeki boş `MAIL_FROM` satırını doldurur (`"<ad> <no-reply@<alan-adı>>"`); dolu satıra
  dokunmaz. Worker iletiyi aynı makinedeki aktarıcıya verir; kuyruk, yeniden deneme ve alıcı sunucuya TLS aktarıcının
  işidir. Uzak SMTP sunucusu kabul edilmez (taşıyıcıda TLS yok, NET-01). Betik önce aktarıcıyı sınar (`127.0.0.1:25`;
  başka port için `MAIL_SMTP_PORT`): alıcı aşamasına kadar konuşur, ileti göndermez.
  - Aktarıcı yerel döngüden gönderimi kabul ediyorsa `MAIL_TRANSPORT=smtp`, `MAIL_SMTP_HOST` ve `MAIL_SMTP_PORT`
    satırlarını yazar (düz SMTP, yalnız yerel döngü).
  - Reddediyorsa (ör. yalnız kimlik doğrulamalı gönderime izin veren kurulum) `MAIL_TRANSPORT=sendmail` ve
    `MAIL_SENDMAIL_PATH` satırlarını yazar (varsayılan `/usr/sbin/sendmail`): worker iletiyi aktarıcının kendi komutuna
    verir. Betik yalnız komutun uygulama kullanıcısınca çalıştırılabildiğine bakar; komutu çalıştırmaz.
  - İkisi de olmuyorsa `MAIL_TRANSPORT` boş kalır ve worker başlamaz.
- **`sendmail` yolu (Karar 28, 21.12.2026).** Sahip iki seçenekten bunu seçti; seçilmeyen, aktarıcıya yalnız yerel
  döngüde dinleyen ayrı bir giriş eklemekti (paylaşımlı posta sunucusunun ayarına ek gerektirir). Bu yolda aktarıcının
  ayarı değişmez, ağ bağlantısı ve parola yoktur. Uygulama kodunda süreç başlatıldığı için SAST kapısında tek dosyalık,
  gerekçeli ve süreli bir istisna kayıtlıdır ([40 §17.1](../../docs/40-architecture.md);
  `tools/ci-gates/sast-exceptions.json`, bitiş 21.03.2027). Komut kabuksuz çalışır, argümanları sabittir, alıcı
  doğrulanmış adres olarak `--` sonrasında verilir, çocuk süreç boş ortamla başlar ve 30 saniyede kesilir.
- **DKIM.** Makinede OpenDKIM imza tabloları varsa alan adı için ayrı bir seçiciyle (varsayılan `s1`; `DKIM_SELECTOR`)
  2048 bit anahtar üretir ve `KeyTable` ile `SigningTable` dosyalarına birer satır ekler. Öteki alan adlarının
  satırlarına ve anahtarlarına dokunmaz; imzalayıcı sınaması düşerse iki dosyayı eski hâline döndürür. Tabloları bir
  yönetim paneli üretiyorsa panel dosyayı yeniden yazdığında satırların durduğunu denetleyin.
- **DNS listesi.** Girilmesi gereken kayıtları `/etc/<ad>/dns-kayitlari.tsv` dosyasına yazar: `@` ve `www` için A, SPF
  (`v=spf1 ip4:<sunucu adresi> -all`), DKIM (`<seçici>._domainkey`) ve DMARC (`p=quarantine`). DNS'i betik değiştirmez.
  `<ad> dns` her kaydın şu an yayında olup olmadığını gösterir.
- Aynı alan adından başka bir servis de e-posta gönderecekse (ör. kurumsal posta kutuları) SPF kaydına onun `include:`
  değeri eklenmelidir; yoksa o servisin iletileri reddedilir.
- Sunucunun ters DNS (PTR) kaydı aktarıcının kendini tanıttığı adla eşleşmelidir; kaydı barındırma sağlayıcısı tutar.

## 3. Yalnız sahibin girebileceği değerler

Bunlar boşken ilgili süreç başlamaz; uygulama eksik ayarla açılmayı reddeder (KEY-01, OPS-01).

| Dosya | Değer | Ne |
|---|---|---|
| `api.env` | `PRIVACY_NOTICE_VERSION` | Yayındaki aydınlatma metninin sürümü **[HUKUK-UZMAN]** |
| `api.env` | `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET` | `turnstile` ya da `hcaptcha` ve gizli anahtarı |
| `api.env` | `CAPTCHA_SITE_KEY_OTP_REQUEST`, `CAPTCHA_SITE_KEY_TRIP_JOIN` | İki **ayrı** site anahtarı |
| `worker.env` | `MAIL_TRANSPORT`, `MAIL_FROM` | `setup.sh mail` doldurur (2. bölüm "E-posta"): aktarıcı yerel gönderimi kabul ediyorsa `smtp`, reddediyorsa `sendmail` |
| `admin.env` | `ADMIN_PUBLIC_ORIGIN` | Panelin https adresi (özel ağda). Aynısı `worker.env`'e de yazılır; `setup.sh env` admin.env'de doluysa kendisi kopyalar. Worker'da boşken panelin dört güvenlik e-postası gönderilmez |

İsteğe bağlı (boşken süreç yine başlar):

| Dosya | Değer | Ne |
|---|---|---|
| `api.env`, `admin.env` | `TRUSTED_PROXY_ADDRESSES` | Güvenilen vekillerin adresleri, virgülle (G-101). `setup.sh env` `127.0.0.1,::1` yazar (nginx aynı makinede); önceki sürümle kurulmuş sunucuda satır yoksa ekler, bilerek boş bırakılmış satıra dokunmaz. `X-Forwarded-For` yalnız bu adreslerden gelen bağlantıda ve tek değerse kullanılır. Boşken başlık yok sayılır ve süreç başlangıçta uyarır (nginx arkasında adres başına sınırlar tek kovaya düşer); geçersiz IP'de süreç başlamaz |
| `admin.env` | `ADMIN_REGISTER_EMAIL_DOMAINS` | Panelden kayıt olunabilecek e-posta alan adları, virgülle. Üretimde boşken kayıt kapalı; hesabı `yonetici ac` açar |
| `admin.env` | `ADMIN_OIDC_*` (altı değer) | Kurumsal kimlik sağlayıcının OIDC istemcisi (Karar 15, G-27). Altısı birden ya da hiçbiri; yarım ayarda panel başlamaz. Boşken yalnız kullanıcı adı ve şifreyle giriş |
| `admin.env` | `ADMIN_OIDC_HOSTED_DOMAIN` | Yalnız bu Google Workspace alan adının hesapları girebilir. Sağlayıcı Google ise zorunlu: boşken panel başlamaz (G-27) |
| `admin.env` | `ADMIN_OIDC_ESSENTIAL_CLAIMS` | Kimlik sağlayıcıdan istenen iddialar: `amr`, `auth_time`, `acr`. Google'da varsayılan `amr,auth_time`, diğerlerinde boş |

`EMAIL_SECRET_KEK`, `EMAIL_SECRET_KEK_VERSION` ve `EMAIL_ADDRESS_HMAC_KEY` admin.env'e `setup.sh env` ile worker'ınkiyle aynı değerden yazılır (ADM-14: panel kayıt ve yenileme bağlantısını worker'ın açabileceği biçimde şifreler). Önceki sürümle kurulmuş sunucuda `setup.sh env` eksik satırları ekler, var olanlara dokunmaz; sır komut satırına düşmez.

`VALKEY_URL` her süreçte ayrı kullanıcı taşır (DAT-04, 25.12.2026): `app_api`, `app_worker`, `app_admin`. Süreç yalnız kendi anahtar önekine ve komutlarına erişir; `VALKEY_PASSWORD` artık yalnız operatörün şifresidir. Önceki sürümle kurulmuş sunucuda süreçler operatör şifresiyle çalışmayı sürdürür. Geçiş: `setup.sh secrets valkey env`, sonra süreçlerin yeniden başlatılması. `env` yalnız eski betiğin yazdığı adresi çevirir, elle girilmiş adrese dokunmaz.

`INTEGRATION_SECRET_KEK` ve `INTEGRATION_SECRET_KEK_VERSION` (ADM-16) admin.env ve worker.env'e aynı değerden yazılır: Google, Apple ve SMS sağlayıcısının panelden girilen anahtarları bu anahtarla şifrelenir, SMS'i worker aynı anahtarla açar. Sır sunucuda üretilir (`secrets` adımı yalnız eksik olanı üretir, var olanı korur). Önceki sürümle kurulmuş sunucuda bir kez `setup.sh secrets env` çalıştırılır (ikisi de var olan değere dokunmaz); `guncelle` bu iki adımı çalıştırmaz. Anahtar girilene kadar panel sır kaydetmez (503) ve SMS gönderilmez (`provider_missing`); okuma ve öteki ekranlar çalışır.

`MEDIA_STORE_DIR` (ADM-03) admin.env, worker.env ve api.env'e aynı değerle yazılır: `/var/lib/<ad>/media`. Satır yoksa **panel ve worker başlamaz**; API başlar ama sitede fotoğraf görünmez. `guncelle` ortam dosyalarına dokunmaz. Bu sürümden önce kurulmuş sunucuda, `guncelle`'den **önce** betiklerin root'a ait kopyası gözden geçirilip yenilenir (5. bölüm), sonra bir kez şu çalıştırılır:

```bash
APP_NAME=<ad> bash /opt/<ad>/setup/infra/prod/setup.sh env admin_site
```

Komut eksik satırları ve medya dizinini ekler, panel sitesinin yükleme sınırını günceller; var olan değerlere dokunmaz. Panel sitesi henüz kurulmadıysa sondaki `admin_site` yazılmaz.

### Yüklenen dosyalar (ADM-03)

- **Alanlar.** `quarantine/` (taranmamış), `media/` (temiz fotoğraf), `evidence/` (temiz kanıt). nginx bu dizinlerin hiçbirini sunmaz. Panelde dosya yetki denetiminden geçerek, ek olarak iner; sitede yalnız yayındaki tesisin fotoğrafı, iki küçük boydan biriyle (640 ve 1600 piksel, WebP) API'den verilir (FIL-04). Asıl yükleme ve kanıtlar siteye hiç çıkmaz.
- **Boyut.** Uygulama dosya başına 15 MB kabul eder; nginx yalnız yükleme adresinde 16 MB'a, panelin öteki adreslerinde 1 MB'a izin verir. Diskte 1 GB'tan az boş yer kalınca yükleme 503 ile durur (paylaşımlı sunucuda öteki uygulamalar etkilenmesin diye).
- **Kötü yazılım tarayıcısı yok.** Panelde "tarama" diye görünen adım imza denetimi ve yeniden kodlamadır: yalnız JPEG, PNG ve WebP kabul edilir, görsel ayrı bir süreçte çözülür (üretimde ağsız, tek kullanımlık `<ad>-image` birimi; G-111), baştan kodlanır, konum ve cihaz bilgisi silinir (FIL-02). Bilinen zararlıları arayan bir tarayıcı (ör. ClamAV) kurulu değildir. PDF bu nedenle kabul edilmez; açılacaksa önce tarayıcı gerekir.
- **Boylar.** Worker iki küçük boyu fotoğraf temizlenince üretir; eksikse on dakikada bir çalışan süpürme yeniden ürettirir. Bu yüzden `-640.webp` ve `-1600.webp` dosyalarının yedeklenmesi gerekmez.
- **Yedek.** Bu dizin veritabanı yedeğinin içinde değildir; ayrıca yedeklenmelidir (G-102). Yalnız veritabanı geri yüklenirse kayıtlar durur ama dosyalar açılmaz.
- **Ayrı kullanıcılar (G-111).** API, panel, worker ve site ayrı sistem kullanıcılarıdır. Dosyaları ortak grup paylaşır; API'nin birimi medya dizinini de yazmaya kapatır.
- **Bellek.** Görsel başına alt sürecin belleği 100 ms'de bir ölçülür; 900 MB'ı aşan süreç öldürülür ve dosya reddedilir. Bu bir ölçüm aralığıdır; üretimde bu yol kullanılmaz: görsel ayrı birimde çözülür, tavanı (900 MB) çekirdek koyar ve worker ayakta kalır.

**SMS sağlayıcısı (ADM-16).** Sağlayıcı ve anahtarları ortam dosyasına değil panele girilir (Entegrasyonlar → Giriş yolları); anahtar panelde bir daha gösterilmez. Sahibin hesabında hazırlanacaklar:

- Netgsm: OTP SMS paketi; "API Kullanıcısı" alt kullanıcısı (panele abone numarası ve bu kullanıcının şifresi girilir); onaylı gönderici başlığı; istenirse API erişimi için IP kısıtı (sunucunun çıkış adresi).
- İleti Merkezi: hesap ayarlarında "API kullanımına izin ver"; panelde görünen API anahtarı ve hash'i; onaylı gönderici başlığı (deneme için `APITEST`).

Kaydettikten sonra panelden "deneme SMS'i" yalnız kendi hesabınıza bağlı numaraya gider; sonuç SMS kuyruğunda görünür.

Değerler doğrudan sunucuda, dosyaya yazılır (`nano /etc/<ad>/api.env`). Sohbete, e-postaya ya da depoya yazılmaz.
Sonra:

```bash
<ad> kontrol
```

Her süreç için `tamam` ya da eksik ilk ayarı yazar; süreç başlatmaz, sır göstermez.

## 4. Yayına alma sırası

Sıra önemlidir: nginx sitesi olmadan alan adı sunucuya yönlendirilirse başka bir site yanıt verir.

1. **DNS.** Alan adı panelinde `@` ve `www` için A kaydı sunucunun açık adresine yönlendirilir; e-posta için SPF,
   DKIM ve DMARC kayıtları da girilir. Kayıtların tam listesi ve durumu: `<ad> dns`. Panelin `admin` kaydı
   sunucunun açık adresini değil, özel ağ adresini gösterir (Karar 34); internetten bu adla panele ulaşılmaz.
2. **Sertifika.** DNS yayıldıktan sonra:

   ```bash
   certbot certonly --webroot -w /var/www/<ad> -d <alan-adı> -d www.<alan-adı> --deploy-hook "systemctl reload nginx"
   ```

3. **https.**

   ```bash
   APP_NAME=<ad> bash /opt/<ad>/setup/infra/prod/setup.sh https
   ```

   `/v1`, `/r` ve `/og` API'ye, gerisi web'e gider; `www` çıplak alan adına, 80 de https'e yönlenir.
4. **Süreçler.**

   ```bash
   <ad> baslat
   <ad> durum
   ```

   `baslat` yalnız ayarı tam olan süreçleri açar ve makine açılışında yeniden başlamalarını kaydeder.
5. **Panel (Karar 34).** Önce sertifika, sonra site:

   ```bash
   APP_NAME=<ad> bash /opt/<ad>/setup/infra/prod/setup.sh admin_cert
   APP_NAME=<ad> bash /opt/<ad>/setup/infra/prod/setup.sh admin_site
   ```

   `admin_cert` DNS doğrulaması kullanır, çünkü panelin adı özel ağ adresine çözülür ve HTTP doğrulaması oraya
   ulaşamaz. Komut girilecek kaydı ekrana yazar (`TXT  _acme-challenge.admin  <değer>`; `<ad> dns` de gösterir) ve
   kayıt alan adının ad sunucularında görünene kadar en çok 60 dakika bekler. DNS'i kendisi değiştirmez. Özel ağ
   adresi makineden bulunur; bulunamazsa `ADMIN_PRIVATE_IP=<adres>` verilir. `admin_site` 443'te `admin.<alan-adı>`
   sitesini yalnız `PRIVATE_NETS` aralığına (varsayılan `100.64.0.0/10`) açar; öteki adreslere 403 döner. Panelin
   süreci `127.0.0.1:<PORT_BASE+2>`'de kalır.

   **Yenileme:** sertifika 90 günlüktür; certbot'un zamanlayıcısı süre dolmadan yeni bir TXT değeri ister. DNS
   sağlayıcısının kayıt API'si bağlanmadığı sürece yeni değer elle girilmelidir: `<ad> durum` panel sertifikasının
   bitişini, `<ad> dns` bekleyen değeri gösterir.

## 5. Günlük komutlar

| Komut | Ne yapar |
|---|---|
| `<ad> durum` | Kod sürümü, veritabanı, Redis, medya dizininin boyutu ve boş disk, süreçler, sağlık uçları, sertifika bitişi |
| `<ad> kontrol` | Her sürecin ayarı tam mı |
| `<ad> dns` | Girilecek DNS kayıtları (A, panelin özel ağ kaydı, SPF, DKIM, DMARC, bekleyen sertifika TXT'si) ve şu an yayında olup olmadıkları |
| `<ad> baslat` / `<ad> durdur` | Süreçleri açar / kapatır |
| `<ad> yeniden` | Ortam dosyası değişince çalışan süreçleri yeniden yükler |
| `<ad> guncelle` | Yeni kodu çeker, derler, göçleri çalıştırır, süreçleri yeniden yükler |
| `<ad> log api` | Son kayıtlar (`api`, `worker`, `admin`, `web`); systemd günlüğünden |
| `<ad> yonetici …` | Panelin yönetici hesabı: `ac`, `sifre`, `dogrulayici-sifirla`, `rol` (aşağıda) |

Veritabanına yönetici olarak bağlanmak: `sudo -u postgres psql -p 5433 travel`.

### Panelin yönetici hesabı (şifreli giriş)

Panelde kullanıcı adı ve şifreyle giriş vardır; hesabı yalnız bu komut açar (panelde kayıt henüz yok).

```bash
<ad> yonetici ac --username <ad> --email <e-posta> --name "<görünen ad>"
```

```bash
<ad> yonetici rol --email <e-posta>
```

- Şifre komut satırına yazılmaz; komut iki kez sorar ve yazılan ekranda görünmez. En az 12 karakter; yaygın
  şifreler ile kullanıcı adını, e-postayı ya da alan adını içeren şifreler kabul edilmez.
- Hesap rolsüz açılır. `rol` ilk iki admine `admin` rolünü verir; sonraki her rol panelden, ikinci adminin
  onayıyla verilir.
- İlk girişte panel bir anahtar gösterir: doğrulayıcı uygulamaya (Google Authenticator, 1Password vb.) eklenir ve
  uygulamadaki 6 haneli kod yazılır. Hesabı açtıktan hemen sonra giriş yapın: o ana kadar hesabı yalnız şifre korur.
- `<ad> yonetici sifre --username <ad>` şifreyi değiştirir, `<ad> yonetici dogrulayici-sifirla --username <ad>`
  doğrulayıcıyı sıfırlar; ikisi de hesabın açık oturumlarını kapatır.
- `ADMIN_PEPPER` değişirse kayıtlı doğrulayıcılar açılamaz; her yerel hesap için `dogrulayici-sifirla` gerekir.
- Bu komutlar sunucuda denenmedi (21.12.2026): betik sözdizimi denetlendi, hesap komutu yerelde uçbirimde denendi.

`guncelle` kurulum betiklerinin root'a ait kopyasını (`/opt/<ad>/setup/infra`) yenilemez: root'un çalıştırdığı
betikler, uygulama kullanıcısının yazabildiği kod ağacından kendiliğinden alınmaz. Betikler değiştiğinde farkı
gözden geçirin, sonra kopyayı yenileyin:

```bash
APP_NAME=<ad> bash /opt/<ad>/app/infra/prod/setup.sh ctl
```

### Süreç sınırları (G-111)

Her sürecin birimi (`setup.sh units`) şunları koyar:

| Sınır | API | Panel | Worker | Site | Görsel çözücü |
|---|---|---|---|---|---|
| Kendi sistem kullanıcısı; öteki süreçleri ve ortamlarını göremez | var | var | var | var | var |
| Kod ve sistem dizinleri yalnız okunur, ortam dosyaları okunamaz | var | var | var | var | var |
| Medya dizini | okur | yazar | yazar | göremez | göremez |
| Bellek tavanı (alt süreçlerle) | 700 MB | 500 MB | 700 MB | 900 MB | 900 MB |
| Ağ | açık | açık | açık | yalnız bu makine (çekirdek kuralı) | yok |
| Yetki yükseltme (setuid, setgid) | kapalı | kapalı | `sendmail` taşıyıcısında açık, yoksa kapalı | kapalı | kapalı |

- **Görsel çözücü (FIL-02).** Yüklenen dosyayı worker çözmez; sokete gönderir. systemd her görsel için yeni bir süreç açar, süreç bir dosyayı yeniden kodlar ve biter (en çok 60 saniye, aynı anda 2). Çözücüdeki bir açık sırlara, veritabanına, medya dizinine ve ağa ulaşamaz. Soket worker'la birlikte açılır ve kapanır; `MEDIA_IMAGE_SOCKET` boşsa worker üretimde başlamaz.

- **`sendmail` istisnası.** Aktarıcının komutu iletiyi kuyruğa kendi grubunun yetkisiyle bırakır (Karar 28). Bu yüzden o taşıyıcıda worker'ın biriminde yalnız kullanıcı, dosya izinleri ve bellek tavanı kalır. `smtp` taşıyıcısında bütün sınırlar geçerlidir.
- **Kalan boşluk.** Site dışarıya bağlanamaz ama makinenin yerel ad çözümleyicisine soru sorabilir (ad sorgusuyla veri sızdırma kuramsal olarak açık). API, panel ve worker'ın çıkış adresleri kısıtlı değildir; dış sağlayıcılar değişken adres kullanır.
- **Deneme.** CI'daki `prod-units` işi birimleri her gönderimde sunucuyla aynı işletim sisteminde (Ubuntu 24.04) gerçekten başlatır ve sınırlara içeriden bakar ([test/birimler.sh](test/birimler.sh)). Dört sürecin yerine deneme kodu, görsel çözücüde uygulamanın gerçek kodu çalışır.

**Önceki sürümle kurulmuş sunucuda geçiş** (root; sıra önemli, süreçler kısa süre durur). Yeni kod indirilir ve derlenir:

```bash
APP_NAME=<ad> bash /opt/<ad>/setup/infra/prod/setup.sh app migrate
```

Betiklerdeki fark gözden geçirilir, sonra kopya yenilenir, kullanıcılar ve birimler yazılır:

```bash
APP_NAME=<ad> bash /opt/<ad>/app/infra/prod/setup.sh ctl
```

```bash
APP_NAME=<ad> bash /opt/<ad>/setup/infra/prod/setup.sh system units
```

```bash
<ad> kontrol
```

Sonra `<ad> baslat`. Bu geçiş hiçbir sunucuda çalıştırılmadı (25.12.2026); öteki projelerin pm2 kayıtlarına dokunulmadığı CI'da sahte bir pm2 ile sınandı.

## 6. Kaldırma

Hepsi bu kurulumun eklediği şeylerdir; başka projeye ait bir şey silinmez. Sıra:

```bash
<ad> durdur
rm /etc/systemd/system/<ad>-{api,worker,admin,web}.service /etc/systemd/system/<ad>-image{.socket,@.service} && systemctl daemon-reload
rm /etc/nginx/sites-enabled/<alan-adı> /etc/nginx/sites-available/<alan-adı> && nginx -t && systemctl reload nginx
systemctl disable --now redis-server@<ad>
pg_dropcluster --stop 18 main
```

Sonra `/opt/<ad>`, `/etc/<ad>`, `/var/www/<ad>`, `/var/lib/<ad>`, `/var/lib/redis/<ad>`, `/etc/redis/redis-<ad>.conf`,
`/etc/redis/<ad>-tls`, `/usr/local/bin/<ad>`, `/var/cache/<ad>-web`, `<ad>` ve beş süreç kullanıcısı ile `<ad>-media` grubu kaldırılır. `/var/lib/<ad>/media` ile yüklenen
fotoğraf ve kanıtlar da gider; `pg_dropcluster` veriyi kalıcı olarak siler; önce yedek alın ([docs/55-runbook.md](../../docs/55-runbook.md)). PostgreSQL 18 paketleri ve yükselen ortak
kitaplıklar yerinde kalır. E-posta adımı çalıştıysa `/etc/opendkim/KeyTable` ve `SigningTable` dosyalarından alan
adının satırı ile `/etc/opendkim/keys/<alan-adı>` klasörü de kaldırılır, sonra `systemctl reload opendkim`; alan
adındaki DKIM, SPF ve DMARC kayıtları silinir.

## Doğrulanmış

İlk kurulumda ölçülenler (20.12.2026, kurulum sunucusu; kanıt depoya konmaz):

- Bütün adımlar (`https` dışında) hatasız çalıştı. Kod `165f3e6` sürümünden derlendi; 63 göç uygulandı, 117 tablo oluştu.
- **NET-01 — Geçti (iç bağlantılar):** Uygulama rolü veritabanına `sslmode=verify-full` ile TLS 1.3 üzerinden bağlandı;
  `sslmode=disable` reddedildi. Redis düz metin bağlantıyı kesti, TLS'te parolasız komutu reddetti. Uygulamanın kendi
  istemcileri (`pg`, `ioredis`) aynı ortam dosyasıyla bağlandı.
- **NET-02, NET-04 — Geçti (veri depoları):** PostgreSQL ve Redis yalnız yerel döngü adresini dinliyor; güvenlik
  duvarına kural eklenmedi. Uygulama portları süreçler başlayınca ölçülecek (**Doğrulanacak**).
- **DAT-04 — Geçti:** `app_api` kendi şemalarını okuyor, şema oluşturamıyor. Her süreç kendi rolüyle bağlanıyor; göç
  rolünün parolasını çalışan süreçler okuyamıyor.
- **KEY-01, OPS-01 — Geçti:** Eksik ayarla `api`, `worker` ve `admin` başlamayı reddediyor (`<ad> kontrol` çıktısı).
  Biçimi geçerli geçici CAPTCHA değerleri ve sürüm verilince API yapılandırması eksiksiz yüklendi (değerler diske
  yazılmadı).
- **KEY-02 — Geçti:** Sırlar sunucuda üretildi, ekrana ve komut satırına yazılmadı; dosya izinleri 1. bölümdeki gibi.
- **OPS-04 — Geçti (Node.js):** İndirilen arşivin SHA-256 toplamı yayımlanan listeyle eşleşti; bağımlılıklar
  `--frozen-lockfile` ile kuruldu.
- **E-posta (21.12.2026):** `mail` adımı hatasız çalıştı. İmza tablolarına birer satır eklendi; öteki alan adlarının
  satırları değişmedi (dosyanın önceki bölümünün özeti aynı), imzalayıcı ve aktarıcı etkin kaldı. Aktarıcı yerel
  döngüden kimlik doğrulamasız SMTP'yi reddetti (alıcı aşamasında 554); bu yüzden `MAIL_TRANSPORT` yazılmadı ve
  `<ad> kontrol` worker için eksik ayar bildiriyordu (Karar 28; aşağıdaki güncellemede kapandı). Uygulama kullanıcısı aktarıcının `sendmail`
  komutunu çalıştırabiliyor (seçenek (a) için ön koşul). Sınamada ileti gönderilmedi, kuyruk boş kaldı. Sunucudan
  dışarıya 25. port açık; açık adresin ters DNS kaydı aktarıcının adıyla eşleşiyor.
- **Güncelleme (21.12.2026):** `<ad> guncelle` hatasız çalıştı; kod `4e1f6f8` sürümünden derlendi, 64. göç
  (`0064_admin_password_login`) uygulandı. Betik kopyası ve komut `setup.sh ctl` ile yenilendi (`<ad> yonetici`
  geldi). `mail` adımı yeniden çalıştı: aktarıcı yerel döngü SMTP'yi yine reddettiği için `MAIL_TRANSPORT=sendmail`
  yazıldı (Karar 28); imza satırı zaten vardı, dokunulmadı; ileti gönderilmedi. `<ad> kontrol`: worker ve web tamam;
  api `PRIVACY_NOTICE_VERSION`, panel `ADMIN_PUBLIC_ORIGIN` bekliyor (ikisi de sahibin değeri). Panel bu sürümde
  OIDC ayarı olmadan da başlamıyor (G-106; düzeltmesi yazılıyor). Süreçler başlatılmadı.
- **MAIL-02 — Doğrulanacak:** SPF, DKIM ve DMARC kayıtları alan adına henüz girilmedi (`<ad> dns`: hepsi eksik).
  Girilince DNS sorgusu ve örnek iletinin kimlik doğrulama başlıkları kanıt olur. Gerçek teslim denenmedi.
- nginx: alan adı için istek bakım sayfasını 503 ile döndürdü; sertifika doğrulama yolu 200 verdi; bilinmeyen alan
  adlarının yanıtı kurulumdan önceki ile aynı kaldı.
- Paylaşımlı kitaplıklar: kurulum dört ortak paketi yükseltti (GEOS, GDAL verisi ve eklentileri, `libpq5`). Öteki
  PostgreSQL kümesi yeniden başlatılmadı; oradaki PostGIS, kurulumdan sonra geometri işlemlerini doğru yaptı.

## Varsayım

- nginx 1.25 öncesinde `listen … http2` dinleme soketine uygulanır ve aynı porttaki öteki siteleri de etkiler. Betik
  bu yüzden `http2`'yi yalnız makinede zaten kullanılıyorsa ekler. nginx belgesinden bu oturumda doğrulanmadı.
- Sunucu başına `ssl_protocols` ayarı eski nginx sürümlerinde yalnız varsayılan sitede etkili olabilir. Sitemizde
  TLS 1.2 ve 1.3 yazılıdır; gerçek davranış https açılınca ölçülecek.
- 256 MB Redis belleği ve 256 MB `shared_buffers` pilot ölçeği için yeterli sayıldı; ölçülmedi.

## Öneri

- **Yayından önce kapatılması gerekenler:**
  - **G-100 (e-posta):** aktarım (yerel döngüde SMTP ya da aktarıcının `sendmail` komutu, Karar 28) yazıldı; DKIM
    anahtarı sunucuda kuruldu. Kalan: DNS kayıtları (sahip), sonra tek bir deneme
    iletisiyle teslimin ve kimlik doğrulama başlıklarının (SPF, DKIM, DMARC) sınanması. Kayıtlar girilmeden gönderilen
    giriş kodları istenmeyen kutusuna düşebilir ya da reddedilebilir.
  - **G-101 (NET-03 — Doğrulanacak):** api ve api-admin `X-Forwarded-For`'u yalnız `TRUSTED_PROXY_ADDRESSES`'teki
    bağlantıdan ve tek değerse kullanır (21.12.2026; yerel testte iki adres iki ayrı kova, sahte başlıkla atlatılamıyor).
    Kalan: sunucuda `setup.sh env` ile satırın eklendiğini ve iki farklı istemciden gelen isteğin ayrı sayıldığını görmek.
    İki koşul: (1) panelin önündeki vekil de nginx gibi istemcinin `X-Forwarded-For`'unu atıp tek değer yazmalı (başlığı
    olduğu gibi geçiren vekil, sahte tek değeri güvenilir kılar; sona ekleyen vekilde iki değer olur ve bağlantı adresine
    düşülür). (2) Paylaşımlı sunucuda aynı makinedeki başka bir süreç de yerel döngüden bağlanıp başlık yazabilir; bu
    risk kabul edilir ya da nginx ile uygulama arasına unix soketi konur (açık karar).
- **G-102 (işletim):** Yedek zamanlaması ve sunucu dışı kopya (DAT-05, P-10), sır rotasyonu (KEY-03), iç sertifikaların
  yenilenmesi (sunucu sertifikaları 5, otorite 10 yıl), izleme ve alarm kurulmadı.
- Panel özel ağ üzerinden yayınlanır (OPS-02, [40](../../docs/40-architecture.md); Karar 34). Adı (`admin.<alan-adı>`)
  herkese açık DNS'te ve sertifika şeffaflık kayıtlarında görünür, ama özel ağ adresine çözülür; nginx de yalnız özel
  ağ aralığına açar. Bu sitenin dış erişimden kapalı olduğu sunucuda **doğrulanacak** (dışarıdan istek 403 ya da
  bağlantı yok).
- Mimari belge CDN, yük dengeleyici ve özel ağ varsayar ([40](../../docs/40-architecture.md)); tek paylaşımlı sunucu
  bundan sapar. Sapma pilot için kabul edilebilir; trafik artınca yeniden değerlendirilmeli.

## Açık soru

- E-posta: geri dönen iletiler (bounce) için posta kutusu ya da MX kaydı yok; `no-reply` adresine dönen iletiler
  kaybolur ve bastırma listesine yazılmaz (G-100'ün kalanı). Aynı alan adında kurumsal posta kutusu açılacak mı (SPF
  ve MX buna göre değişir)?
- Alıcı sunucuya TLS paylaşımlı aktarıcıda fırsatçıdır (EXT-05). Giriş kodları için zorunlu TLS istenirse aktarıcıda
  ayrı bir gönderim yolu gerekir; öteki projeleri etkilemeden nasıl yapılacağı ayrıca değerlendirilmeli.
- DMARC raporları (`rua`) için adres verilmedi; raporlar hangi kutuya gelsin?
- Panel adresi ve erişim yolu: **karar verildi (Karar 34, 21.12.2026)**: `https://admin.birezerve.com`, yalnız özel ağdan. Sertifika DNS doğrulamasıyla (`setup.sh admin_cert`); yenilemede TXT değeri elle girilir. DNS sağlayıcısının kayıt API'si olup olmadığı **doğrulanacak**; varsa yenileme otomatikleşir.
- İlçe verisi (`load-districts`) depoda yok; editör dosyası sunucuya nasıl ulaşacak?
- AI servisi (Python) bu kurulumda yok; API onsuz çalışır (`AI_SERVICE_URL` boş). Ne zaman eklenecek?
- Aydınlatma metninin sürümü **[HUKUK-UZMAN]**.
