-- migrate:up
-- Karar anı maliyet görüntüsü (GRP-09 AC7; 41 §3.6 `trips.cost_estimate`; AZ-01, AZ-04, BUS-01).
-- - Karar kilitlendiği işlemde bir kez yazılır; her karar sürümünün tek görüntüsü vardır (UNIQUE decision_id).
--   Satır değişmez: UPDATE tetikleyiciyle reddedilir, api'ye UPDATE ve DELETE verilmez. Plan ya da karar silinirse
--   CASCADE ile gider.
-- - Yalnız güncel (yeniden açılmamış) karara yazılır; yeniden açılan kararın görüntüsü geçmişte kalır.
-- - Tutar alanları null olabilir: fiyatı gizli ya da kapasitesi yetmeyen konaklamada kişi başı tutar bilinmez
--   (41'deki NOT NULL tanımdan sapma; güncel görünümle aynı kural).
-- - Diziler güncel görünümün kilitteki hâlidir (ünite kombinasyonu, öneriler, manuel kalemlerin kopyası, aktivite
--   katılımı, bileşen dökümü, uyarılar).
-- - Yazma yalnız etkin organizatör ve ortak organizatöre (kilit ucu ile aynı kapı); okuma planın etkin üyelerine.

CREATE TABLE trips.cost_estimate (
  id                              uuid        NOT NULL DEFAULT uuidv7(),
  trip_id                         uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  basis                           text        NOT NULL DEFAULT 'decision',
  decision_id                     uuid        NOT NULL,
  headcount_going                 smallint    NOT NULL,
  headcount_maybe                 smallint    NOT NULL,
  allocation_mode                 text        NOT NULL,
  unit_allocation                 jsonb       NOT NULL DEFAULT '[]',
  allocation_options              jsonb,
  manual_items                    jsonb       NOT NULL DEFAULT '[]',
  activity_participants           jsonb       NOT NULL DEFAULT '[]',
  components                      jsonb       NOT NULL DEFAULT '[]',
  warnings                        jsonb       NOT NULL DEFAULT '[]',
  shared_per_person_min_kurus     bigint,
  shared_per_person_max_kurus     bigint,
  per_person_min_kurus            bigint,
  per_person_max_kurus            bigint,
  with_maybe_headcount            smallint,
  with_maybe_min_kurus            bigint,
  with_maybe_max_kurus            bigint,
  total_min_kurus                 bigint,
  total_max_kurus                 bigint,
  computed_at                     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cost_estimate_pk PRIMARY KEY (id),
  CONSTRAINT cost_estimate_decision_uq UNIQUE (decision_id),
  CONSTRAINT cost_estimate_decision_fk FOREIGN KEY (trip_id, decision_id)
    REFERENCES trips.trip_decision (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT cost_estimate_basis_ck CHECK (basis = 'decision'),
  CONSTRAINT cost_estimate_headcount_ck CHECK (headcount_going BETWEEN 0 AND 30 AND headcount_maybe BETWEEN 0 AND 30),
  CONSTRAINT cost_estimate_mode_ck CHECK (allocation_mode IN ('cheapest', 'fewest_units', 'manual')),
  CONSTRAINT cost_estimate_arrays_ck CHECK (
    jsonb_typeof(unit_allocation) = 'array' AND jsonb_array_length(unit_allocation) <= 20
    AND jsonb_typeof(manual_items) = 'array' AND jsonb_array_length(manual_items) <= 20
    AND jsonb_typeof(activity_participants) = 'array' AND jsonb_array_length(activity_participants) <= 20
    AND jsonb_typeof(components) = 'array' AND jsonb_array_length(components) <= 80
    AND jsonb_typeof(warnings) = 'array' AND jsonb_array_length(warnings) <= 10
    AND (allocation_options IS NULL OR jsonb_typeof(allocation_options) = 'object')),
  CONSTRAINT cost_estimate_range_ck CHECK (
    ((shared_per_person_min_kurus IS NULL AND shared_per_person_max_kurus IS NULL)
      OR (shared_per_person_max_kurus IS NOT NULL AND 0 <= shared_per_person_min_kurus AND shared_per_person_min_kurus <= shared_per_person_max_kurus))
    AND ((per_person_min_kurus IS NULL AND per_person_max_kurus IS NULL)
      OR (per_person_max_kurus IS NOT NULL AND 0 <= per_person_min_kurus AND per_person_min_kurus <= per_person_max_kurus))
    AND ((total_min_kurus IS NULL AND total_max_kurus IS NULL)
      OR (total_max_kurus IS NOT NULL AND 0 <= total_min_kurus AND total_min_kurus <= total_max_kurus))
    AND ((with_maybe_min_kurus IS NULL AND with_maybe_max_kurus IS NULL)
      OR (with_maybe_max_kurus IS NOT NULL AND 0 <= with_maybe_min_kurus AND with_maybe_min_kurus <= with_maybe_max_kurus))),
  -- "Belki" senaryosu yalnız Belki diyen varken ve N + belki kişiyle.
  CONSTRAINT cost_estimate_maybe_ck CHECK (
    (headcount_maybe = 0 AND with_maybe_headcount IS NULL AND with_maybe_min_kurus IS NULL)
    OR (headcount_maybe > 0 AND with_maybe_headcount IS NOT NULL
        AND with_maybe_headcount = headcount_going + headcount_maybe))
);
CREATE INDEX cost_estimate_trip_idx ON trips.cost_estimate (trip_id);

-- Yalnız güncel karara yazılır; hesap zamanı veritabanı saatidir.
CREATE FUNCTION trips.cost_estimate_insert_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM trips.trip_decision WHERE id = NEW.decision_id AND trip_id = NEW.trip_id AND superseded_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cost estimate needs the current decision'
      USING ERRCODE = '23514', CONSTRAINT = 'cost_estimate_decision_ck';
  END IF;
  NEW.computed_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER cost_estimate_insert_guard BEFORE INSERT ON trips.cost_estimate
  FOR EACH ROW EXECUTE FUNCTION trips.cost_estimate_insert_guard();

CREATE FUNCTION trips.cost_estimate_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'decision cost estimate is immutable'
    USING ERRCODE = '23514', CONSTRAINT = 'cost_estimate_immutable_ck';
END
$$;
CREATE TRIGGER cost_estimate_immutable BEFORE UPDATE ON trips.cost_estimate
  FOR EACH ROW EXECUTE FUNCTION trips.cost_estimate_immutable();

ALTER TABLE trips.cost_estimate ENABLE ROW LEVEL SECURITY;
CREATE POLICY cost_estimate_read ON trips.cost_estimate FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY cost_estimate_insert ON trips.cost_estimate FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]));

-- migrate:down
DROP TABLE trips.cost_estimate;
DROP FUNCTION trips.cost_estimate_immutable();
DROP FUNCTION trips.cost_estimate_insert_guard();
