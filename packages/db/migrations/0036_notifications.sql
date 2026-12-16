-- migrate:up
-- Uygulama içi bildirim (NOT-01; PRD §11 bildirim olayları; 41 §3.x `notifications.notification`, §12; 40 §12.2
-- `notify-fanout`; AZ-01, AZ-02, BUS-05, LOG-02).
-- - notifications.notification: alıcı kayıtlı kullanıcı (`recipient_user_id`) ya da misafir üye (`recipient_member_id`).
--   Başlık ve kısa metin dağıtım anında yazılır; e-posta, IBAN ve koordinat yok. Aynı olaydan aynı alıcıya ikinci
--   bildirim çıkmaz (`dedupe_key`). 90 gün sonra süresi dolar.
-- - api yalnız kendi bildirimini okur ve yalnız `read_at`'i bir kez yazar (sunucu saatiyle). worker yalnız ekler.
-- - Alıcılar işin çalıştığı anda dar fonksiyonlarla hesaplanır (40 §12.2): çıkarılan üye atlanır, işlemi yapan kendine
--   bildirim almaz. worker plan ve defter tablolarına doğrudan erişmez.

CREATE TABLE notifications.notification (
  id                   uuid        NOT NULL DEFAULT uuidv7(),
  recipient_user_id    uuid,
  recipient_member_id  uuid,
  type                 text        NOT NULL,
  trip_id              uuid,
  subject_id           uuid,
  title                text        NOT NULL,
  body                 text        NOT NULL,
  dedupe_key           text        NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  read_at              timestamptz,
  expires_at           timestamptz NOT NULL DEFAULT now() + interval '90 days',
  CONSTRAINT notification_pk PRIMARY KEY (id),
  CONSTRAINT notification_dedupe_uq UNIQUE (dedupe_key),
  CONSTRAINT notification_recipient_ck CHECK (num_nonnulls(recipient_user_id, recipient_member_id) = 1),
  CONSTRAINT notification_type_ck CHECK (type IN (
    'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened',
    'rsvp_confirmation_requested', 'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated',
    'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed', 'transfer_disputed', 'transfer_cancelled',
    'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested')),
  CONSTRAINT notification_title_ck CHECK (char_length(title) BETWEEN 1 AND 120 AND title !~ '[\r\n]'),
  CONSTRAINT notification_body_ck CHECK (char_length(body) BETWEEN 1 AND 300 AND body !~ '[\r\n]'),
  CONSTRAINT notification_dedupe_ck CHECK (char_length(dedupe_key) BETWEEN 1 AND 200),
  CONSTRAINT notification_read_ck CHECK (read_at IS NULL OR read_at >= created_at),
  CONSTRAINT notification_expiry_ck CHECK (expires_at > created_at)
);
CREATE INDEX notification_user_idx ON notifications.notification (recipient_user_id, created_at DESC, id DESC)
  WHERE recipient_user_id IS NOT NULL;
CREATE INDEX notification_member_idx ON notifications.notification (recipient_member_id, created_at DESC, id DESC)
  WHERE recipient_member_id IS NOT NULL;
CREATE INDEX notification_expiry_idx ON notifications.notification (expires_at);

-- Yalnız okundu işareti değişir: bir kez, geri alınmaz, sunucu saatiyle.
CREATE FUNCTION notifications.notification_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.read_at IS NOT NULL THEN
      RAISE EXCEPTION 'new notification is unread' USING ERRCODE = '23514', CONSTRAINT = 'notification_insert_ck';
    END IF;
    NEW.created_at := now();
    NEW.expires_at := NEW.created_at + interval '90 days';
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'read_at') IS DISTINCT FROM (to_jsonb(OLD) - 'read_at') OR OLD.read_at IS NOT NULL OR NEW.read_at IS NULL THEN
    RAISE EXCEPTION 'only the read mark changes, once' USING ERRCODE = '23514', CONSTRAINT = 'notification_immutable_ck';
  END IF;
  NEW.read_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION notifications.notification_guard() FROM PUBLIC;
CREATE TRIGGER notification_guard BEFORE INSERT OR UPDATE ON notifications.notification
  FOR EACH ROW EXECUTE FUNCTION notifications.notification_guard();

ALTER TABLE notifications.notification ENABLE ROW LEVEL SECURITY;
-- Kayıtlı kullanıcı kendi bildirimlerini, misafir yalnız kendi üyeliğinin bildirimlerini görür.
CREATE POLICY notification_read ON notifications.notification FOR SELECT TO app_api
  USING ((current_setting('app.actor_kind', true) = 'user'
          AND recipient_user_id = nullif(current_setting('app.user_id', true), '')::uuid)
         OR (current_setting('app.actor_kind', true) = 'guest'
             AND recipient_member_id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
CREATE POLICY notification_mark ON notifications.notification FOR UPDATE TO app_api
  USING ((current_setting('app.actor_kind', true) = 'user'
          AND recipient_user_id = nullif(current_setting('app.user_id', true), '')::uuid)
         OR (current_setting('app.actor_kind', true) = 'guest'
             AND recipient_member_id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
-- worker RLS'e tabi bir role olarak ekler: politikası tüm eklemelere açıktır (alıcıyı uygulama hesaplar).
CREATE POLICY notification_insert ON notifications.notification FOR INSERT TO app_worker WITH CHECK (true);

-- Alıcı fonksiyonları (worker; plan tablolarına doğrudan yetki yok). Yalnız etkin üyeler.
CREATE FUNCTION trips.notice_audience(p_trip uuid, p_scope text)
RETURNS TABLE (member_id uuid, user_id uuid, trip_title text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_scope NOT IN ('all', 'managers') THEN
    RAISE EXCEPTION 'unknown audience scope' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT m.id, m.user_id, t.title
      FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id
     WHERE m.trip_id = p_trip AND m.removed_at IS NULL AND t.deleted_at IS NULL
       AND (p_scope = 'all' OR m.role IN ('organizer', 'co_organizer'))
     ORDER BY m.id;
END
$$;
REVOKE ALL ON FUNCTION trips.notice_audience(uuid, text) FROM PUBLIC;

-- Katılan üyenin görünen adı (yalnız hâlâ etkinse).
CREATE FUNCTION trips.notice_member(p_member uuid)
RETURNS TABLE (trip_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.trip_id, m.display_name FROM trips.trip_member m WHERE m.id = p_member AND m.removed_at IS NULL;
$$;
REVOKE ALL ON FUNCTION trips.notice_member(uuid) FROM PUBLIC;

CREATE FUNCTION trips.notice_poll(p_poll uuid)
RETURNS TABLE (trip_id uuid, poll_type text, created_by_member_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p.trip_id, p.type, p.created_by_member_id FROM trips.poll p WHERE p.id = p_poll;
$$;
REVOKE ALL ON FUNCTION trips.notice_poll(uuid) FROM PUBLIC;

-- Karar bildirimi: planın etkin üyeleri; seçilen tarihe "Olabilir" ya da "Uygun değil" demiş ve karardan sonra RSVP
-- göndermemiş üyeye teyit isteği (GRP-04 AC3); tarih, tesis adı, kilitleyen ve yeniden açan.
CREATE FUNCTION trips.notice_decision(p_decision uuid)
RETURNS TABLE (member_id uuid, user_id uuid, trip_id uuid, trip_title text, confirm boolean, start_date date,
               end_date date, place_name text, decided_by_member_id uuid, superseded_by_member_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id, m.user_id, t.id, t.title,
         EXISTS (SELECT 1 FROM trips.vote v
                  WHERE v.option_id = d.date_option_id AND v.member_id = m.id AND v.date_value IN ('maybe', 'no'))
           AND (m.rsvp_updated_at IS NULL OR m.rsvp_updated_at < d.created_at),
         d.start_date, d.end_date, d.plan_snapshot ->> 'placeName', d.decided_by_member_id, d.superseded_by_member_id
    FROM trips.trip_decision d
    JOIN trips.trip t ON t.id = d.trip_id
    JOIN trips.trip_member m ON m.trip_id = d.trip_id AND m.removed_at IS NULL
   WHERE d.id = p_decision AND t.deleted_at IS NULL
   ORDER BY m.id;
$$;
REVOKE ALL ON FUNCTION trips.notice_decision(uuid) FROM PUBLIC;

-- Harcama bildirimi: bölüşüme dahil etkin üyeler, işlemi yapan hariç.
CREATE FUNCTION ledger.notice_expense(p_expense uuid, p_kind text)
RETURNS TABLE (member_id uuid, user_id uuid, trip_id uuid, trip_title text, description text, amount_kurus bigint,
               actor_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_kind NOT IN ('added', 'updated', 'deleted') THEN
    RAISE EXCEPTION 'unknown expense notice' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    WITH e AS (
      SELECT x.*, CASE p_kind WHEN 'added' THEN x.created_by_member_id WHEN 'updated' THEN x.updated_by_member_id
                              ELSE x.deleted_by_member_id END AS actor_id
        FROM ledger.expense x WHERE x.id = p_expense)
    SELECT m.id, m.user_id, e.trip_id, t.title, e.description, e.amount_kurus,
           CASE WHEN a.removed_at IS NULL THEN a.display_name ELSE 'Ayrılan üye' END
      FROM e
      JOIN trips.trip t ON t.id = e.trip_id AND t.deleted_at IS NULL
      JOIN ledger.expense_share s ON s.expense_id = e.id
      JOIN trips.trip_member m ON m.id = s.member_id AND m.removed_at IS NULL
      LEFT JOIN trips.trip_member a ON a.id = e.actor_id
     WHERE m.id IS DISTINCT FROM e.actor_id
     ORDER BY m.id;
END
$$;
REVOKE ALL ON FUNCTION ledger.notice_expense(uuid, text) FROM PUBLIC;

-- Transfer bildirimi: "Gönderdim" ve geri alma alacaklıya, "Aldım" ve "Almadım" borçluya. Birleştirme iptali sessiz.
CREATE FUNCTION ledger.notice_transfer(p_transfer uuid, p_kind text)
RETURNS TABLE (member_id uuid, user_id uuid, trip_id uuid, trip_title text, amount_kurus bigint, actor_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_kind NOT IN ('marked_sent', 'confirmed', 'disputed', 'cancelled') THEN
    RAISE EXCEPTION 'unknown transfer notice' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT m.id, m.user_id, x.trip_id, t.title, x.amount_kurus,
           CASE WHEN a.removed_at IS NULL THEN a.display_name ELSE 'Ayrılan üye' END
      FROM ledger.transfer x
      JOIN trips.trip t ON t.id = x.trip_id AND t.deleted_at IS NULL
      JOIN trips.trip_member m
        ON m.id = CASE WHEN p_kind IN ('confirmed', 'disputed') THEN x.from_member_id ELSE x.to_member_id END
       AND m.removed_at IS NULL
      JOIN trips.trip_member a
        ON a.id = CASE WHEN p_kind IN ('confirmed', 'disputed') THEN x.to_member_id ELSE x.from_member_id END
     WHERE x.id = p_transfer
       AND (p_kind <> 'cancelled' OR x.cancel_reason = 'debtor_withdrew');
END
$$;
REVOKE ALL ON FUNCTION ledger.notice_transfer(uuid, text) FROM PUBLIC;

-- migrate:down
DROP FUNCTION ledger.notice_transfer(uuid, text);
DROP FUNCTION ledger.notice_expense(uuid, text);
DROP FUNCTION trips.notice_decision(uuid);
DROP FUNCTION trips.notice_poll(uuid);
DROP FUNCTION trips.notice_member(uuid);
DROP FUNCTION trips.notice_audience(uuid, text);
DROP TABLE notifications.notification;
DROP FUNCTION notifications.notification_guard();
