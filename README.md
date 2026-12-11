# travel

AI destekli hafta sonu, outdoor ve grup seyahati keşif platformu. Önce Türkiye, sonra global pazar.

**Durum:** Araştırma ve dokümantasyon aşaması. Faz 0–4 tamamlandı (Faz 1 onayı: 10.12.2026; Faz 2–4 onayı: 11.12.2026). Açık ürün kararları docs/30-prd.md §16'da (S-14, S-15, S-16). Henüz kod yok.

## Fikir tek cümlede

Kullanıcı ne zaman müsait olduğunu, nereden çıkacağını, bütçesini ve nasıl bir hafta sonu istediğini söylüyor. **Weekend Radar** motoru da hava durumu, müsaitlik ve doğrulanmış tesis verisine bakıp hazır planlar çıkarıyor. Grup modunda aynı plan 4–12 kişiyle oylanıyor ve masrafı paylaşılıyor.

## Dokümanlar

| Dosya | İçerik |
| --- | --- |
| [CLAUDE.md](CLAUDE.md) | Claude Code için proje bağlamı, kurallar ve fazlar |
| [docs/01-analysis.md](docs/01-analysis.md) | ChatGPT çıktısının eleştirel analizi, Faz 0 API ve hukuk doğrulaması, konumlandırma, Weekend Radar tanımı |
| [docs/02-keywords-ai-search.md](docs/02-keywords-ai-search.md) | AI asistanlarında ve web aramasında seyahat dili, anahtar kelimeler, GEO/SEO |
| [docs/03-naming.md](docs/03-naming.md) | İsim araştırması ve `.app` alan adı kontrolleri |
| [docs/10-api-feasibility.md](docs/10-api-feasibility.md) | Faz 0: ticari sağlayıcıların API/affiliate erişimi; açık veri, harita, rotalama ve hava kaynaklarının lisansı |
| [docs/11-turkey-supply.md](docs/11-turkey-supply.md) | Faz 0: Sapanca–Kartepe ve İğneada'da 55 işletmelik satış kanalı örneklemi |
| [docs/12-legal.md](docs/12-legal.md) | Faz 0: affiliate, aracılık, acentalık, belgesiz tesis, paket tur, ödeme, KVKK, AI |
| [docs/20-competitors.md](docs/20-competitors.md) | Faz 1: 40 rakip (7 küme), feature matrix, boşluk analizi, en tehlikeli rakipler |
| [docs/30-prd.md](docs/30-prd.md) | Faz 2: PRD — ilkeler, personalar, MoSCoW, Weekend Radar, grup planı, masraf defteri, admin, NFR, metrikler, açık sorular; Ek A bağlayıcı alan sözleşmesi |
| [docs/31-group-trip-journey.md](docs/31-group-trip-journey.md) | Faz 2: 12 kişilik İğneada hafta sonu, uçtan uca yolculuk (64 adım, hesaplar, sınır durumları) |
| [docs/40-architecture.md](docs/40-architecture.md) | Faz 3: modüler monolith, C4 (Mermaid), dağıtım ve ağ, "dışarıya kapalı" politikası, 68 P0 güvenlik eşlemesi, ADR'ler |
| [docs/41-data-model.md](docs/41-data-model.md) | Faz 3: ERD, tablolar, kısıtlar, indeksler, idempotency, RLS, saklama/silme, ertelenen inventory hold tasarımı |
| [docs/42-ai-architecture.md](docs/42-ai-architecture.md) | Faz 3: AI servisi, tool calling, uydurmayı engelleme, KVKK maskeleme, model seçimi, maliyet bütçesi, eval planı |
| [docs/43-api.md](docs/43-api.md) | Faz 3: API tasarımı — kimlik, yetki, hata, hız sınırı, SSE, uç katalogu, Swagger politikası |
| [docs/43-openapi.yaml](docs/43-openapi.yaml) | Faz 3: istemci API'si OpenAPI 3.1 şartnamesi (iç kullanım; yayımlanmaz) |
| [docs/43-openapi-admin.yaml](docs/43-openapi-admin.yaml) | Faz 3: admin API'si OpenAPI 3.1 şartnamesi (yalnız iç ağ) |
| [docs/50-roadmap.md](docs/50-roadmap.md) | Faz 4: iş kırılımı, kritik yol, 1 / 2 / 5 kişilik ekip senaryoları, yayın kapıları, kapalı beta planı |
| [docs/51-financials.md](docs/51-financials.md) | Faz 4: maliyet ve gelir modelleri, düşük / orta / yüksek senaryolar, duyarlılık, finansman |
| [docs/52-risks.md](docs/52-risks.md) | Faz 4: 106 risklik kayıt, ısı haritası, hukuk ve güvenlik riskleri, varsayım kaydı, ön ölüm |
| [docs/00-chatgpt-context.txt](docs/00-chatgpt-context.txt) | İlk ChatGPT sohbetinin ham metni (doğrulanmamış iddialar içerir) |
| [docs/00-chatgpt-master-prompt.pdf](docs/00-chatgpt-master-prompt.pdf) | ChatGPT'nin kısaltılmış master prompt'u |

## Fazlar

0. Fizibilite: API ve veri erişimi, Türkiye'deki arz, hukuk
1. Rakipler ve anahtar kelime hacimleri
2. PRD ve grup seyahati kullanıcı yolculuğu
3. Mimari, veri modeli ve AI mimarisi
4. Yol haritası, finansal model ve riskler

Kodlamaya ancak Faz 3 onaylandıktan sonra geçilecek.
