-- migrate:up
-- Altıncı denetim düzeltmesi (19.12.2026): D6-01. BUS-02, DAT-01.
--
-- Sorun: rıza satırının `created_at`'i (`DEFAULT now()`) transaction'ın başlangıç saatidir. Önce başlayan bir ret,
-- konunun kilidini daha yeni bir izin kararından sonra alıp onu görerek geri alma kaydı yazabilir; ama ret satırı izinden
-- eski görünür. Son kararı `created_at DESC, id DESC` ile seçen her yer (güncel rıza görünümü, gönderim uygunluğu,
-- İYS kuyruğu, analitik kaydı) izni önde tutar. Tersi sırada, kilidi bekleyen yeni izin önceki retin gerisine düşer.
--
-- 1. Karar sırası: her rıza satırına ekleme anında (kilitler alındıktan sonra) tetikleyiciyle `decision_seq` verilir.
--    Aynı konunun kararlarını yazan işlemler aynı kilitte sıralandığından bu sıra kararların gerçek sırasıdır. Uygulama
--    değeri veremez; tetikleyici her eklemede üzerine yazar. `decided_at` ekleme anının saatidir (`clock_timestamp()`),
--    İYS'ye bu saat gider. `created_at` istek zamanı olarak kalır. Var olan satırların sırası (`created_at`, `id`)
--    korunur. İki sütun da değişmez (ekle-yalnız tetikleyicisi).
-- 2. Son kararı okuyan her yer karar sırasını kullanır: `v_consent_current`, `apply_marketing_withdrawal`,
--    `marketing_email_allowed`, `due_iys_consents`, `record_analytics`.
-- 3. Bekleme listesi onayının sınırı da sırayla: `waitlist_entry.marketing_confirmed_seq` onay satırının sırasıdır.
--    Önceki saat karşılaştırması (`created_at >= marketing_confirmed_at`), kilidi bekleyen eski bir retin onaydan
--    önce sayılıp yok sayılmasına yol açıyordu.
-- 4. Adres kilidi: adres düzeyindeki ret ile bekleme listesi onayı aynı adres kilidini alır (önce adres, sonra konu).
--    Ret adresin bütün konularını kilit altında görür; aynı adresin onayı retten ya önce ya sonra sıralanır. Hesap
--    ayarı da önce adres kilidini alır (api, aynı sıra; kilitlenme olmaz).
-- 5. İYS kuyruğu her adresin en eski bekleyen kararını verir (adres başına partide bir karar, karar sırasıyla).
--    Taşıyıcının reddettiği eski karar yeniden denenmeden aynı adresin yeni kararı İYS'ye gitmez.

CREATE SEQUENCE identity.consent_decision_seq AS bigint;

ALTER TABLE identity.consent_record ADD COLUMN decision_seq bigint, ADD COLUMN decided_at timestamptz;

-- Var olan satırlar: eski sıralama (`created_at`, `id`) korunur; karar saati istek saatidir. Ekle-yalnız tetikleyicisi
-- yalnız bu doldurma için kapatılır (aynı transaction).
ALTER TABLE identity.consent_record DISABLE TRIGGER consent_record_append_only;
UPDATE identity.consent_record c
   SET decision_seq = o.n, decided_at = c.created_at
  FROM (SELECT x.id, row_number() OVER (ORDER BY x.created_at, x.id) AS n FROM identity.consent_record x) o
 WHERE o.id = c.id;
ALTER TABLE identity.consent_record ENABLE TRIGGER consent_record_append_only;
SELECT setval('identity.consent_decision_seq', coalesce((SELECT max(decision_seq) FROM identity.consent_record), 0) + 1, false);

ALTER TABLE identity.consent_record
  ALTER COLUMN decision_seq SET NOT NULL,
  ALTER COLUMN decided_at SET NOT NULL,
  ADD CONSTRAINT consent_record_decision_seq_uq UNIQUE (decision_seq);
DROP INDEX identity.consent_record_subject_idx;
CREATE INDEX consent_record_subject_idx ON identity.consent_record (subject_type, subject_id, purpose, decision_seq DESC);

-- 1. Sıra ve karar saati eklemede verilir; uygulamanın gönderdiği değer yok sayılır.
CREATE FUNCTION identity.consent_record_assign_order() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  NEW.decision_seq := nextval('identity.consent_decision_seq');
  NEW.decided_at := clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION identity.consent_record_assign_order() FROM PUBLIC;
CREATE TRIGGER consent_record_order
  BEFORE INSERT ON identity.consent_record
  FOR EACH ROW EXECUTE FUNCTION identity.consent_record_assign_order();

-- Ekle-yalnız: karar sırası ve saati de değişmez.
CREATE OR REPLACE FUNCTION identity.consent_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'UPDATE'
     OR (NEW.id, NEW.subject_type, NEW.subject_id, NEW.purpose, NEW.action, NEW.document_code, NEW.document_version,
         NEW.channel, NEW.created_at, NEW.decision_seq, NEW.decided_at)
        IS DISTINCT FROM
        (OLD.id, OLD.subject_type, OLD.subject_id, OLD.purpose, OLD.action, OLD.document_code, OLD.document_version,
         OLD.channel, OLD.created_at, OLD.decision_seq, OLD.decided_at) THEN
    RAISE EXCEPTION 'identity.% ekle-yalnızdır; % reddedildi', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.purpose <> 'marketing_email'
     OR OLD.iys_status NOT IN ('pending', 'failed')
     OR NEW.iys_status NOT IN ('synced', 'failed', 'not_applicable')
     OR (NEW.iys_status = 'synced') <> (NEW.iys_synced_at IS NOT NULL)
     OR (OLD.iys_synced_at IS NOT NULL) THEN
    RAISE EXCEPTION 'identity.consent_record: İYS durumu yalnız ileri gider' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

-- 3. Onay sınırı karar sırasıyla. Var olan onaylar: onaydan sonraki ilk pazarlama satırının sırası; yoksa bundan sonraki
-- kararlar sayılır.
ALTER TABLE identity.waitlist_entry ADD COLUMN marketing_confirmed_seq bigint;
UPDATE identity.waitlist_entry w
   SET marketing_confirmed_seq = coalesce(
         (SELECT min(c.decision_seq) FROM identity.consent_record c
           WHERE c.subject_type = 'waitlist' AND c.subject_id = w.id AND c.purpose = 'marketing_email'
             AND c.created_at >= w.marketing_confirmed_at),
         nextval('identity.consent_decision_seq'))
 WHERE w.marketing_confirmed_at IS NOT NULL;
ALTER TABLE identity.waitlist_entry
  ADD CONSTRAINT waitlist_entry_marketing_confirmed_seq_ck CHECK ((marketing_confirmed_at IS NULL) = (marketing_confirmed_seq IS NULL));

-- 2. Güncel rıza: konu ve amaç başına karar sırasındaki son satır (sütunlar aynı).
CREATE OR REPLACE VIEW identity.v_consent_current AS
SELECT DISTINCT ON (subject_type, subject_id, purpose)
  subject_type, subject_id, purpose, action, document_code, document_version, created_at
FROM identity.consent_record
ORDER BY subject_type, subject_id, purpose, decision_seq DESC;

-- 2, 4. Adrese ret: önce adres kilidi, sonra konular; son karar sırayla, bekleme listesinde onaydan sonrası.
CREATE OR REPLACE FUNCTION identity.apply_marketing_withdrawal(p_subject_type text, p_subject_id uuid, p_version text, p_channel text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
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
  -- Kilit sırası sabit: önce adres, sonra konular (önce hesap, sonra bekleme listesi). Konular adres kilidi alındıktan
  -- sonra okunur: aynı adresin bekleme listesi onayı bu retten ya önce (görülür, geri alınır) ya sonra sıralanır.
  IF v_email IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('consent-address:' || v_email, 0));
  END IF;
  FOR r IN
    SELECT s.subject_type, s.subject_id, s.since_seq
      FROM (
        SELECT 'user'::text AS subject_type, u.id AS subject_id, NULL::bigint AS since_seq
          FROM identity.app_user u
         WHERE (p_subject_type = 'user' AND u.id = p_subject_id) OR (v_email IS NOT NULL AND u.email_normalized = v_email)
        UNION
        SELECT 'waitlist', w.id, w.marketing_confirmed_seq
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
       AND (r.since_seq IS NULL OR c.decision_seq >= r.since_seq)
     ORDER BY c.decision_seq DESC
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

-- 3, 4. Bekleme listesi onayı: adres kilidi altında; onay sınırı onay satırının sırası.
CREATE OR REPLACE FUNCTION identity.confirm_waitlist_marketing(p_hmac bytea, p_channel text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id      uuid;
  v_email   text;
  v_version text;
  v_seq     bigint;
BEGIN
  IF p_hmac IS NULL OR octet_length(p_hmac) <> 32 THEN
    RETURN false;
  END IF;
  SELECT w.email_normalized INTO v_email
    FROM identity.waitlist_entry w
   WHERE w.marketing_confirm_hmac = p_hmac
     AND w.marketing_confirm_expires_at > now()
     AND w.marketing_confirmed_at IS NULL
     AND w.status <> 'removed';
  IF v_email IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('consent-address:' || v_email, 0));
  -- Kilitten sonra yeniden: eşzamanlı ikinci onay ya da geçerliliğini yitiren bağlantı.
  SELECT w.id, w.marketing_notice_version INTO v_id, v_version
    FROM identity.waitlist_entry w
   WHERE w.marketing_confirm_hmac = p_hmac
     AND w.marketing_confirm_expires_at > now()
     AND w.marketing_confirmed_at IS NULL
     AND w.status <> 'removed'
     FOR UPDATE;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  INSERT INTO identity.consent_record
    (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
  VALUES ('waitlist', v_id, 'marketing_email', 'granted', 'pazarlama', v_version, p_channel, 'pending')
  RETURNING decision_seq INTO v_seq;
  UPDATE identity.waitlist_entry w
     SET marketing_confirmed_at = now(),
         marketing_confirmed_seq = v_seq,
         marketing_confirm_hmac = NULL,
         marketing_confirm_expires_at = NULL
   WHERE w.id = v_id;
  RETURN true;
END
$$;

-- 2. Gönderim uygunluğu: adresin konuları arasında karar sırasındaki son karar.
CREATE OR REPLACE FUNCTION identity.marketing_email_allowed(p_email text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT d.action = 'granted' AND s.eligible
      FROM (
        SELECT 'user'::text AS subject_type, u.id AS subject_id, NULL::bigint AS since_seq, u.status = 'active' AS eligible
          FROM identity.app_user u
         WHERE u.email_normalized = p_email
        UNION ALL
        SELECT 'waitlist', w.id, w.marketing_confirmed_seq, w.status <> 'removed'
          FROM identity.waitlist_entry w
         WHERE w.email_normalized = p_email AND w.marketing_confirmed_at IS NOT NULL
      ) s
      CROSS JOIN LATERAL (
        SELECT c.action, c.decision_seq
          FROM identity.consent_record c
         WHERE c.subject_type = s.subject_type AND c.subject_id = s.subject_id AND c.purpose = 'marketing_email'
           AND (s.since_seq IS NULL OR c.decision_seq >= s.since_seq)
         ORDER BY c.decision_seq DESC
         LIMIT 1
      ) d
     ORDER BY d.decision_seq DESC
     LIMIT 1), false)
$$;

-- 2, 5. İYS kuyruğu: adres başına en eski bekleyen karar, karar sırasıyla; tarih karar saatidir.
CREATE OR REPLACE FUNCTION identity.due_iys_consents(p_limit integer)
RETURNS TABLE(consent_id uuid, email text, granted boolean, consented_at timestamptz, channel text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE identity.consent_record c SET iys_status = 'not_applicable'
   WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed')
     AND NOT (c.subject_type = 'user' AND EXISTS (
       SELECT 1 FROM identity.app_user u WHERE u.id = c.subject_id AND u.email_normalized IS NOT NULL))
     AND NOT (c.subject_type = 'waitlist' AND EXISTS (
       SELECT 1 FROM identity.waitlist_entry w
        WHERE w.id = c.subject_id AND w.marketing_confirmed_at IS NOT NULL AND c.decision_seq >= w.marketing_confirmed_seq));
  RETURN QUERY
    SELECT q.id, q.address, q.is_granted, q.decided_at, q.decision_channel
      FROM (
        SELECT DISTINCT ON (coalesce(u.email_normalized, w.email_normalized))
               c.id, coalesce(u.email_normalized, w.email_normalized) AS address, c.action = 'granted' AS is_granted,
               c.decided_at, c.channel AS decision_channel, c.decision_seq
          FROM identity.consent_record c
          LEFT JOIN identity.app_user u ON c.subject_type = 'user' AND u.id = c.subject_id
          LEFT JOIN identity.waitlist_entry w
            ON c.subject_type = 'waitlist' AND w.id = c.subject_id
           AND w.marketing_confirmed_at IS NOT NULL AND c.decision_seq >= w.marketing_confirmed_seq
         WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed')
           AND coalesce(u.email_normalized, w.email_normalized) IS NOT NULL
         ORDER BY coalesce(u.email_normalized, w.email_normalized), c.decision_seq
      ) q
     ORDER BY q.decision_seq
     LIMIT least(greatest(coalesce(p_limit, 1), 1), 500);
END
$$;

-- 2. Analitik kaydı: kişinin güncel analitik rızası karar sırasıyla.
CREATE OR REPLACE FUNCTION platform.record_analytics(p_event text, p_dimension text, p_user uuid, p_actor_ref bytea, p_trip_ref bytea)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_ok boolean;
BEGIN
  IF (p_user IS NULL) <> (p_actor_ref IS NULL) OR (p_user IS NULL AND p_trip_ref IS NOT NULL) THEN
    RAISE EXCEPTION 'actor reference must come with the actor' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform.analytics_counter AS c (day, event_name, dimension, count)
  VALUES ((now() AT TIME ZONE 'Europe/Istanbul')::date, p_event, coalesce(p_dimension, ''), 1)
  ON CONFLICT (day, event_name, dimension) DO UPDATE SET count = c.count + 1;
  IF p_user IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('consent:' || p_user::text, 0));
  SELECT EXISTS (
    SELECT 1 FROM identity.app_user u
     WHERE u.id = p_user AND u.status = 'active'
       AND (SELECT r.action FROM identity.consent_record r
             WHERE r.subject_type = 'user' AND r.subject_id = p_user AND r.purpose = 'analytics_cookies'
             ORDER BY r.decision_seq DESC
             LIMIT 1) = 'granted')
    INTO v_ok;
  IF NOT v_ok THEN
    RETURN false;
  END IF;
  INSERT INTO platform.analytics_event (event_name, dimension, actor_ref, trip_ref)
  VALUES (p_event, coalesce(p_dimension, ''), p_actor_ref, p_trip_ref);
  RETURN true;
END
$$;

-- migrate:down
-- 0060 durumuna dönüş: tanımlar 0060'taki hâline (sahip rolün çıktısından birebir) döner, sıra sütunları kalkar.
DROP TRIGGER consent_record_order ON identity.consent_record;
DROP FUNCTION identity.consent_record_assign_order();

CREATE OR REPLACE FUNCTION identity.consent_record_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF TG_OP <> 'UPDATE'
     OR (NEW.id, NEW.subject_type, NEW.subject_id, NEW.purpose, NEW.action, NEW.document_code, NEW.document_version,
         NEW.channel, NEW.created_at)
        IS DISTINCT FROM
        (OLD.id, OLD.subject_type, OLD.subject_id, OLD.purpose, OLD.action, OLD.document_code, OLD.document_version,
         OLD.channel, OLD.created_at) THEN
    RAISE EXCEPTION 'identity.% ekle-yalnızdır; % reddedildi', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.purpose <> 'marketing_email'
     OR OLD.iys_status NOT IN ('pending', 'failed')
     OR NEW.iys_status NOT IN ('synced', 'failed', 'not_applicable')
     OR (NEW.iys_status = 'synced') <> (NEW.iys_synced_at IS NOT NULL)
     OR (OLD.iys_synced_at IS NOT NULL) THEN
    RAISE EXCEPTION 'identity.consent_record: İYS durumu yalnız ileri gider' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION identity.apply_marketing_withdrawal(p_subject_type text, p_subject_id uuid, p_version text, p_channel text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION identity.confirm_waitlist_marketing(p_hmac bytea, p_channel text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION identity.marketing_email_allowed(p_email text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION identity.due_iys_consents(p_limit integer)
 RETURNS TABLE(consent_id uuid, email text, granted boolean, consented_at timestamp with time zone, channel text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION platform.record_analytics(p_event text, p_dimension text, p_user uuid, p_actor_ref bytea, p_trip_ref bytea)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_ok boolean;
BEGIN
  IF (p_user IS NULL) <> (p_actor_ref IS NULL) OR (p_user IS NULL AND p_trip_ref IS NOT NULL) THEN
    RAISE EXCEPTION 'actor reference must come with the actor' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform.analytics_counter AS c (day, event_name, dimension, count)
  VALUES ((now() AT TIME ZONE 'Europe/Istanbul')::date, p_event, coalesce(p_dimension, ''), 1)
  ON CONFLICT (day, event_name, dimension) DO UPDATE SET count = c.count + 1;
  IF p_user IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('consent:' || p_user::text, 0));
  SELECT EXISTS (
    SELECT 1 FROM identity.app_user u
     WHERE u.id = p_user AND u.status = 'active'
       AND (SELECT r.action FROM identity.consent_record r
             WHERE r.subject_type = 'user' AND r.subject_id = p_user AND r.purpose = 'analytics_cookies'
             ORDER BY r.created_at DESC, r.id DESC
             LIMIT 1) = 'granted')
    INTO v_ok;
  IF NOT v_ok THEN
    RETURN false;
  END IF;
  INSERT INTO platform.analytics_event (event_name, dimension, actor_ref, trip_ref)
  VALUES (p_event, coalesce(p_dimension, ''), p_actor_ref, p_trip_ref);
  RETURN true;
END
$function$;

CREATE OR REPLACE VIEW identity.v_consent_current AS
SELECT DISTINCT ON (subject_type, subject_id, purpose)
  subject_type, subject_id, purpose, action, document_code, document_version, created_at
FROM identity.consent_record
ORDER BY subject_type, subject_id, purpose, created_at DESC, id DESC;

ALTER TABLE identity.waitlist_entry DROP CONSTRAINT waitlist_entry_marketing_confirmed_seq_ck, DROP COLUMN marketing_confirmed_seq;
DROP INDEX identity.consent_record_subject_idx;
CREATE INDEX consent_record_subject_idx ON identity.consent_record (subject_type, subject_id, purpose, created_at DESC);
ALTER TABLE identity.consent_record
  DROP CONSTRAINT consent_record_decision_seq_uq,
  DROP COLUMN decision_seq,
  DROP COLUMN decided_at;
DROP SEQUENCE identity.consent_decision_seq;
