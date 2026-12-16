-- Zamanlanmış bildirimler ve plan yaşam döngüsü (NOT-J; PRD §6.3 durum makinesi, §11 bildirim olayları; 40 §12.2
-- `poll-reminder`, `trip-lifecycle`, hava uyarısı; BUS-01, BUS-05, AZ-02).
-- - trips.scheduled_notice: zamanlanmış bir bildirimin bir kez üretildiğinin kaydı (oylamanın son 24 saati, hava uyarısı
--   kümesi, "tarih adayları geçti"). Yalnız aşağıdaki SECURITY DEFINER fonksiyonlar yazar; api ve worker tabloya
--   erişemez (RLS açık, politika ve yetki yok).
-- - worker plan tablolarına doğrudan erişmez; her iş yalnız kendi fonksiyonunu çağırır, olayı aynı transaction'da yazar.
-- - Geçişler durum tetikleyicisinden geçer (`trip_status_guard`) ve `trip_status_transition`'a `system` olarak yazılır.

-- migrate:up
CREATE TABLE trips.scheduled_notice (
  trip_id     uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  kind        text        NOT NULL,
  ref         text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scheduled_notice_pk PRIMARY KEY (trip_id, kind, ref),
  CONSTRAINT scheduled_notice_kind_ck CHECK (kind IN ('poll_closing', 'weather', 'dates_passed')),
  CONSTRAINT scheduled_notice_ref_ck CHECK (char_length(ref) BETWEEN 1 AND 120)
);
ALTER TABLE trips.scheduled_notice ENABLE ROW LEVEL SECURITY;

-- Oylamanın son 24 saati (PRD §11): son tarihine 24 saatten az kalmış açık oylama, oylama başına bir kez. Açılış
-- bildirimiyle üst üste binmesin diye yalnız en az 36 saat açık kalacak oylamalar (açılıştan ≥ 12 saat sonra).
CREATE FUNCTION trips.due_poll_reminders(p_batch integer)
RETURNS TABLE (poll_id uuid, trip_id uuid, poll_type text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH due AS (
    SELECT p.id, p.trip_id, p.type
      FROM trips.poll p JOIN trips.trip t ON t.id = p.trip_id
     WHERE p.status = 'open' AND p.closes_at IS NOT NULL
       AND p.closes_at > now() AND p.closes_at <= now() + interval '24 hours'
       AND p.closes_at - p.created_at >= interval '36 hours'
       AND t.status = 'planning' AND t.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM trips.scheduled_notice s
                        WHERE s.trip_id = p.trip_id AND s.kind = 'poll_closing' AND s.ref = p.id::text)
     ORDER BY p.closes_at, p.id
     LIMIT least(greatest(p_batch, 1), 1000)
  ), marked AS (
    INSERT INTO trips.scheduled_notice (trip_id, kind, ref)
    SELECT due.trip_id, 'poll_closing', due.id::text FROM due
    ON CONFLICT DO NOTHING
    RETURNING scheduled_notice.ref
  )
  SELECT due.id, due.trip_id, due.type FROM due JOIN marked ON marked.ref = due.id::text;
$$;
REVOKE ALL ON FUNCTION trips.due_poll_reminders(integer) FROM PUBLIC;

-- Hatırlatmanın alıcıları: oylama hâlâ açıkken o anda oy vermemiş etkin üyeler (oy içeriği dönmez).
CREATE FUNCTION trips.notice_poll_nonvoters(p_poll uuid)
RETURNS TABLE (member_id uuid, user_id uuid, trip_title text, trip_id uuid, poll_type text, closes_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id, m.user_id, t.title, t.id, p.type, p.closes_at
    FROM trips.poll p
    JOIN trips.trip t ON t.id = p.trip_id
    JOIN trips.trip_member m ON m.trip_id = p.trip_id
   WHERE p.id = p_poll AND p.status = 'open' AND p.closes_at > now()
     AND t.status = 'planning' AND t.deleted_at IS NULL AND m.removed_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM trips.vote v WHERE v.poll_id = p.id AND v.member_id = m.id)
   ORDER BY m.id;
$$;
REVOKE ALL ON FUNCTION trips.notice_poll_nonvoters(uuid) FROM PUBLIC;

-- decided → completed (PRD §6.3): kararın bitiş gününün 23:59'u (Europe/Istanbul) + 24 saat geçti.
CREATE FUNCTION trips.complete_due_trips(p_batch integer)
RETURNS TABLE (trip_id uuid, decision_id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH due AS (
    SELECT t.id FROM trips.trip t JOIN trips.trip_decision d ON d.id = t.current_decision_id
     WHERE t.status = 'decided' AND t.deleted_at IS NULL
       AND ((d.end_date + 1) + time '23:59') AT TIME ZONE 'Europe/Istanbul' <= now()
     ORDER BY d.end_date, t.id
     LIMIT least(greatest(p_batch, 1), 1000)
     FOR UPDATE OF t SKIP LOCKED
  ), done AS (
    UPDATE trips.trip t SET status = 'completed', version = t.version + 1
      FROM due WHERE t.id = due.id
    RETURNING t.id, t.current_decision_id
  ), logged AS (
    INSERT INTO trips.trip_status_transition (trip_id, from_status, to_status, actor_kind)
    SELECT done.id, 'decided', 'completed', 'system' FROM done
  )
  SELECT done.id, done.current_decision_id FROM done;
$$;
REVOKE ALL ON FUNCTION trips.complete_due_trips(integer) FROM PUBLIC;

-- completed → archived (PRD §6.3): tamamlanmanın üzerinden 90 gün geçti; plan ve defter salt okunur olur.
CREATE FUNCTION trips.archive_due_trips(p_batch integer)
RETURNS TABLE (trip_id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH due AS (
    SELECT t.id FROM trips.trip t
     WHERE t.status = 'completed' AND t.deleted_at IS NULL AND t.completed_at <= now() - interval '90 days'
     ORDER BY t.completed_at, t.id
     LIMIT least(greatest(p_batch, 1), 1000)
     FOR UPDATE SKIP LOCKED
  ), done AS (
    UPDATE trips.trip t SET status = 'archived', version = t.version + 1
      FROM due WHERE t.id = due.id
    RETURNING t.id
  ), logged AS (
    INSERT INTO trips.trip_status_transition (trip_id, from_status, to_status, actor_kind)
    SELECT done.id, 'completed', 'archived', 'system' FROM done
  )
  SELECT done.id FROM done;
$$;
REVOKE ALL ON FUNCTION trips.archive_due_trips(integer) FROM PUBLIC;

-- "Tarih geçti, karar yok" (40 §12.2, +7 gün): taslak ya da planlama aşamasındaki planın son tarih adayı (tarih aralığı
-- ya da etkin tarih seçeneği) 7 günden eski. Aday başına bir kez; yeni aday eklenip o da geçerse yeniden.
CREATE FUNCTION trips.due_dates_passed(p_batch integer)
RETURNS TABLE (trip_id uuid, last_date date)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH cand AS (
    SELECT t.id,
           greatest(upper(t.date_window) - 1,
                    (SELECT max(o.end_date) FROM trips.poll_option o
                      WHERE o.trip_id = t.id AND o.poll_type = 'date' AND o.removed_at IS NULL)) AS last_date
      FROM trips.trip t
     WHERE t.status IN ('draft', 'planning') AND t.deleted_at IS NULL
  ), due AS (
    SELECT cand.id, cand.last_date FROM cand
     WHERE cand.last_date IS NOT NULL
       AND cand.last_date + 7 < (now() AT TIME ZONE 'Europe/Istanbul')::date
       AND NOT EXISTS (SELECT 1 FROM trips.scheduled_notice s
                        WHERE s.trip_id = cand.id AND s.kind = 'dates_passed' AND s.ref = cand.last_date::text)
     ORDER BY cand.last_date, cand.id
     LIMIT least(greatest(p_batch, 1), 1000)
  ), marked AS (
    INSERT INTO trips.scheduled_notice (trip_id, kind, ref)
    SELECT due.id, 'dates_passed', due.last_date::text FROM due
    ON CONFLICT DO NOTHING
    RETURNING scheduled_notice.trip_id
  )
  SELECT due.id, due.last_date FROM due JOIN marked ON marked.trip_id = due.id;
$$;
REVOKE ALL ON FUNCTION trips.due_dates_passed(integer) FROM PUBLIC;

-- Hava uyarısı (PRD §11): başlangıcına 0–3 gün kalan kilitli planlar için, kararın tesis hücresindeki taze tahminden
-- (≤ 12 saat, yalnız yayındaki tesis) plan günlerinde eşiği aşan günler: en yüksek saatlik rüzgâr ya da yağış olasılığı.
-- Eşikler çağırandan gelir (admin ayarı sonraki aşamada).
CREATE FUNCTION trips.weather_watch(p_wind_kmh numeric, p_precip_pct numeric)
RETURNS TABLE (trip_id uuid, decision_id uuid, day date, wind_kmh numeric, precip_pct numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH today AS (
    SELECT (now() AT TIME ZONE 'Europe/Istanbul')::date AS d
  ), soon AS (
    SELECT t.id AS tid, d.id AS did, d.start_date, d.end_date, c.lat_e1, c.lon_e1
      FROM trips.trip t
      JOIN trips.trip_decision d ON d.id = t.current_decision_id
      JOIN catalog.v_published_place_cell c ON c.place_id = d.place_id
     CROSS JOIN today
     WHERE t.status = 'decided' AND t.deleted_at IS NULL
       AND d.start_date BETWEEN today.d AND today.d + 3
  ), hours AS (
    SELECT soon.tid, soon.did, soon.start_date, soon.end_date,
           ((h.e ->> 't')::timestamptz AT TIME ZONE 'Europe/Istanbul')::date AS local_day,
           (h.e ->> 'windKmh')::numeric AS wind,
           (h.e ->> 'precipProb')::numeric AS prob
      FROM soon
      JOIN weather.forecast_cache f
        ON f.lat_e1 = soon.lat_e1 AND f.lon_e1 = soon.lon_e1 AND f.provider = 'open_meteo'
     CROSS JOIN LATERAL jsonb_array_elements(f.hourly) AS h(e)
     WHERE f.fetched_at > now() - interval '12 hours' AND f.status IN ('ok', 'partial')
       AND jsonb_typeof(h.e) = 'object'
  )
  SELECT hours.tid, hours.did, hours.local_day, max(hours.wind), max(hours.prob)
    FROM hours
   WHERE hours.local_day BETWEEN hours.start_date AND hours.end_date
   GROUP BY hours.tid, hours.did, hours.local_day
  HAVING max(hours.wind) >= p_wind_kmh OR max(hours.prob) >= p_precip_pct
   ORDER BY hours.tid, hours.local_day;
$$;
REVOKE ALL ON FUNCTION trips.weather_watch(numeric, numeric) FROM PUBLIC;

-- Hava uyarısı kümesi bir kez: karar hâlâ güncel ve plan kilitliyse kaydeder; yeni kayıtsa true. İmza, uyarı günleri ve
-- türlerinin özetidir (32 onaltılık karakter); aynı küme ertesi gün tekrar gönderilmez, değişen küme yeniden gönderilir.
CREATE FUNCTION trips.record_weather_alert(p_trip uuid, p_decision uuid, p_signature text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH ins AS (
    INSERT INTO trips.scheduled_notice (trip_id, kind, ref)
    SELECT t.id, 'weather', p_decision::text || ':' || p_signature
      FROM trips.trip t
     WHERE t.id = p_trip AND t.current_decision_id = p_decision AND t.status = 'decided' AND t.deleted_at IS NULL
       AND p_signature ~ '^[0-9a-f]{32}$'
    ON CONFLICT DO NOTHING
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM ins);
$$;
REVOKE ALL ON FUNCTION trips.record_weather_alert(uuid, uuid, text) FROM PUBLIC;

-- migrate:down
DROP FUNCTION trips.record_weather_alert(uuid, uuid, text);
DROP FUNCTION trips.weather_watch(numeric, numeric);
DROP FUNCTION trips.due_dates_passed(integer);
DROP FUNCTION trips.archive_due_trips(integer);
DROP FUNCTION trips.complete_due_trips(integer);
DROP FUNCTION trips.notice_poll_nonvoters(uuid);
DROP FUNCTION trips.due_poll_reminders(integer);
DROP TABLE trips.scheduled_notice;
