-- Weekend Radar hazır planları (RAD-B; PRD §4.2–4.4, RAD-05…07; 41 §3.5 radar.plan_suggestion).
-- - radar.plan_suggestion: aramanın sıralı planları. Arama silinince planlar da silinir (CASCADE; NFR-10 30 gün).
--   `plan` sütunu yanıttaki PlanSuggestion'ın anlık görüntüsüdür; çıkış noktası ve kişisel veri taşımaz (PLC-06 AC1).
-- - Satır düzeyi güvenlik (AZ-02): plan, ait olduğu arama kime görünüyorsa ona görünür (aramanın politikası alt
--   sorguda da uygulanır). Plan yalnız aramayı oluşturan transaction'da eklenebilir: başkasının anonim aramasına
--   sonradan plan eklenemez. api güncelleyemez, silemez.
-- - catalog.v_published_place_tag_false: tesis verisinde "yok" olarak doğrulanmış etiketler. Sert his kısıtı
--   (PRD §4.2 madde 5) "yok" ile "bilinmiyor"u ayırmak zorunda (RAD-04 AC2); mevcut etiket görünümü yalnız "var"ı
--   döner.
-- - catalog.v_published_place_district: tesisin ilçe kimliği (çeşitlilik kuralı: aynı alt bölgeden art arda en
--   çok 2 plan; PRD §4.4). Yayın görünümünün kendisi değişmez.
-- - 41 §3.5'ten sapma: `district_id` görünümden okunur; `weather_confidence` 'full' | 'low' | 'none'.

-- migrate:up
CREATE VIEW catalog.v_published_place_tag_false WITH (security_barrier = true) AS
SELECT pt.place_id, pt.tag_code
FROM catalog.place_tag pt
JOIN catalog.v_published_tag t ON t.code = pt.tag_code
WHERE NOT pt.value AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = pt.place_id);

CREATE VIEW catalog.v_published_place_district WITH (security_barrier = true) AS
SELECT p.id AS place_id, p.district_id
FROM catalog.place p
WHERE EXISTS (SELECT 1 FROM catalog.v_published_place v WHERE v.id = p.id);

CREATE TABLE radar.plan_suggestion (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  search_id             uuid        NOT NULL REFERENCES radar.radar_search (id) ON DELETE CASCADE,
  rank                  smallint    NOT NULL,
  place_id              uuid        NOT NULL,
  region_id             uuid        NOT NULL,
  district_id           uuid        NOT NULL,
  score                 numeric(5,2) NOT NULL,
  score_components      jsonb       NOT NULL,
  reasons               jsonb       NOT NULL,
  drive_minutes         smallint,
  drive_is_approx       boolean     NOT NULL DEFAULT false,
  cost_pp_min_kurus     bigint,
  cost_pp_max_kurus     bigint,
  cost_total_min_kurus  bigint,
  cost_total_max_kurus  bigint,
  weather_confidence    text        NOT NULL,
  weather_summary       jsonb,
  plan                  jsonb       NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_suggestion_pk PRIMARY KEY (id),
  CONSTRAINT plan_suggestion_rank_uq UNIQUE (search_id, rank),
  -- Bir tesis listede bir kez (PRD §4.4).
  CONSTRAINT plan_suggestion_place_uq UNIQUE (search_id, place_id),
  CONSTRAINT plan_suggestion_rank_ck CHECK (rank BETWEEN 1 AND 20),
  CONSTRAINT plan_suggestion_score_ck CHECK (score BETWEEN 0 AND 100),
  CONSTRAINT plan_suggestion_components_ck CHECK (jsonb_typeof(score_components) = 'object'),
  CONSTRAINT plan_suggestion_reasons_ck CHECK (jsonb_typeof(reasons) = 'array' AND jsonb_array_length(reasons) <= 3),
  CONSTRAINT plan_suggestion_drive_ck CHECK (drive_minutes IS NULL OR drive_minutes BETWEEN 0 AND 600),
  -- Tutar aralıktır (İL-04): ikisi birlikte var ya da yok; alt sınır üstü geçmez.
  CONSTRAINT plan_suggestion_cost_pp_ck CHECK (
    (cost_pp_min_kurus IS NULL) = (cost_pp_max_kurus IS NULL)
    AND (cost_pp_min_kurus IS NULL OR (cost_pp_min_kurus >= 0 AND cost_pp_min_kurus <= cost_pp_max_kurus))),
  CONSTRAINT plan_suggestion_cost_total_ck CHECK (
    (cost_total_min_kurus IS NULL) = (cost_total_max_kurus IS NULL)
    AND (cost_total_min_kurus IS NULL OR (cost_total_min_kurus >= 0 AND cost_total_min_kurus <= cost_total_max_kurus))),
  CONSTRAINT plan_suggestion_weather_ck CHECK (weather_confidence IN ('full', 'low', 'none')),
  CONSTRAINT plan_suggestion_weather_summary_ck CHECK (weather_summary IS NULL OR jsonb_typeof(weather_summary) = 'object'),
  CONSTRAINT plan_suggestion_plan_ck CHECK (jsonb_typeof(plan) = 'object' AND plan ? 'schemaVersion')
);

ALTER TABLE radar.plan_suggestion ENABLE ROW LEVEL SECURITY;
-- Aramanın okuma politikası alt sorguda da uygulanır: plan, araması görünen aktöre görünür.
CREATE POLICY plan_suggestion_read ON radar.plan_suggestion FOR SELECT TO app_api
  USING (EXISTS (SELECT 1 FROM radar.radar_search s WHERE s.id = search_id));
-- Yalnız aramayı oluşturan transaction (aynı xmin) plan ekleyebilir.
CREATE POLICY plan_suggestion_write ON radar.plan_suggestion FOR INSERT TO app_api
  WITH CHECK (EXISTS (SELECT 1 FROM radar.radar_search s WHERE s.id = search_id AND s.xmin = pg_current_xact_id()::xid));

-- migrate:down
DROP TABLE radar.plan_suggestion;
DROP VIEW catalog.v_published_place_district;
DROP VIEW catalog.v_published_place_tag_false;
