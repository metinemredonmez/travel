-- migrate:up
-- Karar kilidi (GRP-08 AC1, AC2; GRP-04 AC3; PRD §6.3; 41 §3.6 trips.trip_decision, §10.3; BUS-01, BUS-02, AZ-01,
-- AZ-04).
-- - trips.trip_decision: planın karar sürümleri. Tek güncel karar (kısmi tekillik); yeniden açılan karar silinmez,
--   bir kez "yeniden açıldı" olarak işaretlenir (`superseded_*`, gerekçe zorunlu). Seçenekler aynı plandan ve doğru
--   türde (bileşik FK); tarih ve tesis seçeneğin kopyasıdır, plan `planning` iken yazılır (`trip_decision_guard`).
--   Karar satırı değişmez.
-- - trips.trip.current_decision_id artık karara bağlı (ertelenmiş bileşik FK). Durum tetikleyicisine iki kural eklendi:
--   güncel karar yalnız `planning → decided` geçişinde değişir ve yeniden açılmamış bir karara işaret eder; kararı
--   yeniden açmak (`decided → planning`) ancak güncel karar aynı transaction'da yeniden açıldı işaretlenmişse olur.
-- - RSVP teyidi (GRP-04 AC3): `trip_member.rsvp_updated_at` üyenin son RSVP gönderimi. Teyit isteği saklanmaz;
--   okunurken türetilir (karardan sonra RSVP göndermemiş ve seçilen tarihe "Olabilir" ya da "Uygun değil" demiş üye).
--   Böylece başka üyenin satırına yazılmaz ve anonim oylamada oy kimseye sızmaz.
-- - Maliyet anlık görüntüsü (`trips.cost_estimate`) GRP-09 diliminde; kararın kartı (`plan_snapshot`) karar anındaki
--   kişi başı tahmini taşır.

CREATE TABLE trips.trip_decision (
  id                       uuid        NOT NULL DEFAULT uuidv7(),
  trip_id                  uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  decision_no              smallint    NOT NULL,
  date_option_id           uuid        NOT NULL,
  date_option_type         text        NOT NULL DEFAULT 'date',
  plan_option_id           uuid        NOT NULL,
  plan_option_type         text        NOT NULL DEFAULT 'plan',
  start_date               date        NOT NULL,
  end_date                 date        NOT NULL,
  place_id                 uuid        NOT NULL REFERENCES catalog.place (id),
  plan_snapshot            jsonb       NOT NULL,
  decided_by_member_id     uuid        NOT NULL,
  differs_from_winner      boolean     NOT NULL,
  reason                   text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  superseded_at            timestamptz,
  superseded_by_member_id  uuid,
  supersede_reason         text,
  CONSTRAINT trip_decision_pk PRIMARY KEY (id),
  CONSTRAINT trip_decision_trip_id_uq UNIQUE (trip_id, id),
  CONSTRAINT trip_decision_no_uq UNIQUE (trip_id, decision_no),
  CONSTRAINT trip_decision_no_ck CHECK (decision_no >= 1),
  CONSTRAINT trip_decision_date_trip_fk FOREIGN KEY (trip_id, date_option_id)
    REFERENCES trips.poll_option (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT trip_decision_date_type_fk FOREIGN KEY (date_option_id, date_option_type)
    REFERENCES trips.poll_option (id, poll_type) ON DELETE CASCADE,
  CONSTRAINT trip_decision_date_type_ck CHECK (date_option_type = 'date'),
  CONSTRAINT trip_decision_plan_trip_fk FOREIGN KEY (trip_id, plan_option_id)
    REFERENCES trips.poll_option (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT trip_decision_plan_type_fk FOREIGN KEY (plan_option_id, plan_option_type)
    REFERENCES trips.poll_option (id, poll_type) ON DELETE CASCADE,
  CONSTRAINT trip_decision_plan_type_ck CHECK (plan_option_type = 'plan'),
  CONSTRAINT trip_decision_dates_ck CHECK (end_date >= start_date AND end_date - start_date <= 31),
  CONSTRAINT trip_decision_snapshot_ck CHECK (jsonb_typeof(plan_snapshot) = 'object'),
  CONSTRAINT trip_decision_decided_by_fk FOREIGN KEY (trip_id, decided_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT trip_decision_superseded_by_fk FOREIGN KEY (trip_id, superseded_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  -- Kazanandan farklı seçimde gerekçe zorunlu (GRP-08 AC1).
  CONSTRAINT trip_decision_reason_ck CHECK (
    (reason IS NULL OR (char_length(reason) BETWEEN 1 AND 280 AND reason IS NFC NORMALIZED))
    AND (NOT differs_from_winner OR reason IS NOT NULL)),
  -- Yeniden açma: zaman, üye ve gerekçe birlikte (PRD §6.3).
  CONSTRAINT trip_decision_supersede_ck CHECK (
    (superseded_at IS NULL) = (superseded_by_member_id IS NULL)
    AND (superseded_at IS NULL) = (supersede_reason IS NULL)
    AND (supersede_reason IS NULL
         OR (char_length(supersede_reason) BETWEEN 1 AND 280 AND supersede_reason IS NFC NORMALIZED)))
);
-- Tek güncel karar (eşzamanlı iki kilitlemenin ikinci bariyeri; 41 §10.3).
CREATE UNIQUE INDEX trip_decision_current_uq ON trips.trip_decision (trip_id) WHERE superseded_at IS NULL;
-- Tamamlanma süpürmesi (bitiş + 24 saat; NOT-J) ve yayından kalkan tesisin kararları (GRP-08 AC3).
CREATE INDEX trip_decision_end_idx ON trips.trip_decision (end_date) WHERE superseded_at IS NULL;
CREATE INDEX trip_decision_place_idx ON trips.trip_decision (place_id) WHERE superseded_at IS NULL;

-- İkinci bariyer (BUS-01): karar yalnız `planning` plana ve etkin seçeneklerden yazılır; tarih ve tesis seçeneğin
-- kopyası. Sonradan yalnız bir kez yeniden açıldı işaretlenir; diğer sütunlar değişmez, zaman sunucudan.
CREATE FUNCTION trips.trip_decision_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.superseded_at IS NOT NULL THEN
      RAISE EXCEPTION 'new decision cannot be superseded' USING ERRCODE = '23514', CONSTRAINT = 'trip_decision_insert_ck';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM trips.trip t WHERE t.id = NEW.trip_id AND t.status = 'planning' AND t.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'decision requires a planning trip' USING ERRCODE = '23514', CONSTRAINT = 'trip_decision_state_ck';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM trips.poll_option o
                    WHERE o.id = NEW.date_option_id AND o.removed_at IS NULL
                      AND o.start_date = NEW.start_date AND o.end_date = NEW.end_date)
       OR NOT EXISTS (SELECT 1 FROM trips.poll_option o
                       WHERE o.id = NEW.plan_option_id AND o.removed_at IS NULL AND o.place_id = NEW.place_id) THEN
      RAISE EXCEPTION 'decision must copy active options' USING ERRCODE = '23514', CONSTRAINT = 'trip_decision_option_ck';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.superseded_at IS NOT NULL OR NEW.superseded_at IS NULL
     OR (to_jsonb(NEW) - 'superseded_at' - 'superseded_by_member_id' - 'supersede_reason')
        IS DISTINCT FROM (to_jsonb(OLD) - 'superseded_at' - 'superseded_by_member_id' - 'supersede_reason') THEN
    RAISE EXCEPTION 'decision is immutable' USING ERRCODE = '23514', CONSTRAINT = 'trip_decision_immutable_ck';
  END IF;
  NEW.superseded_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.trip_decision_guard() FROM PUBLIC;
CREATE TRIGGER trip_decision_guard_trg BEFORE INSERT OR UPDATE ON trips.trip_decision
  FOR EACH ROW EXECUTE FUNCTION trips.trip_decision_guard();

ALTER TABLE trips.trip
  ADD CONSTRAINT trip_current_decision_fk FOREIGN KEY (id, current_decision_id)
    REFERENCES trips.trip_decision (trip_id, id) DEFERRABLE INITIALLY DEFERRED;

-- Durum makinesi (PRD §6.3, BUS-01) ve güncel karar kuralları (GRP-08).
CREATE OR REPLACE FUNCTION trips.trip_status_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF (OLD.status, NEW.status) NOT IN (
         ('draft', 'planning'), ('planning', 'decided'), ('decided', 'planning'), ('decided', 'completed'),
         ('completed', 'archived'), ('draft', 'cancelled'), ('planning', 'cancelled'), ('decided', 'cancelled')) THEN
      RAISE EXCEPTION 'trip status % -> % is not allowed', OLD.status, NEW.status
        USING ERRCODE = '23514', CONSTRAINT = 'trip_status_transition_ck';
    END IF;
  END IF;
  -- Güncel karar yalnız karar kilitlenirken değişir ve yeniden açılmamış bir karara işaret eder.
  IF NEW.current_decision_id IS DISTINCT FROM OLD.current_decision_id
     AND NOT (OLD.status = 'planning' AND NEW.status = 'decided'
              AND EXISTS (SELECT 1 FROM trips.trip_decision d
                           WHERE d.id = NEW.current_decision_id AND d.trip_id = NEW.id AND d.superseded_at IS NULL)) THEN
    RAISE EXCEPTION 'current decision changes only when a decision is locked'
      USING ERRCODE = '23514', CONSTRAINT = 'trip_current_decision_ck';
  END IF;
  -- Kararı yeniden açmak: güncel karar aynı transaction'da gerekçesiyle yeniden açıldı işaretlenmiş olmalı.
  IF OLD.status = 'decided' AND NEW.status = 'planning'
     AND EXISTS (SELECT 1 FROM trips.trip_decision d WHERE d.id = OLD.current_decision_id AND d.superseded_at IS NULL) THEN
    RAISE EXCEPTION 'reopening requires the current decision to be superseded'
      USING ERRCODE = '23514', CONSTRAINT = 'trip_reopen_ck';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    CASE NEW.status
      WHEN 'decided' THEN NEW.decided_at := now();
      WHEN 'completed' THEN NEW.completed_at := now();
      WHEN 'archived' THEN NEW.archived_at := now();
      WHEN 'cancelled' THEN NEW.cancelled_at := now();
      ELSE
        IF OLD.status = 'decided' THEN
          NEW.current_decision_id := NULL;
          NEW.decided_at := NULL;
        END IF;
    END CASE;
  END IF;
  -- Anonim oylama açıldıktan sonra kapanmaz (GRP-06 AC5).
  IF OLD.anonymous_votes AND NOT NEW.anonymous_votes THEN
    RAISE EXCEPTION 'anonymous votes cannot be turned off'
      USING ERRCODE = '23514', CONSTRAINT = 'trip_anonymous_votes_ck';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

-- RSVP teyidi (GRP-04 AC3): üyenin son RSVP gönderimi.
ALTER TABLE trips.trip_member ADD COLUMN rsvp_updated_at timestamptz;

ALTER TABLE trips.trip_decision ENABLE ROW LEVEL SECURITY;
CREATE POLICY trip_decision_read ON trips.trip_decision FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY trip_decision_insert ON trips.trip_decision FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND decided_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));
CREATE POLICY trip_decision_supersede ON trips.trip_decision FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (superseded_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

-- migrate:down
ALTER TABLE trips.trip_member DROP COLUMN rsvp_updated_at;
CREATE OR REPLACE FUNCTION trips.trip_status_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF (OLD.status, NEW.status) NOT IN (
         ('draft', 'planning'), ('planning', 'decided'), ('decided', 'planning'), ('decided', 'completed'),
         ('completed', 'archived'), ('draft', 'cancelled'), ('planning', 'cancelled'), ('decided', 'cancelled')) THEN
      RAISE EXCEPTION 'trip status % -> % is not allowed', OLD.status, NEW.status
        USING ERRCODE = '23514', CONSTRAINT = 'trip_status_transition_ck';
    END IF;
    CASE NEW.status
      WHEN 'decided' THEN NEW.decided_at := now();
      WHEN 'completed' THEN NEW.completed_at := now();
      WHEN 'archived' THEN NEW.archived_at := now();
      WHEN 'cancelled' THEN NEW.cancelled_at := now();
      ELSE
        IF OLD.status = 'decided' THEN
          NEW.current_decision_id := NULL;
          NEW.decided_at := NULL;
        END IF;
    END CASE;
  END IF;
  -- Anonim oylama açıldıktan sonra kapanmaz (GRP-06 AC5).
  IF OLD.anonymous_votes AND NOT NEW.anonymous_votes THEN
    RAISE EXCEPTION 'anonymous votes cannot be turned off'
      USING ERRCODE = '23514', CONSTRAINT = 'trip_anonymous_votes_ck';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
ALTER TABLE trips.trip DROP CONSTRAINT trip_current_decision_fk;
DROP TABLE trips.trip_decision;
DROP FUNCTION trips.trip_decision_guard();
