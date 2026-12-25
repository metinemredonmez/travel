-- 0092 — Arama motorlarına açılış bayrağı (W-9; G-65, ACC-03 AC4, PRD §14 Aşama 2).
--
-- web.search_index.enabled kapalıyken sitenin her sayfası noindex ile gelir ve sitemap.xml yoktur. Açılınca yalnız tanıtım,
-- bölge ve tesis sayfaları arama motorlarına açılır; plan, davet, paylaşım, giriş ve hesap sayfaları her zaman kapalı kalır.
-- Başlangıç: kapalı. Panelden (ADM-09, A-10) açılır; açık beta kararıdır.
-- Alma: iki satır yazılır. Geri alma: bayrak ve sürüm geçmişi silinir (site kapalı sayar).

-- migrate:up
INSERT INTO platform.feature_flag (key, enabled, description, reason) VALUES
  ('web.search_index.enabled', false,
   'Tanıtım, bölge ve tesis sayfaları arama motorlarına açılır ve sitemap.xml yayınlanır (G-65). Kişiye özel sayfalar her zaman kapalıdır.',
   'Başlangıç değeri: kapalı beta (ACC-03 AC4).');
INSERT INTO platform.config_version (kind, key, version, value, reason, changed_by_admin_id, changed_at)
SELECT 'flag', key, version, to_jsonb(enabled), reason, updated_by_admin_id, updated_at FROM platform.feature_flag
 WHERE key = 'web.search_index.enabled';

-- migrate:down
ALTER TABLE platform.config_version DISABLE TRIGGER config_version_immutable;
DELETE FROM platform.config_version WHERE key = 'web.search_index.enabled';
ALTER TABLE platform.config_version ENABLE TRIGGER config_version_immutable;
DELETE FROM platform.feature_flag WHERE key = 'web.search_index.enabled';
