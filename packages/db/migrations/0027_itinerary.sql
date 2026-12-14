-- migrate:up
-- Ortak program (GRP-10 AC1–AC3; PRD §6.2; 41 §3.6 `trips.itinerary_item`; AZ-01, AZ-04, BUS-02, RES-01, WEB-01).
-- - trips.itinerary_item: gün, isteğe bağlı başlangıç saati (Europe/Istanbul), başlık, düz metin not, bağlı tesis ya
--   da deneyim, sorumlu üye. Her etkin üye (misafir dahil) ekler ve düzenler; başkasının öğesini yalnız organizatör
--   ve ortak organizatör siler (satır politikası ikinci bariyer). Sürüm birer artar (409, AC3); yumuşak silinir,
--   silme kesindir. Plan başına en çok 100 etkin öğe (plan satırı kilitlenir; eşzamanlı eklemede de aşılmaz).
-- - Karardan aktarılan öğe (AC2) `source = 'decision_import'` ve kararın kimliğini taşır; aynı karar için etkin aktarım
--   varken ikinci aktarım uygulamada reddedilir.
-- - trips.poll_option.plan_timeline: Radar planından eklenen seçeneğin zaman çizelgesi, eklendiği anda saklanır
--   (`{baseDate, entries}`; arama 30 günde silindiği için karar anında okunamayabilir). Karardan aktarım bunu karar
--   tarihlerine kaydırır. Bu sütundan önce eklenmiş seçeneklerde boş.

ALTER TABLE trips.poll_option ADD COLUMN plan_timeline jsonb;
-- coalesce: eksik anahtarda jsonb_typeof NULL döner; NULL'lu koşul CHECK'ten geçerdi.
ALTER TABLE trips.poll_option ADD CONSTRAINT poll_option_timeline_ck CHECK (
  plan_timeline IS NULL
  OR coalesce(poll_type = 'plan'
      AND jsonb_typeof(plan_timeline) = 'object'
      AND jsonb_typeof(plan_timeline -> 'baseDate') = 'string'
      AND jsonb_typeof(plan_timeline -> 'entries') = 'array'
      AND jsonb_array_length(plan_timeline -> 'entries') <= 40, false));

CREATE TABLE trips.itinerary_item (
  id                     uuid        NOT NULL DEFAULT uuidv7(),
  trip_id                uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  day                    date        NOT NULL,
  start_time             time,
  title                  text        NOT NULL,
  note                   text,
  place_id               uuid        REFERENCES catalog.place (id),
  experience_id          uuid        REFERENCES catalog.experience (id),
  responsible_member_id  uuid,
  created_by_member_id   uuid        NOT NULL,
  source                 text        NOT NULL DEFAULT 'manual',
  source_decision_id     uuid,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  deleted_at             timestamptz,
  version                integer     NOT NULL DEFAULT 1,
  CONSTRAINT itinerary_item_pk PRIMARY KEY (id),
  CONSTRAINT itinerary_item_created_by_fk FOREIGN KEY (trip_id, created_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT itinerary_item_responsible_fk FOREIGN KEY (trip_id, responsible_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT itinerary_item_decision_fk FOREIGN KEY (trip_id, source_decision_id)
    REFERENCES trips.trip_decision (trip_id, id),
  CONSTRAINT itinerary_item_title_ck CHECK (
    char_length(title) BETWEEN 1 AND 80 AND title IS NFC NORMALIZED AND title !~ '[\r\n]'),
  CONSTRAINT itinerary_item_note_ck CHECK (
    note IS NULL OR (char_length(note) BETWEEN 1 AND 500 AND note IS NFC NORMALIZED)),
  -- Saat dakika çözünürlüğünde (`HH:MM`).
  CONSTRAINT itinerary_item_time_ck CHECK (start_time IS NULL OR start_time = date_trunc('minute', start_time)),
  CONSTRAINT itinerary_item_source_ck CHECK (
    (source = 'manual' AND source_decision_id IS NULL)
    OR (source = 'decision_import' AND source_decision_id IS NOT NULL)),
  CONSTRAINT itinerary_item_version_ck CHECK (version >= 1)
);
CREATE INDEX itinerary_item_trip_idx ON trips.itinerary_item (trip_id, day, start_time) WHERE deleted_at IS NULL;
CREATE INDEX itinerary_item_import_idx ON trips.itinerary_item (source_decision_id)
  WHERE deleted_at IS NULL AND source_decision_id IS NOT NULL;

-- Kimlik, plan, ekleyen, kaynak ve ekleme zamanı değişmez; silinen öğe değişmez; sürüm birer artar; zamanlar
-- veritabanı saatidir.
CREATE FUNCTION trips.itinerary_item_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.id, NEW.trip_id, NEW.created_by_member_id, NEW.created_at, NEW.source, NEW.source_decision_id)
     IS DISTINCT FROM (OLD.id, OLD.trip_id, OLD.created_by_member_id, OLD.created_at, OLD.source, OLD.source_decision_id) THEN
    RAISE EXCEPTION 'itinerary item identity is immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'itinerary_item_immutable_ck';
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'deleted itinerary item is final' USING ERRCODE = '23514', CONSTRAINT = 'itinerary_item_deleted_ck';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'itinerary item version moves by one'
      USING ERRCODE = '23514', CONSTRAINT = 'itinerary_item_version_step_ck';
  END IF;
  NEW.updated_at := now();
  IF NEW.deleted_at IS NOT NULL THEN
    NEW.deleted_at := now();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER itinerary_item_guard BEFORE UPDATE ON trips.itinerary_item
  FOR EACH ROW EXECUTE FUNCTION trips.itinerary_item_guard();

-- Plan başına en çok 100 etkin öğe (RES-01). Plan satırı kilitlenir: eşzamanlı iki ekleme sırayla sayılır.
CREATE FUNCTION trips.enforce_itinerary_item_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  n integer;
BEGIN
  PERFORM 1 FROM trips.trip WHERE id = NEW.trip_id FOR NO KEY UPDATE;
  SELECT count(*) INTO n FROM trips.itinerary_item WHERE trip_id = NEW.trip_id AND deleted_at IS NULL;
  IF n >= 100 THEN
    RAISE EXCEPTION 'itinerary item limit reached' USING ERRCODE = '23514', CONSTRAINT = 'itinerary_item_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER itinerary_item_limit BEFORE INSERT ON trips.itinerary_item
  FOR EACH ROW EXECUTE FUNCTION trips.enforce_itinerary_item_limit();

ALTER TABLE trips.itinerary_item ENABLE ROW LEVEL SECURITY;
CREATE POLICY itinerary_item_read ON trips.itinerary_item FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY itinerary_item_insert ON trips.itinerary_item FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));
-- Düzenleme her etkin üyeye; silme (deleted_at) kendi öğesinde herkese, başkasınınkinde yalnız organizatörlere.
CREATE POLICY itinerary_item_update ON trips.itinerary_item FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND (deleted_at IS NULL
                   OR created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
                   OR trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])));

-- migrate:down
DROP TABLE trips.itinerary_item;
DROP FUNCTION trips.enforce_itinerary_item_limit();
DROP FUNCTION trips.itinerary_item_guard();
ALTER TABLE trips.poll_option DROP CONSTRAINT poll_option_timeline_ck;
ALTER TABLE trips.poll_option DROP COLUMN plan_timeline;
