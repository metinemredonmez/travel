-- Çıkış noktası (GEO-01; PRD RAD-02, İL-10; 41-data-model §3.3, §5, §6, identity.saved_origin).
-- - geo.v_district: api'nin ilçe sözlüğünü okuduğu tek yüz (ilçe adı araması, ilçe adından çıkış noktası,
--   kapsama kontrolü). Kaynak izi (source, source_ref) ve mahalle satırları görünmez.
-- - identity.saved_origin: ham koordinat yok; yalnız H3 çözünürlük 8 hücresi (§6.2). Kullanıcı başına en
--   çok 3 kayıt (RAD-02 AC3): tetikleyici kullanıcı satırını kilitleyip sayar, eşzamanlı ekleme sınırı aşamaz.
-- - Satır düzeyi güvenlik (§5.2): app_api yalnız istek bağlamındaki kullanıcının satırlarını görür ve yazar.
--   Bağlam yoksa hiçbir satır görünmez (fail-closed).

-- migrate:up
CREATE VIEW geo.v_district AS
SELECT d.id,
       d.province_name,
       d.district_name,
       d.name_search,
       ext.ST_Y(d.centroid::ext.geometry) AS lat,
       ext.ST_X(d.centroid::ext.geometry) AS lon,
       d.centroid,
       d.boundary,
       d.centroid_cell_id
  FROM geo.district d
 WHERE d.level = 'district';

CREATE TABLE identity.saved_origin (
  id             uuid        NOT NULL DEFAULT uuidv7(),
  user_id        uuid        NOT NULL REFERENCES identity.app_user (id) ON DELETE CASCADE,
  label          text        NOT NULL,
  origin_cell_id bigint      NOT NULL,
  district_id    uuid        REFERENCES geo.district (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT saved_origin_pk PRIMARY KEY (id),
  CONSTRAINT saved_origin_label_uq UNIQUE (user_id, label),
  -- Etiket kullanıcıya geri gösterilir: kenar boşluğu yok; denetim ve görünmeyen yön karakterleri yok (PRS).
  CONSTRAINT saved_origin_label_ck CHECK (
    char_length(label) BETWEEN 1 AND 30
    AND label = btrim(label)
    AND label !~ '[\u0001-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]'),
  -- H3 çözünürlük 8 hücre kimliği (§6.2): mod = hücre (1), çözünürlük = 8.
  CONSTRAINT saved_origin_cell_ck CHECK (((origin_cell_id >> 59) & 15) = 1 AND ((origin_cell_id >> 52) & 15) = 8)
);
CREATE INDEX saved_origin_user_idx ON identity.saved_origin (user_id, created_at);
CREATE INDEX saved_origin_district_idx ON identity.saved_origin (district_id) WHERE district_id IS NOT NULL;

-- Sınırın kalıcı katmanı. Kullanıcı satırı kilitlenir (FOR NO KEY UPDATE: başka tabloların yabancı anahtar
-- kontrollerini bekletmez); kilit alındıktan sonraki sayım önceki transaction'ın satırını görür.
-- Sahip (migrator) yetkisiyle çalışır: sayım satır düzeyi güvenlikten etkilenmez.
CREATE FUNCTION identity.enforce_saved_origin_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM identity.app_user u WHERE u.id = NEW.user_id FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM identity.saved_origin s WHERE s.user_id = NEW.user_id) >= 3 THEN
    RAISE EXCEPTION 'saved origin limit reached'
      USING ERRCODE = '23514', CONSTRAINT = 'saved_origin_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION identity.enforce_saved_origin_limit() FROM PUBLIC;
CREATE TRIGGER saved_origin_limit_trg BEFORE INSERT ON identity.saved_origin
  FOR EACH ROW EXECUTE FUNCTION identity.enforce_saved_origin_limit();

-- Kullanıcı kapsamı (§5.2, §5.3). Politika yalnız app_api'ye uygulanır; başka uygulama rolünün bu tabloya
-- yetkisi yoktur. Sahip (migrator) politikadan muaftır; FORCE kullanılmaz.
ALTER TABLE identity.saved_origin ENABLE ROW LEVEL SECURITY;
CREATE POLICY saved_origin_owner ON identity.saved_origin FOR ALL TO app_api
  USING (current_setting('app.actor_kind', true) = 'user'
         AND user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (current_setting('app.actor_kind', true) = 'user'
              AND user_id = nullif(current_setting('app.user_id', true), '')::uuid);

-- migrate:down
DROP TABLE identity.saved_origin;
DROP FUNCTION identity.enforce_saved_origin_limit();
DROP VIEW geo.v_district;
