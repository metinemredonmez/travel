-- migrate:up
-- Kayıtlı arama (RAD-11; G-18) ve tesis soru-cevabının verisi (AI-06; G-22) (25.12.2026).
-- Kontroller: AZ-01, AZ-02, AZ-04, INP-01, DAT-01, LOG-02; P1: RES-01.
--
-- 1. radar.saved_search: kullanıcının adıyla sakladığı sorgu. Arama kaydı 30 günde silinir (NFR-10); kayıtlı arama sorguyu taşıyan
--    ayrı bir satırdır, arama kaydına bağlı değildir. Çıkış noktası yuvarlanmış hücredir (İL-10). Kullanıcı başına en çok 20.
--    Hesap silinince satırlar da gider (CASCADE); veri dökümünde yer alır.
-- 2. catalog.v_published_place_fact: yayındaki tesisin doğrulanmış etiketleri, "var" ve "yok" birlikte ve gözlem tarihiyle. Mevcut iki
--    görünüm tarihi döndürmüyor; yanıt "ne zaman doğrulandı"yı söylemek zorunda.
-- 3. catalog.place_question_count: gün, tesis ve konu başına sayı. Soru metni, kişi, oturum ya da adres hiçbir yere yazılmaz.

-- ---- 1. Kayıtlı arama ----
CREATE TABLE radar.saved_search (
  id                 uuid        NOT NULL DEFAULT uuidv7(),
  user_id            uuid        NOT NULL REFERENCES identity.app_user (id) ON DELETE CASCADE,
  name               text        NOT NULL,
  origin_cell_id     bigint      NOT NULL,
  origin_district_id uuid        REFERENCES geo.district (id),
  time_window        tstzrange   NOT NULL,
  query              jsonb       NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT saved_search_pk PRIMARY KEY (id),
  CONSTRAINT saved_search_name_uq UNIQUE (user_id, name),
  -- Ad kullanıcıya geri gösterilir: kenar boşluğu yok; denetim ve görünmeyen yön karakterleri yok (PRS).
  CONSTRAINT saved_search_name_ck CHECK (
    char_length(name) BETWEEN 1 AND 60
    AND name = btrim(name)
    AND name !~ '[\u0001-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]'),
  CONSTRAINT saved_search_cell_ck CHECK (((origin_cell_id >> 59) & 15) = 1 AND ((origin_cell_id >> 52) & 15) = 8),
  CONSTRAINT saved_search_window_ck CHECK (
    NOT isempty(time_window) AND NOT lower_inf(time_window) AND NOT upper_inf(time_window) AND lower_inc(time_window) AND NOT upper_inc(time_window)
    AND upper(time_window) - lower(time_window) BETWEEN interval '4 hours' AND interval '4 days'),
  -- Gövdeyi yalnız sunucu, kullanıcının kendi arama kaydından kurar; biçim yine de sınırlı.
  CONSTRAINT saved_search_query_ck CHECK (
    jsonb_typeof(query) = 'object'
    AND query ?& ARRAY['maxDriveMinutes', 'party', 'budget', 'stay', 'vibe', 'regionIds', 'limit']
    AND octet_length(query::text) <= 8192)
);
CREATE INDEX saved_search_user_idx ON radar.saved_search (user_id, created_at DESC);
CREATE INDEX saved_search_district_idx ON radar.saved_search (origin_district_id) WHERE origin_district_id IS NOT NULL;

-- Sınırın kalıcı katmanı (0009 ile aynı yol): kullanıcı satırı kilitlenir, kilitten sonraki sayım öncekini görür.
CREATE FUNCTION radar.enforce_saved_search_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM identity.app_user u WHERE u.id = NEW.user_id FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM radar.saved_search s WHERE s.user_id = NEW.user_id) >= 20 THEN
    RAISE EXCEPTION 'saved search limit reached'
      USING ERRCODE = '23514', CONSTRAINT = 'saved_search_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION radar.enforce_saved_search_limit() FROM PUBLIC;
CREATE TRIGGER saved_search_limit_trg BEFORE INSERT ON radar.saved_search
  FOR EACH ROW EXECUTE FUNCTION radar.enforce_saved_search_limit();

ALTER TABLE radar.saved_search ENABLE ROW LEVEL SECURITY;
CREATE POLICY saved_search_owner ON radar.saved_search FOR ALL TO app_api
  USING (current_setting('app.actor_kind', true) = 'user'
         AND user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (current_setting('app.actor_kind', true) = 'user'
              AND user_id = nullif(current_setting('app.user_id', true), '')::uuid);

-- Veri dökümü (ACC-07): kayıtlı aramalar eklenir.
CREATE OR REPLACE FUNCTION identity.data_export_document(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
  SELECT identity.data_export_document_v2(p_user) || jsonb_build_object(
    'mobileSessions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('client', f.client, 'deviceLabel', f.device_label, 'createdAt', f.created_at,
               'lastRefreshedAt', (SELECT max(t.issued_at) FROM identity.refresh_token t WHERE t.family_id = f.id),
               'revokedAt', f.revoked_at, 'revokeReason', f.revoke_reason)
               ORDER BY f.created_at, f.id)
        FROM identity.refresh_token_family f WHERE f.user_id = p_user), '[]'::jsonb),
    'savedSearches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('name', s.name, 'originCellId', s.origin_cell_id::text, 'districtId', s.origin_district_id,
               'windowStart', lower(s.time_window), 'windowEnd', upper(s.time_window), 'query', s.query, 'createdAt', s.created_at)
               ORDER BY s.created_at, s.id)
        FROM radar.saved_search s WHERE s.user_id = p_user), '[]'::jsonb));
$$;

-- Panel (A-20): yalnız toplam; kimin neyi kaydettiği görünmez.
CREATE FUNCTION platform.admin_saved_search_count() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT count(*)::integer FROM radar.saved_search
$$;
REVOKE ALL ON FUNCTION platform.admin_saved_search_count() FROM PUBLIC;

-- ---- 2. Doğrulanmış etiketler ----
CREATE VIEW catalog.v_published_place_fact WITH (security_barrier = true) AS
SELECT pt.place_id, pt.tag_code, pt.value, pt.observed_at
  FROM catalog.place_tag pt
  JOIN catalog.v_published_tag t ON t.code = pt.tag_code
 WHERE EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = pt.place_id);

-- ---- 3. Soru sayacı ----
CREATE TABLE catalog.place_question_count (
  day        date    NOT NULL,
  place_id   uuid    NOT NULL REFERENCES catalog.place (id) ON DELETE CASCADE,
  topic      text    NOT NULL,
  asked      integer NOT NULL,
  unanswered integer NOT NULL,
  CONSTRAINT place_question_count_pk PRIMARY KEY (day, place_id, topic),
  CONSTRAINT place_question_count_topic_ck CHECK (topic ~ '^[a-z_]{1,30}$'),
  CONSTRAINT place_question_count_ck CHECK (asked >= 1 AND unanswered BETWEEN 0 AND asked)
);
CREATE INDEX place_question_count_place_idx ON catalog.place_question_count (place_id);

-- Bir soruda en çok dört konu. Yayında olmayan tesis sayılmaz. Bir yılı geçen günler aynı çağrıda silinir (küçük tablo).
CREATE FUNCTION catalog.record_place_question(p_place uuid, p_answered text[], p_unanswered text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_day date := (now() AT TIME ZONE 'Europe/Istanbul')::date;
BEGIN
  IF p_place IS NULL OR p_answered IS NULL OR p_unanswered IS NULL OR cardinality(p_answered) + cardinality(p_unanswered) NOT BETWEEN 1 AND 4 THEN
    RAISE EXCEPTION 'one to four topics expected' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = p_place) THEN
    RETURN;
  END IF;
  INSERT INTO catalog.place_question_count AS c (day, place_id, topic, asked, unanswered)
  SELECT v_day, p_place, x.topic, 1, max(x.missing)
    FROM (SELECT unnest(p_answered) AS topic, 0 AS missing UNION ALL SELECT unnest(p_unanswered), 1) AS x
   GROUP BY x.topic
   ORDER BY x.topic
  ON CONFLICT (day, place_id, topic) DO UPDATE SET asked = c.asked + 1, unanswered = c.unanswered + excluded.unanswered;
  DELETE FROM catalog.place_question_count c WHERE c.day < v_day - 365;
END
$$;
REVOKE ALL ON FUNCTION catalog.record_place_question(uuid, text[], text[]) FROM PUBLIC;

CREATE FUNCTION platform.admin_place_questions(p_days integer)
RETURNS TABLE (place_id uuid, place_name text, topic text, asked integer, unanswered integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 THEN
    RAISE EXCEPTION 'days must be between 1 and 90' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH c AS (
    SELECT q.place_id AS pid, q.topic AS t, sum(q.asked)::integer AS a, sum(q.unanswered)::integer AS u
      FROM catalog.place_question_count q
     WHERE q.day > (now() AT TIME ZONE 'Europe/Istanbul')::date - p_days
     GROUP BY 1, 2
  )
  SELECT NULL::uuid, NULL::text, c.t, sum(c.a)::integer, sum(c.u)::integer FROM c GROUP BY c.t
  UNION ALL
  (SELECT c.pid, p.name, c.t, c.a, c.u FROM c JOIN catalog.place p ON p.id = c.pid
    WHERE c.u > 0 ORDER BY c.u DESC, c.a DESC, p.name, c.t LIMIT 50);
END
$$;
REVOKE ALL ON FUNCTION platform.admin_place_questions(integer) FROM PUBLIC;

-- migrate:down
DROP FUNCTION platform.admin_place_questions(integer);
DROP FUNCTION catalog.record_place_question(uuid, text[], text[]);
DROP TABLE catalog.place_question_count;
DROP VIEW catalog.v_published_place_fact;
DROP FUNCTION platform.admin_saved_search_count();
CREATE OR REPLACE FUNCTION identity.data_export_document(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
  SELECT identity.data_export_document_v2(p_user) || jsonb_build_object(
    'mobileSessions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('client', f.client, 'deviceLabel', f.device_label, 'createdAt', f.created_at,
               'lastRefreshedAt', (SELECT max(t.issued_at) FROM identity.refresh_token t WHERE t.family_id = f.id),
               'revokedAt', f.revoked_at, 'revokeReason', f.revoke_reason)
               ORDER BY f.created_at, f.id)
        FROM identity.refresh_token_family f WHERE f.user_id = p_user), '[]'::jsonb));
$$;
DROP TABLE radar.saved_search;
DROP FUNCTION radar.enforce_saved_search_limit();
