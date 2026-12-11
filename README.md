# travel

AI destekli hafta sonu, outdoor ve grup seyahati keşif platformu. Önce Türkiye, sonra global pazar.

**Durum:** Araştırma ve dokümantasyon aşaması. Faz 0 ve Faz 1 tamamlandı (Faz 1 onayı: 10.12.2026). Henüz kod yok.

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
| [docs/00-chatgpt-context.txt](docs/00-chatgpt-context.txt) | İlk ChatGPT sohbetinin ham metni (doğrulanmamış iddialar içerir) |
| [docs/00-chatgpt-master-prompt.pdf](docs/00-chatgpt-master-prompt.pdf) | ChatGPT'nin kısaltılmış master prompt'u |

## Fazlar

0. Fizibilite: API ve veri erişimi, Türkiye'deki arz, hukuk
1. Rakipler ve anahtar kelime hacimleri
2. PRD ve grup seyahati kullanıcı yolculuğu
3. Mimari, veri modeli ve AI mimarisi
4. Yol haritası, finansal model ve riskler

Kodlamaya ancak Faz 3 onaylandıktan sonra geçilecek.
