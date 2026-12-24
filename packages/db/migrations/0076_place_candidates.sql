-- migrate:up
-- Aday tesisler (ADM-17; G-114; A-22): kurala göre kendiliğinden toplama, tekrar ayıklama ve aday havuzu.
-- Kontroller: AZ-01, AZ-05, BUS-01, BUS-02, INP-01, LOG-01, DAT-01, DAT-05, RES-01.
--
-- 1. Kaynak verisi `research` şemasında durur (40 MP-07): `app_api` şemayı hiç göremez, ziyaretçiye giden hiçbir görünüm
--    buradan okumaz. Aday yalnız araştırma ipucudur (PRD ADM-01 AC3, İL-11); taslağı bir editör, kendi doğruladığı kaynakla
--    açar. Kendiliğinden taslak ya da yayın yoktur.
-- 2. `source_place` bütün kaynakların ortak giriş tablosudur: yeni bir kaynak bu tabloyu doldurur, kural motoru değişmez.
--    Yalnız kaynağın saklamaya izin verdiği veri girer (`source.license`). E-posta adresi hiç alınmaz (DAT-01).
-- 3. Kural zamanı gelince worker'da çalışır (`run_next_rule`), panelden de hemen çalıştırılır. Aynı kural iki yerde birden
--    çalışmaz (satır kilidi). Bir kuralın hatası diğerlerini durdurmaz; çalışma kaydına yazılır.
-- 4. Aynı kayıt ikinci kez aday olmaz (kaynak + dış kimlik). Katalogda ya da havuzda karşılığı olan kayıt `duplicate` açılır.
-- 5. Reddedilen adayın telefonu ve adresi silinir (DAT-05); dış kimlik kalır ki yeniden gelmesin.
CREATE SCHEMA research AUTHORIZATION migrator;

CREATE TABLE research.source (
  code        text        NOT NULL,
  name        text        NOT NULL,
  license     text        NOT NULL,
  license_url text        NOT NULL,
  release     text,
  loaded_at   timestamptz,
  place_count integer     NOT NULL DEFAULT 0,
  CONSTRAINT source_pk PRIMARY KEY (code),
  CONSTRAINT source_code_ck CHECK (code ~ '^[a-z][a-z0-9_]{1,29}$'),
  CONSTRAINT source_text_ck CHECK (char_length(name) BETWEEN 2 AND 80 AND char_length(license) BETWEEN 2 AND 200),
  CONSTRAINT source_url_ck CHECK (char_length(license_url) <= 300 AND license_url ~ '^https://[^\s]+$'),
  CONSTRAINT source_release_ck CHECK ((release IS NULL) = (loaded_at IS NULL) AND (release IS NULL OR release ~ '^[A-Za-z0-9._-]{1,40}$')),
  CONSTRAINT source_count_ck CHECK (place_count >= 0)
);
-- Lisans: docs/10 B2.5 (https://docs.overturemaps.org/attribution/).
INSERT INTO research.source (code, name, license, license_url) VALUES
  ('overture', 'Overture Maps Places', 'CDLA-Permissive-2.0; Foursquare kısmı Apache-2.0, AllThePlaces kısmı CC0-1.0',
   'https://docs.overturemaps.org/attribution/');

-- Karşılaştırma anahtarı: Türkçe harfler ve büyük/küçük harf farkı silinir, yalnız harf ve rakam kalır.
CREATE FUNCTION research.name_key(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT regexp_replace(lower(translate(p_name, 'İIıÇçĞğÖöŞşÜüÂâÎîÛû', 'iiiccggoossuuaaiiuu')), '[^a-z0-9]', '', 'g')
$$;
REVOKE ALL ON FUNCTION research.name_key(text) FROM PUBLIC;

-- Süzgeç kelimesi en az iki harf ya da rakam taşır: anahtarı boş kalan kelime her adla eşleşirdi.
CREATE FUNCTION research.words_ok(p_words text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT cardinality(p_words) <= 10
     AND coalesce(bool_and(w IS NOT NULL AND char_length(w) <= 40 AND char_length(research.name_key(w)) >= 2), true) FROM unnest(p_words) w
$$;
REVOKE ALL ON FUNCTION research.words_ok(text[]) FROM PUBLIC;

CREATE TABLE research.source_place (
  source      text        NOT NULL REFERENCES research.source (code),
  external_id text        NOT NULL,
  name        text        NOT NULL,
  -- Kaynağın kendi tür kodları, genelden özele (Overture `taxonomy.hierarchy`). Kural bunlardan seçer; bizim sözlüğe çevrilmez.
  codes       text[]      NOT NULL,
  confidence  real        NOT NULL,
  location    geography(Point, 4326) NOT NULL,
  phone       text,
  website     text,
  address     text,
  providers   text[]      NOT NULL DEFAULT '{}',
  release     text        NOT NULL,
  loaded_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT source_place_pk PRIMARY KEY (source, external_id),
  CONSTRAINT source_place_external_ck CHECK (external_id ~ '^[A-Za-z0-9:_.-]{1,80}$'),
  CONSTRAINT source_place_name_ck CHECK (char_length(name) BETWEEN 2 AND 120),
  CONSTRAINT source_place_codes_ck CHECK (cardinality(codes) BETWEEN 1 AND 10 AND array_position(codes, NULL) IS NULL),
  CONSTRAINT source_place_confidence_ck CHECK (confidence BETWEEN 0 AND 1),
  CONSTRAINT source_place_phone_ck CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT source_place_website_ck CHECK (website IS NULL OR (char_length(website) <= 300 AND website ~ '^https?://[A-Za-z0-9.-]+(/[^\s]*)?$')),
  CONSTRAINT source_place_address_ck CHECK (address IS NULL OR char_length(address) BETWEEN 1 AND 300),
  CONSTRAINT source_place_providers_ck CHECK (cardinality(providers) <= 10)
);
CREATE INDEX source_place_location_idx ON research.source_place USING gist (location);

CREATE TABLE research.import_rule (
  id                  uuid        NOT NULL DEFAULT uuidv7(),
  name                text        NOT NULL,
  source              text        NOT NULL REFERENCES research.source (code),
  region_id           uuid        NOT NULL REFERENCES catalog.region (id),
  -- Boşsa bölgenin sınırı; doluysa bölge merkezinden bu kadar kilometre.
  radius_km           integer,
  category            text        NOT NULL,
  codes               text[]      NOT NULL,
  min_confidence      real        NOT NULL DEFAULT 0.5,
  require_contact     boolean     NOT NULL DEFAULT false,
  required_words      text[]      NOT NULL DEFAULT '{}',
  banned_words        text[]      NOT NULL DEFAULT '{}',
  max_per_run         integer     NOT NULL DEFAULT 20,
  every_hours         integer     NOT NULL DEFAULT 24,
  active              boolean     NOT NULL DEFAULT false,
  next_run_at         timestamptz,
  created_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  updated_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  version             integer     NOT NULL DEFAULT 1,
  CONSTRAINT import_rule_pk PRIMARY KEY (id),
  CONSTRAINT import_rule_name_uq UNIQUE (name),
  CONSTRAINT import_rule_name_ck CHECK (char_length(name) BETWEEN 2 AND 80),
  CONSTRAINT import_rule_radius_ck CHECK (radius_km IS NULL OR radius_km BETWEEN 1 AND 100),
  CONSTRAINT import_rule_category_ck CHECK (category IN ('accommodation', 'activity', 'food', 'poi')),
  CONSTRAINT import_rule_codes_ck CHECK (cardinality(codes) BETWEEN 1 AND 20 AND array_to_string(codes, ',', '!') ~ '^[a-z0-9_]{2,60}(,[a-z0-9_]{2,60})*$'),
  CONSTRAINT import_rule_confidence_ck CHECK (min_confidence BETWEEN 0 AND 1),
  CONSTRAINT import_rule_required_ck CHECK (research.words_ok(required_words)),
  CONSTRAINT import_rule_banned_ck CHECK (research.words_ok(banned_words)),
  CONSTRAINT import_rule_max_ck CHECK (max_per_run BETWEEN 1 AND 100),
  CONSTRAINT import_rule_every_ck CHECK (every_hours BETWEEN 1 AND 720),
  CONSTRAINT import_rule_next_ck CHECK (active = (next_run_at IS NOT NULL)),
  CONSTRAINT import_rule_version_ck CHECK (version >= 1)
);
CREATE INDEX import_rule_due_idx ON research.import_rule (next_run_at) WHERE active;
CREATE INDEX import_rule_region_idx ON research.import_rule (region_id);

CREATE TABLE research.import_run (
  id          uuid        NOT NULL DEFAULT uuidv7(),
  rule_id     uuid        NOT NULL REFERENCES research.import_rule (id) ON DELETE CASCADE,
  trigger     text        NOT NULL,
  status      text        NOT NULL,
  -- Kurala uyan ve daha önce aday olmamış kayıt; `added` + `duplicates` bunun bu çalışmada alınan kısmı.
  matched     integer     NOT NULL DEFAULT 0,
  added       integer     NOT NULL DEFAULT 0,
  duplicates  integer     NOT NULL DEFAULT 0,
  release     text,
  error_code  text,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT import_run_pk PRIMARY KEY (id),
  CONSTRAINT import_run_trigger_ck CHECK (trigger IN ('schedule', 'manual')),
  CONSTRAINT import_run_status_ck CHECK (status IN ('ok', 'nochange', 'no_source', 'failed')),
  CONSTRAINT import_run_error_ck CHECK ((status = 'failed') = (error_code IS NOT NULL) AND (error_code IS NULL OR error_code ~ '^[0-9A-Z]{5}$')),
  CONSTRAINT import_run_counts_ck CHECK (added >= 0 AND duplicates >= 0 AND matched >= added + duplicates)
);
CREATE INDEX import_run_rule_idx ON research.import_run (rule_id, started_at DESC);
CREATE INDEX import_run_list_idx ON research.import_run (started_at DESC, id DESC);

CREATE TABLE research.candidate (
  id                     uuid        NOT NULL DEFAULT uuidv7(),
  source                 text        NOT NULL REFERENCES research.source (code),
  external_id            text        NOT NULL,
  rule_id                uuid        REFERENCES research.import_rule (id) ON DELETE SET NULL,
  region_id              uuid        NOT NULL REFERENCES catalog.region (id),
  category               text        NOT NULL,
  name                   text        NOT NULL,
  name_key               text        GENERATED ALWAYS AS (research.name_key(name)) STORED,
  codes                  text[]      NOT NULL,
  confidence             real        NOT NULL,
  location               geography(Point, 4326) NOT NULL,
  phone                  text,
  website                text,
  address                text,
  providers              text[]      NOT NULL DEFAULT '{}',
  release                text        NOT NULL,
  status                 text        NOT NULL DEFAULT 'new',
  duplicate_place_id     uuid        REFERENCES catalog.place (id) ON DELETE SET NULL,
  duplicate_candidate_id uuid        REFERENCES research.candidate (id) ON DELETE SET NULL,
  -- Adaydan açılan taslak.
  place_id               uuid        REFERENCES catalog.place (id) ON DELETE SET NULL,
  decided_by_admin_id    uuid        REFERENCES identity.admin_user (id),
  decided_at             timestamptz,
  decision_reason        text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  version                integer     NOT NULL DEFAULT 1,
  CONSTRAINT candidate_pk PRIMARY KEY (id),
  CONSTRAINT candidate_external_uq UNIQUE (source, external_id),
  CONSTRAINT candidate_category_ck CHECK (category IN ('accommodation', 'activity', 'food', 'poi')),
  CONSTRAINT candidate_status_ck CHECK (status IN ('new', 'duplicate', 'converted', 'rejected')),
  CONSTRAINT candidate_decision_ck CHECK (
    (status IN ('converted', 'rejected')) = (decided_at IS NOT NULL) AND (decided_at IS NULL) = (decided_by_admin_id IS NULL)),
  CONSTRAINT candidate_reason_ck CHECK (
    (status = 'rejected') = (decision_reason IS NOT NULL)
    AND (decision_reason IS NULL OR decision_reason IN ('closed', 'wrong_category', 'out_of_scope', 'already_listed', 'not_found', 'other'))),
  CONSTRAINT candidate_rejected_contact_ck CHECK (status <> 'rejected' OR (phone IS NULL AND website IS NULL AND address IS NULL)),
  CONSTRAINT candidate_version_ck CHECK (version >= 1)
);
CREATE INDEX candidate_list_idx ON research.candidate (created_at DESC, id DESC);
CREATE INDEX candidate_status_idx ON research.candidate (status, created_at DESC);
CREATE INDEX candidate_location_idx ON research.candidate USING gist (location);
CREATE INDEX candidate_rule_idx ON research.candidate (rule_id) WHERE rule_id IS NOT NULL;
CREATE INDEX candidate_place_idx ON research.candidate (place_id) WHERE place_id IS NOT NULL;
-- Panelin okuduğu hâli: `app_admin` uzantı şemasına (ext) erişmez, konumu iki sayı olarak görür.
CREATE VIEW research.v_candidate WITH (security_barrier = true) AS
SELECT c.id, c.source, c.external_id, c.rule_id, c.region_id, c.category, c.name, c.codes, c.confidence, ext.ST_Y(c.location::ext.geometry) AS lat,
       ext.ST_X(c.location::ext.geometry) AS lon, c.phone, c.website, c.address, c.providers, c.release, c.status, c.duplicate_place_id,
       c.duplicate_candidate_id, c.place_id, c.decided_by_admin_id, c.decided_at, c.decision_reason, c.created_at, c.version
  FROM research.candidate c;

-- Katalogdaki karşılık: 300 metre içinde aynı ya da birbirini içeren ad; ya da aynı telefon.
CREATE FUNCTION research.catalog_match(p_name text, p_location geography, p_phone text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ext, pg_temp AS $$
  SELECT x.id FROM (
    SELECT p.id, 1 AS rank FROM catalog.place p, research.name_key(p.name) AS k(key), research.name_key(p_name) AS n(key)
     WHERE p.status <> 'archived' AND n.key <> '' AND ST_DWithin(p.location, p_location, 300)
       AND (k.key = n.key OR (least(char_length(k.key), char_length(n.key)) >= 5 AND (strpos(k.key, n.key) > 0 OR strpos(n.key, k.key) > 0)))
    UNION ALL
    SELECT c.place_id, 2 FROM catalog.contact_channel c JOIN catalog.place p ON p.id = c.place_id
     WHERE p_phone IS NOT NULL AND c.type IN ('phone', 'whatsapp') AND c.value = p_phone AND c.status = 'active' AND p.status <> 'archived'
  ) x ORDER BY x.rank, x.id LIMIT 1
$$;
REVOKE ALL ON FUNCTION research.catalog_match(text, geography, text) FROM PUBLIC;

-- Kuralın bir çalışması; çağıran kural satırını kilitlemiş olmalı. Yalnız sahibin fonksiyonları çağırır.
CREATE FUNCTION research.execute_rule(p_rule uuid, p_trigger text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ext, pg_temp AS $$
DECLARE
  r research.import_rule%ROWTYPE;
  c record;
  v_release text;
  v_matched integer := 0;
  v_added integer := 0;
  v_duplicates integer := 0;
  v_place uuid;
  v_candidate uuid;
  v_status text := 'no_source';
  v_error text;
  v_started timestamptz := clock_timestamp();
  v_id uuid;
BEGIN
  SELECT * INTO STRICT r FROM research.import_rule WHERE id = p_rule;
  -- Geçmiş 90 gün tutulur; ayrı bir saklama adımı gerekmez.
  DELETE FROM research.import_run WHERE rule_id = r.id AND started_at < now() - interval '90 days';
  SELECT s.release INTO v_release FROM research.source s WHERE s.code = r.source;
  IF v_release IS NOT NULL THEN
    -- Alt transaction: hata olursa bu çalışmanın adayları geri alınır, hata kodu kayda yazılır.
    BEGIN
      FOR c IN
        SELECT s.*, count(*) OVER () AS total
          FROM research.source_place s
          JOIN catalog.region g ON g.id = r.region_id
         WHERE s.source = r.source AND s.codes && r.codes AND s.confidence >= r.min_confidence
           AND CASE WHEN r.radius_km IS NULL THEN ST_Intersects(g.boundary, s.location) ELSE ST_DWithin(g.centroid, s.location, r.radius_km * 1000) END
           AND (NOT r.require_contact OR s.phone IS NOT NULL OR s.website IS NOT NULL)
           AND (cardinality(r.required_words) = 0 OR EXISTS (
             SELECT 1 FROM unnest(r.required_words) w WHERE strpos(research.name_key(s.name), research.name_key(w)) > 0))
           AND NOT EXISTS (SELECT 1 FROM unnest(r.banned_words) w WHERE strpos(research.name_key(s.name), research.name_key(w)) > 0)
           AND NOT EXISTS (SELECT 1 FROM research.candidate x WHERE x.source = s.source AND x.external_id = s.external_id)
         ORDER BY s.confidence DESC, s.external_id
         LIMIT r.max_per_run
      LOOP
        v_matched := c.total;
        v_place := research.catalog_match(c.name, c.location, c.phone);
        v_candidate := NULL;
        IF v_place IS NULL THEN
          SELECT x.id INTO v_candidate FROM research.candidate x
           WHERE x.status <> 'duplicate' AND x.name_key = research.name_key(c.name) AND x.name_key <> '' AND ST_DWithin(x.location, c.location, 300)
           ORDER BY x.created_at, x.id LIMIT 1;
        END IF;
        INSERT INTO research.candidate (source, external_id, rule_id, region_id, category, name, codes, confidence, location, phone, website,
            address, providers, release, status, duplicate_place_id, duplicate_candidate_id)
        VALUES (c.source, c.external_id, r.id, r.region_id, r.category, c.name, c.codes, c.confidence, c.location, c.phone, c.website,
            c.address, c.providers, c.release, CASE WHEN v_place IS NULL AND v_candidate IS NULL THEN 'new' ELSE 'duplicate' END, v_place, v_candidate)
        ON CONFLICT ON CONSTRAINT candidate_external_uq DO NOTHING;
        IF FOUND AND v_place IS NULL AND v_candidate IS NULL THEN
          v_added := v_added + 1;
        ELSIF FOUND THEN
          v_duplicates := v_duplicates + 1;
        END IF;
      END LOOP;
      v_status := CASE WHEN v_added + v_duplicates = 0 THEN 'nochange' ELSE 'ok' END;
    EXCEPTION WHEN OTHERS THEN
      v_status := 'failed';
      v_error := SQLSTATE;
      v_matched := 0;
      v_added := 0;
      v_duplicates := 0;
    END;
  END IF;
  INSERT INTO research.import_run (rule_id, trigger, status, matched, added, duplicates, release, error_code, started_at, finished_at)
  VALUES (r.id, p_trigger, v_status, v_matched, v_added, v_duplicates, v_release, v_error, v_started, clock_timestamp()) RETURNING id INTO v_id;
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION research.execute_rule(uuid, text) FROM PUBLIC;

-- Worker: zamanı gelmiş bir kuralı çalıştırır; kural yoksa satır dönmez. Hata veren kural da bir sonraki aralığa geçer.
CREATE FUNCTION research.run_next_rule() RETURNS TABLE (run_id uuid, status text, added integer, duplicates integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r research.import_rule%ROWTYPE;
  v_id uuid;
BEGIN
  SELECT * INTO r FROM research.import_rule i WHERE i.active AND i.next_run_at <= now() ORDER BY i.next_run_at, i.id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  UPDATE research.import_rule i SET next_run_at = now() + make_interval(hours => i.every_hours) WHERE i.id = r.id;
  v_id := research.execute_rule(r.id, 'schedule');
  RETURN QUERY SELECT u.id, u.status, u.added, u.duplicates FROM research.import_run u WHERE u.id = v_id;
END
$$;
REVOKE ALL ON FUNCTION research.run_next_rule() FROM PUBLIC;

-- Panelin seçim listesi: yüklenen verideki tür kodları ve bölgedeki sayıları.
CREATE FUNCTION research.source_codes(p_source text, p_region uuid) RETURNS TABLE (code text, places integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ext, pg_temp AS $$
  SELECT x.code, count(*)::integer FROM research.source_place s JOIN catalog.region g ON g.id = p_region, unnest(s.codes) AS x(code)
   WHERE s.source = p_source AND (ST_Intersects(g.boundary, s.location) OR ST_DWithin(g.centroid, s.location, 100000))
   GROUP BY x.code ORDER BY 2 DESC, 1 LIMIT 500
$$;
REVOKE ALL ON FUNCTION research.source_codes(text, uuid) FROM PUBLIC;

CREATE FUNCTION research.rule_state(p_rule uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('name', name, 'source', source, 'regionId', region_id, 'radiusKm', radius_km, 'category', category, 'codes', codes,
      'minConfidence', round(min_confidence::numeric, 2), 'requireContact', require_contact, 'requiredWords', required_words,
      'bannedWords', banned_words, 'maxPerRun', max_per_run, 'everyHours', every_hours, 'active', active)
    FROM research.import_rule WHERE id = p_rule
$$;
REVOKE ALL ON FUNCTION research.rule_state(uuid) FROM PUBLIC;

-- Belgeden kural satırı: ekleme ve düzenleme aynı okuyucuyu kullanır.
CREATE FUNCTION research.admin_save_rule(p_session_id uuid, p_rule uuid, p_version integer, p_doc jsonb, p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'admin']);
  v_before jsonb;
  v_version integer;
  v_doc jsonb;
  v_id uuid := p_rule;
  v_active boolean;
BEGIN
  IF p_rule IS NOT NULL THEN
    SELECT version INTO v_version FROM research.import_rule WHERE id = p_rule FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'rule not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_version <> p_version THEN
      RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
    END IF;
    v_before := research.rule_state(p_rule);
  END IF;
  v_doc := coalesce(v_before, '{}') || p_doc;
  v_active := coalesce((v_doc ->> 'active')::boolean, false);
  IF p_rule IS NULL THEN
    INSERT INTO research.import_rule (name, source, region_id, category, codes, created_by_admin_id, updated_by_admin_id)
    VALUES (v_doc ->> 'name', v_doc ->> 'source', (v_doc ->> 'regionId')::uuid, v_doc ->> 'category',
            ARRAY(SELECT jsonb_array_elements_text(v_doc -> 'codes')), v_actor, v_actor) RETURNING id INTO v_id;
  END IF;
  UPDATE research.import_rule i SET
      name = v_doc ->> 'name', source = v_doc ->> 'source', region_id = (v_doc ->> 'regionId')::uuid, radius_km = (v_doc ->> 'radiusKm')::integer,
      category = v_doc ->> 'category', codes = ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(v_doc -> 'codes') x ORDER BY x),
      min_confidence = coalesce((v_doc ->> 'minConfidence')::real, i.min_confidence),
      require_contact = coalesce((v_doc ->> 'requireContact')::boolean, i.require_contact),
      required_words = ARRAY(SELECT jsonb_array_elements_text(coalesce(v_doc -> 'requiredWords', '[]'))),
      banned_words = ARRAY(SELECT jsonb_array_elements_text(coalesce(v_doc -> 'bannedWords', '[]'))),
      max_per_run = coalesce((v_doc ->> 'maxPerRun')::integer, i.max_per_run), every_hours = coalesce((v_doc ->> 'everyHours')::integer, i.every_hours),
      active = v_active,
      -- Açılan kural ilk fırsatta çalışır; aralık kısalınca bekleyen çalışma da öne gelir.
      next_run_at = CASE WHEN NOT v_active THEN NULL WHEN i.next_run_at IS NULL THEN now()
        ELSE least(i.next_run_at, now() + make_interval(hours => coalesce((v_doc ->> 'everyHours')::integer, i.every_hours))) END,
      updated_by_admin_id = v_actor, updated_at = now(), version = i.version + CASE WHEN p_rule IS NULL THEN 0 ELSE 1 END
   WHERE i.id = v_id;
  PERFORM identity.admin_audit(v_actor, CASE WHEN p_rule IS NULL THEN 'research.rule.create' ELSE 'research.rule.update' END, 'import_rule', v_id,
    'success', NULL, v_before, research.rule_state(v_id), p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION research.admin_save_rule(uuid, uuid, integer, jsonb, text, inet) FROM PUBLIC;

-- Silme: çalışma kayıtları gider, adaylar havuzda kalır.
CREATE FUNCTION research.admin_delete_rule(p_session_id uuid, p_rule uuid, p_version integer, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'admin']);
  v_version integer;
  v_before jsonb;
BEGIN
  SELECT version INTO v_version FROM research.import_rule WHERE id = p_rule FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'rule not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  v_before := research.rule_state(p_rule);
  DELETE FROM research.import_rule WHERE id = p_rule;
  PERFORM identity.admin_audit(v_actor, 'research.rule.delete', 'import_rule', p_rule, 'success', NULL, v_before, NULL, p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION research.admin_delete_rule(uuid, uuid, integer, text, inet) FROM PUBLIC;

-- "Şimdi çalıştır": sonuç aynı istekte döner. Kapalı kural da denenebilir; sıradaki zamanlanmış çalışma değişmez.
CREATE FUNCTION research.admin_run_rule(p_session_id uuid, p_rule uuid, p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'admin']);
  v_id uuid;
BEGIN
  PERFORM 1 FROM research.import_rule WHERE id = p_rule FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'rule not found' USING ERRCODE = 'P0002';
  END IF;
  v_id := research.execute_rule(p_rule, 'manual');
  PERFORM identity.admin_audit(v_actor, 'research.rule.run', 'import_rule', p_rule, 'success', NULL, NULL,
    (SELECT jsonb_build_object('status', u.status, 'added', u.added, 'duplicates', u.duplicates) FROM research.import_run u WHERE u.id = v_id),
    p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION research.admin_run_rule(uuid, uuid, text, inet) FROM PUBLIC;

-- Adayı kilitler; eski sürüm reddedilir (BUS-02).
CREATE FUNCTION research.lock_candidate(p_candidate uuid, p_version integer) RETURNS research.candidate
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c research.candidate%ROWTYPE;
BEGIN
  SELECT * INTO c FROM research.candidate WHERE id = p_candidate FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'candidate not found' USING ERRCODE = 'P0002';
  END IF;
  IF c.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  RETURN c;
END
$$;
REVOKE ALL ON FUNCTION research.lock_candidate(uuid, integer) FROM PUBLIC;

-- Ret iletişim bilgisini siler; geri alma, kayıt kaynakta duruyorsa bilgiyi oradan yeniden okur. "Tekrar" işaretli aday da
-- geri alınıp ayrı tesis sayılabilir.
CREATE FUNCTION research.admin_decide_candidate(p_session_id uuid, p_candidate uuid, p_version integer, p_action text, p_reason text,
  p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor']);
  c research.candidate%ROWTYPE;
BEGIN
  c := research.lock_candidate(p_candidate, p_version);
  IF p_action = 'reject' AND c.status IN ('new', 'duplicate') THEN
    UPDATE research.candidate SET status = 'rejected', decision_reason = p_reason, decided_by_admin_id = v_actor, decided_at = now(),
        phone = NULL, website = NULL, address = NULL, version = version + 1 WHERE id = c.id;
  ELSIF p_action = 'restore' AND c.status IN ('rejected', 'duplicate') THEN
    UPDATE research.candidate x SET status = 'new', decision_reason = NULL, decided_by_admin_id = NULL, decided_at = NULL,
        duplicate_place_id = NULL, duplicate_candidate_id = NULL,
        phone = coalesce(x.phone, s.phone), website = coalesce(x.website, s.website), address = coalesce(x.address, s.address), version = x.version + 1
      FROM (SELECT 1) one LEFT JOIN research.source_place s ON s.source = c.source AND s.external_id = c.external_id
     WHERE x.id = c.id;
  ELSE
    RAISE EXCEPTION 'invalid-state:candidate_%', c.status USING ERRCODE = '55000';
  END IF;
  PERFORM identity.admin_audit(v_actor, 'research.candidate.' || p_action, 'candidate', c.id, 'success', NULL,
    jsonb_build_object('status', c.status), jsonb_build_object('status', CASE p_action WHEN 'reject' THEN 'rejected' ELSE 'new' END, 'reason', p_reason),
    p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION research.admin_decide_candidate(uuid, uuid, integer, text, text, text, inet) FROM PUBLIC;

-- Taslağa dönüştürme: taslağı `catalog.admin_create_place` açar (aynı transaction), burada yalnız bağ kurulur. Taslağın sahibi
-- aynı kişi olmalı; başkasının tesisi adaya bağlanamaz (AZ-01).
CREATE FUNCTION research.admin_convert_candidate(p_session_id uuid, p_candidate uuid, p_version integer, p_place uuid, p_request_id text,
  p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor']);
  c research.candidate%ROWTYPE;
BEGIN
  c := research.lock_candidate(p_candidate, p_version);
  IF c.status NOT IN ('new', 'duplicate') THEN
    RAISE EXCEPTION 'invalid-state:candidate_%', c.status USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM catalog.place p WHERE p.id = p_place AND p.status = 'draft' AND p.created_by_admin_id = v_actor) THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE research.candidate SET status = 'converted', place_id = p_place, decided_by_admin_id = v_actor, decided_at = now(), version = version + 1
   WHERE id = c.id;
  PERFORM identity.admin_audit(v_actor, 'research.candidate.convert', 'candidate', c.id, 'success', NULL, jsonb_build_object('status', c.status),
    jsonb_build_object('status', 'converted', 'placeId', p_place), p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION research.admin_convert_candidate(uuid, uuid, integer, uuid, text, inet) FROM PUBLIC;

-- migrate:down
DROP SCHEMA research CASCADE;
