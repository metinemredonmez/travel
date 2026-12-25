-- migrate:up
-- Doğa uyarıları (WX-02, G-15) ve hava bozulunca B planı oylaması (GRP-15, G-14).
-- - catalog.nature_alert: orman yasağı, yangın riski, korunan alan ve yol uyarıları panelden kaynağıyla elle girilir (A-25);
--   depremler EMSC'den otomatik gelir (CC BY 4.0). Yangın riski için otomatik kaynak yok: EFFIS nokta sorgusu değer
--   döndürmüyor (25.12.2026 denendi), uydurulmaz.
-- - Her uyarının son günü zorunludur: süresi geçen uyarı kendiliğinden kalkar, uzatmak için yeniden bakılır.
-- - trips.poll.backup_decision_id: oylama, yeniden açılan bir kararın B planı oylaması mı ve neden.
-- Kontroller: AZ-01, AZ-02, BUS-01, BUS-02, BUS-05, EXT-01, INP-01, LOG-01.

-- ---- 1. Doğa uyarıları ----
CREATE TABLE catalog.nature_alert (
  id            uuid        NOT NULL DEFAULT uuidv7(),
  kind          text        NOT NULL,
  severity      text        NOT NULL,
  title         text        NOT NULL,
  detail        text,
  starts_on     date        NOT NULL,
  ends_on       date        NOT NULL,
  source        text        NOT NULL,
  source_url    text,
  origin        text        NOT NULL DEFAULT 'manual',
  -- Yalnız otomatik kayıt (deprem): sağlayıcının kimliği, merkez, etki yarıçapı ve büyüklük.
  external_id   text,
  event_point   ext.geography(Point, 4326),
  radius_km     smallint,
  magnitude     numeric(3, 1),
  occurred_at   timestamptz,
  status        text        NOT NULL DEFAULT 'active',
  version       integer     NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nature_alert_pk PRIMARY KEY (id),
  CONSTRAINT nature_alert_kind_ck CHECK (kind IN ('forest_ban', 'fire_risk', 'protected_area', 'road_closed', 'earthquake')),
  CONSTRAINT nature_alert_severity_ck CHECK (severity IN ('info', 'warning', 'critical')),
  CONSTRAINT nature_alert_title_ck CHECK (char_length(title) BETWEEN 3 AND 120),
  CONSTRAINT nature_alert_detail_ck CHECK (char_length(detail) BETWEEN 3 AND 600),
  CONSTRAINT nature_alert_dates_ck CHECK (ends_on >= starts_on AND ends_on - starts_on <= 183),
  CONSTRAINT nature_alert_source_ck CHECK (char_length(source) BETWEEN 3 AND 200),
  CONSTRAINT nature_alert_source_url_ck CHECK (source_url ~ '^https://[^[:space:]]+$' AND char_length(source_url) <= 500),
  CONSTRAINT nature_alert_origin_ck CHECK (origin IN ('manual', 'emsc')),
  CONSTRAINT nature_alert_event_ck CHECK (
    CASE origin WHEN 'emsc' THEN kind = 'earthquake' AND num_nulls(external_id, event_point, radius_km, magnitude, occurred_at) = 0
                ELSE kind <> 'earthquake' AND num_nonnulls(external_id, event_point, radius_km, magnitude, occurred_at) = 0 END),
  CONSTRAINT nature_alert_external_ck CHECK (external_id ~ '^[A-Za-z0-9_.-]{1,64}$'),
  CONSTRAINT nature_alert_radius_ck CHECK (radius_km BETWEEN 5 AND 500),
  CONSTRAINT nature_alert_magnitude_ck CHECK (magnitude BETWEEN 0 AND 10),
  CONSTRAINT nature_alert_status_ck CHECK (status IN ('active', 'cancelled')),
  CONSTRAINT nature_alert_version_ck CHECK (version >= 1)
);
CREATE UNIQUE INDEX nature_alert_external_uq ON catalog.nature_alert (origin, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX nature_alert_active_idx ON catalog.nature_alert (ends_on, starts_on) WHERE status = 'active';

-- Elle girilen uyarının ilçeleri.
CREATE TABLE catalog.nature_alert_district (
  alert_id     uuid NOT NULL,
  district_id  uuid NOT NULL,
  CONSTRAINT nature_alert_district_pk PRIMARY KEY (alert_id, district_id),
  CONSTRAINT nature_alert_district_alert_fk FOREIGN KEY (alert_id) REFERENCES catalog.nature_alert (id) ON DELETE CASCADE,
  CONSTRAINT nature_alert_district_district_fk FOREIGN KEY (district_id) REFERENCES geo.district (id)
);
CREATE INDEX nature_alert_district_district_idx ON catalog.nature_alert_district (district_id);

-- Yayındaki tesisi ilgilendiren, süresi geçmemiş uyarılar: elle girilende ilçe, depremde merkeze uzaklık.
CREATE VIEW catalog.v_place_nature_alert WITH (security_barrier = true) AS
SELECT a.id, p.id AS place_id, a.kind, a.severity, a.title, a.detail, a.starts_on, a.ends_on, a.source, a.source_url,
       a.magnitude, a.occurred_at
  FROM catalog.v_published_place p
  JOIN catalog.v_published_place_district d ON d.place_id = p.id
  JOIN catalog.nature_alert a
    ON a.status = 'active' AND a.ends_on >= (now() AT TIME ZONE 'Europe/Istanbul')::date
   AND CASE a.origin
         WHEN 'manual' THEN EXISTS (SELECT 1 FROM catalog.nature_alert_district x WHERE x.alert_id = a.id AND x.district_id = d.district_id)
         ELSE ext.ST_DWithin(ext.ST_SetSRID(ext.ST_MakePoint(p.lon, p.lat), 4326)::ext.geography, a.event_point, a.radius_km * 1000.0)
       END;

-- Panelde "kaç tesisi ilgilendiriyor": uzaklık hesabı PostGIS şemasını ister; panel rolüne o erişim verilmez, yalnız sayı döner (AZ-05).
CREATE FUNCTION catalog.nature_alert_place_count(p_id uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT count(*)::integer FROM catalog.v_place_nature_alert v WHERE v.id = p_id
$$;
REVOKE ALL ON FUNCTION catalog.nature_alert_place_count(uuid) FROM PUBLIC;

CREATE FUNCTION catalog.nature_alert_state(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('kind', a.kind, 'severity', a.severity, 'title', platform.scrub_reason(a.title), 'startsOn', a.starts_on,
           'endsOn', a.ends_on, 'source', platform.scrub_reason(a.source), 'origin', a.origin, 'status', a.status, 'version', a.version,
           'districtCount', (SELECT count(*) FROM catalog.nature_alert_district d WHERE d.alert_id = a.id))
    FROM catalog.nature_alert a WHERE a.id = p_id
$$;
REVOKE ALL ON FUNCTION catalog.nature_alert_state(uuid) FROM PUBLIC;

-- Tek yazma yolu (panel). Otomatik kaydın yalnız durumu değişir: içeriği kaynağındadır.
CREATE FUNCTION catalog.admin_save_nature_alert(p_session_id uuid, p_id uuid, p_kind text, p_severity text, p_title text, p_detail text,
  p_starts_on date, p_ends_on date, p_source text, p_source_url text, p_districts uuid[], p_status text, p_version integer,
  p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'admin']);
  v_id uuid := p_id;
  v_row catalog.nature_alert;
  v_before jsonb;
BEGIN
  IF p_id IS NOT NULL THEN
    SELECT * INTO v_row FROM catalog.nature_alert a WHERE a.id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'nature alert not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_row.version <> p_version THEN
      RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
    END IF;
    v_before := catalog.nature_alert_state(p_id);
  END IF;
  IF v_row.origin = 'emsc' THEN
    UPDATE catalog.nature_alert a SET status = p_status, updated_at = now(), version = a.version + 1 WHERE a.id = p_id;
  ELSE
    IF p_kind = 'earthquake' THEN
      RAISE EXCEPTION 'precondition:automatic_only' USING ERRCODE = '22023';
    END IF;
    IF cardinality(p_districts) IS NULL OR cardinality(p_districts) NOT BETWEEN 1 AND 60 THEN
      RAISE EXCEPTION 'precondition:districts' USING ERRCODE = '22023';
    END IF;
    IF p_id IS NULL THEN
      INSERT INTO catalog.nature_alert (kind, severity, title, detail, starts_on, ends_on, source, source_url)
      VALUES (p_kind, p_severity, p_title, p_detail, p_starts_on, p_ends_on, p_source, p_source_url) RETURNING id INTO v_id;
    ELSE
      UPDATE catalog.nature_alert a SET kind = p_kind, severity = p_severity, title = p_title, detail = p_detail, starts_on = p_starts_on,
          ends_on = p_ends_on, source = p_source, source_url = p_source_url, status = p_status, updated_at = now(), version = a.version + 1
       WHERE a.id = p_id;
      DELETE FROM catalog.nature_alert_district d WHERE d.alert_id = p_id AND d.district_id <> ALL (p_districts);
    END IF;
    INSERT INTO catalog.nature_alert_district (alert_id, district_id) SELECT v_id, x FROM unnest(p_districts) AS x ON CONFLICT DO NOTHING;
  END IF;
  PERFORM identity.admin_audit(v_actor, CASE WHEN p_id IS NULL THEN 'catalog.nature_alert.create' ELSE 'catalog.nature_alert.update' END,
    'nature_alert', v_id, 'success', NULL, v_before, catalog.nature_alert_state(v_id), p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_save_nature_alert(uuid, uuid, text, text, text, text, date, date, text, text, uuid[], text, integer, text, inet) FROM PUBLIC;

-- Deprem kaydı (worker). Aynı deprem tekrar gelirse yalnız sağlayıcının düzelttiği değerler yazılır; panelden iptal edilen kayıt
-- yeniden açılmaz. Dönen değer eklenen ya da değişen satır sayısıdır.
CREATE FUNCTION catalog.record_earthquakes(p_events jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_count integer;
BEGIN
  IF jsonb_typeof(p_events) <> 'array' OR jsonb_array_length(p_events) > 200 THEN
    RAISE EXCEPTION 'invalid earthquakes' USING ERRCODE = '22023';
  END IF;
  INSERT INTO catalog.nature_alert AS a (kind, severity, title, starts_on, ends_on, source, source_url, origin, external_id, event_point,
      radius_km, magnitude, occurred_at)
  SELECT 'earthquake', e.severity, e.title, e.day, e.day + e."days", 'EMSC-CSEM SeismicPortal (CC BY 4.0)', 'https://www.seismicportal.eu',
         'emsc', e.id, ext.ST_SetSRID(ext.ST_MakePoint(e.lon, e.lat), 4326)::ext.geography, e."radiusKm", e.magnitude, e.at
    FROM (SELECT r.*, (r.at AT TIME ZONE 'Europe/Istanbul')::date AS day
            FROM jsonb_to_recordset(p_events) AS r(id text, title text, severity text, lat float8, lon float8, magnitude numeric,
                                                   "radiusKm" smallint, "days" integer, at timestamptz)) AS e
  ON CONFLICT (origin, external_id) WHERE external_id IS NOT NULL DO UPDATE
     SET severity = excluded.severity, title = excluded.title, ends_on = excluded.ends_on, event_point = excluded.event_point,
         radius_km = excluded.radius_km, magnitude = excluded.magnitude, occurred_at = excluded.occurred_at, updated_at = now(),
         version = a.version + 1
   WHERE (a.severity, a.title, a.radius_km, a.magnitude, a.occurred_at)
         IS DISTINCT FROM (excluded.severity, excluded.title, excluded.radius_km, excluded.magnitude, excluded.occurred_at);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$$;
REVOKE ALL ON FUNCTION catalog.record_earthquakes(jsonb) FROM PUBLIC;

-- ---- 2. Kilitli planda doğa uyarısı ----
ALTER TABLE trips.scheduled_notice DROP CONSTRAINT scheduled_notice_kind_ck;
ALTER TABLE trips.scheduled_notice ADD CONSTRAINT scheduled_notice_kind_ck
  CHECK (kind IN ('poll_closing', 'weather', 'dates_passed', 'booking', 'nature'));

-- Girişine en çok 7 gün kalan ya da süren kilitli planlar; karar günleriyle çakışan, bilgi düzeyinin üstündeki uyarı. Karar ve
-- uyarı başına bir kez.
CREATE FUNCTION trips.due_nature_alerts(p_batch integer)
RETURNS TABLE (trip_id uuid, decision_id uuid, alert_id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH today AS (SELECT (now() AT TIME ZONE 'Europe/Istanbul')::date AS d), due AS (
    SELECT t.id AS trip_id, d.id AS decision_id, a.id AS alert_id, d.id::text || ':' || a.id::text AS ref
      FROM trips.trip t
      JOIN trips.trip_decision d ON d.id = t.current_decision_id
     CROSS JOIN today
      JOIN catalog.v_place_nature_alert a ON a.place_id = d.place_id
     WHERE t.status = 'decided' AND t.deleted_at IS NULL
       AND d.start_date <= today.d + 7 AND d.end_date >= today.d
       AND a.severity <> 'info' AND a.starts_on <= d.end_date AND a.ends_on >= d.start_date
       AND NOT EXISTS (SELECT 1 FROM trips.scheduled_notice s WHERE s.trip_id = t.id AND s.kind = 'nature'
                        AND s.ref = d.id::text || ':' || a.id::text)
     ORDER BY d.start_date, d.id, a.id
     LIMIT least(greatest(p_batch, 1), 1000)
  ), marked AS (
    INSERT INTO trips.scheduled_notice (trip_id, kind, ref) SELECT due.trip_id, 'nature', due.ref FROM due
    ON CONFLICT DO NOTHING RETURNING scheduled_notice.ref
  )
  SELECT due.trip_id, due.decision_id, due.alert_id FROM due JOIN marked ON marked.ref = due.ref;
$$;
REVOKE ALL ON FUNCTION trips.due_nature_alerts(integer) FROM PUBLIC;

-- Alıcılar gönderim anında: bütün üyeler. Karar açıldıysa, uyarı iptal edildiyse ya da süresi geçtiyse boş döner (BUS-05).
CREATE FUNCTION trips.notice_nature(p_decision uuid, p_alert uuid)
RETURNS TABLE (member_id uuid, user_id uuid, trip_title text, trip_id uuid, place_name text, title text, source text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id, m.user_id, t.title, t.id, d.plan_snapshot ->> 'placeName', a.title, a.source
    FROM trips.trip_decision d
    JOIN trips.trip t ON t.id = d.trip_id AND t.current_decision_id = d.id AND t.status = 'decided' AND t.deleted_at IS NULL
    JOIN catalog.v_place_nature_alert a ON a.place_id = d.place_id AND a.id = p_alert
    JOIN trips.trip_member m ON m.trip_id = t.id AND m.removed_at IS NULL
   WHERE d.id = p_decision AND d.end_date >= (now() AT TIME ZONE 'Europe/Istanbul')::date
   ORDER BY m.id;
$$;
REVOKE ALL ON FUNCTION trips.notice_nature(uuid, uuid) FROM PUBLIC;

ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened',
  'rsvp_confirmation_requested', 'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated',
  'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed', 'transfer_disputed', 'transfer_cancelled',
  'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted', 'report_reviewed',
  'booking_deadline', 'nature_alert'));

-- ---- 3. B planı oylaması ----
ALTER TABLE trips.poll ADD COLUMN backup_decision_id uuid, ADD COLUMN backup_reason text;
ALTER TABLE trips.poll
  ADD CONSTRAINT poll_backup_fk FOREIGN KEY (trip_id, backup_decision_id) REFERENCES trips.trip_decision (trip_id, id),
  ADD CONSTRAINT poll_backup_ck CHECK (
    (backup_decision_id IS NULL AND backup_reason IS NULL)
    OR (type = 'plan' AND backup_decision_id IS NOT NULL AND backup_reason IS NOT NULL AND backup_reason IN ('weather', 'nature', 'place_unlisted', 'other')));

-- Aynı tesis ve tarih yeniden kilitlenirse rezervasyonun durumu ve düzeltilmiş günleri yeni karara taşınır: B planı oylaması
-- eski planı seçerse ödenen kapora "yapılmadı"ya dönmez.
CREATE OR REPLACE FUNCTION trips.trip_booking_open() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO trips.trip_booking (decision_id, trip_id, status, deposit_percent, deposit_due_on, free_cancel_until)
  SELECT NEW.id, NEW.trip_id, b.status, b.deposit_percent, b.deposit_due_on, b.free_cancel_until
    FROM trips.trip_decision d JOIN trips.trip_booking b ON b.decision_id = d.id
   WHERE d.trip_id = NEW.trip_id AND d.decision_no = NEW.decision_no - 1
     AND (d.place_id, d.start_date, d.end_date) = (NEW.place_id, NEW.start_date, NEW.end_date);
  IF FOUND THEN
    RETURN NULL;
  END IF;
  INSERT INTO trips.trip_booking (decision_id, trip_id, deposit_percent, deposit_due_on, free_cancel_until)
  SELECT NEW.id, NEW.trip_id, p.deposit_percent,
         CASE WHEN p.deposit_due_days IS NOT NULL AND coalesce(p.deposit_percent, 1) > 0
              THEN greatest(NEW.start_date - p.deposit_due_days, (now() AT TIME ZONE 'Europe/Istanbul')::date) END,
         NEW.start_date - p.free_cancellation_days
    FROM catalog.place p WHERE p.id = NEW.place_id;
  RETURN NULL;
END
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION trips.trip_booking_open() RETURNS trigger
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
ALTER TABLE trips.poll DROP CONSTRAINT poll_backup_ck, DROP CONSTRAINT poll_backup_fk;
ALTER TABLE trips.poll DROP COLUMN backup_reason, DROP COLUMN backup_decision_id;
DELETE FROM notifications.notification WHERE type = 'nature_alert';
ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened',
  'rsvp_confirmation_requested', 'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated',
  'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed', 'transfer_disputed', 'transfer_cancelled',
  'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted', 'report_reviewed',
  'booking_deadline'));
DELETE FROM platform.outbox WHERE event_type = 'trip.nature_alert';
DROP FUNCTION trips.notice_nature(uuid, uuid);
DROP FUNCTION trips.due_nature_alerts(integer);
DELETE FROM trips.scheduled_notice WHERE kind = 'nature';
ALTER TABLE trips.scheduled_notice DROP CONSTRAINT scheduled_notice_kind_ck;
ALTER TABLE trips.scheduled_notice ADD CONSTRAINT scheduled_notice_kind_ck CHECK (kind IN ('poll_closing', 'weather', 'dates_passed', 'booking'));
DROP FUNCTION catalog.record_earthquakes(jsonb);
DROP FUNCTION catalog.admin_save_nature_alert(uuid, uuid, text, text, text, text, date, date, text, text, uuid[], text, integer, text, inet);
DROP FUNCTION catalog.nature_alert_state(uuid);
DROP FUNCTION catalog.nature_alert_place_count(uuid);
DROP VIEW catalog.v_place_nature_alert;
DROP TABLE catalog.nature_alert_district;
DROP TABLE catalog.nature_alert;
