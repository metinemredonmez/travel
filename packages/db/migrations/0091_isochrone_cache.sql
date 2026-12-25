-- Menzil alanı önbelleği (RAD-10; 41 §3.3): çıkış hücresinden belli sürede araçla gidilebilen alan.
-- - Satır, hesaplandığı veri sürümünü taşır; etkin sürümden farklıysa bayattır. En çok 7 gün saklanır (40 §10.5, İL-11 [HUKUK-UZMAN]).
-- - Alan yalnız çizilir, sorguda kullanılmaz: GeoJSON MultiPolygon koordinatları (boylam, enlem; üç basamak ≈ 100 m) jsonb olarak durur.
-- - Kullanıcıya bağlanmaz; ham konum yok, yalnız H3 r8 hücresi. Hücre silinince alanı da silinir.
-- - api yazar ve okur, silemez; saklamayı worker yapar (`travel-matrix-prewarm`).

-- migrate:up
CREATE TABLE geo.isochrone_cache (
  origin_cell_id  bigint      NOT NULL REFERENCES geo.grid_cell (cell_id) ON DELETE CASCADE,
  minutes         smallint    NOT NULL,
  profile         text        NOT NULL DEFAULT 'auto',
  routing_dataset text        NOT NULL REFERENCES geo.routing_dataset (version),
  area            jsonb       NOT NULL,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  CONSTRAINT isochrone_cache_pk PRIMARY KEY (origin_cell_id, minutes, profile),
  -- Aramadaki menzilin adımları (43-openapi RadarQuery.maxDriveMinutes).
  CONSTRAINT isochrone_cache_minutes_ck CHECK (minutes BETWEEN 30 AND 240 AND minutes % 15 = 0),
  CONSTRAINT isochrone_cache_profile_ck CHECK (profile IN ('auto')),
  CONSTRAINT isochrone_cache_area_ck CHECK (
    jsonb_typeof(area) = 'array' AND area <> '[]'::jsonb AND pg_column_size(area) <= 524288),
  CONSTRAINT isochrone_cache_expiry_ck CHECK (expires_at > computed_at AND expires_at <= computed_at + interval '7 days')
);
CREATE INDEX isochrone_cache_expires_idx ON geo.isochrone_cache (expires_at);

-- migrate:down
DROP TABLE geo.isochrone_cache;
