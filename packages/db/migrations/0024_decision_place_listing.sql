-- Karar kilidinden sonra tesisin yayından kalkması ve geri gelmesi (GRP-08 AC3; 43-api GRP-08 ikinci parça).
-- Görünüm tarafı (salt okunur özet, `placeNoLongerListed`) API'de, katalogdaki güncel yayın durumundan okunur; burada
-- yalnız organizatör bildiriminin tekrar etmemesi için durum tutulur. worker'ın plan tablolarına doğrudan yetkisi yoktur:
-- migrator sahipli SECURITY DEFINER `trips.sync_decision_place` tesisin güncel yayın durumuna bakar, etkilenen kilitli
-- planları işaretler ya da işaretini kaldırır ve olay yazılacak satırları döner. Olayın kendi taşıdığı yöne değil güncel
-- duruma bakıldığı için iki olayın sırası karışsa ya da olay tekrar gelse de sonuç aynıdır.

-- migrate:up
CREATE TABLE trips.decision_place_notice (
  decision_id  uuid        NOT NULL,
  trip_id      uuid        NOT NULL,
  place_id     uuid        NOT NULL,
  unlisted_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT decision_place_notice_pk PRIMARY KEY (decision_id),
  CONSTRAINT decision_place_notice_decision_fk FOREIGN KEY (trip_id, decision_id)
    REFERENCES trips.trip_decision (trip_id, id) ON DELETE CASCADE
);
CREATE INDEX decision_place_notice_place_idx ON trips.decision_place_notice (place_id);
-- api ve worker tabloya doğrudan erişmez (yetki yok); RLS yine açık, politika yok: kapalı.
ALTER TABLE trips.decision_place_notice ENABLE ROW LEVEL SECURITY;

-- Tesis yayında değilse: güncel kararı bu tesiste olan kilitli (`decided`) planlar işaretlenir, yalnız yeni işaretlenenler
-- döner (listed = false). Yayındaysa: işaretler kaldırılır; plan hâlâ aynı kararla kilitliyse döner (listed = true).
CREATE FUNCTION trips.sync_decision_place(p_place uuid)
RETURNS TABLE (trip_id uuid, decision_id uuid, listed boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH state AS (
    SELECT EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = p_place) AS is_listed
  ), gone AS (
    DELETE FROM trips.decision_place_notice n
     USING state
     WHERE state.is_listed AND n.place_id = p_place
    RETURNING n.trip_id, n.decision_id
  ), added AS (
    INSERT INTO trips.decision_place_notice (decision_id, trip_id, place_id)
    SELECT d.id, d.trip_id, d.place_id
      FROM trips.trip_decision d
      JOIN trips.trip t ON t.id = d.trip_id AND t.current_decision_id = d.id
     CROSS JOIN state
     WHERE NOT state.is_listed AND d.place_id = p_place AND d.superseded_at IS NULL
       AND t.status = 'decided' AND t.deleted_at IS NULL
    ON CONFLICT (decision_id) DO NOTHING
    RETURNING decision_place_notice.trip_id, decision_place_notice.decision_id
  )
  SELECT g.trip_id, g.decision_id, true
    FROM gone g
    JOIN trips.trip t ON t.id = g.trip_id AND t.current_decision_id = g.decision_id
   WHERE t.status = 'decided' AND t.deleted_at IS NULL
  UNION ALL
  SELECT a.trip_id, a.decision_id, false FROM added a;
$$;
REVOKE ALL ON FUNCTION trips.sync_decision_place(uuid) FROM PUBLIC;

-- migrate:down
DROP FUNCTION trips.sync_decision_place(uuid);
DROP TABLE trips.decision_place_notice;
