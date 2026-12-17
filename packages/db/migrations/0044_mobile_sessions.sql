-- migrate:up
-- Mobil oturum (SES-M; 41 §3 `refresh_token_family`, `refresh_token`, §10.5; 43-api §3 Akış 3; 40 ADR-005; SES-01,
-- SES-04, SES-05, TOK-01, TOK-03).
-- - Mobil uygulama 15 dakikalık ES256 erişim JWT'si ve opak, dönen bir refresh token taşır. Refresh token'ın yalnız
--   SHA-256'sı saklanır. Bir girişin bütün token'ları tek ailededir; aile kimliği JWT'deki `sid` değeridir.
-- - Tekil ardıllık (SES-05): her token'ın en fazla bir ardılı olur (`UNIQUE (parent_id)`); ardıl yalnız kullanılmış
--   bir token'dan ve iptal edilmemiş ailede doğar (tetikleyici). Tekrar kullanım tespiti ve aile iptali api'dedir.
-- - Aile iptali kesindir; iptal edilen ailede yeni token doğmaz ve erişim JWT'si her istekte reddedilir.
-- - Apple/Google mobil yolu (ACC-02, yerel SDK ID token'ı): mobil girişimde `state` ve tarayıcı çerezi yoktur; bağlama
--   girişimin `nonce` değeriyle (ID token'da) yapılır. Mobil girişim misafir üyelik taşımaz (misafir yalnız web,
--   NFR-13) ve bağlama beklemesine geçmez (bağlama kodu yalnız aynı tarayıcıda doğrulanır; mobilde 409 döner).
-- - Veri dökümü (ACC-07) mobil oturumları da içerir; indirme bağlantısı mobil aileye de bağlanabilir.
CREATE TABLE identity.refresh_token_family (
  id                   uuid        NOT NULL DEFAULT uuidv7(),
  user_id              uuid        NOT NULL,
  client               text        NOT NULL,
  device_label         text,
  authenticated_at     timestamptz NOT NULL DEFAULT now(),
  created_at           timestamptz NOT NULL DEFAULT now(),
  absolute_expires_at  timestamptz,
  revoked_at           timestamptz,
  revoke_reason        text,
  CONSTRAINT refresh_token_family_pk PRIMARY KEY (id),
  CONSTRAINT refresh_token_family_user_fk FOREIGN KEY (user_id) REFERENCES identity.app_user (id) ON DELETE CASCADE,
  CONSTRAINT refresh_token_family_client_ck CHECK (client IN ('ios', 'android')),
  CONSTRAINT refresh_token_family_label_ck CHECK (device_label IS NULL OR char_length(device_label) BETWEEN 1 AND 60),
  CONSTRAINT refresh_token_family_revoke_ck CHECK (
    (revoked_at IS NULL) = (revoke_reason IS NULL)
    AND (revoke_reason IS NULL
         OR revoke_reason IN ('logout', 'rotated', 'reuse_detected', 'account_deleted', 'admin', 'security'))),
  CONSTRAINT refresh_token_family_absolute_ck CHECK (absolute_expires_at IS NULL OR absolute_expires_at > created_at),
  CONSTRAINT refresh_token_family_auth_ck CHECK (authenticated_at <= created_at + interval '1 minute')
);
CREATE INDEX refresh_token_family_user_idx ON identity.refresh_token_family (user_id) WHERE revoked_at IS NULL;

CREATE TABLE identity.refresh_token (
  id          uuid        NOT NULL DEFAULT uuidv7(),
  family_id   uuid        NOT NULL,
  token_hash  bytea       NOT NULL,
  parent_id   uuid,
  issued_at   timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  CONSTRAINT refresh_token_pk PRIMARY KEY (id),
  CONSTRAINT refresh_token_family_fk FOREIGN KEY (family_id) REFERENCES identity.refresh_token_family (id) ON DELETE CASCADE,
  CONSTRAINT refresh_token_parent_fk FOREIGN KEY (parent_id) REFERENCES identity.refresh_token (id) ON DELETE CASCADE,
  CONSTRAINT refresh_token_hash_uq UNIQUE (token_hash),
  -- SES-05: tekil ardıllık. İkinci ardıl yapısal olarak yazılamaz.
  CONSTRAINT refresh_token_parent_uq UNIQUE (parent_id),
  CONSTRAINT refresh_token_hash_ck CHECK (octet_length(token_hash) = 32),
  -- PRD §8: refresh 30 gün.
  CONSTRAINT refresh_token_expiry_ck CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '30 days'),
  CONSTRAINT refresh_token_used_ck CHECK (used_at IS NULL OR used_at >= issued_at)
);
CREATE INDEX refresh_token_family_idx ON identity.refresh_token (family_id);

-- Aile: kimlik, istemci, cihaz adı ve zamanlar değişmez; iptal kesindir.
CREATE FUNCTION identity.refresh_token_family_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'refresh token family is revoked' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.client IS DISTINCT FROM OLD.client
     OR NEW.device_label IS DISTINCT FROM OLD.device_label OR NEW.authenticated_at IS DISTINCT FROM OLD.authenticated_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.absolute_expires_at IS DISTINCT FROM OLD.absolute_expires_at THEN
    RAISE EXCEPTION 'refresh token family is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER refresh_token_family_guard BEFORE UPDATE ON identity.refresh_token_family
  FOR EACH ROW EXECUTE FUNCTION identity.refresh_token_family_guard();

-- Token: ardıl yalnız aynı ailedeki kullanılmış token'dan ve etkin ailede doğar; ilk token ailenin tek kökü olur.
-- Güncellemede yalnız `used_at` bir kez dolar.
CREATE FUNCTION identity.refresh_token_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_family identity.refresh_token_family%ROWTYPE;
  v_parent identity.refresh_token%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO v_family FROM identity.refresh_token_family f WHERE f.id = NEW.family_id FOR SHARE;
    IF NOT FOUND OR v_family.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'refresh token family is not active' USING ERRCODE = '55000';
    END IF;
    IF NEW.used_at IS NOT NULL THEN
      RAISE EXCEPTION 'new refresh token cannot be used' USING ERRCODE = '55000';
    END IF;
    IF NEW.parent_id IS NULL THEN
      IF EXISTS (SELECT 1 FROM identity.refresh_token t WHERE t.family_id = NEW.family_id) THEN
        RAISE EXCEPTION 'refresh token family already has a root' USING ERRCODE = '55000';
      END IF;
    ELSE
      SELECT * INTO v_parent FROM identity.refresh_token t WHERE t.id = NEW.parent_id;
      IF NOT FOUND OR v_parent.family_id <> NEW.family_id OR v_parent.used_at IS NULL THEN
        RAISE EXCEPTION 'refresh token parent must be a used token of the same family' USING ERRCODE = '55000';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.family_id IS DISTINCT FROM OLD.family_id
     OR NEW.token_hash IS DISTINCT FROM OLD.token_hash OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
     OR NEW.issued_at IS DISTINCT FROM OLD.issued_at OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR (OLD.used_at IS NOT NULL AND NEW.used_at IS DISTINCT FROM OLD.used_at) THEN
    RAISE EXCEPTION 'refresh token is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER refresh_token_guard BEFORE INSERT OR UPDATE ON identity.refresh_token
  FOR EACH ROW EXECUTE FUNCTION identity.refresh_token_guard();

-- Mobil OIDC girişimi: `state` ve tarayıcı bağlaması yok; misafir üyelik ve bağlama beklemesi yok.
ALTER TABLE identity.oidc_attempt
  DROP CONSTRAINT oidc_attempt_client_ck,
  DROP CONSTRAINT oidc_attempt_hash_ck,
  ALTER COLUMN state_hash DROP NOT NULL,
  ALTER COLUMN binding_hash DROP NOT NULL,
  ADD CONSTRAINT oidc_attempt_client_ck CHECK (client IN ('web', 'mobile')),
  ADD CONSTRAINT oidc_attempt_hash_ck CHECK (
    octet_length(nonce_hash) = 32
    AND CASE client
          WHEN 'web' THEN coalesce(octet_length(state_hash), 0) = 32 AND coalesce(octet_length(binding_hash), 0) = 32
          ELSE state_hash IS NULL AND binding_hash IS NULL
        END),
  ADD CONSTRAINT oidc_attempt_mobile_ck CHECK (client = 'web' OR (guest_member_id IS NULL AND status <> 'link_pending'));

-- Etkin mobil aile: iptal edilmemiş, mutlak süresi geçmemiş ve hâlâ yenilenebilir (kullanılmamış, süresi geçmemiş
-- token'ı var). Veri dökümü bağlantısı bu aileye bağlanabilir.
CREATE FUNCTION identity.refresh_family_is_live(p_family uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM identity.refresh_token_family f
     WHERE f.id = p_family AND f.user_id = p_user AND f.revoked_at IS NULL
       AND (f.absolute_expires_at IS NULL OR f.absolute_expires_at > now())
       AND EXISTS (SELECT 1 FROM identity.refresh_token t
                    WHERE t.family_id = f.id AND t.used_at IS NULL AND t.expires_at > now()));
$$;
REVOKE ALL ON FUNCTION identity.refresh_family_is_live(uuid, uuid) FROM PUBLIC;

-- getDataExport (0042 ile aynı) ve consume_data_export: bağlantıyı alan oturum web oturumu ya da mobil aile olabilir.
CREATE OR REPLACE FUNCTION identity.issue_data_export_link(p_export uuid, p_session uuid, p_hash bytea)
RETURNS TABLE (id uuid, status text, created_at timestamptz, expires_at timestamptz, link_expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid := identity.actor_user();
BEGIN
  PERFORM 1 FROM identity.session s
   WHERE s.id = p_session AND s.user_id = v_user AND s.kind = 'user' AND s.revoked_at IS NULL
     AND s.absolute_expires_at > now() AND s.idle_expires_at > now();
  IF NOT FOUND AND NOT identity.refresh_family_is_live(p_session, v_user) THEN
    RAISE EXCEPTION 'valid session required' USING ERRCODE = '42501';
  END IF;
  UPDATE identity.data_export_request r SET status = 'expired', download_token_hash = NULL, link_session_id = NULL,
         link_expires_at = NULL
   WHERE r.id = p_export AND r.user_id = v_user AND r.status = 'ready' AND r.expires_at <= now();
  IF p_hash IS NOT NULL THEN
    UPDATE identity.data_export_request r
       SET download_token_hash = p_hash, link_session_id = p_session,
           link_expires_at = least(now() + interval '15 minutes', r.expires_at)
     WHERE r.id = p_export AND r.user_id = v_user AND r.status = 'ready';
  END IF;
  RETURN QUERY
    SELECT r.id, r.status, r.created_at, r.expires_at, r.link_expires_at FROM identity.data_export_request r
     WHERE r.id = p_export AND r.user_id = v_user;
END
$$;

CREATE OR REPLACE FUNCTION identity.consume_data_export(p_hash bytea)
RETURNS TABLE (user_id uuid, document jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid;
BEGIN
  UPDATE identity.data_export_request r
     SET status = 'downloaded', downloaded_at = now(), download_token_hash = NULL, link_session_id = NULL,
         link_expires_at = NULL
   WHERE r.download_token_hash = p_hash AND r.status = 'ready' AND r.link_expires_at > now() AND r.expires_at > now()
     AND EXISTS (SELECT 1 FROM identity.app_user u WHERE u.id = r.user_id AND u.status = 'active')
     AND (EXISTS (SELECT 1 FROM identity.session s
                   WHERE s.id = r.link_session_id AND s.user_id = r.user_id AND s.revoked_at IS NULL
                     AND s.absolute_expires_at > now() AND s.idle_expires_at > now())
          OR identity.refresh_family_is_live(r.link_session_id, r.user_id))
  RETURNING r.user_id INTO v_user;
  IF v_user IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT v_user, identity.data_export_document(v_user);
END
$$;

-- Veri dökümü (ACC-07): önceki belge + mobil oturumlar (cihaz adı, platform, zamanlar; token ve özet yok).
ALTER FUNCTION identity.data_export_document(uuid) RENAME TO data_export_document_v2;
CREATE FUNCTION identity.data_export_document(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
  SELECT identity.data_export_document_v2(p_user) || jsonb_build_object(
    'mobileSessions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('client', f.client, 'deviceLabel', f.device_label, 'createdAt', f.created_at,
               'lastRefreshedAt', (SELECT max(t.issued_at) FROM identity.refresh_token t WHERE t.family_id = f.id),
               'revokedAt', f.revoked_at, 'revokeReason', f.revoke_reason)
               ORDER BY f.created_at, f.id)
        FROM identity.refresh_token_family f WHERE f.user_id = p_user), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION identity.data_export_document(uuid) FROM PUBLIC;

-- migrate:down
DROP FUNCTION identity.data_export_document(uuid);
ALTER FUNCTION identity.data_export_document_v2(uuid) RENAME TO data_export_document;

CREATE OR REPLACE FUNCTION identity.consume_data_export(p_hash bytea)
RETURNS TABLE (user_id uuid, document jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid;
BEGIN
  UPDATE identity.data_export_request r
     SET status = 'downloaded', downloaded_at = now(), download_token_hash = NULL, link_session_id = NULL,
         link_expires_at = NULL
   WHERE r.download_token_hash = p_hash AND r.status = 'ready' AND r.link_expires_at > now() AND r.expires_at > now()
     AND EXISTS (SELECT 1 FROM identity.app_user u WHERE u.id = r.user_id AND u.status = 'active')
     AND EXISTS (SELECT 1 FROM identity.session s
                  WHERE s.id = r.link_session_id AND s.user_id = r.user_id AND s.revoked_at IS NULL
                    AND s.absolute_expires_at > now() AND s.idle_expires_at > now())
  RETURNING r.user_id INTO v_user;
  IF v_user IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT v_user, identity.data_export_document(v_user);
END
$$;

CREATE OR REPLACE FUNCTION identity.issue_data_export_link(p_export uuid, p_session uuid, p_hash bytea)
RETURNS TABLE (id uuid, status text, created_at timestamptz, expires_at timestamptz, link_expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid := identity.actor_user();
BEGIN
  PERFORM 1 FROM identity.session s
   WHERE s.id = p_session AND s.user_id = v_user AND s.kind = 'user' AND s.revoked_at IS NULL
     AND s.absolute_expires_at > now() AND s.idle_expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'valid session required' USING ERRCODE = '42501';
  END IF;
  UPDATE identity.data_export_request r SET status = 'expired', download_token_hash = NULL, link_session_id = NULL,
         link_expires_at = NULL
   WHERE r.id = p_export AND r.user_id = v_user AND r.status = 'ready' AND r.expires_at <= now();
  IF p_hash IS NOT NULL THEN
    UPDATE identity.data_export_request r
       SET download_token_hash = p_hash, link_session_id = p_session,
           link_expires_at = least(now() + interval '15 minutes', r.expires_at)
     WHERE r.id = p_export AND r.user_id = v_user AND r.status = 'ready';
  END IF;
  RETURN QUERY
    SELECT r.id, r.status, r.created_at, r.expires_at, r.link_expires_at FROM identity.data_export_request r
     WHERE r.id = p_export AND r.user_id = v_user;
END
$$;

DROP FUNCTION identity.refresh_family_is_live(uuid, uuid);

DELETE FROM identity.oidc_attempt WHERE client = 'mobile';
ALTER TABLE identity.oidc_attempt
  DROP CONSTRAINT oidc_attempt_mobile_ck,
  DROP CONSTRAINT oidc_attempt_hash_ck,
  DROP CONSTRAINT oidc_attempt_client_ck,
  ALTER COLUMN state_hash SET NOT NULL,
  ALTER COLUMN binding_hash SET NOT NULL,
  ADD CONSTRAINT oidc_attempt_client_ck CHECK (client = 'web'),
  ADD CONSTRAINT oidc_attempt_hash_ck CHECK (
    octet_length(state_hash) = 32 AND octet_length(binding_hash) = 32 AND octet_length(nonce_hash) = 32);

DROP TRIGGER refresh_token_guard ON identity.refresh_token;
DROP FUNCTION identity.refresh_token_guard();
DROP TRIGGER refresh_token_family_guard ON identity.refresh_token_family;
DROP FUNCTION identity.refresh_token_family_guard();
DROP TABLE identity.refresh_token;
DROP TABLE identity.refresh_token_family;
