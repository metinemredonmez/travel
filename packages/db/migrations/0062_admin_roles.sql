-- migrate:up
-- Rol yönetimi, ikinci admin onayı ve denetim kaydı okuma (ADM-07; 20.12.2026). 41 §3 (admin_*), §4.2, 43-api §10.
-- Kontroller: AZ-05, BUS-01, BUS-02, SES-02, SES-04, TOK-05, LOG-01, LOG-02.
--
-- 1. `admin_user.version`: devre dışı bırakma ve rol değişikliği iyimser kilitle yapılır (43-api §5 adım 4).
-- 2. Rol talebi (`admin_role_change_request`): verme ve alma talebi ikinci bir admin onaylayana kadar etkili olmaz.
--    Sözleşme esas (EKSIKLER karar 17): kendine talep her iki yönde yasak; onaylayan, isteyen ve hedeften farklı.
--    41'deki "rol alma tek admin" önerisi uygulanmaz: tek admin diğer adminleri düşürüp tek söz sahibi olamasın.
--    Talep 72 saat geçerli; süresi geçen bekleyen talep ilk dokunuşta `expired` olur. Satır silinmez.
-- 3. Yazma yalnız migrator sahipli fonksiyonlarla: `app_admin` talep ve atama tablolarına doğrudan yazamaz. Fonksiyon
--    aktörü istemcinin söylediği kimlikten değil, admin oturumundan çözer (oturum açık, kişi etkin, `admin` rolü var;
--    hassas işlemde son 5 dakikada yeniden doğrulama). Aynı kural uygulamada da var (savunma derinliği, SES-02).
-- 4. Denetim kaydı işlemle aynı transaction'da fonksiyonun içinde yazılır (LOG-01); e-posta yazılmaz (LOG-02).
-- 5. İlk kurulum (break-glass) etkin admin sayısı ikiden azken çalışır: dört göz ancak iki admin varken mümkündür.
--    İkinci admin de operatör komutuyla ve denetim kaydıyla eklenir; sonrası yalnız talep ve onayla.
-- 6. `app_admin` denetim kaydını okur (ADM-07 AC3: A-17 ekranı); kaydı değiştiremez ve silemez (0003 tetikleyicileri).
--
-- Hata dili: ERRCODE 42501 (yetki: `four-eyes-violation`, `self-role-change-forbidden`, `reauth-required`,
-- `not-admin`), 55000 (durum: `last-admin`, `version-conflict`, `invalid-state:<neden>`), P0002 (bulunamadı).
-- Uygulama mesajı problem koduna çevirir (apps/api/src/modules/backoffice/admin-roles.ts).

-- 1. Sürüm.
ALTER TABLE identity.admin_user ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE identity.admin_user ADD CONSTRAINT admin_user_version_ck CHECK (version >= 1);

-- 2. Rol talebi.
CREATE TABLE identity.admin_role_change_request (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  target_admin_id       uuid        NOT NULL,
  role                  text        NOT NULL,
  action                text        NOT NULL,
  reason                text        NOT NULL,
  status                text        NOT NULL DEFAULT 'pending',
  requested_by_admin_id uuid        NOT NULL,
  decided_by_admin_id   uuid,
  decision_note         text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  decided_at            timestamptz,
  expires_at            timestamptz NOT NULL,
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT admin_role_change_request_pk PRIMARY KEY (id),
  CONSTRAINT admin_role_change_request_target_fk FOREIGN KEY (target_admin_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_role_change_request_requester_fk FOREIGN KEY (requested_by_admin_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_role_change_request_decider_fk FOREIGN KEY (decided_by_admin_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_role_change_request_role_ck CHECK (role IN ('ops_editor', 'ops_verifier', 'moderator', 'support', 'admin')),
  CONSTRAINT admin_role_change_request_action_ck CHECK (action IN ('grant', 'revoke')),
  CONSTRAINT admin_role_change_request_status_ck CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'expired')),
  CONSTRAINT admin_role_change_request_reason_ck CHECK (char_length(reason) BETWEEN 10 AND 500),
  CONSTRAINT admin_role_change_request_note_ck CHECK (decision_note IS NULL OR char_length(decision_note) <= 500),
  -- AZ-05: kendine rol talebi yok (iki yönde de; sözleşme).
  CONSTRAINT admin_role_change_request_self_ck CHECK (requested_by_admin_id <> target_admin_id),
  -- 41 §4.2: karar veren, isteyen ve hedeften farklı.
  CONSTRAINT admin_role_change_request_four_eyes_ck CHECK (
    decided_by_admin_id IS NULL OR (decided_by_admin_id <> requested_by_admin_id AND decided_by_admin_id <> target_admin_id)),
  CONSTRAINT admin_role_change_request_decision_ck CHECK (
    (status IN ('approved', 'rejected')) = (decided_by_admin_id IS NOT NULL)
    AND (status = 'pending') = (decided_at IS NULL)),
  CONSTRAINT admin_role_change_request_expiry_ck CHECK (expires_at = created_at + interval '72 hours'),
  CONSTRAINT admin_role_change_request_version_ck CHECK (version >= 1)
);
-- Aynı kişi ve rol için tek bekleyen talep.
CREATE UNIQUE INDEX admin_role_change_request_pending_uq ON identity.admin_role_change_request (target_admin_id, role)
  WHERE status = 'pending';
CREATE INDEX admin_role_change_request_list_idx ON identity.admin_role_change_request (created_at DESC, id DESC);

-- Talep silinmez; karar bir kez verilir, kimlik ve içerik değişmez.
-- geri-alinamaz: yok; aşağıdaki DELETE/TRUNCATE sözcükleri yalnız bu işlemleri ENGELLEYEN tetikleyicide geçer, veri silinmez (migrations kapısı sözcüğü yakalar).
CREATE FUNCTION identity.admin_role_change_request_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'admin role change requests are permanent' USING ERRCODE = '55000';
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'admin role change request is decided' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.target_admin_id IS DISTINCT FROM OLD.target_admin_id
     OR NEW.role IS DISTINCT FROM OLD.role OR NEW.action IS DISTINCT FROM OLD.action
     OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.requested_by_admin_id IS DISTINCT FROM OLD.requested_by_admin_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'admin role change request is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'admin role change request version must advance by one' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_role_change_request_guard BEFORE UPDATE OR DELETE ON identity.admin_role_change_request
  FOR EACH ROW EXECUTE FUNCTION identity.admin_role_change_request_guard();
CREATE TRIGGER admin_role_change_request_no_truncate BEFORE TRUNCATE ON identity.admin_role_change_request
  FOR EACH STATEMENT EXECUTE FUNCTION identity.admin_role_change_request_guard();

-- Atama ile talep bağı (0060'ta ertelenen FK'ler).
ALTER TABLE identity.admin_role_assignment
  ADD CONSTRAINT admin_role_assignment_granted_request_fk FOREIGN KEY (granted_via_request_id)
    REFERENCES identity.admin_role_change_request (id),
  ADD CONSTRAINT admin_role_assignment_revoked_request_fk FOREIGN KEY (revoked_via_request_id)
    REFERENCES identity.admin_role_change_request (id);

-- 3. Aktör: oturumdan çözülür. Oturum açık, kişi etkin, `admin` rolü var; hassas işlemde son 5 dakikada yeniden doğrulama.
CREATE FUNCTION identity.admin_actor_from_session(p_session_id uuid, p_need_reauth boolean) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_admin uuid;
  v_reauth timestamptz;
BEGIN
  SELECT s.admin_user_id, s.last_reauth_at INTO v_admin, v_reauth
    FROM identity.admin_session s
    JOIN identity.admin_user u ON u.id = s.admin_user_id
   WHERE s.id = p_session_id AND s.revoked_at IS NULL AND s.idle_expires_at > now() AND s.absolute_expires_at > now()
     AND u.status = 'active';
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'not-admin' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.admin_role_assignment
                  WHERE admin_user_id = v_admin AND role = 'admin' AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'not-admin' USING ERRCODE = '42501';
  END IF;
  IF p_need_reauth AND (v_reauth IS NULL OR v_reauth < now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'reauth-required' USING ERRCODE = '42501';
  END IF;
  RETURN v_admin;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_actor_from_session(uuid, boolean) FROM PUBLIC;

-- Bir kişinin etkin rolleri (denetim kaydındaki önce/sonra için; sıralı).
CREATE FUNCTION identity.admin_active_roles(p_admin uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(role ORDER BY role), ARRAY[]::text[])
    FROM identity.admin_role_assignment WHERE admin_user_id = p_admin AND revoked_at IS NULL
$$;
REVOKE ALL ON FUNCTION identity.admin_active_roles(uuid) FROM PUBLIC;

CREATE FUNCTION identity.admin_audit(p_actor uuid, p_action text, p_object_type text, p_object uuid, p_outcome text,
  p_reason text, p_before jsonb, p_after jsonb, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO platform.audit_log (actor_kind, actor_id, actor_roles, action, object_type, object_id, outcome, reason,
                                  before, after, request_id, peer_ip)
  VALUES ('admin', p_actor, identity.admin_active_roles(p_actor), p_action, p_object_type, p_object, p_outcome,
          left(p_reason, 500), p_before, p_after, left(p_request_id, 64), p_peer_ip)
$$;
REVOKE ALL ON FUNCTION identity.admin_audit(uuid, text, text, uuid, text, text, jsonb, jsonb, text, inet) FROM PUBLIC;

-- Süresi geçen bekleyen talepler (ilk dokunuşta; ayrı bir iş gerekmez).
CREATE FUNCTION identity.admin_role_requests_expire() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE identity.admin_role_change_request
     SET status = 'expired', decided_at = expires_at, version = version + 1
   WHERE status = 'pending' AND expires_at <= now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_role_requests_expire() FROM PUBLIC;

-- Rol talebi aç (x-requires-reauth).
CREATE FUNCTION identity.admin_role_request(p_session_id uuid, p_target uuid, p_role text, p_action text, p_reason text,
  p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  v_status text;
  v_holds boolean;
  v_id uuid;
BEGIN
  IF v_actor = p_target THEN
    RAISE EXCEPTION 'self-role-change-forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT status INTO v_status FROM identity.admin_user WHERE id = p_target FOR UPDATE;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'admin user not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'invalid-state:target_disabled' USING ERRCODE = '55000';
  END IF;
  v_holds := EXISTS (SELECT 1 FROM identity.admin_role_assignment
                      WHERE admin_user_id = p_target AND role = p_role AND revoked_at IS NULL);
  IF p_action = 'grant' AND v_holds THEN
    RAISE EXCEPTION 'invalid-state:role_already_held' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'revoke' AND NOT v_holds THEN
    RAISE EXCEPTION 'invalid-state:role_not_held' USING ERRCODE = '55000';
  END IF;
  PERFORM identity.admin_role_requests_expire();
  IF EXISTS (SELECT 1 FROM identity.admin_role_change_request
              WHERE target_admin_id = p_target AND role = p_role AND status = 'pending') THEN
    RAISE EXCEPTION 'invalid-state:request_pending' USING ERRCODE = '55000';
  END IF;
  INSERT INTO identity.admin_role_change_request (target_admin_id, role, action, reason, requested_by_admin_id, expires_at)
  VALUES (p_target, p_role, p_action, p_reason, v_actor, now() + interval '72 hours')
  RETURNING id INTO v_id;
  PERFORM identity.admin_audit(v_actor, 'admin.role.requested', 'admin_role_change_request', v_id, 'success', p_reason,
    NULL, jsonb_build_object('targetAdminUserId', p_target, 'role', p_role, 'action', p_action), p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_role_request(uuid, uuid, text, text, text, text, inet) FROM PUBLIC;

-- Talebe karar ver: onay (x-requires-reauth) ya da ret. Onayla rol anında etkili; alınan rolün oturumları 0060
-- tetikleyicisiyle aynı transaction'da iptal olur (SES-04, ADM-07 AC4).
CREATE FUNCTION identity.admin_role_decide(p_session_id uuid, p_request uuid, p_approve boolean, p_version integer,
  p_note text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, p_approve);
  r identity.admin_role_change_request%ROWTYPE;
  v_before text[];
  v_after text[];
  v_target_status text;
BEGIN
  PERFORM identity.admin_role_requests_expire();
  SELECT * INTO r FROM identity.admin_role_change_request WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'role change request not found' USING ERRCODE = 'P0002';
  END IF;
  -- Durum sürümden önce: süresi ilk dokunuşta geçen talepte istemcinin sürümü eskidir, doğru yanıt "süresi geçti".
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid-state:request_%', r.status USING ERRCODE = '55000';
  END IF;
  IF r.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF v_actor = r.requested_by_admin_id OR v_actor = r.target_admin_id THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;
  IF NOT p_approve THEN
    UPDATE identity.admin_role_change_request
       SET status = 'rejected', decided_by_admin_id = v_actor, decided_at = now(), decision_note = p_note,
           version = version + 1
     WHERE id = r.id;
    PERFORM identity.admin_audit(v_actor, 'admin.role.rejected', 'admin_role_change_request', r.id, 'success', p_note,
      jsonb_build_object('status', 'pending'), jsonb_build_object('status', 'rejected'), p_request_id, p_peer_ip);
    RETURN;
  END IF;
  -- Son admin denetimi ve atama yazımı yarışsız: ilk kurulumla aynı kilit (BUS-02).
  LOCK TABLE identity.admin_role_assignment IN SHARE ROW EXCLUSIVE MODE;
  -- Kilidi beklerken onaylayanın kendi admin rolü (eşzamanlı karşılıklı alma) düşmüş olabilir: kilitten sonra yeniden.
  IF NOT EXISTS (SELECT 1 FROM identity.admin_role_assignment
                  WHERE admin_user_id = v_actor AND role = 'admin' AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'not-admin' USING ERRCODE = '42501';
  END IF;
  SELECT status INTO v_target_status FROM identity.admin_user WHERE id = r.target_admin_id FOR UPDATE;
  IF r.action = 'grant' AND v_target_status <> 'active' THEN
    RAISE EXCEPTION 'invalid-state:target_disabled' USING ERRCODE = '55000';
  END IF;
  v_before := identity.admin_active_roles(r.target_admin_id);
  IF r.action = 'grant' THEN
    IF r.role = ANY (v_before) THEN
      RAISE EXCEPTION 'invalid-state:role_already_held' USING ERRCODE = '55000';
    END IF;
    INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via, granted_via_request_id)
    VALUES (r.target_admin_id, r.role, 'request', r.id);
  ELSE
    IF NOT r.role = ANY (v_before) THEN
      RAISE EXCEPTION 'invalid-state:role_not_held' USING ERRCODE = '55000';
    END IF;
    IF r.role = 'admin' AND NOT EXISTS (
         SELECT 1 FROM identity.admin_role_assignment a JOIN identity.admin_user u ON u.id = a.admin_user_id
          WHERE a.role = 'admin' AND a.revoked_at IS NULL AND u.status = 'active' AND a.admin_user_id <> r.target_admin_id) THEN
      RAISE EXCEPTION 'last-admin' USING ERRCODE = '55000';
    END IF;
    UPDATE identity.admin_role_assignment SET revoked_at = now(), revoked_via_request_id = r.id
     WHERE admin_user_id = r.target_admin_id AND role = r.role AND revoked_at IS NULL;
  END IF;
  UPDATE identity.admin_role_change_request
     SET status = 'approved', decided_by_admin_id = v_actor, decided_at = now(), decision_note = p_note,
         version = version + 1
   WHERE id = r.id;
  UPDATE identity.admin_user SET version = version + 1 WHERE id = r.target_admin_id;
  v_after := identity.admin_active_roles(r.target_admin_id);
  PERFORM identity.admin_audit(v_actor, CASE r.action WHEN 'grant' THEN 'admin.role.granted' ELSE 'admin.role.revoked' END,
    'admin_user', r.target_admin_id, 'success', coalesce(p_note, r.reason),
    jsonb_build_object('roles', to_jsonb(v_before)), jsonb_build_object('roles', to_jsonb(v_after), 'requestId', r.id),
    p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION identity.admin_role_decide(uuid, uuid, boolean, integer, text, text, inet) FROM PUBLIC;

-- Admin kullanıcısını devre dışı bırak (x-requires-reauth). `admin` rolündeki hedef önce rol talebiyle düşürülür
-- (dört göz); bu yüzden son etkin admin bu yoldan kapanamaz. Oturumlar 0060 tetikleyicisiyle hemen iptal (SES-04).
CREATE FUNCTION identity.admin_deactivate(p_session_id uuid, p_target uuid, p_version integer, p_reason text,
  p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  u identity.admin_user%ROWTYPE;
BEGIN
  IF v_actor = p_target THEN
    RAISE EXCEPTION 'self-role-change-forbidden' USING ERRCODE = '42501';
  END IF;
  LOCK TABLE identity.admin_role_assignment IN SHARE ROW EXCLUSIVE MODE;
  -- Kilidi beklerken onaylayanın kendi admin rolü (eşzamanlı karşılıklı alma) düşmüş olabilir: kilitten sonra yeniden.
  IF NOT EXISTS (SELECT 1 FROM identity.admin_role_assignment
                  WHERE admin_user_id = v_actor AND role = 'admin' AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'not-admin' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO u FROM identity.admin_user WHERE id = p_target FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'admin user not found' USING ERRCODE = 'P0002';
  END IF;
  IF u.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF u.status <> 'active' THEN
    RAISE EXCEPTION 'invalid-state:already_disabled' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM identity.admin_role_assignment WHERE admin_user_id = p_target AND role = 'admin' AND revoked_at IS NULL) THEN
    IF NOT EXISTS (SELECT 1 FROM identity.admin_role_assignment a JOIN identity.admin_user o ON o.id = a.admin_user_id
                    WHERE a.role = 'admin' AND a.revoked_at IS NULL AND o.status = 'active' AND a.admin_user_id <> p_target) THEN
      RAISE EXCEPTION 'last-admin' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'invalid-state:target_is_admin' USING ERRCODE = '55000';
  END IF;
  UPDATE identity.admin_user
     SET status = 'disabled', disabled_at = now(), disabled_reason = p_reason, version = version + 1
   WHERE id = p_target;
  PERFORM identity.admin_audit(v_actor, 'admin.user.deactivated', 'admin_user', p_target, 'success', p_reason,
    jsonb_build_object('active', true), jsonb_build_object('active', false), p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION identity.admin_deactivate(uuid, uuid, integer, text, text, inet) FROM PUBLIC;

-- 5. İlk kurulum: etkin admin ikiden azken (break-glass; operatör komutu denetim kaydı yazar).
CREATE OR REPLACE FUNCTION identity.admin_bootstrap_grant(p_admin_user_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid;
BEGIN
  LOCK TABLE identity.admin_role_assignment IN SHARE ROW EXCLUSIVE MODE;
  IF (SELECT count(*) FROM identity.admin_role_assignment a JOIN identity.admin_user u ON u.id = a.admin_user_id
       WHERE a.role = 'admin' AND a.revoked_at IS NULL AND u.status = 'active') >= 2 THEN
    RAISE EXCEPTION 'two active admins already exist' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.admin_user WHERE id = p_admin_user_id AND status = 'active') THEN
    RAISE EXCEPTION 'admin user not found or disabled' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM identity.admin_role_assignment
              WHERE admin_user_id = p_admin_user_id AND role = 'admin' AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'admin role already held' USING ERRCODE = '55000';
  END IF;
  INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via)
  VALUES (p_admin_user_id, 'admin', 'bootstrap')
  RETURNING id INTO v_id;
  UPDATE identity.admin_user SET version = version + 1 WHERE id = p_admin_user_id;
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_bootstrap_grant(uuid) FROM PUBLIC;

-- migrate:down
CREATE OR REPLACE FUNCTION identity.admin_bootstrap_grant(p_admin_user_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid;
BEGIN
  LOCK TABLE identity.admin_role_assignment IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM identity.admin_role_assignment WHERE role = 'admin' AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'an active admin already exists' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.admin_user WHERE id = p_admin_user_id AND status = 'active') THEN
    RAISE EXCEPTION 'admin user not found or disabled' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via)
  VALUES (p_admin_user_id, 'admin', 'bootstrap')
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_bootstrap_grant(uuid) FROM PUBLIC;

DROP FUNCTION identity.admin_deactivate(uuid, uuid, integer, text, text, inet);
DROP FUNCTION identity.admin_role_decide(uuid, uuid, boolean, integer, text, text, inet);
DROP FUNCTION identity.admin_role_request(uuid, uuid, text, text, text, text, inet);
DROP FUNCTION identity.admin_role_requests_expire();
DROP FUNCTION identity.admin_audit(uuid, text, text, uuid, text, text, jsonb, jsonb, text, inet);
DROP FUNCTION identity.admin_active_roles(uuid);
DROP FUNCTION identity.admin_actor_from_session(uuid, boolean);
ALTER TABLE identity.admin_role_assignment
  DROP CONSTRAINT admin_role_assignment_revoked_request_fk,
  DROP CONSTRAINT admin_role_assignment_granted_request_fk;
DROP TRIGGER admin_role_change_request_no_truncate ON identity.admin_role_change_request;
DROP TRIGGER admin_role_change_request_guard ON identity.admin_role_change_request;
DROP FUNCTION identity.admin_role_change_request_guard();
DROP TABLE identity.admin_role_change_request;
ALTER TABLE identity.admin_user DROP CONSTRAINT admin_user_version_ck;
ALTER TABLE identity.admin_user DROP COLUMN version;
