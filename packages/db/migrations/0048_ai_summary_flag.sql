-- migrate:up
-- Grup kararı özeti bayrağı (AI-04; PRD AI-04, ADM-09; 42 §3 UC-3, §8).
-- - `ai.summary.enabled`: AI ile karar özeti ayrıca açılır; ana anahtar (`ai.enabled`) kapalıysa değeri önemsizdir.
--   Kapalıyken özet ucu şablon metni döner (her zaman hazır; aynı bilgiyi verir).
-- - Kapalı başlar: KVKK aktarım kararı (PRD S-03) çıkana kadar AI kapalı **[HUKUK-UZMAN]**. Açma kararı ürün
--   sahibinin; değişiklik yönetici sürümüyle yazılır (feature_flag_actor_ck).

INSERT INTO platform.feature_flag (key, enabled, description, reason) VALUES
  ('ai.summary.enabled', false,
   'Grup kararı özeti (AI-04, UC-3). Ana anahtarla birlikte açık olmalı; kapalıyken şablon özet.',
   'Başlangıç değeri kapalı: ana anahtarla aynı gerekçe (KVKK aktarım kararı, PRD S-03).');

-- migrate:down
DELETE FROM platform.feature_flag WHERE key = 'ai.summary.enabled';
