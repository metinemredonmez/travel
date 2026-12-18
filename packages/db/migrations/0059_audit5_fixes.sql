-- migrate:up
-- Beşinci denetim düzeltmeleri (18.12.2026): D5-04, D5-07, D5-08, D5-09. AZ-02, DAT-01, DAT-05, BUS-02.
--
-- 1. D5-07 (AZ-02, DAT-01): Çıkma bağlantısı iletinin alıcısına bağlanır. `issue_marketing_unsubscribe` teslim adresini
--    de alır; adres konunun doğrulanmış adresine (`email_normalized`) eşit değilse bağlantı yazılmaz ve iletiyi yazan
--    transaction düşer (bağlantı, ileti ve olay birlikte geri alınır). Denetimsiz üç argümanlı sürüm kalkar: üretimde
--    pazarlama gönderen çağırıcı henüz yok. Hesap ve bekleme listesinde adres güncellenmez; tetikleyici bunu veritabanında
--    da zorlar. Böylece bağlantının ret kapsamı, bağlantının yaratıldığı andaki adrestir.
-- 2. D5-07 (AZ-02 ikinci katman): Hesap ayarlarından adrese ret (`withdraw_marketing`) yalnız oturumdaki kullanıcının
--    kendi hesabı için çalışır (aktör bağlamı). Bağlantıdan ret aynı işi iç fonksiyonla yapar; iç fonksiyon hiçbir
--    uygulama rolüne açık değildir.
-- 3. D5-07, D5-09 (BUS-02): worker iletiyi taşıyıcıya vermeden hemen önce `marketing_delivery_check` ile iki şeyi
--    yeniden sorar: bağlantı bu alıcının mı ve adresin güncel kararı hâlâ izin mi. Sıralama kuralı: bu denetimden önce
--    tamamlanmış ret iletiyi durdurur; denetimden sonraki ret bir sonraki iletiden itibaren geçerlidir. Taşıyıcıya
--    verilmiş ileti geri çağrılamaz.
-- 4. D5-04 (DAT-01, DAT-05): E-posta kutusunun saklama süreleri satırın sonuçlandığı andan başlar (`closed_at`).
--    Gönderilen satırda bu an gönderim anıdır (`sent_at` ile aynı transaction saati). Sütunu yalnız tetikleyici yazar:
--    uygulama rollerinin verdiği değer yok sayılır. Sonuçlanmış her satırda sütun doludur (CHECK).
-- 5. D5-08 (AZ-02): 0058'in yeniden adlandırdığı 0057 adım fonksiyonunda worker yetkisi bu migration içinde de kalkar.
--    Geri almada yetki geri verilir: 0058'in geri alması fonksiyonu eski adına döndürür ve yetki onunla gider (grants.sql
--    geri almadan sonra çalışmaz). Migrator artık bekleyen migration'ları ve grants.sql'i tek transaction'da uygular.

-- 1. Adres değişmez.
CREATE FUNCTION identity.email_address_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.email_normalized IS DISTINCT FROM OLD.email_normalized THEN
    RAISE EXCEPTION 'email address is immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION identity.email_address_immutable() FROM PUBLIC;
CREATE TRIGGER app_user_email_immutable BEFORE UPDATE OF email_normalized ON identity.app_user
  FOR EACH ROW EXECUTE FUNCTION identity.email_address_immutable();
CREATE TRIGGER waitlist_entry_email_immutable BEFORE UPDATE OF email_normalized ON identity.waitlist_entry
  FOR EACH ROW EXECUTE FUNCTION identity.email_address_immutable();

-- 1. Bağlantı yalnız konunun kendi adresine giden iletiye üretilir.
DROP FUNCTION identity.issue_marketing_unsubscribe(text, uuid, bytea);
CREATE FUNCTION identity.issue_marketing_unsubscribe(p_subject_type text, p_subject_id uuid, p_to_address text, p_token_hash bytea)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_email text;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RAISE EXCEPTION 'token hash must be 32 bytes' USING ERRCODE = '22023';
  END IF;
  IF p_subject_type = 'user' THEN
    SELECT u.email_normalized INTO v_email FROM identity.app_user u WHERE u.id = p_subject_id;
  ELSIF p_subject_type = 'waitlist' THEN
    SELECT w.email_normalized INTO v_email FROM identity.waitlist_entry w WHERE w.id = p_subject_id;
  ELSE
    RAISE EXCEPTION 'unknown subject type' USING ERRCODE = '22023';
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'subject not found' USING ERRCODE = '22023';
  END IF;
  IF v_email IS NULL OR p_to_address IS NULL OR v_email <> p_to_address THEN
    RAISE EXCEPTION 'recipient does not match subject' USING ERRCODE = '22023';
  END IF;
  INSERT INTO identity.marketing_unsubscribe_token (token_hash, subject_type, subject_id, expires_at)
  VALUES (p_token_hash, p_subject_type, p_subject_id, now() + interval '1 year');
END
$$;
REVOKE ALL ON FUNCTION identity.issue_marketing_unsubscribe(text, uuid, text, bytea) FROM PUBLIC;

-- 2. Adrese ret, iç fonksiyon (0058'deki `withdraw_marketing` gövdesi). Uygulama rollerine açılmaz.
CREATE FUNCTION identity.apply_marketing_withdrawal(p_subject_type text, p_subject_id uuid, p_version text, p_channel text)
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
REVOKE ALL ON FUNCTION identity.apply_marketing_withdrawal(text, uuid, text, text) FROM PUBLIC;

-- 2. Hesap ayarlarından ret: yalnız oturumdaki kullanıcının kendi hesabı (aynı imza; api yetkisi korunur).
CREATE OR REPLACE FUNCTION identity.withdraw_marketing(p_subject_type text, p_subject_id uuid, p_version text, p_channel text)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_subject_type IS DISTINCT FROM 'user' OR current_setting('app.actor_kind', true) IS DISTINCT FROM 'user'
     OR nullif(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_subject_id THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  RETURN identity.apply_marketing_withdrawal(p_subject_type, p_subject_id, p_version, p_channel);
END
$$;

-- 2. Bağlantıdan ret: iç fonksiyonla (aynı imza; api yetkisi korunur).
CREATE OR REPLACE FUNCTION identity.unsubscribe_marketing(p_token_hash bytea, p_version text)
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
  PERFORM identity.apply_marketing_withdrawal(v_type, v_id, p_version, 'web');
  RETURN true;
END
$$;

-- 3. Taşıyıcıya devirden hemen önce (worker): 'ok', 'withdrawn' (adresin güncel kararı izin değil) ya da 'link_invalid'
-- (bağlantı yok, süresi geçmiş ya da konusu bu alıcı değil).
CREATE FUNCTION identity.marketing_delivery_check(p_to_address text, p_token_hash bytea) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_type  text;
  v_id    uuid;
  v_email text;
BEGIN
  IF p_to_address IS NULL OR p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RETURN 'link_invalid';
  END IF;
  SELECT t.subject_type, t.subject_id INTO v_type, v_id
    FROM identity.marketing_unsubscribe_token t
   WHERE t.token_hash = p_token_hash AND t.expires_at > now();
  IF v_id IS NULL THEN
    RETURN 'link_invalid';
  END IF;
  IF v_type = 'user' THEN
    SELECT u.email_normalized INTO v_email FROM identity.app_user u WHERE u.id = v_id;
  ELSE
    SELECT w.email_normalized INTO v_email FROM identity.waitlist_entry w WHERE w.id = v_id;
  END IF;
  IF v_email IS DISTINCT FROM p_to_address THEN
    RETURN 'link_invalid';
  END IF;
  IF NOT identity.marketing_email_allowed(p_to_address) THEN
    RETURN 'withdrawn';
  END IF;
  RETURN 'ok';
END
$$;
REVOKE ALL ON FUNCTION identity.marketing_delivery_check(text, bytea) FROM PUBLIC;

-- 4. Sonuçlanma anı. Var olan sonuçlanmış satırlar: gönderilense gönderim anı, değilse oluşturulma anı (bilinen en
-- erken an; eski davranışla aynı).
ALTER TABLE notifications.email_outbox ADD COLUMN closed_at timestamptz;
UPDATE notifications.email_outbox e SET closed_at = coalesce(e.sent_at, e.created_at)
 WHERE e.status IN ('sent', 'suppressed', 'expired');
ALTER TABLE notifications.email_outbox
  ADD CONSTRAINT email_outbox_closed_ck CHECK (status NOT IN ('sent', 'suppressed', 'expired') OR closed_at IS NOT NULL);

-- SECURITY DEFINER değildir: `current_user` satırı yazan roldür. Uygulama rolleri sütunu yazamaz (sonuçlanma anı
-- transaction saatidir); sahip rol (bakım, test) sonuçlanmış satırı açık değerle ya da gönderim anıyla ekleyebilir.
CREATE FUNCTION notifications.email_outbox_closed_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('sent', 'suppressed', 'expired') THEN
      NEW.closed_at := NULL;
    ELSIF current_user IN ('app_api', 'app_worker') THEN
      NEW.closed_at := now();
    ELSE
      NEW.closed_at := coalesce(NEW.closed_at, NEW.sent_at, now());
    END IF;
  ELSIF NEW.status IN ('sent', 'suppressed', 'expired') AND OLD.status NOT IN ('sent', 'suppressed', 'expired') THEN
    NEW.closed_at := now();
  ELSIF current_user IN ('app_api', 'app_worker') THEN
    NEW.closed_at := OLD.closed_at;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION notifications.email_outbox_closed_at() FROM PUBLIC;
CREATE TRIGGER email_outbox_closed_at BEFORE INSERT OR UPDATE ON notifications.email_outbox
  FOR EACH ROW EXECUTE FUNCTION notifications.email_outbox_closed_at();

CREATE INDEX email_outbox_closed_idx ON notifications.email_outbox (closed_at) WHERE closed_at IS NOT NULL;
-- 0057'deki oluşturulma indeksi yalnız saklama işi içindi.
DROP INDEX notifications.email_outbox_created_idx;

-- 4. Adım fonksiyonu (aynı imza; worker yetkisi korunur): e-posta kutusu adımları sonuçlanma anına göre. Diğer adımlar
-- 0057 fonksiyonunda.
CREATE OR REPLACE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step IN ('marketing_unsubscribe_token', 'email_outbox_address', 'email_outbox_row')
     AND (p_batch IS NULL OR p_batch < 1 OR p_batch > 5000) THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  CASE p_step
    -- Çıkma bağlantısı: süresi bittikten 30 gün sonra (Varsayım; 0058).
    WHEN 'marketing_unsubscribe_token' THEN
      DELETE FROM identity.marketing_unsubscribe_token t
       WHERE t.token_hash IN (SELECT x.token_hash FROM identity.marketing_unsubscribe_token x
                               WHERE x.expires_at < now() - interval '30 days'
                               ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    -- E-posta kutusu: sonuçlanan satırın adresi sonuçlanmadan 7 gün sonra silinir (HMAC kalır), satır 30 gün sonra.
    -- Yeniden denenecek (`pending`, `sending`, `failed`) satıra dokunulmaz.
    WHEN 'email_outbox_address' THEN
      UPDATE notifications.email_outbox e SET to_address = NULL
       WHERE e.id IN (SELECT x.id FROM notifications.email_outbox x
                       WHERE x.to_address IS NOT NULL AND x.status IN ('sent', 'suppressed', 'expired')
                         AND x.closed_at < now() - interval '7 days'
                       ORDER BY x.closed_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'email_outbox_row' THEN
      DELETE FROM notifications.email_outbox e
       WHERE e.id IN (SELECT x.id FROM notifications.email_outbox x
                       WHERE x.status IN ('sent', 'suppressed', 'expired') AND x.closed_at < now() - interval '30 days'
                       ORDER BY x.closed_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSE
      n := platform.retention_step_0057(p_step, p_batch);
  END CASE;
  RETURN n;
END
$$;

-- 5. 0057 adım fonksiyonu yalnız adım fonksiyonunun içinden çağrılır (grants.sql ile aynı karar, burada da).
REVOKE ALL ON FUNCTION platform.retention_step_0057(text, integer) FROM app_worker;

-- migrate:down
-- 5. 0058'in geri alması bu fonksiyonu `retention_step` adına döndürür; 0057 durumunda worker onu çağırır.
GRANT EXECUTE ON FUNCTION platform.retention_step_0057(text, integer) TO app_worker;

CREATE OR REPLACE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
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

CREATE INDEX email_outbox_created_idx ON notifications.email_outbox (created_at);
DROP INDEX notifications.email_outbox_closed_idx;
DROP TRIGGER email_outbox_closed_at ON notifications.email_outbox;
DROP FUNCTION notifications.email_outbox_closed_at();
ALTER TABLE notifications.email_outbox DROP CONSTRAINT email_outbox_closed_ck;
ALTER TABLE notifications.email_outbox DROP COLUMN closed_at;

DROP FUNCTION identity.marketing_delivery_check(text, bytea);

CREATE OR REPLACE FUNCTION identity.unsubscribe_marketing(p_token_hash bytea, p_version text)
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

CREATE OR REPLACE FUNCTION identity.withdraw_marketing(p_subject_type text, p_subject_id uuid, p_version text, p_channel text)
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
DROP FUNCTION identity.apply_marketing_withdrawal(text, uuid, text, text);

DROP FUNCTION identity.issue_marketing_unsubscribe(text, uuid, text, bytea);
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
-- 0058 durumunun grants.sql kararı (geri almadan sonra grants.sql çalışmaz).
GRANT EXECUTE ON FUNCTION identity.issue_marketing_unsubscribe(text, uuid, bytea) TO app_api;

DROP TRIGGER waitlist_entry_email_immutable ON identity.waitlist_entry;
DROP TRIGGER app_user_email_immutable ON identity.app_user;
DROP FUNCTION identity.email_address_immutable();
