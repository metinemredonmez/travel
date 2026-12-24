-- migrate:up
-- Katalog veri girişi, belge doğrulama, dört göz ve medya (ADM-01, ADM-02, ADM-03; 24.12.2026). 43-api §10, 41 §3.2,
-- §3.11, §4.2. Kontroller: BUS-01, BUS-02, AZ-01, AZ-04, AZ-05, FIL-01, FIL-04, LOG-01, DAT-04.
--
-- 1. Taslak ve yayın ayrı durur. Panel yalnız `catalog.place_draft` belgesini değiştirir; yayın tablolarına (`place`,
--    `unit`, `season` …) `app_admin` yazamaz. Yayına geçiş, onaylanan revizyonun donmuş içeriğini uygulayan
--    migrator sahipli fonksiyonladır. Böylece yayındaki tesisin taslağı değişse de onaysız hiçbir şey yayına çıkmaz.
-- 2. Dört göz veritabanında: revizyona karar veren, gönderen ya da gönderilen taslağı değiştirenlerden biri olamaz;
--    belgeyi doğrulayan, belge bilgisini giren olamaz. Fonksiyon aktörü istemcinin söylediği kimlikten değil, admin
--    oturumundan çözer (0062 ile aynı kural). Denetim kaydı fonksiyonun içinde, aynı transaction'da.
-- 3. Onay gönderim anındaki sürümü onaylar: taslak değiştiyse revizyon `stale` olur ve uygulanmaz (ADM-02 AC4).
-- 4. Belge bilgisi taslakta (`place_draft.license`); `catalog.license` satırını yalnız doğrulama yazar. Yayındaki tesis,
--    yeni belge doğrulanana kadar doğrulanmış önceki belgeyle kalır.
-- 5. Medya yüklemesi `uploaded_at` boşken "yükleme bekliyor"dur; durum makinesi (pending → clean | rejected) aynıdır.
-- 6. Idempotency deposu admin için de açılır; satır düzeyi güvenlik admin ve istemci anahtarlarını ayırır (G-29).
--
-- Hata dili: ERRCODE 42501 (yetki: `not-admin`, `four-eyes-violation`, `not-submitter`), 55000 (durum:
-- `version-conflict`, `invalid-state:<neden>`), P0002 (bulunamadı), 22023 (`precondition:<kod>`; API'de 422).

-- ---- 1. Yayın tablolarına ekler ----

-- Alan kaynağı ve tarihi (ADM-01 AC2): JSON Pointer → {source, observedAt, note}. Kapora ve iptal şartı: G-12 alanı.
ALTER TABLE catalog.place
  ADD COLUMN field_sources          jsonb    NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN deposit_percent        smallint,
  ADD COLUMN deposit_due_days       smallint,
  ADD COLUMN free_cancellation_days smallint;
ALTER TABLE catalog.place
  ADD CONSTRAINT place_field_sources_ck CHECK (jsonb_typeof(field_sources) = 'object'),
  ADD CONSTRAINT place_booking_policy_ck CHECK (
    (deposit_percent IS NULL OR deposit_percent BETWEEN 0 AND 100)
    AND (deposit_due_days IS NULL OR deposit_due_days BETWEEN 0 AND 365)
    AND (free_cancellation_days IS NULL OR free_cancellation_days BETWEEN 0 AND 365));

-- Ünite ve deneyim bilgisinin kaynağı. `draft`: taslaktaki öğeye fiyat gözlemi bağlanabilsin diye açılan, hiçbir
-- görünümde olmayan satır; yayında `active` olur.
ALTER TABLE catalog.unit ADD COLUMN source jsonb;
ALTER TABLE catalog.unit DROP CONSTRAINT unit_status_ck;
ALTER TABLE catalog.unit ADD CONSTRAINT unit_status_ck CHECK (status IN ('draft', 'active', 'archived'));
ALTER TABLE catalog.experience ADD COLUMN source jsonb;
ALTER TABLE catalog.experience DROP CONSTRAINT experience_status_ck;
ALTER TABLE catalog.experience ADD CONSTRAINT experience_status_ck CHECK (status IN ('draft', 'active', 'archived'));

ALTER TABLE catalog.season
  ADD COLUMN version    integer     NOT NULL DEFAULT 1,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE catalog.season ADD CONSTRAINT season_version_ck CHECK (version >= 1);

-- Kaldırılıp yeniden eklenen kanal yeni kimlik alır: tekillik yalnız etkin kanallar arasında.
ALTER TABLE catalog.contact_channel DROP CONSTRAINT contact_channel_value_uq;
CREATE UNIQUE INDEX contact_channel_value_uq ON catalog.contact_channel (place_id, type, value) WHERE status = 'active';

-- Yanlış açılan taslak arşivlenebilir (listeden çıkar).
INSERT INTO platform.state_transition_rule (entity, from_state, to_state) VALUES ('place', 'draft', 'archived');

-- Fiyat görünümü: yalnız etkin ünite ve deneyimin fiyatı. Taslak ya da arşivdeki öğenin fiyatı istemciye ulaşmaz.
CREATE OR REPLACE VIEW catalog.v_current_price WITH (security_barrier = true) AS
SELECT po.id, po.root_place_id AS place_id, po.subject_type, po.unit_id, po.experience_id,
       CASE WHEN (now() - po.observed_at) < interval '90 days' THEN po.amount_kurus END AS amount_kurus,
       po.basis, po.day_type, po.valid_from, po.valid_to, po.min_nights, po.observed_at, po.source,
       floor(extract(epoch FROM now() - po.observed_at) / 86400)::integer AS age_days,
       (now() - po.observed_at) < interval '90 days' AS display_allowed
FROM catalog.price_observation po
WHERE po.superseded_at IS NULL
  AND po.valid_to >= (now() AT TIME ZONE 'Europe/Istanbul')::date
  AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = po.root_place_id)
  AND (po.unit_id IS NULL OR EXISTS (SELECT 1 FROM catalog.unit u WHERE u.id = po.unit_id AND u.status = 'active'))
  AND (po.experience_id IS NULL OR EXISTS (SELECT 1 FROM catalog.experience e WHERE e.id = po.experience_id AND e.status = 'active'));

-- ---- 2. Medya: yükleme bileti ----
ALTER TABLE media.media
  ADD COLUMN uploaded_at       timestamptz,
  ADD COLUMN upload_expires_at timestamptz,
  -- Dosyası depodan silinen kayıt (süpürme işi): satır denetim için kalır.
  ADD COLUMN files_removed_at  timestamptz;
CREATE INDEX media_sweep_idx ON media.media (created_at) WHERE files_removed_at IS NULL AND (deleted_at IS NOT NULL OR state <> 'clean');
CREATE INDEX media_place_idx ON media.media (place_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX media_list_idx ON media.media (created_at DESC, id DESC) WHERE deleted_at IS NULL;

-- ---- 3. Taslak ----
CREATE TABLE catalog.place_draft (
  place_id                    uuid        NOT NULL,
  document                    jsonb       NOT NULL,
  -- {licenseType, licenseNumber, normalized, holderName}; yalnız konaklamada.
  license                     jsonb,
  license_version             integer     NOT NULL DEFAULT 1,
  license_entered_by_admin_id uuid,
  -- Son onaydan bu yana taslağı değiştirenler: onaylayan bunlardan biri olamaz (ADM-02 AC3).
  editor_ids                  uuid[]      NOT NULL DEFAULT '{}'::uuid[],
  version                     integer     NOT NULL DEFAULT 1,
  updated_by_admin_id         uuid        NOT NULL,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT place_draft_pk PRIMARY KEY (place_id),
  CONSTRAINT place_draft_place_fk FOREIGN KEY (place_id) REFERENCES catalog.place (id) ON DELETE CASCADE,
  CONSTRAINT place_draft_updated_by_fk FOREIGN KEY (updated_by_admin_id) REFERENCES identity.admin_user (id),
  CONSTRAINT place_draft_license_by_fk FOREIGN KEY (license_entered_by_admin_id) REFERENCES identity.admin_user (id),
  CONSTRAINT place_draft_document_ck CHECK (jsonb_typeof(document) = 'object' AND pg_column_size(document) <= 1048576),
  CONSTRAINT place_draft_license_ck CHECK (
    (license IS NULL) = (license_entered_by_admin_id IS NULL) AND (license IS NULL OR jsonb_typeof(license) = 'object')),
  CONSTRAINT place_draft_version_ck CHECK (version >= 1 AND license_version >= 1)
);
-- Alt öğe kimliğinden tesise (PATCH /units/{unitId} gibi).
CREATE INDEX place_draft_document_idx ON catalog.place_draft USING gin (document jsonb_path_ops);
CREATE INDEX place_draft_updated_idx ON catalog.place_draft (updated_at DESC, place_id DESC);

-- Panelin rolü taslağı değiştirirken: sürüm bir artar, değiştiren kişi düzenleyenler listesine girer ve listeden kimse
-- çıkarılamaz. Listeyi yalnız onay fonksiyonu (sahip rolü) boşaltır. Dört göz kuralı uygulama hatasıyla aşılamaz.
CREATE FUNCTION catalog.trg_place_draft_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user <> 'app_admin' THEN
    RETURN NEW;
  END IF;
  IF NEW.place_id <> OLD.place_id OR NEW.created_at <> OLD.created_at OR NOT NEW.editor_ids @> OLD.editor_ids THEN
    RAISE EXCEPTION 'place draft identity and editors are append-only' USING ERRCODE = '42501';
  END IF;
  IF NEW.document IS DISTINCT FROM OLD.document
     AND (NEW.version <> OLD.version + 1 OR NOT NEW.updated_by_admin_id = ANY (NEW.editor_ids)) THEN
    RAISE EXCEPTION 'place draft change must record its editor and version' USING ERRCODE = '42501';
  END IF;
  IF NEW.license IS DISTINCT FROM OLD.license
     AND (NEW.license_version <> OLD.license_version + 1
          OR NEW.license_entered_by_admin_id IS DISTINCT FROM NEW.updated_by_admin_id) THEN
    RAISE EXCEPTION 'license change must record who entered it' USING ERRCODE = '42501';
  END IF;
  IF NEW.license IS NOT DISTINCT FROM OLD.license
     AND NEW.license_entered_by_admin_id IS DISTINCT FROM OLD.license_entered_by_admin_id THEN
    RAISE EXCEPTION 'license author cannot change without the license' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER place_draft_guard BEFORE UPDATE ON catalog.place_draft
  FOR EACH ROW EXECUTE FUNCTION catalog.trg_place_draft_guard();

-- ---- 4. Revizyon ----
CREATE TABLE catalog.revision (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  place_id              uuid        NOT NULL,
  kind                  text        NOT NULL,
  status                text        NOT NULL DEFAULT 'pending',
  base_version          integer     NOT NULL,
  payload               jsonb       NOT NULL,
  payload_sha256        bytea       NOT NULL,
  -- Gönderim anında yayında olan içerik (fark görünümü); ilk yayında null.
  live_document         jsonb,
  note                  text,
  submitted_by_admin_id uuid        NOT NULL,
  submitted_at          timestamptz NOT NULL DEFAULT now(),
  editor_ids            uuid[]      NOT NULL,
  decided_by_admin_id   uuid,
  decided_at            timestamptz,
  decision_note         text,
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT revision_pk PRIMARY KEY (id),
  CONSTRAINT revision_place_fk FOREIGN KEY (place_id) REFERENCES catalog.place (id) ON DELETE CASCADE,
  CONSTRAINT revision_submitter_fk FOREIGN KEY (submitted_by_admin_id) REFERENCES identity.admin_user (id),
  CONSTRAINT revision_decider_fk FOREIGN KEY (decided_by_admin_id) REFERENCES identity.admin_user (id),
  CONSTRAINT revision_kind_ck CHECK (kind IN ('publish', 'update', 'republish')),
  CONSTRAINT revision_status_ck CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn', 'stale')),
  CONSTRAINT revision_payload_ck CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload_sha256) = 32),
  CONSTRAINT revision_note_ck CHECK (note IS NULL OR char_length(note) <= 500),
  CONSTRAINT revision_decision_note_ck CHECK (decision_note IS NULL OR char_length(decision_note) <= 500),
  -- Dört göz (ADM-02 AC3, BUS-01): onay ve ret, gönderenden ve taslağı değiştirenlerden başka birinindir.
  CONSTRAINT revision_four_eyes_ck CHECK (
    status NOT IN ('approved', 'rejected')
    OR (decided_by_admin_id <> submitted_by_admin_id AND decided_by_admin_id <> ALL (editor_ids))),
  CONSTRAINT revision_withdraw_ck CHECK (status <> 'withdrawn' OR decided_by_admin_id = submitted_by_admin_id),
  CONSTRAINT revision_reject_reason_ck CHECK (status <> 'rejected' OR decision_note IS NOT NULL),
  CONSTRAINT revision_decided_ck CHECK (
    (status = 'pending') = (decided_at IS NULL)
    AND (status NOT IN ('approved', 'rejected', 'withdrawn') OR decided_by_admin_id IS NOT NULL)
    AND (status <> 'pending' OR decided_by_admin_id IS NULL)),
  CONSTRAINT revision_version_ck CHECK (version >= 1 AND base_version >= 1)
);
CREATE UNIQUE INDEX revision_pending_uq ON catalog.revision (place_id) WHERE status = 'pending';
CREATE INDEX revision_list_idx ON catalog.revision (submitted_at DESC, id DESC);
CREATE INDEX revision_place_idx ON catalog.revision (place_id, submitted_at DESC);

-- Karar bir kez verilir; gönderilen içerik ve kişi değişmez. Satır yalnız tesisle birlikte silinir (sentetik veri).
CREATE FUNCTION catalog.trg_revision_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'revision is decided' USING ERRCODE = '55000';
  END IF;
  IF NEW.id <> OLD.id OR NEW.place_id <> OLD.place_id OR NEW.kind <> OLD.kind OR NEW.base_version <> OLD.base_version
     OR NEW.payload IS DISTINCT FROM OLD.payload OR NEW.payload_sha256 <> OLD.payload_sha256
     OR NEW.live_document IS DISTINCT FROM OLD.live_document OR NEW.note IS DISTINCT FROM OLD.note
     OR NEW.submitted_by_admin_id <> OLD.submitted_by_admin_id OR NEW.submitted_at <> OLD.submitted_at
     OR NEW.editor_ids <> OLD.editor_ids THEN
    RAISE EXCEPTION 'revision content is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'revision version must advance by one' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER revision_guard BEFORE UPDATE ON catalog.revision
  FOR EACH ROW EXECUTE FUNCTION catalog.trg_revision_guard();

-- ---- 5. Yayındaki tesisin belgesi (taslakla aynı biçim) ----
CREATE FUNCTION catalog.iso_utc(p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;
REVOKE ALL ON FUNCTION catalog.iso_utc(timestamptz) FROM PUBLIC;

CREATE FUNCTION catalog.place_document(p_place uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ext, pg_temp AS $$
  SELECT jsonb_build_object(
    'name', p.name, 'slug', p.slug, 'subtype', p.subtype, 'districtId', p.district_id,
    'description', p.description, 'addressText', p.address_text,
    'location', jsonb_build_object('lat', ext.ST_Y(p.location::ext.geometry), 'lon', ext.ST_X(p.location::ext.geometry)),
    'tags', (SELECT coalesce(jsonb_agg(t.tag_code ORDER BY t.tag_code), '[]'::jsonb)
               FROM catalog.place_tag t WHERE t.place_id = p.id AND t.value),
    'petPolicy', CASE WHEN num_nonnulls(p.pet_allowed, p.pet_max_count, p.pet_max_weight_kg, p.pet_fee_kurus, p.pet_notes) = 0
      THEN NULL ELSE jsonb_build_object('allowed', p.pet_allowed, 'maxCount', p.pet_max_count, 'maxWeightKg', p.pet_max_weight_kg,
        'feeKurus', p.pet_fee_kurus, 'feeBasis', p.pet_fee_basis, 'notes', p.pet_notes) END,
    'capacityTotal', p.capacity_total,
    'water', CASE WHEN p.water_body IS NULL THEN NULL
      ELSE jsonb_build_object('body', p.water_body, 'distanceM', p.distance_to_water_m) END,
    'bookingPolicy', CASE WHEN num_nonnulls(p.deposit_percent, p.deposit_due_days, p.free_cancellation_days) = 0 THEN NULL
      ELSE jsonb_build_object('depositPercent', p.deposit_percent, 'depositDueDays', p.deposit_due_days,
        'freeCancellationDays', p.free_cancellation_days) END,
    'sources', p.field_sources,
    'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'unitType', u.unit_type,
        'capacityAdults', u.capacity_adults, 'capacityChildren', u.capacity_children, 'count', u.count, 'source', u.source,
        'version', u.version, 'tags', (SELECT coalesce(jsonb_agg(ut.tag_code ORDER BY ut.tag_code), '[]'::jsonb)
          FROM catalog.unit_tag ut WHERE ut.unit_id = u.id AND ut.value)) ORDER BY u.id), '[]'::jsonb)
      FROM catalog.unit u WHERE u.place_id = p.id AND u.status = 'active'),
    'experiences', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'durationMin', e.duration_min,
        'minAge', e.min_age, 'source', e.source, 'version', e.version,
        'tags', (SELECT coalesce(jsonb_agg(et.tag_code ORDER BY et.tag_code), '[]'::jsonb)
          FROM catalog.experience_tag et WHERE et.experience_id = e.id AND et.value)) ORDER BY e.id), '[]'::jsonb)
      FROM catalog.experience e WHERE e.place_id = p.id AND e.status = 'active'),
    'seasons', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'subjectType', s.subject_type,
        'subjectId', coalesce(s.unit_id, s.experience_id, s.place_id), 'from', s.starts_on, 'to', s.ends_on,
        'recurring', s.recurring_yearly, 'state', s.state, 'source', s.source, 'observedAt', catalog.iso_utc(s.observed_at),
        'version', s.version) ORDER BY s.id), '[]'::jsonb)
      FROM catalog.season s WHERE s.root_place_id = p.id AND s.superseded_at IS NULL),
    'contactChannels', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'type', c.type, 'value', c.value,
        'verifiedAt', catalog.iso_utc(c.verified_at), 'version', c.version) ORDER BY c.display_order, c.id), '[]'::jsonb)
      FROM catalog.contact_channel c WHERE c.place_id = p.id AND c.status = 'active'),
    'photos', (SELECT coalesce(jsonb_agg(jsonb_build_object('mediaId', pm.media_id, 'alt', pm.alt_text, 'credit', pm.credit,
        'sortOrder', pm.sort_order) ORDER BY pm.sort_order, pm.media_id), '[]'::jsonb)
      FROM catalog.place_media pm WHERE pm.place_id = p.id))
  FROM catalog.place p WHERE p.id = p_place
$$;
REVOKE ALL ON FUNCTION catalog.place_document(uuid) FROM PUBLIC;

-- Panelin formları ve konum denetimi: `app_admin` uzantı şemasına (ext) erişmez.
CREATE VIEW catalog.v_admin_region WITH (security_barrier = true) AS
SELECT r.id, r.name, r.status, ext.ST_Y(r.centroid::ext.geometry) AS lat, ext.ST_X(r.centroid::ext.geometry) AS lon
FROM catalog.region r;
CREATE FUNCTION catalog.region_covers(p_region uuid, p_lat double precision, p_lon double precision) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ext, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM catalog.region r
                  WHERE r.id = p_region AND ST_Covers(r.boundary, ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::geography))
$$;
REVOKE ALL ON FUNCTION catalog.region_covers(uuid, double precision, double precision) FROM PUBLIC;

-- Taslağı olmayan tesis (0072 öncesi ya da betikle eklenmiş) ilk dokunuşta yayındaki içerikle taslak alır.
CREATE FUNCTION catalog.ensure_place_draft(p_place uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO catalog.place_draft (place_id, document, license, license_entered_by_admin_id, updated_by_admin_id, updated_at)
  SELECT p.id, catalog.place_document(p.id),
         CASE WHEN l.id IS NULL THEN NULL
              ELSE jsonb_build_object('licenseType', l.license_type, 'licenseNumber', l.license_number,
                'normalized', l.license_number_normalized, 'holderName', l.holder_name) END,
         l.submitted_by_admin_id, coalesce(p.updated_by_admin_id, p.created_by_admin_id), p.updated_at
    FROM catalog.place p
    LEFT JOIN catalog.license l ON l.place_id = p.id AND l.superseded_at IS NULL
   WHERE p.id = p_place
  ON CONFLICT (place_id) DO NOTHING
$$;
REVOKE ALL ON FUNCTION catalog.ensure_place_draft(uuid) FROM PUBLIC;
SELECT catalog.ensure_place_draft(id) FROM catalog.place;

-- ---- 6. Aktör ----
-- 0062'deki gibi oturumdan; bu kez verilen rollerden en az biri aranır.
CREATE FUNCTION identity.admin_actor_with_role(p_session_id uuid, p_roles text[]) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_admin uuid;
BEGIN
  SELECT s.admin_user_id INTO v_admin
    FROM identity.admin_session s
    JOIN identity.admin_user u ON u.id = s.admin_user_id
   WHERE s.id = p_session_id AND s.revoked_at IS NULL AND s.idle_expires_at > now() AND s.absolute_expires_at > now()
     AND u.status = 'active'
     AND EXISTS (SELECT 1 FROM identity.admin_role_assignment a
                  WHERE a.admin_user_id = u.id AND a.role = ANY (p_roles) AND a.revoked_at IS NULL);
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'not-admin' USING ERRCODE = '42501';
  END IF;
  RETURN v_admin;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_actor_with_role(uuid, text[]) FROM PUBLIC;

-- ---- 7. Belgeyi yayın tablolarına uygula (yalnız onay ve gönderim denemesi çağırır) ----
-- Konum değiştiyse true döner (sürüş süresi önbelleği silinir).
CREATE FUNCTION catalog.apply_place_document(p_place uuid, p_doc jsonb, p_submitter uuid, p_approver uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ext, pg_temp AS $$
DECLARE
  v_old   catalog.place%ROWTYPE;
  v_loc   geography;
  v_moved boolean;
  v_src   jsonb := p_doc -> 'sources';
  c       record;
  v_url   text;
  v_host  text;
BEGIN
  SELECT * INTO STRICT v_old FROM catalog.place WHERE id = p_place FOR UPDATE;
  v_loc := ST_SetSRID(ST_MakePoint((p_doc #>> '{location,lon}')::float8, (p_doc #>> '{location,lat}')::float8), 4326)::geography;
  v_moved := NOT ST_Equals(v_old.location::geometry, v_loc::geometry);

  UPDATE catalog.place SET
      name = p_doc ->> 'name',
      -- Yayımlanmış adres değişmez (dış bağlantılar); ilk yayında taslaktaki ad esas.
      slug = CASE WHEN v_old.published_at IS NULL THEN p_doc ->> 'slug' ELSE slug END,
      subtype = p_doc ->> 'subtype',
      district_id = (p_doc ->> 'districtId')::uuid,
      description = p_doc ->> 'description',
      address_text = p_doc ->> 'addressText',
      location = v_loc,
      pet_allowed = (p_doc #>> '{petPolicy,allowed}')::boolean,
      pet_max_count = (p_doc #>> '{petPolicy,maxCount}')::smallint,
      pet_max_weight_kg = (p_doc #>> '{petPolicy,maxWeightKg}')::smallint,
      pet_fee_kurus = (p_doc #>> '{petPolicy,feeKurus}')::bigint,
      pet_fee_basis = p_doc #>> '{petPolicy,feeBasis}',
      pet_notes = p_doc #>> '{petPolicy,notes}',
      pet_policy_observed_at = (v_src -> '/petPolicy' ->> 'observedAt')::timestamptz,
      capacity_total = (p_doc ->> 'capacityTotal')::smallint,
      water_body = p_doc #>> '{water,body}',
      distance_to_water_m = (p_doc #>> '{water,distanceM}')::integer,
      deposit_percent = (p_doc #>> '{bookingPolicy,depositPercent}')::smallint,
      deposit_due_days = (p_doc #>> '{bookingPolicy,depositDueDays}')::smallint,
      free_cancellation_days = (p_doc #>> '{bookingPolicy,freeCancellationDays}')::smallint,
      field_sources = v_src,
      updated_by_admin_id = p_submitter, updated_at = now(), version = version + 1
   WHERE id = p_place;

  DELETE FROM catalog.place_tag t WHERE t.place_id = p_place AND t.value AND NOT (p_doc -> 'tags') ? t.tag_code;
  INSERT INTO catalog.place_tag AS t (place_id, tag_code, value, source, observed_at, observed_by_admin_id)
  SELECT p_place, code, true, replace(v_src -> '/tags' ->> 'source', 'owner_document', 'owner_written'),
         (v_src -> '/tags' ->> 'observedAt')::timestamptz, p_submitter
    FROM jsonb_array_elements_text(p_doc -> 'tags') AS code
  ON CONFLICT (place_id, tag_code) DO UPDATE SET value = true, source = EXCLUDED.source,
    observed_at = EXCLUDED.observed_at, observed_by_admin_id = EXCLUDED.observed_by_admin_id;

  -- Üniteler: belgede olmayan arşivlenir (fiyat geçmişi kalır).
  UPDATE catalog.unit u SET status = 'archived', updated_at = now()
   WHERE u.place_id = p_place AND u.status <> 'archived'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'units') x WHERE (x ->> 'id')::uuid = u.id);
  INSERT INTO catalog.unit AS u (id, place_id, name, unit_type, capacity_adults, capacity_children, count, source, status, version)
  SELECT (x ->> 'id')::uuid, p_place, x ->> 'name', x ->> 'unitType', (x ->> 'capacityAdults')::smallint,
         (x ->> 'capacityChildren')::smallint, (x ->> 'count')::smallint, x -> 'source', 'active', (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'units') x
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, unit_type = EXCLUDED.unit_type,
    capacity_adults = EXCLUDED.capacity_adults, capacity_children = EXCLUDED.capacity_children, count = EXCLUDED.count,
    source = EXCLUDED.source, status = 'active', version = EXCLUDED.version, updated_at = now()
    WHERE u.place_id = p_place;
  DELETE FROM catalog.unit_tag t USING jsonb_array_elements(p_doc -> 'units') x
   WHERE t.unit_id = (x ->> 'id')::uuid AND t.value AND NOT (x -> 'tags') ? t.tag_code;
  INSERT INTO catalog.unit_tag AS t (unit_id, tag_code, value, source, observed_at, observed_by_admin_id)
  SELECT (x ->> 'id')::uuid, code, true, replace(x #>> '{source,source}', 'owner_document', 'owner_written'),
         (x #>> '{source,observedAt}')::timestamptz, p_submitter
    FROM jsonb_array_elements(p_doc -> 'units') x, jsonb_array_elements_text(x -> 'tags') AS code
  ON CONFLICT (unit_id, tag_code) DO UPDATE SET value = true, source = EXCLUDED.source,
    observed_at = EXCLUDED.observed_at, observed_by_admin_id = EXCLUDED.observed_by_admin_id;

  -- Deneyimler.
  UPDATE catalog.experience e SET status = 'archived', updated_at = now()
   WHERE e.place_id = p_place AND e.status <> 'archived'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'experiences') x WHERE (x ->> 'id')::uuid = e.id);
  INSERT INTO catalog.experience AS e (id, place_id, name, duration_min, min_age, source, status, version)
  SELECT (x ->> 'id')::uuid, p_place, x ->> 'name', (x ->> 'durationMin')::smallint, (x ->> 'minAge')::smallint,
         x -> 'source', 'active', (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'experiences') x
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, duration_min = EXCLUDED.duration_min, min_age = EXCLUDED.min_age,
    source = EXCLUDED.source, status = 'active', version = EXCLUDED.version, updated_at = now()
    WHERE e.place_id = p_place;
  DELETE FROM catalog.experience_tag t USING jsonb_array_elements(p_doc -> 'experiences') x
   WHERE t.experience_id = (x ->> 'id')::uuid AND t.value AND NOT (x -> 'tags') ? t.tag_code;
  INSERT INTO catalog.experience_tag AS t (experience_id, tag_code, value, source, observed_at, observed_by_admin_id)
  SELECT (x ->> 'id')::uuid, code, true, replace(x #>> '{source,source}', 'owner_document', 'owner_written'),
         (x #>> '{source,observedAt}')::timestamptz, p_submitter
    FROM jsonb_array_elements(p_doc -> 'experiences') x, jsonb_array_elements_text(x -> 'tags') AS code
  ON CONFLICT (experience_id, tag_code) DO UPDATE SET value = true, source = EXCLUDED.source,
    observed_at = EXCLUDED.observed_at, observed_by_admin_id = EXCLUDED.observed_by_admin_id;

  -- Sezon: belgede olmayan geçersiz sayılır.
  UPDATE catalog.season s SET superseded_at = now(), updated_at = now()
   WHERE s.root_place_id = p_place AND s.superseded_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'seasons') x WHERE (x ->> 'id')::uuid = s.id);
  INSERT INTO catalog.season AS s (id, subject_type, unit_id, experience_id, place_id, root_place_id, starts_on, ends_on,
    recurring_yearly, state, observed_at, source, observed_by_admin_id, version)
  SELECT (x ->> 'id')::uuid, x ->> 'subjectType',
         CASE x ->> 'subjectType' WHEN 'unit' THEN (x ->> 'subjectId')::uuid END,
         CASE x ->> 'subjectType' WHEN 'experience' THEN (x ->> 'subjectId')::uuid END,
         CASE x ->> 'subjectType' WHEN 'place' THEN (x ->> 'subjectId')::uuid END,
         p_place, (x ->> 'from')::date, (x ->> 'to')::date, (x ->> 'recurring')::boolean, x ->> 'state',
         (x ->> 'observedAt')::timestamptz, x ->> 'source', p_submitter, (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'seasons') x
  ON CONFLICT (id) DO UPDATE SET starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on,
    recurring_yearly = EXCLUDED.recurring_yearly, state = EXCLUDED.state, observed_at = EXCLUDED.observed_at,
    source = EXCLUDED.source, version = EXCLUDED.version, superseded_at = NULL, updated_at = now()
    WHERE s.root_place_id = p_place;

  -- İletişim: önce hepsi emekli, sonra belgedekiler etkin (iki kanalın değer değiştirmesi çakışmaz). Türün ilk kanalı
  -- birincildir.
  UPDATE catalog.contact_channel SET status = 'retired', is_primary = false, updated_at = now()
   WHERE place_id = p_place AND status = 'active';
  INSERT INTO catalog.contact_channel AS k (id, place_id, type, value, is_primary, display_order, verified_at, status, version)
  SELECT (x ->> 'id')::uuid, p_place, x ->> 'type', x ->> 'value',
         row_number() OVER (PARTITION BY x ->> 'type' ORDER BY ord) = 1, (ord - 1)::smallint,
         (x ->> 'verifiedAt')::timestamptz, 'active', (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'contactChannels') WITH ORDINALITY AS a (x, ord)
  ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value, is_primary = EXCLUDED.is_primary,
    display_order = EXCLUDED.display_order, verified_at = EXCLUDED.verified_at, status = 'active',
    version = EXCLUDED.version, updated_at = now()
    WHERE k.place_id = p_place;

  -- Kanalın yönlendirme bağlantısı (PLC-03 AC3, EXT-01). Alan adı dört gözle onaylanır: revizyonu gönderen ekler,
  -- onaylayan onaylar (farkta görür). Var olan alan adının onayı ve iptali değişmez.
  FOR c IN SELECT (x ->> 'id')::uuid AS id, x ->> 'type' AS type, x ->> 'value' AS value
             FROM jsonb_array_elements(p_doc -> 'contactChannels') x
            WHERE x ->> 'type' IN ('whatsapp', 'instagram', 'website')
  LOOP
    v_url := CASE c.type WHEN 'whatsapp' THEN 'https://wa.me/' || substr(c.value, 2)
                         WHEN 'instagram' THEN 'https://www.instagram.com/' || c.value || '/'
                         ELSE c.value END;
    v_host := regexp_replace(lower(substring(v_url FROM '^https://([^/:?#]+)')), '^www\.', '');
    INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id, approved_by_admin_id)
    VALUES (v_host, 'direct', p_submitter, p_approver) ON CONFLICT (domain) DO NOTHING;
    UPDATE outbound.outbound_link SET url = v_url, allowed_domain = v_host, status = 'active',
        template_kind = CASE c.type WHEN 'whatsapp' THEN 'whatsapp_prefill' ELSE 'static' END,
        updated_at = now(), version = version + 1
      WHERE contact_channel_id = c.id AND (url, allowed_domain, status) IS DISTINCT FROM (v_url, v_host, 'active');
    IF NOT EXISTS (SELECT 1 FROM outbound.outbound_link WHERE contact_channel_id = c.id) THEN
      INSERT INTO outbound.outbound_link (place_id, contact_channel_id, kind, url, allowed_domain, template_kind, created_by_admin_id)
      VALUES (p_place, c.id, 'direct', v_url, v_host,
              CASE c.type WHEN 'whatsapp' THEN 'whatsapp_prefill' ELSE 'static' END, p_submitter);
    END IF;
  END LOOP;

  -- Fotoğraflar: yalnız bu tesisin temiz fotoğrafı. Belgeden çıkan fotoğrafın dosyası silinmek üzere işaretlenir.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'photos') x
              WHERE NOT EXISTS (SELECT 1 FROM media.media m
                                 WHERE m.id = (x ->> 'mediaId')::uuid AND m.place_id = p_place AND m.kind = 'place_photo'
                                   AND m.state = 'clean' AND m.deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'precondition:photo_not_ready' USING ERRCODE = '22023';
  END IF;
  UPDATE media.media m SET deleted_at = now(), updated_at = now(), version = m.version + 1
    FROM catalog.place_media pm
   WHERE pm.place_id = p_place AND pm.media_id = m.id AND m.deleted_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'photos') x WHERE (x ->> 'mediaId')::uuid = m.id);
  DELETE FROM catalog.place_media pm WHERE pm.place_id = p_place
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'photos') x WHERE (x ->> 'mediaId')::uuid = pm.media_id);
  UPDATE catalog.place_media SET is_cover = false WHERE place_id = p_place AND is_cover;
  INSERT INTO catalog.place_media AS pm (place_id, media_id, sort_order, is_cover, alt_text, credit, added_by_admin_id)
  SELECT p_place, (x ->> 'mediaId')::uuid, (x ->> 'sortOrder')::smallint,
         row_number() OVER (ORDER BY (x ->> 'sortOrder')::integer, x ->> 'mediaId') = 1, x ->> 'alt', x ->> 'credit', p_submitter
    FROM jsonb_array_elements(p_doc -> 'photos') x
  ON CONFLICT (place_id, media_id) DO UPDATE SET sort_order = EXCLUDED.sort_order, is_cover = EXCLUDED.is_cover,
    alt_text = EXCLUDED.alt_text, credit = EXCLUDED.credit;
  RETURN v_moved;
END
$$;
REVOKE ALL ON FUNCTION catalog.apply_place_document(uuid, jsonb, uuid, uuid) FROM PUBLIC;

-- ---- 8. Panelin çağırdığı fonksiyonlar ----

-- Yeni taslak: tesis satırı `draft` durumunda, içerik taslakta.
CREATE FUNCTION catalog.admin_create_place(p_session_id uuid, p_region uuid, p_category text, p_doc jsonb,
  p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ext, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor']);
  v_id uuid;
BEGIN
  INSERT INTO catalog.place (region_id, district_id, category, subtype, name, slug, location, created_by_admin_id, updated_by_admin_id)
  VALUES (p_region, (p_doc ->> 'districtId')::uuid, p_category, p_doc ->> 'subtype', p_doc ->> 'name', p_doc ->> 'slug',
          ST_SetSRID(ST_MakePoint((p_doc #>> '{location,lon}')::float8, (p_doc #>> '{location,lat}')::float8), 4326)::geography,
          v_actor, v_actor)
  RETURNING id INTO v_id;
  INSERT INTO catalog.place_draft (place_id, document, editor_ids, updated_by_admin_id) VALUES (v_id, p_doc, ARRAY[v_actor], v_actor);
  PERFORM identity.admin_audit(v_actor, 'catalog.place.create', 'place', v_id, 'success', NULL, NULL,
    jsonb_build_object('category', p_category, 'regionId', p_region), p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_create_place(uuid, uuid, text, jsonb, text, inet) FROM PUBLIC;

-- Revizyon gönder: taslağın sürümü ve özeti donar. İçerik yayın tablolarında bir kez denenir (alt transaction geri
-- alınır): onay anında kısıt hatası çıkmaz.
CREATE FUNCTION catalog.admin_submit_revision(p_session_id uuid, p_place uuid, p_kind text, p_version integer, p_note text,
  p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor']);
  p catalog.place%ROWTYPE;
  d catalog.place_draft%ROWTYPE;
  v_live jsonb;
  v_id uuid;
BEGIN
  SELECT * INTO p FROM catalog.place WHERE id = p_place FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM catalog.ensure_place_draft(p_place);
  SELECT * INTO d FROM catalog.place_draft WHERE place_id = p_place FOR UPDATE;
  IF EXISTS (SELECT 1 FROM catalog.revision WHERE place_id = p_place AND status = 'pending') THEN
    RAISE EXCEPTION 'invalid-state:revision_pending' USING ERRCODE = '55000';
  END IF;
  IF d.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF p.status IS DISTINCT FROM (CASE p_kind WHEN 'publish' THEN 'draft' WHEN 'update' THEN 'published' WHEN 'republish' THEN 'suspended' END) THEN
    RAISE EXCEPTION 'invalid-state:revision_kind' USING ERRCODE = '55000';
  END IF;
  IF p.published_at IS NOT NULL THEN
    v_live := catalog.place_document(p_place);
  END IF;
  BEGIN
    PERFORM catalog.apply_place_document(p_place, d.document, v_actor, NULL);
    RAISE EXCEPTION 'dry-run' USING ERRCODE = 'TR000';
  EXCEPTION WHEN SQLSTATE 'TR000' THEN
    NULL;
  END;
  INSERT INTO catalog.revision (place_id, kind, base_version, payload, payload_sha256, live_document, note, submitted_by_admin_id, editor_ids)
  VALUES (p_place, p_kind, d.version, d.document, sha256(convert_to(d.document::text, 'UTF8')), v_live, p_note, v_actor, d.editor_ids)
  RETURNING id INTO v_id;
  IF p_kind = 'publish' THEN
    UPDATE catalog.place SET status = 'in_review', updated_at = now(), version = version + 1 WHERE id = p_place;
  END IF;
  PERFORM identity.admin_audit(v_actor, 'catalog.revision.submit', 'revision', v_id, 'success', p_note, NULL,
    jsonb_build_object('placeId', p_place, 'kind', p_kind, 'placeVersion', d.version), p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_submit_revision(uuid, uuid, text, integer, text, text, inet) FROM PUBLIC;

-- Bekleyen revizyonu geçersiz say (tesis yayından kalktı ya da taslak değişti).
CREATE FUNCTION catalog.stale_pending_revision(p_place uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  UPDATE catalog.revision SET status = 'stale', decided_at = now(), version = version + 1
   WHERE place_id = p_place AND status = 'pending'
$$;
REVOKE ALL ON FUNCTION catalog.stale_pending_revision(uuid) FROM PUBLIC;

-- Karar: onay, ret, geri çekme. Sonuç `outcome`: approved | rejected | withdrawn | stale. `stale` hata değildir: durum
-- kaydedilir, API 409 verir. Onayda yayın olayları için bilgi döner.
CREATE FUNCTION catalog.admin_decide_revision(p_session_id uuid, p_revision uuid, p_action text, p_version integer, p_note text,
  p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id,
    CASE p_action WHEN 'withdraw' THEN ARRAY['ops_editor'] ELSE ARRAY['ops_verifier'] END);
  v_place uuid;
  p catalog.place%ROWTYPE;
  d catalog.place_draft%ROWTYPE;
  r catalog.revision%ROWTYPE;
  v_moved boolean;
  v_version integer;
BEGIN
  IF p_action NOT IN ('approve', 'reject', 'withdraw') THEN
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  -- Kilit sırası her yerde tesis → taslak → revizyon.
  SELECT place_id INTO v_place FROM catalog.revision WHERE id = p_revision;
  IF v_place IS NULL THEN
    RAISE EXCEPTION 'revision not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO p FROM catalog.place WHERE id = v_place FOR UPDATE;
  SELECT * INTO d FROM catalog.place_draft WHERE place_id = v_place FOR UPDATE;
  SELECT * INTO r FROM catalog.revision WHERE id = p_revision FOR UPDATE;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid-state:revision_%', r.status USING ERRCODE = '55000';
  END IF;
  IF r.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'withdraw' AND v_actor <> r.submitted_by_admin_id THEN
    RAISE EXCEPTION 'not-submitter' USING ERRCODE = '42501';
  END IF;
  IF p_action <> 'withdraw' AND (v_actor = r.submitted_by_admin_id OR v_actor = ANY (r.editor_ids)) THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'approve' THEN
    IF d.version <> r.base_version OR sha256(convert_to(d.document::text, 'UTF8')) <> r.payload_sha256
       OR p.status IS DISTINCT FROM (CASE r.kind WHEN 'publish' THEN 'in_review' WHEN 'update' THEN 'published' ELSE 'suspended' END) THEN
      PERFORM catalog.stale_pending_revision(v_place);
      IF r.kind = 'publish' AND p.status = 'in_review' THEN
        UPDATE catalog.place SET status = 'draft', updated_at = now(), version = version + 1 WHERE id = v_place;
      END IF;
      PERFORM identity.admin_audit(v_actor, 'catalog.revision.approve', 'revision', r.id, 'failed', 'stale', NULL,
        jsonb_build_object('placeId', v_place, 'kind', r.kind, 'status', 'stale'), p_request_id, p_peer_ip);
      RETURN jsonb_build_object('outcome', 'stale', 'placeId', v_place);
    END IF;
    IF p.category = 'accommodation' AND NOT EXISTS (
         SELECT 1 FROM catalog.license l WHERE l.place_id = v_place AND l.superseded_at IS NULL
            AND l.verification_status = 'verified' AND l.expires_at > now()) THEN
      RAISE EXCEPTION 'precondition:license_unverified' USING ERRCODE = '22023';
    END IF;
    v_moved := catalog.apply_place_document(v_place, r.payload, r.submitted_by_admin_id, v_actor);
    IF r.kind <> 'update' THEN
      UPDATE catalog.place SET status = 'published', published_at = coalesce(published_at, now()), suspended_at = NULL,
          suspension_reason = NULL WHERE id = v_place;
    END IF;
    SELECT version INTO v_version FROM catalog.place WHERE id = v_place;
    UPDATE catalog.place_draft SET editor_ids = '{}'::uuid[] WHERE place_id = v_place;
  ELSIF r.kind = 'publish' AND p.status = 'in_review' THEN
    UPDATE catalog.place SET status = 'draft', updated_at = now(), version = version + 1 WHERE id = v_place;
  END IF;

  UPDATE catalog.revision
     SET status = CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END,
         decided_by_admin_id = v_actor, decided_at = now(), decision_note = p_note, version = version + 1
   WHERE id = r.id;
  PERFORM identity.admin_audit(v_actor, 'catalog.revision.' || p_action, 'revision', r.id, 'success', p_note,
    jsonb_build_object('status', 'pending', 'placeStatus', p.status),
    jsonb_build_object('placeId', v_place, 'kind', r.kind, 'placeVersion', r.base_version), p_request_id, p_peer_ip);
  RETURN jsonb_build_object(
    'outcome', CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END,
    'placeId', v_place, 'regionId', p.region_id, 'placeVersion', v_version,
    'published', p_action = 'approve' AND r.kind <> 'update', 'moved', coalesce(v_moved, false));
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_decide_revision(uuid, uuid, text, integer, text, text, inet) FROM PUBLIC;

-- Yayından kaldırma ve arşiv (tek kişiyle; güvenli yön). Yayından düştüyse olay için `unpublished` true.
CREATE FUNCTION catalog.admin_unpublish_place(p_session_id uuid, p_place uuid, p_action text, p_reason text, p_note text,
  p_version integer, p_report uuid, p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id,
    CASE p_action WHEN 'suspend' THEN ARRAY['ops_verifier', 'moderator'] ELSE ARRAY['ops_verifier'] END);
  p catalog.place%ROWTYPE;
  v_draft_version integer;
BEGIN
  SELECT * INTO p FROM catalog.place WHERE id = p_place FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM catalog.ensure_place_draft(p_place);
  SELECT version INTO v_draft_version FROM catalog.place_draft WHERE place_id = p_place FOR UPDATE;
  IF p_action = 'suspend' THEN
    IF p.status <> 'published' THEN
      RAISE EXCEPTION 'invalid-state:place_not_published' USING ERRCODE = '55000';
    END IF;
    IF p_report IS NOT NULL AND NOT EXISTS (SELECT 1 FROM catalog.report WHERE id = p_report AND place_id = p_place) THEN
      RAISE EXCEPTION 'precondition:report_unknown' USING ERRCODE = '22023';
    END IF;
    UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = p_reason,
        updated_by_admin_id = v_actor, updated_at = now(), version = version + 1 WHERE id = p_place;
  ELSIF p_action = 'archive' THEN
    IF p.status NOT IN ('published', 'suspended', 'draft') THEN
      RAISE EXCEPTION 'invalid-state:place_%', p.status USING ERRCODE = '55000';
    END IF;
    IF v_draft_version <> p_version THEN
      RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
    END IF;
    UPDATE catalog.place SET status = 'archived', archived_at = now(), updated_by_admin_id = v_actor, updated_at = now(),
        version = version + 1 WHERE id = p_place;
    -- Belge no serbest kalır: aynı işletme yeniden kaydedilebilir.
    UPDATE catalog.license SET superseded_at = now(), updated_at = now(), version = version + 1
     WHERE place_id = p_place AND superseded_at IS NULL;
  ELSE
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  PERFORM catalog.stale_pending_revision(p_place);
  PERFORM identity.admin_audit(v_actor, 'catalog.place.' || p_action, 'place', p_place, 'success',
    CASE p_action WHEN 'suspend' THEN coalesce(p_note, p_reason) ELSE p_reason END,
    jsonb_build_object('status', p.status),
    jsonb_strip_nulls(jsonb_build_object('status', CASE p_action WHEN 'suspend' THEN 'suspended' ELSE 'archived' END,
      'suspensionReason', CASE p_action WHEN 'suspend' THEN p_reason END, 'reportId', p_report)), p_request_id, p_peer_ip);
  RETURN jsonb_build_object('unpublished', p.status = 'published');
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_unpublish_place(uuid, uuid, text, text, text, integer, uuid, text, inet) FROM PUBLIC;

-- Belge doğrulama (ADM-02 AC1, AC3; PRD Ek A.6). Doğrulayan türü ve numarayı yeniden yazar; taslaktakiyle aynı olmalı.
-- Süre sorgu anından işler: 150. gün görev, 180. gün sert sınır (0006 tetikleyicisi). Yayındaki belgenin kendisi
-- geçersiz çıkarsa tesis aynı transaction'da yayından düşer (İL-01).
CREATE FUNCTION catalog.admin_verify_license(p_session_id uuid, p_place uuid, p_version integer, p_outcome text, p_type text,
  p_normalized text, p_title_match text, p_queried_at timestamptz, p_evidence uuid, p_notes text,
  p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_verifier']);
  p catalog.place%ROWTYPE;
  d catalog.place_draft%ROWTYPE;
  c catalog.license%ROWTYPE;
  v_has_current boolean;
  v_same boolean;
  v_becomes_current boolean;
  v_id uuid;
  v_unpublished boolean := false;
BEGIN
  SELECT * INTO p FROM catalog.place WHERE id = p_place FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM catalog.ensure_place_draft(p_place);
  SELECT * INTO d FROM catalog.place_draft WHERE place_id = p_place FOR UPDATE;
  IF p.category <> 'accommodation' OR d.license IS NULL THEN
    RAISE EXCEPTION 'invalid-state:license_missing' USING ERRCODE = '55000';
  END IF;
  IF p.status = 'archived' THEN
    RAISE EXCEPTION 'invalid-state:place_archived' USING ERRCODE = '55000';
  END IF;
  IF d.license_version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF d.license_entered_by_admin_id = v_actor THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;
  IF d.license ->> 'licenseType' <> p_type OR d.license ->> 'normalized' <> p_normalized THEN
    RAISE EXCEPTION 'precondition:license_mismatch' USING ERRCODE = '22023';
  END IF;
  IF p_outcome = 'verified' AND p_title_match = 'mismatch' THEN
    RAISE EXCEPTION 'precondition:title_mismatch' USING ERRCODE = '22023';
  END IF;
  IF p_queried_at > now() OR p_queried_at < now() - interval '7 days' THEN
    RAISE EXCEPTION 'precondition:queried_at_range' USING ERRCODE = '22023';
  END IF;
  -- Kanıt: bu tesisin temiz `license_evidence` dosyası ve daha önce kullanılmamış (her sorgunun kendi kanıtı).
  PERFORM 1 FROM media.media m WHERE m.id = p_evidence AND m.place_id = p_place AND m.kind = 'license_evidence'
      AND m.state = 'clean' AND m.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'precondition:evidence_not_ready' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM catalog.license WHERE evidence_media_id = p_evidence) THEN
    RAISE EXCEPTION 'precondition:evidence_used' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO c FROM catalog.license WHERE place_id = p_place AND superseded_at IS NULL FOR UPDATE;
  v_has_current := FOUND;
  v_same := v_has_current AND c.license_type = p_type AND c.license_number_normalized = p_normalized;
  v_becomes_current := p_outcome = 'verified' OR v_same OR NOT v_has_current;
  IF v_becomes_current AND v_has_current THEN
    UPDATE catalog.license SET superseded_at = now(), updated_at = now(), version = version + 1 WHERE id = c.id;
  END IF;
  INSERT INTO catalog.license (place_id, license_type, license_number, license_number_normalized, holder_name,
    submitted_by_admin_id, superseded_at)
  VALUES (p_place, p_type, d.license ->> 'licenseNumber', p_normalized, d.license ->> 'holderName',
    d.license_entered_by_admin_id, CASE WHEN v_becomes_current THEN NULL ELSE now() END)
  RETURNING id INTO v_id;
  UPDATE catalog.license SET verification_status = p_outcome, verified_by_admin_id = v_actor, query_performed_at = p_queried_at,
      title_match = p_title_match, evidence_media_id = p_evidence, notes = p_notes,
      verified_at = CASE p_outcome WHEN 'verified' THEN p_queried_at END,
      invalid_reason = CASE p_outcome WHEN 'invalid' THEN coalesce(left(p_notes, 500), 'KTB sorgusu: ' || p_title_match) END,
      updated_at = now()
   WHERE id = v_id;
  IF v_becomes_current AND v_has_current THEN
    UPDATE catalog.license SET superseded_by_id = v_id WHERE id = c.id;
  END IF;
  -- Doğrulama tesisin bilgisini değiştirmez: "son değişiklik" ve onu yapan kişi editörünkinde kalır.
  UPDATE catalog.place_draft SET license_version = license_version + 1 WHERE place_id = p_place;
  IF p_outcome = 'verified' THEN
    UPDATE catalog.freshness_task SET status = 'done', completed_at = now(), completed_by_admin_id = v_actor
     WHERE place_id = p_place AND field = 'license' AND status = 'open';
  ELSIF v_same AND p.status = 'published' THEN
    UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'license_invalid',
        updated_by_admin_id = v_actor, updated_at = now(), version = version + 1 WHERE id = p_place;
    PERFORM catalog.stale_pending_revision(p_place);
    v_unpublished := true;
  END IF;
  PERFORM identity.admin_audit(v_actor, 'catalog.license.verify', 'license', v_id, 'success', NULL,
    CASE WHEN v_has_current THEN jsonb_build_object('verificationStatus', c.verification_status) END,
    jsonb_build_object('placeId', p_place, 'verificationStatus', p_outcome, 'titleMatch', p_title_match,
      'evidenceMediaId', p_evidence, 'placeSuspended', v_unpublished), p_request_id, p_peer_ip);
  RETURN jsonb_build_object('id', v_id, 'unpublished', v_unpublished);
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_verify_license(uuid, uuid, integer, text, text, text, text, timestamptz, uuid, text, text, inet)
  FROM PUBLIC;

-- Fiyat gözlemi (ADM-01 AC2; PLC-02). Konu taslaktaki ünite ya da deneyim de olabilir: yayında yoksa `draft` satırı açılır.
CREATE FUNCTION catalog.admin_add_price(p_session_id uuid, p_place uuid, p_subject_type text, p_subject uuid, p_amount bigint,
  p_basis text, p_day_type text, p_from date, p_to date, p_min_nights smallint, p_observed_at timestamptz, p_source text,
  p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'ops_verifier']);
  v_status text;
  v_doc jsonb;
  v_item jsonb;
  v_id uuid;
BEGIN
  SELECT status INTO v_status FROM catalog.place WHERE id = p_place FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_status = 'archived' THEN
    RAISE EXCEPTION 'invalid-state:place_archived' USING ERRCODE = '55000';
  END IF;
  PERFORM catalog.ensure_place_draft(p_place);
  SELECT document INTO v_doc FROM catalog.place_draft WHERE place_id = p_place;
  IF p_subject_type = 'place' THEN
    IF p_subject <> p_place THEN
      RAISE EXCEPTION 'precondition:subject_unknown' USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT x INTO v_item
      FROM jsonb_array_elements(v_doc -> CASE p_subject_type WHEN 'unit' THEN 'units' ELSE 'experiences' END) x
     WHERE (x ->> 'id')::uuid = p_subject;
    IF v_item IS NULL THEN
      RAISE EXCEPTION 'precondition:subject_unknown' USING ERRCODE = '22023';
    END IF;
    IF p_subject_type = 'unit' THEN
      INSERT INTO catalog.unit (id, place_id, name, unit_type, capacity_adults, capacity_children, count, status)
      VALUES (p_subject, p_place, v_item ->> 'name', v_item ->> 'unitType', (v_item ->> 'capacityAdults')::smallint,
              (v_item ->> 'capacityChildren')::smallint, (v_item ->> 'count')::smallint, 'draft')
      ON CONFLICT (id) DO NOTHING;
    ELSE
      INSERT INTO catalog.experience (id, place_id, name, duration_min, min_age, status)
      VALUES (p_subject, p_place, v_item ->> 'name', (v_item ->> 'durationMin')::smallint, (v_item ->> 'minAge')::smallint, 'draft')
      ON CONFLICT (id) DO NOTHING;
    END IF;
  END IF;
  INSERT INTO catalog.price_observation (subject_type, unit_id, experience_id, place_id, root_place_id, amount_kurus, basis,
    day_type, valid_from, valid_to, min_nights, observed_at, source, observed_by_admin_id)
  VALUES (p_subject_type, CASE p_subject_type WHEN 'unit' THEN p_subject END, CASE p_subject_type WHEN 'experience' THEN p_subject END,
          CASE p_subject_type WHEN 'place' THEN p_subject END, p_place, p_amount, p_basis, p_day_type, p_from, p_to, p_min_nights,
          p_observed_at, p_source, v_actor)
  RETURNING id INTO v_id;
  PERFORM identity.admin_audit(v_actor, 'catalog.price.create', 'price_observation', v_id, 'success', NULL, NULL,
    jsonb_build_object('placeId', p_place, 'subjectType', p_subject_type, 'amountKurus', p_amount, 'basis', p_basis),
    p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_add_price(uuid, uuid, text, uuid, bigint, text, text, date, date, smallint, timestamptz, text,
  text, inet) FROM PUBLIC;

-- Geri çekme tekrar edilirse etkisizdir (ilk geri çekme anı kalır).
CREATE FUNCTION catalog.admin_retract_price(p_session_id uuid, p_price uuid, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'ops_verifier']);
  v_place uuid;
BEGIN
  UPDATE catalog.price_observation SET superseded_at = now() WHERE id = p_price AND superseded_at IS NULL
  RETURNING root_place_id INTO v_place;
  IF v_place IS NULL THEN
    IF EXISTS (SELECT 1 FROM catalog.price_observation WHERE id = p_price) THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'price observation not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM identity.admin_audit(v_actor, 'catalog.price.retract', 'price_observation', p_price, 'success', NULL, NULL,
    jsonb_build_object('placeId', v_place), p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_retract_price(uuid, uuid, text, inet) FROM PUBLIC;

-- ---- 9. Idempotency deposu: istemci ve admin anahtarları ayrı (G-29) ----
-- Her rol yalnız kendi aktör türünün satırını görür ve yazar: api-admin istemci yanıtlarını, api admin yanıtlarını okuyamaz.
-- Süresi geçenleri sahip rolündeki saklama fonksiyonu siler (0057).
ALTER TABLE platform.idempotency_key ENABLE ROW LEVEL SECURITY;
CREATE POLICY idempotency_client ON platform.idempotency_key FOR ALL TO app_api
  USING (actor_kind <> 'admin') WITH CHECK (actor_kind <> 'admin');
CREATE POLICY idempotency_admin ON platform.idempotency_key FOR ALL TO app_admin
  USING (actor_kind = 'admin') WITH CHECK (actor_kind = 'admin');

-- ---- 10. Panelin yazabileceği olaylar (AZ-05, BUS-01) ----
-- Panel olay kutusuna yalnız katalog ve medya olaylarını yazar. Giriş kodu gibi gönderim olaylarını yalnız sahip rolündeki
-- fonksiyonlar yazar (0065, 0066); ele geçirilmiş bir panel süreci başka kuyruğu tetikleyemez.
CREATE FUNCTION platform.trg_outbox_admin_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'permission denied for outbox event %', NEW.event_type USING ERRCODE = '42501';
END
$$;
CREATE TRIGGER outbox_admin_event BEFORE INSERT ON platform.outbox FOR EACH ROW
  WHEN (current_user = 'app_admin'
        AND NEW.event_type NOT IN ('place.published', 'place.unpublished', 'place.location_changed', 'media.uploaded'))
  EXECUTE FUNCTION platform.trg_outbox_admin_event();

-- migrate:down
DROP TRIGGER outbox_admin_event ON platform.outbox;
DROP FUNCTION platform.trg_outbox_admin_event();
DROP POLICY idempotency_admin ON platform.idempotency_key;
DROP POLICY idempotency_client ON platform.idempotency_key;
ALTER TABLE platform.idempotency_key DISABLE ROW LEVEL SECURITY;
DROP FUNCTION catalog.admin_retract_price(uuid, uuid, text, inet);
DROP FUNCTION catalog.admin_add_price(uuid, uuid, text, uuid, bigint, text, text, date, date, smallint, timestamptz, text, text, inet);
DROP FUNCTION catalog.admin_verify_license(uuid, uuid, integer, text, text, text, text, timestamptz, uuid, text, text, inet);
DROP FUNCTION catalog.admin_unpublish_place(uuid, uuid, text, text, text, integer, uuid, text, inet);
DROP FUNCTION catalog.admin_decide_revision(uuid, uuid, text, integer, text, text, inet);
DROP FUNCTION catalog.stale_pending_revision(uuid);
DROP FUNCTION catalog.admin_submit_revision(uuid, uuid, text, integer, text, text, inet);
DROP FUNCTION catalog.admin_create_place(uuid, uuid, text, jsonb, text, inet);
DROP FUNCTION catalog.apply_place_document(uuid, jsonb, uuid, uuid);
DROP FUNCTION identity.admin_actor_with_role(uuid, text[]);
DROP FUNCTION catalog.ensure_place_draft(uuid);
DROP FUNCTION catalog.region_covers(uuid, double precision, double precision);
DROP VIEW catalog.v_admin_region;
DROP FUNCTION catalog.place_document(uuid);
DROP FUNCTION catalog.iso_utc(timestamptz);
DROP TABLE catalog.revision;
DROP FUNCTION catalog.trg_revision_guard();
DROP TABLE catalog.place_draft;
DROP FUNCTION catalog.trg_place_draft_guard();
DROP INDEX media.media_list_idx;
DROP INDEX media.media_place_idx;
DROP INDEX media.media_sweep_idx;
ALTER TABLE media.media DROP COLUMN files_removed_at, DROP COLUMN upload_expires_at, DROP COLUMN uploaded_at;
CREATE OR REPLACE VIEW catalog.v_current_price WITH (security_barrier = true) AS
SELECT po.id, po.root_place_id AS place_id, po.subject_type, po.unit_id, po.experience_id,
       CASE WHEN (now() - po.observed_at) < interval '90 days' THEN po.amount_kurus END AS amount_kurus,
       po.basis, po.day_type, po.valid_from, po.valid_to, po.min_nights, po.observed_at, po.source,
       floor(extract(epoch FROM now() - po.observed_at) / 86400)::integer AS age_days,
       (now() - po.observed_at) < interval '90 days' AS display_allowed
FROM catalog.price_observation po
WHERE po.superseded_at IS NULL
  AND po.valid_to >= (now() AT TIME ZONE 'Europe/Istanbul')::date
  AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = po.root_place_id);
DELETE FROM platform.state_transition_rule WHERE entity = 'place' AND from_state = 'draft' AND to_state = 'archived';
DROP INDEX catalog.contact_channel_value_uq;
DELETE FROM catalog.contact_channel WHERE status = 'retired';
ALTER TABLE catalog.contact_channel ADD CONSTRAINT contact_channel_value_uq UNIQUE (place_id, type, value);
ALTER TABLE catalog.season DROP CONSTRAINT season_version_ck, DROP COLUMN updated_at, DROP COLUMN version;
UPDATE catalog.experience SET status = 'archived' WHERE status = 'draft';
ALTER TABLE catalog.experience DROP CONSTRAINT experience_status_ck, DROP COLUMN source;
ALTER TABLE catalog.experience ADD CONSTRAINT experience_status_ck CHECK (status IN ('active', 'archived'));
UPDATE catalog.unit SET status = 'archived' WHERE status = 'draft';
ALTER TABLE catalog.unit DROP CONSTRAINT unit_status_ck, DROP COLUMN source;
ALTER TABLE catalog.unit ADD CONSTRAINT unit_status_ck CHECK (status IN ('active', 'archived'));
ALTER TABLE catalog.place DROP CONSTRAINT place_booking_policy_ck, DROP CONSTRAINT place_field_sources_ck,
  DROP COLUMN free_cancellation_days, DROP COLUMN deposit_due_days, DROP COLUMN deposit_percent, DROP COLUMN field_sources;
