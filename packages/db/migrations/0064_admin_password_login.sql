-- migrate:up
-- Yönetim panelinde şifreli giriş (ADM-S, dilim A; 21.12.2026 sahip kararı): kullanıcı adı ya da e-posta + şifre ve
-- zorunlu ikinci adım (TOTP, RFC 6238). SSO akışı (0060) olduğu gibi kalır; iki yol aynı `identity.admin_session`
-- tablosuna oturum açar. Yerel hesap, `identity.admin_user` satırıdır: `idp_issuer = 'urn:travel:admin-local'`,
-- `idp_subject` rastgele uuid. Rol yine uygulamada tutulur (0060, 0062).
-- Kontroller: AUT-01, AUT-02, AUT-04, PWD-01, PWD-04, SES-02, AZ-05, LOG-02, DAT-01.
--
-- 1. `identity.admin_local_credential`: kullanıcı adı ve şifre özeti (Argon2id, PHC metni; PWD-04). Şifrenin kendisi
--    hiçbir yerde saklanmaz. Hesabı ve şifreyi yalnız operatör komutu yazar (tablo sahibi, migrator); api-admin yalnız
--    okur ve başarılı girişte maliyet sürümünü yükseltmek için özeti yeniler (`password_hash`). Yalnız yerel hesaba
--    bağlanır: SSO hesabına şifre eklenemez (AUT-04: daha zayıf yan yol yok).
-- 2. `identity.admin_totp`: doğrulanmış TOTP sırrı (uygulamada AES-256-GCM ile şifreli) ve kabul edilen son zaman adımı.
--    Adım yalnız ileri gider: aynı kod ikinci kez kabul edilmez (AUT-01). Sır değişmez; sıfırlama satırı silmektir
--    (yalnız operatör komutu).
-- 3. `identity.admin_password_attempt`: şifre adımını geçmiş giriş bileti; OTURUM DEĞİLDİR ve hiçbir yetki vermez
--    (AUT-01). Tarayıcı bağlaması yalnız özetle saklanır, ömür en çok 10 dakika, en çok 5 yanlış kod; 5. yanlışta bilet
--    biter. İlk girişte (`enroll`) bekleyen sır bilette durur, bilet bitince silinir.
-- 4. Şifre değişince ya da TOTP sıfırlanınca hesabın açık oturumları ve bekleyen biletleri aynı transaction'da kapanır
--    (AUT-04, SES-02).
-- 5. Yerel hesapta e-posta tektir (e-postayla giriş tek satır bulur).
-- 6. Saklama adımı `admin_password_attempt` (süresinden 1 gün sonra): 0063 adım fonksiyonu yeni adla iç çağrı olur
--    (0060 ve 0063 ile aynı kalıp).

-- 5. Yerel hesapta e-posta tek.
CREATE UNIQUE INDEX admin_user_local_email_uq ON identity.admin_user (email) WHERE idp_issuer = 'urn:travel:admin-local';

-- 1. Kullanıcı adı ve şifre özeti.
CREATE TABLE identity.admin_local_credential (
  admin_user_id       uuid        NOT NULL,
  username            text        NOT NULL,
  password_hash       text        NOT NULL,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_local_credential_pk PRIMARY KEY (admin_user_id),
  CONSTRAINT admin_local_credential_user_fk FOREIGN KEY (admin_user_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_local_credential_username_uq UNIQUE (username),
  -- Küçük harf; `@` içermez: e-posta ile karışmaz.
  CONSTRAINT admin_local_credential_username_ck CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  -- Yalnız Argon2id PHC metni (PWD-04); düz metin ya da başka bir özet yazılamaz.
  CONSTRAINT admin_local_credential_hash_ck CHECK (
    char_length(password_hash) <= 200
    AND password_hash ~ '^\$argon2id\$v=19\$m=[0-9]{4,8},t=[0-9]{1,3},p=[0-9]{1,3}\$[A-Za-z0-9+/]{22,86}\$[A-Za-z0-9+/]{43,86}$'),
  CONSTRAINT admin_local_credential_changed_ck CHECK (password_changed_at >= created_at)
);

CREATE FUNCTION identity.admin_local_credential_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM identity.admin_user u
                    WHERE u.id = NEW.admin_user_id AND u.idp_issuer = 'urn:travel:admin-local') THEN
      RAISE EXCEPTION 'password credential requires a local admin account' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id OR NEW.username IS DISTINCT FROM OLD.username
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'admin credential identity is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW.password_changed_at < OLD.password_changed_at OR NEW.password_changed_at > now() + interval '1 minute' THEN
    RAISE EXCEPTION 'password change time only moves forward' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_local_credential_guard BEFORE INSERT OR UPDATE ON identity.admin_local_credential
  FOR EACH ROW EXECUTE FUNCTION identity.admin_local_credential_guard();

-- 2. Doğrulanmış TOTP.
CREATE TABLE identity.admin_totp (
  admin_user_id uuid        NOT NULL,
  secret_enc    bytea       NOT NULL,
  confirmed_at  timestamptz NOT NULL DEFAULT now(),
  last_step     bigint      NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_totp_pk PRIMARY KEY (admin_user_id),
  CONSTRAINT admin_totp_user_fk FOREIGN KEY (admin_user_id) REFERENCES identity.admin_user (id),
  -- Sürüm (1) + IV (12) + etiket (16) + şifreli sır (en az 16 bayt).
  CONSTRAINT admin_totp_secret_ck CHECK (octet_length(secret_enc) BETWEEN 45 AND 128),
  CONSTRAINT admin_totp_step_ck CHECK (last_step > 0)
);

CREATE FUNCTION identity.admin_totp_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM identity.admin_user u
                    WHERE u.id = NEW.admin_user_id AND u.idp_issuer = 'urn:travel:admin-local') THEN
      RAISE EXCEPTION 'totp requires a local admin account' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id OR NEW.secret_enc IS DISTINCT FROM OLD.secret_enc
     OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'admin totp secret is immutable' USING ERRCODE = '55000';
  END IF;
  -- Kod yeniden kullanılamaz: kabul edilen adım yalnız ileri gider (AUT-01).
  IF NEW.last_step <= OLD.last_step THEN
    RAISE EXCEPTION 'totp step must advance' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_totp_guard BEFORE INSERT OR UPDATE ON identity.admin_totp
  FOR EACH ROW EXECUTE FUNCTION identity.admin_totp_guard();

-- 3. Giriş bileti.
CREATE TABLE identity.admin_password_attempt (
  id                 uuid        NOT NULL,
  admin_user_id      uuid        NOT NULL,
  binding_hash       bytea       NOT NULL,
  stage              text        NOT NULL,
  pending_secret_enc bytea,
  failed_count       smallint    NOT NULL DEFAULT 0,
  status             text        NOT NULL DEFAULT 'pending',
  created_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  finished_at        timestamptz,
  CONSTRAINT admin_password_attempt_pk PRIMARY KEY (id),
  CONSTRAINT admin_password_attempt_user_fk FOREIGN KEY (admin_user_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_password_attempt_hash_ck CHECK (octet_length(binding_hash) = 32),
  CONSTRAINT admin_password_attempt_stage_ck CHECK (stage IN ('totp', 'enroll')),
  -- Bekleyen sır yalnız açık `enroll` biletinde durur; bilet bitince silinir.
  CONSTRAINT admin_password_attempt_secret_ck CHECK ((stage = 'enroll' AND status = 'pending') = (pending_secret_enc IS NOT NULL)),
  CONSTRAINT admin_password_attempt_secret_len_ck CHECK (
    pending_secret_enc IS NULL OR octet_length(pending_secret_enc) BETWEEN 45 AND 128),
  CONSTRAINT admin_password_attempt_failed_ck CHECK (failed_count BETWEEN 0 AND 5),
  CONSTRAINT admin_password_attempt_status_ck CHECK (status IN ('pending', 'completed', 'failed')),
  -- 5. yanlış kod bileti bitirir (AUT-02).
  CONSTRAINT admin_password_attempt_limit_ck CHECK (failed_count < 5 OR status = 'failed'),
  CONSTRAINT admin_password_attempt_finished_ck CHECK ((status <> 'pending') = (finished_at IS NOT NULL)),
  CONSTRAINT admin_password_attempt_expiry_ck CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes')
);
CREATE INDEX admin_password_attempt_expires_idx ON identity.admin_password_attempt (expires_at);
CREATE INDEX admin_password_attempt_user_idx ON identity.admin_password_attempt (admin_user_id) WHERE status = 'pending';

CREATE FUNCTION identity.admin_password_attempt_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.failed_count <> 0 THEN
      RAISE EXCEPTION 'admin password attempt must start pending' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'admin password attempt is finished' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id
     OR NEW.binding_hash IS DISTINCT FROM OLD.binding_hash OR NEW.stage IS DISTINCT FROM OLD.stage
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'admin password attempt binding is immutable' USING ERRCODE = '55000';
  END IF;
  -- Yanlış kod sayacı geri gitmez ve atlamaz.
  IF NEW.failed_count NOT IN (OLD.failed_count, OLD.failed_count + 1) THEN
    RAISE EXCEPTION 'admin password attempt counter only moves one step forward' USING ERRCODE = '55000';
  END IF;
  -- Bekleyen sır değiştirilemez; yalnız silinir.
  IF NEW.pending_secret_enc IS NOT NULL AND NEW.pending_secret_enc IS DISTINCT FROM OLD.pending_secret_enc THEN
    RAISE EXCEPTION 'admin password attempt secret is immutable' USING ERRCODE = '55000';
  END IF;
  -- Süresi geçen bilet oturuma çevrilemez (uygulama hatasıyla bile).
  IF NEW.status = 'completed' AND OLD.expires_at <= now() THEN
    RAISE EXCEPTION 'admin password attempt is expired' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_password_attempt_guard BEFORE INSERT OR UPDATE ON identity.admin_password_attempt
  FOR EACH ROW EXECUTE FUNCTION identity.admin_password_attempt_guard();

-- 4. Şifre değişimi ve TOTP sıfırlama: açık oturumlar ve bekleyen biletler aynı transaction'da kapanır (AUT-04, SES-02).
--    Maliyet yükseltme (yalnız `password_hash` değişir, `password_changed_at` değişmez) oturum kapatmaz.
CREATE FUNCTION identity.admin_local_auth_changed_revoke() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE identity.admin_session SET revoked_at = now(), revoke_reason = 'security'
   WHERE admin_user_id = OLD.admin_user_id AND revoked_at IS NULL;
  UPDATE identity.admin_password_attempt SET status = 'failed', finished_at = now(), pending_secret_enc = NULL
   WHERE admin_user_id = OLD.admin_user_id AND status = 'pending';
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_local_auth_changed_revoke() FROM PUBLIC;
CREATE TRIGGER admin_local_credential_changed_revoke AFTER UPDATE OF password_changed_at ON identity.admin_local_credential
  FOR EACH ROW WHEN (NEW.password_changed_at IS DISTINCT FROM OLD.password_changed_at)
  EXECUTE FUNCTION identity.admin_local_auth_changed_revoke();
CREATE TRIGGER admin_totp_removed_revoke AFTER DELETE ON identity.admin_totp
  FOR EACH ROW EXECUTE FUNCTION identity.admin_local_auth_changed_revoke();

-- 6. Saklama adımı: 0063 fonksiyonu yeni adla iç çağrı olur.
ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0063;
REVOKE ALL ON FUNCTION platform.retention_step_0063(text, integer) FROM PUBLIC, app_worker;

CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step = 'admin_password_attempt' AND (p_batch IS NULL OR p_batch < 1 OR p_batch > 5000) THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  CASE p_step
    -- Biten ya da süresi geçen giriş bileti 1 gün sonra (SSO girişimiyle aynı süre). Girişin kendisi denetim
    -- kaydında, başarısızlık güvenlik olayında kalır.
    WHEN 'admin_password_attempt' THEN
      DELETE FROM identity.admin_password_attempt a
       WHERE a.id IN (SELECT x.id FROM identity.admin_password_attempt x
                       WHERE x.expires_at < now() - interval '1 day'
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSE
      n := platform.retention_step_0063(p_step, p_batch);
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
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt']::text[]
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run']::text[]
$$;

DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0063(text, integer) RENAME TO retention_step;
-- 0063 durumunda worker bu fonksiyonu çağırır (grants.sql geri almadan sonra çalışmaz).
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;

DROP TRIGGER admin_totp_removed_revoke ON identity.admin_totp;
DROP TRIGGER admin_local_credential_changed_revoke ON identity.admin_local_credential;
DROP FUNCTION identity.admin_local_auth_changed_revoke();
DROP TRIGGER admin_password_attempt_guard ON identity.admin_password_attempt;
DROP FUNCTION identity.admin_password_attempt_guard();
DROP TABLE identity.admin_password_attempt;
DROP TRIGGER admin_totp_guard ON identity.admin_totp;
DROP FUNCTION identity.admin_totp_guard();
DROP TABLE identity.admin_totp;
DROP TRIGGER admin_local_credential_guard ON identity.admin_local_credential;
DROP FUNCTION identity.admin_local_credential_guard();
DROP TABLE identity.admin_local_credential;
DROP INDEX identity.admin_user_local_email_uq;
