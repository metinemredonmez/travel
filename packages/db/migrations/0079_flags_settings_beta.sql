-- Bayraklar, ayarlar, sıralama sürümleri ve kapalı beta (ADM-09, ACC-03; panel A-10, A-11, A-12).
-- Kontroller: AUT-03, AZ-05, BUS-01, BUS-02, INP-01, LOG-01, LOG-02, RES-01; P1: SES-03.
--
-- 1. Bayrak ve ayar: her değişiklik sürüm, kişi ve gerekçeyle `platform.config_version`'a yazılır; satır değişmez ve silinmez.
--    Önceki sürüme dönmek, eski değerle yeni bir sürüm yazmaktır. 41'deki iki ayrı geçmiş tablosu yerine tek tablo: anahtar
--    kümeleri ayrık, okuma ve geri dönüş aynı.
-- 2. Sıralama: taslak sürümü bir yönetici açar; etkinleştirme beklenen etkin sürümü, gerekçeyi ve yeniden doğrulamayı ister.
--    Emekli sürüm yeniden etkinleşebilir (tek adımda geri dönüş).
-- 3. Davet kodu: kodun kendisi hiçbir yere yazılmaz; HMAC'i ve dört harflik öneki durur.
-- 4. Bekleme listesi: panel yalnız maskeli adresi görür. Daveti yönetici başlatır; kodu ve e-postayı worker yazar, yani ne
--    adres ne kod panel sürecine uğrar. Çıkarılan kayıt 12 ay sonra silinir (Varsayım; 41 §15).
-- 5. Davet zorunluluğu bayrakla kalkınca açılan hesap `signup_via = 'open'` taşır.

-- migrate:up
-- ---- 1. Bayrak ve ayar ----
INSERT INTO platform.feature_flag (key, enabled, description, reason) VALUES
  ('beta.invite_required', true,
   'Yeni hesap yalnız geçerli davet koduyla açılır (ACC-03). Kapatılınca kayıt herkese açılır.',
   'Başlangıç değeri: kapalı beta (ACC-03).');

CREATE TABLE platform.setting (
  key                 text        NOT NULL,
  value               jsonb       NOT NULL,
  description         text        NOT NULL,
  version             integer     NOT NULL DEFAULT 1,
  reason              text        NOT NULL,
  updated_by_admin_id uuid        REFERENCES identity.admin_user (id),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT setting_pk PRIMARY KEY (key),
  CONSTRAINT setting_key_ck CHECK (key ~ '^[a-z0-9_.]{3,60}$'),
  CONSTRAINT setting_value_ck CHECK (jsonb_typeof(value) = 'object' AND octet_length(value::text) <= 4096),
  CONSTRAINT setting_description_ck CHECK (char_length(description) BETWEEN 3 AND 300),
  CONSTRAINT setting_reason_ck CHECK (char_length(reason) BETWEEN 10 AND 500),
  CONSTRAINT setting_version_ck CHECK (version >= 1),
  CONSTRAINT setting_actor_ck CHECK (version = 1 OR updated_by_admin_id IS NOT NULL)
);
INSERT INTO platform.setting (key, value, description, reason) VALUES
  ('rate_limits', '{}', 'İstek sınırları: yalnız koddaki varsayılandan farklı olan sınıflar yazılır.', 'Başlangıç değeri: koddaki varsayılanlar.'),
  ('radar.result_limits', '{"anonymousMax": 5, "defaultLimit": 8}', 'Radar sonuç sayısı: üye olmayan en çok, istenmezse varsayılan.', 'Başlangıç değeri: PRD RAD-01 AC3.'),
  ('client.min_versions', '{"ios": null, "android": null}', 'Desteklenen en eski mobil sürüm; altındaki sürüm güncelleme ekranı görür.', 'Başlangıç değeri: sınır yok.');

CREATE TABLE platform.config_version (
  id                  uuid        NOT NULL DEFAULT uuidv7(),
  kind                text        NOT NULL,
  key                 text        NOT NULL,
  version             integer     NOT NULL,
  value               jsonb       NOT NULL,
  reason              text        NOT NULL,
  changed_by_admin_id uuid        REFERENCES identity.admin_user (id),
  changed_at          timestamptz NOT NULL DEFAULT now(),
  rolled_back_from    uuid        REFERENCES platform.config_version (id),
  CONSTRAINT config_version_pk PRIMARY KEY (id),
  CONSTRAINT config_version_key_uq UNIQUE (key, version),
  CONSTRAINT config_version_kind_ck CHECK (kind IN ('flag', 'setting')),
  CONSTRAINT config_version_value_ck CHECK (jsonb_typeof(value) = CASE kind WHEN 'flag' THEN 'boolean' ELSE 'object' END),
  CONSTRAINT config_version_reason_ck CHECK (char_length(reason) BETWEEN 10 AND 500)
);
INSERT INTO platform.config_version (kind, key, version, value, reason, changed_by_admin_id, changed_at)
SELECT 'flag', key, version, to_jsonb(enabled), reason, updated_by_admin_id, updated_at FROM platform.feature_flag
UNION ALL
SELECT 'setting', key, version, value, reason, updated_by_admin_id, updated_at FROM platform.setting;

-- Geçmiş satırı değişmez ve silinmez (LOG-01): sahip rolündeki bir hata da geçmişi bozamaz.
CREATE FUNCTION platform.trg_config_version_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'config history is append-only' USING ERRCODE = '55000';
END
$$;
CREATE TRIGGER config_version_immutable BEFORE UPDATE OR DELETE ON platform.config_version
  FOR EACH ROW EXECUTE FUNCTION platform.trg_config_version_immutable();

-- Ortak yazma: satır kilitlenir, sürüm karşılaştırılır, yeni sürüm ve geçmiş aynı transaction'da (BUS-02).
CREATE FUNCTION platform.apply_config(p_actor uuid, p_kind text, p_key text, p_value jsonb, p_reason text, p_version integer, p_from uuid,
  p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid := uuidv7();
  v_old jsonb;
  v_version integer;
BEGIN
  IF p_kind = 'flag' THEN
    SELECT to_jsonb(f.enabled), f.version INTO v_old, v_version FROM platform.feature_flag f WHERE f.key = p_key FOR UPDATE;
  ELSIF p_kind = 'setting' THEN
    SELECT s.value, s.version INTO v_old, v_version FROM platform.setting s WHERE s.key = p_key FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'unknown kind' USING ERRCODE = '22023';
  END IF;
  IF v_version IS NULL THEN
    RAISE EXCEPTION 'config key not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_version IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF v_old = p_value THEN
    RAISE EXCEPTION 'precondition:unchanged' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform.config_version (id, kind, key, version, value, reason, changed_by_admin_id, rolled_back_from)
  VALUES (v_id, p_kind, p_key, v_version + 1, p_value, p_reason, p_actor, p_from);
  IF p_kind = 'flag' THEN
    UPDATE platform.feature_flag SET enabled = (p_value = 'true'::jsonb), version = v_version + 1, reason = p_reason,
        updated_by_admin_id = p_actor, updated_at = now() WHERE key = p_key;
  ELSE
    UPDATE platform.setting SET value = p_value, version = v_version + 1, reason = p_reason,
        updated_by_admin_id = p_actor, updated_at = now() WHERE key = p_key;
  END IF;
  PERFORM identity.admin_audit(p_actor, 'platform.' || p_kind || CASE WHEN p_from IS NULL THEN '.update' ELSE '.rollback' END,
    CASE p_kind WHEN 'flag' THEN 'feature_flag' ELSE 'setting' END, v_id, 'success', p_reason,
    jsonb_build_object('key', p_key, 'version', v_version, 'value', v_old),
    jsonb_strip_nulls(jsonb_build_object('key', p_key, 'version', v_version + 1, 'value', p_value, 'rolledBackFrom', p_from)),
    p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION platform.apply_config(uuid, text, text, jsonb, text, integer, uuid, text, inet) FROM PUBLIC;

CREATE FUNCTION platform.admin_set_config(p_session_id uuid, p_kind text, p_key text, p_value jsonb, p_reason text, p_version integer,
  p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT platform.apply_config(identity.admin_actor_from_session(p_session_id, true), p_kind, p_key, p_value, p_reason, p_version, NULL,
                               p_request_id, p_peer_ip)
$$;
REVOKE ALL ON FUNCTION platform.admin_set_config(uuid, text, text, jsonb, text, integer, text, inet) FROM PUBLIC;

-- `p_version`: panelde görülen güncel sürüm. Değer geçmiş satırından okunur, istekten alınmaz.
CREATE FUNCTION platform.admin_rollback_config(p_session_id uuid, p_id uuid, p_version integer, p_reason text, p_request_id text,
  p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  c platform.config_version%ROWTYPE;
BEGIN
  SELECT * INTO c FROM platform.config_version WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'config version not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN platform.apply_config(v_actor, c.kind, c.key, c.value, p_reason, p_version, c.id, p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION platform.admin_rollback_config(uuid, uuid, integer, text, text, inet) FROM PUBLIC;

-- ---- 2. Sıralama sürümleri ----
ALTER TABLE radar.ranking_version
  ADD COLUMN id                    uuid NOT NULL DEFAULT uuidv7(),
  ADD COLUMN activated_by_admin_id uuid REFERENCES identity.admin_user (id),
  ADD COLUMN activation_reason     text,
  ADD CONSTRAINT ranking_version_id_uq UNIQUE (id),
  ADD CONSTRAINT ranking_version_activation_ck CHECK (
    (activated_by_admin_id IS NULL) = (activation_reason IS NULL)
    AND (activation_reason IS NULL OR (status <> 'draft' AND char_length(activation_reason) BETWEEN 10 AND 500)));

-- Taslak. Skor parametreleri etkin sürümden kopyalanır; panel yalnız ağırlıkları değiştirir. Sıra: vibe, weather, budget, drive,
-- freshness, diversity.
CREATE FUNCTION radar.admin_create_ranking(p_session_id uuid, p_id uuid, p_weights numeric[], p_reason text, p_request_id text,
  p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['admin']);
  v_version integer;
  a radar.ranking_version%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('radar.ranking', 0));
  SELECT * INTO a FROM radar.ranking_version WHERE status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid-state:ranking_missing' USING ERRCODE = '55000';
  END IF;
  IF cardinality(p_weights) IS DISTINCT FROM 6 THEN
    RAISE EXCEPTION 'precondition:weights' USING ERRCODE = '22023';
  END IF;
  IF p_weights = ARRAY[a.w_vibe, a.w_weather, a.w_budget, a.w_drive, a.w_freshness, a.w_diversity] THEN
    RAISE EXCEPTION 'precondition:weights_unchanged' USING ERRCODE = '22023';
  END IF;
  SELECT max(version) + 1 INTO v_version FROM radar.ranking_version;
  INSERT INTO radar.ranking_version (id, version, w_vibe, w_weather, w_budget, w_drive, w_freshness, w_diversity, params, reason, created_by_admin_id)
  VALUES (p_id, v_version, p_weights[1], p_weights[2], p_weights[3], p_weights[4], p_weights[5], p_weights[6], a.params, p_reason, v_actor);
  PERFORM identity.admin_audit(v_actor, 'radar.ranking.create', 'ranking_version', p_id, 'success', p_reason, NULL,
    jsonb_build_object('version', v_version, 'weights', to_jsonb(p_weights), 'basedOn', a.version), p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION radar.admin_create_ranking(uuid, uuid, numeric[], text, text, inet) FROM PUBLIC;

-- Etkinleştirme: aynı anda tek etkin sürüm. `p_expected`: yöneticinin ekranda etkin gördüğü sürüm; arada değiştiyse yazılmaz.
CREATE FUNCTION radar.admin_activate_ranking(p_session_id uuid, p_id uuid, p_expected integer, p_reason text, p_request_id text,
  p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  v_active integer;
  r radar.ranking_version%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('radar.ranking', 0));
  SELECT * INTO r FROM radar.ranking_version WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ranking not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT version INTO v_active FROM radar.ranking_version WHERE status = 'active' FOR UPDATE;
  IF v_active IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF r.status = 'active' THEN
    RAISE EXCEPTION 'invalid-state:ranking_active' USING ERRCODE = '55000';
  END IF;
  UPDATE radar.ranking_version SET status = 'retired', retired_at = now() WHERE status = 'active';
  UPDATE radar.ranking_version SET status = 'active', activated_at = now(), retired_at = NULL, activated_by_admin_id = v_actor,
      activation_reason = p_reason, approved_by_admin_id = CASE WHEN v_actor IS DISTINCT FROM created_by_admin_id THEN v_actor END
   WHERE id = p_id;
  PERFORM identity.admin_audit(v_actor, 'radar.ranking.activate', 'ranking_version', p_id, 'success', p_reason,
    jsonb_build_object('activeVersion', v_active), jsonb_build_object('activeVersion', r.version, 'returned', r.status = 'retired'),
    p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION radar.admin_activate_ranking(uuid, uuid, integer, text, text, inet) FROM PUBLIC;

-- Aramada üye olmayana uygulanan sınır artık ayardan gelir: yeniden okunan arama o günkü sınırı gösterir.
ALTER TABLE radar.radar_search
  ADD COLUMN result_cap smallint,
  ADD CONSTRAINT radar_search_result_cap_ck CHECK (result_cap BETWEEN 1 AND 20);

-- ---- 3. Davet kodu ----
ALTER TABLE identity.beta_invite
  ADD COLUMN code_prefix text,
  DROP CONSTRAINT beta_invite_label_ck,
  ADD CONSTRAINT beta_invite_label_ck CHECK (char_length(label) <= 200),
  ADD CONSTRAINT beta_invite_code_prefix_ck CHECK (code_prefix ~ '^[0-9A-Z]{4}$'),
  ADD CONSTRAINT beta_invite_created_by_fk FOREIGN KEY (created_by_admin_id) REFERENCES identity.admin_user (id);
CREATE INDEX waitlist_entry_invite_idx ON identity.waitlist_entry (beta_invite_id) WHERE beta_invite_id IS NOT NULL;

CREATE FUNCTION identity.admin_create_beta_invite(p_session_id uuid, p_id uuid, p_code_hmac bytea, p_code_prefix text, p_max_uses integer,
  p_expires_at timestamptz, p_note text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['admin']);
BEGIN
  IF p_max_uses IS NULL OR p_max_uses NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'precondition:max_uses' USING ERRCODE = '22023';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '366 days' THEN
    RAISE EXCEPTION 'precondition:expires_range' USING ERRCODE = '22023';
  END IF;
  INSERT INTO identity.beta_invite (id, code_hmac, code_prefix, label, max_uses, expires_at, created_by_admin_id)
  VALUES (p_id, p_code_hmac, p_code_prefix, p_note, p_max_uses, p_expires_at, v_actor);
  PERFORM identity.admin_audit(v_actor, 'identity.beta_invite.create', 'beta_invite', p_id, 'success', p_note, NULL,
    jsonb_build_object('maxUses', p_max_uses, 'expiresAt', p_expires_at, 'codePrefix', p_code_prefix), p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION identity.admin_create_beta_invite(uuid, uuid, bytea, text, integer, timestamptz, text, text, inet) FROM PUBLIC;

-- İptal tekrarlanabilir: zaten iptal edilmiş kod ikinci kez yazılmaz.
CREATE FUNCTION identity.admin_revoke_beta_invite(p_session_id uuid, p_id uuid, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['admin']);
  b identity.beta_invite%ROWTYPE;
BEGIN
  SELECT * INTO b FROM identity.beta_invite WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'beta invite not found' USING ERRCODE = 'P0002';
  END IF;
  IF b.revoked_at IS NOT NULL THEN
    RETURN;
  END IF;
  UPDATE identity.beta_invite SET revoked_at = now() WHERE id = p_id;
  PERFORM identity.admin_audit(v_actor, 'identity.beta_invite.revoke', 'beta_invite', p_id, 'success', NULL,
    jsonb_build_object('useCount', b.use_count, 'maxUses', b.max_uses), NULL, p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION identity.admin_revoke_beta_invite(uuid, uuid, text, inet) FROM PUBLIC;

-- Panelin listesi: HMAC yok; kim, ne zaman, kaç kullanım.
CREATE VIEW identity.v_admin_beta_invite AS
SELECT b.id, b.code_prefix, b.max_uses, b.use_count, b.expires_at, b.revoked_at, b.label AS note, b.created_by_admin_id,
       u.display_name AS created_by_name, b.created_at,
       CASE WHEN EXISTS (SELECT 1 FROM identity.waitlist_entry w WHERE w.beta_invite_id = b.id) THEN 'waitlist'
            WHEN b.created_by_admin_id IS NULL THEN 'operator' ELSE 'panel' END AS source,
       CASE WHEN b.revoked_at IS NOT NULL THEN 'revoked' WHEN b.use_count >= b.max_uses THEN 'used_up'
            WHEN b.expires_at <= now() THEN 'expired' ELSE 'active' END AS state
  FROM identity.beta_invite b
  LEFT JOIN identity.admin_user u ON u.id = b.created_by_admin_id;

ALTER TABLE identity.app_user
  DROP CONSTRAINT app_user_signup_via_ck,
  ADD CONSTRAINT app_user_signup_via_ck CHECK (signup_via IN ('beta_invite', 'guest_upgrade', 'admin_seed', 'open'));

-- ---- 4. Bekleme listesi ----
ALTER TABLE identity.waitlist_entry
  ADD COLUMN removed_at          timestamptz,
  ADD COLUMN invited_by_admin_id uuid REFERENCES identity.admin_user (id),
  ADD COLUMN invite_valid_days   smallint;
UPDATE identity.waitlist_entry SET removed_at = now() WHERE status = 'removed';
ALTER TABLE identity.waitlist_entry
  ADD CONSTRAINT waitlist_entry_removed_ck CHECK ((status = 'removed') = (removed_at IS NOT NULL)),
  ADD CONSTRAINT waitlist_entry_invite_days_ck CHECK (invite_valid_days BETWEEN 1 AND 60);

-- Davetin kodu: yok (hazırlanıyor), geçerli, kullanıldı ya da süresi geçti/iptal.
CREATE FUNCTION identity.waitlist_invite_state(p_status text, p_invite uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_status <> 'invited' THEN NULL WHEN p_invite IS NULL THEN 'preparing' ELSE (
    SELECT CASE WHEN b.use_count > 0 THEN 'used' WHEN b.revoked_at IS NOT NULL OR b.expires_at <= now() THEN 'expired' ELSE 'active' END
      FROM identity.beta_invite b WHERE b.id = p_invite) END
$$;
REVOKE ALL ON FUNCTION identity.waitlist_invite_state(text, uuid) FROM PUBLIC;

-- Panelin listesi: adres yalnız maskeli döner, arama ve dışa aktarma yok (API-02, LOG-02). Sıra: en uzun bekleyen önce.
CREATE FUNCTION identity.admin_waitlist(p_status text, p_marketing text, p_after uuid, p_limit integer)
RETURNS TABLE (id uuid, email_masked text, city text, source text, status text, marketing text, created_at timestamptz,
  invited_at timestamptz, invited_by_name text, invite_state text, invite_expires_at timestamptz, removed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.id, platform.mask_email(x.email_normalized), x.city, x.source, x.status, x.marketing, x.created_at, x.invited_at, u.display_name,
         identity.waitlist_invite_state(x.status, x.beta_invite_id), b.expires_at, x.removed_at
    FROM (SELECT w.*, CASE WHEN w.marketing_confirmed_at IS NOT NULL
                           THEN CASE WHEN identity.marketing_email_allowed(w.email_normalized) THEN 'confirmed' ELSE 'withdrawn' END
                           WHEN w.marketing_requested_at IS NOT NULL THEN 'pending' ELSE 'none' END AS marketing
            FROM identity.waitlist_entry w) x
    LEFT JOIN identity.beta_invite b ON b.id = x.beta_invite_id AND x.status = 'invited'
    LEFT JOIN identity.admin_user u ON u.id = x.invited_by_admin_id
   WHERE (p_status IS NULL OR x.status = p_status) AND (p_marketing IS NULL OR x.marketing = p_marketing) AND (p_after IS NULL OR x.id > p_after)
   ORDER BY x.id
   LIMIT least(greatest(coalesce(p_limit, 1), 1), 101)
$$;
REVOKE ALL ON FUNCTION identity.admin_waitlist(text, text, uuid, integer) FROM PUBLIC;

CREATE FUNCTION identity.admin_waitlist_counts() RETURNS TABLE (waiting integer, invited integer, joined integer, removed integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*) FILTER (WHERE w.status = 'waiting')::integer, count(*) FILTER (WHERE w.status = 'invited')::integer,
         count(*) FILTER (WHERE w.status = 'invited' AND b.use_count > 0)::integer, count(*) FILTER (WHERE w.status = 'removed')::integer
    FROM identity.waitlist_entry w LEFT JOIN identity.beta_invite b ON b.id = w.beta_invite_id
$$;
REVOKE ALL ON FUNCTION identity.admin_waitlist_counts() FROM PUBLIC;

-- Davet: dış gönderim olduğu için yeniden doğrulama ister. Dönen dizi istekteki sıradadır: [{id, outcome}]. Kullanılmadan süresi
-- geçen ya da iptal edilen davet yenilenebilir. Satırlar kimlik sırasıyla kilitlenir (BUS-02).
CREATE FUNCTION identity.admin_invite_waitlist(p_session_id uuid, p_entries uuid[], p_valid_days integer, p_request_id text, p_peer_ip inet)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  v_id uuid;
  v_out jsonb := '{}';
  w identity.waitlist_entry%ROWTYPE;
BEGIN
  IF cardinality(p_entries) IS NULL OR cardinality(p_entries) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'precondition:entry_count' USING ERRCODE = '22023';
  END IF;
  IF p_valid_days IS NULL OR p_valid_days NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'precondition:valid_days' USING ERRCODE = '22023';
  END IF;
  FOR v_id IN SELECT DISTINCT x FROM unnest(p_entries) x ORDER BY x LOOP
    SELECT * INTO w FROM identity.waitlist_entry WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      v_out := v_out || jsonb_build_object(v_id::text, 'not_found');
    ELSIF w.status = 'removed' THEN
      v_out := v_out || jsonb_build_object(v_id::text, 'removed');
    ELSIF w.status = 'invited' AND identity.waitlist_invite_state(w.status, w.beta_invite_id) <> 'expired' THEN
      v_out := v_out || jsonb_build_object(v_id::text, 'already_invited');
    ELSIF EXISTS (SELECT 1 FROM identity.app_user u WHERE u.email_normalized = w.email_normalized) THEN
      v_out := v_out || jsonb_build_object(v_id::text, 'has_account');
    ELSE
      UPDATE identity.waitlist_entry SET status = 'invited', invited_at = now(), invited_by_admin_id = v_actor,
          invite_valid_days = p_valid_days, beta_invite_id = NULL WHERE id = v_id;
      INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload, metadata)
      VALUES (uuidv7(), 'waitlist_entry', v_id, 'waitlist.invited', 1, jsonb_build_object('waitlistEntryId', v_id),
              jsonb_strip_nulls(jsonb_build_object('requestId', p_request_id)));
      PERFORM identity.admin_audit(v_actor, 'identity.waitlist.invite', 'waitlist_entry', v_id, 'success', NULL,
        jsonb_build_object('status', w.status), jsonb_build_object('status', 'invited', 'validDays', p_valid_days, 'bulk', cardinality(p_entries)),
        p_request_id, p_peer_ip);
      v_out := v_out || jsonb_build_object(v_id::text, 'invited');
    END IF;
  END LOOP;
  RETURN (SELECT jsonb_agg(jsonb_build_object('id', x.id, 'outcome', v_out ->> x.id::text) ORDER BY x.n) FROM unnest(p_entries) WITH ORDINALITY x(id, n));
END
$$;
REVOKE ALL ON FUNCTION identity.admin_invite_waitlist(uuid, uuid[], integer, text, inet) FROM PUBLIC;

-- Listeden çıkarma ve geri alma. Çıkarılan kişinin kullanılmamış daveti iptal olur; pazarlama iletisi zaten gitmez (0056).
-- Pazarlama rızası kişinin kararıdır, burada değiştirilmez.
CREATE FUNCTION identity.admin_set_waitlist_removed(p_session_id uuid, p_id uuid, p_removed boolean, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  w identity.waitlist_entry%ROWTYPE;
BEGIN
  SELECT * INTO w FROM identity.waitlist_entry WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'waitlist entry not found' USING ERRCODE = 'P0002';
  END IF;
  IF (w.status = 'removed') = p_removed THEN
    RETURN;
  END IF;
  IF p_removed THEN
    UPDATE identity.beta_invite SET revoked_at = now() WHERE id = w.beta_invite_id AND revoked_at IS NULL AND use_count = 0;
    UPDATE identity.waitlist_entry SET status = 'removed', removed_at = now() WHERE id = p_id;
  ELSE
    UPDATE identity.waitlist_entry SET status = 'waiting', removed_at = NULL, invited_at = NULL, invited_by_admin_id = NULL,
        invite_valid_days = NULL, beta_invite_id = NULL WHERE id = p_id;
  END IF;
  PERFORM identity.admin_audit(v_actor, CASE WHEN p_removed THEN 'identity.waitlist.remove' ELSE 'identity.waitlist.restore' END,
    'waitlist_entry', p_id, 'success', NULL, jsonb_build_object('status', w.status),
    jsonb_build_object('status', CASE WHEN p_removed THEN 'removed' ELSE 'waiting' END), p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION identity.admin_set_waitlist_removed(uuid, uuid, boolean, text, inet) FROM PUBLIC;

-- worker: davetin kodunu yazar ve alıcının adresini alır. Kayıt bu arada çıkarıldıysa ya da kodu varsa satır dönmez; aynı iş iki
-- kez çalışsa da tek kod oluşur (AUT-03).
CREATE FUNCTION identity.claim_waitlist_invite(p_entry uuid, p_code_hmac bytea, p_code_prefix text)
RETURNS TABLE (invite_id uuid, email text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w identity.waitlist_entry%ROWTYPE;
  b identity.beta_invite%ROWTYPE;
BEGIN
  SELECT * INTO w FROM identity.waitlist_entry x WHERE x.id = p_entry FOR UPDATE;
  IF NOT FOUND OR w.status <> 'invited' OR w.beta_invite_id IS NOT NULL THEN
    RETURN;
  END IF;
  INSERT INTO identity.beta_invite (code_hmac, code_prefix, label, max_uses, expires_at, created_by_admin_id)
  VALUES (p_code_hmac, p_code_prefix, 'Bekleme listesi', 1, now() + make_interval(days => w.invite_valid_days), w.invited_by_admin_id)
  RETURNING * INTO b;
  UPDATE identity.waitlist_entry x SET beta_invite_id = b.id WHERE x.id = p_entry;
  RETURN QUERY SELECT b.id, w.email_normalized, b.expires_at;
END
$$;
REVOKE ALL ON FUNCTION identity.claim_waitlist_invite(uuid, bytea, text) FROM PUBLIC;

-- worker: gönderimden hemen önce davet hâlâ geçerli mi (BUS-05).
CREATE FUNCTION identity.waitlist_invite_is_live(p_invite uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM identity.waitlist_entry w
                  WHERE w.beta_invite_id = p_invite AND identity.waitlist_invite_state(w.status, w.beta_invite_id) = 'active')
$$;
REVOKE ALL ON FUNCTION identity.waitlist_invite_is_live(uuid) FROM PUBLIC;

-- Saklama: 0068 fonksiyonu yeni adla iç çağrı olur.
ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0068;
REVOKE ALL ON FUNCTION platform.retention_step_0068(text, integer) FROM PUBLIC, app_worker;
CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step IS DISTINCT FROM 'waitlist_removed' THEN
    RETURN platform.retention_step_0068(p_step, p_batch);
  END IF;
  IF p_batch IS NULL OR p_batch < 1 OR p_batch > 5000 THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  DELETE FROM identity.waitlist_entry w
   WHERE w.id IN (SELECT x.id FROM identity.waitlist_entry x
                   WHERE x.status = 'removed' AND x.removed_at < now() - interval '12 months'
                   ORDER BY x.removed_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION platform.retention_step(text, integer) FROM PUBLIC;
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt', 'waitlist_removed']::text[]
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt']::text[]
$$;
DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0068(text, integer) RENAME TO retention_step;
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;
DELETE FROM platform.outbox WHERE event_type = 'waitlist.invited';
DROP FUNCTION identity.waitlist_invite_is_live(uuid);
DROP FUNCTION identity.claim_waitlist_invite(uuid, bytea, text);
DROP FUNCTION identity.admin_set_waitlist_removed(uuid, uuid, boolean, text, inet);
DROP FUNCTION identity.admin_invite_waitlist(uuid, uuid[], integer, text, inet);
DROP FUNCTION identity.admin_waitlist_counts();
DROP FUNCTION identity.admin_waitlist(text, text, uuid, integer);
DROP FUNCTION identity.waitlist_invite_state(text, uuid);
ALTER TABLE identity.waitlist_entry
  DROP COLUMN removed_at,
  DROP COLUMN invited_by_admin_id,
  DROP COLUMN invite_valid_days;
-- Açık kayıtla gelen hesap 0078 durumunda davetle açılmış sayılır (hesap silinmez).
UPDATE identity.app_user SET signup_via = 'beta_invite' WHERE signup_via = 'open';
ALTER TABLE identity.app_user
  DROP CONSTRAINT app_user_signup_via_ck,
  ADD CONSTRAINT app_user_signup_via_ck CHECK (signup_via IN ('beta_invite', 'guest_upgrade', 'admin_seed'));
DROP VIEW identity.v_admin_beta_invite;
DROP FUNCTION identity.admin_revoke_beta_invite(uuid, uuid, text, inet);
DROP FUNCTION identity.admin_create_beta_invite(uuid, uuid, bytea, text, integer, timestamptz, text, text, inet);
DROP INDEX identity.waitlist_entry_invite_idx;
UPDATE identity.beta_invite SET label = left(label, 80) WHERE char_length(label) > 80;
ALTER TABLE identity.beta_invite
  DROP CONSTRAINT beta_invite_created_by_fk,
  DROP COLUMN code_prefix,
  DROP CONSTRAINT beta_invite_label_ck,
  ADD CONSTRAINT beta_invite_label_ck CHECK (char_length(label) <= 80);
ALTER TABLE radar.radar_search DROP COLUMN result_cap;
DROP FUNCTION radar.admin_activate_ranking(uuid, uuid, integer, text, text, inet);
DROP FUNCTION radar.admin_create_ranking(uuid, uuid, numeric[], text, text, inet);
ALTER TABLE radar.ranking_version
  DROP CONSTRAINT ranking_version_activation_ck,
  DROP COLUMN activation_reason,
  DROP COLUMN activated_by_admin_id,
  DROP COLUMN id;
DROP FUNCTION platform.admin_rollback_config(uuid, uuid, integer, text, text, inet);
DROP FUNCTION platform.admin_set_config(uuid, text, text, jsonb, text, integer, text, inet);
DROP FUNCTION platform.apply_config(uuid, text, text, jsonb, text, integer, uuid, text, inet);
DROP TABLE platform.config_version;
DROP FUNCTION platform.trg_config_version_immutable();
DROP TABLE platform.setting;
DELETE FROM platform.feature_flag WHERE key = 'beta.invite_required';
