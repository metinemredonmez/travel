# 54 — Dış denetim brifi (Codex)

Bu belge bağımsız bir kod denetçisine (Codex ya da başka bir ajan) verilir. Amaç, şimdiye kadar yazılan backend'i dışarıdan bir gözle denetlemek ve bulguları rapor etmektir. **Denetçi kod değiştirmez; yalnız rapor yazar.**

## Doğrulanmış

### Kapsam

| Alan | Yer | Not |
| --- | --- | --- |
| API ve worker | `apps/api/src/modules/*`, `apps/api/src/platform/*` | NestJS, Express 5, Kysely |
| Veritabanı | `packages/db/migrations/` (0001–0030), `packages/db/grants.sql` | PostgreSQL 18, RLS, `SECURITY DEFINER` fonksiyonlar |
| Sözleşme | `docs/43-openapi.yaml`, `docs/43-openapi-admin.yaml`, `packages/contract` | Tipler spec'ten üretilir (`pnpm -s gen`) |
| Testler | `apps/api/test/`, `packages/db/test/` | Gerçek PostgreSQL ve Valkey; dış servis yok |

- Biten özelliklerin listesi ve commit'leri: [53-uygulama-plani.md](53-uygulama-plani.md) §1.
- Her dilimin kuralları, varsayımları ve açık soruları: [43-api.md](43-api.md) içindeki "Uygulama notu" bölümleri.
- Veri modeli ve uygulamadaki sapmalar: [41-data-model.md](41-data-model.md) ("Uygulandı" notları).
- Kapsam dışı: `apps/web` (iskelet), admin, mobil, AI servisi (henüz yok).

### Öncelik sırası

1. **Yetki (AZ-01, AZ-02, AZ-04).** Plan kapsamı (`trips/scope.ts`), rol ve durum kapıları (`trips/policy.ts`), satır politikaları. Başka planın kimliğiyle her uç aynı 404'ü vermeli. Misafir oturumu başka plana geçememeli. Uygulama kontrolü ile RLS birbirinden bağımsız iki bariyer olmalı.
2. **Oturum ve kimlik (AUT, SES, WEB-03).** E-posta kodu ile giriş, `__Host-` çerezler, CSRF, misafir çerezi, cihaz bağlama, misafir birleştirme.
3. **Token'lar (TOK, KEY).** Davet token'ı, plan paylaşım token'ı, OG görsel imzaları, yönlendirme token'ı (`/r/{token}`). Bakılacaklar: entropi, yalnız hash saklama, sabit zamanlı karşılaştırma, log ya da Referer ile sızıntı.
4. **Veritabanı.** Her `SECURITY DEFINER` fonksiyonda sabit `search_path`, `REVOKE ... FROM PUBLIC` ve girdi denetimi. `app_api` rolünün RLS'i atlatabileceği bir yol olmamalı. Yetki envanteri (`grants.sql` ve `migrations.int.test.ts` içindeki liste).
5. **İş mantığı ve yarış (BUS-01, BUS-02).** Idempotency (yanıtın şifreli saklanması), sürüm çakışması, sınır tetikleyicileri, karar kilidi, oylama kapanışı, maliyet hesabı (kuruş, yuvarlama).
6. **Girdi (INP, PRS).** Kapalı şemalar, Unicode ve NFC, takvim günü ve saat dilimi (Europe/Istanbul).
7. **Kaynak (RES-01).** Hız sınırı sınıfları, gövde boyutu, sorgu zaman aşımları, kayıt sınırları, OG çizim alt süreci.
8. **Dış çağrılar (EXT).** Hava durumu, rota, çıkış bağlantıları: SSRF ve açık yönlendirme.
9. **Loglar (LOG-02).** Kişisel veri ve token sızıntısı. Kural: istek logunda yalnız rota şablonu yazılır.
10. **Sözleşme uyumu ve test boşlukları.** Spec ile kod arasındaki farklar, testi olmayan kurallar.
11. **Depo hijyeni.** Depo herkese açıktır: sır, kişisel veri, müşteri ya da marka adı olmamalı.

### Çalıştırma

- Node 26, pnpm. Bağımlılıklar kuruludur; yeni paket indirilmez.
- Statik kontroller: `pnpm -s lint`, `pnpm -s typecheck`, `pnpm -s boundaries`, `pnpm -s test` (birim).
- Veritabanı testleri PostgreSQL 18 ve Valkey ister. Bağlantı adresleri `.env` içindedir: `DATABASE_URL_API_TEST`, `DATABASE_URL_MIGRATOR_TEST`, `DATABASE_URL_WORKER_TEST`, `VALKEY_URL_TEST`. İki takım aynı anda koşturulmaz.
  - Veritabanı: `cd packages/db && node --env-file-if-exists=../../.env --test --test-concurrency=1 test/migrations.int.test.ts`
  - API: `cd apps/api && rm -rf dist && npx tsc -p tsconfig.json && node --env-file-if-exists=../../.env --test --test-concurrency=1 'dist/test/**/*.int.test.js'`
- Ortam yoksa statik denetimle yetinilir ve bu, raporda belirtilir.

### Denetçi kuralları

- Kod değiştirme, commit atma, branch açma, push yapma.
- `.env*`, `*.pem`, `*.key` ve anahtar dosyalarını açma.
- Dışarıya istek atma; üretim ya da üçüncü taraf hedef yok.
- Uygulanmış migration'lar değiştirilmez. Düzeltme önerisi yeni bir migration olarak yazılır.
- Raporu depo dışına yaz. Depo herkese açıktır; düzeltilmemiş bir açık yayımlanmaz.
- Kanıtta token, e-posta ve IP maskelenir.

### Rapor biçimi

Her bulgu için şu alanlar yazılır:

- Kimlik (D-01, D-02, ...).
- Önem: Kritik, Yüksek, Orta ya da Düşük.
- Kontrol kimliği (ör. AZ-01, SES-04) ve CWE.
- Dosya ve satır.
- Senaryo: ön koşul, adımlar, sonuç.
- Kanıt: çalışan bir test, istek ya da kod alıntısı. Yalnız okumayla bulunanlar ayrıca işaretlenir.
- Önerilen düzeltme.

Raporun sonunda iki liste olur: kapsanan ve kapsanmayan alanlar; testle doğrulananlar ve yalnız okumayla bulunanlar.

## Varsayım

- Bilinçli kararlar bulgu sayılmaz, ama gerekçesiyle itiraz edilebilir:
  - ajv `format` anahtarını denetlemez; gereken yerde elle denetlenir.
  - Uygulanmış migration'lar değişmez.
- Bilinen yerel test sorunları (CI'da geçerler):
  - `license-expiry` testi, yeniden kullanılan test veritabanında düşer.
  - Makine yük altındayken radar saklama testi bağlantı zaman aşımına düşebilir.
- Ertelenen işler eksik sayılmaz: masraf defteri, bildirim, hesap silme ve veri dışa aktarma, analitik, AI servisi, sertleştirme ([53](53-uygulama-plani.md) §2).

## Öneri

- Denetim, masraf defterinden (LED) önce yapılırsa yetki ve oturum desenindeki bir hata yeni modüllere kopyalanmadan düzeltilir.
- Bulgular önem sırasıyla ayrı dilimler olarak ele alınır; her düzeltme kendi testiyle gelir.

## Açık soru

- Denetim yalnız backend'le mi sınırlı kalacak, yoksa altyapı (`infra/`) ve CI da kapsama girecek mi?

## Bulgu durumu (15.12.2026)

İlk tur yedi bulgu verdi: beşi orta (D-01–D-05), ikisi düşük (D-06, D-07). Yedisi tek bir düzeltme diliminde kapatıldı. Her düzeltme kendi testiyle geldi. Ayrıntı ve testler [43-api](43-api.md) "denetim düzeltmeleri" notunda, şema değişiklikleri [41](41-data-model.md)'de (migration 0031).

| Bulgu | Durum |
| --- | --- |
| D-01 · Yetkisi kaldırılmış hesap saklı plan yanıtını alabilir | Düzeltildi: tekrar kapısı güncel üyelik ve rol |
| D-02 · OG alanlarının veritabanı erişimi paylaşım yetkisini denetlemiyor | Düzeltildi: imza veritabanında |
| D-03 · Plan ve oylama yazma politikaları üyelikle yetiniyor | Düzeltildi: yazma organizatörde |
| D-04 · Misafir e-postaları API rolünün genel üyelik okumasında | Düzeltildi: sütun düzeyinde okuma |
| D-05 · Beklenmeyen hataların serbest metni loga yazılıyor | Düzeltildi: yalnız sınıf, kod, konum |
| D-06 · Plan paylaşımının önbellek süresi bağlantının son geçerliliğini aşabiliyor | Düzeltildi: kalan ömre göre |
| D-07 · Bazı sahip yetkili fonksiyonların PUBLIC kısıtı migration içinde kurulmamış | Düzeltildi: ilk DDL'den önce daraltma, katalog testi |

İkinci tur yalnız bu yedi düzeltmeyi doğrulayabilir. Durum "Doğrulanacak"tır; denetçinin kanıtı gelene kadar "Geçti" yazılmaz.
