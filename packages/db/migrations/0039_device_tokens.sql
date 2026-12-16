-- migrate:up
-- Mobil push cihazları (NOT-03; 41 §3.10 `notifications.device_token`; 43-openapi registerDevice, deleteDevice;
-- 40 §12.2 `push-send`; AZ-01, AZ-02, AZ-04, INP-01, LOG-02, RES).
-- - Token gönderim için gerekli olduğundan düz saklanır; api onu hiç okuyamaz (tabloya yetkisi yok, yalnız iki
--   fonksiyon), worker yalnız gönderim için okur ve geçersiz token'ı iptal eder.
-- - Kayıt ve silme aktör bağlamından (`app.actor_kind = 'user'`, `app.user_id`) çalışır: kimlik parametreyle gelmez.
-- - Aynı token başka bir kullanıcıya kayıtlıysa (cihazda hesap değişti) eski kayıt silinir; bildirimler yalnız son
--   giriş yapan kullanıcıya gider. Aynı kullanıcı yeniden kaydederse kimlik korunur, görülme anı yenilenir.
-- - Kullanıcı başına en çok 10 cihaz: fazlası en uzun süredir görülmeyenden başlayarak silinir.

CREATE TABLE notifications.device_token (
  id            uuid        NOT NULL DEFAULT uuidv7(),
  user_id       uuid        NOT NULL,
  platform      text        NOT NULL,
  provider      text        NOT NULL,
  token         text        NOT NULL,
  token_sha256  bytea       NOT NULL,
  app_version   text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz,
  CONSTRAINT device_token_pk PRIMARY KEY (id),
  CONSTRAINT device_token_sha_uq UNIQUE (token_sha256),
  CONSTRAINT device_token_platform_ck CHECK (platform IN ('ios', 'android')),
  CONSTRAINT device_token_provider_ck CHECK (provider IN ('expo', 'fcm', 'apns')),
  CONSTRAINT device_token_token_ck CHECK (char_length(token) BETWEEN 1 AND 512 AND token ~ '^[\x21-\x7e]+$'),
  CONSTRAINT device_token_sha_ck CHECK (token_sha256 = sha256(convert_to(token, 'UTF8'))),
  CONSTRAINT device_token_version_ck CHECK (app_version ~ '^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$'),
  CONSTRAINT device_token_seen_ck CHECK (last_seen_at >= created_at),
  CONSTRAINT device_token_revoked_ck CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX device_token_user_idx ON notifications.device_token (user_id, last_seen_at DESC, id DESC);

ALTER TABLE notifications.device_token ENABLE ROW LEVEL SECURITY;
-- worker: gönderimde okur, geçersiz token'ı iptal eder (alıcıyı uygulama bildirimden hesaplar).
CREATE POLICY device_token_worker_read ON notifications.device_token FOR SELECT TO app_worker USING (true);
CREATE POLICY device_token_worker_revoke ON notifications.device_token FOR UPDATE TO app_worker USING (true);

-- registerDevice: kayıt ya da yenileme; döndürülen satırda token yok.
CREATE FUNCTION notifications.register_device(p_platform text, p_provider text, p_token text, p_app_version text)
RETURNS TABLE (id uuid, platform text, app_version text, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid;
  v_hash bytea;
  v_id   uuid;
BEGIN
  IF current_setting('app.actor_kind', true) IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  v_user := nullif(current_setting('app.user_id', true), '')::uuid;
  IF v_user IS NULL OR p_token IS NULL THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  v_hash := sha256(convert_to(p_token, 'UTF8'));
  -- Cihazda hesap değişti: eski sahibin kaydı silinir, yeni sahibe yeni kimlik.
  DELETE FROM notifications.device_token d WHERE d.token_sha256 = v_hash AND d.user_id <> v_user;
  INSERT INTO notifications.device_token AS d (user_id, platform, provider, token, token_sha256, app_version)
  VALUES (v_user, p_platform, p_provider, p_token, v_hash, p_app_version)
  ON CONFLICT (token_sha256) DO UPDATE
    SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, provider = EXCLUDED.provider,
        app_version = EXCLUDED.app_version, last_seen_at = greatest(now(), d.created_at), revoked_at = NULL
  RETURNING d.id INTO v_id;
  -- Kullanıcı başına en çok 10 cihaz (RES): fazlası en uzun süredir görülmeyenden başlayarak silinir.
  DELETE FROM notifications.device_token d
   WHERE d.id IN (SELECT x.id FROM notifications.device_token x WHERE x.user_id = v_user
                   ORDER BY x.last_seen_at DESC, x.id DESC OFFSET 10);
  RETURN QUERY SELECT d.id, d.platform, d.app_version, d.created_at FROM notifications.device_token d WHERE d.id = v_id;
END
$$;
REVOKE ALL ON FUNCTION notifications.register_device(text, text, text, text) FROM PUBLIC;

-- deleteDevice: yalnız kendi cihazı; başkasının ya da olmayan kayıt false (ayırt edici bilgi yok).
CREATE FUNCTION notifications.delete_device(p_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid;
BEGIN
  IF current_setting('app.actor_kind', true) IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  v_user := nullif(current_setting('app.user_id', true), '')::uuid;
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  DELETE FROM notifications.device_token d WHERE d.id = p_id AND d.user_id = v_user;
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION notifications.delete_device(uuid) FROM PUBLIC;

-- migrate:down
DROP FUNCTION notifications.delete_device(uuid);
DROP FUNCTION notifications.register_device(text, text, text, text);
DROP TABLE notifications.device_token;
