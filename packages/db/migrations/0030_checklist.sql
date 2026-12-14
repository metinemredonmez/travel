-- migrate:up
-- "Kim ne getiriyor" listesi (GRP-11 AC1; PRD §6.2; 41 §3.6 `trips.checklist_item`; AZ-01, AZ-04, BUS-02, RES-01, WEB-01).
-- - trips.checklist_item: ad, adet, üstlenen üye, tamamlandı işareti. Her etkin üye (misafir dahil) ekler, üstlenir ve
--   düzenler; başkasının öğesini yalnız organizatör ve ortak organizatör siler (satır politikası ikinci bariyer). Kural
--   ortak programla aynı (0027): sürüm birer artar (409), yumuşak silinir, silme kesindir.
-- - Kamp şablonundan eklenen öğe `template_code = 'camping'` taşır; şablondan etkin öğe varken ikinci ekleme uygulamada
--   reddedilir.
-- - Plan başına en çok 100 etkin öğe (plan satırı kilitlenir; eşzamanlı eklemede de aşılmaz).

CREATE TABLE trips.checklist_item (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  trip_id               uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  name                  text        NOT NULL,
  quantity              smallint    NOT NULL DEFAULT 1,
  assignee_member_id    uuid,
  done                  boolean     NOT NULL DEFAULT false,
  template_code         text,
  created_by_member_id  uuid        NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz,
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT checklist_item_pk PRIMARY KEY (id),
  CONSTRAINT checklist_item_created_by_fk FOREIGN KEY (trip_id, created_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT checklist_item_assignee_fk FOREIGN KEY (trip_id, assignee_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT checklist_item_name_ck CHECK (
    char_length(name) BETWEEN 1 AND 80 AND name IS NFC NORMALIZED AND name !~ '[\r\n]'),
  CONSTRAINT checklist_item_quantity_ck CHECK (quantity BETWEEN 1 AND 99),
  CONSTRAINT checklist_item_template_ck CHECK (template_code IS NULL OR template_code IN ('camping')),
  CONSTRAINT checklist_item_version_ck CHECK (version >= 1)
);
CREATE INDEX checklist_item_trip_idx ON trips.checklist_item (trip_id, created_at, id) WHERE deleted_at IS NULL;

-- Kimlik, plan, ekleyen, şablon ve ekleme zamanı değişmez; silinen öğe değişmez; sürüm birer artar; zamanlar
-- veritabanı saatidir.
CREATE FUNCTION trips.checklist_item_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.id, NEW.trip_id, NEW.created_by_member_id, NEW.created_at, NEW.template_code)
     IS DISTINCT FROM (OLD.id, OLD.trip_id, OLD.created_by_member_id, OLD.created_at, OLD.template_code) THEN
    RAISE EXCEPTION 'checklist item identity is immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'checklist_item_immutable_ck';
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'deleted checklist item is final' USING ERRCODE = '23514', CONSTRAINT = 'checklist_item_deleted_ck';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'checklist item version moves by one'
      USING ERRCODE = '23514', CONSTRAINT = 'checklist_item_version_step_ck';
  END IF;
  NEW.updated_at := now();
  IF NEW.deleted_at IS NOT NULL THEN
    NEW.deleted_at := now();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER checklist_item_guard BEFORE UPDATE ON trips.checklist_item
  FOR EACH ROW EXECUTE FUNCTION trips.checklist_item_guard();

-- Plan başına en çok 100 etkin öğe (RES-01). Plan satırı kilitlenir: eşzamanlı iki ekleme sırayla sayılır.
CREATE FUNCTION trips.enforce_checklist_item_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  n integer;
BEGIN
  PERFORM 1 FROM trips.trip WHERE id = NEW.trip_id FOR NO KEY UPDATE;
  SELECT count(*) INTO n FROM trips.checklist_item WHERE trip_id = NEW.trip_id AND deleted_at IS NULL;
  IF n >= 100 THEN
    RAISE EXCEPTION 'checklist item limit reached' USING ERRCODE = '23514', CONSTRAINT = 'checklist_item_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.enforce_checklist_item_limit() FROM PUBLIC;
CREATE TRIGGER checklist_item_limit BEFORE INSERT ON trips.checklist_item
  FOR EACH ROW EXECUTE FUNCTION trips.enforce_checklist_item_limit();

ALTER TABLE trips.checklist_item ENABLE ROW LEVEL SECURITY;
CREATE POLICY checklist_item_read ON trips.checklist_item FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY checklist_item_insert ON trips.checklist_item FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));
-- Düzenleme her etkin üyeye; silme (deleted_at) kendi öğesinde herkese, başkasınınkinde yalnız organizatörlere.
CREATE POLICY checklist_item_update ON trips.checklist_item FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND (deleted_at IS NULL
                   OR created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
                   OR trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])));

-- migrate:down
DROP TABLE trips.checklist_item;
DROP FUNCTION trips.enforce_checklist_item_limit();
DROP FUNCTION trips.checklist_item_guard();
