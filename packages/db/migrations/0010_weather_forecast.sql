-- Hava önbelleği (WX-01; PRD RAD-06, §4.6; 40 §11, ADR-011; 41 §3.4 weather.forecast_cache).
-- - weather.forecast_cache: 0,1° ızgara hücresi ve sağlayıcı başına son başarılı tahmin (upsert; hava geçmişi
--   biriktirilmez). Tazelik 3 saat (expires_at). Bozulmada son başarılı tahmin 12 saate kadar "eski tahmin"
--   olarak kullanılır; 48 saatten eski satırı ön ısıtma işi siler.
-- - catalog.v_published_place_cell: yayındaki tesisin hava hücresi. Hücre hesabı yalnız burada yapılır; api
--   (tesis sayfası, radar) ve worker (ön ısıtma) aynı hücreyi görür. Tesis adı ve kesin konum görünmez.
--   Yuvarlama numeric üzerinde (eşitlikte sıfırdan uzağa), platformdan bağımsız.

-- migrate:up
CREATE SCHEMA weather AUTHORIZATION migrator;

CREATE TABLE weather.forecast_cache (
  lat_e1         smallint    NOT NULL,
  lon_e1         smallint    NOT NULL,
  provider       text        NOT NULL,
  model          text,
  fetched_at     timestamptz NOT NULL,
  expires_at     timestamptz NOT NULL,
  forecast_start timestamptz NOT NULL,
  forecast_end   timestamptz NOT NULL,
  hourly         jsonb       NOT NULL,
  daily          jsonb,
  status         text        NOT NULL,
  attribution    text        NOT NULL,
  CONSTRAINT forecast_cache_pk PRIMARY KEY (lat_e1, lon_e1, provider),
  CONSTRAINT forecast_cache_lat_ck CHECK (lat_e1 BETWEEN -900 AND 900),
  CONSTRAINT forecast_cache_lon_ck CHECK (lon_e1 BETWEEN -1800 AND 1800),
  CONSTRAINT forecast_cache_provider_ck CHECK (provider IN ('open_meteo', 'openweather')),
  CONSTRAINT forecast_cache_model_ck CHECK (model IS NULL OR model ~ '^[a-z0-9_]{1,40}$'),
  CONSTRAINT forecast_cache_expiry_ck CHECK (expires_at > fetched_at AND expires_at <= fetched_at + interval '3 hours'),
  CONSTRAINT forecast_cache_range_ck CHECK (forecast_end > forecast_start AND forecast_end <= forecast_start + interval '17 days'),
  CONSTRAINT forecast_cache_hourly_ck CHECK (jsonb_typeof(hourly) = 'array' AND jsonb_array_length(hourly) BETWEEN 1 AND 400),
  CONSTRAINT forecast_cache_daily_ck CHECK (daily IS NULL OR jsonb_typeof(daily) = 'array'),
  CONSTRAINT forecast_cache_status_ck CHECK (status IN ('ok', 'partial', 'error')),
  CONSTRAINT forecast_cache_attribution_ck CHECK (char_length(attribution) BETWEEN 1 AND 120)
);
-- Saklama: eski hücre satırının silinmesi.
CREATE INDEX forecast_cache_fetched_idx ON weather.forecast_cache (fetched_at);

CREATE VIEW catalog.v_published_place_cell WITH (security_barrier = true) AS
SELECT p.id AS place_id,
       round((p.lat * 10)::numeric)::smallint AS lat_e1,
       round((p.lon * 10)::numeric)::smallint AS lon_e1
  FROM catalog.v_published_place p;

-- migrate:down
DROP VIEW catalog.v_published_place_cell;
DROP TABLE weather.forecast_cache;
DROP SCHEMA weather;
