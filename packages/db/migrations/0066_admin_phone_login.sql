-- migrate:up
-- Yönetim panelinde telefonla giriş (ADM-15; G-104, Karar 31). Telefon şifrenin yerine geçen BİRİNCİ adımdır: doğru
-- SMS kodu yalnız 0064'ün giriş biletini verir, oturum yine doğrulayıcı uygulamadaki kodla (TOTP) açılır (AUT-01).
-- Kontroller: AUT-01, AUT-02, RES-01, AZ-05, LOG-01, LOG-02, DAT-01.
--
-- 1. `identity.admin_phone`: yerel (şifreli) admin hesabına bağlı, doğrulanmış sayılan numara (E.164). Hesap başına bir,
--    numara başına bir hesap. Yalnız operatör komutu (migrator; `admin-local set-phone`) yazar; api-admin okur. TOTP
--    yalnız yerel hesapta olduğu için (0064) SSO hesabına numara bağlanamaz.
-- 2. `identity.admin_phone_challenge`: SMS ile giden 6 haneli kodun girişimi. Ne istemcideki challenge değeri ne kod
--    saklanır: challenge'ın SHA-256 özeti ve kodun HMAC'i (anahtar api-admin'de, challenge kimliğine bağlı). En çok
--    5 dakika, tek kullanımlık, en çok 5 yanlış (5. yanlış girişimi bitirir); hesap başına tek bekleyen girişim (yeni
--    istek eskisini `superseded` yapar). Numara değişince ya da silinince bekleyen girişim aynı transaction'da kapanır.
-- 3. `identity.admin_password_attempt.first_factor`: bilet şifreyle (`pwd`) mi telefonla (`sms`) mı açıldı; oturumun
--    `amr` değeri buradan (RFC 8176: `pwd` + `otp` ya da `sms` + `otp`). Değişmez (0064 tetikleyicisi genişler).
-- 4. `notifications.sms_outbox`: SMS kutusu. api-admin kutuya ve olay kutusuna doğrudan yazamaz; yalnız
--    `identity.admin_enqueue_sms` ile: tek şablon (`admin_login_code`), alıcı numara istemciden ya da çağırandan değil
--    bekleyen girişimin hesabına bağlı numaradan okunur, kod zarf şifreli gelir, son geçerlilik girişiminkiyle aynı an.
--    Satır ve `sms.queued` olayı aynı transaction'da. worker satırı okur ve durumunu yazar; son durumda gizli yük silinir.
-- 5. Saklama adımları `admin_phone_challenge` (süresinden 1 gün sonra) ve `sms_outbox` (son geçerlilikten 1 gün sonra;
--    numara satırla birlikte gider): 0065 adım fonksiyonu yeni adla iç çağrı olur (0060, 0063, 0064, 0065 ile aynı kalıp).

-- 1. Hesaba bağlı numara.
CREATE TABLE identity.admin_phone (
  admin_user_id uuid        NOT NULL,
  phone_e164    text        NOT NULL,
  verified_at   timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_phone_pk PRIMARY KEY (admin_user_id),
  CONSTRAINT admin_phone_user_fk FOREIGN KEY (admin_user_id) REFERENCES identity.admin_user (id),
  -- Numara başına tek hesap (AUT-02: aynı numaraya giden kod iki hesabı açmaz).
  CONSTRAINT admin_phone_number_uq UNIQUE (phone_e164),
  CONSTRAINT admin_phone_number_ck CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$')
);

CREATE FUNCTION identity.admin_phone_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM identity.admin_user u
                    WHERE u.id = NEW.admin_user_id AND u.idp_issuer = 'urn:travel:admin-local') THEN
      RAISE EXCEPTION 'phone login requires a local admin account' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'admin phone owner is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_phone_guard BEFORE INSERT OR UPDATE ON identity.admin_phone
  FOR EACH ROW EXECUTE FUNCTION identity.admin_phone_guard();

-- 2. SMS kodu girişimi.
CREATE TABLE identity.admin_phone_challenge (
  id             uuid        NOT NULL,
  admin_user_id  uuid        NOT NULL,
  challenge_hash bytea       NOT NULL,
  code_hash      bytea       NOT NULL,
  failed_count   smallint    NOT NULL DEFAULT 0,
  status         text        NOT NULL DEFAULT 'pending',
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  finished_at    timestamptz,
  CONSTRAINT admin_phone_challenge_pk PRIMARY KEY (id),
  CONSTRAINT admin_phone_challenge_user_fk FOREIGN KEY (admin_user_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_phone_challenge_hash_uq UNIQUE (challenge_hash),
  CONSTRAINT admin_phone_challenge_hash_ck CHECK (octet_length(challenge_hash) = 32 AND octet_length(code_hash) = 32),
  CONSTRAINT admin_phone_challenge_status_ck CHECK (status IN ('pending', 'completed', 'failed', 'superseded')),
  CONSTRAINT admin_phone_challenge_failed_ck CHECK (failed_count BETWEEN 0 AND 5),
  -- 5. yanlış kod girişimi bitirir (AUT-02).
  CONSTRAINT admin_phone_challenge_limit_ck CHECK (failed_count < 5 OR status = 'failed'),
  CONSTRAINT admin_phone_challenge_finished_ck CHECK ((status <> 'pending') = (finished_at IS NOT NULL)),
  CONSTRAINT admin_phone_challenge_expiry_ck CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes')
);
-- Hesap başına tek bekleyen girişim: yeni istek eskisini kapatmadan satır ekleyemez.
CREATE UNIQUE INDEX admin_phone_challenge_pending_uq ON identity.admin_phone_challenge (admin_user_id) WHERE status = 'pending';
CREATE INDEX admin_phone_challenge_expires_idx ON identity.admin_phone_challenge (expires_at);

CREATE FUNCTION identity.admin_phone_challenge_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.failed_count <> 0 THEN
      RAISE EXCEPTION 'admin phone challenge must start pending' USING ERRCODE = '55000';
    END IF;
    -- Yalnız numarası bağlı hesaba (kod başka bir hesaba ya da numarasız hesaba üretilemez).
    IF NOT EXISTS (SELECT 1 FROM identity.admin_phone p WHERE p.admin_user_id = NEW.admin_user_id) THEN
      RAISE EXCEPTION 'phone challenge requires a bound phone' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'admin phone challenge is finished' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id
     OR NEW.challenge_hash IS DISTINCT FROM OLD.challenge_hash OR NEW.code_hash IS DISTINCT FROM OLD.code_hash
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'admin phone challenge binding is immutable' USING ERRCODE = '55000';
  END IF;
  -- Yanlış kod sayacı geri gitmez ve atlamaz.
  IF NEW.failed_count NOT IN (OLD.failed_count, OLD.failed_count + 1) THEN
    RAISE EXCEPTION 'admin phone challenge counter only moves one step forward' USING ERRCODE = '55000';
  END IF;
  -- Süresi geçen kod bilet açamaz (uygulama hatasıyla bile).
  IF NEW.status = 'completed' AND OLD.expires_at <= now() THEN
    RAISE EXCEPTION 'admin phone challenge is expired' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_phone_challenge_guard BEFORE INSERT OR UPDATE ON identity.admin_phone_challenge
  FOR EACH ROW EXECUTE FUNCTION identity.admin_phone_challenge_guard();

-- Numara değişince ya da silinince (operatör komutu) bekleyen girişim kapanır: eski numaraya giden kod geçmez.
CREATE FUNCTION identity.admin_phone_changed_close() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE identity.admin_phone_challenge SET status = 'failed', finished_at = now()
   WHERE admin_user_id = OLD.admin_user_id AND status = 'pending';
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_phone_changed_close() FROM PUBLIC;
CREATE TRIGGER admin_phone_changed_close AFTER UPDATE OF phone_e164 ON identity.admin_phone
  FOR EACH ROW WHEN (NEW.phone_e164 IS DISTINCT FROM OLD.phone_e164)
  EXECUTE FUNCTION identity.admin_phone_changed_close();
CREATE TRIGGER admin_phone_removed_close AFTER DELETE ON identity.admin_phone
  FOR EACH ROW EXECUTE FUNCTION identity.admin_phone_changed_close();

-- 3. Biletin birinci adımı. Var olan biletler şifreyle açılmıştır.
ALTER TABLE identity.admin_password_attempt
  ADD COLUMN first_factor text NOT NULL DEFAULT 'pwd',
  ADD CONSTRAINT admin_password_attempt_factor_ck CHECK (first_factor IN ('pwd', 'sms'));

CREATE OR REPLACE FUNCTION identity.admin_password_attempt_guard() RETURNS trigger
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
     OR NEW.first_factor IS DISTINCT FROM OLD.first_factor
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

-- 4. SMS kutusu.
CREATE TABLE notifications.sms_outbox (
  id                        uuid        NOT NULL,
  category                  text        NOT NULL DEFAULT 'security',
  to_number                 text        NOT NULL,
  template_code             text        NOT NULL,
  template_version          text        NOT NULL DEFAULT '1',
  payload                   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  secret_payload_ciphertext bytea,
  secret_wrapped_dek        bytea,
  secret_key_version        integer,
  not_after                 timestamptz NOT NULL,
  status                    text        NOT NULL DEFAULT 'queued',
  attempts                  smallint    NOT NULL DEFAULT 0,
  provider_message_id       text,
  last_error_code           text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  sent_at                   timestamptz,
  finished_at               timestamptz,
  CONSTRAINT sms_outbox_pk PRIMARY KEY (id),
  CONSTRAINT sms_outbox_category_ck CHECK (category = 'security'),
  CONSTRAINT sms_outbox_template_ck CHECK (template_code = 'admin_login_code' AND template_version = '1'),
  CONSTRAINT sms_outbox_number_ck CHECK (to_number ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT sms_outbox_payload_ck CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 512),
  CONSTRAINT sms_outbox_status_ck CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'expired')),
  CONSTRAINT sms_outbox_attempts_ck CHECK (attempts BETWEEN 0 AND 10),
  -- Gizli yük üç parçası birlikte; son durumda yük kalmaz (DAT-01).
  CONSTRAINT sms_outbox_secret_ck CHECK (num_nonnulls(secret_payload_ciphertext, secret_wrapped_dek, secret_key_version) IN (0, 3)),
  CONSTRAINT sms_outbox_secret_terminal_ck CHECK (status IN ('queued', 'sending') OR secret_payload_ciphertext IS NULL),
  CONSTRAINT sms_outbox_finished_ck CHECK ((status IN ('sent', 'failed', 'expired')) = (finished_at IS NOT NULL)),
  CONSTRAINT sms_outbox_sent_ck CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT sms_outbox_error_ck CHECK (last_error_code IS NULL OR last_error_code ~ '^[a-z0-9_]{1,64}$'),
  CONSTRAINT sms_outbox_provider_id_ck CHECK (provider_message_id IS NULL OR char_length(provider_message_id) <= 200),
  CONSTRAINT sms_outbox_expiry_ck CHECK (not_after > created_at AND not_after <= created_at + interval '10 minutes')
);
CREATE INDEX sms_outbox_not_after_idx ON notifications.sms_outbox (not_after);

CREATE FUNCTION identity.admin_enqueue_sms(
  p_id uuid,
  p_challenge_id uuid,
  p_secret_ciphertext bytea,
  p_secret_wrapped_dek bytea,
  p_secret_key_version integer,
  p_request_id text,
  p_traceparent text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_number text;
  v_expires timestamptz;
  v_minutes integer;
BEGIN
  IF p_id IS NULL OR p_challenge_id IS NULL OR p_secret_ciphertext IS NULL OR p_secret_wrapped_dek IS NULL
     OR p_secret_key_version IS NULL OR octet_length(p_secret_ciphertext) > 256 OR octet_length(p_secret_wrapped_dek) > 256
     OR char_length(coalesce(p_request_id, '')) > 64 OR char_length(coalesce(p_traceparent, '')) > 64 THEN
    RAISE EXCEPTION 'invalid admin sms arguments' USING ERRCODE = '22023';
  END IF;
  -- Alıcı serbest değildir: yalnız etkin yerel hesabın bekleyen girişimine, hesaba bağlı numaraya.
  SELECT p.phone_e164, c.expires_at, ceil(extract(epoch FROM c.expires_at - c.created_at) / 60)::integer
    INTO v_number, v_expires, v_minutes
    FROM identity.admin_phone_challenge c
    JOIN identity.admin_phone p ON p.admin_user_id = c.admin_user_id
    JOIN identity.admin_user u ON u.id = c.admin_user_id
   WHERE c.id = p_challenge_id AND c.status = 'pending' AND c.expires_at > now() AND u.status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'recipient is not a pending phone challenge' USING ERRCODE = '55000';
  END IF;
  INSERT INTO notifications.sms_outbox (
    id, to_number, template_code, template_version, payload,
    secret_payload_ciphertext, secret_wrapped_dek, secret_key_version, not_after)
  VALUES (
    p_id, v_number, 'admin_login_code', '1', jsonb_build_object('validMinutes', v_minutes),
    p_secret_ciphertext, p_secret_wrapped_dek, p_secret_key_version, v_expires);
  -- Olay, SMS satırıyla aynı transaction'da (41 §12.1); yük yalnız satır kimliği.
  INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload, metadata)
  VALUES (
    uuidv7(), 'sms', p_id, 'sms.queued', 1,
    jsonb_build_object('smsOutboxId', p_id),
    jsonb_strip_nulls(jsonb_build_object('requestId', p_request_id, 'traceparent', p_traceparent)));
END
$$;
REVOKE ALL ON FUNCTION identity.admin_enqueue_sms(uuid, uuid, bytea, bytea, integer, text, text) FROM PUBLIC;

-- 5. Saklama adımları: 0065 fonksiyonu yeni adla iç çağrı olur.
ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0065;
REVOKE ALL ON FUNCTION platform.retention_step_0065(text, integer) FROM PUBLIC, app_worker;

CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step IN ('admin_phone_challenge', 'sms_outbox') AND (p_batch IS NULL OR p_batch < 1 OR p_batch > 5000) THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  CASE p_step
    -- Biten ya da süresi geçen kod girişimi 1 gün sonra (giriş biletiyle aynı süre). Giriş denetim kaydında,
    -- başarısızlık güvenlik olayında kalır.
    WHEN 'admin_phone_challenge' THEN
      DELETE FROM identity.admin_phone_challenge a
       WHERE a.id IN (SELECT x.id FROM identity.admin_phone_challenge x
                       WHERE x.expires_at < now() - interval '1 day'
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    -- SMS satırı (numarasıyla) son geçerlilikten 1 gün sonra; gönderilmemişse kod zaten geçersizdir.
    WHEN 'sms_outbox' THEN
      DELETE FROM notifications.sms_outbox a
       WHERE a.id IN (SELECT x.id FROM notifications.sms_outbox x
                       WHERE x.not_after < now() - interval '1 day'
                       ORDER BY x.not_after LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSE
      n := platform.retention_step_0065(p_step, p_batch);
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
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox']::text[]
$$;

-- migrate:down
-- Kuyrukta bekleyen SMS'ler ve açık kod girişimleri tablolarla birlikte gider (kod en çok 5 dakika geçerlidir).
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration']::text[]
$$;

DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0065(text, integer) RENAME TO retention_step;
-- 0065 durumunda worker bu fonksiyonu çağırır (grants.sql geri almadan sonra çalışmaz).
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;

DROP FUNCTION identity.admin_enqueue_sms(uuid, uuid, bytea, bytea, integer, text, text);
DROP TABLE notifications.sms_outbox;

-- Telefonla açılmış bekleyen bilet geri alınan sürümde şifreli bilet sayılmasın: kapanır.
UPDATE identity.admin_password_attempt SET status = 'failed', finished_at = now(), pending_secret_enc = NULL
 WHERE first_factor = 'sms' AND status = 'pending';
CREATE OR REPLACE FUNCTION identity.admin_password_attempt_guard() RETURNS trigger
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
ALTER TABLE identity.admin_password_attempt DROP CONSTRAINT admin_password_attempt_factor_ck, DROP COLUMN first_factor;

DROP TRIGGER admin_phone_removed_close ON identity.admin_phone;
DROP TRIGGER admin_phone_changed_close ON identity.admin_phone;
DROP FUNCTION identity.admin_phone_changed_close();
DROP TRIGGER admin_phone_challenge_guard ON identity.admin_phone_challenge;
DROP FUNCTION identity.admin_phone_challenge_guard();
DROP TABLE identity.admin_phone_challenge;
DROP TRIGGER admin_phone_guard ON identity.admin_phone;
DROP FUNCTION identity.admin_phone_guard();
DROP TABLE identity.admin_phone;
