-- migrate:up
-- Tarih oylaması ve oylar (GRP-06 AC1–AC5; GRP-07 AC3 oy biçimi; PRD §6.2; 41 §3.6 trips.vote, §4.3; AZ-02, BUS-01,
-- BUS-02, API-02).
-- - trips.vote: her üyenin her seçenekte tek oyu (PK). Tarih oyu "Uygun / Olabilir / Uygun değil"; plan oyu 1–3 sıra.
--   Bileşik FK'ler seçeneği aynı oylamaya, oylamayı ve üyeyi aynı plana bağlar (AZ-04).
-- - Yazma yalnız kendi oyuna (politika); oy değişikliği sil + ekle (PUT tam yerine koyma), `app_api` oyu güncelleyemez.
--   İkinci bariyer `vote_guard`: oylama açık ve son tarihi geçmemiş, plan
--   `planning`, seçenek kaldırılmamış, üye etkin. Geri çekme (DELETE) de yalnız açık oylamada (politika).
-- - Anonim oylama (AC5): eşleşme veritabanında tutulur (tek oy kuralı için), ama `app_api` başkasının oyunu yalnız
--   anonim olmayan oylamada okur. Sayımlar `trips.poll_tallies` ile; fonksiyon üye kimliği döndürmez.
-- - Üyelik bitince oy: ayrılan ve çıkarılan üyenin oyu silinir; birleştirmede kaynağın oyu hedefe geçer, hedef aynı
--   oylamada oy verdiyse daha yeni olan oy kümesi kalır (41 §10). Tetikleyiciyle; üyelik fonksiyonları değişmez.
-- - Son tarih (AC4): `trips.close_due_polls` süresi gelen açık oylamaları `system` olarak kapatır (worker; olay aynı
--   transaction'da). Süpürme gecikse de son tarihten sonra oy yazılamaz.
-- - `app_api` oylamayı kapatır ve son tarihini değiştirir; sütun izinleri grants.sql'de.

CREATE TABLE trips.vote (
  option_id   uuid        NOT NULL,
  member_id   uuid        NOT NULL,
  poll_id     uuid        NOT NULL,
  trip_id     uuid        NOT NULL,
  poll_type   text        NOT NULL,
  date_value  text,
  plan_rank   smallint,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vote_pk PRIMARY KEY (option_id, member_id),
  CONSTRAINT vote_option_fk FOREIGN KEY (poll_id, option_id) REFERENCES trips.poll_option (poll_id, id) ON DELETE CASCADE,
  CONSTRAINT vote_member_fk FOREIGN KEY (trip_id, member_id) REFERENCES trips.trip_member (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT vote_poll_trip_fk FOREIGN KEY (trip_id, poll_id) REFERENCES trips.poll (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT vote_poll_type_fk FOREIGN KEY (poll_id, poll_type) REFERENCES trips.poll (id, type) ON DELETE CASCADE,
  CONSTRAINT vote_date_value_ck CHECK (date_value IN ('yes', 'maybe', 'no')),
  CONSTRAINT vote_plan_rank_ck CHECK (plan_rank BETWEEN 1 AND 3),
  CONSTRAINT vote_kind_ck CHECK (
    (poll_type = 'date' AND date_value IS NOT NULL AND plan_rank IS NULL)
    OR (poll_type = 'plan' AND plan_rank IS NOT NULL AND date_value IS NULL)),
  -- Plan oylamasında her sıra bir kez; sıra 1–3 olduğundan en çok 3 seçenek (GRP-07 AC3).
  CONSTRAINT vote_plan_rank_uq UNIQUE (poll_id, member_id, plan_rank)
);
CREATE INDEX vote_poll_member_idx ON trips.vote (poll_id, member_id);
CREATE INDEX vote_trip_member_idx ON trips.vote (trip_id, member_id);

-- Oy yazılabilir mi: oylama açık ve son tarihi geçmemiş, plan `planning`. RLS'de (geri çekme) ve tetikleyicide kullanılır.
CREATE FUNCTION trips.poll_accepts_votes(p_poll uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM trips.poll p JOIN trips.trip t ON t.id = p.trip_id
     WHERE p.id = p_poll AND p.status = 'open' AND (p.closes_at IS NULL OR p.closes_at > now())
       AND t.status = 'planning' AND t.deleted_at IS NULL);
$$;
REVOKE ALL ON FUNCTION trips.poll_accepts_votes(uuid) FROM PUBLIC;

-- İkinci bariyer (BUS-01): kapanmış ya da süresi geçmiş oylamaya, `planning` dışındaki plana, kaldırılmış seçeneğe ve
-- etkin olmayan üye adına oy yazılmaz. Oylama satırı FOR SHARE kilitlenir: kapatma ve karar kilidi satırı FOR UPDATE
-- kilitlediği için yarış kapanır (41 §4.3). Yalnız oy değerleri yazılırken çalışır; birleştirmede üye kimliğinin
-- taşınması (`member_id` güncellemesi) bu kurala girmez.
CREATE FUNCTION trips.vote_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM trips.poll p WHERE p.id = NEW.poll_id FOR SHARE;
  IF NOT trips.poll_accepts_votes(NEW.poll_id) THEN
    RAISE EXCEPTION 'poll is not accepting votes' USING ERRCODE = '23514', CONSTRAINT = 'vote_poll_open_ck';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM trips.poll_option o WHERE o.id = NEW.option_id AND o.removed_at IS NULL) THEN
    RAISE EXCEPTION 'poll option is removed' USING ERRCODE = '23514', CONSTRAINT = 'vote_option_active_ck';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM trips.trip_member m WHERE m.id = NEW.member_id AND m.removed_at IS NULL) THEN
    RAISE EXCEPTION 'member is not active' USING ERRCODE = '23514', CONSTRAINT = 'vote_member_active_ck';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.vote_guard() FROM PUBLIC;
CREATE TRIGGER vote_guard_trg BEFORE INSERT OR UPDATE OF date_value, plan_rank ON trips.vote
  FOR EACH ROW EXECUTE FUNCTION trips.vote_guard();

-- Üyelik bitince oy (41 §10; GRP-14 sonraki dilim notu): birleştirmede taşınır, diğer bitişlerde silinir.
CREATE FUNCTION trips.trip_member_votes_on_end() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_poll record;
BEGIN
  IF NEW.removal_kind = 'merged' AND NEW.merged_into_member_id IS NOT NULL THEN
    FOR v_poll IN
      SELECT s.poll_id, max(s.updated_at) AS source_at,
             (SELECT max(t.updated_at) FROM trips.vote t WHERE t.poll_id = s.poll_id AND t.member_id = NEW.merged_into_member_id) AS target_at
        FROM trips.vote s WHERE s.member_id = NEW.id GROUP BY s.poll_id
    LOOP
      IF v_poll.target_at IS NOT NULL AND v_poll.target_at >= v_poll.source_at THEN
        DELETE FROM trips.vote v WHERE v.poll_id = v_poll.poll_id AND v.member_id = NEW.id;
      ELSE
        DELETE FROM trips.vote v WHERE v.poll_id = v_poll.poll_id AND v.member_id = NEW.merged_into_member_id;
        UPDATE trips.vote v SET member_id = NEW.merged_into_member_id
         WHERE v.poll_id = v_poll.poll_id AND v.member_id = NEW.id;
      END IF;
    END LOOP;
  ELSE
    DELETE FROM trips.vote v WHERE v.member_id = NEW.id;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION trips.trip_member_votes_on_end() FROM PUBLIC;
CREATE TRIGGER trip_member_votes_on_end_trg AFTER UPDATE OF removed_at ON trips.trip_member
  FOR EACH ROW WHEN (OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL)
  EXECUTE FUNCTION trips.trip_member_votes_on_end();

-- Sayımlar (AC3, AC5): aktörün planındaki oylamaların seçenek başına sayıları. Anonim oylamada da çalışır; üye
-- kimliği döndürmez. Plan aktörün planı değilse boş (fail-closed).
CREATE FUNCTION trips.poll_tallies(p_trip uuid)
RETURNS TABLE (poll_id uuid, option_id uuid, yes_count integer, maybe_count integer, no_count integer,
               points integer, first_choices integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT v.poll_id, v.option_id,
         count(*) FILTER (WHERE v.date_value = 'yes')::integer,
         count(*) FILTER (WHERE v.date_value = 'maybe')::integer,
         count(*) FILTER (WHERE v.date_value = 'no')::integer,
         coalesce(sum(4 - v.plan_rank), 0)::integer,
         count(*) FILTER (WHERE v.plan_rank = 1)::integer
    FROM trips.vote v
    JOIN trips.trip_member m ON m.id = v.member_id AND m.removed_at IS NULL
   WHERE v.trip_id = p_trip AND p_trip = ANY (trips.actor_trip_ids())
   GROUP BY v.poll_id, v.option_id;
$$;
REVOKE ALL ON FUNCTION trips.poll_tallies(uuid) FROM PUBLIC;

-- Son tarih (AC4): süresi gelen açık oylamalar sistem tarafından kapatılır. Kilitli satır atlanır (kapatma ya da karar
-- sürüyor); bir sonraki çalışmada yeniden denenir. Dönen satırlar için çağıran aynı transaction'da olay yazar.
CREATE FUNCTION trips.close_due_polls(p_batch integer)
RETURNS TABLE (poll_id uuid, trip_id uuid, poll_type text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH due AS (
    SELECT p.id FROM trips.poll p
     WHERE p.status = 'open' AND p.closes_at IS NOT NULL AND p.closes_at <= now()
     ORDER BY p.closes_at, p.id
     LIMIT least(greatest(p_batch, 1), 1000)
     FOR UPDATE SKIP LOCKED
  )
  UPDATE trips.poll p
     SET status = 'closed', closed_at = now(), closed_by = 'system', version = p.version + 1
    FROM due
   WHERE p.id = due.id
  RETURNING p.id, p.trip_id, p.type;
$$;
REVOKE ALL ON FUNCTION trips.close_due_polls(integer) FROM PUBLIC;

ALTER TABLE trips.vote ENABLE ROW LEVEL SECURITY;
-- Okuma: kendi oyu her zaman; başkasınınki yalnız aynı planda ve anonim olmayan oylamada (AC5, API-02).
CREATE POLICY vote_read ON trips.vote FOR SELECT TO app_api
  USING (member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
         OR (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
             AND EXISTS (SELECT 1 FROM trips.poll p WHERE p.id = vote.poll_id AND NOT p.anonymous)));
CREATE POLICY vote_insert ON trips.vote FOR INSERT TO app_api
  WITH CHECK (member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));
CREATE POLICY vote_delete ON trips.vote FOR DELETE TO app_api
  USING (member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]) AND trips.poll_accepts_votes(poll_id));

-- migrate:down
DROP TABLE trips.vote;
DROP TRIGGER trip_member_votes_on_end_trg ON trips.trip_member;
DROP FUNCTION trips.trip_member_votes_on_end();
DROP FUNCTION trips.close_due_polls(integer);
DROP FUNCTION trips.poll_tallies(uuid);
DROP FUNCTION trips.vote_guard();
DROP FUNCTION trips.poll_accepts_votes(uuid);
