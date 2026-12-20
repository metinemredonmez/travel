# CLAUDE.md — travel (marka adı henüz seçilmedi; motor: Weekend Radar)

## Proje
AI destekli, Türkiye'den başlayan bir hafta sonu / outdoor / grup seyahati platformu.
Kaynak fikir: Trivago (karşılaştırma) + Airbnb/Hipcamp (konaklama) + GetYourGuide (aktivite) + TheFork (restoran) + grup planlama (Wanderlog + Splitwise + Partiful).

Önerilen konumlandırma (henüz onaylanmadı, sorgulanabilir):
- Arz: 2–3 pilot bölgede (Sapanca–Kartepe, İğneada) elle toplanmış ve doğrulanmış kamp, bungalov ve aktivite verisi; oteller için affiliate linkler.
- Çekirdek: **Weekend Radar** keşif motoru — zaman, çıkış noktası/menzil, bütçe/kişi sayısı ve his girdilerinden; hava durumu (Open-Meteo), OpenStreetMap ve doğrulanmış tesis verisiyle sıralanmış hazır planlar üretir. Motorun gücü veriden gelir; LLM yalnızca niyeti yapılandırır ve sonucu anlatır.
- Büyüme motoru: Grup planı (tarih/yer oylaması, kişi başı maliyet, masraf paylaşımı, ortak program).
- Ertelenenler: Fiyat karşılaştırma motoru, doğrudan ödeme / marketplace, seyahat arkadaşı eşleştirme, dinamik paketler.

## Kesin kurallar
1. Benim açık onayım olmadan KOD YAZMA: repo iskeleti, boilerplate ve paket kurulumu da buna dahil. Bu aşama yalnızca araştırma ve dokümantasyon.
2. Her önemli iddiaya URL ve erişim tarihi ekle. Her bölümde şunları ayrı başlıklarda tut: **Doğrulanmış**, **Varsayım**, **Öneri**, **Açık soru**.
3. API erişimi, fiyat, komisyon oranı veya kullanıcı sayısı uydurma. Bulamadığın bilgiye "doğrulanamadı" yaz.
4. Web scraping'i varsayılan çözüm sayma. Kullanım koşullarını ve lisansları kontrol et.
5. Affiliate yönlendirme ile platform içi rezervasyonu her yerde ayrı modeller olarak ele al.
6. Uzman doğrulaması gereken hukuki noktaları **[HUKUK-UZMAN]** etiketiyle işaretle.
7. Dil Türkçe olsun; teknik terimler gerektiğinde İngilizce.
8. Her fazın sonunda dur, özet ver ve onayımı bekle.

## Doğrulanmış başlangıç bulguları (10 Aralık 2026)
- Viator Affiliate API: Basic Access hemen ve ücretsiz verilir, rezervasyon viator.com'da tamamlanır. Üst seviyeler onay ve sertifika ister. https://partnerresources.viator.com/?p=1257
- Booking Demand API: Managed Affiliate Partner olmayı ve account manager ile sözleşmeyi gerektirir. https://developers.booking.com/demand/docs/getting-started/prerequisites
- trivago MCP: Konaklama araması ve fiyat trendi araçları var; direct API yalnızca davetle. FastConnect ise tedarik tarafı API'si, bizim için veri kaynağı değil. https://mcp.trivago.com/docs , https://developer.trivago.com/fastconnect/fast-connect-overview.html
- GetYourGuide Partner API: Var, ama "100k ziyaret / 50k indirme" eşiği DOĞRULANMADI.
- Paket Tur Sözleşmeleri Yönetmeliği: Hizmetler ayrı faturalansa bile konaklama içeren birleşik düzenlemeleri kapsıyor [HUKUK-UZMAN].
- 6563: Aracı hizmet sağlayıcı lisans eşiği yıllık 10 milyar TL ve 100 bin işlem (eşikler her yıl güncelleniyor). 2025'ten itibaren ödemelerde tevkifat var.

## Fazlar ve çıktılar (docs/ altına Markdown)
- **Faz 0 — Fizibilite:** docs/10-api-feasibility.md (her sağlayıcı: erişim, sandbox, ücret, trafik şartı, lisans, canlı fiyat/müsaitlik, affiliate/checkout, Türkiye kapsamı), docs/11-turkey-supply.md (pilot bölgelerdeki tesislerin hangi kanallardan satıldığı), docs/12-legal.md (affiliate, aracılık, paket tur, KVKK).
- **Faz 1 — Rakipler:** docs/20-competitors.md. Türkiye ve küresel pazardan odaklı 30–40 rakip; yalnızca doğrulanabilir alanlar. Feature matrix ayrı bir tabloda.
- **Faz 2 — Ürün:** docs/30-prd.md (MVP kapsamı, user story, acceptance criteria, MoSCoW), docs/31-group-trip-journey.md (12 kişilik İğneada senaryosu uçtan uca).
- **Faz 3 — Mimari:** docs/40-architecture.md (modüler monolith, domain sınırları, C4 diyagramları Mermaid ile), docs/41-data-model.md (ERD, indeksler, idempotency, inventory hold), docs/42-ai-architecture.md (tool calling, uydurmayı engelleme, eval).
- **Faz 4 — Plan:** docs/50-roadmap.md (tek / iki / beş geliştirici senaryoları), docs/51-financials.md (varsayımları açıkça yazılmış düşük / orta / yüksek senaryolar), docs/52-risks.md.

## Tercih edilen stack (sorgulanmalı, kod yok)
Next.js, Expo React Native, NestJS, Python/FastAPI (AI), PostgreSQL + PostGIS + pgvector, Redis + BullMQ, S3/MinIO, Docker, GitHub Actions, OpenTelemetry.

## İsim ve marka
- İngilizce isim, `.app` alan adı; "-ora/-iva/-via" kalıbı istenmiyor. Ayrıntılar ve alan adı kontrolleri: docs/03-naming.md.
- Kod, paket ve repo içinde marka adı yerine şimdilik `travel` ve `weekend-radar` kullan.
- **Marka kararı (20.12.2026): birezerve.** Arayüzde görünen marka metni `birezerve` (logo işareti `b`, panelde "birezerve yönetim"); kod, paket, repo ve veritabanı adları `travel` / `weekend-radar` kalır. Ayrıntı: docs/03-naming.md "Karar".

## Bağlam dosyaları
- docs/00-chatgpt-context.txt: İlk ChatGPT sohbetinin tamamı (ham fikirler; doğrulanmamış iddialar içerir).
- docs/00-chatgpt-master-prompt.pdf: ChatGPT'nin kısaltılmış master prompt'u (01–09 ekleri mevcut değil).
- docs/01-analysis.md: Claude'un eleştirel analizi, Faz 0 doğrulama tablosu, konumlandırma ve Weekend Radar tanımı.
- docs/02-keywords-ai-search.md: AI asistanları ve web aramasında seyahat dili, anahtar kelimeler, GEO/SEO etkisi.
- docs/03-naming.md: İsim araştırması ve `.app` alan adı durumu.

## Genel ürün kuralları: bu projede uygulanışı (18.12.2026)
Genel kurallar `urun-gelistirme`, `yonetim-paneli`, `rakip-kiyasi` ve `guvenlik` skill'lerinde. Burada yalnız bu projeye özel uygulanışı var; yukarıdaki kesin kurallar geçerliliğini korur.
- **Oturum başında oku:**
  - [EKSIKLER_VE_GELISTIRME_PLANI.md](EKSIKLER_VE_GELISTIRME_PLANI.md): birleşik eksik listesi, dilim sırası, bekleyen kararlar;
  - [PLATFORM_VE_SERVIS_ESLESMESI.md](PLATFORM_VE_SERVIS_ESLESMESI.md): özellik × platform, rol matrisi;
  - [EKRAN_VE_DETAY_PLANI.md](EKRAN_VE_DETAY_PLANI.md): ekran haritası;
  - [UYGULAMA_DENETIM_RAPORU.md](UYGULAMA_DENETIM_RAPORU.md): son gerçek denetim;
  - [docs/53-uygulama-plani.md](docs/53-uygulama-plani.md).
- **Platform dağılımı:** Her özellikte backend, arka servis, AI, yönetim paneli, web ve mobil ayrı ayrı yazılır. Bir platformda iş yoksa "—" bilinçli karardır; matriste görünür.
- **"Bitti" tanımı:** API ucu, panel ekranı (ya da bilerek panel dışı), kullanıcı ekranı, arka plan işinin panelde görünmesi, örnek veri, TR metin ve test birlikte. Eksik olan parça "yarım" diye yazılır.
- **API ↔ ekran:** Yeni uç eklenince ekran planında karşılığı yazılır; ekranı olmayan uç "bilerek ekran dışı" diye işaretlenir. Yönetim sözleşmesinde olmayan arka plan işi kalmaz.
- **AI'nın dört çalışma biçimi:** manuel, öneri, onaylı otomasyon, izinli tam otomasyon.
  - Para hareketi ve dış gönderim her zaman bir kişinin onayını ister.
  - Her AI çıktısı etiketli, kayıtlı ve mümkünse geri alınabilir olur (AKILLI_OZELLIKLER_VE_AI_ONERILERI.md §5).
  - LLM yalnız yapılandırır ve anlatır; plan ve fiyat uydurmaz (docs/42).
- **Büyük özellikten önce** [DUNYA_ORNEKLERI_VE_RAKIP_ANALIZI.md](DUNYA_ORNEKLERI_VE_RAKIP_ANALIZI.md) ve PAZAR_ARASTIRMASI.md kontrol edilir.
- **Gerçek uygulama denetimi:** Her önemli dilimden sonra uygulama çalıştırılır ve sayfalar tek tek gezilir (kural 30–47). Ekran görüntüsü `docs/denetim/<tarih>/` altına konur; kişisel veri ve sır içermez.
- **Menü:** Yönetim panelinde bir sayfa sahibe sorulmadan menüden kaldırılmaz; sekmeye taşınan sayfa menüde de kalır.
