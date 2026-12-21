-- migrate:up
-- Yönetim panelinde kayıt ve e-postayla şifre yenileme (ADM-14; Karar 30 devamı). 0064'ün yerel hesabı üzerine kurulur;
-- şifreli giriş, TOTP ve oturum olduğu gibi kalır.
-- Kontroller: AUT-02, AUT-04, MAIL-01, PWD-04, SES-02, AZ-05, LOG-02, DAT-01.
--
-- 1. `identity.admin_password_reset`: şifre yenileme bağlantısı. Token'ın kendisi saklanmaz, yalnız SHA-256 özeti
--    (bağlantı e-postada `#` sonrasında taşınır). En çok 30 dakika, tek kullanımlık; hesap başına tek bekleyen bağlantı
--    (yeni istek eskisini geçersiz kılar).
-- 2. `identity.admin_registration`: e-posta doğrulaması bekleyen kayıt. Token özeti, kullanıcı adı, e-posta, görünen ad
--    ve Argon2id özeti (şifre istek anında özetlenir; kendisi hiçbir yerde saklanmaz). En çok 60 dakika; adres başına
--    tek bekleyen kayıt. Kayıt bitince (tamamlandı, yenisi geldi, çakıştı) şifre özeti satırdan silinir.
-- 3. api-admin (`app_admin`) en dar yetkide kalır: hesap açamaz, `password_changed_at` yazamaz, bildirim kutusuna ve
--    olay kutusuna doğrudan erişemez. Üç iş migrator sahipli fonksiyonla yapılır:
--    - `identity.admin_reset_password`: bağlantıyı tek kez tüketir ve yeni özeti yazar; 0064 tetikleyicisi aynı
--      transaction'da açık oturumları ve bekleyen giriş biletlerini kapatır. TOTP'ye dokunmaz.
--    - `identity.admin_complete_registration`: kaydı tek kez tüketir, rolsüz yerel hesabı ve şifresini açar. Kullanıcı
--      adı ya da adres bu arada alınmışsa hesap açılmaz, kayıt `conflict` olur.
--    - `identity.admin_enqueue_email`: yalnız dört sabit şablon, yalnız `security` kategorisi; alıcı ya bekleyen kaydın
--      ya da var olan bir admin hesabının adresidir. Şablon değişkeni serbest değildir (yalnız geçerlilik süresi);
--      bağlantı token'ı api-admin'de zarf şifrelenmiş gelir. E-posta satırı ve `email.queued` olayı birlikte yazılır.
-- 4. Saklama adımları `admin_password_reset` ve `admin_registration` (süresinden 1 gün sonra): 0064 adım fonksiyonu
--    yeni adla iç çağrı olur (0060, 0063, 0064 ile aynı kalıp).

-- 1. Şifre yenileme bağlantısı.
CREATE TABLE identity.admin_password_reset (
  id            uuid        NOT NULL,
  admin_user_id uuid        NOT NULL,
  token_hash    bytea       NOT NULL,
  status        text        NOT NULL DEFAULT 'pending',
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  finished_at   timestamptz,
  CONSTRAINT admin_password_reset_pk PRIMARY KEY (id),
  CONSTRAINT admin_password_reset_user_fk FOREIGN KEY (admin_user_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_password_reset_token_uq UNIQUE (token_hash),
  CONSTRAINT admin_password_reset_hash_ck CHECK (octet_length(token_hash) = 32),
  CONSTRAINT admin_password_reset_status_ck CHECK (status IN ('pending', 'used', 'superseded')),
  CONSTRAINT admin_password_reset_finished_ck CHECK ((status <> 'pending') = (finished_at IS NOT NULL)),
  CONSTRAINT admin_password_reset_expiry_ck CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 minutes')
);
-- Hesap başına tek bekleyen bağlantı: yeni istek eskisini kapatmadan satır ekleyemez.
CREATE UNIQUE INDEX admin_password_reset_pending_uq ON identity.admin_password_reset (admin_user_id) WHERE status = 'pending';
CREATE INDEX admin_password_reset_expires_idx ON identity.admin_password_reset (expires_at);

CREATE FUNCTION identity.admin_password_reset_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'admin password reset must start pending' USING ERRCODE = '55000';
    END IF;
    -- Yalnız şifresi olan (yerel) hesaba: SSO hesabına bu yoldan şifre eklenemez (AUT-04).
    IF NOT EXISTS (SELECT 1 FROM identity.admin_local_credential c WHERE c.admin_user_id = NEW.admin_user_id) THEN
      RAISE EXCEPTION 'password reset requires a local admin account' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'admin password reset is finished' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id
     OR NEW.token_hash IS DISTINCT FROM OLD.token_hash OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'admin password reset binding is immutable' USING ERRCODE = '55000';
  END IF;
  -- Süresi geçen bağlantı şifre değiştiremez (uygulama hatasıyla bile).
  IF NEW.status = 'used' AND OLD.expires_at <= now() THEN
    RAISE EXCEPTION 'admin password reset is expired' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_password_reset_guard BEFORE INSERT OR UPDATE ON identity.admin_password_reset
  FOR EACH ROW EXECUTE FUNCTION identity.admin_password_reset_guard();

-- 2. Doğrulama bekleyen kayıt.
CREATE TABLE identity.admin_registration (
  id            uuid        NOT NULL,
  token_hash    bytea       NOT NULL,
  username      text        NOT NULL,
  email         text        NOT NULL,
  display_name  text        NOT NULL,
  password_hash text,
  status        text        NOT NULL DEFAULT 'pending',
  admin_user_id uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  finished_at   timestamptz,
  CONSTRAINT admin_registration_pk PRIMARY KEY (id),
  CONSTRAINT admin_registration_user_fk FOREIGN KEY (admin_user_id) REFERENCES identity.admin_user (id),
  CONSTRAINT admin_registration_token_uq UNIQUE (token_hash),
  CONSTRAINT admin_registration_hash_ck CHECK (octet_length(token_hash) = 32),
  -- 0064 `admin_local_credential` ve 0006 `admin_user` ile aynı kurallar: tamamlanırken yeniden doğrulanır.
  CONSTRAINT admin_registration_username_ck CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  CONSTRAINT admin_registration_email_ck CHECK (
    char_length(email) BETWEEN 3 AND 254 AND email = lower(email) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  CONSTRAINT admin_registration_display_name_ck CHECK (char_length(display_name) BETWEEN 1 AND 80),
  -- Yalnız Argon2id PHC metni (PWD-04); düz metin ya da başka bir özet yazılamaz.
  CONSTRAINT admin_registration_password_ck CHECK (
    password_hash IS NULL
    OR (char_length(password_hash) <= 200
        AND password_hash ~ '^\$argon2id\$v=19\$m=[0-9]{4,8},t=[0-9]{1,3},p=[0-9]{1,3}\$[A-Za-z0-9+/]{22,86}\$[A-Za-z0-9+/]{43,86}$')),
  -- Şifre özeti yalnız bekleyen kayıtta durur; kayıt bitince silinir (DAT-01).
  CONSTRAINT admin_registration_secret_ck CHECK ((status = 'pending') = (password_hash IS NOT NULL)),
  CONSTRAINT admin_registration_status_ck CHECK (status IN ('pending', 'completed', 'superseded', 'conflict')),
  CONSTRAINT admin_registration_finished_ck CHECK ((status <> 'pending') = (finished_at IS NOT NULL)),
  CONSTRAINT admin_registration_account_ck CHECK ((status = 'completed') = (admin_user_id IS NOT NULL)),
  CONSTRAINT admin_registration_expiry_ck CHECK (expires_at > created_at AND expires_at <= created_at + interval '60 minutes')
);
-- Adres başına tek bekleyen kayıt: yeni istek eskisini kapatmadan satır ekleyemez.
CREATE UNIQUE INDEX admin_registration_pending_email_uq ON identity.admin_registration (email) WHERE status = 'pending';
CREATE INDEX admin_registration_expires_idx ON identity.admin_registration (expires_at);

CREATE FUNCTION identity.admin_registration_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.admin_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'admin registration must start pending' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'admin registration is finished' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
     OR NEW.username IS DISTINCT FROM OLD.username OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.display_name IS DISTINCT FROM OLD.display_name OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'admin registration identity is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW.status = 'pending' THEN
    -- Bekleyen kayıtta şifre özeti değişmez: doğrulanan kayıt, istenen şifreyle açılır.
    IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
      RAISE EXCEPTION 'admin registration password is immutable' USING ERRCODE = '55000';
    END IF;
  ELSE
    -- Kayıt bitince özet satırda kalmaz.
    NEW.password_hash := NULL;
  END IF;
  -- Süresi geçen kayıt hesaba çevrilemez (uygulama hatasıyla bile).
  IF NEW.status = 'completed' AND OLD.expires_at <= now() THEN
    RAISE EXCEPTION 'admin registration is expired' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admin_registration_guard BEFORE INSERT OR UPDATE ON identity.admin_registration
  FOR EACH ROW EXECUTE FUNCTION identity.admin_registration_guard();

-- 3a. Bağlantıyı tüket ve şifreyi değiştir. Dönüş: hesabın kimliği; bağlantı yok, bitmiş, süresi geçmiş ya da hesap
--     devre dışıysa NULL (neden ayırt edilmez). Kilit sırası: önce hesap, sonra bağlantı (giriş doğrulaması ve yeni
--     bağlantı isteğiyle aynı sıra; kilitlenme olmaz). Aynı bağlantıyla iki eşzamanlı çağrıdan yalnız biri kazanır.
CREATE FUNCTION identity.admin_reset_password(p_token_hash bytea, p_password_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_admin uuid;
  v_reset uuid;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 OR p_password_hash IS NULL THEN
    RAISE EXCEPTION 'token hash and password hash are required' USING ERRCODE = '22023';
  END IF;
  SELECT x.admin_user_id INTO v_admin FROM identity.admin_password_reset x WHERE x.token_hash = p_token_hash;
  IF v_admin IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM identity.admin_user u
    WHERE u.id = v_admin AND u.status = 'active' AND u.idp_issuer = 'urn:travel:admin-local'
      FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT x.id INTO v_reset FROM identity.admin_password_reset x
   WHERE x.token_hash = p_token_hash AND x.status = 'pending' AND x.expires_at > now()
     FOR UPDATE;
  IF v_reset IS NULL THEN
    RETURN NULL;
  END IF;
  UPDATE identity.admin_password_reset SET status = 'used', finished_at = now() WHERE id = v_reset;
  -- Hesabın başka bekleyen bağlantısı kalmaz (tekil dizin bunu zaten engeller; yine de açıkça kapatılır).
  UPDATE identity.admin_password_reset SET status = 'superseded', finished_at = now()
   WHERE admin_user_id = v_admin AND status = 'pending';
  -- `password_changed_at` değişimi 0064 tetikleyicisini çalıştırır: açık oturumlar ve giriş biletleri kapanır.
  UPDATE identity.admin_local_credential SET password_hash = p_password_hash, password_changed_at = clock_timestamp()
   WHERE admin_user_id = v_admin;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'local credential is missing' USING ERRCODE = '55000';
  END IF;
  RETURN v_admin;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_reset_password(bytea, text) FROM PUBLIC;

-- 3b. Kaydı tüket ve hesabı aç. `outcome`: `completed` (hesap açıldı, `admin_id` dolu), `invalid` (kayıt yok, bitmiş ya
--     da süresi geçmiş) ya da `conflict` (kullanıcı adı ya da adres bu arada alınmış; kayıt kapanır, hesap açılmaz).
--     Adres hangi kaynaktan olursa olsun (yerel ya da SSO) bir admin hesabındaysa çakışmadır: kişi başına tek hesap
--     (0006; dört göz kuralının ön koşulu).
CREATE FUNCTION identity.admin_complete_registration(p_token_hash bytea, OUT outcome text, OUT admin_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r identity.admin_registration%ROWTYPE;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RAISE EXCEPTION 'token hash is required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM identity.admin_registration x
   WHERE x.token_hash = p_token_hash AND x.status = 'pending' AND x.expires_at > now()
     FOR UPDATE;
  IF NOT FOUND THEN
    outcome := 'invalid';
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM identity.admin_user u WHERE u.email = r.email)
     OR EXISTS (SELECT 1 FROM identity.admin_local_credential c WHERE c.username = r.username) THEN
    UPDATE identity.admin_registration SET status = 'conflict', finished_at = now() WHERE id = r.id;
    outcome := 'conflict';
    RETURN;
  END IF;
  BEGIN
    INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name)
    VALUES ('urn:travel:admin-local', gen_random_uuid()::text, r.email, r.display_name)
    RETURNING id INTO admin_id;
    INSERT INTO identity.admin_local_credential (admin_user_id, username, password_hash)
    VALUES (admin_id, r.username, r.password_hash);
  EXCEPTION WHEN unique_violation THEN
    -- Eşzamanlı başka bir kayıt ya da operatör komutu aynı adı ya da adresi az önce aldı.
    admin_id := NULL;
    UPDATE identity.admin_registration SET status = 'conflict', finished_at = now() WHERE id = r.id;
    outcome := 'conflict';
    RETURN;
  END;
  UPDATE identity.admin_registration SET status = 'completed', finished_at = now(), admin_user_id = admin_id WHERE id = r.id;
  outcome := 'completed';
END
$$;
REVOKE ALL ON FUNCTION identity.admin_complete_registration(bytea) FROM PUBLIC;

-- 3c. Admin güvenlik e-postası. Dönüş: satır yazıldıysa true; aynı tekilleştirme anahtarı varsa false (ikinci ileti yok).
--     Bağlantılı şablonlarda (`admin_register_verify`, `admin_password_reset`) zarf şifreli gizli yük ve süre zorunlu;
--     bildirim şablonlarında (`admin_register_exists`, `admin_password_changed`) ikisi de yok.
CREATE FUNCTION identity.admin_enqueue_email(
  p_id uuid,
  p_template text,
  p_to text,
  p_to_hmac bytea,
  p_valid_minutes integer,
  p_secret_ciphertext bytea,
  p_secret_wrapped_dek bytea,
  p_secret_key_version integer,
  p_dedupe_key text,
  p_request_id text,
  p_traceparent text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_link boolean;
  v_rows integer;
BEGIN
  IF p_template IS NULL
     OR p_template NOT IN ('admin_register_verify', 'admin_register_exists', 'admin_password_reset', 'admin_password_changed') THEN
    RAISE EXCEPTION 'template is not an admin security email' USING ERRCODE = '22023';
  END IF;
  v_link := p_template IN ('admin_register_verify', 'admin_password_reset');
  IF p_id IS NULL OR p_to IS NULL OR p_to <> lower(p_to) OR p_to_hmac IS NULL OR octet_length(p_to_hmac) <> 32
     OR p_dedupe_key IS NULL OR p_dedupe_key !~ '^admin-[a-z]+-[A-Za-z0-9_-]{1,100}$'
     OR char_length(coalesce(p_request_id, '')) > 64 OR char_length(coalesce(p_traceparent, '')) > 64 THEN
    RAISE EXCEPTION 'invalid admin email arguments' USING ERRCODE = '22023';
  END IF;
  IF v_link AND (p_secret_ciphertext IS NULL OR p_secret_wrapped_dek IS NULL OR p_secret_key_version IS NULL
                 OR p_valid_minutes IS NULL OR p_valid_minutes < 1 OR p_valid_minutes > 60) THEN
    RAISE EXCEPTION 'link email requires a sealed secret and a validity' USING ERRCODE = '22023';
  END IF;
  IF NOT v_link AND (p_secret_ciphertext IS NOT NULL OR p_secret_wrapped_dek IS NOT NULL OR p_secret_key_version IS NOT NULL
                     OR p_valid_minutes IS NOT NULL) THEN
    RAISE EXCEPTION 'notice email carries no secret' USING ERRCODE = '22023';
  END IF;
  -- Alıcı serbest değildir: doğrulama bağlantısı yalnız bekleyen kaydın adresine, ötekiler yalnız bir admin hesabının
  -- adresine gider.
  IF p_template = 'admin_register_verify' THEN
    IF NOT EXISTS (SELECT 1 FROM identity.admin_registration r
                    WHERE r.email = p_to AND r.status = 'pending' AND r.expires_at > now()) THEN
      RAISE EXCEPTION 'recipient is not a pending registration' USING ERRCODE = '55000';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM identity.admin_user u WHERE u.email = p_to) THEN
    RAISE EXCEPTION 'recipient is not an admin account' USING ERRCODE = '55000';
  END IF;
  INSERT INTO notifications.email_outbox (
    id, category, to_address, to_address_hmac, template_code, template_version, payload,
    secret_payload_ciphertext, secret_wrapped_dek, secret_key_version, not_after, dedupe_key)
  VALUES (
    p_id, 'security', p_to, p_to_hmac, p_template, '1',
    CASE WHEN v_link THEN jsonb_build_object('validMinutes', p_valid_minutes) ELSE '{}'::jsonb END,
    p_secret_ciphertext, p_secret_wrapped_dek, p_secret_key_version,
    -- Aynı transaction'daki now(): bağlantının `expires_at` değeriyle birebir aynı an.
    CASE WHEN v_link THEN now() + make_interval(mins => p_valid_minutes) END,
    p_dedupe_key)
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN false;
  END IF;
  -- Olay, e-posta satırıyla aynı transaction'da (41 §12.1); yük uygulamadaki olay kaydıyla aynı şekilde.
  INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload, metadata)
  VALUES (
    uuidv7(), 'email', p_id, 'email.queued', 1,
    jsonb_build_object('emailOutboxId', p_id, 'category', 'security'),
    jsonb_strip_nulls(jsonb_build_object('requestId', p_request_id, 'traceparent', p_traceparent)));
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_enqueue_email(uuid, text, text, bytea, integer, bytea, bytea, integer, text, text, text) FROM PUBLIC;

-- 4. Saklama adımları: 0064 fonksiyonu yeni adla iç çağrı olur.
ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0064;
REVOKE ALL ON FUNCTION platform.retention_step_0064(text, integer) FROM PUBLIC, app_worker;

CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step IN ('admin_password_reset', 'admin_registration') AND (p_batch IS NULL OR p_batch < 1 OR p_batch > 5000) THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  CASE p_step
    -- Biten ya da süresi geçen bağlantı ve kayıt 1 gün sonra (giriş biletiyle aynı süre). İşlemin kendisi denetim
    -- kaydında, başarısızlık güvenlik olayında kalır.
    WHEN 'admin_password_reset' THEN
      DELETE FROM identity.admin_password_reset a
       WHERE a.id IN (SELECT x.id FROM identity.admin_password_reset x
                       WHERE x.expires_at < now() - interval '1 day'
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'admin_registration' THEN
      DELETE FROM identity.admin_registration a
       WHERE a.id IN (SELECT x.id FROM identity.admin_registration x
                       WHERE x.expires_at < now() - interval '1 day'
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSE
      n := platform.retention_step_0064(p_step, p_batch);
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
    'admin_password_reset', 'admin_registration']::text[]
$$;

-- migrate:down
-- Kuyrukta bekleyen admin e-postaları geri alınan sürümde şablonsuz kalır; worker onları göndermez (başarısız kapanır).
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt']::text[]
$$;

DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0064(text, integer) RENAME TO retention_step;
-- 0064 durumunda worker bu fonksiyonu çağırır (grants.sql geri almadan sonra çalışmaz).
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;

DROP FUNCTION identity.admin_enqueue_email(uuid, text, text, bytea, integer, bytea, bytea, integer, text, text, text);
DROP FUNCTION identity.admin_complete_registration(bytea);
DROP FUNCTION identity.admin_reset_password(bytea, text);
DROP TRIGGER admin_registration_guard ON identity.admin_registration;
DROP FUNCTION identity.admin_registration_guard();
DROP TABLE identity.admin_registration;
DROP TRIGGER admin_password_reset_guard ON identity.admin_password_reset;
DROP FUNCTION identity.admin_password_reset_guard();
DROP TABLE identity.admin_password_reset;
