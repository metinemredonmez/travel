-- migrate:up
-- Defterin CSV dışa aktarımı (LED-05 AC1; 40 §12.2 `csv-export`; DAT-02, FIL-04, AZ-01, AZ-03, TOK).
-- - ledger.ledger_export: organizatörün istediği tek kullanımlık indirme bağlantısı. Bağlantı 256 bit rastgele token
--   taşır; kayıtta yalnız SHA-256'sı var. 15 dakika geçerli; ilk indirmede tüketilir.
-- - Tüketme yalnız `ledger.consume_ledger_export` ile: süresi geçmemiş ve tüketilmemiş bağlantıyı tek seferde işaretler
--   ve isteyen hâlâ planın organizatörü ya da ortak organizatörüyse planı ve isteyeni döner; değilse boş (bağlantı yine
--   tüketilir). Uygulama dosyayı isteyenin aktör bağlamıyla, satır politikası altında üretir.
-- - app_api tabloyu okuyamaz (token özeti dahil); yalnız ekler. Plan başına en çok 10 geçerli bağlantı.

CREATE TABLE ledger.ledger_export (
  id                      uuid        NOT NULL DEFAULT uuidv7(),
  trip_id                 uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  requested_by_member_id  uuid        NOT NULL,
  token_hash              bytea       NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  expires_at              timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  consumed_at             timestamptz,
  CONSTRAINT ledger_export_pk PRIMARY KEY (id),
  CONSTRAINT ledger_export_token_uq UNIQUE (token_hash),
  CONSTRAINT ledger_export_requester_fk FOREIGN KEY (trip_id, requested_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT ledger_export_token_ck CHECK (octet_length(token_hash) = 32),
  CONSTRAINT ledger_export_expiry_ck CHECK (expires_at = created_at + interval '15 minutes'),
  CONSTRAINT ledger_export_consumed_ck CHECK (consumed_at IS NULL OR consumed_at BETWEEN created_at AND expires_at)
);
CREATE INDEX ledger_export_trip_idx ON ledger.ledger_export (trip_id, expires_at);

-- Zamanlar veritabanı saatidir; satır yalnız tüketilir (başka değişiklik yok). Plan başına en çok 10 geçerli bağlantı.
CREATE FUNCTION ledger.ledger_export_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.consumed_at IS NOT NULL THEN
      RAISE EXCEPTION 'new export is unconsumed' USING ERRCODE = '23514', CONSTRAINT = 'ledger_export_insert_ck';
    END IF;
    NEW.created_at := now();
    NEW.expires_at := NEW.created_at + interval '15 minutes';
    PERFORM 1 FROM trips.trip t WHERE t.id = NEW.trip_id FOR NO KEY UPDATE;
    IF (SELECT count(*) FROM ledger.ledger_export x
         WHERE x.trip_id = NEW.trip_id AND x.consumed_at IS NULL AND x.expires_at > now()) >= 10 THEN
      RAISE EXCEPTION 'ledger export limit reached' USING ERRCODE = '23514', CONSTRAINT = 'ledger_export_limit_ck';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.trip_id, NEW.requested_by_member_id, NEW.token_hash, NEW.created_at, NEW.expires_at)
       IS DISTINCT FROM (OLD.id, OLD.trip_id, OLD.requested_by_member_id, OLD.token_hash, OLD.created_at, OLD.expires_at)
     OR OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL THEN
    RAISE EXCEPTION 'export link is consumed once' USING ERRCODE = '23514', CONSTRAINT = 'ledger_export_immutable_ck';
  END IF;
  NEW.consumed_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION ledger.ledger_export_guard() FROM PUBLIC;
CREATE TRIGGER ledger_export_guard BEFORE INSERT OR UPDATE ON ledger.ledger_export
  FOR EACH ROW EXECUTE FUNCTION ledger.ledger_export_guard();

-- Bağlantıyı tüketir; isteyen hâlâ organizatörse plan, üye ve hesap kimliği döner (kimliksiz uç; tek tip 404 için
-- ayırt edici bilgi dönmez).
CREATE FUNCTION ledger.consume_ledger_export(p_hash bytea)
RETURNS TABLE (trip_id uuid, member_id uuid, user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_trip uuid;
  v_member uuid;
BEGIN
  UPDATE ledger.ledger_export x SET consumed_at = now()
   WHERE x.token_hash = p_hash AND x.consumed_at IS NULL AND x.expires_at > now()
  RETURNING x.trip_id, x.requested_by_member_id INTO v_trip, v_member;
  IF v_trip IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT m.trip_id, m.id, m.user_id
      FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id
     WHERE m.id = v_member AND m.trip_id = v_trip AND m.removed_at IS NULL AND m.user_id IS NOT NULL
       AND m.role IN ('organizer', 'co_organizer') AND t.deleted_at IS NULL;
END
$$;
REVOKE ALL ON FUNCTION ledger.consume_ledger_export(bytea) FROM PUBLIC;

ALTER TABLE ledger.ledger_export ENABLE ROW LEVEL SECURITY;
-- Yalnız planın organizatörleri, kendi üyeliği adına.
CREATE POLICY ledger_export_insert ON ledger.ledger_export FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
              AND requested_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

-- migrate:down
DROP FUNCTION ledger.consume_ledger_export(bytea);
DROP TABLE ledger.ledger_export;
DROP FUNCTION ledger.ledger_export_guard();
