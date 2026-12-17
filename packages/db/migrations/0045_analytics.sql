-- migrate:up
-- Rızaya bağlı analitik ve sunucu sayaçları (PLT-01; 30-prd §13 olay sözlüğü; 40 §16.6; 41 §12.4,
-- `platform.analytics_counter`; MP-08, İL-10; DAT, LOG-02).
-- - Sözlük kapalıdır: yalnız PRD §13'teki olay adları yazılabilir (CHECK). Yeni olay yeni migration ister.
-- - Her olay, kim yaparsa yapsın, günlük toplam sayacı bir artırır (gün Europe/Istanbul). Sayaç kişiye, plana ya da
--   cihaza bağlanmaz; tek düşük kardinaliteli boyut taşır (`ad=değer`, ör. `rsvp=going`).
-- - Olay satırı yalnız analitik rızası olan (son `analytics_cookies` kaydı `granted`) ve hesabı etkin kullanıcı için
--   yazılır. Satırda kullanıcı ya da plan kimliği yoktur: api'nin pepper'lı HMAC ile ürettiği takma kimlikler
--   (`actor_ref`, `trip_ref`) saklanır. Ad, e-posta, serbest metin, IP ve cihaz bilgisi yoktur.
-- - Rıza geri alınınca ve hesap silme talebinde kişinin olay satırları silinir (forget). Kayıt ve silme aynı danışma
--   kilidini (`consent:<kullanıcı>`) alır: geri alma ile eşzamanlı bir kayıt sonradan satır bırakamaz.
-- - Saklama: olay satırı 13 ay, sayaç 25 ay (41 §15 Varsayım); `analytics-retention` işi siler.
-- - North Star (30-prd §13): kararı kilitlenmiş ve en az 3 "Geliyorum" yanıtı almış plan, kararın haftasına göre.
--   Görünüm yalnız tablo sahibine açıktır (operatör raporu); uygulama rolleri okuyamaz.
CREATE TABLE platform.analytics_counter (
  day         date    NOT NULL,
  event_name  text    NOT NULL,
  dimension   text    NOT NULL DEFAULT '',
  count       bigint  NOT NULL DEFAULT 0,
  CONSTRAINT analytics_counter_pk PRIMARY KEY (day, event_name, dimension),
  CONSTRAINT analytics_counter_count_ck CHECK (count >= 0)
);

CREATE TABLE platform.analytics_event (
  id           uuid        NOT NULL DEFAULT uuidv7(),
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  event_name   text        NOT NULL,
  dimension    text        NOT NULL DEFAULT '',
  actor_ref    bytea       NOT NULL,
  trip_ref     bytea,
  CONSTRAINT analytics_event_pk PRIMARY KEY (id),
  CONSTRAINT analytics_event_actor_ck CHECK (octet_length(actor_ref) = 32),
  CONSTRAINT analytics_event_trip_ck CHECK (trip_ref IS NULL OR octet_length(trip_ref) = 32)
);
CREATE INDEX analytics_event_actor_idx ON platform.analytics_event (actor_ref);
CREATE INDEX analytics_event_time_idx ON platform.analytics_event (occurred_at);
CREATE TRIGGER analytics_event_immutable
  BEFORE UPDATE ON platform.analytics_event
  FOR EACH ROW EXECUTE FUNCTION platform.reject_change();

-- Sözlük ve boyut biçimi iki tabloda aynı.
CREATE FUNCTION platform.analytics_name_ok(p text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT p IN ('radar_search_submitted', 'plan_viewed', 'plan_reason_expanded', 'trip_created', 'invite_link_created',
               'invite_opened', 'trip_joined', 'rsvp_set', 'vote_cast', 'trip_decided', 'trip_reopened',
               'itinerary_item_added', 'expense_added', 'expense_edited', 'transfer_marked_sent', 'transfer_confirmed',
               'transfer_disputed', 'trip_archived', 'guest_upgraded', 'cost_estimate_viewed', 'outbound_clicked',
               'report_submitted', 'ai_parse_used', 'ai_parse_corrected')
$$;
CREATE FUNCTION platform.analytics_dimension_ok(p text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT p = '' OR (p ~ '^[a-z_]{1,20}=[a-z0-9_]{1,19}$' AND char_length(p) <= 40)
$$;
ALTER TABLE platform.analytics_counter
  ADD CONSTRAINT analytics_counter_name_ck CHECK (platform.analytics_name_ok(event_name)),
  ADD CONSTRAINT analytics_counter_dimension_ck CHECK (platform.analytics_dimension_ok(dimension));
ALTER TABLE platform.analytics_event
  ADD CONSTRAINT analytics_event_name_ck CHECK (platform.analytics_name_ok(event_name)),
  ADD CONSTRAINT analytics_event_dimension_ck CHECK (platform.analytics_dimension_ok(dimension));

-- Kayıt: sayaç her zaman; olay satırı yalnız rızalı ve etkin kullanıcıda. Rıza kaydı tarih sırasıyla okunur.
-- Döner: olay satırı yazıldı mı.
CREATE FUNCTION platform.record_analytics(p_event text, p_dimension text, p_user uuid, p_actor_ref bytea, p_trip_ref bytea)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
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
$$;
REVOKE ALL ON FUNCTION platform.record_analytics(text, text, uuid, bytea, bytea) FROM PUBLIC;

-- Unutma: rıza geri alınınca ve hesap silme talebinde. Takma kimlik api'de üretilir (pepper veritabanında yok); kilit
-- kayıtla aynıdır, böylece eşzamanlı bir kayıt silmeden sonra satır bırakamaz.
CREATE FUNCTION platform.forget_analytics_actor(p_user uuid, p_actor_ref bytea) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  removed integer;
BEGIN
  IF p_user IS NULL OR p_actor_ref IS NULL OR octet_length(p_actor_ref) <> 32 THEN
    RAISE EXCEPTION 'actor and reference required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('consent:' || p_user::text, 0));
  DELETE FROM platform.analytics_event e WHERE e.actor_ref = p_actor_ref;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END
$$;
REVOKE ALL ON FUNCTION platform.forget_analytics_actor(uuid, bytea) FROM PUBLIC;

-- Saklama (worker): 13 aydan eski olay satırları ve 25 aydan eski sayaçlar, gruplar hâlinde.
CREATE FUNCTION platform.purge_analytics(batch_size integer DEFAULT 1000) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  removed integer;
  counters integer;
BEGIN
  IF batch_size IS NULL OR batch_size < 1 OR batch_size > 5000 THEN
    RAISE EXCEPTION 'batch_size must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  DELETE FROM platform.analytics_event e
   WHERE e.id IN (SELECT x.id FROM platform.analytics_event x
                   WHERE x.occurred_at < now() - interval '13 months'
                   ORDER BY x.occurred_at
                   LIMIT batch_size
                   FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS removed = ROW_COUNT;
  DELETE FROM platform.analytics_counter c
   WHERE (c.day, c.event_name, c.dimension) IN (
     SELECT x.day, x.event_name, x.dimension FROM platform.analytics_counter x
      WHERE x.day < (now() AT TIME ZONE 'Europe/Istanbul')::date - interval '25 months'
      ORDER BY x.day
      LIMIT batch_size
      FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS counters = ROW_COUNT;
  RETURN removed + counters;
END
$$;
REVOKE ALL ON FUNCTION platform.purge_analytics(integer) FROM PUBLIC;

-- North Star (haftalık, Europe/Istanbul pazartesi başlangıçlı). Yeniden açılan planın `decided_at` değeri silinir;
-- iptal edilen plan sayılmaz. "Geliyorum" sayısı bugünkü üyelikten (çıkarılan üye sayılmaz).
CREATE VIEW platform.v_north_star_weekly AS
SELECT date_trunc('week', t.decided_at AT TIME ZONE 'Europe/Istanbul')::date AS week_start,
       count(*)::bigint AS decided_trips
  FROM trips.trip t
 WHERE t.decided_at IS NOT NULL
   AND t.status IN ('decided', 'completed', 'archived')
   AND (SELECT count(*) FROM trips.trip_member m
         WHERE m.trip_id = t.id AND m.removed_at IS NULL AND m.rsvp = 'going') >= 3
 GROUP BY 1;

-- migrate:down
DROP VIEW platform.v_north_star_weekly;
DROP FUNCTION platform.purge_analytics(integer);
DROP FUNCTION platform.forget_analytics_actor(uuid, bytea);
DROP FUNCTION platform.record_analytics(text, text, uuid, bytea, bytea);
DROP TABLE platform.analytics_event;
DROP TABLE platform.analytics_counter;
DROP FUNCTION platform.analytics_dimension_ok(text);
DROP FUNCTION platform.analytics_name_ok(text);
