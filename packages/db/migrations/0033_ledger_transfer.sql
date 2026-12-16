-- migrate:up
-- "Gönderdim / Aldım / Almadım" işareti (LED-03 AC1–AC3; PRD Ek A.2, A.3; 41 §3.7 `ledger.transfer`, §4.6, §10.4;
-- AZ-01, AZ-02, AZ-04, BUS-01, BUS-02, RES-01).
-- - Transfer yalnız beyan kaydıdır: platform transferi doğrulamaz, para tutmaz ve aktarmaz (AC2, İL-03).
-- - Geçişler: `marked_sent → confirmed | disputed | cancelled`; `disputed → marked_sent | cancelled`. `confirmed` ve
--   `cancelled` son durumdur. "Gönderdim"i ve geri almayı ve yeniden işaretlemeyi borçlu (`from`), "Aldım"ı ve
--   "Almadım"ı alacaklı (`to`) yapar. Geçiş çifti ve yapan taraf tetikleyicide de denetlenir (aktör bağlamından).
-- - Zamanlar, yeniden işaretleme sayısı (en çok 20) ve sürüm veritabanında kurulur; tutar, para birimi ve taraflar
--   değişmez (taraflar yalnız misafir birleştirmesinde kaynak → hedef).
-- - Misafir birleştirmesi (§10.4 adım 5): iki ucu kaynak ve hedef olan açık transfer `cancelled`
--   (`member_merged`), onaylı olan `voided` (borç durumundan çıkar); kaynağın diğer transferleri hedefe geçer.
-- - Plan başına en çok 500 iptal edilmemiş transfer (plan satırı kilitlenir).

CREATE TABLE ledger.transfer (
  id                      uuid        NOT NULL DEFAULT uuidv7(),
  trip_id                 uuid        NOT NULL,
  from_member_id          uuid        NOT NULL,
  to_member_id            uuid        NOT NULL,
  amount_kurus            bigint      NOT NULL,
  currency                char(3)     NOT NULL DEFAULT 'TRY',
  status                  text        NOT NULL DEFAULT 'marked_sent',
  note                    text,
  created_by_member_id    uuid        NOT NULL,
  marked_sent_at          timestamptz NOT NULL DEFAULT now(),
  mark_count              smallint    NOT NULL DEFAULT 1,
  confirmed_at            timestamptz,
  confirmed_by_member_id  uuid,
  disputed_at             timestamptz,
  cancelled_at            timestamptz,
  cancelled_by_member_id  uuid,
  cancel_reason           text,
  voided_at               timestamptz,
  void_reason             text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  version                 integer     NOT NULL DEFAULT 1,
  CONSTRAINT transfer_pk PRIMARY KEY (id),
  CONSTRAINT transfer_trip_fk FOREIGN KEY (trip_id) REFERENCES trips.trip (id) ON DELETE RESTRICT,
  CONSTRAINT transfer_from_fk FOREIGN KEY (trip_id, from_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT transfer_to_fk FOREIGN KEY (trip_id, to_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT transfer_creator_fk FOREIGN KEY (trip_id, created_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT transfer_confirmer_fk FOREIGN KEY (trip_id, confirmed_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT transfer_canceller_fk FOREIGN KEY (trip_id, cancelled_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT transfer_parties_ck CHECK (from_member_id <> to_member_id),
  CONSTRAINT transfer_amount_ck CHECK (amount_kurus BETWEEN 1 AND 100000000),
  CONSTRAINT transfer_currency_ck CHECK (currency = 'TRY'),
  CONSTRAINT transfer_status_ck CHECK (status IN ('marked_sent', 'confirmed', 'disputed', 'cancelled')),
  CONSTRAINT transfer_note_ck CHECK (note IS NULL OR (
    char_length(note) BETWEEN 1 AND 200 AND note IS NFC NORMALIZED AND note !~ '[\r\n]')),
  CONSTRAINT transfer_creator_ck CHECK (created_by_member_id = from_member_id),
  CONSTRAINT transfer_mark_count_ck CHECK (mark_count BETWEEN 1 AND 20),
  CONSTRAINT transfer_confirmed_ck CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL)),
  CONSTRAINT transfer_confirmer_ck CHECK (
    (status = 'confirmed') = (confirmed_by_member_id IS NOT NULL)
    AND (confirmed_by_member_id IS NULL OR confirmed_by_member_id = to_member_id)),
  CONSTRAINT transfer_cancelled_ck CHECK (
    (status = 'cancelled') = (cancelled_at IS NOT NULL)
    AND (status = 'cancelled') = (cancel_reason IS NOT NULL)
    AND (cancel_reason IS NULL OR cancel_reason IN ('debtor_withdrew', 'member_merged'))),
  CONSTRAINT transfer_canceller_ck CHECK (
    (cancel_reason = 'debtor_withdrew') = (cancelled_by_member_id IS NOT NULL)
    AND (cancelled_by_member_id IS NULL OR cancelled_by_member_id = from_member_id)),
  CONSTRAINT transfer_void_ck CHECK (
    (voided_at IS NULL) = (void_reason IS NULL)
    AND (voided_at IS NULL OR status = 'confirmed')
    AND (void_reason IS NULL OR void_reason = 'member_merged')),
  CONSTRAINT transfer_version_ck CHECK (version >= 1)
);
CREATE INDEX transfer_trip_idx ON ledger.transfer (trip_id, created_at DESC);
CREATE INDEX transfer_open_idx ON ledger.transfer (trip_id) WHERE status IN ('marked_sent', 'disputed');
CREATE INDEX transfer_from_idx ON ledger.transfer (trip_id, from_member_id);
CREATE INDEX transfer_to_idx ON ledger.transfer (trip_id, to_member_id);

-- Taraf sütunu yalnız birleştirmede değişir: eski üye birleşmiş ve hedefi yeni değer.
CREATE FUNCTION ledger.merged_into(p_old uuid, p_new uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p_old IS NOT DISTINCT FROM p_new
      OR EXISTS (SELECT 1 FROM trips.trip_member m
                  WHERE m.id = p_old AND m.removal_kind = 'merged' AND m.merged_into_member_id = p_new);
$$;
REVOKE ALL ON FUNCTION ledger.merged_into(uuid, uuid) FROM PUBLIC;

-- Geçiş kuralı (§4.6), yapan taraf (aktör bağlamı), zamanlar ve değişmez alanlar.
CREATE FUNCTION ledger.transfer_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_actor uuid[] := trips.actor_member_ids();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'marked_sent' OR NEW.version <> 1 OR NEW.mark_count <> 1 OR NEW.confirmed_at IS NOT NULL
       OR NEW.disputed_at IS NOT NULL OR NEW.cancelled_at IS NOT NULL OR NEW.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'new transfer starts as marked_sent' USING ERRCODE = '23514', CONSTRAINT = 'transfer_insert_ck';
    END IF;
    NEW.created_at := now();
    NEW.updated_at := NEW.created_at;
    NEW.marked_sent_at := NEW.created_at;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.trip_id, NEW.amount_kurus, NEW.currency, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.trip_id, OLD.amount_kurus, OLD.currency, OLD.created_at)
     OR NOT ledger.merged_into(OLD.from_member_id, NEW.from_member_id)
     OR NOT ledger.merged_into(OLD.to_member_id, NEW.to_member_id)
     OR NOT ledger.merged_into(OLD.created_by_member_id, NEW.created_by_member_id)
     OR NOT ledger.merged_into(OLD.confirmed_by_member_id, NEW.confirmed_by_member_id) AND OLD.status = 'confirmed'
     OR NOT ledger.merged_into(OLD.cancelled_by_member_id, NEW.cancelled_by_member_id) AND OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'transfer identity is immutable' USING ERRCODE = '23514', CONSTRAINT = 'transfer_immutable_ck';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'transfer version moves by one' USING ERRCODE = '23514', CONSTRAINT = 'transfer_version_step_ck';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF (OLD.status, NEW.status) NOT IN (('marked_sent', 'confirmed'), ('marked_sent', 'disputed'), ('marked_sent', 'cancelled'),
                                        ('disputed', 'marked_sent'), ('disputed', 'cancelled')) THEN
      RAISE EXCEPTION 'transfer status % -> % is not allowed', OLD.status, NEW.status
        USING ERRCODE = '23514', CONSTRAINT = 'transfer_transition_ck';
    END IF;
    -- Yapan taraf: onay ve itiraz alacaklı, yeniden işaretleme ve geri alma borçlu (birleştirme iptali hariç).
    IF (NEW.status IN ('confirmed', 'disputed') AND NOT OLD.to_member_id = ANY (v_actor))
       OR (NEW.status = 'marked_sent' AND NOT OLD.from_member_id = ANY (v_actor))
       OR (NEW.status = 'cancelled' AND NEW.cancel_reason = 'debtor_withdrew' AND NOT OLD.from_member_id = ANY (v_actor)) THEN
      RAISE EXCEPTION 'transfer transition by the wrong party' USING ERRCODE = '23514', CONSTRAINT = 'transfer_party_ck';
    END IF;
    CASE NEW.status
      WHEN 'confirmed' THEN NEW.confirmed_at := now();
      WHEN 'disputed' THEN NEW.disputed_at := now();
      WHEN 'marked_sent' THEN NEW.marked_sent_at := now(); NEW.mark_count := OLD.mark_count + 1;
      WHEN 'cancelled' THEN NEW.cancelled_at := now();
    END CASE;
  ELSIF OLD.status = 'cancelled' OR (OLD.status = 'confirmed' AND OLD.voided_at IS NOT NULL) THEN
    RAISE EXCEPTION 'transfer is final' USING ERRCODE = '23514', CONSTRAINT = 'transfer_final_ck';
  ELSE
    -- Durum aynı: yalnız birleştirme taşıması ya da onaylı transferin geçersizleştirilmesi.
    NEW.mark_count := OLD.mark_count;
    NEW.marked_sent_at := OLD.marked_sent_at;
    NEW.confirmed_at := OLD.confirmed_at;
    NEW.disputed_at := OLD.disputed_at;
    NEW.cancelled_at := OLD.cancelled_at;
    IF NEW.voided_at IS NOT NULL THEN
      NEW.voided_at := now();
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION ledger.transfer_guard() FROM PUBLIC;
CREATE TRIGGER transfer_guard BEFORE INSERT OR UPDATE ON ledger.transfer
  FOR EACH ROW EXECUTE FUNCTION ledger.transfer_guard();

-- Plan başına en çok 500 iptal edilmemiş transfer (RES-01).
CREATE FUNCTION ledger.enforce_transfer_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM trips.trip t WHERE t.id = NEW.trip_id FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM ledger.transfer x WHERE x.trip_id = NEW.trip_id AND x.status <> 'cancelled') >= 500 THEN
    RAISE EXCEPTION 'transfer limit reached' USING ERRCODE = '23514', CONSTRAINT = 'transfer_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION ledger.enforce_transfer_limit() FROM PUBLIC;
CREATE TRIGGER transfer_limit BEFORE INSERT ON ledger.transfer
  FOR EACH ROW EXECUTE FUNCTION ledger.enforce_transfer_limit();

-- Misafir birleştirmesi (§10.4 adım 5; PRD §6.5). Kaynak ile hedef arasındaki açık transfer iptal, onaylı olan
-- geçersiz; kaynağın diğer transferleri hedefe geçer.
CREATE FUNCTION ledger.trip_member_transfers_on_merge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_target uuid := NEW.merged_into_member_id;
BEGIN
  UPDATE ledger.transfer x
     SET status = 'cancelled', cancel_reason = 'member_merged', version = x.version + 1
   WHERE x.trip_id = NEW.trip_id AND x.status IN ('marked_sent', 'disputed')
     AND ((x.from_member_id = NEW.id AND x.to_member_id = v_target) OR (x.from_member_id = v_target AND x.to_member_id = NEW.id));
  UPDATE ledger.transfer x
     SET voided_at = now(), void_reason = 'member_merged', version = x.version + 1
   WHERE x.trip_id = NEW.trip_id AND x.status = 'confirmed' AND x.voided_at IS NULL
     AND ((x.from_member_id = NEW.id AND x.to_member_id = v_target) OR (x.from_member_id = v_target AND x.to_member_id = NEW.id));
  UPDATE ledger.transfer x
     SET from_member_id = CASE WHEN x.from_member_id = NEW.id THEN v_target ELSE x.from_member_id END,
         to_member_id = CASE WHEN x.to_member_id = NEW.id THEN v_target ELSE x.to_member_id END,
         created_by_member_id = CASE WHEN x.created_by_member_id = NEW.id THEN v_target ELSE x.created_by_member_id END,
         confirmed_by_member_id = CASE WHEN x.confirmed_by_member_id = NEW.id THEN v_target ELSE x.confirmed_by_member_id END,
         cancelled_by_member_id = CASE WHEN x.cancelled_by_member_id = NEW.id THEN v_target ELSE x.cancelled_by_member_id END,
         version = x.version + 1
   WHERE x.trip_id = NEW.trip_id AND (x.from_member_id = NEW.id OR x.to_member_id = NEW.id)
     AND NOT (x.status = 'cancelled' OR x.voided_at IS NOT NULL);
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION ledger.trip_member_transfers_on_merge() FROM PUBLIC;
CREATE TRIGGER trip_member_transfers_on_merge_trg AFTER UPDATE OF removed_at ON trips.trip_member
  FOR EACH ROW WHEN (OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL AND NEW.removal_kind = 'merged'
                     AND NEW.merged_into_member_id IS NOT NULL)
  EXECUTE FUNCTION ledger.trip_member_transfers_on_merge();

ALTER TABLE ledger.transfer ENABLE ROW LEVEL SECURITY;
CREATE POLICY transfer_read ON ledger.transfer FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
-- "Gönderdim"i yalnız borçlu kendi adına açar.
CREATE POLICY transfer_insert ON ledger.transfer FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND from_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
              AND created_by_member_id = from_member_id);
-- Güncelleme yalnız iki taraftan biri; hangi tarafın hangi geçişi yaptığı tetikleyicide.
CREATE POLICY transfer_update ON ledger.transfer FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND (from_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
                   OR to_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])));

-- migrate:down
DROP TRIGGER trip_member_transfers_on_merge_trg ON trips.trip_member;
DROP FUNCTION ledger.trip_member_transfers_on_merge();
DROP TABLE ledger.transfer;
DROP FUNCTION ledger.enforce_transfer_limit();
DROP FUNCTION ledger.transfer_guard();
DROP FUNCTION ledger.merged_into(uuid, uuid);
