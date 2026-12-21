-- migrate:up
-- Yönetim panelinde Google ve Apple ile giriş (ADM-16 Faz B; Karar 33 taslak; 43-api §10). Google ya da Apple, şifrenin
-- yerine geçen BİRİNCİ adımdır: doğrulanmış kimlik yalnız 0064'ün giriş biletini verir, oturum yine doğrulayıcı
-- uygulamadaki kodla (TOTP) açılır (AUT-01). Sağlayıcının ayarı ve anahtarı panelden (0067 `platform.login_provider`).
-- Kontroller: AUT-01, TOK-01, TOK-03, AZ-05, LOG-01, DAT-01.
--
-- 1. `identity.admin_social_attempt`: sağlayıcıya gidiş. `state`, tarayıcı bağlama değeri ve `nonce` yalnız SHA-256 özetiyle;
--    10 dakika, tek yönlü durum. Google: dönüşü panel sayfası alır ve kodu aynı-site isteğiyle iletir (girişim çerezi ve
--    `state`). Apple: dönüş Apple'dan gelen siteler arası POST'tur (çerez gelmez); `state` ile bulunur, doğrulanmış kimlik
--    girişime 2 dakikalık tek kullanımlık devir koduyla (yalnız özeti) yazılır, panel devir kodunu çerezle birlikte
--    gönderince sonuçlanır. Girişim bitince kimlik alanları ve devir özeti silinir.
-- 2. `identity.admin_external_identity`: sağlayıcı kimliği (`provider`, `issuer`, `subject`) ile yerel (şifreli) admin
--    hesabı arasındaki bağ. Hesap başına sağlayıcı başına bir bağ. Yalnız yerel hesaba bağlanır (oturum doğrulayıcı koduyla
--    açılır; TOTP yalnız yerel hesapta, 0064). Bağ değişmez; yalnız son giriş anı ileri gider. Hesap açılmaz (JIT yok).
-- 3. `identity.admin_password_attempt.first_factor` iki değer daha alır: `google`, `apple` (oturumun `amr` değeri buradan).
-- 4. Saklama adımı `admin_social_attempt` (süresinden 1 gün sonra): 0066 adım fonksiyonu yeni adla iç çağrı olur.

-- 1. Sağlayıcıya gidiş girişimi.
CREATE TABLE identity.admin_social_attempt (
  id                 uuid        NOT NULL,
  provider           text        NOT NULL,
  state_hash         bytea       NOT NULL,
  binding_hash       bytea       NOT NULL,
  nonce_hash         bytea       NOT NULL,
  status             text        NOT NULL DEFAULT 'started',
  -- Yalnız Apple, `verified` durumunda: doğrulanmış kimlik ve devir kodunun özeti.
  issuer             text,
  subject            text,
  email              text,
  email_verified     boolean,
  handoff_hash       bytea,
  handoff_expires_at timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  finished_at        timestamptz,
  CONSTRAINT admin_social_attempt_pk PRIMARY KEY (id),
  CONSTRAINT admin_social_attempt_provider_ck CHECK (provider IN ('google', 'apple')),
  CONSTRAINT admin_social_attempt_state_uq UNIQUE (state_hash),
  CONSTRAINT admin_social_attempt_hash_ck CHECK (
    octet_length(state_hash) = 32 AND octet_length(binding_hash) = 32 AND octet_length(nonce_hash) = 32
    AND (handoff_hash IS NULL OR octet_length(handoff_hash) = 32)),
  CONSTRAINT admin_social_attempt_status_ck CHECK (status IN ('started', 'exchanged', 'verified', 'completed', 'failed')),
  -- Devir yalnız Apple'da; kimlik alanları yalnız `verified` durumunda dolu (bitince silinir).
  CONSTRAINT admin_social_attempt_verified_ck CHECK (status <> 'verified' OR provider = 'apple'),
  CONSTRAINT admin_social_attempt_result_ck CHECK (
    num_nonnulls(issuer, subject, email_verified, handoff_hash, handoff_expires_at) = CASE WHEN status = 'verified' THEN 5 ELSE 0 END
    AND (status = 'verified' OR email IS NULL)),
  CONSTRAINT admin_social_attempt_size_ck CHECK (
    (issuer IS NULL OR char_length(issuer) BETWEEN 1 AND 200) AND (subject IS NULL OR char_length(subject) BETWEEN 1 AND 255)
    AND (email IS NULL OR char_length(email) BETWEEN 3 AND 254)),
  CONSTRAINT admin_social_attempt_finished_ck CHECK ((status IN ('completed', 'failed')) = (finished_at IS NOT NULL)),
  CONSTRAINT admin_social_attempt_expiry_ck CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes')
);
CREATE INDEX admin_social_attempt_expires_idx ON identity.admin_social_attempt (expires_at);

CREATE FUNCTION identity.admin_social_attempt_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'started' THEN
      RAISE EXCEPTION 'admin social attempt must start started' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('completed', 'failed') THEN
    RAISE EXCEPTION 'admin social attempt is finished' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.state_hash IS DISTINCT FROM OLD.state_hash OR NEW.binding_hash IS DISTINCT FROM OLD.binding_hash
     OR NEW.nonce_hash IS DISTINCT FROM OLD.nonce_hash
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'admin social attempt binding is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW.status = OLD.status THEN
    RAISE EXCEPTION 'admin social attempt status must move forward' USING ERRCODE = '55000';
  END IF;
  -- Tek yönlü: started → exchanged → (Apple: verified →) completed; her adımdan failed.
  IF NOT ((OLD.status = 'started' AND NEW.status IN ('exchanged', 'failed'))
       OR (OLD.status = 'exchanged' AND NEW.status = 'failed')
       OR (OLD.status = 'exchanged' AND NEW.status = 'completed' AND OLD.provider = 'google')
       OR (OLD.status = 'exchanged' AND NEW.status = 'verified')
       OR (OLD.status = 'verified' AND NEW.status IN ('completed', 'failed'))) THEN
    RAISE EXCEPTION 'admin social attempt status transition not allowed' USING ERRCODE = '55000';
  END IF;
  -- Süresi geçen girişim koda çevrilemez ve sonuçlanamaz (uygulama hatasıyla bile).
  IF NEW.status IN ('exchanged', 'verified') AND OLD.expires_at <= now() THEN
    RAISE EXCEPTION 'admin social attempt is expired' USING ERRCODE = '55000';
  END IF;
  IF NEW.status = 'completed' AND OLD.provider = 'google' AND OLD.expires_at <= now() THEN
    RAISE EXCEPTION 'admin social attempt is expired' USING ERRCODE = '55000';
  END IF;
  -- Devir kodu en çok 2 dakika ve yalnız süresi içinde kullanılır.
  IF NEW.status = 'verified' AND NEW.handoff_expires_at > now() + interval '2 minutes' THEN
    RAISE EXCEPTION 'admin social handoff lives at most two minutes' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'verified' AND NEW.status = 'completed' AND OLD.handoff_expires_at <= now() THEN
    RAISE EXCEPTION 'admin social handoff is expired' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_social_attempt_guard BEFORE INSERT OR UPDATE ON identity.admin_social_attempt
  FOR EACH ROW EXECUTE FUNCTION identity.admin_social_attempt_guard();

-- 2. Sağlayıcı kimliği ↔ yerel admin hesabı.
CREATE TABLE identity.admin_external_identity (
  provider      text        NOT NULL,
  issuer        text        NOT NULL,
  subject       text        NOT NULL,
  admin_user_id uuid        NOT NULL,
  -- Bağ kurulurken sağlayıcının bildirdiği adres (yalnız maskeli gösterilir; eşleştirme yalnız `issuer + subject`).
  email         text,
  linked_at     timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  CONSTRAINT admin_external_identity_pk PRIMARY KEY (provider, issuer, subject),
  CONSTRAINT admin_external_identity_user_fk FOREIGN KEY (admin_user_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_external_identity_user_uq UNIQUE (admin_user_id, provider),
  CONSTRAINT admin_external_identity_provider_ck CHECK (provider IN ('google', 'apple')),
  CONSTRAINT admin_external_identity_size_ck CHECK (
    char_length(issuer) BETWEEN 1 AND 200 AND char_length(subject) BETWEEN 1 AND 255
    AND (email IS NULL OR char_length(email) BETWEEN 3 AND 254))
);

CREATE FUNCTION identity.admin_external_identity_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Yalnız yerel (şifreli) hesaba: oturum doğrulayıcı koduyla açılır (TOTP yalnız yerel hesapta; AUT-01).
    IF NOT EXISTS (SELECT 1 FROM identity.admin_local_credential c WHERE c.admin_user_id = NEW.admin_user_id) THEN
      RAISE EXCEPTION 'external identity requires a local admin account' USING ERRCODE = '55000';
    END IF;
    IF NEW.last_login_at IS NOT NULL THEN
      RAISE EXCEPTION 'external identity starts without login' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.provider IS DISTINCT FROM OLD.provider OR NEW.issuer IS DISTINCT FROM OLD.issuer
     OR NEW.subject IS DISTINCT FROM OLD.subject OR NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id
     OR NEW.email IS DISTINCT FROM OLD.email OR NEW.linked_at IS DISTINCT FROM OLD.linked_at THEN
    RAISE EXCEPTION 'external identity link is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW.last_login_at IS NULL OR (OLD.last_login_at IS NOT NULL AND NEW.last_login_at < OLD.last_login_at) THEN
    RAISE EXCEPTION 'external identity login time only moves forward' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_external_identity_guard BEFORE INSERT OR UPDATE ON identity.admin_external_identity
  FOR EACH ROW EXECUTE FUNCTION identity.admin_external_identity_guard();

-- 3. Biletin birinci adımı.
ALTER TABLE identity.admin_password_attempt
  DROP CONSTRAINT admin_password_attempt_factor_ck,
  ADD CONSTRAINT admin_password_attempt_factor_ck CHECK (first_factor IN ('pwd', 'sms', 'google', 'apple'));

-- 4. Saklama adımı: 0066 fonksiyonu yeni adla iç çağrı olur.
ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0066;
REVOKE ALL ON FUNCTION platform.retention_step_0066(text, integer) FROM PUBLIC, app_worker;

CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step = 'admin_social_attempt' AND (p_batch IS NULL OR p_batch < 1 OR p_batch > 5000) THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  CASE p_step
    -- Biten ya da süresi geçen girişim (devir bekleyen kimliğiyle) 1 gün sonra. Giriş denetim kaydında, başarısızlık
    -- güvenlik olayında kalır.
    WHEN 'admin_social_attempt' THEN
      DELETE FROM identity.admin_social_attempt a
       WHERE a.id IN (SELECT x.id FROM identity.admin_social_attempt x
                       WHERE x.expires_at < now() - interval '1 day'
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSE
      n := platform.retention_step_0066(p_step, p_batch);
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
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt']::text[]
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
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox']::text[]
$$;

DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0066(text, integer) RENAME TO retention_step;
-- 0067 durumunda worker bu fonksiyonu çağırır (grants.sql geri almadan sonra çalışmaz).
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;

-- Google ya da Apple ile açılmış biletler geri alınan sürümde şifreli bilet sayılmasın ve eski kısıta uysun: silinir (bilet
-- en çok 10 dakika geçerlidir; açılan oturum ve denetim kaydı kalır).
DELETE FROM identity.admin_password_attempt WHERE first_factor IN ('google', 'apple');
ALTER TABLE identity.admin_password_attempt
  DROP CONSTRAINT admin_password_attempt_factor_ck,
  ADD CONSTRAINT admin_password_attempt_factor_ck CHECK (first_factor IN ('pwd', 'sms'));

DROP TRIGGER admin_external_identity_guard ON identity.admin_external_identity;
DROP FUNCTION identity.admin_external_identity_guard();
DROP TABLE identity.admin_external_identity;
DROP TRIGGER admin_social_attempt_guard ON identity.admin_social_attempt;
DROP FUNCTION identity.admin_social_attempt_guard();
DROP TABLE identity.admin_social_attempt;
