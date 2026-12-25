-- migrate:up
-- Pazarlama izni işletmesi ve telefon bildirimi listesi (G-07, G-26, G-28; 25.12.2026).
-- Kontroller: AZ-01, AZ-05, BUS-01, BUS-02, LOG-01, LOG-02, DAT-01; P1: RES-01.
--
-- 1. Takılan İYS kararı (G-26; sahip kararı 19 (a), 20.12.2026). Aynı adresin kararları sırayla gider; İYS'nin beş kez geri çevirdiği
--    karar elle çözüm bekler ve kendiliğinden denenmez, sonrakiler onu bekler. Panelden yeniden denenir (tek yönetici) ya da geçersiz
--    sayılır (iki yönetici: isteyen onaylayamaz). İkisi de gerekçe, yeniden doğrulama ve denetim kaydıyla. Geçersiz sayılan karar
--    İYS'ye gitmez; bizdeki izin değişmez **[HUKUK-UZMAN]**.
-- 2. Ulaşılamayan İYS deneme sayılmaz (`unreachable`): bir kesinti bütün kararları elle çözüme düşürmez.
-- 3. Çıkma bağlantısıyla ret hangi iletiden geldiğini taşır (G-28): şablon ve gün. Adres, kişi ya da ileti kimliği yok.
-- 4. Reddetmiş ama yeniden isteyen adrese yeni onay bağlantısı (G-28): izin yine yalnız adresin sahibinin tıklamasıyla döner.
-- 5. Adrese göre pazarlama kararı (G-07): panel tam adresle sorar, adres maskeli döner, her sorgu denetim kaydına girer.
-- 6. Telefon bildirimi satırları (G-07): kime (maskeli), ne türde, hangi sonuçla. Metin ve cihaz anahtarı tutulmaz.

-- ---- 1. Takılan karar ----
CREATE TABLE identity.iys_case (
  consent_id                 uuid        NOT NULL,
  attempts                   smallint    NOT NULL DEFAULT 0,
  last_attempt_at            timestamptz,
  void_requested_by_admin_id uuid,
  void_requested_at          timestamptz,
  void_reason                text,
  voided_by_admin_id         uuid,
  voided_at                  timestamptz,
  CONSTRAINT iys_case_pk PRIMARY KEY (consent_id),
  CONSTRAINT iys_case_consent_fk FOREIGN KEY (consent_id) REFERENCES identity.consent_record (id),
  CONSTRAINT iys_case_requester_fk FOREIGN KEY (void_requested_by_admin_id) REFERENCES identity.admin_user (id),
  CONSTRAINT iys_case_voider_fk FOREIGN KEY (voided_by_admin_id) REFERENCES identity.admin_user (id),
  CONSTRAINT iys_case_attempts_ck CHECK (attempts BETWEEN 0 AND 5),
  CONSTRAINT iys_case_request_ck CHECK (num_nulls(void_requested_by_admin_id, void_requested_at, void_reason) IN (0, 3)),
  CONSTRAINT iys_case_void_ck CHECK (num_nulls(voided_by_admin_id, voided_at) IN (0, 2)
    AND (voided_at IS NULL OR void_requested_at IS NOT NULL)),
  CONSTRAINT iys_case_four_eyes_ck CHECK (voided_by_admin_id IS NULL OR voided_by_admin_id <> void_requested_by_admin_id),
  CONSTRAINT iys_case_reason_ck CHECK (void_reason IS NULL OR char_length(void_reason) BETWEEN 10 AND 500)
);

CREATE OR REPLACE FUNCTION identity.mark_iys_consents(p_ids uuid[], p_status text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_count integer;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('synced', 'failed', 'unreachable') THEN
    RAISE EXCEPTION 'unknown iys status' USING ERRCODE = '22023';
  END IF;
  UPDATE identity.consent_record c
     SET iys_status = CASE WHEN p_status = 'synced' THEN 'synced' ELSE 'failed' END, iys_synced_at = CASE WHEN p_status = 'synced' THEN now() END
   WHERE c.id = ANY (p_ids) AND c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  -- Yalnız İYS'nin satırı geri çevirdiği deneme sayılır; ulaşılamayan İYS bütün kararları elle çözüme düşürmez.
  IF p_status = 'failed' THEN
    INSERT INTO identity.iys_case AS k (consent_id, attempts, last_attempt_at)
    SELECT c.id, 1, now() FROM identity.consent_record c
     WHERE c.id = ANY (p_ids) AND c.purpose = 'marketing_email' AND c.iys_status = 'failed'
    ON CONFLICT (consent_id) DO UPDATE SET attempts = least(k.attempts + 1, 5), last_attempt_at = now();
  END IF;
  RETURN v_count;
END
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
     WHERE NOT EXISTS (SELECT 1 FROM identity.iys_case k WHERE k.consent_id = q.id AND k.attempts >= 5)
     ORDER BY q.decision_seq
     LIMIT least(greatest(coalesce(p_limit, 1), 1), 500);
END
$function$;

CREATE FUNCTION identity.admin_iys_command(p_session_id uuid, p_consent uuid, p_kind text, p_reason text, p_request_id text, p_peer_ip inet)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  c identity.consent_record%ROWTYPE;
  k identity.iys_case%ROWTYPE;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('retry', 'request_void', 'approve_void', 'reject_void')
     OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 10 AND 500 THEN
    RAISE EXCEPTION 'invalid iys command' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM identity.consent_record WHERE id = p_consent AND purpose = 'marketing_email' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'decision not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO k FROM identity.iys_case WHERE consent_id = p_consent FOR UPDATE;
  IF c.iys_status <> 'failed' OR k.consent_id IS NULL OR k.attempts < 5 THEN
    RAISE EXCEPTION 'invalid-state:not_held' USING ERRCODE = '55000';
  END IF;
  IF p_kind = 'request_void' AND k.void_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'invalid-state:void_open' USING ERRCODE = '55000';
  END IF;
  IF p_kind IN ('approve_void', 'reject_void') AND k.void_requested_at IS NULL THEN
    RAISE EXCEPTION 'invalid-state:void_missing' USING ERRCODE = '55000';
  END IF;
  IF p_kind = 'approve_void' AND k.void_requested_by_admin_id = v_actor THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;
  IF p_kind = 'request_void' THEN
    UPDATE identity.iys_case SET void_requested_by_admin_id = v_actor, void_requested_at = now(), void_reason = p_reason WHERE consent_id = p_consent;
  ELSIF p_kind = 'approve_void' THEN
    UPDATE identity.iys_case SET voided_by_admin_id = v_actor, voided_at = now() WHERE consent_id = p_consent;
    UPDATE identity.consent_record SET iys_status = 'not_applicable' WHERE id = p_consent;
  ELSE
    -- Yeniden deneme açık talebi de kapatır: aynı karar hem gönderilip hem geçersiz sayılamaz.
    UPDATE identity.iys_case SET void_requested_by_admin_id = NULL, void_requested_at = NULL, void_reason = NULL,
           attempts = CASE WHEN p_kind = 'retry' THEN 0 ELSE attempts END
     WHERE consent_id = p_consent;
  END IF;
  PERFORM identity.admin_audit(v_actor, 'identity.iys.' || p_kind, 'consent_record', p_consent, 'success', p_reason,
    jsonb_build_object('attempts', k.attempts, 'voidRequested', k.void_requested_at IS NOT NULL),
    jsonb_build_object('decision', c.action, 'decidedAt', c.decided_at), p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION identity.admin_iys_command(uuid, uuid, text, text, text, inet) FROM PUBLIC;

-- ---- 3. İletinin referansı ----
ALTER TABLE identity.marketing_unsubscribe_token
  ADD COLUMN message_ref text,
  ADD CONSTRAINT marketing_unsubscribe_token_ref_ck CHECK (message_ref IS NULL OR message_ref ~ '^[a-z0-9_]{1,40}:[0-9]{4}-[0-9]{2}-[0-9]{2}$');
ALTER TABLE identity.consent_record
  ADD COLUMN source_ref text,
  ADD CONSTRAINT consent_record_source_ref_ck CHECK (source_ref IS NULL
    OR (purpose = 'marketing_email' AND action = 'withdrawn' AND source_ref ~ '^[a-z0-9_]{1,40}:[0-9]{4}-[0-9]{2}-[0-9]{2}$'));
CREATE OR REPLACE FUNCTION identity.consent_record_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF TG_OP <> 'UPDATE'
     OR (NEW.id, NEW.subject_type, NEW.subject_id, NEW.purpose, NEW.action, NEW.document_code, NEW.document_version,
         NEW.channel, NEW.created_at, NEW.decision_seq, NEW.decided_at, NEW.source_ref)
        IS DISTINCT FROM
        (OLD.id, OLD.subject_type, OLD.subject_id, OLD.purpose, OLD.action, OLD.document_code, OLD.document_version,
         OLD.channel, OLD.created_at, OLD.decision_seq, OLD.decided_at, OLD.source_ref) THEN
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

DROP FUNCTION identity.apply_marketing_withdrawal(text, uuid, text, text);
CREATE FUNCTION identity.apply_marketing_withdrawal(p_subject_type text, p_subject_id uuid, p_version text, p_channel text, p_source_ref text DEFAULT NULL)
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
        (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status, source_ref)
      VALUES (r.subject_type, r.subject_id, 'marketing_email', 'withdrawn', 'pazarlama', p_version, p_channel, 'pending', p_source_ref);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END
$function$;
REVOKE ALL ON FUNCTION identity.apply_marketing_withdrawal(text, uuid, text, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION identity.unsubscribe_marketing(p_token_hash bytea, p_version text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_type text;
  v_id   uuid;
  v_ref  text;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RETURN false;
  END IF;
  UPDATE identity.marketing_unsubscribe_token t
     SET used_at = coalesce(t.used_at, now())
   WHERE t.token_hash = p_token_hash AND t.expires_at > now()
  RETURNING t.subject_type, t.subject_id, t.message_ref INTO v_type, v_id, v_ref;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  PERFORM identity.apply_marketing_withdrawal(v_type, v_id, p_version, 'web', v_ref);
  RETURN true;
END
$function$;

DROP FUNCTION identity.issue_marketing_unsubscribe(text, uuid, text, bytea);
CREATE FUNCTION identity.issue_marketing_unsubscribe(p_subject_type text, p_subject_id uuid, p_to_address text, p_token_hash bytea, p_message_ref text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
  INSERT INTO identity.marketing_unsubscribe_token (token_hash, subject_type, subject_id, expires_at, message_ref)
  VALUES (p_token_hash, p_subject_type, p_subject_id, now() + interval '1 year', p_message_ref);
END
$function$;
REVOKE ALL ON FUNCTION identity.issue_marketing_unsubscribe(text, uuid, text, bytea, text) FROM PUBLIC;

-- ---- 4. Adresin son kararı ve yeniden isteme ----
-- Hesap ve onaylı bekleme listesi kaydı birlikte; bekleme listesinde yalnız onaydan sonraki kayıtlar karar sayılır (0061).
CREATE FUNCTION identity.marketing_decisions(p_email text)
RETURNS TABLE (id uuid, subject_type text, action text, channel text, decided_at timestamptz, decision_seq bigint, iys_status text, source_ref text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.id, c.subject_type, c.action, c.channel, c.decided_at, c.decision_seq, c.iys_status, c.source_ref
    FROM (
      SELECT 'user'::text AS subject_type, u.id AS subject_id, NULL::bigint AS since_seq FROM identity.app_user u WHERE u.email_normalized = p_email
      UNION ALL
      SELECT 'waitlist', w.id, w.marketing_confirmed_seq FROM identity.waitlist_entry w
       WHERE w.email_normalized = p_email AND w.marketing_confirmed_at IS NOT NULL
    ) s
    JOIN identity.consent_record c ON c.subject_type = s.subject_type AND c.subject_id = s.subject_id AND c.purpose = 'marketing_email'
     AND (s.since_seq IS NULL OR c.decision_seq >= s.since_seq)
$$;
REVOKE ALL ON FUNCTION identity.marketing_decisions(text) FROM PUBLIC;
CREATE FUNCTION identity.marketing_last_action(p_email text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.action FROM identity.marketing_decisions(p_email) d ORDER BY d.decision_seq DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION identity.marketing_last_action(text) FROM PUBLIC;

-- Onaylı kayıt yeniden bağlantı bekleyebilir. Onay zamanı ve karar sınırı silinmez: bekleyen ret İYS'ye gitmeye devam eder.
ALTER TABLE identity.waitlist_entry DROP CONSTRAINT waitlist_entry_confirmed_ck;
ALTER TABLE identity.waitlist_entry
  ADD CONSTRAINT waitlist_entry_confirmed_ck CHECK (marketing_confirmed_at IS NULL OR marketing_requested_at IS NOT NULL);
CREATE OR REPLACE FUNCTION identity.join_waitlist(p_email text, p_city text, p_source text, p_marketing boolean, p_notice_version text, p_confirm_hmac bytea)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
  -- Listedeki adres: onaylanmamış istek için yeni bağlantı (eskisi geçersiz olur), adres başına 24 saatte bir. Onaylı adresin son
  -- kararı ret ise (bağlantıyla ya da hesaptan) yeniden isteyene de bağlantı gider; reddetmiş kişi rahatsız edilmesin diye 7 günde bir.
  UPDATE identity.waitlist_entry w
     SET marketing_requested_at = coalesce(w.marketing_requested_at, now()),
         marketing_confirm_hmac = p_confirm_hmac,
         marketing_confirm_expires_at = now() + interval '7 days',
         marketing_confirm_sent_at = now(),
         marketing_notice_version = p_notice_version
   WHERE w.email_normalized = p_email
     AND w.status <> 'removed'
     AND (w.marketing_confirmed_at IS NULL OR identity.marketing_last_action(p_email) = 'withdrawn')
     AND (w.marketing_confirm_sent_at IS NULL
          OR w.marketing_confirm_sent_at <= now() - CASE WHEN w.marketing_confirmed_at IS NULL THEN interval '24 hours' ELSE interval '7 days' END);
  RETURN FOUND;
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
     AND (w.marketing_confirmed_at IS NULL OR identity.marketing_last_action(w.email_normalized) = 'withdrawn')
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
     AND (w.marketing_confirmed_at IS NULL OR identity.marketing_last_action(w.email_normalized) = 'withdrawn')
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
         marketing_confirmed_seq = coalesce(w.marketing_confirmed_seq, v_seq),
         marketing_confirm_hmac = NULL,
         marketing_confirm_expires_at = NULL
   WHERE w.id = v_id;
  RETURN true;
END
$function$;

-- ---- 5. Adrese göre karar ----
CREATE FUNCTION identity.admin_marketing_lookup(p_session_id uuid, p_email text, p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, false);
  v_decisions jsonb;
BEGIN
  IF p_email IS NULL OR char_length(p_email) NOT BETWEEN 3 AND 254 THEN
    RAISE EXCEPTION 'invalid address' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'decision', d.action, 'channel', d.channel,
           'source', CASE WHEN d.source_ref IS NOT NULL THEN 'link' WHEN d.subject_type = 'waitlist' THEN 'waitlist' ELSE 'account' END,
           'messageRef', d.source_ref, 'status', d.iys_status, 'decidedAt', d.decided_at) ORDER BY d.decision_seq DESC), '[]')
    INTO v_decisions
    FROM (SELECT * FROM identity.marketing_decisions(p_email) x ORDER BY x.decision_seq DESC LIMIT 20) d;
  -- Bulunamayan adres de kayda girer: toplu deneme görünür kalır.
  PERFORM identity.admin_audit(v_actor, 'identity.marketing.lookup', 'email_address', NULL, 'success', NULL, NULL,
    jsonb_build_object('address', platform.mask_email(p_email), 'found', v_decisions <> '[]'), p_request_id, p_peer_ip);
  RETURN jsonb_build_object('emailMasked', platform.mask_email(p_email), 'allowed', identity.marketing_email_allowed(p_email),
    'awaitingConfirmationUntil', (SELECT w.marketing_confirm_expires_at FROM identity.waitlist_entry w
       WHERE w.email_normalized = p_email AND w.marketing_confirm_expires_at > now()),
    'decisions', v_decisions);
END
$$;
REVOKE ALL ON FUNCTION identity.admin_marketing_lookup(uuid, text, text, inet) FROM PUBLIC;

-- ---- 6. Telefon bildirimi ----
-- Saklama: satır bildirimle ya da cihaz kaydıyla birlikte silinir.
CREATE TABLE notifications.push_delivery (
  id              uuid        NOT NULL DEFAULT uuidv7(),
  notification_id uuid        NOT NULL,
  device_id       uuid        NOT NULL,
  status          text        NOT NULL,
  attempts        smallint    NOT NULL DEFAULT 1,
  error_code      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT push_delivery_pk PRIMARY KEY (id),
  CONSTRAINT push_delivery_target_uq UNIQUE (notification_id, device_id),
  CONSTRAINT push_delivery_notification_fk FOREIGN KEY (notification_id) REFERENCES notifications.notification (id) ON DELETE CASCADE,
  CONSTRAINT push_delivery_device_fk FOREIGN KEY (device_id) REFERENCES notifications.device_token (id) ON DELETE CASCADE,
  CONSTRAINT push_delivery_status_ck CHECK (status IN ('sent', 'skipped', 'revoked', 'failed')),
  CONSTRAINT push_delivery_error_ck CHECK ((status = 'failed') = (error_code IS NOT NULL) AND (error_code IS NULL OR error_code ~ '^[a-z0-9_]{1,60}$'))
);
CREATE INDEX push_delivery_device_idx ON notifications.push_delivery (device_id);

CREATE FUNCTION notifications.record_push(p_notification uuid, p_device uuid, p_status text, p_error text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO notifications.push_delivery AS p (notification_id, device_id, status, error_code)
  SELECT n.id, d.id, p_status, p_error
    FROM notifications.notification n JOIN notifications.device_token d ON d.id = p_device AND d.user_id = n.recipient_user_id
   WHERE n.id = p_notification
  ON CONFLICT (notification_id, device_id) DO UPDATE
    SET status = EXCLUDED.status, error_code = EXCLUDED.error_code, attempts = least(p.attempts + 1, 1000), updated_at = now()
$$;
REVOKE ALL ON FUNCTION notifications.record_push(uuid, uuid, text, text) FROM PUBLIC;

CREATE FUNCTION platform.admin_push_deliveries(p_status text, p_before uuid, p_limit integer)
RETURNS TABLE (id uuid, notice_type text, to_masked text, platform text, provider text, status text, attempts integer, error_code text,
               created_at timestamptz, updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101 THEN
    RAISE EXCEPTION 'limit must be between 1 and 101' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT p.id, n.type, platform.mask_email(u.email_normalized), d.platform, d.provider, p.status, p.attempts::integer, p.error_code, p.created_at, p.updated_at
    FROM notifications.push_delivery p
    JOIN notifications.notification n ON n.id = p.notification_id
    JOIN notifications.device_token d ON d.id = p.device_id
    LEFT JOIN identity.app_user u ON u.id = n.recipient_user_id
   WHERE (p_status IS NULL OR p.status = p_status) AND (p_before IS NULL OR p.id < p_before)
   ORDER BY p.id DESC
   LIMIT p_limit;
END
$$;
REVOKE ALL ON FUNCTION platform.admin_push_deliveries(text, uuid, integer) FROM PUBLIC;

-- ---- 7. Gönderimler ekranı: elle çözüm bekleyen karar ----
DROP FUNCTION platform.admin_delivery_summary();
CREATE FUNCTION platform.admin_delivery_summary()
 RETURNS TABLE(email_waiting integer, email_retrying integer, email_failed integer, email_sent_24h integer, email_suppressed_24h integer, email_expired_24h integer, email_oldest_seconds integer, sms_waiting integer, sms_sent_24h integer, sms_failed_24h integer, sms_expired_24h integer, iys_pending integer, iys_failed integer, iys_synced_24h integer, iys_oldest_seconds integer, iys_held integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  WITH e AS (
    SELECT count(*) FILTER (WHERE status IN ('pending', 'sending')) AS waiting,
           -- 5: `email-send` kuyruğunun deneme sayısı (queues.ts; birim test karşılaştırır). Bundan sonra kendiliğinden denenmez.
           count(*) FILTER (WHERE status = 'failed' AND attempts < 5) AS retrying,
           count(*) FILTER (WHERE status = 'failed' AND attempts >= 5) AS failed,
           min(created_at) FILTER (WHERE status IN ('pending', 'sending')) AS oldest
      FROM notifications.email_outbox WHERE status IN ('pending', 'sending', 'failed')
  ), c AS (
    SELECT count(*) FILTER (WHERE status = 'sent') AS sent,
           count(*) FILTER (WHERE status = 'suppressed') AS suppressed,
           count(*) FILTER (WHERE status = 'expired') AS expired
      FROM notifications.email_outbox WHERE closed_at > now() - interval '24 hours'
  ), s AS (
    SELECT count(*) FILTER (WHERE status IN ('queued', 'sending')) AS waiting,
           count(*) FILTER (WHERE status = 'sent' AND finished_at > now() - interval '24 hours') AS sent,
           count(*) FILTER (WHERE status = 'failed' AND finished_at > now() - interval '24 hours') AS failed,
           count(*) FILTER (WHERE status = 'expired' AND finished_at > now() - interval '24 hours') AS expired
      FROM notifications.sms_outbox
  ), i AS (
    SELECT count(*) FILTER (WHERE iys_status = 'pending') AS pending,
           count(*) FILTER (WHERE iys_status = 'failed') AS failed,
           min(decided_at) AS oldest,
           count(*) FILTER (WHERE iys_status = 'failed'
             AND EXISTS (SELECT 1 FROM identity.iys_case k WHERE k.consent_id = id AND k.attempts >= 5)) AS held
      FROM identity.consent_record WHERE purpose = 'marketing_email' AND iys_status IN ('pending', 'failed')
  ), y AS (
    SELECT count(*) AS synced FROM identity.consent_record
     WHERE purpose = 'marketing_email' AND iys_status = 'synced' AND iys_synced_at > now() - interval '24 hours'
  )
  SELECT e.waiting::integer, e.retrying::integer, e.failed::integer, c.sent::integer, c.suppressed::integer, c.expired::integer,
         greatest(coalesce(floor(extract(epoch FROM now() - e.oldest)), 0), 0)::integer,
         s.waiting::integer, s.sent::integer, s.failed::integer, s.expired::integer,
         i.pending::integer, i.failed::integer, y.synced::integer,
         greatest(coalesce(floor(extract(epoch FROM now() - i.oldest)), 0), 0)::integer, i.held::integer
    FROM e, c, s, i, y
$function$;
REVOKE ALL ON FUNCTION platform.admin_delivery_summary() FROM PUBLIC;

DROP FUNCTION platform.admin_iys_deliveries(text, bigint, integer);
CREATE FUNCTION platform.admin_iys_deliveries(p_status text, p_before bigint, p_limit integer, p_id uuid DEFAULT NULL)
RETURNS TABLE (
  id                  uuid,
  decision_seq        bigint,
  decision            text,
  source              text,
  message_ref         text,
  channel             text,
  to_masked           text,
  iys_status          text,
  decided_at          timestamptz,
  synced_at           timestamptz,
  attempts            integer,
  held                boolean,
  waiting_behind      integer,
  void_requested_by   uuid,
  void_requested_name text,
  void_requested_at   timestamptz,
  void_reason         text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101 THEN
    RAISE EXCEPTION 'limit must be between 1 and 101' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT c.id, c.decision_seq, c.action,
         CASE
           -- 0087'den önceki ret: bağlantının ilk kullanıldığı an ile ret satırının saati eşittir (0058, 0059).
           WHEN c.source_ref IS NOT NULL OR (c.action = 'withdrawn' AND EXISTS (
             SELECT 1 FROM identity.marketing_unsubscribe_token t
              WHERE t.used_at = c.created_at AND t.subject_type = c.subject_type AND t.subject_id = c.subject_id)) THEN 'link'
           WHEN c.subject_type = 'waitlist' THEN 'waitlist'
           ELSE 'account'
         END,
         c.source_ref, c.channel, platform.mask_email(coalesce(u.email_normalized, w.email_normalized)), c.iys_status, c.decided_at, c.iys_synced_at,
         coalesce(k.attempts, 0)::integer, h.held,
         -- Aynı adresin bu kararı bekleyen sonraki kararları.
         CASE WHEN h.held THEN (
           SELECT count(*)::integer FROM identity.consent_record x
             LEFT JOIN identity.app_user xu ON x.subject_type = 'user' AND xu.id = x.subject_id
             LEFT JOIN identity.waitlist_entry xw ON x.subject_type = 'waitlist' AND xw.id = x.subject_id
            WHERE x.purpose = 'marketing_email' AND x.iys_status IN ('pending', 'failed') AND x.decision_seq > c.decision_seq
              AND coalesce(xu.email_normalized, xw.email_normalized) = coalesce(u.email_normalized, w.email_normalized)) ELSE 0 END,
         k.void_requested_by_admin_id, a.display_name, k.void_requested_at, k.void_reason
    FROM identity.consent_record c
    LEFT JOIN identity.app_user u ON c.subject_type = 'user' AND u.id = c.subject_id
    LEFT JOIN identity.waitlist_entry w ON c.subject_type = 'waitlist' AND w.id = c.subject_id
    LEFT JOIN identity.iys_case k ON k.consent_id = c.id
    LEFT JOIN identity.admin_user a ON a.id = k.void_requested_by_admin_id
    CROSS JOIN LATERAL (SELECT c.iys_status = 'failed' AND coalesce(k.attempts, 0) >= 5 AS held) h
   WHERE c.purpose = 'marketing_email'
     AND (p_id IS NULL OR c.id = p_id)
     AND (p_status IS NULL OR CASE WHEN p_status = 'held' THEN h.held ELSE c.iys_status = p_status END)
     AND (p_before IS NULL OR c.decision_seq < p_before)
   ORDER BY c.decision_seq DESC
   LIMIT p_limit;
END
$$;
REVOKE ALL ON FUNCTION platform.admin_iys_deliveries(text, bigint, integer, uuid) FROM PUBLIC;

-- migrate:down
DROP FUNCTION platform.admin_iys_deliveries(text, bigint, integer, uuid);
CREATE FUNCTION platform.admin_iys_deliveries(p_status text, p_before bigint, p_limit integer)
 RETURNS TABLE(id uuid, decision_seq bigint, decision text, source text, channel text, to_masked text, iys_status text, decided_at timestamp with time zone, synced_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101 THEN
    RAISE EXCEPTION 'limit must be between 1 and 101' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT c.id, c.decision_seq, c.action,
         CASE
           -- Bağlantının ilk kullanıldığı an ile ret satırı aynı transaction'da yazılır (0058, 0059): saatleri eşittir.
           WHEN c.action = 'withdrawn' AND EXISTS (
             SELECT 1 FROM identity.marketing_unsubscribe_token t
              WHERE t.used_at = c.created_at AND t.subject_type = c.subject_type AND t.subject_id = c.subject_id) THEN 'link'
           WHEN c.subject_type = 'waitlist' THEN 'waitlist'
           ELSE 'account'
         END,
         c.channel, platform.mask_email(coalesce(u.email_normalized, w.email_normalized)), c.iys_status, c.decided_at, c.iys_synced_at
    FROM identity.consent_record c
    LEFT JOIN identity.app_user u ON c.subject_type = 'user' AND u.id = c.subject_id
    LEFT JOIN identity.waitlist_entry w ON c.subject_type = 'waitlist' AND w.id = c.subject_id
   WHERE c.purpose = 'marketing_email'
     AND (p_status IS NULL OR c.iys_status = p_status)
     AND (p_before IS NULL OR c.decision_seq < p_before)
   ORDER BY c.decision_seq DESC
   LIMIT p_limit;
END
$function$;
REVOKE ALL ON FUNCTION platform.admin_iys_deliveries(text, bigint, integer) FROM PUBLIC;
DROP FUNCTION platform.admin_delivery_summary();
CREATE FUNCTION platform.admin_delivery_summary()
 RETURNS TABLE(email_waiting integer, email_retrying integer, email_failed integer, email_sent_24h integer, email_suppressed_24h integer, email_expired_24h integer, email_oldest_seconds integer, sms_waiting integer, sms_sent_24h integer, sms_failed_24h integer, sms_expired_24h integer, iys_pending integer, iys_failed integer, iys_synced_24h integer, iys_oldest_seconds integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  WITH e AS (
    SELECT count(*) FILTER (WHERE status IN ('pending', 'sending')) AS waiting,
           -- 5: `email-send` kuyruğunun deneme sayısı (queues.ts; birim test karşılaştırır). Bundan sonra kendiliğinden denenmez.
           count(*) FILTER (WHERE status = 'failed' AND attempts < 5) AS retrying,
           count(*) FILTER (WHERE status = 'failed' AND attempts >= 5) AS failed,
           min(created_at) FILTER (WHERE status IN ('pending', 'sending')) AS oldest
      FROM notifications.email_outbox WHERE status IN ('pending', 'sending', 'failed')
  ), c AS (
    SELECT count(*) FILTER (WHERE status = 'sent') AS sent,
           count(*) FILTER (WHERE status = 'suppressed') AS suppressed,
           count(*) FILTER (WHERE status = 'expired') AS expired
      FROM notifications.email_outbox WHERE closed_at > now() - interval '24 hours'
  ), s AS (
    SELECT count(*) FILTER (WHERE status IN ('queued', 'sending')) AS waiting,
           count(*) FILTER (WHERE status = 'sent' AND finished_at > now() - interval '24 hours') AS sent,
           count(*) FILTER (WHERE status = 'failed' AND finished_at > now() - interval '24 hours') AS failed,
           count(*) FILTER (WHERE status = 'expired' AND finished_at > now() - interval '24 hours') AS expired
      FROM notifications.sms_outbox
  ), i AS (
    SELECT count(*) FILTER (WHERE iys_status = 'pending') AS pending,
           count(*) FILTER (WHERE iys_status = 'failed') AS failed,
           min(decided_at) AS oldest
      FROM identity.consent_record WHERE purpose = 'marketing_email' AND iys_status IN ('pending', 'failed')
  ), y AS (
    SELECT count(*) AS synced FROM identity.consent_record
     WHERE purpose = 'marketing_email' AND iys_status = 'synced' AND iys_synced_at > now() - interval '24 hours'
  )
  SELECT e.waiting::integer, e.retrying::integer, e.failed::integer, c.sent::integer, c.suppressed::integer, c.expired::integer,
         greatest(coalesce(floor(extract(epoch FROM now() - e.oldest)), 0), 0)::integer,
         s.waiting::integer, s.sent::integer, s.failed::integer, s.expired::integer,
         i.pending::integer, i.failed::integer, y.synced::integer,
         greatest(coalesce(floor(extract(epoch FROM now() - i.oldest)), 0), 0)::integer
    FROM e, c, s, i, y
$function$;
REVOKE ALL ON FUNCTION platform.admin_delivery_summary() FROM PUBLIC;
DROP FUNCTION platform.admin_push_deliveries(text, uuid, integer);
DROP FUNCTION notifications.record_push(uuid, uuid, text, text);
DROP TABLE notifications.push_delivery;
DROP FUNCTION identity.admin_marketing_lookup(uuid, text, text, inet);
CREATE OR REPLACE FUNCTION identity.confirm_waitlist_marketing(p_hmac bytea, p_channel text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION identity.join_waitlist(p_email text, p_city text, p_source text, p_marketing boolean, p_notice_version text, p_confirm_hmac bytea)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;

UPDATE identity.waitlist_entry SET marketing_confirm_hmac = NULL, marketing_confirm_expires_at = NULL
 WHERE marketing_confirmed_at IS NOT NULL AND marketing_confirm_hmac IS NOT NULL;
ALTER TABLE identity.waitlist_entry DROP CONSTRAINT waitlist_entry_confirmed_ck;
ALTER TABLE identity.waitlist_entry ADD CONSTRAINT waitlist_entry_confirmed_ck CHECK (
  marketing_confirmed_at IS NULL OR (marketing_requested_at IS NOT NULL AND marketing_confirm_hmac IS NULL));
DROP FUNCTION identity.marketing_last_action(text);
DROP FUNCTION identity.marketing_decisions(text);
DROP FUNCTION identity.issue_marketing_unsubscribe(text, uuid, text, bytea, text);
CREATE FUNCTION identity.issue_marketing_unsubscribe(p_subject_type text, p_subject_id uuid, p_to_address text, p_token_hash bytea)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION identity.issue_marketing_unsubscribe(text, uuid, text, bytea) FROM PUBLIC;
CREATE OR REPLACE FUNCTION identity.unsubscribe_marketing(p_token_hash bytea, p_version text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;

DROP FUNCTION identity.apply_marketing_withdrawal(text, uuid, text, text, text);
CREATE FUNCTION identity.apply_marketing_withdrawal(p_subject_type text, p_subject_id uuid, p_version text, p_channel text)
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
$function$;
REVOKE ALL ON FUNCTION identity.apply_marketing_withdrawal(text, uuid, text, text) FROM PUBLIC;
CREATE OR REPLACE FUNCTION identity.consent_record_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;

ALTER TABLE identity.consent_record DROP CONSTRAINT consent_record_source_ref_ck, DROP COLUMN source_ref;
ALTER TABLE identity.marketing_unsubscribe_token DROP CONSTRAINT marketing_unsubscribe_token_ref_ck, DROP COLUMN message_ref;
DROP FUNCTION identity.admin_iys_command(uuid, uuid, text, text, text, inet);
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
$function$;

CREATE OR REPLACE FUNCTION identity.mark_iys_consents(p_ids uuid[], p_status text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_count integer;
BEGIN
  IF p_status NOT IN ('synced', 'failed') THEN
    RAISE EXCEPTION 'unknown iys status' USING ERRCODE = '22023';
  END IF;
  UPDATE identity.consent_record c
     SET iys_status = p_status, iys_synced_at = CASE WHEN p_status = 'synced' THEN now() END
   WHERE c.id = ANY (p_ids) AND c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$function$;

DROP TABLE identity.iys_case;
GRANT EXECUTE ON FUNCTION platform.admin_iys_deliveries(text, bigint, integer), platform.admin_delivery_summary() TO app_admin;
GRANT EXECUTE ON FUNCTION identity.issue_marketing_unsubscribe(text, uuid, text, bytea) TO app_api;
