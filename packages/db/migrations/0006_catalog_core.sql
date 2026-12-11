-- Katalog çekirdeği (41-data-model §3.2, §3.3 geo.district, §3.11 media, §4.1, §4.6; PRD PLC-01, PLC-02, İL-01).
-- Bu dilim: tesis, belge, ünite, deneyim, etiket, fiyat gözlemi, sezon, iletişim, fotoğraf bağı, tazelik görevi;
-- üç katmanlı yayın kuralı ve yalnız görünümlerden okuma. Veri girişi (revision, dört göz akışı) ve bildirim
-- kuyruğu (report) admin dilimlerinde gelir.
--
-- Yayın kuralı (İL-01, ADR-021) üç katmandır:
--   1. Ertelenmiş kısıt tetikleyicisi: belgesiz ya da süresi geçmiş belgeli konaklama commit edilemez.
--   2. Yayın görünümü: okuma anında `expires_at > now()`; app_api yalnız görünümü okur.
--   3. Saatlik süpürme işi (worker, `license-expiry`): belgeyi `expired`, tesisi `suspended` yapar.
--
-- Admin tabloları: yalnız `identity.admin_user` (FK hedefi). Admin oturumu, rolleri ve girişi admin dilimindedir;
-- app_api bu tabloya hiçbir yetki almaz (40 §8.7).

-- migrate:up

-- Durum geçiş kuralları (41 §4.6): veritabanı ikinci bariyer; kim yapabilir sorusu uygulamada.
CREATE TABLE platform.state_transition_rule (
  entity     text NOT NULL,
  from_state text NOT NULL,
  to_state   text NOT NULL,
  CONSTRAINT state_transition_rule_pk PRIMARY KEY (entity, from_state, to_state),
  CONSTRAINT state_transition_rule_entity_ck CHECK (entity ~ '^[a-z_]{2,40}$'),
  CONSTRAINT state_transition_rule_states_ck CHECK (
    from_state ~ '^[a-z_]{2,40}$' AND to_state ~ '^[a-z_]{2,40}$' AND from_state <> to_state)
);

INSERT INTO platform.state_transition_rule (entity, from_state, to_state) VALUES
  ('place', 'draft', 'in_review'),
  ('place', 'in_review', 'draft'),
  ('place', 'in_review', 'published'),
  ('place', 'published', 'suspended'),
  ('place', 'suspended', 'published'),
  ('place', 'published', 'archived'),
  ('place', 'suspended', 'archived'),
  ('license', 'unverified', 'verified'),
  ('license', 'unverified', 'invalid'),
  ('license', 'verified', 'expired'),
  ('license', 'verified', 'invalid'),
  ('license', 'expired', 'verified'),
  ('license', 'invalid', 'verified'),
  ('media', 'pending', 'clean'),
  ('media', 'pending', 'rejected');

-- TG_ARGV: varlık adı, durum sütunu, ilk durum. Eklemede yalnız ilk durum kabul edilir; güncellemede geçiş
-- tablodaki çiftlerden biri olmalıdır. Ret kodu 23514 (check_violation): API'de 422'ye eşlenir.
CREATE FUNCTION platform.enforce_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_entity  text := TG_ARGV[0];
  v_col     text := TG_ARGV[1];
  v_initial text := TG_ARGV[2];
  v_new     text := to_jsonb(NEW) ->> v_col;
  v_old     text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_new IS DISTINCT FROM v_initial THEN
      RAISE EXCEPTION '% must start in state %', v_entity, v_initial
        USING ERRCODE = '23514', CONSTRAINT = v_entity || '_initial_state_ck';
    END IF;
    RETURN NEW;
  END IF;
  v_old := to_jsonb(OLD) ->> v_col;
  IF v_old IS DISTINCT FROM v_new AND NOT EXISTS (
       SELECT 1 FROM platform.state_transition_rule r
        WHERE r.entity = v_entity AND r.from_state = v_old AND r.to_state = v_new) THEN
    RAISE EXCEPTION 'illegal % transition % -> %', v_entity, v_old, v_new
      USING ERRCODE = '23514', CONSTRAINT = v_entity || '_transition_ck';
  END IF;
  RETURN NEW;
END
$$;

-- Admin kullanıcısı (41 §3.1). Son kullanıcı tablosundan ayrı; satır silinmez (denetim izi).
CREATE TABLE identity.admin_user (
  id              uuid        NOT NULL DEFAULT uuidv7(),
  idp_issuer      text        NOT NULL,
  idp_subject     text        NOT NULL,
  email           text        NOT NULL,
  display_name    text        NOT NULL,
  status          text        NOT NULL DEFAULT 'active',
  disabled_at     timestamptz,
  disabled_reason text,
  last_login_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_user_pk PRIMARY KEY (id),
  -- Kişi başına tek hesap; ortak hesap yok. Dört göz kuralının anlamlı olmasının ön koşulu (41 §4.2).
  CONSTRAINT admin_user_idp_uq UNIQUE (idp_issuer, idp_subject),
  CONSTRAINT admin_user_idp_ck CHECK (char_length(idp_issuer) BETWEEN 1 AND 200 AND char_length(idp_subject) BETWEEN 1 AND 200),
  CONSTRAINT admin_user_email_ck CHECK (char_length(email) BETWEEN 3 AND 254 AND email = lower(email)),
  CONSTRAINT admin_user_display_name_ck CHECK (char_length(display_name) BETWEEN 1 AND 80),
  CONSTRAINT admin_user_status_ck CHECK (status IN ('active', 'disabled')),
  CONSTRAINT admin_user_disabled_ck CHECK ((status = 'disabled') = (disabled_at IS NOT NULL)),
  CONSTRAINT admin_user_disabled_reason_ck CHECK (disabled_reason IS NULL OR char_length(disabled_reason) <= 500)
);

CREATE FUNCTION identity.reject_admin_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'identity.admin_user satırı silinmez; status = disabled kullanılır'
    USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER admin_user_no_delete BEFORE DELETE ON identity.admin_user
  FOR EACH ROW EXECUTE FUNCTION identity.reject_admin_delete();
CREATE TRIGGER admin_user_no_truncate BEFORE TRUNCATE ON identity.admin_user
  FOR EACH STATEMENT EXECUTE FUNCTION identity.reject_admin_delete();

-- 0001'de bekleyen FK (sözlüğün sonraki sürümlerini bir admin yayımlar).
ALTER TABLE catalog.tag_vocabulary_version
  ADD CONSTRAINT tag_vocabulary_version_publisher_fk FOREIGN KEY (published_by_admin_id) REFERENCES identity.admin_user (id);

-- Medya kaydı (41 §3.11; ADM-03, FIL-01, FIL-02). Dosyalar nesne deposunda; burada yalnız kayıt.
CREATE SCHEMA media AUTHORIZATION migrator;

CREATE TABLE media.media (
  id                       uuid        NOT NULL DEFAULT uuidv7(),
  kind                     text        NOT NULL,
  state                    text        NOT NULL DEFAULT 'pending',
  quarantine_key           text        NOT NULL,
  final_key                text,
  final_prefix             text,
  uploaded_by_admin_id     uuid        NOT NULL REFERENCES identity.admin_user (id),
  place_id                 uuid,
  declared_mime            text        NOT NULL,
  sniffed_mime             text,
  extension                text        NOT NULL,
  size_bytes               integer     NOT NULL,
  sha256                   bytea,
  width                    integer,
  height                   integer,
  exif_stripped            boolean     NOT NULL DEFAULT false,
  reject_reason            text,
  scanned_at               timestamptz,
  processed_at             timestamptz,
  rights_source            text,
  rights_document_media_id uuid        REFERENCES media.media (id),
  rights_note              text,
  review_due_at            timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  deleted_at               timestamptz,
  version                  integer     NOT NULL DEFAULT 1,
  CONSTRAINT media_pk PRIMARY KEY (id),
  CONSTRAINT media_quarantine_key_uq UNIQUE (quarantine_key),
  CONSTRAINT media_final_key_uq UNIQUE (final_key),
  CONSTRAINT media_kind_ck CHECK (kind IN ('place_photo', 'license_evidence', 'official_notice_evidence', 'rights_document')),
  CONSTRAINT media_state_ck CHECK (state IN ('pending', 'clean', 'rejected')),
  CONSTRAINT media_keys_ck CHECK (quarantine_key ~ '^[A-Za-z0-9/_-]{8,200}$' AND (final_key IS NULL OR final_key ~ '^[A-Za-z0-9/_.-]{8,200}$')),
  CONSTRAINT media_final_ck CHECK ((state = 'clean') = (final_key IS NOT NULL)),
  CONSTRAINT media_prefix_ck CHECK (final_prefix IS NULL OR final_prefix IN ('public', 'private')),
  -- Kanıt ve hak belgeleri hiçbir zaman genel öneke gitmez.
  CONSTRAINT media_public_only_photo_ck CHECK (kind = 'place_photo' OR final_prefix IS DISTINCT FROM 'public'),
  CONSTRAINT media_declared_mime_ck CHECK (declared_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT media_sniffed_mime_ck CHECK (
    (sniffed_mime IS NULL OR sniffed_mime IN ('image/jpeg', 'image/png', 'image/webp'))
    AND (state <> 'clean' OR sniffed_mime = declared_mime)),
  CONSTRAINT media_extension_ck CHECK (extension IN ('jpg', 'jpeg', 'png', 'webp')),
  CONSTRAINT media_size_ck CHECK (size_bytes BETWEEN 1 AND 15728640),
  CONSTRAINT media_dimensions_ck CHECK ((width IS NULL OR width BETWEEN 1 AND 20000) AND (height IS NULL OR height BETWEEN 1 AND 20000)),
  CONSTRAINT media_exif_ck CHECK (state <> 'clean' OR exif_stripped),
  CONSTRAINT media_reject_ck CHECK ((state = 'rejected') = (reject_reason IS NOT NULL) AND (reject_reason IS NULL OR char_length(reject_reason) <= 200)),
  CONSTRAINT media_rights_source_ck CHECK (rights_source IS NULL OR rights_source IN ('own', 'owner_written_permission', 'licensed')),
  CONSTRAINT media_rights_note_ck CHECK (rights_note IS NULL OR char_length(rights_note) <= 500),
  -- Hak kaydı olmayan fotoğraf temiz sayılamaz (ADM-03 AC3, PLC-01 AC3).
  CONSTRAINT media_photo_rights_ck CHECK (
    kind <> 'place_photo' OR state <> 'clean'
    OR (rights_source IS NOT NULL AND (rights_source = 'own' OR rights_document_media_id IS NOT NULL))),
  CONSTRAINT media_version_ck CHECK (version >= 1)
);
CREATE INDEX media_pending_idx ON media.media (state, created_at) WHERE state = 'pending';
CREATE INDEX media_review_idx ON media.media (review_due_at) WHERE kind = 'place_photo' AND deleted_at IS NULL;
CREATE TRIGGER media_state_guard BEFORE INSERT OR UPDATE OF state ON media.media
  FOR EACH ROW EXECUTE FUNCTION platform.enforce_transition('media', 'state', 'pending');

-- İlçe (41 §3.3). Veri kaynağı açık soru (§6.6); her satırda kaynak izi zorunlu.
CREATE SCHEMA geo AUTHORIZATION migrator;

CREATE TABLE geo.district (
  id               uuid        NOT NULL DEFAULT uuidv7(),
  level            text        NOT NULL DEFAULT 'district',
  parent_id        uuid        REFERENCES geo.district (id),
  province_name    text        NOT NULL,
  district_name    text        NOT NULL,
  slug             text        NOT NULL,
  -- Türkçe katlama (İ/I/ı → i, diğer harfler ASCII karşılığı); yalnız yerleşik fonksiyonlar, ek EXECUTE yetkisi gerekmez.
  name_search      text        GENERATED ALWAYS AS (
    translate(lower(translate(district_name || ' ' || province_name, 'İIı', 'iii')), 'çğöşüâîû', 'cgosuaiu')) STORED,
  centroid         geography(Point, 4326) NOT NULL,
  centroid_cell_id bigint      NOT NULL,
  boundary         geography(MultiPolygon, 4326),
  source           text        NOT NULL,
  source_ref       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT district_pk PRIMARY KEY (id),
  CONSTRAINT district_slug_uq UNIQUE (slug),
  CONSTRAINT district_name_uq UNIQUE (province_name, district_name, level),
  CONSTRAINT district_level_ck CHECK (level IN ('district', 'neighbourhood')),
  CONSTRAINT district_parent_ck CHECK ((level = 'neighbourhood') = (parent_id IS NOT NULL)),
  CONSTRAINT district_names_ck CHECK (char_length(province_name) BETWEEN 2 AND 40 AND char_length(district_name) BETWEEN 2 AND 60),
  CONSTRAINT district_slug_ck CHECK (slug ~ '^[a-z0-9-]{2,120}$'),
  -- H3 çözünürlük 8 hücre kimliği (41 §6.2): mod = hücre (1), çözünürlük = 8.
  CONSTRAINT district_cell_ck CHECK (((centroid_cell_id >> 59) & 15) = 1 AND ((centroid_cell_id >> 52) & 15) = 8),
  CONSTRAINT district_source_ck CHECK (source IN ('manual', 'ibb_open_data', 'other')),
  CONSTRAINT district_source_ref_ck CHECK (source_ref IS NULL OR char_length(source_ref) <= 200)
);
CREATE INDEX district_name_search_idx ON geo.district USING gin (name_search ext.gin_trgm_ops);

-- Bölge (41 §3.2). Sınır poligonunu operasyon ekibi çizer; yeni bölge gizli başlar.
CREATE TABLE catalog.region (
  id         uuid        NOT NULL DEFAULT uuidv7(),
  slug       text        NOT NULL,
  name       text        NOT NULL,
  status     text        NOT NULL DEFAULT 'hidden',
  boundary   geography(MultiPolygon, 4326) NOT NULL,
  centroid   geography(Point, 4326) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version    integer     NOT NULL DEFAULT 1,
  CONSTRAINT region_pk PRIMARY KEY (id),
  CONSTRAINT region_slug_uq UNIQUE (slug),
  CONSTRAINT region_slug_ck CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
  CONSTRAINT region_name_ck CHECK (char_length(name) BETWEEN 2 AND 80),
  CONSTRAINT region_status_ck CHECK (status IN ('active', 'hidden')),
  CONSTRAINT region_version_ck CHECK (version >= 1)
);
CREATE INDEX region_boundary_idx ON catalog.region USING gist (boundary);

-- Alt tür sözlüğü. PRD alt türleri tek tek saymıyor; liste taslaktır, ürün sahibi onaylar (41 §19 notu).
-- Konaklama kodları Radar konaklama filtresiyle (PRD Ek A.4) aynıdır.
CREATE TABLE catalog.subtype (
  category text NOT NULL,
  code     text NOT NULL,
  label_tr text NOT NULL,
  status   text NOT NULL DEFAULT 'active',
  CONSTRAINT subtype_pk PRIMARY KEY (category, code),
  CONSTRAINT subtype_category_ck CHECK (category IN ('accommodation', 'activity', 'food', 'poi')),
  CONSTRAINT subtype_code_ck CHECK (code ~ '^[a-z_]{2,40}$'),
  CONSTRAINT subtype_label_ck CHECK (char_length(label_tr) BETWEEN 2 AND 60),
  CONSTRAINT subtype_status_ck CHECK (status IN ('active', 'retired'))
);

INSERT INTO catalog.subtype (category, code, label_tr) VALUES
  ('accommodation', 'bungalow', 'Bungalov'),
  ('accommodation', 'campsite', 'Kamp alanı'),
  ('accommodation', 'glamping', 'Glamping'),
  ('accommodation', 'hotel', 'Otel'),
  ('accommodation', 'guesthouse', 'Pansiyon'),
  ('accommodation', 'tiny_house', 'Tiny house'),
  ('accommodation', 'rental_residence', 'Kiralık konut'),
  ('activity', 'atv', 'ATV turu'),
  ('activity', 'horse_riding', 'Atlı tur'),
  ('activity', 'paragliding', 'Yamaç paraşütü'),
  ('activity', 'boat_tour', 'Tekne turu'),
  ('activity', 'watersports', 'Su sporları'),
  ('activity', 'guided_hike', 'Rehberli yürüyüş'),
  ('food', 'restaurant', 'Restoran'),
  ('food', 'cafe', 'Kafe'),
  ('food', 'breakfast_house', 'Kahvaltı evi'),
  ('poi', 'viewpoint', 'Seyir noktası'),
  ('poi', 'waterfall', 'Şelale'),
  ('poi', 'beach', 'Plaj'),
  ('poi', 'trailhead', 'Patika başlangıcı'),
  ('poi', 'nature_park', 'Tabiat parkı');

-- Tesis (41 §3.2; PRD Ek A.2).
CREATE TABLE catalog.place (
  id                     uuid        NOT NULL DEFAULT uuidv7(),
  region_id              uuid        NOT NULL REFERENCES catalog.region (id),
  district_id            uuid        NOT NULL REFERENCES geo.district (id),
  category               text        NOT NULL,
  subtype                text        NOT NULL,
  name                   text        NOT NULL,
  slug                   text        NOT NULL,
  description            text,
  location               geography(Point, 4326) NOT NULL,
  address_text           text,
  status                 text        NOT NULL DEFAULT 'draft',
  published_at           timestamptz,
  suspended_at           timestamptz,
  suspension_reason      text,
  archived_at            timestamptz,
  pet_allowed            boolean,
  pet_max_count          smallint,
  pet_max_weight_kg      smallint,
  pet_fee_kurus          bigint,
  pet_fee_basis          text,
  pet_notes              text,
  pet_policy_observed_at timestamptz,
  capacity_total         smallint,
  water_body             text,
  distance_to_water_m    integer,
  is_synthetic           boolean     NOT NULL DEFAULT false,
  created_by_admin_id    uuid        NOT NULL REFERENCES identity.admin_user (id),
  updated_by_admin_id    uuid        REFERENCES identity.admin_user (id),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  version                integer     NOT NULL DEFAULT 1,
  CONSTRAINT place_pk PRIMARY KEY (id),
  -- Bileşik FK hedefi: belge ve ünite yalnız konaklamaya, deneyim yalnız aktiviteye bağlanır.
  CONSTRAINT place_id_category_uq UNIQUE (id, category),
  CONSTRAINT place_slug_uq UNIQUE (slug),
  CONSTRAINT place_subtype_fk FOREIGN KEY (category, subtype) REFERENCES catalog.subtype (category, code),
  CONSTRAINT place_category_ck CHECK (category IN ('accommodation', 'activity', 'food', 'poi')),
  CONSTRAINT place_name_ck CHECK (char_length(name) BETWEEN 2 AND 120),
  CONSTRAINT place_slug_ck CHECK (slug ~ '^[a-z0-9-]{3,140}$'),
  CONSTRAINT place_description_ck CHECK (description IS NULL OR char_length(description) <= 4000),
  CONSTRAINT place_address_ck CHECK (address_text IS NULL OR char_length(address_text) <= 200),
  CONSTRAINT place_status_ck CHECK (status IN ('draft', 'in_review', 'published', 'suspended', 'archived')),
  CONSTRAINT place_published_at_ck CHECK (status <> 'published' OR published_at IS NOT NULL),
  CONSTRAINT place_suspension_ck CHECK (
    (suspension_reason IS NULL OR suspension_reason IN ('license_expired', 'license_invalid', 'official_notice', 'report', 'ops', 'closed'))
    AND (status <> 'suspended' OR (suspension_reason IS NOT NULL AND suspended_at IS NOT NULL))),
  CONSTRAINT place_archived_ck CHECK (status <> 'archived' OR archived_at IS NOT NULL),
  CONSTRAINT place_pet_count_ck CHECK (pet_max_count IS NULL OR pet_max_count BETWEEN 0 AND 10),
  CONSTRAINT place_pet_weight_ck CHECK (pet_max_weight_kg IS NULL OR pet_max_weight_kg BETWEEN 1 AND 100),
  CONSTRAINT place_pet_fee_ck CHECK (
    (pet_fee_kurus IS NULL OR pet_fee_kurus BETWEEN 0 AND 10000000)
    AND (pet_fee_basis IS NULL OR pet_fee_basis IN ('per_pet_night', 'per_pet_stay', 'per_stay'))
    AND ((pet_fee_kurus IS NULL) = (pet_fee_basis IS NULL))),
  CONSTRAINT place_pet_notes_ck CHECK (pet_notes IS NULL OR char_length(pet_notes) <= 280),
  -- Bilinen politika tarihli olmalı (tazelik 180 gün; Ek A.6).
  CONSTRAINT place_pet_observed_ck CHECK (pet_allowed IS NULL OR pet_policy_observed_at IS NOT NULL),
  CONSTRAINT place_capacity_ck CHECK (capacity_total IS NULL OR capacity_total >= 0),
  CONSTRAINT place_water_ck CHECK (
    (water_body IS NULL OR water_body IN ('lake', 'sea', 'river'))
    AND (distance_to_water_m IS NULL OR distance_to_water_m BETWEEN 0 AND 100000)
    AND ((water_body IS NULL) = (distance_to_water_m IS NULL))),
  CONSTRAINT place_version_ck CHECK (version >= 1)
);
CREATE INDEX place_location_published_idx ON catalog.place USING gist (location) WHERE status = 'published';
CREATE INDEX place_region_published_idx ON catalog.place (region_id, category) WHERE status = 'published';
CREATE INDEX place_district_idx ON catalog.place (district_id);
CREATE INDEX place_status_idx ON catalog.place (status, updated_at DESC);
CREATE TRIGGER place_status_guard BEFORE INSERT OR UPDATE OF status ON catalog.place
  FOR EACH ROW EXECUTE FUNCTION platform.enforce_transition('place', 'status', 'draft');

-- Konum bölge sınırı içinde olmalı (41 §3.2; uygulama da denetler).
CREATE FUNCTION catalog.trg_place_in_region() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, ext AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM catalog.region r WHERE r.id = NEW.region_id AND ext.ST_Covers(r.boundary, NEW.location)) THEN
    RAISE EXCEPTION 'place location must be inside its region boundary'
      USING ERRCODE = '23514', CONSTRAINT = 'place_location_in_region_ck';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER place_in_region BEFORE INSERT OR UPDATE OF location, region_id ON catalog.place
  FOR EACH ROW EXECUTE FUNCTION catalog.trg_place_in_region();

-- Belge (41 §3.2). Geçmiş korunur: yeni doğrulama yeni satırdır.
CREATE TABLE catalog.license (
  id                        uuid        NOT NULL DEFAULT uuidv7(),
  place_id                  uuid        NOT NULL,
  place_category            text        NOT NULL DEFAULT 'accommodation',
  license_type              text        NOT NULL,
  license_number            text        NOT NULL,
  license_number_normalized text        NOT NULL,
  holder_name               text        NOT NULL,
  verification_status       text        NOT NULL DEFAULT 'unverified',
  submitted_by_admin_id     uuid        NOT NULL REFERENCES identity.admin_user (id),
  verified_by_admin_id      uuid        REFERENCES identity.admin_user (id),
  query_performed_at        timestamptz,
  title_match               text,
  evidence_media_id         uuid        REFERENCES media.media (id),
  verified_at               timestamptz,
  next_due_at               timestamptz,
  expires_at                timestamptz,
  invalid_reason            text,
  superseded_at             timestamptz,
  superseded_by_id          uuid        REFERENCES catalog.license (id),
  notes                     text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  version                   integer     NOT NULL DEFAULT 1,
  CONSTRAINT license_pk PRIMARY KEY (id),
  CONSTRAINT license_place_fk FOREIGN KEY (place_id, place_category) REFERENCES catalog.place (id, category),
  CONSTRAINT license_place_category_ck CHECK (place_category = 'accommodation'),
  CONSTRAINT license_type_ck CHECK (license_type IN ('tourism_operation', 'simple_accommodation', 'rental_residence_permit', 'other')),
  CONSTRAINT license_number_ck CHECK (char_length(license_number) BETWEEN 1 AND 60),
  CONSTRAINT license_number_normalized_ck CHECK (license_number_normalized ~ '^[A-Z0-9-]{1,60}$'),
  CONSTRAINT license_holder_ck CHECK (char_length(holder_name) BETWEEN 1 AND 200),
  CONSTRAINT license_status_ck CHECK (verification_status IN ('unverified', 'verified', 'expired', 'invalid')),
  CONSTRAINT license_title_match_ck CHECK (title_match IS NULL OR title_match IN ('exact', 'partial', 'mismatch')),
  -- Dört göz: belgeyi giren doğrulayamaz (BUS-01, ADM-02 AC3).
  CONSTRAINT license_four_eyes_ck CHECK (verified_by_admin_id IS NULL OR verified_by_admin_id <> submitted_by_admin_id),
  CONSTRAINT license_verified_fields_ck CHECK (verification_status <> 'verified' OR (
    verified_at IS NOT NULL AND verified_by_admin_id IS NOT NULL AND evidence_media_id IS NOT NULL
    AND query_performed_at IS NOT NULL AND next_due_at IS NOT NULL AND expires_at IS NOT NULL
    AND title_match IN ('exact', 'partial'))),
  CONSTRAINT license_invalid_ck CHECK (
    (invalid_reason IS NULL OR char_length(invalid_reason) <= 500)
    AND (verification_status <> 'invalid' OR invalid_reason IS NOT NULL)),
  CONSTRAINT license_superseded_ck CHECK (superseded_by_id IS NULL OR superseded_at IS NOT NULL),
  CONSTRAINT license_notes_ck CHECK (notes IS NULL OR char_length(notes) <= 1000),
  CONSTRAINT license_version_ck CHECK (version >= 1)
);
CREATE UNIQUE INDEX license_current_uq ON catalog.license (place_id) WHERE superseded_at IS NULL;
CREATE UNIQUE INDEX license_number_uq ON catalog.license (license_type, license_number_normalized)
  WHERE superseded_at IS NULL AND verification_status IN ('unverified', 'verified');
CREATE INDEX license_expiry_idx ON catalog.license (expires_at) WHERE verification_status = 'verified' AND superseded_at IS NULL;
CREATE INDEX license_due_idx ON catalog.license (next_due_at) WHERE verification_status = 'verified' AND superseded_at IS NULL;
CREATE TRIGGER license_status_guard BEFORE INSERT OR UPDATE OF verification_status ON catalog.license
  FOR EACH ROW EXECUTE FUNCTION platform.enforce_transition('license', 'verification_status', 'unverified');

-- 150. gün görevi, 180. gün sert sınır (Ek A.6). Üretilmiş sütun olamaz: timestamptz + interval IMMUTABLE değil.
CREATE FUNCTION catalog.trg_license_deadlines() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.verified_at IS NULL THEN
    NEW.next_due_at := NULL;
    NEW.expires_at := NULL;
  ELSE
    NEW.next_due_at := NEW.verified_at + interval '150 days';
    NEW.expires_at := NEW.verified_at + interval '180 days';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER license_deadlines BEFORE INSERT OR UPDATE OF verified_at, next_due_at, expires_at ON catalog.license
  FOR EACH ROW EXECUTE FUNCTION catalog.trg_license_deadlines();

-- Katman 1 (41 §4.1): yayımlanmış konaklamanın güncel, doğrulanmış ve süresi geçmemiş belgesi olmalı.
-- Ertelenmiş: aynı transaction'da belgeyi doğrulayıp tesisi yayınlamaya izin verir. Denetim tetikleyicinin
-- içindedir (ayrı fonksiyon çağrısı, yazan role ayrıca EXECUTE yetkisi gerektirirdi).
CREATE FUNCTION catalog.trg_place_publishable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_ids uuid[];
  v_id  uuid;
BEGIN
  IF TG_TABLE_NAME = 'place' THEN
    v_ids := ARRAY[NEW.id];
  ELSIF TG_OP = 'DELETE' THEN
    v_ids := ARRAY[OLD.place_id];
  ELSIF TG_OP = 'UPDATE' AND OLD.place_id <> NEW.place_id THEN
    v_ids := ARRAY[NEW.place_id, OLD.place_id];
  ELSE
    v_ids := ARRAY[NEW.place_id];
  END IF;
  FOREACH v_id IN ARRAY v_ids LOOP
    IF EXISTS (SELECT 1 FROM catalog.place p WHERE p.id = v_id AND p.status = 'published' AND p.category = 'accommodation')
       AND NOT EXISTS (
         SELECT 1 FROM catalog.license l
          WHERE l.place_id = v_id
            AND l.superseded_at IS NULL
            AND l.verification_status = 'verified'
            AND l.expires_at > now()) THEN
      RAISE EXCEPTION 'place % cannot be published without a valid verified license', v_id
        USING ERRCODE = '23514', CONSTRAINT = 'place_publishable_license_ck';
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER place_publishable
  AFTER INSERT OR UPDATE OF status, category ON catalog.place
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION catalog.trg_place_publishable();
CREATE CONSTRAINT TRIGGER license_keeps_place_publishable
  AFTER INSERT OR UPDATE OR DELETE ON catalog.license
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION catalog.trg_place_publishable();

-- Ünite (yalnız konaklamada).
CREATE TABLE catalog.unit (
  id                uuid        NOT NULL DEFAULT uuidv7(),
  place_id          uuid        NOT NULL,
  place_category    text        NOT NULL DEFAULT 'accommodation',
  name              text        NOT NULL,
  unit_type         text        NOT NULL,
  capacity_adults   smallint    NOT NULL,
  capacity_children smallint    NOT NULL DEFAULT 0,
  count             smallint    NOT NULL DEFAULT 1,
  status            text        NOT NULL DEFAULT 'active',
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  version           integer     NOT NULL DEFAULT 1,
  CONSTRAINT unit_pk PRIMARY KEY (id),
  CONSTRAINT unit_place_id_uq UNIQUE (place_id, id),
  CONSTRAINT unit_place_fk FOREIGN KEY (place_id, place_category) REFERENCES catalog.place (id, category) ON DELETE CASCADE,
  CONSTRAINT unit_place_category_ck CHECK (place_category = 'accommodation'),
  CONSTRAINT unit_name_ck CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT unit_type_ck CHECK (unit_type IN ('bungalow', 'tent_pitch', 'caravan_pitch', 'glamping_tent', 'room', 'tiny_house', 'villa', 'other')),
  CONSTRAINT unit_capacity_ck CHECK (capacity_adults BETWEEN 1 AND 20 AND capacity_children BETWEEN 0 AND 10),
  CONSTRAINT unit_count_ck CHECK (count BETWEEN 1 AND 500),
  CONSTRAINT unit_status_ck CHECK (status IN ('active', 'archived')),
  CONSTRAINT unit_version_ck CHECK (version >= 1)
);
CREATE INDEX unit_place_active_idx ON catalog.unit (place_id) WHERE status = 'active';

-- Deneyim (yalnız aktivite işletmesinde). Affiliate ürünleri buraya girmez (İL-11).
CREATE TABLE catalog.experience (
  id                 uuid        NOT NULL DEFAULT uuidv7(),
  place_id           uuid        NOT NULL,
  place_category     text        NOT NULL DEFAULT 'activity',
  name               text        NOT NULL,
  description        text,
  duration_min       smallint,
  min_age            smallint,
  permit_info        text,
  permit_verified_at timestamptz,
  status             text        NOT NULL DEFAULT 'active',
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  version            integer     NOT NULL DEFAULT 1,
  CONSTRAINT experience_pk PRIMARY KEY (id),
  CONSTRAINT experience_place_id_uq UNIQUE (place_id, id),
  CONSTRAINT experience_place_fk FOREIGN KEY (place_id, place_category) REFERENCES catalog.place (id, category) ON DELETE CASCADE,
  CONSTRAINT experience_place_category_ck CHECK (place_category = 'activity'),
  CONSTRAINT experience_name_ck CHECK (char_length(name) BETWEEN 2 AND 120),
  CONSTRAINT experience_description_ck CHECK (description IS NULL OR char_length(description) <= 2000),
  CONSTRAINT experience_duration_ck CHECK (duration_min IS NULL OR duration_min BETWEEN 15 AND 1440),
  CONSTRAINT experience_min_age_ck CHECK (min_age IS NULL OR min_age BETWEEN 0 AND 99),
  CONSTRAINT experience_permit_ck CHECK (permit_info IS NULL OR char_length(permit_info) <= 300),
  CONSTRAINT experience_status_ck CHECK (status IN ('active', 'archived')),
  CONSTRAINT experience_version_ck CHECK (version >= 1)
);
CREATE INDEX experience_place_active_idx ON catalog.experience (place_id) WHERE status = 'active';

-- Etiket bağları. Satır yoksa bilinmiyor; `false` yok demektir (RAD-04 AC2).
CREATE TABLE catalog.place_tag (
  place_id             uuid        NOT NULL REFERENCES catalog.place (id) ON DELETE CASCADE,
  tag_code             text        NOT NULL REFERENCES catalog.tag (code),
  value                boolean     NOT NULL,
  source               text        NOT NULL,
  observed_at          timestamptz NOT NULL,
  observed_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  CONSTRAINT place_tag_pk PRIMARY KEY (place_id, tag_code),
  CONSTRAINT place_tag_source_ck CHECK (source IN ('phone', 'website', 'onsite', 'owner_written'))
);
CREATE INDEX place_tag_lookup_idx ON catalog.place_tag (tag_code, value, place_id);

CREATE TABLE catalog.unit_tag (
  unit_id              uuid        NOT NULL REFERENCES catalog.unit (id) ON DELETE CASCADE,
  tag_code             text        NOT NULL REFERENCES catalog.tag (code),
  value                boolean     NOT NULL,
  source               text        NOT NULL,
  observed_at          timestamptz NOT NULL,
  observed_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  CONSTRAINT unit_tag_pk PRIMARY KEY (unit_id, tag_code),
  CONSTRAINT unit_tag_source_ck CHECK (source IN ('phone', 'website', 'onsite', 'owner_written'))
);

CREATE TABLE catalog.experience_tag (
  experience_id        uuid        NOT NULL REFERENCES catalog.experience (id) ON DELETE CASCADE,
  tag_code             text        NOT NULL REFERENCES catalog.tag (code),
  value                boolean     NOT NULL,
  source               text        NOT NULL,
  observed_at          timestamptz NOT NULL,
  observed_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  CONSTRAINT experience_tag_pk PRIMARY KEY (experience_id, tag_code),
  CONSTRAINT experience_tag_source_ck CHECK (source IN ('phone', 'website', 'onsite', 'owner_written'))
);

-- Fiyat gözlemi (PLC-02). Konu üç ayrı sütundur ki FK kurulabilsin; kök tesis bileşik FK ile tutarlı tutulur.
CREATE TABLE catalog.price_observation (
  id                   uuid        NOT NULL DEFAULT uuidv7(),
  subject_type         text        NOT NULL,
  unit_id              uuid,
  experience_id        uuid,
  place_id             uuid        REFERENCES catalog.place (id) ON DELETE CASCADE,
  root_place_id        uuid        NOT NULL REFERENCES catalog.place (id) ON DELETE CASCADE,
  amount_kurus         bigint      NOT NULL,
  basis                text        NOT NULL,
  day_type             text        NOT NULL DEFAULT 'any',
  valid_from           date        NOT NULL,
  valid_to             date        NOT NULL,
  valid_during         daterange   GENERATED ALWAYS AS (daterange(valid_from, valid_to, '[]')) STORED,
  min_nights           smallint,
  observed_at          timestamptz NOT NULL,
  source               text        NOT NULL,
  source_ref           text,
  observed_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  superseded_at        timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT price_observation_pk PRIMARY KEY (id),
  -- MATCH SIMPLE: konu ünite değilse (unit_id NULL) FK denetlenmez.
  CONSTRAINT price_observation_unit_fk FOREIGN KEY (root_place_id, unit_id) REFERENCES catalog.unit (place_id, id) ON DELETE CASCADE,
  CONSTRAINT price_observation_experience_fk FOREIGN KEY (root_place_id, experience_id)
    REFERENCES catalog.experience (place_id, id) ON DELETE CASCADE,
  CONSTRAINT price_observation_subject_ck CHECK (
    num_nonnulls(unit_id, experience_id, place_id) = 1
    AND ((subject_type = 'unit') = (unit_id IS NOT NULL))
    AND ((subject_type = 'experience') = (experience_id IS NOT NULL))
    AND ((subject_type = 'place') = (place_id IS NOT NULL))
    AND (place_id IS NULL OR place_id = root_place_id)),
  CONSTRAINT price_observation_amount_ck CHECK (amount_kurus BETWEEN 1 AND 10000000000),
  CONSTRAINT price_observation_basis_ck CHECK (basis IN ('per_unit_night', 'per_person', 'per_person_night', 'per_group')),
  -- Gece bazı yalnız üniteye uygulanır.
  CONSTRAINT price_observation_unit_basis_ck CHECK (basis <> 'per_unit_night' OR subject_type = 'unit'),
  CONSTRAINT price_observation_day_type_ck CHECK (day_type IN ('weekday', 'weekend', 'holiday', 'any')),
  CONSTRAINT price_observation_validity_ck CHECK (valid_to >= valid_from AND valid_to <= valid_from + 730),
  CONSTRAINT price_observation_min_nights_ck CHECK (min_nights IS NULL OR min_nights BETWEEN 1 AND 14),
  CONSTRAINT price_observation_source_ck CHECK (source IN ('phone', 'website', 'onsite', 'partner')),
  CONSTRAINT price_observation_source_ref_ck CHECK (source_ref IS NULL OR char_length(source_ref) <= 500),
  CONSTRAINT price_observation_observed_ck CHECK (observed_at <= created_at + interval '1 day')
);
CREATE INDEX price_observation_unit_idx ON catalog.price_observation (unit_id, observed_at DESC) WHERE superseded_at IS NULL;
CREATE INDEX price_observation_experience_idx ON catalog.price_observation (experience_id, observed_at DESC) WHERE superseded_at IS NULL;
CREATE INDEX price_observation_root_idx ON catalog.price_observation (root_place_id, observed_at);

-- Sezon/açıklık (Ek A.6: 90 gün).
CREATE TABLE catalog.season (
  id                   uuid        NOT NULL DEFAULT uuidv7(),
  subject_type         text        NOT NULL,
  unit_id              uuid,
  experience_id        uuid,
  place_id             uuid        REFERENCES catalog.place (id) ON DELETE CASCADE,
  root_place_id        uuid        NOT NULL REFERENCES catalog.place (id) ON DELETE CASCADE,
  starts_on            date        NOT NULL,
  ends_on              date        NOT NULL,
  recurring_yearly     boolean     NOT NULL DEFAULT false,
  state                text        NOT NULL,
  observed_at          timestamptz NOT NULL,
  source               text        NOT NULL,
  observed_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  note                 text,
  superseded_at        timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT season_pk PRIMARY KEY (id),
  CONSTRAINT season_unit_fk FOREIGN KEY (root_place_id, unit_id) REFERENCES catalog.unit (place_id, id) ON DELETE CASCADE,
  CONSTRAINT season_experience_fk FOREIGN KEY (root_place_id, experience_id) REFERENCES catalog.experience (place_id, id) ON DELETE CASCADE,
  CONSTRAINT season_subject_ck CHECK (
    num_nonnulls(unit_id, experience_id, place_id) = 1
    AND ((subject_type = 'unit') = (unit_id IS NOT NULL))
    AND ((subject_type = 'experience') = (experience_id IS NOT NULL))
    AND ((subject_type = 'place') = (place_id IS NOT NULL))
    AND (place_id IS NULL OR place_id = root_place_id)),
  -- Yıllık tekrarda yıl yok sayılır; Aralık–Şubat gibi yıl aşımı desteklenir.
  CONSTRAINT season_dates_ck CHECK (recurring_yearly OR ends_on >= starts_on),
  CONSTRAINT season_state_ck CHECK (state IN ('open', 'closed')),
  CONSTRAINT season_source_ck CHECK (source IN ('phone', 'website', 'onsite', 'partner')),
  CONSTRAINT season_note_ck CHECK (note IS NULL OR char_length(note) <= 300)
);
CREATE INDEX season_root_idx ON catalog.season (root_place_id) WHERE superseded_at IS NULL;

-- İletişim kanalı (PLC-03). Değer türe göre normalize biçimde.
CREATE TABLE catalog.contact_channel (
  id            uuid        NOT NULL DEFAULT uuidv7(),
  place_id      uuid        NOT NULL REFERENCES catalog.place (id) ON DELETE CASCADE,
  type          text        NOT NULL,
  value         text        NOT NULL,
  is_primary    boolean     NOT NULL DEFAULT false,
  display_order smallint    NOT NULL DEFAULT 0,
  verified_at   timestamptz,
  status        text        NOT NULL DEFAULT 'active',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  version       integer     NOT NULL DEFAULT 1,
  CONSTRAINT contact_channel_pk PRIMARY KEY (id),
  CONSTRAINT contact_channel_value_uq UNIQUE (place_id, type, value),
  CONSTRAINT contact_channel_type_ck CHECK (type IN ('whatsapp', 'phone', 'website', 'instagram', 'email')),
  CONSTRAINT contact_channel_value_ck CHECK (
    char_length(value) <= 300 AND CASE type
      WHEN 'phone' THEN value ~ '^\+[1-9][0-9]{7,14}$'
      WHEN 'whatsapp' THEN value ~ '^\+[1-9][0-9]{7,14}$'
      WHEN 'website' THEN value ~ '^https://[A-Za-z0-9.-]+(/[^\s]*)?$'
      WHEN 'instagram' THEN value ~ '^[A-Za-z0-9._]{1,30}$'
      WHEN 'email' THEN value ~ '^[^@\s]{1,64}@[A-Za-z0-9.-]{1,253}$'
      ELSE false
    END),
  CONSTRAINT contact_channel_status_ck CHECK (status IN ('active', 'retired')),
  CONSTRAINT contact_channel_version_ck CHECK (version >= 1)
);
CREATE UNIQUE INDEX contact_channel_primary_uq ON catalog.contact_channel (place_id, type) WHERE is_primary;

-- Tesis fotoğrafı bağı. `alt_text` ve `credit` API sözleşmesindeki MediaPublic alanları için (41'e ek; §19 notu).
CREATE TABLE catalog.place_media (
  place_id          uuid        NOT NULL REFERENCES catalog.place (id) ON DELETE CASCADE,
  media_id          uuid        NOT NULL REFERENCES media.media (id),
  sort_order        smallint    NOT NULL,
  is_cover          boolean     NOT NULL DEFAULT false,
  alt_text          text        NOT NULL,
  credit            text,
  added_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT place_media_pk PRIMARY KEY (place_id, media_id),
  CONSTRAINT place_media_alt_ck CHECK (char_length(alt_text) BETWEEN 1 AND 200),
  CONSTRAINT place_media_credit_ck CHECK (credit IS NULL OR char_length(credit) <= 120)
);
CREATE UNIQUE INDEX place_media_cover_uq ON catalog.place_media (place_id) WHERE is_cover;

-- Yeniden doğrulama görevleri (ADM-04; Ek A.6).
CREATE TABLE catalog.freshness_task (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  place_id              uuid        NOT NULL REFERENCES catalog.place (id) ON DELETE CASCADE,
  field                 text        NOT NULL,
  subject_id            uuid,
  due_at                timestamptz NOT NULL,
  hard_deadline_at      timestamptz,
  status                text        NOT NULL DEFAULT 'open',
  completed_at          timestamptz,
  completed_by_admin_id uuid        REFERENCES identity.admin_user (id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT freshness_task_pk PRIMARY KEY (id),
  CONSTRAINT freshness_task_field_ck CHECK (field IN ('license', 'price', 'season', 'pet_policy', 'contact', 'photo')),
  CONSTRAINT freshness_task_status_ck CHECK (status IN ('open', 'done', 'cancelled')),
  CONSTRAINT freshness_task_deadline_ck CHECK (hard_deadline_at IS NULL OR field = 'license'),
  CONSTRAINT freshness_task_done_ck CHECK ((status = 'done') = (completed_at IS NOT NULL))
);
-- Açık görev tekrar açılmaz.
CREATE UNIQUE INDEX freshness_task_open_uq ON catalog.freshness_task (place_id, field, subject_id) NULLS NOT DISTINCT
  WHERE status = 'open';
CREATE INDEX freshness_task_due_idx ON catalog.freshness_task (status, due_at) WHERE status = 'open';

-- Katman 2 (41 §4.1, ADR-021): yayın görünümleri. app_api temel tabloları göremez; yalnız bunları okur.
-- Görünümler sahibin (migrator) yetkisiyle çalışır. Belge sahibi adı, kanıt ve admin kimlikleri dışarıda kalır (API-02).
CREATE VIEW catalog.v_published_region WITH (security_barrier = true) AS
SELECT r.id, r.slug, r.name,
       ext.ST_Y(r.centroid::ext.geometry) AS lat,
       ext.ST_X(r.centroid::ext.geometry) AS lon
FROM catalog.region r
WHERE r.status = 'active';

CREATE VIEW catalog.v_published_place WITH (security_barrier = true) AS
SELECT p.id, p.region_id, p.category, p.subtype, p.name, p.slug, p.description,
       ext.ST_Y(p.location::ext.geometry) AS lat,
       ext.ST_X(p.location::ext.geometry) AS lon,
       d.district_name, d.province_name,
       p.pet_allowed, p.pet_max_count, p.pet_max_weight_kg, p.pet_fee_kurus, p.pet_fee_basis, p.pet_notes,
       p.pet_policy_observed_at, p.capacity_total, p.water_body, p.distance_to_water_m, p.published_at, p.version,
       l.license_type, l.license_number, l.verified_at AS license_verified_at
FROM catalog.place p
JOIN catalog.region r ON r.id = p.region_id AND r.status = 'active'
JOIN geo.district d ON d.id = p.district_id
LEFT JOIN catalog.license l ON l.place_id = p.id AND l.superseded_at IS NULL
WHERE p.status = 'published'
  AND (p.category <> 'accommodation' OR (l.verification_status = 'verified' AND l.expires_at > now()));

CREATE VIEW catalog.v_published_unit WITH (security_barrier = true) AS
SELECT u.id, u.place_id, u.name, u.unit_type, u.capacity_adults, u.capacity_children, u.count
FROM catalog.unit u
WHERE u.status = 'active' AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = u.place_id);

CREATE VIEW catalog.v_published_experience WITH (security_barrier = true) AS
SELECT e.id, e.place_id, e.name, e.duration_min, e.min_age
FROM catalog.experience e
WHERE e.status = 'active' AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = e.place_id);

-- Yalnız `true` değerler: kartta "var" olan özellikler. Geri çekilmiş etiket gösterilmez.
CREATE VIEW catalog.v_published_place_tag WITH (security_barrier = true) AS
SELECT pt.place_id, pt.tag_code, t.sort_order
FROM catalog.place_tag pt
JOIN catalog.v_published_tag t ON t.code = pt.tag_code
WHERE pt.value AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = pt.place_id);

CREATE VIEW catalog.v_published_unit_tag WITH (security_barrier = true) AS
SELECT ut.unit_id, ut.tag_code, t.sort_order
FROM catalog.unit_tag ut
JOIN catalog.v_published_tag t ON t.code = ut.tag_code
WHERE ut.value AND EXISTS (SELECT 1 FROM catalog.v_published_unit u WHERE u.id = ut.unit_id);

CREATE VIEW catalog.v_published_experience_tag WITH (security_barrier = true) AS
SELECT et.experience_id, et.tag_code, t.sort_order
FROM catalog.experience_tag et
JOIN catalog.v_published_tag t ON t.code = et.tag_code
WHERE et.value AND EXISTS (SELECT 1 FROM catalog.v_published_experience e WHERE e.id = et.experience_id);

CREATE VIEW catalog.v_published_contact WITH (security_barrier = true) AS
SELECT c.id, c.place_id, c.type, c.value, c.is_primary, c.display_order, c.verified_at
FROM catalog.contact_channel c
WHERE c.status = 'active' AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = c.place_id);

-- Yalnız temiz, genel önekli, silinmemiş ve hak kaydı olan fotoğraf (PLC-01 AC3, FIL-01).
CREATE VIEW catalog.v_published_media WITH (security_barrier = true) AS
SELECT pm.place_id, m.id AS media_id, m.final_key, m.width, m.height, pm.alt_text, pm.credit, pm.sort_order, pm.is_cover
FROM catalog.place_media pm
JOIN media.media m ON m.id = pm.media_id
WHERE m.kind = 'place_photo' AND m.state = 'clean' AND m.final_prefix = 'public' AND m.deleted_at IS NULL
  AND m.width IS NOT NULL AND m.height IS NOT NULL
  AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = pm.place_id);

CREATE VIEW catalog.v_published_season WITH (security_barrier = true) AS
SELECT s.id, s.root_place_id AS place_id, s.subject_type, s.unit_id, s.experience_id,
       s.starts_on, s.ends_on, s.recurring_yearly, s.state, s.observed_at
FROM catalog.season s
WHERE s.superseded_at IS NULL AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = s.root_place_id);

-- Güncel fiyat gözlemleri (PLC-02). Yaş sorgu anında hesaplanır. 90 günü aşan satır döner ("Fiyatı tesisten
-- sorun" gösterilebilsin) ama tutarı NULL'dır: eski tutar api rolüne hiç ulaşmaz, uygulama hatası sızdıramaz.
-- Geçerliliği bitmiş (valid_to < bugün, İstanbul) gözlem güncel değildir.
CREATE VIEW catalog.v_current_price WITH (security_barrier = true) AS
SELECT po.id, po.root_place_id AS place_id, po.subject_type, po.unit_id, po.experience_id,
       CASE WHEN (now() - po.observed_at) < interval '90 days' THEN po.amount_kurus END AS amount_kurus,
       po.basis, po.day_type, po.valid_from, po.valid_to, po.min_nights, po.observed_at, po.source,
       floor(extract(epoch FROM now() - po.observed_at) / 86400)::integer AS age_days,
       (now() - po.observed_at) < interval '90 days' AS display_allowed
FROM catalog.price_observation po
WHERE po.superseded_at IS NULL
  AND po.valid_to >= (now() AT TIME ZONE 'Europe/Istanbul')::date
  AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = po.root_place_id);

-- Üretim koruması (41 §18.4): sentetik fikstür varsa api ve worker staging/prod'da başlamaz.
CREATE FUNCTION catalog.synthetic_place_count() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*) FROM catalog.place WHERE is_synthetic
$$;
REVOKE ALL ON FUNCTION catalog.synthetic_place_count() FROM PUBLIC;

-- migrate:down
DROP FUNCTION catalog.synthetic_place_count();
DROP VIEW catalog.v_current_price;
DROP VIEW catalog.v_published_season;
DROP VIEW catalog.v_published_media;
DROP VIEW catalog.v_published_contact;
DROP VIEW catalog.v_published_experience_tag;
DROP VIEW catalog.v_published_unit_tag;
DROP VIEW catalog.v_published_place_tag;
DROP VIEW catalog.v_published_experience;
DROP VIEW catalog.v_published_unit;
DROP VIEW catalog.v_published_place;
DROP VIEW catalog.v_published_region;
DROP TABLE catalog.freshness_task;
DROP TABLE catalog.place_media;
DROP TABLE catalog.contact_channel;
DROP TABLE catalog.season;
DROP TABLE catalog.price_observation;
DROP TABLE catalog.experience_tag;
DROP TABLE catalog.unit_tag;
DROP TABLE catalog.place_tag;
DROP TABLE catalog.experience;
DROP TABLE catalog.unit;
DROP TABLE catalog.license;
DROP FUNCTION catalog.trg_license_deadlines();
DROP TABLE catalog.place;
DROP FUNCTION catalog.trg_place_publishable();
DROP FUNCTION catalog.trg_place_in_region();
DROP TABLE catalog.subtype;
DROP TABLE catalog.region;
DROP TABLE geo.district;
DROP SCHEMA geo;
DROP TABLE media.media;
DROP SCHEMA media;
ALTER TABLE catalog.tag_vocabulary_version DROP CONSTRAINT tag_vocabulary_version_publisher_fk;
-- admin_user satır silmeyi reddeder; tabloyu düşürmek (DROP) tetikleyiciyi çalıştırmaz.
DROP TABLE identity.admin_user;
DROP FUNCTION identity.reject_admin_delete();
DROP FUNCTION platform.enforce_transition();
DROP TABLE platform.state_transition_rule;
