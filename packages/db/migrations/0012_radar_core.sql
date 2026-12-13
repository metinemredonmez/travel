-- Weekend Radar araması: girdi, kayıt ve anonim sınır (RAD-A; PRD RAD-01…04, §4.1, Ek A.4; 41 §3.5, §15).
-- - platform.feature_flag: ürün bayrakları (PRD ADM-09 AC1). api yalnız okur; değiştirme admin dilimindedir
--   (ADM-09, sürüm tablosuyla birlikte gelir). İlk satırlar sistem tohumudur (sürüm 1, yönetici yok); sonraki her
--   sürümü bir yönetici yazar. Bu dilimde yalnız okunan anahtar tohumlanır.
-- - radar.ranking_version: skor ağırlıkları ve parametreleri (PRD §4.3). Aynı anda tek etkin sürüm; her arama
--   kullandığı sürümü kaydeder. Sürüm 1 PRD ağırlıklarıyla tohumlanır.
-- - radar.radar_search: normalize edilmiş arama. Çıkış noktası yalnız H3 r8 hücresi (ham koordinat yok; İL-10,
--   RAD-02 AC2). Serbest metin his girdisi saklanmaz (AI-01 AC3). 30 gün saklanır (NFR-10): süre veritabanında
--   kurulur, api değiştiremez; silme yalnız SECURITY DEFINER fonksiyonla (worker'ın tabloya yetkisi yok).
-- - Satır düzeyi güvenlik (41 §5.2, AZ-02): kullanıcı araması yalnız sahibine görünür; anonim arama, kimliği bilen
--   herkese çıkış noktası gizlenmiş projeksiyonla açıktır (43-openapi getRadarSearch, AZ-04 açık politika).
-- - 41 §3.5'ten sapmalar (aynı turda belgeye işlendi): `stay_type` eklendi ("konaklama fark etmez" null);
--   `routing_status` API değerleriyle aynı (available, approximate); `forecast_issued_at`, `in_coverage` ve
--   `coverage_region_ids` yanıtı yeniden kurmak için eklendi. `plan_suggestion` aday üretimiyle (RAD-B) gelir.

-- migrate:up
CREATE TABLE platform.feature_flag (
  key                 text        NOT NULL,
  enabled             boolean     NOT NULL,
  description         text        NOT NULL,
  version             integer     NOT NULL DEFAULT 1,
  reason              text        NOT NULL,
  updated_by_admin_id uuid        REFERENCES identity.admin_user (id),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT feature_flag_pk PRIMARY KEY (key),
  CONSTRAINT feature_flag_key_ck CHECK (key ~ '^[a-z0-9_.]{3,60}$'),
  CONSTRAINT feature_flag_description_ck CHECK (char_length(description) BETWEEN 3 AND 300),
  CONSTRAINT feature_flag_reason_ck CHECK (char_length(reason) BETWEEN 10 AND 500),
  CONSTRAINT feature_flag_version_ck CHECK (version >= 1),
  -- Tohum dışındaki her değişikliğin bir yöneticisi vardır (ADM-09 AC3).
  CONSTRAINT feature_flag_actor_ck CHECK (version = 1 OR updated_by_admin_id IS NOT NULL)
);

-- S-01 varsayılanı (PRD, 40 §8): kapalı betada anonim Radar açık ama sınırlı; bayrakla kapatılır.
INSERT INTO platform.feature_flag (key, enabled, description, reason) VALUES
  ('radar.anonymous.enabled', true,
   'Giriş yapmamış ziyaretçi Radar aramasını kullanabilir (RAD-01 AC3: en çok 5 sonuç, sıkı kota).',
   'Başlangıç değeri: S-01 varsayılanı (açık ama sınırlı).');

CREATE SCHEMA radar AUTHORIZATION migrator;

CREATE TABLE radar.ranking_version (
  version              integer      NOT NULL,
  w_vibe               numeric(4,3) NOT NULL,
  w_weather            numeric(4,3) NOT NULL,
  w_budget             numeric(4,3) NOT NULL,
  w_drive              numeric(4,3) NOT NULL,
  w_freshness          numeric(4,3) NOT NULL,
  w_diversity          numeric(4,3) NOT NULL,
  params               jsonb        NOT NULL,
  status               text         NOT NULL DEFAULT 'draft',
  reason               text         NOT NULL,
  created_by_admin_id  uuid         REFERENCES identity.admin_user (id),
  approved_by_admin_id uuid         REFERENCES identity.admin_user (id),
  created_at           timestamptz  NOT NULL DEFAULT now(),
  activated_at         timestamptz,
  retired_at           timestamptz,
  CONSTRAINT ranking_version_pk PRIMARY KEY (version),
  CONSTRAINT ranking_version_version_ck CHECK (version >= 1),
  CONSTRAINT ranking_version_weights_ck CHECK (
    w_vibe BETWEEN 0 AND 1 AND w_weather BETWEEN 0 AND 1 AND w_budget BETWEEN 0 AND 1 AND
    w_drive BETWEEN 0 AND 1 AND w_freshness BETWEEN 0 AND 1 AND w_diversity BETWEEN 0 AND 1),
  CONSTRAINT ranking_version_weight_sum_ck CHECK (
    w_vibe + w_weather + w_budget + w_drive + w_freshness + w_diversity = 1.000),
  CONSTRAINT ranking_version_params_ck CHECK (jsonb_typeof(params) = 'object'),
  CONSTRAINT ranking_version_status_ck CHECK (status IN ('draft', 'active', 'retired')),
  CONSTRAINT ranking_version_reason_ck CHECK (char_length(reason) BETWEEN 3 AND 500),
  -- Sürüm 1 sistem tohumudur; sonrakileri bir yönetici oluşturur, başka bir yönetici onaylar (41 §3.5 öneri).
  CONSTRAINT ranking_version_creator_ck CHECK (version = 1 OR created_by_admin_id IS NOT NULL),
  CONSTRAINT ranking_version_four_eyes_ck CHECK (
    approved_by_admin_id IS NULL OR approved_by_admin_id IS DISTINCT FROM created_by_admin_id),
  CONSTRAINT ranking_version_activated_ck CHECK (status = 'draft' OR activated_at IS NOT NULL),
  CONSTRAINT ranking_version_retired_ck CHECK ((status = 'retired') = (retired_at IS NOT NULL))
);
CREATE UNIQUE INDEX ranking_version_single_active_uq ON radar.ranking_version (status) WHERE status = 'active';

-- PRD §4.3 ağırlıkları ve kuralları (11.12.2026). Parametreler skor kodunun (RAD-B) okuduğu sabitlerdir.
INSERT INTO radar.ranking_version
  (version, w_vibe, w_weather, w_budget, w_drive, w_freshness, w_diversity, params, status, reason, activated_at)
VALUES (1, 0.300, 0.250, 0.150, 0.150, 0.100, 0.050,
  '{"weatherFullConfidenceLastLead": 7, "weatherHorizonLastLead": 15, "weatherLowConfidenceFactor": 0.5,
    "weatherNeutral": 0.5, "stormPenaltyPoints": 40, "unknownRequiredTagPenalty": 0.15,
    "budgetFullRatio": 0.8, "budgetZeroRatio": 1.2, "budgetNeutral": 0.5, "driveExponent": 1.5,
    "groupDriveMinWeight": 0.5, "semanticBlendMax": 0.3}'::jsonb,
  'active', 'PRD §4.3 ilk ağırlıkları (sürüm 1).', now());

CREATE TABLE radar.radar_search (
  id                  uuid        NOT NULL DEFAULT uuidv7(),
  actor_kind          text        NOT NULL,
  user_id             uuid,
  trip_id             uuid,
  source              text        NOT NULL,
  origin_cell_id      bigint,
  origin_district_id  uuid,
  time_window         tstzrange   NOT NULL,
  stay_type           text,
  stay_nights         smallint,
  max_drive_minutes   smallint,
  adults              smallint    NOT NULL,
  children            smallint    NOT NULL DEFAULT 0,
  pets_count          smallint    NOT NULL DEFAULT 0,
  pets_size           text,
  budget_pp_max_kurus bigint,
  budget_mode         text,
  accommodation_types text[]      NOT NULL DEFAULT '{}',
  vibe_tags           jsonb       NOT NULL DEFAULT '[]',
  region_ids          uuid[]      NOT NULL DEFAULT '{}',
  result_limit        smallint    NOT NULL DEFAULT 8,
  ranking_version     integer     NOT NULL REFERENCES radar.ranking_version (version),
  weather_status      text        NOT NULL,
  forecast_issued_at  timestamptz,
  routing_status      text        NOT NULL,
  in_coverage         boolean     NOT NULL,
  coverage_region_ids uuid[]      NOT NULL DEFAULT '{}',
  candidate_count     integer     NOT NULL,
  result_count        integer     NOT NULL,
  relaxations         jsonb,
  data_as_of          timestamptz NOT NULL,
  request_id          text        NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL DEFAULT now() + interval '30 days',
  CONSTRAINT radar_search_pk PRIMARY KEY (id),
  CONSTRAINT radar_search_actor_ck CHECK (actor_kind IN ('anonymous', 'user', 'guest')),
  CONSTRAINT radar_search_user_ck CHECK ((actor_kind = 'user') = (user_id IS NOT NULL)),
  CONSTRAINT radar_search_source_ck CHECK (source IN ('form', 'ai_parse', 'group')),
  CONSTRAINT radar_search_trip_ck CHECK ((source = 'group') = (trip_id IS NOT NULL)),
  CONSTRAINT radar_search_origin_ck CHECK (source = 'group' OR origin_cell_id IS NOT NULL),
  CONSTRAINT radar_search_cell_ck CHECK (
    origin_cell_id IS NULL OR (((origin_cell_id >> 59) & 15) = 1 AND ((origin_cell_id >> 52) & 15) = 8)),
  -- Süre 4 saat ile 3 gece arası (PRD §4.1); takvim gecesi kuralı uygulamada, kaba sınır burada.
  CONSTRAINT radar_search_window_ck CHECK (
    NOT isempty(time_window) AND lower_inc(time_window) AND NOT upper_inc(time_window)
    AND NOT lower_inf(time_window) AND NOT upper_inf(time_window)
    AND upper(time_window) - lower(time_window) BETWEEN interval '4 hours' AND interval '4 days'),
  -- CASE: NULL karşılaştırması kısıtı "geçti" saymasın.
  CONSTRAINT radar_search_stay_ck CHECK (CASE
    WHEN stay_type IS NULL THEN stay_nights IS NULL
    WHEN stay_type = 'day_trip' THEN stay_nights IS NOT DISTINCT FROM 0
    WHEN stay_type = 'overnight' THEN coalesce(stay_nights BETWEEN 1 AND 3, false)
    ELSE false END),
  CONSTRAINT radar_search_drive_ck CHECK (
    max_drive_minutes IS NULL OR (max_drive_minutes BETWEEN 30 AND 240 AND max_drive_minutes % 15 = 0)),
  CONSTRAINT radar_search_drive_required_ck CHECK (source = 'group' OR max_drive_minutes IS NOT NULL),
  CONSTRAINT radar_search_party_ck CHECK (
    adults BETWEEN 1 AND 20 AND children BETWEEN 0 AND 10 AND adults + children <= 20),
  CONSTRAINT radar_search_pets_ck CHECK (
    pets_count BETWEEN 0 AND 5 AND (pets_size IS NULL OR pets_size IN ('small', 'medium', 'large'))
    AND (pets_count > 0) = (pets_size IS NOT NULL)),
  CONSTRAINT radar_search_budget_ck CHECK (
    (budget_mode IS NULL) = (budget_pp_max_kurus IS NULL)
    AND (budget_mode IS NULL OR budget_mode IN ('strict', 'flexible'))
    AND (budget_pp_max_kurus IS NULL OR budget_pp_max_kurus BETWEEN 0 AND 10000000)),
  CONSTRAINT radar_search_accommodation_ck CHECK (
    cardinality(accommodation_types) <= 6
    AND accommodation_types <@ ARRAY['bungalow', 'campsite', 'glamping', 'hotel', 'guesthouse', 'tiny_house']::text[]),
  CONSTRAINT radar_search_vibe_ck CHECK (jsonb_typeof(vibe_tags) = 'array' AND jsonb_array_length(vibe_tags) <= 8),
  CONSTRAINT radar_search_regions_ck CHECK (cardinality(region_ids) <= 5),
  CONSTRAINT radar_search_limit_ck CHECK (result_limit BETWEEN 3 AND 20),
  CONSTRAINT radar_search_weather_ck CHECK (
    weather_status IN ('available', 'stale', 'partial', 'out_of_range', 'unavailable')),
  CONSTRAINT radar_search_forecast_ck CHECK (
    (weather_status IN ('out_of_range', 'unavailable')) = (forecast_issued_at IS NULL)),
  CONSTRAINT radar_search_routing_ck CHECK (routing_status IN ('available', 'approximate')),
  CONSTRAINT radar_search_coverage_ck CHECK (cardinality(coverage_region_ids) <= 20),
  CONSTRAINT radar_search_counts_ck CHECK (
    candidate_count >= 0 AND result_count BETWEEN 0 AND result_limit AND result_count <= candidate_count),
  CONSTRAINT radar_search_relaxations_ck CHECK (relaxations IS NULL OR jsonb_typeof(relaxations) = 'array'),
  CONSTRAINT radar_search_request_ck CHECK (char_length(request_id) BETWEEN 1 AND 64),
  CONSTRAINT radar_search_expiry_ck CHECK (expires_at = created_at + interval '30 days')
);
CREATE INDEX radar_search_expires_idx ON radar.radar_search (expires_at);
CREATE INDEX radar_search_user_idx ON radar.radar_search (user_id, created_at DESC) WHERE user_id IS NOT NULL;

-- Kapsam (41 §5.2). Politika yalnız app_api'ye uygulanır; worker tabloya erişmez (silme aşağıdaki fonksiyonla).
-- Okuma: anonim kayıt herkese (çıkış noktası uygulamada gizlenir); kullanıcı kaydı yalnız sahibine.
-- Yazma: aktör bağlamıyla aynı tür ve kimlik; anonim bağlam kullanıcı adına kayıt yazamaz.
ALTER TABLE radar.radar_search ENABLE ROW LEVEL SECURITY;
CREATE POLICY radar_search_read ON radar.radar_search FOR SELECT TO app_api
  USING (actor_kind = 'anonymous'
         OR (current_setting('app.actor_kind', true) = 'user'
             AND user_id = nullif(current_setting('app.user_id', true), '')::uuid));
CREATE POLICY radar_search_write ON radar.radar_search FOR INSERT TO app_api
  WITH CHECK ((actor_kind = 'anonymous' AND current_setting('app.actor_kind', true) = 'anonymous')
              OR (actor_kind = 'user' AND current_setting('app.actor_kind', true) = 'user'
                  AND user_id = nullif(current_setting('app.user_id', true), '')::uuid));

-- Saklama (41 §15, NFR-10): süresi geçen aramaları gruplar hâlinde siler, silinen satır sayısını döner.
-- worker'a yalnız bu fonksiyon açılır; tabloyu okuyamaz ve başka satır silemez.
CREATE FUNCTION radar.purge_expired_searches(batch_size integer DEFAULT 1000) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  removed integer;
BEGIN
  IF batch_size IS NULL OR batch_size < 1 OR batch_size > 5000 THEN
    RAISE EXCEPTION 'batch_size must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  DELETE FROM radar.radar_search s
   WHERE s.id IN (SELECT x.id FROM radar.radar_search x
                   WHERE x.expires_at < now()
                   ORDER BY x.expires_at
                   LIMIT batch_size
                   FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END
$$;
REVOKE ALL ON FUNCTION radar.purge_expired_searches(integer) FROM PUBLIC;

-- migrate:down
DROP FUNCTION radar.purge_expired_searches(integer);
DROP TABLE radar.radar_search;
DROP TABLE radar.ranking_version;
DROP SCHEMA radar;
DROP TABLE platform.feature_flag;
