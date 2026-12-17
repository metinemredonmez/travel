-- migrate:up
-- AI kapalı yolu (AI-0; PRD AI-03 AC1–AC2; 42-ai-architecture §14, §8 lansman varsayılanı E; ARC-05, EXC-01).
-- - `ai.enabled`: ana anahtar. Kapalıyken doğal dil ayrıştırma (`/v1/assistant/parse`) ve anlatım 503
--   `ai-unavailable` (reason=disabled) döner; istemci forma ve şablon metne döner. Hiçbir Must hikâye AI'a bağlı değil.
-- - `ai.narration.enabled`: plan anlatımı (UC-2) ayrıca açılır; ana anahtar kapalıysa bu bayrağın değeri önemsizdir.
--   Devre kesici (42 §13) red oranı yükselince bu bayrağı kapatacak (AI-02).
-- - İkisi de kapalı başlar: KVKK aktarım kararı (PRD S-03) çıkana kadar AI kapalı **[HUKUK-UZMAN]**. Açma kararı
--   ürün sahibinin; değişiklik yönetici sürümüyle yazılır (feature_flag_actor_ck).

INSERT INTO platform.feature_flag (key, enabled, description, reason) VALUES
  ('ai.enabled', false,
   'Asistan ana anahtarı: doğal dili Radar sorgusuna çevirme ve plan anlatımı (AI-01, AI-02). Kapalıyken form ve şablon metin (AI-03 AC1).',
   'Başlangıç değeri kapalı: KVKK aktarım kararı (PRD S-03) ve AI servisi (AI-S) hazır olana kadar (42 §8, seçenek E).'),
  ('ai.narration.enabled', false,
   'Plan anlatımı (AI-02, UC-2). Ana anahtarla birlikte açık olmalı; red oranında devre kesici kapatır.',
   'Başlangıç değeri kapalı: ana anahtarla aynı gerekçe; anlatım doğrulayıcısı (AI-02) hazır olana kadar.');

-- migrate:down
DELETE FROM platform.feature_flag WHERE key IN ('ai.enabled', 'ai.narration.enabled');
