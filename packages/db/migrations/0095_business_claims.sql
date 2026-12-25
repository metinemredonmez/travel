-- 0095 — Firma paneli, dilim 1: işletme başvurusu, belgeleri, kararı ve tesis üyeliği (G-107; Karar 41; docs/58, 41 §3.13).
-- Kontroller: AZ-01, AZ-02, AZ-04, AZ-05, BUS-02, BUS-05, DAT-01, DAT-02, FIL-01, FIL-04, LOG-01, RES-01.
--
-- 1. `business.enabled` bayrağı: bütün firma paneli. Başlangıçta kapalı.
-- 2. `catalog.business_claim`: "bu tesis benim" başvurusu ya da listede olmayan tesisin önerisi. Onaylanana kadar hiçbir yetki vermez.
-- 3. `catalog.place_member`: tesis üyeliği. Kiracı birimi tesistir; tesiste en çok bir etkin sahip, kişi başına bir etkin üyelik.
-- 4. Onay iki bağımsız kanıt ister (belge ve iletişim). Sistemin görebildiği kanıtı burada hesaplarız; yöneticinin sözü yetmez.
--    Sahipli tesiste bugünkü sahibe haber gittikten 7 gün sonra karar verilir; onay eski ekibin tümünü çıkarır.
-- 5. Yükleyen artık yönetici ya da işletme kullanıcısıdır (`media.media.uploader_kind`); yeni tür `business_document` her zaman özeldir.
-- 6. app_api ve app_admin bu tablolara doğrudan erişmez: okuma ve yazma yalnız aktörü oturum bağlamından alan fonksiyonlarla.
--    Satır güvenliği politikasız açıktır: yanlışlıkla verilen bir tablo yetkisi de satır göstermez.
-- 7. Saklama: `business_claim` ve `place_member` adımları (docs/58 §8). Hesap silinince belgeler de silinmek üzere işaretlenir.
-- Alma: yalnız ekler; `media.media` satırları 'admin' yükleyicisiyle kalır.
-- Geri alma: başvurular, üyelikler ve işletme belgelerinin kayıtları silinir (dosyalar `media-sweep` ile depodan kalkar).

-- migrate:up
INSERT INTO platform.feature_flag (key, enabled, description, reason) VALUES
  ('business.enabled', false,
   'Firma paneli (G-107): işletmeler tesisi için başvurur ve bilgisini yönetir. Kapatılınca işletme sayfaları ve uçları durur; üyelikler silinmez.',
   'Başlangıç değeri: kapalı. İşletme sözleşmesi hukuk incelemesini bekliyor.');
INSERT INTO platform.config_version (kind, key, version, value, reason, changed_by_admin_id, changed_at)
SELECT 'flag', key, version, to_jsonb(enabled), reason, updated_by_admin_id, updated_at FROM platform.feature_flag WHERE key = 'business.enabled';

-- ---- Medya: yükleyen işletme kullanıcısı olabilir ----
ALTER TABLE media.media
  ADD COLUMN uploader_kind text NOT NULL DEFAULT 'admin',
  ADD COLUMN uploaded_by_user_id uuid REFERENCES identity.app_user (id) ON DELETE SET NULL,
  ALTER COLUMN uploaded_by_admin_id DROP NOT NULL;
ALTER TABLE media.media
  ADD CONSTRAINT media_uploader_ck CHECK (
    CASE uploader_kind WHEN 'admin' THEN uploaded_by_admin_id IS NOT NULL AND uploaded_by_user_id IS NULL
                       WHEN 'business' THEN uploaded_by_admin_id IS NULL ELSE false END);
ALTER TABLE media.media DROP CONSTRAINT media_kind_ck;
ALTER TABLE media.media ADD CONSTRAINT media_kind_ck CHECK (
  kind IN ('place_photo', 'license_evidence', 'official_notice_evidence', 'rights_document', 'business_document'));
CREATE INDEX media_uploader_user_idx ON media.media (uploaded_by_user_id, created_at) WHERE uploaded_by_user_id IS NOT NULL;

-- ---- Başvuru ----
CREATE TABLE catalog.business_claim (
  id                         uuid        NOT NULL DEFAULT uuidv7(),
  place_id                   uuid        REFERENCES catalog.place (id) ON DELETE CASCADE,
  -- Listede olmayan tesis: ad, kategori, ilçe ve kısa not.
  proposed                   jsonb,
  applicant_user_id          uuid        NOT NULL REFERENCES identity.app_user (id) ON DELETE CASCADE,
  business_name              text        NOT NULL,
  applicant_name             text        NOT NULL,
  applicant_role             text        NOT NULL,
  phone                      text        NOT NULL,
  license_number             text,
  license_number_normalized  text,
  statement                  text,
  status                     text        NOT NULL DEFAULT 'draft',
  submitted_at               timestamptz,
  -- Sahipli tesiste bugünkü sahibe haberin gittiği an; 7 günlük bekleme buradan sayılır.
  owner_notified_at          timestamptz,
  phone_check_result         text,
  phone_check_source         text,
  phone_check_note           text,
  phone_checked_by_admin_id  uuid        REFERENCES identity.admin_user (id),
  phone_checked_at           timestamptz,
  proofs                     text[],
  reject_code                text,
  -- Başvurana gösterilen açıklama; iç not ayrıdır.
  message                    text,
  note                       text,
  decided_by_admin_id        uuid        REFERENCES identity.admin_user (id),
  decided_at                 timestamptz,
  appeal_text                text,
  appealed_at                timestamptz,
  first_decided_by_admin_id  uuid        REFERENCES identity.admin_user (id),
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  version                    integer     NOT NULL DEFAULT 1,
  CONSTRAINT business_claim_pk PRIMARY KEY (id),
  CONSTRAINT business_claim_target_ck CHECK (
    (place_id IS NOT NULL OR proposed IS NOT NULL)
    AND (proposed IS NULL OR (jsonb_typeof(proposed) = 'object' AND pg_column_size(proposed) <= 2048))),
  CONSTRAINT business_claim_text_ck CHECK (
    char_length(business_name) BETWEEN 2 AND 160 AND char_length(applicant_name) BETWEEN 2 AND 120
    AND business_name !~ '[[:cntrl:]]' AND applicant_name !~ '[[:cntrl:]]'
    AND (license_number IS NULL OR (char_length(license_number) BETWEEN 2 AND 60 AND license_number !~ '[[:cntrl:]]'))
    AND (statement IS NULL OR char_length(statement) BETWEEN 1 AND 1000)
    AND (message IS NULL OR char_length(message) BETWEEN 1 AND 1000)
    AND (note IS NULL OR char_length(note) BETWEEN 1 AND 1000)
    AND (appeal_text IS NULL OR char_length(appeal_text) BETWEEN 10 AND 1000)),
  CONSTRAINT business_claim_license_ck CHECK ((license_number IS NULL) = (license_number_normalized IS NULL)),
  CONSTRAINT business_claim_role_ck CHECK (applicant_role IN ('owner', 'manager', 'authorized')),
  CONSTRAINT business_claim_phone_ck CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT business_claim_status_ck CHECK (status IN ('draft', 'submitted', 'info_requested', 'approved', 'rejected', 'withdrawn')),
  CONSTRAINT business_claim_submitted_ck CHECK (status IN ('draft', 'withdrawn') OR submitted_at IS NOT NULL),
  CONSTRAINT business_claim_decided_ck CHECK (
    (status IN ('approved', 'rejected')) = (decided_at IS NOT NULL AND decided_by_admin_id IS NOT NULL)
    AND (status <> 'rejected' OR reject_code IS NOT NULL)
    AND (status <> 'approved' OR (place_id IS NOT NULL AND cardinality(proofs) >= 2))),
  CONSTRAINT business_claim_reject_ck CHECK (reject_code IS NULL OR reject_code IN (
    'not_authorized', 'document_mismatch', 'document_unreadable', 'contact_unconfirmed', 'wrong_place', 'duplicate', 'other')),
  CONSTRAINT business_claim_proofs_ck CHECK (
    proofs IS NULL OR proofs <@ ARRAY['license_match', 'document_reviewed', 'email_domain', 'phone_call']),
  CONSTRAINT business_claim_phone_check_ck CHECK (
    (phone_check_result IS NULL AND phone_check_source IS NULL AND phone_checked_at IS NULL AND phone_checked_by_admin_id IS NULL)
    OR (phone_check_result IN ('confirmed', 'denied', 'unreachable') AND phone_check_source IN ('official_list', 'published_contact')
        AND phone_checked_at IS NOT NULL AND phone_checked_by_admin_id IS NOT NULL)),
  CONSTRAINT business_claim_phone_note_ck CHECK (phone_check_note IS NULL OR char_length(phone_check_note) BETWEEN 1 AND 500),
  -- İtiraza ilk kararı veren kişi bakamaz (AZ-05).
  CONSTRAINT business_claim_appeal_ck CHECK (
    (appealed_at IS NULL) = (appeal_text IS NULL AND first_decided_by_admin_id IS NULL)
    AND (decided_by_admin_id IS NULL OR decided_by_admin_id IS DISTINCT FROM first_decided_by_admin_id)),
  CONSTRAINT business_claim_version_ck CHECK (version >= 1)
);
CREATE UNIQUE INDEX business_claim_open_uq ON catalog.business_claim (applicant_user_id, place_id)
  WHERE status IN ('draft', 'submitted', 'info_requested') AND place_id IS NOT NULL;
CREATE INDEX business_claim_queue_idx ON catalog.business_claim (status, id DESC);
CREATE INDEX business_claim_applicant_idx ON catalog.business_claim (applicant_user_id, id DESC);
CREATE INDEX business_claim_place_idx ON catalog.business_claim (place_id) WHERE place_id IS NOT NULL;
ALTER TABLE catalog.business_claim ENABLE ROW LEVEL SECURITY;

CREATE TABLE catalog.business_claim_document (
  claim_id    uuid        NOT NULL REFERENCES catalog.business_claim (id) ON DELETE CASCADE,
  media_id    uuid        NOT NULL REFERENCES media.media (id),
  doc_type    text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT business_claim_document_pk PRIMARY KEY (claim_id, media_id),
  CONSTRAINT business_claim_document_media_uq UNIQUE (media_id),
  CONSTRAINT business_claim_document_type_ck CHECK (doc_type IN ('license', 'tax_plate', 'signature_circular', 'authorization', 'other'))
);
ALTER TABLE catalog.business_claim_document ENABLE ROW LEVEL SECURITY;

-- ---- Üyelik ----
CREATE TABLE catalog.place_member (
  id                   uuid        NOT NULL DEFAULT uuidv7(),
  place_id             uuid        NOT NULL REFERENCES catalog.place (id) ON DELETE CASCADE,
  user_id              uuid        NOT NULL REFERENCES identity.app_user (id) ON DELETE CASCADE,
  role                 text        NOT NULL,
  claim_id             uuid        REFERENCES catalog.business_claim (id) ON DELETE SET NULL,
  invited_by_user_id   uuid        REFERENCES identity.app_user (id) ON DELETE SET NULL,
  joined_at            timestamptz NOT NULL DEFAULT now(),
  -- Yeni sahip ve yönetici bu ana kadar kimseyi çıkaramaz ve sahipliği devredemez.
  restricted_until     timestamptz NOT NULL DEFAULT now(),
  revoked_at           timestamptz,
  revoke_reason        text,
  revoked_by_user_id   uuid        REFERENCES identity.app_user (id) ON DELETE SET NULL,
  revoked_by_admin_id  uuid        REFERENCES identity.admin_user (id),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  version              integer     NOT NULL DEFAULT 1,
  CONSTRAINT place_member_pk PRIMARY KEY (id),
  CONSTRAINT place_member_role_ck CHECK (role IN ('owner', 'manager', 'editor')),
  CONSTRAINT place_member_revoked_ck CHECK (
    (revoked_at IS NULL) = (revoke_reason IS NULL)
    AND (revoke_reason IS NULL OR revoke_reason IN ('left', 'removed', 'role_changed', 'replaced', 'admin'))
    AND (revoked_at IS NOT NULL OR (revoked_by_user_id IS NULL AND revoked_by_admin_id IS NULL))),
  CONSTRAINT place_member_version_ck CHECK (version >= 1)
);
CREATE UNIQUE INDEX place_member_owner_uq ON catalog.place_member (place_id) WHERE role = 'owner' AND revoked_at IS NULL;
CREATE UNIQUE INDEX place_member_active_uq ON catalog.place_member (place_id, user_id) WHERE revoked_at IS NULL;
CREATE INDEX place_member_user_idx ON catalog.place_member (user_id) WHERE revoked_at IS NULL;
CREATE INDEX place_member_claim_idx ON catalog.place_member (claim_id) WHERE claim_id IS NOT NULL;
ALTER TABLE catalog.place_member ENABLE ROW LEVEL SECURITY;

-- Aktörün bu tesisteki etkin rolü; üye değilse, oturum yoksa ya da tesis yoksa aynı boş sonuç (AZ-04).
CREATE FUNCTION catalog.place_role(p_place uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.role FROM catalog.place_member m
   WHERE m.place_id = p_place AND m.revoked_at IS NULL AND current_setting('app.actor_kind', true) = 'user'
     AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- ---- Başvuranın işlemleri ----
-- Aktörün başvurusunu kilitler. Başkasının başvurusu ile olmayan başvuru aynı yanıtı alır (AZ-04).
CREATE FUNCTION catalog.lock_own_claim(p_claim uuid, p_version integer, p_states text[]) RETURNS catalog.business_claim
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c catalog.business_claim%ROWTYPE;
BEGIN
  SELECT * INTO c FROM catalog.business_claim WHERE id = p_claim AND applicant_user_id = identity.actor_user() FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'claim not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT c.status = ANY (p_states) THEN
    RAISE EXCEPTION 'invalid-state:claim_%', c.status USING ERRCODE = '55000';
  END IF;
  IF p_version IS NOT NULL AND c.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  RETURN c;
END
$$;

CREATE FUNCTION catalog.business_start_claim(p_id uuid, p_place uuid, p_proposed jsonb, p_business_name text, p_applicant_name text,
  p_applicant_role text, p_phone text, p_license_number text, p_license_normalized text, p_statement text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user uuid := identity.actor_user();
BEGIN
  -- Aynı kişinin eşzamanlı başvuruları sıraya girer; sınır aşılamaz (BUS-02, RES-01).
  PERFORM 1 FROM identity.app_user u WHERE u.id = v_user AND u.status = 'active' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  IF p_place IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM catalog.v_published_place v WHERE v.id = p_place) THEN
      RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM catalog.place_member m WHERE m.place_id = p_place AND m.user_id = v_user AND m.revoked_at IS NULL AND m.role = 'owner') THEN
      RAISE EXCEPTION 'invalid-state:already_owner' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM catalog.business_claim c WHERE c.place_id = p_place AND c.applicant_user_id = v_user
                  AND c.status IN ('draft', 'submitted', 'info_requested')) THEN
      RAISE EXCEPTION 'invalid-state:claim_open' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF (SELECT count(*) FROM catalog.business_claim c WHERE c.applicant_user_id = v_user AND c.status IN ('draft', 'submitted', 'info_requested')) >= 5 THEN
    RAISE EXCEPTION 'precondition:claim_limit' USING ERRCODE = '22023';
  END IF;
  INSERT INTO catalog.business_claim (id, place_id, proposed, applicant_user_id, business_name, applicant_name, applicant_role, phone,
      license_number, license_number_normalized, statement)
  VALUES (p_id, p_place, CASE WHEN p_place IS NULL THEN p_proposed END, v_user, p_business_name, p_applicant_name, p_applicant_role, p_phone,
      p_license_number, p_license_normalized, p_statement);
END
$$;

CREATE FUNCTION catalog.business_update_claim(p_claim uuid, p_version integer, p_proposed jsonb, p_business_name text, p_applicant_name text,
  p_applicant_role text, p_phone text, p_license_number text, p_license_normalized text, p_statement text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c catalog.business_claim%ROWTYPE := catalog.lock_own_claim(p_claim, p_version, ARRAY['draft', 'info_requested']);
BEGIN
  UPDATE catalog.business_claim SET
      proposed = CASE WHEN c.place_id IS NULL THEN p_proposed END,
      business_name = p_business_name, applicant_name = p_applicant_name, applicant_role = p_applicant_role, phone = p_phone,
      license_number = p_license_number, license_number_normalized = p_license_normalized, statement = p_statement,
      updated_at = now(), version = version + 1
   WHERE id = c.id;
END
$$;

-- Belge kaydı: dosya karantinaya yazılmadan önce açılır. Yarım kalan yükleme süresi dolunca `media-sweep` ile kapanır.
CREATE FUNCTION catalog.business_add_document(p_claim uuid, p_media uuid, p_type text, p_mime text, p_extension text, p_size integer, p_key text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c catalog.business_claim%ROWTYPE := catalog.lock_own_claim(p_claim, NULL, ARRAY['draft', 'info_requested']);
BEGIN
  IF (SELECT count(*) FROM catalog.business_claim_document d JOIN media.media m ON m.id = d.media_id
       WHERE d.claim_id = c.id AND m.deleted_at IS NULL AND m.state <> 'rejected'
         AND (m.uploaded_at IS NOT NULL OR m.upload_expires_at > now())) >= 6 THEN
    RAISE EXCEPTION 'precondition:document_limit' USING ERRCODE = '22023';
  END IF;
  -- Sil-yükle döngüsüyle disk ve işlemci tüketilemez (RES-01).
  IF (SELECT count(*) FROM media.media m WHERE m.uploaded_by_user_id = c.applicant_user_id AND m.created_at > now() - interval '24 hours') >= 60 THEN
    RAISE EXCEPTION 'precondition:upload_limit' USING ERRCODE = '22023';
  END IF;
  INSERT INTO media.media (id, kind, quarantine_key, uploader_kind, uploaded_by_user_id, place_id, declared_mime, extension, size_bytes, upload_expires_at)
  VALUES (p_media, 'business_document', p_key, 'business', c.applicant_user_id, c.place_id, p_mime, p_extension, p_size, now() + interval '10 minutes');
  INSERT INTO catalog.business_claim_document (claim_id, media_id, doc_type) VALUES (c.id, p_media, p_type);
  UPDATE catalog.business_claim SET updated_at = now() WHERE id = c.id;
END
$$;

-- Dosya karantinada: boyut ve özet gerçekten gelen dosyanınkidir. Yalnız yükleyen ve yalnız bir kez.
CREATE FUNCTION media.finish_user_upload(p_media uuid, p_size integer, p_sha256 bytea) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH done AS (
    UPDATE media.media SET size_bytes = p_size, sha256 = p_sha256, uploaded_at = now(), updated_at = now(), version = version + 1
     WHERE id = p_media AND uploaded_by_user_id = identity.actor_user() AND state = 'pending' AND uploaded_at IS NULL
       AND deleted_at IS NULL AND upload_expires_at > now()
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM done)
$$;

CREATE FUNCTION catalog.business_remove_document(p_claim uuid, p_media uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c catalog.business_claim%ROWTYPE := catalog.lock_own_claim(p_claim, NULL, ARRAY['draft', 'info_requested']);
BEGIN
  DELETE FROM catalog.business_claim_document WHERE claim_id = c.id AND media_id = p_media;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'document not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE media.media SET deleted_at = now(), updated_at = now(), version = version + 1 WHERE id = p_media AND deleted_at IS NULL;
  UPDATE catalog.business_claim SET updated_at = now() WHERE id = c.id;
END
$$;

-- Gönderme: bekleyen dosya yok, en az bir temiz belge var. Dönen değer: haber verilecek bugünkü sahip var mı.
CREATE FUNCTION catalog.business_submit_claim(p_claim uuid, p_version integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c catalog.business_claim%ROWTYPE := catalog.lock_own_claim(p_claim, p_version, ARRAY['draft', 'info_requested']);
  v_owned boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM catalog.business_claim_document d JOIN media.media m ON m.id = d.media_id
              WHERE d.claim_id = c.id AND m.deleted_at IS NULL AND m.state = 'pending' AND (m.uploaded_at IS NOT NULL OR m.upload_expires_at > now())) THEN
    RAISE EXCEPTION 'precondition:document_pending' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM catalog.business_claim_document d JOIN media.media m ON m.id = d.media_id
                  WHERE d.claim_id = c.id AND m.deleted_at IS NULL AND m.state = 'clean') THEN
    RAISE EXCEPTION 'precondition:document_missing' USING ERRCODE = '22023';
  END IF;
  v_owned := EXISTS (SELECT 1 FROM catalog.place_member m WHERE m.place_id = c.place_id AND m.role = 'owner' AND m.revoked_at IS NULL
                        AND m.user_id <> c.applicant_user_id);
  UPDATE catalog.business_claim SET status = 'submitted', submitted_at = now(), message = NULL,
      owner_notified_at = CASE WHEN v_owned THEN coalesce(owner_notified_at, now()) END,
      updated_at = now(), version = version + 1
   WHERE id = c.id;
  RETURN v_owned AND c.owner_notified_at IS NULL;
END
$$;

CREATE FUNCTION catalog.business_withdraw_claim(p_claim uuid, p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c catalog.business_claim%ROWTYPE := catalog.lock_own_claim(p_claim, p_version, ARRAY['draft', 'submitted', 'info_requested']);
BEGIN
  UPDATE catalog.business_claim SET status = 'withdrawn', updated_at = now(), version = version + 1 WHERE id = c.id;
END
$$;

-- İtiraz: karardan sonraki 30 günde bir kez. İlk kararı veren kişi kaydedilir ve yeniden karar veremez.
CREATE FUNCTION catalog.business_appeal_claim(p_claim uuid, p_version integer, p_text text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c catalog.business_claim%ROWTYPE := catalog.lock_own_claim(p_claim, p_version, ARRAY['rejected']);
  v_owned boolean;
BEGIN
  IF c.appealed_at IS NOT NULL THEN
    RAISE EXCEPTION 'invalid-state:appeal_used' USING ERRCODE = '55000';
  END IF;
  IF c.decided_at < now() - interval '30 days' THEN
    RAISE EXCEPTION 'invalid-state:appeal_expired' USING ERRCODE = '55000';
  END IF;
  -- Ret ile itiraz arasında tesis sahiplenmiş olabilir: bekleme süresi o sahip için de işler.
  v_owned := EXISTS (SELECT 1 FROM catalog.place_member m WHERE m.place_id = c.place_id AND m.role = 'owner' AND m.revoked_at IS NULL
                        AND m.user_id <> c.applicant_user_id);
  UPDATE catalog.business_claim SET status = 'submitted', submitted_at = now(), appeal_text = p_text, appealed_at = now(),
      owner_notified_at = CASE WHEN v_owned THEN coalesce(owner_notified_at, now()) END,
      first_decided_by_admin_id = c.decided_by_admin_id, decided_by_admin_id = NULL, decided_at = NULL, reject_code = NULL, message = NULL, proofs = NULL,
      updated_at = now(), version = version + 1
   WHERE id = c.id;
  RETURN v_owned AND c.owner_notified_at IS NULL;
END
$$;

-- ---- Başvuranın ve üyenin okumaları ----
CREATE FUNCTION catalog.claim_documents(p_claim uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'type', d.doc_type, 'sizeBytes', m.size_bytes, 'createdAt', d.created_at,
             'state', CASE WHEN m.state = 'pending' AND m.uploaded_at IS NULL THEN 'uploading' ELSE m.state END,
             'rejectReason', m.reject_reason) ORDER BY d.created_at, m.id), '[]'::jsonb)
    FROM catalog.business_claim_document d JOIN media.media m ON m.id = d.media_id
   WHERE d.claim_id = p_claim AND m.deleted_at IS NULL AND (m.uploaded_at IS NOT NULL OR m.upload_expires_at > now())
$$;

CREATE FUNCTION catalog.my_business_claims(p_claim uuid) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
      'id', c.id, 'status', c.status, 'placeId', c.place_id, 'placeName', p.name, 'districtName', g.district_name, 'provinceName', g.province_name,
      'proposed', c.proposed, 'businessName', c.business_name, 'applicantName', c.applicant_name, 'applicantRole', c.applicant_role,
      'phone', c.phone, 'licenseNumber', c.license_number, 'statement', c.statement,
      -- Yalnız var ya da yok: bugünkü sahibin kim olduğu söylenmez.
      'disputed', c.owner_notified_at IS NOT NULL, 'rejectCode', c.reject_code, 'message', c.message, 'appealText', c.appeal_text,
      'canAppeal', c.status = 'rejected' AND c.appealed_at IS NULL AND c.decided_at >= now() - interval '30 days',
      'submittedAt', c.submitted_at, 'decidedAt', c.decided_at, 'createdAt', c.created_at, 'updatedAt', c.updated_at, 'version', c.version,
      'documents', catalog.claim_documents(c.id))
    FROM catalog.business_claim c
    LEFT JOIN catalog.place p ON p.id = c.place_id
    LEFT JOIN geo.v_district g ON g.id = coalesce(p.district_id, (c.proposed ->> 'districtId')::uuid)
   WHERE c.applicant_user_id = identity.actor_user() AND (p_claim IS NULL OR c.id = p_claim)
   ORDER BY c.id DESC LIMIT 50
$$;

CREATE FUNCTION catalog.my_business_places(p_place uuid) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
      'placeId', p.id, 'name', p.name, 'category', p.category, 'status', p.status, 'suspensionReason', p.suspension_reason,
      'districtName', g.district_name, 'provinceName', g.province_name, 'role', m.role, 'joinedAt', m.joined_at,
      'restrictedUntil', CASE WHEN m.restricted_until > now() THEN m.restricted_until END,
      'licenseState', coalesce(l.verification_status, 'missing'), 'licenseExpiresAt', l.expires_at,
      'coverMediaId', CASE WHEN p.status = 'published' THEN (SELECT pm.media_id FROM catalog.place_media pm WHERE pm.place_id = p.id AND pm.is_cover) END,
      'memberCount', (SELECT count(*) FROM catalog.place_member x WHERE x.place_id = p.id AND x.revoked_at IS NULL))
    FROM catalog.place_member m
    JOIN catalog.place p ON p.id = m.place_id
    LEFT JOIN geo.v_district g ON g.id = p.district_id
    LEFT JOIN catalog.license l ON l.place_id = p.id AND l.superseded_at IS NULL
   WHERE m.user_id = identity.actor_user() AND m.revoked_at IS NULL AND p.status <> 'archived' AND (p_place IS NULL OR p.id = p_place)
   ORDER BY p.name, p.id LIMIT 100
$$;

-- ---- Yönetim ----
-- Sistemin kendi gördüğü işaretler. Site adresi tesisin yayındaki kanalından, e-posta hesabın doğrulanmış adresinden gelir.
CREATE FUNCTION catalog.business_claim_signals(p_claim uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
      'emailDomain', coalesce(u.email_verified_at IS NOT NULL AND split_part(u.email_normalized, '@', 2) NOT IN (
           'gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com', 'yahoo.com', 'icloud.com', 'yandex.com', 'yandex.com.tr', 'mynet.com')
         AND EXISTS (SELECT 1 FROM catalog.contact_channel k WHERE k.place_id = c.place_id AND k.status = 'active' AND k.type = 'website'
                        AND regexp_replace(lower(substring(k.value FROM '^https://([^/:?#]+)')), '^www\.', '') = split_part(u.email_normalized, '@', 2)), false),
      'licenseMatch', c.license_number_normalized IS NOT NULL AND EXISTS (
           SELECT 1 FROM catalog.license l WHERE l.place_id = c.place_id AND l.superseded_at IS NULL AND l.verification_status = 'verified'
              AND l.license_number_normalized = c.license_number_normalized),
      'phoneListed', EXISTS (SELECT 1 FROM catalog.contact_channel k WHERE k.place_id = c.place_id AND k.status = 'active'
              AND k.type IN ('phone', 'whatsapp') AND k.value = c.phone),
      'cleanDocuments', (SELECT count(*) FROM catalog.business_claim_document d JOIN media.media m ON m.id = d.media_id
              WHERE d.claim_id = c.id AND m.state = 'clean' AND m.deleted_at IS NULL))
    FROM catalog.business_claim c JOIN identity.app_user u ON u.id = c.applicant_user_id
   WHERE c.id = p_claim
$$;

CREATE FUNCTION catalog.admin_business_claims(p_session_id uuid, p_status text, p_before uuid, p_limit integer) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM identity.admin_actor_with_role(p_session_id, ARRAY['ops_verifier', 'admin']);
  RETURN QUERY
  SELECT jsonb_build_object('id', c.id, 'status', c.status, 'placeId', c.place_id, 'placeName', coalesce(p.name, c.proposed ->> 'name'),
      'isNewPlace', c.place_id IS NULL, 'disputed', c.owner_notified_at IS NOT NULL, 'appealed', c.appealed_at IS NOT NULL,
      'businessName', c.business_name, 'submittedAt', c.submitted_at, 'decidedAt', c.decided_at, 'createdAt', c.created_at,
      'signals', catalog.business_claim_signals(c.id), 'version', c.version)
    FROM catalog.business_claim c LEFT JOIN catalog.place p ON p.id = c.place_id
   -- Gönderilmemiş başvuru yönetime görünmez.
   WHERE c.status <> 'draft' AND NOT (c.status = 'withdrawn' AND c.submitted_at IS NULL)
     AND (p_status IS NULL OR c.status = p_status) AND (p_before IS NULL OR c.id < p_before)
   ORDER BY c.id DESC LIMIT least(greatest(p_limit, 1), 101);
END
$$;

CREATE FUNCTION catalog.admin_business_claim(p_session_id uuid, p_claim uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_verifier', 'admin']);
  v jsonb;
BEGIN
  SELECT jsonb_build_object('id', c.id, 'status', c.status, 'placeId', c.place_id, 'placeName', p.name, 'placeStatus', p.status,
      'districtName', g.district_name, 'provinceName', g.province_name, 'proposed', c.proposed,
      'businessName', c.business_name, 'applicantName', c.applicant_name, 'applicantRole', c.applicant_role, 'phone', c.phone,
      'applicantEmail', platform.mask_email(u.email_normalized), 'applicantActive', u.status = 'active', 'accountCreatedAt', u.created_at,
      'licenseNumber', c.license_number, 'statement', c.statement, 'signals', catalog.business_claim_signals(c.id),
      'phoneCheck', CASE WHEN c.phone_check_result IS NOT NULL THEN jsonb_build_object('result', c.phone_check_result, 'source', c.phone_check_source,
          'note', c.phone_check_note, 'at', c.phone_checked_at, 'by', a1.display_name) END,
      'listedContacts', (SELECT coalesce(jsonb_agg(jsonb_build_object('type', k.type, 'value', k.value) ORDER BY k.display_order), '[]'::jsonb)
          FROM catalog.contact_channel k WHERE k.place_id = c.place_id AND k.status = 'active' AND k.type IN ('phone', 'whatsapp', 'website')),
      'license', (SELECT jsonb_build_object('type', l.license_type, 'number', l.license_number, 'holderName', l.holder_name, 'status', l.verification_status,
          'expiresAt', l.expires_at) FROM catalog.license l WHERE l.place_id = c.place_id AND l.superseded_at IS NULL),
      'currentOwner', (SELECT jsonb_build_object('email', platform.mask_email(ou.email_normalized), 'since', m.joined_at, 'isApplicant', m.user_id = c.applicant_user_id)
          FROM catalog.place_member m JOIN identity.app_user ou ON ou.id = m.user_id WHERE m.place_id = c.place_id AND m.role = 'owner' AND m.revoked_at IS NULL),
      'ownerNotifiedAt', c.owner_notified_at, 'decidableAt', CASE WHEN c.owner_notified_at IS NOT NULL THEN c.owner_notified_at + interval '7 days' END,
      'otherClaims', (SELECT count(*) FROM catalog.business_claim x WHERE x.id <> c.id AND x.status <> 'draft'
                        AND (x.applicant_user_id = c.applicant_user_id OR x.place_id = c.place_id)),
      'proofs', to_jsonb(c.proofs), 'rejectCode', c.reject_code, 'message', c.message, 'note', c.note,
      'decidedBy', a2.display_name, 'decidedAt', c.decided_at, 'appealText', c.appeal_text, 'appealedAt', c.appealed_at,
      -- İtiraza ilk kararı veren bakamaz; ekran düğmeyi buna göre gösterir, kuralı karar fonksiyonu uygular.
      'canDecide', c.status = 'submitted' AND c.first_decided_by_admin_id IS DISTINCT FROM v_actor
                   AND identity.admin_still_has_role(v_actor, ARRAY['ops_verifier']),
      'submittedAt', c.submitted_at, 'createdAt', c.created_at, 'version', c.version, 'documents', catalog.claim_documents(c.id))
    INTO v
    FROM catalog.business_claim c
    JOIN identity.app_user u ON u.id = c.applicant_user_id
    LEFT JOIN catalog.place p ON p.id = c.place_id
    LEFT JOIN geo.v_district g ON g.id = coalesce(p.district_id, (c.proposed ->> 'districtId')::uuid)
    LEFT JOIN identity.admin_user a1 ON a1.id = c.phone_checked_by_admin_id
    LEFT JOIN identity.admin_user a2 ON a2.id = c.decided_by_admin_id
   WHERE c.id = p_claim AND c.status <> 'draft' AND NOT (c.status = 'withdrawn' AND c.submitted_at IS NULL);
  RETURN v;
END
$$;

CREATE FUNCTION catalog.admin_check_claim_phone(p_session_id uuid, p_claim uuid, p_version integer, p_result text, p_source text, p_note text,
  p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_verifier']);
  c catalog.business_claim%ROWTYPE;
BEGIN
  SELECT * INTO c FROM catalog.business_claim WHERE id = p_claim AND status <> 'draft' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'claim not found' USING ERRCODE = 'P0002';
  END IF;
  IF c.status <> 'submitted' THEN
    RAISE EXCEPTION 'invalid-state:claim_%', c.status USING ERRCODE = '55000';
  END IF;
  IF c.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  UPDATE catalog.business_claim SET phone_check_result = p_result, phone_check_source = p_source, phone_check_note = p_note,
      phone_checked_by_admin_id = v_actor, phone_checked_at = now(), updated_at = now(), version = version + 1
   WHERE id = c.id;
  PERFORM identity.admin_audit(v_actor, 'catalog.business_claim.phone_check', 'business_claim', c.id, 'success', p_note, NULL,
    jsonb_build_object('placeId', c.place_id, 'result', p_result, 'source', p_source), p_request_id, p_peer_ip);
END
$$;

CREATE FUNCTION catalog.admin_decide_business_claim(p_session_id uuid, p_claim uuid, p_version integer, p_action text, p_proofs text[],
  p_reject_code text, p_message text, p_note text, p_place uuid, p_request_id text, p_peer_ip inet)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid;
  c catalog.business_claim%ROWTYPE;
  v_place uuid;
  v_signals jsonb;
  v_owner catalog.place_member%ROWTYPE;
  v_removed integer := 0;
  v_disputes uuid[];
BEGIN
  IF p_action NOT IN ('approve', 'reject', 'request_info') THEN
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  -- Yetki veren karar taze doğrulama ister (AUT-05).
  v_actor := CASE p_action WHEN 'approve' THEN identity.admin_actor_reauthenticated(p_session_id, ARRAY['ops_verifier'])
                           ELSE identity.admin_actor_with_role(p_session_id, ARRAY['ops_verifier']) END;
  -- Kilit sırası her yerde tesis → başvuru: iki başvuru aynı anda onaylanamaz.
  SELECT coalesce(x.place_id, p_place) INTO v_place FROM catalog.business_claim x WHERE x.id = p_claim AND x.status <> 'draft';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'claim not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_place IS NOT NULL THEN
    PERFORM 1 FROM catalog.place p WHERE p.id = v_place FOR UPDATE;
  END IF;
  SELECT * INTO c FROM catalog.business_claim WHERE id = p_claim FOR UPDATE;
  IF c.status <> 'submitted' THEN
    RAISE EXCEPTION 'invalid-state:claim_%', c.status USING ERRCODE = '55000';
  END IF;
  IF c.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF p_action <> 'request_info' AND c.first_decided_by_admin_id = v_actor THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'request_info' THEN
    IF p_message IS NULL THEN
      RAISE EXCEPTION 'precondition:message_required' USING ERRCODE = '22023';
    END IF;
    UPDATE catalog.business_claim SET status = 'info_requested', message = p_message, note = p_note, updated_at = now(), version = version + 1 WHERE id = c.id;
  ELSIF p_action = 'reject' THEN
    IF p_reject_code IS NULL THEN
      RAISE EXCEPTION 'precondition:reason_required' USING ERRCODE = '22023';
    END IF;
    UPDATE catalog.business_claim SET status = 'rejected', reject_code = p_reject_code, message = p_message, note = p_note, proofs = NULL,
        decided_by_admin_id = v_actor, decided_at = now(), updated_at = now(), version = version + 1 WHERE id = c.id;
  ELSE
    IF v_place IS NULL THEN
      RAISE EXCEPTION 'precondition:place_required' USING ERRCODE = '22023';
    END IF;
    IF c.place_id IS NOT NULL AND p_place IS NOT NULL AND p_place <> c.place_id THEN
      RAISE EXCEPTION 'precondition:place_mismatch' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM catalog.place p WHERE p.id = v_place AND p.status <> 'archived') THEN
      RAISE EXCEPTION 'precondition:place_missing' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM identity.app_user u WHERE u.id = c.applicant_user_id AND u.status = 'active' FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid-state:applicant_inactive' USING ERRCODE = '55000';
    END IF;
    -- Yeni tesiste işaretler bağlanan tesise göre hesaplanır.
    IF c.place_id IS NULL THEN
      UPDATE catalog.business_claim SET place_id = v_place WHERE id = c.id;
    END IF;
    v_signals := catalog.business_claim_signals(c.id);
    IF p_proofs IS NULL OR NOT (p_proofs && ARRAY['license_match', 'document_reviewed']) OR NOT (p_proofs && ARRAY['email_domain', 'phone_call'])
       OR ('license_match' = ANY (p_proofs) AND NOT (v_signals ->> 'licenseMatch')::boolean)
       OR ('document_reviewed' = ANY (p_proofs) AND (v_signals ->> 'cleanDocuments')::integer = 0)
       OR ('email_domain' = ANY (p_proofs) AND NOT (v_signals ->> 'emailDomain')::boolean)
       OR ('phone_call' = ANY (p_proofs) AND c.phone_check_result IS DISTINCT FROM 'confirmed') THEN
      RAISE EXCEPTION 'precondition:proofs' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_owner FROM catalog.place_member m WHERE m.place_id = v_place AND m.role = 'owner' AND m.revoked_at IS NULL FOR UPDATE;
    IF v_owner.id IS NOT NULL AND v_owner.user_id = c.applicant_user_id THEN
      RAISE EXCEPTION 'invalid-state:already_owner' USING ERRCODE = '55000';
    END IF;
    IF v_owner.id IS NOT NULL AND (c.owner_notified_at IS NULL OR c.owner_notified_at > now() - interval '7 days') THEN
      RAISE EXCEPTION 'precondition:owner_wait' USING ERRCODE = '22023';
    END IF;
    -- El değiştiren tesiste eski ekibin tümü çıkar: eski sahibin eklediği hesap içeride kalmaz. Aynı kişinin eski üyeliği de kapanır.
    UPDATE catalog.place_member m SET revoked_at = now(), revoke_reason = 'replaced', revoked_by_admin_id = v_actor, updated_at = now(), version = m.version + 1
     WHERE m.place_id = v_place AND m.revoked_at IS NULL AND (v_owner.id IS NOT NULL OR m.user_id = c.applicant_user_id);
    GET DIAGNOSTICS v_removed = ROW_COUNT;
    INSERT INTO catalog.place_member (place_id, user_id, role, claim_id, restricted_until)
    VALUES (v_place, c.applicant_user_id, 'owner', c.id, now() + interval '7 days');
    -- Aynı tesis için bekleyen öbür başvurular artık itirazdır: yeni sahip bekleme süresini baştan alır.
    WITH others AS (
      UPDATE catalog.business_claim x SET owner_notified_at = now(), updated_at = now(), version = x.version + 1
       WHERE x.place_id = v_place AND x.id <> c.id AND x.applicant_user_id <> c.applicant_user_id AND x.status IN ('submitted', 'info_requested')
      RETURNING x.id)
    SELECT array_agg(id) INTO v_disputes FROM others;
    UPDATE catalog.business_claim SET status = 'approved', proofs = p_proofs, reject_code = NULL, message = p_message, note = p_note,
        decided_by_admin_id = v_actor, decided_at = now(), updated_at = now(), version = version + 1 WHERE id = c.id;
  END IF;

  PERFORM identity.admin_audit(v_actor, 'catalog.business_claim.' || p_action, 'business_claim', c.id, 'success', p_note,
    jsonb_build_object('status', 'submitted', 'ownerMemberId', v_owner.id),
    jsonb_build_object('placeId', v_place, 'proofs', p_proofs, 'rejectCode', p_reject_code, 'removedMembers', v_removed), p_request_id, p_peer_ip);
  RETURN jsonb_build_object('outcome', p_action, 'placeId', v_place, 'replacedUserId', v_owner.user_id, 'disputes', coalesce(to_jsonb(v_disputes), '[]'::jsonb));
END
$$;

CREATE FUNCTION catalog.admin_place_members(p_session_id uuid, p_place uuid, p_state text, p_before uuid, p_limit integer) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM identity.admin_actor_with_role(p_session_id, ARRAY['ops_verifier', 'admin']);
  RETURN QUERY
  SELECT jsonb_build_object('id', m.id, 'placeId', m.place_id, 'placeName', p.name, 'placeStatus', p.status, 'role', m.role,
      'email', platform.mask_email(u.email_normalized), 'claimId', m.claim_id, 'joinedAt', m.joined_at, 'revokedAt', m.revoked_at,
      'revokeReason', m.revoke_reason, 'version', m.version)
    FROM catalog.place_member m JOIN catalog.place p ON p.id = m.place_id JOIN identity.app_user u ON u.id = m.user_id
   WHERE (p_place IS NULL OR m.place_id = p_place) AND (p_before IS NULL OR m.id < p_before)
     AND (p_state IS NULL OR (p_state = 'active') = (m.revoked_at IS NULL))
   ORDER BY m.id DESC LIMIT least(greatest(p_limit, 1), 101);
END
$$;

-- Üyeliğin yönetimce kaldırılması. Sahip kaldırılınca ekibin tümü çıkar; tesis yeniden başvuruya açılır.
CREATE FUNCTION catalog.admin_revoke_place_member(p_session_id uuid, p_member uuid, p_version integer, p_reason text, p_request_id text, p_peer_ip inet)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_reauthenticated(p_session_id, ARRAY['admin']);
  v_place uuid;
  m catalog.place_member%ROWTYPE;
  v_removed integer;
BEGIN
  SELECT place_id INTO v_place FROM catalog.place_member WHERE id = p_member;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'member not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM catalog.place p WHERE p.id = v_place FOR UPDATE;
  SELECT * INTO m FROM catalog.place_member WHERE id = p_member FOR UPDATE;
  IF m.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'invalid-state:member_revoked' USING ERRCODE = '55000';
  END IF;
  IF m.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  UPDATE catalog.place_member x SET revoked_at = now(), revoke_reason = 'admin', revoked_by_admin_id = v_actor, updated_at = now(), version = x.version + 1
   WHERE x.place_id = v_place AND x.revoked_at IS NULL AND (x.id = m.id OR m.role = 'owner');
  GET DIAGNOSTICS v_removed = ROW_COUNT;
  PERFORM identity.admin_audit(v_actor, 'catalog.place_member.revoke', 'place_member', m.id, 'success', p_reason,
    jsonb_build_object('role', m.role), jsonb_build_object('placeId', v_place, 'removedMembers', v_removed), p_request_id, p_peer_ip);
  RETURN jsonb_build_object('placeId', v_place, 'userId', m.user_id, 'removed', v_removed);
END
$$;

-- ---- Bildirim ----
ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened', 'rsvp_confirmation_requested',
  'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated', 'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed',
  'transfer_disputed', 'transfer_cancelled', 'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted',
  'report_reviewed', 'booking_deadline', 'nature_alert', 'support_access', 'business_claim', 'business_dispute', 'business_access'));

-- Alıcılar işin çalıştığı anda hesaplanır: kapanmış hesap haber almaz.
CREATE FUNCTION catalog.notice_business_claim(p_claim uuid) RETURNS TABLE (applicant_user_id uuid, owner_user_id uuid, status text, place_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT u.id, (SELECT m.user_id FROM catalog.place_member m WHERE m.place_id = c.place_id AND m.role = 'owner' AND m.revoked_at IS NULL
                   AND m.user_id <> c.applicant_user_id), c.status, coalesce(p.name, c.proposed ->> 'name')
    FROM catalog.business_claim c
    LEFT JOIN identity.app_user u ON u.id = c.applicant_user_id AND u.status = 'active'
    LEFT JOIN catalog.place p ON p.id = c.place_id
   WHERE c.id = p_claim
$$;
CREATE FUNCTION catalog.notice_place_name(p_place uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT name FROM catalog.place WHERE id = p_place
$$;

DROP TRIGGER outbox_admin_event ON platform.outbox;
CREATE TRIGGER outbox_admin_event BEFORE INSERT ON platform.outbox FOR EACH ROW
  WHEN (current_user = 'app_admin' AND NEW.event_type <> ALL (ARRAY['place.published', 'place.unpublished', 'place.location_changed', 'media.uploaded',
        'business.claim_decided', 'business.claim_disputed', 'business.access_ended']))
  EXECUTE FUNCTION platform.trg_outbox_admin_event();

-- ---- Saklama ve silme ----
-- Sonuçlanmamış başvurunun ve süren üyeliğin belgesi dayanaktır.
CREATE OR REPLACE FUNCTION media.document_in_use(p_media uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM catalog.license l WHERE l.evidence_media_id = p_media AND l.superseded_at IS NULL)
      OR EXISTS (SELECT 1 FROM catalog.report r WHERE r.official_evidence_media_id = p_media AND r.resolved_at IS NULL)
      OR EXISTS (SELECT 1 FROM media.media m WHERE m.rights_document_media_id = p_media AND m.deleted_at IS NULL AND m.state <> 'rejected')
      OR EXISTS (SELECT 1 FROM catalog.business_claim_document d JOIN catalog.business_claim c ON c.id = d.claim_id
                  WHERE d.media_id = p_media AND (c.status IN ('draft', 'submitted', 'info_requested')
                    OR (c.status = 'approved' AND EXISTS (SELECT 1 FROM catalog.place_member m WHERE m.claim_id = c.id AND m.revoked_at IS NULL))))
$$;

CREATE FUNCTION catalog.trg_claim_documents_expire() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE media.media m SET deleted_at = now(), updated_at = now(), version = m.version + 1
    FROM catalog.business_claim_document d
   WHERE d.claim_id = OLD.id AND m.id = d.media_id AND m.deleted_at IS NULL;
  RETURN OLD;
END
$$;
-- Başvuru hangi yolla silinirse silinsin (saklama, hesap silme, tesis silme) belgesinin dosyası da kalkar (DAT-02).
CREATE TRIGGER claim_documents_expire BEFORE DELETE ON catalog.business_claim FOR EACH ROW EXECUTE FUNCTION catalog.trg_claim_documents_expire();

ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0093;
CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step IS NULL OR p_step NOT IN ('business_claim', 'place_member') THEN
    RETURN platform.retention_step_0093(p_step, p_batch);
  END IF;
  IF p_batch IS NULL OR p_batch < 1 OR p_batch > 5000 THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  IF p_step = 'business_claim' THEN
    DELETE FROM catalog.business_claim c
     USING (SELECT x.id FROM catalog.business_claim x
             WHERE (x.status IN ('draft', 'info_requested', 'withdrawn') AND x.updated_at < now() - interval '90 days')
                OR (x.status = 'rejected' AND x.decided_at < now() - interval '90 days')
                OR (x.status = 'approved' AND x.decided_at < now() - interval '1 year'
                    AND NOT EXISTS (SELECT 1 FROM catalog.place_member m WHERE m.claim_id = x.id
                                       AND (m.revoked_at IS NULL OR m.revoked_at > now() - interval '1 year')))
             ORDER BY x.id LIMIT p_batch FOR UPDATE SKIP LOCKED) d
     WHERE c.id = d.id;
  ELSE
    DELETE FROM catalog.place_member m
     USING (SELECT x.id FROM catalog.place_member x WHERE x.revoked_at < now() - interval '2 years'
             ORDER BY x.revoked_at LIMIT p_batch FOR UPDATE SKIP LOCKED) d
     WHERE m.id = d.id;
  END IF;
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
    'place_contact', 'deletion_record', 'retention_record', 'business_claim', 'place_member']::text[]
$$;

-- Veri dökümü (ACC-06): başvurular ve üyelikler.
ALTER FUNCTION identity.data_export_document(uuid) RENAME TO data_export_document_v3;
CREATE FUNCTION identity.data_export_document(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $$
  SELECT identity.data_export_document_v3(p_user) || jsonb_build_object(
    'businessClaims', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('placeId', c.place_id, 'proposed', c.proposed, 'businessName', c.business_name, 'applicantName', c.applicant_name,
               'applicantRole', c.applicant_role, 'phone', c.phone, 'licenseNumber', c.license_number, 'statement', c.statement, 'status', c.status,
               'rejectCode', c.reject_code, 'message', c.message, 'appealText', c.appeal_text, 'submittedAt', c.submitted_at, 'decidedAt', c.decided_at,
               'documents', catalog.claim_documents(c.id), 'createdAt', c.created_at) ORDER BY c.id)
        FROM catalog.business_claim c WHERE c.applicant_user_id = p_user), '[]'::jsonb),
    'placeMemberships', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('placeId', m.place_id, 'role', m.role, 'joinedAt', m.joined_at, 'revokedAt', m.revoked_at,
               'revokeReason', m.revoke_reason) ORDER BY m.id)
        FROM catalog.place_member m WHERE m.user_id = p_user), '[]'::jsonb));
$$;

-- migrate:down
DROP FUNCTION identity.data_export_document(uuid);
ALTER FUNCTION identity.data_export_document_v3(uuid) RENAME TO data_export_document;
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
    'place_contact', 'deletion_record', 'retention_record']::text[]
$$;
DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0093(text, integer) RENAME TO retention_step;
DROP TRIGGER outbox_admin_event ON platform.outbox;
CREATE TRIGGER outbox_admin_event BEFORE INSERT ON platform.outbox FOR EACH ROW
  WHEN (current_user = 'app_admin' AND NEW.event_type <> ALL (ARRAY['place.published', 'place.unpublished', 'place.location_changed', 'media.uploaded']))
  EXECUTE FUNCTION platform.trg_outbox_admin_event();
DELETE FROM notifications.notification WHERE type IN ('business_claim', 'business_dispute', 'business_access');
ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened', 'rsvp_confirmation_requested',
  'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated', 'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed',
  'transfer_disputed', 'transfer_cancelled', 'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted',
  'report_reviewed', 'booking_deadline', 'nature_alert', 'support_access'));
CREATE OR REPLACE FUNCTION media.document_in_use(p_media uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM catalog.license l WHERE l.evidence_media_id = p_media AND l.superseded_at IS NULL)
      OR EXISTS (SELECT 1 FROM catalog.report r WHERE r.official_evidence_media_id = p_media AND r.resolved_at IS NULL)
      OR EXISTS (SELECT 1 FROM media.media m WHERE m.rights_document_media_id = p_media AND m.deleted_at IS NULL AND m.state <> 'rejected')
$$;
DROP FUNCTION catalog.notice_place_name(uuid);
DROP FUNCTION catalog.notice_business_claim(uuid);
DROP FUNCTION catalog.admin_revoke_place_member(uuid, uuid, integer, text, text, inet);
DROP FUNCTION catalog.admin_place_members(uuid, uuid, text, uuid, integer);
DROP FUNCTION catalog.admin_decide_business_claim(uuid, uuid, integer, text, text[], text, text, text, uuid, text, inet);
DROP FUNCTION catalog.admin_check_claim_phone(uuid, uuid, integer, text, text, text, text, inet);
DROP FUNCTION catalog.admin_business_claim(uuid, uuid);
DROP FUNCTION catalog.admin_business_claims(uuid, text, uuid, integer);
DROP FUNCTION catalog.business_claim_signals(uuid);
DROP FUNCTION catalog.my_business_places(uuid);
DROP FUNCTION catalog.my_business_claims(uuid);
DROP FUNCTION catalog.claim_documents(uuid);
DROP FUNCTION catalog.business_appeal_claim(uuid, integer, text);
DROP FUNCTION catalog.business_withdraw_claim(uuid, integer);
DROP FUNCTION catalog.business_submit_claim(uuid, integer);
DROP FUNCTION catalog.business_remove_document(uuid, uuid);
DROP FUNCTION media.finish_user_upload(uuid, integer, bytea);
DROP FUNCTION catalog.business_add_document(uuid, uuid, text, text, text, integer, text);
DROP FUNCTION catalog.business_update_claim(uuid, integer, jsonb, text, text, text, text, text, text, text);
DROP FUNCTION catalog.business_start_claim(uuid, uuid, jsonb, text, text, text, text, text, text, text);
DROP FUNCTION catalog.lock_own_claim(uuid, integer, text[]);
DROP FUNCTION catalog.place_role(uuid);
DROP TABLE catalog.place_member;
DROP TABLE catalog.business_claim_document;
DROP TABLE catalog.business_claim;
DROP FUNCTION catalog.trg_claim_documents_expire();
-- Kaydı kalan dosyanın sahibi bilinemez: işletme satırları gider, dosyalarını `media-sweep` sahipsiz dosya olarak kaldırır.
DELETE FROM media.media WHERE uploader_kind = 'business';
DROP INDEX media.media_uploader_user_idx;
ALTER TABLE media.media DROP CONSTRAINT media_kind_ck;
ALTER TABLE media.media ADD CONSTRAINT media_kind_ck CHECK (
  kind IN ('place_photo', 'license_evidence', 'official_notice_evidence', 'rights_document'));
ALTER TABLE media.media DROP CONSTRAINT media_uploader_ck;
ALTER TABLE media.media ALTER COLUMN uploaded_by_admin_id SET NOT NULL, DROP COLUMN uploaded_by_user_id, DROP COLUMN uploader_kind;
ALTER TABLE platform.config_version DISABLE TRIGGER config_version_immutable;
DELETE FROM platform.config_version WHERE key = 'business.enabled';
ALTER TABLE platform.config_version ENABLE TRIGGER config_version_immutable;
DELETE FROM platform.feature_flag WHERE key = 'business.enabled';
