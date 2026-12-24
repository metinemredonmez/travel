# 53 — Uygulama planı ve durum

> Son güncelleme: 18.12.2026 (Aşama 8 BE-A ve admin dilimleri ADM-10, ADM-11, ADM-12 eklendi; sahip onayı). Önceki başlık güncellemesi: 14.12.2026, commit `9a3523b`. Kaynaklar: [50-roadmap.md](50-roadmap.md) §3 (iş kırılımı), [40-architecture.md](40-architecture.md) §5, §7, §8, [43-api.md](43-api.md) §3, §10, `PAZAR_ARASTIRMASI.md` §7.2.
>
> Sıra kararı (sahip, 14.12.2026): önce backend ve AI servisi biter. Sonra **admin → web sitesi → mobil**. Admin'e başlamadan önce bu belge güncellenir, durum sunulur ve onay beklenir. Her aşamanın sonunda durulur ve özet verilir (CLAUDE.md kural 8).
>
> Bu sıra, pazar araştırmasındaki öneri sırasının (web P8, mobil P9, admin P10) yerini alır. Gerekçe: gerçek tesis verisi (yol haritası N1.5) admin olmadan girilemez.

## 1. Durum

### Doğrulanmış

Bitmiş ve ana dalda olan işler (CI yeşil). Kod tabanında `apps/api` (kullanıcı API'si, worker ve 19.12.2026'dan beri ayrı `api-admin` süreci), `apps/web`, `apps/admin`, `apps/ai`, `packages/db`, `packages/contract` var; mobil klasörü yok.

| Alan | Bitmiş iş | Commit |
| --- | --- | --- |
| Platform | Monorepo, modül sınır kuralı, problem+json, Idempotency-Key, hız sınırı, CSRF, CSP nonce, OpenAPI sözleşme testi | `5a8f17e` |
| Platform | Outbox rölesi, worker süreci, kuyruklu e-posta | `976ed9d` |
| Kimlik | E-posta koduyla giriş, beta davet kodu, `__Host-` oturum çerezi, çıkış (ACC-01, SES-W, ACC-03) | `5a8f17e` |
| Katalog | Katalog çekirdeği, yayın görünümleri, tesis okuma uçları (CAT-01, PLC-02) | `62f97ac` |
| Web | Giriş sayfası, tesis listesi ve tesis ayrıntısı (PLC-01, PLC-02) | `82269d6` |
| Katalog | İletişim kanalları ve imzalı yönlendirme `/r` (PLC-03, OUT-02) | `7c75dfd` |
| Katalog | "Bu bilgi yanlış" bildirimi (PLC-04) | `71fc6d2` |
| Coğrafya | İlçe araması, H3 r8, kayıtlı çıkış noktaları (GEO-01) | `f23d3aa` |
| Hava | Tesis havası, Open-Meteo önbelleği, devre kesici (WX-01) | `2434177` |
| Coğrafya | Sürüş süresi, yerel Valhalla, ön hesap (GEO-02) | `6f41284` |
| Radar | Arama girdisi ve kayıt (RAD-A), plan üretimi (RAD-B), "Nasıl sıralıyoruz?" ve gevşetme (RAD-08, RAD-09), plan ayrıntısı (PLC-05) | `46cc9dd` … `5bbcd83` |
| Grup | Durum makinesi, yetki politikası, plan oluşturma, liste, düzenleme, durum geçişi (GRP-C, GRP-01) | `9a3523b` |
| Grup | Davet linki: üretme, listeleme, iptal, önizleme, tek tip 404 (GRP-02) | `0e1d54c` |
| Grup | Davete katılım, plana bağlı misafir oturumu, misafir yalıtımı (GRP-03) | `adb7956` |
| Kimlik | Misafiri hesaba yükseltme, başka cihazdan e-postayla plana dönüş (ACC-04, GRP-03 AC4) | `73169e6` |
| Grup | RSVP, üye listesi, kısıt görünümleri (GRP-04; GRP-05 AC2 okuma yarısı) | `5068eb2` |
| Grup | Rol, sahiplik devri, çıkarma ve ayrılma (GRP-14 birinci parça) | `465e8d8` |
| Grup | Misafir birleştirme, hesaba bağlarken birleştirme, cihaz bağlama kodu (GRP-14 ikinci parça) | `600b812` |
| Grup | Üye kısıtlarını yazma (GRP-05 birinci parça) | `b5faee1` |
| Grup | Grup radarı: çok çıkışlı menzil, çoğunluk, grup bütçesi, tarih seçeneği (GRP-05 ikinci parça) | `b7e7586` |
| Grup | Tarih oylaması: açma, seçenek, üç seviyeli oy, sıralama, anonim oy, son tarih süpürmesi; grup radarında öndeki seçenek (GRP-06) | `360570f` |
| Grup | Plan oylaması: Radar planı ve tesis seçeneği, grubun katılımcılarıyla kart, çelişki uyarısı (GRP-07 birinci parça) | `4042651` |
| Grup | "Bilgiler değişti": bağlam değişince kartın okuma anında yenilenmesi, oylar korunur (GRP-07 ikinci parça) | `ba12032` |
| Grup | Karar kilidi: kazanan sunucuda, gerekçe, karar kartı, rezervasyon sorumlusu, yeniden açma ve karar geçmişi; karardan sonra RSVP teyidi (GRP-08 birinci parça, GRP-04 AC3) | `49d137b` |
| Grup | Yayından kalkan tesis: salt okunur özet (ad, ilçe), "Tesis artık listelenmiyor", organizatör bildirimi olayları (GRP-08 ikinci parça, AC3) | `28bba8a` |
| Grup | Kişi başı maliyet, güncel görünüm: iki kombinasyon önerisi ve elle seçim, ortak pay ve kişiye özel kalemler, "Belki" senaryosu, manuel kalemler (GRP-09 birinci parça, AC1–AC6) | `b7fb5f0` |
| Grup | Karar anı maliyet görüntüsü: kilitte bir kez, değişmez; güncel görünümde fark işareti (GRP-09 ikinci parça, AC7) | `2a68c09` |
| Grup | Ortak program: misafir dahil her üye ekler ve düzenler, başkasınınkini organizatör siler; sürüm çakışması; karardan taslak aktarım (GRP-10, AC1–AC3) | `cddc026` |
| Grup | WhatsApp paylaşım kartı: davet ve karar sayfası OG görseli, imzalı adres, ağsız alt süreçte çizim, varsayılan kart (GRP-12, AC1–AC2) | `2f3f0bc` |
| Radar | Plan paylaşım linki: grup açmadan salt okunur kopya, 256 bit token, arayana bağlı alanlar yok, 30 gün, plan başına 10, kimliksiz okuma (PLC-06, AC1) | `4ec38a8` |
| Grup | "Kim ne getiriyor" listesi: misafir dahil her üye ekler ve üstlenir, başkasınınkini organizatör siler; sürüm çakışması; kamp şablonu (GRP-11, AC1) | `19026d9` |
| Güvenlik | Denetim düzeltmeleri D-01–D-07: idempotent tekrarda güncel üyelik ve rol, OG imzası veritabanında, plan ve oylama yazması organizatörde (RLS), misafir e-postası kapalı, hata logunda serbest metin yok, paylaşım önbelleği linkin ömrünü aşmaz, fonksiyonlar PUBLIC'e kapalı doğar ([54](54-denetim-brifi.md)) | `abd971d` |
| Grup | Takvime ekle: karar sonrası `.ics`, tüm gün etkinlik, konumda tesis ve ilçe, üye adı yok, yeniden kilitte aynı etkinlik güncellenir (GRP-13, AC1) | `27303d7` |
| Grup | Koltuk özeti: araç, boş koltuk, araçsız gelen ve koltuk açığı; yalnız "Geliyorum" diyenler, plan yanıtında sunucu alanı (GRP-04 AC4) | `c940c1f` |
| Defter | Harcama ekleme, düzenleme, silme: eşit, paylı ve tutar bazlı bölüşüm; kuruş kalanı üye sırasıyla; zorunlu Idempotency-Key; değişiklik kaydı; olası mükerrer uyarısı; birleştirmede taşıma (LED-01, AC1–AC7) | `5fcff8a` |
| Defter | Borç durumu ve hesaplaşma önerisi: net = ödediği − payı, Σ net = 0, açgözlü eşleştirme en çok N−1 transfer, kuruş hassasiyeti; ayrılan üye "Ayrılan üye" adıyla (LED-02, AC1–AC3) | `7834d4b` |
| Defter | "Gönderdim / Aldım / Almadım": borçlu açar, alacaklı onaylar ya da itiraz eder, borçlu geri alır ya da yeniden işaretler; onaylı transfer borç durumundan düşer; birleştirmede iptal ve taşıma (LED-03, AC1–AC3) | `a9cd80e` |
| Defter | IBAN paylaşımı: mod-97, zarf şifreleme, maskeli okuma, yalnız borçluya tam IBAN ve her deneme güvenlik olayı; kaydetmede yeniden doğrulama (10 dk); bayrak S-04'e kadar kapalı (LED-04, AC1–AC5) | `7da1f0e` |
| Defter | CSV dışa aktarma: yalnız organizatörler; 15 dakikalık, tek kullanımlık bağlantı; kimliksiz indirme; harcamalar, onaylı transferler, üye etkisi ve toplam net; IBAN yok, formül enjeksiyonu engelli (LED-05, AC1) | `b5eec99` |
| Bildirim | Uygulama içi bildirim: katılım, oylama, karar ve teyit isteği, tesis, harcama ve transfer olaylarından dağıtım; alıcılar işin çalıştığı anda; işlemi yapana yok; tekrar yok; kutu ve okundu işareti (NOT-01) | `9767c19` |
| Bildirim | E-posta bildirimleri: oylama, karar, tesis ve teyit isteği doğrulanmış adrese hemen; katılım ve harcamalar günlük özette (19:00); işlem iletisi, tekrar yok (NOT-02) | `96a74c2` |
| Bildirim | Zamanlanmış işler: oylamanın son 24 saati oy vermemişlere, hava uyarısı (0–3 gün kala, eşikli), plan tamamlanma ve 90 gün sonra arşiv, "tarih adayları geçti" hatırlatması; hepsi bir kez (NOT-J) | `a7a1b46` |
| Bildirim | Mobil push sunucu tarafı: cihaz kaydı ve silme, push alan türde kayıtlı üyenin her cihazına bir kez, sabit metin (kişisel veri yok), geçersiz cihaz iptali; sağlayıcı seçilene kadar kapalı (NOT-03) | `4763542` |
| Hesap | Hesap silme: yeniden doğrulamayla talep, 14 gün geri alma, oturumlar hemen biter, bekleme süresinde uçlar kapalı; kalıcı silmede "Silinmiş üye", organizatörlük devri, IBAN, cihaz, bildirim ve arama silinir; organizatörsüz plan 30 gün sonra silinir (ACC-05, AC1–AC3) | `433c274` |
| Hesap | Rıza tercihleri: aydınlatma okundu kaydı (güncel sürüm), analitik ve pazarlama ayrı ve yalnız değişince; pazarlama e-postası gönderim anında rızayla; İYS aktarım işi (bağlantı seçilene kadar kapalı) (ACC-06, AC1–AC3 sunucu tarafı) | `e658c11` |
| Hesap | Veri dışa aktarma: 24 saat geçerli kayıt, sahibine 15 dakikalık tek kullanımlık bağlantı (oturuma bağlı), kimliksiz indirmede JSON belge anında üretilir; başka üyelerin adları yok (ACC-07, AC1) | `1850e71` |
| Hesap | Apple ve Google ile giriş (web): code + PKCE S256, girişim çerezi, tek kullanımlık girişim; ID token imza, `iss`, `aud`, süre ve `nonce` sunucuda; eşleştirme `iss + sub`; e-postası mevcut hesap otomatik bağlanmaz, aynı tarayıcıda e-posta koduyla bağlanır; yeni hesap doğrulanmış e-posta ve davet kodu (ya da misafir üyelik) ister; mobil yol SES-M ile (ACC-02, AC1) | `a64f305` |
| Hesap | Mobil oturum: e-posta koduyla ve Apple/Google yerel SDK ID token'ıyla giriş; 15 dakikalık ES256 erişim JWT'si; dönen refresh ailesi (yalnız özet; ardıl türetilmiş, 10 sn tolerans, sonrası tekrar kullanım → aile iptali ve yüksek olay); her Bearer isteğinde aile ve hesap durumu denetimi; Bearer'da CSRF yok, `Origin` kuralı sürer; çıkış, tüm cihazlardan çıkış, hesap silme ve askıya alma aileyi hemen kapatır; aile ve IP başına yenileme sınırı; dökümde mobil oturumlar (SES-M) | `bd46b36` |
| Platform | Rızaya bağlı analitik: PRD §13 olay sözlüğünden 21 sunucu olayı; her başarılı olay günlük toplam sayacı artırır (kişiye bağlanmaz), olay satırı yalnız analitik rızası olan etkin kullanıcıda ve yalnız takma kimlikle (pepper'lı HMAC); hata ve tekrar oynatılan yanıt sayılmaz; rıza geri alınınca ve hesap silme talebinde satırlar silinir; 13/25 ay saklama işi; North Star ve huni için operatör raporu (`analytics-report`) (PLT-01, A kapsamı) | `bc267db` |
| Platform | Performans bütçesi ve yük testi: api ayrı süreçte, altı senaryo (Radar sıcak/soğuk, tesis sayfası, grup planı sayfası, davet önizleme, oy yazma), tam ve stres profili; hepsi NFR-01 bütçesi içinde; ölçüme göre yeni önbellek gerekmedi (oturum, sayaç, Radar sonucu); CI'da her push'ta smoke koşusu (PERF; 40 §13.5) | `3575ced` |
| AI | AI kapalı yolu: `assistant` modülü, `/v1/assistant/parse` ve `/v1/assistant/narrate` uçları; `ai.enabled` ve `ai.narration.enabled` bayrakları kapalı başlar (S-03 KVKK kararı ve AI servisi bekleniyor); kapalıyken ya da AI servisi yokken 503 `ai-unavailable` (`reason`), istemci forma ve şablona döner; bayrak okunamazsa AI kapalı; kapılar (şema, CSRF, `ai`/`ai-anon` sınırı) AI kapalıyken de çalışır; anlatımda yetki AI'dan önce (AI-0; PRD AI-03 AC1–AC2) | `81ef3cd` |
| AI | AI servisi iskeleti: ayrı `ai` süreci (Python/FastAPI, veritabanısız, kilitli bağımlılıklar), servis JWT'si (Ed25519, `aud=ai`, ≤ 60 sn, tek kullanımlık `jti`, kapsam; LLM kapsamı bütçe rezervasyonu ister), worker'ın gece ürettiği imzalı referans paketi (etiket, ilçe, bölge, maskeleme sözlükleri; imza, şema ve sürüm geri düşürme denetimi), maskeleme ucu (e-posta, telefon, sağlamalı IBAN/kart/TCKN, plaka, adres, sağlık ve özel nitelikli terimler, adlar; kalan uzun rakam dizisinde engel), api'de `AiServiceClient` portu; LLM uçları şimdilik 503 (AI-S; 42 §2, ADR-002) | `884afdb` |
| AI | Doğal dili aramaya çevirme: `ai`'da Türkçe sayı ayrıştırıcı, kanıtlı ara şema (katı), kanıt kuralları E1–E7, salt okunur dört araç (ilçe, his etiketi, bölge, takvim; yalnız referans paketinden), en çok 3 model çağrısı, 2 araç turu, turda 4 çağrı; injection sinyali, etiket kaçışı, sürümlü prompt. api'de yanıtın ikinci doğrulaması, deterministik eşleme (birim çevirisi, 15 dk yuvarlama, toplam bütçe bölmesi, varsayılanlar, belirsizlik çipleri, sınır dışında hata çipi), Radar kuralıyla son denetim; arama otomatik başlamaz. Model sağlayıcısı yalnız yerel/CI senaryolu model; gerçek adaptör AI-E ve S-03 sonrası (AI-01; 42 §4, §5) | `10ee766` |
| AI | Plan anlatımı: olgular beyaz liste (değer ve ad yok), model yer tutuculu en çok 3 cümle yazar; ai'da V1–V7 (biçim, etkin içerik, bilinmeyen yer tutucu, rakam ve sayı sözcüğü, yasak sözcük, bilinmeyen özel ad, dil ve zorunlu uyarı); api'de doldurma ve R1–R4 (sayı doğrulayıcı tolerans 0, yasak sözcük, uzunluk); tek bozuk cümlede şablon; SSE (`sentence`, `fallback`, `done`, `error`; `id` yok, keep-alive, 20 sn tavan); olgu özeti önbelleği 3 saat, Idempotency-Key tekrarı, aktör başına tek akış, oturum yeniden çözümü, istemci kapanınca iptal; Valkey kovalarıyla devre kesici (60 dk, ≥ 50 anlatım, ret > %5; kendiliğinden kapanmaz) (AI-02; 42 §6, 43 §8) | `9d27bda` |
| AI | Bütçe defteri: `assistant` şeması (fiyat, aylık bölümlü defter, günlük sayaç); ai'a gitmeden önce tek işlemde rezervasyon (fiyat, aktör / misafir / anonim havuz / global gün ve ay sınırı, satır kilidiyle paralelde aşılmaz), dönüşte gerçek kullanımla kapanış (`ok`, `rejected_output`, `error`, `timeout`, `unknown`; ulaşmayan istekte bırakma); fiyatsız modelde ya da defter okunamazsa çağrı yok; bütçe doluysa 503 `budget_exhausted`; ai yanıtındaki model `AI_MODEL_ID` ile aynı olmalı; önbellekten anlatım rezervasyonsuz; 5 dakikada bir süpürme; uygulama rolleri yalnız fonksiyonla; defterde kullanıcı kimliği ve metin yok, hesap silinince global sayaç kalır (AI-03; 42 §10, 41 §3.9) | `8a5339a` |
| AI | Eval altyapısı ve CI kapısı: `python -m travel_ai.evals`, kayıt kipinde (ağ ve maliyet yok) beş set: EV-P1 (38 etiketli örnek, 11 kategori), EV-P1A (199 uydurma çıktı), EV-M1 (135 maskeleme örneği), EV-N2 (795 anlatım mutasyonu), EV-R1 (12 injection senaryosu); sert kapılar (sızıntı 0, kanıtsız kabul 0, mutasyon %100, injection hepsi) CI'da her push'ta; yumuşak kapılar temel çizgiye göre uyarı; korumalar kaldırıldığında kapının bozulduğu test edildi; ilk koşunun bulduğu yanlış atma düzeltildi (Türkçe harfsiz ilçe adı). Canlı kip gerçek sağlayıcıdan sonra (AI-E; 42 §12) | `c07b545` |
| AI | Grup kararı özeti: `POST /v1/trips/{tripId}/decision-summary` (plan okuma yetkisiyle; plan dışı 404); şablon her zaman hazır, AI yalnız `ai.enabled` ve yeni `ai.summary.enabled` (migration 0048, kapalı) açıkken; LLM'e yalnız sayı ve kısa kimlik (öndeki seçenekler; tarih ve tesis adı yer tutucudan, üye adı ve oy hiçbir aşamada yok); ai'da `/internal/v1/summarize` ve S1–S7 (sonuç iddiası ve eksik öndeki seçenek dahil), api'de ikinci sayı denetimi; bütçe amacı `summary`, 3 saatlik olgu önbelleği, aktör ve plan başına tek çağrı; EV-S1 (417 mutasyon) CI kapısında (AI-04; 42 §3 UC-3) | `c76560b` |
| Sertleştirme | Gözlemlenebilirlik: W3C `traceparent` (gelen iz yok sayılır; api → ai başlıkla, api → outbox → röle → worker iş gövdesinde ayrı alanla), JSON log (`LOG_FORMAT`; staging ve prod'da zorunlu json; iz ve istek kimliği, ikinci hat maskeleme, `http.request` erişim satırı), iç sağlık portunda `/metrics` (HTTP rota şablonu, kuyruk, outbox yaşı, AI çağrı / jeton / bütçe reddi; seri sınırı), güvenlik olayında `traceId`; ai'da iz bağlamı ve olay loglarında `traceId` (kimliksiz istekte yok); OTel SDK paket onayı bekliyor (P-08; 40 §16) | `4638c1e` |
| Sertleştirme | CI güvenlik kapıları (`security` işi, `tools/ci-gates`, bağımlılıksız): sır taraması (ağaç ve itilen aralıkta eklenen satırlar, değer yazılmaz), SAST (projeye özel kurallar, gerekçeli bastırma), migration değişmezliği ve genişlet / daralt kuralları, lisans (yasaklı ve bilinmeyen durur), bağımlılık açığı (OSV + CISA KEV; KEV, kritik, yüksek durur; süreli istisna), CycloneDX 1.6 SBOM çıktısı; imaj, imza ve Python lint araçları bekliyor (P-02; 40 §17.1) | `bd2a458` |
| Sertleştirme | Yedek ve geri yükleme: `backup_agent` rolü (salt okur, `pg_read_all_data` + BYPASSRLS); tutarlı anlık görüntüden şifreli (AES-256-GCM) mantıksal yedek ve sırsız manifest; `backup-verify` ayrı `travel_restore` veritabanına yükler, migration sağlama toplamı, satır sayısı, RLS, uygulama rolü yetkileri ve masraf dengesini karşılaştırır, süreyi ölçer; `post-restore` oturum, yenileme ailesi, cihaz kodu, giriş kodu ve gizli e-postayı iptal eder (KEY-05); 24 saat kuralı için `place-takedown` operatör komutu (ADM-06 AC2); runbook [55](55-runbook.md) | `2abf7e2` |
| Rotalama | Aylık OSM güncellemesi (A senaryosu): `valhalla.sh verify` PBF'i Geofabrik `.md5`'iyle karşılaştırır, `build` sha256 kaydı olmadan ya da dosya değiştiyse derlemez; aday motor (`candidate`, 8003); `routing-smoke` sabit 20 çifti (5 çıkış × 4 pilot hedef) iki motorda ölçer, %15 üstü sapma, kaybolan bağlantı ya da ilk kurulumda aralık dışı süre çıkış 3 ve gerekçeli onay; etkin sürüm varken yeni sürüm yalnız bu sürümün 7 günden yeni raporuyla etkinleşir (`routing-dataset --smoke`; geri dönüş rapor istemez; denetimde rapor özeti); `prune` etkin ve bir önceki sürümü bırakır; runbook [55](55-runbook.md) §5 (GEO-03) | `5e0128b` |
| Sertleştirme | P0 çapraz test seti: uç matrisi (spec'ten okunan 94 uç; kimliksiz 401, CSRF beş saldırı biçimi 403 ve olay, BOLA / IDOR 404, BFLA 403, Idempotency-Key 400, spec tabanlı bozuk gövde 422, büyük ve derin gövde 413 / 4xx, çıkış sonrası 401; her retten önce ve sonra tablo özeti, yan etki yok); log ve çıkış taraması; başlangıç reddi testleri ve çıkış envanteri; bulgu: `test-only-` örnek sırları staging ve prod'da kabul ediliyordu, düzeltildi; ayrıntı [40](40-architecture.md) §17.1 (SEC-1) | `30057f4` |
| Sertleştirme | P0 kanıt paketi: 68 P0 kontrolün durumu test kanıtıyla ([56](56-guvenlik-kanit.md), red-team sonuç dosyası [56-p0-sonuclar.yaml](56-p0-sonuclar.yaml)); Geçti 33, Kaldı 1, Engellendi 29 (barındırma 16, admin 8, web 2, CAPTCHA, IdP kaydı, ikisi birden), Uygulanmaz 5; P0 yayın kapısı ENGELLİ; kapatılan açıklar: staging ve prod TLS'siz veritabanı / Valkey adresiyle başlamaz (KEY-01, NET-01), sahte X-Forwarded-For kota anahtarını değiştirmez testi (NET-03), teslimden önce çıkarılan üye testi (BUS-05); açık bulgu AUT-02: e-posta kotasıyla başkasının girişi bir saat kilitlenebilir (karar bekliyor) | `ac9e694` |
| Güvenlik | AUT-02 düzeltmesi (sahip kararı: CAPTCHA sağlayıcısı): sağlayıcıdan bağımsız sunucu doğrulaması (Turnstile ya da hCaptcha, `platform/captcha.ts`); eşik aşılınca geçerli token geçirir, tavan e-posta başına saatte 10, IP başına saatte 60 ek kod; token sağlayıcıya sorulmadan Valkey `SET NX` ile tüketilir (AUT-05), sağlayıcı ya da depo yoksa 503; IP aşımında token CSRF ve gövde doğrulandıktan sonra değerlendirilir; Turnstile `action` ve `hostname` denetimi, hCaptcha `sitekey`; IP gönderilmez; plana katılma ucuna da bağlandı (GRP-03 AC5); staging/prod sağlayıcısız başlamaz; 56: Geçti 35, Kaldı 0, Engellendi 28 | `2843869` |
| Güvenlik | Codex denetimi 2 düzeltmeleri (8 bulgu): D2-01 e-postada tek kullanımlık giriş bağlantısı (`POST /v1/auth/otp/link`, sahip kararı; CAPTCHA'lı ek kod tavanı 10 dakikada 1); D2-02 bildirimlerde teslim anı yetkisi (e-posta, push, günlük özet; 0049); D2-03 yedek aracında parola `PGPASSFILE` ile, izinli çocuk ortamı; D2-04 SSE anlatımında teslim kapısı ve 20 sn kesin kapanış; D2-05 hCaptcha akış başına site anahtarı; D2-06 CI'da tabansız koşu tam geçmişi tarar; D2-07 SAST bastırma kaydı (inceleyen, bitiş, adet); D2-08 AI servisi tek süreç, yeniden başlatma öncesi token reddi; CI kanıt pilotu (AUT-02, BUS-05; JUnit → kanıt eseri); 56 yeniden değerlendirildi: Geçti 26, Doğrulanacak 7, Kaldı 0, Engellendi 30, Uygulanmaz 5 | `6086372` |
| Sertleştirme | Paylaşım kartı çiziminde süre bütçeleri ayrıldı (RES-01): alt süreç ısınma çizimiyle hazır bildirir; açılış en çok 10 sn, iş başına 3 sn yalnız hazır sürece gönderildiği andan sayılır (CI'da ilk çizim açılış yüzünden 3 sn'yi aşıp varsayılan karta düşmüştü). Aynı düzeltmede süre aşımında öldürülen sürecin geç gelen çıkış olayının yeni sürecin işini kapatması giderildi. Testler `og.unit` (+2; yavaş açılan alt süreçle, üç mutasyonla denetlendi) | `7ad6c16` |
| Güvenlik | Codex denetimi 2 kanıt açıkları kapatıldı (yalnız test; uygulama kodu değişmedi, yeni hata bulunmadı): AZ-01 matriste katı doldurma (alt kaynak kimliği gerçek ve bu plana ait) ve uç başına olumlu kontrol (okuma: spec başarı kodu + şema; sürümlü yazma: bayat sürümle 409); AZ-02 `actor-context.int` (üretim havuzu, aynı bağlantıda A → B → misafir, geri almada bağlam düşer); AZ-03 önbellek A/B (kimliğe bağlı her GET `no-store`, saklanabilir yanıt kimlikten bağımsız; idempotency A/B); API-02 rol × alan yazma matrisi (34 hücre); SES-02 rol düşürme, devir ve çıkarma aynı oturumda hemen etkili; BUS-02 eşzamanlı ve çelişen transfer işlemleri. Her test bir mutasyonla denetlendi. 56: Geçti 32, Doğrulanacak 1 (INP-02, araç kararı), Kaldı 0, Engellendi 30, Uygulanmaz 5 | `c4045fc` |
| Güvenlik | Codex denetimi 3 düzeltmeleri (5 bulgu; düşen 5 P0 satırı yeniden Geçti): D3-01 e-postadaki giriş bağlantısının web sayfası `/giris/baglanti` (sahip kararıyla web'e yalnız bu sayfa; token yalnız `#` parçasından, açılınca istek yok, "Giriş yap" ile); D3-02 0049 öncesi kapsamsız plan iletileri 0051 ile sonlanır, yenisi CHECK ile reddedilir, silinen plan etkin sayılmaz, worker kapsamsız plan iletisini göndermez; D3-03 saklı anlatımın tekrar oynatılmasında da 20 sn kesin kapanış; D3-04 JUnit okuyucu `<error>`, kesik XML ve tutarsız özeti reddeder, CI yalnız maskeli kanıtı yükler; D3-05 paylaşım kartı alt süreci çöktükçe üstel geri çekilme; AZ-03 paylaşım bağlantılarında gerçek token'la A/B/anonim önbellek testi. Her düzeltme bir mutasyonla denetlendi. 56: Geçti 32, Doğrulanacak 1, Kaldı 0, Engellendi 30, Uygulanmaz 5 | `cd88b3d` |
| Backend | BE-A G-01: sözleşmede kalan üç uç. `DELETE /v1/trips/{tripId}` yalnız organizatör, veritabanı bariyeriyle; geri alınamaz; üyelere bildirim. `PATCH /v1/me` görünen ad. `POST /v1/waitlist` her durumda aynı 202, tek fonksiyon, İYS kuyruğu. Migration 0052; kullanıcı sözleşmesinde bekleyen uç kalmadı | `ac80184` |
| AI | BE-A G-02: AI işlem kaydı (`trips.ai_action`, migration 0053). Karar özeti kayda yazılır: model, istem sürümü, maskeli girdi, maliyet. Herkes kaydı görür; organizatörler onaylar (gruba yayımlar, öncekinin yerini alır) ya da geri alır (kesin). Plan anahtarı `settings.aiEnabled` ve kişisel anahtar `PATCH /v1/me` `aiEnabled`: kapalıyken LLM çağrılmaz. Üç yeni uç (104/104). Beş mutasyonla denetlendi | `2c5a3aa` |
| Backend | BE-A G-03 ve G-04: paylaşım kartında açık oylama ve kararda katılım sayısı (migration 0054); davet kartında sayı yok (GRP-02 AC5, sahip kararı); davet oluşturma yanıtı `ogImageUrl` taşır. Yerel Swagger aracı iki sözleşmeyi listeden açıyor (O-07). İki mutasyonla denetlendi | `691f3ce` |
| Güvenlik | Codex denetimi 4 düzeltmeleri (8 bulgu, migration 0055; düşen 9 P0 satırı yeniden Geçti): D4-01 temizlik zamanı yalnız organizatörün silmesiyle, temizlik yalnız silinmiş ya da sahipsiz planı alır; D4-02 aktör yardımcıları silinen planı saymaz (grup Radar araması, planı ve paylaşımı silme anında kapanır; Radar okuma ve paylaşım tetikleyicisinde ikinci bariyer); D4-03 geri alınan oy durumuna eşzamanlı geç AI yazması düşer (`ai_action_state_uq`); D4-04 bekleme listesi pazarlama isteği doğrulanmadan İYS'ye gitmez, yanıt 250 ms taban süreli; D4-05 silme bildirimi alıcıları silme anında saklanır (`deleted_trip_recipient`); D4-06 OG kartı `public, no-cache` + ETag (304); D4-07 yerel Swagger vekili loopback hedef, boyut ve süre sınırı; D4-08 onay alanları yalnız yayımlamada. Denetimin istediği iki kabul testi yazıldı (silme yaşam döngüsü; eşzamanlı geri alma ve geç teslim). Her düzeltme mutasyonla denetlendi. Sahip kararı bekleyen: bekleme listesi adres doğrulama adımı (EKSIKLER §5 madde 11). 56: Geçti 32, Doğrulanacak 1, Kaldı 0, Engellendi 30, Uygulanmaz 5 | `f60cbe3` |
| Backend + web | Bekleme listesi pazarlama izni için çift onay (sahip kararı 18.12.2026, D4-04; migration 0056): istekte adrese tek kullanımlık onay bağlantısı (256 bit, satırda HMAC'i, 7 gün; listedeki onaylanmamış adrese 24 saatte bir); `POST /v1/waitlist/marketing-confirmation` bağlantıyı tek `UPDATE` ile tüketir ve rızayı istekteki metin sürümüyle yazar; İYS yalnız onaydan sonraki kaydı alır. Web'e yalnız onay sayfası `/bekleme/onay` (giriş bağlantısı deseni: `#`, tıklamayla tek istek). Panel: A-12'de pazarlama durumu sütunu ADM-09'a yazıldı. Yedi mutasyonla denetlendi; tarayıcıda denendi | `b7fe4f8` |
| Arka servis | Saklama işi (41 §15; DAT-01, DAT-05; migration 0057): saatlik `data-retention` kuyruğu 18 adımla süresi geçen giriş kodu, OIDC girişimi, cihaz bağlama kodu, defter dışa aktarma bağlantısı, oturum, mobil oturum ailesi, dışa aktarma talebi, davet edilmiş bekleme kaydı, bildirim, e-posta adresi ve satırı, idempotency anahtarı, olay kutusu, tüketici kaydı, sürüş süresi önbelleği ve AI günlük sayacını siler; dış tıklamayı 90 günde anonimleştirir; denetim, güvenlik olayı, dış tıklama ve AI defteri bölümlerini süresi dolunca düşürür. Her adım migrator sahipli fonksiyonda; worker'ın tablolara silme yetkisi yok. Etkilenen adım `platform.retention_run`'a yazılır (panelde A-14). Ek: worker kapanırken süren zamanlama eşitlemesi yeniden deneme kurup süreci açık tutuyordu; düzeltildi (birim testi) | bu commit |
| Backend + web | Pazarlama e-postasından çıkma (ACC-06 AC3; migration 0058): her pazarlama iletisine 256 bitlik yeni bağlantı (özeti `identity.marketing_unsubscribe_token`'da, 1 yıl), metin sonunda `/eposta/cik#<token>` sayfası ve RFC 8058 tek tıkla ret başlıkları; `POST /v1/marketing-unsubscribe/{token}` (kimlik yok sayılır, CSRF gerekmez, 204 / tek tip 400); ret adrese uygulanır (hesap + onaylı bekleme listesi; hesap ayarındaki ret de); gönderim anı kontrolü adresin en son kararına bakar; bağlantısız pazarlama satırı gönderilmez; saklama 19. adım. `/bekleme/onay` oturumlu kullanıcıda CSRF başlığı göndermiyordu, düzeltildi | `migrations.int` (0058), `waitlist.int`, `consents.int`, `worker.int`, `unsubscribe.unit`, web `lib` testleri; 0058'de yedi mutasyon yakalandı; yerel tarayıcıda denendi (masaüstü ve 375 px: açılışta istek yok, token adres çubuğundan siliniyor, tek tıkla 204 ve veritabanında ret; bilinmeyen bağlantıda 400 ve tek tip mesaj; bağlantısız açılışta düğme yok; klavye odağı görünür; [ekran 19](denetim/2026-12-18/19-eposta-cik-ret-kaydedildi.jpg), [ekran 20](denetim/2026-12-18/20-mobil-eposta-cik.jpg)) | Var (kampanya şablonu ve gönderim işi yok; panel görünümü admin diliminde) |
| Güvenlik | Codex denetimi 5 düzeltmeleri (7 bulgu, migration 0059): D5-07 pazarlama bağlantısı yalnız konunun adresine giden iletiye üretilir, adres değişmez, hesap reti yalnız oturumdaki kullanıcının kendi hesabı için; D5-09 taşıyıcıya devirden hemen önce bağlantı ve güncel karar yeniden sorulur; D5-08 migrator bekleyen migration'ları ve yetki betiğini tek transaction'da uygular, geri alma 0057 worker yetkisini verir; D5-04 e-posta saklaması sonuçlanma anından (`closed_at`); D5-03 iş süre bütçesi (iptal, işleyiciyi bekleme, kalan süreyle sorgu sınırı, imha kaydı silmeyle aynı transaction'da); D5-02 onay ve çıkma sınıfları her kimlikte IP'ye göre; D5-05 CodeQL kapısı tarama kaydı, dil ve bulguya bağlı istisna ister | `migrations.int` (0059), `worker.int`, `retention.int`, `rate-limit.int`, `job-budget.unit`, `gates.unit`; 12 veritabanı ve 7 API/worker mutasyonu | Var (CI koşusu 50378767259 ve CodeQL koşusu 50378767417 yeşil, INP-02 Geçti; ürün sorusu: bağlantının tekrar kullanımı, EKSIKLER karar 13) |
| Admin | ADM-S (migration 0060): ayrı `api-admin` süreci (kendi origin'i, çerezi ve veritabanı rolü `app_admin`) ve `admin-web` (Next.js statik çıktı, Ingot UI; koyu menü, açık içerik, Okyanus mavisi (20.12.2026; önce orman yeşili); TR ve EN). Kurumsal SSO (OIDC; PKCE, `state`, `nonce` ve tarayıcı bağlaması) ile giriş; MFA zorunlu (`amr`/`acr`); hassas işlem için aynı hesapla 5 dakikalık yeniden doğrulama; boşta 30 dk, mutlak 8 saat; CSRF ve Origin kontrolü; rolsüz admin yalnız oturum uçlarını kullanır. Veritabanında: rol ataması silinmez, yalnız geri alınır; ilk admin yalnız bir kez ve yalnız migrator ile (`admin-grant` komutu hedef veritabanını ekrana yazar); oturum bağı ve MFA kanıtı değişmez; rol düşünce ya da admin devre dışı kalınca oturumlar aynı transaction'da iptal; saklama biten girişimi 1, oturumu 90 gün sonra siler (iki adım saatlik işin `retention_steps()` listesinde). Ekranlar: A-01 Genel bakış (`GET /admin/v1/overview`), A-21 Hesabım; menünün 20 öğesinin hepsi sayfa (18'i planlı ekran: dilim ve gereken rol yazılı). Yerel deneme kimlik sağlayıcısı (`admin-dev-idp`; staging ve prod'da başlamaz). Kapsam envanteri [ADMIN_KAPSAMI.md](../ADMIN_KAPSAMI.md): sözleşmede 93 işlem, 7'si uygulandı ve panelde kullanılıyor, 86'sı listeli bekliyor (kapı testi). Ek: 0059 göç testi sonraki göçlerden bağımsız hâle getirildi. Dilim içinde bulunup düzeltilen: iki admin saklama adımı önce listede yoktu, iş onları çalıştırmazdı | `admin.unit` (9), `admin.int` (12), `admin-routes.unit` (3), `migrations.int` (0060), admin `nav.test` ve `static-output.test` (4); 4 API, 6 veritabanı ve 2 envanter mutasyonu yakalandı; tarayıcı turu ([UYGULAMA_DENETIM_RAPORU.md](../UYGULAMA_DENETIM_RAPORU.md) §9) | Var (CI koşusu 50485134002 ve CodeQL koşusu 50485134037 yeşil, `8e01ec3`; AUT-01 Geçti; birleştirmede CodeQL `js/bad-tag-filter` düzeltildi; açık: üretim IdP, EKSIKLER karar 15) |
| Admin | ADM-07 (migration 0062): rol yönetimi, ikinci admin onayı, denetim kaydı. Rol verme ve alma talep olarak açılır, ikinci bir admin onaylayana kadar etkisiz (sözleşme esas, Karar 17: "rol alma tek admin" önerisi uygulanmadı); kendine talep iki yönde yasak; karar veren isteyen ve hedeften farklı; onay ve devre dışı bırakma 5 dakikalık yeniden doğrulama ister, ret istemez; talep 72 saat geçerli, silinmez, karar bir kez verilir; son etkin admin düşürülemez ve kapatılamaz; admin rolündeki kişi önce talep ve onayla düşürülür. Yazma yalnız migrator sahipli fonksiyonlarla, aktör oturumdan; kilit ve kilitten sonra aktör denetimiyle eşzamanlı karşılıklı alma en çok birinde başarır (BUS-02). Break-glass: iki etkin adminden az iken `admin-grant`. Uçlar: yöneticiler (liste, ayrıntı, devre dışı), rol talepleri (aç, listele, onayla, reddet), denetim kaydı (admin sorgusu ve ayrıntısı kayda yazılır; 31 gün sınırı; imleç; maskeli IP) ve sözleşmeye eklenen kendi kaydım (`GET /admin/v1/me/audit-logs`, bütün roller). Ekranlar: A-18 Yöneticiler ve roller, A-17 Denetim kaydı (CSV, formül enjeksiyonuna karşı kaçışlı). Seed: üç sentetik admin, bekleyen, reddedilmiş ve süresi dolmuş talep. Kapsam: sözleşmede 94 işlem, 17'si uygulandı ve panelde kullanılıyor, 77'si listeli bekliyor. Turda bulunup düzeltilen 6 arayüz hatası ([UYGULAMA_DENETIM_RAPORU.md](../UYGULAMA_DENETIM_RAPORU.md) §10) | `admin.int` (15; ADM-07 3), `migrations.int` (0062 ve yarış testi), admin `csv.test` (3); API birim 311, API entegrasyon 338/338, `migrations.int` 85 (1 atlandı); 2 veritabanı mutasyonu yakalandı (dört göz, kilit sonrası aktör denetimi); tarayıcı turu (§10) | Var (CI koşusu 50607351047 ve CodeQL koşusu 50607351098 yeşil, `d97a394`; AZ-05 Geçti; ilk koşu SAST'ta düştü, `sql.ref` ile düzeltildi; açık: karar notu sözleşmede yok G-44, admin idempotency deposu G-29) |
| Güvenlik | Codex denetimi 6 düzeltmeleri (5 bulgu, migration 0061): D6-01 rıza kararının sırası istek zamanı değil, kilitten sonraki ekleme sırası (`decision_seq`, `decided_at`); bağlantıdan ret, bekleme listesi onayı ve hesap ayarı ortak adres kilidi alır; gönderim izni, güncel görünüm, analitik ve İYS aynı sırayı kullanır, İYS adres başına en eski bekleyeni alır. D6-02 saklama adımı dolu gruptan sonra süre bitince yarım sayılır, iş başarısız olur. D6-03 migrator ve CI kapısı tek transaction'da çalışmayan deyimi reddeder; bakım yolu 55 §6. D6-04 CodeQL kapısında kural dizini–kimlik, tam sayı önem, dile bağlı paket, parmak izli istisna. D6-05 sürüme bağlı geri alma yetki dosyaları (`packages/db/rollback-grants`). P0: BUS-02, INP-02, AZ-02 CI'da Geçti ([56](56-guvenlik-kanit.md); CI koşusu 50549902228, CodeQL koşusu 50549902320) | `e856d21` |
| Admin | ADM-13, 1. dilim (migration 0064; sahip kararı 21.12.2026, Karar 30): panelde şifreli giriş. Kullanıcı adı ya da e-posta + şifre oturum açmaz, 10 dakikalık bilet verir; oturum doğrulama uygulaması koduyla açılır (TOTP; kod bir kez kabul edilir, ilk girişte kurulum). Şifre yalnız Argon2id özetiyle saklanır (Node.js yerleşik, yeni bağımlılık yok), maliyet sürümlü; politika en az 12 karakter, yaygın ve bağlama özgü değerler ret. Hesap açma, şifre değiştirme ve doğrulayıcı sıfırlama yalnız operatör komutuyla (`admin-local`; şifre argüman değil), değişince oturumlar kapanır. Deneme sınırları kimlik + IP, kimlik ve hesap başına; bilinen cihaz kendi sayacını kullanır (G-105). Panelde giriş formu, kod ve kurulum adımı, şifreli hesapta yeniden doğrulama penceresi. Yarım: kayıt, e-postayla şifre yenileme, kurtarma kodu ve bildirim (AUT-04), yerel hesapların panelden yönetimi, QR; telefon ve Apple ile giriş başlanmadı (G-104). Kanıt: [56-guvenlik-kanit.md](56-guvenlik-kanit.md); CI koşusu 50764183480, CodeQL koşusu 50764183482 | `caece3d`, `7b72328` |
| Admin | ADM-14 (migration 0065; Karar 30 devamı, G-103, G-106): panelden kayıt ve e-postayla şifre yenileme. Kayıt e-posta bağlantısıyla doğrulanınca rolsüz yerel hesap açılır; şifre istek anında Argon2id ile özetlenir. Yenileme bağlantısı 30 dakika, kayıt bağlantısı 60 dakika (Varsayım), 256 bit, tek kullanımlık, yalnız SHA-256 özeti saklanır; bağlantı panelin sabit adresinden kurulur (MAIL-01). İstek uçları hesap olsun olmasın aynı 202'yi verir (AUT-02). Hesap açma, şifre değiştirme ve güvenlik e-postası yalnız migrator sahipli üç fonksiyonla; `app_admin` hesap açamaz. SSO isteğe bağlı: altı `ADMIN_OIDC_*` değeri boşsa panel SSO'suz başlar; `GET /admin/v1/auth/methods`. Panel: `/giris/dogrula`, `/giris/sifre-yenile`; kayıt ve şifremi unuttum gerçek istekle. Panelin içi Loopo gibi açık (Karar 32) | API birim 351, API entegrasyon 367 (admin-account-recovery 12, admin-sso-off 4), `migrations.int` 85, panel 11, giriş kalıbı 15; tarayıcıda gerçek arka uçla kayıt, kullanılmış bağlantı reddi, şifre yenileme ve yeni şifreyle giriş (21.12.2026). CI 50779797837 ve CodeQL 50779797838 yeşil (`5eb7067`); arada CodeQL kapısı testteki bir özet karşılaştırmasını yanlış alarmla işaretledi, karşılaştırma veritabanına taşındı, istisna eklenmedi |
| Admin | ADM-15 (migration 0066; Karar 31, G-104): panelde telefonla giriş. Numara + 6 haneli SMS kodu (5 dakika, tek kullanım, en çok 5 deneme; kod HMAC özetiyle saklanır, karşılaştırma sabit sürede), sonra doğrulayıcı kodu (AUT-01); numara bağlı olsun olmasın aynı 202 (AUT-02). Hız sınırı IP, numara, girişim ve genel sayaçla, veritabanından ve SMS'ten önce (RES-01). SMS mühürlü kuyrukla worker'dan gider; yerelde dosyaya yazılır, üretimde sağlayıcı seçilene kadar kapalı. Numara operatör komutuyla bağlanır (`admin-local set-phone`, `clear-phone`). Giriş ekranında "veya"nın altında Google, Apple ve Telefon düğmeleri kendi işaretleriyle; "Deneme hesabı seç" kalktı. | API birim 358, API entegrasyon 379 (yeni: admin-phone-login 12), migrations 86, panel 11; SAST, sır taraması, migration, sınır, eslint temiz. Tarayıcıda gerçek arka uçla numara → SMS kodu (worker dosyasından) → yanlış kod reddi → doğru kod → doğrulayıcı kodu → panel (21.12.2026) |
| Admin | ADM-16 (migration 0067, 0068; Karar 33, Karar 34, G-104, G-108, G-101): giriş yollarının anahtarları panelden ve panelde Google ve Apple ile giriş. A-16'da Google, Apple ve SMS (Netgsm, İleti Merkezi) anahtarları; sırlar zarf şifrelemesiyle (`INTEGRATION_SECRET_KEK`, admin ve worker'da aynı), bir daha gösterilmez (son 4 karakter), yalnız admin ve yeniden doğrulamayla değişir, denetim kaydına değer yazılmaz (KEY, LOG-01); deneme SMS'i yöneticinin kendi numarasına (saatte 3, günde 10). A-01'de "Giriş yolları" kartı. Google ve Apple yalnız ilk adım: state, nonce, Google'da PKCE; Apple form ile döner, kod tarayıcıya yalnız adresin `#` kısmında kısa ömürlü bir devir değeriyle verilir; ardından doğrulayıcı kodu (AUT-01). Hesap yalnız var olan yerel hesaba bağlanır (önceki bağ ya da sağlayıcının doğruladığı e-posta), yeni hesap açılmaz (AZ-05). A-21'de bağlı hesaplar ve bağı kaldırma (yeniden doğrulama). G-101: istemci adresi tek yardımcıdan, `X-Forwarded-For` yalnız güvenilen vekilden (NET-03). setup.sh: anahtar deposunun ana anahtarı, `TRUSTED_PROXY_ADDRESSES`, `admin_cert` (DNS doğrulaması) ve `admin_site` (yalnız özel ağ) | API birim 381, API entegrasyon 396 (yeni: admin-login-providers, admin-social-login 8, client-ip 3), migrations 88, panel 11; SAST, sır taraması, migration, sınır, eslint temiz. Tarayıcıda (yerel, sahte anahtarlarla): A-16'da kaydetme, maskeleme, eksik ve hatalı alan, deneme SMS'i, bağlantıyı kaldırma; Google başlangıç adresi, dönüş sayfalarının hata durumları; A-21'de bağı kaldırma (21.12.2026). Google'ın ve Apple'ın kendi sayfalarıyla deneme yapılmadı |
| Admin | ADM-10 (migration 0063, 0069, 0070, 0071; G-07, G-16, G-44; 23.12.2026): sistem durumu, iş geçmişi (30 gün), kuyruk komutları (duraklat, sürdür, şimdi çalıştır, yeniden dene; yeniden doğrulama, gerekçe ve denetim kaydıyla), saklama adımları, gönderimler (maskeli alıcı), analitik özeti ve talep haritası; `AdminOverview.jobs`, `RoleChangeRequest.decisionNote`. Panel kuyruğa bağlanmaz: worker durumu veritabanına yazar, komutu oradan alır. Ekranlar (24.12.2026): A-14, A-19, A-20, A-01 iş kartı, bildirim zili, A-18'de karar notu, işletim örnek verisi (`seed-operations.ts`). Panelin kendiliğinden yenilediği istek oturumun boşta kalma süresini uzatmaz (SES-03). **Kalan:** AI servisinin sağlığı, push listesi, adrese göre pazarlama kararı; sunucuya kurulmadı. | ADM-10 commit'leri. Yerel (24.12.2026): API birim 393/393, API entegrasyon 405/405 (69 dosya), veritabanı 107/108 (yedek rolü testi yerelde atlandı, CI'da koşar), panel 19/19. Tarayıcı turu: denetim raporu §24 |
| Admin | ADM-01, ADM-02 ve ADM-03 (migration 0072; G-33, G-34, G-35, G-29, G-12; 24.12.2026): taslak üzerinde veri girişi (tesis, birim, aktivite seçeneği, sezon, iletişim, fiyat gözlemi, belge bilgisi), alan başına kaynak ve tarih, revizyon gönderme, dört göz onayı, ret, geri çekme, yayından kaldırma ve arşiv, kanıtlı belge doğrulama, medya (imzalı tek kullanımlık yükleme bileti, karantina, ayrı yetkisiz süreçte yeniden kodlama, konum bilgisini silme, 60 saniyelik kanıt adresi), yazmalarda saklanan `Idempotency-Key`. Yayındaki tablolara yalnız veritabanı fonksiyonları yazar; onay kuralı API'de, fonksiyonda ve CHECK'te. Dosyalar sunucunun diskinde (`MEDIA_STORE_DIR`), S3 uyumlu depo aynı arayüzle eklenir. Ekranlar: A-02, A-03, A-04, A-05, A-07, A-01'de onay kuyruğu kartı; örnek veri `seed-catalog.ts`. **Kalan:** Dış bağlantılar sekmesi (ADM-05), Bildirimler sekmesi ve toplu kaldırma (ADM-06), sunucuya kurulum. | ADM-01…03 commit'i. Yerel (24.12.2026): API birim 418/418, API entegrasyon 430/430 (71 dosya; temiz veritabanında da), veritabanı 105/105, panel 51/51; tarayıcı turu ([UYGULAMA_DENETIM_RAPORU.md](../UYGULAMA_DENETIM_RAPORU.md) §25) |
| Admin | Codex denetimi 7 düzeltmeleri (5 bulgu; migration yok, sunucu kodu değişmedi): D7-01 çakışan kayıtta birlikte anlam taşıyan alanlar bütün olarak birleşir, iki tarafın da değiştirdiğini kişi seçer. D7-02 kaydedilmemiş bilgi varken taslak onaya gönderilmez, form sekme değişince durur, çıkışta sorulur. D7-03 kayıt sürerken girişler kapalı. D7-04 panel kapsam testi yöntem ve tam yolu denetler, iki eksik uç buldu (G-109). D7-05 fiyatta yanlış yerdeki boşluk reddedilir. Aynı kök nedenle: iletişim doğrulaması, belge sorgusu kanıtı, birim ve aktivite kaynağı, entegrasyon kartları. Codex güvenlik incelemesini bu turda yapmadı ([denetim raporu](../UYGULAMA_DENETIM_RAPORU.md) §26) | API birim 420, API entegrasyon 430, panel 58; tarayıcıda gerçek arka uçla iki editör, sekme, çıkış ve gecikmeli kayıt senaryoları (24.12.2026); CI koşusu 51549269853, CodeQL koşusu 51549269697 (`61a5cf3`) |
| Güvenlik | Panel ekranlarının güvenlik incelemesi (G-110; migration 0073; Codex 7'nin yapmadığı bölüm): 12 bulgu düzeltildi (hepsi düşük ya da orta önem; oturumsuz birinin veri okuyabildiği ya da değiştirebildiği bir açık bulunmadı). Belge bilgisini yazan hiç kimse doğrulayamaz; rol talebini açan onay anında admin olmalı, rol verilince eski oturum kapanır; kod sayacıyla kilitleme kapandı; denetim kaydında istemcinin adresi var, gerekçede e-posta ve telefon yok; bozuk metin 422; görsel, belge ve yükleme sınırları. Yeni matris testi yönetim sözleşmesindeki bütün yazılmış uçları gezer. **Kalan:** işletim sistemi sınırı (G-111), kayıt onayında şifre (G-112), kanıt silme (G-113); üçü de sahip kararı bekliyor | API birim 427, API entegrasyon 441, veritabanı 106, panel 59; tarayıcıda 20 panel sayfası ve belge ekranı ([denetim raporu](../UYGULAMA_DENETIM_RAPORU.md) §27); CI koşusu 51562848123, CodeQL koşusu 51562848257, `2e65977` |
| Yönetim | ADM-04 Tazelik panosu ve haftalık özet (G-36; migration 0074): A-09 bölge × bilgi tablosu, süzgeçler, liste ve CSV; tesis fotoğraflarını gözden geçirme; `weekly-freshness-digest` pazartesi 08:00 özet e-postası (kişi başına haftada tek, yetki gönderimden önce yeniden sorulur). Satırlar veriden hesaplanır (`catalog.v_freshness`), elle kapatılacak görev yok. Tarayıcı turu: UYGULAMA_DENETIM_RAPORU §28. Tazelik oranı (K-04) panoda yok | `c98dff2`, `2caa313`; CI koşusu 51619715283, CodeQL koşusu 51619715410 |
| Yönetim | ADM-05 Dış bağlantı ve affiliate yönetimi (G-37; migration 0075): A-13'te bağlantılar, partnerler ve alan adları; tesis ayrıntısında Dış bağlantılar sekmesi. Partnerin takip kodu bir kez yazılır, yönlendirmede eklenir. Alan adı isteği başka birinin onayıyla açılır, iptali yeniden doğrulama ister; bağlantı yalnız partnerin kendi onaylı alan adına kaydedilir. Tarayıcı turu: UYGULAMA_DENETIM_RAPORU §29. Partner API'si ve komisyon tutarı yok | CI koşusu 51630024408 ve CodeQL koşusu 51630024638 geçti (`bb40f21`) |
| Yönetim | ADM-17 Aday tesisler (G-114; migration 0076): A-22'de adaylar, kurallar ve çalışmalar. Kural açık yer verisini 15 dakikada bir bakan işle tarar, bizde olanı ayıklar, kalanı aday yapar; editör adayı kendi doğruladığı kaynakla taslağa dönüştürür. Kendiliğinden yayın yok. Tarayıcı turu: UYGULAMA_DENETIM_RAPORU §30. Gerçek kaynak verisi yüklenmedi | CI koşusu 51637869751 ve CodeQL koşusu 51637869798 geçti (`19cfc3c`) |
| Yönetim | ADM-18 Sağlayıcı katmanı ve ilk sağlayıcı Viator (G-115, G-24; Karar 37; migration 0077): A-23'te bağlantı, ürün bul, bağlı ürünler, satış bildirimleri, çağrı kaydı. Anahtar zarf içinde; dışarı yalnız worker çıkar; fiyat en çok 60 dakika tutulur; satıştan kalkan ürünün bağlantısı sitede gizlenir. Tarayıcı turu: UYGULAMA_DENETIM_RAPORU §31. Gerçek Viator hesabıyla denenmedi; fiyatın sitede gösterimi yok | CI koşusu 51647068877 ve CodeQL koşusu 51647068974 geçti (`3153fb2`) |
| Yönetim | ADM-06 Bildirim kuyruğu, 24 saat süresi ve acil kaldırma (G-38, G-05; migration 0078): A-06'da tek kuyruk, resmî yazı kaydı, üstlenme, devir ve karar, en çok 100 tesisi birden yayından kaldırma; tesis ayrıntısında Bildirimler sekmesi. `report-alert` ve `report-sla-watch` işleri; sonuç bildiren üyeye uygulama içinde gider. Tarayıcı turu: UYGULAMA_DENETIM_RAPORU §32. Bildirim kayıtlarının saklama süresi kararı bekliyor (G-118) | CI koşusu 51655550535 (`5c44b02`) ve CodeQL koşusu 51655550418 |
| Yönetim | ADM-09 Bayraklar, ayarlar, sıralama sürümleri ve kapalı beta (G-39; migration 0079): A-10'da bayrak ve ayarlar gerekçeyle değişir, geçmişten eski değere dönülür; A-11'de taslak, karşılaştırma ve etkinleştirme; A-12'de davet kodu ve bekleme listesinden davet. `waitlist-invite` işi kodu ve e-postayı hazırlar. Tarayıcı turu: UYGULAMA_DENETIM_RAPORU §33. Davet e-postasının hukuki niteliği açık (G-119) | CI koşusu 51670132831 (`bfaf2a1`) ve CodeQL koşusu 51670132791 |

Test sayıları (19.12.2026, yerel, ADM-S, 0060): API birim 309; API entegrasyon 335/335 (61 dosya). Tek koşuda 317 geçti. Düşenler şunlar ve tek başına koşunca hepsi geçti:
- venv'i olmayan çalışma ağacındaki 4 AI dosyası (15 test); geçici venv bağlantısıyla geçti;
- makine yüklüyken zamanlamaya bağlı 3 test (`oidc`, `retention`, `weather`).

Diğer sayılar: veritabanı `migrations.int` 82 (81 geçti, 1 atlandı: yedek rolü testi yalnız CI'da); admin-web birim 4; CI kapıları ve web değişmedi; ai servisi değişmedi.

Test sayıları (19.12.2026, yerel, Codex 6, 0061): API birim 311; API entegrasyon 335 (61 dosya), tek koşuda 332 geçti. Düşen üç testin ikisi İYS'nin yeni sırasına (adres başına en eski bekleyen karar) göre güncellenmemişti; düzeltildi. Üçüncüsü admin girişiydi: o an Valkey tüneli koptu, hız sınırı kapalı-güvenli davranıp 503 döndü. Bu üç dosya (`consents`, `waitlist`, `admin`) yeniden koşuldu: 21/21. Veritabanı `migrations.int` 84 (83 geçti, 1 atlandı: yedek rolü yalnız CI'da); veritabanı birim 12; CI kapıları birim 19; sır, SAST, bağımlılık, lisans ve migration kapıları 0 hata (migration kapısı tam geçmiş kipinde de).

Test sayıları (18.12.2026, yerel, Codex denetimi 5 düzeltmeleri, 0059): API birim 297; API entegrasyon 323/323 **tek koşuda** (61 dosya); veritabanı `migrations.int` 81 (80 geçti, 1 atlandı: yedek rolü testi yalnız CI'da); CI kapıları birim 18; web birim 13; ai servisi değişmedi. 0059'da 12 veritabanı mutasyonu ve 7 API/worker mutasyonu denendi (56 "Codex denetimi 5"). Pazarlama e-postasından çıkma diliminden (0058) sonra: API birim 294; API entegrasyon 317/317 (60 dosya) **tek koşuda**; veritabanı `migrations.int` 80 (79 geçti, 1 atlandı: yedek rolü testi yalnız CI'da); CI kapıları birim 17; web birim 13; ai servisi değişmedi. Codex denetimi 4 düzeltmelerinden sonra: API birim 288; API entegrasyon 310/310 **tek koşuda** (tek `node --test` süreci, 58 dosya, `worker` ve `oidc` dahil; önceki "dosya dosya toplam" sayısının yerine); veritabanı `migrations.int` 73/73; Swagger aracı birim 6 (yeni); CI kapıları 16; web ve ai servisi bu turda değişmedi. BE-A G-03'ten sonra: API birim 288; G-03 dokunduğu 31 entegrasyon dosyasında yeniden koşuldu (paylaşım kartı +1 test); veritabanı `migrations.int` 72. G-02'den sonra: API birim 285, API entegrasyon 307 (58 dosya, dosya dosya, yeni yerel Postgres biriminde; `oidc` sıralı koşuda bir testte iki kez düştü, tek başına iki kez 7/7 geçti; `worker` 12/12 ayrıca koşuldu, sıralı koşuda yerel aktarıcının kapanışında takıldı), veritabanı `migrations.int` 71, CI kapıları 16, web 8; ai servisi değişmedi. Önceki sayılar (Codex denetimi 3 düzeltmelerinden sonra): API birim 283, API entegrasyon 302, `migrations.int` 69. Daha önceki sayılar (Codex denetimi 2 kanıt açıkları kapatıldıktan sonra): API birim 281, API entegrasyon 301 (+9: `security-matrix` 20, `transfers` 5, yeni `actor-context` 2; değişen dosyalar yerelde tek tek koşuldu, tam koşu CI'da), veritabanı entegrasyon 72 (yedek rolü testi yalnız CI'da; yerelde atlandı), veritabanı birim 9, web 6, ai servisi (pytest) 186 (eval kapısı ayrıca geçti), CI kapıları 14. API sayıları SEC-2 ağacında: birim hepsi geçti; entegrasyonun son tam koşusunda yalnız `license-expiry` düştü (yeniden kullanılan veritabanında önceki koşuların denetim kaydını sayıyordu). Sorgu bu koşuyla sınırlandı ve test tek başına geçti. Diğer sayılar SEC-2'de değişmeyen kodun son koşusundan.

Kısmen yapılan ya da hiç başlanmamış altyapı:

- **CI (P-02):** Şunlar var: lint, tip, sınır, birim, entegrasyon ve web derlemesi; sır taraması, SAST, migration denetimi, lisans ve bağımlılık açığı taraması; uygulama SBOM'u (17.12.2026). Şunlar yok: imaj derleme, imaj SBOM'u ve imza (barındırma, P-03); Ruff ve mypy (araç onayı); yük testi.
- **Gözlemlenebilirlik (P-08):** W3C iz bağlamı, JSON log ve iç porttan Prometheus metrikleri var (yeni bağımlılık yok). OTel SDK ve OTLP dışa aktarımı paket onayı, panolar ve alarmlar barındırma bekliyor.
- **Ortamlar (P-03):** staging yok. prod: sahibin kendi sunucusunda ilk kurulum yapıldı (20.12.2026; [infra/prod](../infra/prod/README.md)): ayrı kullanıcı, PostgreSQL 18 + PostGIS kümesi, TLS'li Redis örneği, derlenmiş kod, göçler ve nginx bakım sitesi. Süreçler başlatılmadı, alan adı yönlendirilmedi. Bekleyenler: e-posta için alan adı kayıtları (SPF, DKIM, DMARC; aktarım 21.12.2026'da yazıldı, ileti aktarıcının `sendmail` komutuna verilir, Karar 28; G-100), vekil arkasında istemci adresi (G-101, NET-03), CAPTCHA anahtarları, üretim IdP'si, aydınlatma metni sürümü; işletim işleri G-102.
- **Yedek ve geri yükleme (P-10):** Araç, doğrulama, geri yükleme sonrası sertleştirme ve runbook var (17.12.2026; [55-runbook.md](55-runbook.md)). Şunlar barındırma (P-03) bekliyor: sağlayıcı PITR'ı, yedek kovası, haftalık zamanlama ve ilk RTO tatbikatı. Hedef zamandan sonraki silmelerin dış kaynağı da P-03'ün log deposuna bağlı.
- **Nesne deposu:** sunucunun kendi diski (ADM-03, 24.12.2026; `MEDIA_STORE_DIR`, `api-admin` yazar, worker işler). S3 uyumlu depo aynı arayüzle eklenir; seçilmedi. Klasör veritabanı yedeğine girmez (G-102). Paylaşım kartı (GRP-12) şimdilik Valkey önbelleğiyle çalışır; nesne deposu gelince oraya taşınabilir.

### Varsayım

- Kalan işlerin boyları 50-roadmap §3'teki ölçektir (S, M, L, XL); süreye çevrilmedi.
- "Dilim" bir commit'te biten, testli ve belgeli iştir. Büyük işler (XL) iki dilime bölünebilir.

### Öneri

- Backend ve AI aşamaları sırayla gider; her dilim aynı düzende biter: rakip kıyası kontrolü, güvenlik kartları (P0 önce), kod, test, belge, commit ve push.

### Açık soru

- Barındırma sağlayıcısı ne zaman seçilecek? Staging olmadan admin ve web uçtan uca denenemez; yerelde denenir.

## 2. Kalan backend ve AI işleri (admin'den önce)

### Doğrulanmış

Yol haritasındaki işlerden kalanlar aşağıda. Hiçbiri düşürülmedi; kapalı beta sonrasına ayrılanlar (50-roadmap A senaryosunda "AS") ayrıca işaretlendi.

**Aşama 1 — Grup planının kalanı (15 iş)**

| Sıra | Kod | İş | Boy | Güvenlik kartları |
| --- | --- | --- | --- | --- |
| 1 | GRP-02 | Davet linki: token, süre, kullanım sınırı, iptal, tek tip 404 — **bitti (14.12.2026)** | M | AUT-03, TOK, AZ-04, RES-01 |
| 2 | GRP-03 | Misafir katılımı ve plana bağlı oturum — **bitti (14.12.2026)**; başka cihazdan e-postayla dönüş ACC-04'e taşındı | L | SES-01, AUT-03, AZ-02 |
| 3 | ACC-04 | Misafiri hesaba yükseltme ve başka cihazdan e-postayla misafir dönüşü (OTP `guest_rejoin`, GRP-03 AC4) — **bitti (14.12.2026)**; kayıt birleştirme (`allowMerge`) GRP-14 ikinci parçasıyla geldi | M | SES-04, AZ-01, AUT-03 |
| 4 | GRP-04 | RSVP — **bitti (14.12.2026)**; üye listesi de geldi. AC2 GRP-09'da; AC3 (karardan sonra teyit) GRP-08 birinci parçada geldi | S | AZ-01, BUS-02 |
| 5 | GRP-14 | Rol ve üyelik yönetimi, sahiplik devri, misafir birleştirme (claim `allowMerge`, OTP `guest_merge`) ve cihaz bağlama kodu — **bitti (14.12.2026)** | L | AZ-01, AZ-05, BUS-01 |
| 6 | GRP-05 | Üye kısıtları ve grup radarı (M×N süre matrisi) — **bitti (14.12.2026)**: kısıt yazma ucu ve grup radarı. Öndeki tarih seçeneğini sunucu GRP-06'dan beri çözüyor | XL | AZ-02, DAT, RES-01 |
| 7 | GRP-06 | Tarih oylaması — **bitti (14.12.2026)**: açma, seçenek ekleme, oy, sıralama, anonim oy, son tarih süpürmesi (`poll-close`). Organizatör bildirimi NOT-01'de | M | BUS-02, AZ-01 |
| 8 | GRP-07 | Plan ve yer oylaması — **bitti (14.12.2026)**: plan oylaması, Radar planı ve tesis seçeneği, grup kartı, çelişki uyarısı; "Bilgiler değişti" (kart okuma anında yenilenir, oylar korunur) | M | BUS-02, AZ-01, AZ-04 |
| 9 | GRP-08 | Karar kilidi, yeniden açma, yayından kalkan tesis özeti; karardan sonra RSVP teyidi (GRP-04 AC3) — **bitti (14.12.2026)**: kilit, yeniden açma, geçmiş, RSVP teyidi; yayından kalkan tesis özeti ve organizatör bildirimi olayları (AC3) | L | BUS-01, BUS-02 |
| 10 | GRP-09 | Kişi başı maliyet (kombinasyon; güncel ve karar anı); RSVP'ye göre güncel görünüm (GRP-04 AC2), koltuk özeti önerisi — **bitti (14.12.2026)**: güncel görünüm, kombinasyon, manuel kalemler; karar anı görüntüsü ve fark işareti (AC7). Koltuk özeti ayrı küçük dilimde bitti (15.12.2026, `Trip.seatSummary`) | L | BUS-01 |
| 11 | GRP-10 | Ortak program — **bitti (14.12.2026)**: öğe ekleme, düzenleme, silme kuralı, sürüm çakışması; karardaki planın zaman çizelgesinden taslak aktarım | M | AZ-01, BUS-02 |
| 12 | GRP-12 | WhatsApp paylaşım kartı (OG görseli, izole işçi) — **bitti (14.12.2026)**: davet ve karar sayfası görseli, imza, ağsız alt süreç, Valkey önbelleği, varsayılan kart. Kapsayıcı düzeyinde yalıtım ve CDN temizleme üretim hazırlığında | M | FIL-02, EXT |
| 13 | PLC-06 | Plan paylaşım linki — **bitti (14.12.2026)**: salt okunur kopya, token hash'i, CHECK ile kopya kuralı, plan başına sınır, saklama. Paylaşım sayfası (web W-3) web aşamasında | S | TOK, DAT |
| 14 | GRP-11 | "Kim ne getiriyor" listesi — **bitti (14.12.2026)**: öğe ekleme, üstlenme, tamamlandı işareti, silme kuralı, sürüm çakışması; kamp şablonu | S | AZ-01 |
| 15 | GRP-13 | Takvime ekle, .ics — **bitti (15.12.2026)**: tüm gün etkinlik, konumda tesis ve ilçe, üye adı yok, metin kaçışı ve satır katlama, yeniden kilitte aynı UID | S | INP |

**Aşama 2 — Masraf defteri (5 iş):** LED-01 harcama ekleme (L) — **bitti (16.12.2026)**, LED-02 borç durumu ve hesaplaşma önerisi (M) — **bitti (16.12.2026)**, LED-03 "gönderdim / aldım / almadım" (M) — **bitti (16.12.2026)**, LED-04 IBAN paylaşımı, zarf şifreleme (M, AS) — **bitti (16.12.2026; bayrak kapalı)**, LED-05 CSV dışa aktarma (PRD) — **bitti (16.12.2026)**. Kartlar: BUS-01, BUS-02, KEY, DAT.

**Aşama 3 — Bildirim (4 iş):** NOT-01 uygulama içi bildirim (M) — **bitti (16.12.2026)**, NOT-02 e-posta iletileri ve günlük özet (M) — **bitti (16.12.2026)**, NOT-J zamanlanmış işler: oylama kapanışı, hava uyarısı, tamamlanma (M) — **bitti (16.12.2026)**, NOT-03 push sunucu tarafı (M, AS) — **bitti (16.12.2026)**. Kartlar: BUS-05, LOG, MAIL.

**Aşama 4 — Hesap, gizlilik ve mobil oturumu (5 iş):** ACC-05 hesap silme (L) — **bitti (16.12.2026; AC4 AI dilimine bağlı)**, ACC-06 aydınlatma ve İYS onayı, sunucu tarafı (M) — **bitti (16.12.2026; İYS bağlantısı ve AI aydınlatması bekliyor)**, ACC-07 veri dışa aktarma (M, AS) — **bitti (16.12.2026; AI verisi AI diliminde eklenecek)**, ACC-02 Apple ve Google ile giriş (M, AS) — **bitti (17.12.2026; mobil yol SES-M ile geldi; istemci kimlikleri bekliyor)**, SES-M mobil JWT ve dönen refresh ailesi (M, AS) — **bitti (17.12.2026; imza anahtarı, Apple paket kimliği ve cihaz testi bekliyor)**. Kartlar: SES-05, TOK-01, DAT, AUT.

**Aşama 5 — Analitik ve performans (2 iş):** PLT-01 rızaya bağlı analitik ve sunucu sayaçları (L) — **bitti (17.12.2026; A kapsamı: sunucu sayaçları ve operatör raporu; istemci olayları ve admin panosu kendi dilimlerinde)**, PERF performans bütçesi ve yük testi (M) — **bitti (17.12.2026; yerel ölçüm 40 §13.5; staging ölçümü ve gecelik CI işi staging gelince)**.

**Aşama 6 — AI servisi, FastAPI (7 iş):** AI-0 AI kapalı yolu (S) — **bitti (17.12.2026)**, AI-S servis iskeleti, servis kimliği, maskeleme (L) — **bitti (17.12.2026)**, AI-01 doğal dili aramaya çevirme (L) — **bitti (17.12.2026; gerçek model sağlayıcısı AI-E ve S-03 sonrası)**, AI-02 plan anlatımı, sayı doğrulayıcı ve SSE (L) — **bitti (17.12.2026; gerçek modelle akıcılık ve süre ölçümü AI-E'de)**, AI-03 bütçe defteri (M) — **bitti (17.12.2026; sınır değerleri ürün ve finans onayı bekliyor)**, AI-E eval altyapısı ve CI kapısı (L) — **bitti (17.12.2026; kayıt kipi; canlı kip ve hedef büyüklükler gerçek sağlayıcıdan sonra)**, AI-04 grup kararı özeti (M) — **bitti (17.12.2026; şablon varsayılan, AI bayrakla ve S-03 sonrası)**. Kartlar: AI (dolaylı prompt injection, araç yetkisi, maliyet bütçesi), EXT, LOG. Mimari: [42-ai-architecture.md](42-ai-architecture.md).

**Aşama 7 — Sertleştirme (6 iş):** P-08 gözlemlenebilirlik (L) — **bitti (17.12.2026; OTel SDK ve dışa aktarım paket onayından, panolar barındırmadan sonra)**, P-02'nin eksik CI aşamaları (L) — **bitti (17.12.2026; imaj derleme ve imza P-03 barındırmayla, Ruff/mypy araç onayıyla)**, P-10 yedek ve geri yükleme (M) — **bitti (17.12.2026; PITR, kova, zamanlama ve tatbikat P-03 barındırmayla)**, GEO-03 OSM güncelleme hattı (L) — **bitti (17.12.2026; A senaryosu: aylık ve elle; üretim derleme makinesi P-03, haftalık otomatik hat GEO-3b)**, SEC-1 P0 çapraz test seti (XL) — **bitti (17.12.2026; CAPTCHA ve dört göz kendi dilimlerinde)**, SEC-2 P0 kanıt paketi (M) — **bitti (17.12.2026; kapı ENGELLİ: AUT-02 kararı, P-03, admin ve web dilimleri)**.

Toplam: 44 iş. Bunlar bitince "backend ve AI bitti" haberi verilir ve bu belge güncellenir.

**Aşama 8 — Ekran öncesi backend (BE-A, 4 iş; 18.12.2026'da sahip onayıyla eklendi, Codex 3. tur denetiminden sonra):**
- G-01 sözleşmede kalan üç uç: `DELETE /v1/trips/{tripId}`, `PATCH /v1/me`, `POST /v1/waitlist` (M) — **bitti (18.12.2026; migration 0052; plan silme yalnız organizatör ve geri alınamaz, veritabanı bariyeriyle; bekleme listesi tek fonksiyonla ve her durumda aynı yanıtla; kullanıcı sözleşmesindeki bütün uçlar uygulandı, bekleyen uç listesi boş)**.
- G-02 AI işlem kaydı: geri alma, onaylayan adı, AI etiketi ve kapatma anahtarı (M) — **bitti (18.12.2026; migration 0053; AI özeti kayda yazılır ve kaydın kimliğiyle döner; kayıt her katılımcıya açık, maliyet dönmez; onay ve geri alma yalnız organizatörlerde, veritabanı bariyeriyle; geri alma kesin; plan ve kişisel kapatma anahtarı; ekran U-30 ve panel A-15 kendi dilimlerinde)**.
- G-03 paylaşım kartında tarih, bölge, katılım ve oy durumu; davet yanıtında `ogImageUrl` (S) — **bitti (18.12.2026; migration 0054; sahip kararı "PRD'ye uy": davet kartında boş tarih ve bölge yerine açık oylama yazılır, katılım sayısı yok (GRP-02 AC5); plan kartında alt satır oylama durumu, karar verilmişse katılım sayısı; kartın alt yarısı artık boş değil; davet oluşturma yanıtı `ogImageUrl` taşır)**.
- G-04 yerel API belgesi (Swagger arayüzü) boş görünüyor (S) — **bitti (18.12.2026; `urls` listesi yalnız StandaloneLayout'un üst çubuğunda yükleniyordu; araç o düzene geçti, kullanıcı ve yönetim sözleşmeleri listeden seçilerek açılıyor; tarayıcıda 104 ve 92 işlem görüldü)**.

Kaynak: [EKSIKLER_VE_GELISTIRME_PLANI.md](../EKSIKLER_VE_GELISTIRME_PLANI.md) §1.1 ve [UYGULAMA_DENETIM_RAPORU.md](../UYGULAMA_DENETIM_RAPORU.md) (O-07, O-08, Y-05). Aşama 8, 44 işlik toplama dahil değil.

### Varsayım

- SES-M, NOT-03 ve ACC-02 mobilin sunucu tarafıdır. Backend aşamasında yapılır, mobil aşaması yalnız istemciyi yazar.
- OUT-01 (Viator affiliate) hesap ve onay ister; hesabı sahip açar. Hesap gelene kadar bekler.

### Öneri

- Sıra bağımlılığa göre: davet olmadan misafir olmaz, misafir olmadan oylama ve masraf grupta denenemez, karar olmadan maliyet ve program olmaz.
- AI servisi backend'in sonunda gelir: araçları backend'in uçlarıdır (Radar araması, plan okuma).

### Açık soru

- AI için LLM sağlayıcı erişimi (API anahtarı) sahipten gelmeli; hesap ben açamam. Hangi sağlayıcı ve hangi bütçe? 42-ai-architecture önerisi geçerli mi?
- SEC-3 (dış sızma testi) firma seçimine bağlı (N3.8). Ne zaman?

## 3. Admin (backend ve AI bitince, ilk ön yüz)

### Doğrulanmış

Mimari 40 §5.2, §5.6, §8.7 ve 43 §10'da. Özet:

- **İki ayrı birim:** `api-admin` (aynı NestJS kod tabanı, ayrı giriş noktası, yalnız `/admin/v1`) ve `admin-web` (Next.js statik SPA, `api-admin` ile aynı origin). Admin kodu kullanıcı `api` sürecine hiç yüklenmez; bunu dört test denetler (bağımlılık kuralı, rota sözleşmesi, sözleşme üretimi, veritabanı yetki envanteri).
- **Ağ:** özel ağ (Z4), yalnız zero-trust ağ geçidinden erişim; public DNS kaydı yok; `admin.<iç-alan>`.
- **Giriş:** IdP üzerinden SSO ve MFA (OIDC). `api-admin` MFA'yı ID token'daki `amr`/`acr` ile doğrular. Oturum çerezi `__Host-asid`, boşta 30 dk, en çok 8 saat. Hassas işlemde yeniden doğrulama (`max_age=0`).
- **Roller uygulamada:** `identity.admin_user`; IdP grubu yalnız "panele girebilir" kapısı. Rol atamasında ikinci admin onayı.
- **Veritabanı:** ayrı rol `app_admin`. Dört göz kuralı (`gönderen ≠ onaylayan`) veritabanında da zorlanır (41 §4.2).
- **Medya:** imzalı yükleme URL'i → karantina deposu → worker'da tarama ve ağsız, sınırlı süreçte yeniden kodlama → medya ya da kanıt deposu (FIL-01, FIL-02).
- **Denetim kaydı:** her yazma önce/sonra değeriyle, değiştirilemez tabloya (LOG-01).

Dilimler (50-roadmap E7; ADM-10, ADM-11 ve ADM-12 18.12.2026'da sahip onayıyla eklendi):

| Sıra | Kod | İş | Boy |
| --- | --- | --- | --- |
| 1 | ADM-S | `admin-web` + `api-admin` + SSO/MFA + yeniden doğrulama — **yapıldı (19.12.2026)**; kapsam: [ADMIN_KAPSAMI.md](../ADMIN_KAPSAMI.md) | L |
| 2 | ADM-07 | Rol yönetimi, ikinci admin onayı, denetim kaydı — **yapıldı (20.12.2026)**; kapsam: [ADMIN_KAPSAMI.md](../ADMIN_KAPSAMI.md) | L |
| 3 | ADM-10 | **Yapıldı (arka uç 23.12.2026: 0063, 0069, 0070, 0071, 11 işlem; ekranlar A-14, A-19, A-20 24.12.2026).** Sistem durumu ve arka plan işleri: 27 kuyruk ve 20 zamanlanmış iş (ADM-17 ile 28 ve 21) (son başarılı çalışma, bekleyen, hata, yeniden dene, duraklat, şimdi çalıştır), iş geçmişi, outbox gecikmesi; gönderimler (e-posta, push, günlük özet, İYS); analitik raporu ve talep haritası | L |
| 4 | ADM-01 | Veri girişi: tesis, birim, aktivite, yeme-içme, fiyat, sezon, kaynak — **yapıldı (24.12.2026; 0072; A-02, A-03)** | XL |
| 5 | ADM-02 | Belge doğrulama, dört göz, kanıt — **yapıldı (24.12.2026; 0072; A-04, A-05)** | L |
| 6 | ADM-03 | Fotoğraf yükleme, karantina, yeniden kodlama — **yapıldı (24.12.2026; 0072; A-07)** | L |
| 7 | ADM-04 | Tazelik panosu ve haftalık özet — **yapıldı (24.12.2026; 0074; A-09, `weekly-freshness-digest`)** | M |
| 8 | ADM-05 | Dış bağlantı ve affiliate yönetimi — **yapıldı (24.12.2026; 0075; A-13, tesiste Dış bağlantılar sekmesi)** | M |
| 8a | ADM-17 | Aday tesisleri kurala göre kendiliğinden toplama (G-114): kural, zamanlanmış iş, tekrar ayıklama, aday havuzu, "Taslağa dönüştür"; kendiliğinden yayın yok — **yapıldı (24.12.2026; 0076; A-22, `candidate-import`)** | L |
| 8b | ADM-18 | Sağlayıcı katmanı (G-115): Viator, Nuitée ve sonrakiler için tek arayüz, hak kaydı, açma kapama, eşleme, dönüşüm; sahte sağlayıcıyla testli ([PAZAR_ARASTIRMASI.md](../PAZAR_ARASTIRMASI.md) §13) — **yapıldı (24.12.2026; 0077; A-23, ilk sağlayıcı Viator)**; gerçek hesap ve sitede fiyat kaldı | L |
| 9 | ADM-06 | Bildirim kuyruğu, 24 saat süresi, acil kaldırma — **yapıldı (24.12.2026; 0078; A-06, `report-alert`, `report-sla-watch`)** | M |
| 10 | ADM-09 | Bayraklar, ayarlar, sürüm ve geri dönüş, sıralama sürümleri, davet kodu, bekleme listesi — **yapıldı (25.12.2026; 0079; A-10, A-11, A-12, `waitlist-invite`)**; AI günlük bütçesi ADM-11'e kaldı | M |
| 11 | ADM-08 | Destek görünümü, maskeli (AS) | M |
| 12 | ADM-11 | AI yönetimi: istek kaydı (maskeli), doğrulayıcı ve red oranları, model sürümü, eval sonucu; bütçe ve kullanım mevcut sözleşme uçlarıyla | M |
| 13 | ADM-12 | Entegrasyon durumu (Open-Meteo, Valhalla, e-posta, push, CAPTCHA, OIDC: bağlı mı, deneme mi, devre kesici, son hata; anahtar gösterilmez) ve güvenlik olayları | M |
| 14 | ADM-13 | Panelde şifreli giriş (sahip kararı 21.12.2026, Karar 30): 1. dilim kullanıcı adı ya da e-posta + şifre, zorunlu doğrulama kodu, şifreyle yeniden doğrulama, operatör komutu, bilinen cihaz sayacı — **yapıldı (21.12.2026)**; kalan dilimler: kayıt, e-postayla şifre yenileme, kurtarma kodu ve bildirim, yerel hesapların panelden yönetimi, QR ([EKSIKLER](../EKSIKLER_VE_GELISTIRME_PLANI.md) G-103) | L |
| 15 | ADM-14 | Panelden kayıt ve e-postayla şifre yenileme; SSO isteğe bağlı (G-106) — **yapıldı (21.12.2026)** | 0065 | Kalan: kurtarma kodu (AUT-04), yerel hesapların A-18'de yönetimi, QR |
| 16 | ADM-15 | Panelde telefonla giriş (numara + SMS kodu, ardından doğrulayıcı kodu; G-104, Karar 31) — **yapıldı (21.12.2026)** | 0066 | Kalan: SMS sağlayıcısı (K9), Hesabım'da numara ekleme, SMS hatası panelde, Apple ile giriş |
| 17 | ADM-16 | Giriş yollarının anahtarları panelden; panelde Google ve Apple ile giriş; vekil arkasında istemci adresi (G-108, G-101, Karar 33, Karar 34) — **yapıldı (21.12.2026)** | 0067, 0068 | Kalan: üretimde anahtarlar (sahip), Apple'ın özel ağ adresini kabulü (doğrulanamadı), sunucuda G-101 doğrulaması, SMS hatası panelde (ADM-10) |

### Varsayım

- Yerel geliştirmede gerçek IdP yerine yerelde çalışan bir OIDC sunucusu kullanılır: `admin-dev-idp` (ADM-S; yalnız `APP_PROFILE=local|ci` ve döngü adresi; deneme kimlikleri, MFA'lı ve MFA'sız giriş). Testlerde aynı protokolü `oidc-stub` taklit eder. Üretimde sahibin seçtiği IdP (EKSIKLER karar 15).
- Medya dosyaları yerelde ve sunucuda diskteki bir klasördedir (24.12.2026). Birden çok sunucuya geçilirse S3 uyumlu depo gerekir.
- ADM-07: kendi denetim kaydını okumak (`GET /admin/v1/me/audit-logs`) kayda yazılmaz; admin sorgusu ve ayrıntı görüntülemesi yazılır. Kayıtta istek kimliği yoksa yanıtta boş metin döner (sözleşme alanı zorunlu). `Idempotency-Key` taşıyan admin yazmalarının yanıtı 24 saat saklanır (24.12.2026, G-29).

### Öneri

- ADM-S ve ADM-07 önce: giriş, rol ve denetim kaydı olmadan veri girişi açılmaz.
- ADM-10, ADM-07'den hemen sonra: arka plan işlerinin panelde görünmemesi kapalı betada en büyük işletme riski (`yonetim-paneli` kuralı: arka planda ne varsa panelde görünür). "Yeniden dene", "duraklat" ve "şimdi çalıştır" yazma işlemidir; denetim kaydı (ADM-07) ve yeniden doğrulama ister.
- ADM-11 ve ADM-12'nin uçları `43-openapi-admin.yaml`'da yok (ADM-10'unkiler 23.12.2026'da eklendi). Her dilimin başında önce sözleşmeye eklenir; ekran planı [EKRAN_VE_DETAY_PLANI.md](../EKRAN_VE_DETAY_PLANI.md) A-14, A-15, A-16, A-19, A-20.

### Açık soru

- ~~Hangi IdP?~~ Karar verildi (20.12.2026): Google Workspace (Karar 15; bağlantı işi G-27). Zero-trust ağ geçidi hangisi? Açık; sahibin hesabıyla açılır.
- Admin arayüzünde hazır bir bileşen çatısı mı (50-roadmap A senaryosu), elle tasarım mı?

## 4. Web sitesi (admin'den sonra)

### Doğrulanmış

- **Mimari:** Next.js, sunucu tarafı çizim. Web ve API aynı origin'de (`https://<alan>`; `/v1`, `/r`, `/og` → `api`, sayfalar ve `/j` davet sayfası → `web`). CORS yok. Çerezler `__Host-`, CSRF imzalı çift gönderim, CSP nonce, durum değiştiren istekte `Origin` denetimi (40 §8.4, WEB-03).
- **Var olan:** giriş sayfası, tesis listesi, tesis ayrıntısı, hata ve bulunamadı sayfaları.

Dilimler (kodlar bu belgede verildi; red-team `WEB-xx` kontrol kimlikleriyle karışmasın diye `W-n`):

| Sıra | Kod | İş | Kaynak |
| --- | --- | --- | --- |
| 1 | W-1 | Web kabuğu: tasarım sistemi, tr-TR, boş ve hata durumları, `noindex`, erişilebilirlik temeli | P-11 |
| 2 | W-2 | Radar arama formu ve sonuç kartları, "Neden bu sırada?", gevşetme önerileri | RAD-01…09 |
| 3 | W-3 | Plan ayrıntısı, "Grupla planla", plan paylaşım sayfası | PLC-05, PLC-06 |
| 4 | W-4 | Grup planı: davet sayfası `/j`, misafir katılımı, RSVP, kısıtlar, oylamalar, karar, maliyet, program | GRP-* |
| 5 | W-5 | Masraf defteri sayfaları | LED-* |
| 6 | W-6 | Hesap, bildirimler, çerez bandı, hesap silme, veri dışa aktarma | ACC-*, NOT-01 |
| 7 | W-7 | Harita görünümü (MapLibre, kendi karolarımız) | RAD-10 |
| 8 | W-8 | Uçtan uca testler ve WCAG 2.2 AA denetimi | QA-1, QA-2 |
| 9 | W-9 | Açık beta: bölge ve tesis sayfaları, sitemap, yapılandırılmış veri, `noindex` kaldırma (AB) | OB-1 |

### Varsayım

- Tasarımcı yok; W-1'de erişilebilir hazır bir bileşen seti seçilir (karar sahibin).

### Öneri

- W-4 web'in en büyük işi; misafir katılımı uygulamasız, yalnız web'den olacağı için önce yapılır.

### Açık soru

- Marka adı ve alan adı (03-naming) seçilmeden `og` görselleri ve e-posta şablonları geçici adla mı yapılsın?

## 5. Mobil (web'den sonra)

### Doğrulanmış

- **Mimari:** Expo React Native, EAS ile derleme. Aynı `/v1` uçlarına `Authorization: Bearer` ile gelir; çerez ve CORS yok. Erişim JWT'si 15 dk; dönen refresh ailesi (SES-05, TOK-01). Token cihazın güvenli deposunda. Uygulama doğrulaması (App Attest, Play Integrity) önce gözlem modunda (40 §8.5).

| Sıra | Kod | İş | Boy |
| --- | --- | --- | --- |
| 1 | MOB-1 | Expo iskeleti, EAS, kimlik, güvenli depo, API istemcisi, sürüm kontrolü | L |
| 2 | MOB-2 | Radar ve plan ayrıntısı ekranları | L |
| 3 | MOB-3 | Grup planı ekranları | XL |
| 4 | MOB-4 | Masraf defteri ekranları | L |
| 5 | MOB-5 | Push ve Apple ile giriş | M |
| 6 | MOB-6 | Mobil harita (MapLibre Native) | L |
| 7 | MOB-7 | Mağaza hazırlığı ve inceleme düzeltmeleri | M |

### Varsayım

- Mobil simülatörde denenir; mağaza yayını sahibin geliştirici hesaplarıyla yapılır.

### Öneri

- Mağaza hesapları (D-U-N-S, Apple ve Google kurumsal hesap; 50-roadmap N3.7) inceleme süresi uzun olduğu için web aşamasında başlatılmalı.

### Açık soru

- Hesap silme ve konum izni metinleri mağaza kurallarına göre avukatla mı gözden geçirilecek **[HUKUK-UZMAN]**?

## 6. Sahipten beklenenler (kod dışı)

### Doğrulanmış

Bu işleri ben yapamam; hesap açmak, sözleşme ve ödeme sahibin elinde.

| Ne | Hangi aşamayı açar | Yol haritası |
| --- | --- | --- |
| Barındırma sağlayıcısı ve sözleşme — **karar verildi (20.12.2026): sahibin kendi sunucusu; prod'un ilk kurulumu yapıldı** ([infra/prod](../infra/prod/README.md)). Staging ve yedek kopyasının yeri açık | Staging, prod, yedek (P-03, P-10) | N3.3 |
| E-posta gönderimi — **karar verildi (20.12.2026, Karar 26): kendi posta sunucumuz; aktarım yazıldı (21.12.2026); aktarıcıya veriliş yolu kararlaştırıldı (Karar 28: `sendmail`)**. Alan adı doğrulaması (SPF, DKIM, DMARC kayıtları) ve ilk teslim sınaması açık | Gerçek e-posta (NOT-02) | N3.4 |
| LLM sağlayıcı erişimi | AI servisi (Aşama 6) | — |
| IdP ve zero-trust ağ geçidi | Admin (ADM-S) | 40 §8.7 |
| Marka ve alan adı | Web yayını, paylaşım kartı | N3.1 |
| Apple ve Google geliştirici hesapları | Mobil yayını | N3.7 |
| Open-Meteo ticari plan | Yayın kapısı 5 | N3.5 |
| Avukat görüşü | Yayın kapısı 2 **[HUKUK-UZMAN]** | N2 |

### Varsayım

- Bu işler gelene kadar yerel ortamla ve test hesaplarıyla ilerlenir.

### Öneri

- Barındırma ve e-posta kararı Aşama 3'ten (bildirim) önce gelirse gerçek ortamda denenebilir.

### Açık soru

- Yukarıdakilerden hangileri için şimdiden karar var?
