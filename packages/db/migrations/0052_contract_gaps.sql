-- migrate:up
-- Sözleşmede kalan üç uç (BE-A G-01; gerçek uygulama denetimi Y-05): plan silme (`deleteTrip`) ve bekleme listesi
-- (`joinWaitlist`). Profil adı (`updateMe`) şema istemez: `identity.app_user.display_name` 0004'ten beri var.
--
-- 1. Bekleme listesi (ACC-03; 41 §identity.waitlist_entry). api tabloyu okuyamaz ve tabloya doğrudan yazamaz: yanıt
--    her durumda aynıdır, adresin listede olup olmadığı sızmaz (AZ-04, PRS-01). Tek giriş `identity.join_waitlist`.
--    Aydınlatma metninin okunduğu ve isteğe bağlı pazarlama izni `consent_record`'a yazılır (konu `waitlist`).
--    Adres zaten listedeyse hiçbir şey değişmez; izin geri alma yolu hesap açılınca ayarlardadır.
-- 2. İYS aktarımı bekleme listesindeki pazarlama izinlerini de okur (0041'de "ACC-03 diliminde" diye bırakılmıştı).
-- 3. Plan silme (GRP-14; NFR-10): api `deleted_at` ve `purge_after` yazar. Plan hemen herkese kapanır (bütün okuma
--    yolları `deleted_at IS NULL` ister), verisi `trip-purge`'ün sonraki çalışmasında silinir. Veritabanı bariyeri
--    (BUS-01, AZ-01): kullanıcı API'si (`app_api`) planı yalnız etkin organizatör aktörken siler, silme zamanını boş
--    bırakamaz ve silinen planı geri getiremez. Sahip ve SECURITY DEFINER bakım fonksiyonları (hesap silme, temizlik)
--    bu bariyerin dışındadır; admin yolu kendi diliminde kural alır.
-- 4. Bildirim türü `trip_deleted` ve silinen planın kayıtlı üyeleri için worker'a dar okuma fonksiyonu. Bildirim plana
--    bağlanmaz (`trip_id` boş): plan silinince kendi bildirimleriyle birlikte gider, bu bildirim kalır.

CREATE TABLE identity.waitlist_entry (
  id               uuid        NOT NULL DEFAULT uuidv7(),
  email_normalized text        NOT NULL,
  city             text,
  source           text        NOT NULL,
  status           text        NOT NULL DEFAULT 'waiting',
  beta_invite_id   uuid        REFERENCES identity.beta_invite (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  invited_at       timestamptz,
  CONSTRAINT waitlist_entry_pk PRIMARY KEY (id),
  CONSTRAINT waitlist_entry_email_uq UNIQUE (email_normalized),
  -- PRS-01: hesapla aynı normalizasyon kuralı (NFKC + küçük harf).
  CONSTRAINT waitlist_entry_email_ck CHECK (
    char_length(email_normalized) BETWEEN 3 AND 254
    AND email_normalized IS NFKC NORMALIZED
    AND email_normalized = lower(email_normalized)),
  CONSTRAINT waitlist_entry_city_ck CHECK (
    city IS NULL OR (char_length(city) BETWEEN 1 AND 60 AND city IS NFC NORMALIZED AND city = btrim(city))),
  CONSTRAINT waitlist_entry_source_ck CHECK (source IN ('web', 'mobile')),
  CONSTRAINT waitlist_entry_status_ck CHECK (status IN ('waiting', 'invited', 'removed')),
  CONSTRAINT waitlist_entry_invited_ck CHECK (status <> 'invited' OR invited_at IS NOT NULL)
);
CREATE INDEX waitlist_entry_status_idx ON identity.waitlist_entry (status, created_at);

-- Bekleme listesine katılma. Adres zaten listedeyse hiçbir şey yazılmaz ve hata dönmez (yanıt aynı kalır).
CREATE FUNCTION identity.join_waitlist(p_email text, p_city text, p_source text, p_marketing boolean, p_notice_version text)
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
REVOKE ALL ON FUNCTION identity.join_waitlist(text, text, text, boolean, text) FROM PUBLIC;

-- İYS: hesap ve bekleme listesi pazarlama izinleri. Adresi olmayan konunun satırı `not_applicable` olur.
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

-- Plan silme bariyeri. SECURITY DEFINER değildir: `current_user` güncellemeyi yapan roldür. Organizatör denetimi
-- aktörün kendi üyelik satırlarıyla (`trips.actor_member_ids`, satır politikası) yapılır.
CREATE FUNCTION trips.trip_delete_guard() RETURNS trigger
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
REVOKE ALL ON FUNCTION trips.trip_delete_guard() FROM PUBLIC;
CREATE TRIGGER trip_delete_guard_trg BEFORE UPDATE OF deleted_at, purge_after ON trips.trip
  FOR EACH ROW EXECUTE FUNCTION trips.trip_delete_guard();

ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened',
  'rsvp_confirmation_requested', 'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated',
  'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed', 'transfer_disputed', 'transfer_cancelled',
  'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted'));

-- Silinen planın kayıtlı üyeleri ve plan adı (yalnız silinmiş planda; misafirin verisi planla gider).
CREATE FUNCTION trips.notice_deleted_audience(p_trip uuid)
RETURNS TABLE (member_id uuid, user_id uuid, trip_title text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id, m.user_id, t.title
    FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id
   WHERE m.trip_id = p_trip AND m.removed_at IS NULL AND m.user_id IS NOT NULL AND t.deleted_at IS NOT NULL
   ORDER BY m.id;
$$;
REVOKE ALL ON FUNCTION trips.notice_deleted_audience(uuid) FROM PUBLIC;

-- migrate:down
DROP FUNCTION trips.notice_deleted_audience(uuid);
DELETE FROM notifications.notification WHERE type = 'trip_deleted';
ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened',
  'rsvp_confirmation_requested', 'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated',
  'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed', 'transfer_disputed', 'transfer_cancelled',
  'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested'));
DROP TRIGGER trip_delete_guard_trg ON trips.trip;
DROP FUNCTION trips.trip_delete_guard();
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
      JOIN identity.app_user u ON u.id = c.subject_id
     WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed') AND c.subject_type = 'user'
     ORDER BY c.created_at, c.id
     LIMIT least(greatest(coalesce(p_limit, 1), 1), 500);
END
$$;
DROP FUNCTION identity.join_waitlist(text, text, text, boolean, text);
DROP TABLE identity.waitlist_entry;
