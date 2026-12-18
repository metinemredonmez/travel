-- migrate:up
-- Codex denetimi 4 düzeltmeleri (D4-01, D4-02, D4-03, D4-04, D4-05, D4-08). Davranış değişikliklerinin özeti:
-- 1. D4-02 (AZ-01, AZ-02, AZ-04): aktörün plan ve üyelik yardımcıları silinmiş planı saymaz. Plan silme commit'inden
--    hemen sonra, `trip-purge` çalışmadan önce, bu yardımcılara dayanan bütün satır politikaları (plan, üyelik, oylama,
--    karar, defter, grup Radar araması ve planları, paylaşım oluşturma, AI kaydı) silinmiş planı kapatır.
--    Paylaşım tetikleyicisi de grup aramasının planı canlı değilse kopyayı reddeder.
-- 2. D4-01 (AZ-01, AZ-02, BUS-01): api (`app_api`) `purge_after`'ı yalnız organizatörün silme işleminde, `deleted_at`
--    ile birlikte değiştirebilir; zamanı veritabanı kurar (şimdi). Silinmiş planın zamanı değişmez. Temizlik yalnız
--    silinmiş ya da etkin organizatörü kalmamış (hesap silme sonrası, 0040) planı siler.
-- 3. D4-03 (BUS-02, AZ-03, AI-02): aynı plan, özellik ve oy durumu için taslak, yayımlanmış ve geri alınmış satırlar tek
--    benzersiz indekstedir. Geri alma devam eden bir isteğin son yazmasıyla yarışsa da aynı oy durumuna yeni satır
--    yazılamaz: yazma geri alma commit'ini bekler ve çakışır (geri alma kesin). Yerini bırakmış satır dışarıda kalır.
-- 4. D4-08 (LOG-01): onaylayan ve onay zamanı yalnız gerçek taslak → yayımlanmış geçişinde yazılır; diğer geçişlerde
--    eski değerle aynı kalır.
-- 5. D4-04 (DAT-01, ARC-02): bekleme listesindeki pazarlama isteği rıza kaydı değildir. Adres sahipliği doğrulanmadan
--    İYS'ye gitmez: istek `waitlist_entry.marketing_requested_at` olarak tutulur; rıza kaydı doğrulama adımında yazılır
--    (adım sahibin kararında). Bekleme listesi konusundaki eski pazarlama kayıtları İYS kuyruğundan düşer.
-- 6. D4-05 (BUS-05): plan silinirken kayıtlı etkin üyeler, plan adıyla birlikte, plandan bağımsız bir tabloya yazılır.
--    `trip.deleted` bildirimi bu kayıttan dağıtılır; temizlik önce çalışsa da alıcı kaybolmaz. Kayıt dağıtımda tüketilir
--    ve en çok 30 gün kalır; hesap silinince satır CASCADE ile gider.

-- 1. Aktör yardımcıları: silinmiş plan sayılmaz (D4-02). Sahibi migrator; plan tablosunun RLS'ini sahip olarak atlar.
CREATE OR REPLACE FUNCTION trips.actor_trip_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(m.trip_id), '{}')
    FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id AND t.deleted_at IS NULL
   WHERE m.removed_at IS NULL
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
          OR (current_setting('app.actor_kind', true) = 'guest'
              AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;
CREATE OR REPLACE FUNCTION trips.actor_member_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(m.id), '{}')
    FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id AND t.deleted_at IS NULL
   WHERE m.removed_at IS NULL
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
          OR (current_setting('app.actor_kind', true) = 'guest'
              AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;
CREATE OR REPLACE FUNCTION trips.actor_manager_trip_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(m.trip_id), '{}')
    FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id AND t.deleted_at IS NULL
   WHERE m.removed_at IS NULL
     AND m.role IN ('organizer', 'co_organizer')
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
          OR (current_setting('app.actor_kind', true) = 'guest'
              AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;
CREATE OR REPLACE FUNCTION trips.actor_member_in(p_trip uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id
    FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id AND t.deleted_at IS NULL
   WHERE m.trip_id = p_trip AND m.removed_at IS NULL
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
       OR (current_setting('app.actor_kind', true) = 'guest' AND m.role = 'guest'
           AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;

-- Paylaşım kopyası: grup aramasının planı canlı olmalı (D4-02; satır politikasından ayrı bariyer).
CREATE OR REPLACE FUNCTION radar.enforce_plan_share() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  src record;
  active integer;
BEGIN
  SELECT p.place_id, p.region_id INTO src
    FROM radar.plan_suggestion p
    JOIN radar.radar_search s ON s.id = p.search_id
   WHERE p.id = NEW.plan_id AND s.expires_at > now()
     AND (s.source <> 'group'
          OR EXISTS (SELECT 1 FROM trips.trip t WHERE t.id = s.trip_id AND t.deleted_at IS NULL))
     FOR NO KEY UPDATE OF p;
  IF NOT FOUND OR src.place_id <> NEW.place_id OR src.region_id <> NEW.region_id THEN
    RAISE EXCEPTION 'plan share must copy a live plan' USING ERRCODE = '23514', CONSTRAINT = 'plan_share_source_ck';
  END IF;
  SELECT count(*) INTO active FROM radar.plan_share WHERE plan_id = NEW.plan_id AND expires_at > now();
  IF active >= 10 THEN
    RAISE EXCEPTION 'plan share limit reached' USING ERRCODE = '23514', CONSTRAINT = 'plan_share_limit_ck';
  END IF;
  RETURN NEW;
END
$$;

-- 2. Plan silme bariyeri (D4-01). SECURITY DEFINER değildir: `current_user` güncellemeyi yapan roldür.
CREATE OR REPLACE FUNCTION trips.trip_delete_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_user <> 'app_api' THEN
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.purge_after IS DISTINCT FROM OLD.purge_after THEN
      RAISE EXCEPTION 'deleted trip cannot be restored' USING ERRCODE = '23514', CONSTRAINT = 'trip_deleted_final_ck';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.deleted_at IS NULL THEN
    -- Temizlik zamanı yalnız silmeyle birlikte kurulur; etkin planın zamanı api'den değişmez.
    IF NEW.purge_after IS DISTINCT FROM OLD.purge_after THEN
      RAISE EXCEPTION 'purge time is set only by deleting the trip'
        USING ERRCODE = '23514', CONSTRAINT = 'trip_purge_actor_ck';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM trips.trip_member m
        WHERE m.trip_id = NEW.id AND m.role = 'organizer' AND m.removed_at IS NULL
          AND m.id = ANY (trips.actor_member_ids())) THEN
    RAISE EXCEPTION 'only the organizer deletes a trip' USING ERRCODE = '23514', CONSTRAINT = 'trip_delete_actor_ck';
  END IF;
  NEW.deleted_at := now();
  NEW.purge_after := now();
  RETURN NEW;
END
$$;

-- Temizlik: yalnız silinmiş ya da etkin organizatörü kalmamış plan (D4-01). Dağıtılmamış eski silme bildirimi
-- alıcıları 30 günden sonra gider (D4-05).
CREATE OR REPLACE FUNCTION trips.purge_due_trips(p_batch integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_trip record;
  v_members uuid[];
  v_count integer := 0;
BEGIN
  DELETE FROM trips.deleted_trip_recipient r WHERE r.created_at < now() - interval '30 days';
  FOR v_trip IN
    SELECT t.id, t.purge_after FROM trips.trip t
     WHERE t.purge_after IS NOT NULL AND t.purge_after <= now()
       AND (t.deleted_at IS NOT NULL
            OR NOT EXISTS (SELECT 1 FROM trips.trip_member o
                            WHERE o.trip_id = t.id AND o.role = 'organizer' AND o.removed_at IS NULL))
     ORDER BY t.purge_after, t.id
     LIMIT least(greatest(coalesce(p_batch, 1), 1), 100)
     FOR UPDATE SKIP LOCKED
  LOOP
    SELECT coalesce(array_agg(m.id), '{}') INTO v_members FROM trips.trip_member m WHERE m.trip_id = v_trip.id;
    -- ledger: plan silinmeden önce (FK RESTRICT). Paylar ve değişiklik kayıtları harcamayla CASCADE.
    DELETE FROM ledger.transfer x WHERE x.trip_id = v_trip.id;
    DELETE FROM ledger.expense e WHERE e.trip_id = v_trip.id;
    -- Planın misafir verisi (NFR-10): oturumlar (cihaz kodları CASCADE), giriş kodları, idempotency yanıtları.
    DELETE FROM identity.device_link_code d WHERE d.trip_id = v_trip.id;
    DELETE FROM identity.session s WHERE s.guest_trip_id = v_trip.id;
    DELETE FROM identity.otp_challenge o WHERE o.trip_member_id = ANY (v_members);
    DELETE FROM platform.idempotency_key k WHERE k.actor_kind = 'guest' AND k.actor_id = ANY (v_members);
    DELETE FROM notifications.notification n WHERE n.trip_id = v_trip.id OR n.recipient_member_id = ANY (v_members);
    DELETE FROM radar.radar_search s WHERE s.trip_id = v_trip.id;
    UPDATE catalog.report r SET reporter_member_id = NULL WHERE r.reporter_member_id = ANY (v_members);
    DELETE FROM trips.trip t WHERE t.id = v_trip.id;
    UPDATE identity.deletion_request r SET status = 'purged', purged_at = now(),
           steps = jsonb_build_object('ledger', now(), 'identity', now(), 'notifications', now(), 'radar', now(),
                                      'catalog', now(), 'trips', now())
     WHERE r.subject_type = 'trip' AND r.subject_id = v_trip.id AND r.status = 'scheduled';
    IF NOT FOUND THEN
      INSERT INTO identity.deletion_request (subject_type, subject_id, status, requested_at, effective_at, purged_at, steps)
      VALUES ('trip', v_trip.id, 'purged', least(v_trip.purge_after, now()), v_trip.purge_after, now(),
              jsonb_build_object('trips', now()));
    END IF;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END
$$;

-- 3. AI kaydı: geri alınan oy durumu da benzersizlikte (D4-03).
CREATE UNIQUE INDEX ai_action_state_uq ON trips.ai_action (trip_id, feature, facts_digest)
  WHERE status IN ('draft', 'published', 'withdrawn');
DROP INDEX trips.ai_action_active_uq;

-- 4. Onay bilgisi yalnız taslak → yayımlanmış geçişinde (D4-08).
CREATE OR REPLACE FUNCTION trips.ai_action_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.id, NEW.trip_id, NEW.feature, NEW.requested_by_member_id, NEW.model_id, NEW.prompt_version, NEW.input_summary,
      NEW.output_text, NEW.facts_digest, NEW.cost_micros, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.trip_id, OLD.feature, OLD.requested_by_member_id, OLD.model_id, OLD.prompt_version,
      OLD.input_summary, OLD.output_text, OLD.facts_digest, OLD.cost_micros, OLD.created_at) THEN
    RAISE EXCEPTION 'ai action content is immutable' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_immutable_ck';
  END IF;
  IF NOT ((OLD.status = 'draft' AND NEW.status IN ('published', 'withdrawn'))
          OR (OLD.status = 'published' AND NEW.status IN ('withdrawn', 'superseded'))) THEN
    RAISE EXCEPTION 'ai action status moves forward only' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_transition_ck';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'ai action version moves by one' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_version_step_ck';
  END IF;
  IF NOT (OLD.status = 'draft' AND NEW.status = 'published')
     AND (NEW.approved_by_member_id, NEW.approved_at) IS DISTINCT FROM (OLD.approved_by_member_id, OLD.approved_at) THEN
    RAISE EXCEPTION 'ai action approval is written only on publish'
      USING ERRCODE = '23514', CONSTRAINT = 'ai_action_immutable_ck';
  END IF;
  IF NEW.status = 'published' THEN
    NEW.approved_at := now();
    IF current_user = 'app_api' AND NOT NEW.approved_by_member_id = ANY (trips.actor_member_ids()) THEN
      RAISE EXCEPTION 'approver is the actor' USING ERRCODE = '42501', CONSTRAINT = 'ai_action_actor_ck';
    END IF;
  END IF;
  IF NEW.status = 'withdrawn' THEN
    NEW.withdrawn_at := now();
    IF current_user = 'app_api' AND NOT NEW.withdrawn_by_member_id = ANY (trips.actor_member_ids()) THEN
      RAISE EXCEPTION 'withdrawer is the actor' USING ERRCODE = '42501', CONSTRAINT = 'ai_action_actor_ck';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

-- 5. Bekleme listesi pazarlama isteği (D4-04).
ALTER TABLE identity.waitlist_entry ADD COLUMN marketing_requested_at timestamptz;

CREATE OR REPLACE FUNCTION identity.join_waitlist(p_email text, p_city text, p_source text, p_marketing boolean,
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

-- İYS: yalnız hesap izinleri (adres hesapta doğrulanmıştır). Bekleme listesi konusundaki pazarlama kayıtları
-- `not_applicable` olur; adres doğrulama adımı gelince kendi kaydını yazar.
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

-- 6. Silme bildirimi alıcıları (D4-05). Plana FK yok: plan temizlense de kayıt dağıtıma kadar kalır.
CREATE TABLE trips.deleted_trip_recipient (
  trip_id    uuid        NOT NULL,
  member_id  uuid        NOT NULL,
  user_id    uuid        NOT NULL REFERENCES identity.app_user (id) ON DELETE CASCADE,
  trip_title text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT deleted_trip_recipient_pk PRIMARY KEY (trip_id, member_id)
);
CREATE INDEX deleted_trip_recipient_user_idx ON trips.deleted_trip_recipient (user_id);
CREATE INDEX deleted_trip_recipient_created_idx ON trips.deleted_trip_recipient (created_at);
ALTER TABLE trips.deleted_trip_recipient ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION trips.record_deleted_recipients() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO trips.deleted_trip_recipient (trip_id, member_id, user_id, trip_title)
  SELECT NEW.id, m.id, m.user_id, NEW.title
    FROM trips.trip_member m
   WHERE m.trip_id = NEW.id AND m.removed_at IS NULL AND m.user_id IS NOT NULL
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION trips.record_deleted_recipients() FROM PUBLIC;
CREATE TRIGGER trip_deleted_recipients_trg AFTER UPDATE OF deleted_at ON trips.trip
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION trips.record_deleted_recipients();

-- Dağıtım alıcıları kayıttan tüketir: aynı transaction'da bildirim yazılır; tekrar teslimde liste boştur.
CREATE OR REPLACE FUNCTION trips.notice_deleted_audience(p_trip uuid)
RETURNS TABLE (member_id uuid, user_id uuid, trip_title text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH taken AS (
    DELETE FROM trips.deleted_trip_recipient r WHERE r.trip_id = p_trip
    RETURNING r.member_id, r.user_id, r.trip_title)
  SELECT t.member_id, t.user_id, t.trip_title FROM taken t ORDER BY t.member_id;
$$;

-- migrate:down
-- 0055 öncesine dönüş: tanımlar kaynak migration'lardaki son hâlleriyle.

DROP TRIGGER trip_deleted_recipients_trg ON trips.trip;
DROP FUNCTION trips.record_deleted_recipients();

CREATE OR REPLACE FUNCTION trips.notice_deleted_audience(p_trip uuid)
RETURNS TABLE (member_id uuid, user_id uuid, trip_title text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id, m.user_id, t.title
    FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id
   WHERE m.trip_id = p_trip AND m.removed_at IS NULL AND m.user_id IS NOT NULL AND t.deleted_at IS NOT NULL
   ORDER BY m.id;
$$;

CREATE OR REPLACE FUNCTION trips.purge_due_trips(p_batch integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_trip record;
  v_members uuid[];
  v_count integer := 0;
BEGIN
  FOR v_trip IN
    SELECT t.id, t.purge_after FROM trips.trip t
     WHERE t.purge_after IS NOT NULL AND t.purge_after <= now()
     ORDER BY t.purge_after, t.id
     LIMIT least(greatest(coalesce(p_batch, 1), 1), 100)
     FOR UPDATE SKIP LOCKED
  LOOP
    SELECT coalesce(array_agg(m.id), '{}') INTO v_members FROM trips.trip_member m WHERE m.trip_id = v_trip.id;
    -- ledger: plan silinmeden önce (FK RESTRICT). Paylar ve değişiklik kayıtları harcamayla CASCADE.
    DELETE FROM ledger.transfer x WHERE x.trip_id = v_trip.id;
    DELETE FROM ledger.expense e WHERE e.trip_id = v_trip.id;
    -- Planın misafir verisi (NFR-10): oturumlar (cihaz kodları CASCADE), giriş kodları, idempotency yanıtları.
    DELETE FROM identity.device_link_code d WHERE d.trip_id = v_trip.id;
    DELETE FROM identity.session s WHERE s.guest_trip_id = v_trip.id;
    DELETE FROM identity.otp_challenge o WHERE o.trip_member_id = ANY (v_members);
    DELETE FROM platform.idempotency_key k WHERE k.actor_kind = 'guest' AND k.actor_id = ANY (v_members);
    DELETE FROM notifications.notification n WHERE n.trip_id = v_trip.id OR n.recipient_member_id = ANY (v_members);
    DELETE FROM radar.radar_search s WHERE s.trip_id = v_trip.id;
    UPDATE catalog.report r SET reporter_member_id = NULL WHERE r.reporter_member_id = ANY (v_members);
    DELETE FROM trips.trip t WHERE t.id = v_trip.id;
    UPDATE identity.deletion_request r SET status = 'purged', purged_at = now(),
           steps = jsonb_build_object('ledger', now(), 'identity', now(), 'notifications', now(), 'radar', now(),
                                      'catalog', now(), 'trips', now())
     WHERE r.subject_type = 'trip' AND r.subject_id = v_trip.id AND r.status = 'scheduled';
    IF NOT FOUND THEN
      INSERT INTO identity.deletion_request (subject_type, subject_id, status, requested_at, effective_at, purged_at, steps)
      VALUES ('trip', v_trip.id, 'purged', least(v_trip.purge_after, now()), v_trip.purge_after, now(),
              jsonb_build_object('trips', now()));
    END IF;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END
$$;

DROP TABLE trips.deleted_trip_recipient;

CREATE OR REPLACE FUNCTION identity.due_iys_consents(p_limit integer)
RETURNS TABLE (consent_id uuid, email text, granted boolean, consented_at timestamptz, channel text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE identity.consent_record c SET iys_status = 'not_applicable'
   WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed')
     AND NOT (c.subject_type = 'user' AND EXISTS (
       SELECT 1 FROM identity.app_user u WHERE u.id = c.subject_id AND u.email_normalized IS NOT NULL))
     AND NOT (c.subject_type = 'waitlist' AND EXISTS (
       SELECT 1 FROM identity.waitlist_entry w WHERE w.id = c.subject_id));
  RETURN QUERY
    SELECT c.id, coalesce(u.email_normalized, w.email_normalized), c.action = 'granted', c.created_at, c.channel
      FROM identity.consent_record c
      LEFT JOIN identity.app_user u ON c.subject_type = 'user' AND u.id = c.subject_id
      LEFT JOIN identity.waitlist_entry w ON c.subject_type = 'waitlist' AND w.id = c.subject_id
     WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed')
       AND coalesce(u.email_normalized, w.email_normalized) IS NOT NULL
     ORDER BY c.created_at, c.id
     LIMIT least(greatest(coalesce(p_limit, 1), 1), 500);
END
$$;

CREATE OR REPLACE FUNCTION identity.join_waitlist(p_email text, p_city text, p_source text, p_marketing boolean, p_notice_version text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO identity.waitlist_entry (email_normalized, city, source)
  VALUES (p_email, p_city, p_source)
  ON CONFLICT (email_normalized) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO identity.consent_record
    (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
  VALUES ('waitlist', v_id, 'privacy_notice', 'acknowledged', 'aydinlatma', p_notice_version, p_source, NULL);
  IF p_marketing THEN
    INSERT INTO identity.consent_record
      (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
    VALUES ('waitlist', v_id, 'marketing_email', 'granted', 'pazarlama', p_notice_version, p_source, 'pending');
  END IF;
END
$$;

ALTER TABLE identity.waitlist_entry DROP COLUMN marketing_requested_at;

CREATE OR REPLACE FUNCTION trips.ai_action_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.id, NEW.trip_id, NEW.feature, NEW.requested_by_member_id, NEW.model_id, NEW.prompt_version, NEW.input_summary,
      NEW.output_text, NEW.facts_digest, NEW.cost_micros, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.trip_id, OLD.feature, OLD.requested_by_member_id, OLD.model_id, OLD.prompt_version,
      OLD.input_summary, OLD.output_text, OLD.facts_digest, OLD.cost_micros, OLD.created_at) THEN
    RAISE EXCEPTION 'ai action content is immutable' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_immutable_ck';
  END IF;
  IF NOT ((OLD.status = 'draft' AND NEW.status IN ('published', 'withdrawn'))
          OR (OLD.status = 'published' AND NEW.status IN ('withdrawn', 'superseded'))) THEN
    RAISE EXCEPTION 'ai action status moves forward only' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_transition_ck';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'ai action version moves by one' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_version_step_ck';
  END IF;
  IF OLD.status = 'published' AND (NEW.approved_by_member_id, NEW.approved_at)
     IS DISTINCT FROM (OLD.approved_by_member_id, OLD.approved_at) THEN
    RAISE EXCEPTION 'ai action approval is final' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_immutable_ck';
  END IF;
  IF NEW.status = 'published' THEN
    NEW.approved_at := now();
    IF current_user = 'app_api' AND NOT NEW.approved_by_member_id = ANY (trips.actor_member_ids()) THEN
      RAISE EXCEPTION 'approver is the actor' USING ERRCODE = '42501', CONSTRAINT = 'ai_action_actor_ck';
    END IF;
  END IF;
  IF NEW.status = 'withdrawn' THEN
    NEW.withdrawn_at := now();
    IF current_user = 'app_api' AND NOT NEW.withdrawn_by_member_id = ANY (trips.actor_member_ids()) THEN
      RAISE EXCEPTION 'withdrawer is the actor' USING ERRCODE = '42501', CONSTRAINT = 'ai_action_actor_ck';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

CREATE UNIQUE INDEX ai_action_active_uq ON trips.ai_action (trip_id, feature, facts_digest)
  WHERE status IN ('draft', 'published');
DROP INDEX trips.ai_action_state_uq;

CREATE OR REPLACE FUNCTION trips.trip_delete_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_user <> 'app_api' THEN
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.purge_after IS NULL THEN
      RAISE EXCEPTION 'deleted trip cannot be restored' USING ERRCODE = '23514', CONSTRAINT = 'trip_deleted_final_ck';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.deleted_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.purge_after IS NULL OR NOT EXISTS (
       SELECT 1 FROM trips.trip_member m
        WHERE m.trip_id = NEW.id AND m.role = 'organizer' AND m.removed_at IS NULL
          AND m.id = ANY (trips.actor_member_ids())) THEN
    RAISE EXCEPTION 'only the organizer deletes a trip' USING ERRCODE = '23514', CONSTRAINT = 'trip_delete_actor_ck';
  END IF;
  NEW.deleted_at := now();
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION radar.enforce_plan_share() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  src record;
  active integer;
BEGIN
  SELECT p.place_id, p.region_id INTO src
    FROM radar.plan_suggestion p
    JOIN radar.radar_search s ON s.id = p.search_id
   WHERE p.id = NEW.plan_id AND s.expires_at > now()
     FOR NO KEY UPDATE OF p;
  IF NOT FOUND OR src.place_id <> NEW.place_id OR src.region_id <> NEW.region_id THEN
    RAISE EXCEPTION 'plan share must copy a live plan' USING ERRCODE = '23514', CONSTRAINT = 'plan_share_source_ck';
  END IF;
  SELECT count(*) INTO active FROM radar.plan_share WHERE plan_id = NEW.plan_id AND expires_at > now();
  IF active >= 10 THEN
    RAISE EXCEPTION 'plan share limit reached' USING ERRCODE = '23514', CONSTRAINT = 'plan_share_limit_ck';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION trips.actor_member_in(p_trip uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id
    FROM trips.trip_member m
   WHERE m.trip_id = p_trip AND m.removed_at IS NULL
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
       OR (current_setting('app.actor_kind', true) = 'guest' AND m.role = 'guest'
           AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;

CREATE OR REPLACE FUNCTION trips.actor_manager_trip_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(m.trip_id), '{}')
    FROM trips.trip_member m
   WHERE m.removed_at IS NULL
     AND m.role IN ('organizer', 'co_organizer')
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
          OR (current_setting('app.actor_kind', true) = 'guest'
              AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;

CREATE OR REPLACE FUNCTION trips.actor_member_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(m.id), '{}')
    FROM trips.trip_member m
   WHERE m.removed_at IS NULL
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
          OR (current_setting('app.actor_kind', true) = 'guest'
              AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;

CREATE OR REPLACE FUNCTION trips.actor_trip_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(m.trip_id), '{}')
    FROM trips.trip_member m
   WHERE m.removed_at IS NULL
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
          OR (current_setting('app.actor_kind', true) = 'guest'
              AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;
