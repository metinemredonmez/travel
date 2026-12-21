-- migrate:up
-- Giriş sağlayıcılarının anahtarları panelden (ADM-16 Faz A; Karar 33 taslak): Google, Apple ve SMS sağlayıcısının
-- ayarları ortam dosyasına değil veritabanına, panelden girilir. Sır panelde bir daha gösterilmez.
-- Kontroller: KEY-01, AZ-05, LOG-01, EXT-01, DAT-01.
--
-- 1. `platform.login_provider`: sağlayıcı başına tek satır (üç satır burada açılır; satır eklenmez, silinmez).
--    Gizli olmayan ayarlar `settings` içinde, gizli alanların JSON'u tek zarfta (`secret_*`; KEK `INTEGRATION_SECRET_KEK`,
--    AAD `platform.login_provider|<sağlayıcı>|<sürüm>`: satır başka sağlayıcıya ya da eski sürüme kopyalanırsa açılmaz).
--    `secret_hints` yalnız hangi gizli alanın dolu olduğunu ve kısa ipucunu tutar. `version` iyimser kilittir ve her
--    yazmada tam bir artar (tetikleyici). Açık satırda zarf boş olamaz.
-- 2. `platform.sms_provider_config()`: worker yalnız SMS satırını bu fonksiyonla okur; Google ve Apple sırlarına erişemez.
-- 3. SMS kutusuna ikinci şablon (`admin_provider_test`): panelden deneme SMS'i. Yalnız
--    `identity.admin_enqueue_test_sms` ile, yalnız oturumdaki admin rolündeki kişinin bağlı numarasına (alıcı serbest
--    değil), yeniden doğrulama içinde; gizli yük yok.

-- 1. Sağlayıcı ayarları.
CREATE TABLE platform.login_provider (
  provider           text        NOT NULL,
  enabled            boolean     NOT NULL DEFAULT false,
  settings           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  secret_ciphertext  bytea,
  secret_wrapped_dek bytea,
  secret_key_version integer,
  secret_hints       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  version            integer     NOT NULL DEFAULT 1,
  updated_by         uuid,
  updated_at         timestamptz,
  CONSTRAINT login_provider_pk PRIMARY KEY (provider),
  CONSTRAINT login_provider_name_ck CHECK (provider IN ('google', 'apple', 'sms')),
  CONSTRAINT login_provider_updated_by_fk FOREIGN KEY (updated_by) REFERENCES identity.admin_user (id),
  CONSTRAINT login_provider_settings_ck CHECK (jsonb_typeof(settings) = 'object' AND pg_column_size(settings) <= 2048),
  CONSTRAINT login_provider_hints_ck CHECK (jsonb_typeof(secret_hints) = 'object' AND pg_column_size(secret_hints) <= 512),
  -- Zarfın üç parçası birlikte; boyut sınırlı (Apple anahtarı PEM olarak birkaç yüz bayt).
  CONSTRAINT login_provider_secret_ck CHECK (num_nonnulls(secret_ciphertext, secret_wrapped_dek, secret_key_version) IN (0, 3)),
  CONSTRAINT login_provider_secret_size_ck CHECK (octet_length(secret_ciphertext) <= 8192 AND octet_length(secret_wrapped_dek) <= 256),
  -- Açık sağlayıcının sırrı vardır (her sağlayıcının en az bir zorunlu gizli alanı var; eksik alan uygulamada 422).
  CONSTRAINT login_provider_enabled_ck CHECK (NOT enabled OR secret_ciphertext IS NOT NULL),
  CONSTRAINT login_provider_version_ck CHECK (version >= 1),
  CONSTRAINT login_provider_updated_ck CHECK (num_nonnulls(updated_by, updated_at) IN (0, 2))
);

CREATE FUNCTION platform.login_provider_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.provider IS DISTINCT FROM OLD.provider THEN
    RAISE EXCEPTION 'login provider name is immutable' USING ERRCODE = '55000';
  END IF;
  -- İyimser kilit: her yazma sürümü tam bir artırır (aynı sürümle iki yazma ikisi de geçemez).
  IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN
    RAISE EXCEPTION 'login provider version must advance by one' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER login_provider_guard BEFORE UPDATE ON platform.login_provider
  FOR EACH ROW EXECUTE FUNCTION platform.login_provider_guard();

INSERT INTO platform.login_provider (provider) VALUES ('google'), ('apple'), ('sms');

-- 2. worker'ın tek okuma yolu: yalnız SMS satırı.
CREATE FUNCTION platform.sms_provider_config()
RETURNS TABLE (enabled boolean, settings jsonb, secret_ciphertext bytea, secret_wrapped_dek bytea, secret_key_version integer,
  version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p.enabled, p.settings, p.secret_ciphertext, p.secret_wrapped_dek, p.secret_key_version, p.version
    FROM platform.login_provider p
   WHERE p.provider = 'sms'
$$;
REVOKE ALL ON FUNCTION platform.sms_provider_config() FROM PUBLIC;

-- 3. Deneme SMS'i şablonu.
ALTER TABLE notifications.sms_outbox DROP CONSTRAINT sms_outbox_template_ck;
ALTER TABLE notifications.sms_outbox ADD CONSTRAINT sms_outbox_template_ck CHECK (
  (template_code = 'admin_login_code' AND template_version = '1')
  OR (template_code = 'admin_provider_test' AND template_version = '1' AND secret_payload_ciphertext IS NULL));

CREATE FUNCTION identity.admin_enqueue_test_sms(p_id uuid, p_session_id uuid, p_request_id text, p_traceparent text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_actor uuid;
  v_number text;
BEGIN
  IF p_id IS NULL OR p_session_id IS NULL OR char_length(coalesce(p_request_id, '')) > 64
     OR char_length(coalesce(p_traceparent, '')) > 64 THEN
    RAISE EXCEPTION 'invalid admin sms arguments' USING ERRCODE = '22023';
  END IF;
  -- Aktör oturumdan (istemcinin söylediği kimlik kullanılmaz): etkin oturum, admin rolü, son 5 dakikada yeniden doğrulama.
  v_actor := identity.admin_actor_from_session(p_session_id, true);
  SELECT p.phone_e164 INTO v_number FROM identity.admin_phone p WHERE p.admin_user_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'phone-missing' USING ERRCODE = '55000';
  END IF;
  INSERT INTO notifications.sms_outbox (id, to_number, template_code, template_version, payload, not_after)
  VALUES (p_id, v_number, 'admin_provider_test', '1', '{}'::jsonb, now() + interval '10 minutes');
  INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload, metadata)
  VALUES (
    uuidv7(), 'sms', p_id, 'sms.queued', 1,
    jsonb_build_object('smsOutboxId', p_id),
    jsonb_strip_nulls(jsonb_build_object('requestId', p_request_id, 'traceparent', p_traceparent)));
END
$$;
REVOKE ALL ON FUNCTION identity.admin_enqueue_test_sms(uuid, uuid, text, text) FROM PUBLIC;

-- migrate:down
-- Deneme SMS'leri şablonla birlikte gider (kısıt eski hâline döner); sağlayıcı ayarları ve sırları tabloyla silinir.
DROP FUNCTION identity.admin_enqueue_test_sms(uuid, uuid, text, text);
DELETE FROM notifications.sms_outbox WHERE template_code = 'admin_provider_test';
ALTER TABLE notifications.sms_outbox DROP CONSTRAINT sms_outbox_template_ck;
ALTER TABLE notifications.sms_outbox ADD CONSTRAINT sms_outbox_template_ck CHECK (template_code = 'admin_login_code' AND template_version = '1');
DROP FUNCTION platform.sms_provider_config();
DROP TABLE platform.login_provider;
DROP FUNCTION platform.login_provider_guard();
