-- migrate:up
-- Pazarlama e-postasından çıkma bağlantısı (ACC-06 AC3; 43-api ACC-06 Öneri; 41 §3.1 `waitlist_entry` Varsayım notu).
-- 6563 sayılı Kanun ve Ticari İletişim ve Ticari İletiler Hakkında Yönetmelik her ticari iletide kolay ve ücretsiz bir
-- ret yolu ister **[HUKUK-UZMAN]**. Bekleme listesinde onaylanan pazarlama izni (0056) ilk pazarlama gönderiminden
-- önce geri alınabilir olmalıydı.
--
-- 1. Her pazarlama iletisi kendi çıkma bağlantısını taşır. İletiyi kutuya yazan süreç 256 bitlik rastgele bir token
--    üretir ve `identity.issue_marketing_unsubscribe` ile kaydeder. Tabloda yalnız SHA-256'sı durur; token iletide zarf
--    şifreli durur ve gönderimden sonra silinir. Bağlantı 1 yıl geçerlidir (Varsayım); süresi geçen bağlantıda kişi
--    hesap ayarlarını ya da İYS'yi kullanır.
-- 2. Ret adrese uygulanır: İYS izni alıcı adresine göre tutar. Bağlantı kullanılınca aynı adresin hesabı ve onaylanmış
--    bekleme listesi kaydı için güncel karar "granted" ise "withdrawn" kaydı yazılır (İYS kuyruğu `pending`). Zaten
--    geri alınmışsa bir şey yazılmaz ve sonuç yine başarılıdır (ikinci tıklama; sayfa ve tek tıkla ret birlikte).
--    Hesap ayarlarındaki ret de aynı fonksiyonla bekleme listesi kaydına uygulanır. Kilit hesap ayarlarıyla aynıdır
--    (`consent:<konu>`): eşzamanlı iki değişiklik aynı kararı iki kez yazmaz.
-- 3. `marketing_email_allowed` bekleme listesini de tanır: adresin en son pazarlama kararı (hesap ya da onaylanmış
--    bekleme listesi kaydı) "granted" ise ve kararın konusu hâlâ uygunsa (etkin hesap; listeden çıkarılmamış, onaylı
--    kayıt) ileti gider. Böylece ret gönderim anında uygulanır.
-- 4. Süresi geçen token 30 gün sonra saklama işinde silinir (`marketing_unsubscribe_token` adımı). Adım fonksiyonu
--    0057'deki fonksiyonu sarar: yeni adım burada, diğerleri olduğu gibi oraya gider.

CREATE TABLE identity.marketing_unsubscribe_token (
  token_hash   bytea       NOT NULL,
  subject_type text        NOT NULL,
  subject_id   uuid        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz,
  CONSTRAINT marketing_unsubscribe_token_pk PRIMARY KEY (token_hash),
  CONSTRAINT marketing_unsubscribe_token_hash_ck CHECK (octet_length(token_hash) = 32),
  CONSTRAINT marketing_unsubscribe_token_subject_ck CHECK (subject_type IN ('user', 'waitlist')),
  CONSTRAINT marketing_unsubscribe_token_expiry_ck CHECK (expires_at > created_at),
  CONSTRAINT marketing_unsubscribe_token_used_ck CHECK (used_at IS NULL OR used_at >= created_at)
);
CREATE INDEX marketing_unsubscribe_token_expires_idx ON identity.marketing_unsubscribe_token (expires_at);

-- Bağlantıyı kaydeder. Konu var olmalı; izin denetimi gönderim anındadır (`marketing_email_allowed`).
CREATE FUNCTION identity.issue_marketing_unsubscribe(p_subject_type text, p_subject_id uuid, p_token_hash bytea)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RAISE EXCEPTION 'token hash must be 32 bytes' USING ERRCODE = '22023';
  END IF;
  IF p_subject_type = 'user' THEN
    PERFORM 1 FROM identity.app_user u WHERE u.id = p_subject_id;
  ELSIF p_subject_type = 'waitlist' THEN
    PERFORM 1 FROM identity.waitlist_entry w WHERE w.id = p_subject_id;
  ELSE
    RAISE EXCEPTION 'unknown subject type' USING ERRCODE = '22023';
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'subject not found' USING ERRCODE = '22023';
  END IF;
  INSERT INTO identity.marketing_unsubscribe_token (token_hash, subject_type, subject_id, expires_at)
  VALUES (p_token_hash, p_subject_type, p_subject_id, now() + interval '1 year');
END
$$;
REVOKE ALL ON FUNCTION identity.issue_marketing_unsubscribe(text, uuid, bytea) FROM PUBLIC;

-- Adrese ret: konunun adresindeki hesap ve onaylanmış bekleme listesi kaydı için güncel karar "granted" ise "withdrawn"
-- yazılır. Yazılan kayıt sayısını döner. Bekleme listesinde yalnız onaydan sonraki kayıtlar karar sayılır (0056).
CREATE FUNCTION identity.withdraw_marketing(p_subject_type text, p_subject_id uuid, p_version text, p_channel text)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_email  text;
  v_action text;
  r        record;
  n        integer := 0;
BEGIN
  IF p_version IS NULL OR char_length(p_version) NOT BETWEEN 1 AND 20 OR p_channel IS NULL OR p_channel NOT IN ('web', 'mobile') THEN
    RAISE EXCEPTION 'invalid withdrawal' USING ERRCODE = '22023';
  END IF;
  IF p_subject_type = 'user' THEN
    SELECT u.email_normalized INTO v_email FROM identity.app_user u WHERE u.id = p_subject_id;
  ELSIF p_subject_type = 'waitlist' THEN
    SELECT w.email_normalized INTO v_email FROM identity.waitlist_entry w WHERE w.id = p_subject_id;
  ELSE
    RAISE EXCEPTION 'unknown subject type' USING ERRCODE = '22023';
  END IF;
  -- Kilit sırası sabit (önce hesap, sonra bekleme listesi): iki ret birbirini beklerken kilitlenmez.
  FOR r IN
    SELECT s.subject_type, s.subject_id, s.since
      FROM (
        SELECT 'user'::text AS subject_type, u.id AS subject_id, NULL::timestamptz AS since
          FROM identity.app_user u
         WHERE (p_subject_type = 'user' AND u.id = p_subject_id) OR (v_email IS NOT NULL AND u.email_normalized = v_email)
        UNION
        SELECT 'waitlist', w.id, w.marketing_confirmed_at
          FROM identity.waitlist_entry w
         WHERE w.marketing_confirmed_at IS NOT NULL
           AND ((p_subject_type = 'waitlist' AND w.id = p_subject_id) OR (v_email IS NOT NULL AND w.email_normalized = v_email))
      ) s
     ORDER BY s.subject_type, s.subject_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('consent:' || r.subject_id::text, 0));
    v_action := NULL;
    SELECT c.action INTO v_action
      FROM identity.consent_record c
     WHERE c.subject_type = r.subject_type AND c.subject_id = r.subject_id AND c.purpose = 'marketing_email'
       AND (r.since IS NULL OR c.created_at >= r.since)
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT 1;
    IF v_action = 'granted' THEN
      INSERT INTO identity.consent_record
        (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
      VALUES (r.subject_type, r.subject_id, 'marketing_email', 'withdrawn', 'pazarlama', p_version, p_channel, 'pending');
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION identity.withdraw_marketing(text, uuid, text, text) FROM PUBLIC;

-- E-postadaki çıkma bağlantısı. Geçerli ve süresi geçmemiş bağlantı adrese reti uygular ve true döner (tekrar
-- kullanılabilir); bilinmeyen ya da süresi geçmiş bağlantı hiçbir şey yazmaz ve false döner.
CREATE FUNCTION identity.unsubscribe_marketing(p_token_hash bytea, p_version text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_type text;
  v_id   uuid;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RETURN false;
  END IF;
  UPDATE identity.marketing_unsubscribe_token t
     SET used_at = coalesce(t.used_at, now())
   WHERE t.token_hash = p_token_hash AND t.expires_at > now()
  RETURNING t.subject_type, t.subject_id INTO v_type, v_id;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  PERFORM identity.withdraw_marketing(v_type, v_id, p_version, 'web');
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION identity.unsubscribe_marketing(bytea, text) FROM PUBLIC;

-- Gönderim anı izni (0041'in yerine): adresin en son pazarlama kararı "granted" ve kararın konusu uygun olmalı.
-- Konusu artık uygun olmayan (askıdaki hesap, listeden çıkarılmış kayıt) en son onay izin vermez; daha eski bir onay
-- da devreye girmez. Bekleme listesinde yalnız onaydan sonraki kayıtlar sayılır.
CREATE OR REPLACE FUNCTION identity.marketing_email_allowed(p_email text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT d.action = 'granted' AND s.eligible
      FROM (
        SELECT 'user'::text AS subject_type, u.id AS subject_id, NULL::timestamptz AS since, u.status = 'active' AS eligible
          FROM identity.app_user u
         WHERE u.email_normalized = p_email
        UNION ALL
        SELECT 'waitlist', w.id, w.marketing_confirmed_at, w.status <> 'removed'
          FROM identity.waitlist_entry w
         WHERE w.email_normalized = p_email AND w.marketing_confirmed_at IS NOT NULL
      ) s
      CROSS JOIN LATERAL (
        SELECT c.action, c.created_at, c.id
          FROM identity.consent_record c
         WHERE c.subject_type = s.subject_type AND c.subject_id = s.subject_id AND c.purpose = 'marketing_email'
           AND (s.since IS NULL OR c.created_at >= s.since)
         ORDER BY c.created_at DESC, c.id DESC
         LIMIT 1
      ) d
     ORDER BY d.created_at DESC, d.id DESC
     LIMIT 1), false)
$$;

-- Saklama işi: yeni adım (0057 listesinin sonuna) ve onu da işleyen adım fonksiyonu.
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token']::text[]
$$;

ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0057;
REVOKE ALL ON FUNCTION platform.retention_step_0057(text, integer) FROM PUBLIC;

CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step = 'marketing_unsubscribe_token' THEN
    IF p_batch IS NULL OR p_batch < 1 OR p_batch > 5000 THEN
      RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
    END IF;
    -- Çıkma bağlantısı: süresi bittikten 30 gün sonra (Varsayım).
    DELETE FROM identity.marketing_unsubscribe_token t
     WHERE t.token_hash IN (SELECT x.token_hash FROM identity.marketing_unsubscribe_token x
                             WHERE x.expires_at < now() - interval '30 days'
                             ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END IF;
  RETURN platform.retention_step_0057(p_step, p_batch);
END
$$;
REVOKE ALL ON FUNCTION platform.retention_step(text, integer) FROM PUBLIC;

-- migrate:down
DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0057(text, integer) RENAME TO retention_step;
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions']::text[]
$$;
CREATE OR REPLACE FUNCTION identity.marketing_email_allowed(p_email text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT v.action = 'granted'
      FROM identity.app_user u
      JOIN identity.v_consent_current v
        ON v.subject_type = 'user' AND v.subject_id = u.id AND v.purpose = 'marketing_email'
     WHERE u.email_normalized = p_email AND u.status = 'active'), false)
$$;
DROP FUNCTION identity.unsubscribe_marketing(bytea, text);
DROP FUNCTION identity.withdraw_marketing(text, uuid, text, text);
DROP FUNCTION identity.issue_marketing_unsubscribe(text, uuid, bytea);
DROP TABLE identity.marketing_unsubscribe_token;
