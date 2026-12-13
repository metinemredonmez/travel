-- Sürüş süresi (GEO-02; PRD RAD-05, §4.2 madde 6, §4.7; 40 §10.2, §10.5; 41 §3.3, §6.4).
-- - geo.routing_dataset: Valhalla karo sürümü (OSM extract tarihi + motor sürümü). Aynı anda en çok bir etkin
--   sürüm (kısmi tekil indeks; 41 §3.3'teki "uygulama tutar" kuralının veritabanı kilidi). Kaydı yalnız operatör
--   komutu (sahip rol) yazar; api ve worker yalnız okur.
-- - geo.grid_cell: aranan çıkış hücreleri (H3 r8). Kullanıcıya bağlanmaz; ham koordinat yok, yalnız hücre merkezi.
-- - geo.travel_time_cache: (çıkış hücresi, tesis, profil) → tek yön trafiksiz süre. Satır, hesaplandığı veri
--   sürümünü taşır; etkin sürümden farklıysa bayattır (41 §6.4). OSM'den türetilmiş süreler katalog şemasına
--   girmez ve dışarı toplu sunulmaz; en çok 7 gün saklanır (40 §10.5, İL-11 [HUKUK-UZMAN]).
-- - catalog.v_published_place_point: ön hesap için yayındaki tesisin yalnız kimliği, kategorisi ve noktası
--   (ad, açıklama ve belge yok). Yalnız worker okur.
-- - İsokron önbelleği (geo.isochrone_cache) haritayla gelir (RAD-10).

-- migrate:up
CREATE TABLE geo.routing_dataset (
  version          text        NOT NULL,
  osm_extract_date date        NOT NULL,
  engine           text        NOT NULL,
  engine_version   text        NOT NULL,
  attribution      text        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  activated_at     timestamptz,
  retired_at       timestamptz,
  CONSTRAINT routing_dataset_pk PRIMARY KEY (version),
  -- Sürüm adı log'a ve önbellek anahtarına girer: yalnız sabit biçim (ör. osm-tr-2026-12-12/valhalla-3.9.3).
  CONSTRAINT routing_dataset_version_ck CHECK (version ~ '^osm-tr-[0-9]{4}-[0-9]{2}-[0-9]{2}/valhalla-[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$'),
  CONSTRAINT routing_dataset_version_match_ck CHECK (
    version = 'osm-tr-' || to_char(osm_extract_date, 'YYYY-MM-DD') || '/' || engine || '-' || engine_version),
  CONSTRAINT routing_dataset_engine_ck CHECK (engine IN ('valhalla')),
  CONSTRAINT routing_dataset_engine_version_ck CHECK (engine_version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$'),
  CONSTRAINT routing_dataset_attribution_ck CHECK (char_length(attribution) BETWEEN 1 AND 160),
  CONSTRAINT routing_dataset_retired_ck CHECK (retired_at IS NULL OR (activated_at IS NOT NULL AND retired_at >= activated_at))
);
CREATE UNIQUE INDEX routing_dataset_single_active_uq ON geo.routing_dataset ((true))
  WHERE activated_at IS NOT NULL AND retired_at IS NULL;

CREATE TABLE geo.grid_cell (
  cell_id       bigint                 NOT NULL,
  center        geography(Point, 4326) NOT NULL,
  district_id   uuid                   REFERENCES geo.district (id),
  first_seen_at timestamptz            NOT NULL DEFAULT now(),
  last_used_at  timestamptz            NOT NULL DEFAULT now(),
  CONSTRAINT grid_cell_pk PRIMARY KEY (cell_id),
  -- H3 çözünürlük 8 hücre kimliği (41 §6.2): mod = hücre (1), çözünürlük = 8.
  CONSTRAINT grid_cell_cell_ck CHECK (((cell_id >> 59) & 15) = 1 AND ((cell_id >> 52) & 15) = 8),
  CONSTRAINT grid_cell_used_ck CHECK (last_used_at >= first_seen_at)
);
-- Ön hesap: son 30 günde kullanılan hücreler.
CREATE INDEX grid_cell_last_used_idx ON geo.grid_cell (last_used_at);

CREATE TABLE geo.travel_time_cache (
  origin_cell_id  bigint      NOT NULL REFERENCES geo.grid_cell (cell_id),
  -- Başka modülün kimliği: yabancı anahtar yok (41 §1.5); tesis konumu değişince olayla silinir.
  place_id        uuid        NOT NULL,
  profile         text        NOT NULL DEFAULT 'auto',
  routing_dataset text        NOT NULL REFERENCES geo.routing_dataset (version),
  duration_s      integer,
  distance_m      integer,
  status          text        NOT NULL,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  CONSTRAINT travel_time_cache_pk PRIMARY KEY (origin_cell_id, place_id, profile),
  CONSTRAINT travel_time_cache_profile_ck CHECK (profile IN ('auto')),
  CONSTRAINT travel_time_cache_status_ck CHECK (status IN ('ok', 'unreachable', 'approx')),
  -- Süre yalnız ulaşılamayan çiftte boş; mesafe süreyle birlikte gelir.
  CONSTRAINT travel_time_cache_duration_ck CHECK (
    (status = 'unreachable') = (duration_s IS NULL) AND (duration_s IS NULL) = (distance_m IS NULL)),
  -- Üst sınırlar: 2 gün ve 3.000 km (Türkiye içinde ulaşılabilir her çiftin çok üstü; bozuk yanıtı keser).
  CONSTRAINT travel_time_cache_duration_range_ck CHECK (duration_s IS NULL OR duration_s BETWEEN 0 AND 172800),
  CONSTRAINT travel_time_cache_distance_range_ck CHECK (distance_m IS NULL OR distance_m BETWEEN 0 AND 3000000),
  -- Saklama: en çok 7 gün; kuş uçuşundan türetilmiş satır en çok 1 saat (41 §3.3).
  CONSTRAINT travel_time_cache_expiry_ck CHECK (
    expires_at > computed_at
    AND expires_at <= computed_at + interval '7 days'
    AND (status <> 'approx' OR expires_at <= computed_at + interval '1 hour'))
);
CREATE INDEX travel_time_cache_place_idx ON geo.travel_time_cache (place_id);
CREATE INDEX travel_time_cache_expires_idx ON geo.travel_time_cache (expires_at);

CREATE VIEW catalog.v_published_place_point WITH (security_barrier = true) AS
SELECT p.id AS place_id, p.category, p.region_id, p.lat, p.lon
  FROM catalog.v_published_place p;

-- migrate:down
DROP VIEW catalog.v_published_place_point;
DROP TABLE geo.travel_time_cache;
DROP TABLE geo.grid_cell;
DROP TABLE geo.routing_dataset;
