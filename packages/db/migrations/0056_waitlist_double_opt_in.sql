-- migrate:up
-- Bekleme listesi pazarlama izni için e-postada onay bağlantısı (çift onay). Sahip kararı 18.12.2026, denetim D4-04
-- (DAT-01, AZ-04). 0055'te pazarlama isteği yalnız `marketing_requested_at` olarak saklanıyordu; rıza kaydı adres
-- sahibi doğrulayınca yazılır.
--
-- 1. İstek gelince api 256 bitlik tek kullanımlık bir bağlantı üretir. Satırda yalnız HMAC'i durur (giriş bağlantısıyla
--    aynı desen, ayrı amaç etiketi). Bağlantı 7 gün geçerlidir (Varsayım). E-posta aynı transaction'da kutuya yazılır.
-- 2. Listedeki adres için yeni bağlantı yalnız onaylanmamış istekte ve adres başına 24 saatte en çok bir kez gider
--    (Varsayım). Başkası bu adresi yazıp posta kutusunu dolduramaz. Yanıt yine her durumda aynıdır (0052, 0055).
-- 3. Onay: bağlantı tek kullanımlık (satır kilidiyle; eşzamanlı iki onaydan biri geçer). Onaylanınca pazarlama rıza
--    kaydı `pending` olarak yazılır; belge sürümü istek anında gösterilen metnin sürümüdür (`marketing_notice_version`):
--    kişi metni formda gördü, e-posta yalnız adresin ona ait olduğunu kanıtlar. İYS kuyruğu bekleme listesi kaydını
--    yalnız onaydan sonra yazılmışsa alır.

ALTER TABLE identity.waitlist_entry
  ADD COLUMN marketing_confirm_hmac       bytea,
  ADD COLUMN marketing_confirm_expires_at timestamptz,
  ADD COLUMN marketing_confirm_sent_at    timestamptz,
  ADD COLUMN marketing_confirmed_at       timestamptz,
  ADD COLUMN marketing_notice_version     text,
  ADD CONSTRAINT waitlist_entry_confirm_pair_ck CHECK (
    (marketing_confirm_hmac IS NULL) = (marketing_confirm_expires_at IS NULL)),
  ADD CONSTRAINT waitlist_entry_confirm_hmac_ck CHECK (
    marketing_confirm_hmac IS NULL OR octet_length(marketing_confirm_hmac) = 32),
  -- Onay bir isteğe bağlıdır ve bağlantıyı tüketir.
  ADD CONSTRAINT waitlist_entry_confirmed_ck CHECK (
    marketing_confirmed_at IS NULL OR (marketing_requested_at IS NOT NULL AND marketing_confirm_hmac IS NULL)),
  -- Bağlantı yalnız istek ve gösterilen metin sürümüyle bulunur.
  ADD CONSTRAINT waitlist_entry_confirm_request_ck CHECK (
    marketing_confirm_hmac IS NULL OR (marketing_requested_at IS NOT NULL AND marketing_notice_version IS NOT NULL)),
  ADD CONSTRAINT waitlist_entry_notice_version_ck CHECK (
    marketing_notice_version IS NULL OR char_length(marketing_notice_version) BETWEEN 1 AND 20);
CREATE UNIQUE INDEX waitlist_entry_confirm_hmac_uq ON identity.waitlist_entry (marketing_confirm_hmac)
  WHERE marketing_confirm_hmac IS NOT NULL;

-- Katılma. Dönüş değeri doğrulama e-postasının gönderilip gönderilmeyeceğidir; çağıran (api) aynı transaction'da
-- e-postayı kutuya yazar. HTTP yanıtı bu değerden bağımsızdır.
DROP FUNCTION identity.join_waitlist(text, text, text, boolean, text);
CREATE FUNCTION identity.join_waitlist(p_email text, p_city text, p_source text, p_marketing boolean,
                                       p_notice_version text, p_confirm_hmac bytea)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_marketing AND (p_confirm_hmac IS NULL OR octet_length(p_confirm_hmac) <> 32) THEN
    RAISE EXCEPTION 'confirmation hmac is required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO identity.waitlist_entry
    (email_normalized, city, source, marketing_requested_at, marketing_confirm_hmac, marketing_confirm_expires_at,
     marketing_confirm_sent_at, marketing_notice_version)
  VALUES (p_email, p_city, p_source,
          CASE WHEN p_marketing THEN now() END,
          CASE WHEN p_marketing THEN p_confirm_hmac END,
          CASE WHEN p_marketing THEN now() + interval '7 days' END,
          CASE WHEN p_marketing THEN now() END,
          CASE WHEN p_marketing THEN p_notice_version END)
  ON CONFLICT (email_normalized) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    INSERT INTO identity.consent_record
      (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
    VALUES ('waitlist', v_id, 'privacy_notice', 'acknowledged', 'aydinlatma', p_notice_version, p_source, NULL);
    RETURN p_marketing;
  END IF;
  IF NOT p_marketing THEN
    RETURN false;
  END IF;
  -- Listedeki adres: onaylanmamış istek için yeni bağlantı (eskisi geçersiz olur), adres başına 24 saatte bir.
  UPDATE identity.waitlist_entry w
     SET marketing_requested_at = coalesce(w.marketing_requested_at, now()),
         marketing_confirm_hmac = p_confirm_hmac,
         marketing_confirm_expires_at = now() + interval '7 days',
         marketing_confirm_sent_at = now(),
         marketing_notice_version = p_notice_version
   WHERE w.email_normalized = p_email
     AND w.status <> 'removed'
     AND w.marketing_confirmed_at IS NULL
     AND (w.marketing_confirm_sent_at IS NULL OR w.marketing_confirm_sent_at <= now() - interval '24 hours');
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION identity.join_waitlist(text, text, text, boolean, text, bytea) FROM PUBLIC;

-- Onay. Bağlantı geçerli, süresi dolmamış ve kullanılmamışsa tüketilir ve pazarlama rızası yazılır. Geçersiz bağlantı
-- hiçbir şey yazmaz ve false döner (yanıtta ayırt edilmez).
CREATE FUNCTION identity.confirm_waitlist_marketing(p_hmac bytea, p_channel text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id      uuid;
  v_version text;
BEGIN
  IF p_hmac IS NULL OR octet_length(p_hmac) <> 32 THEN
    RETURN false;
  END IF;
  UPDATE identity.waitlist_entry w
     SET marketing_confirmed_at = now(),
         marketing_confirm_hmac = NULL,
         marketing_confirm_expires_at = NULL
   WHERE w.marketing_confirm_hmac = p_hmac
     AND w.marketing_confirm_expires_at > now()
     AND w.marketing_confirmed_at IS NULL
     AND w.status <> 'removed'
  RETURNING w.id, w.marketing_notice_version INTO v_id, v_version;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  INSERT INTO identity.consent_record
    (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
  VALUES ('waitlist', v_id, 'marketing_email', 'granted', 'pazarlama', v_version, p_channel, 'pending');
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION identity.confirm_waitlist_marketing(bytea, text) FROM PUBLIC;

-- İYS: hesap izinleri ve bekleme listesinde onaydan sonra yazılmış pazarlama kayıtları. Onaysız bekleme listesi kaydı
-- (eski satır ya da elle yazılmış) `not_applicable` olur.
CREATE OR REPLACE FUNCTION identity.due_iys_consents(p_limit integer)
RETURNS TABLE (consent_id uuid, email text, granted boolean, consented_at timestamptz, channel text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE identity.consent_record c SET iys_status = 'not_applicable'
   WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed')
     AND NOT (c.subject_type = 'user' AND EXISTS (
       SELECT 1 FROM identity.app_user u WHERE u.id = c.subject_id AND u.email_normalized IS NOT NULL))
     AND NOT (c.subject_type = 'waitlist' AND EXISTS (
       SELECT 1 FROM identity.waitlist_entry w
        WHERE w.id = c.subject_id AND w.marketing_confirmed_at IS NOT NULL AND c.created_at >= w.marketing_confirmed_at));
  RETURN QUERY
    SELECT c.id, coalesce(u.email_normalized, w.email_normalized), c.action = 'granted', c.created_at, c.channel
      FROM identity.consent_record c
      LEFT JOIN identity.app_user u ON c.subject_type = 'user' AND u.id = c.subject_id
      LEFT JOIN identity.waitlist_entry w
        ON c.subject_type = 'waitlist' AND w.id = c.subject_id
       AND w.marketing_confirmed_at IS NOT NULL AND c.created_at >= w.marketing_confirmed_at
     WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed')
       AND coalesce(u.email_normalized, w.email_normalized) IS NOT NULL
     ORDER BY c.created_at, c.id
     LIMIT least(greatest(coalesce(p_limit, 1), 1), 500);
END
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION identity.due_iys_consents(p_limit integer)
RETURNS TABLE (consent_id uuid, email text, granted boolean, consented_at timestamptz, channel text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE identity.consent_record c SET iys_status = 'not_applicable'
   WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed')
     AND NOT (c.subject_type = 'user' AND EXISTS (
       SELECT 1 FROM identity.app_user u WHERE u.id = c.subject_id AND u.email_normalized IS NOT NULL));
  RETURN QUERY
    SELECT c.id, u.email_normalized, c.action = 'granted', c.created_at, c.channel
      FROM identity.consent_record c
      JOIN identity.app_user u ON c.subject_type = 'user' AND u.id = c.subject_id
     WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed')
       AND u.email_normalized IS NOT NULL
     ORDER BY c.created_at, c.id
     LIMIT least(greatest(coalesce(p_limit, 1), 1), 500);
END
$$;

DROP FUNCTION identity.confirm_waitlist_marketing(bytea, text);
DROP FUNCTION identity.join_waitlist(text, text, text, boolean, text, bytea);
CREATE FUNCTION identity.join_waitlist(p_email text, p_city text, p_source text, p_marketing boolean,
                                       p_notice_version text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO identity.waitlist_entry (email_normalized, city, source, marketing_requested_at)
  VALUES (p_email, p_city, p_source, CASE WHEN p_marketing THEN now() END)
  ON CONFLICT (email_normalized) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO identity.consent_record
    (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
  VALUES ('waitlist', v_id, 'privacy_notice', 'acknowledged', 'aydinlatma', p_notice_version, p_source, NULL);
END
$$;
REVOKE ALL ON FUNCTION identity.join_waitlist(text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.join_waitlist(text, text, text, boolean, text) TO app_api;

DROP INDEX identity.waitlist_entry_confirm_hmac_uq;
ALTER TABLE identity.waitlist_entry
  DROP CONSTRAINT waitlist_entry_notice_version_ck,
  DROP CONSTRAINT waitlist_entry_confirm_request_ck,
  DROP CONSTRAINT waitlist_entry_confirmed_ck,
  DROP CONSTRAINT waitlist_entry_confirm_hmac_ck,
  DROP CONSTRAINT waitlist_entry_confirm_pair_ck,
  DROP COLUMN marketing_notice_version,
  DROP COLUMN marketing_confirmed_at,
  DROP COLUMN marketing_confirm_sent_at,
  DROP COLUMN marketing_confirm_expires_at,
  DROP COLUMN marketing_confirm_hmac;
