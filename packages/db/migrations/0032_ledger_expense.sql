-- migrate:up
-- Masraf defteri: harcama ekleme, düzenleme, silme (LED-01 AC1–AC7; PRD §7; 41 §3.7 `ledger.expense`,
-- `ledger.expense_share`, `ledger.expense_revision`, §4.4; AZ-01, AZ-02, AZ-04, BUS-01, BUS-02, RES-01, WEB-01).
-- - ledger.expense: ödeyen, tutar (kuruş), açıklama, kategori, tarih, bölüşüm tipi. Her etkin üye (misafir dahil)
--   ekler; düzenleme ve silme yalnız ekleyene ve organizatörlere (satır politikası ikinci bariyer). Sürüm birer artar,
--   silme yumuşaktır ve kesindir; zamanlar veritabanı saatidir.
-- - ledger.expense_share: bölüşüme dahil üyelerin kesin payları (kuruş). Paylar toplamı tutara eşittir ve `weight`
--   yalnız paylı bölüşümde doludur: ertelenmiş kısıt tetikleyicisi commit anında denetler (§4.4).
-- - ledger.expense_revision: her ekleme, düzenleme ve silmenin kim, ne zaman, önceki ve sonraki değeri (AC5). Ekle-yalnız;
--   app_api yalnız ekler. Her harcama sürümünün kaydı olmadan commit olmaz (ertelenmiş kısıt).
-- - Misafir birleştirmesi (PRD §6.5): kaynak üyenin etkin harcamalarındaki ödeyen, ekleyen ve payı hedefe taşınır; ikisi
--   aynı bölüşümdeyse paylar toplanır. Tutar ve toplam değişmez; taşıma sürümü artırır ve `merge` kaydı yazar.
-- - Plan başına en çok 500 etkin harcama (plan satırı kilitlenir; eşzamanlı eklemede de aşılmaz).

CREATE SCHEMA ledger AUTHORIZATION migrator;

CREATE TABLE ledger.expense (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  trip_id               uuid        NOT NULL,
  payer_member_id       uuid        NOT NULL,
  amount_kurus          bigint      NOT NULL,
  currency              char(3)     NOT NULL DEFAULT 'TRY',
  description           text        NOT NULL,
  category              text        NOT NULL,
  spent_on              date        NOT NULL,
  split_type            text        NOT NULL,
  created_by_member_id  uuid        NOT NULL,
  updated_by_member_id  uuid,
  deleted_at            timestamptz,
  deleted_by_member_id  uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT expense_pk PRIMARY KEY (id),
  CONSTRAINT expense_trip_id_uq UNIQUE (trip_id, id),
  CONSTRAINT expense_trip_fk FOREIGN KEY (trip_id) REFERENCES trips.trip (id) ON DELETE RESTRICT,
  CONSTRAINT expense_payer_fk FOREIGN KEY (trip_id, payer_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT expense_creator_fk FOREIGN KEY (trip_id, created_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT expense_updater_fk FOREIGN KEY (trip_id, updated_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT expense_deleter_fk FOREIGN KEY (trip_id, deleted_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT expense_amount_ck CHECK (amount_kurus BETWEEN 1 AND 100000000),
  CONSTRAINT expense_currency_ck CHECK (currency = 'TRY'),
  CONSTRAINT expense_description_ck CHECK (
    char_length(description) BETWEEN 1 AND 120 AND description IS NFC NORMALIZED AND description !~ '[\r\n]'),
  CONSTRAINT expense_category_ck CHECK (category IN
    ('accommodation', 'food', 'groceries', 'fuel', 'activity', 'transport', 'other')),
  CONSTRAINT expense_spent_on_ck CHECK (spent_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  CONSTRAINT expense_split_type_ck CHECK (split_type IN ('equal', 'shares', 'exact')),
  CONSTRAINT expense_deleted_ck CHECK ((deleted_at IS NULL) = (deleted_by_member_id IS NULL)),
  CONSTRAINT expense_version_ck CHECK (version >= 1)
);
CREATE INDEX expense_trip_idx ON ledger.expense (trip_id, spent_on DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX expense_trip_all_idx ON ledger.expense (trip_id, spent_on DESC, id DESC);
CREATE INDEX expense_payer_idx ON ledger.expense (trip_id, payer_member_id);

CREATE TABLE ledger.expense_share (
  expense_id    uuid    NOT NULL,
  trip_id       uuid    NOT NULL,
  member_id     uuid    NOT NULL,
  weight        integer,
  amount_kurus  bigint  NOT NULL,
  CONSTRAINT expense_share_pk PRIMARY KEY (expense_id, member_id),
  CONSTRAINT expense_share_expense_fk FOREIGN KEY (trip_id, expense_id)
    REFERENCES ledger.expense (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT expense_share_member_fk FOREIGN KEY (trip_id, member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  -- Girişte 1–100; birleştirmede aynı kişinin iki payı toplanabildiği için üst sınır 1000 (41 §3.7).
  CONSTRAINT expense_share_weight_ck CHECK (weight IS NULL OR weight BETWEEN 1 AND 1000),
  CONSTRAINT expense_share_amount_ck CHECK (amount_kurus BETWEEN 0 AND 100000000)
);
CREATE INDEX expense_share_member_idx ON ledger.expense_share (trip_id, member_id);

CREATE TABLE ledger.expense_revision (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  expense_id            uuid        NOT NULL,
  trip_id               uuid        NOT NULL,
  revision_no           integer     NOT NULL,
  change_type           text        NOT NULL,
  changed_by_member_id  uuid        NOT NULL,
  before                jsonb,
  after                 jsonb,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expense_revision_pk PRIMARY KEY (id),
  CONSTRAINT expense_revision_no_uq UNIQUE (expense_id, revision_no),
  CONSTRAINT expense_revision_expense_fk FOREIGN KEY (trip_id, expense_id)
    REFERENCES ledger.expense (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT expense_revision_member_fk FOREIGN KEY (trip_id, changed_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT expense_revision_no_ck CHECK (revision_no >= 1),
  CONSTRAINT expense_revision_type_ck CHECK (change_type IN ('create', 'update', 'delete', 'merge')),
  -- Ekleme yalnız sonrası, silme yalnız öncesi, düzenleme ikisi; birleştirme taşımadır, değer kaydı tutmaz.
  CONSTRAINT expense_revision_values_ck CHECK (
    CASE change_type
      WHEN 'create' THEN before IS NULL AND after IS NOT NULL
      WHEN 'update' THEN before IS NOT NULL AND after IS NOT NULL
      WHEN 'delete' THEN before IS NOT NULL AND after IS NULL
      ELSE before IS NULL AND after IS NULL
    END),
  CONSTRAINT expense_revision_first_ck CHECK ((revision_no = 1) = (change_type = 'create'))
);
CREATE INDEX expense_revision_trip_idx ON ledger.expense_revision (trip_id, created_at);

-- Kimlik, plan, para birimi ve ekleme zamanı değişmez; ekleyen yalnız birleştirmede (kaynak → hedef) değişir; silinen
-- harcama değişmez; sürüm birer artar; zamanlar veritabanı saatidir.
CREATE FUNCTION ledger.expense_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 1 OR NEW.deleted_at IS NOT NULL OR NEW.updated_by_member_id IS NOT NULL THEN
      RAISE EXCEPTION 'new expense starts clean' USING ERRCODE = '23514', CONSTRAINT = 'expense_insert_ck';
    END IF;
    NEW.created_at := now();
    NEW.updated_at := NEW.created_at;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.trip_id, NEW.currency, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.trip_id, OLD.currency, OLD.created_at)
     OR (NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
         AND NOT EXISTS (SELECT 1 FROM trips.trip_member m
                          WHERE m.id = OLD.created_by_member_id AND m.removal_kind = 'merged'
                            AND m.merged_into_member_id = NEW.created_by_member_id)) THEN
    RAISE EXCEPTION 'expense identity is immutable' USING ERRCODE = '23514', CONSTRAINT = 'expense_immutable_ck';
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'deleted expense is final' USING ERRCODE = '23514', CONSTRAINT = 'expense_deleted_final_ck';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'expense version moves by one' USING ERRCODE = '23514', CONSTRAINT = 'expense_version_step_ck';
  END IF;
  NEW.updated_at := now();
  IF NEW.deleted_at IS NOT NULL THEN
    NEW.deleted_at := now();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION ledger.expense_guard() FROM PUBLIC;
CREATE TRIGGER expense_guard BEFORE INSERT OR UPDATE ON ledger.expense
  FOR EACH ROW EXECUTE FUNCTION ledger.expense_guard();

-- Plan başına en çok 500 etkin harcama (RES-01). Plan satırı kilitlenir: eşzamanlı iki ekleme sırayla sayılır.
CREATE FUNCTION ledger.enforce_expense_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM trips.trip t WHERE t.id = NEW.trip_id FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM ledger.expense e WHERE e.trip_id = NEW.trip_id AND e.deleted_at IS NULL) >= 500 THEN
    RAISE EXCEPTION 'expense limit reached' USING ERRCODE = '23514', CONSTRAINT = 'expense_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION ledger.enforce_expense_limit() FROM PUBLIC;
CREATE TRIGGER expense_limit BEFORE INSERT ON ledger.expense
  FOR EACH ROW EXECUTE FUNCTION ledger.enforce_expense_limit();

-- §4.4: etkin harcamada en az bir pay, paylar toplamı = tutar, `weight` yalnız paylı bölüşümde ve orada her payda.
CREATE FUNCTION ledger.assert_expense_balanced(p_expense uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_amount bigint;
  v_deleted timestamptz;
  v_split text;
  v_sum numeric;
  v_count integer;
  v_bad integer;
BEGIN
  SELECT e.amount_kurus, e.deleted_at, e.split_type INTO v_amount, v_deleted, v_split
    FROM ledger.expense e WHERE e.id = p_expense;
  IF NOT FOUND OR v_deleted IS NOT NULL THEN
    RETURN;
  END IF;
  SELECT coalesce(sum(s.amount_kurus), 0), count(*), count(*) FILTER (WHERE (v_split = 'shares') <> (s.weight IS NOT NULL))
    INTO v_sum, v_count, v_bad
    FROM ledger.expense_share s WHERE s.expense_id = p_expense;
  IF v_count = 0 OR v_sum <> v_amount OR v_bad > 0 THEN
    RAISE EXCEPTION 'expense shares do not balance' USING ERRCODE = '23514', CONSTRAINT = 'expense_shares_balanced_ck';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION ledger.assert_expense_balanced(uuid) FROM PUBLIC;

CREATE FUNCTION ledger.expense_balanced_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME = 'expense' THEN
    PERFORM ledger.assert_expense_balanced(NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM ledger.assert_expense_balanced(OLD.expense_id);
  ELSE
    PERFORM ledger.assert_expense_balanced(NEW.expense_id);
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION ledger.expense_balanced_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER expense_balanced AFTER INSERT OR UPDATE ON ledger.expense
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger.expense_balanced_check();
CREATE CONSTRAINT TRIGGER expense_share_balanced AFTER INSERT OR UPDATE OR DELETE ON ledger.expense_share
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger.expense_balanced_check();

-- AC5: harcamanın her sürümünün değişiklik kaydı vardır (kayıtsız düzenleme commit olmaz).
CREATE FUNCTION ledger.expense_revision_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ledger.expense_revision r WHERE r.expense_id = NEW.id AND r.revision_no = NEW.version) THEN
    RAISE EXCEPTION 'expense change has no revision' USING ERRCODE = '23514', CONSTRAINT = 'expense_revision_required_ck';
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION ledger.expense_revision_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER expense_revision_required AFTER INSERT OR UPDATE ON ledger.expense
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger.expense_revision_check();

-- Değişiklik kaydı yalnız ilgili harcamanın şu anki sürümüne ve veritabanı saatiyle yazılır.
CREATE FUNCTION ledger.expense_revision_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_version integer;
BEGIN
  SELECT e.version INTO v_version FROM ledger.expense e WHERE e.id = NEW.expense_id AND e.trip_id = NEW.trip_id;
  IF v_version IS DISTINCT FROM NEW.revision_no THEN
    RAISE EXCEPTION 'revision must match the expense version' USING ERRCODE = '23514', CONSTRAINT = 'expense_revision_version_ck';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION ledger.expense_revision_guard() FROM PUBLIC;
CREATE TRIGGER expense_revision_guard BEFORE INSERT ON ledger.expense_revision
  FOR EACH ROW EXECUTE FUNCTION ledger.expense_revision_guard();

-- Misafir birleştirmesi (PRD §6.5; 0020 apply_member_merge): kaynak üyenin etkin harcamaları hedefe taşınır.
CREATE FUNCTION ledger.trip_member_expenses_on_merge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_expense record;
  v_source ledger.expense_share%ROWTYPE;
BEGIN
  FOR v_expense IN
    SELECT e.id, e.version FROM ledger.expense e
     WHERE e.trip_id = NEW.trip_id AND e.deleted_at IS NULL
       AND (e.payer_member_id = NEW.id OR e.created_by_member_id = NEW.id
            OR EXISTS (SELECT 1 FROM ledger.expense_share s WHERE s.expense_id = e.id AND s.member_id = NEW.id))
     ORDER BY e.id
     FOR UPDATE
  LOOP
    SELECT * INTO v_source FROM ledger.expense_share s WHERE s.expense_id = v_expense.id AND s.member_id = NEW.id;
    IF FOUND THEN
      IF EXISTS (SELECT 1 FROM ledger.expense_share s
                  WHERE s.expense_id = v_expense.id AND s.member_id = NEW.merged_into_member_id) THEN
        UPDATE ledger.expense_share s
           SET amount_kurus = s.amount_kurus + v_source.amount_kurus,
               weight = CASE WHEN s.weight IS NULL THEN NULL ELSE s.weight + v_source.weight END
         WHERE s.expense_id = v_expense.id AND s.member_id = NEW.merged_into_member_id;
        DELETE FROM ledger.expense_share s WHERE s.expense_id = v_expense.id AND s.member_id = NEW.id;
      ELSE
        UPDATE ledger.expense_share s SET member_id = NEW.merged_into_member_id
         WHERE s.expense_id = v_expense.id AND s.member_id = NEW.id;
      END IF;
    END IF;
    UPDATE ledger.expense e
       SET payer_member_id = CASE WHEN e.payer_member_id = NEW.id THEN NEW.merged_into_member_id ELSE e.payer_member_id END,
           created_by_member_id = CASE WHEN e.created_by_member_id = NEW.id THEN NEW.merged_into_member_id
                                       ELSE e.created_by_member_id END,
           version = e.version + 1
     WHERE e.id = v_expense.id;
    INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id)
    VALUES (v_expense.id, NEW.trip_id, v_expense.version + 1, 'merge', NEW.merged_into_member_id);
  END LOOP;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION ledger.trip_member_expenses_on_merge() FROM PUBLIC;
CREATE TRIGGER trip_member_expenses_on_merge_trg AFTER UPDATE OF removed_at ON trips.trip_member
  FOR EACH ROW WHEN (OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL AND NEW.removal_kind = 'merged'
                     AND NEW.merged_into_member_id IS NOT NULL)
  EXECUTE FUNCTION ledger.trip_member_expenses_on_merge();

ALTER TABLE ledger.expense ENABLE ROW LEVEL SECURITY;
CREATE POLICY expense_read ON ledger.expense FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY expense_insert ON ledger.expense FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));
-- Düzenleme ve silme ekleyene ve organizatörlere. USING üyede kalır: satır kilidi (FOR UPDATE) bu koşula bakar.
CREATE POLICY expense_update ON ledger.expense FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND (created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
                   OR trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])));

ALTER TABLE ledger.expense_share ENABLE ROW LEVEL SECURITY;
CREATE POLICY expense_share_read ON ledger.expense_share FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
-- Pay yalnız aktörün düzenleyebildiği etkin harcamaya yazılır ve silinir.
CREATE POLICY expense_share_insert ON ledger.expense_share FOR INSERT TO app_api
  WITH CHECK (EXISTS (SELECT 1 FROM ledger.expense e
                       WHERE e.id = expense_share.expense_id AND e.trip_id = expense_share.trip_id AND e.deleted_at IS NULL
                         AND (e.created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
                              OR e.trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]))));
CREATE POLICY expense_share_delete ON ledger.expense_share FOR DELETE TO app_api
  USING (EXISTS (SELECT 1 FROM ledger.expense e
                  WHERE e.id = expense_share.expense_id AND e.trip_id = expense_share.trip_id AND e.deleted_at IS NULL
                    AND (e.created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
                         OR e.trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]))));

ALTER TABLE ledger.expense_revision ENABLE ROW LEVEL SECURITY;
CREATE POLICY expense_revision_insert ON ledger.expense_revision FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND changed_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

-- migrate:down
DROP TRIGGER trip_member_expenses_on_merge_trg ON trips.trip_member;
DROP FUNCTION ledger.trip_member_expenses_on_merge();
DROP TABLE ledger.expense_revision;
DROP TABLE ledger.expense_share;
DROP TABLE ledger.expense;
DROP FUNCTION ledger.expense_revision_guard();
DROP FUNCTION ledger.expense_revision_check();
DROP FUNCTION ledger.expense_balanced_check();
DROP FUNCTION ledger.assert_expense_balanced(uuid);
DROP FUNCTION ledger.enforce_expense_limit();
DROP FUNCTION ledger.expense_guard();
DROP SCHEMA ledger;
