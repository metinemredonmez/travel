-- migrate:up
-- Kişi başı maliyet tahmini girdileri (GRP-09 AC2, AC3, AC4; 41 §3.6; AZ-01, AZ-04, BUS-02, RES-01).
-- - trips.cost_manual_item: organizatörlerin tahmini kalemleri (yakıt, market). Tutar kalemin toplamıdır; `shared`
--   gelen sayısına, `per_participant` girilen katılımcı sayısına bölünür. Yumuşak silinir, silme kesindir; plan
--   başına en çok 20 etkin kalem (plan satırı kilitlenir; eşzamanlı eklemede de aşılmaz). Masraf defterine aktarılmaz.
-- - trips.cost_allocation: planın tek maliyet ayarı satırı: ünite kombinasyonu kipi (en ucuz, en az ünite, elle),
--   elle kombinasyon ve girildiği plan seçeneği, aktivite katılımcı sayıları. Tek sürüm iyimser kilittir (BUS-02;
--   `CostEstimate.allocationVersion`). Satır yokken sürüm 1 sayılır; ilk kayıt 2 ile başlar, böylece aynı sürümü
--   gören iki organizatörden yalnız biri yazar. 41'deki `cost_activity_participant` ve `cost_allocation_override`
--   bu satırda birleşti.
-- - Yazma yalnız etkin organizatör ve ortak organizatöre (uygulamadaki rol kapısının ikinci bariyeri:
--   actor_manager_trip_ids); okuma planın etkin üyelerine (tahmin herkese görünür).
-- - Karar anı görüntüsü (`trips.cost_estimate`) GRP-09 ikinci parçasında.

CREATE TABLE trips.cost_manual_item (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  trip_id               uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  label                 text        NOT NULL,
  amount_kurus          bigint      NOT NULL,
  scope                 text        NOT NULL,
  participant_count     smallint,
  created_by_member_id  uuid        NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz,
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT cost_manual_item_pk PRIMARY KEY (id),
  CONSTRAINT cost_manual_item_label_ck CHECK (char_length(label) BETWEEN 1 AND 80 AND label IS NFC NORMALIZED),
  CONSTRAINT cost_manual_item_amount_ck CHECK (amount_kurus BETWEEN 1 AND 100000000),
  CONSTRAINT cost_manual_item_scope_ck CHECK (
    (scope = 'shared' AND participant_count IS NULL)
    OR (scope = 'per_participant' AND participant_count IS NOT NULL AND participant_count BETWEEN 1 AND 30)),
  CONSTRAINT cost_manual_item_version_ck CHECK (version >= 1),
  CONSTRAINT cost_manual_item_created_by_fk FOREIGN KEY (trip_id, created_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX cost_manual_item_trip_idx ON trips.cost_manual_item (trip_id, created_at) WHERE deleted_at IS NULL;

-- Kimlik, plan, ekleyen ve ekleme zamanı değişmez; silinen kalem değişmez; sürüm birer artar; zamanlar veritabanı
-- saatidir.
CREATE FUNCTION trips.cost_manual_item_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.id, NEW.trip_id, NEW.created_by_member_id, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.trip_id, OLD.created_by_member_id, OLD.created_at) THEN
    RAISE EXCEPTION 'cost manual item identity is immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'cost_manual_item_immutable_ck';
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'deleted cost manual item is final' USING ERRCODE = '23514', CONSTRAINT = 'cost_manual_item_deleted_ck';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'cost manual item version moves by one'
      USING ERRCODE = '23514', CONSTRAINT = 'cost_manual_item_version_step_ck';
  END IF;
  NEW.updated_at := now();
  IF NEW.deleted_at IS NOT NULL THEN
    NEW.deleted_at := now();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.cost_manual_item_guard() FROM PUBLIC;
CREATE TRIGGER cost_manual_item_guard_trg BEFORE UPDATE ON trips.cost_manual_item
  FOR EACH ROW EXECUTE FUNCTION trips.cost_manual_item_guard();

-- Etkin kalem sınırı (RES-01): plan başına 20. Plan satırı kilitlenir.
CREATE FUNCTION trips.enforce_cost_manual_item_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM trips.trip t WHERE t.id = NEW.trip_id FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM trips.cost_manual_item i WHERE i.trip_id = NEW.trip_id AND i.deleted_at IS NULL) >= 20 THEN
    RAISE EXCEPTION 'cost manual item limit reached' USING ERRCODE = '23514', CONSTRAINT = 'cost_manual_item_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.enforce_cost_manual_item_limit() FROM PUBLIC;
CREATE TRIGGER cost_manual_item_limit_trg BEFORE INSERT ON trips.cost_manual_item
  FOR EACH ROW EXECUTE FUNCTION trips.enforce_cost_manual_item_limit();

CREATE TABLE trips.cost_allocation (
  trip_id                uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  mode                   text        NOT NULL,
  plan_option_id         uuid,
  plan_option_type       text        NOT NULL DEFAULT 'plan',
  unit_allocation        jsonb,
  activity_participants  jsonb       NOT NULL DEFAULT '[]',
  set_by_member_id       uuid        NOT NULL,
  updated_at             timestamptz NOT NULL DEFAULT now(),
  version                integer     NOT NULL DEFAULT 2,
  CONSTRAINT cost_allocation_pk PRIMARY KEY (trip_id),
  CONSTRAINT cost_allocation_mode_ck CHECK (mode IN ('cheapest', 'fewest_units', 'manual')),
  -- Elle kombinasyon, girildiği plan seçeneğiyle birlikte (AZ-04: üniteler o seçeneğin tesisinden; uygulama).
  CONSTRAINT cost_allocation_manual_ck CHECK (
    (mode = 'manual' AND plan_option_id IS NOT NULL AND unit_allocation IS NOT NULL)
    OR (mode <> 'manual' AND plan_option_id IS NULL AND unit_allocation IS NULL)),
  CONSTRAINT cost_allocation_units_ck CHECK (
    unit_allocation IS NULL
    OR (jsonb_typeof(unit_allocation) = 'array' AND jsonb_array_length(unit_allocation) BETWEEN 1 AND 20)),
  CONSTRAINT cost_allocation_activity_ck CHECK (
    jsonb_typeof(activity_participants) = 'array' AND jsonb_array_length(activity_participants) <= 20),
  CONSTRAINT cost_allocation_version_ck CHECK (version >= 2),
  CONSTRAINT cost_allocation_option_trip_fk FOREIGN KEY (trip_id, plan_option_id)
    REFERENCES trips.poll_option (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT cost_allocation_option_type_fk FOREIGN KEY (plan_option_id, plan_option_type)
    REFERENCES trips.poll_option (id, poll_type) ON DELETE CASCADE,
  CONSTRAINT cost_allocation_option_type_ck CHECK (plan_option_type = 'plan'),
  CONSTRAINT cost_allocation_set_by_fk FOREIGN KEY (trip_id, set_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED
);

-- İlk kayıt sürüm 2; sonra plan değişmez, sürüm birer artar, zaman veritabanı saatidir.
CREATE FUNCTION trips.cost_allocation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 2 THEN
      RAISE EXCEPTION 'cost allocation starts at version 2'
        USING ERRCODE = '23514', CONSTRAINT = 'cost_allocation_version_step_ck';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF NEW.trip_id IS DISTINCT FROM OLD.trip_id THEN
    RAISE EXCEPTION 'cost allocation trip is immutable' USING ERRCODE = '23514', CONSTRAINT = 'cost_allocation_immutable_ck';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'cost allocation version moves by one'
      USING ERRCODE = '23514', CONSTRAINT = 'cost_allocation_version_step_ck';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.cost_allocation_guard() FROM PUBLIC;
CREATE TRIGGER cost_allocation_guard_trg BEFORE INSERT OR UPDATE ON trips.cost_allocation
  FOR EACH ROW EXECUTE FUNCTION trips.cost_allocation_guard();

ALTER TABLE trips.cost_manual_item ENABLE ROW LEVEL SECURITY;
CREATE POLICY cost_manual_item_read ON trips.cost_manual_item FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY cost_manual_item_insert ON trips.cost_manual_item FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
              AND created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));
CREATE POLICY cost_manual_item_update ON trips.cost_manual_item FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]));

ALTER TABLE trips.cost_allocation ENABLE ROW LEVEL SECURITY;
CREATE POLICY cost_allocation_read ON trips.cost_allocation FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY cost_allocation_insert ON trips.cost_allocation FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
              AND set_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));
CREATE POLICY cost_allocation_update ON trips.cost_allocation FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
              AND set_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

-- migrate:down
DROP TABLE trips.cost_allocation;
DROP FUNCTION trips.cost_allocation_guard();
DROP TABLE trips.cost_manual_item;
DROP FUNCTION trips.enforce_cost_manual_item_limit();
DROP FUNCTION trips.cost_manual_item_guard();
