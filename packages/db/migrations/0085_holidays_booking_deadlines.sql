-- migrate:up
-- Tatil takvimi (RAD-13, G-13) ve karardaki tesisin kapora / ücretsiz iptal tarihleri (G-12).
-- - catalog.holiday: resmî tatiller ve idari izinler. Panelden yönetilir (A-24); kaynak metni zorunlu. Uzun hafta sonu
--   hesabı api'dedir, burada yalnız tatilin kendi günleri durur.
-- - trips.trip_booking: karar başına bir satır; tesisin rezervasyon politikasından (0072) karar anında hesaplanır, sonra
--   organizatörler ya da rezervasyon sorumlusu düzeltir. Platform rezervasyon yapmaz ve para almaz: durum kişinin beyanıdır.
-- Kontroller: AZ-01, AZ-02, BUS-02, BUS-05, LOG-01, INP-01.

-- ---- 1. Tatil takvimi ----
CREATE TABLE catalog.holiday (
  id            uuid        NOT NULL DEFAULT uuidv7(),
  name_tr       text        NOT NULL,
  name_en       text        NOT NULL,
  kind          text        NOT NULL,
  starts_on     date        NOT NULL,
  ends_on       date        NOT NULL,
  -- Tatilden önceki gün saat 13.00'ten sonra tatil mi (2429 sayılı Kanun: bayram arifesi, 28 Ekim)?
  eve_half_day  boolean     NOT NULL DEFAULT false,
  source        text        NOT NULL,
  status        text        NOT NULL DEFAULT 'active',
  version       integer     NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT holiday_pk PRIMARY KEY (id),
  CONSTRAINT holiday_name_ck CHECK (char_length(name_tr) BETWEEN 3 AND 80 AND char_length(name_en) BETWEEN 3 AND 80),
  CONSTRAINT holiday_kind_ck CHECK (kind IN ('national', 'religious', 'administrative')),
  CONSTRAINT holiday_dates_ck CHECK (ends_on >= starts_on AND ends_on - starts_on <= 13),
  CONSTRAINT holiday_source_ck CHECK (char_length(source) BETWEEN 3 AND 300),
  CONSTRAINT holiday_status_ck CHECK (status IN ('active', 'cancelled')),
  CONSTRAINT holiday_version_ck CHECK (version >= 1)
);
CREATE UNIQUE INDEX holiday_active_uq ON catalog.holiday (name_tr, starts_on) WHERE status = 'active';
CREATE INDEX holiday_range_idx ON catalog.holiday (starts_on, ends_on) WHERE status = 'active';

CREATE VIEW catalog.v_holiday WITH (security_barrier = true) AS
SELECT h.id, h.name_tr, h.name_en, h.kind, h.starts_on, h.ends_on, h.eve_half_day FROM catalog.holiday h WHERE h.status = 'active';

-- Değişmeyen günler (2429 sayılı Kanun) 2027 ve 2028 için; dinî bayramlar yalnız 2027 (2028 tarihleri doğrulanamadı,
-- panelden girilir; panel eksik yılı gösterir).
INSERT INTO catalog.holiday (name_tr, name_en, kind, starts_on, ends_on, eve_half_day, source)
SELECT d.name_tr, d.name_en, 'national', make_date(y.y, d.m, d.d), make_date(y.y, d.m, d.d), d.eve,
       '2429 sayılı Kanun: https://www.mevzuat.gov.tr/mevzuatmetin/1.5.2429.htm (erişim 25.12.2026)'
  FROM (VALUES (2027), (2028)) AS y(y)
 CROSS JOIN (VALUES
   ('Yılbaşı', 'New Year’s Day', 1, 1, false),
   ('Ulusal Egemenlik ve Çocuk Bayramı', 'National Sovereignty and Children’s Day', 4, 23, false),
   ('Emek ve Dayanışma Günü', 'Labour and Solidarity Day', 5, 1, false),
   ('Atatürk''ü Anma, Gençlik ve Spor Bayramı', 'Commemoration of Atatürk, Youth and Sports Day', 5, 19, false),
   ('Demokrasi ve Millî Birlik Günü', 'Democracy and National Unity Day', 7, 15, false),
   ('Zafer Bayramı', 'Victory Day', 8, 30, false),
   ('Cumhuriyet Bayramı', 'Republic Day', 10, 29, true)) AS d(name_tr, name_en, m, d, eve);
INSERT INTO catalog.holiday (name_tr, name_en, kind, starts_on, ends_on, eve_half_day, source) VALUES
  ('Ramazan Bayramı', 'Ramadan Feast', 'religious', '2027-03-09', '2027-03-11', true,
   'Diyanet 2027 takvimi, basın haberlerinden (cnnturk.com, milligazete.com.tr, evrensel.net; erişim 25.12.2026)'),
  ('Kurban Bayramı', 'Feast of Sacrifice', 'religious', '2027-05-16', '2027-05-19', true,
   'Diyanet 2027 takvimi, basın haberlerinden (cnnturk.com, milligazete.com.tr, evrensel.net; erişim 25.12.2026)');

CREATE FUNCTION catalog.holiday_state(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('nameTr', h.name_tr, 'nameEn', h.name_en, 'kind', h.kind, 'startsOn', h.starts_on, 'endsOn', h.ends_on,
           'eveHalfDay', h.eve_half_day, 'source', platform.scrub_reason(h.source), 'status', h.status, 'version', h.version)
    FROM catalog.holiday h WHERE h.id = p_id
$$;
REVOKE ALL ON FUNCTION catalog.holiday_state(uuid) FROM PUBLIC;

-- Tek yazma yolu: kimliksiz çağrı ekler, kimlikli çağrı bütün alanları yazar (birleştirme denetleyicide, sürüm burada).
CREATE FUNCTION catalog.admin_save_holiday(p_session_id uuid, p_id uuid, p_name_tr text, p_name_en text, p_kind text, p_starts_on date,
  p_ends_on date, p_eve_half_day boolean, p_source text, p_status text, p_version integer, p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'admin']);
  v_id uuid := p_id;
  v_version integer;
  v_before jsonb;
BEGIN
  IF p_id IS NULL THEN
    INSERT INTO catalog.holiday (name_tr, name_en, kind, starts_on, ends_on, eve_half_day, source)
    VALUES (p_name_tr, p_name_en, p_kind, p_starts_on, p_ends_on, p_eve_half_day, p_source)
    RETURNING id INTO v_id;
  ELSE
    SELECT h.version INTO v_version FROM catalog.holiday h WHERE h.id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'holiday not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_version <> p_version THEN
      RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
    END IF;
    v_before := catalog.holiday_state(p_id);
    UPDATE catalog.holiday h SET name_tr = p_name_tr, name_en = p_name_en, kind = p_kind, starts_on = p_starts_on, ends_on = p_ends_on,
        eve_half_day = p_eve_half_day, source = p_source, status = p_status, updated_at = now(), version = h.version + 1
     WHERE h.id = p_id;
  END IF;
  PERFORM identity.admin_audit(v_actor, CASE WHEN p_id IS NULL THEN 'catalog.holiday.create' ELSE 'catalog.holiday.update' END, 'holiday',
    v_id, 'success', NULL, v_before, catalog.holiday_state(v_id), p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_save_holiday(uuid, uuid, text, text, text, date, date, boolean, text, text, integer, text, inet) FROM PUBLIC;

-- ---- 2. Rezervasyon politikası (yayındaki tesis) ----
CREATE VIEW catalog.v_published_booking_policy WITH (security_barrier = true) AS
SELECT p.id AS place_id, p.deposit_percent, p.deposit_due_days, p.free_cancellation_days
  FROM catalog.place p
 WHERE num_nonnulls(p.deposit_percent, p.deposit_due_days, p.free_cancellation_days) > 0
   AND EXISTS (SELECT 1 FROM catalog.v_published_place v WHERE v.id = p.id);

-- ---- 3. Karardaki rezervasyon ----
CREATE TABLE trips.trip_booking (
  decision_id        uuid        NOT NULL,
  trip_id            uuid        NOT NULL,
  status             text        NOT NULL DEFAULT 'not_started',
  deposit_percent    smallint,
  deposit_due_on     date,
  free_cancel_until  date,
  version            integer     NOT NULL DEFAULT 1,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trip_booking_pk PRIMARY KEY (decision_id),
  CONSTRAINT trip_booking_decision_fk FOREIGN KEY (trip_id, decision_id) REFERENCES trips.trip_decision (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT trip_booking_status_ck CHECK (status IN ('not_started', 'deposit_paid', 'confirmed')),
  CONSTRAINT trip_booking_deposit_ck CHECK (deposit_percent IS NULL OR deposit_percent BETWEEN 0 AND 100),
  CONSTRAINT trip_booking_version_ck CHECK (version >= 1)
);
CREATE INDEX trip_booking_trip_idx ON trips.trip_booking (trip_id);
CREATE INDEX trip_booking_deposit_idx ON trips.trip_booking (deposit_due_on) WHERE status = 'not_started';
CREATE INDEX trip_booking_cancel_idx ON trips.trip_booking (free_cancel_until);

-- Karar yazılınca satır kendiliğinden açılır. Karar girişe az kala verildiyse kapora günü karar gününden önce olamaz.
CREATE FUNCTION trips.trip_booking_open() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO trips.trip_booking (decision_id, trip_id, deposit_percent, deposit_due_on, free_cancel_until)
  SELECT NEW.id, NEW.trip_id, p.deposit_percent,
         CASE WHEN p.deposit_due_days IS NOT NULL AND coalesce(p.deposit_percent, 1) > 0
              THEN greatest(NEW.start_date - p.deposit_due_days, (now() AT TIME ZONE 'Europe/Istanbul')::date) END,
         NEW.start_date - p.free_cancellation_days
    FROM catalog.place p WHERE p.id = NEW.place_id;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION trips.trip_booking_open() FROM PUBLIC;
CREATE TRIGGER trip_booking_open_trg AFTER INSERT ON trips.trip_decision FOR EACH ROW EXECUTE FUNCTION trips.trip_booking_open();

-- Yalnız güncel ve yaklaşan karar; eski kararların tarihleri geriye dönük üretilmez.
INSERT INTO trips.trip_booking (decision_id, trip_id, deposit_percent, deposit_due_on, free_cancel_until)
SELECT d.id, d.trip_id, p.deposit_percent,
       CASE WHEN p.deposit_due_days IS NOT NULL AND coalesce(p.deposit_percent, 1) > 0 THEN d.start_date - p.deposit_due_days END,
       d.start_date - p.free_cancellation_days
  FROM trips.trip_decision d JOIN catalog.place p ON p.id = d.place_id
 WHERE d.superseded_at IS NULL AND d.end_date >= (now() AT TIME ZONE 'Europe/Istanbul')::date;

-- İkinci bariyer (BUS-01, BUS-02): sürüm ve zaman sunucudan; tarihler karar aralığını aşamaz, kimlik değişmez.
CREATE FUNCTION trips.trip_booking_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_start date;
BEGIN
  IF (NEW.decision_id, NEW.trip_id) IS DISTINCT FROM (OLD.decision_id, OLD.trip_id) THEN
    RAISE EXCEPTION 'booking identity is immutable' USING ERRCODE = '23514', CONSTRAINT = 'trip_booking_immutable_ck';
  END IF;
  SELECT d.start_date INTO v_start FROM trips.trip_decision d WHERE d.id = NEW.decision_id;
  IF greatest(NEW.deposit_due_on, NEW.free_cancel_until) > v_start THEN
    RAISE EXCEPTION 'booking date after check-in' USING ERRCODE = '23514', CONSTRAINT = 'trip_booking_dates_ck';
  END IF;
  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.trip_booking_guard() FROM PUBLIC;
CREATE TRIGGER trip_booking_guard_trg BEFORE UPDATE ON trips.trip_booking FOR EACH ROW EXECUTE FUNCTION trips.trip_booking_guard();

ALTER TABLE trips.trip_booking ENABLE ROW LEVEL SECURITY;
CREATE POLICY trip_booking_read ON trips.trip_booking FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
-- Yazma: organizatörler ya da planın rezervasyon sorumlusu.
CREATE POLICY trip_booking_update ON trips.trip_booking FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM trips.trip t WHERE t.id = trip_booking.trip_id
                      AND t.booking_owner_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));

-- ---- 4. Hatırlatma ----
ALTER TABLE trips.scheduled_notice DROP CONSTRAINT scheduled_notice_kind_ck;
ALTER TABLE trips.scheduled_notice ADD CONSTRAINT scheduled_notice_kind_ck
  CHECK (kind IN ('poll_closing', 'weather', 'dates_passed', 'booking'));

-- Son güne 0–2 gün kalan kapora (rezervasyon henüz başlamadıysa) ve ücretsiz iptal tarihleri; tarih başına bir kez. Tarih
-- düzeltilirse yeni tarih için yeniden.
CREATE FUNCTION trips.due_booking_reminders(p_batch integer)
RETURNS TABLE (trip_id uuid, decision_id uuid, kind text, due_on date)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH today AS (SELECT (now() AT TIME ZONE 'Europe/Istanbul')::date AS d), due AS (
    SELECT b.trip_id, b.decision_id, x.kind, x.due_on, x.kind || ':' || b.decision_id::text || ':' || x.due_on::text AS ref
      FROM trips.trip_booking b
      JOIN trips.trip_decision d ON d.id = b.decision_id AND d.superseded_at IS NULL
      JOIN trips.trip t ON t.id = b.trip_id AND t.status = 'decided' AND t.deleted_at IS NULL
     CROSS JOIN today
     CROSS JOIN LATERAL (VALUES ('deposit', b.deposit_due_on), ('cancellation', b.free_cancel_until)) AS x(kind, due_on)
     WHERE x.due_on BETWEEN today.d AND today.d + 2 AND (x.kind <> 'deposit' OR b.status = 'not_started')
       AND NOT EXISTS (SELECT 1 FROM trips.scheduled_notice s WHERE s.trip_id = b.trip_id AND s.kind = 'booking'
                        AND s.ref = x.kind || ':' || b.decision_id::text || ':' || x.due_on::text)
     ORDER BY x.due_on, b.decision_id, x.kind
     LIMIT least(greatest(p_batch, 1), 1000)
  ), marked AS (
    INSERT INTO trips.scheduled_notice (trip_id, kind, ref) SELECT due.trip_id, 'booking', due.ref FROM due
    ON CONFLICT DO NOTHING RETURNING scheduled_notice.ref
  )
  SELECT due.trip_id, due.decision_id, due.kind, due.due_on FROM due JOIN marked ON marked.ref = due.ref;
$$;
REVOKE ALL ON FUNCTION trips.due_booking_reminders(integer) FROM PUBLIC;

-- Alıcılar gönderim anında: etkin rezervasyon sorumlusu, yoksa organizatörler. Karar açıldıysa, tarih değiştiyse, geçtiyse ya
-- da kapora bu arada ödendiyse boş döner (BUS-05).
CREATE FUNCTION trips.notice_booking(p_decision uuid, p_kind text, p_due_on date)
RETURNS TABLE (member_id uuid, user_id uuid, trip_title text, trip_id uuid, place_name text, deposit_percent smallint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id, m.user_id, t.title, t.id, d.plan_snapshot ->> 'placeName', b.deposit_percent
    FROM trips.trip_booking b
    JOIN trips.trip_decision d ON d.id = b.decision_id AND d.superseded_at IS NULL
    JOIN trips.trip t ON t.id = b.trip_id AND t.status = 'decided' AND t.deleted_at IS NULL
    JOIN trips.trip_member m ON m.trip_id = t.id AND m.removed_at IS NULL
   WHERE b.decision_id = p_decision AND p_due_on >= (now() AT TIME ZONE 'Europe/Istanbul')::date
     AND CASE p_kind WHEN 'deposit' THEN b.status = 'not_started' AND b.deposit_due_on = p_due_on
                     WHEN 'cancellation' THEN b.free_cancel_until = p_due_on ELSE false END
     AND CASE WHEN EXISTS (SELECT 1 FROM trips.trip_member o WHERE o.id = t.booking_owner_member_id AND o.removed_at IS NULL)
              THEN m.id = t.booking_owner_member_id ELSE m.role IN ('organizer', 'co_organizer') END
   ORDER BY m.id;
$$;
REVOKE ALL ON FUNCTION trips.notice_booking(uuid, text, date) FROM PUBLIC;

ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened',
  'rsvp_confirmation_requested', 'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated',
  'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed', 'transfer_disputed', 'transfer_cancelled',
  'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted', 'report_reviewed',
  'booking_deadline'));

-- ---- 5. Destek görünümü: plandaki rezervasyon durumu ve tarihleri (tesis adı ve tutar yok) ----
CREATE OR REPLACE FUNCTION trips.admin_support_trip(p_session_id uuid, p_trip uuid, p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['support', 'admin']);
  v_out jsonb;
BEGIN
  SELECT jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status, 'createdAt', t.created_at, 'version', t.version,
      'expenseCount', (SELECT count(*) FROM ledger.expense e WHERE e.trip_id = t.id AND e.deleted_at IS NULL),
      'settlementLinkCount', (SELECT count(*) FROM ledger.settlement_link l WHERE l.trip_id = t.id AND l.revoked_at IS NULL AND l.expires_at > now()),
      'booking', (SELECT jsonb_build_object('status', b.status, 'depositDueOn', b.deposit_due_on, 'freeCancelUntil', b.free_cancel_until)
          FROM trips.trip_booking b WHERE b.decision_id = t.current_decision_id),
      'members', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'displayNameMasked', platform.mask_name(m.display_name), 'role', m.role,
          'isGuest', m.role = 'guest', 'rsvp', m.rsvp, 'joinedAt', m.joined_at) ORDER BY m.joined_at, m.id), '[]')
          FROM trips.trip_member m WHERE m.trip_id = t.id AND m.removed_at IS NULL))
    INTO v_out FROM trips.trip t WHERE t.id = p_trip AND t.deleted_at IS NULL;
  IF v_out IS NULL THEN
    RAISE EXCEPTION 'trip not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM identity.admin_audit(v_actor, 'trips.trip.support_view', 'trip', p_trip, 'success', NULL, NULL, NULL, p_request_id, p_peer_ip);
  RETURN v_out;
END
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION trips.admin_support_trip(p_session_id uuid, p_trip uuid, p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['support', 'admin']);
  v_out jsonb;
BEGIN
  SELECT jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status, 'createdAt', t.created_at, 'version', t.version,
      'expenseCount', (SELECT count(*) FROM ledger.expense e WHERE e.trip_id = t.id AND e.deleted_at IS NULL),
      'settlementLinkCount', (SELECT count(*) FROM ledger.settlement_link l WHERE l.trip_id = t.id AND l.revoked_at IS NULL AND l.expires_at > now()),
      'members', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'displayNameMasked', platform.mask_name(m.display_name), 'role', m.role,
          'isGuest', m.role = 'guest', 'rsvp', m.rsvp, 'joinedAt', m.joined_at) ORDER BY m.joined_at, m.id), '[]')
          FROM trips.trip_member m WHERE m.trip_id = t.id AND m.removed_at IS NULL))
    INTO v_out FROM trips.trip t WHERE t.id = p_trip AND t.deleted_at IS NULL;
  IF v_out IS NULL THEN
    RAISE EXCEPTION 'trip not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM identity.admin_audit(v_actor, 'trips.trip.support_view', 'trip', p_trip, 'success', NULL, NULL, NULL, p_request_id, p_peer_ip);
  RETURN v_out;
END
$$;
DELETE FROM notifications.notification WHERE type = 'booking_deadline';
ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened',
  'rsvp_confirmation_requested', 'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated',
  'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed', 'transfer_disputed', 'transfer_cancelled',
  'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted', 'report_reviewed'));
DELETE FROM platform.outbox WHERE event_type = 'trip.booking_deadline';
DROP FUNCTION trips.notice_booking(uuid, text, date);
DROP FUNCTION trips.due_booking_reminders(integer);
DELETE FROM trips.scheduled_notice WHERE kind = 'booking';
ALTER TABLE trips.scheduled_notice DROP CONSTRAINT scheduled_notice_kind_ck;
ALTER TABLE trips.scheduled_notice ADD CONSTRAINT scheduled_notice_kind_ck CHECK (kind IN ('poll_closing', 'weather', 'dates_passed'));
DROP TRIGGER trip_booking_open_trg ON trips.trip_decision;
DROP FUNCTION trips.trip_booking_open();
DROP TABLE trips.trip_booking;
DROP FUNCTION trips.trip_booking_guard();
DROP VIEW catalog.v_published_booking_policy;
DROP FUNCTION catalog.admin_save_holiday(uuid, uuid, text, text, text, date, date, boolean, text, text, integer, text, inet);
DROP FUNCTION catalog.holiday_state(uuid);
DROP VIEW catalog.v_holiday;
DROP TABLE catalog.holiday;
