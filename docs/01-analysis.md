# 01 — ChatGPT çıktısı ve Master Prompt analizi

Tarih: 10 Aralık 2026 · Hazırlayan: Claude (Emre ile birlikte)

## Aktarma durumu

ZIP'e veya ChatGPT paylaşım linkine gerek yok: gereken içeriğin hepsi iki dosyada mevcut.

- **`00-chatgpt-context.txt` (3.400 satır):** Master Prompt'un uzun, tam halini ve 01–09 dokümanlarının kaynağı olan bütün konuşmayı içeriyor.
- **`00-chatgpt-master-prompt.pdf` (2 sayfa):** Kısaltılmış sürüm. Sürekli "ekli 01–09 dokümanlarını oku" diyor, ama o dokümanlar yalnızca ZIP'te vardı. **Bu yüzden PDF tek başına eksik.**
- **Görseller:** Tasarım değil, Google'dan çekilmiş ve başkalarına ait fotoğraflardı (ilan ve otel görselleri). Kaybolmaları bir şey eksiltmiyor.

## Sağlam olan kısımlar

Mühendislik kararlarının çoğu doğru; asıl sorunlar stratejik.

- Tek tesis kaydı altında birden fazla sağlayıcının tekliflerini toplama (entity resolution).
- Ortak katalog modeli ve kategoriye özel uzantılar (`listings` + `campsites` / `restaurants`).
- Modüler monolith ile başlama; Kafka ve Kubernetes'i sonraya bırakma.
- LLM'in fiyat ve müsaitlik uydurmasının engellenmesi; fiyatın ödeme öncesinde yeniden doğrulanması.
- Sponsorlu sonuçların açıkça işaretlenmesi.
- Stack: PostgreSQL + PostGIS + pgvector tek veritabanında, Expo, NestJS.

## Stratejik sorunlar

En kritik sorun, giriş noktası ile ana mekaniğin birbirini tutmaması.

1. **Giriş noktası ile ana mekanik uyuşmuyor.** Öneri "outdoor ve hafta sonu kaçamaklarıyla başla, Trivago gibi karşılaştır". Fiyat karşılaştırma ancak aynı ürün birden fazla kanalda satılıyorsa işe yarar; bu oteller için geçerli. Türkiye'deki kamp alanları, küçük bungalovlar ve kano turları ise çoğunlukla tek kanalda satılıyor (Instagram, WhatsApp, kendi siteleri). Örnekteki "aynı bungalov 5 platformda" kartı gerçekçi değil ve kendi içinde çelişkili: "en düşük fiyat" etiketi hem tesis sitesinde hem "Platformumuz" satırında görünüyor.
2. **API erişimi kısır döngü içinde.** Booking, GetYourGuide ve Trivago partner programları trafik eşiği veya ticari onay istiyor. Trafik olmadan envanter, envanter olmadan trafik gelmiyor. "10–14 haftada MVP" tahmini kod süresini ölçüyor; asıl darboğaz veriye erişim.
3. **Gelir simülasyonu iyimser.** Hesap 100 bin ziyaretçi × %2 × 4.000 TL × %8 = 640 bin TL. Meta-search'te huni ziyaretçi → tıklama → partner sitesinde rezervasyon şeklinde ilerler; ziyaretçiden rezervasyona %2 bu modelde yüksek bir varsayım. Affiliate komisyonu sağlayıcının kendi komisyonundan alınan bir pay olduğu için genelde GMV'nin %8'inden belirgin şekilde düşük. Oranlar doğrulanmadı, doğrulanması gerekiyor.
4. **Kapsam beş şirket büyüklüğünde.** Meta-search, marketplace, sosyal ağ, keşif ve AI'ın her biri tek başına bir şirket. Sosyal ağ ayağında boş akış problemi var. Seyahat arkadaşı eşleştirmesi de taciz, sahte profil, KVKK ve konum güvenliği yükü getiriyor. Gezginsel ve TripBadi zaten bu alanda.
5. **Hukuki mayın.** "Budget Trip", "Dynamic Packages" ve AI'ın konaklamayla aktiviteyi birleştirip satması paket tur kapsamına girebilir. Bu da seyahat acenteliği belgesi (TÜRSAB) ve paket tur mevzuatı demek. Yalnızca affiliate yönlendirme bu yükü almıyor. Avukatla netleştirilmeli, ama mimari kararını şimdiden etkiliyor.
6. **AI planlayıcı tek başına bir avantaj değil.** Google, ChatGPT ve agent'lar zaten seyahat planı çıkarıyor. Avantaj, doğrulanmış yerel veriden gelir: kamp alanı açık mı, duşu var mı, köpek kabul ediyor mu, bu hafta sonu yer var mı.
7. **Master Prompt'un kendisi de sorunlu.** Tek seferde 28 doküman, her biri 25 alanlı 80–100 rakip ve 36 aylık finansal projeksiyon istiyor. Sonuç yüzeysel ve uydurmaya açık olur: rakiplerin komisyon oranları ve kullanıcı sayıları çoğunlukla kamuya açık değil. "6 rolü birlikte üstlen" yönlendirmesi de bir şey katmıyor.

## Faz 0 doğrulama: ChatGPT iddiaları resmi kaynaklarda

MVP'de onaysız kullanılabilecek tek ciddi kaynak Viator Basic Access. Booking'in ve trivago'nun dışarıdan kullanılabilen API'leri ise onay ya da davet istiyor. ChatGPT'nin trivago FastConnect'i bir veri kaynağı gibi sunması yanlış: FastConnect, otel ve OTA'ların trivago'ya fiyat gönderdiği tedarik tarafı API'si.

| Konu | ChatGPT'nin iddiası | Resmi kaynaktaki durum | MVP etkisi |
| --- | --- | --- | --- |
| [Viator Partner API](https://partnerresources.viator.com/?p=1257) | Affiliate ve merchant modelleri var | Doğru. Affiliate hesabı açılınca Basic Access hemen ve ücretsiz geliyor; rezervasyon viator.com'da tamamlanıyor. Üst seviyeler onay ve API sertifikası istiyor; Full + Booking seviyesinde ödeme verisinin PCI uyumlu paylaşılması gerekiyor | MVP aktivite kaynağı olarak hemen kullanılabilir (yönlendirme modeli) |
| [Booking Demand API](https://developers.booking.com/demand/docs/getting-started/prerequisites) | Meta-search için API var, onaya bağlı | Doğru, ama eşik daha yüksek: Managed Affiliate Partner olmak ve account manager ile sözleşme imzalamak gerekiyor; Partner Centre erişimi ancak bundan sonra veriliyor | MVP'de API yok; düz affiliate linkleri kullanılmalı |
| [trivago MCP](https://mcp.trivago.com/docs) | MCP desteği var | Doğru. Konaklama araması, koordinatla arama ve fiyat trendi araçları sunuluyor. Direct search API ise [davetle veriliyor](https://providers.apievangelist.com/providers/trivago/) | Prototip ve AI denemeleri için faydalı. Ticari ürün içinde kullanım koşulları doğrulanmadı |
| [trivago FastConnect](https://developer.trivago.com/fastconnect/fast-connect-overview.html) | Fiyat karşılaştırma kaynağı | Yanlış çerçeve. trivago, otel veya OTA'nın rezervasyon motoruna bağlanıp canlı fiyat çekiyor; tedarik tarafı API'si | Bizim için kaynak değil; biz bir gün tedarikçi olursak işe yarar |
| [GetYourGuide Partner API](https://apis.io/providers/getyourguide/) | Temel erişim için aylık 100.000 ziyaret veya 50.000 indirme şartı | API ve GitHub'daki OpenAPI şeması gerçek; erişim üçüncü taraf kaynaklara göre ticari anlaşma gerektiriyor. 100.000 / 50.000 rakamı bulunamadı, **doğrulanmadı** | MVP'de API'ye güvenilmemeli; affiliate link ve widget programı açık |
| [Paket tur mevzuatı](https://www.lexpera.com.tr/mevzuat/yonetmelikler/paket-tur-sozlesmeleri-yonetmeligi) | TÜRSAB ve paket tur ayrıca incelenmeli | Yönetmelik, hizmetler ayrı ayrı faturalandırılsa da konaklama içeren birleşik düzenlemeleri kapsıyor ([metin](https://ticaret.gov.tr/data/5d42aa1613b87632542a2db3/7116bd5e841e481e2e7c32f8146646d4.pdf)) | "Dynamic Packages" ve "Budget Trip" sepeti avukat görüşü alınmadan yapılmamalı. **[HUKUK-UZMAN]** |
| [6563 e-ticaret](https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6563.pdf) | Değinilmemiş | Kanun'daki nominal lisans eşiği (ek md. 4(1)): yıllık net işlem hacmi 10 milyar TL ve 100.000 işlem üstündeki elektronik ticaret aracı hizmet sağlayıcılar. Eşikler her yıl ETBİS verilerine göre artırılıyor (ek md. 4(6); [Ticaret Bakanlığı duyurusu](https://ticaret.gov.tr/duyurular/6563-sayili-elektronik-ticaretin-duzenlemesi-hakkinda-kanundaki-parasal-esiklerin-guncellenmesine-iliskin-aciklama)); 2026'da geçerli eşik doğrulanamadı. 01.01.2025'ten itibaren aracıların hizmet sağlayıcılara yaptığı ödemelerde %1 vergi tevkifatı var (GVK md. 94/1-(19), CK 9284; [alomaliye](https://www.alomaliye.com/?p=164187) (üçüncü taraf)). *Düzeltme (10.12.2026): Bu satırın önceki sürümünde kaynak olarak AYM K.2026/35 gösterilmişti; o karar eşiklerle ilgili değil ve linki 404 veriyor. Ayrıntı: [12-legal.md](12-legal.md) §2.* | Lisans MVP'yi etkilemiyor. Tevkifat, marketplace (doğrudan ödeme) fazında ödeme akışını etkiler |

**Açık sorular:** trivago MCP'nin ticari üründe kullanım şartları; GetYourGuide'ın gerçek erişim şartı; Otelz ve Etstur'un affiliate programları; Türkiye'deki kamp alanlarının kaç tanesinin online rezervasyon aldığı.

## Önerilen konumlandırma

Sosyal katman, akış ve arkadaş eşleştirmesi yerine **grup planlama aracı** olarak kurulmalı. İğneada'daki 12 kişilik kamp senaryosu ChatGPT'nin en iyi fikriydi; bir özellik olarak bırakılmamalı, ürünün merkezinde durmalı.

| Katman | İçerik | Zamanlama |
| --- | --- | --- |
| Arz | 2–3 bölgede (ör. Sapanca–Kartepe, İğneada) elle toplanıp doğrulanmış kamp, bungalov ve aktivite verisi; oteller için erişilebildiği ölçüde Booking veya Otelz affiliate linkleri | MVP |
| Çekirdek | **Weekend Radar** keşif motoru: bu veri, Open-Meteo hava durumu ve OpenStreetMap üzerinde hazır hafta sonu planları | MVP |
| Büyüme motoru | Grup planı: tarih ve yer oylaması, kişi başı maliyet, masraf paylaşımı, ortak program; her plan 5–12 kişi davet eder | MVP |
| Fiyat karşılaştırma motoru | Çok kanallı envanter ve trafik oluştuğunda | Ertele |
| Doğrudan ödeme ve marketplace | Hukuki yapı netleşince | Ertele |
| Seyahat arkadaşı eşleştirme | Güvenlik ve moderasyon altyapısı kurulunca | Ertele |
| Dinamik paketler | Paket tur mevzuatı netleşmeden yapılmamalı | Ertele |

Grup planı, sosyal ağın boş başlama sorununu çözer: Kullanıcı bir yabancıyla değil, kendi arkadaşlarıyla gelir.

## Weekend Radar motoru

Kullanıcı "nereye" diye sormaz, motora dört girdi verir:

- **Zaman:** "Cumartesi sabah – Pazar akşam"
- **Çıkış noktası ve menzil:** "Kadıköy'den en fazla 2 saat"
- **Bütçe ve kişi sayısı:** "4 kişi, kişi başı 3.000 TL"
- **His:** "göl kenarı, sakin, köpek de geliyor"

Motor bu girdileri gerçek kısıtlarla eşleştirir (hava durumu, açık mı/yer var mı, yol süresi, doğrulanmış tesis özellikleri) ve sıralanmış **hazır planlar** döndürür. Her plan konaklama, aktivite ve yemekten oluşur; fiyat ve kaynak bilgisi yanında gelir. Keşif ekranı bu motorun görünen yüzüdür: harita, "bu hafta sonu buradan ne yapabilirim" akışı ve "sürpriz yap". Grup planı da aynı motoru kullanır; tek fark, girdileri 4–12 kişiden toplaması.

İlke: Motorun gücü LLM'den değil veriden gelir. LLM niyeti yapılandırır ve sonucu anlatır; fiyat, müsaitlik ve tesis bilgisi yalnızca doğrulanmış araç çıktılarından gelir.

## Sonraki adım

Geliştirme Claude Code ile yapılacağı için önce doğrulanmış bir araştırma tabanı gerekiyor; tek parça dev prompt yerine fazlı ilerleme (bkz. `CLAUDE.md`).
