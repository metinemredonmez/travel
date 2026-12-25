-- 0096 — Firma paneli, dilim 2: işletmenin bilgi, fotoğraf ve belge önerileri (G-107; Karar 41; docs/58, 41 §3.13).
-- Kontroller: AZ-01, AZ-02, AZ-04, AZ-05, BUS-02, DAT-01, DAT-02, FIL-01, FIL-04, LOG-01, RES-01.
--
-- 1. `catalog.business_change`: üyenin önerisi. Türü `info` (alanlar), `photo` (tesis fotoğrafı) ya da `document` (işletme belgesi).
--    Öneri hiçbir şeyi yayımlamaz: kabul edilen alan ve fotoğraf taslağa girer, yayın yine iki kişinin onayıyla olur (ADM-02).
-- 2. Tesiste tek bekleyen bilgi önerisi, en çok 20 bekleyen fotoğraf ve 6 bekleyen belge vardır (RES-01).
-- 3. Alanların önceki değeri öneri anında burada hesaplanır; istekten gelen "eski değer" kullanılmaz (AZ-01).
-- 4. Fotoğrafın yeni hak kaynağı `business_declaration`: işletmenin beyanı. Yalnız işletmenin yüklediği dosyada olur.
-- 5. Yetki her çağrıda etkin üyelikten okunur; app_api ve app_admin tabloya doğrudan erişmez, satır güvenliği politikasız açıktır.
-- 6. Genel bakış için bekleyen başvuru ve öneri sayısı: `catalog.admin_business_queue()`.
-- 7. Saklama: `business_change` adımı (docs/58 §8). Satır silinince dosyası da kalkar; kabul edilen fotoğraf tesiste kalır.
-- Alma: yalnız ekler.
-- Geri alma: öneriler silinir; kabul edilmiş fotoğraf `own` hak kaynağına döner, bekleyen dosyalar silinmek üzere işaretlenir.

-- migrate:up
ALTER TABLE media.media DROP CONSTRAINT media_rights_source_ck;
ALTER TABLE media.media ADD CONSTRAINT media_rights_source_ck CHECK (
  rights_source IS NULL OR rights_source IN ('own', 'owner_written_permission', 'licensed')
  OR (rights_source = 'business_declaration' AND uploader_kind = 'business'));
ALTER TABLE media.media DROP CONSTRAINT media_photo_rights_ck;
ALTER TABLE media.media ADD CONSTRAINT media_photo_rights_ck CHECK (
  kind <> 'place_photo' OR state <> 'clean'
  OR (rights_source IS NOT NULL AND (rights_source IN ('own', 'business_declaration') OR rights_document_media_id IS NOT NULL)));

-- ---- Öneri ----
CREATE TABLE catalog.business_change (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  place_id              uuid        NOT NULL REFERENCES catalog.place (id) ON DELETE CASCADE,
  kind                  text        NOT NULL,
  proposed_by_user_id   uuid        REFERENCES identity.app_user (id) ON DELETE SET NULL,
  -- Bilgi önerisi: yalnız değişen alanlar ve öneri anındaki değerleri.
  fields                jsonb,
  before                jsonb,
  media_id              uuid        REFERENCES media.media (id),
  alt_text              text,
  doc_type              text,
  note                  text,
  status                text        NOT NULL DEFAULT 'pending',
  accepted_fields       text[],
  -- Kabul edildiği andaki taslak sürümü: bu sürümü kapsayan onaylı gönderim öneriyi yayına almıştır.
  draft_version         integer,
  reject_code           text,
  message               text,
  internal_note         text,
  decided_by_admin_id   uuid        REFERENCES identity.admin_user (id),
  closed_at             timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT business_change_pk PRIMARY KEY (id),
  CONSTRAINT business_change_media_uq UNIQUE (media_id),
  CONSTRAINT business_change_kind_ck CHECK (kind IN ('info', 'photo', 'document')),
  CONSTRAINT business_change_shape_ck CHECK (CASE kind
    WHEN 'info' THEN fields IS NOT NULL AND before IS NOT NULL AND jsonb_typeof(fields) = 'object' AND fields <> '{}'::jsonb
                     AND media_id IS NULL AND alt_text IS NULL AND doc_type IS NULL
    WHEN 'photo' THEN fields IS NULL AND before IS NULL AND media_id IS NOT NULL AND alt_text IS NOT NULL AND doc_type IS NULL
    WHEN 'document' THEN fields IS NULL AND before IS NULL AND media_id IS NOT NULL AND alt_text IS NULL AND doc_type IS NOT NULL
    ELSE false END),
  CONSTRAINT business_change_fields_ck CHECK (fields IS NULL OR octet_length(fields::text) <= 40000),
  CONSTRAINT business_change_alt_ck CHECK (alt_text IS NULL OR char_length(alt_text) BETWEEN 1 AND 200),
  CONSTRAINT business_change_doc_type_ck CHECK (doc_type IS NULL OR doc_type IN ('license', 'tax_plate', 'signature_circular', 'authorization', 'other')),
  CONSTRAINT business_change_note_ck CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  CONSTRAINT business_change_message_ck CHECK (message IS NULL OR char_length(message) BETWEEN 1 AND 1000),
  CONSTRAINT business_change_internal_ck CHECK (internal_note IS NULL OR char_length(internal_note) BETWEEN 1 AND 500),
  CONSTRAINT business_change_status_ck CHECK (status IN ('pending', 'accepted', 'rejected', 'withdrawn')),
  CONSTRAINT business_change_closed_ck CHECK (
    (status = 'pending') = (closed_at IS NULL)
    AND (status IN ('accepted', 'rejected')) = (decided_by_admin_id IS NOT NULL)
    AND (status = 'rejected') = (reject_code IS NOT NULL)
    AND (status = 'accepted' AND kind = 'info') = (accepted_fields IS NOT NULL)
    AND (status = 'accepted' AND kind <> 'document') = (draft_version IS NOT NULL)),
  CONSTRAINT business_change_reject_ck CHECK (reject_code IS NULL OR reject_code IN (
    'unconfirmed', 'content_rules', 'low_quality', 'wrong_place', 'rights_unclear', 'people_visible',
    'document_unreadable', 'document_mismatch', 'document_expired', 'duplicate', 'other')),
  CONSTRAINT business_change_version_ck CHECK (version >= 1)
);
CREATE UNIQUE INDEX business_change_open_info_uq ON catalog.business_change (place_id) WHERE kind = 'info' AND status = 'pending';
CREATE INDEX business_change_place_idx ON catalog.business_change (place_id, id DESC);
CREATE INDEX business_change_queue_idx ON catalog.business_change (status, id DESC);
CREATE INDEX business_change_user_idx ON catalog.business_change (proposed_by_user_id) WHERE proposed_by_user_id IS NOT NULL;
ALTER TABLE catalog.business_change ENABLE ROW LEVEL SECURITY;

-- ---- Üyenin yetkisi ve gördüğü bilgi ----
-- Etkin üyenin rolünü döner. Üye olmayan, olmayan tesis ve arşivlenmiş tesis aynı yanıttır (AZ-04); rolü yetmeyen üye ayrı hata alır.
CREATE FUNCTION catalog.require_place_member(p_place uuid, p_roles text[]) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_role text;
BEGIN
  PERFORM identity.actor_user();
  v_role := catalog.place_role(p_place);
  IF v_role IS NULL OR NOT EXISTS (SELECT 1 FROM catalog.place p WHERE p.id = p_place AND p.status <> 'archived') THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_role = ANY (p_roles) THEN
    RAISE EXCEPTION 'member-role' USING ERRCODE = '42501';
  END IF;
  RETURN v_role;
END
$$;

-- İşletmenin önerebildiği alanlar, tek biçimde. Belge biçimi `catalog.place_document` ile aynıdır.
CREATE FUNCTION catalog.business_info_of(p_document jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'name', p_document -> 'name', 'description', p_document -> 'description', 'addressText', p_document -> 'addressText',
    'location', p_document -> 'location', 'tags', p_document -> 'tags', 'petPolicy', p_document -> 'petPolicy',
    'capacityTotal', p_document -> 'capacityTotal',
    -- Yalnız tesisin kendi sezonu; birim ve aktivite sezonlarını yönetim düzenler.
    'seasons', (SELECT coalesce(jsonb_agg(jsonb_build_object('from', s ->> 'from', 'to', s ->> 'to', 'recurring', s -> 'recurring', 'state', s ->> 'state')
                  ORDER BY s ->> 'from', s ->> 'to', s ->> 'state', s ->> 'recurring'), '[]'::jsonb)
                  FROM jsonb_array_elements(p_document -> 'seasons') s WHERE s ->> 'subjectType' = 'place'),
    'contacts', (SELECT coalesce(jsonb_agg(jsonb_build_object('type', c ->> 'type', 'value', c ->> 'value') ORDER BY c ->> 'type' COLLATE "C", c ->> 'value' COLLATE "C"), '[]'::jsonb)
                   FROM jsonb_array_elements(p_document -> 'contactChannels') c))
$$;
-- Yayımlanmış tesiste yayındaki içerik, hiç yayımlanmamışta taslak: yönetimin sürmekte olan düzenlemesi işletmeye görünmez.
CREATE FUNCTION catalog.business_info(p_place uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT catalog.business_info_of(CASE WHEN p.published_at IS NULL THEN coalesce(d.document, catalog.place_document(p.id)) ELSE catalog.place_document(p.id) END)
    FROM catalog.place p LEFT JOIN catalog.place_draft d ON d.place_id = p.id WHERE p.id = p_place
$$;

-- Dosyası olan öneri: yarım kalan, silinen ve taramada reddedilen dosya "bekliyor" sayılmaz.
CREATE FUNCTION catalog.business_change_open(c catalog.business_change) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.status = 'pending' AND (c.media_id IS NULL OR EXISTS (
    SELECT 1 FROM media.media m WHERE m.id = c.media_id AND m.deleted_at IS NULL AND m.state <> 'rejected'
       AND (m.uploaded_at IS NOT NULL OR m.upload_expires_at > now())))
$$;
-- Kabul edilen öneri yayına çıktı mı: taslağın o sürümünü kapsayan bir gönderim onaylandı.
CREATE FUNCTION catalog.business_change_live(c catalog.business_change) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.draft_version IS NOT NULL AND EXISTS (
    SELECT 1 FROM catalog.revision r WHERE r.place_id = c.place_id AND r.status = 'approved' AND r.base_version >= c.draft_version)
$$;

-- Üyenin gördüğü öneri. Kararı kimin verdiği ve iç not burada yoktur.
CREATE FUNCTION catalog.business_change_view(c catalog.business_change, p_role text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', c.id, 'placeId', c.place_id, 'kind', c.kind, 'status', c.status, 'fields', c.fields, 'before', c.before,
      'alt', c.alt_text, 'docType', c.doc_type, 'note', c.note, 'acceptedFields', to_jsonb(c.accepted_fields), 'rejectCode', c.reject_code,
      'message', c.message, 'live', catalog.business_change_live(c),
      'mine', c.proposed_by_user_id IS NOT DISTINCT FROM identity.actor_user(),
      'canWithdraw', c.status = 'pending' AND (p_role <> 'editor' OR c.proposed_by_user_id IS NOT DISTINCT FROM identity.actor_user()),
      'file', (SELECT jsonb_build_object('sizeBytes', m.size_bytes, 'rejectReason', m.reject_reason,
                 'state', CASE WHEN m.deleted_at IS NOT NULL THEN 'removed' WHEN m.state = 'pending' AND m.uploaded_at IS NULL THEN 'uploading' ELSE m.state END)
                 FROM media.media m WHERE m.id = c.media_id),
      'createdAt', c.created_at, 'closedAt', c.closed_at, 'version', c.version)
$$;

CREATE FUNCTION catalog.my_business_place(p_place uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_role text := catalog.require_place_member(p_place, ARRAY['owner', 'manager', 'editor']);
  v jsonb;
BEGIN
  SELECT s.r || jsonb_build_object(
      'info', catalog.business_info(p_place),
      'license', (SELECT jsonb_build_object('type', l.license_type, 'number', l.license_number, 'state', l.verification_status,
                    'verifiedAt', l.verified_at, 'expiresAt', l.expires_at)
                    FROM catalog.license l WHERE l.place_id = p_place AND l.superseded_at IS NULL),
      'photos', (SELECT coalesce(jsonb_agg(jsonb_build_object('mediaId', pm.media_id, 'alt', pm.alt_text, 'isCover', pm.is_cover) ORDER BY pm.sort_order, pm.media_id), '[]'::jsonb)
                   FROM catalog.place_media pm JOIN catalog.place p ON p.id = pm.place_id AND p.status = 'published' WHERE pm.place_id = p_place),
      'openInfo', (SELECT catalog.business_change_view(c, v_role) FROM catalog.business_change c
                    WHERE c.place_id = p_place AND c.kind = 'info' AND c.status = 'pending'),
      'pending', (SELECT jsonb_build_object('info', count(*) FILTER (WHERE c.kind = 'info'), 'photo', count(*) FILTER (WHERE c.kind = 'photo'),
                    'document', count(*) FILTER (WHERE c.kind = 'document'))
                    FROM catalog.business_change c WHERE c.place_id = p_place AND catalog.business_change_open(c)))
    INTO v FROM catalog.my_business_places(p_place) AS s(r);
  RETURN v;
END
$$;

CREATE FUNCTION catalog.my_business_changes(p_place uuid, p_kind text, p_before uuid, p_limit integer) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_role text := catalog.require_place_member(p_place, ARRAY['owner', 'manager', 'editor']);
BEGIN
  RETURN QUERY
  SELECT catalog.business_change_view(c, v_role) FROM catalog.business_change c LEFT JOIN media.media m ON m.id = c.media_id
   WHERE c.place_id = p_place AND (p_kind IS NULL OR c.kind = p_kind) AND (p_before IS NULL OR c.id < p_before)
     -- Hiç tamamlanmamış yükleme listede yer tutmaz.
     AND NOT (c.media_id IS NOT NULL AND m.uploaded_at IS NULL AND (m.deleted_at IS NOT NULL OR m.upload_expires_at <= now()))
   ORDER BY c.id DESC LIMIT least(greatest(p_limit, 1), 101);
END
$$;

CREATE FUNCTION catalog.my_business_change(p_change uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT catalog.business_change_view(c, catalog.place_role(c.place_id)) FROM catalog.business_change c JOIN catalog.place p ON p.id = c.place_id
   WHERE c.id = p_change AND p.status <> 'archived' AND catalog.place_role(c.place_id) IS NOT NULL
$$;

-- Üyenin kendi tesisinin önizlemesi: yalnız taranmış fotoğraf. Belge hiçbir üyeye geri verilmez (FIL-04).
CREATE FUNCTION catalog.business_photo_key(p_change uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.final_key FROM catalog.business_change c JOIN media.media m ON m.id = c.media_id JOIN catalog.place p ON p.id = c.place_id
   WHERE c.id = p_change AND c.kind = 'photo' AND m.state = 'clean' AND m.deleted_at IS NULL AND p.status <> 'archived'
     AND catalog.place_role(c.place_id) IS NOT NULL
$$;

-- ---- Üyenin işlemleri ----
CREATE FUNCTION catalog.business_propose_info(p_id uuid, p_place uuid, p_fields jsonb, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now jsonb;
  v_fields jsonb;
BEGIN
  PERFORM catalog.require_place_member(p_place, ARRAY['owner', 'manager', 'editor']);
  -- Aynı tesisin eşzamanlı önerileri sıraya girer (BUS-02).
  PERFORM 1 FROM catalog.place p WHERE p.id = p_place FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_fields) k
              WHERE k NOT IN ('name', 'description', 'addressText', 'location', 'tags', 'petPolicy', 'capacityTotal', 'seasons', 'contacts')) THEN
    RAISE EXCEPTION 'unknown field' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM catalog.business_change c WHERE c.place_id = p_place AND c.kind = 'info' AND c.status = 'pending') THEN
    RAISE EXCEPTION 'invalid-state:change_open' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM catalog.business_change c WHERE c.place_id = p_place AND c.kind = 'info' AND c.created_at > now() - interval '24 hours') >= 10 THEN
    RAISE EXCEPTION 'precondition:change_limit' USING ERRCODE = '22023';
  END IF;
  v_now := catalog.business_info(p_place);
  SELECT jsonb_object_agg(f.key, f.value) INTO v_fields FROM jsonb_each(p_fields) f WHERE f.value IS DISTINCT FROM v_now -> f.key;
  IF v_fields IS NULL THEN
    RAISE EXCEPTION 'precondition:no_change' USING ERRCODE = '22023';
  END IF;
  INSERT INTO catalog.business_change (id, place_id, kind, proposed_by_user_id, fields, before, note)
  VALUES (p_id, p_place, 'info', identity.actor_user(), v_fields,
      (SELECT jsonb_object_agg(k, v_now -> k) FROM jsonb_object_keys(v_fields) k), p_note);
END
$$;

-- Dosya kaydı ve öneri birlikte açılır; dosya karantinaya sonra yazılır. `p_alt` fotoğrafta, `p_doc_type` belgede doludur.
CREATE FUNCTION catalog.business_propose_file(p_id uuid, p_place uuid, p_media uuid, p_kind text, p_alt text, p_doc_type text, p_note text,
  p_mime text, p_extension text, p_size integer, p_key text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user uuid := identity.actor_user();
BEGIN
  IF p_kind NOT IN ('photo', 'document') THEN
    RAISE EXCEPTION 'unknown kind' USING ERRCODE = '22023';
  END IF;
  PERFORM catalog.require_place_member(p_place, CASE p_kind WHEN 'photo' THEN ARRAY['owner', 'manager', 'editor'] ELSE ARRAY['owner', 'manager'] END);
  PERFORM 1 FROM catalog.place p WHERE p.id = p_place FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM catalog.business_change c WHERE c.place_id = p_place AND c.kind = p_kind AND catalog.business_change_open(c))
     >= (CASE p_kind WHEN 'photo' THEN 20 ELSE 6 END) THEN
    RAISE EXCEPTION 'precondition:pending_%_limit', p_kind USING ERRCODE = '22023';
  END IF;
  -- Kişinin bütün yüklemeleri birlikte sayılır: sil-yükle döngüsüyle disk ve işlemci tüketilemez (RES-01).
  IF (SELECT count(*) FROM media.media m WHERE m.uploaded_by_user_id = v_user AND m.created_at > now() - interval '24 hours') >= 60 THEN
    RAISE EXCEPTION 'precondition:upload_limit' USING ERRCODE = '22023';
  END IF;
  INSERT INTO media.media (id, kind, quarantine_key, uploader_kind, uploaded_by_user_id, place_id, declared_mime, extension, size_bytes, upload_expires_at,
      rights_source, review_due_at)
  VALUES (p_media, CASE p_kind WHEN 'photo' THEN 'place_photo' ELSE 'business_document' END, p_key, 'business', v_user, p_place, p_mime, p_extension, p_size,
      now() + interval '10 minutes', CASE p_kind WHEN 'photo' THEN 'business_declaration' END,
      CASE p_kind WHEN 'photo' THEN now() + interval '365 days' END);
  INSERT INTO catalog.business_change (id, place_id, kind, proposed_by_user_id, media_id, alt_text, doc_type, note)
  VALUES (p_id, p_place, p_kind, v_user, p_media, CASE p_kind WHEN 'photo' THEN p_alt END, CASE p_kind WHEN 'document' THEN p_doc_type END, p_note);
END
$$;

-- Yarım kalan yükleme: yalnız kişinin kendi, henüz tamamlanmamış kaydı. Silme tetikleyicisi dosyayı da işaretler.
CREATE FUNCTION catalog.business_cancel_upload(p_change uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  DELETE FROM catalog.business_change c USING media.media m
   WHERE c.id = p_change AND c.proposed_by_user_id = identity.actor_user() AND c.status = 'pending' AND m.id = c.media_id AND m.uploaded_at IS NULL
$$;

CREATE FUNCTION catalog.business_withdraw_change(p_change uuid, p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c catalog.business_change%ROWTYPE;
  v_role text;
BEGIN
  SELECT * INTO c FROM catalog.business_change WHERE id = p_change FOR UPDATE;
  v_role := catalog.require_place_member(c.place_id, ARRAY['owner', 'manager', 'editor']);
  IF v_role = 'editor' AND c.proposed_by_user_id IS DISTINCT FROM identity.actor_user() THEN
    RAISE EXCEPTION 'member-role' USING ERRCODE = '42501';
  END IF;
  IF c.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid-state:change_%', c.status USING ERRCODE = '55000';
  END IF;
  IF c.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  UPDATE catalog.business_change SET status = 'withdrawn', closed_at = now(), updated_at = now(), version = version + 1 WHERE id = c.id;
  UPDATE media.media m SET deleted_at = now(), updated_at = now(), version = m.version + 1 WHERE m.id = c.media_id AND m.deleted_at IS NULL;
END
$$;

-- ---- Yönetim ----
-- Dosyalı öneri ancak dosyası taranıp temiz çıkınca kuyruğa girer.
CREATE FUNCTION catalog.business_change_reviewable(c catalog.business_change) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.status IN ('accepted', 'rejected') OR (c.status = 'pending' AND (c.media_id IS NULL OR EXISTS (
    SELECT 1 FROM media.media m WHERE m.id = c.media_id AND m.state = 'clean' AND m.deleted_at IS NULL)))
$$;

CREATE FUNCTION catalog.admin_business_changes(p_session_id uuid, p_status text, p_kind text, p_place uuid, p_before uuid, p_limit integer) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'ops_verifier', 'admin']);
  RETURN QUERY
  SELECT jsonb_build_object('id', c.id, 'kind', c.kind, 'status', c.status, 'placeId', c.place_id, 'placeName', p.name, 'placeStatus', p.status,
      'fieldNames', (SELECT coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb) FROM jsonb_object_keys(coalesce(c.fields, '{}'::jsonb)) k),
      'alt', c.alt_text, 'docType', c.doc_type, 'live', catalog.business_change_live(c), 'createdAt', c.created_at, 'closedAt', c.closed_at, 'version', c.version)
    FROM catalog.business_change c JOIN catalog.place p ON p.id = c.place_id
   WHERE catalog.business_change_reviewable(c) AND (p_status IS NULL OR c.status = p_status) AND (p_kind IS NULL OR c.kind = p_kind)
     AND (p_place IS NULL OR c.place_id = p_place) AND (p_before IS NULL OR c.id < p_before)
   ORDER BY c.id DESC LIMIT least(greatest(p_limit, 1), 101);
END
$$;

CREATE FUNCTION catalog.admin_business_change(p_session_id uuid, p_change uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'ops_verifier', 'admin']);
  v jsonb;
BEGIN
  SELECT jsonb_build_object('id', c.id, 'kind', c.kind, 'status', c.status, 'placeId', c.place_id, 'placeName', p.name, 'placeStatus', p.status,
      'districtName', g.district_name, 'provinceName', g.province_name, 'fields', c.fields, 'before', c.before,
      -- Taslağın bugünkü değeri: öneriden sonra değişen alan ekranda ayrıca gösterilir.
      'current', CASE WHEN c.kind = 'info' THEN (SELECT jsonb_object_agg(k, i.v -> k) FROM jsonb_object_keys(c.fields) k,
          LATERAL (SELECT catalog.business_info_of(coalesce(d.document, catalog.place_document(p.id))) AS v) i) END,
      'alt', c.alt_text, 'docType', c.doc_type, 'note', c.note,
      'media', (SELECT jsonb_build_object('id', m.id, 'width', m.width, 'height', m.height, 'sizeBytes', m.size_bytes, 'available', m.state = 'clean' AND m.deleted_at IS NULL)
                  FROM media.media m WHERE m.id = c.media_id),
      'proposer', CASE WHEN u.id IS NOT NULL THEN jsonb_build_object('email', platform.mask_email(u.email_normalized),
          'role', (SELECT x.role FROM catalog.place_member x WHERE x.place_id = c.place_id AND x.user_id = u.id AND x.revoked_at IS NULL)) END,
      'license', CASE WHEN c.kind = 'document' THEN (SELECT jsonb_build_object('type', l.license_type, 'number', l.license_number, 'holderName', l.holder_name,
          'status', l.verification_status, 'expiresAt', l.expires_at) FROM catalog.license l WHERE l.place_id = c.place_id AND l.superseded_at IS NULL) END,
      'acceptedFields', to_jsonb(c.accepted_fields), 'rejectCode', c.reject_code, 'message', c.message, 'internalNote', c.internal_note,
      'decidedBy', a.display_name, 'live', catalog.business_change_live(c),
      'canDecide', c.status = 'pending' AND identity.admin_still_has_role(v_actor, CASE c.kind WHEN 'document' THEN ARRAY['ops_verifier'] ELSE ARRAY['ops_editor'] END),
      'createdAt', c.created_at, 'closedAt', c.closed_at, 'version', c.version)
    INTO v
    FROM catalog.business_change c
    JOIN catalog.place p ON p.id = c.place_id
    LEFT JOIN catalog.place_draft d ON d.place_id = p.id
    LEFT JOIN geo.v_district g ON g.id = p.district_id
    LEFT JOIN identity.app_user u ON u.id = c.proposed_by_user_id
    LEFT JOIN identity.admin_user a ON a.id = c.decided_by_admin_id
   WHERE c.id = p_change AND catalog.business_change_reviewable(c);
  RETURN v;
END
$$;

-- Karar. Kabulde taslak aynı transaction'da ve bu çağrıdan önce değişir (kilit sırası: taslak → öneri → dosya).
CREATE FUNCTION catalog.admin_decide_business_change(p_session_id uuid, p_change uuid, p_version integer, p_action text, p_fields text[],
  p_reject_code text, p_message text, p_note text, p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid;
  v_kind text;
  c catalog.business_change%ROWTYPE;
BEGIN
  IF p_action NOT IN ('accept', 'reject') THEN
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  SELECT x.kind INTO v_kind FROM catalog.business_change x WHERE x.id = p_change AND catalog.business_change_reviewable(x);
  -- Bilgi ve fotoğraf editörün, belge doğrulayıcının işidir (AZ-05).
  v_actor := identity.admin_actor_with_role(p_session_id, CASE v_kind WHEN 'document' THEN ARRAY['ops_verifier'] ELSE ARRAY['ops_editor'] END);
  IF v_kind IS NULL THEN
    RAISE EXCEPTION 'change not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO c FROM catalog.business_change WHERE id = p_change FOR UPDATE;
  IF c.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid-state:change_%', c.status USING ERRCODE = '55000';
  END IF;
  IF c.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'reject' THEN
    IF p_reject_code IS NULL THEN
      RAISE EXCEPTION 'precondition:reason_required' USING ERRCODE = '22023';
    END IF;
    UPDATE catalog.business_change SET status = 'rejected', reject_code = p_reject_code, message = p_message, internal_note = p_note,
        decided_by_admin_id = v_actor, closed_at = now(), updated_at = now(), version = version + 1
     WHERE id = c.id;
    UPDATE media.media m SET deleted_at = now(), updated_at = now(), version = m.version + 1 WHERE m.id = c.media_id AND m.deleted_at IS NULL;
  ELSE
    IF c.kind = 'info' AND (coalesce(cardinality(p_fields), 0) = 0 OR EXISTS (SELECT 1 FROM unnest(p_fields) f WHERE NOT c.fields ? f)) THEN
      RAISE EXCEPTION 'precondition:fields' USING ERRCODE = '22023';
    END IF;
    IF c.media_id IS NOT NULL THEN
      PERFORM 1 FROM media.media m WHERE m.id = c.media_id AND m.state = 'clean' AND m.deleted_at IS NULL FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'precondition:file_missing' USING ERRCODE = '22023';
      END IF;
    END IF;
    UPDATE catalog.business_change SET status = 'accepted', message = p_message, internal_note = p_note,
        accepted_fields = CASE WHEN c.kind = 'info' THEN (SELECT array_agg(DISTINCT f ORDER BY f) FROM unnest(p_fields) f) END,
        draft_version = CASE WHEN c.kind <> 'document' THEN (SELECT d.version FROM catalog.place_draft d WHERE d.place_id = c.place_id) END,
        decided_by_admin_id = v_actor, closed_at = now(), updated_at = now(), version = version + 1
     WHERE id = c.id;
  END IF;
  PERFORM identity.admin_audit(v_actor, 'catalog.business_change.' || p_action, 'business_change', c.id, 'success', p_note,
    jsonb_build_object('status', c.status), jsonb_build_object('placeId', c.place_id, 'kind', c.kind, 'rejectCode', p_reject_code,
      'fields', CASE WHEN p_action = 'accept' THEN to_jsonb(p_fields) END), p_request_id, p_peer_ip);
  RETURN jsonb_build_object('placeId', c.place_id);
END
$$;

-- Genel bakış: karar bekleyen başvuru ve öneri sayısı. Yalnız sayı; içerik okunmaz.
CREATE FUNCTION catalog.admin_business_queue() RETURNS TABLE (claims integer, changes integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT (SELECT count(*)::integer FROM catalog.business_claim c WHERE c.status = 'submitted'),
         (SELECT count(*)::integer FROM catalog.business_change c WHERE c.status = 'pending' AND catalog.business_change_reviewable(c))
$$;

-- ---- Bildirim ----
ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened', 'rsvp_confirmation_requested',
  'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated', 'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed',
  'transfer_disputed', 'transfer_cancelled', 'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted',
  'report_reviewed', 'booking_deadline', 'nature_alert', 'support_access', 'business_claim', 'business_dispute', 'business_access', 'business_change'));

-- Haber yalnız öneren kişiye ve yalnız hâlâ üyeyse gider.
CREATE FUNCTION catalog.notice_business_change(p_change uuid) RETURNS TABLE (user_id uuid, place_id uuid, kind text, status text, place_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT u.id, c.place_id, c.kind, c.status, p.name
    FROM catalog.business_change c
    JOIN catalog.place p ON p.id = c.place_id
    JOIN identity.app_user u ON u.id = c.proposed_by_user_id AND u.status = 'active'
    JOIN catalog.place_member m ON m.place_id = c.place_id AND m.user_id = u.id AND m.revoked_at IS NULL
   WHERE c.id = p_change
$$;

DROP TRIGGER outbox_admin_event ON platform.outbox;
CREATE TRIGGER outbox_admin_event BEFORE INSERT ON platform.outbox FOR EACH ROW
  WHEN (current_user = 'app_admin' AND NEW.event_type <> ALL (ARRAY['place.published', 'place.unpublished', 'place.location_changed', 'media.uploaded',
        'business.claim_decided', 'business.claim_disputed', 'business.access_ended', 'business.change_decided']))
  EXECUTE FUNCTION platform.trg_outbox_admin_event();

-- ---- Saklama ve silme ----
CREATE OR REPLACE FUNCTION media.document_in_use(p_media uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM catalog.license l WHERE l.evidence_media_id = p_media AND l.superseded_at IS NULL)
      OR EXISTS (SELECT 1 FROM catalog.report r WHERE r.official_evidence_media_id = p_media AND r.resolved_at IS NULL)
      OR EXISTS (SELECT 1 FROM media.media m WHERE m.rights_document_media_id = p_media AND m.deleted_at IS NULL AND m.state <> 'rejected')
      OR EXISTS (SELECT 1 FROM catalog.business_claim_document d JOIN catalog.business_claim c ON c.id = d.claim_id
                  WHERE d.media_id = p_media AND (c.status IN ('draft', 'submitted', 'info_requested')
                    OR (c.status = 'approved' AND EXISTS (SELECT 1 FROM catalog.place_member m WHERE m.claim_id = c.id AND m.revoked_at IS NULL))))
      OR EXISTS (SELECT 1 FROM catalog.business_change b WHERE b.media_id = p_media AND b.status IN ('pending', 'accepted'))
$$;

-- Öneri hangi yolla silinirse silinsin dosyası da kalkar; yalnız kabul edilen fotoğraf tesisindir ve kalır (DAT-02).
CREATE FUNCTION catalog.trg_business_change_file_expires() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.media_id IS NOT NULL AND NOT (OLD.kind = 'photo' AND OLD.status = 'accepted') THEN
    UPDATE media.media m SET deleted_at = now(), updated_at = now(), version = m.version + 1 WHERE m.id = OLD.media_id AND m.deleted_at IS NULL;
  END IF;
  RETURN OLD;
END
$$;
CREATE TRIGGER business_change_file_expires BEFORE DELETE ON catalog.business_change FOR EACH ROW EXECUTE FUNCTION catalog.trg_business_change_file_expires();

ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0095;
CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step IS DISTINCT FROM 'business_change' THEN
    RETURN platform.retention_step_0095(p_step, p_batch);
  END IF;
  IF p_batch IS NULL OR p_batch < 1 OR p_batch > 5000 THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  DELETE FROM catalog.business_change c
   USING (SELECT x.id FROM catalog.business_change x LEFT JOIN media.media m ON m.id = x.media_id
           WHERE (x.status IN ('rejected', 'withdrawn') AND x.closed_at < now() - interval '90 days')
              OR (x.status = 'accepted' AND x.closed_at < now() - interval '1 year')
              -- Tamamlanmamış yükleme ve taramada reddedilen dosya karar beklemez.
              OR (x.status = 'pending' AND x.media_id IS NOT NULL AND m.uploaded_at IS NULL AND m.upload_expires_at < now() - interval '1 day')
              OR (x.status = 'pending' AND x.media_id IS NOT NULL AND (m.state = 'rejected' OR m.deleted_at IS NOT NULL) AND x.created_at < now() - interval '90 days')
           ORDER BY x.id LIMIT p_batch FOR UPDATE OF x SKIP LOCKED) d
   WHERE c.id = d.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt', 'waitlist_removed', 'support_deletion', 'settlement_link',
    'report_personal', 'consent_record', 'evidence_file', 'waitlist_stale',
    'place_contact', 'deletion_record', 'retention_record', 'business_claim', 'place_member', 'business_change']::text[]
$$;

-- Veri dökümü (ACC-06): kişinin önerileri.
ALTER FUNCTION identity.data_export_document(uuid) RENAME TO data_export_document_v4;
CREATE FUNCTION identity.data_export_document(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $$
  SELECT identity.data_export_document_v4(p_user) || jsonb_build_object(
    'businessChanges', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('placeId', c.place_id, 'kind', c.kind, 'fields', c.fields, 'alt', c.alt_text, 'docType', c.doc_type, 'note', c.note,
               'status', c.status, 'rejectCode', c.reject_code, 'message', c.message, 'createdAt', c.created_at, 'closedAt', c.closed_at) ORDER BY c.id)
        FROM catalog.business_change c WHERE c.proposed_by_user_id = p_user), '[]'::jsonb));
$$;

-- migrate:down
DROP FUNCTION identity.data_export_document(uuid);
ALTER FUNCTION identity.data_export_document_v4(uuid) RENAME TO data_export_document;
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt', 'waitlist_removed', 'support_deletion', 'settlement_link',
    'report_personal', 'consent_record', 'evidence_file', 'waitlist_stale',
    'place_contact', 'deletion_record', 'retention_record', 'business_claim', 'place_member']::text[]
$$;
DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0095(text, integer) RENAME TO retention_step;
DROP TRIGGER outbox_admin_event ON platform.outbox;
CREATE TRIGGER outbox_admin_event BEFORE INSERT ON platform.outbox FOR EACH ROW
  WHEN (current_user = 'app_admin' AND NEW.event_type <> ALL (ARRAY['place.published', 'place.unpublished', 'place.location_changed', 'media.uploaded',
        'business.claim_decided', 'business.claim_disputed', 'business.access_ended']))
  EXECUTE FUNCTION platform.trg_outbox_admin_event();
DELETE FROM notifications.notification WHERE type = 'business_change';
ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened', 'rsvp_confirmation_requested',
  'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated', 'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed',
  'transfer_disputed', 'transfer_cancelled', 'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted',
  'report_reviewed', 'booking_deadline', 'nature_alert', 'support_access', 'business_claim', 'business_dispute', 'business_access'));
CREATE OR REPLACE FUNCTION media.document_in_use(p_media uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM catalog.license l WHERE l.evidence_media_id = p_media AND l.superseded_at IS NULL)
      OR EXISTS (SELECT 1 FROM catalog.report r WHERE r.official_evidence_media_id = p_media AND r.resolved_at IS NULL)
      OR EXISTS (SELECT 1 FROM media.media m WHERE m.rights_document_media_id = p_media AND m.deleted_at IS NULL AND m.state <> 'rejected')
      OR EXISTS (SELECT 1 FROM catalog.business_claim_document d JOIN catalog.business_claim c ON c.id = d.claim_id
                  WHERE d.media_id = p_media AND (c.status IN ('draft', 'submitted', 'info_requested')
                    OR (c.status = 'approved' AND EXISTS (SELECT 1 FROM catalog.place_member m WHERE m.claim_id = c.id AND m.revoked_at IS NULL))))
$$;
DROP FUNCTION catalog.notice_business_change(uuid);
DROP FUNCTION catalog.admin_business_queue();
DROP FUNCTION catalog.admin_decide_business_change(uuid, uuid, integer, text, text[], text, text, text, text, inet);
DROP FUNCTION catalog.admin_business_change(uuid, uuid);
DROP FUNCTION catalog.admin_business_changes(uuid, text, text, uuid, uuid, integer);
DROP FUNCTION catalog.business_withdraw_change(uuid, integer);
DROP FUNCTION catalog.business_cancel_upload(uuid);
DROP FUNCTION catalog.business_propose_file(uuid, uuid, uuid, text, text, text, text, text, text, integer, text);
DROP FUNCTION catalog.business_propose_info(uuid, uuid, jsonb, text);
DROP FUNCTION catalog.business_photo_key(uuid);
DROP FUNCTION catalog.my_business_change(uuid);
DROP FUNCTION catalog.my_business_changes(uuid, text, uuid, integer);
DROP FUNCTION catalog.my_business_place(uuid);
DROP FUNCTION catalog.business_change_view(catalog.business_change, text);
DROP FUNCTION catalog.business_change_live(catalog.business_change);
DROP FUNCTION catalog.business_change_reviewable(catalog.business_change);
DROP FUNCTION catalog.business_change_open(catalog.business_change);
DROP FUNCTION catalog.business_info(uuid);
DROP FUNCTION catalog.business_info_of(jsonb);
DROP FUNCTION catalog.require_place_member(uuid, text[]);
-- Satır tetikleyicisi bekleyen dosyaları işaretler; tablo sonra kalkar.
DELETE FROM catalog.business_change;
DROP TABLE catalog.business_change;
DROP FUNCTION catalog.trg_business_change_file_expires();
UPDATE media.media SET rights_source = 'own', updated_at = now() WHERE rights_source = 'business_declaration';
ALTER TABLE media.media DROP CONSTRAINT media_photo_rights_ck;
ALTER TABLE media.media ADD CONSTRAINT media_photo_rights_ck CHECK (
  kind <> 'place_photo' OR state <> 'clean' OR (rights_source IS NOT NULL AND (rights_source = 'own' OR rights_document_media_id IS NOT NULL)));
ALTER TABLE media.media DROP CONSTRAINT media_rights_source_ck;
ALTER TABLE media.media ADD CONSTRAINT media_rights_source_ck CHECK (rights_source IS NULL OR rights_source IN ('own', 'owner_written_permission', 'licensed'));
