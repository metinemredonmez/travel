-- migrate:up
-- Admin girişi ve oturumu (ADM-S; 19.12.2026). 40 §8.7, 41 §3 (admin_*), 43-api §10.
-- Kontroller: AUT-01, SES-01, SES-02, SES-04, TOK-03, AZ-05, LOG-01, DAT-01.
--
-- 1. Rol ataması (`admin_role_assignment`): rol her istekte bu tablodan okunur (SES-02, AZ-05). Rol talebi ve ikinci
--    admin onayı ADM-07'de gelir (`admin_role_change_request`); o tablo gelince `granted_via_request_id` FK'si eklenir.
--    Bu dilimde atama yalnız ilk kurulum fonksiyonuyla yazılır (`admin_bootstrap_grant`): sistemde etkin `admin` rolü
--    yoksa, migrator sahipli komutla ve denetim kaydıyla (41 §3 "break-glass"). Satır silinmez.
-- 2. Oturum (`admin_session`): token 256 bit, veritabanında SHA-256. Boşta 30 dk, mutlak 8 saat (kısıt). MFA kanıtı
--    (`amr`, `acr`, IdP kimlik doğrulama anı) oturumda saklanır. İptal kesindir. Admin devre dışı kalınca ya da rolü
--    düşürülünce açık oturumları aynı transaction'da iptal edilir (tetikleyici).
-- 3. SSO girişimi (`admin_oidc_attempt`): `state`, `nonce` ve tarayıcı bağlaması yalnız özetle saklanır. Ömür 10 dk;
--    durum tek yönlü. Yeniden doğrulama girişimi (`reauth`) açık bir oturuma bağlıdır.
-- 4. Saklama (DAT-01, 41 §15): biten girişim 1 gün, biten oturum 90 gün sonra silinir (Varsayım). Yeni adımlar 0059 adım
--    fonksiyonunu sarar; worker yetkisi yeni fonksiyona geçer, eski adın yetkisi kalkar (D5-08 ile aynı kural). İki adım
--    `retention_steps()` listesine de eklenir: saatlik iş adımları yalnız bu listeden okur.
-- 5. Genel bakış (A-01): yalnız sayı döndüren migrator sahipli fonksiyon. `app_admin` bu tabloları okumaz (en az yetki).

-- 1. Rol ataması.
CREATE TABLE identity.admin_role_assignment (
  id                     uuid        NOT NULL DEFAULT uuidv7(),
  admin_user_id          uuid        NOT NULL,
  role                   text        NOT NULL,
  granted_via            text        NOT NULL,
  granted_via_request_id uuid,
  granted_at             timestamptz NOT NULL DEFAULT now(),
  revoked_at             timestamptz,
  revoked_via_request_id uuid,
  CONSTRAINT admin_role_assignment_pk PRIMARY KEY (id),
  CONSTRAINT admin_role_assignment_user_fk FOREIGN KEY (admin_user_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_role_assignment_role_ck CHECK (role IN ('ops_editor', 'ops_verifier', 'moderator', 'support', 'admin')),
  CONSTRAINT admin_role_assignment_via_ck CHECK (granted_via IN ('bootstrap', 'request')),
  CONSTRAINT admin_role_assignment_request_ck CHECK ((granted_via = 'request') = (granted_via_request_id IS NOT NULL)),
  CONSTRAINT admin_role_assignment_revoked_ck CHECK (revoked_via_request_id IS NULL OR revoked_at IS NOT NULL),
  CONSTRAINT admin_role_assignment_time_ck CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);
CREATE UNIQUE INDEX admin_role_assignment_active_uq ON identity.admin_role_assignment (admin_user_id, role)
  WHERE revoked_at IS NULL;

-- Atama silinmez ve yalnız geri alınır; verilen rol, kişi ve zaman değişmez.
-- geri-alinamaz: yok; aşağıdaki DELETE/TRUNCATE sözcükleri yalnız bu işlemleri ENGELLEYEN tetikleyicide geçer, veri silinmez (migrations kapısı sözcüğü yakalar).
CREATE FUNCTION identity.admin_role_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'admin role assignments are permanent' USING ERRCODE = '55000';
  END IF;
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'admin role assignment is revoked' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id
     OR NEW.role IS DISTINCT FROM OLD.role OR NEW.granted_via IS DISTINCT FROM OLD.granted_via
     OR NEW.granted_via_request_id IS DISTINCT FROM OLD.granted_via_request_id
     OR NEW.granted_at IS DISTINCT FROM OLD.granted_at THEN
    RAISE EXCEPTION 'admin role assignment is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_role_assignment_guard BEFORE UPDATE OR DELETE ON identity.admin_role_assignment
  FOR EACH ROW EXECUTE FUNCTION identity.admin_role_assignment_guard();
CREATE TRIGGER admin_role_assignment_no_truncate BEFORE TRUNCATE ON identity.admin_role_assignment
  FOR EACH STATEMENT EXECUTE FUNCTION identity.admin_role_assignment_guard();

-- 2. Oturum.
CREATE TABLE identity.admin_session (
  id                  uuid        NOT NULL DEFAULT uuidv7(),
  token_hash          bytea       NOT NULL,
  admin_user_id       uuid        NOT NULL,
  amr                 text[]      NOT NULL,
  acr                 text,
  authenticated_at    timestamptz NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  last_seen_at        timestamptz NOT NULL DEFAULT now(),
  idle_expires_at     timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  last_reauth_at      timestamptz,
  revoked_at          timestamptz,
  revoke_reason       text,
  CONSTRAINT admin_session_pk PRIMARY KEY (id),
  CONSTRAINT admin_session_token_uq UNIQUE (token_hash),
  CONSTRAINT admin_session_user_fk FOREIGN KEY (admin_user_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_session_token_ck CHECK (octet_length(token_hash) = 32),
  -- MFA kanıtı (AUT-01): IdP'nin bildirdiği yöntemler; yalnız `acr` ile kanıtlanan girişte `amr` boş olabilir.
  CONSTRAINT admin_session_amr_ck CHECK (
    cardinality(amr) <= 10 AND array_position(amr, NULL) IS NULL AND (cardinality(amr) >= 1 OR acr IS NOT NULL)),
  CONSTRAINT admin_session_acr_ck CHECK (acr IS NULL OR char_length(acr) BETWEEN 1 AND 200),
  -- IdP saatindeki küçük kayma için 2 dakika pay.
  CONSTRAINT admin_session_auth_ck CHECK (authenticated_at <= created_at + interval '2 minutes'),
  CONSTRAINT admin_session_absolute_ck CHECK (
    absolute_expires_at > created_at AND absolute_expires_at <= created_at + interval '8 hours'),
  CONSTRAINT admin_session_idle_ck CHECK (
    idle_expires_at <= absolute_expires_at AND idle_expires_at <= last_seen_at + interval '30 minutes'),
  CONSTRAINT admin_session_reauth_ck CHECK (last_reauth_at IS NULL OR last_reauth_at >= created_at),
  CONSTRAINT admin_session_revoked_ck CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
  CONSTRAINT admin_session_revoke_reason_ck CHECK (
    revoke_reason IS NULL OR revoke_reason IN ('logout', 'disabled', 'role_changed', 'security'))
);
CREATE INDEX admin_session_user_idx ON identity.admin_session (admin_user_id) WHERE revoked_at IS NULL;
CREATE INDEX admin_session_end_idx ON identity.admin_session (absolute_expires_at);

-- İptal kesin; kimlik, MFA kanıtı ve mutlak süre değişmez. Kayan süre yalnız ileri gider.
CREATE FUNCTION identity.admin_session_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'admin session is revoked' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
     OR NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id OR NEW.amr IS DISTINCT FROM OLD.amr
     OR NEW.acr IS DISTINCT FROM OLD.acr OR NEW.authenticated_at IS DISTINCT FROM OLD.authenticated_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.absolute_expires_at IS DISTINCT FROM OLD.absolute_expires_at THEN
    RAISE EXCEPTION 'admin session binding is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW.last_seen_at < OLD.last_seen_at OR (OLD.last_reauth_at IS NOT NULL AND NEW.last_reauth_at IS DISTINCT FROM OLD.last_reauth_at
     AND (NEW.last_reauth_at IS NULL OR NEW.last_reauth_at < OLD.last_reauth_at)) THEN
    RAISE EXCEPTION 'admin session times only move forward' USING ERRCODE = '55000';
  END IF;
  -- Son kullanım ve yeniden doğrulama anı geleceğe yazılamaz: kayan süre ve 5 dakikalık hassas işlem penceresi
  -- uygulama hatasıyla bile uzatılamaz (AUT-01, SES-03).
  IF NEW.last_seen_at > now() + interval '1 minute'
     OR (NEW.last_reauth_at IS NOT NULL AND NEW.last_reauth_at > now() + interval '1 minute') THEN
    RAISE EXCEPTION 'admin session times cannot be in the future' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_session_guard BEFORE UPDATE ON identity.admin_session
  FOR EACH ROW EXECUTE FUNCTION identity.admin_session_guard();

-- Devre dışı kalan admin ve düşürülen rol: açık oturumlar aynı transaction'da iptal (SES-04, 43-api §10).
CREATE FUNCTION identity.admin_user_disabled_revoke() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE identity.admin_session SET revoked_at = now(), revoke_reason = 'disabled'
   WHERE admin_user_id = NEW.id AND revoked_at IS NULL;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_user_disabled_revoke() FROM PUBLIC;
CREATE TRIGGER admin_user_disabled_revoke AFTER UPDATE OF status ON identity.admin_user
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'disabled')
  EXECUTE FUNCTION identity.admin_user_disabled_revoke();

CREATE FUNCTION identity.admin_role_revoked_revoke() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE identity.admin_session SET revoked_at = now(), revoke_reason = 'role_changed'
   WHERE admin_user_id = NEW.admin_user_id AND revoked_at IS NULL;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_role_revoked_revoke() FROM PUBLIC;
CREATE TRIGGER admin_role_revoked_revoke AFTER UPDATE OF revoked_at ON identity.admin_role_assignment
  FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
  EXECUTE FUNCTION identity.admin_role_revoked_revoke();

-- 3. SSO girişimi.
CREATE TABLE identity.admin_oidc_attempt (
  id           uuid        NOT NULL,
  purpose      text        NOT NULL,
  session_id   uuid,
  state_hash   bytea       NOT NULL,
  binding_hash bytea       NOT NULL,
  nonce_hash   bytea       NOT NULL,
  status       text        NOT NULL DEFAULT 'started',
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  finished_at  timestamptz,
  CONSTRAINT admin_oidc_attempt_pk PRIMARY KEY (id),
  CONSTRAINT admin_oidc_attempt_session_fk FOREIGN KEY (session_id) REFERENCES identity.admin_session (id) ON DELETE CASCADE,
  CONSTRAINT admin_oidc_attempt_purpose_ck CHECK (purpose IN ('login', 'reauth')),
  CONSTRAINT admin_oidc_attempt_session_ck CHECK ((purpose = 'reauth') = (session_id IS NOT NULL)),
  CONSTRAINT admin_oidc_attempt_hash_ck CHECK (
    octet_length(state_hash) = 32 AND octet_length(binding_hash) = 32 AND octet_length(nonce_hash) = 32),
  CONSTRAINT admin_oidc_attempt_status_ck CHECK (status IN ('started', 'exchanged', 'completed', 'failed')),
  CONSTRAINT admin_oidc_attempt_initial_ck CHECK (status <> 'started' OR finished_at IS NULL),
  CONSTRAINT admin_oidc_attempt_finished_ck CHECK ((status IN ('completed', 'failed')) = (finished_at IS NOT NULL)),
  CONSTRAINT admin_oidc_attempt_expiry_ck CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes')
);
CREATE INDEX admin_oidc_attempt_expires_idx ON identity.admin_oidc_attempt (expires_at);
CREATE INDEX admin_oidc_attempt_session_idx ON identity.admin_oidc_attempt (session_id) WHERE session_id IS NOT NULL;

CREATE FUNCTION identity.admin_oidc_attempt_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'started' THEN
      RAISE EXCEPTION 'admin oidc attempt must start in state started' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('completed', 'failed') THEN
    RAISE EXCEPTION 'admin oidc attempt is finished' USING ERRCODE = '55000';
  END IF;
  IF NOT ((OLD.status = 'started' AND NEW.status IN ('exchanged', 'failed'))
       OR (OLD.status = 'exchanged' AND NEW.status IN ('completed', 'failed'))) THEN
    RAISE EXCEPTION 'invalid admin oidc attempt transition % -> %', OLD.status, NEW.status USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.purpose IS DISTINCT FROM OLD.purpose OR NEW.session_id IS DISTINCT FROM OLD.session_id
     OR NEW.state_hash IS DISTINCT FROM OLD.state_hash OR NEW.binding_hash IS DISTINCT FROM OLD.binding_hash
     OR NEW.nonce_hash IS DISTINCT FROM OLD.nonce_hash OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'admin oidc attempt binding is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_oidc_attempt_guard BEFORE INSERT OR UPDATE ON identity.admin_oidc_attempt
  FOR EACH ROW EXECUTE FUNCTION identity.admin_oidc_attempt_guard();

-- İlk kurulum: sistemde etkin `admin` rolü yokken tek kişiye `admin` verir. Yalnız tablo sahibi (migrator) çağırır;
-- hiçbir uygulama rolüne açık değildir. Eşzamanlı iki çağrı tablo kilidiyle sıralanır.
CREATE FUNCTION identity.admin_bootstrap_grant(p_admin_user_id uuid) RETURNS uuid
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

-- 4. Saklama adımları: 0059 fonksiyonu yeni adla iç çağrı olur.
ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0059;
REVOKE ALL ON FUNCTION platform.retention_step_0059(text, integer) FROM PUBLIC, app_worker;

CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step IN ('admin_oidc_attempt', 'admin_session') AND (p_batch IS NULL OR p_batch < 1 OR p_batch > 5000) THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  CASE p_step
    -- Biten ya da süresi geçen SSO girişimi 1 gün sonra.
    WHEN 'admin_oidc_attempt' THEN
      DELETE FROM identity.admin_oidc_attempt a
       WHERE a.id IN (SELECT x.id FROM identity.admin_oidc_attempt x
                       WHERE x.expires_at < now() - interval '1 day'
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    -- Admin oturumu: mutlak süresinin bitiminden 90 gün sonra (iptal edilmiş olsa da bu tarihe göre; Varsayım).
    -- Giriş ve çıkışın kendisi denetim kaydında kalır.
    WHEN 'admin_session' THEN
      DELETE FROM identity.admin_session s
       WHERE s.id IN (SELECT x.id FROM identity.admin_session x
                       WHERE x.absolute_expires_at < now() - interval '90 days'
                       ORDER BY x.absolute_expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSE
      n := platform.retention_step_0059(p_step, p_batch);
  END CASE;
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION platform.retention_step(text, integer) FROM PUBLIC;

-- Saatlik iş adımları bu listeden okur (`apps/api/src/platform/worker/data-retention.ts`).
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session']::text[]
$$;

-- 5. Genel bakış sayıları (A-01). Kişisel veri, kimlik ya da metin döndürmez.
CREATE FUNCTION platform.admin_overview() RETURNS TABLE (
  reports_open           integer,
  reports_sla_breached   integer,
  reports_sla_due_24h    integer,
  licenses_expiring_30d  integer,
  freshness_overdue      integer,
  outbox_pending         integer,
  outbox_oldest_seconds  integer,
  email_failed           integer,
  retention_errors_24h   integer,
  retention_last_ok_at   timestamptz,
  ai_cost_today_micros   bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT
    (SELECT count(*) FROM catalog.report r WHERE r.status IN ('open', 'in_progress'))::integer,
    (SELECT count(*) FROM catalog.report r WHERE r.status IN ('open', 'in_progress') AND r.sla_due_at < now())::integer,
    (SELECT count(*) FROM catalog.report r
      WHERE r.status IN ('open', 'in_progress') AND r.sla_due_at >= now() AND r.sla_due_at < now() + interval '24 hours')::integer,
    (SELECT count(*) FROM catalog.license l
      WHERE l.verification_status = 'verified' AND l.expires_at < now() + interval '30 days')::integer,
    (SELECT count(*) FROM catalog.freshness_task f WHERE f.status = 'open' AND f.due_at < now())::integer,
    (SELECT count(*) FROM platform.outbox o WHERE o.published_at IS NULL)::integer,
    (SELECT COALESCE(floor(extract(epoch FROM now() - min(o.created_at))), 0)
       FROM platform.outbox o WHERE o.published_at IS NULL)::integer,
    (SELECT count(*) FROM notifications.email_outbox e WHERE e.status = 'failed')::integer,
    (SELECT count(*) FROM platform.retention_run r WHERE r.result = 'error' AND r.finished_at > now() - interval '24 hours')::integer,
    (SELECT max(r.finished_at) FROM platform.retention_run r WHERE r.result = 'ok'),
    (SELECT COALESCE(sum(c.cost_micros), 0) FROM assistant.ai_budget_counter c
      WHERE c.actor_ref = '00000000-0000-0000-0000-000000000000'
        AND c.day = (now() AT TIME ZONE 'Europe/Istanbul')::date)::bigint
$$;
REVOKE ALL ON FUNCTION platform.admin_overview() FROM PUBLIC;

-- migrate:down
DROP FUNCTION platform.admin_overview();

CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token']::text[]
$$;

DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0059(text, integer) RENAME TO retention_step;
-- 0059 durumunda worker bu fonksiyonu çağırır (grants.sql geri almadan sonra çalışmaz).
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;

DROP FUNCTION identity.admin_bootstrap_grant(uuid);
DROP TRIGGER admin_oidc_attempt_guard ON identity.admin_oidc_attempt;
DROP FUNCTION identity.admin_oidc_attempt_guard();
DROP TABLE identity.admin_oidc_attempt;
DROP TRIGGER admin_role_revoked_revoke ON identity.admin_role_assignment;
DROP FUNCTION identity.admin_role_revoked_revoke();
DROP TRIGGER admin_user_disabled_revoke ON identity.admin_user;
DROP FUNCTION identity.admin_user_disabled_revoke();
DROP TRIGGER admin_session_guard ON identity.admin_session;
DROP FUNCTION identity.admin_session_guard();
DROP TABLE identity.admin_session;
DROP TRIGGER admin_role_assignment_no_truncate ON identity.admin_role_assignment;
DROP TRIGGER admin_role_assignment_guard ON identity.admin_role_assignment;
DROP FUNCTION identity.admin_role_assignment_guard();
DROP TABLE identity.admin_role_assignment;
